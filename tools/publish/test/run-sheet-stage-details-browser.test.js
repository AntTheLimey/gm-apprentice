'use strict';
// A scene's details on the run sheet (One run sheet, Task 5; spec 5.2, 5.4 Unmask, 5.10; decisions 2.2, 2.6, 2.8, 3.6,
// 3.7, 3.16), in a real browser against the real server, by real input only (helpers/cdp.js clicks and keys), never
// dispatchEvent or .click():
// - the blocks in the spec's order: the players' preview (only while not up), the header (with Read the whole scene →, no
//   Save), the picture behind, Who's here (PCs, then people with known-as and prep note, + Add at the foot), Points to
//   land, Threads here, the prep text (open), Treasure (read-only), GM notes (a closed fold), Notes (n) (a closed fold);
// - Unmask asks, then the players' screen shows the true name; undo masks again;
// - a note goes under the running fight's scene, else the selected scene (a hub place: beat and place), else Tonight's
//   "Not under a scene"; ✕ twice removes it.
// The vault is the players fixture, Session 02, with its Plan swapped for one built for these blocks.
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
const ADA = 'Characters/PCs/Ada Moss.md';
const BEN = 'Characters/PCs/Ben Hart.md';
const GILT = 'Characters/NPCs/Masked Gilt.md';
const CLERK = 'Characters/NPCs/Half Clerk.md';
const q = (v) => JSON.stringify(v);
const UNPLAYED = 'Chapters/Chapter 1/Scenes/Unplayed.md';
// a carried-over scene note with everything a beat scene has: prep text, foes, its own Treasure and a gm-only part
const UNPLAYED_NOTE = '---\ntype: scene\nchapter: "[[Chapter 1]]"\nstatus: planned\n---\n\n**Situation:** A scene nobody has used yet.\n\n**Starts it:** a knock\n\n**NPCs**\n- **[[Frost Wolf]] (2):** at the door\n\n**Treasure**\n- A brass key\n\n<!-- gm-only -->\n\n## GM Notes\n\nGMNOTE-Unplayed\n\n<!-- /gm-only -->\n';

// a person with half a stat block: at a social beat the numbers it lacks are its prep note (foes.js)
const CLERK_NOTE = '---\nname: Half Clerk\ntype: npc\n---\n\n## Overview\n\nCounts the coins.\n\n<!-- gm-only -->\n\n## GM Notes\n\n### Stats\n\nHalf Clerk, AC 12\n\n<!-- /gm-only -->\n';
const PLAN_TEXT = `---
type: session-plan
session: "[[Session 02 - The Test]]"
chapter: "[[Chapter 1]]"
---

## Session Intent

The gate, the tower and the wolves.

## Planned Scenes

### Scene 1: The Gate
**Type:** social
**Place:** [[The Gate]]
**Situation:** A courier waits in the frost.

**NPCs**
- **[[Masked Gilt]] (the courier):** hands over a letter
- **[[Half Clerk]]:** counts the coins

**Points to land**
- [ ] The courier's mask slips.

**Treasure**
- A silver bell clapper

### [[Midnight Peal]]
**NPCs**
- **[[Sister Fen]]:** will not climb

**Points to land**
- [ ] Fen admits the rope was cut.

**Treasure**
- The bell-ringer's key

### Scene 3: The Wolves
**Place:** [[The Chapel Yard]]
**Situation:** The pack comes over the wall.

**NPCs**
- **[[Frost Wolf]] (2):** hunting

**Treasure**
- A torn collar

### Scene 4: Dawn (hub)
**Where they can go**
- **[[The Gate House]]:** a fire.
- **The orchard:** bare trees.
`;

const made = [];
const servers = [];
after(async () => {
  for (const t of servers) { try { await t.close(); } catch { /* closed already */ } }
  for (const d of made) fs.rmSync(d, { recursive: true, force: true });
});

async function start() {
  const vault = fs.mkdtempSync(path.join(os.tmpdir(), 'rs-details-'));
  made.push(vault);
  fs.cpSync(FIXTURE, vault, { recursive: true });
  fs.writeFileSync(path.join(vault, CLERK), CLERK_NOTE);
  fs.writeFileSync(path.join(vault, PLAN), PLAN_TEXT);
  fs.writeFileSync(path.join(vault, UNPLAYED), UNPLAYED_NOTE);
  const picked = pickSession(listSessions(vault), 'Session 02 - The Test', vault);
  assert.ok(picked.session, picked.error);
  const t = createTableServer({ vaultPath: vault, session: picked.session, party: [ADA, BEN], deps: { delayMs: 20, log: () => {} } });
  const port = await listenLocal(t.server, 0);
  servers.push(t);
  const base = `http://127.0.0.1:${port}`;
  const model = (await (await fetch(`${base}/api/model`)).json()).model;
  const beat = (title) => model.beats.find((b) => b.title === title);
  const gate = beat('The Gate');
  const peal = model.beats.find((b) => b.sceneNote && b.sceneNote.endsWith('Midnight Peal.md'));
  const wolves = beat('The Wolves');
  const hub = model.beats.find((b) => b.title.startsWith('Dawn'));
  assert.ok(gate && peal && wolves && hub && hub.spots.length === 2, `the Plan reads: ${model.beats.map((b) => b.title)}`);
  const carried = model.scenes.find((x) => x.sceneNote === UNPLAYED);
  assert.ok(carried && carried.key.startsWith('sn-'), 'Unplayed is carried over');
  return { ...t, base, model, vault, gate, peal, wolves, hub, house: hub.spots[0], orchard: hub.spots[1], carried };
}

const ready = (page) => page.waitFor(`(() => { const p = ${PROBE}; return p && p.ready && p.saved === "Saved" && p; })()`);
const settled = (page) => page.waitFor(`(() => { const p = ${PROBE}; return p && p.saved === "Saved" && p.pending === 0 && p; })()`);
const until = (page, cond) => page.waitFor(`(() => { const p = ${PROBE}; return p && (${cond}) && p; })()`);
async function tap(page, sel) {
  const r = await page.click(sel);
  assert.ok(r.inView && r.hit, `click ${sel}: ${q(r)}`);
}
async function open(page, run) {
  await page.goto(`${run.base}/?probe=1`);
  return ready(page);
}
const serverState = async (run) => (await (await fetch(`${run.base}/api/state`)).json()).state;
const text = (page, sel) => page.evaluate(`(() => { const e = document.querySelector(${q(sel)}); return e ? e.textContent.replace(/\\s+/g, ' ').trim() : null; })()`);
// a block's heading, labels and list items, in order, as written (not as styled)
const lines = (page, sel) => page.evaluate(`(() => { const e = document.querySelector(${q(sel)}); return e ? Array.from(e.querySelectorAll('p, li'), (x) => x.textContent.replace(/\\s+/g, ' ').trim()) : null; })()`);
const has = (page, sel) => page.evaluate(`!!document.querySelector(${q(sel)})`);
// a scene opened by a real click on its row in the Scenes list
async function select(page, key) {
  await tap(page, `#scenes [data-sel=${q(key)}]`);
  await page.waitFor(`!!document.querySelector("#detail .dhead") && window.StageScenes.selected() === ${q(key)}`);
}
async function jot(page, words) {
  await tap(page, '#noteIn');
  await page.type(words);
  await page.key('Enter');
  await settled(page);
}

// the crew row and the fight read one rule for "planned for" (stage-points.js plannedAt): a plan left on a scene that is
// up (another tab's, sent late) is no plan, so the crew row never says "at" a scene the fight places nobody at
describe('the crew row\'s "at" reads the shared plan rule', { skip: browserSkip() }, () => {
  it('a stale plan on a scene up is not "at" it', async () => {
    const run = await start();
    await withPage({ width: 1449, height: 900 }, async (page) => {
      await open(page, run);
      await select(page, run.gate.key);
      await tap(page, '#dUp');
      await page.waitFor('!!document.querySelector("#dDown")');
      await settled(page);
      const { stateId, rev } = await (await fetch(`${run.base}/api/state`)).json();
      const res = await fetch(`${run.base}/api/actions`, { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ stateId, base: rev, clientId: 'stale-tab', actions: [{ id: 'st-1', type: 'scenePc', key: run.gate.key, pc: ADA, on: true }] }) });
      assert.strictEqual(res.status, 200);
      await page.waitFor(`(() => { const p = ${PROBE}; return p && p.saved === "Saved"; })()`);
      for (let i = 0; i < 50 && !((await serverState(run)).scenes[run.gate.key].pcs || []).includes(ADA); i++) await page.sleep(100);
      await select(page, run.wolves.key);
      await page.sleep(300);
      assert.strictEqual(await text(page, `#detail [data-crew=${q(ADA)}] small`), 'no scene', 'not "at The Gate"');
    });
  });
});

describe('a scene\'s details, in the spec\'s order (One run sheet, Task 5)', { skip: browserSkip() }, () => {
  it('blocks are in the spec\'s order', async () => {
    const run = await start();
    await withPage({}, async (page) => {
      await open(page, run);
      await select(page, run.peal.key);
      await jot(page, 'Fen looked at the rope.');
      await page.waitFor('!!document.getElementById("dNotes")');
      const ids = ['dHead', 'dPrev', 'dBehind', 'dWho', 'dPoints', 'dThreads', 'dPrep', 'dTreasure', 'dGm', 'dNotes'];
      const order = await page.evaluate(`(() => { const all = ${q(ids)}.map((id) => document.getElementById(id)); if (all.some((e) => !e)) return ${q(ids)}.filter((id, i) => !all[i]).map((id) => 'missing ' + id); return all.slice(1).every((e, i) => all[i].compareDocumentPosition(e) & Node.DOCUMENT_POSITION_FOLLOWING); })()`);
      assert.strictEqual(order, true, `in order: ${q(order)}`);
      // the prep text is never in a fold
      assert.strictEqual(await page.evaluate('!!document.getElementById("dPrep").closest("details")'), false);
      // the players' preview is full size: the details' whole width, the picture at its own shape
      await select(page, run.gate.key);
      await page.waitFor('(() => { const i = document.querySelector("#dPrev img.pbg"); return !!(i && i.complete && i.naturalWidth > 0); })()');
      const size = await page.evaluate('(() => { const d = document.getElementById("detail"); const p = document.getElementById("dPrev"); const i = p.querySelector("img.pbg"); const cs = getComputedStyle(d); const inner = d.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight); return { inner, w: p.getBoundingClientRect().width, iw: i.getBoundingClientRect().width, ih: i.getBoundingClientRect().height, ratio: i.naturalHeight / i.naturalWidth }; })()');
      assert.ok(Math.abs(size.w - size.inner) <= 2 && Math.abs(size.iw - size.w) <= 4, `full width: ${q(size)}`);
      assert.ok(Math.abs(size.ih - size.iw * size.ratio) <= 2, `at the picture's own shape: ${q(size)}`);
      assert.deepStrictEqual((await page.evaluate(PROBE)).errors, []);
    });
  });

  it('no Save button', async () => {
    const run = await start();
    await withPage({}, async (page) => {
      await open(page, run);
      for (const key of [run.gate.key, run.peal.key, run.house.key]) {
        await select(page, key);
        const words = await page.evaluate('Array.from(document.querySelectorAll("#detail button"), (b) => b.textContent + " " + (b.title || "")).join(" | ")');
        assert.doesNotMatch(words, /\bsave\b/i, words);
      }
    });
  });

  it('Read the whole scene opens Read at this scene and Stage returns to it', async () => {
    const run = await start();
    await withPage({}, async (page) => {
      await open(page, run);
      await select(page, run.peal.key);
      await tap(page, '#dReadAll');
      await until(page, 'p.read && p.read.mode === "read"');
      assert.strictEqual(await text(page, '#read .readbody section:not([hidden]) > h2'), run.peal.title);
      // a hub's place opens its beat's section, at the place
      await tap(page, '#mStage');
      await until(page, 'p.read && p.read.mode === "stage"');
      assert.strictEqual(await page.evaluate('window.StageScenes.selected()'), run.peal.key);
      assert.strictEqual(await text(page, '#detail .dhead h2'), await page.evaluate(`window.StageScenes.name(${q(run.peal.key)})`));
      await select(page, run.house.key);
      await tap(page, '#dReadAll');
      await until(page, 'p.read && p.read.mode === "read"');
      assert.strictEqual(await text(page, '#read .readbody section:not([hidden]) > h2'), run.hub.title);
      assert.strictEqual(await text(page, '#read .toc button.h3.on'), 'The Gate House');
      await tap(page, '#mStage');
      await until(page, 'p.read && p.read.mode === "stage"');
      assert.strictEqual(await page.evaluate('window.StageScenes.selected()'), run.house.key);
      assert.ok(await has(page, '#detail .dhead'));
    });
  });

  it('Who\'s here lists PCs then people with known-as and prep note', async () => {
    const run = await start();
    await withPage({}, async (page) => {
      await open(page, run);
      await select(page, run.gate.key);
      const order = await page.evaluate('(() => { const w = document.getElementById("dWho"); const c = w && w.querySelector("#dCrew"); const i = w && w.querySelector("#dIn"); const a = w && w.querySelector("#addQ"); return !!(c && i && a) && !!(c.compareDocumentPosition(i) & Node.DOCUMENT_POSITION_FOLLOWING) && !!(i.compareDocumentPosition(a) & Node.DOCUMENT_POSITION_FOLLOWING) && Array.from(w.querySelectorAll("input")).pop() === a; })()');
      assert.strictEqual(order, true, 'the crew, then the people, then + Add at the foot, all in Who\'s here');
      assert.match(await text(page, `#dWho [data-in=${q(GILT)}]`), /Masked Gilt.*known as the courier/);
      assert.match(await text(page, `#dWho [data-in=${q(CLERK)}]`), /Half Clerk.*no hit points/);
      // read-only: neither is a control
      assert.strictEqual(await page.evaluate(`!!document.querySelector('#dWho [data-in=${q(GILT)}] .aka').closest('button, input')`), false);
      assert.strictEqual(await page.evaluate(`!!document.querySelector('#dWho [data-in=${q(CLERK)}] .pnote').closest('button, input')`), false);
      // Unmask only on the person whose note has a true name
      assert.ok(await has(page, `#dWho [data-unmask=${q(GILT)}]`));
      assert.strictEqual(await page.evaluate('document.querySelectorAll("#dWho [data-unmask]").length'), 1);
    });
  });

  it('Unmask asks, then the players\' screen shows the true name', async () => {
    const run = await start();
    await withPage({}, async (page) => {
      await open(page, run);
      await select(page, run.gate.key);
      await tap(page, '#dUp');
      await page.waitFor('!!document.getElementById("dDown")');
      await settled(page);
      const players = await page.newTab(`${run.base}/players?probe=1`);
      // the courier is drawn on their screen first, by his masked name, so "no true name" is never read off an empty page
      await players.waitFor('document.body.innerText.includes("Masked Gilt")');
      assert.doesNotMatch(await players.evaluate('document.body.innerText'), /Truename/);
      // the first click only asks, in place
      await tap(page, `#dWho [data-unmask=${q(GILT)}]`);
      await page.waitFor('!!document.querySelector("#dWho [data-unmask-yes]")');
      assert.match(await text(page, `#dWho [data-in=${q(GILT)}]`), /Unmask as Lucan Truename\? ✓ \/ ✕/);
      assert.strictEqual((await serverState(run)).unmask[GILT], undefined, 'nothing sent yet');
      // ✕ backs out
      await tap(page, '#dWho [data-unmask-no]');
      await page.waitFor('!document.querySelector("#dWho [data-unmask-yes]")');
      await tap(page, `#dWho [data-unmask=${q(GILT)}]`);
      await tap(page, '#dWho [data-unmask-yes]');
      await settled(page);
      const st = await serverState(run);
      assert.deepStrictEqual([st.unmask[GILT].on, st.unmask[GILT].name], [true, 'Lucan Truename']);
      await players.waitFor('document.body.innerText.includes("Lucan Truename")');
      assert.match(await text(page, `#dWho [data-in=${q(GILT)}]`), /Unmasked · undo/);
      // undo masks again
      await tap(page, `#dWho [data-unmask=${q(GILT)}]`);
      await settled(page);
      assert.strictEqual((await serverState(run)).unmask[GILT].on, false);
      await players.waitFor('!document.body.innerText.includes("Lucan Truename")');
      assert.deepStrictEqual((await page.evaluate(PROBE)).errors, []);
    });
  });

  it('Treasure lists the scene\'s own and its foes\' hoards, read-only', async () => {
    const run = await start();
    await withPage({}, async (page) => {
      await open(page, run);
      await select(page, run.gate.key);
      assert.deepStrictEqual(await lines(page, '#dTreasure'), ['Treasure', 'A silver bell clapper'], 'its own, no foe with a hoard');
      assert.strictEqual(await page.evaluate('document.querySelectorAll("#dTreasure button, #dTreasure input, #dTreasure select").length'), 0);
      // both together: the scene's own list, then the Frost Wolf's hoard under its name
      await select(page, run.wolves.key);
      assert.deepStrictEqual(await lines(page, '#dTreasure'), ['Treasure', 'A torn collar', 'Frost Wolf\'s hoard', 'A wolf-tooth necklace']);
      assert.strictEqual(await page.evaluate('document.querySelectorAll("#dTreasure button, #dTreasure input, #dTreasure select").length'), 0);
      await select(page, run.orchard.key);
      assert.strictEqual(await has(page, '#dTreasure'), false, 'none, no block');
    });
  });

  it('GM notes fold shows only on a scene note with a gm-only part, and is closed', async () => {
    const run = await start();
    await withPage({}, async (page) => {
      await open(page, run);
      await select(page, run.peal.key);
      assert.strictEqual(await page.evaluate('document.getElementById("dGm").tagName'), 'DETAILS');
      assert.strictEqual(await page.evaluate('document.getElementById("dGm").open'), false, 'closed');
      assert.match(await page.evaluate('document.getElementById("dGm").textContent'), /GMNOTE-Midnight Peal/);
      // opened, it stays open through a redraw
      await tap(page, '#dGm > summary');
      await page.waitFor('document.getElementById("dGm").open');
      await jot(page, 'a redraw');
      assert.strictEqual(await page.evaluate('document.getElementById("dGm").open'), true);
      for (const key of [run.gate.key, run.wolves.key]) {
        await select(page, key);
        assert.strictEqual(await has(page, '#dGm'), false);
      }
    });
  });

  it('a note typed with a scene selected lands in its Notes (n) and ✕ twice removes it', async () => {
    const run = await start();
    await withPage({}, async (page) => {
      await open(page, run);
      await select(page, run.gate.key);
      assert.strictEqual(await has(page, '#dNotes'), false, 'no notes, no fold');
      await jot(page, 'The courier limps.');
      let st = await serverState(run);
      const j = st.jots.find((x) => x.text === 'The courier limps.');
      assert.deepStrictEqual([j.beat, j.spot], [run.gate.key, null], 'a one-place beat: the beat');
      await page.waitFor('!!document.getElementById("dNotes")');
      assert.strictEqual(await text(page, '#dNotes > summary'), 'Notes (1)');
      assert.strictEqual(await page.evaluate('document.getElementById("dNotes").open'), false, 'closed');
      await tap(page, '#dNotes > summary');
      await page.waitFor('document.getElementById("dNotes").open');
      assert.match(await text(page, '#dNotes'), /The courier limps\./);
      // ✕ once asks, twice removes
      await tap(page, `#dNotes [data-unjot=${q(j.id)}]`);
      await page.waitFor(`document.querySelector('#dNotes [data-unjot=${q(j.id)}]').textContent.includes('Remove?')`);
      assert.ok((await serverState(run)).jots.some((x) => x.id === j.id), 'still there after one click');
      await tap(page, `#dNotes [data-unjot=${q(j.id)}]`);
      await settled(page);
      assert.ok(!(await serverState(run)).jots.some((x) => x.id === j.id));
      await page.waitFor('!document.getElementById("dNotes")');

      // a hub place: the beat and the place
      await select(page, run.house.key);
      await jot(page, 'The fire is out.');
      st = await serverState(run);
      const h = st.jots.find((x) => x.text === 'The fire is out.');
      assert.deepStrictEqual([h.beat, h.spot], [run.hub.key, run.house.key]);
      await page.waitFor('!!document.getElementById("dNotes")');
      assert.strictEqual(await text(page, '#dNotes > summary'), 'Notes (1)');
      await select(page, run.orchard.key);
      assert.strictEqual(await has(page, '#dNotes'), false, 'another place of the hub has none');
    });
  });

  it('a note with no scene sits in Tonight\'s Not under a scene', async () => {
    const run = await start();
    await withPage({}, async (page) => {
      await open(page, run);
      assert.strictEqual(await page.evaluate('window.StageScenes.selected()'), null);
      await jot(page, 'Somebody whistled.');
      const j = (await serverState(run)).jots.find((x) => x.text === 'Somebody whistled.');
      assert.deepStrictEqual([j.beat, j.spot], [null, null]);
      await page.waitFor('!!document.getElementById("tLoose")');
      assert.strictEqual(await page.evaluate('document.getElementById("tLoose").tagName'), 'DETAILS');
      assert.strictEqual(await text(page, '#tLoose > summary'), 'Not under a scene (1)');
      await tap(page, '#tLoose > summary');
      await page.waitFor('document.getElementById("tLoose").open');
      assert.match(await text(page, '#tLoose'), /Somebody whistled\./);
      // ✕ twice removes it there too
      await tap(page, `#tLoose [data-unjot=${q(j.id)}]`);
      await tap(page, `#tLoose [data-unjot=${q(j.id)}]`);
      await settled(page);
      assert.deepStrictEqual((await serverState(run)).jots, []);
      await page.waitFor('!document.getElementById("tLoose")');
    });
  });

  it('a note during a fight goes under the fight\'s scene', async () => {
    const run = await start();
    await withPage({}, async (page) => {
      await open(page, run);
      await select(page, run.wolves.key);
      await tap(page, '#dAll');
      await until(page, 'p.details && p.details.crew.length && p.details.crew.every((c) => c.here)');
      await tap(page, '#dUp');
      await page.waitFor('!!document.querySelector("#dDown")');
      await tap(page, '#dFight');
      await until(page, 'p.stageFight && p.stageFight.fighting && p.fight');
      await settled(page);
      // another scene selected on the left: the fight's scene still wins
      await tap(page, `#scenes [data-sel=${q(run.gate.key)}]`);
      await page.waitFor(`window.StageScenes.selected() === ${q(run.gate.key)}`);
      await jot(page, 'A wolf bit Ben.');
      const j = (await serverState(run)).jots.find((x) => x.text === 'A wolf bit Ben.');
      assert.deepStrictEqual([j.beat, j.spot], [run.wolves.key, null]);
    });
  });

  it('⋯ Delete shows only on a scene made at the table, asks once, then asks StageScenes.remove', async () => {
    const run = await start();
    await withPage({}, async (page) => {
      await open(page, run);
      // until Task 7's StageScenes.remove is there, no ⋯ at all; a stand-in here records what Delete asks of it
      await select(page, run.gate.key);
      assert.strictEqual(await has(page, '#dMore'), false);
      await page.evaluate('window.__removed = []; window.StageScenes.remove = (key) => { window.__removed.push(key); return { ok: false, say: "A PC stands there: move them first." }; }; window.StagePage.render()');
      assert.strictEqual(await has(page, '#dMore'), false, 'never on a Plan scene');
      // a scene made at the table (made here by the page's own call: the box that makes one is tested elsewhere)
      const key = await page.evaluate(`window.StageScenes.makeAt(${q('Locations/The Gate House.md')})`);
      await page.waitFor(`window.StageScenes.selected() === ${q(key)} && !!document.getElementById("dMore")`);
      assert.strictEqual(await has(page, '#dDelete'), false, 'Delete sits under ⋯');
      await tap(page, '#dMore');
      await page.waitFor('!!document.getElementById("dDelete")');
      await tap(page, '#dDelete');
      await page.waitFor('document.getElementById("dDelete").textContent.includes("Delete?")');
      assert.deepStrictEqual(await page.evaluate('window.__removed'), [], 'one click only asks');
      await tap(page, '#dDelete');
      assert.deepStrictEqual(await page.evaluate('window.__removed'), [key]);
      // refused: the reason is said in place, beside ⋯ (Task 7 fix round 1: remove only answers)
      await page.waitFor('(document.getElementById("dDeleteSay") || {}).textContent === "A PC stands there: move them first."');
    });
  });

  it('a carried-over scene shows its note\'s prep text, Treasure and GM notes as a beat scene does', async () => {
    const run = await start();
    await withPage({}, async (page) => {
      await open(page, run);
      await select(page, run.carried.key);
      assert.match(await text(page, '#dPrep'), /A scene nobody has used yet\..*a knock/);
      assert.deepStrictEqual(await lines(page, '#dTreasure'), ['Treasure', 'A brass key', 'Frost Wolf\'s hoard', 'A wolf-tooth necklace']);
      assert.strictEqual(await page.evaluate('document.getElementById("dGm").open'), false);
      assert.match(await page.evaluate('document.getElementById("dGm").textContent'), /GMNOTE-Unplayed/);
      assert.deepStrictEqual((await page.evaluate(PROBE)).errors, []);
    });
  });

  it('the preview shows only while not up', async () => {
    const run = await start();
    await withPage({}, async (page) => {
      await open(page, run);
      await select(page, run.gate.key);
      assert.ok(await has(page, '#dPrev'));
      await tap(page, '#dUp');
      await page.waitFor('!!document.getElementById("dDown") && !document.getElementById("dPrev")');
      await tap(page, '#dDown');
      await page.waitFor('!!document.getElementById("dUp") && !!document.getElementById("dPrev")');
    });
  });
});
