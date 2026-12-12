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

function site({ gm = false, files = {}, attach = {}, link = {} } = {}) {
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
  for (const [name, target] of Object.entries(link)) {
    const outside = path.join(root, target);
    fs.mkdirSync(path.dirname(outside), { recursive: true });
    fs.writeFileSync(outside, '<!doctype html><title>outside the vault</title>');
    fs.symlinkSync(outside, path.join(vault, '_attachments', name));
  }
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
  return { root, pages, warnings, files: files_, page: (name) => (pages.find((p) => p.name === name) || {}).html };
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
  // the zones add no field of the Overview's own: its `current_arc` is in no zone
  const zones = ov.html.slice(ov.html.indexOf('<div class="place-maps">'));
  assert.ok(zones.length < ov.html.length, 'the Maps zone is on the page');
  assert.doesNotMatch(zones, /THE-HIDDEN-ARC/);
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

// A GM half or a GM-only map is the Keeper's whatever its `publish:` says: the player site gives it no page, search
// entry, preview or link (a link to it prints as plain words, as to any unpublished note). The GM site keeps its page.
test('player site: a GM half or GM-only map without publish: false gets no player page', () => {
  const unflagged = {
    'Documents/Inn_Plan_GM.md': map('player_version: "[[Inn_Plan]]"\nportrait: inn-gm-secret.png\n', 'Smugglers below.'),
    'Documents/Harbour_Overlay_GM.md': map('player_version: "[[Harbour_Overlay]]"\nkeeper_overlay: true\nportrait: harbour-layer-secret.png\n'),
    'Documents/Secret_Map.md': map('name: Hidden Vault\nkeeper_overlay: true\nmap_of: "[[Inn]]"\nportrait: secret-only.png\n'),
    'Documents/Cellar (GM).md': map('name: Cellar Secrets\nportrait: cellar-gm.png\n'),
    'Locations/Cellar.md': '---\ntype: location\nparent_location: "[[Inn]]"\n---\n\nSee [[Inn_Plan_GM]] and [[Secret_Map]].\n',
  };
  const s = site({ files: unflagged, attach: { 'cellar-gm.png': null } });
  const names = s.pages.map((p) => p.name);
  for (const gone of ['documents/inn-plan-gm.html', 'documents/harbour-overlay-gm.html', 'documents/secret-map.html', 'documents/cellar-gm.html']) {
    assert.ok(!names.includes(gone), `${gone} got a player page: ${names}`);
  }
  for (const p of s.pages) assert.ok(!/Smugglers below|Hidden Vault|Cellar Secrets|inn-gm-secret|harbour-layer-secret|secret-only|cellar-gm/.test(p.html), p.name);
  assert.ok(!s.files.some((f) => /inn-gm-secret|harbour-layer-secret|secret-only|cellar-gm/.test(f)), 'a Keeper picture was copied');
  const docs = path.dirname(path.join(s.root, 'docs', 'x'));
  for (const f of ['search-index.json', 'previews.json']) {
    const text = fs.existsSync(path.join(docs, f)) ? fs.readFileSync(path.join(docs, f), 'utf8') : '';
    assert.ok(!/inn-plan-gm|harbour-overlay-gm|secret-map|cellar-gm|Hidden Vault|Smugglers/i.test(text), `${f} names a Keeper map`);
  }
  const cellar = s.page('locations/cellar.html');
  assert.match(cellar, /Inn_Plan_GM|Inn Plan GM/);
  assert.ok(!/href="[^"]*(inn-plan-gm|secret-map)/.test(cellar), 'a link to a Keeper map must print as plain words');
  const gm = site({ gm: true, files: unflagged, attach: { 'cellar-gm.png': null } });
  assert.ok(gm.page('documents/inn-plan-gm.html'), 'the GM site keeps the GM half\'s page');
});

// The map pages a site copies are the ones its Maps zones show (place-zones.js shownFiles), and only from inside the
// attachments folder.
const PIER = (fm) => ({ 'Documents/Pier.md': map(`name: The Pier\nmap_of: "[[Harbour]]"\n${fm}`) });
test('GM site: a mixed pair (picture and page) copies no GM page it does not show', () => {
  const s = site({ gm: true, files: { ...PIER('portrait: pier.png\n'), 'Documents/Pier_GM.md': map('player_version: "[[Pier]]"\nportrait: pier-gm.html\n') },
    attach: { 'pier.png': null, 'pier-gm.html': '<!doctype html><title>gm</title>' } });
  assert.match(s.page('locations/harbour.html'), /data-map-src="\.\.\/images\/[^"]*pier\.png"/);
  assert.ok(!/pier-gm\.html/.test(s.page('locations/harbour.html')));
  assert.ok(!s.files.some((f) => /images.*pier-gm\.html/.test(f)), 'a page no zone shows was copied: ' + s.files.filter((f) => /pier/.test(f)));
});

test('--only sheets copies no map page', () => {
  const s = site();
  const vault = path.join(s.root, 'vault');
  fs.writeFileSync(path.join(vault, 'Documents', 'Pier.md'), PIER('portrait: pier.html\n')['Documents/Pier.md']);
  fs.writeFileSync(path.join(vault, '_attachments', 'pier.html'), '<!doctype html><title>pier</title>');
  quiet(() => build({ configPath: path.join(s.root, 'vault.config.json'), only: 'sheets' }));
  const files = fs.readdirSync(path.join(s.root, 'docs'), { recursive: true }).map(String);
  assert.ok(!files.some((f) => /pier\.html$/.test(f)), String(files));
});

test('a map page that links outside the vault is never copied', { skip: process.platform === 'win32' }, () => {
  const s = site({ files: PIER('portrait: pier.html\n'), link: { 'pier.html': 'elsewhere.html' } });
  assert.ok(!s.files.some((f) => /pier\.html$/.test(f) && /images/.test(f)), String(s.files));
  for (const p of s.pages) assert.ok(!/data-map-src="[^"]*pier\.html/.test(p.html), p.name);
});

test('a map page that links elsewhere inside the vault is copied (a builder rewrites it in place)', { skip: process.platform === 'win32' }, () => {
  const s = site({ files: PIER('portrait: pier.html\n'), link: { 'pier.html': 'vault/_meta/tooling/star-map/pier.html', 'unused.html': 'vault/_meta/tooling/star-map/unused.html' } });
  assert.match(s.page('locations/harbour.html'), /data-map-src="\.\.\/images\/[^"]*pier\.html"/);
  assert.ok(s.files.some((f) => /images.*pier\.html$/.test(f)), String(s.files));
  assert.ok(!s.files.some((f) => /unused\.html$/.test(f)), 'only the page a published map note names is copied');
});

test('a player map page is copied when its zone shows it', () => {
  const s = site({ files: PIER('portrait: pier.html\n'), attach: { 'pier.html': '<!doctype html><title>pier</title>' } });
  assert.match(s.page('locations/harbour.html'), /data-map-src="\.\.\/images\/[^"]*pier\.html" data-map-interactive="true"/);
  assert.ok(s.files.some((f) => /images.*pier\.html$/.test(f)), String(s.files));
});

// A map page named by a vault path (its portrait written with a folder) is that file, wherever in the vault, _meta too.
test('player site: a page named by a vault path is copied for the player half and never the GM half', () => {
  const files = {
    '_meta/tooling/x/pier-player.html': '<!doctype html><title>players pier</title>',
    '_meta/tooling/x/pier-keeper.html': '<!doctype html><title>keeper secret</title>',
    'Documents/Pier.md': map('name: The Pier\nmap_of: "[[Harbour]]"\nportrait: _meta/tooling/x/pier-player.html\n'),
    'Documents/Pier_GM.md': map('player_version: "[[Pier]]"\nkeeper_overlay: false\nportrait: _meta/tooling/x/pier-keeper.html\n'),
  };
  const s = site({ files });
  assert.match(s.page('locations/harbour.html'), /data-map-src="\.\.\/images\/[^"]*pier-player\.html"/);
  assert.ok(s.files.some((f) => /images.*pier-player\.html$/.test(f)), 'the player page was not copied');
  assert.ok(!s.files.some((f) => /pier-keeper/.test(f)), 'the GM page was copied');
  for (const p of s.pages) assert.ok(!/pier-keeper|keeper secret/.test(p.html), p.name);
  const gm = site({ gm: true, files });
  assert.ok(gm.files.some((f) => /pier-keeper\.html$/.test(f)), 'the GM site keeps the GM layer');
});

test('player site: a page path that climbs out of the vault is refused', () => {
  const s = site({ files: { 'Documents/Pier.md': map('name: The Pier\nmap_of: "[[Harbour]]"\nportrait: ../outside.html\n') } });
  assert.ok(!s.files.some((f) => /outside\.html/.test(f)));
});

test('player site: two pages with one file name in different folders show on no map (a GM page is never the player\'s)', () => {
  for (const [first, second] of [['gm', 'players'], ['players', 'gm']]) {
    const files = {
      '_meta/gm/map.html': '<!doctype html><title>keeper secret</title>',
      '_meta/players/map.html': '<!doctype html><title>players pier</title>',
      [`Documents/Pier_${first}.md`]: first === 'gm'
        ? map('player_version: "[[Pier_players]]"\nkeeper_overlay: false\nportrait: _meta/gm/map.html\n')
        : map('name: The Pier\nmap_of: "[[Harbour]]"\nportrait: _meta/players/map.html\n'),
      [`Documents/Pier_${second}.md`]: second === 'gm'
        ? map('player_version: "[[Pier_players]]"\nkeeper_overlay: false\nportrait: _meta/gm/map.html\n')
        : map('name: The Pier\nmap_of: "[[Harbour]]"\nportrait: _meta/players/map.html\n'),
    };
    const s = site({ files });
    assert.ok(!s.files.some((f) => /images.*map\.html$/.test(f)), `${first} first: a map.html was copied`);
    for (const p of s.pages) assert.ok(!/keeper secret/.test(p.html), p.name);
    assert.ok(s.warnings.some((w) => /two different files/.test(w) && /gm\/map\.html/.test(w) && /players\/map\.html/.test(w)), 'the collision was not warned');
  }
});

test('player site: a path-named page clashing with a same-named file in the pictures folder shows on no map', () => {
  const player = 'name: The Pier\nmap_of: "[[Harbour]]"\n';
  const gm = 'player_version: "[[Pier]]"\nkeeper_overlay: false\n';
  // [which half is named by a path, which by the bare name in the pictures folder]
  for (const pathHalf of ['gm', 'players']) {
    const files = {
      '_meta/x/map.html': '<!doctype html><title>keeper secret</title>',
      'Documents/Pier.md': map(`${player}portrait: ${pathHalf === 'players' ? '_meta/x/map.html' : 'map.html'}\n`),
      'Documents/Pier_GM.md': map(`${gm}portrait: ${pathHalf === 'gm' ? '_meta/x/map.html' : 'map.html'}\n`),
    };
    const s = site({ files, attach: { 'map.html': '<!doctype html><title>other page</title>' } });
    assert.ok(!s.files.some((f) => /images.*map\.html$/.test(f)), `${pathHalf} by path: a map.html was copied`);
    for (const p of s.pages) assert.ok(!/keeper secret|other page/.test(p.html), p.name);
    assert.ok(s.warnings.some((w) => /two different files/.test(w) && /_meta\/x\/map\.html/.test(w)), `${pathHalf} by path: the clash was not warned`);
  }
});

test('player site: two same-named pages in the pictures folder stay refused when one half names its file by path', () => {
  const files = {
    '_attachments/gm/map.html': '<!doctype html><title>keeper secret</title>',
    '_attachments/players/map.html': '<!doctype html><title>players pier</title>',
    'Documents/Pier.md': map('name: The Pier\nmap_of: "[[Harbour]]"\nportrait: map.html\n'),
    'Documents/Pier_GM.md': map('player_version: "[[Pier]]"\nkeeper_overlay: false\nportrait: _attachments/gm/map.html\n'),
  };
  const s = site({ files });
  assert.ok(!s.files.some((f) => /images.*map\.html$/.test(f)), 'a map.html was copied');
  for (const p of s.pages) assert.ok(!/keeper secret/.test(p.html), p.name);
});

test('player site: a map page named in angle brackets with a space in its path is found', () => {
  const files = {
    '_meta/x/My Map.html': '<!doctype html><title>players pier</title>',
    'Documents/Pier.md': map('name: The Pier\nmap_of: "[[Harbour]]"\n', '![map](<_meta/x/My Map.html>)'),
  };
  const s = site({ files });
  assert.ok(s.files.some((f) => /images.*My Map\.html$/.test(f)), 'the page was not copied');
});

test('player site: a path that opens no file is warned even with no same-named page', () => {
  const s = site({ files: { 'Documents/Pier.md': map('name: The Pier\nmap_of: "[[Harbour]]"\nportrait: _meta/maps/missing.html\n') } });
  assert.ok(s.warnings.some((w) => /_meta\/maps\/missing\.html/.test(w) && /opens no file/.test(w)), s.warnings.join('\n'));
});


test('shownFiles, a pair whose player half has no picture: the GM site shows the full GM twin; an overlay needs a base', () => {
  const { shownFiles } = require('../lib/templates/place-zones');
  const twin = { player: {}, gm: {}, overlay: false, interactive: false, picture: { player: null, gm: 'gm.png' } };
  assert.deepStrictEqual(shownFiles(twin), { main: 'gm.png', layer: null });
  assert.deepStrictEqual(shownFiles({ ...twin, overlay: true }), { main: null, layer: 'gm.png' });
  // the player site's entries carry no GM half
  assert.deepStrictEqual(shownFiles({ ...twin, gm: null, picture: { player: null, gm: null } }), { main: null, layer: null });
});
