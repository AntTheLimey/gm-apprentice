'use strict';
// #1024: setting up before play is not play. A PC placed and moved on inside the grace time (vault.run_sheet.counts_after_seconds)
// leaves no record: the scene is not visited, the Table Log is not worth filing, and the scene can be deleted unasked.
const { describe, it } = require('node:test');
const assert = require('node:assert');
const path = require('node:path');
const { readRunSheet } = require('../lib/run-sheet/read');
const { readTableLog } = require('../lib/run-sheet/table-log');
const RS = require('../lib/run-sheet/web/state');
const SHOW = require('../lib/run-sheet/web/show');
const R = require('../lib/run-sheet/record');

const FIXTURE = path.join(__dirname, 'fixtures', 'run-sheet-app');
const PLAN = 'Chapters/Chapter 1/Sessions/Session 02/Session 02 - The Test - Plan.md';
const ADA = 'Characters/PCs/Ada Moss.md';
const BEN = 'Characters/PCs/Ben Hart.md';
const model = readRunSheet(FIXTURE, PLAN, { party: [ADA, BEN] });
const GATE = model.beats[0];
const T0 = Date.parse('2026-11-20T19:00:00.000Z');
const sec = (n) => new Date(T0 + n * 1000).toISOString();
const NOTES = new Map([['The Gate', 'Locations/The Gate.md'], ['Ada Moss', ADA], ['Ben Hart', BEN]]);
const linkFor = R.linkFor({ resolve: (t) => NOTES.get(t) || null });
let n = 0;
const play = (steps) => steps.reduce((s, [t, a]) => RS.reduce(s, { id: `r-${++n}`, ...a }, sec(t)),
  RS.emptyState({ stateId: 'x', session: model.session.index, plan: PLAN }));
const put = (pc) => ({ type: 'move', pc, to: { beat: GATE.key, spot: null, title: GATE.title } });
const away = (pc) => ({ type: 'move', pc, to: 'off' });
const body = (s, t) => R.tableLogBody(model, s, { linkFor, now: sec(t) });
const went = (s, t) => (readTableLog(body(s, t)).sections.get(R.PLACES_WENT) || '').trim();

describe('rehearsing before play (#1024)', () => {
  it('a PC placed and taken away inside the grace time leaves no record, and no Table Log is worth filing', () => {
    const s = play([[0, put(ADA)], [2, away(ADA)]]);
    assert.strictEqual(went(s, 60), '');
    assert.ok(!R.worthFiling(body(s, 60)), 'not worth filing');
    assert.ok(!RS.derive(model, s, { now: sec(60) }).beats.find((b) => b.key === GATE.key && b.reached));
  });

  it('a PC moved from one scene to the next inside the grace time leaves no record of the first', () => {
    const other = model.beats[1];
    const s = play([[0, put(ADA)], [2, { type: 'move', pc: ADA, to: { beat: other.key, spot: null, title: other.title } }]]);
    assert.ok(!SHOW.visitCounted(s, GATE.key, sec(60), 5000), 'the first is not counted');
    assert.ok(!SHOW.visitCounted(s, other.key, sec(4), 5000), 'the second is not counted yet');
    assert.ok(SHOW.visitCounted(s, other.key, sec(60), 5000), 'the second counts once they have stayed');
  });

  it('a PC who stays past the grace time counts, standing or moved on', () => {
    const stood = play([[0, put(ADA)]]);
    assert.strictEqual(went(stood, 3), '', 'not yet');
    assert.match(went(stood, 6), /The Gate/);
    const left = play([[0, put(ADA)], [6, away(ADA)]]);
    assert.match(went(left, 60), /The Gate/);
    assert.ok(R.worthFiling(body(left, 60)));
  });

  it('the grace time is the vault\'s: a longer one holds a longer stay back', () => {
    const s = play([[0, put(ADA)], [8, away(ADA)]]);
    assert.ok(SHOW.visitCounted(s, GATE.key, sec(60), 5000));
    assert.ok(!SHOW.visitCounted(s, GATE.key, sec(60), 20000));
  });

  it('the record is re-written when a stay passes the grace time (nextGraceMs knows a PC standing)', () => {
    const s = play([[0, put(ADA)]]);
    assert.strictEqual(SHOW.nextGraceMs(s, sec(2), 5000), 3000);
  });

  it('a visit saved before this rule (no stay times) counts as before', () => {
    const s = play([[0, put(ADA)], [2, away(ADA)]]);
    delete s.visited[GATE.key].stood;
    delete s.visited[GATE.key].now;
    assert.ok(SHOW.visitCounted(s, GATE.key, sec(60), 5000));
  });

  it('a scene placed in and moved off inside the grace time is deleted without a question', () => {
    let s = RS.reduce(RS.emptyState({ stateId: 'x', session: model.session.index, plan: PLAN }), { id: 'k1', type: 'sceneNew', name: 'Sweat & Silicon' }, sec(0));
    const key = 'pn-k1';
    s = RS.reduce(s, { id: 'm1', type: 'move', pc: ADA, to: { beat: key, spot: null, title: 'Sweat & Silicon' } }, sec(1));
    s = RS.reduce(s, { id: 'm2', type: 'move', pc: ADA, to: 'off' }, sec(3));
    assert.ok(s.scenes[key]);
    const out = RS.reduce(s, { id: 'd', type: 'sceneDelete', key, graceMs: 5000 }, sec(10));
    assert.strictEqual(out.scenes[key], undefined, 'deleted unasked');
  });
});
