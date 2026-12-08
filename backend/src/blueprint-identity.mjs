const blueprintMakes = [
  'Acura','Alfa Romeo','Alpine','AMC','Aston Martin','Audi','Austin','Bentley','BMW','Buick','BYD','Cadillac','Chevrolet','Chrysler',
  'Citroën','Cupra','Dacia','Daewoo','Daihatsu','Datsun','DeLorean','Dodge','Eagle','Ferrari','Fiat','Fisker','Ford','Freightliner',
  'Genesis','Geo','GMC','Honda','Hummer','Hyundai','Infiniti','International','Isuzu','Jaguar','Jeep','Kia','Koenigsegg',
  'Lada','Lamborghini','Lancia','Land Rover','Lexus','Lincoln','Lotus','Lucid','Maserati','Mazda','McLaren','Mercedes-Benz',
  'Mercury','MG','Mini','Mitsubishi','Nissan','Oldsmobile','Opel','Peugeot','Plymouth','Polestar','Pontiac','Porsche','Ram',
  'Renault','Rivian','Rolls-Royce','Rover','Saab','Saturn','Scion','Seat','Škoda','Smart','Subaru','Suzuki','Tesla',
  'Toyota','Triumph','Vauxhall','Volkswagen','Volvo','Yugo'
];
function blueprintNormalized(value) {
  return String(value || '').normalize('NFKD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/[^a-z0-9]+/g,' ').trim();
}
const blueprintMakeAliases = new Map(blueprintMakes.map(make=>[blueprintNormalized(make),make]));
for (const [alias,make] of [['mercedes','Mercedes-Benz'],['mbz','Mercedes-Benz'],['benz','Mercedes-Benz'],['vw','Volkswagen'],['chevy','Chevrolet'],['alfa','Alfa Romeo']]) blueprintMakeAliases.set(alias,make);
const blueprintMakeNames = [...blueprintMakeAliases.keys()].sort((a,b)=>b.length-a.length);
const blueprintBodyAliases = {sedan:'sedan',saloon:'sedan',coupe:'coupe',notchback:'coupe',hatch:'hatchback',hatchback:'hatchback',liftback:'hatchback',
  wagon:'wagon',estate:'wagon',roadster:'roadster',convertible:'roadster',cabriolet:'roadster',suv:'suv',crossover:'suv',truck:'truck',pickup:'truck',van:'van',minivan:'van'};
const labelModels = {
  Acura:['Integra','Legend','NSX','RSX','TL','TSX','MDX','RDX'],
  Audi:['TT','Quattro','A3','A4','A6','A8','Q5','Q7','R8'],BMW:['M3','M4','M5','X3','X5'],
  Chevrolet:['Camaro','Corvette','Chevelle','Malibu','Impala','Silverado','Tahoe','Suburban','Bel Air','El Camino'],
  Dodge:['Challenger','Charger','Dart','Viper','Durango','Caravan'],Ford:['Mustang','Bronco','Ranger','Econoline','Club Wagon','Explorer','Expedition','Focus','Fiesta','Falcon','Transit'],
  Honda:['Civic','Accord','Prelude','Integra','Del Sol','CR-V','CRX','Fit','Odyssey','Pilot','S2000'],
  Hyundai:['Elantra','Sonata','Ioniq','Veloster','Tucson'],Jeep:['Wrangler','Grand Cherokee','Cherokee','Gladiator','Renegade'],
  Kia:['Soul','Sportage','Forte','Sorento','Stinger'],Lexus:['LS','SC','IS','ES','GS','GX','RX','LX','LC'],
  Mazda:['MX-5','Miata','RX-7','RX-8','Mazdaspeed','Protege','Mazda3','Mazda6','3','6'],
  Mitsubishi:['Lancer Evolution','Lancer','Eclipse','Galant','Montero','Mirage'],
  Nissan:['200SX','240SX','180SX','300ZX','280ZX','350Z','370Z','Skyline','Silvia','Gazelle','Fairlady Z','GT-R','Sentra','Altima','Maxima','Frontier','Pathfinder','Leaf','Versa','Rogue'],
  Porsche:['911','Boxster','Cayman','Taycan','Panamera','Cayenne','Macan'],Subaru:['Impreza WRX','WRX','Impreza','Outback','Forester','Legacy','BRZ','Crosstrek'],
  Tesla:['Model S','Model 3','Model X','Model Y','Roadster','Cybertruck'],
  Toyota:['Land Cruiser','GR Corolla','GR Supra','GR86','Celica','Supra','Corolla','Camry','Tacoma','Tundra','4Runner','Prius','RAV4','Sienna','MR2','Cressida'],
  Volkswagen:['Golf','GTI','Jetta','Beetle','Passat','Tiguan','Bus','Transporter'],Volvo:['Amazon','XC90','XC60','V70','S60','240','740']
};
function labelModel(make, tail) {
  if (make==='Nissan') tail=tail.replace(/^(\d{3}) (sx|zx)\b/,'$1$2');
  const options=labelModels[make] || [];
  const named=options.find(name=>tail===blueprintNormalized(name) || tail.startsWith(blueprintNormalized(name)+' '));
  if (named && !(make==='Lexus' && /^(ls|sc|is|es|gs|gx|rx|lx|lc)$/i.test(named))) return named;
  // For unstructured walk-in labels only lift a recognizable automotive model code.
  const model = tail.match(/^(?:([a-z]{1,4})[ -]?(\d{1,4})([a-z]{0,3})|(\d{2,4})([a-z]{1,3}))(?: |$)/i);
  return model ? model[0].trim().replace(/ /g,'').toUpperCase() : '';
}
function modelCode(text) {
  return text.normalize('NFKC').trim().replace(/\s+/g,' ').replace(/^(\d+)[ -]+(SX|ZX|SL|SEL)$/i,'$1$2')
    .replace(/^(SLK|SL|CLK|CLS|GLK|GLS|GLC|GLE|S|C|E|CL|LS|SC|GS|LX|GX)\s+(\d{2,4})$/i,'$1$2');
}
function blueprintModelText(value) {
  if (typeof value!=='string') return '';
  const model=modelCode(value);
  if (!model || model.length>54 || !/^[\p{L}\d][\p{L}\d .+-]{0,53}$/u.test(model) || model.split(' ').length>6 ||
      /\b(?:vin|plate|owner|customer|invoice|phone|email|call|street|avenue|repair|client|registration)\b/i.test(model) || /\d{5}|\b[A-HJ-NPR-Z0-9]{17}\b/i.test(model)) return '';
  return model;
}
function canonicalBlueprintModel(make, model) {
  const flat=blueprintNormalized(model);
  const named=(labelModels[make]||[]).find(name=>blueprintNormalized(name)===flat);
  return named || (/\d/.test(model) || /^[A-Z0-9+-]+$/.test(model) ? model.toUpperCase() : model.replace(/\b[a-z]/g,c=>c.toUpperCase()));
}
export function blueprintIdentity(vehicle) {
  if (!vehicle || typeof vehicle!=='object') return null;
  const label=blueprintNormalized(typeof vehicle.label==='string'?vehicle.label.slice(0,160):'');
  const year=Number(vehicle.year || label.match(/\b(?:18[89]\d|19\d\d|20\d\d)\b/)?.[0]);
  if (!Number.isInteger(year) || year<1886 || year>new Date().getUTCFullYear()+2) return null;
  const enteredMake=typeof vehicle.make==='string' ? vehicle.make.trim() : '';
  const makeName=blueprintNormalized(enteredMake);
  let alias = enteredMake ? (blueprintMakeAliases.has(makeName)?makeName:'') :
    blueprintMakeNames.find(name=>(' '+label+' ').includes(' '+name+' '));
  const structuredModel=typeof vehicle.model==='string' ? vehicle.model.trim() : '';
  // Rare manufacturers may be supplied in the dedicated make field. Free-form customer labels never supply a new make.
  const rareMake=!alias && enteredMake && /^[\p{L}][\p{L} .-]{0,32}$/u.test(enteredMake) && enteredMake.split(/\s+/).length<=3 &&
    !/\b(?:owner|customer|unknown|car|client|email|phone|vin|plate|test|none|private)\b/i.test(enteredMake) ? enteredMake : '';
  let make=blueprintMakeAliases.get(alias) || rareMake;
  const tail=alias && (' '+label+' ').includes(' '+alias+' ') ? (' '+label+' ').split(' '+alias+' ')[1].trim().replace(/^(?:19|20)\d\d /,'') : '';
  let model=structuredModel ? blueprintModelText(structuredModel) : (make?labelModel(make,tail):'');
  if (!make && !enteredMake && !structuredModel) {
    const badge=label.match(/\b((?:slk|sl|clk|cls|s|c|e) ?\d{3})(?: |$)/i);
    if (badge) {make='Mercedes-Benz';model=badge[1].replace(/ /g,'').toUpperCase();}
  }
  if (!make || !model) return null;
  model=canonicalBlueprintModel(make,model);
  const bodyInput=blueprintNormalized(vehicle.body_style || vehicle.bodyStyle);
  const bodyHint=label.split(' ').map(v=>blueprintBodyAliases[v]).filter(Boolean);
  const bodyStyle=blueprintBodyAliases[bodyInput] || ([...new Set(bodyHint)].length===1?bodyHint[0]:'unknown');
  const specs=blueprintNormalized(structuredModel+' '+label);
  let chassis='';
  if (make==='Nissan') {
    const matches=[...new Set(specs.match(/\bs(?:110|12|13|14|15)\b/g) || [])];
    if (matches.length===1) chassis=matches[0].toUpperCase();
    if (!chassis && ['200sx','silvia','gazelle'].includes(blueprintNormalized(model)) && year>=1984 && year<=1988) chassis='S12';
  } else if (make==='Mercedes-Benz') {
    const matches=[...new Set(specs.match(/\b(?:w|r|v|c|s|a|x) ?\d{3}\b/g)||[])];
    // C280 and S600 are badges. Extract chassis only from their known prefixes/ranges.
    const technical=matches.filter(c=>/^[wvrx]/.test(c)||/^[cas] ?(?:107|123|124|126|129|140|170|171|202|203|204|205|206|207|208|209|210|211|212|213|214|215|216|217|218|219|238)$/.test(c));
    if(technical.length===1)chassis=technical[0].replace(/ /g,'').toUpperCase();
  } else if(make==='BMW') {
    chassis=(specs.match(/\b(?:e(?:21|24|28|30|31|32|34|36|38|39|46|53|60|61|63|64|65|66|70|71|82|83|85|86|87|88|89|90|91|92|93)|[fg]\d{2})\b/)?.[0]||'').toUpperCase();
  }
  const key=[year,blueprintNormalized(make),blueprintNormalized(model),bodyStyle,chassis.toLowerCase()].join('|');
  return {key,year,make,model,bodyStyle,chassis,needsBodyStyle:make==='Nissan'&&chassis==='S12'&&!['coupe','hatchback'].includes(bodyStyle)};
}
