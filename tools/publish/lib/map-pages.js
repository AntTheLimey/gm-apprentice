'use strict';
// Map pages named by a vault path. A map note's `.html` portrait or embed written with a folder
// (`_meta/tooling/star-map/star-map-player.html`) names that file exactly, from the vault's root, wherever in the vault it
// is (a hidden folder such as `_meta` too: the note names the file itself). A bare file name keeps its lookup in the pictures
// folder. The page tables (build, run sheet, leak check) are keyed by file name, so a path-named page joins a table under its
// file name, never over one already there; keeper-pictures and the leak rules read names, so they hold it as before.
const fs = require('node:fs');
const path = require('node:path');
const { MAP_PAGE } = require('./scanner');
const { refTarget } = require('./wikilink');
const { canonicalNfc, nfcLookupTable } = require('./unicode');

const EXTERNAL = /^[a-z][a-z0-9+.-]*:/i;
const EMBED = /!?\[\[([^\]|#^]+)(?:[#^][^\]|]*)?(?:\|[^\]]*)?\]\]/g;
const MD_LINK = /!?\[[^\]]*\]\(\s*<?([^)>\s]+)>?[^)]*\)/g;

// The `.html` names a map note writes with a folder: its portrait entries, and its embeds and links.
function pathNamesOf(note) {
  const fm = note.frontmatter || {};
  const out = [];
  const portrait = fm.portrait;
  for (const p of Array.isArray(portrait) ? portrait : [portrait]) if (typeof p === 'string') out.push(refTarget(p));
  const text = String(note.markdown || '');
  for (const m of text.matchAll(EMBED)) out.push(m[1]);
  for (const m of text.matchAll(MD_LINK)) { try { out.push(decodeURIComponent(m[1])); } catch { out.push(m[1]); } }
  return out.map((s) => String(s || '').trim().replace(/\\/g, '/').replace(/^<|>$/g, '').replace(/[?#].*$/, ''))
    .filter((s) => s.includes('/') && MAP_PAGE.test(s) && !EXTERNAL.test(s) && !s.includes('\0'));
}

// `table` with every path-named page of `notes` ({ frontmatter, markdown }) added under its file name: an .html file that
// exists, whose real path (links followed) stays inside the vault; `sourcePath` is that real path. A path out of the vault
// is refused. Keys are file names, so two DIFFERENT real files claiming one name (the player half's `maps/players/map.html`
// and the GM half's `maps/gm/map.html`, or either against a same-named page in the pictures folder) cannot be told apart
// by any reader: the name is refused for every map, a warning naming both files, so a GM page is never served as a player
// one. (One rule, fail closed, rather than keying by path through the run sheet, the build, the leak gate and the Keeper set.)
function withPathNamedPages(table, vaultPath, notes) {
  let root;
  try { root = fs.realpathSync(vaultPath); } catch { return table; }
  const within = (p) => p.startsWith(root.endsWith(path.sep) ? root : root + path.sep);
  const real = (p) => { try { return fs.realpathSync(p); } catch { return null; } };
  const claims = new Map(); // name -> Map(real file -> vault-relative as written)
  const claim = (name, file, shown) => { if (!claims.has(name)) claims.set(name, new Map()); claims.get(name).set(file, shown); };
  for (const note of notes || []) {
    if (!note || String(((note.frontmatter || {}).doc_type) || '').trim().toLowerCase() !== 'map') continue;
    for (const written of pathNamesOf(note)) {
      const rel = path.posix.normalize(written.replace(/^\.?\/+/, ''));
      if (!rel || rel.startsWith('../') || path.isAbsolute(rel)) continue;
      const file = real(path.resolve(root, ...rel.split('/')));
      try { if (!file || !fs.statSync(file).isFile()) continue; } catch { continue; }
      if (!within(file)) continue;
      claim(canonicalNfc(path.posix.basename(rel)), file, rel);
    }
  }
  if (!claims.size) return table;
  const out = Object.assign(Object.create(null), table);
  for (const [name, files] of claims) {
    const held = name in out ? real(out[name].sourcePath) : null;
    if (held && !files.has(held)) files.set(held, out[name].relPath);
    if (files.size > 1) {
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
