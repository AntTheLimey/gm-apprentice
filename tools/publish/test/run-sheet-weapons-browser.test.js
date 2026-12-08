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
const { openRunSheet, startFightHere } = require('./helpers/stage-page');
const { copyFixture, removeFixture } = require('./helpers/systems-fixture');
const FM = require('../lib/run-sheet/web/fight-math');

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

// the run sheet (the Stage at `/`): the beat's scene, All here, ⚔ Fight here, + the planned foes
async function fightOn(page, run, beat) {
  await openRunSheet(page, run);
  await startFightHere(page, run.model.beats[beat].key);
  return until(page, 'p.fight && p.fight.rows.length > 0 && p.saved === "Saved" && p.pending === 0');
}
let otherN = 0;
// actions sent as another window of the run sheet would send them: this page redraws when they land
async function fromOther(run, actions) {
  const { stateId } = await (await fetch(`${run.base}/api/state`)).json();
  const res = await fetch(`${run.base}/api/actions`, { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ stateId, base: 0, clientId: 'other-tab', actions: actions.map((a) => ({ id: `o-${++otherN}`, ...a })) }) });
  assert.strictEqual(res.status, 200);
}
const stateRow = async (run, id) => (await (await fetch(`${run.base}/api/state`)).json()).state.fight.rows.find((r) => r.id === id);
// a box's place once it is scrolled into view, as page.click scrolls it (the Stage's acting panel sits under the order,
// so a fold's boxes can start below the window)
async function boxInView(page, sel) {
  await page.evaluate(`(() => { const e = document.querySelector(${q(sel)}); if (e) e.scrollIntoView({ block: 'nearest', inline: 'nearest' }); })()`);
  return page.box(sel);
}
async function openFold(page, id) {
  await tap(page, `#acting [data-fweapons="${id}"] > summary`);
  await page.waitFor(`(() => { const e = document.querySelector(${q(`#acting [data-fwfind="${id}"]`)}); return e && !e.disabled; })()`, 5000);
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
      assert.deepStrictEqual(named(p, 'Vex Harrow').weapons.melee, { name: 'Shortsword', skill: 'Shortsword', level: 13, dmg: 'sw cut', reach: '1' });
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
      const lv = await boxInView(page, `#acting [data-fwl="${vex}|ranged"]`);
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

  // #939: a picked ranged weapon's Acc, RoF, Rcl and Bulk reach the To-hit calculator; a typed attack's stay blank
  it('a picked pistol\'s Acc, RoF, Recoil and Bulk fill the To-hit calculator', async () => {
    const run = await start();
    await withPage({ width: 1449, height: 762 }, async (page) => {
      let p = await fightOn(page, run, 2);
      p = await peek(page, p, 'Vex Harrow');
      const vex = named(p, 'Vex Harrow').id;
      await openFold(page, vex);
      await typeIn(page, `#acting [data-fwfind="${vex}"]`, '9mm');
      await page.waitFor(`/found/.test(document.querySelector(${q(`#acting [data-fwlist="${vex}"]`)}).options[0].textContent)`, 3000);
      await page.choose(`#acting [data-fwlist="${vex}"]`, 'Auto Pistol, 9mm');
      p = await until(page, `${weaponsOf(vex)}.ranged && ${weaponsOf(vex)}.ranged.name === "Auto Pistol, 9mm" && p.saved === "Saved" && p.pending === 0`);
      const w = named(p, 'Vex Harrow').weapons.ranged;
      assert.deepStrictEqual([w.acc, w.range, w.rof, w.rcl, w.bulk], ['2', '150/1850', '3', '2', '-2']);
      // the foe's block gives no Guns level: the to-hit is the GM's to type, and the figures stay with the pick
      if (!w.level) {
        await typeIn(page, `#acting [data-fwl="${vex}|ranged"]`, '12');
        await page.key('Enter');
        p = await until(page, `${weaponsOf(vex)}.ranged.level === 12 && p.saved === "Saved" && p.pending === 0`);
        assert.strictEqual(named(p, 'Vex Harrow').weapons.ranged.acc, '2', 'a level typed keeps the pick\'s figures');
      }
      await tap(page, '#fToHit');
      p = await until(page, 'p.tohit && p.tohit.open');
      await page.choose('#thType', 'Ranged');
      p = await until(page, 'p.tohit && p.tohit.typed.type === "ranged" && p.tohit.roll !== null');
      const calc = await page.evaluate('document.querySelector("#thBox").textContent');
      assert.match(calc, /Acc\s*2\b/, calc.slice(0, 600));
      assert.match(calc, /RoF\s*3\b/, calc.slice(0, 600));
    });
  });

  // the review of #917, 2: a half-typed attack is kept through a redraw from another window, and through a move to
  // another row straight from the box
  it('an attack typed when another window redraws the page is kept when the box is left', async () => {
    const run = await start();
    await withPage({ width: 1449, height: 762 }, async (page) => {
      let p = await fightOn(page, run, 2);
      p = await peek(page, p, 'Vex Harrow');
      const vex = named(p, 'Vex Harrow').id;
      const other = named(p, 'Bram Holt').id;
      await openFold(page, vex);
      const name = `#acting [data-fwn="${vex}|ranged"]`;
      await typeIn(page, name, 'Crossbow');
      // another window changes another row: this page redraws, the box put back with its words and focus
      await fromOther(run, [{ fight: p.fight.id, type: 'setStat', row: other, key: 'dodge', value: 9 }]);
      p = await until(page, `p.fight.rows.find((r) => r.id === ${q(other)}).dodge === 9 && p.saved === "Saved" && p.pending === 0`);
      assert.strictEqual(await page.evaluate(`document.activeElement === document.querySelector(${q(name)}) && document.activeElement.value`), 'Crossbow');
      // left with nothing more typed: a box the redraw drew fires no change, and the line still goes
      await page.key('Tab');
      p = await until(page, `${weaponsOf(vex)}.ranged && ${weaponsOf(vex)}.ranged.name === "Crossbow" && p.saved === "Saved" && p.pending === 0`);
      assert.strictEqual((await stateRow(run, vex)).weapons.ranged.name, 'Crossbow');
    });
  });

  it('an attack typed, then another row picked straight from the box, is kept as the first row\'s', async () => {
    const run = await start();
    await withPage({ width: 1449, height: 762 }, async (page) => {
      let p = await fightOn(page, run, 2);
      p = await peek(page, p, 'Vex Harrow');
      const vex = named(p, 'Vex Harrow').id;
      const other = named(p, 'Bram Holt').id;
      await openFold(page, vex);
      // typed, then another row picked straight from the box: the edit is Vex's, kept, and shown when Vex comes back
      await typeIn(page, `#acting [data-fwn="${vex}|melee"]`, 'Cudgel');
      await tap(page, `[data-fpeek="${other}"]`);
      p = await until(page, 'p.fight.actingName === "Bram Holt" && p.saved === "Saved" && p.pending === 0');
      p = await until(page, `${weaponsOf(vex)}.melee && ${weaponsOf(vex)}.melee.name === "Cudgel"`, 5000);
      assert.strictEqual((named(p, 'Bram Holt').weapons || {}).melee, undefined, 'never the row picked');
      p = await peek(page, p, 'Vex Harrow');
      assert.strictEqual(await valueOf(page, `#acting [data-fwn="${vex}|melee"]`), 'Cudgel');
    });
  });

  // the review of #917, 1: a GURPS fight started before this change (its rules copied at Start, with no word of weapons)
  it('a fight saved before the change takes an attack, and keeps it through a reload', async () => {
    const run = await start();
    const old = { ...run.model.rules.fight };
    delete old.weapons;
    await fromOther(run, [{ type: 'fightStart', title: 'Old fight', rules: JSON.parse(JSON.stringify(old)),
      rows: [FM.blankRow({ id: 'old1', name: 'Old Guard', ini: 5, speed: 5, st: 12, hp: 10, max: 10 })] }]);
    await withPage({ width: 1449, height: 762 }, async (page) => {
      await page.goto(`${run.base}/?probe=1`);
      let p = await until(page, 'p.fight && p.fight.rows.length === 1 && p.saved === "Saved" && p.pending === 0');
      assert.strictEqual((await (await fetch(`${run.base}/api/state`)).json()).state.fight.rules.weapons, undefined, 'the old fight\'s rules');
      p = await peek(page, p, 'Old Guard');
      await openFold(page, 'old1');
      await typeIn(page, '#acting [data-fwn="old1|melee"]', 'Mace');
      await page.key('Tab');
      await page.type('12');
      await page.key('Enter');
      p = await until(page, `${weaponsOf('old1')}.melee && ${weaponsOf('old1')}.melee.level === 12 && p.saved === "Saved" && p.pending === 0`);
      await page.reload();
      p = await until(page, 'p.fight && p.saved === "Saved" && p.pending === 0');
      assert.deepStrictEqual(named(p, 'Old Guard').weapons, { melee: { name: 'Mace', skill: '', level: 12, dmg: '' } });
      assert.deepStrictEqual((await stateRow(run, 'old1')).weapons.melee.name, 'Mace');
    });
  });

  // Vex with the weapons found and picked from its fold, then given Speed 9 so it acts first once the fight starts; the
  // panel left on a PC with HP, whom Vex hits. Answers { p, vex, pc }.
  async function vexHits(page, run, picks) {
    let p = await fightOn(page, run, 2);
    p = await peek(page, p, 'Vex Harrow');
    const vex = named(p, 'Vex Harrow').id;
    await openFold(page, vex);
    const find = `#acting [data-fwfind="${vex}"]`;
    const list = `#acting [data-fwlist="${vex}"]`;
    let typed = '';
    for (const [words, found, choice, kind] of picks) {
      // the search's words emptied (pressed at the box's right end, each letter taken back), then the next weapon's
      const fb = await boxInView(page, find);
      await page.clickAt(fb.right - 2, fb.top + fb.height / 2);
      await page.waitFor(`document.activeElement === document.querySelector(${q(find)})`, 2000);
      for (let i = 0; i < typed.length; i++) await page.key('Backspace');
      await page.type(words);
      typed = words;
      await page.waitFor(`/^${found} found/.test(document.querySelector(${q(list)}).options[0].textContent)`, 3000);
      await page.choose(list, choice);
      p = await until(page, `${weaponsOf(vex)}.${kind} && ${weaponsOf(vex)}.${kind}.name === ${q(choice)} && p.saved === "Saved" && p.pending === 0`);
    }
    await tap(page, `#acting [data-fs-speed="${vex}"]`);
    await page.type('9');
    await page.key('Enter');
    p = await until(page, `p.fight.rows.find((r) => r.id === ${q(vex)}).speed === 9 && p.saved === "Saved" && p.pending === 0`);
    await tap(page, '#fNext');
    if (await page.evaluate('Boolean(document.querySelector("#fStartAnyway"))')) await tap(page, '#fStartAnyway');
    p = await until(page, 'p.fight.started && p.saved === "Saved" && p.pending === 0');
    assert.strictEqual(p.fight.turn, vex);
    const pc = p.fight.rows.find((r) => r.kind === 'pc' && r.in && typeof r.hp === 'number');
    p = await peek(page, p, pc.name);
    return { p, vex, pc };
  }

  // the review of #917, 4: a bow's damage comes from the bow's own ST: said in its fold and on its offer, never filled
  it('a bow is not filled from the foe\'s ST, and says why', async () => {
    const run = await start();
    await withPage({ width: 1449, height: 762 }, async (page) => {
      const { vex, pc } = await vexHits(page, run, [['longbow', 1, 'Longbow', 'ranged']]);
      const bow = `#acting [data-fpwfill="${pc.id}|${vex}|ranged"]`;
      assert.strictEqual(await page.evaluate(`document.querySelector(${q(bow)}).disabled`), true);
      assert.match(await page.evaluate(`document.querySelector(${q(bow)}).title`), /weapon's own ST/);
      await peek(page, await settled(page), 'Vex Harrow');
      assert.match(await text(page, `#acting [data-fweapons="${vex}"] .wline:nth-of-type(2) .wdice`), /the weapon's own ST/);
    });
  });

  // the review of #917, 5: with the row damage box setting on, the offers fill the row's box
  it('with the row box setting on, an offer fills the row\'s box and nothing is applied', async () => {
    const run = await start();
    await withPage({ width: 1449, height: 762 }, async (page) => {
      const { vex, pc } = await vexHits(page, run, [['shortsword', 6, 'Shortsword', 'melee']]);
      await tap(page, '#acting [data-frowbox]');
      await page.waitFor(`Boolean(document.querySelector('#side ol.to [data-fhp="${pc.id}"]'))`, 5000);
      const sword = `#acting [data-fpwfill="${pc.id}|${vex}|melee"]`;
      await page.waitFor(`Boolean(document.querySelector(${q(sword)}))`, 3000);
      await tap(page, sword);
      await page.waitFor(`document.querySelector('[data-fhp="${pc.id}"]').value === "2d-1 cut"`, 3000);
      const p = await settled(page);
      assert.strictEqual(named(p, pc.name).hp, pc.hp, 'filled, not applied');
    });
  });
  // CodeRabbit on #917: a list that could not be read is asked for again when the fold is opened again
  it('a weapon list that could not be read is asked for again when the Attacks fold opens again', async () => {
    const run = await start();
    await withPage({ width: 1449, height: 762 }, async (page) => {
      let p = await fightOn(page, run, 2);
      p = await peek(page, p, 'Vex Harrow');
      const vex = named(p, 'Vex Harrow').id;
      const fold = `#acting [data-fweapons="${vex}"]`;
      // the server down for the first ask only, as a failed answer from it would be
      await page.evaluate(`(() => { const real = window.fetch; let n = 0;
        window.fetch = (u, o) => (String(u).startsWith('/api/weapons') && n++ === 0 ? Promise.resolve(new Response('down', { status: 503 })) : real(u, o)); })()`);
      await tap(page, `${fold} > summary`);
      await page.waitFor(`/could not be read/.test(document.querySelector(${q(`${fold} .wsay`)}).textContent)`, 5000);
      assert.strictEqual(await page.evaluate(`document.querySelector(${q(`#acting [data-fwfind="${vex}"]`)}).disabled`), true);
      await page.sleep(300);
      assert.match(await text(page, `${fold} .wsay`), /could not be read/, 'a redraw alone does not ask again');
      await tap(page, `${fold} > summary`);
      await tap(page, `${fold} > summary`);
      await page.waitFor(`(() => { const e = document.querySelector(${q(`#acting [data-fwfind="${vex}"]`)}); return e && !e.disabled; })()`, 5000);
      assert.doesNotMatch(await text(page, `${fold} .wsay`), /could not be read/);
    });
  });

  // CodeRabbit on #917: a weapon arrowed to on the closed list is picked when the list is left with Tab.
  // Windows's and Linux's Chrome only: on macOS ArrowDown opens the native menu.
  it('a weapon arrowed to on the closed list is picked on Tab', { skip: process.platform === 'darwin' && 'ArrowDown opens the native menu on macOS' }, async () => {
    const run = await start();
    await withPage({ width: 1449, height: 762 }, async (page) => {
      let p = await fightOn(page, run, 2);
      p = await peek(page, p, 'Vex Harrow');
      const vex = named(p, 'Vex Harrow').id;
      await openFold(page, vex);
      const list = `#acting [data-fwlist="${vex}"]`;
      await typeIn(page, `#acting [data-fwfind="${vex}"]`, 'shortsword');
      await page.waitFor(`/^6 found/.test(document.querySelector(${q(list)}).options[0].textContent)`, 3000);
      await page.key('Tab');
      await page.waitFor(`document.activeElement === document.querySelector(${q(list)})`, 2000);
      await page.key('ArrowDown');
      await page.waitFor(`document.querySelector(${q(list)}).selectedIndex > 0`, 2000);
      const sent = await stateRow(run, vex);
      assert.ok(!(sent.weapons && sent.weapons.melee), 'an arrow alone picks nothing');
      await page.key('Tab');
      p = await until(page, `${weaponsOf(vex)}.melee && ${weaponsOf(vex)}.melee.name === "Shortsword" && p.saved === "Saved" && p.pending === 0`);
      assert.strictEqual(named(p, 'Vex Harrow').weapons.melee.level, 13);
    });
  });
});
