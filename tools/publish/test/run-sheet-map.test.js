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
    const text = fs.readFileSync(cfg, 'utf8').replace(/^vault:\n/m, `vault:\n  run_sheet:\n    map:\n${Object.entries(map).map(([k, v]) => `      ${k}: ${JSON.stringify(v)}`).join('\n')}\n`);
    fs.writeFileSync(cfg, text);
  }
  return vault;
}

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

  it('the players\' route serves their copy only, never the GM\'s, and no path a request names', async () => {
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
