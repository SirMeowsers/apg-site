// Each editor owns one vehicle. Serialize mutations and merge independent edits
// from other sessions without overwriting a conflicting change to the same pin.
function mercedesExteriorEditor(vehicle, tools, get, onPaint) {
  const element=APGWorkMap.el;
  const endpoint='/api/garage/vehicles/'+encodeURIComponent(vehicle.id)+'/exterior';
  const paintStatus=element('p','w202-edit-status');
  paintStatus.setAttribute('role','status');
  let state,paintControl,pins,viewer,orbit,frame=0,color=null,paintVersion=0,disposed=false;
  let saving=Promise.resolve(),loading,paintPending=false;

  const paintIdentity = snapshot => [snapshot.paint_code ?? null, snapshot.paint];
  function attachIssues() {
    if(disposed || !state || (!viewer && !orbit))return;
    if(!pins){
      pins=createW202Issues({
        pins:state.issues,editable:true,
        savePin:issue=>mutate('PUT','/issues/'+encodeURIComponent(issue.id),{issue},s=>s.issues.find(p=>p.id===issue.id)),
        removePin:id=>mutate('DELETE','/issues/'+encodeURIComponent(id),{},s=>s.issues.find(p=>p.id===id))
      });
      tools.append(pins.controls);
    }
    if(orbit)pins.attachTurntable(orbit,frame);
    if(viewer)pins.attachViewer(viewer);
  }

  function previewPaint(next) {
    color=next;
    onPaint?.(color);
    if(viewer?.model)W202Paint.applyNative(viewer,color);
    if(orbit)W202Paint.applyTurntable(orbit,color);
  }
  function displaySavedPaint() {
    W202Paint.setControl(paintControl,state);
    previewPaint(state.paint);
  }
  function mutate(method,path,body,readValue) {
    const task=saving.then(async()=>{
      const priorValue=readValue(state),priorPaint=JSON.stringify(paintIdentity(state)),priorIssues=state.issues;
      const write=()=>get(endpoint+path,method,{...body,expected_revision:state.revision});
      try {
        state=await write();
      } catch(error) {
        if(error.status!==409)throw error;
        state=await get(endpoint);
        if(!disposed){
          pins?.setPins(state.issues);
          if(path && !paintPending)displaySavedPaint();
        }
        if(JSON.stringify(readValue(state))!==JSON.stringify(priorValue))
          throw new Error('This vehicle was updated elsewhere. Review the saved change and try again.');
        state=await write();
      }
      if(!disposed){
        if(JSON.stringify(priorIssues)!==JSON.stringify(state.issues))pins?.setPins(state.issues);
        if(path && !paintPending && JSON.stringify(paintIdentity(state))!==priorPaint)displaySavedPaint();
      }
      return state;
    });
    saving=task.catch(()=>{});
    return task;
  }
  async function commitPaint(value) {
    const version=++paintVersion;
    paintPending=true;
    paintStatus.textContent='Saving paint…';
    try {
      await mutate('PATCH','',value,paintIdentity);
      if(!disposed && version===paintVersion){
        displaySavedPaint();
        paintStatus.textContent='Paint saved.';
      }
    }catch(error){
      if(!disposed && version===paintVersion){displaySavedPaint();paintStatus.textContent=error.message;}
    }finally{
      if(version===paintVersion)paintPending=false;
    }
  }
  async function open() {
    try {
      state=await get(endpoint);
      if(disposed)return;
      paintControl=W202Paint.control(state,commitPaint,previewPaint,vehicle);
      tools.replaceChildren(paintControl,paintStatus);
      previewPaint(state.paint);
      attachIssues();
    }catch(error){
      if(disposed)return;
      const retry=element('button','secondary','Retry exterior controls');
      retry.type='button'; retry.onclick=()=>{retry.disabled=true;loading=open();};
      tools.replaceChildren(element('p','w202-edit-status',error.message),retry);
    }
  }
  return {
    start(){loading??=open();return loading;},
    dispose(){disposed=true;pins?.dispose();orbit=null;viewer=null;},
    native(el){
      viewer=el;orbit=null;
      viewer.addEventListener('load',()=>{if(viewer===el)previewPaint(color);});
      attachIssues();
    },
    turntable(el,currentFrame){
      viewer=null;orbit=el;frame=currentFrame;
      if(state)previewPaint(color);
      attachIssues();
    },
    rotate(next){
      frame=next;
      if(orbit && state)W202Paint.syncFrame(orbit);
      pins?.setFrame(next);
    }
  };
}
