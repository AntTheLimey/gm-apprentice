'use strict';
// The GURPS weapon list the run sheet's weapon search offers (#917): read at run time from the one copy,
// skills/ttrpg-expert/systems/gurps-4e/equipment-weapons.md, never a second copy or a port of it. Each table in that
// file with a Weapon (or Grenade) and a Dmg column is read through markdown-it's own table tokens: a table with a Reach
// column is melee, one with a Range or Fuse column is ranged. A row whose Dmg gives two modes (`sw+1 cut / thr+1 cr`)
// is one choice per mode. Names, skills, damage, reach or range and the page, and for a ranged weapon the Acc, RoF, Rcl
// and Bulk the To-hit calculator uses (#939), as the file writes them.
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
    // a ranged weapon's figures the To-hit calculator uses (#939), as the file writes them: only the columns the table has
    const figures = kind === 'ranged' ? ['acc', 'rof', 'rcl', 'bulk'].map((k) => [k, col(k)]).filter(([, i]) => i >= 0) : [];
    for (const r of t.rows) {
      const n = r[name] || '';
      if (!n) continue;
      const dmgs = String(r[dmg] || '').split(MODES);
      const reaches = reach >= 0 ? String(r[reach] || '').split(MODES) : [];
      dmgs.forEach((d, i) => {
        const w = { kind, name: n, skill: skill >= 0 ? r[skill] || '' : '', dmg: d.trim(), tl: tl >= 0 ? r[tl] || '' : '', page: page >= 0 ? r[page] || '' : '', group: t.heading };
        if (kind === 'melee') w.reach = (reaches.length === dmgs.length ? reaches[i] : r[reach] || '').trim();
        else if (range >= 0) w.range = r[range] || '';
        for (const [k, i] of figures) w[k] = (r[i] || '').trim();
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
// The short and long names a skill's specialty goes by: the file writes `Guns (SMG)`, a sheet `Guns (Submachine Gun)`.
const SHORT_NAMES = [['SMG', 'Submachine Gun'], ['LMG', 'Light Machine Gun']];
// A skill's names to look for: itself, its specialty's other name, and each of two alternatives (`Boxing/Brawling`).
function namesOf(skill) {
  const name = String(skill == null ? '' : skill).replace(/\s+/g, ' ').trim();
  if (!name) return [];
  const out = [name];
  for (const [short, long] of SHORT_NAMES) {
    for (const [a, b] of [[short, long], [long, short]]) {
      const re = new RegExp(`\\(${escRe(a)}\\)`, 'i');
      if (re.test(name)) out.push(name.replace(re, `(${b})`));
    }
  }
  // `2H Flail` is also written `Two-Handed Flail`
  if (/^2H\s/i.test(name)) out.push(name.replace(/^2H\s+/i, 'Two-Handed '));
  else if (/^Two[- ]Handed\s/i.test(name)) out.push(name.replace(/^Two[- ]Handed\s+/i, '2H '));
  // (`Axe/Mace` is one skill's name, never Axe or Mace)
  if (name.includes('/') && !/\(/.test(name) && !/axe\/mace/i.test(name)) out.push(...name.split('/').map((x) => x.trim()).filter(Boolean));
  return [...new Set(out)];
}
// A name as a cell holds it, for comparing: no marks, no `/TL8`, one space, any case.
const plainName = (s) => String(s == null ? '' : s).replace(/[*_`‡◇◆†]/g, '').replace(/\/TL\d+/gi, '').replace(/\s+/g, ' ').trim().toLowerCase();

// The level after a name in prose: `-14`, `– 14`, `: 14`, ` 14`, the next cell (`| 14`), or `(14)` with its closing paren. The level ends the
// figure (`14.` at a sentence's end is 14; `14.5` is no level), and dice (`2d-1`) or a point cost (`16 points`) never
// count. A name inside a longer skill's (`Two-Handed Flail`, `2H Axe/Mace`, `Longbow`) is not that skill.
const LEVEL_TAIL = String.raw`(?!\d|\.\d|\s*d\b|d\d|\s*(?:points?|pts?)\b)`;
function skillPattern(name) {
  const m = /^(.*?\S)\s*(\([^)]*\))$/.exec(name);
  const body = m ? `${escRe(m[1])}(?:\\/TL\\d+)?\\s*${escRe(m[2])}` : `${escRe(name)}(?:\\/TL\\d+)?`;
  const before = String.raw`(?<![\p{L}\d/\-])(?<!\b(?:Two[- ]Handed|2H)\s)`;
  const level = String.raw`(?:[ \t]*[-\u2013\u2014:|][ \t]*|[ \t]+)(\d{1,2})${LEVEL_TAIL}|[ \t]*\([ \t]*(\d{1,2})[ \t]*\)`;
  return new RegExp(`${before}${body}(?![\\p{L}\\d])(?:${level})`, 'iu');
}

// A level from the block's tables: a row whose name cell (the Name or Skill column, else the first) is the skill, and
// a column whose header names the level (Level, Effective, Skill Level, Lvl).
function tableLevel(stats, names) {
  const want = new Set(names.map(plainName));
  for (const t of tablesOf(stats)) {
    const heads = t.head.map((h) => plainName(h));
    const lv = heads.findIndex((h) => /^(?:level|effective|eff\.?|skill level|lvl)$/.test(h));
    if (lv < 0) continue;
    const nameAt = heads.findIndex((h) => h === 'name' || h === 'skill');
    for (const r of t.rows) {
      if (!want.has(plainName(r[nameAt >= 0 ? nameAt : 0]))) continue;
      const m = new RegExp(String.raw`^\s*(\d{1,2})${LEVEL_TAIL}`, 'i').exec(String(r[lv] || ''));
      if (m && Number(m[1]) >= 1) return Number(m[1]);
    }
  }
  return null;
}

// A catalog name's qualifier that names a grip or a swing or thrust of the same attack (`(2H)`, `(sw)`, `(1 yd)`), dropped
// to find the weapon by its plain name. `(thrown)` and other qualifiers name a different attack, so they stay.
const HAND_QUALIFIER = /\s*\((?:[12]H(?:\s+(?:sw|thr))?|sw|thr|\d+\s*yds?)\)$/i;
// A stat block's level with a skill (or, failing that, with a weapon's own name: the template's Attacks line writes
// `Axe (14)`), or null. Never a default, never worked out.
function skillLevelIn(stats, skill, weaponName) {
  const raw = String(stats == null ? '' : stats);
  const names = namesOf(skill);
  const own = String(weaponName == null ? '' : weaponName).trim();
  const tries = [names, own ? [...new Set([own, own.replace(HAND_QUALIFIER, '')])] : []];
  if (!raw.trim()) return null;
  const text = raw.replace(/[*_`]/g, '');
  for (const list of tries) {
    if (!list.length) continue;
    const t = tableLevel(raw, list);
    if (t !== null) return t;
    for (const n of list) {
      const m = skillPattern(n).exec(text);
      if (m) { const v = Number(m[1] || m[2]); if (v >= 1 && v <= 99) return v; }
    }
  }
  return null;
}

// The levels a stat block gives for the weapons in `weapons`: { skill: { name: level }, weapon: { name: level } }, the
// second for a weapon whose skill the block does not give but whose own name it does.
function levelsIn(stats, weapons) {
  const skill = {};
  const weapon = {};
  for (const s of new Set(weapons.map((w) => w.skill).filter(Boolean))) {
    const v = skillLevelIn(stats, s);
    if (v !== null) skill[s] = v;
  }
  for (const n of new Set(weapons.filter((w) => !(w.skill in skill)).map((w) => w.name).filter(Boolean))) {
    const v = skillLevelIn(stats, '', n);
    if (v !== null) weapon[n] = v;
  }
  return { skill, weapon };
}

module.exports = { readWeapons, tablesOf, weaponsFileOf, weaponSource, skillLevelIn, levelsIn, BESIDE };
