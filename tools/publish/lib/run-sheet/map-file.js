'use strict';
// The run sheet's Map (vault.run_sheet.map): two HTML files in the vault, the GM's copy (it may hold secrets) and the
// players' copy. The GM page shows the GM's in its Map mode (the players' when there is no GM copy); the players' screen
// is only ever given the players' copy, by its one configured path (never a path a request names).
const nodeFs = require('node:fs');
const path = require('node:path');
const { getPath } = require('../settings/types');

const HTML = /\.html?$/i;
const clean = (v) => (typeof v === 'string' && v.trim() ? v.trim().replace(/\\/g, '/').replace(/^\.\//, '') : null);

// { label, players, gm } from the settings' values, or null when the players' copy is not set (no Map at all).
function readMapSetting(values) {
  const m = getPath(values, ['vault', 'run_sheet', 'map']);
  if (!m || typeof m !== 'object') return null;
  const players = clean(m.players);
  if (!players) return null;
  const label = typeof m.label === 'string' && m.label.trim() ? m.label.trim().slice(0, 40) : 'Map';
  return { label, players, gm: clean(m.gm) };
}

const within = (child, parent) => child === parent || child.startsWith(parent.endsWith(path.sep) ? parent : parent + path.sep);

// The real path of `rel` inside the vault: an .html file that exists, with links followed, still inside the vault; else null.
function mapFileOf(vaultRoot, rel, fs = nodeFs) {
  if (typeof rel !== 'string' || !rel || rel.includes('\0') || !HTML.test(rel) || path.isAbsolute(rel)) return null;
  try {
    const root = fs.realpathSync.native(path.resolve(vaultRoot));
    const real = fs.realpathSync.native(path.resolve(root, ...rel.split('/')));
    if (!within(real, root) || real === root || !HTML.test(real) || !fs.statSync(real).isFile()) return null;
    return real;
  } catch { return null; }
}

// A map file loads three.js and its fonts from their CDNs (the star map's importmap): its own CSP lets those in, and the
// run sheet's own pages may frame it. Nothing else of the sheet's is loosened.
const CSP_MAP = [
  "default-src 'self'",
  "script-src 'self' 'unsafe-inline' https://cdn.jsdelivr.net",
  "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
  "font-src 'self' data: https://fonts.gstatic.com",
  "img-src 'self' data: blob:",
  "connect-src 'self' https://cdn.jsdelivr.net",
  "worker-src 'self' blob:",
  "frame-ancestors 'self'",
  "base-uri 'none'",
  "form-action 'none'",
].join('; ');

// The view the GM's map sends the players' map while it is up (stage-map.js): the map's mode, the system it is in, the
// camera's place and aim (each three finite numbers) and field of view, what the GM has picked on it (a ref: its type and
// name, never its panel's words), and the crew's ship's button (how many presses, and whether the view is following the
// ship). Anything else is dropped; null when it is not one.
const xyz = (p) => (p && typeof p === 'object' && ['x', 'y', 'z'].every((k) => typeof p[k] === 'number' && Number.isFinite(p[k]) && Math.abs(p[k]) < 1e7)
  ? { x: p.x, y: p.y, z: p.z } : null);
const PICKS = new Set(['ent', 'route', 'ship', 'voyage', 'none']);
const NAMED = new Set(['ent', 'route', 'ship']);
const aName = (n) => (typeof n === 'string' && n.trim() && n.length <= 200 ? n : null);
function cleanPick(p) {
  if (!p || typeof p !== 'object' || !PICKS.has(p.type)) return null;
  if (!NAMED.has(p.type)) return { type: p.type };
  const name = aName(p.name);
  return name ? { type: p.type, name } : null;
}
// The GM's display settings on his map, for the players' to match: the skin, the display toggles, the speed and the
// timeline's step (the horizon: a session number, or null for now). Never the Keeper layer.
const TOGGLES = ['traffic', 'labels', 'orbits', 'trail', 'zoom', 'fog', 'heat'];
function cleanLook(l) {
  if (!l || typeof l !== 'object') return null;
  const out = {};
  if (typeof l.skin === 'string' && /^[a-z][\w-]{0,30}$/i.test(l.skin)) out.skin = l.skin;
  for (const k of TOGGLES) if (typeof l[k] === 'boolean') out[k] = l[k];
  if (Number.isInteger(l.speed) && l.speed >= -2 && l.speed <= 3) out.speed = l.speed;
  if (l.hz === null || (Number.isInteger(l.hz) && l.hz >= 0 && l.hz < 1e4)) out.hz = l.hz;
  return Object.keys(out).length ? out : null;
}
function cleanView(v) {
  if (!v || typeof v !== 'object') return null;
  const mode = v.mode === 'system' || v.mode === 'sector' ? v.mode : null;
  const current = typeof v.current === 'string' && v.current.length <= 200 ? v.current : null;
  const pos = xyz(v.pos);
  const target = xyz(v.target);
  if (!pos || !target) return null;
  const out = { mode, current, pos, target };
  if (typeof v.fov === 'number' && Number.isFinite(v.fov) && v.fov >= 5 && v.fov <= 150) out.fov = v.fov;
  if (v.pick !== undefined) out.pick = cleanPick(v.pick);
  if (Number.isInteger(v.crew) && v.crew >= 0 && v.crew < 1e6) out.crew = v.crew;
  if (v.follow === true) out.follow = true;
  const look = cleanLook(v.look);
  if (look) out.look = look;
  return out;
}

// Whether the players' copy (its text) names `name` whole, as its map data writes a name: a JSON string, quotes and all
// ("Kess" is not named by "Kessler"). Non-ASCII may be written either as it is or \u-escaped (Python's json.dumps).
function namesWhole(text, name) {
  if (typeof text !== 'string' || typeof name !== 'string' || !name) return false;
  const plain = JSON.stringify(name);
  const ascii = plain.replace(/[\u007f-\uffff]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`);
  return text.includes(plain) || text.includes(ascii);
}

module.exports = { readMapSetting, mapFileOf, cleanView, namesWhole, CSP_MAP };
