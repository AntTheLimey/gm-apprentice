'use strict';
// The Map (vault.run_sheet.map), in a real browser against the real server, by real input only (helpers/cdp.js):
// - the switch reads Stage | Read | Star Map; Map shows the GM's copy full screen (no Wings, no Reference Panel);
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
  if (withMap) {
    const cfg = path.join(vault, '_meta', 'vault-config.yaml');
    fs.writeFileSync(cfg, fs.readFileSync(cfg, 'utf8').replace(/^vault:\n/m, `vault:\n  run_sheet:\n    map:\n      label: Star Map\n      gm: ${DIR}/gm-map.html\n      players: ${DIR}/players-map.html\n`));
  }
  const picked = pickSession(listSessions(vault), 'Session 02 - The Test', vault);
  assert.ok(picked.session, picked.error);
  const t = createTableServer({ vaultPath: vault, session: picked.session, deps: { delayMs: 20, log: () => {} } });
  const port = await listenLocal(t.server, 0);
  servers.push(t);
  return { ...t, base: `http://127.0.0.1:${port}` };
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

  it('no Map in the vault: no Map button', async () => {
    const run = await start(false);
    await withPage({ width: 1449, height: 900 }, async (page) => {
      await openRunSheet(page, run);
      await until(page, 'p.map === null');
      assert.strictEqual(await page.evaluate('!!document.getElementById("mMap")'), false);
    });
  });
});
