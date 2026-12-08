import {body,fail,json,text} from './api.mjs';
import {customerStaff,mayManage,privateAuth} from './garage-api.mjs';
import {blueprintIdentity} from './blueprint-identity.mjs';
import {isMislabeledS12Sheet} from './blueprint-providers.mjs';
import {builtinBlueprintFor,legacyBlueprintKey} from './blueprint-builtins.mjs';
import {bundledBlueprintViews,bundledBlueprintLibrary} from './blueprint-view-index.mjs';
import {approvedBlueprint,enrichBlueprintVehicles} from './blueprint-finder.mjs';

const storedDrawingId=/^bp-([a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12})$/;
const blueprintVehicleColumns='id,label,year,make,model,trim,engine,transmission,body_style,blueprint_key,blueprint_revision';
export function storedMapPoints(record) {
  const points=record?.map_points;
  return Array.isArray(points) ? points : JSON.parse(points || '[]');
}
const activeBundledDrawings=new Map(bundledBlueprintLibrary.map(art=>[art.key,art]));
async function approvedDrawingSelections(ids,db) {
  const found=new Map();
  for(let i=0;i<ids.length;i+=50) {
    const block=ids.slice(i,i+50);
    const rows=await db.prepare("SELECT id,identity_json,approved_json FROM blueprint_requests WHERE status='approved' AND approved_json IS NOT NULL AND identity_key NOT GLOB 'retired:*' AND id IN ("+block.map(()=>'?').join(',')+')').bind(...block).all();
    for(const row of rows.results)found.set('bp-'+row.id,row);
  }
  return found;
}
export async function vehiclesWithSelectedDrawings(vehicles,env,ctx,options={}) {
  const enriched=await enrichBlueprintVehicles(vehicles,env,ctx,options);
  const ids=[...new Set(vehicles.map(v=>storedDrawingId.exec(v.blueprint_key)?.[1]).filter(Boolean))];
  const selected=await approvedDrawingSelections(ids,env.DB);
  return enriched.map(vehicle=>{
    const key=vehicle.blueprint_key;
    if(!key)return vehicle;
    const row=selected.get(key);
    const blueprint=activeBundledDrawings.get(key) || (row && approvedBlueprint(row)) || null;
    const builtin=builtinBlueprintFor(vehicle);
    const automatic=vehicle.blueprint || activeBundledDrawings.get(builtin?.key) || null;
    return {...vehicle,blueprint,...(options.staff?{automatic_blueprint:automatic}:{})};
  });
}
export async function vehicleWithDrawings(vehicle,records,env,ctx,options) {
  const [enriched]=await vehiclesWithSelectedDrawings([vehicle],env,ctx,options);
  const ids=new Set();
  for(const record of records) for(const point of storedMapPoints(record)) {
    const match=storedDrawingId.exec(point.drawing);
    if(match && point.drawing!==enriched.blueprint?.key) ids.add(match[1]);
  }
  if(!ids.size) return enriched;
  const history=[],keys=[...ids];
  for(let i=0;i<keys.length;i+=50) {
    const batch=keys.slice(i,i+50);
    const rows=await env.DB.prepare('SELECT id,identity_key,approved_json FROM blueprint_requests WHERE approved_json IS NOT NULL AND id IN ('+batch.map(()=>'?').join(',')+')').bind(...batch).all();
    history.push(...rows.results.map(row=>approvedBlueprint(row)));
  }
  return {...enriched,blueprint_history:history};
}
export async function validateMapFrames(points,env,vehicleId,previous) {
  function savedFrame(point) {
    const before=previous.get(point.id.toLowerCase());
    return before?.drawing && before.view ? {view:before.view,drawing:before.drawing} : {};
  }
  if (!Array.isArray(points) || !points.some(p=>p && (p.view!==undefined || p.drawing!==undefined))) return savedFrame;
  const vehicle=await env.DB.prepare('SELECT '+blueprintVehicleColumns+' FROM vehicles WHERE id=?').bind(vehicleId).first();
  if(!vehicle)fail(404,'Vehicle not found.');
  const [current]=await vehiclesWithSelectedDrawings([vehicle],env);
  const art=current.blueprint || (!vehicle.blueprint_key && builtinBlueprintFor(vehicle));
  const views=current.blueprint?.views || bundledBlueprintViews[art?.key] || {};
  const legacy=legacyBlueprintKey(vehicle);
  return point=>{
    if(point.view===undefined && point.drawing===undefined)return savedFrame(point);
    const {view,drawing}=point;
    if(typeof view!=='string' || typeof drawing!=='string' || !['side','front','rear','top'].includes(view))fail(400,'Choose a view available for this vehicle.');
    const before=previous.get(point.id.toLowerCase());
    if(!(drawing==='schematic' && view==='side') && !(drawing===art?.key && Object.hasOwn(views,view)) &&
        !(before && (before.drawing||legacy)===drawing && (before.view||'side')===view))fail(400,'This drawing or view is unavailable for this vehicle. Reopen the service map.');
    return {view,drawing};
  };
}
export async function blueprintDetailsApi(req,env,ctx,id,staff) {
  const who=privateAuth(req,env,true);
  if(req.method!=='PATCH')fail(405,'Use the vehicle details form.');
  if(staff && !customerStaff(req,env))fail(403,'Staff access not approved.');
  const db=env.DB;
  const car=staff
    ? await db.prepare('SELECT '+blueprintVehicleColumns+',customer_id FROM vehicles WHERE id=?').bind(id).first()
    : await db.prepare('SELECT '+blueprintVehicleColumns+' FROM vehicles WHERE id=? AND customer_id IN (SELECT customer_id FROM customer_memberships WHERE user_id=?)').bind(id,who.id).first();
  if(!car || (staff && !await mayManage(req,env,car.customer_id)))fail(404,'Vehicle not found.');
  const data=await body(req,1800);
  if(!data || Array.isArray(data) || typeof data!=='object')fail(400,'Enter the vehicle details.');
  const hasKey=Object.hasOwn(data,'blueprintKey');
  if(!staff && (hasKey || Object.hasOwn(data,'expectedBlueprintRevision')))fail(403,'Only assigned staff can choose a blueprint.');
  if(Object.keys(data).some(key=>!['year','make','model','bodyStyle','blueprintKey','expectedBlueprintRevision'].includes(key)))fail(400,'Use only the vehicle identification and blueprint fields.');
  if(hasKey && (!Number.isSafeInteger(data.expectedBlueprintRevision) || data.expectedBlueprintRevision<0))fail(400,'Reopen the vehicle before choosing a drawing.');
  if(data.expectedBlueprintRevision!==undefined && data.expectedBlueprintRevision!==car.blueprint_revision)fail(409,'This vehicle has changed. Reopen it to see the latest details and drawing.');
  const editingIdentity=['year','make','model','bodyStyle'].some(field=>Object.hasOwn(data,field));
  if(!editingIdentity && !hasKey)fail(400,'Choose vehicle details or a drawing to save.');
  let {year,make,model,body_style:bodyStyle,label}=car;
  if(editingIdentity) {
    make=text(data.make,100,true);model=text(data.model,100,true);year=data.year;bodyStyle=data.bodyStyle||'unknown';
    if(!Number.isInteger(year) || !['unknown','sedan','coupe','hatchback','roadster','wagon','suv','truck','van'].includes(bodyStyle) ||
       !blueprintIdentity({year,make,model,body_style:bodyStyle}))fail(400,'Enter the vehicle year, make and model, and choose its body style.');
  }
  const key=hasKey?(data.blueprintKey===''?null:data.blueprintKey):car.blueprint_key;
  if(key!==null && (typeof key!=='string' || key.length>64))fail(400,'Choose a drawing from the blueprint library.');
  const identityChanged=car.year!==year || car.make!==make || car.model!==model || car.body_style!==bodyStyle;
  const selectionChanged=key!==car.blueprint_key;
  let chosenRow=null;
  if(key && key!=='schematic' && (hasKey || identityChanged)) {
    const stored=storedDrawingId.exec(key);
    if(stored)chosenRow=(await approvedDrawingSelections([stored[1]],db)).get(key);
    if(!activeBundledDrawings.has(key) && !chosenRow)fail(400,'This drawing is unavailable. Choose an active drawing from the library.');
    const target=blueprintIdentity({label,year,make,model,body_style:bodyStyle});
    const sheet=chosenRow && JSON.parse(chosenRow.identity_json);
    const s12Hatch=key==='s12-hatch' || (sheet?.chassis==='S12' && sheet.bodyStyle==='hatchback') ||
      (chosenRow && isMislabeledS12Sheet(JSON.parse(chosenRow.approved_json).sourceUrl));
    if(target?.chassis==='S12' && target.bodyStyle==='coupe' && s12Hatch)fail(400,'That drawing shows the S12 hatchback. Choose a notchback drawing or the general diagram.');
  }
  const updatedRecords=[];
  if(identityChanged || selectionChanged) {
    if(identityChanged) {
      const old=blueprintIdentity(car);
      const oldName=car.year && car.make && car.model?[car.year,car.make,car.model]:old && [old.year,old.make,old.model];
      if(oldName && label.trim().toLowerCase()===oldName.join(' ').toLowerCase()) label=[year,make,model].join(' ');
    }
    const match='id=? AND blueprint_revision=?'+(chosenRow?" AND EXISTS(SELECT 1 FROM blueprint_requests WHERE id=? AND status='approved' AND approved_json IS NOT NULL AND identity_key NOT GLOB 'retired:*')":'');
    const args=[id,car.blueprint_revision,...(chosenRow?[chosenRow.id]:[])];
    const oldFrame=legacyBlueprintKey(car);
    // Unframed pins predate explicit drawing selection. Pin them on their existing legacy drawing before changing the vehicle.
    const result=await db.batch([
      db.prepare("UPDATE service_records SET map_points=(SELECT json_group_array(json(CASE WHEN json_type(value,'$.drawing') IS NULL THEN json_set(value,'$.drawing',?,'$.view',coalesce(json_extract(value,'$.view'),'side')) ELSE value END)) FROM json_each(service_records.map_points)),revision=revision+1 WHERE vehicle_id=? AND EXISTS(SELECT 1 FROM json_each(map_points) WHERE json_type(value,'$.drawing') IS NULL) AND EXISTS(SELECT 1 FROM vehicles WHERE "+match+") RETURNING id,revision")
        .bind(oldFrame,id,...args),
      db.prepare('UPDATE vehicles SET label=?,year=?,make=?,model=?,body_style=?,blueprint_key=?,blueprint_revision=blueprint_revision+1 WHERE '+match).bind(label,year,make,model,bodyStyle,key,...args)
    ]);
    if(result[1].meta.changes!==1)fail(409,'The vehicle or drawing changed. Reopen the vehicle to see its current details.');
    if(staff)for(const row of result[0].results || [])updatedRecords.push({id:row.id,beforeRevision:row.revision-1,revision:row.revision,drawing:oldFrame});
  }
  const {customer_id:customerId,...safe}=car;
  const records=(await db.prepare('SELECT map_points FROM service_records WHERE vehicle_id=?').bind(id).all()).results;
  const saved={...safe,label,year,make,model,body_style:bodyStyle,blueprint_key:key,blueprint_revision:car.blueprint_revision+Number(identityChanged || selectionChanged)};
  const vehicle=await vehicleWithDrawings(saved,records,env,ctx,{staff});
  return json({vehicle,...(staff?{updatedRecords}:{})});
}
