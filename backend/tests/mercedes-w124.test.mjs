import test from 'node:test';
import assert from 'node:assert/strict';
import { builtinBlueprintFor, legacyBlueprintKey } from '../src/blueprint-builtins.mjs';
import { bundledBlueprintViews } from '../src/blueprint-view-index.mjs';
const early={year:1987,make:'Mercedes-Benz',model:'W124',body_style:'sedan'};
test('new W124 shows four angles and keeps untagged existing pins on their legacy frame',()=>{
 assert.equal(builtinBlueprintFor(early)?.key,'w124');
 assert.equal(legacyBlueprintKey(early),'schematic');
 assert.deepEqual(Object.keys(bundledBlueprintViews.w124).sort(),['front','rear','side','top']);
});
test('W124 art is never inferred at facelift boundaries, on a different body, or from a badge alone',()=>{
 for(const patch of [{year:1985},{year:1989},{year:1995},{body_style:'unknown'},{body_style:'wagon'},{body_style:'coupe'},{model:'300E'},{model:'S124'},{model:'W124 S124'},{model:'C280 W124'},{make:'Toyota'}]){
  assert.notEqual(builtinBlueprintFor({...early,...patch})?.key,'w124',JSON.stringify(patch));
 }
});
