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

// The view the GM's map sends the players' map while it is up (stage-map.js): the map's mode, the system it is in, and
// the camera's place and aim, each three finite numbers. Anything else is dropped; null when it is not one.
const xyz = (p) => (p && typeof p === 'object' && ['x', 'y', 'z'].every((k) => typeof p[k] === 'number' && Number.isFinite(p[k]) && Math.abs(p[k]) < 1e7)
  ? { x: p.x, y: p.y, z: p.z } : null);
function cleanView(v) {
  if (!v || typeof v !== 'object') return null;
  const mode = v.mode === 'system' || v.mode === 'sector' ? v.mode : null;
  const current = typeof v.current === 'string' && v.current.length <= 200 ? v.current : null;
  const pos = xyz(v.pos);
  const target = xyz(v.target);
  if (!pos || !target) return null;
  return { mode, current, pos, target };
}

module.exports = { readMapSetting, mapFileOf, cleanView, CSP_MAP };
