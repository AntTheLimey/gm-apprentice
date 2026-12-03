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
const fs = require('node:fs');
const path = require('node:path');
const { createTableServer, listenLocal } = require('../lib/run-sheet/server');
const { listSessions, pickSession, stateFileFor } = require('../lib/run-sheet/sessions');
const { browserSkip } = require('./helpers/browser');
const { withPage } = require('./helpers/cdp');
const { copyFixture, removeFixture } = require('./helpers/systems-fixture');
const { copyRecordFixture } = require('./helpers/record-fixture');
const RS = require('../lib/run-sheet/web/state');
const FM = require('../lib/run-sheet/web/fight-math');
const { makePng } = require('./helpers/make-png');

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

async function start(which, { edit } = {}) {
  const v = VAULTS[which];
  let t;
  if (v.record) {
    const vault = copyRecordFixture();
    made.push(vault);
    if (edit) edit(vault);
    const session = pickSession(listSessions(vault), null, vault).session;
    assert.ok(session && session.fromRecord, 'the record gives a session');
    const { file, stateId } = stateFileFor(vault, session);
    t = createTableServer({ vaultPath: vault, session, stateFile: file, stateId, deps: { delayMs: 20, log: () => {} } });
  } else {
    const vault = copyFixture(v.fixture);
    made.push(vault);
    if (edit) edit(vault);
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
      // its content is hidden (a closed details keeps a box for it, so the box's size says nothing)
      assert.strictEqual(await page.evaluate('document.getElementById("scenes").checkVisibility()'), false);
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

const post = async (run, url, body) => (await fetch(`${run.base}${url}`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: run.base }, body: JSON.stringify(body) })).json();
const getState = async (run) => (await fetch(`${run.base}/api/state`)).json();

describe('Preview, the mirror of the players\' screen', { skip: browserSkip() }, () => {
  it('Preview is closed until pressed, floats, drags by its bar, resizes, remembers', async () => {
    const run = await start('snowbound');
    await withPage({}, async (page) => {
      await open(page, run);
      assert.strictEqual(await visible(page, '#preview'), false, 'closed at first');
      assert.strictEqual(await page.evaluate('document.querySelectorAll("iframe").length === 0 || !document.querySelector("iframe").getAttribute("src")'), true, 'nothing loaded while closed');
      await tap(page, '#previewBtn');
      await page.waitFor(`(() => { const e = document.getElementById("preview"); return e && !e.hidden; })()`);
      assert.strictEqual(await page.evaluate('getComputedStyle(document.getElementById("preview")).position'), 'fixed');
      // it is the real players' page, framed
      await page.waitFor(`(() => { const f = document.querySelector("#preview iframe"); try { return f.contentDocument && f.contentDocument.title && f.contentDocument.body.children.length > 0; } catch (e) { return false; } })()`);
      assert.strictEqual(await page.evaluate('document.querySelector("#preview iframe").getAttribute("src")'), '/players');
      // drag by the bar
      const b0 = await box(page, '#pvbar');
      await page.drag(b0.x + 60, b0.y + b0.height / 2, b0.x - 140, b0.y + 160);
      const b1 = await box(page, '#preview');
      assert.ok(Math.abs(b1.left - (b0.left - 200)) <= 3, `moved left by 200: ${b0.left} -> ${b1.left}`);
      assert.ok(b1.top > b0.top + 100, `moved down: ${b0.top} -> ${b1.top}`);
      // resize from the corner
      const g = await box(page, '#pvgrip');
      await page.drag(g.x + g.width / 2, g.y + g.height / 2, g.x + g.width / 2 + 120, g.y + g.height / 2 + 60);
      const b2 = await box(page, '#preview');
      assert.ok(Math.abs(b2.width - b1.width - 120) <= 3, `wider by ${b2.width - b1.width}`);
      assert.ok(Math.abs(b2.left - b1.left) <= 1, 'the corner grows it, the top left stays');
      const shape = await page.evaluate('(() => { const v = document.getElementById("pvview").getBoundingClientRect(); return v.width / v.height; })()');
      assert.ok(Math.abs(shape - 16 / 9) < 0.03, `the screen keeps its shape: ${shape}`);
      // remembered in the layout key, which stays the page's only key
      assert.deepStrictEqual(await stored(page), ['stage:layout']);
      const kept = await page.evaluate('JSON.parse(localStorage.getItem("stage:layout")).preview');
      assert.ok(Math.abs(kept.x - b2.left) <= 1 && Math.abs(kept.y - b2.top) <= 1 && Math.abs(kept.w - b2.width) <= 1, JSON.stringify(kept));
      // close, reload: still closed; pressed again it comes back where it was and as big
      await tap(page, '#pvclose');
      await page.waitFor('document.getElementById("preview").hidden');
      await page.reload();
      await ready(page);
      assert.strictEqual(await visible(page, '#preview'), false);
      await tap(page, '#previewBtn');
      await page.waitFor('!document.getElementById("preview").hidden');
      const b3 = await box(page, '#preview');
      assert.ok(Math.abs(b3.left - b2.left) <= 1 && Math.abs(b3.top - b2.top) <= 1 && Math.abs(b3.width - b2.width) <= 1, `remembered ${q(b2)} vs ${q(b3)}`);
      // the layout's own keys were not lost by saving the preview's
      await tap(page, '#lfold');
      assert.ok((await page.evaluate('JSON.parse(localStorage.getItem("stage:layout"))')).preview, 'the preview survives a layout save');
      assert.deepStrictEqual((await open(page, run)).errors, []);
    });
  });

  it('it shows the turn order when a fight runs', async () => {
    const run = await start('snowbound');
    const model = run.model;
    const st0 = await getState(run);
    const derived = RS.derive(model, st0.state);
    const beat = model.beats.find((b) => (b.foes || []).length && FM.rowsForFight({ model, derived, state: st0.state, beatKey: b.key, idBase: 'fb' }).rows.some((r) => r.kind === 'foe'));
    assert.ok(beat, 'a beat with foes');
    const b = FM.rowsForFight({ model, derived, state: st0.state, beatKey: beat.key, idBase: 'fb' });
    let seq = 0;
    const act = (a) => ({ id: `pv-${++seq}`, ...a });
    const send = async (actions) => post(run, '/api/actions', { stateId: st0.stateId, base: (await getState(run)).rev, actions });
    await send([act({ type: 'move', pc: run.party ? run.party[0] : VAULTS.snowbound.party[0], to: { beat: beat.key, spot: null, title: beat.title } }),
      act({ type: 'fightStart', beat: beat.key, title: beat.title, groups: b.groups, rows: b.rows, thresholds: b.thresholds })]);
    let st = await getState(run);
    const fightId = st.state.fight.id;
    const values = {};
    st.state.fight.rows.forEach((r, i) => { values[r.id] = 20 - i; });
    await send([act({ type: 'rollInit', fight: fightId, values }), act({ type: 'fightSort', fight: fightId })]);
    await send([act({ type: 'fightNext', fight: fightId, from: null, round: 0 })]);
    st = await getState(run);
    assert.ok(st.state.fight.started, 'the fight runs');
    await withPage({ width: 1600, height: 900 }, async (page) => {
      await open(page, run);
      await tap(page, '#previewBtn');
      await page.waitFor(`(() => { try { return document.querySelector("#preview iframe").contentDocument.querySelectorAll(".panel .ord .row").length > 1; } catch (e) { return false; } })()`);
      const text = await page.evaluate('document.querySelector("#preview iframe").contentDocument.body.innerText');
      assert.match(text, /Round\s*1/i);
    });
  });
});

describe('Read mode', { skip: browserSkip() }, () => {
  const shown = (page) => page.evaluate('Array.from(document.querySelectorAll("#read .readbody section"), (s) => !s.hidden)');
  const headed = (page) => page.evaluate('(() => { const s = Array.from(document.querySelectorAll("#read .readbody section")).find((x) => !x.hidden); return s ? s.querySelector("h2").textContent : null; })()');

  it('Read shows one section at a time with a sidebar; a hub\'s places are sub-sections; Next/Previous', async () => {
    const run = await start('snowbound');
    await withPage({}, async (page) => {
      await open(page, run);
      assert.strictEqual(await visible(page, '#read'), false, 'Table mode first');
      await tap(page, '#mRead');
      await page.waitFor('document.getElementById("read") && !document.getElementById("read").hidden');
      assert.strictEqual(await visible(page, '#grid'), false, 'the columns step aside');
      const secs = await shown(page);
      assert.ok(secs.length >= 3);
      assert.strictEqual(secs.filter(Boolean).length, 1, 'one section at a time');
      assert.strictEqual(await headed(page), 'The Brief');
      const hub = run.model.beats.find((b) => (b.spots || []).length > 1);
      assert.ok(hub, 'the fixture has a hub');
      // the sidebar lists every beat; the hub's places hang under it
      const toc = await page.evaluate('Array.from(document.querySelectorAll("#read .toc button"), (b) => [b.className, b.textContent])');
      for (const b of run.model.beats) assert.ok(toc.some(([c, t]) => c === 'h2' && t === b.title), `${b.title} in the sidebar`);
      const hubAt = toc.findIndex(([c, t]) => c === 'h2' && t === hub.title);
      assert.strictEqual(toc.slice(hubAt + 1, hubAt + 1 + hub.spots.length).filter(([c]) => c === 'h3').length, hub.spots.length, 'its places are sub-sections');
      // Next and Previous
      assert.strictEqual(await page.evaluate('document.getElementById("rdPrev").disabled'), true);
      await tap(page, '#rdNext');
      assert.strictEqual(await headed(page), run.model.beats[0].title);
      await tap(page, '#rdPrev');
      assert.strictEqual(await headed(page), 'The Brief');
      // the sidebar jumps; a place opens its beat and scrolls to the place
      const place = await page.evaluate(`(() => { const b = Array.from(document.querySelectorAll("#read .toc button.h3"))[0]; return b.dataset.sub; })()`);
      await tap(page, `#read .toc button[data-sub="${place}"]`);
      assert.strictEqual(await headed(page), hub.title);
      assert.strictEqual((await shown(page)).filter(Boolean).length, 1);
      assert.ok(await visible(page, `#rd-${place}`), 'the place heading is in view');
      // the last section: Next is off
      await tap(page, `#read .toc button.h2:last-of-type`);
      assert.strictEqual(await page.evaluate('document.getElementById("rdNext").disabled'), true);
      // back to the Table
      await tap(page, '#mTable');
      assert.ok(await visible(page, '#grid'));
      assert.strictEqual(await visible(page, '#read'), false);
      assert.deepStrictEqual((await ready(page)).errors, []);
    });
  });

  it('Read shows the beat\'s fields on a Plan, and the record where there is no Plan', async () => {
    const withPlan = await start('canticle');
    await withPage({}, async (page) => {
      await open(page, withPlan);
      await tap(page, '#mRead');
      await page.waitFor('document.getElementById("read") && !document.getElementById("read").hidden');
      assert.strictEqual(await page.evaluate('document.querySelector("#read .lab").textContent.includes("from the Plan")'), true);
    });
    const dead = await start('deadEnd');
    await withPage({}, async (page) => {
      await open(page, dead);
      await tap(page, '#mRead');
      await page.waitFor('document.getElementById("read") && !document.getElementById("read").hidden');
      const p = await ready(page);
      assert.strictEqual(p.read.record, true);
      assert.ok(p.read.sections >= 1);
      assert.strictEqual(p.read.shown, 1);
      assert.strictEqual(await page.evaluate('document.querySelector("#read .lab").textContent.includes("no Plan")'), true);
      assert.deepStrictEqual(p.errors, []);
    });
  });

  it('Read pictures are capped', async () => {
    const run = await start('snowbound');
    await withPage({}, async (page) => {
      await open(page, run);
      await tap(page, '#mRead');
      await page.waitFor('document.getElementById("read") && !document.getElementById("read").hidden');
      const svg = `data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="1200"><rect width="1200" height="1200" fill="red"/></svg>')}`;
      const h = await page.evaluate(`(() => { const s = document.querySelector("#read .readbody section:not([hidden])"); const i = document.createElement("img"); i.src = ${q(svg)}; s.appendChild(i); return new Promise((ok) => { i.onload = () => ok(i.getBoundingClientRect().height); }); })()`);
      assert.ok(h > 0 && h <= 260, `a tall picture is ${h}px`);
    });
  });
});

// The Scenes list (Task 10): choosing a scene shows the players nothing; only ▶ does, and ■ takes it down to come back
// as it was. A hub beat folds to "n up"; + on a place makes a scene made at the table; ✎ renames it.
describe('the Stage scenes list', { skip: browserSkip() }, () => {
  const S = `(${PROBE}).scenes`;
  const server = async (run) => (await (await fetch(`${run.base}/api/state`)).json()).state;
  const settled = (page) => page.waitFor(`(() => { const p = ${PROBE}; return p && p.pending === 0 && p.saved === "Saved"; })()`);
  const upOn = (st, key) => !!(st.panels && st.panels[key] && st.panels[key].open === true);
  const rowText = (page, key) => page.evaluate(`(document.querySelector('[data-row=${q(key)}]') || {}).textContent || null`);

  it('clicking a scene opens its details and shows players nothing', async () => {
    const run = await start('canticle');
    const first = run.model.scenes[0];
    await withPage({}, async (page) => {
      const p0 = await open(page, run);
      await tap(page, `[data-sel=${q(first.key)}]`);
      await page.waitFor(`${S}.sel === ${q(first.key)}`);
      const p = await page.evaluate(PROBE);
      assert.strictEqual(p.pending, 0, 'nothing sent');
      assert.strictEqual(p.rev, p0.rev);
      assert.deepStrictEqual(p.errors, []);
      const st = await server(run);
      assert.ok(!upOn(st, first.key), 'not up');
      assert.match(await page.evaluate('document.getElementById("detnote").textContent'), /not shown yet/);
      assert.ok(await page.evaluate(`document.querySelector('[data-row=${q(first.key)}]').classList.contains('sel')`));
      assert.ok(await page.evaluate(`document.getElementById("detail").textContent.includes(${q(first.name)})`), 'its details open');
    });
  });

  it('▶ puts it up with its package; ■ takes it down; back up as it was', async () => {
    const run = await start('canticle');
    const sc = run.model.scenes.find((x) => x.people.length >= 2);
    const people = sc.people.map((x) => x.note).filter(Boolean);
    await withPage({}, async (page) => {
      await open(page, run);
      await tap(page, `[data-go=${q(sc.key)}]`);
      await page.waitFor(`!!document.querySelector('[data-down=${q(sc.key)}]')`);
      assert.ok(!(await page.evaluate(`!!document.querySelector('[data-go=${q(sc.key)}]')`)), '▶ became ■');
      await settled(page);
      let st = await server(run);
      assert.ok(upOn(st, sc.key));
      assert.deepStrictEqual([...st.panels[sc.key].people].sort(), [...people].sort(), 'its people are on the panel');
      assert.ok(await page.evaluate(`document.querySelector('[data-row=${q(sc.key)}]').classList.contains('up')`), 'the dot says up');
      await tap(page, `[data-down=${q(sc.key)}]`);
      await page.waitFor(`!!document.querySelector('[data-go=${q(sc.key)}]')`);
      await settled(page);
      st = await server(run);
      assert.ok(!upOn(st, sc.key), 'down');
      assert.deepStrictEqual([...st.scenes[sc.key].people].sort(), [...people].sort(), 'kept for next time');
      await tap(page, `[data-go=${q(sc.key)}]`);
      await page.waitFor(`!!document.querySelector('[data-down=${q(sc.key)}]')`);
      await settled(page);
      st = await server(run);
      assert.deepStrictEqual([...st.panels[sc.key].people].sort(), [...people].sort(), 'back as it was');
      assert.deepStrictEqual((await page.evaluate(PROBE)).errors, []);
    });
  });

  it('▶ keeps a scene note\'s hidden people off the panel, still in the scene', async () => {
    const run = await start('snowbound', { edit: (vault) => {
      const f = path.join(vault, 'Chapters/Chapter 1/Scenes/The Bell Tower.md');
      fs.writeFileSync(f, fs.readFileSync(f, 'utf8').replace('entities: ["[[Brother Ash]]"]', 'entities: ["[[Brother Ash]]"]\nhidden: ["[[Brother Ash]]"]'));
    } });
    const sc = run.model.scenes.find((x) => x.sceneNote && x.sceneNote.endsWith('The Bell Tower.md'));
    const ash = 'Characters/NPCs/Brother Ash.md';
    assert.deepStrictEqual(sc.hidden, [ash], 'the model reads hidden');
    await withPage({}, async (page) => {
      await open(page, run);
      await tap(page, `[data-go=${q(sc.key)}]`);
      await page.waitFor(`!!document.querySelector('[data-down=${q(sc.key)}]')`);
      await settled(page);
      const st = await server(run);
      assert.ok(!st.panels[sc.key].people.includes(ash), 'hidden is not shown');
      assert.ok(st.panels[sc.key].people.includes('Characters/NPCs/Sister Fen.md'), 'the others are');
      assert.deepStrictEqual(st.scenes[sc.key].hidden, [ash]);
      assert.ok(st.scenes[sc.key].people.includes(ash), 'still in the scene');
    });
  });

  it('a hub beat folds and shows n up', async () => {
    const run = await start('snowbound');
    const spots = run.model.scenes.filter((x) => x.hub);
    assert.ok(spots.length > 1, 'the fixture has a hub');
    const hub = spots[0].hub;
    await withPage({}, async (page) => {
      await open(page, run);
      for (const sp of spots) assert.ok(await visible(page, `[data-row=${q(sp.key)}]`), `${sp.name} shows under its beat`);
      await tap(page, `[data-go=${q(spots[0].key)}]`);
      await page.waitFor(`!!document.querySelector('[data-down=${q(spots[0].key)}]')`);
      await tap(page, `[data-hub=${q(hub)}]`);
      await page.waitFor(`document.querySelector('[data-hub=${q(hub)}]').getAttribute('aria-expanded') === 'false'`);
      for (const sp of spots) assert.strictEqual(await visible(page, `[data-row=${q(sp.key)}]`), false);
      assert.match(await page.evaluate(`document.querySelector('[data-hub=${q(hub)}]').textContent`), /1 up/);
      await tap(page, `[data-hub=${q(hub)}]`);
      await page.waitFor(`document.querySelector('[data-hub=${q(hub)}]').getAttribute('aria-expanded') === 'true'`);
      assert.ok(await visible(page, `[data-row=${q(spots[1].key)}]`));
      // the beat's own key never stands for one of its places
      assert.strictEqual(await page.evaluate(`!!document.querySelector('[data-row=${q(hub)}]')`), false);
    });
  });

  it('+ on a place makes a scene made at the table, selected', async () => {
    const run = await start('canticle');
    const place = Object.keys(run.model.placeKeys)[0];
    const name = place.split('/').pop().replace(/\.md$/, '');
    await withPage({}, async (page) => {
      await open(page, run);
      await page.choose('#sceneNew', name);
      assert.strictEqual((await page.evaluate(PROBE)).scenes.sel, null, 'choosing the place alone makes nothing');
      await tap(page, '#sceneNewGo');
      await page.waitFor(`(() => { const s = ${S}; return s.sel && s.rows.some((r) => r.key === s.sel && r.made === 'table'); })()`);
      const s = (await page.evaluate(PROBE)).scenes;
      const row = s.rows.find((r) => r.key === s.sel);
      assert.strictEqual(row.name, name);
      assert.strictEqual(row.up, false, 'made, not shown');
      assert.match(await page.evaluate('document.getElementById("scenes").textContent'), /Made at the table/);
      await settled(page);
      const st = await server(run);
      assert.strictEqual(st.scenes[s.sel].made, 'table');
      assert.ok(!upOn(st, s.sel));
      // ▶ puts it up at its place
      await tap(page, `[data-go=${q(s.sel)}]`);
      await settled(page);
      assert.ok(upOn(await server(run), s.sel));
    });
  });

  it('rename with ✎, Enter saves, Esc cancels, the list and panel follow', async () => {
    const run = await start('canticle');
    const sc = run.model.scenes[0];
    await withPage({}, async (page) => {
      await open(page, run);
      await tap(page, `[data-go=${q(sc.key)}]`);
      await tap(page, `[data-sel=${q(sc.key)}]`);
      await tap(page, `[data-rename=${q(sc.key)}]`);
      await page.waitFor('document.activeElement && document.activeElement.id === "renameIn"');
      await page.type('Fog on the stair');
      await page.key('Enter');
      await page.waitFor(`((document.querySelector('[data-row=${q(sc.key)}]') || {}).textContent || '').includes('Fog on the stair')`);
      assert.ok(await page.evaluate(`document.querySelector('#panels [data-panel=${q(sc.key)}]').textContent.includes('Fog on the stair')`), 'the panel follows');
      await settled(page);
      assert.strictEqual((await server(run)).scenes[sc.key].name, 'Fog on the stair');
      await tap(page, `[data-rename=${q(sc.key)}]`);
      await page.waitFor('document.activeElement && document.activeElement.id === "renameIn"');
      await page.type('Wrong');
      await page.key('Escape');
      await page.waitFor('!document.getElementById("renameIn")');
      assert.match(await rowText(page, sc.key), /Fog on the stair/);
      assert.doesNotMatch(await rowText(page, sc.key), /Wrong/);
    });
  });

  it("the open scene's panel is tagged; a scene not up says so above the panels", async () => {
    const run = await start('canticle');
    const [a, b] = run.model.scenes;
    await withPage({}, async (page) => {
      await open(page, run);
      await tap(page, `[data-go=${q(a.key)}]`);
      await tap(page, `[data-sel=${q(a.key)}]`);
      await page.waitFor(`!!document.querySelector('#panels [data-panel=${q(a.key)}] .det')`);
      assert.strictEqual(await page.evaluate('document.getElementById("detnote").textContent'), '');
      await tap(page, `[data-sel=${q(b.key)}]`);
      await page.waitFor(`!document.querySelector('#panels .det')`);
      const line = await page.evaluate('document.getElementById("detnote").textContent');
      assert.ok(line.includes(b.name) && /not shown yet/.test(line), line);
    });
  });

  it('Dead End: only made-at-the-table scenes', async () => {
    const run = await start('deadEnd');
    await withPage({}, async (page) => {
      const p = await open(page, run);
      assert.deepStrictEqual(p.errors, []);
      assert.deepStrictEqual(p.scenes.rows.filter((r) => r.made !== 'table'), []);
      assert.match(await page.evaluate('document.getElementById("scenes").textContent'), /Made at the table/);
      const place = Object.keys(run.model.placeKeys || {})[0];
      assert.ok(place, 'the record has places');
      await page.choose('#sceneNew', place.split('/').pop().replace(/\.md$/, ''));
      await tap(page, '#sceneNewGo');
      await page.waitFor(`${S}.rows.length === 1 && ${S}.sel === ${S}.rows[0].key`);
      await tap(page, `[data-go=${q((await page.evaluate(PROBE)).scenes.sel)}]`);
      await settled(page);
      assert.ok(upOn(await server(run), (await page.evaluate(PROBE)).scenes.sel), 'up on the players\' screen');
      assert.deepStrictEqual((await page.evaluate(PROBE)).errors, []);
    });
  });
});

describe('Find, pins, the right column', { skip: browserSkip() }, () => {
  const F = `(${PROBE}).find`;
  const settled = (page) => page.waitFor(`(() => { const p = ${PROBE}; return p && p.pending === 0 && p.saved === "Saved"; })()`);
  const server = async (run) => (await (await fetch(`${run.base}/api/state`)).json()).state;
  const LANTERN = 'Items/Brass Lantern.md';
  const LEDGER = 'Notes/Keeper Ledger.md';
  const COVE_MAP = 'Maps/Cove Chart.md';
  const COVE_PNG = '_attachments/cove.png';
  // a vault note that is not tonight's, a Keeper-only one, and a map with a picture
  const extras = (vault) => {
    const put = (rel, text) => { fs.mkdirSync(path.dirname(path.join(vault, rel)), { recursive: true }); fs.writeFileSync(path.join(vault, rel), text); };
    put(LANTERN, '---\ntype: item\nname: Brass Lantern\n---\n\nA lantern of brass.\n');
    put(LEDGER, '---\ntype: reference\nname: Keeper Ledger\n---\n\nWhat the Keeper knows.\n');
    put(COVE_MAP, '---\ntype: document\ndoc_type: map\nname: Cove Chart\n---\n\n# Cove Chart\n\n![[cove.png]]\n');
    fs.mkdirSync(path.join(vault, '_attachments'), { recursive: true });
    fs.writeFileSync(path.join(vault, COVE_PNG), makePng(8, 8));
  };
  const scene = (run) => run.model.scenes.find((x) => x.people.length >= 2);
  const row = (path_) => `#find [data-hit=${q(path_)}]`;
  async function typeInFind(page, text) {
    await tap(page, '#findIn');
    await page.type(text);
    await page.waitFor(`${F}.q === ${q(text)} && ${F}.busy === false`);
  }
  const nv = (page, id) => page.evaluate(`(document.getElementById(${q(id)}) || {}).textContent || null`);

  it("Find lists tonight's people first, then the vault", async () => {
    const run = await start('canticle', { edit: extras });
    await withPage({}, async (page) => {
      await open(page, run);
      const empty = (await page.evaluate(PROBE)).find;
      assert.ok(empty.rows.length > 0 && empty.rows.every((r) => r.src === 'tonight'), 'nothing typed: tonight\'s people');
      await typeInFind(page, 'a');
      const rows = (await page.evaluate(PROBE)).find.rows;
      const firstVault = rows.findIndex((r) => r.src === 'vault');
      assert.ok(firstVault > 0, `tonight's first: ${q(rows.map((r) => r.src))}`);
      assert.ok(rows.slice(firstVault).every((r) => r.src === 'vault'), 'then only the vault');
      assert.ok(rows.some((r) => r.path === LANTERN && r.src === 'vault'), 'a note from outside tonight is found');
      assert.deepStrictEqual((await page.evaluate(PROBE)).errors, []);
    });
  });

  it('+ becomes − once in the scene, and back', async () => {
    const run = await start('canticle', { edit: extras });
    const sc = scene(run);
    const person = 'Characters/NPCs/Edda Voss.md';
    await withPage({}, async (page) => {
      await open(page, run);
      await tap(page, `[data-sel=${q(sc.key)}]`);
      await typeInFind(page, 'brass');
      await tap(page, `${row(LANTERN)} [data-add]`);
      await page.waitFor(`!!document.querySelector(${q(`${row(LANTERN)} [data-unadd]`)})`);
      await settled(page);
      let st = await server(run);
      assert.ok(st.scenes[sc.key].things.includes(LANTERN), 'a thing goes to the package');
      assert.ok(sc.people.every((x) => st.scenes[sc.key].people.includes(x.note)), 'the prep package was seeded first');
      await tap(page, `${row(LANTERN)} [data-unadd]`);
      await page.waitFor(`!!document.querySelector(${q(`${row(LANTERN)} [data-add]`)})`);
      await settled(page);
      st = await server(run);
      assert.ok(!st.scenes[sc.key].things.includes(LANTERN));
      // a person goes to the roster
      await typeInFind(page, 'edda');
      await tap(page, `${row(person)} [data-add]`);
      await settled(page);
      assert.ok((await server(run)).scenes[sc.key].people.includes(person));
      await page.waitFor(`!!document.querySelector(${q(`${row(person)} [data-unadd]`)})`);
    });
  });

  it('a note opens on the right with Add/Remove, Show/Take it down and Pin/Unpin, each flipping', async () => {
    const run = await start('canticle', { edit: extras });
    const sc = scene(run);
    const person = 'Characters/NPCs/Edda Voss.md';
    await withPage({}, async (page) => {
      await open(page, run);
      await tap(page, `[data-sel=${q(sc.key)}]`);
      await typeInFind(page, 'edda');
      await tap(page, `${row(person)} [data-open]`);
      await page.waitFor(`${F}.open && ${F}.open.path === ${q(person)} && ${F}.open.loaded`);
      assert.ok(await visible(page, '#noteView'), 'the note reads on the right');
      assert.match(await page.evaluate('document.getElementById("noteView").textContent'), /Edda Voss/);
      const scName = run.model.scenes.find((x) => x.key === sc.key).name;
      assert.strictEqual(await nv(page, 'nvAdd'), `+ Add to ${scName}`);
      await tap(page, '#nvAdd');
      await page.waitFor(`document.getElementById("nvAdd").textContent === ${q(`− Remove from ${scName}`)}`);
      await tap(page, '#nvAdd');
      await page.waitFor(`document.getElementById("nvAdd").textContent === ${q(`+ Add to ${scName}`)}`);
      // Show / Take it down
      assert.strictEqual(await nv(page, 'nvShow'), 'Show to table');
      await tap(page, '#nvShow');
      await page.waitFor('document.getElementById("nvShow").textContent === "■ Take it down"');
      await settled(page);
      assert.ok(((await server(run)).panels[sc.key] || {}).people.includes(person), 'on the players\' panel');
      await tap(page, '#nvShow');
      await page.waitFor('document.getElementById("nvShow").textContent === "Show to table"');
      await settled(page);
      assert.ok(!((await server(run)).panels[sc.key] || { people: [] }).people.includes(person));
      // Pin / Unpin, and the Pinned list follows
      assert.strictEqual(await nv(page, 'nvPin'), '☆ Pin for tonight');
      await tap(page, '#nvPin');
      await page.waitFor('document.getElementById("nvPin").textContent === "★ Pinned · Unpin"');
      await settled(page);
      assert.ok((await server(run)).pins.includes(person));
      assert.ok(await page.evaluate(`!!document.querySelector('#pins [data-open=${q(person)}]')`), 'listed under Pinned');
      await tap(page, '#nvPin');
      await page.waitFor('document.getElementById("nvPin").textContent === "☆ Pin for tonight"');
      await settled(page);
      assert.ok(!(await server(run)).pins.includes(person));
      // the way back
      await tap(page, '#nvBack');
      await page.waitFor(`!(${F}.open)`);
      assert.ok(!(await visible(page, '#noteView')));
      assert.deepStrictEqual((await page.evaluate(PROBE)).errors, []);
    });
  });

  it('a picture opens on the right, not "could not be opened"', async () => {
    const run = await start('canticle', { edit: extras });
    await withPage({}, async (page) => {
      await open(page, run);
      await tap(page, `[data-sel=${q(scene(run).key)}]`);
      await typeInFind(page, 'cove');
      const rows = (await page.evaluate(PROBE)).find.rows;
      const pic = rows.find((r) => r.kind === 'Pictures');
      assert.ok(pic, `a picture hit: ${q(rows)}`);
      await tap(page, `${row(pic.path)} [data-open]`);
      await page.waitFor(`${F}.open && ${F}.open.path === ${q(pic.path)} && ${F}.open.loaded`);
      const t = await page.evaluate('document.getElementById("noteView").textContent');
      assert.ok(!/could not be opened/.test(t), t);
      assert.ok(await page.evaluate('(() => { const i = document.querySelector("#noteView img"); return !!i && i.complete && i.naturalWidth > 0; })()'), 'the picture itself');
      assert.ok(await page.evaluate('!!document.getElementById("nvPin")'), 'it pins');
    });
  });

  it('Keeper results are marked and offer no Show', async () => {
    const run = await start('canticle', { edit: extras });
    await withPage({}, async (page) => {
      await open(page, run);
      await tap(page, `[data-sel=${q(scene(run).key)}]`);
      await typeInFind(page, 'ledger');
      const hit = (await page.evaluate(PROBE)).find.rows.find((r) => r.path === LEDGER);
      assert.ok(hit && hit.keeper, 'the row says keeper');
      assert.match(await page.evaluate(`document.querySelector(${q(row(LEDGER))}).textContent`), /KEEPER/);
      await tap(page, `${row(LEDGER)} [data-open]`);
      await page.waitFor(`${F}.open && ${F}.open.path === ${q(LEDGER)} && ${F}.open.loaded`);
      assert.ok(await page.evaluate('!!document.getElementById("nvAdd")'), 'Add to scene is still there');
      assert.ok(await page.evaluate('!document.getElementById("nvShow")'), 'no Show');
      assert.ok(await page.evaluate(`!document.querySelector(${q(`${row(LEDGER)} [data-show]`)})`), 'no Show on the row');
    });
  });

  it('+ (new) adds someone made up at the table', async () => {
    const run = await start('canticle', { edit: extras });
    const sc = scene(run);
    await withPage({}, async (page) => {
      await open(page, run);
      await tap(page, `[data-sel=${q(sc.key)}]`);
      await typeInFind(page, 'Mahouts');
      assert.match(await page.evaluate('document.querySelector("#find [data-new]").textContent'), /Mahouts \(new\)/);
      await tap(page, '#find [data-new]');
      await settled(page);
      assert.ok((await server(run)).scenes[sc.key].people.includes('new:Mahouts'));
      await page.waitFor(`!!document.querySelector('#find [data-unadd="new:Mahouts"]')`);
    });
  });

  it('with no scene chosen, + says so and changes nothing', async () => {
    const run = await start('canticle', { edit: extras });
    await withPage({}, async (page) => {
      await open(page, run);
      await typeInFind(page, 'brass');
      await tap(page, `${row(LANTERN)} [data-add]`);
      await page.waitFor('(document.getElementById("notices").textContent || "").includes("Choose a scene")');
      assert.strictEqual((await page.evaluate(PROBE)).pending, 0);
    });
  });

  it('a note link in Read opens the note on the right, back on Table', async () => {
    const run = await start('canticle', { edit: extras });
    await withPage({}, async (page) => {
      await open(page, run);
      await tap(page, '#mRead');
      // find a section with a note link and go to it by its sidebar button
      const at = await page.evaluate(`(() => { const s = Array.from(document.querySelectorAll('.readbody section')).find((x) => x.querySelector('a[data-note]')); return s ? Number(s.dataset.sec) : -1; })()`);
      assert.ok(at >= 0, 'the Canticle plan links a note somewhere');
      await tap(page, `.toc button.h2[data-sec="${at}"]`);
      const note = await page.evaluate(`(() => { const a = document.querySelector('.readbody section:not([hidden]) a[data-note]'); a.id = 'rdlink'; return a.dataset.note; })()`);
      await tap(page, '#rdlink');
      await page.waitFor(`${F}.open && ${F}.open.path === ${q(note)} && ${F}.open.loaded`);
      assert.strictEqual((await page.evaluate(PROBE)).read.mode, 'table');
      assert.ok(await visible(page, '#noteView'));
    });
  });

  it('Maps and handouts lists them, and Show flips to Take it down', async () => {
    const run = await start('snowbound', { edit: (vault) => {
      fs.mkdirSync(path.join(vault, 'Maps'), { recursive: true });
      fs.mkdirSync(path.join(vault, '_attachments'), { recursive: true });
      fs.writeFileSync(path.join(vault, 'Maps', 'Wolf Trail.md'), '---\ntype: document\ndoc_type: map\nname: Wolf Trail\n---\n\n# Wolf Trail\n\n![[trail.png]]\n');
      fs.writeFileSync(path.join(vault, '_attachments', 'trail.png'), makePng(8, 8));
    } });
    const handout = (run.model.handouts || []).find((h) => h.note);
    const wanted = [...(run.model.showableMaps || []), ...(handout ? [handout.note] : [])];
    assert.ok(wanted.length >= 1, `the model offers something: ${q({ maps: run.model.showableMaps, handouts: run.model.handouts })}`);
    const key = run.model.scenes[0].key;
    await withPage({}, async (page) => {
      await open(page, run);
      await tap(page, `[data-sel=${q(key)}]`);
      for (const p of wanted) assert.ok(await page.evaluate(`!!document.querySelector(${q(`#handouts [data-hit="${p}"]`)})`), `listed: ${p}`);
      const target = wanted[0];
      const btn = `#handouts [data-hit="${target}"] [data-show]`;
      assert.ok(await page.evaluate(`!!document.querySelector(${q(btn)})`), 'it offers Show');
      await tap(page, btn);
      await page.waitFor(`document.querySelector(${q(btn)}).textContent === "■ Take it down"`);
      await settled(page);
      assert.ok(Object.values((await server(run)).panels).some((pn) => pn.backdrop === target || (pn.people || []).includes(target)), 'on a panel');
      await tap(page, btn);
      await page.waitFor(`document.querySelector(${q(btn)}).textContent !== "■ Take it down"`);
    });
  });

  it('the Note line sends a jot', async () => {
    const run = await start('canticle', { edit: extras });
    await withPage({}, async (page) => {
      await open(page, run);
      await tap(page, '#noteIn');
      await page.type('Mabel dropped the key');
      await page.key('Enter');
      await settled(page);
      assert.ok((await server(run)).jots.some((j) => j.text === 'Mabel dropped the key'));
      assert.strictEqual(await page.evaluate('document.getElementById("noteIn").value'), '');
    });
  });
});
