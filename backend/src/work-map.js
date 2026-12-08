const APGWorkMap = (() => {
  const ns = 'http://www.w3.org/2000/svg';
  const aspect = 2.75;
  const statusLabels = Object.freeze({planned:'Planned',in_progress:'In progress',completed:'Completed'});
  function el(tag, className, content) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (content !== undefined) node.textContent = content;
    return node;
  }
  function shape(tag, attributes) {
    const node = document.createElementNS(ns, tag);
    for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, value);
    return node;
  }
  function icon(part) {
    const svg = shape('svg', {viewBox: '0 0 24 24', class: 'wm-icon', 'aria-hidden': 'true', focusable: 'false',
      fill: 'none', stroke: 'currentColor', 'stroke-width': 1.6, 'stroke-linecap': 'round', 'stroke-linejoin': 'round'});
    svg.append(shape('path', {d: workMapParts[part].path}));
    return svg;
  }
  function button(className, name) {
    const result = el('button', className, name);
    result.type = 'button';
    return result;
  }
  function locate(node, x, y) {
    node.style.left = 'clamp(16px, '+x+'%, calc(100% - 16px))';
    node.style.top = 'clamp(16px, '+y+'%, calc(100% - 16px))';
  }
  function locationLabel(x, y, view='side') {
    const depth = n => n < 35 ? 'Front' : n > 66 ? 'Rear' : 'Center';
    const height = y < 37 ? 'upper' : y > 63 ? 'lower' : 'middle';
    if (view === 'side') return depth(x)+' · '+height;
    const side = (view==='front' ? 100-x : x);
    const across = side < 35 ? 'vehicle left' : side > 65 ? 'vehicle right' : 'center';
    if (view === 'top') return depth(y)+' · '+across;
    return blueprintViewNames[view]+' · '+across+' · '+height;
  }
  function angleControls(choices, onChoose) {
    const controls = el('div','wm-view-options');
    controls.setAttribute('role','group');
    controls.setAttribute('aria-label','Blueprint views');
    const buttons = choices.map(choice=>{
      const tab = button('wm-view-button',choice.label);
      tab.onclick=()=>onChoose(choice);
      controls.append(tab);
      return tab;
    });
    controls.hidden=choices.length===1 && choices[0].generic;
    return {controls, select(choice) {
      buttons.forEach((tab,i)=>tab.setAttribute('aria-pressed',String(choices[i].id===choice.id)));
    }};
  }
  function schematic() {
    // This fallback shows relative positions only. It represents no specific model.
    const svg = shape('svg', {viewBox: '0 0 550 200', class: 'wm-schematic', 'aria-hidden': 'true',
      preserveAspectRatio: 'none', fill: 'none', stroke: 'currentColor', 'stroke-width': 1.4, 'stroke-linejoin': 'round'});
    for (const d of [
      'M20 130l5-34 20-10 90-15 65-43 99-3 49 8 66 41 87 14 18 13 9 28-9 10-49 3a44 44 0 0 0-86 0H157a44 44 0 0 0-87 0l-43-3z',
      'm154 72 55-35 77-2 0 42z M300 36l41 7 51 32-90 3z M170 82h121v59H163m139-58 86 1-11 51m-71-42h12m-128 0h12 M26 111h34m435-14h15',
      'M79 141a34 34 0 1 0 68 0a34 34 0 1 0-68 0 M94 141a19 19 0 1 0 38 0a19 19 0 1 0-38 0 M392 141a34 34 0 1 0 68 0a34 34 0 1 0-68 0 M407 141a19 19 0 1 0 38 0a19 19 0 1 0-38 0'
    ]) svg.append(shape('path', {d}));
    return svg;
  }
  function diagram() {
    const frame = el('figure', 'wm-frame');
    const credit=el('p','wm-credit');
    const stage = el('div', 'wm-stage');
    const sheet = el('div','wm-sheet');
    stage.append(sheet);
    const caption = el('figcaption', 'wm-directions');
    const left = el('span'), ref = el('span'), right = el('span');
    caption.append(left, ref, right); frame.append(stage, caption);
    let revision=0, available=false, loading=false;
    function show(location) {
      const art=location.reference;
      credit.replaceChildren(); credit.hidden=!(art?.credit||art?.license);
      if(!credit.hidden) {
        if(art.credit)credit.append(el('span','',art.credit));
        for(const [name,url] of [['Source',art.sourceUrl],[art.license,art.licenseUrl]]) {
          if(!name)continue;
          const link=el(url && /^https?:\/\//i.test(url)?'a':'span','',name);
          if(link.tagName==='A') {link.href=url;link.target='_blank';link.rel='noopener noreferrer';}
          credit.append(link);
        }
        if(location.historic && art.changes)credit.append(el('span','',art.changes));
        if(location.historic && art.notice)credit.append(el('span','',art.notice));
      }
      const attempt=++revision;
      available=location.generic;
      const angle=location.view;
      const naturalRatio=location.width/location.height;
      // Keep the original V25 side coordinate plane, including its image insets.
      const ratio=angle==='side' ? aspect : angle==='top' ? .78
        : Math.max(1.15,Math.min(2,Number.isFinite(naturalRatio)?naturalRatio:1.55));
      stage.style.aspectRatio=String(ratio);
      frame.setAttribute('data-view',angle);
      stage.setAttribute('data-unavailable',String(location.unavailable));
      loading=!!location.src && !location.generic;
      stage.setAttribute('aria-busy',String(loading));
      sheet.replaceChildren();
      ref.textContent=location.caption+(angle==='top'?' · Front ↑':'');
      left.textContent=angle==='side'?'← Front':angle==='front'?'Vehicle right':'Vehicle left';
      right.textContent=angle==='side'?'Rear →':angle==='front'?'Vehicle left':'Vehicle right';
      function unavailable() {
        if(attempt!==revision) return;
        available=false; loading=false;
        stage.setAttribute('data-unavailable','true');
        stage.setAttribute('aria-busy','false');
        sheet.replaceChildren(el('p','wm-drawing-status','Drawing unavailable'));
      }
      if (location.generic) sheet.append(schematic());
      else if (location.src) {
        const image = el('img','wm-blueprint'+(location.mirror?' wm-mirrored':''));
        image.alt=location.alt;
        image.draggable=false;
        image.onerror=unavailable;
        image.onload=()=>{
          if(attempt!==revision)return;
          available=true; loading=false;
          stage.setAttribute('aria-busy','false');
        };
        image.src=location.src;
        sheet.append(image);
      } else unavailable();
      return ratio;
    }
    return {frame,stage,credit,show,get available(){return available;},get loading(){return loading;}};
  }
  function cluster(records, location=null, legacy=null, ratio=aspect) {
    const entries = records.flatMap((record, recordIndex) => (record.map_points || [])
      .filter(point=>!location || pointOnBlueprint(point,location,legacy)).map(point => ({point, record, recordIndex, status:point.status || record.status})));
    entries.sort((a,b) => a.point.x-b.point.x || a.point.y-b.point.y || a.point.id.localeCompare(b.point.id));
    const groups = [];
    // Use a fixed distance in diagram coordinates. The same points group on a phone and on the shop monitor.
    const distance = (a,b) => Math.hypot(a.x-b.x, (a.y-b.y)/ratio);
    for (const entry of entries) {
      let nearest, limit = 7.5;
      for (const group of groups) {
        const gap = distance(group,entry.point);
        if (gap <= limit && group.entries.every(e => distance(e.point,entry.point) <= 11)) {
          nearest = group;
          limit = gap;
        }
      }
      if (!nearest) {
        groups.push({x: entry.point.x, y: entry.point.y, entries: [entry]});
      } else {
        const n = nearest.entries.length;
        nearest.x += (entry.point.x-nearest.x)/(n+1);
        nearest.y += (entry.point.y-nearest.y)/(n+1);
        nearest.entries.push(entry);
      }
    }
    for (const group of groups) {
      group.entries.sort((a,b) => a.recordIndex-b.recordIndex || workMapParts[a.point.part].label.localeCompare(workMapParts[b.point.part].label));
      group.visits=[...new Set(group.entries.map(({record})=>record.id))];
      // Heat counts visits. One visit can have different jobs in more than one status.
      const visitsWith=status=>new Set(group.entries.filter(entry=>entry.status===status).map(({record})=>record.id)).size;
      group.completed=visitsWith('completed');
      group.inProgress=visitsWith('in_progress');
      group.planned=visitsWith('planned');
    }
    return groups;
  }
  function viewer(vehicle, records, onSelect, decorateSide, onEditPoint) {
    const points=records.flatMap(record=>record.map_points || []);
    const {choices,legacy}=blueprintLocations(vehicle,points);
    const initial=choices.find(choice=>!choice.unavailable && points.some(point=>pointOnBlueprint(point,choice,legacy))) || choices[0];
    let location=initial, groups=[], selected=-1, markers=[];
    const heat=points.length>0;
    const section=el('section','wm wm-viewer');
    section.setAttribute('aria-label',heat?'Component heat map':'Vehicle blueprint');
    const canvas=diagram();
    const {frame,stage,credit}=canvas;
    const heatLayer=el('div','wm-heat-layer'); heatLayer.setAttribute('aria-hidden','true');
    const layer=el('div','wm-pin-layer'); stage.append(heatLayer,layer);
    const tabs=angleControls(choices,choice=>display(choice,true));
    const hint=el('p','wm-hint');
    const legend=el('div','wm-legend');
    const pickerLabel=el('label','wm-picker','Mapped work area');
    const picker=el('select'); pickerLabel.append(picker);
    const details=el('div','wm-details'); details.setAttribute('aria-live','polite');
    function legendKey(className,name) {
      const key=el('span','wm-key');
      key.append(el('i','wm-swatch '+className),el('span','',name));
      legend.append(key);
    }
    function renderLegend() {
      legend.replaceChildren();
      if(groups.some(group=>group.completed)) {
        legend.append(el('span','','Visits with completed work'));
        for(const [level,name] of [[1,'1'],[2,'2'],[3,'3+']]) legendKey('wm-level-'+level,name);
      }
      if(groups.some(group=>group.inProgress)) legendKey('wm-active-key','In progress');
      if(groups.some(group=>group.planned)) legendKey('wm-planned-key','Planned');
    }
    function select(index, notify=true) {
      selected = index;
      picker.value = index < 0 ? '' : String(index);
      markers.forEach((marker,i) => marker.setAttribute('aria-pressed',String(i===index)));
      details.replaceChildren();
      if (index < 0) {
        details.hidden = true;
        if (notify) onSelect(null);
        return;
      }
      details.hidden = false;
      const group = groups[index];
      const title = el('h4','',locationLabel(group.x,group.y,location.view));
      const clear = button('wm-text-button','Show all areas');
      clear.onclick = () => { select(-1); picker.focus(); };
      const head = el('div','wm-detail-header'); head.append(title,clear); details.append(head);
      for (const {point,record,status} of group.entries) {
        const item = el('article','wm-part-detail');
        const copy = el('div'); const badge = el('span','wm-part-badge'); badge.append(icon(point.part));
        const part = workMapParts[point.part].label;
        const heading = el('div','wm-job-heading');
        const progress = el('span','wm-job-status',statusLabels[status]);
        progress.setAttribute('data-status',status);
        heading.append(el('strong','',part),progress);
        copy.append(heading,el('p','wm-description',point.description));
        const when = [record.service_date,record.title].filter(Boolean);
        if (record.mileage != null) when.push(Number(record.mileage).toLocaleString()+' mi');
        copy.append(el('p','wm-meta',when.join(' · ')));
        if (onEditPoint) {
          const edit = button('wm-text-button wm-edit-job','Edit job');
          edit.setAttribute('aria-label',['Edit job',part,statusLabels[status],point.description,...when].join(' · '));
          edit.onclick=()=>onEditPoint(record.id,point.id);
          copy.append(edit);
        }
        item.append(badge,copy); details.append(item);
      }
      if (notify) onSelect(group.visits);
    }
    function display(choice, notify) {
      location=choice; tabs.select(choice);
      const ratio=canvas.show(choice);
      groups=cluster(records,choice,legacy,ratio); markers=[];
      heatLayer.replaceChildren();
      layer.replaceChildren();
      const all=el('option','','All mapped areas'); all.value=''; picker.replaceChildren(all);
      groups.forEach((group,index)=>{
        const n=String(index+1).padStart(2,'0');
        const label=[n,locationLabel(group.x,group.y,choice.view),group.entries.length+(group.entries.length===1?' component':' components')];
        for (const [count,work] of [[group.completed,'completed work'],[group.inProgress,'work in progress'],[group.planned,'planned work']]) {
          if(count) label.push(count+(count===1?' visit with ':' visits with ')+work);
        }
        const areaLabel=label.join(' · ');
        const level=' wm-level-'+Math.min(3,group.completed);
        const spot=el('span','wm-heat-spot'+level);
        const marker=button('wm-hotspot'+level,n);
        for(const node of [spot,marker]) {
          locate(node,group.x,group.y);
          node.setAttribute('data-active',String(group.inProgress>0));
          node.setAttribute('data-planned',String(group.planned>0));
        }
        marker.setAttribute('aria-label',areaLabel); marker.title=areaLabel;
        marker.onclick=()=>select(selected===index?-1:index);
        markers.push(marker); heatLayer.append(spot); layer.append(marker);
        const option=el('option','',areaLabel); option.value=String(index); picker.append(option);
      });
      const coarse=!heat && decorateSide?.(layer,choice);
      hint.hidden=!heat && !coarse;
      hint.textContent=groups.length?'Select a numbered area to see the components and work.'
        :coarse?'Select a marker to see work in that area.':heat?'No components marked on this view.':'';
      legend.hidden=!groups.length; pickerLabel.hidden=!groups.length;
      renderLegend();
      select(-1,notify);
    }
    picker.onchange=()=>select(picker.value===''?-1:Number(picker.value));
    section.append(el('h3','wm-heading',heat?'Service heat map':'Vehicle blueprint'),tabs.controls,hint,frame,credit,legend,pickerLabel,details);
    display(location,false);
    return {section,reset:()=>select(-1,false)};
  }
  return {el,button,icon,locate,locationLabel,angleControls,diagram,statusLabels,cluster,viewer};
})();
