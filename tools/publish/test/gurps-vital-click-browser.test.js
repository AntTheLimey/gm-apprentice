'use strict';
// A GURPS sheet's HP and FP boxes, by real input (#888). They are text boxes with a number keypad, as the run sheet's
// figures are: a click anywhere across one places the cursor, a turn of the mouse wheel over a focused one never steps
// it, and only typing changes the figure, a minus sign included. Linux CI runs this; the Mac's Chrome hides a number
// box's spinner until hover, so a Mac run alone would pass either way. Skipped without
// Chrome or Chromium (set GM_TEST_CHROME), except on CI.
const { describe, it, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const matter = require('gray-matter');
const { buildPc } = require('./helpers/pc-vault');
const { browserSkip } = require('./helpers/browser');
const { withPage } = require('./helpers/cdp');

describe('a GURPS sheet\'s HP box, clicked and typed in a browser', { skip: browserSkip() }, () => {
  let pc;
  after(() => { if (pc) fs.rmSync(pc.root, { recursive: true, force: true, maxRetries: 3 }); });

  it('clicks across the box leave HP as it was; typing -3 sets it and the sheet reads it', async () => {
    const body = matter(fs.readFileSync(path.join(__dirname, 'fixtures', 'gurps', 'gurps-ronnie.md'), 'utf8')).content;
    const log = console.log; const warn = console.warn;
    console.log = () => {}; console.warn = () => {};
    try { pc = buildPc('gurps-4e', body, { 'player_site.features.live_stats': true }, { assumeKv: true }); } finally { console.log = log; console.warn = warn; }
    const file = path.join(pc.out, 'characters', 'pcs', 'test-hero.html');
    await withPage({ width: 1280, height: 800 }, async (page) => {
      await page.goto(`file://${file.replace(/\\/g, '/').replace(/^(?=[A-Za-z]:)/, '/')}`);
      const box = '[data-gl-vital="hp"]';
      await page.waitFor(`Boolean(document.querySelector(${JSON.stringify(box)}))`, 10000);
      // the page laid out and settled before the clicks are aimed: loaded, the box where it was a moment ago, and the
      // box itself at its centre (a click aimed while late fonts or pictures moved it met whatever came under it)
      await page.waitFor(`document.readyState === "complete" && (() => {
        const e = document.querySelector(${JSON.stringify(box)}); const r = e.getBoundingClientRect();
        const at = [Math.round(r.left), Math.round(r.top), Math.round(r.width)].join(',');
        const still = window.__vitalAt === at; window.__vitalAt = at;
        const top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
        return still && (top === e || e.contains(top));
      })()`, 10000);
      const before = await page.evaluate(`document.querySelector(${JSON.stringify(box)}).value`);
      assert.match(before, /^\d+$/, 'the box starts at the sheet\'s HP');
      // the middle, and where a spinner sits (3/4 across and at the right edge)
      const { width } = await page.box(box);
      for (const at of [0.5, 0.75, 0.92]) {
        const r = await page.click(box, { offsetX: width * at });
        assert.ok(r.inView && r.hit, `click ${box}: ${JSON.stringify(r)}`);
      }
      const after3 = await page.evaluate(`(() => { const e = document.querySelector(${JSON.stringify(box)}); return { value: e.value, focused: document.activeElement === e }; })()`);
      assert.deepStrictEqual(after3, { value: before, focused: true }, 'three clicks across the box placed the cursor and changed nothing');
      await page.evaluate(`document.querySelector(${JSON.stringify(box)}).select()`);
      await page.type('-3');
      await page.waitFor('!document.querySelector(".gl-badge-reeling").hidden', 3000);
      assert.equal(await page.evaluate(`document.querySelector(${JSON.stringify(box)}).value`), '-3');
      // letters typed into the box never show: the box keeps the figure the sheet uses
      await page.type('a5b');
      assert.equal(await page.evaluate(`document.querySelector(${JSON.stringify(box)}).value`), '-35');
      // a box emptied and left shows the figure in use again, not a blank
      await page.evaluate(`document.querySelector(${JSON.stringify(box)}).select()`);
      await page.type('x');
      assert.equal(await page.evaluate(`document.querySelector(${JSON.stringify(box)}).value`), '');
      await page.evaluate(`document.querySelector(${JSON.stringify(box)}).blur()`);
      assert.equal(await page.evaluate(`document.querySelector(${JSON.stringify(box)}).value`), '-35');
    });
  });
});
