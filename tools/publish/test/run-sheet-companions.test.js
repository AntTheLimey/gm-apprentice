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
const view = (s, m = model) => forPlayers(m, s, { withheldWords: m.withheldWords, campaign: m.campaign, picId });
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
    // a panel the GM opened where only the companion stands shows it there
    s = act(fresh(), { type: 'openPanel', group: FIGHT.key });
    s = move(s, LUCAN, FIGHT);
    assert.deepEqual(Show.groupsOf(model, s, { open: true }).map((g) => [g.key, g.pcs, g.companions]), [[FIGHT.key, [], [LUCAN]]]);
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

  it('a vault with no companions sends what it sent before: no party key', () => {
    const m = { ...model, companions: [] };
    const p = view(placed(), m).panels[0];
    assert.deepEqual(Object.keys(p).sort(), ['backdrop', 'caption', 'id', 'order', 'pcs', 'people']);
  });
});
