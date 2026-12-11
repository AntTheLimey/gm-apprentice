'use strict';
// The run sheet's Map: the campaign map notes (maps whose `map_of` is the Campaign Overview), the GM's route (/map/page, by
// note and half), the players' route (/players/map, only ever the player half's page of the map that is up), Show the
// players (the `mapUp` action with its note) and the view the GM's map sends the players' map.
const { describe, it, after } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const { createTableServer, listenLocal } = require('../lib/run-sheet/server');
const { listSessions, pickSession } = require('../lib/run-sheet/sessions');
const { mapFileOf } = require('../lib/run-sheet/map-file');

const FIXTURE = path.join(__dirname, 'fixtures', 'run-sheet-players');
const MAPS = path.join(__dirname, 'fixtures', 'run-sheet-map');
const DIR = '_meta/tooling/map';
const made = [];
const servers = [];
after(async () => {
  for (const t of servers) { try { await t.close(); } catch { /* closed */ } }
  for (const d of made) fs.rmSync(d, { recursive: true, force: true });
});

// The players fixture with the two map pages in _meta (where Dead End's builder keeps its star map) and, for `map`, a
// Campaign Overview and its map notes: `{ name, players, gm, gmOnly, image, link }`. Each page sits in the pictures folder
// (a copy, or with `link` a link to the file in _meta); `players: false` gives a GM-only map; `image` an image map.
const OVERVIEW = '_Campaign/Campaign Overview.md';
const PLAYER_NOTE = 'Documents/Star Map.md';
const GM_NOTE = 'Documents/Star Map (GM).md';
function vaultWith(map) {
  const vault = fs.mkdtempSync(path.join(os.tmpdir(), 'rs-map-'));
  made.push(vault);
  fs.cpSync(FIXTURE, vault, { recursive: true });
  fs.mkdirSync(path.join(vault, DIR), { recursive: true });
  for (const f of ['gm-map.html', 'players-map.html']) fs.copyFileSync(path.join(MAPS, f), path.join(vault, DIR, f));
  fs.mkdirSync(path.join(vault, '_Campaign'), { recursive: true });
  fs.writeFileSync(path.join(vault, OVERVIEW), '---\nname: The Test Campaign\ntype: campaign_overview\n---\n\nThe campaign.\n');
  if (map) addMaps(vault, map);
  return vault;
}
function addMaps(vault, { name = 'Star Map', players = 'star-map.html', gm = 'star-map-gm.html', link = false, note = PLAYER_NOTE } = {}) {
  const page = (as, from) => {
    const to = path.join(vault, '_attachments', as);
    if (link) fs.symlinkSync(path.join(vault, DIR, from), to);
    else fs.copyFileSync(path.join(vault, DIR, from), to);
  };
  const doc = (rel, fm) => fs.writeFileSync(path.join(vault, rel), `---\n${fm}type: document\ndoc_type: map\n---\n\nA map.\n`);
  if (players) {
    if (/\.html$/.test(players)) page(players, 'players-map.html');
    doc(note, `name: ${name}\nmap_of: "[[Campaign Overview]]"\nportrait: ${players}\n`);
  }
  if (gm) {
    page(gm, 'gm-map.html');
    const stem = path.basename(note, '.md');
    doc(players ? note.replace(/\.md$/, ' (GM).md') : note,
      players ? `name: ${stem} (GM)\nplayer_version: "[[${stem}]]"\nportrait: ${gm}\n` : `name: ${name} (GM)\nmap_of: "[[Campaign Overview]]"\nportrait: ${gm}\n`);
  }
}

const startDown = (vault) => start(vault);
async function start(vault) {
  const picked = pickSession(listSessions(vault), 'Session 02 - The Test', vault);
  assert.ok(picked.session, picked.error);
  const t = createTableServer({ vaultPath: vault, session: picked.session, deps: { delayMs: 20, retryMs: [20], log: () => {} } });
  const port = await listenLocal(t.server, 0);
  const run = { ...t, port, vault };
  servers.push(run);
  return run;
}

function req(port, method, url, { headers = {}, body } = {}) {
  return new Promise((resolve, reject) => {
    const data = body === undefined ? undefined : JSON.stringify(body);
    const h = { Host: `127.0.0.1:${port}`, ...headers, ...(data !== undefined ? { 'Content-Type': 'application/json' } : {}) };
    const r = http.request({ host: '127.0.0.1', port, method, path: url, headers: h }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        const text = Buffer.concat(chunks).toString('utf8');
        let json = null;
        try { json = JSON.parse(text); } catch { /* not json */ }
        resolve({ status: res.statusCode, headers: res.headers, text, json });
      });
    });
    r.on('error', reject);
    if (data !== undefined) r.write(data);
    r.end();
  });
}

// Show the players a map through the GM's real action, and check it went up before any refusal is read as one
async function upNow(run, note) {
  const st = (await req(run.port, 'GET', '/api/state')).json;
  const r = await req(run.port, 'POST', '/api/actions', { body: { stateId: st.stateId, base: st.rev, actions: [{ id: `u-${Date.now()}-${Math.random()}`, type: 'mapUp', up: true, note }] } });
  assert.strictEqual(r.status, 200, r.text);
  const now = (await req(run.port, 'GET', '/api/state')).json.state;
  assert.strictEqual(now.mapUp, true, 'the Show happened');
  assert.strictEqual(now.mapNote, note);
}

const BOTH = {};
const pageUrl = (note, half) => `/map/page?note=${encodeURIComponent(note)}&half=${half}`;

describe('the campaign map', () => {
  it('a map file is an .html file inside the vault, never a path that climbs out', () => {
    const vault = vaultWith(null);
    assert.ok(mapFileOf(vault, `${DIR}/players-map.html`));
    assert.strictEqual(mapFileOf(vault, `${DIR}/../../_meta/vault-config.yaml`), null);
    assert.strictEqual(mapFileOf(vault, '../outside.html'), null);
    assert.strictEqual(mapFileOf(vault, '/etc/hosts.html'), null);
    assert.strictEqual(mapFileOf(vault, `${DIR}/missing.html`), null);
    // a link out of the vault is refused, though its name is an .html one
    const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'rs-map-out-'));
    made.push(outside);
    fs.writeFileSync(path.join(outside, 'x.html'), 'outside');
    fs.symlinkSync(path.join(outside, 'x.html'), path.join(vault, DIR, 'link.html'));
    assert.strictEqual(mapFileOf(vault, `${DIR}/link.html`), null);
  });

  it('no campaign map note: no Map, and neither route serves anything', async () => {
    const run = await start(vaultWith(null));
    assert.deepStrictEqual((await req(run.port, 'GET', '/api/map')).json, { maps: [] });
    assert.strictEqual((await req(run.port, 'GET', '/map/gm')).status, 404);
    assert.strictEqual((await req(run.port, 'GET', pageUrl(PLAYER_NOTE, 'player'))).status, 404);
    assert.strictEqual((await req(run.port, 'GET', '/players/map')).status, 404);
  });

  it('the Map is the campaign map note, by its name; its pages by note and half, with a CSP that lets the map\'s CDN in', async () => {
    const run = await start(vaultWith(BOTH));
    const api = (await req(run.port, 'GET', '/api/map')).json;
    assert.deepStrictEqual(api, { maps: [{ note: PLAYER_NOTE, title: 'Star Map', interactive: true }] });
    // the API answer names no page
    assert.doesNotMatch(JSON.stringify(api), /html/);
    const r = await req(run.port, 'GET', pageUrl(PLAYER_NOTE, 'gm'));
    assert.strictEqual(r.status, 200);
    assert.match(r.text, /data-map="gm"/);
    assert.match(r.headers['content-security-policy'], /https:\/\/cdn\.jsdelivr\.net/);
    assert.match(r.headers['content-security-policy'], /frame-ancestors 'self'/);
    assert.match((await req(run.port, 'GET', pageUrl(PLAYER_NOTE, 'player'))).text, /data-map="players"/);
    // the old route is gone; a page by path is never served
    assert.strictEqual((await req(run.port, 'GET', '/map/gm')).status, 404);
    assert.strictEqual((await req(run.port, 'GET', pageUrl('_attachments/star-map-gm.html', 'gm'))).status, 404);
  });

  it('a page kept elsewhere in the vault (linked from the pictures folder) is served', { skip: process.platform === 'win32' }, async () => {
    const run = await start(vaultWith({ link: true }));
    assert.match((await req(run.port, 'GET', pageUrl(PLAYER_NOTE, 'player'))).text, /data-map="players"/);
  });

  it('several campaign maps are listed, interactive first; image maps too', async () => {
    const vault = vaultWith(null);
    fs.copyFileSync(path.join(vault, '_attachments', 'gate-map.png'), path.join(vault, '_attachments', 'world.png'));
    addMaps(vault, { name: 'World', players: 'world.png', gm: false, note: 'Documents/World.md' });
    addMaps(vault, BOTH);
    const run = await start(vault);
    assert.deepStrictEqual((await req(run.port, 'GET', '/api/map')).json.maps.map((m) => [m.title, m.interactive]), [['Star Map', true], ['World', false]]);
  });
});

describe('a map page named by a vault path', () => {
  const NOTE = 'Documents/Star Map.md';
  const named = (vault, player, gm) => {
    fs.writeFileSync(path.join(vault, NOTE), `---\nname: Star Map\ntype: document\ndoc_type: map\nmap_of: "[[Campaign Overview]]"\nportrait: ${player}\n---\n\nA map.\n`);
    fs.writeFileSync(path.join(vault, 'Documents/Star Map (GM).md'), `---\nname: Star Map (GM)\ntype: document\ndoc_type: map\nplayer_version: "[[Star Map]]"\nkeeper_overlay: false\nportrait: ${gm}\n---\n\nA map.\n`);
  };

  it('both halves are served from _meta; the players get only the player half', async () => {
    const vault = vaultWith(null);
    named(vault, `${DIR}/players-map.html`, `${DIR}/gm-map.html`);
    const run = await start(vault);
    assert.deepStrictEqual((await req(run.port, 'GET', '/api/map')).json, { maps: [{ note: NOTE, title: 'Star Map', interactive: true }] });
    assert.match((await req(run.port, 'GET', pageUrl(NOTE, 'player'))).text, /data-map="players"/);
    assert.match((await req(run.port, 'GET', pageUrl(NOTE, 'gm'))).text, /data-map="gm"/);
    assert.strictEqual((await req(run.port, 'GET', '/players/map')).status, 404, 'nothing until the GM puts it up');
    const st = (await req(run.port, 'GET', '/api/state')).json;
    await req(run.port, 'POST', '/api/actions', { body: { stateId: st.stateId, base: st.rev, actions: [{ id: 't-1', type: 'mapUp', up: true, note: NOTE }] } });
    const players = await req(run.port, 'GET', '/players/map');
    assert.match(players.text, /data-map="players"/);
    assert.doesNotMatch(players.text, /data-map="gm"|Secret Base/);
  });

  it('two pages with one file name in different folders: no page, the GM page never the players\'', async () => {
    const vault = vaultWith(null);
    fs.mkdirSync(path.join(vault, '_meta/gm'), { recursive: true });
    fs.mkdirSync(path.join(vault, '_meta/players'), { recursive: true });
    fs.copyFileSync(path.join(MAPS, 'gm-map.html'), path.join(vault, '_meta/gm/map.html'));
    fs.copyFileSync(path.join(MAPS, 'players-map.html'), path.join(vault, '_meta/players/map.html'));
    named(vault, '_meta/players/map.html', '_meta/gm/map.html');
    const run = await start(vault);
    await upNow(run, NOTE);
    for (const url of ['/players/map', pageUrl(NOTE, 'player'), pageUrl(NOTE, 'gm')]) {
      const r = await req(run.port, 'GET', url);
      assert.strictEqual(r.status, 404, url);
      assert.doesNotMatch(r.text, /data-map=/, url);
    }
  });

  it('a path-named page clashing with a same-named file in the pictures folder: no page, either way round', async () => {
    for (const pathHalf of ['player', 'gm']) {
      const vault = vaultWith(null);
      fs.copyFileSync(path.join(MAPS, 'gm-map.html'), path.join(vault, DIR, 'map.html'));
      fs.copyFileSync(path.join(MAPS, 'players-map.html'), path.join(vault, '_attachments', 'map.html'));
      named(vault, pathHalf === 'player' ? `${DIR}/map.html` : 'map.html', pathHalf === 'gm' ? `${DIR}/map.html` : 'map.html');
      const run = await start(vault);
      await upNow(run, NOTE);
      for (const url of ['/players/map', pageUrl(NOTE, 'player'), pageUrl(NOTE, 'gm')]) {
        const r = await req(run.port, 'GET', url);
        assert.strictEqual(r.status, 404, `${pathHalf} by path: ${url}`);
        assert.doesNotMatch(r.text, /data-map=/, url);
      }
    }
  });

  it('an explicit path that names no file: no page, never a same-named file elsewhere', async () => {
    for (const written of [`${DIR}/missing/map.html`, '../outside/map.html']) {
      const vault = vaultWith(null);
      fs.copyFileSync(path.join(MAPS, 'players-map.html'), path.join(vault, '_attachments', 'map.html'));
      named(vault, written, `${DIR}/gm-map.html`);
      const run = await start(vault);
      for (const url of [pageUrl(NOTE, 'player')]) {
        const r = await req(run.port, 'GET', url);
        assert.strictEqual(r.status, 404, `${written}: ${url}`);
        assert.doesNotMatch(r.text, /data-map=/, url);
      }
    }
  });

  it('two files with one name in the pictures folder: no page for a map', async () => {
    const vault = vaultWith(null);
    fs.mkdirSync(path.join(vault, '_attachments', 'a'), { recursive: true });
    fs.mkdirSync(path.join(vault, '_attachments', 'b'), { recursive: true });
    fs.copyFileSync(path.join(MAPS, 'players-map.html'), path.join(vault, '_attachments', 'a', 'map.html'));
    fs.copyFileSync(path.join(MAPS, 'gm-map.html'), path.join(vault, '_attachments', 'b', 'map.html'));
    named(vault, 'map.html', `${DIR}/gm-map.html`);
    const run = await start(vault);
    const st = (await req(run.port, 'GET', '/api/state')).json;
    const a = await req(run.port, 'POST', '/api/actions', { body: { stateId: st.stateId, base: st.rev, actions: [{ id: 't-4', type: 'mapUp', up: true, note: NOTE }] } });
    assert.strictEqual(a.status, 200, a.text);
    assert.strictEqual((await req(run.port, 'GET', '/api/state')).json.state.mapUp, true);
    for (const url of ['/players/map', pageUrl(NOTE, 'player')]) {
      const r = await req(run.port, 'GET', url);
      assert.strictEqual(r.status, 404, url);
      assert.doesNotMatch(r.text, /data-map=/, url);
    }
  });

  it('a path that climbs out of the vault is refused', async () => {
    const parent = fs.mkdtempSync(path.join(os.tmpdir(), 'rs-map-out-'));
    made.push(parent);
    const vault = path.join(parent, 'vault');
    fs.renameSync(vaultWith(null), vault);
    fs.writeFileSync(path.join(parent, 'outside.html'), '<!doctype html><body data-map="outside">x</body>');
    named(vault, '../outside.html', `${DIR}/gm-map.html`);
    const run = await start(vault);
    assert.strictEqual((await req(run.port, 'GET', pageUrl(NOTE, 'player'))).status, 404);
  });
});

describe('Show the players: the players\' route and the mapUp action', () => {
  const RS = require('../lib/run-sheet/web/state.js');
  const send = async (run, actions) => {
    const st = (await req(run.port, 'GET', '/api/state')).json;
    const r = await req(run.port, 'POST', '/api/actions', { body: { stateId: st.stateId, base: st.rev, actions: actions.map((a, i) => ({ id: `t-${Date.now()}-${i}`, ...a })) } });
    assert.strictEqual(r.status, 200, r.text);
  };

  it('mapUp puts it up and takes it down; an older state reads as down', () => {
    let s = RS.emptyState({});
    assert.strictEqual(s.mapUp, false);
    s = RS.reduce(s, { type: 'mapUp', up: true, note: PLAYER_NOTE }, '2026-12-06T12:00:00Z');
    assert.strictEqual(s.mapUp, true);
    assert.strictEqual(s.mapNote, PLAYER_NOTE);
    s = RS.reduce(s, { type: 'mapUp', up: 'yes', note: PLAYER_NOTE }, '2026-12-06T12:00:01Z');
    assert.strictEqual(s.mapUp, false, 'only true puts it up');
    assert.strictEqual(s.mapNote, null);
    s = RS.reduce(s, { type: 'mapUp', up: true }, '2026-12-06T12:00:02Z');
    assert.strictEqual(s.mapUp, false, 'a map goes up by its note');
    const old = RS.emptyState({});
    delete old.mapUp;
    assert.strictEqual(RS.upgrade(old, RS.emptyState({})).mapUp, false);
  });

  it('the players\' route serves nothing until the GM has the map up, and nothing once it is down', async () => {
    const run = await start(vaultWith(BOTH));
    assert.strictEqual((await req(run.port, 'GET', '/players/map')).status, 404);
    assert.strictEqual((await req(run.port, 'GET', pageUrl(PLAYER_NOTE, 'gm'))).status, 200, 'the GM\'s own copy needs no Show the players');
    await send(run, [{ type: 'mapUp', up: true, note: PLAYER_NOTE }]);
    assert.strictEqual((await req(run.port, 'GET', '/players/map')).status, 200);
    await send(run, [{ type: 'mapUp', up: false }]);
    assert.strictEqual((await req(run.port, 'GET', '/players/map')).status, 404);
  });

  it('the players\' route serves their copy only, never the GM\'s, and no path a request names', async () => {
    // every run here has the map up, so a 404 below is the path's refusal, not the map being down
    const start = async (vault) => { const r = await startDown(vault); await upNow(r, PLAYER_NOTE); return r; };
    const run = await start(vaultWith(BOTH));
    const r = await req(run.port, 'GET', '/players/map');
    assert.strictEqual(r.status, 200);
    assert.match(r.text, /data-map="players"/);
    assert.doesNotMatch(r.text, /Secret Base/);
    // the routes as they are: the players' one ignores any query (always their copy), and nothing under /players/ opens the
    // GM's route or a page by path
    const gmPage = `map/page?note=${encodeURIComponent(PLAYER_NOTE)}&half=gm`;
    for (const url of [`/players/map?note=${encodeURIComponent(GM_NOTE)}&half=gm`, '/players/map?half=gm', '/players/map?f=star-map-gm.html']) {
      const x = await req(run.port, 'GET', url);
      assert.strictEqual(x.status, 200, url);
      assert.match(x.text, /data-map="players"/, url);
      assert.doesNotMatch(x.text, /data-map="gm"|Secret Base/, `${url} gave the GM's map`);
    }
    // a climb out of /players/ is the server's Forbidden; anything else under it is no page
    for (const [url, status, text] of [[`/players/${gmPage}`, 404, 'Not found'], [`/players/map/../${gmPage}`, 404, 'Not found'],
      [`/players/map/%2e%2e/${gmPage}`, 404, 'Not found'], [`/players/%2e%2e/${gmPage}`, 403, 'Forbidden'], ['/players/map/page', 404, 'Not found'],
      ['/players/vault/_attachments/star-map-gm.html', 404, 'Not found'], [`/players/${DIR}/gm-map.html`, 404, 'Not found'],
      ['/players/_attachments/star-map-gm.html', 404, 'Not found'], ['/players/star-map-gm.html', 404, 'Not found']]) {
      const x = await req(run.port, 'GET', url);
      assert.strictEqual(x.status, status, url);
      assert.strictEqual(x.text, text, url);
    }
    // a GM-only campaign map is never up: refused, and the players' view never says map
    const v2 = vaultWith({ players: false });
    const run2 = await start(v2);
    assert.strictEqual((await req(run2.port, 'GET', '/players/map')).status, 404);
    assert.strictEqual((await req(run2.port, 'GET', '/api/players/view')).json.map, undefined);
    // the GM half's note named as the map to show: refused
    const run6 = await startDown(vaultWith(BOTH));
    await send(run6, [{ type: 'mapUp', up: true, note: GM_NOTE }]);
    assert.strictEqual((await req(run6.port, 'GET', '/players/map')).status, 404);
    // a note no map entry lists (a page's path, the settings file): refused
    for (const note of ['_attachments/star-map-gm.html', '_meta/vault-config.yaml', 'Locations/The Gate.md']) {
      const r7 = await startDown(vaultWith(BOTH));
      await send(r7, [{ type: 'mapUp', up: true, note }]);
      assert.strictEqual((await req(r7.port, 'GET', '/players/map')).status, 404, note);
    }
    // a player page that is the GM's very file (the same page, or a link to it): refused, never the GM's copy
    const v4 = vaultWith({ players: false });
    fs.writeFileSync(path.join(v4, PLAYER_NOTE), '---\nname: Star Map\ntype: document\ndoc_type: map\nmap_of: "[[Campaign Overview]]"\nportrait: star-map-gm.html\n---\n\nA map.\n');
    fs.writeFileSync(path.join(v4, GM_NOTE), '---\nname: Star Map (GM)\ntype: document\ndoc_type: map\nplayer_version: "[[Star Map]]"\nportrait: star-map-gm.html\n---\n\nA map.\n');
    const run4b = await start(v4);
    const r4 = await req(run4b.port, 'GET', '/players/map');
    assert.strictEqual(r4.status, 404);
    assert.doesNotMatch(r4.text, /Secret Base/);
    // map A's player page is map B's GM-only page: refused
    const v8 = vaultWith(BOTH);
    fs.copyFileSync(path.join(v8, DIR, 'gm-map.html'), path.join(v8, '_attachments', 'b-gm.html'));
    fs.writeFileSync(path.join(v8, 'Documents', 'B.md'), '---\nname: B (GM)\ntype: document\ndoc_type: map\nmap_of: "[[Campaign Overview]]"\nportrait: b-gm.html\n---\n\nA map.\n');
    fs.writeFileSync(path.join(v8, PLAYER_NOTE), '---\nname: Star Map\ntype: document\ndoc_type: map\nmap_of: "[[Campaign Overview]]"\nportrait: b-gm.html\n---\n\nA map.\n');
    const run8 = await start(v8);
    const r8 = await req(run8.port, 'GET', '/players/map');
    assert.strictEqual(r8.status, 404);
    assert.doesNotMatch(r8.text, /Secret Base/);
    if (process.platform !== 'win32') {
      const v5 = vaultWith({ players: false });
      fs.symlinkSync(path.join(v5, '_attachments', 'star-map-gm.html'), path.join(v5, '_attachments', 'link.html'));
      fs.writeFileSync(path.join(v5, PLAYER_NOTE), '---\nname: Star Map\ntype: document\ndoc_type: map\nmap_of: "[[Campaign Overview]]"\nportrait: link.html\n---\n\nA map.\n');
      fs.writeFileSync(path.join(v5, GM_NOTE), '---\nname: Star Map (GM)\ntype: document\ndoc_type: map\nplayer_version: "[[Star Map]]"\nportrait: star-map-gm.html\n---\n\nA map.\n');
      const run5 = await start(v5);
      const r5 = await req(run5.port, 'GET', '/players/map');
      assert.strictEqual(r5.status, 404);
      assert.doesNotMatch(r5.text, /Secret Base/);
    }
  });

  it('another map put up changes the view\'s key (never its note or page) and the page the players get', async () => {
    const vault = vaultWith(BOTH);
    fs.writeFileSync(path.join(vault, '_attachments', 'other.html'), '<!doctype html><body data-map="other">OTHER</body>');
    fs.writeFileSync(path.join(vault, 'Documents', 'Other Map.md'), '---\nname: Other Map\ntype: document\ndoc_type: map\nmap_of: "[[Campaign Overview]]"\nportrait: other.html\n---\n\nA map.\n');
    const run = await startDown(vault);
    await send(run, [{ type: 'mapUp', up: true, note: PLAYER_NOTE }]);
    const a = (await req(run.port, 'GET', '/api/players/view')).json;
    assert.match((await req(run.port, 'GET', '/players/map')).text, /data-map="players"/);
    await send(run, [{ type: 'mapUp', up: true, note: 'Documents/Other Map.md' }]);
    const b = (await req(run.port, 'GET', '/api/players/view')).json;
    assert.match((await req(run.port, 'GET', '/players/map')).text, /OTHER/);
    assert.ok(a.map === true && b.map === true && a.mapKey && b.mapKey && a.mapKey !== b.mapKey);
    for (const v of [a, b]) assert.doesNotMatch(JSON.stringify(v), /Star Map|Other Map|\.html/);
  });

  it('a player page that is a GM page has no Show in the model, so the Stage never says it is up', async () => {
    const v = vaultWith({ players: false });
    fs.writeFileSync(path.join(v, PLAYER_NOTE), '---\nname: Star Map\ntype: document\ndoc_type: map\nmap_of: "[[Campaign Overview]]"\nportrait: star-map-gm.html\n---\n\nA map.\n');
    fs.writeFileSync(path.join(v, GM_NOTE), '---\nname: Star Map (GM)\ntype: document\ndoc_type: map\nplayer_version: "[[Star Map]]"\nportrait: star-map-gm.html\n---\n\nA map.\n');
    const run = await startDown(v);
    const model = (await req(run.port, 'GET', '/api/model')).json;
    const m = (model.model || model).campaignMaps.find((e) => e.note === PLAYER_NOTE);
    assert.ok(m, 'listed');
    assert.strictEqual(m.show, false);
  });

  it('a shown note that changes its page changes the view\'s key', async () => {
    const vault = vaultWith(BOTH);
    fs.writeFileSync(path.join(vault, '_attachments', 'other.html'), '<!doctype html><body data-map="other">OTHER</body>');
    const run = await startDown(vault);
    await send(run, [{ type: 'mapUp', up: true, note: PLAYER_NOTE }]);
    const a = (await req(run.port, 'GET', '/api/players/view')).json;
    const note = path.join(vault, PLAYER_NOTE);
    fs.writeFileSync(note, fs.readFileSync(note, 'utf8').replace('portrait: star-map.html', 'portrait: other.html'));
    await req(run.port, 'GET', '/api/model');
    const b = (await req(run.port, 'GET', '/api/players/view')).json;
    assert.match((await req(run.port, 'GET', '/players/map')).text, /OTHER/);
    assert.ok(a.mapKey && b.mapKey && a.mapKey !== b.mapKey, 'the key stayed');
  });

  it('the players\' view says map only while it is up and the vault names one', async () => {
    const run = await start(vaultWith(BOTH));
    assert.strictEqual((await req(run.port, 'GET', '/api/players/view')).json.map, undefined);
    await send(run, [{ type: 'mapUp', up: true, note: PLAYER_NOTE }]);
    assert.strictEqual((await req(run.port, 'GET', '/api/players/view')).json.map, true);
    await send(run, [{ type: 'mapUp', up: false }]);
    assert.strictEqual((await req(run.port, 'GET', '/api/players/view')).json.map, undefined);
    // up in the state, but no Map in the vault: nothing goes up
    const bare = await start(vaultWith(null));
    await send(bare, [{ type: 'mapUp', up: true, note: PLAYER_NOTE }]);
    assert.strictEqual((await req(bare.port, 'GET', '/api/players/view')).json.map, undefined);
  });
});

describe('the players\' map follows the GM\'s', () => {
  const { cleanView } = require('../lib/run-sheet/map-file');
  const { passes } = require('../lib/run-sheet/players-door');
  const send = async (run, actions) => {
    const st = (await req(run.port, 'GET', '/api/state')).json;
    const r = await req(run.port, 'POST', '/api/actions', { body: { stateId: st.stateId, base: st.rev, actions: actions.map((a, i) => ({ id: `v-${Date.now()}-${i}`, ...a })) } });
    assert.strictEqual(r.status, 200, r.text);
  };
  const view = (over = {}) => ({ mode: 'sector', current: null, pos: { x: 1, y: 2, z: 3 }, target: { x: 0, y: 0, z: 0 }, ...over });
  // the players' stream, collecting its `map` events
  function listen(port) {
    const got = [];
    const r = http.get({ host: '127.0.0.1', port, path: '/api/players/events', headers: { Host: `127.0.0.1:${port}` } }, (res) => {
      let buf = '';
      res.on('data', (c) => {
        buf += c;
        let i;
        while ((i = buf.indexOf('\n\n')) >= 0) {
          const chunk = buf.slice(0, i);
          buf = buf.slice(i + 2);
          const ev = /^event: (.+)$/m.exec(chunk);
          const data = /^data: (.+)$/m.exec(chunk);
          if (ev && ev[1] === 'map' && data) got.push(JSON.parse(data[1]));
        }
      });
    });
    r.on('error', () => {});
    return { got, stop: () => r.destroy() };
  }
  const wait = (ms) => new Promise((r) => { setTimeout(r, ms); });

  it('a view is the camera\'s numbers, the mode and the system; nothing else', () => {
    assert.deepStrictEqual(cleanView({ ...view(), secret: 'x', current: 'Sol', mode: 'system' }), view({ current: 'Sol', mode: 'system' }));
    assert.strictEqual(cleanView(view({ pos: { x: 'a', y: 0, z: 0 } })), null);
    assert.strictEqual(cleanView(view({ target: { x: Infinity, y: 0, z: 0 } })), null);
    assert.strictEqual(cleanView(null), null);
  });

  it('only while it is up; a system only the GM\'s copy has is never sent; a screen that joins gets the last view', async () => {
    const run = await start(vaultWith(BOTH));
    const s = listen(run.port);
    await wait(100);
    assert.strictEqual((await req(run.port, 'POST', '/api/map/view', { body: { view: view() } })).json.sent, false, 'not up: nothing is sent');
    await send(run, [{ type: 'mapUp', up: true, note: PLAYER_NOTE }]);
    assert.strictEqual((await req(run.port, 'POST', '/api/map/view', { body: { view: view() } })).json.sent, true);
    assert.strictEqual((await req(run.port, 'POST', '/api/map/view', { body: { view: view({ mode: 'system', current: 'Vega' }) } })).json.sent, true);
    // Secret Base is on the GM's copy alone: not sent, and its name never reaches the players' stream
    assert.strictEqual((await req(run.port, 'POST', '/api/map/view', { body: { view: view({ mode: 'system', current: 'Secret Base' }) } })).json.sent, false);
    await wait(100);
    assert.deepStrictEqual(s.got, [view(), view({ mode: 'system', current: 'Vega' })]);
    const late = listen(run.port);
    await wait(150);
    assert.deepStrictEqual(late.got, [view({ mode: 'system', current: 'Vega' })]);
    // taken down: a view is refused, and a screen joining gets none
    await send(run, [{ type: 'mapUp', up: false }]);
    assert.strictEqual((await req(run.port, 'POST', '/api/map/view', { body: { view: view() } })).json.sent, false);
    const later = listen(run.port);
    await wait(150);
    assert.deepStrictEqual(later.got, []);
    s.stop(); late.stop(); later.stop();
  });

  it('a screen that joins is sent the last view only while the players\' copy still names its system', async () => {
    const vault = vaultWith(BOTH);
    const run = await start(vault);
    await send(run, [{ type: 'mapUp', up: true, note: PLAYER_NOTE }]);
    assert.strictEqual((await req(run.port, 'POST', '/api/map/view', { body: { view: view({ mode: 'system', current: 'Vega' }) } })).json.sent, true);
    const before = listen(run.port);
    await wait(150);
    assert.deepStrictEqual(before.got, [view({ mode: 'system', current: 'Vega' })], 'the file still names Vega: replayed');
    // the GM changes the players' copy while it is up: it no longer has Vega
    const pf = path.join(vault, '_attachments', 'star-map.html');
    fs.writeFileSync(pf, fs.readFileSync(pf, 'utf8').replaceAll('Vega', 'Lyra'));
    const later = new Date(Date.now() + 5000);
    fs.utimesSync(pf, later, later);
    const after = listen(run.port);
    await wait(150);
    assert.deepStrictEqual(after.got, [], 'the system the file lost is not replayed');
    // the file put back: the view was kept, so the next screen gets it again
    fs.writeFileSync(pf, fs.readFileSync(pf, 'utf8').replaceAll('Lyra', 'Vega'));
    const later2 = new Date(Date.now() + 10000);
    fs.utimesSync(pf, later2, later2);
    const back = listen(run.port);
    await wait(150);
    assert.deepStrictEqual(back.got, [view({ mode: 'system', current: 'Vega' })], 'replayed again once the file names Vega');
    before.stop(); after.stop(); back.stop();
  });

  it('a map\'s "Open note" file (a vault path without .md) finds its note; one the vault lacks is a 404', async () => {
    const run = await start(vaultWith(BOTH));
    assert.deepStrictEqual((await req(run.port, 'GET', `/api/note/find?file=${encodeURIComponent('Locations/The Gate')}`)).json, { path: 'Locations/The Gate.md' });
    assert.deepStrictEqual((await req(run.port, 'GET', `/api/note/find?file=${encodeURIComponent('Locations/The Gate.md')}`)).json, { path: 'Locations/The Gate.md' });
    assert.strictEqual((await req(run.port, 'GET', `/api/note/find?file=${encodeURIComponent('Locations/Not A Note')}`)).status, 404);
    assert.strictEqual((await req(run.port, 'GET', '/api/note/find?file=')).status, 404);
    assert.strictEqual(passes('/api/note/find'), false);
  });

  it('a pick is a ref (type and name), the crew button a count, the fov a number; nothing of the panel\'s words', () => {
    const v = cleanView({ ...view(), fov: 50, crew: 2, follow: true, pick: { type: 'ent', name: 'Vega', html: '<p>Keeper</p>', keeper: 'x' } });
    assert.deepStrictEqual(v, view({ fov: 50, crew: 2, follow: true, pick: { type: 'ent', name: 'Vega' } }));
    assert.deepStrictEqual(cleanView({ ...view(), pick: { type: 'voyage', name: 'x' } }).pick, { type: 'voyage' });
    assert.strictEqual(cleanView({ ...view(), pick: { type: 'keeper', name: 'x' } }).pick, null);
    assert.strictEqual(cleanView({ ...view(), pick: { type: 'ent' } }).pick, null);
    assert.strictEqual(cleanView({ ...view(), fov: 'wide', crew: -1, follow: 'yes' }).fov, undefined);
    // the display settings: skin, toggles, speed, the timeline's step; never the Keeper layer or anything else
    assert.deepStrictEqual(cleanView({ ...view(), look: { skin: 'chart', fog: false, labels: true, speed: 2, hz: 7, keeper: true, lock: 'open', skinHtml: '<b>' } }).look,
      { skin: 'chart', fog: false, labels: true, speed: 2, hz: 7 });
    assert.strictEqual(cleanView({ ...view(), look: { skin: '<script>', speed: 9, hz: -1, fog: 'no' } }).look, undefined);
    assert.deepStrictEqual(cleanView({ ...view(), look: { hz: null } }).look, { hz: null });
  });

  it('a name passes only when the players\' copy names it whole ("Kess" is not "Kessler")', async () => {
    const { namesWhole } = require('../lib/run-sheet/map-file');
    assert.strictEqual(namesWhole('{"systems": ["Kessler"]}', 'Kess'), false);
    assert.strictEqual(namesWhole('{"systems": ["Kess"]}', 'Kess'), true);
    assert.strictEqual(namesWhole('{"name": "Ca\\u00f1on"}', 'Cañon'), true);
    const vault = vaultWith(BOTH);
    const pf = path.join(vault, '_attachments', 'star-map.html');
    fs.writeFileSync(pf, fs.readFileSync(pf, 'utf8').replace('"systems": ["Sol", "Vega"]', '"systems": ["Sol", "Vega", "Kessler"]'));
    const run = await start(vault);
    const s = listen(run.port);
    await wait(100);
    await send(run, [{ type: 'mapUp', up: true, note: PLAYER_NOTE }]);
    assert.strictEqual((await req(run.port, 'POST', '/api/map/view', { body: { view: view({ mode: 'system', current: 'Kess' }) } })).json.sent, false);
    assert.strictEqual((await req(run.port, 'POST', '/api/map/view', { body: { view: view({ mode: 'system', current: 'Kessler' }) } })).json.sent, true);
    // the same rule for a pick: a GM-only one holds the whole view back (its name and the camera on it)
    assert.strictEqual((await req(run.port, 'POST', '/api/map/view', { body: { view: view({ pick: { type: 'ent', name: 'Kess' }, pos: { x: 9, y: 9, z: 9 } }) } })).json.sent, false);
    assert.strictEqual((await req(run.port, 'POST', '/api/map/view', { body: { view: view({ pick: { type: 'ent', name: 'Secret Base' } }) } })).json.sent, false);
    assert.strictEqual((await req(run.port, 'POST', '/api/map/view', { body: { view: view({ pick: { type: 'ship', name: 'Ghost Ship' } }) } })).json.sent, false);
    assert.strictEqual((await req(run.port, 'POST', '/api/map/view', { body: { view: view({ pick: { type: 'ship', name: 'The Albatross' }, crew: 1, follow: true }) } })).json.sent, true);
    await wait(100);
    const said = JSON.stringify(s.got);
    for (const secret of ['"Kess"', 'Secret Base', 'Ghost Ship', '9']) assert.ok(!said.includes(secret), `${secret} reached the players`);
    assert.deepStrictEqual(s.got.map((v) => v.pick ? v.pick.name : v.current), ['Kessler', 'The Albatross']);
    s.stop();
  });

  it('the players\' door passes their map and never the GM\'s routes', () => {
    assert.strictEqual(passes('/api/map/view'), false);
    assert.strictEqual(passes('/map/page'), false);
    assert.strictEqual(passes('/players/map'), true);
  });
});

describe('a player map\'s page as the players see it (the player site\'s rule)', () => {
  const send = async (run, note) => {
    const st = (await req(run.port, 'GET', '/api/state')).json;
    const r = await req(run.port, 'POST', '/api/actions', { body: { stateId: st.stateId, base: st.rev, actions: [{ id: `p-${Date.now()}`, type: 'mapUp', up: true, note }] } });
    assert.strictEqual(r.status, 200, r.text);
    const after = (await req(run.port, 'GET', '/api/state')).json.state;
    assert.strictEqual(after.mapUp, true, 'the Show happened');
    assert.strictEqual(after.mapNote, note);
  };
  // a player map with no portrait: its body is all it shows
  const withBody = (body) => {
    const vault = vaultWith(null);
    fs.copyFileSync(path.join(vault, DIR, 'gm-map.html'), path.join(vault, '_attachments', 'smugglers.html'));
    fs.copyFileSync(path.join(vault, DIR, 'players-map.html'), path.join(vault, '_attachments', 'harbour.html'));
    fs.writeFileSync(path.join(vault, PLAYER_NOTE), `---\nname: Star Map\ntype: document\ndoc_type: map\nmap_of: "[[Campaign Overview]]"\n---\n\n${body}`);
    return vault;
  };
  const entry = async (run) => (await req(run.port, 'GET', '/api/model')).json.model.campaignMaps.find((e) => e.note === PLAYER_NOTE);
  const HIDDEN = [
    ['GM Notes', 'A map.\n\n## GM Notes\n\n![[smugglers.html]]\n'],
    ['a gm-only block', 'A map.\n\n<!-- gm-only -->\n![[smugglers.html]]\n<!-- /gm-only -->\n'],
  ];
  for (const [where, body] of HIDDEN) {
    it(`a page only in ${where} is never offered and never served to the players`, async () => {
      const run = await start(withBody(body));
      const e = await entry(run);
      assert.strictEqual(e.show, false, 'no Show offered');
      assert.strictEqual(e.shown.page, null);
      await send(run, PLAYER_NOTE);
      const r = await req(run.port, 'GET', '/players/map');
      assert.strictEqual(r.status, 404);
      assert.strictEqual(r.text, 'Not found');
      // the GM's own view of the note keeps the page
      assert.match((await req(run.port, 'GET', pageUrl(PLAYER_NOTE, 'player'))).text, /data-map="gm"/);
    });
    it(`a page in ${where} ahead of the players' own: the players get theirs`, async () => {
      const run = await start(withBody(`${body}\n## The Map\n\n![[harbour.html]]\n`.replace('<!-- /gm-only -->\n\n## The Map', '<!-- /gm-only -->\n\n![[harbour.html]]\n\n## The Map')));
      const e = await entry(run);
      assert.strictEqual(e.show, true);
      await send(run, PLAYER_NOTE);
      const r = await req(run.port, 'GET', '/players/map');
      assert.strictEqual(r.status, 200);
      assert.match(r.text, /data-map="players"/);
      assert.doesNotMatch(r.text, /data-map="gm"|Secret Base/);
    });
  }
});

describe('a page any GM map names is never the players\'', () => {
  const up = async (run) => {
    const st = (await req(run.port, 'GET', '/api/state')).json;
    const r = await req(run.port, 'POST', '/api/actions', { body: { stateId: st.stateId, base: st.rev, actions: [{ id: `g-${Date.now()}`, type: 'mapUp', up: true, note: PLAYER_NOTE }] } });
    assert.strictEqual(r.status, 200, r.text);
    assert.strictEqual((await req(run.port, 'GET', '/api/state')).json.state.mapUp, true, 'the Show happened');
  };
  const doc = (vault, rel, fm, body = 'A map.\n') => fs.writeFileSync(path.join(vault, rel), `---\n${fm}type: document\ndoc_type: map\n---\n\n${body}`);
  // the players' map shows shared.html, a GM page some GM map also names (outside the Stage's grouping)
  const CASES = [
    ['a GM-only map with no map_of', (v) => doc(v, 'Documents/Secret (GM).md', 'name: Secret (GM)\nportrait: shared.html\n')],
    ['a second GM half of the same player map', (v) => {
      doc(v, GM_NOTE, 'name: Star Map (GM)\nplayer_version: "[[Star Map]]"\nportrait: star-map-gm.html\n');
      doc(v, 'Documents/Zz Star Map Copy.md', 'name: Zz Star Map Copy\nplayer_version: "[[Star Map]]"\nportrait: shared.html\n');
    }],
    ['a GM half\'s second embed', (v) => doc(v, GM_NOTE, 'name: Star Map (GM)\nplayer_version: "[[Star Map]]"\nportrait: star-map-gm.html\n', 'A map.\n\n![[shared.html]]\n')],
  ];
  for (const [what, add] of CASES) {
    it(`${what}: refused`, async () => {
      const vault = vaultWith(null);
      fs.copyFileSync(path.join(vault, DIR, 'gm-map.html'), path.join(vault, '_attachments', 'star-map-gm.html'));
      fs.copyFileSync(path.join(vault, DIR, 'gm-map.html'), path.join(vault, '_attachments', 'shared.html'));
      doc(vault, PLAYER_NOTE, 'name: Star Map\nmap_of: "[[Campaign Overview]]"\nportrait: shared.html\n');
      add(vault);
      const run = await start(vault);
      await up(run);
      const r = await req(run.port, 'GET', '/players/map');
      assert.strictEqual(r.status, 404);
      assert.strictEqual(r.text, 'Not found');
    });
  }
});
