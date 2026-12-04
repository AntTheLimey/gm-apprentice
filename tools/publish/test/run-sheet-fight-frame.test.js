'use strict';
// fight-frame.js and redraw.js: the fight's frame and the redraw loop, shared by `/` (gm.js) and the Stage (Stage fight
// plan, Tasks 4 and 5). Their behaviour on `/` is pinned by the layout and fight browser suites; this holds the measures
// and the load order.
const { describe, it } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const WEB = path.join(__dirname, '..', 'lib', 'run-sheet', 'web');
const FF = require(path.join(WEB, 'fight-frame.js'));

describe('fight-frame: the acting panel beside the order', () => {
  it('the order\'s least width is 560, its cap 860, the panel\'s working width 420', () => {
    assert.deepStrictEqual([FF.ORDER_FLOOR, FF.ORDER_CAP, FF.ACT_W], [560, 860, 420]);
  });
  it('beside once the width holds the order\'s least and the panel', () => {
    assert.deepStrictEqual(FF.beside(979, 560), { beside: false, ordw: 979 });
    assert.deepStrictEqual(FF.beside(980, 560), { beside: true, ordw: 560 });
  });
  it('beside, the order takes what the panel leaves, up to its cap, never under its least', () => {
    assert.deepStrictEqual(FF.beside(1100, 560), { beside: true, ordw: 680 });
    assert.deepStrictEqual(FF.beside(1600, 560), { beside: true, ordw: 860 });
    assert.deepStrictEqual(FF.beside(1600, 900), { beside: true, ordw: 900 });
  });
});

describe('the files', () => {
  it('redraw.js parses and is browser only', () => {
    const src = fs.readFileSync(path.join(WEB, 'redraw.js'), 'utf8');
    const ctx = {};
    vm.runInNewContext(src, ctx);
    assert.strictEqual(ctx.RunSheetRedraw, undefined, 'nothing without a window');
  });
  it('gm.html loads the shared scripts after state.js and before gm.js', () => {
    const html = fs.readFileSync(path.join(WEB, 'gm.html'), 'utf8');
    const at = (f) => html.indexOf(`src="/web/${f}"`);
    for (const f of ['side-colours.js', 'page-common.js', 'redraw.js', 'fight-frame.js']) {
      assert.ok(at(f) > at('state.js') && at(f) < at('gm.js'), f);
    }
  });
});
