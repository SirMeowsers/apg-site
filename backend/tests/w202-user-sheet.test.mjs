import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';import crypto from 'node:crypto';
import {builtinBlueprintFor,legacyBlueprintKey} from '../src/blueprint-builtins.mjs';import {bundledBlueprintViews} from '../src/blueprint-view-index.mjs';
const car={year:1996,make:'Mercedes-Benz',model:'C280',body_style:'sedan'};
test('W202 dimension sheet matches a 1996 C280, explicit chassis and legacy labels',()=>{
  for(const vehicle of [car,{label:'1996 Mercedes-Benz C280'},{label:'W202'},{...car,body_style:'unknown'}])
    assert.equal(builtinBlueprintFor(vehicle)?.key,'w202-c280-dimensions');
  for(const vehicle of [{...car,body_style:'wagon'},{...car,year:2008,model:'C280 W202'}])
    assert.notEqual(builtinBlueprintFor(vehicle)?.key,'w202-c280-dimensions');
});
test('legacy W202 side frame stays byte-for-byte fixed while new views have independent identity',()=>{assert.equal(legacyBlueprintKey(car),'w202');assert.equal(bundledBlueprintViews.w202.side.mirror,true);assert.equal(bundledBlueprintViews.w202.side.width,760);assert.equal(bundledBlueprintViews.w202.side.height,247);const bytes=fs.readFileSync(new URL('../assets/w202-blueprint.png',import.meta.url));assert.equal(crypto.createHash('sha256').update(bytes).digest('hex'),'0178eb8b84e7d27f99a37d36be126cda806c894d4935bcca3a984fc96a37d2a2');assert.deepEqual(Object.keys(bundledBlueprintViews['w202-user-four-view']).sort(),['front','rear','side','top']);assert.equal(bundledBlueprintViews['w202-user-four-view'].side.mirror,false);});
