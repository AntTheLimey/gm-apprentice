'use strict';
// Points to land in the Stage (decisions 3, 4 and 8), in a real browser against the real server, by real input only
// (helpers/cdp.js held clicks), never dispatchEvent or .click():
// - decision 3: the details panel's Points to land sit right below the controls that build the scene and above every
//   other content; the box, the words and the two small buttons mark them (landed / tried / overtaken) with the same
//   `mark` as /, the Table Log says so; each placed PC's Touchpoint sits under them; a scene row and a panel chip count
//   the points still open (none at 0).
// - decision 4: a hub place shows its own points first, then the beat's as "Anywhere here".
// - decision 8: Tonight is each beat's open points; a tick drops the point off the card; tried stays; the header says
//   "N open · M done", "all landed" or "no points"; a beat with none open folds to one line; the header and a place's name
//   open that scene on the left.
// - no raw note stem (`Charles_Ashworth`) on any Stage page.
// The vault is the players fixture, Session 02, with its Plan swapped for one with a hub (two of its places with points of
// their own), a one-place beat with two points, a beat with none, and a Touchpoint Plan. Its Table Log is written by the server.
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
// a click on a PC in the crew row: the details redraw as a scene is chosen, so the first try may land on a button still moving
async function tapCrew(page, note) {
  const sel = `#dCrew [data-crew=${q(note)}]`;
  // wait until the button is under its own centre and has stopped moving, then a real click
  await page.waitFor(`(() => { const e = document.querySelector(${q(sel)}); if (!e) return false; e.scrollIntoView({ block: 'nearest' });
    const r = e.getBoundingClientRect(); const k = Math.round(r.x) + ',' + Math.round(r.y); const same = window.__crewAt === k; window.__crewAt = k;
    const t = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2); return same && !!t && (t === e || e.contains(t)); })()`);
  await tap(page, sel);
}
async function open(page, run) {
  await page.goto(`${run.base}/stage?probe=1`);
  return ready(page);
}
const serverState = async (run) => (await (await fetch(`${run.base}/api/state`)).json()).state;
const text = (page, sel) => page.evaluate(`(() => { const e = document.querySelector(${q(sel)}); return e ? e.textContent.replace(/\\s+/g, ' ').trim() : null; })()`);
// a scene's row in the Scenes list and its details, opened by the page's own selection (the click on a row is tested elsewhere)
async function select(page, key) {
  await page.evaluate(`window.StageScenes.select(${q(key)})`);
  await page.waitFor(`!!document.querySelector("#detail .dhead") && window.StageScenes.selected() === ${q(key)}`);
}
const rowOf = (key) => `#scenes [data-row=${q(key)}]`;
const chip = (page, key) => text(page, `${rowOf(key)} .ptn`);
const detailPts = (page) => page.evaluate('Array.from(document.querySelectorAll("#dPoints li"), (li) => li.querySelector(".pt-t").textContent.trim() + "|" + li.className)');
const tonightCard = (key) => `#cards .tbeat[data-beat=${q(key)}]`;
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

describe('Points to land on the details panel (decision 3)', { skip: browserSkip() }, () => {
  it('sit right below the controls that build the scene and above every other content; a click marks them as /', async () => {
    const run = await start();
    await withPage({}, async (page) => {
      await open(page, run);
      const key = run.road.key;
      await select(page, key);
      // order in the panel: header, picture behind, Who's here (the crew and the people), THEN the points, then the prep text
      const order = await page.evaluate(`Array.from(document.querySelector('#detail').children, (c) => c.id || c.className)`);
      const at = (id) => order.findIndex((x) => x === id || String(x).split(' ').includes(id));
      assert.ok(at('dWho') >= 0 && at('dPoints') === at('dWho') + 1, `the points follow Who's here: ${order}`);
      assert.ok(at('dPrep') > at('dPoints'), `and sit above the prep text: ${order}`);
      assert.deepStrictEqual(await detailPts(page), ['Ada spots the tracks at the gate.|', 'A rider is seen on the ridge.|']);
      assert.strictEqual(await chip(page, key), '2 points');

      // the box lands it: the same mark as /, the Table Log says so, the row's count drops
      const p1 = run.road.points[0];
      await tap(page, `#dPoints [data-pt=${q(p1.key)}]`);
      await settled(page);
      const st = await serverState(run);
      assert.strictEqual(st.points[p1.key].mark, 'landed');
      assert.deepStrictEqual([st.points[p1.key].beat, st.points[p1.key].beatTitle, st.points[p1.key].text], [run.road.key, 'The Road', p1.text]);
      await waitFile(path.join(run.vault, LOG), /## Points landed\n\n- The Road: Ada spots the tracks at the gate\./);
      assert.strictEqual(await chip(page, key), '1 point');
      assert.deepStrictEqual(await detailPts(page), ['Ada spots the tracks at the gate.|landed', 'A rider is seen on the ridge.|']);
      // clicking the words takes the box again, and a second click clears it
      await tap(page, '#dPoints li.landed .pt-t');
      await settled(page);
      assert.strictEqual((await serverState(run)).points[p1.key], undefined);
      assert.strictEqual(await chip(page, key), '2 points');

      // tried and overtaken, by their small buttons; a second click on the same one clears it
      const p2 = run.road.points[1];
      await tap(page, `#dPoints [data-ptalt="missed"][data-ptkey=${q(p2.key)}]`);
      await settled(page);
      assert.strictEqual((await serverState(run)).points[p2.key].mark, 'missed');
      assert.strictEqual(await chip(page, key), '2 points', 'tried and missed is still out there: still open');
      await tap(page, `#dPoints [data-ptalt="overtaken"][data-ptkey=${q(p2.key)}]`);
      await settled(page);
      assert.strictEqual((await serverState(run)).points[p2.key].mark, 'overtaken');
      assert.strictEqual(await chip(page, key), '1 point');
      await tap(page, `#dPoints [data-ptalt="overtaken"][data-ptkey=${q(p2.key)}]`);
      await settled(page);
      assert.strictEqual((await serverState(run)).points[p2.key], undefined);
      assert.deepStrictEqual((await page.evaluate(PROBE)).errors, []);
    });
  });

  it('a scene with every point landed shows no count, a scene with no points none; the panel chip counts too', async () => {
    const run = await start();
    await withPage({}, async (page) => {
      await open(page, run);
      await select(page, run.quiet.key);
      assert.strictEqual(await page.evaluate('!!document.querySelector("#dPoints")'), false, 'no points, no block');
      assert.strictEqual(await chip(page, run.quiet.key), null);
      await select(page, run.road.key);
      await tap(page, '#dUp');
      await page.waitFor(`!!document.querySelector('#panels [data-panel=${q(run.road.key)}] .ptn')`);
      assert.strictEqual(await text(page, `#panels [data-panel=${q(run.road.key)}] .ptn`), '2 points', 'the panel chip counts');
      for (const p of run.road.points) await tap(page, `#dPoints [data-pt=${q(p.key)}]`);
      await settled(page);
      assert.strictEqual(await chip(page, run.road.key), null, 'none at 0');
      assert.strictEqual(await page.evaluate(`!!document.querySelector('#panels [data-panel=${q(run.road.key)}] .ptn')`), false);
    });
  });

  it('a placed PC\'s touchpoint is a row in Points to land, named', async () => {
    const run = await start();
    await withPage({}, async (page) => {
      await open(page, run);
      await select(page, run.road.key);
      assert.strictEqual(await page.evaluate('!!document.querySelector("#dTouch") || !!document.querySelector("#dPoints [data-tp]")'), false, 'nobody here yet');
      await tapCrew(page, ADA);
      await tapCrew(page, BEN);
      await page.waitFor('!!document.querySelector("#dPoints li[data-tp]")');
      assert.deepStrictEqual(await page.evaluate('Array.from(document.querySelectorAll("#dPoints li[data-tp]"), (li) => li.dataset.tp + "|" + li.querySelector(".pt-t").textContent.trim())'),
        [`${ADA}|Ada the rope she cut is still in her pack.`], 'Ben has none');
      // last in the block, after the Plan\'s own points; and no separate Touchpoints block
      assert.deepStrictEqual(await detailPts(page), ['Ada spots the tracks at the gate.|', 'A rider is seen on the ridge.|', 'Ada the rope she cut is still in her pack.|']);
      assert.strictEqual(await page.evaluate('!!document.querySelector("#dTouch")'), false);
      // a click ticks it with the one mark action, the PC and the touch as its words
      await tap(page, `#dPoints [data-pt=${q('tp:' + ADA)}]`);
      await settled(page);
      const m = (await serverState(run)).points[`tp:${ADA}`];
      assert.deepStrictEqual([m.mark, m.beat, m.text], ['landed', run.road.key, 'Ada Moss: the rope she cut is still in her pack.']);
      await waitFile(path.join(run.vault, LOG), /## Points landed\n\n- The Road: Ada Moss: the rope she cut is still in her pack\./);
      // the Plan\'s own points are still counted alone
      assert.strictEqual(await chip(page, run.road.key), '2 points');
      assert.deepStrictEqual((await page.evaluate(PROBE)).errors, []);
    });
  });

  it('ticking it in one scene shows it ticked in another', async () => {
    const run = await start();
    await withPage({}, async (page) => {
      await open(page, run);
      await select(page, run.road.key);
      await tapCrew(page, ADA);
      await page.waitFor('!!document.querySelector("#dPoints li[data-tp]")');
      await tap(page, `#dPoints [data-pt=${q('tp:' + ADA)}]`);
      await settled(page);
      // Ada is planned for one scene at a time: plan her at Quiet Night, where the row shows ticked
      await select(page, run.quiet.key);
      await tapCrew(page, ADA);
      await page.waitFor('!!document.querySelector("#dPoints li[data-tp]")');
      assert.strictEqual(await page.evaluate('document.querySelector("#dPoints li[data-tp]").className'), 'landed');
      assert.strictEqual(await page.evaluate('document.querySelectorAll("#dPoints li[data-tp]").length'), 1);
      // and clearing it there clears it everywhere (one key a night)
      await tap(page, `#dPoints [data-pt=${q('tp:' + ADA)}]`);
      await settled(page);
      assert.strictEqual((await serverState(run)).points[`tp:${ADA}`], undefined);
    });
  });

  it('an unplaced PC\'s touchpoint is not shown', async () => {
    const run = await start();
    await withPage({}, async (page) => {
      await open(page, run);
      await select(page, run.road.key);
      assert.strictEqual(await page.evaluate('!!document.querySelector("#dPoints [data-tp]")'), false);
      await tapCrew(page, ADA);
      await page.waitFor('!!document.querySelector("#dPoints [data-tp]")');
      await tapCrew(page, ADA);
      await page.waitFor('!document.querySelector("#dPoints [data-tp]")');
      // a scene with no points of its own and nobody placed has no block at all
      await select(page, run.quiet.key);
      assert.strictEqual(await page.evaluate('!!document.querySelector("#dPoints")'), false);
    });
  });
});

describe('a hub place shows its own points first (decision 4)', { skip: browserSkip() }, () => {
  it('the place\'s own, then the beat\'s as Anywhere here; a place with none shows the beat\'s alone; the counts say so', async () => {
    const run = await start();
    await withPage({}, async (page) => {
      await open(page, run);
      await select(page, run.wing.key);
      assert.deepStrictEqual(await detailPts(page), [
        'Brother Ash offers to carry a letter to the coast.|', 'The fire is the only warm room in the abbey.|', 'The abbey bell rings once before dawn.|']);
      assert.deepStrictEqual(await page.evaluate('Array.from(document.querySelectorAll("#dPoints .dpl"), (e) => e.textContent)'), ['The guest wing', 'Anywhere here']);
      assert.strictEqual(await chip(page, run.wing.key), '3 points');
      assert.strictEqual(await chip(page, run.chapel.key), '2 points', 'its own one and the beat\'s');
      assert.strictEqual(await chip(page, run.walls.key), '1 point', 'only the beat\'s');
      await select(page, run.walls.key);
      assert.deepStrictEqual(await detailPts(page), ['The abbey bell rings once before dawn.|']);
      assert.strictEqual(await page.evaluate('document.querySelectorAll("#dPoints .dpl").length'), 0, 'no place heading when the place has none');
      // landing a place's own point drops that place's count only; the beat's drops them all
      await select(page, run.chapel.key);
      await tap(page, `#dPoints [data-pt=${q(run.chapel.points[0].key)}]`);
      await settled(page);
      assert.strictEqual(await chip(page, run.chapel.key), '1 point');
      assert.strictEqual(await chip(page, run.wing.key), '3 points');
      await tap(page, `#dPoints [data-pt=${q(run.hub.points[0].key)}]`);
      await settled(page);
      assert.strictEqual(await chip(page, run.wing.key), '2 points');
      assert.strictEqual(await chip(page, run.walls.key), null);
      // the Table Log names the place for a place's point
      await waitFile(path.join(run.vault, LOG), new RegExp(`- ${run.hub.title.replace(/[()]/g, '\\$&')} · The chapel: The knife belongs to Sister Fen`));
    });
  });
});

describe('Tonight is the points still to land (decision 8)', { skip: browserSkip() }, () => {
  it('each beat\'s open points, a hub\'s places first then Anywhere here; the header counts; no title/When/Who card', async () => {
    const run = await start();
    await withPage({}, async (page) => {
      await open(page, run);
      await page.waitFor('!!document.querySelector("#cards .tbeat")');
      assert.strictEqual(await page.evaluate('!!document.querySelector("#cards .tw")'), false, 'the old When/Who lines are gone');
      assert.strictEqual(await text(page, `${tonightCard(run.hub.key)} .tcount`), '4 open');
      assert.strictEqual(await text(page, `${tonightCard(run.road.key)} .tcount`), '2 open');
      assert.strictEqual(await text(page, `${tonightCard(run.quiet.key)} .tcount`), 'no points');
      // a beat without points is one line
      assert.strictEqual(await page.evaluate(`document.querySelectorAll(${q(tonightCard(run.quiet.key))} + ' li').length`), 0);
      // the hub: each place's own list under its name, then Anywhere here
      const names = await page.evaluate(`Array.from(document.querySelectorAll(${q(tonightCard(run.hub.key))} + ' .tspot'), (e) => e.textContent)`);
      assert.deepStrictEqual(names, ['The guest wing', 'The chapel', 'Anywhere here']);
      const lists = await page.evaluate(`Array.from(document.querySelectorAll(${q(tonightCard(run.hub.key))} + ' ul.pts'), (u) => Array.from(u.querySelectorAll('.pt-t'), (e) => e.textContent.trim()))`);
      assert.deepStrictEqual(lists, [
        ['Brother Ash offers to carry a letter to the coast.', 'The fire is the only warm room in the abbey.'],
        ["The knife belongs to Sister Fen, and she is not sorry."], ['The abbey bell rings once before dawn.']]);
    });
  });

  it('a placed PC\'s open touchpoint is listed with the beat\'s points, last, and drops off when ticked', async () => {
    const run = await start();
    await withPage({}, async (page) => {
      await open(page, run);
      await page.waitFor('!!document.querySelector("#cards .tbeat")');
      await select(page, run.road.key);
      await tapCrew(page, ADA);
      await page.waitFor(`!!document.querySelector(${q(tonightCard(run.road.key) + ' li[data-tp]')})`);
      assert.strictEqual(await text(page, `${tonightCard(run.road.key)} .tcount`), '3 open');
      assert.strictEqual(await text(page, `${tonightCard(run.road.key)} li[data-tp] .pt-t`), 'Ada the rope she cut is still in her pack.');
      await tap(page, `${tonightCard(run.road.key)} [data-pt=${q('tp:' + ADA)}]`);
      await settled(page);
      assert.strictEqual(await page.evaluate(`!!document.querySelector(${q(tonightCard(run.road.key) + ' li[data-tp]')})`), false);
      assert.strictEqual(await text(page, `${tonightCard(run.road.key)} .tcount`), '2 open \u00b7 1 done');
    });
  });

  it('a tick lands it (the Table Log says so) and it drops off the card; the details still show it; tried stays', async () => {
    const run = await start();
    await withPage({}, async (page) => {
      await open(page, run);
      const [a, b] = run.road.points;
      await tap(page, `${tonightCard(run.road.key)} [data-pt=${q(a.key)}]`);
      await settled(page);
      assert.strictEqual((await serverState(run)).points[a.key].mark, 'landed');
      await waitFile(path.join(run.vault, LOG), /## Points landed\n\n- The Road: Ada spots the tracks at the gate\./);
      assert.strictEqual(await text(page, `${tonightCard(run.road.key)} .tcount`), '1 open · 1 done');
      assert.strictEqual(await page.evaluate(`!!document.querySelector(${q(`#cards [data-pt=${q(a.key)}]`)})`), false, 'dropped off the card');
      assert.strictEqual(await chip(page, run.road.key), '1 point', 'the row says so too');
      await select(page, run.road.key);
      assert.deepStrictEqual(await detailPts(page), ['Ada spots the tracks at the gate.|landed', 'A rider is seen on the ridge.|'], 'the details still show it, to clear');
      // tried and missed: marked, and it stays
      await tap(page, `${tonightCard(run.road.key)} [data-ptalt="missed"][data-ptkey=${q(b.key)}]`);
      await settled(page);
      assert.strictEqual((await serverState(run)).points[b.key].mark, 'missed');
      assert.strictEqual(await page.evaluate(`document.querySelector(${q(`#cards li:has([data-pt=${q(b.key)}])`)}).className`), 'missed', 'still on the card, marked');
      assert.strictEqual(await text(page, `${tonightCard(run.road.key)} .tcount`), '1 open · 1 done');
      // the box takes any mark back to none, then lands it: landing the last one folds the beat to one line, "all landed"
      await tap(page, `${tonightCard(run.road.key)} [data-pt=${q(b.key)}]`);
      await settled(page);
      assert.strictEqual(await text(page, `${tonightCard(run.road.key)} .tcount`), '1 open · 1 done');
      assert.strictEqual(await page.evaluate(`document.querySelector(${q(`#cards li:has([data-pt=${q(b.key)}])`)}).className`), '', 'cleared');
      await tap(page, `${tonightCard(run.road.key)} li .pt-t`);
      await settled(page);
      assert.strictEqual(await text(page, `${tonightCard(run.road.key)} .tcount`), 'all landed');
      assert.ok(await page.evaluate(`document.querySelector(${q(tonightCard(run.road.key))}).classList.contains('quiet')`));
      assert.strictEqual(await page.evaluate(`document.querySelectorAll(${q(tonightCard(run.road.key))} + ' li').length`), 0, 'one line: no points under it');
    });
  });

  it('a beat\'s header and a place\'s name open that scene on the left; nothing is shown to the players', async () => {
    const run = await start();
    await withPage({}, async (page) => {
      await open(page, run);
      await tap(page, `${tonightCard(run.road.key)} .tbh`);
      await page.waitFor(`window.StageScenes.selected() === ${q(run.road.key)}`);
      assert.match(await text(page, '#detail h2'), /The Road/);
      await tap(page, `${tonightCard(run.hub.key)} .tspot[data-tbeat=${q(run.chapel.key)}]`);
      await page.waitFor(`window.StageScenes.selected() === ${q(run.chapel.key)}`);
      // the hub's own header opens its first place
      await tap(page, `${tonightCard(run.hub.key)} .tbh`);
      await page.waitFor(`window.StageScenes.selected() === ${q(run.hub.spots[0].key)}`);
      assert.deepStrictEqual((await (await fetch(`${run.base}/api/players/view`)).json()).panels, []);
    });
  });
});

describe('the Stage and / mark a point the same way (decisions 3 and 8)', { skip: browserSkip() }, () => {
  it('the same row markup, and the same state for the box, tried and overtaken, from details, Tonight and /', async () => {
    const run = await start();
    const p = run.road.points[0];
    const norm = (m) => (m ? { mark: m.mark, beat: m.beat, beatTitle: m.beatTitle, text: m.text } : m);
    await withPage({}, async (stage) => {
      await open(stage, run);
      await select(stage, run.road.key);
      const rowHtml = (page, sel) => page.evaluate(`document.querySelector(${q(sel)}).closest('li').outerHTML.replace(/\\s+/g, ' ')`);
      const stageRow = await rowHtml(stage, `#dPoints [data-pt=${q(p.key)}]`);
      await withPage({}, async (gm) => {
        await gm.goto(`${run.base}/?probe=1`);
        await settled(gm);
        // / shows a beat's sheet when it is chosen in the rail
        await gm.waitFor(`!!document.querySelector('#rail [data-go="beat:${run.road.key}"]')`);
        await tap(gm, `#rail [data-go="beat:${run.road.key}"]`);
        await gm.waitFor(`!!document.querySelector('[data-pt=${q(p.key)}]')`);
        assert.strictEqual(await rowHtml(gm, `[data-pt=${q(p.key)}]`), stageRow, 'the same row, byte for byte');
        const sends = [
          ['the box', `[data-pt=${q(p.key)}]`, 'landed'],
          ['tried', `[data-ptalt="missed"][data-ptkey=${q(p.key)}]`, 'missed'],
          ['overtaken', `[data-ptalt="overtaken"][data-ptkey=${q(p.key)}]`, 'overtaken'],
        ];
        for (const [what, sel, mark] of sends) {
          await tap(gm, sel);
          await settled(gm);
          const fromGm = norm((await serverState(run)).points[p.key]);
          assert.strictEqual(fromGm.mark, mark, what);
          await tap(gm, sel);
          await settled(gm);
          assert.strictEqual((await serverState(run)).points[p.key], undefined, `${what}: cleared`);
          // the Stage: details, then Tonight, send exactly that
          for (const where of ['#dPoints', `${tonightCard(run.road.key)}`]) {
            await tap(stage, `${where} ${sel}`);
            await settled(stage);
            assert.deepStrictEqual(norm((await serverState(run)).points[p.key]), fromGm, `${what} from ${where}`);
            // a point landed or overtaken has dropped off Tonight's card: the details clear it
            await tap(stage, `#dPoints ${sel}`);
            await settled(stage);
            assert.strictEqual((await serverState(run)).points[p.key], undefined);
          }
        }
      });
    });
  });
});

describe('no raw note stem on the Stage', { skip: browserSkip() }, () => {
  it('Charles_Ashworth reads Charles Ashworth in the details, Tonight, the Find box and Read mode', async () => {
    const run = await start();
    await withPage({}, async (page) => {
      await open(page, run);
      for (const key of [run.road.key, run.wing.key]) {
        await select(page, key);
        await page.waitFor('!!document.querySelector("#detail .inscene, #dIn")');
        const t = await text(page, '#detail');
        assert.ok(/Charles Ashworth/.test(t), `the details name him: ${t.slice(0, 200)}`);
        assert.ok(!/Charles_Ashworth/.test(t), `no raw stem in the details of ${key}: ...${t.slice(Math.max(0, t.indexOf('Charles_Ashworth') - 60), t.indexOf('Charles_Ashworth') + 40)}`);
      }
      assert.ok(!/_/.test((await text(page, '#cards')) || ''), 'no underscore on Tonight');
      await tap(page, '#mRead');
      await page.waitFor('!document.getElementById("read").hidden');
      const read = await page.evaluate('document.getElementById("read").textContent');
      assert.ok(/Charles Ashworth/.test(read), 'Read names him');
      assert.ok(!/Charles_Ashworth/.test(read), 'no raw stem in Read');
      assert.deepStrictEqual((await page.evaluate(PROBE)).errors, []);
    });
  });
});
