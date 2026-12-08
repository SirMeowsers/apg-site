import { builtinBlueprintFor, blueprintGenerationConflict, isMercedesPaintVehicle } from './blueprint-builtins.mjs';
import { sourcedCarModels, sourcedCarPreviews } from './car-model-entries.mjs';

export const CAR_MODELS = sourcedCarModels;
export const carModelFiles = new Map([...CAR_MODELS, ...sourcedCarPreviews].map(asset => [asset.src, asset]));

function carModelWords(value) {
  return String(value || '').normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
    .toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim().replace(/\s+/g, ' ');
}

function catalogMake(value) {
  const make = carModelWords(value);
  if (['mercedes', 'mercedes benz', 'mercedesbenz', 'benz', 'mbz'].includes(make)) return 'mercedes benz';
  if (make === 'vw') return 'volkswagen';
  if (make === 'chevy') return 'chevrolet';
  return make;
}

function hasCarName(words, name) {
  return Boolean(name) && (' ' + words + ' ').includes(' ' + name + ' ');
}

function modelBadgeWords(value) {
  // Normalize badge spacing without collapsing ordinary words such as Grand Cherokee.
  return carModelWords(value)
    .replace(/\b(sl|slk|e|c|s|cl|w|r|v|x|a|g|gl|cls|clk) (\d{2,3})\b/g, '$1$2')
    .replace(/\b(\d{3}) (ce|sec|sl|sel|se|d|e)\b/g, '$1$2');
}

function modelBodyStyle(value) {
  const word = carModelWords(value).match(/\b(sedan|saloon|coupe|wagon|estate|convertible|cabrio(?:let)?|roadster|hatchback|suv|truck|pickup|van)\b/)?.[1];
  return ({saloon:'sedan', estate:'wagon', cabrio:'convertible', cabriolet:'convertible', roadster:'convertible', pickup:'truck'})[word] || word;
}

function mercedesChassisWord(words) {
  // C280/S500 are badges; only recognized series numbers count as C/S chassis.
  return words.match(/\b(?:[wvrx]\d{3}[a-z]?|[acs](?:107|123|124|126|129|140|202|203|204|205|206|207|208|209|210|211|212|213|214|215|216|217|218|219|238))\b/)?.[0];
}

const modelMakeNames = new Map(CAR_MODELS.map(asset => [carModelWords(asset.make),catalogMake(asset.make)]));
for (const name of ['chevy', 'vw', 'mercedes', 'mercedesbenz', 'benz', 'mbz']) modelMakeNames.set(name,catalogMake(name));

export function matchingCarModels(vehicle) {
  if (!vehicle) return [];
  const model = modelBadgeWords(vehicle.model);
  const label = modelBadgeWords(vehicle.label);
  const labelYear = Number(label.match(/\b(?:19|20)\d{2}\b/)?.[0]);
  const year = Number(vehicle.year) || labelYear;
  const labelAgrees = (!model || hasCarName(label,model)) && (!labelYear || year === labelYear);
  const words = labelAgrees ? [model,label].join(' ').trim() : model;
  const labelMake = [...modelMakeNames].find(([name]) => hasCarName(words,name));
  let make = catalogMake(vehicle.make) || labelMake?.[1];
  const explicitChassis = mercedesChassisWord(words);
  if (!make && (explicitChassis || isMercedesPaintVehicle({label:words}))) make = 'mercedes benz';
  if (!make) return [];
  const body = modelBodyStyle(vehicle.body_style) || modelBodyStyle(words);
  // Classic vehicle records sometimes carry the entire identity in one display label.
  const labelModel = labelMake ? (' ' + label + ' ').replace(' ' + labelMake[0] + ' ', ' ')
    .replace(/\b(?:19|20)\d{2}\b/g, '').trim() : '';
  const requestedModel = model || labelModel;

  let family;
  if (make === 'mercedes benz') {
    const identity = {...vehicle,make:'Mercedes-Benz',label:labelAgrees ? label : '',model,year};
    if (blueprintGenerationConflict(identity)) return [];
    const key = builtinBlueprintFor(identity)?.key;
    family = key === 'w202-c280-dimensions' ? 'w202' : key;
  }
  return CAR_MODELS.filter(asset => {
    if (asset.manualOnly || catalogMake(asset.make) !== make) return false;
    const assetBody = modelBodyStyle(asset.bodyStyle) || modelBodyStyle(asset.label);
    if (body && assetBody && body !== assetBody) return false;
    const assetWords = modelBadgeWords(asset.label);
    const chassis = modelBadgeWords(asset.chassis) || (make === 'mercedes benz' && mercedesChassisWord(assetWords));
    const sameChassis = chassis && (hasCarName(words,chassis) || family === chassis);
    if (make === 'mercedes benz' && chassis && ((explicitChassis && explicitChassis !== chassis) || (family && family !== chassis))) return false;

    const statedYear = Number(asset.year || assetWords.match(/\b(?:19|20)\d{2}\b/)?.[0]);
    const firstYear = Number(asset.yearMin) || statedYear;
    const lastYear = Number(asset.yearMax) || statedYear;
    // Related references can span years inside a confirmed chassis generation.
    // An unqualified badge alone cannot extend an asset's published model year.
    if (year && ((firstYear && year < firstYear) || (lastYear && year > lastYear))
        && !(family && chassis === family)) return false;
    if (sameChassis) return true;
    if (make === 'mercedes benz' && chassis && year && !(firstYear && year >= firstYear && year <= lastYear)) return false;

    const aliases = [asset.model, ...(asset.aliases || [])].map(modelBadgeWords).filter(Boolean);
    if (aliases.some(name => hasCarName(words, name))) return true;
    if (!requestedModel || /^(?:car|coupe|sedan|wagon|truck|suv|sport|convertible|class)$/.test(requestedModel)) return false;
    return hasCarName(modelBadgeWords(asset.model), requestedModel);
  });
}
