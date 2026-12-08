import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import fs from 'node:fs';

const source=fs.readFileSync(new URL('../src/car-model-viewer.js',import.meta.url),'utf8');
const models=Array.from({length:120},(_,i)=>({
  id:'example-'+i,label:'Example '+i,src:'/assets/example-'+i+'.glb',
  originalTitle:'Source item '+i,modifications:'Rescaled.',archive:'Example archive',archiveUrl:'https://example.test/archive',
  credit:'Example author',sourceUrl:'https://example.test/model/'+i,
  license:'CC BY 4.0',licenseUrl:'https://creativecommons.org/licenses/by/4.0/'
}));
models[112].previewSrc='/assets/example-112-compatible.glb';
function node(tag){
  return {
    tag,children:[],attributes:{},style:{},textContent:'',value:'',
    append(...nodes){this.children.push(...nodes);},
    replaceChildren(...nodes){this.children=nodes;},
    setAttribute(k,v){this.attributes[k]=v;},
    addEventListener(k,fn){this['on'+k]=fn;},focus(){},
    getContext:tag==='canvas'?()=>({getExtension:()=>null}):undefined,
    getCameraOrbit:tag==='model-viewer'?()=>({}):undefined,
    find(fn){if(fn(this))return this; for(const child of this.children){const hit=child.find(fn);if(hit)return hit;}}
  };
}
function render(){
  const scope={AbortController,fetch:async()=>({ok:false}),document:{createElement:node},models};
  return vm.runInNewContext(source.replace("import('/assets/model-viewer-4.1.0.min.js')","Promise.resolve()")+
    '\ncarModelBrowser(models,{searchable:true});',scope);
}
test('models beyond the initial page can be searched, opened and downloaded with attribution',async()=>{
  const browser=render(),search=browser.find(n=>n.tag==='input'),select=browser.find(n=>n.tag==='select');
  assert.equal(select.children.length,50);
  const more=browser.find(n=>n.textContent==='Show more models');
  more.onclick();
  assert.equal(select.children.length,100);
  search.value='example 112';search.oninput();
  assert.equal(select.children.length,1);
  assert.equal(select.value,models[112].id);
  assert.equal(browser.find(n=>n.tag==='model-viewer'),undefined);
  assert.equal(browser.find(n=>n.textContent==='Download GLB').href,models[112].src);
  assert.equal(browser.find(n=>n.textContent==='Example author').href,models[112].sourceUrl);
  const launch=browser.find(n=>n.textContent==='Open 3D preview');
  assert.equal(browser.find(n=>n.textContent==='Example archive').href,models[112].archiveUrl);
  assert.ok(browser.find(n=>n.textContent==='Source title · Source item 112'));
  assert.ok(browser.find(n=>n.textContent==='Rescaled.'));
  await launch.onclick();
  const viewer=browser.find(n=>n.tag==='model-viewer');
  assert.equal(viewer.attributes.src,models[112].previewSrc);
  assert.match(viewer.attributes.alt,/112/);
  await viewer.onerror();
  assert.ok(browser.find(n=>n.textContent==='Open 3D preview'));
  assert.ok(browser.find(n=>n.textContent==='Download GLB'));
  search.value='missing';search.oninput();
  assert.ok(browser.find(n=>n.textContent==='No models match this search.'));
  assert.equal(browser.find(n=>n.tag==='article'),undefined);
});

test('disposing a card before the renderer loads prevents a stale preview',async()=>{
  const browser=render();
  const launch=browser.find(n=>n.textContent==='Open 3D preview');
  const pending=launch.onclick();
  browser.disposeModels();
  await pending;
  assert.equal(browser.find(n=>n.tag==='model-viewer'),undefined);
});

test('a browser without WebGL opens a rotatable canvas from a synthetic GLB without loading the native renderer',async()=>{
  const software=fs.readFileSync(new URL('../src/car-model-software.js',import.meta.url),'utf8');
  const modelFile=fs.readFileSync(new URL('../fixtures/assets/synthetic-grid.glb',import.meta.url));
  const requests=[],lines=[];
  const ctx={clearRect(){},beginPath(){},closePath(){},fill(){},moveTo(){},lineTo(x,y){lines.push([x,y]);}};
  let nextFrame;
  const scope={
    models,TextDecoder,AbortController,requestAnimationFrame:fn=>{nextFrame=fn;return 1;},
    document:{createElement:tag=>{
      const el=node(tag);
      if(tag==='canvas')el.getContext=kind=>kind==='2d'?ctx:null;
      return el;
    }},
    fetch:async(url)=>{requests.push(url);return {ok:true,arrayBuffer:async()=>modelFile.buffer.slice(modelFile.byteOffset,modelFile.byteOffset+modelFile.byteLength)};}
  };
  const browser=vm.runInNewContext(software+'\n'+source+'\ncarModelBrowser(models);',scope);
  assert.equal(requests.length,0);
  await browser.find(n=>n.textContent==='Open 3D preview').onclick();
  assert.deepEqual(requests,[models[0].src]);
  const canvas=browser.find(n=>n.tag==='canvas');
  assert.ok(canvas);
  assert.ok(lines.length>100);
  const initial=lines.slice(0,16);
  lines.length=0;
  canvas.onkeydown({key:'ArrowRight',preventDefault(){}});
  nextFrame();
  assert.notDeepEqual(lines.slice(0,16),initial);
  assert.ok(browser.find(n=>n.textContent==='Download GLB'));
});
