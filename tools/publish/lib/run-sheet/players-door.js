'use strict';
// The players' door (#994): a second listener, off until the GM turns it on, so players can watch the players' screen on
// their own devices. It listens on every address of this machine, so it forwards GET and only the players' half to the
// run sheet (which stays on 127.0.0.1): `/players`, `/players/*` and `/api/players/*`. Every other path, every other
// method and any path that tries to climb out is a 404; nothing else of the run sheet is ever reachable through it.
const http = require('node:http');
const os = require('node:os');

// It relies on Node's default HTTP request limits (header size and timeouts): it is for a home network, not the internet.
const allowed = (p) => p === '/players' || p.startsWith('/players/') || p.startsWith('/api/players/');

// True for a request target the door passes on: an origin-form path whose decoded form stays inside the players' half.
function passes(target) {
  if (typeof target !== 'string' || !target.startsWith('/') || target.startsWith('//')) return false;
  const raw = target.split('#')[0].split('?')[0];
  let decoded;
  try { decoded = decodeURIComponent(raw); } catch { return false; }
  if (/[\\\0]/.test(decoded) || decoded.split('/').some((s) => s === '..' || s === '.')) return false;
  return allowed(raw) && allowed(decoded);
}

// The addresses another device on the network would use to reach this machine.
function lanAddresses() {
  return Object.values(os.networkInterfaces()).flat().filter((a) => a && a.family === 'IPv4' && !a.internal).map((a) => a.address);
}

// createPlayersDoor({ innerPort: () => number, port, host }) -> { start(), stop(), isOn(), port(), urls() }
// `port` 0 takes a free one. A busy asked port falls back to a free one, so the switch still works.
function createPlayersDoor({ innerPort, port = 0, host = '0.0.0.0', addresses = lanAddresses } = {}) {
  let server = null;
  let bound = null;
  const sockets = new Set();

  function handler(req, res) {
    if (req.method !== 'GET' || !passes(req.url)) {
      req.resume();
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end('Not here');
      return;
    }
    const inner = innerPort();
    // Only what the page needs is sent on: no cookies, no Sec-Fetch headers, and the Host the run sheet itself expects.
    const up = http.request({ host: '127.0.0.1', port: inner, path: req.url, method: 'GET', headers: { accept: req.headers.accept || '*/*', host: `127.0.0.1:${inner}` } }, (r) => {
      res.writeHead(r.statusCode, r.headers);
      r.pipe(res);
    });
    up.on('error', () => { if (!res.headersSent) res.writeHead(502, { 'Content-Type': 'text/plain; charset=utf-8' }); res.end(); });
    res.on('close', () => up.destroy());
    up.end();
  }

  function listen(p) {
    return new Promise((resolve, reject) => {
      const s = http.createServer(handler);
      s.on('connection', (c) => { sockets.add(c); c.on('close', () => sockets.delete(c)); });
      s.once('error', reject);
      s.listen(p, host, () => { s.removeListener('error', reject); s.on('error', (e) => console.error(`players' door: ${e.message}`)); resolve(s); });
    });
  }

  // One start at a time (every caller gets the same pending answer), and a stop waits for a start or stop under way, so a
  // second tab's toggle can never leave a listener that nothing tracks.
  let starting = null;
  let stopping = null;

  function start() {
    if (starting) return starting;
    starting = (async () => {
      if (stopping) await stopping;
      if (server) return bound;
      let s;
      try { s = await listen(port); } catch (e) {
        if (e.code !== 'EADDRINUSE' || !port) throw e;
        s = await listen(0);
      }
      server = s;
      bound = s.address().port;
      return bound;
    })().finally(() => { starting = null; });
    return starting;
  }

  function stop() {
    if (stopping) return stopping;
    stopping = (async () => {
      if (starting) { try { await starting; } catch { /* nothing listens then */ } }
      const s = server;
      server = null;
      bound = null;
      if (!s) return;
      await new Promise((resolve) => {
        s.close(() => resolve());
        for (const c of sockets) c.destroy();
      });
    })().finally(() => { stopping = null; });
    return stopping;
  }

  return {
    start,
    stop,
    isOn: () => server !== null,
    port: () => bound,
    urls: () => (bound ? addresses().map((ip) => `http://${ip}:${bound}/players`) : []),
  };
}

module.exports = { createPlayersDoor, passes, lanAddresses };
