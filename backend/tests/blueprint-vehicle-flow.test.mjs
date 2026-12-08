import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {projectAsset} from '../project-assets.mjs';
import {DatabaseSync} from 'node:sqlite';
import {api} from '../src/api.mjs';
import {verifiedRequests} from '../src/auth-api.mjs';
import {blueprintIdentity} from '../src/blueprint-identity.mjs';
import {builtinBlueprintFor} from '../src/blueprint-builtins.mjs';

const home='https://apg.test',owner='canonical-owner',member='driver',other='second-driver';
function vehicleSystem(t,{customerStaffIds=[]}={}) {
  const db=new DatabaseSync(':memory:');t.after(()=>db.close());
  db.exec('PRAGMA foreign_keys=ON');
  const path=new URL('../../drizzle/',import.meta.url);
  for(const file of fs.readdirSync(path).filter(f=>f.endsWith('.sql')).sort())db.exec(fs.readFileSync(new URL(file,path),'utf8'));
  function query(sql,values=[]) {
    return {bind(...v){return query(sql,v);},async first(){return db.prepare(sql).get(...values)||null;},
      async all(){return {results:db.prepare(sql).all(...values)};},run(){return {meta:db.prepare(sql).run(...values)};}};
  }
  const env={DB:{prepare:query,async batch(statements){db.exec('BEGIN');try {const result=statements.map(s=>s.run());db.exec('COMMIT');return result;}catch(e){db.exec('ROLLBACK');throw e;}}},
    APG_OWNER_ID:owner,APG_EDITOR_IDS:'[]',APG_CUSTOMER_STAFF_IDS:JSON.stringify(customerStaffIds)};
  async function call(path,who,method='GET',payload) {
    const req=new Request(home+path,{method,headers:{origin:home,'content-type':'application/json'},body:payload===undefined?undefined:JSON.stringify(payload)});
    verifiedRequests.set(req,typeof who==='string'?{id:who,email:who+'@example.test'}:who??null);
    const response=await api(req,env);
    return {status:response.status,data:await response.json()};
  }
  return {db,call};
}
const visit={title:'Cooling service',customer_summary:'',status:'completed',service_date:'2026-11-18'};
const pin=(overrides={})=>({id:crypto.randomUUID(),part:'radiator',x:48,y:65,description:'Pressure tested',staff_notes:'Staff record',...overrides});
test('a walk-in label contributes only recognized model, year, body and chassis to a shared lookup',()=>{
  assert.deepEqual(blueprintIdentity({label:'1990 Honda Civic sedan call Elena 555-0100'}),blueprintIdentity({year:1990,make:'Honda',model:'Civic',body_style:'sedan'}));
  assert.equal(blueprintIdentity({label:'2001 request from an unidentified customer'}),null);
  assert.equal(blueprintIdentity({year:2001,make:'Honda',model:'Owner call 5551234567'}),null);
  assert.equal(blueprintIdentity({year:1986,make:'Nissan',model:'200 SX'}).needsBodyStyle,true);
});
test('S12 walk-in body choices match the same identity as structured vehicle details',()=>{
  for(const [labelBody,bodyStyle,drawing] of [['hatch','hatchback','s12-hatch'],['notchback','coupe',null],['sedan','sedan',null],['','unknown',null]]) {
    const label={label:'1986 Nissan 200 SX '+labelBody};
    const structured={year:1986,make:'Nissan',model:'200-SX',body_style:bodyStyle};
    assert.deepEqual(blueprintIdentity(label),blueprintIdentity(structured));
    assert.equal(blueprintIdentity(label).needsBodyStyle,['unknown','sedan'].includes(bodyStyle));
    assert.equal(builtinBlueprintFor(label)?.key ?? null,drawing);
    assert.equal(builtinBlueprintFor(structured)?.key ?? null,drawing);
  }
});
test('a new vehicle queues once, the staff and customer can see its real views, and re-identification keeps the older drawing',async t=>{
  const {call,db}=vehicleSystem(t);
  const made=await call('/api/garage/vehicles',member,'POST',{label:'Weekend car',year:1999,make:'Honda',model:'Civic',bodyStyle:'sedan'});
  assert.equal(made.status,201);assert.equal(made.data.blueprint_lookup.status,'queued');
  const id=made.data.id,detail='/api/garage/vehicles/'+id,staff='/api/staff/vehicles/'+id+'/records';
  assert.equal((await call('/api/garage',member)).data.vehicles[0].blueprint_lookup.status,'queued');
  const requests=(await call('/api/blueprints/requests',owner)).data.requests;assert.equal(requests.length,1);
  assert.doesNotMatch(JSON.stringify(requests),/Weekend car|driver@/);
  assert.equal((await call(staff,owner)).data.vehicle.blueprint_lookup.requestId,requests[0].id);
  assert.equal('requestId' in made.data.blueprint_lookup,false);
  assert.equal('requestId' in (await call(detail,member)).data.vehicle.blueprint_lookup,false);
  const drawing='bp-'+requests[0].id;
  const published={title:'Civic front and side',credit:'APG shop',license:'Shop original',sourceUrl:'',licenseUrl:'',views:{front:{width:300,height:180,objectKey:'civic/front'},side:{width:400,height:120,objectKey:'civic/side'}}};
  db.prepare("UPDATE blueprint_requests SET approved_json=?,status='approved' WHERE id=?").run(JSON.stringify(published),requests[0].id);
  assert.equal((await call(detail,member)).data.vehicle.blueprint.views.front.width,300);
  assert.equal((await call(staff,owner)).data.vehicle.blueprint.key,drawing);
  const onFront=pin({view:'front',drawing});
  const saved=await call(staff,owner,'POST',{...visit,map_points:[onFront]});assert.equal(saved.status,201,JSON.stringify(saved.data));
  assert.equal((await call(staff,owner,'POST',{...visit,map_points:[pin({view:'top',drawing})]})).status,400);
  const points=(await call(detail,member)).data.records[0].map_points;assert.equal(points[0].view,'front');assert.equal(points[0].drawing,drawing);assert.equal(points[0].staff_notes,undefined);
  const newSpecs={year:1996,make:'Mercedes-Benz',model:'SL500',bodyStyle:'roadster'};
  assert.equal((await call(detail+'/blueprint-details',other,'PATCH',newSpecs)).status,404);
  const changed=await call(detail+'/blueprint-details',member,'PATCH',newSpecs);
  assert.equal(changed.status,200,JSON.stringify(changed.data));
  assert.equal(changed.data.vehicle.blueprint_history[0].key,drawing);
  const includingHistory=(await call(staff,owner)).data;
  assert.equal(includingHistory.vehicle.blueprint_history[0].views.front.width,300);
  assert.equal(includingHistory.records[0].map_points[0].drawing,drawing);
});
test('correcting an old generic vehicle preserves its old side pins before a four-angle match is applied',async t=>{
  const {call,db}=vehicleSystem(t);
  const made=await call('/api/garage/vehicles',member,'POST',{label:'1986 Nissan 200SX',year:1986,make:'Nissan',model:'200SX'});
  const id=made.data.id,staff='/api/staff/vehicles/'+id+'/records';
  assert.equal(made.data.blueprint_lookup.needsBodyStyle,true);
  const old=await call(staff,owner,'POST',{...visit,map_points:[pin()]});assert.equal(old.status,201);
  const corrected=await call('/api/staff/vehicles/'+id+'/blueprint-details',owner,'PATCH',{year:1986,make:'Nissan',model:'200SX',bodyStyle:'hatchback'});
  assert.equal(corrected.status,200,JSON.stringify(corrected.data));
  const before=db.prepare('SELECT map_points,revision FROM service_records WHERE id=?').get(old.data.id);
  assert.equal(before.revision,2);const pt=JSON.parse(before.map_points)[0];assert.equal(pt.drawing,'schematic');assert.equal(pt.view,'side');assert.equal(pt.staff_notes,'Staff record');
  assert.equal((await call(staff,owner,'POST',{...visit,map_points:[pin({view:'top',drawing:'s12-hatch'})]})).status,201);
  assert.equal((await call(staff,owner,'POST',{...visit,map_points:[pin({view:'top',drawing:'w140'})]})).status,400);
});

test('legacy map edits preserve each saved symbol’s drawing and angle by ID',async t=>{
  const {call,db}=vehicleSystem(t);
  const vehicle=await call('/api/garage/vehicles',member,'POST',{label:'1986 Nissan 200SX hatchback',year:1986,make:'Nissan',model:'200SX',bodyStyle:'hatchback'});
  const path='/api/staff/vehicles/'+vehicle.data.id+'/records';
  const original=pin({drawing:'s12-hatch',view:'top',x:0,y:100});
  const created=await call(path,owner,'POST',{...visit,map_points:[original]});
  assert.equal(created.status,201);
  const {drawing,view,...legacy}=original;
  const unrelated=pin({x:original.x,y:original.y});
  const edit='/api/staff/records/'+created.data.id;
  const saved=await call(edit,owner,'PATCH',{...visit,expected_revision:1,map_points:[unrelated,{...legacy,description:'Pressure tested again.'}]});
  assert.equal(saved.status,200);
  const read=()=>JSON.parse(db.prepare('SELECT map_points FROM service_records WHERE id=?').get(created.data.id).map_points);
  const [newPoint,updated]=read();
  assert.equal(updated.drawing,drawing);
  assert.equal(updated.view,view);
  assert.deepEqual([updated.x,updated.y],[0,100]);
  assert.equal(updated.description,'Pressure tested again.');
  assert.equal(newPoint.drawing,undefined);
  assert.equal(newPoint.view,undefined);
  // A mixed payload must preserve the old frame too.
  const front={...unrelated,drawing:'s12-hatch',view:'front'};
  assert.equal((await call(edit,owner,'PATCH',{...visit,expected_revision:2,map_points:[front,legacy]})).status,200);
  const mixed=read();
  assert.deepEqual(mixed.map(p=>p.view),['front','top']);
});
test('overlapping jobs keep distinct progress by visit and symbol through save and customer reload',async t=>{
  const {call,db}=vehicleSystem(t);
  const car=await call('/api/garage/vehicles',member,'POST',{label:'Service fixture'});
  const staff='/api/staff/vehicles/'+car.data.id+'/records', customer='/api/garage/vehicles/'+car.data.id;
  const first=pin({drawing:'schematic',view:'side',status:'planned',description:'Replace hose'});
  const second=pin({...first,id:crypto.randomUUID(),description:'Test hose',status:'completed'});
  const legacy=pin({x:first.x,y:first.y,description:'Inspect lines'});
  const original=await call(staff,owner,'POST',{...visit,status:'in_progress',map_points:[first,second,legacy]});
  const otherVisit=await call(staff,owner,'POST',{...visit,map_points:[{...first,status:'completed'}]});
  assert.equal(original.status,201);assert.equal(otherVisit.status,201);
  const edit='/api/staff/records/'+original.data.id;
  const update={...visit,status:'in_progress',expected_revision:1,map_points:[second,{...first,status:'in_progress'},legacy]};
  assert.equal((await call(edit,owner,'PATCH',update)).status,200);
  assert.equal((await call(edit,owner,'PATCH',update)).status,409);
  const stored=db.prepare('SELECT map_points FROM service_records WHERE id=?').get(original.data.id);
  assert.deepEqual(JSON.parse(stored.map_points).map(p=>p.status),['completed','in_progress',undefined]);
  const result=await call(customer,member);
  const saved=result.data.records.find(r=>r.id===original.data.id);
  assert.deepEqual(saved.map_points.map(p=>[p.id,p.x,p.y,p.status]),[
    [second.id,second.x,second.y,'completed'],[first.id,first.x,first.y,'in_progress'],[legacy.id,legacy.x,legacy.y,undefined]
  ]);
  assert.equal(saved.status,'in_progress');
  assert.equal('staff_notes' in saved,false);
  assert.equal('updated_by' in saved,false);
  assert.ok(saved.map_points.every(p=>!('staff_notes' in p)));
  const otherRecord=result.data.records.find(r=>r.id===otherVisit.data.id);
  assert.equal(otherRecord.map_points[0].status,'completed');
  assert.equal((await call(customer,other)).status,404);
  assert.deepEqual((await call('/api/jobs',null)).data.jobs,[]);
});
test('legacy clients preserve job progress by ID and an explicit reset restores the visit default',async t=>{
  const {call}=vehicleSystem(t);
  const car=await call('/api/garage/vehicles',member,'POST',{label:'Older Garage fixture'});
  const staff='/api/staff/vehicles/'+car.data.id+'/records';
  const inherited=pin(), planned=pin({status:'planned'}), newPoint=pin();
  const created=await call(staff,owner,'POST',{...visit,map_points:[inherited,planned]});
  const edit='/api/staff/records/'+created.data.id;
  const {status,...olderShape}=planned;
  const fields={...visit,status:'in_progress',map_points:[newPoint,{...olderShape,id:planned.id.toUpperCase()},inherited]};
  assert.equal((await call(edit,owner,'PATCH',{...fields,expected_revision:1})).status,200);
  const read=async ()=>(await call(staff,owner)).data.records[0];
  const saved=await read();
  assert.deepEqual(saved.map_points.map(p=>p.status),[undefined,'planned',undefined]);
  assert.equal(saved.status,'in_progress');
  const reset={...fields,expected_revision:2,map_points:[newPoint,{...planned,status:null},inherited]};
  assert.equal((await call(edit,owner,'PATCH',{...reset,map_points:[{...planned,status:'finished'}]})).status,400);
  assert.equal((await read()).revision,2);
  assert.equal((await call(edit,owner,'PATCH',reset)).status,200);
  const cleared=await read();
  assert.ok(cleared.map_points.every(p=>!('status' in p)));
  assert.deepEqual(cleared.map_points.map(p=>p.id),[newPoint.id,planned.id,inherited.id]);
});
test('the Garage offers vehicle work editing only to staff who can open its private records',async t=>{
  const assigned='assigned-staff',unassigned='unassigned-staff';
  const shopStaff={id:'shop-staff',desk:true,shopWork:true};
  const deskStaff={id:'desk-staff',desk:true,shopWork:false};
  const {call,db}=vehicleSystem(t,{customerStaffIds:[assigned,unassigned]});
  const made=await call('/api/garage/vehicles',member,'POST',{label:'Customer vehicle'});
  assert.equal(made.status,201);
  const vehicleId=made.data.id;
  const {customer_id:customerId}=db.prepare('SELECT customer_id FROM vehicles WHERE id=?').get(vehicleId);
  const membership=db.prepare('INSERT INTO customer_memberships VALUES (?,?)');
  for(const userId of [owner,assigned,unassigned,shopStaff.id,deskStaff.id])membership.run(userId,customerId);
  db.prepare('INSERT INTO staff_customer_access VALUES (?,?)').run(assigned,customerId);

  const detailPath='/api/garage/vehicles/'+vehicleId;
  const staffPath='/api/staff/vehicles/'+vehicleId+'/records';
  for(const [who,staffStatus] of [[owner,200],[shopStaff,200],[assigned,200],[unassigned,404],[deskStaff,403],[member,403]]){
    const detail=await call(detailPath,who);
    assert.equal(detail.status,200);
    assert.equal(detail.data.canEditWork,staffStatus===200);
    assert.equal(Object.hasOwn(detail.data,'customerId'),false);
    assert.equal(Object.hasOwn(detail.data.vehicle,'customer_id'),false);
    const staff=await call(staffPath,who);
    assert.equal(staff.status,staffStatus);
    assert.equal(staff.data.customerId,staffStatus===200?customerId:undefined);
  }

  db.prepare('DELETE FROM staff_customer_access WHERE user_id=? AND customer_id=?').run(assigned,customerId);
  assert.equal((await call(detailPath,assigned)).data.canEditWork,false);
  assert.equal((await call(staffPath,assigned)).status,404);
});

test('the public desktop manifest matches the actual bytes of all eleven active bundled references and 35 views',async t=>{
  const {call}=vehicleSystem(t);
  const result=await call('/api/blueprints/library?offset=0',null);assert.equal(result.status,200);assert.equal(result.data.nextOffset,null);
  const images=result.data.blueprints.flatMap(item=>Object.values(item.views));
  assert.equal(result.data.blueprints.length,11);assert.equal(images.length,35);
  assert.equal(result.data.blueprints.some(item=>item.key==='s12-coupe'),false);
  for(const view of images){
    const bytes=fs.readFileSync(projectAsset(view.src.slice('/assets/'.length)));
    assert.equal(view.width,bytes.readUInt32BE(16));assert.equal(view.height,bytes.readUInt32BE(20));
    assert.equal(Buffer.from(await crypto.subtle.digest('SHA-256',bytes)).toString('hex'),view.sha256);
  }
  assert.deepEqual((await call('/api/blueprints/library?offset=11',null)).data.blueprints,[]);
  assert.deepEqual((await call('/api/blueprints/catalog',null)).data.blueprints,[]);
});

test('staff Add vehicle and Garage registration queue the same confirmed addition once',async t=>{
  const {call,db}=vehicleSystem(t);
  const initial=await call('/api/garage/vehicles',member,'POST',{label:'Unidentified customer vehicle'});
  const customerId=db.prepare('SELECT customer_id FROM vehicles WHERE id=?').get(initial.data.id).customer_id;
  const path='/api/staff/customers/'+customerId+'/vehicles';
  const added=await call(path,owner,'POST',{label:'1986 Nissan 200 SX notchback, private customer nickname'});
  assert.equal(added.status,201);
  const second=await call('/api/garage/vehicles',other,'POST',{label:'Other private label',year:1986,make:'Nissan',model:'200SX',bodyStyle:'coupe'});
  assert.equal(second.status,201);
  const staff=await call('/api/staff/vehicles/'+added.data.id+'/records',owner);
  assert.equal(staff.data.vehicle.blueprint_lookup.status,'queued');
  const {requests}=(await call('/api/blueprints/requests',owner)).data;
  assert.equal(requests.length,1);
  assert.equal(requests[0].chassis,'S12');assert.equal(requests[0].bodyStyle,'coupe');
  assert.doesNotMatch(JSON.stringify(requests),/nickname|Other private|customer nickname/);
});

test('a v36 retired S12 marker stays on its original edge and view while new work uses a current drawing',async t=>{
  const {call,db}=vehicleSystem(t);
  const vehicle={year:1986,make:'Nissan',model:'200SX',bodyStyle:'coupe',label:'1986 Nissan 200SX notchback'};
  const oldCar=await call('/api/garage/vehicles',member,'POST',vehicle);
  const detail='/api/garage/vehicles/'+oldCar.data.id,staff='/api/staff/vehicles/'+oldCar.data.id+'/records';
  const historical=pin({view:'rear',drawing:'s12-coupe',x:100,y:0,status:'completed'});
  const oldGeneric=pin({view:'side',drawing:'schematic',x:0,y:100,status:'planned'});
  const visitRow=await call(staff,owner,'POST',{...visit,map_points:[oldGeneric]});
  assert.equal(visitRow.status,201);
  // Simulate a v36 rear pin alongside a v35 schematic pin and an older record with no explicit frame.
  const unframed=pin({x:40,y:60});
  db.prepare('UPDATE service_records SET map_points=? WHERE id=?').run(JSON.stringify([historical,oldGeneric,unframed]),visitRow.data.id);
  const edit='/api/staff/records/'+visitRow.data.id;
  const loaded=(await call(staff,owner)).data.records.find(record=>record.id===visitRow.data.id);
  const publicDescription='Rechecked radiator after cooling down.';
  const [archived,generic,older]=loaded.map_points;
  const fields={...visit,map_points:[{...archived,description:publicDescription},generic,older]};
  const saved=await call(edit,owner,'PATCH',{...fields,expected_revision:loaded.revision});
  assert.equal(saved.status,200,JSON.stringify(saved.data));
  const after=(await call(staff,owner)).data.records.find(record=>record.id===visitRow.data.id);
  assert.deepEqual(after.map_points,[{...historical,description:publicDescription},oldGeneric,unframed]);
  const garage=(await call(detail,member)).data;
  const forCustomer=garage.records.find(record=>record.id===visitRow.data.id).map_points;
  const {staff_notes,...visible}=historical;
  assert.deepEqual(forCustomer[0],{...visible,description:publicDescription});
  assert.deepEqual([forCustomer[1].drawing,forCustomer[1].view,forCustomer[1].x,forCustomer[1].y],['schematic','side',0,100]);
  assert.equal('drawing' in forCustomer[2],false);assert.equal('view' in forCustomer[2],false);
  assert.notEqual(garage.vehicle.blueprint?.key,'s12-coupe');
  const newOnRetired=pin({drawing:'s12-coupe',view:'rear',x:100,y:0});
  assert.equal((await call(edit,owner,'PATCH',{...visit,expected_revision:after.revision,map_points:[...after.map_points,newOnRetired]})).status,400);
  assert.equal((await call(edit,owner,'PATCH',{...visit,expected_revision:after.revision,map_points:[{...archived,view:'front'},generic]})).status,400);
  assert.equal((await call(staff,owner,'POST',{...visit,map_points:[historical]})).status,400);
  assert.deepEqual((await call(staff,owner)).data.records.find(record=>record.id===visitRow.data.id),after);
  const newCar=await call('/api/garage/vehicles',other,'POST',{...vehicle,label:'Another notchback'});
  assert.equal(newCar.status,201);
  assert.equal(newCar.data.blueprint_lookup.status,'queued');assert.notEqual(newCar.data.blueprint?.key,'s12-coupe');
  const newStaff='/api/staff/vehicles/'+newCar.data.id+'/records';
  assert.equal((await call(newStaff,owner,'POST',{...visit,map_points:[newOnRetired]})).status,400);
  assert.equal((await call(newStaff,owner,'POST',{...visit,map_points:[pin({drawing:'schematic',view:'side'})]})).status,201);
  const {requests}=(await call('/api/blueprints/requests',owner)).data;
  assert.deepEqual(requests.map(({year,make,model,bodyStyle,chassis})=>[year,make,model,bodyStyle,chassis]),[[1986,'Nissan','200SX','coupe','S12']]);
});

test('staff can choose a published drawing for one notchback, place new work, and reopen both its current and earlier drawings',async t=>{
  const {call,db}=vehicleSystem(t);
  const details={year:1986,make:'Nissan',model:'200SX',bodyStyle:'coupe'};
  const create=async (who,label)=>(await call('/api/garage/vehicles',who,'POST',{...details,label})).data;
  const car=await create(member,'Weekend car'),second=await create(other,'Second car');
  const staffPath=id=>'/api/staff/vehicles/'+id+'/records';
  const patchPath='/api/staff/vehicles/'+car.id+'/blueprint-details';
  const detailPath='/api/garage/vehicles/'+car.id;
  const vehicle=async id=>(await call(staffPath(id),owner)).data.vehicle;
  const update=(key,expectedBlueprintRevision)=>call(patchPath,owner,'PATCH',{...details,blueprintKey:key,expectedBlueprintRevision});
  const earlier=pin({drawing:'schematic',view:'side',x:5,y:98});
  assert.equal((await call(staffPath(car.id),owner,'POST',{...visit,map_points:[earlier]})).status,201);

  // Published, separately keyed shop artwork for the same body in a neighboring model year.
  const item=crypto.randomUUID(),key='bp-'+item;
  const spec=blueprintIdentity({year:1985,make:'Nissan',model:'200SX',body_style:'coupe'});
  const published={candidateIndex:null,title:'S12 notchback shop drawing',credit:'Fixture shop',license:'Shop original',sourceUrl:'',licenseUrl:'',
    views:{side:{width:400,height:150,objectKey:'test/side'},front:{width:190,height:140,objectKey:'test/front'}}};
  db.prepare("INSERT INTO blueprint_requests(id,identity_key,identity_json,approved_json,status,updated_at) VALUES(?,?,?,?,'approved',?)")
    .run(item,spec.key,JSON.stringify(spec),JSON.stringify(published),new Date().toISOString());
  const catalog=(await call('/api/blueprints/library',null)).data.blueprints;
  assert.ok(catalog.some(entry=>entry.key===key));
  const initial=await vehicle(car.id),revision=initial.blueprint_revision;
  assert.equal(revision,0);
  for(const invalid of ['s12-coupe','s12-hatch','bp-'+crypto.randomUUID()]){
    const bad=await update(invalid,revision);
    assert.ok([400,404,409,422].includes(bad.status),'unavailable drawing '+invalid+' was accepted');
    assert.equal((await vehicle(car.id)).blueprint_revision,revision);
  }
  const fromCustomer=await call(detailPath+'/blueprint-details',member,'PATCH',{...details,blueprintKey:key,expectedBlueprintRevision:revision});
  assert.ok([400,403].includes(fromCustomer.status));
  const denied=await call(patchPath,other,'PATCH',{...details,blueprintKey:key,expectedBlueprintRevision:revision});
  assert.ok([403,404].includes(denied.status));

  const chosen=await update(key,revision);assert.equal(chosen.status,200,JSON.stringify(chosen.data));
  const next=chosen.data.vehicle.blueprint_revision;
  assert.ok(next>revision);
  assert.equal((await vehicle(car.id)).blueprint_key,key);
  assert.equal((await call(detailPath,member)).data.vehicle.blueprint.key,key);
  assert.equal((await call('/api/garage',member)).data.vehicles[0].blueprint.key,key);
  assert.equal((await vehicle(second.id)).blueprint_key,null);
  assert.equal((await update('schematic',revision)).status,409);
  const placed=pin({drawing:key,view:'front',x:100,y:0});
  assert.equal((await call(staffPath(car.id),owner,'POST',{...visit,title:'Test on selected drawing',map_points:[placed]})).status,201);
  const general=await update('schematic',next);assert.equal(general.status,200,JSON.stringify(general.data));
  assert.equal((await vehicle(car.id)).blueprint_key,'schematic');
  const back=await update('',general.data.vehicle.blueprint_revision);assert.equal(back.status,200,JSON.stringify(back.data));
  assert.equal((await vehicle(car.id)).blueprint_key,null);
  const history=(await call(detailPath,member)).data;
  assert.ok(history.vehicle.blueprint_history.some(art=>art.key===key && art.views.front));
  const pins=history.records.flatMap(record=>record.map_points);
  for(const point of [earlier,placed]){
    const stored=pins.find(p=>p.id===point.id);
    assert.deepEqual([stored.drawing,stored.view,stored.x,stored.y],[point.drawing,point.view,point.x,point.y]);
    assert.equal(stored.staff_notes,undefined);
  }
});

test('staff can correct a model already matched to bundled art and keep the owner’s vehicle nickname',async t=>{
  const {call}=vehicleSystem(t);
  const original={year:1996,make:'Mercedes-Benz',model:'C280',bodyStyle:'sedan'};
  const added=await call('/api/garage/vehicles',member,'POST',{...original,label:'My everyday car'});
  const id=added.data.id,path='/api/staff/vehicles/'+id+'/blueprint-details';
  assert.equal(builtinBlueprintFor(added.data).key,'w202-c280-dimensions');
  const result=await call(path,owner,'PATCH',{...original,model:'E320',expectedBlueprintRevision:0});
  assert.equal(result.status,200,JSON.stringify(result.data));
  const saved=(await call('/api/garage/vehicles/'+id,member)).data.vehicle;
  assert.equal(saved.model,'E320');assert.equal(saved.label,'My everyday car');
  assert.equal(builtinBlueprintFor(saved).key,'w210');
});

test('staff can set an active family drawing on a label-only addition and clear it without changing the vehicle label',async t=>{
  const {call}=vehicleSystem(t);
  const made=await call('/api/garage/vehicles',member,'POST',{label:'Project car'});
  const staff='/api/staff/vehicles/'+made.data.id+'/blueprint-details';
  const assign=(blueprintKey,expectedBlueprintRevision)=>call(staff,owner,'PATCH',{blueprintKey,expectedBlueprintRevision});
  const active=await assign('w202',0);
  assert.equal(active.status,200,JSON.stringify(active.data));
  const vehicle=active.data.vehicle;
  assert.equal(vehicle.label,'Project car');
  assert.equal(vehicle.blueprint.key,'w202');assert.equal(vehicle.year,null);
  const reset=await assign('',vehicle.blueprint_revision);
  assert.equal(reset.status,200);
  assert.equal(reset.data.vehicle.blueprint_key,null);
  assert.equal(reset.data.vehicle.blueprint,undefined);
});

test('a staff label-only W202 addition prefills parsed vehicle details without changing its private label or customer response',async t=>{
  const {call,db}=vehicleSystem(t);
  const first=await call('/api/garage/vehicles',member,'POST',{label:'Existing vehicle'});
  const customer=db.prepare('SELECT customer_id FROM vehicles WHERE id=?').get(first.data.id).customer_id;
  const path='/api/staff/customers/'+customer+'/vehicles';
  const label='1996 Mercedes-Benz C280 · private nickname';
  const parsed={year:1996,make:'Mercedes-Benz',model:'C280',bodyStyle:'unknown'};
  const added=await call(path,owner,'POST',{label});
  assert.equal(added.status,201);
  assert.deepEqual(added.data.blueprint_identity,parsed);
  const list=(await call(path,owner)).data.vehicles.find(v=>v.id===added.data.id);
  const staff='/api/staff/vehicles/'+added.data.id;
  const details=(await call(staff+'/records',owner)).data.vehicle;
  for(const car of [list,details]){
    assert.deepEqual(car.blueprint_identity,parsed);assert.equal(car.blueprint_lookup,undefined);
    assert.equal(car.label,label);assert.equal(car.make,'');assert.equal(car.model,'');
  }
  const garage='/api/garage/vehicles/'+added.data.id;
  assert.equal((await call(garage,member)).data.vehicle.blueprint_identity,undefined);
  assert.equal((await call('/api/garage',member)).data.vehicles.find(v=>v.id===added.data.id).blueprint_identity,undefined);
  const saved=await call(staff+'/blueprint-details',owner,'PATCH',{...parsed,model:'E320',expectedBlueprintRevision:0});
  assert.equal(saved.status,200);assert.equal(saved.data.vehicle.label,label);
  assert.equal(saved.data.vehicle.model,'E320');assert.equal(saved.data.vehicle.make,'Mercedes-Benz');
});
