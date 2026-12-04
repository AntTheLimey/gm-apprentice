'use strict';
// Fix wave FY (the review of feature/stage 9060d081..d1c0aa16), in a real browser against the real server, by real input
// only (helpers/cdp.js held clicks), never dispatchEvent or .click(). Setup that is not the behaviour under test goes
// through the page's own dispatch.
// - PRENTICE Important 2: while a fight runs on the Stage at a hub place, the fight's cut lists that place's own Points to
//   land first (tickable, the same marks and Table Log line), then the beat's.
// - Sol Important 2: focus on a point in the fight's cut stays there through a redraw, though the hidden scene details
//   hold the same point (Stage and /).
// - Sol Minor 1: after End at a hub place, Clear all puts focus on that place's scene row.
// - PRENTICE Minor 1: Fight here on / at a place whose panel is All off keeps it off (as the Stage's Fight does).
// The Stage vault is the players fixture, Session 02, with its Plan swapped for one with a hub whose places have points of
// their own (as run-sheet-stage-points-browser.test.js has it). The / vault is the run-sheet-app fixture.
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
const APP = path.join(__dirname, 'fixtures', 'run-sheet-app');
const S2 = 'Chapters/Chapter 1/Sessions/Session 02/';
const PLAN = `${S2}Session 02 - The Test - Plan.md`;
const LOG = `${S2}Session 02 - The Test - Table Log.md`;
const ADA = 'Characters/PCs/Ada Moss.md';
const BEN = 'Characters/PCs/Ben Hart.md';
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
- **The chapel:** [[Sister Fen]], caught with a knife.
- **The walls:** the lamp carvings.

**Points to land**
- [ ] The abbey bell rings once before dawn.

**Points to land** (at the guest wing)
- [ ] Brother Ash offers to carry a letter to the coast.
- [ ] The fire is the only warm room in the abbey.

**Points to land** (at The chapel)
- [ ] The knife belongs to Sister Fen, and she is not sorry.

### Scene 2: The Road
**Place:** [[The Gate]]
**Situation:** Frost and a long way to go.

**Points to land**
- [ ] Ada spots the tracks at the gate.
- [ ] A rider is seen on the ridge.
`;

const made = [];
const servers = [];
after(async () => {
  for (const t of servers) { try { await t.close(); } catch { /* closed already */ } }
  for (const d of made) fs.rmSync(d, { recursive: true, force: true });
});

async function serve(src, session, write) {
  const vault = fs.mkdtempSync(path.join(os.tmpdir(), 'rs-ffy-'));
  made.push(vault);
  fs.cpSync(src, vault, { recursive: true });
  if (write) write(vault);
  const picked = pickSession(listSessions(vault), session, vault);
  assert.ok(picked.session, picked.error);
  const t = createTableServer({ vaultPath: vault, session: picked.session, party: [ADA, BEN], deps: { delayMs: 20, log: () => {} } });
  const port = await listenLocal(t.server, 0);
  servers.push(t);
  const base = `http://127.0.0.1:${port}`;
  const model = (await (await fetch(`${base}/api/model`)).json()).model;
  return { ...t, vault, base, model };
}
async function stageRun() {
  const run = await serve(PLAYERS, 'Session 02 - The Test', (v) => fs.writeFileSync(path.join(v, PLAN), PLAN_TEXT));
  const hub = run.model.beats.find((b) => b.title.startsWith('The Abbey'));
  const road = run.model.beats.find((b) => b.title === 'The Road');
  assert.ok(hub && hub.spots.length === 3 && road, `the Plan reads: ${run.model.beats.map((b) => b.title)}`);
  const wing = hub.spots.find((s) => s.name === 'The guest wing');
  assert.strictEqual(wing.points.length, 2, 'the guest wing has two points of its own');
  return { ...run, hub, road, wing };
}

const ready = (page) => page.waitFor(`(() => { const p = ${PROBE}; return p && p.ready && p.saved === "Saved" && p; })()`);
const settled = (page) => page.waitFor(`(() => { const p = ${PROBE}; return p && p.saved === "Saved" && p.pending === 0 && p; })()`);
async function tap(page, sel) {
  const r = await page.click(sel);
  assert.ok(r.inView && r.hit, `click ${sel}: ${q(r)}`);
}
const serverState = async (run) => (await (await fetch(`${run.base}/api/state`)).json()).state;
const view = async (run) => (await (await fetch(`${run.base}/api/players/view`)).json());
// another window's change, straight to the server: this page hears it and redraws
async function fromElsewhere(run, action) {
  const st = await serverState(run);
  const res = await fetch(`${run.base}/api/actions`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ stateId: st.stateId, base: st.rev, actions: [{ id: `other-${Date.now()}`, ...action }], clientId: 'other' }) });
  assert.strictEqual(res.status, 200);
}
const waitFile = async (file, re) => {
  const end = Date.now() + 8000;
  let t = '';
  while (Date.now() < end) {
    try { t = fs.readFileSync(file, 'utf8'); } catch { /* not there yet */ }
    if (re.test(t)) return t;
    await new Promise((r) => { setTimeout(r, 60); });
  }
  assert.fail(`the Table Log never matched ${re}: ${t}`);
};
// where the focus is: the closest pane with an id, and the control's own keys
const focusAt = (page) => page.evaluate(`(() => { const a = document.activeElement; if (!a || a === document.body) return null;
  return { pane: (a.closest('#fightCut') && 'cut') || (a.closest('#detail') && 'detail') || (a.closest('#sheet') && 'sheet') || 'other', ptfocus: a.dataset.ptfocus || null, pt: a.dataset.pt || null }; })()`);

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
  await page.waitFor('!!document.querySelector("#fightPane #fightCut")');
}

describe('the fight\'s cut lists its hub place\'s own points (PRENTICE review I2)', { skip: browserSkip() }, () => {
  it('on the Stage: the place\'s points first under its name, then the beat\'s; a tick marks it and the Table Log says so', async () => {
    const run = await stageRun();
    await withPage({}, async (page) => {
      await stageFightAtWing(page, run);
      const st0 = await serverState(run);
      assert.strictEqual(st0.fight.scene, run.wing.key);
      const cut = await page.evaluate(`(() => { const c = document.querySelector('#fightPane #fightCut');
        return { heads: Array.from(c.querySelectorAll('.ptplace'), (e) => e.textContent.trim()), pts: Array.from(c.querySelectorAll('.pts li .pt-t'), (e) => e.textContent.trim()) }; })()`);
      assert.deepStrictEqual(cut.heads, ['The guest wing', 'Anywhere here']);
      assert.deepStrictEqual(cut.pts, ['Brother Ash offers to carry a letter to the coast.', 'The fire is the only warm room in the abbey.', 'The abbey bell rings once before dawn.']);
      // visible while the fight runs (the details are not)
      assert.notStrictEqual(await page.evaluate('document.querySelector("#fightPane #fightCut .ptplace").offsetParent'), null, 'the place\'s points are on screen');
      const p = run.wing.points[0];
      await tap(page, `#fightPane [data-pt=${q(p.key)}]`);
      await settled(page);
      const st = await serverState(run);
      assert.strictEqual(st.points[p.key].mark, 'landed');
      assert.strictEqual(st.points[p.key].beatTitle, `${run.hub.title} · The guest wing`);
      await page.waitFor(`document.querySelector('#fightPane [data-pt=${q(p.key)}]').classList.contains('landed')`);
      await waitFile(path.join(run.vault, LOG), new RegExp(`- ${run.hub.title.replace(/[()]/g, '\\$&')} · The guest wing: Brother Ash offers to carry a letter`));
      // tried and missed, by its small button
      const p2 = run.wing.points[1];
      await tap(page, `#fightPane [data-ptalt="missed"][data-ptkey=${q(p2.key)}]`);
      await settled(page);
      assert.strictEqual((await serverState(run)).points[p2.key].mark, 'missed');
      assert.deepStrictEqual((await page.evaluate(PROBE)).errors, []);
    });
  });
});

describe('focus on a point in the fight\'s cut survives a redraw (Sol review, Important 2)', { skip: browserSkip() }, () => {
  it('on the Stage: the details hold the same point; focus stays in the cut through its own click and another window\'s change', async () => {
    const run = await stageRun();
    await withPage({}, async (page) => {
      await stageFightAtWing(page, run);
      // the beat's own point: the cut drew it before this fix too, so this checks the focus alone
      const p = run.hub.points[0];
      assert.ok(await page.evaluate(`!!document.querySelector('#detail [data-ptfocus=${q(`${p.key}:missed`)}]')`), 'the details hold the same point, earlier on the page');
      await tap(page, `#fightPane [data-ptfocus=${q(`${p.key}:missed`)}]`);
      await settled(page);
      assert.deepStrictEqual(await focusAt(page), { pane: 'cut', ptfocus: `${p.key}:missed`, pt: null }, 'after its own click');
      const before = (await page.evaluate(PROBE)).rev;
      await fromElsewhere(run, { type: 'jot', text: 'From the other tab.' });
      await page.waitFor(`(() => { const p = ${PROBE}; return p && p.rev > ${before} && p; })()`);
      assert.deepStrictEqual(await focusAt(page), { pane: 'cut', ptfocus: `${p.key}:missed`, pt: null }, 'after another window\'s change');
      assert.deepStrictEqual((await page.evaluate(PROBE)).errors, []);
    });
  });

  // On / the cut takes the beat's place in the pane, so the point is drawn once: the cut's scoped key and the full beat's
  // plain one each keep focus through a redraw (no change to / elsewhere)
  it('on /: focus stays on a point in the cut, and on the same point in the full beat', async () => {
    const run = await stageRun();
    await withPage({ width: 1449, height: 900 }, async (page) => {
      await page.goto(`${run.base}/?probe=1`);
      await settled(page);
      const key = run.road.key;
      await page.evaluate(`window.RunSheetPage.dispatch(${q({ type: 'move', pc: ADA, to: { beat: key, spot: null, title: 'The Road' } })})`);
      await settled(page);
      await page.waitFor(`!!document.querySelector('[id="beat:${key}"] [data-fight]')`);
      await tap(page, `[id="beat:${key}"] [data-fight]`);
      await page.waitFor('!!document.querySelector("#fightCut")');
      await settled(page);
      const p = run.road.points[0];
      const k = `${p.key}:missed`;
      await tap(page, `#fightCut [data-ptfocus=${q(k)}]`);
      await settled(page);
      assert.deepStrictEqual(await focusAt(page), { pane: 'cut', ptfocus: k, pt: null });
      let before = (await page.evaluate(PROBE)).rev;
      await fromElsewhere(run, { type: 'jot', text: 'From the other tab.' });
      await page.waitFor(`(() => { const p = ${PROBE}; return p && p.rev > ${before} && p; })()`);
      assert.deepStrictEqual(await focusAt(page), { pane: 'cut', ptfocus: k, pt: null });
      // the full beat in the pane: its point keeps its own (plain) key's focus as before
      await tap(page, '#fightCut [data-pane="beat"]');
      await page.waitFor(`!document.querySelector("#fightCut") && !!document.querySelector('#sheet [data-ptfocus=${q(k)}]')`);
      await tap(page, `#sheet [data-ptfocus=${q(k)}]`);
      await settled(page);
      assert.deepStrictEqual(await focusAt(page), { pane: 'sheet', ptfocus: k, pt: null });
      before = (await page.evaluate(PROBE)).rev;
      await fromElsewhere(run, { type: 'jot', text: 'Again from the other tab.' });
      await page.waitFor(`(() => { const p = ${PROBE}; return p && p.rev > ${before} && p; })()`);
      assert.deepStrictEqual(await focusAt(page), { pane: 'sheet', ptfocus: k, pt: null });
      assert.deepStrictEqual((await page.evaluate(PROBE)).errors || [], []);
    });
  });
});

describe('Clear all after a fight at a hub place (Sol review, Minor 1)', { skip: browserSkip() }, () => {
  it('focus goes to that place\'s scene row', async () => {
    const run = await stageRun();
    await withPage({}, async (page) => {
      await stageFightAtWing(page, run);
      const f = await page.evaluate('window.StagePage.state().fight');
      const ada = f.rows.find((r) => r.note === ADA);
      await page.evaluate(`window.StagePage.dispatch(${q({ type: 'status', fight: f.id, row: ada.id, add: 'Prone' })})`);
      await settled(page);
      await page.waitFor('!!document.querySelector("#fEnd")');
      await tap(page, '#fEnd');
      await tap(page, '#fEnd');
      await page.waitFor('!window.StagePage.state().fight && !!document.querySelector("#fAfterAll")');
      await settled(page);
      assert.strictEqual((await serverState(run)).fights.at(-1).scene, run.wing.key);
      await tap(page, '#fAfterAll');
      await page.waitFor('!document.querySelector("#afterFight")');
      await page.waitFor(`document.activeElement && document.activeElement.matches('#scenes [data-sel=${q(run.wing.key)}]')`);
      assert.deepStrictEqual((await page.evaluate(PROBE)).errors, []);
    });
  });
});

describe('Fight here on / keeps an All-off panel off (PRENTICE review M1, decision 2)', { skip: browserSkip() }, () => {
  it('nobody at The Gate, its panel up and All off: Fight here starts the fight and the players see nothing', async () => {
    const GATE_NOTE = 'Locations/The Gate.md';
    const run = await serve(APP, 'Session 02 - The Test');
    const gate = run.model.beats[0];
    await withPage({ width: 1449, height: 900 }, async (page) => {
      await page.goto(`${run.base}/?probe=1`);
      await settled(page);
      for (const a of [{ type: 'openPanel', group: gate.key }, { type: 'panelPart', group: gate.key, part: 'all', on: false }]) {
        await page.evaluate(`window.RunSheetPage.dispatch(${q(a)})`);
      }
      await settled(page);
      assert.deepStrictEqual((await view(run)).panels, []);
      await tap(page, `#places [data-fplace="${GATE_NOTE}"]`);
      await page.waitFor(`(() => { const p = ${PROBE}; return p && p.fight && p.saved === "Saved" && p.pending === 0 && p; })()`);
      const st = await serverState(run);
      assert.ok(st.fight, 'the fight runs');
      assert.strictEqual(st.fight.beat, gate.key);
      assert.strictEqual(st.panels[gate.key].allOff, true, 'All off is kept');
      assert.deepStrictEqual((await view(run)).panels, [], 'the players see nothing');
      // and with the panel down (not up at all), Fight here still puts the place up as its own panel (#914)
      await page.evaluate(`window.RunSheetPage.dispatch(${q({ type: 'fightEnd', fight: st.fight.id })})`);
      await page.evaluate(`window.RunSheetPage.dispatch(${q({ type: 'closePanel', group: gate.key })})`);
      await settled(page);
      await page.waitFor(`!!document.querySelector('#places [data-fplace="${GATE_NOTE}"]')`);
      await tap(page, `#places [data-fplace="${GATE_NOTE}"]`);
      await page.waitFor(`(() => { const p = ${PROBE}; return p && p.fight && p.saved === "Saved" && p.pending === 0 && p; })()`);
      const st2 = await serverState(run);
      const up = Object.keys(st2.panels).filter((k) => st2.panels[k].open === true);
      assert.strictEqual(up.length, 1, `one panel of its own: ${q(st2.panels)}`);
      const v = await view(run);
      assert.strictEqual(v.panels.length, 1);
      assert.ok(v.panels[0].order, 'with the order');
      assert.deepStrictEqual((await page.evaluate(PROBE)).errors || [], []);
    });
  });
});
