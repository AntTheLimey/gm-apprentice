const { describe, it } = require('node:test');
const assert = require('node:assert');
const { fenceMap } = require('../../lib/fences');
const { playerSafeMarkdown, strippedLines, stripDataview } = require('../../lib/processor');
const { ownName, sectionOf } = require('../../lib/run-sheet/notes');
const { statSection } = require('../../lib/run-sheet/systems/stat-section');
const { kindsOf } = require('../../lib/run-sheet/foes');
const { excerptFromMarkdown } = require('../../lib/excerpt');

const published = (md) => playerSafeMarkdown(md, { excludeCallouts: ['gm'] }).text;

describe('fenceMap: the renderer\'s reading of where fenced code is (#999)', () => {
  const lines = (md) => fenceMap(md).fenced.map((f, n) => (f ? n : -1)).filter((n) => n >= 0);
  it('a fence closes only on a bare run of its own mark, at least as long', () => {
    assert.deepStrictEqual(lines('````md\n```\nx\n````\nafter'), [0, 1, 2, 3]);
    assert.deepStrictEqual(lines('~~~\n```\nx\n~~~\nafter'), [0, 1, 2, 3]);
    assert.deepStrictEqual(lines('```\nx\n``` js\ny\n```\nafter'), [0, 1, 2, 3, 4]);
  });
  it('four spaces, or a backtick in a backtick opener\'s info, is no fence', () => {
    assert.deepStrictEqual(lines('Para\n\n    ```\nx\n    ```\n'), []);
    assert.deepStrictEqual(lines('``` a`b\nx\n'), []);
  });
  it('a fence in a callout or a list item ends with that block', () => {
    assert.deepStrictEqual(lines('> ```\n> x\n\nafter'), [0, 1]);
    assert.deepStrictEqual(lines('- a\n  ```\n  x\nnot\n'), [1, 2]);
  });
  it('a ``` inside an HTML comment is part of the comment', () => {
    assert.deepStrictEqual(lines('<!--\n```\n-->\nafter\n'), []);
  });
  it('counts lines as split(\'\\n\') does, CRLF included', () => {
    const { fenced, fences } = fenceMap('x\r\n```js\r\ny\r\n```\r\nz');
    assert.deepStrictEqual(fenced, [false, true, true, true, false]);
    assert.deepStrictEqual(fences, [{ start: 1, end: 4, info: 'js', markup: '```' }]);
  });
});

describe('the strips hide what the renderer prints as text (#999 leak table)', () => {
  it('a comment under a 4-space ``` (no fence) is cut', () => {
    const text = published('Para\n\n    ```\n<!-- SECRET -->\n    ```\nPublic\n');
    assert.ok(!text.includes('SECRET'), text);
    assert.ok(text.includes('Public'), text);
  });
  it('a comment after an opener with a backtick in its info (no fence) is cut', () => {
    const text = published('``` a`b\n<!-- SECRET -->\n```\nPublic\n');
    assert.ok(!text.includes('SECRET'), text);
  });
  it('a gm-only block after a comment holding ``` is cut', () => {
    const text = published('<!--\n```\n-->\n<!-- gm-only -->\nSECRET\n<!-- /gm-only -->\nShown\n');
    assert.ok(!text.includes('SECRET'), text);
    assert.ok(text.includes('Shown'), text);
  });
  it('a comment after a comment holding ``` is cut', () => {
    const text = published('<!--\n```\n-->\nShown <!-- SECRET -->\n');
    assert.ok(!text.includes('SECRET'), text);
    assert.ok(text.includes('Shown'), text);
  });
  it('CRLF: a closed fence, then a comment and a gm callout, cut as with LF', () => {
    const md = '```\r\ncode\r\n```\r\nPublic\r\n<!-- SECRET -->\r\n<!-- gm-only -->\r\nSECRET2\r\n<!-- /gm-only -->\r\n> [!gm]\r\n> SECRET3\r\n';
    const text = strippedLines(md, ['gm']).lines.join('\n');
    assert.ok(!/SECRET/.test(text), text);
    assert.ok(text.includes('Public'), text);
  });
  it('a gm callout in a ~~~ or ```` example is still cut, as it always was', () => {
    for (const md of ['~~~\n> [!gm]\n> SECRET\n~~~\nPublic\n', '````md\n```\n> [!gm]\n> SECRET\n````\nPublic\n']) {
      const text = published(md);
      assert.ok(!text.includes('SECRET'), text);
    }
  });
});

describe('a dataview block holding ``` in a string (#974)', () => {
  const md = '```dataviewjs\ndv.paragraph("```js\\nconst x = 1\\n```");\n```\n# The Mask\n\nPublic after.\n\n> [!gm]\n> SECRET\n';
  it('ends at its own closer: the text after it publishes, the callout after it is cut', () => {
    const text = published(md);
    assert.ok(text.includes('# The Mask'), text);
    assert.ok(text.includes('Public after.'), text);
    assert.ok(!text.includes('SECRET'), text);
    assert.ok(!text.includes('dv.paragraph'), text);
  });
  it('the run sheet reads the name after it', () => {
    assert.strictEqual(ownName({}, md), 'The Mask');
  });
  it('a longer closer, and a ~~~ dataview holding ```, close the block', () => {
    const longer = published('```dataviewjs\nconst s="```";\n`````\n## Heading\nPUB\n> [!gm]\n> SECRET\n');
    assert.ok(longer.includes('PUB') && !longer.includes('SECRET') && !longer.includes('const s'), longer);
    assert.strictEqual(stripDataview('~~~dataview\nLIST\n```\nmore\n~~~\nAfter'), '\nAfter');
  });
});

describe('the run sheet\'s heading readers read fences as the page does (#999)', () => {
  const nested = '````md\n```\n## Stats (example)\n# Example\n````\n';
  it('ownName skips a heading inside a ```` block holding ```, and reads one after a 4-space ``` (no fence)', () => {
    assert.strictEqual(ownName({}, `${nested}# The Mask\n`), 'The Mask');
    assert.strictEqual(ownName({}, 'Para\n\n    ```\n# The Mask\n'), 'The Mask');
  });
  it('statSection skips a stats heading inside a ```` block holding ```', () => {
    const got = statSection(`${nested}## Stats\nHP 12\n`);
    assert.strictEqual(got && got.md, 'HP 12');
  });
  it('notes\' sectionOf skips a heading inside a ```` block holding ```', () => {
    const body = '````\n```\n## GM Notes\nexample\n````\n## GM Notes\nreal\n';
    const sec = sectionOf(body, 'GM Notes', 2);
    assert.ok(sec && sec.start === 5, JSON.stringify(sec));
  });
  it('kindsOf skips a kind heading inside a ```` block holding ```', () => {
    const kinds = kindsOf('````md\n```\n## Fake Ghoul\nHP 1\n````\n## Ghoul\nHP 12\n');
    assert.deepStrictEqual(kinds.map((k) => k.title), ['Ghoul']);
  });
});

describe('excerpt: fenced code is never prose (#999)', () => {
  it('drops every line of a fenced block, a ```` one holding ``` included', () => {
    assert.strictEqual(excerptFromMarkdown('```js\ncode words\n```\nAfter text.'), 'After text.');
    assert.strictEqual(excerptFromMarkdown('````md\n```\ninner words\n```\n````\nAfter text.'), 'After text.');
  });
  it('a 4-space ``` is no fence', () => {
    assert.strictEqual(excerptFromMarkdown('Para words.\n\n    ```\n'), 'Para words.');
  });
});

describe('a dataview opener inside a %% comment is hidden with the comment (#974 review)', () => {
  it('the text after the comment still publishes', () => {
    const text = published('%%\n```dataview\n%%\n\n## Public\n');
    assert.ok(text.includes('## Public'), text);
  });
});

describe('a withheld heading cut with a comment is put back even when a fence opener above it was cut too (#999)', () => {
  it('the text after the comment stays withheld', () => {
    const md = '- Public\n``` a`b\n<!--\n> ```\n````\n## GM Notes\n\t```\n<!-- note -->\nSECRET after\n';
    const text = playerSafeMarkdown(md, { excludeCallouts: ['gm'], excludeSections: ['GM Notes'] }).text;
    assert.ok(!text.includes('SECRET'), text);
    assert.ok(text.includes('Public'), text);
  });
});

describe('a fence line inside a %% comment is no fence (#999)', () => {
  it('fenceMap reads past it', () => {
    assert.deepStrictEqual(fenceMap('%%\n```\n%%\nafter\n').fenced, [false, false, false, false, false]);
    assert.deepStrictEqual(fenceMap('x %% ```\n%% y\n').fenced, [false, false, false]);
  });
  it('a %% in a fence is code, and a comment open before a fence runs through it', () => {
    assert.deepStrictEqual(fenceMap('```\n%%\n```\nafter\n').fenced, [true, true, true, false, false]);
  });
  it('a gm-only block after a comment holding ``` is cut', () => {
    const text = published('%%\n```\n%%\n<!-- gm-only -->\nSECRET\n<!-- /gm-only -->\nShown\n');
    assert.ok(!text.includes('SECRET'), text);
    assert.ok(text.includes('Shown'), text);
  });
});

describe('a margin heading read only by the put-back fallback ends no withheld section (#999)', () => {
  it('the text after the comment stays withheld', () => {
    const md = 'A %% x\nB\n## GM Notes\n`````\n# Pub\n%% SECRET %%\n';
    const text = playerSafeMarkdown(md, { excludeSections: ['GM Notes'] }).text;
    assert.ok(!text.includes('SECRET'), text);
  });
});
