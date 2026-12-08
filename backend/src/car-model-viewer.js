function carModelLabel(model) {
  const label=model.label;
  const extra=[model.year,model.variant].filter(value=>value && !label.toLowerCase().includes(String(value).toLowerCase()));
  return [label,...extra].join(' · ');
}

let carPreviewWebGL;
function canUseCarWebGL() {
  if(carPreviewWebGL===undefined){
    const canvas=document.createElement('canvas');
    const gl=canvas.getContext('webgl2');
    carPreviewWebGL=Boolean(gl);
    gl?.getExtension('WEBGL_lose_context')?.loseContext();
  }
  return carPreviewWebGL;
}

// Models load only after the visitor opens a preview. Replacing the card
// disconnects its model-viewer and prevents a pending import from mounting it.
function carModelCard(model,{paint=null,paintEnabled=false}={}) {
  const el=(tag,text)=>{
    const node=document.createElement(tag);
    if(text)node.textContent=text;
    return node;
  };
  let disposed=false, pending=null, nativePaint, canvasPaint, renderer=null;
  const paintSpec=paintEnabled ? auditedCarPaint(model) : null;
  const briefing=()=>renderer==='software' ? 'Geometry preview · Drag to rotate or use the arrow keys.' : '';
  function updatePaint() {
    if(disposed || !renderer)return;
    let applied=false;
    try {applied=Boolean((nativePaint || canvasPaint)?.(paint));}catch{}
    const baseline=briefing();
    const note=paintSpec && paint ? (applied ? 'Vehicle paint preview · Approximate body color; original GLB unchanged.' : 'Vehicle paint could not be shown; original model colors are displayed.') : '';
    status.textContent=[baseline,note].filter(Boolean).join(' ');
  }
  const card=el('article');
  card.className='car-model-card';
  const label=carModelLabel(model);
  const title=el('h3',label);
  const stage=el('div');
  const launch=el('button','Open 3D preview');
  launch.type='button';
  launch.setAttribute('aria-label','Open 3D preview of '+label);
  const status=el('p');
  status.className='car-model-status';
  status.setAttribute('role','status');

  function failed() {
    if(disposed)return;
    stage.replaceChildren(launch);
    launch.disabled=false;
    status.textContent='The preview could not load. Try again or download the GLB.';
  }
  async function softwarePreview(){
    if(disposed || pending)return;
    const controller=new AbortController();
    pending=controller;
    status.textContent='Loading geometry preview…';
    try{
      const response=await fetch(model.previewSrc || model.src,{signal:controller.signal});
      if(!response.ok)throw Error('Model unavailable');
      const buffer=await response.arrayBuffer();
      if(disposed)return;
      const geometry=softwareCarGeometry(buffer,paintSpec);
      const canvas=softwareCarCanvas(geometry,label);
      stage.replaceChildren(canvas);
      nativePaint=null; canvasPaint=canvas.setCarPaint;renderer='software';updatePaint();
      canvas.focus();
    }catch{failed();}
    finally{pending=null;}
  }
  launch.onclick=async()=>{
    launch.disabled=true;
    status.textContent='Loading 3D model…';
    try {
      if(!canUseCarWebGL()){await softwarePreview();return;}
      await import('/assets/model-viewer-4.1.0.min.js');
      if(disposed)return;
      const viewer=el('model-viewer');
      if(typeof viewer.getCameraOrbit!=='function'){await softwarePreview();return;}
      viewer.setAttribute('alt',label+' exterior model');
      viewer.setAttribute('camera-controls','');
      viewer.setAttribute('shadow-intensity','0.7');
      viewer.addEventListener('load',()=>{
        if(disposed || renderer==='software')return;
        renderer='native';
        if(paintSpec)try{nativePaint=carPaintForViewer(viewer,paintSpec);}catch{}
        updatePaint();
      },{once:true});
      viewer.addEventListener('error',softwarePreview,{once:true});
      viewer.setAttribute('src',model.previewSrc || model.src);
      stage.replaceChildren(viewer);
      viewer.focus();
    }catch{await softwarePreview();}
  };

  stage.append(launch);
  const details=el('div');
  details.className='car-model-credit';
  const source=el('a',model.credit);
  source.href=model.sourceUrl;
  const license=el(model.licenseUrl?'a':'span',model.license);
  if(model.licenseUrl)license.href=model.licenseUrl;
  const download=el('a','Download GLB');
  download.href=model.src;
  download.download=model.id+'.glb';
  download.setAttribute('aria-label','Download '+label+' as GLB');
  details.append(source,license,download);
  card.append(title,stage,status,details);
  if(model.originalTitle || model.modifications || model.variantNote || model.creditUrl || model.archive) {
    const notes=el('div');
    notes.className='car-model-provenance';
    if(model.originalTitle)notes.append(el('p','Source title · '+model.originalTitle));
    if(model.variantNote)notes.append(el('p',model.variantNote));
    if(model.creditUrl){
      const credit=el('a','Additional source credits');
      credit.href=model.creditUrl;
      notes.append(credit);
    }
    if(model.modifications)notes.append(el('p',model.modifications));
    if(model.archive){
      const archive=el(model.archiveUrl?'a':'span',model.archive);
      if(model.archiveUrl)archive.href=model.archiveUrl;
      notes.append(archive);
    }
    card.append(notes);
  }
  card.setCarPaint=next=>{paint=next;updatePaint();};
  card.disposeModel=()=>{disposed=true;pending?.abort();stage.replaceChildren();};
  return card;
}

function carModelBrowser(models,{searchable=false,vehicle=null,paintEnabled=false}={}) {
  const root=document.createElement('section');
  root.className='car-model-browser';
  root.setAttribute('aria-label','3D model references');
  if(vehicle) {
    const heading=document.createElement('h2');
    heading.textContent='Related 3D models';
    const context=document.createElement('p');
    context.className='car-model-context';
    const identity=[vehicle.year,vehicle.make,vehicle.model].filter(Boolean).join(' ');
    context.textContent=identity && vehicle.make && vehicle.model ? identity : vehicle.label || identity;
    root.append(heading,context);
  }
  const tools=document.createElement('div');
  tools.className='car-model-tools';
  const result=document.createElement('p');
  result.className='car-model-status';
  result.setAttribute('role','status');
  const search=document.createElement('input');
  search.type='search';
  search.placeholder='Make, model or chassis';
  const choose=document.createElement('select');
  const more=document.createElement('button');
  more.type='button';
  more.textContent='Show more models';
  const view=document.createElement('div');
  let active=null,card=null,found=models,limit=50,paint=null;
  const labelCounts=new Map();
  for(const model of models){
    const text=carModelLabel(model);
    labelCounts.set(text,(labelCounts.get(text)||0)+1);
  }

  function field(caption,control) {
    const label=document.createElement('label');
    label.textContent=caption;
    label.append(control);
    return label;
  }
  function show(model) {
    if(active===model)return;
    card?.disposeModel();
    active=model;
    card=model?carModelCard(model,{paint,paintEnabled}):null;
    view.replaceChildren(...(card?[card]:[]));
  }
  function options() {
    const visible=found.slice(0,limit);
    const selected=visible.includes(active)?active:visible[0];
    choose.replaceChildren();
    for(const model of visible) {
      const row=document.createElement('option');
      const label=carModelLabel(model);
      row.textContent=labelCounts.get(label)>1 ? label+' · '+model.credit : label;
      row.value=model.id;
      choose.append(row);
    }
    choose.disabled=!visible.length;
    choose.value=selected?.id || '';
    more.hidden=visible.length>=found.length;
    result.textContent=!found.length?'No models match this search.':
      found.length>visible.length?'Showing '+visible.length+' of '+found.length+' models.':'';
    show(selected);
  }
  const searchWords=value=>value.normalize('NFKD').replace(/[\u0300-\u036f]/g,'').toLowerCase();
  search.oninput=()=>{
    const terms=searchWords(search.value.trim()).split(/\s+/);
    found=models.filter(model=>{
      const text=searchWords([carModelLabel(model),model.make,model.model,model.chassis,model.id].filter(Boolean).join(' '));
      const compact=text.replace(/[^a-z0-9]+/g,'');
      return terms.every(term=>text.includes(term) || (term.length>=2 && compact.includes(term)));
    });
    limit=50;
    options();
  };
  choose.onchange=()=>show(found.find(model=>model.id===choose.value));
  more.onclick=()=>{limit+=50;options();};
  if(searchable)tools.append(field('Search 3D models',search));
  if(searchable || models.length>1)tools.append(field('3D model',choose),more,result);
  root.append(tools,view);
  options();
  root.setCarPaint=next=>{paint=next;card?.setCarPaint(next);};
  root.disposeModels=()=>card?.disposeModel();
  return root;
}
