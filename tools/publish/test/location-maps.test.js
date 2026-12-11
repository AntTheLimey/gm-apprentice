'use strict';
// Maps on a place's page and on the Campaign Overview's page (maps, 1.14.0): the player site shows the player picture
// and no GM one anywhere; the GM site adds the GM layer for the viewer; a map page is titled by its `name:`; a map that
// names no place is a build warning, once, and never page text.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { build } = require('../lib/build');
const { displayTitleOf } = require('../lib/scanner');
const { writeNewConfig } = require('./helpers/settings-files');
const { makePng } = require('./helpers/make-png');

function quiet(run) {
  const warnings = [];
  const saved = { log: console.log, warn: console.warn, error: console.error };
  console.log = () => {};
  console.warn = (...a) => { warnings.push(a.join(' ')); };
  console.error = () => {};
  try { run(); } finally { Object.assign(console, saved); }
  return warnings;
}

const map = (fm, body = '') => `---\ntype: document\ndoc_type: map\n${fm}---\n\n${body}\n`;
const FILES = {
  '_Campaign/Overview.md': '---\ntype: campaign_overview\ncampaign: Salt Road\ncurrent_arc: THE-HIDDEN-ARC\n---\n\n## Premise\n\nA coast.\n',
  'Locations/Harbour.md': '---\ntype: location\nparent_location: "[[Overview]]"\n---\n\nA harbour town.\n',
  'Locations/Inn.md': '---\ntype: location\nparent_location: "[[Harbour]]"\n---\n\nAn inn.\n',
  'Documents/Inn_Plan.md': map('name: The Inn, ground floor\nmap_of: "[[Inn]]"\nportrait: inn-player.png\n'),
  'Documents/Inn_Plan_GM.md': map('player_version: "[[Inn_Plan]]"\nportrait: inn-gm-secret.png\npublish: false\n'),
  'Documents/Harbour_Overlay.md': map('name: Harbour\nmap_of: "[[Harbour]]"\nportrait: harbour.png\n'),
  'Documents/Harbour_Overlay_GM.md': map('player_version: "[[Harbour_Overlay]]"\nkeeper_overlay: true\nportrait: harbour-layer-secret.png\npublish: false\n'),
  'Documents/World.md': map('name: The Salt Coast\nmap_of: "[[Overview]]"\nportrait: world.png\n'),
  'Documents/Secret_Map.md': map('name: Hidden Vault\nkeeper_overlay: true\nmap_of: "[[Inn]]"\nportrait: secret-only.png\npublish: false\n'),
  'Documents/Loose.md': map('name: Loose Map\nportrait: loose.png\n'),
};
const PICTURES = ['inn-player.png', 'inn-gm-secret.png', 'harbour.png', 'harbour-layer-secret.png', 'world.png', 'loose.png', 'secret-only.png'];

function site({ gm = false, files = {}, attach = {} } = {}) {
  const gmRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'loc-maps-gm-'));
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'loc-maps-'));
  const vault = path.join(root, 'vault');
  const all = { ...FILES, ...files };
  for (const [rel, text] of Object.entries(all)) {
    fs.mkdirSync(path.dirname(path.join(vault, rel)), { recursive: true });
    fs.writeFileSync(path.join(vault, rel), text);
  }
  fs.mkdirSync(path.join(vault, '_attachments'), { recursive: true });
  for (const name of PICTURES) fs.writeFileSync(path.join(vault, '_attachments', name), makePng(8, 8));
  for (const [name, body] of Object.entries(attach)) fs.writeFileSync(path.join(vault, '_attachments', name), body === null ? makePng(8, 8) : body);
  writeNewConfig(vault, {
    version: 1,
    player_site: { folder_map: { Locations: 'locations', Documents: 'documents', ...(gm ? { _Campaign: 'campaign' } : {}) } },
    ...(gm ? { gm_site: { publish: true, folder: path.join(gmRoot, 'site') } } : {}),
  });
  const configPath = path.join(root, 'vault.config.json');
  fs.writeFileSync(configPath, JSON.stringify({ vaultPath: './vault' }));
  const warnings = quiet(() => build(gm ? { configPath, site: 'gm' } : { configPath }));
  const docs = gm ? path.join(gmRoot, 'site') : path.join(root, 'docs');
  const pages = fs.readdirSync(docs, { recursive: true }).filter((f) => String(f).endsWith('.html'))
    .map((f) => ({ name: String(f).split(path.sep).join('/'), html: fs.readFileSync(path.join(docs, String(f)), 'utf8') }));
  const files_ = fs.readdirSync(docs, { recursive: true }).map(String);
  return { pages, warnings, files: files_, page: (name) => (pages.find((p) => p.name === name) || {}).html };
}

test('player site: a place page shows the player picture and no GM or overlay picture anywhere', () => {
  const s = site();
  const inn = s.page('locations/inn.html');
  assert.match(inn, /<h2>Maps<\/h2>/);
  assert.match(inn, /data-map-src="\.\.\/images\/[^"]*inn-player\.png"/);
  assert.match(inn, /The Inn, ground floor/);
  const harbour = s.page('locations/harbour.html');
  assert.match(harbour, /data-map-src="\.\.\/images\/[^"]*harbour\.png"/);
  for (const p of s.pages) {
    const hit = /[\s\S]{80}(inn-gm-secret|harbour-layer-secret|data-gm-layer|data-gm-kind)[\s\S]{40}/.exec(p.html);
    assert.ok(!hit, p.name + ' ' + (hit && hit[0]));
  }
  assert.ok(!s.files.some((f) => /inn-gm-secret|harbour-layer-secret/.test(f)), 'a GM picture was copied to the player site');
});

test('GM site: the pair carries its twin or overlay picture as data-gm-layer', () => {
  const s = site({ gm: true });
  const inn = s.page('locations/inn.html');
  assert.match(inn, /<figure class="map-card" data-map-src="\.\.\/images\/[^"]*inn-player\.png" data-gm-layer="\.\.\/images\/[^"]*inn-gm-secret\.png" data-gm-kind="twin"/);
  const harbour = s.page('locations/harbour.html');
  assert.match(harbour, /data-gm-layer="\.\.\/images\/[^"]*harbour-layer-secret\.png" data-gm-kind="overlay"/);
  assert.ok(s.files.some((f) => /inn-gm-secret/.test(f)), 'the GM picture must ship on the GM site');
});

test('a place whose maps do not publish has no Maps zone', () => {
  const s = site({ files: { 'Documents/Inn_Plan.md': map('name: The Inn, ground floor\nmap_of: "[[Inn]]"\nportrait: inn-player.png\npublish: false\n') } });
  assert.ok(!/<h2>Maps<\/h2>/.test(s.page('locations/inn.html')));
});

test('the Overview page lists the world map and the top places, and none of its own GM fields', () => {
  const s = site({ gm: true });
  const ov = s.pages.find((p) => /overview\.html$/.test(p.name));
  assert.ok(ov, 'the Overview has a page on the GM site');
  assert.match(ov.html, /<h2>Maps<\/h2>/);
  assert.match(ov.html, /The Salt Coast/);
  assert.match(ov.html, /<h2>Places Within<\/h2>/);
  assert.match(ov.html, /<h4>Harbour<\/h4>/);
  assert.ok(!/<h4>Inn<\/h4>/.test(ov.html), 'a place under another place hangs from it, not from the Overview');
});

test('a map page is titled by its name:, and title: still wins', () => {
  assert.equal(displayTitleOf({ doc_type: 'map', name: 'The Salt Coast' }, 'World'), 'The Salt Coast');
  assert.equal(displayTitleOf({ doc_type: 'map', name: 'A', title: 'B' }, 'World'), 'B');
  assert.equal(displayTitleOf({ doc_type: 'Map ', name: 'A' }, 'World'), 'A');
  assert.equal(displayTitleOf({ name: 'A' }, 'World'), 'World');
  const s = site();
  assert.match(s.page('documents/inn-plan.html'), /<h1 class="page-title">The Inn, ground floor/);
});

test('a map naming no place warns once per note, and the warning is never page text', () => {
  const s = site();
  const mine = s.warnings.filter((w) => /Loose\.md/.test(w) && /map_of/.test(w));
  assert.equal(mine.length, 1, s.warnings.join('\n'));
  for (const p of s.pages) assert.ok(!/has no `map_of`/.test(p.html), p.name);
});

test('player site: an unpublished Overview\'s world map shows on the home page, with no GM picture', () => {
  const s = site();
  assert.ok(!s.pages.some((p) => /overview\.html$/.test(p.name)), 'the Overview must stay unpublished');
  const home = s.page('index.html');
  assert.match(home, /<h2>Maps<\/h2>/);
  assert.match(home, /data-map-src="images\/[^"]*world\.png"/);
  assert.match(home, /The Salt Coast/);
  assert.ok(!/THE-HIDDEN-ARC/.test(home));
  for (const p of s.pages) assert.ok(!/data-gm-layer|-secret/.test(p.html), p.name);
});

test('a top place has no campaign crumb when the Overview has no page', () => {
  const html = site().page('locations/harbour.html');
  const crumbs = html.slice(html.indexOf('breadcrumb'));
  // Home already is the campaign: no campaign step, and the unpublished `campaign:` is never read
  assert.doesNotMatch(crumbs.slice(0, crumbs.indexOf('</nav>')), /Overview|Salt Road/);
  assert.doesNotMatch(html, /Salt Road/);
});

test('each map fault is said once per build run, though both sites build', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'loc-maps-once-'));
  const vault = path.join(root, 'vault');
  const gmSite = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'loc-maps-once-gm-')), 'site');
  for (const [rel, text] of Object.entries(FILES)) {
    fs.mkdirSync(path.dirname(path.join(vault, rel)), { recursive: true });
    fs.writeFileSync(path.join(vault, rel), text);
  }
  fs.mkdirSync(path.join(vault, '_attachments'), { recursive: true });
  for (const name of PICTURES) fs.writeFileSync(path.join(vault, '_attachments', name), makePng(8, 8));
  writeNewConfig(vault, { version: 1, player_site: { folder_map: { Locations: 'locations', Documents: 'documents' } }, gm_site: { publish: true, folder: gmSite } });
  const configPath = path.join(root, 'vault.config.json');
  fs.writeFileSync(configPath, JSON.stringify({ vaultPath: './vault' }));
  const said = {};
  const warnings = quiet(() => { build({ configPath, said }); build({ configPath, site: 'gm', said }); });
  assert.equal(warnings.filter((w) => /Loose\.md/.test(w) && /map_of/.test(w)).length, 1, warnings.join('\n'));
});

test('a GM-only map is on no player page or file, and shows marked on the GM site', () => {
  const player = site();
  for (const p of player.pages) assert.ok(!/secret-only|Hidden Vault|map-gm-only/.test(p.html), p.name);
  assert.ok(!player.files.some((f) => /secret-only/.test(f)));
  const gm = site({ gm: true });
  const inn = gm.page('locations/inn.html');
  assert.match(inn, /Hidden Vault <span class="map-gm-only">GM only<\/span>/);
  assert.match(inn, /data-map-src="\.\.\/images\/[^"]*secret-only\.png"/);
});

test('gm-publish build says each map fault once for both sites', () => {
  const { spawnSync } = require('node:child_process');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'loc-maps-cli-'));
  const vault = path.join(root, 'vault');
  const gmSite = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'loc-maps-cli-gm-')), 'site');
  for (const [rel, text] of Object.entries(FILES)) {
    fs.mkdirSync(path.dirname(path.join(vault, rel)), { recursive: true });
    fs.writeFileSync(path.join(vault, rel), text);
  }
  fs.mkdirSync(path.join(vault, '_attachments'), { recursive: true });
  for (const name of PICTURES) fs.writeFileSync(path.join(vault, '_attachments', name), makePng(8, 8));
  writeNewConfig(vault, { version: 1, player_site: { folder_map: { Locations: 'locations', Documents: 'documents' } }, gm_site: { publish: true, folder: gmSite } });
  const configPath = path.join(root, 'vault.config.json');
  fs.writeFileSync(configPath, JSON.stringify({ vaultPath: './vault' }));
  const r = spawnSync(process.execPath, [path.join(__dirname, '..', 'bin', 'gm-publish.js'), 'build', '--config', configPath], { encoding: 'utf8' });
  const out = r.stdout + r.stderr;
  if (!fs.existsSync(gmSite)) return assert.fail('both sites did not build: ' + out.slice(0, 600));
  assert.equal((out.match(/Loose\.md: .*map_of/g) || []).length, 1, out);
});

// A player map's picture is what its page shows players: never a picture from its GM Notes, a gm-only block or a
// portrait a hidden field takes (keeper-pictures.js's playersOf rule), on any page or among the copied files.
for (const [what, fm, body] of [
  ['its GM Notes section', '', '## GM Notes\n\n![[pier-secret.png]]\n'],
  ['a gm-only block', '', '<!-- gm-only -->\n![[pier-secret.png]]\n<!-- /gm-only -->\n'],
  ['a portrait a hidden field takes', 'portrait: pier-secret.png\npublish_exclude_fields: [portrait]\n', ''],
  ['an interactive page in a gm-only block', '', '<!-- gm-only -->\n![[pier-secret.html]]\n<!-- /gm-only -->\n'],
]) {
  test(`player site: a player map's picture is never one from ${what}`, () => {
    const s = site({
      files: { 'Documents/Pier.md': map(`name: The Pier\nmap_of: "[[Harbour]]"\n${fm}`, `${body}\n## Map\n\n![[pier.png]]\n`) },
      attach: { 'pier-secret.png': null, 'pier.png': null, 'pier-secret.html': '<!doctype html><title>secret</title>' },
    });
    const harbour = s.page('locations/harbour.html');
    assert.match(harbour, /data-map-src="\.\.\/images\/[^"]*pier\.png"/);
    for (const p of s.pages) assert.ok(!/data-map-src="[^"]*pier-secret/.test(p.html), p.name);
    assert.ok(!s.files.some((f) => /pier-secret/.test(f)), `${what}: its picture was copied: ${s.files.filter((f) => /pier/.test(f))}`);
  });
}
