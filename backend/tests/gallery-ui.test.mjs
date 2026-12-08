import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const source = fs.readFileSync(new URL('../src/public.js',import.meta.url),'utf8');
class Node {
  constructor(tag) { this.tag = tag; this.children = []; this.hidden = true; this.textContent = ''; }
  setAttribute(k,v) { this[k]=v; }
  append(...els) { this.children.push(...els); }
  replaceChildren(...els) { this.children = els; }
}
function all(node) { return [node,...node.children.flatMap(all)]; }
async function render(work, response) {
  const ids = work ? ['work-gallery','work-message'] : ['recent-jobs','recent-work'];
  const nodes = Object.fromEntries(ids.map(id => [id,new Node('div')]));
  const document = {querySelectorAll:()=>[],querySelector:()=>null,getElementById:id=>nodes[id] || null,createElement:tag=>new Node(tag)};
  vm.runInNewContext(source,{document,location:{hash:''},fetch:async()=>({ok:true,json:async()=>response})});
  await new Promise(resolve=>setImmediate(resolve));
  return nodes;
}
const keys = Array.from({length:4}, (_,i) => 'b2ae45b1-5a52-4b90-854a-00000000000'+i);
const jobs = keys.map((id,i) => ({id,title:'Repair '+i,vehicle:'Test car '+i,
  complaint:'Shudder at low speed',finding:'Worn mount',work_done:'Replaced the mount',description:'Summary',
  photos:[{id:'30984901-5507-4441-b439-ec654cc6c3f8'}]}));

test('homepage shows only the three latest published repair cards with valid job-context inquiry links',async()=>{
  const nodes=await render(false,{jobs});
  assert.equal(nodes['recent-work'].hidden,false);
  const cards=nodes['recent-jobs'].children;
  assert.equal(cards.length,3);
  for (let i=0;i<cards.length;i++) {
    const elements=all(cards[i]);
    assert.ok(elements.some(el=>el.tag==='img'&&el.alt==='Test car '+i+' repair photo 1'));
    assert.ok(elements.some(el=>el.href==='/work.html#job-'+keys[i]));
    assert.ok(elements.some(el=>el.href==='/?job='+keys[i]+'#contact'));
  }
});

test('full work page renders distinct case details and continues to display older description-only records',async()=>{
  const legacy={id:keys[3],title:'An earlier job',description:'Original service note',photos:[]};
  const nodes=await render(true,{jobs:[...jobs.slice(0,3),legacy]});
  assert.equal(nodes['work-message'].hidden,true);
  const cards=nodes['work-gallery'].children;
  assert.equal(cards.length,4);
  const content=all(cards[0]).map(el=>el.textContent);
  for (const word of ['What the owner noticed','Shudder at low speed','What we found','Worn mount','What we did','Replaced the mount']) assert.ok(content.includes(word));
  assert.ok(all(cards[3]).some(el=>el.textContent==='Original service note'));
});

test('empty and failed galleries make different claims and leave the homepage section hidden',async()=>{
  const empty=await render(true,{jobs:[]}),down=await render(true,{unavailable:true,jobs:[]});
  assert.match(empty['work-message'].textContent,/haven’t posted/);
  assert.match(down['work-message'].textContent,/couldn’t load/);
  assert.equal((await render(false,{jobs:[]}))['recent-work'].hidden,true);
});

test('manual multi-photo gallery supports buttons keyboard swipe and one-photo compatibility',async()=>{
 const photos=keys.slice(0,3).map(id=>({id}));
 const nodes=await render(true,{jobs:[{...jobs[0],photos}]});
 const els=all(nodes['work-gallery']),gallery=els.find(e=>e.className==='repair-slideshow');
 assert.ok(gallery); const frame=gallery.children[0],controls=gallery.children[1];
 const [prev,status,next]=controls.children;
 assert.equal(status.textContent,'Photo 1 of 3'); next.onclick();assert.equal(status.textContent,'Photo 2 of 3');
 prev.onclick();assert.equal(status.textContent,'Photo 1 of 3');prev.onclick();assert.equal(status.textContent,'Photo 3 of 3');
 gallery.onkeydown({key:'Home',preventDefault(){}});assert.equal(status.textContent,'Photo 1 of 3');
 gallery.onkeydown({key:'ArrowRight',preventDefault(){}});assert.equal(status.textContent,'Photo 2 of 3');
 frame.onpointerdown({isPrimary:true,clientX:150,clientY:20});frame.onpointerup({clientX:40,clientY:23});assert.equal(status.textContent,'Photo 3 of 3');
 let prevented=false;frame.onclick({preventDefault(){prevented=true}});assert.equal(prevented,true);
 frame.onpointerdown({isPrimary:true,clientX:150,clientY:20});frame.onpointerup({clientX:140,clientY:130});assert.equal(status.textContent,'Photo 3 of 3');
 assert.equal(status['aria-live'],'polite');assert.equal(gallery.tabIndex,0);assert.doesNotMatch(source,/setInterval|setTimeout/);
});
