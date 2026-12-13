'use strict';
// The party's companions on the run sheet and the players' screen (#982), in a real browser against the real server, on a
// copy of the players' fixture (Lucan Grey is the party's companion). Every press is real input through the run sheet's
// own controls (one run sheet, Task 4: the Stage's crew row, once the old page's Here strip): a mouse click on a crew
// chip, or Enter on the focused one. Skipped without Chrome, except on CI. RS_SHOTS=<dir> keeps screenshots.
const { describe, it, after } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createTableServer, listenLocal } = require('../lib/run-sheet/server');
const { listSessions, pickSession } = require('../lib/run-sheet/sessions');
const { browserSkip } = require('./helpers/browser');
const { withPage } = require('./helpers/cdp');
const { openRunSheet, selectScene, tap, until } = require('./helpers/stage-page');

const FIXTURE = path.join(__dirname, 'fixtures', 'run-sheet-players');
const SESSION = 'Session 03 - Next';
const ADA = 'Characters/PCs/Ada Moss.md';
const BEN = 'Characters/PCs/Ben Hart.md';
const LUCAN = 'Characters/NPCs/Lucan Grey.md';
const PROBE = 'JSON.parse(document.body.dataset.probe || "null")';
const SHOTS = process.env.RS_SHOTS || '';

const made = [];
const servers = [];
after(async () => {
  for (const s of servers) { try { await s.close(); } catch { /* closed already */ } }
  for (const d of made) fs.rmSync(d, { recursive: true, force: true });
});

async function start(edit, session = SESSION) {
  const vault = fs.mkdtempSync(path.join(os.tmpdir(), 'rs-comp-page-'));
  made.push(vault);
  fs.cpSync(FIXTURE, vault, { recursive: true });
  if (edit) edit(vault);
  const picked = pickSession(listSessions(vault), session, vault);
  assert.ok(picked.session, picked.error);
  const t = createTableServer({ vaultPath: vault, session: picked.session, party: [ADA, BEN], deps: { delayMs: 20, log: () => {} } });
  const port = await listenLocal(t.server, 0);
  servers.push(t);
  const base = `http://127.0.0.1:${port}`;
  const model = (await (await fetch(`${base}/api/model`)).json()).model;
  return { ...t, vault, base, model };
}
const getState = async (run) => (await (await fetch(`${run.base}/api/state`)).json()).state;
const settled = (page) => until(page, 'p.saved === "Saved" && p.pending === 0');
const q = (s) => JSON.stringify(s);
async function shot(page, name) {
  if (SHOTS) { fs.mkdirSync(SHOTS, { recursive: true }); await page.screenshot(path.join(SHOTS, `${name}.png`)); }
}

const chip = (note) => `#dCrew [data-crew=${q(note)}]`;
const pressed = (page, note) => page.evaluate(`document.querySelector(${q(chip(note))}).getAttribute('aria-pressed')`);
const tilesOf = (players) => players.evaluate('(() => ({ pcs: [...document.querySelectorAll(".tile.pc .nm")].map((e) => e.textContent), party: [...document.querySelectorAll(".tile.comp .nm")].map((e) => e.textContent), pics: document.querySelectorAll(".tile.comp img").length, text: document.body.innerText }))()');

describe('the party\'s companions in a browser', { skip: browserSkip() }, () => {
  it('a companion is placed from the crew row, set apart as a companion, up on the players\' screen unnamed, and taken off', async () => {
    const run = await start();
    const beat = run.model.beats.find((b) => b.title === 'Ashfall Reckoning');
    await withPage({ width: 1449, height: 900 }, async (page) => {
      await openRunSheet(page, run);
      await selectScene(page, beat.key);
      // the companion's chip is in the crew row, after the PCs, set apart as a companion
      const crew = await page.evaluate('Array.from(document.querySelectorAll("#dCrew [data-crew]"), (b) => b.dataset.crew + "|" + b.textContent)');
      assert.strictEqual(crew.at(-1).split('|')[0], LUCAN, q(crew));
      assert.match(crew.at(-1), /Lucan.*\(companion\)/);
      assert.strictEqual(await pressed(page, LUCAN), 'false');
      // the scene up, then Ada, then Lucan, by mouse
      await tap(page, '#dUp');
      await page.waitFor('!!document.querySelector("#dDown")');
      await tap(page, chip(ADA));
      await settled(page);
      await tap(page, chip(LUCAN));
      await page.waitFor(`document.querySelector(${q(chip(LUCAN))}).getAttribute('aria-pressed') === 'true'`);
      await settled(page);
      let s = await getState(run);
      assert.deepStrictEqual(s.positions[LUCAN], { beat: beat.key, spot: null, companion: true });
      await shot(page, 'gm-1449');

      // the players' screen: Ada and, unseen, the person word for Lucan, with no picture
      const players = await page.newTab(`${run.base}/players?probe=1`);
      await players.waitFor('Boolean(document.querySelector(".tile.comp"))');
      const seen = await tilesOf(players);
      assert.deepStrictEqual(seen.pcs, ['Ada']);
      assert.deepStrictEqual(seen.party, [run.model.withheldWords.person]);
      assert.strictEqual(seen.pics, 0);
      assert.ok(!seen.text.includes('Lucan') && !seen.text.includes('Pale Courier'), seen.text);
      await shot(players, 'players-1449');

      // a click on the pressed chip takes him off the scene: not placed, and off the players' screen (the keyboard's way is
      // the next test's)
      await tap(page, chip(LUCAN));
      await page.waitFor(`document.querySelector(${q(chip(LUCAN))}).getAttribute('aria-pressed') === 'false'`);
      await settled(page);
      s = await getState(run);
      assert.ok(!(LUCAN in s.positions) || s.positions[LUCAN].off, `not placed: ${q(s.positions[LUCAN])}`);
      await players.waitFor('!document.querySelector(".tile.comp") && document.querySelectorAll(".tile.pc").length === 1');
      assert.deepStrictEqual((await page.evaluate(PROBE)).errors, []);
    });
  });

  // Group 1 #12 / A 3.15: the old page's "Show who" for a companion is dropped if Find → Show on one reveals it (marks it
  // seen, names it on the players' screen); Task 11 proves or fixes that path
  it('Find → Show on a placed companion reveals him: his name goes up with the party, once, never the gm alias', async () => {
    // Show over everything puts up a picture: Lucan gets a face in this copy (the fixture's has none)
    const run = await start((vault) => {
      const f = path.join(vault, LUCAN);
      fs.writeFileSync(f, fs.readFileSync(f, 'utf8').replace('type: npc\n', 'type: npc\nportrait: ada.png\n'));
    });
    const beat = run.model.beats.find((b) => b.title === 'Ashfall Reckoning');
    await withPage({ width: 1449, height: 900 }, async (page) => {
      await openRunSheet(page, run);
      await selectScene(page, beat.key);
      await tap(page, '#dUp');
      await page.waitFor('!!document.querySelector("#dDown")');
      for (const n of [ADA, LUCAN]) { await tap(page, chip(n)); await settled(page); }
      const players = await page.newTab(`${run.base}/players?probe=1`);
      await players.waitFor('Boolean(document.querySelector(".tile.comp"))');
      await tap(page, '#findIn');
      await page.type('Lucan');
      // Find's Show is on the note it opens (#nvShow, his picture over everything), not on the hit's chip
      await page.waitFor(`!!document.querySelector(${q(`#find [data-hit="${LUCAN}"] [data-open]`)})`);
      await tap(page, `#find [data-hit=${q(LUCAN)}] [data-open]`);
      await page.waitFor('(() => { const b = document.getElementById("nvShow"); return !!b && !b.disabled && b.textContent === "⤢ Show to table"; })()');
      await tap(page, '#nvShow');
      await players.waitFor('[...document.querySelectorAll(".tile.comp .nm")].some((e) => e.textContent === "Lucan Grey")');
      await settled(page);
      const seen = await tilesOf(players);
      assert.deepStrictEqual(seen.party, ['Lucan Grey']);
      assert.ok(!seen.text.includes('Pale Courier'), 'never the gm alias');
      assert.strictEqual(await players.evaluate('[...document.querySelectorAll(".nm")].filter((e) => e.textContent === "Lucan Grey").length'), 1, 'once, with the party');
      assert.ok((await getState(run)).shownEver[LUCAN], 'seen');
    });
  });

  // #990: Fight here takes the companions standing with the party as ally rows, ticked in; the players see him once
  it('Fight here brings the companion standing with the party in as a ticked ally row, once on the players\' screen', async () => {
    const run = await start();
    const beat = run.model.beats.find((b) => b.title === 'Ashfall Reckoning');
    await withPage({ width: 1449, height: 900 }, async (page) => {
      await openRunSheet(page, run);
      await selectScene(page, beat.key);
      await tap(page, '#dUp');
      await page.waitFor('!!document.querySelector("#dDown")');
      for (const n of [ADA, LUCAN]) { await tap(page, chip(n)); await settled(page); }
      const players = await page.newTab(`${run.base}/players?probe=1`);
      await players.waitFor('Boolean(document.querySelector(".tile.comp"))');
      await tap(page, '#dFight');
      const p = await until(page, 'p.fight && p.stageFight && p.stageFight.fighting && p.fight.rows.length > 0 && p.saved === "Saved" && p.pending === 0');
      const lucan = p.fight.rows.filter((r) => r.name === 'Lucan Grey');
      assert.strictEqual(lucan.length, 1, q(p.fight.rows.map((r) => r.name)));
      assert.strictEqual(lucan[0].kind, 'ally');
      assert.strictEqual(lucan[0].in, true);
      assert.strictEqual(lucan[0].seen, true);
      assert.ok(p.fight.rows.some((r) => r.name === 'Ada Moss' && r.in), 'the PC is ticked as before');
      // the players' screen: he is the party row or an order row, never a tile as well
      await settled(page);
      await players.waitFor('document.body.innerText.includes("Lucan Grey")');
      const seen = await tilesOf(players);
      assert.strictEqual(seen.party.length, 1, 'one party tile, still unnamed');
      assert.strictEqual(seen.text.split('\n').filter((l) => l === 'Lucan Grey').length, 1, 'named once: the order row, never a tile as well');
    });
  });

  // #990 review: with the PCs switch off the party is benched whole; the scene's own people never bring the companion back
  it('Fight here with the PCs switch off benches the companion once, though the scene lists him among its people', async () => {
    const run = await start(null, 'Session 02 - The Test');
    const beat = run.model.beats.find((b) => /Lamplit Vigil/.test(b.title));
    await withPage({ width: 1449, height: 900 }, async (page) => {
      await openRunSheet(page, run);
      await selectScene(page, beat.key);
      await tap(page, '#dUp');
      await page.waitFor('!!document.querySelector("#dDown")');
      for (const n of [ADA, LUCAN]) { await tap(page, chip(n)); await settled(page); }
      await page.evaluate(`window.StagePage.dispatch(${q({ type: 'panelPart', group: beat.key, part: 'pcs', on: false })})`);
      await settled(page);
      await tap(page, '#dFight');
      const p = await until(page, 'p.fight && p.stageFight && p.stageFight.fighting && p.fight.rows.length > 0 && p.saved === "Saved" && p.pending === 0');
      const lucan = p.fight.rows.filter((r) => r.name.startsWith('Lucan Grey'));
      assert.strictEqual(lucan.length, 1, q(p.fight.rows.map((r) => [r.name, r.in])));
      assert.strictEqual(lucan[0].in, false, 'benched with the PCs');
    });
  });

  it('Fight here with the PCs switch on counts the companion in the notice, once', async () => {
    const run = await start(null, 'Session 02 - The Test');
    const beat = run.model.beats.find((b) => /Lamplit Vigil/.test(b.title));
    await withPage({ width: 1449, height: 900 }, async (page) => {
      await openRunSheet(page, run);
      await selectScene(page, beat.key);
      await tap(page, '#dUp');
      await page.waitFor('!!document.querySelector("#dDown")');
      for (const n of [ADA, LUCAN]) { await tap(page, chip(n)); await settled(page); }
      await tap(page, '#dFight');
      const p = await until(page, 'p.fight && p.stageFight && p.stageFight.fighting && p.fight.rows.length > 0 && p.saved === "Saved" && p.pending === 0');
      assert.strictEqual(p.fight.rows.filter((r) => r.name.startsWith('Lucan Grey')).length, 1);
      const text = await page.evaluate('document.body.innerText');
      const line = text.split('\n').find((l) => l.startsWith('Fight at ')) || '';
      assert.match(line, /Lucan Grey/, line);
      assert.doesNotMatch(line, /left out: [^.]*Lucan/, line);
    });
  });

  // #990 review: planned for a scene not yet up, both are placed by the start itself
  it('Fight here on a scene not up takes the companion planned there with the PC', async () => {
    const run = await start(null, 'Session 02 - The Test');
    const beat = run.model.beats.find((b) => /Midnight Peal/.test(b.title));
    await withPage({ width: 1449, height: 900 }, async (page) => {
      await openRunSheet(page, run);
      await selectScene(page, beat.key);
      for (const n of [ADA, LUCAN]) { await tap(page, chip(n)); await settled(page); }
      await tap(page, '#dFight');
      const p = await until(page, 'p.fight && p.stageFight && p.stageFight.fighting && p.fight.rows.length > 0 && p.saved === "Saved" && p.pending === 0');
      const ada = p.fight.rows.filter((r) => r.name === 'Ada Moss');
      const lucan = p.fight.rows.filter((r) => r.name === 'Lucan Grey');
      assert.ok(ada.length === 1 && ada[0].in, 'the PC');
      assert.strictEqual(lucan.length, 1, q(p.fight.rows.map((r) => [r.name, r.in])));
      assert.strictEqual(lucan[0].in, true);
    });
  });

  // #990 review: a panel already open means the start spends no plan, so a planned companion is not put in the fight
  it('Fight here on a scene whose panel is open but not spent leaves the planned companion out of the fight', async () => {
    const run = await start(null, 'Session 02 - The Test');
    const beat = run.model.beats.find((b) => /Midnight Peal/.test(b.title));
    await withPage({ width: 1449, height: 900 }, async (page) => {
      await openRunSheet(page, run);
      await selectScene(page, beat.key);
      for (const n of [ADA, LUCAN]) { await tap(page, chip(n)); await settled(page); }
      // the panel comes up on its own (a backdrop shown, as the GM did) without the plan being spent: set up as the repo's
      // other stage tests set a panel switch
      await page.evaluate(`window.StagePage.dispatch(${q({ type: 'openPanel', group: beat.key, place: null })})`);
      await settled(page);
      await tap(page, '#dFight');
      const p = await until(page, 'p.fight && p.stageFight && p.stageFight.fighting && p.fight.rows.length > 0 && p.saved === "Saved" && p.pending === 0');
      const s = await getState(run);
      assert.ok(!s.positions[LUCAN] || s.positions[LUCAN].beat !== beat.key, 'the plan was not spent: he stands nowhere here');
      assert.strictEqual(p.fight.rows.filter((r) => r.name === 'Lucan Grey' && r.in).length, 0, q(p.fight.rows.map((r) => [r.name, r.in])));
    });
  });

  // The old page's Here strip kept focus on a chip through the redraw its Enter caused (#982); the Stage's crew row does
  // too, so a keyboard user places one after another (a bug found porting this test).
  it('the keyboard places companions from the crew row with focus kept; All here takes every companion along', async () => {
    const run = await start((vault) => {
      fs.writeFileSync(path.join(vault, 'Characters', 'NPCs', 'Tamsin Reed.md'), '---\nname: Tamsin Reed\ntype: npc\ncompanion: true\n---\n\nA guide.\n');
      fs.mkdirSync(path.join(vault, 'Creatures'), { recursive: true });
      fs.writeFileSync(path.join(vault, 'Creatures', 'Bramble.md'), '---\nname: Bramble the Mule\ntype: creature\ncompanion: true\n---\n\nA mule.\n');
    });
    assert.deepStrictEqual(run.model.companions.map((c) => c.name), ['Bramble the Mule', 'Lucan Grey', 'Tamsin Reed']);
    const beat = run.model.beats.find((b) => b.title === 'Ashfall Reckoning');
    const BRAMBLE = 'Creatures/Bramble.md';
    const TAMSIN = 'Characters/NPCs/Tamsin Reed.md';
    await withPage({ width: 1449, height: 900 }, async (page) => {
      await openRunSheet(page, run);
      await selectScene(page, beat.key);
      await tap(page, '#dUp');
      await page.waitFor('!!document.querySelector("#dDown")');
      // a click on Ben's chip places him; Tab goes on to the companions in order, Enter places Bramble, focus kept through
      // the redraw; Tab, Enter places Lucan
      await tap(page, chip(BEN));
      await settled(page);
      await page.key('Tab');
      assert.strictEqual(await page.evaluate('document.activeElement && document.activeElement.dataset.crew'), BRAMBLE);
      await page.key('Enter');
      await page.waitFor(`document.querySelector(${q(chip(BRAMBLE))}).getAttribute('aria-pressed') === 'true'`);
      await settled(page);
      assert.strictEqual(await page.evaluate('document.activeElement && document.activeElement.dataset.crew'), BRAMBLE, 'focus kept on her chip');
      await page.key('Tab');
      assert.strictEqual(await page.evaluate('document.activeElement && document.activeElement.dataset.crew'), LUCAN);
      await page.key('Enter');
      await page.waitFor(`document.querySelector(${q(chip(LUCAN))}).getAttribute('aria-pressed') === 'true'`);
      await settled(page);
      let s = await getState(run);
      assert.deepStrictEqual([s.positions[BRAMBLE], s.positions[LUCAN]].map((x) => x && x.beat), [beat.key, beat.key]);
      assert.ok(s.positions[BRAMBLE].companion && s.positions[LUCAN].companion);
      assert.ok(!(TAMSIN in s.positions));
      assert.strictEqual(await page.evaluate('document.documentElement.scrollWidth <= innerWidth'), true, 'nothing sideways');
      // All here: every PC and every companion
      await tap(page, '#dAll');
      await until(page, 'p.details.crew.every((c) => c.here)');
      await settled(page);
      s = await getState(run);
      for (const n of [ADA, BEN, BRAMBLE, LUCAN, TAMSIN]) assert.strictEqual(s.positions[n].beat, beat.key, n);
      assert.strictEqual(s.positions[TAMSIN].companion, true);
      await shot(page, 'gm-three-companions');
    });
  });

  it('no Plan: a scene made with +, the crew row places a companion and takes him off', async () => {
    const { copyRecordFixture } = require('./helpers/record-fixture');
    const { removeFixture } = require('./helpers/systems-fixture');
    const { stateFileFor } = require('../lib/run-sheet/sessions');
    const vault = copyRecordFixture();
    after(() => removeFixture(vault));
    fs.writeFileSync(path.join(vault, 'Characters', 'NPCs', 'Wren Hollis.md'), '---\nname: Wren Hollis\ntype: npc\ncompanion: true\n---\n\nA deckhand.\n');
    const WREN = 'Characters/NPCs/Wren Hollis.md';
    const session = pickSession(listSessions(vault), null, vault).session;
    const { file, stateId } = stateFileFor(vault, session);
    const t = createTableServer({ vaultPath: vault, session, stateFile: file, stateId, deps: { delayMs: 20, log: () => {} } });
    const port = await listenLocal(t.server, 0);
    servers.push(t);
    const run = { base: `http://127.0.0.1:${port}` };
    const model = (await (await fetch(`${run.base}/api/model`)).json()).model;
    await withPage({ width: 1449, height: 900 }, async (page) => {
      await openRunSheet(page, run);
      const place = Object.keys(model.placeKeys)[0];
      // the scene list's box takes a typed place (a box with a list, no longer a select)
      await tap(page, '#sceneNew');
      await page.type(place.split('/').pop().replace(/\.md$/, ''));
      await tap(page, '#sceneNewGo');
      await page.waitFor('!!document.querySelector("#detail .dhead")');
      await tap(page, '#dUp');
      await page.waitFor('!!document.querySelector("#dDown")');
      await tap(page, chip(WREN));
      await page.waitFor(`document.querySelector(${q(chip(WREN))}).getAttribute('aria-pressed') === 'true'`);
      await settled(page);
      let s = await getState(run);
      assert.strictEqual(s.positions[WREN].companion, true);
      await tap(page, chip(WREN));
      await page.waitFor(`document.querySelector(${q(chip(WREN))}).getAttribute('aria-pressed') === 'false'`);
      await settled(page);
      s = await getState(run);
      assert.ok(!(WREN in s.positions) || s.positions[WREN].off, q(s.positions[WREN]));
      assert.deepStrictEqual((await page.evaluate(PROBE)).errors, []);
    });
  });
});
