import test from 'node:test';
import assert from 'node:assert/strict';
import {CAR_MODELS,matchingCarModels} from '../src/car-model-catalog.mjs';
import worker from '../../dist/server/index.js';

test('R230 Black Series includes publisher and original licensing without auto-matching ordinary SLs',async()=>{
  const model=CAR_MODELS.find(a=>a.id==='mercedes-r230-sl65-amg-black-series-7b67d6f588');
  assert.ok(model);
  assert.equal(model.license,'MPL 2.0 AND CC BY 4.0');
  assert.match(model.credit,/Ajay Gawde.*Dogan Ulus/);
  assert.match(model.variantNote,/fixed-roof.*2008.*2009.*No exact model year/);
  assert.equal(model.manualOnly,true);
  for(const v of [{make:'Mercedes-Benz',label:'2009 Mercedes-Benz SL65 AMG Black Series R230',year:2009},
    {make:'Mercedes-Benz',label:'2005 Mercedes-Benz SL65 AMG R230',year:2005},
    {make:'Mercedes-Benz',label:'1996 Mercedes-Benz SL500 R129',year:1996}]){
    assert.ok(!matchingCarModels(v).includes(model));
  }
  const note=await worker.fetch(new Request('https://garage.example'+model.creditUrl),{},{});
  assert.equal(note.status,200);
  assert.match(note.headers.get('content-type'),/^text\/plain/);
  const text=await note.text();
  for(const part of [model.sha256,'MPL-2.0 AND CC-BY-4.0','Mozilla Public License','Creative Commons Attribution 4.0',
    'mercedes_sl65amg_2008_black','https://github.com/vevalabs/openx-assets/releases/tag/20261015']){
    assert.ok(text.includes(part));
  }
});
