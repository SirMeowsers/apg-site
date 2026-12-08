const angles = ['side', 'front', 'rear', 'top'];
const angleName = angle => angle.charAt(0).toUpperCase() + angle.slice(1);
export const W202_FULL_SHEET = '/assets/w202-c280-dimensions-full-sheet.png';
export const W210_FULL_SHEET = '/assets/w210-full-sheet.png';

const vehicleNames = {
  r129: 'Mercedes-Benz SL (R129)',
  w140: 'Mercedes-Benz S-Class (W140)',
  w202: 'W202 sedan · earlier side drawing',
  'w202-user-four-view': 'W202 sedan · alternate four-view drawing',
  w210: 'Mercedes-Benz E-Class (W210)',
  w203: 'Mercedes-Benz C-Class (W203)',
  r170: 'Mercedes-Benz SLK (R170)',
  econoline: 'Ford Econoline',
  's12-hatch': 'Nissan Silvia / 200SX (S12) hatchback'
};

function html(value) {
  return String(value ?? '').replace(/[&<>"']/g, character => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  })[character]);
}

function externalUrl(value) {
  if (!value) return '';
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && !url.username && !url.password ? url.href : '';
  } catch { return ''; }
}

function link(url, label) {
  return url ? '<a href="'+html(url)+'" rel="external noreferrer">'+html(label)+'</a>' : html(label);
}

function attribution(record) {
  const links = [link(record.sourceUrl,record.credit), link(record.licenseUrl,record.license)];
  if (record.originalUrl) links.push(link(record.originalUrl,'Original sheet'));
  return '<p class="bp-source-title">'+html(record.sourceTitle)+'</p><p class="bp-credit-links">'+links.filter(Boolean).join(' · ')+'</p>' +
    [record.changes,record.angleChanges,record.notice].filter(Boolean).map(note=>'<p>'+html(note)+'</p>').join('');
}

function viewLinks(record, thumbnails) {
  return Object.entries(record.views).map(([angle,view], index)=>{
    const name = angleName(angle);
    const thumb = thumbnails ? '<span class="bp-thumb"><img src="'+html(view.src)+'" alt="" loading="lazy"'+(view.mirror?' class="bp-mirror"':'')+'></span>' : '';
    return '<a href="'+html(view.src)+'" data-view="'+angle+'"'+(thumbnails && !index?' aria-current="true"':'')+'>'+thumb+'<span>'+name+'</span></a>';
  }).join('');
}

export function buildBlueprintGallery(template, manifest, viewsByKey) {
  const records = manifest.map(item=>{
    const views = {};
    for (const angle of angles) {
      const raw = viewsByKey[item.key]?.[angle];
      if (!raw || !/^\/assets\/[\w-]+\.png$/.test(raw.src)) continue;
      views[angle] = {src:raw.src,mirror:angle==='side' && raw.mirror===true};
    }
    if (!Object.keys(views).length) throw new Error('Missing gallery views for '+item.key);
    const sourceUrl = externalUrl(item.source);
    const angleChanges = Object.keys(views).length > 1 && !/\bPNGs?\b/i.test(item.changes)
      ? 'APG saved the cropped views as PNG files.' : '';
    return {
      key:item.key, caption:vehicleNames[item.key] || item.title, variant:item.variant || '',
      sourceTitle:item.title,sourceUrl,credit:sourceUrl ? item.provider : item.source,
      license:item.license,licenseUrl:externalUrl(item.licenseUrl),originalUrl:externalUrl(item.download),
      changes:item.changes,notice:item.notice,views,angleChanges,
      fullSheet:({w210:W210_FULL_SHEET,w202:W202_FULL_SHEET,'w202-c280-dimensions':W202_FULL_SHEET,'w202-user-four-view':'/assets/w202-full-sheet.png'})[item.key] || '',
      sheetLabel:item.key==='w202' ? 'Open W202 four-view reference' : 'Open full sheet'
    };
  });
  if (!records.length) throw new Error('Missing blueprint gallery catalog');
  const first = records[0];
  const [firstAngle,firstView] = Object.entries(first.views)[0];
  const models = records.map((record,index)=>{
    const count=Object.keys(record.views).length;
    return '<li><a href="#blueprint-'+html(record.key)+'" data-model="'+html(record.key)+'"'+(!index?' aria-current="page"':'')+'>'+
      '<span>'+html(record.caption)+'</span><small>'+count+(count===1?' view':' views')+'</small></a></li>';
  }).join('');
  const simple = records.map(record=>'<section id="blueprint-'+html(record.key)+'"><h2>'+html(record.caption)+'</h2><p>'+html(record.variant)+'</p>'+
    '<nav class="bp-simple-views" aria-label="Available angles">'+viewLinks(record,false)+'</nav>'+
    (record.fullSheet?'<p><a href="'+html(record.fullSheet)+'">'+html(record.sheetLabel)+'</a></p>':'')+attribution(record)+'</section>').join('');
  const replacements = {
    '<!-- bp-models -->':models,
    '<!-- bp-options -->':records.map(record=>'<option value="'+html(record.key)+'">'+html(record.caption)+'</option>').join(''),
    '<!-- bp-caption -->':html(first.caption), '<!-- bp-variant -->':html(first.variant),
    '<!-- bp-image -->':'<img id="bp-image" src="'+html(firstView.src)+'" alt="'+html(first.caption)+' · '+angleName(firstAngle)+' view"'+(firstView.mirror?' class="bp-mirror"':'')+'>',
    '<!-- bp-view-name -->':angleName(firstAngle)+' view','<!-- bp-first-src -->':html(firstView.src),
    '<!-- bp-thumbnails -->':viewLinks(first,true),'<!-- bp-credits -->':attribution(first),
    '<!-- bp-simple -->':simple,
    '<!-- bp-json -->':JSON.stringify(records).replace(/[<>&\u2028\u2029]/g,char=>'\\u'+char.charCodeAt(0).toString(16).padStart(4,'0'))
  };
  return template.replace(/<!-- bp-[\w-]+ -->/g, marker=>{
    if (!Object.hasOwn(replacements,marker)) throw new Error('Unknown gallery placeholder '+marker);
    return replacements[marker];
  });
}
