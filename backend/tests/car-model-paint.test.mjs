import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import {sourcedCarModels} from '../src/car-model-entries.mjs';

const read=name=>fs.readFileSync(new URL('../src/'+name+'.js',import.meta.url),'utf8');
const paintSource=read('car-model-paint');
const asset=sourcedCarModels.find(m=>m.id==='mercedes-benz-s-class-5badf4d30f');
const material={name:'PaletteMaterial002',pbrMetallicRoughness:{baseColorTexture:{
  texture:{name:'original'},setTexture(next){this.texture=next;}
}}};
test('only the audited W140 body swatch changes and clearing restores the donor texture',()=>{
  let image, updates=0;
  const ctx={createImageData:(w,h)=>({data:new Uint8ClampedArray(w*h*4)}),putImageData:d=>{image=d.data;}};
  const sampler={setMinFilter(v){assert.equal(v,9728);},setMagFilter(v){assert.equal(v,9728);}};
  const texture={source:{element:{getContext:()=>ctx},update(){updates++;}},sampler};
  const viewer={model:{materials:[{name:'PaletteMaterial001'},material,{name:'PaletteMaterial003'}]},createCanvasTexture:()=>texture};
  const {resolve,palette,forViewer}=vm.runInNewContext(paintSource+'\n({resolve:auditedCarPaint,palette:auditedPalette,forViewer:carPaintForViewer});',{});
  const spec=resolve(asset);
  assert.ok(spec);
  assert.equal(resolve({...asset,sha256:'changed'}),null);
  assert.equal(resolve({...asset,previewSrc:'/new.glb'}),null);
  assert.equal(resolve({...asset,id:'w202-1997'}),null);
  const original=material.pbrMetallicRoughness.baseColorTexture.texture;
  const set=forViewer(viewer,spec);
  assert.equal(set('#213453'),true);
  assert.equal(material.pbrMetallicRoughness.baseColorTexture.texture,texture);
  const unpainted=palette(spec,null);
  const changed=[];
  for(let y=0;y<4;y++)for(let x=0;x<128;x++){
    const p=(y*128+x)*4;
    if(String(image.slice(p,p+4))!==String(unpainted.slice(p,p+4)))changed.push([x,y]);
  }
  assert.equal(changed.length,16);
  assert.ok(changed.every(([x])=>x>=12&&x<=15));
  assert.deepEqual(Array.from(image.slice(48,52)),[33,52,83,255]);
  assert.equal(set('#ffffff'),true);
  assert.equal(updates,2);
  assert.equal(set(null),false);
  assert.equal(material.pbrMetallicRoughness.baseColorTexture.texture,original);
});

function node(tag){
  return {tag,children:[],style:{},append(...a){this.children.push(...a);},replaceChildren(...a){this.children=a;},
    setAttribute(){},focus(){},addEventListener(k,fn){this['on'+k]=fn;},getContext:()=>({getExtension:()=>null}),
    getCameraOrbit:()=>({}),find(fn){if(fn(this))return this; for(const a of this.children){const hit=a.find(fn);if(hit)return hit;}}};
}
test('Garage reapplies saved paint on preview load and accepts late selections; artwork stays original',async()=>{
  const previews=[];
  const scope={asset,document:{createElement:node},previews};
  const js=read('car-model-viewer').replace("import('/assets/model-viewer-4.1.0.min.js')",'Promise.resolve()');
  const make=vm.runInNewContext('const auditedCarPaint=()=>({});const carPaintForViewer=()=>color=>{previews.push(color);return !!color;};\n'+js+
    '\npaintEnabled=>carModelBrowser([asset],{paintEnabled});',scope);
  const card=make(true);
  card.setCarPaint('#123456');
  await card.find(n=>n.textContent==='Open 3D preview').onclick();
  card.find(n=>n.tag==='model-viewer').onload();
  card.setCarPaint('#654321');
  card.setCarPaint(null);
  const gallery=make(false);
  gallery.setCarPaint('#fedcba');
  await gallery.find(n=>n.textContent==='Open 3D preview').onclick();
  gallery.find(n=>n.tag==='model-viewer').onload();
  assert.deepEqual(previews,['#123456','#654321',null]);
});
