'use strict';
// Find and the note on the right, the small things kept (one run sheet spec 5.10; Appendix A 3.11, 3.12, 3.22, 3.29), in a
// real browser against the real server, by real input only (helpers/cdp.js clicks and keys), never dispatchEvent or
// .click() (the crew box: run-sheet-stage-crew-browser.test.js):
// - Find's arrow keys move a highlight through its hits; Enter opens the highlighted note
// - a note's Connections (secret links included) under its text, never on the players' screen; a person's "last at"
// - Read ends with If you run long
const { describe, it, after } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { createTableServer, listenLocal } = require('../lib/run-sheet/server');
const { listSessions, pickSession } = require('../lib/run-sheet/sessions');
const { browserSkip } = require('./helpers/browser');
const { withPage } = require('./helpers/cdp');
const { copyFixture, removeFixture } = require('./helpers/systems-fixture');

const PROBE = 'JSON.parse(document.body.dataset.probe || "null")';
const q = (v) => JSON.stringify(v);
const ADA = 'Characters/PCs/Ada Moss.md';
const BEN = 'Characters/PCs/Ben Hart.md';
const ASH = 'Characters/NPCs/Brother Ash.md';
const PATRON = 'Characters/NPCs/Secret Patron.md';

const made = [];
const servers = [];
after(async () => {
  for (const t of servers) { try { await t.close(); } catch { /* closed already */ } }
  for (const d of made) removeFixture(d);
});

async function start({ edit } = {}) {
  const vault = copyFixture('run-sheet-app');
  made.push(vault);
  if (edit) edit(vault);
  const picked = pickSession(listSessions(vault), 'Session 02 - The Test', vault);
  assert.ok(picked.session, picked.error);
  const t = createTableServer({ vaultPath: vault, session: picked.session, party: [ADA, BEN], deps: { delayMs: 20, log: () => {} } });
  const port = await listenLocal(t.server, 0);
  servers.push(t);
  const base = `http://127.0.0.1:${port}`;
  const model = (await (await fetch(`${base}/api/model`)).json()).model;
  return { ...t, base, model };
}

const ready = (page) => page.waitFor(`(() => { const p = ${PROBE}; return p && p.ready && p.saved === "Saved" && p; })()`);
async function open(page, run) {
  await page.goto(`${run.base}/?probe=1`);
  return ready(page);
}
async function tap(page, sel) {
  const r = await page.click(sel);
  assert.ok(r.inView && r.hit, `click ${sel}: ${q(r)}`);
}
const getState = async (run) => (await fetch(`${run.base}/api/state`)).json();
let otherN = 0;
async function fromOther(run, actions) {
  const { stateId, rev } = await getState(run);
  const res = await fetch(`${run.base}/api/actions`, { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ stateId, base: rev, clientId: 'other-tab', actions: actions.map((a) => ({ id: `o-${++otherN}`, ...a })) }) });
  assert.strictEqual(res.status, 200);
  const body = await res.json();
  assert.deepStrictEqual(body.rejected || [], [], 'every set-up action applied');
}
const text = (page, sel) => page.evaluate(`(() => { const e = document.querySelector(${q(sel)}); return e ? e.textContent.replace(/\\s+/g, ' ').trim() : null; })()`);

describe('Find\'s keys and the note on the right (spec 5.10)', { skip: browserSkip() }, () => {
  it('Find: ArrowDown twice and Enter opens the second hit', async () => {
    const run = await start();
    await withPage({}, async (page) => {
      await open(page, run);
      await tap(page, '#findIn');
      await page.type('Brother');
      await page.waitFor(`(() => { const p = ${PROBE}; return p.find.q === "Brother" && !p.find.busy && p.find.rows.length >= 2; })()`);
      const hits = await page.evaluate('Array.from(document.querySelectorAll("#findRows [data-open]"), (e) => e.dataset.open)');
      assert.ok(hits.length >= 2, q(hits));
      await page.key('ArrowDown');
      await page.waitFor(`document.querySelector("#findRows .fchip.hl [data-open]") && document.querySelector("#findRows .fchip.hl [data-open]").dataset.open === ${q(hits[0])}`);
      await page.key('ArrowDown');
      await page.waitFor(`document.querySelector("#findRows .fchip.hl [data-open]").dataset.open === ${q(hits[1])}`);
      assert.strictEqual(await page.evaluate('document.activeElement.id'), 'findIn', 'the caret stays in the box');
      await page.key('Enter');
      await page.waitFor(`(() => { const p = ${PROBE}; return p.find.open && p.find.open.path === ${q(hits[1])} && p.find.open.loaded; })()`);
      // ArrowUp goes back
      await tap(page, '#findIn');
      await page.key('ArrowUp');
      await page.waitFor(`document.querySelector("#findRows .fchip.hl [data-open]").dataset.open === ${q(hits[0])}`);
      assert.deepStrictEqual((await page.evaluate(PROBE)).errors, []);
    });
  });

  it('a note shows its Connections, secret links included, and never on the players\' screen; a person\'s note says last at X', async () => {
    const run = await start({ edit: (v) => {
      fs.writeFileSync(path.join(v, PATRON), '---\nname: Secret Patron\ntype: npc\npublish: false\n---\n\nPays for everything.\n');
      const f = path.join(v, ASH);
      fs.writeFileSync(f, fs.readFileSync(f, 'utf8').replace(/^---\n/, '---\nrelationships:\n  - target: "[[Secret Patron]]"\n    type: employed_by\n    gm_only: true\n'));
    } });
    const gate = run.model.beats[0];
    await withPage({}, async (page) => {
      await open(page, run);
      await tap(page, '#findIn');
      await page.type('Brother Ash');
      await page.waitFor(`!!document.querySelector(${q(`#findRows [data-open=${q(ASH)}]`)})`);
      await tap(page, `#findRows [data-open=${q(ASH)}]`);
      await page.waitFor('!!document.querySelector("#noteView .cx")');
      // under the note's own text
      const order = await page.evaluate('Array.from(document.querySelector("#noteView").children, (c) => c.className || c.id)');
      assert.ok(order.indexOf('nvbody') >= 0 && order.indexOf('cx') > order.indexOf('nvbody'), q(order));
      const cx = await text(page, '#noteView .cx');
      assert.match(cx, /^Connections/);
      assert.match(cx, /Secret Patron/, 'a gm-only tie shows on the GM\'s screen');
      // its link opens that note
      assert.ok(await page.evaluate(`!!document.querySelector(${q(`#noteView .cx a[data-note=${q(PATRON)}]`)})`));
      // the note's own location, read-only, its link a note link
      assert.strictEqual(await text(page, '#noteView .nvlast'), 'The note says: last at The Gate');
      await tap(page, '#noteView .nvlast a[data-note]');
      await page.waitFor(`(${PROBE}).find.open.path === "Locations/The Gate.md"`);
      assert.strictEqual(await page.evaluate('!!document.querySelector("#noteView .nvlast")'), false, 'a place has no "last at"');
      assert.deepStrictEqual((await page.evaluate(PROBE)).errors, []);
    });
    // the players' screen with Brother Ash on it: his name, never his connections
    await fromOther(run, [{ type: 'move', pc: ADA, to: { beat: gate.key, spot: null, title: gate.title } },
      { type: 'show', key: gate.key, group: gate.key, note: ASH, on: true }]);
    await withPage({}, async (page) => {
      await page.goto(`${run.base}/players`);
      await page.waitFor('/Brother Ash/.test(document.body.innerText)');
      const all = await page.evaluate('document.documentElement.outerHTML');
      assert.ok(!/Secret Patron|Connections|employed/i.test(all), 'nothing of the connections reaches the players');
    });
  });

  it('Read ends with If you run long', async () => {
    const run = await start();
    const cont = run.model.beats.find((b) => b.contingency);
    await withPage({}, async (page) => {
      await open(page, run);
      await tap(page, '#mRead');
      await page.waitFor('!!document.querySelector("#read .toc button")');
      const toc = await page.evaluate('Array.from(document.querySelectorAll("#read .toc button.h2"), (b) => b.textContent.trim())');
      assert.strictEqual(toc[toc.length - 1], 'If you run long');
      await tap(page, '#read .toc button.h2:last-of-type');
      await page.waitFor('!!document.querySelector("#read section.runlong:not([hidden])")');
      const t = await text(page, '#read section.runlong');
      assert.match(t, /Next Plan.*Session 03 - Next/);
      assert.match(t, /Unplayed scenes.*The Bell Tower.*Unplayed/);
      assert.match(t, new RegExp(`Tonight's contingencies.*${cont.title}`));
      // the next Plan is a note link: it opens on the right, back at the Table
      assert.ok(await page.evaluate('!!document.querySelector("#read section.runlong a[data-note=\\"Chapters/Chapter 1/Sessions/Session 03/Session 03 - Next - Plan.md\\"]")'));
      // a contingency jumps to its own section
      await tap(page, `#read section.runlong [data-gosec]`);
      await page.waitFor(`(() => { const s = Array.from(document.querySelectorAll("#read .readbody section")).find((x) => !x.hidden); return s && s.querySelector("h2").textContent.trim() === ${q(cont.title)}; })()`);
      assert.deepStrictEqual((await page.evaluate(PROBE)).errors, []);
    });
  });
});
