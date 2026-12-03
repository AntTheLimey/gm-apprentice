'use strict';
// The GM's Find box: every note and picture in the vault by name, alias or file name, Keeper pictures marked.
// Read-only. `index` is the run sheet's notes index (notes.js); `pictureFiles` is built once per index.

const fs = require('node:fs');
const path = require('node:path');
const { isWithheld } = require('../processor');
const { splitGm } = require('./beats');

const PICTURE = /\.(jpe?g|png|webp|gif|svg|avif)$/i;
const EMBED = /!\[\[([^\]|#]+)(?:[|#][^\]]*)?\]\]/g;
const SKIP_DIRS = new Set(['_meta', '_templates', '_qa', '_midwife', '_inbox', '_resources', 'output', '_archive', 'node_modules']);
// Plans, sessions, wrap-ups, chapters and the campaign note are the GM's running papers, not things to find.
const SKIP_TYPES = /^(plan|session|wrap|chapter|campaign)/;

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
// A note the players must not see: withheld, a Keeper reference, or the Keeper half of a map pair.
const keeperNote = (fm) => isWithheld(fm) || lc(fm.type) === 'reference' || (isMap(fm) && Boolean(fm.player_version));
const skipped = (p, fm) => p.split('/').slice(0, -1).some((s) => SKIP_DIRS.has(s.toLowerCase())) || SKIP_TYPES.test(lc(fm.type));

// Letters only, accents dropped, quotes dropped, dashes and `_` as spaces.
const fold = (s) => String(s == null ? '' : s).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/['‘’‛"“”″]/g, '').replace(/[-_‐‑–—]+/g, ' ').replace(/\s+/g, ' ').trim();

// Every picture file in the vault: lowercase file name -> vault-relative path (the first, by path order).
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
      else if (e.isFile() && PICTURE.test(e.name) && !out.has(e.name.toLowerCase())) out.set(e.name.toLowerCase(), r);
    }
  };
  walk(vaultPath, '');
  return out;
}

// The one place that decides whether a picture is the Keeper's: here, one embedded only in Keeper notes.
// `embeddedIn` is the notes embedding it, as { note, keeper }. To follow another rule, change this function only.
function keeperPicture(embeddedIn) {
  return embeddedIn.length > 0 && embeddedIn.every((e) => e.keeper);
}

// Per index: which notes embed which pictures. Worked out once.
const embedCache = new WeakMap();
function embedsOf(index) {
  if (embedCache.has(index)) return embedCache.get(index);
  const byPic = new Map(); // picture path -> [{ note, keeper, map }]
  const byNote = new Map(); // note path -> [picture path]
  for (const p of index.notes()) {
    const { fm, body } = index.read(p);
    // a plan, session, wrap-up, chapter or campaign note is the Keeper's own paper: nothing in it is player-facing
    const info = { note: p, keeper: keeperNote(fm || {}) || SKIP_TYPES.test(lc((fm || {}).type)), map: isMap(fm || {}) };
    const pics = new Set();
    // a note's portraits are its embeds too: a withheld NPC's own picture is the Keeper's
    for (const field of ['portrait', 'unmasked_portrait']) {
      const pic = index.portrait(p, field);
      if (pic) pics.add(pic);
    }
    // a fenced gm-only part is the Keeper's, whatever the note is
    const parts = splitGm(body);
    const fenced = new Set();
    for (const [text, gm] of [[parts.pub, false], [parts.gm, true]]) {
      for (const m of String(text || '').matchAll(EMBED)) {
        const name = m[1].trim();
        if (!PICTURE.test(name)) continue;
        const pic = index.picture(name);
        if (!pic) continue;
        pics.add(pic);
        if (gm) fenced.add(pic);
      }
    }
    byNote.set(p, [...pics]);
    for (const pic of pics) {
      if (!byPic.has(pic)) byPic.set(pic, []);
      byPic.get(pic).push(fenced.has(pic) && !info.keeper ? { ...info, keeper: true } : info);
    }
  }
  const got = { byPic, byNote };
  embedCache.set(index, got);
  return got;
}

// `keeper`: keeperPictures(...) (keeper-pictures.js); a plate it holds is marked as the Keeper's too.
function searchVault(index, pictures, q, { limit = 24, keeper = null } = {}) {
  const words = fold(q).split(' ').filter(Boolean);
  if (!words.length) return [];
  const fits = (names) => { const hay = names.map(fold).join(' | '); return words.every((w) => hay.includes(w)); };
  const { byPic, byNote } = embedsOf(index);
  const pictureHit = (pic, name, from) => {
    const by = byPic.get(pic) || [];
    return { path: pic, name, type: '', kind: 'Pictures', portrait: pic, keeper: keeperPicture(by) || Boolean(keeper && keeper.has(pic)), map: by.some((e) => e.map), from };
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
      portrait: index.portrait(p), keeper: keeperNote(fm), map, from: '',
      rank: fold(name).startsWith(words[0]) ? 0 : 1,
    });
    for (const pic of byNote.get(p) || []) {
      if (shown.has(pic)) continue;
      shown.add(pic);
      pics.push(pictureHit(pic, path.posix.basename(pic), p));
    }
  }
  for (let [file, rel] of pictures || []) {
    if (!fits([file, file.replace(PICTURE, '')])) continue;
    rel = index.picture(path.posix.basename(rel)) || rel; // the copy the embeds resolve to
    if (shown.has(rel)) continue;
    shown.add(rel);
    pics.push(pictureHit(rel, path.posix.basename(rel), ''));
  }
  notes.sort((a, b) => a.rank - b.rank || a.name.localeCompare(b.name));
  return [...notes.map(({ rank, ...hit }) => hit), ...pics].slice(0, limit);
}

module.exports = { searchVault, pictureFiles, keeperPicture, keeperNote, KINDS };
