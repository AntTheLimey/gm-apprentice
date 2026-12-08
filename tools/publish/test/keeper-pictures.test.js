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
      note: 'Documents/Maps/Map_Compound_Keeper.md',
      reason: 'the Keeper half of a map pair (its player map is Documents/Maps/Map_Compound.md)',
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

  it('a map named "X (GM)" beside "X" is a Keeper map, by name alone', () => {
    const notes = [
      note('Maps/Harbour.md', MAP(), '![[harbour.png]]\n'),
      note('Maps/Harbour (GM).md', MAP(), '![[harbour-marked.png]]\n'),
    ];
    const k = keeperPictures({ notes, shown: () => true });
    assert.deepEqual(k.pictures, ['harbour-marked.png']);
    assert.match(k.why('harbour-marked.png').reason, /its player map is Maps\/Harbour\.md/);
  });

  it('a map the site does not publish, with no twin, is a Keeper map', () => {
    const notes = [note('Documents/Maps/Map_Ship.md', MAP({ portrait: '_attachments/locations/ship.svg', player_version: '' }), '![[ship.svg]]\n')];
    const k = keeperPictures({ notes, shown: () => false });
    assert.deepEqual(k.why('ship.svg'), { note: 'Documents/Maps/Map_Ship.md', reason: 'a map the player site does not publish' });
  });

  it('a published map with no twin is the players\'', () => {
    const notes = [note('Documents/Maps/Map_Ship.md', MAP(), '![[ship.svg]]\n')];
    assert.deepEqual(keeperPictures({ notes, shown: () => true }).pictures, []);
  });

  it("a Keeper map that also shows its player plate does not make that plate the Keeper's", () => {
    const notes = [PAIR[0], { ...PAIR[1], markdown: `${PAIR[1].markdown}\nAs the players have it:\n\n![[compound-player.svg]]\n` }];
    const k = keeperPictures({ notes, shown: () => false });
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

  it('a player_version that names a note two notes share a name with pairs with neither, and the map stays Keeper if held', () => {
    const notes = [
      note('A/Map_X.md', MAP(), '![[x1.png]]\n'),
      note('B/Map_X.md', MAP(), '![[x2.png]]\n'),
      note('Maps/Map_X_Keeper.md', MAP({ player_version: '[[Map_X]]' }), '![[xk.png]]\n'),
    ];
    const k = keeperPictures({ notes, shown: (rel) => rel !== 'Maps/Map_X_Keeper.md' });
    assert.deepEqual(k.pictures, ['xk.png']);
    assert.equal(k.why('xk.png').reason, 'a map the player site does not publish');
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
    stemOf: (n) => n,
  });
  it('its player_version when that names another map', () => {
    assert.equal(playerMapOf('Map_A (GM)', deps({ 'Map_A (GM)': 'Map_A' })), 'Map_A');
  });
  it('else the X (GM) name pair', () => {
    assert.equal(playerMapOf('Map_A (GM)', deps({})), 'Map_A');
  });
  it('a player_version naming itself or no map falls back to the name, else none', () => {
    assert.equal(playerMapOf('Map_A (GM)', deps({ 'Map_A (GM)': 'Map_A (GM)' })), 'Map_A');
    assert.equal(playerMapOf('Map_A', deps({ Map_A: 'Plain' })), null);
  });
});
