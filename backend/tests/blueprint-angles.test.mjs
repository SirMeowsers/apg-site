import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';

import { projectAsset } from '../project-assets.mjs';
import { blueprintSources as catalog } from '../src/blueprint-view-index.mjs';

const asset = name => readFileSync(projectAsset(name));
const digest = data => createHash('sha256').update(data).digest('hex');
const pngDimensions = image => [image.readUInt32BE(16), image.readUInt32BE(20)];
const pngHeader = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

function sheetDimensions(image) {
  if (image.subarray(0, 8).equals(pngHeader)) return pngDimensions(image);
  if (image.toString('ascii', 0, 3) === 'GIF') return [image.readUInt16LE(6), image.readUInt16LE(8)];
  assert.equal(image.readUInt16BE(0), 0xffd8, 'Expected a JPEG, GIF or PNG source sheet');
  for (let pos = 2; pos + 9 < image.length;) {
    const marker = image.readUInt16BE(pos);
    if ([0xffc0, 0xffc1, 0xffc2].includes(marker)) {
      return [image.readUInt16BE(pos + 7), image.readUInt16BE(pos + 5)];
    }
    if (marker === 0xffda || marker === 0xffd9) break;
    const size = image.readUInt16BE(pos + 2);
    assert.ok(size >= 2, 'Invalid JPEG segment');
    pos += size + 2;
  }
  assert.fail('Missing JPEG frame dimensions');
}

test('catalog publishes the exterior views present on the reviewed sheets', () => {
  const views = new Map(catalog.map(item => [item.key, Object.keys(item.angles).sort()]));
  for (const key of ['r129', 'w140', 'w210', 'r170', 's12-hatch']) {
    assert.deepEqual(views.get(key), ['front', 'rear', 'top'], key);
  }
  for (const key of ['w202', 'w203', 'econoline']) assert.deepEqual(views.get(key), [], key);
});

for (const { key, originalFile, originalSha256, angles } of catalog) {
  test(key + ' angle crops retain their sheet, dimensions and orientation', () => {
    const original = asset('originals/' + (originalFile || key + '.gif'));
    assert.equal(digest(original), originalSha256);
    const [sheetWidth, sheetHeight] = sheetDimensions(original);
    for (const [angle, view] of Object.entries(angles)) {
      assert.ok(['front', 'rear', 'top'].includes(angle));
      assert.equal(view.file, `${key}-${angle}.png`);
      const png = asset(view.file);
      assert.ok(png.subarray(0, 8).equals(pngHeader));
      assert.equal(digest(png), view.sha256);
      assert.deepEqual(pngDimensions(png), [view.width, view.height]);

      const [left, top, right, bottom] = view.crop;
      assert.ok(left >= 0 && left < right && right <= sheetWidth);
      assert.ok(top >= 0 && top < bottom && bottom <= sheetHeight);
      const width = right - left;
      const height = bottom - top;
      const quarterTurn = view.rotationClockwise === 90 || view.rotationClockwise === 270;
      assert.deepEqual([view.width, view.height], quarterTurn ? [height, width] : [width, height]);
      if (angle === 'top') {
        assert.equal(view.frontDirection, 'up');
        const rotationsToFrontUp = { up: 0, left: 90, down: 180, right: 270 };
        assert.ok(Object.hasOwn(rotationsToFrontUp, view.sourceFrontDirection));
        assert.equal(view.rotationClockwise, rotationsToFrontUp[view.sourceFrontDirection]);
      }
    }
  });
}
