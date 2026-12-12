'use strict';
const { describe, it } = require('node:test');
const assert = require('node:assert');
const { mapsOf } = require('../lib/maps');

const n = (rel, frontmatter = {}, markdown = '') => ({ rel, frontmatter, markdown });
const map = (rel, fm = {}, md = '') => n(rel, { type: 'document', doc_type: 'map', ...fm }, md);
function vault(notes, hidden = []) {
  const by = new Map(notes.map((x) => [x.rel.split('/').pop().replace(/\.md$/, ''), x]));
  return {
    notes,
    resolve: (t) => by.get(t) || null,
    publishes: (x) => !hidden.includes(x.rel),
  };
}
const overview = n('Overview.md', { type: 'campaign_overview' });
const inn = n('Locations/Inn.md', { type: 'location' });

describe('mapsOf', () => {
  it('player half carries map_of, GM half inherits', () => {
    const p = map('Documents/Inn Plan.md', { map_of: '[[Inn]]', name: 'The Inn, ground floor', portrait: 'inn.png' });
    const g = map('Documents/Inn Plan (GM).md', { player_version: '[[Inn Plan]]', portrait: 'inn-gm.png' });
    const v = vault([overview, inn, p, g]);
    const gmSite = mapsOf(v.notes, { ...v, keeper: true });
    assert.deepStrictEqual(gmSite.faults, []);
    const [e] = gmSite.byPlace.get('Locations/Inn.md');
    assert.strictEqual(e.player, p);
    assert.strictEqual(e.gm, g);
    assert.strictEqual(e.title, 'The Inn, ground floor');
    assert.deepStrictEqual(e.picture, { player: 'inn.png', gm: 'inn-gm.png' });
    assert.strictEqual(gmSite.byPlace.get('Locations/Inn.md').length, 1);
    // the player site: the GM half is never a player picture
    const [pe] = mapsOf(v.notes, v).byPlace.get('Locations/Inn.md');
    assert.strictEqual(pe.gm, null);
    assert.deepStrictEqual(pe.picture, { player: 'inn.png', gm: null });
    assert.ok(!JSON.stringify(pe.picture).includes('inn-gm'));
  });
  it('a hidden comment in the name never reaches the title', () => {
    const p = map('Documents/Harbour.md', { map_of: '[[Inn]]', name: 'Harbour %% hidden tunnel below chapel %% map', portrait: 'h.png' });
    const v = vault([overview, inn, p]);
    const [e] = mapsOf(v.notes, v).byPlace.get('Locations/Inn.md');
    assert.ok(!e.title.includes('tunnel'), e.title);
    assert.ok(e.title.startsWith('Harbour'));
  });
  it('GM-only map lists its own place', () => {
    const g = map('Documents/Vault (GM).md', { map_of: '[[Inn]]' }, 'Plan: ![[vault.webp]]');
    const v = vault([overview, inn, g]);
    const [e] = mapsOf(v.notes, { ...v, keeper: true }).byPlace.get('Locations/Inn.md');
    assert.strictEqual(e.player, null);
    assert.strictEqual(e.gm, g);
    assert.strictEqual(e.picture.gm, 'vault.webp');
    assert.strictEqual(mapsOf(v.notes, v).byPlace.size, 0);
  });
  it('a GM map whose player_version names another GM map stays listed', () => {
    const a = map('Documents/Crypt (GM).md', { map_of: '[[Inn]]', player_version: '[[Vault (GM)]]', portrait: 'c.png' });
    const b = map('Documents/Vault (GM).md', { map_of: '[[Inn]]', portrait: 'v.png' });
    const v = vault([overview, inn, a, b]);
    const got = mapsOf(v.notes, { ...v, keeper: true }).byPlace.get('Locations/Inn.md');
    assert.deepStrictEqual(got.map((e) => [e.player, e.gm]).sort(), [[null, a], [null, b]].sort());
  });
  it('blank map_of is a fault and in no place', () => {
    const p = map('Documents/Lost.md', { map_of: '' });
    const v = vault([overview, inn, p]);
    const r = mapsOf(v.notes, { ...v, keeper: true });
    assert.strictEqual(r.byPlace.size, 0);
    assert.deepStrictEqual(r.faults.map((f) => [f.code, f.note]), [['map-of-blank', p]]);
  });
  it('unresolved map_of is a fault', () => {
    const p = map('Documents/Lost.md', { map_of: '[[Nowhere]]' });
    const v = vault([p]);
    assert.deepStrictEqual(mapsOf(v.notes, v).faults.map((f) => f.code), ['map-of-unresolved']);
  });
  it('map on unpublished place listed nowhere', () => {
    const p = map('Documents/Inn Plan.md', { map_of: '[[Inn]]' });
    const v = vault([overview, inn, p], ['Locations/Inn.md']);
    const r = mapsOf(v.notes, { ...v, keeper: true });
    assert.strictEqual(r.byPlace.size, 0);
    assert.ok(!JSON.stringify([...r.byPlace.keys()]).includes('Inn'));
  });
  it('unpublished map listed nowhere', () => {
    const p = map('Documents/Inn Plan.md', { map_of: '[[Inn]]' });
    const v = vault([overview, inn, p], ['Documents/Inn Plan.md']);
    assert.strictEqual(mapsOf(v.notes, v).byPlace.size, 0);
  });
  it('overlay with no base is GM-only fault', () => {
    const g = map('Documents/Traps.md', { keeper_overlay: true, map_of: '[[Inn]]', portrait: 'traps.png' });
    const v = vault([overview, inn, g]);
    const r = mapsOf(v.notes, { ...v, keeper: true });
    assert.deepStrictEqual(r.faults.map((f) => f.code), ['overlay-no-base']);
    const [e] = r.byPlace.get('Locations/Inn.md');
    assert.strictEqual(e.player, null);
    assert.strictEqual(e.overlay, false);
    assert.strictEqual(mapsOf(v.notes, v).byPlace.size, 0);
  });
  it('overlay over its player half', () => {
    const p = map('Documents/Inn Plan.md', { map_of: '[[Inn]]', portrait: 'inn.png' });
    const g = map('Documents/Inn Traps.md', { player_version: '[[Inn Plan]]', keeper_overlay: true, portrait: 'traps.png' });
    const v = vault([overview, inn, p, g]);
    const [e] = mapsOf(v.notes, { ...v, keeper: true }).byPlace.get('Locations/Inn.md');
    assert.strictEqual(e.overlay, true);
    const [pe] = mapsOf(v.notes, v).byPlace.get('Locations/Inn.md');
    assert.strictEqual(pe.overlay, false);
  });
  it('pair whose halves name different places is a fault; the player half wins', () => {
    const p = map('Documents/Inn Plan.md', { map_of: '[[Inn]]' });
    const g = map('Documents/Inn Plan (GM).md', { player_version: '[[Inn Plan]]', map_of: '[[Overview]]' });
    const v = vault([overview, inn, p, g]);
    const r = mapsOf(v.notes, { ...v, keeper: true });
    assert.deepStrictEqual(r.faults.map((f) => [f.code, f.note]), [['pair-place-disagrees', g]]);
    assert.ok(r.byPlace.has('Locations/Inn.md'));
    assert.ok(!r.byPlace.has('Overview.md'));
  });
  it('world map lists on overview', () => {
    const w = map('Documents/World.md', { map_of: '[[Overview]]', portrait: 'world.html' });
    const v = vault([overview, inn, w]);
    const [e] = mapsOf(v.notes, v).byPlace.get('Overview.md');
    assert.strictEqual(e.note, w);
    assert.strictEqual(e.picture.player, 'world.html');
    assert.strictEqual(e.interactive, true);
  });
  it('with no portrait, the first picture in the body is the card picture, whichever way it is written', () => {
    const p = map('Documents/Inn Plan.md', { map_of: '[[Inn]]' }, '![Ground floor](ground.png)\n\n![[upper.png]]\n');
    const v = vault([overview, inn, p]);
    for (const keeper of [true, false]) {
      const [e] = mapsOf(v.notes, { ...v, keeper }).byPlace.get('Locations/Inn.md');
      assert.strictEqual(e.picture.player, 'ground.png', keeper ? 'GM site' : 'player site');
    }
  });
  it('a non-map note is no map', () => {
    const v = vault([overview, inn, n('Documents/Letter.md', { doc_type: 'letter', map_of: '' })]);
    assert.deepStrictEqual(mapsOf(v.notes, v), { byPlace: new Map(), faults: [] });
  });
});
