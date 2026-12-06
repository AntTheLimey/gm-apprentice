'use strict';
// Pins for Stage fight behaviour that should already hold (one run sheet, Task 11), in a real Chrome against the real
// server, by real input only (helpers/cdp.js held clicks, typed keys), never dispatchEvent or .click(). Setup that is not
// the behaviour under test goes through the page's own dispatch.
// - an undetected foe stays off the players' order until switched; several of one thing, each row its own switch
// - the second tiger: a creature on the scene and among the planned foes makes one row, by Fight and by + the planned foes
// - Find -> Show on a companion reveals it (its name on the players' party row) and marks it seen
// - GURPS at 0 HP: Reeling to the players, "Reeling · HT each turn" to the GM, no dropped jot; at -5xHP the jot is offered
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
const PARTY = ['Characters/PCs/Ada Moss.md', 'Characters/PCs/Ben Hart.md'];
const GURPS_PARTY = ['Characters/PCs/Corin Ash.md', 'Characters/PCs/Lysa Venn.md'];
const IMP = 'Creatures/Rime Imp.md';
const WYRM = 'Creatures/Glacier Wyrm.md';
const GILT = 'Characters/NPCs/Masked Gilt.md';
const ABBOT = 'Characters/NPCs/Hidden Abbot.md';
const LUCAN = 'Characters/NPCs/Lucan Grey.md';
const q = (v) => JSON.stringify(v);

const made = [];
const servers = [];
after(async () => {
  for (const t of servers) { try { await t.close(); } catch { /* closed already */ } }
  for (const d of made) { try { d(); } catch { /* gone */ } }
});

async function serve({ fixture = null, session = 'Session 03 - Next', party = PARTY, beat = 0, edit = null } = {}) {
  let vault;
  if (fixture) {
    vault = copyFixture(fixture);
    made.push(() => removeFixture(vault));
  } else {
    vault = fs.mkdtempSync(path.join(os.tmpdir(), 'rs-fight-pins-'));
    fs.cpSync(PLAYERS, vault, { recursive: true });
    made.push(() => fs.rmSync(vault, { recursive: true, force: true }));
  }
  if (edit) edit(vault);
  const picked = pickSession(listSessions(vault), session, vault);
  assert.ok(picked.session, picked.error);
  const t = createTableServer({ vaultPath: vault, session: picked.session, party, deps: { delayMs: 20, log: () => {} } });
  const port = await listenLocal(t.server, 0);
  servers.push(t);
  const base = `http://127.0.0.1:${port}`;
  const model = (await (await fetch(`${base}/api/model`)).json()).model;
  return { ...t, vault, base, model, key: model.beats[beat].key };
}

const view = async (run) => (await (await fetch(`${run.base}/api/players/view`)).json());
const serverState = async (run) => (await (await fetch(`${run.base}/api/state`)).json()).state;
const until = (page, test, ms) => page.waitFor(`(() => { const p = ${PROBE}; return p && (${test}) && p; })()`, ms);
const settled = (page) => until(page, 'p.saved === "Saved" && p.pending === 0');
async function tap(page, sel) {
  // a hand waits for a box still settling (the details drawing in after a scene is selected) to stop moving
  await page.waitFor(`(() => { const e = document.querySelector(${q(sel)}); if (!e) return false; e.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    const b = e.getBoundingClientRect(); const was = window.__tapAt; window.__tapAt = b.top + ',' + b.left;
    const y = b.top + b.height / 2; return was === window.__tapAt && y < innerHeight && y >= 0; })()`);
  const r = await page.click(sel);
  assert.ok(r.inView && r.hit, `click ${sel}: ${q(r)}`);
}
async function open(page, run, url = '/stage') {
  await page.goto(`${run.base}${url}?probe=1`);
  return until(page, 'p.ready && p.saved === "Saved"');
}
async function viewUntil(run, test, what) {
  const end = Date.now() + 8000;
  let v = null;
  while (Date.now() < end) {
    v = await view(run);
    if (test(v)) return v;
    await new Promise((r) => setTimeout(r, 60));
  }
  assert.fail(`${what}: ${q(v)}`);
}
const act = (page, a) => page.evaluate(`window.StageScenes.act(${q(a)})`);
const rows = (page) => page.evaluate('(window.StagePage.state().fight || { rows: [] }).rows.map((r) => ({ id: r.id, note: r.note, kind: r.kind, name: r.name, in: r.in, seen: r.seen, undetected: r.undetected }))');
const orderNames = async (run) => {
  const p = (await view(run)).panels.find((x) => x.order);
  return p ? p.order.rows.map((r) => r.name) : [];
};
async function select(page, key) {
  await page.evaluate(`window.StageScenes.select(${q(key)})`);
  await page.waitFor('!!document.querySelector("#detail .dhead")');
}

// Session 03's first beat: Gilt and the Imp on the scene, the Abbot hidden, Ada planned, the rest taken out
async function setUp(page, run, extra) {
  await open(page, run);
  const key = run.key;
  await act(page, { type: 'scenePc', key, pc: PARTY[0], on: true });
  for (const n of run.model.scenes.find((x) => x.key === key).people.map((x) => x.note)) {
    if (n !== GILT && n !== IMP && n !== ABBOT) await act(page, { type: 'sceneRemove', key, note: n });
  }
  await act(page, { type: 'sceneHide', key, note: ABBOT, hidden: true });
  for (const a of extra || []) await act(page, a);
  await settled(page);
  return key;
}
async function putUp(page, key) {
  await tap(page, `#scenes [data-go=${q(key)}]`);
  await page.waitFor(`!!document.querySelector('#scenes [data-down=${q(key)}]')`);
  await settled(page);
}
async function fightHere(page, key) {
  await select(page, key);
  await page.waitFor('!!document.querySelector("#dFight")');
  await tap(page, '#dFight');
  await page.waitFor('!!window.StagePage.state().fight');
  await settled(page);
}

describe('undetected foes (#920/#933) on the Stage', { skip: browserSkip() }, () => {
  it('undetected foe stays off the players\' order until switched; several of one thing are each their own switch', async () => {
    const run = await serve();
    await withPage({}, async (page) => {
      const key = await setUp(page, run, [{ type: 'sceneCount', key: run.key, note: IMP, n: 3 }]);
      await putUp(page, key);
      await fightHere(page, key);
      const imps = (await rows(page)).filter((r) => r.note === IMP);
      assert.strictEqual(imps.length, 3, 'three Imp rows');
      assert.strictEqual(new Set(imps.map((r) => r.id)).size, 3, 'each its own row');
      for (const r of imps) assert.ok(await page.evaluate(`!!document.querySelector('select[data-fvis=${q(r.id)}]')`), `${r.id} has its own switch`);
      await viewUntil(run, (v) => v.panels.some((x) => x.order), 'the order is up');
      const before = (await orderNames(run)).length;
      // one Imp undetected, by its own switch: the order has one row fewer, the other two stay
      await page.choose(`select[data-fvis=${q(imps[0].id)}]`, 'undetected');
      await until(page, `p.fight.rows.find((r) => r.id === ${q(imps[0].id)}).undetected === true && p.saved === "Saved" && p.pending === 0`);
      const gone = await orderNames(run);
      assert.strictEqual(gone.length, before - 1, `one row fewer on the players' order: ${q(gone)}`);
      const st = (await page.evaluate('window.StagePage.state().fight.rows')).filter((r) => r.note === IMP);
      assert.deepStrictEqual(st.map((r) => Boolean(r.undetected)), [true, false, false], 'only that one is undetected');
      for (const r of imps.slice(1)) assert.ok(await page.evaluate(`document.querySelector('select[data-fvis=${q(r.id)}]').value !== 'undetected'`));
      // switched back (unnamed, by its word): the order is whole again
      await page.choose(`select[data-fvis=${q(imps[0].id)}]`, 'unnamed');
      await until(page, `p.fight.rows.find((r) => r.id === ${q(imps[0].id)}).undetected === false && p.saved === "Saved" && p.pending === 0`);
      await viewUntil(run, (v) => (v.panels.find((x) => x.order) || { order: { rows: [] } }).order.rows.length === before, 'the order whole again');
      assert.strictEqual((await orderNames(run)).length, before, 'back on the order once switched');
      assert.deepStrictEqual((await page.evaluate(PROBE)).errors || [], []);
    });
  });
});

describe('the second tiger on the Stage (Session 17)', { skip: browserSkip() }, () => {
  // the beat plans the Imp, which is in the cast too: a creature on the scene and among the planned foes is one row
  it('the second tiger: a creature on the scene and among the planned foes makes one row by Fight', async () => {
    const run = await serve();
    assert.ok(run.model.beats[0].foes.some((f) => f.note === IMP), 'the beat plans the Imp');
    await withPage({}, async (page) => {
      const key = await setUp(page, run);
      await putUp(page, key);
      await fightHere(page, key);
      assert.strictEqual((await rows(page)).filter((r) => r.note === IMP).length, 1, 'one Imp row');
      assert.deepStrictEqual((await page.evaluate(PROBE)).errors || [], []);
    });
  });
  it('the second tiger: ... and by + the planned foes', async () => {
    const run = await serve();
    await withPage({}, async (page) => {
      const key = await setUp(page, run);
      await putUp(page, key);
      await fightHere(page, key);
      await page.waitFor('!!document.querySelector("[data-sfplanned]")');
      await tap(page, '[data-sfplanned]');
      await page.waitFor('!document.querySelector("[data-sfplanned]")');
      await settled(page);
      const r = await rows(page);
      assert.ok(r.some((x) => x.note === WYRM), 'the planned foes came');
      assert.strictEqual(r.filter((x) => x.note === IMP).length, 1, 'still one Imp row');
      assert.deepStrictEqual((await page.evaluate(PROBE)).errors || [], []);
    });
  });
});

// a face for the companion, in a copy only (the players fixture's Lucan has none)
function lucanFace(vault) {
  const f = path.join(vault, 'Characters', 'NPCs', 'Lucan Grey.md');
  fs.writeFileSync(f, fs.readFileSync(f, 'utf8').replace('type: npc\n', 'type: npc\nportrait: ada.png\n'));
}

describe('Find -> Show on a companion', { skip: browserSkip() }, () => {
  it('Find -> Show on a companion reveals it and marks it seen', async () => {
    // Show over everything puts up a picture: Lucan gets a face in this copy
    const run = await serve({ edit: lucanFace });
    await withPage({}, async (page) => {
      await open(page, run);
      const key = run.key;
      await tap(page, `#scenes [data-sel=${q(key)}]`);
      await page.waitFor('!!document.querySelector("#detail .dhead")');
      // the companion stands here with the party, and the scene is up: the party row is on the players' screen
      await tap(page, '#dAll');
      await until(page, 'p.details && p.details.crew.length && p.details.crew.every((c) => c.here)');
      assert.ok(await page.evaluate(`document.querySelector('#dCrew [data-crew=${q(LUCAN)}]').classList.contains('on')`), 'All here brought the companion');
      await tap(page, '#dUp');
      await page.waitFor('!!document.querySelector("#dDown")');
      await settled(page);
      const word = async () => {
        const v = await view(run);
        return JSON.stringify(v);
      };
      assert.ok(!/Lucan/.test(await word()), 'the players have not met Lucan');
      assert.ok(!(await serverState(run)).shownEver[LUCAN], 'not seen yet');
      await tap(page, '#findIn');
      await page.type('lucan');
      await page.waitFor(`(${PROBE}).find.q === "lucan" && (${PROBE}).find.busy === false`);
      await tap(page, `#find [data-hit=${q(LUCAN)}] [data-open]`);
      await page.waitFor(`(${PROBE}).find.open && (${PROBE}).find.open.path === ${q(LUCAN)} && (${PROBE}).find.open.loaded`);
      await page.waitFor('(() => { const b = document.getElementById("nvShow"); return !!b && !b.disabled; })()');
      assert.strictEqual(await page.evaluate('document.getElementById("nvShow").textContent'), '⤢ Show over everything');
      await tap(page, '#nvShow');
      await page.waitFor('document.getElementById("nvShow").textContent === "■ Take it down"');
      await settled(page);
      assert.ok((await serverState(run)).shownEver[LUCAN], 'marked seen');
      await viewUntil(run, (v) => /Lucan Grey/.test(JSON.stringify(v)), 'Lucan Grey by name on the players\' screen');
      assert.deepStrictEqual((await page.evaluate(PROBE)).errors || [], []);
    });
  });
});

// GURPS: the road scene of Session 01 - Crates, a Thug joined to the fight (as in the FV pins)
async function gurpsFight(page, run) {
  await open(page, run);
  const key = run.model.beats[1].key;
  await tap(page, `#scenes [data-sel=${q(key)}]`);
  await page.waitFor(`!!document.querySelector("#detail .dhead") && window.StageScenes.selected() === ${q(key)}`);
  await tap(page, `#dCrew [data-crew=${q(GURPS_PARTY[0])}]`);
  await settled(page);
  await tap(page, '#dFight');
  await page.waitFor('!!window.StagePage.state().fight');
  await settled(page);
  await page.waitFor('!!document.querySelector("#fightPane #fightCut")');
  const f = await page.evaluate('window.StagePage.state().fight');
  const thug = await page.evaluate(`window.RunSheetFightMath.blankRow({ id: 'thug', name: 'Thug', in: true, hp: 10, max: 10, addedNew: true, seen: true })`);
  await page.evaluate(`window.StagePage.dispatch(${q({ type: 'fightJoin', fight: f.id, rows: [thug], label: 'Thug' })})`);
  await settled(page);
  return f.id;
}
const jots = (page) => page.evaluate('Array.from(document.querySelectorAll("#fightCut [data-fjot]"), (b) => b.textContent)');
const woundOf = async (run) => {
  const r = (await view(run)).panels.flatMap((p) => (p.order ? p.order.rows : [])).find((x) => x.name === 'Thug');
  return r && r.wound ? r.wound.text : null;
};
const orderRow = (page) => page.evaluate(`(() => { const li = document.querySelector('[data-frow="thug"]'); if (!li) return null;
  const l2 = li.nextElementSibling && li.nextElementSibling.dataset.row2 === 'thug' ? li.nextElementSibling : null;
  return { text: li.textContent + ' ' + (l2 ? l2.textContent : ''), titles: Array.from(li.querySelectorAll('[title]'), (e) => e.getAttribute('title')) }; })()`);

describe('GURPS wounds on the Stage (decided 2026-12-05)', { skip: browserSkip() }, () => {
  it('GURPS 0 HP reads Reeling to the players and Reeling · HT each turn to the GM, with no dropped jot', async () => {
    const run = await serve({ fixture: 'run-sheet-gurps', session: 'Session 01 - Crates', party: GURPS_PARTY, beat: 1 });
    assert.strictEqual(run.model.rules.family, 'gurps');
    await withPage({ width: 1449, height: 900 }, async (page) => {
      const fid = await gurpsFight(page, run);
      assert.ok(!(await orderRow(page)).text.includes('HT each turn'), 'no note while HP is above 0');
      await page.evaluate(`window.StagePage.dispatch(${q({ type: 'hp', fight: fid, row: 'thug', entry: '10' })})`);
      await settled(page);
      await page.waitFor('window.StagePage.state().fight.rows.find((r) => r.id === "thug").hp === 0');
      assert.ok(!(await jots(page)).some((t) => /dropped/.test(t)), `0 HP, still up: ${q(await jots(page))}`);
      const end = Date.now() + 8000;
      while (Date.now() < end && (await woundOf(run)) !== 'Reeling') await new Promise((r) => setTimeout(r, 60));
      assert.strictEqual(await woundOf(run), 'Reeling', 'the players\' screen says Reeling');
      const row = await orderRow(page);
      assert.ok(row, 'the Thug is on the GM\'s order');
      assert.ok(/Reeling · HT each turn/.test(row.text) || row.titles.some((t) => /Reeling · HT each turn/.test(t)), `the GM\'s order says Reeling · HT each turn: ${q(row)}`);
      assert.deepStrictEqual((await page.evaluate(PROBE)).errors || [], []);
      // the players' drawn page says it too, not only their view's data
      await page.goto(`${run.base}/players?probe=1`);
      await page.waitFor('/Reeling/.test(document.body.innerText)');
    });
  });
  it('GURPS -5×HP offers the jot', async () => {
    const run = await serve({ fixture: 'run-sheet-gurps', session: 'Session 01 - Crates', party: GURPS_PARTY, beat: 1 });
    await withPage({ width: 1449, height: 900 }, async (page) => {
      const fid = await gurpsFight(page, run);
      // to -4xHP: still no drop (HT rolls to stay up); then past -5xHP, down by the system's rule
      await page.evaluate(`window.StagePage.dispatch(${q({ type: 'hp', fight: fid, row: 'thug', entry: '50' })})`);
      await settled(page);
      await page.waitFor('window.StagePage.state().fight.rows.find((r) => r.id === "thug").hp === -40');
      assert.ok(!(await jots(page)).some((t) => /dropped/.test(t)), `-4xHP: ${q(await jots(page))}`);
      assert.ok((await orderRow(page)).text.includes('Reeling · HT each turn'), 'the note at -4xHP');
      await page.evaluate(`window.StagePage.dispatch(${q({ type: 'hp', fight: fid, row: 'thug', entry: '10' })})`);
      await settled(page);
      await page.waitFor('window.StagePage.state().fight.rows.find((r) => r.id === "thug").hp === -50');
      await page.waitFor('Array.from(document.querySelectorAll("#fightCut [data-fjot]")).some((b) => /Thug dropped/.test(b.textContent))');
      assert.strictEqual(await woundOf(run), 'Down', 'Down to the players');
      assert.ok(!(await orderRow(page)).text.includes('HT each turn'), 'no note once Down at -5xHP');
      assert.deepStrictEqual((await page.evaluate(PROBE)).errors || [], []);
    });
  });
});

describe('the 0 HP note is GURPS only', { skip: browserSkip() }, () => {
  it('a D&D row at 0 HP carries no "HT each turn" note', async () => {
    const run = await serve();
    await withPage({ width: 1449, height: 900 }, async (page) => {
      const key = await setUp(page, run);
      await putUp(page, key);
      await fightHere(page, key);
      const f = await page.evaluate('window.StagePage.state().fight');
      const thug = await page.evaluate(`window.RunSheetFightMath.blankRow({ id: 'thug', name: 'Thug', in: true, hp: 10, max: 10, addedNew: true, seen: true })`);
      await page.evaluate(`window.StagePage.dispatch(${q({ type: 'fightJoin', fight: f.id, rows: [thug], label: 'Thug' })})`);
      await settled(page);
      await page.evaluate(`window.StagePage.dispatch(${q({ type: 'hp', fight: f.id, row: 'thug', entry: '10' })})`);
      await settled(page);
      await page.waitFor('window.StagePage.state().fight.rows.find((r) => r.id === "thug").hp === 0');
      const row = await orderRow(page);
      assert.ok(row, 'the Thug is on the order');
      assert.ok(!row.text.includes('HT each turn'), `no GURPS note on D&D: ${q(row)}`);
    });
  });
});
