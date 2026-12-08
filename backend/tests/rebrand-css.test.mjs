import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import worker from '../../dist/server/index.js';
const css=fs.readFileSync(new URL('../src/ui-polish.css',import.meta.url),'utf8');
test('editorial rebrand is screen-only and retains APG identity',()=>{
 const draft=css.slice(css.indexOf('/* APG / editorial rebrand draft.'));
 assert.match(draft,/@media screen/);
 assert.match(draft,/--apg-paper:#f3f1ea/);
 assert.match(draft,/--apg-surface:#e9e7df/);
 assert.match(draft,/--apg-charcoal:#141713/);
 assert.match(draft,/header \.brand\{color:#ff6a1a\}/);
 assert.doesNotMatch(draft,/display\s*:\s*none|visibility\s*:\s*hidden|pointer-events|content\s*:|url\(/);
});
for(const route of ['/','/work.html','/garage.html','/account','/front-desk','/staff','/accounts','/invoices','/inquiries','/manage','/paperwork','/machine','/artwork','/blueprints','/staff-transfer'])test(`rebrand CSS bundled once on ${route}`,async()=>{
 const html=await(await worker.fetch(new Request('https://example.test'+route),{})).text();
 assert.equal(html.split('/* APG / editorial rebrand draft.').length-1,1);
});
