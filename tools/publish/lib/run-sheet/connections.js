'use strict';
// A note's connections for the GM's drawer (#915): the player site's own model (lib/connections.js: its tabs, groups,
// tones and lines), built from the run sheet's vault index with every note and its whole text, since the drawer is
// the GM's. An item's `outputPath` is its note's vault path, for the drawer's own links.
const { buildConnections, connectionExtrasOf } = require('../connections');
const { publishedWrapUpFor } = require('../session-hub');
const { buildLinkMap } = require('../scanner');
const { buildBacklinks } = require('../backlinks');
const { renderConnections } = require('../templates/connections');
const { entry } = require('../settings/registry');

// The layout the vault asks of its site (player_site.features.connections: tree, web or cards), read for the GM's screen
// too. `off` leaves the section out of the players' pages, but the GM's drawer still needs the ties: it shows the tree.
const SETTING = entry('player_site.features.connections');
function layoutOf(values) {
  const v = SETTING.name.split('.').reduce((at, key) => (at && typeof at === 'object' ? at[key] : undefined), values);
  return SETTING.values.includes(v) && v !== 'off' ? v : v === 'off' ? 'tree' : SETTING.default;
}

// The section's HTML, drawn by the site's own renderer (lib/templates/connections.js) with the GM's whole view: a tie the
// site keeps back (gm_only) is there, marked "GM-only". A link is `#note=<vault path>`, which the page opens in the panel.
const NOTE_HREF = '#note=';
const hrefOf = (to) => NOTE_HREF + encodeURIComponent(to);
function connectionsHtml(model, mode) {
  return renderConnections(model, { mode, heading: 'h3', gm: true, hrefOf });
}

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

module.exports = { connectionsOf, connectionsHtml, layoutOf, NOTE_HREF };
