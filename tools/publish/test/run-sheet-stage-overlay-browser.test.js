'use strict';
// Show over everything (the Stage design, "The players' screen"), in a real browser against the real server, by real
// input only (helpers/cdp.js clicks and keys, never dispatchEvent or .click()):
// - every picture on the GM page carries ⤢: the scene's preview and its people, Read, the note on the right; a click puts
//   that picture over everything on the players' screen, another replaces it, its own ⤢ takes it down;
// - the note's "⤢ Show over everything" (beside "+ Add to <scene>", a different act) puts its picture up;
// - the live strip names what is up, with ■ Take it down; Escape leaves it up;
// - a picture the players' view refuses (a withheld person, a Keeper plate) has a disabled ⤢ whose title says why;
// - the add box, the picture search and Find close on a click outside, on Escape and on picking a result.
// The vault is the players fixture, Session 02, with its Plan swapped for one built for these.
const { describe, it, after } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createTableServer, listenLocal } = require('../lib/run-sheet/server');
const { listSessions, pickSession } = require('../lib/run-sheet/sessions');
const { browserSkip } = require('./helpers/browser');
const { withPage } = require('./helpers/cdp');
const { PROBE, q, until, settled, openRunSheet, tap, selectScene } = require('./helpers/stage-page');

const FIXTURE = path.join(__dirname, 'fixtures', 'run-sheet-players');
const S2 = 'Chapters/Chapter 1/Sessions/Session 02/';
const PLAN = `${S2}Session 02 - The Test - Plan.md`;
const ADA = 'Characters/PCs/Ada Moss.md';
const BEN = 'Characters/PCs/Ben Hart.md';
const GILT = 'Characters/NPCs/Masked Gilt.md';
const ABBOT = 'Characters/NPCs/Hidden Abbot.md';
const GATE = 'Locations/The Gate.md';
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
**Situation:** A courier waits in the frost. The map is on the table: ![[gate-map.png]]

**NPCs**
- **[[Masked Gilt]] (the courier):** hands over a letter

### Scene 2: The Wolves
**Place:** [[The Chapel Yard]]
**Situation:** The pack comes over the wall.

**NPCs**
- **[[Frost Wolf]] (2):** hunting
`;

const made = [];
const servers = [];
after(async () => {
  for (const t of servers) { try { await t.close(); } catch { /* closed already */ } }
  for (const d of made) fs.rmSync(d, { recursive: true, force: true });
});

async function start() {
  const vault = fs.mkdtempSync(path.join(os.tmpdir(), 'rs-overlay-'));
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
  const gate = model.beats.find((b) => b.title === 'The Gate');
  assert.ok(gate, `the Plan reads: ${model.beats.map((b) => b.title)}`);
  return { ...t, base, model, vault, gate };
}

const serverState = async (run) => (await (await fetch(`${run.base}/api/state`)).json()).state;
const playersView = async (run) => (await (await fetch(`${run.base}/api/players/view`)).json());
// the ⤢ of a picture, by where it is and the picture's file name
const icon = (where, file) => `${where} .ovb[data-ovpic$=${q(file)}]`;
const iconState = (page, sel) => page.evaluate(`(() => { const b = document.querySelector(${q(sel)}); return b ? { disabled: b.disabled, on: b.classList.contains('on'), title: b.title, note: b.dataset.ovnote || null } : null; })()`);
async function waitIcon(page, sel, test) {
  await page.waitFor(`(() => { const b = document.querySelector(${q(sel)}); return !!b && (${test}); })()`);
  return iconState(page, sel);
}
const overlayUp = (run) => serverState(run).then((s) => s.overlay);
async function waitOverlay(run, want) {
  for (let i = 0; i < 100; i++) {
    const o = await overlayUp(run);
    if (JSON.stringify(o) === JSON.stringify(want)) return o;
    await new Promise((r) => { setTimeout(r, 50); });
  }
  assert.deepStrictEqual(await overlayUp(run), want);
  return null;
}

describe('Show over everything (the overlay)', { skip: browserSkip() }, () => {
  it('⤢ on the scene\'s pictures, the note\'s Show over everything, Read, the live strip\'s Take it down; Escape leaves it up', async () => {
    const run = await start();
    await withPage({ width: 1449, height: 900 }, async (page) => {
      await openRunSheet(page, run);
      const players = await page.newTab(`${run.base}/players?probe=1`);
      await selectScene(page, run.gate.key);

      // the preview's picture (the place behind the scene): ⤢ in its corner, active
      const prev = icon('#dPrev', 'gate-place.png');
      let st = await waitIcon(page, prev, '!b.disabled');
      assert.strictEqual(st.note, GATE, 'the place stands for its picture');
      await tap(page, prev);
      await waitOverlay(run, { pic: '_attachments/gate-place.png', note: GATE });
      await players.waitFor('(() => { const p = JSON.parse(document.body.dataset.probe || "null"); return p && p.overlay && p.overlay.caption === "The Gate"; })()');
      await page.waitFor('!!document.querySelector("#overNow #ovDown") && document.getElementById("overNow").textContent.includes("The Gate")');
      st = await waitIcon(page, prev, 'b.classList.contains("on")');
      assert.match(st.title, /take it down/);

      // the courier's chip in Who's here: another picture replaces it
      const giltIcon = `#detail [data-in=${q(GILT)}] .ovb[data-ovnote=${q(GILT)}]`;
      await waitIcon(page, giltIcon, '!b.disabled');
      await tap(page, giltIcon);
      await waitOverlay(run, { pic: '_attachments/gilt-face.png', note: GILT });
      await players.waitFor('(() => { const p = JSON.parse(document.body.dataset.probe || "null"); return p && p.overlay && p.overlay.caption === "Masked Gilt"; })()');
      // its own ⤢ again: down
      await waitIcon(page, giltIcon, 'b.classList.contains("on")');
      await tap(page, giltIcon);
      await waitOverlay(run, null);
      await players.waitFor('(() => { const p = JSON.parse(document.body.dataset.probe || "null"); return p && p.overlay === null; })()');
      await page.waitFor('document.getElementById("overNow").hidden');

      // the note on the right: + Add to the scene and ⤢ Show over everything, two plain acts
      await tap(page, '#findIn');
      await page.type('Gilt');
      await tap(page, `#find [data-hit=${q(GILT)}] [data-open]`);
      await until(page, `p.find.open && p.find.open.path === ${q(GILT)} && p.find.open.loaded`);
      await page.waitFor('(() => { const b = document.getElementById("nvShow"); return !!b && !b.disabled; })()');
      assert.strictEqual(await page.evaluate('document.getElementById("nvShow").textContent'), '⤢ Show over everything');
      assert.match(await page.evaluate('document.getElementById("nvAdd").textContent'), /^(\+ Add to|− Remove from) /);
      await tap(page, '#nvShow');
      await waitOverlay(run, { pic: '_attachments/gilt-face.png', note: GILT });
      await page.waitFor('document.getElementById("nvShow").textContent === "■ Take it down"');
      // the note's portrait has its ⤢ too, lit as the picture up
      await waitIcon(page, icon('#noteView', 'gilt-face.png'), 'b.classList.contains("on")');
      // Escape is too easy to hit: it leaves the picture up
      await tap(page, '#detail .dhead h2');
      await page.key('Escape');
      await page.sleep(300);
      assert.deepStrictEqual(await overlayUp(run), { pic: '_attachments/gilt-face.png', note: GILT }, 'Escape left it up');
      // the live strip's ■ Take it down
      await tap(page, '#ovDown');
      await waitOverlay(run, null);
      await page.waitFor('document.getElementById("nvShow").textContent === "⤢ Show over everything"');

      // Read: a picture in the Plan's text goes up by itself, with no caption
      await tap(page, '#mRead');
      const readIcon = icon('#read', 'gate-map.png');
      const sec = await page.evaluate(`(() => { const b = document.querySelector(${q(readIcon)}); return b ? Number(b.closest('section').dataset.sec) : -1; })()`);
      assert.ok(sec >= 0, 'the picture in Read has its ⤢');
      await tap(page, `.toc button.h2[data-sec="${sec}"]`);
      await waitIcon(page, readIcon, '!b.disabled');
      await tap(page, readIcon);
      await waitOverlay(run, { pic: '_attachments/gate-map.png', note: null });
      await players.waitFor('(() => { const p = JSON.parse(document.body.dataset.probe || "null"); return p && p.overlay && p.overlay.caption === null; })()');
      const v = await playersView(run);
      assert.deepStrictEqual(Object.keys(v.overlay).sort(), ['caption', 'pic']);
      assert.ok(!JSON.stringify(v).includes('gate-map'), 'no file name reaches the players');
      await tap(page, '#mStage');
      await tap(page, '#ovDown');
      await waitOverlay(run, null);
      assert.deepStrictEqual((await page.evaluate(PROBE)).errors, []);
    });
  });

  it('a picture the players\' view refuses has a disabled ⤢ that says why: a withheld person, a Keeper plate', async () => {
    const run = await start();
    await withPage({ width: 1449, height: 900 }, async (page) => {
      await openRunSheet(page, run);
      await tap(page, '#findIn');
      await page.type('Hidden Abbot');
      const abbot = `#find .ovb[data-ovnote=${q(ABBOT)}]`;
      const a = await waitIcon(page, abbot, '/Not shown/.test(b.title)');
      assert.strictEqual(a.disabled, true);
      assert.match(a.title, /Withheld/);
      await tap(page, '#detail');
      await tap(page, '#findIn');
      await page.type('gate-gm-secret');
      const plate = icon('#find', 'gate-gm-secret.png');
      const k = await waitIcon(page, plate, '/Not shown/.test(b.title)');
      assert.strictEqual(k.disabled, true);
      assert.match(k.title, /Keeper/);
      // a disabled ⤢ takes no click: nothing goes up
      await page.click(plate);
      await page.sleep(200);
      await settled(page);
      assert.strictEqual(await overlayUp(run), null);
    });
  });

  it('the add box, the picture search and Find close on a click outside, on Escape and on picking a result', async () => {
    const run = await start();
    await withPage({ width: 1449, height: 900 }, async (page) => {
      await openRunSheet(page, run);
      await selectScene(page, run.gate.key);
      const open = (sel) => page.waitFor(`!!document.querySelector(${q(sel)})`);
      const shut = (sel, box) => page.waitFor(`!document.querySelector(${q(sel)}) && document.getElementById(${q(box)}).value === ''`);
      // the add box: a click outside
      await tap(page, '#addQ');
      await page.type('frost');
      await open('#dAddRes .hit');
      await tap(page, '#detail .dhead h2');
      await shut('#dAddRes', 'addQ');
      // Escape
      await tap(page, '#addQ');
      await page.type('frost');
      await open('#dAddRes .hit');
      await page.key('Escape');
      await shut('#dAddRes', 'addQ');
      // picking a result
      await tap(page, '#addQ');
      await page.type('frost');
      await open('#dAddRes [data-add]');
      await tap(page, '#dAddRes [data-add]');
      await shut('#dAddRes', 'addQ');
      await settled(page);
      // the picture search: a click outside, then Escape, then a pick
      await tap(page, '#backQ');
      await page.type('gate');
      await open('#dFound .bth');
      await tap(page, '#detail .dhead h2');
      await shut('#dFound', 'backQ');
      await tap(page, '#backQ');
      await page.type('gate');
      await open('#dFound .bth');
      await page.key('Escape');
      await shut('#dFound', 'backQ');
      await tap(page, '#backQ');
      await page.type('gate');
      await open('#dFound .bth');
      await tap(page, '#dFound .bth');
      await shut('#dFound', 'backQ');
      await settled(page);
      // Find: a click outside, then a pick (opening a hit)
      await tap(page, '#findIn');
      await page.type('Gilt');
      await until(page, 'p.find.q === "Gilt" && p.find.rows.length > 0');
      await tap(page, '#detail .dhead h2');
      await until(page, 'p.find.q === ""');
      assert.strictEqual(await page.evaluate('document.getElementById("findIn").value'), '');
      await tap(page, '#findIn');
      await page.type('Gilt');
      await until(page, 'p.find.q === "Gilt" && p.find.rows.length > 0');
      await tap(page, `#find [data-hit=${q(GILT)}] [data-open]`);
      await until(page, `p.find.q === "" && p.find.open && p.find.open.path === ${q(GILT)}`);
      assert.deepStrictEqual((await page.evaluate(PROBE)).errors, []);
    });
  });
});
