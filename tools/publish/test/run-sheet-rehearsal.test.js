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

  it('a placing not yet past the grace time is not "Last placed at the table" and files nothing', () => {
    const s = play([[0, put(ADA)]]);
    const placed = (at) => (readTableLog(body(s, at)).sections.get('Last placed at the table') || '').trim();
    assert.strictEqual(placed(1), '', 'a rehearsal at 1 s');
    assert.ok(!R.worthFiling(body(s, 1)), 'files no Table Log');
    assert.match(placed(6), /\[\[Ada Moss\]\]: \[\[The Gate\]\]/);
    assert.ok(R.worthFiling(body(s, 6)));
    // the GM's own words at End of night are his word whenever
    const typed = RS.reduce(s, { id: 'w', type: 'endSet', where: { [ADA]: 'asleep' } }, sec(1));
    assert.match(readTableLog(body(typed, 1)).sections.get('Last placed at the table') || '', /asleep/);
  });

  it('time with the server stopped never counts toward a visit', () => {
    const s = play([[0, put(ADA)]]);
    SHOW.pauseUp(s, sec(2)); // a clean stop 2 s in
    const day = 86400;
    assert.ok(!SHOW.visitCounted(s, GATE.key, sec(day), 5000), 'a day down is not a stay');
    SHOW.resumeUp(s, sec(day), null); // the server is back
    assert.ok(!SHOW.visitCounted(s, GATE.key, sec(day + 2), 5000), '2 s + 2 s');
    assert.ok(SHOW.visitCounted(s, GATE.key, sec(day + 3), 5000), '2 s + 3 s reaches 5 s');
    assert.strictEqual(SHOW.nextGraceMs(s, sec(day + 1), 5000), 2000);
    // a crash: the stay ended at the old server's last stamp
    const c = play([[0, put(ADA)]]);
    SHOW.resumeUp(c, sec(day), sec(2));
    assert.ok(!SHOW.visitCounted(c, GATE.key, sec(day), 5000));
    assert.ok(SHOW.visitCounted(c, GATE.key, sec(day + 3), 5000));
  });

  it('reattaching a hub place keeps its stay, and a new destination hub gets stay data', () => {
    const hub = 'b-hub1';
    const [old, now2] = [`${hub}.spot.old`, `${hub}.spot.new`];
    const go = (s, a, t) => RS.reduce(s, { id: `at-${++n}`, ...a }, sec(t));
    let s = RS.emptyState({ stateId: 'x', session: model.session.index, plan: PLAN });
    s = go(s, { type: 'move', pc: ADA, to: { beat: hub, spot: old, title: 'Hub' } }, 0);
    s = go(s, { type: 'move', pc: ADA, to: 'off' }, 10); // stayed 10 s, left
    assert.ok(SHOW.visitCounted(s, hub, sec(60), 5000, old));
    s = go(s, { type: 'attach', from: old, to: now2 }, 20);
    assert.ok(SHOW.visitCounted(s, hub, sec(60), 5000, now2), 'the ended stay followed the place');
    // across hubs, a PC standing there goes on counting at the new hub
    const tower = 'b-tower1';
    const chapel = `${tower}.spot.chapel`;
    let t = go(RS.emptyState({ stateId: 'x', session: model.session.index, plan: PLAN }), { type: 'move', pc: ADA, to: { beat: hub, spot: old, title: 'Hub' } }, 0);
    t = go(t, { type: 'attach', from: old, to: chapel, title: 'Tower' }, 2);
    assert.ok(SHOW.visitCounted(t, tower, sec(2), 5000) === false, 'the new visit is not counted at once');
    assert.ok(isObj(t.visited[tower].stood) && isObj(t.visited[tower].now), 'it has stay data');
    assert.ok(SHOW.visitCounted(t, tower, sec(6), 5000), 'and counts once she has stayed 5 s in all');
    // a rehearsal moved across hubs stays a rehearsal
    let u = go(RS.emptyState({ stateId: 'x', session: model.session.index, plan: PLAN }), { type: 'move', pc: ADA, to: { beat: hub, spot: old, title: 'Hub' } }, 0);
    u = go(u, { type: 'attach', from: old, to: chapel, title: 'Tower' }, 1);
    u = go(u, { type: 'move', pc: ADA, to: 'off' }, 2);
    assert.ok(!SHOW.visitCounted(u, tower, sec(60), 5000), 'placed and moved on inside the grace time leaves no record');
  });

  it('Last placed uses each PC\'s own stay: a PC placed a second ago does not count because another already stayed', () => {
    const s = play([[0, put(ADA)], [10, put(BEN)]]);
    const placed = (at) => (readTableLog(body(s, at)).sections.get('Last placed at the table') || '').trim().split('\n');
    assert.deepStrictEqual(placed(11), ['- [[Ada Moss]]: [[The Gate]]', '- [[Ben Hart]]: not placed'], 'Ben, one second in');
    assert.deepStrictEqual(placed(16), ['- [[Ada Moss]]: [[The Gate]]', '- [[Ben Hart]]: [[The Gate]]'], 'Ben, after his own 5 s');
  });

  it('attaching a beat onto an already-visited beat keeps both PCs\' stay clocks', () => {
    const go = (s, a, t) => RS.reduce(s, { id: `m-${++n}`, ...a }, sec(t));
    const [A, B] = ['b-aaa', 'b-bbb'];
    let s = RS.emptyState({ stateId: 'x', session: model.session.index, plan: PLAN });
    s = go(s, { type: 'move', pc: ADA, to: { beat: A, spot: null, title: 'A' } }, 0); // Ada stands at A since 0
    s = go(s, { type: 'move', pc: BEN, to: { beat: B, spot: null, title: 'B' } }, 20); // Ben at B since 20
    s = go(s, { type: 'attach', from: A, to: B }, 21); // A's visit is moved onto B's
    assert.ok(s.visited[B].now[ADA] && s.visited[B].now[BEN], 'both clocks kept');
    assert.ok(SHOW.pcStayCounted(s, ADA, B, sec(22), 5000), 'Ada has stayed since 0');
    assert.ok(!SHOW.pcStayCounted(s, BEN, B, sec(22), 5000), 'Ben has stayed 2 s');
    assert.ok(SHOW.pcStayCounted(s, BEN, B, sec(26), 5000), 'and 6 s by 26');
    // a stay Ben had already finished at B is kept too
    let t = RS.emptyState({ stateId: 'x', session: model.session.index, plan: PLAN });
    t = go(t, { type: 'move', pc: BEN, to: { beat: B, spot: null, title: 'B' } }, 0);
    t = go(t, { type: 'move', pc: BEN, to: 'off' }, 9);
    t = go(t, { type: 'move', pc: ADA, to: { beat: A, spot: null, title: 'A' } }, 10);
    t = go(t, { type: 'attach', from: A, to: B }, 11);
    assert.ok(t.visited[B].stood[B] >= 9000, 'the destination\'s ended stay is not overwritten');
  });

  it('End of night counts the stays of PCs still standing, whatever the grace time', () => {
    const s = play([[0, put(ADA)], [1, put(BEN)]]);
    assert.ok(!SHOW.visitCounted(s, GATE.key, sec(2), 30000));
    const done = RS.reduce(s, { id: 'eon', type: 'endSet', where: {} }, sec(2));
    assert.ok(SHOW.visitCounted(done, GATE.key, sec(2), 30000), 'play ended there');
    assert.match(readTableLog(body(done, 2)).sections.get(R.PLACES_WENT) || '', /The Gate/, 'and is in the record at once');
    // the credit survives a save while they stand there
    assert.ok(SHOW.visitCounted(JSON.parse(JSON.stringify(done)), GATE.key, sec(60), 30000));
  });

  it('End of night saved part-way is provisional: a PC who moves on inside the grace time leaves no visit', () => {
    const during = RS.reduce(play([[0, put(ADA)]]), { id: 'eon2', type: 'endSet', where: {} }, sec(1));
    assert.ok(SHOW.visitCounted(during, GATE.key, sec(1), 30000), 'counted while she stands there at the save');
    const left = RS.reduce(during, { id: 'l2', type: 'move', pc: ADA, to: 'off' }, sec(3));
    assert.ok(!SHOW.visitCounted(left, GATE.key, sec(60), 30000), 'moved on after 3 s: no visit');
    assert.strictEqual(went(left, 60), '');
    // placed again where she stands, the credit goes too and the real clock counts
    const again = RS.reduce(during, { id: 'p2', type: 'move', pc: ADA, to: { beat: GATE.key, spot: null, title: GATE.title } }, sec(2));
    assert.ok(!SHOW.visitCounted(again, GATE.key, sec(3), 30000));
    // a stay that really passed the grace time still counts after she leaves
    const long = RS.reduce(during, { id: 'l3', type: 'move', pc: ADA, to: 'off' }, sec(40));
    assert.ok(SHOW.visitCounted(long, GATE.key, sec(60), 30000));
  });
});
const isObj = (v) => Boolean(v) && typeof v === 'object';
