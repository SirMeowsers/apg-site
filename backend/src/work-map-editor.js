function createWorkMapEditor(host, vehicle, savedPoints = [], options = {}) {
  const {el,button,icon,locate,locationLabel,angleControls,diagram} = APGWorkMap;
  host.replaceChildren();
  host.hidden = !vehicle;
  if (!vehicle) return null;
  const initialDrawing = legacyBlueprintKey(vehicle);
  const points = savedPoints.map(point=>({...point,view:point.view || 'side',drawing:point.drawing || initialDrawing,staff_notes:point.staff_notes || ''}));
  let locations=blueprintLocations(vehicle,points), location=locations.choices[0], tabs;
  const tabHost=el('div','wm-editor-angles');
  const groups = {
    'Engine & cooling': ['engine','radiator','hose','pump','fuel'],
    'Suspension & brakes': ['suspension','control_arm','brakes','wheel'],
    'Drivetrain & exhaust': ['transmission','driveshaft','exhaust'],
    'Electrical & cabin': ['battery','wiring','hvac','interior'],
    'Body & other': ['body','other']
  };
  const canvas=diagram(), {frame,stage,credit}=canvas;
  stage.tabIndex = 0;
  stage.setAttribute('role','group'); stage.setAttribute('aria-label','Vehicle diagram for component placement');
  stage.setAttribute('aria-describedby','wm-instructions');
  const hint = el('p','wm-hint','Choose a symbol and tap where the work was done, or drag the symbol onto the diagram. Add a description, then save the service record. On a keyboard, focus the diagram, use the arrow keys and press Enter.');
  hint.id = 'wm-instructions';
  const notice = el('p','wm-notice'); notice.setAttribute('role','status');
  const toolbar = el('div','wm-toolbar'); const system = el('select');
  const systemLabel = el('label','wm-system','Component group'); systemLabel.append(system);
  for (const group of Object.keys(groups)) { const option = el('option','',group); option.value=group; system.append(option); }
  const palette = el('div','wm-palette'); palette.setAttribute('role','group'); palette.setAttribute('aria-label','Component symbols');
  toolbar.append(systemLabel,palette);

  const overlay = el('div','wm-pin-layer'); stage.append(overlay);
  const cursor = el('span','wm-cursor'); cursor.hidden = true; cursor.setAttribute('aria-hidden','true'); stage.append(cursor);
  const list = el('div','wm-point-list'); list.setAttribute('role','group'); list.setAttribute('aria-label','Placed components');
  const panel = el('div','wm-point-editor');
  const pointTitle = el('h4');
  const jobStatus = el('select','wm-job-status-input');
  const followVisit = el('option'); followVisit.value='';
  jobStatus.append(followVisit);
  const statusLabel = el('label','','Job status'); statusLabel.append(jobStatus);
  for (const [value,label] of Object.entries(APGWorkMap.statusLabels)) {
    const option=el('option','',label); option.value=value; jobStatus.append(option);
  }
  let visitStatus=options.visitStatus || 'planned';
  const chipLabels=new Map();
  function updateChip(point) {
    const chip=chipLabels.get(point.id);
    if (!chip) return;
    const status=APGWorkMap.statusLabels[point.status || visitStatus];
    const desc=point.description.trim();
    chip.textContent=[workMapParts[point.part].label,status,desc].filter(Boolean).join(' · ');
  }
  function showVisitStatus() {
    followVisit.textContent='Follow visit ('+APGWorkMap.statusLabels[visitStatus]+')';
    for (const point of points) updateChip(point);
  }
  const description = el('textarea'); description.rows=2; description.maxLength=workMapLimits.description;
  description.setAttribute('aria-required','true');
  const privateNotes = el('textarea'); privateNotes.rows=2; privateNotes.maxLength=workMapLimits.notes;
  const descriptionLabel = el('label','','Work description for the customer'); descriptionLabel.append(description);
  const privateLabel = el('label','','Staff-only component notes'); privateLabel.append(privateNotes);
  const move = button('wm-text-button','Move symbol'); const remove = button('wm-text-button','Remove from visit');
  const actions = el('div','wm-point-actions'); actions.append(move,remove);
  panel.append(pointTitle,statusLabel,descriptionLabel,privateLabel,actions);
  const cancel = button('wm-text-button','Cancel placement'); cancel.hidden=true;
  const statusLine = el('div','wm-status-line'); statusLine.append(notice,cancel);
  host.append(el('h3','wm-heading','Place component symbols'),tabHost,hint,toolbar,frame,credit,statusLine,list,panel);

  let selectedId = options.pointId || points[0]?.id || null, placement = null, position = {x:50,y:50};
  const selected = () => points.find(point => point.id===selectedId);
  function locateEvent(event) {
    const bounds = stage.getBoundingClientRect();
    if (!bounds.width || !bounds.height || event.clientX<bounds.left || event.clientX>bounds.right || event.clientY<bounds.top || event.clientY>bounds.bottom) return null;
    return {x:Math.round((event.clientX-bounds.left)/bounds.width*1000)/10,y:Math.round((event.clientY-bounds.top)/bounds.height*1000)/10};
  }
  function showPointer(at) {
    cursor.hidden=!at;
    if (at) locate(cursor,at.x,at.y);
  }
  function highlightPalette() {
    for (const b of palette.children) b.setAttribute('aria-pressed',String(placement?.part===b.value && !placement?.id));
    cancel.hidden=!placement;
    stage.classList.toggle('wm-placing',!!placement);
  }
  function disarm() {
    placement=null; showPointer(null); highlightPalette();
  }
  function arm(payload, focusStage=false) {
    if(!payload.id && location.historic && !location.generic) return;
    if (!canvas.available && !canvas.loading) { notice.textContent='Choose an available drawing to place a symbol.'; return; }
    if (!payload.id && points.length>=workMapLimits.points) { notice.textContent='This visit already has '+workMapLimits.points+' symbols.'; return; }
    placement=payload;
    const current=points.find(point=>point.id===payload.id);
    position=current ? {x:current.x,y:current.y} : {x:50,y:50};
    showPointer(position); highlightPalette();
    notice.textContent='Choose a location for '+workMapParts[payload.part].label+'.';
    if (focusStage) stage.focus({preventScroll:true});
  }
  function setView(choice, id) {
    location=choice; tabs.select(location); canvas.show(location);
    const matching=points.filter(point=>pointOnBlueprint(point,location,locations.legacy));
    selectedId=matching.some(point=>point.id===id)?id:matching[0]?.id || null;
    toolbar.hidden=location.historic && !location.generic;
    notice.textContent=toolbar.hidden?'Earlier drawing. Select a saved component to edit its work.':'';
    disarm(); redraw();
  }
  function setTabs(preferred) {
    tabs=angleControls(locations.choices,choice=>{
      if (choice.id===location.id) return;
      const pending=placement;
      setView(choice,selectedId);
      if (!pending) return;
      if (pending.id) {
        notice.textContent='Move cancelled. The symbol stays on its original view.';
      } else if (toolbar.hidden) {
        notice.textContent='Earlier drawing. Choose a current view to add a symbol.';
      } else {
        arm(pending,true);
      }
    });
    tabHost.replaceChildren(tabs.controls);
    const choice=locations.choices.find(v=>v.id===preferred) || locations.choices[0];
    setView(choice,selectedId);
  }
  function select(id) {
    const point=points.find(p=>p.id===id);
    if (point && !pointOnBlueprint(point,location,locations.legacy)) {
      const choice=locations.choices.find(v=>pointOnBlueprint(point,v,locations.legacy));
      if (choice) {setView(choice,id);return;}
    }
    selectedId=id;
    disarm(); redraw();
  }
  function place(payload,at) {
    if (!at || !payload) return;
    if(!payload.id && location.historic && !location.generic) return;
    if (!canvas.available) {
      if (canvas.loading) {
        arm(payload);
        notice.textContent='Drawing is loading. Place the symbol once it appears.';
      } else {
        notice.textContent='Drawing unavailable. Choose an available drawing to place a symbol.';
      }
      return;
    }
    const label=workMapParts[payload.part].label;
    let point=payload.id ? points.find(p=>p.id===payload.id) : null;
    if (!point) {
      if (payload.id || points.length>=workMapLimits.points) {notice.textContent='This visit already has '+workMapLimits.points+' symbols.';return;}
      point={id:crypto.randomUUID(),part:payload.part,...at,view:location.view,drawing:location.drawing,description:'',staff_notes:''}; points.push(point);
    } else if (pointOnBlueprint(point,location,locations.legacy)) Object.assign(point,at);
    else return;
    select(point.id);
    notice.textContent=label+' placed at '+locationLabel(at.x,at.y,location.view)+'.';
    if (!payload.id) description.focus();
  }

  function draggable(control,payload,onClick) {
    control.draggable=false;
    control.classList.add('wm-draggable');
    let drag=null, suppressClick=false, ghost=null;
    function endDrag() {
      ghost?.remove(); ghost=null;
      stage.classList.remove('wm-drop-ready');
      showPointer(placement ? position : null);
    }
    control.onpointerdown=event=>{
      if (!event.isPrimary || event.button!==0) return;
      drag={id:event.pointerId,x:event.clientX,y:event.clientY,viewId:location.id,moved:false};
      control.setPointerCapture(event.pointerId);
    };
    control.onpointermove=event=>{
      if (!drag || drag.id!==event.pointerId) return;
      if (!drag.moved && Math.hypot(event.clientX-drag.x,event.clientY-drag.y)<5) return;
      event.preventDefault();
      if (!drag.moved) {
        drag.moved=true;
        ghost=el('span','wm-drag-ghost'); ghost.setAttribute('aria-hidden','true'); ghost.append(icon(payload.part));
        host.append(ghost); stage.classList.add('wm-drop-ready');
      }
      ghost.style.left=event.clientX+'px'; ghost.style.top=event.clientY+'px';
      showPointer(locateEvent(event));
    };
    control.onpointerup=event=>{
      if (!drag || drag.id!==event.pointerId) return;
      const {moved,viewId}=drag; drag=null;
      if (!moved) return;
      suppressClick=true;
      window.setTimeout(()=>{suppressClick=false;},350);
      const at=locateEvent(event); endDrag();
      if (viewId!==location.id)return;
      if (at) place(payload,at);
      else notice.textContent='Release the symbol inside the diagram.';
    };
    control.onpointercancel=()=>{drag=null;endDrag();};
    control.onclick=event=>{event.stopPropagation();if (!suppressClick) onClick(event);};
  }
  function renderPalette() {
    palette.replaceChildren();
    for (const part of groups[system.value]) {
      const chip=button('wm-tool'); chip.value=part;
      chip.append(icon(part),el('span','',workMapParts[part].label));
      draggable(chip,{part},event=>arm({part},event.detail===0));
      palette.append(chip);
    }
    highlightPalette();
  }
  function redraw() {
    overlay.replaceChildren(); list.replaceChildren(); chipLabels.clear();
    points.forEach((point,index)=>{
      if (!pointOnBlueprint(point,location,locations.legacy)) return;
      const name=workMapParts[point.part].label;
      const active=selectedId===point.id;
      const pin=button('wm-edit-pin'); pin.append(icon(point.part));
      pin.title=name+' · '+locationLabel(point.x,point.y,location.view);
      pin.setAttribute('aria-label','Edit '+name+', symbol '+(index+1));
      pin.setAttribute('aria-pressed',String(active)); locate(pin,point.x,point.y);
      draggable(pin,{id:point.id,part:point.part},()=>{if (placement) place(placement,{x:point.x,y:point.y}); else select(point.id);});
      overlay.append(pin);
      const item=button('wm-chip'), text=el('span');
      chipLabels.set(point.id,text); updateChip(point);
      item.append(icon(point.part),el('span','',String(index+1)),text);
      item.setAttribute('aria-pressed',String(active)); item.onclick=()=>{select(point.id);description.focus({preventScroll:true});};
      list.append(item);
    });
    const point=selected(); panel.hidden=!point; list.hidden=!list.children.length;
    if (!point) return;
    pointTitle.replaceChildren(icon(point.part),el('span','',workMapParts[point.part].label));
    jobStatus.value=point.status || '';
    description.value=point.description; privateNotes.value=point.staff_notes || '';
    description.removeAttribute('aria-invalid');
  }
  stage.onclick=event=>{if (placement) place(placement,locateEvent(event));};
  stage.onkeydown=event=>{
    if (event.target!==stage || !placement) return;
    const delta=event.shiftKey?5:1, clamp=n=>Math.max(0,Math.min(100,n));
    switch(event.key) {
      case 'ArrowLeft': position.x=clamp(position.x-delta); break;
      case 'ArrowRight': position.x=clamp(position.x+delta); break;
      case 'ArrowUp': position.y=clamp(position.y-delta); break;
      case 'ArrowDown': position.y=clamp(position.y+delta); break;
      case 'Enter': case ' ': event.preventDefault(); place(placement,position); return;
      case 'Escape': event.preventDefault(); disarm(); notice.textContent='Placement cancelled.'; return;
      default: return;
    }
    event.preventDefault(); showPointer(position);
    notice.textContent=locationLabel(position.x,position.y,location.view)+' · '+position.x+'% across, '+position.y+'% down.';
  };
  cancel.onclick=()=>{disarm();notice.textContent='Placement cancelled.';};
  system.onchange=()=>{disarm();renderPalette();notice.textContent='';};
  jobStatus.onchange=()=>{
    const point=selected();
    if (!point) return;
    point.status=jobStatus.value || null;
    updateChip(point);
  };
  description.oninput=()=>{
    const point=selected();
    if (point) {point.description=description.value; updateChip(point);}
    description.removeAttribute('aria-invalid');
  };
  privateNotes.oninput=()=>{if(selected()) selected().staff_notes=privateNotes.value;};
  move.onclick=()=>{const point=selected();if(point) arm({part:point.part,id:point.id},true);};
  remove.onclick=()=>{
    const index=points.findIndex(p=>p.id===selectedId);
    if (index<0) return;
    points.splice(index,1); select(points.find(p=>pointOnBlueprint(p,location,locations.legacy))?.id || null); notice.textContent='Symbol removed from this visit.';
    (list.querySelector('button[aria-pressed="true"]') || system).focus();
  };
  renderPalette(); showVisitStatus();
  const initial=selected();
  const first=initial && locations.choices.find(choice=>pointOnBlueprint(initial,choice,locations.legacy));
  setTabs(first?.id);
  return {
    get selectedPointId() { return selectedId; },
    focusJob() { jobStatus.focus(); },
    updateVisitStatus(status) { visitStatus=status; showVisitStatus(); },
    updateVehicle(updated,{showCurrent=false}={}) {
      const previous=location.id, angle=location.view;
      const pending=placement, previousPosition=position;
      locations=blueprintLocations(updated,points);
      const active=locations.choices.find(choice=>!choice.historic && choice.view===angle) || locations.choices[0];
      setTabs(showCurrent?active.id:previous);
      if(pending && location.id===previous) {
        placement=pending; position=previousPosition;
        showPointer(position); highlightPalette();
        notice.textContent='Choose a location for '+workMapParts[pending.part].label+'.';
      }
    },
    read() {
      if (placement) throw new Error('Place the selected component or cancel placement before saving.');
      const missing=points.find(p=>!p.description.trim());
      if (missing) {
        select(missing.id); description.setAttribute('aria-invalid','true'); description.focus();
        throw new Error('Add a work description for '+workMapParts[missing.part].label+'.');
      }
      return points.map(p=>({...p,description:p.description.trim(),staff_notes:p.staff_notes.trim()}));
    }
  };
}
