'use strict';
// Threads on the run sheet (one run sheet spec 5.5): the pure helpers (web/threads.js), the threadMove action, the two
// Table Log sections they fill ("Threads in play tonight", "Thread moves") and the players' view, which never carries a
// thread's words (Review Focus 3).
const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const TH = require('../lib/run-sheet/web/threads');
const RS = require('../lib/run-sheet/web/state');
const R = require('../lib/run-sheet/record');
const { readRunSheet } = require('../lib/run-sheet/read');
const { readTableLog } = require('../lib/run-sheet/table-log');
const { forPlayers, backdropJudge } = require('../lib/run-sheet/players');

const FIXTURE = path.join(__dirname, 'fixtures', 'run-sheet-app');
const PLAN = 'Chapters/Chapter 1/Sessions/Session 02/Session 02 - The Test - Plan.md';
const ADA = 'Characters/PCs/Ada Moss.md';
const BEN = 'Characters/PCs/Ben Hart.md';
const ASH = 'Characters/NPCs/Brother Ash.md';
const FEN = 'Characters/NPCs/Sister Fen.md';
const model = readRunSheet(FIXTURE, PLAN, { party: [ADA, BEN] });
const GATE = model.beats[0];

const HIDDEN_TEXT = 'Brother Ash is the one who poisoned the well';
const THREADS = {
  current: 3,
  shared: [
    { text: 'Who sent [[Brother Ash|the monk]] to the abbey?', hidden: false, party: false, involves: [], age: 1, stale: false },
    { text: 'The road north is closing', hidden: false, party: false, involves: ['Ben Hart'], age: 4, stale: true },
    { text: `${HIDDEN_TEXT} at [[The Gate]]`, hidden: true, party: true, involves: [], age: null, stale: false },
  ],
  pcs: [
    { pc: ADA, name: 'Ada Moss', threads: [{ text: 'Find her brother', hidden: false, age: 2, stale: false }] },
    { pc: BEN, name: 'Ben Hart', threads: [{ text: 'Pay back [[Sister Fen]]', hidden: false, age: 5, stale: true }] },
  ],
  dormant: [{ text: 'The old bell', hidden: false, involves: [], since: 'Session 1' }],
  unlisted: [],
};
const idOf = (list, text) => TH.threadId(list, text);

describe('the thread helpers', () => {
  it('linksOf reads [[A|alias]] as A', () => {
    assert.deepEqual(TH.linksOf('Ask [[Brother Ash|the monk]] and [[Places/The Gate#Door]] about [[Sister Fen]]'), ['Brother Ash', 'Places/The Gate', 'Sister Fen']);
    assert.deepEqual(TH.linksOf('no links here'), []);
  });

  it('a thread id is stable, list and words, and holds no dot', () => {
    assert.equal(idOf('shared', 'A  thread'), idOf('shared', 'A thread'));
    assert.notEqual(idOf('shared', 'A thread'), idOf('Ada Moss', 'A thread'));
    assert.match(idOf('shared', 'x.y'), /^[0-9a-f]{16}$/);
  });

  it('threadsHere matches a person by link', () => {
    const here = TH.threadsHere(THREADS, { people: [ASH], place: null, things: [], pcs: [] });
    assert.deepEqual(here.map((t) => t.text), ['Who sent [[Brother Ash|the monk]] to the abbey?']);
    // a place by link too (the hidden one is the GM's: it stays on his page)
    const atGate = TH.threadsHere(THREADS, { people: [], place: 'Locations/The Gate.md', pcs: [] });
    assert.deepEqual(atGate.map((t) => [t.text, t.hidden]), [[`${HIDDEN_TEXT} at [[The Gate]]`, true]]);
  });

  it('by involves for a PC', () => {
    const here = TH.threadsHere(THREADS, { people: [], pcs: [BEN] });
    assert.ok(here.some((t) => t.text === 'The road north is closing' && !t.pc), JSON.stringify(here));
    assert.ok(!TH.threadsHere(THREADS, { pcs: [ADA] }).some((t) => t.text === 'The road north is closing'));
  });

  it('a placed PC\'s own threads come marked with the PC', () => {
    const here = TH.threadsHere(THREADS, { pcs: [ADA] });
    assert.deepEqual(here, [{ id: idOf('Ada Moss', 'Find her brother'), list: 'Ada Moss', text: 'Find her brother', hidden: false, pc: ADA, pcName: 'Ada Moss' }]);
  });

  it('stale threads say quiet for N sessions', () => {
    const here = TH.threadsHere(THREADS, { pcs: [BEN] });
    const road = here.find((t) => t.text === 'The road north is closing');
    const fen = here.find((t) => t.pc === BEN);
    assert.equal(road.quiet, 4);
    assert.equal(fen.quiet, 5);
    assert.equal(TH.quietWords(4), 'quiet for 4 sessions');
    assert.equal(TH.quietWords(1), 'quiet for 1 session');
    // not stale: no quiet
    assert.equal(TH.threadsHere(THREADS, { people: [ASH] })[0].quiet, undefined);
  });

  it('a closed or parked thread leaves Threads here; a woken dormant one comes in', () => {
    const id = idOf('shared', THREADS.shared[0].text);
    assert.deepEqual(TH.threadsHere(THREADS, { people: [ASH], moves: { [id]: { move: 'park' } } }), []);
    const bell = { ...THREADS, dormant: [{ text: 'The old bell at [[The Gate]]', hidden: false, involves: [] }] };
    const bid = idOf('dormant', 'The old bell at [[The Gate]]');
    assert.ok(!TH.threadsHere(bell, { place: 'Locations/The Gate.md' }).some((t) => t.id === bid));
    assert.ok(TH.threadsHere(bell, { place: 'Locations/The Gate.md', moves: { [bid]: { move: 'wake' } } }).some((t) => t.id === bid));
  });

  it('threadGroups: a move takes the thread to its new group, marked', () => {
    const road = idOf('shared', 'The road north is closing');
    const bell = idOf('dormant', 'The old bell');
    const ada = idOf('Ada Moss', 'Find her brother');
    const g = TH.threadGroups(THREADS, { [road]: { move: 'park' }, [bell]: { move: 'wake' }, [ada]: { move: 'close' } }, { plan: '<p>prep</p>' });
    assert.equal(g.plan, '<p>prep</p>');
    assert.deepEqual(g.shared.map((t) => [t.text, t.moved || null]), [['Who sent [[Brother Ash|the monk]] to the abbey?', null], [`${HIDDEN_TEXT} at [[The Gate]]`, null], ['The old bell', 'wake']]);
    assert.deepEqual(g.dormant.map((t) => [t.text, t.moved]), [['The road north is closing', 'park']]);
    assert.deepEqual(g.closed.map((t) => t.text), ['Find her brother']);
    assert.deepEqual(g.pcs.map((p) => [p.name, p.threads.length]), [['Ben Hart', 1]]);
  });

  it('cardsFirst drops a thread a card already shows', () => {
    const cards = [{ id: 'c1', items: [{ md: '**Who sent [[Brother Ash|the monk]] to the abbey?** Still open after the fire.', source: 'Unresolved Threads' }] }];
    const items = TH.itemsOf(THREADS).filter((t) => !t.dormant);
    const left = TH.cardsFirst(cards, items);
    assert.equal(left.length, items.length - 1);
    assert.ok(!left.some((t) => t.text.startsWith('Who sent')));
    assert.equal(TH.cardsFirst([], items).length, items.length);
  });
});

describe('the threadMove action', () => {
  const fresh = () => RS.emptyState({ stateId: 's', session: model.session.index, plan: PLAN });
  it('an empty state has no moves', () => {
    assert.deepEqual(fresh().threadMoves, {});
  });

  it('threadMove then Undo leaves no move', () => {
    const id = idOf('shared', 'The road north is closing');
    // the thread's id rides as `thread`: `id` is the action's own (the page stamps every action's id)
    let s = RS.reduce(fresh(), { id: 'a1', type: 'threadMove', list: 'shared', text: 'x', move: 'park' }, '2026-12-05T20:00:00.000Z');
    assert.deepEqual(s.threadMoves, {}, 'no thread id, no move');
    s = RS.reduce(fresh(), { type: 'threadMove', thread: id, list: 'shared', text: 'The road north is closing', move: 'park' }, '2026-12-05T20:00:00.000Z');
    assert.deepEqual(s.threadMoves, { [id]: { list: 'shared', text: 'The road north is closing', move: 'park', at: '2026-12-05T20:00:00.000Z' } });
    s = RS.reduce(s, { type: 'threadMove', thread: id, move: null }, '2026-12-05T20:01:00.000Z');
    assert.deepEqual(s.threadMoves, {});
    // a move it does not know is refused
    assert.deepEqual(RS.reduce(fresh(), { type: 'threadMove', thread: id, list: 'shared', text: 'x', move: 'burn' }, null).threadMoves, {});
  });

  it('an old state with no threadMoves upgrades and takes a move', () => {
    const old = fresh();
    delete old.threadMoves;
    const up = RS.upgrade(old, fresh());
    assert.deepEqual(up.threadMoves, {});
    const s = RS.reduce(old, { type: 'threadMove', thread: 'abc', list: 'shared', text: 'T', move: 'close' }, '2026-12-05T20:00:00.000Z');
    assert.equal(s.threadMoves.abc.move, 'close');
  });
});

describe('threads in the Table Log', () => {
  const T0 = '2026-12-05T20:00:00.000Z';
  const s0 = (n) => new Date(Date.parse(T0) + n * 1000).toISOString();
  const NOTES = new Map([['Ada Moss', ADA], ['Ben Hart', BEN], ['The Gate', 'Locations/The Gate.md']]);
  const linkFor = R.linkFor({ resolve: (t) => NOTES.get(t) || null });
  const opts = (t, more = {}) => ({ linkFor, now: s0(t), threads: THREADS, backdropSeen: (n, b) => backdropJudge(model, {}, { keeper: { has: () => false } })(n, b), ...more });
  const fresh = () => RS.emptyState({ stateId: 's', session: model.session.index, plan: PLAN });
  const step = (s, t, a) => RS.reduce(s, a, s0(t));
  const sections = (s, o) => readTableLog(R.tableLogBody(model, s, o)).sections;
  const IN_PLAY = 'Threads in play tonight';
  const MOVES = 'Thread moves';

  it('the two sections sit after Places the party went, in that order', () => {
    const i = R.TABLE_LOG_SECTIONS.indexOf(R.PLACES_WENT);
    assert.deepEqual(R.TABLE_LOG_SECTIONS.slice(i, i + 3), [R.PLACES_WENT, IN_PLAY, MOVES]);
  });

  it('a Close writes Closed: under Thread moves', () => {
    const ada = idOf('Ada Moss', 'Find her brother');
    let s = step(fresh(), 0, { type: 'threadMove', thread: ada, list: 'Ada Moss', text: 'Find her brother', move: 'close' });
    s = step(s, 1, { type: 'threadMove', thread: 'b', list: 'shared', text: 'The road north is closing', move: 'park' });
    s = step(s, 2, { type: 'threadMove', thread: 'c', list: 'dormant', text: 'The old bell', move: 'wake' });
    assert.equal(sections(s, opts(10)).get(MOVES), '- Closed: Find her brother (Ada Moss)\n- Parked: The road north is closing (shared)\n- Woke: The old bell (dormant)');
    // Undo: gone from the record
    s = step(s, 3, { type: 'threadMove', thread: ada, move: null });
    assert.ok(!/Find her brother/.test(sections(s, opts(10)).get(MOVES)));
  });

  const showAsh = (s, t) => step(s, t, { type: 'show', group: GATE.key, note: ASH, on: true });
  const hideAsh = (s, t) => step(s, t, { type: 'closePanel', group: GATE.key });

  it('a thread whose person was up 6 s is in play; 2 s is not', () => {
    const six = hideAsh(showAsh(fresh(), 0), 6);
    const lines = sections(six, opts(600)).get(IN_PLAY);
    // Ash on the Gate's panel: the Gate's own place was up with him, so the thread at the Gate is in play too
    assert.equal(lines, `- Who sent [[Brother Ash|the monk]] to the abbey? (shared)\n- ${HIDDEN_TEXT} at [[The Gate]] (shared)`);
    assert.doesNotMatch(lines, /a hint/);
    const two = hideAsh(showAsh(fresh(), 0), 2);
    assert.equal(sections(two, opts(600)).get(IN_PLAY), '');
    // no threads read tonight: nothing to match, nothing written, no throw
    assert.equal(sections(six, opts(600, { threads: null })).get(IN_PLAY), '');
  });

  it('a thread made into a scene and up past grace is in play, by the scene', () => {
    const text = 'Pay back [[Sister Fen]]';
    const id = idOf('Ben Hart', text);
    const key = `tm-${id}`;
    let s = step(fresh(), 0, { type: 'improvise', key, title: 'Pay back Sister Fen', quiet: true });
    s = step(s, 0, { type: 'sceneSeed', key, made: 'table', people: [FEN], from: { kind: 'thread', id, text } });
    assert.deepEqual(s.scenes[key].from, { kind: 'thread', id, text });
    s = step(s, 1, { type: 'sceneUp', key, made: 'table' });
    s = step(s, 2, { type: 'sceneDown', key });
    assert.equal(sections(s, opts(600)).get(IN_PLAY), '', 'a 1 s flash');
    s = step(s, 3, { type: 'sceneUp', key, made: 'table' });
    s = step(s, 10, { type: 'sceneDown', key });
    assert.equal(sections(s, opts(600)).get(IN_PLAY), '- Pay back [[Sister Fen]] (Ben Hart)');
    // and with no thread list read tonight, the scene still says it
    assert.equal(sections(s, opts(600, { threads: null })).get(IN_PLAY), '- Pay back [[Sister Fen]]');
  });

  it('an old state with no threadMoves records', () => {
    const old = showAsh(fresh(), 0);
    delete old.threadMoves;
    const sec = sections(old, opts(600));
    assert.equal(sec.get(MOVES), '');
    assert.match(sec.get(IN_PLAY), /Brother Ash/);
  });
});

describe('the players\' view carries no thread', () => {
  it('a hidden thread is never in a players\' view', () => {
    const text = `${HIDDEN_TEXT} at [[The Gate]]`;
    const id = idOf('shared', text);
    const key = `tm-${id}`;
    const name = TH.plain(text);
    let s = RS.emptyState({ stateId: 's', session: model.session.index, plan: PLAN });
    const at = '2026-12-05T20:00:00.000Z';
    for (const a of [
      { type: 'threadMove', thread: id, list: 'shared', text, move: 'park' },
      { type: 'improvise', key, title: name, place: 'Locations/The Gate.md', quiet: true },
      { type: 'sceneSeed', key, made: 'table', place: 'Locations/The Gate.md', people: [ASH], from: { kind: 'thread', id, text } },
      { type: 'sceneName', key, name, made: 'table' },
      { type: 'sceneUp', key, made: 'table', place: 'Locations/The Gate.md' },
      { type: 'move', pc: ADA, to: { beat: key, spot: null, title: name } },
    ]) s = RS.reduce(s, a, at);
    assert.ok(s.threadMoves[id] && s.scenes[key].from.text === text, 'the state holds the thread');
    const view = forPlayers(model, s, { withheldWords: model.withheldWords, campaign: model.campaign });
    assert.ok(view.panels.some((p) => p.pcs.length), 'the scene is on the players\' screen');
    const json = JSON.stringify(view);
    for (const words of [HIDDEN_TEXT, 'poisoned', name]) assert.ok(!json.includes(words), `${words} reached the players: ${json}`);
  });
});
