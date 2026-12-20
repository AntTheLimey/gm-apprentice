'use strict';
// The real-input helpers of test/helpers/cdp.js (click held, drag, wheel, type, box) in a real browser,
// against a small data: page. Later layout tests lean on these: a synthetic event has passed a test
// while a real hand failed. Skipped without Chrome, except on CI.
const { describe, it, after } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createTableServer, listenLocal } = require('../lib/run-sheet/server');
const { rowBoxOn } = require('./helpers/row-damage-box');
const { listSessions, pickSession } = require('../lib/run-sheet/sessions');
const { browserSkip } = require('./helpers/browser');
const { withPage } = require('./helpers/cdp');
const { findChrome } = require('../lib/chrome');
const { stageSane: sane, where, picked, arrowStatus } = require('./helpers/fight-layout');
const SP = require('./helpers/stage-page');

const PAGE = `<!doctype html><meta charset="utf-8"><body style="margin:0">
<button id="b" style="position:absolute;left:40px;top:40px;width:120px;height:40px">go</button>
<div id="pad" style="position:absolute;left:300px;top:40px;width:100px;height:100px;background:#ccc"></div>
<div id="box" style="position:absolute;left:40px;top:200px;width:200px;height:100px;overflow:auto"><div style="height:1000px">tall</div></div>
<div id="rail" style="position:absolute;left:500px;top:20px;width:28px;height:300px;background:#888"></div>
<div id="cover" style="display:none;position:absolute;left:40px;top:40px;width:120px;height:40px;opacity:0"></div>
<button id="far" style="position:absolute;left:40px;top:1500px;width:100px;height:30px">far</button>
<input id="t" style="position:absolute;left:300px;top:200px">
<script>
  window.log = []; window.hits = { rail: [], cover: 0, far: 0 };
  document.getElementById('rail').addEventListener('click', (e) => window.hits.rail.push(e.offsetY));
  document.getElementById('cover').addEventListener('click', () => window.hits.cover++);
  document.getElementById('far').addEventListener('click', () => window.hits.far++);
  const b = document.getElementById('b');
  for (const t of ['mousedown', 'mouseup', 'click']) b.addEventListener(t, (e) => window.log.push({ t, at: performance.now(), buttons: e.buttons }));
  const pad = document.getElementById('pad');
  let from = null;
  pad.addEventListener('mousedown', (e) => { from = { x: e.clientX, y: e.clientY, l: pad.offsetLeft, t: pad.offsetTop }; });
  window.addEventListener('mousemove', (e) => { if (from && e.buttons === 1) { pad.style.left = from.l + e.clientX - from.x + 'px'; pad.style.top = from.t + e.clientY - from.y + 'px'; } });
  window.addEventListener('mouseup', () => { from = null; });
</script>`;
const URL_ = `data:text/html;charset=utf-8,${encodeURIComponent(PAGE)}`;

describe('real-input page helpers', { skip: browserSkip() }, () => {
  it('a held click presses, waits, releases and clicks the centre of a button', async () => {
    await withPage({ width: 600, height: 400 }, async (page) => {
      await page.goto(URL_);
      await page.waitFor('document.getElementById("b")');
      await page.click('#b');
      const log = await page.evaluate('window.log');
      assert.deepStrictEqual(log.map((e) => e.t), ['mousedown', 'mouseup', 'click']);
      assert.ok(log[1].at - log[0].at >= 85, `press held ${log[1].at - log[0].at} ms`);
      assert.strictEqual(log[0].buttons, 1);
      assert.strictEqual(log[1].buttons, 0);
    });
  });

  it('box says where an element is', async () => {
    await withPage({ width: 600, height: 400 }, async (page) => {
      await page.goto(URL_);
      await page.waitFor('document.getElementById("b")');
      const r = await page.box('#b');
      assert.deepStrictEqual([r.x, r.y, r.width, r.height], [40, 40, 120, 40]);
      assert.deepStrictEqual([r.left, r.top, r.right, r.bottom], [40, 40, 160, 80]);
    });
  });

  it('a wheel turn returns once its scroll has landed, however late (#852)', async () => {
    // A page whose wheel scroll lands 150 ms late, as a slow machine's does: the box measured after the turn
    // must already be where the click will find it.
    const late = `<!doctype html><body style="margin:0"><div style="height:3000px"></div><script>
      addEventListener('wheel', (e) => { e.preventDefault(); const dy = e.deltaY; setTimeout(() => scrollBy(0, dy), 150); }, { passive: false });
      </script></body>`;
    await withPage({ width: 600, height: 400 }, async (page) => {
      await page.goto(`data:text/html;charset=utf-8,${encodeURIComponent(late)}`);
      await page.waitFor('document.body');
      await page.wheel(300, 200, 300);
      assert.strictEqual(await page.evaluate('scrollY'), 300);
      const t0 = Date.now();
      await page.wheel(300, 200, 0); // scrolls nothing: back after the wait for a scroll that never starts
      assert.ok(Date.now() - t0 < 2000, `${Date.now() - t0} ms`);
    });
  });

  it('a Chrome that never answers its setup is stopped and launched once more (#852)', { skip: process.platform === 'win32' && 'a shell stand-in' }, async () => {
    // The macOS runner's "Runtime.enable: no answer in 30 s": a stand-in that says nothing on its first launch and
    // starts the real Chrome on its second.
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rs-silent-'));
    try {
      const mark = path.join(dir, 'launched');
      const stand = path.join(dir, 'chrome.sh');
      fs.writeFileSync(stand, `#!/bin/sh\nif [ ! -f '${mark}' ]; then : > '${mark}'; exec sleep 60; fi\nexec '${findChrome()}' "$@"\n`, { mode: 0o755 });
      // 10 s a step: short enough to catch the silent launch, long enough for the real one on a loaded machine
      // (3 s failed twice in full serial runs at load 15-77: the second launch ran out too)
      const got = await withPage({ width: 600, height: 400, chrome: stand, stepMs: 10000 }, async (page) => {
        await page.goto(URL_);
        return page.waitFor('document.getElementById("b") && "opened"');
      });
      assert.strictEqual(got, 'opened');
      assert.ok(fs.existsSync(mark), 'the silent first launch happened');
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  });

  it('a drag moves a test element by the distance dragged', async () => {
    await withPage({ width: 600, height: 400 }, async (page) => {
      await page.goto(URL_);
      await page.waitFor('document.getElementById("pad")');
      await page.drag(350, 90, 450, 140);
      const r = await page.box('#pad');
      assert.deepStrictEqual([r.left, r.top], [400, 90]);
    });
  });

  it('a wheel over a box scrolls it', async () => {
    await withPage({ width: 600, height: 400 }, async (page) => {
      await page.goto(URL_);
      await page.waitFor('document.getElementById("box")');
      await page.wheel(100, 250, 120);
      await page.waitFor('document.getElementById("box").scrollTop >= 100');
    });
  });

  it('type puts text into the focused box', async () => {
    await withPage({ width: 600, height: 400 }, async (page) => {
      await page.goto(URL_);
      await page.waitFor('document.getElementById("t")');
      await page.click('#t');
      await page.type('Gilt – ünï');
      assert.strictEqual(await page.evaluate('document.getElementById("t").value'), 'Gilt – ünï');
    });
  });

  it('a click lands anywhere along a thin tall element', async () => {
    await withPage({ width: 600, height: 400 }, async (page) => {
      await page.goto(URL_);
      await page.waitFor('document.getElementById("rail")');
      const top = await page.click('#rail', { offsetX: 14, offsetY: 4 });
      const bottom = await page.click('#rail', { offsetX: 14, offsetY: 295 });
      assert.ok(top.hit && bottom.hit);
      assert.deepStrictEqual(await page.evaluate('window.hits.rail'), [4, 295]);
    });
  });

  it('a click on an element below the fold scrolls it in and lands', async () => {
    await withPage({ width: 600, height: 400 }, async (page) => {
      await page.goto(URL_);
      await page.waitFor('document.getElementById("far")');
      const r = await page.click('#far');
      assert.ok(r.inView && r.hit);
      assert.strictEqual(await page.evaluate('window.hits.far'), 1);
      assert.ok(await page.evaluate('scrollY') > 0);
    });
  });

  it('choose picks options of a plain select by typing, and the page hears each change', async () => {
    const page_ = `<!doctype html><meta charset="utf-8"><body style="margin:0"><select id="m" style="position:absolute;left:40px;top:40px">
      <option value="strike">Strike</option><option value="sweep">Sweep</option><option value="sweep2">Sweep (Double)</option>
      <option value="shove">Shove</option><option value="tuck">Tuck in</option></select>
      <script>window.heard = []; document.getElementById('m').addEventListener('change', (e) => window.heard.push(e.target.value));</script>`;
    await withPage({ width: 600, height: 400 }, async (page) => {
      await page.goto(`data:text/html;charset=utf-8,${encodeURIComponent(page_)}`);
      await page.waitFor('document.getElementById("m")');
      assert.strictEqual(await page.choose('#m', 'Sweep (D'), 'Sweep (Double)');
      assert.strictEqual(await page.choose('#m', 'Sho'), 'Shove');
      assert.strictEqual(await page.choose('#m', 'Tuck i'), 'Tuck in');
      assert.strictEqual(await page.choose('#m', 'Str'), 'Strike');
      assert.strictEqual(await page.evaluate('document.getElementById("m").value'), 'strike');
      // typing passes through the options on the way ("Sweep" is heard before "Sweep (Double)"): the last four are the choices
      assert.deepStrictEqual((await page.evaluate('window.heard')).slice(-4), ['sweep2', 'shove', 'tuck', 'strike']);
      await assert.rejects(() => page.choose('#m', 'Nothing like it'), /no option starting/);
    });
  });

  // the plain select above is chosen by typing alone, so it never needs the ArrowDown fallback: this one cannot be. Its
  // letters, Enter and mouse-down are stopped (no type-to-select, no open list), so only ArrowDown can move it. macOS opens the list
  // on ArrowDown rather than stepping a closed select, so the fallback has no route there (the letters carry it): skipped on the Mac
  it('choose falls back to ArrowDown when typing cannot move the select, and the change is heard at every step', { skip: process.platform === 'darwin' && 'ArrowDown opens the list on macOS' }, async () => {
    const page_ = `<!doctype html><meta charset="utf-8"><body style="margin:0"><select id="m" style="position:absolute;left:40px;top:40px">
      <option value="strike">Strike</option><option value="sweep">Sweep</option><option value="shove">Shove</option><option value="tuck">Tuck in</option></select>
      <script>window.heard = []; window.keys = [];
      const m = document.getElementById('m');
      m.addEventListener('change', (e) => window.heard.push(e.target.value));
      m.addEventListener('mousedown', (e) => { e.preventDefault(); m.focus(); });
      m.addEventListener('keydown', (e) => { window.keys.push(e.key); if (e.key !== 'ArrowDown') e.preventDefault(); });</script>`;
    await withPage({ width: 600, height: 400 }, async (page) => {
      await page.goto(`data:text/html;charset=utf-8,${encodeURIComponent(page_)}`);
      await page.waitFor('document.getElementById("m")');
      assert.strictEqual(await page.choose('#m', 'Tuck'), 'Tuck in');
      assert.strictEqual(await page.evaluate('document.getElementById("m").value'), 'tuck');
      assert.deepStrictEqual(await page.evaluate('window.heard'), ['sweep', 'shove', 'tuck'], 'the arrows stepped it, one change each');
      const keys = await page.evaluate('window.keys');
      assert.ok(keys.includes('T') && keys.includes('u'), `the letters were typed and refused: ${keys}`);
      assert.ok(keys.includes('Enter'), `Enter was tried before the arrows: ${keys}`);
      assert.strictEqual(keys.filter((k) => k === 'ArrowDown').length, 3, `three ArrowDown presses: ${keys}`);
    });
  });

  it('a click on a covered point reports hit false and the cover gets the click', async () => {
    await withPage({ width: 600, height: 400 }, async (page) => {
      await page.goto(URL_);
      await page.waitFor('document.getElementById("b")');
      await page.evaluate('document.getElementById("cover").style.display = "block"');
      const r = await page.click('#b', { settleMs: 0 });
      assert.strictEqual(r.hit, false);
      assert.deepStrictEqual(await page.evaluate('window.hits.cover'), 1);
      assert.strictEqual((await page.evaluate('window.log')).length, 0);
    });
  });

  it('a click waits for a cover that goes away, then lands on the element (#1059)', async () => {
    await withPage({ width: 600, height: 400 }, async (page) => {
      await page.goto(URL_);
      await page.waitFor('document.getElementById("b")');
      await page.evaluate('document.getElementById("cover").style.display = "block"; setTimeout(() => { document.getElementById("cover").style.display = "none"; }, 500)');
      const r = await page.click('#b');
      assert.strictEqual(r.hit, true);
      assert.deepStrictEqual(await page.evaluate('window.hits.cover'), 0);
      // the button itself heard the whole press, not just a hit test that passed
      assert.deepStrictEqual((await page.evaluate('window.log')).map((e) => e.t), ['mousedown', 'mouseup', 'click'], 'the button got the press, the release and the click');
    });
  });
});


// ---- the run sheet's fight, driven by real input only (Input.dispatchMouseEvent, Input.dispatchKeyEvent,
// Input.insertText): never dispatchEvent, never .click().
const FIXTURE = path.join(__dirname, 'fixtures', 'run-sheet-players');
const SESSION = 'Session 03 - Next';
const PARTY = ['Characters/PCs/Ada Moss.md', 'Characters/PCs/Ben Hart.md'];
const [ADA, BEN] = PARTY;
// the probe, with the error a part's probe threw (body.dataset.probeError, which gm.js catches per part) beside it, for `sane`
const PROBE = '(() => { const p = JSON.parse(document.body.dataset.probe || "null"); if (p) p.probeError = document.body.dataset.probeError || null; return p; })()';
const made = [];
const servers = [];
after(async () => {
  for (const t of servers) { try { await t.close(); } catch { /* closed already */ } }
  for (const d of made) fs.rmSync(d, { recursive: true, force: true });
});

async function start() {
  const vault = fs.mkdtempSync(path.join(os.tmpdir(), 'rs-layout-'));
  made.push(vault);
  fs.cpSync(FIXTURE, vault, { recursive: true });
  // these tests type into the rows' damage box (#916: a setting, off unless set)
  rowBoxOn(vault);
  const picked = pickSession(listSessions(vault), SESSION, vault);
  assert.ok(picked.session, picked.error);
  const t = createTableServer({ vaultPath: vault, session: picked.session, party: PARTY, deps: { delayMs: 20, log: () => {} } });
  const port = await listenLocal(t.server, 0);
  servers.push(t);
  const base = `http://127.0.0.1:${port}`;
  const model = (await (await fetch(`${base}/api/model`)).json()).model;
  return { ...t, vault, base, model };
}
const until = (page, test, ms) => page.waitFor(`(() => { const p = ${PROBE}; return p && (${test}) && p; })()`, ms);
const settled = (page) => until(page, 'p.saved === "Saved" && p.pending === 0');
const rowOf = (p, note) => p.fight.rows.find((r) => r.note === note);
const named = (p, name) => p.fight.rows.find((r) => r.name === name);
// A real click that must land on the element it names.
async function tap(page, sel, opts) {
  const r = await page.click(sel, opts);
  assert.ok(r.inView && r.hit, `click ${sel}: ${JSON.stringify(r)}`);
  return r;
}
// The run sheet (one run sheet, Task 4: the Stage at `/`): beat 1's scene, All here, ⚔ Fight here, + the planned foes,
// all by real clicks (helpers/stage-page.js). The order is up, nothing rolled.
async function fightOn(page, run) {
  await SP.openRunSheet(page, run);
  await SP.startFightHere(page, run.model.beats[0].key);
  // both PCs in the order: under load the fight could start before the second placement landed
  return until(page, `p.fight && p.fight.rows.some((r) => r.note === ${JSON.stringify(ADA)}) && p.fight.rows.some((r) => r.note === ${JSON.stringify(BEN)}) && p.saved === "Saved" && p.pending === 0`);
}
// Both PCs to beat 1's scene, Fight, the PCs' numbers typed, the foes rolled, Start: round 1.
async function startedFight(page, run) {
  let p = await fightOn(page, run);
  for (const [note, v] of [[ADA, '15'], [BEN, '12']]) {
    await tap(page, `[data-fini="${rowOf(p, note).id}"]`);
    await page.type(v);
    await page.key('Enter');
  }
  await settled(page);
  await tap(page, '#fRoll');
  await until(page, 'p.fight.rows.filter((r) => r.in && (r.kind === "foe" || r.kind === "ally")).every((r) => r.ini !== null)');
  await tap(page, '#fNext');
  p = await until(page, 'p.fight.round === 1 && p.saved === "Saved" && p.pending === 0');
  return p;
}
// Type a name in the Add box and take its last item, "+ New".
async function addNew(page, name, count) {
  await tap(page, '#fAddName');
  await page.type(name);
  await page.waitFor('document.querySelector("[data-faddnew]")');
  if (count !== undefined) { await tap(page, '#fAddCount'); await page.type(String(count)); }
  const was = await page.evaluate('document.querySelectorAll("#side ol.to > li[data-frow]").length');
  await tap(page, '[data-faddnew]');
  // the add's rows are in the page at once, its save a moment later, and the redraw the server's answer makes can come
  // under the next press on a slow machine (CI, #908): the next step waits for the add to be saved (#852's rule)
  await until(page, `document.querySelectorAll("#side ol.to > li[data-frow]").length > ${was} && p.saved === "Saved" && p.pending === 0`);
}

describe('the fight: adding anyone, by real input', { skip: browserSkip() }, () => {
  // #888: Linux's and Windows's Chrome draw a number box's spinner over its right half (a bare 3.2rem box on Linux
  // Chromium stepped 1 to 2 on a click 3/4 across), so the click lands there; a text box only places the cursor.
  it('count box: a real click on 1, three quarters across, type 3, gives 3', async () => {
    const run = await start();
    await withPage({ width: 1449, height: 762 }, async (page) => {
      await fightOn(page, run);
      await tap(page, '#fAddName');
      await page.type('Ice Drake');
      const count = await page.box('#fAddCount');
      await tap(page, '#fAddCount', { offsetX: count.width * 0.75 });
      assert.strictEqual(await page.evaluate('document.querySelector("#fAddCount").value'), '1', 'the click stepped nothing');
      await page.type('3');
      assert.strictEqual(await page.evaluate('document.querySelector("#fAddCount").value'), '3', 'the click selected the 1');
      await page.key('Enter');
      await tap(page, '#fAddName');
      await page.key('Enter');
      const p = await until(page, 'p.fight.rows.filter((r) => r.note === "Creatures/Ice Drake.md").length === 3');
      assert.deepStrictEqual(p.errors, []);
    });
  });

  it('after Start, three new rows typed 9 Tab 8 Tab 7 each keep their own number', async () => {
    const run = await start();
    await withPage({ width: 1449, height: 762 }, async (page) => {
      await startedFight(page, run);
      await addNew(page, 'Bouncer', 3);
      let p = await until(page, 'p.fight.rows.filter((r) => /^Bouncer/.test(r.name)).length === 3');
      assert.deepStrictEqual(p.fight.rows.filter((r) => /^Bouncer/.test(r.name)).map((r) => r.ini), [null, null, null]);
      await tap(page, `[data-fini="${named(p, 'Bouncer 1').id}"]`);
      await page.type('9');
      await page.key('Tab');
      await page.type('8');
      await page.key('Tab');
      await page.type('7');
      await page.key('Enter');
      p = await until(page, 'p.saved === "Saved" && p.pending === 0 && p.fight.rows.filter((r) => /^Bouncer/.test(r.name) && r.ini !== null).length === 3');
      assert.deepStrictEqual(['Bouncer 1', 'Bouncer 2', 'Bouncer 3'].map((n) => named(p, n).ini), [9, 8, 7]);
      // each at its sorted place among the others, the turn where it was
      const order = p.fight.rows.filter((r) => r.in).map((r) => r.ini);
      assert.ok(order.indexOf(9) < order.indexOf(8) && order.indexOf(8) < order.indexOf(7));
      assert.deepStrictEqual(p.errors, []);
    });
  });

  // final review P-A1 (re-review ruling): the Add list is in flow, never over the order, so a click meant for a row's
  // name with the list OPEN lands on that name. Esc closes it; a press outside closes it once its click has landed.
  for (const w of [1280, 1449]) {
    it(`${w}: with the Add list open no item lies over a row, and a held click on Ben Hart's name picks him, adding nobody`, async () => {
      const run = await start();
      await withPage({ width: w, height: 762 }, async (page) => {
        const was = await startedFight(page, run);
        const count = was.fight.rows.length;
        const ben = was.fight.rows.find((r) => r.note === BEN);
        const listOpen = () => page.evaluate('document.querySelectorAll("#fHits button").length');
        await tap(page, '#fAddName');
        await page.type('a');
        await page.waitFor('document.querySelector("#fHits button")');
        await page.key('Escape');
        assert.strictEqual(await listOpen(), 0, 'Esc: no list');
        assert.deepStrictEqual(await page.evaluate('[document.activeElement.id, document.activeElement.value]'), ['fAddName', 'a'], 'focus and words stay');
        await page.key('Backspace');
        await page.type('a');
        await page.waitFor('document.querySelector("#fHits button")');
        // the list is open: no item's box meets any row's box
        const overlap = await page.evaluate(`(() => {
          const rows = Array.from(document.querySelectorAll('#side ol.to > li'), (e) => e.getBoundingClientRect());
          const items = Array.from(document.querySelectorAll('#fHits button'), (e) => e.getBoundingClientRect());
          const meet = (a, b) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
          return { items: items.length, hits: items.filter((i) => rows.some((r) => meet(i, r))).length }; })()`);
        assert.ok(overlap.items > 0, 'the list is open');
        assert.strictEqual(overlap.hits, 0, `no list item over a row: ${JSON.stringify(overlap)}`);
        assert.ok((await listOpen()) > 0, 'still open before the click');
        // a held click on Ben Hart's name, the list still open: it is his name the pointer meets
        const r = await page.click(`[data-fpeek="${ben.id}"]`, { holdMs: 90 });
        assert.strictEqual(r.hit, true, 'the name itself is under the pointer');
        const p = await until(page, 'p.saved === "Saved" && p.pending === 0');
        assert.strictEqual(p.fight.rows.length, count, 'nobody added');
        assert.deepStrictEqual(await page.evaluate('[document.querySelector("#acting .why").textContent, document.querySelector("#acting h3").textContent]'), ['picked', 'Ben Hart']);
        await page.waitFor('document.querySelectorAll("#fHits button").length === 0');
        assert.strictEqual(await page.evaluate('document.querySelector("#fAddName").value'), 'a', 'the typed words stay');
        assert.deepStrictEqual(p.errors, []);
      });
    });
  }

  it('Undo takes back an untouched add with a real click; a touched add has no Undo', async () => {
    const run = await start();
    await withPage({ width: 1449, height: 762 }, async (page) => {
      const was = await startedFight(page, run);
      // one run sheet, Task 4: the Stage's "+ the planned foes" is an add of its own, with its own Undo, so the adds here
      // are told apart by their words
      const undoOf = (word) => page.evaluate(`(() => { const s = Array.from(document.querySelectorAll('.fjoins .fj')).find((x) => x.textContent.includes(${JSON.stringify(word)})); const b = s && s.querySelector('[data-fundo]'); return b ? b.dataset.fundo : null; })()`);
      const undos = () => page.evaluate('document.querySelectorAll("[data-fundo]").length');
      const before = await undos();
      await addNew(page, 'Bouncer', 13);
      let p = await until(page, 'p.fight.rows.filter((r) => /^Bouncer/.test(r.name)).length === 13');
      await page.waitFor('document.querySelector("[data-fundo]")');
      const bouncers = await undoOf('Bouncer');
      assert.ok(bouncers, 'the Bouncers\' add has its Undo');
      await tap(page, `[data-fundo="${bouncers}"]`);
      p = await until(page, 'p.fight.rows.filter((r) => /^Bouncer/.test(r.name)).length === 0 && p.saved === "Saved" && p.pending === 0');
      assert.deepStrictEqual(p.fight.rows.map((r) => r.id), was.fight.rows.map((r) => r.id), 'the order is as it was');
      assert.strictEqual(await undos(), before, 'its Undo goes; the others stay');
      await addNew(page, 'Guard', 2);
      p = await until(page, 'p.fight.rows.filter((r) => /^Guard/.test(r.name)).length === 2');
      await tap(page, `[data-fini="${named(p, 'Guard 1').id}"]`);
      await page.type('4');
      await page.key('Enter');
      await until(page, 'p.saved === "Saved" && p.pending === 0 && p.fight.rows.some((r) => r.name === "Guard 1" && r.ini === 4)');
      assert.strictEqual(await undoOf('Guard'), null, 'typed into: no Undo');
      assert.deepStrictEqual((await until(page, 'true')).errors, []);
    });
  });

  it('Same for all: a real click copies a typed max to the untouched copies and the button goes', async () => {
    const run = await start();
    await withPage({ width: 1449, height: 762 }, async (page) => {
      await startedFight(page, run);
      await addNew(page, 'Bouncer', 3);
      let p = await until(page, 'p.fight.rows.filter((r) => /^Bouncer/.test(r.name)).length === 3');
      const one = named(p, 'Bouncer 1');
      await tap(page, `[data-fmax="${one.id}"]`);
      await page.type('30');
      await page.key('Enter');
      p = await until(page, 'p.saved === "Saved" && p.pending === 0 && p.fight.rows.some((r) => r.name === "Bouncer 1" && r.max === 30)');
      await tap(page, `[data-fpeek="${one.id}"]`);
      await page.waitFor('document.querySelector("[data-fsame]")');
      // step 6b Task 23 changed this on purpose (D3): the number is how many will take something, the two copies
      assert.match(await page.evaluate('document.querySelector("[data-fsame]").textContent'), /^Same for all 2$/);
      await tap(page, '[data-fsame]');
      p = await until(page, 'p.saved === "Saved" && p.pending === 0 && p.fight.rows.filter((r) => /^Bouncer/.test(r.name) && r.max === 30).length === 3');
      assert.deepStrictEqual(['Bouncer 2', 'Bouncer 3'].map((n) => named(p, n).hp), [30, 30]);
      // step 6b Task 23 fix round 1 changed this on purpose: the button stays, disabled, saying why
      assert.strictEqual(await page.evaluate('document.querySelector("[data-fsame]").disabled'), true, 'nothing left to copy to');
      assert.match(await page.evaluate('document.querySelector("#acting .samebox").innerText'), /No copy can take these/);
      assert.deepStrictEqual(p.errors, []);
    });
  });
});

// ---- the fight's layout on the run sheet (plan 6a Task 10; one run sheet, Task 4: the Stage's own columns, so the old
// page's rail, pane, grip, folds and preview retired, see retired-tests.md). Real input only; the state a test needs that
// is not what it tests (statuses on a row) comes from another window's actions, never from a synthetic event.
const WYRM = 'Creatures/Glacier Wyrm.md';
// What every layout test holds (no row clipped, no sideways scroll, the probe's layout fields there): helpers/fight-layout.js
// stageSane, the Stage's own fields.
const fightAt = (page, run) => fightOn(page, run);
// Another window's actions, as the server takes them: the page hears them on its stream.
let otherN = 0;
async function fromOther(run, actions) {
  const { stateId } = await (await fetch(`${run.base}/api/state`)).json();
  const res = await fetch(`${run.base}/api/actions`, { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ stateId, base: 0, clientId: 'other-tab', actions: actions.map((a) => ({ id: `o-${++otherN}`, ...a })) }) });
  assert.strictEqual(res.status, 200);
}
const P = (page) => page.evaluate(PROBE);

// Ant, Session 17: a divider between the order and the panel under it, dragged with a real pointer, kept across a reload
describe('the order / panel divider', { skip: browserSkip() }, () => {
  it('drags to give the panel more height, and keeps it after a reload', async () => {
    const run = await start();
    await withPage({ width: 1280, height: 900 }, async (page) => {
      await fightAt(page, run);
      const box = () => page.evaluate('(() => { const s = document.querySelector("#fightHost .fsplit"); const a = document.querySelector("#fightHost .fview .act"); if (!s || !a || !s.offsetHeight) return null; const r = s.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2, act: Math.round(a.getBoundingClientRect().height), order: Math.round(document.querySelector("#fightHost .fview .fo").getBoundingClientRect().height) }; })()');
      const b0 = await box();
      assert.ok(b0, 'the divider shows between the order and the panel');
      await page.drag(b0.x, b0.y, b0.x, b0.y + 60, 10);
      const b1 = await box();
      assert.ok(Math.abs(b1.act - (b0.act - 60)) <= 6, `the order took the height: ${b0.act} -> ${b1.act}`);
      // dragged far past the order's 120 px, it stops there
      const s1 = await box();
      await page.drag(s1.x, s1.y, s1.x, 20, 10);
      const top = await page.evaluate('Math.round(document.querySelector("#fightHost .fview .fo").getBoundingClientRect().height)');
      assert.ok(top >= 118, `the order keeps 120 px: ${top}`);
      await page.drag(s1.x, (await box()).y, s1.x, s1.y, 10);
      // the Stage keeps it in its own layout key, as `fight: { acth }`
      const kept = await page.evaluate('(JSON.parse(localStorage.getItem("stage:layout") || "{}").fight || {}).acth');
      assert.ok(Math.abs(kept - b1.act) <= 6, `kept: ${kept}`);
      await page.goto(`${run.base}/?probe=1`);
      await until(page, 'p.ready && p.fight && p.fight.rows.length > 0');
      const b2 = await box();
      assert.ok(Math.abs(b2.act - b1.act) <= 6, `the split held over a reload: ${b1.act} -> ${b2.act}`);
      // the arrow keys move it too; a double-click puts it back
      // a redraw of the fight view (the reload's late state) can replace the divider and take its focus, so the key is
      // sent with the divider focused, and sent again (focus put back) if the panel has not grown after a moment
      const actH = () => page.evaluate('Math.round(document.querySelector("#fightHost .fview .act").getBoundingClientRect().height)');
      const focusSplit = () => page.evaluate('(() => { const s = document.querySelector("#fightHost .fsplit"); if (s && document.activeElement !== s) s.focus(); return document.activeElement === s; })()');
      let grew = false;
      for (let attempt = 0; attempt < 4 && !grew; attempt++) {
        await page.waitFor('(() => { const s = document.querySelector("#fightHost .fsplit"); if (s) s.focus(); return !!s && document.activeElement === s; })()');
        await page.key('ArrowUp');
        // the panel redraws after the key: wait for it, or a slow machine reads the old height
        grew = await page.waitFor(`Math.round(document.querySelector("#fightHost .fview .act").getBoundingClientRect().height) > ${b2.act}`, 3000).then(() => true, () => false);
      }
      const b3 = await box();
      const after = await page.evaluate('new Promise((r) => requestAnimationFrame(() => r({ h: Math.round(document.querySelector("#fightHost .fview .act").getBoundingClientRect().height), focus: String(document.activeElement && (document.activeElement.className || document.activeElement.tagName)) })))');
      assert.ok(b3.act > b2.act, `ArrowUp: ${b2.act} -> ${b3.act}; a frame later ${after.h}, focus on ${after.focus}, divider refocused: ${await focusSplit()}`);
      await page.mouse('mousePressed', b3.x, b3.y, { clickCount: 2 });
      await page.mouse('mouseReleased', b3.x, b3.y, { clickCount: 2 });
      await page.waitFor('(JSON.parse(localStorage.getItem("stage:layout") || "{}").fight || {}).acth == null');
      assert.deepStrictEqual((await P(page)).errors, []);
    });
  });
});

// #947: another creature's panel opens from the keyboard: Alt+Enter on its row's control, by real key presses. The name is
// a button outside the Tab walk through a row's boxes (#867)
describe('a row\'s panel from the keyboard (#947)', { skip: browserSkip() }, () => {
  it('Alt+Enter on a row\'s tick box opens that row\'s panel; the name is a button out of the Tab order', async () => {
    const run = await start();
    await withPage({ width: 1449, height: 762 }, async (page) => {
      await fightAt(page, run);
      const pick = await page.evaluate(`(() => {
        const head = (document.querySelector('#acting h3') || {}).textContent || '';
        const li = Array.from(document.querySelectorAll('#side ol.to > li[data-frow]')).find((x) => { const n = x.querySelector('[data-fpeek]'); return n && n.textContent !== head && x.querySelector('input[type="checkbox"]'); });
        if (!li) return null;
        const n = li.querySelector('[data-fpeek]');
        return { id: li.dataset.frow, name: n.textContent, tag: n.tagName, tab: n.getAttribute('tabindex'), head };
      })()`);
      assert.ok(pick, 'a row other than the one whose panel shows');
      assert.deepStrictEqual([pick.tag, pick.tab], ['BUTTON', '-1']);
      await page.evaluate(`document.querySelector('#side ol.to > li[data-frow="${pick.id}"] input[type="checkbox"]').focus()`);
      await page.key('Enter', { alt: true });
      await page.waitFor(`(document.querySelector('#acting h3') || {}).textContent === ${JSON.stringify(pick.name)}`);
      // the cursor is still on that row's tick box (or in the panel, for a blank row)
      const at = await page.evaluate(`(() => { const a = document.activeElement; return a ? (a.dataset.ftick || (a.closest('#acting') ? 'panel' : a.tagName)) : null; })()`);
      assert.ok(at === pick.id || at === 'panel', `focus after: ${at}`);
      // the shortcut is announced on the tick box; Alt+Enter on any other control does nothing (both reviews)
      assert.strictEqual(await page.evaluate(`document.querySelector('#side ol.to > li[data-frow="${pick.id}"] input[data-ftick]').getAttribute('aria-keyshortcuts')`), 'Alt+Enter');
      assert.deepStrictEqual((await P(page)).errors, []);
    });
  });
});

// final review P4.6: the switch to the panel beside the order is the order's least width plus the panel's 420 px (one run
// sheet, Task 4: in the Stage's middle, every column open)
describe('the acting panel beside the order', { skip: browserSkip() }, () => {
  it('at 1449 with every column open, the panel is beside the order once the middle holds the order and 420 px', async () => {
    const run = await start();
    await withPage({ width: 1449, height: 762 }, async (page) => {
      const p = await startedFight(page, run);
      assert.deepStrictEqual([p.layout.lfold, p.layout.rfold], [false, false], 'both columns open');
      // the rule, not a width: beside once the middle holds the order's least and the panel's 420. Where fonts run wider
      // (CI's Linux) the order's least grows and the panel goes under
      const room = p.layout.sideW >= p.layout.orderMin + 420;
      assert.strictEqual(p.layout.beside, room, `the middle ${p.layout.sideW}, the order's ${p.layout.orderMin} and the panel's 420`);
      const act = await page.box('#acting');
      if (room) {
        assert.ok(p.layout.actingLeft >= p.layout.orderRight - 1, 'beside, not under');
        assert.ok(act.width >= 420 - 1, `the panel is ${act.width} px wide`);
      } else assert.ok(act.top >= (await page.box('#fOrder')).bottom - 1, 'under the order');
      sane(p, 'every column open at 1449');
    });
  });
});

describe('a press held while the last click is still being handled (#852)', { skip: browserSkip() }, () => {
  // The macOS runner's lost clicks: a click whose handler runs long (a big redraw on a slow machine) leaves the
  // next press waiting; the browser takes that press before the timer the last release set, and the timer ended
  // the new press's hold, so a redraw mid-press (the server's answer to an earlier action) replaced the button and
  // no click fired. Here a click handler is made to run 300 ms, and the next press is sent while it runs.
  it('the next press keeps its hold, and its click lands through a redraw', async () => {
    const run = await start();
    await withPage({ width: 1449, height: 762 }, async (page) => {
      await SP.openRunSheet(page, run);
      await page.evaluate(`window.addEventListener('click', (e) => { if (e.target.id === 'ttl') { const end = performance.now() + 300; while (performance.now() < end); } })`);
      const ttl = await page.box('#ttl');
      // the left column's Fold (the old page's rail Fold)
      const fold = await page.box('#lfold');
      const [x, y] = [fold.left + fold.width / 2, fold.top + fold.height / 2];
      assert.strictEqual((await until(page, 'true')).layout.lfold, false);
      await page.mouse('mouseMoved', ttl.left + 5, ttl.top + 5);
      await page.mouse('mousePressed', ttl.left + 5, ttl.top + 5, { buttons: 1 });
      // the release and the next press go together, so the press waits behind the busy click
      await Promise.all([page.mouse('mouseReleased', ttl.left + 5, ttl.top + 5), page.mouse('mouseMoved', x, y), page.mouse('mousePressed', x, y, { buttons: 1 })]);
      await page.sleep(30);
      await page.evaluate('window.RunSheetPage.render()'); // a redraw mid-press, as the server's answer gives
      await page.sleep(60);
      await page.mouse('mouseReleased', x, y);
      const p = await until(page, 'p.layout.lfold', 3000);
      assert.deepStrictEqual(p.errors, []);
    });
  });
});

describe('a redraw owed to a press (#852, redraw.js)', { skip: browserSkip() }, () => {
  // The held redraw must run once the press is released, even when the released control's own handler asks for no
  // update: the earlier test's release lands on a fold button whose handler redraws by itself, so it passes even if the
  // held request were dropped. Here the press and release are on the page title box, whose handlers ask for nothing
  // (checked by a press with no request first), and the thing watched is a node every redraw replaces (the title's text:
  // the Stage's parts skip a redraw that changes nothing, so the old page's rail link has no twin).
  it('the DOM stays as it was during the hold, and the held redraw runs after a release whose handler asks for none', async () => {
    const run = await start();
    await withPage({ width: 1449, height: 762 }, async (page) => {
      await SP.openRunSheet(page, run);
      const ttl = await page.box('#ttl');
      const [x, y] = [ttl.left + 5, ttl.top + ttl.height / 2];
      const marked = () => page.evaluate('window.__rail.isConnected');
      // the page quiet first: on a loaded runner its own start-up redraws (a late model, the threads) can still be landing,
      // and one of those would replace the title under the control for a reason that is not the press (a macOS CI flake)
      for (let i = 0; i < 25; i++) {
        await page.evaluate('window.__rail = document.querySelector("#ttl").firstChild; true');
        await page.sleep(400);
        if (await marked()) break;
      }
      // control: a press and release alone redraws nothing, so the release's handlers ask for no update
      await page.mouse('mouseMoved', x, y);
      await page.mouse('mousePressed', x, y, { buttons: 1 });
      await page.sleep(80);
      await page.mouse('mouseReleased', x, y);
      await page.sleep(300);
      assert.strictEqual(await marked(), true, 'control: the press and release alone leave the title as it was');
      // the redraw asked for in mid-press (as the server's answer gives it)
      await page.mouse('mouseMoved', x, y);
      await page.mouse('mousePressed', x, y, { buttons: 1 });
      await page.evaluate('window.RunSheetPage.render()');
      await page.sleep(400);
      assert.strictEqual(await marked(), true, 'held: the title is the same node while the button is down');
      assert.strictEqual(await page.evaluate('window.RunSheetPage.pressing()'), true);
      await page.mouse('mouseReleased', x, y);
      await page.waitFor('!window.__rail.isConnected', 3000);
      assert.strictEqual(await page.evaluate('window.RunSheetPage.pressing()'), false);
      assert.deepStrictEqual((await until(page, 'true')).errors, []);
    });
  });
});

describe('10e: the order\'s own scroll', { skip: browserSkip() }, () => {
  it('big fight: Next keeps the turn in the order\'s box, never the page, and the toolbar stays put', async () => {
    const run = await start();
    await withPage({ width: 1449, height: 762 }, async (page) => {
      await startedFight(page, run);
      await addNew(page, 'Bouncer', 8);
      let p = await until(page, 'p.fight.rows.filter((r) => /^Bouncer/.test(r.name)).length === 8 && p.pending === 0');
      assert.ok(p.fight.rows.length >= 14, `${p.fight.rows.length} rows`);
      const look = () => page.evaluate(`(() => {
        const ol = document.querySelector('#side ol.to'); const o = ol.getBoundingClientRect();
        const cur = ol.querySelector('li.cur'); let nx = cur && cur.nextElementSibling; while (nx && nx.classList.contains('bench')) nx = nx.nextElementSibling;
        const r = (e) => e && e.getBoundingClientRect(); const c = r(cur); const n = r(nx);
        const b = document.querySelector('#fNext').getBoundingClientRect(); const at = document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2);
        return { box: [o.top, o.bottom], scrolls: ol.scrollHeight > ol.clientHeight, cur: c && [c.top, c.bottom], next: n && [n.top, n.bottom],
          y: scrollY, nextTop: at === document.querySelector('#fNext') || document.querySelector('#fNext').contains(at), nextIn: b.top >= 0 && b.bottom <= innerHeight,
          act: document.querySelector('#acting').getBoundingClientRect().height };
      })()`);
      let l = await look();
      assert.ok(l.scrolls, 'the order scrolls in its own box');
      for (let i = 1; i <= 10; i++) {
        assert.ok(l.nextTop && l.nextIn, `before Next ${i}: #fNext in view and on top`);
        const turn = p.fight.turn;
        await tap(page, '#fNext');
        p = await until(page, `p.fight.turn !== ${JSON.stringify(turn)} && p.pending === 0`);
        await page.sleep(50);
        l = await look();
        const inBox = (x) => x[0] >= l.box[0] - 0.5 && x[1] <= l.box[1] + 0.5;
        assert.ok(inBox(l.cur), `Next ${i}: the current row ${l.cur} in the box ${l.box}`);
        if (l.next) assert.ok(inBox(l.next), `Next ${i}: the next row ${l.next} in the box ${l.box}`);
        assert.strictEqual(l.y, 0, `Next ${i}: the page did not scroll`);
        assert.ok(l.nextTop && l.nextIn, `Next ${i}: #fNext in view and on top`);
        assert.ok(l.act >= 150, `Next ${i}: the acting panel ${l.act} px`);
      }
      sane(await P(page), 'big fight');
    });
  });
});

// ---- Task 10, fix round 1 (the reviewer's real-input walk): statuses never widen the order (I1), an auto-fold
// holds until a window resize (I2), a pane opened by hand keeps its width (M3), the open preview stays under the
// pane's bar (M4), the preview above the order leaves the rows in view (M5), one move per drag step (M6).
const rowsInBox = (page) => page.evaluate(`(() => { const o = document.querySelector('#side ol.to').getBoundingClientRect();
  const li = Array.from(document.querySelectorAll('#side ol.to > li[data-frow]'), (l) => l.getBoundingClientRect());
  return { all: li.length, seen: li.filter((r) => r.top >= o.top - 0.5 && r.bottom <= o.bottom + 0.5).length }; })()`);

// The Wyrm's statuses as the GM sees them: every chip on its row or its second line, with its words and whether it lies
// whole across the order's box, never clipped sideways (the order scrolls up and down in its own box; one run sheet, Task 4: the Stage's middle is wider than the old page's order, so six fit
// on the row at 1449 on a Mac's fonts; the second line takes the rest only where they do not fit)
const chipsOf = (page, id) => page.evaluate(`(() => { const o = document.querySelector('#side ol.to').getBoundingClientRect();
  const sel = '#side ol.to > li[data-frow="${id}"] .chip, [data-row2="${id}"] .chip';
  return Array.from(document.querySelectorAll(sel), (c) => { const r = c.getBoundingClientRect();
    return { t: c.textContent, seen: r.width > 0 && r.left >= o.left - 0.5 && r.right <= o.right + 0.5 }; }); })()`);
// the first chip the GM can see: where the statuses do not fit on the row (a wider font: Linux at 1449), the row's own
// chips are hidden and the second line names them all
const chipSel = (id) => `#side ol.to > li[data-frow="${id}"] .chip[data-fun]:not([hidden]), [data-row2="${id}"] .chip[data-fun]:not([hidden])`;

describe('10, fix round 1', { skip: browserSkip() }, () => {
  // changed on purpose by the final review (for the GM's eye): statuses that do not fit go on the row's second line
  // by name, where "+N" stood. #842 changed this on purpose: the Wyrm's row lost its recharge and Res, so at 1449 its
  // row holds four statuses; six do not fit, on a Mac's fonts or wider ones
  const SIX = ['Frightened', 'Prone', 'Poisoned', 'Restrained', 'Blinded', 'Charmed'];
  // one run sheet, Task 4: the old page's grip half (60 px each way) retired with the grip; the order's width holds
  it('I1: statuses never widen the order: at 1449 the order\'s least width holds, and every status is named in view', async () => {
    const run = await start();
    await withPage({ width: 1449, height: 762 }, async (page) => {
      let p = await startedFight(page, run);
      const before = { om: p.layout.orderMin, sideW: p.layout.sideW };
      const wyrm = p.fight.rows.find((r) => r.note === WYRM);
      await fromOther(run, SIX.map((add) => ({ type: 'status', fight: p.fight.id, row: wyrm.id, add })));
      p = await until(page, `p.fight.rows.find((r) => r.id === ${JSON.stringify(wyrm.id)}).conds.length === 6`);
      assert.deepStrictEqual({ om: p.layout.orderMin, sideW: p.layout.sideW }, before, 'the order minimum and the fight\'s column did not move');
      assert.ok(!p.layout.lfold && !p.layout.auto.l, 'the left column stays open');
      sane(p, 'six statuses');
      const chips = await chipsOf(page, wyrm.id);
      for (const x of SIX) assert.ok(chips.some((c) => c.t.includes(x) && c.seen), `${x} named in view: ${JSON.stringify(chips)}`);
      await tap(page, `[data-fpeek="${wyrm.id}"]`);
      p = await until(page, 'p.fight.actingName === "Glacier Wyrm"');
      assert.deepStrictEqual(p.fight.actingStatuses, SIX, 'the acting panel lists them all');
      sane(p, 'the Wyrm\'s panel');
      // a status taken off in the acting panel goes from the row too
      await tap(page, '#acting .nums .st');
      p = await until(page, `p.fight.rows.find((r) => r.id === ${JSON.stringify(wyrm.id)}).conds.length === 5`);
      sane(p, 'one removed');
    });
  });

  // final review, for the GM's eye (Part 5 C1): a boss with four statuses reads them all, on its own second line.
  // #842 changed this on purpose: at 1449 the Wyrm's narrower row holds four, so six go there (see I1)
  for (const [w, h, many] of [[1449, 762, SIX], [1280, 762, SIX.slice(0, 4)]]) {
    it(`${w}: ${many.length} statuses on the Wyrm are all named in view, on its row or its second line; the order holds, no row clipped`, async () => {
      const run = await start();
      await withPage({ width: w, height: h }, async (page) => {
        let p = await startedFight(page, run);
        const om = p.layout.orderMin;
        const wyrm = p.fight.rows.find((r) => r.note === WYRM);
        await fromOther(run, many.map((add) => ({ type: 'status', fight: p.fight.id, row: wyrm.id, add })));
        p = await until(page, `p.fight.rows.find((r) => r.id === ${JSON.stringify(wyrm.id)}).conds.length === ${many.length}`);
        // every name is on screen, not clipped: each chip inside the order's box
        const chips = await chipsOf(page, wyrm.id);
        for (const x of many) assert.ok(chips.some((c) => c.t.includes(x) && c.seen), `${x} named in view: ${JSON.stringify(chips)}`);
        assert.strictEqual(p.layout.orderMin, om, 'the order\'s least width did not move');
        // other rows stay one line
        const tall = p.layout.rows.filter((r) => r.id !== wyrm.id && r.line2);
        assert.deepStrictEqual(tall.map((r) => r.name), [], 'no other row has a second line');
        sane(p, `${w}, ${many.length} statuses`);
        // a click on a chip there takes the status off
        await tap(page, chipSel(wyrm.id));
        p = await until(page, `p.fight.rows.find((r) => r.id === ${JSON.stringify(wyrm.id)}).conds.length === ${many.length - 1}`);
        sane(p, `${w}, one taken off`);
      });
    });
  }

});

// #842: a boss's recharge and its Res are spent in the acting panel, not on its row, so a boss fight fits beside the
// open rail at 1280 x 762 (the row's type-in box on, as these tests have it)
// (one run sheet, Task 4: the rail half retired with the rail; the Stage's folds at 1280 are stage-fight-browser's Task 9)
describe('#842: a boss fight at 1280', { skip: browserSkip() }, () => {
  it('1280: every row whole, in view or in the order\'s own scroll; the Wyrm\'s row has LR and LA, its panel the recharge', async () => {
    const run = await start();
    await withPage({ width: 1280, height: 762 }, async (page) => {
      let p = await startedFight(page, run);
      sane(p, '1280 boss fight');
      // one run sheet, Task 4 changed this on purpose: the old page showed all 12 rows beside the open rail; the Stage puts
      // the acting panel under the order at 1280 (the middle is short of the order's least and the panel's 420), so the
      // order scrolls in its own box (10e) and the divider gives it more room. Every row is whole and reachable there.
      const rows = await rowsInBox(page);
      const scrolls = await page.evaluate('(() => { const o = document.querySelector("#side ol.to"); return o.scrollHeight > o.clientHeight + 1; })()');
      assert.ok(rows.seen === rows.all || (scrolls && rows.seen >= 5), `every row in view, or the order scrolls with 5 or more seen: ${JSON.stringify(rows)}`);
      const wyrm = p.fight.rows.find((r) => r.note === WYRM);
      const onRow = await page.evaluate(`(() => { const li = document.querySelector('#side ol.to > li[data-frow="${wyrm.id}"]');
        const n = (s) => li.querySelectorAll(s).length;
        return { lr: n('[data-flr]'), la: n('[data-fla]'), rch: n('[data-frch]'), res: n('[data-fres]') }; })()`);
      assert.ok(onRow.lr > 0 && onRow.la > 0, `LR and LA on the row: ${JSON.stringify(onRow)}`);
      assert.deepStrictEqual([onRow.rch, onRow.res], [0, 0], `no recharge and no Res on the row: ${JSON.stringify(onRow)}`);
      // its panel, peeked by its name, has the recharge (Cold Breath ✓)
      await tap(page, `[data-fpeek="${wyrm.id}"]`);
      p = await until(page, 'p.fight.actingName === "Glacier Wyrm"');
      const rch = await page.evaluate('Array.from(document.querySelectorAll("#acting [data-frch]"), (b) => b.textContent)');
      assert.ok(rch.length > 0 && rch.every((t) => /[✓✗]/.test(t)), `the recharge in the panel: ${JSON.stringify(rch)}`);
      sane(p, '1280 the Wyrm\'s panel');
      // and it works there: a real click spends a ready recharge (#842 review)
      const ready = named(p, 'Glacier Wyrm').recharge.find((x) => x.ready);
      assert.ok(ready, 'the Wyrm has a ready recharge');
      await tap(page, `#acting [data-frch="${wyrm.id}|${ready.name}"]`);
      p = await until(page, `p.fight.rows.find((r) => r.id === ${JSON.stringify(wyrm.id)}).recharge.find((x) => x.name === ${JSON.stringify(ready.name)}).ready === false && p.saved === "Saved" && p.pending === 0`);
      assert.match(await page.evaluate(`document.querySelector('#acting [data-frch="${wyrm.id}|${ready.name}"]').textContent`), /✗/);
    });
  });
});

// ---- stat boxes keep the mouse and the keyboard (plan 6a Task 11; review F1, F4, F5, F6). Real input only.
// A headless page has no window focus, so leaving a box fires no blur or change: `focusEvents` makes it
// behave as the GM's window does.
const sel = (attr, id) => `[${attr}="${id}"]`;
const active = (page) => page.evaluate('(() => { const a = document.activeElement; if (!a || a === document.body) return "body"; const d = a.dataset; return d.fini ? `fini:${d.fini}` : d.fmax ? `fmax:${d.fmax}` : d.fac ? `fac:${d.fac}` : d.fhp ? `fhp:${d.fhp}` : a.id || a.tagName; })()');
const selected = (page) => page.evaluate('(() => { const a = document.activeElement; return a && typeof a.selectionStart === "number" ? [a.selectionStart, a.selectionEnd, a.value.length] : null; })()');
// Counts every moment, between the page's tasks, that focus sits on nothing.
const watchBody = (page) => page.evaluate('window.__body = 0; clearInterval(window.__bodyT); window.__bodyT = setInterval(() => { if (!document.activeElement || document.activeElement === document.body) window.__body++; }, 1); true');
const bodyHits = (page) => page.evaluate('window.__body');
// The fight set up, ready to Start: the PCs' numbers typed, the foes rolled.
async function readyFight(page, run) {
  await page.focusEvents();
  let p = await fightOn(page, run);
  for (const [note, v] of [[ADA, '15'], [BEN, '12']]) {
    await tap(page, sel('data-fini', rowOf(p, note).id));
    await page.type(v);
    await page.key('Enter');
  }
  await settled(page);
  await tap(page, '#fRoll');
  return until(page, 'p.saved === "Saved" && p.pending === 0 && p.fight.rows.filter((r) => r.in && (r.kind === "foe" || r.kind === "ally")).every((r) => r.ini !== null)');
}
const foes = (p) => p.fight.rows.filter((r) => r.kind === 'foe' && r.in && Number.isFinite(r.hp));

describe('stat boxes keep the mouse and the keyboard', { skip: browserSkip() }, () => {
  // held as a quick hand does, and long (fix round 1, I1: the hold lasts until the release, however long)
  for (const holdMs of [90, 500, 1500]) {
    it(`an edited box then a click on Start held ${holdMs} ms: the max is saved and the fight starts`, async () => {
      const run = await start();
      await withPage({ width: 1449, height: 762 }, async (page) => {
        const p0 = await readyFight(page, run);
        const foe = foes(p0)[0];
        await tap(page, sel('data-fmax', foe.id));
        await page.type('77');
        await tap(page, '#fNext', { holdMs });
        const p = await until(page, `p.saved === "Saved" && p.pending === 0 && p.fight.rows.find((r) => r.id === ${JSON.stringify(foe.id)}).max === 77`);
        assert.strictEqual(p.fight.started, true, 'the click on Start was not eaten');
        assert.deepStrictEqual(p.errors, []);
      });
    });
  }

  it('an edited box then a click into another box: both saved, focus never on the page', async () => {
    const run = await start();
    await withPage({ width: 1449, height: 762 }, async (page) => {
      await page.focusEvents();
      let p = await fightOn(page, run);
      const ada = rowOf(p, ADA).id;
      const ben = rowOf(p, BEN).id;
      await tap(page, sel('data-fini', ada));
      await watchBody(page);
      await page.type('15');
      await tap(page, sel('data-fini', ben));
      assert.strictEqual(await active(page), `fini:${ben}`, 'the click put focus in Ben\'s box');
      await page.type('12');
      await page.key('Tab');
      p = await until(page, `p.saved === "Saved" && p.pending === 0 && p.fight.rows.find((r) => r.id === ${JSON.stringify(ada)}).ini === 15 && p.fight.rows.find((r) => r.id === ${JSON.stringify(ben)}).ini === 12`);
      await page.sleep(100);
      assert.notStrictEqual(await active(page), 'body');
      assert.strictEqual(await bodyHits(page), 0, 'focus never sat on the page');
      assert.deepStrictEqual(p.errors, []);
    });
  });

  it('an edited box then a damage entry: the AC is saved and the HP goes down 4', async () => {
    const run = await start();
    await withPage({ width: 1449, height: 762 }, async (page) => {
      await page.focusEvents();
      const p0 = await startedFight(page, run);
      const [one, two] = foes(p0);
      await tap(page, sel('data-fac', one.id));
      await page.type('19');
      await tap(page, sel('data-fhp', two.id));
      assert.strictEqual(await active(page), `fhp:${two.id}`);
      await page.type('-4');
      await page.key('Enter');
      const p = await until(page, `p.saved === "Saved" && p.pending === 0 && p.fight.rows.find((r) => r.id === ${JSON.stringify(one.id)}).ac === 19 && p.fight.rows.find((r) => r.id === ${JSON.stringify(two.id)}).hp === ${two.hp - 4}`);
      assert.deepStrictEqual(p.errors, []);
    });
  });

  it('a redraw during a press does not eat the click', async () => {
    const run = await start();
    await withPage({ width: 1449, height: 762 }, async (page) => {
      await readyFight(page, run);
      const r = await page.box('#fNext');
      const x = r.left + r.width / 2;
      const y = r.top + r.height / 2;
      await page.mouse('mouseMoved', x, y);
      await page.mouse('mousePressed', x, y, { buttons: 1 });
      await page.evaluate('RunSheetPage.render(); true');
      await page.sleep(90);
      await page.mouse('mouseReleased', x, y);
      const p = await until(page, 'p.fight.started && p.saved === "Saved" && p.pending === 0');
      assert.strictEqual(p.fight.round, 1);
    });
  });

  it('max HP and AC pair on the row: three blank Bouncers take 11 Tab 13 six times over', async () => {
    const run = await start();
    await withPage({ width: 1449, height: 762 }, async (page) => {
      await page.focusEvents();
      await startedFight(page, run);
      await addNew(page, 'Bouncer', 3);
      let p = await until(page, 'p.saved === "Saved" && p.pending === 0 && p.fight.rows.filter((r) => /^Bouncer/.test(r.name)).length === 3');
      const ids = ['Bouncer 1', 'Bouncer 2', 'Bouncer 3'].map((n) => named(p, n).id);
      await tap(page, sel('data-fmax', ids[0]));
      await watchBody(page);
      const want = [];
      for (const id of ids) want.push(`fmax:${id}`, `fac:${id}`);
      for (let i = 0; i < 6; i++) {
        assert.strictEqual(await active(page), want[i], `step ${i}: focus in ${want[i]}`);
        await page.type(i % 2 ? '13' : '11');
        await page.key(i === 5 ? 'Enter' : 'Tab');
      }
      p = await until(page, `p.saved === "Saved" && p.pending === 0 && ${JSON.stringify(ids)}.every((id) => { const r = p.fight.rows.find((x) => x.id === id); return r.max === 11 && r.hp === 11 && r.ac === 13; })`);
      await page.sleep(100);
      assert.strictEqual(await bodyHits(page), 0, 'focus never sat on the page');
      assert.deepStrictEqual(p.errors, []);
    });
  });

  it('Shift-Tab goes back along the pairs with the number selected', async () => {
    const run = await start();
    await withPage({ width: 1449, height: 762 }, async (page) => {
      await page.focusEvents();
      const p0 = await startedFight(page, run);
      const [one, two] = foes(p0);
      // two foes next to each other in the order
      const order = Array.from(await page.evaluate('Array.from(document.querySelectorAll("[data-fmax]"), (b) => b.dataset.fmax)'));
      const i = order.indexOf(two.id);
      const prev = order[i - 1];
      assert.ok(prev, 'a row before the second foe');
      await tap(page, sel('data-fmax', two.id));
      await page.key('Tab', { shift: true });
      assert.strictEqual(await active(page), `fac:${prev}`, 'Shift-Tab from max goes to the row above\'s AC');
      let s = await selected(page);
      assert.ok(s[2] > 0 && s[0] === 0 && s[1] === s[2], `the AC is selected: ${s}`);
      await page.key('Tab', { shift: true });
      assert.strictEqual(await active(page), `fmax:${prev}`, 'Shift-Tab from AC goes to the same row\'s max');
      s = await selected(page);
      assert.ok(s[2] > 0 && s[0] === 0 && s[1] === s[2], `the max is selected: ${s}`);
      await page.type('9');
      await page.key('Enter');
      const p = await until(page, `p.saved === "Saved" && p.pending === 0 && p.fight.rows.find((r) => r.id === ${JSON.stringify(prev)}).max === 9`);
      assert.ok(one, 'two foes');
      assert.deepStrictEqual(p.errors, []);
    });
  });

  it('a bad number: marked and kept, the state unchanged, and the next click and entry land', async () => {
    const run = await start();
    await withPage({ width: 1449, height: 762 }, async (page) => {
      await page.focusEvents();
      const p0 = await startedFight(page, run);
      const [one, two] = foes(p0);
      await tap(page, sel('data-fmax', one.id));
      await page.type('40x');
      await tap(page, sel('data-fhp', two.id));
      assert.strictEqual(await active(page), `fhp:${two.id}`, 'the click put focus in the damage box');
      await page.type('-3');
      await page.key('Enter');
      const p = await until(page, `p.saved === "Saved" && p.pending === 0 && p.fight.rows.find((r) => r.id === ${JSON.stringify(two.id)}).hp === ${two.hp - 3}`);
      assert.strictEqual(await active(page), `fhp:${two.id}`, 'focus stays in the damage box');
      assert.strictEqual(p.fight.rows.find((r) => r.id === one.id).max, one.max, 'the state\'s max is unchanged');
      // the words are on the row's second line (final review P4.2)
      const bad = await page.evaluate(`(() => { const b = document.querySelector('${sel('data-fmax', one.id)}'); const m = document.querySelector('[data-row2="${one.id}"] .badnum'); return { v: b.value, inv: b.getAttribute('aria-invalid'), msg: m && m.textContent }; })()`);
      assert.deepStrictEqual(bad, { v: '40x', inv: 'true', msg: 'Not a number: kept as typed' });
      assert.deepStrictEqual(p.errors, []);
    });
  });

  // final review P4.2: the words are seen at every width, a narrow row's too, on the row's second line. One run sheet,
  // Task 4: the old page's fold states retired; the Stage's are 1100 (the page folds the left column) and 1449 (none)
  // the Stage's order scrolls in its own box at 1100 x 762: a row at its foot brings its second line, with the words, up
  // from under the acting panel (a bug found porting this)
  it('a bad number\'s words are on screen beside its row, at 1100 and 1449', async () => {
    const run = await start();
    await withPage({ width: 1100, height: 762 }, async (page) => {
      await page.focusEvents();
      const p0 = await startedFight(page, run);
      const w = 1100;
      await until(page, 'p.layout.auto.l');
      const wyrm = p0.fight.rows.find((r) => r.note === WYRM);
      const seen = () => page.evaluate(`(() => { const m = document.querySelector('[data-row2="${wyrm.id}"] .badnum'); if (!m) return null;
        const r = m.getBoundingClientRect(); const o = document.querySelector('#side ol.to').getBoundingClientRect();
        const top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
        return { text: m.textContent, inside: r.width > 0 && r.left >= o.left - 0.5 && r.right <= o.right + 0.5, top: Boolean(top) && m.contains(top) }; })()`);
      await tap(page, sel('data-fmax', wyrm.id));
      await page.type('40x');
      await page.key('Enter');
      const want = { text: 'Not a number: kept as typed', inside: true, top: true };
      assert.deepStrictEqual(await seen(), want, `the left column folded by the page at ${w}`);
      // every column open: the narrowest middle
      await page.resize(1449, 762);
      let p = await until(page, 'Math.abs(innerWidth - 1449) < 2 && !p.layout.auto.l');
      await page.sleep(150);
      assert.deepStrictEqual(await seen(), want, 'every column open');
      // three statuses too: the second line holds both
      await fromOther(run, ['Frightened', 'Prone', 'Poisoned'].map((add) => ({ type: 'status', fight: p.fight.id, row: wyrm.id, add })));
      p = await until(page, `p.fight.rows.find((r) => r.id === ${JSON.stringify(wyrm.id)}).conds.length === 3`);
      assert.deepStrictEqual(await seen(), want, 'with statuses');
      sane(p, `${w}, a bad number`);
      // a number puts it right: the words go
      await tap(page, sel('data-fmax', wyrm.id));
      await page.type('40');
      await page.key('Enter');
      await until(page, `p.saved === "Saved" && p.pending === 0 && p.fight.rows.find((r) => r.id === ${JSON.stringify(wyrm.id)}).max === 40`);
      assert.strictEqual(await seen(), null);
    });
  });

  // final review P4.1: damage typed and left is not applied, and is marked "Enter applies" until it is
  it('damage typed then Tab or a click away is marked, kept through a redraw, and cleared by Enter or emptying', async () => {
    const run = await start();
    await withPage({ width: 1449, height: 762 }, async (page) => {
      await page.focusEvents();
      const p0 = await startedFight(page, run);
      const [one, two] = foes(p0);
      const mark = (id) => page.evaluate(`(() => { const b = document.querySelector('[data-fhp="${id}"]');
        const m = document.querySelector('[data-row2="${id}"] .pendnum'); return { v: b.value, pending: b.classList.contains('pending'), msg: m && m.textContent }; })()`);
      await tap(page, sel('data-fhp', one.id));
      await page.type('-6');
      await page.key('Tab');
      await tap(page, sel('data-fhp', two.id));
      await page.type('-7');
      await tap(page, sel('data-fmax', one.id));
      let p = await until(page, 'p.saved === "Saved" && p.pending === 0');
      assert.deepStrictEqual([p.fight.rows.find((r) => r.id === one.id).hp, p.fight.rows.find((r) => r.id === two.id).hp], [one.hp, two.hp], 'nothing applied');
      assert.deepStrictEqual(await mark(one.id), { v: '-6', pending: true, msg: 'Enter applies' });
      assert.deepStrictEqual(await mark(two.id), { v: '-7', pending: true, msg: 'Enter applies' });
      // a redraw (another window) keeps both
      await fromOther(run, [{ type: 'setAc', fight: p0.fight.id, row: two.id, ac: 17 }]);
      await until(page, `p.fight.rows.find((r) => r.id === ${JSON.stringify(two.id)}).ac === 17`);
      assert.deepStrictEqual(await mark(one.id), { v: '-6', pending: true, msg: 'Enter applies' });
      // Enter applies it, and the mark goes
      await tap(page, sel('data-fhp', one.id));
      await page.key('Enter');
      p = await until(page, `p.saved === "Saved" && p.pending === 0 && p.fight.rows.find((r) => r.id === ${JSON.stringify(one.id)}).hp === ${one.hp - 6}`);
      assert.deepStrictEqual(await mark(one.id), { v: '', pending: false, msg: null });
      // emptying the other clears its mark, and applies nothing
      await tap(page, sel('data-fhp', two.id));
      await page.key('Backspace');
      await page.key('Backspace');
      await page.key('Backspace');
      assert.deepStrictEqual(await mark(two.id), { v: '', pending: false, msg: null });
      p = await until(page, 'p.saved === "Saved" && p.pending === 0');
      assert.strictEqual(p.fight.rows.find((r) => r.id === two.id).hp, two.hp);
      assert.deepStrictEqual(p.errors, []);
    });
  });

  // final review O4 and O7: the acting panel's words for a blank row, and Same for all's title
  it('a row typed in the fight says to type its numbers here; Same for all says whom it copies to', async () => {
    const run = await start();
    await withPage({ width: 1449, height: 762 }, async (page) => {
      await startedFight(page, run);
      await addNew(page, 'Bouncer', 2);
      let p = await until(page, 'p.fight.rows.filter((r) => /^Bouncer/.test(r.name)).length === 2');
      const one = named(p, 'Bouncer 1');
      await tap(page, `[data-fpeek="${one.id}"]`);
      await page.waitFor('document.querySelector("#acting h3") && document.querySelector("#acting h3").textContent === "Bouncer 1"');
      assert.strictEqual(await page.evaluate('document.querySelector("#acting .warn").textContent'), 'Bouncer 1: no numbers yet: type them here');
      await tap(page, sel('data-fmax', one.id));
      await page.type('12');
      await page.key('Enter');
      p = await until(page, 'p.saved === "Saved" && p.pending === 0 && p.fight.rows.some((r) => r.name === "Bouncer 1" && r.max === 12)');
      // still picked: its panel now offers Same for all
      await page.waitFor('document.querySelector("[data-fsame]")');
      assert.strictEqual(await page.evaluate('document.querySelector("[data-fsame]").title'), 'Copy these numbers (and the HP they give) to the others of this group nobody has typed into, hurt or given a status');
      assert.deepStrictEqual(p.errors, []);
    });
  });

  // Task 13 proof N1: a typed number, then a press on another row's "+ status": the redraw the commit makes keeps the
  // select focused
  for (const holdMs of [90, 600]) {
    it(`a max typed, then a ${holdMs} ms press on another row's "+ status": the select keeps focus and the number is saved`, async () => {
      const run = await start();
      await withPage({ width: 1449, height: 762 }, async (page) => {
        await page.focusEvents();
        const p0 = await startedFight(page, run);
        const [one, two] = foes(p0);
        await tap(page, sel('data-fmax', one.id));
        await page.type('9');
        await tap(page, sel('data-fstatus', two.id), { holdMs });
        const p = await until(page, `p.saved === "Saved" && p.pending === 0 && p.fight.rows.find((r) => r.id === ${JSON.stringify(one.id)}).max === 9`);
        await page.sleep(100);
        assert.strictEqual(await page.evaluate('document.activeElement.dataset.fstatus || document.activeElement.tagName'), two.id, 'the status select has focus');
        assert.deepStrictEqual(p.errors, []);
      });
    });
  }

  // final review P-A4: Esc takes back an edit
  it('a real Esc in a stat box puts its saved number back, sends nothing and keeps focus', async () => {
    const run = await start();
    await withPage({ width: 1449, height: 762 }, async (page) => {
      await page.focusEvents();
      const p0 = await startedFight(page, run);
      const [one, two] = foes(p0);
      await tap(page, sel('data-fmax', one.id));
      await page.type('9');
      await page.key('Escape');
      assert.deepStrictEqual(await page.evaluate(`[document.activeElement.dataset.fmax, document.activeElement.value, document.activeElement.selectionStart, document.activeElement.selectionEnd]`),
        [one.id, String(one.max), 0, String(one.max).length], 'the saved number, selected, focus kept');
      await tap(page, sel('data-fhp', two.id));
      let p = await until(page, 'p.saved === "Saved" && p.pending === 0');
      await page.sleep(150);
      p = await until(page, 'p.saved === "Saved" && p.pending === 0');
      assert.strictEqual(p.fight.rows.find((r) => r.id === one.id).max, one.max, 'nothing sent');
      // a bad number too: Esc takes back the words and the mark
      await tap(page, sel('data-fac', one.id));
      await page.type('1x');
      await page.key('Tab');
      await tap(page, sel('data-fac', one.id));
      await page.key('Escape');
      assert.deepStrictEqual(await page.evaluate(`(() => { const b = document.querySelector('${sel('data-fac', one.id)}'); return [b.value, b.getAttribute('aria-invalid'), Boolean(document.querySelector('[data-row2="${one.id}"] .badnum'))]; })()`),
        [String(one.ac), null, false]);
      assert.deepStrictEqual(p.errors, []);
    });
  });

  // The 9 Tab 8 Tab 7 flake: a redraw (here another window's) that removes a box holding a typed number
  // fires its change in the middle of setting innerHTML; a commit from there redrew inside the redraw, threw,
  // and left focus on nothing, so the next Tab went to Roll.
  it('a redraw while a number is typed keeps it, sends nothing and throws nothing', async () => {
    const run = await start();
    await withPage({ width: 1449, height: 762 }, async (page) => {
      await page.focusEvents();
      const p0 = await startedFight(page, run);
      const [one, two] = foes(p0);
      for (const [k, typed] of [['data-fmax', '45'], ['data-fini', '3']]) {
        await tap(page, sel(k, one.id));
        await page.evaluate('document.activeElement.select(); true'); // this test is not about the click's select
        await page.type(typed);
        const ini = 30 + typed.length;
        await fromOther(run, [{ type: 'setInit', fight: p0.fight.id, row: two.id, ini }]);
        const p = await until(page, `p.fight.rows.find((r) => r.id === ${JSON.stringify(two.id)}).ini === ${ini}`);
        assert.deepStrictEqual(p.errors, [], `${k}: no script errors`);
        assert.strictEqual(await active(page), `${k.slice(5)}:${one.id}`, `${k}: focus kept`);
        assert.strictEqual(await page.evaluate(`document.querySelector('${sel(k, one.id)}').value`), typed, `${k}: the words kept`);
        const r = p.fight.rows.find((x) => x.id === one.id);
        assert.strictEqual(k === 'data-fmax' ? r.max : r.ini, k === 'data-fmax' ? one.max : one.ini, `${k}: nothing sent`);
        await page.key('Enter');
        await until(page, `p.saved === "Saved" && p.pending === 0 && p.fight.rows.find((r) => r.id === ${JSON.stringify(one.id)}).${k === 'data-fmax' ? 'max' : 'ini'} === ${Number(typed)}`);
      }
    });
  });

  // fix round 1, M1: a box another window's redraw removes for good still sends its number
  it('a max typed in a row another window unticks is saved, and focus is not on the page', async () => {
    const run = await start();
    await withPage({ width: 1449, height: 762 }, async (page) => {
      await page.focusEvents();
      const p0 = await startedFight(page, run);
      const foe = foes(p0)[0];
      await tap(page, sel('data-fmax', foe.id));
      await page.type('14');
      await fromOther(run, [{ type: 'fightTick', fight: p0.fight.id, row: foe.id, in: false }]);
      const p = await until(page, `p.saved === "Saved" && p.pending === 0 && p.fight.rows.find((r) => r.id === ${JSON.stringify(foe.id)}).in === false && p.fight.rows.find((r) => r.id === ${JSON.stringify(foe.id)}).max === 14`);
      await page.sleep(100);
      assert.notStrictEqual(await active(page), 'body', 'focus went somewhere sensible');
      assert.deepStrictEqual(p.errors, []);
    });
  });

  // fix round 1, M2: a marked box gives way to a newer number
  it('a bad number\'s words give way to a newer number from another window', async () => {
    const run = await start();
    await withPage({ width: 1449, height: 762 }, async (page) => {
      await page.focusEvents();
      const p0 = await startedFight(page, run);
      const [one, two] = foes(p0);
      await tap(page, sel('data-fmax', one.id));
      await page.type('40x');
      await tap(page, sel('data-fhp', two.id));
      const look = () => page.evaluate(`(() => { const b = document.querySelector('${sel('data-fmax', one.id)}'); return { v: b.value, inv: b.getAttribute('aria-invalid'), msg: Boolean(document.querySelector('[data-row2="${one.id}"] .badnum')) }; })()`);
      // an unrelated redraw keeps the mark
      await fromOther(run, [{ type: 'setAc', fight: p0.fight.id, row: two.id, ac: 17 }]);
      await until(page, `p.fight.rows.find((r) => r.id === ${JSON.stringify(two.id)}).ac === 17`);
      assert.deepStrictEqual(await look(), { v: '40x', inv: 'true', msg: true });
      await fromOther(run, [{ type: 'setMax', fight: p0.fight.id, row: one.id, max: 50 }]);
      const p = await until(page, `p.fight.rows.find((r) => r.id === ${JSON.stringify(one.id)}).max === 50`);
      assert.deepStrictEqual(await look(), { v: '50', inv: null, msg: false });
      assert.deepStrictEqual(p.errors, []);
    });
  });

  it('a click into the focused max box selects it: 20 Enter, click, 21 gives 21', async () => {
    const run = await start();
    await withPage({ width: 1449, height: 762 }, async (page) => {
      await page.focusEvents();
      const p0 = await startedFight(page, run);
      const foe = foes(p0)[0];
      const box = sel('data-fmax', foe.id);
      await tap(page, box);
      await page.type('20');
      await page.key('Enter');
      await until(page, `p.saved === "Saved" && p.pending === 0 && p.fight.rows.find((r) => r.id === ${JSON.stringify(foe.id)}).max === 20`);
      assert.strictEqual(await active(page), `fmax:${foe.id}`, 'still in the box');
      await tap(page, box, { offsetX: 12 });
      // as a hand types only after the click: the page's re-select (a timer after the release) has run first (#852)
      await page.waitFor(`(() => { const e = document.querySelector('${box}'); return e.selectionStart === 0 && e.selectionEnd === e.value.length; })()`);
      await page.type('21');
      assert.strictEqual(await page.evaluate(`document.querySelector('${box}').value`), '21');
      await page.key('Enter');
      await until(page, `p.saved === "Saved" && p.pending === 0 && p.fight.rows.find((r) => r.id === ${JSON.stringify(foe.id)}).max === 21`);
    });
  });

  it('every number box selects on a real click: one digit typed is that digit', async () => {
    const run = await start();
    await withPage({ width: 1449, height: 762 }, async (page) => {
      await page.focusEvents();
      const p0 = await startedFight(page, run);
      const foe = foes(p0)[0];
      for (const [box, digit] of [[sel('data-fini', foe.id), '7'], [sel('data-fmax', foe.id), '8'], [sel('data-fac', foe.id), '6']]) {
        await tap(page, '#fAddName');
        const before = await page.evaluate(`document.querySelector('${box}').value`);
        assert.ok(before.length > 0, `${box} holds a number`);
        // the click lands inside the number, as a hand would, not at its start
        const b = await page.box(box);
        await tap(page, box, { offsetX: Math.min(b.width - 4, 14) });
        await page.type(digit);
        assert.strictEqual(await page.evaluate(`document.querySelector('${box}').value`), digit, `${box}: a click selects ${before}`);
        await page.key('Enter');
        await settled(page);
      }
      await tap(page, '#fAddName');
      await page.type('Ice Drake');
      await tap(page, '#fAddCount');
      await page.type('3');
      assert.strictEqual(await page.evaluate('document.querySelector("#fAddCount").value'), '3');
      assert.deepStrictEqual((await P(page)).errors, []);
    });
  });
});

// PRENTICE's PR review 2 (D1-D3 and a note), by real input
describe('Esc and N, from the review of the fixes', { skip: browserSkip() }, () => {
  it('D1: after Esc, a click back into the box selects it, so 41 replaces the number', async () => {
    const run = await start();
    await withPage({ width: 1449, height: 762 }, async (page) => {
      await page.focusEvents();
      const p0 = await startedFight(page, run);
      const [one] = foes(p0);
      const box = sel('data-fmax', one.id);
      await tap(page, box);
      await page.type('9');
      await page.key('Escape');
      await tap(page, box);
      // real key presses, as a GM's hands type
      await page.key('4');
      await page.key('1');
      await page.key('Enter');
      const p = await until(page, `p.saved === "Saved" && p.pending === 0 && p.fight.rows.find((r) => r.id === ${JSON.stringify(one.id)}).max !== ${one.max}`);
      assert.strictEqual(p.fight.rows.find((r) => r.id === one.id).max, 41);
      assert.deepStrictEqual(p.errors, []);
    });
  });

  // one run sheet, Task 4: the old page's J is the Stage's N, its jot box the Note box (#noteIn)
  it('D2: a letter on a status list picks no status', async () => {
    const run = await start();
    await withPage({ width: 1449, height: 762 }, async (page) => {
      await page.focusEvents();
      const p0 = await startedFight(page, run);
      const [one] = foes(p0);
      await tap(page, sel('data-fstatus', one.id));
      await page.key('Escape');
      assert.strictEqual(await page.evaluate('document.activeElement.dataset.fstatus || ""'), one.id, 'the list has focus');
      await page.key('p');
      await page.sleep(200);
      let p = await P(page);
      assert.deepStrictEqual(p.fight.rows.find((r) => r.id === one.id).conds, [], 'p picked nothing');
      await page.key('n');
      await page.sleep(200);
      p = await P(page);
      assert.deepStrictEqual(p.fight.rows.find((r) => r.id === one.id).conds, [], 'n picked nothing');
      assert.deepStrictEqual(p.errors, []);
    });
  });

  it('D2: N on a status list goes to the Note box, and picks no status', async () => {
    const run = await start();
    await withPage({ width: 1449, height: 762 }, async (page) => {
      await page.focusEvents();
      const p0 = await startedFight(page, run);
      const [one] = foes(p0);
      await tap(page, sel('data-fstatus', one.id));
      await page.key('Escape');
      assert.strictEqual(await page.evaluate('document.activeElement.dataset.fstatus || ""'), one.id, 'the list has focus');
      await page.key('p');
      await page.sleep(200);
      let p = await P(page);
      assert.deepStrictEqual(p.fight.rows.find((r) => r.id === one.id).conds, [], 'p picked nothing');
      await page.key('n');
      await page.waitFor('document.activeElement && document.activeElement.id === "noteIn"');
      p = await P(page);
      assert.deepStrictEqual(p.fight.rows.find((r) => r.id === one.id).conds, [], 'no status added');
      assert.strictEqual(await page.evaluate('document.querySelector("#noteIn").value'), '', 'the N is not typed into it');
      assert.deepStrictEqual(p.errors, []);
    });
  });

  // #867: on Windows's and Linux's Chrome an arrow on a closed list changes it at once, firing `change`; a GM arrowing
  // through the statuses to read them added one per press. Now the arrows only move the list; Enter adds what it shows,
  // Escape puts it back. macOS opens its own menu on ArrowDown (headless draws none), so the arrows move nothing there.
  it('#867: arrows on a closed status list add nothing; Enter adds the one shown, Esc adds none', async () => {
    const run = await start();
    await withPage({ width: 1449, height: 762 }, async (page) => {
      const p0 = await startedFight(page, run);
      const [one] = foes(p0);
      await arrowStatus(page, sel('data-fstatus', one.id), async () => (await P(page)).fight.rows.find((r) => r.id === one.id).conds);
      assert.deepStrictEqual((await P(page)).errors, []);
    });
  });

  it('D3: Esc empties damage typed and left, and clears its mark', async () => {
    const run = await start();
    await withPage({ width: 1449, height: 762 }, async (page) => {
      await page.focusEvents();
      const p0 = await startedFight(page, run);
      const [one] = foes(p0);
      const box = sel('data-fhp', one.id);
      await tap(page, box);
      await page.type('-4');
      await page.waitFor(`document.querySelector('${box}').classList.contains('pending')`);
      await page.key('Escape');
      assert.deepStrictEqual(await page.evaluate(`(() => { const b = document.querySelector('${box}'); return [b.value, b.classList.contains('pending'), document.activeElement === b]; })()`), ['', false, true]);
      const p = await settled(page);
      assert.strictEqual(p.fight.rows.find((r) => r.id === one.id).hp, one.hp, 'no damage applied');
      assert.deepStrictEqual(p.errors, []);
    });
  });

  it('the Add box opens its list again on a click back in, as the Move box does', async () => {
    const run = await start();
    await withPage({ width: 1449, height: 762 }, async (page) => {
      await startedFight(page, run);
      await tap(page, '#fAddName');
      await page.type('Ben');
      await page.waitFor('document.querySelector("#fHits button")');
      await page.key('Escape');
      await page.waitFor('!document.querySelector("#fHits button")');
      await tap(page, '#fRoll');
      await tap(page, '#fAddName');
      await page.waitFor('document.querySelector("#fHits button")');
      assert.strictEqual(await page.evaluate('document.querySelector("#fAddName").value'), 'Ben', 'the words stay');
    });
  });
});

// ---- step 6b Task 23 for D&D: Tab past the end (D2), rows held while typed (D3c), Same for all field by field (D3).
// CoC's and GURPS's are in run-sheet-fight-systems-browser.test.js.
describe('D&D: Tab, held rows and Same for all (step 6b Task 23), by real input', { skip: browserSkip() }, () => {
  const pcFigures = (p) => p.fight.rows.filter((r) => r.kind === 'pc').map((r) => [r.name, r.ini, r.hp, r.max, r.ac]);
  async function setUp(page, run) {
    return fightOn(page, run);
  }
  const bouncers = async (page, n) => {
    await addNew(page, 'Bouncer', n);
    return until(page, `p.saved === "Saved" && p.pending === 0 && p.fight.rows.filter((r) => /^Bouncer /.test(r.name)).length === ${n}`);
  };
  async function typeIn(page, s, v, key = 'Enter') {
    await tap(page, s);
    await page.waitFor(`document.activeElement === document.querySelector(${JSON.stringify(s)})`, 2000);
    await page.type(String(v));
    await page.key(key);
    return settled(page);
  }

  it('Add Bouncer ×3, then 10 Tab 9 Tab 8 Tab before Start: focus on Start, no PC figure changed, never a seen button', async () => {
    const run = await start();
    await withPage({ width: 1449, height: 762 }, async (page) => {
      await setUp(page, run);
      let p = await bouncers(page, 3);
      const pcs = pcFigures(p);
      const b = [1, 2, 3].map((i) => named(p, `Bouncer ${i}`).id);
      await tap(page, sel('data-fini', b[0]));
      const went = [];
      for (const v of ['10', '9', '8']) { await page.type(v); await page.key('Tab'); went.push(await where(page)); }
      assert.deepStrictEqual(went, [`data-fini=${b[1]}`, `data-fini=${b[2]}`, '#fNext']);
      p = await until(page, `p.saved === "Saved" && p.pending === 0 && p.fight.rows.find((r) => r.id === ${JSON.stringify(b[2])}).ini === 8`);
      assert.deepStrictEqual(b.map((id) => p.fight.rows.find((r) => r.id === id).ini), [10, 9, 8]);
      assert.deepStrictEqual(pcFigures(p), pcs);
      assert.strictEqual(p.fight.started, false);
    });
  });

  it('the same after Start: focus stays on the last box with its number selected; Enter commits it and ends no turn', async () => {
    const run = await start();
    await withPage({ width: 1449, height: 762 }, async (page) => {
      await startedFight(page, run);
      let p = await bouncers(page, 3);
      const turn = [p.fight.turn, p.fight.round];
      const b = [1, 2, 3].map((i) => named(p, `Bouncer ${i}`).id);
      await tap(page, sel('data-fini', b[0]));
      const went = [];
      for (const v of ['10', '9', '8']) { await page.type(v); await page.key('Tab'); went.push(await where(page)); }
      assert.deepStrictEqual(went, [`data-fini=${b[1]}`, `data-fini=${b[2]}`, `data-fini=${b[2]}`]);
      assert.deepStrictEqual(await picked(page), ['8', 0, 1]);
      await page.key('Enter');
      p = await until(page, `p.saved === "Saved" && p.pending === 0 && p.fight.rows.find((r) => r.id === ${JSON.stringify(b[2])}).ini === 8 && p.fight.rows.every((r) => !r.held)`);
      assert.deepStrictEqual([p.fight.turn, p.fight.round], turn, 'no turn ended');
      assert.strictEqual(await where(page), `data-fini=${b[2]}`);
    });
  });

  // Task 23b B2: D&D's line for a row with numbers and no block stays (CoC and GURPS say nothing, their rows are complete)
  it('a row with HP and no stat block says "No stat block in the vault." in its panel', async () => {
    const run = await start();
    await withPage({ width: 1449, height: 762 }, async (page) => {
      await setUp(page, run);
      let p = await bouncers(page, 2);
      const id = named(p, 'Bouncer 1').id;
      p = await typeIn(page, `[data-fmax="${id}"]`, 10);
      await tap(page, `[data-fpeek="${id}"]`);
      await until(page, 'p.fight.actingName === "Bouncer 1"');
      assert.strictEqual(await page.evaluate(`(() => { const w = document.querySelector('#acting .warn'); return w && w.textContent; })()`), 'No stat block in the vault.');
    });
  });

  it('with the source blank Same for all is disabled and "Type a number first" is on screen beside it; the copies\' typed initiatives are kept', async () => {
    const run = await start();
    await withPage({ width: 1449, height: 762 }, async (page) => {
      await startedFight(page, run);
      let p = await bouncers(page, 3);
      const b = [1, 2, 3].map((i) => named(p, `Bouncer ${i}`).id);
      p = await typeIn(page, sel('data-fini', b[1]), 9);
      p = await typeIn(page, sel('data-fini', b[2]), 8);
      await tap(page, `[data-fpeek="${b[0]}"]`);
      await until(page, 'p.fight.actingName === "Bouncer 1"');
      assert.strictEqual(await page.evaluate(`document.querySelector('#acting [data-fsame="${b[0]}"]').disabled`), true);
      assert.match(await page.evaluate('document.querySelector("#acting .samebox").innerText'), /Same for all\s*Type a number first/);
      p = await settled(page);
      assert.deepStrictEqual([named(p, 'Bouncer 2').ini, named(p, 'Bouncer 3').ini], [9, 8]);
    });
  });

  // D3 and review Part 2: once the copies had a typed initiative, Same for all was not offered at all (initiative first is
  // the natural order at a table); now it is, counts them, and copies the rest
  it('copies with typed initiatives: Same for all is offered, counts them, and each takes the source\'s max HP and AC', async () => {
    const run = await start();
    await withPage({ width: 1449, height: 762 }, async (page) => {
      await startedFight(page, run);
      let p = await bouncers(page, 3);
      const b = [1, 2, 3].map((i) => named(p, `Bouncer ${i}`).id);
      p = await typeIn(page, sel('data-fini', b[1]), 9);
      p = await typeIn(page, sel('data-fini', b[2]), 8);
      p = await typeIn(page, sel('data-fmax', b[0]), 22, 'Tab');
      assert.strictEqual(await where(page), `data-fac=${b[0]}`);
      await page.type('13');
      await page.key('Enter');
      p = await until(page, `p.saved === "Saved" && p.pending === 0 && p.fight.rows.find((r) => r.id === ${JSON.stringify(b[0])}).ac === 13`);
      await tap(page, `[data-fpeek="${b[0]}"]`);
      await until(page, 'p.fight.actingName === "Bouncer 1"');
      assert.strictEqual(await page.evaluate(`document.querySelector('#acting [data-fsame="${b[0]}"]').textContent`), 'Same for all 2');
      await tap(page, `#acting [data-fsame="${b[0]}"]`);
      p = await until(page, `p.saved === "Saved" && p.pending === 0 && p.fight.rows.find((r) => r.id === ${JSON.stringify(b[2])}).max === 22`);
      assert.deepStrictEqual(['Bouncer 2', 'Bouncer 3'].map((n) => [named(p, n).ini, named(p, n).max, named(p, n).hp, named(p, n).ac]), [[9, 22, 22, 13], [8, 22, 22, 13]]);
      assert.strictEqual(await page.evaluate('document.querySelector("#acting [data-fsame]").disabled'), true, 'nothing left to copy');
      assert.match(await page.evaluate('document.querySelector("#acting .samebox").innerText'), /Same for all\s*No copy can take these/);
    });
  });

  it('a held number is placed before Start sorts (Start pressed straight from the column)', async () => {
    const run = await start();
    await withPage({ width: 1449, height: 762 }, async (page) => {
      await setUp(page, run);
      await addNew(page, 'Bouncer');
      let p = await until(page, 'p.saved === "Saved" && p.pending === 0 && p.fight.rows.some((r) => r.name === "Bouncer")');
      await tap(page, sel('data-fini', named(p, 'Bouncer').id));
      await page.type('30');
      await tap(page, '#fNext');
      await page.waitFor('document.querySelector("#fStartAnyway") || JSON.parse(document.body.dataset.probe).fight.started');
      if (await page.evaluate('Boolean(document.querySelector("#fStartAnyway"))')) await tap(page, '#fStartAnyway');
      p = await until(page, 'p.fight.started && p.saved === "Saved" && p.pending === 0');
      assert.strictEqual(named(p, 'Bouncer').ini, 30);
      const n = p.fight.rows.filter((r) => r.in && r.ini !== null).map((r) => r.ini);
      assert.ok(n.every((v, i) => i === 0 || n[i - 1] >= v), `sorted: ${n}`);
      assert.strictEqual(p.fight.rows.filter((r) => r.in && r.kind !== 'lair')[0].name, 'Bouncer');
    });
  });

});

// Task 9 fix round 1: "/" reaches the find box from anywhere (never while typing in a box). One run sheet, Task 4: the old
// page's rail, pane and one-column placements retired; the Stage's find box is in its left column, which a fight at 1100
// folds. Find by the keyboard is A 3.11, built in Task 10.
describe('the find box from the keyboard', { skip: browserSkip() }, () => {
  it('1100, in a fight with the left column folded: "/" reaches the find box, on screen; Enter opens the first hit; "/" typed in a box is a slash', async () => {
    const run = await start();
    await withPage({ width: 1100, height: 762 }, async (page) => {
      let p = await fightAt(page, run);
      p = await until(page, 'p.layout.auto.l');
      // focus off any box: a click on the fight's round line
      await tap(page, '#fOrder .fh b');
      await page.key('/');
      await page.waitFor('document.activeElement && document.activeElement.id === "findIn"', 2000);
      const v = await page.evaluate('(() => { const r = document.getElementById("findIn").getBoundingClientRect(); return r.width > 0 && r.left >= 0 && r.right <= innerWidth && r.top >= 0 && r.bottom <= innerHeight; })()');
      assert.strictEqual(v, true, 'the box is on screen');
      assert.strictEqual(await page.evaluate('document.getElementById("findIn").value'), '', 'the slash is not typed');
      await page.type('chapel');
      await page.waitFor('document.querySelector("#find [data-hit]")');
      await page.key('Enter');
      // Find's note reads in the right column (#noteView)
      await page.waitFor('/The Chapel Yard/.test((document.querySelector("#noteView .nvname") || {}).textContent || "")');
      sane(await P(page), '1100 fight, find');
      await page.key('Escape');
      // "/" opened the folded column over the middle; its Fold closes it again
      assert.strictEqual((await P(page)).layout.over.l, true, 'the left column is open over the middle');
      await tap(page, '#lfold');
      await until(page, '!p.layout.over.l && p.layout.auto.l');
      await tap(page, '#fAddName');
      await page.key('/');
      assert.strictEqual(await page.evaluate('document.getElementById("fAddName").value'), '/');
    });
  });
});

// Task 9 fix round 1 (audit S7 in a fight): the cut's points take missed and overtaken as the beat's do
describe('S7 in a fight: the cut\'s points', { skip: browserSkip() }, () => {
  it('missed and overtaken are settable on the cut, and one click on the box clears either', async () => {
    const run = await start();
    const b = run.model.beats[0];
    assert.ok((b.points || []).length, 'the first beat has points');
    const key = b.points[0].key;
    await withPage({ width: 1449, height: 762 }, async (page) => {
      await fightAt(page, run);
      const li = '#fightCut ul.pts li:first-child';
      const mark = async () => { await settled(page); const s = (await (await fetch(`${run.base}/api/state`)).json()).state; return (s.points[key] || {}).mark || ''; };
      await tap(page, `${li} [data-ptalt="missed"]`);
      assert.strictEqual(await mark(), 'missed');
      await tap(page, `${li} [data-ptalt="overtaken"]`);
      assert.strictEqual(await mark(), 'overtaken');
      await tap(page, `${li} .ptb[data-pt]`);
      assert.strictEqual(await mark(), '', 'one click on the box clears it');
      await tap(page, `${li} .pt-t`);
      assert.strictEqual(await mark(), 'landed', 'the words take the click');
      sane(await P(page), 'cut points');
    });
  });
});

// Task 9 fix round 2: the Add box's Enter took nearCast's surname-only top hit ("Mary Goodwin" added Peter Goodwin).
// A known note wins on Enter only on a word start or a near typo (FM.enterChoice); otherwise Enter adds a blank row by
// the typed name. The list a click picks from is unchanged.
describe('the Add box\'s Enter', { skip: browserSkip() }, () => {
  it('a shared surname adds a blank row; a word start or a near typo adds the note', async () => {
    const run = await start();
    // Garrick Fell, in no beat of this Plan, so not in the fight already
    const FELL = 'Characters/NPCs/Garrick Fell.md';
    await withPage({ width: 1449, height: 762 }, async (page) => {
      await fightAt(page, run);
      const enter = async (text, test) => {
        await tap(page, '#fAddName');
        await page.type(text);
        await page.waitFor('document.querySelector("#fHits button")');
        await page.key('Enter');
        return until(page, `p.saved === "Saved" && p.pending === 0 && (${test})`);
      };
      // the list still offers Garrick Fell for a click
      await tap(page, '#fAddName');
      await page.type('Mary Fell');
      await page.waitFor(`document.querySelector('#fHits [data-faddpick="${FELL}"]')`);
      await page.key('Enter');
      let p = await until(page, 'p.saved === "Saved" && p.pending === 0 && p.fight.rows.some((r) => r.name === "Mary Fell")');
      const mary = p.fight.rows.find((r) => r.name === 'Mary Fell');
      assert.strictEqual(mary.note || null, null, 'a blank row, no note');
      assert.ok(!p.fight.rows.some((r) => r.note === FELL), 'Garrick Fell is not added');
      p = await enter('Garick Fell', `p.fight.rows.some((r) => r.note === ${JSON.stringify(FELL)})`);
      assert.strictEqual(p.fight.rows.filter((r) => r.note === FELL).length, 1, 'a near typo adds the note');
      const FEN = 'Characters/NPCs/Sister Fen.md';
      p = await enter('Sister F', `p.fight.rows.some((r) => r.note === ${JSON.stringify(FEN)})`);
      assert.ok(!p.fight.rows.some((r) => r.name === 'Sister F'), 'a word start adds the note, not a blank row');
      assert.deepStrictEqual(p.errors, []);
    });
  });
});
