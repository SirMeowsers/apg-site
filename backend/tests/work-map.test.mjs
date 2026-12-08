import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import {workMapParts,workMapLimits} from '../src/work-map-parts.mjs';
import {bundledBlueprintViews,archivedBlueprintReferences} from '../src/blueprint-view-index.mjs';
import {builtinBlueprintFor,legacyBlueprintKey} from '../src/blueprint-builtins.mjs';

const source=name=>fs.readFileSync(new URL('../src/'+name,import.meta.url),'utf8');
const ctx=vm.createContext({workMapParts,workMapLimits});
vm.runInContext(source('work-map.js')+'\nthis.cluster=APGWorkMap.cluster;',ctx);
const pt=(id,part,x,y)=>({id,part,x,y,description:'Work on '+part});
const visit=(id,status,...points)=>({id,status,map_points:points});
test('local heat circles count each completed visit once and open all nearby components',()=>{
  const rows=[visit('a','completed',pt('1','radiator',10,55),pt('2','hose',12,62)),visit('b','in_progress',pt('3','pump',11,59)),
    visit('c','completed',pt('4','radiator',15,55)),visit('d','planned',pt('5','brakes',80,70),pt('6','wheel',81,69)),{id:'historical',status:'completed',service_area:'cooling'}];
  const groups=ctx.cluster(rows);
  assert.equal(groups.length,2);assert.equal(groups[0].entries.length,4);assert.equal(groups[0].visits.length,3);
  assert.equal(groups[0].completed,2);assert.equal(groups[0].inProgress,1);assert.equal(groups[1].completed,0);assert.equal(groups[1].planned,1);
  assert.deepEqual([...groups[0].entries.map(e=>e.record.id)],['a','a','b','c']);
  assert.deepEqual(Array.from(ctx.cluster(rows.slice().reverse()),g=>[g.x,g.y]),Array.from(groups,g=>[g.x,g.y]));
});
test('a line of points does not merge distant components into a single area; legacy records have no fabricated parts',()=>{
  const line=Array.from({length:12},(_,i)=>pt(String(i),'other',i*7,50));
  const groups=ctx.cluster([visit('one','completed',...line)]);
  assert.ok(groups.length>4);
  assert.ok(groups.every(g=>Math.max(...g.entries.map(e=>e.point.x))-Math.min(...g.entries.map(e=>e.point.x))<=11));
  assert.equal(ctx.cluster([{id:'old',service_area:'engine'}]).length,0);
});
class MapNode {
  constructor(tag,doc) { this.tag=tag;this.tagName=tag.toUpperCase();this.doc=doc;this.children=[];this.attrs={};this.style={};this.className='';this.value='';this.textContent=''; }
  get classList(){
    const change=(c,add)=>{const names=new Set(this.className.split(' ').filter(Boolean));if(add)names.add(c);else names.delete(c);this.className=[...names].join(' ');};
    return {add:c=>change(c,true),remove:c=>change(c,false),toggle:(c,on)=>change(c,on)};
  }
  setAttribute(k,v){this.attrs[k]=String(v);if(k==='class')this.className=String(v);} removeAttribute(k){delete this.attrs[k];}
  append(...nodes){for(const n of nodes){n.parent=this;this.children.push(n);if(this.tag==='select' && this.children.length===1)this.value=n.value;}}
  prepend(n){this.children.unshift(n);n.parent=this;}
  replaceChildren(...nodes){this.children=[];this.append(...nodes);} remove(){this.parent.children=this.parent.children.filter(n=>n!==this);}
  find(predicate){if(predicate(this))return this;for(const child of this.children){const got=child.find(predicate);if(got)return got;}}
  focus(){this.doc.active=this;} setPointerCapture(id){this.captured=id;}
  set src(value){this.source=value;if(!this.doc.deferImages)this.onload?.();} get src(){return this.source;}
  querySelector(){return this.find(n=>n.tag==='button'&&n.attrs['aria-pressed']==='true');}
  getBoundingClientRect(){return {left:10,right:410,top:100,bottom:300,width:400,height:200};}
}
function mapBrowser(deferImages=false){
  const doc={deferImages};doc.createElement=tag=>new MapNode(tag,doc);doc.createElementNS=(_,tag)=>doc.createElement(tag);
  const scope=vm.createContext({workMapParts,workMapLimits,bundledBlueprintViews,archivedBlueprintReferences,document:doc,crypto,window:{setTimeout(){}}});
  const catalog=source('blueprint-builtins.mjs').replace(/^export (?=function )/gm,'');
  vm.runInContext([catalog,source('vehicle-blueprints.js'),source('work-map.js'),source('work-map-editor.js'),
    'this.start=createWorkMapEditor; this.viewer=APGWorkMap.viewer;'].join('\n'),scope);
  return {scope,doc};
}
function controls(root){
  const named=name=>root.find(n=>n.tag==='button'&&(n.textContent===name||n.value===name));
  const withClass=c=>root.find(n=>n.className.split(' ').includes(c));
  const publicText=()=>root.find(n=>n.tag==='textarea'&&n.attrs['aria-required']);
  const note=()=>root.find(n=>n.tag==='textarea'&&!n.attrs['aria-required']);
  const input=(n,value)=>{n.value=value;n.oninput();};const click=button=>button.onclick({stopPropagation(){},detail:0});
  return {root,named,withClass,publicText,note,input,click};
}
function editor(vehicle={label:'Unsupported vehicle'},points=[],deferImages=false,options={}){
  const {scope,doc}=mapBrowser(deferImages),root=doc.createElement('section');
  const session=scope.start(root,vehicle,points,options);
  return {session,...controls(root)};
}
test('touch and mouse drags, edit, cancel and remove preserve the same component and its private notes',()=>{
  for(const pointerType of ['touch','mouse']){
    const e=editor(),start=e.named('radiator');
    const pointer=(clientX,clientY)=>({pointerType,isPrimary:true,button:0,pointerId:5,clientX,clientY,preventDefault(){}});
    start.onpointerdown(pointer(25,35));start.onpointermove(pointer(30,45));start.onpointerup(pointer(90,200));
    assert.throws(()=>e.session.read(),/work description/);
    e.input(e.publicText(),'Public description');e.input(e.note(),'Shop note');
    const before=e.session.read()[0];assert.equal(before.x,20);assert.equal(before.y,50);
    const marker=e.withClass('wm-edit-pin');
    marker.onpointerdown(pointer(90,200));marker.onpointermove(pointer(170,220));marker.onpointerup(pointer(170,220));
    const after=e.session.read()[0];assert.equal(after.id,before.id);assert.equal(after.x,40);assert.equal(after.y,60);assert.equal(after.staff_notes,'Shop note');
    const other=e.named('hose');other.onpointerdown(pointer(12,12));other.onpointermove(pointer(90,180));other.onpointercancel();
    assert.equal(e.session.read().length,1); e.click(e.named('Remove from visit'));assert.equal(e.session.read().length,0);
  }
});
test('keyboard placement and tap placement work on a vehicle without a matching blueprint',()=>{
  const e=editor(),stage=e.withClass('wm-stage');
  assert.ok(e.withClass('wm-schematic'));
  e.click(e.named('radiator'));
  assert.throws(()=>e.session.read(),/Place the selected component/);
  for(const key of ['ArrowLeft','ArrowUp','Enter'])stage.onkeydown({target:stage,key,shiftKey:true,preventDefault(){}});
  e.input(e.publicText(),'Radiator inspected.');
  const first=e.session.read()[0];assert.equal(first.x,45);assert.equal(first.y,45);
  e.click(e.named('hose'));stage.onclick({clientX:110,clientY:220});
  e.input(e.publicText(),'Hose replaced.');
  const points=e.session.read();assert.equal(points.length,2);assert.equal(points[1].x,25);assert.equal(points[1].y,60);
  e.click(e.named('Move symbol'));stage.onkeydown({target:stage,key:'Escape',preventDefault(){}});
  assert.equal(e.session.read()[1].id,points[1].id);
});

test('a deep-linked job changes twice without changing an overlapping sibling or its visit default',()=>{
  const car={label:'1996 Mercedes-Benz SL500'};
  const first={...pt('upper','hose',22,55),view:'rear',drawing:'r129',description:'Upper hose'};
  const second={...first,id:'lower',description:'Lower hose',status:'completed'};
  const options={pointId:'lower',visitStatus:'planned'};
  let saved=[first,second];
  for (const status of ['in_progress','completed']) {
    const e=editor(car,saved,false,options);
    assert.equal(e.session.selectedPointId,second.id);
    assert.equal(e.named('Rear').attrs['aria-pressed'],'true');
    assert.equal(e.publicText().value,'Lower hose');
    const input=e.withClass('wm-job-status-input');
    input.value=status; input.onchange();
    saved=e.session.read();
    assert.equal(saved[0].status,undefined); assert.equal(saved[0].id,first.id);
    assert.equal(saved[1].status,status); assert.equal(saved[1].id,second.id);
  }
  const e=editor(car,saved,false,options),status=e.withClass('wm-job-status-input');
  e.session.updateVisitStatus('in_progress');
  assert.equal(status.value,'completed'); assert.match(status.children[0].textContent,/Follow visit.*In progress/);
  status.value=''; status.onchange();
  assert.equal(e.session.read()[1].status,null);
});

const reviewedKey='bp-00000000-0000-4000-8000-000000000001';
const reviewed={
  key:reviewedKey,caption:'Shop-approved drawing',alt:'Approved side view',credit:'APG',
  sourceUrl:'https://example.com/drawing',license:'CC BY',licenseUrl:'https://example.com/license',
  views:{front:{src:'/api/blueprints/assets/one/front.png',width:600,height:400},top:{src:'/api/blueprints/assets/one/top.png',width:250,height:600}}
};
const inspectedHatch={label:'1986 Nissan 200SX',body_style:'hatchback'};
test('a four-angle editor saves each component on the chosen sheet and view',()=>{
  const e=editor({label:'1996 Mercedes-Benz SL500'}),stage=e.withClass('wm-stage');
  for(const [label,view] of [['Side','side'],['Front','front'],['Rear','rear'],['Top','top']]){
    e.click(e.named(label));
    assert.equal(e.withClass('wm-frame').attrs['data-view'],view);
    assert.equal(e.withClass('wm-pin-layer').children.length,0);
    e.click(e.named('radiator'));stage.onclick({clientX:110,clientY:150});
    e.input(e.publicText(),'Inspection on '+view);e.input(e.note(),'Internal '+view);
    const point=e.session.read().at(-1);
    assert.equal(point.drawing,'r129');assert.equal(point.view,view);
    assert.equal(point.x,25);assert.equal(point.y,25);
  }
  e.click(e.named('Front'));
  assert.equal(e.publicText().value,'Inspection on front');assert.equal(e.note().value,'Internal front');
  e.click(e.named('Remove from visit'));
  assert.deepEqual(Array.from(e.session.read(),p=>p.view),['side','rear','top']);
  e.click(e.named('Top'));assert.equal(e.withClass('wm-pin-layer').children.length,1);
});
test('choosing a symbol before its angle keeps placement armed until a point is actually added',()=>{
  for(const [car,angle,key,view] of [
    ['1996 Mercedes-Benz C280','Side','w202-c280-dimensions','side'],
    ['1996 Mercedes-Benz SL500','Rear','r129','rear']
  ]) {
    const e=editor({label:car}),stage=e.withClass('wm-stage');
    e.click(e.named('radiator'));
    e.click(e.named(angle));
    assert.equal(e.named('radiator').attrs['aria-pressed'],'true');
    assert.throws(()=>e.session.read(),/Place the selected component/);
    stage.onclick({clientX:10,clientY:300});
    assert.throws(()=>e.session.read(),/work description/);
    e.input(e.publicText(),'Replaced radiator');
    const [point]=e.session.read();
    assert.deepEqual([point.part,point.x,point.y,point.drawing,point.view],['radiator',0,100,key,view]);
  }
});
test('a delayed drawing retains the armed tool and requires a fresh placement after it loads',()=>{
  const e=editor({label:'1996 Mercedes-Benz SL500'},[],true),stage=e.withClass('wm-stage');
  const previous=e.withClass('wm-blueprint');
  e.click(e.named('radiator'));e.click(e.named('Top'));
  previous.onload();
  stage.onclick({clientX:110,clientY:200});
  assert.match(e.withClass('wm-notice').textContent,/drawing is loading/i);
  assert.throws(()=>e.session.read(),/Place the selected component/);
  e.withClass('wm-blueprint').onload();
  stage.onclick({clientX:110,clientY:200});
  e.input(e.publicText(),'Pressure checked.');
  assert.deepEqual(Array.from(e.session.read(),p=>[p.drawing,p.view,p.x,p.y]),[['r129','top',25,50]]);
});
test('switching angle during a move leaves the original point on its original drawing',()=>{
  const e=editor({label:'1996 Mercedes-Benz SL500'},[{...pt('original','hose',20,40),drawing:'r129',view:'side'}]);
  e.click(e.named('Move symbol'));e.click(e.named('Front'));
  assert.match(e.withClass('wm-notice').textContent,/move cancelled/i);
  e.withClass('wm-stage').onclick({clientX:210,clientY:200});
  assert.deepEqual(Array.from(e.session.read(),p=>[p.id,p.x,p.y,p.drawing,p.view]),[['original',20,40,'r129','side']]);
});
test('a generic legacy pin stays on its schematic after matching, including a newly bundled Nissan sheet',()=>{
  for(const match of [inspectedHatch,{label:'Shop car',blueprint:reviewed}]){
    const old=pt('before','hose',20,33);
    const e=editor({label:'Shop car'},[old]);
    e.input(e.publicText(),'Unsaved change');e.input(e.note(),'Private change');
    e.session.updateVehicle(match);
    assert.ok(e.withClass('wm-schematic'));
    assert.equal(e.named('General diagram').attrs['aria-pressed'],'true');
    assert.equal(e.publicText().value,'Unsaved change');assert.equal(e.note().value,'Private change');
    e.click(e.named('Front'));assert.equal(e.withClass('wm-pin-layer').children.length,0);
    const saved=e.session.read()[0];
    assert.equal(saved.view,'side');assert.equal(saved.drawing,'schematic');
    assert.equal(saved.description,'Unsaved change');
    const reopened=editor(match,[old]);
    assert.ok(reopened.withClass('wm-schematic'));
    assert.equal(reopened.session.read()[0].drawing,'schematic');
  }
});
test('a partial approved sheet starts on its first actual view and never offers missing angles',()=>{
  const e=editor({label:'Shop car',blueprint:reviewed});
  assert.equal(e.named('Side'),undefined);assert.equal(e.named('Rear'),undefined);
  assert.equal(e.named('Front').attrs['aria-pressed'],'true');
  assert.equal(e.withClass('wm-blueprint').src,reviewed.views.front.src);
  const failed=e.withClass('wm-blueprint');
  e.click(e.named('Top'));failed.onerror();
  assert.equal(e.withClass('wm-stage').attrs['data-unavailable'],'false');
  const current=e.withClass('wm-blueprint');current.onerror();
  assert.equal(e.withClass('wm-stage').attrs['data-unavailable'],'true');
  e.click(e.named('hose'));e.withClass('wm-stage').onclick({clientX:120,clientY:240});
  assert.equal(e.session.read().length,0);
});
test('the customer heat map counts work on its original view and can open notes from earlier drawings',()=>{
  const {scope}=mapBrowser(),calls=[];
  const back=pt('a','radiator',20,35),top={...pt('b','hose',20,35),drawing:reviewedKey,view:'top'};
  const historyKey='bp-00000000-0000-4000-8000-000000000099';
  const historic={...pt('c','pump',20,35),drawing:historyKey,view:'rear'};
  const car={label:'1996 Mercedes-Benz SL500',blueprint:reviewed,blueprint_history:[{key:historyKey,caption:'Earlier shop reference',views:{rear:{src:'/prior/rear.png'}}}]};
  const {section}=scope.viewer(car,[visit('one','completed',back,top),visit('two','completed',historic)],v=>calls.push(v));
  const v=controls(section);
  assert.equal(v.withClass('wm-blueprint').src,reviewed.views.top.src);
  assert.equal(v.named('Top').attrs['aria-pressed'],'true');
  v.click(v.named('Front'));
  assert.equal(v.withClass('wm-blueprint').src,reviewed.views.front.src);
  assert.equal(v.withClass('wm-hotspot'),undefined);
  assert.equal(v.withClass('wm-heat-layer').children.length,0);
  v.click(v.named('Top'));v.click(v.withClass('wm-hotspot'));
  assert.deepEqual([...calls.at(-1)],['one']);assert.equal(v.withClass('wm-description').textContent,'Work on hose');
  assert.equal(v.withClass('wm-credit').find(n=>n.tag==='a').href,reviewed.sourceUrl);
  v.click(v.named('Side · 1992 R129 AMG reference'));
  assert.equal(v.withClass('wm-blueprint').src,'/assets/r129-blueprint.png');
  v.click(v.withClass('wm-hotspot'));assert.equal(v.withClass('wm-description').textContent,'Work on radiator');
  v.click(v.named('Rear · Earlier shop reference'));
  assert.equal(v.withClass('wm-blueprint').src,'/prior/rear.png');
  v.click(v.withClass('wm-hotspot')); assert.deepEqual([...calls.at(-1)],['two']);
  assert.equal(v.withClass('wm-description').textContent,'Work on pump');
});
test('planned, active, and completed work draw visible heat separately from their clickable markers',()=>{
  const {scope}=mapBrowser(),car={label:'1996 Mercedes-Benz SL500'},selected=[];
  const records=[visit('plan','planned',pt('a','radiator',15,40),pt('b','hose',16,41)),
    visit('active','in_progress',pt('c','brakes',50,50)),visit('done','completed',pt('d','exhaust',80,70))];
  const v=controls(scope.viewer(car,records,visits=>selected.push(visits)).section);
  const heat=v.withClass('wm-heat-layer'),pins=v.withClass('wm-pin-layer').children;
  assert.equal(heat.attrs['aria-hidden'],'true');
  assert.equal(heat.children.length,3);
  for (const [index,status,count] of [[0,'planned',0],[1,'active',0],[2,'completed',1]]) {
    const spot=heat.children[index],pin=pins[index];
    assert.ok(spot.className.endsWith('wm-level-'+count));
    assert.equal(spot.style.left,pin.style.left);
    assert.equal(spot.style.top,pin.style.top);
    if(status!=='completed') assert.equal(spot.attrs['data-'+status],'true');
  }
  assert.match(pins[0].attrs['aria-label'],/2 components · 1 visit with planned work/);
  v.click(pins[0]);
  assert.deepEqual([...selected.at(-1)],['plan']);
  assert.match(v.withClass('wm-description').textContent,/radiator|hose/);
  const plannedOnly=controls(scope.viewer(car,[records[0]],()=>{}).section);
  assert.equal(plannedOnly.withClass('wm-heat-layer').children.length,1);
  assert.ok(plannedOnly.withClass('wm-planned-key'));
  const empty=controls(scope.viewer(car,[],()=>{}).section);
  assert.equal(empty.named('Side').attrs['aria-pressed'],'true');
  assert.equal(empty.withClass('wm-heat-layer').children.length,0);
});
test('Nissan S12 hatch references require a compatible body, family and year',()=>{
  for(const car of [inspectedHatch,{label:'1984 Nissan Silvia liftback'},{label:'S12',make:'Nissan',model:'Gazelle',year:1988,body_style:'hatchback'}]){
    assert.equal(builtinBlueprintFor(car)?.key,'s12-hatch');assert.equal(legacyBlueprintKey(car),'schematic');
  }
  for(const car of [{label:'1986 Nissan 200SX'},{label:'1986 Nissan 200SX coupe'},{label:'1986 Nissan Silvia hatchback',body_style:'coupe'},
    {label:'1986 Toyota 200SX hatchback'},{label:'1986 Nissan Silvia S14 hatchback'},{label:'1986 Nissan Silvia hatchback',make:'Ford'},
    {label:'1989 Nissan Silvia hatchback'},{label:'1986 Nissan 200SX hatchback',year:1984}]){
    assert.equal(builtinBlueprintFor(car),null,JSON.stringify(car));
  }
});
test('corrected complete identity outranks an obsolete display name while consistent chassis can resolve a boundary year',()=>{
  const previous='1996 Mercedes-Benz SL500';
  assert.equal(builtinBlueprintFor({label:previous,year:2005,make:'Honda',model:'Civic'}),null);
  assert.equal(builtinBlueprintFor({label:previous,year:1996,make:'Mercedes-Benz',model:'S600'})?.key,'w140');
  assert.equal(builtinBlueprintFor({label:'W203',year:2000,make:'Mercedes-Benz',model:'C-Class',body_style:'sedan'})?.key,'w203');
  assert.equal(builtinBlueprintFor({label:'1996 Mercedes-Benz S600 Coupe',year:1996,make:'Mercedes-Benz',model:'S600'}),null);
  assert.equal(legacyBlueprintKey({label:previous,year:1996,make:'Honda',model:'Civic'}),'r129');
});
test('a previous reference keeps its existing pins editable without creating work on a retired frame',()=>{
  const old={...pt('before','radiator',30,40),view:'side',drawing:'r129'};
  const e=editor({label:'Shop car',blueprint:reviewed},[old]);
  assert.equal(e.withClass('wm-toolbar').hidden,true);
  assert.equal(e.withClass('wm-blueprint').src,'/assets/r129-blueprint.png');
  e.input(e.publicText(),'Corrected earlier description.');
  e.click(e.named('Move symbol'));e.withClass('wm-stage').onclick({clientX:110,clientY:150});
  const p=e.session.read()[0];assert.equal(p.drawing,'r129');assert.equal(p.x,25);assert.equal(p.description,'Corrected earlier description.');
  e.click(e.named('Front'));assert.equal(e.withClass('wm-toolbar').hidden,false);
});

test('one shared area keeps each visit and component addressable with its own progress',()=>{
  const first={...visit('first','in_progress',
    {...pt('a','hose',35,70),status:'completed',description:'Return hose replaced'},
    {...pt('b','hose',35,70),status:'planned',description:'Inspect supply hose'},
    pt('c','hose',35,70)),title:'First visit',service_date:'2026-11-15'};
  const second={...visit('second','completed',pt('b','hose',35,70)),title:'Second visit',service_date:'2026-11-16'};
  const [group]=ctx.cluster([first,second]);
  assert.deepEqual([group.planned,group.inProgress,group.completed],[1,1,2]);
  const {scope}=mapBrowser(), edits=[], filters=[];
  const viewer=scope.viewer({label:'Shop vehicle'},[first,second],visits=>filters.push(visits),null,
    (recordId,pointId)=>edits.push([recordId,pointId]));
  const v=controls(viewer.section);
  const hotspot=v.withClass('wm-hotspot');
  assert.equal(hotspot.attrs['data-planned'],'true');
  assert.equal(hotspot.attrs['data-active'],'true');
  v.click(hotspot);
  assert.deepEqual(Array.from(filters.at(-1)),['first','second']);
  const items=v.withClass('wm-details').children.filter(n=>n.tag==='article').map(controls);
  const byDescription=d=>items.find(item=>item.withClass('wm-description').textContent===d);
  assert.equal(byDescription('Return hose replaced').withClass('wm-job-status').textContent,'Completed');
  assert.equal(byDescription('Inspect supply hose').withClass('wm-job-status').textContent,'Planned');
  assert.deepEqual(items.map(item=>item.withClass('wm-job-status').textContent).sort(),
    ['Completed','Completed','In progress','Planned']);
  for(const item of items) item.click(item.named('Edit job'));
  assert.deepEqual(edits,[['first','a'],['first','b'],['first','c'],['second','b']]);
  const readOnly=controls(scope.viewer({label:'Shop vehicle'},[first,second],()=>{}).section);
  readOnly.click(readOnly.withClass('wm-hotspot'));
  assert.equal(readOnly.named('Edit job'),undefined);
  assert.equal(readOnly.withClass('wm-job-status').textContent,'Completed');
});

test('explicit assignment opens the newly selected drawing and keeps edited jobs on their original historical angles',()=>{
  for(const view of ['front','rear']) {
    const original={...pt('old','radiator',0,100),drawing:'r129',view};
    const e=editor({label:'1996 Mercedes-Benz SL500'},[original]);
    e.input(e.publicText(),'Pressure test after cooldown');
    e.session.updateVehicle({label:'1996 Mercedes-Benz SL500',blueprint:reviewed},{showCurrent:true});
    assert.equal(e.named('Front').attrs['aria-pressed'],'true');
    assert.equal(e.withClass('wm-blueprint').src,reviewed.views.front.src);
    const earlier=e.root.find(node=>node.textContent.startsWith(view==='front'?'Front · 1992 R129':'Rear · 1992 R129'));
    e.click(earlier);
    assert.equal(e.publicText().value,'Pressure test after cooldown');
    const [saved]=e.session.read();
    assert.deepEqual([saved.drawing,saved.view,saved.x,saved.y],['r129',view,0,100]);
  }
});
