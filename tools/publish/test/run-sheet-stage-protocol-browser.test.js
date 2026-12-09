'use strict';
// The Stage's protocol probe, record-failure notice and hello settings (one run sheet, Task 1), in a real Chrome against
// the real server, by real input only (helpers/cdp.js clicks and typed keys), never dispatchEvent or .click():
// - the probe says how many requests went to each route, the newest rev another tab wrote, and what was answered but not saved
// - `?probe=1&stateId=x` is a page for another session: its first act is answered 409 and the page reloads onto the server's
// - `record-failed` shows a notice, `record-ok` clears it; a page loaded while the record fails says so at once
// - `players-failed` the same, with `players-ok`
// - a hello carries the vault's settings: a colour changed while the page's event stream was cut restyles the order on reconnect
const { describe, it, after } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createTableServer, listenLocal } = require('../lib/run-sheet/server');
const { listSessions, pickSession } = require('../lib/run-sheet/sessions');
const { applyChanges } = require('../lib/settings/write');
const RS = require('../lib/run-sheet/web/state');
const { browserSkip } = require('./helpers/browser');
const { withPage } = require('./helpers/cdp');
const { copyFixture, removeFixture } = require('./helpers/systems-fixture');

const PROBE = 'JSON.parse(document.body.dataset.probe || "null")';
const APP = path.join(__dirname, 'fixtures', 'run-sheet-app');
const APP_PARTY = ['Characters/PCs/Ada Moss.md', 'Characters/PCs/Ben Hart.md'];
const COC_PARTY = ['Characters/PCs/Iris Calder.md', 'Characters/PCs/Jonas Finch.md', 'Characters/PCs/Mabel Quill.md'];
const q = (v) => JSON.stringify(v);

const made = [];
const servers = [];
after(async () => {
  for (const t of servers) { try { await t.close(); } catch { /* closed already */ } }
  for (const d of made) { try { d(); } catch { /* gone */ } }
});

async function startApp(deps = {}, sessionName = 'Session 02 - The Test') {
  const vault = fs.mkdtempSync(path.join(os.tmpdir(), 'rs-stage-proto-'));
  made.push(() => fs.rmSync(vault, { recursive: true, force: true }));
  fs.cpSync(APP, vault, { recursive: true });
  const picked = pickSession(listSessions(vault), sessionName, vault);
  assert.ok(picked.session, picked.error);
  const t = createTableServer({ vaultPath: vault, session: picked.session, party: APP_PARTY, deps: { delayMs: 20, log: () => {}, ...deps } });
  const port = await listenLocal(t.server, 0);
  servers.push(t);
  return { ...t, vault, base: `http://127.0.0.1:${port}` };
}
async function startCoc() {
  const vault = copyFixture('run-sheet-coc');
  made.push(() => removeFixture(vault));
  const picked = pickSession(listSessions(vault), 'Session 01 - Fog Bound', vault);
  assert.ok(picked.session, picked.error);
  const t = createTableServer({ vaultPath: vault, session: picked.session, party: COC_PARTY, deps: { delayMs: 20, log: () => {} } });
  const port = await listenLocal(t.server, 0);
  servers.push(t);
  const base = `http://127.0.0.1:${port}`;
  const model = (await (await fetch(`${base}/api/model`)).json()).model;
  return { ...t, vault, base, model, key: model.beats[0].key };
}

const api = async (run, method, url, body) => (await fetch(`${run.base}${url}`, {
  method, headers: body ? { 'Content-Type': 'application/json' } : {}, body: body ? JSON.stringify(body) : undefined,
})).json();
const until = (page, test, ms) => page.waitFor(`(() => { const p = ${PROBE}; return p && (${test}) && p; })()`, ms);
const settled = (page) => until(page, 'p.ready && p.saved === "Saved" && p.pending === 0');
async function open(page, run, query = '') {
  await page.goto(`${run.base}/stage?probe=1${query}`);
  return settled(page);
}
async function tap(page, sel) {
  await page.waitFor(`(() => { const e = document.querySelector(${q(sel)}); if (!e) return false; e.scrollIntoView({ block: 'nearest' });
    const b = e.getBoundingClientRect(); const was = window.__tapAt; window.__tapAt = b.top + ',' + b.left;
    return was === window.__tapAt && b.top >= 0 && b.top < innerHeight; })()`);
  const r = await page.click(sel);
  assert.ok(r.inView && r.hit, `click ${sel}: ${q(r)}`);
}
// a jot through the Stage's note box: a real click, the words, Enter
async function jot(page, text) {
  await tap(page, '#noteIn');
  await page.type(text);
  await page.key('Enter');
}

describe('the Stage: protocol probe, record notice, hello settings', { skip: browserSkip() }, () => {
  it('requests counts each route', async () => {
    const run = await startApp({ delayMs: 600000 });
    await withPage({}, async (page) => {
      const p0 = await open(page, run);
      assert.deepStrictEqual(p0.answered, []);
      assert.strictEqual(p0.requests['GET /api/model'], 1);
      assert.strictEqual(p0.requests['GET /api/state'], 1);
      assert.strictEqual(p0.requests['POST /api/actions'], undefined, 'nothing sent yet');
      await jot(page, 'One line');
      const p = await until(page, 'p.requests["POST /api/actions"] === 1 && p.pending === 0');
      assert.strictEqual(p.requests['GET /api/state'], 1, 'a whole state was never fetched again');
      // answered but not saved (the save is far off): the act's id and the rev the server gave it
      assert.deepStrictEqual(p.answered, [{ rev: 1, id: `${p.clientId}-1` }]);
      assert.deepStrictEqual(p.errors, []);
    });
  });

  it('a stale stateId is answered with a 409 session and the page reloads', async () => {
    const run = await startApp();
    await withPage({}, async (page) => {
      await open(page, run, '&stateId=x');
      await jot(page, 'For the other session');
      const p = await until(page, 'p.notes.some((n) => n.startsWith("This page was showing"))');
      assert.ok(p.notes.includes('This page was showing Session 2; it now shows Session 2.'), JSON.stringify(p.notes));
      assert.strictEqual(p.stateId, run.stateId);
      assert.strictEqual(p.pending, 0, 'the other session\'s action is dropped');
      assert.deepStrictEqual(p.errors, []);
    });
  });

  // #1028: the table switched sessions on the port between the page's two reads: the model is the old session's, the
  // state the new one's. The page reads both again until they are one server's, so a jot never lands under another heading
  it('a model and a state from two sessions are never taken together', async () => {
    const run = await startApp();
    const other = await startApp({}, 'Session 03 - Next');
    const old = await api(other, 'GET', '/api/model');
    assert.notStrictEqual(old.stateId, run.stateId);
    await withPage({}, async (page) => {
      await open(page, run, '&stateId=x');
      // the page's next model read is answered by the session that was on the port a moment before
      await page.evaluate(`(() => { const real = window.fetch; let once = false;
        window.fetch = async (url, opt) => {
          if (!once && url === '/api/model') { once = true; window.__oldModel = true; return new Response(${q(JSON.stringify(old))}, { status: 200, headers: { 'Content-Type': 'application/json' } }); }
          return real(url, opt);
        }; })()`);
      await jot(page, 'For the other session');
      const p = await until(page, 'p.notes.some((n) => n.startsWith("This page was showing"))');
      assert.strictEqual(p.stateId, run.stateId);
      assert.strictEqual(await page.evaluate('window.StagePage.session().label'), (await api(run, 'GET', '/api/model')).session.label, 'the heading is the session it saves under');
      assert.strictEqual(await page.evaluate('window.__oldModel'), true, 'the old session\'s model was answered');
      // the probe counts under the test's own fetch: the start's read, then the real one after the old answer
      assert.strictEqual(p.requests['GET /api/model'], 2, 'the model was read again');
      assert.deepStrictEqual(p.errors, []);
    });
  });

  it('a recovery read older than an edit answered while it was out never goes over that edit', async () => {
    const run = await startApp();
    await withPage({}, async (page) => {
      await open(page, run);
      // the next save is refused (400), and the read the page then makes is held until a later edit has been answered
      await page.evaluate(`(() => { const real = window.fetch; let refused = false; let held = false;
        window.fetch = async (url, opt) => {
          if (!refused && url === '/api/actions') { refused = true; return new Response(JSON.stringify({ error: 'refused for the test' }), { status: 400, headers: { 'Content-Type': 'application/json' } }); }
          if (refused && !held && url === '/api/state') {
            held = true;
            const r = await real(url, opt);
            const text = await r.text();
            await new Promise((ok) => { window.__release = ok; });
            window.__landing = true;
            return new Response(text, { status: 200, headers: { 'Content-Type': 'application/json' } });
          }
          return real(url, opt);
        }; })()`);
      await jot(page, 'Refused');
      await page.waitFor('typeof window.__release === "function"');
      await jot(page, 'Kept');
      const p0 = await until(page, 'p.pending === 0 && window.StagePage.state().jots.some((j) => j.text === "Kept")');
      await page.evaluate('window.__release()');
      await page.waitFor('window.__landing === true');
      await new Promise((r) => setTimeout(r, 300));
      const p = await page.evaluate(PROBE);
      assert.strictEqual(p.rev, p0.rev, 'the page keeps the newer revision');
      assert.deepStrictEqual(await page.evaluate('window.StagePage.state().jots.map((j) => j.text)'), ['Kept']);
      assert.deepStrictEqual(p.errors, []);
    });
  });

  it('a save refused as stale (the server restarted) stays queued and lands once the page has caught up', async () => {
    const run = await startApp();
    await withPage({}, async (page) => {
      await open(page, run);
      await page.evaluate(`(() => { const real = window.fetch; let once = false;
        window.fetch = async (url, opt) => {
          if (!once && url === '/api/actions') { once = true; window.__stale = true; return new Response(JSON.stringify({ reason: 'stale', stateId: ${q(run.stateId)}, rev: 0, label: 'Session 2', serverId: ${q(run.serverId)} }), { status: 409, headers: { 'Content-Type': 'application/json' } }); }
          return real(url, opt);
        }; })()`);
      await jot(page, 'Refused as stale');
      await page.waitFor('window.__stale === true');
      const p = await until(page, 'p.saved === "Saved" && p.pending === 0 && p.requests["POST /api/actions"] >= 1', 15000);
      const st = await api(run, 'GET', '/api/state');
      assert.deepStrictEqual(st.state.jots.map((j) => j.text), ['Refused as stale'], 'it landed, once');
      assert.deepStrictEqual(p.errors, []);
    });
  });

  it('heardRev follows another tab\'s write', async () => {
    const run = await startApp();
    await withPage({}, async (page) => {
      const p0 = await open(page, run);
      assert.strictEqual(p0.heardRev, 0);
      const { state, rev } = await api(run, 'GET', '/api/state');
      const other = RS.reduce(state, { type: 'jot', id: 'other-1', text: 'From the other tab', beat: null }, new Date().toISOString());
      const put = await api(run, 'PUT', '/api/state', { stateId: run.stateId, base: rev, state: other, clientId: 'another-tab' });
      assert.strictEqual(put.rev, rev + 1);
      const p = await until(page, `p.heardRev === ${put.rev}`);
      assert.deepStrictEqual(p.errors, []);
    });
  });

  it('record-failed shows a notice and record-ok clears it; a page loaded while it fails says so', async () => {
    let logStuck = false;
    const busy = (msg) => { const e = new Error(msg); e.code = 'EBUSY'; return e; };
    const flaky = { ...fs, renameSync: (x, y) => { if (logStuck && y.endsWith('Table Log.md')) throw busy('EBUSY: resource busy or locked'); return fs.renameSync(x, y); } };
    const run = await startApp({ fs: flaky, recordRetryMs: [100] });
    const words = 'The Table Log could not be written: EBUSY: resource busy or locked. The sheet keeps the state and tries again.';
    const { model } = await api(run, 'GET', '/api/model');
    const b = model.beats[0];
    const mark = async (id, how) => {
      const { state, rev } = await api(run, 'GET', '/api/state');
      const marked = RS.reduce(state, { type: 'mark', id, point: b.points[0].key, mark: how, beat: b.key, beatTitle: b.title, text: b.points[0].text }, new Date().toISOString());
      await api(run, 'PUT', '/api/state', { stateId: run.stateId, base: rev, state: marked, clientId: 'another-tab' });
    };
    await withPage({}, async (page) => {
      await open(page, run);
      logStuck = true;
      await mark('x-1', 'landed');
      let p = await until(page, 'p.notes.length');
      assert.deepStrictEqual(p.notes, [words]);
      assert.strictEqual(await page.evaluate('document.querySelector("#notices p").className'), 'bad');
      logStuck = false; // the retry writes it: `record-ok` clears the notice
      p = await until(page, 'p.notes.length === 0');
      // a page loaded while it fails says so from the model's notices
      logStuck = true;
      await mark('x-2', 'tried');
      for (let i = 0; i < 100 && !(await api(run, 'GET', '/api/model')).notices.some((n) => n.kind === 'record-failing'); i++) await new Promise((r) => { setTimeout(r, 20); });
      await page.reload();
      p = await until(page, 'p.ready && p.notes.length');
      assert.deepStrictEqual(p.notes, [words]);
      logStuck = false;
      p = await until(page, 'p.notes.length === 0');
      assert.deepStrictEqual(p.errors, []);
    });
  });

  // CodeRabbit (PR #1014): the players' screen keeping an old view is said on the Stage, not only in the terminal
  it('players-failed shows a notice and players-ok clears it; a page loaded while it fails says so', async () => {
    const { forPlayers } = require('../lib/run-sheet/players');
    let broken = false;
    const run = await startApp({ forPlayers: (...a) => { if (broken) throw new Error('boom\nmore'); return forPlayers(...a); } });
    const words = "The players' screen could not be updated: boom";
    const write = async (id) => {
      const { state, rev } = await api(run, 'GET', '/api/state');
      const next = RS.reduce(state, { type: 'jot', id, text: id, beat: null }, new Date().toISOString());
      await api(run, 'PUT', '/api/state', { stateId: run.stateId, base: rev, state: next, clientId: 'another-tab' });
    };
    await withPage({}, async (page) => {
      await open(page, run);
      broken = true;
      await write('x-1');
      let p = await until(page, 'p.notes.length');
      assert.deepStrictEqual(p.notes, [words]);
      broken = false;
      await write('x-2');
      p = await until(page, 'p.notes.length === 0');
      broken = true;
      await write('x-3');
      for (let i = 0; i < 100 && !(await api(run, 'GET', '/api/model')).notices.some((n) => n.kind === 'players-failing'); i++) await new Promise((r) => { setTimeout(r, 20); });
      await page.reload();
      p = await until(page, 'p.ready && p.notes.length');
      assert.deepStrictEqual(p.notes, [words]);
      broken = false;
      await write('x-4');
      p = await until(page, 'p.notes.length === 0');
      assert.deepStrictEqual(p.errors, []);
    });
  });

  it('a hello carrying side colours restyles the order', async () => {
    const run = await startCoc();
    await withPage({}, async (page) => {
      // the RunSheet is dark by default (the prototype's palette), whatever the machine's setting: the dark sets apply
      await open(page, run);
      await tap(page, `#scenes [data-sel=${q(run.key)}]`);
      await page.waitFor('!!document.querySelector("#detail .dhead")');
      await tap(page, '#dAll');
      await until(page, 'p.details && p.details.crew.length && p.details.crew.every((c) => c.here)');
      await tap(page, '#dUp');
      await page.waitFor('!!document.querySelector("#dDown")');
      await tap(page, '#dFight');
      const p = await until(page, 'p.stageFight && p.stageFight.fighting && p.fight');
      const row = p.fight.rows.find((r) => r.side === 'pc');
      const bar = () => page.evaluate(`getComputedStyle(document.querySelector('[data-frow="${row.id}"]')).borderLeftColor`);
      assert.strictEqual(await bar(), 'rgb(111, 207, 127)', 'Pens, dark: the party is green (#6fcf7f)');
      // the event stream is cut; the vault's setting changes while it is down (no event is sent to anyone); it comes back
      run.server.closeAllConnections();
      applyChanges(run.vault, [{ op: 'set', name: 'vault.run_sheet.side_colours', value: 'colour_blind' }]);
      await page.waitFor(`getComputedStyle(document.querySelector('[data-frow="${row.id}"]')).borderLeftColor === 'rgb(86, 180, 233)'`, 20000);
      assert.deepStrictEqual(await page.evaluate('window.StagePage.settings().sideColours.preset'), 'colour_blind');
      // the light look takes the same choice's light set (Colour-blind safe's PC, #006ca9)
      await page.evaluate('document.documentElement.setAttribute("data-theme", "light")');
      await page.waitFor(`getComputedStyle(document.querySelector('[data-frow="${row.id}"]')).borderLeftColor === 'rgb(0, 108, 169)'`);
      assert.deepStrictEqual((await until(page, 'true')).errors, []);
    });
  });
});
