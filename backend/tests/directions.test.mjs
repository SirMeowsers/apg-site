import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';

const html = readFileSync(new URL('../src/public/index.html', import.meta.url), 'utf8');
const anchorPattern = /<a\b([^>]+)>([\s\S]*?)<\/a>/g;
function links(section) {
  return [...section.matchAll(anchorPattern)].filter(([, attrs]) => attrs.includes('data-shop-directions'));
}

test('home, contact and footer open keyless Google Maps driving directions to the same shop', () => {
  const sections = [
    html.match(/<section class="hero">[\s\S]*?<\/section>/)[0],
    html.match(/<section class="contact section" id="contact">[\s\S]*?<\/section>/)[0],
    html.match(/<footer>[\s\S]*?<\/footer>/)[0]
  ];
  assert.equal(links(html).length, 3);
  for (const section of sections) {
    const anchors = links(section);
    assert.equal(anchors.length, 1);
    const [, attrs, label] = anchors[0];
    assert.match(label, /5176 Valley Blvd/);
    const url = new URL(attrs.match(/href="([^"]+)"/)[1].replaceAll('&amp;', '&'));
    assert.equal(url.origin, 'https://www.google.com');
    assert.equal(url.pathname, '/maps/dir/');
    assert.deepEqual(Object.fromEntries(url.searchParams), {
      api:'1', destination:'5176 Valley Blvd, Los Angeles, CA 90032', travelmode:'driving'
    });
    assert.match(attrs, /target="_blank"/);
    assert.match(attrs, /rel="noopener noreferrer"/);
    assert.doesNotMatch(attrs, /onclick|onpointer|ontouch/);
  }
  assert.match(html, /a\[data-shop-directions\]\{[^}]*min-height:44px/);
  assert.doesNotMatch(html, /<iframe\b[^>]*(?:maps\.google|google\.com\/maps)/i);
  assert.match(html, /class="pill" href="#contact"/);
  assert.match(html, /<form id="inquiry" method="post" action="\/api\/inquiries">/);
});

test('top-level taps can launch Google Maps directly and framed links preserve their external target', () => {
  const handoff = new vm.Script(html.match(/<script data-shop-directions-handoff>([\s\S]*?)<\/script>/)[1]);
  for (const framed of [false, true]) {
    const page = {};
    const anchors = links(html).map(() => ({
      target:'_blank',
      removeAttribute(name) { assert.equal(name,'target'); delete this.target; }
    }));
    handoff.runInNewContext({
      window:{self:page,top:framed ? {} : page},
      document:{querySelectorAll(selector) { assert.equal(selector,'a[data-shop-directions]'); return anchors; }}
    });
    assert.ok(anchors.every(anchor => anchor.target === (framed ? '_blank' : undefined)));
  }
});
