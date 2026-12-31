const { describe, it } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const { execFile } = require('child_process');
const { promisify } = require('util');

const { runExplain, runExplainAll } = require('../lib/explain-cli');
const { writePublishList } = require('./helpers/publish-list');
const { writeSettings, mergeSettings, writeSiteConfig } = require('./helpers/vault-files');
const CLI = path.join(__dirname, '..', 'bin', 'gm-publish.js');

function write(root, rel, body) {
  const full = path.join(root, rel);
  fs.mkdirSync(path.dirname(full), { recursive: true });
  fs.writeFileSync(full, body);
}

function makeVault() {
  const vault = fs.mkdtempSync(path.join(os.tmpdir(), 'explain-vault-'));
  write(vault, 'Sessions/Session_07.md', [
    '---', 'type: session', 'session_number: 7', 'status: played', '---', '',
    '## Narrative Recap', '', 'The team reached the docks.', '',
    '<!-- gm-only -->', 'The dockmaster is the informant.', '<!-- /gm-only -->', '',
    '## GM Notes', '', 'Escalate next week.', '',
    '## Reconciliation Context', '', 'Carried forward.', '',
  ].join('\n'));
  write(vault, 'Sessions/Session_08.md', '---\ntype: session\nsession_number: 8\nstatus: prepped\n---\n\n## Prep\n\nAmbush.\n');
  writeSettings(vault, { 'player_site.title': 'T' });
  return vault;
}

function siteFor(vaultPath) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'explain-site-'));
  const configPath = path.join(dir, 'vault.config.json');
  writeSiteConfig(configPath, {
    vaultPath,
    outputDir: './docs',
    excludeDirs: ['_meta', '_Templates'],
    folderMap: { Sessions: 'sessions' },
  }, 2);
  return configPath;
}

// The committed `story` fixture carries Adrien.md (type: pc) alongside
// Adrien_Story.md (type: character-story) — the pairing the scanner folds together.
function siteForFixtureStory() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'explain-story-'));
  const configPath = path.join(dir, 'vault.config.json');
  writeSiteConfig(configPath, {
    siteTitle: 'Story Fixture',
    vaultPath: path.join(__dirname, 'fixtures', 'story'),
    outputDir: './docs',
    excludeDirs: ['_meta', '_Templates'],
    folderMap: { 'Characters/PCs': 'characters/pcs', Locations: 'locations', Chapters: 'chapters' },
  }, 2);
  return configPath;
}

// Runs fn with console.warn captured, so a test that uses faulty settings on purpose prints nothing.
async function quietly(fn) {
  const saved = console.warn;
  const warnings = [];
  console.warn = (...a) => warnings.push(a.join(' '));
  try { return { result: await fn(), warnings }; } finally { console.warn = saved; }
}

function capture() {
  const out = [];
  return { out, deps: { out: (line) => out.push(String(line)) }, text: () => out.join('\n') };
}

describe('explain', () => {
  // --shown: what the site holds of the note, read off the page the build makes of it.
  const hiddenNote = [
    '---', 'type: npc', 'occupation: Ferryman', 'nationality: Quay-born', 'secrets: he is the informant',
    'gm_aliases: [Old Smuggler]', 'aliases: [Vesper, Old Smuggler]', 'publish_exclude_fields: [occupation]',
    'private_memo: never printed anywhere',
    'relationships:', '  - target: "[[Mara]]"', '    type: knows',
    '  - target: "[[The Cult]]"', '    type: serves', '    gm_only: true', '---', '',
    '## Overview', '', 'A ferryman on the quay.', '',
    '%% a private aside %%', '',
    '## GM Notes', '', 'He runs the ferry for the cult.', '',
    '## Statistics', '', 'STR 50', '',
  ].join('\n');
  const npcSite = (vault) => {
    const configPath = siteFor(vault);
    mergeSettings(JSON.parse(fs.readFileSync(configPath, 'utf8')).vaultPath, { 'player_site.folder_map.People': 'people' });
    return configPath;
  };

  it('--shown prints the page as the build makes it: what it prints is there, what it does not is not', async () => {
    const vault = makeVault();
    write(vault, 'People/Vesper.md', hiddenNote);
    const c = capture();
    const rc = await runExplain({ configPath: npcSite(vault), target: 'People/Vesper.md', shown: true }, c.deps);
    assert.strictEqual(rc, 0);
    const text = c.text();
    assert.match(text, /^ {2}VERDICT: publishes at /m);
    assert.match(text, /^ {2}what the site holds of this note, read off the page as the build makes it:$/m);
    const view = text.slice(text.indexOf('what the site holds'));
    const page = view.slice(view.indexOf('its page:'), view.indexOf('its link-preview card:'));
    assert.match(page, /^ {4}A ferryman on the quay\.$/m);
    // An H2 after GM Notes ends the hidden section: the page shows it, so a split that
    // left one behind is seen before the note publishes.
    assert.match(page, /^ {4}Statistics$/m);
    assert.match(page, /STR 50/);
    // A header field the page prints, and a relationship it lists, are on the page.
    assert.match(page, /Quay-born/);
    assert.match(page, /Mara/);
    for (const gone of ['cult', 'Ferryman', 'informant', 'Old Smuggler', 'private aside', 'publish_exclude_fields', 'never printed', 'private_memo']) {
      assert.ok(!view.includes(gone), `${gone} is in the view:\n${view}`);
    }
    // The search finds the note by its public alias, which the page does not print.
    assert.match(view, /what the search finds it by[^\n]*\n {4}title: Vesper\n(?: {4}subtitle: [^\n]*\n)? {4}aliases: Vesper\n/);
    assert.match(view, /Nothing else of this note's body and fields is on the site\. Other pages that link the note still print its name\./);
    fs.rmSync(vault, { recursive: true, force: true });
  });

  // #476: --shown lists the Connections the page prints, from the page's own data. A name with no note at all prints as
  // plain text; a tie to a note that exists but has no page is left off the page, so it is not listed either.
  it('--shown lists the Connections: a name with no note is there as plain text, a tie to an unpublished note is not', async () => {
    const vault = makeVault();
    write(vault, 'People/Vesper.md', [
      '---', 'type: npc', 'relationships:',
      '  - target: "[[Red_Name]]"', '    type: knows', '    description: Seen at the quay.',
      '  - target: "[[Keeper_Only]]"', '    type: participated_in', '    description: Used as a door only.', '---', '',
      '## Overview', '', 'A ferryman.', '',
    ].join('\n'));
    write(vault, 'People/Keeper_Only.md', '---\ntype: npc\npublish: false\n---\n\n## Overview\n\nSecret.\n');
    const c = capture();
    const rc = await runExplain({ configPath: npcSite(vault), target: 'People/Vesper.md', shown: true }, c.deps);
    assert.strictEqual(rc, 0);
    const text = c.text();
    const view = text.slice(text.indexOf('its Connections'));
    assert.match(view, /^ {4}.*Red Name \(no page\) — Seen at the quay\.$/m);
    assert.doesNotMatch(text, /Keeper Only|Keeper_Only|Used as a door/);
    fs.rmSync(vault, { recursive: true, force: true });
  });

  it('--shown --json adds shown: { from, page, story, card, search }, and plain --json has no such key', async () => {
    const vault = makeVault();
    write(vault, 'People/Vesper.md', hiddenNote);
    const configPath = npcSite(vault);
    const c = capture();
    await runExplain({ configPath, target: 'People/Vesper.md', shown: true, json: true }, c.deps);
    const { shown } = JSON.parse(c.out.join(''));
    assert.strictEqual(shown.from, 'page');
    assert.ok(shown.page.includes('A ferryman on the quay.') && !shown.page.includes('cult'), shown.page);
    assert.strictEqual(shown.story, null);
    assert.strictEqual(shown.card.t, 'Vesper');
    assert.deepStrictEqual(shown.search.aliases, ['Vesper']);
    assert.ok(shown.search.body.trim().startsWith('## Overview') && !shown.search.body.includes('cult'));
    const plain = capture();
    await runExplain({ configPath, target: 'People/Vesper.md', json: true }, plain.deps);
    assert.ok(!('shown' in JSON.parse(plain.out.join(''))));
    fs.rmSync(vault, { recursive: true, force: true });
  });

  it('--shown names the image files that publish with the page: the portrait and an embed', async () => {
    const vault = makeVault();
    write(vault, 'People/Vesper.md', '---\ntype: npc\nportrait: vesper.png\n---\n\nA ferryman.\n\n![[quay map.png]]\n');
    write(vault, '_attachments/vesper.png', 'x');
    write(vault, '_attachments/quay map.png', 'x');
    write(vault, '_attachments/unused.png', 'x');
    const configPath = npcSite(vault);
    const c = capture();
    await runExplain({ configPath, target: 'People/Vesper.md', shown: true, json: true }, c.deps);
    assert.deepStrictEqual(JSON.parse(c.out.join('')).shown.images, ['images/quay map.png', 'images/vesper.png']);
    const human = capture();
    await runExplain({ configPath, target: 'People/Vesper.md', shown: true }, human.deps);
    assert.match(human.text(), /^ {2}image files that publish with it:\n {4}images\/quay map\.png\n {4}images\/vesper\.png$/m);
    fs.rmSync(vault, { recursive: true, force: true });
  });

  it('--shown builds a note the manifest withholds as if it published, and writes nothing', async () => {
    const vault = makeVault();
    write(vault, 'People/Vesper.md', hiddenNote);
    write(vault, 'People/Mara.md', '---\ntype: npc\n---\n\nShe met [[Vesper]].\n');
    writePublishList(vault, { publishing: ['People/Mara.md'], excluded: ['People/Vesper.md'] });
    const configPath = npcSite(vault);
    const c = capture();
    await runExplain({ configPath, target: 'People/Vesper.md', shown: true }, c.deps);
    assert.match(c.text(), /VERDICT: does not publish/);
    assert.match(c.text(), /what the site holds of this note, if it published, read off the page as the build makes it:/);
    assert.match(c.text(), /^ {4}A ferryman on the quay\.$/m);
    assert.ok(!c.text().includes('cult'));
    assert.ok(!fs.existsSync(path.join(path.dirname(configPath), 'docs')), 'the in-memory build wrote a site');
    fs.rmSync(vault, { recursive: true, force: true });
  });

  it('--shown on a session index whose Wrap-Up is published shows the recap its page prints, not its withheld body', async () => {
    const vault = makeVault();
    write(vault, 'Sessions/Session_09.md', '---\ntype: session\nsession_number: 9\nstatus: reviewed\ndocuments:\n  wrap_up: "[[Session_09_Wrap_Up]]"\n---\n\n## Prep\n\nPrep only words.\n');
    write(vault, 'Sessions/Session_09_Wrap_Up.md', '---\ntype: session_wrap\nsession: "[[Session_09]]"\ncanon_status: AUTHORITATIVE\n---\n\n## Narrative Recap\n\nThe recap as played.\n');
    writeSettings(vault, { 'player_site.title': 'T' });
    const c = capture();
    await runExplain({ configPath: siteFor(vault), target: 'Sessions/Session_09.md', shown: true, json: true }, c.deps);
    const { shown, bodyWithheld } = JSON.parse(c.out.join(''));
    assert.strictEqual(bodyWithheld, true);
    assert.ok(shown.page.includes('The recap as played.'), shown.page);
    assert.ok(!shown.page.includes('Prep only words'), shown.page);
    fs.rmSync(vault, { recursive: true, force: true });
  });

  it('--shown shows a PC\'s story page with it, and a story file asked about alone shows the story page', async () => {
    const configPath = siteForFixtureStory();
    const c = capture();
    await runExplain({ configPath, target: 'Characters/PCs/Adrien.md', shown: true, json: true }, c.deps);
    const pc = JSON.parse(c.out.join('')).shown;
    assert.strictEqual(pc.from, 'page');
    assert.ok(pc.page && pc.story, JSON.stringify(Object.keys(pc)));
    const s = capture();
    await runExplain({ configPath, target: 'Characters/PCs/Adrien_Story.md', shown: true, json: true }, s.deps);
    const story = JSON.parse(s.out.join('')).shown;
    assert.strictEqual(story.page, null);
    assert.strictEqual(story.story, pc.story);
  });

  it('--shown answers for a note the build makes no page of, and shows nothing of a publish: false note', async () => {
    const vault = makeVault();
    write(vault, 'Elsewhere/Loose.md', '---\nname: Loose\n---\n\nOpen words.\n\n## GM Notes\n\nHidden words.\n');
    write(vault, 'Sessions/Off.md', '---\ntype: session\nstatus: played\npublish: false\n---\n\nNever shown.\n');
    const c = capture();
    await runExplain({ configPath: siteFor(vault), target: 'Elsewhere/Loose.md', shown: true }, c.deps);
    assert.match(c.text(), /the site can build no page of this note as it stands \([A-Z_]+\), so this is the note after every cut a page gets, if it published:/);
    assert.match(c.text(), /^ {4}name: Loose$/m);
    assert.match(c.text(), /^ {4}Open words\.$/m);
    assert.ok(!c.text().includes('Hidden words'));
    const j = capture();
    await runExplain({ configPath: siteFor(vault), target: 'Elsewhere/Loose.md', shown: true, json: true }, j.deps);
    assert.deepStrictEqual(JSON.parse(j.out.join('')).shown, { from: 'note', frontmatter: { name: 'Loose' }, markdown: 'Open words.' });
    const off = capture();
    await runExplain({ configPath: siteFor(vault), target: 'Sessions/Off.md', shown: true }, off.deps);
    assert.ok(!off.text().includes('Never shown'));
    assert.match(off.text(), /what the site holds of this note: nothing — it is marked publish: false/);
    fs.rmSync(vault, { recursive: true, force: true });
  });

  it('--vault answers for that vault through the site\'s rules, not the one the site file names', async () => {
    const vault = makeVault();
    const other = makeVault();
    write(other, 'Sessions/Session_07.md', '---\ntype: session\nsession_number: 7\nstatus: played\n---\n\n## Narrative Recap\n\nOnly in the other vault.\n');
    const c = capture();
    await runExplain({ configPath: siteFor(vault), vaultPath: other, target: 'Sessions/Session_07.md', shown: true }, c.deps);
    assert.match(c.text(), /Only in the other vault\./);
    assert.ok(!c.text().includes('The team reached the docks'));
    fs.rmSync(vault, { recursive: true, force: true });
    fs.rmSync(other, { recursive: true, force: true });
  });

  it('walks the chain and names the output path for a published page', async () => {
    const vault = makeVault();
    const c = capture();
    const rc = await runExplain({ configPath: siteFor(vault), target: 'Sessions/Session_07.md' }, c.deps);

    assert.strictEqual(rc, 0);
    const text = c.text();
    assert.match(text, /^Sessions\/Session_07\.md$/m);
    assert.match(text, /^ {2}exists: yes$/m);
    assert.match(text, /^ {2}directory: Sessions — mapped to sessions$/m);
    assert.match(text, /^ {2}type: session$/m);
    assert.match(text, /^ {2}publish mode: all$/m);
    assert.match(text, /^ {2}auto-exclude: none$/m);
    assert.match(text, /^ {2}canon status: none \(exclude_drafts off\)$/m);
    assert.match(text, /^ {2}publish list: no publish list$/m);
    assert.match(text, /^ {2}VERDICT: publishes at docs\/sessions\/session-07\.html$/m);
    assert.match(text, /^ {2}sections stripped on publish: GM Notes, Reconciliation Context$/m);
    assert.match(text, /^ {2}gm-only blocks: 1$/m);
    // #276: no Wrap-Up, so the hub body is the session's record and publishes.
    assert.doesNotMatch(text, /^ {2}body: /m);
    fs.rmSync(vault, { recursive: true, force: true });
  });

  it('says a session index body is withheld once a Wrap-Up publishes (#276)', async () => {
    const vault = makeVault();
    write(vault, 'Sessions/Session_07_Wrap_Up.md',
      '---\ntype: session_wrap\nsession: "[[Session_07]]"\n---\n\n## Narrative Recap\n\nDocks.\n');
    const c = capture();
    await runExplain({ configPath: siteFor(vault), target: 'Sessions/Session_07.md' }, c.deps);
    assert.match(c.text(), /^ {2}body: not published — a session index is metadata only/m);
    const j = capture();
    await runExplain({ configPath: siteFor(vault), target: 'Sessions/Session_07.md', json: true }, j.deps);
    assert.strictEqual(JSON.parse(j.out.join('')).bodyPublishes, false);
    fs.rmSync(vault, { recursive: true, force: true });
  });

  it('--json says a session index body publishes when there is no Wrap-Up (#276)', async () => {
    const vault = makeVault();
    const c = capture();
    await runExplain({ configPath: siteFor(vault), target: 'Sessions/Session_07.md', json: true }, c.deps);
    assert.strictEqual(JSON.parse(c.out.join('')).bodyPublishes, true);
    fs.rmSync(vault, { recursive: true, force: true });
  });

  it('names the rule that stopped a prepped session', async () => {
    const vault = makeVault();
    const c = capture();
    const rc = await runExplain({ configPath: siteFor(vault), target: 'Sessions/Session_08.md' }, c.deps);
    assert.strictEqual(rc, 0);
    assert.match(c.text(), /^ {2}auto-exclude: status: prepped$/m);
    assert.match(c.text(), /^ {2}VERDICT: does not publish — status: prepped \(AUTO_EXCLUDED_STATUS\)$/m);
    fs.rmSync(vault, { recursive: true, force: true });
  });

  it('explains a file in _meta as always excluded', async () => {
    const vault = makeVault();
    const c = capture();
    const rc = await runExplain({ configPath: siteFor(vault), target: '_meta/vault-config.yaml' }, c.deps);
    assert.strictEqual(rc, 0);
    assert.match(c.text(), /VERDICT: does not publish — .*\(DIR_ALWAYS_EXCLUDED\)/);
    fs.rmSync(vault, { recursive: true, force: true });
  });

  it('exits 1 on a missing file and suggests the nearest names', async () => {
    const vault = makeVault();
    const c = capture();
    const rc = await runExplain({ configPath: siteFor(vault), target: 'Sessions/Session_7.md' }, c.deps);
    assert.strictEqual(rc, 1);
    assert.match(c.text(), /^no such file in the vault: Sessions\/Session_7\.md$/m);
    assert.match(c.text(), /Sessions\/Session_07\.md/);
    fs.rmSync(vault, { recursive: true, force: true });
  });

  it('reads the manifest section a file sits in', async () => {
    const vault = makeVault();
    writePublishList(vault, { publishing: ['Sessions/Session_07.md'], excluded: ['Sessions/Session_08.md — prep'] });
    const configPath = siteFor(vault);

    const a = capture();
    await runExplain({ configPath, target: 'Sessions/Session_07.md' }, a.deps);
    assert.match(a.text(), /^ {2}publish list: publishing$/m);
    assert.match(a.text(), /VERDICT: publishes at docs\/sessions\/session-07\.html/);

    const b = capture();
    await runExplain({ configPath, target: 'Sessions/Session_08.md' }, b.deps);
    assert.match(b.text(), /^ {2}publish list: excluded$/m);
    fs.rmSync(vault, { recursive: true, force: true });
  });

  it('--json reports prop', async () => {
    const vault = makeVault();
    write(vault, 'Sessions/Letter.md', '---\ntype: prop\nprop_kind: letter\n---\n\nDear reader.\n');
    const configPath = siteFor(vault);
    const c = capture();
    await runExplain({ configPath, target: 'Sessions/Letter.md', json: true }, c.deps);
    assert.strictEqual(JSON.parse(c.out.join('')).prop, true);
    const n = capture();
    await runExplain({ configPath, target: 'Sessions/Session_07.md', json: true }, n.deps);
    assert.strictEqual(JSON.parse(n.out.join('')).prop, false);
    fs.rmSync(vault, { recursive: true, force: true });
  });

  it('--json carries the verdict and the stripped sections', async () => {
    const vault = makeVault();
    const c = capture();
    await runExplain({ configPath: siteFor(vault), target: 'Sessions/Session_07.md', json: true }, c.deps);
    const payload = JSON.parse(c.out.join(''));
    assert.strictEqual(payload.path, 'Sessions/Session_07.md');
    assert.strictEqual(payload.exists, true);
    assert.strictEqual(payload.publishes, true);
    assert.strictEqual(payload.outputPath, 'docs/sessions/session-07.html');
    assert.deepStrictEqual(payload.verdict, {
      bucket: 'publish', code: 'OK', reason: 'no publish list: publishing', outputPath: 'sessions/session-07.html',
    });
    assert.deepStrictEqual(payload.strippedSections, ['GM Notes', 'Reconciliation Context']);
    assert.strictEqual(payload.gmOnlyBlocks, 1);
    fs.rmSync(vault, { recursive: true, force: true });
  });

  it("says a PC's story companion publishes as part of the PC's page", async () => {
    const configPath = siteForFixtureStory();
    const c = capture();
    const rc = await runExplain({ configPath, target: 'Characters/PCs/Adrien_Story.md' }, c.deps);
    assert.strictEqual(rc, 0);
    assert.match(c.text(), /^ {2}VERDICT: publishes as part of docs\/characters\/pcs\/adrien\.html$/m);

    const j = capture();
    await runExplain({ configPath, target: 'Characters/PCs/Adrien_Story.md', json: true }, j.deps);
    const payload = JSON.parse(j.out.join(''));
    assert.strictEqual(payload.verdict.code, 'STORY_COMPANION');
    assert.strictEqual(payload.verdict.reason, "merged into Adrien's page");
    // No page is built at the story file's own path, so the verdict must not name one.
    assert.strictEqual(payload.verdict.outputPath, null);
    assert.strictEqual(payload.mergedInto, 'Adrien');
    assert.strictEqual(payload.outputPath, 'docs/characters/pcs/adrien.html');
  });

  it('needs a path', async () => {
    const vault = makeVault();
    const c = capture();
    assert.strictEqual(await runExplain({ configPath: siteFor(vault) }, c.deps), 1);
    assert.match(c.text(), /explain needs a vault-relative path/);
    fs.rmSync(vault, { recursive: true, force: true });
  });

  // C1 + M6: a file gray-matter cannot parse at all used to fall through decidePage
  // as "no `type:`" (NO_TYPE) — wrong, since there is no frontmatter to have read a
  // type from — and explain's own re-read for "sections stripped"/"gm-only blocks"
  // silently swallowed the same error, reporting "none"/"0" as if the file were clean.
  const MALFORMED = `---\ntype: npc\nname: "Unterminated\n---\n\nBody.\n`;

  function siteForMalformed() {
    const vault = fs.mkdtempSync(path.join(os.tmpdir(), 'explain-malformed-'));
    write(vault, 'Characters/NPCs/Bram.md', MALFORMED);
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'explain-malformed-site-'));
    const configPath = path.join(dir, 'vault.config.json');
    writeSiteConfig(configPath, {
      siteTitle: 'Malformed Test',
      vaultPath: vault,
      outputDir: './docs',
      excludeDirs: ['_meta', '_Templates'],
      folderMap: { 'Characters/NPCs': 'characters/npcs' },
    }, 2);
    return { vault, dir, configPath };
  }

  it('says a root CLAUDE.md is the vault agent\'s instructions, not a note with no type', async () => {
    const vault = makeVault();
    write(vault, 'CLAUDE.md', 'agent instructions\n');
    const c = capture();
    assert.strictEqual(await runExplain({ configPath: siteFor(vault), target: 'CLAUDE.md' }, c.deps), 0);
    assert.doesNotMatch(c.text(), /NO_TYPE/);
    assert.match(c.text(), /AGENT_FILE/);
    fs.rmSync(vault, { recursive: true, force: true });
  });

  it('says the frontmatter could not be parsed, not NO_TYPE, for an unparseable file', async () => {
    const { vault, dir, configPath } = siteForMalformed();
    const c = capture();
    const rc = await runExplain({ configPath, target: 'Characters/NPCs/Bram.md' }, c.deps);
    assert.strictEqual(rc, 0);
    const text = c.text();
    assert.doesNotMatch(text, /NO_TYPE/);
    assert.match(text, /frontmatter: could not be parsed — [\s\S]*double quoted scalar/);
    assert.match(text, /VERDICT: does not publish — frontmatter could not be parsed[\s\S]*\(FILE_UNPARSEABLE\)/);
    assert.match(text, /sections stripped on publish: unknown — frontmatter could not be parsed/);
    assert.match(text, /gm-only blocks: unknown/);
    fs.rmSync(vault, { recursive: true, force: true });
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it('--json carries the same FILE_UNPARSEABLE verdict and null stripped/gm-only fields', async () => {
    const { vault, dir, configPath } = siteForMalformed();
    const j = capture();
    await runExplain({ configPath, target: 'Characters/NPCs/Bram.md', json: true }, j.deps);
    const payload = JSON.parse(j.out.join(''));
    assert.strictEqual(payload.verdict.code, 'FILE_UNPARSEABLE');
    assert.match(payload.frontmatterError, /double quoted scalar/);
    assert.strictEqual(payload.strippedSections, null);
    assert.strictEqual(payload.gmOnlyBlocks, null);
    fs.rmSync(vault, { recursive: true, force: true });
    fs.rmSync(dir, { recursive: true, force: true });
  });

  // M2: a directory this vault's own config excludes is not the same thing as a
  // directory ALWAYS_EXCLUDE_DIRS names on every site — the reason text already
  // said "listed in excludeDirs", but the code lied and called it DIR_ALWAYS_EXCLUDED.
  it('names a config-only excludeDirs hit DIR_CONFIG_EXCLUDED, not DIR_ALWAYS_EXCLUDED', async () => {
    const vault = fs.mkdtempSync(path.join(os.tmpdir(), 'explain-config-excluded-'));
    write(vault, 'Drafts/Idea.md', '---\ntype: npc\n---\n\nA half-formed idea.\n');
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'explain-config-excluded-site-'));
    const configPath = path.join(dir, 'vault.config.json');
    writeSiteConfig(configPath, {
      siteTitle: 'Config Exclude Test',
      vaultPath: vault,
      outputDir: './docs',
      excludeDirs: ['_meta', '_Templates', 'Drafts'],
      folderMap: {},
    }, 2);

    const c = capture();
    const rc = await runExplain({ configPath, target: 'Drafts/Idea.md' }, c.deps);
    assert.strictEqual(rc, 0);
    assert.match(c.text(), /VERDICT: does not publish — in Drafts\/ — listed in player_site\.hide\.folders \(DIR_CONFIG_EXCLUDED\)/);

    const j = capture();
    await runExplain({ configPath, target: 'Drafts/Idea.md', json: true }, j.deps);
    const payload = JSON.parse(j.out.join(''));
    assert.strictEqual(payload.verdict.code, 'DIR_CONFIG_EXCLUDED');
    fs.rmSync(vault, { recursive: true, force: true });
    fs.rmSync(dir, { recursive: true, force: true });
  });

  // The scanner keeps quiet about an adventure brief in an unmapped folder (issue 839); explain still says the folder
  // is why it does not publish, not that it has no `type:`.
  it('an adventure brief in an unmapped folder is DIR_UNMAPPED, not NO_TYPE', async () => {
    const vault = makeVault();
    write(vault, 'Adventures/The Long Tide/The Long Tide.md', '---\ntype: adventure-brief\n---\n# The Long Tide\n');
    // A folder holding only the brief is the one the scanner's warning never names; another note beside it would.
    write(vault, 'Adventures/Salt Road/Salt Road.md', '---\ntype: adventure-brief\n---\n# Salt Road\n');
    write(vault, 'Adventures/The Long Tide/Keeper.md', '---\ntype: npc\n---\n# Keeper\n');
    const configPath = siteFor(vault);
    for (const target of ['Adventures/Salt Road/Salt Road.md', 'Adventures/The Long Tide/The Long Tide.md', 'Adventures/The Long Tide/Keeper.md']) {
      const j = capture();
      await runExplain({ configPath, target, json: true }, j.deps);
      assert.strictEqual(JSON.parse(j.out.join('')).verdict.code, 'DIR_UNMAPPED', target);
    }
    const t = capture();
    await runExplain({ configPath, target: 'Adventures/Salt Road/Salt Road.md' }, t.deps);
    assert.match(t.text(), /not in player_site\.folder_map/);
    assert.doesNotMatch(t.text(), /no `type:`/);
    fs.rmSync(vault, { recursive: true, force: true });
    fs.rmSync(path.dirname(configPath), { recursive: true, force: true });
  });

  // Review follow-up: explain used to read the raw vault.config.json `excludeDirs` only,
  // so a folder excluded exclusively via vault-config.md's `publish.exclude_dirs` was
  // reported as publishable here while the real build actually dropped it — the two
  // commands disagreed about the same file.
  it('reports DIR_CONFIG_EXCLUDED for a folder excluded only via publish.exclude_dirs in vault-config.md', async () => {
    const vault = fs.mkdtempSync(path.join(os.tmpdir(), 'explain-vaultconfig-excluded-'));
    write(vault, 'Drafts/Idea.md', '---\ntype: npc\n---\n\nA half-formed idea.\n');
    writeSettings(vault, { 'player_site.hide.folders': ['Drafts'] });
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'explain-vaultconfig-excluded-site-'));
    const configPath = path.join(dir, 'vault.config.json');
    writeSiteConfig(configPath, {
      siteTitle: 'Vault Config Exclude Test',
      vaultPath: vault,
      outputDir: './docs',
      excludeDirs: ['_meta', '_Templates'],
      folderMap: {},
    }, 2);

    const c = capture();
    const rc = await runExplain({ configPath, target: 'Drafts/Idea.md' }, c.deps);
    assert.strictEqual(rc, 0);
    assert.match(c.text(), /VERDICT: does not publish — in Drafts\/ — listed in player_site\.hide\.folders \(DIR_CONFIG_EXCLUDED\)/);
    fs.rmSync(vault, { recursive: true, force: true });
    fs.rmSync(dir, { recursive: true, force: true });
  });

  // M3: explain shares surveyVault with `manifest`, so a bad config path must fail
  // the same clean way instead of a raw `require()` "Cannot find module" stack.
  it('fails with a clean message on a config path that does not exist', async () => {
    const configPath = path.join(os.tmpdir(), 'no-such-dir-' + Date.now(), 'vault.config.json');
    await assert.rejects(
      () => runExplain({ configPath, target: 'Sessions/Session_07.md' }, {}),
      (err) => {
        assert.doesNotMatch(err.message, /Cannot find module/);
        assert.match(err.message, /could not be read as JSON/);
        return true;
      },
    );
  });
});

describe('explain on a session index that does not publish (#276)', () => {
  it('says the page itself does not publish, not that it is built from the Wrap-Up', async () => {
    const vault = makeVault();
    // Session 08 is prepped (auto-excluded); give it a published Wrap-Up.
    write(vault, 'Sessions/Session_08_Wrap_Up.md',
      '---\ntype: session_wrap\nsession: "[[Session_08]]"\n---\n\n## Narrative Recap\n\nAmbush.\n');
    const c = capture();
    await runExplain({ configPath: siteFor(vault), target: 'Sessions/Session_08.md' }, c.deps);
    assert.match(c.text(), /^ {2}body: not published — the page itself does not publish/m);
    assert.doesNotMatch(c.text(), /built from frontmatter/);
    const j = capture();
    await runExplain({ configPath: siteFor(vault), target: 'Sessions/Session_08.md', json: true }, j.deps);
    const parsed = JSON.parse(j.out.join(''));
    assert.strictEqual(parsed.publishes, false);
    assert.strictEqual(parsed.bodyPublishes, false);
    assert.strictEqual(parsed.bodyWithheld, true);
    fs.rmSync(vault, { recursive: true, force: true });
  });
});

describe('explain reports the switches and the sheet-withheld sections (#285)', () => {
  function vaultWith(settings, legacy) {
    const vault = makeVault();
    writeSettings(vault, { 'player_site.title': 'T', ...settings });
    write(vault, 'Sessions/Hero.md', [
      '---', 'type: pc', '---', '',
      '## Stat Sheet', '', 'ST 12', '',
      '## Skills', '', 'Brawling 12', '',
      '## Background', '', 'A sailor.', '',
      '## GM Notes', '', 'Secret.', '',
    ].join('\n'));
    const configPath = siteFor(vault);
    return { vault, configPath };
  }
  let lastWarnings = [];
  async function explainAll(configPath) {
    const c = capture();
    const { result, warnings } = await quietly(() => runExplainAll({ configPath }, c.deps));
    lastWarnings = warnings;
    assert.strictEqual(result, 0);
    return JSON.parse(c.out.join(''));
  }

  it('reports the defaults, sheets off forcing live stats off, and all on', async () => {
    const d = vaultWith({});
    assert.deepStrictEqual((await explainAll(d.configPath)).switches,
      { characterSheets: true, liveStats: false, inbox: false });
    const off = vaultWith({ 'player_site.sheets.show': false, 'player_site.features.live_stats': true });
    assert.deepStrictEqual((await explainAll(off.configPath)).switches,
      { characterSheets: false, liveStats: false, inbox: false });
    assert.deepStrictEqual(lastWarnings, ['player_site.features.live_stats is on but player_site.sheets.show is off; live stats are not published']);
    const on = vaultWith({ 'player_site.features.live_stats': true, 'player_site.features.inbox': true });
    assert.deepStrictEqual((await explainAll(on.configPath)).switches,
      { characterSheets: true, liveStats: true, inbox: true });
    for (const v of [d, off, on]) fs.rmSync(v.vault, { recursive: true, force: true });
  });

  it('reports the system and its sheet family, which picks the change-request file', async () => {
    const cases = [[{}, null, null], [{ 'vault.system': 'gurps-4e' }, 'gurps-4e', 'gurps'],
      [{ 'vault.system': 'coc-7e-regency' }, 'coc-7e-regency', 'coc'], [{ 'vault.system': 'dnd' }, 'dnd-5e-2024', 'dnd'],
      [{ 'vault.system': 'fitd' }, 'fitd', 'fitd'], [{ 'vault.system': 'pf2e' }, 'pf2e', null]];
    for (const [settings, system, family] of cases) {
      const v = vaultWith(settings);
      const got = await explainAll(v.configPath);
      assert.deepStrictEqual([got.system, got.sheetFamily], [system, family], JSON.stringify(settings));
      fs.rmSync(v.vault, { recursive: true, force: true });
    }
  });

  it('reports the PC keep-list: null with sheets on, the list with sheets off', async () => {
    const on = vaultWith({});
    assert.strictEqual((await explainAll(on.configPath)).pcKeepSections, null);
    const off = vaultWith({ 'player_site.sheets.show': false, 'player_site.sheets.prose_sections': ['Rumours'] });
    const keep = (await explainAll(off.configPath)).pcKeepSections;
    assert.ok(Array.isArray(keep) && keep.includes('Background') && keep.includes('Rumours'), String(keep));
    for (const v of [on, off]) fs.rmSync(v.vault, { recursive: true, force: true });
  });

  it('reports the list the build resolves: the vault list, else the default', async () => {
    const own = vaultWith({ 'player_site.hide.sections': ['GM Notes', 'Keeper Only'] });
    assert.deepStrictEqual((await explainAll(own.configPath)).excludeSections, ['GM Notes', 'Keeper Only']);
    const none = vaultWith({});
    assert.deepStrictEqual((await explainAll(none.configPath)).excludeSections,
      ['GM Notes', 'DM Notes', 'Player Notes', 'Source References', 'Reconciliation Context', 'Handoff to Reconcile', 'Dormant Threads']);
    const c = capture();
    assert.strictEqual(await runExplain({ configPath: own.configPath, target: 'Sessions/Hero.md', json: true }, c.deps), 0);
    assert.deepStrictEqual(JSON.parse(c.out.join('')).excludeSections, ['GM Notes', 'Keeper Only']);
    for (const v of [own, none]) fs.rmSync(v.vault, { recursive: true, force: true });
  });

  it('names the sections only the keep-list withholds, apart from the stripped ones', async () => {
    const off = vaultWith({ 'player_site.sheets.show': false });
    const pages = new Map((await explainAll(off.configPath)).pages.map((p) => [p.path, p]));
    const hero = pages.get('Sessions/Hero.md');
    assert.deepStrictEqual(hero.sheetWithheldSections, ['Stat Sheet', 'Skills']);
    assert.deepStrictEqual(hero.strippedSections, ['GM Notes']);
    fs.rmSync(off.vault, { recursive: true, force: true });
    const on = vaultWith({});
    const heroOn = (await explainAll(on.configPath)).pages.find((p) => p.path === 'Sessions/Hero.md');
    assert.deepStrictEqual(heroOn.sheetWithheldSections, []);
    fs.rmSync(on.vault, { recursive: true, force: true });
  });

  it('gives null for a file the scanner made no page for', async () => {
    const off = vaultWith({ 'player_site.sheets.show': false });
    write(off.vault, 'Unmapped/Hidden.md', '---\ntype: pc\n---\n\n## Stat Sheet\n\nST 12\n');
    const pages = new Map((await explainAll(off.configPath)).pages.map((p) => [p.path, p]));
    assert.strictEqual(pages.get('Unmapped/Hidden.md').sheetWithheldSections, null);
    fs.rmSync(off.vault, { recursive: true, force: true });
  });

  it('single-file --json and the report carry the same field', async () => {
    const off = vaultWith({ 'player_site.sheets.show': false });
    const j = capture();
    await runExplain({ configPath: off.configPath, target: 'Sessions/Hero.md', json: true }, j.deps);
    assert.deepStrictEqual(JSON.parse(j.out.join('')).sheetWithheldSections, ['Stat Sheet', 'Skills']);
    const h = capture();
    await runExplain({ configPath: off.configPath, target: 'Sessions/Hero.md' }, h.deps);
    assert.match(h.text(), /sections withheld with the character sheet: Stat Sheet, Skills/);
    const s = capture();
    await runExplain({ configPath: off.configPath, target: 'Sessions/Session_07.md' }, s.deps);
    assert.doesNotMatch(s.text(), /withheld with the character sheet/);
    fs.rmSync(off.vault, { recursive: true, force: true });
  });
});

describe('explain --all (#276)', () => {
  function all(configPath, extra) {
    const c = capture();
    return quietly(() => runExplainAll(Object.assign({ configPath }, extra || {}), c.deps))
      .then(({ result: rc, warnings }) => ({ rc, json: JSON.parse(c.out.join('')), warnings }));
  }
  const byPath = (json) => new Map(json.pages.map((p) => [p.path, p]));

  it('reports publishes and body status for every file in one run', async () => {
    const vault = makeVault();
    write(vault, 'Sessions/Session_07_Wrap_Up.md',
      '---\ntype: session_wrap\nsession: "[[Session_07]]"\n---\n\n## Narrative Recap\n\nDocks.\n');
    const { rc, json } = await all(siteFor(vault));
    assert.strictEqual(rc, 0);
    const pages = byPath(json);
    assert.deepStrictEqual(pages.get('Sessions/Session_07.md'), {
      path: 'Sessions/Session_07.md', type: 'session', publishes: true,
      code: pages.get('Sessions/Session_07.md').code, bodyWithheld: true, bodyPublishes: false,
      strippedSections: ['GM Notes', 'Reconciliation Context'],
      sheetSourceSet: null,
      sheetWithheldSections: [],
      retiredSheetFields: null,
      frontmatterError: null,
      prop: false,
    });
    assert.strictEqual(pages.get('Sessions/Session_07_Wrap_Up.md').bodyPublishes, true);
    assert.strictEqual(pages.get('Sessions/Session_08.md').publishes, false);
    assert.strictEqual(pages.get('Sessions/Session_08.md').code, 'AUTO_EXCLUDED_STATUS');
    fs.rmSync(vault, { recursive: true, force: true });
  });

  it('reports prop notes', async () => {
    const vault = makeVault();
    write(vault, 'Sessions/Letter.md', '---\ntype: prop\nprop_kind: letter\n---\n\nDear reader.\n');
    write(vault, 'Sessions/Scan.md', '---\ntype: document\nprop_file: scan.pdf\n---\n\nA scan.\n');
    write(vault, 'Sessions/Plain.md', '---\ntype: document\n---\n\nJust a document.\n');
    write(vault, 'Sessions/Vesper.md', '---\ntype: npc\n---\n\nAn NPC.\n');
    const { json } = await all(siteFor(vault));
    const pages = byPath(json);
    assert.deepStrictEqual(
      ['Letter', 'Scan', 'Plain', 'Vesper'].map((n) => pages.get(`Sessions/${n}.md`).prop),
      [true, true, false, false]);
    fs.rmSync(vault, { recursive: true, force: true });
  });

  it('reads prop from the note itself when the site makes no page for it; false when the note cannot be parsed', async () => {
    const vault = makeVault();
    write(vault, 'Chapters/Lyon/Props/Letter.md', '---\ntype: prop\nprop_style: letter\n---\n\nDear reader.\n');
    write(vault, 'Chapters/Lyon/Props/Plain.md', '---\ntype: document\n---\n\nJust a document.\n');
    write(vault, 'Chapters/Lyon/Props/Broken.md', '---\ntype: prop\nprop_style: [unclosed\n---\n\nBroken.\n');
    const configPath = siteFor(vault);
    const pages = byPath((await all(configPath)).json);
    assert.deepStrictEqual(['Letter', 'Plain', 'Broken'].map((n) => {
      const p = pages.get(`Chapters/Lyon/Props/${n}.md`);
      return [p.code, p.strippedSections, p.prop];
    }), [['DIR_UNMAPPED', null, true], ['DIR_UNMAPPED', null, false], ['FILE_UNPARSEABLE', null, false]]);
    const c = capture();
    await runExplain({ configPath, target: 'Chapters/Lyon/Props/Letter.md', json: true }, c.deps);
    assert.strictEqual(JSON.parse(c.out.join('')).prop, true);
    fs.rmSync(vault, { recursive: true, force: true });
  });

  it('names the headings the GM settled for players, from the publish list\'s accepted list (#453)', async () => {
    const vault = makeVault();
    write(vault, '_meta/publish-list.yaml', 'accepted:\n  - page: Sessions/Session_07.md\n    text: Secret Tactics\n    note: gm-leak.heading\n'
      + '  - page: sessions/session_07.html\n    text: the dockmaster is the informant\n    note: Sessions/Session_07.md\n');
    const { json } = await all(siteFor(vault));
    assert.deepStrictEqual(json.settledHeadings, [{ page: 'Sessions/Session_07.md', heading: 'Secret Tactics' }]);
    fs.rmSync(vault, { recursive: true, force: true });
  });

  it('carries the parser message for a file whose frontmatter cannot be parsed (#287)', async () => {
    const vault = makeVault();
    write(vault, 'Sessions/Dup.md', '---\ntype: pc\nsheet_source: paper\nsheet_source: PDF\n---\n\nA sailor.\n');
    write(vault, 'Sessions/Colon.md', '---\ntype: npc\nrole: a: b\n---\n\nA clerk.\n');
    const { rc, json } = await all(siteFor(vault));
    assert.strictEqual(rc, 0);
    const pages = byPath(json);
    const dup = pages.get('Sessions/Dup.md');
    assert.strictEqual(dup.code, 'FILE_UNPARSEABLE');
    assert.strictEqual(dup.publishes, false);
    assert.match(dup.frontmatterError, /duplicated mapping key/);
    assert.strictEqual(pages.get('Sessions/Colon.md').code, 'FILE_UNPARSEABLE');
    assert.ok(pages.get('Sessions/Colon.md').frontmatterError);
    assert.strictEqual(pages.get('Sessions/Session_07.md').frontmatterError, null);
    fs.rmSync(vault, { recursive: true, force: true });
  });

  describe('retiredSheetFields follow the campaign system', () => {
    let lastRetiredWarnings = [];
    async function retiredFor(system, fm) {
      const vault = makeVault();
      writeSettings(vault, { 'player_site.title': 'T', ...(system ? { 'vault.system': system } : {}) });
      write(vault, 'Sessions/Pc.md', `---\ntype: pc\noccupation: Sailor\n${fm}---\n\nA sailor.\n`);
      write(vault, 'Sessions/Npc.md', '---\ntype: npc\nskills: [x]\n---\n\nA clerk.\n');
      const { rc, json, warnings } = await all(siteFor(vault));
      lastRetiredWarnings.push(...warnings);
      assert.strictEqual(rc, 0);
      const pages = byPath(json);
      assert.strictEqual(pages.get('Sessions/Npc.md').retiredSheetFields, null);
      assert.strictEqual(pages.get('Sessions/Session_07.md').retiredSheetFields, null);
      fs.rmSync(vault, { recursive: true, force: true });
      return pages.get('Sessions/Pc.md').retiredSheetFields;
    }
    const gurpsFm = 'attributes: { ST: 77 }\nskills: [{ name: Sentinel }]\nstress: { current: 1, max: 9 }\n';

    it('lists a GURPS name on a GURPS PC (aliases included), and [] when none is carried', async () => {
      assert.deepStrictEqual(await retiredFor('gurps-4e', gurpsFm), ['attributes', 'skills']);
      assert.deepStrictEqual(await retiredFor('gurps', gurpsFm), ['attributes', 'skills']);
      assert.deepStrictEqual(await retiredFor('gurps-4e', 'point_total: 150\n'), []);
    });

    it('does not report a GURPS-only name on a CoC, D&D or generic PC', async () => {
      lastRetiredWarnings = [];
      for (const system of ['coc-7e', 'dnd-5e-2024', 'fitd', 'generic', '']) {
        const got = await retiredFor(system, 'skills: [x]\nidentity: x\nlanguages: [x]\npoints: [x]\n');
        assert.deepStrictEqual(got, [], system);
      }
      assert.match(lastRetiredWarnings.join('\n'), /vault\.system is "generic"; it takes /, 'a system the tool does not know is said, not silent');
    });

    it('reports each system its own names, a shared name for every system that read it', async () => {
      assert.deepStrictEqual(await retiredFor('dnd-5e-2024', gurpsFm + 'ability_scores: {}\nspell_slots: {}\n'), ['ability_scores', 'spell_slots']);
      assert.deepStrictEqual(await retiredFor('blades', gurpsFm), ['stress']);
      assert.deepStrictEqual(await retiredFor('pathfinder-2e', gurpsFm + 'hero_points: 1\nspell_slots: {}\n'), ['attributes', 'spell_slots', 'hero_points']);
    });
  });

  it('says whether each PC has a sheet_source, and null for any other file (#273)', async () => {
    const vault = makeVault();
    write(vault, 'Sessions/Away.md', '---\ntype: pc\nsheet_source: "D&D Beyond"\n---\n\nA sailor.\n');
    write(vault, 'Sessions/Blank.md', '---\ntype: pc\nsheet_source: null\n---\n\nA sailor.\n');
    write(vault, 'Unmapped/Hidden.md', '---\ntype: pc\nsheet_source: paper\n---\n\nA sailor.\n');
    const { rc, json } = await all(siteFor(vault));
    assert.strictEqual(rc, 0);
    const pages = byPath(json);
    assert.strictEqual(pages.get('Sessions/Away.md').sheetSourceSet, true);
    assert.strictEqual(pages.get('Sessions/Blank.md').sheetSourceSet, false);
    // No page is made for a file in an unmapped folder, so there is nothing to say.
    assert.strictEqual(pages.get('Unmapped/Hidden.md').sheetSourceSet, null);
    assert.strictEqual(pages.get('Sessions/Session_08.md').sheetSourceSet, null);
    fs.rmSync(vault, { recursive: true, force: true });
  });

  it('a broken documents.wrap_up plus a number-matched Wrap-Up leaves the body published', async () => {
    const vault = makeVault();
    write(vault, 'Sessions/Session_07.md', [
      '---', 'type: session', 'session_number: 7', 'status: played',
      'documents:', '  wrap_up: "[[No Such Wrap Up]]"', '---', '',
      'Keeper-only: the Baron appears in scene 3.', '',
    ].join('\n'));
    write(vault, 'Sessions/Session_07_Wrap_Up.md',
      '---\ntype: session_wrap\nsession_number: 7\n---\n\n## Narrative Recap\n\nDocks.\n');
    const { json } = await all(siteFor(vault));
    const hub = byPath(json).get('Sessions/Session_07.md');
    assert.strictEqual(hub.bodyWithheld, false);
    assert.strictEqual(hub.bodyPublishes, true);
    fs.rmSync(vault, { recursive: true, force: true });
  });

  it("names a handout's Keeper sections among the stripped ones (#280)", async () => {
    const vault = makeVault();
    write(vault, 'Sessions/Chit.md', [
      '---', 'type: document', '---', '', '## Content', '', 'The chit.', '',
      '## Context', '', 'Why.', '', '## Clues, if Katherine walks', '', 'Route.', '',
      '## Prop Notes', '', 'Paper.', '',
    ].join('\n'));
    const { json } = await all(siteFor(vault));
    assert.deepStrictEqual(byPath(json).get('Sessions/Chit.md').strippedSections,
      ['Context', 'Clues, if Katherine walks', 'Prop Notes']);
    assert.deepStrictEqual(byPath(json).get('Sessions/Session_08.md').strippedSections, []);
    fs.rmSync(vault, { recursive: true, force: true });
  });

  it('pipes JSON larger than the 64 KB pipe buffer whole (#279)', async () => {
    const vault = makeVault();
    for (let i = 0; i < 700; i++) {
      write(vault, `Sessions/Filler_${String(i).padStart(4, '0')}_with_a_long_name.md`,
        `---\ntype: session\nsession_number: ${100 + i}\nstatus: played\n---\n`);
    }
    const { stdout } = await promisify(execFile)(process.execPath,
      [CLI, 'explain', '--all', '--json', '--config', siteFor(vault), '--vault', vault],
      { maxBuffer: 16 * 1024 * 1024 });
    assert.ok(stdout.length > 65536, `only ${stdout.length} bytes: the fixture is too small to test the pipe`);
    assert.strictEqual(JSON.parse(stdout).pages.length, 702);
    fs.rmSync(vault, { recursive: true, force: true });
  });

  it('--vault reads another vault through the site config', async () => {
    const vault = makeVault();
    const other = makeVault();
    write(other, 'Sessions/Only_Here.md', '---\ntype: session\nsession_number: 9\nstatus: played\n---\n');
    const { json } = await all(siteFor(vault), { vaultPath: other });
    assert.strictEqual(json.vaultPath, path.resolve(other));
    assert.ok(byPath(json).has('Sessions/Only_Here.md'));
    fs.rmSync(vault, { recursive: true, force: true });
    fs.rmSync(other, { recursive: true, force: true });
  });

  it('runs from the CLI and refuses --all without --json', async () => {
    const vault = makeVault();
    const configPath = siteFor(vault);
    const run = (args) => promisify(execFile)(process.execPath, [CLI, ...args])
      .then((r) => ({ code: 0, ...r }))
      .catch((err) => ({ code: err.code, stdout: err.stdout || '', stderr: err.stderr || '' }));
    const ok = await run(['explain', '--all', '--json', '--config', configPath, '--vault', vault]);
    assert.strictEqual(ok.code, 0, ok.stderr);
    assert.ok(JSON.parse(ok.stdout).pages.some((p) => p.path === 'Sessions/Session_07.md'));
    const bad = await run(['explain', '--all', '--config', configPath]);
    assert.strictEqual(bad.code, 1);
    assert.match(bad.stderr, /explain --all needs --json/);
    fs.rmSync(vault, { recursive: true, force: true });
  });
});

// #543: a wrap-up a Story unit claims has no page of its own; explain names the Story page it is part of.
describe('explain on a wrap-up folded into its Story page (#543)', () => {
  const { buildBoth } = require('./helpers/gm-build');
  const { storyVault } = require('./helpers/story-vault');
  const CHAPTER_2 = (status) => `---\ntype: chapter\ntitle: Chapter 2 — Lighthouse\nsort_order: 2\nstatus: ${status}\n---\n\n# Chapter 2\n`;
  const CHAPTER_WRAP = '---\ntype: session_wrap\nchapter: "[[Chapter 2 Overview]]"\n---\n\n# Chapter 2 Wrap-Up\n\n## Narrative Recap\n\nCHAPTER-TWO-RECAP: the lighthouse.\n';
  const explain = async (files, target, extra = {}) => {
    const site = buildBoth(files, { sites: [] });
    try {
      const c = capture();
      assert.strictEqual(await runExplain({ configPath: site.configPath, target, ...extra }, c.deps), 0);
      return c.text();
    } finally { site.cleanup(); }
  };

  it('a session wrap-up publishes as part of its Story page, and the words "Story page" are there', async () => {
    const text = await explain(storyVault(), 'Sessions/Session 1 Wrap-Up.md');
    assert.match(text, /VERDICT: publishes as part of .*story\/chapter-1-docks-session-1\.html \(its Story page\)/);
  });

  it('--json names that path as outputPath and the session as mergedInto', async () => {
    const payload = JSON.parse(await explain(storyVault(), 'Sessions/Session 1 Wrap-Up.md', { json: true }));
    assert.match(payload.outputPath, /\/story\/chapter-1-docks-session-1\.html$/);
    assert.strictEqual(payload.mergedInto, 'Session 1');
    assert.strictEqual(payload.publishes, true);
  });

  it('a session note is no wrap-up: it keeps its own page and no Story page is named', async () => {
    const text = await explain(storyVault(), 'Sessions/Session 1.md');
    assert.doesNotMatch(text, /Story page/);
  });

  it('a complete chapter\'s wrap-up folds into the chapter\'s Story page', async () => {
    const text = await explain(storyVault({
      'Chapters/Chapter 2/Chapter 2 Overview.md': CHAPTER_2('complete'),
      'Chapters/Chapter 2/Chapter 2 Wrap-Up.md': CHAPTER_WRAP,
    }), 'Chapters/Chapter 2/Chapter 2 Wrap-Up.md');
    assert.match(text, /VERDICT: publishes as part of .*story\/chapter-2-lighthouse\.html \(its Story page\)/);
  });

  it('a chapter that is not complete leaves its wrap-up its own page: no Story page is named', async () => {
    const text = await explain(storyVault({
      'Chapters/Chapter 2/Chapter 2 Overview.md': CHAPTER_2('active'),
      'Chapters/Chapter 2/Chapter 2 Wrap-Up.md': CHAPTER_WRAP,
    }), 'Chapters/Chapter 2/Chapter 2 Wrap-Up.md');
    assert.doesNotMatch(text, /Story page|story\//);
    assert.match(text, /VERDICT: publishes at .*chapter-2-wrap-up\.html/);
  });
});

// The Story spine reads each page's published view, in the build and in explain alike: a recap that sits only in a
// hidden part makes no Story page, so explain must not name one.
describe('explain and the build agree on which wrap-ups fold (published view)', () => {
  const { buildBoth } = require('./helpers/gm-build');
  const { storyVault, WRAP_1, SESSION } = require('./helpers/story-vault');
  const S1 = 'Sessions/Session 1 Wrap-Up.md';
  const STORY_1 = ['story', 'chapter-1-docks-session-1.html'];
  const run = async (files, opts, target) => {
    const site = buildBoth(files, opts);
    try {
      const c = capture();
      await runExplain({ configPath: site.configPath, target }, c.deps);
      return { text: c.text(), story: site.player.exists(...STORY_1), wrapPage: site.player.exists('sessions', 'session-1-wrap-up.html') };
    } finally { site.cleanup(); }
  };
  const recapHidden = WRAP_1.replace('## Narrative Recap\n\nThe party reached the docks at dusk, where [[Mara Quill]] waited with a lantern and a ledger.',
    '<!-- gm-only -->\n## Narrative Recap\n\nThe party reached the docks at dusk.\n<!-- /gm-only -->');

  it('control: a visible recap folds, in explain and in the build', async () => {
    const r = await run(storyVault(), {}, S1);
    assert.match(r.text, /publishes as part of .*session-1\.html \(its Story page\)/);
    assert.ok(r.story && !r.wrapPage);
  });

  it('(a) a recap only inside a gm-only fence: no Story page, the wrap-up keeps its own page, in both', async () => {
    assert.notStrictEqual(recapHidden, WRAP_1);
    const r = await run(storyVault({ [S1]: recapHidden }), {}, S1);
    assert.doesNotMatch(r.text, /Story page/);
    assert.match(r.text, /VERDICT: publishes at .*session-1-wrap-up\.html/);
    assert.ok(!r.story && r.wrapPage);
  });

  it('(b) a recap section named in hide.sections: the same', async () => {
    const r = await run(storyVault(), { player: { hide: { sections: ['Narrative Recap'] } } }, S1);
    assert.doesNotMatch(r.text, /Story page/);
    assert.match(r.text, /VERDICT: publishes at .*session-1-wrap-up\.html/);
    assert.ok(!r.story && r.wrapPage);
  });

  // Chapter pages: every shown chapter has its page, whatever its note's body, so a complete chapter's wrap-up folds
  // into it even with no recap (its other sections show there); once it folded only into an -intro page made from a
  // recap or the note's body.
  it('(c) a complete chapter whose wrap-up has no recap: the wrap-up folds into the chapter page, whatever the note body, in both', async () => {
    const chapter = (body) => `---\ntype: chapter\ntitle: Chapter 2 — Lighthouse\nsort_order: 2\nstatus: complete\n---\n\n${body}\n`;
    const wrap = '---\ntype: session_wrap\nchapter: "[[Chapter 2 Overview]]"\n---\n\n# Chapter 2 Wrap-Up\n\nLoose notes, no recap heading.\n';
    const files = (body) => storyVault({
      'Chapters/Chapter 2/Chapter 2 Overview.md': chapter(body),
      'Chapters/Chapter 2/Chapter 2 Wrap-Up.md': wrap,
      'Sessions/Session 3.md': '---\ntype: session\ntitle: Session 3\nsession_number: 3\nchapter: "[[Chapter 2 Overview]]"\nstatus: played\n---\n\n# Session 3\n\n## Narrative Recap\n\nThey climbed the lighthouse.\n',
    });
    const target = 'Chapters/Chapter 2/Chapter 2 Wrap-Up.md';
    for (const body of ['# Chapter 2\n\nINTRO-VISIBLE.', '<!-- gm-only -->\n# Chapter 2\n\nINTRO-HIDDEN.\n<!-- /gm-only -->']) {
      const site = buildBoth(files(body), {});
      try {
        const c = capture();
        await runExplain({ configPath: site.configPath, target }, c.deps);
        assert.match(c.text(), /publishes as part of .*story\/chapter-2-lighthouse\.html \(its Story page\)/);
        assert.ok(site.player.exists('story', 'chapter-2-lighthouse.html'));
        assert.deepStrictEqual(site.player.files().filter((f) => /chapter-2-wrap-up\.html$/.test(f)), [], 'the wrap-up has no page of its own');
        assert.match(site.player.read('story', 'chapter-2-lighthouse.html'), /Loose notes, no recap heading/);
      } finally { site.cleanup(); }
    }
  });

  it('(d) a paired session note with a recap of its own, its wrap-up\'s recap gm-only: the note\'s body is withheld, so no Story page, in both', async () => {
    const r = await run(storyVault({
      'Sessions/Session 1.md': SESSION(1).replace('HUB-BODY-1: what the GM prepped.', 'HUB-BODY-1: what the GM prepped.\n\n## Recap\n\nHUB-RECAP-1 they went.'),
      [S1]: recapHidden,
    }), {}, S1);
    assert.doesNotMatch(r.text, /Story page/);
    assert.match(r.text, /VERDICT: publishes at .*session-1-wrap-up\.html/);
    assert.ok(!r.story && r.wrapPage);
  });

  it('(e) a recap that is only a picture the vault lacks: no Story page, in both', async () => {
    const wrap = WRAP_1.replace(/## Narrative Recap\n\n[^\n]+\n/, '## Narrative Recap\n\n![[docks-at-dusk.png]]\n');
    assert.notStrictEqual(wrap, WRAP_1);
    const r = await run(storyVault({ [S1]: wrap }), {}, S1);
    assert.doesNotMatch(r.text, /Story page/);
    assert.match(r.text, /VERDICT: publishes at .*session-1-wrap-up\.html/);
    assert.ok(!r.story && r.wrapPage);
  });

  it('(f) a complete chapter whose `status` hide.fields takes off: the chapter reads as not complete, in both', async () => {
    const wrap = '---\ntype: session_wrap\nchapter: "[[Chapter 2 Overview]]"\n---\n\n# Chapter 2 Wrap-Up\n\n## Narrative Recap\n\nCHAPTER-RECAP-2 the lighthouse went dark.\n';
    const files = storyVault({
      'Chapters/Chapter 2/Chapter 2 Overview.md': '---\ntype: chapter\ntitle: Chapter 2 — Lighthouse\nsort_order: 2\nstatus: complete\n---\n\n# Chapter 2\n\nINTRO-VISIBLE.\n',
      'Chapters/Chapter 2/Chapter 2 Wrap-Up.md': wrap,
    });
    const target = 'Chapters/Chapter 2/Chapter 2 Wrap-Up.md';
    const shown = await run(files, {}, target);
    assert.match(shown.text, /publishes as part of .*\(its Story page\)/);
    const hidden = await run(files, { player: { hide: { fields: ['status'] } } }, target);
    assert.doesNotMatch(hidden.text, /Story page/);
    assert.match(hidden.text, /VERDICT: publishes at /);
  });
});
