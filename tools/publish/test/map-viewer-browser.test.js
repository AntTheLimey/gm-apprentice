'use strict';
// Maps open full screen (maps, 1.14.0), by real input in a real browser: a click on a map card opens the viewer, the
// wheel zooms and a drag pans; on the GM site a toggle lays the GM layer over the map (or swaps the twin in) at the same
// size; an interactive map opens in a sandboxed frame. The player site carries no toggle and no GM picture or page.
// Skipped without Chrome or Chromium (set GM_TEST_CHROME), except on CI.
const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { buildBoth, allFiles } = require('./helpers/gm-build');
const { makePng } = require('./helpers/make-png');
const { browserSkip } = require('./helpers/browser');
const { withPage } = require('./helpers/cdp');

const map = (fm) => `---\ntype: document\ndoc_type: map\n${fm}---\n\nA map.\n`;
// The page says it ran, then what it could reach: a sandbox without allow-same-origin gives it an opaque origin, so
// the parent's document, its storage and its cookies are closed to it (a file:// page outside a sandbox may use storage).
const PROBE = `const r = [];
for (const [k, f] of [['parent', () => parent.document.title], ['storage', () => localStorage.getItem('x')], ['cookie', () => document.cookie]]) {
  try { f(); r.push(k + ':open'); } catch (e) { r.push(k + ':closed'); }
}
parent.postMessage('reach:' + r.join(','), '*');`;
const PAGE_TEXT = (who) => `<!doctype html><title>${who}</title><script>parent.postMessage('ran:${who}', '*');${PROBE}</script><p>${who}</p>`;
const VAULT = {
  'Locations/Inn.md': '---\ntype: location\n---\n\nAn inn.\n',
  'Locations/Harbour.md': '---\ntype: location\n---\n\nA harbour.\n',
  'Locations/Star.md': '---\ntype: location\n---\n\nA star.\n',
  'Documents/Inn_Plan.md': map('name: Inn plan\nmap_of: "[[Inn]]"\nportrait: inn-player.png\n'),
  'Documents/Inn_Plan_GM.md': map('player_version: "[[Inn_Plan]]"\nportrait: inn-gm-secret.png\npublish: false\n'),
  'Documents/Harbour_Chart.md': map('name: Harbour chart\nmap_of: "[[Harbour]]"\nportrait: harbour.png\n'),
  'Documents/Harbour_Chart_GM.md': map('player_version: "[[Harbour_Chart]]"\nkeeper_overlay: true\nportrait: harbour-layer-secret.png\npublish: false\n'),
  'Documents/Star_Map.md': map('name: Star map\nmap_of: "[[Star]]"\nportrait: star-player.html\n'),
  'Documents/Star_Map_GM.md': map('player_version: "[[Star_Map]]"\nportrait: star-gm-secret.html\npublish: false\n'),
  '_attachments/inn-player.png': makePng(1600, 1200),
  '_attachments/inn-gm-secret.png': makePng(800, 600),
  '_attachments/harbour.png': makePng(1600, 1200),
  '_attachments/harbour-layer-secret.png': makePng(1600, 1200),
  '_attachments/star-player.html': PAGE_TEXT('player'),
  '_attachments/star-gm-secret.html': PAGE_TEXT('gm'),
};

const url = (file) => `file://${file.replace(/\\/g, '/').replace(/^(?=[A-Za-z]:)/, '/')}`;
const rectOf = (sel) => `(() => { const e = document.querySelector(${JSON.stringify(sel)}); const r = e.getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height, vis: getComputedStyle(e).visibility, shown: r.width > 0 }; })()`;

describe('Maps open full screen in a browser', { skip: browserSkip() }, () => {
  let s;
  before(() => { s = buildBoth(VAULT); });
  after(() => { if (s) s.cleanup(); });

  const open = async (page, site, rel, cardSel) => {
    await page.goto(url(path.join(site.dir, ...rel.split('/'))));
    await page.waitFor(`document.readyState === 'complete' && Boolean(document.querySelector(${JSON.stringify(cardSel)}))`, 10000);
    const r = await page.click(cardSel);
    assert.ok(r.hit, `the card is under the click: ${JSON.stringify(r)}`);
    await page.waitFor(`document.querySelector('.lightbox-overlay').classList.contains('open')`, 5000);
  };

  it('a click opens the map full screen; the wheel zooms about the pointer and a drag pans; it closes on Escape', async () => {
    await withPage({ width: 1280, height: 800 }, async (page) => {
      await open(page, s.player, 'locations/inn.html', '.map-card img');
      await page.waitFor(`document.querySelector('.lightbox-map > img').complete && document.querySelector('.lightbox-map > img').naturalWidth > 0`, 5000);
      const src = await page.evaluate(`document.querySelector('.lightbox-map > img').getAttribute('src')`);
      assert.match(src, /inn-player\.png$/);
      const at1 = await page.evaluate(rectOf('.lightbox-map > img'));
      assert.ok(at1.w > 600, `the map fills the screen (${at1.w}px wide)`);
      const cx = at1.x + at1.w / 2; const cy = at1.y + at1.h / 2;
      await page.wheel(cx, cy, -300);
      const zoomed = await page.evaluate(rectOf('.lightbox-map > img'));
      assert.ok(zoomed.w > at1.w * 1.3, `the wheel zoomed in (${at1.w} -> ${zoomed.w})`);
      // zoomed about the pointer: the centre stays where it was
      assert.ok(Math.abs(zoomed.x + zoomed.w / 2 - cx) < 2 && Math.abs(zoomed.y + zoomed.h / 2 - cy) < 2, 'zoom keeps the point under the pointer');
      await page.drag(cx, cy, cx - 120, cy - 70);
      const panned = await page.evaluate(rectOf('.lightbox-map > img'));
      assert.ok(Math.abs(panned.x - (zoomed.x - 120)) < 3 && Math.abs(panned.y - (zoomed.y - 70)) < 3, `a drag pans (${zoomed.x},${zoomed.y} -> ${panned.x},${panned.y})`);
      assert.ok(await page.evaluate(`document.querySelector('.lightbox-overlay').classList.contains('open')`), 'a drag does not close the viewer');
      assert.equal(await page.evaluate(`document.querySelectorAll('.lightbox-gm-toggle').length`), 0, 'the player site has no GM toggle');
      // zoomed far in, the map covers the corner, and Close still takes the click
      for (let i = 0; i < 4; i++) await page.wheel(cx, cy, -300);
      assert.ok(await page.evaluate(`(() => { const b = document.querySelector('.lightbox-close').getBoundingClientRect(); return document.elementFromPoint(b.x + b.width / 2, b.y + b.height / 2) === document.querySelector('.lightbox-close'); })()`), 'Close sits above the zoomed map');
      await page.key('Escape');
      await page.waitFor(`!document.querySelector('.lightbox-overlay').classList.contains('open')`, 3000);
    });
  });

  it('GM site: the toggle swaps a twin in at the map\'s own size', async () => {
    await withPage({ width: 1280, height: 800 }, async (page) => {
      await open(page, s.gm, 'locations/inn.html', '.map-card img');
      await page.waitFor(`Boolean(document.querySelector('.lightbox-gm-toggle'))`, 3000);
      const base = await page.evaluate(rectOf('.lightbox-map > img:not(.lightbox-layer)'));
      assert.equal(await page.evaluate(`document.querySelector('.lightbox-layer').hidden`), true, 'the layer starts off');
      await page.click('.lightbox-gm-toggle');
      const on = await page.evaluate(`({ layer: ${rectOf('.lightbox-layer')}, base: ${rectOf('.lightbox-map > img:not(.lightbox-layer)')}, src: document.querySelector('.lightbox-layer').getAttribute('src') })`);
      assert.match(on.src, /inn-gm-secret\.png$/);
      assert.ok(on.layer.shown && Math.abs(on.layer.w - base.w) < 1 && Math.abs(on.layer.h - base.h) < 1 && Math.abs(on.layer.x - base.x) < 1, `same size (${on.layer.w}x${on.layer.h} vs ${base.w}x${base.h})`);
      assert.equal(on.base.vis, 'hidden', 'a twin takes the map\'s place');
      await page.click('.lightbox-gm-toggle');
      assert.equal(await page.evaluate(`document.querySelector('.lightbox-layer').hidden`), true);
    });
  });

  it('GM site: an overlay lies over the map, which stays', async () => {
    await withPage({ width: 1280, height: 800 }, async (page) => {
      await open(page, s.gm, 'locations/harbour.html', '.map-card img');
      await page.click('.lightbox-gm-toggle');
      const on = await page.evaluate(`({ layer: ${rectOf('.lightbox-layer')}, base: ${rectOf('.lightbox-map > img:not(.lightbox-layer)')} })`);
      assert.ok(on.layer.shown && on.base.vis === 'visible', 'the map stays under the layer');
      assert.ok(Math.abs(on.layer.w - on.base.w) < 1 && Math.abs(on.layer.h - on.base.h) < 1);
    });
  });

  it('an interactive map opens in a sandboxed frame; the GM site\'s toggle swaps the GM half\'s page in, the player site has none', async () => {
    for (const [name, site] of [['player', s.player], ['gm', s.gm]]) {
      await withPage({ width: 1280, height: 800 }, async (page) => {
        await page.goto(url(path.join(site.dir, 'locations', 'star.html')));
        await page.waitFor(`document.readyState === 'complete' && Boolean(document.querySelector('.map-card .map-open'))`, 10000);
        assert.equal(await page.evaluate(`document.querySelector('.map-open').getAttribute('rel')`), 'noopener');
        assert.match(await page.evaluate(`document.querySelector('.map-open').getAttribute('href')`), /star-player\.html$/, 'the Open link points at the player page');
        await page.evaluate(`window.__said = []; addEventListener('message', (e) => window.__said.push(String(e.data)));`);
        await page.click('.map-card .map-open');
        await page.waitFor(`Boolean(document.querySelector('.lightbox-overlay iframe'))`, 5000);
        const f = await page.evaluate(`({ sandbox: document.querySelector('.lightbox-overlay iframe').getAttribute('sandbox'), src: document.querySelector('.lightbox-overlay iframe').getAttribute('src'), img: ${rectOf('.lightbox-map > img')}.shown })`);
        assert.equal(f.sandbox, 'allow-scripts');
        assert.match(f.src, /star-player\.html$/, 'the player half\'s page opens first');
        assert.equal(f.img, false);
        await page.waitFor(`window.__said.includes('ran:player') && window.__said.some((m) => m.startsWith('reach:'))`, 5000);
        // at run time, not only by its attribute: the frame's page reaches none of the site's document, storage or cookies
        assert.equal(await page.evaluate(`window.__said.find((m) => m.startsWith('reach:'))`), 'reach:parent:closed,storage:closed,cookie:closed');
        const toggles = await page.evaluate(`document.querySelectorAll('.lightbox-gm-toggle').length`);
        if (name === 'player') assert.equal(toggles, 0, 'no toggle on the player site');
        else {
          assert.equal(toggles, 1);
          await page.click('.lightbox-gm-toggle');
          await page.waitFor(`window.__said.includes('ran:gm')`, 5000);
          assert.match(await page.evaluate(`document.querySelector('.lightbox-overlay iframe').getAttribute('src')`), /star-gm-secret\.html$/);
          await page.click('.lightbox-gm-toggle');
          assert.match(await page.evaluate(`document.querySelector('.lightbox-overlay iframe').getAttribute('src')`), /star-player\.html$/, 'toggled off, the player page is back');
        }
        await page.key('Escape');
        await page.waitFor(`!document.querySelector('.lightbox-overlay iframe')`, 3000);
        assert.ok(await page.evaluate(`document.activeElement === document.querySelector('.map-open')`), 'focus returns to the Open link');
      });
    }
  });

  it('a map card is reached by keyboard: Tab focuses it, Enter or Space opens it, Escape closes and gives focus back', async () => {
    await withPage({ width: 1280, height: 800 }, async (page) => {
      await page.goto(url(path.join(s.player.dir, 'locations', 'inn.html')));
      await page.waitFor(`document.readyState === 'complete' && Boolean(document.querySelector('.map-card'))`, 10000);
      for (const key of ['Enter', ' ']) {
        let focused = false;
        for (let i = 0; i < 60 && !focused; i++) {
          await page.key('Tab');
          focused = await page.evaluate(`document.activeElement === document.querySelector('.map-card')`);
        }
        assert.ok(focused, 'Tab reaches the card');
        await page.key(key);
        await page.waitFor(`document.querySelector('.lightbox-overlay').classList.contains('open')`, 3000);
        await page.key('Escape');
        await page.waitFor(`!document.querySelector('.lightbox-overlay').classList.contains('open')`, 3000);
        assert.ok(await page.evaluate(`document.activeElement === document.querySelector('.map-card')`), 'focus returns to the card');
      }
    });
  });

  it('player site: no toggle, no GM picture or page anywhere, and only the player half\'s page is copied', () => {
    const files = s.player.files().map((f) => path.relative(s.player.dir, f).replace(/\\/g, '/'));
    assert.ok(files.some((f) => /star-player\.html$/.test(f)), 'the player half\'s page ships');
    assert.ok(!files.some((f) => /secret/.test(f)), `no Keeper file on the player site: ${files.filter((f) => /secret/.test(f))}`);
    for (const f of files.filter((n) => /\.html$/.test(n))) {
      const html = s.player.read(f);
      assert.ok(!/data-gm-|gm-secret|lightbox-gm-toggle|layer-secret/.test(html), f);
    }
    assert.ok(s.gm.files().some((f) => /star-gm-secret\.html$/.test(f)), 'the GM site, which lays the GM layer on, has the GM half\'s page');
  });
});

describe('A map pair of mixed kinds (a page and a picture)', () => {
  it('shows the player half alone: no GM layer on the card, and the Open link names the player page', () => {
    const b = buildBoth({
      'Locations/Star.md': '---\ntype: location\n---\n\nA star.\n',
      'Documents/Star_Map.md': map('name: Star map\nmap_of: "[[Star]]"\nportrait: star-player.html\n'),
      'Documents/Star_Map_GM.md': map('player_version: "[[Star_Map]]"\nportrait: star-gm.png\npublish: false\n'),
      '_attachments/star-player.html': PAGE_TEXT('player'),
      '_attachments/star-gm.png': makePng(8, 8),
    });
    try {
      for (const site of [b.player, b.gm]) {
        const html = site.read('locations', 'star.html');
        assert.match(html, /data-map-interactive="true"/);
        assert.ok(!/data-gm-layer/.test(html), 'a page cannot take a picture as its layer');
        assert.match(html, /class="map-open" href="[^"]*star-player\.html" rel="noopener"/);
      }
    } finally { b.cleanup(); }
  });
});
