import {cleanImage} from './api.mjs';

const bpCommons = 'https://commons.wikimedia.org';
const bpOutlines = 'https://getoutlines.com';
const bpRobot = 'APGBlueprintFinder/1.0';
const bpMetaLimit = 800 * 1024;
const bpImageLimit = 6 * 1024 * 1024;
const bpRaster = /\.(?:png|jpe?g|gif)$/i;
const bpListingPath = /^\/(blueprints|vector-drawings|requests)\/\d+\/[\w-]+\/?$/i;
const bpS12Hatch = '/blueprints/17650/1984-nissan-silvia-s12-rs-x-hatchback-blueprints';
const bpMislabeledS12Image = '/blueprints/car/nissan/nissan-s12-silvia-200sx-gazelle.gif';

// Outlines listing 7259 says “Coupe”, but the sheet shows the S12 hatchback.
export function isMislabeledS12Sheet(sourceUrl) {
  // Credits may point to the listing, its raster, or a fragment of either page.
  const url=bpUrl(typeof sourceUrl==='string' ? sourceUrl.split('#',1)[0] : sourceUrl);
  return url?.origin===bpOutlines && (/^\/blueprints\/7259(?:\/|$)/i.test(url.pathname) || url.pathname.toLowerCase()===bpMislabeledS12Image);
}

// A string from a provider can identify a file or a page, never a new origin for a fetch.
function bpUrl(value,base) {
  if (typeof value !== 'string' || !value || value.length > 1400 || /[\\\x00-\x1f]/.test(value)) return null;
  try {
    const u = new URL(value,base);
    if (u.protocol !== 'https:' || u.port || u.username || u.password || u.hash || /%(?:2f|5c|00)/i.test(u.pathname)) return null;
    return u;
  } catch { return null; }
}
function bpIsSearch(url) {
  return (url.origin === bpCommons && url.pathname === '/w/api.php') ||
    (url.origin === bpOutlines && url.pathname === '/search');
}
function bpIsRasterListing(url) {
  return url.origin === bpOutlines && /^\/blueprints\/\d+\/[\w-]+\/?$/i.test(url.pathname) && !url.search;
}
function bpIsCommonsPage(url) {
  return url.origin === bpCommons && /^\/wiki\/File:[^/]+$/i.test(url.pathname) && !url.search;
}
function bpIsArtwork(url,provider) {
  if (url.search || !bpRaster.test(url.pathname)) return false;
  if (provider === 'Outlines') return url.origin === bpOutlines && /^\/blueprints\/car\/[\w-]+\/[^/]+$/i.test(url.pathname);
  return provider === 'Wikimedia Commons' && url.origin === 'https://upload.wikimedia.org' &&
    /^\/wikipedia\/commons\/(?:thumb\/)?[a-f0-9]\/[a-f0-9]{2}\/[^/]+(?:\/[^/]+)?$/i.test(url.pathname);
}
async function bpDownload(url,fetcher,check,limit,accept) {
  const signal = AbortSignal.timeout(4500);
  const origin = url?.origin;
  for (let redirects=0; redirects<=2; redirects++) {
    if (!url || url.origin!==origin || !check(url)) throw Error('Unrecognized blueprint source.');
    const response = await fetcher(url.href,{redirect:'manual',signal,headers:{Accept:accept,'User-Agent':bpRobot}});
    if ([301,302,303,307,308].includes(response.status)) {
      const next = bpUrl(response.headers.get('location'),url.href);
      await response.body?.cancel(); url=next; continue;
    }
    const finalUrl=response.url && bpUrl(response.url);
    if (!response.ok || (response.url && (!finalUrl || finalUrl.origin!==origin || !check(finalUrl)))) {
      await response.body?.cancel(); throw Error('Blueprint source unavailable.');
    }
    if (!response.body || Number(response.headers.get('content-length') || 0)>limit) {
      await response.body?.cancel(); throw Error('Blueprint exceeds the size limit.');
    }
    const reader=response.body.getReader(), chunks=[];
    let size=0;
    while (true) {
      const {done,value}=await reader.read();
      if (done) break;
      size+=value.length;
      if (size>limit) { await reader.cancel(); throw Error('Blueprint exceeds the size limit.'); }
      chunks.push(value);
    }
    const bytes=new Uint8Array(size);
    let offset=0;
    for (const chunk of chunks) { bytes.set(chunk,offset); offset+=chunk.length; }
    return {bytes,type:(response.headers.get('content-type') || '').split(';')[0].trim().toLowerCase()};
  }
  throw Error('Blueprint source redirected too many times.');
}
async function bpMarkup(url,fetcher,check=bpIsSearch) {
  const {bytes,type}=await bpDownload(url,fetcher,check,bpMetaLimit,'text/html,application/json');
  if (!['text/html','application/xhtml+xml','application/json'].includes(type)) throw Error('Unrecognized blueprint listing.');
  return new TextDecoder().decode(bytes);
}
function bpPlain(value,max=240) {
  const entities={amp:'&',lt:'<',gt:'>',quot:'"',apos:"'",nbsp:' ',ndash:'-',mdash:'-',middot:' ',times:'×'};
  return String(value ?? '').replace(/<[^>]*>/g,' ').replace(/&(?:#(x[0-9a-f]+|\d+)|([a-z]+));/gi,(match,num,name)=>{
    if (!num) return entities[name.toLowerCase()] ?? ' ';
    const code=num[0].toLowerCase()==='x'?parseInt(num.slice(1),16):Number(num);
    return code>31 && code<=0x10ffff && !(code>=0xd800 && code<=0xdfff)?String.fromCodePoint(code):' ';
  }).replace(/\s+/g,' ').trim().slice(0,max);
}
function bpWords(value) {
  return String(value ?? '').normalize('NFKD').replace(/\p{M}/gu,'').toLowerCase()
    .replace(/([a-z])(\d)/g,'$1 $2').replace(/(\d)([a-z])/g,'$1 $2').replace(/[^\p{L}\p{N}]+/gu,' ').trim();
}
function bpHas(words,term) { return !!term && (' '+words+' ').includes(' '+bpWords(term)+' '); }
function bpIdentity(identity) {
  const make=String(identity?.make || '').trim(),model=String(identity?.model || '').trim(),chassis=String(identity?.chassis || '').trim();
  // The caller has parsed any free-form vehicle label into vehicle fields.
  if (![make,model].every(s=>s && s.length<=85 && /^[\p{L}\p{N} .&'’+-]+$/u.test(s))) return null;
  const year=Number(identity.year) || 0;
  const s12=bpWords(make)==='nissan' && ['200 sx','silvia','gazelle','s 12'].includes(bpWords(model)) &&
    (chassis ? bpWords(chassis)==='s 12' : year>=1984 && year<=1988);
  const aliases=s12?['200SX','Silvia','Gazelle']:[model];
  return {make,model,year,chassis:s12?'S12':chassis,bodyStyle:bpWords(identity.bodyStyle),aliases,s12};
}
function bpScore(car,title) {
  const words=bpWords(title);
  if (!bpHas(words,car.make)) return 0;
  const chassisMatch=bpHas(words,car.chassis);
  if (!chassisMatch && !car.aliases.some(name=>bpHas(words,name))) return 0;
  const chassisCode=car.chassis?.match(/^([a-z]{1,3})[ -]?(\d{2,3})([a-z]?)$/i);
  if (chassisCode && !chassisMatch) {
    const other=new RegExp('\\b'+chassisCode[1]+'[ -]?\\d{'+chassisCode[2].length+'}[a-z]?\\b','i');
    if (other.test(title)) return 0;
  }
  const groups=[['coupe','notchback'],['sedan','saloon'],['hatchback','liftback','fastback'],['wagon','estate'],
    ['cabriolet','convertible','roadster'],['truck','pickup'],['van','minivan'],['suv','crossover']];
  const expected=groups.find(g=>g.includes(car.bodyStyle));
  const shown=groups.filter(g=>g.some(body=>bpHas(words,body)));
  if (expected && shown.length && !shown.includes(expected)) return 0;
  const years=title.match(/\b(?:19|20)\d{2}\b/g)?.map(Number) || [];
  const range=title.match(/\b((?:19|20)\d{2})\s*[-–—/]\s*((?:19|20)\d{2}|\d{2}|present|current)\b/i);
  const rangeEnd=range && (Number(range[2].length===2 ? range[1].slice(0,2)+range[2] : range[2]) || 2100);
  const yearMatch=car.year && (years.includes(car.year) || range && car.year>=Number(range[1]) && car.year<=rangeEnd);
  if (car.year && years.length && !yearMatch && !chassisMatch) return 0;
  return 10+(chassisMatch?9:0)+(yearMatch?8:0)+(expected && shown.includes(expected)?4:0)+(bpHas(words,car.model)?3:0);
}
function bpLicense(url) {
  const u=bpUrl(String(url || '').replace(/^http:\/\//i,'https://'));
  if (!u || !['creativecommons.org','www.creativecommons.org'].includes(u.hostname) || u.search) return null;
  const cc=u.pathname.match(/^\/licenses\/(by|by-sa)\/(1\.0|2\.0|2\.5|3\.0|4\.0)\/(?:deed(?:\.[a-z-]+)?)?$/i);
  if (cc) return {license:(cc[1].toLowerCase()==='by'?'CC BY ':'CC BY-SA ')+cc[2],licenseUrl:'https://creativecommons.org/licenses/'+cc[1].toLowerCase()+'/'+cc[2]+'/'};
  const pd=u.pathname.match(/^\/publicdomain\/(zero|mark)\/1\.0\/(?:deed(?:\.[a-z-]+)?)?$/i);
  if (pd) return {license:pd[1]==='zero'?'CC0 1.0':'Public domain',licenseUrl:'https://creativecommons.org/publicdomain/'+pd[1]+'/1.0/'};
  return null;
}
function bpCommonsQuery(params) {
  const url=new URL('/w/api.php',bpCommons);
  url.search=new URLSearchParams({action:'query',format:'json',formatversion:'2',prop:'imageinfo',iiprop:'url|mime|thumbmime|size|extmetadata',
    iiurlwidth:'1280',iiextmetadatalanguage:'en',iiextmetadatafilter:'Artist|Credit|Attribution|LicenseShortName|LicenseUrl|Copyrighted|ImageDescription|Restrictions',...params});
  return url;
}
function bpCommonsItem(page,car) {
  const info=page.imageinfo?.[0], meta=info?.extmetadata || {};
  if (!info) return null;
  const title=bpPlain(page.title?.replace(/^File:/,'').replace(/\.[a-z\d]{2,5}$/i,'').replace(/_/g,' '));
  const description=bpPlain(meta.ImageDescription?.value,500);
  if (car && !bpScore(car,title+' '+description)) return null;
  const words=bpWords(title+' '+description);
  if (!/\b(?:blueprint|technical drawing|line (?:art|drawing)|orthographic|outline|silhouette|three view|four view|3 view|4 view|seitenriss|masszeichnung|dimension drawing|dessin technique)\b/.test(words)) return null;
  if (/\b(?:wiring|circuit|photograph|photographed|engine diagram|engine schematic|logo|emblem|wiring harness)\b/.test(words)) return null;
  const source=bpUrl(info.descriptionurl);
  if (!source || !bpIsCommonsPage(source)) return null;
  const author=bpPlain(meta.Attribution?.value || meta.Artist?.value || meta.Credit?.value,320);
  const label=bpPlain(meta.LicenseShortName?.value,80);
  let license=bpLicense(meta.LicenseUrl?.value);
  if (!license && !meta.LicenseUrl?.value && /^public domain$/i.test(label) && /^(false|no)$/i.test(meta.Copyrighted?.value || '')) {
    license=bpLicense('https://creativecommons.org/publicdomain/mark/1.0/');
  }
  const normalizedLabel=label.toLowerCase().replace(/[-_ ]+/g,' ').trim();
  // When both are present, the source's short license and its canonical URL must agree.
  const licenseConflict=!!(license && normalizedLabel &&
    (normalizedLabel.startsWith('cc by') || normalizedLabel.startsWith('cc0') || normalizedLabel==='public domain') &&
    normalizedLabel!==license.license.toLowerCase().replace(/-/g,' ') &&
    !(normalizedLabel==='cc0' && license.license==='CC0 1.0'));
  const unsafeRights=licenseConflict || /\b(?:nc|nd|noncommercial|no derivatives|fair use|all rights reserved)\b/i.test(label) || !!bpPlain(meta.Restrictions?.value);
  const thumb=bpUrl(info.thumburl), original=bpUrl(info.url);
  const images=[thumb,original].filter(u=>u && bpIsArtwork(u,'Wikimedia Commons'));
  const image=images[0]; // An original SVG is never passed to a browser or accepted for storage.
  const importable=!!license && !unsafeRights && !!image && (!!author || /^CC0|^Public domain/.test(license.license));
  return {title,provider:'Wikimedia Commons',sourceUrl:source.href,imageUrl:importable?image.href:'',
    license:importable?license.license:(label || 'Check source terms'),licenseUrl:license?.licenseUrl || '',
    credit:author || 'Wikimedia Commons',importable};
}
async function bpSearchCommons(car,fetcher) {
  const identifiers=car.s12?'("200SX" OR "Silvia" OR "Gazelle")':'"'+car.model+'"';
  const search='"'+car.make+'" '+identifiers+' (blueprint OR drawing OR orthographic OR silhouette OR outline)';
  const url=bpCommonsQuery({generator:'search',gsrnamespace:'6',gsrlimit:'8',gsrsearch:search});
  const data=JSON.parse(await bpMarkup(url,fetcher));
  if (data.error || (!data.query && !Object.hasOwn(data,'batchcomplete'))) throw Error('Wikimedia lookup unavailable.');
  return (data.query?.pages || []).map(p=>bpCommonsItem(p,car)).filter(Boolean);
}
function bpAttr(tag,name) {
  const match=tag.match(new RegExp('\\s'+name+'\\s*=\\s*(?:"([^"]*)"|\'([^\']*)\'|([^\\s>]+))','i'));
  return match ? (match[1] ?? match[2] ?? match[3]).replace(/&amp;/gi,'&') : '';
}
function bpAnchors(html) {
  const links=[];
  for (const match of html.matchAll(/<a\b([^>]{0,4096})>([\s\S]{0,6000}?)<\/a\s*>/gi)) {
    const href=bpAttr(' '+match[1],'href'), url=bpUrl(href,bpOutlines);
    if (url) links.push({url,title:bpPlain(match[2]) || bpPlain(bpAttr(' '+match[1],'title')),start:match.index});
  }
  return links;
}
function bpOutlineRef(url,title) {
  const type=url.pathname.split('/')[1];
  const commercial=/\bcustom order\b|\bpre[ -]?order\b/i.test(title)?'Custom vector order':'Commercial vector listing';
  const terms={blueprints:'Check source terms','vector-drawings':commercial,requests:'Custom artwork request'};
  return {title,sourceUrl:url.href,imageUrl:'',provider:'Outlines',license:terms[type],licenseUrl:'',credit:'Outlines',importable:false};
}
async function bpOutlineDetails(ref,fetcher) {
  const html=await bpMarkup(new URL(ref.sourceUrl),fetcher,bpIsRasterListing);
  const headingMatch=html.match(/<h1\b[^>]*>([\s\S]{1,400}?)<\/h1>/i);
  if (!headingMatch) return ref;
  const heading=bpPlain(headingMatch[1]).replace(/\s+blueprints?(?: free)?\s*$/i,'');
  const afterHeading=html.slice(headingMatch.index+headingMatch[0].length);
  const end=afterHeading.search(/<h[2-5]\b[^>]*>\s*(?:request this blueprint|best drawings|related sets|related drawings)/i);
  const product=end<0?afterHeading:afterHeading.slice(0,end);
  const links=bpAnchors(product);
  const rightsLink=links.find(({url,start})=>bpLicense(url.href) && /\blicen[sc]e\s*:\s*$/i.test(bpPlain(product.slice(Math.max(0,start-180),start))));
  const rights=rightsLink && bpLicense(rightsLink.url.href);
  const artwork=links.find(link=>bpIsArtwork(link.url,'Outlines'))?.url;
  if(isMislabeledS12Sheet(artwork?.href))return {...ref,title:'Nissan S12 hatchback (mislabeled by source)'};
  if (!rights || !artwork || !heading || !/\bRASTER\b/i.test(bpPlain(product,100000))) return {...ref,title:heading || ref.title};
  const byline=product.match(/\b(?:author|artist|illustrator|attribution)\s*:\s*(?:<\/(?:strong|span|dt|th|td)>\s*)*(?:<(?:dd|td|span|a)\b[^>]*>\s*)*([^<>]{1,220})/i);
  const artist=bpPlain(byline?.[1]);
  return {...ref,title:heading,...rights,credit:artist?artist+' via Outlines':'Outlines',imageUrl:artwork.href,importable:true};
}
async function bpSearchOutlines(car,fetcher) {
  const lookup=new URL('/search',bpOutlines);
  lookup.searchParams.set('q',car.make+' '+car.model);
  const options=new Map();
  function remember(url,title) {
    if (!url || url.origin!==bpOutlines || !bpListingPath.test(url.pathname) || url.search || isMislabeledS12Sheet(url.href) || options.has(url.href)) return;
    const score=bpScore(car,title);
    if (score) options.set(url.href,{score,ref:bpOutlineRef(url,title)});
  }
  if (car.s12) remember(new URL(bpS12Hatch,bpOutlines),'1984 Nissan Silvia S12 RS-X Hatchback');
  let html;
  try { html=await bpMarkup(lookup,fetcher); }
  catch (error) { if (!options.size) throw error; }
  if (html) {
    const read=html=>{
      for (const {url,title} of bpAnchors(html)) {
        const slug=url.pathname.split('/').filter(Boolean).at(-1)?.replace(/((?:19|20)\d{2})-((?:19|20)\d{2}|present)\b/i,'$1–$2').replace(/-/g,' ').replace(/\b(?:blueprints|drawings)\s*$/i,'').trim();
        remember(url,title && bpScore(car,title) ? title : slug || '');
      }
    };
    read(html);
    if (![...options.values()].some(row=>bpIsRasterListing(new URL(row.ref.sourceUrl)))) {
      // The general search often puts vector-only offers first; free raster items follow.
      const next=bpAnchors(html).map(a=>a.url).filter(u=>u.origin===bpOutlines && u.pathname==='/search' && u.searchParams.get('q')===lookup.searchParams.get('q') && /^[2-9]$/.test(u.searchParams.get('page')));
      const additional=[...new Set(next.map(u=>u.href))].slice(0,2);
      const results=await Promise.allSettled(additional.map(u=>bpMarkup(new URL(u),fetcher)));
      for(const result of results) if(result.status==='fulfilled') read(result.value);
    }
  }
  const ranked=[...options.values()].sort((a,b)=>b.score-a.score).map(row=>row.ref);
  const raster=ranked.filter(r=>bpIsRasterListing(new URL(r.sourceUrl))).slice(0,4);
  const detail=await Promise.allSettled(raster.map(r=>bpOutlineDetails(r,fetcher)));
  const items=detail.map((r,i)=>r.status==='fulfilled'?r.value:raster[i]).filter(item=>bpScore(car,item.title));
  return items.concat(ranked.filter(r=>!bpIsRasterListing(new URL(r.sourceUrl))).slice(0,3));
}
export async function discoverBlueprints(identity,fetcher=fetch) {
  const car=bpIdentity(identity);
  if (!car) return [];
  const providers=await Promise.allSettled([bpSearchCommons(car,fetcher),bpSearchOutlines(car,fetcher)]);
  const results=providers.flatMap(result=>result.status==='fulfilled'?result.value:[]);
  if (!results.length && providers.some(result=>result.status==='rejected')) throw Error('A blueprint source is temporarily unavailable. Try the lookup again.');
  results.sort((a,b)=>Number(b.importable)-Number(a.importable) || bpScore(car,b.title)-bpScore(car,a.title) || a.title.localeCompare(b.title));
  return [...new Map(results.map(item=>[item.sourceUrl,item])).values()].slice(0,8);
}
function bpSingleGif(bytes) {
  if (bytes.length<14 || !['GIF87a','GIF89a'].includes(new TextDecoder().decode(bytes.subarray(0,6)))) throw Error('Invalid GIF sheet.');
  const u16=at=>bytes[at] | bytes[at+1]<<8;
  const width=u16(6),height=u16(8);
  if (!width || !height || width>12000 || height>12000 || width*height>40000000) throw Error('Invalid GIF dimensions.');
  const table=packed=>packed & 128 ? 3*(2 << (packed & 7)) : 0;
  let i=13+table(bytes[10]), images=0;
  while(i<bytes.length) {
    const block=bytes[i++];
    if(block===59 && images===1) return bytes.slice(0,i);
    if(block===44) {
      if(++images>1 || i+10>bytes.length || !u16(i+4) || !u16(i+6) || u16(i)+u16(i+4)>width || u16(i+2)+u16(i+6)>height) break;
      i+=9+table(bytes[i+8])+1;
    } else if(block===33 && i<bytes.length) i++;
    else break;
    while(i<bytes.length && bytes[i]) i+=1+bytes[i];
    if(i>=bytes.length) break;
    i++;
  }
  throw Error('Choose a single-frame GIF sheet.');
}
export async function fetchBlueprintImage(candidate,fetcher=fetch) {
  const page=bpUrl(candidate?.sourceUrl), image=bpUrl(candidate?.imageUrl);
  if (!candidate?.importable || !page || !image || !bpIsArtwork(image,candidate.provider) || !bpLicense(candidate.licenseUrl)) throw Error('This source is for reference only.');
  if (isMislabeledS12Sheet(page.href) || isMislabeledS12Sheet(image.href)) throw Error('This listing depicts a hatchback. Run the lookup again.');
  let live;
  if (candidate.provider==='Outlines' && bpIsRasterListing(page)) {
    live=await bpOutlineDetails(bpOutlineRef(page,candidate.title),fetcher);
  } else if (candidate.provider==='Wikimedia Commons' && bpIsCommonsPage(page)) {
    const title=decodeURIComponent(page.pathname.slice('/wiki/'.length)).replace(/_/g,' ');
    const data=JSON.parse(await bpMarkup(bpCommonsQuery({titles:title}),fetcher));
    const match=data.query?.pages?.[0];
    live=match && bpCommonsItem(match);
  }
  if (!live?.importable || live.sourceUrl!==page.href || live.imageUrl!==image.href || live.licenseUrl!==candidate.licenseUrl || live.credit!==candidate.credit || live.title!==candidate.title) throw Error('Source or attribution changed. Run the lookup again.');
  const {bytes,type}=await bpDownload(image,fetcher,u=>bpIsArtwork(u,candidate.provider) && u.pathname===image.pathname,bpImageLimit,'image/png,image/jpeg,image/gif');
  if (type==='image/gif') return {bytes:bpSingleGif(bytes),type};
  if (!['image/png','image/jpeg'].includes(type)) throw Error('A raster blueprint is required.');
  return {bytes:cleanImage(bytes,type),type};
}
