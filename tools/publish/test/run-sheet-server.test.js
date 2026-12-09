'use strict';
const { describe, it, after } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { createTableServer, listenLocal } = require('../lib/run-sheet/server');
const { listSessions, pickSession, stateIdOf } = require('../lib/run-sheet/sessions');
const RS = require('../lib/run-sheet/web/state');
const { readRunSheet } = require('../lib/run-sheet/read');
const { bodyHash, recordBodyOf } = require('../lib/run-sheet/record');

const FIXTURE = path.join(__dirname, 'fixtures', 'run-sheet-app');
const BENCHMARK = path.join(__dirname, '..', '..', '..', 'tests', 'benchmark-campaign');
const WEB = path.join(__dirname, '..', 'lib', 'run-sheet', 'web');
const S2 = 'Chapters/Chapter 1/Sessions/Session 02/';
const LOG = `${S2}Session 02 - The Test - Table Log.md`;
const PLAN = `${S2}Session 02 - The Test - Plan.md`;
const ASH = 'Characters/NPCs/Brother Ash.md';

const made = [];
const servers = [];
const tmp = (prefix = 'rs-server-') => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  made.push(d);
  return d;
};
const copyOf = (src = FIXTURE) => {
  const d = tmp();
  fs.cpSync(src, d, { recursive: true });
  return d;
};
after(async () => {
  for (const s of servers) await s.close();
  for (const d of made) fs.rmSync(d, { recursive: true, force: true });
});

const wait = (ms) => new Promise((r) => { setTimeout(r, ms); });
async function waitFor(fn, ms = 3000) {
  const t0 = Date.now();
  for (;;) {
    const v = fn();
    if (v) return v;
    if (Date.now() - t0 > ms) throw new Error('timed out waiting');
    await wait(10);
  }
}

async function start(vault, asked = 'Session 02 - The Test', { party = [], deps = {}, threadsCmd = null } = {}) {
  const picked = pickSession(listSessions(vault), asked, vault);
  assert.ok(picked.session, picked.error);
  const t = createTableServer({ vaultPath: vault, session: picked.session, party, threadsCmd, deps: { delayMs: 20, retryMs: [20], ...deps } });
  const port = await listenLocal(t.server, 0);
  const run = { ...t, port, session: picked.session, stateId: stateIdOf(picked.session) };
  servers.push(run);
  return run;
}

function req(port, method, url, { headers = {}, body } = {}) {
  return new Promise((resolve, reject) => {
    const data = body === undefined ? undefined : (typeof body === 'string' ? body : JSON.stringify(body));
    const h = { Host: `127.0.0.1:${port}`, ...headers };
    if (data !== undefined && !Object.keys(h).some((k) => k.toLowerCase() === 'content-type')) h['Content-Type'] = 'application/json';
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

// An SSE client: `events` fills as they arrive; `close()` ends it.
function listen(port) {
  const events = [];
  let resp = null;
  const r = http.get({ host: '127.0.0.1', port, path: '/api/events', headers: { Host: `127.0.0.1:${port}` } }, (res) => {
    resp = res;
    let buf = '';
    res.setEncoding('utf8');
    res.on('data', (c) => {
      buf += c;
      let i;
      while ((i = buf.indexOf('\n\n')) >= 0) {
        const block = buf.slice(0, i);
        buf = buf.slice(i + 2);
        const ev = /^event: (.+)$/m.exec(block);
        const data = /^data: (.+)$/m.exec(block);
        if (ev) events.push({ event: ev[1], data: data ? JSON.parse(data[1]) : null });
      }
    });
  });
  r.on('error', () => {});
  return { events, close: () => { r.destroy(); if (resp) resp.destroy(); } };
}

// The state the server holds, with `actions` applied as the page would, PUT on its rev.
async function act(run, actions, extra = {}) {
  const got = (await req(run.port, 'GET', '/api/state')).json;
  let s = got.state;
  for (const a of actions) s = RS.reduce(s, a, '2026-11-20T20:00:00.000Z');
  return req(run.port, 'PUT', '/api/state', { body: { stateId: got.stateId, base: got.rev, state: s, clientId: 'c1', ...extra } });
}
async function markFirst(run, mark = 'landed', n = 0) {
  const { model } = (await req(run.port, 'GET', '/api/model')).json;
  const b = model.beats[0];
  const p = b.points[n];
  return act(run, [{ type: 'mark', id: `c1-${mark}-${n}-${Date.now()}`, point: p.key, mark, beat: b.key, beatTitle: b.title, text: p.text }]);
}

const tableDir = (vault) => path.join(vault, '_meta', 'table');
const kept = (vault, id) => (fs.existsSync(tableDir(vault)) ? fs.readdirSync(tableDir(vault)).filter((n) => n.startsWith(`${id}.table-log-`) && n.endsWith('.txt')) : []);
const logText = (vault) => fs.readFileSync(path.join(vault, LOG), 'utf8');
// The log with LF line ends, for the checks: a checkout with CRLF fixtures (git on Windows) keeps CRLF in the log.
const lf = (s) => s.replace(/\r\n/g, '\n');
const logLf = (vault) => lf(logText(vault));
const withHandLog = (vault, line = '- 19:30 The party argued about the bell, by hand.') => {
  fs.writeFileSync(path.join(vault, LOG), `${logText(vault)}\n${line}\n`);
};

describe('run sheet server', () => {
  it('binds 127.0.0.1 only', async () => {
    const run = await start(copyOf());
    assert.strictEqual(run.server.address().address, '127.0.0.1');
  });

  it('a busy port rejects with EADDRINUSE', async () => {
    const run = await start(copyOf());
    const other = http.createServer();
    await assert.rejects(listenLocal(other, run.port), (err) => err.code === 'EADDRINUSE');
    other.close();
  });

  it('hello names the app and the session', async () => {
    const run = await start(copyOf());
    const r = await req(run.port, 'GET', '/api/hello');
    assert.strictEqual(r.status, 200);
    assert.strictEqual(r.json.app, 'run-sheet');
    assert.strictEqual(r.json.session, 'Session 2');
    assert.strictEqual(r.json.pid, process.pid);
    assert.ok(r.json.serverId);
  });

  it('a foreign Host is refused', async () => {
    const run = await start(copyOf());
    for (const host of ['evil.example', `evil.example:${run.port}`, '127.0.0.1:1', `127.0.0.2:${run.port}`]) {
      const r = await req(run.port, 'GET', '/api/model', { headers: { Host: host } });
      assert.strictEqual(r.status, 403, host);
    }
    assert.strictEqual((await req(run.port, 'GET', '/api/hello', { headers: { Host: `localhost:${run.port}` } })).status, 200);
  });

  it('a PUT with a foreign Origin is refused', async () => {
    const run = await start(copyOf());
    const r = await req(run.port, 'PUT', '/api/state', {
      headers: { Origin: 'http://evil.example' }, body: { stateId: run.stateId, base: 0, state: { points: { x: { mark: 'landed', n: 1 } } } },
    });
    assert.strictEqual(r.status, 403);
    assert.strictEqual((await req(run.port, 'GET', '/api/state')).json.rev, 0);
    assert.strictEqual((await req(run.port, 'GET', '/api/state')).json.label, 'Session 2', 'a page that finds another session says which (proof defect 1)');
    const ok = await req(run.port, 'PUT', '/api/state', {
      headers: { Origin: `http://localhost:${run.port}` }, body: { stateId: run.stateId, base: 0, state: { points: {} } },
    });
    assert.strictEqual(ok.status, 200);
  });

  it('without lan a LAN address or the machine name is a foreign Host; with lan they are let in (page, stream, writes)', async () => {
    const lanDeps = { lanAddresses: () => ['192.168.1.50'], hostname: () => 'Ants-MacBook.local' };
    const shut = await start(copyOf(), undefined, { deps: lanDeps });
    for (const host of [`192.168.1.50:${shut.port}`, `ants-macbook.local:${shut.port}`]) {
      assert.strictEqual((await req(shut.port, 'GET', '/api/model', { headers: { Host: host } })).status, 403, host);
    }
    const put = (run, origin, host) => req(run.port, 'PUT', '/api/state', {
      headers: { Host: host, Origin: origin }, body: { stateId: run.stateId, base: 0, state: { points: {} } },
    });
    assert.strictEqual((await put(shut, `http://192.168.1.50:${shut.port}`, `127.0.0.1:${shut.port}`)).status, 403, 'a LAN Origin without lan');

    const vault = copyOf();
    const p2 = pickSession(listSessions(vault), 'Session 02 - The Test', vault);
    assert.ok(p2.session, p2.error);
    const t = createTableServer({ vaultPath: vault, session: p2.session, lan: true, deps: { delayMs: 20, retryMs: [20], ...lanDeps } });
    const port = await listenLocal(t.server, 0, { lan: true });
    const run = { ...t, port, stateId: stateIdOf(p2.session) };
    servers.push(run);
    assert.strictEqual(t.server.address().address, '0.0.0.0', 'listens on every address');
    for (const host of [`192.168.1.50:${port}`, `ants-macbook.local:${port}`, `ANTS-MACBOOK:${port}`, `127.0.0.1:${port}`, `localhost:${port}`]) {
      assert.strictEqual((await req(port, 'GET', '/api/model', { headers: { Host: host } })).status, 200, host);
      assert.strictEqual((await req(port, 'GET', '/', { headers: { Host: host } })).status, 200, `page ${host}`);
      assert.strictEqual((await req(port, 'GET', '/api/players/view', { headers: { Host: host } })).status, 200, `players ${host}`);
    }
    for (const host of ['evil.example', `evil.example:${port}`, `192.168.1.50:1`, `192.168.1.51:${port}`, '192.168.1.50']) {
      assert.strictEqual((await req(port, 'GET', '/api/model', { headers: { Host: host } })).status, 403, host);
    }
    assert.strictEqual((await put(run, 'http://evil.example', `192.168.1.50:${port}`)).status, 403, 'a foreign Origin with lan');
    assert.strictEqual((await put(run, `https://192.168.1.50:${port}`, `192.168.1.50:${port}`)).status, 403, 'another scheme');
    assert.strictEqual((await put(run, `http://192.168.1.50:${port}`, `192.168.1.50:${port}`)).status, 200, 'a write from the LAN page');
    // the event stream answers over the LAN address
    const first = await new Promise((resolve, reject) => {
      const r = http.get({ host: '127.0.0.1', port, path: '/api/events', headers: { Host: `192.168.1.50:${port}` } }, (res) => {
        res.setEncoding('utf8');
        res.once('data', (c) => { resolve({ status: res.statusCode, text: c }); r.destroy(); });
      });
      r.on('error', reject);
    });
    assert.strictEqual(first.status, 200);
    assert.match(first.text, /event: hello/);
  });

  it('a PUT that is not JSON, or too big, is refused', async () => {
    const run = await start(copyOf());
    const text = await req(run.port, 'PUT', '/api/state', { headers: { 'Content-Type': 'text/plain' }, body: '{}' });
    assert.strictEqual(text.status, 415);
    const bad = await req(run.port, 'PUT', '/api/state', { body: '{"stateId": ' });
    assert.strictEqual(bad.status, 400);
    const big = await req(run.port, 'PUT', '/api/state', { body: { stateId: run.stateId, base: 0, state: { pad: 'x'.repeat(2 * 1024 * 1024 + 10) } } });
    assert.strictEqual(big.status, 413);
    assert.strictEqual((await req(run.port, 'GET', '/api/state')).json.rev, 0);
  });

  it('note path traversal is refused', async () => {
    const vault = copyOf();
    fs.mkdirSync(path.join(vault, '_Templates'), { recursive: true });
    fs.writeFileSync(path.join(vault, '_Templates', 'Secret.md'), '# not in the index\n');
    fs.writeFileSync(path.join(path.dirname(vault), `${path.basename(vault)}-outside.md`), 'outside');
    made.push(path.join(path.dirname(vault), `${path.basename(vault)}-outside.md`));
    const run = await start(vault);
    const asks = [
      `../${path.basename(vault)}-outside.md`, path.join(vault, ASH), '%2e%2e%2fx.md', 'Characters\\NPCs\\Brother Ash.md',
      '_Templates/Secret.md', '_meta/vault-config.yaml', '',
    ];
    for (const a of asks) {
      const r = await req(run.port, 'GET', `/api/note?path=${a.startsWith('%') ? a : encodeURIComponent(a)}`);
      assert.ok([403, 404].includes(r.status), `${a}: ${r.status}`);
    }
    const ok = await req(run.port, 'GET', `/api/note?path=${encodeURIComponent(ASH)}`);
    assert.strictEqual(ok.status, 200);
    assert.strictEqual(ok.json.path, ASH);
    assert.strictEqual(ok.json.name, 'Brother Ash');
    assert.strictEqual(ok.json.type, 'npc');
    assert.strictEqual(ok.json.withheld, false);
    assert.ok(!ok.json.html.includes('name: Brother Ash'), 'frontmatter left out');
  });

  it('vault serves pictures only', async () => {
    const vault = copyOf();
    fs.mkdirSync(path.join(vault, 'Pictures', 'dir.png'), { recursive: true });
    fs.writeFileSync(path.join(vault, 'Pictures', 'rook.png'), Buffer.from([0x89, 0x50, 0x4e, 0x47]));
    // `?` cannot be in a Windows file name: there the request below is still refused, with no file behind it.
    if (process.platform !== 'win32') fs.writeFileSync(path.join(vault, 'Characters', 'NPCs', 'Secret.md?.png'), 'nope');
    const run = await start(vault);
    const pic = await req(run.port, 'GET', '/vault/Pictures/rook.png');
    assert.strictEqual(pic.status, 200);
    assert.strictEqual(pic.headers['content-type'], 'image/png');
    // an AVIF embed the page shows is served too, as an image
    fs.writeFileSync(path.join(vault, 'Pictures', 'map.avif'), Buffer.from([0, 0, 0, 0x1c]));
    const avif = await req(run.port, 'GET', '/vault/Pictures/map.avif');
    assert.strictEqual(avif.status, 200);
    assert.strictEqual(avif.headers['content-type'], 'image/avif');
    const refused = [
      '/vault/Characters/NPCs/Brother%20Ash.md', '/vault/_meta/vault-config.yaml',
      '/vault/Characters/NPCs/Brother%20Ash.md?.png', '/vault/Characters/NPCs/Brother%20Ash.md#.png',
      '/vault/Characters/NPCs/Brother%20Ash.md%23.png', '/vault/Pictures', '/vault/Pictures/', '/vault/Pictures/dir.png',
      '/vault/Pictures/dir.png/', '/vault/../x.png', '/vault/%2e%2e/x.png', '/vault/Pictures%5Crook.png', '/vault/',
    ];
    for (const u of refused) {
      const r = await req(run.port, 'GET', u);
      assert.ok([400, 403, 404].includes(r.status), `${u}: ${r.status}`);
      assert.notStrictEqual(r.headers['content-type'], 'text/markdown');
      assert.ok(!r.text.includes('Brother Ash'), u);
    }
    // `%3F.png` names a real file called `Secret.md?.png`: that one is a picture name, and is served as one.
    const q = await req(run.port, 'GET', '/vault/Characters/NPCs/Secret.md%3F.png');
    assert.ok(q.status === 200 ? q.headers['content-type'] === 'image/png' : [403, 404].includes(q.status));
  });

  it('every answer carries the CSP header and no CORS header; OPTIONS gives 405', async () => {
    const run = await start(copyOf());
    const answers = [
      await req(run.port, 'GET', '/'), await req(run.port, 'GET', '/api/model'), await req(run.port, 'GET', '/api/state'),
      await req(run.port, 'GET', '/nope'), await req(run.port, 'GET', '/api/hello', { headers: { Host: 'evil.example' } }),
      await req(run.port, 'OPTIONS', '/api/state', { headers: { Origin: 'http://evil.example', 'Access-Control-Request-Method': 'PUT' } }),
      await req(run.port, 'GET', '/web/state.js'),
    ];
    for (const r of answers) {
      assert.strictEqual(r.headers['content-security-policy'], "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'");
      assert.strictEqual(r.headers['cross-origin-resource-policy'], 'same-origin');
      assert.ok(!Object.keys(r.headers).some((h) => h.startsWith('access-control-')), JSON.stringify(r.headers));
    }
    assert.strictEqual(answers[3].status, 404);
    assert.strictEqual(answers[5].status, 405);
    assert.strictEqual(answers[0].status, 200);
    assert.match(answers[0].headers['content-type'], /text\/html/);
    assert.strictEqual(answers[6].status, 200);
  });

  it("only the players' page may be framed (by the sheet itself); every other route keeps frame-ancestors 'none'", async () => {
    const run = await start(copyOf());
    const NONE = "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'";
    const SELF = NONE.replace("frame-ancestors 'none'", "frame-ancestors 'self'");
    const players = await req(run.port, 'GET', '/players');
    assert.strictEqual(players.status, 200);
    assert.strictEqual(players.headers['content-security-policy'], SELF);
    assert.strictEqual((await req(run.port, 'GET', '/players/players.js')).headers['content-security-policy'], SELF);
    for (const route of ['/', '/stage', '/api/model', '/api/state', '/api/players/view', '/web/state.js', '/nope', '/playersx']) {
      assert.strictEqual((await req(run.port, 'GET', route)).headers['content-security-policy'], NONE, route);
    }
  });

  // One run sheet (spec §6 #1): `/` is the Stage, `/stage` its alias; the old page is gone with no back door
  it('GET / serves the run sheet', async () => {
    const run = await start(copyOf());
    const root = await req(run.port, 'GET', '/');
    assert.strictEqual(root.status, 200);
    assert.match(root.text, /<title>Run sheet<\/title>/);
    assert.ok(!root.text.includes('gm.js'), 'not the old page');
    assert.strictEqual((await req(run.port, 'GET', '/stage')).text, root.text, '/stage is the same page');
    for (const old of ['/web/gm.js', '/web/gm.html', '/web/gm.css']) assert.strictEqual((await req(run.port, 'GET', old)).status, 404, old);
  });

  it('GET /api/record is 404', async () => {
    const run = await start(copyOf());
    assert.strictEqual((await req(run.port, 'GET', '/api/record')).status, 404);
    assert.strictEqual((await req(run.port, 'GET', `/api/person?path=${encodeURIComponent(ASH)}`)).status, 404);
  });

  it('POST /api/settings/one-section is 404', async () => {
    const vault = copyOf();
    const run = await start(vault);
    const before = fs.readFileSync(path.join(vault, '_meta', 'vault-config.yaml'), 'utf8');
    assert.strictEqual((await req(run.port, 'POST', '/api/settings/one-section', { body: { on: true } })).status, 404);
    assert.strictEqual((await req(run.port, 'POST', '/api/settings/side-colours', { body: { preset: 'colour_blind' } })).status, 404);
    assert.strictEqual((await req(run.port, 'POST', '/api/scene-save', { body: { key: 'x' } })).status, 404);
    assert.strictEqual(fs.readFileSync(path.join(vault, '_meta', 'vault-config.yaml'), 'utf8'), before);
  });

  it('a 1.12 state with oneSection in settings loads', async () => {
    // a vault from before the setting was retired still writes it: the sheet opens, and says nothing of it
    const YAML = require('yaml');
    const vault = copyOf();
    const cfgPath = path.join(vault, '_meta', 'vault-config.yaml');
    const cfg = YAML.parse(fs.readFileSync(cfgPath, 'utf8'));
    cfg.vault = { ...(cfg.vault || {}), run_sheet: { ...((cfg.vault || {}).run_sheet || {}), one_section: false, row_damage_box: true } };
    fs.writeFileSync(cfgPath, YAML.stringify(cfg));
    const run = await start(vault);
    const m = await req(run.port, 'GET', '/api/model');
    assert.strictEqual(m.status, 200, m.text);
    assert.ok(!('oneSection' in m.json.model), 'the model has no oneSection');
    assert.strictEqual(m.json.model.rowDamageBox, true, 'the other run sheet settings still read');
    const l = listen(run.port);
    for (let i = 0; i < 100 && !l.events.some((e) => e.event === 'hello'); i++) await wait(20);
    l.close();
    const hello = (l.events.find((e) => e.event === 'hello') || {}).data;
    assert.ok(hello && hello.settings, 'hello carries the settings');
    assert.ok(!('oneSection' in hello.settings), 'and no oneSection in them');
    assert.strictEqual(hello.settings.rowDamageBox, true);
  });

  it('/api/search answers { hits } for the Find box', async () => {
    const run = await start(copyOf());
    const r = await req(run.port, 'GET', `/api/search?q=${encodeURIComponent('brother ash')}`);
    assert.strictEqual(r.status, 200);
    assert.ok(r.json.hits.some((h) => h.path === ASH && h.kind === 'People'));
    assert.deepStrictEqual((await req(run.port, 'GET', '/api/search')).json, { hits: [] });
  });

  it('/api/showable answers what the players\' view would put up', async () => {
    const run = await start(copyOf());
    const ask = async (x) => (await req(run.port, 'GET', `/api/showable?path=${encodeURIComponent(x)}`)).json;
    assert.strictEqual((await ask(ASH)).ok, true, 'a person the model holds');
    const no = await ask('Notes/Nothing There.md');
    assert.strictEqual(no.ok, false);
    assert.ok(no.why);
    assert.strictEqual((await ask('')).ok, false);
  });

  it("the drawer's note html runs no raw HTML", async () => {
    const vault = copyOf();
    const p = path.join(vault, ASH);
    fs.writeFileSync(p, `${fs.readFileSync(p, 'utf8')}\n<script>alert(1)</script>\n\n<img src=x onerror=alert(2)>\n\nSee [[The Gate]] and [[Nobody There]].\n`);
    const run = await start(vault);
    const r = await req(run.port, 'GET', `/api/note?path=${encodeURIComponent(ASH)}`);
    assert.ok(!r.json.html.includes('<script>'));
    assert.ok(!r.json.html.includes('<img src=x'));
    assert.ok(r.json.html.includes('&lt;script&gt;'));
    assert.ok(r.json.html.includes('<a class="lk" data-note="Locations/The Gate.md">The Gate</a>'));
    assert.ok(r.json.html.includes('<span class="lk missing">Nobody There</span>'));
  });

  it('the model is presented: links open notes, embeds are pictures', async () => {
    const vault = copyOf();
    fs.mkdirSync(path.join(vault, '_attachments', 'maps'), { recursive: true });
    fs.writeFileSync(path.join(vault, '_attachments', 'maps', 'gate.png'), Buffer.from([0x89, 0x50]));
    const plan = path.join(vault, PLAN);
    fs.writeFileSync(plan, fs.readFileSync(plan, 'utf8').replace(/## Session Intent\r?\n/, '## Session Intent\n\n![[gate.png]] and ![[lost.png]]\n'));
    const run = await start(vault);
    const r = await req(run.port, 'GET', '/api/model');
    assert.strictEqual(r.status, 200);
    const { model } = r.json;
    assert.ok(model.brief.overviewHtml.includes('<a class="lk" data-note="Characters/NPCs/Brother Ash.md">Brother Ash</a>'));
    assert.strictEqual(model.brief.overview, 'The party arrives at the gate at dusk. [[Brother Ash]] guards it and wants the bell rung.', 'the words stay for the state');
    const intent = model.prep.find((p) => p.title === 'Session Intent');
    assert.ok(intent.mdHtml.includes('<img src="/vault/_attachments/maps/gate.png"'), intent.mdHtml);
    assert.ok(intent.mdHtml.includes('<span class="lk missing">lost.png</span>'));
    const b = model.beats[0];
    assert.ok(b.situationHtml.startsWith('<p>'));
    assert.ok(typeof b.points[0].textHtml === 'string' && !b.points[0].textHtml.startsWith('<p>'));
    assert.ok(typeof b.who[0].playAsHtml === 'string');
    assert.ok(typeof b.ifs[0].doHtml === 'string' && typeof b.ifs[0].thenHtml === 'string');
    assert.strictEqual(r.json.stateId, run.stateId);
    assert.strictEqual(r.json.session.label, 'Session 2');
    assert.strictEqual(r.json.tableLog, LOG);
  });

  it('a link inside a picture\'s alt text gives its words; a note\'s text never passes for a link', () => {
    const { toHtml } = require('../lib/run-sheet/present');
    const index = { resolve: (t) => (t === 'Brother Ash' ? ASH : null), picture: () => null };
    const alt = toHtml('![See [[Brother Ash|the warden]] here](x.png) then [[Brother Ash]]', index);
    assert.ok(alt.includes('alt="See the warden here"'), alt);
    assert.ok(alt.includes(`<a class="lk" data-note="${ASH}">Brother Ash</a>`), alt);
    // markdown decodes these entities to the private-use characters a placeholder once used
    assert.strictEqual(toHtml('&#xE000;0&#xE001; and &#xE000;7&#xE001;', index, { inline: true }), '\uE0000\uE001 and \uE0007\uE001');
  });

  it('#971: a link by file name shows the note\'s own name; an alias, a #heading or a |label keeps the GM\'s words', () => {
    const { toHtml } = require('../lib/run-sheet/present');
    const { buildIndex } = require('../lib/run-sheet/notes');
    const vault = tmp();
    fs.mkdirSync(path.join(vault, 'Items'), { recursive: true });
    fs.writeFileSync(path.join(vault, 'Items', 'Roy_Register_of_the_Thirty.md'), '---\ntype: item\nname: "Roy\'s Register of the Thirty"\naliases: [The Register]\n---\nA ledger.\n');
    fs.writeFileSync(path.join(vault, 'Items', 'Old_Map.md'), '---\ntype: item\n---\n# The **Old** Map\n');
    fs.writeFileSync(path.join(vault, 'Items', 'Bare_Key.md'), '---\ntype: item\nname: ""\n---\nNo heading.\n');
    fs.writeFileSync(path.join(vault, 'Items', 'Secret_Box.md'), '---\ntype: item\n---\n<!-- gm-only -->\n# The Heart of Varga\n');
    fs.writeFileSync(path.join(vault, 'Items', 'Old_Ledger.md'), '---\ntype: item\ncanon_status: SUPERSEDED\nsuperseded_by: "[[Roy_Register_of_the_Thirty]]"\n---\n');
    fs.writeFileSync(path.join(vault, 'Items', 'Lamp.md'), '---\ntype: item\nname: Brass Lamp\naliases: [Old Items/Roy_Register_of_the_Thirty]\n---\n');
    fs.writeFileSync(path.join(vault, 'Items', 'Old_Key.md'), '---\ntype: item\ncanon_status: SUPERSEDED\nsuperseded_by: "[[Bare_Key]]"\n---\n');
    fs.writeFileSync(path.join(vault, 'Items', 'Roy.md'), '---\ntype: item\nname: Roy the Box\n---\n');
    fs.writeFileSync(path.join(vault, 'Items', 'Bell.md'), '---\ntype: item\nname: The Bell\naliases: [roy]\n---\n');
    fs.writeFileSync(path.join(vault, 'Chapter_2_The_Ball.md'), '---\ntype: chapter\ntitle: "The Ball"\n---\n## Overview\n');
    const index = buildIndex(vault);
    const html = (t) => toHtml(t, index, { inline: true });
    const R = 'Items/Roy_Register_of_the_Thirty.md';
    assert.strictEqual(html('[[Roy_Register_of_the_Thirty]]'), `<a class="lk" data-note="${R}">Roy&#39;s Register of the Thirty</a>`);
    assert.strictEqual(html('[[items/roy_register_of_the_thirty.md]]'), `<a class="lk" data-note="${R}">Roy&#39;s Register of the Thirty</a>`);
    assert.strictEqual(html('[[The Register]]'), `<a class="lk" data-note="${R}">The Register</a>`);
    assert.strictEqual(html('[[Roy_Register_of_the_Thirty|the ledger]]'), `<a class="lk" data-note="${R}">the ledger</a>`);
    assert.strictEqual(html('[[Roy_Register_of_the_Thirty#Entries]]'), `<a class="lk" data-note="${R}">Roy&#39;s Register of the Thirty › Entries</a>`);
    assert.strictEqual(html('[[Items/Old_Map#Allies/Enemies]]'), '<a class="lk" data-note="Items/Old_Map.md">The Old Map › Allies/Enemies</a>');
    // a superseded note's name opens its replacement, and reads as it; a path-shaped alias keeps the GM's words
    assert.strictEqual(html('[[Old_Ledger]]'), `<a class="lk" data-note="${R}">Roy&#39;s Register of the Thirty</a>`);
    assert.strictEqual(html('[[Old Items/Roy_Register_of_the_Thirty]]'), '<a class="lk" data-note="Items/Lamp.md">Old Items/Roy_Register_of_the_Thirty</a>');
    // CodeRabbit: a nameless replacement reads as its own file, not the old name; an exact alias that differs from a
    // file's name only in case is an alias
    assert.strictEqual(html('[[Old_Key]]'), '<a class="lk" data-note="Items/Bare_Key.md">Bare Key</a>');
    assert.strictEqual(html('[[roy]]'), '<a class="lk" data-note="Items/Bell.md">roy</a>');
    assert.strictEqual(html('[[Roy]]'), '<a class="lk" data-note="Items/Roy.md">Roy the Box</a>');
    // a chapter goes by its title; a heading kept in a gm-only block is never a name
    assert.strictEqual(html('[[Chapter_2_The_Ball]]'), '<a class="lk" data-note="Chapter_2_The_Ball.md">The Ball</a>');
    assert.strictEqual(html('[[Secret_Box]]'), '<a class="lk" data-note="Items/Secret_Box.md">Secret Box</a>');
    // a link inside a picture's alt text gives the same words
    assert.match(toHtml('![See [[Roy_Register_of_the_Thirty]]](x.png)', index), /alt="See Roy&#39;s Register of the Thirty"/);
    // no name: the first heading, its markup dropped; neither: the file name as words
    assert.strictEqual(html('[[Old_Map]]'), '<a class="lk" data-note="Items/Old_Map.md">The Old Map</a>');
    assert.strictEqual(html('[[Bare_Key]]'), '<a class="lk" data-note="Items/Bare_Key.md">Bare Key</a>');
    assert.strictEqual(html('[[No_Such_Note]]'), '<span class="lk missing">No Such Note</span>');
  });

  it('#986: the Brief\'s links show the notes\' own names, not their file names', () => {
    const { present } = require('../lib/run-sheet/present');
    const { buildIndex } = require('../lib/run-sheet/notes');
    const vault = tmp();
    fs.mkdirSync(path.join(vault, 'Places'), { recursive: true });
    fs.writeFileSync(path.join(vault, 'Places', 'Cavendish_Compound.md'), '---\ntype: location\nname: The Cavendish Compound\n---\nx\n');
    fs.writeFileSync(path.join(vault, 'Places', 'Garden_Reach.md'), '---\ntype: location\n---\n# The Garden Reach\n');
    fs.writeFileSync(path.join(vault, 'Places', 'Laya_Sampradaya.md'), '---\ntype: faction\n---\nNo name.\n');
    const brief = { overview: 'At [[Cavendish_Compound]], [[Garden_Reach]] and [[Laya_Sampradaya]].', world: '', stops: '' };
    const out = present({ brief }, { index: buildIndex(vault) }).brief.overviewHtml;
    assert.match(out, />The Cavendish Compound<\/a>/);
    assert.match(out, />The Garden Reach<\/a>/);
    assert.match(out, />Laya Sampradaya<\/a>/);
    assert.ok(!out.replace(/data-note="[^"]*"/g, '').includes('_'), out);
  });

  it('foes carry statsHtml and lairActionsHtml; their text is unchanged', async () => {
    const vault = copyOf();
    const wyrm = path.join(vault, 'Creatures', 'Glacier Wyrm.md');
    fs.writeFileSync(wyrm, fs.readFileSync(wyrm, 'utf8').replace('  - The ice shifts.', '  - The ice shifts around [[Brother Ash]].\n  - Fog <b>rises</b>.'));
    const plan = path.join(vault, PLAN);
    fs.writeFileSync(plan, fs.readFileSync(plan, 'utf8').replace('- **[[Frost Wolf]] (3):** hunting', '- **[[Frost Wolf]] (3):** hunting\n- **[[Glacier Wyrm]]:** wants it dark'));
    const run = await start(vault);
    const { model } = (await req(run.port, 'GET', '/api/model')).json;
    const fresh = readRunSheet(vault, PLAN, { party: [] });
    const foes = model.beats.flatMap((b) => b.foes);
    const w = foes.find((f) => f.note === 'Creatures/Glacier Wyrm.md');
    assert.ok(w, 'the wyrm is a foe of its beat');
    assert.match(w.statsHtml, /<strong>Lair Actions<\/strong>|Lair Actions/);
    assert.match(w.lairActionsHtml, /<ul>[\s\S]*<li>The ice shifts around <a class="lk" data-note="Characters\/NPCs\/Brother Ash.md">Brother Ash<\/a>\.<\/li>/);
    assert.ok(!w.lairActionsHtml.includes('<b>'), 'raw HTML in a note is never run');
    assert.ok(w.lairActionsHtml.includes('&lt;b&gt;'));
    const wolf = foes.find((f) => f.note === 'Creatures/Frost Wolf.md');
    assert.strictEqual(wolf.lairActionsHtml, '');
    assert.ok(typeof wolf.statsHtml === 'string' && wolf.statsHtml.length > 0);
    // the words stay as the reader gave them
    const strip = (f) => { const { statsHtml, lairActionsHtml, ...rest } = f; return rest; };
    assert.deepStrictEqual(foes.map(strip), fresh.beats.flatMap((b) => b.foes));
    // the same in the cast
    const cw = model.cast.find((c) => c.note === 'Creatures/Glacier Wyrm.md');
    assert.deepStrictEqual(strip(cw.foe), fresh.cast.find((c) => c.note === cw.note).foe);
    assert.match(cw.foe.lairActionsHtml, /<li>/);
    assert.ok(model.cast.filter((c) => c.foe).every((c) => typeof c.foe.statsHtml === 'string' && typeof c.foe.lairActionsHtml === 'string'));
  });

  it('a tab from another session gets 409 and does not overwrite', async () => {
    const run = await start(copyOf());
    const r = await req(run.port, 'PUT', '/api/state', { body: { stateId: 'chapter-2--session-01-snowmelt', base: 0, state: { points: { a: { mark: 'landed', n: 1 } } } } });
    assert.strictEqual(r.status, 409);
    assert.deepStrictEqual(r.json, { reason: 'session', stateId: run.stateId, rev: 0, label: 'Session 2' });
    assert.deepStrictEqual((await req(run.port, 'GET', '/api/state')).json.state.points, {});
  });

  it('a stale tab gets 409', async () => {
    const run = await start(copyOf());
    assert.strictEqual((await req(run.port, 'PUT', '/api/state', { body: { stateId: run.stateId, base: 0, state: { points: {} } } })).status, 200);
    const r = await req(run.port, 'PUT', '/api/state', { body: { stateId: run.stateId, base: 7, state: { points: {} } } });
    assert.strictEqual(r.status, 409);
    assert.strictEqual(r.json.reason, 'stale');
    assert.strictEqual(r.json.rev, 1);
  });

  it('two tabs: the second PUT on an old base gets 409', async () => {
    const run = await start(copyOf());
    const a = await req(run.port, 'PUT', '/api/state', { body: { stateId: run.stateId, base: 0, state: { points: { one: { mark: 'landed', n: 1 } } } } });
    const b = await req(run.port, 'PUT', '/api/state', { body: { stateId: run.stateId, base: 0, state: { points: { two: { mark: 'landed', n: 2 } } } } });
    assert.strictEqual(a.status, 200);
    assert.strictEqual(b.status, 409);
    assert.strictEqual(b.json.reason, 'stale');
    assert.deepStrictEqual((await req(run.port, 'GET', '/api/state')).json.state.points, { one: { mark: 'landed', n: 1 } });
  });

  it("a page built on another server's revisions is stale, whatever its base (two unclean restarts can reuse a rev)", async () => {
    const run = await start(copyOf());
    const r = await req(run.port, 'PUT', '/api/state', { body: { stateId: run.stateId, serverId: 'an-earlier-server', base: 0, state: { points: {} } } });
    assert.strictEqual(r.status, 409);
    assert.strictEqual(r.json.reason, 'stale');
    const ok = await req(run.port, 'PUT', '/api/state', { body: { stateId: run.stateId, serverId: run.serverId, base: 0, state: { points: {} } } });
    assert.strictEqual(ok.status, 200);
  });

  it("a Table Log link to another session's log is never written, and the page has a prep note naming it", async () => {
    const vault = copyOf();
    const other = `${S2}Session 02 - The Test - Table Log.md`;
    const f = path.join(vault, other);
    const before = fs.readFileSync(f, 'utf8').replace(/^session: .*$/m, 'session: "[[Session 01 - The Start]]"');
    fs.writeFileSync(f, before);
    // Session 02's index links it (copied from the session before, say)
    const idx = path.join(vault, `${S2}Session 02 - The Test.md`);
    fs.writeFileSync(idx, fs.readFileSync(idx, 'utf8').replace('status: planned', 'status: planned\ndocuments:\n  table_log: "[[Session 02 - The Test - Table Log]]"'));
    const run = await start(vault);
    const m = await req(run.port, 'GET', '/api/model');
    assert.strictEqual(m.json.tableLog, null);
    assert.ok(m.json.model.warnings.some((w) => w.kind === 'table-log' && /Session 01 - The Start/.test(w.text)), JSON.stringify(m.json.model.warnings));
    await req(run.port, 'PUT', '/api/state', { body: { stateId: run.stateId, base: 0, state: RS.reduce(RS.emptyState({ stateId: run.stateId }), { id: 'x-1', type: 'jot', text: 'hello' }, '2026-11-20T19:00:00.000Z') } });
    run.store.flushNow();
    assert.strictEqual(fs.readFileSync(f, 'utf8'), before);
  });

  it('a page reconnecting after a restart with an older base gets 409, not a silent overwrite', async () => {
    const vault = copyOf();
    const a = await start(vault);
    await req(a.port, 'PUT', '/api/state', { body: { stateId: a.stateId, base: 0, state: { points: { one: { mark: 'landed', n: 1 } } } } });
    await req(a.port, 'PUT', '/api/state', { body: { stateId: a.stateId, base: 1, state: { points: { two: { mark: 'landed', n: 2 } } } } });
    await a.close();
    const b = await start(vault);
    assert.strictEqual((await req(b.port, 'GET', '/api/state')).json.rev, 2);
    const r = await req(b.port, 'PUT', '/api/state', { body: { stateId: b.stateId, base: 1, state: { points: { old: { mark: 'landed', n: 1 } } } } });
    assert.strictEqual(r.status, 409);
    assert.strictEqual(r.json.reason, 'stale');
    assert.deepStrictEqual((await req(b.port, 'GET', '/api/state')).json.state.points, { two: { mark: 'landed', n: 2 } });
  });

  it('model is re-read per load', async () => {
    const vault = copyOf();
    const run = await start(vault);
    const one = (await req(run.port, 'GET', '/api/model')).json.model;
    const plan = path.join(vault, PLAN);
    fs.writeFileSync(plan, fs.readFileSync(plan, 'utf8').replace('The gate holds until the bell rings', 'The gate holds until dawn'));
    const two = (await req(run.port, 'GET', '/api/model')).json.model;
    const intent = (m) => m.prep.find((p) => p.title === 'Session Intent').md;
    assert.match(intent(one), /until the bell rings/);
    assert.match(intent(two), /until dawn/);
  });

  it('a Plan that cannot be read gives 500 with the reason', async () => {
    const vault = copyOf();
    const run = await start(vault);
    fs.rmSync(path.join(vault, PLAN));
    const r = await req(run.port, 'GET', '/api/model');
    assert.strictEqual(r.status, 500);
    assert.match(r.json.error, /could not read the Plan/);
  });

  it('state round trip through PUT and GET', async () => {
    const run = await start(copyOf());
    const put = await markFirst(run);
    assert.deepStrictEqual(put.json, { rev: 1 });
    const got = (await req(run.port, 'GET', '/api/state')).json;
    assert.strictEqual(got.rev, 1);
    assert.strictEqual(got.stateId, run.stateId);
    assert.strictEqual(Object.values(got.state.points)[0].mark, 'landed');
    assert.ok(got.serverId);
  });

  it('SSE hello then saved after a PUT', async () => {
    const run = await start(copyOf());
    const sse = listen(run.port);
    try {
      await waitFor(() => sse.events.find((e) => e.event === 'hello'));
      assert.strictEqual(sse.events[0].event, 'hello');
      assert.strictEqual(sse.events[0].data.rev, 0);
      assert.ok(sse.events[0].data.serverId);
      await markFirst(run);
      const saved = await waitFor(() => sse.events.find((e) => e.event === 'saved'));
      assert.strictEqual(saved.data.rev, 1);
      const state = sse.events.find((e) => e.event === 'state');
      assert.deepStrictEqual(state.data, { rev: 1, clientId: 'c1' });
    } finally { sse.close(); }
  });

  it('the Table Log is rewritten after a point is marked, and not after a no-op PUT', async () => {
    const vault = copyOf();
    const run = await start(vault);
    await markFirst(run);
    await waitFor(() => /## Points landed\n\n- The Gate: the tracks/.test(logLf(vault)));
    const text = logText(vault);
    assert.match(lf(text), /^---\ntype: session-table-log/);
    assert.match(text, /# Session 02 - The Test - Table Log/);
    assert.deepStrictEqual(kept(vault, run.stateId), [], 'an empty skeleton is not copied aside');
    await wait(150);
    const mtime = fs.statSync(path.join(vault, LOG)).mtimeMs;
    const got = (await req(run.port, 'GET', '/api/state')).json;
    const r = await req(run.port, 'PUT', '/api/state', { body: { stateId: got.stateId, base: got.rev, state: got.state } });
    assert.strictEqual(r.status, 200);
    await wait(150);
    assert.strictEqual(fs.statSync(path.join(vault, LOG)).mtimeMs, mtime);
    assert.strictEqual(logText(vault), text);
    const disk = JSON.parse(fs.readFileSync(path.join(tableDir(vault), `${run.stateId}.json`), 'utf8'));
    assert.ok(disk.recordHash, 'the record hash is on disk');
  });

  it('a vault with CRLF line ends (a Windows checkout or editor) is read, and its Table Log is rewritten in CRLF', async () => {
    const vault = copyOf();
    for (const n of fs.readdirSync(vault, { recursive: true }).map(String)) {
      const f = path.join(vault, n);
      if (/\.(md|ya?ml)$/.test(n) && fs.statSync(f).isFile()) fs.writeFileSync(f, lf(fs.readFileSync(f, 'utf8')).replace(/\n/g, '\r\n'));
    }
    const a = await start(vault);
    const { model } = (await req(a.port, 'GET', '/api/model')).json;
    assert.deepStrictEqual(model.beats[0].points.map((p) => p.text), ['the tracks', 'the bell', 'the bell']);
    await markFirst(a);
    await waitFor(() => /## Points landed\n\n- The Gate: the tracks/.test(logLf(vault)));
    assert.ok(!/[^\r]\n/.test(logText(vault)), 'every line still ends in CRLF');
    assert.deepStrictEqual(kept(vault, a.stateId), [], 'an empty skeleton is not copied aside');
    await a.close();
    const b = await start(vault);
    await markFirst(b, 'missed', 1);
    await waitFor(() => /## Tried and missed\n\n- The Gate: the bell/.test(logLf(vault)));
    assert.ok(!/[^\r]\n/.test(logText(vault)));
    assert.deepStrictEqual(kept(vault, b.stateId), [], 'the sheet knows its own CRLF log after a restart');
  });

  it('no Table Log: state saves, nothing else is written', async () => {
    const vault = copyOf();
    const list = (d) => fs.readdirSync(d, { recursive: true }).map(String).filter((n) => !n.startsWith(`_meta${path.sep}table`)).sort();
    const before = list(vault);
    const run = await start(vault, 'Session 03 - Next');
    const m = (await req(run.port, 'GET', '/api/model')).json;
    assert.strictEqual(m.tableLog, null);
    await act(run, [{ type: 'jot', id: 'c1-1', text: 'The party camps.' }]);
    await waitFor(() => fs.existsSync(path.join(tableDir(vault), `${run.stateId}.json`)));
    await wait(100);
    assert.deepStrictEqual(list(vault), before);
    assert.deepStrictEqual(fs.readdirSync(tableDir(vault)).sort(), [`${run.stateId}.json`, `${run.stateId}.lock`], 'the state and the lock while it runs');
  });

  describe('the Table Log is filed on the first thing that happens at the table (#855)', () => {
    // Stands in for `gma vault-write <vault> table-log-new`: the empty skeleton beside the index, and the link.
    // Made before the server: a start with play already saved files the log while the server is built.
    const filer = (vault, session, { failFirst = false } = {}) => {
      const calls = [];
      const runFileLog = (cmd) => {
        calls.push(cmd);
        if (failFirst && calls.length === 1) return { ok: false, why: 'the vault was busy' };
        const idx = path.join(vault, session.index);
        const stem = path.basename(session.index, '.md');
        const rel = `${path.dirname(session.index)}/${stem} - Table Log.md`;
        fs.writeFileSync(path.join(vault, rel), `---\ntype: session-table-log\nsession: "[[${stem}]]"\n---\n\n# ${stem} - Table Log\n\n## Log\n`);
        fs.writeFileSync(idx, fs.readFileSync(idx, 'utf8').replace(/^type: session$/m, `type: session\ndocuments:\n  table_log: "[[${stem} - Table Log]]"`));
        return { ok: true };
      };
      return { calls, runFileLog };
    };
    const next = (vault) => pickSession(listSessions(vault), 'Session 03 - Next', vault).session;
    const startFiling = async (vault, opts) => {
      const f = filer(vault, next(vault), opts);
      const run = await start(vault, 'Session 03 - Next', { deps: { runFileLog: f.runFileLog } });
      return { run, calls: f.calls };
    };
    const startWith = async (vault, { recordRetryMs = [20], ...opts } = {}) => {
      const session = next(vault);
      const f = filer(vault, session, opts);
      const t = createTableServer({ vaultPath: vault, session, fileLog: ['gma', 'vault-write', 'table-log-new'],
        deps: { delayMs: 20, retryMs: [20], recordRetryMs, runFileLog: f.runFileLog } });
      const port = await listenLocal(t.server, 0);
      const run = { ...t, port, session, stateId: stateIdOf(session) };
      servers.push(run);
      return { run, calls: f.calls };
    };
    const logOf = (vault, run) => path.join(vault, path.dirname(run.session.index), `${path.basename(run.session.index, '.md')} - Table Log.md`);

    it('a look files nothing: no clicks, no Table Log', async () => {
      const vault = copyOf();
      const { run, calls } = await startWith(vault);
      const m = (await req(run.port, 'GET', '/api/model')).json;
      assert.strictEqual(m.tableLog, null);
      assert.strictEqual(m.tableLogOnFirst, true, 'the page says the log comes on the first thing that happens');
      const got = (await req(run.port, 'GET', '/api/state')).json;
      await req(run.port, 'PUT', '/api/state', { body: { stateId: got.stateId, base: got.rev, state: got.state } });
      await wait(150);
      assert.deepStrictEqual(calls, []);
      assert.ok(!fs.existsSync(logOf(vault, run)));
    });

    it('the first log line files it once, with the command gma table gave, and writes the line', async () => {
      const vault = copyOf();
      const { run, calls } = await startWith(vault);
      await act(run, [{ type: 'jot', id: 'c1-1', text: 'The party camps.' }]);
      await waitFor(() => fs.existsSync(logOf(vault, run)) && /The party camps\./.test(fs.readFileSync(logOf(vault, run), 'utf8')));
      assert.deepStrictEqual(calls, [['gma', 'vault-write', 'table-log-new']]);
      await act(run, [{ type: 'jot', id: 'c1-2', text: 'Dawn comes.' }]);
      await waitFor(() => /Dawn comes\./.test(fs.readFileSync(logOf(vault, run), 'utf8')));
      assert.strictEqual(calls.length, 1, 'filed once');
    });

    it('a filing that fails is said and tried again', async () => {
      const vault = copyOf();
      const { run, calls } = await startWith(vault, { failFirst: true });
      await act(run, [{ type: 'jot', id: 'c1-1', text: 'The party camps.' }]);
      await waitFor(() => fs.existsSync(logOf(vault, run)) && /The party camps\./.test(fs.readFileSync(logOf(vault, run), 'utf8')));
      assert.strictEqual(calls.length, 2);
    });

    it('a command that wrote the note and then failed has still filed it: no refused retries', async () => {
      const vault = copyOf();
      const session = next(vault);
      const f = filer(vault, session);
      const t = createTableServer({ vaultPath: vault, session, fileLog: ['gma'],
        deps: { delayMs: 20, retryMs: [20], recordRetryMs: [20], runFileLog: (c) => { f.runFileLog(c); return { ok: false, why: 'timed out' }; } } });
      const port = await listenLocal(t.server, 0);
      const run = { ...t, port, session, stateId: stateIdOf(session) };
      servers.push(run);
      await act(run, [{ type: 'jot', id: 'c1-1', text: 'The party camps.' }]);
      await waitFor(() => fs.existsSync(logOf(vault, run)) && /The party camps\./.test(fs.readFileSync(logOf(vault, run), 'utf8')));
      await wait(120);
      assert.strictEqual(f.calls.length, 1, 'run once, never again');
    });

    it('a start with play already in the state and no log files it at once', async () => {
      const vault = copyOf();
      const { run: first } = await startFiling(vault);
      await act(first, [{ type: 'jot', id: 'c1-1', text: 'The party camps.' }]);
      await waitFor(() => fs.existsSync(path.join(tableDir(vault), `${first.stateId}.json`)));
      await first.close();
      // a retry a minute off: only the filing while the server is built can pass this
      const { run, calls } = await startWith(vault, { recordRetryMs: [60000] });
      await waitFor(() => fs.existsSync(logOf(vault, run)) && /The party camps\./.test(fs.readFileSync(logOf(vault, run), 'utf8')));
      assert.strictEqual(calls.length, 1);
    });

    it('without --file-log nothing is filed, as before', async () => {
      const vault = copyOf();
      const { run, calls } = await startFiling(vault);
      assert.strictEqual((await req(run.port, 'GET', '/api/model')).json.tableLogOnFirst, false);
      await act(run, [{ type: 'jot', id: 'c1-1', text: 'The party camps.' }]);
      await waitFor(() => fs.existsSync(path.join(tableDir(vault), `${run.stateId}.json`)));
      await wait(100);
      assert.deepStrictEqual(calls, []);
      assert.ok(!fs.existsSync(logOf(vault, run)));
    });
  });

  it('a hand-made Table Log of another type is never overwritten', async () => {
    const vault = copyOf();
    const p = path.join(vault, LOG);
    fs.writeFileSync(p, logText(vault).replace('type: session-table-log', 'type: session-notes').replace('## Log', '## Log\n\n- my own notes'));
    const before = logText(vault);
    const run = await start(vault);
    await markFirst(run);
    await waitFor(() => fs.existsSync(path.join(tableDir(vault), `${run.stateId}.json`)));
    await wait(100);
    assert.strictEqual(logText(vault), before);
    assert.deepStrictEqual(kept(vault, run.stateId), []);
  });

  describe('a Table Log the sheet did not write is copied aside first', () => {
    async function expectKept(vault, run, oldText, sse, mark = 'landed', n = 0) {
      await markFirst(run, mark, n);
      const names = await waitFor(() => { const k = kept(vault, run.stateId); return k.length ? k : null; });
      assert.strictEqual(names.length, 1);
      assert.ok(!fs.readdirSync(tableDir(vault)).some((n) => n.endsWith('.md')), 'the kept copy is not a note a vault scan reads (PR review L3)');
      assert.strictEqual(fs.readFileSync(path.join(tableDir(vault), names[0]), 'utf8'), oldText);
      await waitFor(() => (mark === 'landed' ? /## Points landed\n\n- The Gate: the tracks/ : /## Tried and missed\n\n- The Gate: the bell/).test(logLf(vault)));
      const ev = await waitFor(() => sse.events.find((e) => e.event === 'record-kept'));
      assert.strictEqual(ev.data.path, `_meta/table/${names[0]}`);
    }

    it('a hand-written Table Log is copied aside before the first rewrite', async () => {
      const vault = copyOf();
      withHandLog(vault);
      const old = logText(vault);
      const run = await start(vault);
      const sse = listen(run.port);
      try { await expectKept(vault, run, old, sse); } finally { sse.close(); }
    });

    it('an unreadable state over a log with content', async () => {
      const vault = copyOf();
      const a = await start(vault);
      await markFirst(a, 'landed', 0);
      await waitFor(() => /Points landed/.test(logLf(vault)));
      await a.close();
      fs.writeFileSync(path.join(tableDir(vault), `${a.stateId}.json`), '{ not json');
      const old = logText(vault);
      const run = await start(vault);
      const sse = listen(run.port);
      try {
        const m = (await req(run.port, 'GET', '/api/model')).json;
        assert.ok(m.notices.some((n) => n.kind === 'state-broken'), JSON.stringify(m.notices));
        assert.ok(fs.readdirSync(tableDir(vault)).some((n) => n.startsWith(`${a.stateId}.broken-`)));
        await expectKept(vault, run, old, sse, 'missed', 1);
      } finally { sse.close(); }
    });

    it('a fresh state id (renamed index) over a log with content', async () => {
      const vault = copyOf();
      const a = await start(vault);
      await markFirst(a, 'landed', 0);
      await waitFor(() => /Points landed/.test(logLf(vault)));
      await a.close();
      const dir = path.join(vault, S2);
      fs.renameSync(path.join(dir, 'Session 02 - The Test.md'), path.join(dir, 'Session 02 - The Trial.md'));
      for (const n of ['Session 02 - The Test - Plan.md', 'Session 02 - The Test - Table Log.md']) {
        const f = path.join(dir, n);
        fs.writeFileSync(f, fs.readFileSync(f, 'utf8').replace('[[Session 02 - The Test]]', '[[Session 02 - The Trial]]'));
      }
      const old = logText(vault);
      const run = await start(vault, 'Session 02 - The Trial');
      assert.notStrictEqual(run.stateId, a.stateId);
      const sse = listen(run.port);
      try { await expectKept(vault, run, old, sse, 'missed', 1); } finally { sse.close(); }
    });

    it('a log edited by hand mid-session', async () => {
      const vault = copyOf();
      const run = await start(vault);
      const sse = listen(run.port);
      try {
        await markFirst(run, 'landed', 0);
        await waitFor(() => /Points landed/.test(logLf(vault)));
        await wait(100);
        assert.deepStrictEqual(kept(vault, run.stateId), []);
        withHandLog(vault, '- 21:00 Typed in by hand mid-session.');
        const old = logText(vault);
        await markFirst(run, 'missed', 1);
        const names = await waitFor(() => { const k = kept(vault, run.stateId); return k.length ? k : null; });
        assert.strictEqual(fs.readFileSync(path.join(tableDir(vault), names[0]), 'utf8'), old);
        await waitFor(() => /## Tried and missed/.test(logLf(vault)) && /Tried and missed\n\n- /.test(logLf(vault)));
        await waitFor(() => sse.events.find((e) => e.event === 'record-kept'));
      } finally { sse.close(); }
    });
  });

  it('a restart with nothing changed writes nothing', async () => {
    const vault = copyOf();
    const a = await start(vault);
    await markFirst(a);
    await waitFor(() => /Points landed/.test(logLf(vault)));
    await wait(150);
    await a.close();
    const stateFile = path.join(tableDir(vault), `${a.stateId}.json`);
    const t = [fs.statSync(path.join(vault, LOG)).mtimeMs, fs.statSync(stateFile).mtimeMs];
    const texts = [logText(vault), fs.readFileSync(stateFile, 'utf8')];
    const b = await start(vault);
    await req(b.port, 'GET', '/api/model');
    await req(b.port, 'GET', '/api/state');
    await wait(150);
    await b.close();
    assert.deepStrictEqual([fs.statSync(path.join(vault, LOG)).mtimeMs, fs.statSync(stateFile).mtimeMs], t);
    assert.deepStrictEqual([logText(vault), fs.readFileSync(stateFile, 'utf8')], texts);
    assert.deepStrictEqual(kept(vault, a.stateId), []);
  });

  it('leftover record temp files are removed at start', async () => {
    const vault = copyOf();
    const leftover = path.join(vault, `${LOG}.tmp-4242`);
    fs.writeFileSync(leftover, 'half a log');
    await start(vault);
    assert.ok(!fs.existsSync(leftover));
  });

  it('/api/model on a 500-person generated vault answers within 3 s', async () => {
    const vault = copyOf();
    const dir = path.join(vault, 'Characters', 'Generated');
    fs.mkdirSync(dir, { recursive: true });
    for (let i = 0; i < 500; i++) {
      fs.writeFileSync(path.join(dir, `Person ${i}.md`), [
        '---', `name: Person ${i}`, `type: ${i % 2 ? 'creature' : 'npc'}`, `aliases: [P${i}]`, '---', '', '## Overview', '', `Someone who knows [[Person ${(i + 1) % 500}]].`, '',
        '<!-- gm-only -->', '', '## GM Notes', '', '### Stats', '', `AC 12, Hit Points ${10 + (i % 30)}, Initiative +1`, '',
        '### Playing Them', '', '- **Speech:** low', '', '### Wants', '', 'To be left alone.', '', '<!-- /gm-only -->', '',
      ].join('\n'));
    }
    const run = await start(vault);
    const t0 = Date.now();
    const r = await req(run.port, 'GET', '/api/model');
    const ms = Date.now() - t0;
    assert.strictEqual(r.status, 200);
    assert.ok(r.json.model.cast.length >= 500);
    assert.ok(ms < 3000, `${ms} ms`);
  });

  it("the benchmark vault's old Plan serves a model with no beats", async () => {
    const run = await start(copyOf(BENCHMARK), 'Session 03 - The Inner Sanctum');
    const r = await req(run.port, 'GET', '/api/model');
    assert.strictEqual(r.status, 200);
    assert.deepStrictEqual(r.json.model.beats, []);
    assert.ok(r.json.model.prep.length > 0);
    assert.ok(r.json.model.prep.every((p) => typeof p.mdHtml === 'string'));
  });

  it('a vault with no settings file serves', async () => {
    const vault = copyOf();
    fs.rmSync(path.join(vault, '_meta', 'vault-config.yaml'));
    const run = await start(vault);
    const r = await req(run.port, 'GET', '/api/model');
    assert.strictEqual(r.status, 200);
    assert.strictEqual(r.json.model.campaign, path.basename(vault));
    assert.strictEqual(r.json.model.system, null);
  });

  it('no outside address in web/', () => {
    const files = fs.readdirSync(WEB, { recursive: true }).map(String).filter((n) => fs.statSync(path.join(WEB, n)).isFile());
    assert.ok(files.includes('stage.html'));
    for (const n of files) {
      assert.doesNotMatch(fs.readFileSync(path.join(WEB, n), 'utf8'), /https?:\/\//i, n);
    }
  });
});

describe('run sheet server: the third review', () => {
  const T = 'Session 02 - The Test';
  const stateFileOf = (vault, run) => path.join(tableDir(vault), `${run.stateId}.json`);
  const readState = (vault, run) => JSON.parse(fs.readFileSync(stateFileOf(vault, run), 'utf8'));
  const logHash = (vault) => bodyHash(recordBodyOf(logText(vault)));
  // What a kill -9 leaves besides the files: a lock whose process is gone.
  const staleLock = (vault, run) => fs.writeFileSync(path.join(tableDir(vault), `${run.stateId}.lock`), JSON.stringify({ pid: 999999, port: 1 }));
  const gone = {}; // the store takes over a lock with a port: the CLI asks the port first

  it('Ctrl+C a moment after the last click: the restart copies nothing aside (H1)', async () => {
    const vault = copyOf();
    const a = await start(vault, T, { deps: { delayMs: 1000 } });
    await markFirst(a, 'landed', 0);
    await wait(200);
    await a.close();
    assert.match(logLf(vault), /## Points landed\n\n- The Gate: the tracks/);
    assert.strictEqual(readState(vault, a).recordHash, logHash(vault), 'the record hash reached disk');
    assert.ok(!fs.existsSync(path.join(tableDir(vault), `${a.stateId}.lock`)), 'a clean close removes the lock');
    const b = await start(vault, T, { deps: { delayMs: 1000 } });
    const sse = listen(b.port);
    try {
      await markFirst(b, 'missed', 1);
      await b.close();
      assert.deepStrictEqual(kept(vault, a.stateId), []);
      assert.ok(!sse.events.some((e) => e.event === 'record-kept'));
      assert.match(logLf(vault), /## Tried and missed\n\n- The Gate: the bell/);
    } finally { sse.close(); }
  });

  it('a close that cannot save rejects, and keeps the lock', async () => {
    const vault = copyOf();
    let stuck = false;
    const flaky = { ...fs, renameSync: (x, y) => { if (stuck && y.endsWith('.json')) { const e = new Error('EPERM: operation not permitted'); e.code = 'EPERM'; throw e; } return fs.renameSync(x, y); } };
    const a = await start(vault, T, { deps: { fs: flaky, delayMs: 1000, retryMs: [10000], log: () => {} } });
    await markFirst(a);
    stuck = true;
    await assert.rejects(a.close(), /operation not permitted/);
    assert.ok(fs.existsSync(path.join(tableDir(vault), `${a.stateId}.lock`)));
    assert.strictEqual(a.server.listening, false, 'the server still stops');
    servers.splice(servers.indexOf(a), 1);
  });

  describe('the kill -9 windows, reconciled at start (M1)', () => {
    it('the log was written, its recordHash was not: the log is adopted, nothing copied', async () => {
      const vault = copyOf();
      const a = await start(vault, T);
      await markFirst(a, 'landed', 0);
      await waitFor(() => /Points landed\n\n- /.test(logLf(vault)));
      await wait(100);
      await a.close();
      const st = readState(vault, a);
      st.recordHash = 'the hash before the last write';
      fs.writeFileSync(stateFileOf(vault, a), JSON.stringify(st));
      staleLock(vault, a);
      const before = [logText(vault), fs.statSync(path.join(vault, LOG)).mtimeMs];
      const b = await start(vault, T, { deps: gone });
      await waitFor(() => readState(vault, b).recordHash === logHash(vault));
      assert.deepStrictEqual([logText(vault), fs.statSync(path.join(vault, LOG)).mtimeMs], before, 'the log is not rewritten');
      await markFirst(b, 'missed', 1);
      await waitFor(() => /Tried and missed\n\n- /.test(logLf(vault)));
      await wait(50);
      assert.deepStrictEqual(kept(vault, a.stateId), []);
    });

    it('the state was written, the log was not: the log is brought up to date at start', async () => {
      const vault = copyOf();
      const a = await start(vault, T);
      await markFirst(a, 'landed', 0);
      await waitFor(() => /Points landed\n\n- /.test(logLf(vault)));
      await wait(100);
      const log0 = logText(vault);
      const hash0 = readState(vault, a).recordHash;
      assert.strictEqual(hash0, logHash(vault));
      await markFirst(a, 'missed', 1);
      await waitFor(() => /Tried and missed\n\n- /.test(logLf(vault)));
      await wait(100);
      await a.close();
      // The state at S1 with S0's recordHash, the log at S0.
      fs.writeFileSync(path.join(vault, LOG), log0);
      const st = readState(vault, a);
      st.recordHash = hash0;
      fs.writeFileSync(stateFileOf(vault, a), JSON.stringify(st));
      staleLock(vault, a);
      const b = await start(vault, T, { deps: gone });
      assert.match(logLf(vault), /## Tried and missed\n\n- The Gate: the bell/, 'rewritten before the first click');
      await waitFor(() => readState(vault, b).recordHash === logHash(vault));
      assert.deepStrictEqual(kept(vault, a.stateId), []);
    });

    it("a first log write that failed before a stop leaves the skeleton: it is brought up to date at start", async () => {
      const vault = copyOf();
      const skeleton = logText(vault);
      const a = await start(vault, T);
      await markFirst(a, 'landed', 0);
      await waitFor(() => /Points landed\n\n- /.test(logLf(vault)));
      await wait(100);
      await a.close();
      fs.writeFileSync(path.join(vault, LOG), skeleton);
      const st = readState(vault, a);
      st.recordHash = null;
      fs.writeFileSync(stateFileOf(vault, a), JSON.stringify(st));
      const b = await start(vault, T);
      assert.match(logLf(vault), /## Points landed\n\n- The Gate: the tracks/, 'rewritten before the first click');
      assert.deepStrictEqual(kept(vault, a.stateId), [], 'the skeleton held nothing to keep');
      await b.close();
    });

    it('a log edited by hand while the sheet was off is left alone until the next change', async () => {
      const vault = copyOf();
      const a = await start(vault, T);
      await markFirst(a, 'landed', 0);
      await waitFor(() => /Points landed\n\n- /.test(logLf(vault)));
      await wait(100);
      await a.close();
      withHandLog(vault);
      const before = logText(vault);
      const b = await start(vault, T);
      await wait(100);
      assert.strictEqual(logText(vault), before);
      assert.deepStrictEqual(kept(vault, a.stateId), []);
      await b.close();
    });
  });

  describe('save and record status (M2)', () => {
    const helloOf = async (port) => {
      const sse = listen(port);
      try { return (await waitFor(() => sse.events.find((e) => e.event === 'hello'))).data; } finally { sse.close(); }
    };

    it('a record that fails is said once, retried quietly, and given to a page that connects later', async () => {
      const vault = copyOf();
      let failing = true;
      const lines = [];
      const flaky = {
        ...fs,
        renameSync: (x, y) => {
          if (failing && y.endsWith('Table Log.md')) { const e = new Error('EBUSY: resource busy or locked, rename'); e.code = 'EBUSY'; throw e; }
          return fs.renameSync(x, y);
        },
      };
      const run = await start(vault, T, { deps: { fs: flaky, recordRetryMs: [30], log: (l) => lines.push(l) } });
      const sse = listen(run.port);
      try {
        await waitFor(() => sse.events.find((e) => e.event === 'hello'));
        // Changed on purpose (Task 11b, F3): the status also says whether a filing is running
        assert.deepStrictEqual(sse.events[0].data.status, { saving: 'ok', saveError: null, record: 'ok', recordError: null, players: 'ok', playersError: null, filing: false });
        await markFirst(run, 'landed', 0);
        await waitFor(() => sse.events.find((e) => e.event === 'record-failed'));
        await wait(200);
        await markFirst(run, 'missed', 1);
        await wait(100);
        assert.strictEqual(sse.events.filter((e) => e.event === 'record-failed').length, 1, 'said once');
        assert.strictEqual(lines.filter((l) => /could not be written/.test(l)).length, 1, 'one terminal line');
        const late = await helloOf(run.port);
        assert.strictEqual(late.status.record, 'failing');
        assert.match(late.status.recordError, /EBUSY/);
        const m = (await req(run.port, 'GET', '/api/model')).json;
        assert.ok(m.notices.some((n) => n.kind === 'record-failing' && /EBUSY/.test(n.error)), JSON.stringify(m.notices));
        failing = false;
        await waitFor(() => sse.events.find((e) => e.event === 'record-ok'));
        assert.match(logLf(vault), /## Tried and missed\n\n- The Gate: the bell/);
        assert.strictEqual((await helloOf(run.port)).status.record, 'ok');
        assert.ok(!(await req(run.port, 'GET', '/api/model')).json.notices.some((n) => n.kind === 'record-failing'));
        assert.ok(lines.some((l) => /written again/.test(l)));
        assert.deepStrictEqual(kept(vault, run.stateId), []);
      } finally { sse.close(); }
    });

    it('a record retry renders the state on disk, never a newer one still waiting to be written', async () => {
      const vault = copyOf();
      let failing = true;
      const flaky = { ...fs, renameSync: (x, y) => { if (failing && y.endsWith('Table Log.md')) { const e = new Error('EBUSY: busy'); e.code = 'EBUSY'; throw e; } return fs.renameSync(x, y); } };
      const run = await start(vault, T, { deps: { fs: flaky, delayMs: 400, recordRetryMs: [30], log: () => {} } });
      const sse = listen(run.port);
      try {
        await markFirst(run, 'landed', 0);
        await waitFor(() => sse.events.find((e) => e.event === 'record-failed'));
        await markFirst(run, 'missed', 1); // rev 2: in memory, written 400 ms from now
        failing = false;
        await waitFor(() => sse.events.find((e) => e.event === 'record-ok'));
        const now = logLf(vault);
        assert.match(now, /## Points landed\n\n- The Gate: the tracks/);
        assert.doesNotMatch(now, /## Tried and missed\n\n- /, 'the log is not ahead of the saved state');
      } finally { sse.close(); }
    });

    it('a stop with a record write waiting on its retry gives it a last try', async () => {
      const vault = copyOf();
      let failing = true;
      const flaky = { ...fs, renameSync: (x, y) => { if (failing && y.endsWith('Table Log.md')) { const e = new Error('EBUSY: busy'); e.code = 'EBUSY'; throw e; } return fs.renameSync(x, y); } };
      const run = await start(vault, T, { deps: { fs: flaky, recordRetryMs: [60000], log: () => {} } });
      const sse = listen(run.port);
      try {
        await markFirst(run, 'landed', 0);
        await waitFor(() => sse.events.find((e) => e.event === 'record-failed'));
      } finally { sse.close(); }
      failing = false;
      await run.close();
      assert.match(logLf(vault), /## Points landed\n\n- The Gate: the tracks/);
    });

    it('a Table Log turned into another type mid-session is said once, not on every write', async () => {
      const vault = copyOf();
      const run = await start(vault, T, { deps: { log: () => {} } });
      const sse = listen(run.port);
      try {
        await markFirst(run, 'landed', 0);
        await waitFor(() => /Points landed\n\n- /.test(logLf(vault)));
        // The index the server holds still names the note; no /api/model call refreshes it below.
        fs.writeFileSync(path.join(vault, LOG), logText(vault).replace('type: session-table-log', 'type: session-notes'));
        const before = logText(vault);
        await act(run, [{ type: 'jot', id: 'c1-j1', text: 'one', beat: null }]);
        await waitFor(() => sse.events.find((e) => e.event === 'record-failed'));
        await act(run, [{ type: 'jot', id: 'c1-j2', text: 'two', beat: null }]);
        await wait(150);
        assert.strictEqual(sse.events.filter((e) => e.event === 'record-failed').length, 1);
        assert.strictEqual((await helloOf(run.port)).status.record, 'failing');
        assert.strictEqual(logText(vault), before, 'never written');
      } finally { sse.close(); }
    });

    it('a state that cannot be saved shows on a page that connects later, until it saves', async () => {
      const vault = copyOf();
      let stuck = true;
      const flaky = { ...fs, renameSync: (x, y) => { if (stuck && y.endsWith('.json')) { const e = new Error('EPERM: operation not permitted'); e.code = 'EPERM'; throw e; } return fs.renameSync(x, y); } };
      const lines = [];
      const run = await start(vault, T, { deps: { fs: flaky, retryMs: [30], log: (l) => lines.push(l) } });
      await markFirst(run);
      await waitFor(() => lines.some((l) => /could not be saved/.test(l)));
      const late = await helloOf(run.port);
      assert.strictEqual(late.status.saving, 'failing');
      assert.match(late.status.saveError, /EPERM/);
      assert.ok((await req(run.port, 'GET', '/api/model')).json.notices.some((n) => n.kind === 'save-failing'));
      await wait(150);
      assert.strictEqual(lines.filter((l) => /could not be saved/.test(l)).length, 1, 'one terminal line');
      stuck = false;
      await waitFor(() => lines.some((l) => /saved again/.test(l)));
      assert.strictEqual((await helloOf(run.port)).status.saving, 'ok');
    });
  });

  describe('a state file that is not a whole state (M3)', () => {
    for (const [name, make] of [
      ['{ rev, stateId } alone', (id) => ({ rev: 3, stateId: id })],
      ['one missing visited', (id) => { const s = RS.emptyState({ stateId: id }); delete s.visited; delete s.end.where; return { ...s, rev: 2 }; }],
      ['an empty object', () => ({})],
    ]) {
      it(`${name} serves, and writes a record`, async () => {
        const vault = copyOf();
        const id = stateIdOf(pickSession(listSessions(vault), T, vault).session);
        fs.mkdirSync(tableDir(vault), { recursive: true });
        fs.writeFileSync(path.join(tableDir(vault), `${id}.json`), JSON.stringify(make(id)));
        const run = await start(vault, T);
        assert.strictEqual((await req(run.port, 'GET', '/api/model')).status, 200);
        const st = (await req(run.port, 'GET', '/api/state')).json.state;
        for (const k of Object.keys(RS.emptyState({}))) assert.ok(k in st, k);
        assert.strictEqual((await markFirst(run)).status, 200);
        await waitFor(() => /## Points landed\n\n- The Gate: the tracks/.test(logLf(vault)));
        assert.strictEqual(run.store.broken, null);
      });
    }

    it('a key of the wrong type moves the file aside as broken; a PUT of one is refused', async () => {
      const vault = copyOf();
      const id = stateIdOf(pickSession(listSessions(vault), T, vault).session);
      fs.mkdirSync(tableDir(vault), { recursive: true });
      fs.writeFileSync(path.join(tableDir(vault), `${id}.json`), JSON.stringify({ ...RS.emptyState({ stateId: id }), positions: [] }));
      const run = await start(vault, T, { deps: { log: () => {} } });
      const m = (await req(run.port, 'GET', '/api/model')).json;
      assert.ok(m.notices.some((n) => n.kind === 'state-broken'), JSON.stringify(m.notices));
      assert.ok(fs.readdirSync(tableDir(vault)).some((n) => n.startsWith(`${id}.broken-`)));
      const got = (await req(run.port, 'GET', '/api/state')).json;
      const r = await req(run.port, 'PUT', '/api/state', { body: { stateId: got.stateId, base: got.rev, state: { ...got.state, jots: {} } } });
      assert.strictEqual(r.status, 400);
      assert.match(r.json.error, /jots/);
      assert.strictEqual((await req(run.port, 'GET', '/api/state')).json.rev, got.rev);
    });
  });

  it('another site cannot frame the page or fire requests at it; a link to the page still opens (L1)', async () => {
    const vault = copyOf();
    fs.mkdirSync(path.join(vault, 'Pictures'), { recursive: true });
    fs.writeFileSync(path.join(vault, 'Pictures', 'rook.png'), Buffer.from([0x89, 0x50, 0x4e, 0x47]));
    const run = await start(vault, T);
    const sf = (site, mode, dest) => ({ 'Sec-Fetch-Site': site, 'Sec-Fetch-Mode': mode, 'Sec-Fetch-Dest': dest });
    const refused = [
      ['/', sf('cross-site', 'navigate', 'iframe')],
      ['/', sf('same-site', 'navigate', 'iframe')],
      ['/api/model', sf('cross-site', 'no-cors', 'image')],
      ['/api/model', sf('same-site', 'cors', 'empty')],
      ['/api/state', sf('cross-site', 'navigate', 'document')],
      ['/vault/Pictures/rook.png', sf('cross-site', 'no-cors', 'image')],
      ['/web/stage-main.js', sf('same-site', 'no-cors', 'script')],
    ];
    for (const [u, h] of refused) assert.strictEqual((await req(run.port, 'GET', u, { headers: h })).status, 403, `${u} ${JSON.stringify(h)}`);
    assert.strictEqual((await req(run.port, 'GET', '/', { headers: sf('cross-site', 'navigate', 'document') })).status, 200, 'a link to the page');
    assert.strictEqual((await req(run.port, 'GET', '/stage', { headers: sf('same-site', 'navigate', 'document') })).status, 200, 'a link to the Stage');
    assert.strictEqual((await req(run.port, 'GET', '/stage', { headers: sf('cross-site', 'cors', 'empty') })).status, 403, 'a fetch of the Stage');
    assert.strictEqual((await req(run.port, 'GET', '/', { headers: sf('none', 'navigate', 'document') })).status, 200, 'typed in');
    assert.strictEqual((await req(run.port, 'GET', '/api/model', { headers: sf('same-origin', 'cors', 'empty') })).status, 200);
    const pic = await req(run.port, 'GET', '/vault/Pictures/rook.png', { headers: sf('same-origin', 'no-cors', 'image') });
    assert.strictEqual(pic.status, 200);
    assert.strictEqual(pic.headers['cross-origin-resource-policy'], 'same-origin');
    const put = await req(run.port, 'PUT', '/api/state', { headers: sf('same-site', 'cors', 'empty'), body: { stateId: run.stateId, base: 0, state: {} } });
    assert.strictEqual(put.status, 403);
  });
});

describe('run sheet server: rolls and actions', () => {
  const post = (run, url, body, extra = {}) => req(run.port, 'POST', url, { body, ...extra });
  const jot = (id, text = 'A jot.', extra = {}) => ({ type: 'jot', id, text, ...extra });
  const stateOf = async (run) => (await req(run.port, 'GET', '/api/state')).json;

  it('roll answers numbers and changes no state', async () => {
    const run = await start(copyOf());
    const before = await stateOf(run);
    const r = await post(run, '/api/roll', { rolls: [{ sides: 20, mod: 5 }, { sides: 6 }] });
    assert.strictEqual(r.status, 200);
    assert.strictEqual(r.json.results.length, 2);
    assert.ok(r.json.results[0].die >= 1 && r.json.results[0].die <= 20);
    assert.strictEqual(r.json.results[0].total, r.json.results[0].die + 5);
    assert.strictEqual(r.json.results[1].mod, 0);
    assert.strictEqual((await stateOf(run)).rev, before.rev);
  });

  it('roll answers every kind and refuses a bad item with the four kinds named', async () => {
    const run = await start(copyOf());
    const r = await post(run, '/api/roll', { rolls: [{ sides: 6 }, { against: 12 }, { damage: '2d+1', type: 'imp' }, { d100: { target: 50, difficulty: 'hard' } }] });
    assert.strictEqual(r.status, 200);
    const [a, b, c, d] = r.json.results;
    assert.ok(a.die >= 1 && b.dice.length === 3 && b.margin === 12 - b.total);
    // 2d+1 is 3 at the least (two 1s): `>= 4` failed one run in 36
    assert.ok(c.dice.length === 2 && c.type === 'imp' && c.total >= 3 && c.total === c.dice.reduce((x, y) => x + y, 0) + 1, JSON.stringify(c));
    assert.ok(d.needed === 25 && d.asked.bonus === 0);
    const bad = await post(run, '/api/roll', { rolls: [{ sides: 6 }, { foo: 1 }] });
    assert.strictEqual(bad.status, 400);
    assert.match(bad.json.error, /against.*d100.*damage/);
    assert.strictEqual((await post(run, '/api/roll', { rolls: [{ damage: '2d6x' }] })).status, 400);
    const core = await post(run, '/api/roll', { rolls: [{ damage: 'd6+2', type: 'cr' }, { damage: '2d6-1d4' }, { damage: 'd%' }] });
    assert.strictEqual(core.status, 200);
    assert.ok(core.json.results[0].dice.length === 1 && core.json.results[0].total >= 3 && core.json.results[0].total <= 8);
    assert.strictEqual(core.json.results[1].dice.length, 3);
    assert.match((await post(run, '/api/roll', { rolls: [{ damage: 'd' }] })).json.error, /d% or GURPS's 2d\+1/);
    assert.strictEqual((await post(run, '/api/roll', { rolls: [{ against: 100 }] })).status, 400);
  });

  it('roll refuses 65 rolls, a d7, a foreign Origin', async () => {
    const run = await start(copyOf());
    assert.strictEqual((await post(run, '/api/roll', { rolls: Array.from({ length: 65 }, () => ({ sides: 4 })) })).status, 400);
    assert.strictEqual((await post(run, '/api/roll', { rolls: Array.from({ length: 64 }, () => ({ sides: 4 })) })).status, 200);
    assert.strictEqual((await post(run, '/api/roll', { rolls: [{ sides: 7 }] })).status, 400);
    assert.strictEqual((await post(run, '/api/roll', { rolls: [{ sides: 20, mod: 100 }] })).status, 400);
    assert.strictEqual((await post(run, '/api/roll', { rolls: 'x' })).status, 400);
    assert.strictEqual((await post(run, '/api/roll', {})).status, 400);
    assert.strictEqual((await req(run.port, 'POST', '/api/roll', { headers: { 'Content-Type': 'text/plain' }, body: '{}' })).status, 415);
    assert.strictEqual((await req(run.port, 'POST', '/api/roll', { body: '{"rolls": ' })).status, 400);
    assert.strictEqual((await post(run, '/api/roll', { rolls: [{ sides: 20 }] }, { headers: { Origin: 'http://evil.example' } })).status, 403);
    assert.strictEqual((await post(run, '/api/roll', { rolls: [{ sides: 20 }] }, { headers: { 'Sec-Fetch-Site': 'cross-site' } })).status, 403);
    assert.strictEqual((await req(run.port, 'GET', '/api/roll')).status, 405);
  });

  it('roll is too big at 2 MB', async () => {
    const run = await start(copyOf());
    const r = await post(run, '/api/roll', { rolls: [], pad: 'x'.repeat(2 * 1024 * 1024 + 10) });
    assert.strictEqual(r.status, 413);
  });

  it('no dice code in web/', () => {
    const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]));
    const files = walk(WEB).filter((f) => /\.(js|html|mjs)$/.test(f));
    assert.ok(files.length);
    for (const f of files) {
      const text = fs.readFileSync(f, 'utf8');
      for (const bad of ['Math.random', 'getRandomValues', 'randomInt']) assert.ok(!text.includes(bad), `${f} has ${bad}`);
    }
  });

  it('actions are reduced on the server', async () => {
    const run = await start(copyOf());
    const l = listen(run.port);
    const { model } = (await req(run.port, 'GET', '/api/model')).json;
    const b = model.beats[0];
    const p = b.points[0];
    const r = await post(run, '/api/actions', {
      stateId: run.stateId, base: 0, clientId: 'c9',
      actions: [{ type: 'mark', id: 'c9-1', point: p.key, mark: 'landed', beat: b.key, beatTitle: b.title, text: p.text }],
    });
    assert.strictEqual(r.status, 200);
    assert.strictEqual(r.json.rev, 1);
    assert.deepStrictEqual(r.json.rejected, []);
    assert.strictEqual(r.json.state.points[p.key].mark, 'landed');
    assert.ok(!Number.isNaN(Date.parse(r.json.state.points[p.key].at)), 'a server time');
    assert.ok(Date.now() - Date.parse(r.json.state.points[p.key].at) < 5000);
    assert.strictEqual((await stateOf(run)).rev, 1);
    await waitFor(() => l.events.some((e) => e.event === 'state' && e.data.clientId === 'c9' && e.data.rev === 1));
    l.close();
  });

  it('actions: a repeat lands once', async () => {
    const run = await start(copyOf());
    const body = { stateId: run.stateId, base: 0, actions: [jot('c1-j1', 'Once.')] };
    const a = await post(run, '/api/actions', body);
    const b = await post(run, '/api/actions', body);
    assert.strictEqual(a.status, 200);
    assert.strictEqual(b.status, 200);
    const s = (await stateOf(run)).state;
    assert.strictEqual(s.jots.filter((j) => j.text === 'Once.').length, 1);
    assert.strictEqual(b.json.rev, a.json.rev, 'nothing changed, no new rev');
  });

  it('actions from a page on another server (one before a restart) get 409 stale and change nothing; on this one they land', async () => {
    const run = await start(copyOf());
    const old = await post(run, '/api/actions', { stateId: run.stateId, serverId: 'the-run-before', base: 0, actions: [jot('r-1', 'Too soon.')] });
    assert.strictEqual(old.status, 409);
    assert.strictEqual(old.json.reason, 'stale');
    assert.strictEqual(old.json.serverId, run.serverId);
    assert.strictEqual((await stateOf(run)).state.jots.length, 0);
    const ok = await post(run, '/api/actions', { stateId: run.stateId, serverId: run.serverId, base: 0, actions: [jot('r-1', 'Too soon.')] });
    assert.strictEqual(ok.status, 200);
    assert.strictEqual(ok.json.serverId, run.serverId);
    assert.deepStrictEqual((await stateOf(run)).state.jots.map((j) => j.text), ['Too soon.']);
  });

  it('actions from another session get 409', async () => {
    const run = await start(copyOf());
    const r = await post(run, '/api/actions', { stateId: 'chapter-2--session-01-snowmelt', base: 0, actions: [jot('x-1')] });
    assert.strictEqual(r.status, 409);
    assert.strictEqual(r.json.reason, 'session');
    assert.strictEqual(r.json.stateId, run.stateId);
    assert.strictEqual(r.json.label, 'Session 2');
    assert.strictEqual(r.json.rev, 0);
    const s = await stateOf(run);
    assert.strictEqual(s.rev, 0);
    assert.strictEqual(s.state.jots.length, 0);
  });

  it('actions on an old base still apply', async () => {
    const run = await start(copyOf());
    for (let i = 1; i <= 3; i++) assert.strictEqual((await post(run, '/api/actions', { stateId: run.stateId, base: i - 1, actions: [jot(`a-${i}`, `J${i}`)] })).status, 200);
    const r = await post(run, '/api/actions', { stateId: run.stateId, base: 0, actions: [jot('old-1', 'Old base')] });
    assert.strictEqual(r.status, 200);
    assert.strictEqual(r.json.rev, 4);
    assert.ok((await stateOf(run)).state.jots.some((j) => j.text === 'Old base'));
  });

  it('bad bodies get 400, 413, 415', async () => {
    const run = await start(copyOf());
    assert.strictEqual((await post(run, '/api/actions', { stateId: run.stateId, base: 0 })).status, 400);
    assert.strictEqual((await post(run, '/api/actions', { stateId: run.stateId, base: 0, actions: {} })).status, 400);
    assert.strictEqual((await post(run, '/api/actions', { stateId: run.stateId, base: 0, actions: Array.from({ length: 201 }, (_, i) => jot(`n-${i}`)) })).status, 400);
    assert.strictEqual((await post(run, '/api/actions', { stateId: run.stateId, base: 0, actions: Array.from({ length: 200 }, (_, i) => jot(`m-${i}`)) })).status, 200);
    assert.strictEqual((await req(run.port, 'POST', '/api/actions', { body: '{"actions": ' })).status, 400);
    assert.strictEqual((await req(run.port, 'POST', '/api/actions', { headers: { 'Content-Type': 'text/plain' }, body: '{}' })).status, 415);
    assert.strictEqual((await post(run, '/api/actions', { stateId: run.stateId, base: 0, actions: [], pad: 'x'.repeat(2 * 1024 * 1024 + 10) })).status, 413);
    assert.strictEqual((await post(run, '/api/actions', { stateId: run.stateId, base: 0, actions: [jot('o-1')] }, { headers: { Origin: 'http://evil.example' } })).status, 403);
    assert.strictEqual((await post(run, '/api/actions', { stateId: run.stateId, base: 0, actions: [jot('o-2')] }, { headers: { 'Sec-Fetch-Site': 'same-site' } })).status, 403);
  });

  it('an unknown action type is ignored and changes nothing', async () => {
    const run = await start(copyOf());
    const r = await post(run, '/api/actions', { stateId: run.stateId, base: 0, actions: [{ type: 'nope', id: 'z-1' }, null, 5] });
    assert.strictEqual(r.status, 200);
    assert.strictEqual(r.json.rev, 0, 'nothing changed');
    assert.deepStrictEqual(r.json.rejected, []);
  });

  it('an action that throws is skipped and named; the ones after it land', async () => {
    const real = RS.reduce;
    const run = await start(copyOf(), 'Session 02 - The Test', {
      deps: { reduce: (s, a, at) => { if (a.type === 'boom') throw new Error('it broke'); return real(s, a, at); }, log: () => {} },
    });
    const r = await post(run, '/api/actions', { stateId: run.stateId, base: 0, actions: [jot('k-1', 'Before'), { type: 'boom', id: 'k-2' }, jot('k-3', 'After')] });
    assert.strictEqual(r.status, 200);
    assert.deepStrictEqual(r.json.rejected, [{ id: 'k-2', type: 'boom', error: 'it broke' }]);
    assert.deepStrictEqual(r.json.state.jots.map((j) => j.text), ['Before', 'After']);
    assert.strictEqual(r.json.rev, 1, 'one bump for the whole post');
  });

  it("an action's own time is kept; a future one gets the server's", async () => {
    const run = await start(copyOf());
    const past = new Date(Date.now() - 600 * 1000).toISOString();
    const future = new Date(Date.now() + 3600 * 1000).toISOString();
    const r = await post(run, '/api/actions', {
      stateId: run.stateId, base: 0,
      actions: [jot('t-1', 'Own', { at: past }), jot('t-2', 'Future', { at: future }), jot('t-3', 'Junk', { at: 'yesterday' }), jot('t-4', 'None')],
    });
    const at = (t) => r.json.state.jots.find((j) => j.text === t).at;
    assert.strictEqual(at('Own'), past);
    for (const t of ['Future', 'Junk', 'None']) {
      assert.notStrictEqual(at(t), future);
      assert.ok(Math.abs(Date.now() - Date.parse(at(t))) < 5000, t);
    }
  });

  it("an action-only write rewrites the Table Log", async () => {
    const vault = copyOf();
    const run = await start(vault);
    const { model } = (await req(run.port, 'GET', '/api/model')).json;
    const b = model.beats[0];
    const p = b.points[0];
    await post(run, '/api/actions', {
      stateId: run.stateId, base: 0,
      actions: [{ type: 'mark', id: 'r-1', point: p.key, mark: 'landed', beat: b.key, beatTitle: b.title, text: p.text }],
    });
    await waitFor(() => /## Points landed\n\n- /.test(logLf(vault)));
    assert.ok(logLf(vault).includes(p.text.slice(0, 12)));
  });

  it('the PUT still works beside the actions', async () => {
    const run = await start(copyOf());
    const a = await post(run, '/api/actions', { stateId: run.stateId, base: 0, actions: [jot('p-1', 'By action')] });
    assert.strictEqual(a.json.rev, 1);
    const got = await stateOf(run);
    const put = await req(run.port, 'PUT', '/api/state', { body: { stateId: got.stateId, base: got.rev, state: got.state } });
    assert.strictEqual(put.status, 200);
    assert.strictEqual(put.json.rev, 2);
  });
});

describe('run sheet server: the players\' half', () => {
  const PLAYERS = path.join(__dirname, 'fixtures', 'run-sheet-players');
  const P_PLAN = 'Chapters/Chapter 1/Sessions/Session 03/Session 03 - Next - Plan.md';
  const P_PARTY = ['Characters/PCs/Ada Moss.md', 'Characters/PCs/Ben Hart.md'];
  const [P_ADA, P_BEN] = P_PARTY;
  const QUIET = 'Characters/NPCs/Quiet Dead.md';
  const GILT = 'Characters/NPCs/Masked Gilt.md';
  const playersRun = (deps = {}) => {
    const vault = copyOf(PLAYERS);
    return start(vault, 'Session 03 - Next', { party: P_PARTY, deps }).then((run) => ({ ...run, vault, model: readRunSheet(vault, P_PLAN, { party: P_PARTY }) }));
  };
  let seq = 0;
  const send = (run, actions) => req(run.port, 'POST', '/api/actions', { body: { stateId: run.stateId, base: 0, actions: actions.map((a) => ({ id: `pl-${++seq}`, ...a })) } });
  const moveTo = (pc, beat) => ({ type: 'move', pc, to: { beat: beat.key, spot: null, title: beat.title } });
  const beatOf = (run) => run.model.beats.find((b) => b.title === 'Ashfall Reckoning');
  const view = async (run) => (await req(run.port, 'GET', '/api/players/view')).json;

  // An SSE client on any route, keeping the raw text too.
  function stream(port, url) {
    const events = [];
    let raw = '';
    let resp = null;
    const r = http.get({ host: '127.0.0.1', port, path: url, headers: { Host: `127.0.0.1:${port}` } }, (res) => {
      resp = res;
      let buf = '';
      res.setEncoding('utf8');
      res.on('data', (c) => {
        raw += c;
        buf += c;
        let i;
        while ((i = buf.indexOf('\n\n')) >= 0) {
          const block = buf.slice(0, i);
          buf = buf.slice(i + 2);
          const ev = /^event: (.+)$/m.exec(block);
          const data = /^data: (.+)$/m.exec(block);
          if (ev) events.push({ event: ev[1], text: data ? data[1] : null, data: data ? JSON.parse(data[1]) : null });
        }
      });
    });
    r.on('error', () => {});
    return { events, raw: () => raw, close: () => { r.destroy(); if (resp) resp.destroy(); } };
  }

  it('the view before any model load', async () => {
    const run = await playersRun();
    const r = await req(run.port, 'GET', '/api/players/view');
    assert.strictEqual(r.status, 200);
    assert.strictEqual(r.json.campaign, 'The Test Campaign');
    assert.strictEqual(r.json.layout, 'none');
  });

  it('players\' view answers with no GM keys', async () => {
    const run = await playersRun();
    await send(run, [moveTo(P_BEN, beatOf(run)), { type: 'show', group: beatOf(run).key, note: GILT, on: true }]);
    const r = await req(run.port, 'GET', '/api/players/view');
    assert.strictEqual(r.status, 200);
    assert.deepStrictEqual(Object.keys(r.json).sort(), ['campaign', 'layout', 'panels']);
    for (const bad of ['serverId', 'stateId', 'rev', 'label', 'notices', run.serverId, run.stateId, 'Ashfall', '_attachments', '.md']) assert.ok(!r.text.includes(bad), bad);
    assert.strictEqual(r.json.panels[0].people[0].name, 'Masked Gilt');
  });

  it('players\' stream: hello then view; reconnect gets the view', async () => {
    const run = await playersRun();
    await send(run, [moveTo(P_BEN, beatOf(run))]);
    const a = stream(run.port, '/api/players/events');
    await waitFor(() => a.events.length >= 2);
    assert.deepStrictEqual(a.events.map((e) => e.event), ['hello', 'view']);
    assert.strictEqual(a.events[0].text, '{}');
    assert.deepStrictEqual(a.events[1].data, await view(run));
    a.close();
    const b = stream(run.port, '/api/players/events');
    await waitFor(() => b.events.length >= 2);
    assert.deepStrictEqual(b.events.map((e) => e.event), ['hello', 'view']);
    assert.strictEqual(b.events[1].data.panels.length, 1);
    b.close();
  });

  it('the view is broadcast only when it changes', async () => {
    const run = await playersRun();
    const a = stream(run.port, '/api/players/events');
    await waitFor(() => a.events.length >= 2);
    await send(run, [{ type: 'jot', text: 'A jot.' }]);
    await wait(100);
    assert.strictEqual(a.events.filter((e) => e.event === 'view').length, 1, 'a jot changes nothing the players see');
    await send(run, [moveTo(P_BEN, beatOf(run))]);
    await waitFor(() => a.events.filter((e) => e.event === 'view').length === 2);
    assert.strictEqual(a.events[a.events.length - 1].data.panels.length, 1);
    a.close();
  });

  it('the players\' stream carries only hello and view', async () => {
    const run = await playersRun();
    const gm = listen(run.port);
    const a = stream(run.port, '/api/players/events');
    await waitFor(() => a.events.length >= 2);
    await send(run, [moveTo(P_BEN, beatOf(run))]);
    const got = (await req(run.port, 'GET', '/api/state')).json;
    const s = RS.reduce(got.state, { type: 'jot', id: 'pl-put', text: 'By PUT.' }, '2026-11-20T20:00:00.000Z');
    assert.strictEqual((await req(run.port, 'PUT', '/api/state', { body: { stateId: got.stateId, base: got.rev, state: s } })).status, 200);
    await req(run.port, 'GET', '/api/model');
    await waitFor(() => gm.events.some((e) => e.event === 'saved'));
    await wait(100);
    const names = [...a.raw().matchAll(/^event: (.+)$/gm)].map((m) => m[1]);
    assert.deepStrictEqual([...new Set(names)].sort(), ['hello', 'view']);
    assert.ok(!/^data: .*"(?:rev|serverId|stateId)"/m.test(a.raw()));
    assert.ok(/^data: \{\}$/m.test(a.raw()), 'hello is {}');
    gm.close();
    a.close();
  });

  it('pic ids serve current pictures only', async () => {
    const run = await playersRun();
    const beat = beatOf(run);
    await send(run, [moveTo(P_BEN, beat), { type: 'show', group: beat.key, note: QUIET, on: true }]);
    const quiet = (await view(run)).panels[0].people[0].pic;
    assert.match(quiet, /^\/players\/pic\/[0-9a-f]{20}$/);
    const r = await req(run.port, 'GET', quiet);
    assert.strictEqual(r.status, 200);
    assert.strictEqual(r.headers['content-type'], 'image/png');
    assert.strictEqual(r.text.length > 0, true);
    await send(run, [{ type: 'show', group: beat.key, note: QUIET, on: false }]);
    assert.strictEqual((await req(run.port, 'GET', quiet)).status, 200, 'the previous view\'s picture still serves');
    await send(run, [{ type: 'show', group: beat.key, note: GILT, on: true }]);
    const gone = await req(run.port, 'GET', quiet);
    assert.strictEqual(gone.status, 404, 'two views ago');
    assert.strictEqual(gone.text, 'Not found');
    assert.strictEqual((await req(run.port, 'GET', '/players/pic/0123456789abcdef0123')).status, 404);
    assert.strictEqual((await req(run.port, 'GET', '/players/pic/../x')).status, 404);
    assert.strictEqual((await req(run.port, 'GET', '/players/pic/%2e%2e%2f_attachments%2fquiet-face.png')).status, 404);
  });

  // #1016: after the GM's Unmask a disguised NPC's true portrait is on the players' screen, so its picture serves, whether
  // the note is plain or withheld (a withheld note's pictures are all the Keeper's before the Unmask)
  for (const withheld of [false, true]) {
    it(`Unmask puts the true portrait on the players' route${withheld ? ' of a withheld NPC' : ''}; masked again it is refused`, async () => {
      const vault = copyOf(PLAYERS);
      if (withheld) {
        const f = path.join(vault, ...GILT.split('/'));
        fs.writeFileSync(f, fs.readFileSync(f, 'utf8').replace(/\r\n/g, '\n').replace('type: npc\n', 'type: npc\nwithheld: true\n'));
      }
      const run = await start(vault, 'Session 03 - Next', { party: P_PARTY }).then((r) => ({ ...r, vault, model: readRunSheet(vault, P_PLAN, { party: P_PARTY }) }));
      const beat = beatOf(run);
      const un = (on) => ({ type: 'unmask', note: GILT, on, name: 'Lucan Truename', was: 'Masked Gilt', beat: beat.key, title: beat.title });
      await send(run, [moveTo(P_BEN, beat), { type: 'show', group: beat.key, note: GILT, on: true }]);
      await send(run, [un(true)]);
      const people = (await view(run)).panels[0].people;
      const face = people.find((x) => x.name === 'Lucan Truename');
      assert.ok(face && face.pic, `the true face is on the screen: ${JSON.stringify(people)}`);
      const got = await req(run.port, 'GET', face.pic);
      assert.strictEqual(got.status, 200, 'the true portrait serves after the Unmask');
      await send(run, [un(false)]);
      const after = (await view(run)).panels[0].people.find((x) => x.name === 'Lucan Truename');
      assert.ok(!after, 'masked again, the true name is gone');
      // at once, on the very next view: the previous view's id of the true face does not serve
      assert.strictEqual((await req(run.port, 'GET', face.pic)).status, 404, 'masked again, the true portrait is refused');
    });
  }

  // #1016 (Codex): a true face written with its folder is that file; a same-named Keeper map plate elsewhere is never put on
  // the route by the Unmask, and the Unmask lifts only the disguise's own hold
  it('Unmask serves the true portrait\'s own file, never a same-named Keeper map plate', async () => {
    const vault = copyOf(PLAYERS);
    const { makePng } = require('./helpers/make-png');
    fs.mkdirSync(path.join(vault, 'Faces'), { recursive: true });
    const real = makePng(9, 9);
    fs.writeFileSync(path.join(vault, 'Faces', 'truename-x.png'), real);
    fs.writeFileSync(path.join(vault, '_attachments', 'truename-x.png'), makePng(7, 7));
    fs.writeFileSync(path.join(vault, 'Documents', 'Hidden Plate (GM).md'), '---\nname: Hidden Plate (GM)\ntype: document\ndoc_type: map\n---\n\n![[truename-x.png]]\n');
    const f = path.join(vault, ...GILT.split('/'));
    fs.writeFileSync(f, fs.readFileSync(f, 'utf8').replace(/\r\n/g, '\n').replace('unmasked_portrait: truename-face.png', 'unmasked_portrait: "[[Faces/truename-x.png]]"'));
    const run = await start(vault, 'Session 03 - Next', { party: P_PARTY }).then((r) => ({ ...r, vault, model: readRunSheet(vault, P_PLAN, { party: P_PARTY }) }));
    const beat = beatOf(run);
    const un = { type: 'unmask', note: GILT, on: true, name: 'Lucan Truename', was: 'Masked Gilt', beat: beat.key, title: beat.title };
    await send(run, [moveTo(P_BEN, beat), { type: 'show', group: beat.key, note: GILT, on: true }]);
    await send(run, [un]);
    const face = (await view(run)).panels[0].people.find((x) => x.name === 'Lucan Truename');
    assert.ok(face && face.pic, 'the true face is on the screen');
    const got = await req(run.port, 'GET', face.pic);
    assert.strictEqual(got.status, 200);
    assert.strictEqual(Number(got.headers['content-length']), real.length, 'the file the portrait names, not the plate');
  });

  // #1016 follow-up: the same true face shown over everything after the Unmask reaches the players' screen too
  for (const withheld of [false, true]) {
    it(`an unmasked${withheld ? ' withheld' : ''} NPC's true portrait shown over everything is served, then refused when masked again`, async () => {
      const vault = copyOf(PLAYERS);
      if (withheld) {
        const f = path.join(vault, ...GILT.split('/'));
        fs.writeFileSync(f, fs.readFileSync(f, 'utf8').replace(/\r\n/g, '\n').replace('type: npc\n', 'type: npc\nwithheld: true\n'));
      }
      const run = await start(vault, 'Session 03 - Next', { party: P_PARTY }).then((r) => ({ ...r, vault, model: readRunSheet(vault, P_PLAN, { party: P_PARTY }) }));
      const beat = beatOf(run);
      const un = (on) => ({ type: 'unmask', note: GILT, on, name: 'Lucan Truename', was: 'Masked Gilt', beat: beat.key, title: beat.title });
      await send(run, [moveTo(P_BEN, beat), un(true)]);
      await send(run, [{ type: 'overlay', pic: '_attachments/truename-face.png', note: GILT }]);
      const up = (await view(run)).overlay;
      assert.ok(up && up.pic, `the overlay is up: ${JSON.stringify((await view(run)).overlay)}`);
      assert.strictEqual((await req(run.port, 'GET', up.pic)).status, 200, 'the true portrait serves');
      await send(run, [un(false)]);
      assert.strictEqual((await view(run)).overlay, undefined, 'masked again, the overlay is refused');
      assert.strictEqual((await req(run.port, 'GET', up.pic)).status, 404);
    });
  }

  // #1016 (Codex): the overlay takes an already-resolved root portrait as that file, never re-resolved by its bare name
  it('a root-level true portrait shown over everything is the root file, not a same-named attachment', async () => {
    const vault = copyOf(PLAYERS);
    const { makePng } = require('./helpers/make-png');
    const real = makePng(9, 9);
    fs.writeFileSync(path.join(vault, 'truename-x.png'), real);
    fs.writeFileSync(path.join(vault, '_attachments', 'truename-x.png'), makePng(7, 7));
    const f = path.join(vault, ...GILT.split('/'));
    fs.writeFileSync(f, fs.readFileSync(f, 'utf8').replace(/\r\n/g, '\n').replace('unmasked_portrait: truename-face.png', 'unmasked_portrait: "./truename-x.png"'));
    const run = await start(vault, 'Session 03 - Next', { party: P_PARTY }).then((r) => ({ ...r, vault, model: readRunSheet(vault, P_PLAN, { party: P_PARTY }) }));
    const beat = beatOf(run);
    await send(run, [moveTo(P_BEN, beat), { type: 'unmask', note: GILT, on: true, name: 'Lucan Truename', was: 'Masked Gilt', beat: beat.key, title: beat.title }]);
    await send(run, [{ type: 'overlay', pic: './truename-x.png', note: GILT }]);
    const up = (await view(run)).overlay;
    assert.ok(up && up.pic, 'the overlay is up');
    const got = await req(run.port, 'GET', up.pic);
    assert.strictEqual(got.status, 200);
    assert.strictEqual(Number(got.headers['content-length']), real.length, 'the root file');
  });

  // the Unmask lifts the disguise's own hold only: a withheld NPC's true face that a GM map also holds stays refused
  it('Unmask never lifts a hold another Keeper note has on the same picture', async () => {
    const vault = copyOf(PLAYERS);
    fs.writeFileSync(path.join(vault, 'Documents', 'Hidden Plate (GM).md'), '---\nname: Hidden Plate (GM)\ntype: document\ndoc_type: map\n---\n\n![[truename-face.png]]\n');
    const run = await start(vault, 'Session 03 - Next', { party: P_PARTY }).then((r) => ({ ...r, vault, model: readRunSheet(vault, P_PLAN, { party: P_PARTY }) }));
    const beat = beatOf(run);
    await send(run, [moveTo(P_BEN, beat), { type: 'show', group: beat.key, note: GILT, on: true }]);
    await send(run, [{ type: 'unmask', note: GILT, on: true, name: 'Lucan Truename', was: 'Masked Gilt', beat: beat.key, title: beat.title }]);
    const face = (await view(run)).panels[0].people.find((x) => x.name === 'Lucan Truename');
    assert.ok(face && face.pic, 'the name and a picture id are on the screen');
    assert.strictEqual((await req(run.port, 'GET', face.pic)).status, 404, 'a GM map holds it too');
  });

  it('a Keeper plate never serves, though its id was issued; a never-issued id is 404 too', async () => {
    const vault = copyOf(PLAYERS);
    fs.writeFileSync(path.join(vault, 'Documents', 'Quiet Plate (GM).md'), '---\nname: Quiet Plate (GM)\ntype: document\ndoc_type: map\n---\n\n![[quiet-face.png]]\n');
    const run = await start(vault, 'Session 03 - Next', { party: P_PARTY }).then((r) => ({ ...r, vault, model: readRunSheet(vault, P_PLAN, { party: P_PARTY }) }));
    const beat = beatOf(run);
    await send(run, [moveTo(P_BEN, beat), { type: 'show', group: beat.key, note: QUIET, on: true }]);
    const quiet = (await view(run)).panels[0].people[0].pic;
    assert.match(quiet, /^\/players\/pic\/[0-9a-f]{20}$/, 'the id was issued');
    assert.strictEqual((await req(run.port, 'GET', quiet)).status, 404, 'a Keeper plate');
    assert.strictEqual((await req(run.port, 'GET', '/players/pic/ffffffffffffffffffff')).status, 404, 'never issued');
  });

  // A same-named copy (Codex C2, PRENTICE I1): a Keeper map embeds ![[quiet-face.png]] with a copy beside it (or at the
  // root) and the attachment the Stage puts up by that name. Every copy is refused: /api/showable, backdrop, route.
  for (const [layout, copy] of [['beside the map', 'Documents/quiet-face.png'], ['at the root', 'quiet-face.png']]) {
    it(`a Keeper map's bare embed with a same-named copy ${layout}: the attachment and the copy are both refused`, async () => {
      const vault = copyOf(PLAYERS);
      fs.copyFileSync(path.join(vault, '_attachments', 'gate-map.png'), path.join(vault, ...copy.split('/')));
      fs.writeFileSync(path.join(vault, 'Documents', 'Quiet Plate (GM).md'), '---\nname: Quiet Plate (GM)\ntype: document\ndoc_type: map\n---\n\n![[quiet-face.png]]\n');
      const run = await start(vault, 'Session 03 - Next', { party: P_PARTY }).then((r) => ({ ...r, vault, model: readRunSheet(vault, P_PLAN, { party: P_PARTY }) }));
      await req(run.port, 'GET', '/api/model');
      const ask = async (p) => (await req(run.port, 'GET', `/api/showable?path=${encodeURIComponent(p)}`)).json.ok;
      for (const p of ['_attachments/quiet-face.png', 'quiet-face.png', copy]) assert.strictEqual(await ask(p), false, p);
      assert.strictEqual(await ask('_attachments/gate-map.png'), true, 'a free picture still says yes');
      for (const p of ['_attachments/quiet-face.png', 'quiet-face.png', copy]) assert.strictEqual(await backdropOf(run, p), null, `${p} never behind the panel`);
      const beat = beatOf(run);
      await send(run, [moveTo(P_BEN, beat), { type: 'show', group: beat.key, note: QUIET, on: true }]);
      const face = (await view(run)).panels[0].people[0].pic;
      assert.match(face, /^\/players\/pic\/[0-9a-f]{20}$/, 'the id was issued');
      assert.strictEqual((await req(run.port, 'GET', face)).status, 404, 'the attachment never serves');
    });
  }

  // A partial path (Obsidian): a Keeper map's ![[Maps/plate.png]] with no Maps/plate.png opens _attachments/World/Maps/
  // plate.png, so that file is held: /api/showable, backdrop, the picture route, and Find marks it the Keeper's.
  it('a Keeper map\'s partial-path embed holds the file it opens, everywhere', async () => {
    const vault = copyOf(PLAYERS);
    const plate = '_attachments/World/Maps/plate.png';
    fs.mkdirSync(path.join(vault, '_attachments', 'World', 'Maps'), { recursive: true });
    fs.copyFileSync(path.join(vault, '_attachments', 'gate-map.png'), path.join(vault, ...plate.split('/')));
    const quiet = path.join(vault, ...QUIET.split('/'));
    fs.writeFileSync(quiet, fs.readFileSync(quiet, 'utf8').replace('portrait: quiet-face.png', 'portrait: plate.png'));
    fs.writeFileSync(path.join(vault, 'Documents', 'Plate (GM).md'), '---\nname: Plate (GM)\ntype: document\ndoc_type: map\n---\n\n![[Maps/plate.png]]\n');
    const run = await start(vault, 'Session 03 - Next', { party: P_PARTY }).then((r) => ({ ...r, vault, model: readRunSheet(vault, P_PLAN, { party: P_PARTY }) }));
    await req(run.port, 'GET', '/api/model');
    const ask = async (p) => (await req(run.port, 'GET', `/api/showable?path=${encodeURIComponent(p)}`)).json.ok;
    assert.strictEqual(await ask(plate), false);
    assert.strictEqual(await ask('_attachments/gate-map.png'), true, 'a free picture still says yes');
    assert.strictEqual(await backdropOf(run, plate), null, 'never behind the panel');
    const hit = (await req(run.port, 'GET', '/api/search?q=plate')).json.hits.find((h) => h.path === plate);
    assert.ok(hit && hit.keeper === true, 'Find marks it the Keeper\'s');
    const beat = beatOf(run);
    await send(run, [moveTo(P_BEN, beat), { type: 'show', group: beat.key, note: QUIET, on: true }]);
    const face = (await view(run)).panels[0].people[0].pic;
    assert.match(face, /^\/players\/pic\/[0-9a-f]{20}$/, 'the id was issued');
    assert.strictEqual((await req(run.port, 'GET', face)).status, 404, 'never served');
  });

  // The Stage never lies about a picture: root plate.png and _attachments/plate.png both exist; Show from Find puts up
  // the very file Find listed, and the Keeper check is on that exact file (a Keeper map holds the attachment only).
  it('Show from Find puts up the file Find listed: the root plate.png, then the attachment', async () => {
    const vault = copyOf(PLAYERS);
    const att = path.join(vault, '_attachments');
    fs.copyFileSync(path.join(att, 'gate-map.png'), path.join(vault, 'plate.png'));
    fs.copyFileSync(path.join(att, 'quiet-face.png'), path.join(att, 'plate.png'));
    const run = await start(vault, 'Session 03 - Next', { party: P_PARTY }).then((r) => ({ ...r, vault, model: readRunSheet(vault, P_PLAN, { party: P_PARTY }) }));
    await req(run.port, 'GET', '/api/model');
    const listed = (await req(run.port, 'GET', '/api/search?q=plate')).json.hits.filter((h) => h.kind === 'Pictures').map((h) => h.path).sort();
    assert.deepStrictEqual(listed, ['./plate.png', '_attachments/plate.png'], 'Find lists both, each by its own path');
    const served = async (p) => {
      const pic = await backdropOf(run, p);
      assert.match(String(pic), /^\/players\/pic\/[0-9a-f]{20}$/, `${p} goes up`);
      const r = await new Promise((resolve, reject) => http.get({ host: '127.0.0.1', port: run.port, path: pic }, (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => resolve({ status: res.statusCode, body: Buffer.concat(chunks) }));
      }).on('error', reject));
      assert.strictEqual(r.status, 200);
      return r.body;
    };
    assert.ok((await served('./plate.png')).equals(fs.readFileSync(path.join(vault, 'plate.png'))), 'the root file, as Find listed it');
    assert.ok((await served('_attachments/plate.png')).equals(fs.readFileSync(path.join(att, 'plate.png'))), 'the attachment');
    assert.ok((await served('plate.png')).equals(fs.readFileSync(path.join(att, 'plate.png'))), 'a bare name: the site\'s copy');
  });
  it('the Keeper check is on the exact file: a Keeper map holding the attachment leaves the root plate.png free', async () => {
    const vault = copyOf(PLAYERS);
    const att = path.join(vault, '_attachments');
    fs.copyFileSync(path.join(att, 'gate-map.png'), path.join(vault, 'plate.png'));
    fs.copyFileSync(path.join(att, 'quiet-face.png'), path.join(att, 'plate.png'));
    fs.writeFileSync(path.join(vault, 'Documents', 'Plate (GM).md'), '---\nname: Plate (GM)\ntype: document\ndoc_type: map\n---\n\n![[_attachments/plate.png]]\n');
    const run = await start(vault, 'Session 03 - Next', { party: P_PARTY }).then((r) => ({ ...r, vault, model: readRunSheet(vault, P_PLAN, { party: P_PARTY }) }));
    await req(run.port, 'GET', '/api/model');
    const ask = async (p) => (await req(run.port, 'GET', `/api/showable?path=${encodeURIComponent(p)}`)).json.ok;
    assert.strictEqual(await ask('./plate.png'), true, 'the root file is free');
    assert.strictEqual(await ask('_attachments/plate.png'), false, 'the attachment is the Keeper\'s');
    assert.strictEqual(await ask('plate.png'), false, 'a bare name opens the attachment, so it is refused');
    const hits = (await req(run.port, 'GET', '/api/search?q=plate')).json.hits;
    assert.strictEqual(hits.find((h) => h.path === './plate.png').keeper, false);
    assert.strictEqual(hits.find((h) => h.path === '_attachments/plate.png').keeper, true);
    assert.match(String(await backdropOf(run, './plate.png')), /^\/players\/pic\/[0-9a-f]{20}$/);
    assert.strictEqual(await backdropOf(run, '_attachments/plate.png'), null);
  });

  it('/api/showable: one identity per picture; a ./ spelling of a Keeper plate, a ../ escape and a missing file all say no', async () => {
    const run = await playersRun();
    const ask = async (p) => (await req(run.port, 'GET', `/api/showable?path=${encodeURIComponent(p)}`)).json.ok;
    assert.strictEqual(await ask('_attachments/gate-map.png'), true, 'a free picture');
    assert.strictEqual(await ask('./_attachments/gate-map.png'), true, 'the same picture, ./ spelling');
    assert.strictEqual(await ask('_attachments/gate-gm-secret.png'), false, 'the Keeper plate');
    assert.strictEqual(await ask('./_attachments/gate-gm-secret.png'), false, 'the Keeper plate, ./ spelling');
    assert.strictEqual(await ask('_attachments/../_attachments/gate-gm-secret.png'), false);
    assert.strictEqual(await ask('../outside.png'), false, 'an escape');
    assert.strictEqual(await ask('_attachments/nope.png'), false, 'a missing file');
  });

  // One identity per picture (Codex C2, PRENTICE M1): the Keeper index, /api/showable, the view and the picture route
  // all name the file by its real path, so neither a ./ embed outside the pictures folder nor a case slip frees a plate.
  const backdropOf = async (run, pic) => {
    const beat = beatOf(run);
    await send(run, [moveTo(P_BEN, beat), { type: 'backdrop', group: beat.key, note: pic }]);
    return (await view(run)).panels[0].backdrop;
  };
  it('a Keeper map\'s ./Pictures/plate.png embed is refused as a backdrop, by any spelling', async () => {
    const vault = copyOf(PLAYERS);
    fs.mkdirSync(path.join(vault, 'Pictures'), { recursive: true });
    fs.copyFileSync(path.join(vault, '_attachments', 'gate-map.png'), path.join(vault, 'Pictures', 'plate.png'));
    fs.writeFileSync(path.join(vault, 'Documents', 'Cellar (GM).md'), '---\nname: Cellar (GM)\ntype: document\ndoc_type: map\n---\n\n![[./Pictures/plate.png]]\n');
    const run = await start(vault, 'Session 03 - Next', { party: P_PARTY }).then((r) => ({ ...r, vault, model: readRunSheet(vault, P_PLAN, { party: P_PARTY }) }));
    await req(run.port, 'GET', '/api/model');
    const ask = async (p) => (await req(run.port, 'GET', `/api/showable?path=${encodeURIComponent(p)}`)).json.ok;
    for (const p of ['Pictures/plate.png', './Pictures/plate.png', 'Documents/../Pictures/plate.png']) assert.strictEqual(await ask(p), false, p);
    assert.strictEqual(await ask('_attachments/gate-map.png'), true, 'a free picture still says yes');
    assert.strictEqual(await backdropOf(run, 'Pictures/plate.png'), null, 'never behind the panel');
    assert.match(String(await backdropOf(run, '_attachments/gate-map.png')), /^\/players\/pic\/[0-9a-f]{20}$/, 'a free picture goes up');
  });

  const caseBlind = (() => {
    const d = fs.mkdtempSync(path.join(os.tmpdir(), 'rs-case-'));
    fs.writeFileSync(path.join(d, 'a.png'), 'x');
    const blind = fs.existsSync(path.join(d, 'A.PNG'));
    fs.rmSync(d, { recursive: true, force: true });
    return blind;
  })();
  it('_attachments/GATE-GM-SECRET.png is the Keeper plate gate-gm-secret.png on a disk that ignores case', { skip: !caseBlind && 'this disk tells case apart' }, async () => {
    const run = await playersRun();
    await req(run.port, 'GET', '/api/model');
    const ask = async (p) => (await req(run.port, 'GET', `/api/showable?path=${encodeURIComponent(p)}`)).json.ok;
    assert.strictEqual(await ask('_attachments/GATE-GM-SECRET.png'), false);
    assert.strictEqual(await ask('_Attachments/gate-gm-secret.PNG'), false);
    assert.strictEqual(await backdropOf(run, '_attachments/GATE-GM-SECRET.png'), null);
  });

  it('/api/model offers no picture a Keeper map holds, so / shows no Show for it (Codex C1, PRENTICE I1)', async () => {
    const before = (await req((await playersRun()).port, 'GET', '/api/model')).json.model;
    assert.deepStrictEqual(before.showablePics, ['_attachments/gatehouse-room.png'], 'the Plan\'s picture is offered');
    const vault = copyOf(PLAYERS);
    fs.writeFileSync(path.join(vault, 'Documents', 'Room Plate (GM).md'), '---\nname: Room Plate (GM)\ntype: document\ndoc_type: map\n---\n\n![[gatehouse-room.png]]\n');
    const run = await start(vault, 'Session 03 - Next', { party: P_PARTY });
    const m = (await req(run.port, 'GET', '/api/model')).json.model;
    assert.deepStrictEqual(m.showablePics, [], 'held by a Keeper map: not offered');
    assert.ok(!(m.handouts || []).some((h) => h.pic === '_attachments/gatehouse-room.png'), 'no handout carries it either');
  });

  it('a missing picture answers the fixed body', async () => {
    const lines = [];
    const run = await playersRun({ log: (l) => lines.push(l) });
    const beat = beatOf(run);
    await send(run, [moveTo(P_BEN, beat), { type: 'show', group: beat.key, note: QUIET, on: true }]);
    const quiet = (await view(run)).panels[0].people[0].pic;
    fs.rmSync(path.join(run.vault, '_attachments', 'quiet-face.png'));
    const r = await req(run.port, 'GET', quiet);
    assert.strictEqual(r.status, 404);
    assert.strictEqual(r.text, 'Not found');
    assert.ok(lines.some((l) => l.includes('quiet-face.png')), 'the terminal is told which file');
  });

  it('a forPlayers that throws keeps the last view and tells the GM', async () => {
    const { forPlayers } = require('../lib/run-sheet/players');
    let broken = false;
    const lines = [];
    const run = await playersRun({ forPlayers: (...a) => { if (broken) throw new Error('boom\nmore'); return forPlayers(...a); }, log: (l) => lines.push(l) });
    const gm = listen(run.port);
    await send(run, [moveTo(P_BEN, beatOf(run))]);
    const before = await view(run);
    assert.strictEqual(before.panels.length, 1);
    broken = true;
    await send(run, [moveTo(P_ADA, beatOf(run))]);
    const after = await req(run.port, 'GET', '/api/players/view');
    assert.strictEqual(after.status, 200);
    assert.deepStrictEqual(after.json, before, 'the last good view stays');
    await waitFor(() => gm.events.some((e) => e.event === 'players-failed'));
    assert.strictEqual(gm.events.find((e) => e.event === 'players-failed').data.text, "The players' screen could not be updated: boom");
    const m = (await req(run.port, 'GET', '/api/model')).json;
    assert.ok(m.notices.some((x) => x.kind === 'players-failing' && x.text === "The players' screen could not be updated: boom"));
    assert.ok(lines.some((l) => l.includes('boom')));
    broken = false;
    await send(run, [{ type: 'jot', text: 'Again.' }]);
    await waitFor(() => gm.events.some((e) => e.event === 'players-ok'));
    assert.strictEqual((await view(run)).panels[0].pcs.length, 2);
    assert.ok(!(await req(run.port, 'GET', '/api/model')).json.notices.some((x) => x.kind === 'players-failing'));
    gm.close();
  });

  it('a players\' route never answers with an error\'s own words', async () => {
    const run = await playersRun({ forPlayers: () => { throw new Error('secret words'); }, log: () => {} });
    const r = await req(run.port, 'GET', '/api/players/view');
    assert.strictEqual(r.status, 503);
    assert.deepStrictEqual(r.json, { error: 'unavailable' });
    const a = stream(run.port, '/api/players/events');
    await waitFor(() => a.events.length >= 1);
    await wait(50);
    assert.deepStrictEqual(a.events.map((e) => e.event), ['hello']);
    assert.ok(!a.raw().includes('secret'));
    a.close();
    const run2 = await playersRun({ readRunSheet: () => { throw new Error('the plan says secret things'); }, log: () => {} });
    const r2 = await req(run2.port, 'GET', '/api/players/view');
    assert.deepStrictEqual(r2.json, { error: 'unavailable' });
    assert.ok(!r2.text.includes('secret'));
  });

  it('a 5a-shaped PUT keeps the fight keys', async () => {
    const run = await playersRun();
    // a fight ended, one running, a person shown: every fight key holds something
    const b = beatOf(run);
    await send(run, [
      moveTo(P_PARTY[0], b),
      { type: 'show', group: b.key, note: 'Characters/NPCs/Brother Venn.md', on: true },
      { type: 'fightStart', beat: b.key, title: b.title, groups: [b.key], rows: [] },
    ]);
    const first = (await req(run.port, 'GET', '/api/state')).json.state.fight.id;
    await send(run, [{ type: 'fightEnd', fight: first }, { type: 'fightStart', beat: b.key, title: b.title, groups: [b.key], rows: [] }]);
    const got = (await req(run.port, 'GET', '/api/state')).json;
    const before = ['fight', 'fights', 'panels', 'shownEver'].map((k) => got.state[k]);
    assert.ok(before[0] && before[1].length === 1 && Object.keys(before[2]).length && Object.keys(before[3]).length, 'seeded');
    const old = { ...got.state };
    for (const k of ['fight', 'fights', 'panels', 'shownEver']) delete old[k];
    old.jots = [{ id: 'x', text: 'From an old tab.', at: '2026-11-20T20:00:00.000Z', beat: null, spot: null }];
    assert.strictEqual((await req(run.port, 'PUT', '/api/state', { body: { stateId: got.stateId, base: got.rev, state: old } })).status, 200);
    const s = (await req(run.port, 'GET', '/api/state')).json.state;
    assert.deepStrictEqual([s.fight, s.fights, s.panels, s.shownEver], before);
    assert.strictEqual(s.jots[0].text, 'From an old tab.', 'the PUT\'s own keys win');
    assert.strictEqual((await req(run.port, 'GET', '/api/players/view')).status, 200);
  });

  it('players\' routes refuse a foreign Host', async () => {
    const run = await playersRun();
    for (const url of ['/players', '/players/players.js', '/api/players/view', '/api/players/events', '/players/pic/0123456789abcdef0123']) {
      const r = await req(run.port, 'GET', url, { headers: { Host: `evil.example:${run.port}` } });
      assert.strictEqual(r.status, 403, url);
    }
    assert.strictEqual((await req(run.port, 'POST', '/api/players/view', { body: {} })).status, 405);
    assert.strictEqual((await req(run.port, 'GET', '/players/nothing-here.js')).text, 'Not found');
  });

  // Ported from the old page's browser tests (retired with the old look, PRENTICE review 6): what the Stage's Show asks
  // (/api/showable) and what the players' view puts up (players.js) refuse a Plan picture that is a Keeper map's plate and
  // a GM map; the player map still goes up.
  it('a Plan picture that is a Keeper map\'s plate: not offered, not showable, never behind a panel', async () => {
    const vault = copyOf(PLAYERS);
    fs.writeFileSync(path.join(vault, 'Documents', 'Room Plate (GM).md'), '---\nname: Room Plate (GM)\ntype: document\ndoc_type: map\n---\n\n![[gatehouse-room.png]]\n');
    const run = await start(vault, 'Session 03 - Next', { party: P_PARTY }).then((r) => ({ ...r, vault, model: readRunSheet(vault, P_PLAN, { party: P_PARTY }) }));
    const { model } = (await req(run.port, 'GET', '/api/model')).json;
    assert.deepStrictEqual(model.showablePics, [], 'the Plan offers it nowhere');
    const ask = async (p) => (await req(run.port, 'GET', `/api/showable?path=${encodeURIComponent(p)}`)).json.ok;
    for (const p of ['_attachments/gatehouse-room.png', 'gatehouse-room.png']) {
      assert.strictEqual(await ask(p), false, p);
      assert.strictEqual(await backdropOf(run, p), null, `${p} never behind the panel`);
    }
    assert.strictEqual(await ask('_attachments/gate-map.png'), true, 'positive control: a free picture says yes');
    // and without the plate's map the same picture is the players' to see
    const plain = await playersRun();
    assert.strictEqual((await req(plain.port, 'GET', `/api/showable?path=${encodeURIComponent('_attachments/gatehouse-room.png')}`)).json.ok, true, 'positive control');
  });

  it('a GM map: not showable and never behind a panel; the player map goes up', async () => {
    const run = await playersRun();
    const ask = async (p) => (await req(run.port, 'GET', `/api/showable?path=${encodeURIComponent(p)}`)).json.ok;
    assert.strictEqual(await ask('Documents/Map of the Gate (GM).md'), false, 'the GM map');
    assert.strictEqual(await backdropOf(run, 'Documents/Map of the Gate (GM).md'), null, 'never behind the panel');
    assert.strictEqual(await ask('Documents/Map of the Gate.md'), true, 'the player map');
    assert.match(String(await backdropOf(run, 'Documents/Map of the Gate.md')), /^\/players\/pic\/[0-9a-f]{20}$/, 'the player map goes up');
    assert.strictEqual((await view(run)).panels[0].caption, 'Map of the Gate');
  });
});

// #916: POST /api/settings/row-damage-box, the fight rows' type-in box, written as the colours are
describe('the rows\' damage box setting', () => {
  const YAML = require('yaml');
  const OLD_POLL = { ok: true, ours: false, spec: 'gm-apprentice-publish@1.70.40', installedBefore: '1.70.40' };
  const cfgFile = (vault) => path.join(vault, '_meta', 'vault-config.yaml');
  const settingsOf = (vault) => YAML.parse(fs.readFileSync(cfgFile(vault), 'utf8'));
  const post = (run, body) => req(run.port, 'POST', '/api/settings/row-damage-box', { body });

  it('POST writes the vault setting, the model carries it, and an open page hears of it', async () => {
    const vault = copyOf();
    const run = await start(vault);
    assert.strictEqual((await req(run.port, 'GET', '/api/model')).json.model.rowDamageBox, false);
    const events = listen(run.port);
    await wait(50);
    const r = await post(run, { on: true });
    assert.strictEqual(r.status, 200, r.text);
    assert.deepStrictEqual(r.json, { on: true });
    assert.strictEqual(settingsOf(vault).vault.run_sheet.row_damage_box, true);
    assert.strictEqual((await req(run.port, 'GET', '/api/model')).json.model.rowDamageBox, true);
    await waitFor(() => events.events.some((e) => e.event === 'row-damage-box'));
    events.close();
    assert.strictEqual((await post(run, { on: false })).status, 200);
    assert.strictEqual(settingsOf(vault).vault.run_sheet.row_damage_box, false);
  });
  it('saved but the sheet cannot be read again: still 200, and the open pages still hear the saved value (#937 review)', async () => {
    const vault = copyOf();
    const run = await start(vault);
    const events = listen(run.port);
    await wait(50);
    // the session's notes gone from under the sheet: the setting writes, the model cannot be built again
    fs.rmSync(path.join(vault, 'Chapters'), { recursive: true, force: true });
    const r = await post(run, { on: true });
    assert.strictEqual(r.status, 200, r.text);
    assert.deepStrictEqual(r.json, { on: true, note: 'saved, but the sheet could not be re-read' });
    assert.strictEqual(settingsOf(vault).vault.run_sheet.row_damage_box, true);
    await waitFor(() => events.events.some((e) => e.event === 'row-damage-box' && e.data && e.data.on === true));
    events.close();
  });
  it('POST with no on, or not true or false, is 400 and writes nothing', async () => {
    const vault = copyOf();
    const run = await start(vault);
    const before = fs.readFileSync(cfgFile(vault), 'utf8');
    for (const body of [{}, { on: 'yes' }, { on: 1 }]) assert.strictEqual((await post(run, body)).status, 400, JSON.stringify(body));
    assert.strictEqual(fs.readFileSync(cfgFile(vault), 'utf8'), before);
  });
  it('POST on a site pinned to an older tool is 409 and writes nothing', async () => {
    const vault = copyOf();
    const cfg = settingsOf(vault);
    cfg.player_site = { ...cfg.player_site, folder: 'site' };
    fs.writeFileSync(cfgFile(vault), YAML.stringify(cfg));
    fs.mkdirSync(path.join(vault, 'site'));
    const before = fs.readFileSync(cfgFile(vault), 'utf8');
    const run = await start(vault, 'Session 02 - The Test', { deps: { pinCheck: () => OLD_POLL } });
    const r = await post(run, { on: true });
    assert.strictEqual(r.status, 409);
    assert.match(r.json.error, /gma update/);
    assert.strictEqual(fs.readFileSync(cfgFile(vault), 'utf8'), before);
  });
});

// Task 7: a session with no Plan, opened from the record (test/fixtures/run-sheet-record: Sessions 13 and 14 wrapped up,
// Session 15 not in the vault yet). The session and its Table Log are filed on the first thing that happens at the table,
// in the background, one filing at a time, with the title the GM typed or the date the sheet opened (D2, D3, D9).
describe('run sheet server: a session from the record (Task 7)', () => {
  const { copyRecordFixture } = require('./helpers/record-fixture');
  const { stateFileFor } = require('../lib/run-sheet/sessions');
  const { spawnSync } = require('node:child_process');
  const GMA = path.join(__dirname, '..', '..', '..', 'skills', 'shared', 'scripts', 'gma.py');
  const CH3 = 'Chapters/Chapter 3/Sessions';
  const S15 = `${CH3}/Session 15`;
  // the night the sheet opens, in local time: its date is the play date, whatever the clock says later (D3)
  const OPENED = new Date(2026, 10, 29, 20, 15);
  const CMD = ['gma', 'table-file', 'VAULT', '--number', '15', '--chapter', 'Chapter 3'];
  const FILE_CMD = { cmd: CMD, takesTitle: true };

  const recVault = (opts) => { const v = copyRecordFixture(opts); made.push(v); return v; };
  // every file in the vault but the sheet's own state folder, with its bytes
  const fingerprint = (vault) => {
    const out = {};
    for (const n of fs.readdirSync(vault, { recursive: true }).map(String).sort()) {
      if (n.startsWith(`_meta${path.sep}table`)) continue;
      const f = path.join(vault, n);
      if (fs.statSync(f).isFile()) out[n] = fs.readFileSync(f, 'utf8');
    }
    return out;
  };
  const session15 = (vault) => fs.existsSync(path.join(vault, S15)) ? fs.readdirSync(path.join(vault, S15)).sort() : [];
  const argOf = (cmd, name) => { const a = cmd.find((x) => x.startsWith(`--${name}=`)); return a ? a.slice(name.length + 3) : null; };

  // Stands in for `gma table-file`: the index and its empty Table Log, the index's CREATED row first, as the real one prints.
  // `hold`: a promise the filing waits on, so a test keeps it running for exactly as long as it needs.
  const tableFiler = (vault, { delayMs = 0, failFirst = false, writeThenTimeOut = false, hold = null } = {}) => {
    const calls = [];
    const runFileLog = async (cmd) => {
      calls.push(cmd);
      if (delayMs) await wait(delayMs);
      if (hold) await hold;
      if (failFirst && calls.length === 1) return { ok: false, why: 'the vault was busy' };
      const title = argOf(cmd, 'title');
      const stem = `Session 15 - ${title}`;
      const idx = `${S15}/${stem}.md`;
      const log = `${S15}/${stem} - Table Log.md`;
      if (fs.existsSync(path.join(vault, log))) {
        return { ok: false, refused: true, why: `${idx}: already has a Table Log: ${log}`, out: `ERROR\t\t\t${idx}: already has a Table Log: ${log}\n` };
      }
      fs.mkdirSync(path.join(vault, S15), { recursive: true });
      fs.writeFileSync(path.join(vault, idx), `---\ntype: session\nsession_number: 15\nchapter: "[[Chapter 3]]"\nplay_date: "${cmd[cmd.indexOf('--play-date') + 1]}"\nstatus: planned\ndocuments:\n  plan: null\n  table_log: "[[${stem} - Table Log]]"\n  wrap_up: null\n---\n\n# ${stem}\n`);
      fs.writeFileSync(path.join(vault, log), `---\ntype: session-table-log\nsession: "[[${stem}]]"\ncreated_by: run-sheet\n---\n\n# ${stem} - Table Log\n\n## Log\n`);
      if (writeThenTimeOut && calls.length === 1) return { ok: false, why: 'timed out' };
      return { ok: true, out: `CREATED\t${idx}\t\tsession template\nCREATED\t${log}\t\tthe Table Log's 18 sections, empty\n# written: 2 files\n` };
    };
    return { calls, runFileLog };
  };

  async function startRec(vault, { fileLog = FILE_CMD, runFileLog, deps = {} } = {}) {
    const session = pickSession(listSessions(vault), null, vault).session;
    const { file, stateId } = stateFileFor(vault, session);
    const t = createTableServer({ vaultPath: vault, session, stateFile: file, stateId, fileLog,
      deps: { delayMs: 20, retryMs: [20], recordRetryMs: [20], now: () => OPENED, ...(runFileLog ? { runFileLog } : {}), ...deps } });
    const port = await listenLocal(t.server, 0);
    const run = { ...t, port, session, stateId, stateFile: file };
    servers.push(run);
    return run;
  }
  let actN = 0;
  const actions = (run, list) => req(run.port, 'POST', '/api/actions', { body: { stateId: run.stateId, actions: list.map((a) => ({ id: `t7-${++actN}`, ...a })), clientId: 'c1' } });
  const jot = (run, text) => actions(run, [{ type: 'jot', text }]);
  const title = (run, t) => actions(run, [{ type: 'setTitle', title: t }]);
  const savedState = (run) => (fs.existsSync(run.stateFile) ? JSON.parse(fs.readFileSync(run.stateFile, 'utf8')) : {});
  const logFileOf = (vault, t) => path.join(vault, S15, `Session 15 - ${t} - Table Log.md`);
  const logHas = (vault, t, re) => fs.existsSync(logFileOf(vault, t)) && re.test(fs.readFileSync(logFileOf(vault, t), 'utf8'));

  it('opening a record session files nothing', async () => {
    const vault = recVault();
    const before = fingerprint(vault);
    const f = tableFiler(vault);
    const run = await startRec(vault, { runFileLog: f.runFileLog });
    const m = (await req(run.port, 'GET', '/api/model')).json;
    assert.ok(m.model && m.model.record, 'the record model is served');
    assert.strictEqual(m.session.fromRecord, true);
    assert.strictEqual(m.session.filed, false);
    assert.strictEqual(m.session.index, null);
    assert.strictEqual(m.tableLog, null);
    assert.strictEqual((await req(run.port, 'GET', '/players')).status, 200);
    assert.strictEqual((await req(run.port, 'GET', '/api/players/view')).status, 200);
    const got = (await req(run.port, 'GET', '/api/state')).json;
    await req(run.port, 'PUT', '/api/state', { body: { stateId: got.stateId, base: got.rev, state: got.state } });
    // a title is not something happening (D2)
    assert.strictEqual((await title(run, 'The Lamp Fair')).status, 200);
    await wait(200);
    assert.deepStrictEqual(f.calls, []);
    assert.deepStrictEqual(fingerprint(vault), before, 'the vault is byte-identical');
    assert.strictEqual(savedState(run).title, 'The Lamp Fair', 'the title is kept in the state');
  });

  for (const crlf of [false, true]) {
    it(`the first jot files index and log once, with the typed title${crlf ? ' (CRLF vault)' : ''}`, async () => {
      const vault = recVault({ crlf });
      const f = tableFiler(vault);
      const run = await startRec(vault, { runFileLog: f.runFileLog });
      const sse = listen(run.port);
      try {
        await title(run, '  The Lamp Fair ');
        await jot(run, 'The crew lands at Dock Row.');
        await waitFor(() => logHas(vault, 'The Lamp Fair', /The crew lands at Dock Row\./));
        assert.deepStrictEqual(f.calls, [[...CMD, '--title=The Lamp Fair', '--play-date', '2026-11-29']]);
        const idx = `${S15}/Session 15 - The Lamp Fair.md`;
        const ev = await waitFor(() => sse.events.find((e) => e.event === 'record-filed'));
        assert.deepStrictEqual(ev.data, { path: `${S15}/Session 15 - The Lamp Fair - Table Log.md`, index: idx, title: 'The Lamp Fair' });
        const m = (await req(run.port, 'GET', '/api/model')).json;
        assert.strictEqual(m.session.filed, true);
        assert.strictEqual(m.session.index, idx);
        assert.strictEqual(m.tableLog, `${S15}/Session 15 - The Lamp Fair - Table Log.md`);
        await waitFor(() => savedState(run).filed && savedState(run).filed.index === idx);
        assert.strictEqual(savedState(run).filed.at, OPENED.toISOString());
        await jot(run, 'Odalys sends word.');
        await waitFor(() => logHas(vault, 'The Lamp Fair', /Odalys sends word\./));
        assert.strictEqual(f.calls.length, 1, 'filed once');
        assert.deepStrictEqual(session15(vault), ['Session 15 - The Lamp Fair - Table Log.md', 'Session 15 - The Lamp Fair.md']);
        // a title after filing is refused: the filed note is not renamed from here
        await title(run, 'Renamed');
        assert.strictEqual((await req(run.port, 'GET', '/api/state')).json.state.title, 'The Lamp Fair');
      } finally { sse.close(); }
    });
  }

  // Task 11b, F3: the page is told while a filing runs, and the filing starts on the first thing at once, not after the
  // state's save delay; the server reads the vault once after it, and the page's next model is that read.
  it('F3: the filing starts at once on the first thing, not after the save delay', async () => {
    const vault = recVault();
    const f = tableFiler(vault);
    const run = await startRec(vault, { runFileLog: f.runFileLog, deps: { delayMs: 5000 } });
    const t0 = Date.now();
    await jot(run, 'The crew lands at Dock Row.');
    await waitFor(() => f.calls.length === 1, 1500);
    assert.ok(Date.now() - t0 < 1500, `the filing started after ${Date.now() - t0} ms`);
    // the log holds the jot: the state was saved before the filing began, so the log is never ahead of it
    await waitFor(() => logHas(vault, '29 Nov 2026', /The crew lands at Dock Row\./), 1500);
    assert.match(fs.readFileSync(run.stateFile, 'utf8'), /The crew lands at Dock Row\./);
  });

  // CodeRabbit #895: the filing's own read is the page's next model only while nothing newer was read: a setting written
  // after the filing and before that fetch is not undone by it.
  it('F3: a model read after the filing (a new setting) is what the next model gives', async () => {
    const vault = recVault();
    const f = tableFiler(vault);
    const run = await startRec(vault, { runFileLog: f.runFileLog });
    const sse = listen(run.port);
    try {
      await jot(run, 'The crew lands at Dock Row.');
      await waitFor(() => sse.events.find((e) => e.event === 'record-filed'));
      const r = await req(run.port, 'POST', '/api/settings/row-damage-box', { body: { on: true } });
      assert.strictEqual(r.status, 200, r.text);
      const m = (await req(run.port, 'GET', '/api/model')).json;
      assert.strictEqual(m.model.rowDamageBox, true);
    } finally { sse.close(); }
  });

  // Fix round 1: after a refusal (D5) the next actions are not each a filing: the save delay gathers them, and the next
  // write after it tries again (D9's "retried on the GM's next action").
  it('F3: after a refused filing, quick actions are gathered into one try, not one each', async () => {
    const vault = recVault();
    const calls = [];
    const runFileLog = async (cmd) => { calls.push(cmd); return { ok: false, refused: true, why: 'no chapter note', out: 'ERROR\t\t\tno chapter note\n' }; };
    const run = await startRec(vault, { runFileLog, deps: { delayMs: 300 } });
    await jot(run, 'First.');
    await waitFor(() => calls.length === 1);
    await wait(50);
    for (const t of ['Two.', 'Three.', 'Four.', 'Five.']) await jot(run, t);
    await wait(100);
    assert.strictEqual(calls.length, 1, 'no try per action');
    await waitFor(() => calls.length === 2, 2000);
    await wait(500);
    assert.strictEqual(calls.length, 2, 'one try for the four');
  });

  it('F3: the page is told a filing is running, from its start to its end, and a page that connects meanwhile too', async () => {
    const vault = recVault();
    let release;
    const hold = new Promise((r) => { release = r; });
    const f = tableFiler(vault, { hold });
    const run = await startRec(vault, { runFileLog: f.runFileLog });
    const sse = listen(run.port);
    let late;
    try {
      await waitFor(() => sse.events.find((e) => e.event === 'hello'));
      assert.strictEqual(sse.events[0].data.status.filing, false);
      await jot(run, 'The crew lands at Dock Row.');
      await waitFor(() => sse.events.find((e) => e.event === 'filing' && e.data.on === true));
      late = listen(run.port);
      const hello = await waitFor(() => late.events.find((e) => e.event === 'hello'));
      assert.strictEqual(hello.data.status.filing, true);
      release();
      await waitFor(() => sse.events.find((e) => e.event === 'filing' && e.data.on === false));
      const names = sse.events.map((e) => e.event).filter((n) => n === 'filing' || n === 'record-filed');
      assert.deepStrictEqual(names, ['filing', 'record-filed', 'filing']);
    } finally { release(); sse.close(); if (late) late.close(); }
  });

  it('F3: after the filing the vault is read once, and the page\'s next model is that read', async () => {
    const vault = recVault();
    const f = tableFiler(vault, { delayMs: 200 }); // a filing that takes a while, so its start is seen before its end
    let builds = 0;
    const { buildIndex } = require('../lib/run-sheet/notes');
    const { readRecord } = require('../lib/run-sheet/read-record');
    const seen = [];
    const run = await startRec(vault, { runFileLog: f.runFileLog, deps: {
      buildIndex: (...a) => { builds++; return buildIndex(...a); },
      readRecord: (v, sess, opts) => { seen.push(opts.index || null); return readRecord(v, sess, opts); },
    } });
    const sse = listen(run.port);
    try {
      await jot(run, 'The crew lands at Dock Row.');
      await waitFor(() => sse.events.find((e) => e.event === 'filing' && e.data.on === true));
      const atStart = builds;
      await waitFor(() => sse.events.find((e) => e.event === 'record-filed'));
      const m = (await req(run.port, 'GET', '/api/model')).json;
      assert.strictEqual(m.session.filed, true);
      assert.strictEqual(builds - atStart, 1, `the vault was indexed ${builds - atStart} times after the filing`);
      // the record reader is handed the server's index, never building its own
      assert.ok(seen.length > 0 && seen.every((x) => x !== null), 'readRecord gets the index');
      // a later model reads the vault afresh
      await req(run.port, 'GET', '/api/model');
      assert.strictEqual(builds - atStart, 2);
    } finally { sse.close(); }
  });

  it('a blank title files under the date the sheet opened', async () => {
    const vault = recVault();
    const f = tableFiler(vault);
    let clock = OPENED;
    const run = await startRec(vault, { runFileLog: f.runFileLog, deps: { now: () => clock } });
    await title(run, '   ');
    clock = new Date(2026, 10, 30, 0, 40); // the night runs past midnight: it keeps its date
    await jot(run, 'The crew lands.');
    await waitFor(() => logHas(vault, '29 Nov 2026', /The crew lands\./));
    assert.deepStrictEqual(f.calls, [[...CMD, '--title=29 Nov 2026', '--play-date', '2026-11-29']]);
  });

  it('two actions 50 ms apart file once and the log holds both (Review Focus 1)', async () => {
    const vault = recVault();
    const f = tableFiler(vault, { delayMs: 2000 });
    const run = await startRec(vault, { runFileLog: f.runFileLog });
    const sse = listen(run.port);
    try {
      await title(run, 'The Lamp Fair');
      await jot(run, 'The crew lands at Dock Row.');
      await waitFor(() => f.calls.length === 1); // the filing is running
      await wait(50);
      await actions(run, [{ type: 'jot', text: 'They move on to the market.' }]);
      await waitFor(() => logHas(vault, 'The Lamp Fair', /The crew lands at Dock Row\./) && logHas(vault, 'The Lamp Fair', /They move on to the market\./), 8000);
      await wait(200);
      assert.strictEqual(f.calls.length, 1, 'one filing, no second batch');
      assert.deepStrictEqual(session15(vault), ['Session 15 - The Lamp Fair - Table Log.md', 'Session 15 - The Lamp Fair.md'], 'one index, one Table Log');
      assert.ok(!sse.events.some((e) => e.event === 'record-failed'), JSON.stringify(sse.events.filter((e) => e.event === 'record-failed')));
    } finally { sse.close(); }
  });

  // The default filing runs the command as a child (spawn, D9): a script stands in for `gma table-file`.
  const script = (body) => {
    const d = tmp('rs-filer-');
    const file = path.join(d, 'filer.js');
    fs.writeFileSync(file, body);
    return { file, runs: path.join(d, 'runs.txt') };
  };

  it('a refused filing does not retry until the next action', async () => {
    const vault = recVault();
    const s = script(`require('fs').appendFileSync(process.argv[2], 'x\\n');
process.stdout.write('ERROR\\t\\t\\tno session 14 index found\\n');
process.exit(1);
`);
    const run = await startRec(vault, { fileLog: { cmd: [process.execPath, s.file, s.runs], takesTitle: true } });
    const sse = listen(run.port);
    const runs = () => (fs.existsSync(s.runs) ? fs.readFileSync(s.runs, 'utf8').split('\n').filter(Boolean).length : 0);
    try {
      await jot(run, 'The crew lands.');
      const ev = await waitFor(() => sse.events.find((e) => e.event === 'record-failed'), 10000);
      assert.match(ev.data.error, /no session 14 index found/);
      // the retry timer is 20 ms: a refusal that used it would have run many times by now
      await wait(600);
      assert.strictEqual(runs(), 1, 'a refusal waits for the GM');
      const m = (await req(run.port, 'GET', '/api/model')).json;
      assert.ok(m.notices.some((n) => n.kind === 'record-failing' && /no session 14 index found/.test(n.error)), JSON.stringify(m.notices));
      await jot(run, 'Dawn comes.');
      await waitFor(() => runs() === 2, 10000);
      await wait(400);
      assert.strictEqual(runs(), 2);
      assert.deepStrictEqual(session15(vault), []);
      assert.ok(savedState(run).jots.length === 2, 'the state is kept');
    } finally { sse.close(); }
  });

  it('the server answers /api/model while a filing runs', async () => {
    const vault = recVault();
    const s = script(`require('fs').writeFileSync(process.argv[2], 'started');
setTimeout(() => { process.stdout.write('ERROR\\t\\t\\tstill refused\\n'); process.exit(1); }, 2500);
`);
    const run = await startRec(vault, { fileLog: { cmd: [process.execPath, s.file, s.runs], takesTitle: true } });
    await jot(run, 'The crew lands.');
    await waitFor(() => fs.existsSync(s.runs), 10000);
    const t0 = Date.now();
    const m = await req(run.port, 'GET', '/api/model');
    assert.strictEqual(m.status, 200);
    assert.ok(Date.now() - t0 < 1500, `answered in ${Date.now() - t0} ms, during the filing`);
    assert.strictEqual(m.json.session.filed, false);
  });

  it('a restart after filing keeps the state and files nothing (Review Focus 2)', async () => {
    const vault = recVault();
    const f = tableFiler(vault);
    const a = await startRec(vault, { runFileLog: f.runFileLog });
    await title(a, 'The Lamp Fair');
    await jot(a, 'The crew lands at Dock Row.');
    const idx = `${S15}/Session 15 - The Lamp Fair.md`;
    await waitFor(() => logHas(vault, 'The Lamp Fair', /Dock Row/) && savedState(a).filed);
    // the crew moves on: tonight's positions live in the state, and a restart keeps them (D1)
    const crew = ['Joss Harker', 'Mirren Fell', 'Pell Rowan', 'Yarrow Tide'].map((n) => `Characters/PCs/${n}.md`);
    await actions(a, [{ type: 'moveGroup', pcs: crew, place: 'Locations/Marrow Market.md', key: 'pl-3b2cc69c', title: 'Marrow Market', names: ['Joss', 'Mirren', 'Pell', 'Yarrow'] }]);
    await waitFor(() => logHas(vault, 'The Lamp Fair', /move to Marrow Market/));
    await wait(100);
    await a.close();
    const logFile = logFileOf(vault, 'The Lamp Fair');
    const before = { vault: fingerprint(vault), mtime: fs.statSync(logFile).mtimeMs };

    const again = tableFiler(vault);
    const b = await startRec(vault, { runFileLog: again.runFileLog });
    assert.strictEqual(b.stateId, a.stateId, 'the same state file (D1)');
    assert.strictEqual(b.session.index, idx);
    const m = (await req(b.port, 'GET', '/api/model')).json;
    assert.strictEqual(m.session.filed, true);
    const st = (await req(b.port, 'GET', '/api/state')).json.state;
    assert.strictEqual(st.title, 'The Lamp Fair');
    assert.strictEqual(st.jots.length, 1);
    assert.deepStrictEqual(st.positions, Object.fromEntries(crew.map((p) => [p, { beat: 'pl-3b2cc69c', spot: null }])), 'where the crew went is kept');
    await wait(150);
    assert.deepStrictEqual(again.calls, []);
    assert.deepStrictEqual(fingerprint(vault), before.vault);
    assert.strictEqual(fs.statSync(logFile).mtimeMs, before.mtime, 'the log is not rewritten');
    await b.close();

    // the state write after the filing was lost: the vault still says it is filed
    const lost = JSON.parse(fs.readFileSync(b.stateFile, 'utf8'));
    delete lost.filed;
    fs.writeFileSync(b.stateFile, JSON.stringify(lost));
    const third = tableFiler(vault);
    const c = await startRec(vault, { runFileLog: third.runFileLog });
    assert.strictEqual((await req(c.port, 'GET', '/api/model')).json.session.filed, true);
    await waitFor(() => savedState(c).filed && savedState(c).filed.index === idx);
    await jot(c, 'Odalys sends word.');
    await waitFor(() => logHas(vault, 'The Lamp Fair', /Odalys sends word\./));
    assert.deepStrictEqual(third.calls, []);
    assert.deepStrictEqual(session15(vault), ['Session 15 - The Lamp Fair - Table Log.md', 'Session 15 - The Lamp Fair.md']);
    await c.close();

    // a log left behind the state (the skeleton again) is brought up to date at start, still with no filing
    // (every section cut, as filed: the crew's move put sections before ## Log too)
    fs.writeFileSync(logFile, fs.readFileSync(logFile, 'utf8').replace(/\n## [\s\S]*$/, '\n## Log\n'));
    const fourth = tableFiler(vault);
    await startRec(vault, { runFileLog: fourth.runFileLog });
    await waitFor(() => logHas(vault, 'The Lamp Fair', /Odalys sends word\./));
    assert.deepStrictEqual(fourth.calls, []);
  });

  it('a failed filing is reported and retried', async () => {
    const vault = recVault();
    const f = tableFiler(vault, { failFirst: true });
    const run = await startRec(vault, { runFileLog: f.runFileLog });
    const sse = listen(run.port);
    try {
      await jot(run, 'The crew lands.');
      const ev = await waitFor(() => sse.events.find((e) => e.event === 'record-failed'));
      assert.match(ev.data.error, /the vault was busy/);
      await waitFor(() => logHas(vault, '29 Nov 2026', /The crew lands\./));
      assert.strictEqual(f.calls.length, 2, 'retried on the timer');
      await waitFor(() => sse.events.find((e) => e.event === 'record-ok'));
    } finally { sse.close(); }
  });

  it('a filing that wrote and then timed out is taken from the refusal that follows: no second index', async () => {
    const vault = recVault();
    const f = tableFiler(vault, { writeThenTimeOut: true });
    const run = await startRec(vault, { runFileLog: f.runFileLog });
    await title(run, 'The Lamp Fair');
    await jot(run, 'The crew lands.');
    await waitFor(() => logHas(vault, 'The Lamp Fair', /The crew lands\./));
    assert.strictEqual(f.calls.length, 2);
    assert.deepStrictEqual(session15(vault), ['Session 15 - The Lamp Fair - Table Log.md', 'Session 15 - The Lamp Fair.md']);
    assert.strictEqual((await req(run.port, 'GET', '/api/model')).json.session.filed, true);
  });

  // Task 12, F5: a server that died while its filing ran, restarted before the filing ended: the pick found no index, so
  // the fresh server is not unsure. Its first action's refusal names the index and log the old filing made: adopted.
  it('a fresh server after a filing finished behind its back files nothing twice and is not refused', async () => {
    const vault = recVault();
    const f = tableFiler(vault);
    const lines = [];
    const run = await startRec(vault, { runFileLog: f.runFileLog, deps: { log: (l) => lines.push(l) } });
    // the old server's child finishes now, under the date title the fresh server would use too
    await f.runFileLog([...CMD, '--title=29 Nov 2026', '--play-date', '2026-11-29']);
    await jot(run, 'The crew lands.');
    await waitFor(() => logHas(vault, '29 Nov 2026', /The crew lands\./));
    assert.deepStrictEqual(session15(vault), ['Session 15 - 29 Nov 2026 - Table Log.md', 'Session 15 - 29 Nov 2026.md']);
    assert.strictEqual((await req(run.port, 'GET', '/api/model')).json.session.filed, true);
    assert.ok(!lines.some((l) => /could not be written/.test(l)), lines.join('\n'));
    await jot(run, 'Odalys sends word.');
    await waitFor(() => logHas(vault, '29 Nov 2026', /Odalys sends word\./));
    assert.strictEqual(f.calls.length, 2, 'the old filing and one refused try');
  });

  it('a stop with a filing retry pending waits for the filing that last try starts: no child outlives the sheet', async () => {
    const vault = recVault();
    const lines = [];
    const calls = [];
    const f = tableFiler(vault);
    // the first filing fails as a crash (a Ctrl+C reaching the child); the retry is a minute off, so only close() runs it
    const runFileLog = async (cmd) => {
      calls.push(cmd);
      if (calls.length === 1) return { ok: false, why: 'stopped by SIGINT' };
      await wait(400);
      return f.runFileLog(cmd);
    };
    const run = await startRec(vault, { runFileLog, deps: { recordRetryMs: [60000], log: (l) => lines.push(l) } });
    await jot(run, 'The crew lands.');
    await waitFor(() => lines.some((l) => /stopped by SIGINT/.test(l)));
    await run.close();
    assert.strictEqual(calls.length, 2, 'the last try ran');
    assert.ok(logHas(vault, '29 Nov 2026', /The crew lands\./), 'and finished before close() resolved');
    assert.ok(lines.includes("Finishing the session's filing before stopping…"), lines.join('\n'));
    // Task 12: what that filing wrote to the state lands too (it ended after the last write was due)
    const saved = savedState(run);
    assert.strictEqual(saved.filed && saved.filed.index, `${S15}/Session 15 - 29 Nov 2026.md`);
    assert.ok(saved.recordHash, 'the record hash is saved');
  });

  // Task 12 (Task 7's deferred minor): a filing that the stop's own last write starts ends after it; its `filed` and
  // `recordHash` still reach the state file before close() resolves.
  it('a filing the last write starts at the stop saves its filed and recordHash', async () => {
    const vault = recVault();
    const f = tableFiler(vault, { delayMs: 200 });
    let n = 0;
    // the first try is refused, so the next action waits for the save delay, and only the stop writes it
    const runFileLog = async (cmd) => {
      n++;
      if (n === 1) return { ok: false, refused: true, why: 'no chapter note', out: 'ERROR\t\t\tno chapter note\n' };
      return f.runFileLog(cmd);
    };
    const run = await startRec(vault, { runFileLog, deps: { delayMs: 60000 } });
    await jot(run, 'First.');
    await waitFor(() => n === 1);
    await wait(50);
    await jot(run, 'The crew lands.');
    await wait(50);
    assert.strictEqual(n, 1, 'nothing filed before the stop');
    await run.close();
    assert.strictEqual(n, 2, 'the stop filed it');
    assert.ok(logHas(vault, '29 Nov 2026', /The crew lands\./));
    const saved = savedState(run);
    assert.strictEqual(saved.filed && saved.filed.index, `${S15}/Session 15 - 29 Nov 2026.md`);
    assert.ok(saved.recordHash, 'the record hash is saved');
  });

  // CodeRabbit #895: once the sheet is stopping, a change is refused, never answered 200 and then left out of the saved
  // state. The page keeps a refused change queued and sends it to the next start.
  it('a change sent while the sheet stops is refused, not acknowledged and lost', async () => {
    const vault = recVault();
    const f = tableFiler(vault);
    let release;
    const hold = new Promise((r) => { release = r; });
    const runFileLog = async (cmd) => { await hold; return f.runFileLog(cmd); };
    const run = await startRec(vault, { runFileLog });
    await jot(run, 'The crew lands.');
    await waitFor(() => JSON.stringify(savedState(run)).includes('The crew lands.'));
    const stopping = run.close();
    const late = await jot(run, 'Odalys sends word.');
    assert.strictEqual(late.status, 503);
    assert.match(late.json.error, /stopping/);
    const got = run.store.get();
    const put = await req(run.port, 'PUT', '/api/state', { body: { stateId: run.stateId, base: got.rev, state: { ...got.state, title: 'Late' } } });
    assert.strictEqual(put.status, 503);
    release();
    await stopping;
    const saved = savedState(run);
    assert.ok(!JSON.stringify(saved).includes('Odalys sends word.'), 'the refused jot is not in the state');
    assert.notStrictEqual(saved.title, 'Late');
    assert.ok(logHas(vault, '29 Nov 2026', /The crew lands\./), 'the filing the stop waited for ended');
  });

  // Task 12, F4: a filing over its time gets SIGINT first, so a Python batch rolls back (KeyboardInterrupt); SIGTERM only
  // when the child is still alive after the grace, and SIGKILL a grace after that (CodeRabbit #895). The filing ends when
  // the child does, never before. A real child stands in for gma table-file. The server's timers are the test's (mocked
  // setTimeout), so a signal is sent only once the child says its handlers are in: a loaded machine cannot race them.
  describe('a filing over its time', { skip: process.platform === 'win32' }, () => {
    const childCmd = (marks, { onInt, onTerm }) => ({ cmd: [process.execPath, '-e', `const fs = require('fs'); const m = ${JSON.stringify(marks)};
      process.on('SIGINT', () => { fs.appendFileSync(m, 'SIGINT\\n'); ${onInt} });
      process.on('SIGTERM', () => { fs.appendFileSync(m, 'SIGTERM\\n'); ${onTerm} });
      fs.appendFileSync(m, 'ready ' + process.pid + '\\n');
      setInterval(() => {}, 1000);`, '--'], takesTitle: true });
    const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
    // polled on setImmediate and the wall clock: setTimeout is the test's
    async function until(fn, ms = 5000) {
      const t0 = Date.now();
      for (;;) {
        const v = fn();
        if (v) return v;
        if (Date.now() - t0 > ms) throw new Error('timed out waiting');
        await new Promise((r) => { setImmediate(r); });
      }
    }
    async function overTime(t, { onInt, onTerm }) {
      const vault = recVault();
      const marks = path.join(vault, '_marks.txt');
      const marksNow = () => (fs.existsSync(marks) ? fs.readFileSync(marks, 'utf8').split('\n').filter(Boolean) : []);
      const lines = [];
      t.mock.timers.enable({ apis: ['setTimeout'] });
      const run = await startRec(vault, { fileLog: childCmd(marks, { onInt, onTerm }), deps: { fileLogTimeoutMs: 150, fileLogGraceMs: 300, recordRetryMs: [60000], log: (l) => lines.push(l) } });
      await jot(run, 'The crew lands.');
      const ready = await until(() => marksNow().find((l) => l.startsWith('ready ')));
      const pid = Number(ready.split(' ')[1]);
      t.after(() => { try { process.kill(pid, 'SIGKILL'); } catch { /* gone */ } });
      const stopped = () => lines.some((l) => /took over 0\.15 s and was stopped/.test(l));
      const step = async (ms, mark) => {
        t.mock.timers.tick(ms);
        if (mark) await until(() => marksNow().includes(mark) || !alive(pid));
      };
      return { run, marksNow, pid, stopped, step };
    }

    it('one that ends on SIGINT gets no SIGTERM', async (t) => {
      const o = await overTime(t, { onInt: 'process.exit(130);', onTerm: 'process.exit(143);' });
      await o.step(150, 'SIGINT');
      await until(o.stopped);
      t.mock.timers.tick(1000);
      assert.deepStrictEqual(o.marksNow().slice(1), ['SIGINT']);
      t.mock.timers.reset();
      await o.run.close();
    });

    it('one that stays after SIGINT gets SIGTERM a grace later', async (t) => {
      const o = await overTime(t, { onInt: '/* stays */', onTerm: 'process.exit(143);' });
      await o.step(150, 'SIGINT');
      assert.ok(!o.stopped(), 'the filing waits for the rollback');
      await o.step(300, 'SIGTERM');
      await until(o.stopped);
      assert.deepStrictEqual(o.marksNow().slice(1), ['SIGINT', 'SIGTERM']);
      t.mock.timers.reset();
      await o.run.close();
    });

    it('one that stays after SIGTERM too is killed, and the filing ends only once it is gone', async (t) => {
      const o = await overTime(t, { onInt: '/* stays */', onTerm: '/* stays */' });
      await o.step(150, 'SIGINT');
      await o.step(300, 'SIGTERM');
      assert.ok(alive(o.pid));
      t.mock.timers.tick(300);
      await until(() => o.stopped() || !alive(o.pid));
      assert.ok(!alive(o.pid) || !o.stopped(), 'the filing ended while its child was still running');
      await until(o.stopped);
      assert.ok(!alive(o.pid), 'the child is gone');
      t.mock.timers.reset();
      await o.run.close();
    });
  });

  it('a runFileLog that throws at once does not leave the filing stuck', async () => {
    const vault = recVault();
    const f = tableFiler(vault);
    let n = 0;
    const runFileLog = (cmd) => { n++; if (n === 1) throw new Error('spawn EAGAIN'); return f.runFileLog(cmd); };
    const run = await startRec(vault, { runFileLog });
    await jot(run, 'The crew lands.');
    await waitFor(() => logHas(vault, '29 Nov 2026', /The crew lands\./));
    assert.strictEqual(n, 2, 'retried on the timer');
  });

  it('a title typed while the filing runs is not shown as the filed name', async () => {
    const vault = recVault();
    const f = tableFiler(vault, { delayMs: 500 });
    const run = await startRec(vault, { runFileLog: f.runFileLog });
    await title(run, 'The Lamp Fair');
    await jot(run, 'The crew lands.');
    await waitFor(() => f.calls.length === 1);
    await title(run, 'Too Late');
    await waitFor(() => logHas(vault, 'The Lamp Fair', /The crew lands\./));
    const m = (await req(run.port, 'GET', '/api/model')).json;
    assert.strictEqual(m.session.title, 'Session 15 - The Lamp Fair');
    assert.strictEqual(f.calls.length, 1);
  });

  it('a page PUT before filing keeps the title rule: trimmed, at most 80 characters', async () => {
    const vault = recVault();
    const run = await startRec(vault, { runFileLog: tableFiler(vault).runFileLog });
    const got = (await req(run.port, 'GET', '/api/state')).json;
    const put = await req(run.port, 'PUT', '/api/state', { body: { stateId: got.stateId, base: got.rev, state: { ...got.state, title: `  ${'y'.repeat(100)}  ` } } });
    assert.strictEqual(put.status, 200);
    assert.strictEqual((await req(run.port, 'GET', '/api/state')).json.state.title, 'y'.repeat(80));
  });

  it('a Plan session filing writes no filed into its state', async () => {
    const vault = copyOf();
    const session = pickSession(listSessions(vault), 'Session 03 - Next', vault).session;
    const stem = path.basename(session.index, '.md');
    const runFileLog = () => {
      const rel = `${path.dirname(session.index)}/${stem} - Table Log.md`;
      fs.writeFileSync(path.join(vault, rel), `---\ntype: session-table-log\nsession: "[[${stem}]]"\n---\n\n# ${stem} - Table Log\n\n## Log\n`);
      const idx = path.join(vault, session.index);
      fs.writeFileSync(idx, fs.readFileSync(idx, 'utf8').replace(/^type: session$/m, `type: session\ndocuments:\n  table_log: "[[${stem} - Table Log]]"`));
      return { ok: true };
    };
    const t = createTableServer({ vaultPath: vault, session, fileLog: ['gma'], deps: { delayMs: 20, retryMs: [20], runFileLog } });
    const port = await listenLocal(t.server, 0);
    const run = { ...t, port, session, stateId: stateIdOf(session) };
    servers.push(run);
    await act(run, [{ type: 'jot', id: 'p-1', text: 'The party camps.' }]);
    const logFile = path.join(vault, path.dirname(session.index), `${stem} - Table Log.md`);
    await waitFor(() => fs.existsSync(logFile) && /The party camps\./.test(fs.readFileSync(logFile, 'utf8')));
    await wait(100);
    assert.strictEqual((await req(port, 'GET', '/api/state')).json.state.filed, null);
  });

  it('a page PUT never clears filed', async () => {
    const vault = recVault();
    const f = tableFiler(vault);
    const run = await startRec(vault, { runFileLog: f.runFileLog });
    const stale = (await req(run.port, 'GET', '/api/state')).json; // the page's copy, from before the filing
    await jot(run, 'The crew lands.');
    await waitFor(() => savedState(run).filed);
    const now = (await req(run.port, 'GET', '/api/state')).json;
    const put = await req(run.port, 'PUT', '/api/state', { body: { stateId: now.stateId, base: now.rev, state: { ...now.state, filed: stale.state.filed, title: 'Renamed' } } });
    assert.strictEqual(put.status, 200);
    const after = (await req(run.port, 'GET', '/api/state')).json.state;
    assert.ok(after.filed && after.filed.index, 'filed stands');
    assert.strictEqual(after.title, '', 'the title is not changed once filed');
  });

  it('an index that appeared meanwhile gets the log beside it (Review Focus 4, the real gma table-file)', async (t) => {
    if (spawnSync('python3', ['--version']).error) { t.skip('python3 is not installed: the real gma table-file cannot run'); return; }
    const vault = recVault();
    const run = await startRec(vault, { fileLog: { cmd: ['python3', GMA, 'table-file', vault, '--number', '15', '--chapter', 'Chapter 3'], takesTitle: true } });
    assert.strictEqual((await req(run.port, 'GET', '/api/model')).json.session.index, null);
    // prep files Session 15 in another window, mid-play
    const prep = spawnSync('python3', [GMA, 'vault-write', vault, 'session-new', '--number', '15', '--title=Prepped', '--chapter', 'Chapter 3', '--upcoming', '--created-by', 'manual', '--write'], { encoding: 'utf8' });
    assert.strictEqual(prep.status, 0, prep.stdout + prep.stderr);
    await title(run, 'Something Else');
    await jot(run, 'The crew lands at Dock Row.');
    const idx = `${S15}/Session 15 - Prepped.md`;
    await waitFor(() => logHas(vault, 'Prepped', /The crew lands at Dock Row\./), 30000);
    assert.deepStrictEqual(session15(vault), ['Session 15 - Prepped - Table Log.md', 'Session 15 - Prepped.md'], 'no second index');
    const m = (await req(run.port, 'GET', '/api/model')).json;
    assert.strictEqual(m.session.index, idx);
    assert.strictEqual(m.session.filed, true);
    assert.strictEqual(m.session.title, 'Session 15 - Prepped', 'named as the vault filed it');
    await waitFor(() => savedState(run).filed && savedState(run).filed.index === idx);
    assert.match(fs.readFileSync(path.join(vault, idx), 'utf8'), /table_log: "\[\[Session 15 - Prepped - Table Log\]\]"/);
  });

  it('an index prep files in another chapter meanwhile gets the log beside it, no second index (#894, the real gma table-file)', async (t) => {
    if (spawnSync('python3', ['--version']).error) { t.skip('python3 is not installed: the real gma table-file cannot run'); return; }
    const vault = recVault();
    const run = await startRec(vault, { fileLog: { cmd: ['python3', GMA, 'table-file', vault, '--number', '15', '--chapter', 'Chapter 3'], takesTitle: true } });
    assert.strictEqual((await req(run.port, 'GET', '/api/model')).json.session.index, null);
    // prep, mid-play, starts a new chapter and files tonight as its Session 1
    fs.mkdirSync(path.join(vault, 'Chapters', 'Chapter 4'), { recursive: true });
    fs.writeFileSync(path.join(vault, 'Chapters', 'Chapter 4', 'Chapter 4.md'), '---\ntype: chapter\nstatus: active\n---\n\n# Chapter 4\n');
    const prep = spawnSync('python3', [GMA, 'vault-write', vault, 'session-new', '--number', '1', '--title=New Leaf', '--chapter', 'Chapter 4', '--upcoming', '--created-by', 'manual', '--write'], { encoding: 'utf8' });
    assert.strictEqual(prep.status, 0, prep.stdout + prep.stderr);
    const idx = prep.stdout.split(/\r?\n/).map((l) => l.split('\t')).find((r) => r[0] === 'CREATED' && /Session 01 - New Leaf\.md$/.test(r[1]))[1];
    await title(run, 'Something Else');
    await jot(run, 'The crew lands at Dock Row.');
    await waitFor(() => { const m = /^(.*)\.md$/.exec(idx); const log = path.join(vault, `${m[1]} - Table Log.md`); return fs.existsSync(log) && /The crew lands at Dock Row\./.test(fs.readFileSync(log, 'utf8')); }, 30000);
    assert.deepStrictEqual(session15(vault), [], 'no Chapter 3 Session 15 index');
    const m = (await req(run.port, 'GET', '/api/model')).json;
    assert.strictEqual(m.session.index, idx);
    assert.strictEqual(m.session.title, 'Session 01 - New Leaf', 'named as prep filed it');
  });

  it('an index that was in the vault when the sheet opened is never taken as tonight\'s (#894)', async () => {
    const vault = recVault();
    const f = tableFiler(vault);
    const run = await startRec(vault, { runFileLog: f.runFileLog });
    await jot(run, 'The crew lands.');
    await waitFor(() => f.calls.length === 1);
    assert.ok(!f.calls[0].includes('--beside'), `no --beside: ${f.calls[0].join(' ')}`);
  });

  it('a vault that cannot be read as the sheet opens never has an older index taken as tonight\'s (#894)', async () => {
    const vault = recVault();
    const f = tableFiler(vault);
    // the scan at open fails; the next one finds an unlogged index that may have been there all along
    let scans = 0;
    const listSessionsStub = () => {
      if (++scans === 1) throw new Error('the vault was busy');
      return [{ index: 'Chapters/Chapter 3/Session 9 - Old.md', label: 'Session 9', open: true, plan: 'Chapters/Chapter 3/Session 9 - Old - Plan.md' }];
    };
    const run = await startRec(vault, { runFileLog: f.runFileLog, deps: { listSessions: listSessionsStub } });
    await jot(run, 'The crew lands.');
    await waitFor(() => f.calls.length === 1);
    assert.ok(scans >= 1, 'the sheet scanned the vault as it opened');
    assert.ok(!f.calls[0].includes('--beside'), `no --beside: ${f.calls[0].join(' ')}`);
  });

  it('a title the vault cannot use files under the open date, and record-filed says so (D8, the real gma table-file)', async (t) => {
    if (spawnSync('python3', ['--version']).error) { t.skip('python3 is not installed: the real gma table-file cannot run'); return; }
    const vault = recVault();
    const run = await startRec(vault, { fileLog: { cmd: ['python3', GMA, 'table-file', vault, '--number', '15', '--chapter', 'Chapter 3'], takesTitle: true } });
    const sse = listen(run.port);
    try {
      await title(run, 'A/B');
      await jot(run, 'The crew lands.');
      await waitFor(() => logHas(vault, '29 Nov 2026', /The crew lands\./), 30000);
      assert.deepStrictEqual(session15(vault), ['Session 15 - 29 Nov 2026 - Table Log.md', 'Session 15 - 29 Nov 2026.md']);
      const ev = await waitFor(() => sse.events.find((e) => e.event === 'record-filed'));
      assert.strictEqual(ev.data.title, '29 Nov 2026');
      assert.strictEqual(ev.data.index, `${S15}/Session 15 - 29 Nov 2026.md`);
      assert.strictEqual((await req(run.port, 'GET', '/api/model')).json.session.title, 'Session 15 - 29 Nov 2026');
    } finally { sse.close(); }
  });
});

// #919: the vault's open threads, from gma's session-context --threads --json (the answer pasted from a real run on
// the Dead Air test vault): asked once a night, again on ?fresh=1; with no command, or a failing one, it says why
describe('the open threads (#919)', () => {
  const REAL = fs.readFileSync(path.join(__dirname, 'fixtures', 'threads', 'dead-air-threads.json'), 'utf8');
  it('runs the threads command once, then again on fresh; no command says so; a failure is said', async () => {
    const calls = [];
    const runThreads = async (cmd) => { calls.push(cmd); return { ok: true, out: REAL }; };
    const run = await start(copyOf(), undefined, { threadsCmd: ['gma', 'session-context', 'v', '--threads', '--json'], deps: { runThreads } });
    const a = (await req(run.port, 'GET', '/api/threads')).json;
    assert.strictEqual(a.threads.shared.length, 3);
    assert.deepStrictEqual(a.threads.pcs.map((p) => p.name), ['Callum Ashdown', 'Morwenna Trevithick', 'Priya Raman-Hughes']);
    await req(run.port, 'GET', '/api/threads');
    assert.strictEqual(calls.length, 1, 'asked once');
    await req(run.port, 'GET', '/api/threads?fresh=1');
    assert.strictEqual(calls.length, 2, 'fresh asks again');
    assert.deepStrictEqual(calls[0], ['gma', 'session-context', 'v', '--threads', '--json']);
    const none = await start(copyOf());
    assert.deepStrictEqual((await req(none.port, 'GET', '/api/threads')).json, { threads: null, why: 'no-cmd' });
    const bad = await start(copyOf(), undefined, { threadsCmd: ['x'], deps: { runThreads: async () => ({ ok: false, why: 'exit 2' }) } });
    assert.deepStrictEqual((await req(bad.port, 'GET', '/api/threads')).json, { threads: null, why: 'exit 2' });
    const junk = await start(copyOf(), undefined, { threadsCmd: ['x'], deps: { runThreads: async () => ({ ok: true, out: 'not json' }) } });
    assert.match((await req(junk.port, 'GET', '/api/threads')).json.why, /did not print JSON/);
    // a real command that crashes as Python does: the reason is the traceback's last line (PRENTICE #919 review 3)
    const crash = `process.stderr.write('Traceback (most recent call last):\\n  File "x.py", line 1\\nValueError: no vault here\\n'); process.exit(1)`;
    const py = await start(copyOf(), undefined, { threadsCmd: [process.execPath, '-e', crash] });
    assert.deepStrictEqual((await req(py.port, 'GET', '/api/threads')).json, { threads: null, why: 'ValueError: no vault here' });
    // a warning before the traceback: still the traceback's last line (#932 review)
    const warned = `process.stderr.write('UserWarning: an old setting\\nTraceback (most recent call last):\\n  File "x.py", line 1\\nValueError: no vault here\\n'); process.exit(1)`;
    const pw = await start(copyOf(), undefined, { threadsCmd: [process.execPath, '-e', warned] });
    assert.deepStrictEqual((await req(pw.port, 'GET', '/api/threads')).json, { threads: null, why: 'ValueError: no vault here' });
  });
});

// #915: a note comes with its connections, the player site's model (its tabs and groups) over the whole vault, the
// GM's view: a relationship in the frontmatter, and the notes whose text links it
describe('a note\'s connections (#915)', () => {
  it('/api/note carries the connections: a relationship by its group, a link back as a mention', async () => {
    const dir = copyOf();
    const ash = path.join(dir, ASH);
    fs.writeFileSync(ash, fs.readFileSync(ash, 'utf8').replace(/^---(\r?\n)/, (m, nl) => `---${nl}relationships:${nl}  - target: "[[Lucan Grey]]"${nl}    type: allied_with${nl}`));
    const run = await start(dir);
    const r = (await req(run.port, 'GET', `/api/note?path=${encodeURIComponent(ASH)}`)).json;
    const people = r.connections.tabs.find((t) => t.id === 'people');
    assert.ok(people, JSON.stringify(r.connections));
    const items = people.groups.flatMap((g) => g.items.map((it) => [g.label, it.title, it.outputPath]));
    assert.ok(items.some(([, title, out]) => title === 'Lucan Grey' && out === 'Characters/NPCs/Lucan Grey.md'), JSON.stringify(items));
    const lucan = (await req(run.port, 'GET', `/api/note?path=${encodeURIComponent('Characters/NPCs/Lucan Grey.md')}`)).json;
    const back = lucan.connections.tabs.flatMap((t) => t.groups.flatMap((g) => g.items)).some((it) => it.outputPath === ASH);
    assert.ok(back, 'Brother Ash shows on Lucan Grey too');
  });

  it('as the player site: a link by folder path, a session\'s Appearing from its Wrap-Up, a chapter\'s Sessions (#915 review)', async () => {
    const dir = copyOf();
    const S1 = 'Chapters/Chapter 1/Sessions/Session 01/';
    const HUB = S1 + 'Session 01 - The Start.md';
    const WRAP = S1 + 'Session 01 - The Start - Wrap-Up.md';
    fs.appendFileSync(path.join(dir, WRAP), '\n[[Characters/NPCs/Lucan Grey]] turned up at the gate.\n');
    const run = await start(dir);
    const note = async (rel) => (await req(run.port, 'GET', `/api/note?path=${encodeURIComponent(rel)}`)).json.connections;
    const all = (c) => c.tabs.flatMap((t) => t.groups.flatMap((g) => g.items.map((it) => ({ group: g.label, ...it }))))
      .concat(c.mentions.flatMap((g) => g.items.map((it) => ({ group: g.label, ...it }))));
    // a link written with the note's folder finds it: the Wrap-Up is among Lucan Grey's connections
    const lucan = all(await note('Characters/NPCs/Lucan Grey.md'));
    assert.ok(lucan.some((it) => it.outputPath === WRAP || it.outputPath === HUB), JSON.stringify(lucan));
    // the session index, paired with its Wrap-Up, lists who appeared in the Wrap-Up
    const hub = all(await note(HUB));
    assert.ok(hub.some((it) => it.outputPath === 'Characters/NPCs/Lucan Grey.md'), JSON.stringify(hub));
    // the chapter lists its sessions
    const ch = all(await note('Chapters/Chapter 1/Chapter 1.md'));
    assert.ok(ch.some((it) => it.outputPath === HUB), JSON.stringify(ch));
  });
});

// Flicking isn't an event (one run sheet spec 5.8): the last thing put up in a night, with nothing after it, still reaches
// the Table Log once it has stayed up the grace time: the server re-writes the record then.
describe('the record catches up with the grace time', () => {
  const YAML = require('yaml');
  const NOTE = "Chapters/Chapter 1/Props/Ash's Note.md";

  it('a handout left up with no later action is handed over once the grace time passes', async () => {
    const vault = copyOf();
    const cfgPath = path.join(vault, '_meta', 'vault-config.yaml');
    const cfg = YAML.parse(fs.readFileSync(cfgPath, 'utf8'));
    cfg.vault = { ...(cfg.vault || {}), run_sheet: { ...((cfg.vault || {}).run_sheet || {}), counts_after_seconds: 1 } };
    fs.writeFileSync(cfgPath, YAML.stringify(cfg));
    // a handout with a picture: one without is never seen behind a panel (players.js puts the place there instead)
    const notePath = path.join(vault, ...NOTE.split('/'));
    fs.writeFileSync(notePath, fs.readFileSync(notePath, 'utf8').replace(/prop_kind: document(\r?\n)/, 'prop_kind: document$1portrait: "ash-note.png"$1'));
    fs.mkdirSync(path.join(vault, '_attachments'), { recursive: true });
    fs.writeFileSync(path.join(vault, '_attachments', 'ash-note.png'), Buffer.from('89504e470d0a1a0a', 'hex'));
    const run = await start(vault);
    const { model } = (await req(run.port, 'GET', '/api/model')).json;
    assert.ok((model.showableDocs || []).includes(NOTE), 'the fixture offers the handout to Show');
    assert.ok(model.docNotes[NOTE].portrait, 'the handout has a picture');
    const gate = model.beats[0];
    const r = await req(run.port, 'POST', '/api/actions', { body: { stateId: run.stateId, base: 0, clientId: 'g1', actions: [
      { type: 'move', id: 'g1-1', pc: 'Characters/PCs/Ada Moss.md', to: { beat: gate.key, spot: null, title: gate.title } },
      { type: 'backdrop', id: 'g1-2', group: gate.key, note: NOTE },
    ] } });
    assert.strictEqual(r.status, 200);
    const handed = () => /## Handouts handed over\n\n- \[\[/.test(logLf(vault));
    // a placing not yet past the grace time is setting up (#1024): nothing is filed at once, and the re-write at the grace
    // time files the log with the placing and the handout together
    assert.ok(!handed(), 'not past grace yet');
    await waitFor(handed, 4000);
    assert.match(logLf(vault), /## Last placed at the table\n\n- \[\[Ada Moss\]\]/);
    assert.match(logLf(vault), /## Handouts handed over\n\n- \[\[[^\]]*Ash's Note\]\]\n/);
  });
});

describe('the record\'s catch-up counts only what is still up', () => {
  const YAML = require('yaml');
  const NOTE = "Chapters/Chapter 1/Props/Ash's Note.md";

  it('a handout taken down before the grace time, with that not saved yet, is not credited by the catch-up', async () => {
    const vault = copyOf();
    const cfgPath = path.join(vault, '_meta', 'vault-config.yaml');
    const cfg = YAML.parse(fs.readFileSync(cfgPath, 'utf8'));
    cfg.vault = { ...(cfg.vault || {}), run_sheet: { ...((cfg.vault || {}).run_sheet || {}), counts_after_seconds: 1 } };
    fs.writeFileSync(cfgPath, YAML.stringify(cfg));
    const notePath = path.join(vault, ...NOTE.split('/'));
    fs.writeFileSync(notePath, fs.readFileSync(notePath, 'utf8').replace(/prop_kind: document(\r?\n)/, 'prop_kind: document$1portrait: "ash-note.png"$1'));
    fs.mkdirSync(path.join(vault, '_attachments'), { recursive: true });
    fs.writeFileSync(path.join(vault, '_attachments', 'ash-note.png'), Buffer.from('89504e470d0a1a0a', 'hex'));
    // a slow save: the take-down below is still unsaved when the catch-up fires, a second after the handout went up
    const run = await start(vault, 'Session 02 - The Test', { deps: { delayMs: 600 } });
    const { model } = (await req(run.port, 'GET', '/api/model')).json;
    const gate = model.beats[0];
    const send = (base, actions) => req(run.port, 'POST', '/api/actions', { body: { stateId: run.stateId, base, clientId: 'g1', actions } });
    let r = await send(0, [
      { type: 'move', id: 'g1-1', pc: 'Characters/PCs/Ada Moss.md', to: { beat: gate.key, spot: null, title: gate.title } },
    ]);
    assert.strictEqual(r.status, 200);
    // her placing counts after the grace time (#1024), and that files the log: the record is written and saved
    await waitFor(() => /## Last placed at the table\n\n- \[\[Ada Moss\]\]/.test(logLf(vault)), 4000);
    // any save the placing left pending lands first, so the handout's own save is a full 600 ms after it goes up
    await wait(700);
    // the handout goes up and is saved while it is still up (the saved state has it open), before the grace time
    const stateFile = path.join(tableDir(vault), `${run.stateId}.json`);
    r = await send(run.store.get().rev, [{ type: 'backdrop', id: 'g1-2', group: gate.key, note: NOTE }]);
    assert.strictEqual(r.status, 200);
    const upRev = run.store.get().rev;
    await waitFor(() => JSON.parse(fs.readFileSync(stateFile, 'utf8')).rev >= upRev, 4000);
    // then it comes down before the grace time, and that take-down is not saved yet (a save takes 600 ms) when the catch-up
    // fires at the grace time: only the catch-up's own flush of it keeps the handout from being credited
    r = await send(run.store.get().rev, [{ type: 'backdrop', id: 'g1-3', group: gate.key, note: null }]);
    assert.strictEqual(r.status, 200);
    const downRev = run.store.get().rev;
    assert.ok(JSON.parse(fs.readFileSync(stateFile, 'utf8')).rev < downRev, 'the take-down is not saved yet');
    await wait(1800);
    assert.ok(!/## Handouts handed over\n\n- \[\[/.test(logLf(vault)), logLf(vault));
  });
});

// A scene made at the table is deleted only if it was not played tonight, judged by the vault's grace time, never the page's
// (Task 7 fix round 2): a stale page sends none, a tampered one any number.
describe('sceneDelete is judged by the vault\'s grace time', () => {
  const YAML = require('yaml');
  const graceOf = (vault, seconds) => {
    const cfgPath = path.join(vault, '_meta', 'vault-config.yaml');
    const cfg = YAML.parse(fs.readFileSync(cfgPath, 'utf8'));
    cfg.vault = { ...(cfg.vault || {}), run_sheet: { ...((cfg.vault || {}).run_sheet || {}), counts_after_seconds: seconds } };
    fs.writeFileSync(cfgPath, YAML.stringify(cfg));
  };
  // a scene from a typed name, up `upFor` seconds by the server's clock (its own requests: the up time counts what the
  // players saw, from the server's receipt), then down; then the delete the page sends
  async function upThenDelete(seconds, upFor, del) {
    const vault = copyOf();
    graceOf(vault, seconds);
    let clock = Date.now();
    const run = await start(vault, undefined, { deps: { now: () => new Date(clock) } });
    const key = 'pn-d1-1';
    let r = await req(run.port, 'POST', '/api/actions', { body: { stateId: run.stateId, base: 0, clientId: 'd1', actions: [
      { type: 'sceneNew', id: 'd1-1', name: 'The Old Mill' },
      { type: 'sceneUp', id: 'd1-2', key },
    ] } });
    assert.strictEqual(r.status, 200);
    assert.deepStrictEqual(r.json.rejected, []);
    clock += upFor * 1000;
    r = await req(run.port, 'POST', '/api/actions', { body: { stateId: run.stateId, base: r.json.rev, clientId: 'd1', actions: [{ type: 'sceneDown', id: 'd1-3', key }] } });
    assert.deepStrictEqual(r.json.rejected, []);
    r = await req(run.port, 'POST', '/api/actions', { body: { stateId: run.stateId, base: r.json.rev, clientId: 'd1', actions: [{ type: 'sceneDelete', id: 'd1-4', key, ...del }] } });
    assert.strictEqual(r.status, 200);
    return { key, r };
  }

  it('a page that sends a grace of 1e12 ms cannot delete a scene up past the vault\'s grace', async () => {
    const { key, r } = await upThenDelete(5, 10, { graceMs: 1e12 });
    assert.strictEqual(r.json.rejected.length, 1);
    assert.match(r.json.rejected[0].say, /party has been there tonight/);
    assert.ok(r.json.state.scenes[key], 'kept');
  });

  // the GM is never stopped (Ant, 2026-12-06): the same delete, confirmed, goes, the scene out of the record
  it('the same delete, confirmed, goes', async () => {
    const { key, r } = await upThenDelete(5, 10, { confirmed: true });
    assert.deepStrictEqual(r.json.rejected, []);
    assert.strictEqual(r.json.state.scenes[key], undefined);
    assert.ok(!(r.json.state.upTimes || {})[key], 'not counted as shown');
  });

  it('a page that sends no grace, on a 1 s vault, cannot delete a scene up 3 s', async () => {
    const { key, r } = await upThenDelete(1, 3, {});
    assert.strictEqual(r.json.rejected.length, 1);
    assert.match(r.json.rejected[0].say, /party has been there tonight/);
    assert.ok(r.json.state.scenes[key], 'kept');
  });

  it('a flick under the vault\'s grace is deleted, whatever grace the page sends', async () => {
    const { key, r } = await upThenDelete(60, 3, { graceMs: 0 });
    assert.deepStrictEqual(r.json.rejected, []);
    assert.strictEqual(r.json.state.scenes[key], undefined);
  });
});

// The grace time counts what the players saw (review fix): the up time runs from the server's receipt, so a show and a
// hide that reach it in one batch (a page back from a cut) count about 0 s whatever their click times; and time with the
// server stopped never counts (spec 5.8).
describe('the grace time counts what the players saw', () => {
  const SHOW = require('../lib/run-sheet/web/show');
  const key = 'pn-u1-1';
  const post = (run, base, actions) => req(run.port, 'POST', '/api/actions', { body: { stateId: run.stateId, base, clientId: 'u1', actions } });

  it('a show and a hide in one batch, six seconds apart by the page\'s clock, count nothing', async () => {
    const vault = copyOf();
    const clock = Date.now();
    const run = await start(vault, undefined, { deps: { now: () => new Date(clock) } });
    const ago = (sec) => new Date(clock - sec * 1000).toISOString();
    const r = await post(run, 0, [
      { type: 'sceneNew', id: 'u1-1', name: 'The Old Mill', at: ago(60) },
      { type: 'sceneUp', id: 'u1-2', key, at: ago(30) },
      { type: 'sceneDown', id: 'u1-3', key, at: ago(24) },
    ]);
    assert.deepStrictEqual(r.json.rejected, []);
    assert.ok(!SHOW.stayedUp(r.json.state, key, new Date(clock).toISOString()), JSON.stringify(r.json.state.upTimes));
    // the log keeps the click times
    assert.ok(r.json.state.scenes[key], 'made');
  });

  it('a scene left up across a stop and a start counts only the time a server was up', async () => {
    const vault = copyOf();
    let clock = Date.now();
    const deps = { now: () => new Date(clock) };
    let run = await start(vault, undefined, { deps });
    let r = await post(run, 0, [{ type: 'sceneNew', id: 'u1-1', name: 'The Old Mill' }, { type: 'sceneUp', id: 'u1-2', key }]);
    assert.deepStrictEqual(r.json.rejected, []);
    clock += 1000;
    await run.close();
    clock += 3600 * 1000; // the night after
    run = await start(vault, undefined, { deps });
    const got = (await req(run.port, 'GET', '/api/state')).json;
    const iso = () => new Date(clock).toISOString();
    assert.ok(!SHOW.stayedUp(got.state, key, iso()), JSON.stringify(got.state.upTimes));
    clock += 1000;
    r = await post(run, got.rev, [{ type: 'sceneDown', id: 'u1-3', key }]);
    assert.deepStrictEqual(r.json.rejected, []);
    assert.ok(!SHOW.stayedUp(r.json.state, key, iso()), JSON.stringify(r.json.state.upTimes));
    assert.strictEqual(r.json.state.upTimes[key].ms, 2000, 'a second before the stop and one after the start');
    r = await post(run, r.json.rev, [{ type: 'sceneDelete', id: 'u1-4', key }]);
    assert.deepStrictEqual(r.json.rejected, [], 'a flick, never played');
  });

  it('an action that arrives once close has begun is refused: no span reopens after the pause', async () => {
    const vault = copyOf();
    const run = await start(vault);
    let r = await post(run, 0, [{ type: 'sceneNew', id: 'u2-1', name: 'The Old Mill' }]);
    const closed = run.close();
    // sent while the close runs (it waits on the players' door, the threads and any filing before the store closes)
    r = await post(run, r.json.rev, [{ type: 'sceneUp', id: 'u2-2', key: 'pn-u2-1' }]).catch(() => ({ status: 'refused' }));
    assert.ok(r.status === 503 || r.status === 'refused', `refused: ${r.status}`);
    await closed;
    const saved = JSON.parse(fs.readFileSync(path.join(tableDir(vault), `${run.stateId}.json`), 'utf8'));
    assert.ok(!Object.values(saved.upTimes || {}).some((e) => e && e.since), JSON.stringify(saved.upTimes));
  });

  it('a crash keeps the up time to the last write: what the record listed stays listed after the restart', async () => {
    const YAML = require('yaml');
    const NOTE = "Chapters/Chapter 1/Props/Ash's Note.md";
    const vault = copyOf();
    const cfgPath = path.join(vault, '_meta', 'vault-config.yaml');
    const cfg = YAML.parse(fs.readFileSync(cfgPath, 'utf8'));
    cfg.vault = { ...(cfg.vault || {}), run_sheet: { ...((cfg.vault || {}).run_sheet || {}), counts_after_seconds: 1 } };
    fs.writeFileSync(cfgPath, YAML.stringify(cfg));
    const notePath = path.join(vault, ...NOTE.split('/'));
    fs.writeFileSync(notePath, fs.readFileSync(notePath, 'utf8').replace(/prop_kind: document(\r?\n)/, 'prop_kind: document$1portrait: "ash-note.png"$1'));
    fs.mkdirSync(path.join(vault, '_attachments'), { recursive: true });
    fs.writeFileSync(path.join(vault, '_attachments', 'ash-note.png'), Buffer.from('89504e470d0a1a0a', 'hex'));
    let offset = 0;
    const deps = { now: () => new Date(Date.now() + offset) };
    const a = await start(vault, undefined, { deps });
    const { model } = (await req(a.port, 'GET', '/api/model')).json;
    const gate = model.beats[0];
    let r = await post(a, 0, [
      { type: 'move', id: 'c1-1', pc: 'Characters/PCs/Ada Moss.md', to: { beat: gate.key, spot: null, title: gate.title } },
      { type: 'backdrop', id: 'c1-2', group: gate.key, note: NOTE },
    ]);
    assert.deepStrictEqual(r.json.rejected, []);
    const handed = () => /## Handouts handed over\n\n- \[\[/.test(logLf(vault));
    await waitFor(handed, 4000);
    await wait(100);
    // the files as a power cut leaves them: copied now, put back after a close (which would end the span itself)
    const stateFile = path.join(tableDir(vault), `${a.stateId}.json`);
    const logFile = path.join(vault, 'Chapters/Chapter 1/Sessions/Session 02/Session 02 - The Test - Table Log.md');
    const saved = [stateFile, logFile].map((f) => ({ f, text: fs.readFileSync(f), st: fs.statSync(f) }));
    assert.ok(saved[0].text.includes('"since"'), 'the span is open in the saved state');
    await a.close();
    // put back as the crash left them, then touched in the night (a hand edit, a git pull, a sync tool's download time):
    // the files' times say nothing about when the server last ran; its own stamp does
    const touched = new Date(Date.now() + 3600 * 1000 - 2000);
    for (const x of saved) { fs.writeFileSync(x.f, x.text); fs.utimesSync(x.f, touched, touched); }
    assert.ok(JSON.parse(saved[0].text).aliveAt, 'the server stamped its last write');
    fs.writeFileSync(path.join(tableDir(vault), `${a.stateId}.lock`), JSON.stringify({ pid: 999999, port: 1 }));
    offset = 3600 * 1000; // the next night
    const b = await start(vault, undefined, { deps });
    const got = (await req(b.port, 'GET', '/api/state')).json;
    r = await post(b, got.rev, [{ type: 'jot', id: 'c1-3', text: 'the bell rang' }]);
    assert.deepStrictEqual(r.json.rejected, []);
    await waitFor(() => logLf(vault).includes('the bell rang'));
    assert.ok(handed(), `kept:\n${logLf(vault)}`);
    const ms = r.json.state.upTimes[NOTE].ms;
    assert.ok(ms >= 1000 && ms < 60000, `up to the last write, never the night between: ${ms}`);
  });
});

// The events stream's hello carries the vault's run sheet settings as they are when the page connects, so a page that
// missed a change (cut off, or connected in the middle of one) draws the vault's values (release run 1.70.96: a slow
// first hello missed a change made while the server was down)
describe('hello carries the run sheet settings', () => {
  const YAML = require('yaml');
  const cfgPath = (vault) => path.join(vault, '_meta', 'vault-config.yaml');
  const helloOf = async (run) => {
    const l = listen(run.port);
    for (let i = 0; i < 100 && !l.events.some((e) => e.event === 'hello'); i++) await new Promise((r) => setTimeout(r, 20));
    l.close();
    return (l.events.find((e) => e.event === 'hello') || {}).data;
  };

  it('the defaults, then a change written straight to the vault, read at the next connect', async () => {
    const vault = copyOf();
    const run = await start(vault);
    const first = await helloOf(run);
    assert.deepStrictEqual([first.settings.rowDamageBox, first.settings.sideColours.preset], [false, 'pens']);
    const cfg = YAML.parse(fs.readFileSync(cfgPath(vault), 'utf8'));
    cfg.vault = { ...(cfg.vault || {}), run_sheet: { ...((cfg.vault || {}).run_sheet || {}), row_damage_box: true, side_colours: 'colour_blind' } };
    fs.writeFileSync(cfgPath(vault), YAML.stringify(cfg));
    const next = await helloOf(run);
    assert.deepStrictEqual([next.settings.rowDamageBox, next.settings.sideColours.preset], [true, 'colour_blind']);
  });

  it('a vault whose settings cannot be read still says hello, with no settings', async () => {
    const vault = copyOf();
    const run = await start(vault);
    fs.writeFileSync(cfgPath(vault), 'vault: [unclosed\n');
    const h = await helloOf(run);
    assert.ok(h && h.serverId, 'hello came');
    // no defaults in their place: the page keeps what it shows
    assert.strictEqual(h.settings, undefined);
  });
});

// Final review (Important 3): a handout the players saw past grace stays handed over when its Plan row goes, the model is
// read again and the record is written after: the reveal is kept when it happens.
describe('a handout shown past grace stays in the record after its Plan row goes (final review, Important 3)', () => {
  const YAML = require('yaml');
  const NOTE = "Chapters/Chapter 1/Props/Ash's Note.md";
  const PLAN_FILE = 'Chapters/Chapter 1/Sessions/Session 02/Session 02 - The Test - Plan.md';
  it('shown, past grace, Plan row removed, model read again, a jot: still handed over', async () => {
    const vault = copyOf();
    const cfgPath = path.join(vault, '_meta', 'vault-config.yaml');
    const cfg = YAML.parse(fs.readFileSync(cfgPath, 'utf8'));
    cfg.vault = { ...(cfg.vault || {}), run_sheet: { ...((cfg.vault || {}).run_sheet || {}), counts_after_seconds: 1 } };
    fs.writeFileSync(cfgPath, YAML.stringify(cfg));
    const notePath = path.join(vault, ...NOTE.split('/'));
    // unpublished: only its Plan row offers it (the player site never has it)
    fs.writeFileSync(notePath, fs.readFileSync(notePath, 'utf8').replace(/prop_kind: document(\r?\n)/, 'prop_kind: document$1portrait: "ash-note.png"$1publish: none$1'));
    fs.mkdirSync(path.join(vault, '_attachments'), { recursive: true });
    fs.writeFileSync(path.join(vault, '_attachments', 'ash-note.png'), Buffer.from('89504e470d0a1a0a', 'hex'));
    const run = await start(vault);
    const { model } = (await req(run.port, 'GET', '/api/model')).json;
    const gate = model.beats[0];
    const r = await req(run.port, 'POST', '/api/actions', { body: { stateId: run.stateId, base: 0, clientId: 'g1', actions: [
      { type: 'move', id: 'g1-1', pc: 'Characters/PCs/Ada Moss.md', to: { beat: gate.key, spot: null, title: gate.title } },
      { type: 'backdrop', id: 'g1-2', group: gate.key, note: NOTE },
    ] } });
    assert.strictEqual(r.status, 200);
    const handed = () => /## Handouts handed over\n\n- \[\[[^\]]*Ash's Note\]\]\n/.test(logLf(vault));
    await waitFor(handed, 4000);
    // the Plan's handout row and its scene line go; the model is read again
    const planPath = path.join(vault, ...PLAN_FILE.split('/'));
    fs.writeFileSync(planPath, fs.readFileSync(planPath, 'utf8').replace(/\*\*Handouts:\*\* \[\[Ash's Note\]\]\r?\n/, '').replace(/\| \[\[Ash's Note\]\] \|[^\n]*\n/, ''));
    const again = (await req(run.port, 'GET', '/api/model')).json.model;
    assert.ok(!(again.handouts || []).some((h) => h.note === NOTE) && !(again.showableDocs || []).includes(NOTE), 'no longer offered');
    const r2 = await req(run.port, 'POST', '/api/actions', { body: { stateId: run.stateId, base: r.json.rev, clientId: 'g1', actions: [
      { type: 'jot', id: 'g1-3', beat: gate.key, text: 'Ada pockets the note', title: gate.title },
    ] } });
    assert.strictEqual(r2.status, 200, JSON.stringify(r2.json));
    await waitFor(() => /Ada pockets the note/.test(logLf(vault)), 4000);
    assert.ok(handed(), logLf(vault));
  });
});
