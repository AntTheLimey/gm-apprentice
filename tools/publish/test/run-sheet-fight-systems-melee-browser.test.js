'use strict';
// CoC and GURPS fights on the run sheet, by real input (step 6b): one of three files split from one, so no CI shard waits on all of it.
// The helpers are in helpers/fight-systems-page.js.
const { describe, it } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { browserSkip } = require('./helpers/browser');
const { withPage } = require('./helpers/cdp');
const {
  bouncers, focusIs, shot, PLAYERS_DRAWN, SIZES, start, until, settled, q, tap, typeInto, named, text, texts, attrOf, fightOn, peek, addNew, fromOther, box, logOf, row2, focusOn, netLoft, sane, openRunSheet, selectScene,
} = require('./helpers/fight-systems-page');

describe('CoC and GURPS fights on the run sheet, by real input', { skip: browserSkip() }, () => {
  // Task 34 fix round: the CoC twin. The order is measured as if an attacker were acting, so Start and a turn passing
  // from one who can shoot to one who cannot move nothing
  for (const [width, height] of SIZES) {
    it(`CoC at ${width}: the middle and its columns stay put from Fight through an added row, Start, turns passing and a card`, async () => {
      const run = await start('coc', { randomInt: () => 4 });
      await withPage({ width, height }, async (page) => {
        const edge = async (label) => { const p = await settled(page); return [label, `${p.layout.middleW}/${p.layout.sideW}`, `${p.layout.auto.l}/${p.layout.auto.r}/${p.layout.beside}`]; };
        const seen = [];
        let p = await fightOn(page, run, 0);
        seen.push(await edge('fight'));
        p = await addNew(page, 'Quill');
        p = await typeInto(page, box(p, 'Quill', 'dex'), 50);
        seen.push(await edge('added'));
        await tap(page, '#fNext');
        if (await page.evaluate('Boolean(document.querySelector("#fStartAnyway"))')) await tap(page, '#fStartAnyway');
        p = await until(page, 'p.fight.started && p.saved === "Saved" && p.pending === 0');
        seen.push(await edge(`start: ${p.fight.actingName}`));
        for (let i = 0; i < 3; i++) {
          const was = p.fight.turn;
          await tap(page, '#fNext');
          p = await until(page, `p.fight.turn !== ${q(was)} && p.saved === "Saved" && p.pending === 0`);
          seen.push(await edge(`turn: ${p.fight.actingName}`));
        }
        const bw = named(p, 'Brine Walker 1').id;
        p = await typeInto(page, `[data-fhp="${bw}"]`, '-8');
        await page.waitFor(`document.querySelector('#acting .fcard[data-fcrow="${bw}"]')`, 3000);
        seen.push(await edge('card'));
        assert.strictEqual(new Set(seen.map((x) => `${x[1]}|${x[2]}`)).size, 1, `${width}: the split moved ${JSON.stringify(seen)}`);
        sane(p, `coc split ${width}`);
      });
    });
  }

  // Task 34 (finding 8): a second click on a picked row's name keeps it picked, numbers or none; another name moves it
  it('GURPS: a second click on Bouncer 2\'s name, which has numbers, keeps its panel; a click on Bouncer 1\'s moves it', async () => {
    const run = await start('gurps', { randomInt: () => 4 });
    await withPage({ width: 1449, height: 762 }, async (page) => {
      let p = await bouncers(page, run, [['st', 11], ['ht', 10], ['dx', 10], ['parry', 9]]);
      const b2 = named(p, 'Bouncer 2').id;
      assert.strictEqual(p.fight.actingName, 'Bouncer 1');
      p = await peek(page, p, 'Bouncer 2');
      await tap(page, `[data-fpeek="${b2}"]`);
      await page.sleep(150);
      p = await settled(page);
      assert.strictEqual(p.fight.actingName, 'Bouncer 2', 'the second click keeps the pick');
      assert.strictEqual(await page.evaluate(`Boolean(document.querySelector('#acting [data-fs-parry="${b2}"]'))`), true);
      p = await peek(page, p, 'Bouncer 1');
      assert.strictEqual(p.fight.actingName, 'Bouncer 1');
    });
  });

  // Task 34 (finding 11): the panel's Dodge read-out is the row's figure, Tired halving it there too
  it('GURPS: a Tired Bouncer 2 reads the same Dodge on its row and in its panel\'s header', async () => {
    const run = await start('gurps', { randomInt: () => 4 });
    await withPage({ width: 1449, height: 762 }, async (page) => {
      let p = await bouncers(page, run, [['st', 11], ['ht', 10], ['dx', 10], ['parry', 9]]);
      const b2 = named(p, 'Bouncer 2').id;
      p = await typeInto(page, `[data-fhp="${b2}"]`, 'f-8');
      p = await until(page, `p.fight.rows.find((r) => r.id === ${q(b2)}).fp === 2 && p.saved === "Saved" && p.pending === 0`);
      await page.waitFor(`document.querySelector('[data-fdef="${b2}|dodge"]').textContent === "Dodge 4"`, 3000);
      p = await peek(page, p, 'Bouncer 2');
      const dodge = (await texts(page, '#acting .nums > span')).filter((t) => /^Dodge /.test(t));
      assert.deepStrictEqual(dodge, ['Dodge 4 (from Speed)']);
      assert.strictEqual(await text(page, `[data-fdef="${b2}|dodge"]`), 'Dodge 4');
    });
  });

  // Task 30: the last defence roll on the row's second line, information only (nothing waits on it)
  for (const [width, height] of SIZES) {
    it(`GURPS at ${width}: a Parry made then failed shows on Bouncer 2's second line, the second replacing the first; one line high; its seen toggle and Next still work; its turn clears it; the players see none of it`, async () => {
      let die = 2;
      const run = await start('gurps', { randomInt: () => die });
      await withPage({ width, height }, async (page) => {
        let p = await bouncers(page, run, [['st', 11], ['ht', 10], ['dx', 10], ['parry', 9], ['block', 8]]);
        const b1 = named(p, 'Bouncer 1').id;
        const b2 = named(p, 'Bouncer 2').id;
        assert.equal(p.fight.turn, b1);
        const res = `li[data-row2="${b2}"] .defres`;
        assert.strictEqual(await page.evaluate('document.querySelectorAll("li.row2 .defres").length'), 0, 'no Defend tapped: no result line');
        const parry = `[data-fdef="${b2}|parry"]`;
        // the one page's order is a short scroller above the panel: the row is brought into it first, as a hand scrolls,
        // so the tap itself has nothing to scroll (one run sheet, Task 4)
        await page.evaluate(`document.querySelector(${q(parry)}).scrollIntoView({ block: 'center' })`);
        await page.sleep(100);
        const before = await page.evaluate(`document.querySelector(${q(parry)}).getBoundingClientRect().top`);
        // made: 2+2+2 against Parry 9
        await tap(page, parry);
        await page.waitFor(`document.querySelector(${q(res)}) !== null`, 3000);
        assert.strictEqual(await text(page, res), 'Parry 9: rolled 6, made it by 3');
        assert.strictEqual(await attrOf(page, res, 'class'), 'defres made');
        const after = await page.evaluate(`document.querySelector(${q(parry)}).getBoundingClientRect().top`);
        assert.ok(Math.abs(after - before) < 1, `the tapped row stays put (${before} -> ${after})`);
        // one line high, wholly inside the order, under the readout's side
        const box = await page.evaluate(`(() => { const l = document.querySelector('li[data-row2=${q(b2)}]'); const e = document.querySelector(${q(res)}); const o = l.closest('ol.to'); const a = l.getBoundingClientRect(); const b = e.getBoundingClientRect(); const c = o.getBoundingClientRect(); return { h: a.height, left: b.left, right: b.right, oLeft: c.left, oRight: c.right, mid: c.left + c.width / 2, whole: e.scrollWidth <= e.clientWidth + 1 }; })()`);
        assert.ok(box.h <= 22, `${width}: the second line is one line (${box.h} px)`);
        assert.ok(box.left >= box.oLeft && box.right <= box.oRight + 1, `${width}: inside the order ${JSON.stringify(box)}`);
        assert.ok(box.left > box.mid, `${width}: on the readout's side ${JSON.stringify(box)}`);
        assert.ok(box.whole, `${width}: the whole result shows`);
        // failed: 4+4+4 against Parry 5 replaces it
        die = 4;
        await page.waitFor(`document.querySelector(${q(parry)}).textContent === "Parry 5" && !document.querySelector(${q(parry)}).disabled`, 3000);
        await tap(page, parry);
        await page.waitFor(`document.querySelector(${q(res)}) && document.querySelector(${q(res)}).textContent === "Parry 5: rolled 12, failed by 7"`, 3000);
        assert.strictEqual(await attrOf(page, res, 'class'), 'defres failed');
        assert.strictEqual(await page.evaluate(`document.querySelectorAll('li[data-row2=${q(b2)}] .defres').length`), 1);
        // several foes defended: Rafe's Dodge and Mara's Parry too, each one line; Bouncer 2, last, and its line in view
        for (const [who, k] of [['Rafe Kell', 'dodge'], ['Mara Quint', 'parry']]) {
          const id = named(p, who).id;
          await tap(page, `[data-fdef="${id}|${k}"]`);
          await page.waitFor(`document.querySelector('li[data-row2=${q(id)}] .defres') !== null`, 3000);
        }
        p = await settled(page);
        const seen = await page.evaluate(`(() => {
          const lines = Array.from(document.querySelectorAll('li.row2'), (l) => l.getBoundingClientRect().height);
          const ol = document.querySelector('#side ol.to');
          let sc = ol.parentElement;
          while (sc && !(/(auto|scroll)/.test(getComputedStyle(sc).overflowY) && sc.scrollHeight > sc.clientHeight)) sc = sc.parentElement;
          const v = sc ? sc.getBoundingClientRect() : { top: 0, bottom: innerHeight };
          const inView = (e) => { const r = e.getBoundingClientRect(); return r.top >= Math.max(v.top, 0) - 1 && r.bottom <= Math.min(v.bottom, innerHeight) + 1; };
          return { lines, results: document.querySelectorAll('li.row2 .defres').length, row: inView(document.querySelector('li[data-frow=${q(b2)}]')), line: inView(document.querySelector(${q(res)})) };
        })()`);
        assert.strictEqual(seen.results, 3, `${width}: three results`);
        for (const h of seen.lines) assert.ok(h <= 22, `${width}: every second line is one line (${seen.lines})`);
        assert.ok(seen.row && seen.line, `${width}: Bouncer 2 and its result in view (${JSON.stringify(seen)})`);
        sane(p, `defence result ${width}`);
        await shot(page, `gurps-defend-result-${width}`);
        // the players' view holds none of it
        const pv = JSON.stringify(await (await fetch(`${run.base}/api/players/view`)).json());
        assert.ok(!/rolled|made it|failed by/.test(pv), `players' view: ${pv.slice(0, 200)}`);
        // and the players' screen itself, opened while the results show, once it has drawn the fight
        const players = await page.newTab(`${run.base}/players?probe=1`);
        await players.waitFor(PLAYERS_DRAWN, 5000);
        const live = await players.evaluate('document.body.textContent');
        assert.ok(!/rolled|made it|failed by/.test(live), `players' screen with the results showing: ${live.slice(0, 200)}`);
        // information only: the row's seen toggle still works with it showing
        // #897 k changed this on purpose: a "+ New" Bouncer starts seen, so the toggle takes it back to unseen
        await page.choose(`select[data-fvis="${b2}"]`, 'unnamed');
        p = await until(page, `p.fight.rows.find((r) => r.id === ${q(b2)}).seen === false && p.saved === "Saved" && p.pending === 0`);
        assert.strictEqual(await text(page, res), 'Parry 5: rolled 12, failed by 7', 'still there after another control');
        // and Next: on to Bouncer 2's turn, where the line goes
        for (let i = 0; i < 12 && p.fight.turn !== b2; i++) {
          const was = p.fight.turn;
          await tap(page, '#fNext');
          p = await until(page, `p.fight.turn !== ${q(was)} && p.saved === "Saved" && p.pending === 0`);
        }
        assert.equal(p.fight.turn, b2);
        await page.waitFor(`document.querySelector(${q(res)}) === null`, 3000);
        assert.strictEqual(await text(page, parry), 'Parry 9');
        // the players' screen itself
        await page.goto(`${run.base}/players?probe=1`);
        await page.waitFor(PLAYERS_DRAWN, 5000);
        const body = await page.evaluate('document.body.textContent');
        assert.ok(!/rolled|made it|failed by/.test(body), 'players\' screen');
      });
    });
  }

  for (const [width, height] of SIZES) {
    it(`GURPS at ${width}: a held click on the acting row's "+ manoeuvre", pick All-Out Attack: the row reads AoA and its Dodge "no defence"`, async () => {
      const run = await start('gurps', { randomInt: () => 4 });
      await withPage({ width, height }, async (page) => {
        let p = await bouncers(page, run, [['st', 11], ['ht', 10], ['dx', 10], ['parry', 9], ['block', 8]]);
        const b1 = named(p, 'Bouncer 1').id;
        const b2 = named(p, 'Bouncer 2').id;
        assert.equal(p.fight.turn, b1);
        const chip = `li[data-frow="${b1}"] [data-fmanrow="${b1}"]`;
        assert.strictEqual(await text(page, chip), '+ manoeuvre');
        assert.strictEqual(await page.evaluate(`document.querySelectorAll('li[data-frow="${b2}"] [data-fmanrow]').length`), 0, 'no empty chip off its turn');
        await tap(page, chip);
        const aoa = `#acting [data-fman="${b1}|all-out attack"]`;
        await tap(page, aoa);
        p = await until(page, `p.fight.rows.find((r) => r.id === ${q(b1)}).manoeuvre === "all-out attack" && p.saved === "Saved" && p.pending === 0`);
        assert.strictEqual(await text(page, chip), 'AoA');
        assert.deepStrictEqual(await texts(page, `li[data-frow="${b1}"] .defs .def`), ['Dodge –']);
        assert.strictEqual(await attrOf(page, aoa, 'aria-pressed'), 'true');
        await focusIs(page, aoa);
        assert.deepStrictEqual((await logOf(run)).slice(-1), ['Bouncer 1: All-Out Attack.']);
        sane(p, `manoeuvre ${width}`);
        if (width === 1449) {
          for (const n of ['Bouncer 1', 'Bouncer 2']) {
            const row = p.layout.rows.find((r) => r.name === n);
            assert.ok(row && row.h <= 40, `1449: ${n} is one line (${row && row.h} px)`);
          }
        }
        await shot(page, `gurps-manoeuvre-${width}`);
        // tapped again in the same turn, it is taken back and its log line goes
        await tap(page, aoa);
        p = await until(page, `p.fight.rows.find((r) => r.id === ${q(b1)}).manoeuvre === null && p.saved === "Saved" && p.pending === 0`);
        assert.strictEqual(await text(page, chip), '+ manoeuvre');
        assert.ok(!(await logOf(run)).includes('Bouncer 1: All-Out Attack.'));
      });
    });
  }

  // Next until the named row acts
  async function actFor(page, p, name) {
    const id = named(p, name).id;
    for (let i = 0; i < 12 && p.fight.turn !== id; i++) {
      const was = p.fight.turn;
      await tap(page, '#fNext');
      p = await until(page, `p.fight.turn !== ${q(was)} && p.saved === "Saved" && p.pending === 0`);
    }
    assert.equal(p.fight.turn, id);
    return p;
  }

  // #897 h: on the acting PC's own turn, its "+ manoeuvre" opens that PC's manoeuvre choices in the panel (the click
  // cleared the pick on the row's own turn, and the panel then showed the last foe)
  it('GURPS: "+ manoeuvre" on the acting PC\'s row opens that PC\'s manoeuvres in the panel', async () => {
    const run = await start('gurps', { randomInt: () => 4 });
    await withPage({ width: 1449, height: 762 }, async (page) => {
      let p = await bouncers(page, run, [['st', 11], ['ht', 10], ['dx', 10], ['parry', 9], ['block', 8]]);
      const sela = named(p, 'Sela Drake').id;
      p = await actFor(page, p, 'Sela Drake');
      const chip = `li[data-frow="${sela}"] [data-fmanrow="${sela}"]`;
      assert.strictEqual(await text(page, chip), '+ manoeuvre');
      assert.notStrictEqual(p.fight.actingName, 'Sela Drake', 'the panel shows a foe on the PC\'s turn');
      await tap(page, chip);
      await page.waitFor(`document.querySelector('#acting [data-fman="${sela}|aim"]')`, 3000);
      assert.strictEqual(await text(page, '#acting h3'), 'Sela Drake');
      await tap(page, `#acting [data-fman="${sela}|aim"]`);
      p = await until(page, `p.fight.rows.find((r) => r.id === ${q(sela)}).manoeuvre === "aim" && p.saved === "Saved" && p.pending === 0`);
      assert.strictEqual(await text(page, chip), 'Aim');
    });
  });

  // Task 37 changed this on purpose (Ant's no-locked-workflow rule): off its turn the buttons work too
  it('GURPS: off its turn the panel\'s manoeuvre buttons are live; on it All-Out Defence waits for a defence, then Parry reads 11; a PC takes a note', async () => {
    const run = await start('gurps', { randomInt: () => 4 });
    await withPage({ width: 1449, height: 762 }, async (page) => {
      let p = await bouncers(page, run, [['st', 11], ['ht', 10], ['dx', 10], ['parry', 9], ['block', 8]]);
      const b2 = named(p, 'Bouncer 2').id;
      p = await peek(page, p, 'Bouncer 2');
      const aodBtn = `#acting [data-fman="${b2}|all-out defence"]`;
      assert.strictEqual(await page.evaluate(`document.querySelectorAll('#acting [data-fman][disabled]').length`), 0);
      assert.strictEqual(await attrOf(page, aodBtn, 'title'), 'All-Out Defence');
      p = await actFor(page, p, 'Bouncer 2');
      await tap(page, aodBtn);
      await page.waitFor(`document.querySelector('#acting [data-fmand="${b2}|parry"]')`, 3000);
      assert.strictEqual(named(await settled(page), 'Bouncer 2').manoeuvre, null, 'nothing is set until a defence is named');
      await tap(page, `#acting [data-fmand="${b2}|parry"]`);
      p = await until(page, `p.fight.rows.find((r) => r.id === ${q(b2)}).aodDefence === "parry" && p.saved === "Saved" && p.pending === 0`);
      assert.deepStrictEqual(await texts(page, `li[data-frow="${b2}"] .defs .def`), ['Dodge 8', 'Parry 11', 'Block 8']);
      assert.strictEqual(await text(page, `li[data-frow="${b2}"] [data-fmanrow]`), 'AoD');
      assert.deepStrictEqual((await logOf(run)).slice(-1), ['Bouncer 2: All-Out Defence (Parry).']);
      // a PC: the chip is a note, the sheet's figures do not move
      const sela = named(p, 'Sela Drake').id;
      p = await peek(page, p, 'Sela Drake');
      assert.strictEqual(await page.evaluate(`document.querySelectorAll('#acting [data-fman][disabled]').length`), 0);
      p = await actFor(page, p, 'Sela Drake');
      p = await peek(page, p, 'Sela Drake');
      await page.waitFor(`document.querySelector('#acting [data-fman="${sela}|aim"]') && !document.querySelector('#acting [data-fman="${sela}|aim"]').disabled`, 3000);
      await tap(page, `#acting [data-fman="${sela}|aim"]`);
      p = await until(page, `p.fight.rows.find((r) => r.id === ${q(sela)}).manoeuvre === "aim" && p.saved === "Saved" && p.pending === 0`);
      assert.strictEqual(await text(page, `li[data-frow="${sela}"] [data-fmanrow]`), 'Aim');
      assert.deepStrictEqual(await texts(page, '#acting .pdefs.pc .sheetdef'), ['Dodge 8', 'Parry 10', 'Block 9']);
    });
  });

  // Task 23b B9's, changed on purpose by Task 37 (Ant's no-locked-workflow rule): the turn moved on, the buttons still work
  it('GURPS: once the turn has moved on, the Which defence buttons still work: Dodge picked after Next', async () => {
    const run = await start('gurps', { randomInt: () => 4 });
    await withPage({ width: 1449, height: 762 }, async (page) => {
      let p = await bouncers(page, run, [['st', 11], ['ht', 10], ['dx', 10], ['parry', 9], ['block', 8]]);
      const b2 = named(p, 'Bouncer 2').id;
      p = await actFor(page, p, 'Bouncer 2');
      await tap(page, `#acting [data-fman="${b2}|all-out defence"]`);
      await page.waitFor(`document.querySelector('#acting [data-fmand="${b2}|parry"]')`, 3000);
      assert.strictEqual(await page.evaluate(`document.querySelector('#acting [data-fmand="${b2}|parry"]').disabled`), false, 'on its turn they work');
      await tap(page, `#acting [data-fmand="${b2}|parry"]`);
      await until(page, `p.fight.rows.find((r) => r.id === ${q(b2)}).aodDefence === "parry" && p.saved === "Saved" && p.pending === 0`);
      await tap(page, '#fNext');
      p = await until(page, `p.fight.turn !== ${q(b2)} && p.saved === "Saved" && p.pending === 0`);
      p = await peek(page, p, 'Bouncer 2');
      const which = `#acting [data-fmand="${b2}|dodge"]`;
      await page.waitFor(`document.querySelector(${q(which)})`, 3000);
      assert.strictEqual(await page.evaluate(`document.querySelector(${q(which)}).disabled`), false);
      await tap(page, which);
      p = await until(page, `p.fight.rows.find((r) => r.id === ${q(b2)}).aodDefence === "dodge" && p.saved === "Saved" && p.pending === 0`);
      assert.deepStrictEqual((await logOf(run)).slice(-1), ['Bouncer 2: All-Out Defence (Dodge).']);
    });
  });

  it('GURPS: an All-Out Defence asked for and not answered is not asked again when the row\'s panel returns', async () => {
    const run = await start('gurps', { randomInt: () => 4 });
    await withPage({ width: 1449, height: 762 }, async (page) => {
      let p = await bouncers(page, run, [['st', 11], ['ht', 10], ['dx', 10], ['parry', 9], ['block', 8]]);
      const b2 = named(p, 'Bouncer 2').id;
      p = await actFor(page, p, 'Bouncer 2');
      await tap(page, `#acting [data-fman="${b2}|all-out defence"]`);
      await page.waitFor(`document.querySelector('#acting [data-fmand="${b2}|dodge"]')`, 3000);
      await tap(page, '#fNext');
      p = await until(page, `p.fight.turn !== ${q(b2)} && p.saved === "Saved" && p.pending === 0`);
      p = await peek(page, p, 'Bouncer 2');
      assert.strictEqual(await page.evaluate('document.querySelectorAll("#acting [data-fmand]").length'), 0);
    });
  });

  for (const [width, height] of SIZES) {
    it(`GURPS at ${width}: a foe with Dodge, Parry and Block and a picked chip reads on one line`, async () => {
      const run = await start('gurps', { randomInt: () => 4 });
      await withPage({ width, height }, async (page) => {
        let p = await bouncers(page, run, [['st', 11], ['ht', 10], ['dx', 10], ['parry', 9], ['block', 8]]);
        const b2 = named(p, 'Bouncer 2').id;
        p = await actFor(page, p, 'Bouncer 2');
        await tap(page, `#acting [data-fman="${b2}|move and attack"]`);
        p = await until(page, `p.fight.rows.find((r) => r.id === ${q(b2)}).manoeuvre === "move and attack" && p.saved === "Saved" && p.pending === 0`);
        assert.deepStrictEqual(await texts(page, `li[data-frow="${b2}"] .defs .def`), ['Dodge 8', 'Parry –', 'Block 8']);
        assert.strictEqual(await text(page, `li[data-frow="${b2}"] [data-fmanrow]`), 'M&A');
        sane(p, `three defences and a chip ${width}`);
        if (width === 1449) {
          const row = p.layout.rows.find((r) => r.name === 'Bouncer 2');
          assert.ok(row && row.h <= 40, `1449: Bouncer 2 is one line (${row && row.h} px)`);
        }
        await shot(page, `gurps-manoeuvre-three-${width}`);
      });
    });
  }

  it('GURPS: the panel\'s Retreat on gives Dodge 11; a used Block asks once, then rolls again; Stunned greys Retreat', async () => {
    const run = await start('gurps', { randomInt: () => 4 });
    await withPage({ width: 1449, height: 762 }, async (page) => {
      let p = await bouncers(page, run, [['st', 11], ['ht', 10], ['dx', 10], ['parry', 9], ['block', 8]]);
      const b2 = named(p, 'Bouncer 2').id;
      p = await peek(page, p, 'Bouncer 2');
      assert.deepStrictEqual(await texts(page, '#acting .pdefs .def'), ['Dodge 8', 'Parry 9', 'Block 8']);
      await tap(page, `#acting [data-fretreat="${b2}"]`);
      p = await until(page, `p.fight.rows.find((r) => r.id === ${q(b2)}).retreat && p.saved === "Saved" && p.pending === 0`);
      assert.deepStrictEqual(await texts(page, '#acting .pdefs .def'), ['Dodge 11', 'Parry 10', 'Block 9']);
      const block = `#acting [data-fpdef="${b2}|block"]`;
      await tap(page, block);
      p = await until(page, `p.fight.rows.find((r) => r.id === ${q(b2)}).blocks === 1 && p.saved === "Saved" && p.pending === 0`);
      await page.waitFor(`document.querySelector(${q(block)}).textContent === "Block used"`, 3000);
      await focusIs(page, block);
      // the second tap asks; nothing is rolled
      await tap(page, block);
      await page.waitFor(`document.querySelector(${q(block)}).textContent === "Block again?"`, 3000);
      await focusIs(page, block);
      assert.strictEqual(named(await settled(page), 'Bouncer 2').blocks, 1);
      // the third rolls it again
      await tap(page, block);
      p = await until(page, `p.fight.rows.find((r) => r.id === ${q(b2)}).blocks === 2 && p.saved === "Saved" && p.pending === 0`);
      assert.deepStrictEqual((await logOf(run)).slice(-2), [
        'Bouncer 2: Block 8 → 9 (retreat +1), rolled 12, failed by 3.',
        'Bouncer 2: Block 8 → 9 (retreat +1), again, rolled 12, failed by 3.',
      ]);
      // Stunned, from another window: Dodge 4, Parry 5, Retreat greyed
      await fromOther(run, [{ type: 'status', fight: p.fight.id, row: b2, add: 'Stunned' }]);
      p = await until(page, `p.fight.rows.find((r) => r.id === ${q(b2)}).conds.includes("Stunned") && p.saved === "Saved" && p.pending === 0`);
      await page.waitFor(`document.querySelector('#acting [data-fretreat="${b2}"]').disabled`, 3000);
      assert.deepStrictEqual((await texts(page, '#acting .pdefs .def')).slice(0, 2), ['Dodge 4', 'Parry 5']);
      assert.strictEqual(await attrOf(page, `#acting [data-fretreat="${b2}"]`, 'title'), 'No retreat: stunned');
    });
  });

  it('GURPS: a PC with several Parry lines shows every one in From the sheet (Task 34)', async () => {
    const run = await start('gurps', null, (vault) => {
      const f = path.join(vault, 'Characters/PCs/Sela Drake.md');
      fs.writeFileSync(f, fs.readFileSync(f, 'utf8').replace(/\| Parry \| 10 \| Broadsword \|/, '| Parry (axe) | 13 | Axe/Mace |\n| Parry (Karate) | 12 | Karate |\n| Parry (Judo) | 12 | Judo |'));
    });
    await withPage({ width: 1449, height: 762 }, async (page) => {
      let p = await fightOn(page, run, 1);
      p = await peek(page, p, 'Sela Drake');
      assert.deepStrictEqual(await texts(page, '#acting .pdefs.pc .sheetdef'), ['Dodge 8', 'Parry: Axe 13, Karate 12, Judo 12', 'Block 9']);
    });
  });

  it('GURPS: a PC shows the sheet\'s defences and has no Defend button', async () => {
    const run = await start('gurps');
    await withPage({ width: 1449, height: 762 }, async (page) => {
      let p = await fightOn(page, run, 1);
      const sela = named(p, 'Sela Drake').id;
      p = await peek(page, p, 'Sela Drake');
      assert.deepStrictEqual(await texts(page, '#acting .pdefs.pc .sheetdef'), ['Dodge 8', 'Parry 10', 'Block 9']);
      assert.strictEqual(await page.evaluate('document.querySelectorAll("#acting [data-fpdef], #acting [data-fretreat]").length'), 0);
      assert.strictEqual(await page.evaluate(`document.querySelectorAll('li[data-frow="${sela}"] [data-fdef]').length`), 0);
      // a foe with a block's defences has its buttons: Mara Quint
      assert.ok((await texts(page, `li[data-frow="${named(p, 'Mara Quint').id}"] .defs .def`)).length > 0);
      // a Dodge typed in the fight is no longer the sheet's: it says typed
      p = await typeInto(page, box(p, 'Sela Drake', 'dodge'), 11);
      await page.waitFor('document.querySelectorAll("#acting .pdefs.pc .pcdef").length === 1', 3000);
      assert.deepStrictEqual(await texts(page, '#acting .pdefs.pc .sheetdef'), ['Parry 10', 'Block 9']);
      assert.deepStrictEqual(await texts(page, '#acting .pdefs.pc .pcdef'), ['Dodge 11 (typed)']);
    });
  });

  it('GURPS: a Parry whose figure moves while its roll is out is not logged; a note says "Parry moved to 5: tap again"', async () => {
    const run = await start('gurps', { randomInt: () => 4 });
    // the dice answer waits until the test lets it go
    let release;
    const gate = new Promise((ok) => { release = ok; });
    const route = run.routes.find((r) => r.path === '/api/roll');
    const roll = route.handle;
    route.handle = (req, res) => { gate.then(() => roll(req, res)); };
    await withPage({ width: 1449, height: 762 }, async (page) => {
      let p = await bouncers(page, run, [['st', 11], ['ht', 10], ['dx', 10], ['parry', 9]]);
      const b2 = named(p, 'Bouncer 2').id;
      const parry = `[data-fdef="${b2}|parry"]`;
      await tap(page, parry);
      // Stunned from another window while the roll is out: Parry 9 reads 5
      await fromOther(run, [{ type: 'status', fight: p.fight.id, row: b2, add: 'Stunned' }]);
      p = await until(page, `p.fight.rows.find((r) => r.id === ${q(b2)}).conds.includes("Stunned") && p.saved === "Saved" && p.pending === 0`);
      release();
      await page.waitFor('Array.from(document.querySelectorAll("#notices p"), (n) => n.textContent).some((t) => t.includes("Bouncer 2: Parry moved to 5: tap again."))', 3000);
      p = await settled(page);
      assert.strictEqual(named(p, 'Bouncer 2').parries, 0);
      assert.ok(!(await logOf(run)).some((t) => /Parry 9/.test(t)), 'nothing logged');
      await page.waitFor(`document.querySelector(${q(parry)}).textContent === "Parry 5" && !document.querySelector(${q(parry)}).disabled`, 3000);
    });
  });

  it('GURPS: a card whose last roll settles it goes, and focus goes to its row\'s entry box, never the page', async () => {
    const run = await start('gurps', { randomInt: () => 4 });
    await withPage({ width: 1449, height: 762 }, async (page) => {
      let p = await bouncers(page, run, [['st', 11], ['ht', 13], ['dr', 1]]);
      const b2 = named(p, 'Bouncer 2').id;
      // 2 cr face: a card of one line at HT 13, which 12 makes
      p = await typeInto(page, `[data-fhp="${b2}"]`, '2 cr face');
      const card = `#acting .fcard[data-fcrow="${b2}"]`;
      p = await until(page, `document.querySelector(${q(card)}) && p.saved === "Saved" && p.pending === 0`);
      await tap(page, `${card} button.roll`);
      p = await until(page, `p.fight.rows.find((r) => r.id === ${q(b2)}).cards.length === 0 && p.saved === "Saved" && p.pending === 0`);
      await focusIs(page, `[data-fhp="${b2}"]`);
      assert.notStrictEqual(await page.evaluate('document.activeElement === document.body'), true);
    });
  });

  // Task 37 (Ant's no-locked-workflow rule): a roll made with real dice is typed in the small box beside Roll; an open
  // Dead offer holds up nothing; any unrolled line is skipped; a defence rolled at the table counts. Dice fixed at 4.
  for (const [width, height] of SIZES) {
    it(`GURPS at ${width}: a death check typed 16 offers Dead and the knockdown still rolls; the knockdown skipped, Dead declined, the card goes; a Parry typed 7 counts`, async () => {
      const run = await start('gurps', { randomInt: () => 4 });
      await withPage({ width, height }, async (page) => {
        let p = await bouncers(page, run, [['st', 11], ['ht', 10], ['dx', 10], ['parry', 9]]);
        const b2 = named(p, 'Bouncer 2').id;
        const card = `#acting .fcard[data-fcrow="${b2}"]`;
        p = await typeInto(page, `[data-fhp="${b2}"]`, '9 imp vitals');
        p = await until(page, `document.querySelector(${q(card)}) && p.saved === "Saved" && p.pending === 0`);
        const box2 = `${card} input.typed`;
        assert.strictEqual(await attrOf(page, box2, 'placeholder'), 'rolled');
        // the death check typed: 16 against 10, failed by 6, Dead offered
        p = await typeInto(page, box2, '16');
        p = await until(page, `p.fight.rows.find((r) => r.id === ${q(b2)}).cards[0].lines[0].result && p.saved === "Saved" && p.pending === 0`);
        assert.deepStrictEqual(named(p, 'Bouncer 2').cards[0].lines[0].offers, ['dead']);
        assert.strictEqual(await text(page, `${card} .clines li:nth-child(1) .res`), 'rolled 16 (typed), failed by 6');
        // focus is back in the box for the next line, empty; the knockdown's Roll is live while Dead waits
        await focusIs(page, box2);
        assert.strictEqual(await page.evaluate(`document.querySelector(${q(box2)}).value`), '');
        assert.strictEqual(await page.evaluate(`Boolean(document.querySelector(${q(`${card} button.roll:not([disabled])`)}))`), true);
        sane(p, `typed card ${width}`);
        await shot(page, `t37-gurps-card-${width}`);
        // the knockdown skipped: nothing rolled, nothing logged; then Dead declined: the card goes, nothing applied
        await tap(page, `${card} .clines li:nth-child(2) .decline.skip`);
        p = await until(page, `p.fight.rows.find((r) => r.id === ${q(b2)}).cards[0].lines[1].declined && p.saved === "Saved" && p.pending === 0`);
        assert.strictEqual(await page.evaluate(`Boolean(document.querySelector(${q(`${card} button.roll`)}))`), false);
        await tap(page, `${card} .clines li:nth-child(1) .decline`);
        p = await until(page, `p.fight.rows.find((r) => r.id === ${q(b2)}).cards.length === 0 && p.saved === "Saved" && p.pending === 0`);
        assert.deepStrictEqual([named(p, 'Bouncer 2').conds, named(p, 'Bouncer 2').out], [[], false]);
        assert.deepStrictEqual((await logOf(run)).slice(-1), ['Bouncer 2: death check (−1×HP), HT 10, rolled 16 (typed), failed by 6.']);
        // a Parry rolled at the table: 7 typed in the row's box, then the Parry tapped
        const dbox = `li[data-frow="${b2}"] .defs input.typed`;
        // PRENTICE review I1 changed this on purpose: the row's box reads as a place to type, as the panel's does
        assert.strictEqual(await attrOf(page, dbox, 'placeholder'), 'rolled');
        await typeInto(page, dbox, '7', { enter: false, settle: false });
        await tap(page, `[data-fdef="${b2}|parry"]`);
        p = await until(page, `p.fight.rows.find((r) => r.id === ${q(b2)}).parries === 1 && p.saved === "Saved" && p.pending === 0`);
        assert.deepStrictEqual((await logOf(run)).slice(-1), ['Bouncer 2: Parry 9, rolled 7 (typed), made it by 2.']);
        await page.waitFor(`document.querySelector('[data-fdef="${b2}|parry"]').textContent === "Parry 5" && document.querySelector(${q(dbox)}).value === ""`, 3000);
        sane(p, `typed defence ${width}`);
        if (width === 1449) {
          const row = p.layout.rows.find((r) => r.name === 'Bouncer 2');
          assert.ok(row && row.h <= 40, `1449: Bouncer 2 is one line with its box (${row && row.h} px)`);
        }
      });
    });
  }

  it('GURPS: a PC\'s card takes a typed roll; a number the dice cannot make is not taken and the page says so; a manoeuvre set off its turn', async () => {
    const run = await start('gurps', { randomInt: () => 4 });
    await withPage({ width: 1449, height: 762 }, async (page) => {
      let p = await bouncers(page, run, [['st', 11], ['ht', 10], ['dx', 10], ['parry', 9]]);
      const sela = named(p, 'Sela Drake').id;
      const card = `#acting .fcard[data-fcrow="${sela}"]`;
      p = await typeInto(page, `[data-fhp="${sela}"]`, '-8');
      p = await until(page, `document.querySelector(${q(card)}) && p.saved === "Saved" && p.pending === 0`);
      // 19 cannot be 3d6: refused by the server, the note says so, nothing logged
      const before = (await logOf(run)).length;
      await typeInto(page, `${card} input.typed`, '19', { settle: false });
      await page.waitFor('Array.from(document.querySelectorAll("#notices p")).some((n) => /Not taken: a typed 3d6 roll is a whole number from 3 to 18/.test(n.textContent))', 3000);
      assert.strictEqual((await logOf(run)).length, before);
      await typeInto(page, `${card} input.typed`, '9');
      p = await until(page, `(p.fight.rows.find((r) => r.id === ${q(sela)}).cards.length === 0 || p.fight.rows.find((r) => r.id === ${q(sela)}).cards[0].lines[0].result) && p.saved === "Saved" && p.pending === 0`);
      assert.match((await logOf(run)).slice(-1)[0], /^Sela Drake: .*rolled 9 \(typed\)/);
      // Bouncer 1 acts; Bouncer 2's All-Out Attack, forgotten on its turn, set from its panel now
      const b2 = named(p, 'Bouncer 2').id;
      p = await peek(page, p, 'Bouncer 2');
      await tap(page, `#acting [data-fman="${b2}|all-out attack"]`);
      p = await until(page, `p.fight.rows.find((r) => r.id === ${q(b2)}).manoeuvre === "all-out attack" && p.saved === "Saved" && p.pending === 0`);
      assert.deepStrictEqual((await logOf(run)).slice(-1), ['Bouncer 2: All-Out Attack.']);
    });
  });
});


describe('CoC melee on the target\'s row (step 6b Task 16), by real input', { skip: browserSkip() }, () => {

  for (const [w, h] of SIZES) {
    it(`${w}: with Iris acting, a held click on Dock Cultist 2's Fight Back, tap Iris's level, and the result line names the winner`, async () => {
      // every d10 a 3: a d100 of 33
      const run = await start('coc', { randomInt: () => 3 });
      await withPage({ width: w, height: h }, async (page) => {
        let p = await netLoft(page, run);
        const c1 = named(p, 'Dock Cultist 1').id;
        const c2 = named(p, 'Dock Cultist 2').id;
        // NPCs show Fight Back as the default; PCs show both; the acting row shows none
        assert.deepStrictEqual(named(p, 'Dock Cultist 2').meleeButtons, [{ text: 'Fight Back', dflt: true }, { text: 'Dodge', dflt: false }]);
        assert.deepStrictEqual(named(p, 'Jonas Finch').meleeButtons, [{ text: 'Dodge', dflt: false }, { text: 'Fight Back', dflt: false }]);
        assert.deepStrictEqual(named(p, 'Iris Calder').meleeButtons, []);
        assert.strictEqual(named(p, 'Dock Cultist 2').meleeDice, '0');
        sane(p, `${w} with the buttons`);
        await shot(page, `t16-${w}-buttons`);

        // the cultist's Fighting 40 is rolled (33, Regular); Iris's level is a tap
        await tap(page, `[data-fmelee="${c2}|fightBack"]`);
        p = await until(page, 'p.fight.melee && !p.fight.melee.rolling');
        assert.match(await row2(page, c2), /Iris Calder:CriticalExtremeHardRegularFailFumble· Dock Cultist 2 Fights Back:Regular \(33\)Manoeuvre: compare Builds/);
        // the exchange's line wraps rather than clip: nothing past its right edge, ✕ in view
        assert.strictEqual(await page.evaluate(`(() => { const l = document.querySelector('li[data-row2=${q(c2)}]'); return l.scrollWidth > l.clientWidth + 1; })()`), false, 'line 2 clipped');
        assert.strictEqual(await page.evaluate(`(() => { const b = document.querySelector('[data-fmx=${q(c2)}]').getBoundingClientRect(); const l = document.querySelector('li[data-row2=${q(c2)}]').getBoundingClientRect(); return b.left >= l.left && b.right <= l.right; })()`), true, '✕ in view');
        sane(p, `${w} the exchange open`);
        await shot(page, `t16-${w}-exchange`);
        await tap(page, `[data-fmlvl="${c2}|attack|regular"]`);
        p = await until(page, `p.fight.melee === null && p.fight.rows.find((r) => r.id === ${q(c2)}).meleeDefences === 1 && p.saved === "Saved" && p.pending === 0`);
        assert.deepStrictEqual((await logOf(run)).slice(-1), ['Iris Calder: Regular; Dock Cultist 2 Fights Back: Regular (33): a tie: Iris Calder hits Dock Cultist 2.']);
        // Task 17 changed this on purpose: a hit opens the damage box on the row hit, and focus goes to it
        await page.waitFor(`document.activeElement === document.querySelector('[data-fhp=${q(c2)}]')`, 3000);

        // two attacks: one defence leaves it at 1 of 2, no die yet
        assert.strictEqual(named(p, 'Dock Cultist 2').meleeDice, '0');
        assert.match(await row2(page, c2), /defended 1× of 2/);

        // the stepper adds and takes a die, and clears after the exchange. Task 38 changed this on purpose: the row holds
        // one dice button (± at none); a tap opens the stepper on the row's second line with focus on its +
        assert.deepStrictEqual([await text(page, `li[data-frow="${c2}"] [data-fmdopen]`), await page.evaluate(`Boolean(document.querySelector('li[data-frow="${c2}"] [data-fmdice]'))`)], ['\u00b1', false]);
        await tap(page, `[data-fmdopen="${c2}"]`);
        await page.waitFor(`document.activeElement === document.querySelector('[data-fmdice="${c2}|1"]')`, 3000);
        assert.strictEqual(await page.evaluate(`Boolean(document.querySelector('li[data-row2="${c2}"] [data-fmdice="${c2}|1"]'))`), true, 'the stepper is on line 2');
        await tap(page, `[data-fmdice="${c2}|1"]`);
        await tap(page, `[data-fmdice="${c2}|1"]`);
        p = await until(page, `p.fight.rows.find((r) => r.id === ${q(c2)}).meleeDice === "+2"`);
        assert.strictEqual(await attrOf(page, `[data-fmdice="${c2}|1"]`, 'disabled'), '', 'no third bonus die');
        await tap(page, `[data-fmdice="${c2}|-1"]`);
        p = await until(page, `p.fight.rows.find((r) => r.id === ${q(c2)}).meleeDice === "+1"`);
        await tap(page, `[data-fmdice="${c2}|1"]`);
        p = await until(page, `p.fight.rows.find((r) => r.id === ${q(c2)}).meleeDice === "+2"`);
        await tap(page, `[data-fmelee="${c2}|dodge"]`);
        p = await until(page, 'p.fight.melee && !p.fight.melee.rolling');
        await tap(page, `[data-fmlvl="${c2}|attack|hard"]`);
        p = await until(page, `p.fight.melee === null && p.fight.rows.find((r) => r.id === ${q(c2)}).meleeDefences === 2 && p.saved === "Saved" && p.pending === 0`);
        assert.deepStrictEqual((await logOf(run)).slice(-1), ['Iris Calder, +2 bonus dice (set by hand): Hard; Dock Cultist 2 Dodges: Fail (33): Iris Calder hits Dock Cultist 2.']);
        // the stepper's +2 is gone; its two defences spent, the row's own +1 (outnumbered) shows, with its note and switch
        assert.strictEqual(named(p, 'Dock Cultist 2').meleeDice, '+1');
        assert.match(await row2(page, c2), /defended 2× → next attack \+1 bonus die/);
        // one fixed label; pressed means never outnumbered
        assert.deepStrictEqual([await text(page, `[data-fmout="${c2}"]`), await attrOf(page, `[data-fmout="${c2}"]`, 'aria-pressed'), await attrOf(page, `[data-fmout="${c2}"]`, 'title')],
          ['never outnumbered', 'false', 'Tap if this one is never outnumbered']);
        await tap(page, `[data-fmout="${c2}"]`);
        p = await until(page, `p.fight.rows.find((r) => r.id === ${q(c2)}).outnumberedOff === true && p.saved === "Saved" && p.pending === 0`);
        assert.strictEqual(named(p, 'Dock Cultist 2').meleeDice, '0');
        assert.match(await row2(page, c2), /outnumbered off/);
        assert.deepStrictEqual([await text(page, `[data-fmout="${c2}"]`), await attrOf(page, `[data-fmout="${c2}"]`, 'aria-pressed')], ['never outnumbered', 'true']);
        sane(p, `${w} after two exchanges`);

        // a dismissed exchange writes no line and leaves the count
        const before = (await logOf(run)).length;
        await tap(page, `[data-fmelee="${c1}|dodge"]`);
        p = await until(page, 'p.fight.melee && !p.fight.melee.rolling');
        await tap(page, `[data-fmx="${c1}"]`);
        p = await until(page, 'p.fight.melee === null');
        p = await settled(page);
        assert.strictEqual((await logOf(run)).length, before);
        assert.strictEqual(named(p, 'Dock Cultist 1').meleeDefences, 0);

        // an Out row shows none
        await tap(page, `[data-fout="${c1}"]`);
        p = await until(page, `p.fight.rows.find((r) => r.id === ${q(c1)}).out && p.saved === "Saved" && p.pending === 0`);
        assert.deepStrictEqual(named(p, 'Dock Cultist 1').meleeButtons, []);
        // and no Shoot (Task 19)
        assert.strictEqual(named(p, 'Dock Cultist 1').shoot, false);
        assert.strictEqual(named(p, 'Dock Cultist 2').shoot, true);
        sane(p, `${w} the end`);
      });
    });
  }

  it('a cultist attacks a PC: its roll with the dice, the PC\'s Dodge a tap; the round\'s start clears the count', async () => {
    const run = await start('coc', { randomInt: () => 3 });
    await withPage({ width: 1449, height: 762 }, async (page) => {
      let p = await netLoft(page, run);
      await tap(page, '#fNext');
      p = await until(page, `p.fight.rows.find((r) => r.id === p.fight.turn).name === "Dock Cultist 1" && p.saved === "Saved" && p.pending === 0`);
      const iris = named(p, 'Iris Calder').id;
      assert.deepStrictEqual(named(p, 'Iris Calder').meleeButtons, [{ text: 'Dodge', dflt: false }, { text: 'Fight Back', dflt: false }]);
      await tap(page, `[data-fmelee="${iris}|dodge"]`);
      p = await until(page, 'p.fight.melee && !p.fight.melee.rolling');
      await tap(page, `[data-fmlvl="${iris}|defence|extreme"]`);
      p = await until(page, `p.fight.melee === null && p.fight.rows.find((r) => r.id === ${q(iris)}).meleeDefences === 1 && p.saved === "Saved" && p.pending === 0`);
      assert.deepStrictEqual((await logOf(run)).slice(-1), ['Dock Cultist 1: Regular (33); Iris Calder Dodges: Extreme: Iris Calder dodges.']);
      // no hit, no damage box: focus stays on the response tapped
      assert.strictEqual(p.fight.dmg, null);
      assert.match(await focusOn(page), /data-fmelee/);
      // the next attacker on Iris gets the die: shown on her row before the roll
      await tap(page, '#fNext');
      p = await until(page, `p.fight.rows.find((r) => r.id === p.fight.turn).name === "Dock Cultist 2" && p.saved === "Saved" && p.pending === 0`);
      assert.strictEqual(named(p, 'Iris Calder').meleeDice, '+1');
      // round 2 starts: the count is 0 again
      for (const name of ['Jonas Finch', 'Mabel Quill', 'Iris Calder']) {
        await tap(page, '#fNext');
        p = await until(page, `p.fight.rows.find((r) => r.id === p.fight.turn).name === ${q(name)} && p.saved === "Saved" && p.pending === 0`);
      }
      assert.strictEqual(p.fight.round, 2);
      assert.strictEqual(named(p, 'Iris Calder').meleeDefences, 0);
      // Iris attacks Dock Cultist 1 (no dice of its own); another window makes it Prone while the exchange is open:
      // the dice stay as opened, and the line does not call them "set by hand"
      const c1 = named(p, 'Dock Cultist 1').id;
      await tap(page, `[data-fmelee="${c1}|fightBack"]`);
      p = await until(page, 'p.fight.melee && !p.fight.melee.rolling');
      await fromOther(run, [{ type: 'status', fight: p.fight.id, row: c1, add: 'Prone' }]);
      p = await until(page, `p.fight.rows.find((r) => r.id === ${q(c1)}).conds.includes("Prone") && p.fight.melee && p.saved === "Saved" && p.pending === 0`);
      await tap(page, `[data-fmlvl="${c1}|attack|regular"]`);
      p = await until(page, `p.fight.melee === null && p.fight.rows.find((r) => r.id === ${q(c1)}).meleeDefences === 1 && p.saved === "Saved" && p.pending === 0`);
      assert.deepStrictEqual((await logOf(run)).slice(-1), ['Iris Calder: Regular; Dock Cultist 1 Fights Back: Regular (33): a tie: Iris Calder hits Dock Cultist 1.']);
    });
  });
});


describe('CoC damage on the hit row (step 6b Task 17), by real input', { skip: browserSkip() }, () => {
  const boxOf = (id) => `[data-fhp="${id}"]`;
  const focused = (page, id) => page.waitFor(`document.activeElement === document.querySelector(${q(boxOf(id))})`, 3000);
  const valueOf = (page, id) => page.evaluate(`document.querySelector(${q(boxOf(id))}).value`);
  // Iris attacks `id`, which Fights Back (rolled 33 against Fighting 40, Regular); Iris's level a tap
  async function exchange(page, id, level) {
    await tap(page, `[data-fmelee="${id}|fightBack"]`);
    await until(page, 'p.fight.melee && !p.fight.melee.rolling');
    await tap(page, `[data-fmlvl="${id}|attack|${level}"]`);
    return until(page, 'p.fight.melee === null && p.fight.dmg && p.saved === "Saved" && p.pending === 0');
  }

  for (const [w, h] of SIZES) {
    it(`${w}: after Dock Cultist 2 wins a Fight Back, its damage box is open on Iris; Enter takes the remembered 1D6+DB; the working line shows`, async () => {
      // every die a 3: a d100 of 33, a 1D6 of 3, a 1D4 of 3
      const run = await start('coc', { randomInt: () => 3 });
      await withPage({ width: w, height: h }, async (page) => {
        let p = await netLoft(page, run);
        const iris = named(p, 'Iris Calder').id;
        const c1 = named(p, 'Dock Cultist 1').id;
        const c2 = named(p, 'Dock Cultist 2').id;
        const hp0 = named(p, 'Iris Calder').hp;

        // Dock Cultist 1 wins: its box opens on Iris, empty (nothing remembered yet), focused, DB full
        p = await exchange(page, c1, 'fail');
        assert.deepStrictEqual([p.fight.dmg.on, p.fight.dmg.by, p.fight.dmg.entry, p.fight.dmg.mode, p.fight.dmg.offer], [iris, c1, '', 'full', false]);
        await focused(page, iris);
        assert.match(await row2(page, iris), /Dock Cultist 1's damage, DB \+1D4:fullhalfnone✕/);
        assert.strictEqual(await attrOf(page, `[data-fdmgdb="${iris}|full"]`, 'aria-pressed'), 'true');
        sane(p, `${w} the box open`);
        await shot(page, `t17-${w}-box`);
        await typeInto(page, boxOf(iris), '1D6+DB');
        p = await until(page, `p.fight.dmg === null && p.fight.rows.find((r) => r.id === ${q(iris)}).hp === ${hp0 - 6} && p.saved === "Saved" && p.pending === 0`);
        assert.deepStrictEqual((await logOf(run)).slice(-1), ['Iris Calder, hit by Dock Cultist 1: 1D6+1D4 = 3+3 = 6.']);
        assert.match(await row2(page, iris), /1D6\+1D4 = 3\+3 = 6/);

        // Dock Cultist 2, its group mate, wins: the box holds 1D6+DB and has focus; Enter alone takes it
        p = await exchange(page, c2, 'fail');
        assert.deepStrictEqual([p.fight.dmg.on, p.fight.dmg.by, p.fight.dmg.entry], [iris, c2, '1D6+DB']);
        await focused(page, iris);
        assert.strictEqual(await valueOf(page, iris), '1D6+DB');
        sane(p, `${w} the remembered entry`);
        await shot(page, `t17-${w}-remembered`);
        await page.key('Enter');
        p = await until(page, `p.fight.dmg === null && p.fight.rows.find((r) => r.id === ${q(iris)}).hp === ${Math.max(0, hp0 - 12)} && p.saved === "Saved" && p.pending === 0`);
        assert.deepStrictEqual((await logOf(run)).slice(-1), ['Iris Calder, hit by Dock Cultist 2: 1D6+1D4 = 3+3 = 6.']);
        assert.match(await focusOn(page), /data-fhp/);

        // Iris hits Dock Cultist 2 at Extreme on her turn: the offer, impaling off; a bare 7 is her total as rolled,
        // its armour 1 off
        p = await exchange(page, c2, 'extreme');
        assert.deepStrictEqual([p.fight.dmg.on, p.fight.dmg.by, p.fight.dmg.offer, p.fight.dmg.impale], [c2, iris, true, false]);
        assert.strictEqual(await attrOf(page, `[data-fdmgimp="${c2}"]`, 'aria-pressed'), 'false');
        assert.match(await row2(page, c2), /Iris Calder's damage, DB none:fullhalfnoneimpalingExtreme: max✕/);
        sane(p, `${w} the Extreme offer`);
        await shot(page, `t17-${w}-extreme`);
        await typeInto(page, boxOf(c2), '7');
        p = await until(page, `p.fight.dmg === null && p.fight.rows.find((r) => r.id === ${q(c2)}).hp === 6 && p.saved === "Saved" && p.pending === 0`);
        assert.deepStrictEqual((await logOf(run)).slice(-1), ['Dock Cultist 2, hit by Iris Calder: 7 − armour 1 = 6.']);
        assert.match(await row2(page, c2), /7 − armour 1 = 6/);
        sane(p, `${w} the end`);
      });
    });
  }

  it('the Extreme offer is one tap: impaling on, the weapon at its maximum and one more roll; a box left open shuts on the next turn', async () => {
    const run = await start('coc', { randomInt: () => 3 });
    await withPage({ width: 1449, height: 762 }, async (page) => {
      let p = await netLoft(page, run);
      const iris = named(p, 'Iris Calder').id;
      const c1 = named(p, 'Dock Cultist 1').id;
      const c2 = named(p, 'Dock Cultist 2').id;
      p = await exchange(page, c1, 'extreme');
      assert.strictEqual(p.fight.dmg.offer, true);
      await typeInto(page, boxOf(c1), '1D8', { enter: false, settle: false });
      await tap(page, `[data-fdmgimp="${c1}"]`);
      p = await until(page, 'p.fight.dmg && p.fight.dmg.impale === true');
      await focused(page, c1);
      await tap(page, `[data-fdmgx="${c1}"]`);
      p = await until(page, `p.fight.dmg === null && p.fight.rows.find((r) => r.id === ${q(c1)}).hp === 2 && p.saved === "Saved" && p.pending === 0`);
      assert.deepStrictEqual((await logOf(run)).slice(-1), ['Dock Cultist 1, hit by Iris Calder: Extreme, impaling: 1D8 at max = 8, +1D8 = 3: 11 − armour 1 = 10.']);
      assert.match(await focusOn(page), /data-fhp/);

      // Dock Cultist 2 wins on Iris; the box is left; Next: it is shut, and the reducer's record with it
      p = await exchange(page, c2, 'fail');
      assert.strictEqual(p.fight.dmg.on, iris);
      await tap(page, '#fNext');
      p = await until(page, `p.fight.rows.find((r) => r.id === p.fight.turn).name === "Dock Cultist 1" && p.saved === "Saved" && p.pending === 0`);
      assert.strictEqual(p.fight.dmg, null);
      assert.doesNotMatch(await row2(page, iris), /damage/);
      const st = (await (await fetch(`${run.base}/api/state`)).json()).state;
      assert.strictEqual(st.fight.melee, null);

      // Dock Cultist 1's turn: it wins on Iris; while 5 is typed in her box, another window moves the turn on. The box
      // stays, marked over; Enter says so and applies nothing; Esc clears it
      await tap(page, `[data-fmelee="${iris}|fightBack"]`);
      p = await until(page, 'p.fight.melee && !p.fight.melee.rolling');
      await tap(page, `[data-fmlvl="${iris}|defence|fail"]`);
      p = await until(page, `p.fight.melee === null && p.fight.dmg && p.fight.dmg.on === ${q(iris)} && p.saved === "Saved" && p.pending === 0`);
      const hpIris = named(p, 'Iris Calder').hp;
      await typeInto(page, boxOf(iris), '5', { enter: false, settle: false });
      await fromOther(run, [{ type: 'fightNext', fight: p.fight.id, from: p.fight.turn, round: p.fight.round }]);
      p = await until(page, `p.fight.rows.find((r) => r.id === p.fight.turn).name === "Dock Cultist 2" && p.saved === "Saved" && p.pending === 0`);
      assert.match(await row2(page, iris), /that exchange is over, not applied: Esc or \u2715 to clear/);
      assert.strictEqual(await valueOf(page, iris), '5');
      await focused(page, iris);
      await page.key('Enter');
      await page.waitFor(`document.querySelector('#notices').textContent.includes('5: that exchange is over (the turn moved on), not applied: Esc or \u2715 to clear.')`, 3000);
      p = await settled(page);
      assert.strictEqual(named(p, 'Iris Calder').hp, hpIris);
      assert.strictEqual(await valueOf(page, iris), '5');
      await page.key('Escape');
      p = await until(page, 'p.fight.dmg === null');
      assert.strictEqual(await valueOf(page, iris), '');
      await focused(page, iris);

      // Dock Cultist 2 wins on Iris; 7 is typed, and another window moves the turn on (to Jonas): marked over. A new
      // exchange (Jonas and Dock Cultist 2) replaces it, and a note says the 7 went unapplied
      await tap(page, `[data-fmelee="${iris}|fightBack"]`);
      p = await until(page, 'p.fight.melee && !p.fight.melee.rolling');
      await tap(page, `[data-fmlvl="${iris}|defence|fail"]`);
      p = await until(page, `p.fight.melee === null && p.fight.dmg && p.fight.dmg.by === ${q(c2)} && p.saved === "Saved" && p.pending === 0`);
      await typeInto(page, boxOf(iris), '7', { enter: false, settle: false });
      await fromOther(run, [{ type: 'fightNext', fight: p.fight.id, from: p.fight.turn, round: p.fight.round }]);
      p = await until(page, `p.fight.rows.find((r) => r.id === p.fight.turn).name === "Jonas Finch" && p.fight.dmg && p.fight.dmg.on === ${q(iris)} && p.saved === "Saved" && p.pending === 0`);
      assert.match(await row2(page, iris), /that exchange is over/);
      const jonas = named(p, 'Jonas Finch').id;
      await tap(page, `[data-fmelee="${c2}|fightBack"]`);
      p = await until(page, 'p.fight.melee && !p.fight.melee.rolling');
      await tap(page, `[data-fmlvl="${c2}|attack|fail"]`);
      p = await until(page, `p.fight.melee === null && p.fight.dmg && p.fight.dmg.on === ${q(jonas)} && p.saved === "Saved" && p.pending === 0`);
      await page.waitFor(`document.querySelector('#notices').textContent.includes('Not sent: 7 (Iris Calder): that exchange is over.')`, 3000);
      assert.doesNotMatch(await row2(page, iris), /exchange is over/);
      assert.strictEqual(named(p, 'Iris Calder').hp, hpIris);

      // Dock Cultist 2's 1D4+DB on Jonas, remembered for its group; it wins again and its box opens holding that entry,
      // untouched; another window moves the turn on: the box shuts quietly and empties, nothing applied
      await typeInto(page, boxOf(jonas), '1D4+DB');
      p = await until(page, 'p.fight.dmg === null && p.saved === "Saved" && p.pending === 0');
      await tap(page, `[data-fmelee="${c2}|fightBack"]`);
      p = await until(page, 'p.fight.melee && !p.fight.melee.rolling');
      await tap(page, `[data-fmlvl="${c2}|attack|fail"]`);
      p = await until(page, `p.fight.melee === null && p.fight.dmg && p.fight.dmg.entry === "1D4+DB" && p.saved === "Saved" && p.pending === 0`);
      await focused(page, jonas);
      const hpJonas = named(p, 'Jonas Finch').hp;
      const notes = await text(page, '#notices');
      await fromOther(run, [{ type: 'fightNext', fight: p.fight.id, from: p.fight.turn, round: p.fight.round }]);
      p = await until(page, `p.fight.rows.find((r) => r.id === p.fight.turn).name === "Mabel Quill" && p.fight.dmg === null && p.saved === "Saved" && p.pending === 0`);
      await page.waitFor(`document.querySelector(${q(boxOf(jonas))}).value === ''`, 3000);
      assert.doesNotMatch(await row2(page, jonas), /exchange is over/);
      assert.strictEqual(await text(page, '#notices'), notes, 'no note');
      assert.strictEqual(named(p, 'Jonas Finch').hp, hpJonas);
    });
  });

  // Task 23b A1: a box whose exchange is over is judged on whether the GM typed in it, never on focus
  it('a damage box over: typed words keep it open, even unfocused; untouched or edited back it shuts quietly; the tap on its close shuts it', async () => {
    const run = await start('coc', { randomInt: () => 3 });
    await withPage({ width: 1449, height: 762 }, async (page) => {
      let p = await netLoft(page, run);
      const iris = named(p, 'Iris Calder').id;
      const c2 = named(p, 'Dock Cultist 2').id;
      const jonas = named(p, 'Jonas Finch').id;
      const away = () => tap(page, '#acting h3');
      const wins = async (target, who, side) => {
        await tap(page, `[data-fmelee="${target}|fightBack"]`);
        await until(page, 'p.fight.melee && !p.fight.melee.rolling');
        await tap(page, `[data-fmlvl="${target}|${side}|fail"]`);
        return until(page, `p.fight.melee === null && p.fight.dmg && p.fight.dmg.on === ${q(who)} && p.saved === "Saved" && p.pending === 0`);
      };
      await tap(page, '#fNext');
      p = await until(page, `p.fight.rows.find((r) => r.id === p.fight.turn).name === "Dock Cultist 1" && p.saved === "Saved" && p.pending === 0`);

      // typed, then focus leaves, then the turn moves elsewhere: the box stays, marked over, the words kept; the close shuts it
      p = await wins(iris, iris, 'defence');
      const hpIris = named(p, 'Iris Calder').hp;
      await typeInto(page, boxOf(iris), '5', { enter: false, settle: false });
      await away();
      assert.doesNotMatch(await focusOn(page), /data-fhp/);
      await fromOther(run, [{ type: 'fightNext', fight: p.fight.id, from: p.fight.turn, round: p.fight.round }]);
      p = await until(page, `p.fight.rows.find((r) => r.id === p.fight.turn).name === "Dock Cultist 2" && p.saved === "Saved" && p.pending === 0`);
      assert.ok(p.fight.dmg && p.fight.dmg.on === iris, 'the box stays');
      assert.match(await row2(page, iris), /that exchange is over, not applied: Esc or \u2715 to clear/);
      assert.strictEqual(await valueOf(page, iris), '5');
      await tap(page, `[data-fdmgclose="${iris}"]`);
      p = await until(page, 'p.fight.dmg === null');
      assert.strictEqual(await valueOf(page, iris), '');
      assert.doesNotMatch(await row2(page, iris), /exchange is over/);
      assert.strictEqual(named(p, 'Iris Calder').hp, hpIris);

      // typed, focus leaves, a new exchange replaces it: its note carries the words
      p = await wins(iris, iris, 'defence');
      await typeInto(page, boxOf(iris), '7', { enter: false, settle: false });
      await away();
      await fromOther(run, [{ type: 'fightNext', fight: p.fight.id, from: p.fight.turn, round: p.fight.round }]);
      p = await until(page, `p.fight.rows.find((r) => r.id === p.fight.turn).name === "Jonas Finch" && p.fight.dmg && p.fight.dmg.on === ${q(iris)} && p.saved === "Saved" && p.pending === 0`);
      await tap(page, `[data-fmelee="${c2}|fightBack"]`);
      await until(page, 'p.fight.melee && !p.fight.melee.rolling');
      await tap(page, `[data-fmlvl="${c2}|attack|fail"]`);
      p = await until(page, `p.fight.melee === null && p.fight.dmg && p.fight.dmg.on === ${q(jonas)} && p.saved === "Saved" && p.pending === 0`);
      await page.waitFor(`document.querySelector('#notices').textContent.includes('Not sent: 7')`, 3000);
      assert.doesNotMatch(await row2(page, iris), /exchange is over/);

      // untouched (the remembered entry), one letter typed and taken back, focus away: another window moves the turn, the box
      // shuts, and no note follows
      await typeInto(page, boxOf(jonas), '1D4+DB');
      p = await until(page, 'p.fight.dmg === null && p.saved === "Saved" && p.pending === 0');
      await tap(page, `[data-fmelee="${c2}|fightBack"]`);
      await until(page, 'p.fight.melee && !p.fight.melee.rolling');
      await tap(page, `[data-fmlvl="${c2}|attack|fail"]`);
      p = await until(page, `p.fight.melee === null && p.fight.dmg && p.fight.dmg.entry === "1D4+DB" && p.saved === "Saved" && p.pending === 0`);
      await tap(page, boxOf(jonas));
      await page.type('9');
      await page.key('Backspace');
      assert.strictEqual(await valueOf(page, jonas), '1D4+DB');
      await away();
      const hpJonas = named(p, 'Jonas Finch').hp;
      const notes = await text(page, '#notices');
      await fromOther(run, [{ type: 'fightNext', fight: p.fight.id, from: p.fight.turn, round: p.fight.round }]);
      p = await until(page, `p.fight.rows.find((r) => r.id === p.fight.turn).name === "Mabel Quill" && p.fight.dmg === null && p.saved === "Saved" && p.pending === 0`);
      await page.waitFor(`document.querySelector(${q(boxOf(jonas))}).value === ''`, 3000);
      assert.doesNotMatch(await row2(page, jonas), /exchange is over/);
      assert.strictEqual(await text(page, '#notices'), notes, 'no note, and none that says Esc');
      assert.strictEqual(named(p, 'Jonas Finch').hp, hpJonas);
    });
  });
});


describe('CoC firearms on the GM page (step 6b Task 19), by real input', { skip: browserSkip() }, () => {
  // the server's d10s in a fixed cycle
  const seq = (...v) => { let i = 0; return () => v[i++ % v.length]; };
  const re = (t) => new RegExp(t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));

  for (const [w, h] of SIZES) {
    it(`${w}: Shoot on the Cultist's row, long range, point blank, roll: the level against Hard is shown with both tens dice`, async () => {
      // the d10s 1, 4, 2: tens 10 and 40, units 2: a d100 of 12 with a bonus die
      const run = await start('coc', { randomInt: seq(1, 4, 2) });
      await withPage({ width: w, height: h }, async (page) => {
        let p = await netLoft(page, run);
        // Iris acting (a PC: the player rolls): Shoot on every other live row, none on hers; her aim beside
        assert.deepStrictEqual(p.fight.rows.filter((r) => r.shoot).map((r) => r.name), ['Dock Cultist 1', 'Dock Cultist 2', 'Jonas Finch', 'Mabel Quill']);
        assert.deepStrictEqual([named(p, 'Iris Calder').shoot, named(p, 'Iris Calder').aimButton], [false, true]);
        sane(p, `${w} Shoot on the rows`);
        await shot(page, `t19-${w}-rows`);

        await tap(page, '#fNext');
        p = await until(page, 'p.fight.rows.find((r) => r.id === p.fight.turn).name === "Dock Cultist 1" && p.saved === "Saved" && p.pending === 0');
        assert.deepStrictEqual(named(p, 'Dock Cultist 1').guns, ['Flintlock pistol']);
        assert.deepStrictEqual(p.fight.rows.filter((r) => r.shoot).map((r) => r.name), ['Iris Calder', 'Dock Cultist 2', 'Jonas Finch', 'Mabel Quill']);
        sane(p, `${w} Shoot on the rows, a cultist acting`);
        const c1 = named(p, 'Dock Cultist 1').id;
        const c2 = named(p, 'Dock Cultist 2').id;
        await tap(page, `[data-fshoot="${c2}"]`);
        p = await until(page, `p.fight.shot && p.fight.shot.target === ${q(c2)}`);
        // the flintlock's malfunction number is in its box, from the weapon line
        assert.deepStrictEqual([p.fight.shot.shooter, p.fight.shot.gun, p.fight.shot.mal, p.fight.shot.chips], [c1, 0, '95', []]);
        await tap(page, `[data-fshr="${c2}|long"]`);
        await tap(page, `[data-fshc="${c2}|pointBlank"]`);
        p = await until(page, 'p.fight.shot && p.fight.shot.chips.join() === "long,pointBlank"');
        assert.match(await row2(page, c2), /Dock Cultist 1 shoots, Flintlock pistol, Firearms 30:/);
        assert.match(await row2(page, c2), /Hard, \+1 bonus die/);
        // the strip wraps rather than clip: nothing past its right edge, ✕ in view
        assert.strictEqual(await page.evaluate(`(() => { const l = document.querySelector('li[data-row2=${q(c2)}]'); return l.scrollWidth > l.clientWidth + 1; })()`), false, 'line 2 clipped');
        assert.strictEqual(await page.evaluate(`(() => { const b = document.querySelector('[data-fshx=${q(c2)}]').getBoundingClientRect(); const l = document.querySelector('li[data-row2=${q(c2)}]').getBoundingClientRect(); return b.left >= l.left && b.right <= l.right; })()`), true, '✕ in view');
        // the strip's chips grouped under short headings; Build 1 decides the size: one note, no size chips
        assert.match(await row2(page, c2), /range:regularlongvery longtarget:size \(Build 1\)pronecoverfastshooter:aimedproneloadingpoint blankinto melee2-3 shots/);
        assert.strictEqual(await page.evaluate(`Boolean(document.querySelector('[data-fshc=${q(`${c2}|large`)}]'))`), false);
        const lines = await page.evaluate(`(() => { const x = document.querySelector('li[data-row2=${q(c2)}] .sx'); const tops = []; for (const e of x.querySelectorAll('button, input, .mnote, .mres, .sxh, :scope > span:not(.sxg):not(.mlv)')) { const t = Math.round(e.getBoundingClientRect().top); if (!tops.some((v) => Math.abs(v - t) < 6)) tops.push(t); } return tops.length; })()`);
        // Task 38 changed this on purpose: the order is narrower (893 px on the Hollow Quay fight, the run list open at
        // 1449), so the strip has less room and may take a third line; it still wraps, never clips
        assert.ok(lines <= 3, `${w}: the strip takes ${lines} lines`);
        sane(p, `${w} the strip open`);
        await shot(page, `t19-${w}-strip`);

        await tap(page, `[data-fshroll="${c2}"]`);
        p = await until(page, 'p.fight.shot && p.fight.shot.last && !p.fight.shot.rolling && p.fight.dmg && p.saved === "Saved" && p.pending === 0');
        const want = 'Dock Cultist 1 shoots Dock Cultist 2 (long range, point blank), +1 bonus die: Firearms 30 at Hard (15): rolled 12 (tens 10, 40): Hard: a hit.';
        assert.deepStrictEqual((await logOf(run)).slice(-1), [want]);
        assert.match(await row2(page, c2), re(want));
        // a shot is no melee defence; the flintlock's counter is on the shooter's row; the damage box has its dice, no DB
        assert.strictEqual(named(p, 'Dock Cultist 2').meleeDefences, 0);
        assert.deepStrictEqual(named(p, 'Dock Cultist 1').reload, [{ gun: 0, weapon: 'Flintlock pistol', left: 4, of: 4 }]);
        assert.strictEqual(await text(page, `[data-freload="${c1}|0"]`), 'Flintlock pistol: ready again in 4 rounds');
        assert.strictEqual(await attrOf(page, `[data-freload="${c1}|0"]`, 'title'), 'Tap: ready now');
        assert.deepStrictEqual([p.fight.dmg.on, p.fight.dmg.by, p.fight.dmg.entry, p.fight.dmg.mode], [c2, c1, '1D6+1', 'none']);
        sane(p, `${w} after the shot`);
        await shot(page, `t19-${w}-shot`);
        // the counter, tapped: ready now, logged
        await tap(page, `[data-freload="${c1}|0"]`);
        p = await until(page, `!p.fight.rows.find((r) => r.id === ${q(c1)}).reload && p.saved === "Saved" && p.pending === 0`);
        assert.deepStrictEqual((await logOf(run)).slice(-1), ['Dock Cultist 1: ready.']);
      });
    });
  }

  it('a dive, a PC\'s shot tapped, the lost attacks on the diver\'s turn, a flintlock that never impales, and the aim', async () => {
    // every d100 a 05
    const run = await start('coc', { randomInt: seq(0, 5) });
    await withPage({ width: 1449, height: 762 }, async (page) => {
      let p = await netLoft(page, run);
      const iris = named(p, 'Iris Calder').id;
      const c2 = named(p, 'Dock Cultist 2').id;
      // Iris shoots; the cultist dives: its Dodge 20 rolled, 05, a pass: a penalty die on the shot
      await tap(page, `[data-fshoot="${c2}"]`);
      p = await until(page, 'p.fight.shot');
      await tap(page, `[data-fshdive="${c2}"]`);
      p = await until(page, `p.fight.shot && p.fight.shot.dive && p.fight.rows.find((r) => r.id === ${q(c2)}).lostAttack && p.saved === "Saved" && p.pending === 0`);
      assert.deepStrictEqual((await logOf(run)).slice(-1), ['Dock Cultist 2 dives for cover: Dodge rolled 5, Hard: a penalty die on the shot; loses its next 2 attacks.']);
      assert.strictEqual(named(p, 'Dock Cultist 2').meleeDefences, 0);
      // Iris's level is a tap: no Roll and no malfunction box for a PC; the dive taken once this turn, even reopened
      assert.strictEqual(await page.evaluate(`Boolean(document.querySelector('[data-fshroll=${q(c2)}]') || document.querySelector('[data-fshmal=${q(c2)}]'))`), false);
      await tap(page, `[data-fshoot="${c2}"]`);
      p = await until(page, '!p.fight.shot');
      await tap(page, `[data-fshoot="${c2}"]`);
      p = await until(page, 'p.fight.shot && p.fight.shot.dive');
      assert.strictEqual(await page.evaluate(`Boolean(document.querySelector('[data-fshdive=${q(c2)}]'))`), false, 'no second dive');
      // a status set in another window while the strip is open turns its Prone chip on
      await fromOther(run, [{ type: 'status', fight: p.fight.id, row: c2, add: 'Prone' }]);
      p = await until(page, 'p.fight.shot && p.fight.shot.chips.includes("proneTarget") && p.saved === "Saved" && p.pending === 0');
      await fromOther(run, [{ type: 'status', fight: p.fight.id, row: c2, remove: 'Prone' }]);
      p = await until(page, 'p.fight.shot && !p.fight.shot.chips.includes("proneTarget") && p.saved === "Saved" && p.pending === 0');
      await tap(page, `[data-fshlvl="${c2}|regular"]`);
      p = await until(page, 'p.fight.shot && p.fight.shot.last && p.saved === "Saved" && p.pending === 0');
      assert.deepStrictEqual((await logOf(run)).slice(-1), ['Iris Calder shoots Dock Cultist 2 (dived for cover), −1 penalty die: Regular needed: Regular: a hit.']);
      assert.strictEqual(p.fight.dmg.on, c2);
      sane(p, 'after the dive and the shot');

      // the aim: declared on her turn, then a move takes it, logged
      await tap(page, `[data-faim="${iris}"]`);
      p = await until(page, `p.fight.rows.find((r) => r.id === ${q(iris)}).aiming && p.saved === "Saved" && p.pending === 0`);
      assert.match(await row2(page, iris), /aiming/);
      await tap(page, `[data-faimoff="${iris}"]`);
      p = await until(page, `!p.fight.rows.find((r) => r.id === ${q(iris)}).aiming && p.saved === "Saved" && p.pending === 0`);
      assert.deepStrictEqual((await logOf(run)).slice(-1), ['Iris Calder: moves, the aim is lost.']);

      // Dock Cultist 1 shoots Iris: 05 against the flintlock's 30 is Extreme on its turn, but the flintlock never impales
      await tap(page, '#fNext');
      p = await until(page, 'p.fight.rows.find((r) => r.id === p.fight.turn).name === "Dock Cultist 1" && p.saved === "Saved" && p.pending === 0');
      assert.match(await row2(page, c2), /dived for cover: loses its next 2 attacks/);
      await tap(page, `[data-fshoot="${iris}"]`);
      p = await until(page, 'p.fight.shot');
      await tap(page, `[data-fshroll="${iris}"]`);
      p = await until(page, `p.fight.shot && p.fight.shot.last && p.fight.dmg && p.fight.dmg.on === ${q(iris)} && p.saved === "Saved" && p.pending === 0`);
      assert.match((await logOf(run)).slice(-1)[0], /rolled 5: Extreme: a hit\.$/);
      assert.deepStrictEqual([p.fight.dmg.offer, p.fight.dmg.impale, p.fight.dmg.entry], [true, false, '1D6+1']);
      assert.strictEqual(await attrOf(page, `[data-fdmgimp="${iris}"]`, 'disabled'), '', 'the impaling toggle cannot be turned on');
      assert.strictEqual(await attrOf(page, `[data-fdmgimp="${iris}"]`, 'title'), 'This weapon never impales');
      sane(p, 'the flintlock\'s Extreme');

      // the diver's next turn: its lost attacks shown on it; gone when the turn ends
      await tap(page, '#fNext');
      p = await until(page, 'p.fight.rows.find((r) => r.id === p.fight.turn).name === "Dock Cultist 2" && p.saved === "Saved" && p.pending === 0');
      assert.deepStrictEqual(named(p, 'Dock Cultist 2').lostAttack, { attacks: 2, on: true });
      assert.match(await row2(page, c2), /loses all 2 attacks: dived for cover/);
      sane(p, 'the lost attacks on the diver\'s turn');
      await tap(page, '#fNext');
      p = await until(page, `p.fight.rows.find((r) => r.id === p.fight.turn).name === "Jonas Finch" && p.saved === "Saved" && p.pending === 0`);
      assert.strictEqual(named(p, 'Dock Cultist 2').lostAttack, null);
    });
  });
});


// The page says nothing in D&D's words (step 6b Task 22). Real input throughout; the probe only reads the DOM.
describe('CoC and GURPS pages speak their own system (step 6b Task 22), by real input', { skip: browserSkip() }, () => {
  const DND = /\bAC\b|initiative modifier|stat-fill|Long rest|milestone|temp HP|death save|Exhaustion|Concentrat|Bloodied/i;
  // what a reader sees and hears: the text, and every title, placeholder and label the markup carries
  const said = (page) => page.evaluate(`(() => {
    const out = [document.body.innerText];
    for (const e of document.querySelectorAll('[title],[placeholder],[aria-label],option,summary')) {
      for (const a of ['title', 'placeholder', 'aria-label']) if (e.getAttribute(a)) out.push(e.getAttribute(a));
      out.push(e.textContent);
    }
    return out.join('\\n');
  })()`);
  const noDnd = async (page, where) => {
    const t = await said(page);
    const m = DND.exec(t);
    assert.ok(!m, `${where}: "${m && m[0]}" in ${m && t.slice(Math.max(0, m.index - 60), m.index + 60)}`);
  };
  // one run sheet, Task 4: the old page's prep notes fold, PCs table (A 2.1: no PC figures in view), rail and beat folds
  // are gone; the run sheet, a scene's details and End of night (no advancement box: A 2.7b) are read instead
  for (const [which, at] of [['coc', 0], ['gurps', 1]]) {
    it(`${which === 'gurps' ? 'GURPS' : 'CoC'}: the run sheet, a scene's details, a fight, the panel, the end of the night and the players' screen hold no D&D word`, async () => {
      for (const [width, height] of SIZES) {
        const run = await start(which);
        await withPage({ width, height }, async (page) => {
          await openRunSheet(page, run);
          await noDnd(page, `${which} ${width} the run sheet`);
          // each panel, opened by a real click, then the pattern over the page
          await selectScene(page, run.model.beats[at].key);
          await noDnd(page, `${which} ${width} the scene's details`);
          await tap(page, '#endBtn');
          await page.waitFor('document.querySelector("#endPanel") && !document.querySelector("#endPanel").hidden', 3000);
          await noDnd(page, `${which} ${width} End of night`);
          assert.ok(/Where they are/.test(await text(page, '#endPanel')), `${which}: the End of night panel is open`);
          await tap(page, '#eClose');
          let p = await fightOn(page, run, at);
          sane(p, `${which} ${width} words`);
          const first = p.fight.rows[0];
          await peek(page, p, first.name);
          await noDnd(page, `${which} ${width} the fight and its panel`);
          await page.goto(`${run.base}/players?probe=1`);
          // the fight's order is drawn inside #screen: "Not connected" (a failed view) is body text too, and says nothing
          await page.waitFor('document.querySelectorAll("#screen section.ord .row").length > 1', 5000);
          await noDnd(page, `${which} ${width} the players' screen`);
        });
      }
    });
  }
});
