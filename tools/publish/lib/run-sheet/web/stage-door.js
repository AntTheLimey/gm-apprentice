'use strict';
// The stage page's "Let devices on this network watch" switch (#994): a checkbox, the link players type or scan, and a
// QR code of it drawn on a canvas here. UMD like state.js: `module.exports` under node (the tests), `window.StageDoor`
// in the page, no build step and no dependency. The QR encoder is byte mode, error correction L, versions 1 to 5
// (up to 106 bytes), which holds a link on a home network with room to spare.
//
// In stage.html: <div id="stage-door"></div> and <script src="/web/stage-door.js"></script>, then
// StageDoor.mount(document.getElementById('stage-door')). The switch reads and writes /api/settings/players-door.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.StageDoor = factory();
}(typeof self !== 'undefined' ? self : this, function () {
  // --- QR: Reed-Solomon over GF(256), 0x11d ---
  const EXP = new Array(512);
  const LOG = new Array(256);
  for (let i = 0, x = 1; i < 255; i++) { EXP[i] = x; LOG[x] = i; x <<= 1; if (x & 256) x ^= 0x11d; }
  for (let i = 255; i < 512; i++) EXP[i] = EXP[i - 255];
  const gmul = (a, b) => (a && b ? EXP[LOG[a] + LOG[b]] : 0);

  function rsCodewords(data, n) {
    let gen = [1];
    for (let i = 0; i < n; i++) {
      const next = new Array(gen.length + 1).fill(0);
      gen.forEach((c, j) => { next[j] ^= c; next[j + 1] ^= gmul(c, EXP[i]); });
      gen = next;
    }
    const rem = new Array(n).fill(0);
    for (const d of data) {
      const f = d ^ rem.shift();
      rem.push(0);
      if (f) gen.slice(1).forEach((c, j) => { rem[j] ^= gmul(c, f); });
    }
    return rem;
  }

  // version -> [data codewords, error correction codewords] at level L, all one block
  const VERSIONS = { 1: [19, 7], 2: [34, 10], 3: [55, 15], 4: [80, 20], 5: [108, 26] };
  const ALIGN = { 2: 18, 3: 22, 4: 26, 5: 30 };

  function encode(text) {
    const bytes = Array.from(new TextEncoder().encode(String(text)));
    const v = Object.keys(VERSIONS).map(Number).find((n) => bytes.length <= VERSIONS[n][0] - 2);
    if (!v) throw new Error('the link is too long for the code');
    const [dataN, eccN] = VERSIONS[v];
    const bits = [];
    const put = (val, len) => { for (let i = len - 1; i >= 0; i--) bits.push((val >> i) & 1); };
    put(4, 4); put(bytes.length, 8); bytes.forEach((b) => put(b, 8));
    put(0, Math.min(4, dataN * 8 - bits.length));
    while (bits.length % 8) bits.push(0);
    const data = [];
    for (let i = 0; i < bits.length; i += 8) data.push(parseInt(bits.slice(i, i + 8).join(''), 2));
    for (let pad = 0xec; data.length < dataN; pad ^= 0xec ^ 0x11) data.push(pad);
    return { v, codewords: data.concat(rsCodewords(data, eccN)) };
  }

  function formatBits(mask) {
    const d = (1 << 3) | mask; // level L is 01
    let r = d << 10;
    for (let i = 14; i >= 10; i--) if ((r >> i) & 1) r ^= 0x537 << (i - 10);
    return ((d << 10) | r) ^ 0x5412;
  }

  const MASKS = [
    (r, c) => (r + c) % 2 === 0, (r) => r % 2 === 0, (r, c) => c % 3 === 0, (r, c) => (r + c) % 3 === 0,
    (r, c) => (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0, (r, c) => ((r * c) % 2) + ((r * c) % 3) === 0,
    (r, c) => (((r * c) % 2) + ((r * c) % 3)) % 2 === 0, (r, c) => (((r + c) % 2) + ((r * c) % 3)) % 2 === 0,
  ];

  function penalty(m) {
    const n = m.length;
    let p = 0;
    const runs = (get) => {
      for (let i = 0; i < n; i++) {
        let run = 1;
        for (let j = 1; j < n; j++) {
          if (get(i, j) === get(i, j - 1)) { run++; if (j === n - 1 && run >= 5) p += run - 2; } else { if (run >= 5) p += run - 2; run = 1; }
        }
      }
    };
    runs((i, j) => m[i][j]); runs((i, j) => m[j][i]);
    for (let r = 0; r < n - 1; r++) for (let c = 0; c < n - 1; c++) if (m[r][c] === m[r][c + 1] && m[r][c] === m[r + 1][c] && m[r][c] === m[r + 1][c + 1]) p += 3;
    const dark = m.flat().filter(Boolean).length;
    p += Math.floor(Math.abs((dark * 100) / (n * n) - 50) / 5) * 10;
    return p;
  }

  // text -> square matrix of booleans (true is dark), without the quiet zone
  function qr(text) {
    const { v, codewords } = encode(text);
    const n = 17 + 4 * v;
    const base = Array.from({ length: n }, () => new Array(n).fill(false));
    const fn = Array.from({ length: n }, () => new Array(n).fill(false)); // function modules: not data, not masked
    const set = (r, c, val) => { if (r >= 0 && c >= 0 && r < n && c < n) { base[r][c] = val; fn[r][c] = true; } };
    const finder = (r0, c0) => {
      for (let r = -1; r <= 7; r++) for (let c = -1; c <= 7; c++) {
        const edge = r === -1 || r === 7 || c === -1 || c === 7;
        const ring = r === 0 || r === 6 || c === 0 || c === 6;
        const core = r >= 2 && r <= 4 && c >= 2 && c <= 4;
        set(r0 + r, c0 + c, !edge && (ring || core));
      }
    };
    finder(0, 0); finder(0, n - 7); finder(n - 7, 0);
    for (let i = 8; i < n - 8; i++) { set(6, i, i % 2 === 0); set(i, 6, i % 2 === 0); }
    if (ALIGN[v]) {
      const a = ALIGN[v];
      for (let r = -2; r <= 2; r++) for (let c = -2; c <= 2; c++) set(a + r, a + c, Math.max(Math.abs(r), Math.abs(c)) !== 1);
    }
    set(n - 8, 8, true); // the always-dark module
    for (let i = 0; i < 9; i++) { fn[8][i] = true; fn[i][8] = true; }
    for (let i = 0; i < 8; i++) { fn[8][n - 1 - i] = true; fn[n - 1 - i][8] = true; }

    // data bits, zigzag from the bottom right, two columns at a time, skipping the timing column
    const bits = [];
    codewords.forEach((b) => { for (let i = 7; i >= 0; i--) bits.push((b >> i) & 1); });
    const placed = base.map((row) => row.slice());
    let k = 0;
    let up = true;
    for (let col = n - 1; col > 0; col -= 2) {
      if (col === 6) col--;
      for (let i = 0; i < n; i++) {
        const r = up ? n - 1 - i : i;
        for (const c of [col, col - 1]) if (!fn[r][c]) placed[r][c] = k < bits.length ? bits[k++] === 1 : false;
      }
      up = !up;
    }

    let best = null;
    for (let mask = 0; mask < 8; mask++) {
      const m = placed.map((row, r) => row.map((val, c) => (fn[r][c] ? val : val !== MASKS[mask](r, c))));
      const f = formatBits(mask);
      const bit = (i) => ((f >> i) & 1) === 1;
      for (let i = 0; i < 15; i++) {
        // first copy around the top-left finder, second split between the other two
        const r1 = i < 6 ? i : (i < 8 ? i + 1 : 8);
        const c1 = i < 8 ? 8 : (i === 8 ? 7 : 14 - i);
        m[r1][c1] = bit(i);
        if (i < 8) m[8][n - 1 - i] = bit(i); else m[n - 15 + i][8] = bit(i);
      }
      m[n - 8][8] = true;
      const score = penalty(m);
      if (!best || score < best.score) best = { score, m };
    }
    return best.m;
  }

  function drawQr(canvas, text, scale = 6) {
    const m = qr(text);
    const quiet = 4;
    const size = (m.length + quiet * 2) * scale;
    canvas.width = size; canvas.height = size;
    const g = canvas.getContext('2d');
    g.fillStyle = '#fff'; g.fillRect(0, 0, size, size);
    g.fillStyle = '#000';
    m.forEach((row, r) => row.forEach((dark, c) => { if (dark) g.fillRect((c + quiet) * scale, (r + quiet) * scale, scale, scale); }));
  }

  // --- the page's switch ---
  const door = (opts) => (opts && opts.fetch) || fetch;
  async function ask(opts, body) {
    const res = await door(opts)('/api/settings/players-door', body === undefined ? {} : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    const json = await res.json();
    if (!res.ok) throw new Error(json.error || `answer ${res.status}`);
    return json;
  }

  function mount(el, opts) {
    const doc = el.ownerDocument;
    const make = (tag, props, ...kids) => { const e = doc.createElement(tag); Object.assign(e, props); kids.forEach((k) => e.append(k)); return e; };
    const box = make('input', { type: 'checkbox', id: 'stage-door-switch' });
    const label = make('label', { htmlFor: 'stage-door-switch' }, 'Let devices on this network watch');
    const pill = make('button', { type: 'button', className: 'pill stage-door-pill', id: 'stage-door-pill', textContent: 'Players\' link', hidden: true });
    pill.setAttribute('aria-expanded', 'false');
    pill.setAttribute('aria-controls', 'stage-door-pop');
    const links = make('div', { className: 'stage-door-links' });
    const note = make('p', { className: 'stage-door-note' });
    // a failed switch says so here, beside the checkbox, where it shows even with the popover closed
    const status = make('span', { className: 'stage-door-status', id: 'stage-door-status' });
    status.setAttribute('role', 'status');
    status.setAttribute('aria-live', 'polite');
    const pop = make('div', { className: 'stage-door-pop', id: 'stage-door-pop', hidden: true }, links, note);
    pop.setAttribute('role', 'dialog');
    pop.setAttribute('aria-label', 'Link for the players');
    el.append(make('span', { className: 'stage-door-switch pill' }, box, label), status, pill, pop);
    function setOpen(open) {
      const want = !!open && !pill.hidden;
      pop.hidden = !want;
      pill.setAttribute('aria-expanded', String(want));
    }
    // Every state from the server carries a revision; one older than the newest seen (a slow answer overtaken by a
    // broadcast) is dropped. A state with no revision is dropped too: it cannot be placed.
    // Revisions count from 0 on each server run, so they are only comparable within one serverId: a new run (seen in
    // the stream's hello) starts the count over, and an answer from the previous run is dropped. A state with no
    // serverId cannot be placed and is dropped.
    let newest = -1;
    let server = null;
    function draw(s) {
      if (!s || typeof s.rev !== 'number' || typeof s.serverId !== 'string' || s.rev < newest) return false;
      if (server !== null && s.serverId !== server) return false;
      server = s.serverId;
      newest = s.rev;
      status.textContent = '';
      box.checked = !!s.on;
      links.textContent = '';
      note.textContent = '';
      pill.hidden = !s.on;
      if (!s.on) { setOpen(false); return true; }
      if (!s.urls.length) { note.textContent = 'No network address was found on this machine.'; return true; }
      for (const url of s.urls) {
        const canvas = make('canvas', { className: 'stage-door-qr' });
        canvas.setAttribute('aria-label', `QR code for ${url}`);
        try { drawQr(canvas, url); } catch { /* a link too long to draw is still shown as text */ }
        links.append(make('p', {}, make('a', { href: url, textContent: url })), canvas);
      }
      note.textContent = 'Anyone on this network can open this link. It shows only the players\' screen.';
      return true;
    }
    pill.addEventListener('click', () => setOpen(pop.hidden));
    doc.addEventListener('keydown', (e) => {
      if (e.key !== 'Escape' || pop.hidden) return;
      const inside = pop.contains(doc.activeElement);
      setOpen(false);
      if (inside) pill.focus();
    });
    doc.addEventListener('pointerdown', (e) => { if (!pop.hidden && !pop.contains(e.target) && !pill.contains(e.target)) setOpen(false); });
    const fail = (e) => { status.textContent = `The switch did not work: ${e.message}`; };
    box.addEventListener('change', () => { ask(opts, { on: box.checked }).then((s) => { if (draw(s)) setOpen(s.on); }, (e) => { box.checked = !box.checked; fail(e); }); });
    // Another tab's toggle arrives as a `door` event, and a reconnect (the stream's hello) asks again, so no tab keeps a stale switch.
    const page = (opts && opts.page) || (typeof window !== 'undefined' ? window.StagePage : null);
    if (page && page.parts) {
      page.parts.push({ onEvent: (name, d) => {
        if (name === 'door' && d && typeof d.on === 'boolean') draw({ urls: [], ...d });
        else if (name === 'hello') {
          if (d && typeof d.serverId === 'string' && server !== null && d.serverId !== server) { server = d.serverId; newest = -1; }
          ask(opts).then(draw, fail);
        }
      } });
    }
    return ask(opts).then(draw, fail);
  }

  // The Stage page carries an empty #stage-door; fill it once the page is parsed.
  if (typeof document !== 'undefined') {
    const go = () => { const el = document.getElementById('stage-door'); if (el) mount(el); };
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', go); else go();
  }

  return { qr, drawQr, mount };
}));
