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
  bouncers, focusIs, shot, SIZES, start, until, settled, q, tap, typeInto, named, order, text, texts, attrOf, fightOn, peek, addNew, fromOther, box, logOf, sane, arrowStatus, blankRow,
} = require('./helpers/fight-systems-page');

describe('CoC and GURPS fights on the run sheet, by real input', { skip: browserSkip() }, () => {
  it('CoC: pressing Fight shows the order already sorted by DEX, a tie by the higher combat skill, PCs first only last', async () => {
    const run = await start('coc');
    await withPage({ width: 1449, height: 762 }, async (page) => {
      let p = await fightOn(page, run, 0);
      // sorted at Fight, no Sort press: DEX high to low, the rows with no DEX last
      assert.strictEqual(p.fight.started, false);
      assert.deepStrictEqual(order(p), ['Nurse Orla Penn', 'Iris Calder', 'Warden Hale', 'Brine Walker 1', 'Brine Walker 2', 'Tobias Reed', 'Jonas Finch', 'Mabel Quill']);
      // the Brine Walkers' DEX 48 (their figures made the fixture's own in the PRENTICE review)
      assert.deepStrictEqual(p.fight.rows.filter((r) => r.in).map((r) => r.ini), [60, 55, 50, 48, 48, 45, null, null]);
      // nothing of D&D's on the row: no Roll, no AC, no ½, no Res
      assert.strictEqual(await page.evaluate('Boolean(document.querySelector("#fRoll, [data-fac], [data-fhalf], [data-fres]"))'), false);
      // the walkers' DEX typed up to Hale's 50 in their panels, for a three-way tie
      for (const name of ['Brine Walker 1', 'Brine Walker 2']) {
        p = await peek(page, p, name);
        p = await typeInto(page, box(p, name, 'dex'), 50);
      }
      // the DEX tie goes by the higher combat skill once each row has one (typed in its panel), then Sort
      for (const [name, v] of [['Warden Hale', 45], ['Brine Walker 1', 60], ['Brine Walker 2', 55]]) {
        p = await peek(page, p, name);
        p = await typeInto(page, box(p, name, 'fighting'), v);
        assert.strictEqual(named(p, name).fighting, v);
      }
      await tap(page, '#fSort');
      p = await settled(page);
      assert.deepStrictEqual(order(p).slice(2, 5), ['Brine Walker 1', 'Brine Walker 2', 'Warden Hale']);
      // Jonas's DEX typed in his panel puts him in the tie at once; with no combat skill of his, the group goes PCs first
      p = await peek(page, p, 'Jonas Finch');
      p = await typeInto(page, box(p, 'Jonas Finch', 'dex'), 50);
      assert.deepStrictEqual(order(p).slice(2, 6), ['Jonas Finch', 'Brine Walker 1', 'Brine Walker 2', 'Warden Hale']);
      // given one equal to Hale's, he sorts by it, and PCs first decides only his tie with Hale
      p = await typeInto(page, box(p, 'Jonas Finch', 'fighting'), 45);
      await tap(page, '#fSort');
      p = await settled(page);
      assert.deepStrictEqual(order(p).slice(2, 6), ['Brine Walker 1', 'Brine Walker 2', 'Jonas Finch', 'Warden Hale']);
      sane(p, 'CoC order');
    });
  });

  it('a blank row given only HP drops its tag and its panel warning (CoC typed, GURPS worked out from ST)', async () => {
    for (const [which, at, key, v, hp] of [['coc', 0, null, 11, 11], ['gurps', 1, 'st', 12, 12]]) {
      const run = await start(which);
      await withPage({ width: 1449, height: 762 }, async (page) => {
        let p = await fightOn(page, run, at);
        p = await addNew(page, 'Bouncer');
        const id = named(p, 'Bouncer').id;
        const tag = `li[data-frow="${id}"] .tag`;
        assert.strictEqual(await text(page, tag), 'no numbers', which);
        p = await peek(page, p, 'Bouncer');
        assert.strictEqual(await text(page, '#acting .warn'), 'Bouncer: no numbers yet: type them here', which);
        if (key) p = await typeInto(page, box(p, 'Bouncer', key), v);
        else p = await typeInto(page, `[data-fmax="${id}"]`, v);
        assert.deepStrictEqual([named(p, 'Bouncer').hp, named(p, 'Bouncer').max], [hp, hp], which);
        assert.strictEqual(await text(page, tag), null, `${which}: no tag`);
        assert.strictEqual(await text(page, '#acting .warn'), null, `${which}: no panel warning`);
        if (key) {
          // a worked-out figure says what it came from, on the row and in the panel
          assert.strictEqual(await attrOf(page, `li[data-frow="${id}"] .hpv`, 'title'), 'Max HP 12 (from ST)');
          assert.ok((await texts(page, '#acting .nums > span')).includes('HP 12/12 (from ST)'));
        }
      });
    }
  });

  // D3d (coordinator's ruling, fix round 1): a noted row with no block is complete once it has HP; D&D keeps its line
  it('a noted row with no stat block, given HP, raises no panel warning (CoC Pell Ashby, GURPS Ned Pike)', async () => {
    for (const [which, at, name] of [['coc', 0, 'Pell Ashby'], ['gurps', 1, 'Ned Pike']]) {
      const run = await start(which);
      await withPage({ width: 1449, height: 762 }, async (page) => {
        let p = await fightOn(page, run, at);
        await tap(page, '#fAddName');
        await page.type(name);
        await page.waitFor('document.querySelector("[data-faddpick]")');
        await tap(page, '[data-faddpick]');
        p = await until(page, `p.fight.rows.some((r) => r.name === ${q(name)} && r.note) && p.saved === "Saved" && p.pending === 0`);
        const id = named(p, name).id;
        p = await peek(page, p, name);
        assert.ok(await text(page, '#acting .warn'), `${which}: a warning while it has no numbers`);
        assert.strictEqual(await page.evaluate('Boolean(document.querySelector("#acting .stats"))'), false, `${which}: no block`);
        p = await typeInto(page, `[data-fmax="${id}"]`, 10);
        assert.deepStrictEqual([named(p, name).hp, named(p, name).max], [10, 10], which);
        assert.strictEqual(await text(page, '#acting .warn'), null, `${which}: no panel warning once it has HP`);
        assert.strictEqual(await text(page, `li[data-frow="${id}"] .tag`), null, `${which}: no tag`);
      });
    }
  });

  // The GM's fight (2026-12-06): figures typed into Operative 1, +1, then +1 on Operative 2 made a 3 with no stats; and a
  // row added by mistake could only go Out. A copy takes the clicked row's figures now; the × takes a row out whole.
  it('GURPS: +1 copies the figures typed on the row, +1 on the copy too; × (two clicks) removes a row and its number is free again', async () => {
    const run = await start('gurps');
    await withPage({ width: 1449, height: 762 }, async (page) => {
      let p = await fightOn(page, run, 1);
      const name = 'Ned Pike';
      await tap(page, '#fAddName');
      await page.type(name);
      await page.waitFor('document.querySelector("[data-faddpick]")');
      await tap(page, '[data-faddpick]');
      p = await until(page, `p.fight.rows.some((r) => r.name === ${q(name)} && r.note) && p.saved === "Saved" && p.pending === 0`);
      const note = named(p, name).note;
      p = await peek(page, p, name);
      p = await typeInto(page, box(p, name, 'st'), 13);
      p = await typeInto(page, box(p, name, 'dodge'), 9);
      p = await typeInto(page, box(p, name, 'parry'), 11);
      const figs = (r) => [r.st, r.max, r.hp, r.dodge, r.parry];
      assert.deepStrictEqual(figs(named(p, name)), [13, 13, 13, 9, 11]);
      // hurt, then +1: the copy has the figures, at full HP
      p = await typeInto(page, `[data-fhp="${named(p, name).id}"]`, '-5');
      const ned = () => p.fight.rows.filter((r) => r.note === note);
      const plus = async (r, n) => {
        await tap(page, `[data-fmore="${r.id}"]`);
        p = await until(page, `p.fight.rows.filter((r) => r.note === ${q(note)}).length === ${n} && p.saved === "Saved" && p.pending === 0`);
      };
      await plus(ned()[0], 2);
      const two = ned().find((r) => r.copy === 2);
      assert.deepStrictEqual(figs(two), [13, 13, 13, 9, 11], `the copy's figures: ${q(two)}`);
      assert.deepStrictEqual(two.conds, []);
      // +1 on the copy: the third has them too
      await plus(two, 3);
      const three = ned().find((r) => r.copy === 3);
      assert.deepStrictEqual(figs(three), [13, 13, 13, 9, 11], `the third's figures: ${q(three)}`);
      // × on the third: armed by the first click, gone on the second; one line in the log
      const rm = `[data-fremove="${three.id}"]`;
      await tap(page, rm);
      await page.waitFor(`document.querySelector(${q(rm)}).classList.contains('arm')`);
      assert.ok(ned().some((r) => r.id === three.id), 'one click removes nothing');
      await tap(page, rm);
      p = await until(page, `!p.fight.rows.some((r) => r.id === ${q(three.id)}) && p.saved === "Saved" && p.pending === 0`);
      assert.deepStrictEqual(ned().map((r) => r.copy).sort(), [1, 2]);
      assert.strictEqual(await page.evaluate(`Boolean(document.querySelector('li[data-frow=${q(three.id)}]'))`), false, 'its row is gone');
      const st = await (await fetch(`${run.base}/api/state`)).json();
      assert.ok(st.state.events.some((e) => e.fight && /^Ned Pike 3 is taken out of the fight: added by mistake\.$/.test(e.text)), 'the log line');
      // no × on a PC
      assert.strictEqual(await page.evaluate(`Boolean(document.querySelector('[data-fremove=${q(named(p, 'Corin Ash').id)}]'))`), false);
      // a later +1 makes a 3 again
      await plus(ned().find((r) => r.copy === 2), 3);
      assert.deepStrictEqual(ned().map((r) => r.copy).sort(), [1, 2, 3]);
      assert.deepStrictEqual((await until(page, 'true')).errors, []);
    });
  });

  it('CoC: gun toggle re-places the row', async () => {
    const run = await start('coc');
    await withPage({ width: 1449, height: 762 }, async (page) => {
      let p = await fightOn(page, run, 0);
      const id = named(p, 'Tobias Reed').id;
      const gun = `[data-fgun="${id}"]`;
      assert.strictEqual(await attrOf(page, gun, 'title'), 'Firearm ready: +50 to DEX for the order');
      assert.strictEqual(order(p)[5], 'Tobias Reed');
      await tap(page, gun);
      p = await until(page, `p.fight.rows.find((r) => r.id === ${q(id)}).gun === true && p.saved === "Saved" && p.pending === 0`);
      assert.deepStrictEqual([order(p)[0], named(p, 'Tobias Reed').ini], ['Tobias Reed', 95]);
      assert.strictEqual(await attrOf(page, gun, 'aria-pressed'), 'true');
      await tap(page, gun);
      p = await until(page, `p.fight.rows.find((r) => r.id === ${q(id)}).gun === false && p.saved === "Saved" && p.pending === 0`);
      assert.deepStrictEqual([order(p)[5], named(p, 'Tobias Reed').ini], ['Tobias Reed', 45]);
    });
  });

  it('CoC: −8 into a 16 HP row stops at 8 and nothing is Out; HP never goes below 0; m-2 takes MP', async () => {
    const run = await start('coc');
    await withPage({ width: 1449, height: 762 }, async (page) => {
      let p = await fightOn(page, run, 0);
      p = await addNew(page, 'Cultist');
      const id = named(p, 'Cultist').id;
      p = await typeInto(page, `[data-fmax="${id}"]`, 16);
      const entry = `[data-fhp="${id}"]`;
      // Task 38 changed this on purpose: the placeholder is short (the row fits one line); the whole hint is the box's
      // title and its description, so hovering or a screen reader still finds m-2 and s-5
      assert.strictEqual(await attrOf(page, entry, 'placeholder'), '-7 / +3\u2026');
      assert.strictEqual(await attrOf(page, entry, 'title'), 'Damage -7, healing +3, MP m-2, SAN s-5');
      assert.strictEqual(await attrOf(page, entry, 'aria-description'), 'Damage -7, healing +3, MP m-2, SAN s-5');
      p = await typeInto(page, entry, '-8');
      // Task 18 changed this on purpose: 8 on 16 HP is a Major Wound, so its box is ticked (shown as its status) and a
      // card offers the CON roll; -20 is over max HP, so a card offers Out, and nothing is Out until the GM taps it
      assert.deepStrictEqual([named(p, 'Cultist').hp, named(p, 'Cultist').out, named(p, 'Cultist').conds], [8, false, ['Major wound']]);
      p = await typeInto(page, entry, '-20');
      assert.deepStrictEqual([named(p, 'Cultist').hp, named(p, 'Cultist').out, named(p, 'Cultist').conds], [0, false, ['Major wound']]);
      assert.ok(p.fight.rows.every((r) => !r.out), 'nobody is Out');
      // the pools' letters: Hale's MP 12 less 2, shown on his row
      const hale = named(p, 'Warden Hale').id;
      p = await typeInto(page, `[data-fhp="${hale}"]`, 'm-2');
      assert.strictEqual(named(p, 'Warden Hale').mp, 10);
      // Task 38 fix round changed this on purpose (Ant's pick): Hale has no spells, so no MP on his row, and SAN shows on
      // PCs' and allies' rows only; both stay in his panel
      assert.strictEqual(await text(page, `li[data-frow="${hale}"] .pools`), null);
    });
  });

  // Task 38 fix round (Ant's pick, 2026-11-24): on a CoC row SAN shows for PCs and allies only, MP only for a character
  // with spells, whatever its side; the panel keeps both for everyone. Real input, at the three widths.
  for (const [w, h] of SIZES) {
    it(`CoC at ${w}: MP on a caster's row only, SAN on a PC's or an ally's only; the panel keeps both`, async () => {
      const run = await start('coc', {}, (vault) => {
        const add = (rel, from, to) => { const f = path.join(vault, rel); const t = fs.readFileSync(f, 'utf8'); fs.writeFileSync(f, t.replace(from, to)); };
        add('Characters/NPCs/Warden Hale.md', '**Combat**', '**Spells:** Contact Deep One\n\n**Combat**');
        add('Characters/PCs/Iris Calder.md', '## Skills', '## Arcane Tomes & Spells\n\n- Spells: Shrivelling\n\n## Skills');
      });
      await withPage({ width: w, height: h }, async (page) => {
        let p = await fightOn(page, run, 0);
        const pools = (name) => text(page, `li[data-frow="${named(p, name).id}"] .pools`);
        // a foe with spells: MP, no SAN; a foe without: neither
        assert.strictEqual(named(p, 'Warden Hale').side, 'foe');
        assert.strictEqual(await pools('Warden Hale'), 'MP 12');
        assert.strictEqual(await pools('Brine Walker 1'), null);
        // a PC with spells: both; a PC without: SAN only
        assert.strictEqual(await pools('Iris Calder'), 'MP 13 · SAN 62');
        assert.strictEqual(await pools('Jonas Finch'), 'SAN 60');
        sane(p, `${w} the pools`);
        // made an ally by a tap on its panel: SAN shows (no spells: still no MP)
        p = await peek(page, p, 'Tobias Reed');
        const reed = named(p, 'Tobias Reed').id;
        assert.strictEqual(await pools('Tobias Reed'), null);
        await tap(page, `#acting [data-fside="ally"][data-fsiderow="${reed}"]`);
        p = await until(page, `p.fight.rows.find((r) => r.id === ${q(reed)}).side === "ally" && p.saved === "Saved" && p.pending === 0`);
        assert.strictEqual(await pools('Tobias Reed'), 'SAN 45');
        // the panel keeps MP and SAN for a foe with neither on its row
        p = await peek(page, p, 'Brine Walker 1');
        assert.ok(await page.evaluate('Boolean(document.querySelector("#acting [data-fs-mp]")) && Boolean(document.querySelector("#acting [data-fs-san]"))'), 'MP and SAN in the panel');
      });
    });
  }

  it('GURPS: Fight sorts by Speed, 5.25 shown as 5.25', async () => {
    const run = await start('gurps');
    await withPage({ width: 1449, height: 762 }, async (page) => {
      let p = await fightOn(page, run, 1);
      assert.strictEqual(p.fight.started, false);
      // Speed high to low; a tie by DX where the whole tie has it, PCs first only after that
      assert.deepStrictEqual(order(p), ['Rafe Kell', 'Tam Osier', 'Orrin Tate', 'Sela Drake', 'Mara Quint', 'Corin Ash', 'Lysa Venn']);
      const corin = named(p, 'Corin Ash').id;
      assert.strictEqual(await attrOf(page, `[data-fini="${corin}"]`, 'value'), '5.25');
      assert.strictEqual(await page.evaluate(`document.querySelector('[data-fini="${corin}"]').value`), '5.25');
      // Rafe's Speed is worked out: its tag is in the box's title
      assert.strictEqual(await attrOf(page, `[data-fini="${named(p, 'Rafe Kell').id}"]`, 'title'), 'Basic Speed 5.75 (from DX and HT)');
      // a Speed typed with two places is taken and placed; three places are not a number here
      const lysa = named(p, 'Lysa Venn').id;
      p = await typeInto(page, `[data-fini="${lysa}"]`, '6.25');
      assert.deepStrictEqual([order(p)[0], named(p, 'Lysa Venn').ini], ['Lysa Venn', 6.25]);
      // the 6.25 entry is placed and saved (Lysa first, the server's echo in) before the next one is typed
      await until(page, `p.fight.rows.filter((r) => r.in)[0].name === 'Lysa Venn' && p.saved === "Saved" && p.pending === 0`);
      await typeInto(page, `[data-fini="${lysa}"]`, '6.255', { settle: false });
      // the row's second line is written into the page when the box is marked; the probe is not rewritten for that, so the
      // wait reads the page itself (a probe wait here timed out with the line on screen and aria-invalid set)
      await page.waitFor(`(() => { const e = document.querySelector('li[data-row2=${q(lysa)}]'); return Boolean(e) && e.textContent.includes('Not a number'); })()`);
      p = await until(page, 'true');
      assert.strictEqual(named(p, 'Lysa Venn').ini, 6.25);
      // FP now/[max] on the row, the entry box GURPS's
      // #897 g changed this on purpose: the short placeholder, as CoC's (the whole hint is the title)
      assert.strictEqual(await attrOf(page, `[data-fhp="${corin}"]`, 'placeholder'), '-7 / +3\u2026');
      // #897 f changed this on purpose: GURPS's box has a hint, as CoC's has (Task 38): its title and its description
      const gHint = 'Damage -7 (or 2d+1 cr, 9 imp vitals), healing +3, FP f-2';
      assert.deepStrictEqual([await attrOf(page, `[data-fhp="${corin}"]`, 'title'), await attrOf(page, `[data-fhp="${corin}"]`, 'aria-description')], [gHint, gHint]);
      assert.match(await text(page, `li[data-frow="${corin}"] .fpv`), /^FP 11\//);
      assert.strictEqual(await attrOf(page, `[data-ffpmax="${corin}"]`, 'value'), '11');
    });
  });

  it('GURPS: Kev to −65 shows the Reeling and 0-or-less chips on the row (no −N×HP chip), and the whole track with −5×HP passed in the panel', async () => {
    const run = await start('gurps');
    await withPage({ width: 1449, height: 762 }, async (page) => {
      let p = await fightOn(page, run, 1);
      p = await addNew(page, 'Kev');
      p = await peek(page, p, 'Kev');
      p = await typeInto(page, box(p, 'Kev', 'st'), 12);
      p = await typeInto(page, box(p, 'Kev', 'ht'), 11);
      const id = named(p, 'Kev').id;
      // FP worked out from HT, said in the FP read-out's title
      assert.deepStrictEqual([named(p, 'Kev').fp, named(p, 'Kev').fpMax], [11, 11]);
      assert.strictEqual(await attrOf(page, `li[data-frow="${id}"] .fpv`, 'title'), 'Max FP 11 (from HT)');
      // words in a panel box are refused: the box is marked, the row says so, DX stays blank
      await typeInto(page, box(p, 'Kev', 'dx'), 'twelve', { settle: false });
      const line2 = `li[data-row2="${id}"] .badnum[title="DX"]`;
      await page.waitFor(`document.querySelector(${q(line2)})`);
      assert.strictEqual(await text(page, line2), 'Not a number: kept as typed');
      assert.strictEqual(await attrOf(page, box(p, 'Kev', 'dx'), 'aria-invalid'), 'true');
      p = await settled(page);
      assert.strictEqual(named(p, 'Kev').dx, null);
      await page.key('Escape');
      await page.waitFor(`!document.querySelector(${q(line2)})`);
      p = await typeInto(page, `[data-fhp="${id}"]`, '-77');
      assert.deepStrictEqual([named(p, 'Kev').hp, named(p, 'Kev').max, named(p, 'Kev').out], [-65, 12, false]);
      assert.deepStrictEqual(named(p, 'Kev').marks, ['Reeling', '0 or less']);
      // the row's chips, shown or moved to its second line: the two marks, no minus-HP line. Task 13 changed this on
      // purpose: the hit's shock and its card (−5×HP: dead) are on the row's strip too
      const chips = await texts(page, `li[data-frow="${id}"] .chips > .chip`);
      assert.deepStrictEqual(chips, ['Reeling', '0 or less', 'Shock \u22124', 'card waiting']);
      // each as its icon (#922): a drawing, the name in its title, Shock's figure after it, nothing visible as words
      const icons = await page.evaluate(`Array.from(document.querySelectorAll('li[data-frow="${id}"] .chips > .chip')).map((c) => [c.classList.contains('ic'), Boolean(c.querySelector('svg')), c.title, c.dataset.v || '', getComputedStyle(c.querySelector('.sr')).width])`);
      assert.deepStrictEqual(icons, [[true, true, 'Reeling', '', '1px'], [true, true, '0 or less', '', '1px'], [true, true, 'Shock \u22124', '\u22124', '1px'], [true, true, 'card waiting', '', '1px']]);
      // Shock's figure is drawn after its icon and never read again (its hidden name says it): empty spoken text (#938 review)
      assert.strictEqual(await page.evaluate(`getComputedStyle(document.querySelector('li[data-frow="${id}"] .chips > .chip[data-v]'), '::after').content`), '"\u22124" / ""');
      assert.strictEqual(await page.evaluate(`document.querySelector('li[data-frow="${id}"]').textContent.includes('×HP')`), false);
      // the panel (still Kev's) and its track: every mark, all passed, −5×HP the deepest
      assert.strictEqual(p.fight.actingName, 'Kev');
      assert.deepStrictEqual(await texts(page, '#acting .mtrack li'), ['Reeling', '0 or less', '−1×HP', '−2×HP', '−3×HP', '−4×HP', '−5×HP']);
      assert.deepStrictEqual(await texts(page, '#acting .mtrack li.lit'), ['Reeling', '0 or less', '−1×HP', '−2×HP', '−3×HP', '−4×HP', '−5×HP']);
      assert.deepStrictEqual(await texts(page, '#acting .mtrack li.deep'), ['−5×HP']);
      await shot(page, 'gurps-kev');
    });
  });

  // Task 36 changed GURPS's on purpose: the quick figures first (Ant, 2026-11-24: "the NPC speed is 5.0, main combat
  // skill is 12, his dodge is 8 and parry is 9, his HP is 10")
  for (const [which, at, name, want] of [
    ['gurps', 1, 'Mara Quint', ['Speed', 'Skill', 'Dodge', 'Parry', 'Block', 'HP', 'ST', 'HT', 'DX', 'DR']],
    // Task 36 changed this on purpose: the quick figures first, as GURPS's (Ant, 2026-11-24: "the NPC speed is 5.0, main
    // combat skill is 12, his dodge is 8 and parry is 9, his HP is 10"): DEX, Fighting, Dodge and HP, then the rest
    ['coc', 0, 'Warden Hale', ['DEX', 'Fighting', 'Dodge', 'HP', 'Firearms', 'MP', 'SAN', 'DB', 'Armour', 'Build', 'Attacks']],
  ]) {
    it(`${which === 'gurps' ? 'GURPS' : 'CoC'}: the panel's boxes are ${want.join(', ')}, in that order, and Tab walks them`, async () => {
      const run = await start(which);
      await withPage({ width: 1449, height: 762 }, async (page) => {
        let p = await fightOn(page, run, at);
        p = await peek(page, p, name);
        assert.deepStrictEqual(await texts(page, '#acting .pb .lab'), want);
        const keys = await page.evaluate('Array.from(document.querySelectorAll("#acting .pbox"), (b) => Array.from(b.attributes).find((a) => a.name.startsWith("data-fs-")).name)');
        await tap(page, `#acting [${keys[0]}]`);
        const walked = [];
        for (let i = 0; i < keys.length; i++) {
          walked.push(await page.evaluate('(() => { const a = document.activeElement; const x = a && Array.from(a.attributes).find((n) => n.name.startsWith("data-fs-")); return x ? x.name : null; })()'));
          await page.key('Tab');
          await settled(page);
        }
        assert.deepStrictEqual(walked, keys);
      });
    });
  }

  for (const [which, at] of [['coc', 0], ['gurps', 1]]) {
    it(`${which === 'gurps' ? 'GURPS' : 'CoC'}: no row is clipped and the page never scrolls sideways at 1449, 1280 and 1100`, async () => {
      for (const [width, height] of SIZES) {
        const run = await start(which);
        await withPage({ width, height }, async (page) => {
          let p = await fightOn(page, run, at);
          const first = p.fight.rows[0];
          const sel = `[data-fstatus="${first.id}"]`;
          // the status list is the system's (rules.statuses), with no Exhaustion or Concentrating
          const opts = await page.evaluate(`Array.from(document.querySelector(${q(sel)}).querySelectorAll('option'), (o) => o.textContent)`);
          assert.deepStrictEqual(opts, ['+ status', ...run.model.rules.statuses, 'other…'], `${which} ${width}`);
          assert.ok(!opts.some((o) => /Exhaustion|Concentrating/.test(o)), `${which}: no D&D statuses`);
          // the system's first status on the first row, and (GURPS) a hit that lights Reeling and 0 or less; from
          // another window, as the 6a layout tests do: a closed status list takes no real key input on macOS headless
          // (letters are blocked on it by design, and ArrowDown opens the native menu), see the fix-round report
          const status = run.model.rules.statuses[0];
          await fromOther(run, [{ type: 'status', fight: p.fight.id, row: first.id, add: status },
            ...(which === 'gurps' ? [{ type: 'hp', fight: p.fight.id, row: first.id, entry: '-30' }] : [])]);
          p = await until(page, `p.fight.rows[0].conds.includes(${q(status)}) && p.saved === "Saved" && p.pending === 0`);
          if (which === 'gurps') assert.deepStrictEqual(p.fight.rows[0].marks, ['Reeling', '0 or less']);
          const chips = await texts(page, `li[data-frow="${first.id}"] .chips > .chip, li[data-row2="${first.id}"] .chip`);
          assert.ok(chips.some((c) => c.startsWith(status)), `${which} ${width}: the ${status} chip (${chips})`);
          assert.ok(p.layout.rows.length >= 7, `${which} ${width}: ${p.layout.rows.length} rows drawn`);
          sane(p, `${which} ${width}`);
          await shot(page, `${which}-${width}`);
          if (width === 1449) for (const r of p.layout.rows) assert.ok(r.h <= 40, `${which} 1449: ${r.name} is one line (${r.h} px)`);
        });
      }
    });
  }

  // #867: arrows on a closed status list add nothing, Enter adds the one shown (the D&D walk is in the layout tests)
  for (const [which, at] of [['coc', 0], ['gurps', 1]]) {
    it(`${which === 'gurps' ? 'GURPS' : 'CoC'}: arrows on a closed status list add nothing; Enter adds the one shown`, async () => {
      const run = await start(which);
      await withPage({ width: 1449, height: 762 }, async (page) => {
        const p = await fightOn(page, run, at);
        const first = p.fight.rows[0];
        await arrowStatus(page, `[data-fstatus="${first.id}"]`, async () => (await until(page, 'true')).fight.rows.find((r) => r.id === first.id).conds);
        assert.deepStrictEqual((await until(page, 'true')).errors, []);
      });
    });
  }

  // Task 10: the Tower Stair holds a caster NPC with a reserve (Ilse), a reserve with no caster (Bram), Magery 0 (Dova),
  // a caster PC with a reserve and spells (Lysa) and a PC whose Spells table is empty (Orrin)
  it('GURPS: a caster\'s row shows ✦FP and +4 on one line at 1449, 1280 and 1100', async () => {
    for (const [width, height] of SIZES) {
      const run = await start('gurps');
      await withPage({ width, height }, async (page) => {
        const p = await fightOn(page, run, 2);
        const fpv = (name) => text(page, `li[data-frow="${named(p, name).id}"] .fpv`);
        const ph = (name) => attrOf(page, `[data-fhp="${named(p, name).id}"]`, 'placeholder');
        assert.strictEqual(await fpv('Ilse Verrin'), '\u2726FP 10/ +4', `${width}`);
        assert.strictEqual(await ph('Ilse Verrin'), '\u2726 f-3');
        assert.strictEqual(await fpv('Lysa Venn'), '\u2726FP 10/ +6');
        // the max FP box holds the figure: the readout's text alone leaves it out
        const maxBox = (name) => page.evaluate(`document.querySelector('[data-ffpmax="${named(p, name).id}"]').value`);
        assert.strictEqual(await maxBox('Ilse Verrin'), '10');
        assert.strictEqual(await maxBox('Lysa Venn'), '10');
        assert.strictEqual(await maxBox('Bram Holt'), '11');
        assert.strictEqual(await ph('Lysa Venn'), '\u2726 f-3');
        assert.strictEqual(await fpv('Bram Holt'), 'FP 11/ +4', 'a reserve with no Magery: no ✦');
        const ilseRow = `li[data-frow="${named(p, 'Ilse Verrin').id}"]`;
        assert.strictEqual(await attrOf(page, `${ilseRow} .fpv`, 'title'), 'A caster: f-3 pays a spell from FP');
        assert.strictEqual(await attrOf(page, `${ilseRow} .fpv .er`, 'title'), 'Energy Reserve 4/4: e-3 spends it');
        // #897 g changed this on purpose: GURPS's short placeholder
        assert.strictEqual(await ph('Bram Holt'), '-7 / +3\u2026');
        for (const n of ['Dova Lang', 'Orrin Tate']) {
          assert.strictEqual(await fpv(n), `FP ${named(p, n).fpMax}/`, n);
          assert.strictEqual(await ph(n), '-7 / +3\u2026', n);
        }
        // the readout and its +4 share one line, inside a row of one line
        const id = named(p, 'Ilse Verrin').id;
        const box = await page.evaluate(`(() => { const s = document.querySelector('li[data-frow="${id}"] .fpv'); const e = s.querySelector('.er'); const a = s.getBoundingClientRect(); const b = e.getBoundingClientRect(); return { h: a.height, dTop: Math.abs(b.top - a.top), dBottom: Math.abs(b.bottom - a.bottom) }; })()`);
        assert.ok(box.h <= 24 && box.dTop <= 6 && box.dBottom <= 6, `${width}: ${JSON.stringify(box)}`);
        const row = p.layout.rows.find((r) => r.id === id);
        assert.ok(row && row.h <= 40, `${width}: Ilse's row is one line (${row && row.h} px)`);
        sane(p, `gurps magic ${width}`);
        await shot(page, `gurps-magic-${width}`);
      });
    }
  });

  it('GURPS: e-3 spends the reserve and f-3 FP, typed; e-3 on a row with no reserve is refused on its second line', async () => {
    const run = await start('gurps');
    await withPage({ width: 1449, height: 762 }, async (page) => {
      let p = await fightOn(page, run, 2);
      const ilse = named(p, 'Ilse Verrin').id;
      p = await typeInto(page, `[data-fhp="${ilse}"]`, 'e-3');
      assert.deepStrictEqual([named(p, 'Ilse Verrin').er, named(p, 'Ilse Verrin').fp], [1, 10]);
      assert.strictEqual(await text(page, `li[data-frow="${ilse}"] .fpv`), '\u2726FP 10/ +1');
      p = await typeInto(page, `[data-fhp="${ilse}"]`, 'f-3');
      assert.deepStrictEqual([named(p, 'Ilse Verrin').er, named(p, 'Ilse Verrin').fp], [1, 7]);
      p = await peek(page, p, 'Ilse Verrin');
      const reads = await texts(page, '#acting .nums > span');
      assert.ok(reads.includes('FP 7/10') && reads.includes('Energy Reserve 1/4'), reads.join(' | '));
      // the NPC's spells, as its block writes them
      assert.match(await text(page, '#acting .stats'), /Light-15; Create Fire-15; Sense Foes-15/);
      // Dova has no reserve: e-3 is refused, the words stay in the box with the reason, nothing changes
      const dova = named(p, 'Dova Lang').id;
      const before = named(p, 'Dova Lang');
      // the chip and the refusal agree on who has a reserve (Task 23b B4): Ilse shows one, Dova none
      assert.ok(await page.evaluate(`Boolean(document.querySelector('li[data-frow="${ilse}"] .fpv .er'))`), 'Ilse shows her reserve');
      assert.strictEqual(await page.evaluate(`Boolean(document.querySelector('li[data-frow="${dova}"] .fpv .er'))`), false, 'Dova shows none');
      await typeInto(page, `[data-fhp="${dova}"]`, 'e-3');
      const why = `li[data-row2="${dova}"] .refnum`;
      await page.waitFor(`document.querySelector(${q(why)})`);
      assert.strictEqual(await text(page, why), 'No Energy Reserve: f-N pays from FP');
      assert.strictEqual(await page.evaluate(`document.querySelector('[data-fhp="${dova}"]').value`), 'e-3');
      p = await settled(page);
      assert.deepStrictEqual([named(p, 'Dova Lang').fp, named(p, 'Dova Lang').er, named(p, 'Dova Lang').hp], [before.fp, before.er, before.hp]);
      assert.ok(!(await texts(page, `li[data-row2="${dova}"] .pendnum`)).length, 'not "Enter applies"');
      // a redraw keeps the refusal, the GM's own f-3 replaces it
      await fromOther(run, [{ type: 'hp', fight: p.fight.id, row: ilse, entry: '-1' }]);
      p = await until(page, `p.fight.rows.find((r) => r.id === ${q(ilse)}).hp === 8 && p.saved === "Saved" && p.pending === 0`);
      assert.strictEqual(await text(page, why), 'No Energy Reserve: f-N pays from FP');
      // Esc empties the box (and its reason); the GM types f-3 instead
      await tap(page, `[data-fhp="${dova}"]`);
      await page.key('Escape');
      await page.waitFor(`!document.querySelector(${q(why)})`);
      await page.type('f-3');
      await page.key('Enter');
      p = await until(page, `p.fight.rows.find((r) => r.id === ${q(dova)}).fp === ${before.fp - 3} && p.saved === "Saved" && p.pending === 0`);
      assert.strictEqual(await text(page, why), null);
    });
  });

  it('GURPS: the PC\'s spells fold opens with a held click and stays open through a redraw', async () => {
    const run = await start('gurps');
    await withPage({ width: 1449, height: 762 }, async (page) => {
      let p = await fightOn(page, run, 2);
      p = await peek(page, p, 'Orrin Tate');
      assert.strictEqual(await page.evaluate('Boolean(document.querySelector("#acting details.spells"))'), false, 'an empty Spells table: no fold');
      p = await peek(page, p, 'Lysa Venn');
      const fold = '#acting details[data-fspells]';
      assert.strictEqual(await text(page, `${fold} > summary`), "Spells (from Lysa's sheet)");
      assert.strictEqual(await page.evaluate(`document.querySelector(${q(fold)}).open`), false);
      await tap(page, `${fold} > summary`);
      await page.waitFor(`document.querySelector(${q(fold)}).open`);
      const cells = await texts(page, `${fold} td`);
      assert.ok(cells.includes('Create Fire') && cells.includes('Light'), cells.join(' | '));
      // another window's action redraws the panel: the fold stays open
      await fromOther(run, [{ type: 'hp', fight: p.fight.id, row: named(p, 'Lysa Venn').id, entry: 'e-2' }]);
      p = await until(page, `p.fight.rows.find((r) => r.name === 'Lysa Venn').er === 4 && p.saved === "Saved" && p.pending === 0`);
      assert.strictEqual(await page.evaluate(`document.querySelector(${q(fold)}).open`), true);
      const reads = await texts(page, '#acting .nums > span');
      assert.ok(reads.includes('Energy Reserve 4/6'), reads.join(' | '));
      await tap(page, `${fold} > summary`);
      await page.waitFor(`!document.querySelector(${q(fold)}).open`);
    });
  });

  // Task 34 (finding 10): opening the fold brings its spells into view, both edges where the panel holds it all, at every
  // width; a fold taller than the panel shows from its top
  for (const [width, height] of SIZES) {
    for (const [extra, fits] of [[3, true], [12, false]]) {
      it(`GURPS at ${width}: opening Lysa's spells fold (${extra + 2} spells) scrolls it into view, ${fits ? 'top and bottom' : 'from its top'}`, async () => {
        const run = await start('gurps', null, (vault) => {
          const f = path.join(vault, 'Characters/PCs/Lysa Venn.md');
          const more = Array.from({ length: extra }, (_, i) => `| Practice Charm ${i + 1} | Meta | 12 | 1 | — | |`).join('\n');
          fs.writeFileSync(f, fs.readFileSync(f, 'utf8').replace(/(\| Create Fire \| Fire \| 13 \| 1 \| 1 \| \|)/, `$1\n${more}`));
        });
        await withPage({ width, height: fits ? 1000 : height }, async (page) => {
          let p = await fightOn(page, run, 2);
          p = await peek(page, p, 'Lysa Venn');
          const fold = '#acting details[data-fspells]';
          const box = () => page.evaluate(`(() => { const d = document.querySelector(${q(fold)}).getBoundingClientRect(); const a = document.querySelector('#acting').getBoundingClientRect();
            const bar = document.querySelector('.top').getBoundingClientRect().bottom; return { top: d.top, bottom: d.bottom, h: innerHeight, bar, aTop: a.top, aBottom: a.bottom }; })()`);
          const shut = await box();
          await tap(page, `${fold} > summary`);
          await page.waitFor(`document.querySelector(${q(fold)}).open`);
          await page.sleep(400);
          const e = await box();
          const top = Math.max(e.bar, e.aTop) - 1;
          const bottom = Math.min(e.h, e.aBottom) + 1;
          if (fits) {
            // the one page's acting panel sits under the order, shorter than the old page's pane: the window is made tall
            // enough for the five spells to fit the panel (one run sheet, Task 4), so both edges are still asked. Not so tall
            // that they fit unscrolled: Fight here spends the scene's PC plan, so no 'on no panel' strip sits above the fight
            // any more, and at 1100 the fold opened in view without a scroll
            assert.ok(e.bottom - e.top <= bottom - top, `${width}: the fold fits the panel ${JSON.stringify(e)}`);
            assert.ok(shut.top + (e.bottom - e.top) > bottom, `${width}: the fold would open below the panel's edge ${JSON.stringify(shut)}`);
            assert.ok(e.top >= top && e.bottom <= bottom, `${width}: the fold in view ${JSON.stringify(e)}`);
          } else assert.ok(e.top >= top && e.top <= top + 40, `${width}: the fold from its top ${JSON.stringify(e)}`);
          assert.ok((await texts(page, `${fold} td`)).includes(`Practice Charm ${extra}`));
          await shot(page, `gurps-spells-fold-${extra}-${width}`);
          p = await settled(page);
          sane(p, `spells ${width}`);
        });
      });
    }
  }

  it('GURPS: f-3 on a row added mid-fight with no FP is refused on its second line, then taken once HT is typed', async () => {
    const run = await start('gurps');
    await withPage({ width: 1449, height: 762 }, async (page) => {
      let p = await fightOn(page, run, 2);
      p = await addNew(page, 'Hob');
      const id = named(p, 'Hob').id;
      // HP only, so the entry box shows and FP stays blank
      p = await typeInto(page, `[data-fmax="${id}"]`, 10);
      assert.deepStrictEqual([named(p, 'Hob').hp, named(p, 'Hob').fp], [10, null]);
      await typeInto(page, `[data-fhp="${id}"]`, 'f-3');
      const why = `li[data-row2="${id}"] .refnum`;
      await page.waitFor(`document.querySelector(${q(why)})`);
      assert.strictEqual(await text(page, why), 'No FP on this row: type its max FP or HT');
      assert.strictEqual(await page.evaluate(`document.querySelector('[data-fhp="${id}"]').value`), 'f-3');
      p = await settled(page);
      assert.deepStrictEqual([named(p, 'Hob').hp, named(p, 'Hob').fp], [10, null]);
      // e-3 on the same row gives the reserve's reason instead
      await page.key('Escape');
      await page.type('e-3');
      await page.key('Enter');
      await page.waitFor(`(document.querySelector(${q(why)}) || {}).textContent === 'No Energy Reserve: f-N pays from FP'`);
      // HT typed works FP out; the GM's f-3 then pays
      await page.key('Escape');
      p = await peek(page, p, 'Hob');
      p = await typeInto(page, box(p, 'Hob', 'ht'), 11);
      assert.strictEqual(named(p, 'Hob').fp, 11);
      p = await typeInto(page, `[data-fhp="${id}"]`, 'f-3');
      assert.strictEqual(named(p, 'Hob').fp, 8);
      assert.strictEqual(await text(page, why), null);
    });
  });
  // Task 12: a hit typed as damage, type and place; Vex Harrow (Tower Stair) has DR 1 and 13 HP
  for (const [width] of SIZES) {
    it(`GURPS: 9 imp vitals Enter on a DR 1 foe takes 24 and shows the working at ${width}, a pending entry beside it`, async () => {
      const run = await start('gurps');
      await withPage({ width, height: 762 }, async (page) => {
        let p = await fightOn(page, run, 2);
        const vex = named(p, 'Vex Harrow').id;
        p = await typeInto(page, `[data-fhp="${vex}"]`, '9 imp vitals');
        p = await until(page, `p.fight.rows.find((r) => r.id === ${q(vex)}).hp === -11`);
        const line = `li[data-row2="${vex}"] .hitline`;
        await page.waitFor(`document.querySelector(${q(line)})`);
        assert.strictEqual(await text(page, line), '9 imp − DR 1 = 8 × 3 = 24');
        assert.strictEqual(await attrOf(page, line, 'title'), '9 imp − DR 1 = 8 × 3 = 24');
        assert.deepStrictEqual(named(p, 'Vex Harrow').hit, { line: '9 imp − DR 1 = 8 × 3 = 24', injury: 24, location: 'vitals', side: null, type: 'imp' });
        // one line, inside the row's width
        const box = await page.evaluate(`(() => { const e = document.querySelector(${q(line)}); const r = e.getBoundingClientRect(); const li = e.closest('li').getBoundingClientRect(); return { h: r.height, right: r.right, liRight: li.right }; })()`);
        assert.ok(box.h <= 20 && box.right <= box.liRight + 1, JSON.stringify(box));
        // an entry typed after the hit, not applied: "Enter applies" shares the line with the working
        const h2 = () => page.evaluate(`document.querySelector('li[data-row2="${vex}"]').getBoundingClientRect().height`);
        const before = await h2();
        await typeInto(page, `[data-fhp="${vex}"]`, '-2', { enter: false, settle: false });
        await page.waitFor(`document.querySelector('li[data-row2="${vex}"] .pendnum')`);
        assert.strictEqual(await h2(), before, `${width}: the second line stays one line`);
        assert.strictEqual(await text(page, line), '9 imp \u2212 DR 1 = 8 \u00d7 3 = 24');
        p = await settled(page);
        sane(p, `hit ${width}`);
        await shot(page, `gurps-hit-${width}`);
      });
    });
  }

  // Task 11b: a die with no count is one die; the page sends it to the server, which rolls it
  it('GURPS: d6+2 cr torso Enter reaches the server and shows its working line', async () => {
    const run = await start('gurps');
    await withPage({ width: 1449, height: 762 }, async (page) => {
      let p = await fightOn(page, run, 2);
      const vex = named(p, 'Vex Harrow').id;
      const was = named(p, 'Vex Harrow').hp;
      p = await typeInto(page, `[data-fhp="${vex}"]`, 'd6+2 cr torso');
      p = await until(page, `p.fight.rows.find((r) => r.id === ${q(vex)}).hp < ${was}`);
      const line = `li[data-row2="${vex}"] .hitline`;
      await page.waitFor(`document.querySelector(${q(line)})`);
      const said = await text(page, line);
      // d6+2 is 3 to 8; DR 1 takes one off, a crushing torso hit counts once
      const m = /^d6\+2 = ([3-8]) cr \u2212 DR 1 = ([2-7])$/.exec(said);
      assert.ok(m, said);
      const lost = was - named(p, 'Vex Harrow').hp;
      assert.strictEqual(Number(m[2]), Number(m[1]) - 1, `the working line takes DR 1 off the roll: ${said}`);
      assert.strictEqual(lost, Number(m[2]), `the HP lost is the injury the line shows: ${said}`);
    });
  });

  // Task 25: the location chips became one list, Torso at the top and picked for every new hit
  it('GURPS: the cut chip and the Arm location then 9 Enter is a hit to the arm; the list goes back to Torso; 9 Enter again is raw injury', async () => {
    const run = await start('gurps');
    await withPage({ width: 1449, height: 762 }, async (page) => {
      let p = await fightOn(page, run, 2);
      p = await peek(page, p, 'Vex Harrow');
      const vex = named(p, 'Vex Harrow').id;
      const sel = `#acting [data-fhlocsel="${vex}"]`;
      const types = () => texts(page, `#acting [data-fhits="${vex}"] [data-fhtype]`);
      const value = () => page.evaluate(`document.querySelector(${q(sel)}).value`);
      const labels = () => page.evaluate(`Array.from(document.querySelector(${q(sel)}).options).map((o) => o.textContent + (o.disabled ? ' (off)' : ''))`);
      assert.strictEqual((await types())[0], 'cr');
      assert.strictEqual(await value(), 'torso');
      // mildest first; no type yet: names and penalties only
      assert.deepStrictEqual((await labels()).slice(0, 5), ['Torso 0', 'Arm −2', 'Leg −2', 'Groin −3', 'Vitals −3']);
      assert.strictEqual((await labels()).length, 22);
      await tap(page, `[data-fhtype="${vex}|cut"]`);
      // the cut chip relabels the list at once: each place's multiplier for cut, the places cut cannot hit turned off
      const cut = await labels();
      assert.ok(cut.includes('Neck −5 · ×2'), cut.join(' | '));
      assert.ok(cut.includes('Vitals −3 · not for cut (off)'), cut.join(' | '));
      assert.ok(cut.includes('Eye −9 · not for cut (off)'), cut.join(' | '));
      await page.choose(sel, 'Arm −2');
      assert.strictEqual(await page.evaluate(`document.querySelector('[data-fhp="${vex}"]').value`), ' cut arm');
      assert.deepStrictEqual(await texts(page, `#acting [data-fhits="${vex}"] [aria-pressed="true"]`), ['cut']);
      // as a GM does it: click the box, type the damage, Enter
      await tap(page, `[data-fhp="${vex}"]`);
      await page.type('9');
      await page.key('Enter');
      // 9 cut arm on Vex (13 HP, DR 1): 7, crippled (arm)
      p = await until(page, `p.fight.rows.find((r) => r.id === ${q(vex)}).hp === 6 && p.saved === "Saved" && p.pending === 0`);
      assert.deepStrictEqual([named(p, 'Vex Harrow').hit.location, named(p, 'Vex Harrow').hit.type, named(p, 'Vex Harrow').crippled], ['arm', 'cut', ['arm']]);
      // the next hit starts on Torso, never on the place last used; the type chips keep the last used first
      assert.strictEqual(await value(), 'torso');
      assert.deepStrictEqual(await texts(page, `#acting [data-fhits="${vex}"] [aria-pressed="true"]`), []);
      assert.strictEqual((await types())[0], 'cut');
      assert.ok((await texts(page, '#acting .nums .mk')).includes('crippled (arm)'));
      // a bare 9 is raw injury, never the last hit's type or place
      p = await typeInto(page, `[data-fhp="${vex}"]`, '9');
      p = await until(page, `p.fight.rows.find((r) => r.id === ${q(vex)}).hp === -3`);
      assert.strictEqual(named(p, 'Vex Harrow').hit, null);
      assert.strictEqual(await text(page, `li[data-row2="${vex}"] .hitline`), null);
    });
  });

  it('GURPS: a click into a box holding healing or a pool entry leaves its words and the caret where the click put it', async () => {
    const run = await start('gurps');
    await withPage({ width: 1449, height: 762 }, async (page) => {
      let p = await fightOn(page, run, 2);
      const vex = named(p, 'Vex Harrow').id;
      const bx = `[data-fhp="${vex}"]`;
      const caret = () => page.evaluate(`(() => { const b = document.querySelector('${bx}'); return [b.value, b.selectionStart, b.selectionEnd]; })()`);
      for (const words of ['+8', 'f-3']) {
        await typeInto(page, bx, words, { enter: false, settle: false });
        // away, then back by a click: a short entry in the box, so the click lands after it
        await tap(page, '#fAddName');
        await tap(page, bx);
        assert.deepStrictEqual(await caret(), [words, words.length, words.length], words);
        await page.key('Escape');
      }
    });
  });

  it('GURPS: typed words set the location list; a type that cannot hit the place is refused with its reason', async () => {
    const run = await start('gurps');
    await withPage({ width: 1449, height: 762 }, async (page) => {
      let p = await fightOn(page, run, 2);
      p = await peek(page, p, 'Vex Harrow');
      const vex = named(p, 'Vex Harrow').id;
      const sel = `#acting [data-fhlocsel="${vex}"]`;
      const value = () => page.evaluate(`document.querySelector(${q(sel)}).value`);
      await typeInto(page, `[data-fhp="${vex}"]`, '2d imp v', { enter: false, settle: false });
      await page.waitFor(`document.querySelector(${q(sel)}).value === 'vitals'`);
      assert.strictEqual(await page.evaluate(`document.querySelector(${q(sel)}).selectedOptions[0].textContent`), 'Vitals −3 · ×3');
      await page.key('Escape');
      await page.waitFor(`document.querySelector(${q(sel)}).value === 'torso'`);
      await typeInto(page, `[data-fhp="${vex}"]`, '9 cr eye');
      const why = `li[data-row2="${vex}"] .refnum`;
      await page.waitFor(`document.querySelector(${q(why)})`);
      assert.strictEqual(await text(page, why), 'cr cannot target the eye');
      assert.strictEqual(await value(), 'eye');
      p = await settled(page);
      assert.strictEqual(named(p, 'Vex Harrow').hp, 13);
    });
  });

  it('GURPS: a jaw hit, a neck vein and a hand joint each give their injury, picked by keyboard and mouse', async () => {
    const run = await start('gurps');
    await withPage({ width: 1449, height: 762 }, async (page) => {
      let p = await fightOn(page, run, 2);
      p = await peek(page, p, 'Vex Harrow');
      const vex = named(p, 'Vex Harrow').id;
      const sel = `#acting [data-fhlocsel="${vex}"]`;
      const value = () => page.evaluate(`document.querySelector(${q(sel)}).value`);
      // as a GM does it: click the box, type the damage, Enter
      const hitWith = async (entry) => {
        await tap(page, `[data-fhp="${vex}"]`);
        await page.type(entry);
        await page.key('Enter');
      };
      // keyboard: Tab from the last type chip to the list, then the arrows (Torso, Arm, Leg), where a closed list takes
      // them (Windows and Linux; a Mac's opens instead), and the letters everywhere
      await tap(page, `[data-fhtype="${vex}|cr"]`);
      await tap(page, sel);
      await page.key('Escape');
      await page.key('Tab', { shift: true });
      assert.strictEqual(await page.evaluate('document.activeElement.dataset.fhtype || ""'), `${vex}|fat`);
      await page.key('Tab');
      assert.strictEqual(await page.evaluate(`document.activeElement === document.querySelector(${q(sel)})`), true);
      if (process.platform !== 'darwin') {
        await page.key('ArrowDown');
        await page.key('ArrowDown');
        await page.waitFor(`document.querySelector(${q(sel)}).value === 'leg'`);
        assert.strictEqual(await page.evaluate(`document.querySelector('[data-fhp="${vex}"]').value`), ' cr leg');
        await page.key('ArrowUp');
        await page.waitFor(`document.querySelector(${q(sel)}).value === 'arm'`);
      }
      await page.sleep(1100);
      for (const ch of 'Leg') await page.key(ch);
      await page.waitFor(`document.querySelector(${q(sel)}).value === 'leg'`);
      assert.strictEqual(await page.evaluate(`document.querySelector('[data-fhp="${vex}"]').value`), ' cr leg');
      assert.strictEqual(await page.evaluate(`document.activeElement === document.querySelector(${q(sel)})`), true, 'focus stays on the list');
      // the browser's type-to-select keeps letters for a second: the next pick starts afresh, from the box
      await page.sleep(1100);
      await tap(page, `[data-fhp="${vex}"]`);
      // the mouse: the jaw, crushing (13 HP, DR 1)
      await page.choose(sel, 'Jaw');
      await hitWith('3');
      p = await until(page, `p.fight.rows.find((r) => r.id === ${q(vex)}).hp === 11 && p.saved === "Saved" && p.pending === 0`);
      assert.strictEqual(named(p, 'Vex Harrow').hit.line, '3 cr − DR 1 = 2');
      assert.strictEqual(named(p, 'Vex Harrow').hit.location, 'jaw');
      assert.strictEqual(await value(), 'torso');
      // a neck vein, cutting
      await tap(page, `[data-fhtype="${vex}|cut"]`);
      await page.choose(sel, 'Neck vein');
      await hitWith('3');
      p = await until(page, `p.fight.rows.find((r) => r.id === ${q(vex)}).hp === 6 && p.saved === "Saved" && p.pending === 0`);
      assert.strictEqual(named(p, 'Vex Harrow').hit.line, '3 cut − DR 1 = 2 × 2.5 = 5');
      // a hand joint, crushing: the place picked, the damage typed, then back on the list, Enter there applies the box
      await tap(page, `[data-fhtype="${vex}|cr"]`);
      await page.choose(sel, 'Hand joint');
      await tap(page, `[data-fhp="${vex}"]`);
      await page.type('9');
      await tap(page, sel);
      await page.key('Escape');
      assert.strictEqual(await page.evaluate(`document.activeElement === document.querySelector(${q(sel)})`), true);
      await page.key('Enter');
      p = await until(page, `p.fight.rows.find((r) => r.id === ${q(vex)}).hp === 2 && p.saved === "Saved" && p.pending === 0`);
      assert.strictEqual(named(p, 'Vex Harrow').hit.line, '9 cr − DR 1 = 8, capped at 4 (hand joint)');
      assert.deepStrictEqual(named(p, 'Vex Harrow').crippled, ['hand joint']);
      assert.strictEqual(await value(), 'torso');
    });
  });

  for (const [width, height] of SIZES) {
    it(`GURPS at ${width}: the location list fits the panel with no clipping, its widest label whole`, async () => {
      const run = await start('gurps');
      await withPage({ width, height }, async (page) => {
        let p = await fightOn(page, run, 2);
        p = await peek(page, p, 'Vex Harrow');
        const vex = named(p, 'Vex Harrow').id;
        await tap(page, `[data-fhtype="${vex}|cut"]`);
        const sel = `#acting [data-fhlocsel="${vex}"]`;
        await page.choose(sel, 'Neck vein');
        // the narrow box keeps its words whole in its title, kept current as they change
        assert.strictEqual(await attrOf(page, `[data-fhp="${vex}"]`, 'title'), 'cut neck vein');
        await tap(page, `[data-fhp="${vex}"]`);
        await page.type('9');
        await page.waitFor(`document.querySelector('[data-fhp="${vex}"]').title === '9 cut neck vein'`);
        const box = await page.evaluate(`(() => { const s = document.querySelector(${q(sel)}); const r = s.getBoundingClientRect(); const a = document.querySelector('#acting').getBoundingClientRect();
          const c = document.createElement('canvas').getContext('2d'); c.font = getComputedStyle(s).font;
          return { left: r.left, right: r.right, aLeft: a.left, aRight: a.right, text: c.measureText(s.selectedOptions[0].textContent).width, inner: s.clientWidth }; })()`);
        assert.ok(box.left >= box.aLeft - 1 && box.right <= box.aRight + 1, `${width}: ${JSON.stringify(box)}`);
        // the chosen label fits inside the select (less its arrow)
        assert.ok(box.text <= box.inner - 16, `${width}: ${JSON.stringify(box)}`);
        sane(await settled(page), `location list ${width}`);
        await shot(page, `gurps-location-${width}`);
      });
    });
  }

  it('GURPS: a hit with no type is refused on the row\'s second line, the words kept; face open beside DR', async () => {
    const run = await start('gurps');
    await withPage({ width: 1449, height: 762 }, async (page) => {
      let p = await fightOn(page, run, 2);
      const vex = named(p, 'Vex Harrow').id;
      await typeInto(page, `[data-fhp="${vex}"]`, '9 vitals');
      const why = `li[data-row2="${vex}"] .refnum`;
      await page.waitFor(`document.querySelector(${q(why)})`);
      assert.strictEqual(await text(page, why), run.model.rules.words.entryInvalid);
      assert.strictEqual(await page.evaluate(`document.querySelector('[data-fhp="${vex}"]').value`), '9 vitals');
      p = await settled(page);
      assert.strictEqual(named(p, 'Vex Harrow').hp, 13);
      // the face toggle sits beside the panel's DR box (a foe has one DR)
      p = await peek(page, p, 'Vex Harrow');
      const face = `#acting [data-fface="${vex}"]`;
      assert.strictEqual(await page.evaluate(`document.querySelector(${q(face)}).previousElementSibling.querySelector('[data-fs-dr]') !== null`), true);
      await tap(page, face);
      p = await until(page, `p.fight.rows.find((r) => r.id === ${q(vex)}).faceOpen === true && p.saved === "Saved" && p.pending === 0`);
      assert.strictEqual(await attrOf(page, face, 'aria-pressed'), 'true');
      // Esc empties the refused box; 5 cr to the open face takes no DR
      await tap(page, `[data-fhp="${vex}"]`);
      await page.key('Escape');
      await page.waitFor(`!document.querySelector(${q(why)})`);
      await page.type('5 cr face');
      await page.key('Enter');
      p = await until(page, `p.fight.rows.find((r) => r.id === ${q(vex)}).hp === 8`);
      assert.strictEqual(named(p, 'Vex Harrow').hit.line, '5 cr \u2212 DR 0 (face open) = 5');
    });
  });
  // Task 13: the dice always land 4 (a fixed source handed to the server), so every 3d6 is 12
  for (const [width, height] of SIZES) {
    it(`GURPS at ${width}: with Bouncer 1 acting, 9 imp vitals on Bouncer 2 puts one card at the top of the panel, its death check rolled first and its knockdown second, then applied`, async () => {
      const run = await start('gurps', { randomInt: () => 4 });
      await withPage({ width, height }, async (page) => {
        let p = await fightOn(page, run, 1);
        await tap(page, '#fAddCount');
        await page.type('2');
        await tap(page, '#fAddName');
        await page.type('Bouncer');
        await page.waitFor('document.querySelector("[data-faddnew]")');
        await tap(page, '[data-faddnew]');
        p = await until(page, 'p.fight.rows.some((r) => r.name === "Bouncer 2") && p.saved === "Saved" && p.pending === 0');
        // Bouncer 1 is fastest; Bouncer 2 has HT 10, 11 HP (from ST) and DR 1
        p = await peek(page, p, 'Bouncer 1');
        p = await typeInto(page, box(p, 'Bouncer 1', 'speed'), '9');
        p = await peek(page, p, 'Bouncer 2');
        p = await typeInto(page, box(p, 'Bouncer 2', 'st'), 11);
        p = await typeInto(page, box(p, 'Bouncer 2', 'ht'), 10);
        p = await typeInto(page, box(p, 'Bouncer 2', 'dr'), 1);
        await tap(page, '#fNext');
        if (await page.evaluate('Boolean(document.querySelector("#fStartAnyway"))')) await tap(page, '#fStartAnyway');
        p = await until(page, 'p.fight.started && p.saved === "Saved" && p.pending === 0');
        const b1 = named(p, 'Bouncer 1').id;
        const b2 = named(p, 'Bouncer 2').id;
        assert.equal(p.fight.turn, b1);
        assert.strictEqual(p.fight.actingName, 'Bouncer 1');
        assert.deepStrictEqual([named(p, 'Bouncer 2').hp, named(p, 'Bouncer 2').ht, named(p, 'Bouncer 2').dr], [11, 10, 1]);
        // 9 imp vitals: 8 x 3 = 24, to -13
        p = await typeInto(page, `[data-fhp="${b2}"]`, '9 imp vitals');
        const card = `#acting .fcard[data-fcrow="${b2}"]`;
        p = await until(page, `p.fight.rows.find((r) => r.id === ${q(b2)}).hp === -13 && document.querySelector(${q(card)})`);
        // no click on its name: the panel is still Bouncer 1's, the card at its top naming Bouncer 2
        assert.strictEqual(p.fight.actingName, 'Bouncer 1');
        assert.strictEqual(await page.evaluate('document.querySelector("#acting").firstElementChild.className'), 'fcards');
        assert.strictEqual(await text(page, `${card} .fch .nm`), 'Bouncer 2');
        assert.deepStrictEqual(await texts(page, `${card} .clines .lt`), ['Death check (−1×HP): HT 10', 'Knockdown: HT 10 −5 = 5']);
        assert.ok((await texts(page, `li[data-frow="${b2}"] .chips > .chip, li[data-row2="${b2}"] .chip`)).includes('card waiting'));
        assert.strictEqual(named(p, 'Bouncer 2').shock, 4);
        // the card's top and bottom edges are in view, in the window and in the panel's own scroll box
        const edges = await page.evaluate(`(() => { const c = document.querySelector(${q(card)}).getBoundingClientRect(); const a = document.querySelector('#acting').getBoundingClientRect();
          return { top: c.top, bottom: c.bottom, h: innerHeight, aTop: a.top, aBottom: a.bottom }; })()`);
        assert.ok(edges.top >= 0 && edges.bottom <= edges.h && edges.top >= edges.aTop - 1 && edges.bottom <= edges.aBottom + 1, `${width}: ${JSON.stringify(edges)}`);
        sane(p, `card ${width}`);
        await shot(page, `gurps-card-${width}`);
        // the first held click on Roll rolls the death check: 12 against 10, Mortal wound offered
        const rollBtn = `${card} button.roll`;
        await tap(page, rollBtn);
        p = await until(page, `p.fight.rows.find((r) => r.id === ${q(b2)}).cards[0].lines[0].result && p.saved === "Saved" && p.pending === 0`);
        assert.deepStrictEqual(await texts(page, `${card} .clines li:nth-child(1) .offer`), ['Mortal wound']);
        // focus stays on the card: its Roll, for the next line
        await page.waitFor(`document.activeElement === document.querySelector(${q(rollBtn)})`, 3000);
        // the second the knockdown: 12 against 5, Unconscious offered
        await page.waitFor(`document.querySelector(${q(rollBtn)}) && !document.querySelector(${q(rollBtn)}).disabled`);
        await tap(page, rollBtn);
        p = await until(page, `p.fight.rows.find((r) => r.id === ${q(b2)}).cards[0].lines[1].result && p.saved === "Saved" && p.pending === 0`);
        assert.deepStrictEqual(await texts(page, `${card} .clines li:nth-child(2) .offer`), ['Unconscious']);
        assert.strictEqual(await page.evaluate(`Boolean(document.querySelector(${q(rollBtn)}))`), false, 'nothing left to roll');
        assert.deepStrictEqual(named(p, 'Bouncer 2').conds, [], 'nothing applied until the tap');
        // Apply: Unconscious, then the Mortal wound still offered; the card goes
        await tap(page, `${card} .clines li:nth-child(2) .offer`);
        p = await until(page, `p.fight.rows.find((r) => r.id === ${q(b2)}).conds.includes("Unconscious") && p.saved === "Saved" && p.pending === 0`);
        await tap(page, `${card} .clines li:nth-child(1) .offer`);
        p = await until(page, `p.fight.rows.find((r) => r.id === ${q(b2)}).cards.length === 0 && p.saved === "Saved" && p.pending === 0`);
        assert.deepStrictEqual(named(p, 'Bouncer 2').conds, ['Unconscious', 'Mortal wound']);
        assert.strictEqual(await page.evaluate(`Boolean(document.querySelector(${q(card)}))`), false);
        // Task 23: the card settled and went; focus is on the row's entry box, never the page
        await page.waitFor(`document.activeElement === document.querySelector('[data-fhp=${q(b2)}]')`, 3000);
        const log = (await (await fetch(`${run.base}/api/state`)).json()).state.events.filter((e) => e.fight).map((e) => e.text);
        assert.deepStrictEqual(log.slice(-4), [
          'Bouncer 2: death check (−1×HP), HT 10, rolled 12, failed by 2.',
          'Bouncer 2: knockdown, HT 10 −5 = 5, rolled 12, failed by 7.',
          'Bouncer 2: knockdown: Unconscious.',
          'Bouncer 2: death check (−1×HP): Mortal wound.',
        ]);
        sane(p, `after ${width}`);
      });
    });
  }

  it('GURPS: the panel\'s shock chip, tapped, sets Shock −2', async () => {
    const run = await start('gurps');
    await withPage({ width: 1449, height: 762 }, async (page) => {
      let p = await fightOn(page, run, 2);
      p = await peek(page, p, 'Vex Harrow');
      const vex = named(p, 'Vex Harrow').id;
      assert.strictEqual(await text(page, `#acting [data-fshock="${vex}"]`), 'Shock');
      await tap(page, `#acting [data-fshock="${vex}"]`);
      await tap(page, `#acting [data-fshockset="${vex}|2"]`);
      p = await until(page, `p.fight.rows.find((r) => r.id === ${q(vex)}).shock === 2 && p.saved === "Saved" && p.pending === 0`);
      assert.strictEqual(await text(page, `#acting [data-fshock="${vex}"]`), 'Shock −2');
      assert.ok((await texts(page, `li[data-frow="${vex}"] .chips > .chip, li[data-row2="${vex}"] .chip`)).includes('Shock −2'));
    });
  });

  for (const [width, height] of SIZES) {
    it(`GURPS at ${width}: with Bouncer 1 acting, a held click on Bouncer 2's Parry readout rolls it and logs, with no click on its name; the next Parry reads 5`, async () => {
      const run = await start('gurps', { randomInt: () => 4 });
      await withPage({ width, height }, async (page) => {
        let p = await bouncers(page, run, [['st', 11], ['ht', 10], ['dx', 10], ['parry', 9], ['block', 8]]);
        const b1 = named(p, 'Bouncer 1').id;
        const b2 = named(p, 'Bouncer 2').id;
        assert.equal(p.fight.turn, b1);
        assert.strictEqual(p.fight.actingName, 'Bouncer 1');
        // Bouncer 2's row: its Dodge from Speed 5, its typed Parry and Block, each a button
        const defs = `li[data-frow="${b2}"] .defs .def`;
        assert.deepStrictEqual(await texts(page, defs), ['Dodge 8', 'Parry 9', 'Block 8']);
        assert.strictEqual(await attrOf(page, `[data-fdef="${b2}|dodge"]`, 'title'), 'Dodge 8 (from Speed). Tap: roll it');
        const parry = `[data-fdef="${b2}|parry"]`;
        await tap(page, parry);
        p = await until(page, `p.fight.rows.find((r) => r.id === ${q(b2)}).parries === 1 && p.saved === "Saved" && p.pending === 0`);
        assert.strictEqual(p.fight.actingName, 'Bouncer 1', 'no click on its name: the panel is still Bouncer 1\'s');
        assert.deepStrictEqual((await logOf(run)).slice(-1), ['Bouncer 2: Parry 9, rolled 12, failed by 3.']);
        // the next Parry reads 5, its cause in the title; focus stays on the button
        await page.waitFor(`document.querySelector(${q(parry)}) && document.querySelector(${q(parry)}).textContent === "Parry 5"`, 3000);
        assert.strictEqual(await attrOf(page, parry, 'title'), 'Parry 9 → 5: parry 2 −4. Tap: roll it');
        await focusIs(page, parry);
        sane(p, `defend ${width}`);
        if (width === 1449) {
          const row = p.layout.rows.find((r) => r.name === 'Bouncer 2');
          assert.ok(row && row.h <= 40, `1449: Bouncer 2 is one line (${row && row.h} px)`);
        }
        await shot(page, `gurps-defend-${width}`);
        // its own turn: the count starts again
        for (let i = 0; i < 12 && p.fight.turn !== b2; i++) {
          const was = p.fight.turn;
          await tap(page, '#fNext');
          p = await until(page, `p.fight.turn !== ${q(was)} && p.saved === "Saved" && p.pending === 0`);
        }
        assert.equal(p.fight.turn, b2);
        await page.waitFor(`document.querySelector(${q(parry)}).textContent === "Parry 9"`, 3000);
      });
    });
  }

  // Task 34 (finding 7): the newest card leads the strip, in view at every width; its Roll settles its own lines only
  for (const [width, height] of SIZES) {
    it(`GURPS at ${width}: Sela's card then Bouncer 2's: Bouncer 2's, the newest, is first and in view; its Roll leaves Sela's alone`, async () => {
      const run = await start('gurps', { randomInt: () => 4 });
      await withPage({ width, height }, async (page) => {
        let p = await bouncers(page, run, [['st', 11], ['ht', 10]]);
        const b2 = named(p, 'Bouncer 2').id;
        const sela = named(p, 'Sela Drake').id;
        assert.ok(order(p).indexOf('Sela Drake') < order(p).indexOf('Bouncer 2'), 'Sela is above Bouncer 2 in the order');
        p = await typeInto(page, `[data-fhp="${sela}"]`, '-8');
        await page.waitFor(`document.querySelector('#acting .fcard[data-fcrow="${sela}"]')`, 3000);
        p = await typeInto(page, `[data-fhp="${b2}"]`, '-7');
        await page.waitFor(`document.querySelector('#acting .fcard[data-fcrow="${b2}"]')`, 3000);
        assert.deepStrictEqual(await page.evaluate(`Array.from(document.querySelectorAll('#acting .fcard'), (c) => c.dataset.fcrow)`), [b2, sela]);
        const card = `#acting .fcard[data-fcrow="${b2}"]`;
        const edges = await page.evaluate(`(() => { const c = document.querySelector(${q(card)}).getBoundingClientRect(); const a = document.querySelector('#acting').getBoundingClientRect();
          const bar = document.querySelector('.top').getBoundingClientRect().bottom; return { top: c.top, bottom: c.bottom, h: innerHeight, bar, aTop: a.top, aBottom: a.bottom }; })()`);
        assert.ok(edges.top >= edges.bar && edges.bottom <= edges.h && edges.top >= edges.aTop - 1 && edges.bottom <= edges.aBottom + 1, `${width}: ${JSON.stringify(edges)}`);
        await shot(page, `gurps-cards-newest-${width}`);
        const selaLines = () => page.evaluate(`Array.from(document.querySelectorAll('#acting .fcard[data-fcrow="${sela}"] .clines li'), (l) => l.className + '|' + l.textContent)`);
        const was = await selaLines();
        await tap(page, `${card} button.roll`);
        await page.waitFor(`document.querySelector(${q(card)} + ' .clines .res') || !document.querySelector(${q(card)})`, 3000);
        p = await settled(page);
        assert.deepStrictEqual(await selaLines(), was, 'Sela\'s card is untouched');
        sane(p, `cards ${width}`);
      });
    });
  }

  // Task 34 (finding 13): the middle/right split holds still as rows gain numbers, buttons and cards (on the one page: the
  // middle's and the fight's widths, the columns the page folded and the panel beside the order)
  for (const [width, height] of SIZES) {
    it(`GURPS at ${width}: the middle and its columns stay put from Fight through added rows, typed numbers, Start and a card`, async () => {
      const run = await start('gurps', { randomInt: () => 4 });
      await withPage({ width, height }, async (page) => {
        const edge = async (label) => { const p = await settled(page); return [label, `${p.layout.middleW}/${p.layout.sideW}`, `${p.layout.auto.l}/${p.layout.auto.r}/${p.layout.beside}`]; };
        const seen = [];
        let p = await fightOn(page, run, 1);
        seen.push(await edge('fight'));
        p = await bouncers(page, run, [['st', 11], ['ht', 10], ['dx', 10], ['parry', 9], ['dr', 2]], true);
        seen.push(await edge('numbers and Start'));
        const b2 = named(p, 'Bouncer 2').id;
        p = await typeInto(page, `[data-fhp="${b2}"]`, '-7');
        await page.waitFor(`document.querySelector('#acting .fcard[data-fcrow="${b2}"]')`, 3000);
        seen.push(await edge('card'));
        p = await typeInto(page, `[data-fhp="${named(p, 'Sela Drake').id}"]`, 'f-2');
        seen.push(await edge('more numbers'));
        // open or folded, the columns are as they were at Fight: where the order needs the room, they fold then, not
        // mid-fight (one run sheet, Task 4: the old page's right pane is the Stage's middle and its auto-folds; "the pane is
        // open at 1280" was the old page's own layout and is retired)
        assert.strictEqual(new Set(seen.map((x) => `${x[1]}|${x[2]}`)).size, 1, `${width}: the split moved ${JSON.stringify(seen)}`);
        // no foe here had a Block: the first one typed may move it once (the coordinator's ruling), then it holds
        p = await peek(page, p, 'Bouncer 2');
        p = await typeInto(page, box(p, 'Bouncer 2', 'block'), 8);
        const after = [await edge('block')];
        p = await typeInto(page, `[data-fhp="${named(p, 'Sela Drake').id}"]`, 'f-1');
        after.push(await edge('after the block'));
        assert.strictEqual(new Set(after.map((x) => `${x[1]}|${x[2]}`)).size, 1, `${width}: it moved again ${JSON.stringify(after)}`);
        sane(p, `split ${width}`);
      });
    });
  }
});


describe('CoC rows ticked in or added later are placed by DEX (step 6b Task 33), by real input', { skip: browserSkip() }, () => {
  const names = (p) => p.fight.rows.filter((r) => r.in).map((r) => r.name);
  async function startNow(page) {
    await tap(page, '#fNext');
    await page.waitFor('document.querySelector("#fStartAnyway") || JSON.parse(document.body.dataset.probe || "null").fight.started');
    if (await page.evaluate('Boolean(document.querySelector("#fStartAnyway"))')) await tap(page, '#fStartAnyway');
    return until(page, 'p.fight.started && p.saved === "Saved" && p.pending === 0');
  }
  const join = (run, p, name, over, k) => fromOther(run, [{ type: 'fightJoin', fight: p.fight.id, label: name, rows: [blankRow({ id: `t33-${k}`, name, ...over })] }]);

  it('a benched DEX 70 row ticked in below a blank row takes its place and acts first at Start', async () => {
    const run = await start('coc');
    await withPage({ width: 1449, height: 762 }, async (page) => {
      let p = await fightOn(page, run, 0);
      await join(run, p, 'Varrio', { ini: null }, 'v');
      await join(run, p, 'Ferrante', { ini: 70, dex: 70, in: false }, 'f');
      p = await until(page, 'p.fight.rows.some((r) => r.name === "Ferrante") && p.fight.rows.some((r) => r.name === "Varrio")');
      assert.ok(!names(p).includes('Ferrante'), 'benched');
      await tap(page, `[data-ftick="${named(p, 'Ferrante').id}"]`);
      p = await until(page, `p.fight.rows.find((r) => r.name === "Ferrante").in && p.saved === "Saved" && p.pending === 0`);
      assert.strictEqual(names(p)[0], 'Ferrante', `placed: ${names(p)}`);
      assert.ok(names(p).indexOf('Ferrante') < names(p).indexOf('Varrio'));
      p = await startNow(page);
      assert.strictEqual(p.fight.turn, named(p, 'Ferrante').id, 'it acts first');
      assert.deepStrictEqual(p.errors, []);
    });
  });

  // Task 34 (Task 33 review): the rows come in through the GM's Add box by real input, and the order is pinned
  it('a Dock Cultist (DEX 50) added after Start through Add lands by DEX, the turn stays; a blank row typed 50 is placed then', async () => {
    const run = await start('coc');
    await withPage({ width: 1449, height: 762 }, async (page) => {
      let p = await fightOn(page, run, 0);
      p = await startNow(page);
      const turn = [p.fight.turn, p.fight.round];
      const before = names(p);
      await tap(page, '#fAddName');
      await page.type('Dock Cultist');
      await page.waitFor('document.querySelector("[data-faddpick]")');
      await tap(page, '[data-faddpick]');
      p = await until(page, 'p.fight.rows.some((r) => r.name === "Dock Cultist" && r.in) && p.saved === "Saved" && p.pending === 0');
      assert.strictEqual(named(p, 'Dock Cultist').ini, 50);
      // DEX 50 ties: the higher combat skill first (Warden Hale 55), so the Cultist's 40 comes after him, and before the
      // Brine Walkers' DEX 48 (their figures made the fixture's own in the PRENTICE review)
      assert.deepStrictEqual(before, ['Nurse Orla Penn', 'Iris Calder', 'Warden Hale', 'Brine Walker 1', 'Brine Walker 2', 'Tobias Reed', 'Jonas Finch', 'Mabel Quill']);
      assert.deepStrictEqual(names(p), ['Nurse Orla Penn', 'Iris Calder', 'Warden Hale', 'Dock Cultist', 'Brine Walker 1', 'Brine Walker 2', 'Tobias Reed', 'Jonas Finch', 'Mabel Quill']);
      assert.deepStrictEqual([p.fight.turn, p.fight.round], turn, 'the turn did not move');
      // a blank row from "+ New", then its DEX typed
      p = await addNew(page, 'Quill');
      assert.strictEqual(names(p).at(-1), 'Quill', 'a row with no DEX stays last');
      p = await typeInto(page, box(p, 'Quill', 'dex'), 50);
      // no combat skill: last of the DEX 50s
      assert.deepStrictEqual(names(p), ['Nurse Orla Penn', 'Iris Calder', 'Warden Hale', 'Dock Cultist', 'Quill', 'Brine Walker 1', 'Brine Walker 2', 'Tobias Reed', 'Jonas Finch', 'Mabel Quill']);
      assert.deepStrictEqual([p.fight.turn, p.fight.round], turn);
      assert.deepStrictEqual(p.errors, []);
    });
  });
});
