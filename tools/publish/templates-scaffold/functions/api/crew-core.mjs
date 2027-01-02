// Pure logic for the shared crew record (Blades crew sheet). One KV record per crew under
// `crew:<campaignId>:<crewSlug>`, bound to the same INBOX namespace as loadouts. Phones patch it
// field by field, so two phones touching different fields (or different map keys) both survive;
// every value carries the server's arrival time and the later arrival wins per field.
import { TTL, isValidCampaign } from './loadout-core.mjs';

export const PREFIX = 'crew:';
export { TTL };
export const MAX_HASHES = 4;
export const MAX_PATCH_BYTES = 50000;

// Every field crewSeed (lib/templates/fitd/crew.js) emits, by the shape the record keeps it in.
export const SCALARS = ['tier', 'hold', 'rep', 'heat', 'wanted', 'coin', 'xp', 'mastery', 'reputation',
  'lair', 'hunting', 'huntingDetail', 'deity', 'notes'];
export const MAPS = ['abilities', 'upgrades', 'lairUp', 'training', 'quality', 'claims', 'contacts'];
// `features` is a small set of strings: a map {feature: true|null} in patches, a list in the state.
export const SET_LISTS = ['features'];
export const LISTS = ['cohorts', 'factions', 'veteran'];
export const COHORT_SLOTS = 4;

export function isValidCrewKey(key) {
  if (typeof key !== 'string' || !key.startsWith(PREFIX) || key.length > 200) return false;
  const parts = key.split(':'); // ['crew', '<campaign>', '<crewSlug>']
  return parts.length === 3 && isValidCampaign(parts[1]) && parts[2].length >= 1;
}

// Slot lists are fixed: a Crew has four cohorts and at most three Veteran circles.
const SLOT_MAX = { cohorts: 3, veteran: 2 };
const BAD_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const slotOk = (list, id) => !(list in SLOT_MAX) || (/^(0|[1-9]\d*)$/.test(id) && +id <= SLOT_MAX[list]);

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const has = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
const slug = (s) => String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
const clone = (v) => JSON.parse(JSON.stringify(v));

// What a value may be, per field: a value that is not one is ignored (a page draws these, so nothing else is kept).
const isInt = (v, lo, hi) => Number.isInteger(v) && v >= lo && v <= hi;
const isStr = (v, max) => typeof v === 'string' && v.length <= max;
export const MAX_NOTES = 20000;
export const MAX_TEXT = 2000;
const SCALAR_OK = {
  tier: (v) => isInt(v, 0, 4), rep: (v) => isInt(v, 0, 12), heat: (v) => isInt(v, 0, 9), wanted: (v) => isInt(v, 0, 4),
  coin: (v) => isInt(v, 0, 16), xp: (v) => isInt(v, 0, 8), mastery: (v) => isInt(v, 0, 4),
  hold: (v) => v === 'weak' || v === 'strong',
  reputation: (v) => isStr(v, 50), hunting: (v) => v === null || isStr(v, 50),
  lair: (v) => isStr(v, MAX_TEXT), huntingDetail: (v) => isStr(v, MAX_TEXT), deity: (v) => isStr(v, MAX_TEXT), notes: (v) => isStr(v, MAX_NOTES),
};
// Map values (null, a deletion, is always allowed).
const MAP_OK = {
  abilities: (v) => isInt(v, 0, 4), upgrades: (v) => isInt(v, 0, 4), lairUp: (v) => isInt(v, 0, 4),
  training: (v) => isInt(v, 0, 1), quality: (v) => isInt(v, 0, 1), claims: (v) => typeof v === 'boolean', contacts: (v) => isStr(v, 50),
  features: (v) => v === true,
};
// Own names only: an inherited one (`constructor`, `toString`, `__proto__`) is not a field.
const shaped = (o, fields) => isObj(o) && Object.entries(o).every(([k, v]) => has(fields, k) && fields[k](v));
const isBool = (v) => typeof v === 'boolean';
const ITEM_OK = {
  cohorts: (v) => shaped(v, { name: (x) => isStr(x, 200), type: (x) => isStr(x, 200), kind: (x) => x === 'gang' || x === 'expert', weak: isBool, impaired: isBool, broken: isBool, armor: isBool }),
  veteran: (v) => shaped(v, { from: (x) => isStr(x, 50), name: (x) => isStr(x, 200) }),
  factions: (v) => shaped(v, { id: (x) => isStr(x, 200), faction: (x) => isStr(x, 200), status: (x) => isInt(x, -3, 3) }),
};

export function emptyRecord() {
  const maps = {};
  for (const m of [...MAPS, ...SET_LISTS]) maps[m] = {};
  const lists = {};
  for (const l of LISTS) lists[l] = {};
  return { fields: {}, maps, lists, knownHashes: [] };
}

// The next ordinal in a container: entries keep the order they were first added in.
const nextOrd = (container) => Object.values(container).reduce((n, e) => Math.max(n, (e.o ?? -1) + 1), 0);

function setEntry(container, id, value, now) {
  const prev = container[id];
  container[id] = { v: value, t: now, o: prev && prev.o !== undefined ? prev.o : nextOrd(container) };
}

// The id a list item lives under: slot index for cohorts and veteran (given by the patch), a stable
// slug for factions when an item brings no id of its own.
function listItemId(list, id, item) {
  if (list === 'factions' && item && item.id) return String(item.id);
  return String(id);
}

// Apply a patch to a record at server time `now`; returns a new record, the argument untouched.
// Scalars { field: value }; maps { map: { key: value|null } }; lists { list: { id: item|null } }.
// null deletes (a tombstone that keeps its time, so an older write cannot revive it); a later add revives.
// `dropped` (optional): gets the path of every value ignored as not the field's kind.
export function applyPatch(record, patch, now, dropped = []) {
  const rec = record ? clone(record) : emptyRecord();
  if (!isObj(patch)) return rec;
  for (const [name, value] of Object.entries(patch)) {
    if (SCALARS.includes(name)) {
      if (!SCALAR_OK[name](value)) { dropped.push(name); continue; }
      rec.fields[name] = { v: value, t: now };
    } else if (MAPS.includes(name) || SET_LISTS.includes(name)) {
      if (!isObj(value)) continue;
      const map = rec.maps[name] || (rec.maps[name] = {});
      for (const [k, v] of Object.entries(value)) {
        if (BAD_KEYS.has(k) || k.length > 200) continue;
        const val = v === undefined ? null : (SET_LISTS.includes(name) && v ? true : v);
        if (val !== null && !MAP_OK[name](val)) { dropped.push(`${name}.${k}`); continue; }
        setEntry(map, k, val, now);
      }
    } else if (LISTS.includes(name)) {
      if (!isObj(value)) continue;
      const list = rec.lists[name] || (rec.lists[name] = {});
      for (const [id, item] of Object.entries(value)) {
        const key = listItemId(name, id, item);
        if (BAD_KEYS.has(key) || key.length > 200 || !slotOk(name, key)) continue;
        let stored = item === undefined ? null : item;
        if (stored !== null && !ITEM_OK[name](stored)) { dropped.push(`${name}.${key}`); continue; }
        if (name === 'factions' && isObj(stored) && !stored.id) stored = { id: key, ...stored };
        setEntry(list, key, stored, now);
      }
    }
  }
  return rec;
}

// A whole seed (the page's own reading of the note) as a fresh record, every value stamped `now`. `gen` is the
// build that made the page (its time in ms): the record keeps it, so a page from an older build cannot reseed it.
export function seedRecord(seed, now, hash, previous, gen, dropped = []) {
  let rec = emptyRecord();
  if (isObj(seed)) {
    const patch = {};
    for (const f of SCALARS) if (has(seed, f)) patch[f] = seed[f];
    for (const m of MAPS) if (isObj(seed[m])) patch[m] = seed[m];
    if (Array.isArray(seed.features)) patch.features = Object.fromEntries(seed.features.map((f) => [String(f), true]));
    if (Array.isArray(seed.cohorts)) {
      patch.cohorts = {};
      seed.cohorts.forEach((c, i) => { if (c) patch.cohorts[i] = c; });
    }
    if (Array.isArray(seed.veteran)) {
      patch.veteran = {};
      seed.veteran.forEach((c, i) => { if (c) patch.veteran[i] = c; });
    }
    if (Array.isArray(seed.factions)) {
      patch.factions = {};
      seed.factions.forEach((f) => { if (f) patch.factions[f.id || slug(f.faction)] = f; });
    }
    rec = applyPatch(rec, patch, now, dropped);
  }
  rec.knownHashes = previous ? [...previous.knownHashes] : [];
  rec.gen = Number.isFinite(gen) ? gen : (previous && previous.gen) || 0;
  return addKnownHash(rec, hash);
}

// Remember a seed's hash: newest last, no repeats, at most MAX_HASHES. Returns a new record.
export function addKnownHash(record, hash) {
  const rec = clone(record);
  if (typeof hash === 'string' && hash) {
    rec.knownHashes = [...rec.knownHashes.filter((h) => h !== hash), hash].slice(-MAX_HASHES);
  }
  return rec;
}

const live = (container) => Object.entries(container || {})
  .filter(([, e]) => e.v !== null && e.v !== undefined)
  .sort((a, b) => (a[1].o ?? 0) - (b[1].o ?? 0));

// The crew state the sheet reads: scalars, maps without deleted keys, lists as arrays.
export function toState(record) {
  const rec = record || emptyRecord();
  const state = {};
  for (const [f, e] of Object.entries(rec.fields)) state[f] = e.v;
  for (const m of MAPS) state[m] = Object.fromEntries(live(rec.maps[m]).map(([k, e]) => [k, e.v]));
  state.features = live(rec.maps.features).map(([k]) => k);
  const slots = (list, min) => {
    const entries = live(rec.lists[list]).filter(([id]) => /^\d+$/.test(id));
    const n = Math.max(min, entries.reduce((m, [id]) => Math.max(m, +id + 1), 0));
    const out = Array(n).fill(null);
    for (const [id, e] of entries) out[+id] = e.v;
    return out;
  };
  state.cohorts = slots('cohorts', COHORT_SLOTS);
  state.veteran = slots('veteran', 0);
  state.factions = live(rec.lists.factions).map(([, e]) => e.v);
  return state;
}

// path -> arrival time for every entry, deleted ones too (a client tells a newer deletion from its
// own write, and a lost write from a kept one): scalars `heat`, map entries `upgrades.Steady`,
// list entries `cohorts.0` / `factions.<id>` / `veteran.1`, set members `features.<name>`.
export function stamps(record) {
  const out = {};
  if (!record) return out;
  for (const [f, e] of Object.entries(record.fields)) out[f] = e.t;
  for (const group of [record.maps, record.lists]) {
    for (const [name, entries] of Object.entries(group || {})) {
      for (const [k, e] of Object.entries(entries)) out[`${name}.${k}`] = e.t;
    }
  }
  return out;
}

// True when a seed from build `gen` is older than the build that last seeded the record.
export const isOlder = (record, gen) => !!record && (Number.isFinite(gen) ? gen : 0) < (record.gen || 0);

// True when `note` (the hash of the page's own seed) is one this record has seen.
export const isKnown = (record, note) => !!record && record.knownHashes.includes(note);

export async function readRecord(kv, key) {
  const raw = await kv.get(key);
  if (!raw) return null;
  try { return JSON.parse(raw); } catch { return null; }
}

export async function writeRecord(kv, key, record) {
  await kv.put(key, JSON.stringify(record), { expirationTtl: TTL });
}
