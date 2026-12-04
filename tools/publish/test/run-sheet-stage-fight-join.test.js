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

  it('the GM hides Lucan in one tab; the other tab, not yet told, clicks Fight: Lucan stays out, Venn joins, the GM is told', () => {
    const before = upScene();
    // the GM's other tab: Hide Lucan, which the server has now
    const server = act(before, { type: 'sceneHide', key: SPOT, note: LUCAN, hidden: true });
    assert.equal(view(server).panels.flatMap((p) => p.people.map((x) => x.name)).includes('Lucan'), false, 'hidden: off the panel');
    // the stale tab's Fight, built from what it last heard
    const tab = stagePage(before);
    assert.equal(tab.start(SPOT), true);
    assert.ok(tab.sent.some((x) => x.a.type === 'fightJoin' && x.a.person === LUCAN && x.a.scene === SPOT), 'the join names its person and scene');
    const { state, rejected } = serve(server, tab.sent);
    assert.ok(state.fight, 'the fight runs');
    assert.deepEqual(state.fight.rows.filter((r) => r.kind !== 'pc').map((r) => r.note), [VENN], 'Venn in, Lucan out');
    assert.deepEqual(rejected.map((x) => x.type), ['fightJoin']);
    assert.match(rejected[0].say, /Lucan Grey was hidden or taken off the scene meanwhile/);
    const names = orderNames(view(state));
    assert.ok(names.length >= 2, `the order is drawn: ${names}`);
    assert.ok(!names.some((x) => /Lucan/.test(x)), `the players' order never names Lucan: ${names}`);
  });

  it('a person taken off the scene in the other tab (removed from the roster) stays out too', () => {
    const before = upScene();
    const server = act(before, { type: 'sceneRemove', key: SPOT, note: LUCAN });
    const tab = stagePage(before);
    tab.start(SPOT);
    const { state, rejected } = serve(server, tab.sent);
    assert.deepEqual(state.fight.rows.filter((r) => r.kind !== 'pc').map((r) => r.note), [VENN]);
    assert.equal(rejected.length, 1);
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
  });
});
