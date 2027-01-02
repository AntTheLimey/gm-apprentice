'use strict';
const { describe, it, after } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { readText } = require('./helpers/run-sheet-lines');
const { buildIndex } = require('../lib/run-sheet/notes');
const { readHandouts } = require('../lib/run-sheet/handouts');
const { readPcs } = require('../lib/run-sheet/party');
const { readPeople } = require('../lib/run-sheet/people');
const { writeSettings } = require('./helpers/vault-files');
const { makePng } = require('./helpers/make-png');

// Every scratch dir is removed when the file's tests finish.
const made = [];
const mkTmp = (prefix) => { const d = fs.mkdtempSync(path.join(os.tmpdir(), prefix)); made.push(d); return d; };
after(() => { for (const d of made) fs.rmSync(d, { recursive: true, force: true }); });

const FIXTURE = path.join(__dirname, 'fixtures', 'run-sheet');
const PLAN = 'Chapters/Chapter 1/Sessions/Session 02/Session 02 - The Test - Plan.md';
const ADA = 'Characters/PCs/Ada Moss.md';
const BEN = 'Characters/PCs/Ben Hart.md';

function setup() {
  const dir = mkTmp('rs-');
  fs.cpSync(FIXTURE, dir, { recursive: true });
  writeSettings(dir, { 'vault.system': 'dnd5e' });
  fs.mkdirSync(path.join(dir, '_attachments'), { recursive: true });
  fs.writeFileSync(path.join(dir, '_attachments', 'ada.png'), makePng(8, 8));
  const index = buildIndex(dir);
  return { dir, index, body: index.read(PLAN).body };
}

describe('run sheet handouts, party and people', () => {
  it('handouts read as rows', () => {
    const { index, body } = setup();
    const { handouts: h, leftover } = readHandouts(body, index);
    assert.strictEqual(leftover, '');
    assert.strictEqual(h.length, 1);
    assert.strictEqual(h[0].note, "Chapters/Chapter 1/Props/Ash's Note.md");
    assert.strictEqual(h[0].scene, 'Scene 1');
    assert.strictEqual(h[0].status, 'to build');
    assert.strictEqual(h[0].text, 'What Ash passes down the wall');
    assert.match(h[0].key, /^handouts\.ho\./);
  });

  it('handouts read as bullets', () => {
    const { index } = setup();
    const h = readHandouts('## Handouts & Props\n\n- A torn map of [[The Gate]]\n- A coin\n', index).handouts;
    assert.strictEqual(h.length, 2);
    assert.strictEqual(h[0].note, 'Locations/The Gate.md');
    assert.strictEqual(h[1].note, null);
    assert.strictEqual(h[1].text, 'A coin');
  });

  it('#986: a PC goes by its note\'s own name, not its file name; a Plan line by the file\'s words still finds it', () => {
    const { dir } = setup();
    const pcs = path.join(dir, 'Characters', 'PCs');
    fs.writeFileSync(path.join(pcs, 'Adrien_de_Montferrand.md'), '---\ntype: pc\nname: Viscount Adrien de Montferrand\nplayer_name: Sam\n---\nA viscount.\n');
    fs.writeFileSync(path.join(pcs, 'Laya_Sampradaya.md'), '---\ntype: pc\nplayer_name: Jo\n---\n# Laya of the Sampradaya\n');
    fs.writeFileSync(path.join(pcs, 'Bare_Pc.md'), '---\ntype: pc\nplayer_name: Al\n---\nNo heading.\n');
    const rebuilt = buildIndex(dir);
    const plan = '## Spotlight\n\n- **Adrien:** the viscount has a letter\n- **Adrien de Montferrand:** a debt\n';
    const r = readPcs(plan, rebuilt, ['Characters/PCs/Adrien_de_Montferrand.md', 'Characters/PCs/Laya_Sampradaya.md', 'Characters/PCs/Bare_Pc.md']);
    assert.deepStrictEqual(r.pcs.map((p) => p.name).sort(), ['Bare Pc', 'Laya of the Sampradaya', 'Viscount Adrien de Montferrand']);
    const adrien = r.pcs.find((p) => p.note.endsWith('Adrien_de_Montferrand.md'));
    assert.match(adrien.moment, /letter/);
    assert.match(adrien.moment, /debt/);
    assert.deepStrictEqual(r.unmatched, []);
  });

  it('#986: a Plan line goes to the PC by link, then by the file\'s words, then a unique own name, then a first name', () => {
    const { dir } = setup();
    const pcs = path.join(dir, 'Characters', 'PCs');
    const mk = (f, fm) => fs.writeFileSync(path.join(pcs, f), `---\ntype: pc\n${fm}\n---\nx\n`);
    mk('Adrien_de_Montferrand.md', 'name: Viscount Adrien de Montferrand');
    mk('Other_Man.md', 'name: Adrien de Montferrand');
    mk('Anne_Hale.md', 'name: Lady Anne Hale');
    mk('Lady_Jo.md', 'name: Jo Lady');
    mk('Twin_One.md', 'name: Twin');
    mk('Twin_Two.md', 'name: Twin');
    fs.writeFileSync(path.join(dir, 'Characters', 'Hale.md'), '---\ntype: npc\nname: Anne\n---\nx\n');
    const party = ['Adrien_de_Montferrand', 'Other_Man', 'Anne_Hale', 'Lady_Jo', 'Twin_One', 'Twin_Two'].map((f) => `Characters/PCs/${f}.md`);
    const run = (plan) => readPcs(plan, buildIndex(dir), party);
    const moment = (r, f) => r.pcs.find((p) => p.note.endsWith(`${f}.md`)).moment;
    // the file's own words win over another PC's own name
    let r = run('## Spotlight\n\n- **Adrien de Montferrand:** file words\n');
    assert.match(moment(r, 'Adrien_de_Montferrand'), /file words/);
    assert.strictEqual(moment(r, 'Other_Man'), '');
    // a unique own name finds its PC
    r = run('## Spotlight\n\n- **Viscount Adrien de Montferrand:** own name\n');
    assert.match(moment(r, 'Adrien_de_Montferrand'), /own name/);
    // two PCs of one own name: said so, matched to neither
    r = run('## Spotlight\n\n- **Twin:** which\n');
    assert.ok(r.warnings.some((w) => w.kind === 'ambiguous-pc' && /Twin/.test(w.text)));
    assert.strictEqual(r.unmatched.length, 1);
    // a title is no first name
    r = run('## Spotlight\n\n- **Lady:** a title\n');
    assert.strictEqual(moment(r, 'Anne_Hale'), '');
    assert.strictEqual(moment(r, 'Lady_Jo'), '');
    // a link to an NPC never lands on a PC of the same name
    r = run('## Spotlight\n\n- **[[Characters/Hale|Anne]]:** an npc\n');
    assert.strictEqual(moment(r, 'Anne_Hale'), '');
    assert.strictEqual(r.unmatched.length, 1);
  });

  it('#986: a sheet\'s own title is no PC name: name: wins, then a real heading, else the file\'s words', () => {
    const { dir } = setup();
    const pcs = path.join(dir, 'Characters', 'PCs');
    const sheet = '# GURPS 4e Character Sheet\n\n## Identity\n\n| Field | Value |\n|-------|-------|\n| Player | |\n| Character Name | |\n';
    fs.writeFileSync(path.join(pcs, 'Sela_Drake.md'), `---\ntype: pc\nplayer_name: Jo\n---\n${sheet}`);
    fs.writeFileSync(path.join(pcs, 'Named_Sheet.md'), `---\ntype: pc\nname: Nan Pell\nplayer_name: Al\n---\n${sheet}`);
    fs.writeFileSync(path.join(pcs, 'Dnd_Pc.md'), '---\ntype: pc\nplayer_name: Bo\n---\n# D&D 5e Character Sheet\n');
    fs.writeFileSync(path.join(pcs, 'Cthulhu_Pc.md'), '---\ntype: pc\nplayer_name: Cy\n---\n# Call of Cthulhu 7e Character Sheet\n');
    fs.writeFileSync(path.join(pcs, 'Pf_Jane.md'), '---\ntype: pc\nplayer_name: Di\n---\n# Pathfinder Jane\n');
    const r = readPcs('', buildIndex(dir), ['Sela_Drake', 'Named_Sheet', 'Dnd_Pc', 'Cthulhu_Pc', 'Pf_Jane'].map((f) => `Characters/PCs/${f}.md`));
    assert.deepStrictEqual(r.pcs.map((p) => p.name).sort(), ['Cthulhu Pc', 'Dnd Pc', 'Nan Pell', 'Pathfinder Jane', 'Sela Drake']);
  });

  it('pcs come from the party, not the Plan', () => {
    const { index, body } = setup();
    const r = readPcs(body, index, [BEN, ADA]);
    assert.deepStrictEqual(r.pcs.map((p) => p.name), ['Ada Moss', 'Ben Hart']);
    const [ada, ben] = r.pcs;
    assert.strictEqual(ada.player, 'Pat');
    assert.strictEqual(ada.portrait, '_attachments/ada.png');
    assert.strictEqual(ben.portrait, null);
    // the template's Spotlight row is the hook and what pulls: a Hook column is the PC's words, not a role (Session 17)
    assert.strictEqual(ada.role, '');
    assert.strictEqual(ada.moment, 'Scout · sees the tracks');
    assert.deepStrictEqual(ada.parts.filter((x) => x.label === 'Hook' || x.label === 'Moment').map((x) => [x.label, x.text]), [['Hook', 'Scout'], ['Moment', 'sees the tracks']]);
    assert.match(ben.touch, /the letter/);
    assert.strictEqual(ada.arc, 'Testing. Next beat: the tracks.');
    assert.strictEqual(ben.arc, 'Secretive. Next beat: the letter.');
    assert.strictEqual(r.warnings.length, 0);
  });

  // final review M2: a reader's warning about a sheet (CoC's spells check failing) is a build warning line, by the PC
  it('a reader\'s warning about a sheet is a warning line naming the PC', () => {
    const { index, body } = setup();
    const system = { readPc: () => ({ numbers: { hpNow: 1, hpMax: 1 }, warning: 'its spells could not be read (boom): MP shows on its fight row' }) };
    const r = readPcs(body, index, [ADA], system);
    assert.deepStrictEqual(r.warnings, [{ kind: 'pc-reader', note: ADA, text: 'Ada Moss: its spells could not be read (boom): MP shows on its fight row' }]);
  });

  it('a typeset minus reads in a signed row', () => {
    const { dir, index: i0, body } = setup();
    const f = path.join(dir, ADA);
    fs.writeFileSync(f, readText(f).replace('| Initiative | +2 |', '| Initiative | \u22121 |'));
    const ada = readPcs(body, buildIndex(dir), [ADA]).pcs[0];
    assert.strictEqual(ada.init, -1);
  });

  it('pc numbers: first numeric row wins', () => {
    const { index, body } = setup();
    const ada = readPcs(body, index, [ADA]).pcs[0];
    assert.strictEqual(ada.init, 2);
    assert.strictEqual(ada.ac, 14);
    assert.strictEqual(ada.hpMax, 30);
    assert.strictEqual(ada.hpNow, 22);
  });

  it('inline open threads read, a dash reads empty', () => {
    const { index, body } = setup();
    const [ada, ben] = readPcs(body, index, [ADA, BEN]).pcs;
    // Ada's label is bare with two bullets: the first reads, with the "(+N more)" suffix (step 6a, task 2 brief)
    assert.strictEqual(ada.thread, 'The tracks at the gate (+1 more)');
    assert.strictEqual(ben.thread, '');
    const { dir } = setup();
    fs.writeFileSync(path.join(dir, BEN), readText(path.join(dir, BEN)).replace('**Open threads:** —', '**Open threads:** the sealed letter'));
    const i2 = buildIndex(dir);
    assert.strictEqual(readPcs(body, i2, [BEN]).pcs[0].thread, 'the sealed letter');
  });

  describe('threadOf shapes, copied from the Dead End copy', () => {
    const { threadOf } = require('../lib/run-sheet/party');
    it('bare label line: first sibling bullet and a count of the rest', () => {
      const body = [
        '**Gizmos:** one spent in Session 8.',
        '**Open threads:**',
        '- The [[Corvid Financial]] debt and [[Marek Solano]] working his file.',
        '- **The ship\'s identity** rests on registered paperwork.',
        '- **Roberts\'s favour**.',
        '- His swarm sits dormant inside the [[Apex Bio Cleaning Van]].',
        '',
        '**Knows (exclusive):** Holds the clearest picture.',
      ].join('\n');
      assert.strictEqual(threadOf(body), 'The [[Corvid Financial]] debt and [[Marek Solano]] working his file. (+3 more)');
    });
    it('list-item label with nested bullets: first, then the count; the next sibling ends it', () => {
      const body = [
        '- **Carrying:** kit.',
        '- **Open threads:**',
        '    - Hunted by the bounty.',
        '    - A quiet debt.',
        '    - 120 credits taken.',
        '- **Knows (exclusive):**',
        '    - the station enforces selectively.',
      ].join('\n');
      assert.strictEqual(threadOf(body), 'Hunted by the bounty. (+2 more)');
    });
    it('list-item label with one nested bullet has no suffix', () => {
      const body = '- **Open threads:**\n    - The portable bounty.\n- **Knows:** things.';
      assert.strictEqual(threadOf(body), 'The portable bounty.');
    });
    it('list-item label with a value reads the value', () => {
      assert.strictEqual(threadOf('- **Open threads:** the sealed letter\n- **Knows:** x'), 'the sealed letter');
    });
    it('a dash value is empty', () => {
      assert.strictEqual(threadOf('**Open threads:** —\n- a later bullet'), '');
      assert.strictEqual(threadOf('- **Open threads:** —\n    - nested'), '');
    });
    it('a list-item label with no nested bullets is empty', () => {
      assert.strictEqual(threadOf('- **Open threads:**\n- **Knows:** x'), '');
    });
  });

  it('a line for no party pc is kept as unmatched', () => {
    const { index, body } = setup();
    const r = readPcs(body, index, [ADA, BEN]);
    assert.strictEqual(r.unmatched.length, 2);
    assert.deepStrictEqual(r.unmatched[0], { section: 'PC Roster & Arcs', text: "Current state: each PC's `## Current Status`." });
    assert.strictEqual(r.unmatched[1].section, 'Spotlight Forecast');
    assert.match(r.unmatched[1].text, /Nobody PC/);
  });

  it('no party warns', () => {
    const { index, body } = setup();
    const r = readPcs(body, index, []);
    assert.deepStrictEqual(r.pcs, []);
    assert.strictEqual(r.warnings.length, 1);
    assert.strictEqual(r.warnings[0].kind, 'no-party');
    assert.strictEqual(r.warnings[0].text, 'no party was given: the sheet shows no PCs');
    // with no party every Plan line has nowhere to go and is kept
    assert.ok(r.unmatched.length >= 4);
  });

  it('a non-pc path warns and is skipped', () => {
    const { index, body } = setup();
    const r = readPcs(body, index, [ADA, 'Characters/NPCs/Brother Ash.md', 'Nowhere/Nobody.md']);
    assert.deepStrictEqual(r.pcs.map((p) => p.name), ['Ada Moss']);
    assert.deepStrictEqual(r.warnings.map((w) => w.kind), ['not-a-pc', 'missing-pc']);
    assert.match(r.warnings[1].text, /in the party but not in the vault/);
  });

  it('crew is not a PC: a Blades crew in the party is left out as no PC note', () => {
    const { dir } = setup();
    fs.mkdirSync(path.join(dir, 'Characters', 'Crew'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'Characters', 'Crew', 'The Silk Lanterns.md'), require('node:fs').readFileSync(require('node:path').join(__dirname, 'fixtures', 'fitd-vault', 'Characters', 'Crew', 'The Silk Lanterns.md'), 'utf8'));
    const r = readPcs('', buildIndex(dir), [ADA, 'Characters/Crew/The Silk Lanterns.md']);
    assert.deepStrictEqual(r.pcs.map((p) => p.name), ['Ada Moss']);
    assert.deepStrictEqual(r.warnings.map((w) => w.kind), ['not-a-pc']);
  });

  it('people read four columns', () => {
    const { index, body } = setup();
    const r = readPeople(body, index);
    assert.deepStrictEqual(r.people.map((p) => p.name), ['Brother Ash', 'Sister Fen', 'Lucan Grey']);
    const ash = r.people[0];
    assert.strictEqual(ash.note, 'Characters/NPCs/Brother Ash.md');
    assert.strictEqual(ash.now, 'Gate warden — Wants the bell rung');
    assert.strictEqual(ash.where, '[[The Gate]]');
    assert.strictEqual(ash.cells.length, 4);
    assert.match(ash.key, /^p-/);
  });

  it('a creature person plays as its Behaviour', () => {
    const { index } = setup();
    const r = readPeople('## NPC Quick Reference\n\n| NPC | Role | Detail | Location |\n|---|---|---|---|\n| [[Frost Wolf]] | Pack | hunts | [[The Gate]] |\n| [[Ghost Of Nobody]] | x | y | z |\n', index);
    assert.strictEqual(r.people.length, 2);
    assert.strictEqual(r.people[0].playAs, 'Hunts in packs and flees when the alpha falls.');
    assert.strictEqual(r.people[1].note, null);
    assert.strictEqual(r.people[1].playAs, '');
    assert.ok(r.warnings.some((w) => w.kind === 'no-note'));
  });

  it('prose lines in handouts and people are kept as leftover', () => {
    const { index } = setup();
    assert.deepStrictEqual(readHandouts('## Handouts & Props\n\nNo handouts or props.\n', index), { handouts: [], leftover: 'No handouts or props.' });
    const r = readPeople('## NPC Quick Reference\n\nAsh is in the gate house.\n\n| NPC | Role | Detail | Location |\n|---|---|---|---|\n| [[Brother Ash]] | a | b | c |\n', index);
    assert.strictEqual(r.leftover, 'Ash is in the gate house.');
    assert.strictEqual(r.people.length, 1);
  });

  it('prose lines in roster, touchpoint and spotlight go to unmatched', () => {
    const { index } = setup();
    const plan = '## PC Roster & Arcs\n\n- **[[Ada Moss]]:** stage: call.\n\nCurrent state: each PC\'s `## Current Status`.\n\n## Touchpoint Plan\n\nNone this week.\n';
    const r = readPcs(plan, index, [ADA]);
    assert.deepStrictEqual(r.unmatched, [
      { section: 'PC Roster & Arcs', text: "Current state: each PC's `## Current Status`." },
      { section: 'Touchpoint Plan', text: 'None this week.' },
    ]);
    assert.strictEqual(r.pcs[0].arc, 'stage: call.');
  });

  // Ant, Session 17: the PCs pane stacks each of the Plan's words under its own column's head, in the Plan's order
  it('each Plan cell is a part labelled by its column', () => {
    const { index } = setup();
    const r = readPcs([
      '## Spotlight Forecast', '', '| PC | Role | Moment | What pulls |', '|---|---|---|---|', '| [[Ada Moss]] | Scout | sees the tracks | her brother |', '',
      '## Touchpoint Plan', '', '| PC | **Touchpoint** | Next beat |', '|---|---|---|', '| Ada | the letter | the gate |', '',
      '## Spotlight', '', '- **Ada:** a bullet line', '',
    ].join('\n'), index, [ADA]);
    const ada = r.pcs[0];
    assert.strictEqual(ada.role, 'Scout');
    assert.deepStrictEqual(ada.parts.map((x) => [x.label, x.text]), [
      ['Moment', 'sees the tracks'], ['What pulls', 'her brother'], ['Touchpoint', 'the letter'], ['Next beat', 'the gate'], ['Moment', 'a bullet line'],
    ]);
  });

  it('a spotlight table whose second column is not a role keeps it as words', () => {
    const { index } = setup();
    const r = readPcs('## Spotlight Forecast\n\n| PC | Hook on the table | What pulls |\n|---|---|---|\n| [[Ada Moss]] | The drive | Surlish |\n', index, [ADA]);
    assert.strictEqual(r.pcs[0].role, '');
    assert.deepStrictEqual(r.pcs[0].parts.map((x) => x.label), ['Hook on the table', 'What pulls']);
  });

  it('a column head that only contains "role" is words, not the role', () => {
    const { index } = setup();
    const r = readPcs('## Spotlight Forecast\n\n| PC | Roleplay cue | Moment |\n|---|---|---|\n| [[Ada Moss]] | quiet | the tracks |\n', index, [ADA]);
    assert.strictEqual(r.pcs[0].role, '');
    assert.deepStrictEqual(r.pcs[0].parts.map((x) => x.label), ['Roleplay cue', 'Moment']);
  });

  // CodeRabbit (#966): a bold Role head is the role all the same
  it('a **Role** head still reads as the role', () => {
    const { index } = setup();
    const r = readPcs('## Spotlight Forecast\n\n| PC | **Role** | Moment |\n|---|---|---|\n| [[Ada Moss]] | Scout | the tracks |\n', index, [ADA]);
    assert.strictEqual(r.pcs[0].role, 'Scout');
  });

  it('a bullet spotlight line is the moment', () => {
    const { index } = setup();
    const r = readPcs('## Spotlight Forecast\n\n- **Ada:** three shards in her coat\n', index, [ADA]);
    assert.strictEqual(r.pcs[0].moment, 'three shards in her coat');
    assert.strictEqual(r.pcs[0].role, '');
  });

  it('a shared first name is not guessed', () => {
    const { dir } = setup();
    fs.writeFileSync(path.join(dir, 'Characters/PCs/Ada Quill.md'), '---\ntype: pc\nplayer_name: Lee\n---\n\nHi.\n');
    const index = buildIndex(dir);
    const plan = '## Spotlight Forecast\n\n- **Ada:** shared\n- **Ada Moss:** exact\n';
    const r = readPcs(plan, index, [ADA, 'Characters/PCs/Ada Quill.md']);
    assert.deepStrictEqual(r.unmatched, [{ section: 'Spotlight Forecast', text: '**Ada:** shared' }]);
    assert.strictEqual(r.pcs.find((p) => p.name === 'Ada Moss').moment, 'exact');
    assert.ok(r.warnings.some((w) => w.kind === 'ambiguous-pc' && w.text.includes('Ada')));
  });

  it('a row with no name is kept, not skipped', () => {
    const { index } = setup();
    const h = readHandouts('## Handouts & Props\n\n| Doc | Scene | Status | Notes |\n|---|---|---|---|\n| | 2 | to build | a torn page |\n', index);
    assert.deepStrictEqual(h.handouts, []);
    assert.strictEqual(h.leftover, ' | 2 | to build | a torn page'.trim());
    const r = readPeople('## NPC Quick Reference\n\n| NPC | Role | Detail | Location |\n|---|---|---|---|\n| | a | b | c |\n', index);
    assert.deepStrictEqual(r.people, []);
    assert.strictEqual(r.leftover, '| a | b | c');
    const p = readPcs('## Spotlight Forecast\n\n| PC | Role | Moment |\n|---|---|---|\n| | Scout | sees it |\n', index, [ADA]);
    assert.deepStrictEqual(p.unmatched, [{ section: 'Spotlight Forecast', text: '| Scout | sees it' }]);
  });
  it('a touchpoint row keeps every cell', () => {
    const { index } = setup();
    const plan = '## Touchpoint Plan\n\n| PC | When | What | Who | Why |\n|---|---|---|---|---|\n| [[Ben Hart]] | scene 2 | the letter | Ash | it is his | \n';
    const r = readPcs(plan, index, [BEN]);
    assert.strictEqual(r.pcs[0].touch, 'scene 2 · the letter · Ash · it is his');
  });

  it('a Touchpoint column in the spotlight table fills touch, not moment', () => {
    const { index } = setup();
    const plan = '## Spotlight Forecast\n\n| PC | Role | Moment | Touchpoint |\n|---|---|---|---|\n| [[Ada Moss]] | Scout | sees the tracks | the rope she cut |\n| [[Ben Hart]] | Face | | the letter |\n';
    const r = readPcs(plan, index, [ADA, BEN]);
    const [ada, ben] = r.pcs;
    assert.strictEqual(ada.touch, 'the rope she cut');
    assert.strictEqual(ada.moment, 'sees the tracks', 'the Moment keeps its own text');
    assert.strictEqual(ada.role, 'Scout');
    assert.strictEqual(ben.touch, 'the letter');
    assert.ok(!ben.moment, 'a blank Moment stays blank');
    // no role column: the same split
    const r2 = readPcs('## Spotlight Forecast\n\n| PC | **Touchpoint** | What pulls |\n|---|---|---|\n| [[Ada Moss]] | the rope | her brother |\n', index, [ADA]);
    assert.deepStrictEqual([r2.pcs[0].touch, r2.pcs[0].moment], ['the rope', 'her brother']);
  });

  it('a bullet\'s parenthesis is kept unless it names the player', () => {
    const { index } = setup();
    const plan = '## PC Roster & Arcs\n\n- **[[Ben Hart]]** (whisper, scene 2): the letter\n- **[[Ada Moss]]** (Pat): the tracks\n';
    const r = readPcs(plan, index, [ADA, BEN]);
    assert.strictEqual(r.pcs.find((p) => p.name === 'Ben Hart').arc, '(whisper, scene 2) the letter');
    assert.strictEqual(r.pcs.find((p) => p.name === 'Ada Moss').arc, 'the tracks');
  });

  it('a party PC whose frontmatter does not parse warns unreadable-pc', () => {
    const { dir } = setup();
    fs.writeFileSync(path.join(dir, BEN), '---\ntype: pc\nname: [unclosed\n---\n\nHi.\n');
    const index = buildIndex(dir);
    const r = readPcs('', index, [ADA, BEN]);
    assert.deepStrictEqual(r.pcs.map((p) => p.name), ['Ada Moss']);
    assert.deepStrictEqual(r.warnings.map((w) => [w.kind, w.note]), [['unreadable-pc', BEN]]);
    assert.match(r.warnings[0].text, /frontmatter does not parse, so it cannot be read as a PC/);
  });

  it('a handout keeps its first cell as its name', () => {
    const { index } = setup();
    const h = readHandouts('## Handouts & Props\n\n| Handout | Scene | Status | Notes |\n|---|---|---|---|\n'
      + '| A bloodied glove | Scene 1 | ready | |\n| [[Lost Letter]] | Scene 2 | to build | |\n'
      + "| [[Ash's Note]] (water-stained) | Scene 1 | ready | soaked |\n\n- A coin\n", index).handouts;
    assert.deepStrictEqual(h.map((x) => [x.name, x.note]), [
      ['A bloodied glove', null],
      ['[[Lost Letter]]', null],
      ["[[Ash's Note]] (water-stained)", "Chapters/Chapter 1/Props/Ash's Note.md"],
      ['A coin', null],
    ]);
    assert.deepStrictEqual(Object.keys(h[0]), ['key', 'note', 'name', 'scene', 'status', 'text']);
  });

  it('one NPC on two Quick Reference rows gets two keys', () => {
    const { index } = setup();
    const r = readPeople('## NPC Quick Reference\n\n| NPC | Role | Detail | Location |\n|---|---|---|---|\n'
      + '| [[Brother Ash]] | warden | a | b |\n| [[Brother Ash]] | later | c | d |\n', index);
    assert.strictEqual(r.people.length, 2);
    assert.strictEqual(r.people[1].key, `${r.people[0].key}~2`);
  });

  it('a Quick Reference link to several notes says so', () => {
    const { index } = setup();
    const r = readPeople('## NPC Quick Reference\n\n| NPC | Role | Detail | Location |\n|---|---|---|---|\n| [[index]] | a | b | c |\n', index);
    assert.deepStrictEqual(r.warnings.map((w) => w.kind), ['ambiguous-link']);
    assert.match(r.warnings[0].text, /\[\[index\]\] names several notes/);
  });
});

describe('readPcs takes a CoC or GURPS PC\'s numbers from its system', () => {
  const { copyFixture, removeFixture } = require('./helpers/systems-fixture');
  const { systemFor } = require('../lib/run-sheet/systems');
  it('CoC PCs carry the CoC fields and a prep note; D&D keys are absent', () => {
    const dir = copyFixture('run-sheet-coc');
    try {
      const r = readPcs('', buildIndex(dir), ['Characters/PCs/Iris Calder.md', 'Characters/PCs/Jonas Finch.md'], systemFor('coc-7e'));
      const iris = r.pcs.find((p) => p.name === 'Iris Calder');
      assert.deepStrictEqual([iris.hpNow, iris.hpMax, iris.sanNow, iris.luck, iris.dex], [9, 11, 62, 55, 55]);
      assert.strictEqual('ac' in iris, false);
      assert.strictEqual('prepNote' in iris, false);
      assert.strictEqual(r.pcs.find((p) => p.name === 'Jonas Finch').prepNote, 'numbers from a one-line sheet (current = max)');
    } finally { removeFixture(dir); }
  });
  it('GURPS PCs carry the GURPS fields', () => {
    const dir = copyFixture('run-sheet-gurps');
    try {
      const p = readPcs('', buildIndex(dir), ['Characters/PCs/Corin Ash.md'], systemFor('gurps-4e')).pcs[0];
      assert.deepStrictEqual([p.hpNow, p.fpMax, p.speed, p.dx, p.ht], [10, 11, 5.25, 10, 11]);
    } finally { removeFixture(dir); }
  });
});
