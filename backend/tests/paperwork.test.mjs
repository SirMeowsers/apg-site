import {test} from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import fs from 'node:fs';
import {api} from '../src/api.mjs';

const cid='01111111-1111-4111-8111-111111111111';
const vid='02222222-2222-4222-8222-222222222222';
const other='03333333-3333-4333-8333-333333333333';
const otherCar='04444444-4444-4444-8444-444444444444';
const visit='05555555-5555-4555-8555-555555555555';
const invoice='06666666-6666-4666-8666-666666666666';
const draft='07777777-7777-4777-8777-777777777777';
const estimates='vehicles/'+vid+'/estimates';
const file=id=>'transactions/'+id,events=id=>file(id)+'/documents';
const sample=()=>({request_id:crypto.randomUUID(),scope:'Replace the front pads',lines:[{kind:'parts',description:'Front brake pads',condition:'new',amount:'54.10'},{kind:'labor',description:'Remove wheels and replace front pads',amount:'120'}],service_record_id:visit});
const when='2025-10-02T11:00:00.000Z';
const oral=id=>({target_id:id,person:'Customer Name',method:'oral',decision:'authorized',contact:'555-010-1020',occurred_at:when,statement:'Approved the listed front brake work and amount.'});
const pdf=Buffer.from('%PDF-1.7\n1 0 obj <<>> endobj\n%%EOF\n');
const original=()=>({type:'application/pdf',name:'Signed estimate.pdf',data:pdf.toString('base64')});
function setup(t){
 const sql=new DatabaseSync(':memory:'); t.after(()=>sql.close());sql.exec('PRAGMA foreign_keys=ON');
 const migrations=new URL('../../drizzle/',import.meta.url);
 for(const f of fs.readdirSync(migrations).filter(f=>f.endsWith('.sql')).sort())sql.exec(fs.readFileSync(new URL(f,migrations),'utf8'));
 for(const [c,v,name] of [[cid,vid,'Regular Customer'],[other,otherCar,'Other Client']]){
   sql.prepare('INSERT INTO customers(id,display_name,created_at) VALUES(?,?,?)').run(c,name,when);
   sql.prepare('INSERT INTO vehicles(id,customer_id,label,created_at) VALUES(?,?,?,?)').run(v,c,'Private car',when);
 }
 sql.prepare('INSERT INTO staff_customer_access(user_id,customer_id) VALUES(?,?)').run('staff',cid);
 sql.prepare('INSERT INTO customer_memberships(user_id,customer_id) VALUES(?,?)').run('customer',cid);
 sql.prepare('INSERT INTO shop_registration(id,registered_name,address,ard_number,revision,updated_at,updated_by) VALUES(?,?,?,?,?,?,?)').run('shop','Sample Registered Shop','Sample address','TEST-ARD',1,when,'owner');
 sql.prepare('INSERT INTO service_records(id,vehicle_id,title,customer_summary,staff_notes,status,service_date,updated_at,updated_by) VALUES(?,?,?,?,?,?,?,?,?)').run(visit,vid,'Autumn service','Shared summary','SENSITIVE_INTERNAL_NOTE','planned','2025-10-02',when,'owner');
 const insertInvoice=sql.prepare('INSERT INTO invoice_drafts(id,vehicle_id,customer_name,vehicle_label,invoice_date,notes,calculation_json,revision,created_at,updated_at,updated_by,status,issued_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)');
 for(const [id,status] of [[invoice,'issued'],[draft,'draft']])insertInvoice.run(id,vid,'Client','Car','2025-10-02','PRIVATE_BILLING_NOTE',JSON.stringify({total_cents:17770}),1,when,when,'owner',status,status==='issued'?when:null);
 const files=new Map();let beforeInsert;
 function statement(q,params=[]){return{bind(...p){return statement(q,p)},async first(){return sql.prepare(q).get(...params)||null},async all(){return{results:sql.prepare(q).all(...params)}},async run(){if(beforeInsert&&q.startsWith('INSERT INTO repair_documents')){const hook=beforeInsert;beforeInsert=null;hook();}return{meta:sql.prepare(q).run(...params)};}};}
 const env={DB:{prepare:statement},BUCKET:{async put(k,b){files.set(k,new Uint8Array(b));},async get(k){return files.has(k)?{body:files.get(k)}:null;},async delete(k){files.delete(k);}},APG_OWNER_ID:'owner',APG_CUSTOMER_STAFF_IDS:'["staff","unassigned"]',APG_EDITOR_IDS:'["editor"]',APG_INVOICE_ADMIN_IDS:'["billing"]'};
 function send(path,method='GET',data,user='staff',origin='https://apg.test'){
   return api(new Request('https://apg.test/api/staff/paperwork/'+path,{method,headers:{origin,'content-type':'application/json',...(user?{'oai-authenticated-user-id':user,'oai-authenticated-user-email':user+'@test.invalid'}:{})},body:method==='GET'?undefined:JSON.stringify(data)}),env);
 }
 async function good(path,method,payload,expected=201){
   const r=await send(path,method,payload),value=await r.json();assert.equal(r.status,expected,value.error||path);return value;
 }
 async function append(id,revision,kind,fields={}){
   return good(events(id),'POST',{request_id:crypto.randomUUID(),revision,kind,...fields});
 }
 return {send,good,append,sql,files,onInsert(f){beforeInsert=f;}};
}

test('repair files follow assigned customer access, enforce mutation origin and exclude private service and billing notes',async t=>{
 const f=setup(t);const root=await f.good(estimates,'POST',sample());
 for(const [user,status] of [[null,401],['customer',403],['billing',403],['editor',403],['desk',403],['unassigned',404]]){
   for(const path of [file(root.id),'vehicles/'+vid,'customers/'+cid])assert.equal((await f.send(path,'GET',null,user)).status,status);
 }
 assert.equal((await f.send('vehicles/'+otherCar,'GET',null,'staff')).status,404);
 assert.equal((await f.send('vehicles/'+otherCar,'GET',null,'owner')).status,200);
 assert.equal((await f.send(estimates,'POST',sample(),'staff','https://other.test')).status,403);
 const all=await Promise.all(['customers','customers/'+cid,'vehicles/'+vid+'/choices',file(root.id)].map(path=>f.send(path).then(r=>r.text())));
 assert.doesNotMatch(all.join(''),/SENSITIVE_INTERNAL_NOTE|PRIVATE_BILLING_NOTE|Other Client|created_by|evidence_key/);
 assert.deepEqual(JSON.parse(all[2]).invoices.map(i=>i.id),[invoice]);
});

test('estimate freezes the shop and itemized pre-tax amounts, rejects invalid non-new parts, disposal and conflicting replay',async t=>{
 const f=setup(t),initial=sample();const saved=await f.good(estimates,'POST',initial);
 const duplicate=await f.good(estimates,'POST',initial,200);assert.equal(duplicate.id,saved.id);
 const conflict=await f.send(estimates,'POST',{...initial,scope:'Different work'});assert.equal(conflict.status,409);
 for(const lines of [[{kind:'parts',description:'Pad',amount:'10'}],[{kind:'parts',description:'Pad',condition:'new',amount:'-100'}],[{kind:'disposal',description:'Used fluid disposal',amount:'3.50'}]])assert.equal((await f.send(estimates,'POST',{...sample(),lines})).status,400);
 f.sql.prepare("UPDATE shop_registration SET ard_number='REVISED',revision=2").run();
 const history=await f.good(file(saved.id),'GET',undefined,200),doc=history.documents[0];assert.equal(doc.data.total_cents,17410);assert.equal(doc.data.dealer.ard_number,'TEST-ARD');assert.equal(doc.data.service_record.id,visit);
 assert.equal((await f.send(estimates,'POST',{...sample(),service_record_id:crypto.randomUUID()})).status,400);
});

test('records the actual consent before a work order, preserves written originals and includes newly authorized revised totals',async t=>{
 const f=setup(t),estimate=await f.good(estimates,'POST',sample()),id=estimate.id;
 const work={requested_work:'Front brake work',odometer:88130,unit:'mi'};
 assert.equal((await f.send(events(id),'POST',{request_id:crypto.randomUUID(),kind:'work_order',revision:1,...work})).status,409);
 const signed={...oral(id),method:'written',statement:''};
 assert.equal((await f.send(events(id),'POST',{request_id:crypto.randomUUID(),revision:1,kind:'authorization',...signed})).status,400);
 const decision=await f.append(id,1,'authorization',{...signed,evidence:original()});
 const response=await f.send('evidence/'+decision.id);
 assert.equal(response.headers.get('content-type'),'application/pdf');assert.match(response.headers.get('content-disposition'),/attachment/);assert.deepEqual(Buffer.from(await response.arrayBuffer()),pdf);
 assert.equal((await f.send('evidence/'+decision.id,'GET',null,'unassigned')).status,404);assert.equal((await f.send('evidence/'+decision.id,'GET',null,'customer')).status,403);
 await f.append(id,2,'work_order',work);
 const change=await f.append(id,3,'supplement',{scope:'Replace damaged hose',lines:[{kind:'parts',condition:'new',description:'Brake hose',amount:'20.15'},{kind:'labor',description:'Additional fitting',amount:'12.50'}]});
 assert.equal((await f.send(events(id),'POST',{request_id:crypto.randomUUID(),kind:'authorization',revision:4,...oral(id)})).status,409);
 await f.append(id,4,'authorization',{...oral(change.id),method:'electronic',reference:'Text stored in record TX-448',contact:'555-101-2222'});
 const history=await f.good(file(id),'GET',undefined,200);assert.deepEqual(history.documents.map(d=>d.kind),['estimate','authorization','work_order','supplement','authorization']);
 assert.equal(history.documents[3].data.previous_total_cents,17410);assert.equal(history.documents[3].data.total_cents,20675);assert.equal(history.documents[4].data.price_cents,20675);
 assert.match(history.documents[1].data.evidence.sha256,/^[\da-f]{64}$/);
});

test('chronological filing covers linked issued copies, archives and reopening without mutating earlier documents',async t=>{
 const f=setup(t),a=await f.good(estimates,'POST',sample()),b=await f.good(estimates,'POST',sample());
 const fresh=await f.good('customers/'+cid,'GET',undefined,200);assert.ok(fresh.events.some(d=>d.kind==='issued_invoice' && d.id===invoice));
 assert.equal((await f.send(events(a.id),'POST',{request_id:crypto.randomUUID(),revision:1,kind:'invoice',invoice_id:draft})).status,400);
 await f.append(a.id,1,'invoice',{invoice_id:invoice});
 assert.equal((await f.send(events(b.id),'POST',{request_id:crypto.randomUUID(),revision:1,kind:'invoice',invoice_id:invoice})).status,409);
 const archived=await f.append(a.id,2,'archive',{reason:'Originals collected'});
 const active=await f.good('vehicles/'+vid+'?show=open','GET',undefined,200);
 assert.ok(active.events.every(e=>e.transaction_id!==a.id));
 const closed=await f.good('customers/'+cid+'?show=archived','GET',undefined,200);
 assert.deepEqual(closed.events.map(e=>e.kind).sort(),['archive','estimate','invoice']);
 assert.equal(closed.events[0].id,archived.id);
 assert.equal((await f.send(events(a.id),'POST',{request_id:crypto.randomUUID(),revision:3,kind:'evidence',target_id:a.id,description:'Original',reference:'Counter folder'})).status,409);
 await f.append(a.id,3,'reopen');await f.append(a.id,4,'evidence',{target_id:a.id,description:'Original stored',reference:'Counter folder'});
 assert.equal(f.sql.prepare('SELECT status FROM invoice_drafts WHERE id=?').get(invoice).status,'issued');
});

test('stale clients, invalid uploads, and an assignment revoked during save leave an intact file without orphan originals',async t=>{
 const f=setup(t),a=await f.good(estimates,'POST',sample()),id=a.id;
 const e={kind:'evidence',request_id:crypto.randomUUID(),revision:1,target_id:id,description:'Customer communication',reference:'Email 1'};
 await f.good(events(id),'POST',e);
 assert.equal((await f.send(events(id),'POST',{...e,request_id:crypto.randomUUID()})).status,409);
 const photos=[{...original(),type:'text/html'},{...original(),data:Buffer.from('<html>').toString('base64')},{...original(),type:'image/png'}];
 for(const evidence of photos)assert.equal((await f.send(events(id),'POST',{...e,revision:2,request_id:crypto.randomUUID(),evidence})).status,415);
 f.onInsert(()=>f.sql.prepare("DELETE FROM staff_customer_access WHERE user_id='staff'").run());
 assert.equal((await f.send(events(id),'POST',{...e,revision:2,request_id:crypto.randomUUID(),evidence:original()})).status,409);
 assert.equal(f.files.size,0);assert.equal(f.sql.prepare('SELECT count(*) AS n FROM repair_documents').get().n,2);
});

test('paperwork page offers all document actions, accessible print outputs and same-origin credentialed evidence links',()=>{
 const html=fs.readFileSync(new URL('../src/paperwork.html',import.meta.url),'utf8');
 for(const part of ['New estimate','Open work order','Record customer decision','File supplemental estimate','Attach supporting evidence','File issued invoice copy','Archive transaction','Print document','Print transaction','Original retained at','role="status"','@media print','credentials:\'same-origin\''])assert.ok(html.includes(part),part);
 assert.doesNotMatch(html,/innerHTML\s*=|mailto:|window\.open|APG_OWNER_ID/);
 assert.doesNotThrow(()=>new Function(html.split('<script>')[1].split('</script>')[0]));
});

async function openPaperwork(f,search='',user='staff'){
 const {createContext,runInContext}=await import('node:vm');
 const source=fs.readFileSync(new URL('../src/paperwork.html',import.meta.url),'utf8'),initial=new Map();
 class Node {
   constructor(tag='span'){this.tag=tag;this.children=[];this.value='';this.textContent='';this.files=[];this.hidden=false;}
   append(...nodes){for(const n of nodes){n.parentElement=this;this.children.push(n);}}
   add(n){this.append(n);if(this.children.length===1)this.value=n.value;}
   replaceChildren(...nodes){this.children=[];this.value='';this.append(...nodes);}
   remove(){this.parentElement.children=this.parentElement.children.filter(x=>x!==this);}
   all(){return [this,...this.children.flatMap(n=>n.all())];}
   querySelector(){return this.all().find(n=>['input','select','textarea'].includes(n.tag));}
   focus(){} scrollIntoView(){} reportValidity(){return true;}
   get words(){return [this.textContent,...this.children.map(n=>n.words)].join(' ');}
 }
 for(const match of source.matchAll(/<([a-z]+)[^>]*?\bid="([^"]+)"[^>]*>/g)){
   const n=new Node(match[1]);n.id=match[2];n.hidden=/\bhidden\b/.test(match[0]);initial.set(n.id,n);
 }
 const get=id=>initial.get(id)||[...initial.values()].flatMap(e=>e.all()).find(e=>e.id===id)||null;
 get('filter').value='all';const prints=[],requests=[];
 class Option extends Node{constructor(label,value){super('option');this.textContent=label;this.value=value;}}
 class Reader{readAsDataURL(f){this.result='data:application/pdf;base64,'+f.contents;this.onload();}}
 const document={getElementById:get,createElement:tag=>new Node(tag),createTextNode:s=>{const n=new Node();n.textContent=s;return n;}};
 const context=createContext({document,Option,crypto,FileReader:Reader,URLSearchParams,location:{search},window:{confirm:()=>true,addEventListener(){},print(){prints.push(get('preview').words);}},
   fetch:async(path,init)=>{
     const relative=path.slice('/api/staff/paperwork/'.length);requests.push(relative);
     return f.send(relative,init.method,init.body?JSON.parse(init.body):undefined,user);
   }});
 await runInContext(source.split('<script>')[1].split('</script>')[0],context);
 return {get,prints,requests};
}

test('client deep links open assigned paperwork and preserve the selection for signed-out staff',async t=>{
 const f=setup(t),query='?customer='+cid,allowed=await openPaperwork(f,query);
 assert.equal(allowed.get('customer').value,cid);
 assert.equal(allowed.get('vehicle').value,'');
 assert.ok(allowed.requests.includes('customers/'+cid+'/vehicles'));
 assert.match(allowed.get('events').words,/Issued invoice/);
 const denied=await openPaperwork(f,'?customer='+other);
 assert.match(denied.get('status').textContent,/Client file not found/);
 assert.deepEqual(denied.requests,['customers']);
 const invalid=await openPaperwork(f,'?customer=invalid%2Fvehicles');
 assert.match(invalid.get('status').textContent,/link is invalid/);
 assert.deepEqual(invalid.requests,['customers']);
 const signedOut=await openPaperwork(f,query,null);
 assert.equal(signedOut.get('access').hidden,false);
 assert.equal(decodeURIComponent(signedOut.get('paperwork-sign-in').href),'/account?next=/paperwork'+query);
});

test('vehicle and transaction links survive sign-in and reject a cross-vehicle selection',async t=>{
 const f=setup(t),estimate=await f.good(estimates,'POST',sample());
 const query='?vehicle='+vid+'&transaction='+estimate.id;
 const allowed=await openPaperwork(f,query);
 assert.equal(allowed.get('customer').value,cid);
 assert.equal(allowed.get('vehicle').value,vid);
 assert.equal(allowed.get('document').value,estimate.id);
 assert.match(allowed.get('preview').words,/Replace the front pads/);
 const signedOut=await openPaperwork(f,query,null);
 assert.equal(decodeURIComponent(signedOut.get('paperwork-sign-in').href),'/account?next=/paperwork'+query);
 const mixed=await openPaperwork(f,'?vehicle='+otherCar+'&transaction='+estimate.id,'owner');
 assert.match(mixed.get('status').textContent,/Transaction not found in this vehicle file/);
 assert.equal(mixed.get('tools').hidden,true);
});

test('staff form controls complete the estimate-to-archive flow against the real router and SQLite',async t=>{
 const {get,prints}=await openPaperwork(setup(t));
 const change=async(id,v)=>{get(id).value=v;await get(id).onchange();};
 const submit=async()=>{await get('entry').onsubmit({preventDefault(){}});assert.match(get('status').textContent,/^Filed/,get('status').textContent);};
 const inputs=(node,tag)=>node.all().filter(n=>n.tag===tag);
 await change('customer',cid);await change('vehicle',vid);get('new').onclick();get('scope').value='Front hose repair';
 const first=inputs(get('charge-list'),'input');first[0].value='Brake hose';first[1].value='45.10';await submit();
 assert.match(get('preview').words,/\$45\.10/);
 await change('kind','authorization');get('decision').value='authorized';get('method').value='oral';get('person').value='Test Client';get('when').value='2025-04-14T09:10';get('statement').value='Approve the brake work.';await submit();
 await change('kind','work_order');get('odometer').value='10000';await submit();assert.match(get('preview').words,/10,000 mi/);
 await change('kind','supplement');get('scope').value='Clamp replacement';const extra=inputs(get('charge-list'),'input');extra[0].value='Extra clamp';extra[1].value='2.99';await submit();assert.match(get('preview').words,/\$48\.09/);
 await change('kind','authorization');get('decision').value='authorized';get('method').value='written';get('person').value='Test Client';get('when').value='2025-04-14T09:30';get('upload').files=[{size:pdf.length,type:'application/pdf',name:'signed.pdf',contents:pdf.toString('base64')}];await submit();
 assert.match(get('preview').words,/Download original · signed\.pdf/);
 await change('kind','invoice');get('invoice').value=invoice;await submit();assert.match(get('preview').words,/Open issued invoice copy/);
 get('print-file').onclick();assert.match(prints.at(-1),/Clamp replacement/);assert.doesNotMatch(prints.at(-1),/Download original|SENSITIVE_INTERNAL_NOTE/);
 await change('kind','archive');get('reason').value='Filed in house';await submit();assert.match(get('record-ref').textContent,/archived/);
 await change('filter','archived');assert.equal(get('events').children.length,7);assert.match(get('kind').words,/Reopen transaction/);
});
