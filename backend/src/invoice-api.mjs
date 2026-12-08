import {identity,body,text,fail,json,uuid,now} from './api.mjs';
import {allShopCustomers,mayManage,privateAuth,customerStaff} from './garage-api.mjs';
import {customerLookupLabel} from './onboarding-api.mjs';
import {calculateInvoice,invoiceLaborRateCents} from './invoice-math.mjs';

const suggestedInvoiceRateCents=15000;
const invoiceWriteAccess='(?=1 OR EXISTS(SELECT 1 FROM staff_customer_access WHERE user_id=? AND customer_id=?))';

export function invoiceAdmin(req,env){
 const who=identity(req);if(!who)return null;
 try{const ids=JSON.parse(env.APG_INVOICE_ADMIN_IDS||'[]');return Array.isArray(ids)&&ids.every(id=>typeof id==='string'&&id.length>0)&&ids.includes(who.id)?who:null;}catch{return null;}
}
async function mayInvoice(req,env,customer){return !!invoiceAdmin(req,env)||await mayManage(req,env,customer);}
export async function getInvoiceIssuer(db){
 return await db.prepare("SELECT registered_name,address,ard_number,revision FROM shop_registration WHERE id='shop'").first();
}
function invoiceRevision(value,min){
 if(!Number.isSafeInteger(value)||value<min)fail(400,'A valid revision is required. Reload this page.');
 return value;
}
async function invoiceSettings(req,env,who,canEdit,isRegistration){
 const db=env.DB;
 if(req.method==='GET'){
  if(isRegistration)return json({issuer:await getInvoiceIssuer(db),can_edit:canEdit});
  const rate=await db.prepare("SELECT labor_rate_cents,revision FROM invoice_settings WHERE id='shop'").first();
  return json({labor_rate_cents:rate?.labor_rate_cents??null,proposed_rate_cents:suggestedInvoiceRateCents,revision:rate?.revision??0,can_edit:canEdit});
 }
 if(req.method!=='PUT')fail(405,'Unsupported operation.');
 if(!canEdit)fail(403,'Shop-wide invoice settings require the owner or an invoice administrator.');
 const d=await body(req,8000);
 if(!d||d.confirmed!==true)fail(400,'Confirm this shop setting before saving.');
 const rev=invoiceRevision(d.revision,0),stamp=now();
 let query;
 if(isRegistration){
  const name=text(d.registered_name,180,true),address=text(d.address,400,true),number=text(d.ard_number,40,true);
  if(!/^(?:ARD[\s-]*)?[0-9]+$/i.test(number))fail(400,'Enter the numeric ARD registration number, with or without the ARD prefix.');
  query=rev===0
    ?db.prepare("INSERT INTO shop_registration(id,registered_name,address,ard_number,revision,updated_at,updated_by) VALUES('shop',?,?,?,1,?,?) ON CONFLICT(id) DO NOTHING").bind(name,address,number,stamp,who.id)
    :db.prepare("UPDATE shop_registration SET registered_name=?,address=?,ard_number=?,revision=revision+1,updated_at=?,updated_by=? WHERE id='shop' AND revision=?").bind(name,address,number,stamp,who.id,rev);
 }else{
  let cents;try{cents=invoiceLaborRateCents(d.labor_rate);}catch(e){fail(400,e.message);}
  query=rev===0
    ?db.prepare("INSERT INTO invoice_settings(id,labor_rate_cents,revision,updated_at,updated_by) VALUES('shop',?,1,?,?) ON CONFLICT(id) DO NOTHING").bind(cents,stamp,who.id)
    :db.prepare("UPDATE invoice_settings SET labor_rate_cents=?,revision=revision+1,updated_at=?,updated_by=? WHERE id='shop' AND revision=?").bind(cents,stamp,who.id,rev);
 }
 if((await query.run()).meta.changes!==1)fail(409,'Another user updated this setting. Reload the current setting before saving.');
 return json({revision:rev+1});
}
async function invoiceServiceLink(db,data,row,vehicle,mayReadService){
 const requested=data.service_record_id;
 if(requested===undefined||requested===row?.service_record_id)return {id:row?.service_record_id??null,label:row?.service_label??null};
 if((requested===null||requested==='')&&!row?.service_record_id)return {id:null,label:null};
 if(!mayReadService)fail(403,'Customer records access is required to change the linked service.');
 if(requested===null||requested==='')return {id:null,label:null};
 if(typeof requested!=='string'||!/^[a-f0-9-]{36}$/.test(requested))fail(400,'Choose a service for this vehicle.');
 const service=await db.prepare('SELECT id,title,service_date FROM service_records WHERE id=? AND vehicle_id=?').bind(requested,vehicle).first();
 if(!service)fail(400,'Choose a service for this vehicle.');
 return {id:service.id,label:service.service_date+' · '+service.title};
}
function invoiceReceipt(row){return json({id:row.id,revision:row.revision,status:'issued',issued_at:row.issued_at});}
async function issueInvoice(req,db,who,row,access){
 const d=await body(req,2000);
 if(!d||d.confirmed!==true)fail(400,'Confirm that this saved invoice is ready to issue.');
 const rev=invoiceRevision(d.revision,1);
 if(row.status==='issued'){
  if(row.revision===rev||row.revision===rev+1)return invoiceReceipt(row);
  fail(409,'This invoice has already been issued. Reload the issued copy.');
 }
 if(row.revision!==rev)fail(409,'This draft has changed. Review the saved amounts before issuing.');
 const calc=JSON.parse(row.calculation_json);
 if(calc.items.some(item=>item.kind==='parts'&&!item.part_condition))fail(400,'Select the condition of each supplied part before issuing.');
 const issuer=await getInvoiceIssuer(db);
 if(!issuer)fail(409,'Set the registered shop name, address and ARD registration number before issuing.');
 if(d.issuer_revision!==issuer.revision)fail(409,'The registered shop details have changed. Reload the preview before issuing.');
 const stamp=now();
 const result=await db.prepare("UPDATE invoice_drafts SET status='issued',issued_at=?,issued_by=?,calculation_json=?,revision=revision+1,updated_at=?,updated_by=? WHERE id=? AND revision=? AND status='draft' AND EXISTS(SELECT 1 FROM shop_registration WHERE id='shop' AND revision=?) AND "+invoiceWriteAccess)
  .bind(stamp,who.id,JSON.stringify({...calc,status:'issued',issuer}),stamp,who.id,row.id,rev,issuer.revision,...access).run();
 if(result.meta.changes!==1){
  const completed=await db.prepare("SELECT id,revision,issued_at FROM invoice_drafts WHERE id=? AND revision=? AND status='issued' AND "+invoiceWriteAccess).bind(row.id,rev+1,...access).first();
  if(completed)return invoiceReceipt(completed);
  fail(409,'This invoice, registration or customer access changed. Reload before issuing.');
 }
 return invoiceReceipt({id:row.id,revision:rev+1,issued_at:stamp});
}

export async function invoiceApi(req,env){
 const m=req.method,who=privateAuth(req,env,m!=='GET'),p=new URL(req.url).pathname,db=env.DB;
 const invoiceOnlyAdmin=!!invoiceAdmin(req,env),allCustomers=allShopCustomers(req,env)||invoiceOnlyAdmin;
 const canConfigure=who.id===env.APG_OWNER_ID||invoiceOnlyAdmin;
 if(!customerStaff(req,env)&&!invoiceOnlyAdmin)fail(403,'Invoice access is not enabled for this account. Shop-posting access alone is not enough.');
 if(p==='/api/staff/invoices/labor-rate'||p==='/api/staff/invoices/registration')return invoiceSettings(req,env,who,canConfigure,p.endsWith('/registration'));
 if(p==='/api/staff/invoice-customers'){
  if(m!=='GET')fail(405,'Unsupported operation.');
  const rows=allCustomers?(await db.prepare('SELECT customers.id,customers.display_name,garage_profiles.user_id AS profile_user_id FROM customers LEFT JOIN garage_profiles ON garage_profiles.customer_id=customers.id ORDER BY customers.display_name').all()).results:(await db.prepare('SELECT customers.id,customers.display_name,garage_profiles.user_id AS profile_user_id FROM customers LEFT JOIN garage_profiles ON garage_profiles.customer_id=customers.id JOIN staff_customer_access ON staff_customer_access.customer_id=customers.id WHERE staff_customer_access.user_id=? ORDER BY customers.display_name').bind(who.id).all()).results;
  return json({customers:rows.map(row=>({id:row.id,display_name:customerLookupLabel(row,env)}))});
 }
 const customerVehicles=p.match(/^\/api\/staff\/invoice-customers\/([a-f0-9-]{36})\/vehicles$/);
 if(customerVehicles){
  if(m!=='GET')fail(405,'Unsupported operation.');
  if(!await mayInvoice(req,env,customerVehicles[1])||!await db.prepare('SELECT id FROM customers WHERE id=?').bind(customerVehicles[1]).first())fail(404,'Customer not found.');
  return json({vehicles:(await db.prepare('SELECT id,label FROM vehicles WHERE customer_id=? ORDER BY created_at').bind(customerVehicles[1]).all()).results});
 }
 const one=p.match(/^\/api\/staff\/invoices\/([a-f0-9-]{36})(\/issue)?$/),collection=p.match(/^\/api\/staff\/vehicles\/([a-f0-9-]{36})\/invoices$/);
 if(!one&&!collection)fail(404,'Not found.');
 const row=one?await db.prepare('SELECT * FROM invoice_drafts WHERE id=?').bind(one[1]).first():null;
 if(one&&!row)fail(404,'Invoice not found.');
 const v=await db.prepare('SELECT vehicles.*,customers.display_name,garage_profiles.user_id AS profile_user_id FROM vehicles JOIN customers ON customers.id=vehicles.customer_id LEFT JOIN garage_profiles ON garage_profiles.customer_id=customers.id WHERE vehicles.id=?').bind(row?.vehicle_id||collection[1]).first();
 if(!v||!await mayInvoice(req,env,v.customer_id))fail(404,'Invoice not found.');
 const access=[allCustomers?1:0,who.id,v.customer_id];
 if(one?.[2]){
  if(m!=='POST')fail(405,'Use the issue action on the saved draft.');
  return issueInvoice(req,db,who,row,access);
 }
 if(m==='GET'&&one){
  const calculation=JSON.parse(row.calculation_json);
  return json({id:row.id,customer_id:v.customer_id,vehicle_id:row.vehicle_id,customer_name:row.customer_name,vehicle_label:row.vehicle_label,
   invoice_date:row.invoice_date,notes:row.notes,authorization_reference:row.authorization_reference,service_record_id:row.service_record_id,service_label:row.service_label,
   revision:row.revision,created_at:row.created_at,updated_at:row.updated_at,issued_at:row.issued_at,status:row.status,calculation,
   issuer:row.status==='issued'?calculation.issuer:await getInvoiceIssuer(db)});
 }
 const mayReadService=await mayManage(req,env,v.customer_id);
 if(m==='GET'){
  const offsetText=new URL(req.url).searchParams.get('offset')??'0',offset=Number(offsetText);
  if(!/^\d{1,12}$/.test(offsetText)||!Number.isSafeInteger(offset))fail(400,'Invalid invoice list offset.');
  const rows=(await db.prepare('SELECT id,invoice_date,revision,updated_at,status,issued_at,service_record_id FROM invoice_drafts WHERE vehicle_id=? ORDER BY updated_at DESC,id LIMIT 201 OFFSET ?').bind(v.id,offset).all()).results;
  const services=mayReadService&&offset===0?(await db.prepare('SELECT id,service_date,title FROM service_records WHERE vehicle_id=? ORDER BY service_date DESC,updated_at DESC LIMIT 200').bind(v.id).all()).results:[];
  return json({customer_id:v.customer_id,invoices:rows.slice(0,200),next_offset:rows.length>200?offset+200:null,services,can_attach_service:mayReadService});
 }
 if((one&&m!=='PATCH')||(collection&&m!=='POST'))fail(405,'Unsupported operation.');
 if(row&&row.status!=='draft')fail(409,'Issued invoices are locked. Create a new draft for additional work.');
 const d=await body(req,128000);
 if(!d||typeof d!=='object'||Array.isArray(d))fail(400,'Invoice must be an object.');
 if(typeof d.invoice_date!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(d.invoice_date)||Number.isNaN(Date.parse(d.invoice_date))||new Date(d.invoice_date).toISOString().slice(0,10)!==d.invoice_date)fail(400,'Enter a valid invoice date.');
 let calculation;try{calculation=calculateInvoice(d)}catch(e){fail(400,e.message);}
 const notes=text(d.notes===undefined?'':d.notes,3000);
 const reference=text(d.authorization_reference===undefined?row?.authorization_reference||'':d.authorization_reference,3000);
 const service=await invoiceServiceLink(db,d,row,v.id,mayReadService),stamp=now();
 if(one){
  const rev=invoiceRevision(d.revision,1);
  const result=await db.prepare("UPDATE invoice_drafts SET invoice_date=?,notes=?,authorization_reference=?,service_record_id=?,service_label=?,calculation_json=?,revision=revision+1,updated_at=?,updated_by=? WHERE id=? AND revision=? AND status='draft' AND "+invoiceWriteAccess)
   .bind(d.invoice_date,notes,reference,service.id,service.label,JSON.stringify(calculation),stamp,who.id,row.id,rev,...access).run();
  if(result.meta.changes!==1)fail(409,'This draft changed or your access changed. Reload before saving.');
  return json({id:row.id,revision:rev+1,status:'draft'});
 }
 const id=uuid(),name=customerLookupLabel(v,env);
 const result=await db.prepare('INSERT INTO invoice_drafts(id,vehicle_id,customer_name,vehicle_label,invoice_date,notes,authorization_reference,service_record_id,service_label,calculation_json,revision,created_at,updated_at,updated_by) SELECT ?,?,?,?,?,?,?,?,?,?,1,?,?,? WHERE '+invoiceWriteAccess)
  .bind(id,v.id,name,v.label,d.invoice_date,notes,reference,service.id,service.label,JSON.stringify(calculation),stamp,stamp,who.id,...access).run();
 if(result.meta.changes!==1)fail(409,'Customer access changed. Reload before saving.');
 return json({id,revision:1,status:'draft'},201);
}
