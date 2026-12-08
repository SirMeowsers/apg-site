import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import worker from '../../dist/server/index.js';
const css=fs.readFileSync(new URL('../src/ui-polish.css',import.meta.url),'utf8');
for(const [route,kind] of [['/','public'],['/work.html','public'],['/garage.html','garage'],['/staff','admin'],['/accounts','admin'],['/manage','admin'],['/artwork','admin']])test(`shared UI finish is in the actual ${route} Worker response`,async()=>{const res=await worker.fetch(new Request('https://example.test'+route),{}),html=await res.text();assert.equal(res.status,200);assert.ok(html.includes(`<body class="apg-${kind}">`));assert.ok(html.includes(css));assert.equal((html.match(/data-apg-ui-polish/g)||[]).length,1);assert.match(res.headers.get('content-security-policy'),/connect-src 'self'/);});
test('stable mobile viewport, safe areas, narrow screens and reduced motion are covered',()=>{assert.match(css,/min-height:100vh;min-height:100svh/);assert.match(css,/env\(safe-area-inset-bottom\)/);assert.match(css,/@media\(max-width:380px\)/);assert.match(css,/@media\(prefers-reduced-motion:reduce\)/);assert.doesNotMatch(css,/100vw|[;{]height:100vh;|overflow-x:hidden/);assert.match(css,/font-size:16px/);});
test('nested geometry and elevation use shared tokens without changing brand colors',()=>{assert.match(css,/--ui-accent:#ff6a1a/);assert.match(css,/--ui-radius:10px/);assert.match(css,/calc\(var\(--ui-radius\) - 22px\)/);assert.match(css,/--ui-border:rgb\(236 230 220 \/ .14\)/);assert.match(css,/\.draft-output\{background:var\(--ui-raised\)/);});
test('decorative UI icons have one weight and do not touch dial artwork',async()=>{assert.match(css,/border-top:1.5px solid;border-right:1.5px solid/);const home=await(await worker.fetch(new Request('https://example.test/'),{})).text();assert.match(home,/ui-icon-ne" aria-hidden="true"/);assert.match(home,/aria-label="APG original interlocking logo"/);assert.match(home,/stroke-width="15"/);assert.match(home,/class="inquiry-options"/);assert.match(home,/name="type" value="A problem with my car" checked/);});

test('restraint pass removes repeated brand strips and ornamental labels without removing content',async()=>{const home=await(await worker.fetch(new Request('https://example.test/'),{})).text(),work=await(await worker.fetch(new Request('https://example.test/work.html'),{})).text(),garage=await(await worker.fetch(new Request('https://example.test/garage.html'),{})).text();for(const html of [home,work])assert.doesNotMatch(html,/<div class="(?:review|band)">/);assert.doesNotMatch(work,/>FROM THE ARTUROS</);assert.doesNotMatch(garage,/>Your private collection</);for(const label of ['Maintenance, rebuilds, and fabrication','Kill switches','Small fabrication jobs','Electrical workarounds','ECU tuning &amp; remapping','Key remapping'])assert.ok(home.includes(label),label);assert.ok(home.includes('Send your inquiry directly to APG.'));assert.ok(home.includes('Georgia'));assert.ok(home.includes('class="busy-meter"'));});
test('hierarchy is quieter without losing meaningful controls or vehicle cards',()=>{assert.match(css,/\.hero\{background-image:none\}/);assert.match(css,/letter-spacing:-\.018em/);assert.match(css,/\.services li:before\{content:none\}/);assert.match(css,/\.toolbar h2\{text-transform:none;letter-spacing:0/);assert.match(css,/\.vehicle-card\{background:var\(--ui-surface\)\}/);assert.match(css,/\.history-empty\{background:transparent;border:0;border-radius:0\}/);assert.match(css,/\.form-panel input/);});

test('Garage entry actions retain their routes with a wrapping accessible action group',async()=>{
 const html=await(await worker.fetch(new Request('https://example.test/garage.html'),{})).text();
 assert.match(html,/<div class="garage-entry-actions">/);
 for(const href of ['/account?next=%2Fgarage.html','/account?mode=register','/account?mode=claim'])assert.ok(html.includes('href="'+href+'"'));
 assert.match(css,/\.garage-entry-actions\{display:flex;flex-wrap:wrap;align-items:center;gap:12px\}/);
 assert.match(css,/min-height:48px/);assert.match(css,/flex-direction:column/);
});
test('reference sweep keeps readable task labels and intrinsic stable typography',()=>{
 assert.match(css,/scrollbar-gutter:stable/);assert.match(css,/text-wrap:balance/);
 assert.match(css,/\.apg-public \.field,\.apg-public \.status,\.apg-public \.navlinks \.pill\{font-size:14px\}/);
 assert.match(css,/\.apg-public #work-message\{min-height:4.5rem\}/);
});
test('financial figures use tabular numbers without changing calculation logic',()=>{assert.match(css,/\.apg-admin \.live-totals,\.apg-admin #printout,\.apg-admin input\[type=number\],\.apg-garage \.position\{font-variant-numeric:tabular-nums\}/);});


test('each service on the home page opens its own explanation',async()=>{
  const html=await (await worker.fetch(new Request('https://example.test/'),{})).text();
  const list=html.match(/<ul class="services"[^>]*>([\s\S]*?)<\/ul>/)[1];
  const rows=[...list.matchAll(/<li>\s*<details name="apg-services">\s*<summary>([^<]+)<\/summary>\s*<p>([^<]+)<\/p>\s*<\/details>\s*<\/li>/g)];
  assert.deepEqual(rows.map(row=>row[1]),['Maintenance, rebuilds, and fabrication','Kill switches','Small fabrication jobs','Electrical workarounds','ECU tuning &amp; remapping','Key remapping','Paintwork']);
  assert.equal(new Set(rows.map(row=>row[2])).size,rows.length);
});
