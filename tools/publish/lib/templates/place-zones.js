'use strict';
// The zones a place's page and the Campaign Overview's page share (maps, 1.14.0): "Places Within" cards and "Maps".
const { escapeHtml, relativeHref, publishedSource, encodeHref, relativePath, encodeImageUrl } = require('../processor');
const { excerptFromMarkdown } = require('../excerpt');
const { placeTree } = require('../place-tree');
const { canonicalNfc } = require('../unicode');
const { refTarget } = require('../wikilink');

// "Places Within": a card for each of `children` (pages), linking from `page`.
function placeCardsHtml(children, page, publishConfig) {
  if (!children.length) return '';
  const cards = children.map((child) => {
    const href = encodeHref(relativeHref(page.outputPath, child.outputPath));
    const excerpt = excerptFromMarkdown(publishedSource(child),
      { excludeSections: (publishConfig && publishConfig.exclude_sections) || [] });
    return `<a class="entity-card" href="${href}">
  <h4>${escapeHtml(child.displayTitle)}</h4>
  ${excerpt ? `<div class="card-excerpt">${escapeHtml(excerpt)}</div>` : ''}
</a>`;
  }).join('\n');
  return `<div class="sub-locations">
  <h2>Places Within</h2>
  <div class="card-grid">${cards}</div>
</div>`;
}

// The published places that hang straight from the Overview page (place-tree.js's one rule): a place whose parent is
// the Overview, or none, or a place that is not published.
function overviewChildren(overview, pages) {
  const places = pages.filter((p) => p.frontmatter.type === 'location');
  const lookup = new Map();
  const names = (p) => [p.title, p.displayTitle, p.frontmatter.name, ...[].concat(p.frontmatter.aliases || [])];
  const add = (p) => { for (const n of names(p)) if (typeof n === 'string' && n.trim()) { const k = canonicalNfc(n.replace(/_/g, ' ').trim()).toLowerCase(); if (!lookup.has(k)) lookup.set(k, p); } };
  places.forEach(add);
  add(overview);
  const parentOf = (p) => {
    const ref = p.frontmatter.parent_location;
    const t = ref ? refTarget(Array.isArray(ref) ? ref[0] : ref) : '';
    return t ? lookup.get(canonicalNfc(String(t).split('/').pop().replace(/_/g, ' ').trim()).toLowerCase()) || null : null;
  };
  return placeTree(places, { overview, parentOf }).children
    .map((n) => n.note).sort((a, b) => a.displayTitle.localeCompare(b.displayTitle));
}

// "Maps": one figure per map entry (maps.js). `entries` come from mapsOf for this site, so on the player site no entry
// holds a GM picture and none is written here. A picture the build did not find (imageMap) is not linked.
//
// Markup, read by the full-screen viewer:
//   <figure class="map-card" data-map-src="player picture" [data-map-interactive="true"]
//           [data-gm-layer="GM picture" data-gm-kind="twin|overlay"]>   (the GM attributes: GM build only)
// A GM-only map (no player half) is the GM build's alone; its one picture is data-map-src, and it is marked GM only.
function mapsSectionHtml(entries, { page, imageMap, useImage }) {
  if (!entries || !entries.length) return '';
  const dir = page.outputPath.substring(0, page.outputPath.lastIndexOf('/'));
  const urlOf = (name) => {
    const entry = name && imageMap ? imageMap[name] : null;
    if (!entry) return null;
    if (useImage) useImage(name);
    return encodeImageUrl(relativePath(dir, 'images/' + entry.relPath));
  };
  const cards = entries.map((e) => {
    const gmOnly = !e.player;
    const main = urlOf(gmOnly ? e.picture.gm : e.picture.player);
    const layer = !gmOnly && e.gm ? urlOf(e.picture.gm) : null;
    const attrs = [
      main ? `data-map-src="${escapeHtml(main)}"` : '',
      e.interactive ? 'data-map-interactive="true"' : '',
      layer ? `data-gm-layer="${escapeHtml(layer)}" data-gm-kind="${e.overlay ? 'overlay' : 'twin'}"` : '',
    ].filter(Boolean).join(' ');
    const thumb = main && !e.interactive ? `<img src="${escapeHtml(main)}" alt="${escapeHtml(e.title)}" loading="lazy">` : '';
    const open = main && e.interactive ? `<a class="map-open" href="${escapeHtml(main)}">Open</a>` : '';
    const tag = gmOnly ? ' <span class="map-gm-only">GM only</span>' : '';
    return `<figure class="map-card"${attrs ? ' ' + attrs : ''}>
  ${thumb}${open}
  <figcaption>${escapeHtml(e.title)}${tag}</figcaption>
</figure>`;
  }).join('\n');
  return `<div class="place-maps">
  <h2>Maps</h2>
  <div class="map-grid">${cards}</div>
</div>`;
}

module.exports = { placeCardsHtml, overviewChildren, mapsSectionHtml };
