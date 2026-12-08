function blueprintLookupMessage(vehicle) {
  if (vehicle.blueprint_lookup?.needsBodyStyle) {
    return 'Which body style is this S12? Choose Hatchback / liftback if the rear glass lifts with the hatch, or Coupe / notchback if it has a separate trunk.';
  }
  const status=vehicle.blueprint_lookup?.status;
  const identity=vehicle.blueprint_lookup?.identity;
  if(identity?.chassis==='S12' && identity.bodyStyle==='coupe') {
    const explanation={
      queued:'The S12 notchback drawing is queued for lookup.',
      searching:'APG is checking sources for the S12 notchback drawing.',
      review:'The S12 notchback drawing is awaiting staff review.',
      unavailable:'APG has not found a verified S12 notchback drawing yet.'
    }[status];
    if(explanation)return explanation+' The general diagram is shown for now.';
  }
  return ({
    needs_generation_review:'The model year and chassis generation conflict. Confirm the vehicle details before choosing a drawing.',
    needs_details:'A few more vehicle details will help APG match the drawing.',
    queued:'Blueprint lookup queued.',
    searching:'APG is looking for a matching blueprint.',
    review:'APG is reviewing possible blueprints for this vehicle.',
    unavailable:'APG has not found a matching blueprint yet.'
  })[status] || '';
}
function blueprintDetailsCard(vehicle,onSave,{staff=false}={}) {
  if(!vehicle || (!staff && blueprintFor(vehicle)))return null;
  const {el,button}=APGWorkMap;
  const wrap=el('section','bp-identification');
  wrap.setAttribute('aria-label','Blueprint match');
  const status=blueprintLookupMessage(vehicle);
  if(status && (!staff || !vehicle.blueprint_key || vehicle.blueprint_lookup?.status==='needs_generation_review'))wrap.append(el('p','bp-lookup-status',status));
  const needsBody=vehicle.blueprint_lookup?.needsBodyStyle===true;
  const details=el('details'), summary=el('summary','',needsBody?'Confirm the S12 body style':staff?'Edit vehicle details':'Identify this vehicle');
  if(needsBody) details.open=true;
  const form=el('form','bp-details-form'); const grid=el('div','bp-details-grid');
  const identity=vehicle.blueprint_lookup?.identity || (staff && vehicle.blueprint_identity) || {};
  const field=(name,control)=>{
    const label=el('label','',name);
    label.append(control); grid.append(label); return control;
  };
  const year=field('Model year',el('input')); year.type='number'; year.min='1886'; year.max='2100'; year.inputMode='numeric'; year.required=true;
  year.value=vehicle.year || identity.year || (vehicle.label || '').match(/\b(?:19|20)\d{2}\b/)?.[0] || '';
  const make=field('Make',el('input')); make.maxLength=100; make.required=true; make.value=vehicle.make || identity.make || '';
  const model=field('Model',el('input')); model.maxLength=100; model.required=true; model.value=vehicle.model || identity.model || '';
  const body=field('Body style',el('select'));
  for(const [value,name] of Object.entries({unknown:'Choose if known',coupe:'Coupe / notchback',hatchback:'Hatchback / liftback',sedan:'Sedan',wagon:'Wagon',roadster:'Roadster / convertible',suv:'SUV',truck:'Truck',van:'Van'})){
    const option=el('option','',name);option.value=value;body.append(option);
  }
  body.value=vehicle.body_style && vehicle.body_style!=='unknown' ? vehicle.body_style : identity.bodyStyle || 'unknown';
  const save=button('bp-save','Save vehicle details'); save.type='submit';
  const result=el('p','bp-lookup-status'); result.setAttribute('role','status');
  const originalYear=Number(year.value),originalMake=make.value.trim().toLowerCase(),originalModel=model.value.trim().toLowerCase();
  let pending=false;
  form.onsubmit=async event=>{
    event.preventDefault();
    if(pending) return;
    const sameVehicle=Number(year.value)===originalYear && make.value.trim().toLowerCase()===originalMake && model.value.trim().toLowerCase()===originalModel;
    if(needsBody && sameVehicle && !['coupe','hatchback'].includes(body.value)) {
      result.textContent='Choose Coupe / notchback or Hatchback / liftback to match this S12.';
      body.focus();
      return;
    }
    pending=true; save.disabled=true; result.textContent='Saving…';
    try {
      await onSave({year:Number(year.value),make:make.value.trim(),model:model.value.trim(),bodyStyle:body.value,
        ...(staff?{expectedBlueprintRevision:vehicle.blueprint_revision || 0}:{})});
      result.textContent='Vehicle details saved.';
    } catch(error) {result.textContent=error.message || 'Could not save vehicle details.';}
    finally {pending=false;save.disabled=false;}
  };
  form.append(grid,save,result); details.append(summary,form); wrap.append(details);
  return wrap;
}

function staffBlueprintPicker(vehicle,loadPage,onSave) {
  const {el,button,diagram,angleControls}=APGWorkMap;
  const current=vehicle.blueprint_key || '';
  const automatic=current ? vehicle.automatic_blueprint : blueprintFor(vehicle);
  const catalog=new Map();
  if(current && current!=='schematic' && vehicle.blueprint)catalog.set(current,vehicle.blueprint);
  const root=el('section','bp-picker');
  root.setAttribute('aria-label','Vehicle blueprint assignment');
  const heading=el('h3','','Vehicle blueprint');
  const caption=key=>key==='schematic'?'General diagram':catalog.get(key)?.caption || key;
  const currentLabel=current?caption(current):'Automatic · '+(automatic?.caption || 'General diagram');
  const applied=el('p','bp-current','Currently applied: '+currentLabel);
  const toggle=button('bp-open','Choose blueprint');
  const panel=el('div','bp-picker-panel');panel.hidden=true;panel.id='bp-chooser-'+vehicle.id;
  toggle.setAttribute('aria-controls',panel.id);toggle.setAttribute('aria-expanded','false');
  const searchLabel=el('label','','Find a drawing');
  const search=el('input','bp-art-search');search.type='search';search.placeholder='Make, model or chassis';
  searchLabel.append(search);
  const menuLabel=el('label','','Drawing for this vehicle');
  const menu=el('select','bp-art-choice');menuLabel.append(menu);
  const libraryStatus=el('p','bp-picker-message');libraryStatus.setAttribute('role','status');
  const retry=button('bp-retry','Retry library');retry.hidden=true;
  const preview=el('div','wm bp-preview');
  const previewTitle=el('p','bp-preview-title'),angleHost=el('div');
  const canvas=diagram();
  preview.append(previewTitle,angleHost,canvas.frame,canvas.credit);
  const apply=button('bp-apply','Save to this vehicle');
  const saveStatus=el('p','bp-picker-message');saveStatus.setAttribute('role','status');
  panel.append(searchLabel,menuLabel,libraryStatus,retry,preview,apply,saveStatus);
  const models=el('a','bp-model-library','Browse 3D models');
  models.href='/artwork#car-models';
  root.append(heading,applied,toggle,panel,models);
  let chosen=current, offset=0,loading=false,pending=false;
  const isNotchback=vehicle.blueprint_lookup?.identity?.chassis==='S12' && vehicle.blueprint_lookup.identity.bodyStyle==='coupe';
  function options() {
    const query=search.value.trim().toLowerCase();
    menu.replaceChildren();
    function offer(key,label,disabled=false) {
      const option=el('option','',label);option.value=key;option.disabled=disabled;menu.append(option);
    }
    offer('','Automatic match');offer('schematic','General diagram');
    let found=0;
    for(const [key,art] of catalog) {
      const searchable=[key,art.caption,art.variant,art.alt].filter(Boolean).join(' ').toLowerCase();
      if(!query || query.split(/\s+/).every(term=>searchable.includes(term)))found++;
      else if(key!==chosen)continue;
      const mismatch=key==='s12-hatch' && isNotchback;
      offer(key,caption(key)+(mismatch?' · hatchback only':''),mismatch);
    }
    menu.value=chosen;
    if(loading)libraryStatus.textContent='Loading published drawings…';
    else if(query && !found)libraryStatus.textContent='No published drawings match this search.';
    else libraryStatus.textContent='';
  }
  function showPreview() {
    const art=chosen===''?automatic:chosen==='schematic'?null:catalog.get(chosen);
    const views=Object.keys(blueprintViewNames).filter(view=>art?.views?.[view]?.src);
    if(!views.length)views.push('side');
    const choices=views.map(view=>({id:view,view,label:blueprintViewNames[view],generic:!art}));
    previewTitle.textContent=chosen===''?'Automatic preview · '+(art?.caption || 'General diagram'):caption(chosen);
    const controls=angleControls(choices,show);
    function show(choice) {
      controls.select(choice);
      const view=art?.views?.[choice.view];
      canvas.show({...choice,...view,reference:art || null,drawing:art?.key || 'schematic',
        caption:art?.caption || 'General side-view diagram',alt:(art?.caption || 'General diagram')+' · '+choice.label+' view'});
    }
    angleHost.replaceChildren(controls.controls);show(choices[0]);
    apply.disabled=pending || chosen===current;
  }
  async function pages() {
    if(loading || offset===null)return;
    loading=true;retry.hidden=true;options();
    try {
      while(offset!==null && !panel.hidden) {
        const page=await loadPage(offset);
        for(const art of page.blueprints)if(art.key && art.views)catalog.set(art.key,art);
        const next=page.nextOffset;
        if(next!==null && (!Number.isSafeInteger(next)||next<=offset))throw Error('The library could not load the next page.');
        offset=next;options();
      }
      loading=false;options();
    } catch(error) {
      loading=false;libraryStatus.textContent='Could not load the drawing library. '+(error.message || 'Try again.');
      retry.hidden=false;
    }
  }
  toggle.onclick=async()=>{
    panel.hidden=!panel.hidden;toggle.setAttribute('aria-expanded',String(!panel.hidden));
    if(!panel.hidden){options();showPreview();await pages();}
  };
  search.oninput=options;
  menu.onchange=()=>{chosen=menu.value;saveStatus.textContent='';showPreview();};
  retry.onclick=pages;
  apply.onclick=async()=>{
    if(pending || chosen===current)return;
    pending=true;apply.disabled=true;menu.disabled=true;
    saveStatus.textContent='Saving blueprint…';
    try {
      await onSave({blueprintKey:chosen,expectedBlueprintRevision:vehicle.blueprint_revision || 0});
      saveStatus.textContent='Blueprint saved.';
    } catch(error) {
      saveStatus.textContent=error.message || 'Could not save the blueprint. Try again.';
    } finally {
      pending=false;menu.disabled=false;apply.disabled=chosen===current;
    }
  };
  return root;
}
