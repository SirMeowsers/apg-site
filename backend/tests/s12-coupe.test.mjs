import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import {builtinBlueprintFor} from '../src/blueprint-builtins.mjs';
import {bundledBlueprintViews,bundledBlueprintLibrary,archivedBlueprintReferences} from '../src/blueprint-view-index.mjs';
import worker from '../../dist/server/index.js';

const coupe={year:1986,make:'Nissan',model:'200SX',label:'1986 Nissan 200SX',body_style:'coupe'};
const archiveKey='s12-coupe';
function clientFrames(){
  const catalog=readFileSync(new URL('../src/blueprint-builtins.mjs',import.meta.url),'utf8').replace(/^export (?=function )/gm,'');
  const client=readFileSync(new URL('../src/vehicle-blueprints.js',import.meta.url),'utf8');
  const scope=vm.createContext({bundledBlueprintViews,archivedBlueprintReferences});
  vm.runInContext(catalog+'\n'+client,scope);
  return scope;
}
test('the archived S12 sheet is excluded from matching, the public gallery and the desktop library',async()=>{
  for(const body_style of ['coupe','sedan','unknown','wagon'])assert.equal(builtinBlueprintFor({...coupe,body_style}),null);
  assert.equal(builtinBlueprintFor({...coupe,label:'1986 Nissan 200SX hatchback'}),null);
  assert.equal(builtinBlueprintFor({...coupe,body_style:'hatchback'}).key,'s12-hatch');
  assert.equal(bundledBlueprintLibrary.some(item=>item.key===archiveKey),false);
  const gallery=await worker.fetch(new Request('https://apg.test/artwork'),{});
  assert.equal(gallery.status,200);
  assert.doesNotMatch(await gallery.text(),/s12-coupe|\/blueprints\/7259\//);
});

test('saved S12 coupe-key marks reopen the original licensed frames, while a new map offers only the current drawing',async()=>{
  const scope=clientFrames();
  const stale={...coupe,blueprint:{key:archiveKey,caption:'Outdated caption',views:bundledBlueprintViews[archiveKey]}};
  assert.equal(scope.blueprintFor(stale),null);
  assert.deepEqual(Array.from(scope.blueprintLocations(coupe,[]).choices,loc=>loc.id),['schematic/side']);
  const views=bundledBlueprintViews[archiveKey];
  const points=['side','front','rear','top'].map((view,i)=>({id:String(i),view,drawing:archiveKey,x:i===0?0:100,y:i===3?100:0}));
  const prior=structuredClone(points);
  const locations=scope.blueprintLocations(coupe,points);
  assert.equal(locations.choices.length,5);
  for(const pin of points){
    const frame=locations.choices.find(loc=>scope.pointOnBlueprint(pin,loc,locations.legacy));
    assert.equal(frame.id,archiveKey+'/'+pin.view);
    assert.equal(frame.historic,true);
    assert.equal(frame.unavailable,false);
    assert.equal(frame.caption,'Archived S12 hatchback drawing');
    assert.match(frame.reference.sourceUrl,/\/blueprints\/7259\//);
    assert.equal(frame.reference.license,'CC BY 4.0');
    const {src,width,height,mirror,sha256}=views[pin.view];
    assert.deepEqual([frame.src,frame.width,frame.height,frame.mirror],[src,width,height,!!mirror]);
    const asset=await worker.fetch(new Request('https://apg.test'+src),{});
    assert.equal(asset.status,200);
    const bytes=Buffer.from(await asset.arrayBuffer());
    assert.equal(createHash('sha256').update(bytes).digest('hex'),sha256);
  }
  assert.deepEqual(points,prior);
});

test('an explicit schematic or approved drawing preserves a pin on an earlier bundled hatchback view',()=>{
  const scope=clientFrames(),point={drawing:'s12-hatch',view:'top',x:12,y:95};
  const hatch={...coupe,body_style:'hatchback'};
  const approved={key:'bp-11111111-2222-4333-8444-555555555555',caption:'Selected drawing',views:{side:{src:'/approved.png'}}};
  assert.equal(scope.blueprintFor({...hatch,blueprint_key:'unavailable'}),null);
  assert.equal(scope.blueprintFor({...hatch,blueprint_key:'unavailable',blueprint:approved}),null);
  for(const selected of [{blueprint_key:'schematic',blueprint:approved},{blueprint_key:approved.key,blueprint:approved}]){
    const car={...hatch,...selected};
    assert.equal(scope.blueprintFor(car)?.key ?? 'schematic',selected.blueprint_key);
    const {choices,legacy}=scope.blueprintLocations(car,[point]);
    assert.equal(choices[0].drawing,selected.blueprint_key);
    const previous=choices.find(view=>scope.pointOnBlueprint(point,view,legacy));
    assert.equal(previous.historic,true);
    assert.equal(previous.src,'/assets/s12-hatch-top.png');
  }
});
