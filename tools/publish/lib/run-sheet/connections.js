'use strict';
// A note's connections for the GM's drawer (#915): the player site's own model (lib/connections.js: its tabs, groups,
// tones and lines), built from the run sheet's vault index with every note and its whole text, since the drawer is
// the GM's. An item's `outputPath` is its note's vault path, for the drawer's own links.
const { buildConnections, connectionExtrasOf } = require('../connections');
const { publishedWrapUpFor } = require('../session-hub');
const { buildLinkMap } = require('../scanner');
const { buildBacklinks } = require('../backlinks');

const stemOf = (rel) => String(rel).split('/').pop().replace(/\.md$/i, '');

// connectionsOf(index) -> (notePath) => model | null. Built once for an index.
function connectionsOf(index) {
  const pages = index.notes().map((rel) => {
    const n = index.read(rel) || {};
    const fm = n.fm && typeof n.fm === 'object' ? n.fm : {};
    const named = typeof fm.name === 'string' && fm.name.trim() ? fm.name.trim() : null;
    return { title: stemOf(rel), displayTitle: named || stemOf(rel).replace(/_/g, ' '), outputPath: rel, vaultPath: rel.replace(/\.md$/i, ''), sourcePath: rel, frontmatter: fm, markdown: n.body || '' };
  });
  const linkMap = buildLinkMap(pages);
  const backlinks = buildBacklinks(pages, linkMap);
  // A session index and its Wrap-Up count as one session, and a session or chapter gathers who appeared, what happened
  // and its sessions, as on the player site (the same code, lib/session-hub.js and lib/connections.js).
  const hubPairs = new Map();
  for (const p of pages) { const w = publishedWrapUpFor(p, pages); if (w) hubPairs.set(p, w); }
  const built = buildConnections({
    pages, linkMap, backlinks, hubPairs, imageMap: null, extras: connectionExtrasOf(pages, { backlinks, hubPairs }), noteExists: () => false,
    pageFor: (name) => { try { return index.resolve(name) || undefined; } catch { return undefined; } },
  });
  const byPath = new Map(pages.map((p) => [p.outputPath, p]));
  return (rel) => { const p = byPath.get(rel); return p ? built.for(p) : null; };
}

module.exports = { connectionsOf };
