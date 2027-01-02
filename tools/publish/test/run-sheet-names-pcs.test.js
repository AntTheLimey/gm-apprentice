'use strict';
// Two players' screen bugs from the rework (lane LAN): a person's name lost its rank ("Captain Marcus Hale" up as
// "Marcus Hale", a file named with the rank and headed without it), and a PC listed among a scene's people drawn as an
// NPC tile (Freddy). The run-sheet-players fixture, copied, with the two notes added.
const { describe, it, after } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { readRunSheet } = require('../lib/run-sheet/read');
const { shownName } = require('../lib/run-sheet/notes');
const { forPlayers } = require('../lib/run-sheet/players');
const FM = require('../lib/run-sheet/web/fight-math');
const RS = require('../lib/run-sheet/web/state');

const FIXTURE = path.join(__dirname, 'fixtures', 'run-sheet-players');
const PLAN = 'Chapters/Chapter 1/Sessions/Session 02/Session 02 - The Test - Plan.md';
const ADA = 'Characters/PCs/Ada Moss.md';
const BEN = 'Characters/PCs/Ben Hart.md';
const FREDDY = 'Characters/PCs/Freddy Fox.md';
const HALE = 'Characters/NPCs/Captain Marcus Hale.md';
const AT = '2026-12-06T10:00:00.000Z';

const made = [];
after(() => { for (const d of made) fs.rmSync(d, { recursive: true, force: true }); });

// The fixture with Captain Marcus Hale (headed without his rank, as Canticle's NPCs are) and Freddy, a PC, both on the
// first scene's NPCs lines; `freddyLink` is how the Plan links Freddy there; `inParty` puts him on the Plan's roster.
function vault({ freddyLink = '[[Freddy Fox]]', inParty = true } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rs-names-'));
  made.push(dir);
  fs.cpSync(FIXTURE, dir, { recursive: true });
  fs.writeFileSync(path.join(dir, HALE), '---\ntype: npc\n---\n\n# Marcus Hale\n\n## Overview\n\nThe watch captain.\n');
  fs.writeFileSync(path.join(dir, FREDDY), '---\ntype: pc\nplayer_name: Tom\nstatus: alive\naliases: [Freddy]\n---\n\n## Current Status\n');
  let plan = fs.readFileSync(path.join(dir, PLAN), 'utf8');
  plan = plan.replace('- **[[Lucan Grey]] (Lucan):** helps', `- **[[Lucan Grey]] (Lucan):** helps\n- **[[Captain Marcus Hale]]:** commands the watch\n- **${freddyLink}:** along for it`);
  if (inParty) plan = plan.replace('- **[[Ben Hart]]** (Sam): Secretive.', '- **[[Freddy Fox]]** (Tom): Bold.\n- **[[Ben Hart]]** (Sam): Secretive.');
  fs.writeFileSync(path.join(dir, PLAN), plan);
  return readRunSheet(dir, PLAN, { party: [ADA, BEN] });
}

// The first scene seeded and put up as the Stage's ▶ does, every party PC placed there; the players' view of it.
function upView(m) {
  const scene = m.scenes.find((s) => s.key === m.beats[0].key) || m.scenes[0];
  const key = scene.key;
  let s = RS.emptyState({ stateId: 's', session: 'x', plan: PLAN });
  let n = 0;
  const act = (a) => { s = RS.reduce(s, { id: `a${++n}`, ...a }, AT); };
  act({ type: 'sceneSeed', key, made: 'prep', people: scene.people.map((p) => p.note).filter(Boolean), hidden: scene.hidden || [], things: [] });
  for (const p of m.pcs) act({ type: 'move', pc: p.note, to: { beat: key, spot: null, title: scene.name || 'Lamplit Vigil' } });
  act({ type: 'sceneUp', key, made: 'prep', companions: [] });
  const v = forPlayers(m, s, { withheldWords: m.withheldWords, campaign: m.campaign, picId: () => 'x' });
  return v.panels.find((p) => p.people.length || p.pcs.length);
}

describe('a name with a rank keeps it', () => {
  it('a file named with the rank and headed without it goes by the full name', () => {
    assert.strictEqual(shownName({}, '# Marcus Hale\n', HALE).name, 'Captain Marcus Hale');
    assert.strictEqual(shownName({}, '# Marcus Hale\n', 'Characters/NPCs/Captain_Marcus_Hale.md').name, 'Captain Marcus Hale');
    assert.strictEqual(shownName({}, '# Captain Marcus Hale\n', 'Characters/NPCs/Marcus_Hale.md').name, 'Captain Marcus Hale');
    assert.strictEqual(shownName({}, '', HALE).name, 'Captain Marcus Hale');
    // CodeRabbit round 2 (T3): the file's full name is a private alias, so the public heading stays and is no promotion of it
    const secret = shownName({ gm_aliases: ['Captain Marcus Hale'] }, '# Marcus Hale\n', HALE);
    assert.strictEqual(secret.name, 'Marcus Hale');
    assert.strictEqual(shownName({ unmasked_name: 'Captain Marcus Hale' }, '# Marcus Hale\n', HALE).name, 'Marcus Hale');
    assert.strictEqual(shownName({ gm_aliases: ['Someone Else'] }, '# Marcus Hale\n', HALE).name, 'Captain Marcus Hale');
    // the alias written as the file's own spelling (underscores, other case) is the same private name
    assert.strictEqual(shownName({ gm_aliases: ['Captain_Marcus_Hale'] }, '# Marcus Hale\n', 'Characters/NPCs/Captain_Marcus_Hale.md').name, 'Marcus Hale');
    assert.strictEqual(shownName({ gm_aliases: ['captain  marcus hale'] }, '# Marcus Hale\n', HALE).name, 'Marcus Hale');
  });
  it('a name: is the note\'s own word, and a file\'s other words are never let through', () => {
    assert.strictEqual(shownName({ name: 'Marcus Hale' }, '', HALE).name, 'Marcus Hale');
    assert.strictEqual(shownName({}, '# Marcus Hale\n', 'Characters/NPCs/Traitor Marcus Hale.md').name, 'Marcus Hale');
    assert.strictEqual(shownName({}, '# Hale\n', 'Characters/NPCs/Marcus Hale.md').name, 'Hale');
  });
  it('the model, the Stage\'s people and the players\' screen all say Captain Marcus Hale', () => {
    const m = vault();
    assert.strictEqual(m.notes[HALE].name, 'Captain Marcus Hale');
    const panel = upView(m);
    assert.ok(panel.people.some((p) => p.name === 'Captain Marcus Hale'), JSON.stringify(panel.people));
    assert.ok(!panel.people.some((p) => p.name === 'Marcus Hale'));
  });
  it('the crew\'s short name still skips the rank (B4)', () => {
    assert.strictEqual(FM.shortName('Captain Marcus Hale'), 'Marcus');
  });
});

describe('a PC listed among a scene\'s people is a PC tile once, never an NPC tile', () => {
  for (const link of ['[[Freddy Fox]]', '[[freddy fox]]', '[[Freddy]]', '[[Freddy Fox|Freddy]]', '[[Characters/PCs/Freddy Fox|Fred]]']) {
    it(`linked as ${link}`, () => {
      const m = vault({ freddyLink: link });
      assert.ok(m.pcs.some((p) => p.note === FREDDY), 'Freddy is in tonight\'s party');
      const panel = upView(m);
      const tiles = [...panel.pcs.map((p) => p.name), ...panel.people.map((p) => p.name)];
      assert.strictEqual(panel.pcs.filter((p) => p.name === 'Freddy').length, 1, JSON.stringify(panel));
      assert.strictEqual(tiles.filter((t) => /fred/i.test(t)).length, 1, JSON.stringify(tiles));
      assert.ok(!panel.people.some((p) => /fred/i.test(p.name)), JSON.stringify(panel.people));
    });
  }
  it('a PC not in tonight\'s party (an absent player\'s) is never drawn as an NPC', () => {
    const m = vault({ inParty: false });
    assert.ok(!m.pcs.some((p) => p.note === FREDDY));
    const panel = upView(m);
    assert.ok(![...panel.pcs, ...panel.people].some((p) => /fred/i.test(p.name)), JSON.stringify(panel));
    assert.ok(panel.people.some((p) => p.name === 'Brother Ash'), 'the scene\'s other people still go up');
  });
});

// A Blades crew note is `type: pc` with `sheet_kind: crew`: no one at the table. The model calls it a crew, as the
// beats do, so the players' screen never takes it for a PC: not a PC tile, and a fight row naming it is no PC's row.
describe('a Blades crew note is never a PC', () => {
  it('the model types it crew; the players\' screen draws it as no PC, in a scene or a fight row', () => {
    const CREW = 'Characters/Crew/The Silk Lanterns.md';
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rs-crew-'));
    made.push(dir);
    fs.cpSync(FIXTURE, dir, { recursive: true });
    fs.mkdirSync(path.join(dir, 'Characters/Crew'), { recursive: true });
    fs.writeFileSync(path.join(dir, CREW), '---\ntype: pc\nsheet_kind: crew\nname: The Silk Lanterns\n---\n\n## Stat Sheet\n');
    const plan = fs.readFileSync(path.join(dir, PLAN), 'utf8');
    fs.writeFileSync(path.join(dir, PLAN), plan.replace('- **[[Lucan Grey]] (Lucan):** helps', '- **[[Lucan Grey]] (Lucan):** helps\n- **[[The Silk Lanterns]]:** watching'));
    const m = readRunSheet(dir, PLAN, { party: [ADA, BEN] });
    assert.strictEqual(m.notes[CREW] && m.notes[CREW].type, 'crew', JSON.stringify(m.notes[CREW]));
    const panel = upView(m);
    assert.ok(![...panel.pcs, ...panel.people].some((p) => /Silk|Lanterns/.test(p.name)), JSON.stringify(panel));
    // a fight row naming the crew (as a PC's row would) is drawn as no PC: never by the crew's first word
    const key = m.beats[0].key;
    const st = { positions: { [ADA]: { beat: key, spot: null } }, panels: {}, fight: { id: 'f', groups: [key], started: true, round: 1, turn: 'a', rows: [
      { id: 'a', kind: 'pc', note: ADA, name: 'Ada', in: true, ini: 7, hp: 10, max: 10, conds: [] },
      { id: 'c', kind: 'pc', note: CREW, name: 'The Silk Lanterns', in: true, seen: true, ini: 5, hp: 10, max: 10, conds: [] }] } };
    const v = forPlayers(m, st, { withheldWords: m.withheldWords, campaign: m.campaign, picId: () => 'x' });
    const order = v.panels.find((p) => p.order).order.rows.map((r) => r.name);
    assert.strictEqual(order.length, 2, JSON.stringify(order));
    assert.ok(!order.some((n) => /Silk|Lanterns/.test(n)), JSON.stringify(order));
  });
});
