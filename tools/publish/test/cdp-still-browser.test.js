'use strict';
// The browser helper's `still`: a real click on something the page is still moving waits until it stops.
const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { browserSkip } = require('./helpers/browser');
const { withPage } = require('./helpers/cdp');

// A button that slides 300 px over half a second from the moment `go()` is called.
const PAGE = `data:text/html,${encodeURIComponent(`<!doctype html><style>body{margin:0}button{position:absolute;top:20px;left:0;width:60px;height:30px;transition:left .5s linear}</style>
<button onclick="window.hit = (window.hit || 0) + 1">x</button><script>window.go = () => { document.querySelector('button').style.left = '300px'; };</script>`)}`;

describe('the browser helper waits for a moving element', { skip: browserSkip() }, () => {
  it('a click measured mid-slide misses; after still() it lands', async () => {
    await withPage({ width: 600, height: 300 }, async (page) => {
      const slide = async () => {
        await page.goto(PAGE);
        await page.waitFor('!!window.go');
        await page.evaluate('document.body.offsetWidth, window.go()');
      };
      await slide();
      await page.click('button', { holdMs: 150 });
      assert.equal(await page.evaluate('window.hit || 0'), 0, 'the slide outruns a click that does not wait');
      await slide();
      await page.still('button');
      await page.click('button', { holdMs: 150 });
      assert.equal(await page.evaluate('window.hit'), 1);
    });
  });
  it('says so when the element never stops, or is not there', async () => {
    await withPage({ width: 600, height: 300 }, async (page) => {
      await page.goto(PAGE);
      await page.waitFor('!!window.go');
      await assert.rejects(page.still('#none', { ms: 300 }), /did not stand still/);
    });
  });
});
