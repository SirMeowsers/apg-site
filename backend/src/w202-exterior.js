function w202Exterior(vehicle,request) {
  const element=APGWorkMap.el;
  const figure=element('figure','w202-exterior'), stage=element('div','w202-stage');
  const launch=element('button','w202-launch'), poster=element('img');
  const tools=element('div','w202-tools'),editor=mercedesExteriorEditor(vehicle,tools,request);
  let disposed=false;
  launch.type='button';
  poster.src='/assets/w202-1997-exterior.jpg';
  poster.alt='';
  launch.append(poster,element('span','','Rotate W202 exterior in 3D'));
  const status=element('p',''); status.hidden=true; status.setAttribute('role','status');
  launch.onclick=async()=>{
    launch.disabled=true; status.hidden=true;
    try{
      await import('/assets/model-viewer-4.1.0.min.js');
      if(disposed)return;
      const viewer=element('model-viewer');
      if(typeof viewer.getCameraOrbit!=='function'){showTurntable();return;}
      viewer.setAttribute('alt','1997 Mercedes-Benz W202 exterior');
      viewer.setAttribute('camera-controls','');
      viewer.setAttribute('camera-orbit','35deg 74deg auto');
      viewer.setAttribute('loading','eager');
      viewer.setAttribute('poster',poster.src);
      viewer.setAttribute('shadow-intensity','0.7');
      viewer.addEventListener('error',showTurntable,{once:true});
      editor.native(viewer);
      viewer.setAttribute('src','/api/models/w202-1997.glb');
      stage.replaceChildren(viewer);
    }catch{showTurntable();}
  };
  function showTurntable(){
    if(disposed)return;
    const orbit=element('div','w202-turntable');
    let frame=0,drag=null;
    orbit.tabIndex=0;
    orbit.setAttribute('role','slider');
    orbit.setAttribute('aria-label','Rotate W202 exterior');
    orbit.setAttribute('aria-valuemin','0');
    orbit.setAttribute('aria-valuemax','345');
    function rotate(next){
      frame=((next%24)+24)%24;
      orbit.style.backgroundPosition=(frame%4)*100/3+'% '+Math.floor(frame/4)*20+'%';
      editor.rotate(frame);
      orbit.setAttribute('aria-valuenow',String(frame*15));
      orbit.setAttribute('aria-valuetext',frame*15+' degrees');
    }
    orbit.onpointerdown=e=>{
      if(!e.isPrimary||e.button!==0)return;
      drag={x:e.clientX,frame};
      orbit.setPointerCapture(e.pointerId);
    };
    orbit.onpointermove=e=>{
      if(!drag||!e.isPrimary)return;
      const step=Math.max(10,orbit.clientWidth/24);
      rotate(drag.frame-Math.round((e.clientX-drag.x)/step));
    };
    orbit.onpointerup=orbit.onpointercancel=orbit.onlostpointercapture=()=>{drag=null;};
    orbit.onkeydown=e=>{
      if(e.key!=='ArrowLeft' && e.key!=='ArrowRight')return;
      e.preventDefault();
      rotate(frame+(e.key==='ArrowLeft'?-1:1));
    };
    stage.replaceChildren(orbit);
    editor.turntable(orbit,0);
    rotate(0);
    status.textContent='Drag left or right, or use the arrow keys to rotate.';
    status.hidden=false;
    orbit.focus();
  }
  stage.append(launch);
  const credit=element('figcaption'),source=element('a','','Res1n on Sketchfab'),license=element('a','','CC BY 4.0');
  source.href='https://sketchfab.com/3d-models/1997-mercedes-c-class-w202-d367d28eee22450da57ab4b7a2f0c56d';
  license.href='https://creativecommons.org/licenses/by/4.0/';
  credit.append(element('span','','1997 W202 sedan exterior · '),source,element('span','',' · '),license);
  const download=element('a','','Download GLB');
  download.href='/api/models/w202-1997.glb';
  download.download='w202-1997.glb';
  credit.append(element('span','',' · '),download);
  figure.disposeExterior=()=>{disposed=true;editor.dispose();};
  figure.append(stage,status,tools,credit);
  editor.start();
  return figure;
}


function vehicleExteriorKind(vehicle) {
  if(!vehicle)return null;
  if(isMercedesPaintVehicle(vehicle)){
    return builtinBlueprintFor(vehicle)?.key==='w202-c280-dimensions' ? 'w202' : 'paint';
  }
  return matchingCarModels(vehicle).length ? 'models' : null;
}

function vehicleExterior(vehicle,request,kind) {
  const models=matchingCarModels(vehicle).filter(model=>kind!=='w202' || model.src!=='/api/models/w202-1997.glb');
  const browser=models.length?carModelBrowser(models,{vehicle,paintEnabled:kind==='paint'}):null;
  if(kind==='models'){
    browser.disposeExterior=browser.disposeModels;
    return browser;
  }
  if(kind==='w202'){
    const figure=w202Exterior(vehicle,request);
    if(browser){
      figure.append(browser);
      const dispose=figure.disposeExterior;
      figure.disposeExterior=()=>{browser.disposeModels();dispose();};
    }
    return figure;
  }
  const root=APGWorkMap.el('section','mercedes-exterior');
  const tools=APGWorkMap.el('div','w202-tools');
  const editor=mercedesExteriorEditor(vehicle,tools,request,browser?.setCarPaint);
  root.append(tools);
  if(browser)root.append(browser);
  root.disposeExterior=()=>{editor.dispose();browser?.disposeModels();};
  editor.start();
  return root;
}
