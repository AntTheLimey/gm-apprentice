'use strict';
// #917: a GURPS foe's melee and ranged attack, by real input, in a real browser against the real server in this process
// on a temp copy of the GURPS fixture. The Attacks fold in the foe's panel: a weapon found in the search and picked from
// its list (its to-hit from the foe's stat block, its damage by the foe's ST), a ranged one typed; the To-hit dialog
// opens on them; the damage controls of the PC the foe hits offer the weapon's damage; nothing reaches the players.
// Real input only (helpers/cdp.js): held clicks, key presses, inserted text, `choose` on a list. Skipped without Chrome,
// except on CI.
const { describe, it, after } = require('node:test');
const assert = require('node:assert');
const { createTableServer, listenLocal } = require('../lib/run-sheet/server');
const { listSessions, pickSession } = require('../lib/run-sheet/sessions');
const { browserSkip } = require('./helpers/browser');
const { withPage } = require('./helpers/cdp');
const { copyFixture, removeFixture } = require('./helpers/systems-fixture');

const PARTY = ['Characters/PCs/Corin Ash.md', 'Characters/PCs/Lysa Venn.md', 'Characters/PCs/Orrin Tate.md', 'Characters/PCs/Sela Drake.md'];
const made = [];
const servers = [];
after(async () => {
  for (const t of servers) { try { await t.close(); } catch { /* closed already */ } }
  for (const d of made) removeFixture(d);
});
async function start() {
  const vault = copyFixture('run-sheet-gurps');
  made.push(vault);
  const picked = pickSession(listSessions(vault), 'Session 01 - Crates', vault);
  assert.ok(picked.session, picked.error);
  const t = createTableServer({ vaultPath: vault, session: picked.session, party: PARTY, deps: { delayMs: 20, log: () => {} } });
  const port = await listenLocal(t.server, 0);
  servers.push(t);
  const base = `http://127.0.0.1:${port}`;
  const model = (await (await fetch(`${base}/api/model`)).json()).model;
  return { ...t, vault, base, model };
}

const PROBE = 'JSON.parse(document.body.dataset.probe || "null")';
const until = (page, test, ms) => page.waitFor(`(() => { const p = ${PROBE}; return p && (${test}) && p; })()`, ms);
const settled = (page) => until(page, 'p.saved === "Saved" && p.pending === 0');
const q = (v) => JSON.stringify(v);
async function tap(page, sel) {
  const r = await page.click(sel);
  assert.ok(r.inView && r.hit, `click ${sel}: ${JSON.stringify(r)}`);
  return r;
}
async function typeIn(page, sel, text) {
  await tap(page, sel);
  await page.waitFor(`document.activeElement === document.querySelector(${q(sel)})`, 2000);
  await page.type(String(text));
}
const named = (p, name) => p.fight.rows.find((r) => r.name === name);
const text = (page, sel) => page.evaluate(`(() => { const e = document.querySelector(${q(sel)}); return e ? e.textContent : null; })()`);
const has = (page, sel) => page.evaluate(`Boolean(document.querySelector(${q(sel)}))`);
const valueOf = (page, sel) => page.evaluate(`(() => { const e = document.querySelector(${q(sel)}); return e ? e.value : null; })()`);
const weaponsOf = (id) => `(p.fight.rows.find((r) => r.id === ${q(id)}).weapons || {})`;

async function fightOn(page, run, beat) {
  await page.goto(`${run.base}/?probe=1`);
  await settled(page);
  const b = run.model.beats[beat];
  await tap(page, `[id="beat:${b.key}"] [data-all]`);
  await settled(page);
  await tap(page, `[id="beat:${b.key}"] [data-fight]`);
  return until(page, 'p.fight && p.fight.rows.length > 0 && p.saved === "Saved" && p.pending === 0');
}
async function peek(page, p, name) {
  await tap(page, `[data-fpeek="${named(p, name).id}"]`);
  return until(page, `p.fight.actingName === ${q(name)}`);
}

describe('#917: a GURPS foe\'s melee and ranged attack, by real input', { skip: browserSkip() }, () => {
  it('found and picked, typed, used by To-hit and by the damage controls of the PC it hits; never on the players\' screen', async () => {
    const run = await start();
    await withPage({ width: 1449, height: 762 }, async (page) => {
      let p = await fightOn(page, run, 2);
      p = await peek(page, p, 'Vex Harrow');
      const vex = named(p, 'Vex Harrow').id;
      const fold = `#acting [data-fweapons="${vex}"]`;
      // folded until opened: nothing asked for, nothing in the way
      assert.ok(await has(page, fold), 'the Attacks fold');
      assert.strictEqual(await page.evaluate(`document.querySelector(${q(fold)}).open`), false);
      assert.strictEqual(await has(page, `#acting [data-fwn="${vex}|melee"]`), false);
      await tap(page, `${fold} > summary`);
      const find = `#acting [data-fwfind="${vex}"]`;
      const list = `#acting [data-fwlist="${vex}"]`;
      await page.waitFor(`(() => { const e = document.querySelector(${q(find)}); return e && !e.disabled; })()`, 5000);

      // the search narrows the list as it is typed; a pick fills the melee line: the level from Vex's block (Shortsword (13))
      await typeIn(page, find, 'shortsword');
      // the Shortsword's two modes, and the Cutlass's and the Baton's, which use the Shortsword skill
      await page.waitFor(`/^6 found/.test(document.querySelector(${q(list)}).options[0].textContent)`, 3000);
      assert.deepStrictEqual(await page.evaluate(`Array.from(document.querySelector(${q(list)}).options).slice(1).map((o) => o.textContent.split(' · ').slice(0, 2).join(' '))`),
        ['Shortsword sw cut', 'Shortsword thr imp', 'Cutlass sw cut', 'Cutlass thr imp', 'Baton sw cr', 'Baton thr cr']);
      await page.choose(list, 'Shortsword');
      p = await until(page, `${weaponsOf(vex)}.melee && ${weaponsOf(vex)}.melee.level === 13 && p.saved === "Saved" && p.pending === 0`);
      assert.deepStrictEqual(named(p, 'Vex Harrow').weapons.melee, { name: 'Shortsword', skill: 'Shortsword', level: 13, dmg: 'sw cut' });
      assert.strictEqual(await valueOf(page, `#acting [data-fwl="${vex}|melee"]`), '13');
      // its damage by Vex's ST 13: sw is 2d-1
      assert.match(await text(page, `${fold} > summary`), /Melee Shortsword 13, sw cut \(2d-1 cut\)/);

      // a ranged attack typed by hand: name, to-hit, damage; Enter sends the line
      await typeIn(page, `#acting [data-fwn="${vex}|ranged"]`, 'Old pistol');
      await page.key('Tab');
      await page.waitFor(`document.activeElement === document.querySelector(${q(`#acting [data-fwl="${vex}|ranged"]`)})`, 3000);
      await page.type('11');
      await page.key('Tab');
      await page.waitFor(`document.activeElement === document.querySelector(${q(`#acting [data-fwd="${vex}|ranged"]`)})`, 3000);
      await page.type('2d+2 pi');
      await page.key('Enter');
      p = await until(page, `${weaponsOf(vex)}.ranged && ${weaponsOf(vex)}.ranged.dmg === "2d+2 pi" && p.saved === "Saved" && p.pending === 0`);
      assert.deepStrictEqual(named(p, 'Vex Harrow').weapons.ranged, { name: 'Old pistol', skill: '', level: 11, dmg: '2d+2 pi' });
      // a to-hit no whole number from 1 to 99 is said on the box and not sent
      // pressed at its right end, so the caret is after both figures
      const lv = await page.box(`#acting [data-fwl="${vex}|ranged"]`);
      await page.clickAt(lv.right - 2, lv.top + lv.height / 2);
      await page.waitFor(`document.activeElement === document.querySelector(${q(`#acting [data-fwl="${vex}|ranged"]`)})`, 2000);
      await page.key('Backspace');
      await page.key('Backspace');
      await page.type('0');
      await page.key('Enter');
      assert.strictEqual(await page.evaluate(`document.querySelector(${q(`#acting [data-fwl="${vex}|ranged"]`)}).validationMessage`), 'A whole number from 1 to 99');
      p = await settled(page);
      assert.strictEqual(named(p, 'Vex Harrow').weapons.ranged.level, 11);
      await page.key('Backspace');
      await page.type('12');
      await page.key('Enter');
      p = await until(page, `${weaponsOf(vex)}.ranged.level === 12 && p.saved === "Saved" && p.pending === 0`);

      // To-hit opens on the melee attack, its damage shown; Ranged takes the ranged one
      await tap(page, '#fToHit');
      p = await until(page, 'p.tohit && p.tohit.open && p.tohit.roll !== null');
      assert.deepStrictEqual(p.tohit.typed, { level: '13', type: 'melee', name: 'Shortsword' });
      assert.strictEqual(p.tohit.roll, '13');
      await page.waitFor('/2d-1 cut/.test(document.querySelector("#thBox").textContent)', 3000);
      await page.choose('#thType', 'Ranged');
      p = await until(page, 'p.tohit && p.tohit.typed.type === "ranged" && p.tohit.roll === "12"');
      assert.deepStrictEqual(p.tohit.typed, { level: '12', type: 'ranged', name: 'Old pistol' });
      await page.waitFor('/2d\\+2 pi/.test(document.querySelector("#thBox").textContent)', 3000);
      await tap(page, '#thClose');
      p = await until(page, '!p.tohit');
      assert.strictEqual(named(p, 'Vex Harrow').skill, null, 'the dialog wrote no Skill to the row');

      // Vex acts first (Speed 9); the PC it hits is offered its attacks' damage, and a tap fills the controls
      await tap(page, `#acting [data-fs-speed="${vex}"]`);
      await page.type('9');
      await page.key('Enter');
      p = await until(page, `p.fight.rows.find((r) => r.id === ${q(vex)}).speed === 9 && p.saved === "Saved" && p.pending === 0`);
      await tap(page, '#fNext');
      if (await page.evaluate('Boolean(document.querySelector("#fStartAnyway"))')) await tap(page, '#fStartAnyway');
      p = await until(page, 'p.fight.started && p.saved === "Saved" && p.pending === 0');
      assert.strictEqual(p.fight.turn, vex);
      const pc = p.fight.rows.find((r) => r.kind === 'pc' && r.in && typeof r.hp === 'number');
      assert.ok(pc, 'a PC with HP in the fight');
      p = await peek(page, p, pc.name);
      const fill = `#acting [data-fpwfill="${pc.id}|${vex}|melee"]`;
      assert.match(await text(page, `#acting .pdmg .wfrom`), /^Vex's:Shortsword 2d-1 cutOld pistol 2d\+2 pi$/);
      await tap(page, fill);
      await page.waitFor(`document.querySelector(${q(`#acting [data-fpamt="${pc.id}"]`)}).value === "2d-1"`, 3000);
      assert.strictEqual(await valueOf(page, `#acting [data-fptype="${pc.id}"]`), 'cut');
      assert.match(await text(page, `#acting [data-fppre="${pc.id}"]`), /^Rolls 2d-1, cut to the torso, then takes it from HP /);
      p = await settled(page);
      assert.strictEqual(named(p, pc.name).hp, pc.hp, 'filled, not applied');

      // nothing of it on the players' screen, which shows the fight's order
      const view = JSON.stringify(await (await fetch(`${run.base}/api/players/view`)).json());
      assert.match(view, /"order":\{/, 'the players see the order');
      for (const word of ['Shortsword', 'Old pistol', '2d-1', '2d+2', 'sw cut']) assert.ok(!view.includes(word), `the view: ${word}`);
    });
  });
});
