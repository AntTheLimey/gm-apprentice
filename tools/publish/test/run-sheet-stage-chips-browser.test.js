'use strict';
// The Stage panel's chip row (name, points, Fight, Take down; "Details below", "+ Planned for this beat") never covers the
// top row of portraits the players' screen draws (#1033): its row is reserved in the panel, with one panel up and with two,
// at 1280x800 and 1600x1000. Real browser, real geometry, real clicks (no dispatchEvent).
const { describe, it, after } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createTableServer, listenLocal } = require('../lib/run-sheet/server');
const { listSessions, pickSession } = require('../lib/run-sheet/sessions');
const { browserSkip } = require('./helpers/browser');
const { withPage } = require('./helpers/cdp');
const { openRunSheet, selectScene, tap, q } = require('./helpers/stage-page');

const FIXTURE = path.join(__dirname, 'fixtures', 'run-sheet-players');
const S2 = 'Chapters/Chapter 1/Sessions/Session 02/';
const PLAN = `${S2}Session 02 - The Test - Plan.md`;
const ADA = 'Characters/PCs/Ada Moss.md';
const BEN = 'Characters/PCs/Ben Hart.md';
const PLAN_TEXT = `---
type: session-plan
session: "[[Session 02 - The Test]]"
chapter: "[[Chapter 1]]"
---

## Session Intent

The gate and the wolves.

## Planned Scenes

### Scene 1: The Gate
**Type:** social
**Place:** [[The Gate]]
**Situation:** A courier waits in the frost.

**NPCs**
- **[[Masked Gilt]] (the courier):** hands over a letter
- **[[Brother Ash]]:** keeps the lamp
- **[[Lucan Grey]]:** watches the road
- **[[Sister Fen]]:** counts the wolves
- **[[Abbot Rime]]:** waits his turn

### Scene 2: The Wolves
**Place:** [[The Chapel Yard]]
**Situation:** The pack comes over the wall.

**NPCs**
- **[[Frost Wolf]] (2):** hunting
- **[[Brother Venn]]:** on the wall
`;

const made = [];
const servers = [];
after(async () => {
  for (const t of servers) { try { await t.close(); } catch { /* closed already */ } }
  for (const d of made) fs.rmSync(d, { recursive: true, force: true });
});

async function start() {
  const vault = fs.mkdtempSync(path.join(os.tmpdir(), 'rs-chips-'));
  made.push(vault);
  fs.cpSync(FIXTURE, vault, { recursive: true });
  fs.writeFileSync(path.join(vault, PLAN), PLAN_TEXT);
  const picked = pickSession(listSessions(vault), 'Session 02 - The Test', vault);
  assert.ok(picked.session, picked.error);
  const t = createTableServer({ vaultPath: vault, session: picked.session, party: [ADA, BEN], deps: { delayMs: 20, log: () => {} } });
  const port = await listenLocal(t.server, 0);
  servers.push(t);
  const base = `http://127.0.0.1:${port}`;
  const model = (await (await fetch(`${base}/api/model`)).json()).model;
  const gate = model.scenes.find((s) => s.name === 'The Gate');
  const wolves = model.scenes.find((s) => s.name === 'The Wolves');
  assert.ok(gate && wolves, `the Plan reads: ${model.scenes.map((s) => s.name)}`);
  return { ...t, base, model, vault, gate, wolves };
}

const post = async (run, actions) => {
  const st = await (await fetch(`${run.base}/api/state`)).json();
  const r = await fetch(`${run.base}/api/actions`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ stateId: st.stateId, base: st.rev, clientId: 'setup', actions }) });
  assert.strictEqual(r.status, 200);
};

// Every GM chip (head's children, brow's children) against every face of the players' panel it lies on, in page pixels.
// `covered` lists the chips that overlap a face's tile or its name; `chips`/`faces` count what was compared.
const CHIPS = `(() => {
  const box = document.querySelector('#screen .scrbox').getBoundingClientRect();
  const f = document.querySelector('#screen iframe');
  const s = box.width / 1600;
  const ps = [...f.contentDocument.querySelectorAll('.panel:not(.ordp)')];
  const covered = [];
  const clipped = [];
  let chips = 0; let faces = 0;
  [...document.querySelectorAll('#panels .gt')].forEach((t, i) => {
    const p = ps[i];
    if (!p) return;
    const tiles = [...p.querySelectorAll('.pcs > .tile, .ppl > .tile')].map((e) => { const r = e.getBoundingClientRect();
      return { l: box.left + 1 + r.left * s, t: box.top + 1 + r.top * s, r: box.left + 1 + r.right * s, b: box.top + 1 + r.bottom * s }; });
    faces += tiles.length;
    // a face the panel clips out of view would sit clear of every chip and prove nothing: count it apart
    const pr = p.getBoundingClientRect();
    for (const e of p.querySelectorAll('.pcs > .tile, .ppl > .tile')) { const r = e.getBoundingClientRect();
      if (!r.height || r.top < pr.top - 1 || r.bottom > pr.bottom + 1 || r.left < pr.left - 1 || r.right > pr.right + 1) clipped.push(e.textContent.trim().slice(0, 20)); }
    for (const c of t.querySelectorAll('.head > *, .brow > *')) {
      if (c.classList.contains('brow')) continue;
      const b = c.getBoundingClientRect();
      if (!b.width) continue;
      chips += 1;
      for (const x of tiles) if (b.left < x.r - 1 && b.right > x.l + 1 && b.top < x.b - 1 && b.bottom > x.t + 1) { covered.push(c.className + ':' + c.textContent.slice(0, 20)); break; }
    }
  });
  return { chips, faces, covered, clipped, panels: ps.length, boxes: document.querySelectorAll('#panels .gt').length };
})()`;

describe('the Stage panel: the chip row never covers a portrait', { skip: browserSkip() }, () => {
  for (const [width, height] of [[1280, 800], [1600, 1000]]) {
    for (const two of [false, true]) {
      it(`${width}x${height}, ${two ? 'two panels' : 'one panel'}, the selected panel's chips clear the portraits`, async () => {
        const run = await start();
        await withPage({ width, height }, async (page) => {
          await openRunSheet(page, run);
          // ▶ puts each scene up with the people its Plan holds
          for (const sc of two ? [run.gate, run.wolves] : [run.gate]) await tap(page, `#scenes [data-go=${q(sc.key)}]`);
          await post(run, [ADA, BEN].map((pc, i) => ({ id: `mv${i}`, type: 'move', pc, to: { beat: run.gate.key, spot: null, title: run.gate.name } })));
          await selectScene(page, run.gate.key);
          await page.waitFor(`(() => { const m = ${CHIPS}; return m.panels === ${two ? 2 : 1} && m.boxes === m.panels && m.faces >= 3 && !!document.querySelector('#panels .gt.sel .badge.det') ; })()`).catch(async (e) => { assert.fail(`not drawn: ${JSON.stringify(await page.evaluate(CHIPS))}\n${e.message.slice(0, 200)}`); });
          await new Promise((r) => { setTimeout(r, 400); });
          const got = await page.evaluate(CHIPS);
          assert.ok(got.chips >= 4, JSON.stringify(got));
          assert.deepStrictEqual(got.covered, [], `chips over portraits: ${JSON.stringify(got)}`);
          assert.deepStrictEqual(got.clipped, [], `portraits clipped out of the panel: ${JSON.stringify(got)}`);
        });
      });
    }
  }
});
