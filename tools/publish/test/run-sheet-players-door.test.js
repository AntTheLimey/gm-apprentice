'use strict';
// The players' door (#994): off by default; GET of the players' half only; every GM route refused.
const { describe, it, after } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const http = require('node:http');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const { createTableServer, listenLocal } = require('../lib/run-sheet/server');
const { listSessions, pickSession } = require('../lib/run-sheet/sessions');
const { createPlayersDoor, passes } = require('../lib/run-sheet/players-door');

const FIXTURE = path.join(__dirname, 'fixtures', 'run-sheet-app');
const made = [];
const closers = [];
after(async () => {
  for (const c of closers) await c();
  for (const d of made) fs.rmSync(d, { recursive: true, force: true });
});

function get(port, url, { method = 'GET', headers = {} } = {}) {
  return new Promise((resolve, reject) => {
    const r = http.request({ host: '127.0.0.1', port, method, path: url, headers, agent: false }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, text: Buffer.concat(chunks).toString('utf8') }));
    });
    r.on('error', reject);
    r.end();
  });
}
// A raw request line, so a target no client library would send (dot segments, absolute form) goes out as written.
function raw(port, line) {
  return new Promise((resolve, reject) => {
    const s = net.connect(port, '127.0.0.1', () => s.write(`${line} HTTP/1.1\r\nHost: x\r\nConnection: close\r\n\r\n`));
    let data = '';
    s.on('data', (c) => { data += c; });
    s.on('end', () => resolve(data));
    s.on('error', reject);
  });
}

async function runSheet() {
  const vault = fs.mkdtempSync(path.join(os.tmpdir(), 'rs-door-'));
  made.push(vault);
  fs.cpSync(FIXTURE, vault, { recursive: true });
  const picked = pickSession(listSessions(vault), 'Session 02 - The Test', vault);
  assert.ok(picked.session, picked.error);
  const t = createTableServer({ vaultPath: vault, session: picked.session, party: [], threadsCmd: null, deps: { delayMs: 20, retryMs: [20], playersDoorPort: 0 } });
  const port = await listenLocal(t.server, 0);
  closers.push(() => t.close());
  return { ...t, port };
}

describe('the players door', () => {
  it('off by default: nothing listens until it is turned on', async () => {
    const t = await runSheet();
    const before = await get(t.port, '/api/settings/players-door');
    assert.equal(before.status, 200);
    assert.deepEqual(JSON.parse(before.text), { on: false, port: null, urls: [], serverId: t.serverId, rev: 0 });
    const door = createPlayersDoor({ innerPort: () => t.port });
    assert.equal(door.isOn(), false);
    assert.equal(door.port(), null);
    assert.deepEqual(door.urls(), []);
  });

  it('the players\' page and live events pass', async () => {
    const t = await runSheet();
    const body = JSON.stringify({ on: true });
    const res = await new Promise((resolve, reject) => {
      const r = http.request({ host: '127.0.0.1', port: t.port, method: 'POST', path: '/api/settings/players-door', headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) } }, (x) => {
        let s = ''; x.on('data', (c) => { s += c; }); x.on('end', () => resolve({ status: x.statusCode, json: JSON.parse(s) }));
      });
      r.on('error', reject); r.end(body);
    });
    assert.equal(res.status, 200);
    assert.equal(res.json.on, true);
    assert.ok(res.json.port > 0);
    const door = res.json.port;

    const page = await get(door, '/players');
    assert.equal(page.status, 200);
    assert.match(page.headers['content-type'], /text\/html/);
    const view = await get(door, '/api/players/view');
    assert.ok([200, 503].includes(view.status));
    // a live event stream: the hello arrives through the door
    const hello = await new Promise((resolve, reject) => {
      const r = http.get({ host: '127.0.0.1', port: door, path: '/api/players/events' }, (x) => {
        assert.match(x.headers['content-type'], /text\/event-stream/);
        x.once('data', (c) => { resolve(String(c)); r.destroy(); });
      });
      r.on('error', (e) => { if (e.code !== 'ECONNRESET') reject(e); });
    });
    assert.match(hello, /event: hello/);

    // every GM route is refused through the door
    for (const p of ['/', '/stage', '/api/model', '/api/state', '/api/note', '/api/actions', '/api/search', '/web/stage-main.js', '/api/settings/players-door', '/api/players', '/playersX']) {
      const r = await get(door, p);
      assert.equal(r.status, 404, p);
    }
    // the same routes do answer on the run sheet's own port, so the 404s are the door's
    assert.equal((await get(t.port, '/api/state')).status, 200);
    assert.equal((await get(t.port, '/web/stage-main.js')).status, 200);

    // off: the door closes
    const offBody = JSON.stringify({ on: false });
    await new Promise((resolve, reject) => {
      const r = http.request({ host: '127.0.0.1', port: t.port, method: 'POST', path: '/api/settings/players-door', headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(offBody) } }, (x) => { x.resume(); x.on('end', resolve); });
      r.on('error', reject); r.end(offBody);
    });
    await assert.rejects(get(door, '/players'), /ECONNREFUSED|socket hang up/);
  });

  it('POST and other methods are refused', async () => {
    const t = await runSheet();
    const door = createPlayersDoor({ innerPort: () => t.port, port: 0 });
    const p = await door.start();
    closers.push(() => door.stop());
    for (const m of ['POST', 'PUT', 'DELETE', 'PATCH', 'OPTIONS']) {
      assert.equal((await get(p, '/players', { method: m })).status, 404, m);
      assert.equal((await get(p, '/api/players/view', { method: m })).status, 404, m);
    }
    assert.equal((await get(p, '/api/actions', { method: 'POST', headers: { 'Content-Type': 'application/json' } })).status, 404);
  });

  it('path traversal is refused', async () => {
    const t = await runSheet();
    const door = createPlayersDoor({ innerPort: () => t.port, port: 0 });
    const p = await door.start();
    closers.push(() => door.stop());
    for (const line of [
      'GET /players/../api/state', 'GET /players/%2e%2e/api/state', 'GET /players/%2E%2E/web/stage-main.js', 'GET /api/players/../state',
      'GET /players/..%2fapi/state', 'GET /players/..%5capi/state', 'GET /players/%00', 'GET //players', 'GET http://127.0.0.1/api/state',
      'GET /players/%zz', 'GET /players/./x',
    ]) {
      const out = await raw(p, line);
      assert.match(out, /^HTTP\/1\.1 404/, line);
    }
  });

  it('passes() only lets the players\' half through', () => {
    for (const ok of ['/players', '/players/', '/players/pic/abc', '/players/players.js', '/api/players/view', '/api/players/events?x=1']) assert.ok(passes(ok), ok);
    for (const no of ['/', '/players-x', '/api/players', '/api/model', '/web/stage-main.js', '/players/../', '', undefined]) assert.ok(!passes(no), String(no));
  });

  it('stops with the run sheet', async () => {
    const t = await runSheet();
    const body = JSON.stringify({ on: true });
    const door = await new Promise((resolve, reject) => {
      const r = http.request({ host: '127.0.0.1', port: t.port, method: 'POST', path: '/api/settings/players-door', headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) } }, (x) => {
        let s = ''; x.on('data', (c) => { s += c; }); x.on('end', () => resolve(JSON.parse(s).port));
      });
      r.on('error', reject); r.end(body);
    });
    assert.equal((await get(door, '/players')).status, 200);
    await t.close();
    await assert.rejects(get(door, '/players'), /ECONNREFUSED|socket hang up/);
  });

  it('overlapping toggles leave one listener, and an off leaves none', async () => {
    const door = createPlayersDoor({ innerPort: () => 1, port: 0 });
    closers.push(() => door.stop());
    const [a, b] = await Promise.all([door.start(), door.start()]);
    assert.equal(a, b);
    assert.equal(door.port(), a);
    await door.stop();
    await assert.rejects(get(a, '/players'), /ECONNREFUSED|socket hang up/);
    // a start and a stop sent together: the stop wins, nothing listens after
    const busy = createPlayersDoor({ innerPort: () => 1, port: 0 });
    const started = busy.start();
    await busy.stop();
    const p = await started;
    assert.equal(busy.isOn(), false);
    await assert.rejects(get(p, '/players'), /ECONNREFUSED|socket hang up/);
    // a busy asked port: two starts together still give one listener on the same fallback port
    const holder = http.createServer().listen(0, '0.0.0.0');
    await new Promise((r) => holder.once('listening', r));
    closers.push(() => new Promise((r) => holder.close(r)));
    const fb = createPlayersDoor({ innerPort: () => 1, port: holder.address().port });
    closers.push(() => fb.stop());
    const [c, d] = await Promise.all([fb.start(), fb.start()]);
    assert.equal(c, d);
    assert.notEqual(c, holder.address().port);
    await fb.stop();
    await assert.rejects(get(c, '/players'), /ECONNREFUSED|socket hang up/);
  });

  it('a toggle is broadcast to every open page on the events stream', async () => {
    const t = await runSheet();
    let text = '';
    const stream = http.get({ host: '127.0.0.1', port: t.port, path: '/api/events', headers: { Host: `127.0.0.1:${t.port}` }, agent: false }, (x) => { x.on('data', (c) => { text += c; }); });
    stream.on('error', () => {});
    closers.push(async () => stream.destroy());
    const post = (on) => new Promise((resolve, reject) => {
      const body = JSON.stringify({ on });
      const r = http.request({ host: '127.0.0.1', port: t.port, method: 'POST', path: '/api/settings/players-door', agent: false, headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) } }, (x) => { x.resume(); x.on('end', resolve); });
      r.on('error', reject); r.end(body);
    });
    const until = async (re) => { for (let i = 0; i < 200 && !re.test(text); i++) await new Promise((r) => { setTimeout(r, 10); }); assert.match(text, re); };
    await until(/event: hello/);
    await post(true);
    await until(/event: door\ndata: \{"on":true,"port":\d+/);
    await post(false);
    await until(/event: door\ndata: \{"on":false,"port":null/);
  });

  it('every door state carries a revision that rises with each change, in the answer and the broadcast', async () => {
    const t = await runSheet();
    let text = '';
    const stream = http.get({ host: '127.0.0.1', port: t.port, path: '/api/events', headers: { Host: `127.0.0.1:${t.port}` }, agent: false }, (x) => { x.on('data', (c) => { text += c; }); });
    stream.on('error', () => {});
    closers.push(async () => stream.destroy());
    const post = (on) => new Promise((resolve, reject) => {
      const body = JSON.stringify({ on });
      const r = http.request({ host: '127.0.0.1', port: t.port, method: 'POST', path: '/api/settings/players-door', agent: false, headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) } }, (x) => {
        let s = ''; x.on('data', (c) => { s += c; }); x.on('end', () => resolve(JSON.parse(s)));
      });
      r.on('error', reject); r.end(body);
    });
    const r0 = JSON.parse((await get(t.port, '/api/settings/players-door')).text).rev;
    const on = await post(true);
    const off = await post(false);
    assert.ok(on.rev > r0 && off.rev > on.rev, `revs ${r0} ${on.rev} ${off.rev}`);
    assert.equal(JSON.parse((await get(t.port, '/api/settings/players-door')).text).rev, off.rev);
    for (let i = 0; i < 200 && !text.includes(`"rev":${off.rev}`); i++) await new Promise((r) => { setTimeout(r, 10); });
    assert.match(text, new RegExp(`event: door\\ndata: \\{"on":true[^\\n]*"rev":${on.rev}\\}`));
    assert.match(text, new RegExp(`event: door\\ndata: \\{"on":false[^\\n]*"rev":${off.rev}\\}`));
  });
});
