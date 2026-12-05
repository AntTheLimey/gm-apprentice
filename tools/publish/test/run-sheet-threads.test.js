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

// review fix: two notes with one file name in two folders; a thread linking one is in play only when that one was up
describe('threads in play match notes by path', () => {
  const PLACE_MILL = 'Locations/The Mill.md';
  const NPC_MILL = 'Characters/NPCs/The Mill.md';
  const th = (text) => ({ shared: [{ text, hidden: false, involves: [] }], pcs: [], dormant: [] });
  const upOnly = (path) => ({ upPastGrace: (n) => n === path, candidates: [PLACE_MILL, NPC_MILL] });
  const resolve = (t) => ({ 'The Mill': NPC_MILL, 'Locations/The Mill': PLACE_MILL, 'Characters/NPCs/The Mill': NPC_MILL }[t] || null);

  it('a link with a folder names its note: the other note of that name up is not it', () => {
    const t = th('Who owns [[Characters/NPCs/The Mill|the miller]]?');
    assert.deepEqual(TH.inPlay(t, {}, upOnly(PLACE_MILL)), []);
    assert.deepEqual(TH.inPlay(t, {}, upOnly(NPC_MILL)), ['Who owns [[Characters/NPCs/The Mill|the miller]]? (shared)']);
  });

  it('a bare link is the note the vault resolves it to, when the record knows the vault', () => {
    const t = th('Who owns [[The Mill]]?');
    assert.deepEqual(TH.inPlay(t, {}, { ...upOnly(PLACE_MILL), resolve }), []);
    assert.deepEqual(TH.inPlay(t, {}, { ...upOnly(NPC_MILL), resolve }), ['Who owns [[The Mill]]? (shared)']);
    // no vault (a page): by its name, as before
    assert.deepEqual(TH.inPlay(t, {}, upOnly(PLACE_MILL)), ['Who owns [[The Mill]]? (shared)']);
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
    assert.equal(lines, `- Who sent [[Brother Ash|the monk]] to the abbey? (shared)\n- ${HIDDEN_TEXT} at [[The Gate]] (shared) (hidden)`);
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
    s = step(s, 0, { type: 'sceneSeed', key, made: 'table', people: [FEN], from: { kind: 'thread', id, text, list: 'Ben Hart' } });
    assert.deepEqual(s.scenes[key].from, { kind: 'thread', id, text, list: 'Ben Hart' });
    s = step(s, 1, { type: 'sceneUp', key, made: 'table' });
    s = step(s, 2, { type: 'sceneDown', key });
    assert.equal(sections(s, opts(600)).get(IN_PLAY), '', 'a 1 s flash');
    s = step(s, 3, { type: 'sceneUp', key, made: 'table' });
    s = step(s, 10, { type: 'sceneDown', key });
    assert.equal(sections(s, opts(600)).get(IN_PLAY), '- Pay back [[Sister Fen]] (Ben Hart)');
    // and with no thread list read tonight, the scene still says it, with its list
    assert.equal(sections(s, opts(600, { threads: null })).get(IN_PLAY), '- Pay back [[Sister Fen]] (Ben Hart)');
  });

  it('a hidden thread is marked (hidden) under Threads in play tonight and Thread moves', () => {
    const text = `${HIDDEN_TEXT} at [[The Gate]]`;
    let s = step(fresh(), 0, { type: 'threadMove', thread: idOf('shared', text), list: 'shared', text, move: 'close', hidden: true });
    s = step(s, 1, { type: 'openPanel', group: GATE.key, place: GATE.place });
    s = step(s, 10, { type: 'closePanel', group: GATE.key });
    const sec = sections(s, opts(600));
    assert.equal(sec.get(MOVES), `- Closed: ${text} (shared) (hidden)`);
    assert.match(sec.get(IN_PLAY), new RegExp(`${HIDDEN_TEXT} at \\[\\[The Gate\\]\\] \\(shared\\) \\(hidden\\)`));
  });

  it('a card made into a scene whose thread is also in play by its link is one line', () => {
    const card = 'Who sent [[Brother Ash|the monk]] to the abbey? · Find out before the bell';
    const key = 'tm-card1';
    let s = step(fresh(), 0, { type: 'improvise', key, title: 'Brother Ash', quiet: true });
    s = step(s, 0, { type: 'sceneSeed', key, made: 'table', people: [ASH], from: { kind: 'card', id: 'card1', text: card } });
    s = step(s, 1, { type: 'sceneUp', key, made: 'table' });
    s = step(s, 1, { type: 'show', group: key, note: ASH, on: true });
    s = step(s, 10, { type: 'sceneDown', key });
    const lines = sections(s, opts(600)).get(IN_PLAY).split('\n');
    assert.equal(lines.filter((l) => /Who sent/.test(l)).length, 1, lines.join('\n'));
  });

  // fix round 2: only a card's or the clock's scene is folded into the thread it says; two threads never fold
  const atGate = (list) => ({ current: 1, shared: list.filter((x) => !x.pc), pcs: list.filter((x) => x.pc).map((x) => ({ pc: x.pc, name: x.name, threads: [x] })), dormant: [], unlisted: [] });
  const gateUp = () => step(step(fresh(), 0, { type: 'openPanel', group: GATE.key, place: GATE.place }), 10, { type: 'closePanel', group: GATE.key });
  it('a thread whose words hold another thread\'s is its own line', () => {
    const t = atGate([{ text: 'Who barred [[The Gate]]?', hidden: false }, { text: 'Who barred [[The Gate]]? and why at night', hidden: false }]);
    assert.equal(sections(gateUp(), opts(600, { threads: t })).get(IN_PLAY), '- Who barred [[The Gate]]? (shared)\n- Who barred [[The Gate]]? and why at night (shared)');
  });
  it('the same words on two PCs\' lists are two lines, each with its list', () => {
    const t = atGate([{ pc: ADA, name: 'Ada Moss', text: 'Hold [[The Gate]]', hidden: false }, { pc: BEN, name: 'Ben Hart', text: 'Hold [[The Gate]]', hidden: false }]);
    assert.equal(sections(gateUp(), opts(600, { threads: t })).get(IN_PLAY), '- Hold [[The Gate]] (Ada Moss)\n- Hold [[The Gate]] (Ben Hart)');
  });
  it('a hidden thread keeps its own (hidden) line beside a visible one with the same words', () => {
    const t = atGate([{ text: 'Who barred [[The Gate]]?', hidden: false }, { text: 'Who barred [[The Gate]]? The abbot, in secret', hidden: true }]);
    assert.equal(sections(gateUp(), opts(600, { threads: t })).get(IN_PLAY), '- Who barred [[The Gate]]? (shared)\n- Who barred [[The Gate]]? The abbot, in secret (shared) (hidden)');
  });

  it('a scene made from a thread is under Improvised beats only once played; till then only unsaved', () => {
    const IMP = 'Improvised beats';
    const UNSAVED = 'Scenes made at the table, not saved';
    const key = `tm-${idOf('shared', HIDDEN_TEXT)}`;
    let s = step(fresh(), 0, { type: 'improvise', key, title: 'New scene', quiet: true });
    s = step(s, 0, { type: 'sceneSeed', key, made: 'table', people: [ASH], hidden: [ASH], from: { kind: 'thread', id: 'x', text: HIDDEN_TEXT, hidden: true } });
    s = step(s, 0, { type: 'sceneName', key, name: 'New scene', made: 'table' });
    let sec = sections(s, opts(600));
    assert.equal(sec.get(IMP), '', 'made, never played');
    assert.match(sec.get(UNSAVED), /^- New scene; /);
    assert.doesNotMatch(R.tableLogBody(model, s, opts(600)), /poisoned/, 'the thread\'s words are nowhere but its own sections');
    // a 2 s flash is not played either
    const flash = step(step(s, 1, { type: 'sceneUp', key, made: 'table' }), 3, { type: 'sceneDown', key });
    assert.equal(sections(flash, opts(600)).get(IMP), '');
    // up past the grace time: played
    const up = step(step(s, 1, { type: 'sceneUp', key, made: 'table' }), 10, { type: 'sceneDown', key });
    assert.equal(sections(up, opts(600)).get(IMP), '- New scene');
    // a PC placed there: played
    const visited = step(s, 1, { type: 'move', pc: ADA, to: { beat: key, spot: null, title: 'New scene' } });
    assert.equal(sections(visited, opts(600)).get(IMP), '- New scene');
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

// spec 5.5: the server reads the threads itself every night, and the record waits for them, so Threads in play tonight
// never depends on a page having asked, and a restart never drops the lines written before it
describe('the server reads the threads itself', () => {
  const fs = require('node:fs');
  const os = require('node:os');
  const { createTableServer, listenLocal } = require('../lib/run-sheet/server');
  const { listSessions, pickSession } = require('../lib/run-sheet/sessions');
  const LOG = 'Chapters/Chapter 1/Sessions/Session 02/Session 02 - The Test - Table Log.md';
  const T0 = Date.parse('2026-12-05T20:00:00.000Z');
  const iso = (s) => new Date(T0 + s * 1000).toISOString();
  const LINE = '## Threads in play tonight\n\n- Who sent [[Brother Ash|the monk]] to the abbey? (shared)';
  const dirs = [];
  const live = [];
  const { after } = require('node:test');
  after(async () => { for (const t of live) { try { await t.close(); } catch { /* closed */ } } for (const d of dirs) fs.rmSync(d, { recursive: true, force: true }); });
  const lf = (t) => t.replace(/\r\n/g, '\n');
  const logOf = (vault) => lf(fs.readFileSync(path.join(vault, LOG), 'utf8'));
  // a threads command that answers only when let go
  const held = () => {
    let let_go;
    const gate = new Promise((r) => { let_go = r; });
    const calls = [];
    return { calls, go: () => let_go(), run: async (cmd) => { calls.push(cmd); await gate; return { ok: true, out: JSON.stringify(THREADS) }; } };
  };
  // the servers' clock: the grace time counts from the time an action reaches the server, so a test moves it on
  let clock = T0 + 3600 * 1000;
  async function serve(vault, runThreads) {
    const picked = pickSession(listSessions(vault), 'Session 02 - The Test', vault);
    const t = createTableServer({ vaultPath: vault, session: picked.session, party: [ADA, BEN], threadsCmd: ['gma', 'threads'],
      deps: { delayMs: 10, log: () => {}, now: () => new Date(clock), runThreads } });
    const port = await listenLocal(t.server, 0);
    live.push(t);
    return { ...t, port };
  }
  const until = async (fn, what) => { const t = Date.now(); while (!fn()) { if (Date.now() - t > 5000) throw new Error(`timed out: ${what}`); await new Promise((r) => setTimeout(r, 20)); } };
  async function act(run, actions) {
    const st = await (await fetch(`http://127.0.0.1:${run.port}/api/state`)).json();
    const r = await fetch(`http://127.0.0.1:${run.port}/api/actions`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ stateId: st.stateId, base: st.rev, actions, clientId: 't' }) });
    assert.equal(r.status, 200, await r.text());
  }

  it('a threads command that never answers: the record is written without threads after the bound, and close returns', async () => {
    const vault = fs.mkdtempSync(path.join(os.tmpdir(), 'rs-threads-'));
    dirs.push(vault);
    fs.cpSync(FIXTURE, vault, { recursive: true });
    const picked = pickSession(listSessions(vault), 'Session 02 - The Test', vault);
    const calls = [];
    // the filing's time limit 200 ms and its grace 50 ms: the bound is 300 ms
    const t = createTableServer({ vaultPath: vault, session: picked.session, party: [ADA, BEN], threadsCmd: ['gma', 'threads'],
      deps: { delayMs: 10, log: () => {}, now: () => new Date(T0 + 3600 * 1000), fileLogTimeoutMs: 200, fileLogGraceMs: 50,
        runThreads: (cmd) => { calls.push(cmd); return new Promise(() => {}); } } });
    const port = await listenLocal(t.server, 0);
    live.push(t);
    await until(() => calls.length === 1, 'asked');
    await act({ port }, [{ id: 'n1', type: 'jot', text: 'the gate held', at: iso(0) }]);
    await until(() => logOf(vault).includes('the gate held'), 'written without threads after the bound');
    assert.equal((await (await fetch(`http://127.0.0.1:${port}/api/threads`)).json()).threads, null);
    const closed = await Promise.race([t.close().then(() => 'closed'), new Promise((r) => setTimeout(() => r('hung'), 3000))]);
    assert.equal(closed, 'closed');
  });

  it('no page asks: the server reads them, and the record holds the thread line once they land', async () => {
    const vault = fs.mkdtempSync(path.join(os.tmpdir(), 'rs-threads-'));
    dirs.push(vault);
    fs.cpSync(FIXTURE, vault, { recursive: true });
    const th = held();
    const run = await serve(vault, th.run);
    await until(() => th.calls.length === 1, 'the server asked for the threads by itself');
    await act(run, [{ id: 'a1', type: 'show', group: GATE.key, note: ASH, on: true, at: iso(0) }]);
    clock += 10000; // up ten seconds as the server saw it
    await act(run, [{ id: 'a2', type: 'closePanel', group: GATE.key, at: iso(10) }]);
    await new Promise((r) => setTimeout(r, 200));
    assert.ok(!logOf(vault).includes('Brother Ash|the monk'), 'the record waits for the threads');
    th.go();
    await until(() => logOf(vault).includes(LINE), 'the thread line after the threads land');
    assert.equal(th.calls.length, 1);

    // a restart: the new server's start and its first write keep the line, whether or not its threads have landed
    await run.close();
    const th2 = held();
    const again = await serve(vault, th2.run);
    await until(() => th2.calls.length === 1, 'asked again on the restart');
    await act(again, [{ id: 'a3', type: 'jot', text: 'the bell rang', at: iso(20) }]);
    await new Promise((r) => setTimeout(r, 200));
    assert.ok(logOf(vault).includes(LINE), 'not dropped while the threads are being read');
    th2.go();
    await until(() => logOf(vault).includes('the bell rang'), 'the held write lands');
    assert.ok(logOf(vault).includes(LINE), 'and keeps the thread line');
  });

  // review fix: a threads read that fails keeps the lines the record holds; one that succeeds later rewrites the record
  const flaky = () => {
    const f = { ok: false, calls: 0 };
    f.run = async () => { f.calls++; return f.ok ? { ok: true, out: JSON.stringify(THREADS) } : { ok: false, why: 'exit 2' }; };
    return f;
  };
  const showAsh = async (run, id) => {
    await act(run, [{ id: `${id}-1`, type: 'show', group: GATE.key, note: ASH, on: true, at: new Date(clock).toISOString() }]);
    clock += 10000;
    await act(run, [{ id: `${id}-2`, type: 'closePanel', group: GATE.key, at: new Date(clock).toISOString() }]);
  };

  it('a failed read on a restart keeps the thread lines written before it', async () => {
    const vault = fs.mkdtempSync(path.join(os.tmpdir(), 'rs-threads-'));
    dirs.push(vault);
    fs.cpSync(FIXTURE, vault, { recursive: true });
    const f = flaky();
    f.ok = true;
    const run = await serve(vault, f.run);
    await showAsh(run, 'k');
    await until(() => logOf(vault).includes(LINE), 'the thread line');
    await run.close();
    f.ok = false;
    const again = await serve(vault, f.run);
    await until(() => f.calls === 2, 'asked again, and failed');
    await act(again, [{ id: 'k3', type: 'jot', text: 'the bell rang', at: new Date(clock).toISOString() }]);
    await until(() => logOf(vault).includes('the bell rang'), 'the write lands');
    assert.ok(logOf(vault).includes(LINE), `the thread line is kept:\n${logOf(vault)}`);
  });

  it('a read that fails, then succeeds, writes the thread lines without another action', async () => {
    const vault = fs.mkdtempSync(path.join(os.tmpdir(), 'rs-threads-'));
    dirs.push(vault);
    fs.cpSync(FIXTURE, vault, { recursive: true });
    const f = flaky();
    const run = await serve(vault, f.run);
    await until(() => f.calls === 1, 'asked, and failed');
    await showAsh(run, 'm');
    await until(() => /## Last placed|## Handouts handed over\n\n- /.test(logOf(vault)) || logOf(vault).includes('Brother Ash'), 'the play written');
    assert.ok(!logOf(vault).includes(LINE), 'no threads yet');
    f.ok = true;
    const r = await (await fetch(`http://127.0.0.1:${run.port}/api/threads?fresh=1`)).json();
    assert.ok(r.threads, 'read');
    await until(() => logOf(vault).includes(LINE), 'the record rewritten once the threads land');
  });
});
