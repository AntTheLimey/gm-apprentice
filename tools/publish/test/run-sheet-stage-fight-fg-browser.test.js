'use strict';
// Fix wave FG (the FE review pair, feature/stage 08b9b1f5..01c9a239), in a real browser against the real server, by real
// input only (helpers/cdp.js held clicks), never dispatchEvent or .click(). Setup that is not the behaviour under test goes
// through the page's own dispatch.
// - PRENTICE FE M2: a Stage Fight the server refuses leaves only the refusal, never "Fight at X: n in." first.
// - Sol FE Critical 2: `/`'s Fight here never names a creature the GM hid at the place (and its click sends the scene's
//   fingerprint: without it the server refuses the start as a page older than the sheet).
// - Sol FE Minor + PRENTICE: Put back up sends `regroup` from either page's click, so the fight moves to the key the panel
//   it opens answers to (a hub the Plan cut down to one place).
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
const ADA = 'Characters/PCs/Ada Moss.md';
const BEN = 'Characters/PCs/Ben Hart.md';
const LUCAN = 'Characters/NPCs/Lucan Grey.md';
const VENN = 'Characters/NPCs/Brother Venn.md';
const WYRM = 'Creatures/Glacier Wyrm.md';
const GATE = 'Locations/The Gate.md';
const S2 = 'Chapters/Chapter 1/Sessions/Session 02/';
const PLAN2 = `${S2}Session 02 - The Test - Plan.md`;
const q = (v) => JSON.stringify(v);

// a hub of two places, and the same hub cut down by the GM to the guest wing alone
const hubPlan = (places) => `---
type: session-plan
session: "[[Session 02 - The Test]]"
chapter: "[[Chapter 1]]"
---

## Session Intent

The abbey and the road.

## Planned Scenes

### Scene 1: The Abbey (hub)
**Where they can go**
${places.join('\n')}

### Scene 2: The Road
**Place:** [[The Gate]]
**Situation:** Frost and a long way to go.
`;
const WING = '- **The guest wing:** a warm room by the stair.';
const CHAPEL = '- **The chapel:** cold stone and a knife.';

const made = [];
const servers = [];
after(async () => {
  for (const t of servers) { try { await t.close(); } catch { /* closed already */ } }
  for (const d of made) fs.rmSync(d, { recursive: true, force: true });
});

async function serve(session, write) {
  const vault = fs.mkdtempSync(path.join(os.tmpdir(), 'rs-ffg-'));
  made.push(vault);
  fs.cpSync(PLAYERS, vault, { recursive: true });
  if (write) write(vault);
  const picked = pickSession(listSessions(vault), session, vault);
  assert.ok(picked.session, picked.error);
  const t = createTableServer({ vaultPath: vault, session: picked.session, party: [ADA, BEN], deps: { delayMs: 20, log: () => {} } });
  const port = await listenLocal(t.server, 0);
  servers.push(t);
  const base = `http://127.0.0.1:${port}`;
  const model = async () => (await (await fetch(`${base}/api/model`)).json()).model;
  return { ...t, vault, base, model: await model(), readModel: model };
}

const until = (page, test, ms) => page.waitFor(`(() => { const p = ${PROBE}; return p && (${test}) && p; })()`, ms);
const settled = (page) => until(page, 'p.saved === "Saved" && p.pending === 0');
const serverState = async (run) => (await (await fetch(`${run.base}/api/state`)).json()).state;
const view = async (run) => (await (await fetch(`${run.base}/api/players/view`)).json());
async function tap(page, sel) {
  await page.waitFor(`(() => { const e = document.querySelector(${q(sel)}); if (!e) return false; e.scrollIntoView({ block: 'nearest', inline: 'nearest' }); return true; })()`);
  const r = await page.click(sel);
  assert.ok(r.inView && r.hit, `click ${sel}: ${q(r)}`);
}
// another window's change, straight to the server
async function fromElsewhere(run, action) {
  const st = await (await fetch(`${run.base}/api/state`)).json();
  const res = await fetch(`${run.base}/api/actions`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ stateId: st.stateId, base: st.rev, actions: [{ id: `other-${Date.now()}`, ...action }], clientId: 'other' }) });
  assert.strictEqual(res.status, 200);
}
const orderNames = (v) => v.panels.flatMap((p) => (p.order ? p.order.rows.map((r) => r.name) : []));

describe('a Stage Fight the server refuses says only that (PRENTICE FE review, M2)', { skip: browserSkip() }, () => {
  it('the other window hid Lucan before this tab heard: Fight leaves the refusal, never "Fight at …: n in."', async () => {
    const run = await serve('Session 03 - Next');
    const hub = run.model.beats.find((b) => b.spots.length > 1);
    const spot = hub.spots[0].key;
    await withPage({}, async (page) => {
      await page.goto(`${run.base}/stage?probe=1`);
      await until(page, 'p.ready && p.saved === "Saved"');
      for (const a of [{ type: 'move', pc: ADA, to: { beat: hub.key, spot, title: hub.title } }, { type: 'sceneAdd', key: spot, note: LUCAN, kind: 'person' },
        { type: 'sceneAdd', key: spot, note: VENN, kind: 'person' }, { type: 'sceneUp', key: spot }]) await page.evaluate(`window.StagePage.dispatch(${q(a)})`);
      await settled(page);
      await page.evaluate(`window.StageScenes.select(${q(spot)})`);
      await page.waitFor('!!document.querySelector("#dFight")');
      // this tab stops hearing the server's state (as a tab whose news is still on its way): its next word is its own POST's
      await page.evaluate(`(() => { const f = window.fetch; window.fetch = (u, o) => (String(u).includes('/api/state') ? new Promise(() => {}) : f(u, o)); })()`);
      await fromElsewhere(run, { type: 'sceneHide', key: spot, note: LUCAN, hidden: true });
      await tap(page, '#dFight');
      const p = await until(page, 'p.pending === 0 && p.notes.some((n) => /The scene changed in another window/.test(n))');
      assert.ok(!p.notes.some((n) => /^Fight at /.test(n)), `only the refusal: ${q(p.notes)}`);
      assert.strictEqual((await serverState(run)).fight, null, 'no fight on the server');
      assert.deepStrictEqual(orderNames(await view(run)), []);
      assert.deepStrictEqual(p.errors, []);
    });
  });
});

describe('`/`\'s Fight here never names a creature hidden at the place (Sol FE review, Critical 2)', { skip: browserSkip() }, () => {
  it('the Wyrm Shown, then hidden on the Stage: Fight here starts (its click sends the scene\'s print) and the order names no Wyrm', async () => {
    const run = await serve('Session 03 - Next');
    const ash = run.model.beats[0];
    assert.strictEqual(ash.place, GATE);
    await withPage({ width: 1449, height: 900 }, async (page) => {
      await page.goto(`${run.base}/?probe=1`);
      await settled(page);
      // setup: Ada at the gate, its scene up with the Wyrm Shown, then the Stage's Hide of it
      for (const a of [{ type: 'move', pc: ADA, to: { beat: ash.key, spot: null, title: ash.title } }, { type: 'sceneUp', key: ash.key, people: [WYRM] },
        { type: 'show', group: ash.key, note: WYRM, on: true }, { type: 'sceneHide', key: ash.key, note: WYRM, hidden: true }]) await page.evaluate(`window.RunSheetPage.dispatch(${q(a)})`);
      await settled(page);
      const st0 = await serverState(run);
      assert.ok(st0.shownEver[WYRM] && st0.scenes[ash.key].hidden.includes(WYRM), 'Shown once, hidden now');
      await tap(page, `#places [data-fplace="${GATE}"]`);
      await until(page, 'p.fight && p.saved === "Saved" && p.pending === 0');
      const st = await serverState(run);
      assert.ok(st.fight, `the fight runs (the click sent the scene's print): ${q((await page.evaluate(PROBE)).notes)}`);
      assert.strictEqual(st.fight.scene, ash.key);
      const wyrm = st.fight.rows.find((r) => r.note === WYRM);
      assert.ok(wyrm, 'the planned Wyrm is in the GM\'s fight');
      assert.strictEqual(wyrm.seen, false, 'unseen');
      const names = orderNames(await view(run));
      assert.ok(names.length > 0, 'the players have the order');
      assert.ok(!names.some((n) => /Wyrm/.test(n)), `the order never names it: ${q(names)}`);
      assert.deepStrictEqual((await page.evaluate(PROBE)).errors || [], []);
    });
  });

  it('a prep scene nobody has acted on, whose note keeps the Wyrm hidden: Fight here (the Wyrm Shown elsewhere before) names no Wyrm', async () => {
    const PLAN3 = 'Chapters/Chapter 1/Sessions/Session 03/Session 03 - Next - Plan.md';
    const run = await serve('Session 03 - Next', (v) => {
      fs.writeFileSync(path.join(v, 'Chapters/Chapter 1/Scenes/Ashfall.md'), '---\ntype: scene\nchapter: "[[Chapter 1]]"\nstatus: planned\nplayed_in: []\nentities: ["[[Glacier Wyrm]]"]\nhidden: ["[[Glacier Wyrm]]"]\nlocations: ["[[The Gate]]"]\n---\n\nThe wyrm waits under the ice.\n');
      const f = path.join(v, PLAN3);
      fs.writeFileSync(f, fs.readFileSync(f, 'utf8').replace('### Scene 1: Ashfall Reckoning', '### Scene 1: [[Ashfall]]'));
    });
    const ash = run.model.beats[0];
    const sc = run.model.scenes.find((x) => x.key === ash.key);
    assert.ok(ash.place === GATE && ash.foes.some((x) => x.note === WYRM), `the beat at the gate plans the Wyrm: ${q(ash.title)}`);
    assert.deepStrictEqual(sc && sc.hidden, [WYRM], 'the scene note keeps it hidden');
    const hub = run.model.beats.find((b) => b.spots.length > 1);
    await withPage({ width: 1449, height: 900 }, async (page) => {
      await page.goto(`${run.base}/?probe=1`);
      await settled(page);
      // setup: Ada at the gate; the Wyrm Shown once at another place (so it would start seen)
      for (const a of [{ type: 'move', pc: ADA, to: { beat: ash.key, spot: null, title: ash.title } }, { type: 'show', group: hub.spots[0].key, note: WYRM, on: true },
        { type: 'show', group: hub.spots[0].key, note: WYRM, on: false }]) await page.evaluate(`window.RunSheetPage.dispatch(${q(a)})`);
      await settled(page);
      const st0 = await serverState(run);
      assert.ok(st0.shownEver[WYRM] && !(st0.scenes && st0.scenes[ash.key]), 'Shown once; the scene has no entry yet');
      await tap(page, `#places [data-fplace="${GATE}"]`);
      await until(page, 'p.fight && p.saved === "Saved" && p.pending === 0');
      const st = await serverState(run);
      assert.ok(st.fight && st.fight.scene === ash.key);
      assert.strictEqual(st.fight.rows.find((r) => r.note === WYRM).seen, false, 'unseen');
      const names = orderNames(await view(run));
      assert.ok(names.length > 0 && !names.some((n) => /Wyrm/.test(n)), `the order never names it: ${q(names)}`);
      assert.deepStrictEqual((await page.evaluate(PROBE)).errors || [], []);
    });
  });
});

// The fight at the guest wing; the Plan then cut the hub down to the guest wing alone (it answers to the hub's own key),
// and every panel taken down: Put back up opens the hub's panel and must move the fight there (`regroup`)
async function cutHubRun() {
  const run = await serve('Session 02 - The Test', (v) => fs.writeFileSync(path.join(v, PLAN2), hubPlan([WING, CHAPEL])));
  const hub = run.model.beats.find((b) => b.title.startsWith('The Abbey'));
  const wing = hub.spots.find((s) => s.name === 'The guest wing');
  assert.ok(wing && hub.spots.length === 2, `the Plan reads: ${q(hub.spots)}`);
  return { ...run, hub, wing };
}
async function fightAtWing(page, run) {
  await page.goto(`${run.base}/stage?probe=1`);
  await until(page, 'p.ready && p.saved === "Saved"');
  await page.evaluate(`window.StagePage.dispatch(${q({ type: 'move', pc: ADA, to: { beat: run.hub.key, spot: run.wing.key, title: run.hub.title } })})`);
  await settled(page);
  await page.evaluate(`window.StageScenes.select(${q(run.wing.key)})`);
  await tap(page, '#dFight');
  await until(page, 'p.fight && p.saved === "Saved" && p.pending === 0');
  assert.strictEqual((await serverState(run)).fight.scene, run.wing.key);
  // the GM cuts the hub down to the guest wing alone
  fs.writeFileSync(path.join(run.vault, PLAN2), hubPlan([WING]));
  const end = Date.now() + 8000;
  let m = null;
  while (Date.now() < end) {
    m = await run.readModel();
    const h = m.beats.find((b) => b.key === run.hub.key);
    if (h && h.spots.length === 1) break;
    await new Promise((r) => { setTimeout(r, 100); });
  }
  const h = m.beats.find((b) => b.key === run.hub.key);
  assert.ok(h && h.spots.length === 1 && h.spots[0].key === run.wing.key, `the hub is the guest wing alone, same key: ${q(h && h.spots)}`);
}
const regrouped = async (run) => {
  const end = Date.now() + 8000;
  let st = null;
  while (Date.now() < end) {
    st = await serverState(run);
    if (st.fight && st.fight.scene === run.hub.key) return st;
    await new Promise((r) => { setTimeout(r, 60); });
  }
  assert.fail(`the fight never moved to the hub's key: ${q(st && st.fight && { scene: st.fight.scene, groups: st.fight.groups })}`);
  return null;
};

describe('Put back up sends `regroup` from either page\'s click (Sol FE review, Minor; PRENTICE)', { skip: browserSkip() }, () => {
  it('the Stage: "▶ Put … back up" moves the fight to the hub\'s key, and the players\' panel carries the order', async () => {
    const run = await cutHubRun();
    await withPage({}, async (page) => {
      await fightAtWing(page, run);
      await page.goto(`${run.base}/stage?probe=1`);
      await until(page, 'p.ready && p.saved === "Saved" && p.fight');
      for (const k of [run.wing.key, run.hub.key]) await page.evaluate(`window.StagePage.dispatch(${q({ type: 'closePanel', group: k })})`);
      await settled(page);
      await page.waitFor(`!!document.querySelector('#strandUp[data-strand-up=${q(run.hub.key)}]')`);
      await tap(page, '#strandUp');
      const st = await regrouped(run);
      assert.deepStrictEqual(st.fight.groups, [run.hub.key]);
      const end = Date.now() + 8000;
      let v = null;
      while (Date.now() < end && !(v && v.panels.some((p) => p.order))) { v = await view(run); await new Promise((r) => { setTimeout(r, 60); }); }
      assert.ok(v.panels.some((p) => p.order), `the panel carries the order: ${q(v.panels)}`);
      assert.deepStrictEqual((await page.evaluate(PROBE)).errors, []);
    });
  });

  it('/: "▶ Put … back up" moves the fight to the hub\'s key', async () => {
    const run = await cutHubRun();
    await withPage({ width: 1449, height: 900 }, async (page) => {
      await fightAtWing(page, run);
      await page.goto(`${run.base}/?probe=1`);
      await until(page, 'p.fight && p.saved === "Saved" && p.pending === 0');
      for (const k of [run.wing.key, run.hub.key]) await page.evaluate(`window.RunSheetPage.dispatch(${q({ type: 'closePanel', group: k })})`);
      await settled(page);
      await page.waitFor(`!!document.querySelector('#strandUp[data-strand-up=${q(run.hub.key)}]')`);
      await tap(page, '#strandUp');
      const st = await regrouped(run);
      assert.deepStrictEqual(st.fight.groups, [run.hub.key]);
      assert.deepStrictEqual((await page.evaluate(PROBE)).errors || [], []);
    });
  });
});
