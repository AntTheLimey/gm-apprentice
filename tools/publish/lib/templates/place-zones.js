'use strict';
// The zones a place's page and the Campaign Overview's page share (maps, 1.14.0): "Places Within" cards and "Maps".
const { escapeHtml, relativeHref, publishedSource, encodeHref, relativePath, encodeImageUrl } = require('../processor');
const { excerptFromMarkdown } = require('../excerpt');
const { placeTree } = require('../place-tree');
const { MAP_PAGE } = require('../scanner');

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
// the Overview, or none, or a place that is not published. `parentOf(page)` is the build's own resolver.
function overviewChildren(overview, pages, parentOf) {
  const places = pages.filter((p) => p.frontmatter.type === 'location');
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
// The file names a card shows for an entry: `main` (its own picture: the player half's, a GM-only map's), and `layer`
// (the GM layer: GM build only, and only when both halves are one kind: two pictures, or two pages; there is no
// overlaying a page, so a mixed pair shows the player half alone). The one rule: the build copies only these pages.
function shownFiles(e) {
  const gmOnly = !e.player;
  const main = (gmOnly ? e.picture.gm : e.picture.player) || null;
  const layerFits = e.interactive === MAP_PAGE.test(e.picture.gm || '');
  return { main, layer: !gmOnly && e.gm && layerFits ? e.picture.gm || null : null };
}

function mapsSectionHtml(entries, { page, imageMap, useImage, heading = 'Maps' }) {
  if (!entries || !entries.length) return '';
  const dir = page.outputPath.substring(0, page.outputPath.lastIndexOf('/'));
  const urlOf = (name, files) => {
    const entry = name ? (files && files[name]) || (imageMap && imageMap[name]) || null : null;
    if (!entry) return null;
    if (useImage && !MAP_PAGE.test(name)) useImage(name);
    return encodeImageUrl(relativePath(dir, 'images/' + entry.relPath));
  };
  const cards = entries.map((e) => {
    const gmOnly = !e.player;
    const shown = shownFiles(e);
    const main = urlOf(shown.main, e.files);
    const layer = urlOf(shown.layer, e.files);
    const attrs = [
      main ? `data-map-src="${escapeHtml(main)}"` : '',
      e.interactive ? 'data-map-interactive="true"' : '',
      layer ? `data-gm-layer="${escapeHtml(layer)}" data-gm-kind="${e.overlay && !e.interactive ? 'overlay' : 'twin'}"` : '',
    ].filter(Boolean).join(' ');
    const thumb = main && !e.interactive ? `<img src="${escapeHtml(main)}" alt="${escapeHtml(e.title)}" loading="lazy">` : '';
    const open = main && e.interactive ? `<a class="map-open" href="${escapeHtml(main)}" rel="noopener">Open</a>` : '';
    const tag = gmOnly ? ' <span class="map-gm-only">GM only</span>' : '';
    return `<figure class="map-card"${attrs ? ' ' + attrs : ''}>
  ${thumb}${open}
  <figcaption>${escapeHtml(e.title)}${tag}</figcaption>
</figure>`;
  }).join('\n');
  return `<div class="place-maps">
  ${heading ? `<h2>${escapeHtml(heading)}</h2>\n  ` : ''}<div class="map-grid">${cards}</div>
</div>`;
}

module.exports = { placeCardsHtml, overviewChildren, mapsSectionHtml, shownFiles };
