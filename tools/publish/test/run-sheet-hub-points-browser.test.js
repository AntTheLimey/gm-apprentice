'use strict';
// A hub place's own Points to land (FW) ticked in one run sheet tab show ticked in another, and the reverse; the Table Log
// names the place. (The old page's half, `/` drawing them in its beat sheet, went with that page: one run sheet, Task 4.)
// By real clicks in both tabs against the real server, on FP's hub Plan (the abbey: the guest wing and the chapel with points of their own).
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
const S2 = 'Chapters/Chapter 1/Sessions/Session 02/';
const PLAN = `${S2}Session 02 - The Test - Plan.md`;
const LOG = `${S2}Session 02 - The Test - Table Log.md`;
const ADA = 'Characters/PCs/Ada Moss.md';
const BEN = 'Characters/PCs/Ben Hart.md';
const q = (v) => JSON.stringify(v);

// A note whose file stem has underscores: its name must read as words everywhere on the Stage.
const CHARLES_NOTE = '---\ntype: npc\n---\n\n## Overview\n\nThe abbey steward.\n';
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
- **The guest wing:** [[Brother Ash]] at the stair; [[Charles_Ashworth]] kept the fire.
- **The chapel:** [[Sister Fen]], caught with a knife.
- **The walls:** the lamp carvings.

**Points to land**
- [ ] The abbey bell rings once before dawn.

**Points to land** (at the guest wing)
- [ ] Brother Ash offers to carry a letter to the coast.
- [ ] The fire is the only warm room in the abbey.

**Points to land** (at The chapel)
- [ ] The knife belongs to Sister Fen, and she is not sorry.

**If the players...**

| Do | Then |
|---|---|
| Ask Sister Fen about the knife | She answers with a question |

### Scene 2: The Road
**Place:** [[The Gate]]
**Situation:** Frost and a long way to go.

**NPCs**
- **[[Charles_Ashworth]]:** walks beside them
**Points to land**
- [ ] Ada spots the tracks at the gate.
- [ ] A rider is seen on the ridge.

### Scene 3: Quiet Night
**Situation:** Nothing happens, on purpose.

## Touchpoint Plan

- **Ada Moss:** the rope she cut is still in her pack.
`;

const made = [];
const servers = [];
after(async () => {
  for (const t of servers) { try { await t.close(); } catch { /* closed already */ } }
  for (const d of made) fs.rmSync(d, { recursive: true, force: true });
});

async function start() {
  const vault = fs.mkdtempSync(path.join(os.tmpdir(), 'rs-points-'));
  made.push(vault);
  fs.cpSync(FIXTURE, vault, { recursive: true });
  fs.writeFileSync(path.join(vault, 'Characters/NPCs/Charles_Ashworth.md'), CHARLES_NOTE);
  fs.writeFileSync(path.join(vault, PLAN), PLAN_TEXT);
  const picked = pickSession(listSessions(vault), 'Session 02 - The Test', vault);
  assert.ok(picked.session, picked.error);
  const t = createTableServer({ vaultPath: vault, session: picked.session, party: [ADA, BEN], deps: { delayMs: 20, log: () => {} } });
  const port = await listenLocal(t.server, 0);
  servers.push(t);
  const base = `http://127.0.0.1:${port}`;
  const model = (await (await fetch(`${base}/api/model`)).json()).model;
  const beat = (title) => model.beats.find((b) => b.title === title);
  const hub = model.beats.find((b) => b.title.startsWith('The Abbey'));
  const road = beat('The Road');
  const quiet = beat('Quiet Night');
  assert.ok(hub && hub.spots.length === 3 && road && quiet, `the Plan reads: ${model.beats.map((b) => b.title)}`);
  const spot = (n) => hub.spots.find((s) => s.name === n);
  return { ...t, base, model, vault, hub, road, quiet, wing: spot('The guest wing'), chapel: spot('The chapel'), walls: spot('The walls') };
}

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
const serverState = async (run) => (await (await fetch(`${run.base}/api/state`)).json()).state;
// a scene's row in the Scenes list and its details, opened by the page's own selection (the click on a row is tested elsewhere)
async function select(page, key) {
  await page.evaluate(`window.StageScenes.select(${q(key)})`);
  await page.waitFor(`!!document.querySelector("#detail .dhead") && window.StageScenes.selected() === ${q(key)}`);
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


// One run sheet, Task 4: the old page's half went (its rail and beat sheet); a point ticked in one run sheet tab shows in
// another, and the Table Log names the place.
describe('a hub place\'s points across two run sheet tabs (FW)', { skip: browserSkip() }, () => {
  it('a point ticked in one tab shows ticked in the other, and the reverse; the Table Log names the place', async () => {
    const run = await start();
    const wing = run.wing.points[0];
    const chapel = run.chapel.points[0];
    await withPage({}, async (gm) => {
      await open(gm, run);
      await select(gm, run.wing.key);
      const stage = await gm.newTab('about:blank');
      await open(stage, run);
      await select(stage, run.wing.key);
      // the first tab to the second: the box
      await tap(gm, `#dPoints [data-pt=${q(wing.key)}]`);
      await settled(gm);
      const st = await serverState(run);
      assert.deepStrictEqual([st.points[wing.key].mark, st.points[wing.key].beatTitle, st.points[wing.key].text], ['landed', `${run.hub.title} · The guest wing`, wing.text]);
      await waitFile(path.join(run.vault, LOG), /## Points landed\n\n- .*Brother Ash offers to carry a letter/);
      await stage.waitFor(`!!document.querySelector('#dPoints [data-pt=${q(wing.key)}]').closest('li.landed')`);
      // the second to the first: tried on the chapel's point
      await select(stage, run.chapel.key);
      await select(gm, run.chapel.key);
      await tap(stage, `#dPoints [data-ptalt="missed"][data-ptkey=${q(chapel.key)}]`);
      await settled(stage);
      await gm.waitFor(`!!document.querySelector('#dPoints [data-pt=${q(chapel.key)}]').closest('li.missed')`);
      assert.strictEqual(await gm.evaluate(`document.querySelector('#dPoints [data-pt=${q(chapel.key)}]').textContent`), '✗');
      // and back: a click on the first tab's box clears it
      await tap(gm, `#dPoints [data-pt=${q(chapel.key)}]`);
      await settled(gm);
      assert.strictEqual((await serverState(run)).points[chapel.key], undefined);
      await stage.waitFor(`!document.querySelector('#dPoints [data-pt=${q(chapel.key)}]').closest('li.missed')`);
      // a beat's point ("Anywhere here") still marks as it did
      const own = run.hub.points[0];
      await tap(gm, `#dPoints [data-ptalt="overtaken"][data-ptkey=${q(own.key)}]`);
      await settled(gm);
      assert.deepStrictEqual([(await serverState(run)).points[own.key].mark, (await serverState(run)).points[own.key].beatTitle], ['overtaken', run.hub.title]);
    });
  });
});
