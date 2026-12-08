/* Paths share a 24 × 24 coordinate system. These identifiers are stored on service records. */
export const workMapParts = Object.freeze({
  engine: {label: 'Engine', area: 'engine', path: 'M3 9h3l2-3h7l2 3h3v9h-3l-2 2H8l-2-3H3z M9 3h6 M12 3v3 M1 10v6 M22 10v6'},
  radiator: {label: 'Radiator', area: 'cooling', path: 'M3 6h18v12H3z M6 9v6m3-6v6m3-6v6m3-6v6m3-6v6 M5 3v3m13 12v3'},
  hose: {label: 'Hose', area: 'cooling', path: 'M3 5h4v6a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2V8h4v3a6 6 0 0 1-6 6H9a6 6 0 0 1-6-6z M2 5h6m8 3h6'},
  pump: {label: 'Water pump', area: 'cooling', path: 'M15 4h4v5a7 7 0 1 1-11-2H3V4h8 M9 12a3 3 0 1 0 6 0a3 3 0 1 0-6 0 M12 11v2'},
  transmission: {label: 'Transmission', area: 'transmission', path: 'M3 7h5l3-2h4l2 3v2h4v4h-4l-3 4h-4l-3-3H3z M6 8v6m5-5h3m-3 3h3'},
  driveshaft: {label: 'Driveshaft', area: 'transmission', path: 'm7 15 8-8m-6 10 8-8 M2 15l3-3 3 3-3 3z M16 6l3-3 3 3-3 3z M3 19l2 2m14-20 2 2'},
  suspension: {label: 'Spring / shock', area: 'suspension', path: 'M10 4a2 2 0 1 0 4 0a2 2 0 1 0-4 0 M12 6v2m-4 1 8-2m-8 5 8-2m-8 5 8-2m-8 5 8-2 M12 17v2 M10 21a2 2 0 1 0 4 0a2 2 0 1 0-4 0'},
  control_arm: {label: 'Control arm', area: 'suspension', path: 'M3 17 11 5l3 1 6 11-3 2-5-8-6 8z M4 17h1m13 0h1m-7-11h1'},
  brakes: {label: 'Brake disc', area: 'brakes', path: 'M15 4A8 8 0 1 0 20 14 M16 3l5 3v7h-4l-3-6z M9 12a3 3 0 1 0 6 0a3 3 0 1 0-6 0 M6 10l1-1m2 9h1'},
  wheel: {label: 'Wheel / hub', area: 'suspension', path: 'M3 12a9 9 0 1 0 18 0a9 9 0 1 0-18 0 M9 12a3 3 0 1 0 6 0a3 3 0 1 0-6 0 M12 3v6m8 7-5-3m-11 3 5-3'},
  battery: {label: 'Battery', area: 'electrical', path: 'M3 7h18v12H3z M6 4h3v3m6 0V4h3v3 M6 13h5m-2.5-2.5v5 M14 13h4'},
  wiring: {label: 'Wiring', area: 'electrical', path: 'M3 9h4v6H3z M7 11h3a3 3 0 0 0 3-3V6a2 2 0 0 1 2-2h4 M7 14h3a3 3 0 0 1 3 3v1a2 2 0 0 0 2 2h4 M19 2v4m0 12v4'},
  exhaust: {label: 'Exhaust', area: 'engine', path: 'M2 16h4l3-4m6-4 3-4h4 M7 12l6-6 4 4-6 6z M2 19h5l3-4'},
  fuel: {label: 'Fuel system', area: 'engine', path: 'M3 20h11 M5 20V4h8v16 M6 7h6v4H6z M14 10h2l1 2v4a2 2 0 0 0 4 0V9l-3-4'},
  hvac: {label: 'Cabin HVAC', area: 'general', path: 'M10 12a2 2 0 1 0 4 0a2 2 0 1 0-4 0 M11 10C5 4 11 1 15 4l-1 5 M14 12c8-3 9 4 4 7l-4-4 M11 14c-1 8-8 6-8 1l6-3'},
  interior: {label: 'Interior', area: 'body', path: 'M5 3h3l2 10h8a3 3 0 0 1 3 3v2H7L4 5z M8 18v3m10-3v3'},
  body: {label: 'Body panel', area: 'body', path: 'M3 11l5-7h9l4 5v10H3z M6 11h12l-3-5H9z M15 14h3'},
  other: {label: 'Other part', area: 'general', path: 'M8 4a6 6 0 0 0 4 9l6 7a2 2 0 0 0 3-3l-7-6a6 6 0 0 0-1-7l-2 4-4-1z'}
});
export const workMapLimits = Object.freeze({points: 20, description: 600, notes: 1000});
