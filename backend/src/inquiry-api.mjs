import {identity,role,body,bounded,cleanImage,text,fail,json,uuid,now} from './api.mjs';
// Inquiries are private leads, never customer accounts or public work posts.
export function inquiryAdmin(req,env){
  const who=identity(req);if(!who)return null;
  if(env.APG_OWNER_ID&&who.id===env.APG_OWNER_ID)return who;
  return role(req,env);
}
function inquiryOrigin(req){if(req.headers.get('origin')!==new URL(req.url).origin||req.headers.get('sec-fetch-site')==='cross-site')fail(403,'Same-origin request required.');}
function inquiryFields(d,allowed){if(!d||typeof d!=='object'||Array.isArray(d)||Object.keys(d).some(k=>!allowed.includes(k)))fail(400,'Invalid inquiry fields.');}
async function inquiryHash(value){return [...new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(value)))].map(x=>x.toString(16).padStart(2,'0')).join('');}
function inquiryReceipt(row){return {reference:row.id.replaceAll('-','').slice(-12).toUpperCase(),receivedAt:row.created_at,status:'received'};}
const symptomNames={no_start:'Won’t start',overheating:'Overheating',leak:'Leak',noise_vibration:'Noise or vibration',warning_light:'Warning light',other:'Something else'};
async function inquirySubmission(req){
  if(!req.headers.get('content-type')?.startsWith('multipart/form-data'))return {d:await body(req,16000)};
  const raw=await bounded(req,5*1024*1024+40000);
  let parts;try{parts=await new Response(raw,{headers:{'content-type':req.headers.get('content-type')}}).formData();}catch{fail(400,'Could not read the photo. Choose a JPEG or PNG.');}
  const d=Object.create(null);let photo;
  for(const [key,value] of parts){
    if(Object.hasOwn(d,key)||key==='photo'&&photo)fail(400,'Duplicate inquiry field.');
    if(key!=='photo'&&typeof value==='string'){d[key]=value;continue;}
    if(key!=='photo'||typeof value==='string'||!value.size)fail(400,'Invalid inquiry attachment.');
    if(value.size>5*1024*1024)fail(413,'The photo must be 5 MB or smaller.');
    const bytes=cleanImage(await value.arrayBuffer(),value.type);
    photo={bytes,type:value.type,hash:Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),v=>v.toString(16).padStart(2,'0')).join('')};
  }
  return {d,photo};
}
export async function inquiryApi(req,env){
  const url=new URL(req.url),p=url.pathname,m=req.method;
  if(p==='/api/inquiries'){
    if(m!=='POST')fail(405,'Submit inquiries using the contact form.');
    inquiryOrigin(req);if(!env.DB)fail(503,'Inquiries are temporarily unavailable. Please try again.');
    const {d,photo}=await inquirySubmission(req);inquiryFields(d,['requestId','name','vehicle','type','details','contactMethod','contact','website','symptom','symptomAnswer','sourceJob']);
    if(d.website!==undefined&&d.website!=='')fail(400,'Unable to submit this inquiry.');
    if(typeof d.requestId!=='string'||!/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(d.requestId))fail(400,'Refresh the form and try again.');
    const values={name:text(d.name,120,true),vehicle:text(d.vehicle,160,true),type:text(d.type,80,true),details:text(d.details,5000,true),contactMethod:d.contactMethod,contact:text(d.contact,254,true)};
    if(!['A problem with my car','General maintenance','Key reprogramming','Kill switch installation'].includes(values.type))fail(400,'Choose an inquiry type.');
    if(!['email','phone'].includes(values.contactMethod))fail(400,'Choose email or phone.');
    if(values.contactMethod==='email'&&!/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(values.contact))fail(400,'Enter a valid reply email.');
    if(values.contactMethod==='phone'&&(!/^[+()0-9 .-]{7,40}$/.test(values.contact)||values.contact.replace(/\D/g,'').length<7))fail(400,'Enter a valid reply phone number.');
    const symptom=text(d.symptom||'',40),answer=text(d.symptomAnswer||'',500),jobId=text(d.sourceJob||'',36);
    if(symptom&&!Object.hasOwn(symptomNames,symptom)||answer&&!symptom||jobId&&!/^[a-f0-9-]{36}$/.test(jobId))fail(400,'Choose a valid symptom or job.');
    if(photo&&!env.BUCKET)fail(503,'Photo storage is temporarily unavailable. Try again with the same inquiry.');
    const attributes=symptom||answer||jobId||photo?{symptom,answer,jobId,photo:photo?.hash||null}:null;
    const digest=await inquiryHash(JSON.stringify(attributes?{...values,...attributes}:values)),existing=await env.DB.prepare('SELECT id,created_at,payload_hash FROM inquiries WHERE request_id=?').bind(d.requestId).first();
    if(existing){if(existing.payload_hash!==digest)fail(409,'This submission has already been received. Start a new inquiry to send different details.');return json(inquiryReceipt(existing));}
    const stamp=now(),id=uuid(),hour=stamp.slice(0,13),expires=new Date(Date.now()+7200000).toISOString();
    // Bound repeat submissions per reply contact and globally. Store only a
    // rotating contact hash in the short-lived anti-spam table; collect no IP.
    const bucket=await inquiryHash(url.host+'|'+hour+'|'+values.contactMethod+'|'+values.contact.toLowerCase());
    const context=[];
    if(symptom)context.push('Symptom: '+symptomNames[symptom]+(answer?' · '+answer:''));
    if(jobId){const job=await env.DB.prepare("SELECT title FROM jobs WHERE id=? AND status='published'").bind(jobId).first();if(!job)fail(400,'This shop job is no longer available.');context.push('Related APG work: '+job.title);}
    const details=[...context,values.details].filter(Boolean).join('\n');
    const key=photo?'inquiries/'+id+'/'+uuid():null;
    if(photo)await env.BUCKET.put(key,photo.bytes,{httpMetadata:{contentType:photo.type}});
    let result;try{result=await env.DB.batch([
      env.DB.prepare('DELETE FROM inquiry_rate_limits WHERE expires_at<?').bind(stamp),
      env.DB.prepare('INSERT INTO inquiry_rate_limits(bucket,count,expires_at) VALUES(?,1,?) ON CONFLICT(bucket) DO UPDATE SET count=count+1').bind(bucket,expires),
      env.DB.prepare("INSERT INTO inquiries(id,request_id,payload_hash,name,vehicle,type,details,contact_method,contact,photo_key,photo_type,status,created_at,updated_at) SELECT ?,?,?,?,?,?,?,?,?,?,?,'new',?,? WHERE (SELECT count FROM inquiry_rate_limits WHERE bucket=?)<=10 AND (SELECT count(*) FROM inquiries WHERE created_at>=?)<300 ON CONFLICT(request_id) DO NOTHING").bind(id,d.requestId,digest,values.name,values.vehicle,values.type,details,values.contactMethod,values.contact,key,photo?.type||null,stamp,stamp,bucket,hour+':00:00.000Z')
    ]);}catch(error){
      if(key){const committed=await env.DB.prepare('SELECT photo_key FROM inquiries WHERE request_id=?').bind(d.requestId).first();if(committed?.photo_key!==key)await env.BUCKET.delete(key);}
      throw error;
    }
    if(key&&!result.at(-1).meta.changes)await env.BUCKET.delete(key);
    const saved=await env.DB.prepare('SELECT id,created_at,payload_hash FROM inquiries WHERE request_id=?').bind(d.requestId).first();
    if(!saved)fail(429,'Too many inquiries. Please wait and try again later.');
    if(saved.payload_hash!==digest)fail(409,'This submission has already been received. Start a new inquiry to send different details.');
    return json(inquiryReceipt(saved),result.at(-1).meta.changes===1?201:200);
  }
  if(!identity(req))fail(401,'Sign in to the APG admin account.');
  const who=inquiryAdmin(req,env);if(!who)fail(403,'Inquiry access is limited to approved APG admins.');
  if(!env.DB)fail(503,'Inquiries are temporarily unavailable.');
  if(m!=='GET')inquiryOrigin(req);
  if(p==='/api/admin/inquiries/summary'&&m==='GET'){
    const row=await env.DB.prepare('SELECT count(*) AS unread FROM inquiries i WHERE NOT EXISTS(SELECT 1 FROM inquiry_reads r WHERE r.inquiry_id=i.id AND r.user_id=?)').bind(who.id).first();
    return json({unread:row.unread});
  }
  if(p==='/api/admin/inquiries'&&m==='GET'){
    const view=url.searchParams.get('view')||'all',offset=url.searchParams.get('offset')||'0';
    if(!['all','unread','new','in_progress','closed'].includes(view)||!/^\d{1,7}$/.test(offset)||Number(offset)>1000000)fail(400,'Invalid inbox page.');
    const rows=(await env.DB.prepare("SELECT i.id,i.name,i.vehicle,i.type,i.details,i.contact_method,i.contact,i.status,i.created_at,i.updated_at,i.revision,i.photo_key IS NOT NULL AS has_photo,CASE WHEN r.inquiry_id IS NULL THEN 1 ELSE 0 END AS unread FROM inquiries i LEFT JOIN inquiry_reads r ON r.inquiry_id=i.id AND r.user_id=? WHERE (?='all' OR (?='unread' AND r.inquiry_id IS NULL) OR i.status=?) ORDER BY i.created_at DESC,i.id DESC LIMIT 51 OFFSET ?").bind(who.id,view,view,view,Number(offset)).all()).results;
    const hasMore=rows.length>50;if(hasMore)rows.pop();return json({inquiries:rows,nextOffset:hasMore?Number(offset)+50:null});
  }
  const photoRoute=p.match(/^\/api\/admin\/inquiries\/([a-f0-9-]{36})\/photo$/);
  if(photoRoute&&m==='GET'){
    const row=await env.DB.prepare('SELECT photo_key,photo_type FROM inquiries WHERE id=?').bind(photoRoute[1]).first();
    const object=row?.photo_key&&env.BUCKET&&await env.BUCKET.get(row.photo_key);if(!object)fail(404,'Inquiry photo not found.');
    return new Response(object.body,{headers:{'content-type':row.photo_type,'cache-control':'private, no-store','x-content-type-options':'nosniff','content-security-policy':"default-src 'none'; sandbox"}});
  }
  const read=p.match(/^\/api\/admin\/inquiries\/([a-f0-9-]{36})\/read$/);
  if(read&&m==='POST'){
    const d=await body(req);inquiryFields(d,[]);
    const result=await env.DB.prepare('INSERT INTO inquiry_reads(inquiry_id,user_id,read_at) SELECT id,?,? FROM inquiries WHERE id=? ON CONFLICT(inquiry_id,user_id) DO UPDATE SET read_at=excluded.read_at').bind(who.id,now(),read[1]).run();
    if(result.meta.changes!==1)fail(404,'Inquiry not found.');return json({read:true});
  }
  const item=p.match(/^\/api\/admin\/inquiries\/([a-f0-9-]{36})$/);
  if(item&&m==='PATCH'){
    const d=await body(req);inquiryFields(d,['status','expectedRevision']);
    if(!['new','in_progress','closed'].includes(d.status)||(!Number.isSafeInteger(d.expectedRevision)||d.expectedRevision<1))fail(400,'Choose a valid inquiry status.');
    const stamp=now();const r=await env.DB.prepare('UPDATE inquiries SET status=?,updated_at=?,updated_by=?,revision=revision+1 WHERE id=? AND revision=?').bind(d.status,stamp,who.id,item[1],d.expectedRevision).run();
    if(r.meta.changes!==1)fail(409,'This inquiry changed. Refresh the inbox before updating it.');return json({status:d.status,updatedAt:stamp,revision:d.expectedRevision+1});
  }
  fail(405,'Unsupported inquiry operation.');
}
