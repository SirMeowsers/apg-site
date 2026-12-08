import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';

const html=readFileSync(new URL('../src/blueprints.html',import.meta.url),'utf8');
const script=new vm.Script(html.split('<script>')[1].split('</script>')[0]);
const wait=()=>new Promise(resolve=>setImmediate(resolve));

class Element {
  constructor(tag,attrs=''){
    this.tag=tag;this.attrs={};this.children=[];this.listeners={};this.dataset={};this.textContent='';this.value='';
    this.hidden=/\bhidden\b/.test(attrs);this.disabled=/\bdisabled\b/.test(attrs);this.checked=false;
  }
  get childElementCount(){return this.children.length;}
  append(...nodes){this.children.push(...nodes);}
  replaceChildren(...nodes){this.children=nodes;}
  setAttribute(k,v){this.attrs[k]=v;}
  addEventListener(k,fn){this.listeners[k]=fn;}
  focus(){} scrollIntoView(){} reset(){} setPointerCapture(){}
  getBoundingClientRect(){return {left:40,top:10,width:400,height:200};}
  getContext(){
    return {fillRect(){},drawImage(){},strokeRect(){},beginPath(){},arc(){},fill(){},stroke(){},save(){},translate(){},scale(){},rotate(){},restore(){}};
  }
  toBlob(resolve,type){resolve(new Blob([this.width+'x'+this.height],{type}));}
}
const original={index:0,title:'S12 drawing sheet',provider:'Example archive',license:'CC BY 4.0',licenseUrl:'https://creativecommons.org/licenses/by/4.0/',
  sourceUrl:'https://example.test/drawings/s12',credit:'Drawings publisher',importable:true,previewUrl:'/api/blueprints/requests/example/candidates/0/image?revision=4'};
const reference={index:1,title:'<img src=x>',provider:'Example catalog',license:'Reference only',sourceUrl:'https://example.test/reference',importable:false,previewUrl:''};
const vehicle={id:'example',year:1986,make:'Nissan',model:'200SX',bodyStyle:'hatchback',chassis:'S12',revision:4,status:'review',candidates:[original,reference],blueprint:null};

function launch(config={}) {
  const nodes={},calls=[];
  for(const m of html.split('<script>')[0].matchAll(/<([a-z0-9]+)\b([^>]*?\bid="([\w-]+)"[^>]*)>/gi))nodes[m[3]]=new Element(m[1],m[2]);
  const document={hidden:false,getElementById:id=>nodes[id],createElement:tag=>new Element(tag),
    querySelectorAll:()=>Object.values(nodes).filter(n=>['input','button'].includes(n.tag)),addEventListener(){}};
  let requests=config.requests||[{...vehicle}];
  const bitmap={width:800,height:400,close(){}};
  async function fetch(path,opts={}){
    calls.push({path,opts});
    if(path.includes('/requests?')){
      if(config.denied)return Response.json({error:'Staff access required.'},{status:config.denied});
      const id=new URL(path,'https://apg.test').searchParams.get('request');
      if(id===null)return Response.json({requests,nextOffset:null});
      const found=requests.find(row=>row.id===id);
      return found?Response.json({requests:[found],nextOffset:null}):Response.json({error:'This blueprint request is no longer available.'},{status:404});
    }
    if(path.includes('/image?'))return new Response(new Blob(['fixture'],{type:'image/png'}),{headers:{'content-type':'image/png'}});
    if(path.endsWith('/approve')){
      const data=opts.body,metadata=JSON.parse(data.get('metadata'));
      const views={...requests[0].blueprint?.views};
      for(const key of ['side','front','rear','top'])if(data.has(key))views[key]={src:'/assets/fixture-'+key+'.png'};
      requests=[{...requests[0],status:'approved',revision:5,blueprint:{...metadata,views}}];return Response.json({ok:true});
    }
    if(path.endsWith('/search'))return Response.json({request:requests[0]});
    throw Error('Unexpected request');
  }
  script.runInNewContext({document,window:{confirm:()=>true,addEventListener(){}},location:new URL(config.url || 'https://apg.test/blueprints'),
    fetch,Blob,FormData,URL,createImageBitmap:async()=>bitmap,clearTimeout(){},setTimeout(){return 1;},matchMedia:()=>({matches:false})});
  function all(node){return [node,...node.children.flatMap(all)];}
  return {nodes,calls,all};
}
const pointer=(x,y,id=1)=>({clientX:x,clientY:y,pointerId:id,isPrimary:true,button:0,preventDefault(){}});
test('blueprint approval is private and denied roles never receive a sheet or import form',async()=>{
  for(const status of [401,403]){
    const {nodes,calls}=launch({denied:status});await wait();assert.equal(nodes.desk.hidden,true);
    assert.equal(nodes['sign-in'].hidden,status!==401);assert.equal(nodes.editor.hidden,true);assert.equal(calls.length,1);
  }
});
test('candidate raster crops round-trip as independent named angles with source attribution and revision',async()=>{
  const {nodes:n,calls,all}=launch();await wait();
  assert.equal(n.desk.hidden,false);assert.equal(n['vehicle-title'].textContent,'1986 Nissan 200SX');
  const sourceButtons=all(n.candidates).filter(x=>x.textContent==='Open sheet');assert.equal(sourceButtons.length,1);
  assert.ok(all(n.candidates).some(x=>x.textContent==='<img src=x>'));
  await sourceButtons[0].onclick();assert.equal(n.editor.hidden,false);assert.equal(n.credit.readOnly,true);assert.equal(n.approve.disabled,true);
  n.sheet.onpointerdown(pointer(60,30));n.sheet.onpointermove(pointer(160,80));n.sheet.onpointerup(pointer(160,80));
  assert.equal(n.left.value,40);assert.equal(n.top.value,40);assert.equal(n.width.value,200);assert.equal(n.height.value,100);
  await n.capture.onclick();assert.equal(n.approve.disabled,false);
  n.slots.children.find(x=>x.attrs['aria-label']==='Top view').onclick();
  n.sheet.onpointerdown(pointer(100,40));n.sheet.onpointerup(pointer(100,40));
  n.sheet.onpointerdown(pointer(190,120));n.sheet.onpointerup(pointer(190,120));
  n.rotate.onclick();n.flip.onclick();assert.equal(n.flip.attrs['aria-pressed'],'true');await n.capture.onclick();
  n.rights.checked=true;await n.editor.onsubmit({preventDefault(){}});
  const approval=calls.find(c=>c.path.endsWith('/approve'));
  assert.ok(approval);assert.equal(approval.opts.method,'POST');
  const {body}=approval.opts;assert.deepEqual([...body.keys()],['metadata','side','top']);
  assert.equal(await body.get('side').text(),'200x100');assert.equal(await body.get('top').text(),'160x180');
  assert.deepEqual(JSON.parse(body.get('metadata')),{candidateIndex:0,revision:4,title:original.title,sourceUrl:original.sourceUrl,credit:original.credit,license:original.license,licenseUrl:original.licenseUrl,rightsConfirmed:true});
  assert.equal(n.published.children.length,2);assert.match(n['edit-message'].textContent,/published/);
});
test('original shop sheets support keyboard-equivalent pixel bounds and never submit a partial or unchecked crop',async()=>{
  const {nodes:n,calls}=launch();await wait();
  const file=new Blob(['saved drawing'],{type:'image/png'});
  await n['local-file'].onchange({target:{files:[file]}});
  assert.equal(n.editor.hidden,false);assert.equal(n.provenance.open,true);
  n.left.value='1';n.top.value='10';n.width.value='1000';n.height.value='50';n.width.oninput();assert.equal(n.capture.disabled,true);
  n.width.value='120';n.width.oninput();assert.equal(n.capture.disabled,false);await n.capture.onclick();
  n.credit.value='APG';n.license.value='APG-owned drawing';n.rights.checked=false;await n.editor.onsubmit({preventDefault(){}});
  assert.equal(calls.some(x=>x.path.endsWith('/approve')),false);
  n.rights.checked=true;n.rotate.onclick();await n.editor.onsubmit({preventDefault(){}});
  assert.equal(calls.some(x=>x.path.endsWith('/approve')),false);await n.capture.onclick();await n.editor.onsubmit({preventDefault(){}});
  const approval=calls.find(x=>x.path.endsWith('/approve')),data=approval.opts.body;
  assert.equal(JSON.parse(data.get('metadata')).candidateIndex,null);assert.equal(await data.get('side').text(),'50x120');
});
test('published views are immutable in the editor and an ambiguous body prevents publication',async()=>{
  const published={...vehicle,status:'approved',blueprint:{...original,candidateIndex:0,views:{side:{src:'/assets/side.png'}}}};
  const saved=launch({requests:[published]});await wait();
  assert.equal(saved.nodes['upload-choice'].hidden,true);await saved.all(saved.nodes.candidates).find(x=>x.textContent==='Open sheet').onclick();
  assert.equal(saved.nodes.slots.children[0].disabled,true);assert.match(saved.nodes.direction.textContent,/Front view/);
  const blocked=launch({requests:[{...vehicle,needsBodyStyle:true}]});await wait();
  assert.equal(blocked.nodes['body-note'].hidden,false);
  assert.equal(blocked.nodes.search.hidden,true);assert.equal(blocked.nodes.sources.hidden,true);
  assert.equal(blocked.nodes['upload-choice'].hidden,true);
  assert.equal(blocked.all(blocked.nodes.candidates).some(x=>x.textContent==='Open sheet'),false);
});

test('staff links and refresh keep the exact vehicle request selected',async()=>{
  const id='c2663b11-1234-4766-aaaa-000000000001';
  const url='https://apg.test/blueprints?request='+id;
  const {nodes:n,calls}=launch({url,requests:[vehicle,{...vehicle,id,make:'Honda',model:'Civic'}]});
  await wait();
  assert.equal(n['vehicle-title'].textContent,'1986 Honda Civic');
  assert.equal(n['all-requests'].hidden,false);
  await n.refresh.onclick();
  assert.deepEqual(calls.map(c=>c.path),Array(2).fill('/api/blueprints/requests?request='+id));
  const missing=launch({url,requests:[vehicle]});await wait();
  assert.match(missing.nodes['page-message'].textContent,/no longer available/);
  assert.equal(missing.nodes.desk.hidden,true);
  assert.equal(missing.nodes['all-requests'].hidden,false);
});

test('a conflicting saved generation pauses drawing review and the next request shows its own body guidance',async()=>{
  const conflicting={...vehicle,id:'old-generation',status:'needs_generation_review'};
  const body={...vehicle,id:'choose-body',needsBodyStyle:true};
  const {nodes,all}=launch({requests:[conflicting,body]});await wait();
  assert.match(nodes['request-status'].textContent,/Confirm model year and chassis/);
  assert.match(nodes['body-note'].textContent,/Confirm the model year and chassis in Customer records/);
  assert.equal(nodes.search.hidden,true);assert.equal(nodes.sources.hidden,true);
  assert.equal(nodes['upload-choice'].hidden,true);assert.equal(all(nodes.candidates).some(n=>n.textContent==='Open sheet'),false);
  nodes.queue.children[1].onclick();
  assert.match(nodes['body-note'].textContent,/Coupe \/ notchback or Hatchback \/ liftback/);
});
