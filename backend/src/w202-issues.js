const w202IssueSymbols = Object.freeze({
  dent: {label:'Dent',path:'M3 6h5c1 0 2 1 3 3s2 3 3 3 2-1 3-3 2-3 4-3 M3 16h18 M8 20h8'},
  scratch: {label:'Scratch',path:'m5 16 8-11-3 9 8-6-5 12 M4 20l2-2'},
  leak: {label:'Leak',path:'M12 2c-2 4-7 8-7 12a7 7 0 1 0 14 0c0-4-5-8-7-12z M9 15c0 2 1 3 3 3'},
  rust: {label:'Rust',path:'m4 5 4-2 4 2 4-1 4 4 1 5-3 2-1 4-5 2-4-3-4 1-2-5 2-3z M7 9h1m4-2h1m3 5h1m-7 1h1m1 4h1'},
  cracked: {label:'Crack',path:'M3 6h18v13H3z M12 6l-3 5 4 1-3 7 M13 12l4-3'},
  electrical_fault: {label:'Electrical fault',path:'m13 2-8 12h6l-1 8 9-13h-7z'}
});

function createW202Issues({pins=[],savePin,removePin,editable=false}) {
  const symbols={...workMapParts,...w202IssueSymbols};
  const make=APGWorkMap.el;
  const btn=(cls,text)=>{const b=make('button',cls,text); b.type='button'; return b;};
  const controls=make('section','w202-issues'),heading=make('h3','','Vehicle issues');
  const tools=make('div','w202-issue-tools'),list=make('ul','w202-issue-list');
  const editor=make('div','w202-issue-editor'),status=make('p','w202-issue-status');
  const guide=make('p','w202-issue-guide','Drag an icon onto the car, or select one and tap a panel.');
  status.setAttribute('role','status'); status.setAttribute('aria-live','polite');
  controls.setAttribute('aria-label','Vehicle issues'); controls.append(heading);
  if(editable) controls.append(guide,tools);
  controls.append(list,editor,status);
  let saved=new Map(pins.map(p=>[p.id,p])),selected=null,active=null,busy=false;
  let surface=null,isTurntable=false,angle=0,ready=false,off=null;
  const pinNodes=new Map();
  let ghost=null,cross=null,cursor=[.5,.55],rayTimer=0;
  let placing=null,moveId=null,dragger=null;
  const toolButtons=new Map();

  function icon(part) {
    if(Object.hasOwn(workMapParts,part))return APGWorkMap.icon(part);
    const svg=document.createElementNS('http://www.w3.org/2000/svg','svg');
    for(const [k,v] of Object.entries({viewBox:'0 0 24 24',fill:'none',stroke:'currentColor','stroke-width':'1.7','stroke-linecap':'round','stroke-linejoin':'round','aria-hidden':'true'}))svg.setAttribute(k,v);
    const path=document.createElementNS(svg.namespaceURI,'path');
    path.setAttribute('d',symbols[part].path); svg.append(path);
    return svg;
  }
  function report(message){status.textContent=message;}
  function chooseTool(part,id=null,keyboard=false){
    if(!ready||busy||!editable)return;
    active=part; moveId=id; cursor=[.5,.55];
    for(const [key,b] of toolButtons)b.setAttribute('aria-pressed',String(key===part&&!id));
    if(cross)cross.remove();
    cross=null;
    if(part){
      cross=make('div','w202-issue-cross'); cross.setAttribute('aria-hidden','true');
      surface.parentElement.append(cross); updateCursor();
      report(keyboard?'Use the arrow keys to aim. Enter places the icon. Escape cancels.':'Tap the panel to place '+symbols[part].label+'.');
      if(keyboard)surface.focus();
    }else report('');
    surface.classList.toggle('w202-placing',!!part);
  }
  function updateCursor(){
    if(!cross)return;
    cross.style.left=(cursor[0]*100)+'%'; cross.style.top=(cursor[1]*100)+'%';
  }
  function coords(x,y){
    const r=surface.getBoundingClientRect();
    return [(x-r.left)/r.width,(y-r.top)/r.height];
  }
  function hitAt(x,y){
    const [u,v]=coords(x,y);
    if(u<0||u>1||v<0||v>1)return null;
    if(isTurntable)return W202Surfaces.pick(angle,u,v);
    const hit=surface.positionAndNormalFromPoint(x,y);
    if(!hit)return null;
    const vec=p=>[p.x,p.y,p.z];
    return {position:vec(hit.position),normal:vec(hit.normal)};
  }
  async function commit(pin,deleting=false){
    if(busy||!editable)return false;
    busy=true; controls.setAttribute('aria-busy','true'); report('Saving…');
    try{
      const result=deleting?await removePin(pin.id):await savePin(pin);
      if(Array.isArray(result?.issues))saved=new Map(result.issues.map(p=>[p.id,p]));
      else if(deleting)saved.delete(pin.id);
      else saved.set(pin.id,pin);
      busy=false;
      chooseTool(null); selected=deleting?null:pin.id; render();
      report(deleting?'Issue removed.':'Issue saved.');
      return true;
    }catch(err){
      report(err?.message||'Could not save the issue. Try again.');
      return false;
    }finally{busy=false; controls.removeAttribute('aria-busy');}
  }
  function place(part,id,x,y){
    if(!ready||busy||!editable)return;
    if(!id&&saved.size>=40){report('This vehicle already has 40 issues. Remove one to add another.');return;}
    const hit=hitAt(x,y);
    if(!hit){report('Choose a point on the vehicle body.');return;}
    const old=id?saved.get(id):null;
    if(id&&!old)return;
    void commit({...old,id:id||crypto.randomUUID(),part,description:old?.description||'',...hit});
  }
  // Pointer capture keeps drops working when a finger leaves the palette or a pin.
  function dragSource(node,part,id=null){
    let consumeClick=false;
    node.addEventListener('pointerdown',e=>{
      if(!ready||busy||!editable||!e.isPrimary||e.button!==0)return;
      consumeClick=false;
      dragger={node,part,id,startX:e.clientX,startY:e.clientY,pointer:e.pointerId};
      node.setPointerCapture(e.pointerId);e.stopPropagation();
    });
    node.addEventListener('pointermove',e=>{
      if(dragger?.node!==node||dragger.pointer!==e.pointerId)return;
      if(!ghost && Math.hypot(e.clientX-dragger.startX,e.clientY-dragger.startY)<6)return;
      consumeClick=true;
      if(!ghost){
        ghost=make('div','w202-issue-ghost');ghost.setAttribute('aria-hidden','true');
        ghost.append(icon(part));document.body.append(ghost);
      }
      ghost.style.left=e.clientX+'px'; ghost.style.top=e.clientY+'px';
      e.preventDefault(); e.stopPropagation();
    });
    node.addEventListener('pointerup',e=>{
      if(dragger?.node!==node||dragger.pointer!==e.pointerId)return;
      const dropped=!!ghost;
      clearDrag(); e.stopPropagation();
      if(dropped)place(part,id,e.clientX,e.clientY);
    });
    for(const event of ['pointercancel','lostpointercapture'])
      node.addEventListener(event,()=>{if(dragger?.node===node)clearDrag();});
    node.addEventListener('click',e=>{
      if(consumeClick){consumeClick=false;e.preventDefault();e.stopImmediatePropagation();}
    });
  }
  function clearDrag(){ghost?.remove();ghost=null;dragger=null;}
  function tool(part){
    const b=btn('w202-issue-tool'); const name=symbols[part].label;
    b.append(icon(part),make('span','',name)); b.setAttribute('aria-pressed','false');
    b.title='Place '+name; b.disabled=!ready;
    dragSource(b,part);
    b.addEventListener('click',e=>chooseTool(active===part&&!moveId?null:part,null,e.detail===0));
    toolButtons.set(part,b);return b;
  }
  if(editable){
    const primary=make('div','w202-issue-palette');
    for(const part of Object.keys(w202IssueSymbols))primary.append(tool(part));
    const extra=make('details','w202-issue-components'),palette=make('div','w202-issue-palette');
    extra.append(make('summary','','Component icons'),palette);
    for(const part of Object.keys(workMapParts))palette.append(tool(part));
    tools.append(primary,extra);
  }

  function select(id,focus){
    selected=id;
    if(active)chooseTool(null);
    renderList();
    for(const [key,n] of pinNodes)n.setAttribute('aria-pressed',String(key===id));
    if(focus)editor.querySelector('textarea,button')?.focus();
  }
  function renderList(){
    list.replaceChildren();editor.replaceChildren();editor.hidden=true;
    list.hidden=!saved.size;
    if(!saved.size&&!editable)controls.hidden=true;
    else controls.hidden=false;
    for(const pin of saved.values()){
      if(!symbols[pin.part])continue;
      const item=make('li'),b=btn('w202-issue-chip');
      b.append(icon(pin.part),make('span','',pin.description?symbols[pin.part].label+' · '+pin.description:symbols[pin.part].label));
      b.setAttribute('aria-pressed',String(selected===pin.id));
      b.onclick=()=>select(selected===pin.id?null:pin.id,false); item.append(b);list.append(item);
    }
    const pin=saved.get(selected);
    if(!pin||!editable)return;
    editor.hidden=false;
    const note=make('label','','Issue note'),input=make('textarea');
    input.maxLength=600;input.rows=2;input.value=pin.description||'';note.append(input);
    const actions=make('div','w202-issue-actions'),save=btn('','Save note'),move=btn('','Move icon'),del=btn('','Remove issue');
    save.onclick=()=>{if(!busy)void commit({...pin,description:input.value.trim()});};
    move.onclick=e=>{chooseTool(pin.part,pin.id,e.detail===0);};
    del.onclick=()=>{if(!busy)void commit(pin,true);};
    actions.append(save,move,del);editor.append(note,actions);
  }
  function updateMarkerViews(){
    if(!surface||!ready)return;
    if(!isTurntable){
      clearTimeout(rayTimer);
      rayTimer=setTimeout(checkNativeOcclusion,100);
      return;
    }
    for(const [id,n] of pinNodes){
      const pin=saved.get(id),uv=W202Surfaces.project(angle,pin.position,pin.normal);
      n.hidden=!uv;
      if(uv){n.style.left=uv.u*100+'%';n.style.top=uv.v*100+'%';}
    }
  }
  function checkNativeOcclusion(){
    if(!ready||isTurntable||!surface?.isConnected||!surface.loaded)return;
    const bounds=surface.getBoundingClientRect(),size=surface.getDimensions();
    // Allow a small tolerance because the fallback uses sampled depths.
    const tolerance=.013*Math.max(size.x,size.y,size.z);
    for(const [id,n] of pinNodes){
      const h=surface.queryHotspot(n.slot);
      if(!h?.facingCamera)continue;
      const hit=surface.positionAndNormalFromPoint(bounds.left+h.canvasPosition.x,bounds.top+h.canvasPosition.y);
      const p=saved.get(id).position;
      n.toggleAttribute('data-occluded',!!hit&&Math.hypot(hit.position.x-p[0],hit.position.y-p[1],hit.position.z-p[2])>tolerance);
    }
  }
  function renderPins(){
    for(const n of pinNodes.values())n.remove();
    pinNodes.clear();
    if(!surface||!ready)return;
    for(const pin of saved.values()){
      if(!symbols[pin.part])continue;
      const label=symbols[pin.part].label+(pin.description?' · '+pin.description:'');
      const n=btn('w202-issue-pin');
      n.append(icon(pin.part)); n.title=label;n.setAttribute('aria-label',label);
      n.setAttribute('aria-pressed',String(pin.id===selected));
      if(!isTurntable){
        n.slot='hotspot-issue-'+pin.id;
        n.dataset.position=pin.position.map(v=>v+'m').join(' ');
        n.dataset.normal=pin.normal.join(' ');
        n.dataset.visibilityAttribute='visible';
      }
      if(editable)dragSource(n,pin.part,pin.id);
      n.addEventListener('click',e=>{e.stopPropagation();select(pin.id,e.detail===0);});
      surface.append(n);pinNodes.set(pin.id,n);
    }
    updateMarkerViews();
  }
  function render(){renderList();renderPins();}
  function wire(target,fallback,frame=0){
    off?.abort(); off=new AbortController();
    clearTimeout(rayTimer); clearDrag(); placing=null;
    cross?.remove();cross=null;active=null;moveId=null;
    for(const b of toolButtons.values()){b.disabled=true;b.setAttribute('aria-pressed','false');}
    for(const n of pinNodes.values())n.remove();pinNodes.clear();
    ready=false;surface=target;isTurntable=fallback;angle=frame;
    function enable(){
      if(surface!==target||ready)return;
      ready=true;for(const b of toolButtons.values())b.disabled=false;
      renderPins();report('');
    }
    const signal=off.signal, capture={capture:true,signal};
    if(fallback){
      W202Surfaces.ready().then(enable).catch(()=>{
        if(surface===target)report('Surface data could not load. Reopen the vehicle to place issue icons.');
      });
    }else{
      target.addEventListener('camera-change',updateMarkerViews,{signal});
      target.addEventListener('load',enable,{signal});
      if(target.loaded)enable();
    }
    target.addEventListener('pointerdown',e=>{
      if(!active||!ready||!editable||!e.isPrimary||e.button!==0)return;
      if(e.target.closest?.('.w202-issue-pin'))return;
      placing={id:e.pointerId,x:e.clientX,y:e.clientY};
      target.setPointerCapture(e.pointerId);e.stopImmediatePropagation();e.preventDefault();
    },capture);
    target.addEventListener('pointermove',e=>{
      if(placing?.id!==e.pointerId)return;
      cursor=coords(e.clientX,e.clientY);updateCursor();e.stopImmediatePropagation();
    },capture);
    target.addEventListener('pointerup',e=>{
      if(placing?.id!==e.pointerId)return;
      placing=null;e.stopImmediatePropagation();
      place(active,moveId,e.clientX,e.clientY);
    },capture);
    target.addEventListener('pointercancel',()=>{placing=null;},{signal});
    target.addEventListener('keydown',e=>{
      if(!active||!ready||!editable)return;
      if(e.key==='Escape'){chooseTool(null);}
      else if(e.key==='Enter'||e.key===' '){
        const r=target.getBoundingClientRect();place(active,moveId,r.left+r.width*cursor[0],r.top+r.height*cursor[1]);
      }else{
        const delta={ArrowLeft:[-1,0],ArrowRight:[1,0],ArrowUp:[0,-1],ArrowDown:[0,1]}[e.key];
        if(!delta)return;
        cursor=cursor.map((v,i)=>Math.max(.01,Math.min(.99,v+delta[i]*(e.shiftKey ? .05 : .01))));updateCursor();
      }
      e.preventDefault();e.stopImmediatePropagation();
    },capture);
  }
  renderList();
  return {controls,attachViewer:target=>wire(target,false),attachTurntable:(target,frame=0)=>wire(target,true,frame),
    setFrame(frame){angle=frame;updateMarkerViews();},
    setPins(next){
      // Keep an unsaved note in its input when only the vehicle's paint changed.
      if(next.length===saved.size && next.every(p=>{
        const current=saved.get(p.id);
        return current && current.part===p.part && current.description===p.description &&
          current.position.every((v,i)=>v===p.position[i]) && current.normal.every((v,i)=>v===p.normal[i]);
      }))return;
      saved=new Map(next.map(p=>[p.id,p]));
      if(!saved.has(selected))selected=null;
      render();
    },
    dispose(){off?.abort();clearTimeout(rayTimer);clearDrag();cross?.remove();surface=null;ready=false;}};
}
