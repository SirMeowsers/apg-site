import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {siteApi} from '../src/api.mjs';
import {sourcedCarModels,sourcedCarPreviews} from '../src/car-model-entries.mjs';
import {matchingCarModels} from '../src/car-model-catalog.mjs';
import {sourcedMachineModelImports} from '../src/car-model-machine-imports.mjs';
import worker from '../../dist/server/index.js';

const token='9'.repeat(64), digest=v=>createHash('sha256').update(v).digest('hex');
const publicFiles=new Map([...sourcedCarModels,...sourcedCarPreviews].map(asset=>[asset.src,asset]));
const stillHidden=sourcedMachineModelImports.filter(asset=>!publicFiles.has(asset.src));
const model=sourcedMachineModelImports.find(m=>m.originalTitle==='MB W126 sec');
const key='vehicle-models/sha256/'+model.sha256+'.glb';
const checksum=hex=>Uint8Array.from(Buffer.from(hex,'hex')).buffer;
const request=(id=model.id, options={})=>{
  return new Request('https://garage.example/api/machine/models/'+id+'.glb',{
    method:'PUT', body:Buffer.alloc(model.size),
    ...options, headers:{authorization:'Bearer '+token,'content-length':String(model.size),
      'content-type':'model/gltf-binary',...options.headers}
  });
};
function setup() {
  const state={writes:0, reads:0, paired:true, head:null, discarded:false};
  const env={
    DB:{prepare(sql){
      assert.match(sql,/SELECT id FROM apg_machine WHERE id=1 AND token_hash=\?/);
      return {bind(value){return {first:async()=>state.paired&&value===digest(token)?{id:1}:null};}};
    }},
    BUCKET:{
      async head(k){state.reads++;assert.equal(k,key);return state.head;},
      async put(k,stream,opts){
        assert.equal(k,key);
        assert.equal(opts.sha256,model.sha256);
        assert.equal(opts.httpMetadata.contentType,'model/gltf-binary');
        const bytes=Buffer.from(await new Response(stream).arrayBuffer());
        if (digest(bytes)!==opts.sha256) throw new Error('Fixture R2 rejected mismatch');
        state.writes++;
        if (!state.discarded) state.head={size:bytes.length,checksums:{sha256:checksum(digest(bytes))},customMetadata:opts.customMetadata};
      }
    }
  };
  return {state,env};
}

test('model import preserves machine pairing checks and rejects wrong routes before storage',async()=>{
  const {state,env}=setup();
  assert.equal((await siteApi(request(model.id,{headers:{authorization:''}}),env)).status,401);
  assert.equal((await siteApi(request(model.id,{headers:{authorization:'Bearer '+'0'.repeat(64)}}),env)).status,401);
  state.paired=false;
  assert.equal((await siteApi(request(),env)).status,401);
  state.paired=true;
  assert.equal((await siteApi(request(sourcedCarModels[0].id),env)).status,404);
  assert.equal((await siteApi(request('nonexistent'),env)).status,404);
  assert.equal((await siteApi(request(model.id,{method:'POST'}),env)).status,405);
  assert.equal(state.reads,0);
  assert.equal(state.writes,0);
});

test('transfer validates content type, size and actual hashed bytes and is hidden from public catalog',async()=>{
  const {state,env}=setup();
  assert.equal((await siteApi(request(model.id,{headers:{'content-type':'text/html'}}),env)).status,415);
  assert.equal((await siteApi(request(model.id,{headers:{'content-length':'12'}}),env)).status,400);
  assert.equal((await siteApi(request(),env)).status,503);
  assert.equal(state.writes,0);
  state.head={size:model.size,customMetadata:{sha256:model.sha256}};
  assert.equal((await siteApi(request(),env)).status,409);
  state.head={size:model.size,customMetadata:{sha256:model.sha256},checksums:{sha256:checksum('00'.repeat(32))}};
  assert.equal((await siteApi(request(),env)).status,409);
  state.head={size:model.size,checksums:{sha256:checksum(model.sha256)}};
  const replay=await siteApi(request(),env);
  assert.equal(replay.status,204);
  assert.equal(replay.headers.get('x-model-sha256'),model.sha256);
  const previousReads=state.reads;
  for(const hidden of stillHidden){
    for(const method of ['GET','HEAD']){
      const pub=await siteApi(new Request('https://garage.example'+hidden.src,{method}),env);
      assert.equal(pub.status,404);
    }
  }
  assert.equal(state.reads,previousReads);
  assert.equal(state.writes,0);
});

test('a successful put acknowledgement alone cannot report success; actual object HEAD must match',async()=>{
  const {state,env}=setup();
  env.BUCKET.put=async(k,stream,opts)=>{
    assert.equal(k,key);
    assert.equal(opts.sha256,model.sha256);
    await new Response(stream).arrayBuffer();
    state.writes++;
  };
  assert.equal((await siteApi(request(),env)).status,503);
  assert.equal(state.writes,1);
  assert.equal(state.reads,2);
});

test('a separate paired HEAD checks actual stored receipt and never hydrates upstream',async()=>{
  const {state,env}=setup();
  const probe=(bearer=token)=>request(model.id,{method:'HEAD',body:undefined,headers:{authorization:'Bearer '+bearer}});
  assert.equal((await siteApi(probe('0'.repeat(64)),env)).status,401);
  assert.equal(state.reads,0);
  assert.equal((await siteApi(probe(),env)).status,404);
  state.head={size:model.size,customMetadata:{sha256:model.sha256}};
  assert.equal((await siteApi(probe(),env)).status,409);
  state.head={size:model.size,checksums:{sha256:checksum(model.sha256)}};
  const response=await siteApi(probe(),env);
  assert.equal(response.status,204);
  assert.equal(response.headers.get('x-model-sha256'),model.sha256);
  assert.equal(state.writes,0);
});

test('generated public HTML does not embed hidden upload inventory',async()=>{
  for (const page of ['/artwork','/garage.html','/staff']) {
    const response=await worker.fetch(new Request('https://garage.example'+page),{},{});
    assert.equal(response.status,200);
    const html=await response.text();
    for(const hidden of stillHidden)assert.ok(!html.includes(hidden.id));
    assert.ok(!html.includes('sourcedMachineModelImports'));
  }
});


test('promoted machine objects have exact reviewed metadata and stay browse-only',()=>{
  for(const approved of sourcedMachineModelImports){
    const promoted=publicFiles.get(approved.src);
    if(!promoted)continue;
    if(approved.assetRole==='preview'){
      for(const field of ['id','src','size','sha256'])assert.equal(promoted[field],approved[field]);
      assert.ok(!sourcedCarModels.some(model=>model.id===approved.id));
      const parent=sourcedCarModels.find(model=>model.previewSrc===approved.src);
      assert.ok(parent?.manualOnly);
      assert.ok(!promoted.upstream);
      assert.equal(parent.credit,approved.credit);
      assert.equal(parent.sourceUrl,approved.sourceUrl);
      assert.equal(parent.licenseUrl,approved.licenseUrl);
      continue;
    }
    assert.deepEqual(promoted,approved);
    assert.equal(promoted.manualOnly,true);
    assert.ok(!promoted.upstream);
    assert.ok(!matchingCarModels({make:promoted.make,model:promoted.model,label:promoted.label}).includes(promoted));
  }
});
