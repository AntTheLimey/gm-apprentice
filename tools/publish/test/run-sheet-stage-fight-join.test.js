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
function stagePage(state) {
  const page = { state, sent: [], notes: [] };
  let seq = 0;
  const SP = {
    model: () => model, state: () => page.state, derived: () => RS.derive(model, page.state), nextId: () => `stale-${++seq}`,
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
  // tab's Fight named someone the GM had kept off, so the Stage's Fight now carries the revision of who can be seen at the
  // scene it built its list from (stage-state.js bumpSeen), and the reducer refuses a start whose revision has moved: no
  // PC and nobody from the scene goes on the players' order from a view the GM has changed; the GM presses Fight again.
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

  it('a `/` Fight here sent from a stale tab is refused the same way (it carries the revision too)', () => {
    const before = upScene();
    const server = act(before, { type: 'show', group: SPOT, note: LUCAN, on: false });
    const rows = FM.rowsForFight({ model, derived: RS.derive(model, before), state: before, beatKey: HUB.key, at: SPOT, idBase: 'f' }).rows;
    const a = { id: 'here-1', type: 'fightStart', beat: HUB.key, scene: SPOT, sceneRev: Stage.seenRevOf(before, SPOT), title: HUB.title, groups: [SPOT], rows, thresholds: [] };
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

describe('the Stage start\'s notice counts every copy (Sol final review, Minor)', () => {
  it('Lucan x2, no portrait: "3 in" with Ada, both copies named on demand', () => {
    let s = act(fresh(), { type: 'move', pc: ADA, to: { beat: HUB.key, spot: SPOT, title: HUB.title } });
    s = act(s, { type: 'sceneAdd', key: SPOT, note: LUCAN, kind: 'person' });
    s = act(s, { type: 'sceneCount', key: SPOT, note: LUCAN, n: 2 });
    s = act(s, { type: 'sceneUp', key: SPOT });
    const tab = stagePage(s);
    tab.start(SPOT);
    const start = tab.notes.find((x) => String(x.id || '').startsWith('stage-fight:'));
    assert.match(start.text, /: 3 in\./, start.text);
    assert.equal(tab.state.fight.rows.filter((r) => r.note === LUCAN).length, 2);
    assert.equal(start.more.split(', ').length, 3, start.more);
    // Sol FS review (Minor): each copy by the name the fight screen gives it, never the same unnumbered name twice
    assert.deepEqual(start.more.split(', ').slice(1), ['Lucan Grey 1', 'Lucan Grey 2'], start.more);
  });

  it('a creature with lair actions and no PCs: "1 in", named alone; the Lair action row is no one', () => {
    const WOLF = 'Creatures/Frost Wolf.md';
    let s = act(fresh(), { type: 'sceneAdd', key: SPOT, note: WOLF, kind: 'person' });
    s = act(s, { type: 'sceneUp', key: SPOT });
    const tab = stagePage(s);
    tab.start(SPOT);
    assert.ok(tab.state.fight.rows.some((r) => r.kind === 'lair'), 'the fight has its Lair row');
    const start = tab.notes.find((x) => String(x.id || '').startsWith('stage-fight:'));
    assert.match(start.text, /: 1 in\./, start.text);
    assert.equal(start.more, 'Frost Wolf');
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
    assert.ok(Number.isInteger(state.fight.sceneRev) && state.fight.sceneRev === Stage.seenRevOf(state, SPOT));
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
    assert.ok(Stage.seenRevOf(state, KEY) > st.sceneRev, 'the start\'s own panel moved the revision');
    assert.equal(people(state).filter((r) => r.note === 'Creatures/Ice Mephit.md').length, 2, 'Ice Mephit x2 joined');
    assert.ok(people(state).length >= 8, `the package joined: ${people(state).map((r) => r.name)}`);
  });
});

describe('who can be seen at a key has a revision every change there moves (fix wave FE)', () => {
  it('hide, show, counts, place alone, panel switches, take-down and put-up each bump it; a jot elsewhere does not', () => {
    let s = act(fresh(), { type: 'sceneAdd', key: SPOT, note: LUCAN, kind: 'person' });
    const steps = [
      { type: 'sceneUp', key: SPOT },
      { type: 'sceneHide', key: SPOT, note: LUCAN, hidden: true },
      { type: 'sceneHide', key: SPOT, note: LUCAN, hidden: false },
      { type: 'sceneCount', key: SPOT, note: LUCAN, n: 3 },
      { type: 'scenePlaceAlone', key: SPOT, on: true },
      { type: 'scenePlaceAlone', key: SPOT, on: false },
      { type: 'placeOff', group: SPOT, on: true },
      { type: 'panelPart', group: SPOT, part: 'npcs', on: false },
      { type: 'show', group: SPOT, note: VENN, on: true },
      { type: 'closePanel', group: SPOT },
    ];
    for (const a of steps) {
      const was = Stage.seenRevOf(s, SPOT);
      s = act(s, a);
      assert.equal(Stage.seenRevOf(s, SPOT), was + 1, a.type);
    }
    const was = Stage.seenRevOf(s, SPOT);
    s = act(s, { type: 'jot', text: 'nothing to see' });
    assert.equal(Stage.seenRevOf(s, SPOT), was);
  });
});
