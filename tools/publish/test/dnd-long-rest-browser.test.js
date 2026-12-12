'use strict';
// A D&D PC's Long rest button, pressed by real input on a built page (#1007). The player spends hit points, a spell
// slot, a Hit Die, a class feature use and gains exhaustion, takes the long rest in the drawer, and the sheet shows
// the SRD's rest: all hit points and Hit Dice back, slots and long-rest feature uses back, one level of exhaustion
// off. The rest is saved (a reload still shows it) and Undo puts the figures from before the rest back. Skipped
// without Chrome or Chromium (set GM_TEST_CHROME), except on CI.
const { describe, it, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const matter = require('gray-matter');
const { buildPc } = require('./helpers/pc-vault');
const { browserSkip } = require('./helpers/browser');
const { withPage } = require('./helpers/cdp');

describe('a D&D live sheet\'s Long rest, pressed in a browser', { skip: browserSkip() }, () => {
  let pc;
  after(() => { if (pc) fs.rmSync(pc.root, { recursive: true, force: true, maxRetries: 3 }); });

  it('restores the figures, is saved across a reload, and Undo brings the spent figures back', async () => {
    const body = matter(fs.readFileSync(path.join(__dirname, 'fixtures', 'with-dnd-pc', 'Characters', 'PCs', 'Brannoch_Vale.md'), 'utf8')).content;
    const log = console.log; const warn = console.warn;
    console.log = () => {}; console.warn = () => {};
    try { pc = buildPc('dnd-5e-2024', body, { 'player_site.features.live_stats': true }, { assumeKv: true }); } finally { console.log = log; console.warn = warn; }
    const file = path.join(pc.out, 'characters', 'pcs', 'test-hero.html');
    const sel = (key) => `[data-live="${key}"]`;
    await withPage({ width: 1280, height: 900 }, async (page) => {
      const text = (s) => page.evaluate(`document.querySelector(${JSON.stringify(s)}).textContent`);
      const spentMarks = (key) => page.evaluate(`document.querySelectorAll(${JSON.stringify(sel(key) + ' .dnd5e-mark.is-spent')}).length`);
      // what the sheet shows of the figures a rest touches
      const figures = () => page.evaluate(`(() => {
        const q = (s) => document.querySelector(s);
        const left = (k) => { const n = q('[data-live="' + k + '"]'); return n.classList.contains('dnd5e-marks') ? n.querySelectorAll('.dnd5e-mark:not(.is-spent)').length : Number(n.querySelector('.dnd5e-num').textContent); };
        return { hp: Number(q('[data-live="hp"] .dnd5e-num').textContent), hd: left('hd:hit dice'), slot1: left('slot:1st'), slot2: left('slot:2nd'),
          loh: left('class:lay on hands'), steed: left('class:faithful steed'), cd: left('class:channel divinity'), wand: left('item:wand of magic missiles'),
          chips: q('[data-act="open"][data-arg="cond"]').textContent };
      })()`);
      // a page may scroll smoothly: bring the target to the middle at once, as a scroll that has finished, then click it
      const press = async (s, opts) => {
        await page.evaluate(`document.querySelector(${JSON.stringify(s)}).scrollIntoView({ behavior: 'instant', block: 'center' })`);
        await page.waitFor(`(() => { const y = window.scrollY, was = window.__pressY; window.__pressY = y; return was === y; })()`, 3000);
        const r = await page.click(s, opts);
        assert.ok(r.inView && r.hit, `click ${s}: ${JSON.stringify(r)}`);
        return r;
      };
      const tab = async (name) => {
        await press(`.pc-tab[data-tab="${name}"]`);
        await page.waitFor(`document.getElementById("tab-${name}").classList.contains("active")`, 3000);
      };
      const settle = async () => {
        await page.waitFor(`document.readyState === "complete" && !!document.querySelector('[data-act="open"][data-arg="long"]')`, 10000);
      };
      // click, then type into the drawer's amount box and press the named button
      const enter = async (amount, act) => {
        await page.waitFor(`!!document.querySelector('input[name="dnd5e-amt"]')`, 3000);
        await press('input[name="dnd5e-amt"]');
        await page.type(String(amount));
        await press(`[data-act="${act}"]`);
      };

      await page.goto(`file://${file.replace(/\\/g, '/').replace(/^(?=[A-Za-z]:)/, '/')}`);
      await settle();
      const start = await figures();
      assert.equal(start.hp, 38);
      assert.equal(start.hd, 4);

      // take 10 damage
      await press(sel('hp'));
      await enter(10, 'damage');
      // spend a first-level slot and a Hit Die (marks), 5 points of Lay on Hands (a count); Faithful Steed starts spent
      await tab('spells');
      await press(`#tab-spells ${sel('slot:1st')} .dnd5e-mark:not(.is-spent)`);
      await tab('sheet');
      await tab('combat');
      await press(`#tab-combat ${sel('hd:hit dice')} .dnd5e-mark:not(.is-spent)`);
      await tab('sheet');
      await press(`#tab-sheet ${sel('class:lay on hands')}`);
      await enter(5, 'spend');
      // gain two levels of exhaustion
      await press('[data-act="open"][data-arg="cond"]');
      await press('[data-act="exhaustion"][data-arg="1"]');
      await press('[data-act="exhaustion"][data-arg="1"]');
      await press('[data-act="close"]');
      const spent = await figures();
      assert.deepEqual({ hp: spent.hp, hd: spent.hd, slot1: spent.slot1, loh: spent.loh }, { hp: 28, hd: 3, slot1: 2, loh: 13 });
      assert.match(spent.chips, /Exhaustion 2/);

      // the long rest: open the drawer, read what it says, take it
      await press('[data-act="open"][data-arg="long"]');
      await page.waitFor(`!document.querySelector('.dnd5e-drawer').hidden`, 3000);
      const drawerText = await text('.dnd5e-drawer');
      assert.match(drawerText, /Hit points to 44/);
      assert.match(drawerText, /Exhaustion drops to 1/);
      await press('[data-act="longrest"]');
      await page.waitFor(`document.querySelector('.dnd5e-drawer').hidden`, 3000);
      const rested = await figures();
      assert.deepEqual(rested, { hp: 44, hd: 5, slot1: 4, slot2: 2, loh: 25, steed: 1, cd: 2, wand: 5, chips: rested.chips });
      assert.match(rested.chips, /Exhaustion 1/);
      assert.match(await text('.dnd5e-said'), /Long rest taken/);
      assert.equal(await spentMarks('slot:1st'), 0);

      // saved: a reload shows the rested sheet, with no offer to undo
      await page.reload();
      await settle();
      const after = await figures();
      assert.deepEqual(after, rested);
      assert.equal(await page.evaluate('document.querySelector(\'[data-act="undo"]\').hidden'), true);

      // Undo: rest again, then take it back, and the figures from before the rest return, saved too
      await press(sel('hp'));
      await enter(7, 'damage');
      // spend a slot, a Hit Die and 3 points of Lay on Hands again, so an Undo that restores only the hit points fails
      await tab('spells');
      await press(`#tab-spells ${sel('slot:1st')} .dnd5e-mark:not(.is-spent)`);
      await tab('sheet');
      await tab('combat');
      await press(`#tab-combat ${sel('hd:hit dice')} .dnd5e-mark:not(.is-spent)`);
      await tab('sheet');
      await press(`#tab-sheet ${sel('class:lay on hands')}`);
      await enter(3, 'spend');
      const before = await figures();
      assert.deepEqual({ hp: before.hp, hd: before.hd, slot1: before.slot1, loh: before.loh }, { hp: 37, hd: 4, slot1: 3, loh: 22 }, 'the figures before the second rest are spent');
      await press('[data-act="open"][data-arg="long"]');
      await press('[data-act="longrest"]');
      const rested2 = await figures();
      assert.deepEqual({ hp: rested2.hp, hd: rested2.hd, slot1: rested2.slot1, loh: rested2.loh }, { hp: 44, hd: 5, slot1: 4, loh: 25 });
      await press('[data-act="undo"]');
      assert.deepEqual(await figures(), before);
      assert.match(await text('.dnd5e-said'), /Undone/);
      await page.reload();
      await settle();
      assert.deepEqual(await figures(), before);
    });
  });
});
