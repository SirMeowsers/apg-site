const blueprintViewNames = Object.freeze({side:'Side',front:'Front',rear:'Rear',top:'Top'});
function bundledDrawing(art) {
  if (!art) return null;
  const views = bundledBlueprintViews[art.key] || {};
  const side = {src:'/assets/'+art.key+'-blueprint.png',...views.side,mirror:art.mirror ?? views.side?.mirror ?? false};
  return {...art,views:{...views,side}};
}
function blueprintFor(vehicle) {
  if (vehicle.blueprint_key==='schematic') return null;
  const reviewed = vehicle.blueprint;
  const selected=vehicle.blueprint_key;
  if (reviewed?.key && (!selected || reviewed.key===selected) && !Object.hasOwn(archivedBlueprintReferences,reviewed.key) && Object.keys(blueprintViewNames).some(view=>reviewed.views?.[view]?.src)) return reviewed;
  if (selected) return null;
  return bundledDrawing(builtinBlueprintFor(vehicle));
}
function primaryBlueprintView(art) {
  return Object.keys(blueprintViewNames).find(view=>art?.views?.[view]?.src);
}
function blueprintLocations(vehicle, points) {
  const legacy = legacyBlueprintKey(vehicle);
  const art = blueprintFor(vehicle);
  const choices = [];
  const groupRefs = new Map((vehicle.blueprint_history || []).map(item=>[item.key,item]));
  function add(drawing, view, reference, historic=false) {
    if (choices.some(item=>item.drawing===drawing && item.view===view)) return;
    const generic = drawing==='schematic';
    const source = reference?.views?.[view];
    const label = generic && art ? 'General diagram' : blueprintViewNames[view];
    choices.push({drawing,view,src:source?.src,mirror:!!source?.mirror,width:source?.width,height:source?.height,
      caption:reference?.caption || (generic?'General side-view diagram':'Earlier drawing'),
      alt:view==='side'&&reference?.alt ? reference.alt : (reference?.caption || vehicle.label)+' · '+blueprintViewNames[view]+' view',
      label:historic && !generic ? label+' · '+(reference?.caption || 'earlier drawing') : label,
      generic,historic,unavailable:!generic && !source?.src, reference, id:drawing+'/'+view});
  }
  if (art) {
    groupRefs.set(art.key,art);
    for (const view of Object.keys(blueprintViewNames)) if (art.views[view]?.src) add(art.key,view,art);
  } else add('schematic','side',null);
  for (const point of points) {
    const drawing = point.drawing || legacy, view = point.view || 'side';
    if (!Object.hasOwn(blueprintViewNames,view) || choices.some(item=>item.drawing===drawing && item.view===view)) continue;
    const previous = (Object.hasOwn(archivedBlueprintReferences,drawing) ? archivedBlueprintReferences[drawing] : groupRefs.get(drawing)) ||
      bundledDrawing([nissanHatchBlueprint,...blueprintCatalog,...explicitChassisBlueprints].find(ref=>ref.key===drawing) ||
        (drawing==='w202-user-four-view' ? {key:drawing,caption:'Earlier W202 four-view drawing'} : null));
    add(drawing,view,previous,true);
  }
  return {choices,legacy};
}
function pointOnBlueprint(point, location, legacy) {
  return (point.drawing || legacy) === location.drawing && (point.view || 'side') === location.view;
}
function thumbnailBlueprint(art) {
  const view = primaryBlueprintView(art);
  if (!view) return null;
  return {...art.views[view],alt:(view==='side' && art.alt) || art.caption+' · '+blueprintViewNames[view]+' view'};
}
