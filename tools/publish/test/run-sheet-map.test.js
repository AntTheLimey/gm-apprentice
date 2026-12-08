'use strict';
// The run sheet's Map (vault.run_sheet.map): the setting, the GM's route (/map/gm), the players' route (/players/map, only
// ever the players' copy), Show the players (the `mapUp` action) and the view the GM's map sends the players' map.
const { describe, it, after } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const { createTableServer, listenLocal } = require('../lib/run-sheet/server');
const { listSessions, pickSession } = require('../lib/run-sheet/sessions');
const { readMapSetting, mapFileOf } = require('../lib/run-sheet/map-file');

const FIXTURE = path.join(__dirname, 'fixtures', 'run-sheet-players');
const MAPS = path.join(__dirname, 'fixtures', 'run-sheet-map');
const DIR = '_meta/tooling/map';
const made = [];
const servers = [];
after(async () => {
  for (const t of servers) { try { await t.close(); } catch { /* closed */ } }
  for (const d of made) fs.rmSync(d, { recursive: true, force: true });
});

// the players fixture with the two maps in _meta, and `map` (the run_sheet.map lines) added to its settings
function vaultWith(map) {
  const vault = fs.mkdtempSync(path.join(os.tmpdir(), 'rs-map-'));
  made.push(vault);
  fs.cpSync(FIXTURE, vault, { recursive: true });
  fs.mkdirSync(path.join(vault, DIR), { recursive: true });
  for (const f of ['gm-map.html', 'players-map.html']) fs.copyFileSync(path.join(MAPS, f), path.join(vault, DIR, f));
  if (map) {
    const cfg = path.join(vault, '_meta', 'vault-config.yaml');
    // the file's own line ends (a Windows checkout has CRLF)
    const raw = fs.readFileSync(cfg, 'utf8');
    const nl = raw.includes('\r\n') ? '\r\n' : '\n';
    const lines = ['vault:', '  run_sheet:', '    map:', ...Object.entries(map).map(([k, v]) => `      ${k}: ${JSON.stringify(v)}`)];
    const text = raw.replace(/^vault:\r?\n/m, lines.join(nl) + nl);
    assert.notStrictEqual(text, raw, 'the map lines went in');
    fs.writeFileSync(cfg, text);
  }
  return vault;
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

const BOTH = { label: 'Star Map', gm: `${DIR}/gm-map.html`, players: `${DIR}/players-map.html` };

describe('the Map setting', () => {
  it('needs the players\' copy; the GM\'s copy and the label are optional', () => {
    assert.strictEqual(readMapSetting({}), null);
    assert.strictEqual(readMapSetting({ vault: { run_sheet: { map: { gm: 'a.html', label: 'Map' } } } }), null);
    assert.deepStrictEqual(readMapSetting({ vault: { run_sheet: { map: { players: ' maps/p.html ' } } } }), { label: 'Map', players: 'maps/p.html', gm: null });
    assert.deepStrictEqual(readMapSetting({ vault: { run_sheet: { map: { players: 'p.html', gm: './g.html', label: 'Star Map' } } } }), { label: 'Star Map', players: 'p.html', gm: 'g.html' });
  });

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
});

describe('the Map routes', () => {
  it('no setting: no Map, and neither route serves anything', async () => {
    const run = await start(vaultWith(null));
    assert.deepStrictEqual((await req(run.port, 'GET', '/api/map')).json, { map: null });
    assert.strictEqual((await req(run.port, 'GET', '/map/gm')).status, 404);
    assert.strictEqual((await req(run.port, 'GET', '/players/map')).status, 404);
  });

  it('the GM page gets the GM\'s copy, with a CSP that lets the map\'s CDN in and only the sheet frame it', async () => {
    const run = await start(vaultWith(BOTH));
    assert.deepStrictEqual((await req(run.port, 'GET', '/api/map')).json, { map: { label: 'Star Map', gm: true } });
    const r = await req(run.port, 'GET', '/map/gm');
    assert.strictEqual(r.status, 200);
    assert.match(r.text, /data-map="gm"/);
    assert.match(r.headers['content-security-policy'], /https:\/\/cdn\.jsdelivr\.net/);
    assert.match(r.headers['content-security-policy'], /frame-ancestors 'self'/);
    // the API answer names no path
    assert.doesNotMatch(JSON.stringify((await req(run.port, 'GET', '/api/map')).json), /html/);
  });

  it('with only the players\' copy, the GM page shows that', async () => {
    const run = await start(vaultWith({ players: `${DIR}/players-map.html` }));
    assert.deepStrictEqual((await req(run.port, 'GET', '/api/map')).json, { map: { label: 'Map', gm: false } });
    const r = await req(run.port, 'GET', '/map/gm');
    assert.strictEqual(r.status, 200);
    assert.match(r.text, /data-map="players"/);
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
    s = RS.reduce(s, { type: 'mapUp', up: true }, '2026-12-06T12:00:00Z');
    assert.strictEqual(s.mapUp, true);
    s = RS.reduce(s, { type: 'mapUp', up: 'yes' }, '2026-12-06T12:00:01Z');
    assert.strictEqual(s.mapUp, false, 'only true puts it up');
    const old = RS.emptyState({});
    delete old.mapUp;
    assert.strictEqual(RS.upgrade(old, RS.emptyState({})).mapUp, false);
  });

  it('the players\' route serves nothing until the GM has the map up, and nothing once it is down', async () => {
    const run = await start(vaultWith(BOTH));
    assert.strictEqual((await req(run.port, 'GET', '/players/map')).status, 404);
    assert.strictEqual((await req(run.port, 'GET', '/map/gm')).status, 200, 'the GM\'s own copy needs no Show the players');
    await send(run, [{ type: 'mapUp', up: true }]);
    assert.strictEqual((await req(run.port, 'GET', '/players/map')).status, 200);
    await send(run, [{ type: 'mapUp', up: false }]);
    assert.strictEqual((await req(run.port, 'GET', '/players/map')).status, 404);
  });

  it('the players\' route serves their copy only, never the GM\'s, and no path a request names', async () => {
    // every run here has the map up, so a 404 below is the path's refusal, not the map being down
    const start = async (vault) => { const r = await startDown(vault); await send(r, [{ type: 'mapUp', up: true }]); return r; };
    const run = await start(vaultWith(BOTH));
    const r = await req(run.port, 'GET', '/players/map');
    assert.strictEqual(r.status, 200);
    assert.match(r.text, /data-map="players"/);
    assert.doesNotMatch(r.text, /Secret Base/);
    for (const url of ['/players/map?f=gm-map.html', '/players/map/../../map/gm', '/players/map/%2e%2e/gm', `/players/${DIR}/gm-map.html`, '/players/../map/gm',
      '/players/%2e%2e/_meta/tooling/map/gm-map.html', '/players/map/gm', '/players/gm-map.html']) {
      const x = await req(run.port, 'GET', url);
      assert.doesNotMatch(x.text, /data-map="gm"|Secret Base/, `${url} gave the GM's map`);
    }
    // a vault whose players' path climbs out serves nothing
    const run2 = await start(vaultWith({ players: '../../etc/passwd.html', gm: `${DIR}/gm-map.html` }));
    assert.strictEqual((await req(run2.port, 'GET', '/players/map')).status, 404);
    // a players' path that is the GM's very file (the same path, or a link to it): refused, never the GM's copy
    const run4 = await start(vaultWith({ players: `${DIR}/gm-map.html`, gm: `${DIR}/gm-map.html` }));
    assert.strictEqual((await req(run4.port, 'GET', '/players/map')).status, 404);
    const v5 = vaultWith({ players: `${DIR}/link.html`, gm: `${DIR}/gm-map.html` });
    fs.symlinkSync(path.join(v5, DIR, 'gm-map.html'), path.join(v5, DIR, 'link.html'));
    const run5 = await start(v5);
    const r5 = await req(run5.port, 'GET', '/players/map');
    assert.strictEqual(r5.status, 404);
    assert.doesNotMatch(r5.text, /Secret Base/);
    // ... nor does one that names the vault settings file
    const run3 = await start(vaultWith({ players: '_meta/vault-config.yaml' }));
    assert.strictEqual((await req(run3.port, 'GET', '/players/map')).status, 404);
  });

  it('the players\' view says map only while it is up and the vault names one', async () => {
    const run = await start(vaultWith(BOTH));
    assert.strictEqual((await req(run.port, 'GET', '/api/players/view')).json.map, undefined);
    await send(run, [{ type: 'mapUp', up: true }]);
    assert.strictEqual((await req(run.port, 'GET', '/api/players/view')).json.map, true);
    await send(run, [{ type: 'mapUp', up: false }]);
    assert.strictEqual((await req(run.port, 'GET', '/api/players/view')).json.map, undefined);
    // up in the state, but no Map in the vault: nothing goes up
    const bare = await start(vaultWith(null));
    await send(bare, [{ type: 'mapUp', up: true }]);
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
    await send(run, [{ type: 'mapUp', up: true }]);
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
    await send(run, [{ type: 'mapUp', up: true }]);
    assert.strictEqual((await req(run.port, 'POST', '/api/map/view', { body: { view: view({ mode: 'system', current: 'Vega' }) } })).json.sent, true);
    const before = listen(run.port);
    await wait(150);
    assert.deepStrictEqual(before.got, [view({ mode: 'system', current: 'Vega' })], 'the file still names Vega: replayed');
    // the GM changes the players' copy while it is up: it no longer has Vega
    const pf = path.join(vault, DIR, 'players-map.html');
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
    const pf = path.join(vault, DIR, 'players-map.html');
    fs.writeFileSync(pf, fs.readFileSync(pf, 'utf8').replace('"systems": ["Sol", "Vega"]', '"systems": ["Sol", "Vega", "Kessler"]'));
    const run = await start(vault);
    const s = listen(run.port);
    await wait(100);
    await send(run, [{ type: 'mapUp', up: true }]);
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
    assert.strictEqual(passes('/map/gm'), false);
    assert.strictEqual(passes('/players/map'), true);
  });
});
