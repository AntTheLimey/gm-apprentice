'use strict';
// The to-hit calculator's DOM half, run in a vm against the least document it needs
// (the way test/previews-client.test.js does). Data blocks are built by hand; names are invented.
const { describe, it } = require('node:test');
const assert = require('node:assert');
const { TOHIT_RULES } = require('../lib/templates/gurps/blocks/tohit-rules');
const T = require('../js/gurps-tohit').make(TOHIT_RULES);
const { dataBlock, load } = require('./helpers/tohit-dom');

const HOSTILE = '<img src=x onerror=1>';

describe('what it draws', () => {
  it('draws Aiming for a ranged weapon and Setup for a melee one, never both', () => {
    const p = load(dataBlock());
    p.set('#th-weapon', 'Blaster pistol');
    assert.deepStrictEqual(p.names(), ['Aiming', 'Attack', 'Target', 'Environment', 'You', "Foe's defence"]);
    p.set('#th-weapon', 'Punch');
    assert.deepStrictEqual(p.names(), ['Setup', 'Attack', 'Target', 'Environment', 'You', "Foe's defence"]);
    assert.strictEqual(p.$('#th-aim'), null);
    assert.ok(p.$('#th-evaluate'));
  });
  it('draws nothing, and does not throw, with no data block', () => {
    const p = load(dataBlock(), { noData: true });
    assert.strictEqual(p.box.children.length, 0);
  });
  it('shows the roll that effective() gives for the default state', () => {
    const d = dataBlock();
    const p = load(d);
    const want = T.effective(d, T.defaultState(d)).roll;
    assert.strictEqual(p.$('#th-roll').textContent, String(want));
    p.set('#th-weapon', 'Blaster pistol');
    assert.strictEqual(p.$('#th-roll').textContent, String(T.effective(d, Object.assign(T.defaultState(d), { weapon: 'Blaster pistol' })).roll));
  });
  it('the roll follows the controls', () => {
    const d = dataBlock();
    const p = load(d);
    p.set('#th-weapon', 'Blaster pistol');
    const before = Number(p.$('#th-roll').textContent);
    p.set('#th-aim', 3);
    const after = Number(p.$('#th-roll').textContent);
    assert.ok(after > before);
    const s = Object.assign(T.defaultState(d), { weapon: 'Blaster pistol', aim: 3 });
    assert.strictEqual(after, T.effective(d, s).roll);
    p.set('#th-yards', 100);
    assert.strictEqual(Number(p.$('#th-roll').textContent), T.effective(d, Object.assign(s, { yards: '100' })).roll);
  });
  it('offers 0 to 6 turns aimed', () => {
    const p = load(dataBlock());
    p.set('#th-weapon', 'Blaster pistol');
    assert.deepStrictEqual(p.$('#th-aim').children.map((o) => o.attrs.value), ['0', '1', '2', '3', '4', '5', '6']);
  });
  it('draws cover as three controls and no -3, -4 or -5 steps', () => {
    const p = load(dataBlock());
    p.set('#th-weapon', 'Blaster pistol');
    assert.deepStrictEqual(p.$('#th-cover').children.map((o) => o.attrs.value), ['0', 'partial', 'light']);
    assert.ok(p.$('#th-behind'));
    assert.strictEqual(p.$('#th-targetLow').attrs.type, 'checkbox');
    p.set('#th-weapon', 'Punch');
    assert.strictEqual(p.$('#th-cover'), null);
    assert.strictEqual(p.$('#th-targetLow'), null);
  });
  it('draws the first line, the included line and the notes from effective()', () => {
    const d = dataBlock();
    d.weapons[1] = Object.assign({}, d.weapons[1], { level: 16, base: 13 });
    const p = load(d);
    p.set('#th-weapon', 'Punch');
    const rows = p.all('#th-lines tr');
    assert.match(rows[0].textContent, /Brawling.*16/);
    assert.ok(p.all('.th-included').some((r) => /\+3.*Brawling 13/.test(r.textContent)));
    p.set('#th-man', 'aodbl');
    assert.match(p.$('#th-notes').textContent, /All-Out Attack \(Double\)/);
  });
  it('Telegraphic Attack shows the critical chance of the skill without the +4, and the strip agrees', () => {
    const p = load(dataBlock());
    p.set('#th-weapon', 'Hatchet');
    p.set('#th-telegraphic', true);
    assert.strictEqual(p.$('#th-roll').textContent, '18');
    assert.strictEqual(p.$('#th-crit').textContent, '1.9%');
    const cells = p.all('.th-cell');
    assert.match(cells[5 - 3].className, /th-S\b/);
    assert.match(cells[6 - 3].className, /th-S\b/);
    assert.match(cells[4 - 3].className, /th-CS\b/);
    p.set('#th-telegraphic', false);
    p.set('#th-other', 4);
    assert.strictEqual(p.$('#th-roll').textContent, '18');
    assert.match(p.all('.th-cell')[5 - 3].className, /th-CS\b/);
    assert.strictEqual(p.$('#th-crit').textContent, '9.3%');
  });
  it('says no roll below 3', () => {
    const p = load(dataBlock());
    p.set('#th-other', -30);
    assert.strictEqual(p.$('#th-hit').textContent, 'no roll');
    assert.match(p.$('#th-notes').textContent, /no roll to make/);
  });
  it('shows the zero-gravity box with the Free Fall level, and leaves it out when there is none', () => {
    const p = load(dataBlock());
    assert.match(p.$('#th-zerog').parent.textContent, /Free Fall 12/);
    p.set('#th-zerog', true);
    assert.match(p.$('#th-lines').textContent, /Free Fall 12 in place of Axe\/Mace 14/);
    const q = load(dataBlock({ freeFall: null }));
    assert.strictEqual(q.$('#th-zerog'), null);
  });
});

describe('the gravity modifier (#629)', () => {
  it('is a box labelled with the penalty, ticked by default, and unticking it removes the penalty', () => {
    const d = dataBlock({ gravity: { dx: 1, label: 'Gravity 1.2G (DX \u22121)' } });
    const p = load(d);
    assert.match(p.$('#th-gravity').parent.textContent, /Gravity 1\.2G \(DX \u22121\)/);
    assert.strictEqual(p.$('#th-gravity').checked, true);
    const on = Number(p.$('#th-roll').textContent);
    p.set('#th-gravity', false);
    assert.strictEqual(Number(p.$('#th-roll').textContent), on + 1);
  });
  it('is left out when the sheet has no penalty', () => {
    assert.strictEqual(load(dataBlock()).$('#th-gravity'), null);
  });
  it('steps aside in zero gravity, where the Free Fall rule applies', () => {
    const p = load(dataBlock({ gravity: { dx: 1, label: 'Gravity 1.2G (DX \u22121)' } }));
    p.set('#th-zerog', true);
    assert.doesNotMatch(p.$('#th-lines').textContent, /Gravity 1\.2G/);
  });
  it('applies a penalty over 30 in full', () => {
    const p = load(dataBlock({ gravity: { dx: 35, label: 'Gravity 8G (DX \u221235)' } }));
    const on = Number(p.$('#th-roll').textContent);
    p.set('#th-gravity', false);
    assert.strictEqual(Number(p.$('#th-roll').textContent), on + 35);
  });
});

describe('aids and targeted attacks', () => {
  it('ticks each aid as its `on` says, a number box for one with no bonus', () => {
    const p = load(dataBlock());
    p.set('#th-weapon', 'Blaster pistol');
    const laser = p.$('[data-aid="row-laser"]');
    assert.strictEqual(laser.attrs.type, 'checkbox');
    assert.strictEqual(laser.checked, true);
    assert.strictEqual(p.$('[data-aid="gear-spare"]').checked, false);
    const prog = p.$('[data-aid="row-prog"]');
    assert.strictEqual(prog.attrs.type, 'number');
    assert.strictEqual(p.all('[data-aid="row-prog"]').length, 1);
    p.set('[data-aid="row-prog"]', 2);
    assert.strictEqual(p.saved().state.aidBonus['row-prog'], '2');
    assert.match(p.$('#th-lines').textContent, /Targeting program/);
  });
  it('draws a button for a targeted attack, which sets the location', () => {
    const d = dataBlock();
    const p = load(d);
    p.set('#th-weapon', 'Blaster pistol');
    const chip = p.$('.th-chip[data-loc="skull"]');
    assert.ok(chip);
    assert.match(chip.textContent, /Skull.*5.*plain.*7/);
    const before = Number(p.$('#th-roll').textContent);
    p.fire(chip, 'click');
    assert.strictEqual(p.$('#th-loc').value, 'skull');
    assert.strictEqual(Number(p.$('#th-roll').textContent), before - 5);
    p.fire(p.$('.th-chip[data-loc="skull"]'), 'click');
    assert.strictEqual(p.$('#th-loc').value, 'torso', 'a second tap puts it back');
    p.set('#th-weapon', 'Hatchet');
    assert.strictEqual(p.$('.th-chip'), null, 'none for a weapon whose skill has none');
  });
  it('offers a technique picker for the weapon\'s skill, and uses it', () => {
    const p = load(dataBlock());
    assert.deepStrictEqual(p.$('#th-tech').children.map((o) => o.attrs.value), ['', 'Hook']);
    p.set('#th-tech', 'Hook');
    assert.match(p.$('#th-lines').textContent, /Hook.*15/);
    p.set('#th-weapon', 'Blaster pistol');
    assert.strictEqual(p.$('#th-tech'), null);
    p.set('#th-weapon', 'Hatchet');
    assert.strictEqual(p.$('#th-tech').value, '', 'a technique does not follow to another weapon');
  });
  it('disables Deceptive while Telegraphic is on, and the reverse', () => {
    const p = load(dataBlock());
    p.set('#th-telegraphic', true);
    assert.strictEqual(p.$('#th-deceptive').disabled, true);
    p.set('#th-telegraphic', false);
    assert.strictEqual(p.$('#th-deceptive').disabled, false);
    p.set('#th-deceptive', -2);
    assert.strictEqual(p.$('#th-telegraphic').disabled, true);
  });
});

describe('strings from the data are text, never markup', () => {
  it('a weapon name, an aid name and a technique name with markup in them', () => {
    const d = dataBlock();
    d.weapons[0] = Object.assign({}, d.weapons[0], { key: '<b>Axe</b>', name: '<b>Axe</b>' });
    const p = load(d);
    assert.ok(p.$('#th-weapon').all().some((o) => o.tag === 'option' && o.textContent.includes('<b>Axe</b>')));
    assert.strictEqual(p.all('b').length, 0);
  });
  it('every string field carries <img src=x onerror=1> and no element is made from it', () => {
    const d = dataBlock();
    d.weapons[0] = Object.assign({}, d.weapons[0], { key: HOSTILE + 'w', name: HOSTILE + 'w', skill: HOSTILE + 's', damage: HOSTILE + 'd' });
    d.weapons[2] = Object.assign({}, d.weapons[2], {
      range: HOSTILE + 'r',
      aids: [{ id: 'a1', name: HOSTILE + 'a', bonus: 2, acc: true, fixed: true, from: 'row', on: true }, { id: 'a2', name: HOSTILE + 'n', bonus: null, acc: false, from: 'row', on: true }],
    });
    d.techniques = { targeted: [{ skill: HOSTILE + 's', loc: 'skull', net: -2, name: HOSTILE + 't' }], dual: {}, other: [{ skill: HOSTILE + 's', name: HOSTILE + 'o', level: 15 }] };
    const p = load(d);
    p.set('#th-weapon', HOSTILE + 'w');
    p.set('#th-tech', HOSTILE + 'o');
    assert.ok(p.box.textContent.includes(HOSTILE + 'w'), 'the weapon name is on the page as text');
    assert.ok(p.box.textContent.includes(HOSTILE + 'd'), 'so is its damage');
    assert.ok(p.box.textContent.includes(HOSTILE + 'o'), 'and the technique');
    assert.strictEqual(p.all('img').length, 0);
    p.set('#th-weapon', 'Blaster pistol');
    p.set('#th-aim', 1);
    assert.ok(p.box.textContent.includes(HOSTILE + 'a'), 'an aid name');
    assert.ok(p.box.textContent.includes(HOSTILE + 'n'), 'an aid with no bonus');
    assert.ok(p.box.textContent.includes(HOSTILE + 'r'), 'the range');
    assert.strictEqual(p.all('img').length, 0);
  });
  it('notes that come from effective() are text', () => {
    const d = dataBlock();
    d.weapons[2] = Object.assign({}, d.weapons[2], { aids: [{ id: 's', name: 'Scope', bonus: 4, acc: true, fixed: true, from: 'row', on: true }] });
    const p = load(d);
    p.set('#th-weapon', 'Blaster pistol'); p.set('#th-aim', 1);
    assert.ok(p.$('#th-notes').children.length > 0);
    assert.ok(p.$('#th-notes').children.every((n) => n.children.length === 0), 'a note is one text node');
  });
});

describe('what is remembered', () => {
  const KEY = 'tohit-calc:six';
  it('still draws when localStorage throws on every access', () => {
    const p = load(dataBlock(), { lsThrows: true });
    p.set('#th-weapon', 'Blaster pistol');
    p.set('#th-aim', 2);
    assert.strictEqual(p.$('#th-aim').value, '2');
    assert.ok(p.$('#th-roll').textContent.length > 0);
  });
  it('saves the setup, the open groups and typed aid bonuses, and reads them back', () => {
    const d = dataBlock();
    const p = load(d);
    p.set('#th-weapon', 'Blaster pistol');
    p.set('#th-aim', 3); p.set('#th-yards', 40); p.set('[data-aid="row-prog"]', 2);
    const grp = p.$('details[data-g="env"]');
    grp.open = true; p.fire(grp, 'toggle');
    const saved = p.saved();
    assert.strictEqual(saved.state.weapon, 'Blaster pistol');
    assert.strictEqual(saved.open.env, true);
    const q = load(d, { store: { [KEY]: JSON.stringify(saved) } });
    assert.strictEqual(q.$('#th-weapon').value, 'Blaster pistol');
    assert.strictEqual(q.$('#th-aim').value, '3');
    assert.strictEqual(q.$('#th-yards').value, '40');
    assert.strictEqual(q.$('[data-aid="row-prog"]').value, '2');
    assert.strictEqual(q.$('details[data-g="env"]').open, true);
  });
  it('garbage JSON falls back to the defaults without throwing', () => {
    for (const bad of ['{not json', '', 'null', '[1,2]', '"x"', '12', '{"state":5}', '{"state":{"weapon":{}}}']) {
      const p = load(dataBlock(), { store: { [KEY]: bad } });
      assert.strictEqual(p.$('#th-weapon').value, 'Hatchet', bad);
      assert.strictEqual(p.$('#th-roll').textContent, '14', bad);
    }
  });
  it('a saved weapon key that no longer exists falls back to the first weapon', () => {
    const p = load(dataBlock(), { store: { [KEY]: JSON.stringify({ state: { weapon: 'Old gun', foe: '12' } }) } });
    assert.strictEqual(p.$('#th-weapon').value, 'Hatchet');
    assert.strictEqual(p.$('#th-foe').value, '12', 'the rest of a good state is still used');
  });
  it('a saved aid id that is gone is ignored', () => {
    const state = { weapon: 'Blaster pistol', aids: { 'old-scope': true, 'row-laser': false }, aidBonus: { 'old-scope': 9 } };
    const p = load(dataBlock(), { store: { [KEY]: JSON.stringify({ state }) } });
    assert.strictEqual(p.$('[data-aid="row-laser"]').checked, false);
    p.set('#th-aim', 1);
    assert.ok(!('old-scope' in p.saved().state.aids));
    assert.ok(!('old-scope' in p.saved().state.aidBonus));
  });
});

describe('weapons and reset', () => {
  it('keeps the ranged choices across a melee weapon and back', () => {
    const p = load(dataBlock());
    p.set('#th-weapon', 'Blaster pistol');
    p.set('#th-aim', 3); p.set('#th-yards', 70); p.set('#th-cover', 'light'); p.set('#th-man', 'popup'); p.set('#th-behind', 2); p.set('#th-targetLow', true);
    p.set('#th-weapon', 'Hatchet');
    assert.strictEqual(p.$('#th-aim'), null);
    p.set('#th-posture', -2);
    p.set('#th-weapon', 'Blaster pistol');
    assert.strictEqual(p.$('#th-aim').value, '3');
    assert.strictEqual(p.$('#th-yards').value, '70');
    assert.strictEqual(p.$('#th-cover').value, 'light');
    assert.strictEqual(p.$('#th-man').value, 'popup');
    assert.strictEqual(p.$('#th-behind').value, '2');
    assert.strictEqual(p.$('#th-targetLow').checked, true);
    p.set('#th-weapon', 'Hatchet');
    assert.strictEqual(p.$('#th-posture').value, '-2');
  });
  it('reset returns every control to its default, keeps the weapon, and re-ticks aids', () => {
    const d = dataBlock();
    const p = load(d);
    p.set('#th-weapon', 'Blaster pistol');
    p.set('#th-aim', 4); p.set('#th-yards', 70); p.set('#th-cover', 'partial'); p.set('#th-foe', 12); p.set('#th-other', 3);
    p.set('[data-aid="row-laser"]', false); p.set('[data-aid="gear-spare"]', true); p.set('[data-aid="row-prog"]', 3);
    p.fire(p.$('#th-reset'), 'click');
    const fresh = T.defaultState(d);
    assert.strictEqual(p.$('#th-weapon').value, 'Blaster pistol');
    assert.strictEqual(p.$('#th-aim').value, '0');
    assert.strictEqual(p.$('#th-yards').value, '');
    assert.strictEqual(p.$('#th-cover').value, '0');
    assert.strictEqual(p.$('#th-foe').value, '');
    assert.strictEqual(p.$('#th-other').value, '');
    assert.strictEqual(p.$('[data-aid="row-laser"]').checked, true, 're-ticked');
    assert.strictEqual(p.$('[data-aid="gear-spare"]').checked, false, 'its `on` is false');
    assert.strictEqual(p.$('[data-aid="row-prog"]').value, '');
    assert.strictEqual(p.$('#th-roll').textContent, String(T.effective(d, Object.assign(fresh, { weapon: 'Blaster pistol' })).roll));
    const s = p.saved().state;
    assert.strictEqual(s.aim, 0);
    assert.strictEqual(s.weapon, 'Blaster pistol');
  });
  it('reset also puts the melee controls back', () => {
    const p = load(dataBlock());
    p.set('#th-posture', -4); p.set('#th-evaluate', 2); p.set('#th-telegraphic', true);
    p.fire(p.$('#th-reset'), 'click');
    assert.strictEqual(p.$('#th-posture').value, '0');
    assert.strictEqual(p.$('#th-evaluate').value, '0');
    assert.strictEqual(p.$('#th-telegraphic').checked, false);
    assert.strictEqual(p.$('#th-deceptive').disabled, false);
  });
});

describe('the live level', () => {
  it('reads the weapon level from the Combat tab\'s cell when it is there, and follows it', () => {
    const d = dataBlock();
    const p = load(d, { cells: { Hatchet: '12' } });
    assert.strictEqual(p.$('#th-roll').textContent, '12');
    p.rows.Hatchet[0].textContent = '10';
    assert.ok(p.observers.length > 0, 'it watches the cell');
    for (const o of p.observers) o.fn([]);
    assert.strictEqual(p.$('#th-roll').textContent, '10');
  });
  it('uses the data block\'s level for a weapon with no cell', () => {
    const p = load(dataBlock(), { cells: { Hatchet: '12' } });
    p.set('#th-weapon', 'Punch');
    assert.strictEqual(p.$('#th-roll').textContent, '13');
  });
  it('ignores a cell that is not a number', () => {
    const p = load(dataBlock(), { cells: { Hatchet: 'n/a' } });
    assert.strictEqual(p.$('#th-roll').textContent, '14');
  });
});

describe('the live level, with the weapon tables in both tabs', () => {
  it('a lowered live number moves the roll by the difference, once', () => {
    const p = load(dataBlock(), { sheetTab: true, cells: { Hatchet: '12' } });
    assert.strictEqual(p.$('#th-roll').textContent, '12');
    const enc = p.all('#th-lines tr').filter((r) => /Encumbrance/.test(r.textContent));
    assert.strictEqual(enc.length, 1);
    assert.match(enc[0].textContent, /−2/);
    assert.match(p.$('#th-weapon').children[0].children[0].textContent, /Hatchet \(12\)/);
  });
  it('the Combat tab is the one read, even with a different number in the Sheet tab', () => {
    const p = load(dataBlock(), { sheetTab: true, cells: { Hatchet: '12' } });
    p.sheetRows.Hatchet[0].textContent = '9';
    for (const o of p.observers) o.fn([]);
    assert.strictEqual(p.$('#th-roll').textContent, '12');
  });
  it('a data block with no printed number takes no difference', () => {
    const p = load(dataBlock(), { noShown: true, cells: { Hatchet: '12' } });
    assert.strictEqual(p.$('#th-roll').textContent, '14');
  });
  it('the authored level drives the sum: a bonus in the level is not counted again', () => {
    const d = dataBlock();
    d.weapons[0] = Object.assign({}, d.weapons[0], { level: 15, base: 14, shown: 15, bonuses: [{ name: 'Weapon Bond', bonus: 1 }] });
    const p = load(d, { cells: { Hatchet: '14' } });
    assert.strictEqual(p.$('#th-roll').textContent, '14');
    assert.strictEqual(p.all('#th-lines tr').filter((r) => /Encumbrance/.test(r.textContent)).length, 1);
  });
});

describe('aids and buttons that follow the weapon', () => {
  const withProgram = () => {
    const d = dataBlock({ aids: [{ id: 'prog', name: 'Targeting program', bonus: 2, acc: false, fixed: false, from: 'gear', on: true }] });
    d.weapons.push(Object.assign({}, d.weapons[2], { id: 'wg', key: 'Grenade', name: 'Grenade', skill: 'Throwing', aids: [], level: 12, base: 12 }));
    d.weapons.forEach((w, i) => { if (!w.id) w.id = 'w' + i; });
    d.weapons[2].aids = [];
    return d;
  };
  it('a character-wide skill bonus starts ticked on a gun and unticked on a grenade', () => {
    const p = load(withProgram());
    p.set('#th-weapon', 'w2');
    assert.strictEqual(p.$('[data-aid="prog"]').checked, true);
    p.set('#th-weapon', 'wg');
    assert.strictEqual(p.$('[data-aid="prog"]').checked, false);
  });
  it('a tick changed on one weapon does not flip the other, and Reset puts each back', () => {
    const p = load(withProgram());
    p.set('#th-weapon', 'w2');
    p.set('[data-aid="prog"]', false);
    p.set('#th-weapon', 'wg');
    p.set('[data-aid="prog"]', true);
    p.set('#th-weapon', 'w2');
    assert.strictEqual(p.$('[data-aid="prog"]').checked, false);
    p.set('#th-weapon', 'wg');
    assert.strictEqual(p.$('[data-aid="prog"]').checked, true);
    p.fire(p.$('#th-reset'), 'click');
    assert.strictEqual(p.$('[data-aid="prog"]').checked, false, 'the grenade is back to unticked');
    p.set('#th-weapon', 'w2');
    assert.strictEqual(p.$('[data-aid="prog"]').checked, true, 'the pistol is back to ticked');
  });
  it('an aid already in the sheet\'s number starts unticked with a hint, and Reset keeps it so', () => {
    const d = withProgram();
    // RoF 1: one shot, so the sums here carry no rapid-fire bonus.
    d.weapons[2] = Object.assign({}, d.weapons[2], { level: 19, base: 17, shown: 19, rof: 1 });
    const p = load(d);
    p.set('#th-weapon', 'w2');
    const box = p.$('[data-aid="prog"]');
    assert.strictEqual(box.checked, false);
    assert.match(box.parent.textContent, /already in the sheet's number/);
    assert.strictEqual(p.$('#th-roll').textContent, '19');
    p.set('[data-aid="prog"]', true);
    assert.strictEqual(p.$('#th-roll').textContent, '21');
    p.fire(p.$('#th-reset'), 'click');
    assert.strictEqual(p.$('[data-aid="prog"]').checked, false);
    assert.match(p.$('[data-aid="prog"]').parent.textContent, /already in the sheet's number/);
    p.set('#th-weapon', 'wg');
    assert.doesNotMatch(p.$('[data-aid="prog"]').parent.textContent, /already in the sheet's number/);
  });
  it('the technique picker says defaults are in it too', () => {
    const p = load(dataBlock());
    assert.match(p.$('#th-tech').parent.textContent, /Use a technique or default instead/);
  });
  it('Rapid Strike is greyed out, with the reason, under Move and Attack', () => {
    const p = load(dataBlock());
    assert.strictEqual(p.$('#th-rapid').disabled, false);
    p.set('#th-man', 'move');
    assert.strictEqual(p.$('#th-rapid').disabled, true);
    assert.match(p.$('#th-rapid').title, /Move and Attack/);
  });
  it('the pressed state of the targeted-attack buttons follows the weapon', () => {
    const d = dataBlock();
    d.weapons.push(Object.assign({}, d.weapons[2], { id: 'wr', key: 'Rifle', name: 'Rifle', skill: 'Guns (Rifle)', aids: [] }));
    d.weapons.push(Object.assign({}, d.weapons[2], { id: 'wb', key: 'Beam rifle', name: 'Beam rifle', skill: 'Beam Weapons (Rifle)', aids: [] }));
    d.weapons.forEach((w, i) => { if (!w.id) w.id = 'w' + i; });
    d.techniques.targeted.push({ skill: 'Beam Weapons (Rifle)', loc: 'eye', net: -6, name: 'Targeted Attack (Beam Weapons (Rifle)/Eye)' });
    const p = load(d);
    p.set('#th-weapon', 'w2');
    p.fire(p.$('.th-chip[data-loc="skull"]'), 'click');
    assert.strictEqual(p.$('.th-chip[data-loc="skull"]').attrs['aria-pressed'], 'true');
    p.set('#th-weapon', 'wr');
    assert.strictEqual(p.$('.th-chip'), null);
    // A hit location is chosen for one attack: a new weapon starts back at the torso (#357).
    assert.strictEqual(p.$('#th-loc').value, 'torso');
    p.set('#th-weapon', 'wb');
    assert.strictEqual(p.all('.th-chip').length, 1);
    assert.strictEqual(p.$('.th-chip[data-loc="eye"]').attrs['aria-pressed'], 'false');
    p.set('#th-weapon', 'w2');
    assert.strictEqual(p.$('.th-chip[data-loc="skull"]').attrs['aria-pressed'], 'false');
  });
});

describe('weapons with the same name', () => {
  const twin = () => {
    const d = dataBlock();
    d.weapons.push(
      { id: 'w3', key: 'Twin Blade', type: 'melee', nth: 0, name: 'Twin Blade', skill: 'Knife', level: 17, base: 17, damage: '1d cut', aids: [], bonuses: [], beam: false, range: '' },
      { id: 'w4', key: 'Twin Blade', type: 'melee', nth: 1, name: 'Twin Blade', skill: 'Karate', level: 15, base: 15, damage: '1d cr', aids: [], bonuses: [], beam: false, range: '' },
    );
    d.weapons.forEach((w, i) => { if (!w.id) w.id = 'w' + i; });
    return d;
  };
  it('both can be picked and each shows its own numbers', () => {
    const p = load(twin());
    const opts = p.$('#th-weapon').all().filter((o) => o.tag === 'option');
    assert.strictEqual(new Set(opts.map((o) => o.attrs.value)).size, opts.length, 'option values are unique');
    p.set('#th-weapon', 'w3');
    assert.strictEqual(p.$('#th-weapon').value, 'w3');
    assert.strictEqual(p.$('#th-roll').textContent, '17');
    assert.match(p.$('#th-wline').textContent, /1d cut/);
    p.set('#th-weapon', 'w4');
    assert.strictEqual(p.$('#th-weapon').value, 'w4');
    assert.strictEqual(p.$('#th-roll').textContent, '15');
    assert.match(p.$('#th-wline').textContent, /1d cr/);
    assert.match(p.$('#th-lines').textContent, /Karate/);
    assert.strictEqual(p.saved().state.weapon, 'w4');
  });
  it('a saved state with the name as the weapon picks the first of that name', () => {
    const p = load(twin(), { store: { 'tohit-calc:six': JSON.stringify({ state: { weapon: 'Twin Blade' } }) } });
    assert.strictEqual(p.$('#th-weapon').value, 'w3');
  });
  it('reads each twin\'s level from its own row of its own table', () => {
    const p = load(twin(), { cells: [['melee', 'Twin Blade', '12'], ['melee', 'Twin Blade', '9'], ['ranged', 'Twin Blade', '20']] });
    p.set('#th-weapon', 'w3');
    assert.strictEqual(p.$('#th-roll').textContent, '12');
    p.set('#th-weapon', 'w4');
    assert.strictEqual(p.$('#th-roll').textContent, '9');
    p.rows['Twin Blade'][1].textContent = '8';
    for (const o of p.observers) o.fn([]);
    assert.strictEqual(p.$('#th-roll').textContent, '8');
  });
  it('when the live script lowers both, each moves by its own row\'s difference', () => {
    // Sheet prints 17 and 15; encumbrance lowers them by 2 and 1.
    const p = load(twin(), { sheetTab: true, cells: [['melee', 'Twin Blade', '15'], ['melee', 'Twin Blade', '14']] });
    p.set('#th-weapon', 'w3');
    assert.strictEqual(p.$('#th-roll').textContent, '15');
    p.set('#th-weapon', 'w4');
    assert.strictEqual(p.$('#th-roll').textContent, '14');
  });
  it('a ranged weapon takes the Ranged Attacks row, not a melee row of the same name', () => {
    const d = twin();
    d.weapons.push({ id: 'w5', key: 'Twin Blade', type: 'ranged', nth: 0, name: 'Twin Blade', skill: 'Guns (Pistol)', level: 16, base: 16, acc: 2, rof: 1, rcl: 1, bulk: 1, range: '10/20', damage: '1d pi', aids: [], bonuses: [], beam: false });
    const p = load(d, { cells: [['melee', 'Twin Blade', '12'], ['melee', 'Twin Blade', '9'], ['ranged', 'Twin Blade', '20']] });
    p.set('#th-weapon', 'w5');
    assert.strictEqual(p.$('#th-roll').textContent, '20');
  });
});

describe('the answer, said and drawn', () => {
  it('says the answer in one polite sentence, after a pause, once for a burst of changes', () => {
    const p = load(dataBlock());
    const live = p.$('#th-live');
    assert.strictEqual(live.attrs['aria-live'], 'polite');
    assert.match(live.textContent, /^Roll 14 or less on 3d6\. 90\.7 percent to hit\.$/);
    p.set('#th-other', 1); p.set('#th-other', 12); p.set('#th-other', -2);
    assert.match(live.textContent, /^Roll 14 or less/, 'not yet');
    p.flushTimers();
    assert.strictEqual(live.textContent, 'Roll 12 or less on 3d6. ' + (T.odds(12).hit * 100).toFixed(1) + ' percent to hit.');
    p.set('#th-other', -30);
    p.flushTimers();
    assert.match(live.textContent, /no roll/i);
  });
  it('draws the strip as one image, with the ranges in words and a title on each cell', () => {
    const p = load(dataBlock());
    const strip = p.$('#th-strip');
    assert.strictEqual(strip.attrs.role, 'img');
    assert.strictEqual(strip.attrs['aria-label'], 'Critical hit on 3 to 4, hit up to 14, miss from 15, critical miss on 17 to 18');
    const cells = p.all('.th-cell');
    assert.strictEqual(cells.length, 16);
    assert.strictEqual(cells[0].attrs.title, 'Roll 3: critical hit');
    assert.strictEqual(cells[9].attrs.title, 'Roll 12: hit');
    assert.strictEqual(cells[12].attrs.title, 'Roll 15: miss');
    assert.strictEqual(cells[15].attrs.title, 'Roll 18: critical miss');
  });
  it('keeps colour off the subtotals: the sign says it', () => {
    const p = load(dataBlock());
    p.set('#th-weapon', 'Blaster pistol'); p.set('#th-aim', 3);
    const sums = p.all('.th-gsum');
    assert.ok(sums.length > 0);
    assert.ok(sums.every((x) => !/th-(pos|neg|zero)/.test(x.className)));
    assert.match(sums[0].textContent, /^\+\d/);
  });
  it('a greyed control says why, and gives the reason as a title', () => {
    const p = load(dataBlock());
    p.set('#th-telegraphic', true);
    const hint = p.all('.th-hint').find((x) => !x.hidden);
    assert.ok(hint);
    assert.strictEqual(hint.textContent, 'Not with a Telegraphic Attack');
    assert.strictEqual(p.$('#th-deceptive').title, 'Not with a Telegraphic Attack');
    p.set('#th-telegraphic', false);
    assert.ok(p.all('.th-hint').every((x) => x.hidden));
    assert.strictEqual(p.$('#th-deceptive').title, '');
    p.set('#th-deceptive', -2);
    assert.strictEqual(p.$('#th-telegraphic').title, 'Not with a Deceptive Attack');
  });
});

describe('where it is remembered', () => {
  it('under the campaign, so two sites with one character name keep apart', () => {
    const p = load(dataBlock({ campaign: 'canticle' }));
    p.set('#th-foe', 12);
    assert.ok(p.store.has('tohit-calc:canticle:six'));
    assert.ok(!p.store.has('tohit-calc:six'));
    const other = load(dataBlock({ campaign: 'dead-end' }), { store: { 'tohit-calc:canticle:six': p.store.get('tohit-calc:canticle:six') } });
    assert.strictEqual(other.$('#th-foe').value, '', 'another campaign does not see it');
  });
  it('reads the key from before campaigns were in it, once, and saves it under the new one', () => {
    const d = dataBlock({ campaign: 'canticle' });
    const p = load(d, { store: { 'tohit-calc:six': JSON.stringify({ state: { foe: '13' } }) } });
    assert.strictEqual(p.$('#th-foe').value, '13');
    assert.ok(p.store.has('tohit-calc:canticle:six'));
    assert.strictEqual(JSON.parse(p.store.get('tohit-calc:canticle:six')).state.foe, '13');
  });
});

// #357: a skill with techniques and no weapon row has its own group, and no live cell.
describe('skills offered for their techniques', () => {
  it('sit in their own group of the weapon list and follow no table row', () => {
    const d = dataBlock();
    d.weapons.forEach((w, i) => { w.id = 'w' + i; });
    d.weapons.push({ id: 'w3', key: 'Judo', type: 'melee', nth: 0, name: 'Judo', skill: 'Judo', level: 16, base: 16, shown: null, damage: '', range: '', beam: false, aids: [], bonuses: [], bySkill: true });
    d.techniques.other.push({ skill: 'Judo', name: 'Arm Lock', level: 18 });
    // A table row that happens to share the skill's name is not this entry's live cell.
    const p = load(d, { cells: { Judo: '11' } });
    const groups = p.all('optgroup').map((g) => g.attrs.label);
    assert.deepStrictEqual(groups, ['Melee', 'Ranged', 'Skills with techniques']);
    p.set('#th-weapon', 'w3');
    assert.strictEqual(p.$('#th-roll').textContent, '16');
    assert.ok(p.$('#th-tech'), 'the technique picker is offered');
  });
});

// #457: shots fired is a choice of the counts the weapon can fire.
describe('shots fired follow the weapon', () => {
  const twoGuns = () => {
    const d = dataBlock();
    d.weapons.push(Object.assign({}, d.weapons[2], { key: 'Shotgun', name: 'Shotgun', rof: 3, rofMult: 9, range: '50/125', halfD: 50, aids: [] }));
    return d;
  };
  it('offers 1 to the RoF, and a shotgun its shells times the multiplier', () => {
    const p = load(twoGuns());
    p.set('#th-weapon', 'Blaster pistol');
    assert.strictEqual(p.$('#th-shots').tag, 'select');
    assert.deepStrictEqual(p.$('#th-shots').children.map((o) => o.attrs.value), ['1', '2', '3', '4', '5', '6', '7', '8', '9', '10']);
    p.set('#th-weapon', 'Shotgun');
    assert.deepStrictEqual(p.$('#th-shots').children.map((o) => o.textContent), ['1×9 (9)', '2×9 (18)', '3×9 (27)']);
    assert.match(p.$('#th-wline').textContent, /RoF 3×9/);
  });
  it('a weapon starts at its full RoF, a shotgun at N×M (Ant, 2026-10-18)', () => {
    const p = load(twoGuns());
    p.set('#th-weapon', 'Blaster pistol');
    assert.strictEqual(p.$('#th-shots').value, '10');
    p.set('#th-shots', 2);
    p.set('#th-weapon', 'Shotgun');
    assert.strictEqual(p.$('#th-shots').value, '3');
    p.set('#th-yards', 20);
    assert.ok(p.all('#th-lines td').some((td) => td.textContent === 'Rapid fire, 3×9 = 27 shots'));
  });
});

// Ant, 2026-10-18: the player sets the Rcl, beside shots fired; kept for each weapon.
describe('the Rcl control', () => {
  const noRcl = () => {
    const d = dataBlock();
    d.weapons[2] = Object.assign({}, d.weapons[2], { noRcl: true });
    d.weapons.push(Object.assign({}, d.weapons[2], { key: 'Rifle', name: 'Rifle', rcl: 3, noRcl: undefined, aids: [] }));
    return d;
  };
  const label = (p) => p.all('label').find((l) => l.attrs.for === 'th-rcl').textContent;
  // #897 j changed this on purpose: no Rcl listed is Rcl 1 (B271, B373), so the calculator says Rcl 1 and spends no
  // words on the sheet leaving it out (Ant, 2026-11-28)
  it('starts at 1 and shows Rcl 1, plainly; a row with an Rcl starts at it', () => {
    const p = load(noRcl());
    p.set('#th-weapon', 'Blaster pistol');
    assert.strictEqual(p.$('#th-rcl').value, '1');
    assert.strictEqual(label(p), 'Rcl');
    assert.match(p.$('#th-wline').textContent, /Rcl 1/);
    assert.doesNotMatch(p.$('#th-wline').textContent, /not on the sheet/);
    p.set('#th-shots', 3);
    assert.ok(!p.all('.th-dmg-how').some((x) => /Rcl/.test(x.textContent)), 'no note about the Rcl');
    p.set('#th-weapon', 'Rifle');
    assert.strictEqual(p.$('#th-rcl').value, '3');
    assert.strictEqual(label(p), 'Rcl');
  });
  it('drives the successes layout, and is kept for each weapon and saved', () => {
    const p = load(noRcl());
    p.set('#th-weapon', 'Blaster pistol');
    p.set('#th-shots', 3);
    p.set('#th-rcl', 2);
    assert.deepStrictEqual(p.all('.th-dmg-row').map((r) => r.textContent), [
      'Made it by 0-1: 1 hit, roll 3d burn once', 'Made it by 2-3: 2 hits, roll 3d burn 2 times', 'Made it by 4 or more: 3 hits, roll 3d burn 3 times']);
    p.set('#th-weapon', 'Rifle');
    p.set('#th-weapon', 'Blaster pistol');
    assert.strictEqual(p.$('#th-rcl').value, '2');
    assert.deepStrictEqual(JSON.parse([...p.store.values()][0]).state.rcl, { 'Blaster pistol': 2 });
  });
  it('an entry it cannot use puts back the Rcl in use (review L6)', () => {
    const p = load(noRcl());
    p.set('#th-weapon', 'Rifle');
    p.set('#th-rcl', 2);
    p.set('#th-rcl', 0);
    assert.strictEqual(p.$('#th-rcl').value, '3', 'the row\'s Rcl, which is what counts now');
    p.set('#th-rcl', 2);
    p.set('#th-rcl', 150);
    assert.strictEqual(p.$('#th-rcl').value, '3');
  });
  it('a melee weapon has none', () => {
    const p = load(noRcl());
    p.set('#th-weapon', 'Hatchet');
    assert.strictEqual(p.$('#th-rcl'), null);
  });
});

// #458: the calculator ends with the damage rolls to make, and rolls nothing.
describe('the damage rolls to make', () => {
  it('a single shot: one line', () => {
    const p = load(dataBlock());
    p.set('#th-weapon', 'Blaster pistol');
    p.set('#th-shots', 1);
    assert.ok(p.$('#th-dmg'), 'the damage section is drawn');
    assert.deepStrictEqual(p.all('.th-dmg-row').map((r) => r.textContent), ['Hit: roll 3d burn once']);
  });
  it('rapid fire: a row for each margin of success, up to the shots fired', () => {
    const p = load(dataBlock());
    p.set('#th-weapon', 'Blaster pistol');
    p.set('#th-shots', 3);
    assert.deepStrictEqual(p.all('.th-dmg-row').map((r) => r.textContent), [
      'Made it by 0: 1 hit, roll 3d burn once', 'Made it by 1: 2 hits, roll 3d burn 2 times', 'Made it by 2 or more: 3 hits, roll 3d burn 3 times']);
  });
  it('the last place on the page, after the notes', () => {
    const p = load(dataBlock());
    const out = p.$('.th-out');
    const ids = out.children.map((c) => c.attrs.id || c.attrs.class);
    assert.ok(ids.indexOf('th-dmg') > ids.indexOf('th-notes'), ids.join(', '));
  });
  it('a Damage cell with no dice in it is shown as written, with no roll to make', () => {
    for (const [cell, want] of [['control', 'Damage: control (no damage roll)'], ['— / slam', 'Damage: — / slam; slam damage: see the slam rules (B371)'], ['HT-6(3) aff', 'Damage: HT-6(3) aff (no damage roll)']]) {
      const d = dataBlock();
      d.weapons[0] = Object.assign({}, d.weapons[0], { damage: cell });
      const p = load(d);
      p.set('#th-weapon', 'Hatchet');
      assert.deepStrictEqual(p.all('.th-dmg-row').map((r) => r.textContent), [want]);
    }
    const d = dataBlock();
    d.weapons[2] = Object.assign({}, d.weapons[2], { damage: 'HT-6(3) aff' });
    const p = load(d);
    p.set('#th-weapon', 'Blaster pistol');
    p.set('#th-shots', 2);
    assert.deepStrictEqual(p.all('.th-dmg-row').map((r) => r.textContent), ['Damage: HT-6(3) aff (no damage roll)', 'Made it by 0: 1 hit', 'Made it by 1 or more: 2 hits']);
  });
  it('no All-Out Attack (Strong) note on a row with no damage roll; a slam row keeps it (review L7)', () => {
    const at = (cell) => {
      const d = dataBlock();
      d.weapons[0] = Object.assign({}, d.weapons[0], { damage: cell });
      const p = load(d);
      p.set('#th-weapon', 'Hatchet');
      p.set('#th-man', 'aos');
      return p.$('.th-dmg-strong');
    };
    assert.strictEqual(at('control'), null);
    assert.ok(at('— / slam'));
  });
  it('melee: the damage as the sheet writes it', () => {
    const p = load(dataBlock());
    p.set('#th-weapon', 'Hatchet');
    assert.deepStrictEqual(p.all('.th-dmg-row').map((r) => r.textContent), ['Hit: roll sw+1 cut once']);
    p.set('#th-man', 'aos');
    assert.strictEqual(p.$('.th-dmg-strong').textContent, 'All-Out Attack (Strong): add +2 to that damage, or +1 a die if better.');
    p.set('#th-man', 'aodbl');
    assert.strictEqual(p.$('.th-dmg-how').textContent, 'Make 1 damage roll for each attack that hits.');
  });
});

// #897 i: the GM page passes the fight's foes. "Which foe" fills the defence box with the foe's best live defence and
// shows its defences as chips; under a ranged attack Parry is out (B376). Typing still wins. The damage to roll is at the
// top. The player site passes no foes and draws none of it.
describe('the GM page\'s foe list and damage line', () => {
  const { El } = require('./helpers/tohit-dom');
  const FOES = [
    { id: 'r1', name: 'Security Guard 1', defences: [{ key: 'dodge', label: 'Dodge', value: 8 }, { key: 'parry', label: 'Parry', value: 9 }, { key: 'block', label: 'Block', value: null }] },
    { id: 'r2', name: 'Masked Shooter', defences: [{ key: 'dodge', label: 'Dodge', value: 9 }] },
  ];
  const gm = (foes = FOES) => {
    const p = load(dataBlock());
    const box = p.body.appendChild(new El('div'));
    box.id = 'gm-box';
    clear(p);
    assert.ok(p.api.mountIn(box, dataBlock(), { narrow: true, foes }));
    return p;
  };
  // the page's own calculator out of the way, so ids are the GM box's
  function clear(p) { const own = p.body.querySelector('#tohit-calc'); if (own) own.children.length = 0; }
  const chips = (p) => p.all('#th-foechips button').map((b) => [b.textContent, b.attrs['aria-pressed'], Boolean(b.disabled)]);
  it('melee: the best defence fills the box, every defence a chip; a chip switches; typing wins', () => {
    const p = gm();
    p.set('#th-weapon', 'Hatchet');
    assert.deepStrictEqual(p.all('#th-foewho option').map((o) => o.textContent), ['No one picked: type a defence', 'Security Guard 1', 'Masked Shooter']);
    p.set('#th-foewho', 'r1');
    assert.strictEqual(p.$('#th-foe').value, '9', 'Parry 9 beats Dodge 8');
    assert.deepStrictEqual(chips(p), [['Dodge 8', 'false', false], ['Parry 9', 'true', false]]);
    p.fire(p.$('#th-foedef-dodge'), 'click');
    assert.strictEqual(p.$('#th-foe').value, '8');
    assert.deepStrictEqual(chips(p).map((c) => c[1]), ['true', 'false']);
    p.set('#th-foe', 11);
    assert.deepStrictEqual(chips(p).map((c) => c[1]), ['false', 'false'], 'a typed defence wins');
    assert.match(p.$('#th-notes').textContent, /Against a defence of 11/);
  });
  it('ranged: Parry is disabled and said why; the best is then Dodge', () => {
    const p = gm();
    p.set('#th-weapon', 'Blaster pistol');
    p.set('#th-foewho', 'r1');
    assert.strictEqual(p.$('#th-foe').value, '8');
    assert.deepStrictEqual(chips(p), [['Dodge 8', 'true', false], ['Parry 9', 'false', true]]);
    assert.strictEqual(p.$('#th-noparry').textContent, 'No parry against a beam or bullet.');
  });
  it('the damage to roll is at the top, rapid fire said', () => {
    const p = gm();
    p.set('#th-weapon', 'Hatchet');
    assert.match(p.$('#th-dmghead').textContent, /^On a hit, roll .*cut \(Hatchet\)$/);
    p.set('#th-weapon', 'Blaster pistol');
    p.set('#th-shots', 3);
    assert.match(p.$('#th-dmghead').textContent, /^On a hit, roll 3d burn \(Blaster pistol\)\. Rapid fire: one more hit for each 1 you make it by, up to 3: see below$/);
  });
  // CodeRabbit #908: an automatic pick follows the weapon and the foe; a typed defence stays; the header says no roll
  // where the detail does; a used Block is never the default and its chip says so
  it('an automatic pick is re-chosen on a weapon change, cleared for a foe with none; a typed one stays', () => {
    const p = gm(FOES.concat([{ id: 'r3', name: 'Newcomer', defences: [] }]));
    p.set('#th-weapon', 'Hatchet');
    p.set('#th-foewho', 'r1');
    assert.strictEqual(p.$('#th-foe').value, '9');
    p.set('#th-weapon', 'Blaster pistol');
    assert.strictEqual(p.$('#th-foe').value, '8', 'Parry is out against a ranged attack: Dodge');
    assert.match(p.$('#th-notes').textContent, /Against a defence of 8/);
    p.set('#th-foewho', 'r3');
    assert.strictEqual(p.$('#th-foe').value, '', 'a foe with no defences clears it');
    assert.doesNotMatch(p.$('#th-notes').textContent, /Against a defence/);
    p.set('#th-foewho', 'r1');
    p.set('#th-foe', 12);
    p.set('#th-weapon', 'Hatchet');
    assert.strictEqual(p.$('#th-foe').value, '12', 'typed: kept');
  });
  it('a used Block is not the default, and its chip says used', () => {
    const p = gm([{ id: 'u', name: 'Shield Man', defences: [{ key: 'dodge', label: 'Dodge', value: 8 }, { key: 'block', label: 'Block', value: 11, used: true }] }]);
    p.set('#th-weapon', 'Hatchet');
    p.set('#th-foewho', 'u');
    assert.strictEqual(p.$('#th-foe').value, '8');
    assert.deepStrictEqual(chips(p).map((c) => c[0]), ['Dodge 8', 'Block 11 (used)']);
  });
  it('a damage cell with no dice: the header says no roll, as the detail does', () => {
    const p = load(dataBlock());
    const box = p.body.appendChild(new El('div'));
    clear(p);
    const d = dataBlock();
    d.weapons = d.weapons.map((w) => (w.key === 'Hatchet' ? { ...w, damage: 'control' } : w));
    p.api.mountIn(box, d, { foes: FOES });
    p.set('#th-weapon', 'Hatchet');
    assert.match(p.$('#th-dmghead').textContent, /^On a hit: control \(no damage roll\)/);
  });
  it('the player site: no list, no damage line at the top', () => {
    const p = load(dataBlock());
    assert.strictEqual(p.$('#th-foewho'), null);
    assert.strictEqual(p.$('#th-dmghead'), null);
  });
});
