import {enqueueBlueprintVehicle} from './blueprint-finder.mjs';
import {identity,body,text,fail,json,uuid,now} from './api.mjs';
import {cleanEmail,deskAccess,requireOrigin,randomCode,secretHash,afterHours} from './auth-api.mjs';
import {allShopCustomers,customerStaff} from './garage-api.mjs';
import {customerLookupLabel} from './onboarding-api.mjs';

const directorySql=`WITH directory AS (
  SELECT a.id,a.email,a.phone,a.first_name,a.last_initial,
    COALESCE(NULLIF(c.display_name,''),NULLIF(TRIM(a.first_name||' '||a.last_initial),''),a.email) AS display_name,
    CASE WHEN a.password_hash IS NULL THEN 'pending' ELSE 'active' END AS state,a.created_at,
    (SELECT json_group_array(v.label) FROM vehicles v JOIN customer_memberships m ON m.customer_id=v.customer_id WHERE m.user_id=a.principal) AS vehicles,
    (SELECT json_group_array(customer_id) FROM (
      SELECT m.customer_id FROM customer_memberships m WHERE m.user_id=a.principal
      UNION SELECT p.customer_id WHERE p.customer_id IS NOT NULL
    )) AS customer_ids
  FROM apg_accounts a LEFT JOIN garage_profiles p ON p.user_id=a.principal LEFT JOIN customers c ON c.id=p.customer_id
  UNION ALL
  SELECT 'walkin:'||w.id,w.email,w.phone,w.first_name,w.last_initial,w.first_name||' '||w.last_initial||'.',
    'pending',w.created_at,(SELECT json_group_array(v.label) FROM vehicles v WHERE v.customer_id=w.customer_id),json_array(w.customer_id)
  FROM apg_walkins w WHERE w.linked_at IS NULL
  UNION ALL
  SELECT 'legacy:'||c.id,COALESCE((SELECT account_email FROM garage_setup_requests WHERE customer_id=c.id AND status='approved' LIMIT 1),''),'','','',
    CASE WHEN c.display_name='' THEN 'Garage customer' ELSE c.display_name END,'legacy',c.created_at,
    (SELECT json_group_array(v.label) FROM vehicles v WHERE v.customer_id=c.id),json_array(c.id)
  FROM customers c WHERE NOT EXISTS(SELECT 1 FROM apg_walkins w WHERE w.customer_id=c.id) AND NOT EXISTS(SELECT 1 FROM garage_profiles p JOIN apg_accounts a ON a.principal=p.user_id WHERE p.customer_id=c.id)
) SELECT * FROM directory WHERE (?='all' OR state=?) AND instr(lower(display_name||' '||email||' '||phone||' '||vehicles),?)>0 ORDER BY lower(display_name),id LIMIT 51 OFFSET ?`;
function directoryItem(row){
  return {id:row.id,firstName:row.first_name,lastInitial:row.last_initial,displayName:row.display_name,email:row.email,phone:row.phone,state:row.state,vehicles:JSON.parse(row.vehicles||'[]'),createdAt:row.created_at};
}
async function directoryFiles(req,env,rows){
  const who=customerStaff(req,env);
  if(!who) return null;
  const ids=[...new Set(rows.flatMap(row=>JSON.parse(row.customer_ids)))];
  if(!ids.length) return null;
  const {results}=await env.DB.prepare(`SELECT c.id,c.display_name,p.user_id AS profile_user_id,
    (SELECT json_group_array(label) FROM (SELECT v.label FROM vehicles v WHERE v.customer_id=c.id ORDER BY v.created_at,v.id LIMIT 3)) AS vehicles
    FROM customers c LEFT JOIN garage_profiles p ON p.customer_id=c.id
    WHERE c.id IN (SELECT value FROM json_each(?))
      AND (?=1 OR EXISTS(SELECT 1 FROM staff_customer_access s WHERE s.user_id=? AND s.customer_id=c.id))`)
    .bind(JSON.stringify(ids),allShopCustomers(req,env)?1:0,who.id).all();
  return new Map(results.map(file=>[file.id,{id:file.id,name:customerLookupLabel(file,env),vehicles:JSON.parse(file.vehicles||'[]')}]));
}
async function createIntake(db,d,ctx){
  const email=cleanEmail(d?.email),first=text(d.firstName,60,true),initial=text(d.lastInitial,4,true).replace(/\.$/,'').toUpperCase(),phone=text(d.phone,40,true),vehicle=text(d.vehicle||'',160);
  if(!/^\p{L}$/u.test(initial)||first.includes('@'))fail(400,'Enter a first name and one letter for the last initial.');
  if(!/^[+()0-9.\s-]+$/.test(phone)||!/^\d{7,15}$/.test(phone.replace(/\D/g,'')))fail(400,'Enter a phone number including the area code.');
  if(!/^[a-f\d]{8}-[a-f\d]{4}-4[a-f\d]{3}-[89ab][a-f\d]{3}-[a-f\d]{12}$/i.test(d.requestId||''))fail(400,'Refresh the form and try again.');
  const id='apg_'+uuid(),cid=uuid(),stamp=now(),code=randomCode(16),expires=afterHours(24*7),display=first+' '+initial+'.';
  const fingerprint=await secretHash(JSON.stringify([email,first,initial,phone,vehicle,...(d.recordOnly===true?['record-only']:[])]));
  const oldReceipt=await db.prepare('SELECT payload_hash FROM apg_intakes WHERE request_id=?').bind(d.requestId).first();
  if(oldReceipt&&oldReceipt.payload_hash!==fingerprint)fail(409,'Start a new intake for a different client.');
  // Record-only intake never reserves a login email or creates a credential.
  // A customer independently registers; owner-reviewed history linking stays separate.
  if(d.recordOnly===true){
    const walkId=d.requestId;
    const ops=[
      db.prepare('INSERT INTO apg_intakes(request_id,payload_hash) VALUES(?,?) ON CONFLICT DO NOTHING').bind(walkId,fingerprint),
      db.prepare('INSERT INTO customers(id,display_name,created_at) SELECT ?,?,? WHERE EXISTS(SELECT 1 FROM apg_intakes WHERE request_id=? AND payload_hash=?) AND NOT EXISTS(SELECT 1 FROM apg_walkins WHERE id=?)').bind(cid,display,stamp,walkId,fingerprint,walkId),
      db.prepare('INSERT INTO apg_walkins(id,email,first_name,last_initial,phone,customer_id,vehicle,claim_hash,expires_at,created_at) SELECT ?,?,?,?,?,?,?,NULL,?,? WHERE EXISTS(SELECT 1 FROM customers WHERE id=?)').bind(walkId,email,first,initial,phone,cid,vehicle,stamp,stamp,cid)
    ];
    if(vehicle)ops.push(db.prepare('INSERT INTO vehicles(id,customer_id,label,created_at) SELECT ?,?,?,? WHERE EXISTS(SELECT 1 FROM customers WHERE id=?)').bind(uuid(),cid,vehicle,stamp,cid));
    const results=await db.batch(ops);
    const w=await db.prepare('SELECT * FROM apg_walkins WHERE id=?').bind(walkId).first();
    if(!w)fail(409,'Start a new intake and try again.');
    if(results[1].meta.changes&&vehicle)await enqueueBlueprintVehicle({label:vehicle},{DB:db},ctx);
    return {recordOnly:true,alreadyExists:!results[1].meta.changes,account:{id:'walkin:'+w.id,displayName:display,firstName:first,lastInitial:initial,email,phone,state:'pending',createdAt:w.created_at}};
  }
  const proof=await secretHash(code);
  const statements=[
    db.prepare('INSERT INTO apg_intakes(request_id,payload_hash) VALUES(?,?) ON CONFLICT DO NOTHING').bind(d.requestId,fingerprint),
    db.prepare('INSERT INTO apg_accounts(id,principal,email,first_name,last_initial,phone,claim_hash,claim_expires,created_at,updated_at) SELECT ?,?,?,?,?,?,?,?,?,? WHERE EXISTS(SELECT 1 FROM apg_intakes WHERE request_id=? AND payload_hash=?) ON CONFLICT(email) DO NOTHING').bind(id,id,email,first,initial,phone,proof,expires,stamp,stamp,d.requestId,fingerprint),
    db.prepare('INSERT INTO customers(id,display_name,created_at) SELECT ?,?,? WHERE EXISTS(SELECT 1 FROM apg_accounts WHERE id=?)').bind(cid,display,stamp,id),
    db.prepare('INSERT INTO garage_profiles(user_id,customer_id) SELECT ?,? WHERE EXISTS(SELECT 1 FROM apg_accounts WHERE id=?)').bind(id,cid,id),
    db.prepare('INSERT INTO customer_memberships(user_id,customer_id) SELECT ?,? WHERE EXISTS(SELECT 1 FROM apg_accounts WHERE id=?)').bind(id,cid,id)
  ];
  if(vehicle)statements.push(db.prepare('INSERT INTO vehicles(id,customer_id,label,created_at) SELECT ?,?,?,? WHERE EXISTS(SELECT 1 FROM apg_accounts WHERE id=?)').bind(uuid(),cid,vehicle,stamp,id));
  // A matching active email alone never gains access to a shop record. Save
  // the intake under its own customer ID and link it after in-person claim.
  const canOpen="EXISTS(SELECT 1 FROM apg_accounts WHERE email=? AND password_hash IS NOT NULL) AND EXISTS(SELECT 1 FROM apg_intakes WHERE request_id=? AND payload_hash=?) AND NOT EXISTS(SELECT 1 FROM apg_walkins WHERE id=? OR (email=? AND vehicle=? AND linked_at IS NULL))";
  const walkId=d.requestId;
  const walkArgs=[email,d.requestId,fingerprint,walkId,email,vehicle];
  const walkCid=uuid();
  statements.push(db.prepare('INSERT INTO customers(id,display_name,created_at) SELECT ?,?,? WHERE '+canOpen).bind(walkCid,display,stamp,...walkArgs));
  statements.push(db.prepare('INSERT INTO apg_walkins(id,email,first_name,last_initial,phone,customer_id,vehicle,claim_hash,expires_at,created_at) SELECT ?,?,?,?,?,?,?,?,?,? WHERE EXISTS(SELECT 1 FROM customers WHERE id=?)').bind(walkId,email,first,initial,phone,walkCid,vehicle,proof,expires,stamp,walkCid));
  if(vehicle)statements.push(db.prepare('INSERT INTO vehicles(id,customer_id,label,created_at) SELECT ?,?,?,? WHERE EXISTS(SELECT 1 FROM customers WHERE id=?)').bind(uuid(),walkCid,vehicle,stamp,walkCid));
  const result=await db.batch(statements);
  const saved=await db.prepare('SELECT id,first_name,last_initial,phone,email,created_at,password_hash IS NULL AS pending FROM apg_accounts WHERE email=?').bind(email).first();
  const receipt=await db.prepare('SELECT payload_hash FROM apg_intakes WHERE request_id=?').bind(d.requestId).first();
  if(!saved||receipt?.payload_hash!==fingerprint)fail(409,'Start a new intake and try again.');
  const w=await db.prepare('SELECT * FROM apg_walkins WHERE (id=? OR (email=? AND vehicle=? AND linked_at IS NULL)) ORDER BY (id=?) DESC,created_at DESC LIMIT 1').bind(walkId,email,vehicle,walkId).first();
  if(w&&!w.linked_at){
    const opened=w.customer_id===walkCid;
    if(opened&&vehicle)await enqueueBlueprintVehicle({label:vehicle},{DB:db},ctx);
    return {account:{id:'walkin:'+w.id,displayName:w.first_name+' '+w.last_initial+'.',firstName:w.first_name,lastInitial:w.last_initial,phone:w.phone,email:w.email,state:'pending',createdAt:w.created_at},...(opened?{claimCode:code,claimExpires:expires,needsLink:true}:{alreadyExists:true})};
  }
  const created=result[1].meta.changes===1;
  if(created&&vehicle)await enqueueBlueprintVehicle({label:vehicle},{DB:db},ctx);
  return {account:{id:saved.id,firstName:saved.first_name,lastInitial:saved.last_initial,email:saved.email,phone:saved.phone,displayName:saved.first_name+' '+saved.last_initial,state:saved.pending?'pending':'active',createdAt:saved.created_at},...(created?{claimCode:code,claimExpires:expires}:{alreadyExists:true})};
}
async function deskApi(req,env,ctx){
  const url=new URL(req.url),path=url.pathname,method=req.method,db=env.DB;
  if(!identity(req))fail(401,'Sign in with your APG account.');
  if(!db)fail(503,'The customer directory is temporarily unavailable.');
  if(method!=='GET')requireOrigin(req);
  if(path==='/api/owner/desk-invites'){
    if(identity(req).id!==env.APG_OWNER_ID)fail(403,'Owner access required.');
    if(method==='GET'){
      const staff=(await db.prepare("SELECT NULL AS id,'' AS label,email,account_id IS NOT NULL AS active,0 AS revoked,expires_at AS expires,scope FROM apg_desk_grants UNION ALL SELECT p.id,p.label,coalesce(a.email,''),p.account_id IS NOT NULL AND p.revoked=0,p.revoked,p.expires_at,p.scope FROM apg_desk_passes p LEFT JOIN apg_accounts a ON a.id=p.account_id ORDER BY label,email").all()).results;
      return json({staff:staff.map(r=>({...r,active:!!r.active,revoked:!!r.revoked}))});
    }
    const d=await body(req);
    if(!d||typeof d!=='object'||Array.isArray(d))fail(400,'Choose a staff pass.');
    const scope=d.scope===undefined&&method==='POST'?'desk':d.scope;
    if((method==='POST'||method==='PATCH')&&!['desk','service'].includes(scope))fail(400,'Choose front desk or shop records and billing.');
    if(method==='PATCH'){
      if(!!d.id===!!d.email||Object.keys(d).some(k=>!['id','email','scope'].includes(k)))fail(400,'Choose one staff pass or invited email.');
      const changed=d.id?
        await db.prepare('UPDATE apg_desk_passes SET scope=? WHERE id=? AND revoked=0').bind(scope,text(d.id,60,true)).run():
        await db.prepare('UPDATE apg_desk_grants SET scope=? WHERE email=?').bind(scope,cleanEmail(d.email)).run();
      if(!changed.meta.changes)fail(409,'This staff invitation is unavailable or revoked. Refresh the list.');
      return json({ok:true,scope});
    }
    if(method==='DELETE'&&d.id){
      await db.prepare('UPDATE apg_desk_passes SET revoked=1,claim_hash=NULL WHERE id=?').bind(text(d.id,60,true)).run();
      return json({ok:true});
    }
    if(method==='POST'&&d.label&&!d.email){
      const id=uuid(),label=text(d.label,80,true),code=randomCode(16),expires=afterHours(24*7);
      await db.prepare('INSERT INTO apg_desk_passes(id,label,claim_hash,expires_at,created_at,scope) VALUES(?,?,?,?,?,?)').bind(id,label,await secretHash(code),expires,now(),scope).run();
      return json({id,code,expires,scope},201);
    }
    const email=cleanEmail(d.email);
    if(method==='DELETE'){await db.prepare('DELETE FROM apg_desk_grants WHERE email=?').bind(email).run();return json({ok:true});}
    if(method!=='POST')fail(405,'Unsupported invitation action.');
    const code=randomCode(16),expires=afterHours(24*7);
    const saved=await db.prepare('INSERT INTO apg_desk_grants(email,claim_hash,expires_at,created_at,scope) VALUES(?,?,?,?,?) ON CONFLICT(email) DO UPDATE SET claim_hash=excluded.claim_hash,expires_at=excluded.expires_at,scope=coalesce(?,apg_desk_grants.scope) WHERE apg_desk_grants.account_id IS NULL RETURNING scope').bind(email,await secretHash(code),expires,now(),scope,d.scope??null).first();
    if(!saved)fail(409,'This account already has front-desk access.');
    return json({code,expires,scope:saved.scope},201);
  }
  if(!deskAccess(req,env))fail(403,'Ask the APG owner for front-desk access.');
  if(path==='/api/desk/accounts'&&method==='GET'){
    const state=url.searchParams.get('state')||'all',q=(url.searchParams.get('q')||'').trim().toLowerCase(),offset=url.searchParams.get('offset')||'0';
    if(!['all','active','pending','legacy'].includes(state)||q.length>254||!/^\d{1,7}$/.test(offset))fail(400,'Invalid directory search.');
    const rows=(await db.prepare(directorySql).bind(state,state,q,Number(offset)).all()).results,more=rows.length>50;
    const page=rows.slice(0,50),files=await directoryFiles(req,env,page);
    const accounts=page.map(row=>{
      const account=directoryItem(row);
      const linked=files ? JSON.parse(row.customer_ids).map(id=>files.get(id)).filter(Boolean) : [];
      if(linked.length) account.files=linked;
      return account;
    });
    return json({accounts,nextOffset:more?Number(offset)+50:null});
  }
  if(path==='/api/desk/accounts'&&method==='POST'){
    const result=await createIntake(db,await body(req),ctx);return json(result,result.alreadyExists?200:201);
  }
  const returning=path.match(/^\/api\/desk\/accounts\/walkin(?::|%3a)([a-f0-9-]{36})\/claim$/i);
  if(returning&&method==='POST'){
    const code=randomCode(16),expires=afterHours(24*7);
    const saved=await db.prepare('UPDATE apg_walkins SET claim_hash=?,expires_at=? WHERE id=? AND linked_at IS NULL').bind(await secretHash(code),expires,returning[1]).run();
    if(!saved.meta.changes)fail(409,'Only a pending walk-in can receive a replacement code.');
    return json({claimCode:code,claimExpires:expires});
  }
  const claim=path.match(/^\/api\/desk\/accounts\/(apg_[a-f0-9-]{36})\/claim$/);
  if(claim&&method==='POST'){
    const code=randomCode(16),expires=afterHours(24*7);
    const r=await db.prepare('UPDATE apg_accounts SET claim_hash=?,claim_expires=?,updated_at=? WHERE id=? AND password_hash IS NULL').bind(await secretHash(code),expires,now(),claim[1]).run();
    if(!r.meta.changes)fail(409,'Only an unclaimed client account can receive a replacement code.');
    return json({claimCode:code,claimExpires:expires});
  }
  fail(404,'Front desk action not found.');
}
async function installDeskPasses(env){
  if(!env.APG_INITIAL_STAFF_PASSES||!env.DB)return;
  const entries=JSON.parse(env.APG_INITIAL_STAFF_PASSES).filter(p=>p.expires>now()).slice(0,2);
  if(entries.length)await env.DB.batch(entries.map(p=>env.DB.prepare('INSERT INTO apg_desk_passes(id,label,claim_hash,expires_at,created_at) VALUES(?,?,?,?,?) ON CONFLICT(id) DO NOTHING').bind(p.id,p.label,p.hash,p.expires,now())));
}
export {deskApi,createIntake,directoryItem,directorySql,installDeskPasses};
