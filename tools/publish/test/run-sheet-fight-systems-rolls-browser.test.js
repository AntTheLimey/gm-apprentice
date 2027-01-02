'use strict';
// CoC and GURPS fights on the run sheet, by real input (step 6b): one of three files split from one, so no CI shard waits on all of it.
// The helpers are in helpers/fight-systems-page.js.
const { describe, it, after } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { browserSkip } = require('./helpers/browser');
const { withPage } = require('./helpers/cdp');
const {
  shot, PROBE, SIZES, start, until, settled, q, tap, typeInto, named, order, text, texts, attrOf, fightOn, peek, addNew, fromOther, split, box, logOf, netLoft, sane, where, picked, openRunSheet, startFightHere, focusIs,
} = require('./helpers/fight-systems-page');


describe('CoC cards on the GM page (step 6b Task 18), by real input', { skip: browserSkip() }, () => {
  const boxOf = (id) => `[data-fhp="${id}"]`;
  // Iris attacks `id`, which Fights Back (rolled 33 against Fighting 40, Regular); Iris's level a tap
  async function exchange(page, id, level) {
    await tap(page, `[data-fmelee="${id}|fightBack"]`);
    await until(page, 'p.fight.melee && !p.fight.melee.rolling');
    await tap(page, `[data-fmlvl="${id}|attack|${level}"]`);
    return until(page, 'p.fight.melee === null && p.fight.dmg && p.saved === "Saved" && p.pending === 0');
  }
  // both of the card's edges in the window and in the panel's own scroll box
  async function inView(page, card, label) {
    const e = await page.evaluate(`(() => { const c = document.querySelector(${q(card)}).getBoundingClientRect(); const a = document.querySelector('#acting').getBoundingClientRect();
      return { top: c.top, bottom: c.bottom, left: c.left, right: c.right, h: innerHeight, w: innerWidth, aTop: a.top, aBottom: a.bottom }; })()`);
    assert.ok(e.top >= 0 && e.bottom <= e.h && e.left >= 0 && e.right <= e.w && e.top >= e.aTop - 1 && e.bottom <= e.aBottom + 1, `${label}: ${JSON.stringify(e)}`);
  }

  for (const [w, h] of SIZES) {
    it(`${w}: the Cultist's 1D6+1D4 on Iris is a Major Wound: the card at the top of the panel names Iris and offers Passed and Failed for her player's CON roll, no Roll; a held click on Failed gives Prone and Unconscious`, async () => {
      // every die a 3: a d100 of 33, a 1D6 of 3, a 1D4 of 3
      const run = await start('coc', { randomInt: () => 3 });
      await withPage({ width: w, height: h }, async (page) => {
        let p = await netLoft(page, run);
        const iris = named(p, 'Iris Calder').id;
        const c1 = named(p, 'Dock Cultist 1').id;
        // Dock Cultist 1 wins its Fight Back; its 1D6+1D4 of 6 on Iris's 11 HP is a Major Wound
        p = await exchange(page, c1, 'fail');
        await typeInto(page, boxOf(iris), '1D6+DB');
        const card = `#acting .fcard[data-fcrow="${iris}"]`;
        p = await until(page, `p.fight.rows.find((r) => r.id === ${q(iris)}).hp === 3 && document.querySelector(${q(card)}) && p.saved === "Saved" && p.pending === 0`);
        // the panel is still Iris's turn's; the card is its first child and names her
        assert.strictEqual(await page.evaluate('document.querySelector("#acting").firstElementChild.className'), 'fcards');
        assert.strictEqual(await text(page, `${card} .fch .nm`), 'Iris Calder');
        assert.strictEqual(await text(page, `${card} .fch .what`), '6 damage');
        assert.deepStrictEqual(await texts(page, `${card} .clines .lt`), ['Major wound: CON 60']);
        assert.deepStrictEqual(await texts(page, `${card} .taps button`), ['Passed', 'Failed']);
        assert.strictEqual(await page.evaluate(`document.querySelectorAll(${q(`${card} button.roll`)}).length`), 0, 'a PC\'s card never rolls');
        // the box ticked shows as its status; the strip says a card waits
        const strip = await texts(page, `li[data-frow="${iris}"] .chips > .chip, li[data-row2="${iris}"] .chip`);
        assert.ok(strip.includes('card waiting'), JSON.stringify(strip));
        assert.ok(strip.some((x) => /^Major wound/.test(x)), JSON.stringify(strip));
        await inView(page, card, `${w} the card`);
        sane(p, `${w} the card`);
        await shot(page, `t18-${w}-card`);
        await tap(page, `${card} button.fail`);
        p = await until(page, `p.fight.rows.find((r) => r.id === ${q(iris)}).conds.includes("Unconscious") && p.saved === "Saved" && p.pending === 0`);
        assert.deepStrictEqual(named(p, 'Iris Calder').conds, ['Major wound', 'Prone', 'Unconscious']);
        assert.strictEqual(await page.evaluate(`Boolean(document.querySelector(${q(card)}))`), false, 'the card goes');
        assert.deepStrictEqual((await logOf(run)).slice(-2), ['Iris Calder: Major wound, CON 60, failed.', 'Iris Calder: Major wound: Prone, Unconscious.']);
        // the card settled and went: focus goes to Iris's entry box, never the page
        await page.waitFor(`document.activeElement === document.querySelector(${q(boxOf(iris))})`, 3000);
        sane(p, `${w} after`);
      });
    });
  }

  it('an NPC with no CON: its card asks for CON in a box, Roll waits; CON typed, Roll rolls it', async () => {
    const run = await start('coc', { randomInt: () => 3 });
    await withPage({ width: 1449, height: 762 }, async (page) => {
      let p = await fightOn(page, run, 0);
      p = await addNew(page, 'Cultist');
      const id = named(p, 'Cultist').id;
      p = await typeInto(page, `[data-fmax="${id}"]`, 16);
      p = await typeInto(page, `[data-fhp="${id}"]`, '-8');
      const card = `#acting .fcard[data-fcrow="${id}"]`;
      p = await until(page, `document.querySelector(${q(card)}) && p.saved === "Saved" && p.pending === 0`);
      // the probe carries no CON: the server's state does
      const conOf = async () => (await (await fetch(`${run.base}/api/state`)).json()).state.fight.rows.find((r) => r.id === id).con;
      assert.strictEqual(await conOf(), null);
      assert.deepStrictEqual(await texts(page, `${card} .clines .lt`), ['Major wound: CON ?']);
      const stat = `${card} [data-fcardstat="${id}|con"]`;
      assert.strictEqual(await text(page, `${card} .cht .lab`), 'CON');
      assert.strictEqual(await attrOf(page, `${card} button.roll`, 'disabled'), '', 'Roll waits for CON');
      assert.strictEqual(await attrOf(page, `${card} button.roll`, 'title'), 'Type CON first');
      await inView(page, card, 'the CON box card');
      p = await typeInto(page, stat, '50');
      await page.waitFor(`document.querySelector(${q(`${card} button.roll`)}) && !document.querySelector(${q(`${card} button.roll`)}).disabled`, 3000);
      assert.strictEqual(await page.evaluate(`Boolean(document.querySelector(${q(stat)}))`), false, 'the box goes once CON is known');
      assert.deepStrictEqual(await texts(page, `${card} .clines .lt`), ['Major wound: CON 50']);
      assert.strictEqual(await conOf(), 50);
      await tap(page, `${card} button.roll`);
      p = await until(page, `p.fight.rows.find((r) => r.id === ${q(id)}).cards[0].lines[0].result && p.saved === "Saved" && p.pending === 0`);
      assert.deepStrictEqual((await logOf(run)).slice(-1), ['Cultist: Major wound, CON 50, rolled 33, Regular.']);
      assert.deepStrictEqual(await texts(page, `${card} .clines .offer`), ['Prone']);
      sane(p, 'the CON box');
    });
  });

  // Task 23b B11: the longest offer's label inside its card, both edges, at every width
  for (const [w, h] of SIZES) {
    it(`${w}: the "Dying, Unconscious, Prone" offer sits inside its card, both edges in the panel and the window`, async () => {
      const run = await start('coc', { randomInt: () => 3 });
      await withPage({ width: w, height: h }, async (page) => {
        let p = await fightOn(page, run, 0);
        p = await addNew(page, 'Cultist');
        const id = named(p, 'Cultist').id;
        p = await typeInto(page, `[data-fmax="${id}"]`, 16);
        p = await typeInto(page, `[data-fhp="${id}"]`, '-16');
        const card = `#acting .fcard[data-fcrow="${id}"]`;
        p = await until(page, `document.querySelector(${q(card)}) && p.saved === "Saved" && p.pending === 0`);
        const offer = `${card} .clines .offer`;
        assert.ok((await texts(page, offer)).includes('Dying, Unconscious, Prone'), JSON.stringify(await texts(page, offer)));
        const e = await page.evaluate(`(() => { const c = document.querySelector(${q(card)}).getBoundingClientRect(); const a = document.querySelector('#acting').getBoundingClientRect();
          const o = Array.from(document.querySelectorAll(${q(offer)})).find((b) => b.textContent === 'Dying, Unconscious, Prone'); o.scrollIntoView({ block: 'nearest' });
          const r = o.getBoundingClientRect(); return { top: r.top, bottom: r.bottom, left: r.left, right: r.right, h: innerHeight, w: innerWidth, c: { top: c.top, bottom: c.bottom, left: c.left, right: c.right }, a: { top: a.top, bottom: a.bottom } }; })()`);
        assert.ok(e.left >= e.c.left - 1 && e.right <= e.c.right + 1 && e.top >= e.c.top - 1 && e.bottom <= e.c.bottom + 1 && e.left >= 0 && e.right <= e.w && e.top >= e.a.top - 1 && e.bottom <= e.a.bottom + 1, `${w}: ${JSON.stringify(e)}`);
      });
    });
  }

  // Task 23b B11: the fight ends while the bout's rounds are out: nothing is applied and the page carries on
  it('a fight that ends while the bout is being rolled applies no bout and leaves no error', async () => {
    const run = await start('coc', { randomInt: () => 3 });
    const handlers = run.server.listeners('request');
    let slow = 0;
    run.server.removeAllListeners('request');
    run.server.on('request', (req, res) => {
      const go = () => handlers.forEach((hd) => hd.call(run.server, req, res));
      if (slow && req.url === '/api/roll') setTimeout(go, slow); else go();
    });
    await withPage({ width: 1449, height: 762 }, async (page) => {
      let p = await netLoft(page, run);
      const iris = named(p, 'Iris Calder').id;
      await typeInto(page, boxOf(iris), 's-6');
      const icard = `#acting .fcard[data-fcrow="${iris}"]`;
      p = await until(page, `document.querySelector(${q(icard)}) && p.saved === "Saved" && p.pending === 0`);
      await tap(page, `${icard} button.pass`);
      await until(page, `p.fight.rows.find((r) => r.id === ${q(iris)}).cards[0].lines[0].result && p.saved === "Saved" && p.pending === 0`);
      slow = 800;
      await tap(page, `${icard} .clines .offer`);
      await fromOther(run, [{ type: 'fightEnd', fight: p.fight.id }]);
      await page.waitFor(`JSON.parse(document.body.dataset.probe).fight === null`, 5000);
      await page.sleep(1200);
      slow = 0;
      p = await settled(page);
      assert.deepStrictEqual(p.errors, []);
      assert.ok(!(await logOf(run)).some((t) => /bout of/.test(t)), 'no bout started');
      assert.match(await text(page, '#notices'), /Bout of madness for Iris Calder rolled 3, but that fight has ended: not applied\./);
    });
  });

  it('an NPC\'s card is rolled; a PC\'s SAN loss brings the INT card, and Temporary insanity starts the bout the server rolls, shown on the row', async () => {
    const run = await start('coc', { randomInt: () => 3 });
    await withPage({ width: 1449, height: 762 }, async (page) => {
      let p = await netLoft(page, run);
      const iris = named(p, 'Iris Calder').id;
      const c2 = named(p, 'Dock Cultist 2').id;
      // Iris's 7 on Dock Cultist 2 is 6 after its armour: a Major Wound on its 12 HP
      p = await exchange(page, c2, 'regular');
      await typeInto(page, boxOf(c2), '7');
      const card = `#acting .fcard[data-fcrow="${c2}"]`;
      p = await until(page, `p.fight.rows.find((r) => r.id === ${q(c2)}).hp === 6 && document.querySelector(${q(card)}) && p.saved === "Saved" && p.pending === 0`);
      assert.deepStrictEqual(await texts(page, `${card} .clines .lt`), ['Major wound: CON 55']);
      assert.strictEqual(await page.evaluate(`document.querySelectorAll(${q(`${card} .taps`)}).length`), 0, 'an NPC has no Passed and Failed');
      await inView(page, card, 'the NPC card');
      await tap(page, `${card} button.roll`);
      p = await until(page, `p.fight.rows.find((r) => r.id === ${q(c2)}).cards[0].lines[0].result && p.saved === "Saved" && p.pending === 0`);
      assert.deepStrictEqual(await texts(page, `${card} .clines .offer`), ['Prone']);
      assert.deepStrictEqual(named(p, 'Dock Cultist 2').conds, ['Major wound'], 'offered, not applied');
      await tap(page, `${card} .clines .offer`);
      p = await until(page, `p.fight.rows.find((r) => r.id === ${q(c2)}).conds.includes("Prone") && p.saved === "Saved" && p.pending === 0`);
      assert.deepStrictEqual((await logOf(run)).slice(-2), ['Dock Cultist 2: Major wound, CON 55, rolled 33, Regular.', 'Dock Cultist 2: Major wound: Prone.']);

      // s-6 on Iris: the INT card; Passed offers Temporary insanity; its tap rolls the bout (a 3) and the row shows it
      await typeInto(page, boxOf(iris), 's-6');
      const icard = `#acting .fcard[data-fcrow="${iris}"]`;
      p = await until(page, `document.querySelector(${q(icard)}) && p.saved === "Saved" && p.pending === 0`);
      assert.deepStrictEqual(await texts(page, `${icard} .clines .lt`), ['SAN loss: INT 75']);
      assert.strictEqual(await text(page, `${icard} .fch .cite`), 'bout tables: KR p157');
      await tap(page, `${icard} button.pass`);
      p = await until(page, `p.fight.rows.find((r) => r.id === ${q(iris)}).cards[0].lines[0].result && p.saved === "Saved" && p.pending === 0`);
      await tap(page, `${icard} .clines .offer`);
      p = await until(page, `(p.fight.rows.find((r) => r.id === ${q(iris)}).cards || []).length === 0 && p.saved === "Saved" && p.pending === 0`);
      const st = (await (await fetch(`${run.base}/api/state`)).json()).state;
      assert.deepStrictEqual(st.fight.rows.find((r) => r.id === iris).bout, { left: 3, of: 3, from: 1 });
      assert.deepStrictEqual((await logOf(run)).slice(-2), ['Iris Calder: SAN loss, INT 75, passed.', 'Iris Calder: SAN loss: Temporary insanity, a bout of 3 rounds.']);
      const strip = await texts(page, `li[data-frow="${iris}"] .chips > .chip, li[data-row2="${iris}"] .chip`);
      assert.ok(strip.includes('bout: 3 rounds'), JSON.stringify(strip));
      sane(p, 'the bout');
      // the players' screen gets the status, never the bout or a card
      const pv = JSON.stringify(await (await fetch(`${run.base}/api/players/view`)).json());
      assert.match(pv, /Temporary insanity/);
      assert.doesNotMatch(pv, /"bout"|"cards"|bout: |card waiting/);
    });
  });
});


// ---- step 6b Task 23: Tab walks (D2), rows that hold still while typed (D3c), reaching a blank row (D3a) and Same for
// all field by field (D3), in CoC and GURPS. D&D's are in run-sheet-layout-browser.test.js.
describe('Tab, held rows and Same for all in CoC and GURPS (step 6b Task 23), by real input', { skip: browserSkip() }, () => {
  const AT = { coc: 0, gurps: 1 };
  const W = (which) => (which === 'gurps' ? 'GURPS' : 'CoC');
  // "+ New" with a count: the count box first, then the name
  async function addMany(page, name, n) {
    await tap(page, '#fAddCount');
    await page.type(String(n));
    await tap(page, '#fAddName');
    await page.type(name);
    await page.waitFor('document.querySelector("[data-faddnew]")');
    await tap(page, '[data-faddnew]');
    return until(page, `p.fight.rows.filter((r) => r.name.startsWith(${q(`${name} `)})).length === ${n} && p.saved === "Saved" && p.pending === 0`);
  }
  async function startNow(page) {
    await tap(page, '#fNext');
    await page.waitFor('document.querySelector("#fStartAnyway") || JSON.parse(document.body.dataset.probe || "null").fight.started');
    if (await page.evaluate('Boolean(document.querySelector("#fStartAnyway"))')) await tap(page, '#fStartAnyway');
    return until(page, 'p.fight.started && p.saved === "Saved" && p.pending === 0');
  }
  const pcFigures = (p) => p.fight.rows.filter((r) => r.kind === 'pc').map((r) => [r.name, r.ini, r.hp, r.max, r.speed, r.dex]);
  const ids = (p) => p.fight.rows.map((r) => r.id);
  const log = async (run) => (await (await fetch(`${run.base}/api/state`)).json()).state.events.filter((e) => e.fight).map((e) => e.text);
  const serverRows = async (run) => (await (await fetch(`${run.base}/api/state`)).json()).state.fight.rows;
  // the in-rows' initiatives from the top, numbers only: high to low
  const sortedDown = (p) => { const n = p.fight.rows.filter((r) => r.in && r.ini !== null).map((r) => r.ini); return n.every((v, i) => i === 0 || n[i - 1] >= v); };
  // a held press on an element (scrolled into view first, as page.click does), with a look at the server mid-press
  async function heldPress(page, sel, during) {
    await page.evaluate(`document.querySelector(${q(sel)}).scrollIntoView({ block: 'nearest', inline: 'nearest' })`);
    const r = await page.box(sel);
    const x = r.left + r.width / 2;
    const y = r.top + r.height / 2;
    assert.ok(await page.evaluate(`document.elementFromPoint(${x}, ${y}) === document.querySelector(${q(sel)})`), `${sel} is under the pointer`);
    await page.mouse('mouseMoved', x, y);
    await page.mouse('mousePressed', x, y, { buttons: 1 });
    await page.sleep(90);
    await during();
    await page.mouse('mouseReleased', x, y);
  }

  for (const which of ['coc', 'gurps']) {
    it(`${W(which)}: Add Bouncer ×3, then 10 Tab 9 Tab 8 Tab in their initiative boxes before Start: focus on Start, every PC's figure unchanged, no seen button focused`, async () => {
      const run = await start(which);
      await withPage({ width: 1449, height: 762 }, async (page) => {
        let p = await fightOn(page, run, AT[which]);
        p = await addMany(page, 'Bouncer', 3);
        const pcs = pcFigures(p);
        const b = [1, 2, 3].map((i) => named(p, `Bouncer ${i}`).id);
        await tap(page, `[data-fini="${b[0]}"]`);
        const went = [];
        for (const v of ['10', '9', '8']) { await page.type(v); await page.key('Tab'); went.push(await where(page)); }
        assert.deepStrictEqual(went, [`data-fini=${b[1]}`, `data-fini=${b[2]}`, '#fNext']);
        p = await until(page, `p.saved === "Saved" && p.pending === 0 && p.fight.rows.find((r) => r.id === ${q(b[2])}).ini === 8`);
        assert.deepStrictEqual(b.map((id) => p.fight.rows.find((r) => r.id === id).ini), [10, 9, 8]);
        assert.deepStrictEqual(pcFigures(p), pcs, 'no PC figure changed');
        assert.strictEqual(p.fight.started, false);
        assert.deepStrictEqual(p.errors, []);
      });
    });

    it(`${W(which)}: the same after Start: focus stays on the last box with its number selected; Enter commits it and ends no turn`, async () => {
      const run = await start(which);
      await withPage({ width: 1449, height: 762 }, async (page) => {
        await fightOn(page, run, AT[which]);
        let p = await startNow(page);
        p = await addMany(page, 'Bouncer', 3);
        const turn = [p.fight.turn, p.fight.round];
        const b = [1, 2, 3].map((i) => named(p, `Bouncer ${i}`).id);
        await tap(page, `[data-fini="${b[0]}"]`);
        const went = [];
        for (const v of ['10', '9', '8']) { await page.type(v); await page.key('Tab'); went.push(await where(page)); }
        assert.deepStrictEqual(went, [`data-fini=${b[1]}`, `data-fini=${b[2]}`, `data-fini=${b[2]}`]);
        assert.deepStrictEqual(await picked(page), ['8', 0, 1], 'its number selected');
        await page.key('Enter');
        p = await until(page, `p.saved === "Saved" && p.pending === 0 && p.fight.rows.find((r) => r.id === ${q(b[2])}).ini === 8 && p.fight.rows.every((r) => !r.held)`);
        assert.deepStrictEqual([p.fight.turn, p.fight.round], turn, 'no turn ended');
        assert.deepStrictEqual(b.map((id) => p.fight.rows.find((r) => r.id === id).ini), [10, 9, 8]);
        assert.strictEqual(await where(page), `data-fini=${b[2]}`);
        assert.deepStrictEqual(p.errors, []);
      });
    });

    it(`${W(which)}: with the source blank Same for all is disabled and "Type a number first" is on screen beside it; the copies' typed initiatives are kept`, async () => {
      const run = await start(which);
      await withPage({ width: 1449, height: 762 }, async (page) => {
        let p = await fightOn(page, run, AT[which]);
        p = await addMany(page, 'Bouncer', 3);
        const b = [1, 2, 3].map((i) => named(p, `Bouncer ${i}`).id);
        p = await typeInto(page, `[data-fini="${b[1]}"]`, 9);
        p = await typeInto(page, `[data-fini="${b[2]}"]`, 8);
        p = await peek(page, p, 'Bouncer 1');
        assert.strictEqual(await page.evaluate(`document.querySelector('#acting [data-fsame="${b[0]}"]').disabled`), true);
        assert.match(await page.evaluate('document.querySelector("#acting .samebox").innerText'), /Same for all\s*Type a number first/);
        assert.ok((await page.evaluate('document.querySelector("#acting").innerText')).includes('Type a number first'));
        assert.deepStrictEqual([named(p, 'Bouncer 2').ini, named(p, 'Bouncer 3').ini], [9, 8]);
        assert.deepStrictEqual(p.errors, []);
      });
    });

    it(`${W(which)}: a held number is placed before Start sorts (Start pressed straight from the column)`, async () => {
      const run = await start(which);
      await withPage({ width: 1449, height: 762 }, async (page) => {
        await fightOn(page, run, AT[which]);
        let p = await addNew(page, 'Bouncer');
        const id = named(p, 'Bouncer').id;
        await tap(page, `[data-fini="${id}"]`);
        await page.type('7');
        p = await startNow(page);
        assert.strictEqual(named(p, 'Bouncer').ini, 7);
        assert.ok(sortedDown(p), `sorted: ${JSON.stringify(p.fight.rows.filter((r) => r.in).map((r) => [r.name, r.ini]))}`);
        assert.ok(p.fight.rows.every((r) => !r.held));
        assert.deepStrictEqual(p.errors, []);
      });
    });
  }

  it('GURPS: Tab never lands on a PC\'s sheet Speed', async () => {
    const run = await start('gurps');
    await withPage({ width: 1449, height: 762 }, async (page) => {
      const p = await fightOn(page, run, 1);
      const column = await page.evaluate('Array.from(document.querySelectorAll("[data-fini]"), (b) => b.dataset.fini)');
      const first = column.find((id) => p.fight.rows.find((r) => r.id === id).kind !== 'pc');
      const sheet = (id) => { const r = p.fight.rows.find((x) => x.id === id); return r.kind === 'pc' && r.ini !== null; };
      const passed = column.slice(column.indexOf(first)).filter(sheet);
      assert.ok(passed.length > 0, 'a PC with a sheet Speed lies on the walk');
      await tap(page, `[data-fini="${first}"]`);
      const went = [];
      for (let i = 0; i < 40; i++) {
        await page.key('Tab');
        const w = await where(page);
        went.push(w);
        if (!w.startsWith('data-fini=')) break;
      }
      assert.strictEqual(went.at(-1), '#fNext', `the walk ends on Start: ${went}`);
      for (const id of passed) assert.ok(!went.includes(`data-fini=${id}`), `passed ${id}`);
      assert.ok(!went.some((w) => w.startsWith('data-fvis')), 'never a visibility pick');
    });
  });

  it('GURPS: a row\'s own boxes: 12 Tab 10 Tab 11 gives HP max 12, FP max 10, then the next row\'s HP max 11; Shift-Tab walks back', async () => {
    const run = await start('gurps');
    await withPage({ width: 1449, height: 762 }, async (page) => {
      await fightOn(page, run, 1);
      let p = await addMany(page, 'Bouncer', 2);
      const [b1, b2] = [1, 2].map((i) => named(p, `Bouncer ${i}`).id);
      await tap(page, `[data-fmax="${b1}"]`);
      await page.type('12');
      await page.key('Tab');
      assert.strictEqual(await where(page), `data-ffpmax=${b1}`);
      await page.type('10');
      await page.key('Tab');
      assert.strictEqual(await where(page), `data-fmax=${b2}`);
      await page.type('11');
      await page.key('Enter');
      p = await until(page, `p.saved === "Saved" && p.pending === 0 && p.fight.rows.find((r) => r.id === ${q(b2)}).max === 11`);
      assert.deepStrictEqual([named(p, 'Bouncer 1').max, named(p, 'Bouncer 1').fpMax, named(p, 'Bouncer 2').max], [12, 10, 11]);
      // Shift-Tab walks each step back: the next row's HP max to this row's FP max, then its HP max, each selected
      await page.key('Tab', { shift: true });
      assert.strictEqual(await where(page), `data-ffpmax=${b1}`);
      assert.deepStrictEqual(await picked(page), ['10', 0, 2]);
      await page.key('Tab', { shift: true });
      assert.strictEqual(await where(page), `data-fmax=${b1}`);
      assert.deepStrictEqual(await picked(page), ['12', 0, 2]);
      assert.deepStrictEqual(p.errors, []);
    });
  });

  it('CoC: a row\'s own boxes: 11 Tab 9 fills two rows\' HP max', async () => {
    const run = await start('coc');
    await withPage({ width: 1449, height: 762 }, async (page) => {
      await fightOn(page, run, 0);
      let p = await addMany(page, 'Bouncer', 2);
      const [b1, b2] = [1, 2].map((i) => named(p, `Bouncer ${i}`).id);
      await tap(page, `[data-fmax="${b1}"]`);
      await page.type('11');
      await page.key('Tab');
      assert.strictEqual(await where(page), `data-fmax=${b2}`);
      await page.type('9');
      await page.key('Enter');
      p = await until(page, `p.saved === "Saved" && p.pending === 0 && p.fight.rows.find((r) => r.id === ${q(b2)}).max === 9`);
      assert.deepStrictEqual([named(p, 'Bouncer 1').max, named(p, 'Bouncer 1').hp, named(p, 'Bouncer 2').max], [11, 11, 9]);
    });
  });

  for (const [width, height] of SIZES) {
    // Task 36 changed this on purpose: the cursor starts in Speed, the quick figures first (Ant, 2026-11-24: "the NPC
    // speed is 5.0, main combat skill is 12, his dodge is 8 and parry is 9, his HP is 10")
    it(`GURPS at ${width}: Add Bouncer ×3 puts the cursor in Bouncer 1's Speed box with no click, in view; a click on Bouncer 2's name puts it in Bouncer 2's first empty box; a second click keeps both`, async () => {
      const run = await start('gurps');
      await withPage({ width, height }, async (page) => {
        await fightOn(page, run, 1);
        let p = await addMany(page, 'Bouncer', 3);
        const [b1, b2] = [1, 2].map((i) => named(p, `Bouncer ${i}`).id);
        await page.waitFor(`document.activeElement === document.querySelector('#acting [data-fs-speed="${b1}"]')`, 3000);
        assert.strictEqual(p.fight.actingName, 'Bouncer 1');
        const edges = await page.evaluate(`(() => { const b = document.activeElement.getBoundingClientRect(); const bar = document.querySelector('.top').getBoundingClientRect().bottom;
          const c = document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2); return { top: b.top, bottom: b.bottom, bar, h: innerHeight, hit: c === document.activeElement }; })()`);
        assert.ok(edges.top >= edges.bar && edges.bottom <= edges.h && edges.hit, `${width}: the Speed box in view ${JSON.stringify(edges)}`);
        await tap(page, `[data-fpeek="${b2}"]`);
        p = await until(page, 'p.fight.actingName === "Bouncer 2"');
        await page.waitFor(`document.activeElement === document.querySelector('#acting [data-fs-speed="${b2}"]')`, 3000);
        await tap(page, `[data-fpeek="${b2}"]`);
        await page.sleep(150);
        p = await until(page, 'p.fight.actingName === "Bouncer 2"');
        assert.strictEqual(await where(page), `data-fs-speed=${b2}`, 'the second click keeps the pick and the cursor');
        sane(p, `pick ${width}`);
      });
    });
  }

  it('GURPS: 11 Tab 10 Tab 12, Parry, Block and DR, then Same for all: "Same for all 2", reached by Tab from the last box and on to Start; all three HP 11, FP 10, Speed 5.5 and the typed defences; a typed initiative is kept', async () => {
    const run = await start('gurps');
    await withPage({ width: 1449, height: 762 }, async (page) => {
      await fightOn(page, run, 1);
      let p = await addMany(page, 'Bouncer', 3);
      const b = [1, 2, 3].map((i) => named(p, `Bouncer ${i}`).id);
      p = await typeInto(page, `[data-fini="${b[1]}"]`, 10);
      p = await peek(page, p, 'Bouncer 1');
      // Task 36 changed this on purpose: the cursor starts in Speed, the quick figures first (Ant, 2026-11-24: "the NPC
      // speed is 5.0, main combat skill is 12, his dodge is 8 and parry is 9, his HP is 10"): Speed, Skill, Dodge, Parry,
      // Block and HP first, then ST, HT, DX and DR
      await page.waitFor(`document.activeElement === document.querySelector('#acting [data-fs-speed="${b[0]}"]')`, 3000);
      // past Speed, Skill and Dodge; Parry, Block; past HP (worked out); ST, HT, DX, DR: the panel's last box
      for (const v of [null, null, null, '9', '8', null, '11', '10', '12', '2']) {
        if (v !== null) await page.type(v);
        await page.key('Tab');
      }
      const same = `#acting [data-fsame="${b[0]}"]`;
      assert.strictEqual(await where(page), `data-fsame=${b[0]}`, 'Tab from the last box goes to Same for all');
      p = await until(page, `p.saved === "Saved" && p.pending === 0 && p.fight.rows.find((r) => r.id === ${q(b[0])}).dr === 2`);
      assert.strictEqual(await text(page, same), 'Same for all 2');
      await page.key('Tab', { shift: true });
      assert.strictEqual(await where(page), `data-fs-dr=${b[0]}`, 'Shift-Tab goes back to the last box');
      await page.key('Tab');
      assert.strictEqual(await where(page), `data-fsame=${b[0]}`);
      await page.key('Tab');
      assert.strictEqual(await where(page), '#fNext', 'and on to Start before Start');
      await tap(page, same);
      p = await until(page, `p.saved === "Saved" && p.pending === 0 && p.fight.rows.find((r) => r.id === ${q(b[2])}).hp === 11`);
      for (const id of b) {
        const r = p.fight.rows.find((x) => x.id === id);
        assert.deepStrictEqual([r.hp, r.max, r.fp, r.fpMax, r.speed, r.parry, r.block, r.dr], [11, 11, 10, 10, 5.5, 9, 8, 2], r.name);
      }
      assert.strictEqual(named(p, 'Bouncer 2').ini, 10, 'the typed initiative is kept');
      assert.deepStrictEqual(p.errors, []);
    });
  });

  it('GURPS: Tab from the panel\'s last box to a Same for all its own commit leaves nothing to copy goes to Start, never the page; the button says why', async () => {
    const run = await start('gurps');
    await withPage({ width: 1449, height: 762 }, async (page) => {
      await page.focusEvents();
      await fightOn(page, run, 1);
      let p = await addMany(page, 'Bouncer', 2);
      const [b1] = [1, 2].map((i) => named(p, `Bouncer ${i}`).id);
      p = await peek(page, p, 'Bouncer 1');
      p = await typeInto(page, box(p, 'Bouncer 1', 'st'), 11);
      await tap(page, `#acting [data-fsame="${b1}"]`);
      p = await until(page, 'p.saved === "Saved" && p.pending === 0 && p.fight.rows.find((r) => r.name === "Bouncer 2").st === 11');
      p = await typeInto(page, box(p, 'Bouncer 1', 'dr'), 3);
      assert.strictEqual(await text(page, `#acting [data-fsame="${b1}"]`), 'Same for all 1');
      // the DR taken out again: the only thing left to copy goes with the commit Tab makes
      await tap(page, box(p, 'Bouncer 1', 'dr'));
      await page.key('Backspace');
      await page.key('Tab');
      p = await until(page, `p.saved === "Saved" && p.pending === 0 && p.fight.rows.find((r) => r.id === ${q(b1)}).dr === null`);
      await page.sleep(100);
      assert.strictEqual(await where(page), '#fNext');
      assert.strictEqual(await page.evaluate(`document.querySelector('#acting [data-fsame="${b1}"]').disabled`), true);
      assert.match(await page.evaluate('document.querySelector("#acting .samebox").innerText'), /Same for all\s*No copy can take these/);
      assert.deepStrictEqual(p.errors, []);
    });
  });

  // Task 34 (finding 12): focus never drops to the page after Same for all disables itself, or after End fight
  it('GURPS: Same for all that leaves nothing to copy puts focus on Start; End fight puts it on a live control, never the page', async () => {
    const run = await start('gurps');
    await withPage({ width: 1449, height: 762 }, async (page) => {
      await page.focusEvents();
      await fightOn(page, run, 1);
      let p = await addMany(page, 'Bouncer', 2);
      const b1 = named(p, 'Bouncer 1').id;
      p = await peek(page, p, 'Bouncer 1');
      p = await typeInto(page, box(p, 'Bouncer 1', 'st'), 11);
      await tap(page, `#acting [data-fsame="${b1}"]`);
      p = await until(page, 'p.saved === "Saved" && p.pending === 0 && p.fight.rows.find((r) => r.name === "Bouncer 2").st === 11');
      await page.sleep(100);
      assert.strictEqual(await page.evaluate(`document.querySelector('#acting [data-fsame="${b1}"]').disabled`), true);
      assert.strictEqual(await where(page), '#fNext');
      await tap(page, '#fEnd');
      await tap(page, '#fEnd');
      p = await until(page, '!p.fight && p.saved === "Saved" && p.pending === 0');
      await page.sleep(150);
      const at = await page.evaluate(`(() => { const a = document.activeElement; if (!a || a === document.body) return null;
        const b = a.getBoundingClientRect(); return { tag: a.tagName, text: a.textContent.trim(), disabled: Boolean(a.disabled), shown: b.width > 0 && b.height > 0 }; })()`);
      assert.ok(at && !at.disabled && at.shown, `after End fight focus is on ${JSON.stringify(at)}`);
      assert.deepStrictEqual(p.errors, []);
    });
  });

  // Task 23b A2 changed this on purpose: the column and the panel are one place for holding, so the click into the panel
  // places nothing; Enter in the panel's box (focus leaving both, or Start, would do the same) does
  it('GURPS, before Start: a Speed typed in the column, then a click on a blank row\'s name: the row stays held while the cursor is in that row\'s panel, and is placed on Enter there', async () => {
    const run = await start('gurps');
    await withPage({ width: 1449, height: 762 }, async (page) => {
      await page.focusEvents();
      await fightOn(page, run, 1);
      let p = await addMany(page, 'Bouncer', 3);
      const b = [1, 2, 3].map((i) => named(p, `Bouncer ${i}`).id);
      const was = ids(p).indexOf(b[2]);
      await tap(page, `[data-fini="${b[2]}"]`);
      await page.type('9');
      await tap(page, `[data-fpeek="${b[0]}"]`);
      p = await until(page, `p.saved === "Saved" && p.pending === 0 && p.fight.rows.find((r) => r.id === ${q(b[2])}).ini === 9`);
      assert.strictEqual(ids(p).indexOf(b[2]), was, 'held while the cursor is in the panel');
      // Task 36 changed this on purpose: the cursor starts in Speed, the quick figures first (Ant, 2026-11-24: "the NPC
      // speed is 5.0, main combat skill is 12, his dodge is 8 and parry is 9, his HP is 10")
      assert.strictEqual(await where(page), `data-fs-speed=${b[0]}`);
      await page.key('Enter');
      p = await until(page, `p.saved === "Saved" && p.pending === 0 && p.fight.rows.every((r) => !r.held)`);
      assert.ok(ids(p).indexOf(b[2]) < was, 'placed on Enter');
      assert.ok(sortedDown(p), `sorted: ${JSON.stringify(p.fight.rows.filter((r) => r.in).map((r) => [r.name, r.ini]))}`);
    });
  });

  // Task 23b A2: the panel and the initiative column are one place for holding
  it('GURPS, before Start: a Speed typed in the panel, then a click into a column initiative box: no row moves and the cursor is in that box; Tab out of the column places the rows', async () => {
    const run = await start('gurps');
    await withPage({ width: 1449, height: 762 }, async (page) => {
      await page.focusEvents();
      await fightOn(page, run, 1);
      let p = await addMany(page, 'Bouncer', 3);
      const b = [1, 2, 3].map((i) => named(p, `Bouncer ${i}`).id);
      const was = ids(p);
      p = await peek(page, p, 'Bouncer 3');
      await tap(page, `#acting [data-fs-speed="${b[2]}"]`);
      await page.type('9');
      await tap(page, `[data-fini="${b[0]}"]`);
      p = await until(page, `p.saved === "Saved" && p.pending === 0 && p.fight.rows.find((r) => r.id === ${q(b[2])}).ini === 9`);
      await page.sleep(300);
      p = await until(page, 'true');
      assert.deepStrictEqual(ids(p), was, 'no row moves');
      assert.ok(p.fight.rows.some((r) => r.held), 'still held');
      assert.strictEqual(await where(page), `data-fini=${b[0]}`, 'the cursor is in the clicked box');
      // down the column to the last box, still holding; the next Tab leaves it
      for (const to of [b[1], b[2]]) { await page.key('Tab'); assert.strictEqual(await where(page), `data-fini=${to}`); assert.ok((await until(page, 'true')).fight.rows.some((r) => r.held), 'held in the column'); }
      await page.key('Tab');
      assert.strictEqual(await where(page), '#fNext');
      p = await until(page, 'p.saved === "Saved" && p.pending === 0 && p.fight.rows.every((r) => !r.held)');
      assert.ok(ids(p).indexOf(b[2]) < was.indexOf(b[2]), 'placed once focus left both');
      assert.ok(sortedDown(p), `sorted: ${JSON.stringify(p.fight.rows.filter((r) => r.in).map((r) => [r.name, r.ini]))}`);
    });
  });

  it('GURPS, before Start: typing Speed down three blank rows: no row moves until Tab leaves the column, then each takes its sorted place', async () => {
    const run = await start('gurps');
    await withPage({ width: 1449, height: 762 }, async (page) => {
      await fightOn(page, run, 1);
      let p = await addMany(page, 'Bouncer', 3);
      const was = ids(p);
      const b = [1, 2, 3].map((i) => named(p, `Bouncer ${i}`).id);
      await tap(page, `[data-fini="${b[0]}"]`);
      for (const v of ['6', '7']) { await page.type(v); await page.key('Tab'); }
      p = await until(page, `p.saved === "Saved" && p.pending === 0 && p.fight.rows.find((r) => r.id === ${q(b[1])}).ini === 7`);
      assert.deepStrictEqual(ids(p), was, 'nothing moved while typing');
      await page.type('8');
      await page.key('Tab');
      assert.strictEqual(await where(page), '#fNext');
      p = await until(page, `p.saved === "Saved" && p.pending === 0 && p.fight.rows.every((r) => !r.held) && p.fight.rows.find((r) => r.id === ${q(b[2])}).ini === 8`);
      const at = (id) => ids(p).indexOf(id);
      assert.ok(at(b[2]) < at(b[1]) && at(b[1]) < at(b[0]), 'each in its sorted place');
      assert.ok(sortedDown(p), `sorted: ${JSON.stringify(p.fight.rows.filter((r) => r.in).map((r) => [r.name, r.ini]))}`);
    });
  });

  it('GURPS, after Start: a row that had a Speed at Start, given a new one, keeps its place; every other row stays put and the log says the order stays', async () => {
    const run = await start('gurps');
    await withPage({ width: 1449, height: 762 }, async (page) => {
      await fightOn(page, run, 1);
      let p = await startNow(page);
      const was = ids(p);
      const pc = p.fight.rows.find((r) => r.kind === 'pc' && r.in && r.ini !== null && r.ini < 9);
      p = await typeInto(page, `[data-fini="${pc.id}"]`, 9);
      p = await until(page, `p.fight.rows.find((r) => r.id === ${q(pc.id)}).ini === 9 && p.saved === "Saved" && p.pending === 0`);
      assert.deepStrictEqual(ids(p), was);
      assert.match((await log(run)).at(-1), /: Speed 9; the order stays as it started\.$/);
    });
  });

  it('GURPS, after Start: Add Bouncer (blank), type its first Speed, then a held click on another row\'s damage box: only the Bouncer moves, after the release; focus and -4 go to that row', async () => {
    const run = await start('gurps');
    await withPage({ width: 1449, height: 762 }, async (page) => {
      await page.focusEvents();
      await fightOn(page, run, 1);
      let p = await startNow(page);
      p = await addNew(page, 'Bouncer');
      const id = named(p, 'Bouncer').id;
      const was = ids(p);
      const other = p.fight.rows.find((r) => r.kind !== 'pc' && r.in && r.id !== id && Number.isFinite(r.hp));
      await tap(page, `[data-fini="${id}"]`);
      await page.type('9');
      await heldPress(page, `[data-fhp="${other.id}"]`, async () => {
        // mid-press: the number is in, the row has not moved
        let rows = null;
        for (let i = 0; i < 20; i++) { rows = await serverRows(run); if (rows.find((r) => r.id === id).ini === 9) break; await page.sleep(40); }
        assert.strictEqual(rows.find((r) => r.id === id).ini, 9, 'committed on the press');
        assert.deepStrictEqual(rows.map((r) => r.id), was, 'nothing moves under the pointer');
      });
      p = await until(page, `p.saved === "Saved" && p.pending === 0 && p.fight.rows.every((r) => !r.held) && p.fight.rows.findIndex((r) => r.id === ${q(id)}) !== ${was.indexOf(id)}`);
      assert.deepStrictEqual(ids(p).filter((x) => x !== id), was.filter((x) => x !== id), 'every other row stays put');
      // at its sorted place among the rows with a number: none above it slower, none below it faster
      const nums = p.fight.rows.filter((r) => r.in && r.ini !== null);
      const k = nums.findIndex((r) => r.id === id);
      assert.ok(nums.slice(0, k).every((r) => r.ini >= 9) && nums.slice(k + 1).every((r) => r.ini <= 9), `placed: ${JSON.stringify(nums.map((r) => [r.name, r.ini]))}`);
      assert.strictEqual(await where(page), `data-fhp=${other.id}`, 'the click\'s focus is in the box aimed at');
      await page.type('-4');
      await page.key('Enter');
      p = await until(page, `p.saved === "Saved" && p.pending === 0 && p.fight.rows.find((r) => r.id === ${q(other.id)}).hp === ${other.hp - 4}`);
      assert.deepStrictEqual(p.errors, []);
    });
  });

  it('GURPS, after Start: a row blank at Start, its first Speed typed in the last box and Enter, takes its place, the turn kept and focus on the box; a second Speed leaves it where it is', async () => {
    const run = await start('gurps');
    await withPage({ width: 1449, height: 762 }, async (page) => {
      await fightOn(page, run, 1);
      let p = await addNew(page, 'Bouncer');
      const id = named(p, 'Bouncer').id;
      p = await startNow(page);
      const turn = [p.fight.turn, p.fight.round];
      await tap(page, `[data-fini="${id}"]`);
      await page.type('6');
      await page.key('Enter');
      p = await until(page, `p.saved === "Saved" && p.pending === 0 && p.fight.rows.find((r) => r.id === ${q(id)}).ini === 6 && p.fight.rows.every((r) => !r.held)`);
      assert.deepStrictEqual([p.fight.turn, p.fight.round], turn);
      assert.ok(sortedDown(p), `in its place: ${JSON.stringify(p.fight.rows.filter((r) => r.in).map((r) => [r.name, r.ini]))}`);
      assert.strictEqual(await where(page), `data-fini=${id}`);
      assert.deepStrictEqual(await picked(page), ['6', 0, 1]);
      const placed = ids(p);
      await page.type('4');
      await page.key('Enter');
      p = await until(page, `p.saved === "Saved" && p.pending === 0 && p.fight.rows.find((r) => r.id === ${q(id)}).ini === 4`);
      assert.deepStrictEqual(ids(p), placed, 'a second Speed leaves it where it is');
      assert.match((await log(run)).at(-1), /: Speed 4; the order stays as it started\.$/);
    });
  });

  // Task 23: a roll back from the server takes focus to its card only when focus is on the page or in that card. The
  // test holds the server's answer to /api/roll back (its request handler, wrapped here) so the GM can move on meanwhile.
  it('GURPS: a card\'s roll that comes back after the GM clicked into another box leaves focus in that box', async () => {
    const run = await start('gurps', { randomInt: () => 4 });
    const handlers = run.server.listeners('request');
    // a gate on /api/roll: while it is up, each roll request waits (arrive says one came) until release() lets it on
    let gate = null;
    const release = () => { const g = gate; gate = null; if (g) g.held.splice(0).forEach((go) => go()); };
    run.server.removeAllListeners('request');
    run.server.on('request', (req, res) => {
      const go = () => handlers.forEach((h) => h.call(run.server, req, res));
      if (gate && req.url === '/api/roll') { gate.held.push(go); gate.arrive(); } else go();
    });
    await withPage({ width: 1449, height: 762 }, async (page) => {
      await page.focusEvents();
      await fightOn(page, run, 1);
      let p = await addMany(page, 'Bouncer', 2);
      p = await peek(page, p, 'Bouncer 1');
      p = await typeInto(page, box(p, 'Bouncer 1', 'speed'), '9');
      p = await peek(page, p, 'Bouncer 2');
      p = await typeInto(page, box(p, 'Bouncer 2', 'st'), 11);
      p = await typeInto(page, box(p, 'Bouncer 2', 'ht'), 10);
      p = await startNow(page);
      const b2 = named(p, 'Bouncer 2').id;
      p = await typeInto(page, `[data-fhp="${b2}"]`, '9 imp vitals');
      const card = `#acting .fcard[data-fcrow="${b2}"]`;
      await until(page, `document.querySelector(${q(card)} + ' button.roll')`);
      try {
        let arrive;
        const arrived = new Promise((r) => { arrive = r; });
        gate = { held: [], arrive };
        await tap(page, `${card} button.roll`);
        // the roll is out and held at the server; while the dice are out, the GM goes on to the Add box
        await Promise.race([arrived, page.sleep(3000).then(() => { throw new Error('the roll request never reached the gate'); })]);
        await tap(page, '#fAddName');
        await focusIs(page, '#fAddName');
        release();
        p = await until(page, `p.fight.rows.find((r) => r.id === ${q(b2)}).cards[0].lines[0].result && p.saved === "Saved" && p.pending === 0`, 5000);
        await page.sleep(150);
        assert.strictEqual(await where(page), '#fAddName', 'focus stays where the GM put it');
      } finally { release(); }
    });
  });

  // Task 23b B7: dice out at the server while another window ends the fight: said, never applied
  // Task 23b fix round 1, M1: words typed in a damage box when another window ends the fight are said, not lost
  it('CoC: words typed in a damage box when another window ends the fight are said', async () => {
    const run = await start('coc', { randomInt: () => 3 });
    await withPage({ width: 1449, height: 762 }, async (page) => {
      let p = await netLoft(page, run);
      const iris = named(p, 'Iris Calder').id;
      await tap(page, '#fNext');
      p = await until(page, `p.fight.rows.find((r) => r.id === p.fight.turn).name === "Dock Cultist 1" && p.saved === "Saved" && p.pending === 0`);
      await tap(page, `[data-fmelee="${iris}|fightBack"]`);
      await until(page, 'p.fight.melee && !p.fight.melee.rolling');
      await tap(page, `[data-fmlvl="${iris}|defence|fail"]`);
      p = await until(page, `p.fight.melee === null && p.fight.dmg && p.fight.dmg.on === ${q(iris)} && p.saved === "Saved" && p.pending === 0`);
      await typeInto(page, `[data-fhp="${iris}"]`, '7', { enter: false, settle: false });
      await fromOther(run, [{ type: 'fightEnd', fight: p.fight.id }]);
      await page.waitFor(`document.querySelector('#notices').textContent.includes('Not sent: 7 (Iris Calder): that fight has ended.')`, 5000);
    });
  });

  it('GURPS: a hit\'s dice that come back after the fight has ended are said, not applied', async () => {
    const run = await start('gurps', { randomInt: () => 4 });
    const handlers = run.server.listeners('request');
    let slow = 0;
    run.server.removeAllListeners('request');
    run.server.on('request', (req, res) => {
      const go = () => handlers.forEach((h) => h.call(run.server, req, res));
      if (slow && req.url === '/api/roll') setTimeout(go, slow); else go();
    });
    await withPage({ width: 1449, height: 762 }, async (page) => {
      await fightOn(page, run, 1);
      let p = await startNow(page);
      const foe = p.fight.rows.find((r) => r.kind !== 'pc' && r.in && Number.isFinite(r.hp));
      slow = 800;
      await tap(page, `[data-fhp="${foe.id}"]`);
      await page.type('2d+1 cr torso');
      await page.key('Enter');
      await fromOther(run, [{ type: 'fightEnd', fight: p.fight.id }]);
      await page.waitFor(`document.querySelector('#notices').textContent.includes('2d+1 cr torso rolled 9, but that fight has ended: not applied.')`, 5000);
      slow = 0;
      const st = (await (await fetch(`${run.base}/api/state`)).json()).state;
      assert.ok(!st.fight, 'the fight is over');
      assert.ok(!st.events.some((e) => /hit by|2d\+1/.test(e.text) && e.fight), 'nothing applied');
    });
  });

  it('CoC, after Start: a DEX typed, then a held click on another row\'s damage box: the row re-places only after the release, and the click lands on the row aimed at', async () => {
    const run = await start('coc');
    await withPage({ width: 1449, height: 762 }, async (page) => {
      await page.focusEvents();
      await fightOn(page, run, 0);
      let p = await startNow(page);
      p = await peek(page, p, 'Warden Hale');
      const hale = named(p, 'Warden Hale').id;
      const was = ids(p);
      const other = p.fight.rows.find((r) => r.kind !== 'pc' && r.in && r.id !== hale && Number.isFinite(r.hp));
      await tap(page, box(p, 'Warden Hale', 'dex'));
      await page.type('90');
      await heldPress(page, `[data-fhp="${other.id}"]`, async () => {
        let rows = null;
        for (let i = 0; i < 20; i++) { rows = await serverRows(run); if (rows.find((r) => r.id === hale).dex === 90) break; await page.sleep(40); }
        assert.strictEqual(rows.find((r) => r.id === hale).dex, 90, 'committed on the press');
        assert.deepStrictEqual(rows.map((r) => r.id), was, 'nothing moves under the pointer');
      });
      p = await until(page, `p.saved === "Saved" && p.pending === 0 && p.fight.rows.findIndex((r) => r.id === ${q(hale)}) === 0`);
      assert.deepStrictEqual(ids(p).filter((x) => x !== hale), was.filter((x) => x !== hale));
      assert.strictEqual(await where(page), `data-fhp=${other.id}`);
      assert.deepStrictEqual(p.errors, []);
    });
  });
});


describe('Physical dice on CoC rows, cards and the Shoot strip (step 6b Task 37), by real input', { skip: browserSkip() }, () => {
  const seq = (...v) => { let i = 0; return () => v[i++ % v.length]; };
  for (const [w, h] of SIZES) {
    it(`${w}: Dock Cultist 2's Fight Back typed 31 on its row, its CON typed 70, Iris's bout typed 7: each logged as typed`, async () => {
      const run = await start('coc', { randomInt: () => 3 });
      await withPage({ width: w, height: h }, async (page) => {
        let p = await netLoft(page, run);
        const iris = named(p, 'Iris Calder').id;
        const c2 = named(p, 'Dock Cultist 2').id;
        // Iris acts (a PC: no box for her side); the cultist's own box on its row, typed, Enter: its usual Fight Back
        const mbox = `[data-ftyped="mdef|${c2}"]`;
        // Task 38 changed this on purpose: the row's box is "def" whatever attacks (the attacker's "atk" is on its own
        // row), and a PC attacker has no "atk" box at all
        assert.strictEqual(await attrOf(page, mbox, 'placeholder'), 'def');
        assert.strictEqual(await page.evaluate(`Boolean(document.querySelector('[data-ftyped^="matk|"]'))`), false);
        sane(p, `${w} the melee box on the rows`);
        await typeInto(page, mbox, '31', { settle: false });
        p = await until(page, `p.fight.melee && !p.fight.melee.rolling && p.fight.melee.response === "fightBack"`);
        await tap(page, `[data-fmlvl="${c2}|attack|regular"]`);
        p = await until(page, `p.fight.melee === null && p.fight.dmg && p.saved === "Saved" && p.pending === 0`);
        assert.deepStrictEqual((await logOf(run)).slice(-1), ['Iris Calder: Regular; Dock Cultist 2 Fights Back: Regular (typed 31): a tie: Iris Calder hits Dock Cultist 2.']);
        assert.strictEqual(named(p, 'Dock Cultist 2').meleeDefences, 1);
        // the damage box the hit opened: the dice as its placeholder, short for the short box, both forms in its title
        // and description (Task 38)
        assert.deepStrictEqual(await page.evaluate(`(() => { const b = document.querySelector('[data-fhp="${c2}"]'); return [b.placeholder, b.title, b.getAttribute('aria-description')]; })()`),
          ['1D6+DB', 'The dice, e.g. 1D6+DB, or the total rolled, e.g. 7', 'The dice, e.g. 1D6+DB, or the total rolled, e.g. 7']);
        // 7 damage, 6 after armour: a Major Wound; its CON rolled at the table, 70, typed beside Roll
        await typeInto(page, `[data-fhp="${c2}"]`, '7');
        const card = `#acting .fcard[data-fcrow="${c2}"]`;
        p = await until(page, `document.querySelector(${q(card)}) && p.saved === "Saved" && p.pending === 0`);
        await typeInto(page, `${card} input.typed`, '70');
        p = await until(page, `p.fight.rows.find((r) => r.id === ${q(c2)}).cards[0].lines[0].result && p.saved === "Saved" && p.pending === 0`);
        assert.deepStrictEqual((await logOf(run)).slice(-1), ['Dock Cultist 2: Major wound, CON 55, rolled 70 (typed), Fail.']);
        assert.deepStrictEqual(await texts(page, `${card} .clines .offer`), ['Prone, Unconscious']);
        sane(p, `${w} the typed card`);
        // Iris's SAN: Passed tapped, and the bout's 1D10 rolled at the table: 7 typed beside Temporary insanity
        await typeInto(page, `[data-fhp="${iris}"]`, 's-6');
        const icard = `#acting .fcard[data-fcrow="${iris}"]`;
        p = await until(page, `document.querySelector(${q(icard)}) && p.saved === "Saved" && p.pending === 0`);
        await tap(page, `${icard} button.pass`);
        p = await until(page, `p.fight.rows.find((r) => r.id === ${q(iris)}).cards[0].lines[0].result && p.saved === "Saved" && p.pending === 0`);
        await typeInto(page, `${icard} input.typed`, '7');
        p = await until(page, `(p.fight.rows.find((r) => r.id === ${q(iris)}).cards || []).length === 0 && p.saved === "Saved" && p.pending === 0`);
        const st = (await (await fetch(`${run.base}/api/state`)).json()).state;
        assert.deepStrictEqual(st.fight.rows.find((r) => r.id === iris).bout, { left: 7, of: 7, from: 1 });
        assert.deepStrictEqual((await logOf(run)).slice(-1), ['Iris Calder: SAN loss: Temporary insanity, a bout of 7 rounds (typed).']);
        sane(p, `${w} the typed bout`);
        await shot(page, `t37-coc-${w}`);
      });
    });
  }

  it('a dive typed 12, the Aimed chip tapped on by hand, and a cultist\'s shot typed 20', async () => {
    const run = await start('coc', { randomInt: seq(0, 5) });
    await withPage({ width: 1449, height: 762 }, async (page) => {
      let p = await netLoft(page, run);
      const iris = named(p, 'Iris Calder').id;
      const c2 = named(p, 'Dock Cultist 2').id;
      await tap(page, `[data-fshoot="${c2}"]`);
      p = await until(page, 'p.fight.shot');
      // the cultist's Dodge to dive, rolled at the table
      await typeInto(page, `[data-ftyped="dive|${c2}"]`, '12');
      p = await until(page, `p.fight.shot && p.fight.shot.dive && p.fight.rows.find((r) => r.id === ${q(c2)}).lostAttack && p.saved === "Saved" && p.pending === 0`);
      assert.deepStrictEqual((await logOf(run)).slice(-1), ['Dock Cultist 2 dives for cover: Dodge rolled 12 (typed), Regular: a penalty die on the shot; loses its next 2 attacks.']);
      // Iris aimed last round and nobody tapped it: the Aimed chip is live, and tapped on it counts
      const aim = `[data-fshc="${c2}|aim"]`;
      assert.strictEqual(await page.evaluate(`document.querySelector(${q(aim)}).disabled`), false);
      await tap(page, aim);
      p = await until(page, 'p.fight.shot && p.fight.shot.chips.includes("aim")');
      await tap(page, `[data-fshlvl="${c2}|regular"]`);
      p = await until(page, 'p.fight.shot && p.fight.shot.last && p.saved === "Saved" && p.pending === 0');
      assert.match((await logOf(run)).slice(-1)[0], /aimed/);
      // Dock Cultist 1's shot at Iris, rolled at the table: 20 typed beside Roll
      await tap(page, '#fNext');
      p = await until(page, 'p.fight.rows.find((r) => r.id === p.fight.turn).name === "Dock Cultist 1" && p.saved === "Saved" && p.pending === 0');
      await tap(page, `[data-fshoot="${iris}"]`);
      p = await until(page, 'p.fight.shot');
      await typeInto(page, `[data-ftyped="shot|${iris}"]`, '20');
      p = await until(page, `p.fight.shot && p.fight.shot.last && p.fight.dmg && p.saved === "Saved" && p.pending === 0`);
      assert.match((await logOf(run)).slice(-1)[0], /rolled 20 \(typed\): Regular: a hit\.$/);
      sane(p, 'the typed shot');
    });
  });
});

describe('Typed rolls, fix round (step 6b Task 37), by real input', { skip: browserSkip() }, () => {
  // the run sheet's notices (#notices), each note's words without its ✕
  const notes = (page) => page.evaluate('Array.from(document.querySelectorAll("#notices p"), (n) => n.firstChild.textContent.trim())');
  const focusIs = (page, sel) => page.waitFor(`document.activeElement === document.querySelector(${q(sel)})`, 3000);
  // two Bouncers, Bouncer 1 fastest; `more` typed on Bouncer 2 in its panel
  async function bouncers(page, run, more) {
    let p = await fightOn(page, run, 1);
    await tap(page, '#fAddCount');
    await page.type('2');
    await tap(page, '#fAddName');
    await page.type('Bouncer');
    await page.waitFor('document.querySelector("[data-faddnew]")');
    await tap(page, '[data-faddnew]');
    p = await until(page, 'p.fight.rows.some((r) => r.name === "Bouncer 2") && p.saved === "Saved" && p.pending === 0');
    p = await peek(page, p, 'Bouncer 1');
    p = await typeInto(page, box(p, 'Bouncer 1', 'speed'), '9');
    p = await peek(page, p, 'Bouncer 2');
    for (const [key, value] of more) p = await typeInto(page, box(p, 'Bouncer 2', key), value);
    await tap(page, '#fNext');
    if (await page.evaluate('Boolean(document.querySelector("#fStartAnyway"))')) await tap(page, '#fStartAnyway');
    return until(page, 'p.fight.started && p.saved === "Saved" && p.pending === 0');
  }

  // PRENTICE review I1: one typed number per foe. The row's box and the panel's show the same number; a defence tapped
  // on either takes it, logged typed, counted once, and both boxes empty. Dice fixed at 4 (a server roll is 12).
  // PRENTICE review M1: cards left waiting fold to one line each (name, what is due, ✕), the newest open; with five on
  // one foe at 1449x762 its panel's Defend row stays in view. A folded card opens on a tap; ✕ still dismisses at once.
  it('GURPS 1449: five ignored cards on Bouncer 2 fold to lines and its Defend row stays in view; a tap opens one, ✕ dismisses one', async () => {
    const run = await start('gurps', { randomInt: () => 4 });
    await withPage({ width: 1449, height: 762 }, async (page) => {
      let p = await bouncers(page, run, [['st', 11], ['ht', 10], ['dx', 10], ['parry', 9]]);
      const b2 = named(p, 'Bouncer 2').id;
      for (const hit of ['12 imp vitals', '7 cr', '30 cut neck', '9 imp vitals', '8 cr skull']) {
        const n = named(p, 'Bouncer 2').cards.length;
        p = await typeInto(page, `[data-fhp="${b2}"]`, hit);
        p = await until(page, `p.fight.rows.find((r) => r.id === ${q(b2)}).cards.length > ${n} && p.saved === "Saved" && p.pending === 0`);
      }
      assert.strictEqual(named(p, 'Bouncer 2').cards.length, 5);
      p = await peek(page, p, 'Bouncer 2');
      const look = await page.evaluate(`(() => {
        const a = document.querySelector('#acting').getBoundingClientRect();
        const d = document.querySelector('#acting .pdefs').getBoundingClientRect();
        const cards = Array.from(document.querySelectorAll('#acting .fcard'));
        return { a: [Math.round(a.top), Math.round(a.bottom)], d: [Math.round(d.top), Math.round(d.bottom)], st: document.querySelector('#acting').scrollTop, sh: document.querySelector('#acting').scrollHeight,
          strip: Math.round(document.querySelector('#acting .fcards').getBoundingClientRect().height), inView: d.top >= Math.max(a.top, 0) - 1 && d.bottom <= Math.min(a.bottom, innerHeight) + 1,
          folded: cards.filter((c) => c.classList.contains('fold')).length, open: cards.filter((c) => !c.classList.contains('fold')).length,
          lineH: Math.max(...cards.filter((c) => c.classList.contains('fold')).map((c) => Math.round(c.getBoundingClientRect().height))) };
      })()`);
      assert.deepStrictEqual([look.folded, look.open], [4, 1], JSON.stringify(look));
      assert.ok(look.lineH <= 34, `a folded card is one line (${look.lineH} px)`);
      assert.ok(look.inView, `the Defend row is in view: ${JSON.stringify(look)}`);
      // a folded card says what is due and opens on a tap
      const folded = '#acting .fcard.fold';
      assert.match(await text(page, `${folded} [data-fcardopen]`), /\S/);
      const id = await page.evaluate(`document.querySelector(${q(folded)}).dataset.fcard`);
      await tap(page, `${folded} [data-fcardopen]`);
      await page.waitFor(`!document.querySelector('#acting .fcard[data-fcard="${id}"]').classList.contains('fold')`, 3000);
      // ✕ on a folded card dismisses it in one tap, as on an open one
      const other = await page.evaluate(`document.querySelector(${q(folded)}).dataset.fcard`);
      await tap(page, `#acting .fcard.fold[data-fcard="${other}"] .x`);
      p = await until(page, `p.fight.rows.find((r) => r.id === ${q(b2)}).cards.length === 4 && p.saved === "Saved" && p.pending === 0`);
      assert.ok(!named(p, 'Bouncer 2').cards.some((c) => c.id === other));
      sane(p, 'folded cards 1449');
      assert.deepStrictEqual(p.errors, []);
    });
  });

  it('GURPS: 7 typed in the panel\'s box, the row\'s Parry tapped: typed, one parry, both boxes empty; and the reverse with Dodge', async () => {
    const run = await start('gurps', { randomInt: () => 4 });
    await withPage({ width: 1449, height: 762 }, async (page) => {
      let p = await bouncers(page, run, [['st', 11], ['ht', 10], ['dx', 10], ['parry', 9]]);
      const b2 = named(p, 'Bouncer 2').id;
      p = await peek(page, p, 'Bouncer 2');
      const rowBox = `li[data-frow="${b2}"] .defs input.typed`;
      const panelBox = `#acting [data-ftyped="pdef|${b2}"]`;
      // the row's box reads as a place to type, as the panel's does
      assert.deepStrictEqual([await attrOf(page, rowBox, 'placeholder'), await attrOf(page, panelBox, 'placeholder')], ['rolled', 'rolled']);
      const both = () => page.evaluate(`[document.querySelector(${q(rowBox)}).value, document.querySelector(${q(panelBox)}).value]`);
      await typeInto(page, panelBox, '7', { enter: false, settle: false });
      assert.deepStrictEqual(await both(), ['7', '7'], 'the row\'s box shows the panel\'s number');
      await tap(page, `[data-fdef="${b2}|parry"]`);
      p = await until(page, `p.fight.rows.find((r) => r.id === ${q(b2)}).parries === 1 && p.saved === "Saved" && p.pending === 0`);
      assert.deepStrictEqual((await logOf(run)).slice(-1), ['Bouncer 2: Parry 9, rolled 7 (typed), made it by 2.']);
      await page.waitFor(`document.querySelector(${q(rowBox)}).value === "" && document.querySelector(${q(panelBox)}).value === ""`, 3000);
      assert.strictEqual(named(p, 'Bouncer 2').parries, 1, 'counted once');
      // the reverse: typed in the row's box, the panel's Dodge tapped
      await typeInto(page, rowBox, '6', { enter: false, settle: false });
      assert.deepStrictEqual(await both(), ['6', '6']);
      const dodge = await page.evaluate(`document.querySelector('[data-fpdef="${b2}|dodge"]').textContent`);
      await tap(page, `[data-fpdef="${b2}|dodge"]`);
      p = await settled(page);
      await page.waitFor(`document.querySelector(${q(rowBox)}).value === "" && document.querySelector(${q(panelBox)}).value === ""`, 3000);
      // the dodge's log line lands after the page settles: wait for it (a slow runner read the parry's line before it)
      const dodged = new RegExp(`^Bouncer 2: ${dodge.replace(/[()]/g, '.')}, rolled 6 \\(typed\\)`);
      let last = '';
      for (const end = Date.now() + 5000; Date.now() < end; await new Promise((r) => setTimeout(r, 50))) {
        last = (await logOf(run)).slice(-1)[0];
        if (dodged.test(last)) break;
      }
      assert.match(last, dodged);
      assert.deepStrictEqual(p.errors, []);
    });
  });

  it('GURPS: a number typed for a skipped line goes with it; a manoeuvre set ahead shows on the row', async () => {
    const run = await start('gurps', { randomInt: () => 4 });
    await withPage({ width: 1449, height: 762 }, async (page) => {
      let p = await bouncers(page, run, [['st', 11], ['ht', 10], ['dx', 10], ['parry', 9]]);
      const b2 = named(p, 'Bouncer 2').id;
      // (a defence typed and Entered with two defences open is not a table step (the GM, 2026-12-08): not tested)
      // a card: 9 typed beside Roll and not sent, then the line skipped: the 9 goes with it
      p = await typeInto(page, `[data-fhp="${b2}"]`, '9 imp vitals');
      const card = `#acting .fcard[data-fcrow="${b2}"]`;
      await page.waitFor(`document.querySelector(${q(card)})`, 3000);
      await typeInto(page, `${card} input.typed`, '9', { enter: false, settle: false });
      await tap(page, `${card} .clines li:nth-child(1) .decline.skip`);
      p = await until(page, `p.fight.rows.find((r) => r.id === ${q(b2)}).cards[0].lines[0].declined && p.saved === "Saved" && p.pending === 0`);
      assert.strictEqual(await page.evaluate(`document.querySelector(${q(`${card} input.typed`)}).value`), '');
      // Bouncer 2's All-Out Attack set ahead, from its panel: its row shows it, for its next turn
      p = await peek(page, p, 'Bouncer 2');
      await tap(page, `#acting [data-fman="${b2}|all-out attack"]`);
      p = await until(page, `p.fight.rows.find((r) => r.id === ${q(b2)}).manoeuvre === "all-out attack" && p.saved === "Saved" && p.pending === 0`);
      assert.strictEqual(await text(page, `li[data-frow="${b2}"] [data-fmanrow]`), 'AoA');
      assert.match(await attrOf(page, `li[data-frow="${b2}"] [data-fmanrow]`, 'title'), /set off its turn: for its next turn/);
      for (let i = 0; i < 12 && p.fight.turn !== b2; i++) {
        const was = p.fight.turn;
        await tap(page, '#fNext');
        p = await until(page, `p.fight.turn !== ${q(was)} && p.saved === "Saved" && p.pending === 0`);
      }
      assert.equal(p.fight.turn, b2);
      assert.strictEqual(await text(page, `li[data-frow="${b2}"] [data-fmanrow]`), 'AoA', 'kept on its turn');
    });
  });

  for (const [w, h] of SIZES) {
    it(`GURPS at ${w}: a made-up foe with no HT: its card offers Passed and Failed; Failed on the death check offers Mortal wound and Dead`, async () => {
      const run = await start('gurps', { randomInt: () => 4 });
      await withPage({ width: w, height: h }, async (page) => {
        let p = await bouncers(page, run, [['st', 11], ['dx', 10], ['parry', 9]]);
        const b2 = named(p, 'Bouncer 2').id;
        assert.strictEqual(named(p, 'Bouncer 2').ht, null);
        p = await typeInto(page, `[data-fhp="${b2}"]`, '9 imp vitals');
        const card = `#acting .fcard[data-fcrow="${b2}"]`;
        p = await until(page, `document.querySelector(${q(card)}) && p.saved === "Saved" && p.pending === 0`);
        assert.strictEqual(await attrOf(page, `${card} button.roll`, 'disabled'), '', 'Roll still waits for HT');
        assert.strictEqual(await text(page, `${card} .cht .note`), 'for Roll, or tap Passed or Failed');
        await tap(page, `${card} button.fail`);
        p = await until(page, `p.fight.rows.find((r) => r.id === ${q(b2)}).cards[0].lines[0].result && p.saved === "Saved" && p.pending === 0`);
        assert.deepStrictEqual(named(p, 'Bouncer 2').cards[0].lines[0].offers, ['mortal', 'dead']);
        assert.deepStrictEqual((await logOf(run)).slice(-1), ['Bouncer 2: death check (−1×HP), failed.']);
        // the knockdown is next: the taps again
        await page.waitFor(`document.querySelector(${q(`${card} button.pass:not([disabled])`)})`, 3000);
        sane(p, `no-HT card ${w}`);
        await tap(page, `${card} .clines li:nth-child(1) .offer`);
        p = await until(page, `p.fight.rows.find((r) => r.id === ${q(b2)}).conds.includes("Mortal wound") && p.saved === "Saved" && p.pending === 0`);
      });
    });
  }

  // Task 38 changed this on purpose: the attacker's "atk" is one box on its own row (key `matk|<attacker>`), so the wait
  // runs the other way: Enter in a target's "def" with "atk" empty goes to "atk", and Enter there goes on with that row
  it('CoC: NPC against NPC, Enter in "def" with "atk" empty goes to "atk" on the attacker\'s row; both typed, one exchange; "0" on a d100 is refused in the server\'s words', async () => {
    const run = await start('coc', { randomInt: () => 3 });
    await withPage({ width: 1449, height: 762 }, async (page) => {
      let p = await netLoft(page, run);
      await tap(page, '#fNext');
      p = await until(page, 'p.fight.rows.find((r) => r.id === p.fight.turn).name === "Dock Cultist 1" && p.saved === "Saved" && p.pending === 0');
      const c1 = named(p, 'Dock Cultist 1').id;
      const c2 = named(p, 'Dock Cultist 2').id;
      const atk = `[data-ftyped="matk|${c1}"]`;
      const def = `[data-ftyped="mdef|${c2}"]`;
      assert.strictEqual(await page.evaluate(`document.querySelector(${q(atk)}).closest('li').dataset.frow`), c1, 'atk is on the attacker\'s row');
      assert.strictEqual(await page.evaluate(`document.querySelectorAll('[data-ftyped^="matk|"]').length`), 1, 'one atk box');
      assert.match(await attrOf(page, def, 'title'), /with Dock Cultist 1's atk empty, Enter goes there first/);
      const before = (await logOf(run)).length;
      await typeInto(page, def, '22', { settle: false });
      // Enter in def with atk empty: focus to atk, nothing sent
      await focusIs(page, atk);
      p = await page.evaluate(PROBE); // read after the Enter, not the probe from before it
      assert.strictEqual(p.fight.melee, null, 'Enter in def with atk empty opens no exchange');
      assert.strictEqual((await logOf(run)).length, before, 'and logs nothing');
      await typeInto(page, atk, '0', { settle: false });
      // atk holds 0: refused by the server in its own words, nothing logged
      await page.waitFor('Array.from(document.querySelectorAll("#notices p")).some((n) => /Not taken: a typed d100 roll is a whole number from 1 to 100/.test(n.textContent))', 3000);
      assert.strictEqual((await logOf(run)).length, before);
      await typeInto(page, atk, '31', { settle: false });
      p = await until(page, `p.fight.melee === null && p.saved === "Saved" && p.pending === 0 && p.fight.rows.find((r) => r.id === ${q(c2)}).meleeDefences === 1`);
      assert.deepStrictEqual((await logOf(run)).slice(-1), ['Dock Cultist 1: Regular (typed 31); Dock Cultist 2 Fights Back: Regular (typed 22): a tie: Dock Cultist 1 hits Dock Cultist 2.']);
    });
  });
});

describe('Typed rolls, fix round 2 (step 6b Task 37), by real input', { skip: browserSkip() }, () => {
  it('CoC: the bout\'s die typed "0" is a 10', async () => {
    const run = await start('coc', { randomInt: () => 3 });
    await withPage({ width: 1449, height: 762 }, async (page) => {
      let p = await netLoft(page, run);
      const iris = named(p, 'Iris Calder').id;
      await typeInto(page, `[data-fhp="${iris}"]`, 's-6');
      const icard = `#acting .fcard[data-fcrow="${iris}"]`;
      p = await until(page, `document.querySelector(${q(icard)}) && p.saved === "Saved" && p.pending === 0`);
      await tap(page, `${icard} button.pass`);
      p = await until(page, `p.fight.rows.find((r) => r.id === ${q(iris)}).cards[0].lines[0].result && p.saved === "Saved" && p.pending === 0`);
      await typeInto(page, `${icard} input.typed`, '0');
      p = await until(page, `(p.fight.rows.find((r) => r.id === ${q(iris)}).cards || []).length === 0 && p.saved === "Saved" && p.pending === 0`);
      const st = (await (await fetch(`${run.base}/api/state`)).json()).state;
      assert.deepStrictEqual(st.fight.rows.find((r) => r.id === iris).bout, { left: 10, of: 10, from: 1 });
      assert.deepStrictEqual((await logOf(run)).slice(-1), ['Iris Calder: SAN loss: Temporary insanity, a bout of 10 rounds (typed).']);
    });
  });

  // `speed` 9 puts the Bouncer first in the round; 1 puts it last, so the Next after its forgotten turn starts a new
  // round (fix round 3: the late pick is the previous actor's, across a round's end)
  const lateAim = (speed) => async () => {
    const run = await start('gurps', { randomInt: () => 4 });
    await withPage({ width: 1449, height: 762 }, async (page) => {
      let p = await fightOn(page, run, 1);
      await tap(page, '#fAddName');
      await page.type('Bouncer');
      await page.waitFor('document.querySelector("[data-faddnew]")');
      await tap(page, '[data-faddnew]');
      p = await until(page, 'p.fight.rows.some((r) => r.name === "Bouncer") && p.saved === "Saved" && p.pending === 0');
      p = await peek(page, p, 'Bouncer');
      p = await typeInto(page, box(p, 'Bouncer', 'speed'), String(speed));
      await tap(page, '#fNext');
      if (await page.evaluate('Boolean(document.querySelector("#fStartAnyway"))')) await tap(page, '#fStartAnyway');
      p = await until(page, 'p.fight.started && p.saved === "Saved" && p.pending === 0');
      const b = named(p, 'Bouncer').id;
      const live = p.fight.rows.filter((r) => r.in && !r.out).map((r) => r.id);
      assert.strictEqual(speed === 1 ? live[live.length - 1] : live[0], b, `the Bouncer is ${speed === 1 ? 'last' : 'first'} in the order`);
      const aimOf = async () => (await (await fetch(`${run.base}/api/state`)).json()).state.fight.rows.find((r) => r.id === b).aim;
      // Next until the turn is the Bouncer's (`n` times round), or just past it
      const toTurn = async (past) => {
        for (let i = 0; i < 20; i++) {
          if (p.fight.turn === b && !past) return;
          const was = p.fight.turn;
          await tap(page, '#fNext');
          p = await until(page, `p.fight.turn !== ${q(was)} && p.saved === "Saved" && p.pending === 0`);
          if (past && was === b) return;
        }
        throw new Error('the turn never came round');
      };
      const aimBtn = `#acting [data-fman="${b}|aim"]`;
      await toTurn(false);
      p = await peek(page, p, 'Bouncer');
      await tap(page, aimBtn);
      p = await until(page, `p.saved === "Saved" && p.pending === 0`);
      assert.strictEqual(await aimOf(), 1);
      await toTurn(true); // its aim turn ends
      await toTurn(false); // its next turn: the Aim is forgotten
      const round = p.fight.round;
      await toTurn(true); // and ends with no pick
      if (speed === 1) assert.strictEqual(p.fight.round, round + 1, 'the Next after the last row starts a new round');
      assert.strictEqual(await aimOf(), 0);
      p = await peek(page, p, 'Bouncer');
      await tap(page, aimBtn);
      p = await until(page, `p.saved === "Saved" && p.pending === 0`);
      assert.strictEqual(await aimOf(), 2, 'the late Aim counts on');
      await toTurn(false); // its next turn starts clear: the late pick was the turn just gone's
      p = await peek(page, p, 'Bouncer');
      await page.waitFor(`document.querySelector(${q(aimBtn)}) && document.querySelector(${q(aimBtn)}).getAttribute('aria-pressed') === 'false'`, 3000);
      await tap(page, aimBtn);
      p = await until(page, `p.saved === "Saved" && p.pending === 0`);
      assert.strictEqual(await aimOf(), 3);
    });
  };
  it('GURPS: Aim, forgotten next turn, set late after Next (2); on its next turn the usual tap on Aim makes 3', lateAim(9));
  it('GURPS: the round\'s last row: Aim, forgotten, Next into a new round, late Aim (2); its next turn unlit, Aim makes 3 (fix round 3)', lateAim(1));
});

// Task 37 fix round: the entry box never runs into the HP figure beside it, its focus ring counted, focused or not;
// its placeholder has room inside it. Seen on a CoC copy at 1449: the focused box's ring over Dell's HP.
describe('the entry box and the HP figure never overlap (step 6b Task 37 fix round), by real input', { skip: browserSkip() }, () => {
  // every row's entry box against its HP figure: the box's right edge, with its outline when focused, stays left of
  // the figure's left edge; and the placeholder's text fits inside the box
  const clash = (page) => page.evaluate(`(() => {
    const out = [];
    for (const box of document.querySelectorAll('#side ol.to > li[data-frow] input.hpin')) {
      const hp = box.parentElement.querySelector('.hpv:not(.fpv)');
      if (!hp) continue;
      const b = box.getBoundingClientRect();
      const h = hp.getBoundingClientRect();
      const cs = getComputedStyle(box);
      const ring = document.activeElement === box && cs.outlineStyle !== 'none' ? parseFloat(cs.outlineWidth) + parseFloat(cs.outlineOffset) : 0;
      const ctx = document.createElement('canvas').getContext('2d');
      ctx.font = cs.font;
      const room = b.width - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight) - parseFloat(cs.borderLeftWidth) - parseFloat(cs.borderRightWidth);
      const text = ctx.measureText(box.placeholder || '').width;
      if (b.right + ring > h.left || text > room + 0.5) out.push({ row: box.dataset.fhp, right: b.right, ring, hpLeft: h.left, text, room });
    }
    // the "rolled" boxes' placeholders fit too (a clipped "d10(" on a CoC row)
    for (const box of document.querySelectorAll('input.typed')) {
      const cs = getComputedStyle(box);
      const ctx = document.createElement('canvas').getContext('2d');
      ctx.font = cs.font;
      const room = box.getBoundingClientRect().width - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight) - parseFloat(cs.borderLeftWidth) - parseFloat(cs.borderRightWidth);
      if (ctx.measureText(box.placeholder).width > room + 0.5) out.push({ typed: box.dataset.ftyped, placeholder: box.placeholder, room });
    }
    return out;
  })()`);
  for (const [w, h] of SIZES) {
    it(`${w}: CoC rows after Start, and GURPS rows, with no box focused and with each focused`, async () => {
      for (const sys of ['coc', 'gurps']) {
        const run = await start(sys, { randomInt: () => 3 });
        await withPage({ width: w, height: h }, async (page) => {
          let p = sys === 'coc' ? await netLoft(page, run) : await fightOn(page, run, 1);
          // the scan sees nothing if the boxes are not drawn: some HP box with its HP figure beside it must be there
          const drawn = await page.evaluate(`Array.from(document.querySelectorAll('#side ol.to > li[data-frow] input.hpin')).filter((b) => b.parentElement.querySelector('.hpv:not(.fpv)')).length`);
          assert.ok(drawn > 0, `${sys} ${w}: an HP box with its HP figure is drawn`);
          assert.deepStrictEqual(await clash(page), [], `${sys} ${w}: nothing focused`);
          let focused = 0;
          for (const r of p.fight.rows.filter((x) => x.in && x.hp !== null && x.hp !== undefined)) {
            const sel = `[data-fhp="${r.id}"]`;
            if (!(await page.evaluate(`Boolean(document.querySelector(${q(sel)}))`))) continue;
            focused++;
            await tap(page, sel);
            await page.waitFor(`document.activeElement === document.querySelector(${q(sel)})`, 2000);
            assert.deepStrictEqual(await clash(page), [], `${sys} ${w}: ${r.name}'s box focused`);
          }
          assert.ok(focused > 0, `${sys} ${w}: at least one HP box was focused and measured`);
          p = await settled(page);
          sane(p, `${sys} ${w} entry boxes`);
        });
      }
    });
  }
});

// Task 38: a CoC row fits one line. The entry box's placeholder is short with the whole hint in its title and
// description; the dice are one button that opens the stepper on the row's second line; the attacker's "atk" is one box
// on its own row; a long name's reserved width stops at 10 rem (fix round 2: 11 left 1 px). Real input only.
describe('CoC fight rows on one line (step 6b Task 38), by real input', { skip: browserSkip() }, () => {
  const LONG = 'Bartholomew Featherstonehaugh the Younger';
  for (const [w, h] of SIZES) {
    it(`${w}: the split holds from Fight through Start, a turn, the dice set in two taps and a typed attack; the hint is reachable; a long name is capped`, async () => {
      const run = await start('coc', { randomInt: () => 3 });
      await withPage({ width: w, height: h }, async (page) => {
        const edge = async (label) => { const p = await settled(page); return [label, ...split(p)]; };
        const seen = [];
        const at = run.model.beats.findIndex((b) => /Net Loft/.test(b.title));
        let p = await fightOn(page, run, at);
        seen.push(await edge('fight'));
        const iris = named(p, 'Iris Calder').id;
        const c1 = named(p, 'Dock Cultist 1').id;
        const c2 = named(p, 'Dock Cultist 2').id;
        // the hint: short on the box, whole in its title and its description
        const hint = 'Damage -7, healing +3, MP m-2, SAN s-5';
        assert.deepStrictEqual([await attrOf(page, `[data-fhp="${c2}"]`, 'placeholder'), await attrOf(page, `[data-fhp="${c2}"]`, 'title'), await attrOf(page, `[data-fhp="${c2}"]`, 'aria-description')],
          ['-7 / +3…', hint, hint]);
        await tap(page, '#fNext');
        await page.waitFor('document.querySelector("#fStartAnyway")', 3000);
        await tap(page, '#fStartAnyway');
        p = await until(page, 'p.fight.started && p.saved === "Saved" && p.pending === 0');
        seen.push(await edge('start'));
        assert.strictEqual(p.fight.turn, iris);
        // a bonus die in two taps: the ± button, then the stepper's +, which has focus
        const dice = `[data-fmdopen="${c2}"]`;
        assert.deepStrictEqual([await text(page, dice), await attrOf(page, dice, 'aria-pressed')], ['±', 'false']);
        await tap(page, dice);
        await page.waitFor(`document.activeElement === document.querySelector('[data-fmdice="${c2}|1"]')`, 3000);
        assert.strictEqual(await attrOf(page, dice, 'aria-pressed'), 'true');
        await tap(page, `[data-fmdice="${c2}|1"]`);
        p = await until(page, `p.fight.rows.find((r) => r.id === ${q(c2)}).meleeDice === "+1"`);
        assert.match(await attrOf(page, dice, 'title'), /bonus die/);
        seen.push(await edge('a bonus die'));
        // a tap on the button shuts the stepper, the die kept, focus on the button
        await tap(page, dice);
        await page.waitFor(`document.activeElement === document.querySelector(${q(dice)}) && !document.querySelector('[data-fmdice="${c2}|1"]')`, 3000);
        p = await until(page, `p.fight.rows.find((r) => r.id === ${q(c2)}).meleeDice === "+1"`);
        // the next turn: Dock Cultist 1 attacks; its "atk" is on its own row, the one on the page; typed, then Dodge on
        // Iris's row: the typed roll goes to the server marked typed, and the log says so
        await tap(page, '#fNext');
        p = await until(page, `p.fight.turn === ${q(c1)} && p.saved === "Saved" && p.pending === 0`);
        seen.push(await edge('a turn'));
        assert.strictEqual(await page.evaluate(`document.querySelectorAll('[data-ftyped^="matk|"]').length`), 1);
        assert.strictEqual(await page.evaluate(`document.querySelector('[data-ftyped="matk|${c1}"]').closest('li').dataset.frow`), c1);
        assert.strictEqual(await page.evaluate(`Boolean(document.querySelector('[data-ftyped="mdef|${iris}"]'))`), false, 'a PC has no def box');
        await page.evaluate(`(() => { window.__rolls = []; const of = window.fetch; window.fetch = (u, o) => { if (String(u).includes('/api/roll')) window.__rolls.push(JSON.parse(o.body)); return of(u, o); }; return true; })()`);
        await typeInto(page, `[data-ftyped="matk|${c1}"]`, '44', { settle: false });
        // one line says so (Task 38 fix round, M2); then the state after the Enter: no exchange, no roll asked for yet
        await page.waitFor('Array.from(document.querySelectorAll("#notices p")).some((n) => n.firstChild.textContent.trim() === "44: tap the row it attacks.")', 3000);
        p = await page.evaluate(PROBE);
        assert.strictEqual(p.fight.melee, null, 'Enter in atk waits for the tap on the row it attacks');
        assert.deepStrictEqual(await page.evaluate('window.__rolls'), [], 'and no roll was asked for');
        await tap(page, `[data-fmelee="${iris}|dodge"]`);
        p = await until(page, 'p.fight.melee && !p.fight.melee.rolling');
        const sent = JSON.parse(await page.evaluate('JSON.stringify(window.__rolls)'));
        assert.deepStrictEqual(sent.map((b) => b.rolls.map((x) => x.typed)), [[44]], JSON.stringify(sent));
        await tap(page, `[data-fmlvl="${iris}|defence|fail"]`);
        p = await until(page, 'p.fight.melee === null && p.saved === "Saved" && p.pending === 0');
        assert.match((await logOf(run)).slice(-1)[0], /^Dock Cultist 1: Fail \(typed 44\); Iris Calder Dodges: Fail/);
        seen.push(await edge('a typed attack'));
        assert.strictEqual(new Set(seen.map((x) => `${x[1]}|${x[2]}|${x[3]}|${x[4]}`)).size, 1, `${w}: the split moved ${JSON.stringify(seen)}`);
        sane(p, `t38 ${w}`);
        // a long name (Task 38 fix round; 10 rem since fix round 2): CoC's row name reserves at most 10 rem, cut with "…" past it, whole in its
        // title; the folds stay as they were (the old page's "the run list stays open at 1449" was its own layout: the one page folds
        // by its own rule at Fight, #897 g R5)
        const folds = [p.layout.auto.l, p.layout.auto.r];
        const atStart = p.layout.nameMax;
        p = await addNew(page, LONG);
        const nm = await page.evaluate(`(() => { const n = Array.from(document.querySelectorAll('#side ol.to > li > .nm')).find((x) => x.textContent === ${q(LONG)}); return [n.title.startsWith(${q(LONG)}), parseFloat(n.style.minWidth || '0'), 10 * parseFloat(getComputedStyle(document.documentElement).fontSize), getComputedStyle(n).textOverflow]; })()`);
        assert.strictEqual(nm[0], true, 'the whole name in its title');
        assert.ok(nm[1] > 0 && nm[1] <= nm[2], `its reserved width ${nm[1]} is at most 10 rem (${nm[2]})`);
        assert.strictEqual(nm[3], 'ellipsis');
        // at 1449 the whole reserve does not fit the fight as it is laid out (the left column open): the name reserves no
        // more than the widest at Start and is cut. At 1280 and 1100 the columns folded at Fight leave room for all of it;
        // the 1920 test below asks for the whole reserve
        if (w === 1449) assert.strictEqual(nm[1], atStart, `1449: the long name reserves the widest at Start (${atStart}), not ${nm[1]}`);
        else assert.strictEqual(nm[1], nm[2], `${w}: the whole 10 rem fits here`);
        p = await settled(page);
        assert.deepStrictEqual([p.layout.auto.l, p.layout.auto.r], folds, `${w}: the long name moved the folds`);
        // and the panel stays where it was, beside the order or under it (a name added mid-fight reserves its whole width
        // only where that fits as the fight is laid out; else it is cut)
        assert.strictEqual(p.layout.beside, seen.at(-1)[1].endsWith('/true'), `${w}: the long name moved the panel`);
        sane(p, `t38 long name ${w}`);
        await shot(page, `t38-coc-${w}`);
      });
    });
  }

  // Task 38 fix round, M1: Enter in atk goes on with the remembered row only while its def still holds a number; M3:
  // the stepper opened while the row's exchange is open leaves focus on the dice button, never a disabled one
  it('NPC against NPC: def emptied after its Enter, atk\'s Enter sends nothing; the stepper during an exchange keeps focus on ±', async () => {
    const run = await start('coc', { randomInt: () => 3 });
    await withPage({ width: 1449, height: 762 }, async (page) => {
      let p = await netLoft(page, run);
      await tap(page, '#fNext');
      p = await until(page, 'p.fight.rows.find((r) => r.id === p.fight.turn).name === "Dock Cultist 1" && p.saved === "Saved" && p.pending === 0');
      const c1 = named(p, 'Dock Cultist 1').id;
      const c2 = named(p, 'Dock Cultist 2').id;
      const atk = `[data-ftyped="matk|${c1}"]`;
      const def = `[data-ftyped="mdef|${c2}"]`;
      const before = (await logOf(run)).length;
      await typeInto(page, def, '22', { settle: false });
      await page.waitFor(`document.activeElement === document.querySelector(${q(atk)})`, 3000);
      // the def emptied by keys, then atk typed and Enter: nothing goes, and the line says what to do
      await tap(page, def);
      for (let i = 0; i < 3; i++) await page.key('Backspace');
      assert.strictEqual(await attrOf(page, def, 'value'), '');
      await typeInto(page, atk, '31', { settle: false });
      await page.waitFor('Array.from(document.querySelectorAll("#notices p")).some((n) => n.firstChild.textContent.trim() === "31: tap the row it attacks.")', 3000);
      p = await settled(page);
      assert.strictEqual(p.fight.melee, null);
      assert.strictEqual((await logOf(run)).length, before, 'nothing logged');
      // Iris's turn comes round: her exchange with the cultist open (her level waits), then the stepper opened
      for (let i = 0; i < 6 && p.fight.rows.find((r) => r.id === p.fight.turn).name !== 'Iris Calder'; i++) {
        const was = p.fight.turn; await tap(page, '#fNext'); p = await until(page, `p.fight.turn !== ${q(was)} && p.saved === "Saved" && p.pending === 0`);
      }
      await tap(page, `[data-fmelee="${c2}|fightBack"]`);
      p = await until(page, 'p.fight.melee && !p.fight.melee.rolling');
      await tap(page, `[data-fmdopen="${c2}"]`);
      await page.waitFor(`document.querySelector('[data-fmdice="${c2}|1"]')`, 3000);
      assert.deepStrictEqual(await page.evaluate(`[document.querySelector('[data-fmdice="${c2}|1"]').disabled, document.querySelector('[data-fmdice="${c2}|-1"]').disabled]`), [true, true]);
      await page.waitFor(`document.activeElement === document.querySelector('[data-fmdopen="${c2}"]')`, 3000);
    });
  });

  // fix round 2 (m6): the attacker picked anew between the def's Enter and the atk's: the remembered row is the old
  // attacker's, so the new attacker's Enter sends nothing and says what to do
  it('NPC against NPC: Enter in def, then another attacker picked; its atk\'s Enter sends nothing', async () => {
    const run = await start('coc', { randomInt: () => 3 });
    await withPage({ width: 1449, height: 762 }, async (page) => {
      let p = await netLoft(page, run);
      await tap(page, '#fNext');
      p = await until(page, 'p.fight.rows.find((r) => r.id === p.fight.turn).name === "Dock Cultist 1" && p.saved === "Saved" && p.pending === 0');
      const c1 = named(p, 'Dock Cultist 1').id;
      const c2 = named(p, 'Dock Cultist 2').id;
      const before = (await logOf(run)).length;
      await typeInto(page, `[data-ftyped="mdef|${c2}"]`, '22', { settle: false });
      await page.waitFor(`document.activeElement === document.querySelector('[data-ftyped="matk|${c1}"]')`, 3000);
      // Dock Cultist 2 picked: it is the attacker now, its atk on its row
      p = await peek(page, p, 'Dock Cultist 2');
      await typeInto(page, `[data-ftyped="matk|${c2}"]`, '31', { settle: false });
      await page.waitFor('Array.from(document.querySelectorAll("#notices p")).some((n) => n.firstChild.textContent.trim() === "31: tap the row it attacks.")', 3000);
      p = await settled(page);
      assert.strictEqual(p.fight.melee, null);
      assert.strictEqual((await logOf(run)).length, before, 'nothing logged');
    });
  });

  // fix round 2 (m5): a long-named NPC made an ally gains SAN on its row and loses its seen and Out buttons; at 1449 the
  // run list stays open and the split holds
  // Review round (minor 1): reinforcements with one long name, numbered, added mid-fight after only short names were in at
  // Start, at the tightest width: each row's number stays in view, so group mates are told apart even where the name is cut
  for (const [which, at] of [['coc', 0], ['gurps', 1]]) {
    it(`${which === 'coc' ? 'CoC' : 'GURPS'} at 1100: two numbered mates added after Start keep their numbers in view; the long name is cut before the number`, async () => {
      const BASE = 'Deep One Hybrid from the Reef Below the Harbour Wall of Old Innsmouth, Who Came Up by the Devil Reef Lighthouse';
      const run = await start(which, { randomInt: () => 3 });
      await withPage({ width: 1100, height: 762 }, async (page) => {
        let p = await fightOn(page, run, at);
        await tap(page, '#fNext');
        if (await page.evaluate('Boolean(document.querySelector("#fStartAnyway"))')) await tap(page, '#fStartAnyway');
        p = await until(page, 'p.fight.started && p.saved === "Saved" && p.pending === 0');
        const was = [p.layout.auto.l, p.layout.auto.r, p.layout.beside];
        await tap(page, '#fAddCount');
        await page.type('2');
        await tap(page, '#fAddName');
        await page.type(BASE);
        await page.waitFor('document.querySelector("[data-faddnew]")');
        await tap(page, '[data-faddnew]');
        p = await until(page, `p.fight.rows.filter((r) => r.name && r.name.startsWith(${q(BASE)})).length === 2 && p.saved === "Saved" && p.pending === 0`);
        const rows = await page.evaluate(`Array.from(document.querySelectorAll('#side ol.to > li > .nm'), (n) => {
          if (!n.textContent.startsWith(${q(BASE)})) return null;
          const b = n.getBoundingClientRect(); const num = n.querySelector('.nmn'); const head = n.querySelector('.nmh');
          const r = num && num.getBoundingClientRect();
          return { text: n.textContent, num: num ? num.textContent.trim() : null, shown: Boolean(r) && r.width > 0 && r.left >= b.left - 1 && r.right <= b.right + 1,
            cut: Boolean(head) && head.scrollWidth > head.clientWidth, title: n.title };
        }).filter(Boolean)`);
        assert.strictEqual(rows.length, 2, JSON.stringify(rows));
        assert.deepStrictEqual(rows.map((r) => r.num).sort(), ['1', '2'], JSON.stringify(rows));
        assert.ok(rows.every((r) => r.shown), `each number in view: ${JSON.stringify(rows)}`);
        assert.ok(rows.every((r) => r.cut), `the long name is cut before its number at 1100: ${JSON.stringify(rows)}`);
        assert.ok(rows.every((r) => r.title.startsWith(r.text)), 'the whole name in its title');
        p = await settled(page);
        assert.deepStrictEqual([p.layout.auto.l, p.layout.auto.r, p.layout.beside], was, 'the folds and the panel hold');
        sane(p, `${which} mates 1100`);
      });
    });
  }

  // Review round 3: where the whole reserve fits the fight as it is laid out (a wide window), a name added after Start
  // takes it: more than the widest at Start, the whole 10 rem, and the folds and the panel hold
  it('1920: a long name added after Start keeps its whole 10 rem reserve where it fits', async () => {
    const run = await start('coc', { randomInt: () => 3 });
    await withPage({ width: 1920, height: 1080 }, async (page) => {
      let p = await fightOn(page, run, 0);
      await tap(page, '#fNext');
      if (await page.evaluate('Boolean(document.querySelector("#fStartAnyway"))')) await tap(page, '#fStartAnyway');
      p = await until(page, 'p.fight.started && p.layout.nameMax > 0 && p.saved === "Saved" && p.pending === 0');
      const atStart = p.layout.nameMax;
      const was = [p.layout.auto.l, p.layout.auto.r, p.layout.beside];
      p = await addNew(page, LONG);
      p = await settled(page);
      const [reserve, rem10] = await page.evaluate(`(() => { const n = Array.from(document.querySelectorAll('#side ol.to > li > .nm')).find((x) => x.textContent === ${q(LONG)});
        return [parseFloat(n.style.minWidth || '0'), 10 * parseFloat(getComputedStyle(document.documentElement).fontSize)]; })()`);
      assert.ok(reserve > atStart, `the long name reserves ${reserve}, more than the widest at Start (${atStart})`);
      assert.strictEqual(reserve, rem10, 'the whole 10 rem');
      assert.ok(p.layout.nameMax >= reserve, `the kept reserve grows with it (${p.layout.nameMax})`);
      assert.deepStrictEqual([p.layout.auto.l, p.layout.auto.r, p.layout.beside], was, 'the folds and the panel hold');
      sane(p, 'whole reserve 1920');
    });
  });

  // Review round (minor 2): the order's least width is measured afresh after a resize and for the next fight
  it('a resize after a mid-fight add measures afresh, as a fresh page at that width does', async () => {
    const run = await start('coc', { randomInt: () => 3 });
    let after;
    await withPage({ width: 1449, height: 762 }, async (page) => {
      let p = await fightOn(page, run, 0);
      await tap(page, '#fNext');
      if (await page.evaluate('Boolean(document.querySelector("#fStartAnyway"))')) await tap(page, '#fStartAnyway');
      p = await until(page, 'p.fight.started && p.saved === "Saved" && p.pending === 0');
      p = await addNew(page, LONG);
      const wide = p.layout.middleW;
      await page.resize(1100, 762);
      p = await until(page, `p.layout.middleW !== ${wide} && p.saved === "Saved" && p.pending === 0`);
      await page.sleep(200);
      p = await settled(page);
      after = [p.layout.nameMax, ...split(p)];
    });
    await withPage({ width: 1100, height: 762 }, async (page) => {
      await openRunSheet(page, run);
      const p = await until(page, 'p.fight && p.fight.started && p.layout && p.layout.orderMin !== undefined && p.saved === "Saved" && p.pending === 0');
      assert.deepStrictEqual(after, [p.layout.nameMax, ...split(p)], 'the resized page measures as a fresh one at 1100');
    });
  });

  // The first fight had a huge name at Start (its reserve the whole 10 rem); the second has short names at Start, then a
  // huge name joins after it at 1449, where the whole reserve does not fit: it is measured against the second fight's own
  // Start, as a fresh fight is, never against the first fight's reserve. (A long name at the second fight's Start could
  // not tell them apart: both reserves would be the whole 10 rem.)
  it('a second fight measures afresh: a name joining after its Start matches a fresh fight at the same width', async () => {
    const HUGE = 'Deep One Hybrid from the Reef Below the Harbour Wall of Old Innsmouth, Who Came Up by the Devil Reef Lighthouse';
    const startIt = async (page) => {
      await tap(page, '#fNext');
      if (await page.evaluate('Boolean(document.querySelector("#fStartAnyway"))')) await tap(page, '#fStartAnyway');
      return until(page, 'p.fight.started && p.saved === "Saved" && p.pending === 0');
    };
    // the second fight: Fight, Start with short names only, the huge name after it
    const second = async (page) => {
      let p = await startIt(page);
      p = await addNew(page, HUGE);
      p = await settled(page);
      return [p.layout.nameMax, ...split(p)];
    };
    let got;
    const runA = await start('coc', { randomInt: () => 3 });
    await withPage({ width: 1449, height: 762 }, async (page) => {
      await fightOn(page, runA, 0);
      // the first fight: a huge name before Start, so its reserve is the widest a name can take
      await addNew(page, HUGE);
      await startIt(page);
      await tap(page, '#fEnd');
      await tap(page, '#fEnd');
      await until(page, '!p.fight && p.saved === "Saved" && p.pending === 0');
      await startFightHere(page, runA.model.beats[0].key);
      got = await second(page);
    });
    const runB = await start('coc', { randomInt: () => 3 });
    await withPage({ width: 1449, height: 762 }, async (page) => {
      await fightOn(page, runB, 0);
      assert.deepStrictEqual(got, await second(page), 'the second fight is measured as a fresh one');
    });
  });

  it('1449: a long-named NPC tapped to ally keeps the split and the folds still', async () => {
    const LONGN = 'Bartholomew Featherstonehaugh the Younger';
    const run = await start('coc', {}, (vault) => {
      const f = path.join(vault, 'Characters/NPCs/Tobias Reed.md');
      fs.writeFileSync(f, fs.readFileSync(f, 'utf8').replace('name: Tobias Reed', `name: ${LONGN}`));
    });
    await withPage({ width: 1449, height: 762 }, async (page) => {
      let p = await fightOn(page, run, 0);
      const edge = (x) => split(x);
      const was = edge(p);
      p = await peek(page, p, LONGN);
      const id = named(p, LONGN).id;
      await tap(page, `#acting [data-fside="ally"][data-fsiderow="${id}"]`);
      p = await until(page, `p.fight.rows.find((r) => r.id === ${q(id)}).side === "ally" && p.saved === "Saved" && p.pending === 0`);
      assert.strictEqual(await text(page, `li[data-frow="${id}"] .pools`), 'SAN 45');
      assert.deepStrictEqual(edge(p), was, 'the split and the folds hold');
      sane(p, 'long ally 1449');
    });
  });
});

// Ant, 2026-11-24: "as GM, I frequently simply decide at the table 'the NPC speed is 5.0, main combat skill is 12, his
// dodge is 8 and parry is 9, his HP is 10' and roll on that, and not worry about all the underlying stats ... The real
// benefit is simply tracking turn order, and remaining HP, and whether they are still in the fight."
describe('A GURPS foe made up at the table: the quick figures first (step 6b Task 36), by real input', { skip: browserSkip() }, () => {
  const MEASURED = {};
  // fix round (review Important 1): a Tab past a worked-out figure, nothing typed, keeps it worked out
  it('GURPS: Tab through Rafe Kell\'s worked-out Speed, Dodge and HP without typing keeps their tags; ST typed then moves HP; 8 typed over a worked-out 8 drops it', async () => {
    const run = await start('gurps');
    await withPage({ width: 1449, height: 762 }, async (page) => {
      let p = await fightOn(page, run, 1);
      p = await peek(page, p, 'Rafe Kell');
      const id = named(p, 'Rafe Kell').id;
      assert.deepStrictEqual(Object.keys(named(p, 'Rafe Kell').from).sort(), ['dodge', 'fp', 'hp', 'speed']);
      await tap(page, box(p, 'Rafe Kell', 'speed'));
      const went = [];
      for (let i = 0; i < 6; i++) { await page.key('Tab'); went.push(await where(page)); }
      assert.deepStrictEqual(went, ['skill', 'dodge', 'parry', 'block', 'hp', 'st'].map((k) => `data-fs-${k}=${id}`));
      p = await settled(page);
      const r = named(p, 'Rafe Kell');
      assert.deepStrictEqual(Object.keys(r.from).sort(), ['dodge', 'fp', 'hp', 'speed'], 'every tag stays');
      await page.type('13');
      await page.key('Enter');
      p = await until(page, `p.saved === "Saved" && p.pending === 0 && p.fight.rows.find((r) => r.id === ${q(id)}).st === 13`);
      assert.deepStrictEqual([named(p, 'Rafe Kell').max, named(p, 'Rafe Kell').from.hp], [13, 'from ST'], 'HP follows ST');
      // a Dodge typed as the 8 Speed gives is the GM's own: its tag goes
      p = await typeInto(page, box(p, 'Rafe Kell', 'dodge'), '8');
      assert.strictEqual(named(p, 'Rafe Kell').from.dodge, undefined);
      assert.strictEqual(named(p, 'Rafe Kell').dodge, 8);
      assert.deepStrictEqual(p.errors, []);
    });
  });

  // review Minor 1: the row's HP max box and the panel's are one figure
  it('GURPS: HP max typed in the row\'s box shows in the panel\'s, and the reverse', async () => {
    const run = await start('gurps');
    await withPage({ width: 1449, height: 762 }, async (page) => {
      await fightOn(page, run, 1);
      let p = await addNew(page, 'Thug');
      const id = named(p, 'Thug').id;
      const values = () => page.evaluate(`[document.querySelector('[data-fmax="${id}"]').value, document.querySelector('#acting [data-fs-hp="${id}"]').value]`);
      p = await typeInto(page, `[data-fmax="${id}"]`, '14');
      assert.deepStrictEqual(await values(), ['14', '14']);
      p = await typeInto(page, `#acting [data-fs-hp="${id}"]`, '11');
      p = await until(page, `p.saved === "Saved" && p.pending === 0 && p.fight.rows.find((r) => r.id === ${q(id)}).max === 11`);
      assert.deepStrictEqual(await values(), ['11', '11']);
      assert.deepStrictEqual([named(p, 'Thug').hp, named(p, 'Thug').max], [11, 11]);
    });
  });

  // Task 36 re-review M1 (in the Task 38 fix round): Esc takes the typing back, the dirty mark with it, so a Tab after
  // it sends nothing and the worked-out figure keeps its tag
  it('GURPS: 8 typed over Rafe Kell\'s worked-out Dodge 8, Esc, Tab: the tag stays', async () => {
    const run = await start('gurps');
    await withPage({ width: 1449, height: 762 }, async (page) => {
      let p = await fightOn(page, run, 1);
      p = await peek(page, p, 'Rafe Kell');
      const id = named(p, 'Rafe Kell').id;
      assert.strictEqual(named(p, 'Rafe Kell').dodge, 8);
      assert.ok(named(p, 'Rafe Kell').from.dodge, 'Dodge is worked out');
      const dodge = box(p, 'Rafe Kell', 'dodge');
      await tap(page, dodge);
      await page.type('8');
      await page.key('Escape');
      await page.key('Tab');
      assert.strictEqual(await where(page), `data-fs-parry=${id}`);
      p = await settled(page);
      assert.ok(named(p, 'Rafe Kell').from.dodge, 'the tag stays');
      assert.deepStrictEqual(p.errors, []);
    });
  });

  // the CoC panel, checked for the same and changed: DEX, Fighting, Dodge and HP first
  it('CoC: Add "Cultist", 60 Tab 50 Tab 30 Tab 12: DEX, Fighting, Dodge and HP, placed by DEX', async () => {
    const run = await start('coc');
    await withPage({ width: 1449, height: 762 }, async (page) => {
      await fightOn(page, run, 0);
      let p = await addNew(page, 'Cultist');
      const id = named(p, 'Cultist').id;
      await page.waitFor(`document.activeElement === document.querySelector('#acting [data-fs-dex="${id}"]')`, 3000);
      const went = [];
      for (const k of ['60', 'Tab', '50', 'Tab', '30', 'Tab', '12']) {
        if (k === 'Tab') { await page.key('Tab'); went.push(await where(page)); } else await page.type(k);
      }
      assert.deepStrictEqual(went, ['fighting', 'dodge', 'hp'].map((k) => `data-fs-${k}=${id}`));
      await page.key('Enter');
      p = await until(page, `p.saved === "Saved" && p.pending === 0 && p.fight.rows.every((r) => !r.held) && p.fight.rows.find((r) => r.id === ${q(id)}).max === 12`);
      const c = named(p, 'Cultist');
      assert.deepStrictEqual([c.dex, c.ini, c.fighting, c.dodge, c.hp, c.max], [60, 60, 50, 30, 12, 12]);
      const n = p.fight.rows.filter((r) => r.in).map((r) => (r.ini === null ? -Infinity : r.ini));
      assert.ok(n.every((v, i) => i === 0 || n[i - 1] >= v), `sorted: ${JSON.stringify(n)}`);
      assert.deepStrictEqual(p.errors, []);
    });
  });

  // #940: the redraw that lands after the GM typed the worked-out figure (another window's change, or a slow Speed commit
  // under load) puts the words back into a new box whose default is now that figure. Typed is still typed.
  it('GURPS (#940): a Dodge typed as the figure Speed gives stays the GM\'s own when a redraw lands before the Tab', async () => {
    const run = await start('gurps');
    await withPage({ width: 1449, height: 762 }, async (page) => {
      let p = await fightOn(page, run, 1);
      p = await addNew(page, 'Thug');
      const id = named(p, 'Thug').id;
      await page.waitFor(`document.activeElement === document.querySelector('#acting [data-fs-speed="${id}"]')`, 3000);
      await page.type('5');
      await page.key('Tab');
      await page.type('12');
      await page.key('Tab');
      const dodge = `#acting [data-fs-dodge="${id}"]`;
      await page.waitFor(`document.activeElement === document.querySelector(${q(dodge)})`, 3000);
      // Speed and Skill have landed and Dodge is worked out before the 8 is typed (review: no late local answer stands in
      // for the other window's redraw)
      p = await until(page, `p.pending === 0 && (() => { const t = p.fight.rows.find((r) => r.id === ${q(id)}); return t.speed === 5 && t.skill === 12 && t.dodge === 8 && t.from.dodge === 'from Speed'; })()`);
      await page.type('8');
      // another window's change redraws the panel now, between the 8 and the Tab: the box is drawn anew, holding the 8,
      // its default the worked-out 8, so leaving it fires no change of its own
      await page.evaluate(`document.querySelector(${q(dodge)}).dataset.old = ''`);
      const other = p.fight.rows.find((r) => r.id !== id);
      await fromOther(run, [{ type: 'hp', fight: p.fight.id, row: other.id, entry: '-1' }]);
      await page.waitFor(`(() => { const b = document.querySelector(${q(dodge)}); return Boolean(b) && b.dataset.old === undefined && document.activeElement === b && b.value === '8' && b.defaultValue === '8'; })()`, 5000);
      p = await until(page, `p.fight.rows.find((r) => r.id === ${q(other.id)}).hp !== ${q(other.hp)} && p.fight.rows.find((r) => r.id === ${q(id)}).from.dodge === 'from Speed'`);
      await page.key('Tab');
      await page.type('9');
      await page.key('Enter');
      p = await until(page, `p.saved === "Saved" && p.pending === 0 && p.fight.rows.every((r) => !r.held) && p.fight.rows.find((r) => r.id === ${q(id)}).parry === 9`);
      const t = named(p, 'Thug');
      assert.deepStrictEqual([t.speed, t.skill, t.dodge, t.parry], [5, 12, 8, 9]);
      assert.deepStrictEqual(t.from, {}, 'nothing marked worked out');
      assert.deepStrictEqual(p.errors, []);
    });
  });

  // #940 review: the other way round. A worked-out Dodge the GM only passes through stays worked out across a redraw, and
  // follows a Speed another window changes meanwhile.
  it('GURPS (#940): a worked-out Dodge the GM never typed in stays worked out through a redraw and follows Speed', async () => {
    const run = await start('gurps');
    await withPage({ width: 1449, height: 762 }, async (page) => {
      let p = await fightOn(page, run, 1);
      p = await addNew(page, 'Thug');
      const id = named(p, 'Thug').id;
      await page.waitFor(`document.activeElement === document.querySelector('#acting [data-fs-speed="${id}"]')`, 3000);
      await page.type('5');
      await page.key('Tab');
      await page.type('12');
      await page.key('Tab');
      const dodge = `#acting [data-fs-dodge="${id}"]`;
      await page.waitFor(`document.activeElement === document.querySelector(${q(dodge)})`, 3000);
      p = await until(page, `p.pending === 0 && (() => { const t = p.fight.rows.find((r) => r.id === ${q(id)}); return t.speed === 5 && t.dodge === 8 && t.from.dodge === 'from Speed'; })()`);
      // a redraw from another window with the box untouched, then another window's Speed 6, before the Tab
      await page.evaluate(`document.querySelector(${q(dodge)}).dataset.old = ''`);
      const other = p.fight.rows.find((r) => r.id !== id);
      await fromOther(run, [{ type: 'hp', fight: p.fight.id, row: other.id, entry: '-1' }]);
      await page.waitFor(`(() => { const b = document.querySelector(${q(dodge)}); return Boolean(b) && b.dataset.old === undefined && document.activeElement === b && b.value === '8'; })()`, 5000);
      await fromOther(run, [{ type: 'setStat', fight: p.fight.id, row: id, key: 'speed', value: 6 }]);
      await page.waitFor(`(() => { const b = document.querySelector(${q(dodge)}); return Boolean(b) && document.activeElement === b && b.value === '9'; })()`, 5000);
      await page.key('Tab');
      p = await until(page, `p.saved === "Saved" && p.pending === 0 && p.fight.rows.find((r) => r.id === ${q(id)}).speed === 6`);
      const t = named(p, 'Thug');
      assert.deepStrictEqual([t.speed, t.dodge], [6, 9]);
      assert.deepStrictEqual(t.from, { dodge: 'from Speed' }, 'Dodge still worked out from Speed');
      assert.deepStrictEqual(p.errors, []);
    });
  });

  after(() => { if (Object.keys(MEASURED).length) process.stdout.write(`# Task 36 measured ${JSON.stringify(MEASURED)}\n`); });
  for (const [w, h] of SIZES) {
    it(`${w}: Add "Thug", 5 Tab 12 Tab 8 Tab 9 Tab Tab 10: Speed, Skill, Dodge, Parry and HP with no ST, HT or DX, placed by Speed; To-hit opens on 12; below 0 it stays in the order; Out by a tap`, async () => {
      const run = await start('gurps');
      await withPage({ width: w, height: h }, async (page) => {
        const edge = async (label) => { const p = await settled(page); return [label, ...split(p)]; };
        const seen = [];
        let p = await fightOn(page, run, 1);
        seen.push(await edge('fight'));
        p = await addNew(page, 'Thug');
        const id = named(p, 'Thug').id;
        // the cursor is in Thug's Speed box with no click
        await page.waitFor(`document.activeElement === document.querySelector('#acting [data-fs-speed="${id}"]')`, 3000);
        const went = [];
        for (const k of ['5', 'Tab', '12', 'Tab', '8', 'Tab', '9', 'Tab', 'Tab', '10']) {
          if (k === 'Tab') { await page.key('Tab'); went.push(await where(page)); } else await page.type(k);
        }
        assert.deepStrictEqual(went, ['skill', 'dodge', 'parry', 'block', 'hp'].map((k) => `data-fs-${k}=${id}`), 'the quick figures in Tab order');
        await page.key('Enter');
        p = await until(page, `p.saved === "Saved" && p.pending === 0 && p.fight.rows.every((r) => !r.held) && p.fight.rows.find((r) => r.id === ${q(id)}).max === 10`);
        const t = named(p, 'Thug');
        assert.deepStrictEqual([t.speed, t.ini, t.skill, t.dodge, t.parry, t.max, t.hp], [5, 5, 12, 8, 9, 10, 10]);
        assert.deepStrictEqual([t.st, t.ht, t.dx, t.fpMax], [null, null, null, null], 'no ST, HT or DX asked for or made up');
        // a Dodge typed as the figure Speed gives is the GM's own: no "(from Speed)" tag
        assert.deepStrictEqual(t.from, {}, 'nothing marked worked out');
        // placed by Speed: the order runs high to low, rows with no Speed last
        const ins = p.fight.rows.filter((r) => r.in);
        const n = ins.map((r) => (r.ini === null ? -Infinity : r.ini));
        assert.ok(n.every((v, i) => i === 0 || n[i - 1] >= v), `sorted: ${JSON.stringify(ins.map((r) => [r.name, r.ini]))}`);
        // the row reads Skill 12 beside its defences (off its turn; on it, its panel reads it out)
        assert.strictEqual(await text(page, `li[data-frow="${id}"] .defs .skill`), 'Skill 12');
        assert.ok((await texts(page, '#acting .nums > span')).includes('Skill 12'), 'the panel reads it out');
        seen.push(await edge('Thug typed'));
        if (w === 1449) await shot(page, 't36-thug-setup-1449');
        // To-hit opens on 12
        await tap(page, '#fToHit');
        p = await until(page, 'p.tohit && p.tohit.open && p.tohit.roll !== null');
        assert.deepStrictEqual([p.tohit.row, p.tohit.from, await page.evaluate('document.querySelector("#thLevel").value')], [id, 'typed', '12']);
        assert.strictEqual(p.tohit.roll, '12');
        await page.key('Escape');
        p = await until(page, '!p.tohit');
        // Start, and on to Thug's turn
        await tap(page, '#fNext');
        await page.waitFor('document.querySelector("#fStartAnyway") || JSON.parse(document.body.dataset.probe || "null").fight.started');
        if (await page.evaluate('Boolean(document.querySelector("#fStartAnyway"))')) await tap(page, '#fStartAnyway');
        p = await until(page, 'p.fight.started && p.saved === "Saved" && p.pending === 0');
        seen.push(await edge('start'));
        for (let i = 0; i < 12 && p.fight.turn !== id; i++) {
          const was = p.fight.turn;
          await tap(page, '#fNext');
          p = await until(page, `p.fight.turn !== ${q(was)} && p.saved === "Saved" && p.pending === 0`);
        }
        assert.strictEqual(p.fight.turn, id);
        // fix round (coordinator's ruling): the acting row attacks, so it shows Skill in place of its defence buttons (the
        // panel's Defend line keeps them)
        assert.strictEqual(await text(page, `li[data-frow="${id}"] .defs .skill`), 'Skill 12', 'the acting row reads its Skill');
        assert.strictEqual(await page.evaluate(`document.querySelectorAll('li[data-frow="${id}"] [data-fdef]').length`), 0, 'no defence buttons on the acting row');
        assert.ok(await page.evaluate(`Boolean(document.querySelector('#acting [data-fpdef="${id}|dodge"]'))`), 'the panel keeps its Defend line');
        assert.ok((await texts(page, '#acting .nums > span')).includes('Skill 12'), 'the acting panel reads it out');
        seen.push(await edge('Thug acting'));
        if (w === 1449) await shot(page, 't36-thug-acting-1449');
        // to 0, then below: still in the order, with its marks
        p = await typeInto(page, `[data-fhp="${id}"]`, '-10');
        assert.deepStrictEqual([named(p, 'Thug').hp, named(p, 'Thug').out, order(p).includes('Thug')], [0, false, true]);
        p = await typeInto(page, `[data-fhp="${id}"]`, '-11');
        const hurt = named(p, 'Thug');
        assert.deepStrictEqual([hurt.hp, hurt.out, order(p).includes('Thug')], [-11, false, true]);
        assert.ok(hurt.marks.includes('0 or less') && hurt.marks.includes('Reeling'), JSON.stringify(hurt.marks));
        assert.ok(await page.evaluate(`Boolean(document.querySelector('#side ol.to li[data-frow="${id}"]'))`), 'its row is in the order');
        // the panel's Shock chip, lit, can be read: its words are not the colour of its fill
        // fix round: against the background actually painted under it (its own fill, else the nearest ancestor's)
        const chip = await page.evaluate(`(() => {
          const b = document.querySelector('#acting [data-fshock="${id}"]');
          const rgb = (v) => (v.match(/[\\d.]+/g) || []).map(Number);
          let el = b; let bg = null;
          while (el && !bg) { const c = rgb(getComputedStyle(el).backgroundColor); if (c.length >= 3 && (c.length < 4 || c[3] > 0)) bg = c; el = el.parentElement; }
          const lum = (c) => { const [r, g, bl] = c.slice(0, 3).map((x) => { x /= 255; return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * bl; };
          const fg = rgb(getComputedStyle(b).color); const [hi, lo] = [lum(fg), lum(bg)].sort((x, y) => y - x);
          return { text: b.textContent, fg, bg, ratio: (hi + 0.05) / (lo + 0.05) };
        })()`);
        assert.match(chip.text, /^Shock \u2212\d$/);
        assert.ok(chip.ratio >= 3, `the Shock chip's words against what is painted under them: ${JSON.stringify(chip)}`);
        seen.push(await edge('Thug hurt'));
        if (w === 1449) await shot(page, 't36-thug-damaged-1449');
        // Out by a tap
        await tap(page, `[data-fout="${id}"]`);
        p = await until(page, `p.fight.rows.find((r) => r.id === ${q(id)}).out === true && p.saved === "Saved" && p.pending === 0`);
        assert.strictEqual(new Set(seen.map((x) => `${x[1]}|${x[2]}|${x[3]}|${x[4]}`)).size, 1, `${w}: the split moved ${JSON.stringify(seen)}`);
        MEASURED[w] = { orderMin: seen[0][4], leftAuto: seen[0][3], rightAuto: seen[0][2] };
        sane(p, `t36 ${w}`);
        assert.deepStrictEqual(p.errors, []);
      });
    });
  }
});

// PRENTICE review M2: a CoC foe made up at the table has no CON; its Major wound card offers Passed and Failed for the
// roll made at the table, as GURPS's no-HT card does, and the CON box stays for Roll. Real input.
describe('A made-up CoC foe\'s card takes a tap (PRENTICE review), by real input', { skip: browserSkip() }, () => {
  it('CoC: "Cultist" with 16 HP takes 8: its Major wound card has Passed and Failed; Failed settles the line', async () => {
    const run = await start('coc');
    await withPage({ width: 1449, height: 762 }, async (page) => {
      let p = await fightOn(page, run, 0);
      p = await addNew(page, 'Cultist');
      const id = named(p, 'Cultist').id;
      p = await typeInto(page, `[data-fmax="${id}"]`, 16);
      p = await typeInto(page, `[data-fhp="${id}"]`, '-8');
      const card = `#acting .fcard[data-fcrow="${id}"]`;
      await page.waitFor(`document.querySelector(${q(card)})`, 3000);
      assert.ok(await page.evaluate(`Boolean(document.querySelector(${q(`${card} [data-fcardstat]`)}))`), 'the CON box stays');
      assert.match(await text(page, `${card} .cht .note`), /for Roll, or tap Passed or Failed/);
      assert.strictEqual(await attrOf(page, `${card} button.roll`, 'disabled'), '', 'Roll waits for CON');
      await tap(page, `${card} button.fail`);
      p = await until(page, `p.fight.rows.find((r) => r.id === ${q(id)}).cards.length === 0 || p.fight.rows.find((r) => r.id === ${q(id)}).cards[0].lines[0].result`);
      p = await settled(page);
      const log = await logOf(run);
      assert.deepStrictEqual(log.slice(-2), ['Cultist: Major wound, failed.', 'Cultist: Major wound: Prone, Unconscious.']);
      assert.deepStrictEqual(p.errors, []);
    });
  });
});

// PRENTICE review M4: focus never lands on the page. After Fight with no blank row it is on Start; after a reload with a
// fight running it is in the acting row's entry box (the first row's before Start), with none in the header's Jot.
describe('Focus after Fight and after a reload (PRENTICE review), by real input', { skip: browserSkip() }, () => {
  const where = (page) => page.evaluate('(() => { const e = document.activeElement; return e === document.body ? "body" : e.id ? `#${e.id}` : e.dataset.fhp ? `fhp=${e.dataset.fhp}` : e.tagName; })()');
  const reload = async (page) => {
    await page.evaluate('window.__old = true');
    await page.reload();
    await page.waitFor('!window.__old && document.readyState === "complete" && document.body.dataset.probe', 10000);
    await page.sleep(200);
    return settled(page);
  };
  it('CoC: Fight on a beat with no blank row focuses Start; a reload focuses the first row\'s entry box, then the acting row\'s; no fight, no box takes the cursor', async () => {
    const run = await start('coc');
    await withPage({ width: 1449, height: 762 }, async (page) => {
      let p = await fightOn(page, run, 0);
      assert.ok(p.fight.rows.every((r) => r.kind === 'pc' || r.hp !== null), 'no blank row');
      await page.sleep(200);
      assert.strictEqual(await where(page), '#fNext');
      p = await reload(page);
      assert.strictEqual(await where(page), `fhp=${p.fight.rows.find((r) => r.in && r.hp !== null).id}`);
      await tap(page, '#fNext');
      if (await page.evaluate('Boolean(document.querySelector("#fStartAnyway"))')) await tap(page, '#fStartAnyway');
      p = await until(page, 'p.fight.started && p.saved === "Saved" && p.pending === 0');
      p = await reload(page);
      assert.strictEqual(await where(page), `fhp=${p.fight.turn}`);
      // the fight ended (two clicks), then a reload: the old page put the cursor in its Jot box; the one page has no
      // standing jot box (a note is N), so no box takes the cursor and the page's own keys stay live (one run sheet, Task 4)
      await tap(page, '#fEnd');
      await tap(page, '#fEnd');
      p = await until(page, '!p.fight && p.saved === "Saved" && p.pending === 0');
      p = await reload(page);
      assert.strictEqual(await where(page), 'body');
    });
  });
});

// PRENTICE review M3: a made-up name, where "+ New" is the only choice, is added by Enter (6a refused it); a name the
// cast has still takes the cast's note first. Real input.
describe('The Add box takes a made-up name on Enter (PRENTICE review), by real input', { skip: browserSkip() }, () => {
  it('CoC: "Knife man", Enter: a blank row; "Dock Cult", Enter: the Dock Cultist\'s note', async () => {
    const run = await start('coc');
    await withPage({ width: 1449, height: 762 }, async (page) => {
      let p = await fightOn(page, run, 0);
      await tap(page, '#fAddName');
      await page.type('Knife man');
      await page.waitFor('document.querySelectorAll("#fHits button").length === 1 && document.querySelector("#fHits [data-faddnew]")', 3000);
      await page.key('Enter');
      p = await until(page, 'p.fight.rows.some((r) => r.name === "Knife man" && r.in) && p.saved === "Saved" && p.pending === 0');
      assert.strictEqual(named(p, 'Knife man').note, null, 'a blank row, no note');
      assert.strictEqual(await page.evaluate('document.querySelector("#fAddName").validationMessage'), '');
      await tap(page, '#fAddName');
      await page.type('Dock Cult');
      await page.waitFor('document.querySelector("#fHits [data-faddpick]")', 3000);
      await page.key('Enter');
      p = await until(page, 'p.fight.rows.some((r) => r.name === "Dock Cultist" && r.in) && p.saved === "Saved" && p.pending === 0');
      assert.ok(named(p, 'Dock Cultist').note, 'the cast\'s note');
      assert.deepStrictEqual(p.errors, []);
    });
  });
});

// #897 c: "Security Guard" ×5 added five copies of a named NPC whose alias held those words. Enter and Add never take a
// note by words from inside an alias; a named NPC is added once; the Add button says what it will add. Real input only.
describe('the Add box names what it adds (#897 c)', { skip: browserSkip() }, () => {
  const NPC = 'Characters/NPCs/Odran Brassfield.md';
  const withOdran = (vault) => fs.writeFileSync(path.join(vault, NPC),
    '---\nname: Odran Brassfield\ntype: npc\naliases: [Quayside Dock Watchman]\n---\n\nA dock watchman.\n\n## Stats\n\n- **ST** 11 **DX** 11 **IQ** 10 **HT** 11\n- **HP** 11\n');
  it('GURPS: typed words from inside an alias add new foes, ×5 on the button; a named NPC goes in once, said so', async () => {
    const run = await start('gurps', {}, withOdran);
    await withPage({ width: 1449, height: 762 }, async (page) => {
      let p = await fightOn(page, run, 1);
      assert.strictEqual(await text(page, '#fAddGo'), 'Add');
      await tap(page, '#fAddCount');
      await page.type('5');
      await tap(page, '#fAddName');
      await page.type('Dock Watchman');
      await page.waitFor(`document.querySelector('#fHits [data-faddpick="${NPC}"]')`);
      // PRENTICE review 2: a new foe's label says the players will see its name
      assert.strictEqual(await text(page, '#fAddGo'), 'Add Dock Watchman \u00d75 (shown by name)');
      await tap(page, '#fAddGo');
      p = await until(page, 'p.fight.rows.filter((r) => /^Dock Watchman \\d$/.test(r.name)).length === 5 && p.saved === "Saved" && p.pending === 0');
      assert.ok(!p.fight.rows.some((r) => r.note === NPC), 'not the NPC whose alias holds the words');
      assert.strictEqual(await text(page, '#fAddGo'), 'Add', 'the box is empty again');
      // a named NPC, picked by his name's start, with a count of 3: one row, and the line beside the box says why
      await tap(page, '#fAddCount');
      await page.type('3');
      await tap(page, '#fAddName');
      await page.type('Odran');
      await page.waitFor(`document.querySelector('#fHits [data-faddpick="${NPC}"]')`);
      assert.strictEqual(await text(page, '#fAddGo'), 'Add Odran Brassfield');
      await page.key('Enter');
      p = await until(page, `p.fight.rows.some((r) => r.note === ${q(NPC)}) && p.saved === "Saved" && p.pending === 0`);
      assert.strictEqual(p.fight.rows.filter((r) => r.note === NPC).length, 1);
      await page.waitFor('document.getElementById("fAddSay").textContent === "Odran Brassfield is one person: added once"');
      assert.deepStrictEqual(p.errors, []);
    });
  });

  // #897 k: a "+ New" foe starts seen and the players' screen shows its typed name; "add hidden" adds the next one
  // unseen, and the row's seen switch then works both ways
  it('GURPS: "+ New" foes go up by name; "add hidden" keeps one back until it is marked seen', async () => {
    const run = await start('gurps');
    const order = async () => {
      const v = await (await fetch(`${run.base}/api/players/view`)).json();
      const p = v.panels.find((x) => x.order);
      return p ? p.order.rows.map((r) => r.name) : [];
    };
    await withPage({ width: 1449, height: 762 }, async (page) => {
      let p = await fightOn(page, run, 1);
      await tap(page, '#fAddCount');
      await page.type('2');
      await tap(page, '#fAddName');
      await page.type('Security Guard');
      await page.waitFor('document.querySelector("[data-faddnew]")');
      await tap(page, '[data-faddnew]');
      p = await until(page, 'p.fight.rows.some((r) => r.name === "Security Guard 2") && p.saved === "Saved" && p.pending === 0');
      assert.ok(['Security Guard 1', 'Security Guard 2'].every((n) => named(p, n).seen === true));
      let names = await order();
      assert.ok(names.includes('Security Guard 1') && names.includes('Security Guard 2'), `the players see them: ${names}`);
      // the next one added hidden
      assert.strictEqual(await attrOf(page, '#fAddHidden', 'aria-pressed'), 'false');
      await tap(page, '#fAddHidden');
      await page.waitFor('document.querySelector("#fAddHidden").getAttribute("aria-pressed") === "true"');
      await tap(page, '#fAddName');
      await page.type('Lurker');
      await page.waitFor('document.getElementById("fAddGo").textContent === "Add Lurker (hidden)"');
      await page.key('Enter');
      p = await until(page, 'p.fight.rows.some((r) => r.name === "Lurker") && p.saved === "Saved" && p.pending === 0');
      assert.strictEqual(named(p, 'Lurker').seen, false);
      assert.strictEqual(await attrOf(page, '#fAddHidden', 'aria-pressed'), 'false', 'off again after that add');
      names = await order();
      assert.ok(!names.includes('Lurker'), `hidden: ${names}`);
      // seen both ways: the Lurker marked seen goes up by name, a guard marked unseen comes down
      const lurker = named(p, 'Lurker').id;
      const guard2 = named(p, 'Security Guard 2').id;
      // #933 CI: the pick is no wider than the seen toggle it replaced (51 px): wider, every foe row widened the order
      // past what 1449 px holds on Linux, whose fonts run wider than a Mac's
      const visW = await page.evaluate('Math.max(...Array.from(document.querySelectorAll("select.vis"), (s) => s.getBoundingClientRect().width))');
      assert.ok(visW > 0 && visW <= 52, `the visibility pick is ${visW} px wide`);
      // #920: the row's pick sets each state at once (PRENTICE review 1: a cycle passed through the name)
      await page.choose(`select[data-fvis="${lurker}"]`, 'named');
      p = await until(page, `p.fight.rows.find((r) => r.id === ${q(lurker)}).seen === true && p.saved === "Saved" && p.pending === 0`);
      await page.choose(`select[data-fvis="${guard2}"]`, 'undetected');
      p = await until(page, `p.fight.rows.find((r) => r.id === ${q(guard2)}).undetected === true && p.saved === "Saved" && p.pending === 0`);
      names = await order();
      assert.ok(names.includes('Lurker') && !names.includes('Security Guard 2') && names.includes('Security Guard 1'), `both ways: ${names}`);
      assert.strictEqual(await page.evaluate(`document.querySelector('select[data-fvis="${guard2}"]').value`), 'undetected');
      // detected, by its unseen word; then named again
      const before = names.length;
      await page.choose(`select[data-fvis="${guard2}"]`, 'unnamed');
      p = await until(page, `(() => { const r = p.fight.rows.find((x) => x.id === ${q(guard2)}); return !r.undetected && !r.seen; })() && p.saved === "Saved" && p.pending === 0`);
      names = await order();
      assert.strictEqual(names.length, before + 1, `back on the players' screen by its unseen word: ${names}`);
      assert.ok(!names.includes('Security Guard 2'), `by its word, not its name: ${names}`);
      // unnamed straight to undetected: it goes, and its name never shows on the way
      await page.choose(`select[data-fvis="${guard2}"]`, 'undetected');
      p = await until(page, `p.fight.rows.find((r) => r.id === ${q(guard2)}).undetected === true && p.saved === "Saved" && p.pending === 0`);
      names = await order();
      assert.strictEqual(names.length, before, `off again: ${names}`);
      assert.ok(!names.includes('Security Guard 2'), `never named: ${names}`);
      await page.choose(`select[data-fvis="${guard2}"]`, 'named');
      p = await until(page, `p.fight.rows.find((r) => r.id === ${q(guard2)}).seen === true && p.saved === "Saved" && p.pending === 0`);
      names = await order();
      assert.ok(names.includes('Security Guard 2'), `named again: ${names}`);
      // #933 review: a letter typed on the closed pick waits for the typing to stop; another window's change redraws
      // the page in that wait, and the choice typed is still set (it used to be dropped with the old list)
      const g2sel = `select[data-fvis="${guard2}"]`;
      await page.evaluate(`document.querySelector(${q(g2sel)}).focus()`);
      const g1 = named(p, 'Security Guard 1');
      const typedAt = Date.now();
      await page.key('u');
      await fromOther(run, [{ type: 'status', fight: p.fight.id, row: g1.id, add: 'Stunned' }]);
      p = await until(page, `p.fight.rows.find((r) => r.id === ${q(g1.id)}).conds.includes("Stunned")`);
      assert.ok(Date.now() - typedAt < 700, `the other change landed inside the wait (${Date.now() - typedAt} ms): else this proves nothing`);
      p = await until(page, `(() => { const r = p.fight.rows.find((x) => x.id === ${q(guard2)}); return r.seen === false && !r.undetected; })() && p.saved === "Saved" && p.pending === 0`);
      names = await order();
      assert.ok(!names.includes('Security Guard 2'), `unnamed through the redraw: ${names}`);
      // CodeRabbit #908: "add hidden" waits for a new foe; adding someone from the cast leaves it on
      await tap(page, '#fAddHidden');
      await page.waitFor('document.querySelector("#fAddHidden").getAttribute("aria-pressed") === "true"');
      await tap(page, '#fAddName');
      await page.type('Ned Pike');
      await page.waitFor('document.querySelector("#fHits [data-faddpick]")');
      await page.key('Enter');
      p = await until(page, 'p.fight.rows.some((r) => r.name === "Ned Pike" && r.in) && p.saved === "Saved" && p.pending === 0');
      assert.strictEqual(await attrOf(page, '#fAddHidden', 'aria-pressed'), 'true', 'still on for the next new foe');
      await tap(page, '#fAddName');
      await page.type('Sniper');
      await page.waitFor('document.getElementById("fAddGo").textContent === "Add Sniper (hidden)"');
      await page.key('Enter');
      p = await until(page, 'p.fight.rows.some((r) => r.name === "Sniper") && p.saved === "Saved" && p.pending === 0');
      assert.strictEqual(named(p, 'Sniper').seen, false);
      assert.strictEqual(await attrOf(page, '#fAddHidden', 'aria-pressed'), 'false');
      assert.deepStrictEqual(p.errors, []);
    });
  });
});

// #880: a group note's stat lines (a faction note here, as a Plan links one), offered to tick in: from the fight's own
// "+ from" button and from Add by name. Never required: nothing is added until a line is ticked and Add ticked pressed.
describe('a group note\'s stat lines in the fight (#880)', { skip: browserSkip() }, () => {
  const withLines = (vault) => {
    // the Plan's first fight links the group note on a who line of its own, as Canticle's Plans link theirs
    const plan = path.join(vault, 'Chapters/Chapter 1/Sessions/Session 01/Session 01 - Crates - Plan.md');
    const t = fs.readFileSync(plan, 'utf8');
    assert.ok(t.includes('- **[[Ned Pike]]:** watches from the roof'));
    fs.writeFileSync(plan, t.replace('- **[[Ned Pike]]:** watches from the roof', '- **[[Ned Pike]]:** watches from the roof\n- **[[Tower Security]]:** guard the yard'));
    const f = fs.readdirSync(vault, { recursive: true }).find((x) => String(x).endsWith('Tower Security.md'));
    fs.writeFileSync(path.join(vault, f), ['---', 'type: faction', 'name: Tower Security', '---', '', '## Overview', '', 'The private guards who watch the grain tower.', '',
      '## GM Notes', '', '### \u2b50 Silo Wardens (x4)', '', 'ST 11 \u00b7 DX 10 \u00b7 IQ 9 \u00b7 HT 11', 'HP 11 \u00b7 Basic Speed 5.25 \u00b7 Dodge 8', '',
      '### \u2b50 Wardmaster \u2014 their captain', '', 'ST 12 \u00b7 DX 12 \u00b7 IQ 10 \u00b7 HT 12', 'HP 13 \u00b7 Basic Speed 6 \u00b7 Dodge 9 \u00b7 Parry 10', ''].join('\n'));
  };
  it('GURPS: "+ from Tower Security" and Add by name offer its lines; ticked ones join with their figures and counts', async () => {
    const run = await start('gurps', {}, withLines);
    const g = (run.model.groups || []).find((x) => x.name === 'Tower Security');
    assert.ok(g, 'the model lists the group');
    assert.deepStrictEqual(g.lines.map((l) => [l.label, l.count, l.foe.hp]), [['Silo Wardens', 4, 11], ['Wardmaster', 1, 13]]);
    await withPage({ width: 1449, height: 762 }, async (page) => {
      let p = await fightOn(page, run, 0);
      const before = p.fight.rows.length;
      await tap(page, `[data-foffergroup="${g.note}"]`);
      await page.waitFor('document.querySelector("#fOffer")');
      assert.strictEqual(await page.evaluate('document.getElementById("fOfferGo").disabled'), true, 'nothing ticked, nothing to add');
      assert.deepStrictEqual(await page.evaluate('Array.from(document.querySelectorAll("#fOffer [data-fofferc]"), (b) => b.value)'), ['4', '1']);
      await tap(page, '#fOffer [data-foffert="1"]');
      await page.waitFor('!document.getElementById("fOfferGo").disabled');
      await tap(page, '#fOfferGo');
      p = await until(page, 'p.fight.rows.some((r) => r.name === "Wardmaster") && p.saved === "Saved" && p.pending === 0');
      assert.strictEqual(p.fight.rows.length, before + 1);
      assert.deepStrictEqual([named(p, 'Wardmaster').hp, named(p, 'Wardmaster').max, named(p, 'Wardmaster').speed], [13, 13, 6]);
      assert.strictEqual(await page.evaluate('document.querySelector("#fOffer")'), null, 'the offer closes');
      // Add by name: the group is on the list; Enter opens its offer, two Silo Wardens ticked in
      await tap(page, '#fAddName');
      await page.type('Tower Sec');
      await page.waitFor(`document.querySelector('#fHits [data-faddpick="${g.note}"]')`);
      assert.strictEqual(await text(page, '#fAddGo'), 'Add from Tower Security\u2026');
      await page.key('Enter');
      await page.waitFor('document.querySelector("#fOffer")');
      await tap(page, '#fOffer [data-foffert="0"]');
      await tap(page, '#fOffer [data-fofferc="0"]');
      await page.key('Backspace');
      await page.type('2');
      await tap(page, '#fOfferGo');
      p = await until(page, 'p.fight.rows.filter((r) => /^Silo Wardens/.test(r.name)).length === 2 && p.saved === "Saved" && p.pending === 0');
      assert.deepStrictEqual(p.fight.rows.filter((r) => /^Silo Wardens/.test(r.name)).map((r) => [r.name, r.hp, r.speed]), [['Silo Wardens 1', 11, 5.25], ['Silo Wardens 2', 11, 5.25]]);
      // Close: nothing added
      const n = p.fight.rows.length;
      await tap(page, `[data-foffergroup="${g.note}"]`);
      await page.waitFor('document.querySelector("#fOffer")');
      await tap(page, '#fOfferNo');
      await page.waitFor('!document.querySelector("#fOffer")');
      p = await until(page, 'p.saved === "Saved" && p.pending === 0');
      assert.strictEqual(p.fight.rows.length, n);
      assert.deepStrictEqual(p.errors, []);
    });
  });
});


// #897 e: after "+ New ×N", one strip gives them all the same quick figures; each keeps its own HP afterwards. Never
// required: Later (or Escape) leaves the rows as they were. Real input only.
describe('quick figures for new foes, all at once (#897 e)', { skip: browserSkip() }, () => {
  it('GURPS: "Same stats for all 3 Dock Guards?" typed and Enter: all three take them; one hurt keeps the others whole', async () => {
    const run = await start('gurps');
    await withPage({ width: 1449, height: 762 }, async (page) => {
      let p = await fightOn(page, run, 1);
      await tap(page, '#fAddCount');
      await page.type('3');
      await tap(page, '#fAddName');
      await page.type('Dock Guard');
      await page.waitFor('document.querySelector("[data-faddnew]")');
      await tap(page, '[data-faddnew]');
      await page.waitFor('document.querySelector("#fQuick")');
      assert.match(await text(page, '#fQuickQ'), /^Same stats for all 3 Dock Guards\?/);
      assert.deepStrictEqual(await page.evaluate('Array.from(document.querySelectorAll("#fQuick [data-fq]"), (b) => b.dataset.fq)'), ['speed', 'skill', 'dodge', 'parry', 'hp', 'dr']);
      // the cursor stays in the first new row's first box (Task 36); the strip is a click away
      await tap(page, '[data-fq="speed"]');
      await page.type('5.5');
      for (const [k, v] of [['skill', '12'], ['dodge', '8'], ['parry', '9'], ['hp', '11']]) { await tap(page, `[data-fq="${k}"]`); await page.type(v); }
      await page.key('Enter');
      p = await until(page, '!document.querySelector("#fQuick") && p.saved === "Saved" && p.pending === 0');
      const g = (n) => named(p, `Dock Guard ${n}`);
      assert.deepStrictEqual([1, 2, 3].map((n) => [g(n).speed, g(n).skill, g(n).dodge, g(n).parry, g(n).max, g(n).hp]), [1, 2, 3].map(() => [5.5, 12, 8, 9, 11, 11]));
      assert.strictEqual(await text(page, '#fAddSay'), 'Given to Dock Guard 1 to Dock Guard 3.');
      p = await typeInto(page, `[data-fhp="${g(2).id}"]`, '-4');
      assert.deepStrictEqual([g(1).hp, g(2).hp, g(3).hp], [11, 7, 11], 'each its own HP');
      // one new foe: "Quick figures for …?"; Escape leaves it as it was
      await tap(page, '#fAddName');
      await page.type('Lookout');
      await page.waitFor('document.querySelector("[data-faddnew]")');
      await tap(page, '[data-faddnew]');
      await page.waitFor('document.querySelector("#fQuick")');
      assert.match(await text(page, '#fQuickQ'), /^Quick figures for Lookout\?/);
      await tap(page, '[data-fq="skill"]');
      await page.key('Escape');
      p = await until(page, '!document.querySelector("#fQuick") && p.saved === "Saved" && p.pending === 0');
      assert.strictEqual(named(p, 'Lookout').hp, null);
      // a bad figure is marked, nothing is applied
      await tap(page, '#fAddName');
      await page.type('Runner');
      await page.waitFor('document.querySelector("[data-faddnew]")');
      await tap(page, '[data-faddnew]');
      await page.waitFor('document.querySelector("#fQuick")');
      await tap(page, '[data-fq="speed"]');
      await page.type('fast');
      await page.key('Enter');
      await page.waitFor('document.querySelector(\'[data-fq="speed"]\').getAttribute("aria-invalid") === "true"');
      assert.strictEqual(named(await until(page, 'true'), 'Runner').speed ?? null, null);
      await tap(page, '#fQuickNo');
      await page.waitFor('!document.querySelector("#fQuick")');
      assert.deepStrictEqual((await until(page, 'true')).errors, []);
    });
  });
});
