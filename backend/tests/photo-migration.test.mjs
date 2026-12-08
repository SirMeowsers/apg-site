import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';import {DatabaseSync} from 'node:sqlite';
test('photo migration preserves legacy rows, object keys and chronological order',()=>{
 const db=new DatabaseSync(':memory:');db.exec('CREATE TABLE photos(id TEXT,job_id TEXT,object_key TEXT,created_at TEXT);');
 db.exec("INSERT INTO photos VALUES('b','job','original-b','2020-02-01'),('a','job','original-a','2020-01-01')");
 db.exec(fs.readFileSync(new URL('../../drizzle/0017_job_photo_slides.sql',import.meta.url),'utf8'));
 const rows=db.prepare('SELECT * FROM photos WHERE removed_at IS NULL ORDER BY sort_order,created_at,id').all();
 assert.deepEqual(rows.map(r=>r.id),['a','b']);assert.deepEqual(rows.map(r=>r.object_key),['original-a','original-b']);assert.ok(rows.every(r=>r.sort_order===0&&r.removed_at===null));db.close();
});
