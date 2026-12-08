const { describe, it } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const { scanVaultReport, warnScanReport } = require('../lib/scanner');
const { runManifest } = require('../lib/manifest-cli');
const { markNeverPublish } = require('../lib/never-publish');

const { writeSiteConfig } = require('./helpers/vault-files');
const FOLDER_MAP = { Sessions: 'sessions', 'Characters/NPCs': 'characters/npcs' };

// A vault with one of each kind of note, and a site config pointing at it.
function setup(files) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'never-publish-'));
  const vault = path.join(dir, 'vault');
  for (const [rel, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(vault, rel)), { recursive: true });
    fs.writeFileSync(path.join(vault, rel), text);
  }
  const configPath = path.join(dir, 'vault.config.json');
  writeSiteConfig(configPath, {
    siteTitle: 'T', vaultPath: vault, outputDir: './docs', excludeDirs: ['_meta'], folderMap: FOLDER_MAP,
  });
  return { dir, vault, configPath };
}

function run(configPath, extra) {
  const out = [];
  const promise = runManifest({ verb: 'never-publish', configPath, ...extra }, { out: (l) => out.push(String(l)) });
  return promise.then((rc) => ({ rc, text: out.join('\n'), out }));
}

const FILES = {
  'Sessions/Play notes.md': 'raw notes\n',
  'Sessions/Plan.md': '---\nstatus: draft\n---\nplan body\n',
  'Sessions/Marked.md': '---\npublish: false\n---\nalready\n',
  'Characters/NPCs/Bob.md': '---\ntype: npc\n---\nBob\n',
  'AGENTS.md': 'agent notes\n',
};

describe('scanner: the vault agent files at the root', () => {
  const block = '<!-- BEGIN gm-apprentice (managed by the plugin; edits here are replaced) -->\n- a line\n<!-- END gm-apprentice -->\n';
  const files = () => ({ ...FILES, 'CLAUDE.md': block, 'AGENTS.md': `agent notes\n\n${block}`, 'Notes/CLAUDE.md': 'a note of that name\n' });

  it('skips a root CLAUDE.md or AGENTS.md silently: no page, not untyped, no warning; a nested one is still a note', () => {
    const { vault } = setup(files());
    const report = scanVaultReport({ vaultPath: vault, excludeDirs: ['_meta'], folderMap: FOLDER_MAP });
    const sources = report.pages.map((p) => JSON.stringify(p));
    assert.ok(sources.every((s) => !/CLAUDE\.md|AGENTS\.md/.test(s)), sources.join('\n'));
    assert.ok(report.untyped.includes('Notes/CLAUDE.md'), report.untyped.join(', '));
    assert.ok(!report.untyped.some((rel) => !rel.includes('/') && /^(claude|agents)\.md$/i.test(rel)), report.untyped.join(', '));
    const warned = [];
    const real = console.warn;
    const realLog = console.log;
    console.warn = (m) => warned.push(String(m));
    console.log = () => {};
    try { warnScanReport(report); } finally { console.warn = real; console.log = realLog; }
    assert.ok(warned.every((w) => !/(^|[^/])(CLAUDE|AGENTS)\.md/.test(w)), warned.join('\n'));
    assert.match(warned.join('\n'), /skipped 3 file\(s\)/);   // the two working notes and Notes\/CLAUDE.md
  });

  it('is root-only and case-blind', () => {
    const { isAgentFile } = require('../lib/agent-files');
    assert.ok(isAgentFile('CLAUDE.md'));
    assert.ok(isAgentFile('claude.md'));
    assert.ok(isAgentFile('Agents.MD'));
    assert.ok(!isAgentFile('Notes/CLAUDE.md'));
    assert.ok(!isAgentFile('README.md'));
  });

  it('never marks one, even when named', async () => {
    const { vault, configPath } = setup(files());
    const r = await run(configPath, { paths: ['AGENTS.md', 'CLAUDE.md'], write: true });
    assert.match(r.text, /marked 0 note/);
    assert.strictEqual(fs.readFileSync(path.join(vault, 'AGENTS.md'), 'utf8'), `agent notes\n\n${block}`);
    assert.strictEqual(fs.readFileSync(path.join(vault, 'CLAUDE.md'), 'utf8'), block);
  });
});

describe('scanner: publish: false on a note with no type', () => {
  it('counts it apart from the untyped files and does not warn about it', () => {
    const { vault } = setup(FILES);
    const report = scanVaultReport({ vaultPath: vault, excludeDirs: ['_meta'], folderMap: FOLDER_MAP });
    assert.deepStrictEqual(report.neverPublish, ['Sessions/Marked.md']);
    assert.ok(!report.untyped.includes('Sessions/Marked.md'));
    const warned = [];
    const real = console.warn;
    console.warn = (m) => warned.push(m);
    const logged = [];
    const realLog = console.log;
    console.log = (m) => logged.push(m);
    try { warnScanReport(report); } finally { console.warn = real; console.log = realLog; }
    assert.ok(warned.every((w) => !w.includes('Marked.md')), warned.join('\n'));
    assert.match(warned.join('\n'), /skipped 2 file\(s\)/);   // the root AGENTS.md is not a note
    assert.match(warned.join('\n'), /publish: false/);
    assert.match(logged.join('\n'), /1 note\(s\) with no `type:` marked publish: false/);
  });
});

describe('markNeverPublish', () => {
  it('gives a note with no frontmatter a one-line block and leaves the body alone', () => {
    assert.strictEqual(markNeverPublish('body\n').text, '---\npublish: false\nkeep_hidden: true\n---\nbody\n');
  });
  it('adds the line to existing frontmatter and keeps CRLF line endings', () => {
    assert.strictEqual(markNeverPublish('---\r\nstatus: draft\r\n---\r\nbody\r\n').text,
      '---\r\npublish: false\r\nkeep_hidden: true\r\nstatus: draft\r\n---\r\nbody\r\n');
  });
  it('treats an unclosed --- as a rule line, not frontmatter', () => {
    assert.strictEqual(markNeverPublish('---\nbody\n').text, '---\npublish: false\nkeep_hidden: true\n---\n---\nbody\n');
  });
  it('pins a note that has prep\'s publish: false and no keep_hidden, and adds publish: false to a pin that lacks it', () => {
    assert.strictEqual(markNeverPublish('---\npublish: false\nstatus: draft\n---\nx\n').text,
      '---\nkeep_hidden: true\npublish: false\nstatus: draft\n---\nx\n');
    assert.strictEqual(markNeverPublish('---\nkeep_hidden: true\nstatus: draft\n---\nx\n').text,
      '---\npublish: false\nkeep_hidden: true\nstatus: draft\n---\nx\n');
    assert.deepStrictEqual(markNeverPublish('---\npublish: false\nkeep_hidden: true\n---\n'), { skip: 'already marked' });
  });
  it('says so when the note is marked already, and leaves a different publish: line to the GM', () => {
    assert.deepStrictEqual(markNeverPublish('---\npublish: false\nkeep_hidden: true\n---\n'), { skip: 'already marked' });
    assert.match(markNeverPublish('---\npublish: stub\n---\n').skip, /by hand/);
  });
  it('reads a quoted "publish": key as the same key, and refuses frontmatter it cannot add a line to', () => {
    assert.deepStrictEqual(markNeverPublish('---\n"publish": false\n"keep_hidden": true\n---\n'), { skip: 'already marked' });
    assert.match(markNeverPublish("---\n'publish': stub\n---\n").skip, /by hand/);
    assert.match(markNeverPublish('---\n{status: draft, title: Plan}\n---\nbody\n').skip, /one field to a line[^]*by hand/);
    assert.match(markNeverPublish('---\nstatus: [draft\n---\nbody\n').skip, /cannot be read/);
  });
});

describe('manifest never-publish', () => {
  it('previews --untyped and writes nothing', async () => {
    const { vault, configPath } = setup(FILES);
    const r = await run(configPath, { untyped: true });
    assert.strictEqual(r.rc, 0);
    assert.match(r.text, /would mark 2 note/);
    assert.match(r.text, /Sessions\/Play notes\.md/);
    assert.match(r.text, /Sessions\/Plan\.md/);
    assert.doesNotMatch(r.text, /AGENTS\.md/);
    assert.match(r.text, /Run again with --write/);
    assert.strictEqual(fs.readFileSync(path.join(vault, 'Sessions/Play notes.md'), 'utf8'), 'raw notes\n');
  });

  it('--write marks them, then the scan counts them instead of warning', async () => {
    const { vault, configPath } = setup(FILES);
    const r = await run(configPath, { untyped: true, write: true });
    assert.match(r.text, /marked 2 note/);
    assert.strictEqual(fs.readFileSync(path.join(vault, 'Sessions/Play notes.md'), 'utf8'), '---\npublish: false\nkeep_hidden: true\n---\nraw notes\n');
    assert.strictEqual(fs.readFileSync(path.join(vault, 'Sessions/Plan.md'), 'utf8'), '---\npublish: false\nkeep_hidden: true\nstatus: draft\n---\nplan body\n');
    assert.strictEqual(fs.readFileSync(path.join(vault, 'AGENTS.md'), 'utf8'), 'agent notes\n');
    const report = scanVaultReport({ vaultPath: vault, excludeDirs: ['_meta'], folderMap: FOLDER_MAP });
    assert.deepStrictEqual(report.untyped, []);
    assert.strictEqual(report.neverPublish.length, 3);
    const again = await run(configPath, { untyped: true, write: true });
    assert.match(again.text, /marked 0 note/);
  });

  it('never touches a note that publishes, and refuses a path that is not in the vault', async () => {
    const { vault, configPath } = setup(FILES);
    const r = await run(configPath, { paths: ['Characters/NPCs/Bob.md'], write: true });
    assert.match(r.text, /marked 0 note/);
    assert.match(r.text, /Bob\.md — it publishes now/);
    assert.strictEqual(fs.readFileSync(path.join(vault, 'Characters/NPCs/Bob.md'), 'utf8'), FILES['Characters/NPCs/Bob.md']);
    const bad = await run(configPath, { paths: ['Sessions/Nope.md', 'Sessions/Plan.md'], write: true });
    assert.strictEqual(bad.rc, 1);
    assert.match(bad.text, /no such file in the vault: Sessions\/Nope\.md/);
    assert.strictEqual(fs.readFileSync(path.join(vault, 'Sessions/Plan.md'), 'utf8'), FILES['Sessions/Plan.md']);
  });

  it('reads a --path as the vault spells it, so a note that publishes is never marked whatever the case typed', async () => {
    const { vault, configPath } = setup(FILES);
    // On a case-sensitive disk (Linux) the lower-case paths name no file, so nothing is marked at all.
    const caseBlind = fs.existsSync(path.join(vault, 'sessions/plan.md'));
    const r = await run(configPath, { paths: ['characters/npcs/bob.md', 'sessions/plan.md'], write: true });
    if (caseBlind) {
      assert.strictEqual(r.rc, 0, r.text);
      assert.match(r.text, /Characters\/NPCs\/Bob\.md — it publishes now/);
      assert.match(r.text, /marked 1 note[^]*Sessions\/Plan\.md/);
    } else {
      assert.strictEqual(r.rc, 1, r.text);
      assert.match(r.text, /no such file in the vault: characters\/npcs\/bob\.md/);
      assert.match(r.text, /Nothing was written/);
      assert.strictEqual(fs.readFileSync(path.join(vault, 'Sessions/Plan.md'), 'utf8'), FILES['Sessions/Plan.md']);
    }
    assert.strictEqual(fs.readFileSync(path.join(vault, 'Characters/NPCs/Bob.md'), 'utf8'), FILES['Characters/NPCs/Bob.md']);
  });

  it('leaves alone a note the site does not read, which has no verdict', async () => {
    const { vault, configPath } = setup({ ...FILES, '_meta/Scratch.md': 'scratch\n' });
    const r = await run(configPath, { paths: ['_meta/Scratch.md'], write: true });
    assert.match(r.text, /marked 0 note/);
    assert.match(r.text, /_meta\/Scratch\.md — the site does not read it/);
    assert.strictEqual(fs.readFileSync(path.join(vault, '_meta/Scratch.md'), 'utf8'), 'scratch\n');
  });

  it('asks for --path or --untyped', async () => {
    const { configPath } = setup(FILES);
    const r = await run(configPath, {});
    assert.strictEqual(r.rc, 1);
    assert.match(r.text, /--path/);
  });

  it('a note with a keep_hidden line of its own is left for the GM', () => {
    assert.deepStrictEqual(markNeverPublish('---\nkeep_hidden: false\n---\nx\n'),
      { skip: 'it has a keep_hidden: line already; change it by hand' });
  });

  it('explain-style verdict for a marked note is publish: false, not no type', async () => {
    const { surveyVault } = require('../lib/manifest-cli');
    const { vault, configPath } = setup(FILES);
    const survey = surveyVault({ configPath }, {});
    assert.strictEqual(survey.verdicts.get('Sessions/Marked.md').code, 'PUBLISH_FALSE');
    assert.strictEqual(survey.verdicts.get('Sessions/Plan.md').code, 'NO_TYPE');
    assert.ok(vault);
  });
});

describe('gm-publish manifest never-publish (the command line)', () => {
  it('is a known command with its own flags', () => {
    const { spawnSync } = require('child_process');
    const { vault, configPath } = setup(FILES);
    const bin = path.join(__dirname, '..', 'bin', 'gm-publish.js');
    const r = spawnSync(process.execPath, [bin, 'manifest', 'never-publish', '--path', 'Sessions/Plan.md', '--write', '--config', configPath], { encoding: 'utf8' });
    assert.strictEqual(r.status, 0, r.stderr + r.stdout);
    assert.match(r.stdout, /marked 1 note/);
    assert.match(fs.readFileSync(path.join(vault, 'Sessions/Plan.md'), 'utf8'), /^---\npublish: false\n/);
  });
});

describe('the update record never publishes', () => {
  it('_meta/update-record.json is in an always-excluded folder and the scan never reads it as a page', () => {
    const { alwaysExcludedSegment } = require('../lib/publish-decision');
    assert.strictEqual(alwaysExcludedSegment('_meta/update-record.json'), '_meta');
    const { vault } = setup({ ...FILES, '_meta/update-record.json': '{\n  "templates": {}\n}\n', '_meta/Other.md': 'x\n' });
    // Even a site whose config hides no folder at all.
    const report = scanVaultReport({ vaultPath: vault, excludeDirs: [], folderMap: FOLDER_MAP });
    const named = JSON.stringify(report);
    assert.ok(named.includes('Other'), 'control: the scan names a note it reads in _meta');
    assert.ok(!named.includes('update-record'), named);
  });
});
