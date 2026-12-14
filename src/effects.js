// Effects and sound setup lists: suggestions, and adding / removing items with an optional unit.
export const EFFECT_SUGGESTIONS = [
  'Sharpy', 'CO₂', 'Paper Spray', 'S. Show', 'Cold Fire', 'Smoke', 'LED Par', 'Water', 'Laser',
  'Fog', 'Bubble machine', 'Confetti cannon', 'Cold spark', 'Moving head', 'Beam light', 'Strobe',
  'Mirror ball', 'LED wall', 'Pixel bar', 'Hazer', 'Dry ice / low fog', 'Snow machine', 'Flame machine',
];
export const SOUND_SUGGESTIONS = ['Sound Bass', 'Sound Top', 'HF', 'Unit', 'Line array', 'Monitor', 'Mixer', 'Wireless mic', 'Amplifier', 'Generator'];
export const UNIT_CHOICES = [['', 'Count'], ['Kg', 'Kg'], ['Litre', 'Litre'], ['Bottle', 'Bottle'], ['Cylinder', 'Cylinder'], ['Box', 'Box'], ['Hour', 'Hour'], ['Yes/No', 'Yes / No']];

const clean = (s) => String(s || '').replace(/\s+/g, ' ').trim();
const same = (a, b) => clean(a).toLowerCase() === clean(b).toLowerCase();

// Returns the settings change that adds an item (or null if the name is empty / already there).
export function addItemChange(settings, list, name, unit) {
  const nm = clean(name);
  if (!nm) return null;
  const cur = settings[list] || [];
  const other = settings[list === 'services' ? 'soundSetup' : 'services'] || [];
  if (cur.some((x) => same(x, nm)) || other.some((x) => same(x, nm))) return { exists: cur.find((x) => same(x, nm)) || other.find((x) => same(x, nm)) };
  const change = { [list]: [...cur, nm] };
  if (clean(unit)) change.itemUnits = { ...(settings.itemUnits || {}), [nm]: clean(unit) };
  return { change, name: nm };
}

export function removeItemChange(settings, list, name) {
  const units = { ...(settings.itemUnits || {}) };
  delete units[name];
  const defs = { ...(settings.itemDefaults || {}) };
  delete defs[name];
  return { [list]: (settings[list] || []).filter((x) => x !== name), itemUnits: units, itemDefaults: defs };
}

// Default count for an item, filled in on every new booking (still changeable per booking).
export function setDefaultChange(settings, name, value) {
  const defs = { ...(settings.itemDefaults || {}) };
  const v = parseFloat(String(value).replace(',', '.'));
  if (v > 0) defs[name] = v; else delete defs[name];
  return { itemDefaults: defs };
}

export function setUnitChange(settings, name, unit) {
  const units = { ...(settings.itemUnits || {}) };
  if (clean(unit)) units[name] = clean(unit); else delete units[name];
  return { itemUnits: units };
}

// ---------- Packages: a saved setup (counts) and price, applied to a booking in one tap ----------
// Only counts above zero are kept. Returns null when there is no name or nothing to save.
export function makePackage(name, qty, total) {
  const nm = clean(name);
  const q = {};
  Object.entries(qty || {}).forEach(([k, v]) => { const x = parseFloat(String(v).replace(',', '.')); if (x > 0) q[k] = x; });
  if (!nm || !Object.keys(q).length) return null;
  const t = parseFloat(String(total || '').replace(/,/g, ''));
  return { id: 'pk' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6), name: nm, qty: q, total: t > 0 ? t : 0 };
}

// Adds the package, or replaces one with the same name (so saving again updates it).
export function savePackageChange(settings, pkg) {
  const cur = settings.packages || [];
  const i = cur.findIndex((x) => same(x.name, pkg.name));
  if (i < 0) return { packages: [...cur, pkg] };
  return { packages: cur.map((x, j) => (j === i ? { ...pkg, id: x.id } : x)) };
}

export const removePackageChange = (settings, id) => ({ packages: (settings.packages || []).filter((x) => x.id !== id) });

// A package can name items that were later deleted or renamed in Settings. Splits it into the counts that still
// match an item in the lists, and the names that no longer do.
export function splitPackage(settings, pkg) {
  const known = new Set([...(settings.soundSetup || []), ...(settings.services || [])].map((x) => clean(x).toLowerCase()));
  const nameOf = {};
  [...(settings.soundSetup || []), ...(settings.services || [])].forEach((x) => { nameOf[clean(x).toLowerCase()] = x; });
  const qty = {};
  const missing = [];
  Object.entries(pkg.qty || {}).forEach(([k, v]) => {
    const key = clean(k).toLowerCase();
    if (known.has(key)) qty[nameOf[key]] = v; else missing.push(k);
  });
  return { qty, missing };
}
