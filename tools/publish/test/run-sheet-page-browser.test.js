'use strict';
// The run sheet (plan Task 9; one run sheet, Task 4: the Stage at `/`, once the old GM page) in a real browser, against
// the real server on a fixture copy: its protocol (actions, never a whole state; a rejected action and a refused batch
// dropped and named; another window's write taken from the answer; a restart re-sends what was answered but not saved;
// a page for another session names the new one; closing with clicks unsent asks first; a failing record or state says
// so), a point marked and a note written survive a reload, and an old-shape Plan loads with no script error. Driven by
// real input only (helpers/cdp.js held clicks, typed keys) over the DevTools pipe: the page holds an event stream open,
// which stops `--dump-dom`'s virtual clock. Skipped without Chrome, except on CI (browserSkip). The file checks run
// everywhere.
const { describe, it, after } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const { createTableServer, listenLocal } = require('../lib/run-sheet/server');
const { listSessions, pickSession } = require('../lib/run-sheet/sessions');
const RS = require('../lib/run-sheet/web/state');
const { browserSkip } = require('./helpers/browser');
const { withPage } = require('./helpers/cdp');
const SP = require('./helpers/stage-page');

const WEB = path.join(__dirname, '..', 'lib', 'run-sheet', 'web');
const FIXTURE = path.join(__dirname, 'fixtures', 'run-sheet-app');
const BENCHMARK = path.join(__dirname, '..', '..', '..', 'tests', 'benchmark-campaign');
const PARTY = ['Characters/PCs/Ada Moss.md', 'Characters/PCs/Ben Hart.md'];
const PROBE = 'JSON.parse(document.body.dataset.probe || "null")';

it('stage-main.js parses', () => {
  const source = fs.readFileSync(path.join(WEB, 'stage-main.js'), 'utf8');
  assert.doesNotThrow(() => new vm.Script(source, { filename: 'stage-main.js' }));
});

it('stage.html loads state.js before stage-main.js, both from the server, and its own stylesheet', () => {
  const html = fs.readFileSync(path.join(WEB, 'stage.html'), 'utf8');
  const state = html.indexOf('src="/web/state.js"');
  const main = html.indexOf('src="/web/stage-main.js"');
  assert.ok(state > 0 && main > state, 'state.js comes first');
  assert.match(html, /href="\/web\/stage\.css"/);
});

it('note text drops HTML comments, and an arrival cue renders its links', () => {
  const { toHtml, present } = require('../lib/run-sheet/present');
  const index = { resolve: (n) => (n === 'Garrick Fell' ? 'Characters/NPCs/Garrick Fell.md' : null), picture: () => null };
  assert.strictEqual(toHtml('Before\n\n<!-- gm-only -->\n\nInside\n\n<!-- /gm-only -->', index), '<p>Before</p>\n<p>Inside</p>\n');
  const m = present({ beats: [{ arrivals: [{ when: 'Arriving', text: '[[Garrick Fell]] from the road', people: [] }] }] }, { index });
  assert.strictEqual(m.beats[0].arrivals[0].textHtml, '<a class="lk" data-note="Characters/NPCs/Garrick Fell.md">Garrick Fell</a> from the road');
  assert.strictEqual(m.beats[0].arrivals[0].text, '[[Garrick Fell]] from the road', 'the words stay');
});

const made = [];
const servers = [];
after(async () => {
  for (const s of servers) { try { await s.close(); } catch { /* closed already */ } }
  for (const d of made) fs.rmSync(d, { recursive: true, force: true });
});

async function start(src, asked, party = PARTY, deps = {}) {
  const vault = fs.mkdtempSync(path.join(os.tmpdir(), 'rs-page-'));
  made.push(vault);
  fs.cpSync(src, vault, { recursive: true });
  const picked = pickSession(listSessions(vault), asked, vault);
  assert.ok(picked.session, picked.error);
  const t = createTableServer({ vaultPath: vault, session: picked.session, party, deps: { delayMs: 50, log: () => {}, ...deps } });
  const port = await listenLocal(t.server, 0);
  servers.push(t);
  return { ...t, vault, port, base: `http://127.0.0.1:${port}` };
}

async function api(run, method, url, body) {
  const res = await fetch(`${run.base}${url}`, {
    method,
    headers: body ? { 'Content-Type': 'application/json' } : {},
    body: body ? JSON.stringify(body) : undefined,
  });
  return res.json();
}

const { until, settled, tap } = SP;
const probe = (page) => page.evaluate(PROBE);
// the page's own state, as it holds it (the Stage's probe carries no jots or marks)
const pageState = (page) => page.evaluate('window.StagePage.state()');
const jotsOf = async (page) => (await pageState(page)).jots.map((j) => j.text);
const landed = (st) => Object.values(st.points || {}).filter((x) => x.mark === 'landed').length;
// a note through the Note box: a real click, the words, Enter
async function jot(page, text) {
  await tap(page, '#noteIn');
  await page.type(text);
  await page.key('Enter');
}
// the first point of the first beat's scene, landed by a real click in its details
async function markFirst(page, run) {
  const { model } = await api(run, 'GET', '/api/model');
  const b = model.beats.find((x) => (x.points || []).length);
  await SP.selectScene(page, b.key);
  await tap(page, `#dPoints [data-pt=${JSON.stringify(b.points[0].key)}]`);
  return b;
}

// The tests that kill the server wait for "Not connected": the page says it on any stream error, as gm.js did, not only
// once the browser closes the stream for good (a bug found porting these tests).
describe('the run sheet\'s protocol in a browser', { skip: browserSkip() }, () => {
  it('every scene listed with no script errors; no Roll before a fight; N goes to the Note box', async () => {
    const run = await start(FIXTURE, 'Session 02 - The Test');
    const { model } = await api(run, 'GET', '/api/model');
    await withPage({ width: 1449, height: 762 }, async (page) => {
      const p = await SP.openRunSheet(page, run);
      const keys = p.scenes.rows.map((r) => r.key);
      for (const b of model.beats.filter((x) => !(x.spots || []).length || x.spots.length < 2)) assert.ok(keys.includes(b.key), `${b.title} is listed`);
      assert.deepStrictEqual(p.errors, []);
      const buttons = await page.evaluate('Array.from(document.querySelectorAll("button"), (b) => b.textContent.trim())');
      assert.ok(!buttons.some((t) => t === 'Roll' || t.startsWith('Roll ')), 'no Roll button before a fight');
      assert.strictEqual(await page.evaluate('document.documentElement.scrollWidth <= window.innerWidth'), true, 'nothing wider than the window');
      // N outside a text box goes to the Note box (the old page's J and its header jot)
      await page.evaluate('document.activeElement && document.activeElement.blur()');
      await page.key('n');
      assert.strictEqual(await page.evaluate('document.activeElement.id'), 'noteIn');
    });
  });

  it('a note half typed survives the Table Log being filed (#855)', async () => {
    const vault = fs.mkdtempSync(path.join(os.tmpdir(), 'rs-page-'));
    made.push(vault);
    fs.cpSync(FIXTURE, vault, { recursive: true });
    const picked = pickSession(listSessions(vault), 'Session 03 - Next', vault);
    assert.ok(picked.session, picked.error);
    // Stands in for `gma vault-write <vault> table-log-new`: the empty skeleton beside the index, and the link.
    const stem = path.basename(picked.session.index, '.md');
    const logFile = path.join(vault, path.dirname(picked.session.index), `${stem} - Table Log.md`);
    const runFileLog = () => {
      const idx = path.join(vault, picked.session.index);
      fs.writeFileSync(logFile, `---\ntype: session-table-log\nsession: "[[${stem}]]"\n---\n\n# ${stem} - Table Log\n\n## Log\n`);
      fs.writeFileSync(idx, fs.readFileSync(idx, 'utf8').replace(/^type: session$/m, `type: session\ndocuments:\n  table_log: "[[${stem} - Table Log]]"`));
      return { ok: true };
    };
    const t = createTableServer({ vaultPath: vault, session: picked.session, party: PARTY, fileLog: ['gma'], deps: { delayMs: 50, log: () => {}, runFileLog } });
    const port = await listenLocal(t.server, 0);
    servers.push(t);
    const own = { ...t, port, base: `http://127.0.0.1:${port}` };
    await withPage({ width: 1449, height: 762 }, async (page) => {
      await SP.openRunSheet(page, own);
      assert.strictEqual(fs.existsSync(logFile), false, 'no Table Log yet');
      await tap(page, '#noteIn');
      await page.type('Half a thought');
      // another window's jot is the first thing at the table: the server files the log and redraws this page
      const { state, rev } = await api(own, 'GET', '/api/state');
      await api(own, 'PUT', '/api/state', { stateId: own.stateId, base: rev, state: RS.reduce(state, { type: 'jot', id: 'other-1', text: 'The party camps.', beat: null }, new Date().toISOString()), clientId: 'other' });
      await page.waitFor('window.StagePage.state().jots.length === 1');
      for (let i = 0; i < 100 && !fs.existsSync(logFile); i++) await page.sleep(50);
      assert.ok(fs.existsSync(logFile), 'the log is filed');
      const got = await page.evaluate('(() => { const a = document.activeElement; return { value: document.querySelector("#noteIn").value, typing: a === document.querySelector("#noteIn") }; })()');
      assert.deepStrictEqual(got, { value: 'Half a thought', typing: true });
    });
  });

  it('a note the server answered but had not yet written is sent again after the server dies', async () => {
    const vault = fs.mkdtempSync(path.join(os.tmpdir(), 'rs-page-'));
    made.push(vault);
    fs.cpSync(FIXTURE, vault, { recursive: true });
    const picked = pickSession(listSessions(vault), 'Session 02 - The Test', vault);
    // The first server never gets its write to disk: once "killed", every write it tries fails.
    let dead = false;
    const deadFs = new Proxy(fs, { get: (t, k) => (dead && /^(write|rename|mkdir|copyFile|rm)/.test(String(k)) ? () => { throw Object.assign(new Error('killed'), { code: 'EIO' }); } : t[k]) });
    const a = createTableServer({ vaultPath: vault, session: picked.session, party: PARTY, deps: { delayMs: 60000, fs: deadFs, log: () => {} } });
    const port = await listenLocal(a.server, 0);
    const run = { base: `http://127.0.0.1:${port}` };
    await withPage({ width: 1449, height: 762 }, async (page) => {
      await SP.openRunSheet(page, run);
      await jot(page, 'Said before the crash');
      await until(page, 'p.pending === 0 && p.rev > 0');
      // the kill: no flush, the connections cut
      dead = true;
      a.server.closeAllConnections();
      await new Promise((r) => { a.server.close(r); });
      await until(page, "p.saved === 'Not connected'");
      const b = createTableServer({ vaultPath: vault, session: picked.session, party: PARTY, deps: { delayMs: 50, log: () => {} } });
      servers.push(b);
      await listenLocal(b.server, port);
      await until(page, "p.saved === 'Saved' && p.pending === 0", 20000);
    });
    const st = JSON.parse(fs.readFileSync(path.join(vault, '_meta', 'table', `${a.stateId}.json`), 'utf8'));
    assert.deepStrictEqual(st.jots.map((j) => j.text), ['Said before the crash']);
  });

  it('a point marked and a note written are kept after a reload', async () => {
    const run = await start(FIXTURE, 'Session 02 - The Test');
    await withPage({ width: 1920, height: 1080 }, async (page) => {
      await SP.openRunSheet(page, run);
      await markFirst(page, run);
      await jot(page, 'Ash lowers the rope');
      await settled(page);
      // a mark on the old document, so the wait below can only pass in the reloaded one
      await page.evaluate('window.__beforeReload = true');
      await page.reload();
      await page.waitFor('!window.__beforeReload && window.StagePage && window.StagePage.state() && window.StagePage.state().jots.length > 0');
      const st = await pageState(page);
      assert.strictEqual(landed(st), 1);
      assert.deepStrictEqual(st.jots.map((j) => j.text), ['Ash lowers the rope']);
      assert.deepStrictEqual((await probe(page)).errors, []);
    });
    await run.store.flushNow();
    const st = JSON.parse(fs.readFileSync(path.join(run.vault, '_meta', 'table', `${run.stateId}.json`), 'utf8'));
    assert.strictEqual(landed(st), 1);
    assert.deepStrictEqual(st.jots.map((j) => j.text), ['Ash lowers the rope']);
  });

  it('another window\'s write is kept, and the page takes it from the answer', async () => {
    const run = await start(FIXTURE, 'Session 02 - The Test');
    await withPage({ width: 1449, height: 762 }, async (page) => {
      const p0 = await SP.openRunSheet(page, run);
      // Another window writes first. It carries this page's clientId, so the page takes no notice of the broadcast; its
      // next write is an action, which lands on the newer state, and the answer brings the other window's jot back with it.
      const { state, rev } = await api(run, 'GET', '/api/state');
      const other = RS.reduce(state, { type: 'jot', id: 'other-1', text: 'From the other window', beat: null }, new Date().toISOString());
      const put = await api(run, 'PUT', '/api/state', { stateId: run.stateId, base: rev, state: other, clientId: p0.clientId });
      assert.strictEqual(put.rev, rev + 1);
      await markFirst(page, run);
      await settled(page);
      assert.ok((await jotsOf(page)).includes('From the other window'), 'the page holds the other window\'s jot');
      assert.deepStrictEqual((await probe(page)).errors, []);
    });
    const { state } = await api(run, 'GET', '/api/state');
    assert.ok(state.jots.some((j) => j.text === 'From the other window'), 'the other window\'s jot is kept');
    assert.strictEqual(landed(state), 1, 'the page\'s own action landed');
  });

  it('a page left open while the server is switched to another session names the new one (proof defect 1)', async () => {
    const vault = fs.mkdtempSync(path.join(os.tmpdir(), 'rs-page-'));
    made.push(vault);
    fs.cpSync(FIXTURE, vault, { recursive: true });
    const serve = async (asked, port) => {
      const picked = pickSession(listSessions(vault), asked, vault);
      const t = createTableServer({ vaultPath: vault, session: picked.session, party: PARTY, deps: { delayMs: 50, log: () => {} } });
      const bound = await listenLocal(t.server, port);
      servers.push(t);
      return { ...t, port: bound, base: `http://127.0.0.1:${bound}` };
    };
    const s2 = await serve('Session 02 - The Test', 0);
    await withPage({ width: 1449, height: 762 }, async (page) => {
      await SP.openRunSheet(page, s2);
      await s2.close();
      await until(page, "p.saved === 'Not connected'");
      const s3 = await serve('Session 03 - Next', s2.port);
      const p = await until(page, 'p.notes.some((n) => n.startsWith("This page was showing"))', 20000);
      assert.ok(p.notes.includes('This page was showing Session 2; it now shows Session 3.'), JSON.stringify(p.notes));
      assert.strictEqual(p.stateId, s3.stateId);
    });
  });

  // The question itself is the browser's, on closing the tab: the test raises the page's beforeunload as the browser
  // would and reads whether the page asked (a measurement of the page, not input to it).
  it('closing the tab while clicks are unsent asks first (PR review L5)', async () => {
    const gone = await start(FIXTURE, 'Session 02 - The Test');
    const asks = 'window.dispatchEvent(Object.assign(new Event("beforeunload", { cancelable: true }))) === false';
    await withPage({ width: 1449, height: 762 }, async (page) => {
      await SP.openRunSheet(page, gone);
      assert.strictEqual(await page.evaluate(asks), false, 'nothing unsent: no question');
      await gone.close();
      await until(page, "p.saved === 'Not connected'");
      await jot(page, 'Unsent');
      await until(page, 'p.pending > 0');
      assert.strictEqual(await page.evaluate(asks), true, 'a note not yet sent: the browser asks');
    });
  });

  it('a page loaded while the record or the state is failing says so, and clears when it recovers', async () => {
    let logStuck = true;
    let stateStuck = false;
    const busy = (msg) => { const e = new Error(msg); e.code = 'EBUSY'; return e; };
    const flaky = {
      ...fs,
      renameSync: (x, y) => {
        if (logStuck && y.endsWith('Table Log.md')) throw busy('EBUSY: resource busy or locked');
        if (stateStuck && y.endsWith('.json')) throw busy('EBUSY: the state is held');
        return fs.renameSync(x, y);
      },
    };
    const sick = await start(FIXTURE, 'Session 02 - The Test', PARTY, { fs: flaky, recordRetryMs: [100], retryMs: [100] });
    const { model } = await api(sick, 'GET', '/api/model');
    const { state, rev } = await api(sick, 'GET', '/api/state');
    const b = model.beats[0];
    const marked = RS.reduce(state, { type: 'mark', id: 'x-1', point: b.points[0].key, mark: 'landed', beat: b.key, beatTitle: b.title, text: b.points[0].text }, new Date().toISOString());
    await api(sick, 'PUT', '/api/state', { stateId: sick.stateId, base: rev, state: marked });
    await withPage({ width: 1449, height: 762 }, async (page) => {
      // Loaded after the one broadcast: the status comes with the model and the event stream's hello.
      for (let i = 0; i < 100 && !(await api(sick, 'GET', '/api/model')).notices.some((n) => n.kind === 'record-failing'); i++) await new Promise((r) => { setTimeout(r, 20); });
      await page.goto(`${sick.base}/?probe=1`);
      const p = await until(page, 'p.notes.length');
      assert.deepStrictEqual(p.notes, ['The Table Log could not be written: EBUSY: resource busy or locked. The sheet keeps the state and tries again.']);
      logStuck = false;
      await until(page, 'p.notes.length === 0');
      stateStuck = true;
      const now = await api(sick, 'GET', '/api/state');
      await api(sick, 'PUT', '/api/state', { stateId: sick.stateId, base: now.rev, state: RS.reduce(now.state, { type: 'jot', id: 'x-2', text: 'held', beat: null }, new Date().toISOString()) });
      for (let i = 0; i < 100 && !(await api(sick, 'GET', '/api/model')).notices.some((n) => n.kind === 'save-failing'); i++) await new Promise((r) => { setTimeout(r, 20); });
      await page.reload();
      const q = await until(page, "p.saved === 'Not saving'");
      assert.deepStrictEqual(q.errors, []);
      stateStuck = false;
      await settled(page);
    });
  });

  it('the old-shape Plan loads with no script error, its prep in Read', async () => {
    const old = await start(BENCHMARK, 'Session 03 - The Inner Sanctum', []);
    await withPage({ width: 1449, height: 762 }, async (page) => {
      await SP.openRunSheet(page, old);
      await tap(page, '#mRead');
      const p = await until(page, 'p.read.mode === "read"');
      assert.deepStrictEqual(p.errors, []);
      assert.ok(p.read.sections > 0, `Read has the prep: ${JSON.stringify(p.read)}`);
    });
  });
});

// ------------------------------------------------------------------ the protocol under load (5b Task 9's tests, on the
// players' fixture, Session 03: beat 1 is "Ashfall Reckoning" at The Gate, beat 2 a hub)
const PL_FIXTURE = path.join(__dirname, 'fixtures', 'run-sheet-players');
const PL_SESSION = 'Session 03 - Next';

async function startPlayers(deps = {}, { vault: given, port = 0 } = {}) {
  let vault = given;
  if (!vault) {
    vault = fs.mkdtempSync(path.join(os.tmpdir(), 'rs-page-pl-'));
    made.push(vault);
    fs.cpSync(PL_FIXTURE, vault, { recursive: true });
  }
  const picked = pickSession(listSessions(vault), PL_SESSION, vault);
  assert.ok(picked.session, picked.error);
  const t = createTableServer({ vaultPath: vault, session: picked.session, party: PARTY, deps: { delayMs: 50, log: () => {}, ...deps } });
  const got = await listenLocal(t.server, port);
  servers.push(t);
  return { ...t, vault, port: got, base: `http://127.0.0.1:${got}` };
}
// the first beat's scene selected, put up with every PC there, by real clicks
async function upWithEveryone(page, model) {
  const b = model.beats[0];
  await SP.selectScene(page, b.key);
  await tap(page, '#dUp');
  await page.waitFor('!!document.querySelector("#dDown")');
  await tap(page, '#dAll');
  await until(page, 'p.details.crew.every((c) => c.here)');
  await settled(page);
  return b;
}

describe('the run sheet writes actions', { skip: browserSkip() }, () => {
  it('the page writes actions, never a whole state', async () => {
    const run = await startPlayers();
    const { model } = await api(run, 'GET', '/api/model');
    await withPage({ width: 1449, height: 762 }, async (page) => {
      await SP.openRunSheet(page, run);
      const b = await upWithEveryone(page, model);
      await tap(page, `#dPoints [data-pt=${JSON.stringify(b.points[0].key)}]`);
      await jot(page, 'The horn sounds');
      await tap(page, '#dDown');
      const p = await settled(page);
      assert.strictEqual(p.requests['PUT /api/state'] || 0, 0, 'no whole-state PUT');
      assert.ok(p.requests['POST /api/actions'] >= 1, JSON.stringify(p.requests));
      assert.deepStrictEqual(p.answered, [], 'every answered action is covered by a saved');
      const st = (await api(run, 'GET', '/api/state')).state;
      assert.deepStrictEqual(st.jots.map((j) => j.text), ['The horn sounds']);
    });
  });

  it('a rejected action drains the queue', async () => {
    const reduce = (s, a, at) => { if (a && a.type === 'sceneDown') throw new Error('a bad take-down'); return RS.reduce(s, a, at); };
    const run = await startPlayers({ reduce });
    const { model } = await api(run, 'GET', '/api/model');
    await withPage({ width: 1449, height: 762 }, async (page) => {
      await SP.openRunSheet(page, run);
      const b = await upWithEveryone(page, model);
      const panels = (await api(run, 'GET', '/api/state')).state.panels;
      await tap(page, '#dDown');
      let p = await until(page, 'p.notes.length');
      assert.deepStrictEqual(p.notes, ['One change could not be applied: sceneDown.']);
      await tap(page, `#dPoints [data-pt=${JSON.stringify(b.points[0].key)}]`);
      p = await settled(page);
      const st = (await api(run, 'GET', '/api/state')).state;
      assert.strictEqual(landed(st), 1, 'a later mark saves');
      assert.deepStrictEqual(st.panels, panels, 'the rejected action is not in the server\'s state');
      assert.deepStrictEqual((await pageState(page)).panels, panels, 'nor in the page\'s');
      assert.deepStrictEqual(p.errors, []);
    });
  });

  // The page's POST reaches the server, but its answer is held until `release()`: another window's write
  // lands while it is on its way (proof M3), or the answer is a 400 (Review L6).
  const HOLD = `(() => { if (window.__held) return true; window.__held = true; const real = window.fetch;
    window.fetch = async (url, opts) => {
      if (String(url) === '/api/actions' && window.__refuse) { window.__refuse -= 1; window.__refused = (window.__refused || 0) + 1;
        return new Response(JSON.stringify({ error: 'the state could not be read' }), { status: 400, headers: { 'Content-Type': 'application/json' } }); }
      const res = await real(url, opts);
      if (String(url) === '/api/actions' && window.__hold) { window.__hold = false; await new Promise((r) => { window.__release = r; }); }
      return res; };
    return true; })()`;

  it('another window\'s write while this page\'s is on its way: the page takes the newer state (proof M3)', async () => {
    const run = await startPlayers();
    const { model } = await api(run, 'GET', '/api/model');
    const b = model.beats[0];
    await withPage({ width: 1449, height: 762 }, async (page) => {
      await SP.openRunSheet(page, run);
      await page.evaluate(HOLD);
      await page.evaluate('window.__hold = true');
      await jot(page, 'From this page');
      await page.waitFor('typeof window.__release === "function"');
      // the server has this page's jot; another window writes after it
      const { stateId } = await api(run, 'GET', '/api/state');
      const other = await api(run, 'POST', '/api/actions', { stateId, base: 0, clientId: 'other-tab', actions: [{ type: 'jot', id: 'other-1', text: 'From the other window', beat: b.key }] });
      assert.deepStrictEqual(other.rejected, []);
      // the page has heard the other write before its own answer comes
      await until(page, `p.heardRev >= ${other.rev}`);
      await page.evaluate('window.__release()');
      const p = await until(page, "p.pending === 0 && window.StagePage.state().jots.length === 2 && p.saved === 'Saved'", 8000);
      assert.deepStrictEqual((await jotsOf(page)).sort(), ['From the other window', 'From this page']);
      assert.strictEqual(p.rev, other.rev, 'the page holds the newest rev');
      assert.deepStrictEqual(p.errors, []);
    });
  });

  it('a batch the server cannot take at all is dropped and named, never sent again (Review L6)', async () => {
    const run = await startPlayers();
    await withPage({ width: 1449, height: 762 }, async (page) => {
      await SP.openRunSheet(page, run);
      await page.evaluate(HOLD);
      await page.evaluate('window.__refuse = 1');
      await jot(page, 'Never lands');
      // its effect on the page goes too, once the server's state is back
      let p = await until(page, 'p.notes.length && p.pending === 0 && window.StagePage.state().jots.length === 0');
      assert.ok(p.notes.includes('One change could not be applied: the state could not be read.'), JSON.stringify(p.notes));
      await page.sleep(2500);
      assert.strictEqual(await page.evaluate('window.__refused'), 1, 'not sent again');
      await jot(page, 'Lands');
      p = await settled(page);
      assert.deepStrictEqual(await jotsOf(page), ['Lands']);
      assert.deepStrictEqual((await api(run, 'GET', '/api/state')).state.jots.map((j) => j.text), ['Lands']);
      assert.deepStrictEqual(p.errors, []);
    });
  });

  it('a restart re-sends what was answered but not saved; each lands once', async () => {
    // The first server writes nothing once it is "killed": its fs drops every write.
    const box = { dead: false };
    const deadFs = new Proxy(fs, { get: (o, k) => (['writeFileSync', 'renameSync', 'rmSync', 'mkdirSync', 'appendFileSync', 'fsyncSync', 'openSync', 'closeSync', 'writeSync'].includes(k)
      ? (...a) => (box.dead ? undefined : o[k](...a)) : o[k]) });
    const first = await startPlayers({ delayMs: 600000, fs: deadFs });
    const { model } = await api(first, 'GET', '/api/model');
    const b = model.beats[0];
    let second = null;
    try {
      await withPage({ width: 1449, height: 762 }, async (page) => {
        await SP.openRunSheet(page, first);
        await jot(page, 'Saved before the crash');
        await until(page, 'p.pending === 0 && p.answered.length === 1');
        await first.store.flushNow(); // on disk; its `saved` covers it
        await until(page, "p.answered.length === 0 && p.saved === 'Saved'");
        await jot(page, 'Answered, never saved');
        await until(page, 'p.pending === 0 && p.answered.length === 1');
        // the kill: nothing more reaches the disk, every connection drops
        box.dead = true;
        first.server.closeAllConnections();
        await new Promise((r) => { first.server.close(() => r()); });
        await until(page, "p.saved === 'Not connected'");
        second = await startPlayers({}, { vault: first.vault, port: first.port });
        assert.notStrictEqual(second.serverId, first.serverId);
        await until(page, "p.saved === 'Saved' && p.pending === 0 && window.StagePage.state().jots.length === 2", 20000);
        // a `saved` covering it may have gone out before the event stream was back: the next one clears it
        await SP.selectScene(page, b.key);
        // the reconnect notice drawn under the top bar pushes the page down (--noteh): wait until the point box and the
        // page's top offset hold still for 15 frames running, so nothing moves between the helper's check and the press
        const ptSel = `#dPoints [data-pt=${JSON.stringify(b.points[0].key)}]`;
        await page.waitFor(`new Promise((done) => { const at = () => { const e = document.querySelector(${JSON.stringify(ptSel)}); const r = e ? e.getBoundingClientRect() : null;
          return r ? [r.top, r.left, r.height, getComputedStyle(document.documentElement).getPropertyValue('--noteh'), document.body.scrollHeight].join() : ''; };
          let last = at(); let still = 0; const tick = () => { const now = at(); still = now && now === last ? still + 1 : 0; last = now; if (still >= 15) done(true); else requestAnimationFrame(tick); }; tick(); })`);
        await tap(page, ptSel);
        const p = await until(page, "p.saved === 'Saved' && p.pending === 0 && p.answered.length === 0");
        assert.strictEqual(landed(await pageState(page)), 1);
        assert.deepStrictEqual(await jotsOf(page), ['Saved before the crash', 'Answered, never saved']);
        assert.deepStrictEqual(p.errors, []);
      });
      const st = second.store.get().state;
      assert.deepStrictEqual(st.jots.map((j) => j.text), ['Saved before the crash', 'Answered, never saved'], 'each lands once');
    } finally {
      try { await first.close(); } catch { /* killed */ }
    }
  });
  it('a restart under a page whose event stream went quiet (no error, so no new hello) still catches up and saves', async () => {
    const first = await startPlayers();
    let second = null;
    try {
      await withPage({ width: 1449, height: 762 }, async (page) => {
        await SP.openRunSheet(page, first);
        // the old server stops taking connections, but the page's open event stream stays on it, silent: the half-open
        // socket of a laptop asleep through a restart. Its idle connections go, so a save reaches the new server.
        // (close's callback waits for every connection, the held stream included, so it is not waited for)
        first.server.close();
        first.server.closeIdleConnections();
        second = await startPlayers({}, { vault: first.vault, port: first.port });
        await jot(page, 'After the quiet restart');
        // the page gives its stream 10 s for a hello before opening it again
        const p = await until(page, `p.serverId === ${JSON.stringify(second.serverId)} && p.saved === 'Saved' && p.pending === 0`, 30000);
        const st = (await api(second, 'GET', '/api/state')).state;
        assert.ok(st.jots.some((j) => j.text === 'After the quiet restart'), 'the new server has it');
        assert.deepStrictEqual(p.errors, []);
      });
    } finally {
      first.server.closeAllConnections();
      try { await first.close(); } catch { /* closed */ }
    }
  });

  it('a save answered by the old server after a restart is never taken as saved: the edit goes again to the new one', async () => {
    const box = { dead: false };
    const deadFs = new Proxy(fs, { get: (o, k) => (['writeFileSync', 'renameSync', 'rmSync', 'mkdirSync', 'appendFileSync', 'fsyncSync', 'openSync', 'closeSync', 'writeSync'].includes(k)
      ? (...a) => (box.dead ? undefined : o[k](...a)) : o[k]) });
    const first = await startPlayers({ delayMs: 600000, fs: deadFs });
    let second = null;
    try {
      await withPage({ width: 1449, height: 762 }, async (page) => {
        await SP.openRunSheet(page, first);
        // the next save's answer is read from the old server, then held until the page has heard the new one
        await page.evaluate(`(() => { const real = window.fetch; let held = false;
          window.fetch = async (url, opt) => {
            if (held || url !== '/api/actions') return real(url, opt);
            held = true;
            const r = await real(url, opt);
            const text = await r.text();
            await new Promise((ok) => { window.__release = ok; });
            return new Response(text, { status: r.status, headers: { 'Content-Type': 'application/json' } });
          }; })()`);
        await jot(page, 'Sent as the server went down');
        await page.waitFor('typeof window.__release === "function"');
        box.dead = true;
        first.server.closeAllConnections();
        await new Promise((r) => { first.server.close(() => r()); });
        second = await startPlayers({}, { vault: first.vault, port: first.port });
        await until(page, `p.serverId === ${JSON.stringify(second.serverId)}`, 20000);
        await page.evaluate('window.__release()');
        const p = await until(page, "p.saved === 'Saved' && p.pending === 0 && p.answered.length === 0", 20000);
        const st = (await api(second, 'GET', '/api/state')).state;
        assert.deepStrictEqual(st.jots.map((j) => j.text), ['Sent as the server went down'], 'the new server has it, once');
        assert.deepStrictEqual(p.errors, []);
      });
    } finally {
      try { await first.close(); } catch { /* killed */ }
    }
  });
});

// The old page's find box (the audit's S3) walked its hits by the arrows and opened one by Enter; the Stage's Find gets
// the same keys (A 3.11, Task 10). Enter never opens a note found only by words inside its GM alias.
describe('Find by the keyboard (A 3.11)', { skip: browserSkip() }, () => {
  it('the arrows move through the hits, Enter opens the one picked; Enter takes the first; never a hit by its alias alone', async () => {
    const run = await startPlayers();
    await withPage({ width: 1449, height: 762 }, async (page) => {
      await SP.openRunSheet(page, run);
      await tap(page, '#findIn');
      await page.type('GÁTE');
      await until(page, 'p.find.rows.length > 1 && !p.find.busy');
      // the Stage's first ArrowDown lights the first hit (nothing is lit before), the second the next
      await page.key('ArrowDown');
      await page.key('ArrowDown');
      // the hit is read before Enter: opening a hit closes Find's typed results (the focus lane's dropdown rule)
      const second = (await until(page, 'p.find.hl === 1')).find.rows[1].path;
      await page.key('Enter');
      let p = await until(page, 'p.find.open && p.find.open.loaded');
      assert.strictEqual(p.find.open.path, second, 'the second hit, picked by the arrow');
      await page.key('Escape');
      await tap(page, '#findIn');
      await page.evaluate('document.activeElement.select()');
      await page.type('fro');
      await until(page, 'p.find.rows.length > 0');
      await page.key('Enter');
      p = await until(page, 'p.find.open && p.find.open.loaded');
      assert.strictEqual(p.find.open.path, 'Creatures/Frost Wolf.md', 'Enter takes the first hit');
      await page.key('Escape');
      // Esc leaves the box; the note read on the right stays until ← Tonight closes it
      await tap(page, '#nvBack');
      await until(page, 'p.find.open === null');
      // "Courier" is inside Lucan Grey's GM alias "The Pale Courier": listed, but Enter alone opens nothing
      await tap(page, '#findIn');
      await page.evaluate('document.activeElement.select()');
      await page.type('Courier');
      await until(page, 'p.find.rows.some((r) => r.path === "Characters/NPCs/Lucan Grey.md")');
      await page.key('Enter');
      await page.sleep(300);
      assert.strictEqual((await probe(page)).find.open, null, 'nothing opened by an alias alone');
      assert.deepStrictEqual((await probe(page)).errors, []);
    });
  });
});
