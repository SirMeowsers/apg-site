import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import worker from '../../dist/server/index.js';

const script = fs.readFileSync(new URL('../src/public.js', import.meta.url), 'utf8');

async function render(status, ok=true) {
  const attributes = {display:'none'}, svgAttrs = {}, labels = ['Status unavailable','ASK ABOUT THE NEXT OPENING'].map(textContent => ({textContent}));
  const needle = {
    setAttribute(key,value) { attributes[key] = value; },
    removeAttribute(key) { delete attributes[key]; },
  };
  const svg = {querySelector:s=>({'[data-workload-needle]':needle,'[data-workload-reading]':labels[0],'[data-workload-note]':labels[1]})[s],setAttribute(k,v){svgAttrs[k]=v;}};
  const time = {hidden:true};
  const visit = {hidden:true,children:[],append(...els){this.children.push(...els);}};
  const document = {
    querySelectorAll:()=>[],
    querySelector:() => svg,
    createElement:(tag) => ({tag}),
    getElementById:(id) => ({'shop-updated':time,'visit-details':visit})[id] || null,
  };
  vm.runInNewContext(script,{document,fetch:async() => ({ok,json:async() => status})});
  await new Promise(resolve => setImmediate(resolve));
  return {attributes,labels,time,visit,svgAttrs};
}

test('busy meter keeps its left-green to right-red gradient and endpoint labels',async() => {
  const html = await (await worker.fetch(new Request('https://example.test/'),{})).text();
  assert.match(html,/<linearGradient id="busy-scale" gradientUnits="userSpaceOnUse" x1="40" y1="170" x2="280" y2="170">/);
  assert.match(html,/<stop offset="0%" stop-color="#57b975"\/>.*<stop offset="45%" stop-color="#e5ca62"\/>.*<stop offset="70%" stop-color="#ef9848"\/>.*<stop offset="100%" stop-color="#e85b50"\/>/);
  assert.match(html,/stroke="url\(#busy-scale\)" stroke-width="15"/);
  assert.match(html,/Ready for work/);
  assert.match(html,/Booked up/);
  assert.match(html,/<path data-workload-needle display="none"/);
});

test('levels zero through six map left to right',async() => {
  for(let value=0; value<=6; value++) {
    const {attributes,labels} = await render({value,updatedAt:'2026-11-16T05:38:00Z'});
    const p = attributes.d.match(/M160 170 L([^ ]+) ([^ ]+)/);
    assert.ok(p);
    assert.ok(Math.abs(Number(p[1]) - (160 + 74 * Math.cos(Math.PI * (1 - value / 6)))) < 1e-9);
    assert.ok(Math.abs(Number(p[2]) - (170 - 74 * Math.sin(Math.PI * (1 - value / 6)))) < 1e-9);
    assert.equal(labels[0].textContent, value===0 ? 'Ready for work' : value===6 ? 'Booked up' : 'Workload '+value+' / 6');
    assert.equal(attributes.display,undefined);
    assert.equal(labels[1].textContent,'CURRENT SHOP UPDATE');
  }
});

test('expired workload positions the needle on the last reading, labels it stale in shop time and retains visit details',async() => {
  const {attributes,labels,time,visit,svgAttrs} = await render({
    value:null,lastReportedValue:4,updatedAt:'2026-11-16T05:38:00Z',hours:'Saturday 10 a.m. to 2 p.m.',walkIns:'appointment',
  });
  assert.equal(attributes.display,undefined);
  assert.match(attributes.d,/^M160 170 L197/);
  assert.equal(labels[0].textContent,'Last reported: 4 / 6');
  assert.equal(labels[1].textContent,'MAY HAVE CHANGED');
  assert.match(svgAttrs['aria-label'],/Last reported shop workload: 4 out of 6/);
  assert.match(time.textContent,/Nov 15, 2026.*9:38.*P[SM]T/);
  assert.equal(time.dateTime,'2026-11-16T05:38:00.000Z');
  assert.deepEqual(visit.children.map(x => x.textContent),['Shop hours','Saturday 10 a.m. to 2 p.m.','Visits','By appointment']);
});

test('unknown availability, hours, and walk-in policy do not produce a reading or business claim',async() => {
  const {attributes,labels,time,visit} = await render({value:null,updatedAt:null,walkIns:'unknown',hours:''});
  assert.deepEqual(attributes,{display:'none'});
  assert.match(labels[1].textContent,/ASK ABOUT THE NEXT OPENING/);
  assert.ok(time.hidden);
  assert.ok(visit.hidden);
});

test('failed lookup and invalid timestamps never expose a needle or date',async()=>{
  for(const [status,ok] of [[{value:4,lastReportedValue:4,updatedAt:'broken'},true],[{value:4,updatedAt:'2026-11-16T05:38:00Z'},false],[null,true]]){
    const {attributes,time} = await render(status,ok);
    assert.equal(attributes.display,'none');
    assert.equal(time.hidden,true);
  }
});
