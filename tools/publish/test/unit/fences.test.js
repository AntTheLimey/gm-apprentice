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
    assert.deepStrictEqual(fences, [{ start: 1, end: 4, info: 'js', markup: '```', closed: true }]);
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

// Fail closed (PRENTICE, review of PR1): a half-deleted code block is an ordinary typo. Below a fence that never closes
// the strips obey every hiding marker as if the lines were not code; a closed fence's contents stay code.
describe('below a fence that never closes, hidden text stays hidden (#999)', () => {
  const { createMarks, markKinds, withoutMarked } = require('../../lib/gm-marks');
  const SHAPES = {
    'gm-only block': 'The inn is quiet.\n```\nSomething half-typed\n\n<!-- gm-only -->\nSECRET\n<!-- /gm-only -->\n',
    'gm callout': 'The inn is quiet.\n```\nSomething half-typed\n\n> [!gm]\n> SECRET\n',
    'spoiler block': 'The inn is quiet.\n~~~\nhalf\n<!-- spoiler -->\nSECRET\n<!-- /spoiler -->\n',
    'HTML comment': 'The inn is quiet.\n````\nhalf\n<!-- SECRET -->\n',
    '%% comment': 'The inn is quiet.\n```\nhalf\n%% SECRET %%\n',
    'in a list item': '- item\n  ```\n  half\n<!-- gm-only -->\nSECRET\n<!-- /gm-only -->\n',
  };
  for (const [name, md] of Object.entries(SHAPES)) {
    it(`a ${name} is cut, and the text above publishes`, () => {
      const text = published(md);
      assert.ok(!text.includes('SECRET'), text);
      assert.ok(/inn is quiet|item/.test(text), text);
      assert.ok(!strippedLines(md.replace(/\n/g, '\r\n'), ['gm']).lines.join('\n').includes('SECRET'));
    });
    it(`a ${name} is marked hidden on the GM site`, () => {
      const marks = createMarks();
      const text = playerSafeMarkdown(md, { excludeCallouts: ['gm'], mark: { marks, show: new Set(markKinds()) } }).text;
      assert.ok(!withoutMarked(text, marks).includes('SECRET'), text);
    });
  }
  it('the unclosed fence is still reported', () => {
    const r = playerSafeMarkdown(SHAPES['gm-only block'], { excludeCallouts: ['gm'] });
    assert.ok(r.openFence && r.openFence.line === 1, JSON.stringify(r.openFence));
  });
  it('a closed fence\'s contents stay code', () => {
    const text = published('```\n<!-- gm-only -->\nEXAMPLE\n<!-- /gm-only -->\n> [!gm]\n> EXAMPLE2\n```\nShown\n');
    assert.ok(text.includes('EXAMPLE') && text.includes('EXAMPLE2'), text);
  });
});

describe('a %% in inline code inside a dataview query counts as the comment strip counts it (Codex, #999)', () => {
  it('the sentence main hid stays hidden', () => {
    const md = '```dataviewjs\ndv.paragraph("```");\nconst literal = `%%`;\n// %% private notes below\n```\nThe cult meets beneath the old chapel.\n%%\nPublic text.\n';
    const text = published(md);
    assert.ok(!text.includes('cult'), text);
  });
});

describe('a withheld heading cut with a comment below a fence that never closes is put back (#999)', () => {
  it('the text after the comment stays withheld', () => {
    const md = '   ```\n## Public\nText\n// %% note\n## GM Notes\n%% SECRET %%\n';
    const text = playerSafeMarkdown(md, { excludeSections: ['GM Notes'] }).text;
    assert.ok(!text.includes('SECRET'), text);
  });
});

// PRENTICE's recheck: a fence its list item ends is closed by the item; only a fence that runs to the end of the note is
// unclosed. A lone marker shown in such an example is code, and the text after the list publishes.
describe('a fence its container ends is closed (#999)', () => {
  for (const md of ['How to hide text:\n\n- Wrap it:\n  ```\n  <!-- gm-only -->\n- Then publish.\n\nPUBLIC after the list.\n',
    '- A query:\n  ```dataview\n  LIST %% note\n- next\n\nPUBLIC tail.\n']) {
    it(JSON.stringify(md), () => {
      const r = playerSafeMarkdown(md, { excludeCallouts: ['gm'] });
      assert.ok(r.text.includes('PUBLIC'), r.text);
      assert.strictEqual(r.openFence, null);
      assert.ok(strippedLines(md.replace(/\n/g, '\r\n'), ['gm']).lines.join('\n').includes('PUBLIC'));
    });
  }
  it('a list item fence that runs to the end of the note is unclosed', () => {
    const text = published('- item\n  ```\n  half\n  <!-- gm-only -->\n  SECRET\n');
    assert.ok(!text.includes('SECRET'), text);
  });
});

describe('Codex recheck of the container-ended fence (#999)', () => {
  it('a literal %% in a fence its list item ends is code: the real comment after it hides its text', () => {
    for (const md of ['- Example:\n  ```\n  Literal %% token\n- next\n\n%%\nKEEPER SECRET\n%%\nPublic.\n',
      '> ```\n> Literal %% token\n\n%%\nKEEPER SECRET\n%%\nPublic.\n']) {
      const text = published(md);
      assert.ok(!text.includes('KEEPER SECRET'), text);
      assert.ok(text.includes('Public.'), text);
    }
  });
  it('a backtick line indented past the item\'s content is no closer: a fence to the end of the note fails closed', () => {
    const md = '- ```text\n  %% SECRET %%\n      ```\n';
    assert.deepStrictEqual(fenceMap(md).fences.map((f) => f.closed), [false]);
    const r = playerSafeMarkdown(md, { excludeCallouts: ['gm'] });
    assert.ok(!r.text.includes('SECRET'), r.text);
  });
  it('a %% pair in a removed query, the second in backticks, leaves no comment open', () => {
    for (const md of ['~~~dataviewjs\n// %% example `%%`\n~~~\nPublic one.\n\nPublic two.\n',
      '```dataviewjs\ndv.p("```");\n// %% example `%%`\n```\nPublic one.\n\nPublic two.\n']) {
      const text = published(md);
      assert.ok(text.includes('Public one.') && text.includes('Public two.'), JSON.stringify(md) + text);
    }
  });
});

// CodeRabbit on #1032: both inputs verbatim from its comments.
describe('a hiding marker in a removed dataview query carries what the strips leave open (CodeRabbit, #1032)', () => {
  it('an HTML comment closer between gm-only markers is cut with the block, so the comment stays open', () => {
    const text = published('```dataviewjs\ndv.p("```");\n<!--\n<!-- gm-only -->\n-->\n<!-- /gm-only -->\n```\nSECRET\n');
    assert.ok(!text.includes('SECRET'), text);
  });
  it('an inline closer ends no standalone opener, so the block stays open to its own closer', () => {
    const text = published('```dataviewjs\ndv.p("```");\n<!-- gm-only -->\ntext <!-- /gm-only -->\n```\nSECRET\n<!-- /gm-only -->\n');
    assert.ok(!text.includes('SECRET'), text);
  });
  it('the reverse: a standalone closer still clears the block, and text after it publishes', () => {
    const text = published('```dataviewjs\ndv.p("```");\n<!-- gm-only -->\nhidden\n<!-- /gm-only -->\n```\nPUBLIC\n');
    assert.ok(text.includes('PUBLIC'), text);
  });
});

describe('a %% inside an HTML comment opens no percent comment (CodeRabbit, #1032)', () => {
  it('the closed fence after it is still a fence, so its example heading is no kind', () => {
    const md = '<!-- %% -->\n```md\n## Fake Ghoul\nHP 1\n```\n## Ghoul\nHP 12';
    assert.deepStrictEqual(kindsOf(md).map((k) => k.title), ['Ghoul']);
    assert.deepStrictEqual(fenceMap(md).fenced, [false, true, true, true, true, false, false]);
  });
  it('the reverse: a %% comment still hides a fence line inside it', () => {
    assert.deepStrictEqual(fenceMap('%%\n```\n%%\nafter\n').fenced, [false, false, false, false, false]);
  });
});

describe('a fenced example gives no HP or stat text to the kind or the block (CodeRabbit, #1032)', () => {
  const body = '## Ghoul\nHP 12\n````md\n```\n## Example Ghoul\nHP 1\n````\n';
  it('a group note\'s kind keeps its own HP lines only', () => {
    const [k] = kindsOf(body);
    assert.deepStrictEqual(k.lines.filter((l) => l !== ''), ['HP 12']);
  });
  it('a kind with only a fenced HP has none', () => {
    const [k] = kindsOf('## Ghoul\n````md\nHP 1\n````\n**A bold note.**\n');
    assert.ok(!k.lines.some((l) => /HP/.test(l)), JSON.stringify(k));
  });
  it('the stat section\'s text leaves the example out', () => {
    const sec = statSection('### Stats\nHP 12\n````md\n```\n### Example\nHP 1\n````\n');
    assert.strictEqual(sec.md, 'HP 12');
  });
});

describe('a note\'s heading is looked for after its comments are stripped (CodeRabbit, #1032)', () => {
  it('<!-- draft --># The Mask names the note', () => {
    assert.strictEqual(ownName({}, '<!-- draft --># The Mask\n'), 'The Mask');
  });
});
