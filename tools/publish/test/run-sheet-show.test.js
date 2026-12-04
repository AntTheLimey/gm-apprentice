'use strict';
// Showing things to the players (plan 5b Task 6): show.js's groups and its handlers, through state.js's one
// `reduce`. What the players' window gets from this is run-sheet-players.test.js.
const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { readRunSheet } = require('../lib/run-sheet/read');
const RS = require('../lib/run-sheet/web/state');
const M = require('../lib/run-sheet/web/fight-math');
const Show = require('../lib/run-sheet/web/show');

const FIXTURE = path.join(__dirname, 'fixtures', 'run-sheet-players');
const PLAN = 'Chapters/Chapter 1/Sessions/Session 03/Session 03 - Next - Plan.md';
const ADA = 'Characters/PCs/Ada Moss.md';
const BEN = 'Characters/PCs/Ben Hart.md';
const GILT = 'Characters/NPCs/Masked Gilt.md';
const QUIET = 'Characters/NPCs/Quiet Dead.md';
const GATE = 'Locations/The Gate.md';
const model = readRunSheet(FIXTURE, PLAN, { party: [ADA, BEN] });
const FIGHT = model.beats.find((b) => b.title === 'Ashfall Reckoning');
const HUB = model.beats.find((b) => b.spots.length > 1);
const [SPOT1, SPOT2] = HUB.spots.map((s) => s.key);

let n = 0;
const T0 = Date.parse('2026-11-20T19:00:00.000Z');
const now = () => new Date(T0 + (++n) * 60000).toISOString();
const fresh = () => RS.emptyState({ stateId: 's', session: 'x', plan: PLAN });
const act = (s, a) => RS.reduce(s, { id: `a${++n}`, ...a }, now());
const move = (s, pc, beat, spot) => act(s, { type: 'move', pc, to: { beat: beat.key, spot: spot || null, title: beat.title } });
const fightAt = (s, beat) => {
  const id = `f${++n}`;
  const b = M.rowsForFight({ model, derived: RS.derive(model, s), state: s, beatKey: beat.key, idBase: id });
  return RS.reduce(s, { id, type: 'fightStart', beat: beat.key, title: beat.title, groups: b.groups, rows: b.rows, thresholds: b.thresholds }, now());
};

describe('showing things to the players', () => {
  it('groups follow the run order; hub spots are separate groups; off-screen has none', () => {
    let s = move(fresh(), ADA, HUB, SPOT2);
    s = move(s, BEN, FIGHT);
    assert.deepEqual(Show.groupsOf(model, s), [
      { key: FIGHT.key, beat: FIGHT.key, spot: null, pcs: [BEN] },
      { key: SPOT2, beat: HUB.key, spot: SPOT2, pcs: [ADA] },
    ]);
    s = move(s, BEN, HUB, SPOT1);
    assert.deepEqual(Show.groupsOf(model, s).map((g) => [g.key, g.pcs]), [[SPOT1, [BEN]], [SPOT2, [ADA]]], 'spot order, not PC order');
    s = move(s, BEN, HUB, SPOT2);
    assert.deepEqual(Show.groupsOf(model, s).map((g) => [g.key, g.pcs]), [[SPOT2, [ADA, BEN]]]);
    s = act(s, { type: 'move', pc: BEN, to: 'off' });
    assert.deepEqual(Show.groupsOf(model, s).map((g) => g.pcs), [[ADA]]);
    assert.deepEqual(Show.groupsOf(model, fresh()), [], 'unplaced PCs make no group');
    // an improvised beat follows the Plan's beats
    let t = act(fresh(), { type: 'improvise', title: 'Roadside' });
    const key = t.improvised[0].key;
    t = act(t, { type: 'move', pc: ADA, to: { beat: key, spot: null, title: 'Roadside' } });
    t = move(t, BEN, FIGHT);
    assert.deepEqual(Show.groupsOf(model, t).map((g) => g.key), [FIGHT.key, key]);
    // a beat the Plan lost makes no group
    t = act(t, { type: 'move', pc: ADA, to: { beat: 'b-gone', spot: null, title: 'Gone' } });
    assert.deepEqual(Show.groupsOf(model, t).map((g) => g.key), [FIGHT.key]);
  });

  it('show puts a person on the group\'s panel and marks them seen in the fight', () => {
    let s = fightAt(move(fresh(), BEN, FIGHT), FIGHT);
    const gilt = () => s.fight.rows.find((r) => r.note === GILT);
    assert.equal(gilt().seen, false);
    s = act(s, { type: 'show', group: FIGHT.key, note: GILT, on: true });
    assert.deepEqual(s.panels[FIGHT.key].people, [GILT]);
    assert.ok(s.shownEver[GILT]);
    assert.equal(gilt().seen, true);
    s = act(s, { type: 'show', group: FIGHT.key, note: GILT, on: true });
    assert.deepEqual(s.panels[FIGHT.key].people, [GILT], 'once');
    s = act(s, { type: 'show', group: FIGHT.key, note: GILT, on: false });
    assert.deepEqual(s.panels[FIGHT.key].people, []);
    assert.equal(gilt().seen, true, 'taken off, still seen');
    assert.ok(s.shownEver[GILT]);
  });

  it('showBeat puts up the beat\'s people with notes and its place', () => {
    let s = act(fresh(), { type: 'show', group: FIGHT.key, note: QUIET, on: true });
    s = act(s, { type: 'showBeat', group: FIGHT.key, people: [GILT, QUIET], place: GATE });
    assert.deepEqual(s.panels[FIGHT.key].people, [QUIET, GILT]);
    assert.equal(s.panels[FIGHT.key].backdrop, GATE);
    assert.ok(s.shownEver[GILT] && s.shownEver[QUIET]);
  });

  it('place off and back; a backdrop and back to the default', () => {
    let s = act(fresh(), { type: 'placeOff', group: SPOT1, on: true });
    assert.deepEqual(s.panels[SPOT1], { people: [], backdrop: null, placeOff: true });
    s = act(s, { type: 'placeOff', group: SPOT1, on: false });
    assert.equal(s.panels[SPOT1].placeOff, false);
    s = act(s, { type: 'backdrop', group: SPOT1, note: GATE });
    assert.equal(s.panels[SPOT1].backdrop, GATE);
    s = act(s, { type: 'backdrop', group: SPOT1, note: null });
    assert.equal(s.panels[SPOT1].backdrop, null);
  });

  it('an action naming no group changes nothing', () => {
    const s = fresh();
    for (const a of [{ type: 'show', note: GILT, on: true }, { type: 'showBeat', people: [GILT] }, { type: 'backdrop', note: GATE }, { type: 'placeOff', on: true }]) {
      assert.deepEqual(act(s, a).panels, {});
    }
  });

  // #914: a place up on the players' screen by itself, beside the panels already there
  it('an opened panel shows with nobody there, in run order, beside the others; PCs who arrive join it', () => {
    const { forPlayers } = require('../lib/run-sheet/players');
    let s = move(fresh(), ADA, HUB, SPOT2);
    s = act(s, { type: 'openPanel', group: FIGHT.key });
    assert.deepEqual(Show.groupsOf(model, s).map((g) => g.key), [SPOT2], 'the groups of PCs alone, as before');
    const all = Show.groupsOf(model, s, { open: true });
    const idx = (k) => model.beats.findIndex((b) => b.key === k || (b.spots || []).some((x) => x.key === k));
    assert.deepEqual(all.map((g) => g.key), [SPOT2, FIGHT.key].sort((a, b) => idx(a) - idx(b)));
    assert.deepEqual(all.find((g) => g.key === FIGHT.key).pcs, []);
    const v = forPlayers(model, s, {});
    assert.equal(v.panels.length, 2, 'two panels: Ada\'s and the opened place');
    assert.equal(v.layout, 'n2');
    s = move(s, BEN, FIGHT);
    assert.deepEqual(Show.groupsOf(model, s, { open: true }).find((g) => g.key === FIGHT.key).pcs, [BEN], 'Ben joins it, one panel');
    assert.equal(forPlayers(model, s, {}).panels.length, 2);
  });

  // Session 17 changed this on purpose: a panel PCs stand at comes off the players' screen too, emptied (Ant: "If the
  // panel is removed, everything on it is removed too")
  it('closePanel takes a panel off, with PCs there too and everything on it; never while the fight shows on it', () => {
    let s = act(move(fresh(), ADA, HUB, SPOT2), { type: 'openPanel', group: FIGHT.key });
    s = act(s, { type: 'show', group: FIGHT.key, note: GILT, on: true });
    let t = act(s, { type: 'closePanel', group: FIGHT.key });
    assert.equal(t.panels[FIGHT.key], undefined, 'gone with its people');
    assert.equal(Show.groupsOf(model, t, { open: true }).length, 1);
    t = act(move(s, BEN, FIGHT), { type: 'closePanel', group: FIGHT.key });
    assert.equal(t.panels[FIGHT.key].hidden, true, 'Ben stands there: the panel comes off all the same');
    assert.deepEqual(t.panels[FIGHT.key].people, [], 'and its people with it');
    t = fightAt(s, FIGHT);
    const f = RS.reduce(t, { id: `a${++n}`, type: 'fightJoin', fight: t.fight.id, rows: [], tick: [], groups: [FIGHT.key] }, now());
    const u = act(f, { type: 'closePanel', group: FIGHT.key });
    assert.equal(u.panels[FIGHT.key].open, true, 'the fight shows on it: it stays');
  });

  it('panelPart (Ant, 2026-12-02): PCs, NPCs or All off on a panel hide that part from the players and keep it; on puts it back', () => {
    const { forPlayers } = require('../lib/run-sheet/players');
    const view = (st) => forPlayers(model, st, { picId: () => 'id' });
    let s = act(move(move(fresh(), ADA, FIGHT), BEN, FIGHT), { type: 'show', group: FIGHT.key, note: GILT, on: true });
    const panel = (st) => view(st).panels.find((p) => p.pcs.length || p.people.length || p.backdrop);
    assert.equal(panel(s).pcs.length, 2);
    assert.equal(panel(s).people.length, 1);
    s = act(s, { type: 'panelPart', group: FIGHT.key, part: 'pcs', on: false });
    assert.equal(s.panels[FIGHT.key].pcsOff, true);
    assert.deepEqual(view(s).panels[0].pcs, [], 'the PCs\' faces leave the panel');
    assert.equal(view(s).panels[0].people.length, 1, 'the NPC stays');
    s = act(s, { type: 'panelPart', group: FIGHT.key, part: 'npcs', on: false });
    assert.deepEqual(view(s).panels[0].people, [], 'the NPCs leave too');
    assert.deepEqual(s.panels[FIGHT.key].people, [GILT], 'what was Shown is kept');
    s = act(s, { type: 'panelPart', group: FIGHT.key, part: 'pcs', on: true });
    s = act(s, { type: 'panelPart', group: FIGHT.key, part: 'npcs', on: true });
    assert.equal(view(s).panels[0].pcs.length, 2, 'back as it was');
    assert.equal(view(s).panels[0].people.length, 1);
    s = act(s, { type: 'panelPart', group: FIGHT.key, part: 'all', on: false });
    assert.equal(view(s).panels.length, 0, 'All off: the panel is off the players\' screen');
    assert.equal(Show.groupsOf(model, s, { open: true }).length, 1, 'the GM page still lists it');
    s = act(s, { type: 'panelPart', group: FIGHT.key, part: 'all', on: true });
    assert.equal(view(s).panels[0].pcs.length, 2, 'All on: everything back');
    assert.equal(view(s).panels[0].people.length, 1);
    // nonsense changes nothing
    assert.deepEqual(act(s, { type: 'panelPart', group: FIGHT.key, part: 'maps', on: false }).panels, s.panels);
    assert.deepEqual(act(s, { type: 'panelPart', part: 'pcs', on: false }).panels, s.panels);
  });

  it('panelPart reviews: All off is hidden to both pages; a Show or a PC moving in brings it back; the last PC leaving resets the switches; Hide and ✕ start afresh', () => {
    const { forPlayers } = require('../lib/run-sheet/players');
    const view = (st) => forPlayers(model, st, { picId: () => 'id' });
    let s = move(fresh(), ADA, FIGHT);
    s = act(s, { type: 'panelPart', group: FIGHT.key, part: 'all', on: false });
    assert.equal(Show.groupsOf(model, s, { open: true })[0].hidden, true, 'the GM page reads All off as off, as the players\' view does');
    // a person Shown brings the panel back with its NPCs on: what the GM reveals, the players see
    s = act(s, { type: 'panelPart', group: FIGHT.key, part: 'npcs', on: false });
    let t = act(s, { type: 'show', group: FIGHT.key, note: GILT, on: true });
    assert.equal(t.panels[FIGHT.key].allOff, undefined);
    assert.equal(t.panels[FIGHT.key].npcsOff, undefined);
    assert.equal(view(t).panels[0].people.length, 1);
    // a picture or place Shown, or the panel opened, brings it back too
    assert.equal(act(s, { type: 'backdrop', group: FIGHT.key, note: GATE }).panels[FIGHT.key].allOff, undefined);
    assert.equal(act(s, { type: 'openPanel', group: FIGHT.key }).panels[FIGHT.key].allOff, undefined);
    // a PC moving in brings an All-off panel back
    t = act(s, { type: 'panelPart', group: FIGHT.key, part: 'pcs', on: false });
    t = move(t, BEN, FIGHT);
    assert.equal(t.panels[FIGHT.key].allOff, undefined);
    assert.equal(t.panels[FIGHT.key].pcsOff, true, 'PCs off stays while the scene is played');
    // the last PC leaving (moved on, or unplaced) resets the switches
    t = move(move(t, ADA, HUB, SPOT1), BEN, HUB, SPOT1);
    assert.equal(t.panels[FIGHT.key].pcsOff, undefined);
    t = act(move(fresh(), ADA, FIGHT), { type: 'panelPart', group: FIGHT.key, part: 'npcs', on: false });
    t = act(t, { type: 'move', pc: ADA, to: 'off' });
    assert.equal(t.panels[FIGHT.key].npcsOff, undefined);
    // Hide and ✕ start the panel afresh, switches and all
    t = act(move(fresh(), ADA, FIGHT), { type: 'panelPart', group: FIGHT.key, part: 'pcs', on: false });
    assert.equal(act(t, { type: 'hideBeat', group: FIGHT.key }).panels[FIGHT.key].pcsOff, undefined);
    assert.equal(act(t, { type: 'closePanel', group: FIGHT.key }).panels[FIGHT.key].pcsOff, undefined);
  });

  it('a PC placed by accident comes off the scene to Not placed yet (Ant, 2026-12-02)', () => {
    let s = move(move(fresh(), ADA, FIGHT), BEN, FIGHT);
    s = act(s, { type: 'move', pc: BEN, to: 'off' });
    assert.equal(s.positions[BEN], undefined, 'Ben is placed nowhere');
    assert.deepEqual(Show.groupsOf(model, s)[0].pcs, [ADA], 'Ada still stands there');
  });

  // CodeRabbit, #924: Show of a place puts its place back on a panel that Place on panel had turned off
  it('openPanel with a place clears Place on panel off; without one it leaves it', () => {
    let s = act(fresh(), { type: 'placeOff', group: FIGHT.key, on: true });
    assert.equal(act(s, { type: 'openPanel', group: FIGHT.key }).panels[FIGHT.key].placeOff, true);
    s = act(s, { type: 'openPanel', group: FIGHT.key, place: GATE });
    assert.equal(s.panels[FIGHT.key].placeOff, false);
    assert.ok(s.shownEver[GATE]);
  });

  it('a place typed tonight is not taken off while its panel is up by itself', () => {
    let s = act(fresh(), { type: 'moveGroup', pcs: [ADA], name: 'The Docks' });
    const key = s.improvised.find((i) => i.newPlace).key;
    s = act(s, { type: 'openPanel', group: key });
    s = move(s, ADA, FIGHT);
    let t = act(s, { type: 'unplace', key });
    assert.ok(t.improvised.some((i) => i.key === key), 'kept: it is on the players\' screen');
    t = act(act(s, { type: 'closePanel', group: key }), { type: 'unplace', key });
    assert.ok(!t.improvised.some((i) => i.key === key), 'off the screen, then taken back');
  });

  // #914, PRENTICE review 5: a hub spot's panel opens by the spot's key; a withheld place's panel goes up without its
  // name; a state saved before #914 (Fight here's place behind the focused panel) still reads
  it('a hub spot opens as its own panel by its key, beside a group at another spot', () => {
    const { forPlayers } = require('../lib/run-sheet/players');
    let s = move(fresh(), ADA, HUB, SPOT2);
    s = act(s, { type: 'openPanel', group: SPOT1 });
    assert.deepEqual(Show.groupsOf(model, s, { open: true }).map((g) => [g.key, g.spot, g.pcs.length]), [[SPOT1, SPOT1, 0], [SPOT2, SPOT2, 1]]);
    assert.equal(forPlayers(model, s, {}).panels.length, 2);
  });

  it('a withheld place up by itself shows no name', () => {
    const { forPlayers } = require('../lib/run-sheet/players');
    const HOUSE = 'Locations/The Gate House.md';
    const key = model.placeKeys[HOUSE];
    assert.ok(key, 'the reader keys every vault place');
    let s = act(fresh(), { type: 'improvise', key, title: 'The Gate House', place: HOUSE, quiet: true });
    s = act(s, { type: 'openPanel', group: key });
    const v = forPlayers(model, s, { withheldWords: model.withheldWords });
    assert.equal(v.panels.length, 1);
    assert.equal(v.panels[0].caption, null, 'withheld: no caption');
    assert.ok(!JSON.stringify(v).includes('Gate House'), 'its name is nowhere in the view');
  });

  it('a fight saved before #914, with its place behind the focused panel, still reads and ends', () => {
    const { forPlayers } = require('../lib/run-sheet/players');
    let s = move(fresh(), ADA, HUB, SPOT2);
    const id = `f${++n}`;
    const b = M.rowsForFight({ model, derived: RS.derive(model, s), state: s, beatKey: FIGHT.key, idBase: id });
    s = RS.reduce(s, { id, type: 'fightStart', beat: FIGHT.key, title: FIGHT.title, groups: b.groups, rows: b.rows, thresholds: b.thresholds, backdrop: { group: SPOT2, place: GATE } }, now());
    assert.equal(s.panels[SPOT2].backdrop, GATE);
    const v = forPlayers(model, s, {});
    assert.equal(v.panels.length, 1, 'no panel of its own: the old way');
    assert.equal(v.panels[0].caption, 'The Gate');
    s = RS.reduce(s, { id: `a${++n}`, type: 'fightEnd', fight: s.fight.id }, now());
    assert.equal(s.fight, null);
    assert.equal(s.panels[SPOT2].backdrop, null, 'End fight takes the place back off');
  });

  // #913: a person Shown with `move` leaves the other panels; without it (the Plan sheet's Show) they stay
  it('show with move takes the person off the other panels; plain show leaves them', () => {
    let s = act(move(fresh(), ADA, HUB, SPOT2), { type: 'openPanel', group: FIGHT.key });
    s = act(s, { type: 'show', group: SPOT2, note: GILT, on: true });
    const plain = act(s, { type: 'show', group: FIGHT.key, note: GILT, on: true });
    assert.deepEqual([plain.panels[SPOT2].people, plain.panels[FIGHT.key].people], [[GILT], [GILT]]);
    const moved = act(s, { type: 'show', group: FIGHT.key, note: GILT, on: true, move: true });
    assert.deepEqual([moved.panels[SPOT2].people, moved.panels[FIGHT.key].people], [[], [GILT]]);
  });

  it('addPlace makes a place typed tonight with nobody there, once a name; its panel opens beside the others', () => {
    const { forPlayers } = require('../lib/run-sheet/players');
    let s = act(move(fresh(), ADA, HUB, SPOT2), { type: 'addPlace', name: 'The  Docks', id: 'x-1' });
    s = act(s, { type: 'addPlace', name: 'the docks', id: 'x-2' });
    assert.deepEqual(s.improvised.filter((i) => i.newPlace).map((i) => [i.key, i.title]), [['pn-x-1', 'The Docks']], 'one place a name');
    assert.ok(s.events.some((e) => e.text === 'The Docks (a new place).'));
    s = act(s, { type: 'openPanel', group: 'pn-x-1' });
    const v = forPlayers(model, s, {});
    assert.equal(v.panels.length, 2);
    assert.ok(v.panels.some((pn) => pn.caption === 'The Docks' && !pn.pcs.length));
    s = act(s, { type: 'moveGroup', pcs: [BEN], name: 'the Docks' });
    assert.equal(s.positions[BEN].beat, 'pn-x-1', 'Move them to the name is that place');
  });

  // #925: the night's pins, in the order pinned, once each; an old state with none takes one
  it('pin adds a note once, in order; unpin takes it off; a state with no pins takes one', () => {
    let s = act(fresh(), { type: 'pin', note: GILT, on: true });
    s = act(s, { type: 'pin', note: QUIET, on: true });
    s = act(s, { type: 'pin', note: GILT, on: true });
    assert.deepEqual(s.pins, [QUIET, GILT]);
    s = act(s, { type: 'pin', note: QUIET, on: false });
    assert.deepEqual(s.pins, [GILT]);
    const old = fresh();
    delete old.pins;
    assert.deepEqual(act(old, { type: 'pin', note: GILT, on: true }).pins, [GILT]);
  });

  it('a state with no panels yet (a 5a file) takes a show', () => {
    const s = fresh();
    delete s.panels;
    delete s.shownEver;
    const t = act(s, { type: 'show', group: FIGHT.key, note: GILT, on: true });
    assert.deepEqual(t.panels[FIGHT.key].people, [GILT]);
  });

  it('attach carries the panels', () => {
    let s = act(fresh(), { type: 'placeOff', group: SPOT1, on: true });
    s = act(s, { type: 'show', group: HUB.key, note: GILT, on: true });
    s = act(s, { type: 'attach', from: HUB.key, to: 'b-moved' });
    const moved = `b-moved${SPOT1.slice(HUB.key.length)}`;
    assert.equal(s.panels[moved].placeOff, true);
    assert.deepEqual(s.panels['b-moved'].people, [GILT]);
    assert.equal(s.panels[SPOT1], undefined);
    // an action built before the attach still lands on the moved panel
    s = act(s, { type: 'placeOff', group: SPOT1, on: false });
    assert.equal(s.panels[moved].placeOff, false);
    assert.equal(s.panels[SPOT1], undefined);
  });

  // #952: with nobody placed, Show put people on a panel the players' screen never drew; Show is now what puts it up
  it('Show, Show beat and a picture put a panel up with nobody placed', () => {
    const up = (s) => Show.groupsOf(model, s, { open: true }).map((g) => g.key);
    assert.deepEqual(up(fresh()), []);
    assert.deepEqual(up(act(fresh(), { type: 'show', group: FIGHT.key, note: GILT, on: true })), [FIGHT.key]);
    assert.deepEqual(up(act(fresh(), { type: 'showBeat', group: FIGHT.key, people: [], place: GATE })), [FIGHT.key]);
    assert.deepEqual(up(act(fresh(), { type: 'backdrop', group: FIGHT.key, note: '_attachments/camp.jpg' })), [FIGHT.key]);
    // taking the picture back off leaves the panel the GM put up
    const s = act(act(fresh(), { type: 'backdrop', group: FIGHT.key, note: '_attachments/camp.jpg' }), { type: 'backdrop', group: FIGHT.key, note: null });
    assert.deepEqual(up(s), [FIGHT.key]);
    // a picture Shown is not marked seen: wrap-up offers to publish what was seen
    assert.equal((s.shownEver || {})['_attachments/camp.jpg'], undefined);
  });

  it('Hide takes a beat off: nobody there, the panel goes; PCs there keep theirs, bare; never while the fight shows on it', () => {
    const up = (s) => Show.groupsOf(model, s, { open: true }).map((g) => g.key);
    let s = act(fresh(), { type: 'showBeat', group: FIGHT.key, people: [GILT], place: GATE });
    s = act(s, { type: 'hideBeat', group: FIGHT.key });
    assert.deepEqual(up(s), []);
    assert.equal(s.panels[FIGHT.key], undefined);
    s = move(fresh(), BEN, FIGHT);
    s = act(s, { type: 'showBeat', group: FIGHT.key, people: [GILT], place: GATE });
    s = act(s, { type: 'hideBeat', group: FIGHT.key });
    // Ant, Session 17: with PCs there, Hide takes the panel off too; it is listed (hidden) to bring back
    assert.deepEqual(up(s), [FIGHT.key]);
    assert.deepEqual(Show.groupsOf(model, s, { open: true }).map((g) => g.hidden), [true]);
    assert.deepEqual(s.panels[FIGHT.key], { people: [], backdrop: null, placeOff: true, hidden: true });
    // a PC moving in brings it back
    s = move(s, ADA, FIGHT);
    assert.equal(s.panels[FIGHT.key].hidden, undefined);
    const f = fightAt(act(move(fresh(), BEN, FIGHT), { type: 'show', group: FIGHT.key, note: GILT, on: true }), FIGHT);
    assert.deepEqual(act(f, { type: 'hideBeat', group: FIGHT.key }).panels[FIGHT.key].people, [GILT]);
  });

  // Ant, Session 17: the panel list's ✕ took nothing off while PCs stood there
  it('✕ takes a panel off the players\' screen with PCs there; Show puts it back', () => {
    let s = move(fresh(), BEN, FIGHT);
    s = act(s, { type: 'show', group: FIGHT.key, note: GILT, on: true });
    s = act(s, { type: 'backdrop', group: FIGHT.key, note: GATE });
    s = act(s, { type: 'closePanel', group: FIGHT.key });
    // everything on it went with it: Show puts up the PCs' bare panel, not the old people or picture
    assert.deepEqual([s.panels[FIGHT.key].people, s.panels[FIGHT.key].backdrop], [[], null]);
    assert.deepEqual(Show.groupsOf(model, s, { open: true }).map((g) => [g.key, g.hidden]), [[FIGHT.key, true]]);
    const { forPlayers } = require('../lib/run-sheet/players');
    assert.deepEqual(forPlayers(model, s, {}).panels, [], 'the players see nothing');
    s = act(s, { type: 'openPanel', group: FIGHT.key });
    assert.equal(forPlayers(model, s, {}).panels.length, 1);
  });

  // Reviews of the Session 17 train (PRENTICE, Codex)
  it('a move brings back only the hidden panel it joins, and only on a real move', () => {
    let s = move(fresh(), ADA, HUB);
    s = act(s, { type: 'hideBeat', group: HUB.key });
    assert.equal(s.panels[HUB.key].hidden, true);
    s = move(s, BEN, HUB, SPOT1);
    assert.equal(s.panels[HUB.key].hidden, true, 'Ben joined a spot, not the hub itself');
    s = move(s, ADA, HUB);
    assert.equal(s.panels[HUB.key].hidden, true, 'Ada was already there: no move');
    s = move(s, BEN, HUB);
    assert.equal(s.panels[HUB.key].hidden, undefined, 'Ben moved in');
  });

  it('Show of a place on an older save\'s closed panel starts it empty', () => {
    const s = fresh();
    s.panels = { [FIGHT.key]: { people: [GILT], backdrop: null, placeOff: false, open: false } };
    const t = act(s, { type: 'openPanel', group: FIGHT.key });
    assert.deepEqual(t.panels[FIGHT.key].people, []);
  });

  it('✕ leaves a panel a ticked PC of the running fight stands at', () => {
    let f = fightAt(move(fresh(), BEN, FIGHT), FIGHT);
    f = move(f, BEN, HUB, SPOT1);
    f = act(f, { type: 'show', group: SPOT1, note: GILT, on: true });
    assert.deepEqual(act(f, { type: 'closePanel', group: SPOT1 }).panels[SPOT1].people, [GILT]);
  });

  // Codex's review: a beat whose place showed by default had no panel saved, so Hide did nothing; a PC in the fight
  // who moved on carries the order to the new panel, which Hide must leave alone
  it('Hide with PCs there and no panel saved yet takes the place off; Hide leaves a panel a fighting PC stands at', () => {
    let s = move(fresh(), BEN, FIGHT);
    assert.equal((s.panels || {})[FIGHT.key], undefined);
    s = act(s, { type: 'hideBeat', group: FIGHT.key });
    assert.deepEqual(s.panels[FIGHT.key], { people: [], backdrop: null, placeOff: true, hidden: true });
    // Show brings the place back whatever Hide left
    s = act(s, { type: 'showBeat', group: FIGHT.key, people: [] });
    assert.equal(s.panels[FIGHT.key].placeOff, false);
    assert.equal(s.panels[FIGHT.key].hidden, undefined);
    let f = fightAt(move(fresh(), BEN, FIGHT), FIGHT);
    f = move(f, BEN, HUB, SPOT1);
    f = act(f, { type: 'show', group: SPOT1, note: GILT, on: true });
    assert.deepEqual(act(f, { type: 'hideBeat', group: SPOT1 }).panels[SPOT1].people, [GILT]);
  });
});

describe('panelPeople', () => {
  const { panelPeople } = require('../lib/run-sheet/web/show');
  it('is who the players see: none off the screen or with NPCs off', () => {
    assert.deepEqual(panelPeople({ people: ['a', 'b'] }), ['a', 'b']);
    assert.deepEqual(panelPeople({ people: ['a'], npcsOff: true }), []);
    assert.deepEqual(panelPeople({ people: ['a'], allOff: true }), []);
    assert.deepEqual(panelPeople({ people: ['a'], hidden: true }), []);
    assert.deepEqual(panelPeople(null), []);
  });
});

describe('panelShows', () => {
  const { panelShows } = require('../lib/run-sheet/web/show');
  it('says what the players see of a panel, as players.js applies it', () => {
    assert.deepEqual(panelShows({}), { pcs: true, npcs: true });
    assert.deepEqual(panelShows({ pcsOff: true }), { pcs: false, npcs: true });
    assert.deepEqual(panelShows({ npcsOff: true }), { pcs: true, npcs: false });
    assert.deepEqual(panelShows({ allOff: true }), { pcs: false, npcs: false });
    assert.deepEqual(panelShows({ hidden: true }), { pcs: false, npcs: false });
    assert.deepEqual(panelShows(null), { pcs: false, npcs: false });
  });
});
