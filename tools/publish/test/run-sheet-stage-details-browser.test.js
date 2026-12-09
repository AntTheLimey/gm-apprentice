'use strict';
// A scene's details on the run sheet (One run sheet, Task 5; spec 5.2, 5.4 Unmask, 5.10; decisions 2.2, 2.6, 2.8, 3.6,
// 3.7, 3.16), in a real browser against the real server, by real input only (helpers/cdp.js clicks and keys), never
// dispatchEvent or .click():
// - the blocks in order: the header (with Read the whole scene →, no Save), Who's here (PCs, then people with known-as
//   and prep note, + Add at the foot) and Points to land straight under it, the picture behind, Threads here, the prep
//   text (open), Treasure (read-only), GM notes (a closed fold), Notes (n) (a closed fold); no players' preview (C1);
// - + Add, the prototype's: tonight's cast first, the vault after, "+ <typed>" someone new last; a pick or Esc clears it;
// - a thing opens on the right; the crew's colours, the kind column, the × badge and the thumbnails' size (the rework);
// - hidden labels use the system's word (GM here, a D&D campaign); a PC listed among a scene's people shows as the PC;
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
const SP = require('./helpers/stage-page');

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

async function start({ plan = PLAN_TEXT, files = {} } = {}) {
  const vault = fs.mkdtempSync(path.join(os.tmpdir(), 'rs-details-'));
  made.push(vault);
  fs.cpSync(FIXTURE, vault, { recursive: true });
  fs.writeFileSync(path.join(vault, CLERK), CLERK_NOTE);
  fs.writeFileSync(path.join(vault, PLAN), plan);
  for (const [rel, body] of Object.entries(files)) fs.writeFileSync(path.join(vault, rel), body);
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
// a real click once the target is under its own centre and has stopped moving: on a slow machine a redraw or a layout
// still settling can leave it covered or moving for a moment (macOS CI missed a click so)
async function tap(page, sel) {
  await page.evaluate('window.__tapAt = null');
  await page.waitFor(`(() => { const e = document.querySelector(${q(sel)}); if (!e) return false; e.scrollIntoView({ block: 'nearest' });
    const r = e.getBoundingClientRect(); const k = ${q(sel)} + '@' + Math.round(r.x) + ',' + Math.round(r.y); const same = window.__tapAt === k; window.__tapAt = k;
    const t = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2); return same && !!t && (t === e || e.contains(t)); })()`);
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
      const ids = ['dHead', 'dWho', 'dPoints', 'dBehind', 'dThreads', 'dPrep', 'dTreasure', 'dGm', 'dNotes'];
      const order = await page.evaluate(`(() => { const all = ${q(ids)}.map((id) => document.getElementById(id)); if (all.some((e) => !e)) return ${q(ids)}.filter((id, i) => !all[i]).map((id) => 'missing ' + id); return all.slice(1).every((e, i) => all[i].compareDocumentPosition(e) & Node.DOCUMENT_POSITION_FOLLOWING); })()`);
      assert.strictEqual(order, true, `in order: ${q(order)}`);
      // the prep text is never in a fold
      assert.strictEqual(await page.evaluate('!!document.getElementById("dPrep").closest("details")'), false);
      // Who's here is the header's next sibling, Points to land the one after (C1)
      assert.strictEqual(await page.evaluate('document.getElementById("dHead").nextElementSibling.id'), 'dWho');
      assert.strictEqual(await page.evaluate('document.getElementById("dWho").nextElementSibling.id'), 'dPoints');
      // no players' preview in Focus Detail, up or not (the Stage panel above is the check before ▶)
      await select(page, run.gate.key);
      assert.strictEqual(await has(page, '#dPrev'), false);
      assert.doesNotMatch(await text(page, '#detail'), /What they.ll see/);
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
      await SP.settleOn(page, `#dNotes [data-unjot=${q(j.id)}]`);
      await tap(page, `#dNotes [data-unjot=${q(j.id)}]`);
      await page.waitFor(`document.querySelector('#dNotes [data-unjot=${q(j.id)}]').textContent.includes('Remove?')`);
      assert.ok((await serverState(run)).jots.some((x) => x.id === j.id), 'still there after one click');
      // the arming lasts 4 s (ARM_MS): a long settle may outlast it, and then a click only arms again. So settle, and if
      // the arming ran out meanwhile, arm again (the box is settled now) before the confirming click.
      await SP.settleOn(page, `#dNotes [data-unjot=${q(j.id)}]`);
      const armed = () => page.evaluate(`(() => { const e = document.querySelector('#dNotes [data-unjot=${q(j.id)}]'); return !!e && e.textContent.includes('Remove?'); })()`);
      if (!(await armed())) {
        await tap(page, `#dNotes [data-unjot=${q(j.id)}]`);
        await page.waitFor(`document.querySelector('#dNotes [data-unjot=${q(j.id)}]').textContent.includes('Remove?')`);
        assert.ok((await serverState(run)).jots.some((x) => x.id === j.id), 'still there after the arming again');
      }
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

  it('no preview while up either', async () => {
    const run = await start();
    await withPage({}, async (page) => {
      await open(page, run);
      await select(page, run.gate.key);
      await tap(page, '#dUp');
      await page.waitFor('!!document.getElementById("dDown")');
      assert.strictEqual(await has(page, '#dPrev'), false);
      await tap(page, '#dDown');
      await page.waitFor('!!document.getElementById("dUp")');
      assert.strictEqual(await has(page, '#dPrev'), false);
    });
  });
});

describe('Focus Detail as the prototype has it (the rework: L3-L6, L9, L11, L12, K1)', { skip: browserSkip() }, () => {
  const FEN = 'Characters/NPCs/Sister Fen.md';
  const MAP = 'Documents/Map of the Gate.md';
  const ABBOT = 'Characters/NPCs/Hidden Abbot.md';
  const rows = (page) => page.evaluate('Array.from(document.querySelectorAll("#dAddRes .ar"), (b) => ({ add: b.dataset.add || null, unadd: b.dataset.unadd || null, addnew: b.dataset.addnew || null, text: b.textContent.replace(/\\s+/g, " ").trim(), pic: !!b.querySelector("img, .ph") }))');

  it('+ Add: tonight\'s cast first, a floating list with pictures, someone new last; a pick and Esc clear it', async () => {
    const run = await start();
    await withPage({ width: 1449, height: 900 }, async (page) => {
      await open(page, run);
      await select(page, run.gate.key);
      await tap(page, '#addQ');
      await page.type('fen');
      await page.waitFor(`!!document.querySelector('#dAddRes [data-add=${q(FEN)}]') && !!document.querySelector('#dAddRes [data-addnew]')`);
      let got = await rows(page);
      assert.strictEqual(got[0].add, FEN, `tonight's cast first: ${q(got)}`);
      assert.match(got[0].text, /Sister Fen\s*People\s*\+$/);
      assert.ok(got.slice(0, -1).every((x) => x.pic), 'each row has its picture (or its blank)');
      const last = got[got.length - 1];
      assert.strictEqual(last.addnew, 'fen');
      assert.match(last.text, /^\+ fen\s*someone new, with no note yet$/);
      assert.ok(got.length <= 15, 'at most 14 found, then someone new');
      const look = await page.evaluate('(() => { const r = document.getElementById("dAddRes"); const cs = getComputedStyle(r); const i = r.querySelector(".ar img, .ar .ph").getBoundingClientRect(); return { pos: cs.position, w: r.getBoundingClientRect().width, pic: [Math.round(i.width), Math.round(i.height)] }; })()');
      assert.deepStrictEqual(look, { pos: 'absolute', w: 340, pic: [30, 30] });
      // Esc clears the box and closes the list
      await page.key('Escape');
      await page.waitFor('!document.getElementById("dAddRes") && document.getElementById("addQ").value === ""');
      // someone new: in the scene by name, the box cleared
      await tap(page, '#addQ');
      await page.type('Old Tom');
      await page.waitFor('!!document.querySelector("#dAddRes [data-addnew]")');
      await tap(page, '#dAddRes [data-addnew]');
      await page.waitFor('!document.getElementById("dAddRes") && document.getElementById("addQ").value === "" && !!document.querySelector(\'#dIn [data-in="new:Old Tom"]\')');
      await settled(page);
      assert.ok((await serverState(run)).scenes[run.gate.key].people.includes('new:Old Tom'));
      // a pick from tonight's cast clears it too; the row then reads − (in the scene)
      await tap(page, '#addQ');
      await page.type('fen');
      await page.waitFor(`!!document.querySelector('#dAddRes [data-add=${q(FEN)}]')`);
      await tap(page, `#dAddRes [data-add=${q(FEN)}]`);
      await page.waitFor(`!document.getElementById("dAddRes") && document.getElementById("addQ").value === "" && !!document.querySelector('#dIn [data-in=${q(FEN)}]')`);
      await tap(page, '#addQ');
      await page.type('fen');
      await page.waitFor(`!!document.querySelector('#dAddRes [data-unadd=${q(FEN)}]')`);
      got = await rows(page);
      assert.match(got[0].text, /−$/);
      assert.deepStrictEqual((await page.evaluate(PROBE)).errors, []);
    });
  });

  it('a thing in the scene opens on the right to read; the × is a corner badge shown on hover', async () => {
    const run = await start();
    await withPage({ width: 1449, height: 900 }, async (page) => {
      await open(page, run);
      await select(page, run.gate.key);
      await tap(page, '#addQ');
      await page.type('map of the gate');
      await page.waitFor(`!!document.querySelector('#dAddRes [data-add=${q(MAP)}]')`);
      await tap(page, `#dAddRes [data-add=${q(MAP)}]`);
      const peek = `#dIn [data-in=${q(MAP)}] button[data-peek=${q(MAP)}]`;
      await page.waitFor(`!!document.querySelector(${q(peek)})`);
      await settled(page);
      await tap(page, peek);
      await until(page, `p.find && p.find.open && p.find.open.path === ${q(MAP)} && p.find.open.loaded`);
      assert.strictEqual(await page.evaluate('!document.getElementById("noteView").hidden'), true, 'it reads on the right');
      assert.match(await text(page, '#noteView .nvname'), /Map of the Gate/);
      // the ×: hidden until the pointer is over the chip, then a small red round badge at its corner
      const x = `#dIn [data-in=${q(MAP)}] [data-rm]`;
      const xs = (sel) => page.evaluate(`(() => { const b = document.querySelector(${q(sel)}); const cs = getComputedStyle(b); return { op: cs.opacity, pos: cs.position, w: Math.round(b.getBoundingClientRect().width), r: cs.borderTopLeftRadius }; })()`);
      // (the thing's button has focus from the click, and a chip with focus shows its × too: a click elsewhere first)
      await tap(page, '#detail .dhead h2');
      await page.mouse('mouseMoved', 2, 2);
      await page.waitFor(`getComputedStyle(document.querySelector(${q(x)})).opacity === '0'`);
      assert.strictEqual((await xs(x)).pos, 'absolute');
      // a redraw replaces the chip under a still pointer (it is :hover again only at the next move), so a hand's small moves
      await page.evaluate(`document.querySelector('#dIn [data-in=${q(MAP)}]').scrollIntoView({ block: 'center' })`);
      let shown = false;
      for (let i = 0; i < 30 && !shown; i++) {
        const b = await page.box(`#dIn [data-in=${q(MAP)}]`);
        await page.mouse('mouseMoved', b.left + b.width / 2 + (i % 2), b.top + b.height / 2);
        await page.sleep(100);
        shown = await page.evaluate(`getComputedStyle(document.querySelector(${q(x)})).opacity === '1'`);
      }
      const diag = shown ? null : await page.evaluate(`(() => { const n = document.querySelector('#dIn [data-in=${q(MAP)}]'); const r = n.getBoundingClientRect(); const top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); return { hov: n.matches(':hover'), top: top && top.outerHTML.slice(0, 120), hovered: Array.from(document.querySelectorAll(':hover')).map((e) => e.tagName + '.' + e.className).join(' > ') }; })()`);
      assert.ok(shown, `the × shows with the pointer over the chip: ${q(diag)}`);
      assert.strictEqual((await xs(x)).w, 18);
      // a click on it takes the thing out
      await tap(page, x);
      await page.waitFor(`!document.querySelector('#dIn [data-in=${q(MAP)}]')`);
    });
  });

  it('crew colours, the kind column and the picture-behind thumbnails', async () => {
    const run = await start();
    await withPage({ width: 1449, height: 900 }, async (page) => {
      await open(page, run);
      // Ben planned for the Wolves; Ada here at the Gate
      await select(page, run.wolves.key);
      await tap(page, `#dCrew [data-crew=${q(BEN)}]`);
      await settled(page);
      await select(page, run.gate.key);
      await tap(page, `#dCrew [data-crew=${q(ADA)}]`);
      await settled(page);
      await page.waitFor(`document.querySelector('#dCrew [data-crew=${q(ADA)}]').classList.contains('on') && document.querySelector('#dCrew [data-crew=${q(BEN)}]').classList.contains('else')`);
      // the page's own colours, read through a probe element
      const want = await page.evaluate('(() => { const e = document.createElement("i"); document.body.append(e); const c = (v) => { e.style.color = v; return getComputedStyle(e).color; }; const r = { ok: c("var(--ok)"), bad: c("var(--bad)") }; e.remove(); return r; })()');
      const crew = (note) => page.evaluate(`(() => { const cs = getComputedStyle(document.querySelector(${q(`#dCrew [data-crew=${q(note)}]`)})); return { style: cs.borderTopStyle, color: cs.borderTopColor, bg: cs.backgroundColor }; })()`);
      const ada = await crew(ADA);
      assert.deepStrictEqual([ada.style, ada.color], ['solid', want.ok], `here is green: ${q(ada)}`);
      assert.notStrictEqual(ada.bg, 'rgba(0, 0, 0, 0)', 'with a fill');
      const ben = await crew(BEN);
      assert.strictEqual(ben.style, 'solid');
      assert.notStrictEqual(ben.color, want.ok, 'another scene is not green');
      // Ben taken off his plan: on no scene, red dashed
      await select(page, run.wolves.key);
      await tap(page, `#dCrew [data-crew=${q(BEN)}]`);
      await settled(page);
      await select(page, run.gate.key);
      await page.waitFor(`document.querySelector('#dCrew [data-crew=${q(BEN)}]').classList.contains('loose')`);
      const loose = await crew(BEN);
      assert.deepStrictEqual([loose.style, loose.color], ['dashed', want.bad]);
      // each kind a row: its label a 150 px column on the left, a hairline above
      const kg = await page.evaluate('(() => { const g = document.querySelector("#dIn .kgrp"); const l = g.querySelector(".kl").getBoundingClientRect(); const c = g.querySelector(".kchips").getBoundingClientRect(); const cs = getComputedStyle(g); return { flex: cs.display, line: cs.borderTopStyle, lw: Math.round(l.width), beside: c.left >= l.right && Math.abs(c.top - l.top) < 12 }; })()');
      assert.deepStrictEqual(kg, { flex: 'flex', line: 'solid', lw: 150, beside: true });
      // the picture behind: 120 x 68 with its name in a strip below
      await page.waitFor('(() => { const i = document.querySelector("#dOwn .bth img"); return !!i && i.complete; })()');
      const th = await page.evaluate('(() => { const b = document.querySelector("#dOwn .bth"); const i = b.querySelector("img").getBoundingClientRect(); const n = b.querySelector("span").getBoundingClientRect(); return { w: Math.round(b.getBoundingClientRect().width), iw: Math.round(i.width), ih: Math.round(i.height), below: n.top >= i.bottom - 1 }; })()');
      assert.deepStrictEqual(th, { w: 120, iw: 116, ih: 68, below: true });
    });
  });

  it('hidden labels use the system\'s word: GM in a D&D campaign, never KEEPER', async () => {
    const run = await start();
    await withPage({ width: 1449, height: 900 }, async (page) => {
      await open(page, run);
      await select(page, run.gate.key);
      await tap(page, '#addQ');
      await page.type('hidden abbot');
      await page.waitFor(`!!document.querySelector('#dAddRes [data-add=${q(ABBOT)}]')`);
      assert.match(await text(page, `#dAddRes [data-add=${q(ABBOT)}]`), /GM · People/);
      await tap(page, `#dAddRes [data-add=${q(ABBOT)}]`);
      await page.waitFor(`!!document.querySelector('#dIn [data-in=${q(ABBOT)}] .keeper')`);
      assert.match(await text(page, `#dIn [data-in=${q(ABBOT)}] .keeper small`), /^GM · hidden$/);
      assert.match(await page.evaluate(`document.querySelector('#dIn [data-in=${q(ABBOT)}] .keeper').title`), /^From a GM note/);
      assert.strictEqual(await has(page, `[data-showp=${q(ABBOT)}]`), false, 'never a Show');
      assert.doesNotMatch(await text(page, '#detail'), /KEEPER|Keeper/);
      await settled(page);
      const st = await serverState(run);
      assert.ok(st.scenes[run.gate.key].hidden.includes(ABBOT), 'it went in hidden');
    });
  });

  it('a PC listed among a scene\'s people shows once, as the PC, never as a person to show', async () => {
    const run = await start({ plan: PLAN_TEXT.replace('- **[[Half Clerk]]:** counts the coins', '- **[[Half Clerk]]:** counts the coins\n- **[[Ada Moss]]:** waits by the gate') });
    assert.ok(run.model.scenes.find((x) => x.key === run.gate.key).people.some((x) => x.note === ADA), 'the Plan lists Ada among the Gate\'s people');
    await withPage({ width: 1449, height: 900 }, async (page) => {
      await open(page, run);
      await select(page, run.gate.key);
      assert.strictEqual(await page.evaluate(`document.querySelectorAll('#dIn [data-in=${q(ADA)}]').length`), 1, 'once among the people');
      assert.strictEqual(await has(page, `[data-showp=${q(ADA)}]`), false, 'no shown/hidden toggle');
      const chip = await page.evaluate(`(() => { const c = document.querySelector('#dIn [data-in=${q(ADA)}] .cr'); return { tag: c.tagName, comp: c.classList.contains('comp'), title: c.title, kind: c.closest('.kgrp').dataset.kind }; })()`);
      assert.deepStrictEqual([chip.tag, chip.comp, chip.kind], ['SPAN', true, 'People']);
      assert.match(chip.title, /A PC goes up with the party/);
      assert.strictEqual(await page.evaluate(`document.querySelectorAll('#dCrew [data-crew=${q(ADA)}]').length`), 1, 'and once in the PCs row');
      assert.doesNotMatch(await text(page, `#dIn [data-in=${q(ADA)}]`), /\bshown\b|\bhidden\b/);
    });
  });

  it('a PC not in tonight\'s party listed among a scene\'s people is no toggle either (the players\' screen leaves every PC out)', async () => {
    const CAL = 'Characters/PCs/Cal Absent.md';
    const run = await start({
      files: { [CAL]: '---\ntype: pc\nname: Cal Absent\nstatus: alive\n---\n\n# Cal Absent\n' },
      plan: PLAN_TEXT.replace('- **[[Half Clerk]]:** counts the coins', '- **[[Half Clerk]]:** counts the coins\n- **[[Cal Absent]]:** off sick'),
    });
    assert.ok(run.model.scenes.find((x) => x.key === run.gate.key).people.some((x) => x.note === CAL), 'the Plan lists Cal among the Gate\'s people');
    assert.ok(!run.model.pcs.some((x) => x.note === CAL), 'not in tonight\'s party');
    await withPage({ width: 1449, height: 900 }, async (page) => {
      await open(page, run);
      await select(page, run.gate.key);
      await page.waitFor(`!!document.querySelector('#dIn [data-in=${q(CAL)}]')`);
      assert.strictEqual(await has(page, `[data-showp=${q(CAL)}]`), false, 'no shown/hidden toggle');
      assert.strictEqual(await page.evaluate(`document.querySelector('#dIn [data-in=${q(CAL)}] .cr').tagName`), 'SPAN');
      assert.match(await text(page, `#dIn [data-in=${q(CAL)}] .cr small`), /^PC, not tonight$/);
      assert.strictEqual(await has(page, `#dCrew [data-crew=${q(CAL)}]`), false, 'not in the PCs row');
    });
  });
});
