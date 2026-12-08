'use strict';
// The party's companions on the run sheet (#982): every living `companion: true` npc or creature is in the party beside
// the PCs, placed on a scene as a PC is, and up on the players' screen with the PCs it stands with, named by the one rule
// for a person there.
const { describe, it, after } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { buildIndex } = require('../lib/run-sheet/notes');
const { readCompanions } = require('../lib/run-sheet/companions');
const { readRunSheet } = require('../lib/run-sheet/read');
const RS = require('../lib/run-sheet/web/state');
const Show = require('../lib/run-sheet/web/show');
const { forPlayers } = require('../lib/run-sheet/players');
const { renderPlayers } = require('../lib/run-sheet/web/players/render');

const made = [];
const mkTmp = (prefix) => { const d = fs.mkdtempSync(path.join(os.tmpdir(), prefix)); made.push(d); return d; };
after(() => { for (const d of made) fs.rmSync(d, { recursive: true, force: true }); });

const write = (dir, rel, text) => {
  const f = path.join(dir, ...rel.split('/'));
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f, text);
};
const npc = (fm, body = '') => `---\n${fm}\n---\n\n${body}`;

describe('the party\'s companions: who they are', () => {
  it('reads companion: as the site does, npcs and creatures only, the living only', () => {
    const dir = mkTmp('rs-comp-');
    write(dir, 'NPCs/Yes.md', npc('name: Yes Bool\ntype: npc\ncompanion: true'));
    write(dir, 'NPCs/Word.md', npc('name: Yes Word\ntype: npc\ncompanion: "yes"'));
    write(dir, 'NPCs/Caps.md', npc('name: Yes Caps\ntype: NPC\ncompanion: "True"'));
    write(dir, 'NPCs/One.md', npc('name: Yes One\ntype: npc\ncompanion: 1'));
    write(dir, 'NPCs/On.md', npc('name: Yes On\ntype: npc\ncompanion: "on"'));
    write(dir, 'Creatures/Pip.md', npc('type: creature\ncompanion: true', '# Pip the Owl\n'));
    write(dir, 'NPCs/No.md', npc('name: No Bool\ntype: npc\ncompanion: false'));
    write(dir, 'NPCs/Maybe.md', npc('name: No Maybe\ntype: npc\ncompanion: maybe'));
    write(dir, 'NPCs/Zero.md', npc('name: No Zero\ntype: npc\ncompanion: 0'));
    write(dir, 'NPCs/None.md', npc('name: No Field\ntype: npc'));
    write(dir, 'PCs/Ada.md', npc('name: Ada PC\ntype: pc\ncompanion: true'));
    write(dir, 'Places/Inn.md', npc('name: The Inn\ntype: location\ncompanion: true'));
    write(dir, 'NPCs/Gone.md', npc('name: Dead By Status\ntype: npc\ncompanion: true\nstatus: dead'));
    write(dir, 'NPCs/Fated.md', npc('name: Dead By Fate\ntype: npc\ncompanion: true\nstatus: alive',
      '## GM Notes\n\n### Behind the Scenes\n\n- **Dead.** Fell at the pass.\n'));
    write(dir, 'NPCs/Spared.md', npc('name: Alive By Fate\ntype: npc\ncompanion: true\nstatus: dead',
      '## GM Notes\n\n### Behind the Scenes\n\n- **Alive, hidden.** The body was another man.\n'));
    write(dir, 'NPCs/Broken.md', '---\nname: [Broken\ntype: npc\ncompanion: true\n---\n');
    write(dir, 'NPCs/Plain_Stem.md', npc('type: npc\ncompanion: true'));
    const got = readCompanions(buildIndex(dir));
    assert.deepEqual(got.map((c) => c.name),
      ['Alive By Fate', 'Pip the Owl', 'Plain Stem', 'Yes Bool', 'Yes Caps', 'Yes On', 'Yes One', 'Yes Word']);
    for (const c of got) assert.deepEqual(Object.keys(c).sort(), ['name', 'note', 'portrait']);
    assert.equal(got.find((c) => c.name === 'Pip the Owl').note, 'Creatures/Pip.md');
  });

  it('a vault with none reads an empty list, and the sheet places nobody new', () => {
    const dir = mkTmp('rs-comp-none-');
    write(dir, 'NPCs/Ben.md', npc('name: Ben\ntype: npc'));
    assert.deepEqual(readCompanions(buildIndex(dir)), []);
  });
});

// The players' fixture: Ada and Ben are the PCs, Lucan Grey the party's companion (it carries a gm alias and GM notes).
const FIXTURE = path.join(__dirname, 'fixtures', 'run-sheet-players');
const PLAN = 'Chapters/Chapter 1/Sessions/Session 03/Session 03 - Next - Plan.md';
const ADA = 'Characters/PCs/Ada Moss.md';
const BEN = 'Characters/PCs/Ben Hart.md';
const LUCAN = 'Characters/NPCs/Lucan Grey.md';
const model = readRunSheet(FIXTURE, PLAN, { party: [ADA, BEN] });
const FIGHT = model.beats.find((b) => b.title === 'Ashfall Reckoning');
const HUB = model.beats.find((b) => b.spots.length > 1);
const [SPOT1, SPOT2] = HUB.spots.map((s) => s.key);

const picId = (p) => crypto.createHash('sha256').update(p).digest('hex').slice(0, 20);
// the players have seen Lucan (on the player site, say): his name is theirs; `model` itself leaves him unseen
const seenModel = { ...model, seenFrom: { [LUCAN]: 'on the player site' } };
const view = (s, m = seenModel) => forPlayers(m, s, { withheldWords: m.withheldWords, campaign: m.campaign, picId });
let n = 0;
const T0 = Date.parse('2026-12-02T19:00:00.000Z');
const now = () => new Date(T0 + (++n) * 60000).toISOString();
const fresh = () => RS.emptyState({ stateId: 's', session: 'x', plan: PLAN });
const act = (s, a) => RS.reduce(s, { id: `a${++n}`, ...a }, now());
const move = (s, who, beat, spot) => act(s, { type: 'move', pc: who, to: { beat: beat.key, spot: spot || null, title: beat.title } });

const made2 = [];
after(() => { for (const d of made2) fs.rmSync(d, { recursive: true, force: true }); });
// The fixture with Lucan's note changed, read again.
function withLucan(edit) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rs-comp-view-'));
  made2.push(dir);
  fs.cpSync(FIXTURE, dir, { recursive: true });
  const file = path.join(dir, ...LUCAN.split('/'));
  fs.writeFileSync(file, edit(fs.readFileSync(file, 'utf8')));
  return readRunSheet(dir, PLAN, { party: [ADA, BEN] });
}

describe('the party\'s companions: the model', () => {
  it('the model carries the companions apart from the PCs, each with a note entry for both screens', () => {
    assert.deepEqual(model.companions.map((c) => c.note), [LUCAN]);
    assert.equal(model.companions[0].name, 'Lucan Grey');
    assert.ok(!model.pcs.some((p) => p.note === LUCAN), 'never a PC');
    assert.equal(model.notes[LUCAN].named, true);
  });
  it('a dead companion is out of the party', () => {
    const m = withLucan((t) => t.replace('companion: true', 'companion: true\nstatus: dead'));
    assert.deepEqual(m.companions, []);
  });
});

describe('the party\'s companions: placing them', () => {
  it('a companion is placed, moved and taken off as a PC is', () => {
    let s = move(fresh(), LUCAN, FIGHT);
    assert.deepEqual(s.positions[LUCAN], { beat: FIGHT.key, spot: null });
    s = move(s, LUCAN, HUB, SPOT1);
    assert.deepEqual(s.positions[LUCAN], { beat: HUB.key, spot: SPOT1 });
    s = act(s, { type: 'move', pc: LUCAN, to: 'off' });
    assert.ok(!(LUCAN in s.positions), 'not placed');
  });

  it('a companion stands with the group of PCs where it is placed; alone it makes no group (no PC, no scene)', () => {
    let s = move(fresh(), LUCAN, FIGHT);
    assert.deepEqual(Show.groupsOf(model, s), [], 'a companion alone: off camera');
    s = move(s, BEN, FIGHT);
    assert.deepEqual(Show.groupsOf(model, s), [{ key: FIGHT.key, beat: FIGHT.key, spot: null, pcs: [BEN], companions: [LUCAN] }]);
    // at a hub, by spot
    s = move(move(s, ADA, HUB, SPOT2), LUCAN, HUB, SPOT2);
    assert.deepEqual(Show.groupsOf(model, s).map((g) => [g.key, g.pcs, g.companions]), [[FIGHT.key, [BEN], undefined], [SPOT2, [ADA], [LUCAN]]]);
    // a panel the GM opened where only the companion stands: no PC, so no companion on it (only PCs make a scene)
    s = act(fresh(), { type: 'openPanel', group: FIGHT.key });
    s = move(s, LUCAN, FIGHT);
    assert.deepEqual(Show.groupsOf(model, s, { open: true }).map((g) => [g.key, g.pcs, g.companions]), [[FIGHT.key, [], undefined]]);
  });

  it('moving everyone takes the placed companions along; Move them moves the group with its companions', () => {
    let s = move(move(fresh(), BEN, FIGHT), LUCAN, FIGHT);
    // the page's Everyone: every PC and every companion placed
    s = act(s, { type: 'moveAll', pcs: [ADA, BEN, LUCAN], to: { beat: HUB.key, spot: SPOT1, title: HUB.title } });
    for (const p of [ADA, BEN, LUCAN]) assert.deepEqual(s.positions[p], { beat: HUB.key, spot: SPOT1 }, p);
    s = act(s, { type: 'moveGroup', pcs: [ADA, BEN, LUCAN], to: { beat: FIGHT.key, spot: null, title: FIGHT.title }, place: null, title: FIGHT.title, names: ['Ada', 'Ben', 'Lucan'] });
    for (const p of [ADA, BEN, LUCAN]) assert.deepEqual(s.positions[p], { beat: FIGHT.key, spot: null }, p);
  });

  it('a state saved before companions loads and reads as before', () => {
    let s = move(fresh(), BEN, FIGHT);
    const old = JSON.parse(JSON.stringify(s));
    const up = RS.upgrade(old, RS.emptyState({}));
    assert.deepEqual(up.positions, { [BEN]: { beat: FIGHT.key, spot: null } });
    assert.ok(RS.derive(model, up));
    assert.deepEqual(Show.groupsOf(model, up), [{ key: FIGHT.key, beat: FIGHT.key, spot: null, pcs: [BEN] }]);
    // a companion placed in a state, then no longer a companion (dead, or the flag taken off): in no group
    s = move(s, LUCAN, FIGHT);
    const m = withLucan((t) => t.replace('companion: true', 'companion: false'));
    assert.deepEqual(Show.groupsOf(m, s), [{ key: FIGHT.key, beat: FIGHT.key, spot: null, pcs: [BEN] }]);
    assert.equal(view(s, m).panels[0].party, undefined);
  });
});

describe('the party\'s companions and the panel switches (#984)', () => {
  const placedC = (s, beat) => act(s, { type: 'move', pc: LUCAN, companion: true, to: { beat: beat.key, spot: null, title: beat.title } });

  it('a companion\'s position says so, and keeps it through Everyone', () => {
    let s = placedC(move(fresh(), BEN, FIGHT), FIGHT);
    assert.deepEqual(s.positions[LUCAN], { beat: FIGHT.key, spot: null, companion: true });
    assert.deepEqual(s.positions[BEN], { beat: FIGHT.key, spot: null }, 'a PC\'s is as before');
    s = act(s, { type: 'moveAll', pcs: [ADA, BEN, LUCAN], to: { beat: HUB.key, spot: SPOT1, title: HUB.title } });
    assert.deepEqual(s.positions[LUCAN], { beat: HUB.key, spot: SPOT1, companion: true });
  });

  it('the PCs switch is the party\'s: off, the companions leave the panel with the PCs; on, they are back', () => {
    let s = placedC(move(fresh(), BEN, FIGHT), FIGHT);
    s = act(s, { type: 'panelPart', group: FIGHT.key, part: 'pcs', on: false });
    let p = view(s).panels[0];
    assert.deepEqual(p.pcs, []);
    assert.equal(p.party, undefined);
    assert.ok(!JSON.stringify(view(s)).includes('Lucan'));
    s = act(s, { type: 'panelPart', group: FIGHT.key, part: 'pcs', on: true });
    p = view(s).panels[0];
    assert.deepEqual(p.party.map((x) => x.name), ['Lucan Grey']);
    // the NPCs switch leaves the party up
    s = act(s, { type: 'panelPart', group: FIGHT.key, part: 'npcs', on: false });
    assert.deepEqual(view(s).panels[0].party.map((x) => x.name), ['Lucan Grey']);
  });

  it('a companion arriving brings no panel back: hidden, All off and closed stay so', () => {
    const base = () => act(move(fresh(), BEN, FIGHT), { type: 'show', group: FIGHT.key, note: 'Characters/NPCs/Brother Venn.md', on: true });
    // hidden by Hide
    let s = act(base(), { type: 'hideBeat', group: FIGHT.key });
    s = placedC(s, FIGHT);
    assert.equal(s.panels[FIGHT.key].hidden, true);
    assert.deepEqual(view(s).panels, []);
    // All off
    s = act(base(), { type: 'panelPart', group: FIGHT.key, part: 'all', on: false });
    s = placedC(s, FIGHT);
    assert.equal(s.panels[FIGHT.key].allOff, true);
    assert.deepEqual(view(s).panels, []);
    // closed with the ✕
    s = act(base(), { type: 'closePanel', group: FIGHT.key });
    s = placedC(s, FIGHT);
    assert.equal(s.panels[FIGHT.key].hidden, true);
    assert.deepEqual(view(s).panels, []);
    // a PC arriving still brings it back
    s = act(s, { type: 'move', pc: ADA, to: { beat: FIGHT.key, spot: null, title: FIGHT.title } });
    assert.equal(view(s).panels.length, 1);
  });

  it('only PCs make a scene: no visit, Hide and the ✕ count PCs, Take off this place takes a lone companion along', () => {
    // a companion placed alone records no visit
    let s = placedC(fresh(), FIGHT);
    assert.deepEqual(s.visited, {});
    // with only a companion there, Hide and ✕ take the panel away outright (no PC keeps it, hidden); fix wave FQ
    // (Sol review C1): the entry is kept, down and bare, counting its take-downs, and the players see no panel
    s = act(act(s, { type: 'openPanel', group: FIGHT.key }), { type: 'hideBeat', group: FIGHT.key });
    assert.deepEqual(s.panels[FIGHT.key], { people: [], backdrop: null, placeOff: false, downs: 1 }, JSON.stringify(s.panels));
    assert.equal(view(s).panels.length, 0);
    s = act(act(s, { type: 'openPanel', group: FIGHT.key }), { type: 'closePanel', group: FIGHT.key });
    assert.deepEqual(s.panels[FIGHT.key], { people: [], backdrop: null, placeOff: false, downs: 2 }, JSON.stringify(s.panels));
    assert.equal(view(s).panels.length, 0);
    // a place typed tonight with only a companion left there can be taken off, and the companion with it
    s = act(move(fresh(), BEN, FIGHT), { type: 'improvise', key: 'pn-x', title: 'The Shed', newPlace: true });
    s.improvised[0].newPlace = true;
    s = act(s, { type: 'move', pc: LUCAN, companion: true, to: { beat: 'pn-x', spot: null, title: 'The Shed' } });
    s = act(s, { type: 'unplace', key: 'pn-x' });
    assert.ok(!s.improvised.some((i) => i.key === 'pn-x'), 'taken off');
    assert.ok(!(LUCAN in s.positions), 'the companion with it');
  });

  it('a hub: a PC at a named spot keeps that spot\'s switches, never the hub\'s own', () => {
    let s = move(move(fresh(), ADA, HUB, SPOT1), BEN, HUB);
    assert.deepEqual(Show.groupsOf(model, s).map((g) => g.key), [HUB.key, SPOT1]);
    s = act(s, { type: 'panelPart', group: HUB.key, part: 'npcs', on: false });
    s = act(s, { type: 'panelPart', group: SPOT1, part: 'npcs', on: false });
    // Ben leaves the hub's own panel: its switches clear, though Ada still stands at a spot of it
    s = act(s, { type: 'move', pc: BEN, to: 'off' });
    assert.ok(!s.panels[HUB.key] || !s.panels[HUB.key].npcsOff, JSON.stringify(s.panels[HUB.key]));
    assert.equal(s.panels[SPOT1].npcsOff, true, 'Ada keeps her spot\'s');
  });

  it('the last PC leaving clears the switches, even with a companion still standing there (no PCs, no scene)', () => {
    let s = placedC(move(fresh(), BEN, FIGHT), FIGHT);
    s = act(s, { type: 'panelPart', group: FIGHT.key, part: 'pcs', on: false });
    s = act(s, { type: 'move', pc: BEN, to: 'off' });
    assert.ok(s.positions[LUCAN], 'Lucan still stands there');
    assert.ok(!s.panels[FIGHT.key] || !s.panels[FIGHT.key].pcsOff, JSON.stringify(s.panels[FIGHT.key]));
    // Ben back: the panel shows the party again
    s = move(s, BEN, FIGHT);
    assert.deepEqual(view(s).panels[0].party.map((x) => x.name), ['Lucan Grey']);
  });
});

// The leak review's case: a disguised companion with an unseen word and two pictures, its public one and its true one.
describe('the party\'s companions: an unseen, disguised companion', () => {
  const GILT = 'Characters/NPCs/Masked Gilt.md';
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rs-comp-gilt-'));
  made2.push(dir);
  fs.cpSync(FIXTURE, dir, { recursive: true });
  const file = path.join(dir, ...GILT.split('/'));
  fs.writeFileSync(file, fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n').replace('type: npc\n', 'type: npc\ncompanion: true\nunseen_as: a courier\n'));
  const m = readRunSheet(dir, PLAN, { party: [ADA, BEN] });
  const PUBLIC = `/players/pic/${picId('_attachments/gilt-face.png')}`;
  const TRUE = `/players/pic/${picId('_attachments/truename-face.png')}`;
  const placedGilt = () => act(move(fresh(), BEN, FIGHT), { type: 'move', pc: GILT, companion: true, to: { beat: FIGHT.key, spot: null, title: FIGHT.title } });
  const v = (s) => forPlayers(m, s, { withheldWords: m.withheldWords, campaign: m.campaign, picId });
  const secrets = ['Masked Gilt', 'Lucan Truename', 'The Pale Courier Two', 'GMNOTE', PUBLIC.slice(-20), TRUE.slice(-20)];
  const clean = (view, allow = []) => { const j = JSON.stringify(view); for (const x of secrets) if (!allow.includes(x)) assert.ok(!j.includes(x), x); };

  it('is a companion of the party, with both pictures known to the GM', () => {
    assert.ok(m.companions.some((c) => c.note === GILT));
    assert.equal(m.notes[GILT].unseenAs, 'a courier');
  });
  it('placed, unseen: its unseen word, no picture, nothing it hides', () => {
    const view = v(placedGilt());
    assert.deepEqual(view.panels[0].party, [{ name: 'a courier', pic: null }]);
    clean(view);
  });
  it('unmasked: its true self, true picture; masked again: the unseen word, no picture', () => {
    let s = act(placedGilt(), { type: 'unmask', note: GILT, on: true, name: 'Lucan Truename', was: 'Masked Gilt', beat: FIGHT.key, title: FIGHT.title });
    let view = v(s);
    assert.deepEqual(view.panels[0].party, [{ name: 'Lucan Truename', pic: TRUE }]);
    clean(view, ['Lucan Truename', TRUE.slice(-20)]);
    s = act(s, { type: 'unmask', note: GILT, on: false, was: 'Masked Gilt', beat: FIGHT.key, title: FIGHT.title });
    view = v(s);
    assert.deepEqual(view.panels[0].party, [{ name: 'a courier', pic: null }]);
    clean(view);
  });
  it('Shown tonight: its public name and public picture, never the true ones', () => {
    const s = act(placedGilt(), { type: 'show', group: FIGHT.key, note: GILT, on: true });
    const view = v(s);
    assert.deepEqual(view.panels[0].party, [{ name: 'Masked Gilt', pic: PUBLIC }]);
    clean(view, ['Masked Gilt', PUBLIC.slice(-20)]);
  });
  it('fought as a foe, its tile stays off the place panel: the party row is its only place', () => {
    let s = act(placedGilt(), { type: 'show', group: FIGHT.key, note: GILT, on: true });
    const M2 = require('../lib/run-sheet/web/fight-math');
    const id = 'fx1';
    const b = M2.rowsForFight({ model: m, derived: RS.derive(m, s), state: s, beatKey: FIGHT.key, idBase: id });
    s = RS.reduce(s, { id, type: 'fightStart', beat: FIGHT.key, title: FIGHT.title, groups: b.groups, rows: b.rows, thresholds: b.thresholds }, now());
    const p = v(s).panels[0];
    assert.ok(!p.people.some((x) => x.name === 'Masked Gilt'), JSON.stringify(p.people));
    assert.deepEqual(p.party.map((x) => x.name), ['Masked Gilt']);
  });
});

describe('the party\'s companions: round two (#982 reviews)', () => {
  const VENN = 'Characters/NPCs/Brother Venn.md';
  const placedC = (s, beat, spot) => act(s, { type: 'move', pc: LUCAN, companion: true, to: { beat: beat.key, spot: spot || null, title: beat.title } });

  it('Show who (seeCompanion) marks the companion seen and changes no panel: switches, hidden and people stay', () => {
    // Ben at the gate with Lucan; Ada at the hub's spot, its panel with Venn Shown and switched off in parts
    let s = placedC(move(fresh(), BEN, FIGHT), FIGHT);
    s = move(s, ADA, HUB, SPOT1);
    s = act(s, { type: 'show', group: SPOT1, note: VENN, on: true });
    s = act(s, { type: 'panelPart', group: SPOT1, part: 'npcs', on: false });
    s = act(s, { type: 'panelPart', group: FIGHT.key, part: 'npcs', on: false });
    const before = JSON.parse(JSON.stringify(s.panels));
    const unseen = view(s, model);
    assert.deepEqual(unseen.panels[0].party, [{ name: model.withheldWords.person, pic: null }]);
    s = act(s, { type: 'seeCompanion', note: LUCAN });
    assert.ok(s.shownEver[LUCAN], 'seen');
    assert.deepEqual(s.panels, before, 'no panel changed');
    const after = view(s, model);
    assert.deepEqual(after.panels[0].party, [{ name: 'Lucan Grey', pic: null }]);
    // everything else the players see is as it was: the other panel untouched, no people back
    assert.deepEqual(after.panels[1], unseen.panels[1]);
    assert.deepEqual(after.panels[0].people, unseen.panels[0].people);
    // a hidden panel stays hidden: Show who never opens it
    let h = act(placedC(move(fresh(), BEN, FIGHT), FIGHT), { type: 'hideBeat', group: FIGHT.key });
    const hb = JSON.parse(JSON.stringify(h.panels));
    h = act(h, { type: 'seeCompanion', note: LUCAN });
    assert.deepEqual(h.panels, hb);
    assert.deepEqual(view(h, model).panels, []);
  });

  it('a withheld companion goes by the withheld word before its unseen word', () => {
    const w = withLucan((t) => t.replace('companion: true', 'companion: true\nwithheld: true\nunseen_as: a scout'));
    const s = placedC(move(fresh(), BEN, FIGHT), FIGHT);
    assert.deepEqual(forPlayers(w, s, { withheldWords: w.withheldWords, picId }).panels[0].party, [{ name: w.withheldWords.person, pic: null }]);
    // not withheld: the unseen word
    const u = withLucan((t) => t.replace('companion: true', 'companion: true\nunseen_as: a scout'));
    assert.deepEqual(forPlayers(u, s, { withheldWords: u.withheldWords, picId }).panels[0].party, [{ name: 'a scout', pic: null }]);
  });

  it('the companion flag follows the action: an explicit boolean wins over the position\'s, on single and group moves', () => {
    let s = placedC(fresh(), FIGHT);
    assert.equal(s.positions[LUCAN].companion, true);
    // made a PC tonight: the page says false on his next move
    s = act(s, { type: 'move', pc: LUCAN, companion: false, to: { beat: HUB.key, spot: SPOT1, title: HUB.title } });
    assert.deepEqual(s.positions[LUCAN], { beat: HUB.key, spot: SPOT1 });
    // an action that does not say keeps what the position had
    s = act(s, { type: 'move', pc: BEN, companion: true, to: { beat: FIGHT.key, spot: null, title: FIGHT.title } });
    s = act(s, { type: 'move', pc: BEN, to: { beat: HUB.key, spot: SPOT2, title: HUB.title } });
    assert.equal(s.positions[BEN].companion, true);
    // Everyone and Move them say per note
    s = act(s, { type: 'moveAll', pcs: [ADA, BEN, LUCAN], companions: [LUCAN], to: { beat: FIGHT.key, spot: null, title: FIGHT.title } });
    assert.deepEqual([ADA, BEN, LUCAN].map((p) => Boolean(s.positions[p].companion)), [false, false, true]);
    s = act(s, { type: 'moveGroup', pcs: [ADA, BEN, LUCAN], companions: [], to: { beat: HUB.key, spot: SPOT1, title: HUB.title }, title: HUB.title, names: ['Ada', 'Ben', 'Lucan'] });
    assert.deepEqual([ADA, BEN, LUCAN].map((p) => Boolean(s.positions[p].companion)), [false, false, false]);
  });
});

describe('the party\'s companions: the players\' screen', () => {
  const placed = () => move(move(fresh(), BEN, FIGHT), LUCAN, FIGHT);

  it('a placed companion is up with the PCs, by its own name and picture, keys whitelisted', () => {
    const v = view(placed());
    assert.equal(v.panels.length, 1);
    const p = v.panels[0];
    assert.deepEqual(Object.keys(p).sort(), ['backdrop', 'caption', 'id', 'order', 'party', 'pcs', 'people']);
    assert.deepEqual(p.party, [{ name: 'Lucan Grey', pic: null }]);
    assert.deepEqual(p.pcs.map((x) => x.name), ['Ben']);
    assert.match(renderPlayers(v), /class="tile person comp"[^]*Lucan Grey/);
  });

  it('never a GM fact: no gm alias, no GM notes, no file path', () => {
    const json = JSON.stringify(view(placed()));
    for (const secret of ['The Pale Courier', 'GMNOTE', 'Characters/', '.md']) assert.ok(!json.includes(secret), secret);
  });

  it('a withheld companion goes by the withheld word with no picture; one with no name of its own, by the person word', () => {
    const w = withLucan((t) => t.replace('companion: true', 'companion: true\nwithheld: true'));
    assert.deepEqual(view(placed(), w).panels[0].party, [{ name: w.withheldWords.person, pic: null }]);
    assert.ok(!JSON.stringify(view(placed(), w)).includes('Lucan'));
    const u = withLucan((t) => t.replace('name: Lucan Grey\n', '').replace(/\n# Lucan Grey\n/, '\n'));
    const party = view(placed(), u).panels[0].party;
    assert.equal(party.length, 1);
    assert.equal(party[0].name, u.withheldWords.person, JSON.stringify(party));
  });

  it('a companion alone is off camera; Shown as a person too, it is up once, with the party', () => {
    assert.deepEqual(view(move(fresh(), LUCAN, FIGHT)).panels, []);
    const s = act(placed(), { type: 'show', group: FIGHT.key, note: LUCAN, on: true });
    const p = view(s).panels[0];
    assert.deepEqual(p.party.map((x) => x.name), ['Lucan Grey']);
    assert.ok(!p.people.some((x) => x.name === 'Lucan Grey'), JSON.stringify(p.people));
  });

  it('a companion reaches the players only by placement: a kept Show is no tile once unplaced, or with PCs off', () => {
    let s = act(placed(), { type: 'show', group: FIGHT.key, note: LUCAN, on: true });
    s = act(s, { type: 'move', pc: LUCAN, to: 'off' });
    assert.deepEqual(view(s).panels[0].people.map((x) => x.name).filter((n) => /Lucan/.test(n)), []);
    s = move(s, LUCAN, FIGHT);
    s = act(s, { type: 'panelPart', group: FIGHT.key, part: 'pcs', on: false });
    assert.ok(!JSON.stringify(view(s)).includes('Lucan'), 'the PCs switch is the party\'s: Shown or not');
  });

  it('an unseen companion goes by the person word with no picture; Shown tonight, by its name', () => {
    let s = placed();
    assert.deepEqual(view(s, model).panels[0].party, [{ name: model.withheldWords.person, pic: null }]);
    assert.ok(!JSON.stringify(view(s, model)).includes('Lucan'));
    s = act(s, { type: 'show', group: FIGHT.key, note: LUCAN, on: true });
    assert.deepEqual(view(s, model).panels[0].party, [{ name: 'Lucan Grey', pic: null }]);
  });

  it('a vault with no companions sends what it sent before: no party key', () => {
    const m = { ...model, companions: [] };
    const p = view(placed(), m).panels[0];
    assert.deepEqual(Object.keys(p).sort(), ['backdrop', 'caption', 'id', 'order', 'pcs', 'people']);
  });
});
