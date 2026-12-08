import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { readdirSync, readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import worker from '../../dist/server/index.js';
import { buildMachinePackage } from '../machine/package.mjs';
import { secretHash } from '../src/auth-api.mjs';
import { machineApi } from '../src/machine-api.mjs';
import { blueprintFinderApi } from '../src/blueprint-finder.mjs';

const setupPath = '/machine/APG_ThugMachine_Setup.zip';

test('owner page offers the exact reproducible Windows companion ZIP', async () => {
  const setup = await worker.fetch(new Request('https://apg.test/machine'), {});
  assert.ok((await setup.text()).includes(`href="${setupPath}"`));
  const zip = await worker.fetch(new Request('https://apg.test' + setupPath), {});
  assert.equal(zip.status, 200);
  assert.equal(zip.headers.get('content-type'), 'application/zip');
  assert.deepEqual(Buffer.from(await zip.arrayBuffer()), buildMachinePackage());
});

test('Python retries a lost intake receipt and opens the complete public blueprint library offline', async t => {
  const sql = new DatabaseSync(':memory:');
  t.after(() => sql.close());
  const directory = new URL('../../drizzle/', import.meta.url);
  for (const file of readdirSync(directory).filter(name => name.endsWith('.sql')).sort()) {
    sql.exec(readFileSync(new URL(file, directory), 'utf8'));
  }
  function statement(query, params = []) {
    const execute = () => /RETURNING/i.test(query) ? {results:sql.prepare(query).all(...params)} : {meta:sql.prepare(query).run(...params)};
    return {bind: (...values) => statement(query, values), first: () => sql.prepare(query).get(...params),
      all: () => ({results:sql.prepare(query).all(...params)}), run: execute, execute};
  }
  const env = {DB: {prepare: statement, batch(queries) {
    sql.exec('BEGIN');
    try { const results = queries.map(q => q.execute()); sql.exec('COMMIT'); return results; }
    catch (error) { sql.exec('ROLLBACK'); throw error; }
  }}};
  const code = randomBytes(24).toString('hex');
  sql.prepare('INSERT INTO apg_machine(id,pair_hash,expires_at) VALUES(1,?,?)').run(await secretHash(code), new Date(Date.now()+60000).toISOString());
  const raster = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Wl2nS8AAAAASUVORK5CYII=', 'base64');
  const approved = {title:'Approved fixture',credit:'Fixture author',license:'CC0',views:{front:{objectKey:'fixture/front',width:1,height:1,hash:createHash('sha256').update(raster).digest('hex')}}};
  sql.prepare("INSERT INTO blueprint_requests(id,identity_key,identity_json,status,approved_json,updated_at) VALUES(?,?,?,'approved',?,?)").run(randomUUID(), 'fixture', '{}', JSON.stringify(approved), new Date().toISOString());
  env.BUCKET = {get: async key => key === 'fixture/front' ? {body:raster} : null};
  let attempts = 0;
  let drawingDownloads = 0;
  const server = createServer(async (incoming, response) => {
    try {
      const chunks = [];
      for await (const chunk of incoming) chunks.push(chunk);
      const intake = incoming.url === '/api/machine/intakes';
      if (intake && ++attempts === 1) { response.writeHead(503).end(); return; }
      const request = new Request('https://apg.test' + incoming.url, {method:incoming.method, headers:incoming.headers, body:chunks.length ? Buffer.concat(chunks) : undefined});
      let result;
      if (incoming.url.startsWith('/api/machine/')) {
        result = await machineApi(request, env);
      } else {
        assert.equal(incoming.headers.authorization, undefined);
        if (incoming.url.endsWith('.png')) drawingDownloads++;
        result = incoming.url.startsWith('/assets/') ? await worker.fetch(request, env) : await blueprintFinderApi(request, env);
      }
      if (intake && attempts === 2) { response.destroy(); return; }
      response.writeHead(result.status, Object.fromEntries(result.headers));
      response.end(Buffer.from(await result.arrayBuffer()));
    } catch (error) { response.writeHead(error.status || 500).end(); }
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise(resolve => server.close(resolve)));
  const script = fileURLToPath(new URL('./machine-roundtrip.py', import.meta.url));
  const python = spawn(process.platform === 'win32' ? 'python' : 'python3', ['-I', '-B', script, `http://127.0.0.1:${server.address().port}`]);
  const output = [];
  python.stderr.on('data', data => output.push(data));
  const complete = once(python, 'close');
  python.stdin.end(code + '\n');
  const [exitCode] = await complete;
  assert.equal(exitCode, 0, Buffer.concat(output).toString());
  assert.equal(attempts, 3);
  assert.equal(drawingDownloads, 36);
  assert.equal(sql.prepare('SELECT count(*) AS n FROM apg_intakes').get().n, 1);
  assert.equal(sql.prepare('SELECT count(*) AS n FROM apg_accounts').get().n, 1);
  assert.ok(sql.prepare('SELECT last_sync FROM apg_machine').get().last_sync);
});
