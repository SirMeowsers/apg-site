import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {discoverBlueprints,fetchBlueprintImage} from '../src/blueprint-providers.mjs';

const cc='https://creativecommons.org/licenses/by/4.0/';
const shareAlike='https://creativecommons.org/licenses/by-sa/4.0/';
const outlines='https://getoutlines.com';
const camry={year:1996,make:'Toyota',model:'Camry',bodyStyle:'sedan'};
const s12={year:1986,make:'Nissan',model:'200SX',chassis:'S12'};
const hatch='/blueprints/17650/1984-nissan-silvia-s12-rs-x-hatchback-blueprints';
const mislabeledHatch='/blueprints/7259/1984-nissan-silvia-s12-2--sx-gazelle-coupe-blueprints';
const paid='/vector-drawings/1141/1983-1988-nissan-200sx-s12-coupe';
const request='/requests/122/1986-nissan-200sx-s12-coupe';
const outlineImage='/blueprints/car/nissan/nissan-s12-silvia-200sx-gazelle.gif';
const hatchImage='/blueprints/car/nissan/nissan_silvia_s12_rs_x-44727.jpg';
function html(body,status=200) { return new Response(body,{status,headers:{'content-type':'text/html; charset=utf-8'}}); }
function json(value) { return new Response(JSON.stringify(value),{headers:{'content-type':'application/json'}}); }
function file(bytes,type,headers={}) { return new Response(bytes,{headers:{'content-type':type,...headers}}); }
function link(path,title) { return '<a href="'+path+'">'+title+'</a>'; }
function sheet(name,art=outlineImage,license=cc) {
  return '<h1>'+name+' blueprints free</h1>'+link(art,'<img alt="Vehicle">')+
    '<strong>RASTER</strong><p>Views: Front Top Rear Side</p><p>License: '+link(license,'Creative Commons')+'</p>'+
    '<h3>Request this blueprint as a vector</h3>';
}
function commonsPage(options={}) {
  const title=options.title || '1996 Toyota Camry outline.svg';
  const slug=title.replace(/ /g,'_');
  return {title:'File:'+title,imageinfo:[{
    descriptionurl:'https://commons.wikimedia.org/wiki/File:'+slug,
    url:'https://upload.wikimedia.org/wikipedia/commons/a/ab/'+slug,
    thumburl:'https://upload.wikimedia.org/wikipedia/commons/thumb/a/ab/'+slug+'/1280px-'+slug+'.png',
    extmetadata:{
      ImageDescription:{value:options.description ?? 'Orthographic drawing of this sedan.'},
      Artist:{value:options.artist ?? '<a href="/wiki/User:Artist">Alex Example</a>'},
      LicenseShortName:{value:options.license ?? 'CC BY-SA 4.0'},
      LicenseUrl:{value:options.licenseUrl ?? shareAlike},
      Copyrighted:{value:options.copyrighted ?? 'True'},
      Restrictions:{value:options.restrictions ?? ''}
    }
  }]};
}
function upstream({commons=[],search='',pages={},media}={}) {
  const calls=[];
  const fetcher=async (href,options)=>{
    const url=new URL(href);
    calls.push({url,options});
    if (url.pathname==='/w/api.php') {
      if (commons instanceof Error) throw commons;
      const items=typeof commons==='function' ? commons(url) : commons;
      return json({batchcomplete:true,query:{pages:items}});
    }
    if (url.origin===outlines && url.pathname==='/search') {
      if (search instanceof Error) throw search;
      return html(typeof search==='function'?search(url):search);
    }
    if (Object.hasOwn(pages,url.pathname)) return html(pages[url.pathname]);
    if (media) return media(url);
    throw Error('Unexpected upstream URL '+url.href);
  };
  return {calls,fetcher};
}
function s12Upstream(additional={}) {
  return upstream({search:[link(hatch,'Nissan Silvia S12 Hatchback'),link(mislabeledHatch,'Nissan Silvia S12 Coupe'),
    link(paid,'1983 - 1988 Nissan 200SX S12 Coupe $24'),link(request,'1986 Nissan 200SX S12 Coupe')].join(''),
    pages:{[hatch]:sheet('1984 Nissan Silvia S12 RS-X Hatchback',hatchImage),[mislabeledHatch]:sheet('1984 Nissan Silvia S12 Gazelle Coupe')},
    ...additional});
}

test('search transmits only technical identity and returns a credited raster preview of a Commons SVG',async()=>{
  const wm=commonsPage();
  const source=upstream({commons:[wm]});
  const [item]=await discoverBlueprints({...camry,email:'private@example.org',phone:'555-0109',label:'Private customer note',firstName:'Secret'},source.fetcher);
  assert.equal(source.calls.length,2);
  for (const {url,options} of source.calls) {
    assert.doesNotMatch(decodeURIComponent(url.href),/private|555|secret/i);
    assert.equal(options.redirect,'manual');
    assert.equal(options.body,undefined);
    assert.match(options.headers['User-Agent'],/APGBlueprintFinder/);
  }
  const search=source.calls.find(({url})=>url.hostname==='commons.wikimedia.org').url.searchParams;
  assert.equal(search.get('gsrnamespace'),'6');
  assert.match(search.get('gsrsearch'),/Toyota.*Camry/);
  assert.equal(item.provider,'Wikimedia Commons');
  assert.equal(item.sourceUrl,wm.imageinfo[0].descriptionurl);
  assert.equal(item.imageUrl,wm.imageinfo[0].thumburl);
  assert.equal(item.credit,'Alex Example');
  assert.equal(item.license,'CC BY-SA 4.0');
  assert.equal(item.importable,true);
  assert.deepEqual(Object.keys(item).sort(),['title','sourceUrl','imageUrl','provider','license','licenseUrl','credit','importable'].sort());
  assert.deepEqual(await discoverBlueprints({make:'client@example.org',model:'Camry'},()=>assert.fail()),[]);
});

test('discards photographs, non-vehicle schematics, incompatible bodies, years and generations',async()=>{
  const options=[
    {title:'1986 Nissan Silvia S13 blueprint.svg',description:'1986 year'},
    {title:'1986 Nissan Silvia S12 Coupe blueprint.svg',description:'Technical drawing.'},
    {title:'1984 Nissan Silvia S12 Hatchback outline.svg',description:'Orthographic drawing.'},
    {title:'1986 Nissan Silvia S12 wiring diagram.svg',description:'Technical drawing.'},
    {title:'1986 Nissan 200SX Hatchback photograph.jpg',description:'Picture with outline visible.'},
    {title:'1994 Nissan 200SX Hatchback drawing.svg',description:'Commercial blueprint.'},
    {title:'1986 Toyota Camry hatchback outline.svg',description:'Technical drawing.'}
  ];
  const {fetcher}=upstream({commons:options.map(commonsPage)});
  const found=await discoverBlueprints({...s12,bodyStyle:'hatchback'},fetcher);
  assert.deepEqual(found.filter(x=>x.provider==='Wikimedia Commons').map(x=>x.title),['1984 Nissan Silvia S12 Hatchback outline']);
  assert.ok(found.every(x=>!/coupe/i.test(x.title)));
});

test('keeps unlicensed, conflicting, noncommercial, and attribution-incomplete files reference-only',async()=>{
  const makePage=(index,opts)=>commonsPage({title:'1996 Toyota Camry outline '+index+'.svg',...opts});
  const files=[makePage(1,{license:'CC BY-NC 4.0',licenseUrl:'https://creativecommons.org/licenses/by-nc/4.0/'}),
    makePage(2,{license:'CC BY-SA 4.0',licenseUrl:cc}),makePage(3,{artist:''}),
    makePage(4,{restrictions:'Trademark considerations'}),makePage(5,{license:'Public domain',licenseUrl:'',copyrighted:'False',artist:''})];
  const candidates=await discoverBlueprints(camry,upstream({commons:files}).fetcher);
  assert.equal(candidates.length,5);
  const allowed=candidates.filter(c=>c.importable);
  assert.equal(allowed.length,1);
  assert.equal(allowed[0].license,'Public domain');
  assert.equal(allowed[0].licenseUrl,'https://creativecommons.org/publicdomain/mark/1.0/');
  assert.ok(candidates.filter(c=>!c.importable).every(c=>c.imageUrl===''));
});

test('rejects the mislabeled hatchback for the S12 notchback and keeps commercial references distinct',async()=>{
  const source=s12Upstream();
  const results=await discoverBlueprints({...s12,bodyStyle:'coupe'},source.fetcher);
  assert.deepEqual(results.filter(c=>c.importable),[]);
  assert.deepEqual(new Set(results.filter(c=>!c.importable).map(c=>c.sourceUrl)),new Set([outlines+paid,outlines+request]));
  assert.ok(results.filter(c=>!c.importable).every(c=>c.imageUrl===''));
  assert.match(results.find(c=>c.sourceUrl.endsWith(paid)).license,/commercial/i);
  assert.match(results.find(c=>c.sourceUrl.endsWith(request)).license,/request/i);
  assert.ok(source.calls.every(({url})=>![hatch,mislabeledHatch,paid,request,outlineImage].includes(url.pathname)));
  const all=await discoverBlueprints(s12,s12Upstream().fetcher);
  assert.deepEqual(all.filter(c=>c.importable).map(c=>c.sourceUrl),[outlines+hatch]);
  const sedan=await discoverBlueprints({...s12,bodyStyle:'sedan'},s12Upstream().fetcher);
  assert.deepEqual(sedan,[]);
  const legacy={provider:'Outlines',sourceUrl:outlines+mislabeledHatch,imageUrl:outlines+outlineImage,licenseUrl:cc,importable:true};
  await assert.rejects(fetchBlueprintImage(legacy,()=>assert.fail()),/hatchback/);
  const repost='/blueprints/81234/1986-nissan-200sx-s12-notchback-blueprints';
  const title='1986 Nissan 200SX S12 notchback';
  const secondListing=upstream({search:link(repost,title),pages:{[repost]:sheet(title,outlineImage)}});
  const found=await discoverBlueprints({...s12,bodyStyle:'coupe'},secondListing.fetcher);
  assert.equal(found.some(item=>item.importable),false);
  await assert.rejects(fetchBlueprintImage({...legacy,sourceUrl:outlines+repost},()=>assert.fail()),/hatchback/);
  const fallback=await discoverBlueprints({...s12,bodyStyle:'hatchback'},s12Upstream({search:new Error('unavailable')}).fetcher);
  assert.deepEqual(fallback.map(c=>[c.title,c.importable]),[['1984 Nissan Silvia S12 RS-X Hatchback',true]]);
});

test('finds generic raster offers through linked search pages and tests the primary product rights',async()=>{
  const product='/blueprints/193/1996-toyota-camry-sedan-blueprints';
  const image='/blueprints/car/toyota/camry.gif';
  const catalog=url=>url.searchParams.has('page')?link(product,'1996 Toyota Camry Sedan'):link('/search?page=2&amp;q=Toyota+Camry','2');
  const lookup=desc=>discoverBlueprints(camry,upstream({search:catalog,pages:{[product]:desc}}).fetcher);
  const [valid]=await lookup(sheet('1996 Toyota Camry Sedan',image));
  assert.equal(valid.imageUrl,outlines+image);
  const unsafe=sheet('1996 Toyota Camry Sedan',image,'https://creativecommons.org/licenses/by-nc/4.0/')+
    '<h3>Best drawings for you</h3><p>License: '+link(cc,'Creative Commons')+'</p>';
  const [blocked]=await lookup(unsafe);
  assert.equal(blocked.importable,false);
  assert.equal(blocked.imageUrl,'');
  assert.deepEqual(await lookup(sheet('1998 Chevrolet Cavalier',image)),[]);
});

test('limits and deduplicates results, preserves usable work when a provider fails and distinguishes a genuine miss',async()=>{
  const listing=Array.from({length:12},(_,index)=>commonsPage({title:'1996 Toyota Camry blueprint '+index+'.svg'}));
  const candidates=await discoverBlueprints(camry,upstream({commons:[listing[0],...listing],search:new Error('provider down')}).fetcher);
  assert.equal(candidates.length,8);
  assert.equal(new Set(candidates.map(c=>c.sourceUrl)).size,8);
  assert.deepEqual(await discoverBlueprints(camry,upstream().fetcher),[]);
  await assert.rejects(discoverBlueprints(camry,upstream({commons:new Error('down')}).fetcher),/temporarily unavailable/i);
});

test('rechecks the original file page, image and attribution before returning sanitized raster bytes',async()=>{
  const wm=commonsPage();
  const bytes=await readFile(new URL('../assets/w202-blueprint.png',import.meta.url));
  const source=upstream({commons:[wm],media:()=>file(bytes,'image/png')});
  const [candidate]=await discoverBlueprints(camry,source.fetcher);
  const preview=await fetchBlueprintImage(candidate,source.fetcher);
  assert.equal(preview.type,'image/png');
  assert.ok(preview.bytes instanceof Uint8Array);
  assert.deepEqual([...preview.bytes.slice(0,8)],[137,80,78,71,13,10,26,10]);
  const calls=source.calls.slice(-2);
  assert.equal(calls[0].url.searchParams.get('titles'),wm.title);
  assert.equal(calls[1].url.href,candidate.imageUrl);
  const altered=upstream({commons:[commonsPage({artist:'A changed credit'})],media:()=>assert.fail()});
  await assert.rejects(fetchBlueprintImage(candidate,altered.fetcher),/changed/);
  assert.equal(altered.calls.length,1);
});

test('supports reviewed single-frame source GIFs and rejects active content, oversized data and redirects',async()=>{
  const bytes=await readFile(new URL('../assets/originals/r129.gif',import.meta.url));
  const sampleGif='/blueprints/car/nissan/test-hatchback.gif';
  const sourceWith=media=>upstream({search:link(hatch,'Nissan Silvia S12 Hatchback'),pages:{[hatch]:sheet('1984 Nissan Silvia S12 RS-X Hatchback',sampleGif)},media});
  const [candidate]=await discoverBlueprints({...s12,bodyStyle:'hatchback'},sourceWith().fetcher);
  const rendered=await fetchBlueprintImage(candidate,sourceWith(()=>file(bytes,'image/gif')).fetcher);
  assert.equal(rendered.type,'image/gif');
  assert.match(new TextDecoder().decode(rendered.bytes.subarray(0,6)),/^GIF8[79]a$/);
  for (const media of [()=>file('<svg/>','image/svg+xml'),()=>file('<svg/>','image/png'),()=>file('GIF89a!','image/gif'),
    ()=>file(bytes,'image/gif',{'content-length':String(7*1024*1024)}),
    ()=>file(new Uint8Array(6*1024*1024+1),'image/gif'),
    ()=>new Response(null,{status:302,headers:{location:'https://127.0.0.1/secret.gif'}}),
    ()=>new Response(null,{status:302,headers:{location:outlines+'/blueprints/car/other/something.gif'}})]) {
    const source=sourceWith(media);
    await assert.rejects(fetchBlueprintImage(candidate,source.fetcher));
    assert.ok(source.calls.every(({url})=>url.origin===outlines && [hatch,sampleGif].includes(url.pathname)));
  }
});

test('declines restricted, external and malicious image URLs before any external download',async()=>{
  const [candidate]=await discoverBlueprints({...s12,bodyStyle:'hatchback'},s12Upstream().fetcher);
  const dangerous=['https://127.0.0.1/car.gif','https://getoutlines.com.evil.example/blueprints/car/a/b.gif',
    'https://evil.example@getoutlines.com/blueprints/car/a/b.gif','https://getoutlines.com/blueprints/car/a/a%2fb.gif',
    'http://getoutlines.com/blueprints/car/a/b.gif','https://getoutlines.com:9999/blueprints/car/a/b.gif',outlines+outlineImage+'?access=123'];
  for (const imageUrl of dangerous) {
    await assert.rejects(fetchBlueprintImage({...candidate,imageUrl},()=>assert.fail()),/reference only/);
  }
  await assert.rejects(fetchBlueprintImage({...candidate,importable:false},()=>assert.fail()),/reference only/);
  await assert.rejects(fetchBlueprintImage({...candidate,sourceUrl:'https://localhost/internal'},()=>assert.fail()),/changed/);
});
