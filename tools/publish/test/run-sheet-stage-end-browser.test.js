'use strict';
// End of night (spec 5.7, Task 9) in a real browser against the real server, by real input only (helpers/cdp.js held
// clicks and key presses, never dispatchEvent or .click()):
// - the top bar's End of night opens a panel listing each PC with where the run sheet last placed them, prefilled;
// - a note per PC, and a where the GM typed, are saved by Save as one endSet, and the Table Log marks them his word;
// - on a CoC campaign a reminder goes up on the players' screen with one click and comes down with another;
// - closing it unsaved changes nothing; a draft for another session closes unsaved when the page moves sessions;
// - nothing in the panel asks for HP, Sanity or Luck (no box whose label names them), on CoC and on D&D (the award box).
// The vault is the players fixture, Session 02, with its system set per test.
const { describe, it, after } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createTableServer, listenLocal } = require('../lib/run-sheet/server');
const { listSessions, pickSession } = require('../lib/run-sheet/sessions');
const { browserSkip } = require('./helpers/browser');
const { withPage } = require('./helpers/cdp');

const PROBE = 'JSON.parse(document.body.dataset.probe || "null")';
const FIXTURE = path.join(__dirname, 'fixtures', 'run-sheet-players');
const S2 = 'Chapters/Chapter 1/Sessions/Session 02/';
const LOG = `${S2}Session 02 - The Test - Table Log.md`;
const ADA = 'Characters/PCs/Ada Moss.md';
const BEN = 'Characters/PCs/Ben Hart.md';
const q = (v) => JSON.stringify(v);

const made = [];
const servers = [];
after(async () => {
  for (const t of servers) { try { await t.close(); } catch { /* closed already */ } }
  for (const d of made) fs.rmSync(d, { recursive: true, force: true });
});

async function start(system) {
  const vault = fs.mkdtempSync(path.join(os.tmpdir(), 'rs-end-'));
  made.push(vault);
  fs.cpSync(FIXTURE, vault, { recursive: true });
  const cfg = path.join(vault, '_meta', 'vault-config.yaml');
  fs.writeFileSync(cfg, fs.readFileSync(cfg, 'utf8').replace('system: dnd-5e-2024', `system: ${system}`));
  const picked = pickSession(listSessions(vault), 'Session 02 - The Test', vault);
  assert.ok(picked.session, picked.error);
  const t = createTableServer({ vaultPath: vault, session: picked.session, party: [ADA, BEN], deps: { delayMs: 20, log: () => {} } });
  const port = await listenLocal(t.server, 0);
  servers.push(t);
  const base = `http://127.0.0.1:${port}`;
  const model = (await (await fetch(`${base}/api/model`)).json()).model;
  return { ...t, base, model, vault };
}
let otherN = 0;
async function fromOther(run, actions) {
  const { stateId } = await (await fetch(`${run.base}/api/state`)).json();
  const res = await fetch(`${run.base}/api/actions`, { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ stateId, base: 0, clientId: 'other-tab', actions: actions.map((a) => ({ id: `o-${++otherN}`, ...a })) }) });
  assert.strictEqual(res.status, 200);
}
const serverState = async (run) => (await (await fetch(`${run.base}/api/state`)).json()).state;
const playersView = async (run) => (await fetch(`${run.base}/api/players/view`)).json();
const ready = (page) => page.waitFor(`(() => { const p = ${PROBE}; return p && p.ready && p.saved === "Saved" && p; })()`);
const settled = (page) => page.waitFor(`(() => { const p = ${PROBE}; return p && p.saved === "Saved" && p.pending === 0 && p; })()`);
async function tap(page, sel) {
  const r = await page.click(sel);
  assert.ok(r.inView && r.hit, `click ${sel}: ${q(r)}`);
}
async function open(page, run) {
  await page.goto(`${run.base}/?probe=1`);
  await ready(page);
  await tap(page, '#endBtn');
  await page.waitFor(`(() => { const p = ${PROBE}; return p && p.endOfNight && p.endOfNight.open && p; })()`);
}
const value = (page, sel) => page.evaluate(`(() => { const e = document.querySelector(${q(sel)}); return e ? e.value : null; })()`);
const whereBox = (pc) => `#endPanel [data-ewhere=${q(pc)}]`;
const noteBox = (pc) => `#endPanel [data-enote=${q(pc)}]`;
const waitFile = async (file, re) => {
  const end = Date.now() + 8000;
  let t = '';
  while (Date.now() < end) {
    try { t = fs.readFileSync(file, 'utf8'); } catch { /* not there yet */ }
    if (re.test(t)) return t;
    await new Promise((r) => { setTimeout(r, 60); });
  }
  assert.fail(`the Table Log never matched ${re}: ${t}`);
};
// Ada placed at the Plan's first beat by another tab, before the page opens; Ben nowhere
async function placeAda(run) {
  const b = run.model.beats.find((x) => !x.contingency && !(x.spots && x.spots.length > 1));
  await fromOther(run, [{ type: 'move', pc: ADA, to: { beat: b.key, spot: null, title: b.title } }]);
  const n = b.place && ((run.model.placeNotes || {})[b.place] || (run.model.notes || {})[b.place]);
  return (n && (n.title || (n.named && n.name))) || b.title;
}

describe('End of night (spec 5.7)', { skip: browserSkip() }, () => {
  it('End of night prefills where each PC was placed', async () => {
    const run = await start('coc-7e');
    const where = await placeAda(run);
    assert.ok(where);
    await withPage({}, async (page) => {
      await open(page, run);
      assert.strictEqual(await value(page, whereBox(ADA)), where);
      assert.strictEqual(await value(page, whereBox(BEN)), '', 'not placed: an empty box');
      assert.strictEqual((await page.evaluate(PROBE)).endOfNight.rows, 2);
      assert.deepStrictEqual((await page.evaluate(PROBE)).errors, []);
    });
  });

  it('a note per PC is saved', async () => {
    const run = await start('coc-7e');
    const where = await placeAda(run);
    await withPage({}, async (page) => {
      await open(page, run);
      await tap(page, noteBox(ADA));
      await page.type('wounded');
      await tap(page, whereBox(BEN));
      await page.type('in the crypt');
      await tap(page, '#eSave');
      await settled(page);
      assert.strictEqual((await page.evaluate(PROBE)).endOfNight.open, false, 'Save closes it');
      const st = await serverState(run);
      assert.deepStrictEqual(st.end.notes, { [ADA]: 'wounded' });
      assert.deepStrictEqual(st.end.where, { [BEN]: 'in the crypt' }, 'the placing left as it was stays a hint');
      await waitFile(path.join(run.vault, LOG), new RegExp(`- \\[\\[Ada Moss\\]\\]: .*${where.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}.*; the GM's note: wounded\\n- \\[\\[Ben Hart\\]\\]: in the crypt \\(the GM's word\\)`));
      // opened again, it shows what was saved
      await tap(page, '#endBtn');
      await page.waitFor(`(() => { const p = ${PROBE}; return p && p.endOfNight.open && p; })()`);
      assert.strictEqual(await value(page, noteBox(ADA)), 'wounded');
      assert.strictEqual(await value(page, whereBox(BEN)), 'in the crypt');
      assert.deepStrictEqual((await page.evaluate(PROBE)).errors, []);
    });
  });

  it('a CoC reminder goes up on the players\' screen with one click and comes down', async () => {
    const run = await start('coc-7e');
    await placeAda(run);
    await withPage({}, async (page) => {
      await open(page, run);
      const luck = run.model.endOfNight.reminders.find((r) => r.id === 'luck');
      assert.ok(!('reminder' in await playersView(run)));
      await tap(page, '#endPanel [data-erem-up="luck"]');
      await settled(page);
      assert.deepStrictEqual((await playersView(run)).reminder, { text: luck.text });
      assert.strictEqual((await page.evaluate(PROBE)).endOfNight.reminder, 'luck');
      await page.waitFor('!!document.querySelector(\'#endPanel [data-erem-down="luck"]\')');
      await tap(page, '#endPanel [data-erem-down="luck"]');
      await settled(page);
      assert.ok(!('reminder' in await playersView(run)), 'taken down');
      // the development phase is its own button, pressed when the GM says it is a chapter's end
      await page.waitFor('!!document.querySelector(\'#endPanel [data-erem-up="development"]\')');
      await tap(page, '#endPanel [data-erem-up="development"]');
      await settled(page);
      assert.match((await playersView(run)).reminder.text, /^Chapter's end: development phase/);
      // the players' own page draws it as a card
      await page.goto(`${run.base}/players`);
      await page.waitFor('!!document.querySelector("#screen .remind .rh")');
      assert.match(await page.evaluate('document.querySelector("#screen .remind .rh").textContent'), /development phase/);
    });
  });

  it('a notice put up from End of night shows on the Stage panel, and comes down from there (#1035)', async () => {
    const run = await start('coc-7e');
    await placeAda(run);
    await withPage({}, async (page) => {
      await open(page, run);
      const luck = run.model.endOfNight.reminders.find((r) => r.id === 'luck');
      const frameCard = 'document.querySelector("#screen iframe").contentDocument.querySelector(".remind")';
      assert.strictEqual(await page.evaluate(`!!${frameCard}`), false, 'nothing up yet');
      await tap(page, '#endPanel [data-erem-up="luck"]');
      await settled(page);
      // the Stage panel draws it as the players see it ...
      await page.waitFor(`!!${frameCard}`);
      assert.match(await page.evaluate(`${frameCard}.textContent`), new RegExp(luck.text.split('\n')[0].slice(0, 12).replace(/[^\w ]/g, '.')));
      // ... and carries its own take-down, with End of night closed
      await tap(page, '#endPanel #eClose');
      await page.waitFor('!!document.querySelector("#screen [data-remind-down]")');
      await tap(page, '#screen [data-remind-down]');
      await settled(page);
      assert.ok(!('reminder' in await playersView(run)), 'taken down from the Stage panel');
      await page.waitFor(`!${frameCard} && !document.querySelector("#screen [data-remind-down]")`);
    });
  });

  it('a notice on a phone is sized to the screen: not the TV\'s type, not a word to a line (#1034)', async () => {
    const run = await start('coc-7e');
    await placeAda(run);
    await fromOther(run, [{ id: 'rm1', type: 'remind', item: { id: 'luck' } }]);
    await withPage({ width: 390, height: 844 }, async (page) => {
      await page.goto(`${run.base}/players`);
      await page.waitFor('!!document.querySelector("#screen .remind .rh")');
      const m = await page.evaluate(`(() => { const c = document.querySelector('#screen .remind'); const li = c.querySelector('.rh');
        const lh = parseFloat(getComputedStyle(li).lineHeight); const r = li.getBoundingClientRect(); const cr = c.getBoundingClientRect();
        return { font: parseFloat(getComputedStyle(li).fontSize), lines: Math.round(r.height / lh), card: Math.round(cr.width), vw: innerWidth, h: Math.round(cr.height), vh: innerHeight, over: cr.left < 0 || cr.right > innerWidth }; })()`);
      assert.ok(m.font <= 26, `type sized to a phone: ${JSON.stringify(m)}`);
      assert.ok(m.lines <= 6, `the line wraps on words, not one to a line: ${JSON.stringify(m)}`);
      assert.ok(!m.over && m.h < m.vh, `the card sits on the screen: ${JSON.stringify(m)}`);
    });
    // a notice with a bulleted list (Chapter's end): the list's type is a phone's too
    await fromOther(run, [{ id: 'rm2', type: 'remind', item: { id: 'development' } }]);
    await withPage({ width: 390, height: 844 }, async (page) => {
      await page.goto(`${run.base}/players`);
      await page.waitFor('!!document.querySelector("#screen .remind li")');
      const m = await page.evaluate(`(() => { const c = document.querySelector('#screen .remind'); const li = c.querySelector('li'); const cr = c.getBoundingClientRect();
        return { font: parseFloat(getComputedStyle(li).fontSize), card: Math.round(cr.width), vw: innerWidth, over: cr.left < 0 || cr.right > innerWidth }; })()`);
      assert.ok(m.font <= 20, `the list sized to a phone: ${JSON.stringify(m)}`);
      assert.ok(!m.over, `the card sits on the screen: ${JSON.stringify(m)}`);
    });
  });

  it('closing it unsaved changes nothing', async () => {
    const run = await start('coc-7e');
    await placeAda(run);
    await withPage({}, async (page) => {
      await open(page, run);
      const before = await serverState(run);
      await tap(page, noteBox(ADA));
      await page.type('lost');
      await tap(page, '#eClose');
      await page.waitFor(`(() => { const p = ${PROBE}; return p && !p.endOfNight.open && p; })()`);
      await settled(page);
      const now = await serverState(run);
      assert.deepStrictEqual(now.end, before.end);
      assert.strictEqual(now.rev, before.rev, 'nothing was sent');
      // opened again: the typed note is gone
      await tap(page, '#endBtn');
      await page.waitFor(`(() => { const p = ${PROBE}; return p && p.endOfNight.open && p; })()`);
      assert.strictEqual(await value(page, noteBox(ADA)), '');
    });
  });

  // CodeRabbit (PR #1014): a draft typed for one session never goes in as another's. `stateId=x` is a page for another
  // session (tests only); its first act is answered 409 and the page reloads onto the server's, closing the draft unsaved
  it('a draft for another session is closed unsaved when the page moves to this one', async () => {
    const run = await start('coc-7e');
    await placeAda(run);
    await withPage({}, async (page) => {
      await page.goto(`${run.base}/?probe=1&stateId=x`);
      await ready(page);
      await tap(page, '#endBtn');
      await page.waitFor(`(() => { const p = ${PROBE}; return p && p.endOfNight && p.endOfNight.open && p; })()`);
      await tap(page, noteBox(ADA));
      await page.type('from the other session');
      await tap(page, '#endPanel [data-erem-up]'); // the page's first act: answered 409 session
      const p = await page.waitFor(`(() => { const p = ${PROBE}; return p && p.notes.some((n) => n.startsWith('End of night closed unsaved')) && p; })()`);
      assert.strictEqual(p.endOfNight.open, false);
      await settled(page);
      const st = await serverState(run);
      assert.deepStrictEqual(st.end.notes || {}, {}, 'nothing of the draft was saved');
      await tap(page, '#endBtn');
      await page.waitFor(`(() => { const p = ${PROBE}; return p && p.endOfNight.open && p; })()`);
      assert.strictEqual(await value(page, noteBox(ADA)), '', 'opened again: a fresh draft');
      assert.deepStrictEqual((await page.evaluate(PROBE)).errors, []);
    });
  });

  it('nothing in the panel asks for HP, Sanity or Luck', async () => {
    for (const system of ['coc-7e', 'dnd-5e-2024', 'gurps-4e']) {
      const run = await start(system);
      await withPage({}, async (page) => {
        await open(page, run);
        if (run.model.endOfNight.award) {
          // the award's per-PC boxes are open too
          await tap(page, '#ePerPc');
          await page.waitFor('document.querySelectorAll("#endPanel [data-eaw-pc]").length === 2');
        }
        const labels = await page.evaluate(`Array.from(document.querySelectorAll('#endPanel input, #endPanel select, #endPanel textarea'), (e) => [e.getAttribute('aria-label') || '', e.placeholder || '', e.closest('label') ? e.closest('label').textContent : ''].join(' | '))`);
        assert.ok(labels.length >= 4, `${system}: ${q(labels)}`);
        for (const l of labels) assert.doesNotMatch(l, /\b(HP|hit points|Sanity|SAN|Luck|conditions?|long rest)\b/i, `${system}: ${l}`);
        assert.doesNotMatch(await page.evaluate('document.querySelector("#endPanel").textContent'), /long rest|hit points/i);
      });
    }
  });

  it('an award for the party, with one PC\'s own, is saved and written', async () => {
    const run = await start('gurps-4e');
    await withPage({}, async (page) => {
      await open(page, run);
      await tap(page, '#eParty');
      await page.type('3');
      await tap(page, '#ePerPc');
      await page.waitFor(`!!document.querySelector(${q(`[data-eaw-pc="${BEN}"]`)})`);
      assert.strictEqual(await value(page, '#eParty'), '3', 'per PC keeps the party\'s amount');
      await tap(page, `[data-eaw-pc="${BEN}"]`);
      await page.type('4');
      await tap(page, '#eSave');
      await settled(page);
      assert.deepStrictEqual((await serverState(run)).end.award, { unit: 'cp', party: 3, byPc: { [BEN]: 4 } });
      await waitFile(path.join(run.vault, LOG), /## Advancement\n\n- \[\[Ada Moss\]\]: 3 cp\n- \[\[Ben Hart\]\]: 4 cp/);
    });
  });
});
