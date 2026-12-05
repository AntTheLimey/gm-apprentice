'use strict';
// Flicking isn't an event (one run sheet spec 5.8): something on the players' screen counts for the record only once it
// has stayed up the grace time (vault.run_sheet.counts_after_seconds, default 5). The players' screen stays instant.
const { describe, it } = require('node:test');
const assert = require('node:assert');
const path = require('node:path');
const { readRunSheet } = require('../lib/run-sheet/read');
const { readTableLog } = require('../lib/run-sheet/table-log');
const RS = require('../lib/run-sheet/web/state');
const SHOW = require('../lib/run-sheet/web/show');
const R = require('../lib/run-sheet/record');
const { REGISTRY } = require('../lib/settings/registry');

const FIXTURE = path.join(__dirname, 'fixtures', 'run-sheet-app');
const PLAN = 'Chapters/Chapter 1/Sessions/Session 02/Session 02 - The Test - Plan.md';
const ADA = 'Characters/PCs/Ada Moss.md';
const BEN = 'Characters/PCs/Ben Hart.md';
const PIC = 'Pictures/The Gate at Night.png';
const base = readRunSheet(FIXTURE, PLAN, { party: [ADA, BEN] });
// the fixture has no manifest, so nothing is showable: a picture the Stage would offer is given here
const model = { ...base, showablePics: [PIC] };
const GATE = model.beats[0];
const CONT = model.beats.find((b) => b.contingency);
const YARD = 'Locations/The Chapel Yard.md';

const T0 = Date.parse('2026-11-20T19:00:00.000Z');
const sec = (n) => new Date(T0 + n * 1000).toISOString();
const NOTES = new Map([['The Gate', 'Locations/The Gate.md'], ['The Chapel Yard', YARD], ['Ada Moss', ADA], ['Ben Hart', BEN]]);
const linkFor = R.linkFor({ resolve: (t) => NOTES.get(t) || null });

let n = 0;
const fresh = () => RS.emptyState({ stateId: 'x', session: model.session.index, plan: PLAN });
// [seconds, action] pairs
const play = (steps, start) => steps.reduce((s, [t, a]) => RS.reduce(s, { id: `g-${++n}`, ...a }, sec(t)), start || fresh());
const log = (s, t, opts = {}) => readTableLog(R.tableLogBody(model, s, { linkFor, now: sec(t), ...opts })).sections;
const lines = (m, name) => (m.get(name) || '').trim().split('\n').filter(Boolean);
const picUp = { type: 'backdrop', group: GATE.key, note: PIC };
const picDown = { type: 'backdrop', group: GATE.key, note: null };
const standAtGate = { type: 'move', pc: ADA, to: { beat: GATE.key, spot: null, title: GATE.title } };

describe('the grace time (spec 5.8)', () => {
  it('the setting is vault.run_sheet.counts_after_seconds, 0 to 60, default 5, and show.js keeps its default', () => {
    const e = REGISTRY.find((x) => x.name === 'vault.run_sheet.counts_after_seconds');
    assert.ok(e, 'registered');
    assert.deepStrictEqual([e.type, e.integer, e.min, e.max, e.default], ['number', true, 0, 60, 5]);
    assert.strictEqual(SHOW.GRACE_MS, e.default * 1000);
  });

  it('runSheetSettings gives countsAfterSeconds: the vault\'s whole seconds from 0 to 60, else 5', () => {
    const { runSheetSettings } = require('../lib/run-sheet/read');
    const { readCountsAfter } = require('../lib/run-sheet/side-colours');
    assert.strictEqual(runSheetSettings({ vaultPath: FIXTURE }).countsAfterSeconds, 5);
    const of = (v) => readCountsAfter({ vault: { run_sheet: { counts_after_seconds: v } } });
    assert.deepStrictEqual([0, 12, 60, 61, -1, 2.5, 'x'].map(of), [0, 12, 60, 5, 5, 5, 5]);
  });

  it('visibleNotes gives the panel, its people, its picture and the PCs standing there; nothing of a panel taken off', () => {
    let s = play([[0, standAtGate], [1, picUp], [2, { type: 'show', group: GATE.key, note: 'Characters/NPCs/Guard.md', on: true }]]);
    assert.deepStrictEqual(SHOW.visibleNotes(s).sort(), [ADA, 'Characters/NPCs/Guard.md', GATE.key, PIC].sort());
    s = play([[3, { type: 'placeOff', group: GATE.key, on: true }], [4, { type: 'panelPart', group: GATE.key, part: 'npcs', on: false }]], s);
    assert.deepStrictEqual(SHOW.visibleNotes(s).sort(), [ADA, GATE.key].sort(), 'picture off, NPCs off');
    s = play([[5, { type: 'panelPart', group: GATE.key, part: 'all', on: false }]], s);
    assert.deepStrictEqual(SHOW.visibleNotes(s), [], 'All off');
  });

  it('a picture up 2 s is not handed over', () => {
    const s = play([[0, standAtGate], [10, picUp], [12, picDown]]);
    assert.deepStrictEqual(lines(log(s, 60), 'Handouts handed over'), []);
  });

  it('a picture up 6 s is handed over', () => {
    const s = play([[0, standAtGate], [10, picUp], [16, picDown]]);
    assert.deepStrictEqual(lines(log(s, 60), 'Handouts handed over'), [`- [[${PIC}]]`]);
    assert.ok(RS.derive(model, s, { now: sec(60) }).handedOver.some((h) => h.note === PIC && h.name === 'The Gate at Night'));
  });

  it('up 3 s twice counts 6 s', () => {
    const s = play([[0, standAtGate], [10, picUp], [13, picDown], [20, picUp], [23, picDown]]);
    assert.deepStrictEqual(s.upTimes[PIC], { since: null, ms: 6000 });
    assert.deepStrictEqual(lines(log(s, 60), 'Handouts handed over'), [`- [[${PIC}]]`]);
  });

  it('still up at record time counts from since to now', () => {
    const s = play([[0, standAtGate], [10, picUp]]);
    assert.deepStrictEqual(lines(log(s, 12), 'Handouts handed over'), [], '2 s so far');
    assert.deepStrictEqual(lines(log(s, 15), 'Handouts handed over'), [`- [[${PIC}]]`], '5 s so far');
  });

  it('a Plan handout shown past grace is handed over once, beside one handed over by hand', () => {
    const h = model.handouts[0];
    const s = play([[0, standAtGate], [10, { type: 'backdrop', group: GATE.key, note: h.note }], [20, picDown]]);
    assert.deepStrictEqual(lines(log(s, 60), 'Handouts handed over'), ["- [[Chapters/Chapter 1/Props/Ash's Note]]"]);
    const both = play([[30, { type: 'handOver', handout: h.key, on: true, text: h.text, note: h.note }]], s);
    assert.deepStrictEqual(lines(log(both, 60), 'Handouts handed over'), ["- [[Chapters/Chapter 1/Props/Ash's Note]]"], 'not twice');
  });

  it('a place flashed 2 s is not under Places the party went but shownEver has it', () => {
    const s = play([[0, { type: 'openPanel', group: GATE.key, place: GATE.place }], [2, { type: 'closePanel', group: GATE.key }]]);
    assert.ok(s.shownEver[GATE.place], 'shownEver keeps it: the players saw it (names stay instant)');
    assert.ok(!/The Gate/.test(log(s, 60).get(R.PLACES_WENT) || ''), 'the record does not');
  });

  it('a place up 6 s is under Places the party went', () => {
    const s = play([[0, { type: 'openPanel', group: GATE.key, place: GATE.place }], [6, { type: 'closePanel', group: GATE.key }]]);
    assert.match(log(s, 60).get(R.PLACES_WENT), /\[\[The Gate\]\]/);
  });

  it('a known place flashed 2 s stays plain words under Improvised beats; up 6 s it is linked', () => {
    const key = model.placeKeys[YARD];
    const make = { type: 'improvise', key, title: 'The Chapel Yard', place: YARD, quiet: true };
    const flash = play([[0, make], [1, { type: 'openPanel', group: key, place: YARD }], [3, { type: 'closePanel', group: key }]]);
    assert.strictEqual(log(flash, 60).get('Improvised beats'), '- The Chapel Yard');
    const stay = play([[0, make], [1, { type: 'openPanel', group: key, place: YARD }], [7, { type: 'closePanel', group: key }]]);
    assert.strictEqual(log(stay, 60).get('Improvised beats'), '- [[The Chapel Yard]]');
  });

  it('a contingency up 6 s fired; up 2 s it did not', () => {
    const flash = play([[0, { type: 'openPanel', group: CONT.key }], [2, { type: 'closePanel', group: CONT.key }]]);
    assert.deepStrictEqual(lines(log(flash, 60), 'Contingencies that fired'), []);
    const stay = play([[0, { type: 'openPanel', group: CONT.key }], [6, { type: 'closePanel', group: CONT.key }]]);
    assert.deepStrictEqual(lines(log(stay, 60), 'Contingencies that fired'), [`- ${CONT.title}`]);
  });

  it('a contingency fought at once fired', () => {
    const s = play([[0, { type: 'openPanel', group: CONT.key }]]);
    const fought = { ...s, fights: [{ id: 'f1', scene: CONT.key, rows: [] }] };
    assert.deepStrictEqual(lines(log(fought, 0), 'Contingencies that fired'), [`- ${CONT.title}`]);
    const running = { ...s, fight: { id: 'f2', scene: CONT.key, rows: [] } };
    assert.deepStrictEqual(lines(log(running, 0), 'Contingencies that fired'), [`- ${CONT.title}`]);
  });

  it('the explicit fire action still fires, and only once', () => {
    const s = play([[0, { type: 'fire', beat: CONT.key, title: CONT.title, on: true }], [1, { type: 'openPanel', group: CONT.key }]]);
    assert.deepStrictEqual(lines(log(s, 60), 'Contingencies that fired'), [`- ${CONT.title}`]);
  });

  it('graceMs 0 counts everything', () => {
    const s = play([[0, standAtGate], [10, picUp], [10, picDown], [20, { type: 'openPanel', group: CONT.key }], [20, { type: 'closePanel', group: CONT.key }]]);
    const m = log(s, 60, { graceMs: 0 });
    assert.deepStrictEqual(lines(m, 'Handouts handed over'), [`- [[${PIC}]]`]);
    assert.deepStrictEqual(lines(m, 'Contingencies that fired'), [`- ${CONT.title}`]);
  });

  it('derive exposes upPastGrace for a note or a panel', () => {
    const s = play([[0, standAtGate], [10, picUp], [12, picDown]]);
    const d = RS.derive(model, s, { now: sec(60) });
    assert.strictEqual(d.upPastGrace(PIC), false);
    assert.strictEqual(d.upPastGrace(GATE.key), true, 'the Gate panel has been up since 0 s');
    assert.strictEqual(RS.derive(model, s, { now: sec(60), graceMs: 1000 }).upPastGrace(PIC), true);
  });

  it('an old state with no upTimes records without throwing', () => {
    const s = play([[0, standAtGate], [10, { type: 'openPanel', group: GATE.key, place: GATE.place }], [20, picUp]]);
    const old = JSON.parse(JSON.stringify(s));
    delete old.upTimes;
    assert.doesNotThrow(() => R.tableLogBody(model, old, { linkFor, now: sec(60) }));
    const up = RS.upgrade(old, RS.emptyState({}));
    assert.deepStrictEqual(up.upTimes, {});
    // the rule: no up time known is not past grace (a flash is never offered); what is still up counts from the next action
    assert.deepStrictEqual(lines(log(up, 60), 'Handouts handed over'), []);
    const next = play([[100, { type: 'jot', text: 'later' }]], up);
    assert.strictEqual(next.upTimes[PIC].since, sec(100));
    assert.deepStrictEqual(lines(log(next, 106), 'Handouts handed over'), [`- [[${PIC}]]`]);
  });
});
