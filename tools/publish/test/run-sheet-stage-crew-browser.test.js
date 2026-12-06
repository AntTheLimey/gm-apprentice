'use strict';
// The run sheet's left column and the small things kept (one run sheet spec 5.1, 5.4, 5.10; Group 1 #3 #4; Appendix A
// 3.11, 3.12, 3.22, 3.25, 3.29), in a real browser against the real server, by real input only (helpers/cdp.js clicks
// and keys), never dispatchEvent or .click():
// - the crew box: each PC and companion, where they stand (a scene's name, or "on no scene"); a click selects that scene
// - the crew row never moves a PC ticked into a paused fight: a notice says why, the position stays
// - on a session played from the record, "Put them where they were left" per PC, one click each, never automatic: a split
//   party comes back split
// (Find's keys, the note's Connections and last-at, and If you run long: run-sheet-stage-find-browser.test.js)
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
const { makePng } = require('./helpers/make-png');
const RS = require('../lib/run-sheet/web/state');
const FM = require('../lib/run-sheet/web/fight-math');

const PROBE = 'JSON.parse(document.body.dataset.probe || "null")';
const q = (v) => JSON.stringify(v);
const ADA = 'Characters/PCs/Ada Moss.md';
const BEN = 'Characters/PCs/Ben Hart.md';
const LUCAN = 'Characters/NPCs/Lucan Grey.md';
const PELL = 'Characters/PCs/Pell Rowan.md';
const JOSS = 'Characters/PCs/Joss Harker.md';
const MIRREN = 'Characters/PCs/Mirren Fell.md';
const SALT = 'Locations/The Salt Inn.md';
const MARROW = 'Locations/Marrow Market.md';

const made = [];
const servers = [];
after(async () => {
  for (const t of servers) { try { await t.close(); } catch { /* closed already */ } }
  for (const d of made) removeFixture(d);
});

async function start({ record = false, edit } = {}) {
  let t;
  if (record) {
    const vault = copyRecordFixture();
    made.push(vault);
    if (edit) edit(vault);
    const session = pickSession(listSessions(vault), null, vault).session;
    assert.ok(session && session.fromRecord, 'the record gives a session');
    const { file, stateId } = stateFileFor(vault, session);
    t = createTableServer({ vaultPath: vault, session, stateFile: file, stateId, deps: { delayMs: 20, log: () => {} } });
    t.vault = vault;
  } else {
    const vault = copyFixture('run-sheet-app');
    made.push(vault);
    if (edit) edit(vault);
    const picked = pickSession(listSessions(vault), 'Session 02 - The Test', vault);
    assert.ok(picked.session, picked.error);
    t = createTableServer({ vaultPath: vault, session: picked.session, party: [ADA, BEN], deps: { delayMs: 20, log: () => {} } });
    t.vault = vault;
  }
  const port = await listenLocal(t.server, 0);
  servers.push(t);
  const base = `http://127.0.0.1:${port}`;
  const model = (await (await fetch(`${base}/api/model`)).json()).model;
  return { ...t, base, model };
}

const ready = (page) => page.waitFor(`(() => { const p = ${PROBE}; return p && p.ready && p.saved === "Saved" && p; })()`);
const settled = (page) => page.waitFor(`(() => { const p = ${PROBE}; return p && p.saved === "Saved" && p.pending === 0 && p; })()`);
async function open(page, run) {
  await page.goto(`${run.base}/?probe=1`);
  return ready(page);
}
async function tap(page, sel) {
  const r = await page.click(sel);
  assert.ok(r.inView && r.hit, `click ${sel}: ${q(r)}`);
}
const getState = async (run) => (await fetch(`${run.base}/api/state`)).json();
let otherN = 0;
async function fromOther(run, actions) {
  const { stateId, rev } = await getState(run);
  const res = await fetch(`${run.base}/api/actions`, { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ stateId, base: rev, clientId: 'other-tab', actions: actions.map((a) => ({ id: `o-${++otherN}`, ...a })) }) });
  assert.strictEqual(res.status, 200);
  const body = await res.json();
  assert.deepStrictEqual(body.rejected || [], [], 'every set-up action applied');
}
const text = (page, sel) => page.evaluate(`(() => { const e = document.querySelector(${q(sel)}); return e ? e.textContent.replace(/\\s+/g, ' ').trim() : null; })()`);
const crewRow = (note) => `#crew [data-crewpc=${q(note)}]`;

describe('the crew box (spec 5.1, Group 1 #4)', { skip: browserSkip() }, () => {
  it('the crew box shows each PC\'s scene and a click selects it', async () => {
    const run = await start();
    const gate = run.model.beats[0];
    await fromOther(run, [{ type: 'move', pc: ADA, to: { beat: gate.key, spot: null, title: gate.title } }]);
    await withPage({}, async (page) => {
      await open(page, run);
      await page.waitFor(`!!document.querySelector(${q(crewRow(ADA))})`);
      // every PC and companion, with a face (or initials) and where they stand
      const rows = await page.evaluate('Array.from(document.querySelectorAll("#crew [data-crewpc]"), (e) => e.dataset.crewpc)');
      assert.deepStrictEqual(rows, [ADA, BEN, LUCAN]);
      assert.match(await text(page, crewRow(ADA)), /Ada.*The Gate/);
      assert.match(await text(page, crewRow(BEN)), /on no scene/);
      assert.match(await text(page, crewRow(LUCAN)), /companion/);
      // a face, else the initials
      const faces = await page.evaluate('Array.from(document.querySelectorAll("#crew [data-crewpc] .cbf"), (e) => e.tagName === "IMG" ? "img" : e.textContent)');
      assert.deepStrictEqual(faces.map((x) => x === 'img' || /^[A-Z]{2}$/.test(x)), [true, true, true], JSON.stringify(faces));
      assert.ok(faces.includes('BH') || faces[1] === 'img', JSON.stringify(faces));
      assert.strictEqual(await page.evaluate(`!!document.querySelector(${q(`${crewRow(BEN)} [data-crewsel]`)})`), false, 'on no scene: nothing to click');
      // the click selects the scene: its details open, nothing is sent
      const before = (await getState(run)).rev;
      await tap(page, `${crewRow(ADA)} [data-crewsel]`);
      await page.waitFor(`window.StageScenes.selected() === ${q(gate.key)}`);
      assert.strictEqual(await text(page, '#detail .dhead h2'), 'The Gate');
      await settled(page);
      assert.strictEqual((await getState(run)).rev, before, 'selecting sends nothing');
      // no "Put them where they were left" on a session played from a Plan
      assert.strictEqual(await page.evaluate('document.querySelectorAll("#crew [data-crewback]").length'), 0);
      assert.deepStrictEqual((await page.evaluate(PROBE)).errors, []);
    });
  });

  it('a PC in a paused fight is not moved by the crew row', async () => {
    const run = await start();
    const gate = run.model.beats[0];
    await fromOther(run, [{ type: 'move', pc: ADA, to: { beat: gate.key, spot: null, title: gate.title } }]);
    const st0 = await getState(run);
    const b = FM.rowsForFight({ model: run.model, derived: RS.derive(run.model, st0.state), state: st0.state, beatKey: gate.key, idBase: 'pf' });
    assert.ok(b.rows.some((r) => r.kind === 'pc' && r.note === ADA && r.in), 'Ada is ticked into the fight');
    await fromOther(run, [{ id: 'pf-fight', type: 'fightStart', beat: gate.key, title: gate.title, groups: b.groups, rows: b.rows, thresholds: b.thresholds }]);
    const fight = (await getState(run)).state.fight.id;
    await fromOther(run, [{ type: 'fightPause', fight, on: true }]);
    // Ben joins the Gate after the fight started: not in it. The Bell Tower is up too, with nobody there.
    const tower = run.model.beats[1];
    await fromOther(run, [{ type: 'move', pc: BEN, to: { beat: gate.key, spot: null, title: gate.title } },
      { type: 'sceneUp', key: tower.key, made: 'prep', place: tower.place }]);
    const st1 = (await getState(run)).state;
    assert.strictEqual(st1.fight.paused, true);
    assert.ok(!st1.fight.rows.some((r) => r.note === BEN && r.in), 'Ben is not in the fight');
    const adaAt = st1.positions[ADA];
    const notice = `(${PROBE}).notes.some((n) => /^Ada.* is in the fight/.test(n))`;
    const dismiss = async (page) => {
      await tap(page, '#notices [data-ndismiss]');
      await page.waitFor(`!(${notice})`);
    };
    await withPage({ width: 1600, height: 900 }, async (page) => {
      await open(page, run);
      await page.waitFor('!!document.querySelector("#fightStrip")');
      await tap(page, `#scenes [data-sel=${q(gate.key)}]`);
      await page.waitFor('!!document.querySelector("#dCrew")');
      // Ada is here: a click would take her off the scene, out from under the paused fight's order
      await tap(page, `#dCrew [data-crew=${q(ADA)}]`);
      await page.waitFor(notice);
      await settled(page);
      assert.deepStrictEqual((await getState(run)).state.positions[ADA], adaAt);
      await dismiss(page);
      // None with both here: Ada is held (the notice again), Ben, free, comes off the scene
      await tap(page, '#dNone');
      await page.waitFor(notice);
      await settled(page);
      let st = (await getState(run)).state;
      assert.deepStrictEqual(st.positions[ADA], adaAt);
      assert.strictEqual(st.positions[BEN], undefined, 'the free PC moves');
      await dismiss(page);
      // moving her to another scene is refused the same way
      await tap(page, `#scenes [data-sel=${q(tower.key)}]`);
      await page.waitFor(`window.StageScenes.selected() === ${q(tower.key)} && !!document.querySelector("#dCrew")`);
      await tap(page, `#dCrew [data-crew=${q(ADA)}]`);
      await page.waitFor(notice);
      await settled(page);
      st = (await getState(run)).state;
      assert.deepStrictEqual(st.positions[ADA], adaAt);
      assert.ok(st.fight && st.fight.paused, 'the fight is still there, paused');
      assert.deepStrictEqual((await page.evaluate(PROBE)).errors, []);
    });
  });

  // ▶ on a scene that is down puts it up and spends its PC plan (stage-crew.js sayKept): a PC planned there who is in the
  // fight is named in the crew box's notice and stays where they stand; one planned there out of the fight moves. (⤢ Show
  // the place alone used to do this too; it now puts only the place's picture over everything, the prototype's way.)
  it('▶ on a scene down with a fighter planned there says they are in the fight and leaves them', async () => {
    const run = await start({ edit: (vault) => {
      fs.mkdirSync(path.join(vault, '_attachments'), { recursive: true });
      fs.writeFileSync(path.join(vault, '_attachments', 'bell-tower.png'), makePng(8, 8));
      const f = path.join(vault, 'Locations/The Bell Tower Room.md');
      fs.writeFileSync(f, fs.readFileSync(f, 'utf8').replace('type: location\n', 'type: location\nportrait: bell-tower.png\n'));
    } });
    const gate = run.model.beats[0];
    const tower = run.model.beats[1];
    await fromOther(run, [{ type: 'move', pc: ADA, to: { beat: gate.key, spot: null, title: gate.title } }]);
    const st0 = await getState(run);
    const b = FM.rowsForFight({ model: run.model, derived: RS.derive(run.model, st0.state), state: st0.state, beatKey: gate.key, idBase: 'pa' });
    assert.ok(b.rows.some((r) => r.kind === 'pc' && r.note === ADA && r.in), 'Ada is ticked into the fight');
    await fromOther(run, [{ id: 'pa-fight', type: 'fightStart', beat: gate.key, title: gate.title, groups: b.groups, rows: b.rows, thresholds: b.thresholds }]);
    const fight = (await getState(run)).state.fight.id;
    await fromOther(run, [{ type: 'fightPause', fight, on: true }]);
    const st1 = (await getState(run)).state;
    assert.ok(!st1.fight.rows.some((r) => r.note === BEN && r.in), 'Ben is not in the fight');
    assert.ok(!(st1.panels || {})[tower.key], 'the Bell Tower is down');
    const adaAt = st1.positions[ADA];
    const notice = `(${PROBE}).notes.some((n) => /^Ada.* is in the fight: end it or tick them out of it before moving them\\.$/.test(n))`;
    await withPage({ width: 1600, height: 1500 }, async (page) => {
      await open(page, run);
      await page.waitFor('!!document.querySelector("#fightStrip")');
      await tap(page, `#scenes [data-sel=${q(tower.key)}]`);
      await page.waitFor(`window.StageScenes.selected() === ${q(tower.key)} && !!document.querySelector("#dCrew")`);
      // the Bell Tower's picture fills the preview at its own shape once it loads, and the crew row drops ~840px with it:
      // a click aimed before that landed on whatever moved under it (1 run in 15). Aim once the picture is in.
      await page.waitFor('(() => { const i = document.querySelector("#dPrev img.pbg"); return !!(i && i.complete && i.naturalWidth > 0); })()');
      // a scene down: the crew row plans them for it, Ada in the fight and Ben out of it
      await tap(page, `#dCrew [data-crew=${q(ADA)}]`);
      await settled(page);
      await tap(page, `#dCrew [data-crew=${q(BEN)}]`);
      await settled(page);
      let st = (await getState(run)).state;
      assert.deepStrictEqual([...st.scenes[tower.key].pcs].sort(), [ADA, BEN].sort(), 'both planned for the Bell Tower');
      assert.strictEqual(await page.evaluate(`(${PROBE}).notes.some((n) => /in the fight/.test(n))`), false, 'planning says nothing');
      await page.waitFor('!!document.getElementById("dUp")');
      await tap(page, '#dUp');
      await page.waitFor(notice);
      await page.waitFor('!!document.getElementById("dDown")');
      await settled(page);
      st = (await getState(run)).state;
      assert.deepStrictEqual(st.positions[ADA], adaAt, 'Ada stays where she stands');
      assert.strictEqual((st.positions[BEN] || {}).beat, tower.key, 'Ben, out of the fight, goes up with the scene');
      assert.deepStrictEqual(st.scenes[tower.key].pcs, [], 'the plan is spent');
      assert.ok(st.fight && st.fight.paused, 'the fight is still there, paused');
      assert.deepStrictEqual((await page.evaluate(PROBE)).errors, []);
    });
  });

  it('Put them where they were left puts two PCs at two places', async () => {
    // the record: Pell was left at The Salt Inn (his note), Joss at Marrow Market; Mirren and Yarrow nowhere said
    const run = await start({ record: true, edit: (v) => {
      const f = path.join(v, JOSS);
      fs.writeFileSync(f, fs.readFileSync(f, 'utf8').replace('## Current Status\n', '## Current Status\n\n**Location:** [[Marrow Market]]\n'));
    } });
    assert.deepStrictEqual([run.model.record.whereNow.byPc[PELL], run.model.record.whereNow.byPc[JOSS], run.model.record.whereNow.byPc[MIRREN]], [SALT, MARROW, null]);
    await withPage({}, async (page) => {
      await open(page, run);
      await page.waitFor(`!!document.querySelector(${q(`${crewRow(PELL)} [data-crewback]`)})`);
      // never automatic: nobody is placed until the GM says
      assert.deepStrictEqual((await getState(run)).state.positions, {});
      assert.match(await text(page, crewRow(PELL)), /left at The Salt Inn/);
      assert.match(await page.evaluate(`document.querySelector(${q(`${crewRow(PELL)} [data-crewback]`)}).title`), /players' screen/, 'its title says the place goes up');
      assert.strictEqual(await page.evaluate(`!!document.querySelector(${q(`${crewRow(MIRREN)} [data-crewback]`)})`), false, 'no place on record: no button');
      await tap(page, `${crewRow(PELL)} [data-crewback]`);
      await settled(page);
      let st = (await getState(run)).state;
      assert.deepStrictEqual(Object.keys(st.positions), [PELL], 'one click, one PC');
      const pellAt = st.positions[PELL].beat;
      assert.strictEqual(st.scenes[pellAt].made, 'table');
      assert.strictEqual(st.scenes[pellAt].place, SALT);
      await page.waitFor(`!document.querySelector(${q(`${crewRow(PELL)} [data-crewback]`)})`);
      assert.match(await text(page, crewRow(PELL)), /The Salt Inn/);
      await tap(page, `${crewRow(JOSS)} [data-crewback]`);
      await settled(page);
      st = (await getState(run)).state;
      const jossAt = st.positions[JOSS].beat;
      assert.notStrictEqual(jossAt, pellAt, 'a split party comes back split');
      assert.strictEqual(st.scenes[jossAt].place, MARROW);
      assert.strictEqual(st.positions[MIRREN], undefined);
      // both scenes are on the list, made at the table
      const rows = await page.evaluate('Array.from(document.querySelectorAll("#scenes [data-row]"), (e) => e.dataset.row)');
      assert.ok(rows.includes(pellAt) && rows.includes(jossAt), q(rows));
      assert.deepStrictEqual((await page.evaluate(PROBE)).errors, []);
    });
  });
});
