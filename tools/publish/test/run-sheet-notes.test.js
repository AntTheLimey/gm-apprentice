'use strict';
const { describe, it, after } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { readText } = require('./helpers/run-sheet-lines');
const { buildIndex } = require('../lib/run-sheet/notes');
const { readCast } = require('../lib/run-sheet/cast');
const { writeSettings } = require('./helpers/vault-files');
const { makePng } = require('./helpers/make-png');

// Every scratch dir is removed when the file's tests finish.
const made = [];
const mkTmp = (prefix) => { const d = fs.mkdtempSync(path.join(os.tmpdir(), prefix)); made.push(d); return d; };
after(() => { for (const d of made) fs.rmSync(d, { recursive: true, force: true }); });

const FIXTURE = path.join(__dirname, 'fixtures', 'run-sheet');

// A copy of the fixture with its settings and picture, written at test time.
function copy() {
  const dir = mkTmp('rs-');
  fs.cpSync(FIXTURE, dir, { recursive: true });
  writeSettings(dir, { 'vault.system': 'dnd5e' });
  fs.mkdirSync(path.join(dir, '_attachments'), { recursive: true });
  fs.writeFileSync(path.join(dir, '_attachments', 'ada.png'), makePng(8, 8));
  return dir;
}

describe('run sheet note index', () => {
  // #1016 (Codex): a true face written with a folder is that file or nothing, `./x.png` the root's x.png, never a same-named picture
  it('an unmasked_portrait with a folder resolves exactly: a missing one is none, ./x.png is the root file', () => {
    const dir = copy();
    fs.mkdirSync(path.join(dir, 'Faces'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'face.png'), makePng(9, 9));
    fs.writeFileSync(path.join(dir, '_attachments', 'face.png'), makePng(7, 7));
    fs.writeFileSync(path.join(dir, '_attachments', 'gone.png'), makePng(7, 7));
    const note = 'Characters/NPCs/Lucan Grey.md';
    const set = (v) => { const f = path.join(dir, ...note.split('/')); const t = fs.readFileSync(f, 'utf8').replace(/\r\n/g, '\n').replace(/^unmasked_portrait:.*\n/m, ''); fs.writeFileSync(f, t.replace('---\n', `---\nunmasked_portrait: "${v}"\n`)); };
    set('Faces/gone.png');
    assert.strictEqual(buildIndex(dir).portrait(note, 'unmasked_portrait'), null, 'a missing qualified path is no picture, not the attachment of that name');
    set('./face.png');
    assert.strictEqual(buildIndex(dir).portrait(note, 'unmasked_portrait'), 'face.png', 'the root file, not _attachments/face.png');
  });
  it('resolves file name, folder path, alias and gm_alias', () => {
    const idx = buildIndex(copy());
    assert.strictEqual(idx.resolve('Brother Ash'), 'Characters/NPCs/Brother Ash.md');
    assert.strictEqual(idx.resolve('Characters/NPCs/Brother Ash'), 'Characters/NPCs/Brother Ash.md');
    assert.strictEqual(idx.resolve('Lucan'), 'Characters/NPCs/Lucan Grey.md');
    assert.strictEqual(idx.resolve('The Pale Courier'), 'Characters/NPCs/Lucan Grey.md');
    assert.strictEqual(idx.resolve('Nobody Here'), null);
    assert.strictEqual(idx.resolve('constructor'), null);
    assert.ok(idx.notes().includes('Chapters/Chapter 1/Scenes/The Bell Tower.md'));
  });

  it('nfd file name resolves from an nfc link', () => {
    const dir = copy();
    const nfd = 'Sia\u0302n'; // typed as a base letter and a combining mark, the way macOS keeps it
    const nfc = 'Si\u00e2n';
    assert.notStrictEqual(nfd, nfc);
    fs.writeFileSync(path.join(dir, 'Characters', 'NPCs', `${nfd}.md`), '---\ntype: npc\n---\n\nHello.\n');
    assert.ok(fs.readdirSync(path.join(dir, 'Characters', 'NPCs')).some((n) => n.normalize('NFC') === `${nfc}.md`));
    const idx = buildIndex(dir);
    assert.ok(idx.resolve(nfc), 'resolves from the NFC spelling');
    assert.ok(idx.resolve(nfd), 'and from the NFD one');
  });

  it('broken frontmatter resolves, unreadable, one warning', () => {
    const idx = buildIndex(copy());
    const p = idx.resolve('Broken');
    assert.strictEqual(p, 'Characters/NPCs/Broken.md');
    const r = idx.read(p);
    assert.strictEqual(r.unreadable, true);
    assert.deepStrictEqual(r.fm, {});
    assert.strictEqual(idx.warnings.filter((w) => w.kind === 'unreadable-frontmatter').length, 1);
    assert.strictEqual(idx.read('Characters/NPCs/Brother Ash.md').unreadable, false);
  });

  it('a shared file name resolves by path only', () => {
    const idx = buildIndex(copy());
    assert.strictEqual(idx.resolve('index'), null);
    assert.strictEqual(idx.resolve('Locations/North/index'), 'Locations/North/index.md');
    assert.strictEqual(idx.resolve('Locations/South/index'), 'Locations/South/index.md');
    assert.strictEqual(idx.warnings.filter((w) => w.kind === 'ambiguous-name').length, 1);
  });

  it('a superseded note does not resolve a name two live notes share', () => {
    const dir = copy();
    for (const [d, extra] of [['Dup/A', ''], ['Dup/B', ''], ['Dup/Old', 'canon_status: SUPERSEDED\n']]) {
      fs.mkdirSync(path.join(dir, d), { recursive: true });
      fs.writeFileSync(path.join(dir, d, 'Twin.md'), `---\ntype: npc\n${extra}---\n\nTwin.\n`);
    }
    const idx = buildIndex(dir);
    assert.strictEqual(idx.isAmbiguous('Twin'), true);
    assert.strictEqual(idx.resolve('Twin'), null);
    for (const d of ['A', 'B', 'Old']) assert.strictEqual(idx.resolve(`Dup/${d}/Twin`), `Dup/${d}/Twin.md`);
  });

  it('a shared name is ambiguous in any letter case, as a link is followed', () => {
    const dir = copy();
    for (const d of ['Dup/A', 'Dup/B']) {
      fs.mkdirSync(path.join(dir, d), { recursive: true });
      fs.writeFileSync(path.join(dir, d, 'Quay.md'), '---\ntype: location\n---\n');
    }
    const idx = buildIndex(dir);
    assert.strictEqual(idx.resolve('quay'), null);
    assert.strictEqual(idx.isAmbiguous('quay'), true);
    assert.strictEqual(idx.isAmbiguous('QUAY'), true);
    assert.strictEqual(idx.linkProblem('quay').kind, 'ambiguous-link');
  });

  it('left-out folders are skipped', () => {
    const dir = copy();
    for (const d of ['_archive', '_Templates', '_midwife', '_meta', '_QA', 'node_modules']) {
      fs.mkdirSync(path.join(dir, d), { recursive: true });
      fs.writeFileSync(path.join(dir, d, 'Brother Ash.md'), '---\ntype: npc\n---\n\nImpostor.\n');
    }
    fs.mkdirSync(path.join(dir, 'Characters', '.hidden'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'Characters', '.hidden', 'Brother Ash.md'), 'x');
    const idx = buildIndex(dir);
    assert.strictEqual(idx.resolve('Brother Ash'), 'Characters/NPCs/Brother Ash.md');
    assert.ok(idx.notes().every((n) => !/^(_archive|_Templates|_midwife|_meta|_QA|node_modules)\//.test(n) && !n.includes('/.hidden/')));
    assert.strictEqual(idx.warnings.filter((w) => w.kind === 'ambiguous-name').length, 1);
  });

  it('portrait resolves through the attachments', () => {
    const idx = buildIndex(copy());
    assert.strictEqual(idx.portrait('Characters/PCs/Ada Moss.md'), '_attachments/ada.png');
    assert.strictEqual(idx.portrait('Characters/PCs/Ben Hart.md'), null);
  });

  it('portrait looks in the attachments folder the settings name', () => {
    const dir = copy();
    writeSettings(dir, { 'vault.system': 'dnd5e', 'vault.attachments': 'Pics' });
    fs.mkdirSync(path.join(dir, 'Pics'), { recursive: true });
    fs.renameSync(path.join(dir, '_attachments', 'ada.png'), path.join(dir, 'Pics', 'ada.png'));
    assert.strictEqual(buildIndex(dir).portrait('Characters/PCs/Ada Moss.md'), 'Pics/ada.png');
  });

  it('a portrait in a folder hidden from the players still resolves for the GM', () => {
    const dir = copy();
    writeSettings(dir, { 'vault.system': 'dnd5e', 'player_site.hide.folders': ['_attachments/gm'] });
    fs.mkdirSync(path.join(dir, '_attachments', 'gm'), { recursive: true });
    fs.renameSync(path.join(dir, '_attachments', 'ada.png'), path.join(dir, '_attachments', 'gm', 'ada.png'));
    assert.strictEqual(buildIndex(dir).portrait('Characters/PCs/Ada Moss.md'), '_attachments/gm/ada.png');
  });

  it('a portrait in a workspace folder the index leaves out does not resolve', () => {
    const dir = copy();
    fs.mkdirSync(path.join(dir, '_attachments', '_archive'), { recursive: true });
    fs.renameSync(path.join(dir, '_attachments', 'ada.png'), path.join(dir, '_attachments', '_archive', 'ada.png'));
    assert.strictEqual(buildIndex(dir).portrait('Characters/PCs/Ada Moss.md'), null);
  });

  it('section and gmSection read headings', () => {
    const idx = buildIndex(copy());
    assert.match(idx.section('Chapters/Chapter 1/Sessions/Session 02/Session 02 - The Test - Plan.md', 'Session Intent'), /wolves are listening/);
    assert.match(idx.gmSection('Characters/NPCs/Brother Ash.md', 'Playing Them'), /Speech/);
    assert.strictEqual(idx.gmSection('Characters/NPCs/Brother Ash.md', 'Nope'), '');
  });

  it('resolve strips an alias or heading tail from a bare string', () => {
    const idx = buildIndex(copy());
    assert.strictEqual(idx.resolve('Brother Ash|Ash'), 'Characters/NPCs/Brother Ash.md');
    assert.strictEqual(idx.resolve('Brother Ash#Wants'), 'Characters/NPCs/Brother Ash.md');
    assert.strictEqual(idx.resolve('[[Brother Ash#Wants|Ash]]'), 'Characters/NPCs/Brother Ash.md');
  });

  it('gmSection finds the Stats under GM Notes in both stat forms', () => {
    const idx = buildIndex(copy());
    const ash = idx.gmSection('Characters/NPCs/Brother Ash.md', 'Stats');
    assert.match(ash, /Commoner \(SRD\)/);
    assert.match(ash, /AC 12/);
    assert.match(ash, /Initiative \+1/);
    const lucan = idx.gmSection('Characters/NPCs/Lucan Grey.md', 'Stats');
    assert.match(lucan, /\*\*AC\*\* 13/);
    assert.match(lucan, /as an ally/i);
  });

  it('a note file that cannot be read keeps its name, unreadable, one warning', () => {
    const dir = copy();
    const bad = path.join(dir, 'Characters', 'NPCs', 'Sister Fen.md');
    const deps = { readFile: (p) => { if (p === bad) throw Object.assign(new Error('EACCES: denied'), { code: 'EACCES' }); return fs.readFileSync(p, 'utf8'); } };
    const idx = buildIndex(dir, { deps });
    const p = idx.resolve('Sister Fen');
    assert.strictEqual(p, 'Characters/NPCs/Sister Fen.md');
    const r = idx.read(p);
    assert.deepStrictEqual({ fm: r.fm, body: r.body, unreadable: r.unreadable }, { fm: {}, body: '', unreadable: true });
    assert.strictEqual(idx.warnings.filter((w) => w.kind === 'unreadable-note').length, 1);
  });

  it('read of an unknown path throws', () => {
    assert.throws(() => buildIndex(copy()).read('Nowhere.md'), /no note at/);
  });

  it('headings in code fences are ignored; a closing # needs a space before it', () => {
    const dir = copy();
    fs.writeFileSync(path.join(dir, 'Fenced.md'), '---\ntype: npc\n---\n\n## GM Notes\n\n```\n### Stats\nfake\n```\n\n### Stats\nreal\n\n## C#\n\nsharp\n\n## Closed ##\n\nshut\n');
    const idx = buildIndex(dir);
    assert.strictEqual(idx.gmSection('Fenced.md', 'Stats'), 'real');
    assert.strictEqual(idx.section('Fenced.md', 'Stats', 3), 'real');
    assert.strictEqual(idx.section('Fenced.md', 'C#'), 'sharp');
    assert.strictEqual(idx.section('Fenced.md', 'Closed'), 'shut');
  });

  it('an alias equal to an ambiguous file name does not claim it', () => {
    const dir = copy();
    fs.writeFileSync(path.join(dir, 'Characters', 'NPCs', 'Lucan Grey.md'), readText(path.join(dir, 'Characters', 'NPCs', 'Lucan Grey.md')).replace('aliases: [Lucan]', 'aliases: [Lucan, index]'));
    const idx = buildIndex(dir);
    assert.strictEqual(idx.resolve('index'), null);
    assert.strictEqual(idx.resolve('Lucan'), 'Characters/NPCs/Lucan Grey.md');
  });

  it('an unlistable folder warns and its notes are left out', () => {
    const dir = copy();
    const bad = path.join(dir, 'Creatures');
    const deps = { readdir: (p) => { if (p === bad) throw Object.assign(new Error('EACCES: denied'), { code: 'EACCES' }); return fs.readdirSync(p, { withFileTypes: true }); } };
    const idx = buildIndex(dir, { deps });
    assert.strictEqual(idx.resolve('Frost Wolf'), null);
    assert.strictEqual(idx.resolve('Brother Ash'), 'Characters/NPCs/Brother Ash.md');
    const w = idx.warnings.filter((x) => x.kind === 'unreadable-folder');
    assert.strictEqual(w.length, 1);
    assert.strictEqual(w[0].note, 'Creatures');
    const root = { readdir: (p) => { if (p === dir) throw new Error('EIO'); return fs.readdirSync(p, { withFileTypes: true }); } };
    assert.throws(() => buildIndex(dir, { deps: root }), /EIO/);
  });
  it('a portrait no picture matches warns no-portrait on its note, never silently null', () => {
    const dir = copy();
    fs.rmSync(path.join(dir, '_attachments', 'ada.png'));
    const idx = buildIndex(dir);
    assert.strictEqual(idx.portrait('Characters/PCs/Ada Moss.md'), null);
    const w = idx.warnings.filter((x) => x.kind === 'no-portrait');
    assert.deepStrictEqual(w.map((x) => x.note), ['Characters/PCs/Ada Moss.md']);
    assert.match(w[0].text, /ada\.png matches no picture/);
    // a note that names no portrait says nothing
    assert.strictEqual(idx.portrait('Characters/PCs/Ben Hart.md'), null);
    assert.strictEqual(idx.warnings.filter((x) => x.kind === 'no-portrait').length, 1);
  });

  it('a portrait in a left-out folder warns that the reader skips it', () => {
    const dir = copy();
    fs.mkdirSync(path.join(dir, '_attachments', '_archive'), { recursive: true });
    fs.renameSync(path.join(dir, '_attachments', 'ada.png'), path.join(dir, '_attachments', '_archive', 'ada.png'));
    const idx = buildIndex(dir);
    assert.strictEqual(idx.portrait('Characters/PCs/Ada Moss.md'), null);
    const w = idx.warnings.find((x) => x.kind === 'no-portrait');
    assert.strictEqual(w.note, 'Characters/PCs/Ada Moss.md');
    assert.match(w.text, /in a folder the reader skips/);
  });

  it('pictures that cannot be listed warn once and give no portraits', () => {
    const dir = copy();
    const pics = path.join(dir, '_attachments');
    const deps = { readdir: (p) => { if (p === pics) throw Object.assign(new Error('EIO: share dropped'), { code: 'EIO' }); return fs.readdirSync(p, { withFileTypes: true }); } };
    const idx = buildIndex(dir, { deps });
    assert.strictEqual(idx.portrait('Characters/PCs/Ada Moss.md'), null);
    assert.strictEqual(idx.portrait('Characters/PCs/Ada Moss.md'), null);
    const w = idx.warnings.filter((x) => x.kind === 'unreadable-attachments');
    assert.strictEqual(w.length, 1);
    assert.strictEqual(w[0].note, null);
    assert.match(w[0].text, /EIO: share dropped/);
  });

  it('has() answers by path', () => {
    const idx = buildIndex(copy());
    assert.strictEqual(idx.has('Characters/NPCs/Brother Ash.md'), true);
    assert.strictEqual(idx.has('Characters/NPCs/Brother Ash'), false);
    assert.strictEqual(idx.has(null), false);
    assert.strictEqual(idx.has('constructor'), false);
  });

  it('a link to nowhere says why: several notes, a skipped folder, or none', () => {
    const dir = copy();
    fs.mkdirSync(path.join(dir, '_archive'), { recursive: true });
    fs.writeFileSync(path.join(dir, '_archive', 'Old Ruin.md'), '---\ntype: location\n---\n');
    fs.mkdirSync(path.join(dir, 'Locations', '.trash'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'Locations', '.trash', 'Gone Inn.md'), '---\ntype: location\n---\n');
    const idx = buildIndex(dir);
    assert.strictEqual(idx.isAmbiguous('index'), true);
    assert.strictEqual(idx.isAmbiguous('Brother Ash'), false);
    assert.strictEqual(idx.isAmbiguous('Nobody Here'), false);
    assert.strictEqual(idx.linkProblem('Brother Ash'), null);
    assert.strictEqual(idx.linkProblem('index').kind, 'ambiguous-link');
    assert.match(idx.linkProblem('index').text, /names several notes/);
    assert.strictEqual(idx.linkProblem('Old Ruin').kind, 'excluded-note');
    assert.match(idx.linkProblem('Old Ruin').text, /in a folder the reader skips/);
    assert.strictEqual(idx.linkProblem('Gone Inn').kind, 'excluded-note');
    assert.strictEqual(idx.linkProblem('Nobody Here').kind, 'missing-note');
    assert.strictEqual(idx.linkProblem('Nobody Here').text, '[[Nobody Here]] matches no note in the vault');
  });
  it('a dot folder that cannot be listed while naming skipped notes warns nothing', () => {
    const dir = copy();
    const trash = path.join(dir, 'Locations', '.trash');
    fs.mkdirSync(trash, { recursive: true });
    fs.writeFileSync(path.join(trash, 'Gone Inn.md'), '---\ntype: location\n---\n');
    const deps = { readdir: (p) => { if (p === trash) throw Object.assign(new Error('EACCES: denied'), { code: 'EACCES' }); return fs.readdirSync(p, { withFileTypes: true }); } };
    const idx = buildIndex(dir, { deps });
    const before = idx.warnings.length;
    assert.strictEqual(idx.linkProblem('Gone Inn').kind, 'missing-note');
    assert.strictEqual(idx.warnings.length, before);
    assert.ok(!idx.warnings.some((w) => w.kind === 'unreadable-folder'));
  });
});

// Final review (Critical 1): a title the strip chain hides is the note's real name. The file's name may be that same
// name (`Secret_Regent.md` headed `# Secret Regent` inside a gm-only block), so it is never a fallback then.
describe('the file-name fallback never stands in for a hidden title (final review, Critical 1)', () => {
  const { shownName } = require('../lib/run-sheet/notes');
  const REGENT = 'Characters/NPCs/Secret_Regent.md';
  it('a heading fenced as GM-only keeps the file\'s name back', () => {
    assert.deepStrictEqual(shownName({ type: 'npc' }, '<!-- gm-only -->\n# Secret Regent\n<!-- /gm-only -->\n\nA quiet man.\n', REGENT).named, false);
    assert.deepStrictEqual(shownName({ type: 'npc' }, '<!-- spoiler -->\n# Secret Regent\n<!-- /spoiler -->\n', REGENT).named, false);
    assert.deepStrictEqual(shownName({ type: 'npc' }, '%%\n# Secret Regent\n%%\n', REGENT).named, false);
    assert.deepStrictEqual(shownName({ type: 'npc' }, '> [!gm]\n> # Secret Regent\n', REGENT).named, false);
    assert.deepStrictEqual(shownName({ type: 'npc' }, '<!--# Secret Regent -->\n\nA quiet man.\n', REGENT).named, false);
  });
  it('a sheet heading the strip chain removed keeps the name back; a visible one still lets it fall back (CodeRabbit, #1040)', () => {
    assert.strictEqual(shownName({ type: 'npc' }, '<!-- gm-only -->\n# Character Sheet: Secret Regent\n<!-- /gm-only -->\n\nA quiet man.\n', REGENT).named, false);
    assert.strictEqual(shownName({ type: 'npc' }, '# Character Sheet: Secret Regent\n\nA quiet man.\n', REGENT).named, true);
  });
  // round 2: a title on the same line as inline GM-only markers (Codex reproduced the file name falling back)
  it('a heading on one line with inline hidden markers keeps the file\'s name back', () => {
    for (const b of ['<!-- gm-only --># Secret Regent<!-- /gm-only -->\n', '<div><!-- gm-only --># Secret Regent<!-- /gm-only --></div>\n',
      '%%# Secret Regent%%\n', '<!-- gm-only --> # Secret Regent <!-- /gm-only -->\n', '<!-- spoiler -->#\tSecret Regent<!-- /spoiler -->\n']) {
      assert.strictEqual(shownName({ type: 'npc' }, b, REGENT).named, false, JSON.stringify(b));
    }
  });
  // round 3, the structural rule: any H1-like text anywhere in the raw note holds the file's name back
  it('any H1-like text anywhere keeps the file\'s name back; a ## section or a marker with no H1 does not', () => {
    const hidden = [
      '<!--\ngm-only\n--># Secret Regent\n<!-- /gm-only -->\n', // Codex: after a multi-line marker's closing -->
      '<!-- # Secret Regent -->\n', // Codex: a one-line comment
      '%%\n# Secret Regent\n%%\n', '%% # Secret Regent %%\n', // %% comments
      '```md\n# Secret Regent\n```\n', // a code fence
      '<!-- spoiler -->\n# Secret Regent\n<!-- /spoiler -->\n',
    ];
    for (const b of hidden) assert.strictEqual(shownName({ type: 'npc' }, b, REGENT).named, false, JSON.stringify(b));
    const plain = ['## Background\n\nA quiet man.\n', '### Notes\n', '<!-- gm-only -->\nHe lies.\n<!-- /gm-only -->\n## Background\n',
      '<!-- UNVERIFIED: a pistol -->\n> [!info] Keeper Only\n> stats\n', 'Room #3 and issue#4.\n'];
    for (const b of plain) assert.deepStrictEqual(shownName({ type: 'pc' }, b, 'Characters/PCs/Six.md'), { name: 'Six', named: true }, JSON.stringify(b));
  });
  it('a note with no heading at all still goes up by its file\'s name; a public heading wins', () => {
    assert.deepStrictEqual(shownName({ type: 'pc' }, '## Current Status\n\nWell.\n', 'Characters/PCs/Six.md'), { name: 'Six', named: true });
    assert.deepStrictEqual(shownName({ type: 'npc' }, '# The Ferryman\n<!-- gm-only -->\n# Secret Regent\n<!-- /gm-only -->\n', REGENT), { name: 'The Ferryman', named: true });
  });
});

// #981: a note's name on the players' screen is a heading the player site publishes: a stub page's cut, the vault's
// hidden sections and the gm_aliases rewrite all apply, so a heading the site withholds never names a person.
describe('a heading the player site withholds names no one (#981)', () => {
  const vault = (notes, settings = {}) => {
    const dir = mkTmp('rs981-');
    writeSettings(dir, { 'vault.system': 'dnd5e', ...settings });
    for (const [rel, text] of Object.entries(notes)) {
      fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
      fs.writeFileSync(path.join(dir, rel), text);
    }
    return buildIndex(dir);
  };
  const npc = (fm, body) => `---\ntype: npc\n${fm}---\n${body}`;
  const P = 'Characters/NPCs/Ferryman.md';

  it('a stub page keeps only its included sections: the heading before them names no one', () => {
    const idx = vault({ [P]: npc('publish: stub\npublish_include_sections: [Public]\n', '# Count Varga\n\n## Public\nA ferryman.\n') });
    assert.strictEqual(idx.ownName(P), '');
    // the GM keeps the true name (#981 review); only the players' side is filtered
    assert.strictEqual(idx.nameOf(P), 'Count Varga');
    assert.strictEqual(readCast(idx).find((c) => c.note === P).name, 'Count Varga');
    assert.strictEqual(readCast(idx).find((c) => c.note === P).named, false);
  });

  it('a heading in a section the vault hides names no one', () => {
    const idx = vault({ [P]: npc('', '# Count Varga\nThe ferryman is the count.\n') }, { 'player_site.hide.sections': ['Count Varga'] });
    assert.strictEqual(idx.ownName(P), '');
  });

  it('a gm_aliases label on a heading link shows as the site rewrites it', () => {
    const idx = vault({ [P]: npc('gm_aliases: [Count Varga]\n', '# [[Ferryman|Count Varga]]\n') });
    assert.strictEqual(idx.ownName(P), 'Ferryman');
  });

  it('the reverse cases: a plain heading, a stub heading in an included section, a public label', () => {
    const idx = vault({
      'Characters/NPCs/Plain.md': npc('', '# Marcus Hale\nA clerk.\n'),
      'Characters/NPCs/Stub.md': npc('publish: stub\npublish_include_sections: [Public]\n', '## Public\n\n# Old Tom\nA ferryman.\n'),
      'Characters/NPCs/Stub2.md': npc('publish: stub\npublish_include_sections: [Old Tom]\n', '# Old Tom\nA ferryman.\n'),
      [P]: npc('gm_aliases: [Count Varga]\n', '# [[Ferryman|The Old Ferryman]]\n'),
      'Characters/NPCs/Linked.md': npc('', '# [[Count Varga]]\n'),
    });
    assert.strictEqual(idx.ownName('Characters/NPCs/Plain.md'), 'Marcus Hale');
    assert.strictEqual(idx.ownName('Characters/NPCs/Stub2.md'), 'Old Tom');
    assert.strictEqual(idx.ownName(P), 'The Old Ferryman');
    // an unlabelled link by a gm_aliases name prints the owner's name on the site
    assert.strictEqual(idx.ownName('Characters/NPCs/Linked.md'), 'Ferryman');
  });

  it('settings that cannot be read: no heading names anyone (its name: still does)', () => {
    const dir = mkTmp('rs981-');
    fs.mkdirSync(path.join(dir, '_meta'), { recursive: true });
    fs.writeFileSync(path.join(dir, '_meta', 'vault-config.yaml'), 'player_site: [\n');
    fs.mkdirSync(path.join(dir, 'Characters'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'Characters', 'A.md'), npc('', '# Marcus Hale\n'));
    fs.writeFileSync(path.join(dir, 'Characters', 'B.md'), npc('name: Bob\n', '# Marcus Hale\n'));
    const idx = buildIndex(dir);
    assert.strictEqual(idx.ownName('Characters/A.md'), '');
    assert.strictEqual(idx.ownName('Characters/B.md'), 'Bob');
  });
});
