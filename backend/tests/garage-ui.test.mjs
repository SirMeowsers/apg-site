import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';import vm from 'node:vm';
import worker from '../../dist/server/index.js';
import {MERCEDES_PAINTS} from '../src/mercedes-paint-catalog.mjs';
const html=fs.readFileSync(new URL('../src/garage.html',import.meta.url),'utf8');
const served=await (await worker.fetch(new Request('https://apg.test/garage.html'),{})).text();
const script=served.match(/<script>([\s\S]*?)<\/script>/)[1];
function fakeElement(tag='div'){
  return {getCameraOrbit:tag==='model-viewer'?()=>({}):undefined,tag,tagName:tag.toUpperCase(),className:'',hidden:true,disabled:false,textContent:'',value:'',children:[],attributes:{},style:{},offsetLeft:0,scrollLeft:0,
    addEventListener(type,fn){this['on'+type]??=fn;},setAttribute(k,v){this.attributes[k]=String(v);},append(...nodes){for(const node of nodes){node.offsetLeft=this.children.length*600;this.children.push(node);}},
    replaceChildren(...nodes){this.children=[];this.append(...nodes);},focus(){this.focused=true;},scrollTo(v){this.scrollLeft=v.left;},
    find(predicate){if(predicate(this))return this;for(const child of this.children){const match=child.find(predicate);if(match)return match;}},
    querySelector(selector){return this.find(n=>selector.startsWith('.')&&n.className.split(' ').includes(selector.slice(1)));}
  };
}
async function render(signedIn,options={}){
  const elements=new Proxy({}, {get(obj,id){return obj[id]??=fakeElement();}}),calls=[];
  const paints=new Map();
  let cars=options.vehicles||[];
  await vm.runInNewContext(script.replaceAll("import('/assets/model-viewer-4.1.0.min.js')","Promise.resolve()"),{
    document:{getElementById:id=>elements[id],createElement:fakeElement,createElementNS:(_,tag)=>fakeElement(tag)},
    AbortController,setTimeout:()=>1,clearTimeout(){},matchMedia:()=>({matches:false}),
    window:{location:{assign:path=>calls.push({navigation:path})}},
    fetch:async(path,init)=>{
      calls.push({path,init});let result;
      if(path==='/api/me')result={signedIn,owner:!!options.owner,account:{id:'PRIVATE-ID'}};
      else if(path==='/api/garage/profile'){
        if(options.profileFail)throw new Error('Profile unavailable');
        result=init?.method==='POST'?{...JSON.parse(init.body),needsName:false}:options.profile||{firstName:'Evan',lastInitial:'C',needsName:false};
      }else if(path==='/api/garage/setup')result={status:options.setupStatus||'not_requested'};
      else if(path==='/api/garage/vehicles'&&init.method==='POST'){
        const d=JSON.parse(init.body);result={id:'new-car',...d,body_style:d.bodyStyle};cars=[...cars,result];
      }else if(path.endsWith('/blueprint-details')&&init.method==='PATCH'){
        const id=decodeURIComponent(path.split('/').at(-2)),d=JSON.parse(init.body);
        cars=cars.map(car=>car.id===id?{...car,year:d.year,make:d.make,model:d.model,body_style:d.bodyStyle}:car);
        result={vehicle:cars.find(car=>car.id===id)};
      }else if(path.endsWith('/exterior')){
        result=paints.get(path) || {revision:0,paint:null,paint_code:null,issues:[]};
        if(init.method==='PATCH'){
          const patch=JSON.parse(init.body),paint=MERCEDES_PAINTS.find(p=>p.code===patch.paint_code);
          assert.equal(patch.expected_revision,result.revision);
          result={...result,revision:result.revision+1,paint:paint?.hex ?? null,paint_code:paint?.code ?? null};
          paints.set(path,result);
        }
      }else if(path.startsWith('/api/garage/vehicles/')){
        const id=decodeURIComponent(path.split('/').at(-1));
        result={vehicle:options.historyVehicle || cars.find(v=>v.id===id),records:options.records||[],canEditWork:options.editableVehicles?.includes(id)};
      }else result={vehicles:cars};
      return{ok:!options.fail,json:async()=>result};
    }
  });
  return{elements,calls};
}
const sample={id:'sl500',label:'1996 Mercedes-Benz SL500',year:null,make:'',model:'',trim:'',engine:'',transmission:'unknown',body_style:'unknown'};
test('signed-out shows sign in and cannot add a car or see Garage',async()=>{const{elements:e,calls}=await render(false);assert.equal(e['sign-in'].hidden,false);assert.equal(e['sign-out'].hidden,true);assert.equal(e['add-car'].hidden,true);assert.equal(e['garage-content'].hidden,true);assert.equal(calls.length,1)});
test('signed-in empty Garage opens self-add without approval or raw identity',async()=>{const{elements:e}=await render(true);assert.equal(e['sign-in'].hidden,true);assert.equal(e['sign-out'].hidden,false);assert.equal(e['add-car'].hidden,false);assert.equal(e['empty-garage'].hidden,false);assert.doesNotMatch(e.status.textContent,/PRIVATE-ID/)});
test('identity failure exposes neither sign-in loop nor car form',async()=>{const{elements:e}=await render(false,{fail:true});assert.equal(e['sign-in'].hidden,true);assert.equal(e['add-car'].hidden,true);assert.match(e.status.textContent,/refresh/)});
test('shop-history verification never blocks self-add',async()=>{for(const setupStatus of ['pending','declined','linked','unlinked']){const{elements:e}=await render(true,{setupStatus});assert.equal(e.setup.hidden,true);assert.equal(e['add-car'].hidden,false);assert.equal(e['sign-in'].hidden,true);}});
test('owner shortcuts appear only for configured signed-in owner',async()=>{for(const owner of [true,false]){const{elements:e}=await render(true,{owner});assert.equal(e['owner-links'].hidden,!owner)}});
test('history request sends only name and car, not identity or role',async()=>{const{elements:e,calls}=await render(true,{setupStatus:'pending'});e['setup-name'].value='Customer';e['setup-car'].value='1996 SL500';await e['setup-form'].onsubmit({preventDefault(){}});const sent=calls.at(-1);assert.equal(sent.path,'/api/garage/setup');assert.deepEqual(JSON.parse(sent.init.body),{displayName:'Customer',vehicleLabel:'1996 SL500'});assert.equal(e.setup.hidden,true)});
test('a single SL500 leads with sourced R129 blueprint, no carousel arrows or open forms',async()=>{const{elements:e}=await render(true,{vehicles:[sample]});assert.equal(e['carousel-controls'].hidden,true);assert.equal(e['add-car'].hidden,true);assert.equal(e.vehicles.children[0].children[0].src,'/assets/r129-blueprint.png');assert.equal(e.vehicles.children[0].children.at(-1).children[0].textContent,'1992 R129 AMG reference');assert.equal(e.vehicles.children[0].attributes['aria-pressed'],'true');assert.equal(e['history-link'].open,undefined);assert.equal(e.history.find(n=>n.className==='history-empty').children[0].textContent,'No service records yet.');});
test('an authorized Garage vehicle opens the diagram editor even before its first visit',async()=>{
  const {elements:e}=await render(true,{vehicles:[sample],editableVehicles:[sample.id]});
  const add=e.history.find(n=>n.textContent==='Add work to the diagram');
  assert.equal(add.href,'/staff?vehicle=sl500');
  assert.ok(e.history.find(n=>n.className==='service-map'));
});
test('work editing follows vehicle authorization and opens the exact saved record',async()=>{
  const other={...sample,id:'c280',label:'1996 Mercedes-Benz C280'};
  const record={id:'cooling-visit',title:'Cooling service',status:'completed',service_date:'2026-11-18',service_area:'cooling',customer_summary:'Pressure-tested the cooling system.'};
  const {elements:e}=await render(true,{vehicles:[sample,other],editableVehicles:[sample.id],records:[record]});
  const edit=e.history.find(n=>n.textContent==='Edit work');
  assert.equal(edit.href,'/staff?vehicle=sl500&record=cooling-visit');
  assert.equal(edit.attributes['aria-label'],'Edit work for Cooling service');
  await e.vehicles.children[1].onclick();
  assert.equal(e.history.find(n=>n.textContent==='Add work to the diagram'),undefined);
  assert.equal(e.history.find(n=>n.textContent==='Edit work'),undefined);
  assert.ok(e.history.find(n=>n.textContent===record.customer_summary));
});
test('multiple cars have bounded, keyboard-operable selection without autoplay',async()=>{const{elements:e}=await render(true,{vehicles:[sample,{...sample,id:'sedan',label:'1994 E320'}]});assert.equal(e['carousel-controls'].hidden,false);assert.equal(e['vehicle-prev'].disabled,true);assert.equal(e['vehicle-next'].disabled,false);e.vehicles.onkeydown({key:'ArrowRight',preventDefault(){}});assert.equal(e['vehicle-position'].textContent,'2 / 2');assert.equal(e.vehicles.children[1].focused,true);assert.equal(e['vehicle-next'].disabled,true);assert.equal(e.vehicles.scrollLeft,600);});
test('adding a car sends optional details and selects its card without claiming records',async()=>{const{elements:e,calls}=await render(true,{vehicles:[sample]});e['car-label'].value='My coupe';e['car-year'].value='2001';e['car-engine'].value='3.2L';e['car-transmission'].value='manual';e['car-body-style'].value='coupe';await e['add-car-form'].onsubmit({preventDefault(){}});const sent=calls.find(c=>c.path==='/api/garage/vehicles');assert.deepEqual(JSON.parse(sent.init.body),{label:'My coupe',year:2001,make:'',model:'',trim:'',engine:'3.2L',transmission:'manual',bodyStyle:'coupe'});assert.equal(e['car-label'].value,'');assert.equal(e['add-car'].hidden,true);assert.equal(e['vehicle-position'].textContent,'2 / 2');assert.equal(e.vehicles.scrollLeft,600);assert.equal(e.status.textContent,'Vehicle added.');});
test('blank optional details and all transmission choices remain available',async()=>{assert.match(html,/<option value="manual">Manual<\/option>/);assert.match(html,/<option value="automatic">Automatic<\/option>/);assert.match(html,/<option value="dct">DCT<\/option>/);assert.match(html,/<option value="unknown">I don’t know<\/option>/);const{elements:e,calls}=await render(true);e['car-label'].value='Car';await e['add-car-form'].onsubmit({preventDefault(){}});const d=JSON.parse(calls.find(c=>c.path==='/api/garage/vehicles').init.body);assert.equal(d.year,null);assert.equal(d.transmission,'unknown');assert.equal(d.bodyStyle,'unknown');});
test('duplicate clicks during a save send a single request',async()=>{const{elements:e,calls}=await render(true);e['car-label'].value='Car';await Promise.all([1,2].map(()=>e['add-car-form'].onsubmit({preventDefault(){}})));assert.equal(calls.filter(c=>c.path==='/api/garage/vehicles'&&c.init.method==='POST').length,1);});
test('user-supplied label and history text are rendered only as text',async()=>{assert.doesNotMatch(script,/innerHTML|insertAdjacentHTML/);const{elements:e}=await render(true,{vehicles:[{...sample,label:'<img src=x onerror=alert(1)>'}]});assert.equal(e.vehicles.children[0].children[1].textContent,'<img src=x onerror=alert(1)>');});

test('account name uses private first name and last initial without an identity field',async()=>{const{elements:e,calls}=await render(true,{vehicles:[sample]});assert.equal(e['account-name'].hidden,false);assert.equal(e['profile-first-name'].value,'Evan');assert.equal(e['profile-last-initial'].value,'C');e['profile-first-name'].value='Evan';e['profile-last-initial'].value='D';await e['account-name-form'].onsubmit({preventDefault(){}});const sent=calls.find(c=>c.path==='/api/garage/profile'&&c.init?.method==='POST');assert.deepEqual(JSON.parse(sent.init.body),{firstName:'Evan',lastInitial:'D'});assert.equal(e['profile-status'].textContent,'Name saved.');});
test('unavailable profile never blocks the vehicle Garage',async()=>{const{elements:e}=await render(true,{vehicles:[sample],profileFail:true});assert.equal(e.vehicles.children.length,1);assert.equal(e['garage-content'].hidden,false);assert.match(e['profile-status'].textContent,/still use your Garage/);});
test('a missing profile opens above the vehicle form and supports mobile name entry',async()=>{
  const {elements:e}=await render(true,{profile:{firstName:'',lastInitial:'',needsName:true}});
  assert.equal(e['account-name'].open,true);assert.match(e['profile-status'].textContent,/complete your profile/);
  assert.ok(html.indexOf('<details id="account-name"')<html.indexOf('<section id="add-car"'));
  assert.match(html,/<input id="profile-first-name"[^>]*autocapitalize="words"/);
  assert.match(html,/<input id="profile-last-initial"[^>]*autocapitalize="characters"/);
  assert.match(html,/@media\(max-width:600px\)\{#account-name input\{font-size:16px;min-height:46px/);
});

test('known Mercedes chassis select their actual source blueprints',async()=>{for(const [label,key] of [['1996 Mercedes-Benz SL500','r129'],['1996 Mercedes-Benz S600','w140'],['1996 Mercedes-Benz C280','w202-c280-dimensions']]){const{elements:e}=await render(true,{vehicles:[{...sample,label}]});assert.equal(e.vehicles.children[0].children[0].src,'/assets/'+key+'-blueprint.png');}});
test('unmatched generations and body styles never receive invented or mismatched car art',async()=>{for(const v of [{...sample,label:'2006 Mercedes-Benz SL500'},{...sample,label:'2008 Mercedes-Benz S600'},{...sample,label:'2009 Mercedes-Benz C280'},{...sample,label:'1996 Mercedes-Benz S600 Coupe',body_style:'coupe'},{...sample,label:'My car',body_style:'roadster'}]){const{elements:e}=await render(true,{vehicles:[v]});assert.equal(e.vehicles.children[0].children[0].src,undefined);assert.equal(e.vehicles.children[0].children[0].textContent,'No blueprint available');}});
test('all generated fallback references are removed and source credits are reachable',()=>{assert.doesNotMatch(html,/vehicle-roadster\.svg|vehicle-car\.svg|Generic (roadster|car) outline/);assert.match(html,/href="\/artwork"/);});

test('explicit chassis conflicts, unsupported chassis and generation boundary years stay neutral',async()=>{for(const label of ['2001 Mercedes-Benz SL500 R230','1999 Mercedes-Benz C-Class W203 C230','1991 Mercedes-Benz 500SEL W126','1989 Mercedes-Benz 500SL R107','2000 Mercedes-Benz C280','1998 Mercedes-Benz S600','2001 Mercedes-Benz SL500','1996 Mercedes-Benz SL500 R129 W140']){const{elements:e}=await render(true,{vehicles:[{...sample,label}]});assert.equal(e.vehicles.children[0].children[0].src,undefined,label);}const{elements:e}=await render(true,{vehicles:[{...sample,label:'1996 Mercedes-Benz C230',body_style:'roadster'}]});assert.equal(e.vehicles.children[0].children[0].src,undefined);});

test('W202 dimension drawing faces left without mirroring and retains the vehicle label',async()=>{const{elements:e}=await render(true,{vehicles:[sample,{...sample,id:'s600',label:'1996 Mercedes-Benz S600'},{...sample,id:'c280',label:'1996 Mercedes-Benz C280'}]});const cards=e.vehicles.children;assert.equal(cards[0].children[0].className,'vehicle-art');assert.equal(cards[1].children[0].className,'vehicle-art');assert.equal(cards[2].children[0].className,'vehicle-art');assert.equal(cards[2].children[1].textContent,'1996 Mercedes-Benz C280');assert.match(html,/\.vehicle-art\.mirrored\{transform:scaleX\(-1\)\}/);});

test('W210 chassis and confidently dated E-Class sedans use the supplied blueprint',async()=>{for(const vehicle of [{...sample,label:'W210'},{...sample,label:'1998 Mercedes-Benz E320'},{...sample,label:'2001 Mercedes-Benz E430'},{...sample,label:'1999 Mercedes-Benz E55 AMG'},{...sample,label:'My E-Class',make:'Mercedes-Benz',model:'E 320',year:1997,body_style:'sedan'},{...sample,label:'2002 W210 E320'}]){const{elements:e}=await render(true,{vehicles:[vehicle]});assert.equal(e.vehicles.children[0].children[0].src,'/assets/w210-blueprint.png',vehicle.label);assert.equal(e.vehicles.children[0].children[0].className,'vehicle-art');assert.equal(e.vehicles.children[0].children.at(-1).children[0].textContent,'W210 sedan reference');}});
test('W210 art is not applied to other generations, wagons, unsupported bodies or ambiguous years',async()=>{for(const vehicle of [{...sample,label:'1994 Mercedes-Benz E320'},{...sample,label:'2004 Mercedes-Benz E320'},{...sample,label:'1995 Mercedes-Benz E320'},{...sample,label:'2002 Mercedes-Benz E320'},{...sample,label:'1998 Mercedes-Benz E320 S210'},{...sample,label:'1998 Mercedes-Benz E320 estate'},{...sample,label:'1998 W210 E320',body_style:'wagon'},{...sample,label:'1998 W210',body_style:'coupe'},{...sample,label:'2001 Mercedes-Benz E320 W211'},{...sample,label:'1998 W210 W124'},{...sample,label:'2004 W210'},{...sample,label:'Mercedes-Benz E320'},{...sample,label:'1998 E320'}]){const{elements:e}=await render(true,{vehicles:[vehicle]});assert.equal(e.vehicles.children[0].children[0].src,undefined,vehicle.label);}});


test('W203 chassis and confidently dated C-Class sedans use the licensed blueprint',async()=>{for(const vehicle of [{...sample,label:'W203'},{...sample,label:'2000 W203 C200'},{...sample,label:'2007 W203 C230'},{...sample,label:'2002 Mercedes-Benz C240'},{...sample,label:'2005 Mercedes-Benz C280'},{...sample,label:'My C-Class',make:'Mercedes-Benz',model:'C 320',year:2003,body_style:'sedan'}]){const{elements:e}=await render(true,{vehicles:[vehicle]});assert.equal(e.vehicles.children[0].children[0].src,'/assets/w203-blueprint.png',vehicle.label);assert.equal(e.vehicles.children[0].children[0].className,'vehicle-art mirrored');assert.equal(e.vehicles.children[0].children.at(-1).children[0].textContent,'2004 W203 sedan reference');}});
test('W203 sedan art stays off wagons, sport coupes, conflicting chassis and boundary years',async()=>{for(const vehicle of [{...sample,label:'2003 Mercedes-Benz C230 CL203'},{...sample,label:'2003 Mercedes-Benz C240 S203'},{...sample,label:'2003 Mercedes-Benz C240 wagon'},{...sample,label:'2004 W203',body_style:'coupe'},{...sample,label:'2004 W203',body_style:'hatchback'},{...sample,label:'2004 W203 W202'},{...sample,label:'2007 Mercedes-Benz C230'},{...sample,label:'2000 Mercedes-Benz C230'},{...sample,label:'2008 W203 C230'},{...sample,label:'2003 C240'},{...sample,label:'Mercedes-Benz C240'}]){const{elements:e}=await render(true,{vehicles:[vehicle]});assert.equal(e.vehicles.children[0].children[0].src,undefined,vehicle.label);}});

test('new live model shapes receive the correct sourced family references without changing vehicle data',async()=>{for(const [vehicle,key] of [[{...sample,label:'2004 SLK230',year:2004,make:'',model:'SLK230',trim:'Sport',body_style:'roadster'},'r170'],[{...sample,label:'2005 Mercedes Benz C230',year:2005,make:'',model:'c230',trim:'Sport',body_style:'sedan'},'w203'],[{...sample,label:'1995 Ford Econoline 350',year:1995,make:'Ford',model:'E350',trim:'Club Wagon',body_style:'truck'},'econoline']]){const original=JSON.stringify(vehicle),{elements:e}=await render(true,{vehicles:[vehicle]});assert.equal(e.vehicles.children[0].children[0].src,'/assets/'+key+'-blueprint.png');assert.equal(e.vehicles.children[0].children[1].textContent,vehicle.label);assert.equal(JSON.stringify(vehicle),original);}});
test('R170 matching accepts explicit chassis and distinctive SLK models, not later or conflicting vehicles',async()=>{for(const vehicle of [{...sample,label:'R170'},{...sample,label:'2001 Mercedes-Benz SLK200'},{...sample,label:'2004 SLK320'},{...sample,label:'2003 SLK32 AMG'}]){const{elements:e}=await render(true,{vehicles:[vehicle]});assert.equal(e.vehicles.children[0].children[0].src,'/assets/r170-blueprint.png',vehicle.label);}for(const vehicle of [{...sample,label:'2004 Mercedes-Benz SLK200'},{...sample,label:'2005 SLK230'},{...sample,label:'2004 SLK350'},{...sample,label:'2004 SLK230 R171'},{...sample,label:'2004 SLK230',make:'Ford'},{...sample,label:'2004 SLK230',body_style:'sedan'},{...sample,label:'SLK230'}]){const{elements:e}=await render(true,{vehicles:[vehicle]});assert.equal(e.vehicles.children[0].children[0].src,undefined,vehicle.label);}});
test('Econoline art requires Ford, the correct period and a compatible body',async()=>{for(const vehicle of [{...sample,label:'1995 Ford Club Wagon',body_style:'wagon'},{...sample,label:'1997 Ford E-350',body_style:'truck'}]){const{elements:e}=await render(true,{vehicles:[vehicle]});assert.equal(e.vehicles.children[0].children[0].src,'/assets/econoline-blueprint.png');assert.equal(e.vehicles.children[0].children[0].className,'vehicle-art mirrored');}for(const vehicle of [{...sample,label:'1995 E350',body_style:'truck'},{...sample,label:'1995 Mercedes-Benz E350',body_style:'sedan'},{...sample,label:'1991 Ford Econoline',body_style:'truck'},{...sample,label:'2003 Ford Econoline',body_style:'truck'},{...sample,label:'1995 Ford E350 cutaway',body_style:'truck'},{...sample,label:'1995 Ford E350 camper',body_style:'truck'},{...sample,label:'1995 Ford Econoline',body_style:'sedan'},{...sample,label:'1995 Ford Econoline W210',body_style:'truck'}]){const{elements:e}=await render(true,{vehicles:[vehicle]});assert.equal(e.vehicles.children[0].children[0].src,undefined,vehicle.label);}});

test('with no visits the chosen Garage vehicle already has its actual blueprint views',async()=>{
  const {elements:e}=await render(true,{vehicles:[sample]});
  const tabs=e.history.find(n=>n.attributes['aria-label']==='Blueprint views');
  assert.deepEqual(tabs.children.map(n=>n.textContent),['Side','Front','Rear','Top']);
  assert.equal(tabs.children[0].attributes['aria-pressed'],'true');
  assert.equal(e.vehicles.children[0].find(n=>n.className==='open-record').textContent.trim(),'View 4 angles & history');
  for(const button of tabs.children){
    button.onclick();
    const view=button.textContent.toLowerCase();
    assert.equal(e.history.find(n=>n.className==='wm-frame').attributes['data-view'],view);
    assert.equal(e.history.find(n=>n.tag==='img').src,'/assets/r129-'+(view==='side'?'blueprint':view)+'.png');
  }
  const {elements:other}=await render(true,{vehicles:[{...sample,label:'1996 Mercedes-Benz C280'}]});
  const w202Tabs=other.history.find(n=>n.attributes['aria-label']==='Blueprint views');
  assert.deepEqual(w202Tabs.children.map(n=>n.textContent),['Side','Front','Rear','Top']);
});
test('a partially approved reference can have a front cover and scoped, source-credited front heat',async()=>{
  const blueprint={key:'bp-11111111-2222-4333-8444-555555555555',caption:'Shop reference',alt:'Technical drawing',credit:'Blueprint artist',
    sourceUrl:'https://example.com/art',license:'CC BY',licenseUrl:'https://example.com/license',views:{front:{src:'/api/blueprints/assets/key/front.png'}}};
  const point={id:'p',part:'radiator',x:25,y:50,description:'Radiator inspected',view:'front',drawing:blueprint.key};
  const row={id:'v',title:'Cooling service',status:'completed',service_date:'2026-11-18',service_area:'cooling',map_points:[point]};
  const {elements:e}=await render(true,{vehicles:[{...sample,label:'New model',blueprint}],records:[row]});
  assert.equal(e.vehicles.children[0].children[0].src,blueprint.views.front.src);
  const tabs=e.history.find(n=>n.attributes['aria-label']==='Blueprint views');
  assert.deepEqual(tabs.children.map(n=>n.textContent),['Front']);
  e.history.find(n=>n.className.includes('wm-hotspot')).onclick();
  assert.equal(e.history.find(n=>n.className==='wm-description').textContent,point.description);
  assert.equal(e.history.find(n=>n.textContent==='CC BY').href,blueprint.licenseUrl);
});
test('a walk-in label can supply its missing body style and open the matching views in the same Garage',async()=>{
  const car={...sample,id:'s12',label:'1986 Nissan 200SX',blueprint_lookup:{status:'needs_details',identity:{year:1986,make:'Nissan',model:'200SX',bodyStyle:'unknown'}}};
  const {elements:e,calls}=await render(true,{vehicles:[car]});
  const identify=e.history.find(n=>n.className==='bp-identification');
  const form=identify.find(n=>n.tag==='form'),body=form.find(n=>n.tag==='select');
  assert.equal(identify.find(n=>n.tag==='summary').textContent,'Identify this vehicle');
  body.value='hatchback';
  await form.onsubmit({preventDefault(){}});
  const sent=calls.find(c=>c.init.method==='PATCH');
  assert.equal(sent.path,'/api/garage/vehicles/s12/blueprint-details');
  assert.deepEqual(JSON.parse(sent.init.body),{year:1986,make:'Nissan',model:'200SX',bodyStyle:'hatchback'});
  assert.equal(e.vehicles.children[0].children[0].src,'/assets/s12-hatch-blueprint.png');
  assert.equal(e.history.find(n=>n.attributes['aria-label']==='Blueprint views').children.length,4);
});

test('a stored Sedan on a 1986 200SX asks for the body style and waits for an explicit selection',async()=>{
  const identity={year:1986,make:'Nissan',model:'200SX',bodyStyle:'sedan',chassis:'S12'};
  const car={...sample,...identity,id:'s12',label:'1986 Nissan 200SX',body_style:'sedan',blueprint_lookup:{status:'review',needsBodyStyle:true,identity}};
  const {elements:e,calls}=await render(true,{vehicles:[car]});
  const card=e.history.find(n=>n.className==='bp-identification');
  assert.match(card.children[0].textContent,/rear glass.*separate trunk/);
  assert.equal(card.find(n=>n.tag==='details').open,true);
  const form=card.find(n=>n.tag==='form'),body=form.find(n=>n.tag==='select');
  assert.equal(body.value,'sedan');
  await form.onsubmit({preventDefault(){}});
  assert.equal(calls.some(c=>c.init.method==='PATCH'),false);
  assert.match(form.find(n=>n.attributes.role==='status').textContent,/Choose Coupe/);
  assert.equal(body.focused,true);
  body.value='hatchback';
  await form.onsubmit({preventDefault(){}});
  assert.equal(JSON.parse(calls.find(c=>c.init.method==='PATCH').init.body).bodyStyle,'hatchback');
  assert.equal(e.history.find(n=>n.attributes['aria-label']==='Blueprint views').children.length,4);
});

test('a corrected vehicle detail uses the current drawing even if the Garage list still has an old approval',async()=>{
  const older={key:'bp-old',caption:'Earlier drawing',views:{side:{src:'/previous.png'}}};
  const current={...sample,label:'1986 Nissan 200SX',year:1986,make:'Nissan',model:'200SX',body_style:'hatchback'};
  const {elements:e}=await render(true,{vehicles:[{...current,body_style:'coupe',blueprint:older}],historyVehicle:current});
  assert.equal(e.history.find(n=>n.attributes['aria-label']==='Blueprint views').children.length,4);
  assert.equal(e.history.find(n=>n.src==='/previous.png'),undefined);
  assert.equal(e.vehicles.children[0].children[0].src,'/assets/s12-hatch-blueprint.png');
});

test('only authorized map jobs navigate to that vehicle, record and component',async()=>{
  const point={id:'lower',part:'hose',x:50,y:50,description:'Lower hose',status:'completed'};
  const record={id:'cooling',title:'Cooling',status:'planned',service_date:'2026-11-18',map_points:[point]};
  for(const allowed of [true,false]) {
    const {elements,calls}=await render(true,{vehicles:[sample],records:[record],editableVehicles:allowed?[sample.id]:[]});
    elements.history.find(node=>node.className.includes('wm-hotspot')).onclick();
    const edit=elements.history.find(node=>node.className.includes('wm-edit-job'));
    assert.equal(Boolean(edit),allowed);
    assert.equal(elements.history.find(node=>node.className==='wm-job-status').textContent,'Completed');
    assert.equal(elements.history.find(node=>node.className==='record-status').textContent,'Visit · Planned');
    if(allowed) {
      edit.onclick();
      assert.equal(calls.at(-1).navigation,'/staff?vehicle=sl500&record=cooling&point=lower');
    }
  }
});

test('customer vehicle details keep staff artwork assignment controls out of the Garage',async()=>{
  for(const car of [sample,{...sample,label:'1986 Nissan 200SX',year:1986,make:'Nissan',model:'200SX',body_style:'sedan'}]){
    const {elements,calls}=await render(true,{vehicles:[car]});
    for(const section of [elements.vehicles,elements.history]){
      assert.equal(section.find(n=>n.textContent==='Choose blueprint'),undefined);
      assert.equal(section.find(n=>n.textContent==='Save to this vehicle'),undefined);
    }
    assert.equal(calls.some(c=>c.path?.startsWith('/api/blueprints/library')),false);
  }
});

test('Mercedes vehicle records expose paint controls before opening any model',async()=>{
  const nissan={...sample,id:'s12',label:'1986 Nissan 200SX',make:'Nissan'};
  for(const car of [sample,{...sample,label:'1996 Mercedes-Benz S600'},{...sample,label:'1996 Mercedes-Benz C280'}]){
    const {elements:e,calls}=await render(true,{vehicles:[car,nissan]});
    assert.ok(e.history.find(n=>n.className==='w202-paint-control'),car.label);
    assert.equal(e.history.find(n=>n.className==='w202-issues'),undefined);
    await e.vehicles.children[1].onclick();
    assert.equal(e.history.find(n=>n.className==='w202-paint-control'),undefined);
    assert.equal(calls.some(c=>c.path==='/api/garage/vehicles/s12/exterior'),false);
  }
});

test('selecting a catalog color saves its factory code and restores it on reopening the vehicle',async()=>{
  const paint=MERCEDES_PAINTS.find(p=>p.code==='189');
  const other={...sample,id:'other',label:'1996 Mercedes-Benz S600'};
  const {elements:e,calls}=await render(true,{vehicles:[sample,other]});
  const selector=()=>e.history.find(n=>n.attributes['aria-label']==='Mercedes-Benz exterior paint code');
  const select=selector();
  select.value=paint.code; select.onchange();
  await new Promise(resolve=>setImmediate(resolve));
  const write=calls.find(c=>c.init?.method==='PATCH');
  assert.equal(write.path,'/api/garage/vehicles/sl500/exterior');
  assert.deepEqual(JSON.parse(write.init.body),{paint_code:paint.code,expected_revision:0});
  await e.vehicles.children[1].onclick();
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(selector().value,'');
  await e.vehicles.children[0].onclick();
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(selector().value,paint.code);
  selector().value=''; selector().onchange();
  await new Promise(resolve=>setImmediate(resolve));
  const clear=calls.filter(c=>c.init?.method==='PATCH').at(-1);
  assert.deepEqual(JSON.parse(clear.init.body),{paint:null,expected_revision:1});
});

test('the selected W202 opens Res1n’s exact exterior inside the Garage and other chassis do not',async()=>{
  const c280={...sample,id:'c280',label:'1996 Mercedes-Benz C280'};
  const {elements:e}=await render(true,{vehicles:[c280,sample]});
  const stage=e.history.find(n=>n.className==='w202-stage');
  assert.equal(stage.children[0].children[0].src,'/assets/w202-1997-exterior.jpg');
  await stage.children[0].onclick();
  assert.equal(stage.children[0].tag,'model-viewer');
  assert.equal(stage.children[0].attributes.src,'/api/models/w202-1997.glb');
  stage.children[0].onerror();
  const orbit=stage.children[0];
  assert.equal(orbit.attributes.role,'slider');
  assert.equal(orbit.attributes['aria-valuenow'],'0');
  orbit.onkeydown({key:'ArrowRight',preventDefault(){}});
  assert.equal(orbit.attributes['aria-valuenow'],'15');
  await e.vehicles.children[1].onclick();
  assert.equal(e.history.find(n=>n.className==='w202-stage'),undefined);
});

test('native exterior assets use APG storage and handle unavailable objects',async()=>{
  const base='https://apg.test',url=base+'/api/models/w202-1997.glb';
  const missing=await worker.fetch(new Request(url),{});
  assert.equal(missing.status,404);
  const bytes=new Uint8Array([103,108,84,70]);
  const object={size:bytes.length,httpEtag:'"model"',body:bytes};
  const env={BUCKET:{get:async key=>{assert.equal(key,'vehicle-models/w202-1997.glb');return object},head:async()=>object}};
  const glb=await worker.fetch(new Request(url),env);
  assert.equal(glb.headers.get('content-type'),'model/gltf-binary');
  assert.deepEqual(new Uint8Array(await glb.arrayBuffer()),bytes);
  const head=await worker.fetch(new Request(url,{method:'HEAD'}),env);
  assert.equal(head.body,null);
  const script=await worker.fetch(new Request(base+'/assets/model-viewer-4.1.0.min.js'),{});
  assert.match(script.headers.get('content-type'),/javascript/);
  assert.match(await script.text(),/model-viewer/);
});
