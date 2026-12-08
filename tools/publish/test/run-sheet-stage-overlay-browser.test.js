'use strict';
// Show over everything (the Stage design, "The players' screen"), in a real browser against the real server, by real
// input only (helpers/cdp.js clicks and keys, never dispatchEvent or .click()):
// - every picture on the GM page carries ⤢: the scene's preview and its people, Read, the note on the right; a click puts
//   that picture over everything on the players' screen, another replaces it, its own ⤢ (drawn ■ while up) takes it down;
// - the note's "⤢ Show to table" (beside "+ Add to <scene>", a different act) puts its picture up, "■ Take it down" after;
// - as in the prototype, the GM page draws it over the middle column (#ov) with its caption and "Take it down (Esc)": a
//   click anywhere on it takes it down, and so does Escape, once an open list (Find) has closed on the first press;
// - the Focus Detail's "⤢ Show the place alone" puts the place's picture up the same way;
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
  it('⤢ on the scene\'s pictures, the note\'s Show to table, Read; the middle\'s overlay, a click on it and Escape take it down', async () => {
    const run = await start();
    await withPage({ width: 1449, height: 900 }, async (page) => {
      await openRunSheet(page, run);
      const players = await page.newTab(`${run.base}/players?probe=1`);
      await selectScene(page, run.gate.key);
      const ovCap = (cap) => page.waitFor(`(() => { const o = document.querySelector("#ov .overlay"); return !!o && !!o.querySelector("img") && o.querySelector(".cap").textContent === ${q(cap)} && o.textContent.includes("Over everything on the players' screen") && document.getElementById("ovDown").textContent === "Take it down (Esc)"; })()`);
      const ovGone = () => page.waitFor('!document.querySelector("#ov .overlay")');

      // the place's picture behind the scene, in Focus Detail: ⤢ on it, active
      const prev = icon('#detail', 'gate-place.png');
      let st = await waitIcon(page, prev, '!b.disabled');
      assert.strictEqual(st.note, GATE, 'the place stands for its picture');
      assert.strictEqual(await page.evaluate(`document.querySelector(${q(prev)}).textContent`), '⤢');
      await tap(page, prev);
      await waitOverlay(run, { pic: '_attachments/gate-place.png', note: GATE });
      await players.waitFor('(() => { const p = JSON.parse(document.body.dataset.probe || "null"); return p && p.overlay && p.overlay.caption === "The Gate"; })()');
      // over the GM's middle column too, as the players see it
      await ovCap('The Gate');
      st = await waitIcon(page, prev, 'b.classList.contains("on") && b.textContent === "■"');
      assert.match(st.title, /take it down/);
      // a click anywhere on it takes it down (its caption, not its button)
      await tap(page, '#ov .overlay .cap');
      await waitOverlay(run, null);
      await players.waitFor('(() => { const p = JSON.parse(document.body.dataset.probe || "null"); return p && p.overlay === null; })()');
      await ovGone();
      await waitIcon(page, prev, '!b.classList.contains("on") && b.textContent === "⤢"');

      // the courier's chip in Who's here; Escape takes it down
      const giltIcon = `#detail [data-in=${q(GILT)}] .ovb[data-ovnote=${q(GILT)}]`;
      await waitIcon(page, giltIcon, '!b.disabled');
      await tap(page, giltIcon);
      await waitOverlay(run, { pic: '_attachments/gilt-face.png', note: GILT });
      await ovCap('Masked Gilt');
      await page.key('Escape');
      await waitOverlay(run, null);
      await ovGone();

      // the note on the right: + Add to the scene and ⤢ Show to table, two plain acts
      await tap(page, '#findIn');
      await page.type('Gilt');
      await tap(page, `#find [data-hit=${q(GILT)}] [data-open]`);
      await until(page, `p.find.open && p.find.open.path === ${q(GILT)} && p.find.open.loaded`);
      await page.waitFor('(() => { const b = document.getElementById("nvShow"); return !!b && !b.disabled; })()');
      assert.strictEqual(await page.evaluate('document.getElementById("nvShow").textContent'), '⤢ Show to table');
      assert.match(await page.evaluate('document.getElementById("nvAdd").textContent'), /^(\+ Add to|− Remove from) /);
      // the Gate's picture up first: the note's Show to table replaces it
      await tap(page, '#dAlone');
      await waitOverlay(run, { pic: '_attachments/gate-place.png', note: GATE });
      await tap(page, '#nvShow');
      await waitOverlay(run, { pic: '_attachments/gilt-face.png', note: GILT });
      await page.waitFor('document.getElementById("nvShow").textContent === "■ Take it down"');
      await ovCap('Masked Gilt');
      // the note's portrait has its ⤢ too, lit and drawn ■ as the picture up: one click takes it down
      const nvIcon = icon('#noteView', 'gilt-face.png');
      await waitIcon(page, nvIcon, 'b.classList.contains("on") && b.textContent === "■"');
      await tap(page, nvIcon);
      await waitOverlay(run, null);
      await page.waitFor('document.getElementById("nvShow").textContent === "⤢ Show to table"');
      await tap(page, '#nvShow');
      await waitOverlay(run, { pic: '_attachments/gilt-face.png', note: GILT });
      // Escape with Find's list open closes the list first; the next Escape takes the picture down
      await tap(page, '#findIn');
      await page.type('Gilt');
      await until(page, 'p.find.q === "Gilt" && p.find.rows.length > 0');
      await page.key('Escape');
      await until(page, 'p.find.q === ""');
      await page.sleep(200);
      assert.deepStrictEqual(await overlayUp(run), { pic: '_attachments/gilt-face.png', note: GILT }, 'the first Escape only closed Find');
      await page.key('Escape');
      await waitOverlay(run, null);
      await ovGone();
      await page.waitFor('document.getElementById("nvShow").textContent === "⤢ Show to table"');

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
      // no caption on the GM's overlay either
      await page.waitFor('!!document.querySelector("#ov .overlay img") && !document.querySelector("#ov .overlay .cap")');
      await tap(page, '#ovDown');
      await waitOverlay(run, null);
      assert.deepStrictEqual((await page.evaluate(PROBE)).errors, []);
    });
  });

  it('the GM\'s overlay is what the players\' screen shows: the mask and its name while masked, the true face and name once unmasked', async () => {
    const run = await start();
    await withPage({ width: 1449, height: 900 }, async (page) => {
      await openRunSheet(page, run);
      const players = await page.newTab(`${run.base}/players?probe=1`);
      await selectScene(page, run.gate.key);
      await tap(page, '#dUp');
      await page.waitFor('!!document.getElementById("dDown")');
      await settled(page);
      // the middle's overlay: its picture's file and its caption, as drawn
      const gmOv = () => page.evaluate('(() => { const o = document.querySelector("#ov .overlay"); if (!o) return null; const i = o.querySelector("img"); const c = o.querySelector(".cap"); return { pic: i ? decodeURIComponent(i.getAttribute("src")).split("/").pop() : null, cap: c ? c.textContent : null }; })()');
      const theirs = async (cap) => {
        await players.waitFor(`(() => { const p = JSON.parse(document.body.dataset.probe || "null"); return p && p.overlay && p.overlay.caption === ${q(cap)}; })()`);
        return (await playersView(run)).overlay;
      };
      const waitGm = (pic, cap) => page.waitFor(`(() => { const o = document.querySelector("#ov .overlay"); const i = o && o.querySelector("img"); const c = o && o.querySelector(".cap"); return !!i && decodeURIComponent(i.getAttribute("src")).endsWith(${q(`/${pic}`)}) && !!c && c.textContent === ${q(cap)}; })()`);
      const giltIcon = `#detail [data-in=${q(GILT)}] .ovb[data-ovnote=${q(GILT)}]`;

      // masked: the players get the mask and the name they know; so does the GM's copy
      await waitIcon(page, giltIcon, '!b.disabled');
      await tap(page, giltIcon);
      await waitOverlay(run, { pic: '_attachments/gilt-face.png', note: GILT });
      await theirs('Masked Gilt');
      await waitGm('gilt-face.png', 'Masked Gilt');
      assert.deepStrictEqual(await gmOv(), { pic: 'gilt-face.png', cap: 'Masked Gilt' });
      await page.key('Escape');
      await waitOverlay(run, null);

      // Unmask (asks, then ✓): the same ⤢ now puts up the true face and name, on both screens
      await tap(page, `#dWho [data-unmask=${q(GILT)}]`);
      await tap(page, '#dWho [data-unmask-yes]');
      await settled(page);
      assert.strictEqual((await serverState(run)).unmask[GILT].on, true);
      await waitIcon(page, giltIcon, '!b.disabled');
      await tap(page, giltIcon);
      await waitOverlay(run, { pic: '_attachments/gilt-face.png', note: GILT });
      await theirs('Lucan Truename');
      await waitGm('truename-face.png', 'Lucan Truename');
      const drawn = await gmOv();
      assert.deepStrictEqual(drawn, { pic: 'truename-face.png', cap: 'Lucan Truename' }, 'never the mask the GM\'s own note has');
      assert.deepStrictEqual((await page.evaluate(PROBE)).errors, []);
    });
  });

  it('⤢ Show the place alone puts the place\'s picture over everything, drawn ■ Take it down; the scene\'s panel is untouched', async () => {
    const run = await start();
    await withPage({ width: 1449, height: 900 }, async (page) => {
      await openRunSheet(page, run);
      await selectScene(page, run.gate.key);
      await page.waitFor('(() => { const b = document.getElementById("dAlone"); return !!b && !b.disabled && b.textContent === "⤢ Show the place alone"; })()');
      const before = (await serverState(run)).panels || {};
      await tap(page, '#dAlone');
      await waitOverlay(run, { pic: '_attachments/gate-place.png', note: GATE });
      await page.waitFor('(() => { const b = document.getElementById("dAlone"); return b.textContent === "■ Take it down" && b.classList.contains("on"); })()');
      await page.waitFor('document.querySelector("#ov .overlay .cap").textContent === "The Gate"');
      assert.deepStrictEqual((await serverState(run)).panels || {}, before, 'no panel went up or went bare');
      await page.key('Escape');
      await waitOverlay(run, null);
      await page.waitFor('document.getElementById("dAlone").textContent === "⤢ Show the place alone"');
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

  it('a root-level picture goes to the overlay endpoint as ./name; a folder-qualified one is unchanged', async () => {
    const run = await start();
    await withPage({ width: 1449, height: 900 }, async (page) => {
      await openRunSheet(page, run);
      await page.evaluate(`(() => { for (const src of ['/vault/plate.png', '/vault/_attachments/plate.png']) { const i = document.createElement('img'); i.src = src; i.className = 'rootpic'; document.querySelector('#detail').appendChild(i); } })()`);
      await page.waitFor(`document.querySelectorAll('#detail .ovb[data-ovpic$="plate.png"]').length === 2`);
      const got = await page.evaluate(`Array.from(document.querySelectorAll('#detail .ovb[data-ovpic$="plate.png"]'), (b) => b.dataset.ovpic).sort()`);
      assert.deepStrictEqual(got, ['./plate.png', '_attachments/plate.png']);
    });
  });

  it('an answer from before a model reload does not put its "yes" over the newer refusal', async () => {
    const run = await start();
    await withPage({ width: 1449, height: 900 }, async (page) => {
      await openRunSheet(page, run);
      const state = await page.evaluate(`(async () => {
        const P = window.StagePage;
        const held = [];
        const real = P.getJson;
        P.getJson = (u) => (/overlayable/.test(u) ? new Promise((res) => { held.push(res); }) : real(u));
        const o = window.StageOverlay;
        const pic = '_attachments/late-plate.png';
        o.decision(pic, null);                                        // the first ask, left waiting
        P.parts.find((x) => x.name === 'overlay').onModel();          // a reload: the answers are asked again
        o.decision(pic, null);                                        // the second ask
        held[1]({ ok: false, why: 'A Keeper picture' });              // the newer one answers: refused
        await new Promise((r) => setTimeout(r, 30));
        held[0]({ ok: true });                                        // the older one, late: yes
        await new Promise((r) => setTimeout(r, 30));
        P.getJson = real;
        return o.decision(pic, null);
      })()`);
      assert.strictEqual(state && state.state, 'no', JSON.stringify(state));
    });
  });

  it('the add box, the picture search and Find close on a click outside, on Escape and on picking a result', async () => {
    const run = await start();
    await withPage({ width: 1449, height: 900 }, async (page) => {
      await openRunSheet(page, run);
      await selectScene(page, run.gate.key);
      const open = (sel) => page.waitFor(`!!document.querySelector(${q(sel)})`);
      const shut = (sel, box) => page.waitFor(`!document.querySelector(${q(sel)}) && document.getElementById(${q(box)}).value === ''`);
      // the add list's rows carry no ⤢ (their − stands there): Ada's picture in hers is left alone
      await tap(page, '#addQ');
      await page.type('ada');
      await open('#dAddRes .ar img');
      await page.sleep(100);
      assert.strictEqual(await page.evaluate('document.querySelectorAll("#dAddRes .ovb").length'), 0);
      await page.key('Escape');
      await shut('#dAddRes', 'addQ');
      // the add box: a click outside
      await tap(page, '#addQ');
      await page.type('frost');
      await open('#dAddRes .ar');
      await tap(page, '#detail .dhead h2');
      await shut('#dAddRes', 'addQ');
      // Escape
      await tap(page, '#addQ');
      await page.type('frost');
      await open('#dAddRes .ar');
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
