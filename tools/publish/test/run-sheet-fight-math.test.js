'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const M = require('../lib/run-sheet/web/fight-math');

const row = (o) => ({
  id: 'x', kind: 'foe', note: 'n', name: 'N', copy: 1, in: true, ini: null, mod: 0, hp: 10, max: 20, out: false, unseenN: null, ...o,
});

test('entries: -37, 37, +8, t5, T5, spaces; nonsense and 10000 give null', () => {
  // step 6b Task 6 changed this on purpose: the brief names parseEntry's `pool` key (`hp`, or `temp` for t5). The
  // kinds and numbers, and every refusal below, are as before.
  assert.deepEqual(M.parseEntry('-37'), { pool: 'hp', kind: 'damage', n: 37 });
  assert.deepEqual(M.parseEntry('37'), { pool: 'hp', kind: 'damage', n: 37 });
  assert.deepEqual(M.parseEntry('+8'), { pool: 'hp', kind: 'heal', n: 8 });
  assert.deepEqual(M.parseEntry('t5'), { pool: 'temp', kind: 'temp', n: 5 });
  assert.deepEqual(M.parseEntry('T5'), { pool: 'temp', kind: 'temp', n: 5 });
  assert.deepEqual(M.parseEntry('  -37 '), { pool: 'hp', kind: 'damage', n: 37 });
  assert.deepEqual(M.parseEntry('9999'), { pool: 'hp', kind: 'damage', n: 9999 });
  for (const bad of ['', 'abc', '10000', '1.5', '--3', 't', '+', 'tt5', '3d6', null, undefined]) assert.equal(M.parseEntry(bad), null, String(bad));
});

test('half then resisted, rounding down each', () => {
  assert.equal(M.damageTaken(27, { half: true }), 13);
  assert.equal(M.damageTaken(27, { half: true, resisted: true }), 6);
  assert.equal(M.damageTaken(1, { half: true }), 0);
  assert.equal(M.damageTaken(27, { resisted: true }), 13);
  assert.equal(M.damageTaken(27, {}), 27);
  assert.equal(M.damageTaken(27), 27);
});

test('temp takes damage first', () => {
  assert.deepEqual(M.afterDamage({ hp: 10, temp: 5 }, 8), { hp: 7, temp: 0 });
  assert.deepEqual(M.afterDamage({ hp: 10, temp: 5 }, 3), { hp: 10, temp: 2 });
});

test('heal stops at max; damage at 0', () => {
  assert.equal(M.afterHeal({ hp: 35, max: 40 }, 8), 40);
  assert.equal(M.afterHeal({ hp: 5, max: 40 }, 8), 13);
  assert.deepEqual(M.afterDamage({ hp: 4, temp: 0 }, 30), { hp: 0, temp: 0 });
  assert.deepEqual(M.afterDamage({ hp: null, temp: 5 }, 3), { hp: null, temp: 2 }, 'no HP: the temp HP still soaks');
});

test('Bloodied at exactly half, not at 0, not without a max', () => {
  assert.equal(M.isBloodied({ kind: 'foe', hp: 91, max: 183 }), true);
  assert.equal(M.isBloodied({ kind: 'foe', hp: 92, max: 183 }), false);
  assert.equal(M.isBloodied({ kind: 'foe', hp: 0, max: 183 }), false);
  assert.equal(M.isBloodied({ kind: 'foe', hp: 5, max: null }), false);
  assert.equal(M.isBloodied({ kind: 'foe', hp: null, max: 10 }), false);
  assert.equal(M.isBloodied({ kind: 'lair', hp: 1, max: 10 }), false);
});

test('thresholds read N HP or less before Bloodied', () => {
  assert.deepEqual(M.thresholdOf('Bloodied (91 HP or less): it bargains'), { hp: 91 });
  assert.deepEqual(M.thresholdOf('Bloodied: it flees'), { bloodied: true });
  assert.deepEqual(M.thresholdOf('at 3671 HP or less'), { hp: 3671 });
  assert.equal(M.thresholdOf('nothing here'), null);
  assert.equal(M.thresholdOf(''), null);
});

// A beat with a boss, a minion and two mephits, as the fixture will hold them.
const model = {
  pcs: [{ note: 'Characters/Kael.md', name: 'Kael', hpMax: 40, hpNow: 40, ac: 17, init: 2 }, { note: 'Characters/Nim.md', name: 'Nim', hpMax: 30, hpNow: 30, ac: 14, init: 3 }],
  cast: [
    { note: 'Creatures/Wyrm.md', name: 'Glacier Wyrm', type: 'creature', foe: null },
    { note: 'Creatures/Mephit.md', name: 'Ice Mephit', type: 'creature', foe: { key: 'cast.mephit', note: 'Creatures/Mephit.md', name: 'Ice Mephit', ally: false, ac: 6173, hp: 7341, init: 97, recharge: ['Frost Breath'], rechargeAt: { 'Frost Breath': 6 } } },
    { note: 'NPCs/Gilt.md', name: 'Masked Gilt', type: 'npc', foe: { key: 'cast.gilt', note: 'NPCs/Gilt.md', name: 'Masked Gilt', ally: false, ac: 12, hp: 50, init: 1 } },
    { note: 'NPCs/Plain.md', name: 'Plain Person', type: 'npc', foe: null },
    { note: 'Characters/Kael.md', name: 'Kael', type: 'pc', foe: null },
    { note: 'Characters/Nim.md', name: 'Nim', type: 'pc', foe: null },
  ],
};
const wyrm = { key: 'b1.foe.wyrm', note: 'Creatures/Wyrm.md', name: 'Glacier Wyrm', ally: false, ac: 6174, hp: 7342, init: 3, legendaryResistance: 3, legendaryActions: 3, recharge: ['Cold Breath'], rechargeAt: { 'Cold Breath': 5 }, lair: true };
const imp = { key: 'b1.foe.imp', note: 'Creatures/Imp.md', name: 'Rime Imp', ally: false, ac: 6175, hp: 21, init: 1 };
const meph = (i) => ({ key: `b1.foe.mephit${i}`, note: 'Creatures/Mephit.md', name: `Ice Mephit ${i}`, ally: false, ac: 6173, hp: 7341, init: 97, recharge: ['Frost Breath'], rechargeAt: { 'Frost Breath': 6 } });
const venn = { key: 'b1.foe.venn', note: 'NPCs/Venn.md', name: 'Brother Venn', ally: true, ac: 13, hp: 30, init: 0 };
const gilt = { key: 'b1.foe.gilt', note: 'NPCs/Gilt.md', name: 'Masked Gilt', ally: false, ac: 12, hp: 50, init: 1 };
const gate = {
  key: 'b1', title: 'Ashfall Reckoning', spots: [], foes: [wyrm, imp, meph(1), meph(2), venn, gilt],
  points: [{ key: 'b1.pt.a', text: 'Bloodied (3671 HP or less): it bargains' }, { key: 'b1.pt.b', text: 'Watch the door' }],
  ifs: [{ key: 'b1.if.a', do: 'Wyrm Bloodied', then: 'it flees' }],
};
const hub = { key: 'b2', title: 'The Crossing', spots: [{ key: 'b2.spot.a', name: 'Gate House' }, { key: 'b2.spot.b', name: 'Yard' }], foes: [] };
model.cast.find((c) => c.note === 'Creatures/Wyrm.md').foe = wyrm;
model.cast.push({ note: 'NPCs/Venn.md', name: 'Brother Venn', type: 'npc', foe: venn }, { note: 'Creatures/Imp.md', name: 'Rime Imp', type: 'creature', foe: imp });
const derivedOf = (extra = {}) => ({ beats: [gate, hub], vitals: [], ...extra });
const kael = 'Characters/Kael.md';
const nim = 'Characters/Nim.md';
const here = { positions: { [kael]: { beat: 'b1', spot: null }, [nim]: { beat: 'b2', spot: 'b2.spot.a' } }, fights: [], brought: {}, shownEver: {} };

test('a minion never lights the boss line', () => {
  const r = M.rowsForFight({ model, derived: derivedOf(), state: here, beatKey: 'b1', idBase: 'a1' });
  const line = r.thresholds.find((t) => t.key === 'b1.pt.a');
  // the line names no foe: only the biggest whose max is over it, never the mephits beside it (Review L4)
  assert.deepEqual(line.foes, ['Creatures/Wyrm.md']);
  assert.ok(!line.foes.includes('Creatures/Imp.md'));
  const impRow = { ...r.rows.find((x) => x.note === 'Creatures/Imp.md'), hp: 9 };
  assert.equal(M.isLit(line, impRow), false);
  assert.equal(M.isLit(line, { ...r.rows.find((x) => x.note === 'Creatures/Wyrm.md'), hp: 3000 }), true);
});

test('a bare Bloodied line lights for the named foe, else the biggest', () => {
  const r = M.rowsForFight({ model, derived: derivedOf(), state: here, beatKey: 'b1', idBase: 'a1' });
  const named = r.thresholds.find((t) => t.key === 'b1.if.a');
  assert.deepEqual(named.foes, ['Creatures/Wyrm.md']);
  assert.equal(named.bloodied, true);
  const plain = M.rowsForFight({ model: { ...model }, derived: derivedOf({ beats: [{ ...gate, ifs: [{ key: 'b1.if.z', do: 'Bloodied', then: 'x' }], points: [] }, hub] }), state: here, beatKey: 'b1', idBase: 'a1' });
  // no foe is named: the one with the highest max (the Wyrm, 7342, over the Mephits, 7341)
  assert.deepEqual(plain.thresholds[0].foes, ['Creatures/Wyrm.md']);
});

test('a bare Bloodied If-row lights for the foe its Then names, Do first', () => {
  const run = (row) => M.rowsForFight({ model, derived: derivedOf({ beats: [{ ...gate, ifs: [row], points: [] }, hub] }), state: here, beatKey: 'b1', idBase: 'a1' }).thresholds[0].foes;
  // the Then names Masked Gilt, who is not the biggest foe
  assert.deepEqual(run({ key: 'b1.if.t', do: 'Bloodied', then: 'Masked Gilt stops fighting' }), ['NPCs/Gilt.md']);
  // a name in Do wins over a name in Then
  assert.deepEqual(run({ key: 'b1.if.d', do: 'Gilt Bloodied', then: 'the Glacier Wyrm laughs' }), ['NPCs/Gilt.md']);
});

test('a cue names whole foes: a Rat is not named by "Pirate"', () => {
  const rat = { key: 'b1.foe.rat', note: 'Creatures/Rat.md', name: 'Rat', ally: false, ac: 10, hp: 30, init: 1 };
  const pirate = { key: 'b1.foe.pirate', note: 'Creatures/Pirate.md', name: 'Pirate', ally: false, ac: 12, hp: 30, init: 2 };
  const beat = { ...gate, foes: [rat, pirate], ifs: [], points: [{ key: 'b1.pt.p', text: 'Pirate at 10 HP or less: it flees' }] };
  const r = M.rowsForFight({ model, derived: derivedOf({ beats: [beat, hub] }), state: here, beatKey: 'b1', idBase: 'a1' });
  assert.deepEqual(r.thresholds[0].foes, ['Creatures/Pirate.md']);
});

test('not lit at 0 or Out', () => {
  const t = { key: 'k', foes: ['n'], hp: 10, bloodied: false };
  assert.equal(M.isLit(t, row({ hp: 10 })), true);
  assert.equal(M.isLit(t, row({ hp: 0 })), false);
  assert.equal(M.isLit(t, row({ hp: 5, out: true })), false);
  assert.equal(M.isLit(t, row({ hp: 11 })), false);
  const b = { key: 'k', foes: ['n'], hp: null, bloodied: true };
  assert.equal(M.isLit(b, row({ hp: 10, max: 20 })), true);
  assert.equal(M.isLit(b, row({ hp: 11, max: 20 })), false);
  assert.equal(M.isLit(b, row({ hp: 0, max: 20 })), false);
  assert.equal(M.isLit(b, row({ hp: 5, max: 20, kind: 'ally' })), false);
});

test('sort: ties go to the higher modifier, then PCs; the Lair row loses ties at 20; empty boxes last; unticked last', () => {
  const rows = [
    row({ id: 'unticked', in: false, ini: 30 }),
    row({ id: 'empty', ini: null }),
    row({ id: 'foe-lo', ini: 15, mod: 1 }),
    row({ id: 'foe-hi', ini: 15, mod: 4 }),
    row({ id: 'pc-lo', kind: 'pc', ini: 15, mod: 1 }),
    row({ id: 'lair', kind: 'lair', ini: 20, mod: -99 }),
    row({ id: 'twenty', ini: 20, mod: 0 }),
    row({ id: 'zero', ini: 0 }),
  ];
  assert.deepEqual(M.sortRows(rows).map((r) => r.id), ['twenty', 'lair', 'foe-hi', 'pc-lo', 'foe-lo', 'zero', 'empty', 'unticked']);
});

test('sort is stable for equal rows', () => {
  const rows = ['a', 'b', 'c', 'd'].map((id) => row({ id, ini: 10, mod: 2 }));
  const before = rows.map((r) => r.id);
  assert.deepEqual(M.sortRows(rows).map((r) => r.id), before);
  assert.deepEqual(rows.map((r) => r.id), before, 'the input is not reordered');
});

test('next skips out and unticked rows and wraps', () => {
  const rows = [row({ id: 'a' }), row({ id: 'b', out: true }), row({ id: 'c', in: false }), row({ id: 'd' }), row({ id: 'l', kind: 'lair' })];
  assert.equal(M.nextLive(rows, 'a').row.id, 'd');
  assert.equal(M.nextLive(rows, 'a').wrapped, false);
  assert.equal(M.nextLive(rows, 'd').row.id, 'l');
  const w = M.nextLive(rows, 'l');
  assert.equal(w.row.id, 'a');
  assert.equal(w.wrapped, true);
  assert.equal(M.nextLive(rows, null).row.id, 'a');
  assert.equal(M.nextLive(rows, null).wrapped, false);
  assert.deepEqual(M.nextLive([row({ id: 'z', out: true })], 'z'), { row: null, wrapped: true });
  assert.equal(M.nextLive([row({ id: 'only' })], 'only').row.id, 'only');
});

test('the Lair row has no turn once every owner is out', () => {
  const rows = [row({ id: 'a' }), row({ id: 'b', out: true }), row({ id: 'l', kind: 'lair', of: ['b'] })];
  assert.equal(M.nextLive(rows, 'a').row.id, 'a', 'only a is left');
  assert.equal(M.nextLive(rows, 'a').wrapped, true);
  rows[1].out = false;
  assert.equal(M.nextLive(rows, 'a').row.id, 'b');
  assert.equal(M.nextLive(rows, 'b').row.id, 'l');
});

test('acting: the current foe; on a PC turn the last foe; before any foe has acted the next foe due; a pin wins', () => {
  const rows = [row({ id: 'pc1', kind: 'pc' }), row({ id: 'f1' }), row({ id: 'pc2', kind: 'pc' }), row({ id: 'f2' })];
  assert.deepEqual(M.actingRow({ rows, turn: 'f1', lastFoe: 'f1' }, null), { row: rows[1], why: 'acting' });
  assert.deepEqual(M.actingRow({ rows, turn: 'pc2', lastFoe: 'f1' }, null), { row: rows[1], why: 'last-foe' });
  assert.deepEqual(M.actingRow({ rows, turn: 'pc2', lastFoe: null }, null), { row: rows[3], why: 'next-foe' });
  assert.deepEqual(M.actingRow({ rows, turn: 'pc1', lastFoe: null }, null), { row: rows[1], why: 'next-foe' });
  assert.deepEqual(M.actingRow({ rows, turn: 'f1', lastFoe: 'f1' }, 'f2'), { row: rows[3], why: 'picked' });
  assert.deepEqual(M.actingRow({ rows, turn: null, lastFoe: null }, null), { row: rows[1], why: 'first-foe' });
  assert.deepEqual(M.actingRow({ rows, turn: 'f1', lastFoe: 'f1' }, 'gone'), { row: rows[1], why: 'acting' });
  assert.deepEqual(M.actingRow({ rows: [row({ id: 'p', kind: 'pc' })], turn: 'p', lastFoe: null }, null), { row: null, why: null });
});

test('unseen labels', () => {
  const word = (r) => (r.word !== undefined ? r.word : 'a mephit');
  // two mephits number; a stranger and a lone brother do not
  let rows = [row({ id: 'm1' }), row({ id: 'm2' }), row({ id: 'lone', word: 'someone' })];
  let l = M.unseenLabels(rows, word);
  assert.equal(l.get('m1'), 'Mephit 1');
  assert.equal(l.get('m2'), 'Mephit 2');
  assert.equal(l.get('lone'), 'Someone');
  // showing one keeps the other numbered (the number is stored on the row)
  rows = [row({ id: 'm1', unseenN: 1, seen: true }), row({ id: 'm2', unseenN: 2 })];
  assert.equal(M.unseenLabels(rows, word).get('m2'), 'Mephit 2');
  // an unticked row gets no number and is not counted
  rows = [row({ id: 'm1' }), row({ id: 'm2', in: false })];
  l = M.unseenLabels(rows, word);
  assert.equal(l.get('m1'), 'A mephit');
  assert.equal(l.get('m2'), 'A mephit');
  // first ticked in: takes the next number
  rows = [row({ id: 'm1', unseenN: 1 }), row({ id: 'm2', in: true })];
  assert.equal(M.unseenLabels(rows, word).get('m2'), 'Mephit 2');
  assert.equal(M.unseenNumbers(rows, word).get('m2'), 2);
  // a stranger, numbered
  rows = [row({ id: 's1' }), row({ id: 's2' })];
  assert.equal(M.unseenLabels(rows, () => 'a stranger').get('s1'), 'Stranger 1');
  // a word that already has a number is not reused by a later one
  rows = [row({ id: 'a', unseenN: 3 }), row({ id: 'b' })];
  assert.equal(M.unseenNumbers(rows, word).get('b'), 4);
  // other kinds are left out
  assert.equal(M.unseenLabels([row({ id: 'p', kind: 'pc' })], word).size, 0);
  // `a guard` and `the guard` both show `Guard N`: one run of numbers, even for numbers kept apart before
  const guard = (r) => r.word;
  rows = [row({ id: 'g1', word: 'a guard' }), row({ id: 'g2', word: 'a guard' }), row({ id: 'g3', word: 'the guard' }), row({ id: 'g4', word: 'the guard' })];
  l = M.unseenLabels(rows, guard);
  assert.deepEqual(['g1', 'g2', 'g3', 'g4'].map((id) => l.get(id)), ['Guard 1', 'Guard 2', 'Guard 3', 'Guard 4']);
  rows = rows.map((r, i) => ({ ...r, unseenN: (i % 2) + 1 }));
  l = M.unseenLabels(rows, guard);
  assert.equal(new Set(['g1', 'g2', 'g3', 'g4'].map((id) => l.get(id))).size, 4, [...l.values()].join(', '));
  // a lone one keeps its own words
  assert.equal(M.unseenLabels([row({ id: 'x', word: 'the guard' })], guard).get('x'), 'The guard');
});

test('gm names: unmasked, with the copy number once there are two', () => {
  const unmaskOf = (n) => (n === 'NPCs/Gilt.md' ? 'Lucan Truename' : null);
  assert.equal(M.gmName(row({ note: 'NPCs/Gilt.md', name: 'Masked Gilt', copy: 1 }), unmaskOf, 1), 'Lucan Truename');
  assert.equal(M.gmName(row({ note: 'Creatures/Mephit.md', name: 'Ice Mephit', copy: 2 }), unmaskOf, 2), 'Ice Mephit 2');
  assert.equal(M.gmName(row({ note: 'Creatures/Mephit.md', name: 'Ice Mephit', copy: 1 }), unmaskOf, 1), 'Ice Mephit');
  assert.equal(M.gmName(row({ kind: 'lair', note: null }), unmaskOf, 1), 'Lair action');
  assert.equal(M.gmName(row({ kind: 'pc', note: kael, name: 'Kael', copy: null }), unmaskOf, 1), 'Kael');
});

test('rows for a fight: who is ticked, ids, the Lair row, groups, thresholds', () => {
  const r = M.rowsForFight({ model, derived: derivedOf(), state: here, beatKey: 'b1', idBase: 'act1' });
  const by = (note) => r.rows.filter((x) => x.note === note);
  assert.equal(by(kael)[0].in, true, 'a PC at the beat is ticked');
  assert.equal(by(nim)[0].in, false, 'a PC elsewhere is listed unticked');
  assert.equal(by(nim)[0].group, 'b2.spot.a');
  assert.deepEqual(r.groups, ['b1']);
  assert.ok(r.rows.filter((x) => x.kind === 'foe' || x.kind === 'ally').every((x) => x.in), 'foes and allies are ticked');
  assert.equal(by('NPCs/Venn.md')[0].kind, 'ally');
  assert.equal(by('NPCs/Venn.md')[0].seen, true);
  assert.equal(by('Creatures/Wyrm.md')[0].seen, false);
  const lair = r.rows.find((x) => x.kind === 'lair');
  assert.deepEqual(lair.of, [by('Creatures/Wyrm.md')[0].id]);
  assert.equal(lair.ini, 20);
  r.rows.forEach((x, i) => assert.equal(x.id, `act1-r${i + 1}`));
  assert.equal(new Set(r.rows.map((x) => x.id)).size, r.rows.length);
  const mephits = by('Creatures/Mephit.md');
  assert.deepEqual(mephits.map((x) => x.copy), [1, 2]);
  assert.equal(mephits[0].name, 'Ice Mephit');
  assert.deepEqual(mephits[0].recharge, [{ name: 'Frost Breath', at: 6, ready: true, rolled: null }]);
  assert.equal(by('Creatures/Wyrm.md')[0].recharge[0].at, 5);
  assert.equal(by('Creatures/Wyrm.md')[0].lrMax, 3);
  assert.equal(by('Creatures/Wyrm.md')[0].laMax, 3);
  assert.deepEqual(r.thresholds.map((t) => t.key).sort(), ['b1.if.a', 'b1.pt.a']);
  // the page's input is untouched
  assert.equal(gate.foes.length, 6);
});

test('with no PC there, all are ticked', () => {
  const r = M.rowsForFight({ model, derived: derivedOf(), state: { ...here, positions: {} }, beatKey: 'b1', idBase: 'a' });
  assert.ok(r.rows.filter((x) => x.kind === 'pc').every((x) => x.in));
  assert.deepEqual(r.groups, ['b1']);
});

test('Fight from a contingency takes the focused group', () => {
  const cont = { key: 'c1', title: 'If it all goes wrong', contingency: true, spots: [], foes: [imp] };
  const r = M.rowsForFight({ model, derived: derivedOf({ beats: [gate, hub, cont] }), state: here, beatKey: 'c1', groups: ['b1'], idBase: 'a' });
  assert.deepEqual(r.groups, ['b1']);
  assert.equal(r.rows.find((x) => x.note === kael).in, true);
  assert.equal(r.rows.find((x) => x.note === nim).in, false);
  assert.equal(r.rows.find((x) => x.note === 'Creatures/Imp.md').group, 'b1');
});

test('a second fight starts from the first figures (PCs and allies: the vitals; temp and concentration empty)', () => {
  const derived = derivedOf({ vitals: [
    { rowId: kael, hp: 12, max: 40, conditions: 'Prone, Exhaustion 1, Concentrating' },
    { rowId: 'NPCs/Venn.md', hp: 7, max: 30, conditions: 'Down' },
  ] });
  const r = M.rowsForFight({ model, derived, state: here, beatKey: 'b1', idBase: 'a' });
  const k = r.rows.find((x) => x.note === kael);
  assert.equal(k.hp, 12);
  assert.equal(k.max, 40);
  assert.deepEqual(k.conds, ['Prone']);
  assert.equal(k.exhaustion, 1);
  assert.equal(k.temp, 0);
  assert.equal(k.conc, false);
  assert.deepEqual(k.ds, { s: 0, f: 0 });
  assert.deepEqual(k.start, { hp: 12, max: 40, conds: ['Prone'], exhaustion: 1, conc: false });
  const v = r.rows.find((x) => x.note === 'NPCs/Venn.md');
  assert.equal(v.hp, 7);
  assert.deepEqual(v.conds, ['Down']);
  assert.equal(r.rows.find((x) => x.note === nim).hp, 30, 'no vitals row: the note');
});

test('a named NPC starts where the last fight left him; a creature starts fresh', () => {
  const state = { ...here, fights: [{ id: 'f1', rows: [
    { note: 'NPCs/Gilt.md', hp: 20, max: 50, conds: ['Prone'], exhaustion: 2, temp: 9, conc: true },
    { note: 'Creatures/Wyrm.md', hp: 1, max: 7342, conds: ['Prone'], exhaustion: 0 },
  ] }] };
  const r = M.rowsForFight({ model, derived: derivedOf(), state, beatKey: 'b1', idBase: 'a' });
  const g = r.rows.find((x) => x.note === 'NPCs/Gilt.md');
  assert.equal(g.hp, 20);
  assert.deepEqual(g.conds, ['Prone']);
  assert.equal(g.exhaustion, 2);
  assert.equal(g.temp, 0);
  assert.equal(g.conc, false);
  const w = r.rows.find((x) => x.note === 'Creatures/Wyrm.md');
  assert.equal(w.hp, 7342);
  assert.deepEqual(w.conds, []);
});

// review r3: "+1" on a named NPC made a full-HP copy that kept the note's last fight (Out, Prone, exhaustion)
test('a +1 copy of a named NPC is a fresh body: none of the note\'s last fight', () => {
  const old = { id: 'f1', ended: true, rows: [{ note: 'NPCs/Gilt.md', kind: 'foe', copy: 1, hp: 0, max: 50, conds: ['Prone'], exhaustion: 2 }] };
  const state = { ...here, fights: [old] };
  const r = M.rowsForFight({ model, derived: derivedOf(), state, beatKey: 'b1', idBase: 'a' });
  const g = r.rows.find((x) => x.note === 'NPCs/Gilt.md');
  assert.deepEqual(g.conds, ['Prone'], 'the original carries his last fight, as before');
  const fight = { id: 'f2', rows: r.rows };
  const j = M.joinRows({ model, derived: derivedOf(), state: { ...state, fights: [old, fight] }, fight, add: { more: 'NPCs/Gilt.md', from: g.id }, idBase: 'c' });
  assert.equal(j.rows.length, 1);
  const c = j.rows[0];
  assert.equal(c.copy, 2);
  assert.deepEqual(c.conds, []);
  assert.equal(c.exhaustion, 0);
  assert.equal(c.out, false);
});

test('shownEver starts a row seen', () => {
  const r = M.rowsForFight({ model, derived: derivedOf(), state: { ...here, shownEver: { 'Creatures/Wyrm.md': '2026-11-20T20:00:00Z' } }, beatKey: 'b1', idBase: 'a' });
  assert.equal(r.rows.find((x) => x.note === 'Creatures/Wyrm.md').seen, true);
  assert.equal(r.rows.find((x) => x.note === 'Creatures/Imp.md').seen, false);
});

// S6-D7: the reader gives a fight beat blank foes (benched for a single statless NPC); the fight builds them as rows
test('a fight beat gives blank rows: a statless NPC benched, a no-note counted line ticked in', () => {
  const blank = (o) => ({ ally: false, ac: null, hp: null, init: null, ...o });
  const beat = { ...gate, foes: [
    blank({ key: 'b1.foe.plain', note: 'NPCs/Plain.md', name: 'Plain Person', benched: true }),
    blank({ key: 'b1.foe.g1', note: null, name: 'Tarred dockhands 1' }), blank({ key: 'b1.foe.g2', note: null, name: 'Tarred dockhands 2' }),
  ] };
  const r = M.rowsForFight({ model, derived: derivedOf({ beats: [beat, hub] }), state: here, beatKey: 'b1', idBase: 'a' });
  const plain = r.rows.find((x) => x.name === 'Plain Person');
  assert.deepEqual([plain.in, plain.hp, plain.max, plain.note], [false, null, null, 'NPCs/Plain.md']);
  const guards = r.rows.filter((x) => /^Tarred dockhands/.test(x.name));
  assert.deepEqual(guards.map((x) => [x.in, x.hp, x.note, M.sideOfRow(x)]), [[true, null, null, 'foe'], [true, null, null, 'foe']]);
});

test('Fight on an improvised beat brings the people brought in; on a Plan beat they are unticked', () => {
  const brought = { b1: [{ note: 'NPCs/Gilt.md' }, { note: 'NPCs/Plain.md' }], i1: [{ note: 'Creatures/Mephit.md' }, { note: 'Creatures/Mephit.md' }] };
  const impro = { key: 'i1', title: 'Ambush', impro: true, spots: [], foes: [] };
  const lone = { ...gate, foes: [wyrm] };
  const r = M.rowsForFight({ model, derived: derivedOf({ beats: [lone, hub, impro] }), state: { ...here, brought }, beatKey: 'b1', idBase: 'a' });
  const g = r.rows.find((x) => x.note === 'NPCs/Gilt.md');
  assert.equal(g.in, false, 'brought in on a Plan beat: listed unticked');
  assert.equal(r.rows.some((x) => x.note === 'NPCs/Plain.md'), false, 'no stats: no row');
  const i = M.rowsForFight({ model, derived: derivedOf({ beats: [gate, hub, impro] }), state: { ...here, brought }, beatKey: 'i1', groups: ['b1'], idBase: 'a' });
  const m = i.rows.filter((x) => x.note === 'Creatures/Mephit.md');
  assert.equal(m.length, 1, 'one note brought in is one row; a count is Add');
  assert.equal(m[0].in, true);
});

test('join: a creature with a count numbers on', () => {
  const fight = { groups: ['b1'], rows: [], thresholds: [] };
  const a = M.joinRows({ model, derived: derivedOf(), state: here, fight, add: { cast: 'Creatures/Mephit.md', count: 2 }, idBase: 'j1' });
  assert.deepEqual(a.rows.map((r) => [r.id, r.copy, r.name]), [['j1-r1', 1, 'Ice Mephit'], ['j1-r2', 2, 'Ice Mephit']]);
  assert.equal(a.rows[0].group, 'b1');
  const b = M.joinRows({ model, derived: derivedOf(), state: here, fight: { ...fight, rows: a.rows }, add: { cast: 'Creatures/Mephit.md' }, idBase: 'j2' });
  assert.deepEqual(b.rows.map((r) => r.copy), [3]);
});

// #897 c: "Security Guard" ×5 made five Toller Vances. A named NPC (a note typed npc) is one person: one row, said so
test('join: a named NPC with a count is added once, and says so', () => {
  const fight = { groups: ['b1'], rows: [], thresholds: [] };
  const a = M.joinRows({ model, derived: derivedOf(), state: here, fight, add: { cast: 'NPCs/Gilt.md', count: 5 }, idBase: 'j1' });
  assert.equal(a.rows.length, 1);
  assert.equal(a.once, 'Masked Gilt');
  const b = M.joinRows({ model, derived: derivedOf(), state: here, fight, add: { cast: 'NPCs/Gilt.md', count: 1 }, idBase: 'j2' });
  assert.equal(b.once, undefined, 'one asked, nothing to say');
  const c = M.joinRows({ model, derived: derivedOf(), state: here, fight, add: { cast: 'Creatures/Mephit.md', count: 3 }, idBase: 'j3' });
  assert.equal(c.rows.length, 3, 'a creature still takes a count');
});

// #880: a group note's stat lines, ticked in the Add offer, join as foe rows with their figures and counts, one add
test('join: a group note\'s ticked stat lines join as rows, numbered on per line', () => {
  const line = (key, name, hp) => ({ key, note: 'F/Brawl.md', name, ally: false, ac: null, hp, init: null });
  const m = { ...model, groups: [{ note: 'F/Brawl.md', name: 'Saltmarsh Brawl', type: 'group', aliases: [],
    lines: [{ label: 'Tallowmen', count: 1, foe: line('group.F/Brawl.md#1', 'Tallowmen', 14) }, { label: 'Netmenders', count: 4, foe: line('group.F/Brawl.md#2', 'Netmenders', 12) }] }] };
  const fight = { groups: ['b1'], rows: [], thresholds: [] };
  const a = M.joinRows({ model: m, derived: derivedOf(), state: here, fight, add: { group: null, lines: { note: 'F/Brawl.md', picks: [{ at: 0, count: 2 }, { at: 1, count: 3 }] } }, idBase: 'j1' });
  assert.equal(a.refused, null);
  assert.deepEqual(a.rows.map((r) => [r.name, r.copy, r.hp, r.max, r.note, r.foeKey]), [
    ['Tallowmen', 1, 14, 14, 'F/Brawl.md', 'group.F/Brawl.md#1'], ['Tallowmen', 2, 14, 14, 'F/Brawl.md', 'group.F/Brawl.md#1'],
    ['Netmenders', 1, 12, 12, 'F/Brawl.md', 'group.F/Brawl.md#2'], ['Netmenders', 2, 12, 12, 'F/Brawl.md', 'group.F/Brawl.md#2'], ['Netmenders', 3, 12, 12, 'F/Brawl.md', 'group.F/Brawl.md#2']]);
  assert.ok(a.rows.every((r) => r.kind === 'foe' && r.in));
  // a second add of a line numbers on from its own rows
  const b = M.joinRows({ model: m, derived: derivedOf(), state: here, fight: { ...fight, rows: a.rows }, add: { lines: { note: 'F/Brawl.md', picks: [{ at: 0, count: 1 }] } }, idBase: 'j2' });
  assert.deepEqual(b.rows.map((r) => [r.name, r.copy]), [['Tallowmen', 3]]);
  // nothing ticked, or a note that is no group: refused, nothing added
  assert.ok(M.joinRows({ model: m, derived: derivedOf(), state: here, fight, add: { lines: { note: 'F/Brawl.md', picks: [] } }, idBase: 'j3' }).refused);
  assert.ok(M.joinRows({ model: m, derived: derivedOf(), state: here, fight, add: { lines: { note: 'F/None.md', picks: [{ at: 0, count: 1 }] } }, idBase: 'j4' }).refused);
});

test('join refuses a named NPC already in', () => {
  const fight = M.rowsForFight({ model, derived: derivedOf(), state: here, beatKey: 'b1', idBase: 'a' });
  const r = M.joinRows({ model, derived: derivedOf(), state: here, fight: { groups: fight.groups, rows: fight.rows, thresholds: fight.thresholds }, add: { cast: 'NPCs/Gilt.md' }, idBase: 'j' });
  assert.equal(r.refused, 'Masked Gilt is already in this fight.');
  assert.deepEqual(r.rows, []);
});

test('join ticks a benched one in', () => {
  const f = M.rowsForFight({ model, derived: derivedOf(), state: here, beatKey: 'b1', idBase: 'a' });
  const rows = f.rows.map((r) => (r.note === 'NPCs/Gilt.md' ? { ...r, in: false } : r));
  const r = M.joinRows({ model, derived: derivedOf(), state: here, fight: { groups: f.groups, rows, thresholds: [] }, add: { cast: 'NPCs/Gilt.md' }, idBase: 'j' });
  assert.equal(r.refused, null);
  assert.deepEqual(r.rows, []);
  assert.deepEqual(r.tick, [rows.find((x) => x.note === 'NPCs/Gilt.md').id]);
  const pc = M.joinRows({ model, derived: derivedOf(), state: here, fight: { groups: f.groups, rows, thresholds: [] }, add: { cast: nim }, idBase: 'j' });
  assert.deepEqual(pc.tick, [rows.find((x) => x.note === nim).id]);
});

test('a benched lair owner added by name brings the Lair row', () => {
  const f = M.rowsForFight({ model, derived: derivedOf(), state: here, beatKey: 'b1', idBase: 'a' });
  const rows = f.rows.filter((r) => r.kind !== 'lair').map((r) => (r.note === 'Creatures/Wyrm.md' ? { ...r, in: false } : r));
  const r = M.joinRows({ model, derived: derivedOf(), state: here, fight: { groups: f.groups, rows, thresholds: [] }, add: { cast: 'Creatures/Wyrm.md' }, idBase: 'j' });
  assert.deepEqual(r.tick, [rows.find((x) => x.note === 'Creatures/Wyrm.md').id]);
  assert.equal(r.rows.filter((x) => x.kind === 'lair').length, 1);
  // and never a second
  const again = M.joinRows({ model, derived: derivedOf(), state: here, fight: { groups: f.groups, rows: f.rows.map((x) => (x.note === 'Creatures/Wyrm.md' ? { ...x, in: false } : x)), thresholds: [] }, add: { cast: 'Creatures/Wyrm.md' }, idBase: 'k' });
  assert.equal(again.rows.length, 0);
});

test('join a group brings its PCs and its beat foes', () => {
  const start = M.rowsForFight({ model, derived: derivedOf(), state: here, beatKey: 'b1', idBase: 'a' });
  const hubFoe = { key: 'b2.foe.imp', note: 'Creatures/Imp.md', name: 'Rime Imp', ally: false, ac: 5, hp: 21, init: 1 };
  const derived = derivedOf({ beats: [gate, { ...hub, foes: [hubFoe] }] });
  const r = M.joinRows({ model, derived, state: here, fight: { groups: start.groups, rows: start.rows, thresholds: start.thresholds }, add: { group: 'b2.spot.a' }, idBase: 'j' });
  assert.deepEqual(r.groups, ['b2.spot.a']);
  assert.deepEqual(r.tick, [start.rows.find((x) => x.note === nim).id]);
  assert.deepEqual(r.rows.map((x) => x.note), ['Creatures/Imp.md']);
  // a beat's foes already in the fight (by key) are not made twice
  const again = M.joinRows({ model, derived, state: here, fight: { groups: start.groups, rows: start.rows.concat(r.rows), thresholds: [] }, add: { group: 'b2.spot.a' }, idBase: 'k' });
  assert.deepEqual(again.rows, []);
  // a beat: new thresholds only
  const withBeat = M.joinRows({ model, derived, state: here, fight: { groups: [], rows: [], thresholds: start.thresholds }, add: { beat: 'b1' }, idBase: 'm' });
  assert.deepEqual(withBeat.thresholds, []);
  assert.ok(withBeat.rows.find((x) => x.kind === 'lair'), 'a fight with no Lair row gets one');
});

test('join a note with no stats gives a row with no numbers', () => {
  const r = M.joinRows({ model, derived: derivedOf(), state: here, fight: { groups: ['b1'], rows: [], thresholds: [] }, add: { cast: 'NPCs/Plain.md' }, idBase: 'j' });
  assert.equal(r.rows.length, 1);
  assert.equal(r.rows[0].hp, null);
  assert.equal(r.rows[0].max, null);
  assert.equal(r.rows[0].ac, null);
  assert.equal(r.rows[0].name, 'Plain Person');
  assert.equal(r.rows[0].kind, 'foe');
  assert.deepEqual(r.rows[0].start, { hp: null, max: null, conds: [], exhaustion: 0, conc: false });
});

test('join: unknown cast and an empty add are refused, a pc not in the fight is made', () => {
  const f = { groups: ['b1'], rows: [], thresholds: [] };
  assert.ok(M.joinRows({ model, derived: derivedOf(), state: here, fight: f, add: { cast: 'Nobody.md' }, idBase: 'j' }).refused);
  assert.ok(M.joinRows({ model, derived: derivedOf(), state: here, fight: f, add: {}, idBase: 'j' }).refused);
  assert.equal(M.joinRows({ model, derived: derivedOf(), state: here, fight: f, add: { cast: nim }, idBase: 'j' }).rows[0].kind, 'pc');
});

// #897 k changed this on purpose: a "+ New" foe starts seen (a foe not added as hidden is not hidden), `addedNew`;
// `hidden` makes it unseen
test('add a typed name nobody has, by choosing New: blank seen foes numbered Name 1..N, or hidden ones', () => {
  const fight = { groups: ['b1'], rows: [], thresholds: [] };
  const a = M.joinRows({ model, derived: derivedOf(), state: here, fight, add: { name: 'Bouncer', count: 3 }, idBase: 'j1' });
  assert.equal(a.refused, null);
  assert.deepEqual(a.rows.map((r) => r.name), ['Bouncer 1', 'Bouncer 2', 'Bouncer 3']);
  for (const r of a.rows) {
    assert.equal(r.kind, 'foe');
    assert.equal(r.neutral, false);
    assert.equal(r.seen, true, 'a "+ New" row starts seen');
    assert.equal(r.addedNew, true);
    assert.equal(r.in, true);
    assert.equal(r.note, null, 'no note');
    assert.equal(r.hp, null);
    assert.equal(r.typed, false);
  }
  assert.equal(a.rows[0].group, 'b1');
  const one = M.joinRows({ model, derived: derivedOf(), state: here, fight, add: { name: '  Bouncer  ', count: 1 }, idBase: 'j2' });
  assert.deepEqual(one.rows.map((r) => r.name), ['Bouncer']);
  // a second add of the same name goes on from the highest number
  const more = M.joinRows({ model, derived: derivedOf(), state: here, fight: { ...fight, rows: a.rows }, add: { name: 'Bouncer', count: 2 }, idBase: 'j3' });
  assert.deepEqual(more.rows.map((r) => r.name), ['Bouncer 4', 'Bouncer 5']);
  assert.ok(M.joinRows({ model, derived: derivedOf(), state: here, fight, add: { name: '   ', count: 2 }, idBase: 'j4' }).refused);
  const hid = M.joinRows({ model, derived: derivedOf(), state: here, fight, add: { name: 'Lurker', count: 2, hidden: true }, idBase: 'j5' });
  assert.deepEqual(hid.rows.map((r) => [r.name, r.seen, r.addedNew]), [['Lurker 1', false, true], ['Lurker 2', false, true]]);
  assert.equal(typeof M.blankRow, 'function', 'blankRow is exported');
});

test('a cast name still adds the note', () => {
  const fight = { groups: ['b1'], rows: [], thresholds: [] };
  const a = M.joinRows({ model, derived: derivedOf(), state: here, fight, add: { cast: 'Creatures/Mephit.md', count: 2 }, idBase: 'j1' });
  assert.deepEqual(a.rows.map((r) => r.note), ['Creatures/Mephit.md', 'Creatures/Mephit.md']);
  assert.ok(a.rows.every((r) => r.hp === 7341), 'the note\'s numbers come with it');
});

test('near match comes first: Petr Goodwin finds Peter Goodwin, and New is last', () => {
  const cast = [
    { note: 'N/Anna Goodwin.md', name: 'Anna Goodwin', type: 'npc' },
    { note: 'N/Petra.md', name: 'Petra Vane', type: 'npc' },
    { note: 'N/Peter Goodwin.md', name: 'Peter Goodwin', type: 'npc' },
    { note: 'N/Zed.md', name: 'Zed', type: 'npc' },
  ];
  const RS = require('../lib/run-sheet/web/state');
  const c = M.addChoices(cast, 'Petr Goodwin', RS.castSearch);
  assert.equal(c[0].note, 'N/Peter Goodwin.md', 'within two edits is the top hit');
  assert.ok(c.some((x) => x.note === 'N/Anna Goodwin.md'), 'the same surname is offered too');
  assert.ok(c.findIndex((x) => x.note === 'N/Anna Goodwin.md') > 0, 'but after the near spelling');
  assert.equal(c.at(-1).isNew, true);
  assert.equal(c.at(-1).name, 'Petr Goodwin');
  assert.equal(c.at(-1).label, '+ New: Petr Goodwin (no note)');
  assert.equal(c.filter((x) => x.isNew).length, 1);
  // a plain prefix still finds, and a stranger gets New alone
  assert.equal(M.addChoices(cast, 'Pet', RS.castSearch)[0].note, 'N/Peter Goodwin.md');
  assert.deepEqual(M.addChoices(cast, 'Bouncer', RS.castSearch).map((x) => x.isNew), [true]);
  assert.deepEqual(M.addChoices(cast, '   ', RS.castSearch), []);
  // two letters are not "within two edits" of everything
  assert.ok(!M.addChoices(cast, 'Ze', RS.castSearch).slice(0, -1).some((x) => x.note === 'N/Anna Goodwin.md'));
});

// Task 9 fix round 1: Enter in Move them takes a known place only on a word-start hit or a near typo, never on a shared
// last word alone ("The Old Inn" is not The Salt Inn; "North Gate" is not The Gate). Such a place stays in the list.
test('enterChoice: a word-start hit or a near typo wins on Enter; a shared last word never does', () => {
  const RS = require('../lib/run-sheet/web/state');
  const places = [
    { note: 'L/The Salt Inn.md', name: 'The Salt Inn', type: 'location' },
    { note: 'L/The Gate.md', name: 'The Gate', type: 'location' },
    { note: 'L/Harbour District.md', name: 'Harbour District', type: 'location' },
  ];
  const at = (q) => { const c = M.enterChoice(places, q, RS.castSearch); return c && c.note; };
  assert.equal(at('salt'), 'L/The Salt Inn.md', 'a word start');
  assert.equal(at('harb'), 'L/Harbour District.md');
  assert.equal(at('The Slat Inn'), 'L/The Salt Inn.md', 'a near typo');
  assert.equal(at('gate'), 'L/The Gate.md');
  assert.equal(at('The Old Inn'), null, 'a shared last word is not enough');
  assert.equal(at('North Gate'), null);
  assert.equal(at('alt'), null, 'inside a word is not a word start');
  // fix round 2: several words from a word's start count, anywhere in the name
  const more = [places[0], { note: 'L/Old Harbour District.md', name: 'Old Harbour District', type: 'location' }];
  assert.equal(M.enterChoice(more, 'Harbour Dist', RS.castSearch).note, 'L/Old Harbour District.md');
  assert.equal(M.enterChoice(more, 'arbour Dist', RS.castSearch), null, 'not from inside a word');
  // the list still offers the last-word match for a click
  assert.ok(M.addChoices(places, 'The Old Inn', RS.castSearch).some((c) => c.note === 'L/The Salt Inn.md'));
  // CodeRabbit #895: spaces in a name are as the query's, so a doubled one still starts a word
  assert.equal(M.enterChoice([{ note: 'L/x.md', name: 'Old Harbour  District', type: 'location' }], 'Harbour District', RS.castSearch).note, 'L/x.md');
  // CodeRabbit #895: Enter takes only a place the list shows; one past its eight is never the move
  const gates = ['Lantern', 'Harbour', 'Chapel', 'Market', 'Bridge', 'Temple', 'Quillon', 'Castle', 'Old North']
    .map((n) => ({ note: `L/${n} Gate.md`, name: `${n} Gate`, type: 'location' }));
  assert.ok(!M.addChoices(gates, 'North Gate', RS.castSearch).some((c) => c.note === 'L/Old North Gate.md'), 'the list does not show it');
  assert.equal(M.enterChoice(gates, 'North Gate', RS.castSearch), null);
});

// #897 c: Enter never takes a note by words from the middle of an alias ("Security Guard" is not Toller Vance, whose
// alias is "Nova Nexus Security Guard"): the name's word starts, a near typo, or a whole alias only
test('enterChoice: an alias counts only whole, never by words from inside it', () => {
  const RS = require('../lib/run-sheet/web/state');
  const cast = [{ note: 'N/Toller Vance.md', name: 'Toller Vance', type: 'npc', aliases: ['Nova Nexus Security Guard'] }];
  const at = (q) => { const c = M.enterChoice(cast, q, RS.castSearch); return c && c.note; };
  assert.equal(at('Security Guard'), null);
  assert.equal(at('Nexus Security'), null);
  assert.equal(at('Nova Nexus'), null, 'an alias\'s start is not the whole alias');
  assert.equal(at('nova nexus security guard'), 'N/Toller Vance.md', 'a whole alias');
  assert.equal(at('Nova Nexus Securty Guard'), 'N/Toller Vance.md', 'a near typo of it');
  assert.equal(at('Toller'), 'N/Toller Vance.md', 'the name\'s start');
  assert.equal(at('Vance'), 'N/Toller Vance.md', 'a word start in the name (fix round 2)');
  // the list still offers him for a click
  assert.ok(M.addChoices(cast, 'Security Guard', RS.castSearch).some((c) => c.note === 'N/Toller Vance.md'));
});

test('placeRow: one insert at the sorted place, the rest never re-sorted', () => {
  const r = (id, ini, o) => row({ id, ini, ...o });
  const rows = [r('a', 20), r('b', 5), r('c', 12), r('d', null), r('e', null)];
  const at = (list, id, ini) => list.map((x) => (x.id === id ? { ...x, ini } : x));
  const out = M.placeRow(at(rows, 'e', 15), 'e');
  assert.deepEqual(out.map((x) => x.id), ['a', 'e', 'b', 'c', 'd'], 'e goes above the first row it beats; b and c keep their odd order');
  assert.equal(out.find((x) => x.id === 'e').ini, 15);
  const tie = M.placeRow([r('a', 10), r('b', 10), r('c', 10)], 'c');
  assert.deepEqual(tie.map((x) => x.id), ['a', 'b', 'c'], 'a tie goes after the ones already there');
  assert.deepEqual(M.placeRow(rows, 'nope'), rows);
});

test('pure: nothing here reads a clock, a die or the page', () => {
  const src = require('node:fs').readFileSync(require.resolve('../lib/run-sheet/web/fight-math'), 'utf8');
  for (const bad of ['Math.random', 'Date.now', 'new Date', 'randomInt', 'getRandomValues', 'document.', 'fetch(']) assert.ok(!src.includes(bad), bad);
  assert.equal(M.EXHAUSTION_MAX, 6);
  assert.ok(M.DND_STATUSES.includes('Prone') && !M.DND_STATUSES.includes('Exhaustion') && !M.DND_STATUSES.includes('Bloodied'));
});

test('an N HP or less line lights for the foe it names, else the biggest (Review L4)', () => {
  const ogre = { key: 'b1.foe.ogre', note: 'Creatures/Ogre.md', name: 'Ogre', ally: false, ac: 11, hp: 70, init: 0 };
  const dragon = { key: 'b1.foe.dragon', note: 'Creatures/Dragon.md', name: 'White Dragon', ally: false, ac: 17, hp: 200, init: 0 };
  const run = (text) => M.rowsForFight({ model, derived: derivedOf({ beats: [{ ...gate, foes: [ogre, dragon], ifs: [], points: [{ key: 'b1.pt.x', text }] }, hub] }), state: here, beatKey: 'b1', idBase: 'a' }).thresholds[0].foes;
  assert.deepEqual(run('60 HP or less: it flees'), ['Creatures/Dragon.md'], 'names none: the biggest only, never the ogre');
  assert.deepEqual(run('The Ogre at 60 HP or less: it flees'), ['Creatures/Ogre.md']);
  assert.deepEqual(run('The Ogre at 90 HP or less: it flees'), ['Creatures/Dragon.md'], 'a named foe whose max is under the line cannot cross it');
});

test('people an arrivals cue names join benched (proof M1)', () => {
  const b = { ...gate, arrivals: [{ key: 'b1.arrive.a', when: 'Arriving, start of round 3', text: 'Venn and an imp', people: ['NPCs/Venn.md', 'Creatures/Imp.md'] }] };
  const r = M.rowsForFight({ model, derived: derivedOf({ beats: [b, hub] }), state: here, beatKey: 'b1', idBase: 'a' });
  assert.equal(r.rows.find((x) => x.note === 'NPCs/Venn.md').in, false);
  assert.equal(r.rows.find((x) => x.note === 'Creatures/Imp.md').in, false);
  assert.equal(r.rows.find((x) => x.note === 'Creatures/Wyrm.md').in, true);
});

test('the fight\'s groups hold every ticked PC (proof M2)', () => {
  const apart = { ...here, positions: { [kael]: { beat: 'b2', spot: 'b2.spot.a' }, [nim]: { beat: 'b2', spot: 'b2.spot.b' } } };
  const r = M.rowsForFight({ model, derived: derivedOf(), state: apart, beatKey: 'b1', idBase: 'a' });
  assert.ok(r.rows.filter((x) => x.kind === 'pc').every((x) => x.in), 'no PC at the beat: all ticked');
  assert.deepEqual(r.groups, ['b2.spot.a', 'b2.spot.b']);
  // a PC ticked in later brings the group he stands in
  const fight = { groups: ['b1'], rows: [{ kind: 'pc', note: kael, in: true }, { kind: 'pc', note: nim, in: false }] };
  const gs = [{ key: 'b1', pcs: [] }, { key: 'b2.spot.a', pcs: [kael] }, { key: 'b2.spot.b', pcs: [nim] }];
  assert.deepEqual(M.fightGroupKeys(fight, gs), ['b1', 'b2.spot.a']);
  assert.deepEqual(M.fightGroupKeys(null, gs), []);
});

test('a foe already seen when it joins takes no unseen number', () => {
  const word = () => 'a mephit';
  const rows = [row({ id: 'm0', seen: true }), row({ id: 'm1' }), row({ id: 'm2' })];
  const n = M.unseenNumbers(rows, word);
  assert.equal(n.has('m0'), false);
  assert.equal(n.get('m1'), 1);
  assert.equal(n.get('m2'), 2);
});

// ---- plan 6a Task 5: sides ----

test('the switch\'s sides are foe, neutral, ally, ally last; a row\'s side is its kind and neutral flag', () => {
  assert.deepEqual(M.SIDES, ['foe', 'neutral', 'ally']);
  assert.equal(M.nextSide, undefined, 'no cycle');
  assert.equal(M.sideOfRow(row({ kind: 'foe' })), 'foe');
  assert.equal(M.sideOfRow(row({ kind: 'foe', neutral: true })), 'neutral');
  assert.equal(M.sideOfRow(row({ kind: 'ally' })), 'ally');
  assert.equal(M.sideOfRow(row({ kind: 'pc' })), null);
  assert.equal(M.sideOfRow(row({ kind: 'lair' })), null);
});

// final review O9: one side chain, for the rows a fight starts, Who's here and the players' screen
test('noteSide: tonight\'s side, then a carried one, then the reader\'s; a stored word that is no side is passed over', () => {
  const N = 'NPCs/A.md';
  assert.deepEqual(M.noteSide({ [N]: 'neutral' }, { [N]: 'ally' }, N, true), { side: 'neutral', set: true });
  assert.deepEqual(M.noteSide({}, { [N]: 'ally' }, N, false), { side: 'ally', set: true });
  assert.deepEqual(M.noteSide({ [N]: 'friend' }, { [N]: 'foe' }, N, true), { side: 'foe', set: true });
  assert.deepEqual(M.noteSide(null, undefined, N, true), { side: 'ally', set: false });
  assert.deepEqual(M.noteSide({}, {}, N, false), { side: 'foe', set: false });
  assert.deepEqual(M.noteSide({}, {}, 'toString', false), { side: 'foe', set: false }, 'an inherited key is no side');
  // the three users agree: a fight row, Who's here, and the players' view
  const src = (f) => require('node:fs').readFileSync(require('node:path').join(__dirname, '..', 'lib', 'run-sheet', ...f), 'utf8');
  assert.match(src(['web', 'state.js']), /FM\.noteSide\(/);
  assert.match(src(['players.js']), /FM\.noteSide\(/);
  assert.match(src(['web', 'fight-math.js']), /const n = noteSide\(ctx\.sides, ctx\.sidesCarried/);
});

test('actingRow skips a neutral', () => {
  const rows = [row({ id: 'pc1', kind: 'pc' }), row({ id: 'n1', neutral: true }), row({ id: 'f1' })];
  assert.deepEqual(M.actingRow({ rows, turn: null, lastFoe: null }, null), { row: rows[2], why: 'first-foe' });
  assert.deepEqual(M.actingRow({ rows, turn: 'pc1', lastFoe: null }, null), { row: rows[2], why: 'next-foe' });
  const onlyNeutral = [row({ id: 'pc1', kind: 'pc' }), row({ id: 'n1', neutral: true })];
  assert.deepEqual(M.actingRow({ rows: onlyNeutral, turn: 'pc1', lastFoe: null }, null), { row: null, why: null });
  assert.deepEqual(M.actingRow({ rows: onlyNeutral, turn: null, lastFoe: null }, null), { row: null, why: null });
  // the neutral's own turn still shows its own panel
  assert.deepEqual(M.actingRow({ rows, turn: 'n1', lastFoe: null }, null), { row: rows[1], why: 'acting' });
});

test('the starting side: the side set tonight, then the one carried, then the reader\'s', () => {
  const by = (r, note) => r.rows.find((x) => x.note === note);
  const r = M.rowsForFight({ model: { ...model, sidesCarried: { 'NPCs/Gilt.md': 'neutral', 'Creatures/Imp.md': 'ally' } },
    derived: derivedOf(), state: { ...here, sides: { 'NPCs/Gilt.md': 'ally', 'NPCs/Venn.md': 'foe' } }, beatKey: 'b1', idBase: 'a' });
  assert.deepEqual([by(r, 'NPCs/Gilt.md').kind, by(r, 'NPCs/Gilt.md').neutral, by(r, 'NPCs/Gilt.md').sideFrom], ['ally', false, 'you set it'], 'tonight wins over the carried side');
  assert.deepEqual([by(r, 'Creatures/Imp.md').kind, by(r, 'Creatures/Imp.md').sideFrom], ['ally', 'you set it'], 'a carried side');
  assert.deepEqual([by(r, 'NPCs/Venn.md').kind, by(r, 'NPCs/Venn.md').neutral], ['foe', false], 'a reader-ally set to foe');
  assert.equal(by(r, 'Creatures/Wyrm.md').kind, 'foe', 'nothing set: the reader\'s side');
  // a side set by the GM is the GM's word: an ally from it starts seen
  assert.equal(by(r, 'NPCs/Gilt.md').seen, true);
  assert.equal(by(r, 'Creatures/Imp.md').seen, true);
  assert.equal(by(r, 'NPCs/Venn.md').seen, false, 'a reader-ally set to foe starts as a foe does');
  const n = M.rowsForFight({ model, derived: derivedOf(), state: { ...here, sides: { 'NPCs/Gilt.md': 'neutral' } }, beatKey: 'b1', idBase: 'a' });
  assert.deepEqual([by(n, 'NPCs/Gilt.md').kind, by(n, 'NPCs/Gilt.md').neutral, by(n, 'NPCs/Gilt.md').seen], ['foe', true, false]);
  // a value that is no side is passed over
  const odd = M.rowsForFight({ model: { ...model, sidesCarried: { 'NPCs/Gilt.md': 'friend' } }, derived: derivedOf(), state: { ...here, sides: { 'NPCs/Venn.md': 7 } }, beatKey: 'b1', idBase: 'a' });
  assert.equal(by(odd, 'NPCs/Gilt.md').kind, 'foe');
  assert.equal(by(odd, 'NPCs/Venn.md').kind, 'ally');
});

test('seenFrom starts a row seen, and the row carries it', () => {
  const r = M.rowsForFight({ model: { ...model, seenFrom: { 'Creatures/Wyrm.md': 'on the player site' } }, derived: derivedOf(), state: here, beatKey: 'b1', idBase: 'a' });
  const w = r.rows.find((x) => x.note === 'Creatures/Wyrm.md');
  assert.equal(w.seen, true);
  assert.equal(w.seenFrom, 'on the player site');
  assert.equal(r.rows.find((x) => x.note === 'Creatures/Imp.md').seen, false);
  assert.equal(r.rows.find((x) => x.note === 'Creatures/Imp.md').seenFrom, null);
});

test('an inferred ally starts unseen; one from the GM\'s own words starts seen', () => {
  const ally = (allyBy) => ({ ...venn, allyBy, allyFrom: `why: ${allyBy}` });
  const run = (allyBy, extra = {}) => {
    const g = { ...gate, foes: [ally(allyBy)] };
    const r = M.rowsForFight({ model: { ...model, ...extra }, derived: derivedOf({ beats: [g, hub] }), state: here, beatKey: 'b1', idBase: 'a' });
    return r.rows.find((x) => x.note === 'NPCs/Venn.md');
  };
  for (const by of ['relationships', 'affiliation', 'quickRef']) {
    const v = run(by);
    assert.deepEqual([v.kind, v.seen], ['ally', false], by);
    assert.equal(v.sideFrom, `why: ${by}`);
    assert.equal(v.word, '', 'an unseen ally keeps a word for its label (the fixture has no withheld word)');
    assert.equal(run(by, { seenFrom: { 'NPCs/Venn.md': 'named in Session 2' } }).seen, true, `${by} with seenFrom`);
  }
  for (const by of ['plan', 'stats']) assert.equal(run(by).seen, true, by);
  assert.equal(run('nonsense').seen, false, 'an allyBy the sheet does not know is not the GM\'s word');
});

// plan 6a fix round 1 / review M3, M4
test('a copy switched to ally still counts towards its word; an unseen ally is numbered', () => {
  const word = () => 'a mephit';
  const rows = [row({ id: 'm1', kind: 'ally', seen: true, unseenN: 1 }), row({ id: 'm2', unseenN: 2 })];
  assert.equal(M.unseenLabels(rows, word).get('m2'), 'Mephit 2');
  const n = M.unseenNumbers([row({ id: 'a', kind: 'ally', seen: false }), row({ id: 'f' })], word);
  assert.deepEqual([n.get('a'), n.get('f')], [1, 2]);
  assert.equal(M.unseenNumbers([row({ id: 'a', kind: 'ally', seen: true })], word).has('a'), false, 'a seen ally takes none');
});

// ---- plan 6a Task 7: Fight here at any place ----
{
  const path = require('node:path');
  const { readRunSheet } = require('../lib/run-sheet/read');
  const RS = require('../lib/run-sheet/web/state');
  const { forPlayers } = require('../lib/run-sheet/players');
  const FIX = path.join(__dirname, 'fixtures', 'run-sheet-app');
  const ADA = 'Characters/PCs/Ada Moss.md';
  const BEN = 'Characters/PCs/Ben Hart.md';
  const ASH = 'Characters/NPCs/Brother Ash.md';
  const FEN = 'Characters/NPCs/Sister Fen.md';
  const WOLF = 'Creatures/Frost Wolf.md';
  const STALKER = 'Creatures/Hollow Stalker.md';
  const YARD = 'Locations/The Chapel Yard.md';
  const base = readRunSheet(FIX, 'Chapters/Chapter 1/Sessions/Session 02/Session 02 - The Test - Plan.md', { party: [ADA, BEN] });
  const placeModel = () => { const m = JSON.parse(JSON.stringify(base)); m.placePeople = { ...m.placePeople, [YARD]: [ASH, FEN, WOLF, STALKER] }; return m; };
  let n = 0;
  const go = (s, a) => RS.reduce(s, { id: `pf-${++n}`, ...a }, new Date(Date.parse('2026-11-20T19:00:00Z') + n * 60000).toISOString());
  const to = (b) => ({ beat: b.key, spot: null, title: b.title });
  const atYard = (m, s) => go(s, { type: 'improvise', key: m.placeKeys[YARD], title: 'The Chapel Yard', place: YARD });

  test('a place beat\'s who comes from its people: NPCs benched, creatures ticked; no Points, no If-they', () => {
    const m = placeModel();
    const s = atYard(m, RS.emptyState({}));
    const b = RS.derive(m, s).beats.find((x) => x.key === m.placeKeys[YARD]);
    assert.deepEqual(b.who.map((w) => w.note), [ASH, FEN, WOLF, STALKER]);
    assert.deepEqual([b.points, b.ifs], [[], []]);
    const built = M.rowsForFight({ model: m, derived: RS.derive(m, s), state: s, beatKey: b.key, idBase: 'f1' });
    const rowOf = (note) => built.rows.find((r) => r.note === note);
    assert.deepEqual([ASH, FEN, WOLF, STALKER].map((x) => rowOf(x).in), [false, false, true, true]);
  });

  test('a place beat\'s statless person gets a blank row', () => {
    const m = placeModel();
    const s = atYard(m, RS.emptyState({}));
    const built = M.rowsForFight({ model: m, derived: RS.derive(m, s), state: s, beatKey: m.placeKeys[YARD], idBase: 'f2' });
    for (const [note, name] of [[FEN, 'Sister Fen'], [STALKER, 'Hollow Stalker']]) {
      const r = built.rows.find((x) => x.note === note);
      assert.ok(r, `${name} has a row`);
      assert.equal(r.name, name);
      assert.deepEqual([r.hp, r.max, r.ac], [null, null, null], 'blank: no numbers to fill in');
      assert.equal(M.sideOfRow(r), 'foe', 'its side as the reader starts it');
      assert.equal(r.seen, false, 'never seen by hand');
      assert.equal(r.word, base.withheldWords.person, 'it keeps an unseen word like any row');
      assert.ok(r.foeKey && !r.foeKey.startsWith('cast.'), 'keyed under the place beat');
    }
    // a statless person the GM set to ally starts as one, seen: the same starting rules as every row
    const s2 = { ...s, sides: { [FEN]: 'ally' } };
    const fen = M.rowsForFight({ model: m, derived: RS.derive(m, s2), state: s2, beatKey: m.placeKeys[YARD], idBase: 'f3' }).rows.find((x) => x.note === FEN);
    assert.deepEqual([fen.kind, fen.seen, fen.sideFrom], ['ally', true, 'you set it']);
    // a Plan beat's statless people get no row unless the beat can fight (S6-D7 changed 5b's "never": a fight beat's
    // statless single NPC is a benched blank row, see 'a fight beat gives blank rows')
    const plan = M.rowsForFight({ model: m, derived: RS.derive(m, s), state: s, beatKey: base.beats[0].key, idBase: 'f4' });
    assert.ok(!plan.rows.some((r) => r.note === FEN));
  });

  // Changed on purpose by final review P4.7: with nobody at the place, the fight is the place's (its groups are the
  // place alone), so the GM reads it by the place and the focused group is offered on Add; no panel shows the order
  // until a group is added.
  test('Fight here at an empty place with a split party ticks nobody, and the fight is the place\'s', () => {
    const m = placeModel();
    const [GATE, TOWER] = m.beats;
    let s = go(RS.emptyState({}), { type: 'move', pc: ADA, to: to(GATE) });
    s = go(s, { type: 'move', pc: BEN, to: to(TOWER) });
    s = atYard(m, s);
    const key = m.placeKeys[YARD];
    const built = M.rowsForFight({ model: m, derived: RS.derive(m, s), state: s, beatKey: key, idBase: 'f5' });
    assert.deepEqual(built.rows.filter((r) => r.kind === 'pc').map((r) => r.in), [false, false], 'no PC stands there: nobody is ticked');
    assert.deepEqual(built.groups, [key]);
    s = RS.reduce(s, { id: 'f5', type: 'fightStart', beat: key, title: 'The Chapel Yard', groups: built.groups, rows: built.rows, thresholds: built.thresholds }, '2026-11-20T21:00:00Z');
    const v = forPlayers(m, s, { withheldWords: m.withheldWords, picId: () => '0'.repeat(20) });
    assert.equal(v.panels.length, 2);
    assert.deepEqual(v.panels.map((p) => p.order), [null, null], 'no group is in the fight yet');
    assert.deepEqual(M.fightGroupKeys(s.fight, require('../lib/run-sheet/web/show').groupsOf(m, s)), [key], 'the fight is the place\'s');
    // a PC who stands at the place is ticked, and only they
    const s2 = go(s, { type: 'move', pc: BEN, to: { beat: key, spot: null, title: 'The Chapel Yard' } });
    const b2 = M.rowsForFight({ model: m, derived: RS.derive(m, s2), state: { ...s2, fight: null }, beatKey: key, groups: [GATE.key], idBase: 'f6' });
    assert.deepEqual(b2.rows.filter((r) => r.kind === 'pc').map((r) => [r.note, r.in]), [[ADA, false], [BEN, true]]);
    assert.deepEqual(b2.groups, [key]);
  });

  // final review O2: Fight here takes the beat where a PC of the focused group stands; P4.7: with nobody there, nobody
  test('Fight here on a Plan place: the beat the group stands at, else the first unvisited with nobody ticked', () => {
    const m = placeModel();
    const GATE_NOTE = 'Locations/The Gate.md';
    const [GATE, TOWER, , GATE2] = m.beats;
    let s = go(RS.emptyState({}), { type: 'move', pc: ADA, to: to(GATE) });
    s = go(s, { type: 'move', pc: BEN, to: to(GATE) });
    assert.equal(RS.planTarget(m, s, GATE_NOTE).beat, GATE2.key, 'Move them still goes to the first unvisited');
    const t = RS.planTarget(m, s, GATE_NOTE, [ADA, BEN]);
    assert.equal(t.beat, GATE.key, 'Fight here: where Ada stands');
    const b = M.rowsForFight({ model: m, derived: RS.derive(m, s), state: s, beatKey: t.beat, at: t.spot || t.beat, idBase: 'o2' });
    assert.deepEqual(b.rows.filter((r) => r.kind === 'pc').map((r) => r.in), [true, true]);
    assert.deepEqual(b.rows.filter((r) => r.kind !== 'pc' && r.kind !== 'lair').map((r) => r.name).sort(), ['Brother Ash', 'Frost Wolf', 'Frost Wolf', 'Frost Wolf', 'Lucan Grey']);
    // the party at the Bell Tower: nobody stands at The Gate
    s = go(s, { type: 'move', pc: ADA, to: to(TOWER) });
    s = go(s, { type: 'move', pc: BEN, to: to(TOWER) });
    const t2 = RS.planTarget(m, s, GATE_NOTE, [ADA, BEN]);
    assert.equal(t2.beat, GATE2.key);
    const b2 = M.rowsForFight({ model: m, derived: RS.derive(m, s), state: s, beatKey: t2.beat, at: t2.spot || t2.beat, idBase: 'o2b' });
    assert.deepEqual(b2.rows.filter((r) => r.kind === 'pc').map((r) => r.in), [false, false], 'nobody is ticked');
    assert.deepEqual(b2.groups, [GATE2.key], 'the fight is the place\'s');
    // the same beat's own Fight (no `at`) still ticks everyone (proof M2)
    const b3 = M.rowsForFight({ model: m, derived: RS.derive(m, s), state: s, beatKey: GATE2.key, idBase: 'o2c' });
    assert.deepEqual(b3.rows.filter((r) => r.kind === 'pc').map((r) => r.in), [true, true]);
  });

  test('"club" finds The Club', () => {
    const places = [
      { note: 'L/The Club.md', name: 'The Club', type: 'location' },
      { note: 'L/Clubhouse Row.md', name: 'Clubhouse Row', type: 'location' },
      { note: 'L/The Docks.md', name: 'The Docks', type: 'location' },
    ];
    const newPlace = (t) => `+ New place: ${t}`;
    for (const typed of ['club', 'Club', 'the club', 'THE CLUB']) {
      const c = M.addChoices(places, typed, RS.castSearch, 8, newPlace);
      assert.equal(c[0].note, 'L/The Club.md', `${typed}: The Club first`);
      assert.equal(c.at(-1).isNew, true);
      assert.equal(c.at(-1).label, `+ New place: ${typed}`, 'a new place is always the explicit last choice');
    }
    assert.equal(M.sameName('club', 'The Club'), true);
    assert.equal(M.sameName('The  club ', 'the Club'), true);
    assert.equal(M.sameName('Clubs', 'The Club'), false);
    assert.equal(M.sameName('Theatre', 'atre'), false, 'only a whole leading "the"');
    // a near spelling is offered before the new place, never made silently
    assert.equal(M.addChoices(places, 'the dcks', RS.castSearch, 8, newPlace)[0].note, 'L/The Docks.md');
  });
}

test('a foe whose block says it starts hurt (hpStart) starts there; a carried or last-fight figure wins', () => {
  const hurt = { ...imp, hpStart: 7 };
  const ally = { ...venn, hpStart: 5, hpNow: 12 };
  const npc = { ...gilt, hpStart: 9 };
  const beat = { ...gate, foes: [hurt, ally, npc], points: [], ifs: [] };
  const lastFight = (hp, max) => ({ ...here, fights: [{ id: 'old', ended: true, rows: [{ note: 'NPCs/Gilt.md', kind: 'foe', copy: 1, hp, max, conds: [] }] }] });
  const rows = (state) => M.rowsForFight({ model, derived: derivedOf({ beats: [beat, hub] }), state, beatKey: 'b1', idBase: 'a' }).rows;
  const by = (rs, note) => rs.find((x) => x.note === note);
  const r = rows(here);
  assert.deepEqual([by(r, 'Creatures/Imp.md').hp, by(r, 'Creatures/Imp.md').max], [7, 21], 'starts at its block\'s figure, max the block\'s');
  assert.equal(by(r, 'NPCs/Venn.md').hp, 12, 'the ally\'s carried figure wins');
  assert.equal(by(r, 'NPCs/Gilt.md').hp, 9, 'no last fight: the block\'s start');
  const noStart = M.rowsForFight({ model, derived: derivedOf(), state: here, beatKey: 'b1', idBase: 'a' }).rows;
  assert.equal(by(noStart, 'Creatures/Imp.md').hp, 21, 'no hpStart: full, as before');
  const last = by(rows(lastFight(4, 40)), 'NPCs/Gilt.md');
  assert.deepEqual([last.hp, last.max], [4, 40], 'an NPC with a last-fight row starts at its hp, max from the row, not hpStart');
});

test('hpStart is held to the block\'s HP when it has one, and taken as written when it has none', () => {
  const start = (foe) => {
    const beat = { ...gate, foes: [foe], points: [], ifs: [] };
    return M.rowsForFight({ model, derived: derivedOf({ beats: [beat, hub] }), state: here, beatKey: 'b1', idBase: 'a' }).rows.find((x) => x.note === foe.note);
  };
  const over = start({ ...imp, hp: 10, hpStart: 12 });
  assert.deepEqual([over.hp, over.max], [10, 10], 'HP 10 (currently 12) starts at 10');
  const open = start({ ...imp, hp: null, hpStart: 12 });
  assert.deepEqual([open.hp, open.max], [12, null], 'no HP figure: unclamped');
});

// ---- fight maths by system (step 6b Task 6) ----

const { systemFor } = require('../lib/run-sheet/systems');
const COC = systemFor('coc-7e').describe().fight;
const GURPS = systemFor('gurps-4e').describe().fight;

test('parseEntry by system', () => {
  assert.deepEqual(M.parseEntry('m-4', COC), { pool: 'mp', kind: 'damage', n: 4 });
  assert.deepEqual(M.parseEntry('M+2', COC), { pool: 'mp', kind: 'heal', n: 2 });
  assert.deepEqual(M.parseEntry('s-6', COC), { pool: 'san', kind: 'damage', n: 6 });
  assert.deepEqual(M.parseEntry('s+1', COC), { pool: 'san', kind: 'heal', n: 1 });
  assert.deepEqual(M.parseEntry('-7', COC), { pool: 'hp', kind: 'damage', n: 7 });
  assert.deepEqual(M.parseEntry('7', GURPS), { pool: 'hp', kind: 'damage', n: 7 });
  assert.deepEqual(M.parseEntry('+3', GURPS), { pool: 'hp', kind: 'heal', n: 3 });
  assert.deepEqual(M.parseEntry('f-8', GURPS), { pool: 'fp', kind: 'damage', n: 8 });
  assert.deepEqual(M.parseEntry('f+2', GURPS), { pool: 'fp', kind: 'heal', n: 2 });
  // a prefix the system lacks is invalid
  for (const bad of ['t5', 'f-8', 'e-3']) assert.equal(M.parseEntry(bad, COC), null, bad);
  for (const bad of ['t5', 'm-4', 's-6']) assert.equal(M.parseEntry(bad, GURPS), null, bad);
  // Task 10 (on purpose): e-3 is GURPS's Energy Reserve
  assert.deepEqual(M.parseEntry('e-3', GURPS), { pool: 'er', kind: 'damage', n: 3 });
  assert.deepEqual(M.parseEntry('e+2', GURPS), { pool: 'er', kind: 'heal', n: 2 });
  for (const bad of ['m-4', 's-6', 'f-8']) assert.equal(M.parseEntry(bad), null, `${bad} in D&D`);
  assert.deepEqual(M.parseEntry('t5'), { pool: 'temp', kind: 'temp', n: 5 });
  const both = { ...GURPS, pools: GURPS.pools.concat(COC.pools) };
  for (const bad of ['m', 'm-', 'mm-4', 'f--8', 'f-1.5', 'f-10000', 'fm-2']) assert.equal(M.parseEntry(bad, both), null, bad);
  // a bare figure after a pool's letter is a loss, as a bare number is damage
  assert.deepEqual(M.parseEntry('f8', GURPS), { pool: 'fp', kind: 'damage', n: 8 });
});

test('afterDamage: a missing floor is 0; only an explicit null floor lets HP go below 0', () => {
  assert.deepEqual(M.afterDamage({ hp: 3, temp: 0 }, 10, {}), { hp: 0, temp: 0 });
  assert.deepEqual(M.afterDamage({ hp: 3, temp: 0 }, 10, { hpFloor: null }), { hp: -7, temp: 0 });
  assert.deepEqual(M.afterDamage({ hp: 3, temp: 0 }, 10, COC), { hp: 0, temp: 0 });
  assert.deepEqual(M.afterDamage({ hp: 3, temp: 0 }, 10, GURPS), { hp: -7, temp: 0 });
});

test('sort: GURPS ties by DX then PCs; CoC ties by the higher combat skill, then PCs; blanks last; D&D unchanged', () => {
  const ids = (rows, rules) => M.sortRows(rows, rules).map((r) => r.id);
  const g = [
    row({ id: 'blank', ini: null, dx: 15 }),
    row({ id: 'slow', ini: 5, dx: 10 }),
    row({ id: 'foeDx11', ini: 5.5, dx: 11 }),
    row({ id: 'pcDx11', kind: 'pc', ini: 5.5, dx: 11 }),
    row({ id: 'foeDx13', ini: 5.5, dx: 13 }),
    row({ id: 'fast', ini: 6.25, dx: 9 }),
    row({ id: 'off', in: false, ini: 9 }),
  ];
  assert.deepEqual(ids(g, GURPS), ['fast', 'foeDx13', 'pcDx11', 'foeDx11', 'slow', 'blank', 'off']);
  // fix round 1 changed this on purpose (coordinator's ruling): the combat skill or DX decides a tie only when both
  // rows have it; when either lacks it the tie goes to PCs first, so a PC with no figures never loses every tie
  const pcNoDx = [row({ id: 'foeDx14', ini: 5.5, dx: 14 }), row({ id: 'pcNoDx', kind: 'pc', ini: 5.5 })];
  assert.deepEqual(ids(pcNoDx, GURPS), ['pcNoDx', 'foeDx14']);
  const c = [
    row({ id: 'fighter', ini: 60, fighting: 55, firearms: 20 }),
    row({ id: 'gunman', ini: 60, fighting: 25, firearms: 70 }),
    // a PC takes its highest specialisation
    row({ id: 'pcSpec', kind: 'pc', ini: 60, fighting: { Brawl: 40, Sword: 65 }, firearms: { Handgun: 30 } }),
    row({ id: 'foeFig', ini: 50, fighting: 80 }),
    row({ id: 'pcNone', kind: 'pc', ini: 50 }),
    row({ id: 'foeA', ini: 40 }),
    row({ id: 'foeB', ini: 40, fighting: 30 }),
    row({ id: 'blank', ini: null, fighting: 90 }),
    row({ id: 'quick', ini: 75 }),
  ];
  assert.deepEqual(ids(c, COC), ['quick', 'gunman', 'pcSpec', 'fighter', 'pcNone', 'foeFig', 'foeA', 'foeB', 'blank']);
  // the combat skill is worked out on read: a figure typed since counts
  const typed = c.map((r) => (r.id === 'pcNone' ? { ...r, fighting: 70 } : r));
  assert.deepEqual(ids(typed, COC).slice(4, 6), ['foeFig', 'pcNone']);
  // D&D: the modifier, then PCs, as before; DX and combat skills mean nothing
  const d = [row({ id: 'a', ini: 12, mod: 1, dx: 18 }), row({ id: 'b', ini: 12, mod: 3 }), row({ id: 'p', kind: 'pc', ini: 12, mod: 1, fighting: 99 })];
  assert.deepEqual(ids(d), ['b', 'p', 'a']);
  assert.deepEqual(ids(d, M.DND_FIGHT_RULES), ['b', 'p', 'a']);
});

test('marksOf: Reeling and 0 or less as chips; the deepest negative line passed', () => {
  const at = (hp, max = 12) => M.marksOf({ hp, max }, GURPS);
  assert.deepEqual(at(12), { chips: [], deepest: null });
  assert.deepEqual(at(4).chips, [], 'exactly a third is not yet Reeling (B419)');
  assert.deepEqual(at(3).chips, ['Reeling']);
  assert.deepEqual(at(0).chips, ['Reeling', '0 or less']);
  assert.deepEqual(at(-11).deepest, null);
  assert.equal(at(-12).deepest.times, 1);
  assert.equal(at(-30).deepest.times, 2);
  const dead = at(-65);
  assert.equal(dead.deepest.times, 5);
  assert.equal(dead.deepest.name, '−5×HP');
  assert.deepEqual(dead.chips, ['Reeling', '0 or less']);
  // a row with no max still knows 0 or less; nothing for D&D or CoC
  assert.deepEqual(M.marksOf({ hp: -2, max: null }, GURPS), { chips: ['0 or less'], deepest: null });
  assert.deepEqual(M.marksOf({ hp: -2, max: 12 }), { chips: [], deepest: null });
  assert.deepEqual(M.marksOf({ hp: 0, max: 12 }, COC), { chips: [], deepest: null });
  assert.ok(GURPS.marks.every((m) => typeof m.name === 'string' && m.name.length <= 12), 'names and numbers only');
});

test('Reeling is not in the GURPS status list', () => {
  const d = systemFor('gurps-4e').describe();
  assert.deepEqual(d.statuses, ['Stunned', 'Prone', 'Kneeling', 'Unconscious', 'Mortal wound']);
  assert.ok(!d.statuses.includes('Reeling') && !d.statuses.includes('Shock'));
  assert.deepEqual(systemFor('coc-7e').describe().statuses, ['Major wound', 'Prone', 'Unconscious', 'Dying', 'Temporary insanity', 'Indefinite insanity']);
});

test('Tired at a third of FP', () => {
  assert.equal(M.tiredOf({ fp: 4, fpMax: 12 }, GURPS), false, 'exactly a third is not yet Tired (B426)');
  assert.equal(M.tiredOf({ fp: 3, fpMax: 12 }, GURPS), true);
  assert.equal(M.tiredOf({ fp: -3, fpMax: 12 }, GURPS), true);
  assert.equal(M.tiredOf({ fp: null, fpMax: 12 }, GURPS), false);
  assert.equal(M.tiredOf({ fp: 1, fpMax: 12 }), false, 'D&D has none');
  assert.equal(M.tiredOf({ fp: 1, fpMax: 12 }, COC), false);
});

test('the rows take the system\'s fields: initiative from DEX or Speed, the pools, the readers\' names mapped', () => {
  const build = (rules, pc, foe) => {
    const model = { rules: { fight: rules }, pcs: [pc], cast: [], beats: [{ key: 'b1', title: 'B', foes: [foe] }] };
    return M.rowsForFight({ model, derived: { beats: model.beats, vitals: [] }, state: {}, beatKey: 'b1', idBase: 'x' }).rows;
  };
  const [kev, bouncer] = build(GURPS,
    { note: 'P/Kev.md', name: 'Kev', hpNow: 10, hpMax: 12, fpNow: 9, fpMax: 11, speed: 5.25, dx: 11, ht: 10 },
    { key: 'b1.f1', note: 'N/Bouncer.md', name: 'Bouncer', hp: 12, hpStart: 10, init: 5.5, fp: 11, fpMax: 11, fpStart: 7, speed: 5.5, dx: 12, st: 12, ht: 10, dodge: 8, dr: '1', from: { fp: 'from HT' } });
  assert.deepEqual([kev.ini, kev.mod, kev.hp, kev.max, kev.fp, kev.fpMax, kev.speed, kev.dx, kev.ht], [5.25, 0, 10, 12, 9, 11, 5.25, 11, 10]);
  assert.deepEqual([bouncer.ini, bouncer.mod, bouncer.hp, bouncer.max, bouncer.fp, bouncer.fpMax, bouncer.speed, bouncer.dx, bouncer.st, bouncer.ht, bouncer.dodge, bouncer.dr],
    [5.5, 0, 10, 12, 7, 11, 5.5, 12, 12, 10, 8, '1']);
  assert.deepEqual(bouncer.from, { fp: 'from HT' });
  assert.deepEqual(bouncer.typedKeys, {});
  assert.deepEqual(bouncer.marks, []);
  const [ann, cultist] = build(COC,
    { note: 'P/Ann.md', name: 'Ann', hpNow: 9, hpMax: 11, mpNow: 10, mpMax: 12, sanNow: 55, sanMax: 60, luck: 45, dex: 70 },
    { key: 'b1.f1', note: 'N/Cultist.md', name: 'Cultist', hp: 12, init: 50, mp: 9, mpMax: 9, san: 40, sanMax: 40, dex: 50, armour: 'none', from: {} });
  assert.deepEqual([ann.ini, ann.hp, ann.max, ann.mp, ann.mpMax, ann.san, ann.sanMax, ann.luck, ann.dex], [70, 9, 11, 10, 12, 55, 60, 45, 70]);
  assert.deepEqual([cultist.ini, cultist.mod, cultist.mp, cultist.mpMax, cultist.san, cultist.sanMax, cultist.dex, cultist.armour, cultist.attacks, cultist.gun], [50, 0, 9, 9, 40, 40, 50, 0, 1, false]);
  // D&D rows keep today's numbers: no initiative until rolled, the block's modifier
  const [dpc, dfoe] = build(M.DND_FIGHT_RULES, { note: 'P/D.md', name: 'D', hpNow: 5, hpMax: 9, init: 2 }, { key: 'b1.f1', note: 'N/W.md', name: 'W', hp: 11, init: 3 });
  assert.deepEqual([dpc.ini, dpc.mod, dfoe.ini, dfoe.mod], [null, 2, null, 3]);
  assert.deepEqual(dfoe.start, { hp: 11, max: 11, conds: [], exhaustion: 0, conc: false }, 'a D&D row starts as before');
});

test('a tie group decides its figure as a whole (fix round 2): mixed goes PCs first, all-figure by figure, stable', () => {
  const ids = (rows, rules) => M.sortRows(rows, rules).map((r) => r.id);
  const perms = (a) => (a.length <= 1 ? [a] : a.flatMap((x, i) => perms(a.slice(0, i).concat(a.slice(i + 1))).map((p) => [x, ...p])));
  // a mixed group of three: two with DX, one PC without; every input order puts the PC first, and the other two
  // keep their input order (no figure decides a mixed group)
  const mixed = [row({ id: 'foe14', ini: 5.5, dx: 14 }), row({ id: 'pcNoDx', kind: 'pc', ini: 5.5 }), row({ id: 'pc12', kind: 'pc', ini: 5.5, dx: 12 })];
  for (const p of perms(mixed)) {
    const got = ids(p, GURPS);
    assert.deepEqual(got.slice().sort(), ['foe14', 'pc12', 'pcNoDx']);
    assert.deepEqual(got.slice(0, 2).sort(), ['pc12', 'pcNoDx'], `PCs first from ${p.map((r) => r.id)}`);
    assert.equal(got[2], 'foe14');
    const pcs = p.filter((r) => r.kind === 'pc').map((r) => r.id);
    assert.deepEqual(got.slice(0, 2), pcs, 'the PCs keep their input order');
  }
  // the same for CoC's combat skill
  const cmix = [row({ id: 'foe80', ini: 60, fighting: 80 }), row({ id: 'pcNone', kind: 'pc', ini: 60 }), row({ id: 'pc50', kind: 'pc', ini: 60, firearms: 50 })];
  for (const p of perms(cmix)) assert.equal(ids(p, COC)[2], 'foe80');
  // an all-figure group orders by its figure, then PCs first, whatever the input order
  const all = [row({ id: 'dx10', ini: 6, dx: 10 }), row({ id: 'pcDx13', kind: 'pc', ini: 6, dx: 13 }), row({ id: 'dx13', ini: 6, dx: 13 }), row({ id: 'dx15', ini: 6, dx: 15 })];
  for (const p of perms(all)) assert.deepEqual(ids(p, GURPS), ['dx15', 'pcDx13', 'dx13', 'dx10']);
  // stable across repeated sorts, and placeRow agrees with the sort inside a mixed group
  let once = M.sortRows(mixed.concat(all), GURPS);
  for (let k = 0; k < 3; k++) { const again = M.sortRows(once, GURPS); assert.deepEqual(again.map((r) => r.id), once.map((r) => r.id)); once = again; }
  // (a tie goes after the rows already there: placing pcNoDx from the top puts it after pc12)
  const placed = M.placeRow([mixed[1], mixed[2], mixed[0]], 'pcNoDx', GURPS).map((r) => r.id);
  assert.deepEqual(placed, ['pc12', 'pcNoDx', 'foe14']);
});

test('a tie group leaves the Lair row out, and an unset tick sorts as unticked', () => {
  const ids = (rows, rules) => M.sortRows(rows, rules).map((r) => r.id);
  // the Lair row has no DX, yet the rest of the group still sorts by DX, and the Lair row goes last at the tie
  const g = [row({ id: 'lair', kind: 'lair', ini: 6 }), row({ id: 'dx10', ini: 6, dx: 10 }), row({ id: 'dx14', ini: 6, dx: 14 })];
  assert.deepEqual(ids(g, GURPS), ['dx14', 'dx10', 'lair']);
  // `in` undefined and `in` false are the same: both unticked, so the comparator is consistent either way round
  const u = [row({ id: 'off', in: false, ini: 5, dx: 9 }), row({ id: 'unset', in: undefined, ini: 5, dx: 12 }), row({ id: 'on', ini: 1 })];
  assert.deepEqual(ids(u, GURPS), ['on', 'unset', 'off']);
  assert.deepEqual(ids([u[1], u[0], u[2]], GURPS), ['on', 'unset', 'off']);
});

// ---- the damage helper (step 6b Task 12) ----
const { gurpsInjury } = require('../lib/run-sheet/web/gurps-math');
const W = GURPS.wounding;
const hitOn = (entry, r) => { const e = M.parseEntry(entry, GURPS); return gurpsInjury({ ...e.hit, n: e.n }, r, W); };
const foe = (o) => ({ dr: 1, max: 12, ...o });

test('hit grammar: damage, type and place in GURPS; a bare number stays raw', () => {
  const hit = (t) => M.parseEntry(t, GURPS);
  assert.deepEqual(hit('9 imp vitals'), { pool: 'hp', kind: 'damage', n: 9, hit: { type: 'imp', location: 'vitals', side: null } });
  assert.deepEqual(hit('9 imp v').hit, { type: 'imp', location: 'vitals', side: null });
  assert.deepEqual(hit('9i').hit, { type: 'imp', location: 'torso', side: null });
  assert.deepEqual(hit('9c').hit, { type: 'cr', location: 'torso', side: null });
  assert.deepEqual(hit('12 cr skull').hit, { type: 'cr', location: 'skull', side: null });
  assert.deepEqual(hit('7 pi+ arm').hit, { type: 'pi+', location: 'arm', side: null });
  assert.deepEqual(hit('9 cut neck').hit, { type: 'cut', location: 'neck', side: null });
  assert.deepEqual(hit('7 pi++ left arm').hit, { type: 'pi++', location: 'arm', side: 'left' });
  assert.deepEqual(hit('9 vitals imp').hit, { type: 'imp', location: 'vitals', side: null }, 'any order');
  assert.deepEqual(hit('-9 cut').hit, { type: 'cut', location: 'torso', side: null });
  for (const [t, ty] of [['9 pi-', 'pi-'], ['9 pi', 'pi'], ['9 burn', 'burn'], ['9 cor', 'cor'], ['9 tox', 'tox'], ['9 fat', 'fat'], ['9 tbb', 'tbb']]) assert.equal(hit(t).hit.type, ty, t);
  // dice: the server rolls them; a bare roll is raw injury
  assert.deepEqual(hit('2d+1 imp vitals'), { pool: 'hp', kind: 'damage', n: null, dice: '2d+1', hit: { type: 'imp', location: 'vitals', side: null } });
  assert.deepEqual(hit('1d-1 cr'), { pool: 'hp', kind: 'damage', n: null, dice: '1d-1', hit: { type: 'cr', location: 'torso', side: null } });
  assert.deepEqual(hit('2d+1'), { pool: 'hp', kind: 'damage', n: null, dice: '2d+1', hit: null });
  // raw as today
  assert.deepEqual(hit('9'), { pool: 'hp', kind: 'damage', n: 9 });
  assert.deepEqual(hit('-10'), { pool: 'hp', kind: 'damage', n: 10 });
  assert.deepEqual(hit('+3'), { pool: 'hp', kind: 'heal', n: 3 });
  // a place with no type, a word that is neither, healing with a type, a side with no limb: invalid
  for (const bad of ['9 vitals', '9 imp vitals x', '+9 imp', '9 left', 'imp vitals', '9 imp imp vitals', '10000 imp']) assert.equal(hit(bad), null, bad);
  // a side after the place is not read
  assert.equal(hit('9 cr arm left'), null);
  // `t`: toxic while no type is given, the torso after one
  assert.deepEqual(hit('9t').hit, { type: 'tox', location: 'torso', side: null });
  assert.deepEqual(hit('9 cut t').hit, { type: 'cut', location: 'torso', side: null });
  assert.deepEqual(hit('9 t t').hit, { type: 'tox', location: 'torso', side: null });
  // step 6b Task 25 changed this on purpose: toxic cannot target the vitals, so the case moved to the neck
  assert.equal(hit('9 t neck').hit.type, 'tox');
  assert.equal(hit('9 t vitals'), null);
  // only a system with a wounding table reads hits
  for (const t of ['9 imp vitals', '9i', '2d+1']) { assert.equal(M.parseEntry(t), null, `${t} in D&D`); assert.equal(M.parseEntry(t, COC), null, `${t} in CoC`); }
});

test('a hit\'s words for the chips, and their order with the last used first', () => {
  const w = M.hitWords('9 cut left arm', GURPS);
  assert.deepEqual([w.amount, w.type, w.side, w.location, w.rest], ['9', 'cut', 'left', 'arm', []]);
  assert.equal(M.hitText({ ...M.hitWords(' arm', GURPS), type: 'cut' }), 'cut arm');
  assert.equal(M.hitText({ ...M.hitWords('2d+1', GURPS), location: 'vitals', type: 'imp' }), '2d+1 imp vitals');
  assert.deepEqual(M.chipOrder(['cr', 'cut', 'imp'], 'imp'), ['imp', 'cr', 'cut']);
  assert.deepEqual(M.chipOrder(['cr', 'cut', 'imp'], null), ['cr', 'cut', 'imp']);
  assert.deepEqual(M.chipOrder(['cr', 'cut', 'imp'], 'nope'), ['cr', 'cut', 'imp']);
});

test('9 of each type to the torso on DR 1', () => {
  const want = { 'pi-': 4, pi: 8, 'pi+': 12, 'pi++': 16, cut: 12, imp: 16, cr: 8, burn: 8, tbb: 8, cor: 8, tox: 8, fat: 8 };
  for (const [type, injury] of Object.entries(want)) assert.equal(hitOn(`9 ${type} torso`, foe()).injury, injury, type);
  assert.equal(hitOn('9 cr', foe()).line, '9 cr − DR 1 = 8');
  assert.equal(hitOn('9 cut', foe()).line, '9 cut − DR 1 = 8 × 1.5 = 12');
});

test('9 imp vitals on DR 1 takes 24, 9 tbb vitals 16, 9 cr vitals 8', () => {
  const v = hitOn('9 imp vitals', foe());
  assert.deepEqual([v.injury, v.line, v.location, v.type], [24, '9 imp − DR 1 = 8 × 3 = 24', 'vitals', 'imp']);
  for (const t of ['pi-', 'pi', 'pi+', 'pi++']) assert.equal(hitOn(`9 ${t} vitals`, foe()).injury, 24, t);
  assert.equal(hitOn('9 tbb vitals', foe()).injury, 16);
  // step 6b Task 25 changed this on purpose: crushing may target the vitals (MA137), other types are refused by the
  // reader (Ant: never silently allowed); the working still says so if one reaches it
  assert.equal(hitOn('9 cr vitals', foe()).line, '9 cr − DR 1 = 8');
  assert.equal(M.parseEntry('9 cut vitals', GURPS), null);
  const cut = gurpsInjury({ type: 'cut', location: 'vitals', n: 9 }, foe(), W);
  assert.deepEqual([cut.injury, cut.line], [12, '9 cut − DR 1 = 8 × 1.5 (vitals: as torso for cut) = 12']);
});

test('9 imp eye on DR 1 takes 32; 9 cr eye is refused; 9 imp left eye at 12 HP is marked', () => {
  for (const t of ['imp', 'pi-', 'pi', 'pi+', 'pi++', 'tbb']) {
    const e = hitOn(`9 ${t} eye`, foe({ max: 100 }));
    assert.equal(e.injury, 32, t);
    assert.equal(e.line, `9 ${t} − DR 1 = 8 × 4 = 32`, t);
  }
  // step 6b Task 25 changed this on purpose: the reader refuses a type that cannot target the place
  assert.equal(M.parseEntry('9 cr eye', GURPS), null);
  const cr = gurpsInjury({ type: 'cr', location: 'eye', n: 9 }, foe({ max: 100 }), W);
  assert.deepEqual([cr.injury, cr.line, cr.crippled], [8, '9 cr − DR 1 = 8 × 1 (eye: as torso for cr) = 8', false]);
  // 12 HP
  const blind = hitOn('9 imp left eye', foe({ max: 12 }));
  assert.deepEqual([blind.injury, blind.crippled, blind.place], [32, true, 'left eye']);
});

test('12 cr skull on DR 1 takes 36, 12 tox skull 11 with its line', () => {
  const s = hitOn('12 cr skull', foe());
  assert.deepEqual([s.injury, s.line], [36, '12 cr − DR 3 (skull +2) = 9 × 4 = 36']);
  for (const t of ['pi-', 'cut', 'imp', 'burn']) assert.equal(hitOn(`12 ${t} skull`, foe()).injury, 36, t);
  // fat: the row's DR for the place, then FP
  const fat = hitOn('12 fat skull', foe());
  assert.deepEqual([fat.injury, fat.line, fat.crippled], [11, '12 fat skull − DR 1 = 11 (fatigue: no location effects)', false]);
  assert.deepEqual([hitOn('12 fat arm', foe()).injury, hitOn('12 fat arm', foe()).crippled], [11, false], '12 fat arm at 12 HP');
  const tox = hitOn('12 tox skull', foe());
  assert.deepEqual([tox.injury, tox.line], [11, '12 tox − DR 1 = 11 × 1 (skull: as torso for tox) = 11']);
});

test('9 cr face on DR 3 takes 6, 9 with face open; 9 cor face takes 9', () => {
  assert.equal(hitOn('9 cr face', foe({ dr: 3 })).line, '9 cr − DR 3 = 6');
  assert.equal(hitOn('9 imp face', foe({ dr: 3 })).injury, 12);
  assert.equal(hitOn('9 cor face', foe({ dr: 3 })).injury, 9);
  const open = hitOn('9 cr face', foe({ dr: 3, faceOpen: true }));
  assert.deepEqual([open.injury, open.line], [9, '9 cr − DR 0 (face open) = 9']);
  assert.equal(hitOn('9 imp eye', foe({ dr: 3, faceOpen: true, max: 100 })).injury, 36, 'an eye in an open face');
  assert.equal(hitOn('9 cr torso', foe({ dr: 3, faceOpen: true })).injury, 6, 'the rest keeps its DR');
});

test('9 cut neck on DR 1 takes 16, 9 cr neck 12, 9 imp neck 16', () => {
  const want = { cut: 16, cr: 12, cor: 12, imp: 16, pi: 8, 'pi-': 4, burn: 8 };
  for (const [t, injury] of Object.entries(want)) assert.equal(hitOn(`9 ${t} neck`, foe()).injury, injury, t);
});

test('7 pi+ arm on DR 1 takes 6; 9 cut left arm at 12 HP takes 7, crippled; 9 cr hand takes 5', () => {
  assert.equal(hitOn('7 pi+ arm', foe()).injury, 6);
  assert.equal(hitOn('7 pi++ leg', foe()).injury, 6);
  assert.equal(hitOn('7 imp foot', foe({ max: 100 })).injury, 6);
  assert.equal(hitOn('7 cut arm', foe({ max: 100 })).injury, 9);
  // 12 HP, DR 1
  const arm = hitOn('9 cut left arm', foe());
  assert.deepEqual([arm.injury, arm.crippled, arm.place, arm.line], [7, true, 'left arm', '9 cut − DR 1 = 8 × 1.5 = 12, capped at 7 (left arm)']);
  assert.deepEqual([hitOn('7 cr arm', foe()).injury, hitOn('7 cr arm', foe()).crippled], [6, false], '7 cr arm at 12 HP');
  const hand = hitOn('9 cr hand', foe());
  assert.deepEqual([hand.injury, hand.crippled, hand.place], [5, true, 'hand']);
  assert.deepEqual([hitOn('5 cr hand', foe()).injury, hitOn('5 cr hand', foe()).crippled], [4, false]);
  // a row with no max
  assert.deepEqual([hitOn('9 cut arm', foe({ max: null })).injury, hitOn('9 cut arm', foe({ max: null })).crippled], [12, false]);
});

test('4 cr torso on DR 5 takes 0, 5 imp vitals on DR 5 takes 0, 9 pi- on DR 8 takes 1', () => {
  const stop = hitOn('4 cr torso', foe({ dr: 5 }));
  assert.deepEqual([stop.injury, stop.line], [0, '4 cr − DR 5 = 0']);
  assert.equal(hitOn('5 imp vitals', foe({ dr: 5 })).injury, 0);
  const least = hitOn('9 pi- torso', foe({ dr: 8 }));
  assert.deepEqual([least.injury, least.line], [1, '9 pi- − DR 8 = 1 × 0.5 = 0, at least 1']);
  // DR as words a GM typed: its figure; no DR is 0
  assert.equal(hitOn('9 cr', foe({ dr: '2 (leather)' })).injury, 7);
  assert.equal(hitOn('9 cr', foe({ dr: null })).injury, 9);
});

test('a PC\'s DR by place, its side first, else its torso\'s', () => {
  const sela = { max: 12, drByLocation: { skull: 4, face: 0, neck: 2, torso: 3, arm: 2, 'left leg': 5, leg: 2 } };
  assert.equal(hitOn('9 cr torso', sela).line, '9 cr − DR 3 = 6');
  assert.equal(hitOn('9 cr arm', sela).injury, 7, 'arm DR 2, 12 HP');
  assert.equal(hitOn('9 cr left leg', sela).line, '9 cr − DR 5 = 4');
  const right = hitOn('9 cr right leg', sela);
  assert.deepEqual([right.line, right.injury, right.crippled], ['9 cr − DR 2 = 7', 7, true], 'no right-leg row: the leg\'s');
  assert.equal(hitOn('9 imp vitals', sela).line, '9 imp − DR 3 = 6 × 3 = 18', 'no vitals row: the torso\'s');
  assert.equal(hitOn('9 cr skull', sela).line, '9 cr − DR 6 (skull +2) = 3 × 4 = 12');
  assert.equal(hitOn('9 imp eye', { ...sela, max: 100 }).line, '9 imp − DR 0 = 9 × 4 = 36', 'an eye takes the face\'s');
});

test('a DR typed in the fight wins over the sheet\'s by place', () => {
  const pc = { max: 12, dr: 6, typedKeys: { dr: true }, drByLocation: { torso: 3, arm: 2 } };
  assert.equal(hitOn('9 cr arm', pc).line, '9 cr − DR 6 = 3');
  assert.equal(hitOn('9 cr arm', { ...pc, typedKeys: {} }).line, '9 cr − DR 2 = 7', 'not typed: the sheet\'s');
  assert.equal(hitOn('9 cr face', { ...pc, faceOpen: true }).line, '9 cr − DR 0 (face open) = 9');
});

test('the dice\'s working starts with the roll', () => {
  const e = M.parseEntry('2d+1 imp vitals', GURPS);
  const out = gurpsInjury({ ...e.hit, n: 9, dice: e.dice }, foe(), W);
  assert.deepEqual([out.injury, out.line], [24, '2d+1 = 9 imp − DR 1 = 8 × 3 = 24']);
});

// ---- what a hit and a turn owe (step 6b Task 13): gurps-math's cards, with fixed roll results ----

const GC = require('../lib/run-sheet/web/gurps-math');
const C = GURPS.consequences;
// a roll result as the server gives it
const rolled = (total, target, crit) => ({ dice: [1, 1, 1], total, target, margin: target - total,
  outcome: crit || (total <= target ? 'success' : 'failure') });
const kinds = (out) => out.lines.map((l) => `${l.kind}${l.times ? ` ${l.times}` : ''}${l.mod ? ` ${l.mod}` : ''}`);

test('an injury of 4 on a 12 HP row gives Shock 4; 7 gives 4; 5 on 25 HP gives 2; 1 on 25 HP gives none', () => {
  assert.equal(GC.shockOf(4, 12, C), 4);
  assert.equal(GC.shockOf(7, 12, C), 4);
  assert.equal(GC.shockOf(5, 25, C), 2);
  assert.equal(GC.shockOf(1, 25, C), 0);
  assert.equal(GC.shockOf(7, 25, C), 2, '7 on 25 HP');
  assert.equal(GC.shockOf(3, null, C), 3, 'no max HP: the injury, capped');
});

test('an injury of 7 on 12 HP is a major wound; 6 is not', () => {
  assert.deepEqual(kinds(GC.cardForHit({ hp: 5, max: 12 }, { injury: 7, before: 12, location: 'torso' }, C)), ['knockdown']);
  assert.deepEqual(kinds(GC.cardForHit({ hp: 6, max: 12 }, { injury: 6, before: 12, location: 'torso' }, C)), []);
  assert.deepEqual(kinds(GC.cardForHit({ hp: 9, max: 12 }, { injury: 3, before: 12, location: 'arm', crippled: true }, C)), ['knockdown'], 'crippled');
});

test('a major wound to the vitals: one knockdown line at HT −5; a failure by 7 offers Unconscious; a failure by 2 offers Stunned and Prone; a success settles it', () => {
  const out = GC.cardForHit({ hp: -1, max: 11 }, { injury: 12, before: 11, location: 'vitals' }, C);
  assert.deepEqual(kinds(out), ['knockdown -5']);
  const l = out.lines[0];
  assert.equal(GC.lineText(l, { ht: 10 }, C), 'Knockdown: HT 10 −5 = 5');
  assert.equal(GC.lineTarget(l, { ht: 10 }), 5);
  assert.deepEqual(GC.offersFor(l, rolled(12, 5), C), ['unconscious']);
  assert.deepEqual(GC.offersFor(l, rolled(7, 5), C), ['stunned']);
  assert.deepEqual(GC.offersFor(l, rolled(18, 16, 'critical failure'), C), ['unconscious'], 'critical failure');
  assert.deepEqual(GC.offersFor(l, rolled(5, 5), C), []);
  assert.deepEqual(C.offers.stunned.add, ['Stunned', 'Prone']);
});

test('a skull hit with shock that is not a major wound: one knockdown line at HT unmodified', () => {
  const out = GC.cardForHit({ hp: 9, max: 12 }, { injury: 3, before: 12, location: 'skull' }, C);
  assert.deepEqual(kinds(out), ['knockdown']);
  assert.equal(GC.lineText(out.lines[0], { ht: 11 }, C), 'Knockdown: HT 11');
  assert.equal(out.shock, 3);
  // a major wound to the eye is −10, the face −5
  assert.deepEqual(kinds(GC.cardForHit({ hp: 2, max: 12 }, { injury: 10, before: 12, location: 'eye' }, C)), ['knockdown -10']);
  assert.deepEqual(kinds(GC.cardForHit({ hp: 2, max: 12 }, { injury: 10, before: 12, location: 'face' }, C)), ['knockdown -5']);
});

test('a torso hit that is not a major wound: no card, a shock chip only', () => {
  const out = GC.cardForHit({ hp: 8, max: 12 }, { injury: 4, before: 12, location: 'torso' }, C);
  assert.deepEqual([out.shock, out.lines], [4, []]);
  // a groin hit is not a head or vitals hit
  assert.deepEqual(GC.cardForHit({ hp: 8, max: 12 }, { injury: 4, before: 12, location: 'groin' }, C).lines, []);
});

test('raw injury 9 on 11 HP from 5: shock, the death check it crosses and an unmodified knockdown', () => {
  const out = GC.cardForHit({ hp: -14, max: 11 }, { injury: 19, before: 5, location: null }, C);
  assert.deepEqual([out.shock, kinds(out)], [4, ['death 1', 'knockdown']]);
});

test('a death check missed by 2 offers Mortal wound; missed by 4 offers Out (dead); a Mortal wound row missing by 1 is offered Out (dead)', () => {
  const l = GC.cardForHit({ hp: -12, max: 11 }, { injury: 13, before: 1, location: null }, C).lines[0];
  assert.equal(GC.lineText(l, { ht: 10 }, C), 'Death check (−1×HP): HT 10');
  assert.deepEqual(GC.offersFor(l, rolled(12, 10), C, false), ['mortal']);
  assert.deepEqual(GC.offersFor(l, rolled(14, 10), C, false), ['dead']);
  assert.deepEqual(GC.offersFor(l, rolled(11, 10), C, true), ['dead']);
  assert.deepEqual(GC.offersFor(l, rolled(10, 10), C, true), []);
  assert.equal(C.offers.dead.label, 'Out (dead)');
});

test('−5×HP: "dead" with Out, and no other line', () => {
  const out = GC.cardForHit({ hp: -55, max: 11 }, { injury: 60, before: 5, location: 'vitals' }, C);
  assert.deepEqual(kinds(out), ['dead 5']);
  assert.deepEqual(out.lines[0].offers, ['dead']);
  assert.equal(GC.lineText(out.lines[0], { ht: 10 }, C), '−5×HP: dead');
  assert.equal(GC.lineTarget(out.lines[0], { ht: 10 }), null);
});

test('turn start at −13/12 brings HT −1 to stay conscious; −12/12 is −1; 0/12 is HT; above 0 none', () => {
  const at = (hp, more) => GC.cardsAtTurnStart({ in: true, hp, max: 12, conds: [], ...more }, C);
  assert.deepEqual(at(-13).map((c) => [c.kind, c.lines[0].mod]), [['conscious', -1]]);
  assert.equal(GC.lineText(at(-13)[0].lines[0], { ht: 10 }, C), 'HT to stay conscious: HT 10 −1 = 9');
  assert.equal(at(-12)[0].lines[0].mod, -1);
  assert.equal(at(0)[0].lines[0].mod, 0);
  assert.deepEqual(at(1), []);
  assert.deepEqual(at(-5, { conds: ['Unconscious'] }), []);
  assert.deepEqual(at(-5, { out: true }), []);
  // failure offers Unconscious
  assert.deepEqual(GC.offersFor(at(-13)[0].lines[0], rolled(12, 9), C), ['unconscious']);
});

test('a Do Nothing row that made no defence roll is not asked; one that defended, or with no record, is', () => {
  const at = (more) => GC.cardsAtTurnStart({ in: true, hp: -3, max: 12, conds: [], ...more }, C);
  assert.deepEqual(at({ manoeuvre: 'do nothing', defended: false }), []);
  assert.deepEqual(at({ manoeuvre: 'do nothing', defended: 0 }), []);
  assert.equal(at({ manoeuvre: 'do nothing', defended: true }).length, 1);
  assert.equal(at({ manoeuvre: 'do nothing' }).length, 1, 'no defence record: asked');
  assert.equal(at({ manoeuvre: 'attack', defended: false }).length, 1);
});

test('turn end while Stunned brings HT to recover; a success offers clear Stunned, a failure nothing', () => {
  const [card] = GC.cardsAtTurnEnd({ in: true, hp: 5, max: 12, conds: ['Stunned', 'Prone'] }, C);
  assert.equal(GC.lineText(card.lines[0], { ht: 12 }, C), 'HT to recover: HT 12');
  assert.deepEqual(GC.offersFor(card.lines[0], rolled(9, 12), C), ['recover']);
  assert.deepEqual(GC.offersFor(card.lines[0], rolled(14, 12), C), []);
  assert.deepEqual(C.offers.recover.remove, ['Stunned']);
  assert.deepEqual(GC.cardsAtTurnEnd({ in: true, hp: 5, max: 12, conds: ['Prone'] }, C), []);
});

test('a critical success over a target of −2 reads only critical success; HT 3 −5 reads = −2', () => {
  const l = GC.cardForHit({ hp: -1, max: 11 }, { injury: 12, before: 11, location: 'vitals' }, C).lines[0];
  assert.equal(GC.lineText(l, { ht: 3 }, C), 'Knockdown: HT 3 \u22125 = \u22122');
  assert.equal(GC.resultText(rolled(4, -2, 'critical success')), 'rolled 4, critical success');
  assert.equal(GC.resultText(rolled(3, 10, 'critical success')), 'rolled 3, critical success, made it by 7');
  assert.equal(GC.resultText(rolled(18, 16, 'critical failure')), 'rolled 18, critical failure, failed by 2');
  assert.equal(GC.resultText(rolled(9, 10)), 'rolled 9, made it by 1');
});

test('no HT on the row: the line has no target and reads HT ?', () => {
  const l = GC.cardForHit({ hp: -1, max: 11 }, { injury: 12, before: 11, location: 'vitals' }, C).lines[0];
  assert.equal(GC.lineTarget(l, { ht: null }), null);
  assert.equal(GC.lineText(l, { ht: null }, C), 'Knockdown: HT ? −5');
});

test('the card statuses are in the GURPS status list', () => {
  const statuses = systemFor('gurps-4e').describe().statuses;
  for (const o of Object.values(C.offers)) for (const st of (o.add || []).concat(o.remove || [])) assert.ok(statuses.includes(st), st);
  assert.ok(statuses.includes(C.mortalStatus) && statuses.includes(C.unconscious) && statuses.includes(C.stunned));
  // D&D and CoC have none
  assert.equal(systemFor('dnd-5e-2024').describe().fight.consequences, null);
  assert.equal(COC.consequences, null);
});

// ---- Task 14: active defences as they stand this turn ----
const DEF = GURPS.defences;
const { readNumbers: gurpsNumbers, gurps: gurpsSystem } = require('../lib/run-sheet/systems/gurps');
const live = (o) => GC.liveDefences({ dodge: 9, parry: 9, block: 8, conds: [], marks: [], ...o }, DEF);
const fig = (o, k) => live(o)[k].value;

test('Dodge from Speed 5.5 is 8, marked; a typed 9 wins', () => {
  assert.deepEqual([GC.deriveGurps({ speed: 5.5 }, {}).dodge, GC.deriveGurps({ speed: 5.5 }, {}).from.dodge], [8, 'from Speed']);
  assert.equal(GC.deriveGurps({ dx: 11, ht: 11 }, {}).dodge, 8, 'Speed 5.5 from DX 11 and HT 11');
  assert.equal(GC.deriveGurps({ speed: 5.5, dodge: 9 }, { dodge: true }).dodge, undefined);
  assert.deepEqual([gurpsNumbers('Basic Speed 5.5').dodge, gurpsNumbers('Basic Speed 5.5').from.dodge], [8, 'from Speed']);
  assert.deepEqual([gurpsNumbers('Basic Speed 5.5 · Dodge 9').dodge, gurpsNumbers('Basic Speed 5.5 · Dodge 9').from.dodge], [9, undefined]);
  assert.equal(live({ dodge: 8, from: { dodge: 'from Speed' } }).dodge.title, 'Dodge 8 (from Speed)');
});

test('Dodge 8/9 reads 8; Parry 10 and Block 9 read from the block; HP 6/11 still reads 11', () => {
  const n = gurpsNumbers('HP 6/11 · Dodge 8/9 · Parry 10 (Broadsword) · Block 9');
  assert.deepEqual([n.hp, n.dodge, n.parry, n.block], [11, 8, 10, 9]);
  assert.deepEqual([gurpsNumbers('Parry: 9').parry, gurpsNumbers('Block -').block], [9, null]);
});

test('plain: Dodge 9, Parry 9, Block 8 as typed, no causes', () => {
  const d = live({});
  assert.deepEqual([d.dodge.value, d.parry.value, d.block.value], [9, 9, 8]);
  assert.deepEqual([d.dodge.title, d.block.title], ['Dodge 9', 'Block 8']);
  assert.deepEqual(d.retreat, { on: false, allowed: true, why: null });
  assert.equal(live({ parry: null }).parry.value, null, 'no figure, no value');
});

test('Stunned: Dodge 9 reads 5, Retreat off', () => {
  const d = live({ conds: ['Stunned'], retreat: true });
  assert.deepEqual([d.dodge.value, d.parry.value, d.block.value], [5, 5, 4]);
  assert.equal(d.dodge.title, 'Dodge 9 → 5: stunned −4');
  assert.deepEqual(d.retreat, { on: false, allowed: false, why: 'stunned' });
});

test('Stunned and Prone: Parry 9 reads 2', () => {
  const d = live({ conds: ['Stunned', 'Prone'] });
  assert.deepEqual([d.dodge.value, d.parry.value], [2, 2]);
  assert.equal(d.parry.title, 'Parry 9 → 2: stunned −4, prone −3');
});

test('Kneeling: Dodge 9 reads 7, Retreat off', () => {
  const d = live({ conds: ['Kneeling'], retreat: true });
  assert.deepEqual([d.dodge.value, d.block.value], [7, 6]);
  assert.deepEqual([d.retreat.allowed, d.retreat.why], [false, 'kneeling']);
});

test('Reeling: Dodge 9 reads 5', () => {
  const d = live({ marks: ['Reeling'] });
  assert.deepEqual([d.dodge.value, d.parry.value], [5, 9]);
  assert.equal(d.dodge.title, 'Dodge 9 → 5: reeling');
  assert.equal(fig({ dodge: 8, marks: ['Reeling'] }, 'dodge'), 4);
});

test('Tired: Dodge 9 reads 5; Tired and Reeling: 3', () => {
  assert.equal(fig({ tired: true }, 'dodge'), 5);
  assert.equal(live({ tired: true }).dodge.title, 'Dodge 9 → 5: tired');
  assert.equal(fig({ tired: true }, 'parry'), 9);
  const both = live({ tired: true, marks: ['Reeling'] }).dodge;
  assert.deepEqual([both.value, both.title], [3, 'Dodge 9 → 3: reeling, tired']);
  // Reeling and Stunned: 1
  assert.equal(fig({ marks: ['Reeling'], conds: ['Stunned'] }, 'dodge'), 1);
});

test('All-Out Attack: Dodge, Parry and Block read none', () => {
  const d = live({ manoeuvre: 'all-out attack' });
  assert.deepEqual([d.dodge.value, d.parry.value, d.block.value], [null, null, null]);
  assert.ok(d.dodge.none);
  assert.equal(d.dodge.title, 'Dodge 9 → none: all-out attack');
});

test('Move and Attack: Parry none, Retreat off', () => {
  const d = live({ manoeuvre: 'move and attack', retreat: true });
  assert.deepEqual([d.dodge.value, d.parry.value, d.block.value], [9, null, 8]);
  assert.equal(d.parry.title, 'Parry 9 → none: move and attack');
  assert.deepEqual(d.retreat, { on: false, allowed: false, why: 'move and attack' });
});

test('All-Out Defence (Dodge): Dodge 11, the rest as typed', () => {
  const d = live({ manoeuvre: 'all-out defence', aodDefence: 'dodge' });
  assert.deepEqual([d.dodge.value, d.parry.value, d.block.value], [11, 9, 8]);
  assert.equal(d.dodge.title, 'Dodge 9 → 11: all-out defence +2');
  assert.equal(fig({ manoeuvre: 'all-out defence', aodDefence: 'block' }, 'block'), 10);
  assert.deepEqual([fig({ manoeuvre: 'all-out defence' }, 'dodge'), fig({ aodDefence: 'dodge' }, 'dodge')], [9, 9], 'neither alone');
});

test('Retreat on: Dodge 12, Parry 10, Block 9', () => {
  const d = live({ retreat: true });
  assert.deepEqual([d.dodge.value, d.parry.value, d.block.value], [12, 10, 9]);
  assert.equal(d.dodge.title, 'Dodge 9 → 12: retreat +3');
  assert.equal(d.retreat.on, true);
});

test('parries counted 1 and 2: Parry 9 reads 5 and 1', () => {
  assert.equal(fig({ parries: 1 }, 'parry'), 5);
  assert.equal(live({ parries: 1 }).parry.title, 'Parry 9 → 5: parry 2 −4');
  assert.equal(fig({ parries: 2 }, 'parry'), 1);
  assert.equal(fig({ parries: 1 }, 'dodge'), 9);
});

test('a Block counted: Block reads used, its figure kept', () => {
  const d = live({ blocks: 1 }).block;
  assert.deepEqual([d.used, d.value, d.title], [true, 8, 'Block 8: used this turn']);
  assert.equal(live({}).block.used, false);
});

test('a roll against Parry 9 after it moved to 5 says "Parry moved to 5: tap again"; Parry none says so', () => {
  assert.equal(GC.defenceMoved(live({ parries: 1 }).parry, 9), 'Parry moved to 5: tap again');
  assert.equal(GC.defenceMoved(live({ parries: 1 }).parry, 5), null);
  assert.equal(GC.defenceMoved(live({ manoeuvre: 'move and attack' }).parry, 9), 'Parry: none now');
});

test('defence log text: "Parry 9 → 5 (parry 2 −4)" and "Dodge 9"', () => {
  assert.equal(GC.defenceText(live({ parries: 1 }).parry), 'Parry 9 → 5 (parry 2 −4)');
  assert.equal(GC.defenceText(live({}).dodge), 'Dodge 9');
});

test('the defences table: GURPS has one; D&D and CoC none; Kneeling is a GURPS status only', () => {
  assert.ok(DEF && DEF.names && DEF.manoeuvres['all-out attack']);
  assert.equal(GC.liveDefences({ dodge: 9 }, null), null);
  assert.equal(systemFor('dnd-5e-2024').describe().fight.defences, null);
  assert.equal(COC.defences, null);
  assert.ok(systemFor('gurps-4e').describe().statuses.includes('Kneeling'));
  assert.ok(!systemFor('dnd-5e-2024').describe().statuses.includes('Kneeling'));
  assert.ok(!systemFor('coc-7e').describe().statuses.includes('Kneeling'));
  for (const st of Object.keys(DEF.statuses).concat(DEF.noRetreat)) assert.ok(systemFor('gurps-4e').describe().statuses.includes(st), st);
  assert.equal(systemFor('gurps-4e').describe().toggles.defences, true);
  assert.equal(systemFor('coc-7e').describe().toggles.defences, false);
});

test('a PC: the sheet\'s Dodge 8, Parry 10 and Block 9 are read', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const file = path.join(__dirname, 'fixtures', 'run-sheet-gurps', 'Characters', 'PCs', 'Sela Drake.md');
  const raw = fs.readFileSync(file, 'utf8').replace(/\r\n?/g, '\n');
  const { data, content } = require('../lib/frontmatter').parseNote(raw);
  const n = gurpsSystem.readPc({ body: content, fm: data }).numbers;
  assert.deepEqual([n.dodge, n.parry, n.block], [8, 10, 9]);
});

test('the manoeuvre chips: nine names, every key the defences and Do Nothing read, caps of 3', () => {
  assert.deepEqual(DEF.chips.map((c) => c.name), ['Attack', 'All-Out Attack', 'All-Out Defence', 'Move and Attack', 'Aim', 'Evaluate', 'Feint', 'Ready', 'Do Nothing']);
  for (const k of [...Object.keys(DEF.manoeuvres), 'do nothing']) assert.ok(DEF.chips.some((c) => c.key === k), k);
  assert.deepEqual(DEF.caps, { aim: 3, evaluate: 3 });
  assert.equal(COC.defences, null);
});

// The page recognises dice with its own pattern and the server reads them with lib/dice: one list holds the two to
// the same answer (what the page takes as dice, the server rolls; what the server refuses, the page may still send
// only when it looks like dice, so those are the ones listed as refused-by-the-server).
test('the page and the server read the same dice', () => {
  const { parseDamage } = require('../lib/dice');
  const hit = (t) => M.parseEntry(t, GURPS);
  const both = ['-d6', '2+3d6', '2d6+1d', '2d6+1', 'd8', 'D20', '1D8+1D4', '2d6-1d4', 'd%', 'D%', '3d%', '2d', '2d+1', '1d-1', '3d', 'd6+2', '1d8+1d4+2', '3-1d4', '2+d6', 'd2', 'd1000', '50d6', '+2d6', '+d8', '+2d'];
  for (const t of both) {
    assert.doesNotThrow(() => parseDamage(t), `server reads ${t}`);
    assert.equal(M.hitWords(`${t} cr torso`, GURPS).amount, t, `page takes ${t}`);
    // the same dice typed last (Task 25 fix round 1)
    assert.equal(M.hitWords(`cr torso ${t}`, GURPS).amount, t.toLowerCase(), `page takes ${t} last`);
    assert.deepEqual(hit(`${t} cr torso`), { pool: 'hp', kind: 'damage', n: null, dice: t.toLowerCase().replace(/^[+-]/, ''), hit: { type: 'cr', location: 'torso', side: null } }, `hit ${t}`); // a leading minus is the damage sign, as for -9; a leading plus is read as the server reads it
  }
  // the page sends these on; the server answers with its sentence
  for (const t of ['d1', 'd1001', '51d6', '2d6+100', '0d6']) {
    assert.equal(M.hitWords(`${t} cr`, GURPS).dice, t.toLowerCase(), `page sends ${t}`);
    assert.throws(() => parseDamage(t), RangeError, t);
  }
  // not dice at all: the page keeps them out, so the server never hears them
  for (const t of ['d', '2d6+', '4d6kh3', 'banana']) assert.equal(hit(`${t} cr`), null, `page keeps ${t}`);
  assert.equal(M.parseEntry('d6'), null);
  // a leading plus on dice is a hit only with a type: `+2d6` alone is not taken for damage ('+3' is healing)
  assert.equal(hit('+2d6'), null);
  assert.equal(M.parseEntry('+1D6', systemFor('coc-7e').describe().fight), null);
});

// Generated: every shape of count, sides, second term and number. The page never keeps out a form the server accepts,
// and what the page sends the server either reads or refuses with one of its two sentences.
test('the page and the server agree on every generated dice shape', () => {
  const { parseDamage } = require('../lib/dice');
  const FORMS = "damage is dice like 2d6+1, d8, 1D8+1D4, 2d6-1d4, d% or GURPS's 2d+1";
  const LIMIT = 'damage is at most 50 dice, with a number from \u221299 to +99';
  const SIDES = 'a damage die has 2 to 1000 sides';
  const counts = ['', '1', '2', '50', '51'];
  const sides = ['', '2', '6', '100', '1000', '1001', '%'];
  let n = 0;
  let accepted = 0;
  for (const lead of ['', '2+', '+']) for (const c of counts) for (const sd of sides) for (const second of ['', '+d4', '-d4']) for (const tail of ['', '+3', '-3']) {
    const t = `${lead}${c}d${sd}${second}${tail}`;
    n++;
    let ok = true;
    let said = null;
    try { parseDamage(t); } catch (e) { ok = false; said = e.message; assert.ok(e instanceof RangeError, t); assert.ok([FORMS, LIMIT, SIDES].includes(said), `${t}: ${said}`); }
    const w = M.hitWords(`${t} cr`, GURPS);
    const taken = w.dice !== null && w.amount === t && w.rest.length === 0;
    if (ok) { accepted++; assert.ok(taken, `the page keeps out ${t}, which the server reads`); }
    // taken by the page and refused by the server is fine: the server's sentence reaches the GM
    if (!taken) assert.equal(ok, false, `${t}: the page keeps it out, so the server must refuse it`);
    // typed last, the page takes the same shapes (Task 25 fix round 1)
    const last = M.hitWords(`cr ${t}`, GURPS);
    assert.equal(last.dice !== null && last.amount === t.toLowerCase() && last.rest.length === 0, taken, `${t} last`);
  }
  assert.equal(n, 3 * 5 * 7 * 3 * 3);
  assert.ok(accepted > 100, `${accepted} accepted shapes`);
});

// CoC's damage entries (Task 17): the same DICE pattern, a DB the page puts in before the server hears it.
test('the page and the server read the same CoC dice, with the attacker\'s DB put in', () => {
  const { parseDamage } = require('../lib/dice');
  const CM = require('../lib/run-sheet/web/coc-math');
  const COC_RULES = systemFor('coc-7e').describe().fight;
  for (const t of ['1D8', '1D6+1', '1D8+DB', '1D3-1', 'd6+DB', '1D6 + DB + 1', '-1D4+DB', '2D6-1D4', '1D10+DB']) {
    const e = M.parseEntry(t, COC_RULES);
    assert.ok(e && e.dice, `page takes ${t}`);
    for (const db of ['+1D4', '-1', '+2D6', 0]) for (const mode of CM.DB_MODES) {
      const spec = CM.damageRoll(e, { db }, mode);
      assert.doesNotThrow(() => parseDamage(spec.notation), `${t}, DB ${db}, ${mode}: ${spec.notation}`);
    }
  }
  for (const t of ['DB', '1D6+DB+DB', '+1D6', '1D6xDB', '4d6kh3+DB', 'd']) assert.equal(M.parseEntry(t, COC_RULES), null, `page keeps ${t}`);
  // D&D and GURPS read no CoC dice entry
  assert.equal(M.parseEntry('1D8+DB'), null);
  assert.equal(M.parseEntry('1D8+DB', GURPS), null);
});

// Generated, CoC (Task 17 review): the shapes above with a leading minus and `+DB`, through parseEntry and damageRoll
// in every DB mode. What the page takes, the server reads (or refuses with its sentence); what the server reads, the
// page takes, except a count with no sides (`2d`), GURPS's, which CoC keeps out on purpose.
test('the page and the server agree on every generated CoC dice shape, with DB put in', () => {
  const { parseDamage, maxRoll } = require('../lib/dice');
  const CM = require('../lib/run-sheet/web/coc-math');
  const COC_RULES = systemFor('coc-7e').describe().fight;
  const FORMS = "damage is dice like 2d6+1, d8, 1D8+1D4, 2d6-1d4, d% or GURPS's 2d+1";
  const LIMIT = 'damage is at most 50 dice, with a number from −99 to +99';
  const SIDES = 'a damage die has 2 to 1000 sides';
  const reads = (t) => { try { parseDamage(t); return true; } catch (e) { assert.ok([FORMS, LIMIT, SIDES].includes(e.message), `${t}: ${e.message}`); return false; } };
  let n = 0;
  let taken = 0;
  for (const sign of ['', '-']) for (const lead of ['', '2+']) for (const c of ['', '1', '2', '50', '51']) for (const sd of ['', '3', '6', '100', '1001', '%'])
    for (const second of ['', '+d4', '-d4']) for (const db of ['', '+DB']) for (const tail of ['', '+1', '-1']) {
      const core = `${lead}${c}d${sd}${second}${tail}`;
      const t = `${sign}${core}${db}`;
      n++;
      const e = M.parseEntry(t, COC_RULES);
      const serverReads = reads(core);
      if (serverReads && sd !== '') assert.ok(e && e.dice, `the page keeps out ${t}, whose dice the server reads`);
      if (sd === '') assert.equal(e, null, `${t}: a count with no sides is GURPS's`);
      if (!e) continue;
      taken++;
      assert.equal(e.db, db === '+DB', t);
      for (const dbv of ['+1D4', '-1', '+2D6', 0, '1D6']) for (const mode of CM.DB_MODES) {
        const spec = CM.damageRoll(e, { db: dbv }, mode);
        if (reads(spec.notation)) assert.ok(maxRoll(spec.notation, { floor: 0 }).total >= 0, spec.notation);
        assert.equal(reads(spec.weapon), serverReads, `${t}: ${spec.weapon}`);
      }
    }
  assert.equal(n, 2 * 2 * 5 * 6 * 3 * 2 * 3);
  assert.ok(taken > 300, `${taken} taken`);
});

test('CoC: a die with no count is one (d6, D3, d100, d6+DB); pool entries are unchanged in every system', () => {
  const COC_RULES = systemFor('coc-7e').describe().fight;
  assert.deepEqual(M.parseEntry('d6', COC_RULES), { pool: 'hp', kind: 'damage', n: null, dice: 'd6', db: false });
  assert.deepEqual(M.parseEntry('D3', COC_RULES), { pool: 'hp', kind: 'damage', n: null, dice: 'd3', db: false });
  assert.deepEqual(M.parseEntry('d100', COC_RULES), { pool: 'hp', kind: 'damage', n: null, dice: 'd100', db: false });
  assert.deepEqual(M.parseEntry('d6+DB', COC_RULES), { pool: 'hp', kind: 'damage', n: null, dice: 'd6', db: true });
  assert.deepEqual(M.parseEntry('m-2', COC_RULES), { pool: 'mp', kind: 'damage', n: 2 });
  assert.deepEqual(M.parseEntry('s+1', COC_RULES), { pool: 'san', kind: 'heal', n: 1 });
  assert.deepEqual(M.parseEntry('f-2', GURPS), { pool: 'fp', kind: 'damage', n: 2 });
  assert.deepEqual(M.parseEntry('t5'), { pool: 'temp', kind: 'temp', n: 5 });
  assert.equal(M.parseEntry('d6'), null);
  assert.equal(M.parseEntry('d6', GURPS), null);
});

// step 6b Task 23 (D3): Same for all asks about typing field by field
test('Same for all: a copy takes each field the source holds and it has not typed; the count is the copies that take one', () => {
  const src = row({ id: 'a', name: 'Bouncer 1', copy: 1, hp: 22, max: 22, ac: 13, mod: 1, typed: true, typedKeys: { max: true, ac: true } });
  const typedIni = row({ id: 'b', name: 'Bouncer 2', copy: 2, hp: null, max: null, ini: 9, typed: true, typedKeys: { ini: true } });
  const typedAc = row({ id: 'c', name: 'Bouncer 3', copy: 3, hp: null, max: null, ac: 15, typed: true, typedKeys: { ac: true } });
  const hurt = row({ id: 'd', name: 'Bouncer 4', copy: 4, hp: 5, max: 22, start: { hp: 22, max: 22 } });
  const rows = [src, typedIni, typedAc, hurt];
  assert.deepEqual(M.copyFields(src, typedIni), { fields: ['max', 'ac', 'mod'], hp: true });
  assert.deepEqual(M.copyFields(src, typedAc), { fields: ['max', 'mod'], hp: true }, 'its typed AC is kept');
  assert.equal(M.untouched(typedIni, true), true, 'a typed initiative does not keep a copy from taking the rest');
  assert.equal(M.untouched(typedIni, false), false, 'but it is still a touch for Undo');
  assert.equal(M.untouched(hurt, true), false, 'a hurt copy takes nothing');
  assert.equal(M.sameForAllCount(rows, src), 2);
  assert.equal(M.copyHolds(row({ hp: null, max: null, ac: null, mod: null })), false);
  // a figure the source worked out is not copied itself: its inputs are
  const g = row({ id: 'e', name: 'Guard 1', copy: 1, max: 11, st: 11, from: { hp: 'from ST' } });
  assert.deepEqual(M.copyFields(g, row({ id: 'f', name: 'Guard 2', copy: 2, hp: null, max: null }), ['max', 'st']), { fields: ['st'], hp: false });
});

// ---- the extended hit locations and the location list (step 6b Task 25) ----

test('Task 25: two-word places, their other words and a side read from the box', () => {
  const hit = (t) => M.parseEntry(t, GURPS);
  assert.deepEqual(hit('9 cut neck vein').hit, { type: 'cut', location: 'neck vein', side: null });
  assert.deepEqual(hit('9 cut jugular').hit, { type: 'cut', location: 'neck vein', side: null });
  assert.deepEqual(hit('9 cr left hand joint').hit, { type: 'cr', location: 'hand joint', side: 'left' });
  assert.deepEqual(hit('9 cr wrist').hit, { type: 'cr', location: 'hand joint', side: null });
  assert.deepEqual(hit('9 cut right leg artery').hit, { type: 'cut', location: 'leg vein', side: 'right' });
  assert.deepEqual(hit('9 cr jaw').hit, { type: 'cr', location: 'jaw', side: null });
  assert.deepEqual(hit('9 cr left ear').hit, { type: 'cr', location: 'ear', side: 'left' });
  assert.deepEqual(hit('9 imp spine').hit, { type: 'imp', location: 'spine', side: null });
  assert.deepEqual(hit('9 cr nose').hit, { type: 'cr', location: 'nose', side: null });
  // the box's words back: the place's two words kept together
  assert.equal(M.hitText(M.hitWords('9 cut left arm vein', GURPS)), '9 cut left arm vein');
  // a plain place still reads alone
  assert.deepEqual(hit('9 cut arm').hit, { type: 'cut', location: 'arm', side: null });
});

test('Task 25: a type that cannot hit the place is no hit', () => {
  const hit = (t) => M.parseEntry(t, GURPS);
  for (const bad of ['9 cr eye', '9 cut vitals', '9 burn vitals', '9 cr neck vein', '9 imp hand joint', '9 burn spine', '9 fat eye']) assert.equal(hit(bad), null, bad);
  assert.deepEqual(hit('9 cr vitals').hit, { type: 'cr', location: 'vitals', side: null });
  assert.equal(M.cannotTarget('9 cr eye', GURPS), 'cr');
  assert.equal(M.cannotTarget('9 cr vitals', GURPS), null);
  assert.equal(M.cannotTarget('9 cr', GURPS), null);
});

test('Task 25: a jaw, a neck vein and a hand joint each work out their injury', () => {
  // the jaw: the face's DR and multipliers
  assert.equal(hitOn('9 cr jaw', foe({ dr: 3 })).line, '9 cr − DR 3 = 6');
  assert.equal(hitOn('9 cr jaw', foe({ dr: 3, faceOpen: true })).line, '9 cr − DR 0 (face open) = 9');
  assert.equal(hitOn('9 cor jaw', foe({ dr: 1 })).line, '9 cor − DR 1 = 8 × 1.5 = 12');
  // the neck vein: the neck's multiplier and a half
  const vein = hitOn('9 cut neck vein', foe({ max: 100 }));
  assert.deepEqual([vein.injury, vein.line, vein.place], [20, '9 cut − DR 1 = 8 × 2.5 = 20', 'neck vein']);
  assert.equal(hitOn('9 imp neck vein', foe({ max: 100 })).injury, 20);
  assert.equal(hitOn('9 pi- neck vein', foe({ max: 100 })).injury, 8);
  // an arm vein: never crippled, never capped
  const arm = hitOn('9 cut left arm vein', foe({ max: 12 }));
  assert.deepEqual([arm.injury, arm.crippled, arm.place], [16, false, 'left arm vein']);
  assert.equal(hitOn('9 imp leg vein', foe({ max: 100 })).injury, 12);
  // a hand joint at 12 HP: crippled over 3, capped at 4
  const joint = hitOn('9 cr left hand joint', foe({ max: 12 }));
  assert.deepEqual([joint.injury, joint.crippled, joint.place, joint.line], [4, true, 'left hand joint', '9 cr − DR 1 = 8, capped at 4 (left hand joint)']);
  assert.deepEqual([hitOn('4 cr hand joint', foe({ max: 12 })).injury, hitOn('4 cr hand joint', foe({ max: 12 })).crippled], [3, false]);
  const knee = hitOn('9 cut leg joint', foe({ max: 12 }));
  assert.deepEqual([knee.injury, knee.crippled], [5, true]);
});

test('Task 25: the spine takes DR 3 more; the nose and the spine are marked crippled', () => {
  const s = hitOn('12 cr spine', foe({ max: 100 }));
  assert.deepEqual([s.injury, s.line], [8, '12 cr − DR 4 (spine +3) = 8']);
  assert.equal(hitOn('12 imp spine', foe({ max: 100 })).injury, 16);
  assert.equal(hitOn('20 cr spine', foe({ max: 12 })).crippled, true);
  assert.equal(hitOn('12 cr spine', foe({ max: 12 })).crippled, false);
  const nose = hitOn('5 cr nose', foe({ max: 12 }));
  assert.deepEqual([nose.injury, nose.crippled], [4, true]);
  assert.equal(hitOn('4 cr nose', foe({ max: 12 })).crippled, false);
  // the ear: a face hit
  assert.equal(hitOn('9 cr right ear', foe({ dr: 3, faceOpen: true })).line, '9 cr − DR 0 (face open) = 9');
});

test('Task 25: a PC\'s DR for a new place is the place it sits in', () => {
  const sela = { max: 100, drByLocation: { skull: 4, face: 1, neck: 2, torso: 3, arm: 2, 'left hand': 5, hand: 1 } };
  assert.equal(hitOn('9 cr jaw', sela).line, '9 cr − DR 1 = 8');
  assert.equal(hitOn('9 cut neck vein', sela).line, '9 cut − DR 2 = 7 × 2.5 = 17');
  assert.equal(hitOn('9 cr left hand joint', sela).line, '9 cr − DR 5 = 4');
  assert.equal(hitOn('9 cr right hand joint', sela).line, '9 cr − DR 1 = 8');
  assert.equal(hitOn('9 cr spine', sela).line, '9 cr − DR 6 (spine +3) = 3');
});

test('Task 25: knockdown from the jaw, the nose and the spine', () => {
  // shock alone calls the roll at these places
  for (const place of ['jaw', 'nose', 'ear', 'spine']) assert.deepEqual(kinds(GC.cardForHit({ hp: 9, max: 12 }, { injury: 3, before: 12, location: place, type: 'cut' }, C)), ['knockdown'], place);
  // a major wound there
  assert.deepEqual(kinds(GC.cardForHit({ hp: 2, max: 12 }, { injury: 10, before: 12, location: 'spine', type: 'cut' }, C)), ['knockdown -5']);
  assert.deepEqual(kinds(GC.cardForHit({ hp: 2, max: 12 }, { injury: 10, before: 12, location: 'nose', type: 'cut' }, C)), ['knockdown -5']);
  // crushing to the jaw: one more
  assert.deepEqual(kinds(GC.cardForHit({ hp: 9, max: 12 }, { injury: 3, before: 12, location: 'jaw', type: 'cr' }, C)), ['knockdown -1']);
  assert.deepEqual(kinds(GC.cardForHit({ hp: 2, max: 12 }, { injury: 10, before: 12, location: 'jaw', type: 'cr' }, C)), ['knockdown -6']);
  // a neck vein is not a head hit
  assert.deepEqual(kinds(GC.cardForHit({ hp: 9, max: 12 }, { injury: 3, before: 12, location: 'neck vein', type: 'cut' }, C)), []);
});

test('Task 25: the location list, mildest first, Torso first', () => {
  const names = W.locationOrder.map((k) => `${W.locations[k].name} ${W.locations[k].penalty}`);
  assert.deepEqual(names, ['Torso 0', 'Arm -2', 'Leg -2', 'Groin -3', 'Vitals -3', 'Hand -4', 'Foot -4', 'Face -5', 'Neck -5',
    'Arm vein or artery -5', 'Leg vein or artery -5', 'Arm joint -5', 'Leg joint -5', 'Jaw -6', 'Skull -7', 'Ear -7', 'Nose -7',
    'Hand joint -7', 'Foot joint -7', 'Spine -8', 'Neck vein or artery -8', 'Eye -9']);
  assert.deepEqual(W.locationOrder.slice().sort(), Object.keys(W.locations).sort());
});

test('Task 25: each place\'s label carries the type\'s multiplier, or says the type cannot hit it', () => {
  assert.deepEqual(GC.locationOption(W, 'neck', 'cut'), { label: 'Neck −5 · ×2', disabled: false });
  assert.deepEqual(GC.locationOption(W, 'neck', 'cr'), { label: 'Neck −5 · ×1.5', disabled: false });
  assert.deepEqual(GC.locationOption(W, 'vitals', 'imp'), { label: 'Vitals −3 · ×3', disabled: false });
  assert.deepEqual(GC.locationOption(W, 'eye', 'cr'), { label: 'Eye −9 · not for cr', disabled: true });
  assert.deepEqual(GC.locationOption(W, 'torso', null), { label: 'Torso 0', disabled: false });
  assert.deepEqual(GC.locationOption(W, 'torso', 'cr'), { label: 'Torso 0 · ×1', disabled: false });
});

test('Task 25: for every type and place, the label\'s multiplier is the one the working uses', () => {
  for (const type of Object.keys(W.types)) {
    for (const place of W.locationOrder) {
      const opt = GC.locationOption(W, place, type);
      const at = GC.woundingAt(W, place, type);
      if (opt.disabled) { assert.equal(at.can, false, `${type} ${place}`); assert.equal(M.parseEntry(`99 ${type} ${place}`, GURPS), null, `${type} ${place}`); continue; }
      const m = /×([\d.]+)$/.exec(opt.label);
      assert.ok(m, `${type} ${place}: ${opt.label}`);
      // DR 0, no max: the working's injury is the damage times the label's figure
      const out = gurpsInjury({ type, location: place, n: 100 }, { dr: 0, max: null }, W);
      // the skull's and the spine's own DR comes off first
      const loc = W.locations[place];
      const extra = loc.dr && type !== 'fat' && !(loc.except || []).includes(type) ? loc.dr : 0;
      const want = type === 'fat' ? 100 : Math.floor((100 - extra) * Number(m[1]));
      assert.equal(out.injury, want, `${type} ${place}: ${opt.label} / ${out.line}`);
      assert.equal(Number(m[1]), at.mult, `${type} ${place}`);
    }
  }
});

// ---- Task 25 fix round 1 ----

test('Task 25 fix 1: a crippled spine offers Stunned and Prone outright, with no roll', () => {
  // 14 cut to the spine at 10 HP: DR 3 from the vertebrae, 11 x 1.5 = 16, over 10
  const hit = hitOn('14 cut spine', foe({ dr: 0, max: 10 }));
  assert.deepEqual([hit.injury, hit.crippled], [16, true]);
  const out = GC.cardForHit({ hp: -6, max: 10 }, { injury: 16, before: 10, location: 'spine', type: 'cut', crippled: true }, C);
  const k = out.lines.find((l) => l.kind === 'knockdown');
  assert.ok(k, JSON.stringify(out.lines));
  assert.deepEqual(k.offers, ['stunned']);
  assert.equal(k.noRoll, true);
  assert.equal(GC.lineTarget(k, { ht: 10 }), null);
  assert.equal(GC.lineStat(k), null);
  assert.equal(GC.lineText(k, { ht: 10 }, C), 'Knockdown: automatic (spine crippled)');
  // nothing to roll; the card waits on its offer
  assert.deepEqual(out.lines.map((l) => l.kind), ['knockdown']);
  assert.equal(GC.nextLine({ lines: out.lines }, C), -1);
  assert.equal(GC.cardDone({ lines: out.lines }, C), false);
  // not crippled: the roll at −5 as before
  assert.deepEqual(kinds(GC.cardForHit({ hp: 2, max: 12 }, { injury: 10, before: 12, location: 'spine', type: 'cut' }, C)), ['knockdown -5']);
});

test('Task 25 fix 1: a groin hit names what a male target takes; nothing is applied to every target', () => {
  const cr = hitOn('9 cr groin', foe({ max: 100 }));
  assert.equal(cr.line, '9 cr − DR 1 = 8 (groin, crushing: a male target takes double shock (max 8) and knockdown −5)');
  assert.equal(hitOn('9 cut groin', foe({ max: 100 })).line, '9 cut − DR 1 = 8 × 1.5 = 12 (groin: a male target has knockdown −5)');
  // shock is the usual for every target
  assert.equal(GC.cardForHit({ hp: 96, max: 100 }, { injury: 4, before: 100, location: 'groin', type: 'cr' }, C).shock, 0);
  assert.equal(GC.cardForHit({ hp: 8, max: 12 }, { injury: 4, before: 12, location: 'groin', type: 'cr' }, C).shock, 4);
  // a major wound to the groin: the roll unmodified, its line saying what a male target takes
  const out = GC.cardForHit({ hp: 2, max: 12 }, { injury: 10, before: 12, location: 'groin', type: 'cr' }, C);
  assert.deepEqual(kinds(out), ['knockdown']);
  assert.equal(GC.lineText(out.lines[0], { ht: 10 }, C), 'Knockdown: HT 10 (groin, crushing: a male target takes double shock (max 8) and knockdown −5)');
});

test('Task 25 fix 1: toxic damage to the skull gets no −10 to knockdown', () => {
  assert.deepEqual(kinds(GC.cardForHit({ hp: 2, max: 12 }, { injury: 10, before: 12, location: 'skull', type: 'tox' }, C)), ['knockdown']);
  assert.deepEqual(kinds(GC.cardForHit({ hp: 2, max: 12 }, { injury: 10, before: 12, location: 'skull', type: 'cr' }, C)), ['knockdown -10']);
});

test('Task 25 fix 1: the damage may come last when none leads', () => {
  const hit = (t) => M.parseEntry(t, GURPS);
  assert.deepEqual(hit(' cr jaw 3'), { pool: 'hp', kind: 'damage', n: 3, hit: { type: 'cr', location: 'jaw', side: null } });
  assert.deepEqual(hit('cut left hand joint 2d+1'), { pool: 'hp', kind: 'damage', n: null, dice: '2d+1', hit: { type: 'cut', location: 'hand joint', side: 'left' } });
  assert.deepEqual(hit('imp vitals 9'), hit('9 imp vitals'));
  // one amount only; a place with no type still refused
  for (const bad of ['9 cr jaw 3', 'jaw 3', 'cr jaw 3 4']) assert.equal(hit(bad), null, bad);
  // the words back with the amount first
  assert.equal(M.hitText(M.hitWords('cr jaw 3', GURPS)), '3 cr jaw');
});

// #916: the panel's Damage / healing controls build the row box's entry, read back, and say what it did
test('panelEntry builds the entry the box takes, for every system: damage, healing, temp HP, a pool, a GURPS hit', () => {
  const dnd = M.DND_FIGHT_RULES;
  assert.equal(M.panelEntry({ amount: '12', kind: 'damage' }, dnd), '12');
  assert.equal(M.panelEntry({ amount: ' -12 ', kind: 'damage' }, dnd), '12', 'the sign is the button\'s');
  assert.equal(M.panelEntry({ amount: '5', kind: 'heal' }, dnd), '+5');
  assert.equal(M.panelEntry({ amount: '5', kind: 'temp' }, dnd), 't5');
  assert.equal(M.panelEntry({ amount: '', kind: 'damage' }, dnd), '');
  assert.deepEqual(M.parseEntry(M.panelEntry({ amount: '5', kind: 'temp' }, dnd), dnd), { pool: 'temp', kind: 'temp', n: 5 });
  // a pool by its letter; a pool the system has not is HP
  assert.equal(M.panelEntry({ amount: '3', kind: 'damage', pool: 'san' }, COC), 's-3');
  assert.equal(M.panelEntry({ amount: '3', kind: 'heal', pool: 'mp' }, COC), 'm+3');
  assert.equal(M.panelEntry({ amount: '3', kind: 'damage', pool: 'fp' }, GURPS), 'f-3');
  assert.equal(M.panelEntry({ amount: '3', kind: 'damage', pool: 'er' }, GURPS), 'e-3');
  assert.equal(M.panelEntry({ amount: '3', kind: 'damage', pool: 'fp' }, dnd), '3');
  // CoC's dice go as typed
  assert.equal(M.panelEntry({ amount: '1D6+DB', kind: 'damage' }, COC), '1D6+DB');
  // GURPS: a type, a place (the torso is no place word), a side only for a sided place; a place with no type is raw
  assert.equal(M.panelEntry({ amount: '9', kind: 'damage', type: 'cut', location: 'skull' }, GURPS), '9 cut skull');
  assert.equal(M.panelEntry({ amount: '9', kind: 'damage', type: 'cut', location: 'torso' }, GURPS), '9 cut');
  assert.equal(M.panelEntry({ amount: '9', kind: 'damage', type: 'imp', location: 'arm', side: 'left' }, GURPS), '9 imp left arm');
  assert.equal(M.panelEntry({ amount: '9', kind: 'damage', type: 'imp', location: 'skull', side: 'left' }, GURPS), '9 imp skull');
  assert.equal(M.panelEntry({ amount: '9', kind: 'damage', location: 'skull' }, GURPS), '9');
  assert.equal(M.panelEntry({ amount: '2d+1', kind: 'damage', type: 'cr', location: 'jaw' }, GURPS), '2d+1 cr jaw');
  assert.equal(M.panelEntry({ amount: '9', kind: 'heal', type: 'cut', location: 'skull' }, GURPS), '+9');
  // every one the parser reads as the hit it was built from
  assert.deepEqual(M.parseEntry('9 imp left arm', GURPS).hit, { type: 'imp', location: 'arm', side: 'left' });
});

test('panelParts reads back every entry panelEntry builds; words it cannot place stay whole', () => {
  const cases = [
    [GURPS, { amount: '9', kind: 'damage', type: 'imp', location: 'arm', side: 'left' }],
    [GURPS, { amount: '2d+1', kind: 'damage', type: 'cr', location: 'jaw' }],
    [GURPS, { amount: '3', kind: 'damage', pool: 'fp' }],
    [GURPS, { amount: '12', kind: 'damage' }],
    [COC, { amount: '1D6+DB', kind: 'damage' }],
    [COC, { amount: '4', kind: 'damage', pool: 'san' }],
  ];
  for (const [rules, p] of cases) {
    const entry = M.panelEntry(p, rules);
    const back = M.panelParts(entry, rules);
    assert.equal(M.panelEntry({ ...back, kind: p.kind }, rules), entry, entry);
  }
  assert.deepEqual(M.panelParts('+5', GURPS), { amount: '5', pool: 'hp', type: null, location: null, side: null });
  assert.deepEqual(M.panelParts('', GURPS), { amount: '', pool: 'hp', type: null, location: null, side: null });
  assert.equal(M.panelParts('9 cut banana', GURPS).amount, '9 cut banana');
});

test('entryPreview says what the entry did, from the row before and after the reducer', () => {
  const before = { hp: 20, temp: 0, half: false };
  assert.equal(M.entryPreview(before, { hp: 14, temp: 0 }, { pool: 'hp', kind: 'damage', n: 6 }, M.DND_FIGHT_RULES), '6 damage: HP 20 \u2192 14');
  assert.equal(M.entryPreview({ ...before, half: true }, { hp: 17, temp: 0 }, { pool: 'hp', kind: 'damage', n: 6 }, M.DND_FIGHT_RULES), '6 damage (\u00bd): HP 20 \u2192 17');
  assert.equal(M.entryPreview({ hp: 3, max: 20 }, { hp: 8, max: 20 }, { pool: 'hp', kind: 'heal', n: 5 }, M.DND_FIGHT_RULES), 'Heal 5: HP 3 \u2192 8');
  assert.equal(M.entryPreview({ hp: 20, max: 20 }, { hp: 20, max: 20 }, { pool: 'hp', kind: 'heal', n: 5 }, M.DND_FIGHT_RULES), 'Heal 5: no change');
  assert.equal(M.entryPreview({ hp: 20, temp: 0 }, { hp: 20, temp: 5 }, { pool: 'temp', kind: 'temp', n: 5 }, M.DND_FIGHT_RULES), 'Temp HP 5: temp HP 0 \u2192 5');
  assert.equal(M.entryPreview({ hp: 10, fp: 12 }, { hp: 10, fp: 9 }, { pool: 'fp', kind: 'damage', n: 3 }, GURPS), 'FP \u22123: FP 12 \u2192 9');
  // GURPS's hit: the place, the reducer's working line, and HP going below zero
  const hit = { line: '12 cut \u2212 DR 0 = 12 \u00d7 4 = 48', location: 'skull', side: null, type: 'cut', injury: 48 };
  assert.equal(M.entryPreview({ hp: 11 }, { hp: -37, hit }, { pool: 'hp', kind: 'damage', n: 12, hit: { type: 'cut', location: 'skull' } }, GURPS),
    'Skull: 12 cut \u2212 DR 0 = 12 \u00d7 4 = 48. HP 11 \u2192 \u221237');
  assert.equal(M.entryPreview(null, { hp: 1 }, { pool: 'hp', kind: 'damage', n: 1 }, GURPS), '');
});

// Task 13 (the Stage): one note, several foes.
test('more adds a numbered copy of a named note with its figures', () => {
  const start = M.rowsForFight({ model, derived: derivedOf(), state: here, beatKey: 'b1', idBase: 'a' });
  const gilt1 = start.rows.find((x) => x.note === 'NPCs/Gilt.md');
  // a named NPC refuses a second by name, but More makes the numbered copy
  assert.ok(M.joinRows({ model, derived: derivedOf(), state: here, fight: { groups: start.groups, rows: start.rows, thresholds: [] }, add: { cast: 'NPCs/Gilt.md' }, idBase: 'j' }).refused);
  const r = M.joinRows({ model, derived: derivedOf(), state: here, fight: { groups: start.groups, rows: start.rows, thresholds: [] }, add: { more: 'NPCs/Gilt.md' }, idBase: 'j' });
  assert.equal(r.refused, null);
  assert.equal(r.rows.length, 1);
  assert.equal(r.rows[0].note, 'NPCs/Gilt.md');
  assert.equal(r.rows[0].copy, (gilt1.copy || 1) + 1);
  assert.equal(r.rows[0].ac, gilt1.ac);
  assert.equal(r.rows[0].hp, gilt1.hp);
  assert.equal(r.rows[0].in, true);
  // a count makes that many, numbered on
  const three = M.joinRows({ model, derived: derivedOf(), state: here, fight: { groups: start.groups, rows: start.rows.concat(r.rows), thresholds: [] }, add: { more: 'NPCs/Gilt.md', count: 2 }, idBase: 'k' });
  assert.deepEqual(three.rows.map((x) => x.copy), [3, 4]);
  // nobody to copy, or a PC: refused, nothing made
  const none = M.joinRows({ model, derived: derivedOf(), state: here, fight: { groups: start.groups, rows: [], thresholds: [] }, add: { more: 'NPCs/Gilt.md' }, idBase: 'j' });
  assert.ok(none.refused);
  assert.ok(M.joinRows({ model, derived: derivedOf(), state: here, fight: { groups: start.groups, rows: start.rows, thresholds: [] }, add: { more: kael }, idBase: 'j' }).refused);
});

test('a copy keeps the beat figures its first row had', () => {
  const start = M.rowsForFight({ model, derived: derivedOf(), state: here, beatKey: 'b1', idBase: 'a' });
  const imp1 = start.rows.find((x) => x.note === 'Creatures/Imp.md');
  const r = M.joinRows({ model, derived: derivedOf(), state: here, fight: { groups: start.groups, rows: start.rows, thresholds: [] }, add: { more: 'Creatures/Imp.md' }, idBase: 'j' });
  assert.equal(r.rows[0].foeKey, imp1.foeKey);
  assert.equal(r.rows[0].hp, imp1.hp);
});

// The GM's fight (2026-12-06): Operative 2 made by +1, figures typed into 1 and Same for all, then +1 on 2 made a 3
// with none. A copy takes the figures the clicked row holds now; never its damage, statuses or turn.
test('+1 copies the figures the clicked row holds now, typed ones included, and nothing that happened to it', () => {
  const start = M.rowsForFight({ model, derived: derivedOf(), state: here, beatKey: 'b1', idBase: 'a' });
  const gilt1 = start.rows.find((x) => x.note === 'NPCs/Gilt.md');
  // typed at the table, then hurt, Prone, acted, two death saves
  Object.assign(gilt1, { max: 40, hp: 12, ac: 17, mod: 3, typedKeys: { max: true, ac: true, ini: true }, typed: true, conds: ['Prone'], exhaustion: 2,
    conc: true, turned: true, ini: 19, ds: { s: 1, f: 1 }, temp: 5, seen: true });
  const fight = (rows) => ({ groups: start.groups, rows, thresholds: [] });
  const two = M.joinRows({ model, derived: derivedOf(), state: here, fight: fight(start.rows), add: { more: 'NPCs/Gilt.md', from: gilt1.id }, idBase: 'j' }).rows[0];
  assert.deepEqual([two.max, two.hp, two.ac, two.mod], [40, 40, 17, 3], 'the typed figures, HP full');
  assert.deepEqual(two.typedKeys, { max: true, ac: true }, 'typed stays typed; a rolled initiative is not a figure');
  assert.deepEqual([two.conds, two.exhaustion, two.conc, two.temp, two.ds, two.out], [[], 0, false, 0, { s: 0, f: 0 }, false], 'nothing that happened to it');
  assert.ok(!two.turned && !two.typed && two.ini === null, 'no turn, no initiative');
  assert.deepEqual([two.start.hp, two.start.max], [40, 40]);
  // +1 on the copy (hurt itself): the third has the same figures
  two.hp = 3;
  const rows2 = start.rows.concat(two);
  const three = M.joinRows({ model, derived: derivedOf(), state: here, fight: fight(rows2), add: { more: 'NPCs/Gilt.md', from: two.id }, idBase: 'k' }).rows[0];
  assert.deepEqual([three.copy, three.max, three.hp, three.ac, three.mod], [3, 40, 40, 17, 3]);
  // a figure the clicked row lacks comes from the line its first row came from
  const blank = { ...two, ac: null };
  const four = M.joinRows({ model, derived: derivedOf(), state: here, fight: fight(start.rows.concat(blank)), add: { more: 'NPCs/Gilt.md', from: blank.id }, idBase: 'l' }).rows[0];
  const fromLine = M.joinRows({ model, derived: derivedOf(), state: here, fight: fight(M.rowsForFight({ model, derived: derivedOf(), state: here, beatKey: 'b1', idBase: 'a' }).rows), add: { more: 'NPCs/Gilt.md' }, idBase: 'm' }).rows[0];
  assert.equal(four.ac, fromLine.ac);
  assert.equal(four.max, 40);
  // with no row named, the note's first row is copied (a face x2 on a panel)
  const any = M.joinRows({ model, derived: derivedOf(), state: here, fight: fight(rows2), add: { more: 'NPCs/Gilt.md' }, idBase: 'n' }).rows[0];
  assert.deepEqual([any.max, any.ac], [40, 17]);
});

test('the planned foes of a beat join alone: no PCs, no groups', () => {
  const start = M.rowsForFight({ model, derived: derivedOf(), state: here, beatKey: 'nope', at: 'b1', idBase: 'a' });
  assert.equal(start.rows.filter((x) => x.kind === 'foe').length, 0);
  const r = M.joinRows({ model, derived: derivedOf(), state: here, fight: { groups: ['b1'], rows: start.rows, thresholds: [] }, add: { beat: 'b1', foesOnly: true }, idBase: 'p' });
  assert.ok(r.rows.some((x) => x.note === 'Creatures/Wyrm.md'));
  assert.ok(r.rows.every((x) => x.kind !== 'pc'));
  assert.deepEqual(r.tick, []);
  assert.deepEqual(r.groups, []);
});

test('the planned foes skip a note the fight already holds, once for each', () => {
  const start = M.rowsForFight({ model, derived: derivedOf(), state: here, beatKey: 'nope', at: 'b1', idBase: 'a' });
  const imp = M.joinRows({ model, derived: derivedOf(), state: here, fight: { groups: ['b1'], rows: start.rows, thresholds: [] }, add: { cast: 'Creatures/Imp.md' }, idBase: 'i' });
  const meph = M.joinRows({ model, derived: derivedOf(), state: here, fight: { groups: ['b1'], rows: start.rows.concat(imp.rows), thresholds: [] }, add: { cast: 'Creatures/Mephit.md' }, idBase: 'm' });
  const have = start.rows.concat(imp.rows, meph.rows);
  const r = M.joinRows({ model, derived: derivedOf(), state: here, fight: { groups: ['b1'], rows: have, thresholds: [] }, add: { beat: 'b1', foesOnly: true }, idBase: 'p' });
  assert.equal(r.rows.filter((x) => x.note === 'Creatures/Imp.md').length, 0);
  assert.equal(r.rows.filter((x) => x.note === 'Creatures/Mephit.md').length, 1, 'the beat plans two; one is there');
  assert.ok(r.rows.some((x) => x.note === 'Creatures/Wyrm.md'));
  const again = M.joinRows({ model, derived: derivedOf(), state: here, fight: { groups: ['b1'], rows: have.concat(r.rows), thresholds: [] }, add: { beat: 'b1', foesOnly: true }, idBase: 'q' });
  assert.equal(again.rows.length, 0, 'nothing left to offer');
});

test('the planned foes: a removed planned copy comes back as its own key, and the kept one is not counted twice', () => {
  const start = M.rowsForFight({ model, derived: derivedOf(), state: here, beatKey: 'b1', idBase: 'a' });
  const meph = start.rows.filter((x) => x.note === 'Creatures/Mephit.md');
  assert.equal(meph.length, 2, 'the beat plans two');
  assert.notEqual(meph[0].foeKey, meph[1].foeKey);
  const rows = start.rows.filter((x) => x.id !== meph[0].id);
  const r = M.joinRows({ model, derived: derivedOf(), state: here, fight: { groups: ['b1'], rows, thresholds: [] }, add: { beat: 'b1', foesOnly: true }, idBase: 'p' });
  const back = r.rows.filter((x) => x.note === 'Creatures/Mephit.md');
  assert.equal(back.length, 1);
  assert.equal(back[0].foeKey, meph[0].foeKey, 'the removed one, not a second of the kept key');
});

// Sol final review: one down rule for the players' "Down" and the GM's "dropped" jot, the system's own
test('isDown: GURPS keeps a row up at 0 HP until Unconscious or Out; CoC and D&D keep Out or 0 HP', () => {
  const { systemFor } = require('../lib/run-sheet/systems');
  const woundOf = (id) => systemFor(id).describe().players.wound;
  const g = woundOf('gurps-4e');
  assert.equal(M.isDown({ hp: 0, max: 10, conds: [] }, g), false, 'HT to stay conscious passed');
  assert.equal(M.isDown({ hp: -4, max: 10, conds: ['Stunned'] }, g), false);
  assert.equal(M.isDown({ hp: 0, max: 10, conds: ['Unconscious'] }, g), true);
  assert.equal(M.isDown({ hp: 3, max: 10, conds: ['Mortal wound'] }, g), true);
  assert.equal(M.isDown({ hp: 5, max: 10, out: true }, g), true);
  // PRENTICE FS review, M2: -5xHP is automatic death (B419), down with no status or Out yet
  assert.equal(M.isDown({ hp: -50, max: 10, conds: [] }, g), true, 'at -5xHP');
  assert.equal(M.isDown({ hp: -61, max: 10, conds: [] }, g), true, 'below it');
  assert.equal(M.isDown({ hp: -49, max: 10, conds: [] }, g), false, 'just above it: still HT rolls');
  assert.equal(M.isDown({ hp: -50, conds: [] }, g), false, 'no max: no line to judge by');
  for (const id of ['coc-7e', 'dnd-5e-2024']) {
    const w = woundOf(id);
    assert.equal(M.isDown({ hp: 0, max: 10, conds: [] }, w), true, id);
    assert.equal(M.isDown({ hp: 1, max: 10, conds: ['Unconscious'] }, w), false, `${id}: the players' rule as before`);
    assert.equal(M.isDown({ hp: 4, max: 10, out: true }, w), true, id);
  }
  assert.equal(M.isDown(null, g), false);
});

// #990: the party's companions standing at the fight's group join it as ally rows, ticked in and seen.
const dog = 'Creatures/Dog.md';
const withDog = { ...model, companions: [{ note: dog, name: 'Ash Hound' }], cast: model.cast.concat({ note: dog, name: 'Ash Hound', type: 'creature', foe: null }) };
const at = (b, spot = null) => ({ beat: b, spot });
const stand = (comp) => ({ ...here, positions: { ...here.positions, ...(comp ? { [dog]: { ...comp, companion: true } } : {}) } });

test('a companion standing with the PCs joins the fight ticked in, seen, as an ally, after the PCs and before the foes', () => {
  const r = M.rowsForFight({ model: withDog, derived: derivedOf(), state: stand(at('b1')), beatKey: 'b1', idBase: 'a1' });
  const rows = r.rows.filter((x) => x.note === dog);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].kind, 'ally');
  assert.equal(rows[0].in, true);
  assert.equal(rows[0].seen, true);
  assert.equal(rows[0].name, 'Ash Hound');
  const idx = (n) => r.rows.findIndex((x) => x.note === n);
  assert.ok(idx('Characters/Nim.md') < idx(dog) && idx(dog) < idx('Creatures/Wyrm.md'), 'PCs, then companions, then foes');
  assert.equal(new Set(r.rows.map((x) => x.id)).size, r.rows.length);
});

test('a companion placed elsewhere, or not placed, is not in the fight', () => {
  for (const s of [stand(at('b2', 'b2.spot.a')), stand({ off: true }), stand(null)]) {
    const r = M.rowsForFight({ model: withDog, derived: derivedOf(), state: s, beatKey: 'b1', idBase: 'a1' });
    assert.ok(!r.rows.some((x) => x.note === dog));
  }
});

test('a companion the beat already lists as a foe is one row, the beat\'s', () => {
  const listed = { key: 'b1.foe.dog', note: dog, name: 'Ash Hound', ally: true, ac: 11, hp: 13, init: 2 };
  const beat = { ...gate, foes: [listed] };
  const r = M.rowsForFight({ model: withDog, derived: derivedOf({ beats: [beat, hub] }), state: stand(at('b1')), beatKey: 'b1', idBase: 'a1' });
  const rows = r.rows.filter((x) => x.note === dog);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].foeKey, 'b1.foe.dog');
});

test('a place fight takes the companion standing at the place', () => {
  const s = { ...here, positions: { ...here.positions, [dog]: { beat: 'b2', spot: 'b2.spot.a', companion: true } } };
  const r = M.rowsForFight({ model: withDog, derived: derivedOf(), state: s, beatKey: 'b2', at: 'b2.spot.a', idBase: 'a1' });
  const row = r.rows.find((x) => x.note === dog);
  assert.ok(row && row.in && row.kind === 'ally');
  const away = M.rowsForFight({ model: withDog, derived: derivedOf(), state: s, beatKey: 'b2', at: 'b2.spot.b', idBase: 'a1' });
  assert.ok(!away.rows.some((x) => x.note === dog));
});

test('Add of a group brings its standing companion; a row already there is ticked in, never doubled', () => {
  const s = stand(at('b2', 'b2.spot.a'));
  const fight = { rows: [], groups: ['b1'], thresholds: [] };
  const j = M.joinRows({ model: withDog, derived: derivedOf(), state: s, fight, add: { group: 'b2.spot.a' }, idBase: 'j' });
  const made = j.rows.filter((x) => x.note === dog);
  assert.equal(made.length, 1);
  assert.ok(made[0].in && made[0].kind === 'ally' && made[0].seen);
  const benched = { ...made[0], id: 'old', in: false };
  const again = M.joinRows({ model: withDog, derived: derivedOf(), state: s, fight: { ...fight, rows: [benched] }, add: { group: 'b2.spot.a' }, idBase: 'k' });
  assert.ok(!again.rows.some((x) => x.note === dog));
  assert.ok(again.tick.includes('old'));
  const elsewhere = M.joinRows({ model: withDog, derived: derivedOf(), state: stand(at('b1')), fight, add: { group: 'b2.spot.a' }, idBase: 'j' });
  assert.ok(!elsewhere.rows.some((x) => x.note === dog));
});

// #990 review (CodeRabbit): a contingency listing a creature companion already in the fight under another key makes no
// second row; a statless NPC companion standing at a place that lists it among its people joins ticked in, seen, ally.
test('a contingency listing the companion under its own key adds no second row of a creature companion in the fight', () => {
  const s = stand(at('b1'));
  const started = M.rowsForFight({ model: withDog, derived: derivedOf(), state: s, beatKey: 'b1', idBase: 'a1' });
  assert.equal(started.rows.filter((x) => x.note === dog).length, 1);
  const cont = { key: 'b3', title: 'Contingency', spots: [], contingency: true, foes: [{ key: 'b3.foe.dog', note: dog, name: 'Ash Hound', ally: false, ac: 11, hp: 13, init: 2 }, { ...imp, key: 'b3.foe.imp' }] };
  const fight = { rows: started.rows, groups: ['b1'], thresholds: [] };
  const j = M.joinRows({ model: withDog, derived: derivedOf({ beats: [gate, hub, cont] }), state: s, fight, add: { beat: 'b3' }, idBase: 'j' });
  assert.equal(j.rows.filter((x) => x.note === dog).length, 0);
  assert.equal(j.rows.filter((x) => x.note === 'Creatures/Imp.md').length, 1, 'a non-companion foe still joins');
});

test('a statless NPC companion standing at a place that lists it among its people joins ticked in, seen, as an ally', () => {
  const npcDog = 'NPCs/Hand.md';
  const mdl = { ...model, companions: [{ note: npcDog, name: 'Old Hand' }], cast: model.cast.concat({ note: npcDog, name: 'Old Hand', type: 'npc', foe: null }) };
  const yard = { key: 'b9', title: 'The Yard', spots: [], foes: [], placeBeat: true, who: [{ note: npcDog }] };
  const s = { ...here, positions: { ...here.positions, [npcDog]: { beat: 'b9', spot: null, companion: true } } };
  const d = derivedOf({ beats: [gate, hub, yard] });
  const j = M.joinRows({ model: mdl, derived: d, state: s, fight: { rows: [], groups: ['b1'], thresholds: [] }, add: { group: 'b9' }, idBase: 'j' });
  const r = j.rows.find((x) => x.note === npcDog);
  assert.ok(r, 'a row');
  assert.equal(j.rows.filter((x) => x.note === npcDog).length, 1);
  assert.ok(r.in && r.seen && r.kind === 'ally', JSON.stringify([r.in, r.seen, r.kind]));
  const f = M.rowsForFight({ model: mdl, derived: d, state: s, beatKey: 'b9', idBase: 'a' });
  const r2 = f.rows.find((x) => x.note === npcDog);
  assert.ok(r2 && r2.in && r2.seen && r2.kind === 'ally', 'a new fight there too');
});
