'use strict';
// Fix wave FQ (the second review of the fix waves, feature/stage 9d307418), in a real browser against the real server, by
// real input only (helpers/cdp.js held clicks), never dispatchEvent or .click(). Setup that is not the behaviour under test
// goes through the page's own dispatch; a page's POSTs are held back (window.fetch refuses them) to make a page lose the
// server, as a Wi-Fi blip does.
// - Sol I1 + PRENTICE M1: a queued stranded Move the reducer refuses on the server's newer state (its panel taken down
//   meanwhile) is dropped with its words for the GM; the page does not stay down and the later actions are sent. Both pages.
// - Sol I5 + PRENTICE I2: a fight on the Stage at a beat of one place lists that place's own Points to land in the cut.
// - Sol Minor: Fight here on / at a hub place records its scene, so the Stage's Clear all focuses that place's row.
// - PRENTICE M2: a Stage Fight where nobody stands sends one fightStart carrying `panel`, and no openPanel.
// The vault is the players fixture, Session 02, its Plan swapped for one with a hub (one place with a note) and a beat of
// one place with points of its own.
const { describe, it, after } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createTableServer, listenLocal } = require('../lib/run-sheet/server');
const { listSessions, pickSession } = require('../lib/run-sheet/sessions');
const { browserSkip } = require('./helpers/browser');
const { withPage } = require('./helpers/cdp');

const PROBE = 'JSON.parse(document.body.dataset.probe || "null")';
const PLAYERS = path.join(__dirname, 'fixtures', 'run-sheet-players');
const S2 = 'Chapters/Chapter 1/Sessions/Session 02/';
const PLAN = `${S2}Session 02 - The Test - Plan.md`;
const ADA = 'Characters/PCs/Ada Moss.md';
const BEN = 'Characters/PCs/Ben Hart.md';
const YARD = 'Locations/The Chapel Yard.md';
const q = (v) => JSON.stringify(v);

const PLAN_TEXT = `---
type: session-plan
session: "[[Session 02 - The Test]]"
chapter: "[[Chapter 1]]"
---

## Session Intent

The abbey, the road and a quiet night.

## Planned Scenes

### Scene 1: The Abbey (hub)
**Where they can go**
- **The guest wing:** [[Brother Ash]] at the stair.
- **[[The Chapel Yard]]:** frost on the stones.
- **The walls:** the lamp carvings.

**Points to land** (at The guest wing)
- [ ] Brother Ash offers to carry a letter to the coast.

**Points to land** (at The Chapel Yard)
- [ ] The yard gate was forced from inside.

### Scene 2: The Road
**Place:** [[The Gate]]
**Situation:** Frost and a long way to go.

**Points to land** (at The Gate)
- [ ] The bar on the gate is cut halfway through.

**Points to land**
- [ ] A rider is seen on the ridge.
`;

const made = [];
const servers = [];
after(async () => {
  for (const t of servers) { try { await t.close(); } catch { /* closed already */ } }
  for (const d of made) fs.rmSync(d, { recursive: true, force: true });
});

async function stageRun() {
  const vault = fs.mkdtempSync(path.join(os.tmpdir(), 'rs-ffq-'));
  made.push(vault);
  fs.cpSync(PLAYERS, vault, { recursive: true });
  fs.writeFileSync(path.join(vault, PLAN), PLAN_TEXT);
  const picked = pickSession(listSessions(vault), 'Session 02 - The Test', vault);
  assert.ok(picked.session, picked.error);
  const t = createTableServer({ vaultPath: vault, session: picked.session, party: [ADA, BEN], deps: { delayMs: 20, log: () => {} } });
  const port = await listenLocal(t.server, 0);
  servers.push(t);
  const base = `http://127.0.0.1:${port}`;
  const model = (await (await fetch(`${base}/api/model`)).json()).model;
  const hub = model.beats.find((b) => b.title.startsWith('The Abbey'));
  const road = model.beats.find((b) => b.title === 'The Road');
  assert.ok(hub && hub.spots.length === 3 && road, `the Plan reads: ${model.beats.map((b) => b.title)}`);
  const wing = hub.spots.find((s) => s.name === 'The guest wing');
  const yard = hub.spots.find((s) => s.note === YARD);
  assert.ok(wing && yard && (yard.points || []).length === 1, 'the yard is a place with a note and a point of its own');
  assert.deepStrictEqual((road.spots || []).map((s) => (s.points || []).map((p) => p.text)), [['The bar on the gate is cut halfway through.']], 'the road is a beat of one place with its own point');
  return { ...t, vault, base, model, hub, road, wing, yard };
}

const ready = (page) => page.waitFor(`(() => { const p = ${PROBE}; return p && p.ready && p.saved === "Saved" && p; })()`);
const settled = (page) => page.waitFor(`(() => { const p = ${PROBE}; return p && p.saved === "Saved" && p.pending === 0 && p; })()`);
async function tap(page, sel) {
  const r = await page.click(sel);
  assert.ok(r.inView && r.hit, `click ${sel}: ${q(r)}`);
}
const serverState = async (run) => (await (await fetch(`${run.base}/api/state`)).json()).state;
const view = async (run) => (await (await fetch(`${run.base}/api/players/view`)).json());
// another window's change, straight to the server
async function fromElsewhere(run, action) {
  const st = await serverState(run);
  const res = await fetch(`${run.base}/api/actions`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ stateId: st.stateId, base: st.rev, actions: [{ id: `other-${Date.now()}`, ...action }], clientId: 'other' }) });
  assert.strictEqual(res.status, 200);
}
// The page's POSTs of actions fail as a dropped connection does (its reads still reach the server), or go through again
const HOLD = `(() => { if (!window.__realFetch) { window.__realFetch = window.fetch; window.fetch = (u, o) => (window.__hold && String(u).includes('/api/actions') ? Promise.reject(new TypeError('held back')) : window.__realFetch(u, o)); } window.__hold = true; return true; })()`;
const RELEASE = '(() => { window.__hold = false; return true; })()';

// The Stage, a fight at the guest wing with Ada there (placed by the crew button)
async function stageFightAtWing(page, run) {
  await page.goto(`${run.base}/stage?probe=1`);
  await ready(page);
  await page.evaluate(`window.StageScenes.select(${q(run.wing.key)})`);
  await page.waitFor(`!!document.querySelector("#detail .dhead") && window.StageScenes.selected() === ${q(run.wing.key)}`);
  await tap(page, `#dCrew [data-crew=${q(ADA)}]`);
  await settled(page);
  await page.waitFor('!!document.querySelector("#dFight")');
  await tap(page, '#dFight');
  await page.waitFor('!!window.StagePage.state().fight');
  await settled(page);
}

// Ben, placed nowhere, ticked into the fight: stranded, with a Move to the wing's panel (up: Ada stands there)
async function benStranded(page, run, dispatch) {
  const f = await serverState(run).then((s) => s.fight);
  const ben = f.rows.find((r) => r.note === BEN);
  assert.ok(ben && !ben.in, 'Ben has a row, not ticked');
  await page.evaluate(`${dispatch}(${q({ type: 'fightTick', fight: f.id, row: ben.id, in: true })})`);
  await settled(page);
  await page.waitFor('!!document.querySelector("[data-strand-move]")');
}

// Sol I1 + PRENTICE M1: the Move queued while the page lost the server, the panel taken down in another tab meanwhile
async function refusedMoveIsDropped(page, run, { dispatch, notices }) {
  await page.evaluate(HOLD);
  await tap(page, '[data-strand-move]');
  await page.waitFor(`(() => { const p = ${PROBE}; return p && p.pending >= 1 && p.saved !== "Saved" && p; })()`);
  // a later change, queued behind the Move
  await page.evaluate(`${dispatch}(${q({ type: 'jot', text: 'Queued behind the Move.' })})`);
  await page.waitFor(`(() => { const p = ${PROBE}; return p && p.pending >= 2 && p; })()`);
  await fromElsewhere(run, { type: 'closePanel', group: run.wing.key });
  await page.evaluate(RELEASE);
  // the page comes back: the Move is dropped with its words, the jot is sent
  await page.waitFor(`(() => { const p = ${PROBE}; return p && p.saved === "Saved" && p.pending === 0 && p; })()`, 15000);
  const st = await serverState(run);
  assert.ok(st.jots.some((j) => j.text === 'Queued behind the Move.'), 'the later action was sent');
  assert.strictEqual(st.positions[BEN], undefined, 'Ben was not moved');
  assert.notStrictEqual((st.panels[run.wing.key] || {}).open, true, 'the panel stays down');
  assert.ok(!(await view(run)).panels.length, 'the players see no panel');
  const said = await page.evaluate(`document.querySelector(${q(notices)}).textContent`);
  assert.match(said, /Not moved: the fight's panel was taken down meanwhile/, `the GM is told: ${said}`);
  assert.deepStrictEqual((await page.evaluate(PROBE)).errors || [], []);
}

describe('a refused queued Move never stalls the page (Sol I1, PRENTICE M1)', { skip: browserSkip() }, () => {
  it('on the Stage: dropped with its notice; the page is back and the later jot is saved', async () => {
    const run = await stageRun();
    await withPage({}, async (page) => {
      await stageFightAtWing(page, run);
      await benStranded(page, run, 'window.StagePage.dispatch');
      await refusedMoveIsDropped(page, run, { dispatch: 'window.StagePage.dispatch', notices: '#notices' });
    });
  });
  it('on /: the same', async () => {
    const run = await stageRun();
    await withPage({ width: 1449, height: 900 }, async (page) => {
      await stageFightAtWing(page, run);
      await page.goto(`${run.base}/?probe=1`);
      await settled(page);
      await benStranded(page, run, 'window.RunSheetPage.dispatch');
      await refusedMoveIsDropped(page, run, { dispatch: 'window.RunSheetPage.dispatch', notices: '#hnotes' });
    });
  });
});

describe('a Stage Fight is one start action (PRENTICE M2)', { skip: browserSkip() }, () => {
  it('Fight where nobody stands sends one fightStart carrying the panel, and no openPanel; the place goes up', async () => {
    const run = await stageRun();
    await withPage({}, async (page) => {
      await page.goto(`${run.base}/stage?probe=1`);
      await ready(page);
      await page.evaluate(`window.StageScenes.select(${q(run.yard.key)})`);
      await page.waitFor(`!!document.querySelector("#dFight") && window.StageScenes.selected() === ${q(run.yard.key)}`);
      await page.evaluate('(() => { window.__sent = []; const d = window.StagePage.dispatch; window.StagePage.dispatch = (a) => { window.__sent.push(JSON.parse(JSON.stringify(a))); return d(a); }; return true; })()');
      await tap(page, '#dFight');
      await page.waitFor('!!window.StagePage.state().fight');
      await settled(page);
      const sent = await page.evaluate('window.__sent');
      const starts = sent.filter((a) => a.type === 'fightStart');
      assert.strictEqual(starts.length, 1, `one start: ${q(sent.map((a) => a.type))}`);
      assert.deepStrictEqual(starts[0].panel, { group: run.yard.key, place: YARD, downs: 0 }, 'the panel rides on the start, with the take-downs this page saw');
      assert.ok(!sent.some((a) => a.type === 'openPanel'), `no separate openPanel: ${q(sent.map((a) => a.type))}`);
      assert.strictEqual((await serverState(run)).panels[run.yard.key].open, true, 'the place is up');
      assert.ok((await view(run)).panels[0].order, 'with the order');
    });
  });
});

describe('the cut lists a beat of one place\'s own points (Sol I5, PRENTICE I2)', { skip: browserSkip() }, () => {
  it('on the Stage: a fight at The Road lists The Gate\'s point, then the beat\'s', async () => {
    const run = await stageRun();
    await withPage({}, async (page) => {
      await page.goto(`${run.base}/stage?probe=1`);
      await ready(page);
      await page.evaluate(`window.StageScenes.select(${q(run.road.key)})`);
      await page.waitFor(`!!document.querySelector("#dFight") && window.StageScenes.selected() === ${q(run.road.key)}`);
      await tap(page, '#dFight');
      await page.waitFor('!!window.StagePage.state().fight');
      await settled(page);
      await page.waitFor('!!document.querySelector("#fightPane #fightCut")');
      const cut = await page.evaluate(`(() => { const c = document.querySelector('#fightPane #fightCut');
        return { heads: Array.from(c.querySelectorAll('.ptplace'), (e) => e.textContent.trim()), pts: Array.from(c.querySelectorAll('.pts li .pt-t'), (e) => e.textContent.trim()) }; })()`);
      assert.deepStrictEqual(cut.heads, ['The Gate', 'Anywhere here']);
      assert.deepStrictEqual(cut.pts, ['The bar on the gate is cut halfway through.', 'A rider is seen on the ridge.']);
      const p = run.road.spots[0].points[0];
      await tap(page, `#fightPane [data-pt=${q(p.key)}]`);
      await settled(page);
      assert.strictEqual((await serverState(run)).points[p.key].mark, 'landed');
      assert.deepStrictEqual((await page.evaluate(PROBE)).errors, []);
    });
  });
});

describe('Clear all after a Fight here on / at a hub place (Sol review, minor)', { skip: browserSkip() }, () => {
  it('the fight records the place as its scene; on the Stage, Clear all focuses that place\'s row', async () => {
    const run = await stageRun();
    await withPage({ width: 1449, height: 900 }, async (page) => {
      await page.goto(`${run.base}/?probe=1`);
      await settled(page);
      await page.waitFor(`!!document.querySelector('#places [data-fplace=${q(YARD)}]')`);
      await tap(page, `#places [data-fplace=${q(YARD)}]`);
      await page.waitFor(`(() => { const p = ${PROBE}; return p && p.fight && p.saved === "Saved" && p.pending === 0 && p; })()`);
      let st = await serverState(run);
      assert.strictEqual(st.fight.beat, run.hub.key);
      assert.strictEqual(st.fight.scene, run.yard.key, 'the hub place is the fight\'s scene');
      // a status outstanding, so the after box offers Clear all; End through the page (not under test here)
      const row = st.fight.rows.find((r) => r.kind === 'pc');
      await page.evaluate(`window.RunSheetPage.dispatch(${q({ type: 'fightTick', fight: st.fight.id, row: row.id, in: true })})`);
      await page.evaluate(`window.RunSheetPage.dispatch(${q({ type: 'status', fight: st.fight.id, row: row.id, add: 'Prone' })})`);
      await page.evaluate(`window.RunSheetPage.dispatch(${q({ type: 'fightEnd', fight: st.fight.id })})`);
      await settled(page);
      st = await serverState(run);
      assert.strictEqual(st.fights.at(-1).scene, run.yard.key);
      await page.goto(`${run.base}/stage?probe=1`);
      await ready(page);
      await page.waitFor('!!document.querySelector("#fAfterAll")');
      await tap(page, '#fAfterAll');
      await page.waitFor('!document.querySelector("#afterFight")');
      await page.waitFor(`document.activeElement && document.activeElement.matches('#scenes [data-sel=${q(run.yard.key)}]')`);
      assert.deepStrictEqual((await page.evaluate(PROBE)).errors, []);
    });
  });
});
