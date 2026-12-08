// Source years document catalog appearances. Model and market coverage varies by publication.
// Samples represent the body portion of scanned paint chips. They are approximate display RGB values.
export const MERCEDES_PAINT_CATALOGS = {
  1992: {"publisher": "Mercedes-Benz of North America, Inc.", "scope": "U.S. Mercedes-Benz passenger-car guide; some models have exceptions.", "url": "https://w124performance.com/docs/mb/brochures/1992_brochures/1992_USA_paintwork+upholstery.pdf", "codeVerification": "The MY1992 guide prints color names without codes. Codes cross-checked against identical names in the 1993 factory guide, except Pueblo Beige 651, verified with F.T. Paints.", "supplementaryUrl": "https://www.ftpaints.co.uk/vehicle-colour-codes/mercedes-benz/mercedes-benz-651-pueblo-beige", "availability": "500E available with metallic paint only."},
  1993: {"publisher": "Mercedes-Benz of North America, Inc.", "scope": "U.S. Mercedes-Benz passenger-car guide; some models have exceptions.", "url": "https://w124performance.com/docs/mb/brochures/1993_brochures/1993_USA_paintwork+upholstery.pdf", "availability": "500E available with metallic paint only."},
  1994: {"publisher": "Mercedes-Benz Canada Inc.", "scope": "Canadian passenger-car colour and upholstery catalog", "url": "https://www.w124performance.com/docs/mb/brochures/1994_brochures/1994_USA_paintwork%2Bupholstery.pdf"},
  1995: {"publisher": "Mercedes-Benz of North America, Inc.", "scope": "U.S. Mercedes-Benz passenger-car guide; some models have exceptions.", "url": "https://w124performance.com/docs/mb/brochures/1995_brochures/1995_USA_paintwork+upholstery.pdf"},
  1996: {"publisher": "R-M / Glasurit", "scope": "1996 Mercedes-Benz body and cladding refinish chart (body chips only)", "url": "https://hdpaintcodecom-preview.mysite-preview.com/mercedes-benz/", "availabilitySource": "Mercedes-Benz of North America, Inc., 1996 U.S. Exterior Colors and Leather Upholstery brochure", "availabilityUrl": "https://i.ebayimg.com/images/g/fZUAAeSwoWxn~avA/s-l1600.webp"},
  1997: {"publisher": "Mercedes-Benz of North America, Inc.", "scope": "U.S. E-Class", "url": "https://www.w124performance.com/docs/mb/brochures/1997_brochures/1997_USA_paintwork%2Bupholstery.pdf"},
  1998: {"publisher": "Mercedes-Benz of North America, Inc.", "scope": "U.S. E-Class", "url": "https://www.w124performance.com/docs/mb/brochures/1998_brochures/1998_USA_paintwork%2Bupholstery.pdf"},
  1999: {"publisher": "Mercedes-Benz of North America, Inc.", "scope": "U.S. E-Class", "url": "https://w124performance.com/docs/mb/brochures/1999_brochures/1999_USA_paintwork+upholstery.pdf"},
};

// Repeated catalog appearances use each year's scan. For DB 929, the 1992 chip
// also supplies the 1993 preview because the 1993 scan repeats DB 888's chip.
// The final column, when present, lists the classes in the U.S. 1996 factory guide.
const entries = [
  ["040", "Black", false, {"1992": "#292522", "1993": "#292524", "1994": "#282421", "1995": "#282725", "1996": "#252429", "1997": "#26231f", "1998": "#25231f", "1999": "#040507"}, ["C", "E", "S", "SL"]],
  ["122", "Pearl Grey", true, {"1992": "#66686d", "1993": "#64676b"}],
  ["143", "Glacier White", false, {"1998": "#ffffff", "1999": "#fefefe"}],
  ["147", "Arctic White", false, {"1992": "#e0e3e8", "1993": "#e2e5e8"}],
  ["149", "Polar White", false, {"1994": "#fefefe", "1995": "#ffffff", "1996": "#ffffff", "1997": "#e9e8e6"}, ["C", "E", "S", "SL"]],
  ["172", "Anthracite Grey", true, {"1992": "#504c49", "1993": "#4a4743", "1994": "#4e4a46"}],
  ["189", "Black Opal", true, {"1996": "#263045", "1997": "#2a2829", "1998": "#2a2a2a"}, ["C", "E", "S", "SL"]],
  ["197", "Obsidian Black", true, {"1998": "#252420", "1999": "#060709"}],
  ["199", "Black Pearl", true, {"1992": "#2b2a28", "1993": "#2c2b29", "1994": "#2d2c2a", "1995": "#2f2d2e", "1996": "#393b3e"}, ["C", "E", "S"]],
  ["249", "Spruce Green", true, {"1992": "#38403e", "1993": "#343d3a", "1994": "#333d3a", "1995": "#333d39", "1996": "#3e5a5b"}, ["E", "S"]],
  ["256", "Crystal Green", true, {"1992": "#899b96", "1993": "#829590"}],
  ["257", "Dark Turquoise", true, {"1999": "#06162b"}],
  ["269", "Brilliant Emerald", true, {"1994": "#272d2d", "1995": "#283434", "1996": "#1c2f3b", "1997": "#272d2d", "1998": "#2a3030"}, ["C", "E", "S", "SL"]],
  ["272", "Cypress", true, {"1996": "#1f3537", "1997": "#282b28", "1998": "#292d2a"}, ["E"]],
  ["339", "Royal Indigo", true, {"1996": "#2a263c", "1997": "#2a2625", "1998": "#292725"}, ["E"]],
  ["348", "Ice Blue", true, {"1992": "#778999", "1993": "#768898", "1994": "#657785"}],
  ["366", "Azure Blue", true, {"1995": "#2b282f", "1996": "#1c2645", "1997": "#29272c", "1998": "#2a292e"}, ["C", "E", "S", "SL"]],
  ["441", "Desert Taupe", true, {"1992": "#6d5f57", "1993": "#655952"}],
  ["475", "Sierra Brown", true, {"1993": "#3d3230", "1994": "#3e302d"}],
  ["481", "Blackberry", true, {"1992": "#433b3f", "1993": "#3f3939"}],
  ["485", "Canyon Brown", true, {"1992": "#7e6d66", "1993": "#7e7068", "1994": "#7d6d67"}],
  ["512", "Garnet Red", true, {"1992": "#622b2e", "1993": "#6a2b2c", "1995": "#672d2f"}],
  ["540", "Desert Red", false, {"1992": "#552826", "1993": "#472826"}],
  ["567", "Bordeaux Red", true, {"1999": "#510509"}],
  ["568", "Signal Red", false, {"1992": "#9b282d", "1993": "#892a2a"}],
  ["572", "Ruby", true, {"1996": "#592530", "1997": "#3f2a26", "1998": "#472b29"}, ["C", "E", "S", "SL"]],
  ["582", "Imperial Red", false, {"1994": "#802827", "1995": "#85292a", "1996": "#9e031e"}, ["C", "SL"]],
  ["587", "Cabernet Red", true, {"1992": "#4a2a27", "1993": "#4c2b29"}],
  ["623", "Light Ivory", false, {"1992": "#e6d7ba", "1993": "#e4d4ba"}],
  ["651", "Pueblo Beige", false, {"1992": "#71695c"}],
  ["702", "Smoke Silver", true, {"1992": "#9a9287", "1993": "#968e81", "1994": "#918e7e", "1995": "#958f84", "1996": "#b4b2b0", "1997": "#8e837a", "1998": "#928880", "1999": "#c0c2b9"}, ["C", "E", "S", "SL"]],
  ["721", "Moonstone Grey", true, {"1995": "#444245", "1996": "#565b66", "1997": "#423e3d", "1998": "#424041"}, ["C", "E", "S", "SL"]],
  ["744", "Brilliant Silver", true, {"1992": "#9c9fa1", "1993": "#939797", "1994": "#8e9190", "1995": "#98999b", "1996": "#c0c8cc", "1997": "#989b9c", "1998": "#9ea1a3", "1999": "#b1c5d1"}, ["C", "E", "S", "SL"]],
  ["752", "Carrara Grey", false, {"1992": "#97a1ab", "1993": "#96a0a8"}],
  ["888", "Teal Blue", true, {"1992": "#50767f", "1993": "#4f757b", "1994": "#496f72", "1995": "#56767c"}],
  ["891", "Aspen Green", true, {"1997": "#2c3230", "1998": "#2c322e"}],
  ["904", "Midnight Blue", false, {"1992": "#28292d", "1993": "#292a2c", "1994": "#292a2c", "1995": "#292a2e", "1996": "#24242f", "1997": "#28282a", "1998": "#272727", "1999": "#06070c"}, ["C", "E", "S", "SL"]],
  ["929", "Nautical Blue", true, {"1992": "#2f3443", "1993": "#2f3443"}],
];

export const MERCEDES_PAINTS = entries.map(([code, name, metallic, samples, classes1996 = []]) => {
  const years = Object.keys(samples).map(Number);
  return { code, name, metallic, samples, years, classes1996, hex: samples[years[years.length - 1]] };
});

export function mercedesPaintHex(paint, vehicle) {
  const label = typeof vehicle === 'string' ? vehicle : vehicle?.label;
  const year = vehicle?.year || String(label || '').match(/\b(?:19|20)\d{2}\b/)?.[0];
  return paint.samples[year] ?? paint.hex;
}
