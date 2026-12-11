'use strict';
const { describe, it, after } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { readRunSheet, completeness } = require('../lib/run-sheet/read');
const { normalise } = require('../lib/run-sheet/keys');
const { writeSettings } = require('./helpers/vault-files');
const { haystack, missingLines, readText } = require('./helpers/run-sheet-lines');

// Every scratch dir is removed when the file's tests finish.
const made = [];
const mkTmp = (prefix) => { const d = fs.mkdtempSync(path.join(os.tmpdir(), prefix)); made.push(d); return d; };
after(() => { for (const d of made) fs.rmSync(d, { recursive: true, force: true }); });

const FIXTURE = path.join(__dirname, 'fixtures', 'run-sheet');
const PLAN = 'Chapters/Chapter 1/Sessions/Session 02/Session 02 - The Test - Plan.md';
const ADA = 'Characters/PCs/Ada Moss.md';
const BEN = 'Characters/PCs/Ben Hart.md';
const PARTY = [ADA, BEN];

function copy() {
  const dir = mkTmp('rs-');
  fs.cpSync(FIXTURE, dir, { recursive: true });
  writeSettings(dir, { 'vault.system': 'dnd5e' });
  return dir;
}

const write = (dir, rel, text) => {
  fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
  fs.writeFileSync(path.join(dir, rel), text);
};
const LUCAN_NOTE = 'Characters/NPCs/Lucan Grey.md';
const bodyOf = (text) => text.replace(/^---\n[\s\S]*?\n---\n/, '');

// The reverse: each line a beat keeps in `extra` is a line its sources hold (the Plan, the scene
// notes), never words a reader made up, such as a `**Who:** or .` residue.
function strayLines(dir, planBody, model) {
  const notes = model.beats.map((b) => b.sceneNote).filter(Boolean).map((p) => readText(path.join(dir, p)));
  const src = normalise([planBody, ...notes].join('\n¶\n'));
  return model.beats.flatMap((b) => b.extra.split('\n')).filter((l) => l.trim() && !src.includes(normalise(l)));
}

describe('run sheet reader', () => {
  it('reads the fixture plan end to end', () => {
    const dir = copy();
    const m = readRunSheet(dir, PLAN, { party: PARTY });
    // the settings' alias `dnd5e` reads as the tool's id for the system
    assert.strictEqual(m.system, 'dnd-5e-2024');
    assert.strictEqual(m.plan, PLAN);
    assert.deepStrictEqual(m.session, {
      index: 'Chapters/Chapter 1/Sessions/Session 02/Session 02 - The Test.md',
      title: 'Session 02 - The Test',
      chapter: 'Chapters/Chapter 1/Chapter 1.md',
      number: 2,
    });
    assert.match(m.brief.overview, /\[\[Brother Ash\]\] guards it/);
    assert.match(m.brief.world, /third of Frostfall/);
    assert.match(m.brief.stops, /The bell is rung/);
    assert.match(m.threads, /The tracks lead to the gate/);
    assert.strictEqual(m.beats.length, 6);
    assert.strictEqual(m.pcs.length, 2);
    assert.deepStrictEqual(m.people.map((p) => p.name), ['Brother Ash', 'Sister Fen', 'Lucan Grey']);
    // first seen: the Quick Reference names three before the scenes, the scene note adds the fourth
    assert.deepStrictEqual(m.places, [
      'Locations/The Gate.md', 'Locations/The Chapel Yard.md', 'Locations/The Gate House.md', 'Locations/The Bell Tower Room.md',
    ]);
    assert.strictEqual(new Set(m.places).size, m.places.length);
    assert.deepStrictEqual(m.maps, ['Documents/Map of the Gate.md']);
    assert.strictEqual(m.handouts.length, 1);
    const titles = m.prep.map((p) => p.title);
    assert.ok(titles.includes('Table Talk'));
    assert.deepStrictEqual(titles, [
      'Session Intent', 'GM Notes', 'Previously On...', 'World State', 'Planned Scenes', 'Contingency Scenes',
      'Open Questions', 'Gaps & Actions', 'Table Talk',
    ]);
    // foes are filled per beat: Ash, three wolves, Lucan as an ally
    const gate = m.beats[0];
    assert.deepStrictEqual(gate.foes.map((f) => f.name), ['Brother Ash', 'Frost Wolf 1', 'Frost Wolf 2', 'Frost Wolf 3', 'Lucan Grey']);
    assert.strictEqual(gate.foes[4].ally, true);
    // the beats carry their Type and any arrivals; every fight row has a prepNote (null where the beat can fight)
    assert.ok(m.beats.every((b) => typeof b.type === 'string' && Array.isArray(b.arrivals)));
    assert.ok(m.beats.flatMap((b) => b.foes).every((f) => 'prepNote' in f));
    // run long: the next Plan, the unplayed scenes, the Planning notes, the contingencies
    assert.strictEqual(m.runLong.nextPlan, 'Chapters/Chapter 1/Sessions/Session 03/Session 03 - Next - Plan.md');
    assert.deepStrictEqual(m.runLong.scenes, ['Chapters/Chapter 1/Scenes/The Bell Tower.md', 'Chapters/Chapter 1/Scenes/Unplayed.md']);
    assert.deepStrictEqual(m.runLong.planning, [{ note: 'Chapters/Chapter 1/Planning/Arc.md', kind: 'arc', heads: ['The Arc', 'Beats To Hit'] }]);
    assert.deepStrictEqual(m.runLong.contingencies, [m.beats[5].key]);
    // every path in the model has a Note; withheld is read
    assert.strictEqual(m.notes['Locations/The Gate House.md'].withheld, true);
    assert.strictEqual(m.notes['Documents/Map of the Gate.md'].docType, 'map');
    assert.deepStrictEqual(m.notes['Characters/NPCs/Lucan Grey.md'].aliases, ['Lucan']);
    assert.strictEqual(m.notes['Characters/NPCs/Lucan Grey.md'].unseenAs, '');
    for (const p of m.places) assert.ok(m.notes[p], p);
    // every Plan link is on the page; a link to nowhere warns once
    assert.deepStrictEqual(m.warnings.filter((w) => w.kind === 'not-on-page'), []);
    const missing = m.warnings.filter((w) => w.kind === 'missing-note').map((w) => w.text).sort();
    assert.deepStrictEqual(missing, [
      '[[Missing Person]] matches no note in the vault',
      '[[Nobody Here]] matches no note in the vault',
      '[[Nobody PC]] matches no note in the vault',
    ]);
    const keys = m.warnings.map((w) => JSON.stringify([w.kind, w.note, w.text]));
    assert.strictEqual(new Set(keys).size, keys.length);
    assert.deepStrictEqual(JSON.parse(JSON.stringify(m)), m);
  });

  it('every plan line is kept somewhere', () => {
    const dir = copy();
    const m = readRunSheet(dir, PLAN, { party: PARTY });
    const body = bodyOf(readText(path.join(dir, PLAN)));
    assert.deepStrictEqual(missingLines(body, m), []);
    assert.deepStrictEqual(strayLines(dir, body, m), []);
    // the checks can fail: a field emptied shows up, and so does a made-up residue
    const stray = JSON.parse(JSON.stringify(m));
    stray.beats[1].extra += '\n\n**Who:** or .';
    assert.deepStrictEqual(strayLines(dir, body, stray), ['**Who:** or .']);
    const cut = JSON.parse(JSON.stringify(m));
    cut.beats[0].situation = '';
    assert.deepStrictEqual(missingLines(body, cut), ['**Situation:** The gate is shut and the bell', 'rope hangs cut; Brother Ash will not open it until it rings.']);
    // with no party, the PC lines are still kept
    const alone = readRunSheet(dir, PLAN);
    assert.deepStrictEqual(missingLines(body, alone), []);
    // a Who line joined by `or` is kept as written, not as a residue
    const p = path.join(dir, PLAN);
    fs.writeFileSync(p, readText(p).replace('**Who:** [[Sister Fen]], [[Ada Moss]] and the bell-ringer',
      '**Who:** [[Sister Fen]], [[Brother Venn]] or [[Abbot Rime]].'));
    const or = readRunSheet(dir, PLAN, { party: PARTY });
    const orBody = bodyOf(readText(p));
    assert.deepStrictEqual(missingLines(orBody, or), []);
    assert.deepStrictEqual(strayLines(dir, orBody, or), []);
  });

  it('every line of a real hub plan is kept somewhere', () => {
    const dir = copy();
    const rel = 'Chapters/Chapter 1/Sessions/Session 04/Session 04 - The Abbey - Plan.md';
    const hub = readText(path.join(__dirname, 'fixtures', 'run-sheet-hub-plan.md'));
    write(dir, rel, `---\ntype: session-plan\nsession: "[[Session 04 - The Abbey]]"\nchapter: "[[Chapter 1]]"\n---\n\n${hub}`);
    const m = readRunSheet(dir, rel, { party: PARTY });
    assert.strictEqual(m.beats.length, 2);
    assert.strictEqual(m.session.number, 4);
    assert.deepStrictEqual(missingLines(hub, m), []);
    assert.deepStrictEqual(strayLines(dir, hub, m), []);
    assert.deepStrictEqual(m.warnings.filter((w) => w.kind === 'not-on-page'), []);
  });

  it('every line of the plan skeleton is kept somewhere, and its places and spots are on the model', () => {
    const dir = mkTmp('rs-skel-');
    fs.cpSync(path.join(__dirname, 'fixtures', 'run-sheet-skeleton'), dir, { recursive: true });
    const skeleton = readText(path.join(__dirname, '..', '..', '..', 'tests', 'fixtures', 'plan-skeleton.md'));
    const rel = 'Plan.md';
    write(dir, rel, skeleton);
    const m = readRunSheet(dir, rel, { party: [] });
    const body = bodyOf(skeleton);
    assert.deepStrictEqual(missingLines(body, m), []);
    assert.deepStrictEqual(strayLines(dir, body, m), []);
    assert.deepStrictEqual(m.beats.map((b) => b.placeFrom), ['place', null, null, 'place', null]);
    assert.deepStrictEqual(m.beats[1].spots.map((x) => x.md).filter(Boolean).length, 2);
    // the place and the hub's location are on the page's places
    assert.deepStrictEqual(m.places, ['Locations/Location.md', 'Locations/The Vicarage.md']);
    assert.deepStrictEqual(m.warnings.filter((w) => w.kind === 'no-place'), []);
    assert.deepStrictEqual(JSON.parse(JSON.stringify(m)), m);
  });

  it('completeness reports a link a field dropped', () => {
    const dir = copy();
    const m = readRunSheet(dir, PLAN, { party: PARTY });
    const body = bodyOf(readText(path.join(dir, PLAN)));
    assert.deepStrictEqual(completeness(body, m).filter((w) => w.kind === 'not-on-page'), []);
    const edited = JSON.parse(JSON.stringify(m));
    // a reader that took the Who line whole and lost Sister Fen from it
    for (const b of edited.beats) {
      b.who = b.who.filter((w) => w.name !== 'Sister Fen');
      // S6-D7: an untyped beat can fight, so Sister Fen's who entry also made a benched row; the lost reader lost that too
      b.foes = b.foes.filter((f) => f.name !== 'Sister Fen');
      b.extra = b.extra.replace(/^\*\*Who:\*\*.*$/m, '');
    }
    const rows = completeness(body, edited).filter((w) => w.kind === 'not-on-page');
    assert.strictEqual(rows.length, 1);
    assert.strictEqual(rows[0].note, PLAN);
    assert.match(rows[0].text, /Planned Scenes/);
    assert.match(rows[0].text, /\[\[Sister Fen\]\]/);
  });

  it('the links map resolves aliases', () => {
    const dir = copy();
    const p = path.join(dir, PLAN);
    fs.writeFileSync(p, readText(p).replace('The players like the wolves.', 'The players like the wolves and [[Lucan]].'));
    const m = readRunSheet(dir, PLAN, { party: PARTY });
    assert.strictEqual(m.links.Lucan, 'Characters/NPCs/Lucan Grey.md');
    assert.strictEqual(m.links['Brother Ash'], 'Characters/NPCs/Brother Ash.md');
    assert.strictEqual(m.links['Nobody Here'], null);
  });

  it('run long uses the chapter link, and stops at the vault root', () => {
    // a Plan outside its chapter folder still finds the chapter by its link
    const dir = copy();
    const moved = 'Elsewhere/Session 02 - The Test - Plan.md';
    write(dir, moved, readText(path.join(dir, PLAN)));
    fs.rmSync(path.join(dir, PLAN));
    const m = readRunSheet(dir, moved, { party: PARTY });
    assert.strictEqual(m.runLong.nextPlan, 'Chapters/Chapter 1/Sessions/Session 03/Session 03 - Next - Plan.md');
    assert.strictEqual(m.runLong.scenes.length, 2);

    // a flat Sessions folder at the vault root and no chapter link: nothing to fall back on
    const flat = copy();
    const rel = 'Sessions/Session 05 - Flat - Plan.md';
    write(flat, rel, '---\ntype: session-plan\n---\n\n## Session Overview\n\nFlat.\n');
    let f;
    assert.doesNotThrow(() => { f = readRunSheet(flat, rel); });
    assert.deepStrictEqual(f.runLong, { nextPlan: null, scenes: [], planning: [], contingencies: [] });
    assert.ok(f.warnings.some((w) => w.kind === 'no-chapter'));
    assert.strictEqual(f.session.number, 5);
    assert.strictEqual(f.session.title, 'Session 05 - Flat');
  });

  describe('map pairs', () => {
    const mapNote = (name, extra = '') => `---\nname: ${name}\ntype: document\ndoc_type: map\n${extra}---\n\nA map.\n`;
    const withPlanLine = (dir, line) => {
      const text = fs.readFileSync(path.join(dir, PLAN), 'utf8');
      fs.writeFileSync(path.join(dir, PLAN), `${text}\n${line}\n`);
    };

    it('maps pair by player_version', () => {
      const dir = copy();
      write(dir, 'Documents/Cellar Plan (GM).md', mapNote('Cellar Plan (GM)', 'player_version: "[[Cellar Sketch]]"\n'));
      write(dir, 'Documents/Cellar Sketch.md', mapNote('Cellar Sketch'));
      withPlanLine(dir, 'See [[Cellar Plan (GM)]].');
      const m = readRunSheet(dir, PLAN, { party: PARTY });
      assert.deepStrictEqual(m.mapPairs, [{ gm: 'Documents/Cellar Plan (GM).md', player: 'Documents/Cellar Sketch.md' }]);
    });

    it('a name pair alone no longer pairs: the GM map is still no Showable map', () => {
      const dir = copy();
      write(dir, 'Documents/Map of the Gate (GM).md', mapNote('Map of the Gate (GM)', 'keeper_overlay: false\n'));
      const m = readRunSheet(dir, PLAN, { party: PARTY });
      assert.deepStrictEqual(m.mapPairs, []);
      assert.ok(m.showableMaps.includes('Documents/Map of the Gate.md'), JSON.stringify(m.showableMaps));
      assert.ok(!m.showableMaps.includes('Documents/Map of the Gate (GM).md'), JSON.stringify(m.showableMaps));
    });

    it('an unlinked twin is paired by its player_version', () => {
      const dir = copy();
      write(dir, 'Documents/Map of the Gate (GM).md', mapNote('Map of the Gate (GM)', 'player_version: "[[Map of the Gate]]"\n'));
      const m = readRunSheet(dir, PLAN, { party: PARTY });
      assert.ok(!m.maps.includes('Documents/Map of the Gate (GM).md'));
      assert.deepStrictEqual(m.mapPairs, [{ gm: 'Documents/Map of the Gate (GM).md', player: 'Documents/Map of the Gate.md' }]);
      // and the GM map links its player map while the Plan names only the GM map
      write(dir, 'Documents/Cellar Plan (GM).md', mapNote('Cellar Plan (GM)', 'player_version: "[[Cellar Sketch]]"\n'));
      write(dir, 'Documents/Cellar Sketch.md', mapNote('Cellar Sketch'));
      withPlanLine(dir, 'See [[Cellar Sketch]].');
      const m2 = readRunSheet(dir, PLAN, { party: PARTY });
      assert.deepStrictEqual(m2.mapPairs.map((p) => p.gm), ['Documents/Map of the Gate (GM).md', 'Documents/Cellar Plan (GM).md']);
    });

    it('a player_version that names no note, or no map, warns on the GM map and is no pair (I4)', () => {
      const dir = copy();
      write(dir, 'Documents/Lone (GM).md', mapNote('Lone (GM)', 'player_version: "[[Cellar Sketchh]]"\n'));
      withPlanLine(dir, 'See [[Lone (GM)]].');
      let m = readRunSheet(dir, PLAN, { party: PARTY });
      assert.deepStrictEqual(m.mapPairs, []);
      assert.ok(m.warnings.some((w) => w.kind === 'map-pair' && w.note === 'Documents/Lone (GM).md'
        && /player_version \[\[Cellar Sketchh\]\] matches no note in the vault/.test(w.text)), JSON.stringify(m.warnings));
      write(dir, 'Documents/Cellar Sketch.md', '---\ntype: document\n---\n\nNot a map.\n');
      write(dir, 'Documents/Lone (GM).md', mapNote('Lone (GM)', 'player_version: "[[Cellar Sketch]]"\n'));
      write(dir, 'Documents/Lone.md', mapNote('Lone'));
      m = readRunSheet(dir, PLAN, { party: PARTY });
      assert.ok(m.warnings.some((w) => w.kind === 'map-pair' && w.note === 'Documents/Lone (GM).md'
        && /player_version \[\[Cellar Sketch\]\] is not a map \(no doc_type: map\)$/.test(w.text)), JSON.stringify(m.warnings));
      // the name pair no longer stands in
      assert.deepStrictEqual(m.mapPairs, []);
    });

    it('a player_version naming the GM map itself warns and is no pair (PR #799 review)', () => {
      const dir = copy();
      write(dir, 'Documents/Foo (GM).md', mapNote('Foo (GM)', 'player_version: "[[Foo (GM)]]"\n'));
      write(dir, 'Documents/Foo.md', mapNote('Foo'));
      withPlanLine(dir, 'See [[Foo (GM)]].');
      const m = readRunSheet(dir, PLAN, { party: PARTY });
      assert.deepStrictEqual(m.mapPairs, []);
      assert.ok(m.warnings.some((w) => w.kind === 'map-pair' && w.note === 'Documents/Foo (GM).md' && /player_version \[\[Foo \(GM\)\]\] is this map itself/.test(w.text)), JSON.stringify(m.warnings));
    });

    it('an overlay (keeper_overlay: true) is never a Showable map, paired or not', () => {
      const dir = copy();
      write(dir, 'Documents/Gate Traps.md', mapNote('Gate Traps', 'keeper_overlay: true\nplayer_version: "[[Map of the Gate]]"\n'));
      withPlanLine(dir, 'See [[Gate Traps]].');
      const m = readRunSheet(dir, PLAN, { party: PARTY });
      assert.deepStrictEqual(m.mapPairs, [{ gm: 'Documents/Gate Traps.md', player: 'Documents/Map of the Gate.md' }]);
      assert.ok(!(m.showableMaps || []).includes('Documents/Gate Traps.md'));
    });

    it('a lone overlay (keeper_overlay: true, no player_version, no "(GM)" name) is never a Showable map', () => {
      const dir = copy();
      write(dir, 'Documents/Lone Traps.md', mapNote('Lone Traps', 'keeper_overlay: true\n'));
      const m = readRunSheet(dir, PLAN, { party: PARTY });
      assert.ok(m.showableMaps.includes('Documents/Map of the Gate.md'), JSON.stringify(m.showableMaps));
      assert.ok(!m.showableMaps.includes('Documents/Lone Traps.md'), JSON.stringify(m.showableMaps));
    });

    // PR A review 9 and 10: a "(GM)" name: field, and a hand-quoted keeper_overlay, hold a map off the Show list
    for (const [file, name, extra] of [['Harbour Marked', 'Harbour (GM)', 'keeper_overlay: false\n'], ['Quoted Traps', 'Quoted Traps', 'keeper_overlay: "true"\n']]) {
      it(`a map named ${name} with ${extra.trim()} is never a Showable map`, () => {
        const dir = copy();
        write(dir, `Documents/${file}.md`, mapNote(name, extra));
        const m = readRunSheet(dir, PLAN, { party: PARTY });
        assert.ok(m.showableMaps.includes('Documents/Map of the Gate.md'), JSON.stringify(m.showableMaps));
        assert.ok(!m.showableMaps.includes(`Documents/${file}.md`), JSON.stringify(m.showableMaps));
      });
    }

    it('maps keeps its strings, a lone map is not paired, a broken link does not throw', () => {
      const dir = copy();
      let m = readRunSheet(dir, PLAN, { party: PARTY });
      assert.deepStrictEqual(m.maps, ['Documents/Map of the Gate.md']);
      assert.deepStrictEqual(m.mapPairs, []);
      write(dir, 'Documents/Lone (GM).md', mapNote('Lone (GM)', 'player_version: "[[Nowhere At All]]"\n'));
      withPlanLine(dir, 'See [[Lone (GM)]].');
      m = readRunSheet(dir, PLAN, { party: PARTY });
      assert.deepStrictEqual(m.maps, ['Documents/Map of the Gate.md', 'Documents/Lone (GM).md']);
      assert.deepStrictEqual(m.mapPairs, []);
    });
  });

  describe('unmask', () => {
    const ASH = 'Characters/NPCs/Brother Ash.md';
    const LUCAN = 'Characters/NPCs/Lucan Grey.md';

    it('gm_aliases alone is not a disguise', () => {
      const m = readRunSheet(copy(), PLAN, { party: PARTY });
      assert.strictEqual(m.notes[LUCAN].unmask, null);
      assert.strictEqual(m.notes[ASH].unmask, null);
    });

    // The fixture as the test edits it: frontmatter lines added after `type: npc`, and Playing Them lines before
    // `- **Tell:**`. A Windows checkout gives the fixture CRLF line ends (no .gitattributes), so a match on
    // `type: npc\n` alone found nothing there and the note kept no unmasked_name.
    // So the added lines take the note's own line ends.
    const withAsh = (text, fmLines, beforeTell = '') => {
      const eol = text.includes('\r\n') ? '\r\n' : '\n';
      const own = (t) => t.replace(/\r?\n/g, eol);
      return text.replace(/type: npc\r?\n/, `type: npc${eol}${own(fmLines)}`).replace('- **Tell:**', `${own(beforeTell)}- **Tell:**`);
    };

    it('a CRLF note (a Windows checkout) gives the same unmask', () => {
      const dir = copy();
      const crlf = fs.readFileSync(path.join(FIXTURE, ASH), 'utf8').replace(/\r?\n/g, '\r\n');
      write(dir, ASH, withAsh(crlf, 'unmasked_name: The Ember Abbot\n', '- **Unmasked:** cold\n'));
      const m = readRunSheet(dir, PLAN, { party: PARTY });
      assert.deepStrictEqual(m.notes[ASH].unmask, { name: 'The Ember Abbot', portrait: null, playAs: 'cold rubs his thumb along the rope scar', since: null });
    });

    it('unmasked_name gives an unmask', () => {
      const dir = copy();
      const ash = withAsh(fs.readFileSync(path.join(dir, ASH), 'utf8'),
        'unmasked_name: " The Ember Abbot "\nunmasked_portrait: "_attachments/ember.png"\n', '- **Unmasked:** cold, never says "indeed"\n');
      write(dir, ASH, ash);
      write(dir, '_attachments/ember.png', 'x');
      const m = readRunSheet(dir, PLAN, { party: PARTY });
      assert.deepStrictEqual(m.notes[ASH].unmask, {
        name: 'The Ember Abbot',
        portrait: '_attachments/ember.png',
        playAs: 'cold, never says "indeed" rubs his thumb along the rope scar', since: null,
      });
      // the disguise's own name and play-as are unchanged
      assert.strictEqual(m.notes[ASH].name, 'Brother Ash');
      assert.match(m.people.find((p) => p.note === ASH).playAs, /^slow, fond of the word/);
    });

    it('an unmask with no face or Unmasked line has what the note gives, and a missing face warns', () => {
      const dir = copy();
      const ash = fs.readFileSync(path.join(dir, ASH), 'utf8');
      write(dir, ASH, withAsh(ash, 'unmasked_name: The Ember Abbot\nunmasked_portrait: ""\n'));
      let m = readRunSheet(dir, PLAN, { party: PARTY });
      // no Unmasked line: the true self speaks as the disguise does (Speech is kept by --unmask)
      assert.deepStrictEqual(m.notes[ASH].unmask, { name: 'The Ember Abbot', portrait: null, playAs: 'slow, fond of the word "indeed" rubs his thumb along the rope scar', since: null });
      write(dir, ASH, withAsh(ash, 'unmasked_name: The Ember Abbot\nunmasked_portrait: nowhere.png\n'));
      m = readRunSheet(dir, PLAN, { party: PARTY });
      assert.strictEqual(m.notes[ASH].unmask.portrait, null);
      assert.ok(m.warnings.some((w) => w.kind === 'no-portrait' && w.note === ASH && /unmasked_portrait nowhere\.png .*the Unmask has no face/.test(w.text)), JSON.stringify(m.warnings));
    });

    const withFm = (dir, lines) => {
      const ash = fs.readFileSync(path.join(FIXTURE, ASH), 'utf8');
      write(dir, ASH, withAsh(ash, lines));
      return readRunSheet(dir, PLAN, { party: PARTY });
    };
    const unmaskWarnings = (m) => m.warnings.filter((w) => w.kind === 'unmask' && w.note === ASH);

    it('a true name written as a link is the name it links (C1)', () => {
      for (const value of ['"[[The Ember Abbot]]"', '"[[The Ember Abbot|the abbot]]"', '[[The Ember Abbot]]', '"[[NPCs/The Ember Abbot]]"']) {
        const m = withFm(copy(), `unmasked_name: ${value}\n`);
        assert.strictEqual(m.notes[ASH].unmask && m.notes[ASH].unmask.name, 'The Ember Abbot', value);
        assert.deepStrictEqual(unmaskWarnings(m), [], value);
      }
    });

    it('an unmasked_name that names no one warns and gives no Unmask (C1)', () => {
      const m = withFm(copy(), 'unmasked_name: "[[]]"\n');
      assert.strictEqual(m.notes[ASH].unmask, null);
      assert.ok(unmaskWarnings(m).some((w) => /unmasked_name holds \[\[\]\], which names no one: no Unmask on the sheet/.test(w.text)), JSON.stringify(m.warnings));
    });

    it('a true face written as a link or a list of one is found (PR #799 review)', () => {
      for (const face of ['"[[ember.png]]"', '"![[_attachments/ember.png|200]]"', '[[ember.png]]', '\n  - "[[ember.png]]"']) {
        const dir = copy();
        write(dir, '_attachments/ember.png', 'x');
        const m = withFm(dir, `unmasked_name: The Ember Abbot\nunmasked_portrait: ${face}\n`);
        assert.strictEqual(m.notes[ASH].unmask && m.notes[ASH].unmask.portrait, '_attachments/ember.png', face);
        assert.ok(!m.warnings.some((w) => w.kind === 'no-portrait' && w.note === ASH), face);
      }
    });

    it('a face with no true name warns (M2)', () => {
      const dir = copy();
      write(dir, '_attachments/ember.png', 'x');
      const m = withFm(dir, 'unmasked_portrait: "_attachments/ember.png"\n');
      assert.strictEqual(m.notes[ASH].unmask, null);
      assert.ok(unmaskWarnings(m).some((w) => w.text === 'unmasked_portrait is set but unmasked_name is empty: no Unmask on the sheet'), JSON.stringify(m.warnings));
    });

    it('several true names warn and show none, as reveal refuses them (M3)', () => {
      const m = withFm(copy(), 'unmasked_name: [The Ember Abbot, Old Cinders]\n');
      assert.strictEqual(m.notes[ASH].unmask, null);
      assert.ok(unmaskWarnings(m).some((w) => w.text === 'unmasked_name is a list of 2 names; give it the one true name: no Unmask on the sheet'), JSON.stringify(m.warnings));
    });
  });

  it('plan with only a title reads to an empty model', () => {
    const dir = copy();
    write(dir, 'Lonely - Plan.md', '# Lonely\n');
    const m = readRunSheet(dir, 'Lonely - Plan.md');
    assert.deepStrictEqual(m.session, { index: null, title: 'Lonely', chapter: null, number: null });
    assert.deepStrictEqual(m.brief, { overview: '', world: '', stops: '' });
    for (const f of ['handouts', 'pcs', 'unmatchedPcLines', 'beats', 'people', 'places', 'maps', 'mapPairs']) assert.deepStrictEqual(m[f], [], f);
    assert.strictEqual(m.threads, '');
    assert.deepStrictEqual(m.runLong, { nextPlan: null, scenes: [], planning: [], contingencies: [] });
    // the title line is the lead text: kept, not dropped
    assert.deepStrictEqual(m.prep, [{ title: '', md: '# Lonely' }]);
    assert.deepStrictEqual(m.links, {});
    // only the Plan's own note and the party's companion (#982: every sheet has the party's companions to place): the
    // index's warning about a broken note this sheet never touches is left out
    assert.deepStrictEqual(Object.keys(m.notes), ['Lonely - Plan.md', 'Characters/NPCs/Lucan Grey.md']);
    assert.deepStrictEqual(m.companions.map((c) => c.note), ['Characters/NPCs/Lucan Grey.md']);
    assert.ok(!m.warnings.some((w) => w.note === 'Characters/NPCs/Broken.md'));
    // a vault-wide one (note null) stays
    assert.ok(m.warnings.some((w) => w.kind === 'ambiguous-name'));
    assert.ok(m.warnings.some((w) => w.kind === 'no-party'));
  });

  it('a Plan that cannot be read is the one error', () => {
    const dir = copy();
    assert.throws(() => readRunSheet(dir, 'No Such - Plan.md'), /No Such - Plan\.md/);
  });

  it('a Plan outside the vault is that same error', () => {
    const dir = copy();
    assert.throws(() => readRunSheet(dir, '../Elsewhere - Plan.md'), /the Plan \.\.\/Elsewhere - Plan\.md is not inside the vault/);
    const away = path.join(mkTmp('rs-'), 'Away - Plan.md');
    fs.writeFileSync(away, '## Session Overview\n\nAway.\n');
    assert.throws(() => readRunSheet(dir, away), (err) => err.message.includes(away) && /not inside the vault/.test(err.message));
  });

  it('odd settings and frontmatter read with warnings, never a throw', () => {
    const dir = copy();
    writeSettings(dir, ': : not yaml [');
    const p = path.join(dir, PLAN);
    fs.writeFileSync(p, readText(p).replace('canon_status: DRAFT', 'canon_status: [DRAFT'));
    const m = readRunSheet(dir, PLAN, { party: PARTY });
    assert.strictEqual(m.system, null);
    assert.strictEqual(m.beats.length, 6);
    assert.ok(m.warnings.some((w) => w.kind === 'unreadable-frontmatter' && w.note === PLAN));
  });

  it('reading writes nothing', () => {
    const dir = copy();
    const snap = () => {
      const out = [];
      const walk = (d) => {
        for (const e of fs.readdirSync(d, { withFileTypes: true })) {
          const full = path.join(d, e.name);
          if (e.isDirectory()) walk(full);
          out.push(`${path.relative(dir, full)} ${fs.statSync(full).mtimeMs}`);
        }
      };
      walk(dir);
      return out.sort();
    };
    const before = snap();
    readRunSheet(dir, PLAN, { party: PARTY });
    assert.deepStrictEqual(snap(), before);
  });
  it('every key in the model is unique', () => {
    const dir = copy();
    const p = path.join(dir, PLAN);
    fs.writeFileSync(p, readText(p)
      .replace('- **[[Frost Wolf]] (3):** hunting', '- **[[Frost Wolf]] (3):** hunting\n- **[[Frost Wolf]] (2):** circling')
      .replace('| [[Lucan Grey]] | Ally scout |', '| [[Brother Ash]] | Bell keeper | Second row | [[The Gate]] |\n| [[Lucan Grey]] | Ally scout |'));
    const m = readRunSheet(dir, PLAN, { party: PARTY });
    const keys = [];
    const walk = (v) => {
      if (Array.isArray(v)) v.forEach(walk);
      else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) { if (k === 'key') keys.push(x); else walk(x); }
    };
    // model.scenes echoes the beats' and spots' keys on purpose (the Stage's scene keys); its own are checked in run-sheet-scenes-model
    walk({ ...m, scenes: undefined });
    assert.ok(keys.length > 20);
    assert.deepStrictEqual(keys.filter((k, i) => keys.indexOf(k) !== i), []);
    assert.strictEqual(m.beats[0].foes.filter((f) => f.note === 'Creatures/Frost Wolf.md').length, 5);
    assert.strictEqual(m.people.filter((x) => x.note === 'Characters/NPCs/Brother Ash.md').length, 2);
  });

  it('a party PC whose frontmatter does not parse keeps both its warnings', () => {
    const dir = copy();
    write(dir, BEN, '---\ntype: pc\nname: [unclosed\n---\n\nHi.\n');
    const m = readRunSheet(dir, PLAN, { party: PARTY });
    const ben = m.warnings.filter((w) => w.note === BEN).map((w) => w.kind).sort();
    assert.deepStrictEqual(ben, ['unreadable-frontmatter', 'unreadable-pc']);
  });

  it('a PC portrait no picture matches is a warning in the model', () => {
    const m = readRunSheet(copy(), PLAN, { party: PARTY });
    assert.strictEqual(m.pcs.find((x) => x.note === ADA).portrait, null);
    assert.ok(m.warnings.some((w) => w.kind === 'no-portrait' && w.note === ADA));
  });

  it('a second scene section keeps its own preamble', () => {
    const dir = copy();
    const p = path.join(dir, PLAN);
    fs.writeFileSync(p, readText(p).replace('## Contingency Scenes', '## Planned scenes\n\nA late addition.\n\n### The Late Scene\n**Situation:** late.\n\n## Contingency Scenes'));
    const m = readRunSheet(dir, PLAN, { party: PARTY });
    assert.deepStrictEqual(m.prep.filter((x) => /^planned scenes$/i.test(x.title)).map((x) => [x.title, x.md]), [
      ['Planned Scenes', 'Checklists for improvisation, not prose to read.'],
      ['Planned scenes', 'A late addition.'],
    ]);
    assert.deepStrictEqual(missingLines(bodyOf(readText(p)), m), []);
  });

  it('a Windows checkout (CRLF) reads to the same model', () => {
    const lf = copy();
    const crlf = copy();
    const walk = (d) => {
      for (const e of fs.readdirSync(d, { withFileTypes: true })) {
        const full = path.join(d, e.name);
        if (e.isDirectory()) walk(full);
        else if (e.name.endsWith('.md')) fs.writeFileSync(full, fs.readFileSync(full, 'utf8').replace(/\r?\n/g, '\r\n'));
      }
    };
    walk(crlf);
    assert.match(fs.readFileSync(path.join(crlf, PLAN), 'utf8'), /\r\n/);
    assert.doesNotMatch(readText(path.join(crlf, PLAN)), /\r/);
    // the campaign is the folder's name when no title is set, and the two folders are named apart
    const sameName = (m) => ({ ...m, campaign: '' });
    assert.deepStrictEqual(sameName(readRunSheet(crlf, PLAN, { party: PARTY })), sameName(readRunSheet(lf, PLAN, { party: PARTY })));
  });
});

// The previous session's Table Log: the session indexes and logs a test needs, written beside the fixture.
const CH1 = 'Chapters/Chapter 1';
const CH2 = 'Chapters/Chapter 2';
const LUCAN = 'Characters/NPCs/Lucan Grey.md';
const ASH = 'Characters/NPCs/Brother Ash.md';
const sessionIndex = (dir, rel, { number, chapter, log, status = 'played' }) => write(dir, rel, [
  '---', 'type: session', `session_number: ${number}`, `chapter: "[[${chapter}]]"`, `status: ${status}`,
  'documents:', `  table_log: ${log ? `"[[${log}]]"` : 'null'}`, '---', '', `# ${path.posix.basename(rel, '.md')}`, '',
].join('\n'));
const tableLog = (dir, rel, session, rows) => write(dir, rel, [
  '---', 'type: session-table-log', `session: "[[${session}]]"`, 'canon_status: AUTHORITATIVE', 'created_by: manual',
  'publish: false', '---', '', '## Last placed at the table', '', '- [[Ada Moss]] at [[The Gate]]', '',
  '## Vitals at the end', '', '| Who | HP | Conditions |', '|-----|----|------------|', ...rows, '',
].join('\n'));
const S1 = `${CH1}/Sessions/Session 01/Session 01 - The Road.md`;
const S1_LOG = `${CH1}/Sessions/Session 01/Session 01 - The Road - Table Log.md`;
function withS1(rows = ['| [[Lucan Grey]] | 9/27 | winded |', '| [[Ada Moss]] | 4/11 | |']) {
  const dir = copy();
  sessionIndex(dir, S1, { number: 1, chapter: 'Chapter 1', log: 'Session 01 - The Road - Table Log' });
  tableLog(dir, S1_LOG, 'Session 01 - The Road', rows);
  return dir;
}
const allyRows = (m) => m.beats.flatMap((b) => b.foes).filter((f) => f.ally);
const tableLogWarnings = (m) => m.warnings.filter((w) => /table[ _-]log/i.test(`${w.kind} ${w.note} ${w.text}`));

describe('run sheet reader: allies start from the last Table Log', () => {
  it('ally starts from previous Table Log', () => {
    const m = readRunSheet(withS1(), PLAN, { party: PARTY });
    const lucan = allyRows(m);
    assert.ok(lucan.length >= 1);
    for (const f of lucan) {
      assert.strictEqual(f.note, LUCAN);
      assert.strictEqual(f.hpNow, 9);
      assert.strictEqual(f.carriedFrom, S1_LOG);
      // the note's stated HP stays the note's
      assert.strictEqual(f.hp, 16);
    }
    // non-ally rows carry nothing
    for (const f of m.beats.flatMap((b) => b.foes).filter((x) => !x.ally)) {
      assert.strictEqual(f.hpNow, null, f.name);
      assert.strictEqual(f.carriedFrom, null, f.name);
    }
    assert.deepStrictEqual(tableLogWarnings(m), []);
    assert.deepStrictEqual(JSON.parse(JSON.stringify(m)), m);
  });

  it('ally absent from vitals starts from note', () => {
    const m = readRunSheet(withS1(['| [[Ada Moss]] | 4/11 | |']), PLAN, { party: PARTY });
    for (const f of allyRows(m)) assert.deepStrictEqual([f.hp, f.hpNow, f.carriedFrom], [16, null, null]);
    assert.deepStrictEqual(tableLogWarnings(m), []);
  });

  it('an ally whose HP cell holds no number starts from note, and the row warns once', () => {
    const m = readRunSheet(withS1(['| [[Lucan Grey]] | fine | |', '| [[Lucan Grey]] | fine | |']), PLAN, { party: PARTY });
    for (const f of allyRows(m)) assert.deepStrictEqual([f.hpNow, f.carriedFrom], [null, null]);
    const w = tableLogWarnings(m);
    assert.strictEqual(w.length, 1, JSON.stringify(w));
    assert.strictEqual(w[0].kind, 'table-log');
    assert.strictEqual(w[0].note, S1_LOG);
    assert.match(w[0].text, /Lucan Grey/);
    assert.match(w[0].text, /"fine"/);
  });

  it('an empty HP cell in a newer Table Log is silent and the walk goes on past it', () => {
    const dir = withS1();
    const s2 = `${CH1}/Sessions/Session 02/Session 02 - The Test.md`;
    const s2Log = `${CH1}/Sessions/Session 02/Session 02 - The Test - Table Log.md`;
    const s3 = `${CH1}/Sessions/Session 03/Session 03 - Next.md`;
    const p3 = `${CH1}/Sessions/Session 03/Session 03 - Next - Plan.md`;
    sessionIndex(dir, s2, { number: 2, chapter: 'Chapter 1', log: 'Session 02 - The Test - Table Log' });
    tableLog(dir, s2Log, 'Session 02 - The Test', ['| [[Lucan Grey]] | | winded |']);
    sessionIndex(dir, s3, { number: 3, chapter: 'Chapter 1', log: null, status: 'planned' });
    write(dir, p3, ['---', 'type: session-plan', 'session: "[[Session 03 - Next]]"', 'chapter: "[[Chapter 1]]"', '---', '',
      '## Planned Scenes', '', '### Scene 1: Again', '**Situation:** Lucan again.', '**NPCs**', '- **[[Lucan Grey]]:** helps', ''].join('\n'));
    const m = readRunSheet(dir, p3, { party: PARTY });
    const rows = allyRows(m);
    assert.ok(rows.length >= 1);
    for (const f of rows) assert.deepStrictEqual([f.hpNow, f.carriedFrom], [9, S1_LOG]);
    assert.deepStrictEqual(tableLogWarnings(m), []);
  });

  it('a header row naming no column warns once naming the Table Log, and the table is not read', () => {
    const dir = withS1();
    tableLog(dir, S1_LOG, 'Session 01 - The Road', []);
    const abs = path.join(dir, S1_LOG);
    fs.writeFileSync(abs, fs.readFileSync(abs, 'utf8').replace('| Who | HP | Conditions |\n|-----|----|------------|',
      '| Name | Max | Now |\n|---|---|---|\n| [[Lucan Grey]] | 27 | 9 |'));
    const m = readRunSheet(dir, PLAN, { party: PARTY });
    for (const f of allyRows(m)) assert.deepStrictEqual([f.hpNow, f.carriedFrom], [null, null]);
    const w = tableLogWarnings(m);
    assert.strictEqual(w.length, 1, JSON.stringify(w));
    assert.strictEqual(w[0].kind, 'table-log');
    assert.strictEqual(w[0].note, S1_LOG);
    // step 6b Task 20: the sheet reads more columns than Who, HP and Conditions, so the warning names none of them
    assert.match(w[0].text, /names no column the sheet reads/);
  });

  it('a header row puts the HP column where it says', () => {
    const dir = withS1();
    tableLog(dir, S1_LOG, 'Session 01 - The Road', []);
    const abs = path.join(dir, S1_LOG);
    fs.writeFileSync(abs, fs.readFileSync(abs, 'utf8').replace('| Who | HP | Conditions |\n|-----|----|------------|',
      '| Who | Max | HP |\n|---|---|---|\n| [[Lucan Grey]] | 27 | 9 hp |'));
    const m = readRunSheet(dir, PLAN, { party: PARTY });
    for (const f of allyRows(m)) assert.deepStrictEqual([f.hpNow, f.carriedFrom], [9, S1_LOG]);
    assert.deepStrictEqual(tableLogWarnings(m), []);
  });

  it('a pipe alias in the Who cell still finds the ally', () => {
    const m = readRunSheet(withS1(['| [[Lucan Grey|Lucan]] | 11/16 | |']), PLAN, { party: PARTY });
    for (const f of allyRows(m)) assert.deepStrictEqual([f.hpNow, f.carriedFrom], [11, S1_LOG]);
  });

  it('no previous Table Log', () => {
    // no session before this one
    const bare = readRunSheet(copy(), PLAN, { party: PARTY });
    // a session before it with no Table Log
    const dir = copy();
    sessionIndex(dir, S1, { number: 1, chapter: 'Chapter 1', log: null });
    const none = readRunSheet(dir, PLAN, { party: PARTY });
    for (const m of [bare, none]) {
      const foes = m.beats.flatMap((b) => b.foes);
      assert.ok(foes.length > 0);
      for (const f of foes) assert.deepStrictEqual([f.hpNow, f.carriedFrom], [null, null], f.name);
      assert.deepStrictEqual(tableLogWarnings(m), []);
    }
  });

  it('a hand-made Table Log with no vitals, or empty, is no error', () => {
    for (const text of ['---\ntype: session-table-log\n---\n\n## where EVERYONE ended\n\n- [[Ada Moss]]\n', '', '---\ntype: session-table-log\n---\n\n## Vitals at the end\n']) {
      const dir = withS1();
      write(dir, S1_LOG, text);
      const m = readRunSheet(dir, PLAN, { party: PARTY });
      for (const f of allyRows(m)) assert.deepStrictEqual([f.hpNow, f.carriedFrom], [null, null]);
      // an empty file has no `type: session-table-log`, so it is not read, and says so
      assert.deepStrictEqual(tableLogWarnings(m).map((w) => /not type: session-table-log/.test(w.text)), text ? [] : [true]);
    }
  });

  it('unresolved Who link warns once naming the Table Log', () => {
    const dir = withS1(['| [[Lucan Gray]] | 9/27 | |', '| [[Lucan Gray]] | 8/27 | |', '| [[Lucan Grey]] | 7/16 | |']);
    const m = readRunSheet(dir, PLAN, { party: PARTY });
    const w = tableLogWarnings(m);
    assert.strictEqual(w.length, 1, JSON.stringify(w));
    assert.strictEqual(w[0].note, S1_LOG);
    assert.match(w[0].text, /\[\[Lucan Gray\]\]/);
    assert.match(w[0].text, /Vitals at the end/);
    // the row that resolves still carries
    for (const f of allyRows(m)) assert.deepStrictEqual([f.hpNow, f.carriedFrom], [7, S1_LOG]);
  });

  it('a documents.table_log that links nowhere warns once naming it, and allies start from their notes', () => {
    const dir = copy();
    sessionIndex(dir, S1, { number: 1, chapter: 'Chapter 1', log: 'Session 01 - Lost Log' });
    const m = readRunSheet(dir, PLAN, { party: PARTY });
    const w = tableLogWarnings(m);
    assert.strictEqual(w.length, 1, JSON.stringify(w));
    assert.strictEqual(w[0].note, S1);
    assert.match(w[0].text, /\[\[Session 01 - Lost Log\]\]/);
    for (const f of allyRows(m)) assert.deepStrictEqual([f.hpNow, f.carriedFrom], [null, null]);
  });

  it('chapters with repeating numbers pick the right previous session', () => {
    const dir = withS1();
    // Chapter 1's Session 02 (the fixture Plan's) has a log too, and Chapter 2 starts again at Session 01.
    const S2 = `${CH1}/Sessions/Session 02/Session 02 - The Test.md`;
    const S2_LOG = `${CH1}/Sessions/Session 02/Session 02 - The Test - Table Log.md`;
    sessionIndex(dir, S2, { number: 2, chapter: 'Chapter 1', log: 'Session 02 - The Test - Table Log' });
    tableLog(dir, S2_LOG, 'Session 02 - The Test', ['| [[Lucan Grey]] | 5/16 | |']);
    write(dir, `${CH2}/Chapter 2.md`, '---\ntype: chapter\nstatus: active\nsort_order: 2\n---\n\n# Chapter 2\n');
    write(dir, `${CH1}/Chapter 1.md`, '---\ntype: chapter\nstatus: active\nsort_order: 1\n---\n\n# Chapter 1\n\nThe frost comes early.\n');
    const C2S1 = `${CH2}/Sessions/Session 01/Session 01 - The Thaw.md`;
    const C2S1_LOG = `${CH2}/Sessions/Session 01/Session 01 - The Thaw - Table Log.md`;
    const C2S2 = `${CH2}/Sessions/Session 02/Session 02 - Second Road.md`;
    sessionIndex(dir, C2S1, { number: 1, chapter: 'Chapter 2', log: 'Session 01 - The Thaw - Table Log' });
    tableLog(dir, C2S1_LOG, 'Session 01 - The Thaw', ['| [[Lucan Grey]] | 2/16 | |']);
    sessionIndex(dir, C2S2, { number: 2, chapter: 'Chapter 2', log: null });
    const plan = (rel, session) => {
      write(dir, rel, ['---', 'type: session-plan', `session: "[[${session}]]"`, 'chapter: "[[Chapter 2]]"', '---', '',
        '## Planned Scenes', '', '### Scene 1: Again', '**Situation:** Lucan again.', '**NPCs**', '- **[[Lucan Grey]]:** helps', ''].join('\n'));
      return rel;
    };
    const P1 = plan(`${CH2}/Sessions/Session 01/Session 01 - The Thaw - Plan.md`, 'Session 01 - The Thaw');
    const P2 = plan(`${CH2}/Sessions/Session 02/Session 02 - Second Road - Plan.md`, 'Session 02 - Second Road');
    const hpOf = (plan) => {
      const rows = allyRows(readRunSheet(dir, plan, { party: PARTY }));
      assert.ok(rows.length >= 1, plan);
      return [...new Set(rows.map((f) => `${f.hpNow} ${f.carriedFrom}`))];
    };
    // Chapter 1 Session 02 follows Chapter 1 Session 01, not Chapter 2's
    assert.deepStrictEqual(hpOf(PLAN), [`9 ${S1_LOG}`]);
    // Chapter 2 Session 01 follows the last session of Chapter 1, not a Session 00
    assert.deepStrictEqual(hpOf(P1), [`5 ${S2_LOG}`]);
    // Chapter 2 Session 02 follows Chapter 2 Session 01, not Chapter 1's Session 01
    assert.deepStrictEqual(hpOf(P2), [`2 ${C2S1_LOG}`]);
  });

  // S1 has a log naming Lucan; S2 (the fixture's) and S3 are made as each test needs; the Plan is S3's.
  const S2 = `${CH1}/Sessions/Session 02/Session 02 - The Test.md`;
  const S2_LOG = `${CH1}/Sessions/Session 02/Session 02 - The Test - Table Log.md`;
  const S3 = `${CH1}/Sessions/Session 03/Session 03 - Next.md`;
  const P3 = `${CH1}/Sessions/Session 03/Session 03 - Next - Plan.md`;
  const withS3 = (dir) => {
    sessionIndex(dir, S3, { number: 3, chapter: 'Chapter 1', log: null, status: 'planned' });
    write(dir, P3, ['---', 'type: session-plan', 'session: "[[Session 03 - Next]]"', 'chapter: "[[Chapter 1]]"', '---', '',
      '## Planned Scenes', '', '### Scene 1: Again', '**Situation:** Lucan again.', '**NPCs**', '- **[[Lucan Grey]]:** helps', ''].join('\n'));
    const m = readRunSheet(dir, P3, { party: PARTY });
    const rows = allyRows(m);
    assert.ok(rows.length >= 1);
    return { m, got: [...new Set(rows.map((f) => `${f.hpNow} ${f.carriedFrom}`))] };
  };

  it('walks back past a played session with no Table Log', () => {
    const dir = withS1();
    sessionIndex(dir, S2, { number: 2, chapter: 'Chapter 1', log: null });
    const { m, got } = withS3(dir);
    assert.deepStrictEqual(got, [`9 ${S1_LOG}`]);
    assert.deepStrictEqual(tableLogWarnings(m), []);
  });

  it('skips an unplayed session index between', () => {
    // the fixture's S2 is planned, with no records
    const { got } = withS3(withS1());
    assert.deepStrictEqual(got, [`9 ${S1_LOG}`]);
  });

  it('an unplayed index does not count even with a log beside it unlinked', () => {
    const dir = withS1();
    tableLog(dir, S2_LOG, 'Session 02 - The Test', ['| [[Lucan Grey]] | 2/27 | |']);
    const { got } = withS3(dir);
    assert.deepStrictEqual(got, [`9 ${S1_LOG}`]);
  });

  it('a later Table Log that does not name the ally does not stop the walk', () => {
    const dir = withS1();
    sessionIndex(dir, S2, { number: 2, chapter: 'Chapter 1', log: 'Session 02 - The Test - Table Log' });
    tableLog(dir, S2_LOG, 'Session 02 - The Test', ['| [[Ada Moss]] | 3/11 | |']);
    const { got } = withS3(dir);
    assert.deepStrictEqual(got, [`9 ${S1_LOG}`]);
  });

  it('the latest Table Log naming the ally wins', () => {
    const dir = withS1();
    sessionIndex(dir, S2, { number: 2, chapter: 'Chapter 1', log: 'Session 02 - The Test - Table Log' });
    tableLog(dir, S2_LOG, 'Session 02 - The Test', ['| [[Lucan Grey]] | 14/27 | |']);
    const { got } = withS3(dir);
    assert.deepStrictEqual(got, [`14 ${S2_LOG}`]);
  });

  it('a session played by its Play Notes alone counts, its unlinked Table Log found by session:', () => {
    const dir = withS1();
    write(dir, S2, ['---', 'type: session', 'session_number: 2', 'chapter: "[[Chapter 1]]"', 'status: planned',
      'documents:', '  play_notes: "[[Session 02 - The Test - Play Notes]]"', '---', ''].join('\n'));
    write(dir, `${CH1}/Sessions/Session 02/Session 02 - The Test - Play Notes.md`, '---\ntype: session-play-notes\n---\n\nPlayed.\n');
    tableLog(dir, S2_LOG, 'Session 02 - The Test', ['| [[Lucan Grey]] | 14/27 | |']);
    const { got } = withS3(dir);
    assert.deepStrictEqual(got, [`14 ${S2_LOG}`]);
  });

  it('a chapter matched by its title: field orders as the site orders it', () => {
    // Sessions in one flat folder name their chapter by the chapter's title, not its file name: only the
    // title (the scanner's displayTitle) ties them to a chapter. Number alone would put B's S1 before C's S2.
    const dir = copy();
    write(dir, 'Book/Ch1.md', '---\ntype: chapter\nstatus: active\nsort_order: 1\ntitle: The Frost\n---\n\n# The Frost\n');
    write(dir, 'Book/Ch2.md', '---\ntype: chapter\nstatus: active\nsort_order: 2\ntitle: The Thaw\n---\n\n# The Thaw\n');
    const idx = (rel, number, chapter, log) => write(dir, rel, ['---', 'type: session', `session_number: ${number}`,
      `chapter: "${chapter}"`, 'documents:', `  table_log: ${log ? `"[[${log}]]"` : 'null'}`, '---', ''].join('\n'));
    idx('Book/Sessions/A - First.md', 1, 'Book - The Frost', 'A - First - Table Log');
    tableLog(dir, 'Book/Sessions/A - First - Table Log.md', 'A - First', ['| [[Lucan Grey]] | 6/16 | |']);
    idx('Book/Sessions/B - Thaw One.md', 1, 'Book - The Thaw', 'B - Thaw One - Table Log');
    tableLog(dir, 'Book/Sessions/B - Thaw One - Table Log.md', 'B - Thaw One', ['| [[Lucan Grey]] | 1/16 | |']);
    idx('Book/Sessions/C - Second.md', 2, 'Book - The Frost', null);
    const P = 'Book/Sessions/C - Second - Plan.md';
    write(dir, P, ['---', 'type: session-plan', 'session: "[[C - Second]]"', '---', '',
      '## Planned Scenes', '', '### Scene 1: Again', '**Situation:** Lucan again.', '**NPCs**', '- **[[Lucan Grey]]:** helps', ''].join('\n'));
    const rows = allyRows(readRunSheet(dir, P, { party: PARTY }));
    assert.ok(rows.length >= 1);
    for (const f of rows) assert.deepStrictEqual([f.hpNow, f.carriedFrom], [6, 'Book/Sessions/A - First - Table Log.md']);
  });

  it('a dying ally carries negative hit points', () => {
    const m = readRunSheet(withS1(['| [[Lucan Grey]] | -3/12 | dying |']), PLAN, { party: PARTY });
    for (const f of allyRows(m)) assert.deepStrictEqual([f.hpNow, f.carriedFrom], [-3, S1_LOG]);
  });

  it('foes are never carried', () => {
    const m = readRunSheet(withS1(['| [[Brother Ash]] | 3/20 | bloodied |', '| [[Frost Wolf]] | 1/15 | |', '| [[Lucan Grey]] | 9/27 | |']), PLAN, { party: PARTY });
    const foes = m.beats.flatMap((b) => b.foes).filter((f) => !f.ally);
    assert.ok(foes.some((f) => f.note === ASH));
    for (const f of foes) assert.deepStrictEqual([f.hpNow, f.carriedFrom], [null, null], f.name);
    for (const f of allyRows(m)) assert.strictEqual(f.hpNow, 9);
  });

  it('an unlinked Table Log whose session: names the index is read', () => {
    const dir = withS1();
    sessionIndex(dir, S1, { number: 1, chapter: 'Chapter 1', log: null });
    const m = readRunSheet(dir, PLAN, { party: PARTY });
    for (const f of allyRows(m)) assert.deepStrictEqual([f.hpNow, f.carriedFrom], [9, S1_LOG]);
    assert.deepStrictEqual(tableLogWarnings(m), []);
  });

  it('a documents.table_log that links a note of another type warns once and is not read', () => {
    const dir = withS1();
    const NOTES = `${CH1}/Sessions/Session 01/Session 01 - The Road - Play Notes.md`;
    write(dir, NOTES, ['---', 'type: session-play-notes', '---', '', '| Who | HP |', '|---|---|', '| [[Lucan Grey]] | 3 |', ''].join('\n'));
    sessionIndex(dir, S1, { number: 1, chapter: 'Chapter 1', log: 'Session 01 - The Road - Play Notes' });
    fs.rmSync(path.join(dir, S1_LOG));
    const m = readRunSheet(dir, PLAN, { party: PARTY });
    for (const f of allyRows(m)) assert.deepStrictEqual([f.hpNow, f.carriedFrom], [null, null]);
    const w = tableLogWarnings(m);
    assert.strictEqual(w.length, 1, JSON.stringify(w));
    assert.strictEqual(w[0].note, S1);
    assert.match(w[0].text, /session-table-log/);
  });

  it('a session note in a workspace or templates folder, in any case, is never the previous session', () => {
    for (const folder of ['_inbox', '_Inbox', '_templates', '_QA']) {
      const dir = withS1();
      const rel = `${folder}/Session 01 - Draft.md`;
      sessionIndex(dir, rel, { number: 1, chapter: 'Chapter 1', log: 'Session 01 - Draft - Table Log' });
      tableLog(dir, `${folder}/Session 01 - Draft - Table Log.md`, 'Session 01 - Draft', ['| [[Lucan Grey]] | 2/27 | |']);
      const m = readRunSheet(dir, PLAN, { party: PARTY });
      for (const f of allyRows(m)) assert.deepStrictEqual([f.hpNow, f.carriedFrom], [9, S1_LOG], folder);
    }
  });

  it('a Windows checkout (CRLF) Table Log carries the same', () => {
    const dir = withS1();
    const abs = path.join(dir, S1_LOG);
    fs.writeFileSync(abs, fs.readFileSync(abs, 'utf8').replace(/\r?\n/g, '\r\n'));
    for (const f of allyRows(readRunSheet(dir, PLAN, { party: PARTY }))) assert.deepStrictEqual([f.hpNow, f.carriedFrom], [9, S1_LOG]);
  });
});

// Task 3 of the live app: what the page needs from the reader.
describe('run sheet reader: loot items, Plan-line HP, carried unmaskings', () => {
  const FROST = 'Items/Frost Brand.md';
  const item = (name, type = 'item', aliases = '') => `---\nname: ${name}\ntype: ${type}\n${aliases}---\n\n# ${name}\n`;
  const withTreasure = (lines) => {
    const dir = copy();
    write(dir, FROST, item('Frost Brand', 'item', 'aliases: [The Cold Blade]\n'));
    write(dir, 'Items/Ash Note.md', item('Ash Note', 'prop'));
    const abs = path.join(dir, PLAN);
    const text = fs.readFileSync(abs, 'utf8').replace(/\r\n?/g, '\n');
    fs.writeFileSync(abs, text.replace('- A silver bell clapper\n', `${lines.join('\n')}\n- A silver bell clapper\n`));
    return readRunSheet(dir, PLAN, { party: PARTY });
  };
  const lootOf = (m) => m.beats.flatMap((b) => b.treasure).map((t) => [t.text, t.item]);

  it('a loot row names its item note by link and by plain name', () => {
    const m = withTreasure(['- [[Frost Brand]] (longsword, +1)', '- Frost Brand (longsword, +2)', '- The Cold Blade, wrapped in oilcloth', '- [[Ash Note]]']);
    const got = Object.fromEntries(lootOf(m));
    assert.strictEqual(got['[[Frost Brand]] (longsword, +1)'], FROST);
    assert.strictEqual(got['Frost Brand (longsword, +2)'], FROST);
    assert.strictEqual(got['The Cold Blade, wrapped in oilcloth'], FROST);
    assert.strictEqual(got['[[Ash Note]]'], 'Items/Ash Note.md');
  });

  it('a loot row with no item note', () => {
    const m = withTreasure(['- Frost Brandy (a flask)', '- [[Lucan Grey]] owes the party a favour']);
    const got = Object.fromEntries(lootOf(m));
    assert.strictEqual(got['A silver bell clapper'], null);
    assert.strictEqual(got['Frost Brandy (a flask)'], null);
    assert.strictEqual(got['[[Lucan Grey]] owes the party a favour'], null, 'an npc is no item');
  });

  describe('an ally on the Plan line', () => {
    const LUCAN = 'Characters/NPCs/Lucan Grey.md';
    const P3 = `${CH1}/Sessions/Session 03/Session 03 - Next - Plan.md`;
    const run = (dir, scenes, extra = (d) => d) => {
      sessionIndex(dir, `${CH1}/Sessions/Session 03/Session 03 - Next.md`, { number: 3, chapter: 'Chapter 1', log: null, status: 'planned' });
      write(dir, P3, ['---', 'type: session-plan', 'session: "[[Session 03 - Next]]"', 'chapter: "[[Chapter 1]]"', '---', '', '## Planned Scenes', '', scenes, ''].join('\n'));
      return readRunSheet(extra(dir), P3, { party: PARTY });
    };
    it("an ally's Plan-line HP wins", () => {
      const m = run(withS1(), '### Scene 1: Again\n**Situation:** x\n**NPCs**\n- **[[Lucan Grey]]:** 32 of 38 HP, helps');
      const f = allyRows(m);
      assert.ok(f.length >= 1);
      for (const r of f) assert.deepStrictEqual([r.note, r.hpNow, r.carriedFrom, r.hp], [LUCAN, 32, P3, 16]);
    });
    it('an ally in two beats takes the first Plan-line figure for both', () => {
      const m = run(withS1(), [
        '### Scene 1: One\n**Situation:** x\n**NPCs**\n- **[[Lucan Grey]]:** helps',
        '### Scene 2: Two\n**Situation:** x\n**NPCs**\n- **[[Lucan Grey]]:** 5/38 HP, hurt',
        '### Scene 3: Three\n**Situation:** x\n**NPCs**\n- **[[Lucan Grey]]:** 30 of 38 HP',
      ].join('\n\n'));
      const f = allyRows(m);
      assert.strictEqual(m.beats.filter((b) => b.foes.some((x) => x.ally)).length, 3);
      for (const r of f) assert.deepStrictEqual([r.hpNow, r.carriedFrom, r.hp], [5, P3, 16]);
    });
    it('without a figure the Table Log still carries', () => {
      const m = run(withS1(), '### Scene 1: Again\n**Situation:** x\n**NPCs**\n- **[[Lucan Grey]]:** helps');
      const rows = allyRows(m);
      assert.ok(rows.some((r) => r.note === LUCAN), "Lucan's row is there");
      for (const r of rows) assert.deepStrictEqual([r.hpNow, r.carriedFrom], [9, S1_LOG]);
    });
  });

  describe('unmaskings carried from earlier Table Logs', () => {
    const ASHP = 'Characters/NPCs/Brother Ash.md';
    const addUnmask = (dir) => {
      const t = fs.readFileSync(path.join(dir, ASHP), 'utf8').replace(/\r?\n/g, '\n');
      write(dir, ASHP, t.replace('type: npc\n', 'type: npc\nunmasked_name: The Ember Abbot\n'));
    };
    const logWith = (dir, rel, session, unmasked) => {
      tableLog(dir, rel, session, ['| [[Ada Moss]] | 4/11 | |']);
      const abs = path.join(dir, rel);
      fs.writeFileSync(abs, `${fs.readFileSync(abs, 'utf8')}\n## Unmasked this session\n\n${unmasked.join('\n')}\n`);
    };
    const S2I = `${CH1}/Sessions/Session 02/Session 02 - The Test.md`;
    const S2L = `${CH1}/Sessions/Session 02/Session 02 - The Test - Table Log.md`;
    const earlier = (s1) => {
      const dir = copy();
      addUnmask(dir);
      sessionIndex(dir, S1, { number: 1, chapter: 'Chapter 1', log: 'Session 01 - The Road - Table Log' });
      logWith(dir, S1_LOG, 'Session 01 - The Road', s1);
      return dir;
    };
    it("an earlier Table Log's unmasking starts the note unmasked", () => {
      const m = readRunSheet(earlier(['- [[Brother Ash]] as The Ember Abbot']), PLAN, { party: PARTY });
      assert.strictEqual(m.notes[ASHP].unmask.since, S1_LOG);
      assert.strictEqual(m.notes[ASHP].unmask.name, 'The Ember Abbot');
    });
    it('a note nobody unmasked has since null', () => {
      const m = readRunSheet(earlier(['- [[Lucan Grey]] as Someone']), PLAN, { party: PARTY });
      assert.strictEqual(m.notes[ASHP].unmask.since, null);
    });
    it('an unmasking for a note with no Unmask is ignored', () => {
      const dir = earlier(['- [[Brother Venn]] as Someone Else']);
      // Brother Venn is in tonight's Plan, so the model has his note to check
      const plan = path.join(dir, PLAN);
      fs.writeFileSync(plan, fs.readFileSync(plan, 'utf8').replace(/\r\n?/g, '\n').replace('- **[[Brother Ash]]:** wants the bell rung', '- **[[Brother Ash]]:** wants the bell rung\n- **[[Brother Venn]]:** watches'));
      const m = readRunSheet(dir, PLAN, { party: PARTY });
      const venn = m.notes['Characters/NPCs/Brother Venn.md'];
      assert.ok(venn, 'Brother Venn is in the model');
      assert.strictEqual(venn.unmask, null);
      assert.deepStrictEqual(tableLogWarnings(m), []);
    });
    it('masked again in a later log cancels it', () => {
      const dir = earlier(['- [[Brother Ash]] as The Ember Abbot']);
      // a played Session 02 earlier than a Session 03 Plan: Session 03 reads both logs
      sessionIndex(dir, S2I, { number: 2, chapter: 'Chapter 1', log: 'Session 02 - The Test - Table Log' });
      logWith(dir, S2L, 'Session 02 - The Test', ['- [[Brother Ash]] masked again']);
      sessionIndex(dir, `${CH1}/Sessions/Session 03/Session 03 - Next.md`, { number: 3, chapter: 'Chapter 1', log: null, status: 'planned' });
      const p3 = `${CH1}/Sessions/Session 03/Session 03 - Next - Plan.md`;
      write(dir, p3, ['---', 'type: session-plan', 'session: "[[Session 03 - Next]]"', 'chapter: "[[Chapter 1]]"', '---', '',
        '## Planned Scenes', '', '### Scene 1: Again', '**Situation:** x', '**NPCs**', '- **[[Brother Ash]]:** rings'].join('\n'));
      assert.strictEqual(readRunSheet(dir, p3, { party: PARTY }).notes[ASHP].unmask.since, null);
      // and unmasked once more after being masked: the later unmasking counts
      logWith(dir, S2L, 'Session 02 - The Test', ['- [[Brother Ash]] masked again', '- [[Brother Ash]] as The Ember Abbot']);
      assert.strictEqual(readRunSheet(dir, p3, { party: PARTY }).notes[ASHP].unmask.since, S2L);
      // masked in S1, unmasked in S2 only: since is S2's log; unmasked in both with no cancel: the earlier one
      logWith(dir, S2L, 'Session 02 - The Test', ['- [[Brother Ash]] as The Ember Abbot']);
      assert.strictEqual(readRunSheet(dir, p3, { party: PARTY }).notes[ASHP].unmask.since, S1_LOG);
    });
  });

  it('a note carries unseen_as, trimmed', () => {
    const dir = copy();
    const lp = path.join(dir, LUCAN_NOTE);
    fs.writeFileSync(lp, fs.readFileSync(lp, 'utf8').replace(/\r?\ntype: npc/, '\ntype: npc\nunseen_as: " a courier "'));
    const m = readRunSheet(dir, PLAN, { party: PARTY });
    assert.strictEqual(m.notes[LUCAN_NOTE].unseenAs, 'a courier');
  });

  describe('showable maps (5b)', () => {
    const mapNote = (name, extra = '') => `---\nname: ${name}\ntype: document\ndoc_type: map\n${extra}---\n\nA map.\n`;
    const GM = 'Documents/Map of the Gate (GM).md';
    const GATE = 'Documents/Map of the Gate.md';

    it('a GM map is never showable; its player twin is', () => {
      const dir = copy();
      write(dir, GM, mapNote('Map of the Gate (GM)'));
      const m = readRunSheet(dir, PLAN, { party: PARTY });
      assert.deepStrictEqual(m.showableMaps, [GATE]);
      // a GM map named by player_version, with no (GM) in its name, is no more showable
      write(dir, 'Documents/Cellar.md', mapNote('Cellar', 'player_version: "[[Cellar Sketch]]"\n'));
      write(dir, 'Documents/Cellar Sketch.md', mapNote('Cellar Sketch'));
      assert.deepStrictEqual(readRunSheet(dir, PLAN, { party: PARTY }).showableMaps, ['Documents/Cellar Sketch.md', GATE]);
    });

    it('a withheld map is not showable', () => {
      const dir = copy();
      write(dir, 'Documents/Hidden Vault.md', mapNote('Hidden Vault', 'withheld: true\n'));
      assert.deepStrictEqual(readRunSheet(dir, PLAN, { party: PARTY }).showableMaps, [GATE]);
    });

    it('a map the publish list excludes is not showable', () => {
      const dir = copy();
      write(dir, 'Documents/Other.md', mapNote('Other'));
      write(dir, '_meta/publish-list.yaml', `publishing:\n  - ${GATE}\n  - Documents/Other.md\nexcluded:\n  - Documents/Other.md\n`);
      assert.deepStrictEqual(readRunSheet(dir, PLAN, { party: PARTY }).showableMaps, [GATE, 'Documents/Other.md'], 'publishing wins a double listing');
      write(dir, '_meta/publish-list.yaml', `publishing:\n  - ${GATE}\nexcluded:\n  - Documents/Other.md\n`);
      assert.deepStrictEqual(readRunSheet(dir, PLAN, { party: PARTY }).showableMaps, [GATE]);
      write(dir, '_meta/publish-list.yaml', `publishing:\n  - Documents/Other.md\nexcluded:\n  - ${GATE}\n`);
      assert.deepStrictEqual(readRunSheet(dir, PLAN, { party: PARTY }).showableMaps, ['Documents/Other.md']);
    });

    it('a map in a folder player_site.folder_map leaves out is not showable', () => {
      const dir = copy();
      write(dir, 'GM Maps/Back Stair.md', mapNote('Back Stair'));
      // no map set (no site set up): each map's own rule
      assert.deepStrictEqual(readRunSheet(dir, PLAN, { party: PARTY }).showableMaps, [GATE, 'GM Maps/Back Stair.md']);
      write(dir, '_meta/vault-config.yaml', 'vault:\n  system: dnd-5e-2024\nplayer_site:\n  title: The Test Campaign\n  folder_map:\n    Documents: documents\n');
      assert.deepStrictEqual(readRunSheet(dir, PLAN, { party: PARTY }).showableMaps, [GATE]);
    });

    it('no publish list: an ordinary map is showable', () => {
      const dir = copy();
      const m = readRunSheet(dir, PLAN, { party: PARTY });
      assert.deepStrictEqual(m.showableMaps, [GATE]);
      assert.ok(!m.warnings.some((w) => w.kind === 'map-list'));
    });

    it('a publish list that does not read leaves the list empty and warns', () => {
      const dir = copy();
      write(dir, '_meta/publish-list.yaml', 'publishing: [unclosed\n  - x: : :\n');
      const m = readRunSheet(dir, PLAN, { party: PARTY });
      assert.deepStrictEqual(m.showableMaps, []);
      const w = m.warnings.filter((x) => x.kind === 'map-list');
      assert.deepStrictEqual(w.map((x) => x.text), ['the publish list could not be read: no map can be Shown']);
    });
  });
});

// plan 6a Task 7: Fight here at any place, and Move them
describe('places the party can go', () => {
  // final review O5
  it('a map typed location, GM half or not, is no place to go', () => {
    const dir = copy();
    write(dir, 'Documents/Gate Map (GM).md', '---\nname: Gate Map (GM)\ntype: location\ndoc_type: map\n---\n\nThe secret door.\n');
    write(dir, 'Documents/Gate Map.md', '---\nname: Gate Map\ntype: location\ndoc_type: map\n---\n\nThe gate.\n');
    write(dir, 'Locations/The Club.md', '---\nname: The Club\ntype: location\n---\n\nA club.\n');
    const m = readRunSheet(dir, PLAN, { party: PARTY });
    for (const p of ['Documents/Gate Map (GM).md', 'Documents/Gate Map.md']) {
      assert.ok(!(p in m.placeKeys), `${p}: no place key`);
      assert.ok(!(p in m.placeNotes), `${p}: no place note`);
    }
    assert.ok('Locations/The Club.md' in m.placeKeys, 'a plain location still is one');
  });

  it('placePeople reads location links', () => {
    const dir = copy();
    write(dir, 'Locations/The Club.md', '---\nname: The Club\ntype: location\n---\n\nA club.\n');
    write(dir, "Locations/St. Mary's.md", "---\nname: St. Mary's\ntype: location\n---\n\nA church.\n");
    write(dir, 'Creatures/Club Rat.md', '---\nname: Club Rat\ntype: creature\nlocation: "[[The Club]]"\n---\n\n## GM Notes\n\n### Stats\n\nAC 10\nHP 3\n');
    write(dir, 'Characters/NPCs/Doorman.md', '---\nname: Doorman\ntype: npc\nlocation: "[[The Club]]"\n---\n\nNo stats.\n');
    write(dir, 'Characters/NPCs/Verger.md', "---\nname: Verger\ntype: npc\nlocation: \"[[St. Mary's]]\"\n---\n\nNo stats.\n");
    write(dir, 'Characters/NPCs/Nowhere Man.md', '---\nname: Nowhere Man\ntype: npc\nlocation: "[[No Such Place]]"\n---\n');
    write(dir, 'Characters/NPCs/Plain.md', '---\nname: Plain\ntype: npc\nlocation: The Club\n---\n');
    const m = readRunSheet(dir, PLAN, { party: PARTY });
    assert.deepStrictEqual(m.placePeople['Locations/The Club.md'], ['Characters/NPCs/Doorman.md', 'Characters/NPCs/Plain.md', 'Creatures/Club Rat.md']);
    assert.deepStrictEqual(m.placePeople["Locations/St. Mary's.md"], ['Characters/NPCs/Verger.md']);
    assert.ok(!Object.values(m.placePeople).flat().includes('Characters/NPCs/Nowhere Man.md'), 'a link to no place places nobody');
    // every location in the vault is a place to go: keyed, with its own entry for its name and picture
    for (const p of ['Locations/The Club.md', "Locations/St. Mary's.md"]) {
      assert.match(m.placeKeys[p], /^pl-[0-9a-f]{8}$/, p);
      assert.strictEqual(m.placeNotes[p].name, p === 'Locations/The Club.md' ? 'The Club' : "St. Mary's");
      assert.strictEqual(m.placeNotes[p].type, 'location');
      assert.ok(!(p in m.notes), 'notes stays the notes the sheet touches');
    }
    assert.ok(!Object.values(m.placeKeys).some((k) => k.includes('.')), 'no key holds a dot');
    assert.ok(!('Creatures/Club Rat.md' in m.placeKeys), 'only locations');
    // a vault with no such notes reads as before
    const plain = readRunSheet(copy(), PLAN, { party: PARTY });
    assert.ok(plain.placeKeys && typeof plain.placePeople === 'object');
  });
});

// #916: the fight rows' type-in damage box, a vault setting beside the colours
describe('the rows\' damage box setting', () => {
  it('the model carries rowDamageBox: off unless the vault says true', () => {
    assert.strictEqual(readRunSheet(copy(), PLAN, { party: PARTY }).rowDamageBox, false);
    const dir = copy();
    writeSettings(dir, { 'vault.system': 'dnd5e', 'vault.run_sheet.row_damage_box': true });
    assert.strictEqual(readRunSheet(dir, PLAN, { party: PARTY }).rowDamageBox, true);
    const off = copy();
    writeSettings(off, { 'vault.system': 'dnd5e', 'vault.run_sheet.row_damage_box': false });
    assert.strictEqual(readRunSheet(off, PLAN, { party: PARTY }).rowDamageBox, false);
  });
});

// The one-section setting is retired (one run sheet): a vault that still writes it reads, and the model has no oneSection
describe('the retired one-section setting', () => {
  it('a vault that still writes it reads, and the model carries no oneSection', () => {
    const dir = copy();
    writeSettings(dir, { 'vault.system': 'dnd5e', 'vault.run_sheet.one_section': false, 'vault.run_sheet.row_damage_box': true });
    const m = readRunSheet(dir, PLAN, { party: PARTY });
    assert.ok(!('oneSection' in m));
    assert.strictEqual(m.rowDamageBox, true);
  });
});

// plan 6a Task 8: the side colours are a vault setting
describe('side colours', () => {
  it('the model carries sideColours', () => {
    const m = readRunSheet(copy(), PLAN, { party: PARTY });
    assert.deepStrictEqual(m.sideColours, { preset: 'pens', own: { pc: '#2c7739', ally: '#7a3fb0', foe: '#b3261e', neutral: '#646870' } });
    const dir = copy();
    writeSettings(dir, { 'vault.system': 'dnd5e', 'vault.run_sheet.side_colours': 'own', 'vault.run_sheet.own_colours.foe': '#112233' });
    const own = readRunSheet(dir, PLAN, { party: PARTY });
    assert.strictEqual(own.sideColours.preset, 'own');
    assert.strictEqual(own.sideColours.own.foe, '#112233');
    assert.strictEqual(own.sideColours.own.pc, '#2c7739');
  });
  it('an unknown preset reads as pens, with a prep note', () => {
    const dir = copy();
    writeSettings(dir, { 'vault.system': 'dnd5e', 'vault.run_sheet.side_colours': 'neon' });
    const m = readRunSheet(dir, PLAN, { party: PARTY });
    assert.strictEqual(m.sideColours.preset, 'pens');
    assert.strictEqual(m.warnings.filter((w) => w.kind === 'side-colours').length, 1);
  });
  it('a bad own colour falls back, with a prep note', () => {
    const dir = copy();
    writeSettings(dir, { 'vault.system': 'dnd5e', 'vault.run_sheet.side_colours': 'own', 'vault.run_sheet.own_colours.foe': 'red', 'vault.run_sheet.own_colours.pc': '#abc' });
    const m = readRunSheet(dir, PLAN, { party: PARTY });
    assert.strictEqual(m.sideColours.own.foe, '#b3261e');
    assert.strictEqual(m.sideColours.own.pc, '#2c7739');
    const notes = m.warnings.filter((w) => w.kind === 'side-colours');
    assert.strictEqual(notes.length, 2);
    assert.match(notes[0].text, /#rrggbb/);
  });

  it('a contingency with no NPCs block skips a Then-linked person a planned beat lists, matched by note path', () => {
    const dir = copy();
    const p = path.join(dir, PLAN);
    fs.writeFileSync(p, readText(p).replace(/(### The Wolves Return\n\*\*Trigger:\*\* The bell rings twice\.\n)\*\*Then\*\*\n- The pack comes down from the ridge\.\n\*\*NPCs\*\*\n- .*\n- .*\n/,
      '$1**Then**\n- [[Brother Ash]] and [[Ice Mephit]] come down from the ridge.\n'));
    const m = readRunSheet(dir, PLAN, { party: PARTY });
    const c = m.beats.find((x) => x.contingency && x.title === 'The Wolves Return');
    assert.deepStrictEqual(c.foes.map((f) => [f.name, !f.benched]), [['Ice Mephit', true]]);
    assert.ok(m.warnings.some((w) => w.kind === 'who-from-then'));
  });

});

// The no-Plan core: readSheet reads a vault's record with no Plan (the record fixture: Sessions 13 and 14 wrapped up).
describe('readSheet with no Plan', () => {
  const { readSheet } = require('../lib/run-sheet/read');
  const { copyRecordFixture } = require('./helpers/record-fixture');
  const { removeFixture } = require('./helpers/systems-fixture');
  const S13 = 'Chapters/Chapter 3/Sessions/Session 13/Session 13 - Unlit.md';
  const S14 = 'Chapters/Chapter 3/Sessions/Session 14/Session 14 - Ledger.md';
  const CH3 = 'Chapters/Chapter 3/Chapter 3.md';
  const PCS = ['Joss Harker', 'Mirren Fell', 'Pell Rowan', 'Yarrow Tide'].map((n) => `Characters/PCs/${n}.md`);
  const CORVIN = 'Characters/NPCs/Corvin Tash.md';
  // Corvin gets a stat block that says he fights as an ally, so the cast carries his vitals from the Table Log.
  const opened = (crlf) => {
    const dir = copyRecordFixture({ crlf });
    made.push(dir);
    const f = path.join(dir, CORVIN);
    fs.appendFileSync(f, `${crlf ? '\r\n' : '\n'}<!-- gm-only -->\n\n## GM Notes\n\n### Stats\n\n**Corvin Tash**\n\nST 11 | DX 11 | IQ 10 | HT 11\nHP 10 · FP 10 · Basic Speed 5.5\nFights as an ally.\n\n<!-- /gm-only -->\n`.replace(/\n/g, crlf ? '\r\n' : '\n'));
    return dir;
  };

  for (const crlf of [false, true]) {
    it(`gives the party, cast, PCs, places and carried vitals${crlf ? ' (CRLF)' : ''}`, () => {
      const dir = opened(crlf);
      const m = readSheet(dir, { session: { index: null, title: 'Session 15', chapter: CH3, number: 15, after: S14 } });
      assert.strictEqual(m.plan, null);
      assert.deepStrictEqual(m.session, { index: null, title: 'Session 15', chapter: CH3, number: 15 });
      assert.deepStrictEqual(m.pcs.map((p) => p.note), PCS);
      assert.strictEqual(m.partyFrom, 'wrapup');
      assert.deepStrictEqual([m.beats, m.people, m.handouts, m.prep, m.places, m.maps], [[], [], [], [], [], []]);
      assert.deepStrictEqual(m.brief, { overview: '', world: '', stops: '' });
      assert.deepStrictEqual(m.warnings.filter((w) => /the Plan|not on the page/.test(w.text)), []);
      assert.ok(m.cast.length > 0 && Object.keys(m.placeKeys).length > 0 && Object.keys(m.notes).length > 0);
      const corvin = m.cast.find((c) => c.note === CORVIN);
      assert.ok(corvin, 'Corvin is in the cast');
      assert.strictEqual(corvin.ally, true);
      assert.deepStrictEqual([corvin.foe.hpNow, corvin.foe.fpNow, corvin.foe.carriedFrom],
        [6, 8, 'Chapters/Chapter 3/Sessions/Session 14/Session 14 - Ledger - Table Log.md']);
    });
  }

  it('carried vitals walk back from after when the session is not filed, and from the index when it is', () => {
    const dir = opened(false);
    const hp = (m) => `hpNow:${m.cast.find((c) => c.note === CORVIN).foe.hpNow}`;
    const unfiled = readSheet(dir, { session: { index: null, title: 'Session 15', chapter: CH3, number: 15, after: S14 } });
    assert.strictEqual(hp(unfiled), 'hpNow:6');
    // from S13's own index, S14 is not earlier: its log does not count
    const at13 = readSheet(dir, { session: { index: S13, title: 'Session 13', chapter: CH3, number: 13, after: S14 } });
    assert.strictEqual(hp(at13), 'hpNow:null');
    // no after and no index: nothing to walk back from
    const none = readSheet(dir, { session: { index: null, title: '', chapter: CH3, number: 1, after: null } });
    assert.strictEqual(hp(none), 'hpNow:null');
    assert.strictEqual(none.session.title, 'Session 1');
  });

  it("every PC's open threads fill, bare label and list item both", () => {
    const dir = opened(false);
    const m = readSheet(dir, { session: { index: null, title: '', chapter: CH3, number: 15, after: S14 } });
    const byName = Object.fromEntries(m.pcs.map((p) => [p.note.replace(/^.*\/|\.md$/g, ''), p.thread]));
    assert.match(byName['Joss Harker'], /Return the ledger page/);
    assert.match(byName['Mirren Fell'], /Find who paid for the unlit lamp/);
    assert.strictEqual(byName['Pell Rowan'], '');
    assert.strictEqual(byName['Yarrow Tide'], '');
  });
});

describe('readSheet with an index the story order lacks', () => {
  it('falls back to after for the carried vitals', () => {
    const { readSheet } = require('../lib/run-sheet/read');
    const { copyRecordFixture } = require('./helpers/record-fixture');
    const dir = copyRecordFixture();
    made.push(dir);
    fs.appendFileSync(path.join(dir, 'Characters/NPCs/Corvin Tash.md'),
      '\n<!-- gm-only -->\n\n## GM Notes\n\n### Stats\n\n**Corvin Tash**\n\nST 11 | DX 11 | IQ 10 | HT 11\nHP 10 · FP 10 · Basic Speed 5.5\nFights as an ally.\n\n<!-- /gm-only -->\n');
    const ghost = 'Chapters/Chapter 3/Sessions/Session 15/Session 15 - Not Filed Here.md';
    const m = readSheet(dir, { session: { index: ghost, title: 'Session 15', chapter: 'Chapters/Chapter 3/Chapter 3.md', number: 15, after: 'Chapters/Chapter 3/Sessions/Session 14/Session 14 - Ledger.md' } });
    assert.strictEqual(m.cast.find((c) => c.note === 'Characters/NPCs/Corvin Tash.md').foe.hpNow, 6);
  });
});

// #959 (Ant: "just because I print it out, doesnt mean I dont also want to show it on the big screen"): a paper a
// Handouts row names may be Shown though the site does not publish it yet. Held back (both reviews of #959): a note any
// row marks as the Keeper's (a comment included), a row only in a gm-only part, a withheld note, a note whose own name
// says Keeper, and a hidden folder's
describe('a handout the Plan names is showable, published or not (#959)', () => {
  it('an unpublished document is offered; each hold keeps its own note back', () => {
    const dir = copy();
    const note = (rel, fm) => write(dir, rel, `---\nname: ${path.basename(rel, '.md')}\n${fm}\nportrait: paper.png\n---\n\nWords.\n`);
    write(dir, '_attachments/paper.png', 'png');
    note('Documents/Roy Register.md', 'type: document\npublish: false');
    note('Documents/Ledger A.md', 'type: document\npublish: false');
    note('Documents/Ledger B.md', 'type: document\npublish: false');
    note('Documents/Ledger C.md', 'type: document\npublish: false');
    note('Documents/Twice.md', 'type: document\npublish: false');
    note('Documents/Idol.md', 'type: prop\nwithheld: true');
    write(dir, 'Documents/Plain Paper.md', '---\nname: "Keeper\'s Paper"\ntype: document\npublish: false\nportrait: paper.png\n---\n\nWords.\n');
    note('Secret Papers/Hidden Note.md', 'type: document\npublish: false');
    fs.appendFileSync(path.join(dir, '_meta', 'vault-config.yaml'), 'player_site:\n  hide:\n    folders:\n      - Secret Papers\n');
    const p = path.join(dir, PLAN);
    const row = (n, status, notes) => `| [[${n}]] | Scene 2 | ${status} | ${notes} |`;
    fs.writeFileSync(p, readText(p).replace("| [[Ash's Note]] | Scene 1 | to build | What Ash passes down the wall |", [
      "| [[Ash's Note]] | Scene 1 | to build | What Ash passes down the wall |",
      row('Roy Register', 'printed', 'The list of the Thirty'),
      row('Ledger A', 'Keeper only', 'not for them'),
      row('Ledger B', 'printed', 'the full one <!-- Keeper only -->'),
      row('Twice', 'Keeper only', 'the full one'),
      row('Twice', 'printed', 'the copy'),
      row('Idol', 'printed', 'the idol'),
      row('Plain Paper', 'printed', 'a paper'),
      row('Hidden Note', 'printed', 'in a hidden folder'),
      '',
      '<!-- gm-only -->',
      '| Handout | Scene | Status | Notes |',
      '|---|---|---|---|',
      row('Ledger C', 'printed', 'the list'),
      '<!-- /gm-only -->',
    ].join('\n')));
    const m = readRunSheet(dir, PLAN, { party: PARTY });
    const offered = m.showableDocs.filter((x) => x.startsWith('Documents/') || x.startsWith('Secret Papers/'));
    assert.deepStrictEqual(offered, ['Documents/Roy Register.md']);
    assert.equal(m.docNotes['Documents/Roy Register.md'].name, 'Roy Register');
    assert.ok(m.docNotes['Documents/Roy Register.md'].portrait, 'it has a picture, so its row gets Show');
  });
});

// One run sheet, Task 5: a scene's details read their treasure, a person's known-as name and a foe's prep note from
// model.scenes, so the page never has to find the beat behind a scene for them.
describe('run sheet reader: a scene\'s treasure, known-as names and prep notes (One run sheet, Task 5)', () => {
  it('a scene carries its own Treasure block and each foe\'s hoard, both, by foe', () => {
    const m = readRunSheet(copy(), PLAN, { party: PARTY });
    const scene = (title) => m.scenes.find((s) => s.name === title);
    const WOLF = 'Creatures/Frost Wolf.md';
    // The Gate lists its own Treasure AND fights the Frost Wolf: the details show both lists
    assert.deepStrictEqual(scene('The Gate').treasure.map((t) => t.text), ['A silver bell clapper', 'Forty coins in the wall niche']);
    assert.deepStrictEqual(scene('The Gate').hoards, [{ note: WOLF, name: 'Frost Wolf', items: [{ text: 'A wolf-tooth necklace', box: false }] }]);
    const gate = m.beats.find((b) => b.title === 'The Gate');
    assert.deepStrictEqual(scene('The Gate').treasure.map((t) => t.key), gate.treasure.map((t) => t.key));
    // wrap-up's loot keeps foes.js's rule: a scene that lists its own stands alone
    assert.deepStrictEqual(gate.treasure.map((t) => t.text), ['A silver bell clapper', 'Forty coins in the wall niche']);
    // The Wolves Return lists none of its own: only the hoard
    assert.deepStrictEqual(scene('The Wolves Return').treasure, []);
    assert.deepStrictEqual(scene('The Wolves Return').hoards.map((h) => [h.name, h.items.map((t) => t.text)]), [['Frost Wolf', ['A wolf-tooth necklace']]]);
    // a scene with neither has two empty lists
    assert.deepStrictEqual([scene('The Bell Tower').treasure, scene('The Bell Tower').hoards], [[], []]);
  });

  it('a carried-over scene note reads as a beat: its prep text, Treasure, foes\' hoards and GM notes', () => {
    const dir = copy();
    write(dir, 'Chapters/Chapter 1/Scenes/Unplayed.md', '---\ntype: scene\nchapter: "[[Chapter 1]]"\nstatus: planned\n---\n\n**Situation:** A scene nobody has used yet.\n\n**Starts it:** a knock\n\n**NPCs**\n- **[[Frost Wolf]] (2):** at the door\n\n**Treasure**\n- A brass key\n\n<!-- gm-only -->\n\n## GM Notes\n\nGMNOTE-Unplayed\n\n<!-- /gm-only -->\n');
    const m = readRunSheet(dir, PLAN, { party: PARTY });
    const sn = m.scenes.find((s) => s.sceneNote === 'Chapters/Chapter 1/Scenes/Unplayed.md');
    assert.ok(sn && sn.key.startsWith('sn-'), 'carried over');
    assert.match(sn.noteBeat.situation, /A scene nobody has used yet/);
    assert.match(sn.noteBeat.startsIt, /a knock/);
    assert.match(sn.noteBeat.gmNotes, /GMNOTE-Unplayed/);
    assert.deepStrictEqual(sn.treasure.map((t) => t.text), ['A brass key']);
    assert.deepStrictEqual(sn.hoards.map((h) => [h.name, h.items.map((t) => t.text)]), [['Frost Wolf', ['A wolf-tooth necklace']]]);
    // a carried-over scene note that will not read as a scene says so once, instead of showing nothing silently
    const dir2 = copy();
    write(dir2, 'Chapters/Chapter 1/Scenes/Odd#Hash.md', '---\ntype: scene\nchapter: "[[Chapter 1]]"\nstatus: planned\n---\n\n**Situation:** odd.\n');
    const m2 = readRunSheet(dir2, PLAN, { party: PARTY });
    const odd = m2.scenes.find((s) => s.sceneNote === 'Chapters/Chapter 1/Scenes/Odd#Hash.md');
    assert.ok(odd && odd.noteBeat === null);
    assert.deepStrictEqual(m2.warnings.filter((w) => w.kind === 'scene-unreadable').map((w) => w.note), ['Chapters/Chapter 1/Scenes/Odd#Hash.md']);
    assert.ok(!m2.warnings.some((w) => w.kind === 'scene-unreadable' && w.note.endsWith('Unplayed.md')), 'a scene note that reads gives none');
    // none of the scene note's warnings join the Plan's
    assert.ok(!m.warnings.some((w) => w.note === sn.sceneNote && /NPCs|Place/.test(w.text)), JSON.stringify(m.warnings.filter((w) => w.note === sn.sceneNote)));
  });

  it('a person carries the who line\'s known-as name when it differs, and a foe its prep note', () => {
    const dir = copy();
    write(dir, 'Characters/NPCs/Half Clerk.md', '---\nname: Half Clerk\ntype: npc\n---\n\n## GM Notes\n\n### Stats\n\nHalf Clerk, AC 12\n');
    const p = path.join(dir, PLAN);
    fs.writeFileSync(p, readText(p).replace('## Contingency Scenes', '### Scene 6: The Counting House\n**Type:** social\n**Situation:** Ledgers.\n**NPCs**\n- **[[Half Clerk]]:** counts the coins\n\n## Contingency Scenes'));
    const m = readRunSheet(dir, PLAN, { party: PARTY });
    const gate = m.scenes.find((s) => s.name === 'The Gate');
    const lucan = gate.people.find((x) => x.note === LUCAN_NOTE);
    assert.strictEqual(lucan.knownAs, 'Lucan');
    assert.ok(!('knownAs' in gate.people.find((x) => x.note === 'Characters/NPCs/Brother Ash.md')), 'no known-as when the line names them by their name');
    const clerk = m.scenes.find((s) => s.name === 'The Counting House').people.find((x) => x.note === 'Characters/NPCs/Half Clerk.md');
    assert.match(clerk.prepNote, /no hit points/);
    assert.ok(!('prepNote' in lucan), 'a foe with nothing missing has none');
  });
});

// #979: a place taken from a scene note's `locations:` reads as the place's own name
describe('a place from a scene note locations field', () => {
  const sceneVault = (fm, planPlace) => {
    const dir = copy();
    write(dir, 'Locations/Harrowford_Green.md', '---\ntype: location\n---\n\n# Harrowford Green\n');
    write(dir, 'Locations/Named Place.md', '---\ntype: location\nname: The Named Place\n---\n');
    write(dir, 'Scenes/Scene_Dusk.md', `---\ntype: scene\nname: Dusk\n${fm}---\n\n**Situation:** s\n`);
    const planPath = path.join(dir, PLAN);
    const plan = fs.readFileSync(planPath, 'utf8').replace(/## Planned Scenes\r?\n/, `## Planned Scenes\n\n### [[Scene_Dusk]]\n${planPlace}**NPCs**\n- **[[Brother Ash]]:** x\n`);
    fs.writeFileSync(planPath, plan);
    return dir;
  };
  const beatOf = (dir) => readRunSheet(dir, PLAN, { party: PARTY }).beats.find((b) => b.sceneNote === 'Scenes/Scene_Dusk.md');
  const model = (dir) => readRunSheet(dir, PLAN, { party: PARTY });

  it('is the location note path, and its entry carries the place name', () => {
    const dir = sceneVault('locations: ["[[Harrowford_Green]]"]\n', '');
    const m = model(dir);
    const b = m.beats.find((x) => x.sceneNote === 'Scenes/Scene_Dusk.md');
    assert.strictEqual(b.place, 'Locations/Harrowford_Green.md');
    assert.strictEqual(m.notes[b.place].name, 'Harrowford Green');
    assert.strictEqual(m.notes[b.place].title, 'Harrowford Green');
    // the one-place spot carries the same name, not the file's stem
    assert.strictEqual(b.spots[0].name, 'Harrowford Green');
  });

  const withNote = (dir, fm, body) => write(dir, 'Scenes/Scene_Dusk.md', `---\ntype: scene\nname: Dusk\n${fm}---\n\n${body}**Situation:** s\n`);
  const trio = (b) => [b.place, b.placeFrom, b.placeText];

  it('plain words that name the scene note place fall back to it, words kept (#997)', () => {
    const dir = sceneVault('locations: ["[[Named Place]]"]\n', '- **Place:** outside the named place, at dusk\n');
    assert.deepStrictEqual(trio(beatOf(dir)), ['Locations/Named Place.md', 'scene-note', 'outside the named place, at dusk']);
    const alias = sceneVault('locations: ["[[Named Place]]"]\n', '- **Place:** at The Named Place\n');
    assert.strictEqual(beatOf(alias).place, 'Locations/Named Place.md');
  });

  it('plain words that do not name it stay placeless, so the GM words stand (#997)', () => {
    const dir = sceneVault('locations: ["[[Named Place]]"]\n', '- **Place:** on the road, NOT at the inn\n');
    assert.deepStrictEqual(trio(beatOf(dir)), [null, null, 'on the road, NOT at the inn']);
    const part = sceneVault('locations: ["[[Named Place]]"]\n', '- **Place:** the unnamed placeholder\n');
    assert.strictEqual(beatOf(part).place, null, 'whole words only');
  });

  it("the note's own Place link is tried before its locations (#997)", () => {
    const dir = sceneVault('locations: ["[[Named Place]]"]\n', '- **Place:** the harrowford green, or the named place\n');
    withNote(dir, 'locations: ["[[Named Place]]"]\n', '**Place:** [[Harrowford_Green]]\n');
    assert.deepStrictEqual(trio(beatOf(dir)), ['Locations/Harrowford_Green.md', 'scene-note', 'the harrowford green, or the named place']);
  });

  it('a map is never chosen from the scene note (#997)', () => {
    const dir = sceneVault('locations: ["[[Named Place]]"]\n', '- **Place:** the named place\n');
    write(dir, 'Locations/Named Place.md', '---\ntype: location\ndoc_type: map\n---\n');
    assert.strictEqual(beatOf(dir).place, null);
    assert.strictEqual(beatOf(dir).placeFrom, null);
  });

  it("a link leading any of the Plan's own Place lines wins over the note (#997)", () => {
    const dir = sceneVault('locations: ["[[Named Place]]"]\n', '- **Place:** on the road\n- **Place:** [[Harrowford_Green]]\n');
    assert.deepStrictEqual([beatOf(dir).place, beatOf(dir).placeFrom], ['Locations/Harrowford_Green.md', 'place']);
  });

  it("a scene note's own plain Place line is no pointer: no fallback (#997)", () => {
    const dir = sceneVault('locations: ["[[Named Place]]"]\n', '');
    withNote(dir, 'locations: ["[[Named Place]]"]\n', '**Place:** on the road, near the named place\n');
    assert.deepStrictEqual(trio(beatOf(dir)), [null, null, 'on the road, near the named place']);
  });

  it('a plain-text pointer and a scene note with no place stay placeless', () => {
    const dir = sceneVault('', '- **Place:** the green, at dusk\n');
    assert.deepStrictEqual(trio(beatOf(dir)), [null, null, 'the green, at dusk']);
  });

  it('the Stage\'s scene carries the same place, by its path, for the fallback and the locations: field alike', () => {
    for (const [fm, plan] of [['locations: ["[[Harrowford_Green]]"]\n', ''], ['locations: ["[[Named Place]]"]\n', '- **Place:** at the named place, dusk\n']]) {
      const m = model(sceneVault(fm, plan));
      const sc = m.scenes.find((x) => x.note === 'Scenes/Scene_Dusk.md' || x.sceneNote === 'Scenes/Scene_Dusk.md');
      assert.ok(sc, 'the scene is in the Stage\'s list');
      assert.match(sc.place, /^Locations\/(Harrowford_Green|Named Place)\.md$/);
    }
  });

  it('#1002: every place linked on a Place line is a spot of the beat, as a hub\'s are; the first stays the beat\'s place', () => {
    const dir = sceneVault('', '- **Place:** [[Harrowford_Green]], [[Named Place]] and [[Third Place]], by dusk\n');
    write(dir, 'Locations/Third Place.md', '---\ntype: location\n---\n\n# The Third Place\n');
    write(dir, 'Characters/NPCs/Pointer Npc.md', '---\ntype: npc\nname: Pointer Npc\n---\n');
    const m = model(dir);
    const b = m.beats.find((x) => x.sceneNote === 'Scenes/Scene_Dusk.md');
    const GREEN = 'Locations/Harrowford_Green.md';
    assert.strictEqual(b.place, GREEN);
    assert.deepStrictEqual(b.spots.map((x) => x.note), [GREEN, 'Locations/Named Place.md', 'Locations/Third Place.md']);
    assert.deepStrictEqual(b.spots.map((x) => x.name), ['Harrowford Green', 'The Named Place', 'The Third Place']);
    assert.strictEqual(new Set(b.spots.map((x) => x.key)).size, 3, 'each spot has its own key');
    assert.strictEqual(b.placeText, 'by dusk', 'the words after the run stay the GM\'s words');
    // the Stage lists one scene a place, as it does for a hub, each with its place and picture-bearing note
    const scenes = m.scenes.filter((x) => x.beat === b.key);
    assert.deepStrictEqual(scenes.map((x) => x.place), b.spots.map((x) => x.note));
    // the beat's people are not lost in the split: each place's scene still holds them
    for (const x of scenes) assert.ok(x.people.some((q) => q.note === 'Characters/NPCs/Brother Ash.md'), `${x.name} holds the beat's people`);
    for (const x of b.spots) assert.ok(m.notes[x.note], `${x.note} is in the model's notes`);
  });

  it('#1002: a person with a count keeps it at every place of the beat', () => {
    const dir = sceneVault('', '- **Place:** [[Harrowford_Green]], [[Named Place]]\n');
    const planPath = path.join(dir, PLAN);
    fs.writeFileSync(planPath, fs.readFileSync(planPath, 'utf8').replace('- **[[Brother Ash]]:** x\n', '- **[[Frost Wolf]] (3):** hunting\n'));
    const m = model(dir);
    const scenes = m.scenes.filter((x) => x.beat === beatOf(dir).key);
    assert.strictEqual(scenes.length, 2);
    for (const x of scenes) assert.strictEqual(x.people.find((q) => q.note === 'Creatures/Frost Wolf.md').count, 3, x.name);
  });

  it('#997: the plain words name the place by its heading, as its spot label does', () => {
    const dir = sceneVault('locations: ["[[Old_Mill]]"]\n', "- **Place:** outside Cadogan's Mill, at dusk\n");
    write(dir, 'Locations/Old_Mill.md', "---\ntype: location\n---\n\n# Cadogan's Mill\n");
    assert.deepStrictEqual([beatOf(dir).place, beatOf(dir).placeFrom], ['Locations/Old_Mill.md', 'scene-note']);
  });

  it('#1002: one link, a link then plain words, and a run that meets a non-place stay as they were', () => {
    const one = beatOf(sceneVault('', '- **Place:** [[Harrowford_Green]], the green at dusk\n'));
    assert.deepStrictEqual([one.place, one.spots.length, one.placeText], ['Locations/Harrowford_Green.md', 1, 'the green at dusk']);
    const npc = sceneVault('', '- **Place:** [[Harrowford_Green]], [[Brother Ash]] waits\n');
    const b = beatOf(npc);
    assert.deepStrictEqual([b.place, b.spots.length], ['Locations/Harrowford_Green.md', 1]);
    const same = beatOf(sceneVault('', '- **Place:** [[Harrowford_Green]], [[Harrowford_Green]]\n'));
    assert.strictEqual(same.spots.length, 1, 'the same place twice is one');
  });

  it('a linked pointer still wins', () => {
    const dir = sceneVault('locations: ["[[Named Place]]"]\n', '- **Place:** [[Harrowford_Green]]\n');
    assert.strictEqual(beatOf(dir).place, 'Locations/Harrowford_Green.md');
  });
});
