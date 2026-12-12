'use strict';
// keeperPictures (#996): which pictures are the Keeper's, decided from the vault's maps and what the player site shows.
const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { keeperPictures, playerMapOf } = require('../lib/keeper-pictures');

const note = (rel, frontmatter = {}, markdown = '') => ({ rel, frontmatter, markdown });
const MAP = (extra = {}) => ({ type: 'document', doc_type: 'map', ...extra });
// Canticle's shape: a player map on the site and its Keeper twin off it, each embedding its own plate.
const PAIR = [
  note('Documents/Maps/Map_Compound.md', MAP({ portrait: '_attachments/locations/compound-player.svg', player_version: '' }), '![[compound-player.svg]]\n'),
  note('Documents/Maps/Map_Compound_Keeper.md', MAP({ portrait: '_attachments/locations/compound.svg', player_version: '[[Map_Compound]]', publish: false }), 'The Keeper copy.\n\n![[compound.svg]]\n'),
];
const shownOnly = (...rels) => (rel) => rels.includes(rel);

describe('keeperPictures', () => {
  it("a Keeper map's plate is the Keeper's, its player twin's plate is not", () => {
    const k = keeperPictures({ notes: PAIR, shown: shownOnly('Documents/Maps/Map_Compound.md') });
    assert.deepEqual(k.pictures, ['compound.svg']);
    assert.equal(k.has('compound.svg'), true);
    assert.equal(k.has('compound-player.svg'), false);
    assert.deepEqual(k.why('compound.svg'), {
      note: 'Documents/Maps/Map_Compound_Keeper.md', kind: 'pair', from: 'portrait', twin: 'Documents/Maps/Map_Compound.md', samePlate: false,
      reason: "the Keeper map's plate (its portrait): the Keeper half of a map pair (its player map is Documents/Maps/Map_Compound.md)",
    });
    assert.equal(k.why('compound-player.svg'), null);
  });

  it('a picture is known by its file name, however its path is written', () => {
    const k = keeperPictures({ notes: PAIR, shown: shownOnly('Documents/Maps/Map_Compound.md') });
    for (const p of ['compound.svg', 'locations/compound.svg', '_attachments/locations/compound.svg', 'images/locations/compound.svg', '../images/locations/compound.svg?v=2']) {
      assert.equal(k.has(p), true, p);
    }
  });

  it('the Keeper half of a pair is the Keeper\'s even when it publishes', () => {
    const k = keeperPictures({ notes: PAIR, shown: () => true });
    assert.deepEqual(k.pictures, ['compound.svg']);
  });

  // PR A review 1: a broken player_version resolves no twin, so nothing frees the GM half's pictures, not even a
  // published map of the same stem that shares its portrait or embeds its plate.
  for (const version of ['[[Nowhere]]', '[[Hold Notes]]']) {
    it(`a GM half whose player_version (${version}) resolves no map keeps a picture a published map shares`, () => {
      const notes = [
        note('Maps/Hold.md', MAP({ portrait: 'marked.png' }), '![[marked-2.png]]\n'),
        note('Maps/Hold (GM).md', MAP({ portrait: 'marked.png', player_version: version, keeper_overlay: false }), '![[marked-2.png]]\n'),
        note('Notes/Hold Notes.md', { type: 'note' }, ''),
      ];
      const k = keeperPictures({ notes, shown: shownOnly('Maps/Hold.md') });
      assert.equal(k.has('marked.png'), true);
      assert.equal(k.has('marked-2.png'), true);
      assert.equal(k.detail.faces.has('marked.png'), false);
      assert.equal(k.detail.embeds.has('marked-2.png'), false);
    });
  }

  it('a map named "X (GM)" beside "X" pairs by its player_version', () => {
    const notes = [
      note('Maps/Harbour.md', MAP(), '![[harbour.png]]\n'),
      note('Maps/Harbour (GM).md', MAP({ player_version: '[[Harbour]]', keeper_overlay: false }), '![[harbour-marked.png]]\n'),
    ];
    const k = keeperPictures({ notes, shown: () => true });
    assert.deepEqual(k.pictures, ['harbour-marked.png']);
    assert.match(k.why('harbour-marked.png').reason, /its player map is Maps\/Harbour\.md/);
  });

  it('a name pair alone no longer pairs, but the "(GM)" map stays the Keeper\'s even when published', () => {
    const notes = [
      note('Maps/Hold.md', MAP(), '![[hold.png]]\n'),
      note('Maps/Hold (GM).md', MAP({ keeper_overlay: false }), '![[hold-marked.png]]\n'),
    ];
    const k = keeperPictures({ notes, shown: () => true });
    assert.deepEqual(k.pictures, ['hold-marked.png']);
    assert.equal(k.why('hold-marked.png').kind, 'gm-only');
    assert.equal(k.why('hold-marked.png').twin, null);
  });

  it('an overlay (keeper_overlay: true) is a Keeper map: its pictures are the Keeper\'s, paired or published', () => {
    const notes = [
      note('Maps/Keep.md', MAP(), '![[keep.png]]\n'),
      note('Maps/Keep Overlay.md', MAP({ keeper_overlay: true, player_version: '[[Keep]]', portrait: 'keep-traps.png' }), '![[keep-traps-2.png]]\n'),
    ];
    const k = keeperPictures({ notes, shown: () => true });
    assert.deepEqual(k.pictures, ['keep-traps-2.png', 'keep-traps.png']);
    assert.equal(k.why('keep-traps.png').kind, 'pair');
    assert.deepEqual(k.warnings, []);
  });

  it('an overlay with no player map warns, and stays the Keeper\'s', () => {
    const notes = [note('Maps/Lone Overlay.md', MAP({ keeper_overlay: true, portrait: 'lone.png' }), '')];
    const k = keeperPictures({ notes, shown: () => true });
    assert.deepEqual(k.pictures, ['lone.png']);
    assert.equal(k.why('lone.png').kind, 'overlay');
    assert.equal(k.warnings.length, 1);
    assert.match(k.warnings[0], /Maps\/Lone Overlay\.md is a Keeper overlay \(keeper_overlay: true\) with no player map/);
  });

  it('a map the site does not publish, with no twin, is a Keeper map', () => {
    const notes = [note('Documents/Maps/Map_Ship.md', MAP({ portrait: '_attachments/locations/ship.svg', player_version: '' }), '![[ship.svg]]\n')];
    const k = keeperPictures({ notes, shown: () => false });
    assert.deepEqual(k.why('ship.svg'), {
      note: 'Documents/Maps/Map_Ship.md', kind: 'held', from: 'portrait', twin: null, samePlate: false,
      reason: "the Keeper map's plate (its portrait): a map the player site does not publish",
    });
  });

  it('a published map with no twin is the players\'', () => {
    const notes = [note('Documents/Maps/Map_Ship.md', MAP(), '![[ship.svg]]\n')];
    assert.deepEqual(keeperPictures({ notes, shown: () => true }).pictures, []);
  });

  it("a Keeper map that also shows its player plate does not make that plate the Keeper's", () => {
    const notes = [PAIR[0], { ...PAIR[1], markdown: `${PAIR[1].markdown}\nAs the players have it:\n\n![[compound-player.svg]]\n` }];
    const k = keeperPictures({ notes, shown: shownOnly('Documents/Maps/Map_Compound.md') });
    assert.deepEqual(k.pictures, ['compound.svg']);
  });

  it('a picture an unpublished non-map note embeds is not the Keeper\'s (a scene shows the location picture)', () => {
    const notes = [
      ...PAIR,
      note('Scenes/Scene_Gate.md', { type: 'scene' }, '## Show the players\n\n![[compound-gate.png]]\n\n## GM Notes\n\n![[compound.svg]]\n'),
      note('Reference/NPCs.md', { type: 'reference' }, '![[giles.png]]\n'),
      note('NPCs/Stranger.md', { type: 'npc', withheld: true, portrait: 'stranger.png' }, ''),
      note('Scenes/Secret_Room.md', { type: 'scene' }, '![[ch01-secret-chamber.png]]\n'),
    ];
    const k = keeperPictures({ notes, shown: shownOnly('Documents/Maps/Map_Compound.md') });
    assert.deepEqual(k.pictures, ['compound.svg']);
  });

  it('a note that is no map is never a Keeper map, even with a player_version', () => {
    const notes = [note('Locations/Fort.md', { type: 'location', player_version: '[[Map_Compound]]' }, '![[fort.png]]\n'), ...PAIR];
    assert.deepEqual(keeperPictures({ notes, shown: () => false }).pictures.includes('fort.png'), false);
  });

  it('a player_version that names a note two notes share a name with pairs with neither, and the map is still a GM half', () => {
    const notes = [
      note('A/Map_X.md', MAP(), '![[x1.png]]\n'),
      note('B/Map_X.md', MAP(), '![[x2.png]]\n'),
      note('Maps/Map_X_Keeper.md', MAP({ player_version: '[[Map_X]]' }), '![[xk.png]]\n'),
    ];
    const k = keeperPictures({ notes, shown: () => true });
    assert.deepEqual(k.pictures, ['xk.png']);
    assert.equal(k.why('xk.png').kind, 'version');
  });

  // A player map's GM-only parts are the Keeper's: a Keeper copy there does not make the Keeper plate the players'.
  for (const [what, body] of [
    ['GM Notes', '![[compound-player.svg]]\n\n## GM Notes\n\nKeeper copy: ![[compound.svg]]\n'],
    ['a gm-only block', '![[compound-player.svg]]\n\n<!-- gm-only -->\n![[compound.svg]]\n<!-- /gm-only -->\n'],
  ]) {
    it(`a Keeper plate in the player map's ${what} stays the Keeper's`, () => {
      const notes = [{ ...PAIR[0], markdown: body }, PAIR[1]];
      const k = keeperPictures({ notes, shown: shownOnly('Documents/Maps/Map_Compound.md') });
      assert.deepEqual(k.pictures, ['compound.svg']);
    });
  }

  it('the strip rules given are the ones used: a section the site hides is the Keeper\'s', () => {
    const notes = [{ ...PAIR[0], markdown: '![[compound-player.svg]]\n\n## Secrets\n\n![[compound.svg]]\n' }, PAIR[1]];
    const shown = shownOnly('Documents/Maps/Map_Compound.md');
    assert.deepEqual(keeperPictures({ notes, shown }).pictures, []);
    assert.deepEqual(keeperPictures({ notes, shown, rules: { excludeSections: ['Secrets'], excludeCallouts: false } }).pictures, ['compound.svg']);
  });

  // Any player_version marks the GM half, whatever it names (#996 review): a broken link, the picture itself, a note
  // that is no map.
  for (const [what, version, extra] of [
    ['a broken link', '[[Map_Nowhere]]', []],
    ['the picture itself', '[[compound-player.svg]]', []],
    ['a note that is no map', '[[Compound]]', [note('Locations/Compound.md', { type: 'location' }, '![[compound-gate.png]]\n')]],
  ]) {
    it(`a map whose player_version names ${what} is a GM half, published or not`, () => {
      const notes = [note('Maps/Map_K.md', MAP({ portrait: 'k.svg', player_version: version }), '![[k.svg]]\n'), ...extra];
      const k = keeperPictures({ notes, shown: () => true });
      assert.deepEqual(k.pictures, ['k.svg']);
      assert.deepEqual({ kind: k.why('k.svg').kind, twin: k.why('k.svg').twin }, { kind: 'version', twin: null });
    });
  }

  it('a player_version is resolved as the run sheet resolves it: by an alias too', () => {
    const notes = [
      note('Maps/Map_Compound.md', MAP({ aliases: ['Compound Plan'] }), '![[compound-player.svg]]\n'),
      note('Maps/Map_Compound_Keeper.md', MAP({ player_version: '[[Compound Plan]]' }), '![[compound.svg]]\n\nAs the players have it: ![[compound-player.svg]]\n'),
    ];
    const k = keeperPictures({ notes, shown: shownOnly('Maps/Map_Compound.md') });
    assert.deepEqual(k.pictures, ['compound.svg']);
    assert.deepEqual({ kind: k.why('compound.svg').kind, twin: k.why('compound.svg').twin }, { kind: 'pair', twin: 'Maps/Map_Compound.md' });
  });

  it('a markdown image, an HTML img and each entry of a portrait list are pictures of the map', () => {
    const notes = [note('Private Maps/Map_Vault.md', MAP({ portrait: ['_attachments/maps/a.svg', '[[b.png]]'] }),
      'Plan: ![the vault](_attachments/maps/c%20plan.svg "Keeper")\n\n<img class="x" src="../_attachments/maps/d.jpg">\n\n![](https://example.com/e.png)\n')];
    const k = keeperPictures({ notes, shown: () => false });
    assert.deepEqual(k.pictures, ['a.svg', 'b.png', 'c plan.svg', 'd.jpg']);
    assert.equal(k.why('b.png').from, 'portrait');
    assert.equal(k.why('d.jpg').from, 'body');
    assert.match(k.why('d.jpg').reason, /^a picture the Keeper map shows: /);
  });

  it('a picture is matched by its exact file name', () => {
    const k = keeperPictures({ notes: PAIR, shown: () => false });
    assert.equal(k.has('Compound.svg'), false);
  });

  it("a stub player map's sections it does not publish are the Keeper's", () => {
    const notes = [{ ...PAIR[0], frontmatter: { ...PAIR[0].frontmatter, publish: 'stub', publish_include_sections: ['Overview'] },
      markdown: '## Overview\n\n![[compound-player.svg]]\n\n## Reference\n\n![[compound.svg]]\n' }, PAIR[1]];
    assert.deepEqual(keeperPictures({ notes, shown: () => true }).pictures, ['compound.svg']);
  });

  it("a player map's portrait a hidden field takes is not the players'", () => {
    const twin = { ...PAIR[0], frontmatter: { ...PAIR[0].frontmatter, portrait: 'shared.svg' }, markdown: '' };
    const held = note('Documents/Maps/Map_Old.md', MAP({ portrait: 'shared.svg' }), '');
    const shown = (rel) => rel !== 'Documents/Maps/Map_Old.md';
    assert.deepEqual(keeperPictures({ notes: [twin, held], shown }).pictures, []);
    assert.deepEqual(keeperPictures({ notes: [{ ...twin, frontmatter: { ...twin.frontmatter, publish_exclude_fields: ['portrait'] } }, held], shown }).pictures, ['shared.svg']);
    assert.deepEqual(keeperPictures({ notes: [twin, held], shown, rules: { excludeFields: ['portrait'] } }).pictures, ['shared.svg']);
  });

  it("a player map whose portrait: names its GM half's plate does not make it the players'", () => {
    const notes = [{ ...PAIR[0], frontmatter: { ...PAIR[0].frontmatter, portrait: '_attachments/locations/compound.svg' } }, PAIR[1]];
    const k = keeperPictures({ notes, shown: shownOnly('Documents/Maps/Map_Compound.md') });
    assert.deepEqual(k.pictures, ['compound.svg']);
    assert.equal(k.why('compound.svg').samePlate, true);
    assert.match(k.why('compound.svg').reason, /both halves of the map pair \(its player map is Documents\/Maps\/Map_Compound\.md\) show the same plate/);
  });

  it("a GM half's body picture its twin also shows stays the players'", () => {
    const notes = [PAIR[0], { ...PAIR[1], markdown: `${PAIR[1].markdown}\n![[compound-player.svg]]\n` }];
    assert.deepEqual(keeperPictures({ notes, shown: shownOnly('Documents/Maps/Map_Compound.md') }).pictures, ['compound.svg']);
  });

  it('notes are read in path order, whatever order they come in: an alias two notes share picks the same twin', () => {
    const a = note('A/Map_One.md', MAP({ aliases: ['Harbour'] }), '![[one.png]]\n');
    const b = note('B/Map_Two.md', MAP({ aliases: ['Harbour'] }), '![[two.png]]\n');
    const gm = note('C/Map_GM.md', MAP({ player_version: '[[Harbour]]' }), '![[gm.png]]\n');
    const twinOf = (notes) => keeperPictures({ notes, shown: () => false }).why('gm.png').twin;
    assert.equal(twinOf([a, b, gm]), twinOf([gm, b, a]));
    assert.equal(twinOf([a, b, gm]), 'A/Map_One.md');
  });

  it('a published GM half never frees another map\'s hold: only a player map does', () => {
    const a = note('Maps/Map_A.md', MAP({ portrait: 'a.svg', player_version: '[[Map_B]]' }), '');
    const b = note('Maps/Map_B.md', MAP({ portrait: 'b.svg', player_version: '[[Map_C]]' }), '');
    const c = note('Maps/Map_C.md', MAP({ player_version: '' }), '');
    const k = keeperPictures({ notes: [a, b, c], shown: shownOnly('Maps/Map_A.md', 'Maps/Map_B.md') });
    assert.equal(k.has('b.svg'), true);
    assert.equal(k.has('a.svg'), true);
  });

  it('a same plate a later map adds still holds, whatever order the maps come in', () => {
    const old = note('Maps/A_Old.md', MAP({ portrait: 'p.svg' }), '');
    const gm = note('Maps/B_GM.md', MAP({ portrait: 'p.svg', player_version: '[[C_Player]]' }), '');
    const player = note('Maps/C_Player.md', MAP({ portrait: 'p.svg', player_version: '' }), '');
    const k = keeperPictures({ notes: [old, gm, player], shown: shownOnly('Maps/C_Player.md') });
    assert.deepEqual(k.pictures, ['p.svg']);
    assert.equal(k.why('p.svg').samePlate, true);
    assert.match(k.why('p.svg').reason, /show the same plate/);
    // the finding names the pair that shares the plate, not the map that held it first (CodeRabbit, #1032)
    assert.deepEqual([k.why('p.svg').note, k.why('p.svg').kind, k.why('p.svg').twin], ['Maps/B_GM.md', 'pair', 'Maps/C_Player.md']);
  });

  it('an ordinary player picture an unpublished map also holds is still freed', () => {
    const old = note('Maps/A_Old.md', MAP({ portrait: 'p.svg' }), '');
    const player = note('Maps/C_Player.md', MAP({ portrait: 'p.svg', player_version: '' }), '');
    assert.deepEqual(keeperPictures({ notes: [old, player], shown: shownOnly('Maps/C_Player.md') }).pictures, []);
  });

  it('no notes, no Keeper pictures', () => {
    const k = keeperPictures({ notes: [], shown: () => false });
    assert.deepEqual(k.pictures, []);
    assert.equal(k.has('anything.png'), false);
  });
});

describe('playerMapOf', () => {
  const maps = new Map([['Map_A', 'A'], ['Map_A (GM)', 'AG'], ['Plain', 'P']]);
  const deps = (versions) => ({
    versionTarget: (g) => versions[g] || '',
    resolve: (t) => (maps.has(t) ? t : null),
    isMap: (n) => n === 'Map_A' || n === 'Map_A (GM)',
  });
  it('its player_version when that names another map', () => {
    assert.equal(playerMapOf('Map_A (GM)', deps({ 'Map_A (GM)': 'Map_A' })), 'Map_A');
  });
  it('a name pair alone no longer pairs', () => {
    assert.equal(playerMapOf('Map_A (GM)', deps({})), null);
  });
  it('a player_version naming itself or no map is no pair', () => {
    assert.equal(playerMapOf('Map_A (GM)', deps({ 'Map_A (GM)': 'Map_A (GM)' })), null);
    assert.equal(playerMapOf('Map_A', deps({ Map_A: 'Plain' })), null);
  });

  it("an unpublished player twin frees nothing: its pictures stay the Keeper's until the site publishes it", () => {
    const keeperHalf = note('Maps/Map_Vault_Keeper.md', MAP({ player_version: '[[Map_Vault]]', publish: false }), '![[vault-plate.svg]]\n');
    const twin = note('Maps/Map_Vault.md', MAP({ player_version: '' }), '![[vault-plate.svg]]\n');
    assert.deepEqual(keeperPictures({ notes: [keeperHalf, twin], shown: () => false }).pictures, ['vault-plate.svg']);
    assert.deepEqual(keeperPictures({ notes: [keeperHalf, twin], shown: shownOnly('Maps/Map_Vault.md') }).pictures, []);
  });

  it('a player_version that is there but names nothing still holds the map, published or not', () => {
    for (const blank of [[''], '', []].slice(0, 1).concat([[''], ['', '']])) {
      const crypt = note('Maps/Map_Crypt.md', MAP({ player_version: blank, portrait: 'crypt.png' }), '');
      assert.equal(keeperPictures({ notes: [crypt], shown: () => true }).has('crypt.png'), true, JSON.stringify(blank));
    }
    const plain = note('Maps/Map_Crypt.md', MAP({ player_version: '', portrait: 'crypt.png' }), '');
    assert.equal(keeperPictures({ notes: [plain], shown: () => true }).has('crypt.png'), false);
  });

  it('a decomposed file name is passed back as written, never composed', () => {
    const rel = 'Maps/Cafe\u0301.md';
    const gm = note(rel, MAP({ player_version: '[[nothing]]', portrait: 'cafe.png' }), '');
    const seen = [];
    const k = keeperPictures({ notes: [gm], shown: () => true, identity: { body: () => [], portrait: (r) => { seen.push(r); return ['cafe.png']; } } });
    assert.ok(seen.length && seen.every((r) => r === rel), JSON.stringify(seen));
    assert.deepEqual(k.why('cafe.png').note, rel);
  });
});
