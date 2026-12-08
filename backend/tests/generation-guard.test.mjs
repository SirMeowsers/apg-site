import test from 'node:test';import assert from 'node:assert/strict';import {blueprintGenerationConflict,builtinBlueprintFor,legacyBlueprintKey} from '../src/blueprint-builtins.mjs';
test('generation review blocks conflicting drawings but does not rewrite legacy frame identity',()=>{
 const car={year:2008,make:'Mercedes-Benz',model:'C280 W202',body_style:'sedan'};
 assert.equal(blueprintGenerationConflict(car),true);assert.equal(builtinBlueprintFor(car),null);assert.equal(legacyBlueprintKey(car),'schematic');
 assert.equal(blueprintGenerationConflict({year:1986,make:'Nissan',model:'200SX S12',body_style:'coupe'}),false);
 assert.equal(blueprintGenerationConflict({year:1983,make:'Nissan',model:'Silvia S12',body_style:'coupe'}),false);
 assert.equal(builtinBlueprintFor({year:1983,make:'Nissan',model:'Silvia S12',body_style:'coupe'}),null);
 assert.equal(blueprintGenerationConflict({year:1989,make:'Nissan',model:'200SX S12',body_style:'coupe'}),true);
 assert.equal(blueprintGenerationConflict({year:1996,make:'Mercedes-Benz',model:'SL500',label:'2008 Mercedes W202'}),false);
});
