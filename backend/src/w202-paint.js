// Res1n’s W202 uses one glTF material named carpaint for the painted bodywork.
// The rendered turntable has a matching material mask for each of its 24 frames.
const W202Paint = (() => {
  const originalFactors = new WeakMap();
  const controlState = new WeakMap();
  const turntableLayers = new WeakMap();

  function normalized(color) {
    return typeof color === 'string' && /^#[0-9a-f]{6}$/i.test(color) ? color.toLowerCase() : null;
  }

  function applyNative(viewer, color) {
    const paint = viewer?.model?.materials?.find(material => material.name === 'carpaint');
    const pbr = paint?.pbrMetallicRoughness;
    if (!pbr) return;
    if (!originalFactors.has(pbr)) originalFactors.set(pbr, Array.from(pbr.baseColorFactor));
    // The model-viewer API interprets CSS color strings as sRGB and arrays as linear.
    pbr.setBaseColorFactor(normalized(color) ?? originalFactors.get(pbr));
  }

  function syncFrame(orbit) {
    const layer = turntableLayers.get(orbit);
    if (!layer) return;
    layer.style.maskPosition = orbit.style.backgroundPosition;
    layer.style.webkitMaskPosition = orbit.style.backgroundPosition;
  }

  function applyTurntable(orbit, color) {
    const hex = normalized(color);
    let layer = turntableLayers.get(orbit);
    if (!layer && hex) {
      layer = document.createElement('span');
      layer.className = 'w202-body-paint';
      layer.setAttribute('aria-hidden', 'true');
      orbit.prepend(layer);
      turntableLayers.set(orbit, layer);
    }
    if (layer) {
      layer.hidden = !hex;
      layer.style.backgroundColor = hex || 'transparent';
      syncFrame(orbit);
    }
  }

  function paintName(paint) {
    return paint.metallic && !/metallic/i.test(paint.name) ? paint.name + ' Metallic' : paint.name;
  }

  function option(value, text) {
    const item = document.createElement('option');
    item.value = value;
    item.textContent = text;
    return item;
  }

  function setControl(fieldset, saved) {
    const state = controlState.get(fieldset);
    if (!state) return;
    const code = saved?.paint_code || '';
    const hex = normalized(saved?.paint);
    const paint = MERCEDES_PAINTS.find(entry => entry.code === code);
    state.legacy?.remove();
    state.legacy = null;
    if (!code && hex) {
      state.legacy = option('custom', 'Previously saved custom color (' + hex + ')');
      state.select.append(state.legacy);
    }
    state.select.value = code || (hex ? 'custom' : '');
    state.chip.hidden = !hex;
    state.chip.style.backgroundColor = hex || 'transparent';
    if (paint) {
      const sample = hex ? 'Swatch is a screen approximation.' : 'No verified swatch available.';
      state.note.textContent = 'DB ' + code + ' · ' + paintName(paint) + '. ' + sample;
    } else {
      state.note.textContent = hex ? 'No factory code is recorded for this color.' : 'Match the code on your vehicle’s paint plate or data card.';
    }
  }

  // These are the four classes named on the U.S. 1996 factory availability chart.
  function class1996(vehicle) {
    const modelText = [vehicle?.model, vehicle?.label].filter(Boolean).join(' ');
    const badge = modelText.match(/\b(SL|C|E|S)(?:[ -]?Class\b|[ -]?\d{2,3}\b)/i);
    const chassis = modelText.match(/\b(W202|W210|[WVC]140|R129)\b/i)?.[1].toUpperCase();
    return {W202:'C', W210:'E', W140:'S', V140:'S', C140:'S', R129:'SL'}[chassis] || badge?.[1].toUpperCase();
  }

  function control(initial, onCommit, onPreview, vehicle) {
    const fieldset = document.createElement('fieldset');
    fieldset.className = 'w202-paint-control';
    const label = document.createElement('label');
    label.textContent = 'Mercedes-Benz exterior paint';
    const select = document.createElement('select');
    select.setAttribute('aria-label', 'Mercedes-Benz exterior paint code');
    select.append(option('', 'No factory paint selected'));
    const year = Number(vehicle?.year) || Number(vehicle?.label?.match(/\b(?:19|20)\d{2}\b/)?.[0]);
    const inYear = MERCEDES_PAINTS.filter(paint => paint.years.includes(year));
    function addGroup(title, paints) {
      if (!paints.length) return;
      const group = document.createElement('optgroup');
      group.label = title;
      for (const paint of paints) {
        group.append(option(paint.code, paint.code + ' · ' + paintName(paint)));
      }
      select.append(group);
    }
    const modelClass = year === 1996 && class1996(vehicle);
    const forClass = modelClass ? inYear.filter(paint => paint.classes1996?.includes(modelClass)) : [];
    const yearlyLabel = year >= 1997 && year <= 1999 ? year + ' U.S. E-Class catalog'
      : year === 1994 ? '1994 Canadian catalog' : 'Listed in ' + year + ' catalogs';
    if (forClass.length) {
      addGroup('1996 U.S. ' + modelClass + '-Class factory colors', forClass);
      addGroup('Other 1996 catalog colors', inYear.filter(paint => !forClass.includes(paint)));
    } else {
      addGroup(yearlyLabel, inYear);
    }
    addGroup(inYear.length ? 'Other catalog years' : 'Mercedes-Benz catalog colors',
      MERCEDES_PAINTS.filter(paint => !paint.years.includes(year)));
    label.append(select);
    const chip = document.createElement('span');
    chip.className = 'factory-paint-chip';
    chip.setAttribute('aria-hidden', 'true');
    const note = document.createElement('span');
    note.className = 'factory-paint-note';
    const detail = document.createElement('div');
    detail.className = 'factory-paint-detail';
    detail.append(chip, note);
    fieldset.append(label, detail);
    controlState.set(fieldset, {select, chip, note});
    setControl(fieldset, initial);

    select.onchange = () => {
      if (select.value === 'custom') return;
      const paint = MERCEDES_PAINTS.find(entry => entry.code === select.value);
      const next = {paint_code: paint?.code || null, paint: paint ? mercedesPaintHex(paint, vehicle) : null};
      setControl(fieldset, next);
      onPreview?.(next.paint);
      onCommit(paint ? {paint_code: paint.code} : {paint: null});
    };
    return fieldset;
  }

  return {applyNative, applyTurntable, syncFrame, control, setControl};
})();
