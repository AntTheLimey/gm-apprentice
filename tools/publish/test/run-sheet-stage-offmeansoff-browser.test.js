'use strict';
// The GM's decisions from the Stage fight prototype round (2026-12-04), in a real browser against the real server, by
// real input only (helpers/cdp.js held clicks), never dispatchEvent or .click():
// - decision 2, off means off: a running fight never puts up, keeps up or un-hides a panel the GM switched off; Take it
//   down works on the fight's panel mid-fight, on the Stage (panel chip, scene row ■, details) and on / (Hide, ✕, All);
//   the fight keeps running GM-side. Fight on a hidden or All-off panel keeps the GM's switches through Fight and End.
// - decision 7, two tigers: a creature both on the scene's panel and planned by the beat is one fight row.
// - decision 9, the xN count: none on a PC or companion; a quiet + at one; - xN + above (cap 20).
// - open question 2: ▶ again never brings back a person the GM hid on the scene.
// The fixture is run-sheet-players, Session 03 - Next: beat 0 (Ashfall Reckoning) plans the Rime Imp, a creature that is
// in the cast too, and Lucan Grey is the party's companion.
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
const FIXTURE = path.join(__dirname, 'fixtures', 'run-sheet-players');
const PARTY = ['Characters/PCs/Ada Moss.md', 'Characters/PCs/Ben Hart.md'];
const [ADA] = PARTY;
const GILT = 'Characters/NPCs/Masked Gilt.md';
const IMP = 'Creatures/Rime Imp.md';
const ABBOT = 'Characters/NPCs/Hidden Abbot.md';
const LUCAN = 'Characters/NPCs/Lucan Grey.md';
const q = (v) => JSON.stringify(v);

const mine = [];
const servers = [];
after(async () => {
  for (const t of servers) { try { await t.close(); } catch { /* closed already */ } }
  for (const d of mine) fs.rmSync(d, { recursive: true, force: true });
});

async function startPlayers() {
  const vault = fs.mkdtempSync(path.join(os.tmpdir(), 'rs-offmeansoff-'));
  mine.push(vault);
  fs.cpSync(FIXTURE, vault, { recursive: true });
  const picked = pickSession(listSessions(vault), 'Session 03 - Next', vault);
  assert.ok(picked.session, picked.error);
  const t = createTableServer({ vaultPath: vault, session: picked.session, party: PARTY, deps: { delayMs: 20, log: () => {} } });
  const port = await listenLocal(t.server, 0);
  servers.push(t);
  const base = `http://127.0.0.1:${port}`;
  const model = (await (await fetch(`${base}/api/model`)).json()).model;
  return { ...t, base, model, key: model.beats[0].key };
}

const view = async (run) => (await (await fetch(`${run.base}/api/players/view`)).json());
const serverState = async (run) => (await (await fetch(`${run.base}/api/state`)).json()).state;
const ready = (page) => page.waitFor(`(() => { const p = ${PROBE}; return p && p.ready && p.saved === "Saved" && p; })()`);
const settled = (page) => page.waitFor(`(() => { const p = ${PROBE}; return p && p.saved === "Saved" && p.pending === 0 && p; })()`);
async function tap(page, sel) {
  const r = await page.click(sel);
  assert.ok(r.inView && r.hit, `click ${sel}: ${q(r)}`);
}
async function open(page, run) {
  await page.goto(`${run.base}/stage?probe=1`);
  return ready(page);
}
const act = (page, a) => page.evaluate(`window.StageScenes.act(${q(a)})`);
const rows = (page) => page.evaluate('(window.StagePage.state().fight || { rows: [] }).rows.map((r) => ({ note: r.note, kind: r.kind, name: r.name, copy: r.copy, in: r.in }))');
// the beat's scene with Gilt and the Imp, the Abbot hidden, Ada planned; the rest taken out
async function setUp(page, run, extra) {
  await open(page, run);
  const key = run.key;
  await act(page, { type: 'scenePc', key, pc: ADA, on: true });
  for (const n of run.model.scenes.find((x) => x.key === key).people.map((x) => x.note)) {
    if (n !== GILT && n !== IMP && n !== ABBOT) await act(page, { type: 'sceneRemove', key, note: n });
  }
  await act(page, { type: 'sceneHide', key, note: ABBOT, hidden: true });
  for (const a of extra || []) await act(page, a);
  await settled(page);
  return key;
}
async function select(page, key) {
  await page.evaluate(`window.StageScenes.select(${q(key)})`);
  await page.waitFor('!!document.querySelector("#detail .dhead")');
}
async function fightHere(page, key) {
  await select(page, key);
  await page.waitFor('!!document.querySelector("#dFight")');
  await tap(page, '#dFight');
  await page.waitFor('!!window.StagePage.state().fight');
  await settled(page);
}
async function putUp(page, key) {
  await tap(page, `#scenes [data-go=${q(key)}]`);
  await page.waitFor(`!!document.querySelector('#scenes [data-down=${q(key)}]')`);
  await settled(page);
}
// polls the players' view until `test(v)` holds
async function viewUntil(run, test, what) {
  const end = Date.now() + 8000;
  let v = null;
  while (Date.now() < end) {
    v = await view(run);
    if (test(v)) return v;
    await new Promise((r) => setTimeout(r, 60));
  }
  assert.fail(`${what}: ${q(v)}`);
}

describe('off means off mid-fight (decision 2)', { skip: browserSkip() }, () => {
  // Decision 1 (the fight runs in the Stage) hides the details while the fight runs: the details' ■ is taken down while the
  // fight is paused, which brings the details back; the live panel chip and the scene row ■ stay in reach mid-fight.
  it('on the Stage, the panel chip and the scene row ■ mid-fight, and the details paused, each take the fight\'s panel down; the fight runs on', async () => {
    const run = await startPlayers();
    await withPage({}, async (page) => {
      const key = await setUp(page, run);
      await putUp(page, key);
      await fightHere(page, key);
      const fid = await page.evaluate('window.StagePage.state().fight.id');
      const up = await viewUntil(run, (v) => v.panels.length === 1 && v.panels[0].order, 'the fight\'s panel with the order');
      assert.ok(up.panels[0].order.rows.length >= 3);
      assert.strictEqual(await page.evaluate('document.querySelector("#dDown").offsetParent'), null, 'the details (and their ■) give way to the running fight');
      for (const sel of [`#panels [data-panel=${q(key)}] [data-down]`, `#scenes [data-down=${q(key)}]`, '#dDown']) {
        if (sel === '#dDown') {
          await tap(page, '#fPause');
          await page.waitFor('!!document.querySelector("#fResume")');
        }
        await select(page, key);
        await page.waitFor(`!!document.querySelector(${q(sel)})`);
        assert.strictEqual(await page.evaluate(`document.querySelector(${q(sel)}).disabled`), false, `${sel} is live mid-fight`);
        await tap(page, sel);
        await page.waitFor(`!!document.querySelector('#scenes [data-go=${q(key)}]')`);
        await settled(page);
        await viewUntil(run, (v) => v.panels.length === 0, `${sel}: the players see no panel`);
        const st = await serverState(run);
        assert.ok(st.fight && st.fight.id === fid, `${sel}: the fight keeps running`);
        assert.ok(!(await page.evaluate(`!!document.querySelector('#panels [data-panel=${q(key)}]')`)), `${sel}: no chip for it`);
        // ▶ brings it back, with the order
        await putUp(page, key);
        await viewUntil(run, (v) => v.panels.length === 1 && v.panels[0].order, `${sel}: back up with the order`);
      }
      await tap(page, '#fResume');
      await page.waitFor('!!document.querySelector("#fNext")');
      assert.deepStrictEqual((await page.evaluate(PROBE)).errors, []);
    });
  });

  it('on /, Hide, ✕ and All take the fight\'s panel down mid-fight (paused); the fight runs on', async () => {
    const run = await startPlayers();
    await withPage({}, async (page) => {
      const key = await setUp(page, run);
      await putUp(page, key);
      await fightHere(page, key);
      const fid = await page.evaluate('window.StagePage.state().fight.id');
      await page.goto(`${run.base}/?probe=1`);
      await page.waitFor('!!document.querySelector("#fPause")');
      await tap(page, '#fPause');
      await page.waitFor(`!!document.querySelector('[id="beat:${key}"] [data-hidebeat]') && !!document.querySelector('#pvctl [data-pclose=${q(key)}]')`);
      const steps = [
        { sel: `[id="beat:${key}"] [data-hidebeat]`, back: `[id="beat:${key}"] [data-showbeat]` },
        { sel: `#pvctl [data-pclose=${q(key)}]`, back: `#pvctl [data-popen=${q(key)}]` },
        { sel: `#pvctl [data-ppart="all"][data-pg=${q(key)}]`, back: `#pvctl [data-ppart="all"][data-pg=${q(key)}]` },
      ];
      for (const { sel, back } of steps) {
        await page.waitFor(`!!document.querySelector(${q(sel)}) && !document.querySelector(${q(sel)}).disabled`);
        await tap(page, sel);
        await viewUntil(run, (v) => v.panels.length === 0, `${sel}: the players see no panel`);
        const st = await serverState(run);
        assert.ok(st.fight && st.fight.id === fid, `${sel}: the fight keeps running`);
        await page.waitFor(`!!document.querySelector(${q(back)})`);
        await tap(page, back);
        await viewUntil(run, (v) => v.panels.length === 1 && v.panels[0].order, `${sel}: back up with the order`);
      }
      // Resume draws the order again
      await page.waitFor('!!document.querySelector("#fResume")');
      await tap(page, '#fResume');
      await page.waitFor('!!document.querySelector("#fNext") || !!document.querySelector("#fPause")');
      assert.deepStrictEqual((await page.evaluate(PROBE)).errors || [], []);
    });
  });

  it('Fight on a panel taken down (hidden, PCs there) keeps it hidden: nothing reaches the players', async () => {
    const run = await startPlayers();
    await withPage({}, async (page) => {
      const key = await setUp(page, run);
      await putUp(page, key);
      // Ada stands there (▶ placed her): ■ hides the panel and keeps it on the list
      await tap(page, `#scenes [data-down=${q(key)}]`);
      await page.waitFor(`!!document.querySelector('#scenes [data-go=${q(key)}]')`);
      await settled(page);
      assert.strictEqual((await serverState(run)).panels[key].hidden, true);
      await fightHere(page, key);
      const st = await serverState(run);
      assert.strictEqual(st.panels[key].hidden, true, 'still hidden through Fight');
      assert.notStrictEqual(st.panels[key].open, true, 'never reopened');
      assert.deepStrictEqual((await view(run)).panels, [], 'the players see nothing');
      // the pinned roster rule: the panel is off the screen, so no PC is ticked and the roster less the hidden comes in
      const on = (await rows(page)).filter((r) => r.in).map((r) => r.note).sort();
      assert.deepStrictEqual(on, [GILT, IMP].sort());
    });
  });

  it('Fight on an All-off panel keeps All off through Fight and End', async () => {
    const run = await startPlayers();
    await withPage({}, async (page) => {
      const key = await setUp(page, run);
      await putUp(page, key);
      await page.evaluate(`window.StagePage.dispatch(${q({ type: 'panelPart', group: key, part: 'all', on: false })})`);
      await settled(page);
      await fightHere(page, key);
      let st = await serverState(run);
      assert.strictEqual(st.panels[key].allOff, true, 'All off kept through Fight');
      assert.deepStrictEqual((await view(run)).panels, [], 'the players see nothing');
      assert.deepStrictEqual((await rows(page)).filter((r) => r.in).map((r) => r.note).sort(), [GILT, IMP].sort(), 'the roster less the hidden, no PC');
      // End fight on / (two clicks)
      await page.goto(`${run.base}/?probe=1`);
      await page.waitFor('!!document.querySelector("#fEnd")');
      await tap(page, '#fEnd');
      await tap(page, '#fEnd');
      const end = Date.now() + 8000;
      while (Date.now() < end && (await serverState(run)).fight) await new Promise((r) => setTimeout(r, 60));
      st = await serverState(run);
      assert.ok(!st.fight, 'ended');
      assert.strictEqual(st.panels[key].allOff, true, 'All off kept through End');
      assert.deepStrictEqual((await view(run)).panels, []);
    });
  });
});

describe('two tigers (decision 7): a creature on the panel and planned by the beat is one row', { skip: browserSkip() }, () => {
  it('at the start and after "+ the planned foes"; a deliberate x2 stays two', async () => {
    for (const n of [1, 2]) {
      const run = await startPlayers();
      const planned = run.model.beats[0].foes.map((f) => f.note);
      assert.ok(planned.includes(IMP), 'the beat plans the Imp');
      assert.ok(run.model.cast.some((c) => c.note === IMP), 'the Imp is in the cast');
      await withPage({}, async (page) => {
        const key = await setUp(page, run, n > 1 ? [{ type: 'sceneCount', key: run.key, note: IMP, n }] : []);
        await putUp(page, key);
        await fightHere(page, key);
        assert.strictEqual((await rows(page)).filter((r) => r.note === IMP).length, n, `x${n}: ${n} Imp row(s) at the start`);
        await page.waitFor('!!document.querySelector("[data-sfplanned]")');
        await tap(page, '[data-sfplanned]');
        await page.waitFor('!document.querySelector("[data-sfplanned]")');
        await settled(page);
        const r = await rows(page);
        assert.ok(r.some((x) => x.note === 'Creatures/Glacier Wyrm.md'), 'the planned foes came');
        assert.strictEqual(r.filter((x) => x.note === IMP).length, n, `x${n}: still ${n} Imp row(s) after + the planned foes`);
        assert.deepStrictEqual((await page.evaluate(PROBE)).errors, []);
      });
    }
  });
});

describe('the xN count on a person in a scene (decision 9)', { skip: browserSkip() }, () => {
  it('a quiet + at one; - xN + above; capped at 20; - at 2 back to the quiet +; none on a PC or a companion', async () => {
    const run = await startPlayers();
    await withPage({}, async (page) => {
      const key = await setUp(page, run, [{ type: 'sceneAdd', key: run.key, note: ADA, kind: 'person' }, { type: 'sceneAdd', key: run.key, note: LUCAN, kind: 'person' }]);
      await select(page, key);
      const chip = `#dIn [data-in=${q(GILT)}]`;
      const count = () => page.evaluate(`(window.StagePage.state().scenes[${q(key)}].counts || {})[${q(GILT)}] || 1`);
      await page.waitFor(`!!document.querySelector(${q(`${chip} [data-cnt]`)})`);
      // at one: only a quiet +, no number, no -
      assert.ok(await page.evaluate(`document.querySelector(${q(`${chip} [data-cnt]`)}).classList.contains('quiet')`));
      assert.strictEqual(await page.evaluate(`/×\\d/.test(document.querySelector(${q(chip)}).textContent)`), false, 'no x1 (the chip\'s own × takes it out)');
      assert.strictEqual(await page.evaluate(`!!document.querySelector(${q(`${chip} [data-cntd]`)})`), false, 'no - at one');
      await tap(page, `${chip} [data-cnt]`);
      await page.waitFor(`!!document.querySelector(${q(`${chip} [data-cntd]`)})`);
      assert.strictEqual(await count(), 2);
      assert.match(await page.evaluate(`document.querySelector(${q(chip)}).textContent`), /×2/);
      await tap(page, `${chip} [data-cnt]`);
      await page.waitFor(`/×3/.test(document.querySelector(${q(chip)}).textContent)`);
      assert.strictEqual(await count(), 3);
      await tap(page, `${chip} [data-cntd]`);
      await page.waitFor(`/×2/.test(document.querySelector(${q(chip)}).textContent)`);
      await tap(page, `${chip} [data-cntd]`);
      await page.waitFor(`!document.querySelector(${q(`${chip} [data-cntd]`)})`);
      await settled(page);
      assert.strictEqual(await count(), 1, '- at 2 is back to one');
      assert.ok(await page.evaluate(`document.querySelector(${q(`${chip} [data-cnt]`)}).classList.contains('quiet')`), 'the quiet + again');
      // the cap: 19, then + is 20 and goes no further
      await act(page, { type: 'sceneCount', key, note: GILT, n: 19 });
      await page.waitFor(`/×19/.test(document.querySelector(${q(chip)}).textContent)`);
      await tap(page, `${chip} [data-cnt]`);
      await page.waitFor(`/×20/.test(document.querySelector(${q(chip)}).textContent)`);
      assert.strictEqual(await page.evaluate(`document.querySelector(${q(`${chip} [data-cnt]`)}).disabled`), true, '+ is off at 20');
      await settled(page);
      const rev = (await page.evaluate(PROBE)).rev;
      await page.click(`${chip} [data-cnt]`);
      await settled(page);
      assert.strictEqual((await page.evaluate(PROBE)).rev, rev, 'a click at 20 sends nothing');
      assert.strictEqual(await count(), 20);
      // a PC and a companion in the scene: no count control at all
      for (const n of [ADA, LUCAN]) {
        const c = `#dIn [data-in=${q(n)}]`;
        assert.ok(await page.evaluate(`!!document.querySelector(${q(c)})`), `${n} is listed`);
        assert.strictEqual(await page.evaluate(`document.querySelectorAll(${q(`${c} [data-cnt], ${c} [data-cntd]`)}).length`), 0, `${n}: no count`);
      }
      assert.deepStrictEqual((await page.evaluate(PROBE)).errors, []);
    });
  });
});

describe('▶ again never brings back a person the GM hid (open question 2)', { skip: browserSkip() }, () => {
  it('hidden by the eye before the take-down, and another after it: neither comes back on ▶', async () => {
    const run = await startPlayers();
    await withPage({}, async (page) => {
      const key = await setUp(page, run);
      await putUp(page, key);
      await select(page, key);
      let st = await serverState(run);
      assert.ok(st.panels[key].people.includes(GILT) && st.panels[key].people.includes(IMP));
      await tap(page, `[data-showp=${q(GILT)}]`);
      await page.waitFor(`document.querySelector('[data-showp=${q(GILT)}]').getAttribute('aria-pressed') === 'false'`);
      await tap(page, '#dDown');
      await page.waitFor('!!document.querySelector("#dUp")');
      await tap(page, `[data-showp=${q(IMP)}]`);
      await page.waitFor(`document.querySelector('[data-showp=${q(IMP)}]').getAttribute('aria-pressed') === 'false'`);
      await tap(page, '#dUp');
      await page.waitFor('!!document.querySelector("#dDown")');
      await settled(page);
      st = await serverState(run);
      for (const n of [GILT, IMP, ABBOT]) assert.ok(!st.panels[key].people.includes(n), `${n} stays off the panel`);
      assert.deepStrictEqual([...st.scenes[key].hidden].sort(), [ABBOT, GILT, IMP].sort(), 'all three still in the scene, hidden');
      assert.deepStrictEqual((await page.evaluate(PROBE)).errors, []);
    });
  });
});
