'use strict';
// #916: damage and healing in the acting panel's plain controls, the rows' type-in box gone unless the vault's setting
// (vault.run_sheet.row_damage_box) brings it back. In a real browser, against the real server in this process, on temp
// copies of the GURPS and CoC fixtures. Real input only (helpers/cdp.js): held clicks, key presses, inserted text,
// `choose` on a list; the test reads `?probe=1`'s `body.dataset.probe` and the DOM. Skipped without Chrome, except on CI.
const { describe, it, after } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { createTableServer, listenLocal } = require('../lib/run-sheet/server');
const { listSessions, pickSession } = require('../lib/run-sheet/sessions');
const { browserSkip } = require('./helpers/browser');
const { withPage } = require('./helpers/cdp');
const { copyFixture, removeFixture } = require('./helpers/systems-fixture');
const { NEW_FILE, at: settingsAt } = require('../lib/settings/layout');

const VAULTS = {
  coc: {
    fixture: 'run-sheet-coc', session: 'Session 01 - Fog Bound',
    party: ['Characters/PCs/Iris Calder.md', 'Characters/PCs/Jonas Finch.md', 'Characters/PCs/Mabel Quill.md'],
  },
  gurps: {
    fixture: 'run-sheet-gurps', session: 'Session 01 - Crates',
    party: ['Characters/PCs/Corin Ash.md', 'Characters/PCs/Lysa Venn.md', 'Characters/PCs/Orrin Tate.md', 'Characters/PCs/Sela Drake.md'],
  },
};
const made = [];
const servers = [];
after(async () => {
  for (const t of servers) { try { await t.close(); } catch { /* closed already */ } }
  for (const d of made) removeFixture(d);
});
async function start(which, more) {
  const v = VAULTS[which];
  const vault = copyFixture(v.fixture);
  made.push(vault);
  const picked = pickSession(listSessions(vault), v.session, vault);
  assert.ok(picked.session, picked.error);
  const t = createTableServer({ vaultPath: vault, session: picked.session, party: v.party, deps: { delayMs: 20, log: () => {}, ...(more || {}) } });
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
// a box clicked, then the text typed once it has focus
async function typeIn(page, sel, text) {
  await tap(page, sel);
  await page.waitFor(`document.activeElement === document.querySelector(${q(sel)})`, 2000);
  await page.type(String(text));
}
const named = (p, name) => p.fight.rows.find((r) => r.name === name);
const text = (page, sel) => page.evaluate(`(() => { const e = document.querySelector(${q(sel)}); return e ? e.textContent : null; })()`);
const has = (page, sel) => page.evaluate(`Boolean(document.querySelector(${q(sel)}))`);
const valueOf = (page, sel) => page.evaluate(`(() => { const e = document.querySelector(${q(sel)}); return e ? e.value : null; })()`);
const logOf = async (run) => (await (await fetch(`${run.base}/api/state`)).json()).state.events.filter((e) => e.fight).map((e) => e.text);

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

describe('#916: damage and healing in the fight panel, by real input', { skip: browserSkip() }, () => {
  it('GURPS: no box on the rows; the panel takes 9, cut, Arm, says what it will do, Applies; Heal 3; the setting brings the row box back', async () => {
    const run = await start('gurps');
    await withPage({ width: 1449, height: 762 }, async (page) => {
      let p = await fightOn(page, run, 2);
      // by default no row carries the type-in box (nor its ½ and Res)
      assert.strictEqual(await has(page, '#side ol.to [data-fhp]'), false, 'no row box');
      p = await peek(page, p, 'Vex Harrow');
      const vex = named(p, 'Vex Harrow').id;
      const hp0 = named(p, 'Vex Harrow').hp;
      assert.strictEqual(hp0, 13);
      const amt = `#acting [data-fpamt="${vex}"]`;
      const type = `#acting [data-fptype="${vex}"]`;
      const loc = `#acting [data-fploc="${vex}"]`;
      const pre = `#acting [data-fppre="${vex}"]`;
      assert.ok(await has(page, amt), 'the panel has the amount box');
      // the HP figure and max stay on the row
      assert.ok(await has(page, `li[data-frow="${vex}"] [data-fmax="${vex}"]`));
      // with no type, the location list waits for one
      assert.strictEqual(await page.evaluate(`document.querySelector(${q(loc)}).disabled`), true);
      await page.choose(type, 'cut');
      await page.waitFor(`!document.querySelector(${q(loc)}).disabled`, 3000);
      await page.choose(loc, 'Arm');
      await typeIn(page, amt, '9');
      // the preview says what Apply will do, worked out by the reducer on a copy: 9 cut to the arm, DR 1, 13 HP
      await page.waitFor(`/HP 13 → 6$/.test(document.querySelector(${q(pre)}).textContent)`, 3000);
      const said = await text(page, pre);
      assert.match(said, /^Arm: 9 cut − DR 1 = 8/, said);
      assert.strictEqual(named(await settled(page), 'Vex Harrow').hp, 13, 'nothing applied before Apply');
      await tap(page, `#acting [data-fpapply="${vex}"]`);
      p = await until(page, `p.fight.rows.find((r) => r.id === ${q(vex)}).hp === 6 && p.saved === "Saved" && p.pending === 0`);
      assert.deepStrictEqual(named(p, 'Vex Harrow').crippled, ['arm']);
      assert.ok((await logOf(run)).some((l) => /^Vex Harrow, arm: 9 cut/.test(l)), (await logOf(run)).join(' | '));
      // the controls empty for the next hit: no amount, no type, the torso
      assert.strictEqual(await valueOf(page, amt), '');
      assert.strictEqual(await valueOf(page, type), '');
      assert.strictEqual(await valueOf(page, loc), 'torso');

      // healing: the amount and Heal
      await typeIn(page, amt, '3');
      await tap(page, `#acting [data-fpheal="${vex}"]`);
      p = await until(page, `p.fight.rows.find((r) => r.id === ${q(vex)}).hp === 9 && p.saved === "Saved" && p.pending === 0`);

      // raw injury with Enter: no type, the number alone
      await typeIn(page, amt, '2');
      await page.waitFor(`document.querySelector(${q(pre)}).textContent === '2 damage: HP 9 → 7'`, 3000);
      await page.key('Enter');
      p = await until(page, `p.fight.rows.find((r) => r.id === ${q(vex)}).hp === 7 && p.saved === "Saved" && p.pending === 0`);

      // the setting: on, every row has its box again and the panel has only the setting; written to the vault
      await tap(page, '#acting [data-frowbox]');
      await page.waitFor(`Boolean(document.querySelector('#side ol.to [data-fhp="${vex}"]'))`, 5000);
      assert.strictEqual(await has(page, amt), false, 'no panel controls with the row box on');
      assert.match(fs.readFileSync(settingsAt(run.vault, NEW_FILE), 'utf8'), /row_damage_box: true/);
      // the old box works as it did
      await tap(page, `[data-fhp="${vex}"]`);
      await page.type('-1');
      await page.key('Enter');
      p = await until(page, `p.fight.rows.find((r) => r.id === ${q(vex)}).hp === 6 && p.saved === "Saved" && p.pending === 0`);
      // and off again
      await tap(page, '#acting [data-frowbox]');
      await page.waitFor(`!document.querySelector('#side ol.to [data-fhp]') && Boolean(document.querySelector(${q(amt)}))`, 5000);
      assert.match(fs.readFileSync(settingsAt(run.vault, NEW_FILE), 'utf8'), /row_damage_box: false/);
    });
  });

  it('the setting changed in another window keeps a jot being typed, its focus and caret (#937 review)', async () => {
    const run = await start('gurps');
    await withPage({ width: 1449, height: 762 }, async (page) => {
      await page.goto(`${run.base}/?probe=1`);
      await settled(page);
      const jot = '#sheet input[data-jot]';
      assert.ok(await has(page, jot), 'a jot box');
      await typeIn(page, jot, 'the crates shift');
      // another window turns the row box on: this page hears it and redraws
      const r = await fetch(`${run.base}/api/settings/row-damage-box`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ on: true }) });
      assert.strictEqual(r.status, 200);
      // nothing on a sheet with no fight shows the box, so the page is given time to hear and redraw (the old code's
      // plain redraw emptied the jot within it)
      await page.sleep(800);
      assert.strictEqual(await valueOf(page, jot), 'the crates shift');
      assert.ok(await page.evaluate(`document.activeElement === document.querySelector(${q(jot)}) && document.activeElement.selectionStart === 16`), 'focus and caret kept');
    });
  });

  it('GURPS: a pool the row holds a figure in is offered: FP lost from the panel, HP untouched', async () => {
    const run = await start('gurps');
    await withPage({ width: 1449, height: 762 }, async (page) => {
      let p = await fightOn(page, run, 2);
      // a PC's panel: the name picks it
      const pc = p.fight.rows.find((r) => r.kind === 'pc' && r.in && typeof r.fp === 'number' && typeof r.hp === 'number');
      assert.ok(pc, 'a PC with FP');
      p = await peek(page, p, pc.name);
      const pool = `#acting [data-fppool="${pc.id}"]`;
      assert.ok(await has(page, pool), 'the pool list');
      await page.choose(pool, 'FP');
      await page.waitFor(`/^Lose FP$/.test(document.querySelector('#acting [data-fpapply="${pc.id}"]').textContent)`, 3000);
      // no type or place for a pool
      assert.strictEqual(await has(page, `#acting [data-fptype="${pc.id}"]`), false);
      await typeIn(page, `#acting [data-fpamt="${pc.id}"]`, '2');
      await page.waitFor(`document.querySelector('#acting [data-fppre="${pc.id}"]').textContent === 'FP −2: FP ${pc.fp} → ${pc.fp - 2}'`, 3000);
      await tap(page, `#acting [data-fpapply="${pc.id}"]`);
      p = await until(page, `p.fight.rows.find((r) => r.id === ${q(pc.id)}).fp === ${pc.fp - 2} && p.saved === "Saved" && p.pending === 0`);
      assert.strictEqual(named(p, pc.name).hp, pc.hp, 'HP untouched');
      // an amount typed and not applied: the row says it waits as it is typed, before any redraw (#937 review)
      await typeIn(page, `#acting [data-fpamt="${pc.id}"]`, '1');
      await page.waitFor(`Boolean(document.querySelector('li[data-row2="${pc.id}"] .pendnum'))`, 3000);
      // and with the panel on another row, still
      p = await peek(page, p, 'Vex Harrow');
      await page.waitFor(`Boolean(document.querySelector('li[data-row2="${pc.id}"] .pendnum'))`, 3000);
      assert.strictEqual(named(p, pc.name).fp, pc.fp - 2, 'nothing applied by moving on');
      // the setting turned on: the entry typed in the panel moves to the PC's row box, never hidden (#937 review)
      await tap(page, '#acting [data-frowbox]');
      await page.waitFor(`Boolean(document.querySelector('#side ol.to [data-fhp="${pc.id}"]'))`, 5000);
      // the controls went back to HP after the FP hit, so the '1' is HP damage
      assert.strictEqual(await valueOf(page, `#side ol.to [data-fhp="${pc.id}"]`), '1');
      // and off again: back in the panel, HP 1, still waiting, still not applied
      await tap(page, '#acting [data-frowbox]');
      await page.waitFor(`!document.querySelector('#side ol.to [data-fhp]')`, 5000);
      p = await peek(page, await settled(page), pc.name);
      assert.strictEqual(await valueOf(page, `#acting [data-fpamt="${pc.id}"]`), '1');
      assert.strictEqual(await valueOf(page, `#acting [data-fppool="${pc.id}"]`), 'hp');
      assert.ok(await has(page, `li[data-row2="${pc.id}"] .pendnum`), 'still waits');
      assert.strictEqual(named(p, pc.name).fp, pc.fp - 2, 'nothing applied by the switch');
    });
  });

  it('CoC: a won Fight Back puts its damage in the panel, with the DB setting; Apply rolls it; Extreme and impaling sit with it', async () => {
    // every die a 3: a d100 of 33, a 1D6 of 3, a 1D4 of 3
    const run = await start('coc', { randomInt: () => 3 });
    await withPage({ width: 1449, height: 762 }, async (page) => {
      const at = run.model.beats.findIndex((b) => /Net Loft/.test(b.title));
      let p = await fightOn(page, run, at);
      await tap(page, '#fNext');
      await page.waitFor('document.querySelector("#fStartAnyway")', 3000);
      await tap(page, '#fStartAnyway');
      p = await until(page, 'p.fight.started && p.saved === "Saved" && p.pending === 0');
      assert.strictEqual(await has(page, '#side ol.to [data-fhp]'), false, 'no row box');
      const iris = named(p, 'Iris Calder').id;
      const c1 = named(p, 'Dock Cultist 1').id;
      const hp0 = named(p, 'Iris Calder').hp;
      // SAN picked in Iris's panel before the exchange (#937 review): owed damage is HP's, so no pool list, HP's words
      p = await peek(page, p, 'Iris Calder');
      await page.choose(`#acting [data-fppool="${iris}"]`, 'SAN');
      await page.waitFor(`/^Lose SAN$/.test(document.querySelector('#acting [data-fpapply="${iris}"]').textContent)`, 3000);
      // Iris attacks Dock Cultist 1, which Fights Back and wins: the damage is owed to Iris, in the panel, focused
      await tap(page, `[data-fmelee="${c1}|fightBack"]`);
      await until(page, 'p.fight.melee && !p.fight.melee.rolling');
      await tap(page, `[data-fmlvl="${c1}|attack|fail"]`);
      p = await until(page, `p.fight.melee === null && p.fight.dmg && p.fight.dmg.on === ${q(iris)} && p.saved === "Saved" && p.pending === 0`);
      const amt = `#acting [data-fpamt="${iris}"]`;
      await page.waitFor(`document.activeElement === document.querySelector(${q(amt)})`, 3000);
      // Iris's own panel is open (the SAN pick above), so its heading is hers; the owed damage sits in it
      assert.match(await text(page, `#acting [data-fpdmg="${iris}"]`), /^Damage \/ healing:/);
      assert.match(await text(page, `#acting [data-fpdmg="${iris}"] .dmgbox`), /Dock Cultist 1's damage, DB \+1D4:fullhalfnone/);
      // the row's second line no longer carries it
      assert.doesNotMatch(await page.evaluate(`(() => { const l = document.querySelector('li[data-row2=${q(iris)}]'); return l ? l.textContent : ''; })()`), /damage, DB/);
      // no Heal while the damage is owed: it would heal the owed total
      assert.strictEqual(await has(page, `#acting [data-fpheal="${iris}"]`), false, 'no Heal while owed');
      assert.strictEqual(await has(page, `#acting [data-fppool="${iris}"]`), false, 'no pool list while owed');
      assert.strictEqual(await text(page, `#acting [data-fpapply="${iris}"]`), 'Apply damage');
      await page.type('1D6+DB');
      await page.waitFor(`document.querySelector('#acting [data-fppre="${iris}"]').textContent === 'Rolls 1D6+1D4, then takes it from HP ${hp0}'`, 3000);
      // half DB from the panel's own button
      await tap(page, `[data-fdmgdb="${iris}|half"]`);
      p = await until(page, 'p.fight.dmg && p.fight.dmg.mode === "half"');
      assert.match(await text(page, `#acting [data-fppre="${iris}"]`), /^Rolls 1D6\+1D2/);
      await tap(page, `#acting [data-fpapply="${iris}"]`);
      p = await until(page, `p.fight.dmg === null && p.fight.rows.find((r) => r.id === ${q(iris)}).hp === ${hp0 - 6} && p.saved === "Saved" && p.pending === 0`);
      assert.match((await logOf(run)).slice(-1)[0], /^Iris Calder, hit by Dock Cultist 1 \(half DB\): 1D6\+1D2 = 3\+3 = 6\.$/);

      // Iris hits Dock Cultist 1 at Extreme on her turn: the offer and impaling sit in the panel; the max is one tap
      await tap(page, `[data-fmelee="${c1}|fightBack"]`);
      await until(page, 'p.fight.melee && !p.fight.melee.rolling');
      await tap(page, `[data-fmlvl="${c1}|attack|extreme"]`);
      p = await until(page, `p.fight.melee === null && p.fight.dmg && p.fight.dmg.on === ${q(c1)} && p.fight.dmg.offer && p.saved === "Saved" && p.pending === 0`);
      // the panel is Iris's, the damage the cultist's: the heading names whose it is
      assert.match(await text(page, `#acting [data-fpdmg="${c1}"]`), /^Damage to Dock Cultist 1:/);
      await typeIn(page, `#acting [data-fpamt="${c1}"]`, '1D8');
      await tap(page, `#acting [data-fdmgimp="${c1}"]`);
      p = await until(page, 'p.fight.dmg && p.fight.dmg.impale === true');
      await tap(page, `#acting [data-fdmgx="${c1}"]`);
      p = await until(page, `p.fight.dmg === null && p.fight.rows.find((r) => r.id === ${q(c1)}).hp === 2 && p.saved === "Saved" && p.pending === 0`);
      assert.deepStrictEqual((await logOf(run)).slice(-1), ['Dock Cultist 1, hit by Iris Calder: Extreme, impaling: 1D8 at max = 8, +1D8 = 3: 11 − armour 1 = 10.']);
    });
  });
});
