'use strict';
// The GM's Find box: every note and picture in the vault by name, alias or file name, Keeper pictures marked.
// Read-only. `index` is the run sheet's notes index (notes.js); `pictureFiles` is built once per index.

const fs = require('node:fs');
const path = require('node:path');
const { keeperNote, keeperPicture, embedsOf, GM_PAPERS, listedPath } = require('./keeper-pictures');
const { pictureWords } = require('./web/page-common');

const PICTURE = /\.(jpe?g|png|webp|gif|svg|avif)$/i;
const SKIP_DIRS = new Set(['_meta', '_templates', '_qa', '_midwife', '_inbox', '_resources', 'output', '_archive', 'node_modules']);
// Plans, sessions, wrap-ups, chapters and the campaign note are the GM's running papers, not things to find.
const SKIP_TYPES = GM_PAPERS;

const KINDS = ['People', 'Creatures', 'Items', 'Organisations', 'Places', 'Maps', 'Pictures', 'Documents and handouts', 'Events', 'Other'];
const KIND_OF_TYPE = {
  npc: 'People', pc: 'People', person: 'People',
  creature: 'Creatures', monster: 'Creatures',
  item: 'Items', prop: 'Items',
  faction: 'Organisations', organisation: 'Organisations', organization: 'Organisations',
  location: 'Places', place: 'Places',
  document: 'Documents and handouts', handout: 'Documents and handouts', reference: 'Documents and handouts',
  event: 'Events',
};

const lc = (v) => String(v == null ? '' : v).trim().toLowerCase();
const isMap = (fm) => lc(fm.doc_type) === 'map';
const skipped = (p, fm) => p.split('/').slice(0, -1).some((s) => SKIP_DIRS.has(s.toLowerCase())) || SKIP_TYPES.test(lc(fm.type));

// Letters only, accents dropped, quotes dropped, dashes and `_` as spaces.
const fold = (s) => String(s == null ? '' : s).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/['‘’‛"“”″]/g, '').replace(/[-_‐‑–—]+/g, ' ').replace(/\s+/g, ' ').trim();

// Every picture file in the vault, each by its own vault-relative path (path -> path; same-named copies all listed).
function pictureFiles(vaultPath) {
  const out = new Map();
  const walk = (dir, rel) => {
    let entries;
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    for (const e of entries) {
      if (e.name.startsWith('.') || SKIP_DIRS.has(e.name.toLowerCase())) continue;
      const r = rel ? `${rel}/${e.name}` : e.name;
      if (e.isDirectory()) walk(path.join(dir, e.name), r);
      else if (e.isFile() && PICTURE.test(e.name)) out.set(r, r);
    }
  };
  walk(vaultPath, '');
  return out;
}

// `keeper`: keeperPictures(...) (keeper-pictures.js); a plate it holds is marked as the Keeper's too.
function searchVault(index, pictures, q, { limit = 24, keeper = null } = {}) {
  const words = fold(q).split(' ').filter(Boolean);
  if (!words.length) return [];
  const fits = (names) => { const hay = names.map(fold).join(' | '); return words.every((w) => hay.includes(w)); };
  const { byPic, byNote } = embedsOf(index);
  const pictureHit = (pic, name, from) => {
    const by = byPic.get(pic) || [];
    // listed as the Stage sends it back (`./plate.png` for a root file), so its Show puts up this file
    return { path: listedPath(pic), name, type: '', kind: 'Pictures', portrait: pic, keeper: keeperPicture(by) || Boolean(keeper && (keeper.has(pic) || (typeof keeper.truth === 'function' && keeper.truth(pic)))), map: by.some((e) => e.map), from };
  };
  const notes = [];
  const shown = new Set();
  const pics = [];
  for (const p of index.notes()) {
    const { fm: rawFm } = index.read(p);
    const fm = rawFm || {};
    if (skipped(p, fm)) continue;
    const stem = path.posix.basename(p, path.posix.extname(p));
    const name = index.nameOf(p) || stem.replace(/_+/g, ' ');
    const aliases = [fm.aliases, fm.gm_aliases].flat().filter((a) => typeof a === 'string');
    if (!fits([name, stem, ...aliases])) continue;
    const map = isMap(fm);
    notes.push({
      path: p, name, type: String(fm.type || ''), kind: map ? 'Maps' : (KIND_OF_TYPE[lc(fm.type)] || 'Other'),
      portrait: index.portrait(p), keeper: keeperNote(fm, p), map, from: '',
      rank: fold(name).startsWith(words[0]) ? 0 : 1,
    });
    for (const pic of byNote.get(p) || []) {
      if (shown.has(pic)) continue;
      shown.add(pic);
      pics.push(pictureHit(pic, pictureWords(pic), p));
    }
  }
  for (let rel of (pictures || new Map()).values()) {
    const file = path.posix.basename(rel).toLowerCase();
    if (!fits([file, file.replace(PICTURE, '')])) continue;
    // the file's own identity at its own path (notes.js `pictureAt`), never a same-named copy elsewhere (PRENTICE M4)
    rel = (typeof index.pictureAt === 'function' ? index.pictureAt(rel) : index.picture(rel)) || rel;
    if (shown.has(rel)) continue;
    shown.add(rel);
    pics.push(pictureHit(rel, pictureWords(rel), ''));
  }
  notes.sort((a, b) => a.rank - b.rank || a.name.localeCompare(b.name));
  return [...notes.map(({ rank, ...hit }) => hit), ...pics].slice(0, limit);
}

module.exports = { searchVault, pictureFiles, keeperPicture, keeperNote, KINDS };
