import test from 'node:test';
import assert from 'node:assert/strict';
import {CAR_MODELS, matchingCarModels} from '../src/car-model-catalog.mjs';

test('badge-only and structured 1996 C280 records find W202 sedan family references',()=>{
  for (const v of [{label:'1996 Mercedes-Benz C280'}, {label:'1996 C280'}, {make:'MBZ',model:'C 280',year:1996}]) {
    const matches = matchingCarModels(v);
    assert.ok(matches.some(a=>a.chassis==='W202' && a.label.includes('1997')));
    assert.ok(matches.some(a=>a.chassis==='W202' && a.model.includes('180')));
    assert.ok(matches.every(a=>a.chassis==='W202'));
  }
});

test('wrong year, body, make and conflicting chassis suppress W202 matches',()=>{
  for (const v of [
    {make:'Mercedes',model:'C180 W203',year:2004},
    {make:'Mercedes',model:'C180 W202',year:2009},
    {make:'Mercedes',model:'C280',year:1996,body_style:'wagon'},
    {label:'1996 Mercedes-Benz C280 coupe'},
    {make:'BMW',model:'W202',label:'1996 Mercedes-Benz C280'}
  ]) assert.ok(matchingCarModels(v).every(a=>a.chassis!=='W202'));
});

test('Chevy alias and label-only models work while explicit incompatible years are excluded',()=>{
  for (const vehicle of [{label:'1969 Chevy Camaro'}, {make:'Chevy',model:'Camaro',year:1969}]) {
    const matches=matchingCarModels(vehicle);
    assert.ok(matches.some(a=>a.year===1969));
    assert.ok(matches.every(a=>!a.year || a.year===1969));
  }
});

test('manual-only catalog entries can be browsed but never automatically assigned',()=>{
  const source = CAR_MODELS.find(a=>a.manualOnly);
  assert.ok(source);
  assert.ok(!matchingCarModels({make:source.make,model:source.model,label:source.label}).includes(source));
});

test('W123 restores the original download with only the verified studio-free browser preview', async()=>{
  const {carModelFiles} = await import('../src/car-model-catalog.mjs');
  const {carModelStorage} = await import('../src/car-model-storage.mjs');
  const id='mercedes-benz-300-d-fc26f5b6d0';
  const model=CAR_MODELS.find(asset=>asset.id===id);
  assert.ok(model);
  assert.equal(model.manualOnly,true);
  assert.equal(model.credit,'lazercar');
  assert.equal(model.license,'CC BY 4.0');
  assert.match(model.modifications,/studio background.*floor logo/);
  assert.equal(model.sha256,'fc26f5b6d0cb511020185700f7c8b83e0ac8e9c0b547db83eb7ad3eceb70701b');
  assert.equal(model.size,10970392);
  const preview=carModelFiles.get(model.previewSrc);
  assert.equal(preview.id,'mercedes-w123-300d-studio-free-preview-be99b09df6');
  assert.equal(preview.sha256,'be99b09df6145eb3b613a6dc2397147f887a1247d953d213835673f497395717');
  assert.equal(preview.size,13350124);
  assert.equal(CAR_MODELS.some(asset=>asset.id===preview.id),false);
  for (const record of [model,preview]){
    const sample=new Request('https://apg.test'+record.src,{method:'HEAD'});
    const env={BUCKET:{head(key){
      assert.equal(key,'vehicle-models/sha256/'+record.sha256+'.glb');
      return {size:record.size,httpEtag:'"fixture"'};
    }}};
    const head=await carModelStorage(sample,env,carModelFiles.get(record.src));
    assert.equal(head.status,200);
    assert.equal(head.headers.get('x-model-sha256'),record.sha256);
    assert.equal(head.headers.get('content-length'),String(record.size));
  }
  const legacy='/api/models/'+id+'-preview.glb';
  assert.equal(carModelFiles.has(legacy),false);
  const unavailable={BUCKET:{head(){throw Error('Unlisted model must not look up storage')},get(){throw Error('Unlisted model must not look up storage')}}};
  for (const method of ['GET','HEAD']){
    assert.equal((await carModelStorage(new Request('https://apg.test'+legacy,{method}),unavailable,carModelFiles.get(legacy))).status,404);
  }
  for (const [label,year,body_style] of [
    ['1983 Mercedes-Benz 300D W123',1983,'sedan'],['1983 Mercedes-Benz 300D S123',1983,'wagon'],
    ['1983 Mercedes-Benz 300CD C123',1983,'coupe'],['1987 Mercedes-Benz 300D W124',1987,'sedan']
  ]){
    assert.ok(!matchingCarModels({make:'Mercedes-Benz',label,year,body_style}).includes(model));
  }
});
