'use strict';
// The Focus Detail's Maps group (maps, 1.14.0), in a real browser against the real server, by real clicks only
// (helpers/cdp.js): the scene at the Gate lists the Gate's maps, then the Marches' above it; GM layer lays the GM overlay
// over the player map on this page; the GM-only map's ⤢ is disabled; ⤢ Show puts the player half up, and the players'
// view never names a GM file.
const { describe, it, after } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createTableServer, listenLocal } = require('../lib/run-sheet/server');
const { listSessions, pickSession } = require('../lib/run-sheet/sessions');
const { browserSkip } = require('./helpers/browser');
const { withPage } = require('./helpers/cdp');
const { q, openRunSheet, selectScene, tap } = require('./helpers/stage-page');

const FIXTURE = path.join(__dirname, 'fixtures', 'run-sheet-players');
const PLAYER = 'Documents/Map of the Gate.md';
const GM = 'Documents/Map of the Gate (GM).md';
const CELLAR = 'Documents/Cellar Plan (GM).md';
const SKETCH = 'Sketch of the Gate.md';
const made = [];
const servers = [];
after(async () => {
  for (const t of servers) { try { await t.close(); } catch { /* closed */ } }
  for (const d of made) fs.rmSync(d, { recursive: true, force: true });
});

async function start() {
  const v = fs.mkdtempSync(path.join(os.tmpdir(), 'rs-maps-b-'));
  made.push(v);
  fs.cpSync(FIXTURE, v, { recursive: true });
  const edit = (rel, fn) => { const f = path.join(v, rel); fs.writeFileSync(f, fn(fs.readFileSync(f, 'utf8'))); };
  edit(PLAYER, (s) => s.replace(/^doc_type: map\r?\n/m, 'doc_type: map\nmap_of: "[[The Gate]]"\n'));
  edit(GM, (s) => s.replace(/^doc_type: map\r?\n/m, 'doc_type: map\nplayer_version: "[[Map of the Gate]]"\nkeeper_overlay: true\n'));
  edit('Locations/The Gate.md', (s) => s.replace(/^type: location\r?\n/m, 'type: location\nparent_location: "[[The Marches]]"\n'));
  fs.writeFileSync(path.join(v, CELLAR), '---\nname: Cellar Plan (GM)\ntype: document\ndoc_type: map\nmap_of: "[[The Gate]]"\nportrait: gate-gm-secret.png\n---\n\nThe cellar.\n');
  fs.writeFileSync(path.join(v, 'Locations', 'The Marches.md'), '---\nname: The Marches\ntype: location\n---\n\nThe border.\n');
  fs.writeFileSync(path.join(v, 'Documents', 'Marches Map.md'), '---\nname: Marches Map\ntype: document\ndoc_type: map\nmap_of: "[[The Marches]]"\nportrait: gate-place.png\n---\n\nThe border country.\n');
  // an interactive pair at the Gate: two .html pages in the pictures folder
  fs.writeFileSync(path.join(v, '_attachments', 'gate-sketch.html'), '<!doctype html><body data-map="players">PLAYERS-SKETCH</body>');
  fs.writeFileSync(path.join(v, '_attachments', 'gate-sketch-gm.html'), '<!doctype html><body data-map="gm">GM-SKETCH</body>');
  fs.writeFileSync(path.join(v, 'Documents', SKETCH), '---\nname: Sketch of the Gate\ntype: document\ndoc_type: map\nmap_of: "[[The Gate]]"\nportrait: gate-sketch.html\n---\n\nA sketch.\n');
  fs.writeFileSync(path.join(v, 'Documents', 'Sketch of the Gate (GM).md'), '---\nname: Sketch of the Gate (GM)\ntype: document\ndoc_type: map\nplayer_version: "[[Sketch of the Gate]]"\nkeeper_overlay: false\nportrait: gate-sketch-gm.html\n---\n\nThe GM sketch.\n');
  const picked = pickSession(listSessions(v), 'Session 02 - The Test', v);
  assert.ok(picked.session, picked.error);
  const t = createTableServer({ vaultPath: v, session: picked.session, deps: { delayMs: 20, log: () => {} } });
  const port = await listenLocal(t.server, 0);
  servers.push(t);
  return { ...t, vault: v, base: `http://127.0.0.1:${port}` };
}

const cardSel = (note) => `#dMaps .mcard[data-map=${q(note)}]`;

describe('the Stage\'s Maps group', { skip: browserSkip() }, () => {
  it('lists the place\'s maps, then the place above; GM layer on this page only; Show sends the player half alone', async () => {
    const run = await start();
    const model = (await (await fetch(`${run.base}/api/model`)).json()).model;
    const gate = model.beats.find((b) => b.place === 'Locations/The Gate.md');
    assert.ok(gate, `a beat at the Gate: ${model.beats.map((b) => `${b.title}=${b.place}`)}`);
    await withPage({ width: 1449, height: 900 }, async (page) => {
      await openRunSheet(page, run);
      await selectScene(page, gate.key);
      await page.waitFor(`!!document.querySelector(${q(cardSel(PLAYER))})`);
      const order = await page.evaluate('Array.from(document.querySelectorAll("#dMaps .mlab, #dMaps .mcard"), (e) => e.dataset.map || e.textContent)');
      assert.deepStrictEqual(order.filter((x) => x.endsWith('.md')).sort(), [CELLAR, PLAYER, `Documents/${SKETCH}`, 'Documents/Marches Map.md'].sort());
      assert.deepStrictEqual(order.filter((x) => !x.endsWith('.md')), ['Here', 'In The Marches']);
      assert.ok(order.indexOf('Documents/Marches Map.md') > order.indexOf(PLAYER), 'the place above comes after');
      // the Plan links the Gate's map too: listed once
      assert.strictEqual(order.filter((x) => x === PLAYER).length, 1);

      // the player map alone, until GM layer lays the GM overlay over it
      const pics = (note) => page.evaluate(`Array.from(document.querySelectorAll(${q(`${cardSel(note)} img`)}), (i) => decodeURIComponent(i.getAttribute('src')))`);
      assert.deepStrictEqual(await pics(PLAYER), ['/vault/_attachments/gate-map.png']);
      await tap(page, `${cardSel(PLAYER)} [data-mapgm]`);
      await page.waitFor(`document.querySelectorAll(${q(`${cardSel(PLAYER)} img`)}).length === 2`);
      assert.deepStrictEqual(await pics(PLAYER), ['/vault/_attachments/gate-map.png', '/vault/_attachments/gate-gm-secret.png']);
      // no picture in the group gets a ⤢ of its own; the GM-only map's ⤢ is disabled
      assert.strictEqual(await page.evaluate('document.querySelectorAll("#dMaps .ovw").length'), 0);
      assert.strictEqual(await page.evaluate(`document.querySelector(${q(`${cardSel(CELLAR)} .ovb`)}).disabled`), true);
      assert.strictEqual(await page.evaluate(`document.querySelectorAll(${q(`${cardSel(CELLAR)} [data-ovpic]`)}).length`), 0);

      // ⤢ Show: the player map over everything, by its picture and note; nothing of the GM half anywhere they see
      const players = await page.newTab(`${run.base}/players?probe=1`);
      await tap(page, `${cardSel(PLAYER)} .ovb[data-ovpic]`);
      let st;
      for (let i = 0; i < 100; i++) {
        st = (await (await fetch(`${run.base}/api/state`)).json()).state;
        if (st.overlay) break;
        await new Promise((r) => setTimeout(r, 50));
      }
      assert.deepStrictEqual(st.overlay, { pic: '_attachments/gate-map.png', note: PLAYER });
      await players.waitFor('!!document.body');
      const view = JSON.stringify(await (await fetch(`${run.base}/api/players/view`)).json());
      assert.ok(view.includes('gate-map') || view.includes('Map of the Gate'), 'the players see the map');
      for (const secret of [GM, 'Map of the Gate (GM)', 'gate-gm-secret', CELLAR, 'Cellar Plan']) assert.ok(!view.includes(secret), `the players' view never names ${secret}`);
    });
  });

  it('an interactive map opens whole in a sandboxed frame, the GM layer swapping in its GM page; never Shown yet', async () => {
    const run = await start();
    const model = (await (await fetch(`${run.base}/api/model`)).json()).model;
    const gate = model.beats.find((b) => b.place === 'Locations/The Gate.md');
    const note = `Documents/${SKETCH}`;
    await withPage({ width: 1449, height: 900 }, async (page) => {
      await openRunSheet(page, run);
      await selectScene(page, gate.key);
      await page.waitFor(`!!document.querySelector(${q(`${cardSel(note)} [data-mapopen]`)})`);
      assert.strictEqual(await page.evaluate(`document.querySelectorAll(${q(`${cardSel(note)} [data-ovpic]`)}).length`), 0, 'no Show for an interactive map');
      assert.strictEqual(await page.evaluate(`document.querySelector(${q(`${cardSel(note)} .ovb`)}).disabled`), true);
      await tap(page, `${cardSel(note)} [data-mapopen]`);
      await page.waitFor('!!document.querySelector("#mapsPage iframe")');
      const src = () => page.evaluate('document.querySelector("#mapsPage iframe").getAttribute("src")');
      assert.strictEqual(await src(), `/map/page?note=${encodeURIComponent(note)}&half=player`);
      assert.strictEqual(await page.evaluate('document.querySelector("#mapsPage iframe").getAttribute("sandbox")'), 'allow-scripts');
      const body = async (u) => { const r = await fetch(`${run.base}${u}`); return { status: r.status, text: await r.text(), csp: r.headers.get('content-security-policy') }; };
      const pl = await body(await src());
      assert.ok(pl.text.includes('PLAYERS-SKETCH') && pl.csp.includes("frame-ancestors 'self'"));
      await tap(page, '#mapsPageGm');
      await page.waitFor(`document.querySelector("#mapsPage iframe").getAttribute("src").endsWith("half=gm")`);
      assert.ok((await body(await src())).text.includes('GM-SKETCH'));
      // the route serves only a page the Maps group lists, by note and half: never a path asked for
      assert.strictEqual((await body(`/map/page?note=${encodeURIComponent('_attachments/gate-sketch-gm.html')}&half=gm`)).status, 404);
      assert.strictEqual((await body(`/map/page?note=${encodeURIComponent(PLAYER)}&half=gm`)).status, 404);
      await page.key('Escape');
      await page.waitFor('!document.querySelector("#mapsPage")');
    });
  });
});
