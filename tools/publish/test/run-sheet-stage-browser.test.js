'use strict';
// The Stage's page shell and layout (/stage, Task 9) in a real browser, against the real server, on the three campaign
// shapes: Canticle's (CoC 7e with a Plan: run-sheet-coc), Dead End's (GURPS, no Plan: run-sheet-record) and
// Snowbound's (D&D 5e with a Plan: run-sheet-app). Real input only (helpers/cdp.js: held clicks and mouse drags),
// never dispatchEvent or .click(). What is checked: the page loads and draws its columns and mount points on all three;
// the left column folds to nothing and a floating tab opens it; the divider between the panels and the details drags
// and is remembered; the Reference Panel widens by its edge and spreads over the middle with ⟨ Wide; a folded section
// stays folded after a reload; Pinned sits under Find. The browser keeps layout (one localStorage key) and, once the GM
// picks one, the look (dark by default; light from the top bar's toggle, `stage:theme`).
const { describe, it, after } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { createTableServer, listenLocal } = require('../lib/run-sheet/server');
const { listSessions, pickSession, stateFileFor } = require('../lib/run-sheet/sessions');
const { browserSkip } = require('./helpers/browser');
const { withPage } = require('./helpers/cdp');
const SP = require('./helpers/stage-page');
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
    t.vault = vault; t.party = v.party;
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
// a real click once the target is under its own centre and has stopped moving: on a slow machine a redraw or a layout
// still settling can leave it covered or moving for a moment (macOS CI missed a click so)
// The point is checked once more just before the press: if something covers it then, the press waits for the target again
// rather than land on the cover
async function tap(page, sel) {
  for (let tries = 0; ; tries += 1) {
    await page.evaluate('window.__tapAt = null');
    await page.waitFor(`(() => { const e = document.querySelector(${q(sel)}); if (!e) return false; e.scrollIntoView({ block: 'nearest' });
      const r = e.getBoundingClientRect(); const k = ${q(sel)} + '@' + Math.round(r.x) + ',' + Math.round(r.y); const same = window.__tapAt === k; window.__tapAt = k;
      const t = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2); return same && !!t && (t === e || e.contains(t)); })()`);
    const at = await page.evaluate(`(() => { const e = document.querySelector(${q(sel)}); if (!e) return null; const r = e.getBoundingClientRect();
      const x = r.x + r.width / 2; const y = r.y + r.height / 2; const t = document.elementFromPoint(x, y);
      return { x, y, hit: !!t && (t === e || e.contains(t)), over: t ? t.tagName + (t.id ? '#' + t.id : '') + (t.className ? '.' + t.className : '') : null }; })()`);
    if (at && at.hit) { await page.clickAt(at.x, at.y); return; }
    assert.ok(tries < 10, `click ${sel}: covered at the press ${q(at)}`);
  }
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
        for (const sel of ['#left', '#find', '#pins', '#scenes', '#handouts', '#crew', '#stageTop', '#screen', '#split', '#detail', '#right', '#cards', '#noteBar']) {
          assert.ok(await page.evaluate(`!!document.querySelector(${q(sel)})`), `${sel} is there`);
        }
        for (const sel of ['#left', '#stageTop', '#right']) assert.ok(await visible(page, sel), `${sel} shows`);
        // one run sheet: / serves the Stage's own page, never the old one's script
        const one = await (await fetch(`${run.base}/`)).text();
        assert.match(one, /<script src="\/web\/stage-main\.js"><\/script>/);
        assert.doesNotMatch(one, /\/web\/gm\.js/);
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

  // B5 (back to the prototype): the Stage panel is the divider's height, whatever is up; a drag moves the details with it
  it('the divider drags', async () => {
    const run = await start('snowbound');
    await withPage({}, async (page) => {
      await open(page, run);
      const s = await box(page, '#split');
      const t0 = (await box(page, '#stageTop')).height;
      const d0 = (await box(page, '#detail')).top;
      await page.drag(s.x + s.width / 2, s.y + s.height / 2, s.x + s.width / 2, s.y + s.height / 2 + 120);
      const kept = () => page.evaluate('JSON.parse(localStorage.getItem("stage:layout") || "{}").split');
      const k1 = await kept();
      assert.ok(Math.abs(k1 - t0 - 120) <= 4, `kept where it was let go: ${k1} from ${t0}`);
      const d1 = (await box(page, '#detail')).top;
      assert.ok(Math.abs(d1 - d0 - 120) <= 4, `the details move down with it (${d1} vs ${d0})`);
      assert.ok(Math.abs((await box(page, '#stageTop')).height - k1) <= 1, 'the Stage panel is the divider\'s height');
      await page.reload();
      await ready(page);
      assert.strictEqual(await kept(), k1, 'the divider kept its place');
      assert.ok(Math.abs((await box(page, '#stageTop')).height - k1) <= 1, 'the Stage panel\'s height after a reload');
      // dragged far up, it stops short of squashing the panels to nothing
      const s2 = await box(page, '#split');
      await page.drag(s2.x + s2.width / 2, s2.y + s2.height / 2, s2.x + s2.width / 2, 5);
      assert.ok((await kept()) >= 100, 'the panels keep room');
    });
  });

  it('the Reference Panel widens and spreads Wide', async () => {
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

  // the Scenes section's fold, as the browser has kept it (true: kept folded)
  const shutSaved = (on) => `(() => { try { const s = (JSON.parse(localStorage.getItem('stage:layout') || '{}').shut || []).includes('scenes'); return s === ${on}; } catch (e) { return false; } })()`;
  it('a folded section stays folded after reload', async () => {
    const run = await start('canticle');
    await withPage({}, async (page) => {
      await open(page, run);
      assert.ok(await page.evaluate('document.querySelector("details[data-sec=scenes]").open'));
      await tap(page, 'details[data-sec=scenes] > summary');
      await page.waitFor('!document.querySelector("details[data-sec=scenes]").open');
      await page.waitFor('(JSON.parse(localStorage.getItem("stage:layout") || "{}").shut || []).includes("scenes")');
      // its content is hidden (a closed details keeps a box for it, so the box's size says nothing)
      assert.strictEqual(await page.evaluate('document.getElementById("scenes").checkVisibility()'), false);
      // the save rides the details' toggle event, a task after the click: the reload waits for it, as no hand can beat it
      await page.waitFor(shutSaved(true));
      await page.reload();
      await ready(page);
      assert.strictEqual(await page.evaluate('document.querySelector("details[data-sec=scenes]").open'), false);
      assert.ok(await page.evaluate('document.querySelector("details[data-sec=crew]").open'), 'the others stay open');
      await tap(page, 'details[data-sec=scenes] > summary');
      await page.waitFor(shutSaved(false));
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
      // one run sheet Task 8 (spec 5.1): a Plan session ends the column with Threads, folded to one line
      assert.deepStrictEqual(order, ['find', 'pins', 'scenes', 'handouts', 'crew', 'threads']);
      const find = await box(page, 'details[data-sec=find]');
      const pins = await box(page, 'details[data-sec=pins] > summary');
      assert.ok(pins.top >= find.bottom - 1 && pins.top - find.bottom < 40, `Pinned at ${pins.top}, Find ends ${find.bottom}`);
      assert.ok(Math.abs(pins.left - find.left) <= 2);
    });
  });
});

const post = async (run, url, body) => (await fetch(`${run.base}${url}`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: run.base }, body: JSON.stringify(body) })).json();
const getState = async (run) => (await fetch(`${run.base}/api/state`)).json();

describe('the look: dark by default, a light/dark toggle kept in this browser', { skip: browserSkip() }, () => {
  const look = (page) => page.evaluate(`(() => { const r = getComputedStyle(document.documentElement); const b = getComputedStyle(document.body);
    const m = getComputedStyle(document.querySelector('#middle'));
    return { theme: document.documentElement.getAttribute('data-theme'), bg: b.backgroundColor, middle: m.backgroundColor, lamp: r.getPropertyValue('--lamp').trim(),
      scheme: r.colorScheme, pressed: document.querySelector('#themeBtn').getAttribute('aria-pressed') }; })()`);
  it('opens dark in the prototype\'s palette; the toggle turns it light and back, and a reload keeps the choice', async () => {
    const run = await start('canticle');
    await withPage({}, async (page) => {
      await open(page, run);
      const dark = await look(page);
      assert.strictEqual(dark.theme, null, 'no theme chosen: dark');
      assert.strictEqual(dark.bg, 'rgb(18, 21, 27)', 'the page is the prototype\'s screen, #12151b');
      assert.strictEqual(dark.middle, 'rgb(13, 15, 19)', 'the middle darker still, #0d0f13');
      assert.strictEqual(dark.lamp, '#e08a4a', 'the amber accent');
      assert.strictEqual(dark.pressed, 'false');
      assert.ok(!(await stored(page)).includes('stage:theme'), 'nothing kept until the GM picks');
      await tap(page, '#themeBtn');
      const light = await look(page);
      assert.strictEqual(light.theme, 'light');
      assert.strictEqual(light.bg, 'rgb(236, 239, 242)', 'today\'s light page');
      assert.strictEqual(light.pressed, 'true');
      assert.strictEqual(await page.evaluate('localStorage.getItem("stage:theme")'), 'light');
      await page.goto(`${run.base}/stage?probe=1`);
      await ready(page);
      assert.strictEqual((await look(page)).theme, 'light', 'a reload keeps light');
      await tap(page, '#themeBtn');
      assert.strictEqual((await look(page)).theme, null, 'back to dark');
      assert.strictEqual(await page.evaluate('localStorage.getItem("stage:theme")'), 'dark');
      assert.deepStrictEqual((await ready(page)).errors, []);
    });
  });
});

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
      assert.strictEqual(await visible(page, '#read'), false, 'Stage mode first');
      assert.deepStrictEqual(await page.evaluate('Array.from(document.querySelectorAll(".top .mode button"), (b) => b.textContent)'), ['Stage', 'Read'], 'the switch: Stage | Read');
      await tap(page, '#mRead');
      await page.waitFor('document.getElementById("read") && !document.getElementById("read").hidden');
      assert.strictEqual(await visible(page, '#grid'), false, 'the columns step aside');
      const secs = await shown(page);
      assert.ok(secs.length >= 3);
      assert.strictEqual(secs.filter(Boolean).length, 1, 'one section at a time');
      assert.strictEqual(await headed(page), 'The Brief');
      const hub = run.model.beats.find((b) => (b.spots || []).length > 1);
      assert.ok(hub, 'the fixture has a hub');
      // the sidebar lists every heading (L15, P1 stage.js:750-765): every beat; under the Brief its own sub-heads (The
      // world, each prep part); under the hub its places
      const toc = await page.evaluate('Array.from(document.querySelectorAll("#read .toc button"), (b) => [b.className, b.textContent, b.dataset.sec])');
      for (const b of run.model.beats) assert.ok(toc.some(([c, t]) => c === 'h2' && t === b.title), `${b.title} in the sidebar`);
      const briefSubs = toc.filter(([c, , i]) => c === 'h3' && i === '0').map(([, t]) => t);
      assert.ok(briefSubs.includes('The world'), `the Brief's The world in the sidebar: ${q(briefSubs)}`);
      for (const pp of run.model.prep || []) assert.ok(briefSubs.includes(pp.title), `the prep part ${pp.title} in the sidebar`);
      const hubAt = toc.findIndex(([c, t]) => c === 'h2' && t === hub.title);
      const hubSubs = toc.filter(([c, , i]) => c === 'h3' && i === toc[hubAt][2]).map(([, t]) => t);
      for (const sp of hub.spots) assert.ok(hubSubs.includes(sp.note ? (await page.evaluate(`window.StagePage.nameOf(${q(sp.note)})`)) : String(sp.name || '').replace(/_/g, ' ')), `the place ${sp.key} under its hub`);
      // every jump lands on its own heading
      const ids = await page.evaluate('Array.from(document.querySelectorAll("#read .toc button.h3"), (b) => b.dataset.sub).filter((s) => !document.getElementById(`rd-${s}`))');
      assert.deepStrictEqual(ids, [], 'every sub-head has its heading');
      // the Brief's The world jumps within the Brief
      const world = await page.evaluate('Array.from(document.querySelectorAll("#read .toc button.h3")).find((b) => b.textContent === "The world").dataset.sub');
      await tap(page, '#rdNext');
      await tap(page, `#read .toc button[data-sub="${world}"]`);
      assert.strictEqual(await headed(page), 'The Brief');
      assert.ok(await visible(page, `#rd-${world}`), 'The world in view');
      // Next and Previous
      assert.strictEqual(await page.evaluate('document.getElementById("rdPrev").disabled'), true);
      await tap(page, '#rdNext');
      assert.strictEqual(await headed(page), run.model.beats[0].title);
      await tap(page, '#rdPrev');
      assert.strictEqual(await headed(page), 'The Brief');
      // the sidebar jumps; a place opens its beat and scrolls to the place
      const place = await page.evaluate(`(() => { const b = Array.from(document.querySelectorAll("#read .toc button.h3")).find((x) => x.dataset.sec === ${q(toc[hubAt][2])}); return b.dataset.sub; })()`);
      await tap(page, `#read .toc button[data-sub="${place}"]`);
      assert.strictEqual(await headed(page), hub.title);
      assert.strictEqual((await shown(page)).filter(Boolean).length, 1);
      assert.ok(await visible(page, `#rd-${place}`), 'the place heading is in view');
      // the last section: Next is off
      await tap(page, `#read .toc button.h2:last-of-type`);
      assert.strictEqual(await page.evaluate('document.getElementById("rdNext").disabled'), true);
      // back to the Stage
      await tap(page, '#mStage');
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
      assert.strictEqual(await page.evaluate('document.querySelector("#read .lab").textContent.includes("from the record")'), true);
      // the record's own heads are jumps too (L15): Handoff, The world, Last time, as the record has them
      const subs = await page.evaluate('Array.from(document.querySelectorAll("#read .toc button.h3[data-sec=\\"0\\"]"), (b) => b.textContent)');
      const r = dead.model.record;
      if (r.comingUp && (r.comingUp.handoff || r.comingUp.handoffHtml)) assert.ok(subs.includes('Handoff'), q(subs));
      if (r.lastTime && (r.lastTime.recap || r.lastTime.recapHtml)) assert.ok(subs.includes('Last time'), q(subs));
      assert.ok(subs.length >= 1, `the record's heads in the sidebar: ${q(subs)}`);
      // each of the record's cards is a section of its own in the sidebar
      for (const c of r.cards || []) assert.ok(await page.evaluate(`Array.from(document.querySelectorAll("#read .toc button.h2"), (b) => b.textContent).includes(${q(c.title)})`), `${c.title} in the sidebar`);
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
      // the Stage panel draws it dashed, beside the live panels, and says it is being built
      await page.waitFor(`!!document.querySelector('#panels [data-pending=${q(first.key)}]')`);
      assert.ok((await page.evaluate('document.querySelector("#stageTop .live").textContent')).includes(`Building: ${first.name}. + adds to it.`));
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

  it('seeding a scene whose panel is already open never shows a hidden person, at any revision', async () => {
    const run = await start('snowbound', { edit: (vault) => {
      const f = path.join(vault, 'Chapters/Chapter 1/Scenes/The Bell Tower.md');
      fs.writeFileSync(f, fs.readFileSync(f, 'utf8').replace('entities: ["[[Brother Ash]]"]', 'entities: ["[[Brother Ash]]"]\nhidden: ["[[Brother Ash]]"]'));
    } });
    const sc = run.model.scenes.find((x) => x.sceneNote && x.sceneNote.endsWith('The Bell Tower.md'));
    const ash = 'Characters/NPCs/Brother Ash.md';
    // the panel is open (as the old run sheet opens one) and the scene has no entry yet
    const st0 = await getState(run);
    await post(run, '/api/actions', { stateId: st0.stateId, base: st0.rev, actions: [{ id: 'op-1', type: 'openPanel', group: sc.key }] });
    await withPage({}, async (page) => {
      await open(page, run);
      // watch the state after every action the page reduces
      await page.evaluate(`(() => { const RS = window.RunSheetState; const r = RS.reduce; window.__seen = [];
        RS.reduce = (s, a, at) => { const out = r(s, a, at); const p = (out.panels || {})[${q(sc.key)}];
          window.__seen.push({ type: a.type, people: p ? (p.people || []).slice() : null }); return out; }; })()`);
      await tap(page, `[data-sel=${q(sc.key)}]`);
      await tap(page, `[data-rename=${q(sc.key)}]`);
      await page.waitFor('document.activeElement && document.activeElement.id === "renameIn"');
      await page.type('Up the tower');
      await page.key('Enter');
      await settled(page);
      const seen = await page.evaluate('window.__seen');
      assert.ok(seen.some((x) => x.type === 'sceneSeed'), `seeded: ${q(seen.map((x) => x.type))}`);
      for (const x of seen) assert.ok(!(x.people || []).includes(ash), `after ${x.type}: ${q(x.people)}`);
      const st = (await getState(run)).state;
      assert.ok(!st.panels[sc.key].people.includes(ash));
      // the seed is the GM's scene data only (Codex review, Critical 1): nobody else goes on the open panel by it either;
      // whoever it does not show is held hidden until the GM shows them
      const fen = 'Characters/NPCs/Sister Fen.md';
      assert.ok(!st.panels[sc.key].people.includes(fen), 'the others wait too');
      assert.ok(st.scenes[sc.key].people.includes(fen), 'still in the GM\'s scene');
      assert.deepStrictEqual([...st.scenes[sc.key].hidden].sort(), [ash, fen].sort());
    });
  });

  it('▶ and ■ follow what the players see: a PC moved there from / shows it, All off takes it down', async () => {
    const run = await start('canticle');
    const sc = run.model.scenes[1];
    const pc = VAULTS.canticle.party[0];
    const send = async (actions) => { const st = await getState(run); return post(run, '/api/actions', { stateId: st.stateId, base: st.rev, actions }); };
    await withPage({}, async (page) => {
      await open(page, run);
      assert.ok(await page.evaluate(`!!document.querySelector('[data-go=${q(sc.key)}]')`));
      await send([{ id: 'mv-1', type: 'move', pc, to: { beat: sc.key, spot: null, title: sc.name } }]);
      await page.waitFor(`!!document.querySelector('#scenes [data-down=${q(sc.key)}]') && !!document.querySelector('#panels [data-panel=${q(sc.key)}]')`);
      await send([{ id: 'ao-1', type: 'panelPart', group: sc.key, part: 'all', on: false }]);
      await page.waitFor(`!!document.querySelector('#scenes [data-go=${q(sc.key)}]') && !document.querySelector('#panels [data-panel=${q(sc.key)}]')`);
      assert.strictEqual(await page.evaluate('document.querySelectorAll("#panels .gt").length'), 0, 'no panel left on the players\' screen');
    });
  });

  it('an empty prep scene gets its entry on the first edit', async () => {
    const run = await start('canticle');
    const sc = run.model.scenes.find((x) => !x.people.length && !x.contingency);
    await withPage({}, async (page) => {
      await open(page, run);
      await tap(page, `[data-sel=${q(sc.key)}]`);
      await tap(page, `[data-rename=${q(sc.key)}]`);
      await page.waitFor('document.activeElement && document.activeElement.id === "renameIn"');
      await page.type('Down below');
      await page.key('Enter');
      await settled(page);
      const st = (await getState(run)).state;
      assert.equal(st.scenes[sc.key].made, 'prep');
      assert.equal(st.scenes[sc.key].name, 'Down below');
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

  // L13 (the prototype's rule): a hub's fold is kept in this browser, with the layout (`stage:layout`), so a reload keeps it
  it('a hub folded stays folded after a reload, and opens again for good', async () => {
    const run = await start('snowbound');
    const hub = run.model.scenes.find((x) => x.hub).hub;
    const exp = `document.querySelector('[data-hub=${q(hub)}]').getAttribute('aria-expanded')`;
    await withPage({}, async (page) => {
      await open(page, run);
      await tap(page, `[data-hub=${q(hub)}]`);
      await page.waitFor(`${exp} === 'false'`);
      assert.deepStrictEqual(JSON.parse(await page.evaluate('localStorage.getItem("stage:layout")')).hubs, { [hub]: true });
      assert.deepStrictEqual(await stored(page), ['stage:layout'], 'one key, layout only');
      await open(page, run);
      assert.strictEqual(await page.evaluate(exp), 'false', 'still folded after the reload');
      assert.deepStrictEqual((await page.evaluate(PROBE)).scenes.shut, [hub]);
      await tap(page, `[data-hub=${q(hub)}]`);
      await page.waitFor(`${exp} === 'true'`);
      await open(page, run);
      assert.strictEqual(await page.evaluate(exp), 'true', 'open after the reload');
    });
  });

  it('+ on a place makes a scene made at the table, selected', async () => {
    const run = await start('canticle');
    const place = Object.keys(run.model.placeKeys)[0];
    const name = place.split('/').pop().replace(/\.md$/, '');
    await withPage({}, async (page) => {
      await open(page, run);
      // the place's name typed into the box at the foot (its suggestion gives the same text)
      await tap(page, '#sceneNew');
      await page.type(await page.evaluate(`window.StagePage.nameOf(${q(place)})`));
      assert.strictEqual((await page.evaluate(PROBE)).scenes.sel, null, 'typing the place alone makes nothing');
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
      assert.strictEqual(st.scenes[s.sel].place, place, 'it holds its place from the start: a rename and a save before ▶ keep it');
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

  it("the open scene's panel is tagged; a scene not up is drawn dashed and the label says it is being built", async () => {
    const run = await start('canticle');
    const [a, b] = run.model.scenes;
    await withPage({}, async (page) => {
      await open(page, run);
      await tap(page, `[data-go=${q(a.key)}]`);
      await tap(page, `[data-sel=${q(a.key)}]`);
      await page.waitFor(`!!document.querySelector('#panels [data-panel=${q(a.key)}] .det')`);
      assert.match(await page.evaluate('document.querySelector("#stageTop .live").textContent'), /Live: what the players see/);
      await tap(page, `[data-sel=${q(b.key)}]`);
      await page.waitFor(`!document.querySelector('#panels [data-panel=${q(a.key)}] .det') && !!document.querySelector('#panels [data-pending=${q(b.key)}] .det')`);
      assert.match(await page.evaluate(`document.querySelector('#panels [data-pending=${q(b.key)}]').textContent`), /Not on their screen yet/);
      const line = await page.evaluate('document.querySelector("#stageTop .live").textContent');
      assert.ok(line.includes(`Building: ${b.name}.`), line);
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
      await tap(page, '#sceneNew');
      await page.type(await page.evaluate(`window.StagePage.nameOf(${q(place)})`));
      await tap(page, '#sceneNewGo');
      await page.waitFor(`${S}.rows.length === 1 && ${S}.sel === ${S}.rows[0].key`);
      await tap(page, `[data-go=${q((await page.evaluate(PROBE)).scenes.sel)}]`);
      await settled(page);
      assert.ok(upOn(await server(run), (await page.evaluate(PROBE)).scenes.sel), 'up on the players\' screen');
      assert.deepStrictEqual((await page.evaluate(PROBE)).errors, []);
    });
  });
});

// The details (Task 11): the scene chosen in the list, below the panels. A scene not up draws a preview that follows each
// change; the picture behind offers the scene's own pictures, then the vault's (never a Keeper one); the crew row places
// PCs and companions; In this scene is grouped by kind, people show or hide and stay in the scene, × takes anything out;
// the add box searches the whole vault; the prep text follows.
describe('the Stage details', { skip: browserSkip() }, () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const { makePng } = require('./helpers/make-png');
  const D = `(${PROBE}).details`;
  const server = async (run) => (await (await fetch(`${run.base}/api/state`)).json()).state;
  const settled = (page) => page.waitFor(`(() => { const p = ${PROBE}; return p && p.pending === 0 && p.saved === "Saved"; })()`);
  const write = (vault, rel, text) => { fs.mkdirSync(path.dirname(path.join(vault, rel)), { recursive: true }); fs.writeFileSync(path.join(vault, rel), text); };
  const text = (page, sel) => page.evaluate(`(document.querySelector(${q(sel)}) || {}).textContent || ''`);
  const choose = async (page, key) => { await tap(page, `[data-sel=${q(key)}]`); await page.waitFor(`${D}.key === ${q(key)}`); };
  const inKind = (page, kind) => page.evaluate(`Array.from(document.querySelectorAll('#dIn .kgrp[data-kind=${q(kind)}] [data-in]'), (e) => e.dataset.in)`);
  // pictures: the Landing has one, a loose picture to find, and a plate only a Keeper note shows
  const pictures = (vault) => {
    for (const f of ['landing.png', 'fog-stair.png', 'fog-plan.png', 'lamp-room.png']) write(vault, `_attachments/${f}`, makePng(8, 8));
    write(vault, 'Locations/The Lamp Room.md', '---\ntype: location\nname: The Lamp Room\nportrait: lamp-room.png\n---\n\n## Overview\n\nA glass room at the top of the light.\n');
    write(vault, 'Locations/The Landing.md', '---\ntype: location\nname: The Landing\nportrait: landing.png\n---\n\n## Overview\n\nA slick stone quay below the light.\n');
    write(vault, 'Reference/Keeper Secrets.md', '---\ntype: reference\n---\n\n# Keeper Secrets\n\n![[fog-plan.png]]\n');
  };

  // C1: Focus Detail has no players' preview (the Stage panel above draws the scene as it will go up); a scene not up
  // takes each change and nothing goes up
  it('a scene not up takes each change, with no preview in Focus Detail', async () => {
    const run = await start('canticle');
    const sc = run.model.scenes.find((x) => x.people.length >= 2 && !x.hub);
    await withPage({}, async (page) => {
      await open(page, run);
      await choose(page, sc.key);
      assert.strictEqual(await page.evaluate('!!document.getElementById("dPrev")'), false, 'no preview');
      assert.doesNotMatch(await text(page, '#detail'), /What they.ll see/);
      const who = sc.people[0].note;
      await tap(page, `[data-showp=${q(who)}]`);
      await page.waitFor(`document.querySelector('[data-showp=${q(who)}]').getAttribute('aria-pressed') === 'false'`);
      const pc = run.model.pcs[0].note;
      await tap(page, `[data-crew=${q(pc)}]`);
      await page.waitFor(`document.querySelector('[data-crew=${q(pc)}]').getAttribute('aria-pressed') === 'true'`);
      await tap(page, '#dPen');
      await page.waitFor('document.activeElement && document.activeElement.id === "dRename"');
      await page.type('Lantern on the quay');
      await page.key('Enter');
      await page.waitFor('document.querySelector("#detail .dhead h2") && document.querySelector("#detail .dhead h2").textContent.includes("Lantern on the quay")');
      assert.match(await text(page, `[data-row=${q(sc.key)}]`), /Lantern on the quay/);
      await settled(page);
      const st = await server(run);
      assert.ok(!(st.panels && st.panels[sc.key] && st.panels[sc.key].open), 'nothing went up');
      assert.ok(st.scenes[sc.key].hidden.includes(who));
      await tap(page, '#dUp');
      await page.waitFor('!!document.getElementById("dDown")');
      assert.match(await text(page, '#detail .state'), /On their screen/);
      assert.strictEqual(await page.evaluate('!!document.getElementById("dPrev")'), false, 'no preview up either');
      assert.deepStrictEqual((await page.evaluate(PROBE)).errors, []);
    });
  });

  it('picture behind: a search that finds nothing says so once its answers are in, never while they are on their way', async () => {
    const run = await start('canticle', { edit: pictures });
    const sc = run.model.scenes.find((x) => x.place === 'Locations/The Landing.md');
    await withPage({}, async (page) => {
      await open(page, run);
      await choose(page, sc.key);
      await SP.settleOn(page, '#backQ');
      await tap(page, '#backQ');
      await page.type('zzqqxx');
      await page.waitFor('/No picture by that name/.test((document.getElementById("dFound") || {}).textContent || "")');
      // and a search that does find pictures ends on them, whatever it said while their answers came in
      await page.evaluate('(() => { const b = document.getElementById("backQ"); b.select(); })()');
      await page.type('fog');
      await page.waitFor('!!document.querySelector("#dFound [data-back]")');
      assert.ok(!/No picture by that name/.test(await page.evaluate('document.getElementById("dFound").textContent')));
    });
  });

  it('picture behind: a picture check that fails says so once, never "Looking…" for good, and a new search asks again', async () => {
    const run = await start('canticle', { edit: pictures });
    const sc = run.model.scenes.find((x) => x.place === 'Locations/The Landing.md');
    await withPage({}, async (page) => {
      await open(page, run);
      await choose(page, sc.key);
      await SP.settleOn(page, '#backQ');
      // the server's showable check fails (a dropped connection): the page is told by a rejected fetch
      await page.evaluate(`(() => { const real = window.fetch; window.__realFetch = real; window.__showableCalls = 0;
        window.fetch = (u, o) => (String(u).startsWith('/api/showable') ? (window.__showableCalls++, Promise.reject(new TypeError('dropped'))) : real(u, o)); })()`);
      await tap(page, '#backQ');
      await page.type('fog');
      await page.waitFor('/Could not check/.test((document.getElementById("dFound") || {}).textContent || "")');
      const calls = await page.evaluate('window.__showableCalls');
      await page.sleep(500);
      assert.equal(await page.evaluate('window.__showableCalls'), calls, 'no retry loop on a failing server');
      // the server is back: a new search asks again and finds them
      await page.evaluate('window.fetch = window.__realFetch; document.getElementById("backQ").select()');
      await page.type('fog');
      await page.waitFor('!!document.querySelector("#dFound [data-back]")');
    });
  });

  it('picture behind: own thumbnails first, search finds others, the chosen one outlined, back to the place', async () => {
    const run = await start('canticle', { edit: pictures });
    const sc = run.model.scenes.find((x) => x.place === 'Locations/The Landing.md');
    await withPage({}, async (page) => {
      await open(page, run);
      await choose(page, sc.key);
      const landing = '#dOwn [data-back="Locations/The Landing.md"]';
      await page.waitFor(`!!document.querySelector(${q(landing)})`);
      assert.ok(await page.evaluate(`document.querySelector(${q(landing)}).classList.contains('on')`), 'the place is behind by default, outlined');
      assert.strictEqual((await page.evaluate(PROBE)).details.behind, 'Locations/The Landing.md');
      await SP.settleOn(page, '#backQ');
      await tap(page, '#backQ');
      await page.type('fog');
      // the hits draw once each one's /api/showable answer lands: wait for them, not for the box
      await page.waitFor('!!document.querySelector("#dFound [data-back]")');
      const found = await page.evaluate('Array.from(document.querySelectorAll("#dFound [data-back]"), (b) => b.dataset.back)');
      assert.ok(found.some((p) => p.endsWith('fog-stair.png')), `found ${found}`);
      assert.ok(!found.some((p) => p.endsWith('fog-plan.png')), 'a Keeper plate is never offered');
      assert.strictEqual(await page.evaluate('document.activeElement.id'), 'backQ', 'typing keeps its box');
      const stair = found.find((p) => p.endsWith('fog-stair.png'));
      await tap(page, `#dFound [data-back=${q(stair)}]`);
      await page.waitFor(`!!document.querySelector('#dOwn [data-back=${q(stair)}].on')`);
      assert.ok(!(await page.evaluate(`document.querySelector(${q(landing)}).classList.contains('on')`)), 'one outlined');
      assert.strictEqual((await page.evaluate(PROBE)).details.behind, stair);
      await settled(page);
      assert.strictEqual((await server(run)).scenes[sc.key].backdrop, stair);
      await tap(page, '#dBackPlace');
      await page.waitFor(`document.querySelector(${q(landing)}).classList.contains('on')`);
      assert.strictEqual(await page.evaluate('!!document.getElementById("dBackPlace")'), false);
      await settled(page);
      assert.strictEqual((await server(run)).scenes[sc.key].backdrop, null);
      assert.deepStrictEqual((await page.evaluate(PROBE)).errors, []);
    });
  });

  it('picture behind: a picture its note offers is not offered again as a bare file', async () => {
    const run = await start('canticle', { edit: pictures });
    const sc = run.model.scenes.find((x) => x.place === 'Locations/The Landing.md');
    await withPage({}, async (page) => {
      await open(page, run);
      await choose(page, sc.key);
      await page.waitFor('!!document.getElementById("backQ")');
      await SP.settleOn(page, '#backQ');
      await tap(page, '#backQ');
      await page.type('lamp');
      await page.waitFor(`!!document.querySelector('#dFound [data-back="Locations/The Lamp Room.md"]')`);
      await settled(page);
      const found = await page.evaluate('Array.from(document.querySelectorAll("#dFound [data-back]"), (b) => b.dataset.back)');
      assert.deepStrictEqual(found, ['Locations/The Lamp Room.md'], `once, by its note: ${found}`);
      assert.deepStrictEqual((await page.evaluate(PROBE)).errors, []);
    });
  });

  it('the crew row shows here / at another scene / no scene, moves on click, All here / None, the no-scene line', async () => {
    const run = await start('snowbound');
    const [a, b] = run.model.scenes.filter((x) => !x.hub && !x.contingency);
    const comp = run.model.companions[0].note;
    const [ada, ben] = run.model.pcs.map((p) => p.note);
    const cls = (page, note) => page.evaluate(`document.querySelector('[data-crew=${q(note)}]').className`);
    await withPage({}, async (page) => {
      await open(page, run);
      await choose(page, a.key);
      for (const n of [ada, ben, comp]) assert.match(await cls(page, n), /loose/);
      assert.match(await text(page, '#dLoose'), /On no scene: .*Ada.*Ben.*Lucan/);
      await tap(page, `[data-crew=${q(ada)}]`);
      await page.waitFor(`/\\bon\\b/.test(document.querySelector('[data-crew=${q(ada)}]').className)`);
      assert.strictEqual(await page.evaluate(`document.querySelector('[data-crew=${q(ada)}]').getAttribute('aria-pressed')`), 'true');
      await tap(page, '#dAll');
      await page.waitFor(`${D}.crew.every((c) => c.here)`);
      assert.strictEqual(await text(page, '#dLoose'), 'Every PC is on a scene.');
      await tap(page, '#dUp');
      await settled(page);
      let st = await server(run);
      for (const n of [ada, ben, comp]) assert.strictEqual(st.positions[n].beat, a.key, `${n} stands at ${a.name}`);
      assert.strictEqual(st.positions[comp].companion, true, 'the companion stays a companion');
      assert.ok(!st.positions[ada].companion);
      // another scene, up: the crew are at the first; a click moves one here
      await choose(page, b.key);
      await tap(page, '#dUp');
      await page.waitFor('!!document.getElementById("dDown")');
      assert.match(await cls(page, ben), /else/);
      assert.match(await text(page, `[data-crew=${q(ben)}]`), new RegExp(`at ${a.name}`));
      await tap(page, `[data-crew=${q(ben)}]`);
      await page.waitFor(`/\\bon\\b/.test(document.querySelector('[data-crew=${q(ben)}]').className)`);
      await settled(page);
      st = await server(run);
      assert.strictEqual(st.positions[ben].beat, b.key);
      assert.strictEqual(st.positions[ada].beat, a.key, 'the others stay');
      await tap(page, '#dAll');
      await page.waitFor(`${D}.crew.every((c) => c.here)`);
      await tap(page, '#dNone');
      await page.waitFor(`${D}.crew.every((c) => !c.here && !c.at)`);
      assert.match(await text(page, '#dLoose'), /On no scene: .*Ada.*Ben.*Lucan/);
      await settled(page);
      st = await server(run);
      for (const n of [ada, ben, comp]) assert.ok(!st.positions[n], `${n} is on no scene`);
      assert.deepStrictEqual((await page.evaluate(PROBE)).errors, []);
    });
  });

  it('in this scene is grouped by kind', async () => {
    const run = await start('snowbound');
    const sc = run.model.scenes.find((x) => x.handouts.length && x.people.length);
    await withPage({}, async (page) => {
      await open(page, run);
      await choose(page, sc.key);
      await page.waitFor('!!document.querySelector("#dIn .kgrp")');
      const kinds = await page.evaluate('Array.from(document.querySelectorAll("#dIn .kgrp"), (g) => g.dataset.kind)');
      const order = ['People', 'Creatures', 'Items', 'Organisations', 'Places', 'Maps', 'Pictures', 'Documents and handouts', 'Events', 'Other'];
      assert.deepStrictEqual(kinds, order.filter((k) => kinds.includes(k)), 'in the fixed order');
      assert.ok((await inKind(page, 'People')).includes('Characters/NPCs/Brother Ash.md'));
      assert.deepStrictEqual(await inKind(page, 'Creatures'), ['Creatures/Frost Wolf.md']);
      assert.deepStrictEqual(await inKind(page, 'Items'), sc.handouts, 'the handout (a prop) rides with the scene');
    });
  });

  it('show/hide keeps the person in the scene', async () => {
    const run = await start('canticle');
    const sc = run.model.scenes.find((x) => x.people.length >= 2 && !x.hub);
    const who = sc.people[0].note;
    const btn = `[data-showp=${q(who)}]`;
    await withPage({}, async (page) => {
      await open(page, run);
      await choose(page, sc.key);
      await tap(page, '#dUp');
      await page.waitFor('!!document.getElementById("dDown")');
      await settled(page);
      assert.ok((await server(run)).panels[sc.key].people.includes(who));
      assert.strictEqual(await page.evaluate(`document.querySelector(${q(btn)}).getAttribute('aria-pressed')`), 'true');
      await tap(page, btn);
      await page.waitFor(`document.querySelector(${q(btn)}).getAttribute('aria-pressed') === 'false'`);
      assert.match(await text(page, btn), /hidden/);
      await settled(page);
      let st = await server(run);
      assert.ok(!st.panels[sc.key].people.includes(who), 'off the panel');
      assert.ok(st.scenes[sc.key].people.includes(who), 'still in the scene');
      assert.ok(await page.evaluate(`!!document.querySelector('[data-in=${q(who)}]')`), 'still listed');
      await tap(page, btn);
      await page.waitFor(`document.querySelector(${q(btn)}).getAttribute('aria-pressed') === 'true'`);
      assert.match(await text(page, btn), /shown/);
      await settled(page);
      st = await server(run);
      assert.ok(st.panels[sc.key].people.includes(who), 'back on the panel');
    });
  });

  it('× takes anything out', async () => {
    const run = await start('snowbound');
    const sc = run.model.scenes.find((x) => x.handouts.length && x.people.length);
    const who = 'Creatures/Frost Wolf.md';
    const thing = sc.handouts[0];
    await withPage({}, async (page) => {
      await open(page, run);
      await choose(page, sc.key);
      await tap(page, `[data-rm=${q(who)}]`);
      await page.waitFor(`!document.querySelector('[data-in=${q(who)}]')`);
      await tap(page, `[data-rm=${q(thing)}]`);
      await page.waitFor(`!document.querySelector(${q(`[data-in=${q(thing)}]`)})`);
      await settled(page);
      const st = await server(run);
      assert.ok(!st.scenes[sc.key].people.includes(who));
      assert.ok(!st.scenes[sc.key].things.includes(thing));
      assert.ok(st.scenes[sc.key].people.includes('Characters/NPCs/Brother Ash.md'), 'the rest stay');
      // put up, it stays out
      await tap(page, '#dUp');
      await settled(page);
      assert.ok(!(await server(run)).panels[sc.key].people.includes(who));
    });
  });

  it('the add box finds the Wächter, the compass and the Order and files each in its group', async () => {
    const run = await start('canticle', { edit: (vault) => {
      write(vault, 'Characters/NPCs/Wächter.md', '---\ntype: npc\nstatus: alive\n---\n\n# Wächter\n');
      write(vault, 'Items/The Brass Compass.md', '---\ntype: item\n---\n\n# The Brass Compass\n');
      write(vault, 'Factions/The Silent Order.md', '---\ntype: faction\n---\n\n# The Silent Order\n');
    } });
    const sc = run.model.scenes.find((x) => !x.people.length && !x.contingency);
    await withPage({}, async (page) => {
      await open(page, run);
      await choose(page, sc.key);
      const cases = [['wachter', 'Characters/NPCs/Wächter.md', 'People'], ['compass', 'Items/The Brass Compass.md', 'Items'], ['order', 'Factions/The Silent Order.md', 'Organisations']];
      for (const [typed, note, kind] of cases) {
        await tap(page, '#addQ');
        await page.evaluate('document.getElementById("addQ").select()');
        await page.type(typed);
        await page.waitFor(`!!document.querySelector('#dAddRes [data-add=${q(note)}]')`);
        await tap(page, `#dAddRes [data-add=${q(note)}]`);
        // picking a result closes the box
        await page.waitFor(`!document.querySelector('#dAddRes [data-add=${q(note)}]') && !document.getElementById('addQ').value`);
        await page.waitFor(`(${D}.groups[${q(kind)}] || []).includes(${q(note)})`);
        assert.deepStrictEqual(await inKind(page, kind), [note], `${note} under ${kind}`);
      }
      await settled(page);
      const st = await server(run);
      assert.deepStrictEqual(st.scenes[sc.key].people, ['Characters/NPCs/Wächter.md']);
      assert.deepStrictEqual(st.scenes[sc.key].things.sort(), ['Factions/The Silent Order.md', 'Items/The Brass Compass.md']);
      // − takes it back out (search again: the box closed on the pick)
      await tap(page, '#addQ');
      await page.type('order');
      await page.waitFor('!!document.querySelector(\'#dAddRes [data-unadd="Factions/The Silent Order.md"]\')');
      await tap(page, `#dAddRes [data-unadd="Factions/The Silent Order.md"]`);
      await page.waitFor(`!document.querySelector('#dAddRes [data-unadd]') && !(${D}.groups.Organisations || []).length`);
      assert.deepStrictEqual(await inKind(page, 'Organisations'), []);
      // a reload keeps every group (the page asks the search what each is). The removal's save first: a reload with a save
      // still pending opens the page's "leave the page?" prompt, and the reload hangs behind it (#1042, macOS CI)
      await settled(page);
      await page.reload();
      await ready(page);
      await choose(page, sc.key);
      await page.waitFor(`${D}.groups.Items && ${D}.groups.People`);
      assert.deepStrictEqual((await page.evaluate(PROBE)).details.groups, { People: ['Characters/NPCs/Wächter.md'], Items: ['Items/The Brass Compass.md'] });
      assert.deepStrictEqual((await page.evaluate(PROBE)).errors, []);
    });
  });

  it('a Keeper person from the add box goes in hidden and offers no Show', async () => {
    const run = await start('canticle', { edit: (vault) => write(vault, 'Characters/NPCs/The Drowned Man.md', '---\ntype: npc\nstatus: alive\nwithheld: true\n---\n\n# The Drowned Man\n') });
    const sc = run.model.scenes.find((x) => x.people.length && !x.hub);
    const note = 'Characters/NPCs/The Drowned Man.md';
    await withPage({}, async (page) => {
      await open(page, run);
      await choose(page, sc.key);
      await tap(page, '#dUp');
      await page.waitFor('!!document.getElementById("dDown")');
      await tap(page, '#addQ');
      await page.type('drowned');
      await page.waitFor(`!!document.querySelector('#dAddRes [data-add=${q(note)}]')`);
      assert.match(await text(page, '#dAddRes'), /Keeper · /);
      await tap(page, `#dAddRes [data-add=${q(note)}]`);
      await page.waitFor(`!!document.querySelector('[data-in=${q(note)}]')`);
      assert.strictEqual(await page.evaluate(`!!document.querySelector('[data-showp=${q(note)}]')`), false, 'no Show');
      await settled(page);
      const st = await server(run);
      assert.ok(st.scenes[sc.key].people.includes(note));
      assert.ok(!st.panels[sc.key].people.includes(note), 'never on the panel');
      assert.ok(!(st.shownEver || {})[note], 'never seen');
    });
  });

  it('a Keeper reference note in the scene is never a picture behind, even when the model knows it', async () => {
    const run = await start('canticle', { edit: (vault) => {
      pictures(vault);
      write(vault, 'Reference/Lamp Plan.md', '---\ntype: reference\nportrait: fog-plan.png\n---\n\n# Lamp Plan\n');
      const f = path.join(vault, 'Chapters/Chapter 1/Sessions/Session 01/Session 01 - Fog Bound - Plan.md');
      fs.writeFileSync(f, fs.readFileSync(f, 'utf8').replace('**Entities:** [[Warden Hale]], [[Nurse Orla Penn]]', '**Entities:** [[Lamp Plan]], [[Warden Hale]], [[Nurse Orla Penn]]'));
    } });
    const note = 'Reference/Lamp Plan.md';
    const sc = run.model.scenes.find((x) => x.place === 'Locations/The Landing.md');
    await withPage({}, async (page) => {
      await open(page, run);
      await choose(page, sc.key);
      // set-up only: the scene holds the Keeper note (the add box would mark it from the search; this is the model's route)
      await page.evaluate(`StageScenes.act({ type: 'sceneAdd', key: ${q(sc.key)}, note: ${q(note)}, kind: 'thing', made: 'prep' })`);
      await page.waitFor(`!!document.querySelector(${q(`[data-in=${q(note)}]`)})`);
      await page.waitFor('!!document.querySelector(\'#dOwn [data-back="Locations/The Landing.md"]\')');
      assert.strictEqual(await page.evaluate(`!!document.querySelector(${q(`[data-back=${q(note)}]`)})`), false, 'not offered as a picture behind');
      assert.strictEqual(await page.evaluate(`StageDetails.info(${q(note)}).keeper`), true);
      assert.doesNotMatch(await page.evaluate('document.getElementById("detail").innerHTML'), /fog-plan\.png/, 'its picture is nowhere on the details');
    });
  });

  it('a PC planned for one scene not up moves when planned for another', async () => {
    const run = await start('snowbound');
    const [a, b] = run.model.scenes.filter((x) => !x.hub && !x.contingency);
    const ada = run.model.pcs[0].note;
    await withPage({}, async (page) => {
      await open(page, run);
      await choose(page, a.key);
      await tap(page, `[data-crew=${q(ada)}]`);
      await page.waitFor(`${D}.crew.find((c) => c.note === ${q(ada)}).here`);
      await choose(page, b.key);
      assert.match(await text(page, `[data-crew=${q(ada)}]`), new RegExp(`at ${a.name}`));
      await tap(page, `[data-crew=${q(ada)}]`);
      await page.waitFor(`${D}.crew.find((c) => c.note === ${q(ada)}).here`);
      await settled(page);
      const st = await server(run);
      assert.deepStrictEqual(st.scenes[b.key].pcs, [ada]);
      assert.deepStrictEqual(st.scenes[a.key].pcs, [], 'off the first plan');
    });
  });

  it('the prep text shows When, Who, If they… for a contingency', async () => {
    const run = await start('canticle', { edit: (vault) => {
      const f = path.join(vault, 'Chapters/Chapter 1/Sessions/Session 01/Session 01 - Fog Bound - Plan.md');
      const plan = fs.readFileSync(f, 'utf8').replace('**Then**\n- [[Warden Hale]] shouts',
        '**NPCs**\n- **[[Warden Hale]]:** wants the match out\n**If the players...**\n| Do | Then |\n|---|---|\n| run for the boat | Tobias is already there |\n\n**Then**\n- [[Warden Hale]] shouts');
      fs.writeFileSync(f, plan);
    } });
    const sc = run.model.scenes.find((x) => x.contingency);
    await withPage({}, async (page) => {
      await open(page, run);
      await choose(page, sc.key);
      await page.waitFor('!!document.getElementById("dPrep")');
      const t = await text(page, '#dPrep');
      for (const bit of ['When', 'Someone strikes a match in the lamp room.', 'Who', 'Warden Hale', 'wants the match out', 'If they…', 'run for the boat → Tobias is already there', 'Then']) {
        assert.ok(t.includes(bit), `${bit} in: ${t}`);
      }
      assert.ok(t.indexOf('When') < t.indexOf('Who') && t.indexOf('Who') < t.indexOf('If they…'), 'in order');
      // the scenes list keeps it in italics; nothing went up
      assert.deepStrictEqual((await page.evaluate(PROBE)).errors, []);
    });
  });
  describe('the place alone, no picture', () => {
    it('a picture file name with an apostrophe still draws in the preview; a person is not offered as a backdrop', async () => {
      const run = await start('canticle', { edit: (vault) => {
        write(vault, "_attachments/the lamp's room.png", makePng(8, 8));
        write(vault, 'Locations/The Lamp Room.md', "---\ntype: location\nname: The Lamp Room\nportrait: the lamp's room.png\n---\n\n## Overview\n\nA room.\n");
      } });
      const sc = run.model.scenes.find((x) => x.place === 'Locations/The Lamp Room.md');
      await withPage({}, async (page) => {
        await open(page, run);
        await choose(page, sc.key);
        // the picture behind's thumbnail loads (Focus Detail has no preview of its own, C1)
        await page.waitFor('(() => { const i = document.querySelector(\'#dOwn [data-back="Locations/The Lamp Room.md"] img\'); return !!i && i.complete; })()');
        const ok = await page.evaluate('(() => { const i = document.querySelector(\'#dOwn [data-back="Locations/The Lamp Room.md"] img\'); return i.complete && i.naturalWidth > 0; })()');
        assert.ok(ok, 'the picture loaded');
        await page.waitFor('!!document.getElementById("dAlone")');
        assert.ok(await page.evaluate('!!document.getElementById("dAlone")'), 'place alone is offered with a picture');
        // its picture over everything (the overlay), apostrophe and all
        await tap(page, '#dAlone');
        await page.waitFor('document.getElementById("dAlone").textContent === "■ Take it down"');
        await settled(page);
        const st = await server(run);
        assert.deepStrictEqual(st.overlay, { pic: "_attachments/the lamp's room.png", note: 'Locations/The Lamp Room.md' });
        assert.ok(!(st.panels || {})[sc.key], 'no panel went up');
        await page.waitFor('(() => { const i = document.querySelector("#ov .overlay img"); return !!i && i.complete && i.naturalWidth > 0; })()');
        assert.deepStrictEqual((await page.evaluate(PROBE)).errors, []);
      });
    });

    it('place alone is not offered when the scene has no picture', async () => {
      const run = await start('canticle');
      const sc = run.model.scenes.find((x) => !x.hub);
      await withPage({}, async (page) => {
        await open(page, run);
        await choose(page, sc.key);
        await page.waitFor('!!document.getElementById("dUp")');
        assert.strictEqual(await page.evaluate('!!document.getElementById("dAlone")'), false);
      });
    });

    it('⤢ Show the place alone puts the place\'s picture over everything; Escape takes it down; the scene is untouched', async () => {
      const run = await start('canticle', { edit: pictures });
      const sc = run.model.scenes.find((x) => x.place === 'Locations/The Landing.md');
      await withPage({}, async (page) => {
        await open(page, run);
        await choose(page, sc.key);
        await page.waitFor('!!document.getElementById("dAlone")');
        await tap(page, '#dAlone');
        await page.waitFor('document.getElementById("dAlone").textContent === "■ Take it down"');
        await settled(page);
        let st = await server(run);
        assert.strictEqual(st.overlay && st.overlay.note, 'Locations/The Landing.md', 'the place is over everything');
        assert.ok(st.overlay.pic, 'by its picture');
        assert.ok(!(st.panels || {})[sc.key], 'the scene did not go up');
        assert.strictEqual(((st.scenes || {})[sc.key] || { people: sc.people }).people.length, sc.people.length, 'everyone stays in the scene');
        await page.key('Escape');
        await page.waitFor('document.getElementById("dAlone").textContent === "⤢ Show the place alone"');
        await settled(page);
        st = await server(run);
        assert.strictEqual(st.overlay || null, null);
        assert.deepStrictEqual((await page.evaluate(PROBE)).errors, []);
      });
    });

    it('No picture, clicked while the picture search is open, acts on the first click and closes the search', async () => {
      const run = await start('canticle', { edit: pictures });
      const sc = run.model.scenes.find((x) => x.place === 'Locations/The Landing.md');
      await withPage({}, async (page) => {
        await open(page, run);
        await choose(page, sc.key);
        await SP.settleOn(page, '#backQ');
        await tap(page, '#backQ');
        await page.type('fog');
        await page.waitFor('!!document.querySelector("#dFound [data-back]")');
        await tap(page, '#dNoPic');
        await page.waitFor('!document.getElementById("dFound") && !!document.getElementById("dBackPlace")');
        await settled(page);
        assert.strictEqual((await server(run)).scenes[sc.key].pictureOff, true, 'the first click took the picture off');
        assert.deepStrictEqual((await page.evaluate(PROBE)).errors, []);
      });
    });

    // #1041: "No picture" is on the scene's note, so a fresh Stage (no state yet) starts the scene without a picture
    it('a scene whose note says no_picture opens with no picture, and ▶ puts it up bare; one without the mark is unchanged', async () => {
      const edit = (marked) => (vault) => {
        pictures(vault);
        write(vault, 'Chapters/Chapter 1/Scenes/Quiet Landing.md', `---\ntype: scene\nchapter: "[[Chapter 1]]"\nstatus: planned\nlocations: ["[[The Landing]]"]\n${marked ? 'no_picture: true\n' : ''}---\n\nQuiet.\n`);
      };
      for (const marked of [true, false]) {
        const run = await start('canticle', { edit: edit(marked) });
        const sc = run.model.scenes.find((x) => x.sceneNote && /Quiet Landing\.md$/.test(x.sceneNote));
        assert.strictEqual(sc.pictureOff, marked);
        await withPage({}, async (page) => {
          await open(page, run);
          await choose(page, sc.key);
          await page.waitFor(`!!document.getElementById(${marked ? '"dBackPlace"' : '"dNoPic"'})`);
          assert.strictEqual((await page.evaluate(PROBE)).details.behind, marked ? null : 'Locations/The Landing.md');
          await tap(page, '#dUp');
          await page.waitFor(`!!document.querySelector('[data-down=${q(sc.key)}]')`);
          await settled(page);
          const st = await server(run);
          assert.strictEqual(!!st.scenes[sc.key].pictureOff, marked);
          assert.strictEqual(!!st.panels[sc.key].placeOff, marked, 'the players\' panel is without the place\'s picture only when the note says so');
          assert.deepStrictEqual((await page.evaluate(PROBE)).errors, []);
        });
      }
    });

    it('a person\'s portrait file is still offered when its note cannot go behind the scene', async () => {
      const run = await start('canticle', { edit: (vault) => { pictures(vault); write(vault, '_attachments/lamp-keeper.png', makePng(8, 8)); write(vault, 'Characters/NPCs/Lamp Keeper.md', '---\ntype: npc\nname: Lamp Keeper\nportrait: lamp-keeper.png\n---\n\n## Overview\n\nTends the light.\n'); } });
      const sc = run.model.scenes.find((x) => x.place === 'Locations/The Landing.md');
      await withPage({}, async (page) => {
        await open(page, run);
        await choose(page, sc.key);
        await SP.settleOn(page, '#backQ');
        await tap(page, '#backQ');
        await page.type('lamp keeper');
        // the results for the whole name: a search that answers for the first letters draws its own results first
        await page.waitFor('!!document.querySelector(\'#dFound [data-back$="lamp-keeper.png"]\')');
        await settled(page);
        const found = await page.evaluate('Array.from(document.querySelectorAll("#dFound [data-back]"), (b) => b.dataset.back)');
        assert.ok(found.some((p) => p.endsWith('lamp-keeper.png')), `the file stays offered: ${found}`);
        assert.deepStrictEqual((await page.evaluate(PROBE)).errors, []);
      });
    });

    it('No picture clears the backdrop and keeps the place; Back to the place returns it', async () => {
      const run = await start('canticle', { edit: pictures });
      const sc = run.model.scenes.find((x) => x.place === 'Locations/The Landing.md');
      await withPage({}, async (page) => {
        await open(page, run);
        await choose(page, sc.key);
        await page.waitFor('!!document.getElementById("dNoPic")');
        assert.strictEqual((await page.evaluate(PROBE)).details.behind, 'Locations/The Landing.md');
        await tap(page, '#dNoPic');
        await page.waitFor('!document.getElementById("dNoPic") && !!document.getElementById("dBackPlace")');
        assert.strictEqual((await page.evaluate(PROBE)).details.behind, null);
        await settled(page);
        const st = await server(run);
        assert.strictEqual(st.scenes[sc.key].pictureOff, true);
        assert.strictEqual(st.scenes[sc.key].backdrop, null);
        assert.strictEqual(sc.place, 'Locations/The Landing.md', 'the place stays');
        await tap(page, '#dBackPlace');
        await page.waitFor('!!document.getElementById("dNoPic") && !document.getElementById("dBackPlace")');
        assert.strictEqual((await page.evaluate(PROBE)).details.behind, 'Locations/The Landing.md');
        assert.deepStrictEqual((await page.evaluate(PROBE)).errors, []);
      });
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
    // Edda gets a face, so the note's Show over everything has a picture to put up
    const edda = path.join(vault, 'Characters', 'NPCs', 'Edda Voss.md');
    fs.writeFileSync(edda, fs.readFileSync(edda, 'utf8').replace('type: npc\n', 'type: npc\nportrait: edda.png\n'));
    fs.writeFileSync(path.join(vault, '_attachments', 'edda.png'), makePng(8, 8));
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

  it('a note opens on the right with Add/Remove, Show to table/Take it down and Pin/Unpin, each flipping', async () => {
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
      // Show to table / Take it down (the overlay: her picture over every panel, never into the scene)
      assert.strictEqual(await nv(page, 'nvShow'), '⤢ Show to table');
      await tap(page, '#nvShow');
      await page.waitFor('document.getElementById("nvShow").textContent === "■ Take it down"');
      await settled(page);
      assert.strictEqual(((await server(run)).overlay || {}).note, person, 'over everything on the players\' screen');
      assert.ok(!((await server(run)).panels[sc.key] || { people: [] }).people.includes(person), 'not put into the scene');
      await tap(page, '#nvShow');
      await page.waitFor('document.getElementById("nvShow").textContent === "⤢ Show to table"');
      await settled(page);
      assert.strictEqual((await server(run)).overlay, null);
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
      // the system's word (K1): Keeper in this CoC campaign, never KEEPER
      assert.match(await page.evaluate(`document.querySelector(${q(row(LEDGER))}).textContent`), /Keeper · /);
      await tap(page, `${row(LEDGER)} [data-open]`);
      await page.waitFor(`${F}.open && ${F}.open.path === ${q(LEDGER)} && ${F}.open.loaded`);
      assert.ok(await page.evaluate('!!document.getElementById("nvAdd")'), 'Add to scene is still there');
      // Show over everything is there, refused, saying why (stage-overlay.js): never an active one
      await page.waitFor('(() => { const b = document.getElementById("nvShow"); return !!b && b.disabled && /Not shown/.test(b.title); })()');
      assert.ok(await page.evaluate(`!document.querySelector(${q(`${row(LEDGER)} [data-show]`)})`), 'no Show on the row');
    });
  });

  it('a Keeper note pinned and reloaded still offers no Show (unvouched paths fail closed)', async () => {
    const run = await start('canticle', { edit: extras });
    await withPage({}, async (page) => {
      await open(page, run);
      await tap(page, `[data-sel=${q(scene(run).key)}]`);
      await typeInFind(page, 'ledger');
      await tap(page, `${row(LEDGER)} [data-pin]`);
      await settled(page);
      await page.reload();
      await ready(page);
      await tap(page, `#pins [data-hit=${q(LEDGER)}] [data-open]`);
      await page.waitFor(`${F}.open && ${F}.open.loaded`);
      // Show over everything is there, refused, saying why (stage-overlay.js): never an active one
      await page.waitFor('(() => { const b = document.getElementById("nvShow"); return !!b && b.disabled && /Not shown/.test(b.title); })()');
      assert.match(await page.evaluate('document.getElementById("noteView").textContent'), /Keeper · /);
    });
  });

  it('+ on a live scene adds hidden; their chip in the details shows them', async () => {
    const run = await start('canticle', { edit: extras });
    const sc = scene(run);
    const person = 'Characters/NPCs/Edda Voss.md';
    await withPage({}, async (page) => {
      await open(page, run);
      await tap(page, `[data-sel=${q(sc.key)}]`);
      await tap(page, `[data-go=${q(sc.key)}]`);
      await settled(page);
      await typeInFind(page, 'edda');
      await tap(page, `${row(person)} [data-add]`);
      await settled(page);
      let st = await server(run);
      assert.ok(st.scenes[sc.key].people.includes(person) && st.scenes[sc.key].hidden.includes(person), 'in the scene, hidden');
      assert.ok(!st.panels[sc.key].people.includes(person), 'not on the players\' panel');
      // the GM's decision (the overlay round): the note's Show puts its picture over everything; a person added to a scene
      // goes up there by their chip in the details, shown or hidden with a click
      await tap(page, `#detail [data-showp=${q(person)}]`);
      await page.waitFor(`document.querySelector(${q(`#detail [data-showp="${person}"]`)}).getAttribute('aria-pressed') === 'true'`);
      await settled(page);
      st = await server(run);
      assert.ok(st.panels[sc.key].people.includes(person) && !st.scenes[sc.key].hidden.includes(person));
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

  it('a note link in Read opens the note on the right, back on Stage', async () => {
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
      assert.strictEqual((await page.evaluate(PROBE)).read.mode, 'stage');
      assert.ok(await visible(page, '#noteView'));
      await tap(page, '#nvBack');
      await page.waitFor(`${PROBE}.tonight.shown && ${PROBE}.tonight.beats > 0`);
      assert.ok(await visible(page, '#cards'), '← Tonight shows Tonight again');
    });
  });

  it('opening scenes\' details is a look: no state, no file written (#1100)', async () => {
    const run = await start('snowbound');
    const keys = (run.model.scenes || []).slice(0, 2).map((s) => s.key);
    assert.ok(keys.length >= 1, 'the fixture has scenes to open');
    const tableDir = path.join(run.vault, '_meta', 'table');
    const before = fs.existsSync(tableDir) ? fs.readdirSync(tableDir).filter((f) => f.endsWith('.json')) : [];
    await withPage({}, async (page) => {
      await open(page, run);
      for (const k of keys) {
        await tap(page, `[data-sel=${q(k)}]`);
        await page.waitFor(`${PROBE}.scenes.sel === ${q(k)}`);
      }
      await page.sleep(600); // past the save delay (20 ms here) many times over
    });
    const st = await (await fetch(`${run.base}/api/state`)).json();
    assert.strictEqual(st.rev, 0, 'nothing changed the state');
    assert.deepStrictEqual(st.state.scenes || {}, {});
    const after = fs.existsSync(tableDir) ? fs.readdirSync(tableDir).filter((f) => f.endsWith('.json')) : [];
    assert.deepStrictEqual(after, before, 'no state file written');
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
      // a map no scene tonight reaches waits under More maps, folded (#1102); the fold opens on a click and stays open
      assert.ok(await page.evaluate(`!!document.querySelector('#moreMaps:not([open]) [data-hit="Maps/Wolf Trail.md"]')`), 'Wolf Trail is under More maps');
      await tap(page, '#moreMaps > summary');
      await page.waitFor("document.querySelector('#moreMaps').open");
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

  it('Tonight shows the brief and the beats; a beat selects its scene', async () => {
    const run = await start('canticle');
    await withPage({}, async (page) => {
      await open(page, run);
      const t = (await page.evaluate(PROBE)).tonight;
      assert.ok(t.shown && t.cards >= 1, 'the brief');
      assert.strictEqual(t.beats, run.model.beats.length);
      const b = run.model.beats[0];
      assert.match(await page.evaluate('document.getElementById("cards").textContent'), new RegExp(b.title.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
      const key = await page.evaluate('document.querySelector("#cards [data-tbeat]:not([disabled])").dataset.tbeat');
      await tap(page, `#cards [data-tbeat=${q(key)}]`);
      await page.waitFor(`(${PROBE}).scenes.sel === ${q(key)}`);
      assert.strictEqual((await page.evaluate(PROBE)).pending, 0, 'nothing sent');
    });
  });

  it('Tonight shows the record\'s cards when there is no Plan', async () => {
    const run = await start('deadEnd');
    await withPage({}, async (page) => {
      await open(page, run);
      const t = (await page.evaluate(PROBE)).tonight;
      assert.ok(t.cards >= 1 && t.beats === 0, q(t));
      assert.ok((await page.evaluate('document.getElementById("cards").textContent')).length > 20);
      assert.deepStrictEqual((await page.evaluate(PROBE)).errors, []);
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
  const act = (page, a) => page.evaluate(`window.StageScenes.act(${q(a)})`);
  const rows = (page) => page.evaluate('(window.StagePage.state().fight || { rows: [] }).rows.map((r) => ({ note: r.note, kind: r.kind, name: r.name, copy: r.copy, in: r.in }))');
  const settled = (page) => page.waitFor(`(() => { const p = ${PROBE}; return p && p.saved === "Saved" && p.pending === 0 && p; })()`);
  // the details pane's own button, clicked for real
  async function fightHere(page, key) {
    await page.evaluate(`window.StageScenes.select(${q(key)})`);
    await page.waitFor('!!document.querySelector("#dFight")');
    await tap(page, '#dFight');
    await page.waitFor('!!window.StagePage.state().fight');
  }
  async function setUp(page, run, extra) {
    await open(page, run);
    const key = run.key;
    await act(page, { type: 'scenePc', key, pc: ADA, on: true });
    // the beat's scene comes packed with its whole cast (model.scenes): leave Gilt and the Imp, take the rest out, hide the Abbot
    for (const n of run.model.scenes.find((x) => x.key === key).people.map((x) => x.note)) {
      if (n !== GILT && n !== IMP && n !== ABBOT) await act(page, { type: 'sceneRemove', key, note: n });
    }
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
      await fightHere(page, key);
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

  // Fight takes who the players' projection shows (show.js panelShows / panelPeople): a panel's switches decide.
  async function fightWith(part) {
    const run = await startPlayers();
    let out;
    await withPage({}, async (page) => {
      const key = await setUp(page, run);
      await act(page, { type: 'sceneUp', key });
      await page.evaluate(`window.StagePage.dispatch(${q({ type: 'panelPart', group: key, part, on: false })})`);
      await settled(page);
      await fightHere(page, key);
      await settled(page);
      out = await rows(page);
    });
    return out;
  }
  const ticked = (r) => r.filter((x) => x.in).map((x) => x.note).sort();

  it('Fight with the panel\'s NPCs off takes no NPC, and its PCs', async () => {
    assert.deepStrictEqual(ticked(await fightWith('npcs')), [ADA]);
  });

  it('Fight with the panel\'s PC faces off ticks no PC, and takes its NPCs', async () => {
    assert.deepStrictEqual(ticked(await fightWith('pcs')), [GILT, IMP].sort());
  });

  it('Fight on a panel that is off the screen (All off) ticks no PC and takes the roster less the hidden', async () => {
    assert.deepStrictEqual(ticked(await fightWith('all')), [GILT, IMP].sort());
  });

  it('the beat\'s planned foes are offered, not added', async () => {
    const run = await startPlayers();
    await withPage({}, async (page) => {
      const key = await setUp(page, run);
      await fightHere(page, key);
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
      await fightHere(page, key);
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
      await fightHere(page, key);
      await settled(page);
      const blanks = (await rows(page)).filter((x) => !x.note && x.kind === 'foe');
      assert.deepStrictEqual(blanks.map((x) => x.name).sort(), ['Ferryman', 'Tollman 1', 'Tollman 2']);
      assert.ok(blanks.every((x) => x.in));
    });
  });

  it('the model\'s scene is fought as it stands, with no edit first, and ×N is clicked on a face', async () => {
    const run = await startPlayers();
    const ms = run.model.scenes.find((x) => x.key === run.key);
    assert.ok(ms, 'model.scenes has the beat\'s scene');
    await withPage({}, async (page) => {
      await open(page, run);
      await page.evaluate(`window.StageScenes.select(${q(run.key)})`);
      await page.waitFor('!!document.querySelector("[data-cnt]")');
      const first = await page.evaluate('document.querySelector("[data-cnt]").dataset.cnt');
      await tap(page, '[data-cnt]');
      await page.waitFor(`(window.StagePage.state().scenes[${q(run.key)}].counts || {})[${q(first)}] === 2`);
      await tap(page, '#dFight');
      await page.waitFor('!!window.StagePage.state().fight');
      await settled(page);
      const f = await page.evaluate('window.StagePage.state().fight');
      assert.strictEqual(f.scene, run.key, 'the fight remembers its scene');
      assert.strictEqual(f.rows.filter((r) => r.note === first).length, 2, 'the face x2 is two rows');
      assert.deepStrictEqual((await page.evaluate(PROBE)).errors, []);
    });
  });

  it('a fight not started from a scene is offered no planned foes', async () => {
    const run = await startPlayers();
    await withPage({}, async (page) => {
      await open(page, run);
      await page.evaluate(`(() => { const id = window.StagePage.nextId(); const b = window.StagePage.model().beats[0];
        window.StagePage.dispatch({ type: 'fightStart', beat: b.key, title: 'By hand', groups: [b.key], rows: [], thresholds: [], carried: {} }); })()`);
      await page.waitFor('!!window.StagePage.state().fight');
      assert.strictEqual(await page.evaluate('window.StageFight.plannedLeft()'), 0);
      assert.strictEqual(await page.evaluate('!!document.querySelector("[data-sfplanned]")'), false);
    });
  });
});

describe('the players\' door switch on the Stage page', { skip: browserSkip() }, () => {
  it('stays reachable at 1280x720: on opens the link popover, a second click turns it off in both tabs', async () => {
    const run = await start('canticle');
    await withPage({ width: 1280, height: 720 }, async (page) => {
      await open(page, run);
      const other = await page.newTab(`${run.base}/stage?probe=1`);
      await ready(other);
      const inside = async (sel) => {
        const b = await box(page, sel);
        assert.ok(b.left >= 0 && b.top >= 0 && b.right <= 1280 && b.bottom <= 720, `${sel} inside the window: ${q(b)}`);
        return b;
      };
      await page.waitFor('!!document.querySelector("#stage-door-switch")');
      await inside('#stage-door-switch');
      await tap(page, '#stage-door-switch');
      await page.waitFor('document.querySelector("#stage-door-switch").checked && !document.querySelector("#stage-door-pop").hidden');
      await other.waitFor('document.querySelector("#stage-door-switch").checked');
      await inside('#stage-door-switch');
      await inside('#stage-door-pill');
      await inside('#stage-door-pop');
      // Escape closes it; the pill opens it again; a click outside closes it
      await page.key('Escape');
      await page.waitFor('document.querySelector("#stage-door-pop").hidden');
      await tap(page, '#stage-door-pill');
      await page.waitFor('!document.querySelector("#stage-door-pop").hidden');
      await page.clickAt(600, 400);
      await page.waitFor('document.querySelector("#stage-door-pop").hidden');
      await tap(page, '#stage-door-pill');
      await page.waitFor('!document.querySelector("#stage-door-pop").hidden');
      await tap(page, '#stage-door-switch');
      await page.waitFor('!document.querySelector("#stage-door-switch").checked && document.querySelector("#stage-door-pop").hidden && document.querySelector("#stage-door-pill").hidden');
      await other.waitFor('!document.querySelector("#stage-door-switch").checked && document.querySelector("#stage-door-pill").hidden');
      await inside('#stage-door-switch');
    });
  });

  it('a late answer older than the newest state does not overwrite it', async () => {
    const run = await start('canticle');
    await withPage({ width: 1280, height: 720 }, async (page) => {
      await open(page, run);
      await page.waitFor('!!document.querySelector("#stage-door-switch")');
      // hold the next GET of the door (it is answered by the server at once, with the state of now), then turn the door on
      await page.evaluate(`(() => {
        const real = window.fetch;
        window.__held = null;
        window.fetch = (u, o) => {
          if (String(u).includes('players-door') && !(o && o.method)) { const p = real(u, o); return new Promise((res) => { window.__held = () => p.then(res); }); }
          return real(u, o);
        };
        const part = window.StagePage.parts.find((x) => x.onEvent && String(x.onEvent).includes("'door'"));
        part.onEvent('hello', {});
        return !!part;
      })()`);
      await page.waitFor('!!window.__held');
      await tap(page, '#stage-door-switch');
      await page.waitFor('document.querySelector("#stage-door-switch").checked && !document.querySelector("#stage-door-pill").hidden');
      await page.evaluate('window.__held()');
      await new Promise((r) => { setTimeout(r, 400); });
      assert.strictEqual(await page.evaluate('document.querySelector("#stage-door-switch").checked'), true, 'the late older GET did not turn the switch off');
      assert.strictEqual(await page.evaluate('document.querySelector("#stage-door-pill").hidden'), false);
      await tap(page, '#stage-door-switch');
      await page.waitFor('!document.querySelector("#stage-door-switch").checked');
    });
  });

  it('an error turning the door on shows beside the switch, with the popover closed', async () => {
    const run = await start('canticle');
    await withPage({ width: 1280, height: 720 }, async (page) => {
      await open(page, run);
      await page.waitFor('!!document.querySelector("#stage-door-switch")');
      await page.evaluate(`(() => {
        const real = window.fetch;
        window.fetch = (u, o) => (String(u).includes('players-door') && o && o.method === 'POST'
          ? Promise.resolve(new Response(JSON.stringify({ error: 'the players\\' door could not be turned on: no room' }), { status: 500, headers: { 'Content-Type': 'application/json' } }))
          : real(u, o));
      })()`);
      await tap(page, '#stage-door-switch');
      await page.waitFor('/did not work/.test(document.querySelector("#stage-door-status").textContent)');
      assert.ok(await visible(page, '#stage-door-status'), 'the status shows');
      const b = await box(page, '#stage-door-status');
      assert.ok(b.left >= 0 && b.right <= 1280 && b.top >= 0 && b.bottom <= 720, `status inside the window: ${q(b)}`);
      assert.strictEqual(await page.evaluate('document.querySelector("#stage-door-pop").hidden'), true, 'the popover stays closed');
      assert.strictEqual(await page.evaluate('document.querySelector("#stage-door-switch").checked'), false, 'the switch went back off');
    });
  });

  it('a restarted server (a new serverId, revision back at 0) is believed: the tab that showed the door on shows it off', async () => {
    const run = await start('canticle');
    await withPage({ width: 1280, height: 720 }, async (page) => {
      await open(page, run);
      await page.waitFor('!!document.querySelector("#stage-door-switch")');
      await tap(page, '#stage-door-switch');
      await page.waitFor('document.querySelector("#stage-door-switch").checked');
      await page.evaluate(`(() => {
        const real = window.fetch;
        window.fetch = (u, o) => (String(u).includes('players-door') && !(o && o.method)
          ? Promise.resolve(new Response(JSON.stringify({ on: false, port: null, urls: [], serverId: 'the-new-run', rev: 0 }), { status: 200, headers: { 'Content-Type': 'application/json' } }))
          : real(u, o));
        window.__part = window.StagePage.parts.find((x) => x.onEvent && String(x.onEvent).includes("'door'"));
        window.__part.onEvent('hello', { serverId: 'the-new-run' });
      })()`);
      await page.waitFor('!document.querySelector("#stage-door-switch").checked && document.querySelector("#stage-door-pill").hidden');
      // a straggler from the run before is not believed
      await page.evaluate(`window.__part.onEvent('door', { on: true, port: 1, urls: ['http://10.0.0.1:1/players'], serverId: '${run.serverId}', rev: 9 })`);
      await new Promise((r) => { setTimeout(r, 300); });
      assert.strictEqual(await page.evaluate('document.querySelector("#stage-door-switch").checked'), false, 'a state from the previous run is dropped');
      assert.strictEqual(await page.evaluate('document.querySelector("#stage-door-pill").hidden'), true);
    });
  });

  it('a late reply a tab does not accept leaves its open popover alone', async () => {
    const run = await start('canticle');
    await withPage({ width: 1280, height: 720 }, async (page) => {
      await open(page, run);
      const other = await page.newTab(`${run.base}/stage?probe=1`);
      await ready(other);
      await tap(page, '#stage-door-switch');
      await page.waitFor('document.querySelector("#stage-door-switch").checked && !document.querySelector("#stage-door-pop").hidden');
      // this tab turns it off, but the answer is held
      await page.evaluate(`(() => {
        const real = window.fetch;
        window.fetch = (u, o) => {
          if (String(u).includes('players-door') && o && o.method === 'POST') { const p = real(u, o); return new Promise((res) => { window.__held = () => p.then(res); }); }
          return real(u, o);
        };
      })()`);
      await tap(page, '#stage-door-switch');
      await page.waitFor('!!window.__held');
      await page.waitFor('document.querySelector("#stage-door-pill").hidden');
      // the other tab turns it on again; this tab draws that, and its popover is opened on the link
      await other.waitFor('!document.querySelector("#stage-door-switch").checked');
      await tap(other, '#stage-door-switch');
      await page.waitFor('document.querySelector("#stage-door-switch").checked && !document.querySelector("#stage-door-pill").hidden');
      await tap(page, '#stage-door-pill');
      await page.waitFor('!document.querySelector("#stage-door-pop").hidden');
      await page.evaluate('window.__held()');
      await new Promise((r) => { setTimeout(r, 400); });
      assert.strictEqual(await page.evaluate('document.querySelector("#stage-door-pop").hidden'), false, 'the late off answer did not close the popover');
      assert.strictEqual(await page.evaluate('document.querySelector("#stage-door-switch").checked'), true);
      await tap(page, '#stage-door-switch');
      await page.waitFor('!document.querySelector("#stage-door-switch").checked');
    });
  });

  it('at 480 wide a door error adds a row to the bar and nothing overlaps the page below', async () => {
    const run = await start('canticle');
    await withPage({ width: 480, height: 800 }, async (page) => {
      await open(page, run);
      await page.waitFor('!!document.querySelector("#stage-door-switch")');
      const bar = () => page.evaluate('(() => { const t = document.getElementById("top").getBoundingClientRect(); const g = document.querySelector(".grid3, .read").getBoundingClientRect(); return { barBottom: t.bottom, below: g.top, toph: parseFloat(document.documentElement.style.getPropertyValue("--toph")) }; })()');
      const before = await bar();
      assert.ok(before.below >= before.barBottom - 1, `before: ${q(before)}`);
      await page.evaluate(`(() => {
        const real = window.fetch;
        window.fetch = (u, o) => (String(u).includes('players-door') && o && o.method === 'POST'
          ? Promise.resolve(new Response(JSON.stringify({ error: 'the players\\' door could not be turned on: ' + 'there is no room on this network for it, '.repeat(3) }), { status: 500, headers: { 'Content-Type': 'application/json' } }))
          : real(u, o));
      })()`);
      await tap(page, '#stage-door-switch');
      await page.waitFor('/did not work/.test(document.querySelector("#stage-door-status").textContent)');
      await page.waitFor(`document.getElementById("top").getBoundingClientRect().height > ${before.barBottom + 20}`);
      await page.waitFor('Math.abs(parseFloat(document.documentElement.style.getPropertyValue("--toph")) - document.getElementById("top").getBoundingClientRect().bottom) <= 1');
      const after = await bar();
      assert.ok(after.barBottom > before.barBottom, `the bar grew: ${q({ before, after })}`);
      assert.ok(after.below >= after.barBottom - 1, `nothing overlaps the page below: ${q(after)}`);
      assert.ok(Math.abs(after.toph - after.barBottom) <= 1, `--toph follows the bar: ${q(after)}`);
      const b = await box(page, '#stage-door-status');
      assert.ok(b.left >= 0 && b.right <= 480, `the status inside the window: ${q(b)}`);
      assert.ok(await page.evaluate('document.documentElement.scrollWidth <= 480'), 'no sideways scroll');
    });
  });

  it('at 480 wide the top bar wraps: the switch is clickable and the popover sits inside the window', async () => {
    const run = await start('canticle');
    await withPage({ width: 480, height: 800 }, async (page) => {
      await open(page, run);
      await page.waitFor('!!document.querySelector("#stage-door-switch")');
      assert.strictEqual(await page.evaluate('window.innerWidth'), 480);
      const inWindow = async (sel) => {
        const b = await box(page, sel);
        assert.ok(b.left >= 0 && b.top >= 0 && b.right <= 480 && b.bottom <= 800, `${sel} inside the window: ${q(b)}`);
      };
      for (const sel of ['#mStage', '#mRead', '#previewBtn', '.top a.pill', '#themeBtn', '#stage-door-switch', '#saved']) await inWindow(sel);
      assert.ok(await page.evaluate('document.documentElement.scrollWidth <= 480'), 'the page does not scroll sideways');
      await tap(page, '#stage-door-switch');
      await page.waitFor('document.querySelector("#stage-door-switch").checked && !document.querySelector("#stage-door-pop").hidden');
      await inWindow('#stage-door-pill');
      await inWindow('#stage-door-pop');
      await page.key('Escape');
      await tap(page, '#stage-door-pill');
      await page.waitFor('!document.querySelector("#stage-door-pop").hidden');
      await inWindow('#stage-door-pop');
      await tap(page, '#stage-door-switch');
      await page.waitFor('!document.querySelector("#stage-door-switch").checked');
    });
  });
});
