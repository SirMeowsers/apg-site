import {bundledBlueprintLibrary} from './blueprint-view-index.mjs';
import {bounded,cleanImage,fail,json,now,role,text,uuid} from './api.mjs';
import {customerStaff,privateAuth} from './garage-api.mjs';
import {blueprintIdentity} from './blueprint-identity.mjs';
import {builtinBlueprintFor,blueprintGenerationConflict} from './blueprint-builtins.mjs';
import {discoverBlueprints,fetchBlueprintImage,isMislabeledS12Sheet} from './blueprint-providers.mjs';

const finderAngles=['side','front','rear','top'];
const finderServices={discover:discoverBlueprints,image:fetchBlueprintImage};
const finderTasks=new WeakMap();
const finderLease=120000;
const finderSweepCooldown=new WeakMap();
const finderSweepInterval=60000;
const finderVehiclePage=20;
const finderWorkLimit=3;
const finderPendingSql="(status IN ('queued','unavailable','searching') OR (status='review' AND attempts>0)) AND json_extract(identity_json,'$.needsBodyStyle') IS NOT 1";
const finderWeek=7*86400000;
const finderImageLimit=2*1024*1024;
const finderFormLimit=8*1024*1024+512*1024;

function finderIdentityFields({year,make,model,bodyStyle,chassis,needsBodyStyle}) {
  return {year,make,model,bodyStyle:bodyStyle || 'unknown',chassis:chassis || '',needsBodyStyle:!!needsBodyStyle};
}
export function approvedBlueprint(row,review=false) {
  if(!row.approved_json)return null;
  const saved=JSON.parse(row.approved_json);
  const views={};
  for(const [angle,{width,height,hash}] of Object.entries(saved.views)) {
    views[angle]={src:'/api/blueprints/assets/'+row.id+'/'+angle+'.png',width,height,...(hash?{sha256:hash}:{})};
  }
  const {title,credit,license,sourceUrl,licenseUrl}=saved;
  const caption=row.identity_key?.startsWith('retired:')?'Historical S12 hatchback drawing':title;
  return {key:'bp-'+row.id,caption,alt:caption+' blueprint',views,sourceUrl,credit,license,licenseUrl,
    ...(review?{title,candidateIndex:saved.candidateIndex}: {})};
}
function finderGenerationConflict(spec) {
  // Older request rows keep a parsed chassis separately from the model badge.
  return blueprintGenerationConflict({...spec,label:[spec.model,spec.chassis].filter(Boolean).join(' ')});
}
function mislabeledFinderCandidate(candidate) {
  return isMislabeledS12Sheet(candidate?.sourceUrl) || isMislabeledS12Sheet(candidate?.imageUrl);
}
function finderReviewRow(row) {
  const candidates=JSON.parse(row.candidates_json).map((candidate,index)=>{
    const {title,sourceUrl,provider,credit,license,licenseUrl}=candidate;
    const mislabeled=mislabeledFinderCandidate(candidate);
    const importable=!!candidate.importable&&!mislabeled;
    return {index,title:mislabeled?'S12 hatchback (mislabeled by source)':title,sourceUrl,provider,credit,license,licenseUrl,importable,
      previewUrl:importable?'/api/blueprints/requests/'+row.id+'/candidates/'+index+'/image?revision='+row.revision:null};
  });
  const spec=JSON.parse(row.identity_json);
  let status=row.status;
  if(!row.approved_json && finderGenerationConflict(spec))status='needs_generation_review';
  else if(!row.approved_json && spec.needsBodyStyle)status='needs_details';
  return {id:row.id,...spec,status,revision:row.revision,updatedAt:row.updated_at,
    candidates,blueprint:approvedBlueprint(row,true)};
}

function finderDue(row) {
  return !JSON.parse(row.identity_json).needsBodyStyle && (row.status==='queued'||row.status==='unavailable'||row.status==='searching'||(row.status==='review'&&row.attempts>0)) && row.due_at<=Date.now();
}
function finderSearchStatus(candidates) {
  return candidates.some(candidate=>candidate.importable && !mislabeledFinderCandidate(candidate))?'review':'unavailable';
}
async function runBlueprintSearch(row,db,services,manual=false) {
  const clock=Date.now(), token=uuid();
  const identity=JSON.parse(row.identity_json);
  if(finderGenerationConflict(identity)){
    if(manual)fail(409,'Confirm the model year and chassis in Customer records before searching for a drawing.');
    // Pre-v38 queues can contain conflicts. Park each once so the rest of the queue can advance.
    await db.prepare("UPDATE blueprint_requests SET status='review',attempts=0,lease_token=NULL,due_at=0,revision=revision+1,updated_at=? WHERE id=? AND revision=? AND due_at<=? AND ("+finderPendingSql+")")
      .bind(now(),row.id,row.revision,clock).run();
    return 'needs_generation_review';
  }
  // An expired lease may be reclaimed. A slow response from its old holder cannot replace newer results.
  const claim=await db.prepare("UPDATE blueprint_requests SET status='searching',revision=revision+1,attempts=attempts+1,lease_token=?,due_at=?,updated_at=? WHERE id=? AND revision=? AND status!='approved' AND (status!='searching' OR due_at<=?) AND (?=1 OR (("+finderPendingSql+") AND due_at<=?))")
    .bind(token,clock+finderLease,now(),row.id,row.revision,clock,manual?1:0,clock).run();
  if(!claim.meta.changes)return 'busy';
  let candidates;
  try {
    const {year,make,model,bodyStyle,chassis}=identity;
    candidates=await services.discover({year,make,model,bodyStyle,chassis});
  } catch {
    const retry=Math.min(24*3600000,60000*2**Math.min(row.attempts,11));
    const previous=JSON.parse(row.candidates_json);
    const status=previous.length?finderSearchStatus(previous):'queued';
    await db.prepare("UPDATE blueprint_requests SET status=?,revision=revision+1,lease_token=NULL,due_at=?,updated_at=? WHERE id=? AND lease_token=?")
      .bind(status,Date.now()+retry,now(),row.id,token).run();
    return 'retry';
  }
  const status=finderSearchStatus(candidates);
  await db.prepare("UPDATE blueprint_requests SET status=?,revision=revision+1,attempts=0,lease_token=NULL,due_at=?,candidates_json=?,previewed_json='{}',updated_at=? WHERE id=? AND lease_token=?")
    .bind(status,Date.now()+finderWeek,JSON.stringify(candidates),now(),row.id,token).run();
  return 'done';
}
function scheduleFinderRows(rows,env,ctx,services) {
  if(typeof ctx?.waitUntil!=='function')return;
  let submitted=finderTasks.get(ctx);
  if(!submitted){submitted=new Set();finderTasks.set(ctx,submitted);}
  for(const row of rows) {
    if(submitted.size>=finderWorkLimit)break;
    if(submitted.has(row.id)||!finderDue(row))continue;
    submitted.add(row.id);
    ctx.waitUntil(runBlueprintSearch(row,env.DB,services));
  }
}
async function findOrEnqueueBlueprints(specs,db) {
  const matches=new Map();
  // Each D1 query stays under its per-statement bind limit, including large staff lists.
  for(let offset=0;offset<specs.length;offset+=50) {
    const block=specs.slice(offset,offset+50),keys=block.map(spec=>spec.key);
    const query='SELECT * FROM blueprint_requests WHERE identity_key IN ('+keys.map(()=>'?').join(',')+')';
    const lookup=()=>db.prepare(query).bind(...keys).all();
    let rows=(await lookup()).results;
    const existing=new Set(rows.map(row=>row.identity_key));
    const inserts=block.filter(spec=>!existing.has(spec.key)).map(spec=>db.prepare('INSERT INTO blueprint_requests(id,identity_key,identity_json,updated_at,due_at) VALUES(?,?,?,?,?) ON CONFLICT(identity_key) DO NOTHING')
      .bind(uuid(),spec.key,JSON.stringify(finderIdentityFields(spec)),now(),Date.now()));
    if(inserts.length) {
      if(inserts.length===1 || !db.batch)for(const statement of inserts)await statement.run();
      else await db.batch(inserts);
      rows=(await lookup()).results;
    }
    rows.forEach(row=>matches.set(row.identity_key,row));
  }
  return matches;
}
async function recoverBlueprintIntake(db,cursor,nextAt) {
  // Advance through a fixed primary-key range. Newly inserted IDs behind the cursor are seen on the next pass.
  const vehicles=(await db.prepare('SELECT id,label,year,make,model,body_style FROM vehicles WHERE id>? ORDER BY id LIMIT ?')
    .bind(cursor,finderVehiclePage).all()).results;
  const specs=new Map();
  for(const vehicle of vehicles) {
    if(blueprintGenerationConflict(vehicle)||builtinBlueprintFor(vehicle))continue;
    const spec=blueprintIdentity(vehicle);
    if(spec)specs.set(spec.key,spec);
  }
  if(specs.size)await findOrEnqueueBlueprints([...specs.values()],db);
  const nextCursor=vehicles.length===finderVehiclePage?vehicles.at(-1).id:'';
  if(cursor!==nextCursor)await db.prepare('UPDATE blueprint_watchdog SET vehicle_cursor=? WHERE singleton=1 AND next_at=?').bind(nextCursor,nextAt).run();
}
async function drainBlueprintWatchdog(db,services,clock) {
  const nextAt=clock+finderSweepInterval;
  const claim=await db.prepare('INSERT INTO blueprint_watchdog(singleton,next_at) VALUES(1,?) ON CONFLICT(singleton) DO UPDATE SET next_at=excluded.next_at WHERE blueprint_watchdog.next_at<=? RETURNING vehicle_cursor')
    .bind(nextAt,clock).first();
  if(!claim)return;
  try {
    await recoverBlueprintIntake(db,claim.vehicle_cursor,nextAt);
  } finally {
    // Intake failure leaves the cursor intact, while independent searches can still make progress.
    const rows=(await db.prepare('SELECT * FROM blueprint_requests WHERE ('+finderPendingSql+') AND due_at<=? ORDER BY due_at,id LIMIT ?')
      .bind(Date.now(),finderWorkLimit).all()).results;
    await Promise.all(rows.map(row=>runBlueprintSearch(row,db,services)));
  }
}
export function scheduleBlueprintWatchdog(env,ctx,services=finderServices) {
  if(!env.DB||typeof ctx?.waitUntil!=='function')return;
  const clock=Date.now();
  if(clock<(finderSweepCooldown.get(env.DB)||0))return;
  finderSweepCooldown.set(env.DB,clock+finderSweepInterval);
  ctx.waitUntil(drainBlueprintWatchdog(env.DB,services,clock));
}
function sameFinderIdentity(saved,spec) {
  return ['year','make','model','bodyStyle','chassis'].every(field=>saved[field]===spec[field]);
}
async function exactFamilyApprovals(specs,db) {
  const matches=new Map(),keys=[...specs.keys()];
  for(let offset=0;offset<keys.length;offset+=50) {
    const block=keys.slice(offset,offset+50);
    const rows=(await db.prepare("SELECT * FROM blueprint_requests WHERE status='approved' AND approved_json IS NOT NULL AND identity_key IN ("+block.map(()=>'?').join(',')+')').bind(...block).all()).results;
    for(const row of rows) {
      if(sameFinderIdentity(JSON.parse(row.identity_json),specs.get(row.identity_key)))matches.set(row.identity_key,row);
    }
  }
  return matches;
}
export async function enrichBlueprintVehicles(vehicles,env,ctx,{services=finderServices,staff=false}={}) {
  const specs=new Map(),familySpecs=new Map();
  const slots=vehicles.map(vehicle=>{
    if(blueprintGenerationConflict(vehicle))return {conflict:true};
    const spec=blueprintIdentity(vehicle);
    if(builtinBlueprintFor(vehicle)){
      if(spec?.chassis && spec.bodyStyle!=='unknown')familySpecs.set(spec.key,spec);
      return {family:true,spec};
    }
    if(spec)specs.set(spec.key,spec);
    return {spec};
  });
  let matches=new Map(),reviewedFamilies=new Map();
  if(specs.size && env.DB) {
    try { matches=await findOrEnqueueBlueprints([...specs.values()],env.DB); }
    catch { /* A temporarily unavailable catalog must not interrupt intake or a Garage visit. */ }
  }
  if(familySpecs.size && env.DB) {
    try { reviewedFamilies=await exactFamilyApprovals(familySpecs,env.DB); }
    catch { /* The bundled reference remains available while the catalog cannot be read. */ }
  }
  scheduleFinderRows(matches.values(),env,ctx,services);
  return vehicles.map((vehicle,i)=>{
    const {spec,family,conflict}=slots[i];
    if(conflict)return {...vehicle,blueprint:undefined,blueprint_lookup:{status:'needs_generation_review'}};
    if(family){
      const row=spec && reviewedFamilies.get(spec.key);
      const matched=row?{...vehicle,blueprint:approvedBlueprint(row)}:vehicle;
      if(staff && spec && (!vehicle.year || !vehicle.make || !vehicle.model ||
          ((!vehicle.body_style || vehicle.body_style==='unknown') && spec.bodyStyle!=='unknown'))) {
        const {year,make,model,bodyStyle}=spec;
        return {...matched,blueprint_identity:{year,make,model,bodyStyle}};
      }
      return matched;
    }
    if(!spec)return {...vehicle,blueprint_lookup:{status:'needs_details'}};
    const found=matches.get(spec.key);
    const row=found && sameFinderIdentity(JSON.parse(found.identity_json),spec) ? found : null;
    const {year,make,model,bodyStyle,chassis,needsBodyStyle}=spec;
    const blueprint=row && approvedBlueprint(row);
    const status=needsBodyStyle&&!blueprint?'needs_details':row?.status||'unavailable';
    return {...vehicle,...(blueprint?{blueprint}:{}),
      blueprint_lookup:{...(staff && row?{requestId:row.id}:{}),status,needsBodyStyle:!!needsBodyStyle,identity:{year,make,model,bodyStyle,chassis}}};
  });
}
export async function enqueueBlueprintVehicle(vehicle,env,ctx,options) {
  return (await enrichBlueprintVehicles([vehicle],env,ctx,options))[0];
}

function finderReviewAccess(req,env) {
  privateAuth(req,env,req.method!=='GET' && req.method!=='HEAD');
  if(!customerStaff(req,env) && !role(req,env))fail(403,'Blueprint review requires APG staff access.');
}
function finderUrl(value) {
  const source=text(value??'',1800);
  if(!source)return '';
  let url;
  try { url=new URL(source); } catch { fail(400,'Enter a complete HTTPS source or license link.'); }
  if(url.protocol!=='https:'||url.username||url.password)fail(400,'Use an HTTPS source or license link.');
  return url.href;
}
function finderProvenance(metadata,row) {
  if(metadata.rightsConfirmed!==true)fail(400,'Confirm APG has permission to use the selected drawings.');
  const candidateIndex=metadata.candidateIndex;
  if(candidateIndex!==null) {
    if(!Number.isSafeInteger(candidateIndex)||candidateIndex<0)fail(400,'Choose a source sheet.');
    const candidate=JSON.parse(row.candidates_json)[candidateIndex];
    if(mislabeledFinderCandidate(candidate))fail(409,'This listing depicts a hatchback. Run the lookup again.');
    if(!candidate?.importable)fail(400,'This reference is not available to import.');
    if(!Object.hasOwn(JSON.parse(row.previewed_json),String(candidateIndex)))fail(409,'Open the source preview before approving the drawing.');
    // Attribution comes from the reviewed search result, never from editable browser fields.
    return {candidateIndex,title:candidate.title,sourceUrl:candidate.sourceUrl,license:candidate.license,
      licenseUrl:candidate.licenseUrl||'',credit:candidate.credit};
  }
  const sourceUrl=finderUrl(metadata.sourceUrl);
  if(isMislabeledS12Sheet(sourceUrl) && JSON.parse(row.identity_json).bodyStyle!=='hatchback')fail(409,'This listing depicts a hatchback. Use a source matching the vehicle body.');
  return {candidateIndex:null,title:text(metadata.title,300,true),sourceUrl,credit:text(metadata.credit,500,true),
    license:text(metadata.license,250,true),licenseUrl:finderUrl(metadata.licenseUrl)};
}
async function readFinderUpload(req,row) {
  const type=req.headers.get('content-type')||'';
  if(!type.toLowerCase().startsWith('multipart/form-data;'))fail(415,'Send a blueprint sheet upload.');
  if(Number(req.headers.get('content-length'))>finderFormLimit)fail(413,'The blueprint upload is too large.');
  const input=await bounded(req,finderFormLimit);
  let form;
  try { form=await new Response(input,{headers:{'content-type':type}}).formData(); }
  catch { fail(400,'Could not read the uploaded blueprint.'); }
  const names=[...form.keys()];
  if(names.length!==new Set(names).size||names.some(name=>name!=='metadata'&&!finderAngles.includes(name)))fail(400,'Each blueprint angle may be included once.');
  const raw=form.get('metadata');
  if(typeof raw!=='string'||raw.length>9000)fail(400,'Include the blueprint source information.');
  let metadata;
  try { metadata=JSON.parse(raw); }catch { fail(400,'Invalid blueprint source information.'); }
  if(!metadata||!Number.isSafeInteger(metadata.revision)||metadata.revision<=0)fail(400,'Reopen this request before saving.');
  if(metadata.revision>row.revision || (!row.approved_json && metadata.revision!==row.revision))fail(409,'This request changed. Reopen the current search results.');
  const provenance=finderProvenance(metadata,row);
  const images=[];
  for(const angle of finderAngles) {
    const file=form.get(angle);
    if(file===null)continue;
    if(typeof file==='string'||file.type!=='image/png'||!file.size)fail(415,'Each angle must be a PNG drawing.');
    if(file.size>finderImageLimit)fail(413,'Each cropped view must be at most 2 MiB.');
    const bytes=cleanImage(await file.arrayBuffer(),'image/png'),header=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);
    const width=header.getUint32(16),height=header.getUint32(20);
    if(width>1600||height>1600)fail(400,'Scale each view to 1600 pixels or less per edge.');
    const digest=new Uint8Array(await crypto.subtle.digest('SHA-256',bytes));
    const hash=Array.from(digest,b=>b.toString(16).padStart(2,'0')).join('');
    images.push({angle,width,height,bytes,hash});
  }
  if(!images.length)fail(400,'Choose at least one cropped angle.');
  return {provenance,images,revision:metadata.revision};
}
async function finderRequestById(db,id,activeOnly=false) {
  const row=await db.prepare('SELECT * FROM blueprint_requests WHERE id=?').bind(id).first();
  if(activeOnly && row?.identity_key.startsWith('retired:'))fail(410,'This drawing is retained for historical work marks. Open the vehicle for the current request.');
  return row;
}
async function approveFinderViews(req,row,env) {
  const identity=JSON.parse(row.identity_json);
  if(!row.approved_json && finderGenerationConflict(identity))fail(409,'Confirm the model year and chassis in Customer records before approving this drawing.');
  if(identity.needsBodyStyle)fail(409,'Choose coupe or hatchback in the vehicle details, then use that request to approve a drawing.');
  if(row.status==='searching' && row.due_at>Date.now())fail(409,'The search is running. Reopen the request after it finishes.');
  if(!env.BUCKET)fail(503,'Blueprint image storage is unavailable.');
  const {provenance,images,revision}=await readFinderUpload(req,row);
  const current=row.approved_json?JSON.parse(row.approved_json):null;
  if(current&&Object.keys(provenance).some(field=>current[field]!==provenance[field]))fail(409,'Add angles from the same approved source.');
  const views={...current?.views},pending=[];
  for(const image of images) {
    const previous=views[image.angle];
    if(previous && previous.hash!==image.hash)fail(409,'That angle is already in use on service maps. Add a missing angle.');
    if(!previous)pending.push(image);
  }
  if(!pending.length)return json({request:finderReviewRow(row)});
  if(revision!==row.revision)fail(409,'This request changed. Reopen it before adding angles.');
  const revisionKey=uuid(),writes=[];
  try {
    for(const {angle,bytes,width,height,hash} of pending) {
      const objectKey='blueprints/'+row.id+'/'+revisionKey+'/'+angle+'.png';
      writes.push(objectKey);
      await env.BUCKET.put(objectKey,bytes,{httpMetadata:{contentType:'image/png'}});
      views[angle]={objectKey,width,height,hash};
    }
    const result=await env.DB.prepare("UPDATE blueprint_requests SET approved_json=?,status='approved',revision=revision+1,lease_token=NULL,due_at=0,updated_at=? WHERE id=? AND revision=?")
      .bind(JSON.stringify({...provenance,views}),now(),row.id,row.revision).run();
    if(!result.meta.changes)fail(409,'Another reviewer saved first. Reopen the request.');
  } catch(error) {
    // On an uncertain D1 write, retain any object referenced by the committed record.
    const stored=await finderRequestById(env.DB,row.id);
    const live=stored?.approved_json?JSON.parse(stored.approved_json):null;
    const used=new Set(Object.values(live?.views||{}).map(view=>view.objectKey));
    await Promise.all(writes.filter(key=>!used.has(key)).map(key=>env.BUCKET.delete(key)));
    if(!writes.length||!writes.every(key=>used.has(key)))throw error;
  }
  return json({request:finderReviewRow(await finderRequestById(env.DB,row.id))});
}

export async function blueprintFinderApi(req,env,ctx,services=finderServices) {
  const url=new URL(req.url),path=url.pathname;
  if(path==='/api/blueprints/catalog' || path==='/api/blueprints/library') {
    if(req.method!=='GET')fail(405,'Use GET for the blueprint catalog.');
    if(!env.DB)fail(503,'The blueprint catalog is temporarily unavailable.');
    const raw=url.searchParams.get('offset')||'0';
    if(!/^\d{1,7}$/.test(raw))fail(400,'Invalid catalog page.');
    const offset=Number(raw),size=25;
    const bundled=path.endsWith('/library')?bundledBlueprintLibrary:[];
    const first=bundled.slice(offset,offset+size);
    const dbOffset=Math.max(0,offset-bundled.length),needed=size-first.length;
    const rows=(await env.DB.prepare("SELECT id,approved_json FROM blueprint_requests WHERE status='approved' AND approved_json IS NOT NULL AND identity_key NOT GLOB 'retired:*' ORDER BY id LIMIT ? OFFSET ?").bind(needed+1,dbOffset).all()).results;
    const more=rows.length>needed || offset+size<bundled.length;
    return json({blueprints:[...first,...rows.slice(0,needed).map(row=>approvedBlueprint(row))],nextOffset:more?offset+size:null});
  }
  const asset=path.match(/^\/api\/blueprints\/assets\/([0-9a-f-]{36})\/(side|front|rear|top)\.png$/);
  if(asset) {
    if(req.method!=='GET'&&req.method!=='HEAD')fail(405,'Use GET or HEAD for a blueprint image.');
    const row=env.DB&&await env.DB.prepare("SELECT approved_json FROM blueprint_requests WHERE id=? AND status='approved'").bind(asset[1]).first();
    const view=row?.approved_json&&JSON.parse(row.approved_json).views[asset[2]];
    const object=view&&env.BUCKET&&await env.BUCKET.get(view.objectKey);
    if(!object)fail(404,'Blueprint angle not found.');
    return new Response(req.method==='HEAD'?null:object.body,{headers:{'content-type':'image/png','cache-control':'public, max-age=31536000, immutable',
      'x-content-type-options':'nosniff','content-security-policy':"default-src 'none'; sandbox"}});
  }
  finderReviewAccess(req,env);
  if(path==='/api/blueprints/requests' && req.method==='GET') {
    if(url.searchParams.has('request')) {
      const id=url.searchParams.get('request');
      if(!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(id))fail(400,'Invalid blueprint request.');
      const row=await finderRequestById(env.DB,id,true);
      if(!row)fail(404,'This blueprint request is no longer available.');
      scheduleFinderRows([row],env,ctx,services);
      return json({requests:[finderReviewRow(row)],nextOffset:null});
    }
    const offset=url.searchParams.get('offset')||'0';
    if(!/^\d{1,7}$/.test(offset))fail(400,'Invalid request page.');
    const rows=(await env.DB.prepare("SELECT * FROM blueprint_requests WHERE identity_key NOT GLOB 'retired:*' ORDER BY updated_at DESC,id LIMIT 26 OFFSET ?").bind(Number(offset)).all()).results;
    const more=rows.length>25;
    if(more)rows.pop();
    scheduleBlueprintWatchdog(env,ctx,services);
    return json({requests:rows.map(finderReviewRow),nextOffset:more?Number(offset)+25:null});
  }
  const route=path.match(/^\/api\/blueprints\/requests\/([0-9a-f-]{36})\/(search|approve|candidates\/(\d)\/image)$/);
  if(!route)fail(404,'Blueprint request not found.');
  const row=await finderRequestById(env.DB,route[1],true);
  if(!row)fail(404,'Blueprint request not found.');
  if(route[2]==='search' && req.method==='POST') {
    if(row.status==='approved')fail(409,'This source is already approved for the vehicle.');
    if(JSON.parse(row.identity_json).needsBodyStyle)fail(409,'Choose coupe or hatchback in the vehicle details before searching for a drawing.');
    const result=await runBlueprintSearch(row,env.DB,services,true);
    if(result==='retry')fail(502,'Blueprint sources are temporarily unavailable. This request is saved for another attempt.');
    return json({request:finderReviewRow(await finderRequestById(env.DB,row.id))});
  }
  if(route[2]==='approve' && req.method==='POST')return approveFinderViews(req,row,env);
  if(route[3]!==undefined && req.method==='GET') {
    if(url.searchParams.get('revision')!==String(row.revision))fail(409,'This search changed. Open the latest results.');
    const index=Number(route[3]),candidate=JSON.parse(row.candidates_json)[index];
    if(mislabeledFinderCandidate(candidate))fail(409,'This listing depicts a hatchback. Run the lookup again.');
    if(!candidate?.importable)fail(404,'No importable image is available for this reference.');
    let image;
    try { image=await services.image(candidate); }
    catch { fail(502,'The source image could not be loaded. Retry, or supply an authorized local drawing.'); }
    const result=await env.DB.prepare('UPDATE blueprint_requests SET previewed_json=json_set(previewed_json,?,1) WHERE id=? AND revision=?')
      .bind('$."'+index+'"',row.id,row.revision).run();
    if(!result.meta.changes)fail(409,'This search changed. Open the latest results.');
    return new Response(image.bytes,{headers:{'content-type':image.type,'cache-control':'private, no-store','x-content-type-options':'nosniff','content-security-policy':"default-src 'none'; sandbox"}});
  }
  fail(405,'Unsupported blueprint operation.');
}
