'use strict';
// The Stage's scene state (Task 3): stage-state.js's actions, through state.js's one `reduce`.
const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { readRunSheet } = require('../lib/run-sheet/read');
const RS = require('../lib/run-sheet/web/state');
const Show = require('../lib/run-sheet/web/show');

const FIXTURE = path.join(__dirname, 'fixtures', 'run-sheet-players');
const PLAN = 'Chapters/Chapter 1/Sessions/Session 03/Session 03 - Next - Plan.md';
const ADA = 'Characters/PCs/Ada Moss.md';
const BEN = 'Characters/PCs/Ben Hart.md';
const GILT = 'Characters/NPCs/Masked Gilt.md';
const QUIET = 'Characters/NPCs/Quiet Dead.md';
const GATE = 'Locations/The Gate.md';
const model = readRunSheet(FIXTURE, PLAN, { party: [ADA, BEN] });
const HUB = model.beats.find((b) => b.spots.length > 1);
const ONE = model.beats.find((b) => b.spots.length === 1);
const [SPOT1, SPOT2] = HUB.spots.map((s) => s.key);

let n = 0;
const T0 = Date.parse('2026-12-03T19:00:00.000Z');
const now = () => new Date(T0 + (++n) * 60000).toISOString();
const fresh = () => RS.emptyState({ stateId: 's', session: 'x', plan: PLAN });
const act = (s, a) => RS.reduce(s, { id: `a${++n}`, ...a }, now());

describe('scene state', () => {
  it('adds a person and a thing to the right lists', () => {
    let s = act(fresh(), { type: 'sceneAdd', key: SPOT1, note: GILT, kind: 'person' });
    s = act(s, { type: 'sceneAdd', key: SPOT1, note: 'Items/Lantern.md', kind: 'thing' });
    s = act(s, { type: 'sceneAdd', key: SPOT1, note: GILT, kind: 'person' });
    assert.deepEqual(s.scenes[SPOT1].people, [GILT]);
    assert.deepEqual(s.scenes[SPOT1].things, ['Items/Lantern.md']);
    assert.equal(s.panels[SPOT1], undefined, 'not up: the players see nothing');
    s = act(s, { type: 'sceneName', key: SPOT1, name: '  The Fire  ' });
    assert.equal(s.scenes[SPOT1].name, 'The Fire');
    s = act(s, { type: 'sceneName', key: SPOT1, name: '   ' });
    assert.equal(s.scenes[SPOT1].name, 'The Fire', 'a blank name changes nothing');
    s = act(s, { type: 'sceneSaved', key: SPOT1, path: 'Scenes/The Fire.md' });
    assert.equal(s.scenes[SPOT1].savedTo, 'Scenes/The Fire.md');
    s = act(s, { type: 'sceneRemove', key: SPOT1, note: 'Items/Lantern.md' });
    assert.deepEqual(s.scenes[SPOT1].things, []);
  });

  it('hide keeps the person in the scene', () => {
    let s = act(fresh(), { type: 'sceneAdd', key: SPOT1, note: GILT, kind: 'person' });
    s = act(s, { type: 'sceneHide', key: SPOT1, note: GILT, hidden: true });
    assert.deepEqual(s.scenes[SPOT1].people, [GILT]);
    assert.deepEqual(s.scenes[SPOT1].hidden, [GILT]);
    s = act(s, { type: 'sceneHide', key: SPOT1, note: GILT, hidden: false });
    assert.deepEqual(s.scenes[SPOT1].hidden, []);
  });

  it('remove takes a person off the panel too when up', () => {
    let s = act(fresh(), { type: 'sceneAdd', key: SPOT1, note: GILT, kind: 'person' });
    s = act(s, { type: 'sceneUp', key: SPOT1, place: GATE });
    assert.deepEqual(s.panels[SPOT1].people, [GILT]);
    s = act(s, { type: 'sceneAdd', key: SPOT1, note: QUIET, kind: 'person' });
    assert.deepEqual(s.panels[SPOT1].people, [GILT], 'added while up is roster only: not on the panel');
    assert.deepEqual(s.scenes[SPOT1].hidden, [QUIET]);
    s = act(s, { type: 'show', group: SPOT1, note: QUIET, on: true });
    assert.deepEqual(s.panels[SPOT1].people, [GILT, QUIET], 'Show puts them on');
    s = act(s, { type: 'sceneHide', key: SPOT1, note: GILT, hidden: true });
    assert.deepEqual(s.panels[SPOT1].people, [QUIET], 'hidden comes off the panel');
    assert.ok(s.scenes[SPOT1].people.includes(GILT));
    s = act(s, { type: 'sceneHide', key: SPOT1, note: GILT, hidden: false });
    assert.deepEqual(s.panels[SPOT1].people, [QUIET, GILT]);
    s = act(s, { type: 'sceneRemove', key: SPOT1, note: QUIET });
    assert.deepEqual(s.panels[SPOT1].people, [GILT]);
    assert.deepEqual(s.scenes[SPOT1].people, [GILT]);
    s = act(s, { type: 'sceneBackdrop', key: SPOT1, note: GATE });
    assert.equal(s.panels[SPOT1].backdrop, GATE);
    s = act(s, { type: 'sceneBackdrop', key: SPOT1, note: null });
    assert.equal(s.panels[SPOT1].backdrop, null);
    assert.equal(s.scenes[SPOT1].backdrop, null);
  });

  it('sceneUp applies people, hidden, pcs and backdrop', () => {
    let s = fresh();
    s = act(s, { type: 'sceneAdd', key: SPOT2, note: GILT, kind: 'person' });
    s = act(s, { type: 'sceneAdd', key: SPOT2, note: QUIET, kind: 'person' });
    s = act(s, { type: 'sceneHide', key: SPOT2, note: QUIET, hidden: true });
    s = act(s, { type: 'scenePc', key: SPOT2, pc: ADA, on: true });
    s = act(s, { type: 'scenePc', key: SPOT2, pc: BEN, on: true });
    s = act(s, { type: 'scenePc', key: SPOT2, pc: BEN, on: false });
    s = act(s, { type: 'sceneBackdrop', key: SPOT2, note: GATE });
    assert.equal(s.panels[SPOT2], undefined);
    s = act(s, { type: 'sceneUp', key: SPOT2, place: GATE });
    assert.equal(s.panels[SPOT2].open, true);
    assert.deepEqual(s.panels[SPOT2].people, [GILT]);
    assert.equal(s.panels[SPOT2].backdrop, GATE);
    assert.deepEqual(s.positions[ADA], { beat: HUB.key, spot: SPOT2 });
    assert.equal(s.positions[BEN], undefined);
    assert.deepEqual(s.scenes[SPOT2].pcs, [], 'the plan is spent once they are placed');
    assert.deepEqual(s.scenes[SPOT2].hidden, [QUIET]);
    assert.equal(s.scenes[SPOT2].place, GATE);
    assert.ok(s.shownEver[GILT], 'shown is seen');
    assert.equal(s.shownEver[QUIET], undefined, 'hidden is not');
  });

  it('sceneDown keeps who was on the panel', () => {
    let s = act(fresh(), { type: 'sceneUp', key: SPOT1, place: GATE });
    s = act(s, { type: 'show', group: SPOT1, note: GILT, on: true });
    s = act(s, { type: 'sceneDown', key: SPOT1 });
    // fix wave FQ (Sol review C1): the panel's entry is kept down, bare, its take-down counted
    assert.deepEqual(s.panels[SPOT1], { people: [], backdrop: null, placeOff: false, downs: 1 }, 'off the players\' screen');
    assert.equal(Show.groupsOf(model, s, { open: true }).length, 0);
    assert.deepEqual(s.scenes[SPOT1].people, [GILT]);
    s = act(s, { type: 'sceneUp', key: SPOT1 });
    assert.deepEqual(s.panels[SPOT1].people, [GILT], 'back as it was');
  });

  it('hub place key and beat key never collide', () => {
    assert.notEqual(SPOT1, HUB.key);
    assert.notEqual(SPOT1, SPOT2);
    let s = act(fresh(), { type: 'sceneAdd', key: HUB.key, note: GILT, kind: 'person' });
    s = act(s, { type: 'sceneAdd', key: SPOT1, note: QUIET, kind: 'person' });
    assert.deepEqual(s.scenes[HUB.key].people, [GILT]);
    assert.deepEqual(s.scenes[SPOT1].people, [QUIET]);
    s = act(s, { type: 'sceneUp', key: SPOT1 });
    assert.equal(s.panels[HUB.key], undefined, 'putting up a place leaves the beat\'s own scene alone');
    assert.deepEqual(s.panels[SPOT1].people, [QUIET]);
  });

  // a Fight that puts the scene's panel up spends the plan as ▶ does (stage-state.js spendPlan): the planned PCs stand
  // there, so the GM's chip and the players' screen agree; a start that opens no panel (off means off) leaves the plan
  it('a Fight that puts a scene up spends its PC plan; one that opens no panel leaves it', () => {
    const Stage = require('../lib/run-sheet/web/stage-state');
    const FMx = require('../lib/run-sheet/web/fight-math');
    const startAt = (s0, panel) => {
      const id = `f${++n}`;
      const b = FMx.rowsForFight({ model, derived: RS.derive(model, s0), state: s0, beatKey: null, at: ONE.key, idBase: id });
      return RS.reduce(s0, { id, type: 'fightStart', beat: ONE.key, scene: ONE.key, scenePrint: Stage.seenPrint(s0, ONE.key), title: 'One', groups: [ONE.key], rows: b.rows, thresholds: [], ...(panel ? { panel } : {}) }, now());
    };
    let s = act(fresh(), { type: 'scenePc', key: ONE.key, pc: ADA, on: true });
    s = act(s, { type: 'scenePc', key: ONE.key, pc: BEN, on: true });
    const up = startAt(s, { group: ONE.key, place: null, downs: 0, companions: [] });
    assert.ok(up.panels[ONE.key].open, 'the fight put it up');
    assert.deepEqual(up.scenes[ONE.key].pcs, [], 'the plan is spent');
    assert.deepEqual([up.positions[ADA], up.positions[BEN]], [{ beat: ONE.key, spot: null }, { beat: ONE.key, spot: null }]);
    const none = startAt(s, null);
    assert.deepEqual(none.scenes[ONE.key].pcs, [ADA, BEN], 'no panel up: the plan stays');
    assert.deepEqual(none.positions, {});
  });

  it('a one-place beat uses the beat key', () => {
    let s = act(fresh(), { type: 'scenePc', key: ONE.key, pc: ADA, on: true });
    s = act(s, { type: 'sceneUp', key: ONE.key });
    assert.deepEqual(s.positions[ADA], { beat: ONE.key, spot: null });
    assert.ok(s.panels[ONE.key].open);
  });

  it('two clients interleave: both actions land', () => {
    const base = act(fresh(), { type: 'sceneName', key: SPOT1, name: 'Fire' });
    // both clients built their action on `base`; the server applies them in turn, the second onto the first's result
    const a = { id: 'A1', type: 'sceneAdd', key: SPOT1, note: GILT, kind: 'person' };
    const b = { id: 'B1', type: 'sceneAdd', key: SPOT1, note: QUIET, kind: 'person' };
    const c = { id: 'B2', type: 'sceneHide', key: SPOT1, note: GILT, hidden: true };
    let s = RS.reduce(base, a, now());
    s = RS.reduce(s, b, now());
    s = RS.reduce(s, c, now());
    s = RS.reduce(s, a, now());
    assert.deepEqual(s.scenes[SPOT1].people, [GILT, QUIET]);
    assert.deepEqual(s.scenes[SPOT1].hidden, [GILT]);
    assert.equal(s.scenes[SPOT1].name, 'Fire');
    // the other order lands the same set
    let t = RS.reduce(RS.reduce(RS.reduce(base, b, now()), a, now()), c, now());
    assert.deepEqual([...t.scenes[SPOT1].people].sort(), [...s.scenes[SPOT1].people].sort());
  });

  for (const [label, key] of [['a carry-over scene', 'sn-abcd1234'], ['a scene made at the table', 'tbl-7']]) {
    it(`${label} put up with PCs keeps them on the players' screen`, () => {
      const { forPlayers } = require('../lib/run-sheet/players');
      let s = act(fresh(), { type: 'move', pc: ADA, to: { beat: ONE.key, spot: null } });
      s = act(s, { type: 'sceneName', key, name: 'Supper' });
      s = act(s, { type: 'scenePc', key, pc: ADA, on: true });
      s = act(s, { type: 'sceneAdd', key, note: GILT, kind: 'person' });
      s = act(s, { type: 'sceneUp', key });
      assert.deepEqual(s.positions[ADA], { beat: key, spot: null });
      assert.deepEqual(s.improvised.map((i) => [i.key, i.title]), [[key, 'Supper']]);
      const v = forPlayers(model, s, { withheldWords: model.withheldWords, campaign: model.campaign, picId: () => 'id' });
      assert.equal(v.panels.length, 1, 'the PC and the scene are on the screen');
      assert.ok(v.panels[0].people.length >= 1, 'the shown person too');
      s = act(s, { type: 'sceneUp', key });
      assert.equal(s.improvised.length, 1, 'put up again, not registered twice');
    });
  }

  it('a person hidden on the run sheet stays hidden when the scene is taken down and put up again', () => {
    let s = act(fresh(), { type: 'sceneAdd', key: SPOT1, note: GILT, kind: 'person' });
    s = act(s, { type: 'sceneAdd', key: SPOT1, note: QUIET, kind: 'person' });
    s = act(s, { type: 'sceneUp', key: SPOT1, place: GATE });
    s = act(s, { type: 'show', group: SPOT1, note: GILT, on: false }); // the old run sheet's Hide
    s = act(s, { type: 'sceneDown', key: SPOT1 });
    assert.deepEqual(s.scenes[SPOT1].people, [GILT, QUIET]);
    assert.deepEqual(s.scenes[SPOT1].hidden, [GILT]);
    s = act(s, { type: 'sceneUp', key: SPOT1 });
    assert.deepEqual(s.panels[SPOT1].people, [QUIET], 'Gilt does not come back');
  });

  it('a carried-over scene with no crew, put up with a backdrop, is one panel for the players', () => {
    const { forPlayers } = require('../lib/run-sheet/players');
    const key = 'sn-00ff00ff';
    let s = act(fresh(), { type: 'sceneName', key, name: 'Empty hall' });
    s = act(s, { type: 'sceneBackdrop', key, note: GATE });
    s = act(s, { type: 'sceneUp', key });
    const v = forPlayers(model, s, { withheldWords: model.withheldWords, campaign: model.campaign, picId: () => 'id' });
    assert.equal(v.panels.length, 1);
  });

  it('someone made up at the table shows by name only, and only when shown', () => {
    const { forPlayers } = require('../lib/run-sheet/players');
    const key = 'sn-00ff00ff';
    const pv = (s) => forPlayers(model, s, { withheldWords: model.withheldWords, campaign: model.campaign, picId: () => 'id' });
    let s = act(fresh(), { type: 'sceneAdd', key, note: 'new:  Old   Tom ', kind: 'person' });
    s = act(s, { type: 'sceneAdd', key, note: 'new:Secret Sam', kind: 'person' });
    s = act(s, { type: 'sceneHide', key, note: 'new:Secret Sam', hidden: true });
    s = act(s, { type: 'sceneUp', key });
    assert.deepEqual(pv(s).panels[0].people, [{ name: 'Old Tom', pic: null }]);
    const quiet = act(fresh(), { type: 'sceneAdd', key, note: 'new:Not Up', kind: 'person' });
    assert.deepEqual(pv(act(quiet, { type: 'sceneUp', key: 'sn-11' })).panels.flatMap((p) => p.people), []);
  });

  it('the scene name stays GM-side: the players see no heading or caption from it', () => {
    const { forPlayers } = require('../lib/run-sheet/players');
    const key = 'sn-00ff00ff';
    let s = act(fresh(), { type: 'move', pc: ADA, to: { beat: ONE.key, spot: null } });
    s = act(s, { type: 'sceneName', key, name: 'Zzyzx Ambush Secret' });
    s = act(s, { type: 'scenePc', key, pc: ADA, on: true });
    s = act(s, { type: 'sceneUp', key });
    const v = forPlayers(model, s, { withheldWords: model.withheldWords, campaign: model.campaign, picId: () => 'id' });
    assert.equal(v.panels.length, 1);
    assert.ok(!JSON.stringify(v).includes('Zzyzx'));
  });

  it('Show of one NPC on a carried-over scene that is not up registers its group: one panel with that NPC', () => {
    const { forPlayers } = require('../lib/run-sheet/players');
    const key = 'sn-5a5a5a5a';
    let s = act(fresh(), { type: 'sceneAdd', key, note: GILT, kind: 'person' });
    s = act(s, { type: 'show', group: key, note: GILT, on: true });
    assert.deepEqual(s.improvised.map((i) => i.key), [key]);
    const v = forPlayers(model, s, { withheldWords: model.withheldWords, campaign: model.campaign, picId: () => 'id' });
    assert.equal(v.panels.length, 1);
    assert.equal(v.panels[0].people.length, 1);
    s = act(s, { type: 'show', group: ONE.key, note: QUIET, on: true });
    assert.equal(s.improvised.length, 1, 'a Plan beat is never registered');
  });

  it('Show of a picture on a carried-over scene that is not up registers its group and opens the panel', () => {
    const { forPlayers } = require('../lib/run-sheet/players');
    const key = 'sn-5a5a5a5a';
    let s = act(fresh(), { type: 'sceneAdd', key, note: GILT, kind: 'person' });
    s = act(s, { type: 'backdrop', key, group: key, note: GATE });
    assert.deepEqual(s.improvised.map((i) => i.key), [key]);
    assert.equal(s.panels[key].open, true);
    const v = forPlayers(model, s, { withheldWords: model.withheldWords, campaign: model.campaign, picId: () => 'id' });
    assert.equal(v.panels.length, 1, 'the players have the panel');
    assert.ok(v.panels[0].backdrop, 'and the picture');
    s = act(s, { type: 'backdrop', key: ONE.key, group: ONE.key, note: GATE });
    assert.equal(s.improvised.length, 1, 'a Plan beat is never registered');
    const t = act(fresh(), { type: 'backdrop', key, group: key, note: null });
    assert.deepEqual(t.improvised, [], 'taking a picture down registers nothing');
  });

  it('a plan beat put up is never registered as an improvised one', () => {
    const s = act(fresh(), { type: 'sceneUp', key: ONE.key });
    assert.deepEqual(s.improvised, []);
    const t = act(fresh(), { type: 'sceneUp', key: SPOT1 });
    assert.deepEqual(t.improvised, []);
  });
});

describe('sceneSeed', () => {
  // Codex review, Critical 1 (was: the seed showed the unhidden on an open panel): seeding is the GM's scene data only;
  // whoever the open panel does not show is held hidden until the GM shows them
  it('writes the whole package once; nobody reaches an open panel by it', () => {
    let s = act(fresh(), { type: 'openPanel', group: SPOT1 });
    s = act(s, { type: 'sceneSeed', key: SPOT1, people: [GILT, QUIET], hidden: [QUIET], things: ['Items/Lantern.md'], made: 'prep' });
    assert.deepEqual(s.panels[SPOT1].people, [], 'nobody goes on the panel by a seed');
    assert.deepEqual([...s.scenes[SPOT1].hidden].sort(), [GILT, QUIET].sort());
    s = act(s, { type: 'show', group: SPOT1, note: GILT, on: true });
    assert.deepEqual(s.panels[SPOT1].people, [GILT], 'Show reveals');
    assert.deepEqual(s.scenes[SPOT1].hidden, [QUIET]);
    assert.deepEqual([...s.scenes[SPOT1].people].sort(), [GILT, QUIET].sort());
    assert.deepEqual(s.scenes[SPOT1].things, ['Items/Lantern.md']);
    assert.equal(s.scenes[SPOT1].made, 'prep');
  });

  it('a stale tab\'s seed after another tab\'s removal re-adds nobody', () => {
    const pkg = { type: 'sceneSeed', key: SPOT1, people: [GILT], made: 'prep' };
    // tab A seeds and removes Gilt; tab B, stale, seeds again before its own edit
    let s = act(fresh(), pkg);
    s = act(s, { type: 'sceneRemove', key: SPOT1, note: GILT });
    s = act(s, pkg);
    s = act(s, { type: 'sceneName', key: SPOT1, name: 'From B' });
    assert.deepEqual(s.scenes[SPOT1].people, []);
    assert.equal(s.scenes[SPOT1].name, 'From B');
  });

  it('an empty package still makes the entry', () => {
    const s = act(fresh(), { type: 'sceneSeed', key: SPOT2, made: 'prep' });
    assert.deepEqual(s.scenes[SPOT2].people, []);
    assert.equal(s.scenes[SPOT2].made, 'prep');
  });
});

describe('the place alone, and no picture', () => {
  const up = () => {
    let s = act(fresh(), { type: 'sceneAdd', key: SPOT1, note: GILT, kind: 'person' });
    s = act(s, { type: 'sceneAdd', key: SPOT1, note: QUIET, kind: 'person' });
    return act(s, { type: 'sceneUp', key: SPOT1, place: GATE });
  };

  it('place alone takes the people off the panel, keeps them in the scene, and ↩ puts them back', () => {
    let s = act(up(), { type: 'scenePlaceAlone', key: SPOT1, on: true });
    assert.equal(s.panels[SPOT1].npcsOff, true);
    assert.equal(s.panels[SPOT1].pcsOff, true);
    assert.equal(s.panels[SPOT1].allOff, undefined, 'the place stays');
    assert.deepEqual(s.scenes[SPOT1].people, [GILT, QUIET]);
    s = act(s, { type: 'sceneAdd', key: SPOT1, note: 'Characters/NPCs/New.md', kind: 'person' });
    assert.equal(s.panels[SPOT1].npcsOff, true, 'a person added meanwhile does not break it');
    s = act(s, { type: 'scenePlaceAlone', key: SPOT1, on: false });
    assert.equal(s.panels[SPOT1].npcsOff, undefined);
    assert.equal(s.panels[SPOT1].pcsOff, undefined);
  });

  it('place alone set before ▶ applies when the scene goes up, and ends when it comes down', () => {
    let s = act(fresh(), { type: 'sceneAdd', key: SPOT1, note: GILT, kind: 'person' });
    s = act(s, { type: 'scenePlaceAlone', key: SPOT1, on: true });
    s = act(s, { type: 'sceneUp', key: SPOT1, place: GATE });
    assert.equal(s.panels[SPOT1].npcsOff, true);
    s = act(s, { type: 'sceneDown', key: SPOT1 });
    assert.equal(s.scenes[SPOT1].alone, false);
    assert.deepEqual(s.scenes[SPOT1].people, [GILT]);
  });

  it('no picture clears the backdrop and keeps the place; back to the place brings it back', () => {
    let s = act(up(), { type: 'sceneBackdrop', key: SPOT1, note: 'Maps/Quay.png' });
    assert.equal(s.panels[SPOT1].backdrop, 'Maps/Quay.png');
    s = act(s, { type: 'scenePictureOff', key: SPOT1, off: true });
    assert.equal(s.scenes[SPOT1].backdrop, null);
    assert.equal(s.scenes[SPOT1].place, GATE, 'the place stays');
    assert.equal(s.panels[SPOT1].backdrop, null);
    assert.equal(s.panels[SPOT1].placeOff, true);
    s = act(s, { type: 'scenePictureOff', key: SPOT1, off: false });
    assert.equal(s.panels[SPOT1].placeOff, false);
    assert.equal(s.scenes[SPOT1].pictureOff, false);
  });

  it('a scene whose note says no picture is seeded with it off, and ▶ puts it up without the place\'s picture (#1041)', () => {
    let s = act(fresh(), { type: 'sceneSeed', key: SPOT1, made: 'prep', pictureOff: true, backdrop: null, place: GATE });
    assert.equal(s.scenes[SPOT1].pictureOff, true);
    assert.equal(s.scenes[SPOT1].backdrop, null);
    s = act(s, { type: 'sceneUp', key: SPOT1, place: GATE });
    assert.equal(s.panels[SPOT1].placeOff, true, 'the players are shown no picture');
    // a scene the note does not mark is as it was, and a later seed never undoes the GM's choice at the table
    s = act(fresh(), { type: 'sceneSeed', key: SPOT1, made: 'prep', backdrop: 'Maps/Quay.png', place: GATE });
    assert.ok(!s.scenes[SPOT1].pictureOff);
    s = act(s, { type: 'scenePictureOff', key: SPOT1, off: true });
    s = act(s, { type: 'sceneSeed', key: SPOT1, made: 'prep', backdrop: 'Maps/Quay.png', place: GATE });
    assert.equal(s.scenes[SPOT1].pictureOff, true);
  });

  it('a Fight opened in a scene whose picture is off opens its panel without the place\'s picture (#1041)', () => {
    let s = act(fresh(), { type: 'sceneSeed', key: SPOT1, made: 'prep', pictureOff: true, place: GATE });
    s = act(s, { type: 'fightStart', id: 'f1', title: 'T', rows: [], panel: { group: SPOT1, place: GATE, downs: 0 } });
    assert.ok(s.panels[SPOT1] && s.panels[SPOT1].open, 'the fight opened the panel');
    assert.equal(s.panels[SPOT1].placeOff, true);
  });

  it('a picture chosen after no picture is a picture again; a scene not up carries it to ▶', () => {
    let s = act(fresh(), { type: 'scenePictureOff', key: SPOT1, off: true });
    s = act(s, { type: 'sceneUp', key: SPOT1, place: GATE });
    assert.equal(s.panels[SPOT1].placeOff, true);
    s = act(s, { type: 'sceneBackdrop', key: SPOT1, note: 'Maps/Quay.png' });
    assert.equal(s.scenes[SPOT1].pictureOff, false);
    assert.equal(s.panels[SPOT1].placeOff, false);
    assert.equal(s.panels[SPOT1].backdrop, 'Maps/Quay.png');
  });

  it('the place alone ends when the panel closes by any route; no picture stays', () => {
    let s = act(up(), { type: 'scenePlaceAlone', key: SPOT1, on: true });
    s = act(s, { type: 'scenePictureOff', key: SPOT1, off: true });
    s = act(s, { type: 'closePanel', group: SPOT1 });
    assert.equal(s.scenes[SPOT1].alone, false);
    // "No picture" is about the scene's note, so a take-down keeps it (#1003), and ▶ puts the scene up without the picture
    assert.equal(s.scenes[SPOT1].pictureOff, true);
    s = act(s, { type: 'sceneUp', key: SPOT1, place: GATE });
    assert.equal(s.panels[SPOT1].placeOff, true);
    // set on a scene not up it holds until the scene goes up
    const t = act(fresh(), { type: 'scenePlaceAlone', key: SPOT1, on: true });
    assert.equal(t.scenes[SPOT1].alone, true);
  });

  it('once saved, a rename is not an unsaved change', () => {
    const { fingerprint } = require('../lib/run-sheet/web/stage-state');
    assert.notEqual(fingerprint({ name: 'A' }), fingerprint({ name: 'B' }));
    assert.equal(fingerprint({ name: 'A', savedTo: 'x.md' }), fingerprint({ name: 'B', savedTo: 'x.md' }));
  });

  it('both ignore an action with no key', () => {
    const s = fresh();
    assert.deepEqual(act(s, { type: 'scenePlaceAlone', on: true }).scenes, s.scenes);
    assert.deepEqual(act(s, { type: 'scenePictureOff', off: true }).scenes, s.scenes);
  });
});

describe('serving', () => {
  it('stage.html loads stage-state.js after show.js and before state.js', () => {
    const html = require('node:fs').readFileSync(path.join(__dirname, '..', 'lib', 'run-sheet', 'web', 'stage.html'), 'utf8');
    const at = (f) => html.indexOf(`src="/web/${f}"`);
    assert.ok(at('show.js') > 0 && at('stage-state.js') > at('show.js') && at('state.js') > at('stage-state.js'));
  });
});

describe('scene counts (Task 13)', () => {
  it('sceneCount keeps a face x N, 1 clears it, removing the person clears it', () => {
    let s = act(fresh(), { type: 'sceneAdd', key: SPOT1, note: GILT, kind: 'person' });
    s = act(s, { type: 'sceneCount', key: SPOT1, note: GILT, n: 2 });
    assert.deepEqual(s.scenes[SPOT1].counts, { [GILT]: 2 });
    s = act(s, { type: 'sceneCount', key: SPOT1, note: GILT, n: 99 });
    assert.equal(s.scenes[SPOT1].counts[GILT], 20);
    s = act(s, { type: 'sceneCount', key: SPOT1, note: GILT, n: 1 });
    assert.deepEqual(s.scenes[SPOT1].counts, {});
    s = act(s, { type: 'sceneCount', key: SPOT1, note: GILT, n: 3 });
    s = act(s, { type: 'sceneRemove', key: SPOT1, note: GILT });
    assert.deepEqual(s.scenes[SPOT1].counts, {});
  });
});

// Open question 2 of the fight build: ▶ on a scene taken down puts its cast back up (the prototype saw 12 grow to 16).
// Whoever the GM hid on the scene (the eye), before or after the take-down, never comes back with it.
describe('▶ again never brings back a person the GM hid on the scene', () => {
  const FM = require('../lib/run-sheet/web/fight-math');
  const move = (s, pc, spot) => act(s, { type: 'move', pc, to: { beat: HUB.key, spot, title: 'Fire' } });
  const upAgain = (s) => act(act(s, { type: 'sceneDown', key: SPOT1 }), { type: 'sceneUp', key: SPOT1 });
  const scene = () => {
    let s = act(fresh(), { type: 'sceneAdd', key: SPOT1, note: GILT, kind: 'person' });
    s = act(s, { type: 'sceneAdd', key: SPOT1, note: QUIET, kind: 'person' });
    return act(s, { type: 'sceneUp', key: SPOT1, place: GATE });
  };

  it('hidden before the take-down', () => {
    const s = upAgain(act(scene(), { type: 'sceneHide', key: SPOT1, note: GILT, hidden: true }));
    assert.deepEqual(s.panels[SPOT1].people, [QUIET]);
    assert.deepEqual(s.scenes[SPOT1].hidden, [GILT]);
  });

  it('hidden after the take-down', () => {
    let s = act(scene(), { type: 'sceneDown', key: SPOT1 });
    s = act(s, { type: 'sceneHide', key: SPOT1, note: GILT, hidden: true });
    s = act(s, { type: 'sceneUp', key: SPOT1 });
    assert.deepEqual(s.panels[SPOT1].people, [QUIET]);
  });

  it('hidden while the scene showed the place alone', () => {
    let s = act(scene(), { type: 'scenePlaceAlone', key: SPOT1, on: true });
    s = act(s, { type: 'sceneHide', key: SPOT1, note: GILT, hidden: true });
    s = upAgain(s);
    assert.deepEqual(s.scenes[SPOT1].hidden, [GILT], 'still hidden after the take-down');
    assert.deepEqual(s.panels[SPOT1].people, [QUIET], 'and off the panel when it is back up');
    // back from alone on a scene up: the hidden one stays off as well
    s = act(s, { type: 'scenePlaceAlone', key: SPOT1, on: true });
    s = act(s, { type: 'scenePlaceAlone', key: SPOT1, on: false });
    assert.deepEqual(s.panels[SPOT1].people, [QUIET]);
  });

  // Sol review, Critical 3: a save from before the alone fix holds the hidden person on the panel's list too. The hidden
  // list is the truth: ■ never un-hides them, so ▶ never shows them.
  it('a pre-upgrade save with a hidden person still on the panel\'s list: ■ then ▶ keeps them hidden', () => {
    const s0 = scene();
    const old = JSON.parse(JSON.stringify(s0));
    // hand-built as the old build left it: hidden in the scene, still on the panel's people, the place shown alone
    old.scenes[SPOT1].hidden = [GILT];
    old.scenes[SPOT1].alone = true;
    old.panels[SPOT1].people = [GILT, QUIET];
    old.panels[SPOT1].pcsOff = true;
    old.panels[SPOT1].npcsOff = true;
    const s = upAgain(old);
    assert.deepEqual(s.scenes[SPOT1].hidden, [GILT], 'still hidden');
    assert.deepEqual(s.panels[SPOT1].people, [QUIET], 'and not on the panel');
    // the same without the place alone
    const t0 = JSON.parse(JSON.stringify(s0));
    t0.scenes[SPOT1].hidden = [GILT];
    assert.deepEqual(upAgain(t0).panels[SPOT1].people, [QUIET]);
  });

  // fix wave FQ (Sol review C2): the same old save, the GM leaves Place alone with ↩ instead of ■ ▶
  it('a pre-upgrade save with a hidden person still on the panel\'s list: ↩ from the place alone keeps them hidden', () => {
    const { forPlayers } = require('../lib/run-sheet/players');
    const old = JSON.parse(JSON.stringify(scene()));
    old.scenes[SPOT1].hidden = [GILT];
    old.scenes[SPOT1].alone = true;
    old.panels[SPOT1].people = [GILT, QUIET];
    old.panels[SPOT1].pcsOff = true;
    old.panels[SPOT1].npcsOff = true;
    const s = act(old, { type: 'scenePlaceAlone', key: SPOT1, on: false });
    assert.deepEqual(s.scenes[SPOT1].hidden, [GILT], 'still hidden');
    assert.deepEqual(s.panels[SPOT1].people, [QUIET], 'and off the panel');
    assert.equal(s.panels[SPOT1].npcsOff, undefined, 'the faces are back on');
    const seen = forPlayers(model, s, {}).panels.flatMap((p) => p.people.map((x) => x.name));
    assert.ok(!seen.includes('Masked Gilt'), `the players never see Gilt: ${JSON.stringify(seen)}`);
  });

  it('a Show is the reveal: the person shown is no longer hidden in the scene, and comes back after ■ ▶', () => {
    let s = act(scene(), { type: 'sceneHide', key: SPOT1, note: GILT, hidden: true });
    s = act(s, { type: 'show', group: SPOT1, note: GILT, on: true }); // the run sheet's Show
    assert.deepEqual(s.scenes[SPOT1].hidden, []);
    assert.deepEqual(upAgain(s).panels[SPOT1].people.sort(), [GILT, QUIET].sort());
    let t = act(scene(), { type: 'sceneHide', key: SPOT1, note: GILT, hidden: true });
    t = act(t, { type: 'showBeat', group: SPOT1, people: [GILT] });
    assert.deepEqual(t.scenes[SPOT1].hidden, [], 'a beat\'s Show too');
  });

  it('hidden, then a fight there taken down mid-fight and put up again', () => {
    let s = act(move(scene(), ADA, SPOT1), { type: 'sceneHide', key: SPOT1, note: GILT, hidden: true });
    const id = `f${++n}`;
    const b = FM.rowsForFight({ model, derived: RS.derive(model, s), state: s, beatKey: null, at: SPOT1, idBase: id });
    // `scenePrint` as the page sends it (fix wave FG)
    s = RS.reduce(s, { id, type: 'fightStart', beat: null, scene: SPOT1, scenePrint: require('../lib/run-sheet/web/stage-state').seenPrint(s, SPOT1), title: 'Fire', groups: [SPOT1], rows: b.rows, thresholds: [] }, now());
    assert.ok(s.fight);
    s = upAgain(s);
    assert.ok(s.fight, 'the fight runs on');
    assert.deepEqual(s.panels[SPOT1].people, [QUIET]);
    assert.deepEqual(s.scenes[SPOT1].hidden, [GILT]);
  });
});

// Task 7 (one run sheet, spec 5.3): a scene from a typed name, and deleting one made at the table.
describe('a scene from a typed name, and deleting one made at the table', () => {
  const Stage = require('../lib/run-sheet/web/stage-state');
  const refused = (fn) => {
    let e = null;
    try { fn(); } catch (x) { e = x; }
    assert.ok(e && typeof e.say === 'string' && e.say, `refused with words for the GM: ${e && e.message}`);
    return e.say;
  };
  // the GM is never stopped (Ant, 2026-12-06): a delete refused with `confirm` goes through once confirmed
  const asks = (fn) => {
    let e = null;
    try { fn(); } catch (x) { e = x; }
    assert.ok(e && e.confirm === true, `asks the GM to confirm: ${e && e.message}`);
    return e.say;
  };
  const made = () => RS.reduce(fresh(), { id: 'c1-7', type: 'sceneNew', name: '  The   Old Mill ' }, now());
  const KEY = 'pn-c1-7';

  it('sceneNew makes the place entry and the scene', () => {
    const s = made();
    const i = s.improvised.find((x) => x.key === KEY);
    assert.ok(i, 'the place entry');
    assert.strictEqual(i.title, 'The Old Mill');
    assert.strictEqual(i.newPlace, true);
    assert.ok(i.at);
    assert.ok(s.events.some((e) => e.beat === KEY && /The Old Mill \(a new place\)/.test(e.text)), 'one Log line, as addPlace');
    const c = s.scenes[KEY];
    assert.strictEqual(c.made, 'table');
    assert.strictEqual(c.name, 'The Old Mill');
    assert.strictEqual(c.place, null);
    assert.strictEqual(s.panels[KEY], undefined, 'made, not shown');
    // the same name again is that place again: no second entry
    const t = RS.reduce(s, { id: 'c1-8', type: 'sceneNew', name: 'the old mill' }, now());
    assert.strictEqual(t.improvised.filter((x) => x.newPlace).length, 1);
    assert.strictEqual(t.scenes['pn-c1-8'], undefined);
    // a blank name makes nothing
    const blank = RS.reduce(fresh(), { id: 'c1-9', type: 'sceneNew', name: '   ' }, now());
    assert.deepStrictEqual(blank.scenes || {}, {});
    assert.deepStrictEqual(blank.improvised, []);
  });

  it('sceneDelete refuses a PC there', () => {
    let s = act(made(), { type: 'scenePc', key: KEY, pc: ADA, on: true });
    s = act(s, { type: 'sceneUp', key: KEY });
    s = act(s, { type: 'sceneDown', key: KEY });
    assert.strictEqual(s.positions[ADA].beat, KEY, 'Ada stands there');
    const say = asks(() => act(s, { type: 'sceneDelete', key: KEY }));
    assert.match(say, /PC stands there/);
    const t = act(s, { type: 'sceneDelete', key: KEY, confirmed: true });
    assert.strictEqual(t.scenes[KEY], undefined, 'confirmed: deleted');
    assert.strictEqual(t.positions[ADA], undefined, 'Ada is on no scene');
    assert.ok(!t.visited[KEY], 'and it is out of the record');
  });

  it('sceneDelete refuses a fight there', () => {
    let s = made();
    s = RS.reduce(s, { id: 'f1', type: 'fightStart', beat: null, scene: KEY, scenePrint: Stage.seenPrint(s, KEY), title: 'Mill', groups: [KEY], rows: [], thresholds: [] }, now());
    assert.ok(s.fight, 'a fight runs');
    assert.notStrictEqual(s.panels[KEY] && s.panels[KEY].open, true, 'not up: the fight is the guard here');
    const say = asks(() => act(s, { type: 'sceneDelete', key: KEY }));
    assert.match(say, /fight/);
    const t = act(s, { type: 'sceneDelete', key: KEY, confirmed: true });
    assert.strictEqual(t.scenes[KEY], undefined, 'confirmed: deleted');
    assert.strictEqual(t.fight, null, 'the fight ended');
  });

  it('sceneDelete leaves a fight running at another scene alone', () => {
    let s = RS.reduce(made(), { id: 'c1-8', type: 'sceneNew', name: 'The Ferry' }, now());
    s = RS.reduce(s, { id: 'f1', type: 'fightStart', beat: null, scene: 'pn-c1-8', scenePrint: Stage.seenPrint(s, 'pn-c1-8'), title: 'Ferry', groups: ['pn-c1-8'], rows: [], thresholds: [] }, now());
    assert.ok(s.fight, 'a fight runs at the ferry');
    const t = act(s, { type: 'sceneDelete', key: KEY });
    assert.strictEqual(t.scenes[KEY], undefined, 'the unused mill is gone');
    assert.ok(t.fight && t.fight.id === s.fight.id, 'the ferry fight still runs');
  });

  // one clock for a flick: up and down inside the grace time
  const at0 = Date.parse('2026-12-04T19:00:00.000Z');
  const sec = (n) => new Date(at0 + n * 1000).toISOString();
  const atT = (s, a, t) => RS.reduce(s, { id: `a${++n}`, ...a }, sec(t));

  it('sceneDelete refuses a scene up', () => {
    const s = atT(made(), { type: 'sceneUp', key: KEY }, 0);
    const say = asks(() => atT(s, { type: 'sceneDelete', key: KEY }, 1));
    assert.match(say, /players' screen/);
    const gone = atT(s, { type: 'sceneDelete', key: KEY, confirmed: true }, 1);
    assert.strictEqual(gone.scenes[KEY], undefined, 'confirmed: deleted');
    assert.ok(!(gone.panels[KEY] && gone.panels[KEY].open), 'and it is down');
    assert.ok(!(gone.upTimes && gone.upTimes[KEY]), 'nor counted as up');
    // taken down inside the grace time (a flick), it goes
    const t = atT(atT(s, { type: 'sceneDown', key: KEY }, 2), { type: 'sceneDelete', key: KEY }, 3);
    assert.strictEqual(t.scenes[KEY], undefined);
    assert.strictEqual(t.panels[KEY], undefined, 'its panel entry goes too');
  });

  // off means off (review I2): the players' own rule, show.js panelUpNow, not the panel's `open` alone
  it('sceneDelete: a panel All off or hidden is not up; a visible one is', () => {
    let s = atT(made(), { type: 'sceneUp', key: KEY }, 0);
    s = atT(s, { type: 'panelPart', group: KEY, part: 'all', on: false }, 1);
    assert.strictEqual(s.panels[KEY].open, true, 'still open, but All off');
    const t = atT(s, { type: 'sceneDelete', key: KEY }, 2);
    assert.strictEqual(t.scenes[KEY], undefined, 'All off: deleted');
    let h = atT(made(), { type: 'sceneUp', key: KEY }, 0);
    h = atT(h, { type: 'hideBeat', group: KEY }, 1);
    assert.strictEqual(atT(h, { type: 'sceneDelete', key: KEY }, 2).scenes[KEY], undefined, 'hidden: deleted');
    const v = atT(made(), { type: 'sceneUp', key: KEY }, 0);
    assert.match(asks(() => atT(v, { type: 'sceneDelete', key: KEY }, 1)), /players' screen/, 'visible: asks');
  });

  // a scene played tonight stays in the record (review I1)
  it('sceneDelete refuses a scene the party has been at tonight', () => {
    const been = /The party has been there tonight: it comes out of the record/;
    // up past the grace time, then down
    let s = atT(made(), { type: 'sceneUp', key: KEY }, 0);
    s = atT(s, { type: 'sceneDown', key: KEY }, 10);
    assert.match(refused(() => atT(s, { type: 'sceneDelete', key: KEY }, 11)), been);
    // the vault's grace time, as the page sends it: 3 s up is play under a 1 s grace, a flick under the default 5 s
    let g = atT(made(), { type: 'sceneUp', key: KEY }, 0);
    g = atT(g, { type: 'sceneDown', key: KEY }, 3);
    assert.match(refused(() => atT(g, { type: 'sceneDelete', key: KEY, graceMs: 1000 }, 4)), been);
    assert.strictEqual(atT(g, { type: 'sceneDelete', key: KEY }, 4).scenes[KEY], undefined);
    // clamped to the setting's range, 0 to 60 s: a grace of 1e12 ms is 60 s, so 70 s up is played
    let c = atT(made(), { type: 'sceneUp', key: KEY }, 0);
    c = atT(c, { type: 'sceneDown', key: KEY }, 70);
    assert.match(refused(() => atT(c, { type: 'sceneDelete', key: KEY, graceMs: 1e12 }, 71)), been);
    // a PC stood there and left
    let v = atT(made(), { type: 'move', pc: ADA, to: { beat: KEY, spot: null, title: 'The Old Mill' } }, 0);
    v = atT(v, { type: 'move', pc: ADA, to: 'off' }, 10);
    assert.ok(v.visited[KEY]);
    assert.match(refused(() => atT(v, { type: 'sceneDelete', key: KEY }, 11)), been);
    // placed and moved on inside the grace time is setting up, not play (#1024)
    let r = atT(made(), { type: 'move', pc: ADA, to: { beat: KEY, spot: null, title: 'The Old Mill' } }, 0);
    r = atT(r, { type: 'move', pc: ADA, to: 'off' }, 1);
    assert.strictEqual(atT(r, { type: 'sceneDelete', key: KEY }, 2).scenes[KEY], undefined);
    // a fight ran there and ended
    let f = made();
    f.fights = [{ id: 'old', scene: KEY, beat: null, rows: [] }];
    assert.match(refused(() => atT(f, { type: 'sceneDelete', key: KEY }, 2)), been);
    // every one of them asks, and goes once confirmed: the visit leaves the record
    for (const x of [s, c, v, f]) assert.ok(asks(() => atT(x, { type: 'sceneDelete', key: KEY }, 80)));
    const vv = atT(v, { type: 'sceneDelete', key: KEY, confirmed: true }, 2);
    assert.strictEqual(vv.scenes[KEY], undefined);
    assert.ok(!vv.visited[KEY], 'visit gone from the record');
    assert.strictEqual(atT(s, { type: 'sceneDelete', key: KEY, confirmed: true }, 11).scenes[KEY], undefined);
  });

  // CodeRabbit (#1040): a move queued while the server was stopped keeps its own time for the record, but its stay starts
  // when the server received it, so the gap is no stay
  it('a queued move starts the stay at the server\'s receipt time, a live one at its own', () => {
    const own = new Date(T0 + 3000).toISOString();
    const got = new Date(T0 + 86400000).toISOString();
    const to = { beat: KEY, spot: null, title: 'The Old Mill' };
    const s = RS.reduce(made(), { id: 'q1', type: 'move', pc: ADA, to }, own, got);
    assert.strictEqual(s.visited[KEY].at, own, 'the narrative record keeps the action\'s own time');
    assert.strictEqual(s.visited[KEY].now[ADA].since, got);
    const off = RS.reduce(s, { id: 'q2', type: 'move', pc: ADA, to: 'off' }, new Date(T0 + 86401000).toISOString(), new Date(T0 + 86401000).toISOString());
    assert.strictEqual(off.visited[KEY].stood[KEY], 1000, 'one second stood, not a day');
    // live: at is the receipt, and a stay past the grace counts
    const l = RS.reduce(made(), { id: 'l1', type: 'move', pc: ADA, to }, own, own);
    const l2 = RS.reduce(l, { id: 'l2', type: 'move', pc: ADA, to: 'off' }, new Date(T0 + 13000).toISOString(), new Date(T0 + 13000).toISOString());
    assert.strictEqual(l2.visited[KEY].stood[KEY], 10000);
    assert.ok(Show.visitCounted(l2, KEY, new Date(T0 + 14000).toISOString(), 5000));
  });

  it('a queued group move or scene put up also starts the stay at the receipt time (CodeRabbit, #1040)', () => {
    const own = new Date(T0 + 3000).toISOString();
    const got = new Date(T0 + 86400000).toISOString();
    const g = RS.reduce(made(), { id: 'g1', type: 'moveGroup', pcs: [ADA], to: { beat: KEY, spot: null, title: 'The Old Mill' } }, own, got);
    assert.strictEqual(g.visited[KEY].now[ADA].since, got, 'a group move');
    let p = act(made(), { type: 'scenePc', key: KEY, pc: ADA, on: true });
    p = RS.reduce(p, { id: 'u1', type: 'sceneUp', key: KEY }, own, got);
    assert.strictEqual(p.visited[KEY].now[ADA].since, got, 'a scene put up with a PC planned there');
  });

  it('sceneDelete refuses a fight with the scene behind a panel or a row in its group', () => {
    for (const fight of [{ backdrop: { place: KEY } }, { backdrop: { group: KEY } }, { rows: [{ group: KEY, note: GILT }] }]) {
      const s = made();
      s.fight = { id: 'f', beat: 'b-else', scene: 'b-else', groups: ['b-else'], rows: [], ...fight };
      assert.match(asks(() => act(s, { type: 'sceneDelete', key: KEY })), /fight/, JSON.stringify(fight));
    }
  });

  it('sceneDelete on a scene with PCs only planned there deletes it and they are on no scene', () => {
    let s = act(made(), { type: 'scenePc', key: KEY, pc: ADA, on: true });
    s = act(s, { type: 'scenePc', key: KEY, pc: BEN, on: true });
    s = act(s, { type: 'jot', beat: KEY, spot: null, text: 'mill wheel creaks' });
    s = act(s, { type: 'sceneDelete', key: KEY });
    assert.strictEqual(s.scenes[KEY], undefined, 'the scene');
    assert.ok(!s.improvised.some((i) => i.key === KEY), 'its place entry');
    assert.ok(!s.events.some((e) => e.beat === KEY), 'and its Log line');
    assert.strictEqual(s.positions[ADA], undefined);
    assert.strictEqual(s.positions[BEN], undefined);
    assert.ok(!Object.values(s.scenes).some((c) => c.pcs.includes(ADA) || c.pcs.includes(BEN)), 'planned nowhere');
    // a scene made with + on a place (`t-`) and one Task 8 makes (`tm-`) go the same way
    for (const key of ['t-c1-3', 'tm-x1']) {
      let u = act(fresh(), { type: 'improvise', key, title: 'Gate', place: GATE, quiet: true });
      u = act(u, { type: 'sceneSeed', key, made: 'table', place: GATE });
      u = act(u, { type: 'sceneDelete', key });
      assert.strictEqual(u.scenes[key], undefined, key);
      assert.ok(!u.improvised.some((i) => i.key === key), key);
    }
  });

  it('sceneDelete refuses a prep scene', () => {
    const s = act(fresh(), { type: 'sceneSeed', key: SPOT1, made: 'prep', people: [GILT] });
    const say = refused(() => act(s, { type: 'sceneDelete', key: SPOT1 }));
    assert.match(say, /made at the table/);
    assert.throws(() => act(s, { type: 'sceneDelete', key: SPOT1, confirmed: true }), 'a prep scene is never deleted, confirmed or not');
    // a key with no scene at all is refused too, and a refused delete changes nothing
    refused(() => act(fresh(), { type: 'sceneDelete', key: 'pn-none' }));
  });

  it('a companion left there alone does not keep it (#982, as unplace)', () => {
    let s = act(made(), { type: 'move', pc: GILT, to: { beat: KEY, spot: null, title: 'The Old Mill' }, companion: true });
    s = act(s, { type: 'sceneDelete', key: KEY });
    assert.strictEqual(s.scenes[KEY], undefined);
    assert.strictEqual(s.positions[GILT], undefined);
  });
});

// Codex review: a paused fight's PC planned for a scene that is down (the crew chip, or a second tab's queued scenePc) is
// never moved when the scene goes up: the reducer leaves anyone ticked into the fight where they stand.
describe('putting a scene up never moves a PC the fight holds', () => {
  const FMx = require('../lib/run-sheet/web/fight-math');
  const StageX = require('../lib/run-sheet/web/stage-state');
  const fightAt = (s, key) => {
    const id = `f${++n}`;
    const b = FMx.rowsForFight({ model, derived: RS.derive(model, s), state: s, beatKey: null, at: key, idBase: id });
    for (const r of b.rows) if (r.kind === 'pc') r.in = true; // as the Stage's Fight ticks whoever stands there
    return RS.reduce(s, { id, type: 'fightStart', beat: null, scene: key, scenePrint: StageX.seenPrint(s, key), title: 'Fire', groups: [key], rows: b.rows, thresholds: [] }, now());
  };
  for (const paused of [true, false]) {
    it(paused ? 'paused' : 'running', () => {
      let s = act(fresh(), { type: 'move', pc: ADA, to: { beat: HUB.key, spot: SPOT1, title: HUB.title } });
      s = act(s, { type: 'move', pc: BEN, to: { beat: HUB.key, spot: SPOT1, title: HUB.title } });
      s = fightAt(s, SPOT1);
      assert.ok(s.fight.rows.some((r) => r.kind === 'pc' && r.note === ADA && r.in), 'Ada fights');
      // Ben is ticked out of the fight: he may go
      s = act(s, { type: 'fightTick', fight: s.fight.id, row: s.fight.rows.find((r) => r.note === BEN).id, in: false });
      if (paused) s = act(s, { type: 'fightPause', on: true });
      s = act(s, { type: 'scenePc', key: SPOT2, pc: ADA, on: true });
      s = act(s, { type: 'scenePc', key: SPOT2, pc: BEN, on: true });
      s = act(s, { type: 'sceneUp', key: SPOT2 });
      assert.equal(s.positions[ADA].spot, SPOT1, 'Ada stays in the fight\'s place');
      assert.equal(s.positions[BEN].spot, SPOT2, 'Ben, out of the fight, goes');
      assert.deepEqual(s.scenes[SPOT2].pcs, [], 'the plan is spent');
    });
  }
});

// CodeRabbit (PR #1014): a plan is for a scene that is down. A tab that missed the scene going up (a page cut off, its
// actions queued) has its plan refused with words for the GM, and the PC never sits in a spent plan.
describe('a PC plan for a scene already up', () => {
  it('is refused with words; taking a PC off still works', () => {
    let s = act(fresh(), { type: 'scenePc', key: SPOT2, pc: BEN, on: true });
    s = act(s, { type: 'sceneUp', key: SPOT2 });
    assert.throws(() => act(s, { type: 'scenePc', key: SPOT2, pc: ADA, on: true }), (e) => /crew/.test(e.say));
    s = act(s, { type: 'scenePc', key: SPOT2, pc: ADA, on: false });
    assert.deepEqual(s.scenes[SPOT2].pcs, []);
  });
  it('a panel left open but All off is not up: the plan is taken', () => {
    let s = act(fresh(), { type: 'sceneUp', key: SPOT2 });
    s = JSON.parse(JSON.stringify(s));
    s.panels[SPOT2].allOff = true;
    s = act(s, { type: 'scenePc', key: SPOT2, pc: ADA, on: true });
    assert.deepEqual(s.scenes[SPOT2].pcs, [ADA]);
  });
});

// CodeRabbit (PR #1014): one pending scene per PC. Two tabs planning one PC for two scenes that are down leave the PC
// planned for the later one only, so putting both up never moves them twice.
describe('a PC is planned for one scene at a time', () => {
  it('a new plan takes the PC off the other pending plans', () => {
    let s = act(fresh(), { type: 'scenePc', key: SPOT1, pc: ADA, on: true });
    s = act(s, { type: 'scenePc', key: SPOT1, pc: BEN, on: true });
    s = act(s, { type: 'scenePc', key: SPOT2, pc: ADA, on: true });
    assert.deepEqual(s.scenes[SPOT1].pcs, [BEN]);
    assert.deepEqual(s.scenes[SPOT2].pcs, [ADA]);
  });
});

// #1097: a scene's copy follows its note where the GM never chose otherwise
describe('followNotes', () => {
  const ST = require('../lib/run-sheet/web/stage-state');
  const K = 'b-duel';
  const PIC = '_attachments/images/scene-duel.png';
  const note = (over = {}) => ({ key: K, made: 'prep', people: [{ note: GILT }], hidden: [], things: [], maps: [], handouts: [], backdrop: '', pictureOff: false, place: GATE, ...over });
  const seeded = () => act(fresh(), { type: 'sceneSeed', key: K, made: 'prep', people: [GILT], hidden: [], things: [], backdrop: null, place: GATE });

  it('an untouched copy takes the note again: its picture and its people', () => {
    const s = ST.followNotes(seeded(), [note({ backdrop: PIC, people: [{ note: QUIET }] })]);
    assert.equal(s.scenes[K].backdrop, PIC);
    assert.deepEqual(s.scenes[K].people, [QUIET]);
    // and once more changes nothing
    assert.equal(ST.followNotes(s, [note({ backdrop: PIC, people: [{ note: QUIET }] })]), s);
  });

  it('a scene the GM edited keeps its people but takes the note\'s picture', () => {
    const s0 = act(seeded(), { type: 'sceneAdd', key: K, note: QUIET, kind: 'person' });
    const s = ST.followNotes(s0, [note({ backdrop: PIC })]);
    assert.deepEqual(s.scenes[K].people, [GILT, QUIET]);
    assert.equal(s.scenes[K].backdrop, PIC);
  });

  it('a picture the GM chose, or No picture, stays', () => {
    const picked = act(seeded(), { type: 'sceneBackdrop', key: K, note: 'Locations/Elsewhere.md' });
    assert.equal(ST.followNotes(picked, [note({ backdrop: PIC })]), picked);
    const off = act(seeded(), { type: 'scenePictureOff', key: K, off: true });
    assert.equal(ST.followNotes(off, [note({ backdrop: PIC })]), off);
  });

  it('a scene up: its copy takes the note\'s picture, the players\' panel never changes (a reload mid-scene)', () => {
    let s0 = act(fresh(), { type: 'sceneUp', key: K, made: 'prep', people: [GILT], place: GATE });
    delete s0.scenes[K].seedRev; // a copy from before this rule
    const s = ST.followNotes(s0, [note({ backdrop: PIC })]);
    assert.equal(s.scenes[K].backdrop, PIC);
    assert.deepEqual(s.panels, s0.panels);
  });

  it('a picture followed while up never stops the roster following later (Codex 1)', () => {
    let s = seeded();
    s = act(s, { type: 'sceneUp', key: K, made: 'prep', place: GATE });
    s = ST.followNotes(s, [note({ backdrop: PIC })]);
    s = act(s, { type: 'sceneDown', key: K });
    // the note now holds the Quiet Dead hidden: the roster takes it, so it comes up hidden
    s = ST.followNotes(s, [note({ backdrop: PIC, people: [{ note: GILT }, { note: QUIET }], hidden: [QUIET] })]);
    assert.ok(s.scenes[K].hidden.includes(QUIET), JSON.stringify(s.scenes[K]));
    s = act(s, { type: 'sceneUp', key: K, made: 'prep', place: GATE });
    assert.ok(!(s.panels[K].people || []).includes(QUIET), 'never on the players\' panel');
  });

  it('Back to the place is the GM\'s choice too (Codex 3)', () => {
    let s = act(seeded(), { type: 'scenePictureOff', key: K, off: true });
    s = act(s, { type: 'scenePictureOff', key: K, off: false });
    const after = ST.followNotes(s, [note({ backdrop: PIC })]);
    assert.equal(after.scenes[K].backdrop || null, null);
  });

  it('a person new to the roster brings the note\'s count; a count the GM set stays (Codex 7)', () => {
    // a count is no roster change: the scene still follows its note
    let s = act(seeded(), { type: 'sceneCount', key: K, note: GILT, n: 4, made: 'prep' });
    s = ST.followNotes(s, [note({ people: [{ note: GILT, count: 2 }, { note: QUIET, count: 3 }] })]);
    assert.equal(s.scenes[K].counts[QUIET], 3);
    assert.equal(s.scenes[K].counts[GILT], 4);
    // taken out of the note and put back with another count: the note's new count, not the old one (Codex round 2)
    s = ST.followNotes(s, [note({ people: [{ note: GILT, count: 2 }] })]);
    assert.equal(s.scenes[K].counts[QUIET], undefined);
    s = ST.followNotes(s, [note({ people: [{ note: GILT, count: 2 }, { note: QUIET, count: 5 }] })]);
    assert.equal(s.scenes[K].counts[QUIET], 5);
  });

  it('a copy saved before this rule that still matches its note takes the mark and follows; its own picture stays (CodeRabbit)', () => {
    let s = seeded();
    delete s.scenes[K].seedRev;
    s.scenes[K].backdrop = 'Locations/Elsewhere.md'; // picked on an older version, with no mark
    s = ST.followNotes(s, [note()]);
    assert.ok(s.scenes[K].seedRev);
    assert.equal(s.scenes[K].pictureBy, 'gm');
    s = ST.followNotes(s, [note({ backdrop: PIC, people: [{ note: GILT }, { note: QUIET }], hidden: [QUIET] })]);
    assert.ok(s.scenes[K].hidden.includes(QUIET));
    assert.equal(s.scenes[K].backdrop, 'Locations/Elsewhere.md');
  });

  it('a place taken out of the note goes from the copy and a carried-over scene\'s players\' place (CodeRabbit)', () => {
    const SN = 'sn-duel';
    const nn = (over) => [{ ...note(over), key: SN }];
    let s = act(fresh(), { type: 'sceneSeed', key: SN, made: 'prep', people: [GILT], hidden: [], things: [], backdrop: null, place: GATE });
    s.improvised = [{ key: SN, title: 'Duel', place: GATE }];
    s = ST.followNotes(s, nn({ place: null }));
    assert.equal(s.scenes[SN].place, null);
    assert.equal(s.improvised[0].place, undefined);
    s = ST.followNotes(s, nn({ place: 'Locations/Landing.md' }));
    assert.equal(s.improvised[0].place, 'Locations/Landing.md');
    // a PC standing there: the players see that beat, so its place waits for the next ▶ (CodeRabbit)
    s.positions = { [ADA]: { beat: SN } };
    s = ST.followNotes(s, nn({ place: 'Locations/Elsewhere.md' }));
    assert.equal(s.scenes[SN].place, 'Locations/Elsewhere.md');
    assert.equal(s.improvised[0].place, 'Locations/Landing.md');
    // the next ▶ is the reveal: the players' place takes the scene's then (CodeRabbit)
    s = act(s, { type: 'sceneUp', key: SN, made: 'prep' });
    assert.equal(s.improvised.find((i) => i.key === SN).place, 'Locations/Elsewhere.md');
  });

  it('a scene made at the table is never touched', () => {
    const t = act(fresh(), { type: 'sceneSeed', key: K, made: 'table', people: [GILT] });
    assert.equal(ST.followNotes(t, [note({ backdrop: PIC })]), t);
  });
});
