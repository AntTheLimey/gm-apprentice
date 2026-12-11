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
// exists, whose real path (links followed) stays inside the vault. Anything else is left out (a path out of the vault is
// refused). A name already in the table keeps its entry.
function withPathNamedPages(table, vaultPath, notes) {
  let root;
  try { root = fs.realpathSync(vaultPath); } catch { return table; }
  const added = Object.create(null);
  for (const note of notes || []) {
    if (!note || String(((note.frontmatter || {}).doc_type) || '').trim().toLowerCase() !== 'map') continue;
    for (const written of pathNamesOf(note)) {
      const rel = path.posix.normalize(written.replace(/^\.?\/+/, ''));
      if (!rel || rel.startsWith('../') || path.isAbsolute(rel)) continue;
      let real;
      try {
        real = fs.realpathSync(path.resolve(root, ...rel.split('/')));
        if (!fs.statSync(real).isFile()) continue;
      } catch { continue; }
      if (!real.startsWith(root.endsWith(path.sep) ? root : root + path.sep)) continue;
      const name = canonicalNfc(path.posix.basename(rel));
      if (name in table || name in added) continue;
      added[name] = { sourcePath: path.resolve(vaultPath, ...rel.split('/')), relPath: name };
    }
  }
  return Object.keys(added).length ? nfcLookupTable(Object.assign(Object.create(null), table, added), { foldCase: false }) : table;
}

module.exports = { withPathNamedPages, pathNamesOf };
