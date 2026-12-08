import {body,fail,identity,json,now} from './api.mjs';
import {afterHours,randomCode,requireOrigin,secretHash} from './auth-api.mjs';
import {sourcedMachineModelImports} from './car-model-machine-imports.mjs';
import {importReviewedCarModel,reviewedCarModelReady} from './car-model-storage.mjs';
import {createIntake,directorySql,directoryItem} from './desk-api.mjs';

const machineImportLimit = 95 * 1024 * 1024;
const machineModelImports = new Map(sourcedMachineModelImports.map(model => [model.id, model]));

async function machineApi(req,env,ctx){
  const path=new URL(req.url).pathname,db=env.DB;
  if(!db)fail(503,'Local sync is temporarily unavailable.');
  if(path==='/api/owner/machine'){
    const who=identity(req);
    if(!who)fail(401,'Sign in with your APG account.');
    if(who.id!==env.APG_OWNER_ID)fail(403,'Owner access required.');
    const row=await db.prepare('SELECT * FROM apg_machine WHERE id=1').first();
    if(req.method==='GET')return json({paired:!!row?.token_hash,lastSync:row?.last_sync||null,awaitingPair:!!row?.pair_hash&&row.expires_at>now()});
    if(req.method!=='POST')fail(405,'Unsupported pairing operation.');
    requireOrigin(req);const d=await body(req);
    if(d.action==='revoke'){await db.prepare('DELETE FROM apg_machine WHERE id=1').run();return json({ok:true});}
    if(d.action!=='pair')fail(400,'Choose pair or revoke.');
    const code=randomCode(24),expires=afterHours(1);
    await db.prepare('INSERT INTO apg_machine(id,pair_hash,expires_at) VALUES(1,?,?) ON CONFLICT(id) DO UPDATE SET pair_hash=excluded.pair_hash,expires_at=excluded.expires_at').bind(await secretHash(code),expires).run();
    return json({code,expires});
  }
  if(path==='/api/machine/pair'&&req.method==='POST'){
    const d=await body(req,1200);
    if(!/^[a-f0-9]{48}$/.test(d?.code||''))fail(403,'Invalid machine pairing code.');
    const token=randomCode(32),result=await db.prepare('UPDATE apg_machine SET token_hash=?,pair_hash=NULL,expires_at=NULL,last_sync=NULL WHERE id=1 AND pair_hash=? AND expires_at>?').bind(await secretHash(token),await secretHash(d.code),now()).run();
    if(!result.meta.changes)fail(403,'The machine code is invalid or expired.');
    return json({token});
  }
  const token=(req.headers.get('authorization')||'').match(/^Bearer ([a-f0-9]{64})$/)?.[1];
  if(!token||!await db.prepare('SELECT id FROM apg_machine WHERE id=1 AND token_hash=?').bind(await secretHash(token)).first())fail(401,'Pair this machine with APG.');
  const modelPath = path.match(/^\/api\/machine\/models\/([a-z0-9-]{1,98})\.glb$/);
  if(modelPath){
    if(req.method!=='PUT'&&req.method!=='HEAD')fail(405,'Only reviewed model transfers and receipt checks are supported.');
    const model=machineModelImports.get(modelPath[1]);
    if(!model)fail(404,'Model not approved for machine upload.');
    if(model.size>machineImportLimit)fail(413,'Model exceeds the machine upload limit.');
    if(req.method==='HEAD')return await reviewedCarModelReady(env,model);
    return await importReviewedCarModel(req,env,model);
  }
  if(path==='/api/machine/status'&&req.method==='GET')return json({paired:true});
  if(path==='/api/machine/accounts'&&req.method==='GET'){
    const offset=new URL(req.url).searchParams.get('offset')||'0';if(!/^\d{1,7}$/.test(offset))fail(400,'Invalid page.');
    const rows=(await db.prepare(directorySql).bind('all','all','',Number(offset)).all()).results;
    return json({accounts:rows.slice(0,50).map(directoryItem),nextOffset:rows.length>50?Number(offset)+50:null});
  }
  if(path==='/api/machine/intakes'&&req.method==='POST'){
    const result=await createIntake(db,await body(req),ctx);return json(result,result.alreadyExists?200:201);
  }
  if(path==='/api/machine/checkin'&&req.method==='POST'){
    await db.prepare('UPDATE apg_machine SET last_sync=? WHERE id=1 AND token_hash=?').bind(now(),await secretHash(token)).run();return json({ok:true});
  }
  fail(404,'Machine operation not found.');
}
export {machineApi};
