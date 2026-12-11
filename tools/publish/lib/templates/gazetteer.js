'use strict';
// The Gazetteer (maps, 1.14.0): one page listing every map by place, walking the place tree from the campaign down.
// The build hands it the plan (gazetteerPlan in build.js): { name, root } where each node is
// { title, outputPath, entries, children }; a place with no map and none below it is not in the plan.
const { baseShell, cssPath, rootPath, clientScripts } = require('./base');
const { generateBreadcrumbs, renderBreadcrumbs } = require('../breadcrumbs');
const { escapeHtml, relativeHref, encodeHref } = require('../processor');
const { mapsSectionHtml } = require('./place-zones');

const ADDRESS = 'gazetteer/index.html';

function nodeHtml(node, depth, ctx) {
  const level = Math.min(depth + 2, 6);
  const href = encodeHref(relativeHref(ADDRESS, node.outputPath));
  const maps = mapsSectionHtml(node.entries, { page: { outputPath: ADDRESS }, imageMap: ctx.imageMap, useImage: ctx.useImage, heading: null });
  const kids = node.children.map((c) => nodeHtml(c, depth + 1, ctx)).join('\n');
  return `<section class="gazetteer-place">
  <h${level}><a href="${href}">${escapeHtml(node.title)}</a></h${level}>
  ${maps}
${kids}
</section>`;
}

function gazetteerTemplate(plan, navFor, config, publishConfig, { imageMap, useImage } = {}) {
  const crumbs = generateBreadcrumbs(ADDRESS, {});
  const content = `
<h1 class="page-title">${escapeHtml(plan.name)}</h1>
<div class="gazetteer">
${nodeHtml(plan.root, 0, { imageMap, useImage })}
</div>`;
  return baseShell({
    pageType: 'gazetteer',
    title: plan.name,
    siteTitle: config.siteTitle,
    cssHref: cssPath(ADDRESS),
    navHtml: navFor(ADDRESS, config),
    rootHref: rootPath(ADDRESS),
    content,
    footer: config.footer,
    genrePreset: publishConfig._genrePreset,
    overridesCss: publishConfig._overridesCss,
    breadcrumbsHtml: renderBreadcrumbs(crumbs),
    scripts: clientScripts(ADDRESS),
  });
}

module.exports = { gazetteerTemplate, GAZETTEER_ADDRESS: ADDRESS };
