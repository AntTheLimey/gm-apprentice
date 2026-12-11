'use strict';
// 1.14.0 roots every top-level place at the campaign Overview (parent_location). The Locations listing still groups
// those places by location_type (a parent that is the Overview counts as none), and a place's breadcrumb and "Part of"
// show the campaign by its name, linked to the Overview's page when the site has one.
const { describe, it, after } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { buildBoth } = require('../helpers/gm-build');

const pageOf = (site, re) => site.files().map((f) => path.relative(site.dir, f).split(path.sep).join('/')).find((r) => re.test(r));
const crumbsOf = (html) => {
  const m = /<nav class="breadcrumbs" aria-label="Breadcrumb">([\s\S]*?)<\/nav>/.exec(html);
  return m ? m[1] : null;
};

describe('places rooted at the campaign Overview', () => {
  const s = buildBoth({
    'Campaign Overview.md': '---\ntype: campaign_overview\ncampaign: Canticle\n---\n\nThe campaign.\n',
    'Locations/Calcutta.md': '---\ntype: location\nlocation_type: city\nparent_location: "[[Campaign Overview]]"\n---\n\nA city.\n',
    'Locations/Madras.md': '---\ntype: location\nlocation_type: city\nparent_location: "[[Campaign Overview]]"\n---\n\nA city.\n',
    'Locations/Hooghly.md': '---\ntype: location\nlocation_type: river\nparent_location: "[[Campaign Overview]]"\n---\n\nA river.\n',
    'Locations/Fort William.md': '---\ntype: location\nlocation_type: fort\nparent_location: "[[Calcutta]]"\n---\n\nA fort.\n',
  });
  after(() => s.cleanup());

  it('the Locations listing groups top-level places by location_type, never under the Overview', () => {
    const rel = pageOf(s.player, /^locations\/index\.html$/);
    assert.ok(rel, 'no Locations listing');
    const html = s.player.read(...rel.split('/'));
    assert.doesNotMatch(html, /Campaign Overview/);
    assert.match(html, /city/i);
    assert.match(html, /river/i);
  });

  it('a top-level place shows the campaign above it, by its name, linked to the Overview page', () => {
    assert.ok(pageOf(s.player, /^campaign-overview\.html$/), 'the Overview page');
    const html = s.player.read('locations', 'calcutta.html');
    assert.match(crumbsOf(html), /<a href="\.\.\/campaign-overview\.html">Canticle<\/a><span class="sep">&rsaquo;<\/span>Calcutta$/);
    assert.match(html, /Part of<\/h4>\s*<ul>\s*<li><a href="\.\.\/campaign-overview\.html">Canticle<\/a>/);
  });

  it('a nested place keeps its own parent', () => {
    const html = s.player.read('locations', 'fort-william.html');
    assert.match(crumbsOf(html), /Calcutta<\/a><span class="sep">&rsaquo;<\/span>Fort William$/);
  });
});

describe('places rooted at an Overview the site does not publish', () => {
  const s = buildBoth({
    'Campaign Overview.md': '---\ntype: campaign_overview\ncampaign: Canticle\npublish: false\n---\n\nThe campaign.\n',
    'Locations/Calcutta.md': '---\ntype: location\nlocation_type: city\nparent_location: "[[Campaign Overview]]"\n---\n\nA city.\n',
  });
  after(() => s.cleanup());

  // The Overview has no page on the player site: there is no campaign crumb (Home already is the campaign), and the
  // unpublished `campaign:` is never named. The GM site shows the campaign, linked to the Overview's page.
  it('the player crumb has no campaign step and names no unpublished campaign', () => {
    const html = s.player.read('locations', 'calcutta.html');
    assert.match(crumbsOf(html), /<a href="\.\.\/index\.html">Home<\/a><span class="sep">&rsaquo;<\/span><a href="index\.html">Locations<\/a><span class="sep">&rsaquo;<\/span>Calcutta$/);
    assert.doesNotMatch(html, /campaign-overview\.html|Canticle|Campaign Overview/);
  });
  it('the GM site keeps the campaign crumb, linked to the Overview page', () => {
    const html = s.gm.read('locations', 'calcutta.html');
    assert.match(crumbsOf(html), /<a href="\.\.\/campaign-overview\.html">Canticle<\/a><span class="sep">&rsaquo;<\/span>Calcutta$/);
  });
});

describe('places rooted at an Overview whose campaign field the site hides', () => {
  const s = buildBoth({
    'Campaign Overview.md': '---\ntype: campaign_overview\ncampaign: Hiddenword\n---\n\nThe campaign.\n',
    'Locations/Calcutta.md': '---\ntype: location\nlocation_type: city\nparent_location: "[[Campaign Overview]]"\n---\n\nA city.\n',
  }, { player: { hide: { fields: ['campaign'] } }, sites: ['player'] });
  after(() => s.cleanup());

  // the trail reads the Overview's published fields: a hidden campaign name is never printed
  it('the trail names the Overview by its link, never the hidden campaign name', () => {
    const html = s.player.read('locations', 'calcutta.html');
    assert.doesNotMatch(html, /Hiddenword/);
    assert.match(crumbsOf(html), /<a href="\.\.\/campaign-overview\.html">Campaign Overview<\/a>/);
  });
});

describe("a place whose parent is an ordinary place sharing the Overview's alias", () => {
  const s = buildBoth({
    'Campaign Overview.md': '---\ntype: campaign_overview\ncampaign: Canticle\naliases: [Atlas]\n---\n\nThe campaign.\n',
    'Regions/Atlas.md': '---\ntype: location\nlocation_type: region\npublish: false\n---\n\nA region.\n',
    'Locations/Calcutta.md': '---\ntype: location\nlocation_type: city\nparent_location: "[[Regions/Atlas]]"\n---\n\nA city.\n',
  }, { sites: ['player'] });
  after(() => s.cleanup());

  // the link opens the region, not the Overview; the region is unpublished, so the listing never names it and groups
  // the city by its location_type (maps 1.14.0: an unpublished parent is walked through, never named)
  it('the Locations listing never names the unpublished region, and groups the city by location_type', () => {
    const html = s.player.read('locations', 'index.html');
    assert.doesNotMatch(html, /Atlas/);
    assert.match(html, /city/i);
  });
});
