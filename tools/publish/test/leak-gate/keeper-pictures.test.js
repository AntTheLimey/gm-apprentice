'use strict';
// The leak gate and Keeper pictures (#996): a published page that shows a Keeper map's plate is a finding that stops
// deploy, named by the page, the picture and the Keeper note. The player plate, a Keeper plate in a gm-only block and an
// unpublished note's embed are not.
const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { leakSite } = require('../helpers/leak-site');
const { listFileText } = require('../helpers/publish-list');
const { runLeakGate, formatFindings } = require('../../lib/leak-gate');

const SVG = (mark) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><path d="M0 0 L10 ${mark} Z"/></svg>\n`;
const KEEPER_MAP = '---\ntype: document\ntitle: "Plan of the Compound (Keeper)"\ndoc_type: map\nportrait: "_attachments/locations/compound-plan.svg"\nplayer_version: "[[Map_Compound]]"\npublish: false\n---\n\nThe Keeper copy.\n\n![[compound-plan.svg]]\n';
const PLAYER_MAP = '---\ntype: document\ntitle: "Plan of the Compound"\ndoc_type: map\nportrait: "_attachments/locations/compound-plan-player.svg"\nplayer_version: ""\n---\n\n![[compound-plan-player.svg]]\n';
const PLACE = (embed, gm = '') => `---\ntype: location\n---\n\nA walled compound by the river.\n\n${embed}\n${gm}`;
const GM_ONLY = '\n## Keeper plan\n\n<!-- gm-only -->\n![[compound-plan.svg]]\n<!-- /gm-only -->\n';
const GM_NOTES = '\n## GM Notes\n\n### Keeper plan\n\n![[compound-plan.svg]]\n';
const SCENE = '---\ntype: scene\n---\n\n## Show the players\n\n![[compound-plan-player.svg]]\n\n## GM Notes\n\n![[compound-plan.svg]]\n';
const vault = (place, extra = {}) => ({
  '_attachments/locations/compound-plan.svg': SVG(1),
  '_attachments/locations/compound-plan-player.svg': SVG(2),
  'Documents/Maps/Map_Compound_Keeper.md': KEEPER_MAP,
  'Documents/Maps/Map_Compound.md': PLAYER_MAP,
  'Locations/Compound.md': place,
  'Scenes/Scene_Gate.md': SCENE,
  '_meta/publish-list.yaml': listFileText({
    publishing: ['Documents/Maps/Map_Compound.md', 'Locations/Compound.md'],
    excluded: ['Documents/Maps/Map_Compound_Keeper.md — the Keeper copy'],
  }),
  ...extra,
});
const gate = (s) => runLeakGate({ configPath: s.configPath, outputDir: s.outputDir });
const pick = (f) => ({ code: f.code, page: f.page, text: f.text, note: f.note });
const within = (fn, files, settings) => { const s = leakSite(files, settings); try { return fn(s); } finally { s.cleanup(); } };
const KEEPER_FINDING = { code: 'KEEPER_PICTURE', page: 'locations/compound.html', text: 'images/locations/compound-plan.svg', note: 'Documents/Maps/Map_Compound_Keeper.md' };

describe('leak gate: Keeper pictures (#996)', () => {
  it('a published page that embeds the Keeper plate is a finding naming the page, the picture and the Keeper note', () => within((s) => {
    assert.match(fs.readFileSync(path.join(s.outputDir, 'locations', 'compound.html'), 'utf8'), /images\/locations\/compound-plan\.svg/);
    const result = gate(s);
    assert.deepEqual(result.findings.map(pick), [KEEPER_FINDING]);
    const lines = formatFindings(result).join('\n');
    assert.match(lines, /locations\/compound\.html: "images\/locations\/compound-plan\.svg"/);
    assert.match(lines, /from Documents\/Maps\/Map_Compound_Keeper\.md \(a Keeper picture, the Keeper map's plate \(its portrait\): the Keeper half of a map pair \(its player map is Documents\/Maps\/Map_Compound\.md\); point the embed at the player map's picture \(Documents\/Maps\/Map_Compound\.md\)/);
  }, vault(PLACE('![[compound-plan.svg]]'))));

  it('the player plate on the same page is no finding', () => within((s) => {
    assert.match(fs.readFileSync(path.join(s.outputDir, 'locations', 'compound.html'), 'utf8'), /compound-plan-player\.svg/);
    assert.deepEqual(gate(s).findings, []);
  }, vault(PLACE('![[compound-plan-player.svg]]'))));

  for (const [what, gm] of [['a gm-only block', GM_ONLY], ['its GM Notes section', GM_NOTES]]) {
    it(`the Keeper plate in ${what} of a published page is no finding (the build strips it)`, () => within((s) => {
      assert.doesNotMatch(fs.readFileSync(path.join(s.outputDir, 'locations', 'compound.html'), 'utf8'), /compound-plan\.svg/);
      assert.deepEqual(gate(s).findings, []);
    }, vault(PLACE('![[compound-plan-player.svg]]', gm))));
  }

  it("an unpublished note's embed of the Keeper plate is no finding", () => within((s) => {
    assert.ok(!fs.existsSync(path.join(s.outputDir, 'scenes')));
    assert.deepEqual(gate(s).findings, []);
  }, vault(PLACE('![[compound-plan-player.svg]]'))));

  // An interactive map (maps, 1.14.0): the GM half's `.html` is a Keeper file like its plate.
  const PAGE = (who) => `<!doctype html><title>${who}</title><p>${who}</p>\n`;
  const interactive = (extra = {}) => vault(PLACE(''), {
    '_attachments/locations/compound-gm.html': PAGE('gm'),
    '_attachments/locations/compound-player.html': PAGE('player'),
    'Documents/Maps/Map_Compound_Keeper.md': KEEPER_MAP.replace('compound-plan.svg', 'compound-gm.html').replace('![[compound-gm.html]]', ''),
    'Documents/Maps/Map_Compound.md': PLAYER_MAP.replace('compound-plan-player.svg', 'compound-player.html').replace('![[compound-plan-player.svg]]', '').replace('portrait: "_attachments/locations/compound-player.html"', 'portrait: "_attachments/locations/compound-player.html"\nmap_of: "[[Compound]]"'),
    ...extra,
  });

  it('regression guard: a GM half\'s interactive page is never copied to the player site, and the player half\'s is', () => within((s) => {
    const dir = path.join(s.outputDir, 'images', 'locations');
    assert.ok(fs.existsSync(path.join(dir, 'compound-player.html')), 'the player half\'s page ships');
    assert.ok(!fs.existsSync(path.join(dir, 'compound-gm.html')), 'the GM half\'s page does not');
    assert.deepEqual(gate(s).findings, []);
  }, interactive()));

  it('a copy of a GM half\'s interactive page on the site is a finding of the file itself', () => within((s) => {
    const dest = path.join(s.outputDir, 'images', 'locations', 'compound-gm.html');
    fs.writeFileSync(dest, PAGE('gm'));
    assert.deepEqual(gate(s).findings.map(pick), [{ ...KEEPER_FINDING, page: 'images/locations/compound-gm.html', text: 'images/locations/compound-gm.html' }]);
  }, interactive()));

  it('a GM page in a hidden folder sharing its name with another page: the gate still finds the GM page\'s bytes', () => within((s) => {
    const dest = path.join(s.outputDir, 'images', 'stray.html');
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.writeFileSync(dest, PAGE('gm'));
    const found = gate(s).findings.map(pick);
    assert.ok(found.some((f) => f.code === 'KEEPER_PICTURE' && f.page === 'images/stray.html'), JSON.stringify(found));
  }, interactive({
    '_attachments/gm/compound-gm.html': PAGE('gm'),
    '_attachments/locations/compound-gm.html': PAGE('an old player copy'),
  }), { player: { hide: { folders: ['_attachments/gm'] } } }));

  it('a copy of the Keeper plate that no page links is a finding of the file itself', () => within((s) => {
    const dest = path.join(s.outputDir, 'images', 'locations', 'compound-plan.svg');
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.writeFileSync(dest, SVG(1));
    const found = gate(s).findings;
    assert.deepEqual(found.map(pick), [{ ...KEEPER_FINDING, page: 'images/locations/compound-plan.svg' }]);
    assert.match(found[0].reason, /nothing on the site links this copy: find what puts the file there/);
  }, vault(PLACE('![[compound-plan-player.svg]]'))));

  it('a srcset or a CSS url() of the Keeper plate is a finding too', () => within((s) => {
    const page = path.join(s.outputDir, 'locations', 'compound.html');
    const html = fs.readFileSync(page, 'utf8');
    const at = html.lastIndexOf('</main>');
    fs.writeFileSync(page, `${html.slice(0, at)}<img srcset="../images/locations/compound-plan.svg 2x"><div style="background: url('/images/locations/compound-plan.svg')"></div>${html.slice(at)}`);
    assert.deepEqual(gate(s).findings.map(pick), [KEEPER_FINDING]);
  }, vault(PLACE('![[compound-plan-player.svg]]'))));

  it('a re-encoded copy of a Keeper picture (plan.png shipped as plan.webp) is looked for at its new address', () => within((s) => {
    const page = path.join(s.outputDir, 'locations', 'compound.html');
    const html = fs.readFileSync(page, 'utf8');
    const at = html.lastIndexOf('</main>');
    fs.writeFileSync(page, `${html.slice(0, at)}<img src="../images/locations/compound-plan.webp">${html.slice(at)}`);
    assert.deepEqual(gate(s).findings.map(pick), [{ ...KEEPER_FINDING, text: 'images/locations/compound-plan.webp' }]);
  }, Object.fromEntries(Object.entries({
    ...vault(PLACE('![[compound-plan-player.svg]]')),
    '_attachments/locations/compound-plan.png': Buffer.from('not really a png'),
    'Documents/Maps/Map_Compound_Keeper.md': KEEPER_MAP.replace(/compound-plan\.svg/g, 'compound-plan.png'),
  }).filter(([rel]) => rel !== '_attachments/locations/compound-plan.svg')), { player: { images: { optimize: true, format: 'webp' } } }));

  it("a Keeper copy in the player map's GM Notes does not let the location show the Keeper plate", () => within((s) => {
    assert.deepEqual(gate(s).findings.map(pick), [KEEPER_FINDING]);
  }, vault(PLACE('![[compound-plan.svg]]'), {
    'Documents/Maps/Map_Compound.md': `${PLAYER_MAP}\n## GM Notes\n\nKeeper copy: ![[compound-plan.svg]]\n`,
  })));

  it('a Keeper map in a folder the site never scans is still known', () => within((s) => {
    assert.deepEqual(gate(s).findings.map(pick), [{ ...KEEPER_FINDING, text: 'images/locations/vault-plan.svg', note: '_archive/Maps/Map_Vault.md' }]);
  }, vault(PLACE('![[compound-plan-player.svg]]\n\n![[vault-plan.svg]]'), {
    '_attachments/locations/vault-plan.svg': SVG(3),
    '_archive/Maps/Map_Vault.md': '---\ntype: document\ndoc_type: map\n---\n\n![[vault-plan.svg]]\n',
  })));

  it("a published page's portrait that is a Keeper plate is a finding that says to replace the portrait", () => within((s) => {
    const found = gate(s).findings;
    assert.deepEqual(found.map(pick), [{ ...KEEPER_FINDING, page: 'locations/compound.html' }, { ...KEEPER_FINDING, page: 'locations/index.html' }]);
    assert.match(found[0].reason, /it is the portrait: of Locations\/Compound\.md: replace or clear that portrait/);
    assert.match(found[1].reason, /it is the portrait: of Locations\/Compound\.md, shown on its card here: replace or clear that portrait/);
  }, vault(`---\ntype: location\nportrait: compound-plan.svg\n---\n\nA walled compound by the river.\n`)));

  // maps 1.14.0: a GM half gets no player page, whatever the publish list says (publish-decision.js KEEPER_MAP)
  it('the Keeper twin on the publish list gets no page, so its plate is on no page', () => within((s) => {
    assert.ok(!fs.existsSync(path.join(s.outputDir, 'documents', 'maps', 'map-compound-keeper.html')));
    assert.deepEqual(gate(s).findings.filter((f) => f.code === 'KEEPER_PICTURE'), []);
  }, vault(PLACE('![[compound-plan-player.svg]]'), {
    'Documents/Maps/Map_Compound_Keeper.md': KEEPER_MAP.replace('publish: false\n', ''),
    '_meta/publish-list.yaml': listFileText({ publishing: ['Documents/Maps/Map_Compound.md', 'Documents/Maps/Map_Compound_Keeper.md', 'Locations/Compound.md'] }),
  })));

  it('a Keeper plate as the campaign image is a finding at the address the build copies it to', () => within((s) => {
    const found = gate(s).findings.filter((f) => f.code === 'KEEPER_PICTURE');
    assert.ok(found.length > 0);
    for (const f of found) assert.equal(f.text, 'images/compound-plan.svg');
    assert.ok(found.some((f) => /player_site\.theme\.campaign_image: choose another picture/.test(f.reason)), JSON.stringify(found));
  }, vault(PLACE('![[compound-plan-player.svg]]')), { player: { theme: { campaign_image: '_attachments/locations/compound-plan.svg' } } }));

  it('an unpaired held map embedded on a page: move the embed, publish the map, or accept', () => within((s) => {
    const found = gate(s).findings;
    assert.deepEqual(found.map(pick), [{ ...KEEPER_FINDING, text: 'images/locations/ship.svg', note: 'Documents/Maps/Map_Ship.md' }]);
    assert.match(found[0].reason, /a picture the Keeper map shows: a map the player site does not publish; move the embed into GM Notes or a gm-only block, publish the map if the players have it, or accept it/);
  }, vault(PLACE('![[compound-plan-player.svg]]\n\n![[ship.svg]]'), {
    '_attachments/locations/ship.svg': SVG(4),
    'Documents/Maps/Map_Ship.md': '---\ntype: document\ndoc_type: map\npublish: false\n---\n\n![[ship.svg]]\n',
  })));

  it('a map named "X (GM)" says so', () => within((s) => {
    const found = gate(s).findings;
    assert.deepEqual(found.map((f) => [f.page, f.text, f.note]), [['locations/compound.html', 'images/locations/harbour-marked.png', 'Documents/Maps/Harbour (GM).md']]);
    assert.match(found[0].reason, /point the embed at the player map's picture \(Documents\/Maps\/Harbour\.md\)/);
  }, vault(PLACE('![[compound-plan-player.svg]]\n\n![[harbour-marked.png]]'), {
    '_attachments/locations/harbour.png': Buffer.from('harbour'),
    '_attachments/locations/harbour-marked.png': Buffer.from('harbour, marked'),
    'Documents/Maps/Harbour.md': '---\ntype: document\ndoc_type: map\n---\n\n![[harbour.png]]\n',
    'Documents/Maps/Harbour (GM).md': '---\ntype: document\ndoc_type: map\nplayer_version: "[[Harbour]]"\nkeeper_overlay: false\n---\n\n![[harbour-marked.png]]\n',
  })));

  it('a legacy GM map (named "(GM)", no player_version, no keeper_overlay) refuses the build', () => within((s) => {
    assert.throws(() => gate(s), /Documents\/Maps\/Harbour \(GM\)\.md looks like a GM map from before 1\.14\.0; run the update \(`gma migrate`\) before building/);
  }, vault(PLACE('![[compound-plan-player.svg]]'), {
    'Documents/Maps/Harbour.md': '---\ntype: document\ndoc_type: map\n---\n\nThe harbour.\n',
    'Documents/Maps/Harbour (GM).md': '---\ntype: document\ndoc_type: map\n---\n\nThe harbour, marked.\n',
  })));

  it('an archived legacy GM map refuses the build with a by-hand fix, since the update skips that folder', () => within((s) => {
    assert.throws(() => gate(s), /_archive\/Maps\/Harbour \(GM\)\.md looks like a GM map from before 1\.14\.0, and the update leaves this folder alone: set `keeper_overlay: false` in it by hand/);
  }, vault(PLACE('![[compound-plan-player.svg]]'), {
    '_archive/Maps/Harbour (GM).md': '---\ntype: document\ndoc_type: map\n---\n\nThe harbour, marked.\n',
  })));

  // PR A review 9: the update reads a `name: "X (GM)"` too, so the refusal and the hold do.
  it('a legacy GM map named "(GM)" by its name: field alone refuses the build', () => within((s) => {
    assert.throws(() => gate(s), /Documents\/Maps\/Harbour Marked\.md looks like a GM map from before 1\.14\.0/);
  }, vault(PLACE('![[compound-plan-player.svg]]'), {
    'Documents/Maps/Harbour Marked.md': '---\ntype: document\ndoc_type: map\nname: "Harbour (GM)"\n---\n\nThe harbour, marked.\n',
  })));

  it('a published map named "(GM)" by its name: field holds its pictures', () => within((s) => {
    const found = gate(s).findings;
    // the map itself gets no page (KEEPER_MAP); the page embedding its picture is the finding
    assert.deepEqual(found.map((f) => [f.page, f.text, f.note]), [
      ['locations/compound.html', 'images/locations/harbour-marked.png', 'Documents/Maps/Harbour Marked.md'],
    ]);
    // no player map is linked, so the fix names none
    assert.match(found[0].reason, /the map is named "\(GM\)" and has no player map: move the embed into GM Notes or a gm-only block/);
    assert.doesNotMatch(found[0].reason, /player map's picture/);
  }, vault(PLACE('![[compound-plan-player.svg]]\n\n![[harbour-marked.png]]'), {
    '_attachments/locations/harbour-marked.png': Buffer.from('harbour, marked'),
    'Documents/Maps/Harbour Marked.md': '---\ntype: document\ndoc_type: map\nname: "Harbour (GM)"\nkeeper_overlay: false\n---\n\n![[harbour-marked.png]]\n',
    '_meta/publish-list.yaml': listFileText({ publishing: ['Documents/Maps/Map_Compound.md', 'Locations/Compound.md', 'Documents/Maps/Harbour Marked.md'], excluded: ['Documents/Maps/Map_Compound_Keeper.md — the Keeper copy'] }),
  })));

  // PR A review 10: a hand-quoted keeper_overlay reads as a string; a hold reads it as on.
  it('a published map with keeper_overlay: "true" (quoted) holds its pictures', () => within((s) => {
    const found = gate(s).findings;
    assert.deepEqual(found.map((f) => [f.page, f.text]), [['locations/compound.html', 'images/locations/traps.png']]);
  }, vault(PLACE('![[compound-plan-player.svg]]\n\n![[traps.png]]'), {
    '_attachments/locations/traps.png': Buffer.from('traps'),
    'Documents/Maps/Traps.md': '---\ntype: document\ndoc_type: map\nkeeper_overlay: "True"\n---\n\n![[traps.png]]\n',
    '_meta/publish-list.yaml': listFileText({ publishing: ['Documents/Maps/Map_Compound.md', 'Locations/Compound.md', 'Documents/Maps/Traps.md'], excluded: ['Documents/Maps/Map_Compound_Keeper.md — the Keeper copy'] }),
  })));

  for (const [what, fm] of [['paired', 'player_version: "[[Harbour]]"\nkeeper_overlay: false\n'], ['GM-only', 'keeper_overlay: false\n']]) {
    it(`a migrated GM map (${what}) builds`, () => within((s) => {
      assert.deepEqual(gate(s).findings, []);
    }, vault(PLACE('![[compound-plan-player.svg]]'), {
      'Documents/Maps/Harbour.md': '---\ntype: document\ndoc_type: map\n---\n\nThe harbour.\n',
      'Documents/Maps/Harbour (GM).md': `---\ntype: document\ndoc_type: map\n${fm}---\n\nThe harbour, marked.\n`,
    })));
  }

  it('an overlay embedded on a published Location page is refused, naming the picture', () => within((s) => {
    const found = gate(s).findings;
    assert.deepEqual(found.map((f) => [f.code, f.page, f.text, f.note]), [['KEEPER_PICTURE', 'locations/compound.html', 'images/locations/compound-traps.png', 'Documents/Maps/Compound Traps.md']]);
  }, vault(PLACE('![[compound-plan-player.svg]]\n\n![[compound-traps.png]]'), {
    '_attachments/locations/compound-traps.png': Buffer.from('traps'),
    'Documents/Maps/Compound Traps.md': '---\ntype: document\ndoc_type: map\nkeeper_overlay: true\nplayer_version: "[[Map_Compound]]"\nportrait: "_attachments/locations/compound-traps.png"\n---\n\nTraps.\n',
  })));

  it('an overlay with no player map warns and stays the Keeper\'s', () => within((s) => {
    const result = gate(s);
    assert.deepEqual(result.findings.map((f) => [f.page, f.note]), [['locations/compound.html', 'Documents/Maps/Lone Traps.md']]);
    assert.ok(result.warnings.some((w) => /Documents\/Maps\/Lone Traps\.md is a Keeper overlay \(keeper_overlay: true\) with no player map/.test(w)), result.warnings.join('\n'));
  }, vault(PLACE('![[compound-plan-player.svg]]\n\n![[lone-traps.png]]'), {
    '_attachments/locations/lone-traps.png': Buffer.from('traps'),
    'Documents/Maps/Lone Traps.md': '---\ntype: document\ndoc_type: map\nkeeper_overlay: true\nportrait: "_attachments/locations/lone-traps.png"\n---\n\nTraps.\n',
  })));

  it("a stub player map's sections it does not publish do not let the location show the Keeper plate", () => within((s) => {
    assert.deepEqual(gate(s).findings.map(pick), [KEEPER_FINDING]);
  }, vault(PLACE('![[compound-plan.svg]]'), {
    'Documents/Maps/Map_Compound.md': '---\ntype: document\ndoc_type: map\npublish: stub\npublish_include_sections: [Overview]\n---\n\n## Overview\n\n![[compound-plan-player.svg]]\n\n## Reference\n\n![[compound-plan.svg]]\n',
  })));

  it("a player map whose portrait: names its Keeper half's plate is a finding on its page that says so", () => within((s) => {
    const found = gate(s).findings.filter((f) => f.page === 'documents/maps/map-compound.html');
    assert.deepEqual(found.map(pick), [{ ...KEEPER_FINDING, page: 'documents/maps/map-compound.html' }]);
    assert.match(found[0].reason, /both halves of the map pair .* show the same plate; both halves of the pair show the same plate: give the player map its own picture/);
  }, vault(PLACE('Just words.'), {
    'Documents/Maps/Map_Compound.md': PLAYER_MAP.replace('compound-plan-player.svg"', 'compound-plan.svg"'),
  })));

  it("a page's banner: that is a Keeper SVG (pasted into the page, no file) is a finding on the page", () => within((s) => {
    const found = gate(s).findings;
    assert.deepEqual(found.map(pick), [{ ...KEEPER_FINDING, text: 'compound-plan.svg' }]);
    assert.match(found[0].reason, /it is the page's banner: choose another picture or remove the banner/);
  }, vault(PLACE('Just words.').replace('type: location\n', 'type: location\nbanner: "[[compound-plan.svg]]"\n'))));

  it('the default page banner set to a Keeper picture is a finding naming the setting, re-encoded or not', () => within((s) => {
    const found = gate(s).findings.filter((f) => f.page === 'player_site.theme.page_banner');
    assert.deepEqual(found.map(pick), [{ code: 'KEEPER_PICTURE', page: 'player_site.theme.page_banner', text: 'keeper.png', note: 'Documents/Maps/Map_Compound_Keeper.md' }]);
    assert.match(found[0].reason, /it is the site's banner setting player_site\.theme\.page_banner: choose another picture/);
  }, vault(PLACE('Just words.'), {
    '_attachments/locations/keeper.png': Buffer.from('a keeper plate as png bytes'),
    'Documents/Maps/Map_Compound_Keeper.md': KEEPER_MAP.replace(/compound-plan\.svg/g, 'keeper.png'),
  }), { player: { images: { optimize: true, format: 'webp' }, theme: { page_banner: '_attachments/locations/keeper.png' } } }));

  const KEEPER_PNG = {
    '_attachments/locations/keeper.png': Buffer.from('a keeper plate as png bytes'),
    'Documents/Maps/Map_Compound_Keeper.md': KEEPER_MAP.replace(/compound-plan\.svg/g, 'keeper.png'),
  };
  it('the default page banner set to a Keeper picture, optimisation off, is found once', () => within((s) => {
    const found = gate(s).findings.filter((f) => f.code === 'KEEPER_PICTURE');
    assert.deepEqual(found.map((f) => f.page), ['player_site.theme.page_banner'], JSON.stringify(found.map(pick)));
  }, vault(PLACE('Just words.'), KEEPER_PNG), { player: { theme: { page_banner: '_attachments/locations/keeper.png' } } }));

  it('the props cover set to a Keeper picture is a finding naming the setting', () => within((s) => {
    const found = gate(s).findings.filter((f) => f.code === 'KEEPER_PICTURE');
    assert.deepEqual(found.map((f) => f.page), ['player_site.props.cover'], JSON.stringify(found.map(pick)));
    assert.equal(found[0].note, 'Documents/Maps/Map_Compound_Keeper.md');
    assert.match(found[0].reason, /it is the site's props cover setting player_site\.props\.cover: choose another picture/);
  }, vault(PLACE('Just words.'), KEEPER_PNG), { player: { props: { cover: '_attachments/locations/keeper.png' } } }));

  it('a player-safe props cover is no finding', () => within((s) => {
    assert.deepEqual(gate(s).findings, []);
  }, vault(PLACE('Just words.'), { '_attachments/locations/cover.png': Buffer.from('a cover') }), { player: { props: { cover: '_attachments/locations/cover.png' } } }));

  it('a Keeper map whose doc_type line has a YAML comment, in a folder the site never scans, is still known', () => within((s) => {
    assert.deepEqual(gate(s).findings.map(pick), [{ ...KEEPER_FINDING, text: 'images/locations/vault-plan.svg', note: '_archive/Maps/Map_Vault.md' }]);
  }, vault(PLACE('![[compound-plan-player.svg]]\n\n![[vault-plan.svg]]'), {
    '_attachments/locations/vault-plan.svg': SVG(3),
    '_archive/Maps/Map_Vault.md': '---\ntype: document\ndoc_type: map # Keeper layout\n---\n\n![[vault-plan.svg]]\n',
  })));

  it("a page's banner with a stale folder path the build rejects shows nothing: no finding", () => within((s) => {
    assert.deepEqual(gate(s).findings, []);
  }, vault(PLACE('Just words.').replace('type: location\n', 'type: location\nbanner: "old-folder/compound-plan.svg"\n'))));

  it("a page's banner that leads to the Keeper attachment is still a finding", () => within((s) => {
    const found = gate(s).findings.filter((f) => f.code === 'KEEPER_PICTURE');
    assert.deepEqual(found.map((f) => f.page), ['locations/compound.html']);
  }, vault(PLACE('Just words.').replace('type: location\n', 'type: location\nbanner: "_attachments/locations/compound-plan.svg"\n'))));

  it('a props cover that is no file in the vault is no finding', () => within((s) => {
    assert.deepEqual(gate(s).findings, []);
  }, vault(PLACE('Just words.')), { player: { props: { cover: 'old-folder/compound-plan.svg' } } }));

  it("a page's banner with its folder that is a Keeper picture is a finding, optimising on or off", () => {
    for (const player of [{}, { images: { optimize: true, format: 'webp' } }]) {
      within((s) => {
        assert.deepEqual(gate(s).findings.filter((f) => f.code === 'KEEPER_PICTURE').map((f) => f.page).filter((p) => p === 'locations/compound.html'), ['locations/compound.html'], JSON.stringify(player));
      }, vault(PLACE('Just words.').replace('type: location\n', 'type: location\nbanner: "_attachments/locations/compound-plan.svg"\n')), { player });
    }
  });
  it("a page banner whose picture is missing shows nothing, so its Keeper link is no finding", () => within((s) => {
    assert.deepEqual(gate(s).findings, []);
  }, vault(PLACE('Just words.')), { player: { theme: { page_banner: { image: 'missing.png', link: '_attachments/locations/compound-plan.svg' } } } }));

  it('a page banner with a real picture still reports its Keeper link', () => within((s) => {
    const found = gate(s).findings.filter((f) => f.code === 'KEEPER_PICTURE' && f.page === 'player_site.theme.page_banner');
    assert.deepEqual(found.map((f) => f.text), ['compound-plan.svg'], JSON.stringify(found.map(pick)));
  }, vault(PLACE('Just words.'), { '_attachments/locations/fine.png': Buffer.from('a fine picture') }), { player: { theme: { page_banner: { image: 'fine.png', link: '_attachments/locations/compound-plan.svg' } } } }));

  it('a default page banner no rendered page uses is no finding; one a page uses is', () => {
    const player = { theme: { page_banner: '_attachments/locations/keeper.png' } };
    const off = (md) => md.replace('type: location\n', 'type: location\nbanner: false\n');
    within((s) => {
      assert.deepEqual(gate(s).findings.filter((f) => f.code === 'KEEPER_PICTURE'), []);
    }, vault(off(PLACE('Just words.')), {
      ...KEEPER_PNG,
      'Documents/Maps/Map_Compound.md': PLAYER_MAP.replace('player_version: ""\n', 'player_version: ""\nbanner: false\n'),
    }), { player });
    within((s) => {
      assert.deepEqual(gate(s).findings.filter((f) => f.code === 'KEEPER_PICTURE').map((f) => f.page), ['player_site.theme.page_banner']);
    }, vault(off(PLACE('Just words.')), KEEPER_PNG), { player });
  });
  for (const [what, front] of [['a spaced, quoted map', '---\ntype: document\ndoc_type: " map "\n---\n'], ['a flow-style frontmatter', '---\n{type: document, doc_type: map}\n---\n']]) {
    it(`a Keeper map with ${what}, in a folder the site never scans, is still known`, () => within((s) => {
      assert.deepEqual(gate(s).findings.map(pick), [{ ...KEEPER_FINDING, text: 'images/locations/vault-plan.svg', note: '_archive/Maps/Map_Vault.md' }]);
    }, vault(PLACE('![[compound-plan-player.svg]]\n\n![[vault-plan.svg]]'), {
      '_attachments/locations/vault-plan.svg': SVG(3),
      '_archive/Maps/Map_Vault.md': `${front}\n![[vault-plan.svg]]\n`,
    })));
  }
});

// A GM map gets no player page since 1.14.0 (publish-decision.js KEEPER_MAP), so no build reaches this reason; it stays
// for a page the gate finds that the build did not make that way (a stale or hand-copied page). A synthetic built page.
describe('leak gate: a Keeper map\'s own page', () => {
  it('says to take the Keeper map off the publish list', () => {
    const { keeperFix } = require('../../lib/leak-gate');
    const why = { note: 'Documents/Maps/Map_Compound_Keeper.md', kind: 'pair', twin: 'Documents/Maps/Map_Compound.md' };
    const pageNote = { rel: 'Documents/Maps/Map_Compound_Keeper.md', portraits: ['compound-plan.svg'] };
    assert.equal(keeperFix({ why, page: 'documents/maps/map-compound-keeper.html', pageNote, name: 'compound-plan.svg' }),
      'the Keeper map itself is on the publish list: take it off the list');
  });
});
