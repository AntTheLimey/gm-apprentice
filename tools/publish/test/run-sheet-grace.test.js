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
const { backdropJudge } = require('../lib/run-sheet/players');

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
// the players' view's own backdrop decision, as the server passes it (no Keeper pictures in the fixture); without one no
// backdrop counts
const judged = (m, s) => backdropJudge(m, s, { keeper: { has: () => false } });
const log = (s, t, opts = {}) => readTableLog(R.tableLogBody(model, s, { linkFor, now: sec(t), backdropSeen: judged(model, s), ...opts })).sections;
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

  it('visibleNotes is what players.js draws: the panel, its people, its picture, the PCs standing there; nothing of a panel taken off', () => {
    let s = play([[0, standAtGate]]);
    assert.deepStrictEqual(SHOW.visibleNotes(s).sort(), [ADA, GATE.key, `${GATE.key}#place`].sort(), 'the Plan beat\'s own place, by its token');
    s = play([[1, picUp], [2, { type: 'show', group: GATE.key, note: 'Characters/NPCs/Guard.md', on: true }]], s);
    assert.deepStrictEqual(SHOW.visibleNotes(s).sort(), [ADA, 'Characters/NPCs/Guard.md', GATE.key, PIC, `${GATE.key}#place|${PIC}`].sort(),
      'the picture, and the own place behind it (seen only if the backdrop has no picture)');
    s = play([[3, { type: 'placeOff', group: GATE.key, on: true }], [4, { type: 'panelPart', group: GATE.key, part: 'npcs', on: false }]], s);
    assert.deepStrictEqual(SHOW.visibleNotes(s).sort(), [ADA, GATE.key, PIC].sort(), 'Place on panel off keeps the picture (players.js draws the backdrop); NPCs off');
    s = play([[5, picDown]], s);
    assert.deepStrictEqual(SHOW.visibleNotes(s).sort(), [ADA, GATE.key].sort(), 'no picture, own place off');
    s = play([[6, { type: 'panelPart', group: GATE.key, part: 'pcs', on: false }]], s);
    assert.deepStrictEqual(SHOW.visibleNotes(s), [GATE.key], 'PCs off');
    s = play([[7, { type: 'panelPart', group: GATE.key, part: 'all', on: false }]], s);
    assert.deepStrictEqual(SHOW.visibleNotes(s), [], 'All off');
  });

  it('a picture shown with Place on panel off is handed over', () => {
    const s = play([[0, standAtGate], [1, { type: 'placeOff', group: GATE.key, on: true }], [10, picUp], [70, picDown]]);
    assert.strictEqual(s.upTimes[PIC].ms, 60000);
    assert.deepStrictEqual(lines(log(s, 80), 'Handouts handed over'), [`- [[${PIC}]]`]);
  });

  it('a Plan place flashed 1 s and then covered by a picture is not under Places the party went', () => {
    const s = play([[0, { type: 'openPanel', group: GATE.key, place: GATE.place }], [1, picUp]]);
    const m = log(s, 60);
    assert.strictEqual(m.get(R.PLACES_WENT), '');
    assert.deepStrictEqual(lines(m, 'Handouts handed over'), [`- [[${PIC}]]`], 'the picture stayed');
  });

  it('a picture up 2 s is not handed over', () => {
    const s = play([[0, standAtGate], [10, picUp], [12, picDown]]);
    assert.deepStrictEqual(lines(log(s, 60), 'Handouts handed over'), []);
  });

  it('a picture up 6 s is handed over', () => {
    const s = play([[0, standAtGate], [10, picUp], [16, picDown]]);
    assert.deepStrictEqual(lines(log(s, 60), 'Handouts handed over'), [`- [[${PIC}]]`]);
    assert.ok(RS.derive(model, s, { now: sec(60), backdropSeen: judged(model, s) }).handedOver.some((h) => h.note === PIC && h.name === 'The Gate at Night'));
  });

  it('a picture shown from Find, never in the Plan\'s lists, is handed over once past grace, and once only', () => {
    // review fix: "Handouts handed over" read only the model's offer lists; the up times know every picture the screen drew
    const FOUND = 'Pictures/Found in the Vault.png';
    assert.ok(!(model.showablePics || []).includes(FOUND));
    const s = play([[0, standAtGate], [10, { type: 'backdrop', group: GATE.key, note: FOUND }], [20, picUp], [30, picDown], [31, { type: 'backdrop', group: GATE.key, note: FOUND }], [40, picDown]]);
    const judge = (note) => (note === FOUND || note === PIC ? 'itself' : 'none');
    const m = log(s, 60, { backdropSeen: judge });
    assert.deepStrictEqual(lines(m, 'Handouts handed over').sort(), [`- [[${FOUND}]]`, `- [[${PIC}]]`].sort());
    // a flick from Find is not handed over; nor one the players' view did not draw
    const flick = play([[0, standAtGate], [10, { type: 'backdrop', group: GATE.key, note: FOUND }], [12, picDown]]);
    assert.deepStrictEqual(lines(log(flick, 60, { backdropSeen: judge }), 'Handouts handed over'), []);
    assert.deepStrictEqual(lines(log(s, 60, { backdropSeen: (note) => (note === PIC ? 'itself' : 'none') }), 'Handouts handed over'), [`- [[${PIC}]]`]);
  });

  it('#989: a person Shown stays in the Table Log as a Shown line once past grace; a flick, a PC and a place add none', () => {
    const ASH = 'Characters/NPCs/Brother Ash.md';
    NOTES.set('Brother Ash', ASH);
    const shownAsh = { type: 'show', group: GATE.key, note: ASH, on: true };
    const logLines = (s, t) => lines(log(s, t), 'Log').filter((l) => /Shown:/.test(l));
    // up 20 s: filed, once, with the note's link
    let s = play([[0, standAtGate], [10, shownAsh]]);
    assert.deepStrictEqual(logLines(s, 30).map((l) => l.replace(/^- \d\d:\d\d /, '')), ['Shown: [[Brother Ash]]']);
    assert.deepStrictEqual(logLines(s, 12), [], 'a flick (2 s so far) is not filed');
    // shown, taken off, shown again: still one line
    s = play([[0, standAtGate], [10, shownAsh], [20, { ...shownAsh, on: false }], [30, shownAsh]]);
    assert.strictEqual(logLines(s, 60).length, 1);
    // off again within the grace time: nothing
    s = play([[0, standAtGate], [10, shownAsh], [12, { ...shownAsh, on: false }]]);
    assert.deepStrictEqual(logLines(s, 60), []);
    // a picture up is no person Shown
    s = play([[0, standAtGate], [10, picUp]]);
    assert.deepStrictEqual(logLines(s, 60), []);
  });

  it('#989: a person brought in from Find (in the cast, not the Plan\'s notes) is filed too', () => {
    const FOUND = 'Characters/NPCs/Found Stranger.md';
    const m2 = { ...model, notes: { ...model.notes }, cast: [...(model.cast || []), { note: FOUND, type: 'npc', name: 'Found Stranger' }] };
    assert.ok(!(FOUND in m2.notes));
    NOTES.set('Found Stranger', FOUND);
    const s = play([[0, standAtGate], [10, { type: 'show', group: GATE.key, note: FOUND, on: true }]]);
    const got = lines(readTableLog(R.tableLogBody(m2, s, { linkFor, now: sec(30), backdropSeen: judged(m2, s) })).sections, 'Log').filter((l) => /Shown:/.test(l));
    assert.deepStrictEqual(got.map((l) => l.replace(/^- \d\d:\d\d /, '')), ['Shown: [[Found Stranger]]']);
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

  it('a Plan handout with a picture shown past grace is handed over once, beside one handed over by hand', () => {
    const h = model.handouts[0];
    const withPic = { ...model, docNotes: { ...model.docNotes, [h.note]: { ...model.docNotes[h.note], portrait: 'Pictures/Ash Note.png' } } };
    const logPic = (s, t) => readTableLog(R.tableLogBody(withPic, s, { linkFor, now: sec(t), backdropSeen: judged(withPic, s) })).sections;
    const s = play([[0, standAtGate], [10, { type: 'backdrop', group: GATE.key, note: h.note }], [20, picDown]]);
    assert.deepStrictEqual(lines(logPic(s, 60), 'Handouts handed over'), ["- [[Chapters/Chapter 1/Props/Ash's Note]]"]);
    const both = play([[30, { type: 'handOver', handout: h.key, on: true, text: h.text, note: h.note }]], s);
    assert.deepStrictEqual(lines(logPic(both, 60), 'Handouts handed over'), ["- [[Chapters/Chapter 1/Props/Ash's Note]]"], 'not twice');
  });

  it('a Plan handout ticked by hand: its picture shown past grace is not listed a second time', () => {
    // review fix: the hand-ticked handout's picture never joined the dedup set, so the picture lists showed it again
    const h = model.handouts[0];
    const m = { ...model, handouts: model.handouts.map((x, i) => (i === 0 ? { ...x, pic: PIC } : x)) };
    const s = play([[0, standAtGate], [5, { type: 'handOver', handout: h.key, on: true, text: h.text, note: h.note }], [10, picUp], [20, picDown]]);
    const got = lines(readTableLog(R.tableLogBody(m, s, { linkFor, now: sec(60), backdropSeen: judged(m, s) })).sections, 'Handouts handed over');
    assert.deepStrictEqual(got, ["- [[Chapters/Chapter 1/Props/Ash's Note]]"]);
  });

  // players.js puts the panel's own place (or nothing, Place on panel off) in place of a backdrop with no picture
  it('a handout with no picture, left up behind the panel, is never handed over; the place shown instead counts', () => {
    const h = model.handouts[0];
    assert.ok(!model.docNotes[h.note].portrait, 'the fixture handout has no picture');
    const s = play([[0, standAtGate], [10, { type: 'backdrop', group: GATE.key, note: h.note }], [70, picDown]]);
    assert.deepStrictEqual(lines(log(s, 80), 'Handouts handed over'), []);
    const d = RS.derive(model, s, { now: sec(80), backdropSeen: judged(model, s) });
    assert.strictEqual(d.upPastGrace(h.note), false);
    assert.strictEqual(d.upPastGrace(GATE.place), true, 'the Gate showed in its place');
  });

  it('a handout with no picture, Place on panel off: nothing was shown, nothing counts', () => {
    const h = model.handouts[0];
    const s = play([[0, { type: 'openPanel', group: GATE.key }], [1, { type: 'placeOff', group: GATE.key, on: true }],
      [10, { type: 'backdrop', group: GATE.key, note: h.note }], [70, picDown]]);
    const d = RS.derive(model, s, { now: sec(80), backdropSeen: judged(model, s) });
    assert.strictEqual(d.upPastGrace(h.note), false);
    assert.strictEqual(d.upPastGrace(GATE.place), false, 'the Gate was up 1 s only');
    assert.deepStrictEqual(lines(log(s, 80), 'Handouts handed over'), []);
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

  // changed on purpose by the final review (Important 1): flashed, the scene was never played, so it is not listed at all
  it('a known place flashed 2 s is not under Improvised beats; up 6 s it is linked', () => {
    const key = model.placeKeys[YARD];
    const make = { type: 'improvise', key, title: 'The Chapel Yard', place: YARD, quiet: true };
    const flash = play([[0, make], [1, { type: 'openPanel', group: key, place: YARD }], [3, { type: 'closePanel', group: key }]]);
    assert.strictEqual(log(flash, 60).get('Improvised beats'), '');
    const stay = play([[0, make], [1, { type: 'openPanel', group: key, place: YARD }], [7, { type: 'closePanel', group: key }]]);
    assert.strictEqual(log(stay, 60).get('Improvised beats'), '- [[The Chapel Yard]]');
  });

  it('a contingency up 6 s fired; up 2 s it did not', () => {
    const flash = play([[0, { type: 'openPanel', group: CONT.key }], [2, { type: 'closePanel', group: CONT.key }]]);
    assert.deepStrictEqual(lines(log(flash, 60), 'Contingencies that fired'), []);
    const stay = play([[0, { type: 'openPanel', group: CONT.key }], [6, { type: 'closePanel', group: CONT.key }]]);
    assert.deepStrictEqual(lines(log(stay, 60), 'Contingencies that fired'), [`- ${CONT.title}`]);
  });

  it('a contingency fought at once fired: a real Fight started in its scene', () => {
    const Stage = require('../lib/run-sheet/web/stage-state');
    let s = play([[0, { type: 'openPanel', group: CONT.key }]]);
    // changed on purpose by the final review (Important 2): Fight alone is setup; Start makes it a fight
    const wolf = { id: 'w1', kind: 'foe', note: null, foeKey: null, name: 'Wolf', addedNew: true, seen: true, in: true, ini: 5, hp: 10, max: 10, conds: [] };
    s = RS.reduce(s, { id: `g-${++n}`, type: 'fightStart', beat: CONT.key, scene: CONT.key, scenePrint: Stage.seenPrint(s, CONT.key), title: CONT.title, groups: [CONT.key], rows: [wolf], thresholds: [] }, sec(0));
    assert.strictEqual(s.fight && s.fight.scene, CONT.key, 'the fight started in the scene');
    s = RS.reduce(s, { id: `g-${++n}`, type: 'fightNext', fight: s.fight.id, from: null, round: 0 }, sec(0));
    assert.deepStrictEqual(lines(log(s, 0), 'Contingencies that fired'), [`- ${CONT.title}`], 'at once, inside the grace time');
    s = play([[1, { type: 'closePanel', group: CONT.key }], [2, { type: 'fightEnd', fight: s.fight.id }]], s);
    assert.deepStrictEqual(lines(log(s, 60), 'Contingencies that fired'), [`- ${CONT.title}`], 'and after the fight ends');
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

  // players.js draws a PC on a beat of one place on the beat's own panel, whatever spot key their position kept
  it('a beat of one place, a position that kept its place key: the beat\'s place counts, the place note does not', () => {
    const OTHER = 'Locations/The Other Gate.md';
    const m = JSON.parse(JSON.stringify(model));
    const gate = m.beats.find((b) => b.key === GATE.key);
    assert.strictEqual(gate.spots.length, 1, 'a beat of one place');
    gate.spots[0].note = OTHER;
    const s = play([[0, { type: 'move', pc: ADA, to: { beat: GATE.key, spot: gate.spots[0].key, title: GATE.title } }], [60, { type: 'jot', text: 'later' }]]);
    assert.ok(SHOW.visibleNotes(s).includes(`${GATE.key}#place~`));
    const d = RS.derive(m, s, { now: sec(60), backdropSeen: judged(m, s) });
    assert.strictEqual(d.upPastGrace(GATE.place), true, 'the beat\'s place, as players.js draws it');
    assert.strictEqual(d.upPastGrace(OTHER), false, 'the spot note was never on the screen');
    // the beat's panel taken off: nothing of it counts
    const hidden = play([[0, { type: 'move', pc: ADA, to: { beat: GATE.key, spot: gate.spots[0].key, title: GATE.title } }], [1, { type: 'hideBeat', group: GATE.key }], [60, { type: 'jot', text: 'later' }]]);
    assert.strictEqual(RS.derive(m, hidden, { now: sec(60), backdropSeen: judged(m, hidden) }).upPastGrace(GATE.place), false);
  });

  it('a Keeper picture put up 60 s is not handed over and is nowhere in the Table Log', () => {
    const KPIC = 'Pictures/Keeper Plate.png';
    const m = { ...model, showablePics: [PIC, KPIC] };
    const keeper = { has: (p) => p === KPIC };
    const s = play([[0, standAtGate], [10, { type: 'backdrop', group: GATE.key, note: KPIC }], [70, { type: 'backdrop', group: GATE.key, note: PIC }], [80, picDown]]);
    const text = R.tableLogBody(m, s, { linkFor, now: sec(90), backdropSeen: backdropJudge(m, s, { keeper }) });
    assert.ok(!text.includes('Keeper Plate'), 'not anywhere');
    assert.deepStrictEqual(lines(readTableLog(text).sections, 'Handouts handed over'), [`- [[${PIC}]]`], 'the picture the screen drew still counts');
    // and the screen's own view agrees: it puts nothing up for the Keeper picture
    const judge = backdropJudge(m, s, { keeper });
    const ash = "Chapters/Chapter 1/Props/Ash's Note.md";
    assert.deepStrictEqual([judge(KPIC), judge(PIC), judge(ash), judge(ash, { panel: GATE.key, place: GATE.place })], ['none', 'itself', 'none', 'own']);
  });

  it('with no now, the wall clock: a page\'s derive never counts a thing at once', () => {
    const t = Date.now();
    const s = RS.reduce(play([[0, standAtGate]]), { id: `g-${++n}`, ...picUp }, new Date(t).toISOString());
    assert.strictEqual(RS.derive(model, s, { backdropSeen: judged(model, s) }).upPastGrace(PIC), false, 'just put up');
    const old = RS.reduce(play([[0, standAtGate]]), { id: `g-${++n}`, ...picUp }, new Date(t - 6000).toISOString());
    assert.strictEqual(RS.derive(model, old, { backdropSeen: judged(model, old) }).upPastGrace(PIC), true, 'up 6 s by the wall clock');
  });

  it('nextGraceMs: how long until the first thing up passes grace, null when nothing waits', () => {
    const s = play([[0, standAtGate], [10, picUp]]);
    assert.strictEqual(SHOW.nextGraceMs(s, sec(12)), 3000, 'the picture, 2 s in (the Gate has been up 12 s)');
    assert.strictEqual(SHOW.nextGraceMs(s, sec(15)), null);
    assert.strictEqual(SHOW.nextGraceMs(s, sec(12), 1000), null);
  });

  it('derive exposes upPastGrace for a note or a panel', () => {
    const s = play([[0, standAtGate], [10, picUp], [12, picDown]]);
    const d = RS.derive(model, s, { now: sec(60), backdropSeen: judged(model, s) });
    assert.strictEqual(d.upPastGrace(PIC), false);
    assert.strictEqual(d.upPastGrace(GATE.key), true, 'the Gate panel has been up since 0 s');
    assert.strictEqual(RS.derive(model, s, { now: sec(60), graceMs: 1000, backdropSeen: judged(model, s) }).upPastGrace(PIC), true);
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

  // players.js has three outcomes behind a panel: the backdrop as itself, the panel's own place in its stead (a note with
  // no picture), or nothing (refused: a Keeper or unpickable picture); a place typed tonight shows only its own name. The
  // record counts the own place only when the screen drew it (round-3 re-review).
  describe('the record follows the players\' screen\'s own backdrop decision', () => {
    const KPIC = 'Pictures/Keeper Plate.png';
    const km = { ...model, showablePics: [PIC, KPIC] };
    const keeper = { has: (p) => p === KPIC };
    const openGate = { type: 'openPanel', group: GATE.key, place: GATE.place };
    const went = (text) => readTableLog(text).sections.get(R.PLACES_WENT) || '';

    it('an opened panel with a Keeper picture behind it 70 s: neither the picture nor the Gate is in the Table Log', () => {
      const s = play([[0, openGate], [1, { type: 'backdrop', group: GATE.key, note: KPIC }], [71, { type: 'jot', text: 'x' }]]);
      const text = R.tableLogBody(km, s, { linkFor, now: sec(71), backdropSeen: backdropJudge(km, s, { keeper }) });
      assert.ok(!text.includes('Keeper Plate'), 'the Keeper picture is nowhere');
      assert.ok(!went(text).includes('The Gate'), 'the panel was blank: the Gate never showed');
      assert.strictEqual(RS.derive(km, s, { now: sec(71), backdropSeen: backdropJudge(km, s, { keeper }) }).upPastGrace(GATE.place), false);
    });

    it('an opened panel with a place typed tonight behind it 70 s: the Gate is not listed', () => {
      let s = play([[0, openGate], [1, { type: 'addPlace', name: 'The Mill' }]]);
      const typed = s.improvised[0].key;
      s = play([[2, { type: 'backdrop', group: GATE.key, note: typed }], [72, { type: 'jot', text: 'x' }]], s);
      const judge = backdropJudge(model, s, { keeper });
      assert.ok(!went(R.tableLogBody(model, s, { linkFor, now: sec(72), backdropSeen: judge })).includes('The Gate'));
      assert.strictEqual(RS.derive(model, s, { now: sec(72), backdropSeen: judge }).upPastGrace(GATE.place), false);
    });

    it('an opened panel with a handout with no picture behind it (Place on panel on): the Gate counts', () => {
      const h = model.handouts[0];
      const s = play([[0, openGate], [1, { type: 'backdrop', group: GATE.key, note: h.note }], [71, { type: 'jot', text: 'x' }]]);
      const d = RS.derive(model, s, { now: sec(71), backdropSeen: backdropJudge(model, s, { keeper }) });
      assert.strictEqual(d.upPastGrace(GATE.place), true, 'players.js drew the Gate in its stead');
      assert.strictEqual(d.upPastGrace(h.note), false);
    });

    it('a pre-#914 Fight here place behind the panel shows only its caption: the own place behind it is not counted', () => {
      const s = play([[0, openGate], [1, { type: 'backdrop', group: GATE.key, note: YARD }]]);
      assert.strictEqual(judged(model, s)(YARD, { panel: GATE.key, place: GATE.place }), 'own', 'a place with no picture: the Gate in its stead');
      const legacy = judged(model, { ...s, fight: { backdrop: { group: GATE.key, place: YARD } } });
      assert.deepStrictEqual([legacy(YARD, { panel: GATE.key, place: GATE.place }), legacy(YARD, { panel: 'other', place: GATE.place })], ['caption', 'own']);
    });

    // a place with no picture that the players may not name: players.js draws a blank panel, so the record names nothing
    for (const [label, change] of [['withheld', { withheld: true }], ['unnamed', { named: false }]]) {
      it(`an opened panel of a ${label} place with no picture, up 70 s: a blank panel, the place is not listed`, () => {
        const tab = model.notes[GATE.place] ? 'notes' : 'placeNotes';
        const m = { ...model, [tab]: { ...model[tab], [GATE.place]: { ...model[tab][GATE.place], portrait: null, ...change } } };
        const s = play([[0, openGate], [70, { type: 'jot', text: 'x' }]]);
        const text = R.tableLogBody(m, s, { linkFor, now: sec(70), backdropSeen: judged(m, s) });
        assert.ok(!went(text).includes('The Gate'), 'the panel was blank');
        assert.strictEqual(RS.derive(m, s, { now: sec(70), backdropSeen: judged(m, s) }).upPastGrace(GATE.place), false);
      });
    }

    it('an opened panel of a named place with no picture, up 70 s: its caption showed, the place is listed', () => {
      assert.ok(!(model.notes[GATE.place] || model.placeNotes[GATE.place]).portrait, 'the fixture Gate has no picture');
      const s = play([[0, openGate], [70, { type: 'jot', text: 'x' }]]);
      assert.match(went(R.tableLogBody(model, s, { linkFor, now: sec(70), backdropSeen: judged(model, s) })), /\[\[The Gate\]\]/);
    });

    it('no judge: a panel\'s own place with no backdrop is not counted either', () => {
      const s = play([[0, openGate], [70, { type: 'jot', text: 'x' }]]);
      assert.strictEqual(RS.derive(model, s, { now: sec(70) }).upPastGrace(GATE.place), false);
    });

    it('a judge that throws: neither a picture nor the own place behind a backdrop counts', () => {
      const h = model.handouts[0];
      const boom = () => { throw new Error('view build failed'); };
      const s = play([[0, openGate], [1, { type: 'backdrop', group: GATE.key, note: h.note }], [71, picUp], [141, { type: 'jot', text: 'x' }]]);
      const d = RS.derive(model, s, { now: sec(141), backdropSeen: boom });
      assert.deepStrictEqual([d.upPastGrace(PIC), d.upPastGrace(GATE.place), d.upPastGrace(h.note)], [false, false, false]);
      const text = R.tableLogBody(model, s, { linkFor, now: sec(141), backdropSeen: boom });
      assert.ok(!text.includes('The Gate at Night') && !went(text).includes('The Gate'));
    });

    it('no judge at all: neither a picture nor the own place behind a backdrop counts', () => {
      const h = model.handouts[0];
      const s = play([[0, openGate], [1, { type: 'backdrop', group: GATE.key, note: h.note }], [71, picUp], [141, { type: 'jot', text: 'x' }]]);
      const d = RS.derive(model, s, { now: sec(141) });
      assert.deepStrictEqual([d.upPastGrace(PIC), d.upPastGrace(GATE.place), d.upPastGrace(h.note)], [false, false, false]);
      assert.ok(!went(R.tableLogBody(model, s, { linkFor, now: sec(141) })).includes('The Gate'));
    });
  });
});

// Final review (Important 1): a scene typed or put up briefly is played only by the same test as any other: a visit, a
// real fight, or its panel up past the grace time. Until then it is an idea, under Scenes made at the table, not saved.
describe('an improvised scene counts as played only by the one test (final review, Important 1)', () => {
  const typed = { type: 'sceneNew', id: 'ug', name: 'Untouched Gallery' };
  it('a typed scene nobody visited, never up: not under Improvised beats; still under the unsaved scenes', () => {
    const s = play([[0, typed]]);
    const m = log(s, 60);
    assert.deepStrictEqual(lines(m, 'Improvised beats'), []);
    // round 2: the unsaved entry carries the typed place, so wrap-up still offers the Place with the Scene
    assert.deepStrictEqual(lines(m, 'Scenes made at the table, not saved'), ['- Untouched Gallery; a new place']);
  });
  it('up 2 s: not played; up 6 s: played', () => {
    const flash = play([[0, typed], [1, { type: 'openPanel', group: 'pn-ug' }], [3, { type: 'closePanel', group: 'pn-ug' }]]);
    assert.deepStrictEqual(lines(log(flash, 60), 'Improvised beats'), []);
    const stay = play([[0, typed], [1, { type: 'openPanel', group: 'pn-ug' }], [8, { type: 'closePanel', group: 'pn-ug' }]]);
    assert.deepStrictEqual(lines(log(stay, 60), 'Improvised beats'), ['- New place: Untouched Gallery']);
  });
  it('a PC moved there: played', () => {
    const s = play([[0, typed], [1, { type: 'move', pc: ADA, to: { beat: 'pn-ug', spot: null, title: 'Untouched Gallery' } }]]);
    assert.deepStrictEqual(lines(log(s, 60), 'Improvised beats'), ['- New place: Untouched Gallery']);
  });
  it('a known place flashed 2 s is not played', () => {
    const key = model.placeKeys[YARD];
    const flash = play([[0, { type: 'improvise', key, title: 'The Chapel Yard', place: YARD, quiet: true }], [1, { type: 'openPanel', group: key, place: YARD }], [3, { type: 'closePanel', group: key }]]);
    assert.deepStrictEqual(lines(log(flash, 60), 'Improvised beats'), []);
  });
});

// Final review (Important 2): Fight here alone is setup, not a fight. A fight is played from Start, or from a combat
// action the GM recorded (pre-initiative damage counts, and its line stays).
describe('a fight set up and never fought is not a fight (final review, Important 2)', () => {
  const Stage = require('../lib/run-sheet/web/stage-state');
  const row = { id: 'w1', kind: 'foe', note: null, foeKey: null, name: 'Wolf', addedNew: true, seen: true, in: true, ini: 5, hp: 10, max: 10, conds: [] };
  const setUp = (id) => {
    let s = play([[0, { type: 'openPanel', group: CONT.key }]]);
    s = RS.reduce(s, { id: `g-${++n}`, type: 'fightStart', fight: id, beat: CONT.key, scene: CONT.key, scenePrint: Stage.seenPrint(s, CONT.key), title: CONT.title, groups: [CONT.key], rows: [{ ...row }], thresholds: [] }, sec(1));
    return s;
  };
  it('Fight here, then End before Start or any action, inside the grace time: no contingency fired, no "Fight starts" in the Log', () => {
    let s = setUp('fa');
    const id = s.fight.id;
    s = play([[2, { type: 'fightEnd', fight: id }], [3, { type: 'closePanel', group: CONT.key }]], s);
    const m = log(s, 60);
    assert.deepStrictEqual(lines(m, 'Contingencies that fired'), []);
    assert.doesNotMatch(m.get('Log') || '', /Fight starts|Fight ends/);
  });
  // round 2: nor does it mark its scene reached, nor put that scene's points under Reached but not landed
  it('a fight set up at a Plan scene and ended unplayed leaves the scene not reached', () => {
    let s = play([[0, { type: 'openPanel', group: GATE.key }]]);
    s = RS.reduce(s, { id: `g-${++n}`, type: 'fightStart', fight: 'fg', beat: GATE.key, scene: GATE.key, scenePrint: Stage.seenPrint(s, GATE.key), title: GATE.title, groups: [GATE.key], rows: [{ ...row }], thresholds: [] }, sec(1));
    s = play([[2, { type: 'fightEnd', fight: 'fg' }], [3, { type: 'closePanel', group: GATE.key }]], s);
    const m = log(s, 60);
    assert.deepStrictEqual(lines(m, 'Reached but not landed'), []);
    assert.strictEqual(RS.derive(model, s, { now: sec(60), backdropSeen: judged(model, s) }).reached.has(GATE.key), false);
    assert.strictEqual(SHOW.sceneRan(s, GATE.key, sec(60)), false);
    // Start makes it played: reached
    let t = play([[0, { type: 'openPanel', group: GATE.key }]]);
    t = RS.reduce(t, { id: `g-${++n}`, type: 'fightStart', fight: 'fh', beat: GATE.key, scene: GATE.key, scenePrint: Stage.seenPrint(t, GATE.key), title: GATE.title, groups: [GATE.key], rows: [{ ...row }], thresholds: [] }, sec(1));
    t = play([[2, { type: 'fightNext', fight: 'fh', from: null, round: 0 }], [3, { type: 'fightEnd', fight: 'fh' }]], t);
    assert.strictEqual(SHOW.sceneRan(t, GATE.key, sec(60)), true);
  });
  it('the same while it runs unstarted', () => {
    const s = setUp('fb');
    assert.deepStrictEqual(lines(log(s, 2), 'Contingencies that fired'), []);
  });
  it('Start makes it a fight: the contingency fired at once', () => {
    let s = setUp('fc');
    s = play([[2, { type: 'fightNext', fight: s.fight.id, from: null, round: 0 }]], s);
    assert.strictEqual(s.fight.started, true);
    assert.deepStrictEqual(lines(log(s, 3), 'Contingencies that fired'), [`- ${CONT.title}`]);
  });
  it('damage before initiative makes it a fight, and its line stays in the Log after End', () => {
    let s = setUp('fd');
    const id = s.fight.id;
    s = play([[2, { type: 'hp', fight: id, row: 'w1', entry: '-3' }], [3, { type: 'fightEnd', fight: id }], [4, { type: 'closePanel', group: CONT.key }]], s);
    assert.strictEqual(s.fights[0].rows[0].hp, 7);
    const m = log(s, 60);
    assert.deepStrictEqual(lines(m, 'Contingencies that fired'), [`- ${CONT.title}`]);
    assert.match(m.get('Log') || '', /Fight starts/);
    assert.match(m.get('Log') || '', /Wolf/);
  });
});

// Final review (Minor 1): Last scene up says what the players' screen showed, by the players' view's own selection: with
// one scene shown as its place alone, that panel only.
describe('Last scene up uses the players\' view\'s panels (final review, Minor 1)', () => {
  it('two scenes up, one shown alone: only that one is on the players\' screen', () => {
    let s = play([[0, { type: 'openPanel', group: GATE.key }], [1, { type: 'openPanel', group: CONT.key }]]);
    assert.strictEqual(lines(log(s, 2), 'Last scene up').length, 2);
    s = play([[2, { type: 'scenePlaceAlone', key: CONT.key, on: true }]], s);
    const v = require('../lib/run-sheet/players').forPlayers(model, s, { picId: () => 'x', keeper: { has: () => false } });
    assert.strictEqual(v.panels.length, 1, 'the players see one panel');
    assert.deepStrictEqual(lines(log(s, 3), 'Last scene up'), [`- On the players' screen: ${CONT.title}`]);
  });
});

// Final review round 2 (Important 3): a handout ticked by hand and also shown past grace: the reveal is kept as seen
// whatever the mark says, so unticking it after its Plan row goes never loses it.
describe('a handout shown past grace is kept as seen even when ticked by hand (round 2)', () => {
  it('ticked, shown 60 s, row gone, unticked: still handed over', () => {
    const h = model.handouts[0];
    const withPic = { ...model, docNotes: { ...model.docNotes, [h.note]: { ...model.docNotes[h.note], portrait: 'Pictures/Ash Note.png' } } };
    let s = play([[0, standAtGate], [5, { type: 'handOver', handout: h.key, on: true, text: h.text, note: h.note }],
      [10, { type: 'backdrop', group: GATE.key, note: h.note }], [70, picDown]]);
    const ever = R.handedEverNext(withPic, s, { now: sec(80), backdropSeen: judged(withPic, s) });
    assert.ok(Array.isArray(ever) && ever.some((x) => x.note === h.note), JSON.stringify(ever));
    s = play([[90, { type: 'handOver', handout: h.key, on: false }]], { ...s, handedEver: ever });
    const gone = { ...withPic, handouts: [], showableDocs: [], docNotes: {} };
    const got = lines(readTableLog(R.tableLogBody(gone, s, { linkFor, now: sec(100), backdropSeen: judged(gone, s) })).sections, 'Handouts handed over');
    assert.deepStrictEqual(got, ["- [[Chapters/Chapter 1/Props/Ash's Note]]"]);
  });
  it('ticked by hand and never shown: not kept (the GM may untick it)', () => {
    const h = model.handouts[0];
    const s = play([[0, standAtGate], [5, { type: 'handOver', handout: h.key, on: true, text: h.text, note: h.note }]]);
    assert.strictEqual(R.handedEverNext(model, s, { now: sec(80), backdropSeen: judged(model, s) }), null);
  });
});
