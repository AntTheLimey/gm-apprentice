'use strict';
// The GURPS weapon list the run sheet's weapon search offers (#917): read at run time from the one copy,
// skills/ttrpg-expert/systems/gurps-4e/equipment-weapons.md, never a second copy or a port of it. Each table in that
// file with a Weapon (or Grenade) and a Dmg column is read through markdown-it's own table tokens: a table with a Reach
// column is melee, one with a Range or Fuse column is ranged. A row whose Dmg gives two modes (`sw+1 cut / thr+1 cr`)
// is one choice per mode. Names, skills, damage, reach or range and the page only.
//
// Where the file is: beside the skills when the tool sits in the plugin or the repo (`tools/publish` next to `skills`),
// else where `gma table` says it is (`--weapons`), from the skills' own install. A missing or unreadable file is no
// fault: the search says so and the GM types the weapon instead.
//
// A foe's level with a weapon's skill comes from the foe's own stat block (`Shortsword (13)`, `Broadsword-14`,
// `Guns/TL8 (Pistol)-12`, `| Spear | 12 |`), never worked out.

const nodeFs = require('node:fs');
const path = require('node:path');
const MarkdownIt = require('markdown-it');

const BESIDE = path.resolve(__dirname, '..', '..', '..', '..', 'skills', 'ttrpg-expert', 'systems', 'gurps-4e', 'equipment-weapons.md');
const md = new MarkdownIt();

// Every table's header and body cells, in order, each with the heading above it.
function tablesOf(text) {
  const tokens = md.parse(String(text == null ? '' : text), {});
  const out = [];
  let heading = '';
  let table = null;
  let row = null;
  let inHead = false;
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i];
    if (t.type === 'heading_open') heading = (tokens[i + 1] && tokens[i + 1].content) || '';
    else if (t.type === 'table_open') table = { heading, head: [], rows: [] };
    else if (t.type === 'thead_open') inHead = true;
    else if (t.type === 'thead_close') inHead = false;
    else if (t.type === 'tr_open') row = [];
    else if ((t.type === 'th_open' || t.type === 'td_open') && row) row.push(((tokens[i + 1] && tokens[i + 1].type === 'inline' && tokens[i + 1].content) || '').trim());
    else if (t.type === 'tr_close' && table && row) { if (inHead) table.head = row; else table.rows.push(row); row = null; }
    else if (t.type === 'table_close' && table) { out.push(table); table = null; }
  }
  return out;
}

const MODES = /\s+\/\s+/;

// The weapons in the file's text: [{ kind, name, skill, dmg, tl, reach | range, page, group }], in the file's order.
function readWeapons(text) {
  const out = [];
  for (const t of tablesOf(text)) {
    const col = (name) => t.head.findIndex((h) => h.toLowerCase() === name);
    const name = col('weapon') >= 0 ? col('weapon') : col('grenade');
    const dmg = col('dmg');
    if (name < 0 || dmg < 0) continue;
    const reach = col('reach');
    const range = col('range') >= 0 ? col('range') : col('fuse') >= 0 ? -2 : -1;
    const kind = reach >= 0 ? 'melee' : range !== -1 ? 'ranged' : null;
    if (!kind) continue;
    const skill = col('skill');
    const page = col('page');
    const tl = col('tl');
    for (const r of t.rows) {
      const n = r[name] || '';
      if (!n) continue;
      const dmgs = String(r[dmg] || '').split(MODES);
      const reaches = reach >= 0 ? String(r[reach] || '').split(MODES) : [];
      dmgs.forEach((d, i) => {
        const w = { kind, name: n, skill: skill >= 0 ? r[skill] || '' : '', dmg: d.trim(), tl: tl >= 0 ? r[tl] || '' : '', page: page >= 0 ? r[page] || '' : '', group: t.heading };
        if (kind === 'melee') w.reach = (reaches.length === dmgs.length ? reaches[i] : r[reach] || '').trim();
        else if (range >= 0) w.range = r[range] || '';
        out.push(w);
      });
    }
  }
  return out;
}

// The file the run sheet reads: the one named (gma's `--weapons`), else the one beside the skills.
const weaponsFileOf = (named) => (named ? path.resolve(named) : BESIDE);

// The weapons from the file, read when it changed since the last read: { weapons, file } or { weapons: [], file, why }.
function weaponSource(file, fs = nodeFs) {
  let cached = null;
  return function load() {
    let st;
    try { st = fs.statSync(file); } catch (err) {
      return { weapons: [], file, why: err && err.code === 'ENOENT' ? 'the GURPS weapon list is not installed beside the run sheet' : `the GURPS weapon list could not be read (${(err && err.code) || err})` };
    }
    if (cached && cached.mtimeMs === st.mtimeMs && cached.size === st.size) return cached.out;
    let out;
    try { out = { weapons: readWeapons(fs.readFileSync(file, 'utf8')), file }; } catch (err) {
      return { weapons: [], file, why: `the GURPS weapon list could not be read (${String((err && err.message) || err).split('\n')[0]})` };
    }
    cached = { mtimeMs: st.mtimeMs, size: st.size, out };
    return out;
  };
}

const escRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
// A skill's name as a stat block may write it: `Guns (Pistol)` also as `Guns/TL8 (Pistol)`.
function skillPattern(skill) {
  const m = /^(.*?\S)\s*(\([^)]*\))$/.exec(skill);
  const name = m ? `${escRe(m[1])}(?:\\/TL\\d+)?\\s*${escRe(m[2])}` : `${escRe(skill)}(?:\\/TL\\d+)?`;
  // the level after it: `-14`, ` 14`, `: 14`, ` (14)`, or the next table cell
  return new RegExp(`(?<![\\p{L}\\d/])${name}(?![\\p{L}\\d])[ \\t]*(?:[-\u2013\u2014:][ \\t]*|\\([ \\t]*|\\*{0,2}\\|[ \\t]*\\*{0,2})?(\\d{1,2})(?![\\d.])`, 'iu');
}

// A stat block's level with a skill, or null. A skill written with alternatives (`Boxing/Brawling`) is either; a name
// the block does not give is null, never a default.
function skillLevelIn(stats, skill) {
  const text = String(stats == null ? '' : stats).replace(/[*_`]/g, '');
  const name = String(skill == null ? '' : skill).trim();
  if (!text || !name) return null;
  const names = [name, ...(name.includes('/') && !/\(/.test(name) ? name.split('/').map((x) => x.trim()).filter(Boolean) : [])];
  for (const n of names) {
    const m = skillPattern(n).exec(text);
    if (m) { const v = Number(m[1]); if (v >= 1 && v <= 99) return v; }
  }
  return null;
}

// The levels a stat block gives for the skills of `weapons`: { skill: level }, only the ones it gives.
function levelsIn(stats, weapons) {
  const out = {};
  for (const s of new Set(weapons.map((w) => w.skill).filter(Boolean))) {
    const v = skillLevelIn(stats, s);
    if (v !== null) out[s] = v;
  }
  return out;
}

module.exports = { readWeapons, tablesOf, weaponsFileOf, weaponSource, skillLevelIn, levelsIn, BESIDE };
