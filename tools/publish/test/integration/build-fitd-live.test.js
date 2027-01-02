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
  it('writes the crew and scoundrel pages\' scripts and the Blades data with the sheet pages', () => {
    const s = site(true);
    try {
      const js = path.join(s.docs, 'js');
      fs.rmSync(js, { recursive: true, force: true });
      const log = console.log; const warn = console.warn;
      console.log = () => {}; console.warn = () => {};
      try { build({ configPath: path.join(s.work, 'config.json'), assumeKv: true, only: 'sheets' }); } finally { console.log = log; console.warn = warn; }
      for (const f of ['fitd-data.js', 'fitd-sheet.js', 'fitd-crew-sheet.js', 'fitd-client.js', 'fitd-crew.js', 'live-state.js', 'fitd-live.js']) assert.ok(fs.existsSync(path.join(js, f)), f);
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
    await page.still(sel);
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
    assert.match(fs.readFileSync(path.join(on.docs, 'js', 'fitd-data.js'), 'utf8'), /^\/\* Blades in the Dark .*Creative Commons Attribution 3\.0.*\*\/\nwindow\.BLADES=\{/);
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
      assert.match(await page.evaluate('document.querySelector(".codebar").textContent'), /Read-only\. Enter the code word to change the crew sheet\./);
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

      // a reload shows the server's state and keeps the sheet unlocked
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
    const MSG = '/That code word didn\'t work: ask your GM for it\./.test(document.querySelector(".codebar").textContent)';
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

  it('a phone (390 px): the Contacts tab shows the contacts list, and a contact can be marked from it', async () => {
    await reset();
    await withPage({ width: 390, height: 844 }, async (page) => {
      await open(page);
      await press(page, '.bs .ptabs [data-v="contacts"]');
      await page.waitFor('document.querySelector(".bs .ptabs [data-v=contacts]").classList.contains("on")', 3000);
      const box = await page.evaluate('(() => { const b = document.querySelector(".bs [data-a=contacts]"); const r = b.getBoundingClientRect(); return { w: r.width, h: r.height, n: b.querySelectorAll("[data-k=contact]").length }; })()');
      assert.ok(box.w > 0 && box.h > 0 && box.n > 0, `the contacts list is on screen: ${JSON.stringify(box)}`);
      await unlock(page, 'abcd');
      await press(page, '.bs [data-k="contact"]');
      await waitPuts(2);
      assert.ok(api.puts().some((p) => p.body.patch && p.body.patch.contacts), JSON.stringify(api.puts().map((p) => p.body)));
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

  it('a cohort\'s Weak, Impaired and Broken are one harm track: marking one clears the others; Armor stands apart', async () => {
    const local = await serve(off.docs);
    try {
      await withPage({ width: 1300, height: 900 }, async (page) => {
        await page.goto(local.base + PAGE);
        await page.waitFor('!!window.BladesCrewLive && !!document.querySelector(".fitd-sheet > .bs")', 10000);
        const flag = (v) => `.bs [data-k="cohflag"][data-i="0"][data-v="${v}"]`;
        const on = () => page.evaluate(`['weak', 'impaired', 'broken', 'armor'].filter((v) => document.querySelector('.bs [data-k="cohflag"][data-i="0"][data-v="' + v + '"]').classList.contains('on'))`);
        await press(page, flag('armor'));
        await press(page, flag('weak'));
        await page.waitFor(`document.querySelector(${JSON.stringify(flag('weak'))}).classList.contains('on')`, 3000);
        await press(page, flag('impaired'));
        await page.waitFor(`document.querySelector(${JSON.stringify(flag('impaired'))}).classList.contains('on')`, 3000);
        assert.deepEqual(await on(), ['impaired', 'armor']);
        await press(page, flag('impaired'));
        await page.waitFor(`!document.querySelector(${JSON.stringify(flag('impaired'))}).classList.contains('on')`, 3000);
        assert.deepEqual(await on(), ['armor']);
      });
    } finally { local.server.close(); }
  });

  it('a phone (390 px): the crew\'s Reputation, once chosen, opens on a tap and takes another', async () => {
    const local = await serve(off.docs);
    try {
      await withPage({ width: 390, height: 844 }, async (page) => {
        await page.goto(local.base + PAGE);
        await page.waitFor('!!window.BladesCrewLive && !!document.querySelector(".fitd-sheet > .bs")', 10000);
        await press(page, '.bs .ptabs [data-v="contacts"]');
        const rep = (v) => `.bs [data-k="reputation"][data-v="${v}"]`;
        const seen = () => page.evaluate('[...document.querySelectorAll(".bs [data-k=reputation]")].filter((b) => getComputedStyle(b).display !== "none").map((b) => b.dataset.v)');
        assert.deepEqual(await seen(), ['Subtle']);
        await press(page, rep('Subtle'));
        assert.ok((await seen()).length > 1, 'the list opened');
        await press(page, rep('Daring'));
        await page.waitFor(`document.querySelector(${JSON.stringify(rep('Daring'))}).classList.contains('on')`, 3000);
        assert.deepEqual(await seen(), ['Daring']);
      });
    } finally { local.server.close(); }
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

// ------------------------------------------------------------------------------------------------ the scoundrel sheet
// The scoundrel sheet, live (#1064 Task 8): the player taps everything on their own sheet and it saves through the PC
// store (/api/loadout, answered here by the site's own function over the same store in memory); the crew's Mastery
// and upgrades come from the crew record, read on the crew sheet's 20 s rhythm. With no live backend the sheet saves
// in this browser.
async function servePc(docs) {
  const api = await serve(docs);
  const loadoutFn = await import('../../templates-scaffold/functions/api/loadout.js');
  const crewHandler = api.server.listeners('request')[0];
  api.server.removeAllListeners('request');
  api.server.on('request', async (req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1');
    if (url.pathname === '/api/loadout-list') {
      const listFn = await import('../../templates-scaffold/functions/api/loadout-list.js');
      const response = await listFn.onRequestGet({ request: new Request(url), env: { INBOX: api.kv } });
      api.requests.push({ method: 'GET', path: '/api/loadout-list', url: url.search, status: response.status });
      res.writeHead(response.status, { 'content-type': 'application/json' });
      return res.end(Buffer.from(await response.arrayBuffer()));
    }
    if (url.pathname !== '/api/loadout') return crewHandler(req, res);
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const raw = Buffer.concat(chunks);
    const request = new Request(url, { method: req.method, headers: { 'content-type': 'application/json' }, body: raw.length ? raw : undefined });
    const env = { INBOX: api.kv };
    const response = req.method === 'PUT' ? await loadoutFn.onRequestPut({ request, env }) : await loadoutFn.onRequestGet({ request, env });
    api.requests.push({ method: req.method, path: '/api/loadout', url: url.search, body: raw.length ? JSON.parse(raw) : null, status: response.status });
    res.writeHead(response.status, { 'content-type': 'application/json' });
    res.end(Buffer.from(await response.arrayBuffer()));
  });
  api.loadoutPuts = () => api.requests.filter((q) => q.path === '/api/loadout' && q.method === 'PUT');
  return api;
}
const PC = (slug) => `/characters/pcs/${slug}.html`;
const pcIslandOf = (html) => JSON.parse(html.match(/<script type="application\/json" id="fitd-live-data">([\s\S]*?)<\/script>/)[1].replace(/\\u003c/g, '<'));

describe('the Blades scoundrel sheet, live in a browser', { skip: browserSkip() }, () => {
  let on, off, api;
  before(async () => {
    on = site(true); off = site(false);
    api = await servePc(on.docs);
  });
  after(() => {
    if (api) api.server.close();
    for (const s of [on, off]) if (s) fs.rmSync(s.work, { recursive: true, force: true, maxRetries: 3 });
  });
  const reset = async () => { api.store.clear(); api.requests.length = 0; await api.kv.put('config:code', CODE); };
  const press = async (page, sel) => {
    await page.evaluate(`document.querySelector(${JSON.stringify(sel)}).scrollIntoView({ behavior: 'instant', block: 'center' })`);
    await page.still(sel);
    const r = await page.click(sel);
    assert.ok(r.inView && r.hit, `click ${sel}: ${JSON.stringify(r)}`);
  };
  const openPc = async (page, slug, base = api.base) => {
    await page.goto(base + PC(slug));
    await page.waitFor('!!window.BladesLive && !!document.querySelector(".fitd-sheet > .bs") && document.documentElement.classList.contains("fitd-live-active")', 10000);
  };
  const lastBlob = () => { const p = api.loadoutPuts(); return p.length ? p[p.length - 1].body.state : null; };
  const waitBlob = async (test, what) => {
    const t0 = Date.now();
    while (!(lastBlob() && test(lastBlob()))) {
      if (Date.now() - t0 > 8000) throw new Error(`waited for a saved ${what}; last ${JSON.stringify(lastBlob())}`);
      await new Promise((r) => setTimeout(r, 50));
    }
  };

  it('the build: a scoundrel page carries its island and loads the store, the data, the sheet, the shared client and the live sheet, once each, in order', () => {
    for (const s of [on, off]) {
      const html = fs.readFileSync(path.join(s.docs, PC('marta-greaves')), 'utf8');
      const island = pcIslandOf(html);
      assert.equal(island.live, s === on);
      assert.equal(island.crew.key, 'crew:silkshore-debts:the-silk-lanterns');
      const at = (f) => html.indexOf(`js/${f}"`);
      const order = ['live-state.js', 'fitd-data.js', 'fitd-sheet.js', 'fitd-client.js', 'fitd-live.js'];
      for (let i = 1; i < order.length; i++) assert.ok(at(order[i - 1]) > 0 && at(order[i - 1]) < at(order[i]), order[i]);
      for (const f of order) assert.equal(html.split(`js/${f}"`).length, 2, `${f} once`);
    }
  });

  it('stress to the top shows the trauma prompt and forces nothing; a trauma then clears stress, with undo; KV holds it', async () => {
    await reset();
    await withPage({ width: 1300, height: 900 }, async (page) => {
      await openPc(page, 'marta-greaves');
      assert.equal(await page.evaluate('document.querySelector(".v-stress b").textContent'), '2/9');
      await press(page, '.bs [data-k="stress"][data-i="8"]');
      await page.waitFor('document.querySelector(".v-stress b").textContent === "9/9"', 3000);
      assert.match(await page.evaluate('document.querySelector(".v-pick").textContent'), /Stress is full\. Pick a trauma and stress clears, or carry on and sort it later\./);
      assert.equal(await page.evaluate('document.querySelectorAll(".tnames button").length'), 8);
      await waitBlob((b) => b.stress === 9, 'stress of 9');
      assert.deepEqual(lastBlob().trauma, ['Cold']);
      assert.equal(lastBlob().v, 1);
      await page.sleep(500);
      assert.equal(await page.evaluate('document.querySelector(".v-trauma b").textContent'), '1/4');
      // a trauma taken: stress clears, the toast offers undo
      await press(page, '.bs .tnames [data-v="Haunted"]');
      await page.waitFor('document.querySelector(".v-stress b").textContent === "0/9"', 3000);
      assert.match(await page.evaluate('document.querySelector(".bs-toast").textContent'), /Haunted: trauma taken, stress cleared/);
      await waitBlob((b) => b.stress === 0 && b.trauma.includes('Haunted'), 'trauma');
      await press(page, '.bs-toast button');
      await page.waitFor('document.querySelector(".v-stress b").textContent === "9/9" && document.querySelector(".v-trauma b").textContent === "1/4"', 3000);
      await waitBlob((b) => b.stress === 9 && !b.trauma.includes('Haunted'), 'undo');
      // this browser's copy gone (the device id kept: it is the player's key), the sheet reads back from KV
      await page.evaluate('Object.keys(localStorage).filter(k => k.startsWith("loadout:silkshore-debts:")).forEach(k => localStorage.removeItem(k))');
      await page.reload();
      await page.waitFor('!!window.BladesLive && document.querySelector(".v-stress b").textContent === "9/9"', 8000);
    });
  });

  it('Mule taken through Veteran shows loads of 5, 7 and 8', async () => {
    await reset();
    await withPage({ width: 1300, height: 900 }, async (page) => {
      await openPc(page, 'tobin-fell');
      assert.deepEqual(await page.evaluate('[...document.querySelectorAll(".bs .load [data-act=load]")].map(b => b.textContent)'), ['3 light', '5 normal', '6 heavy']);
      await press(page, '.bs [data-k="ab"][data-v="Veteran"][data-i="0"]');
      await page.waitFor('!!document.querySelector(".vetpick")', 3000);
      await press(page, '.bs [data-act="vet-src"][data-v="cutter"]');
      await press(page, '.bs .vetopt[data-name="Mule"]');
      await page.waitFor('/Mule \\(Cutter\\): taken as Veteran/.test(document.querySelector(".bs-toast").textContent)', 3000);
      assert.deepEqual(await page.evaluate('[...document.querySelectorAll(".bs .load [data-act=load]")].map(b => b.textContent)'), ['5 light', '7 normal', '8 heavy']);
      await press(page, '.bs [data-act="load"][data-v="normal"]');
      await page.waitFor('document.querySelector(".v-load button").textContent === "0/7"', 3000);
      await waitBlob((b) => b.load === 'normal' && b.veteran[0] && b.veteran[0].name === 'Mule', 'Mule and load');
      assert.ok(!('vetOpen' in lastBlob()) && !('tab' in lastBlob()));
    });
  });

  it('Vigorous shows one healing segment filled, which a tap cannot clear; the clock fills at three more', async () => {
    await reset();
    await withPage({ width: 1300, height: 900 }, async (page) => {
      await openPc(page, 'nyra-vale');
      await press(page, '.bs [data-k="ab"][data-v="Veteran"][data-i="0"]');
      await page.waitFor('!!document.querySelector(".vetpick")', 3000);
      await press(page, '.bs [data-act="vet-src"][data-v="cutter"]');
      await press(page, '.bs .vetopt[data-name="Vigorous"]');
      const segs = '[...document.querySelectorAll(".bs [data-k=healing]")].map(p => p.getAttribute("class")).join("|")';
      await page.waitFor(`${segs} === "seg on fixed|seg|seg|seg"`, 3000);
      assert.match(await page.evaluate('document.querySelector("[data-a=harm] .side").textContent'), /Healing 1\/4/);
      await press(page, '.bs [data-k="healing"][data-i="0"]');
      await page.sleep(300);
      assert.equal(await page.evaluate(segs), 'seg on fixed|seg|seg|seg');
      await press(page, '.bs [data-k="healing"][data-i="1"]');
      await press(page, '.bs [data-k="healing"][data-i="2"]');
      assert.ok(!(await page.evaluate('/Healing clock full/.test(document.querySelector("[data-a=harm]").textContent)')));
      await press(page, '.bs [data-k="healing"][data-i="3"]');
      await page.waitFor('/Healing clock full/.test(document.querySelector("[data-a=harm]").textContent)', 3000);
      await waitBlob((b) => b.healing === 3, 'healing of 3');
      // the harm drops a level and the clock clears, to its one fixed segment
      await press(page, '.bs [data-act="heal"]');
      await page.waitFor(`${segs} === "seg on fixed|seg|seg|seg"`, 3000);
      await waitBlob((b) => b.healing === 0, 'healing cleared');
    });
  });

  it('the crew\'s Mastery, filled on the crew sheet in another tab, opens the fourth dot within a poll', async () => {
    await reset();
    await withPage({ width: 1300, height: 900 }, async (crewTab) => {
      await crewTab.goto(api.base + PAGE);
      await crewTab.waitFor('!!window.BladesCrewLive && !!document.querySelector(".fitd-sheet > .bs")', 10000);
      await press(crewTab, '#bs-code');
      await crewTab.type('abcd');
      await press(crewTab, '[data-act="unlock"]');
      await crewTab.waitFor('/Unlocked on this phone/.test(document.querySelector(".codebar").textContent)', 5000);
      const pc = await crewTab.newTab(api.base + PC('marta-greaves'));
      await pc.waitFor('!!window.BladesLive && document.documentElement.classList.contains("fitd-live-active")', 10000);
      assert.equal(await pc.evaluate('document.querySelectorAll(".bs .dot.lock").length'), 12);
      assert.match(await pc.evaluate('document.querySelector(".bs [data-k=dot]").parentElement.parentElement.parentElement.textContent'), /The fourth dot opens with the crew's Mastery\./);
      // tapping a locked fourth dot says why, and changes nothing
      await press(pc, '.bs [data-k="dot"][data-v="hunt"][data-i="3"]');
      await pc.waitFor('/The fourth dot needs the crew\'s Mastery upgrade/.test(document.querySelector(".bs-toast").textContent)', 3000);
      for (let i = 0; i < 4; i++) await press(crewTab, `.bs [data-k="mastery"][data-i="${i}"]`);
      const t0 = Date.now();
      await pc.waitFor('document.querySelectorAll(".bs .dot.lock").length === 0', 30000);
      assert.ok(Date.now() - t0 < 25000);
      assert.match(await pc.evaluate('document.querySelector("[data-a=actions]").textContent'), /Mastery: the fourth dot is open\./);
      // the PC page never wrote the crew
      assert.ok(api.requests.filter((q) => q.method === 'PUT' && q.path !== '/api/loadout').every((q) => q.body.key === 'crew:silkshore-debts:the-silk-lanterns'));
      assert.equal(api.loadoutPuts().filter((q) => 'mastery' in q.body.state).length, 0);
    });
  });

  it('stress tapped before unlocking the crew sheet is still there after unlocking: the session code takes the device\'s state', async () => {
    await reset();
    await withPage({ width: 1300, height: 900 }, async (page) => {
      await openPc(page, 'marta-greaves');
      await press(page, '.bs [data-k="stress"][data-i="4"]');
      await page.waitFor('document.querySelector(".v-stress b").textContent === "5/9"', 3000);
      await waitBlob((b) => b.stress === 5, 'stress of 5');
      await page.goto(api.base + PAGE);
      await page.waitFor('!!window.BladesCrewLive && !!document.querySelector(".fitd-sheet > .bs")', 10000);
      await press(page, '#bs-code');
      await page.type('abcd');
      await press(page, '[data-act="unlock"]');
      await page.waitFor('/Unlocked on this phone/.test(document.querySelector(".codebar").textContent)', 5000);
      await openPc(page, 'marta-greaves');
      await page.sleep(800);
      assert.equal(await page.evaluate('document.querySelector(".v-stress b").textContent'), '5/9');
      // and KV holds it under the code's key
      const codeKey = api.loadoutPuts().map((q) => q.body.key).find((k) => k.endsWith(':ABCD'));
      assert.equal(codeKey, 'loadout:silkshore-debts:marta-greaves:ABCD');
      assert.equal(JSON.parse(api.store.get(codeKey)).stress, 5);
    });
  });

  it('a phone (390 px): a choice list with nothing chosen shows every choice, and a tap picks one', async () => {
    const local = await servePc(off.docs);
    try {
      await withPage({ width: 390, height: 844 }, async (page) => {
        await openPc(page, 'marta-greaves', local.base);
        await press(page, '.bs .ptabs [data-v="life"]');
        const her = (v) => `.bs [data-k="heritage"][data-v="${v}"]`;
        const seen = () => page.evaluate('[...document.querySelectorAll(".bs [data-k=heritage]")].filter((b) => getComputedStyle(b).display !== "none").map((b) => b.dataset.v)');
        assert.deepEqual(await seen(), ['Skovlan'], 'the choice made, alone');
        await press(page, her('Skovlan'));        // opens the list
        await press(page, her('Skovlan'));        // and unpicks it
        await page.waitFor(`!document.querySelector(${JSON.stringify(her('Skovlan'))}).classList.contains('on')`, 3000);
        assert.equal((await seen()).length, 6, 'nothing chosen: every choice shows');
        await press(page, her('Iruvia'));
        await page.waitFor(`document.querySelector(${JSON.stringify(her('Iruvia'))}).classList.contains('on')`, 3000);
        assert.deepEqual(await seen(), ['Iruvia']);
      });
    } finally { local.server.close(); }
  });

  it('with no live backend the sheet saves in this browser: kept across a reload, nothing sent', async () => {
    const local = await servePc(off.docs);
    try {
      await withPage({ width: 1300, height: 900 }, async (page) => {
        await openPc(page, 'marta-greaves', local.base);
        await press(page, '.bs [data-k="coin"][data-i="0"]');
        await page.waitFor('document.querySelector(".bs [data-k=coin][data-i=\\"1\\"]").classList.contains("on") === false', 3000);
        const kept = await page.evaluate('(() => { const k = Object.keys(localStorage).find(k => k.startsWith("loadout:silkshore-debts:marta-greaves:")); return k && JSON.parse(localStorage.getItem(k)); })()');
        assert.ok(kept, 'a loadout key in localStorage');
        assert.equal(kept.coin, 1);
        assert.equal(kept.v, 1);
        await page.reload();
        await page.waitFor('!!window.BladesLive && document.querySelectorAll(".bs [data-k=coin].on").length === 1', 5000);
        assert.equal(local.requests.length, 0);
      });
    } finally { local.server.close(); }
  });
});

const BOARD = '/characters/pcs/index.html';
describe('the Blades party board', () => {
  it('the build: the board, its island and its scripts and styles on the party page; no island with live stats off', () => {
    const on = site(true), off = site(false);
    try {
      const html = fs.readFileSync(path.join(on.docs, BOARD), 'utf8');
      assert.match(html, /<section class="bs bs-board" aria-label="Party status">/);
      assert.equal((html.match(/<div class="pc">/g) || []).length, 3, 'a card per scoundrel, none for the crew');
      assert.match(html, /<div class="strip"><a href="\.\.\/crew\/the-silk-lanterns\.html" data-crew="crew:silkshore-debts:the-silk-lanterns">The Silk Lanterns<\/a>/);
      const m = JSON.parse(html.match(/<script type="application\/json" id="fitd-party-data">([\s\S]*?)<\/script>/)[1].replace(/\\u003c/g, '<'));
      assert.deepEqual(m.pcs.map((p) => p.pcSlug), ['marta-greaves', 'nyra-vale', 'tobin-fell']);
      assert.equal(m.crews.length, 1);
      const at = (f) => html.indexOf(`js/${f}"`);
      const order = ['party-core.js', 'fitd-data.js', 'fitd-sheet.js', 'fitd-crew-sheet.js', 'fitd-client.js', 'fitd-live.js', 'fitd-crew.js', 'fitd-party.js'].map(at);
      assert.ok(order.every((n, i) => n > 0 && (i === 0 || n > order[i - 1])), JSON.stringify(order));
      assert.match(html, /<link rel="stylesheet" href="\.\.\/\.\.\/css\/fitd-sheet\.css">/);
      for (const f of ['fitd-party.js', 'party-core.js']) assert.ok(fs.existsSync(path.join(on.docs, 'js', f)), f);
      const dead = fs.readFileSync(path.join(off.docs, BOARD), 'utf8');
      assert.match(dead, /<section class="bs bs-board"/);
      assert.doesNotMatch(dead, /fitd-party-data|fitd-party\.js/);
      assert.match(dead, /css\/fitd-sheet\.css/);
    } finally { for (const s of [on, off]) fs.rmSync(s.work, { recursive: true, force: true, maxRetries: 3 }); }
  });
});

describe('the Blades party board, live in a browser', { skip: browserSkip() }, () => {
  let on, api;
  before(async () => { on = site(true); api = await servePc(on.docs); });
  after(() => { if (api) api.server.close(); if (on) fs.rmSync(on.work, { recursive: true, force: true, maxRetries: 3 }); });
  const reset = async () => { api.store.clear(); api.requests.length = 0; await api.kv.put('config:code', CODE); };
  const press = async (page, sel) => {
    await page.evaluate(`document.querySelector(${JSON.stringify(sel)}).scrollIntoView({ behavior: 'instant', block: 'center' })`);
    await page.still(sel);
    const r = await page.click(sel);
    assert.ok(r.inView && r.hit, `click ${sel}: ${JSON.stringify(r)}`);
  };
  const card = (name) => `[...document.querySelectorAll('.bs-board .pc')].find(c => c.textContent.includes(${JSON.stringify(name)}))`;
  const line = (name, label) => `(${card(name)}.querySelector('.ln:nth-of-type(${label})') || {}).textContent`;
  // a real click on the board page is the reader's touch: the poller asks at once
  const nudge = async (page) => { await page.click('.bs-board h2'); };

  it('follows a scoundrel\'s sheet and the crew sheet, each in its own tab, within a poll', async () => {
    await reset();
    await withPage({ width: 1300, height: 900 }, async (boardTab) => {
      await boardTab.goto(api.base + BOARD);
      await boardTab.waitFor('!!window.BladesParty && api_ready()'.replace('api_ready()', 'document.querySelectorAll(".bs-board .pc").length === 3'), 10000);
      await boardTab.sleep(500);
      // from the notes: Marta's stress, no one has tapped anything
      assert.match(await boardTab.evaluate(`${card('Marta')}.textContent`), /Stress2 \/ 9/);
      const heat0 = await boardTab.evaluate('document.querySelector(".bs-board .strip").textContent');
      assert.match(heat0, /Heat3 \/ 9/);

      const sheet = await boardTab.newTab(api.base + PC('marta-greaves'));
      await sheet.waitFor('!!window.BladesLive && document.documentElement.classList.contains("fitd-live-active")', 10000);
      await press(sheet, '.bs [data-k="stress"][data-i="6"]');
      const t0 = Date.now();
      while (!api.loadoutPuts().some((q) => q.body.state.stress === 7)) {
        if (Date.now() - t0 > 8000) throw new Error('the sheet never saved stress 7');
        await new Promise((r) => setTimeout(r, 50));
      }
      await nudge(boardTab);
      await boardTab.waitFor(`/Stress7 \\/ 9/.test(${card('Marta')}.textContent)`, 8000);
      assert.equal(await boardTab.evaluate(`${card('Marta')}.querySelectorAll('.meter i.on').length`), 7);
      assert.match(await boardTab.evaluate(`${card('Nyra')}.textContent`), /Stress4 \/ 9/);

      const crewTab = await boardTab.newTab(api.base + PAGE);
      await crewTab.waitFor('!!window.BladesCrewLive && !!document.querySelector(".fitd-sheet > .bs")', 10000);
      await press(crewTab, '#bs-code');
      await crewTab.type('abcd');
      await press(crewTab, '[data-act="unlock"]');
      await crewTab.waitFor('/Unlocked on this phone/.test(document.querySelector(".codebar").textContent)', 5000);
      await press(crewTab, '.bs [data-k="heat"][data-i="6"]');
      await crewTab.waitFor('document.querySelector(".vitals b").textContent === "7/9"', 5000);
      await new Promise((r) => setTimeout(r, 400));
      await nudge(boardTab);
      await boardTab.waitFor('/Heat7 \\/ 9/.test(document.querySelector(".bs-board .strip").textContent)', 8000);

      // the board only reads: no PUT came from it, no list() was called, and the roster answered
      assert.ok(api.requests.filter((q) => q.path === '/api/loadout-list').every((q) => q.status === 200));
      assert.ok(api.requests.filter((q) => q.path === '/api/loadout-list').length >= 2);
      assert.equal(api.requests.filter((q) => q.method === 'GET' && q.url.startsWith('?key=crew')).length > 0, true);
    });
  });
});
