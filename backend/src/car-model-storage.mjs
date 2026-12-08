// Model paths, lengths and hashes are set by the reviewed deployment catalog.
// R2 verifies the digest as it receives the stream. The public route can never
// import a URL supplied by a visitor or choose the destination key.
const modelUpstreamHosts = new Set([
  'huggingface.co', 'cdn-lfs.huggingface.co', 'cdn-lfs-us-1.huggingface.co',
  'raw.githubusercontent.com', 'media.githubusercontent.com', 'static.poly.pizza'
]);
function approvedModelURL(value) {
  if (!value) return null;
  let url;
  try { url = new URL(value); } catch { return null; }
  const allowed = modelUpstreamHosts.has(url.hostname) || url.hostname.endsWith('.hf.co');
  if (url.protocol !== 'https:' || !allowed || url.port || url.username || url.password) return null;
  return url;
}

async function fetchReviewedModel(upstream) {
  let url = approvedModelURL(upstream);
  for (let hops = 0; url && hops <= 5; hops++) {
    const response = await fetch(url.href, {redirect:'manual', headers:{'Accept-Encoding':'identity'}});
    if (response.status === 200 && response.body) return response;
    await response.body?.cancel();
    if (![301,302,303,307,308].includes(response.status)) break;
    const location = response.headers.get('location');
    url = location ? approvedModelURL(new URL(location, url)) : null;
  }
  return null;
}

function modelReply(status, headers = {}) {
  return new Response(null,{status,headers:{'cache-control':'no-store', ...headers}});
}

async function putReviewedModel(bucket, key, model, stream) {
  const options = {
    sha256:model.sha256,
    httpMetadata:{contentType:'model/gltf-binary'},
    customMetadata:{sha256:model.sha256}
  };
  // Cloudflare R2 requires a known transfer length, including when an upstream
  // origin uses chunked HTTP. This transform also enforces the catalog length.
  if (typeof FixedLengthStream === 'undefined') return bucket.put(key, stream, options);
  const exact = new FixedLengthStream(model.size);
  const controller = new AbortController();
  try {
    await Promise.all([
      stream.pipeTo(exact.writable,{signal:controller.signal}),
      bucket.put(key, exact.readable, options)
    ]);
  } finally {
    controller.abort();
  }
}

function hasReviewedCarModelChecksum(object, model) {
  if (!object || object.size !== model.size || !(object.checksums?.sha256 instanceof ArrayBuffer)) return false;
  const hex = Array.from(new Uint8Array(object.checksums.sha256), b => b.toString(16).padStart(2, '0')).join('');
  return hex === model.sha256;
}

// Call only after the route's pre-existing bearer authorization has passed.
export async function reviewedCarModelReady(env, model) {
  const bucket = env.BUCKET;
  if (!bucket) return modelReply(503);
  const object = await bucket.head('vehicle-models/sha256/' + model.sha256 + '.glb');
  if (!object) return modelReply(404);
  if (!hasReviewedCarModelChecksum(object, model)) return modelReply(409);
  return modelReply(204,{'x-model-sha256':model.sha256});
}
// Call only after the route's pre-existing bearer authorization has passed.
export async function importReviewedCarModel(req, env, model) {
  if (!model || !Number.isSafeInteger(model.size) || model.size < 12 || !/^[0-9a-f]{64}$/.test(model.sha256)) return modelReply(404);
  if (req.headers.get('content-type')?.split(';')[0].trim().toLowerCase() !== 'model/gltf-binary') return modelReply(415);
  if (!req.body || req.headers.get('content-length') !== String(model.size)) return modelReply(400);
  const bucket = env.BUCKET;
  if (!bucket) return modelReply(503);
  const key = 'vehicle-models/sha256/' + model.sha256 + '.glb';
  const existing = await bucket.head(key);
  if (existing) {
    if (!hasReviewedCarModelChecksum(existing, model)) return modelReply(409);
  } else {
    await putReviewedModel(bucket, key, model, req.body);
    if (!hasReviewedCarModelChecksum(await bucket.head(key), model)) return modelReply(503);
  }
  return modelReply(204,{'x-model-sha256':model.sha256});
}

export async function carModelStorage(req, env, model) {
  const method = req.method;
  if (!model || !Number.isSafeInteger(model.size) || model.size < 12 || !/^[0-9a-f]{64}$/.test(model.sha256)) return modelReply(404);
  if (!['GET','HEAD','PUT'].includes(method)) return modelReply(405,{allow:'GET, HEAD, PUT'});
  const bucket = env.BUCKET;
  const key = 'vehicle-models/sha256/' + model.sha256 + '.glb';
  if (method === 'PUT') {
    const token = env.APG_MODEL_IMPORT_TOKEN;
    if (!token || req.headers.get('authorization') !== 'Bearer ' + token) return modelReply(403);
    if (req.headers.get('content-type')?.split(';')[0].trim().toLowerCase() !== 'model/gltf-binary') return modelReply(415);
    if (!req.body || req.headers.get('content-length') !== String(model.size)) return modelReply(400);
    if (!bucket) return modelReply(503);
    if (!(await bucket.head(key))) {
      await putReviewedModel(bucket, key, model, req.body);
    }
    return modelReply(204,{'x-model-sha256':model.sha256});
  }
  if (!bucket) return modelReply(503);
  const read = () => method === 'HEAD' ? bucket.head(key) : bucket.get(key);
  let file = await read();
  if (!file) {
    if (!model.upstream) return modelReply(404);
    const remote = await fetchReviewedModel(model.upstream);
    if (!remote) return modelReply(502);
    const length = remote.headers.get('content-length');
    if (length !== null && length !== String(model.size)) {
      await remote.body.cancel();
      return modelReply(502);
    }
    await putReviewedModel(bucket, key, model, remote.body);
    file = await read();
  }
  if (!file || file.size !== model.size) return modelReply(503);
  return new Response(method === 'HEAD' ? null : file.body,{headers:{
    'content-type':'model/gltf-binary', 'content-length':String(file.size),
    'etag':file.httpEtag, 'x-model-sha256':model.sha256,
    'cache-control':'public, max-age=3600', 'x-content-type-options':'nosniff'
  }});
}
