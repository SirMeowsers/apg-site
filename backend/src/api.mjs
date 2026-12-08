import {carModelStorage} from './car-model-storage.mjs';
import {carModelFiles} from './car-model-catalog.mjs';
import {sectionDefaults,renderWebsiteSections} from './website-sections.mjs';
import {authApi,visitor,deskAccess,verifiedRequests,platformIdentity} from './auth-api.mjs';
import {deskApi,installDeskPasses} from './desk-api.mjs';
import {machineApi} from './machine-api.mjs';
import {inquiryApi,inquiryAdmin} from './inquiry-api.mjs';
import {paperworkApi} from './paperwork-api.mjs';
import {invoiceApi} from './invoice-api.mjs';
import {onboardingApi,onboardingOwner} from './onboarding-api.mjs';
import {blueprintFinderApi,scheduleBlueprintWatchdog} from './blueprint-finder.mjs';
import {blueprintDetailsApi} from './blueprint-vehicles.mjs';
import {allShopCustomers,garageApi} from './garage-api.mjs';
// Only run behind Sites trusted authentication ingress. Never expose origin directly.
const MAX_IMAGE=10*1024*1024;
const json=(body,status=200)=>new Response(JSON.stringify(body),{status,headers:{'content-type':'application/json','cache-control':'no-store','x-content-type-options':'nosniff'}});
class HttpError extends Error{constructor(status,message){super(message);this.status=status;}}
const fail=(s,m)=>{throw new HttpError(s,m)};
function identity(req){return verifiedRequests.has(req)?verifiedRequests.get(req):platformIdentity(req);}
// Add approved site editors without overwriting an existing protected allowlist.
// These IDs grant content/inquiry editing only, never owner or customer-staff access.
function role(req,env){
 const who=identity(req);if(!who)return null;
 if(env.APG_OWNER_ID && who.id===env.APG_OWNER_ID)return who;
 try{const lists=[env.APG_EDITOR_IDS,env.APG_ADDITIONAL_EDITOR_IDS].map(value=>JSON.parse(value||'[]'));return lists.every(ids=>Array.isArray(ids)&&ids.every(id=>typeof id==='string'&&id.length>0))&&lists.some(ids=>ids.includes(who.id))?who:null;}catch{return null;}
}
function authorize(req,env){if(!identity(req))fail(401,'Sign in required.');if(!role(req,env))fail(403,'This account is not an approved APG editor.');if(!env.DB||!env.BUCKET)fail(503,'APG storage is not connected.');if(!['GET','HEAD'].includes(req.method)){if(req.headers.get('origin')!==new URL(req.url).origin)fail(403,'Same-origin request required.');if(req.headers.get('sec-fetch-site')==='cross-site')fail(403,'Cross-site request rejected.');}return identity(req);}
async function bounded(req,max){const reader=req.body?.getReader();if(!reader)return new Uint8Array();let chunks=[],size=0;while(true){const {done,value}=await reader.read();if(done)break;size+=value.length;if(size>max){await reader.cancel();fail(413,'Request too large.');}chunks.push(value);}const out=new Uint8Array(size);let at=0;for(const c of chunks){out.set(c,at);at+=c.length;}return out;}
async function body(req,max=15000){if(!req.headers.get('content-type')?.startsWith('application/json'))fail(415,'JSON required.');const raw=new TextDecoder().decode(await bounded(req,max));if(raw.length>max)fail(413,'Request too large.');try{return JSON.parse(raw)}catch{fail(400,'Invalid JSON.')}}
function text(v,max,required=false){if(typeof v!=='string'||v.length>max||(required&&!v.trim()))fail(400,'Invalid text field.');return v.trim();}
const uuid=()=>crypto.randomUUID();const now=()=>new Date().toISOString();
async function getJob(db,id){return db.prepare('SELECT * FROM jobs WHERE id=?').bind(id).first();}
async function getPhotos(db,id){return (await db.prepare('SELECT id,content_type,byte_size FROM photos WHERE job_id=? AND removed_at IS NULL ORDER BY sort_order,created_at,id').bind(id).all()).results;}
// Validate basic structure/dimensions and strip metadata. Only inert JPEG/PNG accepted.
export function cleanImage(buf,type){const b=new Uint8Array(buf),v=new DataView(b.buffer,b.byteOffset,b.byteLength);if(b.length>MAX_IMAGE)fail(413,'Photo must be at most 10 MB.');let chunks=[],width=0,height=0;
 if(type==='image/png'){
 const sig=[137,80,78,71,13,10,26,10];if(!sig.every((x,i)=>b[i]===x))fail(415,'Not a PNG.');chunks.push(b.slice(0,8));let pos=8,ended=false,idat=false,ihdr=false;
 while(pos+12<=b.length){const len=v.getUint32(pos),end=pos+12+len;if(end>b.length)fail(415,'Damaged PNG.');const name=String.fromCharCode(...b.slice(pos+4,pos+8));if(!ihdr&&name!=='IHDR')fail(415,'Missing PNG header.');if(name==='IHDR'){if(ihdr||len!==13)fail(415,'Invalid PNG header.');ihdr=true;width=v.getUint32(pos+8);height=v.getUint32(pos+12);}if(name==='IDAT')idat=true;if(['IHDR','PLTE','IDAT','IEND','tRNS'].includes(name))chunks.push(b.slice(pos,end));if(name==='IEND'){if(len!==0)fail(415,'Invalid PNG end.');ended=true;break;}pos=end;}
 if(!ended||!idat)fail(415,'Incomplete PNG.');
 }else if(type==='image/jpeg'){
 if(b[0]!==255||b[1]!==216||b.at(-2)!==255||b.at(-1)!==217)fail(415,'Not a complete JPEG.');chunks.push(b.slice(0,2));let pos=2,scans=0,ended=false;
 while(pos<b.length){const start=pos;if(b[pos++]!==255)fail(415,'Damaged JPEG.');while(b[pos]===255)pos++;const marker=b[pos++];if(marker===0xd9){chunks.push(new Uint8Array([255,217]));ended=true;if(pos!==b.length)fail(415,'Trailing JPEG data.');break;}if(marker===undefined||marker===0||marker===0xd8||(marker>=0xd0&&marker<=0xd7)||pos+2>b.length)fail(415,'Invalid JPEG marker.');const len=v.getUint16(pos),end=pos+len;if(len<2||end>b.length)fail(415,'Damaged JPEG segment.');if([0xc0,0xc1,0xc2].includes(marker)){if(len<8)fail(415,'Invalid JPEG header.');height=v.getUint16(pos+3);width=v.getUint16(pos+5);}if(!(marker>=0xe0&&marker<=0xef)&&marker!==0xfe)chunks.push(b.slice(start,end));pos=end;
 if(marker===0xda){scans++;const scanStart=pos;while(pos<b.length){if(b[pos]!==255){pos++;continue;}let k=pos+1;while(b[k]===255)k++;const next=b[k];if(next===0||(next>=0xd0&&next<=0xd7)){pos=k+1;continue;}break;}chunks.push(b.slice(scanStart,pos));}
 }if(!ended||!scans)fail(415,'Incomplete JPEG image.');
 }else fail(415,'Use JPEG or PNG photos.');
 if(!width||!height||width>12000||height>12000||width*height>40000000)fail(415,'Photo dimensions exceed limits.');let output=new Uint8Array(chunks.reduce((a,c)=>a+c.length,0)),offset=0;for(const c of chunks){output.set(c,offset);offset+=c.length;}return output;
}
// Normal public requests use only APG's first-party session. The optional transfer
// route reads a previously authenticated identity only when its owner initiates it.
export async function siteApi(req,env,ctx){
  try{
    const path=new URL(req.url).pathname;
    const standalone=path.startsWith('/api/models/')||path==='/api/blueprints/library'||path==='/api/blueprints/catalog'||path.startsWith('/api/blueprints/assets/')||path.startsWith('/api/auth/')||path.startsWith('/api/machine/')||path==='/api/status'||path==='/api/jobs'||path==='/api/inquiries';
    verifiedRequests.set(req,standalone?null:await visitor(req,env));
    return await api(req,env,ctx);
  }catch(e){return json({error:e instanceof HttpError?e.message:'APG is temporarily unavailable.'},e instanceof HttpError?e.status:503);}
}
export async function api(req,env,ctx){try{const url=new URL(req.url),p=url.pathname,m=req.method;
 if(p==='/api/models/w202-1997.glb' && (m==='GET'||m==='HEAD')){
    const key='vehicle-models/w202-1997.glb';
    const file=await env.BUCKET?.[m==='HEAD'?'head':'get'](key);
    if(!file)return new Response(null,{status:404,headers:{'cache-control':'no-store'}});
    return new Response(m==='HEAD'?null:file.body,{headers:{
      'content-type':'model/gltf-binary','content-length':String(file.size),'etag':file.httpEtag,
      'cache-control':'public, max-age=3600','x-content-type-options':'nosniff'
    }});
 }
 if(p.startsWith('/api/models/')){
   if(p==='/api/models/w202-1997.glb')return new Response(null,{status:405,headers:{allow:'GET, HEAD'}});
   return await carModelStorage(req,env,carModelFiles.get(p));
 }
 if(p.startsWith('/api/admin/website-sections/')||p.startsWith('/api/section-photos/'))return await websiteSectionsApi(req,env);
 if(p==='/api/transfer/identity'&&m==='GET')return json({email:platformIdentity(req)?.email||null});
 if(p==='/api/auth/claim'||p==='/api/owner/desk-invites'&&identity(req)?.id===env.APG_OWNER_ID)await installDeskPasses(env);
 if(p.startsWith('/api/blueprints/'))return await blueprintFinderApi(req,env,ctx);
 const vehicleIdentification=p.match(/^\/api\/(garage|staff)\/vehicles\/([a-f0-9-]{36})\/blueprint-details$/);
 if(vehicleIdentification)return await blueprintDetailsApi(req,env,ctx,vehicleIdentification[2],vehicleIdentification[1]==='staff');
 if(p.startsWith('/api/auth/'))return await authApi(req,env);
 if(p.startsWith('/api/desk/')||p==='/api/owner/desk-invites')return await deskApi(req,env,ctx);
 if(p.startsWith('/api/machine/')||p==='/api/owner/machine')return await machineApi(req,env,ctx);
 if(p==='/api/inquiries'||p.startsWith('/api/admin/inquiries'))return await inquiryApi(req,env);
 if(p.startsWith('/api/staff/paperwork/'))return await paperworkApi(req,env);
 if(p==='/api/staff/invoice-customers'||p.startsWith('/api/staff/invoice-customers/')||/^\/api\/staff\/(?:invoices\/|vehicles\/[^/]+\/invoices(?:$|\/))/.test(p))return await invoiceApi(req,env);
 if(p==='/api/garage/setup'||p==='/api/garage/profile'||p==='/api/garage/vehicles'||p.startsWith('/api/owner/'))return await onboardingApi(req,env,ctx);
 if(p==='/api/garage'||p.startsWith('/api/garage/')||p.startsWith('/api/staff/'))return await garageApi(req,env,ctx);
 if(p==='/api/me'&&m==='GET'){const who=identity(req);return json({signedIn:!!who,editor:!!role(req,env),owner:onboardingOwner(req,env),shopWork:allShopCustomers(req,env),inquiryAdmin:!!inquiryAdmin(req,env),desk:deskAccess(req,env),account:who?{id:who.id,email:who.email}:null,ready:!!env.DB&&!!env.BUCKET});}
 if(p==='/api/status'&&m==='GET'){
  if(!env.DB)return json({value:null,lastReportedValue:null,updatedAt:null});
  scheduleBlueprintWatchdog(env,ctx);
  const row=await env.DB.prepare('SELECT value,updated_at FROM shop_status WHERE singleton=1').first();
  const age=Date.now()-Date.parse(row?.updated_at);
  const valid=Number.isInteger(row?.value)&&row.value>=0&&row.value<=6&&Number.isFinite(age)&&age>=0;
  const visit=await env.DB.prepare('SELECT hours,walk_ins FROM visit_settings WHERE id=1').first();
  return json({value:valid&&age<86400000?row.value:null,lastReportedValue:valid?row.value:null,updatedAt:valid?row.updated_at:null,hours:visit?.hours||'',walkIns:visit?.walk_ins||'unknown'});
 }
 if(p==='/api/jobs'&&m==='GET'){if(!env.DB)return json({jobs:[],unavailable:true});const rows=(await env.DB.prepare("SELECT id,title,vehicle,description,complaint,finding,work_done,published_at FROM jobs WHERE status='published' ORDER BY published_at DESC LIMIT 100").all()).results;for(const row of rows)row.photos=await getPhotos(env.DB,row.id);return json({jobs:rows});}
 const image=p.match(/^\/api\/photos\/([a-f0-9-]{36})$/);
 if(image&&m==='GET'){if(!env.DB||!env.BUCKET)fail(404,'Photo not found.');const row=await env.DB.prepare('SELECT photos.*,jobs.status FROM photos JOIN jobs ON jobs.id=photos.job_id WHERE photos.id=?').bind(image[1]).first();if(!row||row.removed_at||(row.status!=='published'&&!role(req,env)))fail(404,'Photo not found.');const item=await env.BUCKET.get(row.object_key);if(!item)fail(404,'Photo not found.');return new Response(item.body,{headers:{'content-type':row.content_type,'x-content-type-options':'nosniff','cache-control':'private, no-store','content-security-policy':"default-src 'none'; sandbox"}});}
 if(!p.startsWith('/api/admin/'))fail(404,'Not found.');const who=authorize(req,env);
 if(p==='/api/admin/jobs'&&m==='GET'){const rows=(await env.DB.prepare('SELECT * FROM jobs ORDER BY updated_at DESC LIMIT 200').all()).results;for(const row of rows)row.photos=await getPhotos(env.DB,row.id);return json({jobs:rows});}
 if(p==='/api/admin/visit'&&m==='PUT'){
   const d=await body(req),hours=text(d.hours,400);if(!['unknown','welcome','appointment','call_ahead'].includes(d.walkIns))fail(400,'Choose a walk-in policy.');
   await env.DB.prepare('INSERT INTO visit_settings(id,hours,walk_ins) VALUES(1,?,?) ON CONFLICT(id) DO UPDATE SET hours=excluded.hours,walk_ins=excluded.walk_ins').bind(hours,d.walkIns).run();
   return json({hours,walkIns:d.walkIns});
 }
 if(p==='/api/admin/jobs'&&m==='POST'){const d=await body(req),id=uuid(),stamp=now();await env.DB.prepare("INSERT INTO jobs(id,title,vehicle,description,complaint,finding,work_done,status,author_id,created_at,updated_at) VALUES(?,?,?,?,?,?,?,'draft',?,?,?)").bind(id,text(d.title,120,true),text(d.vehicle,120),text(d.description||d.work_done,5000,true),text(d.complaint||'',2000),text(d.finding||'',2000),text(d.work_done||'',5000),who.id,stamp,stamp).run();return json({id,status:'draft'},201);}
 if(p==='/api/admin/status'&&m==='PUT'){const d=await body(req);if(!Number.isInteger(d.value)||d.value<0||d.value>6)fail(400,'Busy value must be 0 to 6.');const stamp=now();await env.DB.prepare('INSERT INTO shop_status(singleton,value,updated_at,updated_by) VALUES(1,?,?,?) ON CONFLICT(singleton) DO UPDATE SET value=excluded.value,updated_at=excluded.updated_at,updated_by=excluded.updated_by').bind(d.value,stamp,who.id).run();return json({value:d.value,updatedAt:stamp});}
 const job=p.match(/^\/api\/admin\/jobs\/([a-f0-9-]{36})$/);if(job&&m==='PATCH'){const existing=await getJob(env.DB,job[1]);if(!existing)fail(404,'Job not found.');const d=await body(req);if(!['draft','published','archived'].includes(d.status))fail(400,'Invalid job status.');await env.DB.prepare('UPDATE jobs SET title=?,vehicle=?,description=?,complaint=?,finding=?,work_done=?,status=?,updated_at=?,published_at=? WHERE id=?').bind(text(d.title,120,true),text(d.vehicle,120),text(d.description||d.work_done,5000,true),text(d.complaint??existing.complaint,2000),text(d.finding??existing.finding,2000),text(d.work_done??existing.work_done,5000),d.status,now(),d.status==='published'?(existing.published_at||now()):existing.published_at,job[1]).run();return json({id:job[1],status:d.status});}
 // Photo edits are draft-only. Removal retains the object for recovery, never serves it publicly.
 const photoEdit=p.match(/^\/api\/admin\/jobs\/([a-f0-9-]{36})\/photos(?:\/([a-f0-9-]{36}))?$/);
 if(photoEdit&&(m==='PUT'||m==='DELETE')){
  const existing=await getJob(env.DB,photoEdit[1]);
  if(!existing)fail(404,'Job not found.');
  if(existing.status!=='draft')fail(409,'Move job to draft before changing photos.');
  if(m==='DELETE'){
   if(!photoEdit[2])fail(400,'Choose a photo.');
   const result=await env.DB.prepare("UPDATE photos SET removed_at=? WHERE id=? AND job_id=? AND removed_at IS NULL AND EXISTS(SELECT 1 FROM jobs WHERE id=? AND status='draft')").bind(now(),photoEdit[2],existing.id,existing.id).run();
   if(result.meta.changes!==1)fail(409,'Photo changed. Reload the draft.');
  }else{
   const d=await body(req),photos=await getPhotos(env.DB,existing.id),ids=d.ids;
   if(photoEdit[2]||!Array.isArray(ids)||ids.length>10||ids.length!==photos.length||new Set(ids).size!==ids.length||ids.some(id=>!photos.some(p=>p.id===id)))fail(400,'Provide each current photo exactly once.');
   if(ids.length){
    const marks=ids.map(()=>'?').join(','),cases=ids.map(()=> 'WHEN ? THEN ?').join(' ');
    const result=await env.DB.prepare(`UPDATE photos SET sort_order=CASE id ${cases} END WHERE job_id=? AND removed_at IS NULL AND id IN (${marks}) AND (SELECT COUNT(*) FROM photos WHERE job_id=? AND removed_at IS NULL)=? AND (SELECT COUNT(*) FROM photos WHERE job_id=? AND removed_at IS NULL AND id IN (${marks}))=? AND EXISTS(SELECT 1 FROM jobs WHERE id=? AND status='draft')`).bind(...ids.flatMap((id,index)=>[id,index]),existing.id,...ids,existing.id,ids.length,existing.id,...ids,ids.length,existing.id).run();
    if(result.meta.changes!==ids.length)fail(409,'Photos changed. Reload the draft.');
   }
  }
  return json({photos:await getPhotos(env.DB,existing.id)});
 }
 const upload=p.match(/^\/api\/admin\/jobs\/([a-f0-9-]{36})\/photos$/);if(upload&&m==='POST'){const job=await getJob(env.DB,upload[1]);if(!job||job.status==='archived')fail(404,'Editable job not found.');if(job.status!=='draft')fail(409,'Move job to draft before changing photos.');const count=await env.DB.prepare('SELECT COUNT(*) AS n FROM photos WHERE job_id=? AND removed_at IS NULL').bind(job.id).first();if(count.n>=10)fail(409,'Maximum 10 photos per job.');const length=Number(req.headers.get('content-length')||0);if(length>MAX_IMAGE)fail(413,'Photo must be at most 10 MB.');const type=req.headers.get('content-type')?.split(';')[0];const bytes=cleanImage(await bounded(req,MAX_IMAGE),type),id=uuid(),key='jobs/'+job.id+'/'+id;await env.BUCKET.put(key,bytes,{httpMetadata:{contentType:type}});try{const result=await env.DB.prepare('INSERT INTO photos(id,job_id,object_key,content_type,byte_size,created_at,sort_order) SELECT ?,?,?,?,?,?,COALESCE((SELECT MAX(sort_order)+1 FROM photos WHERE job_id=?),0) WHERE (SELECT COUNT(*) FROM photos WHERE job_id=? AND removed_at IS NULL) < 10 AND EXISTS(SELECT 1 FROM jobs WHERE id=? AND status=\'draft\')').bind(id,job.id,key,type,bytes.length,now(),job.id,job.id,job.id).run();if(result.meta.changes!==1){await env.BUCKET.delete(key);fail(409,'Job must still be a draft with fewer than 10 photos.');}}catch(e){await env.BUCKET.delete(key);throw e;}return json({id},201);}
 fail(405,'Unsupported operation.');
 }catch(e){return json({error:e instanceof HttpError?e.message:'Storage operation failed.'},e instanceof HttpError?e.status:503);}}

export {identity,role,body,bounded,text,fail,json,uuid,now};
async function websiteSectionsApi(req,env){
 const p=new URL(req.url).pathname,m=req.method;
 const image=p.match(/^\/api\/section-photos\/([a-f0-9-]{36})$/);
 if(image&&m==='GET'){
  if(!env.DB||!env.BUCKET)fail(404,'Photo not found.');
  const photo=await env.DB.prepare('SELECT * FROM website_section_photos WHERE id=?').bind(image[1]).first();if(!photo)fail(404,'Photo not found.');
  const row=await env.DB.prepare('SELECT published_json FROM website_sections WHERE section_key=?').bind(photo.section_key).first();
  const publicPhoto=photo.section_key!=='fabrication'&&row?.published_json&&JSON.parse(row.published_json).photos.some(x=>x.id===photo.id);
  if(!publicPhoto&&!role(req,env))fail(404,'Photo not found.');const blob=await env.BUCKET.get(photo.object_key);if(!blob)fail(404,'Photo not found.');
  return new Response(blob.body,{headers:{'content-type':photo.content_type,'cache-control':'private, no-store','x-content-type-options':'nosniff','content-security-policy':"default-src 'none'; sandbox"}});
 }
 authorize(req,env);
 const match=p.match(/^\/api\/admin\/website-sections\/(fabrication|paintwork)(?:\/(publish|photos))?$/);
 if(!match)fail(404,'Section not found.');const key=match[1],action=match[2];
 const row=await env.DB.prepare('SELECT * FROM website_sections WHERE section_key=?').bind(key).first();
 const state=()=>({key,revision:row?.revision||0,draft:row?.draft_json?JSON.parse(row.draft_json):null,published:row?.published_json?JSON.parse(row.published_json):sectionDefaults[key]});
 if(m==='GET'&&!action)return json(state());
 if(m==='POST'&&action==='photos'){
  const type=req.headers.get('content-type')?.split(';')[0],bytes=cleanImage(await bounded(req,MAX_IMAGE),type),id=uuid(),object='website-sections/'+key+'/'+id;
  await env.BUCKET.put(object,bytes,{httpMetadata:{contentType:type}});
  try{await env.DB.prepare('INSERT INTO website_section_photos(id,section_key,object_key,content_type) VALUES(?,?,?,?)').bind(id,key,object,type).run();}catch(e){await env.BUCKET.delete(object);throw e;}
  return json({id,src:'/api/section-photos/'+id,alt:''},201);
 }
 const d=await body(req);if(!d||typeof d!=='object'||!Number.isInteger(d.revision)||d.revision<0)fail(400,'Revision required.');
 if(m==='PUT'&&!action){
  const value=d.draft;if(!value||!Array.isArray(value.photos)||value.photos.length>10)fail(400,'Use at most 10 photos.');
  const clean={heading:text(value.heading,120,true),text:text(value.text,2000),caption:text(value.caption,500),photos:[]};const seen=new Set();
  for(const photo of value.photos){if(!photo||typeof photo.id!=='string'||seen.has(photo.id))fail(400,'Invalid photo selection.');seen.add(photo.id);const bundled=sectionDefaults[key].photos.find(x=>x.id===photo.id);const uploaded=bundled?null:await env.DB.prepare('SELECT id FROM website_section_photos WHERE id=? AND section_key=?').bind(photo.id,key).first();if(!bundled&&!uploaded)fail(400,'Photo does not belong to this section.');clean.photos.push({id:photo.id,src:bundled?.src||'/api/section-photos/'+photo.id,alt:text(photo.alt,240,true)});}
  const encoded=JSON.stringify(clean);let result;
  if(!row){if(d.revision!==0)fail(409,'Section changed. Reload before saving.');result=await env.DB.prepare('INSERT INTO website_sections(section_key,draft_json,revision) VALUES(?,?,1) ON CONFLICT(section_key) DO NOTHING').bind(key,encoded).run();}
  else result=await env.DB.prepare('UPDATE website_sections SET draft_json=?,revision=revision+1 WHERE section_key=? AND revision=?').bind(encoded,key,d.revision).run();
  if(result.meta.changes!==1)fail(409,'Section changed. Reload before saving.');return json({revision:d.revision+1,draft:clean});
 }
 if(m==='POST'&&action==='publish'){
  if(!row?.draft_json)fail(409,'Save and review a draft first.');
  const result=await env.DB.prepare('UPDATE website_sections SET published_json=draft_json,draft_json=NULL,revision=revision+1 WHERE section_key=? AND revision=? AND draft_json IS NOT NULL').bind(key,d.revision).run();
  if(result.meta.changes!==1)fail(409,'Section changed. Reload and review again.');return json({revision:d.revision+1,published:JSON.parse(row.draft_json)});
 }
 fail(405,'Method not allowed.');
}
