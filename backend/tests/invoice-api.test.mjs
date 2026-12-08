import {test} from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {createHash} from 'node:crypto';
import fs from 'node:fs';
import {api} from '../src/api.mjs';
import {verifiedRequests} from '../src/auth-api.mjs';

// All fixtures are synthetic and all SQL stays in an isolated in-memory database.
const migrations=new URL('../../drizzle/',import.meta.url);
const cid='11111111-1111-4111-8111-111111111111';
const vid='22222222-2222-4222-8222-222222222222';
const otherCid='33333333-3333-4333-8333-333333333333';
const otherVid='44444444-4444-4444-8444-444444444444';
const collection=`/api/staff/vehicles/${vid}/invoices`;
const detail=id=>`/api/staff/invoices/${id}`;
const valid=()=>({invoice_date:'2026-11-16',currency:'USD',tax_rate:'10',notes:'Private draft notes',items:[{kind:'parts',description:'Private part',quantity:'2',unit_price:'10.00',taxable:true},{kind:'labor',description:'Private labor',quantity:'0.5',unit_price:'2.00',taxable:false}]});
function fixture(t){
 const sql=new DatabaseSync(':memory:');t.after(()=>sql.close());sql.exec('PRAGMA foreign_keys=ON');
 for(const file of fs.readdirSync(migrations).filter(x=>x.endsWith('.sql')).sort())sql.exec(fs.readFileSync(new URL(file,migrations),'utf8'));
 for(const [c,v,name] of [[cid,vid,'Private Customer'],[otherCid,otherVid,'Unrelated Person']]){
  sql.prepare('INSERT INTO customers(id,display_name,created_at) VALUES(?,?,?)').run(c,name,'2026-01-01');
  sql.prepare('INSERT INTO vehicles(id,customer_id,label,created_at) VALUES(?,?,?,?)').run(v,c,'Private vehicle','2026-01-01');
 }
 sql.prepare('INSERT INTO customer_memberships(user_id,customer_id) VALUES(?,?)').run('customer',cid);
 sql.prepare('INSERT INTO staff_customer_access(user_id,customer_id) VALUES(?,?)').run('staff',cid);
 let beforeWrite;
 function statement(q,params=[]){return {bind(...p){return statement(q,p)},async first(){return sql.prepare(q).get(...params)||null},async all(){return {results:sql.prepare(q).all(...params)}},async run(){if(beforeWrite&&/^(INSERT INTO|UPDATE) invoice_drafts/.test(q)){const hook=beforeWrite;beforeWrite=undefined;hook();}return {meta:sql.prepare(q).run(...params)}}};}
 const env={DB:{prepare:statement},BUCKET:{},APG_OWNER_ID:'owner',APG_EDITOR_IDS:'["editor"]',APG_CUSTOMER_STAFF_IDS:'["staff","unassigned"]'};
 const send=(path=collection,method='GET',body,user='staff',headers={},overrides={})=>api(new Request('https://apg.test'+path,{method,headers:{origin:'https://apg.test',...(user?{'oai-authenticated-user-id':user,'oai-authenticated-user-email':user+'@example.test'}:{}),'content-type':'application/json',...headers},body:method==='GET'?undefined:JSON.stringify(body)}),{...env,...overrides});
 const create=async()=>{const r=await send(collection,'POST',valid());assert.equal(r.status,201);return (await r.json()).id};
 return {sql,env,send,create,count:()=>sql.prepare('SELECT count(*) n FROM invoice_drafts').get().n,revoke:()=>sql.prepare("DELETE FROM staff_customer_access WHERE user_id='staff'").run(),onWrite:hook=>{beforeWrite=hook}};
}

test('invoice endpoints deny anonymous, customers, posting editors, strangers and unassigned staff',async t=>{
 const f=fixture(t),id=await f.create();
 for(const [u,status] of [[null,401],['customer',403],['editor',403],['stranger',403],['unassigned',404]]){
  for(const [path,method,body] of [[collection,'GET'],[collection,'POST',valid()],[detail(id),'GET'],[detail(id),'PATCH',{...valid(),revision:1}]])assert.equal((await f.send(path,method,body,u)).status,status,`${u} ${method} ${path}`);
 }
 assert.equal(f.count(),1);
});
test('missing storage, owner configuration and malformed staff configuration fail closed',async t=>{
 const f=fixture(t);
 assert.equal((await f.send(collection,'GET',undefined,'owner',{}, {DB:null})).status,503);
 assert.equal((await f.send(collection,'GET',undefined,'owner',{}, {APG_OWNER_ID:undefined})).status,403);
 for(const setting of ['invalid','{}','[1]'])assert.equal((await f.send(collection,'POST',valid(),'staff',{}, {APG_CUSTOMER_STAFF_IDS:setting})).status,403);
 assert.equal(f.count(),0);
});
test('create stores trusted snapshots and server totals, ignoring forged ownership and amounts',async t=>{
 const f=fixture(t),r=await f.send(collection,'POST',{...valid(),vehicle_id:otherVid,customer_name:'Forged',vehicle_label:'Forged',updated_by:'owner',subtotal_cents:1,total_cents:1});
 assert.equal(r.status,201);const {id,revision}=await r.json();assert.equal(revision,1);
 const row=f.sql.prepare('SELECT * FROM invoice_drafts WHERE id=?').get(id);
 assert.equal(row.vehicle_id,vid);assert.equal(row.customer_name,'Private C.');assert.equal(row.vehicle_label,'Private vehicle');assert.equal(row.updated_by,'staff');
 const calc=JSON.parse(row.calculation_json);assert.equal(calc.subtotal_cents,2100);assert.equal(calc.tax_cents,200);assert.equal(calc.total_cents,2300);assert.equal(calc.status,'draft');
 assert.equal((await f.send(`/api/staff/vehicles/${otherVid}/invoices`,'POST',valid())).status,404);
});
test('saved drafts reopen, list and update with optimistic revisions, never expose actor IDs',async t=>{
 const f=fixture(t),id=await f.create();
 const r=await f.send(detail(id)),d=await r.json();assert.equal(r.status,200);assert.equal(r.headers.get('cache-control'),'no-store');
 assert.equal(d.notes,valid().notes);assert.equal(d.status,'draft');assert.equal(d.calculation.total_cents,2300);assert.equal('updated_by' in d,false);
 const list=await (await f.send(collection)).json();assert.equal(list.invoices[0].id,id);assert.equal('notes' in list.invoices[0],false);
 assert.equal((await f.send(detail(id),'PATCH',{...valid(),notes:'Changed',revision:1})).status,200);
 assert.equal((await f.send(detail(id),'PATCH',{...valid(),notes:'Stale',revision:1})).status,409);
 const reopened=await (await f.send(detail(id),'GET',undefined,'owner')).json();assert.equal(reopened.notes,'Changed');assert.equal(reopened.revision,2);assert.equal(f.count(),1);
});
test('invalid or missing currency, notes, dates and revision are rejected without persistence',async t=>{
 const f=fixture(t);
 for(const currency of [undefined,null,'EUR','usd',{},1])assert.equal((await f.send(collection,'POST',{...valid(),currency})).status,400);
 for(const notes of [null,3,{},[],true,'x'.repeat(3001)])assert.equal((await f.send(collection,'POST',{...valid(),notes})).status,400);
 for(const invoice_date of [undefined,null,20261116,'2026-02-30','2025-02-29','2026-13-01','2026-00-10','2026-1-01','2026-11-16T00:00:00Z','not-a-date'])assert.equal((await f.send(collection,'POST',{...valid(),invoice_date})).status,400);
 for(const status of ['issued','paid','sent'])assert.equal((await f.send(collection,'POST',{...valid(),status})).status,400);
 assert.equal(f.count(),0);const id=await f.create();
 for(const revision of [undefined,0,-1,1.5,'1',null])assert.equal((await f.send(detail(id),'PATCH',{...valid(),revision})).status,400);
 assert.equal(f.sql.prepare('SELECT revision FROM invoice_drafts WHERE id=?').get(id).revision,1);
});
test('same-origin and fetch-site checks protect create and update',async t=>{
 const f=fixture(t),id=await f.create();
 for(const h of [{origin:'https://evil.test'},{'sec-fetch-site':'cross-site'}])for(const [p,m,d] of [[collection,'POST',valid()],[detail(id),'PATCH',{...valid(),revision:1}]])assert.equal((await f.send(p,m,d,'staff',h)).status,403);
 assert.equal(f.count(),1);
});
test('assignment revocation immediately denies reads and writes but not owner access',async t=>{
 const f=fixture(t),id=await f.create();f.revoke();
 for(const [p,m,d] of [[collection,'GET'],[detail(id),'GET'],[collection,'POST',valid()],[detail(id),'PATCH',{...valid(),revision:1}]])assert.equal((await f.send(p,m,d)).status,404);
 assert.equal((await f.send(detail(id),'GET',undefined,'owner')).status,200);
});
test('assignment revoked between authorization and INSERT cannot create a draft',async t=>{
 const f=fixture(t);f.onWrite(f.revoke);assert.equal((await f.send(collection,'POST',valid())).status,409);assert.equal(f.count(),0);
});
test('assignment revoked between authorization and UPDATE cannot change a draft',async t=>{
 const f=fixture(t),id=await f.create();f.onWrite(f.revoke);
 assert.equal((await f.send(detail(id),'PATCH',{...valid(),revision:1,notes:'Unauthorized edit'})).status,409);
 const row=f.sql.prepare('SELECT * FROM invoice_drafts WHERE id=?').get(id);assert.equal(row.revision,1);assert.equal(row.notes,valid().notes);
});
test('public bulletin and customer garage never include private invoice drafts',async t=>{
 const f=fixture(t),id=await f.create();
 for(const [p,u] of [['/api/jobs',null],['/api/status',null],['/api/garage','customer'],[`/api/garage/vehicles/${vid}`,'customer']]){
  const r=await f.send(p,'GET',undefined,u);assert.equal(r.status,200);const text=await r.text();assert.ok(!text.includes(id));assert.doesNotMatch(text,/Private draft notes|Private part|Private labor|invoice_drafts|calculation_json/);
 }
 for(const path of ['/api/invoices',`/api/invoices/${id}`])assert.equal((await f.send(path,'GET',undefined,null)).status,404);
});
test('invoices can only be issued through the explicit confirmation action; delivery, payment and deletion are unavailable',async t=>{
 const f=fixture(t),id=await f.create();
 for(const method of ['POST','PUT','DELETE'])assert.equal((await f.send(detail(id),method,valid())).status,405);
 assert.equal((await f.send(detail(id)+'/issue','POST',valid())).status,400);
 for(const action of ['send','pay'])assert.equal((await f.send(`${detail(id)}/${action}`,'POST',valid())).status,404);
 assert.equal(f.count(),1);
});
test('pre-invoice migrations retain their v16 byte hashes',()=>{
 const expected={'0000_ordinary_sue_storm.sql':'49475e003f9bdd64c8872cb017d82cfc07df3b1ab9b751c4bdf5af48c3e6f05b','0001_garage_account_setup.sql':'09fc6893f5fb25c0933718325bdbdf38801b541a1273106706c74c747b31767c','0002_optional_vehicle_details.sql':'4c3f81d132724a1ec0b7243864fa3590e5ea0170a5ff418fccd9b5526722a782'};
 for(const [file,hash] of Object.entries(expected))assert.equal(createHash('sha256').update(fs.readFileSync(new URL(file,migrations))).digest('hex'),hash,file);
});

test('invoice-only administrator can pick customers and save, reopen and revise drafts across APG',async t=>{
 const f=fixture(t),grant={APG_INVOICE_ADMIN_IDS:'["invoice-admin"]'},send=(p,m='GET',d)=>f.send(p,m,d,'invoice-admin',{},grant);
 const customers=await send('/api/staff/invoice-customers');assert.equal(customers.status,200);const list=(await customers.json()).customers;assert.equal(list.length,2);assert.deepEqual(Object.keys(list[0]).sort(),['display_name','id']);assert.ok(list.every(c=>!c.display_name.includes('@')));
 for(const [c,v] of [[cid,vid],[otherCid,otherVid]]){const vr=await send('/api/staff/invoice-customers/'+c+'/vehicles');assert.equal(vr.status,200);const cars=(await vr.json()).vehicles;assert.deepEqual(cars,[{id:v,label:'Private vehicle'}]);const result=await send('/api/staff/vehicles/'+v+'/invoices','POST',valid());assert.equal(result.status,201);const id=(await result.json()).id;assert.equal((await send(detail(id))).status,200);assert.equal((await send(detail(id),'PATCH',{...valid(),revision:1})).status,200);assert.equal((await(await send(detail(id))).json()).revision,2);assert.equal(f.sql.prepare('SELECT updated_by FROM invoice_drafts WHERE id=?').get(id).updated_by,'invoice-admin');}
});
test('invoice grant never confers service-record, account-linking, publishing or inquiry permissions',async t=>{
 const f=fixture(t),grant={APG_INVOICE_ADMIN_IDS:'["invoice-admin"]'};
 for(const path of ['/api/staff/customers','/api/staff/customers/'+cid+'/vehicles','/api/staff/vehicles/'+vid+'/records','/api/owner/setup-requests','/api/admin/jobs','/api/admin/inquiries'])assert.equal((await f.send(path,'GET',undefined,'invoice-admin',{},grant)).status,403,path);
 const me=await(await f.send('/api/me','GET',undefined,'invoice-admin',{},grant)).json();assert.equal(me.owner,false);assert.equal(me.editor,false);assert.equal(me.inquiryAdmin,false);
});
test('invoice picker keeps existing assigned staff scoped and rejects ordinary editors and customers',async t=>{
 const f=fixture(t);const r=await f.send('/api/staff/invoice-customers');assert.equal(r.status,200);assert.deepEqual((await r.json()).customers.map(x=>x.id),[cid]);assert.equal((await f.send('/api/staff/invoice-customers/'+otherCid+'/vehicles')).status,404);
 for(const [user,status] of [[null,401],['editor',403],['customer',403],['stranger',403]])for(const path of ['/api/staff/invoice-customers','/api/staff/invoice-customers/'+cid+'/vehicles'])assert.equal((await f.send(path,'GET',undefined,user)).status,status);
 assert.deepEqual((await(await f.send('/api/staff/invoice-customers','GET',undefined,'unassigned')).json()).customers,[]);
});
test('invoice-only allowlist uses exact trusted identity and malformed values fail closed',async t=>{
 const f=fixture(t);for(const setting of [undefined,'[]','invalid','{}','[1]','[""]','null'])assert.equal((await f.send(collection,'POST',valid(),'invoice-admin',{}, {APG_INVOICE_ADMIN_IDS:setting})).status,403);
 assert.equal((await f.send(collection,'POST',valid(),'stranger',{'oai-authenticated-user-email':'invoice-admin@example.test','oai-authenticated-user-full-name':'invoice-admin'},{APG_INVOICE_ADMIN_IDS:'["invoice-admin"]'})).status,403);assert.equal(f.count(),0);
});
test('invoice admin revocation denies existing drafts and does not change ordinary staff assignments',async t=>{
 const f=fixture(t),grant={APG_INVOICE_ADMIN_IDS:'["invoice-admin"]'},created=await f.send(collection,'POST',valid(),'invoice-admin',{},grant);const id=(await created.json()).id;assert.ok(id);
 for(const [p,m,d] of [[collection,'GET'],[detail(id),'GET'],[detail(id),'PATCH',{...valid(),revision:1}],['/api/staff/invoice-customers','GET']])assert.equal((await f.send(p,m,d,'invoice-admin',{}, {APG_INVOICE_ADMIN_IDS:'[]'})).status,403);
 assert.equal((await f.send(detail(id))).status,200);assert.equal((await f.send(detail(id),'GET',undefined,'owner')).status,200);
});
test('invoice-only administrator remains subject to same-origin, method and revision checks',async t=>{
 const f=fixture(t),grant={APG_INVOICE_ADMIN_IDS:'["invoice-admin"]'};assert.equal((await f.send(collection,'POST',valid(),'invoice-admin',{origin:'https://evil.test'},grant)).status,403);assert.equal((await f.send('/api/staff/invoice-customers','POST',{},'invoice-admin',{},grant)).status,405);
 const r=await f.send(collection,'POST',valid(),'invoice-admin',{},grant),id=(await r.json()).id;assert.equal((await f.send(detail(id),'PATCH',{...valid(),revision:2},'invoice-admin',{},grant)).status,409);assert.equal((await f.send(detail(id),'DELETE',{},'invoice-admin',{},grant)).status,405);
});

const rateUrl='/api/staff/invoices/labor-rate',registrationUrl='/api/staff/invoices/registration';
const shopRegistration=(over={})=>({registered_name:'Test Garage',address:'100 Example Blvd\nExample, CA 90000',ard_number:'ARD 12345',revision:0,confirmed:true,...over});
const readyInvoice=()=>{const d=valid();d.items[0].part_condition='used';d.items[0].crash_part_origin='OEM';d.authorization_reference='Authorized supplementary work on the dated work order.';return d;};
async function setupIssuer(f){assert.equal((await f.send(registrationUrl,'PUT',shopRegistration(),'owner')).status,200);}
async function createReady(f){const r=await f.send(collection,'POST',readyInvoice());assert.equal(r.status,201);return (await r.json()).id;}
const issueData=(over={})=>({confirmed:true,revision:1,issuer_revision:1,...over});

test('the local hourly rate is a proposal until explicitly adopted and never changes previously priced lines',async t=>{
 const f=fixture(t),id=await f.create(),original=f.sql.prepare('SELECT calculation_json FROM invoice_drafts WHERE id=?').get(id).calculation_json;
 const proposal=await(await f.send(rateUrl)).json();
 assert.equal(proposal.labor_rate_cents,null);assert.ok(proposal.proposed_rate_cents>0);assert.equal(proposal.revision,0);assert.equal(proposal.can_edit,false);
 const edit=(over={})=>({labor_rate:'150',revision:0,confirmed:true,...over});
 assert.equal((await f.send(rateUrl,'PUT',edit())).status,403);
 assert.equal((await f.send(rateUrl,'PUT',edit({confirmed:false}),'owner')).status,400);
 assert.equal((await f.send(rateUrl,'PUT',edit(),'owner',{origin:'https://other.test'})).status,403);
 for(const invalid of ['-1','1.001','1e2','10000001','',140])assert.equal((await f.send(rateUrl,'PUT',edit({labor_rate:invalid}),'owner')).status,400);
 assert.equal((await f.send(rateUrl,'PUT',edit(),'owner')).status,200);
 assert.equal((await f.send(rateUrl,'PUT',edit(),'owner')).status,409);
 assert.equal((await f.send(rateUrl,'PUT',edit({labor_rate:'179.95',revision:1}),'owner')).status,200);
 const adopted=await(await f.send(rateUrl)).json();assert.equal(adopted.labor_rate_cents,17995);assert.equal(adopted.revision,2);assert.equal(adopted.can_edit,false);
 assert.equal(f.sql.prepare('SELECT calculation_json FROM invoice_drafts WHERE id=?').get(id).calculation_json,original);
 assert.equal((await(await f.send(detail(id))).json()).calculation.items[1].unit_price,'2.00');
});
test('the registered issuer is permission checked, requires real input and uses revision checks',async t=>{
 const f=fixture(t),initial=await(await f.send(registrationUrl)).json();assert.equal(initial.issuer,null);
 assert.equal((await f.send(registrationUrl,'PUT',shopRegistration(),'customer')).status,403);
 assert.equal((await f.send(registrationUrl,'PUT',shopRegistration(),'staff')).status,403);
 assert.equal((await f.send(registrationUrl,'PUT',shopRegistration(),'owner',{'sec-fetch-site':'cross-site'})).status,403);
 for(const over of [{registered_name:''},{address:''},{ard_number:''},{ard_number:'pending'},{confirmed:false},{revision:-1}])assert.equal((await f.send(registrationUrl,'PUT',shopRegistration(over),'owner')).status,400);
 await setupIssuer(f);assert.equal((await f.send(registrationUrl,'PUT',shopRegistration(),'owner')).status,409);
 assert.deepEqual((await(await f.send(registrationUrl)).json()).issuer,{registered_name:'Test Garage',address:shopRegistration().address,ard_number:'ARD 12345',revision:1});
});
test('issue freezes the reviewed figures and issuer; retries return the same copy after a rate or profile edit',async t=>{
 const f=fixture(t),legacy=await f.create(),id=await createReady(f);
 assert.equal((await f.send(detail(id)+'/issue','POST',issueData())).status,409);
 await setupIssuer(f);
 assert.equal((await f.send(detail(legacy)+'/issue','POST',issueData())).status,400);
 assert.equal((await f.send(detail(id)+'/issue','POST',issueData({issuer_revision:0}))).status,409);
 assert.equal((await f.send(detail(id)+'/issue','POST',issueData({revision:3}))).status,409);
 assert.equal((await f.send(detail(id)+'/issue','POST',issueData({confirmed:false}))).status,400);
 assert.equal((await f.send(detail(id)+'/issue','POST',issueData(),'unassigned')).status,404);
 assert.equal((await f.send(detail(id)+'/issue','POST',issueData(),'staff',{origin:'https://wrong.test'})).status,403);
 const issued=await f.send(detail(id)+'/issue','POST',issueData());assert.equal(issued.status,200);
 const receipt=await issued.json();assert.equal(receipt.status,'issued');assert.equal(receipt.revision,2);assert.ok(Date.parse(receipt.issued_at));
 const copy=await(await f.send(detail(id))).json();
 assert.equal(copy.status,'issued');assert.equal(copy.calculation.status,'issued');assert.equal(copy.calculation.total_cents,2300);assert.equal(copy.calculation.labor_cents,100);assert.equal(copy.calculation.parts_cents,2000);
 assert.equal(copy.calculation.items[0].part_condition,'used');assert.equal(copy.calculation.items[0].crash_part_origin,'OEM');assert.equal(copy.authorization_reference,readyInvoice().authorization_reference);assert.equal(copy.issuer.registered_name,'Test Garage');
 assert.ok(!('issued_by' in copy));assert.equal(copy.customer_id,cid);assert.equal(copy.vehicle_id,vid);
 assert.equal((await f.send(detail(id),'PATCH',{...readyInvoice(),revision:2})).status,409);
 assert.equal((await f.send(rateUrl,'PUT',{labor_rate:'210.50',revision:0,confirmed:true},'owner')).status,200);
 assert.equal((await f.send(registrationUrl,'PUT',shopRegistration({registered_name:'Changed Garage',revision:1}),'owner')).status,200);
 assert.deepEqual(await(await f.send(detail(id))).json(),copy);
 assert.deepEqual(await(await f.send(detail(id)+'/issue','POST',issueData())).json(),receipt);
 assert.equal((await(await f.send(detail(legacy))).json()).issuer.registered_name,'Changed Garage');
 assert.equal((await(await f.send(collection)).json()).invoices.find(i=>i.id===id).status,'issued');
 assert.ok(!(await(await f.send('/api/garage/vehicles/'+vid,'GET',undefined,'customer')).text()).includes(id));
});
test('concurrent edits, revoked assignments and changed registered issuer cannot finalize a stale copy',async t=>{
 const f=fixture(t),id=await createReady(f);await setupIssuer(f);
 f.onWrite(()=>f.sql.exec("UPDATE shop_registration SET revision=2,registered_name='New legal name'"));
 assert.equal((await f.send(detail(id)+'/issue','POST',issueData())).status,409);
 f.onWrite(()=>f.sql.prepare('UPDATE invoice_drafts SET revision=revision+1 WHERE id=?').run(id));
 assert.equal((await f.send(detail(id)+'/issue','POST',issueData({issuer_revision:2}))).status,409);
 f.onWrite(f.revoke);
 assert.equal((await f.send(detail(id)+'/issue','POST',issueData({revision:2,issuer_revision:2}))).status,409);
 const row=f.sql.prepare('SELECT status,issued_at,revision FROM invoice_drafts WHERE id=?').get(id);assert.equal(row.status,'draft');assert.equal(row.issued_at,null);assert.equal(row.revision,2);
});
test('service selection is scoped to this vehicle and preserves the visit label without exposing unrelated history',async t=>{
 const f=fixture(t),sid='55555555-5555-4555-8555-555555555555',otherSid='66666666-6666-4666-8666-666666666666';
 const insert=f.sql.prepare("INSERT INTO service_records(id,vehicle_id,title,customer_summary,status,service_date,updated_at,updated_by) VALUES(?,?,?,'Private summary','completed','2026-11-01','2026-11-01','owner')");
 insert.run(sid,vid,'Brake job');insert.run(otherSid,otherVid,'Unrelated service');
 const list=await(await f.send(collection)).json();assert.equal(list.customer_id,cid);assert.ok(list.can_attach_service);assert.deepEqual(list.services,[{id:sid,title:'Brake job',service_date:'2026-11-01'}]);
 const grant={APG_INVOICE_ADMIN_IDS:'["billing"]'};
 const scoped=await(await f.send(collection,'GET',undefined,'billing',{},grant)).json();assert.equal(scoped.can_attach_service,false);assert.deepEqual(scoped.services,[]);
 assert.equal((await f.send(collection,'POST',{...readyInvoice(),service_record_id:otherSid})).status,400);
 assert.equal((await f.send(collection,'POST',{...readyInvoice(),service_record_id:sid},'billing',{},grant)).status,403);
 const created=await f.send(collection,'POST',{...readyInvoice(),service_record_id:sid});assert.equal(created.status,201);
 const {id}=await created.json();assert.equal((await f.send(detail(id),'PATCH',{...readyInvoice(),service_record_id:null,revision:1},'billing',{},grant)).status,403);
 assert.equal((await f.send(detail(id),'PATCH',{...readyInvoice(),revision:1},'billing',{},grant)).status,200);
 f.sql.prepare('UPDATE service_records SET title=? WHERE id=?').run('Later service edit',sid);
 await setupIssuer(f);assert.equal((await f.send(detail(id)+'/issue','POST',issueData({revision:2}))).status,200);
 const copy=await(await f.send(detail(id))).json();assert.equal(copy.service_record_id,sid);assert.equal(copy.service_label,'2026-11-01 · Brake job');
});
test('0011 upgrades pre-existing draft rows and service snapshots without rewriting historical amounts',t=>{
 const sql=new DatabaseSync(':memory:');t.after(()=>sql.close());
 const files=fs.readdirSync(migrations).filter(f=>f.endsWith('.sql')).sort(),firstNew=files.findIndex(f=>f.startsWith('0011_'));
 for(const file of files.slice(0,firstNew))sql.exec(fs.readFileSync(new URL(file,migrations),'utf8'));
 const i='77777777-7777-4777-8777-777777777777',s='88888888-8888-4888-8888-888888888888',json='{"currency":"USD","status":"draft","total_cents":1638}',snapshot='{"totalCents":1638,"revision":3}';
 sql.prepare("INSERT INTO customers(id,display_name,created_at) VALUES(?, 'Saved', 'old')").run(cid);
 sql.prepare("INSERT INTO vehicles(id,customer_id,label,created_at) VALUES(?,?, 'Vehicle', 'old')").run(vid,cid);
 sql.prepare("INSERT INTO invoice_drafts(id,vehicle_id,customer_name,vehicle_label,invoice_date,calculation_json,revision,created_at,updated_at,updated_by) VALUES(?,?,'Saved','Vehicle','2025-03-04',?,3,'old','old','staff')").run(i,vid,json);
 sql.prepare("INSERT INTO service_records(id,vehicle_id,title,customer_summary,status,service_date,updated_at,updated_by,invoice_snapshot) VALUES(?,?,'Repair','Inspection','completed','2025-03-04','old','staff',?)").run(s,vid,snapshot);
 for(const file of files.slice(firstNew))sql.exec(fs.readFileSync(new URL(file,migrations),'utf8'));
 const row=sql.prepare('SELECT * FROM invoice_drafts WHERE id=?').get(i);assert.equal(row.revision,3);assert.equal(row.status,'draft');assert.equal(row.issued_at,null);assert.equal(row.calculation_json,json);
 assert.equal(sql.prepare('SELECT invoice_snapshot FROM service_records WHERE id=?').get(s).invoice_snapshot,snapshot);
});
test('older drafts and issued invoices remain reachable after the first 200 saved documents',async t=>{
 const f=fixture(t),insert=f.sql.prepare("INSERT INTO invoice_drafts(id,vehicle_id,customer_name,vehicle_label,invoice_date,calculation_json,created_at,updated_at,updated_by) VALUES(?,?,'Test','Test','2025-01-01','{}','2025-01-01','2025-01-01','staff')");
 for(let n=0;n<205;n++)insert.run('00000000-0000-4000-8000-'+String(n).padStart(12,'0'),vid);
 const first=await(await f.send(collection)).json(),last=await(await f.send(collection+'?offset='+first.next_offset)).json();
 assert.equal(first.invoices.length,200);assert.equal(first.next_offset,200);assert.equal(last.invoices.length,5);assert.equal(last.next_offset,null);
 assert.equal(new Set([...first.invoices,...last.invoices].map(i=>i.id)).size,205);assert.equal((await f.send(collection+'?offset=-1')).status,400);
});
test('owner-designated service employees can issue and file across shop customers while billing setup stays restricted',async t=>{
 const f=fixture(t);await setupIssuer(f);
 function employee(path,method='GET',payload,shopWork=true){
  const req=new Request('https://apg.test'+path,{method,headers:{origin:'https://apg.test','content-type':'application/json'},body:method==='GET'?undefined:JSON.stringify(payload)});
  verifiedRequests.set(req,{id:'service-employee',accountId:'local-staff',email:'local@example.test',desk:true,shopWork});
  return api(req,f.env);
 }
 const directory='/api/staff/invoice-customers',otherInvoices='/api/staff/vehicles/'+otherVid+'/invoices',filing='/api/staff/paperwork/';
 for(const path of [directory,otherInvoices,filing+'customers',filing+'vehicles/'+otherVid])assert.equal((await employee(path,'GET',undefined,false)).status,403,path);
 for(const path of [directory,filing+'customers']){
  const r=await employee(path);assert.equal(r.status,200,path);assert.deepEqual((await r.json()).customers.map(c=>c.id).sort(),[cid,otherCid].sort());
 }
 assert.equal((await employee(directory+'/'+otherCid+'/vehicles')).status,200);
 assert.equal((await employee(filing+'customers/'+otherCid+'/vehicles')).status,200);
 assert.equal((await(await employee(otherInvoices)).json()).can_attach_service,true);
 for(const path of [registrationUrl,rateUrl]){
  assert.equal((await(await employee(path)).json()).can_edit,false);
  assert.equal((await employee(path,'PUT',path===registrationUrl?shopRegistration({revision:1}):{labor_rate:'25',revision:0,confirmed:true})).status,403);
 }
 const created=await employee(otherInvoices,'POST',readyInvoice());assert.equal(created.status,201);const id=(await created.json()).id;
 assert.equal((await employee(detail(id),'PATCH',{...readyInvoice(),revision:1})).status,200);
 assert.equal((await employee(detail(id)+'/issue','POST',issueData({revision:2}))).status,200);
 const tx=crypto.randomUUID(),estimate=await employee(filing+'vehicles/'+otherVid+'/estimates','POST',{request_id:tx,scope:'Inspection',lines:[{kind:'labor',description:'Inspect car',amount:'15.00'}]});assert.equal(estimate.status,201);
 const attachment=await employee(filing+'transactions/'+tx+'/documents','POST',{request_id:crypto.randomUUID(),revision:1,kind:'invoice',invoice_id:id});assert.equal(attachment.status,201);
 assert.ok((await(await employee(filing+'customers/'+otherCid)).json()).events.some(e=>e.invoice_id===id));
 for(const path of [detail(id),filing+'transactions/'+tx])assert.equal((await employee(path,'GET',undefined,false)).status,403,path);
});
