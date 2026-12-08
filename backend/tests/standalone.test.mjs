import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import fs from 'node:fs';
import {siteApi} from '../src/api.mjs';
import {ownerPassHash,secretHash} from '../src/auth-api.mjs';

const origin='https://apg.test';
async function configureOwner(env,email,code,expires=new Date(Date.now()+3600000).toISOString()){
  env.APG_OWNER_EMAIL=email;
  env.APG_OWNER_SETUP_EXPIRES=expires;
  env.APG_OWNER_SETUP_HASH=await ownerPassHash(email,expires,code);
}
function fixture(t){
  const sql=new DatabaseSync(':memory:');t.after(()=>sql.close());sql.exec('PRAGMA foreign_keys=ON');
  const dir=new URL('../../drizzle/',import.meta.url);
  for(const f of fs.readdirSync(dir).filter(s=>s.endsWith('.sql')).sort())sql.exec(fs.readFileSync(new URL(f,dir),'utf8'));
  function statement(query,params=[]){return {bind(...p){return statement(query,p);},async all(){return {results:sql.prepare(query).all(...params)};},async first(){return sql.prepare(query).get(...params)||null;},async run(){return {meta:sql.prepare(query).run(...params)};},execute(){const s=sql.prepare(query);return /RETURNING/i.test(query)?{results:s.all(...params)}:{meta:s.run(...params)};}};}
  const objects=new Map();
  const env={DB:{prepare:statement,async batch(ss){sql.exec('BEGIN');try{const r=ss.map(s=>s.execute());sql.exec('COMMIT');return r;}catch(e){sql.exec('ROLLBACK');throw e;}}},BUCKET:{put:async(k,v)=>objects.set(k,v),get:async k=>objects.has(k)?{body:objects.get(k)}:null,delete:async k=>objects.delete(k)},APG_OWNER_ID:'old-owner',APG_EDITOR_IDS:'["old-owner"]'};
  async function call(p,m='GET',data,cookie='',extra={}){
    const multipart=data instanceof FormData;
    const r=await siteApi(new Request(origin+p,{method:m,headers:{origin,...(cookie?{cookie}:{}),...(!multipart&&data?{'content-type':'application/json'}:{}),...extra},body:data?(multipart?data:JSON.stringify(data)):undefined}),env);
    const ct=r.headers.get('content-type')||'';return {r,status:r.status,body:ct.startsWith('application/json')?await r.json():await r.text(),cookie:r.headers.get('set-cookie')?.split(';')[0]};
  }
  const email='owner@example.test',password='Owner 24 carbon motor';
  async function owner(){
    const code='55'.repeat(20);await configureOwner(env,email,code);
    const r=await call('/api/auth/claim','POST',{email,password,code});assert.equal(r.status,200,JSON.stringify(r.body));return r.cookie;
  }
  return {call,sql,env,owner,objects};
}
test('first-party session, registration, recovery rotation and sign-out work without a platform session',async t=>{
  const {call}=fixture(t);const spoof={'oai-authenticated-user-id':'old-owner','oai-authenticated-user-email':'owner@example.test'};
  assert.equal((await call('/api/me','GET',null,'',spoof)).body.signedIn,false);
  const email='driver@example.test',password='Midnight motor oil';
  assert.equal((await call('/api/auth/register','POST',{email,password},'',{origin:'https://elsewhere.test'})).status,403);
  const created=await call('/api/auth/register','POST',{email,password});assert.equal(created.status,200,JSON.stringify(created.body));assert.ok(created.r.headers.get('set-cookie').includes('HttpOnly; Secure; SameSite=Lax'));
  assert.equal((await call('/api/me','GET',null,created.cookie)).body.account.email,email);
  assert.equal((await call('/api/desk/accounts','GET',null,created.cookie,spoof)).status,403);
  assert.equal((await call('/api/auth/login','POST',{email,password:'wrong password'})).status,401);
  const change={email,password:'New oil change 2026',code:created.body.recoveryCode};
  assert.equal((await call('/api/auth/recover','POST',change)).status,200);
  assert.equal((await call('/api/auth/recover','POST',change)).status,403);
  assert.equal((await call('/api/me','GET',null,created.cookie)).body.signedIn,false);
  const again=await call('/api/auth/login','POST',change);assert.equal(again.status,200);
  await call('/api/auth/logout','POST',{},again.cookie);
  assert.equal((await call('/api/me','GET',null,again.cookie)).body.signedIn,false);
});
test('owner can issue no-email passes, a walk-in can claim only their Garage, staff can be revoked',async t=>{
  const {call,sql,env,owner}=fixture(t),ownerCookie=await owner();
  const initial='66'.repeat(16);env.APG_INITIAL_STAFF_PASSES=JSON.stringify([{id:'initial-pass',label:'Front desk A',hash:await secretHash(initial),expires:new Date(Date.now()+3600000).toISOString()}]);
  const other=await call('/api/owner/desk-invites','POST',{label:'Other front desk'},ownerCookie);
  assert.equal(other.status,201,JSON.stringify(other.body));
  const staff=await call('/api/auth/claim','POST',{email:'one@example.test',code:initial,password:'Independent staff key'});
  assert.equal(staff.status,200,JSON.stringify(staff.body));assert.equal((await call('/api/me','GET',null,staff.cookie)).body.desk,true);
  assert.equal((await call('/api/auth/claim','POST',{email:'two@example.test',code:initial,password:'Independent staff key'})).status,403);
  assert.equal((await call('/api/owner/machine','GET',null,staff.cookie)).status,403);
  sql.prepare("INSERT INTO customers(id,display_name,created_at) VALUES('legacy','Chris B.','2025-01-01')").run();
  const item={email:'WalkIn@example.test',firstName:'Taylor',lastInitial:'c',phone:'213-555-0117',vehicle:'1996 C280',requestId:crypto.randomUUID()};
  const made=await call('/api/desk/accounts','POST',item,staff.cookie);assert.equal(made.status,201,JSON.stringify(made.body));assert.ok(made.body.claimCode);
  const repeated=await call('/api/desk/accounts','POST',item,staff.cookie);assert.equal(repeated.body.alreadyExists,true);assert.equal(repeated.body.claimCode,undefined);
  const result=await call('/api/desk/accounts?q=c280&state=pending','GET',null,staff.cookie);assert.equal(result.body.accounts.length,1);assert.equal(result.body.accounts[0].phone,item.phone);
  assert.equal((await call('/api/desk/accounts?state=legacy','GET',null,staff.cookie)).body.accounts[0].displayName,'Chris B.');
  assert.equal((await call('/api/auth/register','POST',{email:item.email,password:'Private customer access'})).status,409);
  const account=await call('/api/auth/claim','POST',{email:item.email,password:'Private customer access',code:made.body.claimCode});assert.equal(account.status,200,JSON.stringify(account.body));
  assert.equal((await call('/api/garage','GET',null,account.cookie)).body.vehicles[0].label,item.vehicle);
  assert.equal((await call('/api/garage/profile','GET',null,account.cookie)).body.lastInitial,'C');
  assert.equal((await call('/api/desk/accounts','GET',null,account.cookie)).status,403);
  await call('/api/owner/desk-invites','DELETE',{id:'initial-pass'},ownerCookie);
  assert.equal((await call('/api/desk/accounts','GET',null,staff.cookie)).status,403);
  assert.equal((await call('/api/auth/claim','POST',{email:'reuse@example.test',password:'Unusable staff key',code:initial})).status,403);
});
test('device pairing, idempotent offline intake, paged directory and revocation',async t=>{
  const {call,owner}=fixture(t),auth=await owner(),pair=await call('/api/owner/machine','POST',{action:'pair'},auth);
  const machine=await call('/api/machine/pair','POST',{code:pair.body.code});assert.equal(machine.status,200);
  const headers={authorization:'Bearer '+machine.body.token};
  assert.equal((await call('/api/machine/pair','POST',{code:pair.body.code})).status,403);
  const input={requestId:crypto.randomUUID(),firstName:'Test',lastInitial:'D',phone:'626-555-0199',email:'test@example.test',vehicle:'1986 Nissan'};
  const saved=await call('/api/machine/intakes','POST',input,'',headers);assert.equal(saved.status,201,JSON.stringify(saved.body));
  assert.equal((await call('/api/machine/intakes','POST',input,'',headers)).body.alreadyExists,true);
  const page=await call('/api/machine/accounts','GET',null,'',headers);assert.equal(page.status,200);assert.ok(page.body.accounts.some(row=>row.vehicles.includes(input.vehicle)));assert.doesNotMatch(JSON.stringify(page.body),/password_hash|recovery_hash|token_hash|claim_hash/);
  await call('/api/machine/checkin','POST',{},'',headers);assert.ok((await call('/api/owner/machine','GET',null,auth)).body.lastSync);
  await call('/api/owner/machine','POST',{action:'revoke'},auth);assert.equal((await call('/api/machine/accounts','GET',null,'',headers)).status,401);
});

test('an owner can change a claimed desk pass to shop records and billing, with immediate downgrade and revocation',async t=>{
  const {call,env,owner,sql}=fixture(t),ownerCookie=await owner(),path='/api/owner/desk-invites';
  const initial='a9'.repeat(16);
  env.APG_INITIAL_STAFF_PASSES=JSON.stringify([{id:'counter-b',label:'Counter B',hash:await secretHash(initial),expires:new Date(Date.now()+3600000).toISOString()}]);
  const directoryRecord=await call('/api/desk/accounts','POST',{requestId:crypto.randomUUID(),email:'profile@example.test',firstName:'Pat',lastInitial:'G',phone:'2025550150',vehicle:'Fixture station wagon'},ownerCookie);
  assert.equal(directoryRecord.status,201,JSON.stringify(directoryRecord.body));
  const customer=sql.prepare('SELECT customer_id FROM garage_profiles WHERE user_id=(SELECT principal FROM apg_accounts WHERE id=?)').get(directoryRecord.body.account.id).customer_id;
  const staff=await call('/api/auth/claim','POST',{email:'arbitrary-staff@example.test',code:initial,password:'Synthetic independent staff key',scope:'service'});
  assert.equal(staff.status,200);const cookie=staff.cookie;
  const staffRoutes=['/api/staff/customers','/api/staff/invoice-customers','/api/staff/paperwork/customers','/api/blueprints/requests'];
  for(const route of staffRoutes)assert.equal((await call(route,'GET',null,cookie)).status,403,route);
  assert.equal((await call('/api/me','GET',null,cookie)).body.shopWork,false);
  assert.equal((await call('/api/desk/accounts','GET',null,cookie)).status,200);
  const listed=(await call(path,'GET',null,ownerCookie)).body.staff.find(item=>item.id==='counter-b');
  assert.deepEqual([listed.active,listed.scope],[true,'desk']);
  const grant={id:listed.id,scope:'service'};
  assert.equal((await call(path,'PATCH',grant,cookie)).status,403);
  assert.equal((await call(path,'PATCH',grant,'')).status,401);
  assert.equal((await call(path,'PATCH',grant,ownerCookie,{origin:'https://other.test'})).status,403);
  assert.equal((await call(path,'PATCH',{...grant,scope:'owner'},ownerCookie)).status,400);
  assert.equal((await call(path,'PATCH',{...grant,email:'other@example.test'},ownerCookie)).status,400);
  assert.deepEqual((await call(path,'PATCH',grant,ownerCookie)).body,{ok:true,scope:'service'});
  const identity=(await call('/api/me','GET',null,cookie)).body;
  assert.deepEqual([identity.shopWork,identity.desk,identity.owner],[true,true,false]);
  for(const route of staffRoutes){
    const result=await call(route,'GET',null,cookie);assert.equal(result.status,200,route+' '+JSON.stringify(result.body));
    if(route.includes('customers'))assert.ok(result.body.customers.some(item=>item.id===customer),route);
    else assert.ok(Array.isArray(result.body.requests));
  }
  for(const route of [path,'/api/owner/machine','/api/owner/onboarding'])assert.equal((await call(route,'GET',null,cookie)).status,403,route);
  assert.equal((await call(path,'PATCH',{id:listed.id,scope:'desk'},ownerCookie)).status,200);
  for(const route of staffRoutes)assert.equal((await call(route,'GET',null,cookie)).status,403,route);
  assert.equal((await call('/api/desk/accounts','GET',null,cookie)).status,200);
  assert.equal((await call(path,'PATCH',grant,ownerCookie)).status,200);
  assert.equal((await call(path,'DELETE',{id:listed.id},ownerCookie)).status,200);
  assert.equal((await call(path,'PATCH',grant,ownerCookie)).status,409);
  assert.equal((await call('/api/staff/invoice-customers','GET',null,cookie)).status,403);
  assert.equal((await call('/api/desk/accounts','GET',null,cookie)).status,403);
  assert.equal((await call('/api/me','GET',null,cookie)).body.signedIn,true);
});

test('shop-records staff can open each other’s customer files from the directory',async t=>{
  const {call,sql,owner}=fixture(t),ownerCookie=await owner();
  async function staff(initial,scope){
    const pass=await call('/api/owner/desk-invites','POST',{label:'Fixture '+initial,scope},ownerCookie);
    assert.equal(pass.status,201);
    const account=await call('/api/auth/claim','POST',{email:initial+'@example.test',password:'Independent staff fixture',code:pass.body.code});
    assert.equal(account.status,200);
    const profile=await call('/api/garage/profile','POST',{firstName:'Arturo',lastInitial:initial},account.cookie);
    assert.equal(profile.status,200);
    const customer=sql.prepare('SELECT p.customer_id FROM garage_profiles p JOIN apg_accounts a ON a.principal=p.user_id WHERE a.email=?').get(initial.toLowerCase()+'@example.test').customer_id;
    return {cookie:account.cookie,customer,initial};
  }
  const first=await staff('C','service'),second=await staff('L','service'),desk=await staff('T','desk');
  const earlier=crypto.randomUUID();
  sql.prepare('INSERT INTO customers(id,display_name,created_at) VALUES(?,?,?)').run(earlier,'Earlier L.','2026-01-01');
  sql.prepare('INSERT INTO customer_memberships(user_id,customer_id) SELECT principal,? FROM apg_accounts WHERE email=?').run(earlier,'l@example.test');

  for(const [viewer,peer] of [[first,second],[second,first],[{cookie:ownerCookie},second]]){
    const result=await call('/api/desk/accounts?q=arturo','GET',null,viewer.cookie);
    assert.equal(result.status,200);
    const profile=result.body.accounts.find(account=>account.displayName==='Arturo '+peer.initial+'.');
    assert.ok(profile.files.some(file=>file.id===peer.customer));
    if(peer===second)assert.ok(profile.files.some(file=>file.id===earlier));
    assert.equal((await call('/api/staff/customers/'+peer.customer+'/vehicles','GET',null,viewer.cookie)).status,200);
    assert.equal((await call('/api/staff/paperwork/customers/'+peer.customer,'GET',null,viewer.cookie)).status,200);
  }
  const listed=await call('/api/desk/accounts?q=arturo','GET',null,desk.cookie);
  assert.equal(listed.status,200);
  assert.ok(listed.body.accounts.every(account=>!Object.hasOwn(account,'files')));
  assert.equal((await call('/api/staff/paperwork/customers/'+second.customer,'GET',null,desk.cookie)).status,403);
});

test('named scopes require a claimed grant and survive pending code renewal, independent from other staff passes',async t=>{
  const {call,owner}=fixture(t),ownerCookie=await owner(),path='/api/owner/desk-invites';
  const email='named-staff@example.test',password='Independent synthetic profile';
  const account=await call('/api/auth/register','POST',{email,password});
  assert.equal(account.status,200);const cookie=account.cookie;
  const pending=await call(path,'POST',{email,scope:'service'},ownerCookie);
  assert.equal(pending.status,201);assert.equal(pending.body.scope,'service');
  assert.equal((await call('/api/me','GET',null,cookie)).body.shopWork,false);
  const renewed=await call(path,'POST',{email},ownerCookie);assert.equal(renewed.body.scope,'service');
  assert.equal((await call('/api/auth/claim','POST',{email,code:pending.body.code,password})).status,403);
  assert.equal((await call('/api/auth/claim','POST',{email:'other@example.test',code:renewed.body.code,password})).status,403);
  assert.equal((await call('/api/auth/claim','POST',{email:email.toUpperCase(),code:renewed.body.code,password})).status,200);
  assert.equal((await call(path,'POST',{email,scope:'desk'},ownerCookie)).status,409);
  assert.equal((await call('/api/me','GET',null,cookie)).body.shopWork,true);
  const desk=await call(path,'POST',{label:'Additional counter pass'},ownerCookie);
  assert.equal(desk.status,201);assert.equal(desk.body.scope,'desk');assert.ok(desk.body.id);
  assert.equal((await call('/api/auth/claim','POST',{email,password,code:desk.body.code})).status,200);
  assert.equal((await call(path,'PATCH',{email:email.toUpperCase(),scope:'desk'},ownerCookie)).status,200);
  assert.equal((await call('/api/me','GET',null,cookie)).body.shopWork,false);
  await call(path,'PATCH',{email,scope:'service'},ownerCookie);
  await call(path,'DELETE',{email},ownerCookie);
  const me=(await call('/api/me','GET',null,cookie)).body;
  assert.equal(me.shopWork,false);assert.equal(me.desk,true);
  assert.equal((await call(path,'PATCH',{email,scope:'service'},ownerCookie)).status,409);
  const optional=await call(path,'POST',{label:'Shop technician',scope:'service'},ownerCookie);
  assert.equal(optional.body.scope,'service');
  assert.equal((await call(path,'GET',null,ownerCookie)).body.staff.find(item=>item.id===optional.body.id).scope,'service');
});
test('guided inquiry attachment stays private, survives identical multipart retry and legacy JSON',async t=>{
  const {call,objects,owner}=fixture(t),auth=await owner(),id=crypto.randomUUID();
  const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Wl2nS8AAAAASUVORK5CYII=','base64');
  function form(){const f=new FormData();for(const [k,v] of Object.entries({requestId:id,name:'Visitor',vehicle:'Test vehicle',type:'A problem with my car',contactMethod:'email',contact:'driver@example.test',details:'Temperature rising',symptom:'overheating',symptomAnswer:'In traffic'}))f.set(k,v);f.set('photo',new Blob([png],{type:'image/png'}),'dashboard.png');return f;}
  const made=await call('/api/inquiries','POST',form());assert.equal(made.status,201,JSON.stringify(made.body));assert.equal((await call('/api/inquiries','POST',form())).body.reference,made.body.reference);assert.equal(objects.size,1);
  const inbox=await call('/api/admin/inquiries','GET',null,auth),item=inbox.body.inquiries[0];assert.match(item.details,/In traffic/);assert.equal(item.has_photo,1);
  assert.equal((await call('/api/admin/inquiries/'+item.id+'/photo')).status,401);
  assert.equal((await call('/api/admin/inquiries/'+item.id+'/photo','GET',null,auth)).status,200);
});
test('service map rows preserve mileage and only an explicitly shared vehicle invoice copy',async t=>{
  const {call,sql,owner}=fixture(t),staff=await owner();
  const account=await call('/api/auth/register','POST',{email:'car@example.test',password:'A very nice sedan'});
  const car=await call('/api/garage/vehicles','POST',{label:'1996 C280'},account.cookie);
  assert.equal(car.status,201,JSON.stringify(car.body));const vid=car.body.id;
  const draft=await call('/api/staff/vehicles/'+vid+'/invoices','POST',{invoice_date:'2026-11-17',currency:'USD',tax_rate:'0',notes:'Internal billing notes',items:[{kind:'labor',description:'Replace bushing',quantity:'1',unit_price:'100',taxable:false}]},staff);
  assert.equal(draft.status,201,JSON.stringify(draft.body));
  const url='/api/staff/vehicles/'+vid+'/records',work={title:'Suspension visit',customer_summary:'Changed bushing',staff_notes:'Private shop note',status:'completed',service_date:'2026-11-17',mileage:102345,service_area:'front_suspension',share_invoice_id:draft.body.id};
  const saved=await call(url,'POST',work,staff);assert.equal(saved.status,201,JSON.stringify(saved.body));
  const history=await call('/api/garage/vehicles/'+vid,'GET',null,account.cookie);
  const record=history.body.records[0];assert.equal(record.mileage,102345);assert.equal(record.service_area,'front_suspension');assert.equal(record.invoice.totalCents,10000);assert.doesNotMatch(JSON.stringify(record),/Internal billing|Private shop note/);
  sql.prepare("UPDATE invoice_drafts SET notes='Another private note',revision=2 WHERE id=?").run(draft.body.id);
  assert.equal((await call('/api/garage/vehicles/'+vid,'GET',null,account.cookie)).body.records[0].invoice.revision,1);
  assert.equal((await call('/api/staff/records/'+saved.body.id,'PATCH',{...work,share_invoice_id:''},staff)).status,200);
  assert.equal((await call('/api/garage/vehicles/'+vid,'GET',null,account.cookie)).body.records[0].invoice,null);
});
test('existing online account needs both the walk-in code and current password to link the car',async t=>{
  const {call,owner,sql}=fixture(t),staff=await owner(),email='returning@example.test',password='Keep my original pass';
  const client=await call('/api/auth/register','POST',{email,password});
  const data={email,firstName:'Carmen',lastInitial:'R',phone:'6265550190',vehicle:'1997 SL500',requestId:crypto.randomUUID()};
  const opened=await call('/api/desk/accounts','POST',data,staff);assert.equal(opened.status,201,JSON.stringify(opened.body));assert.equal(opened.body.needsLink,true);
  const again=await call('/api/desk/accounts','POST',data,staff);assert.equal(again.body.alreadyExists,true);
  assert.equal((await call('/api/desk/accounts','POST',{...data,phone:'6265550188'},staff)).status,409);
  assert.equal(sql.prepare('SELECT COUNT(*) n FROM vehicles').get().n,1);
  assert.deepEqual((await call('/api/garage','GET',null,client.cookie)).body.vehicles,[]);
  const code=(await call('/api/desk/accounts/'+encodeURIComponent(opened.body.account.id)+'/claim','POST',{},staff)).body.claimCode;
  assert.ok(code);
  assert.equal((await call('/api/auth/claim','POST',{email,password:'Different fake password',code})).status,401);
  const linked=await call('/api/auth/claim','POST',{email,password,code});assert.equal(linked.status,200,JSON.stringify(linked.body));
  const cars=(await call('/api/garage','GET',null,client.cookie)).body.vehicles;assert.equal(cars.length,1);assert.equal(cars[0].label,data.vehicle);
  const directory=await call('/api/desk/accounts?q=carmen','GET',null,staff);assert.equal(directory.body.accounts.length,1);assert.equal(directory.body.accounts[0].phone,data.phone);
  assert.equal((await call('/api/auth/claim','POST',{email,password,code})).status,403);
});
test('an owner can use their pass after registering early and retains the old Garage membership',async t=>{
  const {call,sql,env}=fixture(t),email='existing-owner@example.test',password='Owner existing credential';
  const first=await call('/api/auth/register','POST',{email,password}),car=await call('/api/garage/vehicles','POST',{label:'Owner car'},first.cookie);
  sql.prepare("INSERT INTO customers(id,display_name,created_at) VALUES('prior','Owner','2026-10-01')").run();
  sql.prepare("INSERT INTO customer_memberships(user_id,customer_id) VALUES('old-owner','prior')").run();
  const code='49'.repeat(20);await configureOwner(env,email,code);
  const r=await call('/api/auth/claim','POST',{email,password,code});assert.equal(r.status,200,JSON.stringify(r.body));
  assert.equal((await call('/api/me','GET',null,r.cookie)).body.owner,true);
  assert.equal((await call('/api/garage','GET',null,r.cookie)).body.vehicles[0].id,car.body.id);
  assert.equal((await call('/api/me','GET',null,first.cookie)).body.signedIn,false);
});

test('owner access requires the configured email, an independent secret and the exact expiry',async t=>{
  const {call,env,sql}=fixture(t),email='Owner@Example.Test',code='17'.repeat(24),password='Standalone owner setup fixture';
  const expires=new Date(Date.now()+47*3600000).toISOString(),credentials={email,password,code};
  const submit=(changes={},extra={})=>call('/api/auth/owner','POST',{...credentials,...changes},'',extra);
  await configureOwner(env,email,code,expires);
  const registration=await call('/api/auth/register','POST',{email,password});
  assert.equal((await call('/api/me','GET',null,registration.cookie)).body.owner,false);
  assert.equal((await submit({email:'another@example.test'})).status,403);
  assert.equal((await submit({code:'28'.repeat(24)})).status,403);
  assert.equal((await submit({code:registration.body.recoveryCode})).status,403);
  assert.equal((await submit({},{origin:'https://other.test'})).status,403);
  env.APG_OWNER_EMAIL='another@example.test';
  assert.equal((await submit({email:env.APG_OWNER_EMAIL})).status,403);
  env.APG_OWNER_EMAIL=email;
  env.APG_OWNER_SETUP_EXPIRES=new Date(Date.now()+140000).toISOString();
  assert.equal((await submit()).status,403);
  await configureOwner(env,email,code,new Date(Date.now()-1000).toISOString());
  assert.equal((await submit()).status,403);
  await configureOwner(env,email,code,new Date(Date.now()+49*3600000).toISOString());
  assert.equal((await submit()).status,403);
  await configureOwner(env,email,code,expires);
  env.APG_OWNER_SETUP_HASH=await secretHash(code);
  assert.equal((await submit()).status,403);
  assert.equal((await call('/api/auth/claim','POST',credentials)).status,403);
  assert.equal(sql.prepare('SELECT count(*) AS n FROM apg_owner_redemptions').get().n,0);
  await configureOwner(env,email,code,expires);
  const saved=await submit({email:email.toUpperCase()});
  assert.equal(saved.status,200,JSON.stringify(saved.body));
  assert.equal((await call('/api/me','GET',null,saved.cookie)).body.owner,true);
  assert.equal((await call('/api/me','GET',null,registration.cookie)).body.signedIn,false);
});

test('recovering an already active owner preserves records and atomically admits one redemption',async t=>{
  const {call,sql,env}=fixture(t),email='owner@example.test',oldPass='Original synthetic owner password',code='ab'.repeat(24);
  await configureOwner(env,email,code);
  const old=await call('/api/auth/owner','POST',{email,password:oldPass,code});
  const second=await call('/api/auth/login','POST',{email,password:oldPass});
  const oldRow=sql.prepare('SELECT id,principal FROM apg_accounts WHERE email=?').get(email);
  await call('/api/garage/profile','POST',{firstName:'Arturo',lastInitial:'a'},old.cookie);
  const car=await call('/api/garage/vehicles','POST',{label:'Synthetic owner restoration car'},old.cookie);
  assert.equal(car.status,201,JSON.stringify(car.body));
  const newCode='cd'.repeat(24);await configureOwner(env,email,newCode);
  const attempts=await Promise.all(['One new fixture credential','Another new fixture credential'].map(password=>call('/api/auth/owner','POST',{email,password,code:newCode})));
  assert.deepEqual(attempts.map(r=>r.status).sort(),[200,409]);
  const winner=attempts.find(r=>r.status===200);
  assert.equal((await call('/api/me','GET',null,winner.cookie)).body.owner,true);
  assert.equal((await call('/api/me','GET',null,old.cookie)).body.signedIn,false);
  assert.equal((await call('/api/me','GET',null,second.cookie)).body.signedIn,false);
  assert.equal((await call('/api/auth/login','POST',{email,password:oldPass})).status,401);
  assert.equal((await call('/api/auth/recover','POST',{email,password:'Another long safe fixture',code:old.body.recoveryCode})).status,403);
  assert.deepEqual(sql.prepare('SELECT id,principal FROM apg_accounts WHERE email=?').get(email),oldRow);
  assert.equal((await call('/api/garage','GET',null,winner.cookie)).body.vehicles[0].id,car.body.id);
  assert.equal((await call('/api/garage/profile','GET',null,winner.cookie)).body.displayName,'Arturo A.');
  assert.equal(sql.prepare('SELECT count(*) AS n FROM apg_sessions WHERE account_id=?').get(oldRow.id).n,1);
  assert.equal(sql.prepare('SELECT count(*) AS n FROM apg_owner_redemptions WHERE owner_id=?').get(env.APG_OWNER_ID).n,2);
  await configureOwner(env,email,newCode,new Date(Date.now()+7200000).toISOString());
  assert.equal((await call('/api/auth/owner','POST',{email,password:'One more long fixture string',code:newCode})).status,409);
});

test('a read-only owner code check can be repeated before redemption and cannot revive a spent code',async t=>{
  const {call,env,sql}=fixture(t),email='Owner@Example.test',code='bf'.repeat(24);
  const check=(data={email,code},headers={})=>call('/api/auth/owner/check','POST',data,'',headers);
  await configureOwner(env,email,code);
  assert.equal((await check({email,code,password:'This is a read-only check'})).status,400);
  assert.equal((await check({email,code},{origin:'https://other.test'})).status,403);
  assert.equal((await check({email:'other@example.test',code})).status,403);
  const expired=new Date(Date.now()-5000).toISOString();
  await configureOwner(env,email,code,expired);assert.equal((await check()).status,403);
  await configureOwner(env,email,code);
  for(let n=0;n<2;n++){
    const result=await check();assert.equal(result.status,200);assert.deepEqual(result.body,{ready:true});assert.equal(result.cookie,undefined);
  }
  assert.equal(sql.prepare('SELECT count(*) AS n FROM apg_owner_redemptions').get().n,0);
  assert.equal(sql.prepare('SELECT count(*) AS n FROM apg_accounts').get().n,0);
  assert.equal(sql.prepare('SELECT count(*) AS n FROM apg_sessions').get().n,0);
  assert.equal((await call('/api/auth/owner','POST',{email,code,password:'A new private fixture password'})).status,200);
  assert.equal((await check()).status,409);
  await configureOwner(env,email,code,new Date(Date.now()+7200000).toISOString());
  assert.equal((await check()).status,409);
});

test('changing the configured owner email keeps distinct accounts intact and can restore a free address',async t=>{
  const {call,sql,env,owner}=fixture(t),first=await owner(),email='separate@example.test',code='da'.repeat(24),password='Separate client fixture key';
  const client=await call('/api/auth/register','POST',{email,password});
  const before=sql.prepare('SELECT id,principal,email FROM apg_accounts ORDER BY id').all();
  await configureOwner(env,email,code);
  assert.equal((await call('/api/auth/owner/check','POST',{email,code})).status,409);
  const hidden=await call('/api/auth/owner/check','POST',{email,code:'72'.repeat(24)});
  assert.equal(hidden.status,403);assert.doesNotMatch(hidden.body.error,/separate APG accounts/);
  const attempted=await call('/api/auth/owner','POST',{email,password:'Owner recovery fixture only',code});
  assert.equal(attempted.status,409);assert.match(attempted.body.error,/separate APG accounts/);
  assert.deepEqual(sql.prepare('SELECT id,principal,email FROM apg_accounts ORDER BY id').all(),before);
  assert.equal((await call('/api/me','GET',null,first)).body.owner,true);
  assert.equal((await call('/api/me','GET',null,client.cookie)).body.owner,false);
  const freeEmail='new-owner@example.test',fresh='dd'.repeat(24);
  await configureOwner(env,freeEmail,fresh);
  const changed=await call('/api/auth/owner','POST',{email:freeEmail,password:'Reassigned owner fixture',code:fresh});
  assert.equal(changed.status,200,JSON.stringify(changed.body));
  const current=(await call('/api/me','GET',null,changed.cookie)).body;
  assert.equal(current.account.id,env.APG_OWNER_ID);assert.equal(current.account.email,freeEmail);
  assert.equal((await call('/api/me','GET',null,first)).body.signedIn,false);
  assert.equal((await call('/api/auth/login','POST',{email,password})).status,200);
});

test('sign-up names persist, accept mobile casing, and appear in the edited account and personal Garage',async t=>{
  const {call,sql}=fixture(t),email='CaseTest@Example.Test',password='Synthetic name test credential';
  assert.equal((await call('/api/auth/register','POST',{email,password,firstName:'Ada'})).status,400);
  const person=await call('/api/auth/register','POST',{email,password,firstName:' Mary Ann ',lastInitial:' l. '});
  assert.equal(person.status,200,JSON.stringify(person.body));
  assert.deepEqual((await call('/api/garage/profile','GET',null,person.cookie)).body,{firstName:'Mary Ann',lastInitial:'L',displayName:'Mary Ann L.',needsName:false});
  const car=await call('/api/garage/vehicles','POST',{label:'Signup profile vehicle'},person.cookie);
  assert.equal(car.status,201,JSON.stringify(car.body));
  const saved=await call('/api/garage/profile','POST',{firstName:'DeAnna',lastInitial:'j'},person.cookie);
  assert.deepEqual(saved.body,{firstName:'DeAnna',lastInitial:'J',displayName:'DeAnna J.',needsName:false});
  const row=sql.prepare('SELECT first_name,last_initial,email FROM apg_accounts').get();
  assert.deepEqual([row.first_name,row.last_initial,row.email],['DeAnna','J',email.toLowerCase()]);
  sql.prepare('UPDATE apg_accounts SET email=? WHERE email=?').run(email,email.toLowerCase());
  assert.equal((await call('/api/auth/login','POST',{email:email.toUpperCase(),password})).status,200);
});

test('a placed component round-trips privately, remains scoped to its vehicle, and an identical retry saves one visit',async t=>{
  const {call,owner}=fixture(t),staff=await owner();
  const customer=await call('/api/auth/register','POST',{email:'map-driver@example.test',password:'Local map driver example'});
  const stranger=await call('/api/auth/register','POST',{email:'other-driver@example.test',password:'Local second driver example'});
  const vehicle=(await call('/api/garage/vehicles','POST',{label:'W202'},customer.cookie)).body.id;
  const visits='/api/staff/vehicles/'+vehicle+'/records',garage='/api/garage/vehicles/'+vehicle;
  const radiator={id:crypto.randomUUID(),part:'radiator',x:12.333,y:52,description:'Replaced radiator.',staff_notes:'Internal pressure reading'};
  const hose={id:crypto.randomUUID(),part:'hose',x:14,y:55,description:'Replaced hose.',staff_notes:'Internal parts order'};
  const data={request_id:crypto.randomUUID(),title:'Cooling visit',customer_summary:'',staff_notes:'Private visit note',status:'completed',service_date:'2026-11-18',map_points:[radiator,hose]};
  assert.equal((await call(visits,'POST',data,customer.cookie)).status,403);
  const first=await call(visits,'POST',data,staff);
  assert.equal(first.status,201,JSON.stringify(first.body));
  assert.equal((await call(visits,'POST',data,staff)).body.id,first.body.id);
  assert.equal((await call(visits,'POST',{...data,title:'Unexpected different retry'},staff)).status,409);
  const editable=(await call(visits,'GET',null,staff)).body.records;
  assert.equal(editable.length,1);assert.equal(editable[0].map_points[0].staff_notes,radiator.staff_notes);
  const read=(await call(garage,'GET',null,customer.cookie)).body.records;
  assert.equal(read.length,1);assert.equal(read[0].map_points.length,2);assert.equal(read[0].map_points[0].x,12.3);
  assert.equal(read[0].map_points[1].description,hose.description);
  assert.deepEqual(Object.keys(read[0].map_points[0]).sort(),['id','part','x','y','description'].sort());
  assert.doesNotMatch(JSON.stringify(read),/Internal|Private visit|staff_notes/);
  assert.equal((await call(garage,'GET',null,stranger.cookie)).status,404);
  assert.equal((await call(garage)).status,401);
  const publicJobs=await call('/api/jobs');assert.doesNotMatch(JSON.stringify(publicJobs.body),/Replaced radiator|Internal pressure/);

  const edit='/api/staff/records/'+first.body.id;
  const changed={...data,expected_revision:1,map_points:[{...radiator,x:28,y:63,description:'Hose routing checked.'}]};
  assert.equal((await call(edit,'PATCH',changed,staff)).status,200);
  assert.equal((await call(edit,'PATCH',{...changed,map_points:[]},staff)).status,400); // an unmarked visit needs a summary
  assert.equal((await call(edit,'PATCH',{...changed,title:'Stale change'},staff)).status,409);
  assert.equal((await call(edit,'PATCH',{...changed,expected_revision:undefined},staff)).status,400);
  const legacy={title:'Updated title',status:'completed',service_date:data.service_date,staff_notes:'Legacy private note',customer_summary:'Visit updated.'};
  assert.equal((await call(edit,'PATCH',legacy,staff)).status,200);
  const remaining=(await call(garage,'GET',null,customer.cookie)).body.records[0];
  assert.equal(remaining.map_points.length,1);assert.equal(remaining.map_points[0].x,28);
  assert.equal((await call(edit,'PATCH',{...legacy,map_points:[],expected_revision:3},staff)).status,200);
  assert.deepEqual((await call(garage,'GET',null,customer.cookie)).body.records[0].map_points,[]);
});

test('invalid and oversized component collections leave the prior work intact',async t=>{
  const {call,owner}=fixture(t),staff=await owner();
  const driver=await call('/api/auth/register','POST',{email:'validation@example.test',password:'Local map schema example'});
  const vehicle=(await call('/api/garage/vehicles','POST',{label:'Fixture vehicle'},driver.cookie)).body.id;
  const url='/api/staff/vehicles/'+vehicle+'/records';
  const p={id:crypto.randomUUID(),part:'brakes',x:0,y:100,description:'Measured front disc.',staff_notes:''};
  const data={title:'Brake service',customer_summary:'Inspected brakes.',status:'in_progress',service_date:'2026-11-18',map_points:[p]};
  const baseline=await call(url,'POST',data,staff);assert.equal(baseline.status,201);
  const target='/api/staff/records/'+baseline.body.id;
  for(const invalid of [null,{},[null],[p,{...p,id:p.id.toUpperCase()}],[{...p,x:-1}],[{...p,y:100.1}],[{...p,x:null}],
    [{...p,x:'25'}],[{...p,part:'toString'}],[{...p,id:'broken'}],[{...p,description:'   '}],[{...p,description:'x'.repeat(601)}],
    [{...p,staff_notes:'x'.repeat(1001)}],Array.from({length:21},()=>({...p,id:crypto.randomUUID()}))]){
    const result=await call(target,'PATCH',{...data,expected_revision:1,map_points:invalid},staff);
    assert.equal(result.status,400,JSON.stringify(result.body));
  }
  const after=(await call(url,'GET',null,staff)).body.records[0];assert.deepEqual(after.map_points,[p]);assert.equal(after.revision,1);
});

test('record-only intake saves a customer without a login, credential or automatic email match',async t=>{
 const {call,owner,sql}=fixture(t),cookie=await owner();
 const data={email:'record@example.test',firstName:'Test',lastInitial:'R',phone:'555-123-4567',vehicle:'Test sedan',requestId:crypto.randomUUID(),recordOnly:true};
 const before=sql.prepare('SELECT count(*) n FROM apg_accounts').get().n;
 let r=await call('/api/desk/accounts','POST',data,cookie);assert.equal(r.status,201,JSON.stringify(r.body));assert.equal(r.body.recordOnly,true);assert.equal(r.body.claimCode,undefined);
 assert.equal(sql.prepare('SELECT count(*) n FROM apg_accounts').get().n,before);
 const walk=sql.prepare('SELECT * FROM apg_walkins WHERE id=?').get(data.requestId);assert.equal(walk.claim_hash,null);
 assert.equal(sql.prepare('SELECT count(*) n FROM customer_memberships WHERE customer_id=?').get(walk.customer_id).n,0);
 r=await call('/api/desk/accounts','POST',data,cookie);assert.equal(r.status,200);assert.equal(sql.prepare('SELECT count(*) n FROM vehicles WHERE customer_id=?').get(walk.customer_id).n,1);
 const registered=await call('/api/auth/register','POST',{email:data.email,password:'Independent customer password 12',firstName:'Test',lastInitial:'R'});assert.equal(registered.status,200,JSON.stringify(registered.body));
 assert.equal(sql.prepare('SELECT count(*) n FROM customer_memberships WHERE customer_id=?').get(walk.customer_id).n,0);
 const second={...data,requestId:crypto.randomUUID(),vehicle:'Another sedan'};
 r=await call('/api/desk/accounts','POST',second,cookie);assert.equal(r.status,201);assert.equal(r.body.claimCode,undefined);
 const secondWalk=sql.prepare('SELECT * FROM apg_walkins WHERE id=?').get(second.requestId);assert.equal(secondWalk.claim_hash,null);
 assert.equal(sql.prepare('SELECT count(*) n FROM customer_memberships WHERE customer_id=?').get(secondWalk.customer_id).n,0);
 r=await call('/api/desk/accounts','POST',{...data,vehicle:'Changed'},cookie);assert.equal(r.status,409);
});
