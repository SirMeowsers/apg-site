// Model-family references, never inferred from body style alone. Add only inspected,
// licensed or user-supplied artwork and a matching provenance entry to this catalog.
const nissanHatchBlueprint = {key:'s12-hatch',caption:'1984 Japanese-market S12 hatchback reference',alt:'Side profile of a 1984 Japanese-market Nissan S12 hatchback. Year, market and trim may differ.'};
function matchesNissanHatch(vehicle, name, year) {
  if (!Number.isInteger(Number(year)) || year < 1984 || year > 1988 || (vehicle.make && vehicle.make.trim().toLowerCase() !== 'nissan')) return false;
  if (/\b(?:Toyota|Datsun|Honda|Ford|Mercedes|BMW|Mazda|Mitsubishi|Subaru|Hyundai|Acura|Lexus|Volkswagen|Chevrolet)\b/i.test(name)) return false;
  if (!/\bNissan\b/i.test(name) || !/\b(?:200[ -]?SX|Silvia|Gazelle)\b/i.test(name)) return false;
  if ([...name.matchAll(/\b(?:19|20)\d{2}\b/g)].some(match=>Number(match[0])!==Number(year))) return false;
  if (/\b(?:S[ -]?(?:10|110|13|14|15)|B[ -]?(?:13|14|15)|[RWV][ -]?\d{3}|coupe|coupé|notchback|sedan|wagon|estate|cabrio|convertible|roadster|truck)\b/i.test(name)) return false;
  const body=vehicle.body_style || 'unknown';
  return body==='hatchback' || (body==='unknown' && /\b(?:hatch(?:back)?|liftback)\b/i.test(name));
}
const blueprintCatalog=[
 {key:'r170',chassis:/\bR[ -]?170\b/i,models:/\bSLK\s*(?:200|230|320|32)\b/i,standaloneModels:/\bSLK\s*(?:230|320|32)\b/i,min:1996,max:2004,inferMin:1997,inferMax:2003,caption:'R170 SLK reference',alt:'Sourced side-profile blueprint of a 1996 Mercedes-Benz R170 SLK230; exact year, trim and facelift may differ'},
 {key:'econoline',mirror:true,van:true,chassis:/$a/,models:/\b(?:E[ -]?(?:150|250|350)|Econoline|Club\s+Wagon)\b/i,min:1992,max:2002,inferMin:1992,inferMax:2002,caption:'1997 Econoline van reference',alt:'Sourced side-profile blueprint of a 1997 Ford Econoline passenger van; exact year, trim, wheelbase and body length may differ'},
 {key:'r129',chassis:/\bR[ -]?129\b/i,models:/\b(?:SL\s*(?:280|300|320|500|600)|(?:280|300|320|500|600)\s*SL)\b/i,min:1989,max:2001,inferMin:1990,inferMax:2000,caption:'1992 R129 AMG reference',alt:'Sourced side-profile blueprint of a 1992 Mercedes-Benz R129 500SL AMG; not an exact stock 1996 SL500'},
 {key:'w140',chassis:/\b[WV][ -]?140\b/i,models:/\b(?:S\s*(?:280|300|320|350|400|420|500|600)|(?:300|400|420|500|600)\s*SE[LD]?)\b/i,min:1991,max:1998,inferMin:1992,inferMax:1997,sedan:true,caption:'W140 sedan reference',alt:'Sourced side-profile blueprint of a 1994 Mercedes-Benz W140 sedan; trim, year and wheelbase may differ'},
 {key:'w202',mirror:true,chassis:/\bW[ -]?202\b/i,models:/\bC\s*(?:180|200|220|230|240|250|280|36|43)\b/i,min:1993,max:2000,inferMin:1994,inferMax:1999,sedan:true,caption:'W202 sedan reference',alt:'Sourced side-profile blueprint of a Mercedes-Benz W202 sedan; exact year and trim not specified'},
 {key:'w203',mirror:true,chassis:/\bW[ -]?203\b/i,models:/\bC\s*(?:160|180|200|220|230|240|270|280|320|350|32|55)\b/i,min:2000,max:2007,inferMin:2001,inferMax:2006,sedan:true,caption:'2004 W203 sedan reference',alt:'Sourced side-profile blueprint of a 2004 Mercedes-Benz W203 C-Class sedan; exact year, trim and facelift may differ'},
 {key:'w210',chassis:/\bW[ -]?210\b/i,models:/\bE\s*(?:200|220|230|240|250|270|280|290|300|320|420|430|36|50|55)\b/i,min:1995,max:2002,inferMin:1996,inferMax:2001,sedan:true,caption:'W210 sedan reference',alt:'User-supplied side-profile blueprint of a Mercedes-Benz W210 E-Class sedan; exact year, trim and facelift may differ'}
];
// New references deliberately require a known chassis, model year and body.
// Keep separate from blueprintCatalog: legacy pin coordinates must never be reassigned.
const explicitChassisBlueprints=[
  {
    "key": "w124",
    "chassisCode": "W124",
    "body": "sedan",
    "modelClass": "E",
    "min": 1986,
    "max": 1988,
    "generationMin": 1984,
    "generationMax": 1995,
    "caption": "Early W124 sedan reference",
    "alt": "Sourced early Mercedes-Benz W124 sedan four-view reference; exact model year, market and trim may differ."
  }
];
function explicitMercedesInputs(vehicle) {
  if (!/^(?:Mercedes(?:[- ]Benz)?|Benz)$/i.test(String(vehicle.make || '').trim())) return null;
  const year=Number(vehicle.year),model=String(vehicle.model || '').trim();
  if (!Number.isInteger(year) || !model) return null;
  const label=String(vehicle.label || '');
  const consistentLabel=label.toLowerCase().includes(model.toLowerCase()) && [...label.matchAll(/\b(?:19|20)\d{2}\b/g)].every(m=>Number(m[0])===year);
  const text=model+' '+(consistentLabel?label:'');
  const codes=[...new Set([...text.matchAll(/\b(?:[RWVCSAX][ -]?\d{3}|CL[ -]?203)\b/gi)].map(m=>m[0].replace(/[ -]/g,'').toUpperCase()).filter(code=>!/^[CS]\d{3}$/.test(code)||/^[CS](?:107|123|124|126|140|202|203|204|205|206|207|208|209|210|211|212|213|214|215|216|217|218|219|238)$/.test(code)))];
  return {year,model,text,codes};
}
function explicitChassisBlueprintFor(vehicle) {
  const input=explicitMercedesInputs(vehicle);
  if (!input || input.codes.length!==1) return null;
  const {year,text,codes}=input;
  return explicitChassisBlueprints.find(art=>art.chassisCode===codes[0] && year>=art.min && year<=art.max && vehicle.body_style===art.body &&
    !(art.body==='sedan' ? /\b(?:coupe|coupé|wagon|estate|cabrio\w*|convertible|roadster|hatchback|SUV|truck)\b/i : /\b(?:sedan|wagon|estate|hatchback|SUV|truck)\b/i).test(text) &&
    ![...text.matchAll(/\b(SLK|SL|CLK|CLS|CL|C|E|S)\s*\d{2,3}\b/gi)].some(m=>m[1].toUpperCase()!==art.modelClass)) || null;
}

function legacyFamilyFor(v,name,year){
 const mercedes=/\b(?:Mercedes(?:-Benz)?|Benz)\b/i.test(name),body=v.body_style||'unknown';
 const explicit=[...name.matchAll(/\b(?:[RWV][ -]?\d{3}|CL[ -]?203|C[ -]?(?:107|140|215|216|217)|S[ -]?(?:123|124|202|203|204|205|206|210|211|212|213|214))\b/gi)].map(x=>x[0].replace(/[ -]/g,''));
 return blueprintCatalog.find(a=>{
  if(a.van)return !explicit.length&&/\bFord\b/i.test(name)&&!mercedes&&['unknown','truck','wagon','van'].includes(body)&&!/\b(?:cutaway|pickup|box\s*truck|RV|camper|motorhome)\b/i.test(name)&&year!==null&&year>=a.inferMin&&year<=a.inferMax&&a.models.test(name);
  if(a.sedan&&(!['unknown','sedan'].includes(body)||/\b(?:coupe|wagon|estate|roadster|convertible|cabrio|hatchback|SUV|truck|CL\s*\d{3})\b/i.test(name)))return false;
  if(!a.sedan&&(!['unknown','roadster','coupe'].includes(body)||/\b(?:sedan|wagon|estate|hatchback|SUV|truck)\b/i.test(name)))return false;
  if(explicit.length)return explicit.every(code=>a.chassis.test(code))&&(year===null||(year>=a.min&&year<=a.max));
  if(a.standaloneModels&&a.standaloneModels.test(name)&&(!v.make||/^(?:Mercedes(?:[- ]Benz)?|Benz)$/i.test(v.make.trim()))&&year!==null&&year>=a.min&&year<=a.max)return true;
  return mercedes&&year!==null&&year>=a.inferMin&&year<=a.inferMax&&a.models.test(name);
 })||null;
}

function matchVehicleText(vehicle, name, year) {
  return matchesNissanHatch(vehicle,name,year) ? nissanHatchBlueprint : legacyFamilyFor(vehicle,name,year);
}
function vehicleMatchInputs(vehicle) {
  const name=[vehicle.make,vehicle.model,vehicle.label].filter(Boolean).join(' ');
  const year=Number(vehicle.year) || Number(name.match(/\b(?:19|20)\d{2}\b/)?.[0]) || null;
  return {name,year};
}
export function blueprintGenerationConflict(vehicle) {
  const year=Number(vehicle.year || (vehicle.label || '').match(/\b(?:19|20)\d{2}\b/)?.[0]);
  if(!Number.isInteger(year)||!year)return false;
  const label=vehicle.label || '',model=vehicle.model || '';
  const labelYears=[...label.matchAll(/\b(?:19|20)\d{2}\b/g)].map(m=>Number(m[0]));
  const consistentLabel=(!labelYears.length||labelYears.every(y=>y===year)) && (!model||label.toLowerCase().includes(model.toLowerCase()));
  const text=model+' '+(consistentLabel?label:'');
  const explicit=[...text.matchAll(/\b(?:[RWV][ -]?\d{3}|C[ -]?205|S[ -]?12)\b/gi)].map(m=>m[0].replace(/[ -]/g,'').toLowerCase());
  for(const code of explicit){
    // S12 launched in 1983 globally; do not infer a North American market from a badge.
    if(code==='s12' && (year<1983||year>1988))return true;
    const added=explicitChassisBlueprints.find(a=>a.chassisCode.toLowerCase()===code);
    if(added && (year<added.generationMin||year>added.generationMax))return true;
    const family=blueprintCatalog.find(a=>a.key===code || a.chassis.test(code));
    if(family && (year<family.min||year>family.max))return true;
  }
  return false;
}
function originalBuiltinBlueprintFor(vehicle) {
  if(blueprintGenerationConflict(vehicle))return null;
  const {name,year}=vehicleMatchInputs(vehicle);
  const make=vehicle.make?.trim(),model=vehicle.model?.trim();
  if(!vehicle.year || !make || !model) return matchVehicleText(vehicle,name,year);
  // A customer may retain an old display name after identifying a different car.
  const nissan=/^Nissan$/i.test(make),ford=/^Ford$/i.test(make),mercedes=/^(?:Mercedes(?:[- ]Benz)?|Benz)$/i.test(make);
  if(!nissan && !ford && !mercedes) return null;
  const familyFitsMake=art=>art && (nissan?art.key==='s12-hatch':ford?art.key==='econoline':art.key!=='s12-hatch' && art.key!=='econoline');
  const direct=matchVehicleText(vehicle,[year,make,model].join(' '),year);
  const extra=matchVehicleText(vehicle,name,year);
  if(familyFitsMake(direct)) {
    // An otherwise consistent name can supply a missing body style, such as “S600 Coupe”.
    const label=vehicle.label || '';
    const labelMatchesYear=[...label.matchAll(/\b(?:19|20)\d{2}\b/g)].every(match=>Number(match[0])===year);
    const labelHasModel=label.toLowerCase().includes(model.toLowerCase());
    const bodyInLabel=/\b(?:coupe|wagon|estate|roadster|convertible|cabrio|hatchback|sedan|SUV|truck)\b/i.test(label);
    if(!extra && (!vehicle.body_style || vehicle.body_style==='unknown') && labelMatchesYear && labelHasModel && bodyInLabel) return null;
    return direct;
  }
  if(!familyFitsMake(extra)) return null;
  if(nissan) return /\b(?:200[ -]?SX|Silvia|Gazelle)\b/i.test(model) ? extra : null;
  const modelClass={w140:'S',w202:'C',w203:'C',w210:'E',r129:'SL',r170:'SLK'}[extra.key];
  const familyName=model.toUpperCase().replace(/[ -]CLASS$/,'').trim();
  return extra.chassis.test(model) || extra.models.test(model) || familyName===modelClass ? extra : null;
}

// Only these first seven model-family sheets could hold points before a drawing ID was saved.
export function legacyBlueprintKey(vehicle) {
  const {name,year}=vehicleMatchInputs(vehicle);
  return legacyFamilyFor(vehicle,name,year)?.key || 'schematic';
}

// A new coordinate frame: never replace the legacy w202 sheet used by older pins.
export function builtinBlueprintFor(vehicle) {
  if(blueprintGenerationConflict(vehicle))return null;
  const added=explicitChassisBlueprintFor(vehicle);
  if(added)return added;
  const reference=originalBuiltinBlueprintFor(vehicle);
  if(reference?.key==='w202') {
    return {...reference,key:'w202-c280-dimensions',mirror:false,caption:'W202 sedan dimension drawing',alt:'Mercedes-Benz W202 sedan side profile from the C180–C280 dimension sheet.'};
  }
  return reference;
}

export function isMercedesPaintVehicle(vehicle) {
  if (!vehicle) return false;
  const make=String(vehicle.make || '').trim();
  if (make) return /^(?:Mercedes(?:[- ]?Benz)?|Benz|MBZ)$/i.test(make);
  const label=String(vehicle.label || '').trim();
  if (/\b(?:Mercedes|Benz|MBZ)\b/i.test(label)) return true;
  // Older vehicle cards often consist entirely of a model badge and optional year.
  if (/^(?:(?:19|20)\d{2}\s+)?(?:SLK|SL|CLK|CLS|CL|S|C|E)[ -]?\d{3}(?:\s+(?:sedan|coupe|roadster|convertible|wagon))?$/i.test(label)) return true;
  // Legacy walk-ins may have just a chassis in the label and no structured make.
  const key=builtinBlueprintFor(vehicle)?.key;
  return ['w202-c280-dimensions','w140','w124','r129','r170','w203','w210'].includes(key);
}
