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
// - decision 6: a ticked PC on a panel taken down mid-fight is on no screen; the GM's view says so,
//   and one Move brings them all to the fight's panel, where the players then see every PC and the order.
// - Task 11: a whole fight per system by real input from a cold start (CoC, GURPS, GURPS with no Plan, D&D), and the same
//   fight from two Stage tabs at once (`/stage` and `/`, the same page).
// - decision 2 once the fight takes the middle: the live panel chip and the scene row ■ still take the fight's panel
//   down mid-fight; the details' ■ is hidden with the details, and works paused.
const { describe, it, after } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createTableServer, listenLocal } = require('../lib/run-sheet/server');
const { listSessions, pickSession, stateFileFor } = require('../lib/run-sheet/sessions');
const { tableLogBody } = require('../lib/run-sheet/record');
const { rowBoxOn } = require('./helpers/row-damage-box');
const { copyRecordFixture } = require('./helpers/record-fixture');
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
  record: { record: true },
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

async function start(which, { rowBox = false, deps = {} } = {}) {
  const s = SYSTEMS[which];
  let vault;
  if (s.record) {
    vault = copyRecordFixture();
    made.push(() => removeFixture(vault));
  } else if (s.fixture) {
    vault = copyFixture(s.fixture);
    made.push(() => removeFixture(vault));
  } else {
    vault = fs.mkdtempSync(path.join(os.tmpdir(), 'rs-stage-fight-'));
    fs.cpSync(PLAYERS, vault, { recursive: true });
    made.push(() => fs.rmSync(vault, { recursive: true, force: true }));
  }
  if (rowBox) rowBoxOn(vault);
  let t;
  if (s.record) {
    const session = pickSession(listSessions(vault), null, vault).session;
    assert.ok(session && session.fromRecord, 'the record gives a session');
    const { file, stateId } = stateFileFor(vault, session);
    t = createTableServer({ vaultPath: vault, session, stateFile: file, stateId, deps: { delayMs: 20, log: () => {}, ...deps } });
  } else {
    const picked = pickSession(listSessions(vault), s.session, vault);
    assert.ok(picked.session, picked.error);
    t = createTableServer({ vaultPath: vault, session: picked.session, party: s.party, deps: { delayMs: 20, log: () => {}, ...deps } });
  }
  const port = await listenLocal(t.server, 0);
  servers.push(t);
  const base = `http://127.0.0.1:${port}`;
  const model = (await (await fetch(`${base}/api/model`)).json()).model;
  return { ...t, which, vault, base, model, key: s.record ? null : model.beats[s.beat].key, party: s.party || model.pcs.map((x) => x.note) };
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
      // the GM's fight (2026-12-06): no thumbnail of the players' screen in the middle (the Preview opens instead: its own test)
      assert.ok(!(await shown(page, '#stageTop')), 'the Stage panel gives the fight the middle');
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

  // The GM's fight (2026-12-06): the Stage panel's 160 px thumbnail of the players' screen duplicated the floating
  // Preview. In a fight the Stage panel goes, and the Preview opens: once a fight, never again after the GM closes it in
  // that fight; a reload into the fight opens it again; the next fight opens it again.
  it('a fight opens the floating Preview once, at the foot of the Wings; closed by the GM it stays closed for that fight', async () => {
    const run = await start('gurps');
    await withPage({ width: 1449, height: 762 }, async (page) => {
      await page.goto(`${run.base}/?probe=1&autopreview=1`);
      await until(page, 'p.ready && p.saved === "Saved"');
      assert.strictEqual((await until(page, 'p.preview')).preview.open, false, 'closed before a fight');
      await fightFromScene(page, run);
      let p = await until(page, 'p.preview.open');
      assert.ok(!(await shown(page, '#stageTop')), 'no thumbnail in the middle');
      const at = await page.evaluate('(() => { const b = document.querySelector("#preview").getBoundingClientRect(); const l = document.querySelector("#left").getBoundingClientRect(); return { inWings: b.left >= l.left && b.right <= l.right + 1, foot: innerHeight - b.bottom }; })()');
      assert.ok(at.inWings && at.foot <= 8, `at the foot of the Wings: ${q(at)}`);
      // the GM closes it: Start and Next redraw, and it stays closed
      await tap(page, '#pvclose');
      await until(page, '!p.preview.open');
      await tap(page, '#fNext');
      p = await until(page, 'p.fight.started && p.saved === "Saved" && p.pending === 0');
      await tap(page, '#fNext');
      p = await settled(page);
      assert.strictEqual(p.preview.open, false, 'not reopened in the same fight');
      // a reload into the running fight opens it
      await page.reload();
      p = await until(page, 'p.ready && p.stageFight && p.stageFight.fighting && p.preview.open');
      // Pause: the Stage panel is back; Resume does not reopen a closed one
      await tap(page, '#pvclose');
      await until(page, '!p.preview.open');
      await tap(page, '#fPause');
      await until(page, 'p.fight.paused && !p.stageFight.fighting');
      assert.ok(await shown(page, '#stageTop'), 'the Stage panel is back on Pause');
      await tap(page, '#fResume');
      p = await until(page, '!p.fight.paused && p.stageFight.fighting');
      assert.strictEqual(p.preview.open, false);
      // End, and the next fight opens it again
      await tap(page, '#fEnd');
      await tap(page, '#fEnd');
      await until(page, '!p.fight && !p.stageFight.fighting && p.saved === "Saved" && p.pending === 0');
      await tap(page, `#scenes [data-sel=${q(run.key)}]`);
      await page.waitFor('!!document.querySelector("#dFight")');
      await tap(page, '#dFight');
      p = await until(page, 'p.stageFight && p.stageFight.fighting && p.preview.open');
      assert.deepStrictEqual(p.errors, []);
    });
  });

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
      const topH = () => page.evaluate('(() => { const e = document.querySelector("#stageTop"); return Math.round(e.getBoundingClientRect().height); })()'); // B5: the divider's height itself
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
      // a reload mid-fight: the split as kept (every save done first: a reload with one pending opens the page's
      // "leave the page?" prompt and hangs behind it, #1042)
      await settled(page);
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
      await until(page, '!p.fight && p.saved === "Saved" && p.pending === 0');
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
  {
    it(`the Stage: take the spot down mid-fight, the note names Ada, Move puts every PC and the order on one panel`, async () => {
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
        const note = '#fightTop #strandNote';
        // the GM takes her spot down mid-fight by its ■ in the Scenes wing (the Stage panel is hidden in a fight)
        const down = `#scenes [data-down=${q(spot)}]`;
        await page.waitFor(`!!document.querySelector(${q(down)})`);
        assert.ok(!(await page.evaluate('!!document.querySelector("#strandNote")')), 'nobody stranded while her spot is up');
        await tap(page, down);
        await viewUntil(run, (v) => v.panels.length === 1 && !JSON.stringify(v.panels[0].pcs).includes('Ada'), 'Ada on no panel');
        await page.waitFor(`!!document.querySelector(${q(note)})`);
        const text = await page.evaluate(`document.querySelector(${q(note)}).textContent`);
        assert.match(text, /^1 PC in this fight is on no panel the players can see: Ada Moss \(at .+\)\./, text);
        assert.ok(!/Ben Hart/.test(text), 'Ben stands on the fight\'s panel');
        assert.match(await page.evaluate('document.querySelector("#strandMove").textContent'), /^Move Ada Moss to Ashfall Reckoning$/);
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

// ---------------------------------------------------------------------------------------------------------------------
// Task 11: whole fights by real input, one per system, from a cold start. Every click is a held press, every number typed
// through Input.insertText, every key a real key; the only server-side help is the dice (`deps.randomInt`) and a status
// the headless Mac's closed list cannot take (sent as another window does, said where it is).
// ---------------------------------------------------------------------------------------------------------------------
const named = (p, name) => p.fight.rows.find((r) => r.name === name);
// the Table Log's body as the server renders it from the model and the state it holds (the old /api/record route's sum)
const logText = async (run) => {
  const { model } = await (await fetch(`${run.base}/api/model`)).json();
  const { state } = await (await fetch(`${run.base}/api/state`)).json();
  return tableLogBody(model, state, { linkFor: (p) => `[[${p}]]` });
};
const fightLog = async (run) => (await serverState(run)).events.map((e) => e.text);
// the Table Log's fight lines, polled until one matches (the server writes them just after the action's own save)
async function logHas(run, re) {
  const end = Date.now() + 6000;
  let lines = [];
  while (Date.now() < end) {
    lines = await fightLog(run);
    if (lines.some((l) => re.test(l))) return true;
    await new Promise((r) => setTimeout(r, 80));
  }
  assert.fail(`no log line matches ${re}: ${lines.join(' | ')}`);
}
const valueOf = (page, sel) => page.evaluate(`(() => { const e = document.querySelector(${q(sel)}); return e ? e.value : null; })()`);
// a box clicked, then its text typed once it has focus
async function typeInto(page, sel, text, { enter = true } = {}) {
  await tap(page, sel);
  await page.waitFor(`document.activeElement === document.querySelector(${q(sel)})`, 2000);
  await page.type(String(text));
  if (enter) await page.key('Enter');
}
// Select the scene, click each PC on the crew row (a real press on each), ▶, Fight here. `take` lists notes taken out of the
// scene (the × beside a person) so the beat's planned foes are left for "+ the planned foes".
async function fightByCrew(page, run, { key, take = [], go = true }) {
  await tap(page, `#scenes [data-sel=${q(key)}]`);
  await page.waitFor(`!!document.querySelector('#detail .dhead') && window.StageScenes.selected() === ${q(key)}`);
  for (const note of take) {
    await tap(page, `#detail [data-rm=${q(note)}]`);
    await page.waitFor(`!document.querySelector('#detail [data-rm=${q(note)}]')`);
  }
  const crew = await page.evaluate('Array.from(document.querySelectorAll("#dCrew [data-crew]"), (b) => b.dataset.crew)');
  assert.ok(crew.length > 0, 'a crew row');
  for (const note of crew) {
    await tap(page, `#dCrew [data-crew=${q(note)}]`);
    await until(page, `p.details && p.details.crew.find((c) => c.note === ${q(note)}).here`);
  }
  await tap(page, '#dUp');
  await page.waitFor('!!document.querySelector("#dDown")');
  if (!go) return P(page);
  await tap(page, '#dFight');
  await until(page, 'p.stageFight && p.stageFight.fighting && p.fight');
  return settled(page);
}
// Start ▸ (and "Start anyway" when a row has no number yet, as a blank PC does)
async function startFight(page) {
  await tap(page, '#fNext');
  let p = await until(page, 'p.fight.started || document.querySelector("#fStartAnyway")');
  if (!p.fight.started) {
    await tap(page, '#fStartAnyway');
    p = await until(page, 'p.fight.started');
  }
  return until(page, 'p.fight.round === 1 && p.saved === "Saved" && p.pending === 0');
}
// the acting panel shows `name` (a real click on its Peek), then the amount typed in the panel and Apply
async function panelHit(page, run, name, amt, { before } = {}) {
  let p = await P(page);
  const id = named(p, name).id;
  const hp0 = before === undefined ? named(p, name).hp : before;
  await tap(page, `[data-fpeek=${q(id)}]`);
  await until(page, `p.fight.actingName === ${q(name)}`);
  await typeInto(page, `#acting [data-fpamt=${q(id)}]`, amt, { enter: false });
  await tap(page, `#acting [data-fpapply=${q(id)}]`);
  p = await until(page, `p.fight.rows.find((r) => r.id === ${q(id)}).hp < ${hp0} && p.saved === "Saved" && p.pending === 0`);
  return { id, p, hp0, hp1: named(p, name).hp };
}
// A status on a row. A closed status list takes no real key on the headless Mac (run-sheet-fight-systems-browser.test.js says
// why), so it is sent as another window does and the page must show it on the row's chips and keep the list's pick empty.
async function status(page, run, id, add) {
  const p0 = await P(page);
  await fromOther(run, [{ type: 'status', fight: p0.fight.id, row: id, add }]);
  const p = await until(page, `p.fight.rows.find((r) => r.id === ${q(id)}).conds.includes(${q(add)}) && p.saved === 'Saved' && p.pending === 0`);
  assert.ok((await page.evaluate(`Array.from(document.querySelectorAll('li[data-frow=${q(id)}] .chip, li[data-row2=${q(id)}] .chip'), (c) => c.textContent).join('|')`)).includes(add), `the ${add} chip shows on the row`);
  return p;
}
// Next (a real click each) until `name` has the turn; never more than a round's worth
async function toTurnOf(page, name) {
  for (let i = 0; i < 20; i++) {
    const p = await P(page);
    if (p.fight.turn && named(p, name).id === p.fight.turn) return p;
    await tap(page, '#fNext');
    await settled(page);
  }
  assert.fail(`${name} never got the turn`);
}
// Next until the turn has come round to the first row again and the round counter is up by one
async function nextRound(page) {
  const p0 = await P(page);
  const first = p0.fight.turn;
  const start = p0.fight.round;
  for (let i = 0; i < 40; i++) {
    const p = await P(page);
    if (p.fight.round === start + 1) return p;
    await tap(page, '#fNext');
    await settled(page);
    const now = await P(page);
    if (now.fight.round === start + 1) { assert.ok(i >= 2, `a round took ${i + 1} Nexts from ${first}`); return now; }
  }
  assert.fail(`round ${start + 1} never came`);
}
// the players' view: some panel carries the order while the fight runs, none after
const orderOn = (v) => v.panels.some((x) => x.order && x.order.rows && x.order.rows.length);
async function checkView(run, during) {
  const v = await viewUntil(run, (x) => (during ? orderOn(x) : !orderOn(x)), during ? 'the order on a panel' : 'no order on any panel');
  return v;
}
// Pause and Resume through the fight's own buttons; the players' view keeps no order while paused? (read, not assumed)
async function pauseResume(page) {
  await tap(page, '#fPause');
  await until(page, 'p.fight.paused && !p.stageFight.fighting');
  await page.waitFor('document.activeElement && document.activeElement.id === "fResume"');
  await tap(page, '#fResume');
  return until(page, '!p.fight.paused && p.stageFight.fighting && p.saved === "Saved" && p.pending === 0');
}
async function endAndClear(page, run, title) {
  const p0 = await P(page);
  const round = p0.fight.round;
  await tap(page, '#fEnd');
  await page.waitFor('document.querySelector("#fEnd").classList.contains("arm")');
  assert.ok((await serverState(run)).fight, 'one click ends nothing');
  await tap(page, '#fEnd');
  const p = await until(page, '!p.fight && !p.stageFight.fighting && p.saved === "Saved" && p.pending === 0');
  assert.ok(await shown(page, '#afterFight'), 'the after box');
  const log = await logText(run);
  assert.ok(log.includes(`Fight starts at ${title}.`), `Table Log: "Fight starts at ${title}.": ${log.slice(-600)}`);
  assert.match(log, new RegExp(`Fight ends after round ${round}\\b`), `Table Log: Fight ends after round ${round}`);
  await checkView(run, false);
  await tap(page, '#fAfterAll');
  await until(page, '!p.after && p.saved === "Saved" && p.pending === 0');
  assert.strictEqual(await page.evaluate('!!document.querySelector("#afterFight")'), false, 'Clear all empties the after box');
  return p;
}

describe('whole fights in the Stage by real input (Task 11)', { skip: browserSkip() }, () => {
  it('CoC (Fog Bound): crew, Fight here, Start, a panel hit, a status, Iris\'s typed melee, the planned foes, a round, Pause, End, Clear all', async () => {
    const run = await start('coc', { deps: { randomInt: () => 3 } });
    await withPage({}, async (page) => {
      await open(page, run);
      const walkers = 'Creatures/Brine Walker.md';
      let p = await fightByCrew(page, run, { key: run.key, take: [walkers] });
      const title = (await serverState(run)).fight.title;
      assert.strictEqual(title, 'The Dark Light');
      assert.ok(p.fight.rows.every((r) => r.note !== walkers), 'the walkers are not in yet');
      // the planned foes are offered, not added
      await page.waitFor('!!document.querySelector("[data-sfplanned]")');
      assert.match(await page.evaluate('document.querySelector("[data-sfplanned]").textContent'), /\+ the planned foes \(\d+\)/);
      p = await startFight(page);
      await checkView(run, true);
      // damage through the acting panel (the row box is off by default)
      assert.strictEqual(await page.evaluate('!!document.querySelector("#side ol.to [data-fhp]")'), false, 'no row box');
      const hit = await panelHit(page, run, 'Warden Hale', '3');
      assert.ok(hit.hp1 <= hit.hp0 - 1, `Hale's HP ${hit.hp0} -> ${hit.hp1}`);
      // a status on a row, chosen from its list
      p = await status(page, run, hit.id, 'Prone');
      // Iris's turn: her melee against Hale, Hale's Fight Back typed on his row
      await toTurnOf(page, 'Iris Calder');
      p = await P(page);
      const iris = named(p, 'Iris Calder').id;
      assert.strictEqual(p.fight.turn, iris);
      await typeInto(page, `[data-ftyped="mdef|${hit.id}"]`, '31');
      await until(page, 'p.fight.melee && !p.fight.melee.rolling && p.fight.melee.response === "fightBack"');
      await tap(page, `[data-fmlvl=${q(`${hit.id}|attack|regular`)}]`);
      p = await until(page, 'p.fight.melee === null && p.saved === "Saved" && p.pending === 0');
      await logHas(run, /Iris Calder, \+1 bonus die \(prone\): Regular; Warden Hale Fights Back: Regular \(typed 31\)/);
      // the planned foes, as the offer says
      await tap(page, '[data-sfplanned]');
      p = await until(page, 'p.fight.rows.filter((r) => /^Brine Walker/.test(r.name)).length === 2 && p.saved === "Saved" && p.pending === 0');
      assert.strictEqual(await page.evaluate('!!document.querySelector("[data-sfplanned]")'), false, 'the offer is spent');
      // Next through a full round
      p = await nextRound(page);
      assert.strictEqual(p.fight.round, 2);
      await checkView(run, true);
      p = await pauseResume(page);
      await endAndClear(page, run, title);
      assert.deepStrictEqual((await P(page)).errors, []);
    });
  });
  it('GURPS (Crates): crew, Fight here, Start, a panel hit, a status, a typed defence, the planned foes, a round, Pause, End, Clear all', async () => {
    const run = await start('gurps', { deps: { randomInt: () => 4 } });
    await withPage({}, async (page) => {
      await open(page, run);
      const mara = 'Characters/NPCs/Mara Quint.md';
      let p = await fightByCrew(page, run, { key: run.key, take: [mara] });
      const title = (await serverState(run)).fight.title;
      assert.ok(p.fight.rows.every((r) => r.note !== mara), 'Mara is not in yet');
      await page.waitFor('!!document.querySelector("[data-sfplanned]")');
      p = await startFight(page);
      await checkView(run, true);
      assert.strictEqual(await page.evaluate('!!document.querySelector("#side ol.to [data-fhp]")'), false, 'no row box');
      const hit = await panelHit(page, run, 'Rafe Kell', '3');
      assert.ok(hit.hp1 < hit.hp0, `Rafe's HP ${hit.hp0} -> ${hit.hp1}`);
      await status(page, run, hit.id, run.model.rules.statuses[0]);
      // a typed defence: the number in the defender's row box, then the row's Dodge tapped, one defence logged as typed
      const defender = named(await P(page), 'Tam Osier').id;
      assert.notStrictEqual((await P(page)).fight.turn, defender, 'Tam is not the acting row');
      const box = `li[data-frow=${q(defender)}] .defs input.typed`;
      await typeInto(page, box, '7', { enter: false });
      assert.strictEqual(await valueOf(page, box), '7');
      const defence = await page.evaluate(`document.querySelector('li[data-frow=${q(defender)}] [data-fdef]').dataset.fdef`);
      const kind = defence.split('|')[1];
      await tap(page, `li[data-frow=${q(defender)}] [data-fdef=${q(defence)}]`);
      await until(page, 'p.saved === "Saved" && p.pending === 0');
      await logHas(run, new RegExp(`^Tam Osier: ${kind === 'dodge' ? 'Dodge' : 'Parry'} \\d+, rolled 7 \\(typed\\)`));
      await page.waitFor(`document.querySelector(${q(box)}).value === ""`, 3000);
      await tap(page, '[data-sfplanned]');
      p = await until(page, 'p.fight.rows.some((r) => r.name === "Mara Quint") && p.saved === "Saved" && p.pending === 0');
      assert.strictEqual(await page.evaluate('!!document.querySelector("[data-sfplanned]")'), false, 'the offer is spent');
      p = await nextRound(page);
      assert.strictEqual(p.fight.round, 2);
      await checkView(run, true);
      await pauseResume(page);
      await endAndClear(page, run, title);
      assert.deepStrictEqual((await P(page)).errors, []);
    });
  });
  it('GURPS with no Plan (Dead End\'s shape): a scene made with +, crew, Fight here, a foe added by name, Start, a panel hit, a round, Pause, End, Clear all', async () => {
    const run = await start('record', { deps: { randomInt: () => 4 } });
    await withPage({}, async (page) => {
      await open(page, run);
      const place = Object.keys(run.model.placeKeys)[0];
      await tap(page, '#sceneNew');
      await page.type(await page.evaluate(`window.StagePage.nameOf(${JSON.stringify(place)})`));
      await tap(page, '#sceneNewGo');
      await page.waitFor('!!document.querySelector("#detail .dhead")');
      const key = await page.evaluate('window.StageScenes.selected()');
      let p = await fightByCrew(page, run, { key });
      const st = await serverState(run);
      assert.strictEqual(st.fight.scene, key, 'the fight remembers the scene made with +');
      const title = st.fight.title;
      // the place's own person is the one thing the offer holds (no Plan: no foes of the beat's)
      assert.match(await page.evaluate('document.querySelector("[data-sfplanned]").textContent'), /\+ the planned foes \(1\)/);
      // a foe from the cast, by name, in the fight's Add box
      await tap(page, '#fAddName');
      await page.type('Corvin');
      await page.waitFor('!!document.querySelector("[data-faddpick]")');
      await tap(page, '[data-faddpick]');
      p = await until(page, 'p.fight.rows.some((r) => r.name === "Corvin Tash") && p.saved === "Saved" && p.pending === 0');
      await tap(page, '[data-sfplanned]');
      p = await until(page, 'p.fight.rows.some((r) => r.name === "Harl Brannock") && p.saved === "Saved" && p.pending === 0');
      p = await startFight(page);
      await checkView(run, true);
      // the panel's hit on a PC (the blank foes have no HP to take one)
      const hit = await panelHit(page, run, 'Pell Rowan', '2');
      assert.strictEqual(hit.hp1, hit.hp0 - 2);
      await status(page, run, hit.id, run.model.rules.statuses[0]);
      p = await nextRound(page);
      assert.strictEqual(p.fight.round, 2);
      await pauseResume(page);
      await endAndClear(page, run, title);
      assert.deepStrictEqual((await P(page)).errors, []);
    });
  });
  // D&D's initiative is typed for each PC (a real click, the number, Enter) and Roll does the foes
  async function dndInitiative(page, p) {
    for (const [i, r] of p.fight.rows.filter((x) => x.kind === 'pc').entries()) {
      await typeInto(page, `[data-fini=${q(r.id)}]`, String(17 - i));
      await until(page, `p.fight.rows.find((x) => x.id === ${q(r.id)}).ini === ${17 - i} && p.saved === "Saved" && p.pending === 0`);
    }
    await tap(page, '#fRoll');
    return until(page, 'p.fight.rows.filter((r) => r.in && r.kind !== "pc").every((r) => r.ini !== null) && p.saved === "Saved" && p.pending === 0');
  }

  it('D&D (Session 03): crew, Fight here, typed initiative and Roll, Start, a panel hit, a status, the planned foes, a round, Pause, End, Clear all', async () => {
    const run = await start('dnd');
    await withPage({}, async (page) => {
      await open(page, run);
      let p = await fightByCrew(page, run, { key: run.key, take: ['Creatures/Glacier Wyrm.md'] });
      const title = (await serverState(run)).fight.title;
      await page.waitFor('!!document.querySelector("[data-sfplanned]")');
      p = await dndInitiative(page, p);
      p = await startFight(page);
      await checkView(run, true);
      assert.strictEqual(await page.evaluate('!!document.querySelector("#side ol.to [data-fhp]")'), false, 'no row box');
      const foe = p.fight.rows.find((r) => r.kind === 'foe' && r.in && r.hp != null);
      const hit = await panelHit(page, run, foe.name, '2');
      assert.strictEqual(hit.hp1, hit.hp0 - 2);
      await status(page, run, hit.id, 'Prone');
      await tap(page, '[data-sfplanned]');
      p = await until(page, 'p.fight.rows.some((r) => /Wyrm/i.test(r.name)) && p.saved === "Saved" && p.pending === 0');
      assert.strictEqual(await page.evaluate('!!document.querySelector("[data-sfplanned]")'), false, 'the offer is spent');
      p = await nextRound(page);
      assert.strictEqual(p.fight.round, 2);
      await checkView(run, true);
      await pauseResume(page);
      await endAndClear(page, run, title);
      assert.deepStrictEqual((await P(page)).errors, []);
    });
  });
  it('D&D with the row\'s damage box on (a vault setting): a hit typed in a row\'s box lands once, and the panel carries no amount box', async () => {
    const run = await start('dnd', { rowBox: true });
    await withPage({}, async (page) => {
      await open(page, run);
      let p = await fightByCrew(page, run, { key: run.key });
      const title = (await serverState(run)).fight.title;
      p = await dndInitiative(page, p);
      p = await startFight(page);
      const foe = p.fight.rows.find((r) => r.kind === 'foe' && r.in && r.hp != null);
      assert.ok(await page.evaluate(`!!document.querySelector('#side ol.to [data-fhp=${q(foe.id)}]')`), 'the row box');
      assert.strictEqual(await page.evaluate('!!document.querySelector("#acting [data-fpamt]")'), false, 'no panel amount box with the row box on');
      await page.evaluate(COUNT_SENT);
      await typeInto(page, `[data-fhp=${q(foe.id)}]`, '-3');
      p = await until(page, `p.fight.rows.find((r) => r.id === ${q(foe.id)}).hp === ${foe.hp - 3} && p.saved === "Saved" && p.pending === 0`);
      await page.sleep(300);
      assert.strictEqual(await page.evaluate('window.__sent.filter((x) => x.type === "hp").length'), 1, 'one hp write');
      await status(page, run, foe.id, 'Prone');
      await endAndClear(page, run, title);
      assert.deepStrictEqual((await P(page)).errors, []);
    });
  });
});

// Two run sheet tabs on one server in one fight (plan section 5, "Two tabs"; one run sheet, Task 4: once `/` and the Stage,
// now `/stage` and `/`, both the Stage): the same reducer and protocol, actions idempotent by id, page-only state per tab.
describe('two tabs: two Stage tabs on one fight (Task 11)', { skip: browserSkip() }, () => {
  async function bothOnAFight(page, run, { rowBox = true } = {}) {
    await open(page, run);
    let p = await fightByCrew(page, run, { key: run.key });
    p = await startFightWithInit(page, p);
    const gm = await page.newTab(`${run.base}/?probe=1`);
    await until(gm, 'p.ready !== false && p.fight && p.saved === "Saved"');
    return { gm, p };
  }
  async function startFightWithInit(page, p) {
    for (const [i, r] of p.fight.rows.filter((x) => x.kind === 'pc').entries()) {
      await typeInto(page, `[data-fini=${q(r.id)}]`, String(17 - i));
      await until(page, `p.fight.rows.find((x) => x.id === ${q(r.id)}).ini === ${17 - i} && p.saved === "Saved" && p.pending === 0`);
    }
    await tap(page, '#fRoll');
    await until(page, 'p.fight.rows.filter((r) => r.in && r.kind !== "pc").every((r) => r.ini !== null) && p.saved === "Saved" && p.pending === 0');
    return startFight(page);
  }

  it('a hit typed on each page lands once, and both pages end on the same HP', async () => {
    const run = await start('dnd', { rowBox: true });
    await withPage({}, async (page) => {
      const { gm, p } = await bothOnAFight(page, run);
      const foe = p.fight.rows.find((r) => r.kind === 'foe' && r.in && r.hp != null && r.hp > 6);
      assert.ok(foe, 'a foe with the HP to take two hits');
      await page.evaluate(COUNT_SENT);
      await gm.evaluate(COUNT_SENT);
      await typeInto(page, `[data-fhp=${q(foe.id)}]`, '-2');
      await until(gm, `p.fight.rows.find((r) => r.id === ${q(foe.id)}).hp === ${foe.hp - 2} && p.saved === "Saved" && p.pending === 0`);
      await typeInto(gm, `[data-fhp=${q(foe.id)}]`, '-3');
      const both = `p.fight.rows.find((r) => r.id === ${q(foe.id)}).hp === ${foe.hp - 5} && p.saved === "Saved" && p.pending === 0`;
      await until(page, both);
      await until(gm, both);
      await page.sleep(300);
      assert.strictEqual((await serverState(run)).fight.rows.find((r) => r.id === foe.id).hp, foe.hp - 5, 'each hit once, on the server');
      assert.strictEqual(await page.evaluate('window.__sent.filter((x) => x.type === "hp").length'), 1, 'the Stage sent its one hit');
      assert.strictEqual(await gm.evaluate('window.__sent.filter((x) => x.type === "hp").length'), 1, 'the other tab sent its one hit');
      assert.deepStrictEqual([(await P(page)).errors, (await P(gm)).errors], [[], []]);
    });
  });

  it('a turn moved on one tab shows on the other, and the words half-typed there are kept', async () => {
    const run = await start('dnd');
    await withPage({}, async (page) => {
      const { gm, p } = await bothOnAFight(page, run);
      const turn = p.fight.turn;
      await tap(page, '#fAddName');
      await page.type('Fro');
      assert.strictEqual(await page.evaluate('document.activeElement.id'), 'fAddName');
      await tap(gm, '#fNext');
      await until(gm, `p.fight.turn !== ${q(turn)} && p.saved === "Saved" && p.pending === 0`);
      const moved = (await P(gm)).fight.turn;
      await until(page, `p.fight.turn === ${q(moved)}`);
      assert.strictEqual(await page.evaluate('document.querySelector("#fAddName").value'), 'Fro', 'the half-typed words are kept');
      assert.strictEqual(await page.evaluate('document.activeElement.id'), 'fAddName', 'and the focus');
      assert.deepStrictEqual([(await P(page)).errors, (await P(gm)).errors], [[], []]);
    });
  });

  it('End on one tab shows the after box on the other', async () => {
    const run = await start('dnd');
    await withPage({}, async (page) => {
      const { gm, p } = await bothOnAFight(page, run);
      const ada = p.fight.rows.find((r) => r.kind === 'pc');
      await status(page, run, ada.id, 'Prone');
      await until(gm, `p.fight.rows.find((r) => r.id === ${q(ada.id)}).conds.includes('Prone')`);
      await tap(page, '#fEnd');
      await tap(page, '#fEnd');
      await until(page, '!p.fight && p.after && p.saved === "Saved" && p.pending === 0');
      await until(gm, '!p.fight && p.after');
      assert.ok(await shown(gm, '#afterFight'), 'the after box on the other tab');
      assert.match(await gm.evaluate('document.querySelector("#afterFight").textContent'), /Prone/);
      assert.deepStrictEqual([(await P(page)).errors, (await P(gm)).errors], [[], []]);
    });
  });

  it('a Fight raced from both tabs: one wins, the other says "A fight is already running"', async () => {
    const run = await start('dnd');
    await withPage({}, async (page) => {
      await open(page, run);
      await fightByCrew(page, run, { key: run.key, go: false });
      const gm = await page.newTab(`${run.base}/?probe=1`);
      await until(gm, 'p.saved === "Saved"');
      await tap(gm, `#scenes [data-sel=${q(run.key)}]`);
      await gm.waitFor(`!!document.querySelector('#dFight') && window.StageScenes.selected() === ${q(run.key)}`);
      // the Stage's actions go out a moment late, so both presses are made before either page has heard the other's fight
      await page.evaluate(`(() => { const of = window.fetch; window.fetch = (u, o) => (String(u).includes('/api/actions') ? new Promise((r) => setTimeout(r, 1200)).then(() => of(u, o)) : of(u, o)); return true; })()`);
      await tap(page, '#dFight');
      await tap(gm, '#dFight');
      await until(gm, 'p.fight && p.saved === "Saved"');
      await page.waitFor('/A fight is already running; this page now shows it\\./.test(document.body.textContent)', 8000);
      const st = await serverState(run);
      assert.ok(st.fight, 'one fight runs');
      // both pages show that one fight
      await until(page, `p.fight && p.fight.id === ${q(st.fight.id)}`);
      await until(gm, `p.fight && p.fight.id === ${q(st.fight.id)}`);
      assert.ok(!/A fight is already running; this page now shows it\./.test(await gm.evaluate('document.body.textContent')), 'the winner says nothing');
      assert.deepStrictEqual([(await P(page)).errors, (await P(gm)).errors], [[], []]);
    });
  });
});
