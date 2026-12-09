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
const { listSessions, pickSession, stateFileFor } = require('../lib/run-sheet/sessions');
const { browserSkip } = require('./helpers/browser');
const { withPage } = require('./helpers/cdp');
const { copyFixture, removeFixture } = require('./helpers/systems-fixture');
const { copyRecordFixture } = require('./helpers/record-fixture');
const { writeSettings } = require('./helpers/vault-files');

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

// Any vault: a Plan session of a fixture, or the record fixture's next session (`drop` takes Wrap-Ups away)
async function startAt({ fixture, session, party, record = false, drop = [], edit } = {}) {
  const vault = record ? copyRecordFixture({ drop }) : copyFixture(fixture);
  made.push(vault);
  if (edit) edit(vault);
  let t;
  if (record) {
    const picked = pickSession(listSessions(vault), null, vault).session;
    assert.ok(picked && !picked.plan, 'a session with no Plan');
    const { file, stateId } = stateFileFor(vault, picked);
    t = createTableServer({ vaultPath: vault, session: picked, stateFile: file, stateId, deps: { delayMs: 20, log: () => {} } });
  } else {
    const picked = pickSession(listSessions(vault), session, vault);
    assert.ok(picked.session, picked.error);
    t = createTableServer({ vaultPath: vault, session: picked.session, party, deps: { delayMs: 20, log: () => {} } });
  }
  const port = await listenLocal(t.server, 0);
  servers.push(t);
  const base = `http://127.0.0.1:${port}`;
  return { ...t, base, model: (await (await fetch(`${base}/api/model`)).json()).model };
}
const COC = { fixture: 'run-sheet-coc', session: 'Session 01 - Fog Bound', party: ['Characters/PCs/Iris Calder.md'] };
const COC_PLAN = 'Chapters/Chapter 1/Sessions/Session 01/Session 01 - Fog Bound - Plan.md';
const W13 = 'Chapters/Chapter 3/Sessions/Session 13/Session 13 - Unlit - Wrap-Up.md';
const W14 = 'Chapters/Chapter 3/Sessions/Session 14/Session 14 - Ledger - Wrap-Up.md';
async function readMode(page) {
  await tap(page, '#mRead');
  await page.waitFor('!!document.querySelector("#read .toc button")');
  return page.evaluate('Array.from(document.querySelectorAll("#read .toc button.h2"), (b) => b.textContent.trim())');
}

const ready = (page) => page.waitFor(`(() => { const p = ${PROBE}; return p && p.ready && p.saved === "Saved" && p; })()`);
async function open(page, run) {
  await page.goto(`${run.base}/?probe=1`);
  return ready(page);
}
// a real click once the target is under its own centre and has stopped moving: on a slow machine a redraw or a layout
// still settling can leave it covered or moving for a moment (macOS CI missed a click so)
async function tap(page, sel) {
  await page.evaluate('window.__tapAt = null');
  await page.waitFor(`(() => { const e = document.querySelector(${q(sel)}); if (!e) return false; e.scrollIntoView({ block: 'nearest' });
    const r = e.getBoundingClientRect(); const k = ${q(sel)} + '@' + Math.round(r.x) + ',' + Math.round(r.y); const same = window.__tapAt === k; window.__tapAt = k;
    const t = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2); return same && !!t && (t === e || e.contains(t)); })()`);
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
      // opening a hit closes the results: the box empties back to tonight's people
      await page.waitFor(`(() => { const p = ${PROBE}; return p.find.q === "" && !document.getElementById("findIn").value && !document.querySelector("#findRows .fchip.hl"); })()`);
      // ArrowUp goes back
      await tap(page, '#findIn');
      await page.type('Brother');
      await page.waitFor(`(() => { const p = ${PROBE}; return p.find.q === "Brother" && !p.find.busy && p.find.rows.length >= 2; })()`);
      await page.key('ArrowDown');
      await page.key('ArrowDown');
      await page.waitFor(`document.querySelector("#findRows .fchip.hl [data-open]") && document.querySelector("#findRows .fchip.hl [data-open]").dataset.open === ${q(hits[1])}`);
      await page.key('ArrowUp');
      await page.waitFor(`document.querySelector("#findRows .fchip.hl [data-open]").dataset.open === ${q(hits[0])}`);
      assert.deepStrictEqual((await page.evaluate(PROBE)).errors, []);
    });
  });

  it('a note shows its Connections, secret links included, and never on the players\' screen; a person\'s note says last at X', async () => {
    const run = await start({ edit: (v) => {
      fs.writeFileSync(path.join(v, PATRON), '---\nname: Secret Patron\ntype: npc\npublish: false\n---\n\nPays for everything.\n');
      const f = path.join(v, ASH);
      fs.writeFileSync(f, fs.readFileSync(f, 'utf8').replace(/^---\r?\n/, '---\nrelationships:\n  - target: "[[Secret Patron]]"\n    type: employed_by\n    gm_only: true\n'));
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
      const order = await page.evaluate('Array.from(document.querySelector("#noteView").children, (c) => (c.className || c.id).split(" ")[0])');
      assert.ok(order.indexOf('nvbody') >= 0 && order.indexOf('cx') > order.indexOf('nvbody'), q(order));
      await page.waitFor('document.querySelector("#noteView .cx.cx-live")');
      const cx = await text(page, '#noteView .cx');
      assert.match(cx, /^Connections/);
      assert.match(cx, /Secret Patron/, 'a gm-only tie shows on the GM\'s screen');
      assert.match(cx, /GM-only/, 'and says so');
      // its link opens that note
      assert.ok(await page.evaluate(`!!document.querySelector(${q(`#noteView .cx a[href=${q(`#note=${encodeURIComponent(PATRON)}`)}]`)})`));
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

  // #1022: the site's own section, in the layout the vault asks of its site, and a name in it opens that note in every one
  for (const mode of ['tree', 'web', 'cards']) {
    it(`Connections in the vault's ${mode} layout: drawn by the site's script, GM-only ties marked, a name opens its note`, async () => {
      const run = await start({ edit: (v) => {
        writeSettings(v, { 'player_site.features.connections': mode });
        fs.writeFileSync(path.join(v, PATRON), '---\nname: Secret Patron\ntype: npc\npublish: false\n---\n\nPays for everything.\n');
        const f = path.join(v, ASH);
        fs.writeFileSync(f, fs.readFileSync(f, 'utf8').replace(/^---\r?\n/, '---\nrelationships:\n  - target: "[[Secret Patron]]"\n    type: employed_by\n    gm_only: true\n  - target: "[[Lucan Grey]]"\n    type: allied_with\n    tone: hostile\n'));
      } });
      await withPage({}, async (page) => {
        await open(page, run);
        await tap(page, '#findIn');
        await page.type('Brother Ash');
        await page.waitFor(`!!document.querySelector(${q(`#findRows [data-open=${q(ASH)}]`)})`);
        await tap(page, `#findRows [data-open=${q(ASH)}]`);
        await page.waitFor('!!document.querySelector("#noteView .cx.cx-live .cx-app")');
        assert.strictEqual(await page.evaluate('document.querySelector("#noteView .cx").dataset.cxMode'), mode);
        const drawn = await text(page, '#noteView .cx-app');
        assert.match(drawn, /Lucan Grey/);
        assert.match(drawn, /hostile/i, 'a tone is warm, hostile or neutral');
        // the plain list is out of the way once the script has drawn
        assert.strictEqual(await page.evaluate('getComputedStyle(document.querySelector("#noteView .cx-plain")).display'), 'none');
        // a name opens its note (the panel shows that note, not Brother Ash)
        const sel = `#noteView .cx-app a[href=${q(`#note=${encodeURIComponent('Characters/NPCs/Lucan Grey.md')}`)}]`;
        await page.waitFor(`!!document.querySelector(${q(sel)})`);
        await tap(page, sel);
        await page.waitFor(`(() => { const p = ${PROBE}; return p.find.open && p.find.open.path === "Characters/NPCs/Lucan Grey.md" && p.find.open.loaded; })()`);
        assert.deepStrictEqual((await page.evaluate(PROBE)).errors, []);
      });
    });
  }

  // the site's script is loaded once: opening note after note adds no observers or listeners, and lets go of sections that left
  // the first touch on an unselected tree row shows its line and does not follow it; the second does (no touch helper in
  // the browser harness: the touch's pointerdown and its click are sent as the page would get them)
  it('a first touch on a Connections row shows its line without opening the note; the second touch opens it', async () => {
    const run = await start({ edit: (v) => {
      writeSettings(v, { 'player_site.features.connections': 'tree' });
      const f = path.join(v, ASH);
      fs.writeFileSync(f, fs.readFileSync(f, 'utf8').replace(/^---\r?\n/, '---\nrelationships:\n  - target: "[[Lucan Grey]]"\n    type: allied_with\n    description: Old friends.\n'));
    } });
    await withPage({}, async (page) => {
      await open(page, run);
      await tap(page, '#findIn');
      await page.type('Brother Ash');
      await page.waitFor(`!!document.querySelector(${q(`#findRows [data-open=${q(ASH)}]`)})`);
      await tap(page, `#findRows [data-open=${q(ASH)}]`);
      await page.waitFor('!!document.querySelector("#noteView .cx.cx-live a.cx-name, #noteView .cx.cx-live .cx-app a[data-cx-i]")');
      const touch = `(() => { const a = document.querySelector("#noteView .cx-app a[data-cx-i], #noteView .cx-app [data-cx-i] a, #noteView .cx-app a.cx-name");
        a.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, pointerType: "touch" }));
        a.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, detail: 1 })); })()`;
      await page.evaluate(touch);
      await page.sleep(300);
      assert.strictEqual((await page.evaluate(PROBE)).find.open.path, ASH, 'the first touch did not open the note');
      assert.match(await text(page, '#noteView .cx-app'), /Old friends\./, 'it showed the tie\'s line');
      await page.evaluate(touch);
      await page.waitFor(`(${PROBE}).find.open.path === "Characters/NPCs/Lucan Grey.md"`);
    });
  });

  it('opening several notes in a row leaves the Connections script\'s observers and listeners where they were', async () => {
    const run = await start({ edit: (v) => {
      const f = path.join(v, ASH);
      fs.writeFileSync(f, fs.readFileSync(f, 'utf8').replace(/^---\r?\n/, '---\nrelationships:\n  - target: "[[Lucan Grey]]"\n    type: allied_with\n'));
    } });
    await withPage({}, async (page) => {
      await open(page, run);
      await page.evaluate(`(() => {
        const c = window.__cx = { mo: 0, ro: 0, roLive: 0, win: 0 };
        const MO = window.MutationObserver; window.MutationObserver = class extends MO { constructor(f) { super(f); c.mo++; } };
        const RO = window.ResizeObserver;
        window.ResizeObserver = class extends RO { constructor(f) { super(f); c.ro++; } observe(e) { if (e.classList && e.classList.contains('cx-app')) { this.__cx = true; c.roLive++; } return super.observe(e); } disconnect() { if (this.__cx) { this.__cx = false; c.roLive--; } return super.disconnect(); } };
        const add = window.addEventListener.bind(window); window.addEventListener = (...a) => { c.win++; return add(...a); };
      })()`);
      const openNote = async (rel, name) => {
        await tap(page, '#findIn');
        await page.type(name);
        await page.waitFor(`!!document.querySelector(${q(`#findRows [data-open=${q(rel)}]`)})`);
        await tap(page, `#findRows [data-open=${q(rel)}]`);
        await page.waitFor(`(() => { const p = ${PROBE}; return p.find.open && p.find.open.path === ${q(rel)} && p.find.open.loaded && !!document.querySelector("#noteView .cx.cx-live .cx-app"); })()`);
      };
      const LUCAN = 'Characters/NPCs/Lucan Grey.md';
      await openNote(ASH, 'Brother Ash');
      const first = await page.evaluate('JSON.stringify(window.__cx)');
      for (const [rel, name] of [[LUCAN, 'Lucan Grey'], [ASH, 'Brother Ash'], [LUCAN, 'Lucan Grey'], [ASH, 'Brother Ash']]) await openNote(rel, name);
      const after = JSON.parse(await page.evaluate('JSON.stringify(window.__cx)'));
      const was = JSON.parse(first);
      assert.strictEqual(after.mo, was.mo, 'no new MutationObserver');
      assert.strictEqual(after.win, was.win, 'no new window listener');
      assert.ok(after.roLive <= 1, `size observers on live sections only: ${JSON.stringify(after)}`);
      assert.strictEqual(await page.evaluate('document.querySelectorAll("#noteView .cx-app").length'), 1);
      assert.deepStrictEqual((await page.evaluate(PROBE)).errors, []);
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

  it('If you run long leaves out an empty row, and is not there with nothing to list', async () => {
    // a Plan with a contingency but no next Plan and no unplayed scenes: only the contingencies row
    const coc = await startAt(COC);
    await withPage({}, async (page) => {
      await open(page, coc);
      const toc = await readMode(page);
      assert.strictEqual(toc[toc.length - 1], 'If you run long');
      const t = await text(page, '#read section.runlong');
      assert.match(t, /Tonight's contingencies/);
      assert.ok(!/Next Plan|Unplayed scenes|none|not written/.test(t), t);
    });
    // the same Plan with its contingency taken away: nothing to list, no section
    const bare = await startAt({ ...COC, edit: (v) => {
      const f = path.join(v, COC_PLAN);
      fs.writeFileSync(f, fs.readFileSync(f, 'utf8').replace(/## Contingency Scenes[\s\S]*?(?=## PC Roster)/, ''));
    } });
    assert.ok(!bare.model.beats.some((b) => b.contingency), 'no contingency left');
    // and a session from the record, nothing to list either
    const rec = await startAt({ record: true });
    for (const run of [bare, rec]) {
      await withPage({}, async (page) => {
        await open(page, run);
        const toc = await readMode(page);
        assert.ok(!toc.includes('If you run long'), JSON.stringify(toc));
        assert.strictEqual(await page.evaluate('!!document.querySelector("#read section.runlong")'), false);
        assert.deepStrictEqual((await page.evaluate(PROBE)).errors, []);
      });
    }
  });
});

describe('a session from the record says what it runs on (global constraint: never "no Plan")', { skip: browserSkip() }, () => {
  it('neither the Table nor Read, nor the tab, says "no Plan": a record session and one with no record yet', async () => {
    const withRecord = await startAt({ record: true });
    const noRecord = await startAt({ record: true, drop: [W13, W14] });
    assert.ok(!noRecord.model.plan && noRecord.model.record, 'a session with no Plan and no record yet');
    for (const run of [withRecord, noRecord]) {
      await withPage({}, async (page) => {
        await open(page, run);
        await page.waitFor('document.querySelector("#cards") && document.querySelector("#cards").textContent.trim().length > 0');
        const table = await page.evaluate('document.title + "\\n" + document.body.innerText');
        assert.ok(!/no Plan/i.test(table), table);
        await readMode(page);
        const toc = await page.evaluate('Array.from(document.querySelectorAll("#read .toc button.h2"), (b) => b.dataset.sec)');
        for (const i of toc) {
          await tap(page, `#read .toc button.h2[data-sec="${i}"]`);
          const read = await page.evaluate('document.getElementById("read").innerText');
          assert.ok(!/no Plan/i.test(read), read);
        }
        assert.deepStrictEqual((await page.evaluate(PROBE)).errors, []);
      });
    }
  });
});

// The Wings' Find and the note bar, back to the prototype (rework L2, L8, L14)
describe('Find\'s + with no scene chosen, its chips, and the note bar\'s last note', { skip: browserSkip() }, () => {
  const HARL = 'Characters/NPCs/Harl Brannock.md';
  const CORVIN = 'Characters/NPCs/Corvin Tash.md';
  const DOCK = 'Locations/Dock Row.md';
  const F = `(${PROBE}).find`;
  async function typeInFind(page, words) {
    await tap(page, '#findIn');
    await page.type(words);
    await page.waitFor(`${F}.q === ${q(words)} && ${F}.busy === false`);
  }
  const settled = (page) => page.waitFor(`(() => { const p = ${PROBE}; return p && p.pending === 0 && p.saved === "Saved"; })()`);

  it('+ on a person with no scene chosen opens a scene at their last known place with them in it; no known place, the notice', async () => {
    const run = await startAt({ record: true });
    assert.strictEqual(run.model.record.peopleAt[HARL], DOCK, 'the record leaves Harl at Dock Row');
    assert.ok(!run.model.record.peopleAt[CORVIN], 'and Corvin nowhere');
    await withPage({}, async (page) => {
      await open(page, run);
      assert.strictEqual((await page.evaluate(PROBE)).scenes.sel, null);
      await typeInFind(page, 'Corvin');
      await tap(page, `#find [data-hit=${q(CORVIN)}] [data-add]`);
      await page.waitFor('(document.getElementById("notices").textContent || "").includes("Choose a scene")');
      assert.strictEqual((await page.evaluate(PROBE)).scenes.sel, null, 'no scene made for him');
      await page.key('Escape');
      await typeInFind(page, 'Harl');
      await tap(page, `#find [data-hit=${q(HARL)}] [data-add]`);
      await page.waitFor(`!!(${PROBE}).scenes.sel`);
      await settled(page);
      const key = (await page.evaluate(PROBE)).scenes.sel;
      const st = (await getState(run)).state;
      assert.strictEqual(st.scenes[key].place, DOCK);
      assert.strictEqual(st.scenes[key].made, 'table');
      assert.ok(st.scenes[key].people.includes(HARL), q(st.scenes[key]));
      assert.ok(!st.panels[key], 'nothing put up for the players');
    });
  });

  it('a person\'s picture is round and a place\'s square', async () => {
    const run = await startAt({ record: true });
    await withPage({}, async (page) => {
      await open(page, run);
      await typeInFind(page, 'Harl');
      const r = (p) => page.evaluate(`getComputedStyle(document.querySelector('#find [data-hit=${q(p)}] .pic')).borderRadius`);
      assert.strictEqual(await r(HARL), '50%');
      await page.key('Escape');
      await typeInFind(page, 'Dock');
      assert.strictEqual(await r(DOCK), '6px');
    });
  });

  it('the note bar shows the last note filed beside the box', async () => {
    const run = await startAt({ record: true });
    await withPage({}, async (page) => {
      await open(page, run);
      assert.strictEqual(await text(page, '#lastNote'), '');
      await tap(page, '#noteIn');
      await page.type('The bell rings twice.');
      await page.key('Enter');
      await page.waitFor('document.getElementById("lastNote").textContent === "Last: The bell rings twice."');
      const [boxR, lastR] = [await page.box('#noteIn'), await page.box('#lastNote')];
      assert.ok(lastR.x >= boxR.x + boxR.width && Math.abs(lastR.y - boxR.y) < boxR.height, `beside the box: ${q([boxR, lastR])}`);
      assert.strictEqual(await page.evaluate('document.getElementById("noteIn").value'), '', 'the box is ready for the next');
    });
  });
});
