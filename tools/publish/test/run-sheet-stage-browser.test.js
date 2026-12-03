'use strict';
// The Stage's page shell and layout (/stage, Task 9) in a real browser, against the real server, on the three campaign
// shapes: Canticle's (CoC 7e with a Plan: run-sheet-coc), Dead End's (GURPS, no Plan: run-sheet-record) and
// Snowbound's (D&D 5e with a Plan: run-sheet-app). Real input only (helpers/cdp.js: held clicks and mouse drags),
// never dispatchEvent or .click(). What is checked: the page loads and draws its columns and mount points on all three;
// the left column folds to nothing and a floating tab opens it; the divider between the panels and the details drags
// and is remembered; the right column widens by its edge and spreads over the middle with ⟨ Wide; a folded section
// stays folded after a reload; Pinned sits under Find. The browser keeps only layout (one localStorage key).
const { describe, it, after } = require('node:test');
const assert = require('node:assert');
const { createTableServer, listenLocal } = require('../lib/run-sheet/server');
const { listSessions, pickSession, stateFileFor } = require('../lib/run-sheet/sessions');
const { browserSkip } = require('./helpers/browser');
const { withPage } = require('./helpers/cdp');
const { copyFixture, removeFixture } = require('./helpers/systems-fixture');
const { copyRecordFixture } = require('./helpers/record-fixture');

const PROBE = 'JSON.parse(document.body.dataset.probe || "null")';
const VAULTS = {
  canticle: { fixture: 'run-sheet-coc', session: 'Session 01 - Fog Bound', party: ['Characters/PCs/Iris Calder.md', 'Characters/PCs/Jonas Finch.md', 'Characters/PCs/Mabel Quill.md'] },
  snowbound: { fixture: 'run-sheet-app', session: 'Session 02 - The Test', party: ['Characters/PCs/Ada Moss.md', 'Characters/PCs/Ben Hart.md'] },
  deadEnd: { record: true },
};

const made = [];
const servers = [];
after(async () => {
  for (const t of servers) { try { await t.close(); } catch { /* closed already */ } }
  for (const d of made) removeFixture(d);
});

async function start(which) {
  const v = VAULTS[which];
  let t;
  if (v.record) {
    const vault = copyRecordFixture();
    made.push(vault);
    const session = pickSession(listSessions(vault), null, vault).session;
    assert.ok(session && session.fromRecord, 'the record gives a session');
    const { file, stateId } = stateFileFor(vault, session);
    t = createTableServer({ vaultPath: vault, session, stateFile: file, stateId, deps: { delayMs: 20, log: () => {} } });
  } else {
    const vault = copyFixture(v.fixture);
    made.push(vault);
    const picked = pickSession(listSessions(vault), v.session, vault);
    assert.ok(picked.session, picked.error);
    t = createTableServer({ vaultPath: vault, session: picked.session, party: v.party, deps: { delayMs: 20, log: () => {} } });
  }
  const port = await listenLocal(t.server, 0);
  servers.push(t);
  const base = `http://127.0.0.1:${port}`;
  const model = (await (await fetch(`${base}/api/model`)).json()).model;
  return { ...t, base, model };
}

const ready = (page) => page.waitFor(`(() => { const p = ${PROBE}; return p && p.ready && p.saved === "Saved" && p; })()`);
const box = (page, sel) => page.box(sel);
const q = (v) => JSON.stringify(v);
const visible = (page, sel) => page.evaluate(`(() => { const e = document.querySelector(${q(sel)}); if (!e) return false;
  const r = e.getBoundingClientRect(); return getComputedStyle(e).visibility !== 'hidden' && r.width > 0 && r.height > 0; })()`);
const width = (page, sel) => page.evaluate(`document.querySelector(${q(sel)}).getBoundingClientRect().width`);
async function tap(page, sel) {
  const r = await page.click(sel);
  assert.ok(r.inView && r.hit, `click ${sel}: ${q(r)}`);
}
async function open(page, run) {
  await page.goto(`${run.base}/stage?probe=1`);
  return ready(page);
}
// every key this page keeps in the browser: layout only, under one name
const stored = (page) => page.evaluate('Object.keys(localStorage)');

describe('the Stage page and its layout', { skip: browserSkip() }, () => {
  for (const which of ['canticle', 'deadEnd', 'snowbound']) {
    it(`loads on all three fixtures: ${which}`, async () => {
      const run = await start(which);
      await withPage({}, async (page) => {
        const p = await open(page, run);
        assert.deepStrictEqual(p.errors, []);
        assert.strictEqual(p.stateId, (await (await fetch(`${run.base}/api/state`)).json()).stateId);
        const title = await page.evaluate('document.getElementById("ttl").textContent');
        assert.ok(title.includes(run.model.campaign), `title ${title}`);
        for (const sel of ['#left', '#find', '#pins', '#scenes', '#handouts', '#crew', '#stageTop', '#panels', '#split', '#detail', '#right', '#cards', '#noteBar']) {
          assert.ok(await page.evaluate(`!!document.querySelector(${q(sel)})`), `${sel} is there`);
        }
        for (const sel of ['#left', '#stageTop', '#right']) assert.ok(await visible(page, sel), `${sel} shows`);
        // the old run sheet is still the page at /
        const gm = await (await fetch(`${run.base}/`)).text();
        assert.match(gm, /<script src="\/web\/gm\.js"><\/script>/);
      });
    });
  }

  it('folding the left column leaves a tab that opens it', async () => {
    const run = await start('canticle');
    await withPage({}, async (page) => {
      await open(page, run);
      const before = await width(page, '#left');
      assert.ok(before > 200, `left ${before}`);
      assert.strictEqual(await visible(page, '#lunfold'), false);
      await tap(page, '#lfold');
      await page.waitFor('document.getElementById("left").getBoundingClientRect().width < 1');
      assert.ok(await visible(page, '#lunfold'), 'the floating tab shows');
      const tab = await box(page, '#lunfold');
      assert.ok(tab.left <= 1, `the tab sits at the left edge: ${tab.left}`);
      // folded is remembered
      await page.reload();
      await ready(page);
      assert.ok((await width(page, '#left')) < 1, 'still folded after a reload');
      await tap(page, '#lunfold');
      await page.waitFor(`document.getElementById("left").getBoundingClientRect().width > 200`);
      assert.strictEqual(await visible(page, '#lunfold'), false);
      assert.deepStrictEqual(await stored(page), ['stage:layout']);
    });
  });

  it('the divider drags', async () => {
    const run = await start('snowbound');
    await withPage({}, async (page) => {
      await open(page, run);
      const s = await box(page, '#split');
      const d0 = (await box(page, '#detail')).top;
      await page.drag(s.x + s.width / 2, s.y + s.height / 2, s.x + s.width / 2, s.y + s.height / 2 + 120);
      const d1 = (await box(page, '#detail')).top;
      assert.ok(Math.abs(d1 - d0 - 120) <= 4, `the details moved down ${d1 - d0}`);
      await page.reload();
      await ready(page);
      const d2 = (await box(page, '#detail')).top;
      assert.ok(Math.abs(d2 - d1) <= 2, `the divider kept its place: ${d2} vs ${d1}`);
      // dragged far up, it stops short of squashing the panels to nothing
      const s2 = await box(page, '#split');
      await page.drag(s2.x + s2.width / 2, s2.y + s2.height / 2, s2.x + s2.width / 2, 5);
      assert.ok((await box(page, '#stageTop')).height >= 100, 'the panels keep room');
    });
  });

  it('the right column widens and spreads Wide', async () => {
    const run = await start('deadEnd');
    await withPage({}, async (page) => {
      await open(page, run);
      const r0 = await box(page, '#right');
      const g = await box(page, '#rgrip');
      await page.drag(g.x + g.width / 2, g.y + 200, g.x + g.width / 2 - 100, g.y + 200);
      const r1 = await box(page, '#right');
      assert.ok(Math.abs(r1.width - r0.width - 100) <= 4, `widened by ${r1.width - r0.width}`);
      const mid0 = await box(page, '#middle');
      await tap(page, '#rwide');
      await page.waitFor(`document.getElementById("right").getBoundingClientRect().width > ${r1.width + 100}`);
      const r2 = await box(page, '#right');
      const mid1 = await box(page, '#middle');
      assert.ok(r2.left < mid1.right - 100, 'the right column spreads over the middle');
      assert.ok(Math.abs(mid1.width - mid0.width) <= 2, 'the middle keeps its width under it');
      assert.match(await page.evaluate('document.getElementById("rwide").textContent'), /Back/);
      await tap(page, '#rwide');
      await page.waitFor(`Math.abs(document.getElementById("right").getBoundingClientRect().width - ${r1.width}) <= 2`);
      assert.match(await page.evaluate('document.getElementById("rwide").textContent'), /Wide/);
      // the right column folds to nothing too, with its own tab
      await tap(page, '#rfold');
      await page.waitFor('document.getElementById("right").getBoundingClientRect().width < 1');
      assert.ok(await visible(page, '#runfold'));
      await tap(page, '#runfold');
      await page.waitFor('document.getElementById("right").getBoundingClientRect().width > 200');
    });
  });

  it('a folded section stays folded after reload', async () => {
    const run = await start('canticle');
    await withPage({}, async (page) => {
      await open(page, run);
      assert.ok(await page.evaluate('document.querySelector("details[data-sec=scenes]").open'));
      await tap(page, 'details[data-sec=scenes] > summary');
      await page.waitFor('!document.querySelector("details[data-sec=scenes]").open');
      assert.strictEqual(await visible(page, '#scenes'), false);
      await page.reload();
      await ready(page);
      assert.strictEqual(await page.evaluate('document.querySelector("details[data-sec=scenes]").open'), false);
      assert.ok(await page.evaluate('document.querySelector("details[data-sec=crew]").open'), 'the others stay open');
      await tap(page, 'details[data-sec=scenes] > summary');
      await page.reload();
      await ready(page);
      assert.ok(await page.evaluate('document.querySelector("details[data-sec=scenes]").open'));
    });
  });

  it('Pinned sits under Find', async () => {
    const run = await start('snowbound');
    await withPage({}, async (page) => {
      await open(page, run);
      const order = await page.evaluate('Array.from(document.querySelectorAll("#left details.sec"), (d) => d.dataset.sec)');
      assert.deepStrictEqual(order, ['find', 'pins', 'scenes', 'handouts', 'crew']);
      const find = await box(page, 'details[data-sec=find]');
      const pins = await box(page, 'details[data-sec=pins] > summary');
      assert.ok(pins.top >= find.bottom - 1 && pins.top - find.bottom < 40, `Pinned at ${pins.top}, Find ends ${find.bottom}`);
      assert.ok(Math.abs(pins.left - find.left) <= 2);
    });
  });
});

// Fights from a scene (Task 13): the players' fixture's Session 03, whose first beat plans a Glacier Wyrm, a Rime Imp, Ice
// Mephits, Brother Venn and Masked Gilt. The scene is the beat's key; the people are put on it with the scene actions.
describe('fights from a scene', { skip: browserSkip() }, () => {
  const fs = require('node:fs');
  const os = require('node:os');
  const path = require('node:path');
  const FIXTURE = path.join(__dirname, 'fixtures', 'run-sheet-players');
  const PARTY = ['Characters/PCs/Ada Moss.md', 'Characters/PCs/Ben Hart.md'];
  const [ADA, BEN] = PARTY;
  const GILT = 'Characters/NPCs/Masked Gilt.md';
  const IMP = 'Creatures/Rime Imp.md';
  const WYRM = 'Creatures/Glacier Wyrm.md';
  const ABBOT = 'Characters/NPCs/Hidden Abbot.md';

  const mine = [];
  after(() => { for (const d of mine) fs.rmSync(d, { recursive: true, force: true }); });
  async function startPlayers() {
    const vault = fs.mkdtempSync(path.join(os.tmpdir(), 'rs-stagefight-'));
    mine.push(vault);
    fs.cpSync(FIXTURE, vault, { recursive: true });
    const picked = pickSession(listSessions(vault), 'Session 03 - Next', vault);
    assert.ok(picked.session, picked.error);
    const t = createTableServer({ vaultPath: vault, session: picked.session, party: PARTY, deps: { delayMs: 20, log: () => {} } });
    const port = await listenLocal(t.server, 0);
    servers.push(t);
    const base = `http://127.0.0.1:${port}`;
    const model = (await (await fetch(`${base}/api/model`)).json()).model;
    return { ...t, base, model, key: model.beats[0].key };
  }
  const act = (page, a) => page.evaluate(`window.StagePage.dispatch(${q(a)})`);
  const rows = (page) => page.evaluate('(window.StagePage.state().fight || { rows: [] }).rows.map((r) => ({ note: r.note, kind: r.kind, name: r.name, copy: r.copy, in: r.in }))');
  const settled = (page) => page.waitFor(`(() => { const p = ${PROBE}; return p && p.saved === "Saved" && p.pending === 0 && p; })()`);
  async function setUp(page, run, extra) {
    await open(page, run);
    const key = run.key;
    for (const note of run.model.cast.map((c) => c.note)) assert.ok(note);
    await act(page, { type: 'scenePc', key, pc: ADA, on: true });
    await act(page, { type: 'sceneAdd', key, note: GILT, kind: 'person' });
    await act(page, { type: 'sceneAdd', key, note: IMP, kind: 'person' });
    await act(page, { type: 'sceneAdd', key, note: ABBOT, kind: 'person' });
    await act(page, { type: 'sceneHide', key, note: ABBOT, hidden: true });
    for (const a of extra || []) await act(page, a);
    await settled(page);
    return key;
  }

  it('Fight on a scene takes exactly its PCs and shown people', async () => {
    const run = await startPlayers();
    for (const n of [GILT, IMP, ABBOT, WYRM]) assert.ok(run.model.cast.some((c) => c.note === n), `${n} is in the cast`);
    await withPage({}, async (page) => {
      const key = await setUp(page, run);
      assert.strictEqual(await page.evaluate(`window.StageFight.start(${q(key)})`), true);
      await settled(page);
      const r = await rows(page);
      const on = r.filter((x) => x.in).map((x) => x.note).sort();
      assert.deepStrictEqual(on, [GILT, IMP, ADA].sort(), `ticked in: ${q(on)}`);
      assert.ok(r.every((x) => x.note !== ABBOT), 'the hidden one stays out');
      assert.ok(r.every((x) => x.note !== WYRM), 'no planned foe came along');
      assert.strictEqual(r.find((x) => x.note === BEN).in, false, 'Ben is not on the scene');
      assert.deepStrictEqual((await page.evaluate(PROBE)).errors, []);
    });
  });

  it('the beat\'s planned foes are offered, not added', async () => {
    const run = await startPlayers();
    await withPage({}, async (page) => {
      const key = await setUp(page, run);
      await page.evaluate(`window.StageFight.start(${q(key)})`);
      await settled(page);
      assert.ok((await rows(page)).every((x) => x.note !== WYRM), 'not added');
      await page.waitFor('!!document.querySelector("[data-sfplanned]")');
      assert.match(await page.evaluate('document.querySelector("[data-sfplanned]").textContent'), /\+ the planned foes \(\d+\)/);
      await tap(page, '[data-sfplanned]');
      await page.waitFor(`window.StagePage.state().fight.rows.some((r) => r.note === ${q(WYRM)})`);
      await settled(page);
      assert.strictEqual(await page.evaluate('!!document.querySelector("[data-sfplanned]")'), false, 'the offer is spent');
      const r = await rows(page);
      assert.strictEqual(r.filter((x) => x.note === IMP).length, 1, 'the imp already there is not made twice');
      assert.ok(r.some((x) => x.note === ADA && x.kind === 'pc'));
      assert.deepStrictEqual((await page.evaluate(PROBE)).errors, []);
    });
  });

  it('a face ×2 on a panel joins as two rows', async () => {
    const run = await startPlayers();
    await withPage({}, async (page) => {
      const key = await setUp(page, run, [{ type: 'sceneCount', key: run.key, note: GILT, n: 2 }]);
      await page.evaluate(`window.StageFight.start(${q(key)})`);
      await settled(page);
      const gilts = (await rows(page)).filter((x) => x.note === GILT);
      assert.deepStrictEqual(gilts.map((x) => x.copy), [1, 2]);
      assert.ok(gilts.every((x) => x.in));
    });
  });

  it('made-up people join as blank rows by name', async () => {
    const run = await startPlayers();
    await withPage({}, async (page) => {
      const key = await setUp(page, run, [{ type: 'sceneAdd', key: run.key, note: 'new:Tollman', kind: 'person' }, { type: 'sceneAdd', key: run.key, note: 'new:Ferryman', kind: 'person' }, { type: 'sceneCount', key: run.key, note: 'new:Tollman', n: 2 }]);
      await page.evaluate(`window.StageFight.start(${q(key)})`);
      await settled(page);
      const blanks = (await rows(page)).filter((x) => !x.note && x.kind === 'foe');
      assert.deepStrictEqual(blanks.map((x) => x.name).sort(), ['Ferryman', 'Tollman 1', 'Tollman 2']);
      assert.ok(blanks.every((x) => x.in));
    });
  });
});
