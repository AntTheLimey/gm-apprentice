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
