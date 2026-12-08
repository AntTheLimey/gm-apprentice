'use strict';
// The cold drive's small defects (2026-12-05, D3 and D5 to D9), in a real browser against the real server, by real input
// only (helpers/cdp.js clicks and keys, never dispatchEvent or .click()), on fixtures with the vault's real shapes:
// - a companion in a scene's people says where it stands, never "shown" it can't be (D5)
// - a creature x3 in a scene joins a Fight here as one log line, and the players see one tile with its count (D6)
// - the fight bar names a place nobody stands at by itself, never "— · The Gate" (D7)
// - a text handout (no picture) in a scene goes up from its chip, as its name (D8)
// - with no scenes, the middle says to type one (D9); Escape closes End of night (D9)
// - "left at" names the most specific place, its button names the one PC it moves, one line at 1280 (D3); the place
//   typed after is the scene they stand in, never a second of the same name
const { describe, it, after } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { createTableServer, listenLocal } = require('../lib/run-sheet/server');
const { listSessions, pickSession, stateFileFor } = require('../lib/run-sheet/sessions');
const { browserSkip } = require('./helpers/browser');
const { withPage } = require('./helpers/cdp');
const { copyFixture, removeFixture } = require('./helpers/systems-fixture');
const { copyRecordFixture } = require('./helpers/record-fixture');
const SP = require('./helpers/stage-page');

const { q, tap, until, settled, openRunSheet, selectScene, startFightHere } = SP;
const ADA = 'Characters/PCs/Ada Moss.md';
const BEN = 'Characters/PCs/Ben Hart.md';
const LUCAN = 'Characters/NPCs/Lucan Grey.md';
const NOTE = "Chapters/Chapter 1/Props/Ash's Note.md";
const PELL = 'Characters/PCs/Pell Rowan.md';

const made = [];
const servers = [];
after(async () => {
  for (const t of servers) { try { await t.close(); } catch { /* closed already */ } }
  for (const d of made) removeFixture(d);
});

async function start({ record = false, edit } = {}) {
  const vault = record ? copyRecordFixture() : copyFixture('run-sheet-app');
  made.push(vault);
  if (edit) edit(vault);
  let t;
  if (record) {
    const session = pickSession(listSessions(vault), null, vault).session;
    const { file, stateId } = stateFileFor(vault, session);
    t = createTableServer({ vaultPath: vault, session, stateFile: file, stateId, deps: { delayMs: 20, log: () => {} } });
  } else {
    const picked = pickSession(listSessions(vault), 'Session 02 - The Test', vault);
    t = createTableServer({ vaultPath: vault, session: picked.session, party: [ADA, BEN], deps: { delayMs: 20, log: () => {} } });
  }
  const port = await listenLocal(t.server, 0);
  servers.push(t);
  const base = `http://127.0.0.1:${port}`;
  const model = (await (await fetch(`${base}/api/model`)).json()).model;
  return { ...t, base, model, vault };
}
const getState = async (run) => (await (await fetch(`${run.base}/api/state`)).json()).state;
const playersView = async (run) => (await fetch(`${run.base}/api/players/view`)).json();
const text = (page, sel) => page.evaluate(`(() => { const e = document.querySelector(${q(sel)}); return e ? e.textContent.replace(/\\s+/g, ' ').trim() : null; })()`);

describe('the cold drive\'s small defects on a Plan night (D5, D6, D7, D8)', { skip: browserSkip() }, () => {
  it('a companion says where it stands; three wolves are one line and one tile; nobody there is no dash', async () => {
    const run = await start();
    const gate = run.model.beats[0];
    await withPage({}, async (page) => {
      await openRunSheet(page, run);
      await selectScene(page, gate.key);
      // D5: Lucan, a companion in the Gate's people, is no Show toggle: he goes up with the party, once placed
      const chip = `#dIn [data-in=${q(LUCAN)}]`;
      await page.waitFor(`!!document.querySelector(${q(chip)})`);
      assert.match(await text(page, chip), /^Lucan Grey ?not placed/);
      assert.strictEqual(await page.evaluate(`!!document.querySelector(${q(`${chip} [data-showp]`)})`), false, 'no shown/hidden toggle');
      // placed in the PCs row, his chip says he is here (and back off)
      await tap(page, `#dCrew [data-crew=${q(LUCAN)}]`);
      await page.waitFor(`/here, with the party/.test((document.querySelector(${q(chip)}) || {}).textContent || '')`);
      await tap(page, `#dCrew [data-crew=${q(LUCAN)}]`);
      await page.waitFor(`/not placed/.test((document.querySelector(${q(chip)}) || {}).textContent || '')`);
      await settled(page);
      await tap(page, '#dUp');
      await settled(page);
      assert.match(await text(page, chip), /not placed/, 'up, still not on the players\' screen, and it says so');
      assert.ok(!JSON.stringify(await playersView(run)).includes('Lucan'));
      // before the fight, the wolves the GM's chip shows at x3 are one tile with its number on the players' screen too
      assert.deepStrictEqual((await playersView(run)).panels.flatMap((p) => p.people.map((x) => x.name)).filter((x) => /Frost Wolf/.test(x)), ['Frost Wolf ×3']);
      // D7: Fight here with nobody placed: the bar names the Gate alone
      await startFightHere(page, gate.key, { all: false });
      await page.waitFor('!!document.querySelector(".fin")');
      const bar = await text(page, '.fin');
      assert.ok(!bar.includes('—'), bar);
      assert.match(bar, /^In this fight: The Gate$/);
      // D6: the wolves (x3 in the scene) as one join line, and one tile counting them
      const st = await getState(run);
      const wolfLines = (st.events || []).map((e) => e.text).filter((t) => /Frost Wolf/.test(t) && /join/.test(t));
      assert.deepStrictEqual(wolfLines, ['Frost Wolf ×3 join the fight.'], JSON.stringify(wolfLines));
      assert.strictEqual(st.fight.rows.filter((r) => r.note === 'Creatures/Frost Wolf.md').length, 3);
      const tiles = (await playersView(run)).panels.flatMap((p) => p.people.map((x) => x.name)).filter((x) => /Frost Wolf/.test(x));
      assert.deepStrictEqual(tiles, ['Frost Wolf ×3']);
      assert.deepStrictEqual((await page.evaluate(SP.PROBE)).errors, []);
    });
  });

  it('a text handout goes up from its chip as its name', async () => {
    // the fixture's prop, given its own heading as Canticle's papers have one (no `name:`)
    const run = await start({ edit: (v) => {
      const f = path.join(v, NOTE);
      fs.writeFileSync(f, fs.readFileSync(f, 'utf8').replace('## The Text', "# Ash's Note\n\n## The Text"));
    } });
    const gate = run.model.beats[0];
    await withPage({}, async (page) => {
      await openRunSheet(page, run);
      await selectScene(page, gate.key);
      await tap(page, '#dUp');
      await settled(page);
      const show = `#dIn [data-in=${q(NOTE)}] [data-back]`;
      await page.waitFor(`!!document.querySelector(${q(show)})`, 10000);
      assert.match(await text(page, `#dIn [data-in=${q(NOTE)}]`), /Ash's Note/);
      assert.strictEqual(await text(page, show), 'Show');
      await tap(page, show);
      await settled(page);
      await page.waitFor(`(document.querySelector(${q(show)}) || {}).textContent === 'Up'`);
      const v = await playersView(run);
      assert.deepStrictEqual(v.panels.map((p) => p.caption), ["Ash's Note"]);
      // and back off
      await tap(page, show);
      await settled(page);
      assert.deepStrictEqual((await playersView(run)).panels.map((p) => p.caption), ['The Gate']);
      assert.deepStrictEqual((await page.evaluate(SP.PROBE)).errors, []);
    });
  });
});

describe('the cold drive\'s small defects on a night from the record (D3, D9)', { skip: browserSkip() }, () => {
  it('no scenes: the middle says to type one; Escape closes End of night; left at the most specific place, one PC named', async () => {
    const run = await start({ record: true, edit: (v) => {
      // Dead End's shape: the widest place first, then the city, the inn and its street, and where they lodge
      const f = path.join(v, PELL);
      const t = fs.readFileSync(f, 'utf8');
      assert.ok(t.includes('**Location:** [[The Salt Inn]]'));
      fs.writeFileSync(f, t.replace('**Location:** [[The Salt Inn]]', '**Location:** in [[Harbour District]], at [[The Salt Inn]] in [[Dock Row]] with [[Joss Harker]], as guests for the evening. Lodging at the [[Marrow Market]].'));
    } });
    await withPage({ width: 1280, height: 800 }, async (page) => {
      await openRunSheet(page, run);
      assert.match(await text(page, '#detail'), /^No scenes yet\. Type a place or a new scene's name in the box under Scenes on the left, then \+\.$/);
      // D3: the most specific place, and the button names the one PC it moves
      const row = `#crew [data-crewpc=${q(PELL)}]`;
      await page.waitFor(`!!document.querySelector(${q(`${row} [data-crewback]`)})`);
      assert.match(await text(page, `${row} .cbback small`), /^left at The Salt Inn$/);
      assert.strictEqual(await text(page, `${row} [data-crewback]`), 'Put Pell back there');
      // one line at 1280, never a sliver: a wider font (Linux, Windows) puts the button under it, never the place on two lines
      const [h, lh] = await page.evaluate(`(() => { const e = document.querySelector(${q(`${row} .cbback small`)}); return [e.getBoundingClientRect().height, parseFloat(getComputedStyle(e).lineHeight)]; })()`);
      assert.ok(lh > 0 && h < lh * 1.5, `"left at" is one line: ${h}px at a ${lh}px line`);
      // D9: Escape closes End of night, the button keeps the focus
      await tap(page, '#endBtn');
      await page.waitFor('!document.getElementById("endPanel").hidden');
      await page.key('Escape');
      await page.waitFor('document.getElementById("endPanel").hidden');
      assert.strictEqual(await page.evaluate('document.activeElement && document.activeElement.id'), 'endBtn');
      // Put back, then the place typed in the box: the scene Pell stands in, never a second one of the same name
      await tap(page, `${row} [data-crewback]`);
      await settled(page);
      const there = await page.evaluate(`window.StageCrew.standsAt(${q(PELL)})`);
      assert.ok(there, 'Pell stands in a scene');
      await SP.fill(page, '#sceneNew', 'The Salt Inn', { enter: true });
      await settled(page);
      assert.strictEqual(await page.evaluate('window.StageScenes.selected()'), there);
      assert.deepStrictEqual((await playersView(run)).panels.map((p) => p.caption), ['The Salt Inn']);
      assert.deepStrictEqual((await page.evaluate(SP.PROBE)).errors, []);
    });
  });
});

// Find's "Tonight's people" with nothing typed: the people tonight is about, never the vault A to Z (the cold drive's Dead
// End listed "Aco Brownlow, Adelina Feliciano, Aequorea victoria"); a pointer to Find when nobody is tied to tonight.
describe('Tonight\'s people are tonight\'s', { skip: browserSkip() }, () => {
  const tonightNames = (page) => page.evaluate('Array.from(document.querySelectorAll("#findRows .fchip .fn"), (e) => e.firstChild.textContent.trim())');
  it('a Plan night: the Plan\'s scenes\' people, the scene up first, then its cast; never a PC', async () => {
    const run = await start({ edit: (v) => {
      fs.writeFileSync(path.join(v, 'Characters/NPCs/Aaron Aardvark.md'), '---\ntype: npc\nstatus: alive\n---\n\n## Overview\n\nNobody tonight.\n');
    } });
    await withPage({}, async (page) => {
      await openRunSheet(page, run);
      await page.waitFor('!!document.querySelector("#findRows .fchip")');
      assert.match(await text(page, '#findRows .flab'), /^Tonight's people$/);
      assert.deepStrictEqual(await tonightNames(page), ['Brother Ash', 'Frost Wolf', 'Lucan Grey', 'Sister Fen']);
      // the Bell Tower up: its people lead
      const tower = run.model.beats[1];
      await tap(page, `#scenes [data-go=${q(tower.key)}]`);
      await settled(page);
      await page.waitFor(`(() => { const e = document.querySelector("#findRows .fchip .fn"); return !!e && /^Sister Fen/.test(e.textContent); })()`);
      assert.deepStrictEqual(await tonightNames(page), ['Sister Fen', 'Brother Ash', 'Frost Wolf', 'Lucan Grey']);
      assert.deepStrictEqual((await page.evaluate(SP.PROBE)).errors, []);
    });
  });

  // Final review (Minor 2): a vault NPC added in play to a scene made at the table, and shown, is tonight's: it leads the
  // list, though neither the Plan nor the record names it
  it('a vault NPC on a scene made at the table, up and shown, leads Tonight\'s people', async () => {
    const AARON = 'Characters/NPCs/Aaron Aardvark.md';
    const run = await start({ edit: (v) => {
      fs.writeFileSync(path.join(v, AARON), '---\ntype: npc\nname: Aaron Aardvark\nstatus: alive\n---\n\n## Overview\n\nNobody tonight.\n');
    } });
    const r = await fetch(`${run.base}/api/actions`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: run.base },
      body: JSON.stringify({ stateId: run.stateId, base: 0, clientId: 'm2', actions: [
        { type: 'sceneNew', id: 'gal', name: 'Untouched Gallery' },
        { type: 'sceneAdd', id: 'gal-2', key: 'pn-gal', note: AARON, kind: 'person' },
        { type: 'openPanel', id: 'gal-3', group: 'pn-gal' },
        { type: 'show', id: 'gal-4', group: 'pn-gal', note: AARON, on: true },
      ] }) });
    assert.strictEqual(r.status, 200, await r.text());
    assert.ok((await playersView(run)).panels.some((p) => p.people.some((x) => x.name === 'Aaron Aardvark')), 'on the players\' screen');
    await withPage({}, async (page) => {
      await openRunSheet(page, run);
      await page.waitFor('!!document.querySelector("#findRows .fchip")');
      const names = await tonightNames(page);
      assert.strictEqual(names[0], 'Aaron Aardvark', JSON.stringify(names));
      assert.deepStrictEqual((await page.evaluate(SP.PROBE)).errors, []);
    });
  });

  it('a night from the record (Dead End\'s shapes): the Handoff\'s, cards\' and Last time\'s people; nobody tied: a pointer', async () => {
    const W14 = 'Chapters/Chapter 3/Sessions/Session 14/Session 14 - Ledger - Wrap-Up.md';
    const run = await start({ record: true, edit: (v) => {
      for (const n of ['Aco Brownlow', 'Adelina Feliciano']) fs.writeFileSync(path.join(v, `Characters/NPCs/${n}.md`), '---\ntype: npc\nstatus: alive\n---\n\n## Overview\n\nNobody tonight.\n');
      const f = path.join(v, W14);
      const t = fs.readFileSync(f, 'utf8');
      const from = 'The crew sits in [[The Salt Inn]] after dark, arguing over [[Harl Brannock]] taking the page. [[Odalys Venn]] is upstairs and has heard all of it.';
      assert.ok(t.includes(from));
      fs.writeFileSync(f, t.replace(from, 'Session 15 opens after dark at [[The Salt Inn]], with [[Pell Rowan]] and Joss arguing over [[Harl Brannock]]\'s offer of work, and [[Odalys Venn]] upstairs.'));
    } });
    await withPage({}, async (page) => {
      await openRunSheet(page, run);
      await page.waitFor('!!document.querySelector("#findRows .fchip")');
      assert.deepStrictEqual(await tonightNames(page), ['Harl Brannock', 'Odalys Venn', 'Corvin Tash']);
      assert.deepStrictEqual((await page.evaluate(SP.PROBE)).errors, []);
    });
    // a record that ties nobody to tonight (its people are not people: Special Forces' shape, a party alone)
    const bare = await start({ record: true, edit: (v) => {
      for (const n of ['Corvin Tash', 'Harl Brannock', 'Odalys Venn', 'Sister Imry']) {
        const f = path.join(v, `Characters/NPCs/${n}.md`);
        fs.writeFileSync(f, fs.readFileSync(f, 'utf8').replace(/^type: npc$/m, 'type: faction'));
      }
    } });
    await withPage({}, async (page) => {
      await openRunSheet(page, bare);
      await page.waitFor('!!document.getElementById("findNone")');
      assert.strictEqual(await page.evaluate('document.querySelectorAll("#findRows .fchip").length'), 0);
      assert.strictEqual(await text(page, '#findNone'), 'Nobody is tied to tonight yet: type a name above to find anyone.');
      assert.deepStrictEqual((await page.evaluate(SP.PROBE)).errors, []);
    });
  });
});
