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
      // a drag at the Wide column's edge changes nothing: Back returns to the width it had
      await page.drag(r2.left + 3, r2.top + 200, r2.left - 150, r2.top + 200);
      assert.ok(Math.abs((await box(page, '#right')).width - r2.width) <= 2, 'Wide is not dragged');
      assert.strictEqual(await page.evaluate('JSON.parse(localStorage.getItem("stage:layout")).rw'), Math.round(r1.width));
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
