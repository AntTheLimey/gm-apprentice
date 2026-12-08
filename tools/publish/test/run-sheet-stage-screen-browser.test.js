'use strict';
// The Stage panel (the top of the middle): the players' real screen, scaled, with the GM's controls over each panel (the
// Stage prototype's tiles), in a real browser against the real server, by real input only (helpers/cdp.js clicks, keys
// and mouse moves, never dispatchEvent or .click()). What is checked:
// - a scene picked but not up is drawn dashed beside the live panels, "Building: <scene>. + adds to it." above; ▶ Put it
//   up on it puts it up; a click on a panel selects its scene and "Details below ↓" follows;
// - the GM's × and ⤢ sit on the players' own faces in the frame (the layer draws no face of its own); × takes a person
//   out of the scene and a PC off; ⤢ puts the face over everything (the overlay's own Take it down takes it down);
// - the name renames on a click (Enter saves, Esc cancels);
// - the package down the right edge: a map the players may see goes over everything, the Keeper's half only reads;
//   × on hover takes it out of the scene;
// - "+ Planned for this beat (n)" adds a planned person; "+ New panel: find a place" opens Find while fewer than four
//   are up; a place with no picture has its name across the panel; Fight starts the scene's fight and the panel then says
//   "In the fight"; Take down takes it down.
// The vault is the players fixture, Session 02, with its Plan swapped for one built for these.
const { describe, it, after } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createTableServer, listenLocal } = require('../lib/run-sheet/server');
const { listSessions, pickSession } = require('../lib/run-sheet/sessions');
const { browserSkip } = require('./helpers/browser');
const { withPage } = require('./helpers/cdp');
const { PROBE, q, settled, openRunSheet, tap, selectScene, choose } = require('./helpers/stage-page');

const FIXTURE = path.join(__dirname, 'fixtures', 'run-sheet-players');
const S2 = 'Chapters/Chapter 1/Sessions/Session 02/';
const PLAN = `${S2}Session 02 - The Test - Plan.md`;
const ADA = 'Characters/PCs/Ada Moss.md';
const BEN = 'Characters/PCs/Ben Hart.md';
const GILT = 'Characters/NPCs/Masked Gilt.md';
const MAP = 'Documents/Map of the Gate.md';
const GM_MAP = 'Documents/Map of the Gate (GM).md';
const PLAN_TEXT = `---
type: session-plan
session: "[[Session 02 - The Test]]"
chapter: "[[Chapter 1]]"
---

## Session Intent

The gate and the wolves.

## Planned Scenes

### Scene 1: The Gate
**Type:** social
**Place:** [[The Gate]]
**Situation:** A courier waits in the frost.

**NPCs**
- **[[Masked Gilt]] (the courier):** hands over a letter

### Scene 2: The Wolves
**Place:** [[The Chapel Yard]]
**Situation:** The pack comes over the wall.

**NPCs**
- **[[Frost Wolf]] (2):** hunting
- **[[Masked Gilt]] (watching):** from the wall

### Scene 3: The Bell
**Place:** [[The Bell Tower Room]]
**Situation:** It rings by itself.
`;

const made = [];
const servers = [];
after(async () => {
  for (const t of servers) { try { await t.close(); } catch { /* closed already */ } }
  for (const d of made) fs.rmSync(d, { recursive: true, force: true });
});

async function start() {
  const vault = fs.mkdtempSync(path.join(os.tmpdir(), 'rs-screen-'));
  made.push(vault);
  fs.cpSync(FIXTURE, vault, { recursive: true });
  fs.writeFileSync(path.join(vault, PLAN), PLAN_TEXT);
  const picked = pickSession(listSessions(vault), 'Session 02 - The Test', vault);
  assert.ok(picked.session, picked.error);
  const t = createTableServer({ vaultPath: vault, session: picked.session, party: [ADA, BEN], deps: { delayMs: 20, log: () => {} } });
  const port = await listenLocal(t.server, 0);
  servers.push(t);
  const base = `http://127.0.0.1:${port}`;
  const model = (await (await fetch(`${base}/api/model`)).json()).model;
  const gate = model.scenes.find((s) => s.name === 'The Gate');
  const wolves = model.scenes.find((s) => s.name === 'The Wolves');
  assert.ok(gate && wolves, `the Plan reads: ${model.scenes.map((s) => s.name)}`);
  return { ...t, base, model, vault, gate, wolves };
}

const serverState = async (run) => (await (await fetch(`${run.base}/api/state`)).json()).state;
async function stateUntil(run, test, what) {
  let s = null;
  for (let i = 0; i < 100; i++) {
    s = await serverState(run);
    if (test(s)) return s;
    await new Promise((r) => { setTimeout(r, 50); });
  }
  assert.fail(`${what}: ${JSON.stringify(s).slice(0, 600)}`);
  return null;
}
const tile = (key) => `#panels .gt[data-panel=${q(key)}]`;
const pendingTile = (key) => `#panels .gt[data-pending=${q(key)}]`;
const label = (page) => page.evaluate('document.querySelector("#stageTop .live").textContent');

// Each GM box against its players' panel, in page pixels: the players' panel's rect in the frame, scaled and placed as the
// frame is; the box's head and its shown faces inside it. Answers the boxes that are off by more than 4 px.
const MEASURE = `(() => {
  const box = document.querySelector('#screen .scrbox').getBoundingClientRect();
  const f = document.querySelector('#screen iframe');
  const s = box.width / 1600;
  const ps = [...f.contentDocument.querySelectorAll('.panel:not(.ordp)')];
  const ts = [...document.querySelectorAll('#panels .gt')];
  const r4 = (r) => ({ l: Math.round(r.left), t: Math.round(r.top), w: Math.round(r.width), h: Math.round(r.height) });
  const off = ps.map((p, i) => {
    const t = ts[i];
    if (!t) return { i, missing: true };
    const r = p.getBoundingClientRect();
    const want = { left: box.left + 1 + r.left * s, top: box.top + 1 + r.top * s, width: r.width * s, height: r.height * s };
    const got = t.getBoundingClientRect();
    const d = Math.max(Math.abs(want.left - got.left), Math.abs(want.top - got.top), Math.abs(want.width - got.width), Math.abs(want.height - got.height));
    const outside = [...t.querySelectorAll('.head button, .head .nm, .gface')].filter((c) => { const b = c.getBoundingClientRect();
      return b.width > 0 && !(b.left >= got.left - 1 && b.right <= got.right + 1 && b.top >= got.top - 1 && b.bottom <= got.bottom + 1); }).map((c) => c.className);
    return d > 4 || outside.length ? { i, d: Math.round(d), want: r4(want), got: r4(got), outside } : null;
  }).filter(Boolean);
  return { panels: ps.length, boxes: ts.length, off, heights: ts.map((t) => Math.round(t.getBoundingClientRect().height)) };
})()`;

// The GM's face buttons against the players' own faces: every .gface box on the layer lies over a face (.tile .face) the
// frame draws on the same panel, within 3 px (`astray` lists any that do not), and the layer holds no face picture of its
// own (`pictures`: any img or .ph in #panels outside the package strip).
const FACES = `(() => {
  const box = document.querySelector('#screen .scrbox').getBoundingClientRect();
  const f = document.querySelector('#screen iframe');
  const s = box.width / 1600;
  const ps = [...f.contentDocument.querySelectorAll('.panel:not(.ordp)')];
  const ts = [...document.querySelectorAll('#panels .gt')];
  const astray = [];
  let gm = 0;
  ts.forEach((t, i) => {
    const faces = ps[i] ? [...ps[i].querySelectorAll('.tile .face')].map((e) => e.getBoundingClientRect()) : [];
    for (const g of t.querySelectorAll('.gface')) {
      const r = g.getBoundingClientRect();
      if (!r.width) continue;
      gm += 1;
      const hit = faces.some((x) => Math.abs(box.left + 1 + x.left * s - r.left) <= 3 && Math.abs(box.top + 1 + x.top * s - r.top) <= 3 && Math.abs(x.width * s - r.width) <= 3);
      if (!hit) astray.push(g.dataset.face);
    }
  });
  const pictures = [...document.querySelectorAll('#panels img, #panels .ph')].filter((e) => !e.closest('.pack')).length;
  return { gm, astray, pictures };
})()`;

describe('the Stage panel: the players\' screen with the GM\'s controls over it', { skip: browserSkip() }, () => {
  it('each GM box covers its own players\' panel, two and three side by side, from a fresh load', async () => {
    const run = await start();
    const bell = run.model.scenes.find((x) => x.name === 'The Bell');
    assert.ok(bell, 'the third scene');
    // two panels up before the page opens (the GM's PCs moved there, as another window would)
    const st = await (await fetch(`${run.base}/api/state`)).json();
    const put = await fetch(`${run.base}/api/actions`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ stateId: st.stateId, base: st.rev, clientId: 'setup', actions: [
      { id: 'mv1', type: 'move', pc: ADA, to: { beat: run.gate.key, spot: null, title: run.gate.name } },
      { id: 'mv2', type: 'move', pc: BEN, to: { beat: run.wolves.key, spot: null, title: run.wolves.name } }] }) });
    assert.strictEqual(put.status, 200);
    await withPage({ width: 1449, height: 900 }, async (page) => {
      await openRunSheet(page, run);
      await page.waitFor(`(() => { const m = ${MEASURE}; return m.panels === 2 && m.boxes === 2 && !m.off.length; })()`).catch(async (e) => { assert.fail(`two panels: ${JSON.stringify(await page.evaluate(MEASURE))}\n${e.message.slice(0, 200)}`); });
      const two = await page.evaluate(MEASURE);
      assert.ok(two.heights.every((h) => h > 100), `each box is a whole panel, not a strip: ${JSON.stringify(two)}`);
      // the selected one: its name keeps its room beside the badge (the badge has a line of its own), and the GM's buttons
      // sit on the players' own faces, each over a face the frame draws, with no face drawn by the layer
      await selectScene(page, run.gate.key);
      await page.waitFor(`!!document.querySelector('#panels .gt.sel .gface') && !!document.querySelector('#panels .gt.sel .badge.det')`);
      await page.waitFor(`(() => { const m = ${MEASURE}; const f = ${FACES}; return m.boxes === 2 && !m.off.length && f.gm > 0 && !f.astray.length; })()`).catch(async (e) => { assert.fail(`faces: ${JSON.stringify(await page.evaluate(FACES))}\n${e.message.slice(0, 200)}`); });
      const nm = await page.evaluate(`(() => { const nm = document.querySelector('#panels .gt.sel .nm'); return { clipped: nm.scrollWidth > nm.clientWidth + 1, nameW: Math.round(nm.getBoundingClientRect().width) }; })()`);
      assert.ok(!nm.clipped, `the selected panel's name is not cut short: ${JSON.stringify(nm)}`);
      assert.strictEqual((await page.evaluate(FACES)).pictures, 0, 'the layer draws no face picture of its own');
      const shots = path.join(__dirname, '..', '..', '..', '.superpowers', 'rework-shots');
      if (fs.existsSync(shots)) await page.screenshot(path.join(shots, '04-two-panels-selected.png'));
      // a third, by ▶ in the list
      await tap(page, `#scenes [data-go=${q(bell.key)}]`);
      await page.waitFor(`(() => { const m = ${MEASURE}; return m.panels === 3 && m.boxes === 3 && !m.off.length; })()`).catch(async (e) => { assert.fail(`three panels: ${JSON.stringify(await page.evaluate(MEASURE))}\n${e.message.slice(0, 200)}`); });
      // the selected one shows its faces: they sit inside it too
      await selectScene(page, run.gate.key);
      await page.waitFor(`(() => { const m = ${MEASURE}; const f = ${FACES}; return m.boxes === 3 && !m.off.length && f.gm > 0 && !f.astray.length; })()`).catch(async (e) => { assert.fail(`faces: ${JSON.stringify(await page.evaluate(MEASURE))} ${JSON.stringify(await page.evaluate(FACES))}\n${e.message.slice(0, 200)}`); });
      assert.deepStrictEqual((await page.evaluate(PROBE)).errors, []);
    });
  });

  it('a press held on the layer holds its redraws, but not for ever: a release that never comes ends it', async () => {
    const run = await start();
    const st = await (await fetch(`${run.base}/api/state`)).json();
    const put = await fetch(`${run.base}/api/actions`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ stateId: st.stateId, base: st.rev, clientId: 'setup', actions: [
      { id: 'mv1', type: 'move', pc: ADA, to: { beat: run.gate.key, spot: null, title: run.gate.name } }] }) });
    assert.strictEqual(put.status, 200);
    await withPage({ width: 1449, height: 900 }, async (page) => {
      await openRunSheet(page, run);
      const ben = `${tile(run.gate.key)} .gface[data-face=${q(BEN)}]`;
      await page.waitFor(`!!document.querySelector('${tile(run.gate.key)} .gface[data-face=${q(ADA)}]')`);
      await settled(page);
      // pressed on the panel (real input), and the release never sent: another window moves Ben there meanwhile
      const b = await page.box(tile(run.gate.key));
      const x = b.left + b.width / 2;
      const y = b.top + b.height / 2;
      await page.mouse('mouseMoved', x, y);
      await page.mouse('mousePressed', x, y, { buttons: 1 });
      const st1 = await (await fetch(`${run.base}/api/state`)).json();
      const moved = await fetch(`${run.base}/api/actions`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ stateId: st1.stateId, base: st1.rev, clientId: 'setup', actions: [
        { id: 'mv2', type: 'move', pc: BEN, to: { beat: run.gate.key, spot: null, title: run.gate.name } }] }) });
      assert.strictEqual(moved.status, 200, 'Ben moved');
      // held: the layer is not drawn again under the press (#852: that would eat the click)
      await new Promise((r) => { setTimeout(r, 700); });
      assert.strictEqual(await page.evaluate(`!!document.querySelector(${q(ben)})`), false, 'no redraw while the press is held');
      // no release ever comes: the layer catches up by itself within the press's limit
      await page.waitFor(`!!document.querySelector(${q(ben)})`, 5000);
      await page.mouse('mouseReleased', x, y);
      assert.deepStrictEqual((await page.evaluate(PROBE)).errors, []);
    });
  });

  it('an answer for the scene picked before is not painted once another is picked, whatever name the label reads', async () => {
    const run = await start();
    const { gate, wolves } = run;
    await withPage({ width: 1449, height: 900 }, async (page) => {
      await openRunSheet(page, run);
      // every question to the server waits until it is let go
      await page.evaluate(`(() => {
        const real = window.fetch;
        window.__held = [];
        window.fetch = (u, o) => (String(u).includes('/api/stage/asif')
          ? new Promise((res, rej) => { window.__held.push({ key: JSON.parse(o.body).key, go: () => real(u, o).then(res, rej) }); })
          : real(u, o));
      })()`);
      await selectScene(page, gate.key);
      await page.waitFor(`window.__held.some((h) => h.key === ${q(gate.key)})`);
      assert.strictEqual((await page.evaluate(PROBE)).screen.pending, false, 'nothing painted yet');
      // the pick moves, and in the same breath the gate's answer arrives (before the redraw's own question is asked)
      await page.evaluate(`(() => { const h = window.__held.find((x) => x.key === ${q(gate.key)}); window.StageScenes.select(${q(wolves.key)}); h.go(); })()`);
      await page.sleep(40);
      const s = (await page.evaluate(PROBE)).screen;
      assert.strictEqual(s.pending, false, `the gate's answer was painted for the wolves: ${JSON.stringify(s)}`);
      assert.ok(!(await label(page)).includes('Building'), await label(page));
    });
  });

  it('builds a scene dashed, puts it up, and every control on its panel works by real clicks', async () => {
    const run = await start();
    const { gate, wolves } = run;
    await withPage({ width: 1449, height: 900 }, async (page) => {
      await openRunSheet(page, run);

      // nothing up: "+ New panel" is there and opens Find
      await tap(page, '#gmNew [data-gmnew]');
      await page.waitFor('document.activeElement && document.activeElement.id === "findIn"');

      // picked, not up: dashed, beside the live panels, and the label says it is being built
      await selectScene(page, gate.key);
      await page.waitFor(`!!document.querySelector(${q(pendingTile(gate.key))})`);
      assert.ok((await label(page)).includes(`Building: ${gate.name}. + adds to it.`), await label(page));
      assert.match(await page.evaluate(`document.querySelector(${q(pendingTile(gate.key))}).textContent`), /Details below ↓[\s\S]*Not on their screen yet/);
      assert.strictEqual((await serverState(run)).panels && (await serverState(run)).panels[gate.key], undefined, 'nothing sent by picking it');

      // ▶ Put it up, on the panel itself
      await tap(page, `${pendingTile(gate.key)} [data-gmgo]`);
      await page.waitFor(`!!document.querySelector(${q(tile(gate.key))})`);
      await stateUntil(run, (s) => s.panels && s.panels[gate.key] && s.panels[gate.key].open === true, 'the Gate is up');
      await page.waitFor(`(document.querySelector("#stageTop .live").textContent || '').includes('Live: what the players see')`);

      // a PC onto it (the details' crew row), then the GM's buttons on the players' own faces: one on Ada's (a PC's) and
      // one on Gilt's, each over the face the frame draws, and no face picture drawn by the layer (the doubled faces)
      await tap(page, `#dCrew [data-crew=${q(ADA)}]`);
      await settled(page);
      await page.waitFor(`!!document.querySelector('${tile(gate.key)} .gface.pc[data-face=${q(ADA)}]') && !!document.querySelector('${tile(gate.key)} .gface[data-face=${q(GILT)}]')`);
      await page.waitFor(`(() => { const f = ${FACES}; return f.gm >= 2 && !f.astray.length; })()`).catch(async (e) => { assert.fail(`faces: ${JSON.stringify(await page.evaluate(FACES))}\n${e.message.slice(0, 200)}`); });
      assert.strictEqual((await page.evaluate(FACES)).pictures, 0, 'the layer draws no face picture of its own');
      assert.ok(!(await page.evaluate(`document.querySelector('${tile(gate.key)} .gface[data-face=${q(GILT)}]').classList.contains('pc')`)), 'Gilt is not a PC');

      // ⤢ on a face: over everything, and again takes it down
      const show = `${tile(gate.key)} .gface[data-face=${q(GILT)}] .sh`;
      await page.waitFor(`(() => { const b = document.querySelector(${q(show)}); return !!b && !b.disabled; })()`);
      await tap(page, show);
      await stateUntil(run, (s) => s.overlay && s.overlay.note === GILT, 'Gilt over everything');
      await page.waitFor(`(() => { const b = document.querySelector(${q(show)}); return !!b && b.classList.contains('on'); })()`);
      // while it is up the overlay's own copy covers the Stage panel (stage-overlay.js): its Take it down takes it down
      await tap(page, '#ovDown');
      await stateUntil(run, (s) => !s.overlay, 'taken down');

      // rename on the panel's name: Enter saves, Esc cancels
      await tap(page, `${tile(gate.key)} [data-gmrename]`);
      await page.waitFor('document.activeElement && document.activeElement.id === "gmRenameIn"');
      await page.type('Gate at dusk');
      await page.key('Enter');
      await stateUntil(run, (s) => s.scenes[gate.key] && s.scenes[gate.key].name === 'Gate at dusk', 'renamed');
      await page.waitFor(`(document.querySelector('${tile(gate.key)} .nm') || {}).textContent === 'Gate at dusk'`);
      await tap(page, `${tile(gate.key)} [data-gmrename]`);
      await page.waitFor('document.activeElement && document.activeElement.id === "gmRenameIn"');
      await page.type('Wrong');
      await page.key('Escape');
      await page.waitFor('!document.getElementById("gmRenameIn")');
      await settled(page);
      assert.strictEqual((await serverState(run)).scenes[gate.key].name, 'Gate at dusk', 'Esc kept the name');

      // the package: the players' map shows over everything, the Keeper's half only reads; × on hover takes one out
      const st0 = await (await fetch(`${run.base}/api/state`)).json();
      await fetch(`${run.base}/api/actions`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ stateId: st0.stateId, base: st0.rev, clientId: 'setup', actions: [
        { id: 'pk1', type: 'sceneAdd', key: gate.key, note: MAP, kind: 'thing', made: 'prep' }, { id: 'pk2', type: 'sceneAdd', key: gate.key, note: GM_MAP, kind: 'thing', made: 'prep' }] }) });
      await page.waitFor(`!!document.querySelector('${tile(gate.key)} .pack button.pkb[data-note=${q(MAP)}]') && !!document.querySelector('${tile(gate.key)} .pack a.pkb[data-note=${q(GM_MAP)}]')`, 20000);
      await tap(page, `${tile(gate.key)} .pack button.pkb[data-note=${q(MAP)}]`);
      await stateUntil(run, (s) => s.overlay && s.overlay.note === MAP, 'the map over everything');
      await page.evaluate('window.StageOverlay.takeDown()');
      await stateUntil(run, (s) => !s.overlay, 'taken down');
      await tap(page, `${tile(gate.key)} .pack a.pkb[data-note=${q(GM_MAP)}]`);
      await page.waitFor(`(() => { const o = window.StageFind.open(); return !!o && o.path === ${q(GM_MAP)}; })()`);
      assert.ok(!(await serverState(run)).overlay, 'the Keeper\'s map is read, never shown');
      // a click on the label above (nothing there) moves the pointer and the focus off the package
      await tap(page, '#stageTop .live');
      const pk = await page.box(`${tile(gate.key)} .pack a.pkb[data-note=${q(GM_MAP)}]`);
      assert.strictEqual(await page.evaluate(`getComputedStyle(document.querySelector('${tile(gate.key)} [data-gmpkx=${q(GM_MAP)}]')).display`), 'none', '× hidden until hovered');
      await page.mouse('mouseMoved', pk.left + pk.width / 2, pk.top + pk.height / 2);
      await page.waitFor(`getComputedStyle(document.querySelector('${tile(gate.key)} [data-gmpkx=${q(GM_MAP)}]')).display !== 'none'`);
      await tap(page, `${tile(gate.key)} [data-gmpkx=${q(GM_MAP)}]`);
      await stateUntil(run, (s) => !s.scenes[gate.key].things.includes(GM_MAP), 'the Keeper\'s map out of the scene');

      // × on a person, on their face on the real screen, takes them out of the scene (the frame's tile goes too); on a PC, off it
      const giltX = `${tile(gate.key)} .gface[data-face=${q(GILT)}] .x`;
      await page.waitFor(`(() => { const f = ${FACES}; return !!document.querySelector(${q(giltX)}) && !f.astray.length; })()`);
      const frameTiles = () => page.evaluate(`document.querySelector('#screen iframe').contentDocument.querySelectorAll('.ppl > .tile').length`);
      const before = await frameTiles();
      await tap(page, giltX);
      await stateUntil(run, (s) => !s.scenes[gate.key].people.includes(GILT), 'Gilt out of the scene');
      await page.waitFor(`!document.querySelector('${tile(gate.key)} .gface[data-face=${q(GILT)}]')`);
      await page.waitFor(`document.querySelector('#screen iframe').contentDocument.querySelectorAll('.ppl > .tile').length === ${before - 1}`);

      // the Wolves: a place with no picture has its name across the panel; Planned for this beat adds Gilt back in
      await selectScene(page, wolves.key);
      await page.waitFor(`!!document.querySelector(${q(pendingTile(wolves.key))})`);
      await tap(page, `${pendingTile(wolves.key)} [data-gmgo]`);
      await page.waitFor(`!!document.querySelector(${q(tile(wolves.key))})`);
      const noplace = await page.evaluate(`(document.querySelector('${tile(wolves.key)} .noplace') || {}).textContent || null`);
      assert.match(noplace, /^The Chapel Yard/, 'the place\'s name across the panel');
      // Gilt is planned here: taken out first, then the beat offers them again
      await page.waitFor(`!!document.querySelector('${tile(wolves.key)} .gface[data-face=${q(GILT)}] .x')`);
      await tap(page, `${tile(wolves.key)} .gface[data-face=${q(GILT)}] .x`);
      await page.waitFor(`!!document.querySelector('${tile(wolves.key)} select[data-planned]')`);
      assert.match(await page.evaluate(`document.querySelector('${tile(wolves.key)} select[data-planned] option').textContent`), /\+ Planned for this beat \(1\)/);
      await choose(page, `${tile(wolves.key)} select[data-planned]`, 'Masked Gilt');
      await stateUntil(run, (s) => s.scenes[wolves.key].people.includes(GILT), 'Gilt back in the Wolves');

      // a scene typed at the table at a new place: its name across the panel being built, never its key (pn-…)
      await tap(page, '#sceneNew');
      await page.type('Back alley noodle stand');
      await tap(page, '#sceneNewGo');
      const typed = (await stateUntil(run, (s) => (s.improvised || []).some((i) => i.newPlace && i.title === 'Back alley noodle stand'), 'the typed scene'))
        .improvised.find((i) => i.title === 'Back alley noodle stand');
      const typedSel = `#panels .gt[data-pending=${q(typed.key)}] .noplace`;
      await page.waitFor(`!!document.querySelector(${q(typedSel)})`);
      const typedName = await page.evaluate(`document.querySelector(${q(typedSel)}).textContent`);
      assert.match(typedName, /^Back alley noodle stand/, 'the typed place\'s name across the panel');
      assert.ok(!typedName.includes(typed.key), 'never the scene\'s key');

      // a click on a panel selects its scene; the badge follows
      await page.waitFor(`!!document.querySelector('${tile(gate.key)} .noplace') || !!document.querySelector(${q(tile(gate.key))})`);
      const g = await page.box(tile(gate.key));
      await page.clickAt(g.left + g.width / 2, g.top + g.height / 2 - 20);
      await page.waitFor(`window.StageScenes.selected() === ${q(gate.key)} && !!document.querySelector('${tile(gate.key)} .badge.det') && !document.querySelector('${tile(wolves.key)} .badge.det')`);

      // the PC × moves Ada off
      await tap(page, `${tile(gate.key)} .gface[data-face=${q(ADA)}] .x`);
      await page.waitFor(`!document.querySelector('${tile(gate.key)} .gface[data-face=${q(ADA)}]')`);

      // Fight on the Wolves: the panel then says "In the fight"
      await tap(page, `${tile(wolves.key)} [data-gmfight]`);
      await page.waitFor('!!window.StagePage.state().fight');
      await settled(page);
      await page.waitFor(`!!document.querySelector('${tile(wolves.key)} .badge.fgt') && !document.querySelector('${tile(wolves.key)} [data-gmfight]')`);

      // the Stage panel is hidden in a fight (the floating Preview stands in for it): the Gate comes down by its ■ in the
      // Scenes wing
      await tap(page, `#scenes [data-down=${q(gate.key)}]`);
      await page.waitFor(`!window.StageScenes.isUp(${q(gate.key)})`);
      assert.ok(!(await page.evaluate(`window.StageScenes.isUp(${q(gate.key)})`)), 'down: the Gate is back to being built, dashed');
      assert.deepStrictEqual((await page.evaluate(PROBE)).errors, []);
    });
  });
});

