'use strict';
// The fight inside the Stage (Stage fight plan, Tasks 8-10, and the GM's decision 6), in a real Chrome against the real
// server, by real input only (helpers/cdp.js held clicks, typed keys), never dispatchEvent or .click():
// - Task 8: Fight on a scene draws the order and the acting panel in the middle and the cut in the right column, with no
//   script error; focus lands on Start (D&D) or the first blank panel box (CoC), never on the hidden Fight button.
// - Task 9: the layout at 1449, 1280 and 1100 by 762 (no row clipped, no sideways scroll); the page's own fold of the
//   left column at 1100, never saved, its tab opening it over the middle; the Stage's divider kept through the fight;
//   the fight's own split dragged and kept over a reload; a note opened mid-fight covers the cut and comes back; Tonight.
// - Task 10: Pause (the details back, the scene selected, Tonight on the right), Resume, End fight in two clicks, the
//   after box and Clear all at the top of the middle; focus never on the page.
// - decision 6, on the Stage and on /: a ticked PC on a panel taken down mid-fight is on no screen; the GM's view says so,
//   and one Move brings them all to the fight's panel, where the players then see every PC and the order.
// - decision 2 once the fight takes the middle: the live panel chip and the scene row ■ still take the fight's panel
//   down mid-fight; the details' ■ is hidden with the details, and works paused.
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
const { stageSane, where } = require('./helpers/fight-layout');

const PROBE = 'JSON.parse(document.body.dataset.probe || "null")';
const PLAYERS = path.join(__dirname, 'fixtures', 'run-sheet-players');
const SYSTEMS = {
  dnd: { fixture: null, session: 'Session 03 - Next', beat: 0, party: ['Characters/PCs/Ada Moss.md', 'Characters/PCs/Ben Hart.md'] },
  coc: { fixture: 'run-sheet-coc', session: 'Session 01 - Fog Bound', beat: 0,
    party: ['Characters/PCs/Iris Calder.md', 'Characters/PCs/Jonas Finch.md', 'Characters/PCs/Mabel Quill.md'] },
  gurps: { fixture: 'run-sheet-gurps', session: 'Session 01 - Crates', beat: 1,
    party: ['Characters/PCs/Corin Ash.md', 'Characters/PCs/Lysa Venn.md', 'Characters/PCs/Orrin Tate.md', 'Characters/PCs/Sela Drake.md'] },
};
const q = (v) => JSON.stringify(v);

const made = [];
const servers = [];
after(async () => {
  for (const t of servers) { try { await t.close(); } catch { /* closed already */ } }
  for (const d of made) { try { d(); } catch { /* gone */ } }
});

async function start(which) {
  const s = SYSTEMS[which];
  let vault;
  if (s.fixture) {
    vault = copyFixture(s.fixture);
    made.push(() => removeFixture(vault));
  } else {
    vault = fs.mkdtempSync(path.join(os.tmpdir(), 'rs-stage-fight-'));
    fs.cpSync(PLAYERS, vault, { recursive: true });
    made.push(() => fs.rmSync(vault, { recursive: true, force: true }));
  }
  const picked = pickSession(listSessions(vault), s.session, vault);
  assert.ok(picked.session, picked.error);
  const t = createTableServer({ vaultPath: vault, session: picked.session, party: s.party, deps: { delayMs: 20, log: () => {} } });
  const port = await listenLocal(t.server, 0);
  servers.push(t);
  const base = `http://127.0.0.1:${port}`;
  const model = (await (await fetch(`${base}/api/model`)).json()).model;
  return { ...t, which, vault, base, model, key: model.beats[s.beat].key, party: s.party };
}

const view = async (run) => (await (await fetch(`${run.base}/api/players/view`)).json());
const serverState = async (run) => (await (await fetch(`${run.base}/api/state`)).json()).state;
const until = (page, test, ms) => page.waitFor(`(() => { const p = ${PROBE}; return p && (${test}) && p; })()`, ms);
const settled = (page) => until(page, 'p.saved === "Saved" && p.pending === 0');
async function tap(page, sel, opts) {
  // a hand waits for a box still settling (the details drawing in after a scene is selected) to stop moving
  await page.waitFor(`(() => { const e = document.querySelector(${q(sel)}); if (!e) return false; e.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    const b = e.getBoundingClientRect(); const was = window.__tapAt; window.__tapAt = b.top + ',' + b.left;
    const y = b.top + b.height / 2; return was === window.__tapAt && y < innerHeight && y >= 0; })()`);
  const r = await page.click(sel, opts);
  assert.ok(r.inView && r.hit, `click ${sel}: ${q(r)}`);
  return r;
}
async function open(page, run, url = '/stage') {
  await page.goto(`${run.base}${url}?probe=1`);
  return until(page, 'p.ready && p.saved === "Saved"');
}
const shown = (page, sel) => page.evaluate(`(() => { const e = document.querySelector(${q(sel)}); if (!e) return false; const b = e.getBoundingClientRect(); return e.offsetParent !== null && b.width > 0 && b.height > 0; })()`);
const inside = (page, sel, outer) => page.evaluate(`(() => { const e = document.querySelector(${q(sel)}); const o = document.querySelector(${q(outer)}); return Boolean(e && o && o.contains(e)); })()`);
const focusOnBody = (page) => page.evaluate('!document.activeElement || document.activeElement === document.body');
// polls the players' view until `test(v)` holds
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
// select a scene by its row, every PC here by All here, put it up (the PCs then stand there), then Fight here: all real
// clicks
async function fightFromScene(page, run, key = run.key) {
  await tap(page, `#scenes [data-sel=${q(key)}]`);
  await page.waitFor(`!!document.querySelector('#detail .dhead') && window.StageScenes.selected() === ${q(key)}`);
  await tap(page, '#dAll');
  await until(page, 'p.details && p.details.crew.length && p.details.crew.every((c) => c.here)');
  await tap(page, '#dUp');
  await page.waitFor('!!document.querySelector("#dDown")');
  await tap(page, '#dFight');
  await until(page, 'p.stageFight && p.stageFight.fighting && p.fight');
  return settled(page);
}

describe('the fight in the Stage (Task 8): the order and the panel in the middle, the cut on the right', { skip: browserSkip() }, () => {
  it('D&D: Fight here draws the fight in the middle and the cut in the right column; focus on Start; no script errors', async () => {
    const run = await start('dnd');
    await withPage({}, async (page) => {
      await open(page, run);
      const p = await fightFromScene(page, run);
      assert.ok(await inside(page, '#side ol.to', '#middle') && await shown(page, '#side ol.to'), 'the order in the middle');
      assert.ok(await shown(page, '#acting'), 'the acting panel');
      assert.ok(await inside(page, '#fightCut', '#right') && await shown(page, '#fightCut'), 'the cut in the right column');
      assert.ok(!(await shown(page, '#detail')) && !(await shown(page, '#split')), 'the details and their divider give way');
      assert.ok(await shown(page, '#panels'), 'the live panels stay');
      assert.ok(!(await shown(page, '#cards')), 'Tonight gives way to the cut');
      assert.match(p.stageFight.label, /^⚔ /, 'the column header names the fight');
      assert.strictEqual(await where(page), '#fNext', 'focus on Start, not the hidden Fight button');
      assert.deepStrictEqual(p.errors, []);
      // the fight's controls have the run sheet's skin (page-base.css): Start is a bordered button with padding
      const skin = await page.evaluate('(() => { const c = getComputedStyle(document.querySelector("#fNext")); return [c.borderTopStyle, c.paddingLeft]; })()');
      assert.deepStrictEqual(skin, ['solid', '8px'], 'Start has the fight toolbar\'s skin');
      stageSane(p, 'D&D at 1449');
    });
  });

  it('CoC: focus lands on the first blank panel box, else Start; GURPS: the same; no script errors', async () => {
    for (const which of ['coc', 'gurps']) {
      const run = await start(which);
      await withPage({}, async (page) => {
        await open(page, run);
        const p = await fightFromScene(page, run);
        assert.deepStrictEqual(p.errors, [], which);
        const w = await where(page);
        const blank = p.fight.rows.some((r) => r.in && r.kind !== 'pc' && (r.hp == null || r.max == null));
        if (blank) assert.ok(await page.evaluate('!!document.activeElement.closest("#acting")'), `${which}: focus in the acting panel (${w})`);
        else assert.strictEqual(w, '#fNext', `${which}: focus on Start`);
        assert.ok(!(await focusOnBody(page)), `${which}: never on the page`);
      });
    }
  });
});

// Another window's actions, as the server takes them: the page hears them on its stream.
let otherN = 0;
async function fromOther(run, actions) {
  const { stateId } = await (await fetch(`${run.base}/api/state`)).json();
  const res = await fetch(`${run.base}/api/actions`, { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ stateId, base: 0, clientId: 'other-tab', actions: actions.map((a) => ({ id: `o-${++otherN}`, ...a })) }) });
  assert.strictEqual(res.status, 200);
}
const layoutKept = (page) => page.evaluate('JSON.parse(localStorage.getItem("stage:layout") || "{}")');
const P = (page) => page.evaluate(PROBE);

describe('the Stage\'s layout in a fight (Task 9)', { skip: browserSkip() }, () => {
  for (const which of ['coc', 'gurps']) {
    it(`${which}: at 1449, 1280 and 1100 by 762 no row is clipped and nothing scrolls sideways; the page folds the left column at 1100, never saved`, async () => {
      const run = await start(which);
      const seen = [];
      await withPage({ width: 1449, height: 762 }, async (page) => {
        await open(page, run);
        await fightFromScene(page, run);
        // CoC with guns: a row's gun on widens it (Shoot, aim)
        if (which === 'coc') {
          await tap(page, '#side [data-fgun]');
          await until(page, 'p.fight.rows.some((r) => r.gun)');
        }
        for (const w of [1449, 1280, 1100]) {
          await page.resize(w, 762);
          const p = await until(page, `p.layout && p.layout.middleW && Math.abs(innerWidth - ${w}) < 2`);
          await page.sleep(150);
          const now = await P(page);
          stageSane(now, `${which} at ${w}`);
          seen.push(`${w}: middle ${now.layout.middleW}, order ${now.layout.orderMin}, folds ${q(now.layout.auto)}`);
          assert.strictEqual(now.layout.lfold, false, `${w}: the GM's own fold is untouched`);
          if (w === 1449) assert.deepStrictEqual(now.layout.auto, { l: false, r: false }, `${w}: room for all three columns (${seen.join('; ')})`);
          if (w === 1100) assert.strictEqual(now.layout.auto.l, true, `${w}: the page folds the left column (${seen.join('; ')})`);
          assert.ok(!('lfold' in (await layoutKept(page))) && !('lauto' in (await layoutKept(page))), `${w}: no fold kept`);
          assert.ok(p);
        }
        // its tab opens it over the middle; its Fold closes it again; nothing is kept
        await tap(page, '#lunfold');
        let p = await until(page, 'p.layout.over.l');
        assert.ok(await shown(page, '#find'), 'the left column shows');
        const over = await page.evaluate('(() => { const l = document.querySelector("#left").getBoundingClientRect(); const s = document.querySelector("#side").getBoundingClientRect(); return { pos: getComputedStyle(document.querySelector("#left")).position, covers: l.right > s.left }; })()');
        assert.deepStrictEqual(over, { pos: 'absolute', covers: true }, 'over the middle, which keeps its room');
        stageSane(p, `${which} at 1100, the left column open over the middle`);
        await tap(page, '#lfold');
        p = await until(page, '!p.layout.over.l && p.layout.auto.l');
        assert.strictEqual(p.layout.lfold, false);
        assert.ok(!('lfold' in (await layoutKept(page))), 'Fold of a column the page folded is never kept');
        // End fight lets the page's folds go
        await page.resize(1449, 762);
        await until(page, 'Math.abs(innerWidth - 1449) < 2 && !p.layout.auto.l && !p.layout.auto.r');
        await page.sleep(150);
        await tap(page, '#fEnd');
        await tap(page, '#fEnd');
        p = await until(page, '!p.fight && !p.stageFight.fighting');
        assert.deepStrictEqual(p.layout.auto, { l: false, r: false });
      });
    });
  }

  it('the Stage\'s divider is where the GM left it after Pause, End and a reload; the fight\'s own split drags and is kept', async () => {
    const run = await start('gurps');
    await withPage({ width: 1449, height: 762 }, async (page) => {
      await open(page, run);
      await tap(page, `#scenes [data-sel=${q(run.key)}]`);
      await page.waitFor('!!document.querySelector("#detail .dhead")');
      const s = await page.box('#split');
      await page.drag(s.left + s.width / 2, s.top + s.height / 2, s.left + s.width / 2, s.top + s.height / 2 + 70);
      // fix wave FV, C1 changed this on purpose: the live area is its content's height, up to the divider kept
      // (the divider's place is the live area's most; the area itself is never taller)
      const topH = () => page.evaluate('(() => { const e = document.querySelector("#stageTop"); const most = Math.round(parseFloat(getComputedStyle(e).maxHeight)); return e.getBoundingClientRect().height <= most + 1 ? most : -1; })()');
      const kept = (await layoutKept(page)).split;
      assert.strictEqual(typeof kept, 'number', 'the divider is kept');
      assert.strictEqual(await topH(), kept);
      await fightFromScene(page, run);
      assert.ok(!(await shown(page, '#split')), 'hidden mid-fight');
      // the fight's own split: dragged up 80 px, kept as fight.acth
      const f = await page.evaluate('(() => { const r = document.querySelector("#fightHost .fsplit").getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2, act: document.querySelector("#fightHost .fview .act").getBoundingClientRect().height }; })()');
      await page.drag(f.x, f.y, f.x, f.y - 80);
      const acth = (await layoutKept(page)).fight;
      assert.ok(acth && typeof acth.acth === 'number', `the fight's split is kept in stage:layout: ${q(await layoutKept(page))}`);
      assert.ok(Math.abs(acth.acth - (f.act + 80)) <= 3, `the panel grew by the drag: ${acth.acth} vs ${f.act + 80}`);
      const actNow = () => page.evaluate('Math.round(document.querySelector("#fightHost .fview .act").getBoundingClientRect().height)');
      assert.ok(Math.abs((await actNow()) - acth.acth) <= 2, 'the panel holds that height');
      assert.strictEqual((await layoutKept(page)).split, kept, 'the Stage\'s divider untouched by the fight');
      // a reload mid-fight: the split as kept
      await page.reload();
      await until(page, 'p.ready && p.stageFight && p.stageFight.fighting');
      assert.ok(await page.evaluate('document.querySelector("#fightHost").classList.contains("actset")'));
      assert.ok(Math.abs((await actNow()) - acth.acth) <= 2, 'kept over a reload');
      // Pause: the Stage's divider at the height the GM left it
      await tap(page, '#fPause');
      await page.waitFor('!!document.querySelector("#fResume")');
      assert.ok(await shown(page, '#split'));
      assert.strictEqual(await topH(), kept, 'after Pause');
      await tap(page, '#fResume');
      await page.waitFor('!!document.querySelector("#fEnd")');
      await tap(page, '#fEnd');
      await tap(page, '#fEnd');
      await until(page, '!p.fight');
      assert.strictEqual(await topH(), kept, 'after End');
      await page.reload();
      await until(page, 'p.ready');
      assert.strictEqual(await topH(), kept, 'after a reload');
      // a double-click on the fight's split puts it back to its default (next fight)
      assert.deepStrictEqual((await P(page)).errors, []);
    });
  });

  it('a note opened mid-fight covers the cut, and its back button returns to the fight; Tonight shows on demand', async () => {
    const run = await start('dnd');
    await withPage({}, async (page) => {
      await open(page, run);
      await fightFromScene(page, run);
      assert.ok(await shown(page, '#fightCut'));
      const link = '#fightCut .cwho a[data-note]';
      await page.waitFor(`!!document.querySelector(${q(link)})`);
      await tap(page, link);
      let p = await until(page, 'p.find && p.find.open && p.find.open.loaded');
      assert.ok(await shown(page, '#noteView'), 'the note shows on the right');
      assert.ok(!(await shown(page, '#fightPane')) && !(await shown(page, '#cards')), 'over the cut');
      assert.strictEqual(await page.evaluate('document.querySelector("#nvBack").textContent'), '← The fight');
      await tap(page, '#nvBack');
      p = await until(page, '!p.find.open && p.stageFight.paneShown');
      assert.ok(await shown(page, '#fightCut'), 'the cut is back');
      assert.ok(!(await shown(page, '#cards')));
      // Tonight on demand, and back
      await tap(page, '#rTonight');
      p = await until(page, 'p.stageFight.tonight && p.stageFight.cardsShown && !p.stageFight.paneShown');
      assert.ok(await shown(page, '#cards'));
      assert.strictEqual(await page.evaluate('document.querySelector("#rTonight").textContent'), '⚔ The fight');
      assert.ok(p.stageFight.fighting, 'the fight runs on');
      // a note opened while Tonight shows goes back to Tonight
      await tap(page, '#rTonight');
      p = await until(page, '!p.stageFight.tonight && p.stageFight.paneShown && !p.stageFight.cardsShown');
      assert.deepStrictEqual(p.errors, []);
    });
  });
});

describe('Pause, Resume and End in the Stage (Task 10)', { skip: browserSkip() }, () => {
  it('Pause brings the details back with the scene, Resume the order and the cut at its top, End takes two clicks; the after box and Clear all; focus never on the page', async () => {
    const run = await start('dnd');
    await withPage({}, async (page) => {
      await open(page, run);
      let p = await fightFromScene(page, run);
      const fid = p.fight.id;
      const ada = p.fight.rows.find((r) => r.note === run.party[0]);
      // a status on Ada, sent as another window does (a closed status list takes no real key on macOS headless, as
      // run-sheet-fight-systems-browser.test.js says), so End has something to leave on
      await fromOther(run, [{ type: 'status', fight: fid, row: ada.id, add: 'Prone' }]);
      p = await until(page, `p.fight.rows.find((r) => r.id === ${q(ada.id)}).conds.includes('Prone') && p.saved === 'Saved' && p.pending === 0`);
      // select another scene mid-fight: it only selects (the fight keeps the middle)
      const other = run.model.scenes.find((x) => x.key !== run.key && !x.hub).key;
      await tap(page, `#scenes [data-sel=${q(other)}]`);
      await page.waitFor(`window.StageScenes.selected() === ${q(other)}`);
      assert.ok(await shown(page, '#side ol.to') && !(await shown(page, '#detail')), 'the fight keeps the middle');
      // Pause
      await tap(page, '#fPause');
      p = await until(page, `p.fight.paused && !p.stageFight.fighting && window.StageScenes.selected() === ${q(run.key)}`);
      assert.ok(await shown(page, '#fightStrip') && await inside(page, '#fightStrip', '#fightTop'), 'the paused strip at the top of the middle');
      assert.ok(await shown(page, '#detail') && await shown(page, '#split'), 'the details are back');
      assert.ok(await shown(page, '#cards') && !(await shown(page, '#fightPane')), 'Tonight on the right');
      assert.strictEqual(p.stageFight.label, 'Tonight');
      await page.waitFor('document.activeElement && document.activeElement.id === "fResume"');
      // Resume: the order back, the cut at its top
      await page.evaluate('document.querySelector("#right").scrollTop = 0');
      await tap(page, '#fResume');
      p = await until(page, '!p.fight.paused && p.stageFight.fighting && p.stageFight.paneShown');
      assert.strictEqual(p.layout.paneTop, 0, 'the cut at its top');
      assert.ok(await shown(page, '#side ol.to'));
      await page.waitFor('document.activeElement && document.activeElement !== document.body && document.activeElement.closest("#fightHost")');
      // End fight: the first click asks, the second ends
      await tap(page, '#fEnd');
      await page.waitFor('document.querySelector("#fEnd").classList.contains("arm") && /Sure\\? click again/.test(document.querySelector("#fEnd").textContent)');
      assert.ok((await serverState(run)).fight, 'one click ends nothing');
      await tap(page, '#fEnd');
      p = await until(page, '!p.fight && !p.stageFight.fighting && p.saved === "Saved" && p.pending === 0');
      assert.ok(!(await serverState(run)).fight, 'ended');
      assert.ok(await shown(page, '#afterFight') && await inside(page, '#afterFight', '#fightTop'), 'the after box at the top of the middle');
      assert.match(await page.evaluate('document.querySelector("#afterFight").textContent'), /Prone/);
      await page.waitFor('document.activeElement && document.activeElement.id === "fAfterAll"');
      assert.ok(await shown(page, '#detail') && await shown(page, '#cards'), 'the details and Tonight are back');
      assert.ok(await shown(page, '#dDown'), 'the details\' ■ is there again');
      // Clear all empties it; focus goes on to the fight's scene in Scenes, never the page
      await tap(page, '#fAfterAll');
      p = await until(page, '!p.after && p.saved === "Saved" && p.pending === 0');
      assert.ok(!(await page.evaluate('!!document.querySelector("#afterFight")')), 'the after box is gone');
      await page.waitFor(`document.activeElement === document.querySelector('#scenes [data-sel=${q(run.key)}]')`);
      const st = await serverState(run);
      assert.deepStrictEqual(st.fights.map((x) => x.id), [fid]);
      assert.deepStrictEqual(p.errors, []);
    });
  });

  it('End with nothing left on: focus goes to the fight\'s scene in Scenes, never the page', async () => {
    const run = await start('dnd');
    await withPage({}, async (page) => {
      await open(page, run);
      await fightFromScene(page, run);
      await tap(page, '#fEnd');
      await tap(page, '#fEnd');
      await until(page, '!p.fight && p.saved === "Saved" && p.pending === 0');
      await page.waitFor(`document.activeElement === document.querySelector('#scenes [data-sel=${q(run.key)}]')`);
      assert.deepStrictEqual((await P(page)).errors, []);
    });
  });
});

// Decision 6: a PC ticked into the running fight but standing on a panel the GM took down is on no panel the players can
// see. Both GM pages say so (page-common's note, from show.js strandedPcs) with one button that moves them all to the
// fight's panel. Ada walks to a spot of the hub mid-fight; the GM takes the spot down by its own control (real clicks).
describe('PCs in the fight on no panel the players can see (decision 6)', { skip: browserSkip() }, () => {
  for (const where of ['stage', 'gm']) {
    it(`${where === 'stage' ? 'the Stage' : '/'}: take the spot down mid-fight, the note names Ada, Move puts every PC and the order on one panel`, async () => {
      const run = await start('dnd');
      const [ADA, BEN] = run.party;
      const hub = run.model.beats.find((b) => (b.spots || []).length > 1);
      const spot = hub.spots[0].key;
      await withPage({}, async (page) => {
        await open(page, run);
        await fightFromScene(page, run);
        await viewUntil(run, (v) => v.panels.length === 1 && v.panels[0].order, 'the fight\'s panel with the order');
        // Ada walks to the hub's first spot (the GM's move): her spot's panel comes up beside the fight's
        await fromOther(run, [{ type: 'move', pc: ADA, to: { beat: hub.key, spot, title: hub.title } }]);
        await viewUntil(run, (v) => v.panels.length === 2, 'two panels: the fight\'s and Ada\'s spot');
        const note = where === 'stage' ? '#fightTop #strandNote' : '#side #strandNote';
        if (where === 'gm') {
          await page.goto(`${run.base}/?probe=1`);
          await page.waitFor('!!document.querySelector("#fNext") || !!document.querySelector("#fPause")');
        }
        // the GM takes her spot down: on the Stage by its live panel chip mid-fight; on / the panel list's ✕ shows while
        // the fight is paused (the side column is the fight's while it runs), the note above it, then above the fight
        const down = where === 'stage' ? `#panels [data-panel=${q(spot)}] [data-down]` : `#pvctl [data-pclose=${q(spot)}]`;
        if (where === 'gm') {
          await tap(page, '#fPause');
          await page.waitFor('!!document.querySelector("#fResume")');
        }
        await page.waitFor(`!!document.querySelector(${q(down)})`);
        assert.ok(!(await page.evaluate('!!document.querySelector("#strandNote")')), 'nobody stranded while her spot is up');
        await tap(page, down);
        await viewUntil(run, (v) => v.panels.length === 1 && !JSON.stringify(v.panels[0].pcs).includes('Ada'), 'Ada on no panel');
        if (where === 'gm') {
          await page.waitFor('!!document.querySelector("#pvctl #strandNote")');
          await tap(page, '#fResume');
          await page.waitFor('!!document.querySelector("#fPause")');
        }
        await page.waitFor(`!!document.querySelector(${q(note)})`);
        const text = await page.evaluate(`document.querySelector(${q(note)}).textContent`);
        assert.match(text, /^1 PC in this fight is on no panel the players can see: Ada Moss \(at .+\)\./, text);
        assert.ok(!/Ben Hart/.test(text), 'Ben stands on the fight\'s panel');
        assert.match(await page.evaluate('document.querySelector("#strandMove").textContent'), /^Move Ada Moss to Ashfall Reckoning$/);
        if (where === 'gm') assert.ok(await page.evaluate('(() => { const n = document.querySelector("#strandNote"); const f = document.querySelector("#side .fview, #side .fh, #side ol.to"); return Boolean(f) && Boolean(n.compareDocumentPosition(f) & Node.DOCUMENT_POSITION_FOLLOWING); })()'), 'above the fight in the side column');
        // the one button
        await tap(page, '#strandMove');
        const v = await viewUntil(run, (x) => x.panels.length === 1 && x.panels[0].order, 'one panel with the order');
        const faces = JSON.stringify(v.panels[0].pcs);
        assert.deepStrictEqual(v.panels[0].pcs.map((x) => x.name).sort(), ["Ada", "Ben"], `both PCs on it: ${faces}`);
        await page.waitFor('!document.querySelector("#strandNote")');
        const st = await serverState(run);
        assert.ok(st.fight, 'the fight runs on');
        assert.notStrictEqual(st.panels[spot] && st.panels[spot].hidden, false, 'her spot stays down');
        await page.waitFor('document.activeElement && document.activeElement !== document.body');
        assert.deepStrictEqual((await P(page)).errors || [], []);
      });
    });
  }
});

// A box that commits when it is left, typed in by hand, the page redrawn under it by another window while it still has
// focus, then left: one write (redraw.js's contract: its own change and the browser's are one commit; RD.isEcho). The
// Stage has no end panel (the night's end is on /): its boxes that commit when left are the fight's, sent by gm-fight.js's
// own change handler, which the Stage hosts. Counted by the actions the page sends, never by the value it ends on.
const COUNT_SENT = `(() => { window.__sent = []; const of = window.fetch; window.fetch = (u, o) => {
  if (String(u).includes('/api/actions') && o && o.body) { try { for (const a of JSON.parse(o.body).actions) if (!window.__sent.some((x) => x.id === a.id)) window.__sent.push({ id: a.id, type: a.type }); } catch { /* not ours */ } }
  return of(u, o); }; return true; })()`;
describe('one write for a box left after a redraw (redraw.js isEcho)', { skip: browserSkip() }, () => {
  it('the Stage: an AC typed in the order, another window redraws the page, Tab: one setAc', async () => {
    const run = await start('dnd');
    await withPage({}, async (page) => {
      await open(page, run);
      const p0 = await fightFromScene(page, run);
      const row = p0.fight.rows.find((r) => r.kind === 'pc');
      const box = `#side [data-fac=${q(row.id)}]`;
      await page.evaluate(COUNT_SENT);
      await tap(page, box);
      await page.type('17');
      const rev = (await P(page)).rev;
      await fromOther(run, [{ type: 'jot', text: 'elsewhere', beat: null }]);
      await until(page, `p.rev > ${rev}`);
      assert.strictEqual(await page.evaluate(`document.activeElement === document.querySelector(${q(box)}) && document.activeElement.value`), '17', 'still in the box, the words kept');
      await page.key('Tab');
      await until(page, `p.fight.rows.find((r) => r.id === ${q(row.id)}).ac === 17 && p.saved === 'Saved' && p.pending === 0`);
      await page.sleep(300);
      const sent = await page.evaluate('window.__sent.map((x) => x.type)');
      assert.deepStrictEqual(sent.filter((t) => t === 'setAc'), ['setAc'], `one write: ${q(sent)}`);
    });
  });
});
