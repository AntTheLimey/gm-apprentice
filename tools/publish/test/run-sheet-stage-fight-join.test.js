'use strict';
// A Fight from a Stage scene brings the scene's people in by joins sent after the start (stage-fight.js start()). Sol's
// final review (Critical): a stale tab's Fight joined an NPC another tab had just hidden, and the players' order named
// them. Rebuilt here as Codex reproduced it: stage-fight.js's own start() run in a sandbox page on a stale state (the real
// row builder), its actions replayed by the real reducer onto the state as it is on the server, then the players'
// projection. Also the start's notice counting a face x2 as two (Sol final review, Minor).
const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { readRunSheet } = require('../lib/run-sheet/read');
const RS = require('../lib/run-sheet/web/state');
const FM = require('../lib/run-sheet/web/fight-math');
const Show = require('../lib/run-sheet/web/show');
const Stage = require('../lib/run-sheet/web/stage-state');
const { forPlayers } = require('../lib/run-sheet/players');

const FIXTURE = path.join(__dirname, 'fixtures', 'run-sheet-players');
const PLAN = 'Chapters/Chapter 1/Sessions/Session 03/Session 03 - Next - Plan.md';
const ADA = 'Characters/PCs/Ada Moss.md';
const BEN = 'Characters/PCs/Ben Hart.md';
const LUCAN = 'Characters/NPCs/Lucan Grey.md';
const VENN = 'Characters/NPCs/Brother Venn.md';
const model = readRunSheet(FIXTURE, PLAN, { party: [ADA, BEN] });
const HUB = model.beats.find((b) => b.spots.length > 1);
const SPOT = HUB.spots[0].key;
const SRC = fs.readFileSync(path.join(__dirname, '..', 'lib', 'run-sheet', 'web', 'stage-fight.js'), 'utf8');

let n = 0;
const T0 = Date.parse('2026-12-04T19:00:00.000Z');
const now = () => new Date(T0 + (++n) * 60000).toISOString();
const act = (s, a) => RS.reduce(s, { id: `a${++n}`, ...a }, now());
const fresh = () => RS.emptyState({ stateId: 's', session: 'x', plan: PLAN });
const view = (s) => forPlayers(model, s, { withheldWords: model.withheldWords, campaign: model.campaign, picId: (p) => p });

// A Stage page in a sandbox, on `state`: its dispatch is the page's own (reduce here; a refusal is a notice and changes
// nothing), and every action it sent is kept, to be sent to the "server" after.
function stagePage(state, mdl = model) {
  const page = { state, sent: [], notes: [] };
  let seq = 0;
  const SP = {
    model: () => mdl, state: () => page.state, derived: () => RS.derive(mdl, page.state), nextId: () => `stale-${++seq}`,
    nameOf: (note) => path.basename(note, '.md'), esc: (s) => String(s), parts: [],
    note: (text, opts) => page.notes.push({ text, ...(opts || {}) }),
    dispatch: (a) => {
      a.id = a.id || `stale-a${++seq}`;
      const at = now();
      try { page.state = RS.reduce(page.state, a, at); } catch (e) { page.notes.push({ text: e.say || String(e), kind: 'bad' }); return; }
      page.sent.push({ a, at });
    },
  };
  const window = { StagePage: SP, RunSheetFightMath: FM, RunSheetShow: Show, RunSheetStage: Stage };
  const document = { addEventListener() {} };
  vm.runInNewContext(SRC, { window, document });
  page.start = (key) => window.StageFight.start(key);
  page.addPlanned = () => window.StageFight.addPlanned();
  page.dispatch = SP.dispatch;
  return page;
}

// The server's answer to a batch: each action reduced in turn; a refused one is dropped with its words, the rest go on
function serve(state, sent) {
  let s = state;
  const rejected = [];
  for (const { a, at } of sent) {
    try { s = RS.reduce(s, a, at); } catch (e) { rejected.push({ type: a.type, say: e.say || '' }); }
  }
  return { state: s, rejected };
}

const orderNames = (v) => v.panels.flatMap((p) => (p.order ? p.order.rows.map((r) => r.name) : []));

// #1010: the joins one Fight press made name the press, so the page can offer one Undo for it
describe('a Fight press names its joins (#1010)', () => {
  it('every join carries the start\'s id and its line says so; a later add by name carries none', () => {
    let s = act(fresh(), { type: 'move', pc: ADA, to: { beat: HUB.key, spot: SPOT, title: HUB.title } });
    s = act(s, { type: 'sceneAdd', key: SPOT, note: LUCAN, kind: 'person' });
    s = act(s, { type: 'sceneAdd', key: SPOT, note: VENN, kind: 'person' });
    s = act(s, { type: 'sceneUp', key: SPOT });
    const tab = stagePage(s);
    assert.equal(tab.start(SPOT), true);
    const start = tab.sent.find((x) => x.a.type === 'fightStart').a;
    const joins = tab.sent.filter((x) => x.a.type === 'fightJoin').map((x) => x.a);
    assert.ok(joins.length >= 2 && joins.every((a) => a.press === start.id), JSON.stringify(joins.map((a) => a.press)));
    const lines = tab.state.events.filter((e) => e.fight && e.join);
    assert.ok(lines.length >= 2 && lines.every((e) => e.press === start.id), 'the lines carry it');
  });
});

describe('a Fight press that benches an arrival still has one Undo for it (#1010)', () => {
  it('a join of benched rows made by the press gets a line carrying the press id, and Undo takes the rows back', () => {
    let s = act(fresh(), { type: 'fightStart', id: 'st1', title: 'T', rows: [FM.blankRow({ id: 'p1', name: 'Ada', kind: 'pc', ini: 5, in: true })] });
    s = act(s, { type: 'fightJoin', id: 'j1', fight: s.fight.id, press: 'st1', rows: [FM.blankRow({ id: 'w1', name: 'Wolf', in: false, ini: 3 })], tick: [], groups: [], thresholds: [], label: 'Wolf', carried: {} });
    const line = s.events.find((e) => e.fight && e.join === 'j1');
    assert.ok(line, 'the benched join has a line');
    assert.equal(line.press, 'st1');
    assert.equal(FM.undoable(s.fight, 'j1'), true);
    s = act(s, { type: 'undoAdd', fight: s.fight.id, join: 'j1' });
    assert.ok(!s.fight.rows.some((r) => r.id === 'w1'), 'the benched arrival is taken back');
  });
});

describe('a Stage Fight from a stale tab never joins a person hidden meanwhile (Sol final review, Critical)', () => {
  // the scene up with Lucan and Venn shown, Ada standing there
  const upScene = () => {
    let s = act(fresh(), { type: 'move', pc: ADA, to: { beat: HUB.key, spot: SPOT, title: HUB.title } });
    s = act(s, { type: 'sceneAdd', key: SPOT, note: LUCAN, kind: 'person' });
    s = act(s, { type: 'sceneAdd', key: SPOT, note: VENN, kind: 'person' });
    s = act(s, { type: 'sceneUp', key: SPOT });
    assert.deepEqual(s.panels[SPOT].people, [LUCAN, VENN]);
    return s;
  };

  // Fix wave FE (rewritten from "Lucan stays out, Venn joins"): three reviews in a row found one more route by which a stale
  // tab's Fight named someone the GM had kept off, so the Stage's Fight carries who could be seen at the scene it built its
  // list from (fix wave FG: a fingerprint, stage-state.js seenPrint, in place of FE's counter), and the reducer refuses a
  // start whose print differs from the scene's now: no PC and nobody from the scene goes on the players' order from a view
  // the GM has changed; the GM presses Fight again.
  const refusedWhole = (server, tab) => {
    const { state, rejected } = serve(server, tab.sent);
    assert.equal(state.fight, null, 'the stale start is refused: no fight');
    assert.deepEqual(rejected.map((x) => x.type), ['fightStart'], 'one refusal, the start; its joins find no fight');
    assert.match(rejected[0].say, /The scene changed in another window: the fight did not start\. Check it and press Fight again\./);
    assert.deepEqual(orderNames(view(state)), [], 'the players see no order');
    return state;
  };

  it('the GM hides Lucan in one tab; the other tab, not yet told, clicks Fight: the start is refused, the GM is told', () => {
    const before = upScene();
    // the GM's other tab: Hide Lucan, which the server has now
    const server = act(before, { type: 'sceneHide', key: SPOT, note: LUCAN, hidden: true });
    assert.equal(view(server).panels.flatMap((p) => p.people.map((x) => x.name)).includes('Lucan'), false, 'hidden: off the panel');
    // the stale tab's Fight, built from what it last heard
    const tab = stagePage(before);
    assert.equal(tab.start(SPOT), true);
    assert.ok(tab.sent.some((x) => x.a.type === 'fightJoin' && x.a.person === LUCAN && x.a.scene === SPOT), 'the join names its person and scene');
    refusedWhole(server, tab);
  });

  it('a person taken off the scene in the other tab (removed from the roster): the start is refused too', () => {
    const before = upScene();
    const server = act(before, { type: 'sceneRemove', key: SPOT, note: LUCAN });
    const tab = stagePage(before);
    tab.start(SPOT);
    refusedWhole(server, tab);
  });

  // the four routes the reviews found (Sol FS Critical 1 and Important "removed copies", PRENTICE FS I1)
  it('"Show the place alone" in the other tab while this one saw the scene down: refused, Night Watch never named', () => {
    let s = act(fresh(), { type: 'move', pc: ADA, to: { beat: HUB.key, spot: SPOT, title: HUB.title } });
    s = act(s, { type: 'sceneAdd', key: SPOT, note: 'new:Night Watch', kind: 'person' });
    s = act(s, { type: 'sceneDown', key: SPOT });
    const server = act(s, { type: 'scenePlaceAlone', key: SPOT, on: true });
    assert.equal(server.panels[SPOT].open, true);
    assert.deepEqual(Show.panelPeople(server.panels[SPOT]), [], 'the live panel shows nobody');
    const tab = stagePage(s);
    tab.start(SPOT);
    assert.ok(tab.sent.some((x) => x.a.type === 'fightJoin' && x.a.person === 'new:Night Watch'), 'the stale tab sends Night Watch');
    const state = refusedWhole(server, tab);
    assert.ok(!JSON.stringify(view(state)).includes('Night Watch'));
  });

  it('a Guard x2 lowered to x1 in the other tab: refused, no second copy', () => {
    const before = act(upScene(), { type: 'sceneCount', key: SPOT, note: LUCAN, n: 2 });
    const server = act(before, { type: 'sceneCount', key: SPOT, note: LUCAN, n: 1 });
    const tab = stagePage(before);
    tab.start(SPOT);
    assert.equal(tab.state.fight.rows.filter((r) => r.note === LUCAN).length, 2, 'the stale tab built two');
    refusedWhole(server, tab);
  });

  it('`/`\'s Hide of Lucan on the up panel (no scene hidden list written): refused', () => {
    const before = upScene();
    const server = act(before, { type: 'show', group: SPOT, note: LUCAN, on: false });
    assert.equal(server.scenes[SPOT].hidden.includes(LUCAN), false, 'the scene\'s hidden list never heard of it');
    const tab = stagePage(before);
    tab.start(SPOT);
    refusedWhole(server, tab);
  });

  it('`/` puts the panel up and Shows Venn alone, person by person, while this tab saw it down: refused', () => {
    let s = act(fresh(), { type: 'move', pc: ADA, to: { beat: HUB.key, spot: SPOT, title: HUB.title } });
    s = act(s, { type: 'sceneAdd', key: SPOT, note: LUCAN, kind: 'person' });
    s = act(s, { type: 'sceneAdd', key: SPOT, note: VENN, kind: 'person' });
    const server = act(s, { type: 'show', group: SPOT, note: VENN, on: true });
    assert.deepEqual(Show.panelPeople(server.panels[SPOT]), [VENN]);
    const tab = stagePage(s);
    tab.start(SPOT);
    assert.ok(tab.sent.some((x) => x.a.type === 'fightJoin' && x.a.person === LUCAN), 'the stale tab sends Lucan from the roster');
    refusedWhole(server, tab);
  });

  it('a change that lands between the start and its joins: the start stands, every scene join is refused with one reason', () => {
    const before = upScene();
    const tab = stagePage(before);
    tab.start(SPOT);
    const [st, ...joins] = tab.sent;
    assert.equal(st.a.type, 'fightStart');
    const hide = { a: { id: 'other-hide', type: 'show', group: SPOT, note: LUCAN, on: false }, at: now() };
    const { state, rejected } = serve(before, [st, hide, ...joins]);
    assert.ok(state.fight, 'the PCs\' fight runs');
    assert.deepEqual(state.fight.rows.filter((r) => r.kind !== 'pc'), [], 'nobody from the scene joined');
    assert.ok(rejected.length >= 2 && rejected.every((x) => x.type === 'fightJoin'));
    for (const x of rejected) assert.match(x.say, /The scene changed in another window: nobody from it joined\./);
    assert.ok(!orderNames(view(state)).some((x) => /Lucan|Venn/.test(x)));
  });

  it('a `/` Fight here sent from a stale tab is refused the same way (it carries the print too)', () => {
    const before = upScene();
    const server = act(before, { type: 'show', group: SPOT, note: LUCAN, on: false });
    const rows = FM.rowsForFight({ model, derived: RS.derive(model, before), state: before, beatKey: HUB.key, at: SPOT, idBase: 'f' }).rows;
    const a = { id: 'here-1', type: 'fightStart', beat: HUB.key, scene: SPOT, scenePrint: Stage.seenPrint(before, SPOT), title: HUB.title, groups: [SPOT], rows, thresholds: [] };
    assert.throws(() => RS.reduce(server, a, now()), (e) => /the fight did not start/.test(e.say));
    assert.ok(RS.reduce(before, a, now()).fight, 'from a current tab it starts');
  });

  it('a tab that has heard of the Hide says so in the start\'s notice and sends no join for them', () => {
    // the hide reached this tab's state, but a panel list an older save kept still shows Lucan: the reducer's rule is asked first
    let s = act(upScene(), { type: 'sceneHide', key: SPOT, note: LUCAN, hidden: true });
    s.panels[SPOT].people = [LUCAN, VENN];
    const tab = stagePage(s);
    tab.start(SPOT);
    assert.ok(!tab.sent.some((x) => x.a.type === 'fightJoin' && x.a.person === LUCAN));
    const start = tab.notes.find((x) => String(x.id || '').startsWith('stage-fight:'));
    assert.match(start.text, /Hidden or taken off the scene meanwhile, left out: Lucan Grey\./);
  });

  it('nothing changed meanwhile: everyone joins as before, and a join without a scene (the fight screen\'s Add) is not asked', () => {
    const before = upScene();
    const tab = stagePage(before);
    tab.start(SPOT);
    const { state, rejected } = serve(before, tab.sent);
    assert.deepEqual(rejected, []);
    assert.deepEqual(state.fight.rows.filter((r) => r.kind !== 'pc').map((r) => r.note).sort(), [LUCAN, VENN].sort());
    assert.equal(Stage.sceneMayJoin(before, SPOT, undefined, true), false, 'a person not named is refused (fail closed)');
    // the fight screen's Add is the GM's own choice in this tab: a hidden person can still be added by hand
    const hid = act(state, { type: 'sceneHide', key: SPOT, note: LUCAN, hidden: true });
    const j = FM.joinRows({ model, derived: RS.derive(model, hid), state: hid, fight: hid.fight, add: { more: LUCAN, count: 1 }, idBase: 'add' });
    const added = act(hid, { type: 'fightJoin', fight: hid.fight.id, rows: j.rows, tick: j.tick, groups: j.groups, thresholds: j.thresholds, label: '' });
    assert.equal(added.fight.rows.filter((r) => r.note === LUCAN).length, 2);
  });
});

// the notice names everyone in the fight (B1, back to the prototype: P2 stage-fight.js:116), each copy by its own name
const inNotice = (text) => { const m = /: ([^:]*) in\.$/.exec(text); return m ? m[1].split(', ') : []; };
describe('the Stage start\'s notice names every copy (Sol final review, Minor)', () => {
  it('Lucan x2, no portrait: Ada and both copies named', () => {
    let s = act(fresh(), { type: 'move', pc: ADA, to: { beat: HUB.key, spot: SPOT, title: HUB.title } });
    s = act(s, { type: 'sceneAdd', key: SPOT, note: LUCAN, kind: 'person' });
    s = act(s, { type: 'sceneCount', key: SPOT, note: LUCAN, n: 2 });
    s = act(s, { type: 'sceneUp', key: SPOT });
    const tab = stagePage(s);
    tab.start(SPOT);
    const start = tab.notes.find((x) => String(x.id || '').startsWith('stage-fight:'));
    assert.equal(tab.state.fight.rows.filter((r) => r.note === LUCAN).length, 2);
    assert.equal(inNotice(start.text).length, 3, start.text);
    // Sol FS review (Minor): each copy by the name the fight screen gives it, never the same unnumbered name twice
    assert.deepEqual(inNotice(start.text).slice(1), ['Lucan Grey 1', 'Lucan Grey 2'], start.text);
  });

  // #990 review: a companion unmasked tonight is named in the notice as the fight screen names it, never by its stored name
  it('an unmasked companion standing with the party is named in the notice by its unmasked name', () => {
    const GILT = 'Characters/NPCs/Masked Gilt.md';
    const mdl = { ...model, companions: model.companions.concat({ note: GILT, name: 'Masked Gilt' }) };
    let s = act(fresh(), { type: 'move', pc: ADA, to: { beat: HUB.key, spot: SPOT, title: HUB.title } });
    s = act(s, { type: 'move', pc: GILT, companion: true, to: { beat: HUB.key, spot: SPOT, title: HUB.title } });
    s = act(s, { type: 'unmask', note: GILT, on: true, name: 'Lucan Truename', was: 'Masked Gilt', beat: HUB.key, title: HUB.title });
    const tab = stagePage(s, mdl);
    tab.start(SPOT);
    const start = tab.notes.find((x) => String(x.id || '').startsWith('stage-fight:'));
    assert.ok(tab.state.fight.rows.some((r) => r.note === GILT && r.in), 'in the fight');
    assert.ok(inNotice(start.text).includes('Lucan Truename'), start.text);
    assert.ok(!/Masked Gilt/.test(start.text), start.text);
  });

  it('a creature with lair actions and no PCs: named alone; the Lair action row is no one', () => {
    const WOLF = 'Creatures/Frost Wolf.md';
    let s = act(fresh(), { type: 'sceneAdd', key: SPOT, note: WOLF, kind: 'person' });
    s = act(s, { type: 'sceneUp', key: SPOT });
    const tab = stagePage(s);
    tab.start(SPOT);
    assert.ok(tab.state.fight.rows.some((r) => r.kind === 'lair'), 'the fight has its Lair row');
    const start = tab.notes.find((x) => String(x.id || '').startsWith('stage-fight:'));
    assert.deepEqual(inNotice(start.text), ['Frost Wolf'], start.text);
  });
});

describe('a current tab\'s Stage Fight still brings everyone in (fix wave FE)', () => {
  const people = (s) => s.fight.rows.filter((r) => r.kind !== 'pc' && r.kind !== 'lair');
  it('a face x2, a new:Name x2 and a companion on an up scene all join', () => {
    let s = act(fresh(), { type: 'move', pc: ADA, to: { beat: HUB.key, spot: SPOT, title: HUB.title } });
    s = act(s, { type: 'sceneAdd', key: SPOT, note: VENN, kind: 'person' });
    s = act(s, { type: 'sceneAdd', key: SPOT, note: 'new:Night Watch', kind: 'person' });
    s = act(s, { type: 'sceneAdd', key: SPOT, note: LUCAN, kind: 'person' }); // the party's companion in this fixture
    s = act(s, { type: 'sceneCount', key: SPOT, note: VENN, n: 2 });
    s = act(s, { type: 'sceneCount', key: SPOT, note: 'new:Night Watch', n: 2 });
    s = act(s, { type: 'sceneUp', key: SPOT });
    const tab = stagePage(s);
    tab.start(SPOT);
    const { state, rejected } = serve(s, tab.sent);
    assert.deepEqual(rejected, []);
    const rows = people(state);
    assert.equal(rows.filter((r) => r.note === VENN).length, 2, 'Venn x2');
    assert.equal(rows.filter((r) => /Night Watch/.test(r.name || '')).length, 2, 'Night Watch x2');
    assert.equal(rows.filter((r) => r.note === LUCAN).length, 1, 'the companion');
    assert.equal(state.fight.scenePrint, Stage.seenPrint(state, SPOT));
  });

  it('a scene nobody stands at and not up: the panel its own start opens does not refuse its own joins', () => {
    const KEY = model.beats[0].key; // Ashfall Reckoning: the Plan's package, Ice Mephit x2 among them
    const s = act(fresh(), { type: 'move', pc: ADA, to: { beat: HUB.key, spot: SPOT, title: HUB.title } });
    const tab = stagePage(s);
    tab.start(KEY);
    const st = tab.sent[0].a;
    assert.ok(st.panel, 'the start opens the scene\'s own panel');
    const { state, rejected } = serve(s, tab.sent);
    assert.deepEqual(rejected, []);
    assert.equal(state.panels[KEY].open, true);
    assert.notEqual(Stage.seenPrint(state, KEY), st.scenePrint, 'the start\'s own panel changed the print');
    assert.equal(people(state).filter((r) => r.note === 'Creatures/Ice Mephit.md').length, 2, 'Ice Mephit x2 joined');
    assert.ok(people(state).length >= 8, `the package joined: ${people(state).map((r) => r.name)}`);
  });
});

describe('who can be seen at a key is a fingerprint every change there moves, a picture\'s never (fix wave FG)', () => {
  // rewritten from FE's revision counter (Sol FE review, Critical 1: two different changes took it to the same number)
  it('hide, show, counts, place alone, panel switches, take-down, put-up and a PC moving in each change it; a picture or a jot does not', () => {
    let s = act(fresh(), { type: 'sceneAdd', key: SPOT, note: LUCAN, kind: 'person' });
    const steps = [
      { type: 'sceneUp', key: SPOT },
      { type: 'sceneHide', key: SPOT, note: LUCAN, hidden: true },
      { type: 'sceneHide', key: SPOT, note: LUCAN, hidden: false },
      { type: 'sceneCount', key: SPOT, note: LUCAN, n: 3 },
      { type: 'scenePlaceAlone', key: SPOT, on: true },
      { type: 'scenePlaceAlone', key: SPOT, on: false },
      { type: 'panelPart', group: SPOT, part: 'npcs', on: false },
      { type: 'show', group: SPOT, note: VENN, on: true },
      { type: 'move', pc: ADA, to: { beat: HUB.key, spot: SPOT, title: HUB.title } },
      { type: 'closePanel', group: SPOT },
    ];
    for (const a of steps) {
      const was = Stage.seenPrint(s, SPOT);
      s = act(s, a);
      assert.notEqual(Stage.seenPrint(s, SPOT), was, a.type);
    }
    s = act(s, { type: 'sceneUp', key: SPOT });
    for (const a of [{ type: 'placeOff', group: SPOT, on: true }, { type: 'scenePictureOff', key: SPOT, off: true }, { type: 'sceneBackdrop', key: SPOT, note: 'Locations/The Gate.md' }, { type: 'jot', text: 'nothing to see' }]) {
      const was = Stage.seenPrint(s, SPOT);
      s = act(s, a);
      assert.equal(Stage.seenPrint(s, SPOT), was, a.type);
    }
    assert.equal(s.seenRevs, undefined, 'nothing is stored');
  });
});

// Fix wave FG: the fingerprint in place of FE's counter (Sol FE review, Critical 1 and Important; PRENTICE FE M1, M3)
describe('a Fight from a scene carries who it saw there, and the reducer asks again (fix wave FG)', () => {
  const SPOT2 = HUB.spots[1].key;
  const upScene = () => {
    let s = act(fresh(), { type: 'move', pc: ADA, to: { beat: HUB.key, spot: SPOT, title: HUB.title } });
    s = act(s, { type: 'sceneAdd', key: SPOT, note: LUCAN, kind: 'person' });
    s = act(s, { type: 'sceneAdd', key: SPOT, note: VENN, kind: 'person' });
    return act(s, { type: 'sceneUp', key: SPOT });
  };
  const refused = (server, tab, re) => {
    const { state, rejected } = serve(server, tab.sent);
    assert.equal(state.fight, null, 'no fight');
    assert.deepEqual(rejected.map((x) => x.type), ['fightStart']);
    assert.match(rejected[0].say, re || /The scene changed in another window: the fight did not start\./);
    assert.deepEqual(orderNames(view(state)), []);
    return state;
  };
  const started = (server, tab) => {
    const { state, rejected } = serve(server, tab.sent);
    assert.deepEqual(rejected, []);
    assert.ok(state.fight, 'the fight runs');
    return state;
  };

  it('Sol\'s collision: this tab takes Ada off the scene and presses Fight while the other\'s "place alone" lands first: refused, Night Watch never named', () => {
    // the scene down, Night Watch on its roster, Ada planned there
    let s = act(fresh(), { type: 'sceneAdd', key: SPOT, note: 'new:Night Watch', kind: 'person' });
    s = act(s, { type: 'scenePc', key: SPOT, pc: ADA, on: true });
    const tab = stagePage(s);
    tab.dispatch({ type: 'scenePc', key: SPOT, pc: ADA, on: false });
    tab.start(SPOT);
    assert.ok(tab.sent.some((x) => x.a.type === 'fightJoin' && x.a.person === 'new:Night Watch'), 'the tab sends Night Watch from the roster');
    // the other window's Show the place alone lands first: the panel up with faces off, the planned PC list spent
    const server = act(s, { type: 'scenePlaceAlone', key: SPOT, on: true });
    assert.equal(server.panels[SPOT].open, true);
    assert.deepEqual(Show.panelPeople(server.panels[SPOT]), []);
    const state = refused(server, tab);
    assert.ok(!JSON.stringify(view(state)).includes('Night Watch'));
  });

  it('a picture-only change in the other window (picture off, a backdrop) never refuses: the fight starts and everyone joins', () => {
    for (const change of [{ type: 'scenePictureOff', key: SPOT, off: true }, { type: 'placeOff', group: SPOT, on: true }, { type: 'sceneBackdrop', key: SPOT, note: 'Locations/The Gate.md' }]) {
      const before = upScene();
      const tab = stagePage(before);
      tab.start(SPOT);
      const state = started(act(before, change), tab);
      assert.deepEqual(state.fight.rows.filter((r) => r.kind !== 'pc').map((r) => r.note).sort(), [LUCAN, VENN].sort(), change.type);
    }
  });

  it('a PC moved off the scene, or to another panel, in the other window: refused (Ada never ticked in at the old place)', () => {
    for (const to of ['off', { beat: HUB.key, spot: SPOT2, title: HUB.title }]) {
      const before = upScene();
      const tab = stagePage(before);
      tab.start(SPOT);
      assert.ok(tab.sent[0].a.rows.some((r) => r.note === ADA && r.in && r.group === SPOT), 'the tab ticks Ada in at the scene');
      refused(act(before, { type: 'move', pc: ADA, to }), tab);
    }
    // a PC planned for a scene not up, moved elsewhere meanwhile: refused too
    let s = act(fresh(), { type: 'sceneAdd', key: SPOT, note: LUCAN, kind: 'person' });
    s = act(s, { type: 'move', pc: BEN, to: { beat: HUB.key, spot: SPOT2, title: HUB.title } });
    s = act(s, { type: 'scenePc', key: SPOT, pc: BEN, on: true });
    const tab = stagePage(s);
    tab.start(SPOT);
    refused(act(s, { type: 'move', pc: BEN, to: 'off' }), tab);
  });

  it('this tab\'s own queued Hide, then Fight: the start stands and the hidden one stays out', () => {
    const before = upScene();
    const tab = stagePage(before);
    tab.dispatch({ type: 'sceneHide', key: SPOT, note: LUCAN, hidden: true });
    tab.start(SPOT);
    assert.equal(tab.sent[0].a.type, 'sceneHide', 'the Hide goes first, in the same queue');
    const state = started(before, tab);
    assert.deepEqual(state.fight.rows.filter((r) => r.kind !== 'pc').map((r) => r.note), [VENN]);
  });

  it('a save from before the fingerprint (no print anywhere, or FE\'s counters left in it) starts as any other', () => {
    const old = JSON.parse(JSON.stringify(upScene()));
    old.seenRevs = { [SPOT]: 7 };
    const tab = stagePage(old);
    tab.start(SPOT);
    started(old, tab);
    const bare = JSON.parse(JSON.stringify(upScene()));
    delete bare.seenRevs;
    const tab2 = stagePage(bare);
    tab2.start(SPOT);
    started(bare, tab2);
  });

  // PRENTICE FE review, M1: a tab left open across an upgrade sends no print; "press Fight again" sent the GM round a loop
  it('a page older than the sheet (a start with a scene and no print) is told to reload, never to press again', () => {
    const before = upScene();
    const rows = FM.rowsForFight({ model, derived: RS.derive(model, before), state: before, beatKey: null, at: SPOT, idBase: 'o' }).rows;
    const a = { id: 'old-1', type: 'fightStart', beat: HUB.key, scene: SPOT, sceneRev: 0, title: 'Old', groups: [SPOT], rows, thresholds: [] };
    assert.throws(() => RS.reduce(before, a, now()), (e) => e.say === 'This page is older than the sheet: reload it, then press Fight.');
    // a fight from no scene (the run sheet's own Fight) is not asked
    const { scene, sceneRev, ...plain } = a; // eslint-disable-line no-unused-vars
    assert.ok(RS.reduce(before, { ...plain, id: 'plain-1' }, now()).fight);
  });

  // PRENTICE FE review, M2: the refused start's own notice goes with it
  it('the start\'s notice names the start\'s own action, so the page can take it away when the server refuses it', () => {
    const before = upScene();
    const tab = stagePage(before);
    tab.start(SPOT);
    const n = tab.notes.find((x) => String(x.id || '').startsWith('stage-fight:'));
    assert.equal(n.of, tab.sent[0].a.id);
    assert.equal(tab.sent[0].a.type, 'fightStart');
  });
});

// Sol FE review, Critical 2: `/`'s Fight here builds its rows from the beat's planned foes; one the GM Showed once and then
// hid there started seen, and the players' order named it
describe('a Fight from a scene never names someone the players are kept from seeing there (fix wave FG)', () => {
  const ASH = model.beats[0];
  const WYRM = 'Creatures/Glacier Wyrm.md';
  const hereStart = (s, id) => {
    const rows = FM.rowsForFight({ model, derived: RS.derive(model, s), state: s, beatKey: ASH.key, at: ASH.key, idBase: id }).rows;
    return RS.reduce(s, { id, type: 'fightStart', beat: ASH.key, scene: ASH.key, scenePrint: Stage.seenPrint(s, ASH.key), title: ASH.title, groups: [ASH.key], rows, thresholds: [] }, now());
  };
  const wyrmNamed = (s) => orderNames(view(s)).some((x) => /Wyrm/.test(x));
  it('Shown, then hidden on the Stage: the Wyrm starts unseen and the order never names it', () => {
    let s = act(fresh(), { type: 'move', pc: ADA, to: { beat: ASH.key, spot: null, title: ASH.title } });
    s = act(s, { type: 'sceneUp', key: ASH.key, people: [WYRM] });
    s = act(s, { type: 'show', group: ASH.key, note: WYRM, on: true });
    assert.ok(s.shownEver[WYRM], 'the players have seen it once');
    s = act(s, { type: 'sceneHide', key: ASH.key, note: WYRM, hidden: true });
    const f = hereStart(s, 'h1');
    assert.equal(f.fight.rows.find((r) => r.note === WYRM).seen, false);
    assert.ok(!wyrmNamed(f), JSON.stringify(orderNames(view(f))));
    // shown again: it is seen, and named
    const back = act(f, { type: 'sceneHide', key: ASH.key, note: WYRM, hidden: false });
    assert.ok(wyrmNamed(back), 'Shown again, the order names it');
  });
  it('hidden on `/` (off the up panel, the scene\'s list never told): unseen too', () => {
    let s = act(fresh(), { type: 'move', pc: ADA, to: { beat: ASH.key, spot: null, title: ASH.title } });
    s = act(s, { type: 'sceneUp', key: ASH.key, people: [WYRM] });
    s = act(s, { type: 'show', group: ASH.key, note: WYRM, on: false });
    assert.ok(s.shownEver[WYRM]);
    assert.ok(!wyrmNamed(hereStart(s, 'h2')));
  });
  it('a Wyrm shown and not hidden is named as before', () => {
    let s = act(fresh(), { type: 'move', pc: ADA, to: { beat: ASH.key, spot: null, title: ASH.title } });
    s = act(s, { type: 'sceneUp', key: ASH.key, people: [WYRM] });
    assert.ok(wyrmNamed(hereStart(s, 'h3')));
  });
  it('"+ the planned foes" on a Stage fight there: the hidden Wyrm joins unseen', () => {
    let s = act(fresh(), { type: 'move', pc: ADA, to: { beat: ASH.key, spot: null, title: ASH.title } });
    s = act(s, { type: 'sceneUp', key: ASH.key, people: [WYRM] });
    s = act(s, { type: 'sceneHide', key: ASH.key, note: WYRM, hidden: true });
    const tab = stagePage(s);
    tab.start(ASH.key);
    let { state } = serve(s, tab.sent);
    assert.ok(state.fight);
    const j = FM.joinRows({ model, derived: RS.derive(model, state), state, fight: state.fight, add: { beat: state.fight.beat, foesOnly: true }, idBase: 'pl' });
    assert.ok(j.rows.some((r) => r.note === WYRM && r.seen), 'the page built it seen (shown before)');
    state = act(state, { type: 'fightJoin', fight: state.fight.id, rows: j.rows, tick: j.tick, groups: j.groups, thresholds: j.thresholds, label: 'the planned foes', planned: true });
    assert.equal(state.fight.rows.find((r) => r.note === WYRM).seen, false);
    assert.ok(!wyrmNamed(state));
  });
});

// CodeRabbit: "+ the planned foes" on a Stage fight from a scene the table never touched: the scene's package hides the
// Wyrm, and a foe seen in an earlier session (`seenFrom`) was built seen; the reducer had no scene entry to hold it
describe('"+ the planned foes" from an untouched scene keeps a foe its package hides unseen', () => {
  const ASH = model.beats[0];
  const WYRM = 'Creatures/Glacier Wyrm.md';
  const hid = { ...model, seenFrom: { [WYRM]: 'Session 02' }, scenes: model.scenes.map((x) => (x.key === ASH.key ? { ...x, hidden: [WYRM] } : x)) };
  it('the Wyrm joins unseen and the order never names it', () => {
    const s0 = act(fresh(), { type: 'move', pc: ADA, to: { beat: ASH.key, spot: null, title: ASH.title } });
    const tab = stagePage(s0, hid);
    assert.ok(tab.start(ASH.key), JSON.stringify(tab.notes));
    assert.equal(tab.state.scenes && tab.state.scenes[ASH.key], undefined, 'a scene the table never touched');
    const started = tab.sent.length;
    tab.addPlanned();
    const { state } = serve(s0, tab.sent);
    assert.ok(tab.sent.length > started, 'the planned foes were sent');
    const row = state.fight.rows.find((r) => r.note === WYRM);
    assert.ok(row, 'the Wyrm joined');
    assert.equal(row.seen, false);
    assert.ok(!orderNames(forPlayers(hid, state, { withheldWords: hid.withheldWords, campaign: hid.campaign, picId: (p) => p })).some((x) => /Wyrm/.test(x)));
  });
});

// Codex review, Critical 1: a Fight from a Plan scene never touched puts its panel up with nobody on it; the GM makes a foe
// Undetected and pauses; renaming the scene then seeds the Plan's package. The seed is the GM's scene data only: nobody
// goes on the players' panel by it, and the foe stays off their screen.
describe('renaming a scene a fight put up shows nobody new on the players\' panel', () => {
  const ASH = model.beats[0];
  const VENN_NOTE = VENN;
  it('the undetected foe stays off the panel after the rename', () => {
    const s0 = act(fresh(), { type: 'move', pc: ADA, to: { beat: HUB.key, spot: SPOT, title: HUB.title } });
    const tab = stagePage(s0);
    assert.ok(tab.start(ASH.key), JSON.stringify(tab.notes));
    let { state } = serve(s0, tab.sent);
    assert.ok(state.fight && state.panels[ASH.key] && state.panels[ASH.key].open, 'the fight put the scene\'s panel up');
    assert.equal(state.scenes && state.scenes[ASH.key], undefined, 'a scene the table never touched');
    const row = state.fight.rows.find((r) => r.note === VENN_NOTE);
    assert.ok(row, 'Venn is in the fight');
    state = act(state, { type: 'detect', fight: state.fight.id, row: row.id, on: false });
    state = act(state, { type: 'fightPause', on: true });
    const before = JSON.stringify(view(state));
    assert.ok(!/Brother Venn/.test(before), 'positive control: not on the players\' screen before');
    // the page's rename: its seed (stage-scenes.js seed, the model's package), then the name
    const m = model.scenes.find((x) => x.key === ASH.key);
    state = act(state, { type: 'sceneSeed', key: ASH.key, made: 'prep', people: m.people.map((p) => p.note).filter(Boolean), hidden: (m.hidden || []).slice(), things: [], backdrop: m.backdrop || null, ...(m.place ? { place: m.place } : {}) });
    state = act(state, { type: 'sceneName', key: ASH.key, name: 'The Ash Field' });
    const v = view(state);
    assert.ok(!/Brother Venn/.test(JSON.stringify(v)), JSON.stringify(v.panels.map((p) => p.people)));
    assert.equal(JSON.stringify(v), before, 'the rename changes nothing on the players\' screen');
    assert.ok(state.scenes[ASH.key].people.includes(VENN_NOTE), 'still in the GM\'s scene');
    assert.ok(state.scenes[ASH.key].hidden.includes(VENN_NOTE), 'held hidden until the GM shows them');
  });
});

// Codex review: Fight here on a carried-over (`sn-`) scene never put up opened a panel in the state the players' screen did
// not have (no Plan or improvised beat). The start registers the scene's beat as ▶ does: the panel and the order go up.
describe('Fight here on a carried-over scene never up', () => {
  it('the players see its panel and the order', () => {
    const SN = model.scenes.find((x) => /^sn-/.test(x.key) && x.people.length).key;
    const s0 = act(fresh(), { type: 'move', pc: ADA, to: { beat: HUB.key, spot: SPOT, title: HUB.title } });
    const tab = stagePage(s0);
    assert.ok(tab.start(SN), JSON.stringify(tab.notes));
    const { state, rejected } = serve(s0, tab.sent);
    assert.deepEqual(rejected, []);
    assert.ok(state.fight && state.panels[SN] && state.panels[SN].open, 'the panel is up in the state');
    assert.ok(state.improvised.some((i) => i.key === SN), 'its beat is registered');
    const v = view(state);
    const p = v.panels.find((x) => x.order);
    assert.ok(v.panels.length >= 2, `the scene's panel beside the party's: ${JSON.stringify(v.panels.map((x) => x.place))}`);
    assert.ok(p && p.order.rows.length, 'the order is on the players\' screen');
  });
});

// Codex review, and the spec (one run sheet 2.8, 3.14): Show the place alone puts the picture up full screen for a moment,
// then back. With the party split and a paused fight, the players see that one panel's picture alone: no other panel, no
// faces, no order; ↩ gives the screen back exactly as it was.
describe('Show the place alone fills the players\' screen', () => {
  const SPOT2 = HUB.spots[1].key;
  it('one picture alone, then the screen as it was', () => {
    let s = act(fresh(), { type: 'move', pc: ADA, to: { beat: HUB.key, spot: SPOT, title: HUB.title } });
    s = act(s, { type: 'move', pc: BEN, to: { beat: HUB.key, spot: SPOT2, title: HUB.title } });
    s = act(s, { type: 'sceneAdd', key: SPOT, note: LUCAN, kind: 'person' });
    s = act(s, { type: 'sceneUp', key: SPOT });
    const tab = stagePage(s);
    assert.ok(tab.start(SPOT), JSON.stringify(tab.notes));
    s = serve(s, tab.sent).state;
    s = act(s, { type: 'fightPause', on: true });
    const before = view(s);
    assert.ok(before.panels.length >= 2 && before.panels.some((p) => p.order), 'positive control: two panels and the order');
    const alone = act(s, { type: 'scenePlaceAlone', key: SPOT, on: true });
    const v = view(alone);
    assert.equal(v.panels.length, 1, JSON.stringify(v.panels));
    assert.equal(v.layout, 'n1');
    const [p] = v.panels;
    assert.deepEqual([p.pcs, p.people, p.order, 'party' in p], [[], [], null, false]);
    assert.equal(p.backdrop, before.panels[0].backdrop, 'the place\'s own picture');
    const back = act(alone, { type: 'scenePlaceAlone', key: SPOT, on: false });
    assert.deepEqual(view(back), before, '↩: the screen as it was');
  });
});

// Codex review, follow-up: ⤢ on a scene that is down puts it up and spends its PC plan as ▶ does, and says the same of a
// PC the fight keeps where they stand (stage-crew.js sayKept, the one notice both buttons give, in the crew box's words).
describe('putting a scene up says who stays in the fight', () => {
  const CREW = fs.readFileSync(path.join(__dirname, '..', 'lib', 'run-sheet', 'web', 'stage-crew.js'), 'utf8');
  const crewOn = (state) => {
    const notes = [];
    const SP = { model: () => model, state: () => state, esc: (s) => String(s), parts: [], note: (text, o) => notes.push({ text, ...(o || {}) }) };
    const el = () => ({ appendChild() {}, set textContent(v) {} });
    const window = { StagePage: SP, RunSheetFightMath: FM, RunSheetStage: Stage };
    vm.runInNewContext(CREW, { window, document: { createElement: el, head: el(), querySelector: () => null, addEventListener() {} } });
    return { crew: window.StageCrew, notes };
  };
  const SPOT2 = HUB.spots[1].key;
  it('a fighting PC planned for the scene is named; one out of the fight is not', () => {
    let s = act(fresh(), { type: 'move', pc: ADA, to: { beat: HUB.key, spot: SPOT, title: HUB.title } });
    s = act(s, { type: 'move', pc: BEN, to: { beat: HUB.key, spot: SPOT, title: HUB.title } });
    const id = `f${++n}`;
    const b = FM.rowsForFight({ model, derived: RS.derive(model, s), state: s, beatKey: null, at: SPOT, idBase: id });
    for (const r of b.rows) if (r.kind === 'pc') r.in = r.note === ADA;
    s = RS.reduce(s, { id, type: 'fightStart', beat: null, scene: SPOT, scenePrint: Stage.seenPrint(s, SPOT), title: 'Fire', groups: [SPOT], rows: b.rows, thresholds: [] }, now());
    s = act(s, { type: 'fightPause', on: true });
    s = act(s, { type: 'scenePc', key: SPOT2, pc: ADA, on: true });
    s = act(s, { type: 'scenePc', key: SPOT2, pc: BEN, on: true });
    const { crew, notes } = crewOn(s);
    crew.sayKept(SPOT2);
    assert.equal(notes.length, 1, JSON.stringify(notes));
    assert.match(notes[0].text, /^Ada is in the fight: end it or tick them out of it before moving them\.$/);
    // ⤢ on the scene down: the reducer keeps Ada, moves Ben, as the notice said
    const up = act(s, { type: 'scenePlaceAlone', key: SPOT2, on: true });
    assert.equal(up.positions[ADA].spot, SPOT);
    assert.equal(up.positions[BEN].spot, SPOT2);
    // nobody planned there in the fight: nothing said
    const quiet = crewOn(act(fresh(), { type: 'scenePc', key: SPOT2, pc: BEN, on: true }));
    quiet.crew.sayKept(SPOT2);
    assert.deepEqual(quiet.notes, []);
  });
});
