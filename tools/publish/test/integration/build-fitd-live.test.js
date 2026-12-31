'use strict';
// The Blades crew sheet, live, on a built site in a real browser (#1064 Task 7). The test serves the built Silkshore
// fixture with /api/crew answered by the site's own function (functions/api/crew.js) over a store in memory, and
// taps the sheet by real input. It checks: without tonight's code nothing is sent and the bar asks for it; the code
// unlocks the sheet and seeds a crew nobody has seeded; a Heat tap sends { heat }; taking a claim sends a claims
// map entry; a Veteran pick sends its slot; a record older than the page's note (a hand edit) gets one seed; a
// refused code locks the bar again; with live stats off the sheet keeps its taps in the browser, with no code bar.
// Skipped without Chrome or Chromium (set GM_TEST_CHROME), except on CI.
const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { build } = require('../../lib/build');
const { browserSkip } = require('../helpers/browser');
const { withPage } = require('../helpers/cdp');

const FIXTURE = path.join(__dirname, '..', 'fixtures', 'fitd-vault');
const CODE = 'ABCD';
const PAGE = '/characters/crew/the-silk-lanterns.html';
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8' };

function site(liveStats) {
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'gm-publish-fitd-live-'));
  const vault = path.join(work, 'vault');
  fs.cpSync(FIXTURE, vault, { recursive: true });
  if (!liveStats) {
    const cfg = path.join(vault, '_meta', 'vault-config.yaml');
    fs.writeFileSync(cfg, fs.readFileSync(cfg, 'utf8').replace('live_stats: true', 'live_stats: false'));
  }
  const configPath = path.join(work, 'config.json');
  fs.writeFileSync(configPath, JSON.stringify({ vaultPath: vault }));
  const log = console.log; const warn = console.warn;
  console.log = () => {}; console.warn = () => {};
  try { build({ configPath, assumeKv: true }); } finally { console.log = log; console.warn = warn; }
  return { work, docs: path.join(work, 'docs') };
}

// The built site and the crew function over a store in memory; `requests` lists every /api/crew call.
async function serve(docs) {
  const crewFn = await import('../../templates-scaffold/functions/api/crew.js');
  const core = await import('../../templates-scaffold/functions/api/crew-core.mjs');
  const store = new Map();
  const kv = {
    async get(k) { return store.has(k) ? store.get(k) : null; },
    async put(k, v) { store.set(k, v); },
    async delete(k) { store.delete(k); },
    async list() { throw new Error('no list() on a poll'); },
  };
  const requests = [];
  const env = { INBOX: kv };
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1');
    if (url.pathname === '/api/crew') {
      const chunks = [];
      for await (const c of req) chunks.push(c);
      const raw = Buffer.concat(chunks);
      const request = new Request(url, { method: req.method, headers: { 'content-type': 'application/json' }, body: raw.length ? raw : undefined });
      const response = req.method === 'PUT' ? await crewFn.onRequestPut({ request, env }) : await crewFn.onRequestGet({ request, env });
      requests.push({ method: req.method, url: url.search, body: raw.length ? JSON.parse(raw) : null, status: response.status });
      res.writeHead(response.status, { 'content-type': 'application/json' });
      return res.end(Buffer.from(await response.arrayBuffer()));
    }
    const file = path.join(docs, decodeURIComponent(url.pathname));
    if (!file.startsWith(docs) || !fs.existsSync(file) || !fs.statSync(file).isFile()) { res.writeHead(404); return res.end(); }
    res.writeHead(200, { 'content-type': TYPES[path.extname(file)] || 'application/octet-stream', 'cache-control': 'no-store' });
    res.end(fs.readFileSync(file));
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  return { server, store, kv, core, requests, base: `http://127.0.0.1:${server.address().port}`, puts: () => requests.filter((q) => q.method === 'PUT') };
}

const islandOf = (html) => JSON.parse(html.match(/<script type="application\/json" id="fitd-crew-data">([\s\S]*?)<\/script>/)[1].replace(/\\u003c/g, '<'));
const tapOf = (cur, i) => (i === cur - 1 ? i : i + 1);

describe('a sheets-only build of a Blades site', () => {
  it('writes the crew page\'s scripts and the Blades data with the sheet pages', () => {
    const s = site(true);
    try {
      const js = path.join(s.docs, 'js');
      fs.rmSync(js, { recursive: true, force: true });
      const log = console.log; const warn = console.warn;
      console.log = () => {}; console.warn = () => {};
      try { build({ configPath: path.join(s.work, 'config.json'), assumeKv: true, only: 'sheets' }); } finally { console.log = log; console.warn = warn; }
      for (const f of ['fitd-data.js', 'fitd-sheet.js', 'fitd-crew-sheet.js', 'fitd-crew.js']) assert.ok(fs.existsSync(path.join(js, f)), f);
    } finally { fs.rmSync(s.work, { recursive: true, force: true }); }
  });
});

describe('the Blades crew sheet, live in a browser', { skip: browserSkip() }, () => {
  let on, off, api, island;
  before(async () => {
    on = site(true); off = site(false);
    api = await serve(on.docs);
    island = islandOf(fs.readFileSync(path.join(on.docs, PAGE), 'utf8'));
  });
  after(() => {
    if (api) api.server.close();
    for (const s of [on, off]) if (s) fs.rmSync(s.work, { recursive: true, force: true, maxRetries: 3 });
  });
  const reset = async () => { api.store.clear(); api.requests.length = 0; await api.kv.put('config:code', CODE); };

  // a real click on something that must be on screen and on top
  const press = async (page, sel) => {
    await page.evaluate(`document.querySelector(${JSON.stringify(sel)}).scrollIntoView({ behavior: 'instant', block: 'center' })`);
    const r = await page.click(sel);
    assert.ok(r.inView && r.hit, `click ${sel}: ${JSON.stringify(r)}`);
  };
  const open = async (page) => {
    await page.goto(api.base + PAGE);
    await page.waitFor('!!window.BladesCrewLive && !!document.querySelector(".fitd-sheet > .bs")', 10000);
  };
  const unlock = async (page, code) => {
    await press(page, '#bs-code');
    await page.type(code);
    await press(page, '[data-act="unlock"]');
    await page.waitFor('/Unlocked on this phone/.test(document.querySelector(".codebar").textContent)', 5000);
  };
  const waitPuts = async (n) => {
    const t0 = Date.now();
    while (api.puts().length < n) {
      if (Date.now() - t0 > 8000) throw new Error(`waited for ${n} PUTs, have ${JSON.stringify(api.puts().map((p) => p.body))}`);
      await new Promise((r) => setTimeout(r, 50));
    }
    // and for the page to have its answer
    await new Promise((r) => setTimeout(r, 150));
  };

  it('the build: the island, the data script and the crew scripts in order, the code bar', () => {
    const html = fs.readFileSync(path.join(on.docs, PAGE), 'utf8');
    assert.equal(island.key, 'crew:silkshore-debts:the-silk-lanterns');
    assert.equal(island.live, true);
    assert.equal(island.name, 'The Silk Lanterns');
    assert.equal(island.seed.heat, 3);
    assert.match(island.note, /^[0-9a-f]{64}$/);
    assert.ok(Number.isInteger(island.gen) && island.gen > Date.now() - 3600e3, 'the build\'s time');
    const at = (f) => html.indexOf(`js/${f}"`);
    assert.ok(at('fitd-data.js') > 0 && at('fitd-data.js') < at('fitd-sheet.js') && at('fitd-sheet.js') < at('fitd-crew-sheet.js') && at('fitd-crew-sheet.js') < at('fitd-crew.js'));
    assert.match(fs.readFileSync(path.join(on.docs, 'js', 'fitd-data.js'), 'utf8'), /^window\.BLADES=\{/);
    assert.ok(html.includes('<div class="bs v3 locked">'));
  });

  it('without the code nothing is sent: a tap nudges the bar and asks for the code', async () => {
    await reset();
    await withPage({ width: 1300, height: 900 }, async (page) => {
      await open(page);
      await press(page, '.bs [data-k="heat"][data-i="5"]');
      await page.sleep(400);
      assert.equal(api.puts().length, 0);
      assert.ok(await page.evaluate('document.querySelector(".codebar").classList.contains("nudge")'));
      assert.match(await page.evaluate('document.querySelector(".codebar").textContent'), /Read-only\. Enter tonight's session code to change the crew sheet\./);
      assert.equal(await page.evaluate('document.activeElement.id'), 'bs-code');
      assert.equal(await page.evaluate('document.querySelector(".vitals b").textContent'), '3/9');
    });
  });

  it('the code unlocks it; the seed goes first; Heat, a claim and a Veteran pick each send their patch', async () => {
    await reset();
    await withPage({ width: 1300, height: 900 }, async (page) => {
      await open(page);
      await unlock(page, 'abcd');
      await waitPuts(1);
      assert.deepEqual(api.puts()[0].body, { key: island.key, code: 'ABCD', seed: island.seed, note: island.note, gen: island.gen });
      assert.equal(api.puts()[0].status, 200);

      // Heat
      await press(page, '.bs [data-k="heat"][data-i="5"]');
      await waitPuts(2);
      assert.deepEqual(api.puts()[1].body, { key: island.key, code: 'ABCD', patch: { heat: tapOf(3, 5) } });
      assert.equal(await page.evaluate('document.querySelector(".vitals b").textContent'), `${tapOf(3, 5)}/9`);

      // a claim: tapping one shows it, "Claim it" takes it
      const reach = await page.evaluate('document.querySelector(".bs .claim.reach").dataset.v');
      await press(page, `.bs .claim[data-v="${reach}"]`);
      await page.waitFor('/Claim it/.test(document.querySelector(".claimtip").textContent)', 3000);
      await press(page, '.bs [data-act="claimgo"]');
      await waitPuts(3);
      assert.deepEqual(api.puts()[2].body.patch, { claims: { [reach]: true } });
      assert.match(await page.evaluate('document.querySelector(".bs-toast").textContent'), /claimed/);

      // Veteran: the circle, then an ability from another crew type
      await press(page, '.bs [data-k="ab"][data-v="Veteran"][data-i="0"]');
      await waitPuts(4);
      assert.deepEqual(api.puts()[3].body.patch, { abilities: { Veteran: 1 } });
      await page.waitFor('!!document.querySelector(".vetpick")', 3000);
      await press(page, '.bs [data-act="vet-src"][data-v="bravos"]');
      const pick = await page.evaluate('(() => { const b = document.querySelector(".vetopt:not([aria-disabled])"); return { name: b.dataset.name, from: b.dataset.v }; })()');
      await press(page, `.bs .vetopt[data-name="${pick.name}"]`);
      await waitPuts(5);
      assert.deepEqual(api.puts()[4].body.patch, { veteran: { 0: { from: 'bravos', name: pick.name } } });
      assert.match(await page.evaluate('document.querySelector(".bs .ab.vet").textContent'), new RegExp(pick.name));

      // what the server holds now, read back
      const state = api.core.toState(JSON.parse(api.store.get(island.key)));
      assert.equal(state.heat, tapOf(3, 5));
      assert.equal(state.claims[reach], true);
      assert.deepEqual(state.veteran, [{ from: 'bravos', name: pick.name }]);

      // a reload shows the server's state and keeps the sheet unlocked (72 h)
      await page.reload();
      await page.waitFor(`document.querySelector(".vitals b").textContent === "${tapOf(3, 5)}/9"`, 8000);
      assert.match(await page.evaluate('document.querySelector(".codebar").textContent'), /Unlocked on this phone/);
    });
  });

  it('a record older than the page\'s note (a hand edit) gets one seed, and the page shows its own state', async () => {
    await reset();
    const old = api.core.seedRecord({ ...island.seed, heat: 8 }, Date.now(), 'an-older-note', null);
    await api.kv.put(island.key, JSON.stringify(old));
    await withPage({ width: 1300, height: 900 }, async (page) => {
      await open(page);
      await unlock(page, 'ABCD');
      await waitPuts(1);
      await page.sleep(600);
      const seeds = api.puts().filter((p) => p.body.seed);
      assert.equal(seeds.length, 1);
      assert.equal(seeds[0].body.note, island.note);
      assert.equal(await page.evaluate('document.querySelector(".vitals b").textContent'), '3/9');
      assert.equal(api.core.toState(JSON.parse(api.store.get(island.key))).heat, 3);
    });
  });

  it('a refused code locks the bar again and says why: at once when the seed is due, or on the first tap', async () => {
    const MSG = '/That code didn\'t work, or no session is open tonight\./.test(document.querySelector(".codebar").textContent)';
    // no record yet: Unlock sends the seed straight away, and its 403 locks the bar
    await reset();
    await withPage({ width: 1300, height: 900 }, async (page) => {
      await open(page);
      await press(page, '#bs-code');
      await page.type('WXYZ');
      await press(page, '[data-act="unlock"]');
      await page.waitFor(MSG, 5000);
      assert.ok(await page.evaluate('document.querySelector(".codebar").classList.contains("nudge")'));
      assert.ok(api.puts().length >= 1 && api.puts().every((p) => p.status === 403));
      assert.equal(await page.evaluate('localStorage.getItem("cr:code")'), null);
      assert.equal(api.store.has(island.key), false);
    });
    // a seeded crew: the bar unlocks (nothing to send yet), the first tap's 403 locks it, and the tap is not kept
    await reset();
    assert.equal(await crewPut({ seed: island.seed, note: island.note, gen: island.gen }), 200);
    api.requests.length = 0;
    await withPage({ width: 1300, height: 900 }, async (page) => {
      await open(page);
      await unlock(page, 'WXYZ');
      await press(page, '.bs [data-k="heat"][data-i="5"]');
      await page.waitFor(MSG, 5000);
      assert.ok(await page.evaluate('document.querySelector(".codebar").classList.contains("nudge")'));
      assert.ok(api.puts().length >= 1 && api.puts().every((p) => p.status === 403));
      assert.equal(await page.evaluate('localStorage.getItem("cr:code")'), null);
      assert.equal(await page.evaluate('document.querySelector(".vitals b").textContent'), '3/9');
      assert.equal(api.core.toState(JSON.parse(api.store.get(island.key))).heat, 3);
    });
  });

  it('a phone (390 px): the four tabs show one part each', async () => {
    await reset();
    await withPage({ width: 390, height: 844 }, async (page) => {
      await open(page);
      const shown = () => page.evaluate('[...document.querySelectorAll(".bs [data-tab]")].filter((e) => getComputedStyle(e).display !== "none").map((e) => e.dataset.tab)');
      assert.ok((await shown()).every((t) => t === 'claims'));
      await press(page, '.bs .ptabs [data-v="cohorts"]');
      await page.waitFor('document.querySelector(".bs .ptabs [data-v=cohorts]").classList.contains("on")', 3000);
      assert.ok((await shown()).every((t) => t === 'cohorts'));
      assert.equal(api.puts().length, 0, 'a tab is this phone\'s own view');
    });
  });

  // Another phone's change, sent straight to the function (a phone with the code).
  const otherPhone = (patch) => crewPut({ patch });
  const crewPut = async (body) => {
    const request = new Request('http://x/api/crew', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ key: island.key, code: CODE, ...body }) });
    const crewFn = await import('../../templates-scaffold/functions/api/crew.js');
    return (await crewFn.onRequestPut({ request, env: { INBOX: api.kv } })).status;
  };
  const gets = () => api.requests.filter((q) => q.method === 'GET').length;
  const heatOf = (page) => page.evaluate('document.querySelector(".vitals b").textContent');

  it('markup another phone saves is drawn as text; a value of the wrong kind never reaches the page', async () => {
    await reset();
    const XSS = '<img src=x onerror="window.__xss=1">';
    await withPage({ width: 1300, height: 900 }, async (page) => {
      await open(page);
      await unlock(page, 'ABCD');
      await waitPuts(1);
      assert.equal(await otherPhone({ hold: XSS, heat: 6, cohorts: { 0: { name: XSS, type: 'Skulks', kind: 'gang', weak: false, impaired: false, broken: false, armor: false } } }), 200);
      await page.waitFor('document.querySelector(".vitals b").textContent === "6/9"', 25000);
      assert.equal(await page.evaluate('document.querySelector("[data-coh=\\"0\\"][data-cf=\\"name\\"]").value'), XSS);
      assert.equal(await page.evaluate('document.querySelectorAll(".bs img").length'), 0);
      assert.equal(await page.evaluate('window.__xss'), undefined);
      assert.match(await page.evaluate('document.querySelector(".vitals").textContent'), /strong/);
      // a record holding markup past the server's checks (as an older server could have left it): the page cleans
      // and escapes it all the same
      const rec = JSON.parse(api.store.get(island.key));
      for (const f of ['hold', 'coin', 'rep', 'xp', 'wanted']) rec.fields[f] = { v: XSS, t: Date.now() };
      rec.fields.heat = { v: 2, t: Date.now() };
      await api.kv.put(island.key, JSON.stringify(rec));
      await page.waitFor('document.querySelector(".vitals b").textContent === "2/9"', 25000);
      assert.equal(await page.evaluate('document.querySelectorAll(".bs img").length'), 0);
      assert.equal(await page.evaluate('window.__xss'), undefined);
      assert.doesNotMatch(await page.evaluate('document.querySelector(".vitals").innerHTML'), /onerror/);
    });
  });

  it('a redraw keeps the box being typed in: its text, caret and focus; the words are saved when it is left', async () => {
    await reset();
    await withPage({ width: 1300, height: 900 }, async (page) => {
      await page.focusEvents();
      await open(page);
      await unlock(page, 'ABCD');
      await waitPuts(1);
      await press(page, 'textarea[data-f="notes"]');
      await page.type(' MID-TYPING');
      const caret = await page.evaluate('document.activeElement.selectionStart');
      // the box keeps focus but nobody types: after 10 s quiet a poll redraws as usual
      await page.sleep(10500);
      assert.equal(await otherPhone({ heat: 8 }), 200);
      await page.waitFor('document.querySelector(".vitals b").textContent === "8/9"', 25000);
      assert.equal(await page.evaluate('document.activeElement.dataset.f'), 'notes');
      assert.ok((await page.evaluate('document.activeElement.value')).endsWith(' MID-TYPING'));
      assert.equal(await page.evaluate('document.activeElement.selectionStart'), caret);
      await press(page, '[data-a="head"]');
      await page.sleep(500);
      assert.ok(api.core.toState(JSON.parse(api.store.get(island.key))).notes.endsWith(' MID-TYPING'), 'saved on leaving the box');
    });
  });

  it('while a box is being typed in (a key in the last 10 s) a poll does not replace it; 10 s after the last key it does', async () => {
    await reset();
    await withPage({ width: 1300, height: 900 }, async (page) => {
      await page.focusEvents();
      await open(page);
      await unlock(page, 'ABCD');
      await waitPuts(1);
      await press(page, 'textarea[data-f="notes"]');
      await page.evaluate('window.__box = document.activeElement');
      assert.equal(await otherPhone({ heat: 8 }), 200);
      const before = gets();
      let typed = '';
      // a key a second until a poll has brought the change, and two more after it
      for (let extra = 0; extra < 2;) {
        await page.type('k'); typed += 'k';
        await page.sleep(1000);
        if (gets() > before) extra++;
        if (typed.length > 30) throw new Error('no poll came');
      }
      assert.equal(await heatOf(page), '3/9', 'not redrawn while typing');
      assert.equal(await page.evaluate('window.__box === document.activeElement && document.body.contains(window.__box)'), true, 'the same box, still focused');
      const stop = Date.now();
      await page.waitFor('document.querySelector(".vitals b").textContent === "8/9"', 15000);
      assert.ok(Date.now() - stop >= 8000, 'it waited for the quiet');
      assert.equal(await page.evaluate('document.activeElement.dataset.f'), 'notes');
      const v = await page.evaluate('document.activeElement.value');
      assert.ok(v.endsWith(typed), 'the typed text is kept');
      assert.equal(await page.evaluate('document.activeElement.selectionStart'), v.length);
    });
  });

  it('a locked phone with the code box focused still takes another phone\'s change, and keeps the code typed so far', async () => {
    await reset();
    const seed = await crewPut({ seed: island.seed, note: island.note, gen: island.gen });
    assert.equal(seed, 200);
    await withPage({ width: 1300, height: 900 }, async (page) => {
      await open(page);
      await press(page, '.bs [data-k="heat"][data-i="5"]');
      assert.equal(await page.evaluate('document.activeElement.id'), 'bs-code');
      await page.type('AB');
      assert.equal(await otherPhone({ heat: 1 }), 200);
      await page.waitFor('document.querySelector(".vitals b").textContent === "1/9"', 35000);
      assert.equal(await page.evaluate('document.activeElement.id'), 'bs-code');
      assert.equal(await page.evaluate('document.activeElement.value'), 'AB');
    });
  });

  it('a redraw waits while a finger is down, and the tap still counts', async () => {
    await reset();
    await withPage({ width: 1300, height: 900 }, async (page) => {
      await open(page);
      await unlock(page, 'ABCD');
      await waitPuts(1);
      const sel = '.bs [data-k="coin"][data-i="0"]';
      await page.evaluate(`document.querySelector(${JSON.stringify(sel)}).scrollIntoView({ behavior: 'instant', block: 'center' }); window.__sheet = document.querySelector('.fitd-sheet > .bs')`);
      const r = await page.box(sel);
      const x = r.left + r.width / 2, y = r.top + r.height / 2;
      assert.equal(await page.evaluate(`document.elementFromPoint(${x}, ${y}) === document.querySelector(${JSON.stringify(sel)})`), true, 'the press lands on the box');
      await page.mouse('mouseMoved', x, y);
      await page.mouse('mousePressed', x, y, { buttons: 1 });
      assert.equal(await otherPhone({ heat: 7 }), 200);
      const before = gets();
      const t0 = Date.now();
      while (gets() === before) { if (Date.now() - t0 > 25000) throw new Error('no poll'); await page.sleep(100); }
      await page.sleep(500);
      assert.equal(await page.evaluate('window.__sheet === document.querySelector(".fitd-sheet > .bs")'), true, 'not redrawn under the finger');
      assert.equal(await heatOf(page), '3/9');
      await page.mouse('mouseReleased', x, y);
      await waitPuts(2);
      assert.deepEqual(api.puts()[1].body.patch, { coin: tapOf(3, 0) });
      await page.waitFor('document.querySelector(".vitals b").textContent === "7/9"', 5000);
    });
  });

  it('two phones changing different fields within a second: both changes survive, on both phones', async () => {
    await reset();
    await withPage({ width: 1300, height: 900 }, async (a) => {
      await open(a);
      await unlock(a, 'ABCD');
      await waitPuts(1);
      const b = await a.newTab(api.base + PAGE);
      await b.waitFor('!!window.BladesCrewLive && /Unlocked/.test(document.querySelector(".codebar").textContent)', 10000);
      assert.equal(await b.evaluate('document.visibilityState'), 'visible');
      const up = await a.evaluate('document.querySelector(".bs [data-k^=\\"up:\\"]:not(.on)").dataset.k');
      await press(a, '.bs [data-k="heat"][data-i="5"]');
      await press(b, `.bs [data-k="${up}"][data-i="0"]`);
      const both = `document.querySelector(".vitals b").textContent === "${tapOf(3, 5)}/9" && document.querySelector('.bs [data-k="${up}"][data-i="0"]').classList.contains("on")`;
      await a.waitFor(both, 30000);
      await b.waitFor(both, 30000);
      const state = api.core.toState(JSON.parse(api.store.get(island.key)));
      assert.equal(state.heat, tapOf(3, 5));
      assert.equal(state.upgrades[up.slice(3)], 1);
    });
  });

  it('live stats off: no code bar, the taps kept in this browser across a reload, nothing sent', async () => {
    const local = await serve(off.docs);
    try {
      await withPage({ width: 1300, height: 900 }, async (page) => {
        await page.goto(local.base + PAGE);
        await page.waitFor('!!window.BladesCrewLive && !!document.querySelector(".fitd-sheet > .bs")', 10000);
        assert.equal(await page.evaluate('document.querySelector(".codebar")'), null);
        await press(page, '.bs [data-k="heat"][data-i="5"]');
        await page.waitFor(`document.querySelector(".vitals b").textContent === "${tapOf(3, 5)}/9"`, 3000);
        await page.reload();
        await page.waitFor(`document.querySelector(".vitals b").textContent === "${tapOf(3, 5)}/9"`, 5000);
        assert.equal(local.requests.length, 0);
      });
    } finally { local.server.close(); }
  });
});
