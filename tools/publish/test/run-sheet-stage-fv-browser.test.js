'use strict';
// Fix wave FV (the cold drives of the Stage with fights on three campaign copies, 2026-12-04), each case rebuilt here in
// a scratch copy of a test fixture, in a real Chrome against the real server, by real input only (helpers/cdp.js held
// clicks, typed keys), never dispatchEvent or .click(). Setup that is not the behaviour under test goes through the
// page's own dispatch.
const { describe, it, after } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createTableServer, listenLocal } = require('../lib/run-sheet/server');
const { listSessions, pickSession } = require('../lib/run-sheet/sessions');
const { browserSkip } = require('./helpers/browser');
const { withPage } = require('./helpers/cdp');
const { copyFixture, removeFixture } = require('./helpers/systems-fixture');

const PROBE = 'JSON.parse(document.body.dataset.probe || "null")';
const PLAYERS = path.join(__dirname, 'fixtures', 'run-sheet-players');
const ADA = 'Characters/PCs/Ada Moss.md';
const BEN = 'Characters/PCs/Ben Hart.md';
const q = (v) => JSON.stringify(v);

// A place no Plan touches, with a picture of its own (D2), and one that goes by an alias and an H1 but no `name` (S1)
const MILL = 'Locations/The Mill.md';
const BAR = 'Locations/Pauls_Bar.md';
function morePlaces(v) {
  fs.writeFileSync(path.join(v, MILL), '---\nname: The Mill\ntype: location\nportrait: gate-place.png\n---\n\n## Overview\n\nA mill by the frozen stream.\n');
  fs.writeFileSync(path.join(v, BAR), '---\ntype: location\naliases: [The canteen bar]\nportrait: gatehouse-room.png\n---\n\n# Paulie\'s Bar\n\nDrinks.\n');
}

const made = [];
const servers = [];
after(async () => {
  for (const t of servers) { try { await t.close(); } catch { /* closed already */ } }
  for (const d of made) { try { d(); } catch { /* gone */ } }
});

async function serve({ fixture = null, session = 'Session 02 - The Test', party = [ADA, BEN], write } = {}) {
  let vault;
  if (fixture) {
    vault = copyFixture(fixture);
    made.push(() => removeFixture(vault));
  } else {
    vault = fs.mkdtempSync(path.join(os.tmpdir(), 'rs-ffv-'));
    fs.cpSync(PLAYERS, vault, { recursive: true });
    made.push(() => fs.rmSync(vault, { recursive: true, force: true }));
  }
  if (write) write(vault);
  const picked = pickSession(listSessions(vault), session, vault);
  assert.ok(picked.session, picked.error);
  const t = createTableServer({ vaultPath: vault, session: picked.session, party, deps: { delayMs: 20, log: () => {} } });
  const port = await listenLocal(t.server, 0);
  servers.push(t);
  const base = `http://127.0.0.1:${port}`;
  const model = (await (await fetch(`${base}/api/model`)).json()).model;
  return { ...t, vault, base, model };
}

const until = (page, test, ms) => page.waitFor(`(() => { const p = ${PROBE}; return p && (${test}) && p; })()`, ms);
const settled = (page) => until(page, 'p.saved === "Saved" && p.pending === 0');
const serverState = async (run) => (await (await fetch(`${run.base}/api/state`)).json()).state;
const view = async (run) => (await (await fetch(`${run.base}/api/players/view`)).json());
async function tap(page, sel, opts) {
  // a hand waits for a box still settling to stop moving
  await page.waitFor(`(() => { const e = document.querySelector(${q(sel)}); if (!e) return false; e.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    const b = e.getBoundingClientRect(); const was = window.__tapAt; window.__tapAt = b.top + ',' + b.left;
    const y = b.top + b.height / 2; return was === window.__tapAt && y < innerHeight && y >= 0; })()`);
  const r = await page.click(sel, opts);
  assert.ok(r.inView && r.hit, `click ${sel}: ${q(r)}`);
  return r;
}
async function openStage(page, run) {
  await page.goto(`${run.base}/stage?probe=1`);
  return until(page, 'p.ready && p.saved === "Saved"');
}
async function viewUntil(run, test, what) {
  const end = Date.now() + 8000;
  let v = null;
  while (Date.now() < end) {
    v = await view(run);
    if (test(v)) return v;
    await new Promise((r) => { setTimeout(r, 60); });
  }
  assert.fail(`${what}: ${q(v)}`);
}
// + on a place, by the Scenes list's own box and button
// (Task 7: the box takes the place's name, as its suggestion gives it; `label` is what the GM reads there)
async function sceneAt(page, run, place, label) {
  const name = await page.evaluate(`window.StagePage.nameOf(${q(place)})`);
  assert.ok(name.startsWith(label), `${name} is the suggestion for ${label}`);
  await tap(page, '#sceneNew');
  await page.type(name);
  await tap(page, '#sceneNewGo');
  await page.waitFor('!!window.StageScenes.selected() && !!document.querySelector("#detail .dhead")');
  const key = await page.evaluate('window.StageScenes.selected()');
  await settled(page);
  assert.strictEqual((await serverState(run)).scenes[key].place, place);
  return key;
}

describe('a scene made at the table finds its place\'s own picture (fix wave FV, D2/S3)', { skip: browserSkip() }, () => {
  it('the details offer it as the picture behind and "What they\'ll see" shows it, as the players then get it', async () => {
    const run = await serve({ write: morePlaces });
    assert.ok(!run.model.notes[MILL], 'the Plan does not touch the place: only placeNotes holds it');
    assert.ok(run.model.placeNotes[MILL] && run.model.placeNotes[MILL].portrait, 'it has a picture');
    await withPage({}, async (page) => {
      await openStage(page, run);
      const key = await sceneAt(page, run, MILL, 'The Mill');
      await page.waitFor(`!!document.querySelector('#dOwn [data-back=${q(MILL)}]')`);
      assert.strictEqual(await page.evaluate('!!document.querySelector("#dOwn .none")'), false, 'never "No pictures of its own"');
      await page.waitFor('!!document.querySelector("#dPrev img.pbg")');
      const pv = await page.evaluate('document.querySelector("#dPrev").dataset.pic');
      assert.strictEqual(pv, run.model.placeNotes[MILL].portrait);
      // put it up: the players get that place's picture
      await tap(page, '#dUp');
      await settled(page);
      const v = await viewUntil(run, (x) => x.panels.length === 1, 'one panel up');
      assert.ok(v.panels[0].backdrop, 'the players get the place\'s picture');
      assert.strictEqual(v.panels[0].caption, 'The Mill');
      assert.ok((await serverState(run)).panels[key].open);
      assert.deepStrictEqual((await page.evaluate(PROBE)).errors, []);
    });
  });
});

// The players fixture's Session 02 with a Plan whose scenes have Points to land (as run-sheet-stage-fight-fixes has it)
const S2 = 'Chapters/Chapter 1/Sessions/Session 02/';
const PLAN = `${S2}Session 02 - The Test - Plan.md`;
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
- **The guest wing:** [[Brother Ash]] at the stair.
- **The chapel:** [[Sister Fen]], caught with a knife.
- **The walls:** the lamp carvings.

**Points to land**
- [ ] The abbey bell rings once before dawn.

### Scene 2: The Road
**Place:** [[The Gate]]
**Situation:** Frost and a long way to go.

**Points to land**
- [ ] Ada spots the tracks at the gate.
- [ ] A rider is seen on the ridge.

${['The Ridge above the long frozen valley', 'The Ford where the drovers cross', 'The Barn behind the abbey kitchens', 'The Old Watchtower on the cliff',
  'The Miller\'s Cottage by the weir', 'The Hermit\'s Cave under the falls', 'The Shepherd\'s Hut on the high moor', 'The Toll Bridge at the county line',
  'The Charcoal Burners\' Camp', 'The Ruined Chapel of Saint Hild'].map((t, i) => `### Scene ${i + 3}: ${t}\n**Situation:** Wind.\n`).join('\n')}`;
async function pointsRun(more) {
  const run = await serve({ write: (v) => { fs.writeFileSync(path.join(v, PLAN), PLAN_TEXT); if (more) more(v); } });
  const road = run.model.beats.find((b) => b.title === 'The Road');
  assert.ok(road && road.points.length === 2, `the Plan reads: ${run.model.beats.map((b) => b.title)}`);
  return { ...run, road };
}

describe('the live area takes only the room it needs (fix wave FV, C1)', { skip: browserSkip() }, () => {
  it('at 1449x762 with one panel up, the first Point to land is in view without scrolling; the saved divider is a maximum, kept', async () => {
    const run = await pointsRun();
    await withPage({ width: 1449, height: 762 }, async (page) => {
      await page.goto(`${run.base}/stage?probe=1`);
      // the GM's own divider, saved from an earlier night: 300 px
      await page.evaluate('localStorage.setItem("stage:layout", JSON.stringify({ split: 300 }))');
      await openStage(page, run);
      await tap(page, `#scenes [data-sel=${q(run.road.key)}]`);
      await page.waitFor('!!document.querySelector("#detail .dhead") && !!document.querySelector("#dUp")');
      await tap(page, '#dUp');
      await page.waitFor('!!document.querySelector("#dDown")');
      await settled(page);
      const at = await page.evaluate(`(() => { const d = document.querySelector('#detail'); const li = d.querySelector('.dpts li');
        const top = document.querySelector('#stageTop').getBoundingClientRect(); const b = li.getBoundingClientRect(); const db = d.getBoundingClientRect();
        return { scrolled: d.scrollTop, li: [Math.round(b.top), Math.round(b.bottom)], detail: [Math.round(db.top), Math.round(db.bottom)], top: Math.round(top.height), vh: innerHeight }; })()`);
      assert.strictEqual(at.scrolled, 0);
      assert.ok(at.li[1] <= at.detail[1] && at.li[1] <= at.vh, `the first point is in view: ${q(at)}`);
      assert.ok(at.top < 300, `the live area is its content's height, under the saved 300: ${q(at)}`);
      assert.strictEqual(JSON.parse(await page.evaluate('localStorage.getItem("stage:layout")')).split, 300, 'the saved divider is never rewritten by this');
      // many panels: the live area grows to the saved divider and no further
      for (const b of run.model.beats.filter((x) => x.key !== run.road.key && !(x.spots || []).length)) await page.evaluate(`window.StageScenes.putUp(${q(b.key)})`);
      for (const sp of run.model.beats[0].spots) await page.evaluate(`window.StageScenes.putUp(${q(sp.key)})`);
      await settled(page);
      await page.waitFor('document.querySelectorAll("#panels .spanel").length >= 12');
      const h = await page.evaluate('Math.round(document.querySelector("#stageTop").getBoundingClientRect().height)');
      assert.strictEqual(h, 300, 'many panels: the saved divider height holds');
      assert.strictEqual(JSON.parse(await page.evaluate('localStorage.getItem("stage:layout")')).split, 300);
      assert.deepStrictEqual((await page.evaluate(PROBE)).errors, []);
    });
  });

  it('a drag of the divider below the content keeps where it was let go as the maximum, not the content\'s height', async () => {
    const run = await pointsRun();
    await withPage({ width: 1449, height: 762 }, async (page) => {
      await page.goto(`${run.base}/stage?probe=1`);
      await page.evaluate('localStorage.removeItem("stage:layout")');
      await openStage(page, run);
      await page.evaluate(`window.StageScenes.putUp(${q(run.road.key)})`);
      await settled(page);
      await page.waitFor('document.querySelectorAll("#panels .spanel").length === 1');
      const s = await page.box('#split');
      const x = s.left + s.width / 2;
      const y = s.top + s.height / 2;
      await page.drag(x, y, x, y + 200);
      await page.waitFor('!!JSON.parse(localStorage.getItem("stage:layout") || "{}").split');
      const kept = JSON.parse(await page.evaluate('localStorage.getItem("stage:layout")')).split;
      const top = await page.evaluate('Math.round(document.querySelector("#stageTop").getBoundingClientRect().height)');
      assert.ok(kept > top + 150, `kept ${kept}, the live area ${top}`);
    });
  });
});

// A fight at The Road with Ada, on the Stage (by its own buttons) or on / (Fight on the beat), and a foe joined by the page's
// own dispatch (setup)
async function stageFightAtRoad(page, run, pc = ADA) {
  await openStage(page, run);
  await tap(page, `#scenes [data-sel=${q(run.road.key)}]`);
  await page.waitFor(`!!document.querySelector("#detail .dhead") && window.StageScenes.selected() === ${q(run.road.key)}`);
  return stageFightHere(page, pc);
}
async function stageFightHere(page, pc) {
  await tap(page, `#dCrew [data-crew=${q(pc)}]`);
  await settled(page);
  await tap(page, '#dFight');
  await page.waitFor('!!window.StagePage.state().fight');
  await settled(page);
  await page.waitFor('!!document.querySelector("#fightPane #fightCut")');
  return { dispatch: 'window.StagePage.dispatch', fight: () => page.evaluate('window.StagePage.state().fight') };
}
async function sheetFightAtRoad(page, run, pc = ADA) {
  await page.goto(`${run.base}/?probe=1`);
  await settled(page);
  const key = run.road.key;
  await page.evaluate(`window.RunSheetPage.dispatch(${q({ type: 'move', pc, to: { beat: key, spot: null, title: run.road.title } })})`);
  await settled(page);
  await page.waitFor(`!!document.querySelector('[id="beat:${key}"] [data-fight]')`);
  await tap(page, `[id="beat:${key}"] [data-fight]`);
  await page.waitFor('!!document.querySelector("#fightCut")');
  await settled(page);
  return { dispatch: 'window.RunSheetPage.dispatch', fight: () => page.evaluate('window.RunSheetPage.state().fight') };
}
const jots = (page) => page.evaluate('Array.from(document.querySelectorAll("#fightCut [data-fjot]"), (b) => b.textContent)');

describe('"Jot: X dropped." only for one actually down (fix wave FV, D3/S4)', { skip: browserSkip() }, () => {
  for (const [where, begin] of [['the Stage', stageFightAtRoad], ['/', sheetFightAtRoad]]) {
    it(`on ${where}: hurt is no drop; at 0 HP it is`, async () => {
      const run = await pointsRun();
      await withPage({ width: 1449, height: 900 }, async (page) => {
        const pg = await begin(page, run);
        const f = await pg.fight();
        const thug = await page.evaluate(`window.RunSheetFightMath.blankRow({ id: 'thug', name: 'Thug', in: true, hp: 10, max: 10, addedNew: true, seen: true })`);
        await page.evaluate(`${pg.dispatch}(${q({ type: 'fightJoin', fight: f.id, rows: [thug], label: 'Thug' })})`);
        await settled(page);
        await page.evaluate(`${pg.dispatch}(${q({ type: 'hp', fight: f.id, row: 'thug', entry: '3' })})`);
        await settled(page);
        await page.waitFor('(window.StagePage || window.RunSheetPage).state().fight.rows.find((r) => r.id === "thug").hp === 7');
        await page.waitFor('!!document.querySelector("#fightCut")');
        assert.ok(!(await jots(page)).some((t) => /dropped/.test(t)), `hurt, not down: ${q(await jots(page))}`);
        await page.evaluate(`${pg.dispatch}(${q({ type: 'hp', fight: f.id, row: 'thug', entry: '7' })})`);
        await settled(page);
        await page.waitFor('Array.from(document.querySelectorAll("#fightCut [data-fjot]")).some((b) => /Thug dropped/.test(b.textContent))');
        assert.deepStrictEqual((await page.evaluate(PROBE)).errors || [], []);
      });
    });
  }

  // Sol final review: GURPS keeps a row up at 0 HP until it fails HT to stay conscious (B419); the jot and the players'
  // "Down" follow that rule (fight-math isDown), so a combatant who passed is not "dropped"
  const GURPS_PARTY = ['Characters/PCs/Corin Ash.md', 'Characters/PCs/Lysa Venn.md'];
  for (const [where, begin] of [['the Stage', async (page, run) => { await openStage(page, run);
    await tap(page, `#scenes [data-sel=${q(run.road.key)}]`);
    await page.waitFor(`!!document.querySelector("#detail .dhead") && window.StageScenes.selected() === ${q(run.road.key)}`);
    return stageFightHere(page, GURPS_PARTY[0]); }], ['/', (page, run) => sheetFightAtRoad(page, run, GURPS_PARTY[0])]]) {
    it(`GURPS on ${where}: at 0 HP, HT passed, no drop and not Down; Unconscious, it is dropped and Down`, async () => {
      const run = await serve({ fixture: 'run-sheet-gurps', session: 'Session 01 - Crates', party: GURPS_PARTY });
      run.road = run.model.beats[1];
      assert.strictEqual(run.model.rules.family, 'gurps');
      await withPage({ width: 1449, height: 900 }, async (page) => {
        const pg = await begin(page, run);
        const f = await pg.fight();
        const thug = await page.evaluate(`window.RunSheetFightMath.blankRow({ id: 'thug', name: 'Thug', in: true, hp: 10, max: 10, addedNew: true, seen: true })`);
        await page.evaluate(`${pg.dispatch}(${q({ type: 'fightJoin', fight: f.id, rows: [thug], label: 'Thug' })})`);
        await settled(page);
        // to 0 HP; the HT roll to stay conscious passed, so no status is set: the row is up
        await page.evaluate(`${pg.dispatch}(${q({ type: 'hp', fight: f.id, row: 'thug', entry: '10' })})`);
        await settled(page);
        await page.waitFor('(window.StagePage || window.RunSheetPage).state().fight.rows.find((r) => r.id === "thug").hp === 0');
        await page.waitFor('!!document.querySelector("#fightCut")');
        assert.ok(!(await jots(page)).some((t) => /dropped/.test(t)), `0 HP, still up: ${q(await jots(page))}`);
        const woundNow = async () => { const v = await view(run); const r = v.panels.flatMap((p) => (p.order ? p.order.rows : [])).find((x) => x.name === 'Thug'); return r && r.wound ? r.wound.text : null; };
        assert.strictEqual(await woundNow(), 'Reeling', 'the players see Reeling, not Down');
        await page.evaluate(`${pg.dispatch}(${q({ type: 'status', fight: f.id, row: 'thug', add: 'Unconscious' })})`);
        await settled(page);
        await page.waitFor('Array.from(document.querySelectorAll("#fightCut [data-fjot]")).some((b) => /Thug dropped/.test(b.textContent))');
        assert.strictEqual(await woundNow(), 'Down');
        assert.deepStrictEqual((await page.evaluate(PROBE)).errors || [], []);
      });
    });
  }
});

// Off means off left the GM with no way back when the fight's own panel was down: the note now offers one button that puts
// the fight's scene back up (the GM's click), then recomputes
describe('the stranded note puts the fight\'s scene back up (fix wave FV, C2/D4)', { skip: browserSkip() }, () => {
  it('the Stage: the fight\'s panel and Ada\'s spot taken down; "▶ Put The Road back up" puts it up with the order, then Move is offered for Ada', async () => {
    const run = await pointsRun();
    const hub = run.model.beats[0];
    const spot = hub.spots[0].key;
    await withPage({}, async (page) => {
      await openStage(page, run);
      await tap(page, `#scenes [data-sel=${q(run.road.key)}]`);
      await page.waitFor(`!!document.querySelector('#detail .dhead') && window.StageScenes.selected() === ${q(run.road.key)}`);
      await tap(page, '#dAll');
      await until(page, 'p.details && p.details.crew.length && p.details.crew.every((c) => c.here)');
      await tap(page, '#dUp');
      await page.waitFor('!!document.querySelector("#dDown")');
      await tap(page, '#dFight');
      await until(page, 'p.stageFight && p.stageFight.fighting && p.fight');
      await settled(page);
      // Ada walks to the guest wing (setup): her spot's panel comes up beside the fight's
      await page.evaluate(`window.StagePage.dispatch(${q({ type: 'move', pc: ADA, to: { beat: hub.key, spot, title: hub.title } })})`);
      await settled(page);
      await viewUntil(run, (v) => v.panels.length === 2, 'two panels');
      // both down, by their live panel chips
      await tap(page, `#panels [data-panel=${q(spot)}] [data-down]`);
      await settled(page);
      await tap(page, `#panels [data-panel=${q(run.road.key)}] [data-down]`);
      await settled(page);
      await viewUntil(run, (v) => v.panels.length === 0, 'nothing on the players\' screen');
      await page.waitFor('!!document.querySelector("#fightTop #strandNote #strandUp")');
      assert.ok(!(await page.evaluate('!!document.querySelector("#strandMove")')), 'nowhere to move them to yet');
      assert.strictEqual(await page.evaluate('document.querySelector("#strandUp").textContent'), '▶ Put The Road back up');
      await tap(page, '#strandUp');
      const v = await viewUntil(run, (x) => x.panels.length === 1 && x.panels[0].order, 'the fight\'s panel back, with the order');
      assert.deepStrictEqual(v.panels[0].pcs.map((x) => x.name), ['Ben']);
      // recomputed: Ada still stands on a panel that is down, so Move is offered now
      await page.waitFor('!!document.querySelector("#strandMove") && !document.querySelector("#strandUp")');
      assert.match(await page.evaluate('document.querySelector("#strandMove").textContent'), /^Move Ada Moss to The Road$/);
      await page.waitFor('document.activeElement && document.activeElement.id === "strandMove"');
      await tap(page, '#strandMove');
      await viewUntil(run, (x) => x.panels.length === 1 && x.panels[0].pcs.length === 2, 'both PCs on the fight\'s panel');
      await page.waitFor('!document.querySelector("#strandNote")');
      assert.ok((await serverState(run)).fight, 'the fight runs on');
      assert.deepStrictEqual((await page.evaluate(PROBE)).errors, []);
    });
  });

  it('/: the fight\'s panel taken down; "▶ Put The Road back up" puts it up with the order and the note goes', async () => {
    const run = await pointsRun();
    const key = run.road.key;
    await withPage({ width: 1449, height: 900 }, async (page) => {
      await page.goto(`${run.base}/?probe=1`);
      await settled(page);
      await page.evaluate(`window.RunSheetPage.dispatch(${q({ type: 'moveAll', pcs: [ADA, BEN], companions: [], to: { beat: key, spot: null, title: 'The Road' } })})`);
      await settled(page);
      await page.waitFor(`!!document.querySelector('[id="beat:${key}"] [data-fight]')`);
      await tap(page, `[id="beat:${key}"] [data-fight]`);
      await page.waitFor('!!document.querySelector("#fPause") || !!document.querySelector("#fNext")');
      await settled(page);
      await viewUntil(run, (v) => v.panels.length === 1 && v.panels[0].order, 'the fight\'s panel');
      await tap(page, '#fPause');
      await page.waitFor(`!!document.querySelector('#pvctl [data-pclose=${q(key)}]')`);
      await tap(page, `#pvctl [data-pclose=${q(key)}]`);
      await settled(page);
      await viewUntil(run, (v) => v.panels.length === 0, 'nothing on the players\' screen');
      await tap(page, '#fResume');
      await page.waitFor('!!document.querySelector("#side #strandNote #strandUp")');
      assert.strictEqual(await page.evaluate('document.querySelector("#strandUp").textContent'), '▶ Put The Road back up');
      await tap(page, '#strandUp');
      const back = await viewUntil(run, (x) => x.panels.length === 1 && x.panels[0].order && x.panels[0].pcs.length === 2, 'the fight\'s panel back, both PCs and the order');
      // with its place, as the Stage's ▶ brings it (PRENTICE final review, M3: it came back with its place still off)
      assert.strictEqual(back.panels[0].caption, 'The Gate', q(back.panels[0]));
      assert.strictEqual((await serverState(run)).panels[key].placeOff, false);
      await page.waitFor('!document.querySelector("#strandNote")');
      assert.deepStrictEqual((await page.evaluate(PROBE)).errors || [], []);
    });
  });
});

describe('a place goes by the name the players\' caption uses (fix wave FV, S1)', { skip: browserSkip() }, () => {
  it('the + place list, the scene made there and the players\' caption all say "Paulie\'s Bar", never its alias', async () => {
    const run = await serve({ write: morePlaces });
    assert.strictEqual(run.model.placeNotes[BAR].title, 'Paulie\'s Bar');
    await withPage({}, async (page) => {
      await openStage(page, run);
      const opts = await page.evaluate('Array.from(document.querySelectorAll("#sceneNewList option"), (o) => o.value)');
      assert.ok(opts.includes('Paulie\'s Bar') && !opts.includes('The canteen bar'), q(opts));
      const key = await sceneAt(page, run, BAR, 'Paulie');
      assert.strictEqual(await page.evaluate('document.querySelector("#detail .dhead h2").textContent'), 'Paulie\'s Bar');
      await tap(page, '#dUp');
      await settled(page);
      const v = await viewUntil(run, (x) => x.panels.length === 1, 'one panel');
      assert.strictEqual(v.panels[0].caption, 'Paulie\'s Bar');
      assert.match(await page.evaluate(`document.querySelector('#panels [data-panel=${q(key)}]').textContent`), /Paulie's Bar/);
      assert.deepStrictEqual((await page.evaluate(PROBE)).errors, []);
    });
  });
});

// Special Forces had no Plan: Tonight was built from the last Wrap-Up, and showed `[[X|Y]]`, `**bold**` and an empty Handoff
describe('Tonight from a Wrap-Up (no Plan) renders its markup (fix wave FV, S2)', { skip: browserSkip() }, () => {
  it('links and bold as the rest of the Stage, no raw markup; an empty Handoff draws no heading', async () => {
    const { copyRecordFixture } = require('./helpers/record-fixture');
    const vault = copyRecordFixture();
    made.push(() => removeFixture(vault));
    const wrap = path.join(vault, 'Chapters', 'Chapter 3', 'Sessions', 'Session 14', 'Session 14 - Ledger - Wrap-Up.md');
    let t = fs.readFileSync(wrap, 'utf8');
    t = t.replace('- **In-game date:** Day 11', '- **In-game date:** Day 11, around [[The Salt Inn|the old inn]]\'s **festival** eve')
      .replace('- **Active threats:** Corvin\'s guild wants payback.', '- **Active threats:** [[Harl Brannock|Harl]] **wants** payback.')
      .replace('- **Ticking clocks:** The Harbour Festival', '- **Ticking clocks:** The **Harbour** Festival')
      .replace(/(### Handoff to session-prep\n\n)[^\n]*\n/, '$1');
    fs.writeFileSync(wrap, t);
    const session = pickSession(listSessions(vault), null, vault).session;
    assert.ok(session && session.fromRecord);
    const { stateFileFor } = require('../lib/run-sheet/sessions');
    const { file, stateId } = stateFileFor(vault, session);
    const srv = createTableServer({ vaultPath: vault, session, stateFile: file, stateId, deps: { delayMs: 20, log: () => {} } });
    const port = await listenLocal(srv.server, 0);
    servers.push(srv);
    const run = { base: `http://127.0.0.1:${port}` };
    await withPage({}, async (page) => {
      await openStage(page, run);
      await page.waitFor('!!document.querySelector("#cards .tcard")');
      const c = await page.evaluate(`(() => { const e = document.querySelector('#cards'); return { text: e.textContent, heads: Array.from(e.querySelectorAll('h3'), (h) => h.textContent),
        links: Array.from(e.querySelectorAll('a'), (a) => a.textContent), bold: Array.from(e.querySelectorAll('b, strong'), (b) => b.textContent) }; })()`);
      assert.ok(!/\[\[|\]\]|\*\*/.test(c.text), `no raw markup: ${c.text}`);
      assert.ok(c.links.includes('the old inn') && c.links.includes('Harl'), `the links as links: ${q(c.links)}`);
      assert.ok(c.bold.includes('festival') && c.bold.includes('wants') && c.bold.includes('Harbour'), `bold as bold: ${q(c.bold)}`);
      assert.ok(!c.heads.includes('Handoff'), `no empty Handoff heading: ${q(c.heads)}`);
      assert.deepStrictEqual((await page.evaluate(PROBE)).errors, []);
    });
  });
});

// Canticle's "Havildar Pratap Singh" was "Havildar" (a rank) on the GM's chips and "Pratap" on the players' screen
describe('GM chips name a person as the players\' view does (fix wave FV, C6)', { skip: browserSkip() }, () => {
  it('the crew chip and the fight\'s "In this fight" say Ada for "Havildar Ada Moss", as the players do', async () => {
    // a PC goes by its file's name: Ada's note, moved to that name
    const HAV = 'Characters/PCs/Havildar Ada Moss.md';
    const base = await serve({ party: [HAV, BEN], write: (v) => { fs.writeFileSync(path.join(v, PLAN), PLAN_TEXT); fs.renameSync(path.join(v, ADA), path.join(v, HAV)); } });
    const run = { ...base, road: base.model.beats.find((b) => b.title === 'The Road') };
    assert.ok(run.model.pcs.some((p) => p.name === 'Havildar Ada Moss'), q(run.model.pcs.map((p) => p.name)));
    await withPage({}, async (page) => {
      await openStage(page, run);
      await tap(page, `#scenes [data-sel=${q(run.road.key)}]`);
      await page.waitFor(`!!document.querySelector('#detail .dhead') && window.StageScenes.selected() === ${q(run.road.key)}`);
      await tap(page, '#dAll');
      await until(page, 'p.details && p.details.crew.length && p.details.crew.every((c) => c.here)');
      await tap(page, '#dUp');
      await page.waitFor('!!document.querySelector("#dDown")');
      await tap(page, '#dFight');
      await until(page, 'p.stageFight && p.stageFight.fighting && p.fight');
      await settled(page);
      const fin = await page.evaluate('document.querySelector("#side .fin").textContent');
      assert.match(fin, /\bAda\b/);
      assert.ok(!/Havildar/.test(fin), fin);
      const v = await view(run);
      assert.ok(v.panels.some((p) => (p.order ? p.order.rows : []).some((r) => r.name === 'Ada')), 'the players say Ada too');
      // paused, the details' crew chip
      await tap(page, '#fPause');
      await page.waitFor(`!!document.querySelector('#dCrew [data-crew=${q(HAV)}]')`);
      const chip = await page.evaluate(`document.querySelector('#dCrew [data-crew=${q(HAV)}] span').firstChild.textContent`);
      assert.strictEqual(chip, 'Ada');
      assert.deepStrictEqual((await page.evaluate(PROBE)).errors, []);
    });
  });
});

describe('the right column\'s fight header wraps (fix wave FV, C5)', { skip: browserSkip() }, () => {
  it('a long scene name shows whole in the header at 1449, never cut with an ellipsis', async () => {
    const long = 'Saturday Before Dawn, Garden Reach by the River';
    const base = await serve({ write: (v) => fs.writeFileSync(path.join(v, PLAN), PLAN_TEXT.replace('Scene 2: The Road', `Scene 2: ${long}`)) });
    const run = { ...base, road: base.model.beats.find((b) => b.title === long) };
    assert.ok(run.road);
    await withPage({ width: 1449, height: 762 }, async (page) => {
      await stageFightAtRoad(page, run);
      const h = await page.evaluate(`(() => { const e = document.querySelector('#rlab'); const s = getComputedStyle(e);
        return { text: e.textContent, over: e.scrollWidth > e.clientWidth + 1, ellipsis: s.textOverflow === 'ellipsis' && s.whiteSpace === 'nowrap', h: e.getBoundingClientRect().height }; })()`);
      assert.ok(h.text.includes(long), q(h));
      assert.ok(!h.over && !h.ellipsis, `whole, wrapped: ${q(h)}`);
      assert.ok(h.h > 20, `on more than one line: ${q(h)}`);
    });
  });
});

describe('the fight\'s notice is short (fix wave FV, C9)', { skip: browserSkip() }, () => {
  it('"Fight at The Road: 2 in." on one line; who is in opens on demand', async () => {
    const run = await pointsRun();
    await withPage({ width: 1449, height: 762 }, async (page) => {
      await openStage(page, run);
      await tap(page, `#scenes [data-sel=${q(run.road.key)}]`);
      await page.waitFor(`!!document.querySelector('#detail .dhead') && window.StageScenes.selected() === ${q(run.road.key)}`);
      await tap(page, '#dAll');
      await until(page, 'p.details && p.details.crew.every((c) => c.here)');
      await tap(page, '#dFight');
      await until(page, 'p.fight');
      await page.waitFor('!!document.querySelector("#notices p")');
      const n = await page.evaluate(`(() => { const p = Array.from(document.querySelectorAll('#notices p')).find((x) => /^Fight at/.test(x.textContent));
        return { text: p.firstChild.textContent, h: p.getBoundingClientRect().height, who: p.querySelector('[data-nmore]') ? p.querySelector('[data-nmore]').getAttribute('aria-expanded') : null, shown: p.textContent }; })()`);
      assert.strictEqual(n.text.trim(), 'Fight at The Road: 2 in.');
      assert.ok(n.h < 30, `one line: ${q(n)}`);
      assert.strictEqual(n.who, 'false', `the names folded: ${q(n)}`);
      assert.ok(!/Ada Moss/.test(n.shown), 'no names until asked');
      await tap(page, '#notices [data-nmore]');
      await page.waitFor('!!document.querySelector("#notices .nwho")');
      assert.match(await page.evaluate('document.querySelector("#notices .nwho").textContent'), /^Ada Moss, Ben Hart$/);
    });
  });
});

describe('the Table Log kept-aside notice shows on the Stage too (fix wave FV, C10)', { skip: browserSkip() }, () => {
  it('a Table Log changed by hand is kept aside on the first write, and the Stage says where, as / does', async () => {
    const LOG = `${S2}Session 02 - The Test - Table Log.md`;
    const run = await pointsRun((v) => fs.appendFileSync(path.join(v, LOG), '\n- 20:00 A line the GM wrote by hand\n'));
    await withPage({ width: 1449, height: 762 }, async (page) => {
      await openStage(page, run);
      await page.waitFor('!!document.querySelector("#cards [data-pt]")');
      await tap(page, '#cards [data-pt]');
      const p = await until(page, 'p.notes.some((n) => /Table Log was changed/.test(n))');
      const n = p.notes.find((x) => /Table Log was changed/.test(x));
      assert.match(n, /^The Table Log was changed outside the sheet; the earlier text is kept at _meta\/table\/.*\.table-log-.*\.txt\.$/);
      assert.ok(await page.evaluate('document.querySelector("#notices").textContent.includes("changed outside the sheet")'), 'on the page');
      // a page opened afterwards hears it from the model's notices
      await page.reload();
      await until(page, 'p.ready && p.notes.some((n) => /Table Log was changed/.test(n))');
    });
  });
});

// Canticle (CoC) with blank foes (no figures yet): after Fight here focus landed on Start, not in the acting panel
describe('Fight here with a blank foe puts focus in the acting panel (fix wave FV, C7)', { skip: browserSkip() }, () => {
  it('CoC: someone made up at the table joins blank; focus on the first empty box of the acting panel, never Start', async () => {
    const run = await serve({ fixture: 'run-sheet-coc', session: 'Session 01 - Fog Bound',
      party: ['Characters/PCs/Iris Calder.md', 'Characters/PCs/Jonas Finch.md', 'Characters/PCs/Mabel Quill.md'] });
    const key = run.model.beats[0].key;
    await withPage({}, async (page) => {
      await openStage(page, run);
      await tap(page, `#scenes [data-sel=${q(key)}]`);
      await page.waitFor(`!!document.querySelector('#detail .dhead') && window.StageScenes.selected() === ${q(key)}`);
      await page.evaluate(`window.StageScenes.act(${q({ type: 'sceneAdd', key, note: 'new:Harriet Courtney', kind: 'person', made: 'prep' })})`);
      await settled(page);
      await tap(page, '#dAll');
      await until(page, 'p.details && p.details.crew.every((c) => c.here)');
      await tap(page, '#dUp');
      await page.waitFor('!!document.querySelector("#dDown")');
      await tap(page, '#dFight');
      const p = await until(page, 'p.stageFight && p.stageFight.fighting && p.fight');
      assert.ok(p.fight.rows.some((r) => r.in && r.kind !== 'pc' && r.hp == null), `a blank foe: ${q(p.fight.rows.map((r) => [r.name, r.hp]))}`);
      await page.waitFor('!!document.activeElement && !!document.activeElement.closest("#acting")', 4000).catch(() => {});
      const at = await page.evaluate('(() => { const a = document.activeElement; return { id: a && a.id, acting: !!(a && a.closest("#acting")), cls: a && a.className, value: a && a.value }; })()');
      assert.ok(at.acting, `focus in the acting panel: ${q(at)}`);
      assert.strictEqual(at.value, '', 'its first empty box');
      assert.deepStrictEqual((await page.evaluate(PROBE)).errors, []);
    });
  });
});
