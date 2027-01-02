'use strict';
// isCrew (lib/crew.js): a Blades crew sheet is `type: pc` with `sheet_kind: crew`, and no PC list counts it.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { parseNote } = require('../lib/frontmatter');
const { isCrew } = require('../lib/crew');

const FIXTURE = path.join(__dirname, 'fixtures', 'fitd-vault', 'Characters');

test('the fixture crew is a crew; its scoundrels are not', () => {
  const fm = (rel) => parseNote(fs.readFileSync(path.join(FIXTURE, rel), 'utf8')).data;
  assert.strictEqual(isCrew(fm('Crew/The Silk Lanterns.md')), true);
  for (const pc of ['Marta Greaves', 'Nyra Vale', 'Tobin Fell']) assert.strictEqual(isCrew(fm(`PCs/${pc}.md`)), false, pc);
});

test('only sheet_kind: crew counts, spaced or capitalised', () => {
  assert.strictEqual(isCrew({ type: 'pc', sheet_kind: ' Crew ' }), true);
  for (const fm of [{ type: 'pc' }, { type: 'pc', sheet_kind: '' }, { type: 'pc', sheet_kind: 'character' },
    { type: 'pc', sheet_kind: ['crew'] }, { type: 'pc', crew: true }, {}, null, undefined]) {
    assert.strictEqual(isCrew(fm), false, JSON.stringify(fm));
  }
});
