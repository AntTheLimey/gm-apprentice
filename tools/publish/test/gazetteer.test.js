'use strict';
// The Gazetteer (maps, 1.14.0): one page listing every map by place, from the campaign down, on both sites.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { build } = require('../lib/build');
const { writeNewConfig } = require('./helpers/settings-files');
const { makePng } = require('./helpers/make-png');

function quiet(run) {
  const saved = { log: console.log, warn: console.warn, error: console.error };
  console.log = () => {}; console.warn = () => {}; console.error = () => {}; console.error = () => {};
  try { return run(); } finally { Object.assign(console, saved); }
}

const map = (fm) => `---\ntype: document\ndoc_type: map\n${fm}---\n\nBody.\n`;
const loc = (parent, extra = '') => `---\ntype: location\n${parent ? `parent_location: "[[${parent}]]"\n` : ''}${extra}---\n\nA place.\n`;
const FILES = {
  '_Campaign/Overview.md': '---\ntype: campaign_overview\ncampaign: Salt Road\n---\n\n## Premise\n\nA coast.\n',
  'Locations/Harbour.md': loc('Overview'),
  'Locations/Inn.md': loc('Harbour'),
  'Locations/Cellar.md': loc('Inn'),
  'Locations/Lighthouse.md': loc('Overview'),
  'Locations/Quiet_Hill.md': loc('Overview'),
  'Locations/Hidden_Fort.md': loc('Overview', 'publish: false\n'),
  'Locations/Fort_Gate.md': loc('Hidden_Fort'),
  'Documents/Inn_Plan.md': map('name: Inn ground floor\nmap_of: "[[Inn]]"\nportrait: inn.png\n'),
  'Documents/Inn_Plan_GM.md': map('player_version: "[[Inn_Plan]]"\nportrait: inn-gm-secret.png\npublish: false\n'),
  'Documents/Cellar_Secret.md': map('name: Smugglers Tunnel\nmap_of: "[[Cellar]]"\nkeeper_overlay: true\nportrait: tunnel-secret.png\npublish: false\n'),
  'Documents/World.md': map('name: The Salt Coast\nmap_of: "[[Overview]]"\nportrait: world.png\n'),
  'Documents/Gate.md': map('name: Gate Plan\nmap_of: "[[Fort_Gate]]"\nportrait: gate.png\n'),
};
const PICTURES = ['inn.png', 'inn-gm-secret.png', 'tunnel-secret.png', 'world.png', 'gate.png', 'world-gm.png'];

function site({ gm = false, files = {}, drop = [], settings = {}, extra = {}, gmSettings = {} } = {}) {
  const gmRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'gaz-gm-'));
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'gaz-'));
  const vault = path.join(root, 'vault');
  const all = { ...FILES, ...files };
  for (const d of drop) delete all[d];
  for (const [rel, text] of Object.entries(all)) {
    fs.mkdirSync(path.dirname(path.join(vault, rel)), { recursive: true });
    fs.writeFileSync(path.join(vault, rel), text);
  }
  fs.mkdirSync(path.join(vault, '_attachments'), { recursive: true });
  for (const name of PICTURES) fs.writeFileSync(path.join(vault, '_attachments', name), makePng(8, 8));
  writeNewConfig(vault, {
    version: 1,
    player_site: { title: 'Salt Road', folder_map: { Locations: 'locations', Documents: 'documents', ...(gm ? { _Campaign: 'campaign' } : {}) }, ...settings },
    ...(gm ? { gm_site: { publish: true, folder: path.join(gmRoot, 'site'), ...gmSettings } } : {}),
    ...extra,
  });
  const configPath = path.join(root, 'vault.config.json');
  fs.writeFileSync(configPath, JSON.stringify({ vaultPath: './vault' }));
  quiet(() => build(gm ? { configPath, site: 'gm' } : { configPath }));
  const docs = gm ? path.join(gmRoot, 'site') : path.join(root, 'docs');
  const names = fs.readdirSync(docs, { recursive: true }).map(String).map((f) => f.split(path.sep).join('/'));
  const text = (f) => fs.readFileSync(path.join(docs, f), 'utf8');
  const htmls = names.filter((f) => /\.(html|json)$/.test(f)).map((f) => ({ name: f, text: text(f) }));
  return { names, text, htmls, page: (f) => (names.includes(f) ? text(f) : null), configPath };
}

const order = (html, words) => words.map((w) => html.indexOf(w));
const ascending = (xs) => xs.every((x, i) => x >= 0 && (i === 0 || x > xs[i - 1]));

test('player site: the tree runs from the campaign down, places without maps only above one that has one', () => {
  const html = site().page('maps/index.html');
  assert.ok(html, 'no gazetteer page');
  assert.match(html, /<h1 class="page-title">Gazetteer<\/h1>/);
  assert.match(html, /<h2><a href="\.\.\/index\.html">Salt Road<\/a><\/h2>/);
  assert.match(html, /The Salt Coast/);
  assert.match(html, /<h3><a href="\.\.\/locations\/harbour\.html">Harbour<\/a><\/h3>/);
  assert.match(html, /<h4><a href="\.\.\/locations\/inn\.html">Inn<\/a><\/h4>/);
  assert.ok(ascending(order(html, ['Salt Road', 'The Salt Coast', 'Harbour', 'Inn ground floor'])));
  assert.match(html, /data-map-src="\.\.\/images\/[^"]*inn\.png"/);
  // Harbour has no map of its own but a descendant does; Lighthouse and Quiet Hill have none anywhere below
  assert.doesNotMatch(html, /Lighthouse|Quiet Hill/);
  // Fort Gate is published; its parent is not, so it hangs from the campaign, and the parent's name is nowhere
  assert.match(html, /<h3><a href="\.\.\/locations\/fort-gate\.html">Fort Gate<\/a><\/h3>/);
  assert.match(html, /Gate Plan/);
});

test('player site: no GM map, no GM picture and no unpublished place name anywhere', () => {
  const s = site();
  for (const f of s.htmls) {
    assert.doesNotMatch(f.text, /Smugglers Tunnel|inn-gm-secret|tunnel-secret|data-gm-layer|data-gm-kind|GM only/, f.name);
  }
  // the unpublished place's name is not on the Gazetteer
  assert.doesNotMatch(s.page('maps/index.html'), /Hidden Fort/);
  assert.ok(!s.names.some((f) => /inn-gm-secret|tunnel-secret/.test(f)));
  // Cellar has only a GM-only map: no player entry, so it is not listed
  assert.doesNotMatch(s.page('maps/index.html'), /Cellar/);
});

test('player site: the Find box has no GM map entry', () => {
  const s = site();
  const idx = s.text('search-index.json');
  assert.doesNotMatch(idx, /Smugglers Tunnel|tunnel-secret|inn-gm-secret/);
});

test('the menu links the Gazetteer, under its setting name, only when a map is listed', () => {
  const s = site();
  assert.match(s.page('index.html'), /<a href="maps\/index\.html">Gazetteer<\/a>/);
  const none = site({ drop: ['Documents/Inn_Plan.md', 'Documents/Inn_Plan_GM.md', 'Documents/Cellar_Secret.md', 'Documents/World.md', 'Documents/Gate.md'] });
  assert.equal(none.page('maps/index.html'), null);
  assert.doesNotMatch(none.page('index.html'), /maps\//);
});

test('the name is a setting', () => {
  const s = site({ settings: { gazetteer: { name: 'Atlas of the Coast' } } });
  const html = s.page('maps/index.html');
  assert.match(html, /<h1 class="page-title">Atlas of the Coast<\/h1>/);
  assert.match(html, /<title>Atlas of the Coast/);
  assert.match(s.page('index.html'), />Atlas of the Coast<\/a>/);
});

test('a blank name is the default Gazetteer', () => {
  const s = site({ settings: { gazetteer: { name: '   ' } } });
  assert.match(s.page('maps/index.html'), /<h1 class="page-title">Gazetteer<\/h1>/);
  assert.match(s.page('index.html'), />Gazetteer<\/a>/);
});

test('GM site: GM-only maps are listed, marked, and the campaign links to its Overview page', () => {
  const s = site({ gm: true });
  const html = s.page('maps/index.html');
  assert.match(html, /Smugglers Tunnel/);
  assert.match(html, /map-gm-only">GM only</);
  assert.match(html, /data-gm-layer="[^"]*inn-gm-secret\.png"/);
  assert.match(html, /<h2><a href="\.\.\/campaign\/overview\.html">Salt Road<\/a><\/h2>/);
  assert.match(html, /Hidden Fort/);
});

test('a vault page at maps/index.html stops the build with a clear error, and writes nothing', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'gaz-clash-'));
  const vault = path.join(root, 'vault');
  const all = { ...FILES, 'Maps/Index.md': '---\ntype: document\n---\n\nMine.\n' };
  for (const [rel, text] of Object.entries(all)) {
    fs.mkdirSync(path.dirname(path.join(vault, rel)), { recursive: true });
    fs.writeFileSync(path.join(vault, rel), text);
  }
  writeNewConfig(vault, { version: 1, player_site: { folder_map: { Locations: 'locations', Documents: 'documents', Maps: 'maps' } } });
  const configPath = path.join(root, 'vault.config.json');
  fs.writeFileSync(configPath, JSON.stringify({ vaultPath: './vault' }));
  assert.throws(() => quiet(() => build({ configPath })), /maps\/index\.html is the Gazetteer's address[\s\S]*Maps\/Index\.md lands there[\s\S]*Nothing was written/);
  assert.ok(!fs.existsSync(path.join(root, 'docs', 'index.html')));
});

test('a vault with no map may keep its own page at maps/index.html', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'gaz-own-'));
  const vault = path.join(root, 'vault');
  const all = { '_Campaign/Overview.md': FILES['_Campaign/Overview.md'], 'Maps/Index.md': '---\ntype: document\n---\n\nMine.\n' };
  for (const [rel, text] of Object.entries(all)) {
    fs.mkdirSync(path.dirname(path.join(vault, rel)), { recursive: true });
    fs.writeFileSync(path.join(vault, rel), text);
  }
  writeNewConfig(vault, { version: 1, player_site: { folder_map: { Maps: 'maps' } } });
  const configPath = path.join(root, 'vault.config.json');
  fs.writeFileSync(configPath, JSON.stringify({ vaultPath: './vault' }));
  quiet(() => build({ configPath }));
  assert.match(fs.readFileSync(path.join(root, 'docs', 'maps', 'index.html'), 'utf8'), /Mine\./);
});

// Every route that can put a file at maps/index.html stops the build, but only when the Gazetteer is written.
function trial(files, player = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'gaz-route-'));
  const vault = path.join(root, 'vault');
  for (const [rel, text] of Object.entries({ ...FILES, ...files })) {
    fs.mkdirSync(path.dirname(path.join(vault, rel)), { recursive: true });
    fs.writeFileSync(path.join(vault, rel), text);
  }
  fs.mkdirSync(path.join(vault, '_attachments'), { recursive: true });
  for (const name of PICTURES) fs.writeFileSync(path.join(vault, '_attachments', name), makePng(8, 8));
  writeNewConfig(vault, { version: 1, player_site: { folder_map: { Locations: 'locations', Documents: 'documents' }, ...player } });
  const configPath = path.join(root, 'vault.config.json');
  fs.writeFileSync(configPath, JSON.stringify({ vaultPath: './vault' }));
  return { root, run: () => quiet(() => build({ configPath })) };
}
const PROP_AT_GAZETTEER = {
  'Documents/Atlas.md': '---\ntype: prop\nprop_file: atlas.html\nprop_address: maps/index.html\n---\nAn atlas.\n',
  'Documents/atlas.html': '<!doctype html><html><body><h1>Atlas</h1></body></html>',
};

test('own_pages, a kept folder, a prop address and the props address each stop the build when maps are listed', () => {
  const stops = /maps\/index\.html is the Gazetteer's address[\s\S]*Nothing was written/;
  assert.throws(() => trial({}, { own_pages: ['maps/index.html'] }).run(), /own_pages|own pages/i);
  assert.throws(() => trial({}, { own_pages: ['maps/index.html'] }).run(), stops);
  assert.throws(() => trial({}, { keep: ['maps'] }).run(), /kept/);
  assert.throws(() => trial(PROP_AT_GAZETTEER).run(), /prop/);
  assert.throws(() => trial(PROP_AT_GAZETTEER).run(), stops);
  const props = { 'Documents/Atlas.md': PROP_AT_GAZETTEER['Documents/Atlas.md'].replace('prop_address: maps/index.html\n', ''), 'Documents/atlas.html': PROP_AT_GAZETTEER['Documents/atlas.html'] };
  assert.throws(() => trial(props, { props: { address: 'maps/index.html' } }).run(), /props page there/);
});

// Two addresses are one file when they match after NFC and case folding (props/address.js addressKey), as on a Mac or
// Windows disk: every route is refused in any letter case.
test('each route stops the build at the Gazetteer\'s address in any letter case', () => {
  const stops = /maps\/index\.html is the Gazetteer's address[\s\S]*Nothing was written/;
  assert.throws(() => trial({}, { own_pages: ['Maps/Index.html'] }).run(), stops);
  assert.throws(() => trial({}, { keep: ['Maps'] }).run(), stops);
  assert.throws(() => trial({ ...PROP_AT_GAZETTEER, 'Documents/Atlas.md': PROP_AT_GAZETTEER['Documents/Atlas.md'].replace('maps/index.html', 'Maps/Index.html') }).run(), stops);
  const props = { 'Documents/Atlas.md': PROP_AT_GAZETTEER['Documents/Atlas.md'].replace('prop_address: maps/index.html\n', ''), 'Documents/atlas.html': PROP_AT_GAZETTEER['Documents/atlas.html'] };
  assert.throws(() => trial(props, { props: { address: 'Maps/Index.html' } }).run(), stops);
});

test('with no map listed on the site, those same routes build as they did', () => {
  const noMaps = ['Documents/Inn_Plan.md', 'Documents/Inn_Plan_GM.md', 'Documents/Cellar_Secret.md', 'Documents/World.md', 'Documents/Gate.md'];
  for (const player of [{ own_pages: ['maps/index.html'] }, { keep: ['maps'] }]) {
    const t = trial({}, player);
    for (const n of noMaps) fs.rmSync(path.join(t.root, 'vault', n));
    t.run();
    const home = fs.readFileSync(path.join(t.root, 'docs', 'index.html'), 'utf8');
    // the build wrote no Gazetteer: the menu does not link one
    assert.doesNotMatch(home, /href="[^"]*maps\/index\.html"/, JSON.stringify(player));
  }
  // a GM-only map alone lists nothing on the player site
  const t = trial({}, { own_pages: ['maps/index.html'] });
  for (const n of noMaps.filter((x) => x !== 'Documents/Cellar_Secret.md')) fs.rmSync(path.join(t.root, 'vault', n));
  t.run();
  assert.ok(fs.existsSync(path.join(t.root, 'docs', 'index.html')));
});

test('a place unpublished by a folder rule or the publish list still lets its children hang from the nearest published ancestor', () => {
  const files = {
    'Secret/Vault_Wing.md': loc('Harbour'),
    'Locations/Annex.md': loc('Vault_Wing'),
    'Documents/Annex_Plan.md': map('name: Annex Plan\nmap_of: "[[Annex]]"\nportrait: gate.png\n'),
  };
  const s = site({ files, settings: { hide: { folders: ['_meta', '_Templates', 'Secret'] } } });
  const html = s.page('maps/index.html');
  assert.match(html, /<h3><a href="\.\.\/locations\/harbour\.html">Harbour<\/a><\/h3>/);
  // Annex (child of the hidden Vault Wing, itself a child of Harbour) hangs from Harbour: a level below it
  assert.match(html, /<h4><a href="\.\.\/locations\/annex\.html">Annex<\/a><\/h4>/);
  assert.ok(html.indexOf('Annex') > html.indexOf('Harbour'));
  assert.doesNotMatch(html, /Vault Wing/);
});

test('the player Gazetteer heading is the site title, never the unpublished Overview\'s campaign field', () => {
  const overview = { '_Campaign/Overview.md': '---\ntype: campaign_overview\ncampaign: Zanzibar Quill\npublish: false\n---\n\n## Premise\n\nA coast.\n' };
  const s = site({ files: overview, settings: { title: 'Coast Atlas' } });
  const html = s.page('maps/index.html');
  assert.ok(html);
  for (const f of s.htmls) assert.doesNotMatch(f.text, /Zanzibar Quill/, f.name);
  assert.match(html, /<h2><a href="\.\.\/index\.html">Coast Atlas<\/a><\/h2>/);
});

test('a link to an unpublished Overview (a parent, or in prose) is never a "named on published pages but no page" warning', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'gaz-warn-'));
  const vault = path.join(root, 'vault');
  const all = {
    '_Campaign/Campaign_Overview.md': '---\ntype: campaign_overview\ncampaign: Salt Road\npublish: false\n---\n\nA coast.\n',
    'Locations/Harbour.md': '---\ntype: location\nparent_location: "[[Campaign_Overview]]"\n---\n\nA harbour.\n',
    'Locations/Quay.md': '---\ntype: location\nparent_location: "[[Campaign_Overview]]"\n---\n\nA quay, in the [[Campaign_Overview]].\n',
  };
  for (const [rel, text] of Object.entries(all)) {
    fs.mkdirSync(path.dirname(path.join(vault, rel)), { recursive: true });
    fs.writeFileSync(path.join(vault, rel), text);
  }
  writeNewConfig(vault, { version: 1, player_site: { folder_map: { Locations: 'locations' }, features: { connections: 'tree' } } });
  const configPath = path.join(root, 'vault.config.json');
  fs.writeFileSync(configPath, JSON.stringify({ vaultPath: './vault' }));
  const lines = [];
  const saved = { log: console.log, warn: console.warn };
  console.log = (m) => lines.push(String(m)); console.warn = (m) => lines.push(String(m));
  try { build({ configPath }); } finally { Object.assign(console, saved); }
  assert.ok(lines.length > 0);
  const h = fs.readFileSync(path.join(root, 'docs', 'locations', 'harbour.html'), 'utf8');
  assert.ok(!h.includes('Campaign Overview'));
  assert.ok(!lines.some((l) => /named on published pages but|no page, so the name prints/.test(l)), lines.filter((l) => /WARNING/.test(l)).join('\n'));
});

// One parent rule (build.js placeParentOf: the note resolver's file names, paths and aliases; through an unpublished
// place to the nearest published one) for the Gazetteer, the Locations index, "Places Within" and the Overview's page.
test('a parent named by path or alias, or hidden, is read the same on every surface', () => {
  const files = {
    'Locations/Harbour.md': '---\ntype: location\naliases: [Docks]\nparent_location: "[[Overview]]"\n---\n\nA harbour.\n',
    'Locations/Quay.md': loc('Locations/Harbour|the waterfront'),
    'Locations/Pier.md': loc('Docks'),
    'Locations/Region.md': loc('Overview'),
    'Locations/Vault.md': loc('Region', 'publish: false\n'),
    'Locations/Room.md': loc('Vault'),
    'Documents/Room_Map.md': map('name: Room Plan\nmap_of: "[[Room]]"\nportrait: gate.png\n'),
  };
  for (const gm of [false, true]) {
    const s = site({ gm, files });
    const harbour = s.page('locations/harbour.html');
    const within = harbour.slice(harbour.indexOf('Places Within'));
    for (const child of ['Quay', 'Pier', 'Inn']) assert.match(within, new RegExp(`<h4>${child}</h4>`), `${gm}: ${child}`);
    const region = s.page('locations/region.html');
    if (!gm) assert.match(region.slice(region.indexOf('Places Within')), /<h4>Room<\/h4>/, 'a child of an unpublished place hangs from its nearest published ancestor');
    const index = s.page('locations/index.html');
    for (const child of ['quay', 'pier']) {
      assert.match(index, new RegExp(`${child}\\.html`));
      assert.doesNotMatch(index, new RegExp(`<h3><a href="${child}\\.html"`), `${gm}: ${child} must nest under Harbour on the index`);
    }
    if (!gm) {
      assert.doesNotMatch(index, /<h3><a href="room\.html"/, 'Room nests under Region on the index');
      const gaz = s.page('maps/index.html');
      assert.ok(gaz.indexOf('Region') >= 0 && gaz.indexOf('Region') < gaz.indexOf('Room Plan'), 'Room sits under Region on the Gazetteer');
      assert.doesNotMatch(gaz, /Vault/);
    }
  }
});

// The Locations index groups a top-level place by its parent's name only when that parent is a published place: a
// place under an unpublished one (Fort_Gate under Hidden_Fort) groups by its location_type, as under the Overview.
test('player site: the Locations index never names an unpublished parent place', () => {
  const s = site({ files: { 'Locations/Fort_Gate.md': loc('Hidden_Fort', 'location_type: gatehouse\n') } });
  const index = s.page('locations/index.html');
  assert.match(index, /fort-gate\.html/);
  assert.doesNotMatch(index, /Hidden[ _]Fort/i);
  assert.match(index, /gatehouse/i);
});

test('GM site, notes off: a world map GM layer from unpublished notes is copied', () => {
  const s = site({
    gm: true,
    files: {
      '_Campaign/Overview.md': '---\ntype: campaign_overview\ncampaign: Salt Road\npublish: false\n---\n\n## Premise\n\nA coast.\n',
      'Documents/World_GM.md': map('player_version: "[[World]]"\nportrait: world-gm.png\npublish: false\n'),
    },
    gmSettings: { show: { notes: false } },
  });
  const html = s.page('maps/index.html');
  assert.ok(html);
  const m = html.match(/data-gm-layer="\.\.\/images\/([^"]*world-gm\.png)"/);
  assert.ok(m, 'no GM layer on the card');
  assert.ok(s.names.includes('images/' + decodeURIComponent(m[1])), 'GM layer picture not copied');
});

test('a prop at gazetteer/index.html (a GM\'s own Gazetteer prop) no longer clashes with the maps page', () => {
  const t = trial({ ...PROP_AT_GAZETTEER, 'Documents/Atlas.md': PROP_AT_GAZETTEER['Documents/Atlas.md'].replace('maps/index.html', 'gazetteer/index.html') });
  t.run();
  assert.ok(fs.existsSync(path.join(t.root, 'docs', 'maps', 'index.html')));
  assert.ok(fs.existsSync(path.join(t.root, 'docs', 'gazetteer', 'index.html')));
});
