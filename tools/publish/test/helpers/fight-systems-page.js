'use strict';
// Shared by the run-sheet-fight-systems-*browser tests: the fight view for CoC and GURPS (step 6b Task 7) in a real
// browser, against the real server in this process, on
// temp copies of the Task 0 fixtures (test/fixtures/run-sheet-coc, run-sheet-gurps). Real input only: held clicks,
// key presses and inserted text (helpers/cdp.js); the test reads `?probe=1`'s `body.dataset.probe` and the DOM, and
// never sets a value or fires an event itself. Skipped without Chrome, except on CI. RS_SHOTS=<dir> keeps screenshots.
const { after } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { createTableServer, listenLocal } = require('../../lib/run-sheet/server');
const { listSessions, pickSession } = require('../../lib/run-sheet/sessions');
const { copyFixture, removeFixture } = require('./systems-fixture');
const { rowBoxOn } = require('./row-damage-box');
const { blankRow } = require('../../lib/run-sheet/web/fight-math');
const { stageSane: sane, where, picked, arrowStatus } = require('./fight-layout');
const { openRunSheet, startFightHere, selectScene } = require('./stage-page');

const SHOTS = process.env.RS_SHOTS || '';
async function shot(page, name) {
  if (SHOTS) { fs.mkdirSync(SHOTS, { recursive: true }); await page.screenshot(path.join(SHOTS, `${name}.png`)); }
}
// the players' screen has drawn the fight's order, with whose turn it is (names in it stay hidden until shown)
const PLAYERS_DRAWN = 'document.querySelectorAll("section.ord .row").length > 1 && document.querySelector("section.ord .row.cur") !== null';
// the probe, with the error a part's probe threw (body.dataset.probeError, which gm.js catches per part) beside it, for `sane`
const PROBE = '(() => { const p = JSON.parse(document.body.dataset.probe || "null"); if (p) p.probeError = document.body.dataset.probeError || null; return p; })()';
const SIZES = [[1449, 762], [1280, 762], [1100, 762]];
const VAULTS = {
  coc: {
    fixture: 'run-sheet-coc', session: 'Session 01 - Fog Bound',
    party: ['Characters/PCs/Iris Calder.md', 'Characters/PCs/Jonas Finch.md', 'Characters/PCs/Mabel Quill.md'],
  },
  gurps: {
    fixture: 'run-sheet-gurps', session: 'Session 01 - Crates',
    party: ['Characters/PCs/Corin Ash.md', 'Characters/PCs/Lysa Venn.md', 'Characters/PCs/Orrin Tate.md', 'Characters/PCs/Sela Drake.md'],
  },
};

const made = [];
const servers = [];
after(async () => {
  for (const t of servers) { try { await t.close(); } catch { /* closed already */ } }
  for (const d of made) removeFixture(d);
});

async function start(which, more, edit) {
  const v = VAULTS[which];
  const vault = copyFixture(v.fixture);
  made.push(vault);
  // these tests type into the rows' damage box (#916: a setting, off unless set)
  rowBoxOn(vault);
  if (edit) edit(vault);
  const picked = pickSession(listSessions(vault), v.session, vault);
  assert.ok(picked.session, picked.error);
  const t = createTableServer({ vaultPath: vault, session: picked.session, party: v.party, deps: { delayMs: 20, log: () => {}, ...(more || {}) } });
  const port = await listenLocal(t.server, 0);
  servers.push(t);
  const base = `http://127.0.0.1:${port}`;
  const model = (await (await fetch(`${base}/api/model`)).json()).model;
  return { ...t, vault, base, model };
}

const until = (page, test, ms) => page.waitFor(`(() => { const p = ${PROBE}; return p && (${test}) && p; })()`, ms);
const settled = (page) => until(page, 'p.saved === "Saved" && p.pending === 0');
const q = (v) => JSON.stringify(v);
// A real click that must land on the element it names.
async function tap(page, sel) {
  const r = await page.click(sel);
  assert.ok(r.inView && r.hit, `click ${sel}: ${JSON.stringify(r)}`);
  return r;
}
// A box clicked (which selects what it holds), the text typed, Enter. The text waits until the box has focus, and the
// test fails saying where focus is when the click did not give it (Task 13 fix round: a flake where Enter came
// without the typed text).
// `enter: false` leaves the text unsent; `settle: false` skips the wait for a save (a refused entry saves nothing).
// A box the page redrew under the click (a new element by the same selector) is clicked again: a slow machine can
// land the click on the box being replaced (macOS CI: the GURPS card's typed roll just after a refused one redrew the
// card). A box that was not replaced and still has no focus fails as before.
async function typeInto(page, sel, text, { enter = true, settle = true } = {}) {
  for (let tries = 0; ; tries += 1) {
    await page.evaluate(`(() => { const e = document.querySelector(${q(sel)}); if (e) e.__typeIntoMark = true; })()`);
    await tap(page, sel);
    try {
      await page.waitFor(`document.activeElement === document.querySelector(${q(sel)})`, 2000);
      break;
    } catch (e) {
      const replaced = await page.evaluate(`(() => { const e = document.querySelector(${q(sel)}); return !!e && !e.__typeIntoMark; })()`);
      if (replaced && tries < 3) continue;
      const at = await page.evaluate(`(() => { const a = document.activeElement; return a ? a.outerHTML.slice(0, 160) : 'nothing'; })()`);
      throw new Error(`typeInto ${sel}: the click left focus on ${at}, not the box${replaced ? ' (redrawn each try)' : ''}`);
    }
  }
  await page.type(String(text));
  if (enter) await page.key('Enter');
  return settle ? settled(page) : until(page, 'true');
}
const named = (p, name) => p.fight.rows.find((r) => r.name === name);
const order = (p) => p.fight.rows.filter((r) => r.in).map((r) => r.name);
const text = (page, sel) => page.evaluate(`(() => { const e = document.querySelector(${q(sel)}); return e ? e.textContent : null; })()`);
const texts = (page, sel) => page.evaluate(`Array.from(document.querySelectorAll(${q(sel)}), (e) => e.textContent)`);
const attrOf = (page, sel, a) => page.evaluate(`(() => { const e = document.querySelector(${q(sel)}); return e ? e.getAttribute(${q(a)}) : null; })()`);

// Every PC to beat `at`'s scene, then ⚔ Fight here and + the planned foes on the run sheet (the Stage at `/`), by real
// clicks: the order as the Fight press leaves it.
async function fightOn(page, run, at) {
  await openRunSheet(page, run);
  await startFightHere(page, run.model.beats[at].key);
  return until(page, 'p.fight && p.fight.rows.length > 0 && p.saved === "Saved" && p.pending === 0 && p.layout && p.layout.middleW !== undefined');
}
// The row's panel, by a click on its name.
async function peek(page, p, name) {
  await tap(page, `[data-fpeek="${named(p, name).id}"]`);
  return until(page, `p.fight.actingName === ${q(name)}`);
}
// "+ New" in the Add box: a row with no note.
async function addNew(page, name) {
  await tap(page, '#fAddName');
  await page.type(name);
  await page.waitFor('document.querySelector("[data-faddnew]")');
  await tap(page, '[data-faddnew]');
  return until(page, `p.fight.rows.some((r) => r.name === ${q(name)}) && p.saved === "Saved" && p.pending === 0`);
}
// Another window's actions, as the server takes them: the page hears them on its stream.
let otherN = 0;
async function fromOther(run, actions) {
  const { stateId } = await (await fetch(`${run.base}/api/state`)).json();
  const res = await fetch(`${run.base}/api/actions`, { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ stateId, base: 0, clientId: 'other-tab', actions: actions.map((a) => ({ id: `o-${++otherN}`, ...a })) }) });
  assert.strictEqual(res.status, 200);
}
// The split, as the old page's right pane edge, its fold, the rail's fold and the order's least width were read (one run
// sheet, Task 4): the middle's and the fight's widths, the right and left columns the page folded, the order's least width.
const split = (p) => [`${p.layout.middleW}/${p.layout.sideW}/${p.layout.beside}`, p.layout.auto.r, p.layout.auto.l, p.layout.orderMin];
// A panel box of the row the panel shows: `data-fs-<key>`.
const box = (p, name, key) => `#acting [data-fs-${key}="${named(p, name).id}"]`;
// CoC melee and damage (Tasks 16 and 17): the fight's log, a row's second line, where focus is, and the Net Loft started
const logOf = async (run) => (await (await fetch(`${run.base}/api/state`)).json()).state.events.filter((e) => e.fight).map((e) => e.text);
const row2 = (page, id) => page.evaluate(`(() => { const l = document.querySelector('li[data-row2=${q(id)}]'); return l ? l.textContent : ''; })()`);
const focusOn = (page) => page.evaluate('(() => { const a = document.activeElement; return a && a !== document.body ? a.outerHTML.slice(0, 120) : "body"; })()');
// the Net Loft (fixture Scene 5): Iris (DEX 55), two Dock Cultists (DEX 50, Fighting 40, Dodge 20, 2 attacks), Jonas, Mabel
async function netLoft(page, run) {
  const at = run.model.beats.findIndex((b) => /Net Loft/.test(b.title));
  let p = await fightOn(page, run, at);
  assert.deepStrictEqual(order(p), ['Iris Calder', 'Dock Cultist 1', 'Dock Cultist 2', 'Jonas Finch', 'Mabel Quill']);
  // Jonas and Mabel have no DEX: Start asks, and Start anyway starts
  await tap(page, '#fNext');
  await page.waitFor('document.querySelector("#fStartAnyway")', 3000);
  await tap(page, '#fStartAnyway');
  p = await until(page, 'p.fight.started && p.saved === "Saved" && p.pending === 0');
  assert.strictEqual(p.fight.rows.find((r) => r.id === p.fight.turn).name, 'Iris Calder');
  return p;
}
// Task 14: two Bouncers added with the Add box's count, their numbers typed in the panel; Bouncer 1 is fastest.
// `more` types further boxes on Bouncer 2 ([key, value] pairs). The dice always land 4, so every 3d6 is 12.
// `opened` true: the fight is open already (Fight pressed), so the page is not loaded again
async function bouncers(page, run, more, opened = false) {
  let p = opened ? await settled(page) : await fightOn(page, run, 1);
  await tap(page, '#fAddCount');
  await page.type('2');
  await tap(page, '#fAddName');
  await page.type('Bouncer');
  await page.waitFor('document.querySelector("[data-faddnew]")');
  await tap(page, '[data-faddnew]');
  p = await until(page, 'p.fight.rows.some((r) => r.name === "Bouncer 2") && p.saved === "Saved" && p.pending === 0');
  p = await peek(page, p, 'Bouncer 1');
  p = await typeInto(page, box(p, 'Bouncer 1', 'speed'), '9');
  p = await peek(page, p, 'Bouncer 2');
  for (const [key, value] of more) p = await typeInto(page, box(p, 'Bouncer 2', key), value);
  await tap(page, '#fNext');
  if (await page.evaluate('Boolean(document.querySelector("#fStartAnyway"))')) await tap(page, '#fStartAnyway');
  return until(page, 'p.fight.started && p.saved === "Saved" && p.pending === 0');
}
const focusIs = (page, sel) => page.waitFor(`document.activeElement === document.querySelector(${q(sel)})`, 3000);

module.exports = {
  bouncers, focusIs,
  SHOTS, shot, PLAYERS_DRAWN, PROBE, SIZES, VAULTS, start, until, settled, q, tap, typeInto, named, order, text, texts,
  attrOf, fightOn, peek, addNew, fromOther, split, box, logOf, row2, focusOn, netLoft,
  sane, where, picked, arrowStatus, blankRow, openRunSheet, startFightHere, selectScene,
};
