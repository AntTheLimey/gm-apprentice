'use strict';
// The fight's styles were split out of gm.css into fight.css (Stage fight plan, Task 6). Linking fight.css after
// gm.css moves every fight rule below every gm.css rule, so a rule that used to win or lose against a later gm.css
// rule of the same weight could flip. Later the tokens, the controls' skin and the generic beat rules moved out of gm.css
// into page-base.css, shared with the Stage and linked before gm.css, each scoped to `.rsbase` (the body on `/`) with
// :where(), so nothing of their weight changes: the same check covers that move too. This test is the guard: on `/`, in a real Chrome, for CoC, GURPS and D&D at
// 1449 and 1100 wide, in the states a fight passes through (no fight, running, the to-hit dialog open on GURPS, paused,
// after End fight), it records `getComputedStyle` for every element under #app (and the to-hit dialog, and the
// ::before/::after content that is drawn) with the real page-base.css, gm.css and fight.css, then swaps all three in the same page
// for a frozen copy of the one gm.css from before the split (test/fixtures/run-sheet-css/gm-before-fight-split.css),
// records again, and requires the two to be equal. Both sides run in the same Chrome and the same page, so the check
// holds on any machine. After the swap back, a third record must equal the first, so the swap leaves no trace.
// Real input only (clicks, typed text, keys through helpers/cdp.js). Skipped without Chrome, except on CI.
const { describe, it, after } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createTableServer, listenLocal } = require('../lib/run-sheet/server');
const { listSessions, pickSession } = require('../lib/run-sheet/sessions');
const { browserSkip } = require('./helpers/browser');
const { withPage } = require('./helpers/cdp');
const { copyFixture, removeFixture } = require('./helpers/systems-fixture');

const WEB = path.join(__dirname, '..', 'lib', 'run-sheet', 'web');
const FROZEN = path.join(__dirname, 'fixtures', 'run-sheet-css', 'gm-before-fight-split.css');
const PLAYERS = path.join(__dirname, 'fixtures', 'run-sheet-players');

const SYSTEMS = {
  coc: { fixture: 'run-sheet-coc', session: 'Session 01 - Fog Bound', beat: 0,
    party: ['Characters/PCs/Iris Calder.md', 'Characters/PCs/Jonas Finch.md', 'Characters/PCs/Mabel Quill.md'] },
  gurps: { fixture: 'run-sheet-gurps', session: 'Session 01 - Crates', beat: 1,
    party: ['Characters/PCs/Corin Ash.md', 'Characters/PCs/Lysa Venn.md', 'Characters/PCs/Orrin Tate.md', 'Characters/PCs/Sela Drake.md'] },
  dnd: { fixture: null, session: 'Session 03 - Next', beat: 0,
    party: ['Characters/PCs/Ada Moss.md', 'Characters/PCs/Ben Hart.md'] },
};
const WIDTHS = [1449, 1100];

const made = [];
const servers = [];
after(async () => {
  for (const t of servers) { try { await t.close(); } catch { /* closed already */ } }
  for (const d of made) { try { d.remove(); } catch { /* gone */ } }
});

async function start(which) {
  const s = SYSTEMS[which];
  let vault;
  if (s.fixture) {
    vault = copyFixture(s.fixture);
    made.push({ remove: () => removeFixture(vault) });
  } else {
    vault = fs.mkdtempSync(path.join(os.tmpdir(), 'rs-css-split-'));
    fs.cpSync(PLAYERS, vault, { recursive: true });
    made.push({ remove: () => fs.rmSync(vault, { recursive: true, force: true }) });
  }
  const picked = pickSession(listSessions(vault), s.session, vault);
  assert.ok(picked.session, picked.error);
  const t = createTableServer({ vaultPath: vault, session: picked.session, party: s.party, deps: { delayMs: 20, log: () => {} } });
  const port = await listenLocal(t.server, 0);
  servers.push(t);
  const base = `http://127.0.0.1:${port}`;
  const model = (await (await fetch(`${base}/api/model`)).json()).model;
  return { ...t, vault, base, model };
}

const PROBE = '(() => { const p = JSON.parse(document.body.dataset.probe || "null"); return p; })()';
const until = (page, test, ms) => page.waitFor(`(() => { const p = ${PROBE}; return p && (${test}) && p; })()`, ms);
const settled = (page) => until(page, 'p.saved === "Saved" && p.pending === 0');
async function tap(page, sel) {
  const r = await page.click(sel);
  assert.ok(r.inView && r.hit, `click ${sel}: ${JSON.stringify(r)}`);
  return r;
}
// Another window's actions, as the server takes them: the page hears them on its stream.
let otherN = 0;
async function fromOther(run, actions) {
  const { stateId } = await (await fetch(`${run.base}/api/state`)).json();
  const res = await fetch(`${run.base}/api/actions`, { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ stateId, base: 0, clientId: 'other-tab', actions: actions.map((a) => ({ id: `o-${++otherN}`, ...a })) }) });
  assert.strictEqual(res.status, 200);
}
async function typeInto(page, sel, text) {
  await tap(page, sel);
  await page.waitFor(`document.activeElement === document.querySelector(${JSON.stringify(sel)})`, 2000);
  await page.type(String(text));
  await page.key('Enter');
}

// In the page: record every element's computed style (and a drawn ::before/::after), swap the sheets, compare.
const INSTALL = `(() => {
  window.__cssSplit = {
    els: () => Array.from(document.querySelectorAll('#app, #app *, #tohitDlg, #tohitDlg *')),
    grab() {
      return this.els().map((e) => {
        const cs = getComputedStyle(e);
        const o = {};
        for (const p of cs) o[p] = cs.getPropertyValue(p);
        for (const w of ['::before', '::after']) {
          const c = getComputedStyle(e, w);
          if (c.content === 'none' || c.content === 'normal') continue;
          for (const p of c) o[w + ' ' + p] = c.getPropertyValue(p);
        }
        return o;
      });
    },
    label(e) { return e.tagName.toLowerCase() + (e.id ? '#' + e.id : '') + (typeof e.className === 'string' && e.className ? '.' + e.className.trim().split(/\\s+/).join('.') : ''); },
    links() {
      const base = document.querySelector('link[href="/web/page-base.css"]');
      const gm = document.querySelector('link[href="/web/gm.css"]');
      const fight = document.querySelector('link[href="/web/fight.css"]');
      return { base, gm, fight };
    },
    diff(a, b) {
      const out = [];
      const els = this.els();
      if (a.length !== b.length) return ['element count ' + a.length + ' vs ' + b.length];
      for (let i = 0; i < a.length; i++) {
        for (const p of new Set([...Object.keys(a[i]), ...Object.keys(b[i])])) {
          if (a[i][p] !== b[i][p]) out.push(this.label(els[i]) + ' [' + i + '] ' + p + ': ' + a[i][p] + ' | ' + b[i][p]);
        }
      }
      return out;
    },
    // the pre-split gm.css in place of the three sheets (where gm.css was), then back
    useOld(old) {
      const { base, gm, fight } = this.links();
      const st = document.createElement('style');
      st.id = 'frozenGm';
      st.textContent = old;
      gm.before(st);
      base.sheet.disabled = true;
      gm.sheet.disabled = true;
      fight.sheet.disabled = true;
    },
    useNew() {
      const { base, gm, fight } = this.links();
      const st = document.getElementById('frozenGm');
      if (st) st.remove();
      base.sheet.disabled = false;
      gm.sheet.disabled = false;
      fight.sheet.disabled = false;
    },
    check(old) {
      const first = this.grab();
      this.useOld(old);
      const frozen = this.grab();
      this.useNew();
      const back = this.grab();
      return { n: first.length, split: this.diff(first, frozen).slice(0, 12), restored: this.diff(first, back).slice(0, 5) };
    },
  };
  const { base, gm, fight } = window.__cssSplit.links();
  return { base: Boolean(base && base.sheet && base.sheet.cssRules.length > 50), gm: Boolean(gm && gm.sheet), fight: Boolean(fight && fight.sheet && fight.sheet.cssRules.length > 50) };
})()`;

const OLD = fs.readFileSync(FROZEN, 'utf8');
async function compare(page, label, seen) {
  const r = await page.evaluate(`window.__cssSplit.check(${JSON.stringify(OLD)})`);
  assert.ok(r.n > 20, `${label}: only ${r.n} elements recorded`);
  assert.deepStrictEqual(r.restored, [], `${label}: swapping the sheets back left a difference (the test's own swap is unclean)`);
  assert.deepStrictEqual(r.split, [], `${label}: page-base.css, gm.css and fight.css compute differently from the one gm.css (${r.n} elements)`);
  seen.push(`${label} (${r.n})`);
}

describe('fight.css after gm.css computes the same styles as the one gm.css it was split from, on /', { skip: browserSkip() }, () => {
  it('the frozen copy is a whole gm.css, and the sheets in the page are the two real ones', () => {
    assert.ok(OLD.includes('.fview {') && OLD.includes('.thdlg .tohit') && OLD.includes('.grip {'), 'the frozen copy holds the fight rules and the layout rules together');
    const gm = fs.readFileSync(path.join(WEB, 'gm.css'), 'utf8');
    const fight = fs.readFileSync(path.join(WEB, 'fight.css'), 'utf8');
    assert.ok(!gm.includes('.fview {') && fight.includes('.fview {'), 'the fight rules live in fight.css, not gm.css');
    const base = fs.readFileSync(path.join(WEB, 'page-base.css'), 'utf8');
    assert.ok(!gm.includes('ul.pts {') && base.includes(':where(.rsbase) ul.pts {'), 'the generic beat rules live in page-base.css, scoped');
    assert.ok(!/^button \{/m.test(gm) && base.includes(':where(.rsbase) button {'), 'and the controls\' skin');
    assert.ok(!gm.includes('--ice:') && base.includes('--ice:'), 'and the tokens');
    const html = fs.readFileSync(path.join(WEB, 'gm.html'), 'utf8');
    const at = (s) => html.indexOf(s);
    assert.ok(at('href="/web/page-base.css"') > 0 && at('href="/web/page-base.css"') < at('href="/web/gm.css"'), 'gm.html links page-base.css before gm.css');
    assert.ok(/<body class="rsbase">/.test(html), 'and its body is the scope of page-base.css\'s rules');
    assert.ok(at('href="/web/gm.css"') > 0 && at('href="/web/fight.css"') > at('href="/web/gm.css"'), 'gm.html links fight.css after gm.css');
    assert.ok(at('href="/web/fight.css"') < at('href="/tohit/tohit.css"'), 'and before the to-hit sheet, where gm.css stood');
  });

  for (const which of Object.keys(SYSTEMS)) {
    for (const width of WIDTHS) {
      it(`${which} at ${width}: no fight, a fight running, to-hit dialog (GURPS only), paused, after End fight`, async () => {
        const run = await start(which);
        const s = SYSTEMS[which];
        const seen = [];
        await withPage({ width, height: 762 }, async (page) => {
          await page.goto(`${run.base}/?probe=1`);
          await settled(page);
          const ready = await page.evaluate(INSTALL);
          assert.deepStrictEqual(ready, { base: true, gm: true, fight: true }, 'the three sheets are loaded in the page');
          await compare(page, `${which} ${width} no fight`, seen);

          // every PC to the beat, then Fight on it
          const b = run.model.beats[s.beat];
          await tap(page, `[id="beat:${b.key}"] [data-all]`);
          await settled(page);
          await page.waitFor(`document.querySelectorAll('[id="beat:${b.key}"] .pcb.on').length === ${s.party.length}`);
          await tap(page, `[id="beat:${b.key}"] [data-fight]`);
          let p = await until(page, `p.fight && ${s.party.map((n) => `p.fight.rows.some((r) => r.note === ${JSON.stringify(n)})`).join(' && ')} && p.saved === "Saved" && p.pending === 0`);
          if (which === 'dnd') {
            // initiative typed for the PCs, the foes rolled
            let i = 15;
            for (const n of s.party) {
              const row = p.fight.rows.find((r) => r.note === n);
              await typeInto(page, `[data-fini="${row.id}"]`, i--);
            }
            await settled(page);
            await tap(page, '#fRoll');
            await until(page, 'p.fight.rows.filter((r) => r.in && (r.kind === "foe" || r.kind === "ally")).every((r) => r.ini !== null)');
          }
          await tap(page, '#fNext');
          if (await page.evaluate('Boolean(document.querySelector("#fStartAnyway"))')) await tap(page, '#fStartAnyway');
          p = await until(page, 'p.fight.started && p.fight.round === 1 && p.saved === "Saved" && p.pending === 0');
          // statuses on two rows, sent as another window does (a closed status list takes no real key on macOS headless, as
          // run-sheet-fight-systems-browser.test.js says): the icons, the chips and the after box have something to draw
          const inOrder = p.fight.rows.filter((r) => r.in);
          const names = which === 'dnd' ? ['Prone', 'Stunned', 'Frightened'] : run.model.rules.statuses.slice(0, 3);
          assert.strictEqual(names.length, 3, `${which}: three statuses to put on`);
          await fromOther(run, [
            ...names.map((add) => ({ type: 'status', fight: p.fight.id, row: inOrder[0].id, add })),
            { type: 'status', fight: p.fight.id, row: inOrder[1].id, add: names[0] },
          ]);
          await until(page, `p.fight.rows.filter((r) => r.conds.length > 0).length === 2 && p.saved === "Saved" && p.pending === 0`);
          await compare(page, `${which} ${width} fight running`, seen);

          if (which === 'gurps') {
            await tap(page, '#fToHit');
            await page.waitFor('(() => { const d = document.querySelector("#tohitDlg"); return d && d.open; })()');
            await compare(page, `${which} ${width} to-hit dialog open`, seen);
            await tap(page, '#thClose');
            await page.waitFor('!document.querySelector("#tohitDlg").open');
          }

          await tap(page, '#fPause');
          await page.waitFor('document.querySelector("#fResume")');
          await settled(page);
          await compare(page, `${which} ${width} paused`, seen);
          await tap(page, '#fResume');
          await page.waitFor('document.querySelector("#fEnd")');
          await settled(page);

          // End fight takes two clicks (armed, then sure)
          await tap(page, '#fEnd');
          await page.waitFor('document.querySelector("#fEnd.arm")');
          await tap(page, '#fEnd');
          await page.waitFor('document.querySelector("#afterFight")');
          await settled(page);
          await compare(page, `${which} ${width} after End fight`, seen);
        });
        assert.strictEqual(seen.length, which === 'gurps' ? 5 : 4, seen.join(', '));
      });
    }
  }
});
