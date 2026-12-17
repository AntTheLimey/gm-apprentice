'use strict';
// model.scenes (Stage plan Task 4): the prep packages and the chapter's carried-over Scene notes, read from the vault.
const { describe, it, after } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { readRunSheet, readSheet } = require('../lib/run-sheet/read');
const { writeSettings } = require('./helpers/vault-files');
const { readText } = require('./helpers/run-sheet-lines');

const made = [];
const mkTmp = (prefix) => { const d = fs.mkdtempSync(path.join(os.tmpdir(), prefix)); made.push(d); return d; };
after(() => { for (const d of made) fs.rmSync(d, { recursive: true, force: true }); });

const FIXTURE = path.join(__dirname, 'fixtures', 'run-sheet');
const PLAN = 'Chapters/Chapter 1/Sessions/Session 02/Session 02 - The Test - Plan.md';
const SCENES = 'Chapters/Chapter 1/Scenes';
const GATE_HOUSE = 'Locations/The Gate House.md';
const CHAPEL = 'Locations/The Chapel Yard.md';

function copy() {
  const dir = mkTmp('rs-sc-');
  fs.cpSync(FIXTURE, dir, { recursive: true });
  writeSettings(dir, { 'vault.system': 'dnd5e' });
  return dir;
}
const write = (dir, rel, text) => {
  fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
  fs.writeFileSync(path.join(dir, rel), text);
};
const editPlan = (dir, fn) => { const p = path.join(dir, PLAN); fs.writeFileSync(p, fn(readText(p))); };
const sheet = (dir) => readRunSheet(dir, PLAN);
const entry = (m, key) => m.scenes.find((s) => s.key === key);

// Scene 3 (hub) of the fixture becomes a scene note with a places block.
function hubVault() {
  const dir = copy();
  editPlan(dir, (t) => t.replace('### Scene 3: Dawn (hub)', '### [[Dawn Camp]] (hub)'));
  write(dir, `${SCENES}/Dawn Camp.md`, `---
type: scene
chapter: "[[Chapter 1]]"
status: planned
entities: ["[[The Chapel Yard]]", "[[Frost Wolf]]"]
maps: []
handouts: ["[[dawn-sketch.png]]"]
backdrop: "[[dawn.png]]"
places:
  "[[The Gate House]]":
    entities: ["[[Brother Ash]]", "[[The Gate]]"]
    maps: ["[[gatehouse-plan.png]]"]
    handouts: ["[[ledger.png]]"]
    backdrop: "[[gatehouse.png]]"
---

Dawn.
`);
  return dir;
}

describe('model.scenes', () => {
  it('one-place beat gets the beat key and its who', () => {
    const m = sheet(copy());
    const gate = m.beats[0];
    const s = entry(m, gate.key);
    assert.ok(s, 'the beat key is a scene key');
    assert.strictEqual(s.beat, gate.key);
    assert.strictEqual(s.hub, null);
    assert.strictEqual(s.made, 'prep');
    assert.strictEqual(s.contingency, false);
    assert.strictEqual(s.place, gate.place);
    assert.deepStrictEqual(s.people.map((p) => p.note), gate.who.map((w) => w.note));
    assert.ok(s.people.length >= 2);
    assert.doesNotThrow(() => JSON.stringify(m.scenes));
  });

  it('hub beat gives one scene per place', () => {
    const m = sheet(copy());
    const hub = m.beats[2];
    const spots = m.scenes.filter((s) => s.hub === hub.key);
    assert.strictEqual(spots.length, hub.spots.length);
    assert.strictEqual(spots.length, 3);
    assert.deepStrictEqual(spots.map((s) => s.key), hub.spots.map((p) => p.key));
    assert.ok(!m.scenes.some((s) => s.key === hub.key), 'the hub key is never a scene key');
    assert.deepStrictEqual(spots.map((s) => s.place), [GATE_HOUSE, CHAPEL, null]);
    // a hub in the old bold-name shape keeps its people in who, not on a spot
    assert.deepStrictEqual(spots.map((s) => s.people), [[], [], []]);
    assert.strictEqual(spots[0].beat, hub.key);
    assert.strictEqual(new Set(m.scenes.map((s) => s.key)).size, m.scenes.length);
  });

  it('hub place reads its places block', () => {
    const m = sheet(hubVault());
    const hub = m.beats.find((b) => b.title.startsWith('Dawn Camp'));
    const house = m.scenes.find((s) => s.hub === hub.key && s.place === GATE_HOUSE);
    const chapel = m.scenes.find((s) => s.hub === hub.key && s.place === CHAPEL);
    assert.ok(house.things.some((t) => /The Gate\.md$/.test(t)));
    assert.ok(house.things.includes(CHAPEL), 'the scene note\'s own entities come too');
    assert.ok(!house.things.some((t) => /Frost Wolf/.test(t)), 'a creature is a person, never a thing');
    assert.deepStrictEqual(house.maps, ['gatehouse-plan.png']);
    assert.deepStrictEqual(house.handouts, ['dawn-sketch.png', 'ledger.png']);
    assert.strictEqual(house.backdrop, 'gatehouse.png');
    assert.ok(house.people.some((p) => /Brother Ash/.test(p.note)), 'a person in the block is a person, not a thing');
    assert.ok(!house.things.some((t) => /Brother Ash/.test(t)));
    // another place of the hub gets the hub's own, not the Gate House's
    assert.deepStrictEqual(chapel.maps, []);
    assert.deepStrictEqual(chapel.handouts, ['dawn-sketch.png']);
    assert.strictEqual(chapel.backdrop, 'dawn.png');
    assert.ok(!chapel.things.some((t) => /The Gate\.md$/.test(t)));
  });

  // #1041: "No picture" is a marker on the note (`no_picture`), so no inheritance brings a picture back
  it('a hub scene marked no_picture shows no picture at any place, though it holds a backdrop (#1041)', () => {
    const dir = hubVault();
    write(dir, `${SCENES}/Dawn Camp.md`, readText(path.join(dir, `${SCENES}/Dawn Camp.md`)).replace('backdrop: "[[dawn.png]]"', 'backdrop: "[[dawn.png]]"\nno_picture: true'));
    const m = sheet(dir);
    const hub = m.beats.find((b) => b.title.startsWith('Dawn Camp'));
    for (const place of [GATE_HOUSE, CHAPEL]) {
      const s = m.scenes.find((x) => x.hub === hub.key && x.place === place);
      assert.strictEqual(s.pictureOff, true, place);
      assert.strictEqual(s.backdrop, '', `${place}: no backdrop comes back by inheritance`);
    }
  });

  it('a hub place marked no_picture is bare alone; another place keeps the hub\'s backdrop; false overrides the hub (#1041)', () => {
    const dir = hubVault();
    const note = path.join(dir, `${SCENES}/Dawn Camp.md`);
    write(dir, `${SCENES}/Dawn Camp.md`, readText(note).replace('    backdrop: "[[gatehouse.png]]"', '    backdrop: "[[gatehouse.png]]"\n    no_picture: true'));
    let m = sheet(dir);
    let hub = m.beats.find((b) => b.title.startsWith('Dawn Camp'));
    const house = m.scenes.find((s) => s.hub === hub.key && s.place === GATE_HOUSE);
    const chapel = m.scenes.find((s) => s.hub === hub.key && s.place === CHAPEL);
    assert.strictEqual(house.pictureOff, true);
    assert.strictEqual(house.backdrop, '');
    assert.strictEqual(chapel.pictureOff, false);
    assert.strictEqual(chapel.backdrop, 'dawn.png', 'ordinary inheritance when the GM has not chosen No picture');
    // the hub's mark, then one place taking its picture back
    const dir2 = hubVault();
    write(dir2, `${SCENES}/Dawn Camp.md`, readText(path.join(dir2, `${SCENES}/Dawn Camp.md`)).replace('backdrop: "[[dawn.png]]"\nplaces:', 'backdrop: "[[dawn.png]]"\nno_picture: true\nplaces:').replace('    backdrop: "[[gatehouse.png]]"', '    backdrop: "[[gatehouse.png]]"\n    no_picture: false'));
    m = sheet(dir2);
    hub = m.beats.find((b) => b.title.startsWith('Dawn Camp'));
    assert.strictEqual(m.scenes.find((s) => s.hub === hub.key && s.place === GATE_HOUSE).pictureOff, false);
    assert.strictEqual(m.scenes.find((s) => s.hub === hub.key && s.place === GATE_HOUSE).backdrop, 'gatehouse.png');
    assert.strictEqual(m.scenes.find((s) => s.hub === hub.key && s.place === CHAPEL).pictureOff, true);
  });

  it('a Plan that picks one place of a hub still reads that place\'s own no_picture (#1041)', () => {
    const dir = hubVault();
    const note = path.join(dir, `${SCENES}/Dawn Camp.md`);
    write(dir, `${SCENES}/Dawn Camp.md`, readText(note).replace('    backdrop: "[[gatehouse.png]]"', '    backdrop: "[[gatehouse.png]]"\n    no_picture: true'));
    editPlan(dir, (t) => t.replace('### [[Dawn Camp]] (hub)\n**[[The Gate House]]**', '### [[Dawn Camp]]\n**Place:** [[The Gate House]]\n**[[The Gate House]]**'));
    const m = sheet(dir);
    const beat = m.beats.find((b) => b.title.startsWith('Dawn Camp'));
    assert.strictEqual(beat.spots.length, 1, 'one spot');
    const one = m.scenes.find((s) => s.beat === beat.key);
    assert.strictEqual(one.pictureOff, true);
    assert.strictEqual(one.backdrop, '');
    // another place's block never leaks in: the scene's own mark still decides when the place says nothing
    const dir2 = hubVault();
    write(dir2, `${SCENES}/Dawn Camp.md`, readText(path.join(dir2, `${SCENES}/Dawn Camp.md`)).replace('backdrop: "[[dawn.png]]"\nplaces:', 'backdrop: "[[dawn.png]]"\nno_picture: true\nplaces:'));
    editPlan(dir2, (t) => t.replace('### [[Dawn Camp]] (hub)\n**[[The Gate House]]**', '### [[Dawn Camp]]\n**Place:** [[The Gate House]]\n**[[The Gate House]]**'));
    const m2 = sheet(dir2);
    assert.strictEqual(m2.scenes.find((s) => s.beat === m2.beats.find((b) => b.title.startsWith('Dawn Camp')).key).pictureOff, true);
  });

  it('a hub place that took its picture back (no_picture: false) shows its own place, not the hub\'s backdrop (#1041)', () => {
    const dir = hubVault();
    const note = path.join(dir, `${SCENES}/Dawn Camp.md`);
    write(dir, `${SCENES}/Dawn Camp.md`, readText(note).replace('    backdrop: "[[gatehouse.png]]"', '    backdrop: ""\n    no_picture: false'));
    const m = sheet(dir);
    const hub = m.beats.find((b) => b.title.startsWith('Dawn Camp'));
    const house = m.scenes.find((s) => s.hub === hub.key && s.place === GATE_HOUSE);
    assert.strictEqual(house.pictureOff, false);
    assert.strictEqual(house.backdrop, '', 'as in play, where Back to the place shows the place\'s own picture');
    assert.strictEqual(m.scenes.find((s) => s.hub === hub.key && s.place === CHAPEL).backdrop, 'dawn.png', 'the other places still inherit');
  });

  it('a carried-over scene marked no_picture reads off; one without the mark is as it was (#1041)', () => {
    const dir = copy();
    write(dir, `${SCENES}/Quiet.md`, '---\ntype: scene\nchapter: "[[Chapter 1]]"\nstatus: planned\nbackdrop: "[[dawn.png]]"\nno_picture: true\n---\n\nQuiet.\n');
    write(dir, `${SCENES}/Plain.md`, '---\ntype: scene\nchapter: "[[Chapter 1]]"\nstatus: planned\nbackdrop: "[[dawn.png]]"\n---\n\nPlain.\n');
    const m = sheet(dir);
    const quiet = m.scenes.find((s) => s.sceneNote === `${SCENES}/Quiet.md`);
    const plain = m.scenes.find((s) => s.sceneNote === `${SCENES}/Plain.md`);
    assert.strictEqual(quiet.pictureOff, true);
    assert.strictEqual(quiet.backdrop, '');
    assert.strictEqual(plain.pictureOff, false);
    assert.strictEqual(plain.backdrop, 'dawn.png');
  });

  it('handouts table rows join by scene', () => {
    const m = sheet(copy());
    const gate = entry(m, m.beats[0].key);
    // "Scene 1" in the table is the first Plan scene, The Gate; the Plan's own Handouts line is the same note
    assert.ok(gate.handouts.includes("Handouts/Ash's Note.md") || gate.handouts.some((h) => /Ash's Note/.test(h)));
    assert.strictEqual(gate.handouts.filter((h) => /Ash's Note/.test(h)).length, 1);
    const bell = entry(m, m.beats[1].key);
    assert.ok(!bell.handouts.some((h) => /Ash's Note/.test(h)));
  });

  it("a handouts row's scene cell is split only outside links, and a whole title with `and` matches", () => {
    const dir = copy();
    write(dir, `${SCENES}/Research and Rescue.md`, '---\ntype: scene\nchapter: "[[Chapter 1]]"\nstatus: planned\n---\n\nResearch.\n');
    editPlan(dir, (t) => t
      .replace('### Scene 4: The Gate', '### [[Research and Rescue]]')
      .replace('### Scene 5: On the Road (routing)', '### The Crown and Anchor')
      .replace("| [[Ash's Note]] | Scene 1 |", `| [[Ash's Note]] | Scene 1 | to build | |\n| Rescue map | [[${SCENES}/Research and Rescue]] | to build | |\n| Pub menu | The Crown and Anchor |`));
    const m = sheet(dir);
    const research = m.scenes.find((s) => s.sceneNote === `${SCENES}/Research and Rescue.md`);
    assert.ok(research.handouts.includes('Rescue map'), JSON.stringify(research.handouts));
    const pub = m.scenes.find((s) => s.name === 'The Crown and Anchor');
    assert.ok(pub.handouts.includes('Pub menu'), JSON.stringify(pub.handouts));
    // a list still splits: Scene 1 and the pub both get a row naming them
    editPlan(dir, (t) => t.replace('| Pub menu | The Crown and Anchor |', '| Pub menu | Scene 1, The Crown and Anchor |'));
    const two = sheet(dir);
    assert.ok(entry(two, two.beats[0].key).handouts.includes('Pub menu'));
    assert.ok(two.scenes.find((s) => s.name === 'The Crown and Anchor').handouts.includes('Pub menu'));
  });

  it("a scene cell that is a whole scene title is not also split at `and` into the scenes it names", () => {
    const dir = copy();
    editPlan(dir, (t) => t
      .replace('### Scene 1: The Gate', '### Scene 1: Rescue')
      .replace('### Scene 4: The Gate', '### Scene 4: Research and Rescue')
      .replace('### Scene 5: On the Road (routing)', '### Scene 5: Research')
      .replace("| [[Ash's Note]] | Scene 1 |", "| [[Ash's Note]] | Scene 1 | to build | |\n| Dig notes | Research and Rescue | to build | |\n| Split notes | Research and Rescue, Scene 5 |"));
    const m = sheet(dir);
    const has = (name, row) => (m.scenes.find((s) => s.name === name) || { handouts: ['MISSING'] }).handouts.includes(row);
    assert.ok(has('Research and Rescue', 'Dig notes'), JSON.stringify(m.scenes.map((s) => [s.name, s.handouts])));
    assert.ok(!has('Research', 'Dig notes'));
    assert.ok(!has('Rescue', 'Dig notes'));
    // a part that names no scene whole still splits
    editPlan(dir, (t) => t.replace('| Dig notes | Research and Rescue |', '| Dig notes | Research & Rescue |'));
    const split = sheet(dir);
    assert.ok(split.scenes.find((s) => s.name === 'Rescue').handouts.includes('Dig notes'));
  });

  it('a scene cell of two scene links joined by `and` goes to both scenes (Codex review of the fix above)', () => {
    const dir = copy();
    write(dir, `${SCENES}/Rescue.md`, '---\ntype: scene\nchapter: "[[Chapter 1]]"\nstatus: planned\n---\n\n**Situation:** The rope party.\n');
    editPlan(dir, (t) => t
      .replace('### Scene 5: On the Road (routing)', '### [[Rescue]]')
      .replace("| [[Ash's Note]] | Scene 1 |", "| [[Ash's Note]] | Scene 1 | to build | |\n| Both notes | [[The Bell Tower]] and [[Rescue]] |"));
    const m = sheet(dir);
    const has = (name, row) => (m.scenes.find((s) => s.name === name) || { handouts: ['MISSING'] }).handouts.includes(row);
    assert.ok(has('The Bell Tower', 'Both notes'), JSON.stringify(m.scenes.map((s) => [s.name, s.handouts])));
    assert.ok(has('Rescue', 'Both notes'), JSON.stringify(m.scenes.map((s) => [s.name, s.handouts])));
  });

  it("a root picture is held as `./name`, so the players' view never opens a same-named one in the pictures folder", () => {
    const dir = hubVault();
    write(dir, 'dawn.png', 'root');
    write(dir, '_attachments/dawn.png', 'attached');
    write(dir, 'Maps/gatehouse.png', 'qualified');
    const scene = `${SCENES}/Dawn Camp.md`;
    fs.writeFileSync(path.join(dir, scene), readText(path.join(dir, scene))
      .replace('backdrop: "[[dawn.png]]"', 'backdrop: "[[./dawn.png]]"')
      .replace('backdrop: "[[gatehouse.png]]"', 'backdrop: "[[Maps/gatehouse.png]]"'));
    const m = sheet(dir);
    const hub = m.beats.find((b) => b.title.startsWith('Dawn Camp'));
    assert.strictEqual(m.scenes.find((s) => s.hub === hub.key && s.place === CHAPEL).backdrop, './dawn.png');
    assert.strictEqual(m.scenes.find((s) => s.hub === hub.key && s.place === GATE_HOUSE).backdrop, 'Maps/gatehouse.png');
  });

  it('carry-over lists an unplayed chapter scene', () => {
    const m = sheet(copy());
    const un = m.scenes.find((s) => s.sceneNote === `${SCENES}/Unplayed.md`);
    assert.ok(un);
    assert.strictEqual(un.beat, null);
    assert.strictEqual(un.hub, null);
    assert.strictEqual(un.made, 'prep');
    assert.strictEqual(un.contingency, false);
    // the Bell Tower scene note is a beat's: listed once, as the beat
    assert.strictEqual(m.scenes.filter((s) => s.sceneNote === `${SCENES}/The Bell Tower.md`).length, 1);
    // beats first, in Plan order, then the carry-over
    assert.strictEqual(m.scenes[m.scenes.length - 1], un);
  });

  it("a carried-over scene's people include its own NPCs list, with counts, beside its entities and hidden", () => {
    const dir = copy();
    write(dir, `${SCENES}/Unplayed.md`, `---
type: scene
chapter: "[[Chapter 1]]"
status: planned
entities: ["[[Brother Ash]]"]
hidden: ["[[Brother Ash]]"]
---

**Situation:** A scene nobody has used yet.

## NPCs
- **[[Frost Wolf]] (2):** guarding the door
- **[[Brother Ash]]:** asleep
`);
    const un = sheet(dir).scenes.find((s) => s.sceneNote === `${SCENES}/Unplayed.md`);
    const wolf = un.people.find((p) => /Frost Wolf/.test(p.note || ''));
    assert.ok(wolf, JSON.stringify(un.people));
    assert.strictEqual(wolf.count, 2);
    assert.strictEqual(un.people.filter((p) => /Brother Ash/.test(p.note || '')).length, 1);
    assert.ok(un.hidden.some((h) => /Brother Ash/.test(h)));
  });

  it('a played scene note is not carried over', () => {
    const dir = copy();
    const p = path.join(dir, SCENES, 'Unplayed.md');
    fs.writeFileSync(p, readText(p).replace('status: planned', 'status: played'));
    write(dir, `${SCENES}/Dropped.md`, '---\ntype: scene\nchapter: "[[Chapter 1]]"\nstatus: dropped\n---\nx\n');
    const m = sheet(dir);
    assert.ok(!m.scenes.some((s) => /Unplayed|Dropped/.test(s.sceneNote || '')));
  });

  it('carry-over leaves out old prep: legacy words and a session folder; paused always stays, a skipped scene too (#1101)', () => {
    const dir = copy();
    const scene = (status, extra = '') => `---\ntype: scene\nchapter: "[[Chapter 1]]"\nstatus: ${status}\n${extra}---\nx\n`;
    write(dir, `${SCENES}/Was Ready.md`, scene('ready'));
    write(dir, `${SCENES}/Was Modified.md`, scene('modified'));
    write(dir, `${SCENES}/No Word.md`, scene('someday'));
    write(dir, 'Chapters/Chapter 1/Sessions/Session 01/Old Layout.md', scene('planned'));
    write(dir, 'Chapters/Chapter 1/Sessions/Session 01/Old Paused.md', scene('paused'));
    write(dir, `${SCENES}/Session One Opener.md`, scene('planned'));
    write(dir, `${SCENES}/Held For Later.md`, scene('planned'));
    write(dir, `${SCENES}/Paused Last Time.md`, scene('paused'));
    write(dir, 'Chapters/Chapter 1/Sessions/Session 01/Session 01 - Earlier - Plan.md',
      '---\ntype: session-plan\nsession_number: 1\n---\n\n## Planned Scenes\n\n### [[Session One Opener]]\n\n### [[Paused Last Time]]\n\nLater, maybe: [[Held For Later]]\n');
    const offered = sheet(dir).scenes.filter((s) => s.beat === null).map((s) => path.basename(s.sceneNote || ''));
    // `ready` is planned and still to play; `modified` is played
    assert.ok(offered.includes('Was Ready.md'), offered.join());
    assert.ok(!offered.includes('Was Modified.md'), offered.join());
    assert.ok(!offered.includes('No Word.md'), offered.join());
    assert.ok(!offered.includes('Old Layout.md'), offered.join());
    assert.ok(offered.includes('Old Paused.md'), offered.join());
    // a beat of Session 01's Plan left planned: wrap-up's Skipped Prep, held for later (the prep queue lists it too)
    assert.ok(offered.includes('Session One Opener.md'), offered.join());
    assert.ok(offered.includes('Held For Later.md'), offered.join());
    assert.ok(offered.includes('Paused Last Time.md'), offered.join());
    // paused at a chapter break: still offered from the next chapter (the queue lists it wherever it sits)
    write(dir, 'Chapters/Chapter 0/Scenes/Paused Before.md', scene('paused'));
    const across = sheet(dir).scenes.filter((s) => s.beat === null).map((s) => path.basename(s.sceneNote || ''));
    assert.ok(across.includes('Paused Before.md'), across.join());
  });

  it("who's here is the NPCs list, not every person entities links; a linked document that is no handout stays out (#1099)", () => {
    const dir = copy();
    const bell = `${SCENES}/The Bell Tower.md`;
    write(dir, 'Documents/Muster Extract.md', '---\ntype: document\n---\nx\n');
    write(dir, 'Documents/Tower Letter.md', '---\ntype: document\n---\nx\n');
    write(dir, bell, `---
type: scene
chapter: "[[Chapter 1]]"
status: planned
entities: ["[[Brother Ash]]", "[[Abbot Rime]]", "[[Lucan Grey]]", "[[Muster Extract]]", "[[Tower Letter]]"]
hidden: ["[[Lucan Grey]]"]
handouts: ["[[Tower Letter]]"]
---

**Situation:** Abbot Rime is only talked about; Brother Ash is here.

## NPCs
- **[[Brother Ash]]:** at the foot of the stair
`);
    const m = sheet(dir);
    const sc = m.scenes.find((x) => x.sceneNote === bell);
    const people = sc.people.map((p) => p.note);
    assert.ok(people.includes('Characters/NPCs/Brother Ash.md'), people.join());
    assert.ok(!people.includes('Characters/NPCs/Abbot Rime.md'), people.join());
    // held hidden by the Stage: still in the scene
    assert.ok(people.includes('Characters/NPCs/Lucan Grey.md'), people.join());
    assert.ok(!sc.things.includes('Documents/Muster Extract.md'), sc.things.join());
    assert.ok(sc.handouts.includes('Documents/Tower Letter.md'), sc.handouts.join());
    // a scene that names nobody in an NPCs list (the Plan's Who line or its own): the linked people are all it has to go on
    const un = `${SCENES}/Unplayed.md`;
    write(dir, un, '---\ntype: scene\nchapter: "[[Chapter 1]]"\nstatus: planned\nentities: ["[[Abbot Rime]]"]\n---\n\n**Situation:** x\n');
    const bare = sheet(dir).scenes.find((x) => x.sceneNote === un).people.map((p) => p.note);
    assert.ok(bare.includes('Characters/NPCs/Abbot Rime.md'), bare.join());
  });

  it('a table-made scene note is made table', () => {
    const dir = copy();
    write(dir, `${SCENES}/Roy's Register.md`, `---
type: scene
chapter: "[[Chapter 1]]"
status: planned
made_at: table
places: {}
entities: ["[[Wächter]]"]
---

# Roy's Register
`);
    write(dir, 'Characters/NPCs/Wächter.md', '---\ntype: npc\nstatus: alive\n---\nx\n');
    const m = sheet(dir);
    const s = m.scenes.find((x) => x.sceneNote === `${SCENES}/Roy's Register.md`);
    assert.strictEqual(s.made, 'table');
    assert.strictEqual(s.name, "Roy's Register");
    assert.deepStrictEqual(s.people.map((p) => p.note), ['Characters/NPCs/Wächter.md']);
    assert.ok(/^[\w.~-]+$/.test(s.key), s.key);
  });

  it('no Plan: only carry-over scenes', () => {
    const dir = copy();
    write(dir, `${SCENES}/At The Table.md`, '---\ntype: scene\nchapter: "[[Chapter 1]]"\nstatus: planned\nmade_at: table\n---\nx\n');
    // the Plan names no scene: no beats, still no throw
    editPlan(dir, (t) => t.replace(/## Planned Scenes[\s\S]*?(?=## Handouts)/, '').replace(/## Contingency Scenes[\s\S]*?(?=## Handouts)/, ''));
    const m = sheet(dir);
    assert.deepStrictEqual(m.beats, []);
    // the same with no Plan at all (the record's session)
    const none = readSheet(dir, { session: { index: null, title: 'Session 2', chapter: 'Chapters/Chapter 1/Chapter 1.md', number: 2 } });
    assert.deepStrictEqual(none.scenes.map((s) => s.key), m.scenes.map((s) => s.key));
    assert.ok(m.scenes.length >= 1);
    assert.ok(m.scenes.every((s) => s.beat === null && s.hub === null));
    assert.strictEqual(m.scenes.find((s) => /At The Table/.test(s.sceneNote)).made, 'table');
  });

  it('a session with no chapter and no Plan gives an empty list', () => {
    const dir = mkTmp('rs-sc-empty-');
    write(dir, 'Characters/PCs/Ada.md', '---\ntype: pc\n---\n');
    const m = readSheet(dir, { session: { index: null, title: 'Session 1', chapter: null, number: 1 } });
    assert.deepStrictEqual(m.scenes, []);
  });

  it('contingency flagged', () => {
    const m = sheet(copy());
    const wolves = m.beats[5];
    assert.strictEqual(entry(m, wolves.key).contingency, true);
    assert.strictEqual(entry(m, m.beats[0].key).contingency, false);
  });

  it('awkward names survive', () => {
    const dir = copy();
    write(dir, 'Locations/Roy\'s Register.md', '---\ntype: location\n---\nx\n');
    write(dir, 'Characters/NPCs/Margaret Cavendish.md', '---\ntype: npc\nstatus: alive\n---\nx\n');
    write(dir, 'Characters/NPCs/Wächter.md', '---\ntype: npc\nstatus: alive\n---\nx\n');
    editPlan(dir, (t) => t.replace('### Scene 3: Dawn (hub)', '### [[Registry Hub]] (hub)').replace('**The orchard**: bare trees and a ladder.\n- Nobody is there.',
      '**Where they can go**\n- **[[Roy\'s Register]]:** ledgers; [[Margaret Cavendish|Margaret "Meg" Cavendish]] keeps the keys.\n- **[[The Chapel Yard]]:** graves.'));
    write(dir, `${SCENES}/Registry Hub.md`, `---
type: scene
chapter: "[[Chapter 1]]"
status: planned
places:
  "[[Roy's Register]]":
    entities: ["[[Wächter]]"]
    handouts: ["[[Roy's ledger.png]]"]
---
x
`);
    const m = sheet(dir);
    const reg = m.scenes.find((s) => s.place === "Locations/Roy's Register.md");
    assert.ok(reg);
    assert.ok(reg.people.some((p) => p.note === 'Characters/NPCs/Wächter.md'));
    assert.ok(reg.people.some((p) => p.note === 'Characters/NPCs/Margaret Cavendish.md'));
    assert.deepStrictEqual(reg.handouts, ["Roy's ledger.png"]);
    assert.doesNotThrow(() => JSON.stringify(m.scenes));
  });
});
