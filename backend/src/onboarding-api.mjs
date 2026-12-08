import {enqueueBlueprintVehicle} from './blueprint-finder.mjs';
import {identity,body,text,fail,json,uuid,now} from './api.mjs';
import {accountName} from './auth-api.mjs';

// A setup request records intent, never access. Only the separately configured
// owner can link a verified sign-in to a customer. No role bootstrap lives here.
export function onboardingOwner(req,env){
  const who=identity(req);
  return !!who && typeof env.APG_OWNER_ID==='string' && !!env.APG_OWNER_ID && who.id===env.APG_OWNER_ID;
}
function setupAuth(req,env){
  const who=identity(req);
  if(!who)fail(401,'Sign in to your Garage.');
  if(!env.DB)fail(503,'Customer Garage is not connected.');
  if(!['GET','HEAD'].includes(req.method) && (req.headers.get('origin')!==new URL(req.url).origin || req.headers.get('sec-fetch-site')==='cross-site'))fail(403,'Same-origin request required.');
  return who;
}
function fields(d,allowed){
  if(!d || typeof d!=='object' || Array.isArray(d) || Object.keys(d).some(k=>!allowed.includes(k)))fail(400,'Invalid setup fields.');
}
export function shortCustomerName(value){
  if(typeof value!=='string'||value.includes('@'))return '';
  const normalized=value.trim().replace(/\s+/g,' ');if(/^.+ \p{L}\.$/u.test(normalized))return normalized.replace(/\p{L}(?=\.$)/u,letter=>letter.toUpperCase());
  const parts=normalized.split(/\s+/).filter(Boolean);if(!parts.length)return '';
  return parts[0]+(parts.length>1?' '+Array.from(parts.at(-1).replace(/\.$/,''))[0].toUpperCase()+'.':'');
}
function signedInName(req,env,who){
  if(who.accountId&&who.first_name)return shortCustomerName(who.first_name+(who.last_initial?' '+who.last_initial+'.':''));
  if(who.id===env.APG_OWNER_ID&&env.APG_OWNER_DISPLAY_NAME)return shortCustomerName(env.APG_OWNER_DISPLAY_NAME);
  if(who.accountId)return '';
  let name=req.headers.get('oai-authenticated-user-full-name')||'';
  if(req.headers.get('oai-authenticated-user-full-name-encoding')==='percent-encoded-utf-8'){try{name=decodeURIComponent(name);}catch{name='';}}
  return shortCustomerName(name);
}
export function customerLookupLabel(row,env){
  return shortCustomerName(row.display_name)||(row.profile_user_id===env.APG_OWNER_ID?shortCustomerName(env.APG_OWNER_DISPLAY_NAME):'')||'Customer';
}
function profilePayload(name){const clean=(name||'').trim(),explicit=clean.match(/^(.*?) (\p{L})\.$/u),parts=clean.split(/\s+/).filter(Boolean),firstName=explicit?explicit[1]:parts[0]||'',lastInitial=explicit?explicit[2]:parts.length>1?Array.from(parts.at(-1))[0]:'';return {firstName,lastInitial,displayName:firstName+(lastInitial?' '+lastInitial+'.':''),needsName:!firstName||!lastInitial};}
function vehicleDetails(d){
  const optional=(key,max)=>d[key]===undefined||d[key]===null?'':text(d[key],max);
  const year=d.year===undefined||d.year===null||d.year===''?null:d.year;
  if(year!==null&&(!Number.isInteger(year)||year<1886||year>2100))fail(400,'Enter a valid vehicle year or leave it blank.');
  const transmission=d.transmission||'unknown',bodyStyle=d.bodyStyle||'unknown';
  if(!['manual','automatic','dct','unknown'].includes(transmission))fail(400,'Choose a transmission option.');
  if(!['roadster','coupe','sedan','wagon','hatchback','suv','truck','van','unknown'].includes(bodyStyle))fail(400,'Choose a body style option.');
  return {year,make:optional('make',100),model:optional('model',100),trim:optional('trim',120),engine:optional('engine',120),transmission,bodyStyle};
}
function requestReference(id){const tail=id.replace(/-/g,'').slice(-12).toUpperCase();return tail.slice(0,6)+'-'+tail.slice(6);}
async function setupState(db,userId){
  const linked=await db.prepare('SELECT 1 AS ok FROM customer_memberships m LEFT JOIN garage_profiles p ON p.user_id=m.user_id AND p.customer_id=m.customer_id WHERE m.user_id=? AND p.user_id IS NULL LIMIT 1').bind(userId).first();
  if(linked)return {status:'linked'};
  const row=await db.prepare('SELECT id,status,display_name,vehicle_label,customer_id FROM garage_setup_requests WHERE user_id=?').bind(userId).first();
  if(!row)return {status:'not_requested'};
  if(row?.status==='approved'&&await db.prepare('SELECT 1 AS ok FROM customer_memberships WHERE user_id=? AND customer_id=?').bind(userId,row.customer_id).first())return {status:'linked'};
  // Approved but subsequently revoked is not a pending request or access.
  return {status:row.status==='approved'?'unlinked':row.status,displayName:row.display_name,vehicleLabel:row.vehicle_label,requestReference:requestReference(row.id)};
}
export async function onboardingApi(req,env,ctx){
  const url=new URL(req.url),p=url.pathname,m=req.method,who=setupAuth(req,env),db=env.DB;
  if(p==='/api/garage/profile'){
    const profile=await db.prepare('SELECT garage_profiles.customer_id,customers.display_name FROM garage_profiles JOIN customers ON customers.id=garage_profiles.customer_id WHERE garage_profiles.user_id=?').bind(who.id).first();
    if(profile&&!await db.prepare('SELECT 1 AS ok FROM customer_memberships WHERE user_id=? AND customer_id=?').bind(who.id,profile.customer_id).first())fail(403,'Your Garage access needs APG review.');
    if(m==='GET')return json(profilePayload((profile?.display_name==='Customer'?'':shortCustomerName(profile?.display_name))||signedInName(req,env,who)));
    if(m!=='POST')fail(405,'Unsupported profile operation.');
    const d=await body(req);fields(d,['firstName','lastInitial']);
    const {firstName,lastInitial}=accountName(d.firstName,d.lastInitial);
    const display=firstName+' '+lastInitial+'.',cid=uuid(),stamp=now();
    const results=await db.batch([
      db.prepare('INSERT INTO customers(id,display_name,created_at) SELECT ?,?,? WHERE NOT EXISTS(SELECT 1 FROM garage_profiles WHERE user_id=?)').bind(cid,display,stamp,who.id),
      db.prepare('INSERT INTO garage_profiles(user_id,customer_id) SELECT ?,? WHERE NOT EXISTS(SELECT 1 FROM garage_profiles WHERE user_id=?)').bind(who.id,cid,who.id),
      db.prepare('INSERT INTO customer_memberships(user_id,customer_id) SELECT user_id,customer_id FROM garage_profiles WHERE user_id=? AND customer_id=? ON CONFLICT(user_id,customer_id) DO NOTHING').bind(who.id,cid),
      db.prepare('UPDATE apg_accounts SET first_name=?,last_initial=?,updated_at=? WHERE id=? AND principal=? AND EXISTS(SELECT 1 FROM garage_profiles p JOIN customer_memberships m ON m.user_id=p.user_id AND m.customer_id=p.customer_id WHERE p.user_id=?)').bind(firstName,lastInitial,stamp,who.accountId||null,who.id,who.id),
      db.prepare('UPDATE customers SET display_name=? WHERE id=(SELECT customer_id FROM garage_profiles WHERE user_id=?) AND EXISTS(SELECT 1 FROM customer_memberships WHERE customer_memberships.customer_id=customers.id AND customer_memberships.user_id=?)').bind(display,who.id,who.id)
    ]);
    if(results.at(-1).meta.changes!==1)fail(403,'Your Garage access needs APG review.');
    return json(profilePayload(display));
  }
  if(p==='/api/garage/vehicles'&&m==='POST'){
    const d=await body(req);fields(d,['label','year','make','model','trim','engine','transmission','bodyStyle']);const label=text(d.label,160,true),details=vehicleDetails(d),cid=uuid(),vid=uuid(),stamp=now();
    const profile=await db.prepare('SELECT customer_id FROM garage_profiles WHERE user_id=?').bind(who.id).first();
    if(profile&&!await db.prepare('SELECT 1 AS ok FROM customer_memberships WHERE user_id=? AND customer_id=?').bind(who.id,profile.customer_id).first())fail(403,'Your Garage access needs APG review.');
    // A personal Garage container is separate from all existing shop customer
    // records. User-supplied names, VINs or labels never select another record.
    const results=await db.batch([
      db.prepare('INSERT INTO customers(id,display_name,created_at) SELECT ?,?,? WHERE NOT EXISTS(SELECT 1 FROM garage_profiles WHERE user_id=?)').bind(cid,signedInName(req,env,who)||'Customer',stamp,who.id),
      db.prepare('INSERT INTO garage_profiles(user_id,customer_id) SELECT ?,? WHERE NOT EXISTS(SELECT 1 FROM garage_profiles WHERE user_id=?)').bind(who.id,cid,who.id),
      db.prepare('INSERT INTO customer_memberships(user_id,customer_id) SELECT user_id,customer_id FROM garage_profiles WHERE user_id=? AND customer_id=? ON CONFLICT(user_id,customer_id) DO NOTHING').bind(who.id,cid),
      db.prepare('INSERT INTO vehicles(id,customer_id,label,year,make,model,trim,engine,transmission,body_style,created_at) SELECT ?,customer_id,?,?,?,?,?,?,?,?,? FROM garage_profiles WHERE user_id=? AND EXISTS(SELECT 1 FROM customer_memberships WHERE customer_memberships.user_id=garage_profiles.user_id AND customer_memberships.customer_id=garage_profiles.customer_id) AND (SELECT count(*) FROM vehicles WHERE vehicles.customer_id=garage_profiles.customer_id)<50').bind(vid,label,details.year,details.make,details.model,details.trim,details.engine,details.transmission,details.bodyStyle,stamp,who.id)
    ]);
    if(results.at(-1).meta.changes!==1)fail(409,'Your Garage has reached its 50-car limit. Contact APG for help.');
    return json(await enqueueBlueprintVehicle({id:vid,label,year:details.year,make:details.make,model:details.model,trim:details.trim,engine:details.engine,transmission:details.transmission,body_style:details.bodyStyle},env,ctx),201);
  }
  if(p==='/api/garage/setup'){
    if(m==='GET')return json(await setupState(db,who.id));
    if(m!=='POST')fail(405,'Unsupported setup operation.');
    const d=await body(req);fields(d,['displayName','vehicleLabel']);
    const displayName=text(d.displayName,120,true),vehicleLabel=text(d.vehicleLabel,160,true);
    const current=await setupState(db,who.id);
    if(current.status!=='not_requested')return json(current);
    // Unique user_id makes retries and simultaneous submissions idempotent.
    await db.prepare("INSERT INTO garage_setup_requests(id,user_id,account_email,display_name,vehicle_label,status,created_at) VALUES(?,?,?,?,?,'pending',?) ON CONFLICT(user_id) DO NOTHING")
      .bind(uuid(),who.id,who.email,displayName,vehicleLabel,now()).run();
    return json(await setupState(db,who.id),201);
  }
  if(!onboardingOwner(req,env))fail(403,'Only the approved APG owner can manage account linking.');
  if(p==='/api/owner/onboarding'&&m==='GET'){
    const view=url.searchParams.get('view')||'pending',rawOffset=url.searchParams.get('offset')||'0';
    if(!['pending','declined'].includes(view)||!/^\d{1,7}$/.test(rawOffset)||Number(rawOffset)>1000000)fail(400,'Invalid review page.');
    const offset=Number(rawOffset),requests=(await db.prepare('SELECT id,display_name,vehicle_label,status,revision,created_at FROM garage_setup_requests WHERE status=? ORDER BY created_at,id LIMIT 201 OFFSET ?').bind(view,offset).all()).results;
    const hasMore=requests.length>200;if(hasMore)requests.pop();
    const customers=(await db.prepare('SELECT customers.id,customers.display_name,customers.created_at,garage_profiles.user_id AS profile_user_id FROM customers LEFT JOIN garage_profiles ON garage_profiles.customer_id=customers.id ORDER BY customers.display_name,customers.id LIMIT 1000').all()).results;
    const vehicles=(await db.prepare('SELECT customer_id,label FROM vehicles ORDER BY created_at,id').all()).results;
    for(const r of requests){r.display_name=shortCustomerName(r.display_name)||'Customer';r.requestReference=requestReference(r.id);}
    for(const c of customers){c.display_name=customerLookupLabel(c,env);delete c.profile_user_id;c.vehicles=vehicles.filter(v=>v.customer_id===c.id).map(v=>v.label);}
    return json({requests,customers,nextOffset:hasMore?offset+200:null,offset,view});
  }
  const approve=p.match(/^\/api\/owner\/onboarding\/([a-f0-9-]{36})\/approve$/);
  if(approve&&m==='POST'){
    const d=await body(req);fields(d,['mode','customerId','verified','expectedRevision']);
    if(d.verified!==true || !['new','existing'].includes(d.mode))fail(400,'Verify the customer and vehicle before linking this account.');
    if(d.mode==='new' && d.customerId!==undefined)fail(400,'New customers cannot select an existing account.');
    const request=await db.prepare('SELECT * FROM garage_setup_requests WHERE id=?').bind(approve[1]).first();
    if(!request)fail(404,'Setup request not found.');
    if(!Number.isSafeInteger(d.expectedRevision)||d.expectedRevision!==request.revision)fail(409,'This request changed. Refresh before reviewing it.');
    if(request.status!=='pending')fail(409,'This request has already been reviewed.');
    const cid=d.mode==='existing'?text(d.customerId,36,true):uuid();
    if(d.mode==='existing'&&!await db.prepare('SELECT id FROM customers WHERE id=?').bind(cid).first())fail(404,'Customer not found.');
    const stamp=now(),statements=[];
    // All mutations are conditional on pending and execute in one atomic D1
    // batch. A competing approval cannot create a second customer or grant.
    if(d.mode==='new'){
      statements.push(db.prepare("INSERT INTO customers(id,display_name,created_at) SELECT ?,?,? WHERE EXISTS(SELECT 1 FROM garage_setup_requests WHERE id=? AND status='pending' AND revision=?)").bind(cid,request.display_name,stamp,request.id,request.revision));
      statements.push(db.prepare("INSERT INTO vehicles(id,customer_id,label,created_at) SELECT ?,?,?,? WHERE EXISTS(SELECT 1 FROM garage_setup_requests WHERE id=? AND status='pending' AND revision=?)").bind(uuid(),cid,request.vehicle_label,stamp,request.id,request.revision));
    }
    statements.push(db.prepare("INSERT INTO customer_memberships(user_id,customer_id) SELECT ?,? WHERE EXISTS(SELECT 1 FROM garage_setup_requests WHERE id=? AND status='pending' AND revision=?) ON CONFLICT(user_id,customer_id) DO NOTHING").bind(request.user_id,cid,request.id,request.revision));
    statements.push(db.prepare("INSERT INTO garage_setup_reviews(id,request_id,owner_id,customer_id,decision,revision,created_at) SELECT ?,?,?,?,'approved',?,? WHERE EXISTS(SELECT 1 FROM garage_setup_requests WHERE id=? AND status='pending' AND revision=?)").bind(uuid(),request.id,who.id,cid,request.revision,stamp,request.id,request.revision));
    statements.push(db.prepare("UPDATE garage_setup_requests SET status='approved',reviewed_at=?,reviewed_by=?,customer_id=? WHERE id=? AND status='pending' AND revision=?").bind(stamp,who.id,cid,request.id,request.revision));
    const results=await db.batch(statements);
    if(results.at(-1).meta.changes!==1)fail(409,'This request has already been reviewed.');
    if(d.mode==='new')await enqueueBlueprintVehicle({label:request.vehicle_label},env,ctx);
    return json({status:'approved'});
  }
  const change=p.match(/^\/api\/owner\/onboarding\/([a-f0-9-]{36})\/(decline|reopen)$/);
  if(change&&m==='POST'){
    const d=await body(req);fields(d,['expectedRevision']);
    if(!Number.isSafeInteger(d.expectedRevision)||d.expectedRevision<1)fail(400,'A current request revision is required.');
    const reopen=change[2]==='reopen',required=reopen?'declined':'pending',decision=reopen?'reopened':'declined',stamp=now();
    const statements=[db.prepare("INSERT INTO garage_setup_reviews(id,request_id,owner_id,customer_id,decision,revision,created_at) SELECT ?,id,?,NULL,?,revision,? FROM garage_setup_requests WHERE id=? AND status=? AND revision=?").bind(uuid(),who.id,decision,stamp,change[1],required,d.expectedRevision)];
    statements.push(reopen?
      db.prepare("UPDATE garage_setup_requests SET status='pending',revision=revision+1,reviewed_at=NULL,reviewed_by=NULL WHERE id=? AND status='declined' AND revision=?").bind(change[1],d.expectedRevision):
      db.prepare("UPDATE garage_setup_requests SET status='declined',reviewed_at=?,reviewed_by=? WHERE id=? AND status='pending' AND revision=?").bind(stamp,who.id,change[1],d.expectedRevision));
    const results=await db.batch(statements);
    if(results.at(-1).meta.changes!==1)fail(409,'This request changed. Refresh before reviewing it.');
    return json({status:reopen?'pending':'declined'});
  }
  fail(405,'Unsupported setup operation.');
}
