'use strict';
// The Stage's Maps group (maps, 1.14.0): map-group.js's order and the model's `mapGroups` from a vault.
const { describe, it, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { mapGroup } = require('../lib/run-sheet/map-group');
const { parentByField } = require('../lib/place-tree');
const { readRunSheet } = require('../lib/run-sheet/read');

const FIXTURE = path.join(__dirname, 'fixtures', 'run-sheet-players');
const PLAN = 'Chapters/Chapter 1/Sessions/Session 02/Session 02 - The Test - Plan.md';
const GATE = 'Locations/The Gate.md';
const made = [];
after(() => { for (const d of made) fs.rmSync(d, { recursive: true, force: true }); });

// The fixture's maps placed: the Gate's pair (the GM half an overlay), a GM-only cellar plan, the Gate inside the
// Marches, which has a map of its own. The Plan links the Gate's player map.
function mapVault() {
  const v = fs.mkdtempSync(path.join(os.tmpdir(), 'rs-mapgroup-'));
  made.push(v);
  fs.cpSync(FIXTURE, v, { recursive: true });
  const edit = (rel, fn) => { const f = path.join(v, rel); fs.writeFileSync(f, fn(fs.readFileSync(f, 'utf8'))); };
  edit('Documents/Map of the Gate.md', (s) => s.replace(/^doc_type: map\r?\n/m, 'doc_type: map\nmap_of: "[[The Gate]]"\n'));
  edit('Documents/Map of the Gate (GM).md', (s) => s.replace(/^doc_type: map\r?\n/m, 'doc_type: map\nplayer_version: "[[Map of the Gate]]"\nkeeper_overlay: true\n'));
  edit(GATE, (s) => s.replace(/^type: location\r?\n/m, 'type: location\nparent_location: "[[The Marches]]"\n'));
  fs.writeFileSync(path.join(v, 'Documents', 'Cellar Plan (GM).md'), '---\nname: Cellar Plan (GM)\ntype: document\ndoc_type: map\nmap_of: "[[The Gate]]"\nportrait: gate-gm-secret.png\n---\n\nThe cellar.\n');
  fs.writeFileSync(path.join(v, 'Locations', 'The Marches.md'), '---\nname: The Marches\ntype: location\n---\n\nThe border.\n');
  fs.writeFileSync(path.join(v, 'Documents', 'Marches Map.md'), '---\nname: Marches Map\ntype: document\ndoc_type: map\nmap_of: "[[The Marches]]"\nportrait: gate-place.png\n---\n\nThe border country.\n');
  return v;
}

describe('the one parent rule', () => {
  it('reads parent_location as a link through the caller\'s lookup; blank or unknown is none', () => {
    const fields = { a: { parent_location: '[[B|the b]]' }, b: { parent_location: '' }, c: { parent_location: '[[Nowhere]]' }, d: {} };
    const parentOf = parentByField({ fieldsOf: (n) => fields[n], resolve: (t) => ({ B: 'b' })[t] || null });
    assert.deepEqual(['a', 'b', 'c', 'd'].map(parentOf), ['b', null, null, null]);
  });
});

describe('the Maps group', () => {
  const e = (note) => ({ note });
  const byPlace = new Map([['a', [e('m1'), e('m2')]], ['b', []], ['c', [e('m1')]], ['d', [e('m3')]], ['e', [e('m4')]]]);
  const parent = { a: 'b', b: 'c', c: 'd', d: 'e' };
  const parentOf = (p) => parent[p] || null;

  it('lists the place\'s maps, then the Plan\'s, then the nearest ancestor with a map not already listed, once each', () => {
    const g = mapGroup('a', { byPlace, planMaps: [e('m2'), e('m5')], parentOf });
    assert.deepEqual(g.place.map((x) => x.note), ['m1', 'm2']);
    assert.deepEqual(g.plan.map((x) => x.note), ['m5']);
    // b has none, c only m1 (already listed): d is the nearest, and e is not listed
    assert.deepEqual(g.up.map((x) => x.note), ['m3']);
    assert.equal(g.upPlace, 'd');
  });

  it('a scene with no place lists the Plan\'s maps only; a cycle of parents ends', () => {
    assert.deepEqual(mapGroup(null, { byPlace, planMaps: [e('m5')], parentOf }), { place: [], plan: [e('m5')], up: [], upPlace: null });
    const loop = { x: 'y', y: 'x' };
    assert.deepEqual(mapGroup('x', { byPlace: new Map(), planMaps: [], parentOf: (p) => loop[p] }).up, []);
  });

  it('the model: the Gate\'s pair with its GM overlay, the GM-only map never Shown, the Marches above', () => {
    const v = mapVault();
    const model = readRunSheet(v, PLAN, {});
    const g = model.mapGroups[GATE];
    assert.ok(g, `the Gate has a Maps group: ${Object.keys(model.mapGroups)}`);
    assert.equal(g.place.length, 2);
    const pair = g.place.find((x) => x.player);
    const cellar = g.place.find((x) => !x.player);
    assert.equal(pair.player, 'Documents/Map of the Gate.md');
    assert.equal(pair.gm, 'Documents/Map of the Gate (GM).md');
    assert.equal(pair.overlay, true);
    assert.match(pair.pic.player, /gate-map\.png$/);
    assert.match(pair.pic.gm, /gate-gm-secret\.png$/);
    assert.equal(pair.show, true);
    assert.equal(cellar.player, null);
    assert.equal(cellar.gm, 'Documents/Cellar Plan (GM).md');
    assert.equal(cellar.show, false);
    // the Plan's link to the Gate's map is the same map: listed once, under the place
    assert.deepEqual(g.plan, []);
    assert.deepEqual(g.up.map((x) => x.note), ['Documents/Marches Map.md']);
    assert.equal(g.upPlace, 'Locations/The Marches.md');
    // a scene with no place of its own gets the Plan's maps
    assert.deepEqual(model.mapGroups[''].plan.map((x) => x.player), ['Documents/Map of the Gate.md']);
  });

  it('a Plan-linked interactive map with no place still has its page, so it opens', () => {
    const v = mapVault();
    fs.writeFileSync(path.join(v, '_attachments', 'loose.html'), '<!doctype html><body>LOOSE</body>');
    fs.writeFileSync(path.join(v, 'Documents', 'Loose Sketch.md'), '---\nname: Loose Sketch\ntype: document\ndoc_type: map\nportrait: loose.html\n---\n\nNo place.\n');
    const plan = path.join(v, PLAN);
    fs.writeFileSync(plan, fs.readFileSync(plan, 'utf8').replace('the [[Map of the Gate]].', 'the [[Map of the Gate]] and [[Loose Sketch]].'));
    const model = readRunSheet(v, PLAN, {});
    const loose = model.mapGroups[''].plan.find((x) => x.note === 'Documents/Loose Sketch.md');
    assert.ok(loose, 'listed from the Plan');
    assert.deepEqual(loose.page, { player: '_attachments/loose.html', gm: null });
  });

  it('a Plan-linked GM map with no place keeps its player half', () => {
    const v = mapVault();
    fs.writeFileSync(path.join(v, 'Documents', 'Loose Sketch.md'), '---\nname: Loose Sketch\ntype: document\ndoc_type: map\nportrait: gate-place.png\n---\n');
    fs.writeFileSync(path.join(v, 'Documents', 'Loose Sketch (GM).md'), '---\nname: Loose Sketch (GM)\ntype: document\ndoc_type: map\nplayer_version: "[[Loose Sketch]]"\nportrait: gate-gm-secret.png\n---\n');
    const plan = path.join(v, PLAN);
    fs.writeFileSync(plan, fs.readFileSync(plan, 'utf8').replace('the [[Map of the Gate]].', 'the [[Map of the Gate]] and [[Loose Sketch (GM)]].'));
    const model = readRunSheet(v, PLAN, {});
    const loose = model.mapGroups[''].plan.find((x) => x.gm === 'Documents/Loose Sketch (GM).md');
    assert.ok(loose, 'listed from the Plan');
    assert.equal(loose.player, 'Documents/Loose Sketch.md');
    assert.match(JSON.stringify(loose.pic.player), /gate-place\.png/);
    // the Plan linking both halves lists the pair once
    fs.writeFileSync(plan, fs.readFileSync(plan, 'utf8').replace('[[Loose Sketch (GM)]].', '[[Loose Sketch (GM)]] and [[Loose Sketch]].'));
    const both = readRunSheet(v, PLAN, {}).mapGroups[''].plan.filter((x) => x.gm === 'Documents/Loose Sketch (GM).md' || x.player === 'Documents/Loose Sketch.md');
    assert.equal(both.length, 1, JSON.stringify(both.map((x) => [x.player, x.gm])));
  });

  it('a Plan-linked map with no place and only an embedded picture has that picture', () => {
    const v = mapVault();
    fs.writeFileSync(path.join(v, 'Documents', 'Loose Sketch.md'), '---\nname: Loose Sketch\ntype: document\ndoc_type: map\n---\n\n![[gate-place.png]]\n');
    const plan = path.join(v, PLAN);
    fs.writeFileSync(plan, fs.readFileSync(plan, 'utf8').replace('the [[Map of the Gate]].', 'the [[Map of the Gate]] and [[Loose Sketch]].'));
    const model = readRunSheet(v, PLAN, {});
    const loose = model.mapGroups[''].plan.find((x) => x.note === 'Documents/Loose Sketch.md');
    assert.ok(loose && loose.pic.player, 'no picture');
    assert.match(String(loose.pic.player.src || loose.pic.player.path || JSON.stringify(loose.pic.player)), /gate-place\.png/);
    assert.equal(loose.page.player, null);
  });
});
