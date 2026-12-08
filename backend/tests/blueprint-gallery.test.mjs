import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import {buildBlueprintGallery,W202_FULL_SHEET,W210_FULL_SHEET} from '../blueprint-gallery.mjs';
import {projectAsset} from '../project-assets.mjs';
import {blueprintSources as manifest,bundledBlueprintViews} from '../src/blueprint-view-index.mjs';
import worker from '../../dist/server/index.js';

const template = readFileSync(new URL('../src/artwork.html', import.meta.url), 'utf8');

function galleryData(html) {
  return JSON.parse(html.match(/<script type="application\/json" id="bp-data">([\s\S]*?)<\/script>/)[1]);
}

test('W202 and W210 gallery entries serve the complete source sheets',async()=>{
  const root='https://example.test';
  const page=await worker.fetch(new Request(root+'/artwork'),{});
  const html=await page.text();
  const records=galleryData(html).filter(record=>record.fullSheet);
  assert.deepEqual(records.map(record=>record.key).sort(),['w202','w202-c280-dimensions','w202-user-four-view','w210']);
  for (const record of records) {
    const w210=record.key==='w210';
    assert.equal(record.fullSheet,w210 ? W210_FULL_SHEET : record.key==='w202-user-four-view' ? '/assets/w202-full-sheet.png' : W202_FULL_SHEET);
    assert.ok(html.includes('<a href="'+record.fullSheet+'">'+record.sheetLabel+'</a>'));
    const sheet=await worker.fetch(new Request(root+record.fullSheet),{});
    assert.equal(sheet.status,200);
    assert.equal(sheet.headers.get('content-type'),'image/png');
    const filename=w210 ? 'w210.png' : record.key==='w202-user-four-view' ? 'w202-user-four-view-original.png' : 'w202-c280-dimensions-original.png';
    assert.deepEqual(Buffer.from(await sheet.arrayBuffer()),readFileSync(projectAsset('originals/'+filename)));
  }
});

test('gallery renders exactly the real angles, per-model source credits and a compact no-script fallback', () => {
  const html = buildBlueprintGallery(template, manifest, bundledBlueprintViews);
  const records = galleryData(html);
  const fallback = html.match(/<noscript>([\s\S]*?)<\/noscript>/)[1];
  assert.equal(records.length, manifest.length);
  assert.equal((fallback.match(/<img\b/g) || []).length, 0);
  assert.doesNotMatch(html, /<!-- bp-/);
  for (const source of manifest) {
    const record = records.find(item => item.key === source.key);
    assert.equal(record.variant, source.variant);
    assert.equal(record.changes, source.changes);
    assert.equal(record.notice, source.notice);
    assert.equal(record.license, source.license);
    assert.equal(record.sourceTitle, source.title);
    assert.ok(fallback.includes(source.source));
    if (source.download) assert.ok(fallback.includes(source.download));
    if (source.licenseUrl) assert.ok(fallback.includes(source.licenseUrl));
    const expected = ['side','front','rear','top'].filter(angle => Object.hasOwn(bundledBlueprintViews[source.key], angle));
    assert.deepEqual(Object.keys(record.views), expected);
    for (const angle of expected) {
      const view = record.views[angle];
      assert.ok(fallback.includes('href="'+view.src+'" data-view="'+angle+'"'));
      assert.equal(view.mirror, angle === 'side' && source.sideMirror === true);
    }
  }
  const client = html.match(/<script>\s*([\s\S]*?)<\/script>/)[1];
  assert.doesNotThrow(() => new vm.Script(client));
});

test('blueprint metadata and asset URLs are escaped before the catalog reaches the browser', () => {
  const mockTitle = 'Drawing </script><i> & "Test"';
  const mock = {key:'mock',title:mockTitle,source:'https://example.test/source',provider:'Example',
    download:'javascript:bad()',license:'Example license',licenseUrl:'javascript:bad()',changes:'Example'};
  const html = buildBlueprintGallery(template,[mock],{mock:{
    side:{src:'/assets/mock-blueprint.png',mirror:true},front:{src:'/assets/mock-front.png',mirror:true},
    rear:{src:'//example.test/fake.png'},top:{src:'/assets/../data.png'}
  }});
  const [record] = galleryData(html);
  assert.equal(record.caption,mockTitle);
  assert.equal(record.licenseUrl,'');
  assert.equal(record.originalUrl,'');
  assert.deepEqual(Object.keys(record.views),['side','front']);
  assert.equal(record.views.side.mirror,true);
  assert.equal(record.views.front.mirror,false);
  assert.doesNotMatch(html,/<\/script><i>|href="javascript:|src="\/\/example/);
  assert.match(html,/Drawing &lt;\/script&gt;&lt;i&gt; &amp; &quot;Test&quot;/);
});
