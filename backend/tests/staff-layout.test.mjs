import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';import vm from 'node:vm';
import {matchingCarModels} from '../src/car-model-catalog.mjs';
import {MERCEDES_PAINTS} from '../src/mercedes-paint-catalog.mjs';
import {builtinBlueprintFor,isMercedesPaintVehicle,legacyBlueprintKey} from '../src/blueprint-builtins.mjs';
import {bundledBlueprintViews,archivedBlueprintReferences} from '../src/blueprint-view-index.mjs';
const blueprintScripts=['vehicle-blueprints.js','work-map.js','blueprint-details.js','car-model-paint.js','car-model-software.js','car-model-viewer.js','w202-surfaces.js','w202-paint.js','w202-issues.js','w202-exterior-editor.js','w202-exterior.js'].map(file=>fs.readFileSync(new URL('../src/'+file,import.meta.url),'utf8')).join('\n');
const html=fs.readFileSync(new URL('../src/staff.html',import.meta.url),'utf8');
test('staff customer controls and vehicle work views are sibling panels',()=>{assert.match(html,/<aside class="customer-panel">/);assert.match(html,/<div id="records"><\/div><\/aside>\s*<div id="vehicle-work" hidden>/);assert.match(html,/#staff\{display:grid;grid-template-columns:minmax\(260px,.85fr\) minmax\(0,1.5fr\)/);});
test('staff layout stacks on phone and preserves fail-closed hidden state',()=>{assert.match(html,/@media\(max-width:900px\)\{#staff\{grid-template-columns:minmax\(0,1fr\)/);assert.match(html,/\[hidden\]\{display:none!important\}/);assert.match(html,/<section id="staff" hidden>/);});
test('all staff action fields remain uniquely addressable and script parses',()=>{for(const id of ['customer','vehicle','vehicleLabel','addVehicle','records','recordForm','title','summary','notes','date','workStatus','clear'])assert.equal((html.match(new RegExp('id="'+id+'"','g'))||[]).length,1,id);assert.doesNotThrow(()=>new vm.Script(html.match(/<script>([\s\S]*)<\/script>/)[1]));});

async function openStaff(deepLink=false,config={}){
  const {customerAvailable=true,carAvailable=true,signedIn=true}=config;
  const customer=crypto.randomUUID(),vehicle=crypto.randomUUID(),record=crypto.randomUUID();
  const point={id:crypto.randomUUID(),part:'brakes',x:30,y:50,description:'Inspected pads',...config.point};
  const car={id:vehicle,label:'Fixture car',...config.car};
  const visit={id:record,revision:2,title:'Brake service',status:'planned',service_date:'2026-11-18',map_points:[point]};
  const prior={id:crypto.randomUUID(),revision:1,title:'Oil service',status:'completed',service_date:'2026-11-14',map_points:[]};
  const vehiclePath='/api/staff/vehicles/'+vehicle;
  const responses={
    '/api/staff/customers':{customers:customerAvailable?[{id:customer,display_name:'Fixture C',vehicle_labels:[car.label]}]:[]},
    ['/api/staff/customers/'+customer+'/vehicles']:{vehicles:carAvailable?[car]:[]},
    [vehiclePath+'/records']:{customerId:customer,vehicle:car,records:[visit,prior]},
    [vehiclePath+'/invoices']:{invoices:[]},
    ['/api/garage/vehicles/'+vehicle+'/exterior']:{revision:0,paint:null,paint_code:null,issues:[]},
    ['/api/staff/records/'+record]:{id:record,revision:3}
  };
  const elements=new Map(),requests=[],selections=[],paths=[],editors=[];
  function node(tag='div',className='',textContent=''){return {tag,tagName:tag.toUpperCase(),className,textContent,value:'',style:{},children:[],
    replaceChildren(...children){this.children=[];this.append(...children);if(tag==='select')this.value=children[0]?.value || '';},
    append(...children){this.children.push(...children);},add(child){this.append(child);},reset(){},
    setAttribute(name,value){this[name]=String(value);},getAttribute(name){return this[name];},focus(){this.focused=true;},
    find(predicate){if(predicate(this))return this;for(const child of this.children){const found=child.find?.(predicate);if(found)return found;}},
    scrollIntoView(){this.scrolled=true;}};}
  function element(id){if(!elements.has(id))elements.set(id,node());return elements.get(id);}
  let search='';
  if(deepLink==='customer')search='?customer='+customer;
  else if(deepLink)search='?vehicle='+vehicle+(deepLink==='vehicle'?'':'&record='+record)+(deepLink==='job'?'&point='+point.id:'');
  const script=new vm.Script(blueprintScripts+'\nAPGWorkMap.viewer=fixtureViewer;\n'+html.match(/<script>([\s\S]*)<\/script>/)[1]);
  await script.runInNewContext({
    crypto,URLSearchParams,Option:class {constructor(text,value){this.text=text;this.value=value;}},
    window:{location:{search},history:{replaceState(_state,_title,path){paths.push(path);}}},
    document:{getElementById:element,createElement:node,createElementNS:(_ns,tag)=>node(tag)},
    matchingCarModels,MERCEDES_PAINTS,builtinBlueprintFor,isMercedesPaintVehicle,legacyBlueprintKey,bundledBlueprintViews,archivedBlueprintReferences,
    createWorkMapEditor:(_host,_car,points,options)=>{
      selections.push(options.pointId);
      const editor={points:structuredClone(points),selectedPointId:options.pointId,focusJob(){},updateVisitStatus(){},updateVehicle(updated,settings){this.vehicle=updated;this.drawingSettings=settings;},read(){return this.points;}};
      if(config.freezeLegacy && _car)for(const point of editor.points){
        point.drawing ||= legacyBlueprintKey(_car);point.view ||= 'side';
      }
      editors.push(editor);return editor;
    },
    fixtureViewer:(car,records,onSelect,_decorate,onEditPoint)=>({section:{car,records,onSelect,onEditPoint}}),
    fetch:async(path,options)=>{
      const data=options.body && JSON.parse(options.body);
      requests.push({path,method:options.method,data});
      if(!signedIn)return Response.json({error:'Sign in with your APG account.'},{status:401});
      if(path==='/api/staff/customers/'+customer+'/vehicles' && options.method==='POST'){
        const added={id:crypto.randomUUID(),label:data.label};
        responses[path].vehicles.push(added);
        const addedPath='/api/staff/vehicles/'+added.id;
        responses[addedPath+'/records']={customerId:customer,vehicle:added,records:[]};
        responses[addedPath+'/invoices']={invoices:[]};
        return Response.json({id:added.id},{status:201});
      }
      if(path.startsWith('/api/blueprints/library?offset=')){
        const offset=new URL(path,'https://apg.test').searchParams.get('offset');
        if(config.failPage===offset){delete config.failPage;return Response.json({error:'Catalog unavailable.'},{status:503});}
        const page=config.library?.[offset];
        return Response.json(page || {blueprints:[],nextOffset:null});
      }
      if(path===vehiclePath+'/blueprint-details' && options.method==='PATCH'){
        if(config.failSave){config.failSave=false;return Response.json({error:'Assignment could not be saved. Retry.'},{status:503});}
        const oldFrame=legacyBlueprintKey(car);
        if(Object.hasOwn(data,'year')){
          if(car.label===[car.year,car.make,car.model].join(' '))car.label=[data.year,data.make,data.model].join(' ');
          Object.assign(car,{year:data.year,make:data.make,model:data.model,body_style:data.bodyStyle});
        }
        if(Object.hasOwn(data,'blueprintKey')){
          car.blueprint_key=data.blueprintKey || null;
          car.blueprint_revision=(car.blueprint_revision || 0)+1;
          car.blueprint=Object.values(config.library || {}).flatMap(page=>page.blueprints).find(art=>art.key===car.blueprint_key);
        }
        const updatedRecords=[];
        if(config.freezeLegacy && visit.map_points.some(point=>!point.drawing)){
          updatedRecords.push({id:record,beforeRevision:visit.revision,revision:visit.revision+1,drawing:oldFrame});
          visit.revision++;
          for(const point of visit.map_points)if(!point.drawing){point.drawing=oldFrame;point.view='side';}
        }
        return Response.json({vehicle:car,updatedRecords});
      }
      assert.ok(responses[path],path);
      if(options.method==='PATCH'){
        if(data.expected_revision!==visit.revision)return Response.json({error:'Visit changed.'},{status:409});
        Object.assign(visit,data,{revision:visit.revision+1});
        responses[path]={id:record,revision:visit.revision};
      }
      return Response.json(responses[path]);
    }
  });
  return {element,requests,customer,vehicle,visit,prior,record,point,vehiclePath,selections,paths,editors};
}

test('a Front desk link opens the authorized customer and lets staff choose their vehicle',async()=>{
  const {element,requests,paths,customer,vehicle,vehiclePath}=await openStaff('customer');
  assert.equal(element('customer').value,customer);
  assert.equal(element('vehicle').value,'');
  assert.deepEqual(element('vehicle').children.map(option=>option.value),['',vehicle]);
  assert.match(element('message').textContent,/view this customer’s service history/);
  assert.equal(element('vehicle-work').hidden,true);
  assert.deepEqual(requests.map(({path,method})=>[path,method]),[
    ['/api/staff/customers','GET'],['/api/staff/customers/'+customer+'/vehicles','GET']
  ]);
  await element('customer').onchange();
  assert.equal(paths.at(-1),'/staff?customer='+customer);
  element('vehicle').value=vehicle;
  await element('vehicle').onchange();
  assert.equal(paths.at(-1),'/staff?vehicle='+vehicle);
  assert.equal(element('present-view').hidden,false);
  assert.ok(requests.some(request=>request.path===vehiclePath+'/records'));
});

test('a Front desk link explains empty files and does not fetch history outside staff scope',async()=>{
  const empty=await openStaff('customer',{carAvailable:false});
  assert.equal(empty.element('customer').value,empty.customer);
  assert.deepEqual(empty.element('vehicle').children.map(option=>option.value),['']);
  assert.match(empty.element('message').textContent,/No vehicles are filed/);
  const outsideScope=await openStaff('customer',{customerAvailable:false});
  assert.equal(outsideScope.element('customer').value,'');
  assert.match(outsideScope.element('message').textContent,/unavailable to this account/);
  assert.deepEqual(outsideScope.requests.map(({path})=>path),['/api/staff/customers']);
});

test('a Front desk link survives a sign-in prompt',async()=>{
  const {element,requests,customer}=await openStaff('customer',{signedIn:false});
  assert.equal(element('staff-sign-in').href,'/account?next='+encodeURIComponent('/staff?customer='+customer));
  assert.deepEqual(requests.map(({path})=>path),['/api/staff/customers']);
});

test('selecting a vehicle opens Present view with all saved visits and filters the editable list by area',async()=>{
  const {element,customer,vehicle,visit,prior}=await openStaff();
  element('customer').value=customer;
  await element('customer').onchange();
  element('vehicle').value=vehicle;
  await element('vehicle').onchange();
  assert.equal(element('present-view').hidden,false);
  assert.equal(element('recordForm').hidden,true);
  assert.equal(element('present-vehicle').textContent,'Fixture car');
  assert.match(element('present-note').textContent,/1 of 2 saved visits/);
  const map=element('present-map').children[0];
  assert.deepEqual(map.records.map(record=>record.id),[visit.id,prior.id]);
  const statuses=element('present-totals').children.map(item=>item.children.map(child=>child.textContent));
  assert.deepEqual(statuses,[['Completed','1'],['In progress','0'],['Planned','1']]);
  map.onSelect([visit.id]);
  assert.equal(element('record-filter').hidden,false);
  assert.equal(element('records').children.length,1);
  element('records').children[0].onclick();
  assert.equal(element('recordForm').hidden,false);
  assert.equal(element('title').value,visit.title);
  element('title').value='Unsaved edit';
  element('present-tab').onclick();
  element('visit-tab').onclick();
  assert.equal(element('title').value,'Unsaved edit');
});

test('a Garage link opens the selected visit and saving refreshes the Present view',async()=>{
  const {element,requests,customer,vehicle,visit,record,point,vehiclePath}=await openStaff(true);
  assert.equal(element('customer').value,customer);
  assert.equal(element('vehicle').value,vehicle);
  assert.equal(element('title').value,visit.title);
  assert.equal(element('recordForm').scrolled,true);
  assert.equal(element('recordForm').hidden,false);
  assert.equal(requests.filter(request=>request.path===vehiclePath+'/records').length,1);
  element('workStatus').value='completed';
  await element('recordForm').onsubmit({preventDefault(){}});
  const save=requests.find(request=>request.method==='PATCH');
  assert.equal(save.path,'/api/staff/records/'+record);
  assert.equal(save.data.expected_revision,2);
  assert.deepEqual(save.data.map_points,[point]);
  assert.match(element('record-message').textContent,/symbols saved/);
  element('record-message').children[0].onclick();
  assert.equal(element('present-view').hidden,false);
  const refreshed=element('present-map').children[0].records;
  assert.equal(refreshed.find(record=>record.id===visit.id).status,'completed');
});

test('staff map and authorized Garage deep links open and reopen the exact job',async()=>{
  const {element,record,point,vehicle,selections,paths,requests}=await openStaff('job');
  assert.equal(selections.at(-1),point.id);
  const map=element('present-map').children[0];
  map.onEditPoint(record,point.id);
  assert.equal(element('recordForm').hidden,false);
  assert.equal(selections.at(-1),point.id);
  assert.equal(paths.at(-1),'/staff?vehicle='+vehicle+'&record='+record+'&point='+point.id);
  await element('recordForm').onsubmit({preventDefault(){}});
  assert.equal(requests.find(req=>req.method==='PATCH').path,'/api/staff/records/'+record);
  assert.equal(selections.at(-1),point.id);
  assert.equal(paths.at(-1),'/staff?vehicle='+vehicle+'&record='+record+'&point='+point.id);
});

test('opening a vehicle from the front desk shows its present view and explains available actions',async()=>{
  const {element}=await openStaff('vehicle');
  assert.equal(element('present-view').hidden,false);
  assert.equal(element('recordForm').hidden,true);
  assert.equal(element('message').textContent,'View saved work or log a service record for this vehicle.');
});

const byClass=(node,name)=>node.find(child=>child.className?.split(' ').includes(name));
const byText=(node,text)=>node.find(child=>child.textContent===text);
const nextTurn=()=>new Promise(resolve=>setImmediate(resolve));
const pagedDrawing={key:'bp-'+crypto.randomUUID(),caption:'C280 verified shop drawing',views:{
  side:{src:'/api/blueprints/assets/fix-side.png',width:800,height:300,mirror:true},
  front:{src:'/api/blueprints/assets/fix-front.png',width:500,height:400}
}};
const currentCar={label:'1996 Mercedes-Benz C280',year:1996,make:'Mercedes-Benz',model:'C280',body_style:'sedan',blueprint_revision:4};
const libraryPages={0:{blueprints:[{key:'w140',caption:'W140 sedan',views:{side:{src:'/assets/w140.png'}}}],nextOffset:25},
  25:{blueprints:[pagedDrawing],nextOffset:null}};

test('a matched staff vehicle can preview and assign a drawing from a later page without clearing the visit draft',async()=>{
  const {element,requests,vehiclePath,editors}=await openStaff(true,{car:currentCar,point:{drawing:'w202',view:'side'},library:libraryPages,failSave:true});
  const host=element('vehicle-identification');
  const details=host.find(n=>n.tag==='form');
  assert.ok(details,'Matched vehicles still show editable identity fields.');
  const draftTitle='Pending radiator work';
  element('title').value=draftTitle;
  const editor=editors.at(-1);
  const toggle=byText(host,'Choose blueprint');
  assert.ok(toggle,'Customer records shows the blueprint chooser.');
  await toggle.onclick();await nextTurn();
  assert.deepEqual(requests.filter(r=>r.path.includes('/blueprints/library')).map(r=>r.path),
    ['/api/blueprints/library?offset=0','/api/blueprints/library?offset=25']);
  const search=byClass(host,'bp-art-search'),choice=byClass(host,'bp-art-choice');
  assert.equal(choice.value,'');
  assert.ok(choice.find(n=>n.tag==='option' && n.value==='schematic'));
  search.value='C280';search.oninput();
  assert.ok(choice.find(n=>n.tag==='option' && n.value===pagedDrawing.key));
  assert.equal(choice.find(n=>n.tag==='option' && n.value==='w140'),undefined);
  choice.value=pagedDrawing.key;choice.onchange();
  const side=host.find(n=>n.src===pagedDrawing.views.side.src);
  assert.ok(side?.className.includes('wm-mirrored'),'Side preview respects the saved mirror setting.');
  byText(host,'Front').onclick();
  const front=host.find(n=>n.src===pagedDrawing.views.front.src);
  assert.ok(front);assert.ok(!front.className.includes('wm-mirrored'));
  const apply=byClass(host,'bp-apply');
  assert.equal(apply.textContent,'Save to this vehicle');
  assert.equal(requests.filter(r=>r.method==='PATCH').length,0);
  await apply.onclick();await nextTurn();
  assert.ok(host.find(n=>n.textContent?.includes('Assignment could not be saved')));
  assert.equal(choice.value,pagedDrawing.key);
  assert.equal(apply.disabled,false);
  await apply.onclick();await nextTurn();
  const assignments=requests.filter(r=>r.path===vehiclePath+'/blueprint-details' && r.method==='PATCH');
  assert.equal(assignments.length,2);
  assert.equal(assignments[1].data.blueprintKey,pagedDrawing.key);
  assert.equal(assignments[1].data.expectedBlueprintRevision,4);
  assert.equal(element('title').value,draftTitle);
  assert.equal(editors.at(-1),editor);
  assert.equal(element('present-map').children[0].car.blueprint_key,pagedDrawing.key);
  assert.equal(editor.drawingSettings?.showCurrent,true);
  assert.equal(element('recordForm').hidden,false);
  const reopened=byText(host,'Choose blueprint');
  await reopened.onclick();await nextTurn();
  assert.equal(byClass(host,'bp-art-choice').value,pagedDrawing.key);
});

test('a confirmed notchback can retry an interrupted library page and switch between general and automatic without selecting a hatchback',async()=>{
  const identity={year:1986,make:'Nissan',model:'200SX',bodyStyle:'coupe',chassis:'S12'};
  const car={...identity,label:'1986 Nissan 200SX notchback',body_style:'coupe',blueprint_lookup:{status:'queued',requestId:'request-88',identity}};
  const library={...libraryPages,0:{blueprints:[{key:'s12-hatch',caption:'S12 hatchback',views:{side:{src:'/assets/s12-hatch-blueprint.png'}}}],nextOffset:25}};
  const {element,requests,vehiclePath}=await openStaff('vehicle',{car,library,failPage:'25'});
  const host=element('vehicle-identification');
  assert.equal(byText(host,'Open this blueprint request')?.href,'/blueprints?request=request-88');
  await byText(host,'Choose blueprint').onclick();
  const choice=byClass(host,'bp-art-choice');
  assert.equal(choice.find(n=>n.value==='s12-hatch').disabled,true);
  const retry=byText(host,'Retry library');assert.equal(retry.hidden,false);
  await retry.onclick();
  assert.deepEqual(requests.filter(r=>r.path.includes('/blueprints/library')).map(r=>r.path),
    ['/api/blueprints/library?offset=0','/api/blueprints/library?offset=25','/api/blueprints/library?offset=25']);
  assert.ok(choice.find(n=>n.value===pagedDrawing.key));
  choice.value='schematic';choice.onchange();await byClass(host,'bp-apply').onclick();await nextTurn();
  assert.equal(element('present-map').children[0].car.blueprint_key,'schematic');
  await byText(host,'Choose blueprint').onclick();
  const reopen=byClass(host,'bp-art-choice');assert.equal(reopen.value,'schematic');
  reopen.value='';reopen.onchange();await byClass(host,'bp-apply').onclick();await nextTurn();
  const assignments=requests.filter(r=>r.path===vehiclePath+'/blueprint-details' && r.method==='PATCH');
  assert.deepEqual(assignments.map(r=>[r.data.blueprintKey,r.data.expectedBlueprintRevision]),[['schematic',0],['',1]]);
});

test('an unsaved new pin cannot be stranded on the previous drawing when the assignment changes',async()=>{
  const {element,editors,requests}=await openStaff(true,{car:currentCar,point:{drawing:'w202',view:'side'},library:libraryPages});
  const editor=editors.at(-1),[saved]=editor.points;
  const added={...saved,id:crypto.randomUUID(),x:100,y:0,description:'Radiator replaced'};
  editor.points.push(added);
  const host=element('vehicle-identification');
  await byText(host,'Choose blueprint').onclick();
  const choice=byClass(host,'bp-art-choice');choice.value=pagedDrawing.key;choice.onchange();
  await byClass(host,'bp-apply').onclick();await nextTurn();
  assert.equal(requests.some(r=>r.method==='PATCH'),false);
  assert.ok(host.find(n=>/save.*(?:visit|service record)/i.test(n.textContent || '')));
  assert.equal(editors.at(-1),editor);assert.deepEqual(editor.read(),[saved,added]);
  assert.equal(element('recordForm').hidden,false);
});

test('editing vehicle identity remains available after a match and a frozen historical pin can be saved from the open visit',async()=>{
  const {element,editors,vehiclePath,requests,record,customer,vehicle}=await openStaff(true,{car:currentCar,freezeLegacy:true});
  const host=element('vehicle-identification'),form=host.find(n=>n.tag==='form');
  element('customerSearch').value='c280';
  element('customerSearch').oninput();
  assert.equal(element('customer').value,customer);
  const keepTitle='In-progress description correction';element('title').value=keepTitle;
  const editor=editors.at(-1);
  editor.points[0].description='Work completed';
  const change=(label,value)=>{const field=byText(form,label);assert.ok(field,label);field.children[0].value=value;};
  change('Model year','1997');change('Make','Mercedes-Benz');change('Model','E320');change('Body style','sedan');
  await form.onsubmit({preventDefault(){}});
  const identity=requests.find(r=>r.path===vehiclePath+'/blueprint-details' && r.method==='PATCH');
  assert.deepEqual([identity.data.year,identity.data.make,identity.data.model,identity.data.bodyStyle],[1997,'Mercedes-Benz','E320','sedan']);
  assert.equal(Object.hasOwn(identity.data,'blueprintKey'),false);
  assert.equal(identity.data.expectedBlueprintRevision,4);
  const option=(id,value)=>element(id).children.find(row=>row.value===value);
  assert.equal(option('vehicle',vehicle).text,'1997 Mercedes-Benz E320');
  assert.equal(option('customer',customer).text,'Fixture C · 1997 Mercedes-Benz E320');
  assert.equal(element('customerSearch').value,'c280');
  assert.equal(element('customer').value,customer);assert.equal(element('vehicle').value,vehicle);
  element('customerSearch').value='e320';element('customerSearch').oninput();
  assert.equal(element('customer').value,customer);assert.ok(option('customer',customer));
  assert.equal(element('title').value,keepTitle);assert.equal(editors.at(-1),editor);
  await element('recordForm').onsubmit({preventDefault(){}});
  const saved=requests.find(r=>r.path==='/api/staff/records/'+record && r.method==='PATCH');
  assert.equal(saved.data.expected_revision,3);
  assert.equal(saved.data.map_points[0].drawing,'w202');assert.equal(saved.data.map_points[0].view,'side');
  assert.equal(saved.data.map_points[0].description,'Work completed');
  assert.match(element('record-message').textContent,/symbols saved/);
});

test('adding a vehicle from another vehicle’s editor updates the URL to reopen the new vehicle',async()=>{
  const {element,paths,vehicle}=await openStaff('vehicle');
  element('vehicleLabel').value='1996 Mercedes-Benz C280';
  await element('addVehicle').onclick();
  const id=element('vehicle').value;
  assert.ok(id && id!==vehicle);
  assert.equal(element('present-vehicle').textContent,'1996 Mercedes-Benz C280');
  assert.equal(paths.at(-1),'/staff?vehicle='+id);
});

test('staff can correct only the model of a label-only W202 using the Make and Model prefilled by the API',async()=>{
  const car={label:'1996 Mercedes-Benz C280',make:'',model:'',year:null,body_style:'unknown',blueprint_revision:0,
    blueprint_identity:{year:1996,make:'Mercedes-Benz',model:'C280',bodyStyle:'unknown'}};
  const {element,requests,vehiclePath}=await openStaff(true,{car});
  const form=element('vehicle-identification').find(n=>n.tag==='form');
  const input=name=>byText(form,name).children[0];
  assert.equal(Number(input('Model year').value),1996);
  assert.equal(input('Make').value,'Mercedes-Benz');
  assert.equal(input('Model').value,'C280');
  input('Model').value='E320';
  await form.onsubmit({preventDefault(){}});
  const saved=requests.find(r=>r.path===vehiclePath+'/blueprint-details' && r.method==='PATCH');
  assert.equal(saved.data.make,'Mercedes-Benz');assert.equal(saved.data.model,'E320');
});

test('staff can choose a Mercedes paint code on a vehicle without a 3D model',async()=>{
  const {element}=await openStaff('vehicle',{car:{year:1996,make:'Mercedes-Benz',model:'S600'}});
  const panel=element('present-exterior');
  assert.ok(panel.find(n=>n['aria-label']==='Mercedes-Benz exterior paint code'));
  assert.equal(panel.find(n=>n.className==='w202-stage'),undefined);
});

test('staff keeps the W202 exterior open when reloading the same vehicle and disposes it when leaving',async()=>{
  const {element}=await openStaff('vehicle',{car:currentCar});
  const host=element('present-exterior'),figure=host.children[0];
  assert.equal(figure.className,'w202-exterior');
  assert.equal(element('present-map').children[0].car.label,currentCar.label);
  let disposals=0;
  const dispose=figure.disposeExterior;
  figure.disposeExterior=()=>{disposals++;dispose();};
  await element('vehicle').onchange();
  assert.equal(host.children[0],figure);
  assert.equal(disposals,0);
  element('vehicle').value='';
  await element('vehicle').onchange();
  assert.equal(disposals,1);
  assert.equal(host.children.length,0);
});
