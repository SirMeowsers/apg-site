import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {carModelStorage} from '../src/car-model-storage.mjs';

const bytes = Buffer.from('fixture GLB content');
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
const model = {id:'fixture',src:'/api/models/fixture.glb',size:bytes.length,sha256:sha256(bytes)};
const key = 'vehicle-models/sha256/'+model.sha256+'.glb';
function setup() {
  const values = new Map();
  const stored = (name,body) => {
    const data = values.get(name);
    return data ? {size:data.length,httpEtag:'"etag"',body:body?data:undefined} : null;
  };
  const bucket = {
    head:name=>stored(name,false),
    get:name=>stored(name,true),
    async put(name,stream,options){
      const data = Buffer.from(await new Response(stream).arrayBuffer());
      assert.equal(sha256(data),options.sha256);
      assert.equal(options.httpMetadata.contentType,'model/gltf-binary');
      values.set(name,data);
    }
  };
  return {env:{BUCKET:bucket,APG_MODEL_IMPORT_TOKEN:'test-only'},values};
}
function req(method = 'GET', extras = {}, payload = bytes){
  return new Request('https://garage.example'+model.src,{
    method,headers:method==='PUT'?{authorization:'Bearer test-only','content-type':'model/gltf-binary','content-length':String(payload.length),...extras}:extras,
    ...(method==='PUT'?{body:payload}:{})
  });
}

test('only imports the reviewed bytes, then serves the persisted GLB via GET and HEAD', async()=>{
  const {env,values} = setup();
  assert.equal((await carModelStorage(req(),env,model)).status,404);
  assert.equal((await carModelStorage(req('PUT',{authorization:'no'}),env,model)).status,403);
  assert.equal((await carModelStorage(req('PUT',{'content-type':'text/html'}),env,model)).status,415);
  assert.equal((await carModelStorage(req('PUT',{'content-length':'-1'}),env,model)).status,400);
  assert.equal((await carModelStorage(req('PUT'),env,null)).status,404);
  assert.equal((await carModelStorage(req('DELETE'),env,model)).status,405);
  await assert.rejects(carModelStorage(req('PUT',{},Buffer.alloc(bytes.length)),env,model));
  assert.equal(values.size,0);
  assert.equal((await carModelStorage(req('PUT'),env,model)).status,204);
  assert.equal((await carModelStorage(req('PUT'),env,model)).status,204);
  assert.deepEqual(values.get(key),bytes);
  const head = await carModelStorage(req('HEAD'),env,model);
  assert.equal(head.headers.get('content-length'),String(bytes.length));
  assert.equal(head.headers.get('x-model-sha256'),model.sha256);
  assert.equal(head.body,null);
  assert.deepEqual(Buffer.from(await (await carModelStorage(req(),env,model)).arrayBuffer()),bytes);
});

test('a catalog HTTPS origin and approved redirect can hydrate the R2 object once', async t=>{
  const {env,values} = setup(), urls=[];
  t.mock.method(globalThis,'fetch',async(url,opts)=>{
    urls.push(url);
    assert.equal(opts.redirect,'manual');
    return urls.length===1 ? Response.redirect('https://cas-bridge.xethub.hf.co/download.glb') : new Response(bytes);
  });
  const asset = {...model,upstream:'https://huggingface.co/datasets/author/abc/resolve/main/car.glb'};
  const response = await carModelStorage(req('HEAD'),env,asset);
  assert.equal(response.status,200);
  assert.equal(response.body,null);
  assert.deepEqual(values.get(key),bytes);
  assert.equal((await carModelStorage(req(),env,asset)).status,200);
  assert.equal(urls.length,2);
});

test('missing, untrusted or mismatched remote data cannot populate cloud storage', async t=>{
  const {env,values} = setup(), calls=[];
  t.mock.method(globalThis,'fetch',async(url)=>{
    calls.push(url);
    return url.includes('redirect') ? Response.redirect('https://other.example/fake.glb') : new Response(bytes,{headers:{'content-length':'1000'}});
  });
  for (const upstream of ['http://static.poly.pizza/car.glb','https://static.poly.pizza@local.test/car.glb','https://static.poly.pizza/redirect','https://static.poly.pizza/wrong']) {
    assert.equal((await carModelStorage(req(),env,{...model,upstream})).status,502);
  }
  assert.equal(calls.length,2);
  assert.equal(values.size,0);
});
