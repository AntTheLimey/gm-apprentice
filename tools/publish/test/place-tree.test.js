'use strict';
const { describe, it } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { placeTree, placeChain } = require('../lib/place-tree');
const { renderLocationsPage } = require('../lib/templates/index-page');
const { render } = require('./fixtures/place-tree/render');

const note = (rel, parent) => ({ rel, parent });
function world(list) {
  const by = new Map(list.map((n) => [n.rel, n]));
  return { parentOf: (n) => (n.parent ? by.get(n.parent) || null : null) };
}
const names = (node) => node.children.map((c) => [c.note.rel, names(c)]);

describe('placeTree', () => {
  const overview = note('Overview');
  it('tree hangs child of hidden parent on grandparent', () => {
    const city = note('City', 'Overview');
    const inn = note('Inn', 'City');
    const cellar = note('Cellar', 'Inn');
    const { parentOf } = world([overview, city, inn, cellar]);
    const tree = placeTree([city, inn, cellar], { overview, parentOf, publishes: (n) => n !== inn });
    assert.strictEqual(tree.note, overview);
    assert.deepStrictEqual(names(tree), [['City', [['Cellar', []]]]]);
  });
  it('hidden name absent from tree output', () => {
    const a = note('Secret Lair', 'Overview');
    const b = note('Cave', 'Secret Lair');
    const { parentOf } = world([overview, a, b]);
    const tree = placeTree([a, b], { overview, parentOf, publishes: (n) => n !== a });
    assert.ok(!JSON.stringify(names(tree)).includes('Secret Lair'));
    assert.deepStrictEqual(names(tree), [['Cave', []]]);
  });
  it('cycle in parent_location ends', () => {
    const a = note('A', 'B'); const b = note('B', 'A'); const s = note('Self', 'Self');
    const { parentOf } = world([a, b, s]);
    const tree = placeTree([a, b, s], { overview, parentOf });
    assert.deepStrictEqual(names(tree), [['A', []], ['B', []], ['Self', []]]);
    assert.deepStrictEqual(placeChain(a, { parentOf }).map((n) => n.rel), ['A', 'B']);
  });
  it('a long chain is walked whole, so a deep place still finds its nearest published ancestor', () => {
    const list = Array.from({ length: 20 }, (_, i) => note(`P${i}`, i ? `P${i - 1}` : null));
    const { parentOf } = world(list);
    assert.strictEqual(placeChain(list[19], { parentOf }).length, 20);
    const tree = placeTree(list, { overview, parentOf, publishes: (n) => n === list[0] || n === list[19] });
    assert.deepStrictEqual(names(tree), [['P0', [['P19', []]]]]);
  });
  it('a cycle longer than 12 places keeps every place', () => {
    const list = Array.from({ length: 15 }, (_, i) => note(`C${i}`, `C${(i + 1) % 15}`));
    const { parentOf } = world(list);
    const tree = placeTree(list, { overview, parentOf });
    const all = []; const walk = (n) => { for (const c of n.children) { all.push(c.note.rel); walk(c); } };
    walk(tree);
    assert.deepStrictEqual(all.sort(), list.map((n) => n.rel).sort());
  });
  it('a place whose chain reaches the Overview hangs from the root', () => {
    const top = note('Top', 'Overview');
    const { parentOf } = world([overview, top]);
    assert.deepStrictEqual(names(placeTree([top, overview], { overview, parentOf })), [['Top', []]]);
  });
});

describe('Locations index on the place tree', () => {
  it('location index output unchanged for the benchmark campaign shape', () => {
    const want = fs.readFileSync(path.join(__dirname, 'fixtures', 'place-tree', 'locations-index.html'), 'utf8').replace(/\r\n/g, '\n');
    assert.strictEqual(render(), want);
  });
  it('places in a parent cycle are listed, not dropped', () => {
    const loc = (title, parent) => ({ title, displayTitle: title, outputPath: `locations/${title}.html`,
      frontmatter: { type: 'location', parent_location: `[[${parent}]]` }, markdown: '' });
    const html = renderLocationsPage([loc('LoopA', 'LoopB'), loc('LoopB', 'LoopA')], 'locations', {}, null);
    assert.match(html, /LoopA\.html/);
    assert.match(html, /LoopB\.html/);
  });
});
