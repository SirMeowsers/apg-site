import {MERCEDES_PAINTS,mercedesPaintHex} from './mercedes-paint-catalog.mjs';
import {builtinBlueprintFor,isMercedesPaintVehicle} from './blueprint-builtins.mjs';
import {vehiclesWithSelectedDrawings,vehicleWithDrawings,validateMapFrames,storedMapPoints} from './blueprint-vehicles.mjs';
import {enqueueBlueprintVehicle} from './blueprint-finder.mjs';
import {workMapParts,workMapLimits} from './work-map-parts.mjs';
import {customerLookupLabel} from './onboarding-api.mjs';
import {identity,body,text,fail,json,uuid,now} from './api.mjs';
// Shares existing server identity, bounded JSON and HttpError helpers.
function allShopCustomers(req,env) {
  const who=identity(req);
  return !!who && ((!!env.APG_OWNER_ID && who.id===env.APG_OWNER_ID) || who.shopWork===true);
}
function customerStaff(req,env){
  const who=identity(req);if(!who)return null;
  if(allShopCustomers(req,env))return who;
  try {const ids=JSON.parse(env.APG_CUSTOMER_STAFF_IDS||'[]');return Array.isArray(ids)&&ids.includes(who.id)?who:null;}catch{return null;}
}
async function mayManage(req,env,customer){
  const who=customerStaff(req,env);if(!who)return false;
  if(allShopCustomers(req,env))return true;
  return !!await env.DB.prepare('SELECT 1 AS ok FROM staff_customer_access WHERE user_id=? AND customer_id=?').bind(who.id,customer).first();
}
function privateAuth(req,env,write=false){const who=identity(req);if(!who)fail(401,'Sign in to your Garage.');if(!env.DB)fail(503,'Customer Garage is not connected.');if(write&&(req.headers.get('origin')!==new URL(req.url).origin||req.headers.get('sec-fetch-site')==='cross-site'))fail(403,'Same-origin request required.');return who;}
const serviceAreas=['engine','cooling','front_suspension','rear_suspension','brakes','transmission','electrical','body','general'];
async function recordExtras(d,existing,db,vehicle){
  const area=d.service_area??existing?.service_area??'general';
  const rawMiles=d.mileage===undefined?existing?.mileage:d.mileage;
  const miles=rawMiles===null||rawMiles===undefined||rawMiles===''?null:rawMiles;
  if(!serviceAreas.includes(area)||miles!==null&&(!Number.isSafeInteger(miles)||miles<0||miles>9999999))fail(400,'Choose a service area and valid mileage.');
  let invoice=existing?.invoice_snapshot||null;
  if(d.share_invoice_id==='')invoice=null;
  else if(d.share_invoice_id!==undefined){
    const selected=text(d.share_invoice_id,36,true);
    const row=await db.prepare('SELECT id,invoice_date,calculation_json,revision,status,issued_at FROM invoice_drafts WHERE id=? AND vehicle_id=?').bind(selected,vehicle).first();
    if(!row)fail(400,'Choose an invoice for this vehicle.');
    const amount=JSON.parse(row.calculation_json);
    invoice=JSON.stringify({ref:row.id.slice(-8).toUpperCase(),date:row.invoice_date,revision:row.revision,status:row.status,issuedAt:row.issued_at,currency:amount.currency,items:amount.items.map(i=>({description:i.description,quantity:i.quantity,totalCents:i.line_total_cents})),subtotalCents:amount.subtotal_cents,taxCents:amount.tax_cents,totalCents:amount.total_cents});
  }
  return {area,miles,invoice};
}
const serviceWorkStatuses=['planned','in_progress','completed'];
const mapPointId = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
function serializeMapPoints(points,frame,previous) {
  if (!Array.isArray(points) || points.length > workMapLimits.points) fail(400, 'A visit can contain up to '+workMapLimits.points+' component symbols.');
  const seen = new Set();
  const coordinate = value => {
    if (!Number.isFinite(value) || value < 0 || value > 100) fail(400, 'Place each symbol inside the diagram.');
    return Math.round(value * 10) / 10;
  };
  return JSON.stringify(points.map(point => {
    if (!point || typeof point.id !== 'string' || !mapPointId.test(point.id) || seen.has(point.id.toLowerCase()) ||
        typeof point.part !== 'string' || !Object.hasOwn(workMapParts, point.part)) fail(400, 'Choose a valid component symbol.');
    const id = point.id.toLowerCase();
    seen.add(id);
    // Older clients omit progress; only an explicit null resets a saved override.
    const status=point.status===undefined ? previous.get(id)?.status : point.status;
    if (status!=null && !serviceWorkStatuses.includes(status)) fail(400,'Choose a valid component work status.');
    return {id,...frame(point), part: point.part, x: coordinate(point.x), y: coordinate(point.y), ...(status!=null ? {status} : {}),
      description: text(point.description, workMapLimits.description, true), staff_notes: text(point.staff_notes ?? '', workMapLimits.notes)};
  }));
}

function customerServiceRecord({invoice_snapshot, map_points, ...record}) {
  const points = JSON.parse(map_points).map(({id,part,x,y,description,view,drawing,status})=>({
    id,part,x,y,description,...(view && drawing ? {view,drawing} : {}),...(serviceWorkStatuses.includes(status) ? {status} : {})
  }));
  return {...record, map_points: points, invoice: invoice_snapshot ? JSON.parse(invoice_snapshot) : null};
}

async function readServiceVisit(req, env, vehicle, existing) {
  const data = await body(req, 220000);
  if (!data || !serviceWorkStatuses.includes(data.status) || !/^\d{4}-\d{2}-\d{2}$/.test(data.service_date) || Number.isNaN(Date.parse(data.service_date))) fail(400, 'Invalid date or work status.');
  const extra = await recordExtras(data, existing, env.DB, vehicle);
  let points=null;
  if (data.map_points!==undefined) {
    const previous=new Map(storedMapPoints(existing).map(point=>[point.id.toLowerCase(),point]));
    const frame=await validateMapFrames(data.map_points,env,vehicle,previous);
    points=serializeMapPoints(data.map_points,frame,previous);
  }
  if (existing && (points !== null || data.expected_revision !== undefined) &&
      (!Number.isSafeInteger(data.expected_revision) || data.expected_revision < 1)) fail(400, 'Reopen this visit before saving map changes.');
  const hasPoints = (points ?? existing?.map_points ?? '[]') !== '[]';
  const fields = {title: text(data.title,120,true), customer_summary: text(data.customer_summary ?? '',5000,!hasPoints), staff_notes: text(data.staff_notes || '',5000),
    status: data.status, service_date: data.service_date, service_area: extra.area, mileage: extra.miles, invoice_snapshot: extra.invoice};
  return {data, fields, points};
}

const exteriorIssueTypes=new Set(['dent','scratch','leak','rust','cracked','electrical_fault']);
function exteriorIssue(input,id){
  if(!input || input.id!==id || typeof input.part!=='string' ||
    !(exteriorIssueTypes.has(input.part)||Object.hasOwn(workMapParts,input.part)))fail(400,'Choose a valid issue icon.');
  const vector=(values,limit)=>Array.isArray(values)&&values.length===3&&values.every(n=>Number.isFinite(n)&&Math.abs(n)<=limit);
  if(!vector(input.position,1000)||!vector(input.normal,1.01))fail(400,'Place the icon on the vehicle.');
  const length=Math.hypot(...input.normal);
  if(Math.abs(1-length)>.05)fail(400,'Choose a point on the vehicle surface.');
  return {id,part:input.part,position:input.position,normal:input.normal.map(n=>n/length),
    description:text(input.description??'',workMapLimits.description)};
}

const mercedesPaintByCode=new Map(MERCEDES_PAINTS.map(paint=>[paint.code,paint]));

// Store a factory code or a legacy custom hex in the existing nullable paint column.
// Codes remain distinct even when catalog swatches share an on-screen color.
function exteriorPaintFields(stored,vehicle) {
  if (stored?.startsWith('DB:')) {
    const code=stored.slice(3);
    const chip=mercedesPaintByCode.get(code);
    return {paint_code:code,paint:chip ? mercedesPaintHex(chip,vehicle) : null};
  }
  return {paint_code:null,paint:stored ?? null};
}

function readExteriorPaint(data) {
  if (data.paint_code != null) {
    if (!mercedesPaintByCode.has(data.paint_code)) fail(400,'Choose a paint code from the Mercedes-Benz catalog.');
    return 'DB:'+data.paint_code;
  }
  if (data.paint === null || (data.paint_code === null && data.paint === undefined)) return null;
  if (typeof data.paint !== 'string' || !/^#[a-fA-F0-9]{6}$/.test(data.paint)) fail(400,'Choose a valid paint color.');
  return data.paint.toLowerCase();
}

// The complete exterior is one revisioned document. Every issue operation edits only
// its own ID, and a conditional write prevents concurrent edits from clobbering it.
async function vehicleExteriorApi(req,env,who,vehicleId,issueId){
  const vehicle=await env.DB.prepare('SELECT id,customer_id,label,make,model,year,body_style FROM vehicles WHERE id=?').bind(vehicleId).first();
  if(!vehicle)fail(404,'Vehicle not found.');
  const membership=await env.DB.prepare('SELECT 1 AS ok FROM customer_memberships WHERE user_id=? AND customer_id=?').bind(who.id,vehicle.customer_id).first();
  if(!membership && !await mayManage(req,env,vehicle.customer_id))fail(404,'Vehicle not found.');
  if(!isMercedesPaintVehicle(vehicle))fail(404,'No Mercedes-Benz paint catalog for this vehicle.');
  if(issueId && builtinBlueprintFor(vehicle)?.key!=='w202-c280-dimensions')fail(404,'No exterior model for this vehicle.');
  const row=await env.DB.prepare('SELECT revision,paint,issues_json FROM vehicle_exteriors WHERE vehicle_id=?').bind(vehicleId).first();
  const current={revision:row?.revision??0,...exteriorPaintFields(row?.paint,vehicle),issues:row?JSON.parse(row.issues_json):[]};
  if(!issueId && req.method==='GET')return json(current);
  const paintChange=!issueId && req.method==='PATCH';
  const upsert=issueId && req.method==='PUT',remove=issueId && req.method==='DELETE';
  if(!(paintChange||upsert||remove))fail(405,'Unsupported exterior operation.');
  if(issueId && !mapPointId.test(issueId))fail(400,'Invalid issue ID.');
  const d=await body(req,8192);
  if(!d || !Number.isSafeInteger(d.expected_revision)||d.expected_revision<0)fail(400,'A saved exterior revision is required.');
  if(current.revision!==d.expected_revision)fail(409,'The exterior changed. Reload the latest edit.');
  let paint=row?.paint??null,issues=current.issues;
  if(paintChange){
    paint=readExteriorPaint(d);
  }else if(remove){
    issues=issues.filter(issue=>issue.id!==issueId);
  }else{
    const issue=exteriorIssue(d.issue,issueId);
    const index=issues.findIndex(item=>item.id===issueId);
    if(index<0 && issues.length>=40)fail(400,'A vehicle can hold up to 40 issue icons.');
    issues=[...issues];
    if(index<0)issues.push(issue);
    else issues[index]=issue;
  }
  const encoded=JSON.stringify(issues);
  if(paint===(row?.paint??null) && encoded===(row?.issues_json??'[]'))return json(current);
  const revision=current.revision+1;
  const result=await env.DB.prepare(`INSERT INTO vehicle_exteriors(vehicle_id,paint,issues_json,revision) VALUES(?,?,?,?)
    ON CONFLICT(vehicle_id) DO UPDATE SET paint=excluded.paint,issues_json=excluded.issues_json,revision=excluded.revision
    WHERE vehicle_exteriors.revision=?`).bind(vehicleId,paint,encoded,revision,current.revision).run();
  if(!result.meta.changes)fail(409,'The exterior changed. Reload the latest edit.');
  return json({revision,...exteriorPaintFields(paint,vehicle),issues});
}

export async function garageApi(req,env,ctx){const p=new URL(req.url).pathname,m=req.method,who=privateAuth(req,env,m!=='GET');
 if(p==='/api/garage'&&m==='GET'){const vehicles=(await env.DB.prepare('SELECT vehicles.id,vehicles.label,vehicles.year,vehicles.make,vehicles.model,vehicles.trim,vehicles.engine,vehicles.transmission,vehicles.body_style,vehicles.blueprint_key,vehicles.blueprint_revision FROM vehicles JOIN customer_memberships ON customer_memberships.customer_id=vehicles.customer_id WHERE customer_memberships.user_id=? ORDER BY vehicles.created_at').bind(who.id).all()).results;return json({vehicles:await vehiclesWithSelectedDrawings(vehicles,env,ctx)});}
 const exterior=p.match(/^\/api\/garage\/vehicles\/([a-f0-9-]{36})\/exterior(?:\/issues\/([a-f0-9-]{36}))?$/);
 if(exterior)return await vehicleExteriorApi(req,env,who,exterior[1],exterior[2]);
 const vehicle=p.match(/^\/api\/garage\/vehicles\/([a-f0-9-]{36})$/);
 if(vehicle&&m==='GET'){
   const row=await env.DB.prepare('SELECT vehicles.id,vehicles.customer_id,vehicles.label,vehicles.year,vehicles.make,vehicles.model,vehicles.trim,vehicles.engine,vehicles.transmission,vehicles.body_style,vehicles.blueprint_key,vehicles.blueprint_revision FROM vehicles JOIN customer_memberships ON customer_memberships.customer_id=vehicles.customer_id WHERE customer_memberships.user_id=? AND vehicles.id=?').bind(who.id,vehicle[1]).first();
   if(!row)fail(404,'Vehicle not found.');
   const {customer_id:customerId,...car}=row;
   const records=(await env.DB.prepare('SELECT id,title,customer_summary,status,service_date,updated_at,service_area,mileage,invoice_snapshot,map_points FROM service_records WHERE vehicle_id=? ORDER BY service_date DESC,updated_at DESC').bind(car.id).all()).results;
   return json({vehicle:await vehicleWithDrawings(car,records,env,ctx),records:records.map(customerServiceRecord),canEditWork:await mayManage(req,env,customerId)});
 }
 if(!p.startsWith('/api/staff/'))fail(405,'Customer accounts are read-only.');if(!customerStaff(req,env))fail(403,'Staff access not approved.');
 if(p==='/api/staff/customers'&&m==='GET'){const rows=allShopCustomers(req,env)?(await env.DB.prepare('SELECT customers.id,customers.display_name,garage_profiles.user_id AS profile_user_id FROM customers LEFT JOIN garage_profiles ON garage_profiles.customer_id=customers.id ORDER BY customers.display_name').all()).results:(await env.DB.prepare('SELECT customers.id,customers.display_name,garage_profiles.user_id AS profile_user_id FROM customers LEFT JOIN garage_profiles ON garage_profiles.customer_id=customers.id JOIN staff_customer_access ON staff_customer_access.customer_id=customers.id WHERE staff_customer_access.user_id=? ORDER BY customers.display_name').bind(who.id).all()).results;const vehicles=allShopCustomers(req,env)?(await env.DB.prepare('SELECT customer_id,label FROM vehicles ORDER BY created_at').all()).results:(await env.DB.prepare('SELECT vehicles.customer_id,vehicles.label FROM vehicles JOIN staff_customer_access ON staff_customer_access.customer_id=vehicles.customer_id WHERE staff_customer_access.user_id=? ORDER BY vehicles.created_at').bind(who.id).all()).results;return json({customers:rows.map(row=>({id:row.id,display_name:customerLookupLabel(row,env),vehicle_labels:vehicles.filter(v=>v.customer_id===row.id).map(v=>v.label)}))});}
 const customer=p.match(/^\/api\/staff\/customers\/([a-f0-9-]{36})\/vehicles$/);
 if(customer){if(!await mayManage(req,env,customer[1]))fail(404,'Customer not found.');if(!await env.DB.prepare('SELECT id FROM customers WHERE id=?').bind(customer[1]).first())fail(404,'Customer not found.');if(m==='GET'){const rows=(await env.DB.prepare('SELECT id,label,year,make,model,body_style,blueprint_key,blueprint_revision FROM vehicles WHERE customer_id=? ORDER BY created_at').bind(customer[1]).all()).results;return json({vehicles:await vehiclesWithSelectedDrawings(rows,env,ctx,{staff:true})});}if(m==='POST'){
   const d=await body(req),id=uuid(),label=text(d.label,160,true);
   await env.DB.prepare('INSERT INTO vehicles(id,customer_id,label,created_at) VALUES(?,?,?,?)').bind(id,customer[1],label,now()).run();
   const vehicle=await enqueueBlueprintVehicle({label},env,ctx,{staff:true});
   return json(vehicle.blueprint_identity?{id,blueprint_identity:vehicle.blueprint_identity}:{id},201);
 }}
 const records=p.match(/^\/api\/staff\/vehicles\/([a-f0-9-]{36})\/records$/);
 if (records) {
   const vehicle = await env.DB.prepare('SELECT id,customer_id,label,year,make,model,body_style,blueprint_key,blueprint_revision FROM vehicles WHERE id=?').bind(records[1]).first();
   if (!vehicle || !await mayManage(req,env,vehicle.customer_id)) fail(404,'Vehicle not found.');
   if (m === 'GET') {
     const rows = (await env.DB.prepare('SELECT * FROM service_records WHERE vehicle_id=? ORDER BY service_date DESC,updated_at DESC').bind(records[1]).all()).results;
     const {customer_id:customerId,...car}=vehicle;
     return json({customerId,vehicle:await vehicleWithDrawings(car,rows,env,ctx,{staff:true}),records: rows.map(row => ({...row, map_points: JSON.parse(row.map_points)}))});
   }
   if (m === 'POST') {
     const {data, fields, points} = await readServiceVisit(req, env, records[1], null);
     const id = data.request_id ?? uuid();
     if (typeof id !== 'string' || !mapPointId.test(id)) fail(400, 'Start a new service record and try again.');
     const map = points ?? '[]';
     const saved = await env.DB.prepare('INSERT INTO service_records(id,vehicle_id,updated_at,updated_by,title,customer_summary,staff_notes,status,service_date,service_area,mileage,invoice_snapshot,map_points) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(id) DO NOTHING')
       .bind(id, records[1], now(), who.id, ...Object.values(fields), map).run();
     if (saved.meta.changes) return json({id, revision: 1},201);
     const previous = await env.DB.prepare('SELECT * FROM service_records WHERE id=? AND vehicle_id=? AND updated_by=?').bind(id,records[1],who.id).first();
     if (previous && previous.map_points === map && Object.entries(fields).every(([key,value]) => previous[key] === value)) return json({id, revision: previous.revision});
     fail(409, 'This visit has already been saved. Reopen it from Service records.');
   }
 }
 const record=p.match(/^\/api\/staff\/records\/([a-f0-9-]{36})$/);
 if (record && m === 'PATCH') {
   const row = await env.DB.prepare('SELECT vehicles.customer_id,service_records.vehicle_id,service_records.service_area,service_records.mileage,service_records.invoice_snapshot,service_records.revision,service_records.map_points FROM service_records JOIN vehicles ON vehicles.id=service_records.vehicle_id WHERE service_records.id=?').bind(record[1]).first();
   if (!row || !await mayManage(req,env,row.customer_id)) fail(404,'Record not found.');
   const {data, fields, points} = await readServiceVisit(req,env,row.vehicle_id,row);
   const revision = data.expected_revision ?? row.revision;
   const saved = await env.DB.prepare('UPDATE service_records SET title=?,customer_summary=?,staff_notes=?,status=?,service_date=?,service_area=?,mileage=?,invoice_snapshot=?,map_points=COALESCE(?,map_points),updated_at=?,updated_by=?,revision=revision+1 WHERE id=? AND revision=?')
     .bind(...Object.values(fields),points,now(),who.id,record[1],revision).run();
   if (!saved.meta.changes) fail(409,'Another edit was saved first. Reopen this visit to see the latest version.');
   return json({id:record[1],revision:revision+1});
 }
 fail(404,'Not found.');
}

export {allShopCustomers,customerStaff,mayManage,privateAuth};
