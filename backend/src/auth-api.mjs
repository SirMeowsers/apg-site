import bcrypt from '../vendor/bcryptjs/bcrypt.cjs';
import {body,fail,json,now,uuid} from './api.mjs';

const COOKIE='__Host-apg_session';
const sessionDays=14;
const verifiedRequests=new WeakMap();
const hex=bytes=>Array.from(bytes,b=>b.toString(16).padStart(2,'0')).join('');
const randomCode=(size=24)=>hex(crypto.getRandomValues(new Uint8Array(size)));
const afterHours=hours=>new Date(Date.now()+hours*3600000).toISOString();
async function secretHash(value){return hex(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(value))));}
function cleanEmail(value){
  const email=typeof value==='string'?value.trim().toLowerCase():'';
  if(email.length>254||!/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(email))fail(400,'Enter a valid email address.');
  return email;
}
async function emailAccountRow(db,email){
  const exact=await db.prepare('SELECT * FROM apg_accounts WHERE email=?').bind(email).first();
  if(exact)return exact;
  const older=await db.prepare('SELECT * FROM apg_accounts WHERE email=? COLLATE NOCASE LIMIT 2').bind(email).all();
  if(older.results.length>1)fail(409,'This address needs an APG account review. Contact the shop.');
  return older.results[0]||null;
}
function requireOrigin(req){
  if(req.headers.get('origin')!==new URL(req.url).origin||req.headers.get('sec-fetch-site')==='cross-site')fail(403,'Open this form on the APG website.');
}
function cookieValue(req){
  const value=(req.headers.get('cookie')||'').split(';').map(s=>s.trim()).find(s=>s.startsWith(COOKIE+'='))?.slice(COOKIE.length+1);
  return /^[a-f0-9]{64}$/.test(value||'')?value:null;
}
async function visitor(req,env){
  const token=cookieValue(req);
  if(!token)return null;
  if(!env.DB)fail(503,'APG accounts are temporarily unavailable.');
  const row=await env.DB.prepare(`
    SELECT a.id AS accountId,a.principal AS id,a.email,a.first_name,a.last_initial,
      max(
        coalesce((SELECT max(CASE scope WHEN 'service' THEN 2 ELSE 1 END) FROM apg_desk_grants WHERE account_id=a.id),0),
        coalesce((SELECT max(CASE scope WHEN 'service' THEN 2 ELSE 1 END) FROM apg_desk_passes WHERE account_id=a.id AND revoked=0),0)
      ) AS staffLevel
    FROM apg_sessions s JOIN apg_accounts a ON a.id=s.account_id WHERE s.token_hash=? AND s.expires_at>?
  `).bind(await secretHash(token),now()).first();
  if(!row)return null;
  const {staffLevel,...account}=row;
  return {...account,desk:staffLevel>0,shopWork:staffLevel===2};
}
function deskAccess(req,env){
  const who=verifiedRequests.get(req);
  return !!who&&(who.id===env.APG_OWNER_ID||!!who.desk);
}
async function limitAuth(req,db,email,action){
  const start=Math.floor(Date.now()/900000),until=afterHours(0.5);
  const identifier=req.headers.get('cf-connecting-ip')||'shared';
  const keys=await Promise.all([secretHash(start+'|account|'+email),secretHash(start+'|visitor|'+identifier+'|'+action)]);
  const statements=[db.prepare('DELETE FROM apg_auth_limits WHERE expires_at<?').bind(now())];
  for(const key of keys)statements.push(db.prepare('INSERT INTO apg_auth_limits VALUES(?,1,?) ON CONFLICT(bucket) DO UPDATE SET count=count+1 RETURNING count').bind(key,until));
  const result=await db.batch(statements);
  if(result[1].results[0].count>30||result[2].results[0].count>120)fail(429,'Too many attempts. Please try again in 15 minutes.');
}
function validPassword(password,creating){
  if(typeof password!=='string'||!password||new TextEncoder().encode(password).length>72||(creating&&Array.from(password).length<12))fail(400,'Use a password of at least 12 characters and at most 72 bytes.');
}
function passwordDigest(password){
  const salt=bcrypt.encodeBase64(crypto.getRandomValues(new Uint8Array(16)),16);
  return bcrypt.hash(password,'$2b$11$'+salt);
}
const dummyPasswordHash='$2b$11$8JzNMluHyxZCuE317C6ucORXNlr.xM5s6jT8aiwVANZQAghNz4IT2';
function cookieResponse(data,token,age){
  const response=json(data);
  response.headers.set('set-cookie',COOKIE+'='+token+'; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age='+age);
  return response;
}
function insertSession(db,id,hash,tokenHash){
  return db.prepare('INSERT INTO apg_sessions(token_hash,account_id,expires_at) SELECT ?,id,? FROM apg_accounts WHERE id=? AND password_hash=?').bind(tokenHash,afterHours(24*sessionDays),id,hash);
}
async function startSession(db,id,hash,data={}){
  const token=randomCode(32);
  const result=await db.batch([
    db.prepare('DELETE FROM apg_sessions WHERE expires_at<=?').bind(now()),
    insertSession(db,id,hash,await secretHash(token))
  ]);
  if(result[1].meta.changes!==1)fail(409,'Your account changed. Please sign in again.');
  return cookieResponse({ok:true,...data},token,sessionDays*86400);
}
function newAccount(db,id,principal,email,hash,recovery,stamp,name={}){
  return db.prepare('INSERT INTO apg_accounts(id,principal,email,password_hash,recovery_hash,created_at,updated_at,first_name,last_initial) VALUES(?,?,?,?,?,?,?,?,?) ON CONFLICT DO NOTHING').bind(id,principal,email,hash,recovery,stamp,stamp,name.firstName||'',name.lastInitial||'');
}
function accountName(firstName,lastInitial){
  if(typeof firstName!=='string'||typeof lastInitial!=='string')fail(400,'Enter your first name and one letter for your last initial.');
  const first=firstName.normalize('NFC').trim().replace(/\s+/gu,' ');
  const initial=lastInitial.normalize('NFC').trim().replace(/\.$/u,'').toUpperCase();
  if(!first||first.length>60||first.includes('@')||/[\u0000-\u001f\u007f]/u.test(first)||!/^\p{L}$/u.test(initial))fail(400,'Enter your first name and one letter for your last initial.');
  return {firstName:first,lastInitial:initial};
}
const ownerPassWindow=48*60*60*1000;
function ownerPassHash(email,expires,code){
  return secretHash(JSON.stringify(['apg-owner-access-v1',email.trim().toLowerCase(),expires,code.trim().toLowerCase()]));
}
function validOwnerWindow(expires){
  if(typeof expires!=='string'||!/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{3})?Z$/.test(expires))return false;
  const timestamp=Date.parse(expires);
  if(!Number.isFinite(timestamp)||new Date(timestamp).toISOString()!==expires.replace(/(\d{2}:\d{2}:\d{2})Z$/,'$1.000Z'))return false;
  const remaining=timestamp-Date.now();
  return remaining>0&&remaining<=ownerPassWindow;
}
async function matchesOwnerPass(env,email,code){
  const configured=env.APG_OWNER_SETUP_HASH;
  if(typeof env.APG_OWNER_EMAIL!=='string'||env.APG_OWNER_EMAIL.trim().toLowerCase()!==email||
    typeof env.APG_OWNER_ID!=='string'||!env.APG_OWNER_ID.trim()||!validOwnerWindow(env.APG_OWNER_SETUP_EXPIRES)||
    typeof configured!=='string'||!/^[a-f0-9]{64}$/.test(configured))return false;
  const actual=await ownerPassHash(email,env.APG_OWNER_SETUP_EXPIRES,code);
  let different=0;
  for(let i=0;i<actual.length;i++)different|=actual.charCodeAt(i)^configured.charCodeAt(i);
  return different===0;
}
function readAccountCode(value){
  const code=typeof value==='string'?value.trim().toLowerCase():'';
  if(!/^[a-f0-9]{32,64}$/.test(code))fail(400,'Enter the full code from APG.');
  return code;
}
async function ownerPassTarget(db,owner,email,proof){
  if(await db.prepare('SELECT 1 FROM apg_owner_redemptions WHERE code_hash=?').bind(proof).first())fail(409,'This owner link has already been used. Sign in or request a new private owner link.');
  const [canonical,matching]=await Promise.all([
    db.prepare('SELECT id,principal,email FROM apg_accounts WHERE principal=?').bind(owner).first(),
    db.prepare('SELECT id,principal,email FROM apg_accounts WHERE email=? COLLATE NOCASE LIMIT 2').bind(email).all()
  ]);
  const emailAccount=matching.results[0];
  if(matching.results.length>1||canonical&&emailAccount&&canonical.id!==emailAccount.id)fail(409,'This email and the existing owner belong to separate APG accounts. Ask the site operator to verify the owner email and issue a new link.');
  return canonical||emailAccount;
}
async function useVerifiedOwnerPass(db,env,email,password,code,checkOnly=false){
  const proof=await secretHash(code),owner=env.APG_OWNER_ID;
  const target=await ownerPassTarget(db,owner,email,proof);
  if(checkOnly){
    if(!validOwnerWindow(env.APG_OWNER_SETUP_EXPIRES))fail(403,'This owner link has expired. Request a new private owner link.');
    return json({ready:true});
  }
  const id=target?.id||'apg_'+uuid();
  const recovery=randomCode(),token=randomCode(32);
  const [hash,recoveryHash,tokenHash]=await Promise.all([passwordDigest(password),secretHash(recovery),secretHash(token)]);
  if(!validOwnerWindow(env.APG_OWNER_SETUP_EXPIRES))fail(403,'This owner link has expired. Request a new private owner link.');
  const stamp=now(),expires=new Date(env.APG_OWNER_SETUP_EXPIRES).toISOString();
  const unused="NOT EXISTS(SELECT 1 FROM apg_owner_redemptions WHERE code_hash=?) AND strftime('%Y-%m-%dT%H:%M:%fZ','now') < ?";
  const permitted='EXISTS(SELECT 1 FROM apg_accounts WHERE id=? AND principal=? AND recovery_hash=?)';
  // The random recovery hash identifies this redemption, including inside a competing D1 batch.
  const guard=[id,owner,recoveryHash],ops=[];
  if(target){
    ops.push(db.prepare('UPDATE apg_accounts SET principal=?,email=?,password_hash=?,recovery_hash=?,claim_hash=NULL,claim_expires=NULL,updated_at=? WHERE id=? AND principal=? AND email=? AND '+unused+' AND NOT EXISTS(SELECT 1 FROM apg_accounts WHERE id<>? AND (principal=? OR email=? COLLATE NOCASE))')
      .bind(owner,email,hash,recoveryHash,stamp,id,target.principal,target.email,proof,expires,id,owner,email));
  }else{
    ops.push(db.prepare('INSERT INTO apg_accounts(id,principal,email,password_hash,recovery_hash,created_at,updated_at) SELECT ?,?,?,?,?,?,? WHERE '+unused+' ON CONFLICT DO NOTHING').bind(id,owner,email,hash,recoveryHash,stamp,stamp,proof,expires));
  }
  if(target&&target.principal!==owner){
    const old=target.principal;
    ops.push(
      db.prepare('INSERT INTO customer_memberships(user_id,customer_id) SELECT ?,customer_id FROM customer_memberships WHERE user_id=? AND '+permitted+' ON CONFLICT DO NOTHING').bind(owner,old,...guard),
      db.prepare('UPDATE garage_profiles SET user_id=? WHERE user_id=? AND NOT EXISTS(SELECT 1 FROM garage_profiles WHERE user_id=?) AND '+permitted).bind(owner,old,owner,...guard),
      db.prepare('UPDATE garage_setup_requests SET user_id=? WHERE user_id=? AND NOT EXISTS(SELECT 1 FROM garage_setup_requests WHERE user_id=?) AND '+permitted).bind(owner,old,owner,...guard)
    );
  }
  ops.push(
    db.prepare('DELETE FROM apg_sessions WHERE account_id=? AND '+permitted).bind(id,...guard),
    db.prepare('INSERT INTO apg_owner_redemptions(code_hash,owner_id,redeemed_at) SELECT ?,?,? WHERE '+permitted).bind(proof,owner,stamp,...guard),
    insertSession(db,id,hash,tokenHash)
  );
  const result=await db.batch(ops);
  if(result[0].meta.changes!==1)fail(409,'This owner link or account changed. Sign in or request a new private owner link.');
  return cookieResponse({ok:true,recoveryCode:recovery},token,sessionDays*86400);
}
async function authApi(req,env) {
  const path=new URL(req.url).pathname,db=env.DB;
  if(!db)fail(503,'APG accounts are temporarily unavailable.');
  if(req.method!=='POST')fail(405,'Use the APG account form.');
  requireOrigin(req);
  if(path==='/api/auth/logout'){
    const token=cookieValue(req);
    if(token)await db.prepare('DELETE FROM apg_sessions WHERE token_hash=?').bind(await secretHash(token)).run();
    return cookieResponse({ok:true},'',0);
  }
  const d=await body(req,2400),email=cleanEmail(d?.email),action=path.slice('/api/auth/'.length);
  if(!['login','register','claim','recover','owner','owner/check','transfer'].includes(action))fail(404,'Unknown account action.');
  const checkOnly=action==='owner/check';
  if(checkOnly){
    if(Object.keys(d).some(key=>key!=='email'&&key!=='code'))fail(400,'Enter the owner email and private code.');
  }else validPassword(d.password,action!=='login');
  await limitAuth(req,db,email,checkOnly?'owner':action);
  if(action==='owner'||checkOnly){
    const code=readAccountCode(d.code);
    if(!await matchesOwnerPass(env,email,code))fail(403,'Check your owner email and private code. If the link expired, request a new one from the site operator.');
    return useVerifiedOwnerPass(db,env,email,d.password,code,checkOnly);
  }
  const row=await emailAccountRow(db,email);
  if(action==='login'){
    const correct=await bcrypt.compare(d.password,row?.password_hash||dummyPasswordHash);
    if(!correct||!row?.password_hash)fail(401,'Check your APG email and password. You can also use a saved recovery code or a private activation code.');
    return startSession(db,row.id,row.password_hash);
  }
  const id='apg_'+uuid(),stamp=now();
  if(action==='register'){
    if(row)fail(409,'Use sign in, or activate your account with the code from APG.');
    const name=d.firstName===undefined&&d.lastInitial===undefined?{}:accountName(d.firstName,d.lastInitial);
    const recovery=randomCode(),hash=await passwordDigest(d.password);
    const made=await newAccount(db,id,id,email,hash,await secretHash(recovery),stamp,name).run();
    if(!made.meta.changes)fail(409,'This account already exists. Sign in or use your shop code.');
    return startSession(db,id,hash,{recoveryCode:recovery});
  }
  if(action==='transfer'){
    const previous=platformIdentity(req);
    if(!previous||previous.email.toLowerCase()!==email)fail(403,'Use the email from your previously verified Garage session.');
    if(row||await db.prepare('SELECT id FROM apg_accounts WHERE principal=?').bind(previous.id).first())fail(409,'An APG account already exists. Sign in, or ask APG to link your older records.');
    const recovery=randomCode(),hash=await passwordDigest(d.password);
    const made=await newAccount(db,id,previous.id,email,hash,await secretHash(recovery),stamp).run();
    if(!made.meta.changes)fail(409,'This account already exists. Sign in to APG.');
    return startSession(db,id,hash,{recoveryCode:recovery});
  }
  const code=readAccountCode(d.code);
  const proof=await secretHash(code);
  if(action==='claim'&&await matchesOwnerPass(env,email,code))return useVerifiedOwnerPass(db,env,email,d.password,code);
  if(action==='recover'||row?.claim_hash===proof){
    const reset=action==='recover',expected=reset?row?.recovery_hash:row?.claim_hash;
    if(!row||expected!==proof||(!reset&&(row.password_hash||row.claim_expires<=stamp)))fail(403,'The code is invalid or has expired.');
    const recovery=randomCode(),hash=await passwordDigest(d.password),recoveryHash=await secretHash(recovery);
    const condition=reset?'recovery_hash=?':'claim_hash=? AND password_hash IS NULL AND claim_expires>?';
    const args=reset?[proof]:[proof,stamp];
    const result=await db.batch([
      db.prepare('UPDATE apg_accounts SET password_hash=?,recovery_hash=?,claim_hash=NULL,claim_expires=NULL,updated_at=? WHERE id=? AND '+condition).bind(hash,recoveryHash,stamp,row.id,...args),
      db.prepare('DELETE FROM apg_sessions WHERE account_id=? AND EXISTS(SELECT 1 FROM apg_accounts WHERE id=? AND recovery_hash=?)').bind(row.id,row.id,recoveryHash)
    ]);
    if(!result[0].meta.changes)fail(409,'This code has already been used. Sign in or ask APG for a new code.');
    return startSession(db,row.id,hash,{recoveryCode:recovery});
  }
  const walk=await db.prepare('SELECT id,customer_id,first_name,last_initial,phone FROM apg_walkins WHERE email=? AND claim_hash=? AND expires_at>? AND linked_at IS NULL').bind(email,proof,stamp).first();
  if(walk){
    if(!row?.password_hash||!await bcrypt.compare(d.password,row.password_hash))fail(401,'Enter the current password for this APG account.');
    const condition='SELECT 1 FROM apg_walkins WHERE id=? AND claim_hash=? AND linked_at IS NULL AND expires_at>?';
    const args=[walk.id,proof,now()];
    const result=await db.batch([
      db.prepare('INSERT INTO customer_memberships(user_id,customer_id) SELECT ?,? WHERE EXISTS('+condition+') ON CONFLICT DO NOTHING').bind(row.principal,walk.customer_id,...args),
      db.prepare("UPDATE apg_accounts SET first_name=?,last_initial=?,phone=?,updated_at=? WHERE id=? AND EXISTS("+condition+")").bind(walk.first_name,walk.last_initial,walk.phone,stamp,row.id,...args),
      db.prepare('UPDATE apg_walkins SET linked_at=?,claim_hash=NULL WHERE id=? AND claim_hash=? AND linked_at IS NULL AND expires_at>?').bind(stamp,...args)
    ]);
    if(!result[2].meta.changes)fail(409,'This code changed. Ask the shop for another code.');
    return startSession(db,row.id,row.password_hash);
  }
  const invite=await db.prepare('SELECT email FROM apg_desk_grants WHERE email=? AND claim_hash=? AND expires_at>? AND account_id IS NULL').bind(email,proof,stamp).first();
  const pass=await db.prepare('SELECT id FROM apg_desk_passes WHERE claim_hash=? AND expires_at>? AND account_id IS NULL AND revoked=0').bind(proof,stamp).first();
  if(!invite&&!pass)fail(403,'The code is invalid or has expired.');
  if(row&&!row.password_hash)fail(409,'Activate the client account with its original shop code first.');
  if(row&&!await bcrypt.compare(d.password,row.password_hash))fail(401,'Enter the current password for this APG account.');

  const acctId=row?.id||id,hash=row?.password_hash||await passwordDigest(d.password),recovery=row?null:randomCode();
  const ops=[];
  const condition=pass?'SELECT 1 FROM apg_desk_passes WHERE id=? AND claim_hash=? AND expires_at>? AND account_id IS NULL AND revoked=0':'SELECT 1 FROM apg_desk_grants WHERE email=? AND claim_hash=? AND expires_at>? AND account_id IS NULL';
  const target=pass?pass.id:email;
  if(!row)ops.push(db.prepare('INSERT INTO apg_accounts(id,principal,email,password_hash,recovery_hash,created_at,updated_at) SELECT ?,?,?,?,?,?,? WHERE EXISTS('+condition+') ON CONFLICT DO NOTHING').bind(id,id,email,hash,await secretHash(recovery),stamp,stamp,target,proof,stamp));
  const update=pass?'UPDATE apg_desk_passes SET account_id=?,claim_hash=NULL WHERE id=? AND revoked=0':'UPDATE apg_desk_grants SET account_id=?,claim_hash=NULL,expires_at=NULL WHERE email=?';
  ops.push(db.prepare(update+' AND claim_hash=? AND expires_at>? AND account_id IS NULL AND EXISTS(SELECT 1 FROM apg_accounts WHERE id=? AND email=? AND password_hash=?)').bind(acctId,target,proof,stamp,acctId,row?.email||email,hash));
  const result=await db.batch(ops);
  if(!result.at(-1).meta.changes)fail(409,'This invitation changed. Sign in or ask the owner for another code.');
  return startSession(db,acctId,hash,recovery?{recoveryCode:recovery}:{});
}
function platformIdentity(req){
  const id=req.headers.get('oai-authenticated-user-id'),email=req.headers.get('oai-authenticated-user-email');
  return id&&email?{id,email}:null;
}
export {authApi,visitor,deskAccess,verifiedRequests,platformIdentity,requireOrigin,cleanEmail,accountName,randomCode,secretHash,ownerPassHash,afterHours};
