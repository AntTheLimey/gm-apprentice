'use strict';
// Map pages named by a vault path. A map note's `.html` portrait or embed written with a folder
// (`_meta/tooling/star-map/star-map-player.html`) names that file exactly, from the vault's root, wherever in the vault it
// is (a hidden folder such as `_meta` too: the note names the file itself). A bare file name keeps its lookup in the pictures
// folder. The page tables (build, run sheet, leak check) are keyed by file name, so a path-named page joins a table under its
// file name, never over one already there; keeper-pictures and the leak rules read names, so they hold it as before.
const fs = require('node:fs');
const path = require('node:path');
const { MAP_PAGE, CLASHED } = require('./scanner');
const { refTarget } = require('./wikilink');
const { canonicalNfc, nfcLookupTable } = require('./unicode');

const EXTERNAL = /^[a-z][a-z0-9+.-]*:/i;
const EMBED = /!?\[\[([^\]|#^]+)(?:[#^][^\]|]*)?(?:\|[^\]]*)?\]\]/g;
const MD_LINK = /!?\[[^\]]*\]\(\s*(<[^>]+>|[^)\s]+)[^)]*\)/g;

// The `.html` names a map note writes with a folder: its portrait entries, and its embeds and links.
function pathNamesOf(note) {
  const fm = note.frontmatter || {};
  const out = [];
  const portrait = fm.portrait;
  for (const p of Array.isArray(portrait) ? portrait : [portrait]) if (typeof p === 'string') out.push(refTarget(p));
  const text = String(note.markdown || '');
  for (const m of text.matchAll(EMBED)) out.push(m[1]);
  for (const m of text.matchAll(MD_LINK)) {
    const dest = m[1].replace(/^<|>$/g, '');
    try { out.push(decodeURIComponent(dest)); } catch { out.push(dest); }
  }
  return out.map((s) => String(s || '').trim().replace(/\\/g, '/').replace(/^<|>$/g, '').replace(/[?#].*$/, ''))
    .filter((s) => s.includes('/') && MAP_PAGE.test(s) && !EXTERNAL.test(s) && !s.includes('\0'));
}

// `table` with every path-named page of `notes` ({ frontmatter, markdown }) added under its file name: an .html file that
// exists, whose real path (links followed) stays inside the vault; `sourcePath` is that real path. A path out of the vault
// is refused, and takes its name from every map (fail closed). Keys are file names, so two DIFFERENT real files claiming one name (the player half's `maps/players/map.html`
// and the GM half's `maps/gm/map.html`, or either against a same-named page in the pictures folder) cannot be told apart
// by any reader: the name is refused for every map, a warning naming both files, so a GM page is never served as a player
// one. (One rule, fail closed, rather than keying by path through the run sheet, the build, the leak gate and the Keeper set.)
// `keepClashes` (the leak gate, which holds every file a Keeper name could be): a clashed or broken name keeps every file
// it points at, as `all` on its entry, instead of being dropped.
function withPathNamedPages(table, vaultPath, notes, { keepClashes = false } = {}) {
  let root;
  try { root = fs.realpathSync(vaultPath); } catch { return table; }
  const within = (p) => p.startsWith(root.endsWith(path.sep) ? root : root + path.sep);
  const real = (p) => { try { return fs.realpathSync(p); } catch { return null; } };
  const claims = new Map(); // name -> Map(real file -> vault-relative as written)
  const claim = (name, file, shown) => { if (!claims.has(name)) claims.set(name, new Map()); claims.get(name).set(file, shown); };
  // A path that opens no file inside the vault (missing, not a file, or out of the vault) gives its name no page at all:
  // the readers look pages up by file name, so a same-named file elsewhere must never stand in for the one written.
  const broken = new Map(); // name -> the path as written
  for (const note of notes || []) {
    if (!note || String(((note.frontmatter || {}).doc_type) || '').trim().toLowerCase() !== 'map') continue;
    for (const written of pathNamesOf(note)) {
      const rel = path.posix.normalize(written.replace(/^\.?\/+/, ''));
      const name = canonicalNfc(path.posix.basename(rel));
      if (!rel || rel === '.') continue;
      if (rel.startsWith('../') || path.isAbsolute(rel)) { broken.set(name, written); continue; }
      const file = real(path.resolve(root, ...rel.split('/')));
      let ok = false;
      try { ok = Boolean(file) && fs.statSync(file).isFile() && within(file); } catch { ok = false; }
      if (!ok) { broken.set(name, written); continue; }
      claim(name, file, rel);
    }
  }
  if (!claims.size && !broken.size) return table;
  const out = Object.assign(Object.create(null), table);
  for (const [name, written] of broken) {
    if (keepClashes) continue;
    console.warn(`map pages: "${written}" opens no file in the vault, so no map shows "${name}": fix the path`);
    delete out[name];
    claims.delete(name);
  }
  // A name the pictures folder already refused (two files share it) stays refused: a path to one of them never restores it.
  const refused = (table && CLASHED.get(table)) || new Set();
  for (const [name, files] of claims) {
    if (refused.has(name) && !keepClashes) { delete out[name]; continue; }
    const held = name in out ? real(out[name].sourcePath) : null;
    if (held && !files.has(held)) files.set(held, out[name].relPath);
    if (files.size > 1 && keepClashes) {
      const all = [...files].map(([file, rel]) => ({ sourcePath: file, relPath: rel }));
      for (const e of (out[name] && out[name].all) || []) if (!all.some((x) => real(x.sourcePath) === real(e.sourcePath))) all.push(e);
      out[name] = { sourcePath: all[0].sourcePath, relPath: all[0].relPath, all };
    } else if (files.size > 1) {
      delete out[name];
      console.warn(`map pages: "${name}" is two different files (${[...files.values()].join(', ')}), so no map shows it: give each map page its own file name`);
    } else if (!held) {
      const [file] = files.keys();
      out[name] = { sourcePath: file, relPath: name };
    }
  }
  return nfcLookupTable(out, { foldCase: false });
}

module.exports = { withPathNamedPages, pathNamesOf };
