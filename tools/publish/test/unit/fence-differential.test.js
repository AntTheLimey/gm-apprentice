const { describe, it } = require('node:test');
const assert = require('node:assert');
const path = require('node:path');
const { playerSafeMarkdown, strippedLines, cutLines } = require('../../lib/processor');

// The main-vs-branch differential for the fence map (#999, #974): every shape from #974's two review rounds, #999's
// leak table, the reviewers' own shapes, the differential fuzz's residuals and seeded random shapes, each with what
// main published for it (test/fixtures/fence-differential/record.js). The strips may hide more than main did, never
// less: a word main hid shows only where `allow` lists it, with its reason (the page as the renderer reads it).
const CASES = require(path.join(__dirname, '..', 'fixtures', 'fence-differential', 'cases.json'));
const opts = { excludeCallouts: ['gm'], excludeSections: ['GM Notes'] };
const MODES = {
  safe: (md) => playerSafeMarkdown(md, opts).text,
  crlf: (md) => strippedLines(md.replace(/\r?\n/g, '\r\n'), ['gm']).lines.join('\n'),
  cut: (md) => cutLines(md, opts).cut.map((c) => (c == null ? '' : c)).join('\n'),
};
const words = (t) => t.split(/\s+/).filter(Boolean);

describe('fence differential: never a word main hid, except where the page reads the note otherwise (#999)', () => {
  it('holds every recorded shape', () => {
    assert.ok(CASES.length >= 300, `${CASES.length} cases`);
    const shown = [];
    for (const c of CASES) {
      for (const [mode, run] of Object.entries(MODES)) {
        const have = new Set(words(c.main[mode]));
        const allowed = new Set(((c.allow || {})[mode] || { words: [] }).words);
        const extra = words(run(c.md)).filter((w) => !have.has(w) && !allowed.has(w));
        if (extra.length) shown.push(`${mode} ${c.name}: ${JSON.stringify(extra)} in ${JSON.stringify(c.md)}`);
      }
    }
    assert.deepStrictEqual(shown, []);
  });

  it('the #999 leak shapes main published are hidden', () => {
    const byName = new Map(CASES.map((c) => [c.name, c]));
    for (const name of ['999 4-space ``` under a paragraph', '999 opener with a backtick in its info', 'gm-only after a comment holding ```',
      'gm callout after backtick-info opener', 'comment after a fence its list item ended', 'dv in string (the #974 fix)',
      'dv longer closer, unclosed fence later', 'longer closer', '%% holding a fence then gm-only',
      'unclosed fence then gm-only', 'unclosed fence then gm callout', 'unclosed fence then spoiler', 'unclosed fence then comment',
      'unclosed fence then %% comment', 'list item fence to the end of the note',
      'list fence, deep backtick line, note ends']) {
      const c = byName.get(name);
      assert.ok(c, name);
      assert.ok(/SECRET/.test(c.main.safe), `main published it: ${name}`);
      assert.ok(!/SECRET/.test(MODES.safe(c.md)), name);
    }
  });

  it('a fence its list item ends is closed: the text after the list publishes (PRENTICE)', () => {
    for (const name of ['list item fence holding a lone marker (must keep)', 'list item dataview with %% (must keep)',
      'tilde dataviewjs with a %% pair (must keep)', 'dataviewjs string fence with a %% pair (must keep)']) {
      const c = CASES.find((x) => x.name === name);
      assert.ok(/PUBLIC/.test(c.main.safe), name);
      for (const run of Object.values(MODES)) assert.ok(/PUBLIC/.test(run(c.md)), name);
    }
  });

  it('a comment after a literal %% in a fence its container ends stays hidden, as on main (Codex)', () => {
    for (const name of ['literal %% in a list-ended fence, then a comment', 'literal %% in a callout-ended fence, then a comment']) {
      const c = CASES.find((x) => x.name === name);
      for (const run of Object.values(MODES)) assert.ok(!/SECRET/.test(run(c.md)), name);
    }
  });

  it('the sentence main hid behind a %% in a dataview query stays hidden (Codex)', () => {
    const c = CASES.find((x) => x.name === 'codex %% in inline code in a dataview query');
    assert.ok(!/cult/.test(c.main.safe));
    for (const run of Object.values(MODES)) assert.ok(!/cult/.test(run(c.md)), c.md);
  });
});
