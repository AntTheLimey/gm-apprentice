'use strict';
// The Map (the campaign map note: a map whose `map_of` is the Campaign Overview), in a real browser against the real
// server, by real input only (helpers/cdp.js):
// - the switch reads Stage | Read | Star Map (the note's name); Map shows the GM's copy full screen (no Wings, no Reference
//   Panel);
// - Show the players puts the players' copy up over everything on /players; leaving Map leaves it up, and the Stage panel's
//   "Map up · Take down" takes it down;
// - while it is up, the GM's moves on his map reach the players' map;
// - a vault with no Map has no Map button.
// The maps are a tiny fixture pair (fixtures/run-sheet-map) with a stand-in window.__map; never the real star map.
const { describe, it, after } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createTableServer, listenLocal } = require('../lib/run-sheet/server');
const { listSessions, pickSession } = require('../lib/run-sheet/sessions');
const { browserSkip } = require('./helpers/browser');
const { withPage } = require('./helpers/cdp');
const { q, until, openRunSheet, tap } = require('./helpers/stage-page');

const FIXTURE = path.join(__dirname, 'fixtures', 'run-sheet-players');
const MAPS = path.join(__dirname, 'fixtures', 'run-sheet-map');
const DIR = '_meta/tooling/map';
const made = [];
const servers = [];
after(async () => {
  for (const t of servers) { try { await t.close(); } catch { /* closed */ } }
  for (const d of made) fs.rmSync(d, { recursive: true, force: true });
});

async function start(withMap) {
  const vault = fs.mkdtempSync(path.join(os.tmpdir(), 'rs-map-b-'));
  made.push(vault);
  fs.cpSync(FIXTURE, vault, { recursive: true });
  fs.mkdirSync(path.join(vault, DIR), { recursive: true });
  for (const f of ['gm-map.html', 'players-map.html']) fs.copyFileSync(path.join(MAPS, f), path.join(vault, DIR, f));
  fs.mkdirSync(path.join(vault, '_Campaign'), { recursive: true });
  fs.writeFileSync(path.join(vault, '_Campaign', 'Campaign Overview.md'), '---\nname: The Test Campaign\ntype: campaign_overview\n---\n\nThe campaign.\n');
  const doc = (rel, fm) => fs.writeFileSync(path.join(vault, rel), `---\n${fm}type: document\ndoc_type: map\n---\n\nA map.\n`);
  if (withMap) {
    // the pages in the pictures folder, the map notes naming them; `withMap` may add more campaign maps
    fs.copyFileSync(path.join(vault, DIR, 'players-map.html'), path.join(vault, '_attachments', 'star-map.html'));
    fs.copyFileSync(path.join(vault, DIR, 'gm-map.html'), path.join(vault, '_attachments', 'star-map-gm.html'));
    doc('Documents/Star Map.md', 'name: Star Map\nmap_of: "[[Campaign Overview]]"\nportrait: star-map.html\n');
    doc('Documents/Star Map (GM).md', 'name: Star Map (GM)\nplayer_version: "[[Star Map]]"\nportrait: star-map-gm.html\n');
  }
  if (withMap && withMap.extra) for (const [rel, fm] of Object.entries(withMap.extra)) doc(rel, fm);
  if (withMap === 'images' || (withMap && withMap.images)) {
    for (const f of ['Documents/Star Map.md', 'Documents/Star Map (GM).md']) fs.rmSync(path.join(vault, f));
    doc('Documents/World Map.md', 'name: World Map\nmap_of: "[[Campaign Overview]]"\nportrait: gate-map.png\n');
  }
  // an image campaign map with a GM half: `images: 'swap'` its own copy, `images: 'overlay'` a see-through layer
  if (withMap && withMap.images) {
    doc('Documents/World Map (GM).md', `name: World Map (GM)\nplayer_version: "[[World Map]]"\nkeeper_overlay: ${withMap.images === 'overlay'}\nportrait: gate-gm-secret.png\n`);
  }
  const picked = pickSession(listSessions(vault), 'Session 02 - The Test', vault);
  assert.ok(picked.session, picked.error);
  const t = createTableServer({ vaultPath: vault, session: picked.session, deps: { delayMs: 20, log: () => {} } });
  const port = await listenLocal(t.server, 0);
  servers.push(t);
  return { ...t, vault, base: `http://127.0.0.1:${port}` };
}

// what a page's map frame holds: which copy, and its stand-in map's view
const frameOf = (sel) => `(() => { const f = document.querySelector(${q(sel)}); const w = f && f.contentWindow; const d = f && f.contentDocument;
  if (!d || !d.body || !w.__map) return null; const m = w.__map;
  return { copy: d.body.dataset.map, mode: m.mode(), current: m.current(), x: m.camera.position.x, tx: m.controls.target.x, shown: f.getBoundingClientRect().width > 0 }; })()`;
const playersProbe = (players, test) => players.waitFor(`(() => { const p = JSON.parse(document.body.dataset.probe || "null"); return !!p && (${test}); })()`);

// a real click on an element inside a page's map frame, by its place on the page
async function clickInFrame(page, frameSel, sel) {
  const at = await page.evaluate(`(() => { const f = document.querySelector(${q(frameSel)}); const r = f.getBoundingClientRect();
    const e = f.contentDocument.querySelector(${q(sel)}); if (!e) return null; const b = e.getBoundingClientRect();
    return { x: r.left + b.left + b.width / 2, y: r.top + b.top + b.height / 2 }; })()`);
  assert.ok(at, `${sel} is in the map`);
  await page.clickAt(at.x, at.y);
}

describe('the Map', { skip: browserSkip() }, () => {
  it('Map shows the GM\'s copy full screen; Show the players puts theirs up; the GM\'s moves reach it; Take down', async () => {
    const run = await start(true);
    await withPage({ width: 1449, height: 900 }, async (page) => {
      await openRunSheet(page, run);
      await page.waitFor('!!document.querySelector("#mMap") && document.querySelector("#mMap").textContent === "Star Map"');
      const players = await page.newTab(`${run.base}/players?probe=1`);
      await playersProbe(players, 'p.map === false');

      // Map: the GM's copy, full screen, the grid (Wings, Stage, Reference Panel) gone
      await tap(page, '#mMap');
      await until(page, 'p.map && p.map.on');
      await page.waitFor(`(() => { const f = ${frameOf('#mapFrame')}; return !!f && f.copy === "gm" && f.shown; })()`);
      assert.strictEqual(await page.evaluate('document.getElementById("grid").hidden'), true);
      assert.strictEqual(await page.evaluate('document.getElementById("mMap").getAttribute("aria-pressed")'), 'true');
      assert.strictEqual(await page.evaluate('document.getElementById("mStage").getAttribute("aria-pressed")'), 'false');

      // Show the players: their copy over everything on their screen
      await tap(page, '#mapShow');
      await until(page, 'p.map.up === true');
      await playersProbe(players, 'p.map === true');
      await players.waitFor(`(() => { const f = ${frameOf('#mapFrame')}; return !!f && f.copy === "players" && f.shown; })()`);

      // the GM pans his map (a real click on it): the players' map follows
      await page.click('#mapFrame');
      await page.waitFor(`(() => { const f = ${frameOf('#mapFrame')}; return f.x === 1; })()`);
      await players.waitFor(`(() => { const f = ${frameOf('#mapFrame')}; return !!f && f.x === 1 && f.tx === 1; })()`);

      // back to the Stage: the map stays up, and the Stage panel says so
      await tap(page, '#mStage');
      await until(page, '!p.map.on');
      assert.strictEqual(await page.evaluate('document.getElementById("grid").hidden'), false);
      assert.strictEqual(await page.evaluate('document.getElementById("mapView").hidden'), true);
      await playersProbe(players, 'p.map === true');
      await page.waitFor('!document.getElementById("mapLive").hidden && document.getElementById("mapLive").textContent.includes("Star Map up")');
      await tap(page, '#mapDown');
      await until(page, 'p.map.up === false');
      await playersProbe(players, 'p.map === false');

      // Read, then Map again: the GM's map is where he left it (loaded once)
      await tap(page, '#mRead');
      await tap(page, '#mMap');
      await page.waitFor(`(() => { const f = ${frameOf('#mapFrame')}; return !!f && f.x === 1 && f.shown; })()`);
      assert.strictEqual(await page.evaluate('document.getElementById("read").hidden'), true);
    });
  });

  it('the map\'s "Open note" link opens that note in the Reference Panel; a note the vault lacks gets a notice', async () => {
    const run = await start(true);
    await withPage({ width: 1449, height: 900 }, async (page) => {
      await openRunSheet(page, run);
      await page.waitFor('!!document.querySelector("#mMap")');
      await tap(page, '#mMap');
      await page.waitFor(`(() => { const f = ${frameOf('#mapFrame')}; return !!f && f.copy === "gm"; })()`);
      await clickInFrame(page, '#mapFrame', '[data-ent="Vega"]');
      await page.waitFor('!!document.querySelector("#mapFrame").contentDocument.querySelector("#open-Vega")');
      await clickInFrame(page, '#mapFrame', '#open-Vega');
      // Stage comes back, and the note opens on the right
      await until(page, '!p.map.on && p.find.open && p.find.open.path === "Locations/The Gate.md" && p.find.open.loaded');
      assert.strictEqual(await page.evaluate('document.getElementById("grid").hidden'), false);
      // a note the vault does not have: the small notice, and Map stays
      await tap(page, '#mMap');
      await until(page, 'p.map.on');
      await clickInFrame(page, '#mapFrame', '[data-ent="Nowhere"]');
      await page.waitFor('!!document.querySelector("#mapFrame").contentDocument.querySelector("#open-Nowhere")');
      await clickInFrame(page, '#mapFrame', '#open-Nowhere');
      await until(page, 'p.notes.some((t) => t.includes("Locations/Not A Note") && t.includes("not in this vault"))');
      assert.strictEqual((await until(page, 'p.map')).map.on, true);
    });
  });

  it('the GM\'s pick, his ship\'s button and his camera reach the players\' map; nothing GM-only does, not even a flight to it', async () => {
    const run = await start(true);
    await withPage({ width: 1449, height: 900 }, async (page) => {
      await openRunSheet(page, run);
      await page.waitFor('!!document.querySelector("#mMap")');
      const players = await page.newTab(`${run.base}/players?probe=1`);
      await tap(page, '#mMap');
      await page.waitFor(`(() => { const f = ${frameOf('#mapFrame')}; return !!f && f.copy === "gm"; })()`);
      await tap(page, '#mapShow');
      await players.waitFor(`(() => { const f = ${frameOf('#mapFrame')}; return !!f && f.copy === "players" && f.shown; })()`);
      const pm = (expr) => players.evaluate(`(() => { const w = document.querySelector('#mapFrame').contentWindow; const m = w.__map; const d = w.document; return ${expr}; })()`);
      const pmWait = (expr) => players.waitFor(`(() => { const w = document.querySelector('#mapFrame').contentWindow; const m = w && w.__map; const d = w && w.document; return !!m && (${expr}); })()`);

      // a place the players' copy has: their own map shows it (their panel, by their own onPick)
      await clickInFrame(page, '#mapFrame', '[data-ent="Vega"]');
      await pmWait('d.querySelector("#panel h2").textContent === "Vega"');
      assert.deepStrictEqual(await pm('m.picks.at(-1)'), { type: 'ent', name: 'Vega' });
      assert.strictEqual(await pm('d.querySelectorAll("#panel a").length'), 0, 'the players\' copy draws its own panel');
      // GM-only picks (a place, a name it lacks, a ship): their panel stays on Vega, and the name never reaches them
      for (const sel of ['[data-ent="Secret Base"]', '[data-ent="Nowhere"]', '[data-ship="Ghost Ship"]']) await clickInFrame(page, '#mapFrame', sel);
      await page.waitFor('document.querySelector("#mapFrame").contentDocument.querySelector("#panel h2").textContent === "Ghost Ship"');
      await new Promise((r) => { setTimeout(r, 400); });
      assert.strictEqual(await pm('d.querySelector("#panel h2").textContent'), 'Vega');
      assert.strictEqual(await pm('m.picks.length'), 1);

      // the ship's button: theirs is pressed too, so their own ship is the one shown (their copy numbers it 3, his 7)
      await clickInFrame(page, '#mapFrame', '#findcrew');
      await pmWait('m.crewGo() === 1 && m.current() === "Vega" && d.querySelector("#panel h2").textContent === "The Albatross"');
      assert.deepStrictEqual(await pm('m.picks.at(-1)'), { type: 'ship', id: 3 });

      // the GM pans: the players' camera eases there (their own mouse off meanwhile)
      await page.click('#mapFrame', { offsetX: 300 });
      const gx = await page.evaluate('document.querySelector("#mapFrame").contentWindow.__map.camera.position.x');
      await pmWait(`m.camera.position.x === ${gx} && m.controls.target.x === ${gx} && m.controls.enabled === false`);

      // a flight to a system only the GM's copy has: the players' camera never follows it, nor goes in
      await players.evaluate(`(() => { const m = document.querySelector('#mapFrame').contentWindow.__map; window.__maxX = -1e9; (function look() { window.__maxX = Math.max(window.__maxX, m.camera.position.x); requestAnimationFrame(look); }()); })()`);
      await clickInFrame(page, '#mapFrame', '[data-fly="Secret Base"]');
      await page.waitFor('(() => { const m = document.querySelector("#mapFrame").contentWindow.__map; return m.current() === "Secret Base" && m.controls.enabled; })()');
      await new Promise((r) => { setTimeout(r, 500); });
      assert.ok(await players.evaluate('window.__maxX') < 100, 'the players\' camera traced the GM\'s flight');
      assert.strictEqual(await pm('m.current()'), 'Vega');
    });
  });

  it('the players\' map is a display: none of its own controls; the GM\'s skin, toggles, speed and timeline step reach it', async () => {
    const run = await start(true);
    await withPage({ width: 1449, height: 900 }, async (page) => {
      await openRunSheet(page, run);
      await page.waitFor('!!document.querySelector("#mMap")');
      const players = await page.newTab(`${run.base}/players?probe=1`);
      await tap(page, '#mMap');
      await page.waitFor(`(() => { const f = ${frameOf('#mapFrame')}; return !!f && f.copy === "gm"; })()`);
      await tap(page, '#mapShow');
      await players.waitFor(`(() => { const f = ${frameOf('#mapFrame')}; return !!f && f.copy === "players" && f.shown; })()`);
      const pmWait = (expr) => players.waitFor(`(() => { const w = document.querySelector('#mapFrame').contentWindow; const m = w && w.__map; const d = w && w.document; return !!m && (${expr}); })()`);
      // their copy's controls, help and Keeper toggle are gone, nothing takes a click; the panel's words stay
      await pmWait(`['#controls', '#help', '#lock', '#findcrew'].every((s) => w.getComputedStyle(d.querySelector(s)).display === 'none')
        && w.getComputedStyle(d.querySelector('#panel')).display !== 'none' && w.getComputedStyle(d.body).pointerEvents === 'none'`);
      // the GM's fog toggle (a real click), his skin and speed (set as his controls would be) and a timeline step
      await clickInFrame(page, '#mapFrame', '#fogOn');
      await page.evaluate(`(() => { const w = document.querySelector('#mapFrame').contentWindow; const d = w.document;
        d.getElementById('skin').value = 'chart'; d.getElementById('skin').dispatchEvent(new w.Event('change'));
        d.getElementById('speed').value = '2'; d.getElementById('speed').dispatchEvent(new w.Event('input'));
        w.__map.setHorizon(3); })()`);
      await pmWait('["fog:false", "skin:chart", "speed:2", "hz:3"].every((x) => m.looks.includes(x)) && m.horizon() === 3 && d.getElementById("skin").value === "chart"');
      // back to now
      await page.evaluate('document.querySelector("#mapFrame").contentWindow.__map.setHorizon(null)');
      await pmWait('m.horizon() === Infinity');
    });
  });

  it('a view the server answered but did not take is sent again, and two views are never on their way at once', async () => {
    const run = await start(true);
    await withPage({ width: 1449, height: 900 }, async (page) => {
      await openRunSheet(page, run);
      await page.waitFor('!!document.querySelector("#mMap")');
      await tap(page, '#mMap');
      await page.waitFor(`(() => { const f = ${frameOf('#mapFrame')}; return !!f && f.copy === "gm"; })()`);
      // watch the map's posts: the first is answered "not sent" (the server was not told it is up yet), every one takes 150 ms
      await page.evaluate(`(() => {
        const real = window.fetch.bind(window);
        window.__posts = { bodies: [], answers: [], now: 0, max: 0 };
        window.fetch = (url, opts) => {
          if (url !== '/api/map/view') return real(url, opts);
          const w = window.__posts;
          w.bodies.push(opts.body);
          w.now++; w.max = Math.max(w.max, w.now);
          const first = w.bodies.length === 1;
          return new Promise((r) => { setTimeout(r, 150); }).then(() => (first ? new Response('{"sent":false}', { status: 200 }) : real(url, opts))).then((res) => { w.now--; w.answers.push(first ? false : null); return res; });
        };
      })()`);
      await tap(page, '#mapShow');
      await until(page, 'p.map.up === true');
      // the same view again after the refusal
      await page.waitFor('window.__posts.bodies.length >= 2 && window.__posts.bodies[1] === window.__posts.bodies[0]', 8000);
      // the GM's camera keeps moving: the posts never overlap
      await page.evaluate(`(() => { const m = document.querySelector('#mapFrame').contentWindow.__map; let n = 0; const t = setInterval(() => { m.camera.position.x += 0.25; if (++n > 30) clearInterval(t); }, 40); })()`);
      await new Promise((r) => { setTimeout(r, 1500); });
      assert.ok(await page.evaluate('window.__posts.bodies.length') >= 4, 'the moving camera was sent');
      assert.strictEqual(await page.evaluate('window.__posts.max'), 1, 'two posts were on their way at once');
    });
  });

  it('a view whose send stalls is given up after 5 s, so the GM\'s next views still go (Codex review)', async () => {
    const run = await start(true);
    await withPage({ width: 1449, height: 900 }, async (page) => {
      await openRunSheet(page, run);
      await page.waitFor('!!document.querySelector("#mMap")');
      await tap(page, '#mMap');
      await page.waitFor(`(() => { const f = ${frameOf('#mapFrame')}; return !!f && f.copy === "gm"; })()`);
      // the first post never answers (a connection gone quiet); it ends only if the page gives it up
      await page.evaluate(`(() => {
        const real = window.fetch.bind(window);
        window.__posts = { n: 0, aborted: false };
        window.fetch = (url, opts) => {
          if (url !== '/api/map/view') return real(url, opts);
          if (++window.__posts.n > 1) return real(url, opts);
          return new Promise((_ok, no) => { if (opts.signal) opts.signal.addEventListener('abort', () => { window.__posts.aborted = true; no(new Error('aborted')); }); });
        };
      })()`);
      await tap(page, '#mapShow');
      await until(page, 'p.map.up === true');
      await page.waitFor('window.__posts.n === 1');
      await page.waitFor('window.__posts.aborted === true', 9000);
      await page.evaluate(`(() => { const m = document.querySelector('#mapFrame').contentWindow.__map; m.camera.position.x += 0.5; })()`);
      await page.waitFor('window.__posts.n >= 2', 5000);
    });
  });

  it('a server that starts again is sent the GM\'s view afresh, so a screen that joins it opens where the GM looks', async () => {
    const run = await start(true);
    await withPage({ width: 1449, height: 900 }, async (page) => {
      await openRunSheet(page, run);
      await page.waitFor('!!document.querySelector("#mMap")');
      await tap(page, '#mMap');
      await page.waitFor(`(() => { const f = ${frameOf('#mapFrame')}; return !!f && f.copy === "gm"; })()`);
      await tap(page, '#mapShow');
      await until(page, 'p.map.up === true');
      await page.click('#mapFrame');
      await page.waitFor(`(() => { const f = ${frameOf('#mapFrame')}; return f.x === 1; })()`);
      const early = await page.newTab(`${run.base}/players?probe=1`);
      await early.waitFor(`(() => { const f = ${frameOf('#mapFrame')}; return !!f && f.x === 1; })()`);
      // the same vault, a new server run on the same port: it has no view of the map yet
      const port = Number(new URL(run.base).port);
      await run.close();
      const picked = pickSession(listSessions(run.vault), 'Session 02 - The Test', run.vault);
      const t = createTableServer({ vaultPath: run.vault, session: picked.session, deps: { delayMs: 20, log: () => {} } });
      await listenLocal(t.server, port);
      servers.push(t);
      await until(page, 'p.serverId !== ' + JSON.stringify(await page.evaluate('document.body.dataset.probe ? JSON.parse(document.body.dataset.probe).serverId : null')), 20000);
      const late = await page.newTab(`${run.base}/players?probe=1`);
      await late.waitFor(`(() => { const f = ${frameOf('#mapFrame')}; return !!f && f.x === 1; })()`, 20000);
    });
  });

  it('a players\' map frame that loaded an error page is made afresh the next time the map is shown', async () => {
    const run = await start(true);
    const file = path.join(run.vault, '_attachments', 'star-map.html');
    const text = fs.readFileSync(file, 'utf8');
    // a broken page (the builder mid-write): it loads, but no map in it
    fs.writeFileSync(file, '<!doctype html><body>Not a map yet</body>');
    await withPage({ width: 1449, height: 900 }, async (page) => {
      await openRunSheet(page, run);
      await page.waitFor('!!document.querySelector("#mMap")');
      await tap(page, '#mMap');
      await tap(page, '#mapShow');
      await until(page, 'p.map.up === true');
      const players = await page.newTab(`${run.base}/players?probe=1`);
      await playersProbe(players, 'p.map === true');
      await players.waitFor('(() => { const f = document.querySelector("#mapFrame"); return !!f && !!f.contentDocument && !!f.contentDocument.body && f.contentDocument.body.textContent.length > 0 && !f.contentWindow.__map; })()');
      // the GM puts the file right, takes the map down and shows it again
      fs.writeFileSync(file, text);
      await tap(page, '#mapShow');
      await until(page, 'p.map.up === false');
      await playersProbe(players, 'p.map === false');
      await tap(page, '#mapShow');
      await until(page, 'p.map.up === true');
      await players.waitFor(`(() => { const f = ${frameOf('#mapFrame')}; return !!f && f.copy === "players" && f.shown; })()`);
      // and a healthy frame is kept across a take-down and show: the same document
      await players.evaluate('(() => { window.__kept = document.querySelector("#mapFrame").contentWindow; return true; })()');
      await tap(page, '#mapShow');
      await until(page, 'p.map.up === false');
      await playersProbe(players, 'p.map === false');
      await tap(page, '#mapShow');
      await until(page, 'p.map.up === true');
      await playersProbe(players, 'p.map === true');
      assert.strictEqual(await players.evaluate('document.querySelector("#mapFrame").contentWindow === window.__kept'), true);
    });
  });

  it('another map put up from elsewhere starts the players\' frame afresh: the last map\'s view is never laid on it', async () => {
    const run = await start({ extra: { 'Documents/Other Map.md': 'name: Other Map\nmap_of: "[[Campaign Overview]]"\nportrait: other-map.html\n' } });
    fs.copyFileSync(path.join(run.vault, DIR, 'players-map.html'), path.join(run.vault, '_attachments', 'other-map.html'));
    await withPage({ width: 1449, height: 900 }, async (page) => {
      await openRunSheet(page, run);
      await page.waitFor('!!document.querySelector("#mMap")');
      await tap(page, '#mMap');
      await page.waitFor('!!document.querySelector("#mapPick") && !document.querySelector("#mapPick").hidden');
      await tap(page, '#mapPick [data-mappick="Documents/Star Map.md"]');
      await until(page, 'p.map.on && p.map.note === "Documents/Star Map.md"');
      await tap(page, '#mapShow');
      await until(page, 'p.map.up === true');
      const players = await page.newTab(`${run.base}/players?probe=1`);
      await players.waitFor(`(() => { const f = ${frameOf('#mapFrame')}; return !!f && f.copy === "players" && f.shown; })()`);
      await page.click('#mapFrame');
      await players.waitFor(`(() => { const f = ${frameOf('#mapFrame')}; return !!f && f.x === 1; })()`);
      await players.evaluate('(() => { window.__old = document.querySelector("#mapFrame").contentWindow; return true; })()');
      // the other map put up by its note (a Stage card's Show), the GM's view still on the first
      const st = await page.evaluate('fetch("/api/state").then((r) => r.json())');
      const ok = await page.evaluate(`fetch("/api/actions", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ stateId: ${JSON.stringify(st.stateId)}, base: ${st.rev}, actions: [{ id: "t-other", type: "mapUp", up: true, note: "Documents/Other Map.md" }] }) }).then((r) => r.status)`);
      assert.strictEqual(ok, 200);
      await players.waitFor(`(() => { const f = document.querySelector("#mapFrame"); return !!f && f.contentWindow !== window.__old && !!f.contentWindow.__map; })()`);
      await new Promise((r) => setTimeout(r, 1200));
      const x = await players.evaluate(`(() => { const f = ${frameOf('#mapFrame')}; return f && f.x; })()`);
      assert.strictEqual(x, 0, 'the first map\'s view was laid on the other');
    });
  });

  it('a page with no panel is watched only while the frame holds it: another map stops the wait', async () => {
    const run = await start({ extra: { 'Documents/Bare Map.md': 'name: Bare Map\nmap_of: "[[Campaign Overview]]"\nportrait: bare-map.html\n' } });
    fs.writeFileSync(path.join(run.vault, '_attachments', 'bare-map.html'), '<!doctype html><body>No panel here</body>');
    await withPage({ width: 1449, height: 900 }, async (page) => {
      await openRunSheet(page, run);
      await page.waitFor('!!document.querySelector("#mMap")');
      const pickMap = async (note) => {
        await tap(page, '#mMap');
        await page.waitFor('!!document.querySelector("#mapPick") && !document.querySelector("#mapPick").hidden');
        await tap(page, `#mapPick [data-mappick=${JSON.stringify(note)}]`);
      };
      await pickMap('Documents/Bare Map.md');
      await page.waitFor('(() => { const d = document.querySelector("#mapFrame").contentDocument; return !!d && !!d.body && /No panel/.test(d.body.textContent); })()');
      // count the wait's looks for the panel on this page's document
      await page.evaluate(`(() => { const d = document.querySelector("#mapFrame").contentDocument; const qs = d.querySelector.bind(d); window.__polls = 0;
        d.querySelector = (s) => { if (s === '#panel') window.__polls += 1; return qs(s); }; return true; })()`);
      await page.waitFor('window.__polls >= 1');
      await pickMap('Documents/Star Map.md');
      await page.waitFor('(() => { const f = document.querySelector("#mapFrame"); return !!f.contentWindow && !!f.contentWindow.__map; })()');
      await new Promise((r) => setTimeout(r, 700));
      const settled = await page.evaluate('window.__polls');
      await new Promise((r) => setTimeout(r, 1600));
      assert.strictEqual(await page.evaluate('window.__polls'), settled, 'the old page is still being watched');
    });
  });

  it('no campaign map note: no Map button', async () => {
    const run = await start(false);
    await withPage({ width: 1449, height: 900 }, async (page) => {
      await openRunSheet(page, run);
      await until(page, 'p.map && p.map.label === null');
      assert.strictEqual(await page.evaluate('!!document.getElementById("mMap")'), false);
    });
  });

  it('an Overview with only an image map: Map shows its picture full screen, with no Show of its own', async () => {
    const run = await start('images');
    await withPage({ width: 1449, height: 900 }, async (page) => {
      await openRunSheet(page, run);
      await page.waitFor('!!document.querySelector("#mMap") && document.querySelector("#mMap").textContent === "World Map"');
      await tap(page, '#mMap');
      await until(page, 'p.map.on && p.map.img === "/vault/_attachments/gate-map.png" && p.map.src === null');
      assert.strictEqual(await page.evaluate('document.getElementById("grid").hidden'), true);
      assert.strictEqual(await page.evaluate('!!document.getElementById("mapShow")'), false);
    });
  });

  it('several campaign maps: Map offers a short picker, interactive first; a GM-only map has no Show', async () => {
    const run = await start({ extra: {
      'Documents/World Map.md': 'name: World Map\nmap_of: "[[Campaign Overview]]"\nportrait: gate-map.png\n',
      'Documents/Hidden Lanes.md': 'name: Hidden Lanes (GM)\nmap_of: "[[Campaign Overview]]"\nportrait: star-map-gm.html\n',
    } });
    await withPage({ width: 1449, height: 900 }, async (page) => {
      await openRunSheet(page, run);
      await page.waitFor('!!document.querySelector("#mMap") && document.querySelector("#mMap").textContent === "Map"');
      await tap(page, '#mMap');
      await page.waitFor('!!document.querySelector("#mapPick") && !document.querySelector("#mapPick").hidden');
      const names = await page.evaluate('Array.from(document.querySelectorAll("#mapPick [data-mappick]"), (b) => b.dataset.mappick)');
      assert.deepStrictEqual(names.slice(-1), ['Documents/World Map.md'], 'the image map comes last');
      assert.deepStrictEqual(names.slice(0, 2).sort(), ['Documents/Hidden Lanes.md', 'Documents/Star Map.md']);
      await tap(page, '#mapPick [data-mappick="Documents/Hidden Lanes.md"]');
      await until(page, 'p.map.on && p.map.note === "Documents/Hidden Lanes.md"');
      await page.waitFor(`(() => { const f = ${frameOf('#mapFrame')}; return !!f && f.copy === "gm"; })()`);
      assert.strictEqual(await page.evaluate('!!document.getElementById("mapShow")'), false, 'a GM-only map is never Shown');
      assert.match(await page.evaluate('document.getElementById("mapBar").textContent'), /GM only/);
    });
  });

  it('two campaign maps, one interactive: Map always offers the picker, the interactive one first and picked', async () => {
    const run = await start({ extra: { 'Documents/World Map.md': 'name: World Map\nmap_of: "[[Campaign Overview]]"\nportrait: gate-map.png\n' } });
    await withPage({ width: 1449, height: 900 }, async (page) => {
      await openRunSheet(page, run);
      await page.waitFor('!!document.querySelector("#mMap") && document.querySelector("#mMap").textContent === "Map"');
      await tap(page, '#mMap');
      await page.waitFor('!!document.querySelector("#mapPick") && !document.querySelector("#mapPick").hidden');
      await until(page, '!p.map.on');
      const names = await page.evaluate('Array.from(document.querySelectorAll("#mapPick [data-mappick]"), (b) => b.dataset.mappick)');
      assert.deepStrictEqual(names, ['Documents/Star Map.md', 'Documents/World Map.md']);
      assert.strictEqual(await page.evaluate('document.activeElement && document.activeElement.dataset.mappick'), 'Documents/Star Map.md', 'the interactive one is picked');
      assert.strictEqual(await page.evaluate('document.querySelector("#mapPick [data-mappick]").getAttribute("aria-current")'), 'true');
      // Enter opens the picked one; the other is one press away
      await page.key('Enter');
      await until(page, 'p.map.on && p.map.note === "Documents/Star Map.md"');
      await tap(page, '#mMap');
      await page.waitFor('!document.querySelector("#mapPick").hidden');
      await tap(page, '#mapPick [data-mappick="Documents/World Map.md"]');
      await until(page, 'p.map.on && p.map.note === "Documents/World Map.md" && p.map.img === "/vault/_attachments/gate-map.png"');
    });
  });

  it('a campaign map with no picture the vault has: Map says so, never the last map\'s picture under its name', async () => {
    const run = await start({ extra: {
      'Documents/World Map.md': 'name: World Map\nmap_of: "[[Campaign Overview]]"\nportrait: gate-map.png\n',
      'Documents/Lost Map.md': 'name: Lost Map\nmap_of: "[[Campaign Overview]]"\nportrait: no-such-map.png\n',
    } });
    await withPage({ width: 1449, height: 900 }, async (page) => {
      await openRunSheet(page, run);
      await page.waitFor('!!document.querySelector("#mMap") && document.querySelector("#mMap").textContent === "Map"');
      await tap(page, '#mMap');
      await page.waitFor('!!document.querySelector("#mapPick") && !document.querySelector("#mapPick").hidden');
      await tap(page, '#mapPick [data-mappick="Documents/World Map.md"]');
      await until(page, 'p.map.on && p.map.img === "/vault/_attachments/gate-map.png"');
      await tap(page, '#mMap');
      await page.waitFor('!document.querySelector("#mapPick").hidden');
      await tap(page, '#mapPick [data-mappick="Documents/Lost Map.md"]');
      await until(page, 'p.map.on && p.map.note === "Documents/Lost Map.md" && p.map.img === null && p.map.src === null');
      assert.strictEqual(await page.evaluate('!document.getElementById("mapNone").hidden'), true);
    });
  });

  for (const kind of ['swap', 'overlay']) {
    it(`an image campaign map with a GM half (${kind}): Map mode's GM layer, as the Stage's, on this page only`, async () => {
      const run = await start({ images: kind });
      await withPage({ width: 1449, height: 900 }, async (page) => {
        await openRunSheet(page, run);
        await page.waitFor('!!document.querySelector("#mMap") && document.querySelector("#mMap").textContent === "World Map"');
        await tap(page, '#mMap');
        // a campaign map opens on the GM's own copy: its GM layer on
        await until(page, 'p.map.on && p.map.img !== null');
        await page.waitFor('!!document.getElementById("mapGm") && document.getElementById("mapGm").getAttribute("aria-pressed") === "true"');
        const on = kind === 'swap'
          ? { img: '/vault/_attachments/gate-gm-secret.png', lay: null }
          : { img: '/vault/_attachments/gate-map.png', lay: '/vault/_attachments/gate-gm-secret.png' };
        await until(page, `p.map.img === ${q(on.img)} && p.map.lay === ${on.lay === null ? 'null' : q(on.lay)}`);
        await tap(page, '#mapGm');
        await until(page, 'p.map.img === "/vault/_attachments/gate-map.png" && p.map.lay === null');
        assert.strictEqual(await page.evaluate('document.getElementById("mapGm").getAttribute("aria-pressed")'), 'false');
        await tap(page, '#mapGm');
        await until(page, `p.map.img === ${q(on.img)}`);
        // never on the players' screen: a picture map has no Show in Map mode, and nothing went up
        assert.strictEqual(await page.evaluate('!!document.getElementById("mapShow")'), false);
        const st = (await (await fetch(`${run.base}/api/state`)).json()).state;
        assert.ok(!st.overlay && st.mapUp === false);
      });
    });
  }
});
