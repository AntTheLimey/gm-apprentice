/* The Blades in the Dark crew sheet, live (#1064): the players tap the crew sheet at the table and every
   phone sees it. The taps are the approved prototype's (v4) renderCrew handlers, ported as written; the
   sheet is redrawn by js/fitd-crew-sheet.js (window.BladesCrewSheet), the same module the build draws the
   static page with. What the prototype kept in one browser goes to /api/crew instead:
   - a tap becomes a patch of the fields it changed; one PUT is out at a time, and taps made meanwhile are
     merged into the next one;
   - the page asks the server every 20 s while it is visible (never while hidden) and takes its state field
     by field, except a field this phone has changed and not yet heard back about;
   - KV has no transactions, so a PUT racing another can drop its field: the client remembers each write the
     server confirmed (its stamp and value) and, when a later answer shows that field older or reverted,
     sends it once more. A newer stamp is another phone's later write, and wins;
   - a crew nobody has seeded, or one whose note was edited by hand (`stale`), gets the page's seed first.
   Edits need tonight's session code (localStorage `cr:code`, shared with the change-request widget, 72 h).
   With no live backend the sheet is saved in this browser only, with no code bar.
   The island `#fitd-crew-data` holds { key, note, seed, name, type, live }. Pure parts are exported for
   Node tests; the page part runs only in a browser. */
(function (root) {
  'use strict';

  // The record's field shapes (templates-scaffold/functions/api/crew-core.mjs).
  const SCALARS = ['tier', 'hold', 'rep', 'heat', 'wanted', 'coin', 'xp', 'mastery', 'reputation',
    'lair', 'hunting', 'huntingDetail', 'deity', 'notes'];
  const MAPS = ['abilities', 'upgrades', 'lairUp', 'training', 'quality', 'claims', 'contacts'];
  const SLOTS = ['cohorts', 'veteran'];
  const GROUPS = [...MAPS, 'features', ...SLOTS, 'factions'];
  const POLL_MS = 20000;
  // How long a confirmed write is watched for a later answer that lost it.
  const KEEP_MS = 60000;

  const clone = (o) => JSON.parse(JSON.stringify(o));
  const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
  const same = (a, b) => JSON.stringify(a === undefined ? null : a) === JSON.stringify(b === undefined ? null : b);
  const slug = (s) => String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
  const factionId = (f) => String(f.id || slug(f.faction));

  // A state as flat paths, the server's stamp paths: `heat`, `upgrades.Steady`, `features.<name>`,
  // `cohorts.0`, `veteran.1`, `factions.<id>`. An empty slot or a deleted key has no path.
  function flatten(s) {
    const out = {};
    if (!s) return out;
    for (const f of SCALARS) if (s[f] !== undefined) out[f] = s[f];
    for (const m of MAPS) for (const [k, v] of Object.entries(s[m] || {})) out[`${m}.${k}`] = v;
    for (const f of s.features || []) out[`features.${f}`] = true;
    for (const l of SLOTS) (s[l] || []).forEach((v, i) => { if (v) out[`${l}.${i}`] = v; });
    for (const f of s.factions || []) if (f) out[`factions.${factionId(f)}`] = f;
    return out;
  }
  const split = (p) => { const i = p.indexOf('.'); return i < 0 ? [p, null] : [p.slice(0, i), p.slice(i + 1)]; };
  const groupOf = (p) => split(p)[0];

  // Patches: scalars { heat: 3 }; groups { upgrades: { Steady: 1 }, cohorts: { 0: {...} } }; null deletes.
  function setPath(patch, path, v) {
    const [g, k] = split(path);
    if (k === null || !GROUPS.includes(g)) patch[path] = v;
    else (patch[g] = isObj(patch[g]) ? patch[g] : {})[k] = v;
  }
  function patchPaths(patch) {
    const out = [];
    for (const [g, v] of Object.entries(patch || {})) {
      if (GROUPS.includes(g) && isObj(v)) for (const k of Object.keys(v)) out.push(`${g}.${k}`);
      else out.push(g);
    }
    return out;
  }
  function patchValue(patch, path) {
    const [g, k] = split(path);
    return k === null || !GROUPS.includes(g) ? patch[path] : patch[g][k];
  }
  // b's paths laid over a's: the later value wins per path.
  function mergePatch(a, b) {
    const out = clone(a || {});
    for (const p of patchPaths(b)) setPath(out, p, patchValue(b, p));
    return out;
  }
  // The patch that takes `before` to `after`: every path whose value differs.
  function diffPatch(before, after) {
    const a = flatten(before), b = flatten(after), patch = {};
    for (const p of new Set([...Object.keys(a), ...Object.keys(b)])) {
      if (!same(a[p], b[p])) setPath(patch, p, b[p] === undefined ? null : b[p]);
    }
    return patch;
  }

  // One path's value (undefined: none) put into a state, in the state's own shapes.
  function applyPath(state, path, value) {
    const [g, k] = split(path);
    const gone = value === undefined || value === null;
    if (k === null) { state[g] = gone ? null : value; return; }
    if (MAPS.includes(g)) {
      state[g] = { ...(state[g] || {}) };
      if (gone) delete state[g][k]; else state[g][k] = value;
    } else if (g === 'features') {
      const had = (state.features || []).includes(k), list = (state.features || []).filter((f) => f !== k);
      state.features = gone ? list : had ? state.features.slice() : [...list, k];
    } else if (SLOTS.includes(g)) {
      const arr = (state[g] || []).slice(), i = Number(k);
      while (arr.length <= i) arr.push(null);
      arr[i] = gone ? null : value;
      state[g] = arr;
    } else if (g === 'factions') {
      const arr = (state.factions || []).slice(), j = arr.findIndex((f) => f && factionId(f) === k);
      if (gone) { if (j >= 0) arr.splice(j, 1); } else if (j >= 0) arr[j] = value; else arr.push(value);
      state.factions = arr;
    }
  }

  // The server's state taken into this phone's: every field the server's, except `pending` paths (changed
  // here, not yet confirmed), which keep this phone's value; this phone's own view (tab, selected claim, an
  // open Veteran picker) and the name stay. `changed`: the fields that now show something new.
  function mergeState(local, server, pending) {
    const state = { ...clone(local), ...clone(server) };
    const lf = flatten(local);
    for (const p of pending || []) applyPath(state, p, lf[p]);
    const sf = flatten(state), changed = {};
    for (const p of new Set([...Object.keys(lf), ...Object.keys(sf)])) if (!same(lf[p], sf[p])) changed[groupOf(p)] = true;
    return { state, changed };
  }

  // The sync with /api/crew. o: fetch, key, note, seed, code() (tonight's code or null), getLocal(),
  // onState(state, changed), onLocked(); for tests: now, doc, setInterval, clearInterval.
  function createSync(o) {
    const now = o.now || Date.now;
    const si = o.setInterval || ((f, ms) => setInterval(f, ms));
    const ci = o.clearInterval || ((id) => clearInterval(id));
    let pending = {};   // taps not yet sent
    let inflight = null; // the patch out now
    let acked = {};     // path -> { t, v, at }: writes the server confirmed, watched for a loss
    let needSeed = false, seeding = false, triedSeed = false;
    let lastServer = null, timer = null;

    const pendingSet = () => new Set([...patchPaths(pending), ...(inflight ? patchPaths(inflight) : [])]);
    const put = (body) => o.fetch('/api/crew', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
      .then((res) => res.json().then((j) => ({ status: res.status, j: j || {} }), () => ({ status: res.status, j: {} })));

    // A confirmed write whose field now shows an older stamp, or its value gone back, was lost: send it again.
    // A newer stamp is a later write (another phone's) and is left to win.
    function lostWrites(state, stamps) {
      const flat = flatten(state);
      let lost = null;
      for (const [p, a] of Object.entries(acked)) {
        if (now() - a.at > KEEP_MS) { delete acked[p]; continue; }
        const t = stamps[p];
        if (t !== undefined && t > a.t) { delete acked[p]; continue; }
        if (t === undefined || t < a.t || !same(flat[p], a.v)) { setPath(lost = lost || {}, p, a.v); delete acked[p]; }
      }
      return lost;
    }

    // The server's state (with its stamps, or null when the answer has none) taken into the page.
    function receive(state, stamps) {
      lastServer = state;
      const lost = stamps ? lostWrites(state, stamps) : null;
      if (lost) pending = mergePatch(lost, pending);
      const { state: next, changed } = mergeState(o.getLocal(), state, pendingSet());
      o.onState(next, changed);
    }

    // The code was refused: nothing waiting is sent, and the page shows the server's state (or its own seed).
    function refused() {
      pending = {}; inflight = null; acked = {};
      o.onState(mergeState(o.getLocal(), lastServer || o.seed, new Set()).state, {});
      if (o.onLocked) o.onLocked();
    }

    function sendSeed(code) {
      seeding = true;
      put({ key: o.key, code, seed: o.seed, note: o.note }).then(({ status, j }) => {
        seeding = false;
        if (status === 200 && j.ok) { needSeed = false; receive(j.state, j.stamps || null); flush(); }
        else if (status === 409) { needSeed = false; if (j.state) receive(j.state, null); flush(); } // already known
        else if (status === 403) refused();
      }, () => { seeding = false; });
    }

    function flush() {
      if (inflight || seeding) return;
      const code = o.code();
      if (!code) return;
      if (needSeed) { sendSeed(code); return; }
      if (!patchPaths(pending).length) return;
      const sent = inflight = pending;
      pending = {};
      const back = () => { pending = mergePatch(sent, pending); inflight = null; };
      put({ key: o.key, code, patch: sent }).then(({ status, j }) => {
        if (status === 200 && j.ok) {
          const at = now(), stamps = j.stamps || {};
          for (const p of patchPaths(sent)) if (stamps[p] !== undefined) acked[p] = { t: stamps[p], v: patchValue(sent, p), at };
          inflight = null; triedSeed = false;
          receive(j.state, stamps);
          flush();
        } else if (status === 409 && j.error === 'noseed' && !triedSeed) {
          back(); triedSeed = true; needSeed = true; flush();
        } else if (status === 403) refused();
        else back(); // sent again after the next poll
      }, back);
    }

    function change(before, after) {
      const patch = diffPatch(before, after), paths = patchPaths(patch);
      if (paths.length) { pending = mergePatch(pending, patch); flush(); }
      return paths;
    }

    function poll() {
      Promise.resolve().then(() => o.fetch(`/api/crew?key=${encodeURIComponent(o.key)}&note=${encodeURIComponent(o.note)}`))
        .then((res) => res.json())
        .then((j) => {
          // No record yet, or one older than this page's note (a hand edit): the page's seed goes first,
          // and the record's older state is not shown.
          if (!j || !j.state || j.stale) needSeed = true;
          else receive(j.state, j.stamps || {});
          flush();
        })
        .catch(() => {});
    }

    // Polls every 20 s while the page is visible; none while hidden; one at once on coming back.
    function arm() {
      if (timer) { ci(timer); timer = null; }
      if (o.doc && o.doc.visibilityState === 'hidden') return;
      poll();
      timer = si(poll, POLL_MS);
    }
    function start() {
      if (o.doc && o.doc.addEventListener) o.doc.addEventListener('visibilitychange', arm);
      arm();
    }

    return { change, poll, flush, start, unlocked: flush, pendingPaths: pendingSet };
  }

  const api = { flatten, diffPatch, patchPaths, mergePatch, mergeState, applyPath, createSync, POLL_MS, KEEP_MS };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.BladesCrewLive = api;

  // ------------------------------------------------------------------ the page
  if (typeof document === 'undefined' || typeof window === 'undefined') return;

  const CODE_KEY = 'cr:code', CODE_TTL = 72 * 3600e3;
  const store = {
    get(k, d) { try { const v = JSON.parse(localStorage.getItem(k)); return v == null ? d : v; } catch (e) { return d; } },
    set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* private mode: this phone only */ } },
    del(k) { try { localStorage.removeItem(k); } catch (e) { /* as above */ } },
  };
  const tap = (cur, i) => (i === cur - 1 ? i : i + 1);
  const grow = (t) => { t.style.height = 'auto'; t.style.height = t.scrollHeight + 2 + 'px'; };

  let toastT;
  function toast(msg, undo) {
    const old = document.querySelector('.bs-toast'); if (old) old.remove();
    const t = document.createElement('div'); t.className = 'bs-toast'; t.setAttribute('role', 'status');
    t.innerHTML = `<span>${window.BladesSheet.esc(msg)}</span>${undo ? '<button type="button">Undo</button>' : ''}`;
    if (undo) t.querySelector('button').onclick = () => { undo(); t.remove(); };
    document.body.appendChild(t); clearTimeout(toastT); toastT = setTimeout(() => t.remove(), 5000);
  }
  function keyActivate(el) {
    el.addEventListener('keydown', (e) => { if ((e.key === 'Enter' || e.key === ' ') && e.target.classList && e.target.classList.contains('seg')) { e.preventDefault(); e.target.dispatchEvent(new MouseEvent('click', { bubbles: true })); } });
  }
  // Pins the vitals strip just under the site's own pinned header, whatever its height.
  function pinTop() {
    const hd = [...document.querySelectorAll('body > header, body > nav, header, .site-header, .topnav')].find((e) => ['sticky', 'fixed'].includes(getComputedStyle(e).position));
    document.documentElement.style.setProperty('--vt', (hd ? Math.round(hd.getBoundingClientRect().height) : 0) + 'px');
  }

  function mount() {
    const island = document.getElementById('fitd-crew-data');
    const B = window.BLADES, R = window.BladesCrewSheet, S = window.BladesSheet;
    const first = document.querySelector('.fitd-sheet > .bs');
    if (!island || !B || !R || !S || !first) return;
    let data;
    try { data = JSON.parse(island.textContent); } catch (e) { return; }
    const type = data.type, T = B.crews[type];
    if (!T) return;
    const host = first.parentElement;
    const VET = S.VET, TIERS = R.TIERS, live = data.live === true;
    const localKey = 'fitd-crew:' + data.key, viewKey = 'fitd-crew-view:' + data.key;

    const fromSeed = () => ({ ...clone(data.seed), name: data.name });
    const kept = !live && store.get(localKey, null);
    let s = R.crewState(kept && kept.note === data.note && kept.state ? { ...kept.state, name: data.name } : fromSeed());
    s.tab = store.get(viewKey, null) || s.tab;
    let changed = {}, deferred = false;

    const codeNow = () => { const c = store.get(CODE_KEY, null); return c && c.code && typeof c.at === 'number' && Date.now() - c.at < CODE_TTL ? c.code : null; };
    const codeOk = () => !live || !!codeNow();
    const { claimMap } = R;

    const typing = () => { const a = document.activeElement; return !!a && host.contains(a) && /^(INPUT|TEXTAREA)$/.test(a.tagName); };
    function draw() {
      const html = R.renderCrew(s, B, { type, open: codeOk(), preview: !live, changed });
      const old = host.querySelector(':scope > .bs');
      const tmp = document.createElement('div'); tmp.innerHTML = html;
      old.replaceWith(tmp.firstElementChild);
      host.querySelectorAll('textarea.auto').forEach(grow);
      changed = {}; deferred = false;
    }
    // A redraw from the server waits while a box on the sheet is being typed in, and while a finger or button is
    // down on it (a redraw between press and release would swap the button out and lose the tap); it comes after.
    let pressing = false;
    const later = () => { if (deferred && !typing() && !pressing) draw(); };
    function drawSoon(ch) {
      Object.assign(changed, ch || {});
      if (typing() || pressing) { deferred = true; return; }
      draw();
    }
    host.addEventListener('pointerdown', () => { pressing = true; });
    document.addEventListener('pointerup', () => { pressing = false; setTimeout(later, 0); });
    document.addEventListener('pointercancel', () => { pressing = false; setTimeout(later, 0); });
    host.addEventListener('focusout', () => { setTimeout(later, 0); });

    const sync = live ? createSync({
      fetch: window.fetch.bind(window), key: data.key, note: data.note, seed: data.seed,
      code: codeNow,
      getLocal: () => s,
      // nothing new (a poll that found the crew as this phone has it): no redraw
      onState: (next, ch) => { const same = JSON.stringify(next) === JSON.stringify(s); s = next; if (!same) drawSoon(ch); },
      onLocked: () => {
        store.del(CODE_KEY); draw();
        const bar = host.querySelector('.codebar'); if (bar) { bar.classList.remove('nudge'); void bar.offsetWidth; bar.classList.add('nudge'); }
      },
      doc: document,
    }) : null;
    // A change to the crew: sent (live) or kept in this browser (no backend). Returns the paths it changed.
    function commit(before, redraw = true) {
      let paths;
      if (sync) paths = sync.change(before, s);
      else { paths = patchPaths(diffPatch(before, s)); store.set(localKey, { note: data.note, state: s }); }
      if (redraw) draw();
      return paths;
    }

    host.addEventListener('click', (e) => {
      const b = e.target.closest('[data-k],[data-act]');
      if (!b || !b.closest('.bs')) return;
      const k = b.dataset.k, i = Number(b.dataset.i), v = b.dataset.v, act = b.dataset.act;
      if (act === 'unlock') { const c = (host.querySelector('#bs-code').value || '').trim(); if (c) { store.set(CODE_KEY, { code: c.toUpperCase(), at: Date.now() }); draw(); if (sync) sync.unlocked(); } return; }
      if (act === 'lock') { store.del(CODE_KEY); draw(); return; }
      if (act === 'ctab') { s.tab = v; store.set(viewKey, v); draw(); const t = host.querySelector('.ptabs'), vit = host.querySelector('.vitals'); if (t && getComputedStyle(t).display !== 'none') { const off = parseInt(getComputedStyle(document.documentElement).getPropertyValue('--vt')) || 0; scrollTo({ top: t.getBoundingClientRect().top + scrollY - off - vit.offsetHeight - 6 }); } return; }
      if (k === 'claim') { s.sel = s.sel === v ? null : v; draw(); return; }
      if (!codeOk()) { const bar = host.querySelector('.codebar'); bar.classList.remove('nudge'); void bar.offsetWidth; bar.classList.add('nudge'); host.querySelector('#bs-code').focus(); return; }
      if (b.getAttribute('aria-disabled') === 'true') return;
      const before = clone(s);
      // Undo puts back what this tap changed, and the view as it was; other phones' changes since stay.
      let paths = [];
      const undo = () => {
        const was = clone(s), fb = flatten(before);
        for (const p of paths) applyPath(s, p, fb[p]);
        s.vetOpen = before.vetOpen; s.vetSrc = before.vetSrc; s.sel = before.sel;
        commit(was);
      };
      const { reachable } = claimMap(T, s);
      if (k === 'rep') s.rep = tap(s.rep, i);
      else if (k === 'heat') s.heat = tap(s.heat, i);
      else if (k === 'wanted') s.wanted = tap(s.wanted, i);
      else if (k === 'coin') s.coin = tap(s.coin, i);
      else if (k === 'xp') s.xp = tap(s.xp, i);
      else if (k === 'tier') { const was = s.tier; s.tier = tap(s.tier, i); if (s.tier > was) toast(`Tier ${TIERS[s.tier]}: each PC adds ${s.tier + 2} stash`, undo); }
      else if (k === 'hold') s.hold = v;
      else if (k === 'reputation') s.reputation = s.reputation === v ? '' : v;
      else if (k === 'hunting') s.hunting = s.hunting === v.toLowerCase() ? null : v.toLowerCase();
      else if (k === 'feature') s.features = s.features.includes(v) ? s.features.filter((x) => x !== v) : [...s.features, v].slice(-2);
      else if (k === 'ab') {
        const was = s.abilities[v] || 0, now = tap(was, i);
        s.abilities[v] = now;
        if (now > was && v !== VET) toast(`${v}: taken`, undo);
        if (v === VET) vetCircles(s, was, now, undo);
      }
      else if (vetClick(s, act, b, undo)) { /* handled */ }
      else if (k === 'contact') { const was = !!s.contacts[v]; s.contacts = {}; if (!was) s.contacts[v] = 'favourite'; }
      else if (k && k.startsWith('up:')) { const n = k.slice(3); s.upgrades[n] = tap(s.upgrades[n] || 0, i); }
      else if (k && k.startsWith('lair:')) { const n = k.slice(5); s.lairUp[n] = tap(s.lairUp[n] || 0, i); }
      else if (k && k.startsWith('qual:')) { const n = k.slice(5); s.quality[n] = s.quality[n] ? 0 : 1; }
      else if (k && k.startsWith('train:')) { const n = k.slice(6); s.training[n] = s.training[n] ? 0 : 1; }
      else if (k === 'mastery') s.mastery = tap(s.mastery || 0, i);
      else if (k === 'fstat') s.factions[i].status = Number(v);
      else if (k === 'cohadd') s.cohorts[i] = { name: '', type: '', kind: 'gang', weak: false, impaired: false, broken: false, armor: false };
      else if (k === 'cohkind') s.cohorts[i].kind = v;
      else if (k === 'cohflag') s.cohorts[i][v] = !s.cohorts[i][v];
      else if (act === 'claimgo') {
        const [r, c] = s.sel.split('-').map(Number), cl = T.claims[r][c];
        if (s.claims[s.sel]) { delete s.claims[s.sel]; toast(`${cl.name}: given up`, undo); }
        else if (reachable(r, c)) { s.claims[s.sel] = true; toast(`${cl.name}: claimed`, undo); }
        s.sel = null;
      } else if (act === 'crewadv') s.xp = 0;
      else return;
      paths = commit(before);
    });
    host.addEventListener('change', (e) => {
      const t = e.target;
      if (!t.closest || !t.closest('.bs') || t.id === 'bs-code') return;
      if (!codeOk()) return;
      const before = clone(s);
      if (t.dataset.f) s[t.dataset.f] = t.value;
      if (t.dataset.coh && s.cohorts[Number(t.dataset.coh)]) s.cohorts[Number(t.dataset.coh)][t.dataset.cf] = t.value;
      commit(before, false);
      later();
    });
    document.addEventListener('input', (e) => { if (e.target.matches && e.target.matches('textarea.auto')) grow(e.target); });
    keyActivate(host);

    // The Veteran picker's taps, as the prototype's vetClick and vetCircles (the crew's: other crew types).
    function vetClick(st, act, b, restore) {
      if (act === 'vet-open') { st.vetOpen = Number(b.dataset.i); const p = (st.veteran || [])[st.vetOpen]; st.vetSrc = p ? p.from : null; return true; }
      if (act === 'vet-src') { st.vetSrc = b.dataset.v; return true; }
      if (act === 'vet-cancel') { st.vetOpen = null; st.vetSrc = null; return true; }
      if (act === 'vet-pick') {
        const n = Number(b.dataset.i); st.veteran = st.veteran || [];
        while (st.veteran.length <= n) st.veteran.push(null);
        st.veteran[n] = { from: b.dataset.v, name: b.dataset.name }; st.vetOpen = null; st.vetSrc = null;
        toast(`${b.dataset.name} (${B.crews[b.dataset.v].name}): taken as Veteran`, restore);
        return true;
      }
      return false;
    }
    function vetCircles(st, was, now, restore) {
      st.veteran = (st.veteran || []).slice();
      if (now > was) { const n = [...Array(now).keys()].find((j) => !S.vetAbility(B, 'crew', st.veteran[j])); if (n != null) { st.vetOpen = n; st.vetSrc = null; } }
      else {
        const gone = st.veteran.slice(now).map((p) => S.vetAbility(B, 'crew', p)).filter(Boolean).map((a) => a.name);
        st.veteran = st.veteran.slice(0, now); if (st.vetOpen != null && st.vetOpen >= now) { st.vetOpen = null; st.vetSrc = null; }
        if (gone.length) toast(`Veteran: ${gone.join(', ')} dropped`, restore);
      }
    }

    if (document.body.classList.contains('bs-page')) { pinTop(); addEventListener('resize', pinTop); }
    draw();
    if (sync) sync.start();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', mount);
  else mount();
})(typeof window !== 'undefined' ? window : globalThis);
