import {body,cleanImage,fail,json,now,uuid} from './api.mjs';
import {allShopCustomers,customerStaff,mayManage,privateAuth} from './garage-api.mjs';
import {customerLookupLabel} from './onboarding-api.mjs';
import {secretHash} from './auth-api.mjs';
import {getInvoiceIssuer} from './invoice-api.mjs';

const paperUuid=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const paperAccess='(?=1 OR EXISTS(SELECT 1 FROM staff_customer_access s WHERE s.user_id=? AND s.customer_id=v.customer_id))';
const paperMax=4*1024*1024;
const paperCentsLimit=1000000000;

function paperText(value,max,label,required=true){
  if(value===undefined || value===null)value='';
  if(typeof value!=='string' || value.length>max || (required && !value.trim()))fail(400,'Enter a valid '+label+'.');
  return value.trim();
}
function paperId(value,label){
  if(typeof value!=='string' || !paperUuid.test(value))fail(400,'Choose a valid '+label+'.');
  return value;
}
function paperCost(input,supplement=false){
  const scope=paperText(input.scope,3000,'description of the specific work');
  if(!Array.isArray(input.lines) || !input.lines.length || input.lines.length>50)fail(400,'Include between one and 50 itemized charges.');
  let subtotal=0;
  const lines=input.lines.map(line=>{
    if(!line || !['parts','labor','disposal'].includes(line.kind))fail(400,'Choose parts, labor or disposal for each charge.');
    if(typeof line.amount!=='string' || !/^-?(?:0|[1-9]\d{0,7})(?:\.\d{1,2})?$/.test(line.amount))fail(400,'Enter a dollar amount with at most two decimal places.');
    const [whole,fraction='']=line.amount.replace(/^-/,'').split('.');
    const cents=(Number(whole)*100+Number(fraction.padEnd(2,'0')))*(line.amount.startsWith('-')?-1:1);
    if((!supplement && cents<0) || Math.abs(cents)>paperCentsLimit)fail(400,'Check the itemized amount.');
    const description=paperText(line.description,500,'plain-language item description');
    const condition=line.kind==='parts'?line.condition:'';
    if(line.kind==='parts' && !['new','used','rebuilt','reconditioned'].includes(condition))fail(400,'Choose the condition of each part.');
    subtotal+=cents;
    return {kind:line.kind,description,condition,amount_cents:cents};
  });
  if(Math.abs(subtotal)>paperCentsLimit)fail(400,'Check the total estimate.');
  const epa_id=paperText(input.epa_id,80,'EPA identification number',lines.some(line=>line.kind==='disposal'));
  return {scope,lines,subtotal_cents:subtotal,epa_id};
}
function paperDoc(row){
  const data=JSON.parse(row.payload_json);
  return {id:row.id,transaction_id:row.transaction_id,vehicle_id:row.vehicle_id,sequence:row.sequence,kind:row.kind,created_at:row.created_at,data};
}
function paperState(docs){
  const state={revision:docs.length,proposal:null,authorization:null,work_order:null,approved_total:0,archived:false};
  for(const doc of docs){
    if(doc.kind==='estimate' || doc.kind==='supplement'){state.proposal=doc;state.authorization=null;}
    if(doc.kind==='authorization'){
      state.authorization=doc;
      if(doc.data.decision==='authorized')state.approved_total=state.proposal.data.total_cents;
    }
    if(doc.kind==='work_order')state.work_order=doc;
    if(doc.kind==='archive' || doc.kind==='reopen')state.archived=doc.kind==='archive';
  }
  return state;
}
async function paperHistory(db,transaction){
  const found=await db.prepare('SELECT id,transaction_id,vehicle_id,sequence,kind,created_at,payload_json FROM repair_documents WHERE transaction_id=? ORDER BY sequence').bind(transaction).all();
  return found.results.map(paperDoc);
}
async function paperEvidence(input){
  if(input===undefined || input===null)return null;
  if(!input || typeof input!=='object')fail(400,'Choose a document file.');
  const name=paperText(input.name,140,'filename').replace(/[\\/\u0000-\u001f]/g,'_');
  if(!['image/png','image/jpeg','application/pdf'].includes(input.type))fail(415,'Choose a PDF, PNG or JPEG original.');
  if(typeof input.data!=='string' || input.data.length>Math.ceil(paperMax/3)*4 || !/^[A-Za-z0-9+/]+=*$/.test(input.data))fail(400,'Choose an original up to 4 MB.');
  let binary;
  try{binary=atob(input.data);}catch{fail(400,'The original could not be read.');}
  const bytes=Uint8Array.from(binary,c=>c.charCodeAt(0));
  if(!bytes.length || bytes.length>paperMax)fail(413,'Choose an original up to 4 MB.');
  if(input.type==='application/pdf'){
    const decode=new TextDecoder('latin1');
    if(!/^%PDF-(?:1\.\d|2\.0)/.test(decode.decode(bytes.subarray(0,8))) || !/%%EOF\s*$/.test(decode.decode(bytes.subarray(Math.max(0,bytes.length-1024)))))fail(415,'Choose a readable PDF original.');
  }else cleanImage(bytes,input.type);
  // Keep evidence byte-for-byte. Authenticated downloads are forced attachments.
  const digest=await crypto.subtle.digest('SHA-256',bytes);
  const sha256=[...new Uint8Array(digest)].map(n=>n.toString(16).padStart(2,'0')).join('');
  return {bytes,meta:{name,type:input.type,size:bytes.length,sha256}};
}
function paperAuthorization(input,state,evidence){
  if(input.target_id!==state.proposal?.id || state.authorization?.data.decision==='authorized')fail(409,'Select the current estimate or supplement awaiting authorization.');
  const method=input.method,decision=input.decision;
  if(!['oral','electronic','written'].includes(method) || !['authorized','declined'].includes(decision))fail(400,'Choose how the actual customer decision was received.');
  const person=paperText(input.person,160,'name of the person who made the decision');
  const when=paperText(input.occurred_at,35,'decision date and time');
  if(!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?(?:Z|[+-]\d{2}:\d{2})$/.test(when) || !Number.isFinite(Date.parse(when)) || Date.parse(when)>Date.now()+300000)fail(400,'Enter the date and time the decision was actually received.');
  const contact=paperText(input.contact,254,'contact used',false);
  const reference=paperText(input.reference,500,'location or identifier of the retained original',decision==='authorized' && ['written','electronic'].includes(method) && !evidence);
  return {target_id:state.proposal.id,decision,method,person,occurred_at:new Date(when).toISOString(),contact,reference,
    statement:paperText(input.statement,2000,'customer statement or specific consent',method!=='written'),
    return_parts:!!input.return_parts,price_cents:state.proposal.data.total_cents};
}
async function paperEvent(kind,input,docs,vehicle,env,evidence){
  const state=paperState(docs);
  if(kind!=='reopen' && state.archived)fail(409,'Reopen the archived transaction before adding a document.');
  switch(kind){
    case 'estimate':{
      const cost=paperCost(input);
      const service=input.service_record_id ? await env.DB.prepare('SELECT id,title,service_date FROM service_records WHERE id=? AND vehicle_id=?').bind(paperId(input.service_record_id,'visit'),vehicle.id).first() : null;
      if(input.service_record_id && !service)fail(400,'Choose a visit on this vehicle.');
      return {...cost,total_cents:cost.subtotal_cents,customer_name:customerLookupLabel(vehicle,env),vehicle_label:vehicle.label,dealer:await getInvoiceIssuer(env.DB),service_record:service};
    }
    case 'authorization': return paperAuthorization(input,state,evidence);
    case 'work_order':{
      if(state.work_order || state.authorization?.data.decision!=='authorized' || state.proposal?.kind!=='estimate')fail(409,'Record the customer’s initial authorization before opening the work order.');
      if(!Number.isInteger(input.odometer) || input.odometer<0 || input.odometer>9999999 || !['mi','km'].includes(input.unit))fail(400,'Enter a valid odometer reading and unit.');
      return {target_id:state.proposal.id,authorization_id:state.authorization.id,requested_work:paperText(input.requested_work,3000,'repairs the customer requested'),odometer:input.odometer,unit:input.unit};
    }
    case 'supplement':{
      if(!state.work_order || !state.authorization)fail(409,'Open a work order and record a decision on the current estimate before adding a supplement.');
      const cost=paperCost(input,true),total=state.approved_total+cost.subtotal_cents;
      if(total<0 || total>paperCentsLimit)fail(400,'Check the revised total.');
      return {...cost,target_id:state.work_order.id,previous_total_cents:state.approved_total,total_cents:total};
    }
    case 'evidence':{
      const target=docs.find(d=>d.id===input.target_id);
      if(!target)fail(400,'Choose a document in this transaction.');
      return {target_id:target.id,description:paperText(input.description,1000,'description of the retained evidence'),reference:paperText(input.reference,500,'location or identifier of the original',!evidence)};
    }
    case 'invoice':{
      const id=paperId(input.invoice_id,'issued invoice');
      const invoice=await env.DB.prepare("SELECT id,invoice_date,issued_at,calculation_json,service_label FROM invoice_drafts WHERE id=? AND vehicle_id=? AND status='issued'").bind(id,vehicle.id).first();
      if(!invoice)fail(400,'Choose an issued invoice for this vehicle.');
      return {invoice_id:id,invoice_date:invoice.invoice_date,issued_at:invoice.issued_at,total_cents:JSON.parse(invoice.calculation_json).total_cents,service_label:invoice.service_label||''};
    }
    case 'archive': return {reason:paperText(input.reason,400,'filing note',false)};
    case 'reopen':
      if(!state.archived)fail(409,'This transaction is already open.');
      return {reason:paperText(input.reason,400,'filing note',false)};
    default: fail(400,'Choose a valid document type.');
  }
}
function paperRequestKey(value){
  if(Array.isArray(value))return value.map(paperRequestKey);
  if(value && typeof value==='object')return Object.fromEntries(Object.keys(value).sort().map(key=>[key,paperRequestKey(value[key])]));
  return value;
}
async function paperWrite(req,env,who,vehicle,transaction,shopWide){
  const input=await body(req,Math.ceil(paperMax/3)*4+90000);
  if(!input || typeof input!=='object' || Array.isArray(input))fail(400,'A document is required.');
  const id=paperId(input.request_id,'request reference'),kind=transaction?input.kind:'estimate';
  const group=transaction||id;
  if(transaction && (kind==='estimate' || !Number.isSafeInteger(input.revision) || input.revision<1))fail(400,'Reload the transaction to get the current revision.');
  const digest=await secretHash(JSON.stringify(paperRequestKey({vehicle:vehicle.id,group,kind,input})));
  async function replay(){
    const old=await env.DB.prepare('SELECT transaction_id,vehicle_id,sequence,request_hash,created_by FROM repair_documents WHERE id=?').bind(id).first();
    if(!old)return null;
    if(old.created_by!==who.id || old.vehicle_id!==vehicle.id || old.transaction_id!==group || old.request_hash!==digest)fail(409,'This submission reference has already been used. Reload the file.');
    return json({id,transaction_id:group,revision:old.sequence},200);
  }
  const duplicate=await replay(); if(duplicate)return duplicate;
  const docs=transaction?await paperHistory(env.DB,transaction):[];
  if(transaction && (!docs.length || docs[0].vehicle_id!==vehicle.id))fail(404,'Transaction not found.');
  if(transaction && docs.length!==input.revision)fail(409,'This file changed. Reload the transaction before filing.');
  if(input.evidence && !['estimate','authorization','supplement','evidence'].includes(kind))fail(400,'Attach evidence to an estimate, authorization, supplement, or evidence entry.');
  const evidence=await paperEvidence(input.evidence);
  const data=await paperEvent(kind,input,docs,vehicle,env,evidence);
  const key=evidence?'repair-evidence/'+uuid():null;
  if(evidence){
    if(!env.BUCKET)fail(503,'Document storage is not connected.');
    data.evidence=evidence.meta;
    await env.BUCKET.put(key,evidence.bytes,{httpMetadata:{contentType:evidence.meta.type}});
  }
  let result;
  try{
    const insert='INSERT INTO repair_documents(id,transaction_id,vehicle_id,sequence,kind,payload_json,request_hash,invoice_id,evidence_key,created_at,created_by) SELECT ?,?,v.id,?,?,?,?,?,?,?,? FROM vehicles v WHERE v.id=? AND '+paperAccess+' AND (SELECT COALESCE(MAX(sequence),0) FROM repair_documents WHERE transaction_id=?)=? ON CONFLICT DO NOTHING';
    result=await env.DB.prepare(insert).bind(id,group,docs.length+1,kind,JSON.stringify(data),digest,data.invoice_id||null,key,now(),who.id,vehicle.id,shopWide,who.id,group,docs.length).run();
  }catch(e){if(key)await env.BUCKET.delete(key);throw e;}
  if(result.meta.changes!==1){
    if(key)await env.BUCKET.delete(key);
    const saved=await replay(); if(saved)return saved;
    fail(409,'This file changed, the invoice was already filed, or access changed. Reload the transaction.');
  }
  return json({id,transaction_id:group,revision:docs.length+1},201);
}
async function paperFile(req,env,vehicle,customer){
  const url=new URL(req.url),offset=Number(url.searchParams.get('offset')||0);
  if(!Number.isSafeInteger(offset) || offset<0 || offset>1000000)fail(400,'Choose a valid history page.');
  const filter=url.searchParams.get('show')||'all';
  if(!['all','open','archived'].includes(filter))fail(400,'Choose a valid archive filter.');
  const scope=vehicle?'v.id=?':'v.customer_id=?',id=vehicle?.id||customer.id;
  const sql="SELECT * FROM (SELECT d.id,d.transaction_id,d.vehicle_id,v.label AS vehicle_label,d.sequence,d.kind,d.created_at,JSON_EXTRACT(root.payload_json,'$.scope') AS title, COALESCE((SELECT a.kind FROM repair_documents a WHERE a.transaction_id=d.transaction_id AND a.kind IN ('archive','reopen') ORDER BY a.sequence DESC LIMIT 1),'reopen') AS archive_state, d.invoice_id FROM repair_documents d JOIN repair_documents root ON root.id=d.transaction_id JOIN vehicles v ON v.id=d.vehicle_id WHERE "+scope+" UNION ALL SELECT i.id,NULL,i.vehicle_id,v.label,0,'issued_invoice',i.issued_at,COALESCE(i.service_label,'Issued invoice'),'reopen',i.id FROM invoice_drafts i JOIN vehicles v ON v.id=i.vehicle_id WHERE "+scope+" AND i.status='issued' AND NOT EXISTS (SELECT 1 FROM repair_documents d WHERE d.invoice_id=i.id)) WHERE (?='all' OR archive_state=?) ORDER BY created_at DESC,transaction_id DESC,sequence DESC,id DESC LIMIT 51 OFFSET ?";
  const list=(await env.DB.prepare(sql).bind(id,id,filter,filter==='archived'?'archive':'reopen',offset).all()).results;
  return json({vehicle:vehicle?{id:vehicle.id,label:vehicle.label,customer_id:vehicle.customer_id,customer_name:customerLookupLabel(vehicle,env)}:null,events:list.slice(0,50),more:list.length>50});
}
export async function paperworkApi(req,env){
  const method=req.method,who=privateAuth(req,env,method!=='GET');
  const shopWide=allShopCustomers(req,env)?1:0;
  if(!shopWide && !customerStaff(req,env))fail(403,'Customer-service staff access is required for repair paperwork.');
  const path=new URL(req.url).pathname.slice('/api/staff/paperwork/'.length);
  if(path==='customers' && method==='GET'){
    const query="SELECT c.id,c.display_name,g.user_id AS profile_user_id,(SELECT GROUP_CONCAT(label, ', ') FROM (SELECT v.label FROM vehicles v WHERE v.customer_id=c.id ORDER BY v.created_at LIMIT 3)) AS vehicle_labels FROM customers c LEFT JOIN garage_profiles g ON g.customer_id=c.id WHERE ?=1 OR EXISTS(SELECT 1 FROM staff_customer_access s WHERE s.user_id=? AND s.customer_id=c.id) ORDER BY c.display_name,c.id";
    const rows=(await env.DB.prepare(query).bind(shopWide,who.id).all()).results;
    return json({customers:rows.map(row=>({id:row.id,display_name:customerLookupLabel(row,env),vehicle_labels:row.vehicle_labels||''}))});
  }
  const [resource,id,sub,extra]=path.split('/');
  if(!paperUuid.test(id||'') || extra!==undefined)fail(404,'Repair file not found.');
  if(resource==='customers' && method==='GET' && (!sub || sub==='vehicles')){
    if(!shopWide && !await mayManage(req,env,id))fail(404,'Customer not found.');
    const customer=await env.DB.prepare('SELECT id FROM customers WHERE id=?').bind(id).first();
    if(!customer)fail(404,'Customer not found.');
    if(!sub)return paperFile(req,env,null,customer);
    return json({vehicles:(await env.DB.prepare('SELECT id,label FROM vehicles WHERE customer_id=? ORDER BY created_at,id').bind(id).all()).results});
  }
  const doc=resource==='transactions' || resource==='evidence' ? await env.DB.prepare('SELECT id,vehicle_id,transaction_id,evidence_key,payload_json FROM repair_documents WHERE id=?').bind(id).first():null;
  const vehicleId=resource==='vehicles'?id:doc?.vehicle_id;
  if(!vehicleId || resource==='transactions' && doc.id!==doc.transaction_id)fail(404,'Repair file not found.');
  const vehicle=await env.DB.prepare('SELECT v.id,v.label,v.customer_id,c.display_name,g.user_id AS profile_user_id FROM vehicles v JOIN customers c ON c.id=v.customer_id LEFT JOIN garage_profiles g ON g.customer_id=c.id WHERE v.id=? AND '+paperAccess).bind(vehicleId,shopWide,who.id).first();
  if(!vehicle)fail(404,'Repair file not found.');
  if(resource==='vehicles'){
    if(!sub && method==='GET')return paperFile(req,env,vehicle);
    if(sub==='estimates' && method==='POST')return paperWrite(req,env,who,vehicle,null,shopWide);
    if(sub==='choices' && method==='GET'){
      const visits=await env.DB.prepare('SELECT id,title,service_date FROM service_records WHERE vehicle_id=? ORDER BY service_date DESC,id').bind(id).all();
      const invoices=await env.DB.prepare("SELECT i.id,i.invoice_date,i.issued_at,i.service_label FROM invoice_drafts i WHERE i.vehicle_id=? AND i.status='issued' AND NOT EXISTS(SELECT 1 FROM repair_documents d WHERE d.invoice_id=i.id) ORDER BY i.issued_at DESC,i.id").bind(id).all();
      return json({visits:visits.results,invoices:invoices.results});
    }
  }
  if(resource==='transactions'){
    if(!sub && method==='GET')return json({documents:await paperHistory(env.DB,id)});
    if(sub==='documents' && method==='POST')return paperWrite(req,env,who,vehicle,id,shopWide);
  }
  if(resource==='evidence' && !sub && method==='GET'){
    if(!doc.evidence_key)fail(404,'Evidence file not found.');
    const item=await env.BUCKET?.get(doc.evidence_key);
    if(!item)fail(404,'Evidence file not found.');
    const meta=JSON.parse(doc.payload_json).evidence;
    const ext={'application/pdf':'pdf','image/png':'png','image/jpeg':'jpg'}[meta.type];
    return new Response(item.body,{headers:{'content-type':meta.type,'content-disposition':'attachment; filename="APG-'+id+'.'+ext+'"','x-content-type-options':'nosniff','cache-control':'private, no-store','content-security-policy':"default-src 'none'; sandbox"}});
  }
  fail(405,'Unsupported repair paperwork operation.');
}
