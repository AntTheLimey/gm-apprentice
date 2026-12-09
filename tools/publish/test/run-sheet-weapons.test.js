'use strict';
// #917: a GURPS foe's melee and ranged attack on the run sheet. The weapon list read from its one copy
// (skills/ttrpg-expert/systems/gurps-4e/equipment-weapons.md), a foe's skill levels read from its stat block, a weapon's
// damage as the fight takes it, the reducer's setWeapon, the To-hit dialog's typed damage, and nothing of it on the
// players' screen.
const { describe, it, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const W = require('../lib/run-sheet/weapons');
const GM = require('../lib/run-sheet/web/gurps-math');
const RS = require('../lib/run-sheet/web/state');
const M = require('../lib/run-sheet/web/fight-math');
const { systemFor } = require('../lib/run-sheet/systems');
const { WOUNDING } = require('../lib/run-sheet/systems/gurps');
const { typedTohit } = require('../lib/run-sheet/tohit');
const { createTableServer, listenLocal } = require('../lib/run-sheet/server');
const { listSessions, pickSession } = require('../lib/run-sheet/sessions');
const { copyFixture, removeFixture } = require('./helpers/systems-fixture');

const REPO_FILE = path.join(__dirname, '..', '..', '..', 'skills', 'ttrpg-expert', 'systems', 'gurps-4e', 'equipment-weapons.md');

describe('#917: the weapon list, read from the skills\' own file', () => {
  it('is the file beside the skills when nothing names another, and gma\'s --weapons when it does', () => {
    assert.equal(W.BESIDE, REPO_FILE);
    assert.equal(W.weaponsFileOf(null), REPO_FILE);
    assert.equal(W.weaponsFileOf('/x/y/weapons.md'), path.resolve('/x/y/weapons.md'));
    assert.ok(fs.existsSync(W.BESIDE), 'the repo carries the file the plugin install reads');
  });

  it('reads every melee and ranged table: names, skills, damage per mode, reach or range, page', () => {
    const ws = W.readWeapons(fs.readFileSync(REPO_FILE, 'utf8'));
    assert.ok(ws.length > 120, `${ws.length} weapons`);
    assert.ok(ws.every((w) => w.name && w.skill && w.page), JSON.stringify(ws.filter((w) => !w.skill || !w.page)));
    const sword = ws.filter((w) => w.name === 'Broadsword');
    assert.deepEqual(sword.map((w) => [w.kind, w.skill, w.dmg, w.reach, w.page]), [['melee', 'Broadsword', 'sw+1 cut', '1', 'B271'], ['melee', 'Broadsword', 'thr+1 cr', '1', 'B271']]);
    const knife = ws.filter((w) => w.name === 'Small Knife' && w.kind === 'melee');
    assert.deepEqual(knife.map((w) => [w.dmg, w.reach]), [['sw-3 cut', 'C,1'], ['thr-1 imp', 'C']], 'each mode its own reach');
    const bow = ws.find((w) => w.name === 'Longbow');
    assert.deepEqual([bow.kind, bow.skill, bow.dmg, bow.range], ['ranged', 'Bow', 'thr+2 imp', 'STx15/STx20']);
    const pistol = ws.find((w) => w.name === 'Auto Pistol, .45');
    assert.deepEqual([pistol.kind, pistol.skill, pistol.dmg, pistol.tl], ['ranged', 'Guns (Pistol)', '2d pi+', '6']);
    assert.equal(ws.find((w) => w.name === 'Fragmentation Grenade').skill, 'Throwing');
    // the ammunition table names no weapon and no damage: none of it is a weapon
    assert.ok(!ws.some((w) => /^Arrow/.test(w.name)));
  });

  // #939: the figures the To-hit calculator uses ride with a ranged weapon, as the file writes them
  it('a ranged weapon carries its Acc, RoF, Rcl and Bulk as written; a melee one only its reach', () => {
    const ws = W.readWeapons(fs.readFileSync(REPO_FILE, 'utf8'));
    const gun = ws.find((w) => w.name === 'Auto Pistol, 9mm' && w.tl === '7');
    assert.deepEqual([gun.acc, gun.range, gun.rof, gun.rcl, gun.bulk], ['2', '150/1850', '3', '2', '-2']);
    const rifle = ws.find((w) => w.name === 'Laser Rifle');
    assert.equal(rifle.acc, '10+3', 'the Acc cell as written, scope and all');
    const bow = ws.find((w) => w.name === 'Longbow');
    assert.deepEqual([bow.acc, bow.rof, bow.bulk, 'rcl' in bow], ['3', '1', '-8', false], JSON.stringify(bow));
    const sword = ws.find((w) => w.name === 'Broadsword');
    assert.ok(!('acc' in sword) && !('bulk' in sword) && sword.reach === '1');
  });

  it('reads a table by its headers, through markdown-it, whatever the columns\' order', () => {
    const md = '## Mine\n\n| Page | Dmg | Weapon | Reach | Skill |\n|---|---|---|---|---|\n| X1 | sw+2 cr / thr cr | Club \\| big | 1 / C | Axe/Mace |\n\n| Weapon | Cost |\n|---|---|\n| Rock | $0 |\n';
    assert.deepEqual(W.readWeapons(md), [
      { kind: 'melee', name: 'Club | big', skill: 'Axe/Mace', dmg: 'sw+2 cr', tl: '', page: 'X1', group: 'Mine', reach: '1' },
      { kind: 'melee', name: 'Club | big', skill: 'Axe/Mace', dmg: 'thr cr', tl: '', page: 'X1', group: 'Mine', reach: 'C' },
    ]);
  });

  it('a missing file is said, not a fault; a changed file is read again', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rs-weapons-'));
    try {
      const file = path.join(dir, 'w.md');
      const load = W.weaponSource(file);
      const none = load();
      assert.deepEqual(none.weapons, []);
      assert.match(none.why, /not installed/);
      fs.writeFileSync(file, '| Weapon | Skill | Dmg | Reach |\n|---|---|---|---|\n| Axe | Axe/Mace | sw+2 cut | 1 |\n');
      assert.deepEqual(load().weapons.map((w) => w.name), ['Axe']);
      fs.writeFileSync(file, '| Weapon | Skill | Dmg | Reach |\n|---|---|---|---|\n| Mace | Axe/Mace | sw+3 cr | 1 |\n| Pick | Axe/Mace | sw+1 imp | 1 |\n');
      fs.utimesSync(file, new Date(), new Date(Date.now() + 5000));
      assert.deepEqual(load().weapons.map((w) => w.name), ['Mace', 'Pick']);
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  });
});

describe('#917: a foe\'s level with a weapon\'s skill, from its stat block', () => {
  it('reads the shapes real blocks write, and nothing else', () => {
    assert.equal(W.skillLevelIn('- Shortsword (13): sw cut, Reach 1', 'Shortsword'), 13);
    assert.equal(W.skillLevelIn('Skills: Broadsword-14, Shield-12', 'Broadsword'), 14);
    assert.equal(W.skillLevelIn('**Broadsword**-14', 'Broadsword'), 14);
    assert.equal(W.skillLevelIn('Spear 12; Brawling 11', 'Spear'), 12);
    assert.equal(W.skillLevelIn('| Spear | 12 |', 'Spear'), 12);
    assert.equal(W.skillLevelIn('Guns/TL8 (Pistol)-12', 'Guns (Pistol)'), 12);
    assert.equal(W.skillLevelIn('Guns (Pistol): 11', 'Guns (Pistol)'), 11);
    assert.equal(W.skillLevelIn('Brawling-11', 'Boxing/Brawling'), 11, 'either of two skills');
    assert.equal(W.skillLevelIn('Axe/Mace-13', 'Axe/Mace'), 13);
    // a skill named only beside another figure, inside a longer word, or not at all is no level
    assert.equal(W.skillLevelIn('Parry 10 (Shortsword) · Block 9', 'Shortsword'), null);
    assert.equal(W.skillLevelIn('Longbow-14', 'Bow'), null);
    assert.equal(W.skillLevelIn('Knife-11', 'Broadsword'), null);
    assert.equal(W.skillLevelIn('', 'Broadsword'), null);
  });
  // the review of #917: every shape it found misread
  it('refuses a skill inside a two-handed one, and finds the two-handed one by either name', () => {
    assert.equal(W.skillLevelIn('Two-Handed Flail-14', 'Flail'), null);
    assert.equal(W.skillLevelIn('Two-Handed Axe/Mace-13', 'Axe/Mace'), null);
    assert.equal(W.skillLevelIn('2H Axe/Mace-13', 'Axe/Mace'), null);
    assert.equal(W.skillLevelIn('Two Handed Sword-12', 'Two-Handed Sword'), null, 'not a name the file writes');
    assert.equal(W.skillLevelIn('Two-Handed Flail-14', '2H Flail'), 14);
    assert.equal(W.skillLevelIn('2H Axe/Mace-13', '2H Axe/Mace'), 13);
  });
  it('a level ends at a sentence\'s end; a decimal, dice and a point cost are no level', () => {
    assert.equal(W.skillLevelIn('He fights with Broadsword-14.', 'Broadsword'), 14);
    assert.equal(W.skillLevelIn('Broadsword-14 [8]', 'Broadsword'), 14);
    assert.equal(W.skillLevelIn('Broadsword-14.5', 'Broadsword'), null);
    assert.equal(W.skillLevelIn('Shortsword: 2d-1 cut', 'Shortsword'), null);
    assert.equal(W.skillLevelIn('Shortsword 1d+2 cut', 'Shortsword'), null);
    assert.equal(W.skillLevelIn('Bow (16 points)', 'Bow'), null);
    assert.equal(W.skillLevelIn('Bow 16 points', 'Bow'), null);
    assert.equal(W.skillLevelIn('Bow (16', 'Bow'), null, 'a parenthesised level closes its paren');
  });
  it('reads a stat block\'s skill table by its level column (the GURPS sheet fixture\'s Effective)', () => {
    const ronnie = fs.readFileSync(path.join(__dirname, 'fixtures', 'gurps', 'gurps-ronnie.md'), 'utf8');
    assert.equal(W.skillLevelIn(ronnie, 'Guns (Pistol)'), 17);
    const table = '| Skill | Relative Level | Level |\n|---|---|---|\n| Broadsword ‡ | DX+3 | 15 |\n| Spear | DX+1 | 13 |\n';
    assert.equal(W.skillLevelIn(table, 'Broadsword'), 15);
    assert.equal(W.skillLevelIn(table, 'Spear'), 13);
    assert.equal(W.skillLevelIn(table, 'Knife'), null);
    // a level cell holding a point cost or dice is no level; a level with its bracketed cost is
    const odd = '| Skill | Level |\n|---|---|\n| Bow | 16 points |\n| Knife | 2d-1 |\n| Spear | 13 [4] |\n';
    assert.equal(W.skillLevelIn(odd, 'Bow'), null);
    assert.equal(W.skillLevelIn(odd, 'Knife'), null);
    assert.equal(W.skillLevelIn(odd, 'Spear'), 13);
  });
  it('knows a specialty by its short and long name, both ways', () => {
    assert.equal(W.skillLevelIn('Guns (Submachine Gun)-14', 'Guns (SMG)'), 14);
    assert.equal(W.skillLevelIn('Guns/TL7 (SMG)-13', 'Guns (Submachine Gun)'), 13);
    assert.equal(W.skillLevelIn('Guns (Light Machine Gun)-12', 'Guns (LMG)'), 12);
  });
  it('tries the weapon\'s own name when its skill is not written', () => {
    assert.equal(W.skillLevelIn('Attacks: Axe (14): sw+2 cut', 'Axe/Mace', 'Axe'), 14);
    assert.equal(W.skillLevelIn('Attacks: Spear (12): thr+3 imp', 'Polearm', 'Spear (2H)'), 12, 'its name without the parenthesis');
    assert.equal(W.skillLevelIn('Broadsword-15; Axe (14)', 'Broadsword', 'Axe'), 15, 'the skill first');
    assert.equal(W.skillLevelIn('Attacks: Mace (14)', 'Knife', 'Dagger'), null);
    // a thrown attack is not read from the melee skill of the same name
    assert.equal(W.skillLevelIn('Skills: Spear-14', 'Thrown Weapon (Spear)', 'Spear (thrown)'), null);
    assert.equal(W.skillLevelIn('Attacks: Axe (14)', 'Axe/Mace', 'Axe (sw)'), 14, 'a swing is the same attack');
  });
  it('gives the levels of the list\'s skills the block holds', () => {
    const ws = [{ skill: 'Shortsword', name: 'Cutlass' }, { skill: 'Knife', name: 'Dagger' }, { skill: 'Shortsword', name: 'Baton' }, { skill: '', name: 'Garrote' }];
    assert.deepEqual(W.levelsIn('Shortsword (13): sw cut', ws), { skill: { Shortsword: 13 }, weapon: {} });
    // a weapon whose skill the block does not give, but whose own name it does (the template's `Axe (14)`)
    const axe = [{ skill: 'Axe/Mace', name: 'Hatchet' }, { skill: 'Thrown Weapon (Axe/Mace)', name: 'Throwing Axe' }];
    assert.deepEqual(W.levelsIn('Attacks: Throwing Axe (12): sw+2 cut', axe), { skill: {}, weapon: { 'Throwing Axe': 12 } });
  });
});

describe('#917: a weapon\'s damage as the fight takes it', () => {
  it('swing and thrust by the attacker\'s ST, dice as written, the type the wounding table knows', () => {
    assert.deepEqual(GM.weaponEntry('sw cut', 13, WOUNDING), { amount: '2d-1', type: 'cut' });
    assert.deepEqual(GM.weaponEntry('sw+1 cut', 13, WOUNDING), { amount: '2d', type: 'cut' });
    assert.deepEqual(GM.weaponEntry('thr+2 imp', 10, WOUNDING), { amount: '1d', type: 'imp' });
    assert.deepEqual(GM.weaponEntry('2d+2 pi', null, WOUNDING), { amount: '2d+2', type: 'pi' });
    assert.deepEqual(GM.weaponEntry('1d-3 pi-', null, WOUNDING), { amount: '1d-3', type: 'pi-' });
    assert.deepEqual(GM.weaponEntry('4d pi++', null, WOUNDING), { amount: '4d', type: 'pi++' });
    assert.deepEqual(GM.weaponEntry('3d', null, WOUNDING), { amount: '3d', type: null });
    assert.deepEqual(GM.weaponEntry('2d crushing', null, WOUNDING), { amount: '2d', type: 'cr' });
  });
  it('a bow\'s or a crossbow\'s thr comes from the weapon\'s own ST, never the foe\'s: left for the GM, saying why', () => {
    for (const w of [{ skill: 'Bow', name: 'Longbow' }, { skill: 'Crossbow', name: 'Prodd' }, { skill: '', name: 'Composite Bow' }, { skill: '', name: 'heavy crossbow' }]) {
      const e = GM.weaponEntry('thr+2 imp', 13, WOUNDING, w);
      assert.equal(e.amount, undefined, w.name);
      assert.equal(e.rated, true, w.name);
      assert.match(e.why, /weapon's own ST/, w.name);
    }
    // its dice typed as rolled go as typed; a sling's sw is its user's
    assert.deepEqual(GM.weaponEntry('1d+2 imp', 13, WOUNDING, { skill: 'Bow', name: 'Longbow' }), { amount: '1d+2', type: 'imp' });
    assert.deepEqual(GM.weaponEntry('sw pi', 13, WOUNDING, { skill: 'Sling', name: 'Sling' }), { amount: '2d-1', type: 'pi' });
    assert.deepEqual(GM.weaponEntry('sw+1 cut', 13, WOUNDING, { skill: 'Broadsword', name: 'Elbow blade' }), { amount: '2d', type: 'cut' });
  });
  it('says why when it cannot: no ST for sw or thr, an armour divisor, a multiplier, an affliction, special', () => {
    assert.match(GM.weaponEntry('sw cut', null, WOUNDING).why, /needs its ST/);
    for (const d of ['1d(0.2) pi-', '5dx2', 'HT-4(2) aff', 'special', '2d zap']) assert.ok(GM.weaponEntry(d, 12, WOUNDING).why, d);
  });
});

describe('#917: setWeapon, a foe\'s attack in the fight', () => {
  const GURPS = systemFor('gurps-4e').describe().fight;
  const fresh = () => RS.emptyState({ stateId: 's', session: 'x', plan: 'P.md' });
  let n = 0;
  const at = () => new Date(Date.UTC(2026, 10, 30, 20, 0, n++)).toISOString();
  const begin = (rules) => RS.reduce(fresh(), { id: 'f1', type: 'fightStart', title: 'T', ...(rules ? { rules } : {}),
    rows: [M.blankRow({ id: 'r1', name: 'Guard', ini: 5, st: 12 }), M.blankRow({ id: 'r2', name: 'Kev', kind: 'pc', ini: 6 })] }, at());
  const G = (s, a) => RS.reduce(s, { id: `a${n++}`, fight: 'f1', ...a }, at());
  const guard = (s) => s.fight.rows.find((r) => r.id === 'r1');

  it('keeps each attack as typed, the latest entry winning; all blank takes it off', () => {
    let s = begin(GURPS);
    s = G(s, { type: 'setWeapon', row: 'r1', which: 'melee', weapon: { name: '  Broad   sword ', skill: 'Broadsword', level: 14, dmg: 'sw+1 cut' } });
    assert.deepEqual(guard(s).weapons, { melee: { name: 'Broad sword', skill: 'Broadsword', level: 14, dmg: 'sw+1 cut' } });
    s = G(s, { type: 'setWeapon', row: 'r1', which: 'ranged', weapon: { name: 'Longbow', level: '12', dmg: 'thr+2 imp' } });
    assert.deepEqual(guard(s).weapons.ranged, { name: 'Longbow', skill: '', level: 12, dmg: 'thr+2 imp' });
    s = G(s, { type: 'setWeapon', row: 'r1', which: 'melee', weapon: { name: 'Club', level: null, dmg: '' } });
    assert.deepEqual(guard(s).weapons.melee, { name: 'Club', skill: '', level: null, dmg: '' });
    s = G(s, { type: 'setWeapon', row: 'r1', which: 'melee', weapon: { name: ' ', level: '', dmg: '' } });
    s = G(s, { type: 'setWeapon', row: 'r1', which: 'ranged', weapon: null });
    assert.equal(guard(s).weapons, undefined);
  });

  // #939: a picked weapon's figures stay on the attack, each trimmed; a typed attack has none
  it('keeps a picked weapon\'s reach, range, Acc, RoF, Rcl and Bulk with it; blank ones are not kept', () => {
    let s = begin(GURPS);
    s = G(s, { type: 'setWeapon', row: 'r1', which: 'ranged', weapon: { name: 'Auto Pistol, 9mm', skill: 'Guns (Pistol)', level: 12, dmg: '2d+2 pi', acc: ' 2 ', range: '150/1850', rof: '3', rcl: '2', bulk: '-2', reach: '' } });
    assert.deepEqual(guard(s).weapons.ranged, { name: 'Auto Pistol, 9mm', skill: 'Guns (Pistol)', level: 12, dmg: '2d+2 pi', acc: '2', range: '150/1850', rof: '3', rcl: '2', bulk: '-2' });
    s = G(s, { type: 'setWeapon', row: 'r1', which: 'melee', weapon: { name: 'Broadsword', level: 14, dmg: 'sw+1 cut', reach: '1', acc: { x: 1 } } });
    assert.deepEqual(guard(s).weapons.melee, { name: 'Broadsword', skill: '', level: 14, dmg: 'sw+1 cut', reach: '1' });
  });

  it('a GURPS fight saved before the change (its rules with no word of weapons) takes an attack, kept through a reload', () => {
    const old = JSON.parse(JSON.stringify(GURPS));
    delete old.weapons;
    let s = JSON.parse(JSON.stringify(begin(old)));
    assert.equal(s.fight.rules.weapons, undefined);
    s = G(s, { type: 'setWeapon', row: 'r1', which: 'melee', weapon: { name: 'Mace', level: 12, dmg: 'sw+3 cr' } });
    s = JSON.parse(JSON.stringify(s));
    assert.deepEqual(guard(s).weapons, { melee: { name: 'Mace', skill: '', level: 12, dmg: 'sw+3 cr' } });
    assert.equal(M.weaponsIn(old), true);
    assert.equal(M.weaponsIn(systemFor('coc-7e').describe().fight), false);
    assert.equal(M.weaponsIn(null), false);
  });

  it('refuses a to-hit that is no whole number from 1 to 99, a PC\'s row, another kind, and a system without weapons', () => {
    let s = begin(GURPS);
    for (const level of [0, 100, 12.5, 'x', -3]) s = G(s, { type: 'setWeapon', row: 'r1', which: 'melee', weapon: { name: 'Axe', level } });
    assert.equal(guard(s).weapons, undefined);
    s = G(s, { type: 'setWeapon', row: 'r1', which: 'thrown', weapon: { name: 'Axe' } });
    s = G(s, { type: 'setWeapon', row: 'r2', which: 'melee', weapon: { name: 'Axe' } });
    assert.equal(s.fight.rows.find((r) => r.id === 'r2').weapons, undefined);
    let d = begin(null);
    d = G(d, { type: 'setWeapon', row: 'r1', which: 'melee', weapon: { name: 'Axe' } });
    assert.equal(guard(d).weapons, undefined, 'D&D has no such attack');
  });
});

describe('#917: the To-hit dialog\'s typed skill carries the weapon\'s damage', () => {
  it('as the sheet\'s Damage cell, cleaned; none when none is given', () => {
    const d = typedTohit({ name: 'Shortsword', type: 'melee', level: 13, damage: ' 2d-1  cut [x]|' });
    assert.equal(d.weapons[0].damage, '2d-1 cut x');
    assert.equal(typedTohit({ type: 'melee', level: 13 }).weapons[0].damage, '');
  });
});

describe('#917: the weapon search\'s route', () => {
  const made = [];
  const servers = [];
  after(async () => {
    for (const t of servers) { try { await t.close(); } catch { /* closed already */ } }
    for (const d of made) removeFixture(d);
  });
  async function start(fixture, session, more = {}) {
    const vault = copyFixture(fixture);
    made.push(vault);
    const picked = pickSession(listSessions(vault), session, vault);
    assert.ok(picked.session, picked.error);
    const t = createTableServer({ vaultPath: vault, session: picked.session, party: [], ...more, deps: { delayMs: 20, log: () => {} } });
    const port = await listenLocal(t.server, 0);
    servers.push(t);
    return `http://127.0.0.1:${port}`;
  }
  const get = async (url) => { const r = await fetch(url); return { status: r.status, body: await r.json() }; };

  it('gives the list from the skills\' file, with the levels a foe\'s stat block gives', async () => {
    const base = await start('run-sheet-gurps', 'Session 01 - Crates');
    const all = await get(`${base}/api/weapons`);
    assert.equal(all.status, 200);
    assert.deepEqual(all.body.weapons, W.readWeapons(fs.readFileSync(REPO_FILE, 'utf8')));
    assert.deepEqual(all.body.levels, { skill: {}, weapon: {} });
    assert.equal(all.body.why, undefined);
    const vex = await get(`${base}/api/weapons?note=${encodeURIComponent('Characters/NPCs/Vex Harrow.md')}`);
    assert.deepEqual(vex.body.levels, { skill: { Shortsword: 13 }, weapon: {} });
    // a note the vault does not hold gives no levels
    assert.deepEqual((await get(`${base}/api/weapons?note=${encodeURIComponent('../../etc/passwd')}`)).body.levels, { skill: {}, weapon: {} });
  });

  it('reads the file gma names (--weapons), and says so when it is not there', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rs-weapons-'));
    try {
      const file = path.join(dir, 'equipment-weapons.md');
      fs.writeFileSync(file, '| Weapon | Skill | Dmg | Reach |\n|---|---|---|---|\n| Cudgel | Broadsword | sw+1 cr | 1 |\n');
      const named = await get(`${await start('run-sheet-gurps', 'Session 01 - Crates', { weaponsFile: file })}/api/weapons`);
      assert.deepEqual(named.body.weapons.map((w) => w.name), ['Cudgel']);
      const missing = await get(`${await start('run-sheet-gurps', 'Session 01 - Crates', { weaponsFile: path.join(dir, 'gone.md') })}/api/weapons`);
      assert.equal(missing.status, 200);
      assert.deepEqual(missing.body.weapons, []);
      assert.match(missing.body.why, /not installed/);
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  });

  it('is for GURPS only', async () => {
    const base = await start('run-sheet-coc', 'Session 01 - Fog Bound');
    const r = await get(`${base}/api/weapons`);
    assert.equal(r.status, 404);
    assert.match(r.body.error, /weapon list is for GURPS/);
  });
});
