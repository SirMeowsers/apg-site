import {MERCEDES_PAINTS,mercedesPaintHex} from '../src/mercedes-paint-catalog.mjs';
import {test} from 'node:test';import assert from 'node:assert/strict';import {DatabaseSync} from 'node:sqlite';import fs from 'node:fs';import os from 'node:os';import path from 'node:path';import {api,cleanImage} from '../src/api.mjs';
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'apg-test-'));const dbfile=path.join(dir,'db.sqlite');let sql=new DatabaseSync(dbfile);for(const file of fs.readdirSync(new URL('../../drizzle/',import.meta.url)).filter(x=>x.endsWith('.sql')).sort())sql.exec(fs.readFileSync(new URL('../../drizzle/'+file,import.meta.url),'utf8'));
const DB={prepare(q){return {bind(...params){return{async first(){return sql.prepare(q).get(...params)||null},async all(){return{results:sql.prepare(q).all(...params)}},async run(){return{meta:sql.prepare(q).run(...params)}}}},async first(){return sql.prepare(q).get()||null},async all(){return{results:sql.prepare(q).all()}}}}};
const BUCKET={async put(k,b){fs.writeFileSync(path.join(dir,k.replaceAll('/','_')),b)},async get(k){const f=path.join(dir,k.replaceAll('/','_'));return fs.existsSync(f)?{body:fs.readFileSync(f)}:null},async delete(k){fs.rmSync(path.join(dir,k.replaceAll('/','_')),{force:true})}};
const env={DB,BUCKET,APG_EDITOR_IDS:'["owner","arturo-a","arturo-b"]'},origin='https://apg.example';
function req(p,m='GET',d,id='owner',originValue=origin,ct='application/json'){let h={origin:originValue};if(id){h['oai-authenticated-user-id']=id;h['oai-authenticated-user-email']=id+'@example.test';}if(m!=='GET')h['content-type']=ct;return new Request(origin+p,{method:m,headers:h,body:m==='GET'?undefined:ct==='application/json'?JSON.stringify(d):d});}
let job,photo;const vals={title:'Actual test job',vehicle:'Test car',description:'Test only'};
const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Wl2nS8AAAAASUVORK5CYII=','base64');
test('anonymous write denied',async()=>assert.equal((await api(req('/api/admin/jobs','POST',vals,null),env)).status,401));
test('unapproved user denied',async()=>assert.equal((await api(req('/api/admin/jobs','POST',vals,'stranger'),env)).status,403));
test('empty allowlist fails closed',async()=>assert.equal((await api(req('/api/admin/jobs','POST',vals),{...env,APG_EDITOR_IDS:'[]'})).status,403));
test('invalid allowlist fails closed',async()=>assert.equal((await api(req('/api/admin/jobs','POST',vals),{...env,APG_EDITOR_IDS:'oops'})).status,403));
test('missing storage fails closed',async()=>assert.equal((await api(req('/api/admin/jobs','POST',vals),{...env,DB:null})).status,503));
test('cross-origin write denied',async()=>assert.equal((await api(req('/api/admin/jobs','POST',vals,'owner','https://evil.test'),env)).status,403));
test('client body cannot grant authority',async()=>assert.equal((await api(req('/api/admin/jobs','POST',{...vals,author_id:'owner'},'stranger'),env)).status,403));
test('create persistent draft',async()=>{const r=await api(req('/api/admin/jobs','POST',vals),env);assert.equal(r.status,201);job=(await r.json()).id;assert.equal(sql.prepare('SELECT author_id FROM jobs WHERE id=?').get(job).author_id,'owner');});
test('public cannot see draft',async()=>assert.equal((await (await api(req('/api/jobs','GET',null,null),env)).json()).jobs.length,0));
test('store valid photo',async()=>{const r=await api(req(`/api/admin/jobs/${job}/photos`,'POST',png,'arturo-a',origin,'image/png'),env);assert.equal(r.status,201);photo=(await r.json()).id;});
test('draft photo inaccessible to anonymous',async()=>assert.equal((await api(req('/api/photos/'+photo,'GET',null,null),env)).status,404));
test('draft photo readable by approved other editor',async()=>assert.equal((await api(req('/api/photos/'+photo,'GET',null,'arturo-b'),env)).status,200));
test('SVG and fake JPEG rejected',async()=>{assert.throws(()=>cleanImage(Buffer.from('<svg/>'),'image/svg+xml'));assert.throws(()=>cleanImage(Buffer.from('<script>x</script>'),'image/jpeg'));});
test('oversize image rejected',()=>assert.throws(()=>cleanImage(new Uint8Array(10485761),'image/png')));
test('separate editor publishes job',async()=>assert.equal((await api(req('/api/admin/jobs/'+job,'PATCH',{...vals,status:'published'},'arturo-b'),env)).status,200));
test('public sees published job and photo',async()=>{const d=await (await api(req('/api/jobs','GET',null,null),env)).json();assert.equal(d.jobs[0].photos[0].id,photo);assert.equal((await api(req('/api/photos/'+photo,'GET',null,null),env)).status,200);});
test('photos cannot be changed on published job',async()=>assert.equal((await api(req(`/api/admin/jobs/${job}/photos`,'POST',png,'owner',origin,'image/png'),env)).status,409));
test('data survives DB reopen',async()=>{sql.close();sql=new DatabaseSync(dbfile);assert.equal((await (await api(req('/api/jobs','GET',null,null),env)).json()).jobs[0].id,job);assert.equal((await api(req('/api/photos/'+photo,'GET',null,null),env)).status,200);});
test('shop-set busy status persists',async()=>{assert.equal((await api(req('/api/admin/status','PUT',{value:4},'arturo-a'),env)).status,200);assert.equal((await (await api(req('/api/status','GET',null,null),env)).json()).value,4);});
test('out of range status denied',async()=>assert.equal((await api(req('/api/admin/status','PUT',{value:7}),env)).status,400));
test('old busy status is no longer current but preserves the last reported reading and time',async()=>{sql.prepare("UPDATE shop_status SET updated_at='2000-01-01T00:00:00Z'").run();const data=await (await api(req('/api/status','GET',null,null),env)).json();assert.equal(data.value,null);assert.equal(data.lastReportedValue,4);assert.equal(data.updatedAt,'2000-01-01T00:00:00Z');});
test('archiving hides job and photos without deletion',async()=>{await api(req('/api/admin/jobs/'+job,'PATCH',{...vals,status:'archived'}),env);assert.equal((await (await api(req('/api/jobs','GET',null,null),env)).json()).jobs.length,0);assert.equal((await api(req('/api/photos/'+photo,'GET',null,null),env)).status,404);assert.equal(sql.prepare('SELECT COUNT(*) n FROM jobs').get().n,1);});
test('revoked editor loses photo access',async()=>assert.equal((await api(req('/api/photos/'+photo,'GET',null,'arturo-a'),{...env,APG_EDITOR_IDS:'["owner"]'})).status,404));
const c1='11111111-1111-4111-8111-111111111111',c2='22222222-2222-4222-8222-222222222222';let v1,v2,record1;
const privateEnv={...env,APG_OWNER_ID:'owner',APG_CUSTOMER_STAFF_IDS:'["arturo-a","arturo-b"]'};
test('approved onboarding fixture, not an API grant',()=>{for(const [id,name,user] of [[c1,'Customer One','customer-one'],[c2,'Customer Two','customer-two']]){sql.prepare('INSERT INTO customers VALUES(?,?,?)').run(id,name,new Date().toISOString());sql.prepare('INSERT INTO customer_memberships VALUES(?,?)').run(user,id);}sql.prepare('INSERT INTO staff_customer_access VALUES(?,?)').run('arturo-a',c1);sql.prepare('INSERT INTO staff_customer_access VALUES(?,?)').run('arturo-b',c2);});
test('anonymous customer history forbidden',async()=>assert.equal((await api(req('/api/garage','GET',null,null),privateEnv)).status,401));
test('unknown customer gets no records, cannot claim by ID',async()=>{assert.deepEqual((await (await api(req('/api/garage','GET',null,'unknown'),privateEnv)).json()).vehicles,[]);assert.equal((await api(req('/api/garage','POST',{customer_id:c1},'unknown'),privateEnv)).status,405);});
test('public editor does not automatically gain customer staff access',async()=>assert.equal((await api(req('/api/staff/customers','GET',null,'arturo-a'),env)).status,403));
test('staff customer list limited to assignment',async()=>{const d=await (await api(req('/api/staff/customers','GET',null,'arturo-a'),privateEnv)).json();assert.equal(d.customers.length,1);assert.equal(d.customers[0].id,c1);});
test('staff cannot access other customer',async()=>assert.equal((await api(req('/api/staff/customers/'+c2+'/vehicles','GET',null,'arturo-a'),privateEnv)).status,404));
test('assigned staff and owner can add vehicle',async()=>{v1=(await (await api(req('/api/staff/customers/'+c1+'/vehicles','POST',{label:'Customer one car'},'arturo-a'),privateEnv)).json()).id;v2=(await (await api(req('/api/staff/customers/'+c2+'/vehicles','POST',{label:'Customer two car'},'owner'),privateEnv)).json()).id;assert.ok(v1&&v2);});
test('customer only sees their own vehicle',async()=>{const d=await (await api(req('/api/garage','GET',null,'customer-one'),privateEnv)).json();assert.equal(d.vehicles.length,1);assert.equal(d.vehicles[0].id,v1);});
test('cross-customer guessed vehicle ID denied',async()=>assert.equal((await api(req('/api/garage/vehicles/'+v2,'GET',null,'customer-one'),privateEnv)).status,404));
test('staff adds private service record',async()=>{const r=await api(req('/api/staff/vehicles/'+v1+'/records','POST',{title:'Service test',customer_summary:'Completed customer-visible work.',staff_notes:'Private diagnostic note',status:'completed',service_date:'2026-11-14'},'arturo-a'),privateEnv);assert.equal(r.status,201);record1=(await r.json()).id;});
test('customer history excludes staff notes and identities',async()=>{const d=await (await api(req('/api/garage/vehicles/'+v1,'GET',null,'customer-one'),privateEnv)).json();assert.equal(d.records[0].title,'Service test');assert.equal('staff_notes' in d.records[0],false);assert.equal('updated_by' in d.records[0],false);});
test('customer cannot edit service record',async()=>assert.equal((await api(req('/api/staff/records/'+record1,'PATCH',{status:'completed'},'customer-one'),privateEnv)).status,403));
test('unassigned staff cannot read records',async()=>assert.equal((await api(req('/api/staff/vehicles/'+v1+'/records','GET',null,'arturo-b'),privateEnv)).status,404));
test('customer data never appears in public bulletin',async()=>{const d=await (await api(req('/api/jobs','GET',null,null),privateEnv)).json();assert.equal(JSON.stringify(d).includes('Service test'),false);});
test('customer grant removal takes effect immediately',async()=>{sql.prepare('DELETE FROM customer_memberships WHERE user_id=?').run('customer-one');assert.equal((await api(req('/api/garage/vehicles/'+v1,'GET',null,'customer-one'),privateEnv)).status,404);});
test('customer cannot set busy meter',async()=>assert.equal((await api(req('/api/admin/status','PUT',{value:3},'customer-two'),privateEnv)).status,403));
test('busy meter integer endpoints and step accepted',async()=>{for(const value of [0,1,2,3,4,5,6])assert.equal((await api(req('/api/admin/status','PUT',{value}),env)).status,200);assert.equal((await api(req('/api/admin/status','PUT',{value:2.5}),env)).status,400);});
test('JPEG metadata after entropy scan is stripped, not leaked',()=>{const segment=(marker,payload)=>Buffer.concat([Buffer.from([255,marker,(payload.length+2)>>8,(payload.length+2)&255]),payload]);const sof=segment(0xc2,Buffer.from([8,0,1,0,1,1,1,0x11,0]));const sos=segment(0xda,Buffer.from([1,1,0,0,63,0]));const secret=Buffer.from('GPS:PRIVATE!');const image=Buffer.concat([Buffer.from([255,216]),sof,sos,Buffer.from([1,255,0,2]),segment(0xfe,secret),segment(0xe1,secret),sos,Buffer.from([3]),Buffer.from([255,217])]);const cleaned=Buffer.from(cleanImage(image,'image/jpeg'));assert.equal(cleaned.includes(secret),false);assert.equal(cleaned.at(-1),217);assert.ok(cleaned.includes(Buffer.from([1,255,0,2])));});
test('publish during upload atomically rejects late photo and cleans object',async()=>{const id=(await (await api(req('/api/admin/jobs','POST',vals),env)).json()).id;let key;const racingBucket={...BUCKET,async put(k,b,o){key=k;await BUCKET.put(k,b,o);sql.prepare("UPDATE jobs SET status='published' WHERE id=?").run(id);}};const r=await api(req('/api/admin/jobs/'+id+'/photos','POST',png,'owner',origin,'image/png'),{...env,BUCKET:racingBucket});assert.equal(r.status,409);assert.equal(sql.prepare('SELECT COUNT(*) n FROM photos WHERE job_id=?').get(id).n,0);assert.equal(await BUCKET.get(key),null);});
test('photo ordering/removal preserves isolation, old rows and draft-only access',async()=>{
 const create=async()=> (await (await api(req('/api/admin/jobs','POST',vals),env)).json()).id;
 const upload=async id=>(await (await api(req(`/api/admin/jobs/${id}/photos`,'POST',png,'owner',origin,'image/png'),env)).json()).id;
 const id=await create(),other=await create(),a=await upload(id),b=await upload(id),foreign=await upload(other);
 const route=`/api/admin/jobs/${id}/photos`;
 assert.equal((await api(req(route,'PUT',{ids:[b,a]},null),env)).status,401);
 assert.equal((await api(req(route,'PUT',{ids:[b,a]},'stranger'),env)).status,403);
 assert.equal((await api(req(route,'PUT',{ids:[b,a]},'owner','https://evil.test'),env)).status,403);
 for(const ids of [[a,a],[a],[a,foreign],Array(11).fill(a)])assert.equal((await api(req(route,'PUT',{ids}),env)).status,400);
 assert.equal((await api(req(route,'PUT',{ids:[b,a]}),env)).status,200);
 assert.deepEqual((await (await api(req('/api/admin/jobs'),env)).json()).jobs.find(j=>j.id===id).photos.map(p=>p.id),[b,a]);
 await api(req('/api/admin/jobs/'+id,'PATCH',{...vals,status:'published'}),env);
 assert.equal((await api(req(route,'PUT',{ids:[a,b]}),env)).status,409);
 assert.equal((await api(req(route+'/'+a,'DELETE',{}),env)).status,409);
 await api(req('/api/admin/jobs/'+id,'PATCH',{...vals,status:'draft'}),env);
 assert.equal((await api(req(route+'/'+foreign,'DELETE',{}),env)).status,409);
 assert.equal((await api(req(route+'/'+a,'DELETE',{}),env)).status,200);
 assert.ok(sql.prepare('SELECT removed_at FROM photos WHERE id=?').get(a).removed_at);
 assert.equal((await api(req('/api/photos/'+a),env)).status,404);
 await api(req('/api/admin/jobs/'+id,'PATCH',{...vals,status:'published'}),env);
 const post=(await (await api(req('/api/jobs','GET',null,null),env)).json()).jobs.find(j=>j.id===id);
 assert.deepEqual(post.photos.map(p=>p.id),[b]); assert.equal((await api(req('/api/photos/'+a,'GET',null,null),env)).status,404);
 assert.ok(!JSON.stringify(post).includes('object_key')); assert.ok(!JSON.stringify(post).includes('removed_at'));
});
test.after(()=>{sql.close();fs.rmSync(dir,{recursive:true,force:true});});

test('owners report exterior issues and set paint independently of service history; assigned staff edits use the same revision',async()=>{
  const owner='exterior-customer',customer=crypto.randomUUID(),car=crypto.randomUUID(),other=crypto.randomUUID();
  const created=new Date().toISOString();
  sql.prepare('INSERT INTO customers VALUES(?,?,?)').run(customer,'Exterior test',created);
  sql.prepare('INSERT INTO customer_memberships VALUES(?,?)').run(owner,customer);
  sql.prepare('INSERT INTO staff_customer_access VALUES(?,?)').run('arturo-a',customer);
  for(const [id,label] of [[car,'1996 Mercedes-Benz C280'],[other,'2007 Mercedes-Benz C280']]){
    sql.prepare('INSERT INTO vehicles(id,customer_id,label,created_at) VALUES(?,?,?,?)').run(id,customer,label,created);
  }
  const route='/api/garage/vehicles/'+car+'/exterior',issueId=crypto.randomUUID(),pin=route+'/issues/'+issueId;
  const issue={id:issueId,part:'dent',position:[-225.13,31,67.1],normal:[0,0,1],description:'Rear quarter dent'};
  const send=(path,method,data,user=owner,site=origin)=>api(req(path,method,data,user,site),privateEnv);
  assert.deepEqual(await (await send(route,'GET')).json(),{revision:0,paint:null,paint_code:null,issues:[]});
  assert.equal((await send(route,'GET',null,null)).status,401);
  assert.equal((await send(route,'GET',null,'arturo-b')).status,404);
  assert.equal((await send(pin,'PUT',{issue,expected_revision:0},'unrelated-user')).status,404);
  assert.equal((await send(route.replace(car,other),'GET')).status,200);
  assert.equal((await send(route,'PATCH',{paint:'#3366ff',expected_revision:0},owner,'https://other.test')).status,403);
  assert.equal((await send(route,'PATCH',{paint:'red',expected_revision:0})).status,400);
  assert.equal((await send(pin,'PUT',{issue:{...issue,normal:[0,0,0]},expected_revision:0})).status,400);
  assert.equal((await send(pin,'PUT',{issue:{...issue,part:'made-up'},expected_revision:0})).status,400);
  assert.deepEqual(await (await send(pin,'PUT',{issue,expected_revision:0})).json(),{revision:1,paint:null,paint_code:null,issues:[issue]});
  assert.equal((await send(route,'PATCH',{paint:'#3366ff',expected_revision:0},'arturo-a')).status,409);
  assert.deepEqual(await (await send(route,'PATCH',{paint:'#3366FF',expected_revision:1},'arturo-a')).json(),{revision:2,paint:'#3366ff',paint_code:null,issues:[issue]});
  const moved={...issue,position:[-220.7,40,75]};
  assert.deepEqual(await (await send(pin,'PUT',{issue:moved,expected_revision:2})).json(),{revision:3,paint:'#3366ff',paint_code:null,issues:[moved]});
  assert.equal((await send(pin,'DELETE',{expected_revision:2},'arturo-a')).status,409);
  assert.deepEqual(await (await send(pin,'DELETE',{expected_revision:3})).json(),{revision:4,paint:'#3366ff',paint_code:null,issues:[]});
  assert.deepEqual(await (await send(route,'PATCH',{expected_revision:4,paint:null})).json(),{revision:5,paint:null,paint_code:null,issues:[]});
  const writes=await Promise.all([
    send(pin,'PUT',{issue,expected_revision:5},'arturo-a'),
    send(route,'PATCH',{paint:'#aa1100',expected_revision:5})
  ]);
  assert.deepEqual(writes.map(r=>r.status).sort(),[200,409]);
  const latest=await (await send(route,'GET')).json();
  assert.equal(latest.revision,6);
  assert.deepEqual(latest,await writes.find(r=>r.status===200).json());
  assert.equal(sql.prepare('SELECT COUNT(*) AS n FROM service_records WHERE vehicle_id=?').get(car).n,0);
});

test('Mercedes catalog selections persist by code across models and derive previews on the server',async()=>{
  const customer=crypto.randomUUID(),owner='catalog-customer',created=new Date().toISOString();
  sql.prepare('INSERT INTO customers VALUES(?,?,?)').run(customer,'Paint catalog test',created);
  sql.prepare('INSERT INTO customer_memberships VALUES(?,?)').run(owner,customer);
  const addVehicle=(label,make,model)=>{
    const id=crypto.randomUUID();
    sql.prepare('INSERT INTO vehicles(id,customer_id,label,year,make,model,created_at) VALUES(?,?,?,1996,?,?,?)').run(id,customer,label,make,model,created);
    return '/api/garage/vehicles/'+id+'/exterior';
  };
  const send=(route,method='GET',data)=>api(req(route,method,data,owner),privateEnv);
  const chip=MERCEDES_PAINTS.find(paint=>paint.code==='189');
  assert.ok(chip);
  for(const route of [addVehicle('My sedan','Mercedes-Benz','S600'),addVehicle('1996 SL500 R129','','')]){
    const saved=await send(route,'PATCH',{paint_code:'189',paint:'#ff00ff',expected_revision:0});
    assert.equal(saved.status,200);
    const expected={revision:1,paint_code:'189',paint:mercedesPaintHex(chip,{year:1996}),issues:[]};
    assert.deepEqual(await saved.json(),expected);
    assert.deepEqual(await (await send(route)).json(),expected);
    assert.equal((await send(route,'PATCH',{paint_code:'unknown',expected_revision:1})).status,400);
    assert.equal((await send(route,'PATCH',{paint_code:null,expected_revision:0})).status,409);
    assert.deepEqual(await (await send(route,'PATCH',{paint_code:'189',expected_revision:1})).json(),expected);
    assert.equal((await send(route+'/issues/'+crypto.randomUUID(),'PUT',{expected_revision:1})).status,404);
    assert.deepEqual(await (await send(route,'PATCH',{paint_code:null,expected_revision:1})).json(),{revision:2,paint_code:null,paint:null,issues:[]});
  }
  const reidentified=addVehicle('Old Mercedes label','Nissan','200SX');
  assert.equal((await send(reidentified,'PATCH',{paint_code:'189',expected_revision:0})).status,404);
});
