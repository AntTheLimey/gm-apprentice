const { describe, it } = require('node:test');
const assert = require('node:assert');
const path = require('path');
const { spawnSync } = require('child_process');
const { Readable } = require('stream');
const { runLines, answer, answerLine, siteDirPath } = require('../lib/lines-cli');
const { filterSections, keepOnlySections, playerSafeMarkdown } = require('../lib/processor');
const { writeSettings } = require('./helpers/vault-files');

const BIN = path.join(__dirname, '..', 'bin', 'gm-publish.js');
const NOTE = '# T\nintro <!-- gm-only -->aside<!-- /gm-only -->\n## Overview\npublic\n## GM Notes\nsecret\n```\n## Example\n```\nstill secret\n## Next\nmore';

describe('lines: published', () => {
  it('is the build\'s own strip chain', () => {
    const got = answer({ op: 'published', text: NOTE, excludeSections: ['GM Notes'] });
    assert.strictEqual(got.text, playerSafeMarkdown(NOTE, { excludeSections: ['GM Notes'] }).text);
    assert.ok(!got.text.includes('secret') && !got.text.includes('aside') && got.text.includes('more'));
  });
  it('a stub page is reduced to its included sections first', () => {
    const got = answer({ op: 'published', text: NOTE, excludeSections: ['GM Notes'], publish: 'stub', include: ['Overview'] });
    assert.strictEqual(got.text, '## Overview\npublic');
  });
  it('a stub with no list, and publish none, publish nothing', () => {
    assert.strictEqual(answer({ op: 'published', text: NOTE, excludeSections: [], publish: 'stub', include: [] }).text, '');
    assert.strictEqual(answer({ op: 'published', text: NOTE, excludeSections: [], publish: 'none' }).text, '');
  });
  it('a missing or malformed list is refused, never read as "nothing withheld"', () => {
    assert.throws(() => answer({ op: 'published', text: '## GM Notes\nx' }), /excludeSections must be a list of strings/);
    assert.throws(() => answer({ op: 'sections', text: '## GM Notes\nx' }), /excludeSections must be a list of strings/);
    assert.throws(() => answer({ op: 'stub', text: 'x' }), /include must be a list of strings/);
    assert.throws(() => answer({ op: 'published', text: 'x', excludeSections: [], publish: 'stub' }), /include must be a list of strings/);
    assert.throws(() => answer({ op: 'published', text: 'x', excludeSections: 'GM Notes' }), /excludeSections must be a list of strings/);
    assert.throws(() => answer({ op: 'sections', text: 'x', excludeSections: [7] }), /excludeSections must be a list of strings/);
    assert.throws(() => answer({ op: 'stub', text: 'x', include: 'Overview' }), /include must be a list of strings/);
    assert.throws(() => answer({ op: 'sections', text: null, excludeSections: [] }), /text must be a string/);
    assert.throws(() => answer({ op: 'sections', excludeSections: [] }), /text must be a string/);
    assert.throws(() => answer({ op: 'published', text: 'x', publish: 'STUB' }), /publish must be all, stub or none/);
  });
});

describe('lines: withheld (links.py asks it, so the two never read the flag two ways, #352)', () => {
  const { isWithheld } = require('../lib/processor');
  it('reads the flag with the build\'s YAML reader: every number spelling YAML makes 1 is a yes', () => {
    for (const value of ['true', '1', '0x1', '0b1', '1e0', '1.0e0', 'yes', '"on"']) {
      assert.strictEqual(answer({ op: 'withheld', text: `---\nwithheld: ${value}\n---\nx` }).withheld, true, value);
    }
    for (const value of ['false', '0', '"0x1"', '2', 'tru', '[true]']) {
      assert.strictEqual(answer({ op: 'withheld', text: `---\nwithheld: ${value}\n---\nx` }).withheld, false, value);
    }
    assert.strictEqual(answer({ op: 'withheld', text: '---\nwithheld : true\n---\nx' }).withheld, isWithheld({ withheld: true }));
  });
  it('gives the names the note answers to, and refuses a note whose frontmatter cannot be read', () => {
    const got = answer({ op: 'withheld', text: '---\nwithheld: true\ntitle: "[[X|The Ferryman]]"\naliases: Old Nick\ngm_aliases: [Vesper]\n---\n' });
    assert.deepStrictEqual(got, { withheld: true, names: ['The Ferryman', 'Old Nick', 'Vesper'] });
    assert.match(JSON.parse(answerLine(JSON.stringify({ op: 'withheld', text: '---\nwithheld: [\n---\n' }))).error, /cannot be read/);
  });
});

describe('lines: cut', () => {
  it('gives each line as the strip chain leaves it, null when the chain removes it', () => {
    const text = 'a %%x%% b\n%%\nhidden\n%%\n<!-- c -->\nkept\n<!-- gm-only -->\nsecret\n<!-- /gm-only -->\nend';
    const { cut } = answer({ op: 'cut', text });
    assert.deepStrictEqual(cut, ['a  b', null, null, null, null, 'kept', '', null, null, 'end']);
  });
  it('is the build\'s own strip chain: fenced code is kept, a comment in indented code is cut', () => {
    const { cut } = answer({ op: 'cut', text: '```\n%%x\n```\n    %%y%%' });
    assert.deepStrictEqual(cut, ['```', '%%x', '```', null]);
  });
  it('names the block markers the strips found unbalanced, by line of `text` (#441)', () => {
    const text = [
      'a',
      '<!-- /gm-only -->',            // 1: closes nothing
      '<!--',                          // 2: a marker over three lines, never closed
      'gm-only',
      '-->',
      'hidden',
      '<!-- spoiler -->',              // 6: inside the open gm-only block: cut, not a fault
      '```',
      '<!-- /spoiler -->',
      '```',
    ].join('\n');
    const { cut, unbalanced } = answer({ op: 'cut', text });
    assert.strictEqual(cut.length, 10);
    assert.deepStrictEqual(unbalanced, [
      { line: 1, marker: 'gm-only', close: true },
      { line: 2, marker: 'gm-only', close: false },
    ]);
    const fenced = answer({ op: 'cut', text: 'x\r\n```\n<!-- /spoiler -->\n```\n<!-- /spoiler -->\n<!-- spoiler -->\n<!-- spoiler -->\n<!-- /spoiler -->' });
    assert.deepStrictEqual(fenced.unbalanced, [
      { line: 4, marker: 'spoiler', close: true },
      { line: 5, marker: 'spoiler', close: false },
    ]);
    assert.deepStrictEqual(answer({ op: 'cut', text: 'plain' }).unbalanced, []);
  });
  it('keeps a heading that follows a closer on its line, and does not split at a form feed (#441)', () => {
    const { cut } = answer({ op: 'cut', text: '<!-- gm-only -->\nx\n<!-- /gm-only -->## Public\n## A\fB\r\n<!--\n## C\n-->' });
    assert.deepStrictEqual(cut, ['', null, '## Public', '## A\fB', null, null, null]);
  });
});

describe('lines: cut with the page\'s section rules (#447)', () => {
  const HIDDEN = '## Appearance\nTall.\n<!-- gm-only -->\n## GM Notes\n<!-- /gm-only -->\n### Keeper Secrets\nThe informant.\n## Voice\nLow.';
  it('answers per line what withholds it, a heading in a hidden block withholding the text after it as the build does', () => {
    const { cut, withheldBy } = answer({ op: 'cut', text: HIDDEN, excludeSections: ['GM Notes'] });
    assert.deepStrictEqual(cut, ['## Appearance', 'Tall.', '', null, null, '### Keeper Secrets', 'The informant.', '## Voice', 'Low.']);
    assert.deepStrictEqual(withheldBy, [null, null, null, null, null, 'GM Notes', 'GM Notes', null, null]);
    // The lines it calls kept are the lines the build prints.
    const printed = cut.filter((c, i) => c !== null && withheldBy[i] === null).join('\n');
    assert.strictEqual(printed, playerSafeMarkdown(HIDDEN, { excludeSections: ['GM Notes'] }).text);
  });
  it('takes the document type, the PC keep-list and the hidden callouts', () => {
    const doc = '## Content\nThe chit.\n%%\n## Context\n%%\nThe man.';
    assert.deepStrictEqual(answer({ op: 'cut', text: doc, excludeSections: [], type: 'handout' }).withheldBy,
      [null, null, null, null, null, 'Context']);
    const pc = '## Background\nBorn.\n## Skills\nSword.';
    assert.deepStrictEqual(answer({ op: 'cut', text: pc, excludeSections: [], type: 'pc', pcKeepSections: ['Background'] }).withheldBy,
      [null, null, 'Skills', 'Skills']);
    const callout = 'Intro.\n> [!gm] Keeper\n> secret\nAfter.';
    assert.deepStrictEqual(answer({ op: 'cut', text: callout, excludeSections: [], excludeCallouts: ['gm'] }).cut,
      ['Intro.', null, null, 'After.']);
  });
  it('without the rules it answers as before, with no withheldBy', () => {
    const got = answer({ op: 'cut', text: HIDDEN });
    assert.strictEqual(got.withheldBy, undefined);
    assert.deepStrictEqual(got.cut, ['## Appearance', 'Tall.', '', null, null, '### Keeper Secrets', 'The informant.', '## Voice', 'Low.']);
  });
  it('a rule that is not a list is an error, not "nothing withheld"', () => {
    assert.throws(() => answer({ op: 'cut', text: 'x', excludeSections: 'GM Notes' }), /excludeSections/);
    assert.throws(() => answer({ op: 'cut', text: 'x', excludeSections: [], excludeCallouts: 'gm' }), /excludeCallouts/);
  });
});

describe('lines: sections', () => {
  it('names the section withholding each line', () => {
    const { withheldBy } = answer({ op: 'sections', text: NOTE, excludeSections: ['gm notes'] });
    const lines = NOTE.split('\n');
    assert.strictEqual(withheldBy.length, lines.length);
    assert.deepStrictEqual(lines.filter((_, i) => withheldBy[i] === null).join('\n'), filterSections(NOTE, ['GM Notes']));
    assert.strictEqual(withheldBy[lines.indexOf('still secret')], 'GM Notes');
    assert.strictEqual(withheldBy[lines.indexOf('## Next')], null);
  });
  it('a nested excluded heading does not rename the running section', () => {
    const { withheldBy } = answer({ op: 'sections', text: '## GM Notes\n### Secrets\nx', excludeSections: ['GM Notes', 'Secrets'] });
    assert.deepStrictEqual(withheldBy, ['GM Notes', 'GM Notes', 'GM Notes']);
  });
});

describe('lines: a fenced heading is code', () => {
  it('a heading-shaped line in a closed fence neither starts nor ends a withheld section', () => {
    const text = '## Open\n```\n## GM Notes\n```\nprose\n## GM Notes\nsecret\n```\n## Other\n```\nstill secret\n## Next\npublic';
    const { withheldBy } = answer({ op: 'sections', text, excludeSections: ['GM Notes'] });
    const lines = text.split('\n');
    assert.deepStrictEqual(lines.filter((_, i) => withheldBy[i] === null),
      ['## Open', '```', '## GM Notes', '```', 'prose', '## Next', 'public']);
    const published = answer({ op: 'published', text, excludeSections: ['GM Notes'] }).text;
    assert.ok(published.includes('prose') && !published.includes('secret'));
  });
});

describe('lines: stub', () => {
  it('flags the lines keepOnlySections keeps', () => {
    const { kept } = answer({ op: 'stub', text: NOTE, include: ['overview'] });
    assert.strictEqual(NOTE.split('\n').filter((_, i) => kept[i]).join('\n'), keepOnlySections(NOTE, ['Overview']));
  });
  it('no list keeps nothing', () => {
    assert.ok(answer({ op: 'stub', text: NOTE, include: [] }).kept.every((k) => k === false));
  });
  it('does not keep an included title under a withheld section, or inside a hidden block (#320)', () => {
    const text = '## Overview\npublic\n## GM Notes\n### Overview\nsecret\n<!-- spoiler -->\n## Overview\nlater\n<!-- /spoiler -->';
    const lines = text.split('\n');
    const named = answer({ op: 'stub', text, include: ['Overview'], excludeSections: ['GM Notes'] }).kept;
    assert.deepStrictEqual(lines.filter((_, i) => named[i]), ['## Overview', 'public']);
    assert.strictEqual(answer({ op: 'published', text, excludeSections: ['GM Notes'], publish: 'stub', include: ['Overview'] }).text, '## Overview\npublic');
    assert.throws(() => answer({ op: 'stub', text, include: [], excludeSections: 'GM Notes' }), /excludeSections must be a list of strings/);
  });
});

describe('lines: site', () => {
  const { writeFromOldText } = require('./helpers/vault-files');
  const fs = require('fs');
  const os = require('os');
  const vaultWith = (config) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lines-site-'));
    if (config !== null) {
      fs.mkdirSync(path.join(dir, '_meta'));
      writeFromOldText(dir, config);
    }
    return dir;
  };
  const ask = (config) => {
    const vault = vaultWith(config);
    try { return { vault, got: answer({ op: 'site', vault }) }; } finally { fs.rmSync(vault, { recursive: true, force: true }); }
  };

  it('no file, and a file with no publish block, publish nothing', () => {
    assert.deepStrictEqual(ask(null).got, { publishes: false, site: false, siteDir: null });
    assert.deepStrictEqual(ask('---\ntype: meta\n---\n').got, { publishes: false, site: false, siteDir: null });
    assert.deepStrictEqual(ask('---\npublish:\n---\n').got, { publishes: false, site: false, siteDir: null });
  });
  it('the switch decides: off is no site whatever site_dir says, on with no folder is a site to set up', () => {
    const dir = path.resolve(os.tmpdir(), 'a-site').replace(/\\/g, '/');
    const cfg = (lines) => `---\npublish:\n${lines.map((l) => `  ${l}\n`).join('')}---\n`;
    assert.deepStrictEqual(ask(cfg(['site: false', `site_dir: "${dir}"`])).got, { publishes: true, site: false, siteDir: null });
    assert.deepStrictEqual(ask(cfg(['site: off', 'site_dir: [not, a, path]'])).got, { publishes: true, site: false, siteDir: null });
    assert.deepStrictEqual(ask(cfg(['site: maybe', `site_dir: "${dir}"`])).got, { publishes: true, site: false, siteDir: null });
    assert.deepStrictEqual(ask(cfg(['site: true'])).got, { publishes: true, site: true, siteDir: null });
    assert.deepStrictEqual(ask(cfg(['site: true', 'site_dir:'])).got, { publishes: true, site: true, siteDir: null });
    assert.deepStrictEqual(ask(cfg(['site: yes', `site_dir: "${dir}"`])).got, { publishes: true, site: true, siteDir: path.resolve(dir) });
    // A site_dir that names nothing is no site_dir, as the build reads it.
    assert.deepStrictEqual(ask(cfg(['site_dir: "  "'])).got, { publishes: true, site: false, siteDir: null });
    assert.deepStrictEqual(ask(cfg(['site_dir: 5'])).got, { publishes: true, site: false, siteDir: null });
    assert.deepStrictEqual(ask(cfg(['site_dir: [a]'])).got, { publishes: true, site: false, siteDir: null });
    assert.deepStrictEqual(ask(cfg(['site: true', 'site_dir: "  "'])).got, { publishes: true, site: true, siteDir: null });
    // Unset, in a vault written before the switch: a site_dir says on.
    assert.deepStrictEqual(ask(cfg([`site_dir: "${dir}"`])).got, { publishes: true, site: true, siteDir: path.resolve(dir) });
  });
  it('resolves site_dir against the vault, and ~ against the home folder', () => {
    const abs = path.resolve(os.tmpdir(), 'some site');
    assert.strictEqual(ask(`---\npublish:\n  site_dir: "${abs.replace(/\\/g, '/')}"\n---\n`).got.siteDir, abs);
    const rel = ask('---\npublish:\n  site_dir: ../site\n---\n');
    assert.strictEqual(rel.got.siteDir, path.resolve(rel.vault, '../site'));
    assert.strictEqual(ask('---\npublish:\n  site_dir: ~/site\n---\n').got.siteDir, path.join(os.homedir(), 'site'));
    // On Windows a home-folder path is written ~\site as well.
    if (process.platform === 'win32') assert.strictEqual(siteDirPath('C:\\v', '~\\site'), path.join(os.homedir(), 'site'));
    assert.strictEqual(siteDirPath('/v', '  ~/site '), path.join(os.homedir(), 'site'));
  });
  it('a settings file that cannot be parsed is an error, not a "no"', () => {
    const vault = fs.mkdtempSync(path.join(os.tmpdir(), 'lines-site-'));
    try {
      fs.mkdirSync(path.join(vault, '_meta'));
      fs.writeFileSync(path.join(vault, '_meta', 'vault-config.yaml'), 'version: 1\nplayer_site:\n  publish: true\nplayer_site:\n  folder: x\n');
      assert.throws(() => answer({ op: 'site', vault }), /not valid YAML/);
    } finally { fs.rmSync(vault, { recursive: true, force: true }); }
  });
  it('on the new file, a stray top-level publish names player_site, not "publish:"', () => {
    const vault = fs.mkdtempSync(path.join(os.tmpdir(), 'lines-site-'));
    try {
      fs.mkdirSync(path.join(vault, '_meta'));
      const file = path.join(vault, '_meta', 'vault-config.yaml');
      fs.writeFileSync(file, 'version: 1\npublish:\n  site: true\n');
      assert.throws(() => answer({ op: 'site', vault }), (e) => /vault-config\.yaml is not a setting; the site's settings go under player_site/.test(e.message) && !/publish:/.test(e.message));
      fs.writeFileSync(file, 'version: 1\nplayer_site:\n  publish: true\n  folder: ../site\n');
      assert.deepStrictEqual(answer({ op: 'site', vault }), { publishes: true, site: true, siteDir: path.resolve(vault, '../site') });
    } finally { fs.rmSync(vault, { recursive: true, force: true }); }
  });
});

describe('lines: the protocol', () => {
  it('a bad request is answered with an error, not a crash', () => {
    assert.match(JSON.parse(answerLine('not json')).error, /JSON/);
    assert.match(JSON.parse(answerLine('{"op":"nope","text":""}')).error, /unknown op/);
    assert.match(JSON.parse(answerLine('[]')).error, /JSON object/);
    assert.match(JSON.parse(answerLine('7')).error, /JSON object/);
  });
  it('answers each line in order and resolves when the input closes', async () => {
    const out = [];
    const rc = await runLines({
      input: Readable.from([Buffer.from('{"op":"stub","text":"## A","include":["a"]}\n\nbroken\n{"op":"published","text":"x","excludeSections":[]}\n')]),
      write: (s) => out.push(s),
    });
    assert.strictEqual(rc, 0);
    const answers = out.join('').trim().split('\n').map((l) => JSON.parse(l));
    assert.deepStrictEqual(answers.map((a) => Object.keys(a)[0]), ['kept', 'error', 'text']);
  });
  it('a line separator inside a request does not split it', async () => {
    const out = [];
    await runLines({
      input: Readable.from([Buffer.from('{"op":"sections","text":"a\u2028b\u2029c","excludeSections":[]}\r\n{"op":"stub","text":"x","include":[]}')]),
      write: (s) => out.push(s),
    });
    const answers = out.join('').trim().split('\n').map((l) => JSON.parse(l));
    assert.deepStrictEqual(answers, [{ withheldBy: [null] }, { kept: [false] }]);
  });
  it('a multi-byte character split across two chunks is read whole', async () => {
    const bytes = Buffer.from('{"op":"published","excludeSections":[],"text":"caf\u00e9"}\n');
    assert.ok(bytes.indexOf(0xc3) > 30 && bytes[bytes.indexOf(0xc3) + 1] === 0xa9);
    const out = [];
    const mid = bytes.indexOf(0xc3) + 1;   // between the two bytes of the e-acute
    await runLines({ input: Readable.from([bytes.subarray(0, mid), bytes.subarray(mid)]), write: (s) => out.push(s) });
    assert.strictEqual(JSON.parse(out.join('')).text, 'caf\u00e9');
  });
  it('runs from the command line', () => {
    const run = spawnSync(process.execPath, [BIN, 'lines'], {
      input: '{"op":"sections","text":"## GM Notes\\nx","excludeSections":["GM Notes"]}\n', encoding: 'utf8',
    });
    assert.strictEqual(run.status, 0);
    assert.deepStrictEqual(JSON.parse(run.stdout), { withheldBy: ['GM Notes', 'GM Notes'] });
  });
  it('refuses arguments', () => {
    const run = spawnSync(process.execPath, [BIN, 'lines', '--config', 'x'], { input: '', encoding: 'utf8' });
    assert.strictEqual(run.status, 1);
    assert.match(run.stderr, /lines takes no arguments/);
  });
});

describe('lines: dates (vault_check timeline --order asks it, so the two never read a date two ways)', () => {
  const { buildTimelineData } = require('../lib/timeline');
  it('reads each value with the timeline\'s own parseDate, and says whether a day was named', () => {
    const got = answer({ op: 'dates', values: ['August 3, 1814', '12 August 1814', 'September 10–16, 1814', 'Late September – early October 1814', 'Autumn 1813', '1921-03-01', 'soon'] }).dates;
    assert.deepStrictEqual(got.map((d) => d.iso), ['1814-08-03', '1814-08-12', '1814-09-10', '1814-09-01', '1813-10-01', '1921-03-01', null]);
    assert.deepStrictEqual(got.map((d) => d.day), [true, true, true, false, false, true, false]);
  });
  it('never guesses a year: "Day 2" and "Night 1" stay undated (#697)', () => {
    const got = answer({ op: 'dates', values: ['Day 2', 'Night 1', 'Day 9', 'Week 3', 'Day 2, morning'] }).dates;
    assert.deepStrictEqual(got.map((d) => d.iso), [null, null, null, null, null]);
    // A month with no year is still placed, as before: one unnamed year.
    for (const v of ['March 5', 'Mar 5', '5 Mar', '1 March']) {
      assert.notStrictEqual(answer({ op: 'dates', values: [v] }).dates[0].iso, null, v);
    }
    const page = { frontmatter: { type: 'event', in_game_date: 'Day 2' }, displayTitle: 'E', outputPath: 'e.html' };
    assert.strictEqual(buildTimelineData([page]).events.length, 0);
  });
  it('agrees with the timeline page for the same value', () => {
    const page = { frontmatter: { type: 'session', in_game_date: 'August 12-20, 1814', session_number: 1 }, displayTitle: 'S', outputPath: 's.html' };
    const fromTimeline = buildTimelineData([page]);
    const t = fromTimeline.events[0].date;
    const asked = Date.parse(answer({ op: 'dates', values: ['August 12-20, 1814'] }).dates[0].iso);
    assert.strictEqual(t.getTime(), asked);
  });
  it('refuses values that are not a list of strings', () => {
    assert.throws(() => answer({ op: 'dates' }), /values must be a list of strings/);
    assert.throws(() => answer({ op: 'dates', values: [7] }), /values must be a list of strings/);
  });
});

describe('lines: moments (moments.py asks it, so the wrap-up tagger reads cards as the Story page does)', () => {
  const { KINDS } = require('../lib/story-moments');
  it('a merged card carries its quote; any other card has no quote field (#705)', () => {
    const got = answer({ op: 'moments', text: '## Memorable Moments\n\n**Beat.**\n\n> "Q."\n> — X\n\n**Alone.** #moment/epic\n' });
    assert.strictEqual(got.section.cards[0].quote, '"Q."');
    assert.strictEqual(got.section.cards[0].last, 5);
    assert.strictEqual('quote' in got.section.cards[1], false);
  });
  const WRAP = '# S1\n\n## Narrative Recap\n\nThey went.\n\n## Memorable Moments\n\n**Beat.**\n\n*Context.* #moment/funny\n\n> "Hi."\n> — Mara\n\n<!-- gm-only -->\n\n## GM Notes\n\n**Hidden.**\n\n<!-- /gm-only -->\n';
  const card = (over) => ({ kind: null, shape: 'narration', main: '', speaker: null, context: null, first: 0, last: 0, taggable: true, tags: [], ...over });

  it('gives the five kinds, from story-moments.js', () => {
    assert.deepStrictEqual(answer({ op: 'moments', text: '' }), { kinds: KINDS, section: null });
  });

  it('reads the section the Story page reads: each card as drawn, its lines and its tags\' lines; gm-only text is not in it', () => {
    const got = answer({ op: 'moments', text: WRAP });
    assert.deepStrictEqual(got.section, {
      heading: 6, title: 'Memorable Moments', hidden: false, unknownTags: [],
      cards: [
        card({ kind: 'funny', main: '**Beat.**', context: '*Context.*', first: 8, last: 10, tags: [{ line: 10, lone: false }] }),
        card({ shape: 'speech', main: '"Hi."', speaker: 'Mara', first: 12, last: 13 }),
      ],
    });
  });

  it('no moments heading: no section; a heading with more words is one; an unknown tag is reported, its line the card\'s', () => {
    assert.strictEqual(answer({ op: 'moments', text: '## Narrative Recap\nx' }).section, null);
    const got = answer({ op: 'moments', text: '## Memorable Moments — Highlights\n\n**A.** #moment/sad\n\n## Loot\n\n**Not a moment.**' });
    assert.deepStrictEqual(got.section.cards, [card({ main: '**A.**', first: 2, last: 2, tags: [{ line: 2, lone: false }] })]);
    assert.deepStrictEqual(got.section.unknownTags, ['sad']);
  });

  it('a lone tag paragraph is the card\'s tag line, whether it gave the kind or not', () => {
    const got = answer({ op: 'moments', text: '## Memorable Moments\n\n**A.** #moment/epic\n\n#moment/funny\n\n**B.**\n\n#moment/sad\n' });
    assert.deepStrictEqual(got.section.cards.map((c) => [c.kind, c.tags]), [
      ['epic', [{ line: 2, lone: false }, { line: 4, lone: true }]],
      [null, [{ line: 8, lone: true }]],
    ]);
  });

  it('a heading or a table in the section is a card that cannot take a tag', () => {
    const got = answer({ op: 'moments', text: '## Memorable Moments\n\n### The Docks\n\n| a | b |\n|---|---|\n| 1 | 2 |\n\n**A.**\n' });
    assert.deepStrictEqual(got.section.cards.map((c) => [c.shape, c.taggable]), [['other', false], ['other', false], ['narration', true]]);
  });

  it('a callout the site hides is not in the section; one it shows is', () => {
    const md = '## Memorable Moments\n\n> [!gm] A note\n> for me\n\n**A.**\n';
    assert.deepStrictEqual(answer({ op: 'moments', text: md, excludeCallouts: ['gm'] }).section.cards.map((c) => c.main), ['**A.**']);
    assert.strictEqual(answer({ op: 'moments', text: md }).section.cards.length, 2);
  });

  it('a moments heading hidden from players (gm-only, %% comment) is a hidden section with no cards; in a code fence it is none', () => {
    assert.deepStrictEqual(answer({ op: 'moments', text: 'x\n\n<!-- gm-only -->\n## Memorable Moments\n**A.**\n<!-- /gm-only -->' }).section,
      { heading: 3, title: 'Memorable Moments', hidden: true, cards: [], unknownTags: [] });
    assert.strictEqual(answer({ op: 'moments', text: '```\n## Memorable Moments\n**A.**\n```' }).section, null);
  });
});

describe('lines: fate (npc_stats.is_dead asks it, so the two never read a hidden fate two ways, #788)', () => {
  const body = (fm, bullet) => `---\ntype: npc\n${fm}\n---\n\n## GM Notes\n\n### Behind the Scenes\n\n${bullet}\n`;
  it('answers the fate and whether it is dead', () => {
    assert.deepStrictEqual(answer({ op: 'fate', text: body('status: alive', '- **Dead.** Fell.') }), { fate: 'Dead.', dead: true });
  });
  it('a fate that is not death beats a dead status', () => {
    assert.deepStrictEqual(answer({ op: 'fate', text: body('status: dead', '- **Alive, freed.** Found.') }), { fate: 'Alive, freed.', dead: false });
  });
  it('with no fate the status decides', () => {
    assert.deepStrictEqual(answer({ op: 'fate', text: body('status: dead', '- **Motive:** x') }), { fate: null, dead: true });
    assert.deepStrictEqual(answer({ op: 'fate', text: '# T\n' }), { fate: null, dead: false });
  });
});

describe('lines: frontmatter (scene-package reads the note it would write as the Stage reads it)', () => {
  it('answers the frontmatter as data, a date as its text', () => {
    assert.deepStrictEqual(answer({ op: 'frontmatter', text: '---\ntype: scene\nentities:\n  - "[[A]]"\nday: 2026-12-03\n---\nBody\n' }),
      { ok: true, data: { type: 'scene', entities: ['[[A]]'], day: '2026-12-03T00:00:00.000Z' } });
    assert.deepStrictEqual(answer({ op: 'frontmatter', text: 'no frontmatter\n' }), { ok: true, data: {} });
  });
  it('a duplicate key, or YAML the reader refuses, is not ok', () => {
    const dup = answer({ op: 'frontmatter', text: '---\n"entities": []\nentities:\n  - "[[A]]"\n---\n' });
    assert.strictEqual(dup.ok, false);
    assert.match(dup.why, /duplicat/i);
    assert.strictEqual(answer({ op: 'frontmatter', text: '---\nname: Hello: world\n---\n' }).ok, false);
  });
});

// #981: the run sheet's name for a note, as notes.js ownName reads it with the vault's rules.
describe('lines: name', () => {
  const fs = require('fs');
  const os = require('os');
  const stub = '---\nname: ""\npublish: stub\npublish_include_sections: [Public]\n---\n# Count Varga\n\n## Public\nA ferryman.\n';
  it('a stub page\'s cut, a secret label, a name: unless only the heading is asked for', () => {
    assert.deepStrictEqual(answer({ op: 'name', text: stub }), { name: '' });
    assert.deepStrictEqual(answer({ op: 'name', text: stub.replace('[Public]', '[Count Varga]') }), { name: 'Count Varga' });
    const aliased = '---\ngm_aliases: [Count Varga]\nname: Old Tom\n---\n# [[Ferryman|Count Varga]]\n';
    assert.deepStrictEqual(answer({ op: 'name', text: aliased }), { name: 'Old Tom' });
    assert.deepStrictEqual(answer({ op: 'name', text: aliased, heading: true }), { name: 'Ferryman' });
    // an unlabelled link by the note's own secret name prints its file's name; with no file, nothing
    const own = '---\ngm_aliases: [Count Varga]\n---\n# [[Count Varga]]\n';
    assert.deepStrictEqual(answer({ op: 'name', text: own }), { name: '' });
    assert.deepStrictEqual(answer({ op: 'name', text: own, rel: 'NPCs/Ferryman.md' }), { name: 'Ferryman' });
  });
  it('a secret an archived note declares is a secret in the name view too (CodeRabbit, #1032)', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lines-name-'));
    try {
      fs.mkdirSync(path.join(dir, '_archive'));
      fs.mkdirSync(path.join(dir, 'NPCs'));
      fs.writeFileSync(path.join(dir, '_archive', 'Ferryman.md'), '---\ntype: npc\ngm_aliases: [Count Varga]\n---\n# Ferryman\n');
      const text = '---\ntype: npc\n---\n# [[Count Varga]]\n';
      const got = answer({ op: 'name', text, vault: dir, rel: 'NPCs/Other.md' });
      assert.ok(!/varga/i.test(got.name), JSON.stringify(got));
      // the reverse: a vault with no such declaration reads it as written
      const bare = fs.mkdtempSync(path.join(os.tmpdir(), 'lines-name-'));
      try {
        fs.mkdirSync(path.join(bare, 'NPCs'));
        assert.deepStrictEqual(answer({ op: 'name', text, vault: bare, rel: 'NPCs/Other.md' }), { name: 'Count Varga' });
      } finally { fs.rmSync(bare, { recursive: true, force: true }); }
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  });
  it('with a vault, its hidden sections', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lines-name-'));
    try {
      writeSettings(dir, { 'player_site.hide.sections': ['Count Varga'] });
      const text = '---\ntype: npc\n---\n# Count Varga\nThe ferryman.\n';
      assert.deepStrictEqual(answer({ op: 'name', text, vault: dir }), { name: '' });
      assert.deepStrictEqual(answer({ op: 'name', text }), { name: 'Count Varga' });
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  });
});
