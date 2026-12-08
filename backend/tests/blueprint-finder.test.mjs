import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import {enqueueBlueprintVehicle,enrichBlueprintVehicles,blueprintFinderApi} from '../src/blueprint-finder.mjs';
import {vehicleWithDrawings} from '../src/blueprint-vehicles.mjs';
import {siteApi} from '../src/api.mjs';
import {verifiedRequests} from '../src/auth-api.mjs';

const base='https://apg.example',home='/api/blueprints/requests';
const sedan={id:'private-id',year:1998,make:'Honda',model:'Civic',body_style:'sedan',label:'Private vehicle nickname',phone:'5555550173'};
const candidate={title:'1998 Honda Civic sedan reference',sourceUrl:'https://example.org/Civic',provider:'Wikimedia Commons',imageUrl:'https://example.org/civic.png',license:'CC BY 4.0',licenseUrl:'https://creativecommons.org/licenses/by/4.0/',credit:'Fixture illustrator',importable:true};
const paid={...candidate,title:'Reference only',importable:false,imageUrl:''};
const mislabeledS12Raster='https://getoutlines.com/blueprints/car/nissan/nissan-s12-silvia-200sx-gazelle.gif';
const raster=fs.readFileSync(new URL('../assets/r170-blueprint.png',import.meta.url));
const pixel=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Wl2nS8AAAAASUVORK5CYII=','base64');

const finderWatchdogMigration=fs.readFileSync(new URL('../../drizzle/0015_blueprint_watchdog.sql',import.meta.url),'utf8');
function finderFixture(t,{installWatchdog=true}={}) {
  const sql=new DatabaseSync(':memory:');
  t.after(()=>sql.close());
  sql.exec(fs.readFileSync(new URL('../../drizzle/0010_blueprint_finder.sql',import.meta.url),'utf8'));
  if(installWatchdog)sql.exec(finderWatchdogMigration);
  sql.exec('CREATE TABLE vehicles(id TEXT PRIMARY KEY,label TEXT,year INTEGER,make TEXT,model TEXT,body_style TEXT)');
  function statement(q,p=[]) {
    return {bind(...values){return statement(q,values);},
      async first(){return sql.prepare(q).get(...p)??null;},
      async all(){return {results:sql.prepare(q).all(...p)};},
      async run(){return {meta:sql.prepare(q).run(...p)};}};
  }
  const keys=new Map(), outbound=[];
  const env={DB:{prepare:statement},BUCKET:{async put(key,bytes){keys.set(key,bytes);},async get(key){return keys.has(key)?{body:keys.get(key)}:null;},async delete(key){keys.delete(key);}},
    APG_OWNER_ID:'owner',APG_CUSTOMER_STAFF_IDS:'["mechanic"]',APG_EDITOR_IDS:'["shop-editor"]'};
  const services={
    async discover(identity){outbound.push({...identity});return [candidate,paid];},
    async image(){return {bytes:raster,type:'image/png'};}
  };
  function context(){const tasks=[];return {tasks,waitUntil(p){tasks.push(p);},finish(){return Promise.all(tasks);}};}
  const enqueue=(vehicle=sedan,ctx)=>enqueueBlueprintVehicle(vehicle,env,ctx,{services});
  const enrich=(vehicles,ctx)=>enrichBlueprintVehicles(vehicles,env,ctx,{services});
  async function call(path,method='GET',payload=null,who='owner',options={}) {
    const headers={origin:base,...options.headers};
    if(payload && !(payload instanceof FormData))headers['content-type']='application/json';
    const req=new Request(base+path,{method,headers,...(payload?{body:payload instanceof FormData?payload:JSON.stringify(payload)}:{})});
    verifiedRequests.set(req,who?{id:who}:null);
    try{return await blueprintFinderApi(req,env,options.ctx,services);}
    catch(error){if(!error.status)throw error;return Response.json({error:error.message},{status:error.status});}
  }
  const row=()=>sql.prepare('SELECT * FROM blueprint_requests ORDER BY updated_at DESC LIMIT 1').get();
  const list=async()=>(await(await call(home)).json()).requests;
  const manual={candidateIndex:null,title:'Civic sedan',sourceUrl:'',credit:'APG test fixture',license:'Original drawing',licenseUrl:'',rightsConfirmed:true};
  function upload(revision,angles,meta={}) {
    const form=new FormData();form.set('metadata',JSON.stringify({...manual,revision,...meta}));
    for(const [angle,content] of Object.entries(angles))form.set(angle,new Blob([content],{type:'image/png'}),angle+'.png');
    return form;
  }
  return {env,sql,services,keys,outbound,context,enqueue,enrich,call,row,list,upload};
}

test('a vehicle links staff to its exact artwork request independently of queue pagination',async t=>{
  const f=finderFixture(t);
  const customer=await f.enqueue(sedan);
  assert.equal('requestId' in customer.blueprint_lookup,false);
  const [staff]=await enrichBlueprintVehicles([sedan],f.env,undefined,{services:f.services,staff:true});
  const id=staff.blueprint_lookup.requestId;
  for(let i=0;i<26;i++)await f.enqueue({...sedan,model:'Test '+i});
  f.sql.prepare('UPDATE blueprint_requests SET updated_at=? WHERE id=?').run('2000-01-01T00:00:00.000Z',id);
  assert.equal((await f.list()).some(row=>row.id===id),false);
  const url=home+'?request='+id;
  assert.equal((await f.call(url,'GET',null,null)).status,401);
  assert.equal((await f.call(url,'GET',null,'driver')).status,403);
  const exact=await (await f.call(url,'GET',null,'mechanic')).json();
  assert.deepEqual(exact.requests.map(row=>row.id),[id]);
  assert.equal(exact.nextOffset,null);
  assert.equal((await f.call(home+'?request=invalid')).status,400);
  assert.equal((await f.call(home+'?request=00000000-0000-0000-0000-000000000000')).status,404);
});

test('registration and directory reads share one technical lookup and one background provider call',async t=>{
  const f=finderFixture(t);
  const unknown=(await f.enrich([{label:'A private nickname'}]))[0];
  assert.equal(unknown.blueprint_lookup.status,'needs_details');
  const known=await f.enqueue({label:'1996 Mercedes-Benz W202'});
  assert.equal(known.blueprint_lookup,undefined);
  assert.equal(f.row(),undefined);
  await f.enqueue(sedan);
  assert.equal(f.outbound.length,0);
  assert.equal(f.row().status,'queued');
  const a=f.context(),b=f.context();
  await Promise.all([f.enrich([sedan,{...sedan,id:'another-private-id',label:'Confidential second owner'}],a),f.enqueue(sedan,b)]);
  await Promise.all([a.finish(),b.finish()]);
  assert.equal(f.sql.prepare('SELECT count(*) AS n FROM blueprint_requests').get().n,1);
  assert.equal(f.outbound.length,1);
  assert.deepEqual(Object.keys(f.outbound[0]).sort(),['year','make','model','bodyStyle','chassis'].sort());
  assert.doesNotMatch(JSON.stringify(f.outbound)+JSON.stringify(f.row()),/private-id|Confidential|5555550173|nickname/);
  assert.equal(f.row().status,'review');
  const repeated=f.context();await f.enqueue(sedan,repeated);await repeated.finish();assert.equal(f.outbound.length,1);
  const variants=await f.enrich([sedan,{...sedan,body_style:'hatchback'}]);
  assert.equal(variants[1].blueprint_lookup.status,'queued');
  const review=await f.list();
  assert.equal(review[0].candidates.some(c=>'imageUrl' in c),false);
  assert.equal(review.length,2);
});
test('a browser request schedules bounded distinct models, recovers a failed provider, and discards stale leases',async t=>{
  const f=finderFixture(t);let entered=0;
  const cars=Array.from({length:5},(_,i)=>({...sedan,year:1991+i}));
  const ctx=f.context();await f.enrich(cars,ctx);await ctx.finish();
  assert.equal(ctx.tasks.length,3);assert.equal(f.outbound.length,3);
  const second=f.context();await f.enrich(cars,second);await second.finish();assert.equal(f.outbound.length,5);
  f.services.discover=async()=>{entered++;throw Error('Temporary source outage');};
  const remote={...sedan,year:2020},failed=f.context();await f.enqueue(remote,failed);await failed.finish();
  const pending=f.sql.prepare("SELECT * FROM blueprint_requests WHERE status='queued'").get();
  assert.ok(pending.due_at>Date.now());assert.equal(entered,1);
  const paused=f.context();await f.enqueue(remote,paused);await paused.finish();assert.equal(entered,1);
  f.sql.prepare('UPDATE blueprint_requests SET due_at=0 WHERE id=?').run(pending.id);
  let finish;
  f.services.discover=()=>new Promise(resolve=>{finish=resolve;});
  const slow=f.context();await f.enqueue(remote,slow);
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(typeof finish,'function');
  f.sql.prepare('UPDATE blueprint_requests SET due_at=0 WHERE id=?').run(pending.id);
  f.services.discover=async()=>[candidate];
  const fast=f.context();await f.enqueue(remote,fast);await fast.finish();finish([paid]);await slow.finish();
  const settled=f.sql.prepare('SELECT * FROM blueprint_requests WHERE id=?').get(pending.id);
  assert.equal(settled.status,'review');assert.equal(JSON.parse(settled.candidates_json)[0].title,candidate.title);
});
test('candidate images and review actions require staff, successful preview and current results; approved catalog exposes only the chosen views',async t=>{
  const f=finderFixture(t);const ctx=f.context();await f.enqueue(sedan,ctx);await ctx.finish();
  const [row]=await f.list(),prefix=home+'/'+row.id,source=row.candidates[0];
  assert.equal((await f.call(home,'GET',null,null)).status,401);
  assert.equal((await f.call(home,'GET',null,'driver')).status,403);
  assert.equal((await f.call(home,'GET',null,'mechanic')).status,200);
  assert.equal((await f.call(home,'GET',null,'shop-editor')).status,200);
  assert.equal((await f.call(source.previewUrl,'GET',null,null)).status,401);
  assert.equal((await f.call('/api/blueprints/assets/'+row.id+'/front.png','GET',null,null)).status,404);
  assert.deepEqual((await(await f.call('/api/blueprints/catalog','GET',null,null)).json()).blueprints,[]);
  assert.equal((await f.call(prefix+'/search','POST',{},'owner',{headers:{origin:'https://elsewhere.test'}})).status,403);
  const fromCandidate={candidateIndex:0,credit:'discarded',license:'discarded',sourceUrl:'https://irrelevant.test'};
  assert.equal((await f.call(prefix+'/approve','POST',f.upload(row.revision,{front:raster},fromCandidate))).status,409);
  f.services.image=async()=>{throw Error('Provider changed attribution');};
  assert.equal((await f.call(source.previewUrl)).status,502);
  assert.equal((await f.call(prefix+'/approve','POST',f.upload(row.revision,{front:raster},fromCandidate))).status,409);
  f.services.image=async()=>({bytes:raster,type:'image/png'});
  assert.equal((await f.call(row.candidates[0].previewUrl)).status,200);
  assert.equal((await f.call(prefix+'/approve','POST',f.upload(row.revision,{front:raster},{candidateIndex:1}))).status,400);
  const retry=await(await f.call(prefix+'/search','POST',{})).json();
  assert.ok(retry.request.revision>row.revision);
  assert.equal((await f.call(source.previewUrl)).status,409);
  assert.equal((await f.call(retry.request.candidates[0].previewUrl)).status,200);
  const save=await f.call(prefix+'/approve','POST',f.upload(retry.request.revision,{front:raster,top:pixel},fromCandidate));
  assert.equal(save.status,200);
  const published=(await save.json()).request;
  assert.equal(published.status,'approved');assert.equal(published.blueprint.credit,candidate.credit);assert.equal(published.blueprint.license,candidate.license);
  assert.equal(published.blueprint.sourceUrl,candidate.sourceUrl);assert.equal(published.blueprint.candidateIndex,0);
  assert.deepEqual(Object.keys(published.blueprint.views).sort(),['front','top']);
  const vehicle=await f.enqueue({...sedan,id:'next-client'});
  assert.equal(vehicle.blueprint.key,'bp-'+row.id);assert.equal(vehicle.blueprint_lookup.status,'approved');
  assert.ok(!('candidateIndex' in vehicle.blueprint));
  const entry=(await(await f.call('/api/blueprints/catalog','GET',null,null)).json()).blueprints[0];
  assert.equal(entry.key,vehicle.blueprint.key);assert.doesNotMatch(JSON.stringify(entry),/objectKey|imageUrl|private-id|identity_json|candidateIndex/);
  const asset=await f.call(entry.views.front.src,'GET',null,null);assert.equal(asset.status,200);assert.equal(asset.headers.get('content-type'),'image/png');assert.match(asset.headers.get('cache-control'),/immutable/);
  assert.equal((await f.call(entry.views.front.src,'HEAD',null,null)).status,200);
  assert.equal((await f.call(entry.views.front.src.replace('front.png','rear.png'),'GET',null,null)).status,404);
});
test('a shop upload is validated, retryable, preserves existing views and rejects an ambiguous body even with source rights',async t=>{
  const f=finderFixture(t);await f.enqueue(sedan);const row=f.row(),path=home+'/'+row.id+'/approve';
  for(const input of [f.upload(1,{side:raster},{rightsConfirmed:false}),f.upload(1,{},{rightsConfirmed:true}),f.upload(1,{side:raster},{license:''}),f.upload(1,{side:raster},{sourceUrl:'javascript:alert(1)'}),f.upload(1,{extra:raster})]){
    assert.equal((await f.call(path,'POST',input)).status,400);
  }
  assert.equal((await f.call(path,'POST',f.upload(1,{side:'bad image'}))).status,415);
  assert.equal(f.keys.size,0);
  assert.equal((await f.call(path,'POST',f.upload(1,{side:raster}))).status,200);
  const existing=(await f.list())[0];
  const addr=existing.blueprint.views.side.src;
  assert.equal((await f.call(path,'POST',f.upload(1,{side:raster}))).status,200);
  assert.equal((await f.call(path,'POST',f.upload(existing.revision,{side:pixel}))).status,409);
  assert.equal((await f.call(path,'POST',f.upload(existing.revision,{top:pixel},{credit:'A different supplier'}))).status,409);
  assert.equal((await f.call(path,'POST',f.upload(existing.revision,{top:pixel}))).status,200);
  assert.equal((await f.list())[0].blueprint.views.side.src,addr);
  assert.equal(f.keys.size,2);
  const cutoff=await f.enqueue({year:1986,make:'Nissan',model:'200SX',body_style:'unknown',label:'Shop S12'});
  assert.equal(cutoff.blueprint_lookup.needsBodyStyle,true);
  const ambiguous=(await f.list()).find(r=>r.needsBodyStyle);
  assert.equal((await f.call(home+'/'+ambiguous.id+'/approve','POST',f.upload(ambiguous.revision,{side:raster}))).status,409);
});
test('object write failure and competing approvals keep a complete catalog with no unpublished image accessible',async t=>{
  const f=finderFixture(t);await f.enqueue(sedan);const row=f.row(),path=home+'/'+row.id+'/approve';
  const put=f.env.BUCKET.put;let count=0;
  f.env.BUCKET.put=async(key,bytes)=>{await put(key,bytes);if(++count===2)throw new Error('storage failure');};
  await assert.rejects(f.call(path,'POST',f.upload(1,{side:raster,top:pixel})),/storage failure/);
  assert.equal(f.keys.size,0);assert.equal(f.row().approved_json,null);
  f.env.BUCKET.put=put;
  const raced=await Promise.all([f.call(path,'POST',f.upload(1,{side:raster})),f.call(path,'POST',f.upload(1,{side:pixel}))]);
  assert.deepEqual(raced.map(r=>r.status).sort(),[200,409]);assert.equal(f.keys.size,1);assert.equal(f.row().revision,2);
});

test('status traffic recovers previously missed vehicle additions, even without opening the directory',async t=>{
  const f=finderFixture(t);
  f.sql.exec("CREATE TABLE shop_status(singleton INTEGER,value INTEGER,updated_at TEXT); CREATE TABLE visit_settings(id INTEGER,hours TEXT,walk_ins TEXT)");
  const insert=f.sql.prepare('INSERT INTO vehicles(id,label,year,make,model,body_style) VALUES(?,?,?,?,?,?)');
  for(let i=0;i<20;i++)insert.run(String(i).padStart(2,'0'),'Private nickname',null,'','','unknown');
  insert.run('zz','Private customer label',sedan.year,sedan.make,sedan.model,sedan.body_style);
  insert.run('zz2','Another private customer',sedan.year,sedan.make,sedan.model,sedan.body_style);
  insert.run('zz3','Generation conflict',2008,'Mercedes-Benz','C280 W202','sedan');
  const prepare=f.env.DB.prepare;
  f.env.DB.prepare=()=>{throw Error('Catalog temporarily offline');};
  assert.equal((await f.enqueue(sedan)).blueprint_lookup.status,'unavailable');
  f.env.DB.prepare=prepare;
  let clock=Date.now();
  t.mock.method(Date,'now',()=>clock);
  // The public meter returns only its own data. Its first bounded pass visits twenty unidentified cars.
  const publicClock=async(ctx)=>siteApi(new Request(base+'/api/status'),f.env,ctx);
  const first=f.context();
  assert.deepEqual(await (await publicClock(first)).json(),{value:null,lastReportedValue:null,updatedAt:null,hours:'',walkIns:'unknown'});
  await first.finish();
  assert.equal(f.row(),undefined);
  assert.equal(f.sql.prepare('SELECT vehicle_cursor FROM blueprint_watchdog').get().vehicle_cursor,'19');
  clock+=61000;
  // A staff-list visit continues the same durable cursor and uses an injected search provider.
  const second=f.context();
  await f.call(home,'GET',null,'mechanic',{ctx:second});await second.finish();
  assert.equal(f.row().status,'review');
  assert.equal(f.outbound.length,1);
  assert.deepEqual(f.outbound[0],{year:1998,make:'Honda',model:'Civic',bodyStyle:'sedan',chassis:''});
  assert.doesNotMatch(JSON.stringify(f.row()),/private|nickname|another|customer/i);
  assert.equal(f.sql.prepare('SELECT vehicle_cursor FROM blueprint_watchdog').get().vehicle_cursor,'');
});

test('global due work includes expired leases and failed refreshes beyond the displayed page, with a shared cooldown',async t=>{
  const f=finderFixture(t);
  for(let i=0;i<32;i++)await f.enqueue({...sedan,year:1990+i});
  const rows=f.sql.prepare('SELECT * FROM blueprint_requests ORDER BY id').all();
  f.sql.exec("UPDATE blueprint_requests SET status='review',updated_at='2020-01-01',due_at=0");
  const park=f.sql.prepare("UPDATE blueprint_requests SET status=?,attempts=?,lease_token=?,due_at=?,updated_at='2010-01-01' WHERE id=?");
  park.run('searching',1,'abandoned',1,rows[0].id);
  park.run('review',2,null,2,rows[1].id);
  park.run('queued',0,null,3,rows[2].id);
  park.run('unavailable',0,null,4,rows[3].id);
  park.run('searching',1,'active',Date.now()+120000,rows[4].id);
  park.run('approved',0,null,0,rows[5].id);
  const tick=async ctx=>(await (await f.call(home,'GET',null,'mechanic',{ctx})).json()).requests;
  let clock=Date.now();t.mock.method(Date,'now',()=>clock);
  const a=f.context(),b=f.context();
  const [page]=await Promise.all([tick(a),tick(b)]);
  assert.equal(page.length,25);
  assert.equal(page.some(item=>item.id===rows[0].id),false);
  await Promise.all([a.finish(),b.finish()]);
  assert.equal(f.outbound.length,3);
  // A new binding object models a cold worker sharing the same D1 database.
  f.env.DB={prepare:f.env.DB.prepare};
  const cold=f.context();await tick(cold);await cold.finish();
  assert.equal(f.outbound.length,3);
  clock+=61000;
  const c=f.context();await tick(c);await c.finish();
  assert.equal(f.outbound.length,4);
  const check=f.sql.prepare('SELECT status,attempts,lease_token FROM blueprint_requests WHERE id=?');
  for(const row of rows.slice(0,4))assert.deepEqual({...check.get(row.id)},{status:'review',attempts:0,lease_token:null});
  assert.equal(check.get(rows[4].id).lease_token,'active');
  assert.equal(check.get(rows[5].id).status,'approved');
});

test('previously previewed mislabeled S12 hatch sheet stays blocked for the notchback at review and save',async t=>{
  const f=finderFixture(t);
  await f.enqueue({year:1986,make:'Nissan',model:'200SX',body_style:'coupe'});
  const row=f.row(),path=home+'/'+row.id;
  const sheet={...candidate,title:'1984 Nissan Silvia S12 Coupe',sourceUrl:'https://getoutlines.com/blueprints/7259/1984-nissan-silvia-s12-2--sx-gazelle-coupe-blueprints'};
  f.sql.prepare("UPDATE blueprint_requests SET status='review',candidates_json=?,previewed_json=? WHERE id=?")
    .run(JSON.stringify([sheet,candidate,{...candidate,imageUrl:mislabeledS12Raster}]),JSON.stringify({0:1,2:1}),row.id);
  const [stale,other,staleImage]=(await f.list())[0].candidates;
  assert.equal(stale.importable,false);assert.equal(stale.previewUrl,null);assert.match(stale.title,/hatchback/);
  assert.equal(other.index,1);assert.equal(other.importable,true);
  assert.equal(staleImage.index,2);assert.equal(staleImage.importable,false);
  assert.equal((await f.call(path+'/approve','POST',f.upload(1,{side:pixel},{candidateIndex:2}))).status,409);
  assert.equal((await f.call(path+'/candidates/0/image?revision=1')).status,409);
  assert.equal((await f.call(path+'/approve','POST',f.upload(1,{side:pixel},{candidateIndex:0}))).status,409);
  assert.equal((await f.call(path+'/approve','POST',f.upload(1,{side:pixel},{sourceUrl:sheet.sourceUrl}))).status,409);
  assert.equal((await f.call(path+'/approve','POST',f.upload(1,{side:pixel},{sourceUrl:mislabeledS12Raster+'#side'}))).status,409);
  assert.equal(f.row().approved_json,null);assert.equal(f.keys.size,0);
});

test('park ambiguous S12 lookups until the body is confirmed while genuine misses stay on the weekly clock',async t=>{
  const f=finderFixture(t),ctx=f.context();
  const car={year:1986,make:'Nissan',model:'200SX',body_style:'sedan'};
  let clock=Date.now();t.mock.method(Date,'now',()=>clock);
  const blocked=await f.enqueue(car,ctx);
  await ctx.finish();
  assert.equal(ctx.tasks.length,0);assert.equal(blocked.blueprint_lookup.status,'needs_details');
  const [pending]=await f.list();
  assert.equal((await f.call(home+'/'+pending.id+'/search','POST',{})).status,409);
  assert.equal(pending.status,'needs_details');
  const confirmed={...car,body_style:'coupe'};
  let queries=0;f.services.discover=async()=>{queries++;return [];};
  const fix=f.context();await f.enqueue(confirmed,fix);await fix.finish();assert.equal(queries,1);
  const tick=async()=>{const ctx=f.context();await f.call(home,'GET',null,'mechanic',{ctx});await ctx.finish();};
  clock+=6*86400000;await tick();assert.equal(queries,1);
  clock+=86400000;await tick();assert.equal(queries,2);
  const saved=f.sql.prepare('SELECT id,attempts,revision FROM blueprint_requests WHERE id=?').get(pending.id);
  assert.equal(saved.attempts,0);assert.equal(saved.revision,1);
  f.env.DB.prepare=()=>{throw Error('Catalog temporarily offline');};
  const offline=await f.enqueue(car);
  assert.equal(offline.blueprint_lookup.status,'needs_details');
  assert.equal(offline.blueprint_lookup.needsBodyStyle,true);assert.equal(offline.blueprint_lookup.identity.chassis,'S12');
});

test('a confirmed notchback with reference-only findings is checked next week and parks when a usable sheet appears',async t=>{
  const f=finderFixture(t);
  const notch={year:1986,make:'Nissan',model:'200SX',body_style:'coupe'};
  const commission={...paid,title:'1986 Nissan S12 coupe commission'};
  const sheet={...candidate,title:'1986 Nissan S12 notchback sheet'};
  let calls=0,clock=Date.now();
  t.mock.method(Date,'now',()=>clock);
  f.services.discover=async()=>++calls===1?[commission]:[sheet,commission];
  const initial=f.context();await f.enqueue(notch,initial);await initial.finish();
  const row=f.row();
  assert.equal(row.status,'unavailable');assert.equal(JSON.parse(row.candidates_json)[0].title,commission.title);
  const tick=async()=>{const ctx=f.context();await f.call(home,'GET',null,'mechanic',{ctx});await ctx.finish();};
  const week=7*86400000;
  clock+=week-60000;await tick();assert.equal(calls,1);
  clock+=60000;await tick();assert.equal(calls,2);
  const ready=f.row();assert.equal(ready.status,'review');
  const review=(await f.list())[0];assert.equal(review.candidates[0].importable,true);
  clock+=week;await tick();assert.equal(calls,2);
  assert.equal(f.row().revision,ready.revision);
});

test('upgrade restores old reference-only and mislabeled reviews without disturbing a usable, ambiguous, or approved drawing',async t=>{
  const f=finderFixture(t,{installWatchdog:false});
  const car={year:1986,make:'Nissan',model:'200SX',body_style:'coupe'};
  const mislabeled={...candidate,sourceUrl:'https://getoutlines.com/blueprints/7259/1984-nissan-silvia-s12-2--sx-gazelle-coupe-blueprints'};
  const originalApproval=JSON.stringify({title:'Shop original',views:{}});
  const oldReview=f.sql.prepare("UPDATE blueprint_requests SET status=?,revision=4,due_at=1,candidates_json=?,approved_json=? WHERE id=?");
  const saved=[];
  for(const [year,body,candidates,approved] of [[1984,'coupe',[paid],null],[1985,'coupe',[mislabeled],null],[1986,'coupe',[mislabeled,candidate],null],[1987,'sedan',[paid],null],[1988,'coupe',[paid],originalApproval]]){
    await f.enqueue({...car,year,body_style:body});
    const row=f.sql.prepare('SELECT id FROM blueprint_requests WHERE json_extract(identity_json,\'$.year\')=?').get(year);
    oldReview.run(approved?'approved':'review',JSON.stringify(candidates),approved,row.id);
    saved.push(row.id);
  }
  f.sql.exec(finderWatchdogMigration);
  const byId=id=>f.sql.prepare('SELECT * FROM blueprint_requests WHERE id=?').get(id);
  assert.deepEqual(saved.map(id=>byId(id).status),['unavailable','unavailable','review','review','approved']);
  assert.deepEqual(saved.map(id=>byId(id).revision),[5,5,4,4,4]);
  assert.equal(byId(saved[1]).due_at,1);assert.equal(JSON.parse(byId(saved[1]).candidates_json)[0].sourceUrl,mislabeled.sourceUrl);
  const oldApproved=byId(saved[4]);
  const path=home+'/'+saved[0]+'/approve';
  assert.equal((await f.call(path,'POST',f.upload(4,{side:pixel}))).status,409);
  assert.equal((await f.call(path,'POST',f.upload(5,{side:pixel}))).status,200);
  const freshApproved=byId(saved[0]);
  let queryPlan='';
  const prepare=f.env.DB.prepare;
  f.env.DB.prepare=query=>{
    if(query.startsWith('SELECT * FROM blueprint_requests WHERE (')){
      queryPlan=f.sql.prepare('EXPLAIN QUERY PLAN '+query).all(Date.now(),3).map(row=>row.detail).join(' ');
    }
    return prepare(query);
  };
  const ctx=f.context();await f.call(home,'GET',null,'mechanic',{ctx});await ctx.finish();
  assert.equal(f.outbound.length,1);assert.equal(f.outbound[0].year,1985);
  assert.match(queryPlan,/SEARCH blueprint_requests USING INDEX blueprint_requests_due/);
  assert.deepEqual(byId(saved[0]),freshApproved);assert.deepEqual(byId(saved[4]),oldApproved);
});

test('a shop original approved after an abandoned search lease survives its late provider response',async t=>{
  const f=finderFixture(t);
  let clock=Date.now();t.mock.method(Date,'now',()=>clock);
  const car={year:1986,make:'Nissan',model:'200SX',body_style:'coupe'};
  f.services.discover=async()=>[paid];
  const first=f.context();await f.enqueue(car,first);await first.finish();
  clock+=7*86400000;
  let resolveSearch;
  f.services.discover=()=>new Promise(resolve=>{resolveSearch=resolve;});
  const ctx=f.context();await f.call(home,'GET',null,'mechanic',{ctx});
  await new Promise(resolve=>setImmediate(resolve));
  const running=f.row();assert.equal(running.status,'searching');
  clock=running.due_at+1;
  assert.equal((await f.call(home+'/'+running.id+'/approve','POST',f.upload(running.revision,{side:pixel}))).status,200);
  const approved=f.row();
  resolveSearch([candidate]);await ctx.finish();
  assert.deepEqual(f.row(),approved);assert.equal(f.keys.size,1);
});

test('upgrade retires a mislabeled coupe approval while preserving its old pins, image and attribution',async t=>{
  const f=finderFixture(t,{installWatchdog:false});
  const car={year:1986,make:'Nissan',model:'200SX',body_style:'coupe'};
  const byId=id=>f.sql.prepare('SELECT * FROM blueprint_requests WHERE id=?').get(id);
  await f.enqueue(car);
  const id=f.row().id,key='bp-'+id,path=home+'/'+id;
  assert.equal((await f.call(path+'/approve','POST',f.upload(1,{side:pixel}))).status,200);
  const sourceUrl='https://getoutlines.com/blueprints/7259/1984-nissan-silvia-s12-2--sx-gazelle-coupe-blueprints';
  const original=JSON.stringify({...JSON.parse(byId(id).approved_json),title:'1984 Nissan Silvia S12 Coupe',sourceUrl});
  f.sql.prepare('UPDATE blueprint_requests SET approved_json=? WHERE id=?').run(original,id);
  // The same source can be correctly identified as a hatch. A different coupe drawing can be valid.
  const insert=f.sql.prepare("INSERT INTO blueprint_requests(id,identity_key,identity_json,status,updated_at,approved_json) VALUES(?,?,?,'approved','2026-01-01',?)");
  const controls=[];
  for(const [year,style,url] of [[1986,'hatchback',sourceUrl],[1985,'hatchback',mislabeledS12Raster],[1985,'coupe',''],[1984,'coupe',sourceUrl.replace('/7259/','/72590/')]]){
    const rowId=crypto.randomUUID(),spec={...JSON.parse(byId(id).identity_json),year,bodyStyle:style};
    insert.run(rowId,[year,'nissan','200sx',style,'s12'].join('|'),JSON.stringify(spec),JSON.stringify({...JSON.parse(original),sourceUrl:url}));
    controls.push(byId(rowId));
  }
  const rasterId=crypto.randomUUID(),rasterSpec={...JSON.parse(byId(id).identity_json),year:1987};
  const rasterApproval=JSON.stringify({...JSON.parse(original),sourceUrl:mislabeledS12Raster+'?download=1'});
  insert.run(rasterId,'1987|nissan|200sx|coupe|s12',JSON.stringify(rasterSpec),rasterApproval);
  const origin=byId(id),point={id:crypto.randomUUID(),x:13.75,y:92,drawing:key,view:'side'};
  f.sql.exec('CREATE TABLE service_records(map_points TEXT)');
  f.sql.prepare('INSERT INTO service_records VALUES(?)').run(JSON.stringify([point]));
  f.sql.exec(finderWatchdogMigration);
  const archived=byId(id);
  assert.notEqual(archived.identity_key,origin.identity_key);
  assert.equal(archived.approved_json,original);assert.equal(archived.status,'approved');
  assert.equal(archived.revision,origin.revision+1);
  assert.equal(byId(rasterId).identity_key,'retired:'+rasterId);
  assert.equal(byId(rasterId).approved_json,rasterApproval);
  for(const control of controls)assert.deepEqual(byId(control.id),control);
  assert.equal((await f.list()).some(row=>row.id===id),false);
  for(const endpoint of ['catalog','library']){
    const response=await f.call('/api/blueprints/'+endpoint,'GET',null,null);
    const entries=(await response.json()).blueprints;
    assert.equal(entries.some(row=>row.key===key),false);
    assert.ok(entries.some(row=>row.key==='bp-'+controls[0].id));
  }
  assert.equal((await f.call(home+'?request='+id)).status,410);
  assert.equal((await f.call(path+'/approve','POST',f.upload(origin.revision,{top:pixel}))).status,410);
  assert.equal((await f.call(path+'/approve','POST',f.upload(archived.revision,{top:pixel}))).status,410);
  assert.equal(f.keys.size,1);
  const records=f.sql.prepare('SELECT map_points FROM service_records').all();
  assert.deepEqual(JSON.parse(records[0].map_points),[point]);
  const vehicle=await vehicleWithDrawings(car,records,f.env,null,{staff:true});
  assert.equal(vehicle.blueprint,undefined);
  assert.equal(vehicle.blueprint_lookup.status,'queued');
  assert.notEqual(vehicle.blueprint_lookup.requestId,id);
  const [frame]=vehicle.blueprint_history;
  assert.equal(frame.key,key);assert.match(frame.caption,/historical.*hatchback/i);
  assert.equal(frame.sourceUrl,sourceUrl);assert.equal(frame.credit,JSON.parse(original).credit);
  assert.equal(frame.views.side.src,'/api/blueprints/assets/'+id+'/side.png');
  const image=await f.call(frame.views.side.src,'GET',null,null);
  assert.equal(image.status,200);assert.deepEqual(Buffer.from(await image.arrayBuffer()),pixel);
  // The new identity can accept a genuine approval without altering the old frame.
  const current=vehicle.blueprint_lookup.requestId;
  assert.equal((await f.call(home+'/'+current+'/approve','POST',f.upload(1,{top:pixel},{title:'Shop notchback'}))).status,200);
  const reopened=await vehicleWithDrawings(car,records,f.env);
  assert.equal(reopened.blueprint.key,'bp-'+current);assert.deepEqual(reopened.blueprint_history,[frame]);
});

test('known explicit generation conflicts stop discovery and automatic artwork',async t=>{
 const f=finderFixture(t),ctx=f.context();
 for(const vehicle of [{year:1995,make:'Nissan',model:'200SX S12',body_style:'coupe'}, {year:2008,make:'Mercedes-Benz',model:'W202',body_style:'sedan'}]){
  const result=await f.enqueue(vehicle,ctx);assert.equal(result.blueprint_lookup.status,'needs_generation_review');assert.equal(result.blueprint,undefined);
 }
 assert.equal(f.sql.prepare('SELECT count(*) n FROM blueprint_requests').get().n,0);assert.equal(ctx.tasks.length,0);
});

test('reviewed exact identity overrides bundled family only for matching year chassis and body',async t=>{
 const f=finderFixture(t),car={year:1986,make:'Nissan',model:'200SX',body_style:'coupe'},key='1986|nissan|200sx|coupe|s12';
 const identity={year:1986,make:'Nissan',model:'200SX',bodyStyle:'coupe',chassis:'S12'};
 const approved={title:'Exact identity reviewed sheet',views:{side:{width:100,height:40}},credit:'Fixture',license:'CC0'};
 f.sql.prepare("INSERT INTO blueprint_requests(id,identity_key,identity_json,status,approved_json,updated_at) VALUES(?,?,?,'approved',?,?)").run('test-exact',key,JSON.stringify(identity),JSON.stringify(approved),new Date().toISOString());
 assert.equal((await f.enqueue(car)).blueprint?.key,'bp-test-exact');
 for(const patch of [{year:1985},{bodyStyle:'hatchback'},{chassis:'S13'}]){
  f.sql.prepare('UPDATE blueprint_requests SET identity_json=?').run(JSON.stringify({...identity,...patch}));
  assert.equal((await f.enqueue(car)).blueprint,undefined);
 }
 assert.equal((await f.enqueue({...car,year:1985})).blueprint,undefined);
 assert.equal((await f.enqueue({...car,body_style:'hatchback'})).blueprint,undefined);
});

test('an approved exact hatchback sheet takes precedence over the active hatchback family without creating other requests',async t=>{
  const f=finderFixture(t),car={year:1986,make:'Nissan',model:'200SX',body_style:'hatchback'};
  const identity={year:1986,make:'Nissan',model:'200SX',bodyStyle:'hatchback',chassis:'S12'};
  const approved={title:'1986 hatchback shop drawing',views:{side:{width:100,height:40}},credit:'Fixture',license:'CC0'};
  f.sql.prepare("INSERT INTO blueprint_requests(id,identity_key,identity_json,status,approved_json,updated_at) VALUES(?,?,?,'approved',?,?)")
    .run('exact-hatch','1986|nissan|200sx|hatchback|s12',JSON.stringify(identity),JSON.stringify(approved),new Date().toISOString());
  const ctx=f.context();
  const [exact,other]=await f.enrich([car,{...car,year:1985}],ctx);
  assert.equal(exact.blueprint.key,'bp-exact-hatch');
  assert.equal(other.blueprint,undefined);
  assert.equal(other.blueprint_lookup,undefined);
  assert.equal(ctx.tasks.length,0);
  assert.equal(f.sql.prepare('SELECT count(*) n FROM blueprint_requests').get().n,1);
});

test('the watchdog parks a pre-v38 conflicting generation request and runs the next eligible search',async t=>{
  const f=finderFixture(t),id=crypto.randomUUID();
  const spec={year:2008,make:'Mercedes-Benz',model:'C280',chassis:'W202',bodyStyle:'sedan'};
  f.sql.prepare('INSERT INTO blueprint_requests(id,identity_key,identity_json,updated_at) VALUES(?,?,?,?)')
    .run(id,'2008|mercedes benz|c280|sedan|w202',JSON.stringify(spec),new Date().toISOString());
  await f.enqueue(sedan);
  const ctx=f.context();
  const list=await (await f.call(home,'GET',null,'mechanic',{ctx})).json();
  assert.equal(list.requests.find(row=>row.id===id).status,'needs_generation_review');
  await ctx.finish();
  assert.deepEqual(f.outbound.map(identity=>identity.model),['Civic']);
  const held=f.sql.prepare('SELECT status,attempts FROM blueprint_requests WHERE id=?').get(id);
  assert.equal(held.status,'review');
  assert.equal(held.attempts,0);
  assert.equal((await f.call(home+'/'+id+'/search','POST')).status,409);
  assert.equal((await f.call(home+'/'+id+'/approve','POST',f.upload(2,{side:raster}))).status,409);
});
