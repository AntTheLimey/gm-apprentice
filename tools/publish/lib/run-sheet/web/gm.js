'use strict';
// The run sheet's GM page (spec §6.3): a thin DOM layer over `RunSheetState` (web/state.js, loaded
// first). The page keeps one { model, state, rev, stateId } and every click is an action: `reduce`,
// a redraw, then the action goes to the server. The server owns `rev`; the page never sends a state.
//
// Saving (5a decision 16, 5b decision 25): each action is applied here at once and queued. One
// `POST /api/actions` is in flight with everything queued; the server runs the same `reduce` on its
// own state and answers with it, and the page takes that state and re-applies what was queued since.
// Each action carries an id `<clientId>-<n>`, so `reduce` never applies one twice. An action the
// server could not apply comes back in `rejected`: it leaves the queue and the header names it.
// Answered is not saved: answered actions are kept until a `saved` event covers their rev, and go
// back to the head of the queue when the server turns out to be a new one (a crash before its
// write). `savedRev` is the disk's rev, from `saved` and from a `hello`'s `savedRev`, so either can
// prune. A 409 'session' reloads and drops the queue, and no action is taken until the new session is
// in. A network failure shows "Not connected" until the server answers again; then the page rebases
// its queue on the server's state.
//
// The seam (`window.RunSheetPage`): `dispatch`, `model()`, `state()`, `derived()`, `ui`, `render()`
// and `parts`, an array of { beatButtons(beat) -> html, side() -> html|null, click(event) -> bool,
// probe() -> object, sheetTop(derived) -> html, beforeBeat(beat) -> html, sectionButtons(id) -> html, focusAttrs: [attribute],
// pane(derived) -> { title, beat, cut } | null }. A part's `pane` makes `#sheet` the fight's right pane
// (plan 6a Task 10): the cut, the whole beat or the whole sheet under a bar, in its own scroll.
// Scripts loaded after this one push parts in (the fight view, gm-fight.js); the page calls them on
// every draw. A part that takes the right column puts `part-side` on `#app`. The page holds no dice code: rolls come from the server.
(function () {
  // The sides' colours (plan 6a Task 9), one table for the page's variables and the Colours menu's swatches.
  // Order: PC, ally, foe, neutral. Every colour reaches 4.5:1 as text on the page, panel and current-row
  // backgrounds in its mode (test/run-sheet-side-colours.test.js is the judge). Colour-blind safe is the
  // Okabe-Ito hues. Three light values are darkened from v8 to pass on the current-turn row: Pens' PC
  // and neutral (from #2e7d3c and #6b7078, 4.3 and 4.2:1) and Colour-blind safe's PC (from #0072b2, 4.37:1). The
  // vault setting's own-colour defaults (lib/settings/registry.js) are the Pens light set, and a test holds them equal.
  const SIDE_NAMES = ['pc', 'ally', 'foe', 'neutral'];
  const SIDE_PRESETS = {
    pens: { light: ['#2c7739', '#7a3fb0', '#b3261e', '#646870'], dark: ['#6fcf7f', '#c39bf0', '#f0766b', '#a7abb2'] },
    colour_blind: { light: ['#006ca9', '#8f3f73', '#7a5300', '#5f646b'], dark: ['#56b4e9', '#cc79a7', '#f0e442', '#a7abb2'] },
  };
  // A choice is { preset, own: { pc, ally, foe, neutral } }; my own colours are one set for both modes.
  function swatches(choice, mode) {
    const c = choice || {};
    if (c.preset === 'own' && c.own) return SIDE_NAMES.map((n, i) => c.own[n] || SIDE_PRESETS.pens.light[i]);
    return (SIDE_PRESETS[c.preset] || SIDE_PRESETS.pens)[mode === 'dark' ? 'dark' : 'light'].slice();
  }
  const sideVars = (colours) => colours.map((c, i) => `--${SIDE_NAMES[i]}:${c}`).join(';');
  // The light set on :root, the dark set under the dark media query (and the forced-dark theme).
  function sideCss(choice) {
    const own = Boolean(choice) && choice.preset === 'own';
    if (own) return `:root{${sideVars(swatches(choice, 'light'))}}`;
    const dark = sideVars(swatches(choice, 'dark'));
    return `:root{${sideVars(swatches(choice, 'light'))}}@media (prefers-color-scheme: dark){:root:not([data-theme="light"]){${dark}}}:root[data-theme="dark"]{${dark}}`;
  }
  if (typeof window === 'undefined') {
    if (typeof module !== 'undefined' && module.exports) module.exports = { SIDE_PRESETS, sideCss, swatches };
    return;
  }
  const RS = window.RunSheetState;
  const $ = (s) => document.querySelector(s);
  const params = new URLSearchParams(location.search);
  const PROBE = params.get('probe') === '1';
  const probeErrors = [];
  if (PROBE) {
    window.addEventListener('error', (e) => { probeErrors.push(String(e.message || e)); });
    window.addEventListener('unhandledrejection', (e) => { probeErrors.push(String((e.reason && e.reason.message) || e.reason)); });
  }

  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const stem = (p) => String(p || '').split('/').pop().replace(/\.md$/i, '');
  // a PC's short name, past any title (Session 17: Viscount Adrien is Adrien); players.js keeps the same list
  const TITLE = /^(?:viscount|viscountess|lord|lady|sir|dame|earl|countess|count|baroness|baron|duchess|duke|marchioness|marquess|marquis|princess|prince|queen|king|captain|capt|colonel|col|major|general|admiral|commander|lieutenant|lt|sergeant|sgt|corporal|cpl|private|havildar|subedar|jemadar|naik|sepoy|inspector|constable|reverend|rev|father|brother|sister|mother|dr|doctor|professor|prof|mr|mrs|miss|ms|master|mistress|madame|mme|monsieur|herr|frau|signor|signora|don|rajah|raja|rani|nawab|begum|maharaja|maharani|pandit|munshi|the)\.?$/i;
  const first = (n) => { const w = String(n || '').replace(/[*_]/g, '').split(' ').filter(Boolean); const i = w.findIndex((x) => !TITLE.test(x)); return w[i < 0 ? 0 : i] || ''; };
  const encodePath = (p) => String(p).split('/').map(encodeURIComponent).join('/');
  const picUrl = (p) => (p ? `/vault/${encodePath(p)}` : null);
  const hhmm = (iso) => { const d = new Date(iso); return Number.isNaN(d.getTime()) ? '' : d.toTimeString().slice(0, 5); };
  // A tab's name for itself (not a die: the dice live on the server). Short, and different per tab.
  const randomId = () => {
    const c = window.crypto || {};
    if (c.randomUUID) return c.randomUUID().slice(0, 8);
    return `${Date.now().toString(16)}${Math.floor(performance.now()).toString(16)}`.slice(-8);
  };

  // ------------------------------------------------------------------ the one page state
  const G = {
    model: null, session: null, stateId: null, tableLog: null, tableLogOnFirst: false, serverId: null,
    state: null, rev: 0,
    pending: [], answered: [], inflight: false, clientId: randomId(), seq: 0, switching: false,
    down: false, putFailing: false, saveFailed: false, putRev: 0, savedRev: 0, heardRev: 0,
    retry: null, resyncTimer: null, notes: [], drafts: {},
    // badVital: an end-panel figure refused (`rowId|field` -> { text, why, saved }), kept as typed and never saved, until
    // the saved figure changes by another route
    ui: { focus: null, focusGroup: null, armed: null, record: '', copyMsg: '', hits: {}, badVital: {} },
    modelAt: 0,
    view: null, viewTicket: 0, drawerNote: null,
  };
  const parts = []; // RunSheetPage.parts: see the seam at the end
  const MAX_SEND = 200; // the server takes at most 200 actions in one POST
  // A status typed on a PC or ally row reaches the players word for word (Review L7): the fight view's
  // `other…` box uses this placeholder.
  const OTHER_STATUS_PLACEHOLDER = 'other… (players see it as typed)';

  // Tests only: count requests by route, so a test can say no whole state was ever sent.
  const requests = {};
  if (PROBE && window.fetch) {
    const send = window.fetch.bind(window);
    window.fetch = (url, opts = {}) => {
      const k = `${String(opts.method || 'GET').toUpperCase()} ${String(url).split('?')[0]}`;
      requests[k] = (requests[k] || 0) + 1;
      return send(url, opts);
    };
  }

  // UI-only memory: folds and Read-aloud. Never the play state; a browser that keeps nothing still works.
  const mem = {
    key: (k) => `rs:${G.stateId}:${k}`,
    get(k) { try { return window.localStorage.getItem(this.key(k)); } catch (e) { return null; } },
    set(k, v) { try { if (v == null) window.localStorage.removeItem(this.key(k)); else window.localStorage.setItem(this.key(k), v); } catch (e) { /* not kept */ } },
  };

  // ------------------------------------------------------------------ talking to the server
  async function getJson(url) {
    const res = await fetch(url, { cache: 'no-store' });
    let body = null;
    try { body = await res.json(); } catch (e) { /* not JSON */ }
    if (!res.ok) { const err = new Error((body && body.error) || `${url}: ${res.status}`); err.status = res.status; throw err; }
    return body;
  }

  function note(text, { kind = '', id = null } = {}) {
    if (id && G.notes.some((n) => n.id === id)) return;
    G.notes.push({ text, kind, id: id || `n${G.notes.length}-${Date.now()}` });
    renderNotes();
  }

  function takeModel(m) {
    G.model = m.model;
    G.session = m.session;
    G.tableLog = m.tableLog;
    G.tableLogOnFirst = !!m.tableLogOnFirst;
    serverIs(m.serverId);
    G.modelAt = Date.now();
    if (sideKept && sideKept.base !== baseOf(G.model.sideColours)) dropKept();
    applySides();
    for (const n of m.notices || []) {
      if (n.kind === 'record-kept') note(keptText(n.path), { id: `kept:${n.path}` });
      else if (n.kind === 'state-broken') note(n.text, { kind: 'bad', id: `broken:${n.path}` });
    }
    takeStatus({
      saving: (m.notices || []).some((n) => n.kind === 'save-failing') ? 'failing' : 'ok',
      record: (m.notices || []).some((n) => n.kind === 'record-failing') ? 'failing' : 'ok',
      recordError: ((m.notices || []).find((n) => n.kind === 'record-failing') || {}).error,
    });
  }
  const recordFailedText = (error) => `The Table Log could not be written: ${error || 'no reason given'}. The sheet keeps the state and tries again.`;
  // What the server says about saving and the record, whenever the page connects or loads.
  function takeStatus(st) {
    if (!st) return;
    G.saveFailed = st.saving === 'failing';
    // a filing running now (Task 11b, F3): the title box says so and is read-only until it ends
    if (G.filing !== Boolean(st.filing) && !G.filedWait) { G.filing = Boolean(st.filing); if (G.model) update(); }
    if (st.record === 'failing') note(recordFailedText(st.recordError), { kind: 'bad', id: `rf:${st.recordError}` });
    else recordOk();
    indicator();
  }
  function recordOk() {
    const before = G.notes.length;
    G.notes = G.notes.filter((n) => !String(n.id).startsWith('rf:'));
    if (G.notes.length !== before) renderNotes();
  }
  const keptText = (p) => `The Table Log was changed outside the sheet; the earlier text is kept at ${p}.`;

  // A new server (a restart, maybe after a crash before its write): what it answered but never saved
  // goes back to the head of the queue. `applied` drops any that did reach the disk (Review M2). Its revs
  // are the new server's from here on, so the save counters start again.
  function serverIs(id) {
    if (G.serverId && id && id !== G.serverId) {
      const queued = new Set(G.pending.map((p) => p.a.id));
      G.pending = G.answered.filter((x) => !queued.has(x.a.id)).map(({ a, at }) => ({ a, at })).concat(G.pending);
      G.answered = [];
      G.putRev = 0;
      G.savedRev = 0;
      G.heardRev = 0;
    }
    if (id) G.serverId = id;
  }
  // The server has `rev` on disk (a `saved` event, or a `hello`'s savedRev): what it answered up to there
  // is safe, and is forgotten.
  function saved(rev) {
    G.savedRev = Math.max(G.savedRev, rev);
    prune();
  }
  function prune() { G.answered = G.answered.filter((x) => x.rev > G.savedRev); }

  function rebase(serverState, rev) {
    let s = serverState;
    for (const p of G.pending) s = RS.reduce(s, p.a, p.at);
    G.state = s;
    G.rev = rev;
  }

  // Every change: reduce, redraw, send.
  function act(a) {
    if (G.switching) return; // the sheet is changing session: nothing is done to the old one
    // a title still being typed goes first: the filing the next action may start takes it (D2)
    if (a.type !== 'setTitle' && G.ui.titleDraft != null) commitTitle();
    a.id = `${G.clientId}-${++G.seq}`;
    const at = new Date().toISOString();
    a.at = at; // the server keeps the action's own time (Review L2), so a queued action logs when it was done
    G.state = RS.reduce(G.state, a, at);
    G.pending.push({ a, at });
    update();
    pump();
  }

  async function pump() {
    if (G.inflight || !G.pending.length || G.down || G.retry || G.switching) return;
    G.inflight = true;
    const batch = G.pending.slice(0, MAX_SEND);
    indicator();
    let res;
    try {
      res = await fetch('/api/actions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ stateId: G.stateId, base: G.rev, actions: batch.map((p) => p.a), clientId: G.clientId }),
      });
    } catch (e) {
      G.inflight = false;
      lost();
      return;
    }
    let body = null;
    try { body = await res.json(); } catch (e) { /* not JSON */ }
    G.inflight = false;
    if (res.ok && body && typeof body.rev === 'number' && body.state && typeof body.state === 'object') {
      const sent = new Set(batch.map((p) => p.a.id));
      G.pending = G.pending.filter((p) => !sent.has(p.a.id));
      const rejected = Array.isArray(body.rejected) ? body.rejected : [];
      const bad = new Set(rejected.map((x) => x.id));
      for (const p of batch) if (!bad.has(p.a.id)) G.answered.push({ a: p.a, at: p.at, rev: body.rev });
      for (const x of rejected) note(`One change could not be applied: ${x.type}.`, { kind: 'bad', id: `rejected:${x.id}` });
      G.putRev = Math.max(G.putRev, body.rev);
      G.putFailing = false;
      const before = JSON.stringify(G.state);
      rebase(body.state, body.rev);
      prune();
      if (JSON.stringify(G.state) !== before) update();
      else indicator();
      // another window wrote while this answer was on its way: its state is newer than ours (proof M3)
      if (!G.pending.length && G.heardRev > G.rev) refresh();
      pump();
      return;
    }
    if (res.status === 409 && body) { await conflict(body); return; }
    // The server could not take the batch at all (Review L6): sending it again would fail again. Drop it,
    // say so, and take the server's state, so its local effect goes too.
    if (res.status === 400) {
      const sent = new Set(batch.map((p) => p.a.id));
      G.pending = G.pending.filter((p) => !sent.has(p.a.id));
      const what = batch.length === 1 ? 'One change' : `${batch.length} changes`;
      note(`${what} could not be applied: ${(body && body.error) || 'the server refused them'}.`, { kind: 'bad', id: `refused:${batch[0].a.id}` });
      try {
        const st = await getJson('/api/state');
        if (st.stateId === G.stateId) rebase(st.state, st.rev);
      } catch (e) { lost(); return; }
      update();
      pump();
      return;
    }
    G.putFailing = true;
    indicator();
    G.retry = setTimeout(() => { G.retry = null; pump(); }, 2000);
  }

  async function conflict(body) {
    if (body.reason === 'session') {
      const was = G.session ? G.session.label : 'another session';
      G.pending = [];
      G.answered = [];
      // No action until the new session's model and state are both in: one taken meanwhile would be
      // made against the old sheet and lost.
      G.switching = true;
      try {
        const m = await getJson('/api/model');
        const st = await getJson('/api/state');
        takeModel(m);
        G.stateId = st.stateId;
        loadKept();
        applySides();
        G.serverId = st.serverId || G.serverId;
        G.state = st.state;
        G.rev = st.rev;
        // the save counters are the new session's: the old one's revs mean nothing here
        G.putRev = st.rev;
        G.savedRev = st.rev;
      } catch (e) { G.switching = false; lost(); return; }
      G.switching = false;
      note(`This page was showing ${was}; it now shows ${body.label || (G.session && G.session.label) || 'another session'}.`);
      update();
      return;
    }
    // 'stale': another window changed the sheet. Take its state and re-apply every pending action.
    try {
      const st = await getJson('/api/state');
      serverIs(st.serverId);
      rebase(st.state, st.rev);
    } catch (e) { lost(); return; }
    note('Another window changed the sheet; reloaded.', { id: `stale:${G.rev}` });
    update();
    pump();
  }

  // The server stopped answering: keep the pending actions and ask again every 2 s.
  function lost() {
    G.down = true;
    indicator();
    if (!G.resyncTimer) G.resyncTimer = setTimeout(resync, 2000);
  }
  // The vault's run sheet settings as a hello carries them (#941 review): each one that differs from the page's is
  // applied the way its own event would have applied it (update() for a redraw, so typing, focus and caret survive).
  function applySettings(m) {
    if (!G.model || !m) return;
    if (typeof m.oneSection === 'boolean' && m.oneSection !== Boolean(G.model.oneSection)) oneSectionTurned(m.oneSection);
    if (typeof m.rowDamageBox === 'boolean' && m.rowDamageBox !== Boolean(G.model.rowDamageBox)) {
      for (const p of parts) if (p.rowBoxChanged) p.rowBoxChanged(m.rowDamageBox);
      G.model.rowDamageBox = m.rowDamageBox;
      update();
    }
    const c = readChoice(m.sideColours);
    if (c && JSON.stringify(c) !== JSON.stringify(readChoice(G.model.sideColours))) { G.model.sideColours = c; dropKept(); applySides(); }
  }
  async function resync() {
    G.resyncTimer = null;
    let st;
    try { st = await getJson('/api/state'); } catch (e) { lost(); return; }
    // the server now runs another session: its label is the one to name, never this page's own
    if (st.stateId !== G.stateId) { await conflict({ reason: 'session', label: st.label || '' }); G.down = false; indicator(); return; }
    // two recoveries can cross (the retry timer's and a hello's): the same server's older state never rolls
    // back a newer one an answer brought meanwhile, whose actions have left the queue
    if (st.serverId && st.serverId === G.serverId && st.rev < G.rev) { G.down = false; indicator(); pump(); return; }
    serverIs(st.serverId);
    rebase(st.state, st.rev);
    G.down = false;
    update();
    pump();
  }

  // Another window wrote: take the server's state when nothing of ours is waiting. While ours is on its
  // way, the answer's end asks again if the other write is newer than the answer (proof M3). A redraw
  // keeps the box being typed in (update).
  async function refresh() {
    if (G.inflight || G.pending.length) return;
    try {
      const st = await getJson('/api/state');
      if (G.inflight || G.pending.length || st.stateId !== G.stateId) return;
      // a new server (a restart): what it answered but never saved goes again, on its state
      if (st.serverId && st.serverId !== G.serverId) { serverIs(st.serverId); rebase(st.state, st.rev); update(); pump(); return; }
      // an answer no newer than the state shown (two refreshes crossed, or our own answer) never rolls the view back
      if (st.rev <= G.rev) return;
      G.state = st.state;
      G.rev = st.rev;
      update();
    } catch (e) { lost(); }
  }

  function listen() {
    let es;
    try { es = new EventSource('/api/events'); } catch (e) { return; }
    const data = (ev) => { try { return JSON.parse(ev.data); } catch (e) { return {}; } };
    es.addEventListener('hello', (ev) => {
      const d = data(ev);
      // a setting changed while this page was not listening (cut off, or before its first hello) sent its event to
      // nobody: every hello carries the vault's settings, the first too: a change made before it arrived is not missed. A hello
      // with none (the vault's settings could not be read) changes nothing: the model's defaults would undo the GM's.
      if (d.settings) applySettings(d.settings);
      const restarted = G.serverId && d.serverId && d.serverId !== G.serverId;
      serverIs(d.serverId); // first: a new server's revs say nothing of what the old one answered
      if (typeof d.savedRev === 'number') saved(d.savedRev);
      if (d.status) takeStatus(d.status);
      if (G.down || restarted) { if (G.resyncTimer) { clearTimeout(G.resyncTimer); G.resyncTimer = null; } resync(); }
      indicator();
      loadView();
    });
    es.addEventListener('saved', (ev) => {
      saved(data(ev).rev || 0);
      G.saveFailed = false;
      indicator();
      loadView();
    });
    es.addEventListener('players-ok', () => loadView());
    // Another window saved the colours: the vault's answer wins over whatever a failed save left here.
    es.addEventListener('side-colours', (ev) => {
      const c = readChoice(data(ev));
      if (!c || !G.model) return;
      G.model.sideColours = c;
      dropKept();
      applySides();
    });
    // Another window turned the fight rows' damage box on or off (#916): the vault's answer, drawn here too.
    es.addEventListener('row-damage-box', (ev) => {
      const d = data(ev);
      if (!G.model || typeof d.on !== 'boolean' || G.model.rowDamageBox === d.on) return;
      for (const p of parts) if (p.rowBoxChanged) p.rowBoxChanged(d.on);
      G.model.rowDamageBox = d.on;
      // update(), not render(): a jot or a box being typed in keeps its words, focus and caret (#937 review)
      update();
    });
    // Another window turned one section at a time on or off (#918): the vault's answer, drawn here too.
    es.addEventListener('one-section', (ev) => {
      const d = data(ev);
      if (!G.model || typeof d.on !== 'boolean' || Boolean(G.model.oneSection) === d.on) return;
      oneSectionTurned(d.on);
    });
    es.addEventListener('save-failed', () => { G.saveFailed = true; indicator(); });
    es.addEventListener('state', (ev) => {
      const d = data(ev);
      if (d.clientId === G.clientId) return;
      if (typeof d.rev === 'number') G.heardRev = Math.max(G.heardRev, d.rev);
      probe();
      refresh();
    });
    es.addEventListener('record-kept', (ev) => { const d = data(ev); if (d.path) note(keptText(d.path), { id: `kept:${d.path}` }); });
    // the filing's start and end (Task 11b, F3); its end waits for the model that says what it was filed as
    es.addEventListener('filing', (ev) => {
      const on = Boolean(data(ev).on);
      if (!on && G.filedWait) return;
      if (G.filing !== on) { G.filing = on; update(); }
    });
    es.addEventListener('record-filed', (ev) => {
      const d = data(ev);
      if (d.path && !G.tableLog) { G.tableLog = d.path; update(); }
      // a session from the record is named now: the model says under what (the title box's "Filed as")
      if (G.session && G.session.fromRecord) {
        G.filedWait = true;
        const done = () => { G.filedWait = false; G.filing = false; update(); };
        // a read that fails is tried again each second, for half a minute (the filing never is): the session is filed,
        // and the title box stays read-only until the model says under what (CodeRabbit #895)
        let tries = 0;
        const read = () => getJson('/api/model').then((m) => { takeModel(m); done(); }).catch(() => {
          if (!G.filedWait) return;
          if (++tries < 30) setTimeout(read, 1000); else done();
        });
        read();
      }
    });
    es.addEventListener('record-failed', (ev) => { const d = data(ev); recordOk(); note(recordFailedText(d.error), { kind: 'bad', id: `rf:${d.error}` }); });
    es.addEventListener('record-ok', () => recordOk());
    es.onerror = () => { if (!G.down) lost(); };
  }

  function saveWord() {
    if (G.down) return ['Not connected', 'bad', 'The server is not answering; the page keeps what you do and sends it when it is back.'];
    if (G.putFailing || G.saveFailed) return ['Not saving', 'bad', 'The server could not keep the last change; it keeps trying.'];
    if (G.inflight || G.pending.length || G.savedRev < G.putRev) return ['Saving…', 'wait', 'On its way to the vault.'];
    return ['Saved', '', 'Kept in the vault.'];
  }
  function indicator() {
    const [word, cls, title] = saveWord();
    const el = $('#saved');
    if (el) { el.textContent = word; el.className = `saved ${cls}`; el.title = title; }
    probe();
  }

  // ------------------------------------------------------------------ lookups
  const D = () => RS.derive(G.model, G.state);
  const noteInfo = (p) => (G.model.notes && G.model.notes[p]) || (G.model.placeNotes && G.model.placeNotes[p]) || null;
  const castOf = (p) => (G.model.cast || []).find((c) => c.note === p) || null;
  const pcOf = (p) => (G.model.pcs || []).find((x) => x.note === p) || null;
  // a place goes by its title, the reader's one rule (place-name.js): never a folder note's "index"
  // the no-Plan page names every note by the record's display name first (Task 11b, F11: never a raw file stem)
  const recName = (p) => { const r = G.model && G.model.record; return (r && r.names && r.names[p]) || null; };
  // a name that is only its file's stem reads as words (#950: "Adrien_de_Montferrand" on the sheet)
  const spaced = (p, n) => (typeof n === 'string' && n === stem(p) ? n.replace(/_/g, ' ') : n);
  const nameOf = (p) => spaced(p, rawNameOf(p));
  const rawNameOf = (p) => { const rn = recName(p); if (rn) return rn; const pc = pcOf(p); if (pc) return pc.name; const c = castOf(p); if (c) return c.name; const n = noteInfo(p); return n ? (n.title || n.name) : stem(p); };
  const portraitOf = (p) => { const pc = pcOf(p); if (pc && pc.portrait) return pc.portrait; const n = noteInfo(p); if (n && n.portrait) return n.portrait; const c = castOf(p); return c ? c.portrait : null; };
  const unmaskOf = (p) => { const n = noteInfo(p); return n && n.unmask ? n.unmask : null; };
  const isUnmasked = (d, p) => d.unmaskedNow.some((u) => u.note === p);
  // a link's words: a file's underscored name reads as words (#950: "Marcus_Hale" in Who's here)
  const words = (t) => (typeof t === 'string' && t.includes('_') && !/\s/.test(t.trim()) ? t.replace(/_+/g, ' ').trim() : t);
  const link = (p, text) => (p ? `<a class="lk" data-note="${esc(p)}">${esc(words(text) || nameOf(p))}</a>` : esc(words(text) || ''));
  function face(p, cls = 'face', d = null) {
    const um = d && isUnmasked(d, p) ? unmaskOf(p) : null;
    const pic = (um && um.portrait) || portraitOf(p);
    const nm = (um && um.name) || nameOf(p);
    if (pic) return `<img class="${cls}" src="${esc(picUrl(pic))}" alt="">`;
    return `<span class="${cls}" aria-hidden="true">${esc(String(nm || '?').trim().charAt(0).toUpperCase())}</span>`;
  }
  const pcs = () => G.model.pcs || [];
  // the party's companions (#982): placed on a scene as a PC is, never a PC (no player, no sheet)
  const companions = () => G.model.companions || [];
  const isCompanion = (p) => companions().some((c) => c.note === p);
  // whether the players have seen a person by name: Shown tonight, named in a fight, or the reader's seenFrom (the players'
  // view's rule for a companion, players.js partyPerson)
  const seenByPlayers = (p) => Boolean((G.state.shownEver || {})[p] || (G.state.seenEver || {})[p] || (G.model.seenFrom || {})[p]);
  const posOf = (pc) => G.state.positions[pc] || null;
  // the companions placed anywhere: Everyone and Move them take them along with the PCs; one not placed stays where it is
  const placedCompanions = () => companions().filter((c) => posOf(c.note)).map((c) => c.note);
  // a group's party: its PCs, then its companions
  const partyOf = (g) => (g ? g.pcs.concat(g.companions || []) : []);
  const pcsAtBeat = (key) => pcs().filter((p) => { const x = posOf(p.note); return x && x.beat === key; });
  const pcsAtSpot = (key, spot, hub) => pcs().filter((p) => { const x = posOf(p.note); return x && x.beat === key && (hub ? x.spot === spot : true); });

  // ------------------------------------------------------------------ the players' screen: groups and targets
  const SHOW = window.RunSheetShow;
  const PERSON_TYPES = new Set(['npc', 'creature']);
  const typeOf = (p) => { const n = noteInfo(p) || castOf(p); return n ? String(n.type || '').toLowerCase() : ''; };
  // a companion is never Shown as a person (#982): it reaches the players only by being placed, so every Show (Who's here,
  // a card's people, People, the drawer) leaves it out, and the preview's people line up with the players' view
  const showablePerson = (p) => Boolean(p) && PERSON_TYPES.has(typeOf(p)) && !isCompanion(p);
  const COMPANION_NOTE = '<span class="note">travels with the party: place them on the Here strip</span>';
  const showableMaps = () => G.model.showableMaps || [];
  const mapName = (p) => { const m = (G.model.mapNotes || {})[p]; return (m && m.name) || stem(p); };
  const groups = () => (SHOW && G.model && G.state ? SHOW.groupsOf(G.model, G.state) : []);
  // Every panel on the players' screen (#914): the groups of PCs and each place the GM put up by itself, as players.js
  // draws them. Show goes to one of these; Where they are and Move them stay with the groups of PCs.
  // what is up on the players' screen; allPanels also has the ones the GM took off with PCs still there (hidden)
  const allPanels = () => (SHOW && G.model && G.state ? SHOW.groupsOf(G.model, G.state, { open: true }) : []);
  // the same rule the players' view uses (players.js): a hidden panel stays off unless the running fight shows on it,
  // a group it started with or one a ticked PC stands in (FM.fightGroupKeys; both reviews of the Session 17 train)
  const fightKeys = (all) => (G.state && G.state.fight && window.RunSheetFightMath ? window.RunSheetFightMath.fightGroupKeys(G.state.fight, all) : []);
  const panels = () => { const all = allPanels(); const fk = fightKeys(all); return all.filter((g) => !g.hidden || fk.includes(g.key)); };
  const panelOf = (g) => (G.state.panels && G.state.panels[g]) || { people: [], backdrop: null, placeOff: false };
  // The focused group (plan decision 12): the last group whose beat the GM touched, else the first group.
  function focusedGroup(gs = panels()) {
    if (!gs.length) return null;
    if (G.ui.focusGroup && gs.some((g) => g.key === G.ui.focusGroup)) return G.ui.focusGroup;
    // a place up by itself was focused last (#914, PRENTICE review 1): among the groups of PCs, the last one touched
    if (G.ui.pcGroup && gs.some((g) => g.key === G.ui.pcGroup)) return G.ui.pcGroup;
    const atBeat = G.ui.focus && gs.find((g) => g.beat === G.ui.focus);
    return (atBeat || gs[0]).key;
  }
  // Where a beat's Show goes: the beat's own group (the focused one when a hub has several), else the focused group.
  // Nothing up and nobody placed: the beat's own panel, which Show puts up (#952: no Show button anywhere, otherwise).
  function groupForBeat(b, gs = panels()) {
    const own = b.contingency ? [] : gs.filter((g) => g.beat === b.key);
    if (!own.length) return focusedGroup(gs) || b.key;
    const f = focusedGroup(gs);
    return own.some((g) => g.key === f) ? f : own[0].key;
  }
  // A group's name for the GM: the beat's title, and the spot at a hub.
  function groupLabel(key, d = D()) {
    for (const b of d.beats) {
      if (b.key === key) return b.title;
      const sp = (b.spots || []).find((x) => x.key === key);
      if (sp) return `${b.title} · ${sp.name}`;
    }
    return key;
  }
  const touch = (group) => {
    if (!group) return;
    G.ui.focusGroup = group;
    if (groups().some((g) => g.key === group)) G.ui.pcGroup = group;
  };
  // The focused group of PCs (#914, PRENTICE review 1): who a fight ticks and stands for; never a place up by itself.
  const focusedPcGroup = () => focusedGroup(groups());

  // ------------------------------------------------------------------ Move them (plan 6a Task 7, review F13)
  // Every place in the vault the party can go: the reader's placeKeys, each with its own note's name.
  const FM = window.RunSheetFightMath;
  // Each goes by its title (the reader's one rule, place-name.js: name, first alias, a folder note's folder, the
  // stem with `_` as spaces); two that would show the same carry their folder in brackets (review M1).
  function knownPlaces() {
    const keys = G.model.placeKeys || {};
    const list = Object.keys(keys).map((note) => {
      const n = noteInfo(note) || {};
      const aliases = Array.isArray(n.aliases) ? n.aliases : [];
      const name = n.title || (n.named && n.name) || aliases[0] || stem(note).replace(/_/g, ' ');
      return { note, name, type: 'location', aliases };
    });
    const count = new Map();
    for (const p of list) count.set(p.name.toLowerCase(), (count.get(p.name.toLowerCase()) || 0) + 1);
    for (const p of list) {
      if (count.get(p.name.toLowerCase()) < 2) continue;
      const folder = p.note.split('/').slice(-2, -1)[0];
      if (folder) p.name = `${p.name} (${folder})`;
    }
    return list.sort((a, b) => a.name.localeCompare(b.name));
  }
  const NEW_PLACE = (t) => `+ New place: ${t}`;
  // Enter in an empty Move box (audit S6): said beside the box, never in a browser bubble
  const MOVE_EMPTY = 'Type a place, or pick one from the list';
  const placeChoices = (text) => (FM ? FM.addChoices(knownPlaces(), text, RS.castSearch, 8, NEW_PLACE) : []);
  // A group's place, for the GM: its beat's place (or spot's), else the place beat's, else its beat's title.
  function groupPlace(g, d = D()) {
    const b = d.beats.find((x) => x.key === g.beat);
    const spot = b && g.spot ? (b.spots || []).find((x) => x.key === g.spot) : null;
    const place = (spot && spot.note) || (b && b.place) || null;
    return place ? link(place) : esc(groupLabel(g.key, d));
  }
  // The box: type a place (the page's own list under it offers the near ones; no browser datalist as well, final
  // review P-A2). Enter takes a known place its words truly name (FM.enterChoice), and with none, makes the typed place, as "+ New place: <typed>" under
  // it does (audit S6, which overturned P-S10's explicit choice only). Enter with nothing typed says so beside the box.
  // `where` tells a group's boxes apart (Hand over, a Here strip): each keeps its own focus and choices.
  function moveBoxHTML(group, where) {
    const id = `${where}|${group}`;
    const hits = (G.ui.moveHits && G.ui.moveHits[id]) || [];
    const say = (G.ui.moveSay || {})[id] || '';
    return `<span class="movebox"><input data-moveg="${esc(group)}" data-movebox="${esc(id)}" placeholder="Move them to…" aria-label="Move ${esc(groupWho(group))} to a place" autocomplete="off"><span class="hits" data-mhits="${esc(id)}">${moveHitsHTML(group, hits)}</span><span class="warn movesay" data-movesay="${esc(id)}" role="status">${esc(say)}</span></span>`;
  }
  function moveSay(id, text) {
    G.ui.moveSay = G.ui.moveSay || {};
    if (text) G.ui.moveSay[id] = text; else delete G.ui.moveSay[id];
    const el = document.querySelector(`[data-movesay="${CSS.escape(id)}"]`);
    if (!el) return;
    el.textContent = text || '';
    // a box at the window's bottom edge: the words come into view under it
    if (text) el.scrollIntoView({ block: 'nearest' });
  }
  function moveHitsHTML(group, hits) {
    return hits.map((c) => (c.isNew
      ? `<button type="button" class="new" data-movenew="${esc(c.name)}" data-moveg="${esc(group)}">${esc(c.label)}</button>`
      : `<button type="button" data-movepick="${esc(c.note)}" data-moveg="${esc(group)}">${esc(c.name)}</button>`)).join('');
  }
  const groupWho = (key) => partyOf(groupByKey(key)).map((p) => first(nameOf(p))).join(', ');
  // The Move list closes on Esc and on any press outside its box (final review P-A1), as the Colours menu does: the
  // press goes on to do what it says, and the typed words stay in the box. `keep` is the box pressed in, if any.
  function closeMoveLists(keep = null) {
    let closed = false;
    for (const [id, hits] of Object.entries(G.ui.moveHits || {})) {
      if (id === keep || !hits.length) continue;
      G.ui.moveHits[id] = [];
      const box = document.querySelector(`[data-mhits="${CSS.escape(id)}"]`);
      if (box) box.innerHTML = '';
      closed = true;
    }
    return closed;
  }
  // A box that still holds typed words opens its list again when it is pressed or tabbed back into (re-review).
  function reopenMoveList(input) {
    if (!input || !input.value.trim()) return;
    const id = input.dataset.movebox;
    G.ui.moveHits = G.ui.moveHits || {};
    if ((G.ui.moveHits[id] || []).length) return;
    G.ui.moveHits[id] = placeChoices(input.value);
    const box = document.querySelector(`[data-mhits="${CSS.escape(id)}"]`);
    if (box) box.innerHTML = moveHitsHTML(input.dataset.moveg, G.ui.moveHits[id]);
    placeMoveList(box);
  }
  // The Move list opens upward when it would run past the window's bottom and there is more room above
  // (PRENTICE's PR review 2)
  function placeMoveList(box) {
    if (!box) return;
    box.classList.remove('up');
    if (!box.firstChild) return;
    const r = box.getBoundingClientRect();
    const input = box.parentElement.querySelector('input[data-movebox]');
    const top = input ? input.getBoundingClientRect().top : r.top;
    if (r.bottom > window.innerHeight && top > window.innerHeight - r.top) box.classList.add('up');
  }
  document.addEventListener('pointerdown', (ev) => {
    const mb = ev.target.closest && ev.target.closest('.movebox');
    const input = mb && mb.querySelector('input[data-movebox]');
    closeMoveLists(input ? input.dataset.movebox : null);
    if (input && ev.target === input) reopenMoveList(input);
  }, true);
  document.addEventListener('focusin', (ev) => { if (ev.target.matches && ev.target.matches('input[data-movebox]')) reopenMoveList(ev.target); });
  // Move a group's PCs to a known place (`note`) or a typed one (`name`). The place's beat becomes the focus.
  function moveGroup(group, { note, name }) {
    const whole = groupByKey(group);
    if (!whole || !whole.pcs.length) return;
    // on the no-Plan page the GM may pick PCs in the row (Task 8 fix round 1): Move them moves those as a group of their
    // own, else the whole row
    const picked = whole.pcs.filter((p) => (G.ui.picked || {})[p] === whole.key);
    // the whole group takes its companions along (#982); PCs picked on the no-Plan page go alone
    const g = { ...whole, pcs: picked.length ? picked : partyOf(whole) };
    for (const p of g.pcs) if (G.ui.picked) delete G.ui.picked[p];
    if (G.ui.moveHits) for (const k of Object.keys(G.ui.moveHits)) if (k.endsWith(`|${group}`)) delete G.ui.moveHits[k];
    if (G.ui.moveSay) for (const k of Object.keys(G.ui.moveSay)) if (k.endsWith(`|${group}`)) delete G.ui.moveSay[k];
    document.querySelectorAll(`input[data-moveg="${CSS.escape(group)}"]`).forEach((box) => { box.value = ''; });
    const names = g.pcs.map((p) => first(nameOf(p)));
    let key;
    // a place the Plan has a beat or hub spot for is that beat (review I1); only any other gets a place beat
    const plan = note ? RS.planTarget(G.model, G.state, note) : null;
    if (plan) {
      key = plan.beat;
      act({ type: 'moveGroup', pcs: g.pcs, companions: g.pcs.filter(isCompanion), place: note, title: nameOf(note), to: plan, names });
      G.ui.focus = key;
      touch(plan.spot || plan.beat);
      update();
      goTo(`beat:${key}`);
      return;
    }
    if (note) {
      key = (G.model.placeKeys || {})[note];
      if (!key) return;
      act({ type: 'moveGroup', pcs: g.pcs, companions: g.pcs.filter(isCompanion), place: note, key, title: nameOf(note), names });
    } else {
      const typed = String(name || '').replace(/\s+/g, ' ').trim();
      if (!typed) return;
      const had = G.state.improvised.find((i) => i.newPlace && FM.sameName(i.title, typed));
      key = had ? had.key : `pn-${G.clientId}-${G.seq + 1}`;
      act({ type: 'moveGroup', pcs: g.pcs, companions: g.pcs.filter(isCompanion), name: typed, names });
    }
    G.ui.focus = key;
    touch(key);
    update();
    // the sheet (the pane, in a fight) goes to where they went (final review P4.5); the no-Plan page stays where the GM
    // is, with Where they are at its top
    if (!REC()) goTo(`beat:${key}`);
  }
  // ------------------------------------------------------------------ the no-Plan page (plan Task 8)
  // A night with no Plan reads `model.record` (read-record.js): where the crew is, Coming up, the cards ranked around the
  // focused group's place (record-rank.js), Background, Last time and World. The PCs the sheet has not placed yet stand
  // where the record has them (`whereNow`): one row, `CREW`, whose Move them moves them all. Nothing is placed on open:
  // opening files nothing (#855).
  const REC = () => (G.model && G.model.record) || null;
  const RR = window.RunSheetRecordRank;
  const CREW = '__crew';
  const unplacedCrew = () => pcs().filter((p) => !posOf(p.note)).map((p) => p.note);
  function groupByKey(key) {
    if (key === CREW) return REC() ? { key: CREW, beat: null, spot: null, pcs: unplacedCrew() } : null;
    return groups().find((g) => g.key === key) || null;
  }
  // A group's place note: its spot's or beat's place; null for a place typed tonight (no note, so nothing ranks Here).
  // Where the record has the crew the sheet has not placed: the reader's whereNow (the last session's Table Log, the World
  // State, the Handoff's first place, the PC notes; never tonight's log, whose positions live in the state).
  const crewPlace = () => { const r = REC(); return (r && r.whereNow && r.whereNow.place) || null; };
  function groupPlaceNote(g, d = D()) {
    if (g.key === CREW) return crewPlace();
    const b = d.beats.find((x) => x.key === g.beat);
    const spot = b && g.spot ? (b.spots || []).find((x) => x.key === g.spot) : null;
    return (spot && spot.note) || (b && b.place) || null;
  }
  // The rows of Where they are: every placed group, then the crew the sheet has not placed, if any.
  function whereGroups() {
    const out = groups().slice();
    if (unplacedCrew().length) out.push(groupByKey(CREW));
    return out;
  }
  // The focused group's place, what the cards and places rank by.
  // The focused row of Where they are: the crew not placed yet when the GM picked it (or when no group is placed),
  // else the page's focused group.
  function recFocus(gs = groups()) {
    if (unplacedCrew().length && (G.ui.focusGroup === CREW || !gs.length)) return CREW;
    return gs.length ? focusedGroup(gs) : null;
  }
  function rankPlace(d) {
    const f = recFocus();
    const g = f ? groupByKey(f) : null;
    return g ? groupPlaceNote(g, d) : null;
  }
  function ranked(d) {
    const r = REC();
    const where = rankPlace(d);
    const out = RR ? RR.rankCards(r.cards || [], where, r.loc || {}, r.peopleAt || {}) : { here: [], could: r.cards || [], elsewhere: [] };
    return { ...out, where, places: RR ? RR.placesFor(where, r.loc || {}, out.here) : [] };
  }
  // Fight here on the no-Plan page (gm-fight.js asks first): the crew the sheet has not placed stand where the record has
  // them, so they are put there quietly (no move is logged: they did not move), and the fight finds them standing there,
  // or offers them on Add when it is elsewhere.
  // `list` stands where the record has the crew (its place beat made first, quietly); false when the record names no place
  // the sheet knows.
  function placeAtRecord(list) {
    const at = crewPlace();
    const key = at ? (G.model.placeKeys || {})[at] : null;
    if (!key || !list.length) return false;
    if (!D().beats.some((b) => b.key === key)) act({ type: 'improvise', key, title: nameOf(at), place: at, quiet: true });
    act({ type: 'moveAll', pcs: list, companions: list.filter(isCompanion), to: { beat: key, spot: null, title: nameOf(at) } });
    return key;
  }
  function placeCrew() {
    const key = placeAtRecord(unplacedCrew());
    if (key) touch(key);
  }

  // "Where the party is" (F13): one row per group at the top of Hand over, with its place and Move them.
  function partyWhereHTML(d) {
    const gs = groups();
    if (!gs.length) return '';
    return `<h4 class="lab">Where the party is</h4><ul class="where-party">${gs.map((g) => `<li><span class="fc">${partyOf(g).map((p) => face(p)).join('')}</span> <b>${esc(groupWho(g.key))}</b> at ${groupPlace(g, d)} ${moveBoxHTML(g.key, 'handover')}</li>`).join('')}</ul>`;
  }

  // The beat the header jot writes to: the one last worked on, else where the first placed PC stands.
  function focusBeat(d) {
    const keys = new Set(d.beats.map((b) => b.key));
    // during a fight, the fight's beat (the prototype's jotTarget); paused, the beat the GM is playing
    const f = G.state.fight;
    if (f && !f.paused && keys.has(f.beat)) return d.beats.find((b) => b.key === f.beat);
    if (G.ui.focus && keys.has(G.ui.focus)) return d.beats.find((b) => b.key === G.ui.focus);
    for (const p of pcs()) { const x = posOf(p.note); if (x && x.beat && keys.has(x.beat)) return d.beats.find((b) => b.key === x.beat); }
    return null;
  }

  // Whether a PC is ticked into the running fight.
  const inFightNow = (note) => Boolean(G.state.fight && Array.isArray(G.state.fight.rows) && G.state.fight.rows.some((r) => r && r.note === note && r.in));
  // ------------------------------------------------------------------ drawing
  function focusKey(el) {
    const own = ['data-pfocus', 'data-jot', 'data-bring', 'data-movebox', 'data-pshowfind', 'data-apfilter', 'data-vhp', 'data-vkey', 'data-vcond', 'data-where', 'data-orphan', 'data-pt', 'data-ptfocus', 'data-hand', 'data-stop', 'data-fire', 'data-wpick', 'data-wback'];
    for (const a of own.concat(...parts.map((p) => p.focusAttrs || []))) {
      const v = el.getAttribute(a);
      if (v) return `[${a}="${CSS.escape(v)}"]`;
    }
    return el.id ? `#${CSS.escape(el.id)}` : null;
  }
  // An end-panel box saves on `change`, which a redraw would swallow: the box is replaced, its words put
  // back, and leaving it then fires nothing. So a box whose words differ from the saved ones commits first.
  const COMMIT_ON_CHANGE = '#sheet [data-where], #sheet [data-vhp], #sheet [data-vkey], #sheet [data-vcond], #sheet #advance';
  let committing = false;
  let renders = 0;

  // A press holds the redraws (review F1). Pressing the mouse leaves the box being edited, and its commit
  // redraws; a redraw between press and release replaces what is under the pointer, so no click fires.
  // The commit's action goes at once; the redraw waits until after the click (or a release with no click,
  // a cancelled press or the window losing focus), and then focus goes where the click put it. However long
  // the press is held: only a release that never comes is cut off, after 2 s.
  // `n` counts presses: a timer set for one press never ends the next (#852). On a slow machine a click's handler
  // can run long enough for the next press to be waiting; the browser takes that press before the timer the last
  // release set, and the timer would then drop the new press's hold, so a redraw mid-press ate its click.
  const press = { on: false, owed: false, timer: null, n: 0 };
  function endHold() {
    clearTimeout(press.timer);
    press.on = false;
    if (press.owed) { press.owed = false; update(); }
    // what a part owes the release, after the click has landed and the redraw has come (Task 23, D3c: the fight's held
    // rows are placed now, never on the press, so nothing moves under the pointer)
    for (const p of parts) if (p.afterPress) p.afterPress();
  }
  const endHoldOf = (n) => () => { if (press.n === n) endHold(); };
  document.addEventListener('pointerdown', (ev) => {
    if (ev.button !== 0) return;
    press.on = true;
    press.n++;
    clearTimeout(press.timer);
    // A release that never comes is cut off after 2 s. A press held that long ends its hold here, mid-press: the
    // redraw owed comes, and afterPress may place the fight's held rows (Task 23) while the button is still down.
    press.timer = setTimeout(endHoldOf(press.n), 2000);
  }, true);
  // the click's own handlers redraw as usual (capture, before them); a redraw still owed comes after them
  window.addEventListener('click', () => { press.on = false; }, true);
  window.addEventListener('click', endHold);
  // a release with no click: the click, when there is one, comes in the same task as the release
  document.addEventListener('pointerup', () => { if (press.on) setTimeout(endHoldOf(press.n), 0); }, true);
  document.addEventListener('pointercancel', endHold, true);
  window.addEventListener('blur', () => { if (press.on) endHold(); });

  // Focus a part moved on purpose (Tab to the next box): a redraw that finds focus on nothing puts it back
  // there, by the box's key, wherever its row now stands. Any press, or focus going elsewhere, forgets it.
  let wantFocus = null;
  function focusTo(key) {
    wantFocus = key;
    const el = key && document.querySelector(key);
    if (!el) return null;
    reveal(el);
    el.focus({ preventScroll: false });
    if (el.select) el.select();
    return el;
  }
  // The order / panel divider (Ant, Session 17): drag it, or arrow keys on it, to share the fight column's height; a
  // double-click goes back to the default. Delegated: the fight view is redrawn under it.
  {
    const ACT_MIN = 80;
    const ORDER_KEEP = 120;
    const clampAct = (h, view) => Math.round(Math.max(ACT_MIN, Math.min(h, view.getBoundingClientRect().height - ORDER_KEEP)));
    let drag = null;
    document.addEventListener('pointerdown', (ev) => {
      const t = ev.target && ev.target.closest ? ev.target.closest('.fsplit') : null;
      // the one-column layout grows with its content: no height to share there (Codex)
      if (!t || ev.button !== 0 || window.innerWidth <= NARROW) return;
      ev.preventDefault();
      drag = { id: ev.pointerId };
      document.body.classList.add('dragging', 'rowdrag');
    });
    document.addEventListener('pointermove', (ev) => {
      if (!drag || ev.pointerId !== drag.id) return;
      // the button let go where the page could not hear it (outside the window): the drag ends (both reviews)
      if (!(ev.buttons & 1)) { end(); return; }
      const view = document.querySelector('.fview');
      if (!view) return;
      L.acth = clampAct(view.getBoundingClientRect().bottom - ev.clientY, view);
      applyLayout();
    });
    function end() { if (!drag) return; drag = null; document.body.classList.remove('dragging', 'rowdrag'); saveLayout(); }
    document.addEventListener('pointerup', end);
    document.addEventListener('pointercancel', end);
    window.addEventListener('blur', end);
    document.addEventListener('dblclick', (ev) => { if (ev.target && ev.target.closest && ev.target.closest('.fsplit')) { L.acth = null; saveLayout(); applyLayout(); } });
    document.addEventListener('keydown', (ev) => {
      const t = ev.target && ev.target.closest ? ev.target.closest('.fsplit') : null;
      if (!t || (ev.key !== 'ArrowUp' && ev.key !== 'ArrowDown')) return;
      ev.preventDefault();
      const view = document.querySelector('.fview');
      const act = view && view.querySelector('.act');
      if (!act) return;
      L.acth = clampAct(act.getBoundingClientRect().height + (ev.key === 'ArrowUp' ? 24 : -24), view);
      saveLayout();
      applyLayout();
    });
  }
  document.addEventListener('pointerdown', () => { wantFocus = null; }, true);
  document.addEventListener('focusin', (ev) => { if (wantFocus && ev.target.getAttribute && focusKey(ev.target) !== wantFocus) wantFocus = null; });

  // Every change: redraw, then put focus, caret and half-typed words back.
  // A refused end-panel figure stands until the saved one changes by another route (another window, a long rest): then
  // the box shows what is saved. Pruned here, where the figure changes, not while the panel is drawn.
  function pruneBadVitals() {
    const keys = Object.keys(G.ui.badVital);
    if (!keys.length || !G.model || !G.state) return;
    const rows = D().vitals;
    for (const key of keys) {
      const at = key.lastIndexOf('|');
      const v = rows.find((x) => x.rowId === key.slice(0, at));
      if (!v || String(G.ui.badVital[key].saved ?? '') !== String(v[key.slice(at + 1)] ?? '')) delete G.ui.badVital[key];
    }
  }
  function update() {
    if (press.on) { press.owed = true; return; }
    // called from inside a redraw (a box the redraw removes fires blur and change): once it is done
    if (drawing) { drawAgain = true; return; }
    press.owed = false;
    pruneBadVitals();
    prunePicks();
    let a = document.activeElement;
    if ((!a || a === document.body) && wantFocus) a = document.querySelector(wantFocus) || a;
    if (!committing && a && a.matches && a.matches(COMMIT_ON_CHANGE) && a.value.trim() !== a.defaultValue.trim()) {
      const before = renders;
      committing = true;
      // the redraw that follows removes the box, and the browser fires its own `change`: that one sends nothing
      a.dataset.sent = a.value;
      try { a.dispatchEvent(new Event('change', { bubbles: true })); } finally { committing = false; }
      if (renders !== before) return; // the change's action redrew
    }
    const sel = a && a !== document.body && a.getAttribute ? focusKey(a) : null;
    const caret = a && typeof a.selectionStart === 'number' ? [a.selectionStart, a.selectionEnd] : null;
    G.drafts = {};
    document.querySelectorAll('#sheet input[data-jot], #sheet input[data-bring], #sheet input[data-movebox], #newBeat, #newPlace, input[data-pshowfind], input[data-apfilter]').forEach((el) => { if (el.value) G.drafts[focusKey(el)] = el.value; });
    // the box being typed in keeps its words too (an end-panel box changes the state only on blur)
    // and a status list keeps the status arrowed to and not yet added (#867), a foe's visibility pick the one typed (#933 review)
    const typing = sel && a.closest && a.closest('#sheet, #side') && (/^(INPUT|TEXTAREA)$/.test(a.tagName) || (a.matches && a.matches('select[data-fstatus], select[data-fvis]'))) ? a.value : null;
    render();
    // a box whose owner changed in the redraw (the panel's amount, now an exchange's owed damage: #937 review) shows the
    // new owner's words, never the old typing, so what it shows is what Apply sends
    // and the mark that it was typed in (#940): a figure typed as the one worked out, put back into a box whose default is
    // now that figure, is still the GM's own when it is left
    // A text box nobody typed in (still its own default, no mark) takes the redraw's figure instead (#940 review: a worked-
    // out Dodge 8 focused while another window moves Speed to 6 shows 9 and still follows Speed; its old 8 put back would
    // be sent on Tab as the GM's own)
    const untouched = typing !== null && /^(INPUT|TEXTAREA)$/.test(a.tagName) && a.value === a.defaultValue && a.dataset.dirty === undefined;
    if (typing !== null && !untouched) {
      const el = document.querySelector(sel);
      if (el && (el.dataset.fpown || '') === (a.dataset.fpown || '')) {
        el.value = typing;
        if (a.dataset.dirty !== undefined) el.dataset.dirty = '';
      }
    }
    for (const [k, v] of Object.entries(G.drafts)) { const el = k && document.querySelector(k); if (el && !el.value) el.value = v; }
    if (sel) {
      const el = document.querySelector(sel);
      if (el) { el.focus({ preventScroll: true }); if (caret && el.setSelectionRange) try { el.setSelectionRange(caret[0], caret[1]); } catch (e) { /* not a text box */ } }
    }
  }

  // A focused box the redraw removes fires blur and change while `innerHTML` is being set; a redraw from
  // in there would throw ("the node to be removed is no longer a child"), leave the page half drawn and
  // focus on nothing. So the handlers can tell (`drawing()`), and a redraw asked for meanwhile comes after.
  let drawing = false;
  let drawAgain = false;
  function render() {
    if (drawing) { drawAgain = true; return; }
    drawing = true;
    try { draw(); } finally { drawing = false; }
    if (drawAgain) { drawAgain = false; setTimeout(update, 0); }
  }
  function draw() {
    if (!G.model || !G.state) return;
    renders++;
    const d = D();
    const m = G.model;
    $('#ttl').textContent = [m.campaign, G.session && G.session.label].filter(Boolean).join(' · ') || 'Run sheet';
    document.title = `${(G.session && G.session.label) || 'Run sheet'} · ${m.campaign || 'run sheet'}`;
    $('#sub').textContent = m.system || '';
    $('#sub').title = m.system || ''; // its whole text, where a tight bar clips it (#946)
    const f = G.state.fight;
    const rd = $('#round');
    if (rd) { rd.textContent = f ? `${f.round ? `Round ${f.round}` : 'Setting up'}${f.paused ? ' · paused' : ''}` : ''; rd.hidden = !f; }
    jotLabel(d);
    const w = (m.warnings || []).length;
    $('#warnBtn').textContent = w ? `${w} prep note${w === 1 ? '' : 's'}` : 'No prep notes';
    renderNotes();
    // the boxes that scroll on their own keep their place through the redraw
    const wasPane = Boolean(G.pane);
    const kept = {};
    document.querySelectorAll('[data-keepscroll]').forEach((el) => { kept[el.dataset.keepscroll] = el.scrollTop; });
    const sheetTop = $('#sheet').scrollTop;
    G.pane = null;
    for (const part of parts) if (!G.pane && part.pane) G.pane = part.pane(d) || null;
    $('#rail').innerHTML = railHTML(d);
    $('#sheet').innerHTML = sheetHTML(d);
    applyOneSection();
    placeFind();
    renderSide(d);
    if (G.pane && wasPane) $('#sheet').scrollTop = sheetTop;
    document.querySelectorAll('[data-keepscroll]').forEach((el) => { if (kept[el.dataset.keepscroll]) el.scrollTop = kept[el.dataset.keepscroll]; });
    G.om = G.pane ? orderMin(d) : ORDER_FLOOR;
    applyLayout();
    document.querySelectorAll('[data-mhits]').forEach(placeMoveList);
    drawerShow();
    decorate(document);
    indicator();
  }

  // The header jot box names the beat it writes to.
  function jotLabel(d = D()) {
    const fb = focusBeat(d);
    $('#hjot').placeholder = `Jot (J) → ${fb ? fb.title : 'the night'}`;
  }

  // The sticky header's height, for the scroll offset of a beat or a section jumped to.
  function measureTop() {
    const top = $('#top');
    if (top) document.documentElement.style.setProperty('--toph', `${top.offsetHeight}px`);
  }

  function renderNotes() {
    const el = $('#hnotes');
    if (!el) return;
    el.innerHTML = G.notes.map((n) => `<div class="hnote ${n.kind}"><span>${esc(n.text)}</span><button type="button" data-dismiss="${esc(n.id)}" aria-label="Dismiss">✕</button></div>`).join('');
    measureTop();
    probe();
  }

  // Links with no href (a note the drawer opens, a beat or section to jump to): reachable from the keyboard.
  function decorate(root) {
    root.querySelectorAll('a[data-note]:not([href]), a[data-go]:not([href]), a[data-pane]:not([href])').forEach((a) => { a.tabIndex = 0; a.setAttribute('role', 'link'); });
  }

  const RAIL_TOP = [['handover', 'Handouts'], ['pcs', 'The PCs'], ['run', 'The run']];
  const RAIL_END = [['people', 'People'], ['places', 'Places and maps'], ['threads', 'Threads'], ['long', 'If you run long'], ['end', 'End of the night'], ['prep', "Prep's working"]];
  function railHTML(d) {
    if (REC()) return recordRailHTML(d);
    const faces = (list) => (list.length ? `<span class="fc">${list.map((p) => face(p.note)).join('')}</span>` : '');
    const beats = d.beats.filter((b) => !b.contingency).concat(d.beats.filter((b) => b.contingency));
    const unplaced = pcs().filter((p) => !posOf(p.note));
    let h = '<button type="button" class="railstrip" id="railOpen" title="Open the run list" aria-label="Open the run list">⟩</button>';
    h += '<div class="hd rhd">Run sheet<button type="button" id="railFold" title="Fold the run list to a thin strip" aria-label="Fold the run list">⟨</button></div>';
    h += pinnedHTML();
    // one section at a time (#918): every section has its link, the Brief too
    if (oneSection() && briefKeys().length) h += '<a data-go="brief">Brief</a>';
    h += RAIL_TOP.map(([id, t]) => `<a data-go="${id}">${t}</a>`).join('');
    h += beats.map((b) => {
      const here = pcsAtBeat(b.key);
      return `<a class="b ${here.length ? 'here' : ''} ${b.impro ? 'impro' : ''}" data-go="beat:${esc(b.key)}" data-railbeat="1">${esc(b.contingency ? `If: ${b.title}` : b.title)}${faces(here)}</a>`;
    }).join('');
    if (unplaced.length) h += `<a class="b" title="PCs the sheet has not placed at any beat yet">Not placed yet${faces(unplaced)}</a>`;
    h += RAIL_END.map(([id, t]) => `<a data-go="${id}">${t}</a>`).join('');
    return h + oneSectionBox();
  }

  // What a part puts above a beat (the After the fight box).
  const beforeBeat = (b) => parts.map((p) => (p.beforeBeat && p.beforeBeat(b)) || '').join('');
  // A section's buttons from the parts (`sectionButtons(id)`: the GURPS to-hit calculator's on the PCs) sit on its bar.
  const sec = (id, title, body) => {
    const btns = parts.map((p) => (p.sectionButtons && p.sectionButtons(id)) || '').join('');
    return `<section class="s" id="${id}">${btns ? `<div class="sbar"><h2>${title}</h2>${btns}</div>` : `<h2>${title}</h2>`}${body}</section>`;
  };
  const BRIEF_LABELS = { overview: 'Overview', world: 'World', stops: 'Good places to stop' };
  // the Brief's parts that have words
  const briefKeys = () => { const b = (G.model && G.model.brief) || {}; return Object.keys(b).filter((k) => !k.endsWith('Html') && b[`${k}Html`]); };

  // The right pane in a fight: a strip for when it is folded, a bar (the fight's title, the way back, Fold ⟩), then
  // the cut, the whole beat, or the whole sheet (G.ui.pane: cut, beat, whole).
  function sheetHTML(d) {
    const pane = G.pane;
    if (!pane) return wholeHTML(d);
    const v = G.ui.pane || 'cut';
    const fb = d.beats.find((b) => b.key === pane.beat);
    const strip = `<button type="button" class="panestrip" id="paneOpen" title="Open the fight's beat" aria-label="Open the fight's beat"><span aria-hidden="true">⟨</span><span class="vtitle">⚔ ${esc(pane.title)}</span></button>`;
    const back = v === 'whole' ? "Back to the fight's beat" : v === 'beat' && fb ? 'Cut it down' : '';
    const bar = `<div class="rbar"><span class="t">⚔ ${esc(pane.title)}</span>${back ? `<button type="button" id="paneCut" data-pane="cut">${back}</button>` : ''}<button type="button" id="paneFold" title="Fold this pane to a thin strip: the fight takes the room">Fold ⟩</button></div>`;
    if (v === 'whole') return strip + bar + wholeHTML(d);
    const body = v === 'beat' && fb ? beforeBeat(fb) + beatHTML(fb, d) : pane.cut;
    return `${strip}${bar}${body}<p class="wholelink"><a class="lk" id="paneWhole" data-pane="whole">Whole run sheet</a> <span class="note">the brief, every beat, people, places and the end of the night</span></p>`;
  }
  function wholeHTML(d) {
    if (REC()) return recordHTML(d);
    const m = G.model;
    let h = '';
    for (const part of parts) if (part.sheetTop) h += part.sheetTop(d) || '';
    if (d.orphans.length) h += changedHTML(d);
    h += strayHTML(d);
    // #855: started by gma table, the log is filed on the first thing that happens; a look leaves nothing.
    if (!G.tableLog) h += G.tableLogOnFirst
      ? '<div class="nolog"><b>No Table Log yet:</b> it is filed on the first thing that happens at the table, so a look leaves nothing in the vault.</div>'
      : '<div class="nolog"><b>No Table Log note yet:</b> start it with <code>gma table</code> to have the record written. The sheet keeps what you do meanwhile.</div>';
    const brief = briefKeys();
    if (brief.length) h += sec('brief', 'Brief', brief.map((k) => `<h4 class="lab">${esc(BRIEF_LABELS[k] || k)}</h4>${m.brief[`${k}Html`]}`).join(''));
    h += sec('handover', 'Handouts', handoverHTML(d));
    h += sec('pcs', 'The PCs', pcsHTML());
    h += sec('run', 'The run', (d.beats.length ? d.beats.filter((b) => !b.contingency).concat(d.beats.filter((b) => b.contingency)).map((b) => beforeBeat(b) + beatHTML(b, d)).join('') : '<p class="muted">This Plan has no beats the sheet can read: its prep is below, under Prep\'s working.</p>')
      + '<div class="addbeat"><input id="newBeat" placeholder="Name an improvised beat (Enter)" aria-label="Name an improvised beat" autocomplete="off"><button id="addBeat" type="button">+ Beat</button></div>');
    h += sec('people', 'People', peopleHTML(d));
    h += sec('places', 'Places and maps', placesHTML());
    h += sec('threads', 'Threads', m.threadsHtml || '<p class="muted">None listed.</p>');
    h += sec('long', 'If you run long', longHTML(d));
    h += sec('end', 'End of the night', endHTML(d));
    const prep = m.prep || [];
    const open = mem.get('fold:prep') === '1';
    h += `<section class="s" id="prep"><details class="fold" data-fold="prep" ${open ? 'open' : ''}><summary>Prep's working (not for the table)${prep.length ? `: ${esc(prep.map((p) => p.title).join(' · '))}` : ''}</summary>${prep.map((p) => `<h3>${esc(p.title)}</h3>${p.mdHtml || ''}`).join('') || '<p class="muted">None.</p>'}</details></section>`;
    return h;
  }

  // ------------------------------------------------------------------ the no-Plan page, drawn (plan Task 8)
  // Top to bottom: the header and the title box; Where they are, with Move them and Fight here on each row (audit P1,
  // P6); Coming up; the cards, Here, Could come to them, then Elsewhere folded; Background, folded; Last time and World;
  // Places, People and the PCs; the one line on what needs a Plan; End of the night. The rail lists the same, in the
  // same order (P2, P5). Every word comes from `model.record` and `model.rules.words`.
  const TITLE_BAD = /[\\/:*?"<>|#^[\]]/;
  const TITLE_BAD_TEXT = 'A title can\'t hold \\ / : * ? " < > | # ^ [ ]';
  const RAIL_REC_END = [['places', 'Places'], ['people', 'People'], ['threads', 'Threads'], ['handover', 'Handouts'], ['pcs', 'The PCs'], ['end', 'End of the night']];
  // The notes pinned tonight (#925), folding, at the top of the rail: each opens its drawer, ✕ unpins it
  function pinnedHTML() {
    const pins = (G.state && Array.isArray(G.state.pins) ? G.state.pins : []).filter((p) => typeof p === 'string');
    if (!pins.length) return '';
    const open = mem.get('fold:pins') !== '0';
    return `<details class="pins" data-fold="pins" ${open ? 'open' : ''}><summary>Pinned (${pins.length})</summary>${pins.map((p) => `<span class="pin"><a class="b" data-note="${esc(p)}">${esc(nameOf(p))}</a><button type="button" class="mini" data-unpin="${esc(p)}" title="Unpin ${esc(nameOf(p))}" aria-label="Unpin ${esc(nameOf(p))}">✕</button></span>`).join('')}</details>`;
  }
  function recordRailHTML(d) {
    const rk = ranked(d);
    const card = (c) => `<a class="b" data-go="card:${esc(c.id)}">${esc(c.title)}</a>`;
    let h = '<button type="button" class="railstrip" id="railOpen" title="Open the run list" aria-label="Open the run list">⟩</button>';
    h += '<div class="hd rhd">Run sheet<button type="button" id="railFold" title="Fold the run list to a thin strip" aria-label="Fold the run list">⟨</button></div>';
    h += pinnedHTML();
    h += '<a data-go="where">Where they are</a>';
    // the same groups as Where they are, each focusable
    const rows = whereGroups();
    const f = recFocus();
    const faces = (list) => `<span class="fc">${list.map((p) => face(p)).join('')}</span>`;
    h += rows.map((g) => {
      const note = groupPlaceNote(g, d);
      const b = g.key === CREW ? null : d.beats.find((x) => x.key === g.beat);
      const at = note ? nameOf(note) : (b ? b.title : '');
      return `<a class="b rg ${rows.length > 1 && g.key === f ? 'here' : ''}" data-pgroup="${esc(g.key)}" tabindex="0" role="link" title="Rank the cards around this group">${esc(at || '—')}${faces(partyOf(g))}</a>`;
    }).join('');
    h += '<a data-go="coming">Coming up</a>';
    // one section at a time (#918): every section has its link, the cards' own and the two folded below them too
    const one = oneSection();
    if (one) h += '<a data-go="scenes">Possible scenes</a>';
    if (rk.here.length) h += `<div class="hd">Here</div>${rk.here.map(card).join('')}`;
    if (rk.could.length) h += `<div class="hd">Could come to them</div>${rk.could.map(card).join('')}`;
    if (one) h += '<a data-go="background">Background</a><a data-go="last">Last time · World</a>';
    h += RAIL_REC_END.map(([id, t]) => `<a data-go="${id}">${t}</a>`).join('');
    return h + oneSectionBox();
  }

  const filedNow = () => Boolean((G.session && G.session.filed) || (G.state && G.state.filed));
  // The title box (D2, D8): typed before the filing, the index's name once there is an index, "Filed as:" once there is one (an index is a filed session, Task 12, F7).
  function titleHTML() {
    const ses = G.session || {};
    if (filedNow() && ses.filed) return `<div class="rtitle" id="rfiled"><span class="muted">Filed as:</span> <b>${esc(ses.title || ses.label || '')}</b></div>`;
    if (ses.index) return `<div class="rtitle" id="rindex"><span class="muted">Filed as:</span> <b>${esc(ses.title || stem(ses.index))}</b></div>`;
    if (filedNow()) return '<div class="rtitle"><span class="muted">Filing…</span></div>';
    const v = G.ui.titleDraft != null ? G.ui.titleDraft : (G.state.title || '');
    // while the filing runs the box holds what it was filed with, read-only, and says so beside it (Task 11b, F3)
    const busy = Boolean(G.filing || G.filedWait);
    return `<div class="rtitle"><label for="rtitle">Tonight's title (optional)</label> <input id="rtitle" value="${esc(v)}" placeholder="${esc(ses.openTitle || '')}" maxlength="80" autocomplete="off"${busy ? ' readonly aria-readonly="true"' : ''}>`
      + ` <span class="warn" id="rtbad" role="status">${TITLE_BAD.test(v) ? esc(TITLE_BAD_TEXT) : ''}</span>`
      + (busy ? `<span class="note" id="rfiling" role="status">Filing ${esc(ses.label || 'the session')}…</span></div>`
        : '<span class="note">The session is filed on the first thing that happens at the table.</span></div>');
  }
  function commitTitle() {
    const v = G.ui.titleDraft;
    G.ui.titleDraft = null;
    if (v == null || filedNow() || G.filing || G.filedWait || RS.cleanTitle(v) === (G.state.title || '')) return;
    act({ type: 'setTitle', title: v });
  }

  // Fight here for a place note: the fight part's own button (data-fplace), or nothing (no fights, a fight running).
  const fightAt = (note) => (note ? parts.map((x) => (x.placeButtons && x.placeButtons(note)) || '').join('') : '');
  function whereRowHTML(g, d, many, focus) {
    const note = groupPlaceNote(g, d);
    const b = g.key === CREW ? null : d.beats.find((x) => x.key === g.beat);
    let place;
    if (note) place = link(note);
    else if (b) place = esc(b.title);
    else place = '<span class="muted">a place the record does not name</span>';
    // a place typed tonight has no note: its beat's own Fight
    const fight = note ? fightAt(note) : (b ? parts.map((x) => (x.beatButtons && x.beatButtons(b)) || '').join('') : '');
    // a place only the PC notes give is said to come from them (Task 11b, F8): the record said nothing of where
    const fromPcs = ((REC() || {}).whereNow || {}).from === 'pc-notes';
    const from = g.key === CREW && note ? ` <span class="note">${fromPcs ? 'from the PC notes' : 'from the record'}</span>` : '';
    // the crew the sheet has not placed, where the record has them: one click puts them on the players' screen there
    // (#897 a), quietly, as Fight here does; opening the page places nobody
    const show = g.key === CREW && note && (G.model.placeKeys || {})[note]
      ? ' <button type="button" class="mini" data-wshow="" title="Put the crew on the players\' screen at this place (logs no move)">Show on players\' screen</button>' : '';
    // each PC a chip: picked, Move them moves the picked ones alone (#961: no Off-screen; a PC not shown is just not shown)
    const chip = (p) => {
      const on = (G.ui.picked || {})[p] === g.key;
      const nm = nameOf(p);
      return `<span class="pchip ${on ? 'on' : ''}"><button type="button" class="pick ${on ? 'on' : ''}" data-wpick="${esc(p)}" data-wrowkey="${esc(g.key)}" aria-pressed="${on}" title="${on ? `Picked: Move them moves the picked PCs. Click: unpick ${esc(nm)}` : `Pick ${esc(nm)}: Move them then moves the picked PCs alone`}">${face(p)}${esc(first(nm))}</button></span>`;
    };
    const lead = many ? `<a class="lk wfocus" data-pgroup="${esc(g.key)}" tabindex="0" role="link" title="Rank the cards and places around this group">${focus ? 'Focused' : 'Focus'}</a>` : '';
    // the party's companions (#982): pressed, one stands with this group; pressed again, it is taken off (not placed). The
    // crew the sheet has not placed stands nowhere yet, so its row offers none.
    const mine = g.companions || [];
    const comp = g.key === CREW ? '' : companions().map((c) => {
      const on = mine.includes(c.note);
      const nm = nameOf(c.note);
      const attrs = on ? `data-offc="${esc(c.note)}"` : `data-move="${esc(c.note)}" data-to="${esc(JSON.stringify({ beat: g.beat, spot: g.spot || null, title: groupLabel(g.key, d) }))}"`;
      const who = on ? showWhoBtn(c.note, nm) : '';
      return `<span class="pchip comp ${on ? 'on' : ''}"><button type="button" class="pick comp ${on ? 'on' : ''}" ${attrs} data-pfocus="wcomp:${esc(c.note)}:${esc(g.key)}" aria-pressed="${on}" aria-label="${esc(nm)}, companion" title="${on ? `${esc(nm)} (companion) is with them. Click: take them off` : `Put ${esc(nm)} (companion) with them`}">${face(c.note)}${esc(first(nm))}</button>${who ? ` ${who}` : ''}</span>`;
    }).join('');
    return `<li class="wrow ${many && focus ? 'focus' : ''}" data-wrow="${esc(g.key)}"><span class="who">${g.pcs.map(chip).join('')}${comp}</span> <span class="at">at ${place}${from}</span>${show}${lead ? ` ${lead}` : ''} <span class="wact">${moveBoxHTML(g.key, 'where')}${fight ? ` <span class="wbtns">${fight}</span>` : ''}</span></li>`;
  }
  // A pick holds only while its PC stands in the row it was picked in: a PC moved by any route (Move them, Fight here,
  // the rail, another window) is unpicked (fix round 3). Run before each redraw (update), never inside it: a redraw
  // only reads the picks, and a stale one already reads as unpicked there (Task 12).
  function prunePicks() {
    if (!G.ui.picked || !G.model || !G.state || !G.model.record) return;
    const rows = whereGroups();
    for (const [pc, key] of Object.entries(G.ui.picked)) {
      const row = rows.find((g) => g.key === key);
      if (!row || !row.pcs.includes(pc)) delete G.ui.picked[pc];
    }
  }
  function recordWhereHTML(d) {
    const rows = whereGroups();
    if (!rows.length) return pcs().length ? '<p class="muted">Nobody is placed.</p>' : '<p class="muted">No party given: start the sheet with <code>gma table</code> to have the PCs on it.</p>';
    const f = recFocus();
    return `<ul class="where-rec">${rows.map((g) => whereRowHTML(g, d, rows.length > 1, g.key === f)).join('')}</ul>`;
  }
  const listHTML = (htmls) => `<ul>${htmls.map((x) => `<li>${x}</li>`).join('')}</ul>`;
  // Tonight's jots, newest first: a night with no Plan has no beat to hold them (audit S4, ruling 2)
  function tonightHTML() {
    const js = (G.state.jots || []).slice().reverse();
    if (!js.length) return '';
    return `<h4 class="lab">Tonight so far</h4><ul class="jots" id="tonight">${js.map((j) => `<li><span class="tm">${esc(hhmm(j.at))}</span><span>${esc(j.text)}</span>${armBtn(`unjot:${j.id}`, '✕', `data-unjot="${esc(j.id)}" class="mini"`, 'Delete this jot')}</li>`).join('')}</ul>`;
  }
  function comingHTML() {
    return tonightHTML() + comingRecordHTML();
  }
  function comingRecordHTML() {
    const cu = REC().comingUp || {};
    const w = REC().world || {};
    let h = '';
    const lead = cu.lead;
    if (lead) {
      const people = (lead.people || []).map((p) => link(p)).join(' · ');
      const hits = (lead.hits || []).map((p) => link(p)).join(' · ');
      const sched = lead.scheduleHtml || (lead.schedule || []).map(esc);
      h += `<div class="card lead"><div class="bh"><span class="lbl">The clock</span><h3>${esc(lead.title)}</h3>${lead.place ? `<span class="at">at ${link(lead.place)}</span>` : ''}${fightAt(lead.place)}</div>`
        + (sched.length ? `<h4 class="lab">Schedule</h4>${listHTML(sched)}` : '')
        + (people ? `<h4 class="lab">People</h4><p>${people}</p>` : '')
        + `<h4 class="lab">What could hit this</h4><p>${hits || '<span class="muted">Nothing on the record.</span>'}</p></div>`;
    }
    if (cu.handoff) h += `<h4 class="lab">Handoff</h4>${cu.handoffHtml || `<p>${esc(cu.handoff)}</p>`}`;
    if (cu.empty) h += `<p class="muted">${esc(cu.empty)}</p>`;
    const kv = [];
    if (w.date) kv.push(`<b>In-game date</b><span>${w.dateHtml || esc(w.date)}</span>`);
    if ((w.clocks || []).length) kv.push(`<b>Clocks</b><span>${(w.clocksHtml || w.clocks.map(esc)).join('<br>')}</span>`);
    if (kv.length) h += `<div class="kv">${kv.join('')}</div>`;
    const inSched = new Set((lead && lead.schedule) || []);
    const ints = (cu.intentions || []).map((t, i) => [t, (cu.intentionsHtml || [])[i] || esc(t)]).filter(([t]) => !inSched.has(t));
    if (ints.length) h += `<h4 class="lab">What the players said they'd do</h4>${listHTML(ints.map((x) => x[1]))}`;
    return h || '<p class="muted">Nothing on the record.</p>';
  }

  // A card's place and people, and what can be done with them (#913): Show puts its place up as its own panel with its
  // people on it (no place: its people on the focused panel); Fight here at its place.
  // the card's own place only (PRENTICE #913 review 1): a person's last known place is theirs, not the card's
  const cardPlace = (c) => (c.places || []).find((p) => placePanelKey(p)) || null;
  const cardPeople = (c) => (c.people || []).filter(showablePerson);
  function cardBtns(c) {
    const place = cardPlace(c);
    const who = [...(c.places || []).map((p) => link(p)), ...(c.people || []).map((p) => `${face(p)}${link(p)}`)];
    let b = '';
    if (place) b += `<button type="button" data-cardshow="${esc(c.id)}" title="Put ${esc(nameOf(place))} up on the players' screen as its own panel, with this card's people on it">Show at ${esc(nameOf(place))}</button>${fightAt(place)}`;
    else if (cardPeople(c).length && focusedGroup()) b += `<button type="button" data-cardshow="${esc(c.id)}" title="Show this card's people on the players' screen (${esc(groupLabel(focusedGroup()))})">Show its people</button>`;
    return `${who.length ? `<p class="cwho">${who.join(' · ')}</p>` : ''}${b ? `<div class="cbtns">${b}</div>` : ''}`;
  }
  function cardHTML(c) {
    return `<div class="card" id="card:${esc(c.id)}"><h3>${esc(c.title)}</h3><ul>${(c.items || []).map((it) => `<li>${it.mdHtml || esc(it.md)} <span class="src">${esc(it.source)}</span></li>`).join('')}</ul>${cardBtns(c)}</div>`;
  }
  function showCard(id) {
    const c = ((REC() || {}).cards || []).find((x) => x.id === id);
    if (!c) return;
    const place = cardPlace(c);
    let group = focusedGroup();
    if (place) {
      const up = panels().find((g) => g.key === placePanelKey(place) || groupPlaceNote(g) === place);
      group = up ? up.key : openPlacePanel(place);
    }
    if (!group) return;
    touch(group);
    for (const p of cardPeople(c)) act({ type: 'show', group, note: p, on: true, move: true });
  }
  function scenesHTML(rk) {
    const here = rk.here.length ? rk.here.map(cardHTML).join('')
      : `<p class="muted">${rk.where ? 'Nothing on the record is here.' : 'The crew stands nowhere the record knows: every card could come to them.'}</p>`;
    let h = `<div data-cards="here"><h4 class="lab">Here</h4>${here}</div>`;
    h += `<div data-cards="could"><h4 class="lab">Could come to them</h4>${rk.could.length ? rk.could.map(cardHTML).join('') : '<p class="muted">None.</p>'}</div>`;
    if (rk.elsewhere.length) {
      const open = mem.get('fold:rec-else') === '1';
      h += `<details class="fold" data-cards="elsewhere" data-fold="rec-else" ${open ? 'open' : ''}><summary>Elsewhere (${rk.elsewhere.length})</summary>${rk.elsewhere.map(cardHTML).join('')}</details>`;
    }
    return h;
  }
  function recordPeopleHTML(rk) {
    const r = REC();
    const order = [];
    const on = new Map();
    const lead = (r.comingUp && r.comingUp.lead) || null;
    for (const p of (lead && lead.people) || []) { if (!on.has(p)) { on.set(p, []); order.push(p); } on.get(p).push('Coming up'); }
    for (const c of [...rk.here, ...rk.could, ...rk.elsewhere]) {
      for (const p of c.people || []) { if (!on.has(p)) { on.set(p, []); order.push(p); } on.get(p).push(c.title); }
    }
    if (!order.length) return '<p class="muted">Nobody on the record\'s cards.</p>';
    order.sort((a, b) => nameOf(a).localeCompare(nameOf(b)));
    const at = r.peopleAt || {};
    return `<div class="tw"><table><thead><tr><th>Name</th><th>Where</th><th>On</th><th>Players' screen</th></tr></thead><tbody>${order.map((p, i) => `<tr><td>${face(p)} ${link(p)}</td><td>${at[p] ? link(at[p]) : '<span class="muted">—</span>'}</td><td>${esc([...new Set(on.get(p))].join(' · '))}</td><td>${showablePerson(p) ? personShowHTML(p, 'pp') : isCompanion(p) ? COMPANION_NOTE : ''}</td></tr>`).join('')}</tbody></table></div>`;
  }
  // Every place in the vault, folded (#913): the ones the record does not rank near the crew, each with Show and Fight
  // here; and a place typed now, up on the players' screen by itself
  function allPlacesHTML(rk) {
    const ranked = new Set(rk.places);
    const rest = knownPlaces().filter((x) => !ranked.has(x.note));
    const open = mem.get('fold:rec-allplaces') === '1';
    // drawn only while open, filtered by its box: a vault holds hundreds of places (PRENTICE #913 review 6)
    const f = String((G.ui.apFilter || '')).trim().toLowerCase();
    const shown = !open ? [] : rest.filter((x) => !f || x.name.toLowerCase().includes(f)).slice(0, 60);
    const more = open && rest.filter((x) => !f || x.name.toLowerCase().includes(f)).length > shown.length ? '<li class="muted">More: type to narrow the list</li>' : '';
    const rows = (open ? `<li><input data-apfilter="1" placeholder="Filter places…" aria-label="Filter the places" autocomplete="off" value="${esc(G.ui.apFilter || '')}"></li>` : '') + shown.map((x) => `<li>${link(x.note, x.name)} <span class="pbtns">${placeShowBtns(x.note)} ${fightAt(x.note)}</span></li>`).join('') + more;
    const add = `<p class="newplace"><input id="newPlace" placeholder="A new place…" aria-label="A new place, typed now" autocomplete="off"> <button type="button" id="newPlaceGo" title="Put the place typed here up on the players' screen as its own panel">Show</button></p>`;
    return `${add}${rest.length ? `<details class="fold" data-fold="rec-allplaces" ${open ? 'open' : ''}><summary>All places (${rest.length})</summary><ul class="allplaces">${rows}</ul></details>` : ''}`;
  }
  // The vault's open threads (#919): what session-prep's thread list holds, asked of the server once (it runs gma's
  // session-context --threads --json), drawn when it comes; ↻ asks again
  function loadThreads(fresh) {
    G.threadsAsked = true;
    getJson(`/api/threads${fresh ? '?fresh=1' : ''}`).then((t) => { G.threads = t; update(); }, (e) => { G.threads = { threads: null, why: e.message }; update(); });
  }
  // a thread's words, plain: its links by their names, and its **bold** and *em* without their asterisks
  const plainLinks = (t) => String(t || '').replace(/\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/g, (m, a, b) => b || a.split('/').pop())
    .replace(/\*\*([^*]+)\*\*/g, '$1').replace(/(^|[^*\w])\*([^*\s][^*]*)\*(?!\w)/g, '$1$2');
  // Hand over with no Plan (#919): the maps and the handouts the player site publishes, each with Show behind the
  // focused panel; a handout with no picture has nothing to put up
  function recordHandoverHTML() {
    const group = focusedGroup();
    const docs = G.model.showableDocs || [];
    const info = (p) => (G.model.docNotes || {})[p] || {};
    const list = docs.length ? `<h4 class="lab">Handouts to show</h4><ul class="maps">${docs.map((p) => `<li>${link(p, info(p).name || stem(p))} ${info(p).portrait ? backdropBtn(p, group, 'data-docshow') : '<span class="note">no picture yet</span>'}</li>`).join('')}</ul>` : '';
    const maps = mapsHTML({ noteless: true });
    if (!list && !maps) return '<p class="muted">No handouts or maps the player site publishes.</p>';
    // no panel up: the reason the buttons are missing, maps or not (PRENTICE review 6)
    return `${list}${maps}${group ? '' : '<p class="note">Put a PC or a place on the players\' screen to have a panel to show them on.</p>'}`;
  }
  function recordThreadsHTML() {
    const t = G.threads;
    if (t === undefined) { if (!G.threadsAsked) loadThreads(false); return '<p class="muted">Reading the open threads…</p>'; }
    const again = '<button type="button" class="mini" id="threadsFresh" title="Read the threads again">↻</button>';
    if (!t || !t.threads) return `<p class="muted">${t && t.why === 'no-cmd' ? 'Start the sheet with <code>gma table</code> to list the vault\'s open threads.' : `The threads could not be read (${esc((t && t.why) || 'no answer')}). ${again}`}</p>`;
    const d = t.threads;
    const when = (x) => (x.first == null ? '<span class="note">no wrap-up names it</span>'
      : `<span class="note">${x.first === x.last ? `session ${esc(x.first)}` : `sessions ${esc(x.first)}–${esc(x.last)}`}${x.likely ? ' (likely)' : ''}</span>${x.stale ? ' <span class="chip stale">stale</span>' : ''}`);
    const item = (x, who) => `<li><span>${esc(plainLinks(x.text))}</span>${x.hidden ? ' <span class="note">(hidden)</span>' : ''}${who ? ` <span class="note">${esc(who)}</span>` : ''} ${when(x)}</li>`;
    let h = `<p class="note">The vault's open threads, as prep reads them ${again}</p>`;
    if ((d.shared || []).length) h += `<h4 class="lab">Shared</h4><ul class="threads">${d.shared.map((x) => item(x, x.party ? 'the party' : (x.involves || []).map(plainLinks).join(', '))).join('')}</ul>`;
    for (const pc of d.pcs || []) {
      if (!(pc.threads || []).length) continue;
      h += `<h4 class="lab">${link(pc.pc, pc.name)}</h4><ul class="threads">${pc.threads.map((x) => item(x)).join('')}</ul>`;
    }
    if (!(d.shared || []).length && !(d.pcs || []).some((pc) => (pc.threads || []).length)) h += '<p class="muted">No open threads.</p>';
    const fold = (id, title, rows) => (rows.length ? `<details class="fold" data-fold="${id}" ${mem.get(`fold:${id}`) === '1' ? 'open' : ''}><summary>${title} (${rows.length})</summary><ul class="threads">${rows.join('')}</ul></details>` : '');
    h += fold('rec-dormant', 'Dormant', (d.dormant || []).map((x) => `<li><span>${esc(plainLinks(x.text))}</span>${x.hidden ? ' <span class="note">(hidden)</span>' : ''}${x.since ? ` <span class="note">since ${esc(plainLinks(x.since))}</span>` : ''}</li>`));
    h += fold('rec-unlisted', 'In a wrap-up, on no thread list', (d.unlisted || []).map((x) => `<li><span>${esc(plainLinks(x.text))}</span> <span class="note">session ${esc(x.session)}</span></li>`));
    return h;
  }
  function recordPlacesHTML(rk) {
    if (!rk.places.length) return `<p class="muted">${rk.where ? 'None on the record.' : 'No place for the crew yet.'}</p>${allPlacesHTML(rk)}`;
    const tile = (p) => {
      const pic = portraitOf(p);
      const btns = `${placeShowBtns(p)} ${fightAt(p)}`.trim();
      return `<div class="place"><div class="im">${pic ? `<img src="${esc(picUrl(pic))}" alt="">` : 'no picture yet'}</div><div class="cap">${link(p)}${btns ? ` ${btns}` : ''}</div></div>`;
    };
    return `<div class="places">${rk.places.map(tile).join('')}</div>${allPlacesHTML(rk)}`;
  }
  function recordHTML(d) {
    const r = REC();
    const rk = ranked(d);
    let h = '';
    for (const part of parts) if (part.sheetTop) h += part.sheetTop(d) || '';
    if (d.orphans.length) h += changedHTML(d);
    h += strayHTML(d);
    h += `<div class="rtop"><div class="rhead" id="rhead">${esc(r.header || '')}</div>${r.noPlanLine ? `<div class="note">${esc(r.noPlanLine)}</div>` : ''}${titleHTML()}</div>`;
    h += sec('where', 'Where they are', recordWhereHTML(d));
    h += sec('coming', 'Coming up', comingHTML());
    h += sec('scenes', 'Possible scenes', scenesHTML(rk));
    const bg = r.background || [];
    const bgOpen = mem.get('fold:rec-bg') === '1';
    h += `<section class="s" id="background"><details class="fold" data-fold="rec-bg" ${bgOpen ? 'open' : ''}><summary>Background${bg.length ? ` (${bg.length})` : ''}</summary>${bg.length ? `<ul>${bg.map((b) => `<li>${b.mdHtml || esc(b.md)} <span class="src">${esc(b.from || b.source || '')}</span></li>`).join('')}</ul>` : '<p class="muted">None.</p>'}</details></section>`;
    const lt = r.lastTime || {};
    const w = r.world || {};
    const last = (lt.recap ? `<h4 class="lab">Last time${lt.playDate ? `, played ${esc(lt.playDate)}` : ''}</h4>${lt.recapHtml || `<p>${esc(lt.recap)}</p>`}` : '')
      + (w.md ? `<h4 class="lab">World</h4>${w.mdHtml || `<p>${esc(w.md)}</p>`}` : '');
    h += sec('last', 'Last time · World', last || '<p class="muted">No record yet.</p>');
    h += sec('places', 'Places', recordPlacesHTML(rk));
    h += sec('people', 'People', recordPeopleHTML(rk));
    h += sec('threads', 'Threads', recordThreadsHTML());
    h += sec('handover', 'Handouts', recordHandoverHTML());
    h += sec('pcs', 'The PCs', pcsHTML());
    if (r.leftOut) h += `<p class="note" id="rleft">${esc(r.leftOut)}</p>`;
    h += sec('end', 'End of the night', endHTML(d));
    return h;
  }

  // Placed people the party no longer has (#982): a companion that died or lost its flag, or a PC gone from the party, still
  // standing somewhere in the saved state. No group or panel counts them; each can be taken off here.
  function strayHTML(d) {
    const known = new Set(pcs().map((p) => p.note).concat(companions().map((c) => c.note)));
    const stray = Object.entries(G.state.positions || {}).filter(([n, x]) => x && !x.off && !known.has(n));
    if (!stray.length) return '';
    const where = (x) => { const b = d.beats.find((y) => y.key === x.beat); return b ? b.title : ''; };
    return `<div class="changed" id="stray"><b>Placed, no longer in the party:</b> not on any panel; take them off when you like.<ul>${stray.map(([n, x]) => `<li>${esc(nameOf(n))}${where(x) ? ` <span class="note">at ${esc(where(x))}</span>` : ''} <button type="button" data-offc="${esc(n)}" data-pfocus="stray:${esc(n)}">Take off</button></li>`).join('')}</ul></div>`;
  }
  function changedHTML(d) {
    const options = (kind) => {
      const out = [];
      for (const b of d.beats) {
        if (kind === 'beat') out.push([b.key, b.title]);
        if (kind === 'point') for (const p of b.points || []) out.push([p.key, `${b.title}: ${p.text}`]);
        if (kind === 'loot') for (const t of b.treasure || []) out.push([t.key, `${b.title}: ${t.text}`]);
        if (kind === 'spot' && (b.spots || []).length > 1) for (const s of b.spots) out.push([s.key, `${b.title} · ${s.name}`]);
      }
      if (kind === 'handout') for (const x of G.model.handouts || []) out.push([x.key, x.text || stem(x.note) || x.name]);
      return out;
    };
    const what = (o) => {
      const where = o.beatTitle ? ` (${esc(o.beatTitle)})` : '';
      if (o.kind === 'point') return `Point "${esc(o.text)}"${where}: ${esc(o.value)}`;
      if (o.kind === 'loot') return `Loot "${esc(o.text)}"${where}: to ${esc(o.value === 'party' ? 'the party' : nameOf(o.value))}`;
      if (o.kind === 'handout') return `Handout "${esc(o.text)}": handed over`;
      if (o.kind === 'spot') return `A spot at ${esc(o.beatTitle)}: ${esc(nameOf(o.value))} stood there`;
      if (o.kind === 'vitals') {
        const v = o.value;
        const hp = v.hp !== null ? `HP ${v.hp}${v.max !== null ? `/${v.max}` : ''}` : v.max !== null ? `HP max ${v.max}` : '';
        const pools = RS.poolWords(G.model, v);
        return `Vitals for ${esc(nameOf(o.note))}${o.copy > 1 ? ` ${o.copy}` : ''}: ${esc([hp, ...pools, v.conditions].filter(Boolean).join(', '))} (no longer on the end panel)`;
      }
      return `Beat "${esc(o.text || o.key)}": ${esc([].concat(o.value).map((v) => String(v).replace(/^stood: (.*)$/, (x, p) => `${nameOf(p)} stood there`)).join(', '))}`;
    };
    return `<div class="changed" id="changed"><b>Changed since play started:</b> marks kept against things the Plan no longer has. They go into the record as they are; attach one to what it became.<ul>${d.orphans.map((o) => {
      const opts = options(o.kind);
      return `<li>${what(o)} ${opts.length ? `<select data-orphan="${esc(o.key)}" aria-label="Attach to"><option value="">attach to…</option>${opts.map(([k, t]) => `<option value="${esc(k)}">${esc(t)}</option>`).join('')}</select> <button type="button" data-attach="${esc(o.key)}">Attach</button>` : ''}</li>`;
    }).join('')}</ul></div>`;
  }

  function handoverHTML(d) {
    const list = G.model.handouts || [];
    return `${partyWhereHTML(d)}${list.length ? handoutsHTML(list) : '<p class="muted">Nothing to hand over.</p>'}${mapsHTML()}`;
  }
  // The maps the player site would publish (decision 9), each with Show to the focused group's panel.
  // noteless: the caller says its own no-panel note (the no-Plan Hand over, #932 review), so the Plan's is left out
  function mapsHTML({ noteless = false } = {}) {
    const maps = showableMaps();
    if (!maps.length) return '';
    // with nothing up, a map goes up on the first scene's panel, as a picture does (#954); the no-Plan sheet has no scene
    // to fall back on, and says so itself (noteless)
    const first = (D().beats || []).find((y) => !y.contingency && !y.impro && !y.placeBeat);
    const group = focusedGroup() || (noteless ? null : (first ? first.key : null));
    return `<h4 class="lab">Maps to show</h4><ul class="maps">${maps.map((p) => `<li>${link(p, mapName(p))} ${noteless ? backdropBtn(p, group, 'data-mapshow') : picBtn(p, group, 'data-mapshow')}</li>`).join('')}</ul>${group || noteless ? '' : '<p class="note">Place a PC at a beat to have a panel to show them on.</p>'}`;
  }
  // Where a Handouts row's picture goes: the focused panel when one is up, else its scene's beat (the Scene cell names the
  // beat's scene note or title), else the first beat
  function handoutGroup(x) {
    const f = focusedGroup();
    if (f) return f;
    const sc = String(x.scene || '').replace(/\[\[|\]\]/g, '').trim().toLowerCase();
    const beats = D().beats || [];
    const n = sc.match(/^scene\s+(\d+)$/);
    const planned = beats.filter((y) => !y.contingency && !y.impro && !y.placeBeat);
    const b = (n && planned[Number(n[1]) - 1]) || beats.find((y) => (y.sceneNote && stem(y.sceneNote).toLowerCase() === sc) || String(y.title || '').toLowerCase() === sc) || beats.find((y) => !y.contingency);
    return b ? b.key : null;
  }
  // A handout's Show (Ant, #951: "how do I show the handouts?"): a picture the row names, or a handout note the player
  // site publishes with a picture; Hide once it is up. Nothing else has anything to put up.
  function handoutShowBtn(x) {
    if (x.pic) return ` ${picBtn(x.pic, handoutGroup(x))}`;
    const info = x.note && (G.model.showableDocs || []).includes(x.note) ? (G.model.docNotes || {})[x.note] : null;
    if (info && info.portrait) return ` ${picBtn(x.note, handoutGroup(x), 'data-docshow')}`;
    return '';
  }
  function handoutsHTML(list) {
    return `<ul class="pts">${list.map((x) => {
      const on = !!G.state.handouts[x.key];
      return `<li class="${on ? 'landed' : ''}"><button class="ptb ${on ? 'landed' : ''}" data-hand="${esc(x.key)}" type="button" aria-pressed="${on}" title="${on ? 'Handed over. Click: not handed over' : 'Click: handed over'}">${on ? '✓' : ''}</button><span>${x.nameHtml || esc(x.name)}${x.scene ? ` <span class="muted">(${String(x.scene).includes('[[') ? (x.sceneHtml || esc(x.scene)) : esc(words(x.scene))})</span>` : ''} ${x.textHtml || ''}${on ? ' <span class="note">handed over</span>' : ''}${handoutShowBtn(x)}</span></li>`;
    }).join('')}</ul>`;
  }

  // The rules of the system, as the end panel and the PCs table read them
  const endRules = () => {
    const r = (G.model && G.model.rules) || {};
    // a model with no rules is D&D's, as gm-fight.js reads it
    return { toggles: r.toggles || { longRest: true }, words: { longRest: FM.DND_LONG_REST, ...(r.words || {}) } };
  };
  // A PC's figures in the system's own words (rules.words.pcLine): `HP 11/11 · MP 12`; a missing figure is `?`
  function pcLine(p) {
    const fig = (v, signed) => (v === null || v === undefined || v === '' ? '?' : (signed && Number(v) >= 0 ? '+' : '') + v);
    return (endRules().words.pcLine || []).map((c) => `${esc(c.word)} ${esc(fig(p[c.now], c.signed))}${c.max ? `/${esc(fig(p[c.max]))}` : ''}`).join(' · ');
  }

  // a field the server rendered (present.js `fHtml`), else its words escaped
  const md = (o, f) => (typeof o[`${f}Html`] === 'string' ? o[`${f}Html`] : esc(o[f]));
  function pcsHTML() {
    if (!pcs().length) return '<p class="muted">No party given: start the sheet with <code>gma table</code> to have the PCs on it.</p>';
    const src = { index: "the session's list", wrapup: REC() ? 'the last Wrap-Up' : "the session's wrap-up", plan: "the Plan's roster", given: 'the active PCs' }[G.model.partyFrom];
    // Ant, Session 17: each PC a full-width header row, and under it each of the Plan's words for them as a thin label row
    // over its paragraph, so every line has the pane's whole width (no columns: across the top left cells too narrow,
    // a row each left one huge cell). Labels are the Plan table's own column heads.
    const block = (label, html) => `<tr class="pcl"><th scope="row">${esc(label)}</th></tr><tr class="pct"><td>${html}</td></tr>`;
    const body = pcs().map((p) => {
      const parts = Array.isArray(p.parts) && p.parts.length
        ? p.parts.map((x) => block(x.label, md(x, 'text')))
        : [['moment', 'Moment'], ['touch', 'Touchpoint'], ['arc', 'Arc']].filter(([f]) => p[f]).map(([f, l]) => block(l, md(p, f)));
      if (p.thread) parts.push(block('Thread', md(p, 'thread')));
      const who = [esc(p.player || ''), p.role ? esc(p.role) : '', pcLine(p)].filter(Boolean).join(' · ');
      return `<tbody><tr class="pch"><th scope="rowgroup"><span class="pcxh">${face(p.note)} ${link(p.note, nameOf(p.note))}</span>${who ? ` <span class="note">${who}</span>` : ''}</th></tr>${parts.join('')}</tbody>`;
    }).join('');
    return `${src ? `<p class="muted">This session's party, from ${src}.</p>` : ''}<table class="pcx">${body}</table>`;
  }

  // A point's box (and its words) marks it landed, and any mark goes back with one click (audit S7); missed and
  // overtaken have a small button each, and a second click on the same one clears it.
  const PT = { '': '', landed: '✓', missed: '✗', overtaken: '⊘' };
  const PT_TITLE = { '': 'Not marked. Click: landed ✓', landed: 'Landed ✓. Click: clear', missed: 'Tried and missed ✗. Click: clear', overtaken: 'Overtaken ⊘. Click: clear' };
  const PT_ALT = [['missed', '✗', 'Tried and missed'], ['overtaken', '⊘', 'Overtaken']];
  const ptAltHTML = (p, b, st) => `<span class="ptalt">${PT_ALT.map(([m, sym, words]) => `<button type="button" class="mini ${st === m ? 'on' : ''}" data-ptalt="${m}" data-ptkey="${esc(p.key)}" data-ptfocus="${esc(`${p.key}:${m}`)}" data-beat="${esc(b.key)}" aria-pressed="${st === m}" title="${st === m ? `${words} ${sym}. Click: clear` : `${words} ${sym}`}" aria-label="${words}">${sym}</button>`).join('')}</span>`;

  // Show who (#982): a placed companion the players have not seen goes up by its unseen word; this tells them who it is. Only
  // where its tile is on the players' screen now: a PC stands at its slot, and that panel is not hidden, All off or PCs off
  function companionUp(p) {
    const x = posOf(p);
    if (!x || x.off) return false;
    const g = groups().find((y) => (y.companions || []).includes(p));
    if (!g || g.hidden) return false;
    const pn = panelOf(g.key);
    return !pn.pcsOff && !pn.allOff;
  }
  function showWhoBtn(p, name) {
    if (seenByPlayers(p) || !companionUp(p)) return '';
    return `<button type="button" data-seec="${esc(p)}" data-pfocus="cshow:${esc(p)}" title="The players see ${esc(name)} by their unseen word. Click: show their name and picture with the party">Show who</button>`;
  }
  // The party's companions in a Here strip (#982), after the PCs and set apart from them: pressed, one is placed here;
  // pressed again, it is taken off the scene (not placed), as the GM picks who of the party showed up
  function companionBtnsHTML(b, spot, hub, to) {
    if (!companions().length) return '';
    const here = (c) => { const x = posOf(c.note); return Boolean(x) && x.beat === b.key && (!hub || x.spot === (spot ? spot.key : null)); };
    return ` <span class="compsep" aria-hidden="true"></span>${companions().map((c) => {
      const on = here(c);
      const nm = nameOf(c.note);
      // one chip for PCs and companions (#984): lit, a click takes them off the scene (the page's .pcb rule); a companion
      // is never a fight's PC row, so no fight holds them here
      return `<button class="pcb comp ${on ? 'on' : ''}" data-move="${esc(c.note)}" data-to="${esc(to)}" data-pfocus="pcb:${esc(c.note)}:${esc(spot ? spot.key : b.key)}" type="button" title="${on ? `${esc(nm)} (companion) is here. Click: take them off this scene` : `Put ${esc(nm)} (companion) here`}" aria-label="${esc(nm)}, companion" aria-pressed="${on}">${face(c.note)}${esc(first(nm))}</button>`;
    }).join('')}`;
  }
  function beatHTML(b, d) {
    const lbl = b.contingency ? 'If triggered' : b.newPlace ? 'New place (typed tonight)' : b.placeBeat ? 'Place' : b.impro ? 'Improvised' : (b.place ? esc(nameOf(b.place)) : esc(b.placeText || ''));
    const here = pcsAtBeat(b.key);
    let h = `<div class="beat ${here.length ? 'here' : ''}" id="beat:${esc(b.key)}" data-beat="${esc(b.key)}"><div class="bh"><span class="lbl">${lbl}</span><h3>${esc(b.title)}</h3>${b.sceneNote ? link(b.sceneNote, 'scene note') : ''}</div>`;
    // 1 Here: faces per standing place; a hub gets one row per spot
    const gs = groups();
    const hub = (b.spots || []).length > 1;
    if (!b.contingency && pcs().length) {
      const strip = (spot, label) => {
        const to = JSON.stringify({ beat: b.key, spot: spot ? spot.key : null, title: b.title });
        const at = pcsAtSpot(b.key, spot && spot.key, hub);
        // a hub's spots each carry their own Show or Hide; a plain beat's is with its buttons
        const own = spot ? showBeatBtn(b, spot, panels()) : '';
        // the group standing here can be moved on, to any place (F13)
        const position = spot ? spot.key : b.key;
        const move = gs.some((g) => g.key === position) ? moveBoxHTML(position, 'here') : '';
        return `<div class="here-strip">${label ? `<span class="sl">${label}</span>` : 'Here:'} ${pcs().map((p) => `<button class="pcb ${at.includes(p) ? 'on' : ''}" data-move="${esc(p.note)}" data-to="${esc(to)}" type="button" data-pfocus="pcb:${esc(p.note)}:${esc(spot ? spot.key : b.key)}" title="${at.includes(p) ? (inFightNow(p.note) ? `${esc(p.name)} is here, in the running fight: end the fight or tick them out before taking them off` : `${esc(p.name)} is here. Click: take them off this scene (not placed)`) : `Put ${esc(p.name)} here`}" aria-pressed="${at.includes(p)}">${face(p.note)}${esc(first(p.name))}</button>`).join('')}${companionBtnsHTML(b, spot, hub, to)} <button data-all="${esc(to)}" type="button">Everyone</button>${own ? `<span class="pv-btns">${own}</span>` : ''}${move}</div>`;
      };
      h += hub ? b.spots.map((s) => strip(s, s.note ? link(s.note, s.name) : esc(s.name))).join('') : strip(null, '');
    }
    // The beat's buttons
    const btns = [];
    if (!hub || b.contingency) btns.push(showBeatBtn(b, null, panels()));
    // a hub with no party listed has no Here strips: its spots' Show buttons go with the beat's (Codex)
    else if (!pcs().length) for (const sp of b.spots || []) btns.push(showBeatBtn(b, sp, panels()));
    if (b.contingency) btns.push(`<button data-fire="${esc(b.key)}" class="${G.state.fired[b.key] ? 'fired' : ''}" type="button" aria-pressed="${!!G.state.fired[b.key]}">${G.state.fired[b.key] ? 'Fired ✓' : 'It fired'}</button>`);
    const stopped = G.state.stopped && G.state.stopped.beat === b.key;
    btns.push(`<button data-stop="${esc(b.key)}" class="${stopped ? 'on' : ''}" type="button" aria-pressed="${stopped}">${stopped ? 'Stopped here ✓' : 'Stopped here'}</button>`);
    // a place typed tonight is taken back (Take off) once nobody stands there; any other improvised beat is removed
    if (b.newPlace) { if (!here.length && !RS.placeInFight(G.state, b.key)) btns.push(armBtn(`unplace:${b.key}`, 'Take off this place', `data-unplace="${esc(b.key)}"`, 'Take back this place typed tonight, and its lines')); }
    else if (b.impro) btns.push(armBtn(`unimpro:${b.key}`, 'Remove this beat', `data-unimpro="${esc(b.key)}"`));
    for (const part of parts) if (part.beatButtons) btns.push(part.beatButtons(b) || '');
    h += `<div class="bbtns">${btns.filter(Boolean).join('')}</div>`;
    // the pictures this beat may show the players (#951), each with its own Show or Hide, to the beat's panel
    const bp = beatPictures(b);
    if (bp.length) {
      // the beat's own panel (the focused one among a hub's), never another scene's (CodeRabbit)
      const ps = panels();
      const own = ps.filter((g) => g.beat === b.key);
      const f = focusedGroup(ps);
      const group = own.some((g) => g.key === f) ? f : own.length ? own[0].key : b.key;
      h += `<div class="picrow"><span class="lab">Show the players</span>${bp.map((p) => `<span class="pic"><img src="/vault/${esc(p.split('/').map(encodeURIComponent).join('/'))}" alt="">${picBtn(p, group)}</span>`).join('')}</div>`;
    }
    if (b.contingency) h += `<div class="kv"><b>Trigger</b><span>${b.triggerHtml || esc(b.trigger || '')}</span></div>${b.thenHtml || ''}`;
    // 2 Points to land
    if ((b.points || []).length) {
      h += `<h4 class="lab">Points to land</h4><ul class="pts">${b.points.map((p) => {
        const st = (G.state.points[p.key] && G.state.points[p.key].mark) || '';
        return `<li class="${st}"><button class="ptb ${st}" data-pt="${esc(p.key)}" data-beat="${esc(b.key)}" type="button" title="${esc(PT_TITLE[st])}" aria-label="${esc(PT_TITLE[st])}">${PT[st]}</button><span class="pt-t">${p.textHtml || esc(p.text)}</span>${ptAltHTML(p, b, st)}</li>`;
      }).join('')}</ul>`;
    }
    // 3 Who's here
    h += `<h4 class="lab">Who's here</h4>${whoHTML(b, d)}`;
    // 4 If they… never folded
    if ((b.ifs || []).length) h += `<h4 class="lab">If they…</h4><div class="tw"><table class="ifs"><thead><tr><th>Do</th><th>Then</th></tr></thead><tbody>${b.ifs.map((r) => `<tr><td>${r.doHtml || esc(r.do)}</td><td>${r.thenHtml || esc(r.then)}</td></tr>`).join('')}</tbody></table></div>`;
    // 5 Read-aloud: open the first time
    if (b.readAloud) h += `<details class="fold" data-ra="${esc(b.key)}" ${mem.get(`ra:${b.key}`) === 'closed' ? '' : 'open'}><summary>Read aloud</summary><div class="ra">${b.readAloudHtml || esc(b.readAloud)}</div></details>`;
    // 6 The rest, in one fold
    const rest = [];
    if (b.situation) rest.push(['Situation', b.situationHtml]);
    if (b.startsIt) rest.push(['Starts it', b.startsItHtml]);
    if (b.complications) rest.push(['Complications', b.complicationsHtml]);
    if ((b.treasure || []).length) rest.push(['Treasure', lootHTML(b)]);
    if ((b.spots || []).length > 1) rest.push(['Where they can go', `<ul>${b.spots.map((s) => `<li><b>${s.note ? link(s.note, s.name) : esc(s.name)}</b>${s.mdHtml ? `: ${s.mdHtml}` : ''}</li>`).join('')}</ul>`]);
    // the rest of the scene, open on the page (Ant, 2026-12-01: the Sunday Drive's duel and its lure were in a closed
    // fold, so a contingency looked fuller than the main story); only the GM notes fold away
    // open unless the GM folded it (remembered per beat), so a long scene can be put away (Codex)
    if (b.extra) {
      const id = `more:${b.key}`;
      h += `<details class="fold more" data-fold="${esc(id)}" ${mem.get(`fold:${id}`) === '0' ? '' : 'open'}><summary>${b.sceneNote ? 'More from the scene' : 'More from the Plan'}</summary>${b.extraHtml || ''}</details>`;
    }
    if (b.gmNotes) rest.push(['GM notes', b.gmNotesHtml]);
    if (rest.length) {
      const id = `rest:${b.key}`;
      h += `<details class="fold" data-fold="${esc(id)}" ${mem.get(`fold:${id}`) === '1' ? 'open' : ''}><summary>${rest.map((r) => r[0]).join(' · ')}</summary>${rest.map((r) => `<h4 class="lab">${r[0]}</h4>${r[1] || ''}`).join('')}</details>`;
    }
    // 7 The jot box and this beat's jots
    const js = G.state.jots.filter((j) => j.beat === b.key);
    h += `<ul class="jots">${js.map((j) => `<li><span class="tm">${esc(hhmm(j.at))}</span><span>${esc(j.text)}</span>${armBtn(`unjot:${j.id}`, '✕', `data-unjot="${esc(j.id)}" class="mini"`, 'Delete this jot')}</li>`).join('')}</ul>`;
    h += `<div class="jot"><input data-jot="${esc(b.key)}" placeholder="Jot what happened (Enter)" aria-label="Jot a line for ${esc(b.title)}" autocomplete="off"><span class="noted" data-noted="${esc(b.key)}" role="status">${esc(notedText(b.key))}</span></div></div>`;
    return h;
  }

  // Show on a beat (or a hub's spot): its scene (its place) to the group's panel; its people go up one by one. Once its own
  // panel shows something, the same button is Hide (#952: one button, Ant; "Place on panel ✓" read as "on screen").
  function showBeatBtn(b, spot, gs = panels()) {
    const position = spot ? spot.key : b.key;
    if (beatUp(b, spot, gs)) {
      // the running fight's order is on this panel: Hide would do nothing, so it says why instead (PRENTICE)
      const fight = G.state.fight;
      const here = Object.entries(G.state.positions || {}).filter(([, p]) => p && !p.off && (p.beat === position || p.spot === position)).map(([n]) => n);
      if (fight && (((fight.groups || []).includes(position)) || (fight.rows || []).some((r) => r && r.kind === 'pc' && r.in && here.includes(r.note)))) {
        return '<button type="button" class="on" disabled aria-pressed="true" title="The fight is on this panel: end the fight to take it off">Hide</button>';
      }
      return `<button type="button" class="on" data-hidebeat="${esc(position)}" aria-pressed="true" title="On the players' screen. Click: take it off">Hide</button>`;
    }
    // always the beat's (or spot's) own panel, so Show and Hide name the same one and another scene's panel is never
    // overwritten (Codex)
    const group = position;
    return `<button type="button" data-showbeat="${esc(b.key)}" data-spot="${esc(spot ? spot.key : '')}" data-group="${esc(group)}" aria-pressed="false" title="Put this scene on the players' screen; then Show its people one by one (${esc(groupLabel(group))})">Show</button>`;
  }
  // A beat is up when its own panel is on the players' screen with its scene: its place (or a picture, or held open).
  function beatUp(b, spot, gs = panels()) {
    const position = spot ? spot.key : b.key;
    if (!gs.some((g) => g.key === position)) return false;
    const pn = panelOf(position);
    const place = spot ? spot.note : b.place;
    return Boolean(pn.backdrop) || pn.open === true || Boolean(place && !pn.placeOff);
  }
  // The pictures a beat may show (#951): those the server offers (`showablePics`) that its own words embed, GM notes apart.
  function beatPictures(b) {
    const offered = new Set(G.model.showablePics || []);
    const out = [];
    const html = ['situationHtml', 'startsItHtml', 'readAloudHtml', 'complicationsHtml', 'extraHtml', 'thenHtml', 'triggerHtml'].map((f) => b[f] || '')
      .concat((b.spots || []).map((x) => x.mdHtml || ''), (b.points || []).map((x) => x.textHtml || ''), (b.treasure || []).map((x) => x.textHtml || ''),
        (b.ifs || []).map((x) => `${x.doHtml || ''} ${x.thenHtml || ''}`)).join('\n');
    for (const m of html.matchAll(/<img src="\/vault\/([^"]+)"/g)) {
      let p;
      try { p = decodeURIComponent(m[1].replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;/g, "'")); } catch { continue; }
      if (!p.includes('/')) p = `./${p}`; // a root-level picture as the server lists it (keeper-pictures.js listedPath)
      if (offered.has(p) && !out.includes(p)) out.push(p);
    }
    return out;
  }
  // A picture's Show, or Hide once it is up on the panel (#951).
  function picBtn(p, group, attr = 'data-picshow') {
    if (!group) return '';
    const on = panels().some((g) => g.key === group) && panelOf(group).backdrop === p;
    return `<button type="button" ${attr}="${esc(p)}" data-group="${esc(group)}" class="${on ? 'on' : ''}" aria-pressed="${on}" title="${on ? 'On the players\' screen. Click: take it off' : `Put this picture on the players' screen (${esc(groupLabel(group))})`}">${on ? 'Hide' : 'Show'}</button>`;
  }
  // Show or Remove for one person on the group's panel. Remove takes two clicks.
  function personBtn(p, group, name) {
    if (isCompanion(p)) return COMPANION_NOTE;
    if (!group || !showablePerson(p)) return '';
    if (panelOf(group).people.includes(p)) return armBtn(`unshow:${group}|${p}`, 'Remove from panel', `data-unshow="${esc(p)}" data-group="${esc(group)}"`, `Take ${name} off the players' screen`);
    return `<button type="button" data-show="${esc(p)}" data-group="${esc(group)}" title="Show ${esc(name)} on the players' screen (${esc(groupLabel(group))})">Show</button>`;
  }
  // Show for a place or a map: it goes behind the group's panel. Shown already: the click puts the group's own place back.
  function backdropBtn(p, group, attr, label = 'Show') {
    if (!group) return '';
    const on = panelOf(group).backdrop === p;
    return `<button type="button" ${attr}="${esc(p)}" data-group="${esc(group)}" class="${on ? 'on' : ''}" aria-pressed="${on}" title="${on ? 'Behind the panel now. Click: back to the group\'s own place' : `Show behind the players' panel (${esc(groupLabel(group))})`}">${on ? 'Behind ✓' : esc(label)}</button>`;
  }
  // A place's own panel on the players' screen (#914): its Plan beat or hub spot when the Plan has one, else its place
  // beat (the reader's key, as Move them and Fight here use).
  function placePanelKey(p) {
    const plan = RS.planTarget(G.model, G.state, p);
    if (plan) return plan.spot || plan.beat;
    return (G.model.placeKeys || {})[p] || null;
  }
  // A place's Show (#914): up on the players' screen as its own panel, beside the ones already there; once up, ✕ takes
  // a panel the GM opened off again. "Behind" is the old way: the place behind the focused panel, which moves nobody.
  function placeShowBtns(p) {
    const key = placePanelKey(p);
    const ps = panels();
    const mine = ps.find((g) => g.key === key || groupPlaceNote(g) === p);
    let h = '';
    if (mine) {
      const inFight = Boolean(G.state.fight && (G.state.fight.groups || []).includes(mine.key));
      h += panelOf(mine.key).open === true && !mine.pcs.length && !inFight
        ? `<button type="button" class="on" data-pclose="${esc(mine.key)}" aria-pressed="true" title="On the players' screen as its own panel. Click: take it off">On screen ✓</button>`
        : '<span class="note">on the players\' screen</span>';
    } else if (key) h += `<button type="button" data-pshowplace="${esc(p)}" title="Put this place up on the players' screen as its own panel, beside the others">Show</button>`;
    const f = focusedGroup(ps);
    if (f && (!mine || mine.key !== f)) h += ` ${backdropBtn(p, f, 'data-dshow', 'Behind')}`;
    return h;
  }
  function openPlacePanel(p) {
    const key = placePanelKey(p);
    if (!key) return;
    const plan = RS.planTarget(G.model, G.state, p);
    if (!plan && !D().beats.some((b) => b.key === key)) act({ type: 'improvise', key, title: nameOf(p), place: p, quiet: true });
    // focus first, so the redraw after openPanel marks the new panel as Show's destination
    touch(key);
    act({ type: 'openPanel', group: key, place: p });
    return key;
  }
  // A panel's name for the GM: its place, and who stands there
  const panelName = (g) => `${groupLabel(g.key)}${g.pcs.length ? ` (${groupWho(g.key)})` : ''}`;
  // Where a person's Show goes (#913): each panel up now, a new panel at their last known place, or at any other place.
  // The pick starts at their last known place: its panel when it is up, else a new one there; else the focused panel.
  // The pick starts at their last known place: its panel when it is up, else a new one there; else the focused panel.
  // The list holds the panels up now, a new one at their last known place, and "Another place…", which opens a search
  // over every place (a vault holds hundreds: PRENTICE #913 review 6). `scope` keeps each person's pick apart.
  function personShowHTML(p, scope) {
    const idp = `${scope}:${p}`;
    const ps = panels();
    const last = ((REC() || {}).peopleAt || {})[p] || null;
    const lastUp = last ? ps.find((g) => g.key === placePanelKey(last) || groupPlaceNote(g) === last) : null;
    const on = ps.filter((g) => panelOf(g.key).people.includes(p));
    let pick = lastUp ? `g:${lastUp.key}` : (last && placePanelKey(last) ? `p:${last}` : (focusedGroup(ps) ? `g:${focusedGroup(ps)}` : 'find'));
    if (on.length && !lastUp) pick = `g:${on[0].key}`;
    const held = (G.ui.pshowPick || {})[idp];
    const newAtLast = last && placePanelKey(last) && !lastUp;
    const valid = (v) => v === 'find' || (v.startsWith('g:') ? ps.some((g) => `g:${g.key}` === v) : newAtLast && v === `p:${last}`);
    if (held && valid(held)) pick = held;
    const opt = (v, t) => `<option value="${esc(v)}"${v === pick ? ' selected' : ''}>${esc(t)}</option>`;
    const sel = `<select data-pshowat="${esc(idp)}" aria-label="Where ${esc(nameOf(p))} goes on the players' screen">${ps.length ? `<optgroup label="On the players' screen">${ps.map((g) => opt(`g:${g.key}`, panelName(g))).join('')}</optgroup>` : ''}${newAtLast ? opt(`p:${last}`, `A new panel at ${nameOf(last)} (last known)`) : ''}${opt('find', 'Another place…')}</select>`;
    const where = on.length ? ` <span class="note">on: ${esc(on.map((g) => groupLabel(g.key)).join(', '))}</span>` : '';
    if (pick === 'find') {
      const hits = (G.ui.pshowHits || {})[idp] || [];
      return `<span class="pshow">${sel}<span class="movebox"><input data-pshowfind="${esc(idp)}" data-pshowfor="${esc(p)}" placeholder="Find a place…" aria-label="The place ${esc(nameOf(p))} goes to" autocomplete="off"><span class="hits" data-pshowhits="${esc(idp)}">${pshowHitsHTML(p, hits)}</span></span>${where}</span>`;
    }
    return `<span class="pshow">${sel}<button type="button" data-pshowperson="${esc(p)}" data-pshowid="${esc(idp)}" title="Show ${esc(nameOf(p))} there${REC() ? '; on another panel already, they move' : ''}">Show</button>${where}</span>`;
  }
  const pshowHitsHTML = (p, hits) => hits.map((c) => `<button type="button" data-pshowhit="${esc(c.note)}" data-pshowfor="${esc(p)}">${esc(c.name)}</button>`).join('');
  const pshowChoices = (text) => (FM && String(text).trim() ? FM.addChoices(knownPlaces(), text, RS.castSearch, 8, () => '').filter((c) => !c.isNew) : []);
  function showPersonAt(p, v) {
    if (!p || !v || isCompanion(p)) return;
    let group = null;
    if (v.startsWith('g:')) group = v.slice(2);
    else if (v.startsWith('p:')) {
      const place = v.slice(2);
      const up = panels().find((g) => g.key === placePanelKey(place) || groupPlaceNote(g) === place);
      group = up ? up.key : openPlacePanel(place);
    }
    if (!group) return;
    touch(group);
    // one person, one place (#913) on the no-Plan sheet; the Plan sheet's Shows stay as they were (PRENTICE review 3)
    act({ type: 'show', group, note: p, on: true, ...(REC() ? { move: true } : {}) });
  }
  // A place typed tonight, up by itself (#913): its place beat, then its panel
  function addPlaceNow(name) {
    const t = String(name || '').replace(/\s+/g, ' ').trim();
    if (!t) return;
    // a place the vault has is that place, as Move them takes it (PRENTICE #913 review 4)
    const known = FM ? FM.enterChoice(knownPlaces(), t, RS.castSearch) : null;
    // its name or one of its aliases, whole (PRENTICE re-check b)
    const names = (k) => [k.name, ...(k.aliases || [])].filter(Boolean);
    if (known && known.note && names(knownPlaces().find((k) => k.note === known.note) || known).some((n) => FM.sameName(n, t))) { openPlacePanel(known.note); return; }
    const find = () => (G.state.improvised || []).find((i) => i.newPlace && FM && FM.sameName(i.title, t));
    if (!find()) act({ type: 'addPlace', name: t });
    // its key read back from the state: the reducer keys it by the action's own id (PRENTICE re-check c)
    const made = find();
    if (!made) return;
    const key = made.key;
    // the Show destination first, so the redraw the panel brings marks it (CodeRabbit #930)
    touch(key);
    act({ type: 'openPanel', group: key });
  }

  // A two-click button: the first click arms it (3 s), the second does it.
  function armBtn(id, label, attrs, title = '') {
    const armed = G.ui.armed && G.ui.armed.id === id && Date.now() - G.ui.armed.at <= 3000;
    const cls = /class="([^"]*)"/.exec(attrs);
    const rest = attrs.replace(/\s*class="[^"]*"/, '');
    return `<button type="button" ${rest} data-arm="${esc(id)}" class="${cls ? cls[1] : ''} ${armed ? 'arm' : ''}" title="${esc(title || label)}">${armed ? 'Sure? click again' : esc(label)}</button>`;
  }

  function whoHTML(b, d) {
    const inWho = new Set((b.who || []).map((w) => w.note).filter(Boolean));
    const target = groupForBeat(b);
    // The party's companions placed at this beat (#982) are listed first, apart from the scene's own people: they go up on
    // the players' screen with the PCs, so they have no Show of their own. An older Plan's NPCs line naming one gives its
    // row there (its words, its Unmask); a companion it names that is not placed here stays among the people, marked.
    const hub = (b.spots || []).length > 1;
    const placed = companions().filter((c) => { const x = posOf(c.note); return Boolean(x) && x.beat === b.key; });
    const placedHere = new Set(placed.map((c) => c.note));
    const row = (w, party) => {
      const p = w.note;
      const um = p ? unmaskOf(p) : null;
      const on = p && um && isUnmasked(d, p);
      const shown = on ? um.name : w.name;
      const pa = on && um.playAs ? esc(um.playAs) : (w.playAsHtml || esc(w.playAs || ''));
      const wants = w.wantsHtml || esc(w.wants || '');
      const foe = p && (b.foes || []).find((f) => f.note === p && f.prepNote);
      const tags = [];
      if (p && isCompanion(p)) tags.push(`<span class="ptag" title="${party ? 'With the party: placed from the Here strip' : 'Of the party: place them with the Here strip'}">companion</span>`);
      if (party && hub) { const x = posOf(p); const sp = x && x.spot ? (b.spots || []).find((y) => y.key === x.spot) : null; if (sp) tags.push(`<span class="muted">at ${esc(sp.name)}</span>`); }
      if (w.count > 1) tags.push(`×${w.count}`);
      if (w.knownAs && w.knownAs !== w.name && w.knownAs !== shown) tags.push(`<span class="muted">(known as ${esc(w.knownAs)})</span>`);
      if (w.dead) tags.push('<span class="dead">dead (per the note)</span>');
      if (w.brought) tags.push('<span class="muted">· brought in</span>');
      if (!p) tags.push('<span class="warn">no note: a Plan line, not a person</span>');
      const btns = [];
      if (um) btns.push(`<button type="button" data-unmask="${esc(p)}" data-beat="${esc(b.key)}" class="${on ? 'on' : ''}" aria-pressed="${!!on}">${on ? `Unmasked as ${esc(um.name)}` : `Unmask (${esc(um.name)})`}</button>`);
      if (p && target && !party) btns.push(personBtn(p, target, shown));
      // a companion the players have not seen goes up by its unseen word (#982): its Show is the reveal, as a fight's Seen is
      if (p && party && !on) btns.push(showWhoBtn(p, shown));
      if (w.brought) btns.push(armBtn(`unbring:${b.key}|${p}`, 'Remove', `data-unbring="${esc(p)}" data-beat="${esc(b.key)}"`, `Take ${shown} off this beat`));
      return `<div class="who${party ? ' comp' : ''}">${p ? face(p, 'av', d) : '<span class="av"></span>'}<div><div class="wn"><b>${p ? link(p, shown) : esc(shown)}</b>${tags.join(' ')} ${btns.join(' ')}</div>${pa ? `<div class="pa">${pa}</div>` : ''}${wants ? `<div class="wa">${wants}</div>` : ''}${foe ? `<div class="note">${esc(foe.prepNote)}</div>` : ''}</div></div>`;
    };
    let h = '';
    if (placed.length) {
      h += `<div class="party-here"><div class="plead">With the party</div>${placed.map((c) => {
        const w = (b.who || []).find((x) => x.note === c.note);
        if (w) return row(w, true);
        const cast = castOf(c.note) || {};
        return row({ note: c.note, name: nameOf(c.note), playAs: cast.playAs || '', wants: cast.wants || '' }, true);
      }).join('')}</div>`;
    }
    const who = (b.who || []).filter((w) => !(w.note && placedHere.has(w.note)));
    h += who.map((w) => row(w, false)).join('');
    if (!who.length && !placed.length) h += '<p class="muted">Nobody listed.</p>';
    for (const a of b.arrivals || []) h += cueHTML(b, a, inWho);
    const hits = G.ui.hits[b.key] || [];
    h += `<div class="bring"><input data-bring="${esc(b.key)}" placeholder="Bring anyone in: type a name" aria-label="Bring someone into ${esc(b.title)}" autocomplete="off"><div class="hits" data-hits="${esc(b.key)}">${hitsHTML(b.key, hits)}</div></div>`;
    return h;
  }
  // An arrivals cue. While a fight runs, each person it names has Add to fight (a benched row is ticked in),
  // whether or not the Who line names them too (proof M1); else Bring in for anyone not here yet.
  function cueHTML(b, a, inWho) {
    const f = G.state.fight;
    const fighting = (p) => Boolean(f) && f.rows.some((r) => r.note === p && r.in);
    const btn = (p) => {
      if (f) return fighting(p) ? '' : `<button type="button" data-faddcast="${esc(p)}" title="Tick ${esc(nameOf(p))} into the fight">Add ${esc(nameOf(p))} to the fight</button>`;
      return inWho.has(p) ? '' : `<button type="button" data-bringin="${esc(p)}" data-beat="${esc(b.key)}">Bring in ${esc(nameOf(p))}</button>`;
    };
    return `<div class="cue"><b>${esc(a.when)}:</b> <span>${a.textHtml || esc(a.text)}</span>${(a.people || []).map(btn).join('')}</div>`;
  }
  function hitsHTML(beat, hits) {
    return hits.map((c) => `<button type="button" data-pick="${esc(c.note)}" data-beat="${esc(beat)}">${esc(c.name)}<span class="t">${esc(c.type)}${c.dead ? ', dead' : ''}${(c.aliases || []).length ? ` · ${esc(c.aliases.join(', '))}` : ''}</span></button>`).join('');
  }

  function lootHTML(b) {
    return `<ul>${b.treasure.map((t) => {
      const to = (G.state.loot[t.key] && G.state.loot[t.key].to) || '';
      return `<li>${t.textHtml || esc(t.text)} <select data-loot="${esc(t.key)}" data-beat="${esc(b.key)}" aria-label="Given to"><option value="">not handed out</option>${pcs().map((p) => `<option value="${esc(p.note)}" ${to === p.note ? 'selected' : ''}>to ${esc(p.name)}</option>`).join('')}<option value="party" ${to === 'party' ? 'selected' : ''}>to the party</option></select></li>`;
    }).join('')}</ul>`;
  }

  // People, A to Z (audit S3): a person is looked up by name, not by where the Plan first named them
  function peopleHTML(d) {
    const list = (G.model.people || []).slice().sort((a, b) => String(a.name || '').localeCompare(String(b.name || '')));
    if (!list.length) return '<p class="muted">None listed.</p>';
    return `<div class="tw"><table><thead><tr><th>Name</th><th>Play as</th><th>Wants</th><th>Right now</th></tr></thead><tbody>${list.map((p) => {
      const um = p.note ? unmaskOf(p.note) : null;
      const on = um && isUnmasked(d, p.note);
      const pa = on && um.playAs ? esc(um.playAs) : (p.playAsHtml || '<span class="warn">none in the note</span>');
      return `<tr><td>${p.note ? `${face(p.note, 'face', d)} ${link(p.note, on ? um.name : p.name)}` : esc(p.name)}</td><td>${pa}</td><td>${p.wantsHtml || '—'}</td><td>${p.nowHtml || ''}${p.whereHtml ? `<div class="note">${p.whereHtml}</div>` : ''}</td></tr>`;
    }).join('')}</tbody></table></div>`;
  }

  function placesHTML() {
    const tile = (p) => {
      const pic = portraitOf(p);
      const own = (G.model.mapNotes || {})[p] ? '' : placeShowBtns(p);
      const btns = `${own} ${parts.map((x) => (x.placeButtons && x.placeButtons(p)) || '').join('')}`.trim();
      return `<div class="place"><div class="im">${pic ? `<img src="${esc(picUrl(pic))}" alt="">` : 'no picture yet'}</div><div class="cap">${link(p)}${btns ? ` ${btns}` : ''}</div></div>`;
    };
    const places = G.model.places || [];
    const maps = G.model.maps || [];
    if (!places.length && !maps.length) return '<p class="muted">None listed.</p>';
    return `${places.length ? `<div class="places">${places.map(tile).join('')}</div>` : ''}${maps.length ? `<h4 class="lab">Maps</h4><div class="places">${maps.map(tile).join('')}</div>` : ''}`;
  }

  function longHTML(d) {
    const N = G.model.runLong || {};
    let h = `<div class="kv"><b>Next Plan</b><span>${N.nextPlan ? link(N.nextPlan) : 'not written yet'}</span>`;
    h += `<b>Unplayed scenes</b><span>${(N.scenes || []).length ? N.scenes.map((p) => link(p)).join(' · ') : 'none'}</span>`;
    h += `<b>Planning</b><span>${(N.planning || []).map((p) => `${link(p.note)} <span class="note">${esc(p.kind)}</span>`).join(' · ') || 'none'}</span></div>`;
    const cont = d.beats.filter((b) => b.contingency);
    if (cont.length) h += `<p><b>This session's contingencies:</b> ${cont.map((b) => `<a class="lk" data-go="beat:${esc(b.key)}">${esc(b.title)}</a>`).join(' · ')}</p>`;
    return h;
  }

  const whereText = (w) => {
    if (w.status === 'unplaced') return 'not placed';
    return w.title || '';
  };
  // The vitals columns after Who: the system's, from the ontology (model.rules.vitals; the reader gives D&D's for a
  // vault with no system of its own).
  const vitalColumns = () => RS.vitalColumns(G.model);
  function endHTML(d) {
    let h = `<p class="note">Prefilled from the sheet. Change anything after rests: only a row you change${endRules().toggles.longRest ? ', or a long rest,' : ''} goes into the record.</p>`;
    if (pcs().length) {
      h += `<h4 class="lab">Last placed at the table</h4><table class="where"><tbody>${d.whereEnded.map((w) => `<tr><td style="width:12rem">${face(w.pc)} ${esc(w.name)}</td><td><input data-where="${esc(w.pc)}" value="${esc(w.text || whereText(w))}" data-default="${esc(whereText(w))}" aria-label="Where ${esc(w.name)} ended"></td></tr>`).join('')}</tbody></table>`;
    }
    if (d.vitals.length) {
      // the system's vitals columns (model.rules.vitals). D&D's (HP and Conditions) are one line a row, as before 6b: HP,
      // Max, Conditions. A system with pools (CoC's MP, SAN and Luck, GURPS's FP) gives each row two lines, so the
      // table fits the sheet's column at 1100 wide: the figures, each with its max beside it, then Conditions under them
      const cols = vitalColumns();
      const nums = cols.filter((c) => c.field !== 'conditions');
      const hasCond = cols.some((c) => c.field === 'conditions');
      const pooled = nums.some((c) => c.field !== 'hp');
      // a refused figure stands until the saved one changes by another route (`pruneBadVitals`, on every update)
      const bad = (v, field) => G.ui.badVital[`${v.rowId}|${field}`];
      // a figure refused (over the sheet's max, or below 0): kept as typed, marked, never saved
      const box = (v, field, attrs, label) => {
        const b = bad(v, field);
        const val = b ? b.text : (v[field] ?? '');
        return `<input ${attrs} value="${esc(val)}" inputmode="numeric" aria-label="${esc(label)}"${b ? ` aria-invalid="true" title="${esc(b.why)}"` : ''}>`;
      };
      const numBox = (v, c) => (c.field === 'hp' ? box(v, 'hp', `data-vhp="${esc(v.rowId)}"`, `${v.name} HP now`)
        : box(v, c.field, `data-vkey="${esc(`${v.rowId}|${c.field}`)}"`, `${v.name} ${c.column} now`));
      const condBox = (v) => `<input class="c" data-vcond="${esc(v.rowId)}" value="${esc(v.conditions || '')}" placeholder="conditions that carry" aria-label="${esc(v.name)} conditions">`;
      const who = (v) => `${esc(v.name)}${v.ally ? ' <span class="note">ally</span>' : ''}`;
      const rec = (v) => (v.set || v.rest ? '<span class="rec">recorded</span>' : '');
      let table;
      if (!pooled) {
        const head = cols.map((c) => (c.field === 'hp' ? `<th>${esc(c.column)}</th><th>Max</th>` : `<th>${esc(c.column)}</th>`)).join('');
        table = `<table class="vt"><thead><tr><th>Who</th>${head}<th></th></tr></thead><tbody>${d.vitals.map((v) => `<tr><td>${who(v)}</td>${cols.map((c) => (c.field === 'hp'
          ? `<td>${numBox(v, c)}</td><td>${esc(v.max ?? '?')}</td>` : `<td>${condBox(v)}</td>`)).join('')}<td>${rec(v)}</td></tr>`).join('')}</tbody></table>`;
      } else {
        const maxOf = (v, c) => (c.shape === 'current/max' && c.max ? v[c.max] : null);
        const cell = (v, c) => {
          // Luck is a PC's alone
          if (c.pcs_only && v.ally) return '<td></td>';
          const max = maxOf(v, c);
          return `<td>${numBox(v, c)}${max !== null && max !== undefined ? `<span class="of">/ ${esc(max)}</span>` : ''}</td>`;
        };
        table = `<table class="vt pools"><thead><tr><th>Who</th>${nums.map((c) => `<th>${esc(c.column)}</th>`).join('')}</tr></thead><tbody>${d.vitals.map((v) => {
          const why = nums.filter((c) => bad(v, c.field)).map((c) => `<span class="badnum">${esc(c.column)} ${esc(bad(v, c.field).text)}: ${esc(bad(v, c.field).why)}</span>`).join('');
          return `<tr class="vn"><td${hasCond ? ' rowspan="2"' : ''}>${who(v)}${rec(v) ? `<br>${rec(v)}` : ''}</td>${nums.map((c) => cell(v, c)).join('')}</tr>`
            + (hasCond ? `<tr class="vc"><td colspan="${nums.length}">${why}${condBox(v)}</td></tr>` : '');
        }).join('')}</tbody></table>`;
      }
      h += `<h4 class="lab">Vitals</h4><div class="tw">${table}</div>`;
      // the rest button is a D&D thing: only a system whose toggles have it, in its own words
      if (endRules().toggles.longRest) h += `<p><button id="longRest" type="button" class="${G.state.end.longRest ? 'on' : ''}" aria-pressed="${!!G.state.end.longRest}">${G.state.end.longRest ? 'Long rest taken ✓ (click to undo)' : esc(endRules().words.longRest)}</button></p>`;
    }
    h += `<h4 class="lab"><label for="advance">Advancement</label></h4><textarea id="advance" placeholder="${esc(endRules().words.advancement || '')}">${esc(G.state.end.advancement || '')}</textarea>`;
    h += `<p><button id="copyRecord" class="primary" type="button">Copy the Table Log</button> <span class="note" id="copyMsg">${esc(G.ui.copyMsg)}</span></p>`;
    if (G.ui.record) h += `<pre class="notes" id="recordText">${esc(G.ui.record)}</pre>`;
    return h;
  }

  // ------------------------------------------------------------------ the right column: the players' screen preview
  // A part (the fight view) may take the column; otherwise it shows the players' own view, drawn by their own
  // render.js inside a shadow root (their stylesheet stays out of this page's), at 0.35 scale. The view is the
  // server's filtered one, read again on this page's own `saved`. Each person on a panel gets a ✕ (two clicks).
  const PV_SCALE = 0.35;
  const PV_CSS = `:host { display: block; overflow: hidden; border-radius: 8px; background: #0d1117;
    --lamp: #e7a65a; --bad: #ff9d93; --soft: #c9d3df; }
  .pvbox { transform: scale(${PV_SCALE}); transform-origin: 0 0; padding: 12px; background: #0d1117; color: #e6edf3;
    font: 20px/1.25 system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif; box-sizing: border-box; }
  .tile { position: relative; }
  .x { position: absolute; top: -8px; right: -4px; width: 56px; height: 56px; padding: 0; border-radius: 50%; cursor: pointer;
    font: 700 34px/1 system-ui, sans-serif; color: #fff; background: rgba(0, 0, 0, .78); border: 3px solid rgba(255, 255, 255, .8); }
  .x.arm { background: #a3302a; border-color: #fff; }`;
  let pvKey = '';
  function renderSide(d) {
    const side = $('#side');
    if (!side) return;
    let own = null;
    for (const part of parts) {
      if (!part.side) continue;
      const h = part.side();
      if (h != null) { own = h; break; }
    }
    $('#app').classList.toggle('part-side', own != null);
    if (own != null) {
      side.classList.add('part');
      side.innerHTML = own;
      return;
    }
    if (side.classList.contains('part') || !$('#pvctl')) {
      side.classList.remove('part');
      side.innerHTML = '<button type="button" class="sidestrip" id="sideOpen" title="Open the players\' column" aria-label="Open the players\' column"><span aria-hidden="true">⟨</span><span class="vtitle">Players\' screen</span></button><div id="pvctl" class="pvctl"></div>';
    }
    $('#pvctl').innerHTML = previewControls(d);
  }
  // The players' preview: one box, made once, that `applyLayout` puts where it belongs. Its shadow root (the
  // drawn view) goes with it. Folded it is its bar; in a fight, folded, it is nowhere (the toolbar brings it).
  const pvbox = document.createElement('div');
  pvbox.id = 'pvbox';
  pvbox.className = 'pvw';
  pvbox.innerHTML = '<div class="pvh"><b>Players\' screen</b><button type="button" id="playersBtn2" class="mini" title="Open the players\' window">Open</button><button type="button" id="pvToggle" class="mini" aria-controls="pv"></button><button type="button" id="sideFold" class="mini" title="Fold the players\' column to a thin strip: the sheet takes the room">Fold ⟩</button></div><div id="pv" class="pv"></div>';
  const pvHost = pvbox.querySelector('#pv');
  // Under the preview: each panel's Shown backdrop, with a way back to the group's own place.
  function previewControls(d) {
    const gs = allPanels();
    const fk = fightKeys(gs);
    const up = gs.filter((g) => !g.hidden || fk.includes(g.key));
    // by key: each groupsOf call makes new objects (both reviews: every panel read as off the screen)
    const upKeys = new Set(up.map((g) => g.key));
    if (!up.length && !gs.length) return `<p class="note"><b>Nothing is on the players' screen</b>: they see the campaign's name. ${REC() ? 'Place someone, or press Show on a place' : 'Press Show on a beat or a picture to put it up, or place a PC at a beat'}.</p>`;
    const f = focusedGroup(up);
    const none = up.length ? '' : '<p class="note"><b>Nothing is on the players\' screen</b>: they see the campaign\'s name.</p>';
    return `${none}<ul class="pvlist">${gs.map((g) => {
      const pn = panelOf(g.key);
      // taken off with PCs still there (Ant, Session 17): named, with Show to put it back
      // All off (panelPart) is listed the same way, its switch the way back (Show would clear what was on it)
      if (!upKeys.has(g.key)) return pn.allOff === true
        ? `<li class="off">${esc(groupLabel(g.key, d))} <span class="note">· off the players' screen</span> <span class="ptogs"><button type="button" class="mini ptog" data-ppart="all" data-pg="${esc(g.key)}" data-pfocus="all:${esc(g.key)}" aria-pressed="false" title="This whole panel: hidden. Click: show it as it was">All</button></span></li>`
        : `<li class="off">${esc(groupLabel(g.key, d))} <span class="note">· off the players' screen</span> <button type="button" class="mini" data-popen="${esc(g.key)}" title="Put this panel back on the players' screen">Show</button></li>`;
      const typed = pn.backdrop ? G.state.improvised.find((i) => i.key === pn.backdrop && i.newPlace) : null;
      const back = pn.backdrop ? ` · <span class="muted">behind:</span> ${esc(typed ? typed.title : showableMaps().includes(pn.backdrop) ? mapName(pn.backdrop) : nameOf(pn.backdrop))}` : '';
      // a place up by itself says so, and it, or a panel held open after its PCs left, comes off with ✕ (#914)
      const alone = !g.pcs.length ? ' <span class="note">· nobody here yet</span>' : '';
      const inFight = fk.includes(g.key);
      // one ✕ a panel (Ant, Session 17: two ✕ read as the same, and a panel PCs stood at had none): it all comes off
      const close = inFight ? ' <span class="note">· in the fight</span>' : ` <button type="button" class="mini" data-pclose="${esc(g.key)}" title="Take this panel off the players' screen">✕</button>`;
      // what the players see on it, part by part: PCs, NPCs, or all of it (Ant, 2026-12-02); All stays on in a fight
      // the fight's own turn order still names everyone in it; All waits for the fight to end (both reviews)
      const tog = (part, key, label, title, held) => {
        const on = pn[key] !== true;
        const says = held ? `${title}: the fight shows on this panel${on ? '' : ', hidden again once it ends'}` : `${title}${on ? ': on the players\' screen. Click: hide' : ': hidden. Click: show'}`;
        return `<button type="button" class="mini ptog ${on ? 'on' : ''}" data-ppart="${part}" data-pg="${esc(g.key)}" data-pfocus="${part}:${esc(g.key)}" aria-pressed="${on}"${held ? ' disabled' : ''} title="${says}">${label}</button>`;
      };
      const ord = inFight ? ' (the turn order still lists them)' : '';
      const parts = `<span class="ptogs">${tog('pcs', 'pcsOff', 'PCs', `The party's faces (PCs and companions)${ord}`)}${tog('npcs', 'npcsOff', 'NPCs', `The NPCs and creatures${ord}`)}${tog('all', 'allOff', 'All', 'This whole panel', inFight)}</span>`;
      return `<li class="${g.key === f ? 'focus' : ''}"><a class="lk" data-pgroup="${esc(g.key)}" title="Show goes to this panel">${esc(groupLabel(g.key, d))}</a>${alone}${g.key === f ? ' <span class="note">· Show goes here</span>' : ''}${back}${close}${parts}</li>`;
    }).join('')}</ul>`;
  }
  // The notes behind a view panel's people, as forPlayers keeps them: the panel's own list, people only, once each.
  function panelPeople(key) {
    const out = [];
    for (const p of panelOf(key).people || []) if (!out.includes(p) && (showablePerson(p) || typeOf(p) === 'pc')) out.push(p);
    return out;
  }
  // The most the preview may take: 40% of the right pane's height there (review F9), or 25% of the middle's when
  // it sits above the order, which keeps the rows in view (fix round 1, M5); elsewhere its width alone sets it.
  function pvCap() {
    const at = pvbox.parentElement;
    const bar = pvbox.querySelector('.pvh').offsetHeight + 16;
    if (at && at.id === 'sheet') return Math.max(80, at.clientHeight * 0.4 - bar);
    if (at && at.classList.contains('pvcol') && !$('#app').classList.contains('pvrow')) return Math.max(80, $('#side').clientHeight * 0.25 - bar);
    return Infinity;
  }
  function drawPreview() {
    const host = pvHost;
    const R = window.RunSheetPlayersRender;
    if (!host || !R || !pvbox.isConnected || !L.pv || !host.clientWidth) return;
    const root = host.shadowRoot || host.attachShadow({ mode: 'open' });
    const view = G.view || { campaign: G.model.campaign, layout: 'none', panels: [] };
    let w = Math.max(200, Math.floor(host.clientWidth / PV_SCALE));
    const cap = pvCap();
    if ((w * 9 * PV_SCALE) / 16 > cap) w = Math.max(200, Math.floor((cap / PV_SCALE) * 16 / 9));
    const hgt = Math.round((w * 9) / 16);
    const armedId = G.ui.armed && Date.now() - G.ui.armed.at <= 3000 ? G.ui.armed.id : '';
    const key = JSON.stringify([view, w, armedId]);
    if (key === pvKey) return;
    pvKey = key;
    host.style.height = `${Math.round(hgt * PV_SCALE)}px`;
    root.innerHTML = `<link rel="stylesheet" href="/players/players.css"><style>${PV_CSS}</style><div class="pvbox" style="width:${w}px;height:${hgt}px">${R.renderPlayers(view)}</div>`;
    // the preview fits its crowded panels as the players' screen does, once the players' stylesheet has its sizes
    const css = root.querySelector('link');
    if (R.fitPanels) { R.fitPanels(root); if (css) css.addEventListener('load', () => R.fitPanels(root), { once: true }); }
    // a ✕ on each person, when the panel's people line up with the state's (else the view is a step behind)
    const gs = panels();
    const drawn = root.querySelectorAll('.panel');
    if (drawn.length !== gs.length) return;
    gs.forEach((g, i) => {
      const notes = panelPeople(g.key);
      const tiles = drawn[i].querySelectorAll('.ppl .tile');
      if (tiles.length !== notes.length) return;
      tiles.forEach((t, j) => {
        const id = `unshow:${g.key}|${notes[j]}`;
        const b = document.createElement('button');
        b.type = 'button';
        b.className = `x${armedId === id ? ' arm' : ''}`;
        b.textContent = '✕';
        b.title = armedId === id ? 'Sure? click again' : 'Take off the players\' screen';
        b.dataset.unshow = notes[j];
        b.dataset.group = g.key;
        b.dataset.arm = id;
        t.appendChild(b);
      });
    });
    if (!root.__wired) {
      root.__wired = true;
      root.addEventListener('click', (ev) => {
        const b = ev.target.closest && ev.target.closest('button.x');
        if (b) unshow(b.dataset.arm, b.dataset.group, b.dataset.unshow);
      });
    }
  }
  async function loadView() {
    const ticket = ++G.viewTicket;
    let v;
    try { v = await getJson('/api/players/view'); } catch (e) { return; } // the last view stays; the GM stream says why
    if (ticket !== G.viewTicket) return;
    G.view = v;
    if (G.model && G.state) drawPreview();
    probe();
  }

  // ------------------------------------------------------------------ the find box (audit S3, P3, P4)
  // One box over the vault's people and places, at the top of the rail on both sheets: near matches (case and accents
  // never matter, a word's start finds it: "salt" is The Salt Inn), each hit labelled by kind. The arrows move through the
  // hits, Enter opens the one picked (the first, unless the arrows moved) in the drawer, a click on a hit does too, Esc
  // closes the list. Made once, like the preview's box, so a redraw never takes the words being typed.
  const KIND = { npc: 'person', creature: 'creature', pc: 'PC', location: 'place' };
  const findbox = document.createElement('div');
  findbox.className = 'findw';
  findbox.innerHTML = '<input id="find" type="search" placeholder="Find a person or place (/)" aria-label="Find a person or place" autocomplete="off" role="combobox" aria-expanded="false" aria-controls="findHits"><div class="findhits" id="findHits" role="listbox"></div><span class="warn findsay" id="findSay" role="status"></span>';
  const findInput = findbox.querySelector('#find');
  const findList = findbox.querySelector('#findHits');
  const findSay = findbox.querySelector('#findSay');
  const find = { hits: [], sel: 0 };
  function findables() {
    const out = [];
    const seen = new Set();
    for (const c of G.model.cast || []) {
      if (!c.note || seen.has(c.note)) continue;
      seen.add(c.note);
      out.push({ note: c.note, name: nameOf(c.note), aliases: c.aliases || [], gmAliases: c.gmAliases || [], kind: KIND[c.type] || 'person' });
    }
    for (const p of knownPlaces()) if (!seen.has(p.note)) { seen.add(p.note); out.push({ note: p.note, name: p.name, aliases: p.aliases, kind: 'place' }); }
    return out;
  }
  function drawFind() {
    findList.innerHTML = find.hits.map((h, i) => `<button type="button" role="option" id="findHit${i}" class="${i === find.sel ? 'sel' : ''}" aria-selected="${i === find.sel}" data-findhit="${i}"><span class="n">${esc(h.name)}</span> <span class="k">${esc(h.kind)}</span></button>`).join('');
    findInput.setAttribute('aria-expanded', String(find.hits.length > 0));
    if (find.hits.length) findInput.setAttribute('aria-activedescendant', `findHit${find.sel}`); else findInput.removeAttribute('aria-activedescendant');
  }
  function findType() {
    find.hits = G.model ? RS.castSearch(findables(), findInput.value, 8) : [];
    find.sel = 0;
    find.moved = false;
    drawFind();
  }
  function findClose() { find.hits = []; find.sel = 0; drawFind(); }
  function findOpen(i) {
    const h = find.hits[i];
    if (!h) return;
    findInput.value = '';
    findClose();
    openNote(h.note);
  }
  findInput.addEventListener('input', () => { findSay.textContent = ''; findType(); });
  findInput.addEventListener('keydown', (ev) => {
    if (ev.key === 'ArrowDown' || ev.key === 'ArrowUp') {
      if (!find.hits.length) { if (findInput.value.trim()) findType(); ev.preventDefault(); return; }
      const n = find.hits.length;
      find.sel = (find.sel + (ev.key === 'ArrowDown' ? 1 : n - 1)) % n;
      find.moved = true;
      drawFind();
      ev.preventDefault();
      return;
    }
    if (ev.key === 'Enter' && !ev.isComposing) {
      ev.preventDefault();
      ev.stopPropagation();
      if (!find.hits.length && findInput.value.trim()) findType();
      // nothing to open: said beside the box, as Move them says an empty Enter (fix round 1)
      if (!find.hits.length) { findSay.textContent = findInput.value.trim() ? 'Nothing matches' : ''; return; }
      // one rule with the Add box and Move them (PRENTICE review 7, FM.enterChoice): Enter alone opens a hit its words
      // truly name (a word start of the name, a whole alias, a near typo), never one by words inside an alias; an arrow
      // or a click picks any hit
      if (!find.moved) {
        const pick = FM ? FM.enterChoice(findables(), findInput.value, RS.castSearch) : null;
        const at = pick ? find.hits.findIndex((h) => h.note === pick.note) : -1;
        if (at < 0) { findSay.textContent = 'Pick one from the list (arrows, then Enter)'; return; }
        findOpen(at);
        return;
      }
      findOpen(find.sel);
      return;
    }
    if (ev.key === 'Escape' && find.hits.length) { findClose(); ev.preventDefault(); ev.stopPropagation(); }
  });
  findInput.addEventListener('focus', () => { if (findInput.value.trim() && !find.hits.length) findType(); });
  findList.addEventListener('click', (ev) => {
    const b = ev.target.closest && ev.target.closest('[data-findhit]');
    if (b) findOpen(Number(b.dataset.findhit));
  });
  // a press outside the box closes its list (the press goes on to do what it says)
  document.addEventListener('pointerdown', (ev) => { if (find.hits.length && !findbox.contains(ev.target)) findClose(); }, true);
  // Under the rail's heading; in one column (1000 wide and under, no rail) at the top of the sheet (fix round 2)
  // In a fight whose rail is folded and has no room to open beside the open pane, "/" puts the box atop the pane instead
  // (Task 12): opening the rail would fold the pane. It goes back under the rail's heading once the GM leaves it.
  let findInPane = false;
  function placeFind() {
    if (window.innerWidth <= NARROW) {
      const sheet = $('#sheet');
      if (sheet && sheet.firstChild !== findbox) sheet.insertBefore(findbox, sheet.firstChild);
      return;
    }
    if (findInPane && fightLayout() && !G.lay.pane) {
      const bar = $('#sheet > .rbar');
      if (bar && bar.nextSibling !== findbox) bar.after(findbox);
      if (bar) return;
    }
    findInPane = false;
    const head = $('#rail .rhd');
    if (head && head.nextSibling !== findbox) head.after(findbox);
  }
  window.addEventListener('resize', () => { if (G.model && G.state) placeFind(); });
  // checked once the redraw that may have moved the box has put the focus back
  findbox.addEventListener('focusout', () => {
    if (!findInPane) return;
    setTimeout(() => { if (findInPane && !findbox.contains(document.activeElement)) { findInPane = false; placeFind(); } }, 0);
  });
  // whether the rail opens in this fight without folding the open pane: the room applyLayout asks for
  const railFitsBesidePane = () => RAIL_W + G.om + GRIP_W + (opened.pane ? PANE_LEAST : RIGHT_MIN) <= appW();

  // ------------------------------------------------------------------ the drawer
  async function openNote(p) {
    let n;
    try { n = await getJson(`/api/note?path=${encodeURIComponent(p)}`); } catch (e) {
      showDrawer(`<div class="dh"><h2>${esc(stem(p))}</h2><button id="closeDrawer" type="button">Close ✕</button></div><p class="warn">That note could not be opened (${esc(e.message)}).</p>`);
      return;
    }
    G.drawerNote = n;
    showDrawer(`<div class="dh"><div><div class="ty">${esc(n.type)}${n.withheld ? ' · withheld from players' : ''}</div><h2>${esc(n.name)}</h2></div><span class="dbtns"><span id="dshow"></span><button type="button" id="dpin"></button><button id="closeDrawer" type="button">Close ✕</button></span></div>${n.portrait ? `<img class="big" src="${esc(picUrl(n.portrait))}" alt="">` : ''}<div class="body">${n.html || ''}</div>${connectionsHTML(n.connections)}`);
    drawerShow();
  }
  // A note's connections in the drawer (#915): the player site's tabs and groups (People: Knows, Allied with…), each
  // item a link that opens its note here; the GM's whole view, so a tie the site keeps back shows too
  const CX_OPEN_MAX = 20;
  function connectionsHTML(m) {
    if (!m || (!(m.tabs || []).length && !(m.mentions || []).length)) return '';
    const item = (it) => `<li>${it.outputPath ? link(it.outputPath, it.title) : esc(it.title)}${it.kind ? ` <span class="note">${esc(it.kind)}</span>` : ''}${it.tone ? ` <span class="chip cx-${esc(it.tone)}">${esc(it.tone)}</span>` : ''}${(it.lines || []).map((l) => `<span class="cx-line">${esc(l)}</span>`).join('')}${it.sessions ? ` <span class="note">${esc(it.sessions.count)} session${it.sessions.count === 1 ? '' : 's'}</span>` : ''}</li>`;
    // a tab opens by itself only while it is short: a PC's can hold a hundred (PRENTICE #915 review)
    const tabs = (m.tabs || []).map((t) => { const n = t.groups.reduce((k, g) => k + g.items.length, 0); return `<details class="cx-tab"${n <= CX_OPEN_MAX ? ' open' : ''}><summary>${esc(t.label)} (${n})</summary>${t.groups.map((g) => `<h4 class="lab">${esc(g.label)}</h4><ul class="cx-list">${g.items.map(item).join('')}</ul>`).join('')}</details>`; }).join('');
    const mentions = (m.mentions || []).length ? `<details class="cx-tab"><summary>Mentions (${m.mentions.reduce((n, g) => n + g.items.length, 0)})</summary>${m.mentions.map((g) => `<h4 class="lab">${esc(g.label)}</h4><ul class="cx-list">${g.items.map(item).join('')}</ul>`).join('')}</details>` : '';
    return `<section class="cx" id="dconn"><h3>Connections</h3>${tabs}${mentions}</section>`;
  }
  // The drawer's Show: a person to the focused group's panel; a place, or a map the player site would
  // publish, behind it. A GM map, a scene or anything else has none.
  function drawerShow() {
    // its pin (#925)
    const pinB = $('#dpin');
    if (pinB && G.drawerNote) {
      const on = (G.state.pins || []).includes(G.drawerNote.path);
      pinB.textContent = on ? 'Pinned ✓' : 'Pin';
      pinB.className = on ? 'on' : '';
      pinB.setAttribute('aria-pressed', String(on));
      pinB.title = on ? 'Pinned to the rail. Click: unpin' : 'Pin this note to the rail for tonight';
    }
    const slot = $('#dshow');
    const n = G.drawerNote;
    if (!slot || !n || !$('#drawer').classList.contains('open')) return;
    const group = focusedGroup();
    const p = n.path;
    let h = '';
    const isPlace = String(n.type || '').toLowerCase() === 'location';
    if (showableMaps().includes(p) || isPlace) {
      h = isPlace && placePanelKey(p) ? placeShowBtns(p) : backdropBtn(p, group, 'data-dshow');
      // any place in the vault, not only the Plan's: a part's buttons for it (Fight here)
      if (isPlace && (G.model.placeKeys || {})[p]) h += parts.map((x) => (x.placeButtons && x.placeButtons(p)) || '').join('');
    } else if (isCompanion(p)) {
      h = COMPANION_NOTE;
    } else if (showablePerson(p)) {
      // where they go, as People's Show (#913); on a panel already, the way off it too
      const on = group && panelOf(group).people.includes(p);
      h = `${personShowHTML(p, 'dr')}${on ? ` ${armBtn(`unshow:${group}|${p}`, 'Remove from panel', `data-unshow="${esc(p)}" data-group="${esc(group)}"`, `Take ${n.name} off the players' screen`)}` : ''}`;
    }
    slot.innerHTML = h;
  }
  function openWarnings() {
    const list = G.model.warnings || [];
    showDrawer(`<div class="dh"><h2>Prep notes</h2><button id="closeDrawer" type="button">Close ✕</button></div><p class="note">What the reader found missing. Nothing here stops the sheet.</p><ul>${list.map((w) => `<li>${w.note ? `${link(w.note)}: ` : ''}${esc(w.text)}</li>`).join('') || '<li>None.</li>'}</ul>`);
  }
  function showDrawer(html) {
    const dr = $('#drawer');
    dr.innerHTML = html;
    decorate(dr);
    dr.classList.add('open');
    dr.scrollTop = 0;
    dr.focus({ preventScroll: true });
  }
  const closeDrawer = () => { $('#drawer').classList.remove('open'); G.drawerNote = null; };
  // A press anywhere outside the drawer closes it (audit S8), and the press goes on to do what it says. A note's link
  // opens that note instead, and the prep notes' button its own list.
  document.addEventListener('pointerdown', (ev) => {
    if (ev.button !== 0 || !$('#drawer').classList.contains('open')) return;
    const t = ev.target;
    if (t && t.closest && t.closest('#drawer, a[data-note], #warnBtn, dialog')) return;
    closeDrawer();
  }, true);

  // ------------------------------------------------------------------ actions from the page
  const beatOfKey = (key) => D().beats.find((b) => b.key === key) || null;
  const titleOfKey = (key) => { const b = beatOfKey(key); return b ? b.title : ''; };

  // A jot says "Noted under <beat or place>" beside the box it came from for 3 s (`box`: 'hjot', the header's, or a
  // beat's key), and never scrolls the page (audit S4, fix round 1 ruling). With no beat in play it is the night's.
  function jot(beat, text, box) {
    const t = String(text || '').trim();
    if (!t) return;
    if (beat) G.ui.focus = beat;
    G.ui.noted = { box: box || 'hjot', at: Date.now(), under: beat ? titleOfKey(beat) || 'the night' : 'the night' };
    clearTimeout(jot.timer);
    jot.timer = setTimeout(clearNoted, 3000);
    act({ type: 'jot', beat: beat || null, text: t, title: beat ? titleOfKey(beat) : undefined });
    showNoted();
  }
  const notedNow = (box) => Boolean(G.ui.noted) && G.ui.noted.box === box && Date.now() - G.ui.noted.at < 3000;
  const notedText = (box) => (notedNow(box) ? `Noted under ${G.ui.noted.under}` : '');
  function showNoted() {
    const h = $('#hnoted');
    if (h) h.textContent = notedText('hjot');
    document.querySelectorAll('[data-noted]').forEach((e) => { e.textContent = notedText(e.dataset.noted); });
  }
  function clearNoted() { G.ui.noted = null; showNoted(); }
  // Typing in the header's Jot box scrolled the page about 44 px: `html`'s scroll-padding-top (gm.css, so Tab lands
  // below the sticky header) covers the header itself, and the browser scrolls to bring the caret out of that band. A
  // scroll-margin on the box does not cancel it (tried, Task 9 fix round 2), so the page is put back after each input,
  // unless the GM scrolled meanwhile (the wheel, a touch, a scroll key).
  (() => {
    const box = $('#hjot');
    if (!box) return;
    let y = null;
    box.addEventListener('beforeinput', () => { y = window.scrollY; });
    box.addEventListener('input', () => { if (y !== null && window.scrollY !== y) window.scrollTo(window.scrollX, y); y = null; });
    const drop = () => { y = null; };
    window.addEventListener('wheel', drop, { passive: true, capture: true });
    window.addEventListener('touchmove', drop, { passive: true, capture: true });
    box.addEventListener('keydown', (ev) => { if (/^(PageUp|PageDown|Home|End|ArrowUp|ArrowDown)$/.test(ev.key)) drop(); });
  })();

  function bring(beat, p) {
    const b = beatOfKey(beat);
    if (!b || !p) return;
    G.ui.hits[beat] = [];
    const box = document.querySelector(`input[data-bring="${CSS.escape(beat)}"]`);
    if (box) box.value = '';
    if ((b.who || []).some((w) => w.note === p)) { update(); return; }
    act({ type: 'bring', beat, note: p, name: nameOf(p), title: b.title });
  }

  // Taking something off: the first click arms, a second within 3 s does it.
  function armed(id, then) {
    const r = RS.armClick(G.ui.armed, id, Date.now());
    G.ui.armed = r.armed;
    if (r.fire) { then(); return; }
    update();
    setTimeout(() => { if (G.ui.armed && G.ui.armed.id === id && Date.now() - G.ui.armed.at > 3000) { G.ui.armed = null; update(); } }, 3100);
  }

  function unshow(id, group, note) {
    armed(id, () => act({ type: 'show', group, note, on: false }));
  }
  function openPlayers() { window.open('/players', 'run-sheet-players'); }

  // A jump (the rail, End of night). In a fight it goes in the right pane: to the fight's beat, the whole beat;
  // to anything the cut does not hold, the whole sheet; a folded pane opens. One column (a narrow window): the
  // page scrolls to it instead.
  function goTo(id) {
    if (G.pane) {
      const sheet = $('#sheet');
      const here = document.getElementById(id);
      if (!here || !sheet.contains(here)) G.ui.pane = id === `beat:${G.pane.beat}` ? 'beat' : 'whole';
      openPane();
      update();
      const el = document.getElementById(id);
      reveal(el);
      if (el && sheet.contains(el) && fightLayout()) {
        const bar = sheet.querySelector('.rbar');
        sheet.scrollTop += el.getBoundingClientRect().top - sheet.getBoundingClientRect().top - (bar ? bar.offsetHeight : 0) - 8;
      } else if (el) el.scrollIntoView({ block: 'start' });
      probe();
      return;
    }
    const el = document.getElementById(id);
    if (!el) return;
    reveal(el);
    el.scrollIntoView({ block: 'start' });
  }

  // ------------------------------------------------------------------ one section at a time (#918)
  // The vault's setting (vault.run_sheet.one_section, on unless set off): the middle holds only the section picked in the
  // rail, and the rail marks it. Whatever jumps to, focuses or scrolls to a thing in a section not shown (a rail link, End
  // of night, Move them, a new beat, the fight's End) shows that section first (`reveal`). The section shown is kept per
  // session in this browser (`mem` 'section'); one never kept, or no longer on the sheet, is the first. The hiding is
  // gm.css's, and only beside the rail: one column (1000 wide and under) has no rail to pick from, so it stays the long
  // scroll. Elements above the sections (the fight's cut or strip, the title box, a note the Plan changed) always show.
  const oneSection = () => Boolean(G.model && G.model.oneSection);
  const SECTION = '#sheet > section.s[id]';
  const sectionsNow = () => Array.from(document.querySelectorAll(SECTION));
  function wantedSection() {
    const u = G.ui.section;
    return u && u.stateId === G.stateId ? u.id : mem.get('section');
  }
  function keepSection(id) {
    G.ui.section = { stateId: G.stateId, id };
    mem.set('section', id);
  }
  // The section shown, or null (the setting off, or a sheet with no sections: the fight's cut or beat).
  function shownSection() {
    if (!oneSection()) return null;
    const list = sectionsNow();
    const want = wantedSection();
    return list.find((x) => x.id === want) || list[0] || null;
  }
  function applyOneSection() {
    const sheet = $('#sheet');
    if (!sheet) return;
    const cur = shownSection();
    sheet.classList.toggle('onesec', oneSection());
    for (const x of sectionsNow()) x.classList.toggle('cur', x === cur);
    document.querySelectorAll('#rail a[data-go]').forEach((a) => {
      const here = Boolean(cur) && a.dataset.go === cur.id;
      a.classList.toggle('cur', here);
      if (here) a.setAttribute('aria-current', 'true'); else a.removeAttribute('aria-current');
    });
  }
  // An element in a section not shown: that section is shown, and kept. True when it changed.
  function reveal(el) {
    if (!el || !oneSection() || !el.closest) return false;
    const x = el.closest(SECTION);
    if (!x || x.classList.contains('cur')) return false;
    keepSection(x.id);
    applyOneSection();
    probe();
    return true;
  }
  // The section the GM is reading in the long scroll: the first whose bottom is below the sticky header.
  // The one holding the box being typed in comes first, so turning the setting on (here or from another window) never
  // hides it; else the one across a line a third of the way down the window, so a sliver of the section above, left
  // under the header, does not win (#918 review, both reviewers).
  function sectionInView() {
    const list = sectionsNow();
    const a = document.activeElement;
    const typing = a && a !== document.body && a.closest && a.closest(SECTION);
    if (typing && list.includes(typing)) return typing;
    const top = ($('#top') || { offsetHeight: 0 }).offsetHeight;
    const line = top + (window.innerHeight - top) / 3;
    return list.find((x) => { const r = x.getBoundingClientRect(); return r.top <= line && r.bottom > line; })
      || list.find((x) => x.getBoundingClientRect().bottom > top + 8) || null;
  }
  // The setting turned (here, or the vault's answer for another window): the GM stays on what he was reading. On, the
  // section in view is the one shown; off, the long scroll comes back at the section that was shown.
  function oneSectionTurned(on) {
    const from = on ? sectionInView() : shownSection();
    if (on && from) keepSection(from.id);
    G.model.oneSection = on;
    // update(), not render(): a jot or a box being typed in keeps its words, focus and caret
    update();
    // one column (no rail): the sheet was the long scroll all along, so the GM stays where he is (#918 review, Codex)
    const at = from && window.innerWidth > NARROW && document.getElementById(from.id);
    const top = at ? at.getBoundingClientRect().top : 0;
    if (at && (top < ($('#top') || { offsetHeight: 0 }).offsetHeight || top >= window.innerHeight)) at.scrollIntoView({ block: 'start' });
    probe();
  }
  async function setOneSection(on) {
    let why = null;
    let out = null;
    try {
      const res = await fetch('/api/settings/one-section', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ on }) });
      try { out = await res.json(); } catch (e) { /* not JSON */ }
      if (!res.ok) why = (out && out.error) || `the server answered ${res.status}`;
    } catch (e) { why = `the server did not answer (${e.message})`; }
    if (why || !out || typeof out.on !== 'boolean') {
      note(`One section at a time could not be saved to the vault: ${why || 'no answer'}.`, { kind: 'bad', id: `onesec:${why}` });
      update(); // the box goes back to what the vault holds
      return;
    }
    if (out.note) note(String(out.note), { id: `onesec:${out.note}` });
    if (out.on !== oneSection()) oneSectionTurned(out.on); else update();
  }
  const oneSectionBox = () => `<label class="onesec" title="The vault's setting (vault.run_sheet.one_section): every window shows it"><input type="checkbox" id="oneSec"${oneSection() ? ' checked' : ''}> One section at a time</label>`;

  // ------------------------------------------------------------------ the fight's layout (plan 6a Task 10)
  // In a fight the page is four columns: the rail | the order and the acting panel | the grip | the right pane.
  // The GM's choices are kept in this browser (`localStorage['rs:layout']`): the rail folded out of a fight and in
  // one (two flags: out of a fight the rail holds the PCs' faces and the Off-screen buttons), the pane folded, its
  // width, the preview open. A page that can keep nothing still works. When the columns cannot fit at their
  // least, the page folds for that window size by itself, the rail first, then the pane (`L.auto`, never kept);
  // a GM click that opens an auto-folded column holds until the next resize (ruling R5).
  const LKEY = 'rs:layout';
  const RAIL_W = 220;
  const RAIL_FOLDED = 28;
  const GRIP_W = 12;
  const RIGHT_MIN = 320;
  const RIGHT_DEF = 600;
  const PANE_LEAST = 260; // a pane the GM opened where 320 px will not fit gets what is left, down to this
  const PANE_FOLDED = 40;
  const ORDER_FLOOR = 560;
  const ORDER_CAP = 860; // the order's width once the acting panel sits beside it
  // The acting panel's working width: it goes beside the order once the middle holds the order's least width and
  // this (review F10; final review P4.6, which replaced a fixed 1,200 px), and keeps at least this beside it.
  const ACT_W = 420;
  const PV_BESIDE = 0.36; // the preview's share of the middle when the pane is folded, at least 300 px, less if the order needs it
  const PV_BESIDE_MIN = 300;
  const GRIP_TRAVEL = 120; // the grip hides with less travel than this
  const NARROW = 1000; // at this width and under, one column (gm.css)
  // Out of a fight the players' column folds and drags the same way (audit S2): `sideFolded` is the GM's fold, null
  // until the GM sets one (then the page folds it itself where the sheet would be short), and `sw` its width.
  const SIDE_MIN = 300;
  const SHEET_FLOOR = 560; // the sheet's least beside the players' column, out of a fight
  const sideDefault = () => (window.innerWidth >= 1800 ? 560 : 400);
  const L = (() => {
    const out = { railFolded: false, railFoldedFight: false, folded: false, rw: null, pv: false, sideFolded: null, sw: null, acth: null };
    try {
      const v = JSON.parse(window.localStorage.getItem(LKEY));
      if (v && typeof v === 'object') {
        for (const k of ['railFolded', 'railFoldedFight', 'folded', 'pv', 'sideFolded']) if (typeof v[k] === 'boolean') out[k] = v[k];
        for (const k of ['rw', 'sw', 'acth']) if (typeof v[k] === 'number' && Number.isFinite(v[k])) out[k] = v[k];
      }
    } catch (e) { /* nothing kept, or no storage */ }
    out.auto = { rail: false, pane: false, side: false };
    return out;
  })();
  // `opened`: in a fight, a column the GM opened, or one that was open when he opened the other (and `paneW`, the width
  // that pane got where 320 px did not fit; `last`, the one opened last); `held`: the folds the page made, which last
  // until the next window resize, whatever the GM does with the other column (ruling R5, fix round 1). Opening a column
  // by hand lets its own fold go, and never folds the other (#897 g): where it cannot fit beside the order, it opens
  // over the order's side (`G.lay.over`), and its own Fold closes it.
  const opened = { rail: false, pane: false, paneW: null, last: null };
  const held = { rail: false, pane: false };
  const forget = () => { opened.rail = false; opened.pane = false; opened.paneW = null; opened.last = null; held.rail = false; held.pane = false; };
  function saveLayout() {
    try { window.localStorage.setItem(LKEY, JSON.stringify({ railFolded: L.railFolded, railFoldedFight: L.railFoldedFight, folded: L.folded, rw: L.rw, pv: L.pv, sideFolded: L.sideFolded, sw: L.sw, acth: L.acth })); } catch (e) { /* not kept */ }
  }
  G.lay = { rail: false, pane: false, over: { rail: false, pane: false } };
  G.om = ORDER_FLOOR;
  const fightLayout = () => Boolean(G.pane) && window.innerWidth > NARROW;
  // The order's least width: its widest row with every item as tight as it goes (a chip at its 2.4 rem, the name
  // whole up to 14 rem), plus the order box's padding, the scroll box's gutter and the column's border. Never under 560.
  function orderMin(d) {
    const ol = document.querySelector('#side ol.to');
    const fo = ol && ol.closest('.fo');
    if (!ol || !fo) return ORDER_FLOOR;
    ol.classList.add('measure');
    // the rows a part measures with as well (gm-fight.js measureRows: a row with every figure), taken out again below
    const extra = [];
    for (const part of parts) {
      for (const html of (part.measureRows && part.measureRows(d)) || []) {
        const t = document.createElement('template');
        t.innerHTML = String(html).trim();
        const li = t.content.firstElementChild;
        if (li) { li.setAttribute('aria-hidden', 'true'); ol.appendChild(li); extra.push(li); }
      }
    }
    let row = 0;
    // a row's second line (statuses that do not fit, a box's words) is never measured: it wraps
    // a name longer than its 6 rem least keeps its whole width (up to 14 rem) as its least, so a font wider than a
    // Mac's never cuts it: the row's other items shrink first
    // (a part may set its own: CoC's 11 rem, Task 38 fix round)
    const rem = parts.map((part) => part.nameCap && part.nameCap(d)).find((x) => typeof x === 'number' && x > 0) || 14;
    const cap = rem * parseFloat(getComputedStyle(document.documentElement).fontSize || '16');
    for (const nm of ol.querySelectorAll(':scope > li > .nm')) {
      nm.style.minWidth = '';
      if (nm.scrollWidth > nm.clientWidth + 1) nm.style.minWidth = `${Math.ceil(Math.min(nm.scrollWidth, cap))}px`;
    }
    for (const li of ol.children) if (li.dataset.row2 === undefined) row = Math.max(row, li.scrollWidth + li.offsetWidth - li.clientWidth);
    for (const li of extra) li.remove();
    ol.classList.remove('measure');
    const side = $('#side');
    const round = fo.offsetWidth - ol.clientWidth + (side.offsetWidth - side.clientWidth);
    return Math.max(ORDER_FLOOR, Math.ceil(row + round));
  }
  const railW = () => (G.lay.over.rail ? 0 : G.lay.rail ? RAIL_FOLDED : RAIL_W);
  const appW = () => ($('#app') || {}).clientWidth || window.innerWidth;
  // The room the right pane has: from its 320 px least to what leaves the order its least.
  function rightRoom() {
    const max = Math.max(PANE_LEAST, appW() - railW() - GRIP_W - G.om);
    return { min: Math.min(RIGHT_MIN, max), max };
  }
  // The right pane's width: the GM's (or the default, room to drag both ways), kept inside the room.
  function rightWidth(want) {
    const room = rightRoom();
    const def = Math.max(room.min, Math.min(RIGHT_DEF, room.max - 80));
    const w = want != null ? want : L.rw != null ? L.rw : def;
    return Math.round(Math.max(room.min, Math.min(room.max, w)));
  }
  // Out of a fight: the players' column's room (from 300 px to what leaves the sheet 560) and its width.
  function sideRoom() {
    const max = Math.max(SIDE_MIN, appW() - railW() - GRIP_W - SHEET_FLOOR);
    return { min: SIDE_MIN, max };
  }
  function sideWidth(want) {
    const room = sideRoom();
    const w = want != null ? want : L.sw != null ? L.sw : sideDefault();
    return Math.round(Math.max(room.min, Math.min(room.max, w)));
  }
  const sideLayout = () => !G.pane && window.innerWidth > NARROW;
  // The folds, the widths and where the preview sits, from the GM's choices and the room there is.
  function applyLayout() {
    const app = $('#app');
    if (!app || !G.state) return;
    // the order / panel split the GM dragged (Session 17): the panel's height, kept
    app.classList.toggle('actset', L.acth != null);
    if (L.acth != null) app.style.setProperty('--acth', `${L.acth}px`); else app.style.removeProperty('--acth');
    const fight = fightLayout();
    const narrow = window.innerWidth <= NARROW;
    let rail = !narrow && (G.pane ? L.railFoldedFight : L.railFolded);
    let pane = fight && L.folded;
    L.auto = { rail: false, pane: false, side: false };
    const over = { rail: false, pane: false };
    if (!fight) { held.rail = false; held.pane = false; opened.rail = false; opened.pane = false; opened.last = null; }
    if (fight) {
      const w = appW();
      if (held.rail && !rail && !opened.rail) { rail = true; L.auto.rail = true; }
      if (held.pane && !pane && !opened.pane) { pane = true; L.auto.pane = true; }
      const need = () => (over.rail ? 0 : rail ? RAIL_FOLDED : RAIL_W) + G.om
        + (over.pane ? 0 : pane ? PANE_FOLDED : GRIP_W + (opened.pane ? PANE_LEAST : RIGHT_MIN));
      if (need() > w && !rail && !opened.rail) { rail = true; L.auto.rail = true; }
      if (need() > w && !pane && !opened.pane) { pane = true; L.auto.pane = true; }
      // a column the GM opened, where the order would still be short, opens over the order (#897 g): no row is ever
      // clipped, and the other column stays as it is. The one opened last goes over first.
      for (const c of opened.last === 'rail' ? ['rail', 'pane'] : ['pane', 'rail']) {
        if (need() > w && !(c === 'rail' ? rail : pane)) over[c] = true;
      }
      held.rail = held.rail || L.auto.rail;
      held.pane = held.pane || L.auto.pane;
    }
    G.lay = { rail, pane, over };
    // a strip the page folded says why, and what opening it does (#897 g)
    const strip = $('#railOpen');
    if (strip) strip.title = fight && L.auto.rail ? 'Open the run list. No room beside the fight at this width: it opens over the order, and Fold closes it' : 'Open the run list';
    const pstrip = $('#paneOpen');
    if (pstrip) pstrip.title = fight && L.auto.pane ? 'Open the fight\'s beat. No room beside the order at this width: it opens over the order, and Fold closes it' : 'Open the fight\'s beat';
    app.classList.toggle('railf', rail);
    app.classList.toggle('panef', pane);
    app.classList.toggle('railover', over.rail);
    app.classList.toggle('paneover', over.pane);
    const grip = $('#grip');
    let pvAt = null;
    let pvRow = false;
    if (fight) {
      const room = rightRoom();
      const showGrip = !pane && !over.pane && room.max - room.min >= GRIP_TRAVEL;
      let rw = pane ? PANE_FOLDED : over.pane ? 0 : rightWidth();
      // over the order: the GM's width (or the usual), leaving a strip of the order to the left of it
      // never over the rail, open beside the order or over it too (PRENTICE review 6): its Fold stays in reach
      app.style.setProperty('--overw', `${Math.round(Math.max(PANE_LEAST, Math.min(L.rw != null ? L.rw : RIGHT_DEF, appW() - (over.rail ? RAIL_W : railW()) - 160)))}px`);
      // a pane the GM opened where 320 px will not fit keeps the width it got until a resize (narrower only if the
      // order needs it: no row is ever clipped)
      if (!pane && !over.pane && opened.pane && room.max < RIGHT_MIN) {
        if (opened.paneW == null) opened.paneW = rw;
        rw = Math.min(opened.paneW, room.max);
      }
      const gw = showGrip ? GRIP_W : 0;
      const mid = appW() - railW() - gw - rw;
      const side = $('#side');
      const border = side.offsetWidth - side.clientWidth;
      let pvw = 0;
      if (pane && L.pv) {
        // its share of the middle, narrowed (to 300 px at least) to leave the order its room beside it
        pvw = Math.round(Math.max(PV_BESIDE_MIN, Math.min(mid * PV_BESIDE, mid - G.om)));
        pvRow = mid - pvw >= G.om; // else the preview goes above the order, which keeps its room
      }
      const fv = mid - border - (pvRow ? pvw : 0);
      const ordMin = G.om - border;
      const beside = fv >= ordMin + ACT_W;
      app.classList.toggle('nogrip', !showGrip);
      app.classList.toggle('beside', beside);
      app.classList.toggle('pvrow', pvRow);
      app.style.setProperty('--rw', `${rw}px`);
      app.style.setProperty('--gripw', `${gw}px`);
      app.style.setProperty('--ordw', `${beside ? Math.max(ordMin, Math.min(ORDER_CAP, fv - ACT_W)) : fv}px`);
      app.style.setProperty('--pvw', `${pvw}px`);
      if (grip) grip.title = `Drag to resize: the pane ${room.min}-${room.max} px at this width · double-click to reset`;
      if (L.pv) {
        if (!pane) pvAt = $('#sheet');
        else {
          let col = side.querySelector('.pvcol');
          if (!col) { col = document.createElement('div'); col.className = 'pvcol'; }
          if (pvRow) side.appendChild(col); else side.insertBefore(col, side.firstChild);
          pvAt = col;
        }
      }
    } else {
      for (const c of ['nogrip', 'beside', 'pvrow']) app.classList.remove(c);
      // one column in a fight: the preview tops the pane, as on a wide window
      pvAt = G.pane ? (L.pv ? $('#sheet') : null) : $('#side');
    }
    // Out of a fight the players' column, as the fight's pane: folded by the GM, else by the page where its usual width
    // would leave the sheet under its least (1100 wide with the rail open); a grip to drag it while there is room to.
    let sideF = false;
    if (sideLayout()) {
      if (L.sideFolded === true) sideF = true;
      else if (L.sideFolded == null && appW() - railW() - GRIP_W - sideDefault() < SHEET_FLOOR) { sideF = true; L.auto.side = true; }
      const room = sideRoom();
      const showGrip = !sideF && room.max - room.min >= GRIP_TRAVEL;
      app.classList.toggle('nogrip', !showGrip);
      app.style.setProperty('--gripw', `${showGrip ? GRIP_W : 0}px`);
      app.style.setProperty('--sidew', `${sideF ? PANE_FOLDED : sideWidth()}px`);
      if (grip) {
        grip.title = `Drag to resize: the players' column ${room.min}-${room.max} px at this width · double-click to reset`;
        grip.setAttribute('aria-label', 'Drag to resize the players\' column; double-click to reset');
      }
    } else if (grip && fight) grip.setAttribute('aria-label', 'Drag to resize the fight and its beat; double-click to reset');
    app.classList.toggle('sidef', sideF);
    if (pvAt) {
      const bar = pvAt.id === 'sheet' ? pvAt.querySelector('.rbar') : null;
      // the open preview stays under the pane's bar while the pane scrolls, Hide with it (fix round 1, M4)
      if (bar) pvAt.style.setProperty('--rbarh', `${bar.offsetHeight}px`);
      const before = bar ? bar.nextSibling : pvAt.firstChild;
      if (pvbox.parentElement !== pvAt || (bar && bar.nextSibling !== pvbox) || (!bar && pvAt.firstChild !== pvbox)) pvAt.insertBefore(pvbox, before);
    } else if (pvbox.parentElement) pvbox.remove();
    pvbox.classList.toggle('open', L.pv);
    const tg = pvbox.querySelector('#pvToggle');
    tg.textContent = L.pv ? 'Hide ▾' : 'Show ▸';
    tg.setAttribute('aria-expanded', String(L.pv));
    tg.title = L.pv ? 'Fold the preview away' : 'Show the preview of the players\' screen';
    drawPreview();
    for (const part of parts) if (part.afterLayout) part.afterLayout();
    probe();
  }
  // The pane brought to its top (Fight, Resume, Back to the fight's beat, Players' screen ▸: review F3).
  // True when the pane is its own column, so there was a pane to scroll.
  function paneTop() {
    if (!fightLayout()) return false;
    $('#sheet').scrollTop = 0;
    if (window.scrollY) window.scrollTo(0, 0);
    return true;
  }
  function openPane() {
    if (!G.lay.pane) return;
    if (L.folded) { L.folded = false; saveLayout(); }
    // opened by hand in a fight: its fold goes, and the rail stays as it is (#897 g: it never folds the other)
    if (fightLayout()) {
      if (!G.lay.rail) opened.rail = true;
      opened.pane = true; opened.paneW = null; opened.last = 'pane'; held.pane = false;
    }
  }
  function foldClick(id) {
    const fightNow = Boolean(G.pane);
    if (id === 'railFold') {
      if (fightNow) L.railFoldedFight = true; else L.railFolded = true;
      opened.rail = false;
    } else if (id === 'railOpen') {
      if (fightNow) L.railFoldedFight = false; else L.railFolded = false;
      // opened by hand in a fight: its fold goes, and the pane stays as it is (#897 g: it never folds the other)
      if (fightLayout()) {
        if (!G.lay.pane) opened.pane = true;
        opened.rail = true; opened.last = 'rail'; held.rail = false;
      }
    } else if (id === 'paneFold') { L.folded = true; opened.pane = false; } else if (id === 'paneOpen') openPane();
    // the players' column out of a fight: the GM's fold either way is kept, and wins over the page's own (audit S2)
    else if (id === 'sideFold') L.sideFolded = true;
    else if (id === 'sideOpen') L.sideFolded = false;
    saveLayout();
    update();
  }
  function layoutProbe() {
    const box = (el) => (el ? el.getBoundingClientRect() : null);
    const r = (v) => (v == null ? null : Math.round(v));
    const g = box($('#grip'));
    const gripShown = Boolean(g) && g.width > 0 && getComputedStyle($('#grip')).visibility !== 'hidden';
    const pv = L.pv && pvbox.isConnected ? box(pvbox) : null;
    const room = fightLayout() ? rightRoom() : null;
    return {
      grip: { left: r(g && g.left), width: r(g && g.width), shown: gripShown },
      railW: r(box($('#rail')).width), sheetW: r(box($('#sheet')).width), sideW: r(box($('#side')).width),
      folded: G.lay.pane, railFolded: G.lay.rail, over: { ...G.lay.over }, sideFolded: $('#app').classList.contains('sidef'), auto: { ...L.auto },
      saved: { railFolded: L.railFolded, railFoldedFight: L.railFoldedFight, folded: L.folded, rw: L.rw, pv: L.pv, sideFolded: L.sideFolded, sw: L.sw },
      pvOpen: Boolean(pv), pvTop: r(pv && pv.top), pvBottom: r(pv && pv.bottom), pvIn: pv ? (pvbox.parentElement.id || pvbox.parentElement.className) : null,
      paneTop: r($('#sheet').scrollTop), paneBox: (() => { const b = box($('#sheet')); return { top: r(b.top), bottom: r(b.bottom), left: r(b.left), right: r(b.right) }; })(),
      orderMin: G.om, gripMoves: G.gripMoves || 0, room, beside: $('#app').classList.contains('beside'), scrollY: r(window.scrollY),
    };
  }
  // The grip: drag to resize, double-click to reset; it listens on the document (pointer and mouse both), so a
  // drag never depends on pointer capture or on the pointer staying over a 12 px strip.
  (() => {
    const grip = $('#grip');
    if (!grip) return;
    let on = false;
    let startX = 0;
    let startW = 0;
    let via = null; // 'pointer' or 'mouse': a pointer drag ignores the mouse events the browser also sends
    // the fight's right pane, or out of a fight the players' column (audit S2): both sit right of the grip
    let side = false;
    const begin = (x) => { on = true; side = sideLayout(); startX = x; startW = side ? sideWidth() : rightWidth(); grip.classList.add('drag'); document.body.classList.add('dragging'); };
    const move = (x) => {
      if (!on) return;
      G.gripMoves = (G.gripMoves || 0) + 1;
      let w;
      let room;
      if (side) { L.sw = w = sideWidth(startW + (startX - x)); room = sideRoom(); } else { L.rw = w = rightWidth(startW + (startX - x)); room = rightRoom(); }
      applyLayout();
      grip.classList.toggle('limit', w <= room.min || w >= room.max);
    };
    const stop = () => { if (!on) return; on = false; via = null; grip.classList.remove('drag', 'limit'); document.body.classList.remove('dragging'); saveLayout(); probe(); };
    grip.addEventListener('pointerdown', (ev) => { if (ev.button !== 0) return; ev.preventDefault(); via = 'pointer'; begin(ev.clientX); });
    grip.addEventListener('mousedown', (ev) => { if (ev.button !== 0 || on) return; ev.preventDefault(); via = 'mouse'; begin(ev.clientX); });
    document.addEventListener('pointermove', (ev) => { if (via === 'pointer') move(ev.clientX); });
    document.addEventListener('mousemove', (ev) => { if (via === 'mouse') move(ev.clientX); });
    document.addEventListener('pointerup', () => { if (via === 'pointer') stop(); });
    document.addEventListener('mouseup', () => { if (via === 'mouse') stop(); });
    document.addEventListener('pointercancel', stop);
    window.addEventListener('blur', stop);
    grip.addEventListener('dblclick', () => { if (sideLayout()) L.sw = null; else L.rw = null; saveLayout(); applyLayout(); });
  })();
  window.addEventListener('resize', () => {
    forget();
    if (G.model && G.state) applyLayout();
  });
  if (PROBE) {
    let queued = false;
    document.addEventListener('scroll', () => { if (queued) return; queued = true; requestAnimationFrame(() => { queued = false; probe(); }); }, true);
  }

  // ------------------------------------------------------------------ side colours (plan 6a Task 9)
  // The colours are a vault setting: the model carries them, `POST /api/settings/side-colours` writes them, and
  // the server tells every GM window (`side-colours`). When a save fails the page paints the choice anyway and
  // keeps it in this browser with a quiet note; `sideKept` holds that choice. Its key names the vault's campaign
  // and the session's state (`rs:sideColours:<campaign>:<stateId>`, final review O10): the run sheet's one port
  // serves every vault, and one vault's kept colours must never paint another's.
  const SIDEKEY = 'rs:sideColours';
  let keptKey = null;
  const sideKeyNow = () => (G.model && G.stateId ? `${SIDEKEY}:${G.model.campaign || ''}:${G.stateId}` : null);
  const HEX6 = /^#[0-9a-f]{6}$/i;
  const SIDE_WORDS = { pc: 'Party', ally: 'Ally', foe: 'Foe', neutral: 'Neutral' };
  function readChoice(raw) {
    if (!raw || typeof raw !== 'object' || !(raw.preset === 'own' || SIDE_PRESETS[raw.preset])) return null;
    const own = {};
    for (const n of SIDE_NAMES) if (raw.own && HEX6.test(String(raw.own[n]))) own[n] = String(raw.own[n]).toLowerCase();
    return { preset: raw.preset, own };
  }
  // `sideTrying` is a choice being saved (painted at once); `sideKept` is one the vault could not take:
  // { choice, base, why }, `base` being the model's colours when the save failed. It is kept in this browser, and
  // it holds only while the vault still says what it said then: a vault that changed since wins.
  let sideTrying = null;
  let sideKept = null;
  let saveSeq = 0;
  const baseOf = (colours) => JSON.stringify(colours || null);
  // The choice kept for this vault and session, read once their key is known (and again when it changes): it holds
  // only while the vault still says what it said when the save failed.
  function loadKept() {
    const key = sideKeyNow();
    if (key === keptKey) return;
    keptKey = key;
    sideKept = null;
    if (!key) return;
    try {
      const k = JSON.parse(localStorage.getItem(key));
      const choice = k && readChoice(k.choice);
      if (choice && typeof k.base === 'string') sideKept = { choice, base: k.base, why: String(k.why || 'the vault could not be reached') };
    } catch (e) { /* no storage, or nothing kept */ }
    if (sideKept && sideKept.base !== baseOf(G.model.sideColours)) dropKept();
  }
  function dropKept() {
    sideKept = null;
    try { if (keptKey) localStorage.removeItem(keptKey); } catch (e) { /* no storage */ }
  }
  // the kept choice counts only once a model has arrived to compare with
  const sideChoice = () => sideTrying || (sideKept && G.model ? sideKept.choice : null) || readChoice(G.model && G.model.sideColours) || { preset: 'pens', own: {} };
  const darkNow = () => document.documentElement.dataset.theme === 'dark' || (document.documentElement.dataset.theme !== 'light' && Boolean(window.matchMedia) && matchMedia('(prefers-color-scheme: dark)').matches);
  const swatchHTML = (choice) => `<span class="sws" aria-hidden="true">${swatches(choice, darkNow() ? 'dark' : 'light').map((c) => `<i style="background:${c}"></i>`).join('')}</span>`;
  function menuHTML() {
    const opt = (value, label, choice) => `<label class="copt"><input type="radio" name="scp" value="${value}"> ${swatchHTML(choice)} <span>${label}</span></label>`;
    const own = sideChoice();
    return `${opt('pens', 'Pens', { preset: 'pens' })}${opt('colour_blind', 'Colour-blind safe', { preset: 'colour_blind' })}${opt('own', 'My own', { preset: 'own', own: own.own })}`
      + `<div class="cown">${SIDE_NAMES.map((n) => `<label>${SIDE_WORDS[n]} <input type="color" data-scown="${n}" aria-label="${SIDE_WORDS[n]} colour"></label>`).join('')}</div>`
      + '<p class="muted cnote">My own is one set of colours, used in light and dark.</p>';
  }
  function applySides() {
    const choice = sideChoice();
    let el = document.getElementById('sideVars');
    if (!el) { el = document.createElement('style'); el.id = 'sideVars'; document.head.appendChild(el); }
    el.textContent = sideCss(choice);
    const btn = document.getElementById('coloursBtn');
    if (btn) {
      const kept = Boolean(sideKept && G.model && !sideTrying);
      const title = kept ? `Showing your choice, not the vault's (not saved: ${sideKept.why})` : 'The colours of the sides in a fight';
      btn.innerHTML = `Colours${kept ? ' <span class="keptmark" aria-hidden="true">●</span>' : ''}`;
      btn.title = title;
      if (kept) btn.setAttribute('aria-label', `Colours. ${title}`); else btn.removeAttribute('aria-label');
    }
    const menu = document.getElementById('coloursMenu');
    if (!menu) return;
    if (!menu.dataset.built) { menu.innerHTML = menuHTML(); menu.dataset.built = '1'; }
    const own = swatches({ preset: 'own', own: choice.own }, 'light');
    menu.querySelectorAll('input[name="scp"]').forEach((r) => { r.checked = r.value === choice.preset; });
    menu.querySelectorAll('input[data-scown]').forEach((p) => { p.value = own[SIDE_NAMES.indexOf(p.dataset.scown)]; });
    menu.querySelectorAll('.copt').forEach((l) => {
      const v = l.querySelector('input').value;
      l.querySelector('.sws').outerHTML = swatchHTML(v === 'own' ? { preset: 'own', own: choice.own } : { preset: v });
    });
  }
  // Each save has a number: only the latest one's answer repaints or settles the kept choice (two quick changes
  // can answer out of order).
  async function saveSides(choice) {
    const mine = ++saveSeq;
    sideTrying = choice; // painted at once, kept only if the vault cannot take it
    applySides();
    let why = null;
    try {
      const res = await fetch('/api/settings/side-colours', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ preset: choice.preset, own: choice.own }) });
      let body = null;
      try { body = await res.json(); } catch (e) { /* not JSON */ }
      if (res.ok) {
        if (mine !== saveSeq) return;
        const got = readChoice(body && body.sideColours);
        if (got && G.model) G.model.sideColours = got;
        sideTrying = null;
        dropKept();
        applySides();
        if (body && body.note) note(String(body.note), { id: `sc:${body.note}` });
        return;
      }
      why = (body && body.error) || `the server answered ${res.status}`;
    } catch (e) { why = `the server did not answer (${e.message})`; }
    if (mine !== saveSeq) return;
    sideTrying = null;
    loadKept();
    sideKept = { choice, base: baseOf(G.model && G.model.sideColours), why };
    try { if (keptKey) localStorage.setItem(keptKey, JSON.stringify(sideKept)); } catch (e) { /* no storage */ }
    applySides();
    note(`The colours could not be saved to the vault: ${why}. They stay as you chose on this browser.`, { kind: 'bad', id: `sc:${why}` });
  }
  // the machine's light or dark scheme can flip while the page is open: redraw the swatches
  if (window.matchMedia) {
    const mq = matchMedia('(prefers-color-scheme: dark)');
    if (mq.addEventListener) mq.addEventListener('change', () => applySides());
  }
  const menuEl = () => document.getElementById('coloursMenu');
  function menuOpen(on) {
    const m = menuEl(); const b = document.getElementById('coloursBtn');
    if (!m || !b) return;
    m.hidden = !on;
    b.setAttribute('aria-expanded', String(on));
  }
  const menuIsOpen = () => { const m = menuEl(); return Boolean(m) && !m.hidden; };
  // Any press outside the menu closes it, and the press goes on to do what it says (no preventDefault here).
  document.addEventListener('mousedown', (ev) => {
    if (menuIsOpen() && !ev.target.closest('#coloursMenu, #coloursBtn')) menuOpen(false);
  }, true);
  document.addEventListener('change', (ev) => {
    const t = ev.target;
    // a person's Show pick holds through a redraw until Show (#913)
    if (t && t.dataset && t.dataset.pshowat) {
      const was = (G.ui.pshowPick || {})[t.dataset.pshowat];
      G.ui.pshowPick = { ...(G.ui.pshowPick || {}), [t.dataset.pshowat]: t.value };
      // Another place…: its search opens in place of Show, and Show comes back on leaving it (CodeRabbit #930). Never
      // focused for the GM: a closed list changes on each letter typed to it, and the rest would land in the search
      if (t.value === 'find' || was === 'find') update();
      return;
    }
    if (!t || !t.closest || !t.closest('#coloursMenu')) return;
    const cur = sideChoice();
    if (t.name === 'scp') { saveSides({ preset: t.value, own: cur.own }); return; }
    if (t.dataset.scown) {
      const held = swatches({ preset: 'own', own: cur.own }, 'light');
      const own = Object.fromEntries(SIDE_NAMES.map((n, i) => [n, n === t.dataset.scown ? t.value.toLowerCase() : held[i]]));
      saveSides({ preset: 'own', own });
    }
  });

  document.addEventListener('click', (ev) => {
    for (const part of parts) if (part.click && part.click(ev)) return;
    let t = ev.target.closest('button,a[data-note],a[data-go],[data-go],a[data-pgroup],a[data-pane]');
    // a point's words take the click as its box does (audit S7); a link in them still opens its note
    if (!t) { const w = ev.target.closest('.pt-t'); if (w && w.parentElement) t = w.parentElement.querySelector('button[data-pt]'); }
    if (!t || t.disabled) return;
    const d = t.dataset;
    if (t.id === 'playersBtn' || t.id === 'playersBtn2') { openPlayers(); return; }
    if (t.id === 'railFold' || t.id === 'railOpen' || t.id === 'paneFold' || t.id === 'paneOpen' || t.id === 'sideFold' || t.id === 'sideOpen') { foldClick(t.id); return; }
    if (t.id === 'pvToggle' || t.id === 'fPvShow') {
      L.pv = t.id === 'fPvShow' ? true : !L.pv;
      saveLayout();
      update();
      if (L.pv && G.pane) paneTop();
      probe();
      return;
    }
    if (d.pane) { G.ui.pane = d.pane; update(); paneTop(); probe(); return; }
    if (d.pgroup) { touch(d.pgroup); update(); return; }
    if (t.id === 'coloursBtn') { menuOpen(!menuIsOpen()); return; }
    if (t.id === 'closeDrawer') { closeDrawer(); return; }
    if (t.id === 'warnBtn') { openWarnings(); return; }
    if (t.id === 'endBtn') { goTo('end'); return; }
    if (d.dismiss) { G.notes = G.notes.filter((n) => n.id !== d.dismiss); renderNotes(); return; }
    if (d.note && t.tagName === 'A') { openNote(d.note); return; }
    if (d.go) { goTo(d.go); if (d.go.startsWith('beat:')) { G.ui.focus = d.go.slice(5); jotLabel(); } return; }
    if (d.arm) {
      const id = d.arm;
      if (d.unjot) armed(id, () => act({ type: 'unjot', jot: d.unjot }));
      else if (d.unbring) armed(id, () => act({ type: 'unbring', beat: d.beat, note: d.unbring, title: titleOfKey(d.beat) }));
      else if (d.unimpro) armed(id, () => act({ type: 'unimprovise', key: d.unimpro }));
      else if (d.unplace) armed(id, () => act({ type: 'unplace', key: d.unplace }));
      else if (d.unshow) unshow(id, d.group, d.unshow);
      return;
    }
    if (d.showbeat !== undefined) {
      const b = beatOfKey(d.showbeat);
      if (!b || !d.group) return;
      const spot = d.spot ? (b.spots || []).find((x) => x.key === d.spot) : null;
      // the scene first; its people go up one at a time from Who's here (Ant, #952: "place the scene and then place who
      // is on it")
      const place = (spot ? spot.note : b.place) || undefined;
      touch(d.group);
      // a panel saved before this release may still hold people from earlier in the night: a scene going up afresh starts
      // empty (Codex), so nobody reappears before the GM Shows them
      if (!panels().some((g) => g.key === d.group)) act({ type: 'hideBeat', group: d.group });
      act({ type: 'showBeat', group: d.group, people: [], place });
      return;
    }
    if (d.hidebeat) { act({ type: 'hideBeat', group: d.hidebeat }); return; }
    if (d.show) { if (isCompanion(d.show)) return; touch(d.group); act({ type: 'show', group: d.group, note: d.show, on: true }); return; }
    // Show who (#982): the players now know a placed companion by name; no panel changes
    if (d.seec) { act({ type: 'seeCompanion', note: d.seec }); return; }
    if (d.dshow || d.mapshow || d.docshow || d.picshow) {
      const p = d.dshow || d.mapshow || d.docshow || d.picshow;
      if (isCompanion(p)) return;
      // a handout Shown is handed over (#959): wrap-up then offers to publish it
      if (d.docshow && t.getAttribute('aria-pressed') !== 'true') {
        // the row whose Show was pressed (both reviews: a note two rows name ticked the first)
        const row = t.closest('li') && t.closest('li').querySelector('[data-hand]');
        const x = row ? (G.model.handouts || []).find((h) => h.key === row.dataset.hand && h.note === p) : null;
        if (x && !G.state.handouts[x.key]) act({ type: 'handOver', handout: x.key, on: true, text: x.text || stem(x.note) || x.name, name: RS.handoutName(x), note: x.note });
      }
      touch(d.group);
      if (showablePerson(p)) act({ type: 'show', group: d.group, note: p, on: true });
      else {
        // a panel saved before this release may still hold people: a picture going up afresh starts it empty (CodeRabbit)
        if ((d.picshow || d.mapshow) && !panels().some((g) => g.key === d.group)) act({ type: 'hideBeat', group: d.group });
        // a Show/Hide button does what it says, whatever a closed panel kept behind it (Codex: Show cleared a kept map)
        const pressed = t.hasAttribute('aria-pressed') && (d.picshow || d.mapshow || d.docshow) ? t.getAttribute('aria-pressed') === 'true' : panelOf(d.group).backdrop === p;
        act({ type: 'backdrop', group: d.group, note: pressed ? null : p });
      }
      return;
    }
    if (d.unback) { act({ type: 'backdrop', group: d.unback, note: null }); return; }
    if (t.id === 'dpin' && G.drawerNote) { act({ type: 'pin', note: G.drawerNote.path, on: !(G.state.pins || []).includes(G.drawerNote.path) }); drawerShow(); return; }
    if (d.unpin) { act({ type: 'pin', note: d.unpin, on: false }); return; }
    if (d.pshowplace) { openPlacePanel(d.pshowplace); return; }
    if (d.cardshow) { showCard(d.cardshow); return; }
    if (d.pshowhit) {
      const box = t.closest('.pshow') && t.closest('.pshow').querySelector('input[data-pshowfind]');
      if (box && G.ui.pshowPick) { delete G.ui.pshowPick[box.dataset.pshowfind]; if (G.ui.pshowHits) delete G.ui.pshowHits[box.dataset.pshowfind]; }
      showPersonAt(d.pshowfor, `p:${d.pshowhit}`);
      return;
    }
    if (d.pshowperson) {
      const sel = document.querySelector(`select[data-pshowat="${CSS.escape(d.pshowid)}"]`);
      const v = sel ? sel.value : '';
      if (G.ui.pshowPick) delete G.ui.pshowPick[d.pshowid];
      showPersonAt(d.pshowperson, v);
      return;
    }
    if (t.id === 'threadsFresh') { G.threads = undefined; loadThreads(true); update(); return; }
    if (t.id === 'newPlaceGo') { const i = $('#newPlace'); const v = i ? i.value : ''; if (i) i.value = ''; addPlaceNow(v); return; }
    if (d.pclose) { act({ type: 'closePanel', group: d.pclose }); return; }
    if (d.ppart) { act({ type: 'panelPart', group: d.pg, part: d.ppart, on: t.getAttribute('aria-pressed') !== 'true' }); return; }
    if (d.popen) { touch(d.popen); act({ type: 'openPanel', group: d.popen }); return; }
    if (d.movepick) { moveGroup(d.moveg, { note: d.movepick }); return; }
    if (d.movenew !== undefined) { moveGroup(d.moveg, { name: d.movenew }); return; }
    // a PC already here, clicked again, comes off the scene to Not placed yet (Ant, 2026-12-02: placed by accident,
    // nowhere to put them yet); the state's move to 'off' is that
    // never while they are ticked into the running fight: the players' turn order would go with their panel (both reviews)
    if (d.move && t.classList.contains('pcb') && t.getAttribute('aria-pressed') === 'true') { if (isCompanion(d.move) || !inFightNow(d.move)) act({ type: 'move', pc: d.move, to: 'off' }); return; }
    if (d.move) { const to = JSON.parse(d.to); G.ui.focus = to.beat; touch(to.spot || to.beat); act({ type: 'move', pc: d.move, to, companion: isCompanion(d.move) }); return; }
    if (d.all) { const to = JSON.parse(d.all); G.ui.focus = to.beat; touch(to.spot || to.beat); const all = pcs().map((p) => p.note).concat(placedCompanions()); act({ type: 'moveAll', pcs: all, companions: all.filter(isCompanion), to }); return; }
    if (d.offc) { act({ type: 'move', pc: d.offc, to: 'off' }); return; }
    if (d.wpick) {
      G.ui.picked = G.ui.picked || {};
      if (G.ui.picked[d.wpick] === d.wrowkey) delete G.ui.picked[d.wpick]; else G.ui.picked[d.wpick] = d.wrowkey;
      update();
      return;
    }
    if (d.wshow !== undefined) { placeCrew(); return; }
    if (d.pt || d.ptalt) {
      const key = d.pt || d.ptkey;
      const b = beatOfKey(d.beat);
      const p = b && b.points.find((x) => x.key === key);
      const cur = (G.state.points[key] && G.state.points[key].mark) || '';
      // the box: unmarked to landed, any mark back to none; a button: its mark, or none when it is already that
      const want = d.pt ? (cur ? '' : 'landed') : (cur === d.ptalt ? '' : d.ptalt);
      G.ui.focus = d.beat;
      act({ type: 'mark', point: key, mark: want, beat: d.beat, beatTitle: b ? b.title : '', text: p ? p.text : '' });
      return;
    }
    if (d.hand) {
      const x = (G.model.handouts || []).find((h) => h.key === d.hand);
      act({ type: 'handOver', handout: d.hand, on: !G.state.handouts[d.hand], text: x ? (x.text || stem(x.note) || x.name) : '', name: x ? RS.handoutName(x) : '', note: x ? x.note : null });
      return;
    }
    if (d.fire) { G.ui.focus = d.fire; act({ type: 'fire', beat: d.fire, on: !G.state.fired[d.fire], title: titleOfKey(d.fire) }); return; }
    if (d.stop) {
      const on = G.state.stopped && G.state.stopped.beat === d.stop;
      act(on ? { type: 'stop' } : { type: 'stop', beat: d.stop, title: titleOfKey(d.stop) });
      return;
    }
    if (d.unmask) {
      const um = unmaskOf(d.unmask);
      if (!um) return;
      const on = isUnmasked(D(), d.unmask);
      act({ type: 'unmask', note: d.unmask, on: !on, name: um.name, was: nameOf(d.unmask), beat: d.beat || null, title: d.beat ? titleOfKey(d.beat) : undefined });
      return;
    }
    if (d.bringin) { bring(d.beat, d.bringin); return; }
    if (d.pick) { bring(d.beat, d.pick); return; }
    if (d.attach) {
      const sel = document.querySelector(`[data-orphan="${CSS.escape(d.attach)}"]`);
      if (!sel || !sel.value) { if (sel) sel.focus(); return; }
      act({ type: 'attach', from: d.attach, to: sel.value });
      return;
    }
    if (t.id === 'addBeat') { addBeat(); return; }
    if (t.id === 'longRest') { act({ type: 'longRest', on: !G.state.end.longRest }); return; }
    if (t.id === 'copyRecord') { copyRecord(); }
  });

  function addBeat() {
    const el = $('#newBeat');
    const title = el ? el.value.trim() : '';
    if (!title) { if (el) el.focus(); return; }
    el.value = '';
    const seqBefore = G.seq;
    act({ type: 'improvise', title });
    const key = `i-${G.clientId}-${seqBefore + 1}`;
    G.ui.focus = key;
    goTo(`beat:${key}`);
  }

  async function copyRecord() {
    try {
      const r = await getJson('/api/record');
      G.ui.record = r.text || '';
    } catch (e) { G.ui.copyMsg = `The record could not be read (${e.message}).`; update(); return; }
    let ok = false;
    try { if (navigator.clipboard && navigator.clipboard.writeText) { await navigator.clipboard.writeText(G.ui.record); ok = true; } } catch (e) { ok = false; }
    G.ui.copyMsg = ok ? 'Copied.' : 'Copy failed: select the text below.';
    update();
  }

  document.addEventListener('toggle', (ev) => {
    const el = ev.target;
    if (!(el instanceof HTMLDetailsElement)) return;
    const wasOpen = mem.get(`fold:${el.dataset.fold}`) === '1';
    if (el.dataset.ra) mem.set(`ra:${el.dataset.ra}`, el.open ? null : 'closed');
    if (el.dataset.fold) mem.set(`fold:${el.dataset.fold}`, el.open ? '1' : null);
    // Pinned starts open: it keeps its shut (#925)
    if (el.dataset.fold === 'pins') mem.set('fold:pins', el.open ? null : '0');
    // a beat's "More from the scene" is open by default too: only a fold is remembered
    if (el.dataset.fold && el.dataset.fold.startsWith('more:')) mem.set(`fold:${el.dataset.fold}`, el.open ? null : '0');
    // All places is drawn only while open (#913); a redraw's open fold fires toggle too, so only a change redraws
    if (el.dataset.fold === 'rec-allplaces' && wasOpen !== el.open) update();
  }, true);

  document.addEventListener('keydown', (ev) => {
    const t = ev.target;
    const d = t.dataset || {};
    // a box that takes words; a list, a tick box or a button lets J through (PRENTICE's PR review 2, D2)
    const typing = t.tagName === 'TEXTAREA' || t.isContentEditable
      || (t.tagName === 'INPUT' && !/^(checkbox|radio|button|submit|reset|range|color|file)$/i.test(t.type || ''));
    if (ev.key === 'Escape' && t.closest && t.closest('.movebox')) {
      const input = t.closest('.movebox').querySelector('input[data-movebox]');
      if (input && ((G.ui.moveHits || {})[input.dataset.movebox] || []).length) {
        closeMoveLists();
        input.focus();
        ev.preventDefault();
        return;
      }
    }
    // Enter in a person's place search takes its first hit (#913)
    if (ev.key === 'Enter' && d.pshowfind) {
      // what the typed words truly name, as Move them takes it; else the hits stay for a click (PRENTICE re-check a)
      const top = FM ? FM.enterChoice(knownPlaces(), t.value, RS.castSearch) : null;
      if (top && top.note) { if (G.ui.pshowPick) delete G.ui.pshowPick[d.pshowfind]; if (G.ui.pshowHits) delete G.ui.pshowHits[d.pshowfind]; showPersonAt(d.pshowfor, `p:${top.note}`); }
      ev.preventDefault();
      return;
    }
    // a place typed in Places' box goes up on Enter (#913)
    // emptied first: the redraw the place sets off keeps a box's words
    if (ev.key === 'Enter' && t.id === 'newPlace') { const v = t.value; t.value = ''; addPlaceNow(v); ev.preventDefault(); return; }
    if (ev.key === 'Escape') { if (menuIsOpen()) { menuOpen(false); const b = document.getElementById('coloursBtn'); if (b) b.focus(); ev.preventDefault(); return; } if ($('#drawer').classList.contains('open')) { closeDrawer(); ev.preventDefault(); } return; }
    // the hit location list (GURPS, Task 25) is picked by its letters (J for Jaw): J stays in it
    const picking = t.matches && t.matches('select[data-fhlocsel]');
    // the page stays where the GM is reading: a box in the sticky header, focused plainly, scrolled the page to its top
    if (!typing && !picking && (ev.key === 'j' || ev.key === 'J') && !ev.metaKey && !ev.ctrlKey && !ev.altKey) { ev.preventDefault(); $('#hjot').focus({ preventScroll: true }); return; }
    // "/" reaches the find box from anywhere but a box being typed in, opening the rail first when it is folded (a
    // fight at 1100 folds it) (Task 9 fix round 1), or at the sheet's top in one column (fix round 2)
    if (!typing && !picking && ev.key === '/' && !ev.metaKey && !ev.ctrlKey && !ev.altKey) {
      ev.preventDefault();
      // one column: the box tops the sheet, brought into view below the header
      if (window.innerWidth <= NARROW) { placeFind(); findInput.focus(); return; }
      // in a fight, never at the cost of the open pane (Task 12): with no room for both, the box tops the pane
      const inPane = G.lay.rail && fightLayout() && !G.lay.pane && !railFitsBesidePane();
      if (inPane) { findInPane = true; placeFind(); } else if (G.lay.rail) foldClick('railOpen');
      findInput.focus({ preventScroll: true });
      // atop a pane scrolled down, the box is brought into view under the pane's bar, the folds as they were (CodeRabbit #895)
      if (inPane) {
        const bar = $('#sheet > .rbar');
        findbox.style.scrollMarginTop = `${bar ? bar.offsetHeight : 0}px`;
        findbox.scrollIntoView({ block: 'nearest' });
      }
      return;
    }
    // a letter on a closed status list never picks a status by the browser's type-ahead: a status is chosen, not typed
    if (t.matches && t.matches('select[data-fstatus]') && ev.key.length === 1 && ev.key !== ' ' && !ev.metaKey && !ev.ctrlKey && !ev.altKey) { ev.preventDefault(); return; }
    if (ev.key === 'Enter' && t.tagName === 'A' && d.note) { openNote(d.note); return; }
    if (ev.key === 'Enter' && t.tagName === 'A' && (d.go || d.pane)) { ev.preventDefault(); t.click(); return; }
    if (ev.key !== 'Enter' || ev.isComposing) return;
    if (t.id === 'rtitle') { ev.preventDefault(); commitTitle(); return; }
    if (d.jot !== undefined) { const v = t.value; t.value = ''; jot(d.jot, v, d.jot); return; }
    if (t.id === 'hjot') { const fb = focusBeat(D()); const v = t.value; t.value = ''; jot(fb ? fb.key : null, v, 'hjot'); return; }
    if (d.bring !== undefined) {
      const hits = RS.castSearch(G.model.cast || [], t.value);
      if (!hits.length) { t.setCustomValidity('No one in the vault by that name'); t.reportValidity(); return; }
      t.value = '';
      bring(d.bring, hits[0].note);
      return;
    }
    if (t.id === 'newBeat') { ev.preventDefault(); addBeat(); }
    if (d.moveg !== undefined && t.tagName === 'INPUT') {
      ev.preventDefault();
      if (!t.value.trim()) { moveSay(d.movebox, MOVE_EMPTY); return; }
      // a known place only when the words truly name it (a word's start, a near typo); a shared last word alone stays a
      // choice in the list (Task 9 fix round 1)
      const top = FM ? FM.enterChoice(knownPlaces(), t.value, RS.castSearch) : null;
      if (top) { moveGroup(d.moveg, { note: top.note }); return; }
      moveGroup(d.moveg, { name: t.value });
    }
  });

  document.addEventListener('input', (ev) => {
    const ti = ev.target;
    if (ti && ti.dataset && ti.dataset.pshowfind) {
      const id = ti.dataset.pshowfind;
      G.ui.pshowHits = { ...(G.ui.pshowHits || {}), [id]: pshowChoices(ti.value) };
      const box = document.querySelector(`[data-pshowhits="${CSS.escape(id)}"]`);
      if (box) box.innerHTML = pshowHitsHTML(ti.dataset.pshowfor, G.ui.pshowHits[id]);
      return;
    }
    if (ti && ti.dataset && ti.dataset.apfilter) { G.ui.apFilter = ti.value; update(); return; }
    const t = ev.target;
    if (t.setCustomValidity) t.setCustomValidity('');
    if (t.id === 'hjot' && notedNow('hjot')) clearNoted();
    // the title box: kept as a draft while typed, sent on Enter, on the GM leaving the box, before any other action, or
    // when the tab closes; a character the vault can't hold is named beside it (D8)
    if (t.id === 'rtitle') {
      G.ui.titleDraft = t.value;
      const bad = $('#rtbad');
      if (bad) bad.textContent = TITLE_BAD.test(t.value) ? TITLE_BAD_TEXT : '';
      return;
    }
    if (t.dataset && t.dataset.moveg !== undefined && t.tagName === 'INPUT') {
      const id = t.dataset.movebox;
      moveSay(id, '');
      G.ui.moveHits = G.ui.moveHits || {};
      G.ui.moveHits[id] = placeChoices(t.value);
      const box = document.querySelector(`[data-mhits="${CSS.escape(id)}"]`);
      if (box) box.innerHTML = moveHitsHTML(t.dataset.moveg, G.ui.moveHits[id]);
      placeMoveList(box);
    }
    if (t.dataset && t.dataset.bring !== undefined) {
      const beat = t.dataset.bring;
      G.ui.hits[beat] = RS.castSearch(G.model.cast || [], t.value);
      const box = document.querySelector(`[data-hits="${CSS.escape(beat)}"]`);
      if (box) box.innerHTML = hitsHTML(beat, G.ui.hits[beat]);
    }
  });

  // A note session-play filed mid-session is found at once: focusing the search reads the model again.
  document.addEventListener('focusin', (ev) => {
    const t = ev.target;
    if (!t.dataset || t.dataset.bring === undefined || Date.now() - G.modelAt < 3000) return;
    G.modelAt = Date.now();
    getJson('/api/model').then((m) => {
      G.model = m.model;
      G.tableLog = m.tableLog;
      G.tableLogOnFirst = !!m.tableLogOnFirst;
      // a name typed while the model was on its way is searched again in the new cast
      const box = document.activeElement;
      if (box && box.dataset && box.dataset.bring !== undefined && box.value) {
        const beat = box.dataset.bring;
        G.ui.hits[beat] = RS.castSearch(G.model.cast || [], box.value);
        const hits = document.querySelector(`[data-hits="${CSS.escape(beat)}"]`);
        if (hits) hits.innerHTML = hitsHTML(beat, G.ui.hits[beat]);
      }
    }).catch(() => { /* the model in hand serves */ });
  });

  document.addEventListener('change', (ev) => {
    const t = ev.target;
    const d = t.dataset || {};
    // the browser's change for an end-panel box a redraw removes, just sent by `update`: not twice
    if (drawing && t.matches && t.matches(COMMIT_ON_CHANGE) && d.sent !== undefined && d.sent === t.value) return;
    if (t.id === 'oneSec') { setOneSection(Boolean(t.checked)); return; }
    if (d.loot) {
      const b = beatOfKey(d.beat);
      const tr = b && b.treasure.find((x) => x.key === d.loot);
      act({ type: 'loot', item: d.loot, to: t.value || null, text: tr ? tr.text : '', note: tr ? tr.item : null, beat: d.beat, beatTitle: b ? b.title : '' });
      return;
    }
    if (d.where) {
      const v = t.value.trim();
      act({ type: 'endSet', where: { [d.where]: v === d.default ? '' : v } });
      return;
    }
    if (d.vhp || d.vkey) {
      const at = d.vkey ? d.vkey.lastIndexOf('|') : -1;
      const row = d.vhp || d.vkey.slice(0, at);
      const field = d.vhp ? 'hp' : d.vkey.slice(at + 1);
      // a typed minus sign (U+2212) is the number's minus
      const v = t.value.trim().replace(/\u2212/g, '-');
      const n = Number(v);
      // a blank is null, which the request keeps and endSet takes as clearing the figure
      const value = v === '' ? null : (Number.isFinite(n) ? n : v);
      const key = `${row}|${field}`;
      const why = RS.endFigureProblem(G.model, row, field, value);
      if (why) {
        const now = D().vitals.find((x) => x.rowId === row);
        G.ui.badVital[key] = { text: t.value, why, saved: now ? now[field] : undefined };
        update();
        return;
      }
      delete G.ui.badVital[key];
      act({ type: 'endSet', vitals: { [row]: { [field]: value } } });
      return;
    }
    if (d.vcond) { act({ type: 'endSet', vitals: { [d.vcond]: { conditions: t.value.trim() } } }); return; }
    if (t.id === 'advance') act({ type: 'endSet', advancement: t.value });
  });
  // The title goes on Enter, or when the GM leaves the box; a redraw that replaces the box (another window's change)
  // fires focusout and change while drawing, and is never a commit: the words typed so far are kept as a draft (fix
  // round 1, minor 3). Any other action sends a draft first (`act`).
  document.addEventListener('focusout', (ev) => {
    if (ev.target && ev.target.id === 'rtitle' && !drawing && ev.target.isConnected) commitTitle();
  });

  // A header that wraps on a narrower window is taller: the jump offset follows it.
  window.addEventListener('resize', measureTop);

  // A tab closed while clicks are still unsent (the server not answering) would lose them: the browser asks first.
  window.addEventListener('beforeunload', (ev) => {
    // a title still a draft goes with the rest: queued now, so the browser asks before the tab closes (fix round 3)
    if (G.ui.titleDraft != null) commitTitle();
    if (!G.pending.length) return;
    ev.preventDefault();
    ev.returnValue = '';
  });

  // ------------------------------------------------------------------ the probe (tests only)
  function probe() {
    // not before the first draw: a probe written between the model and the state said "Saved" with no beats
    if (!PROBE || !G.model || !G.state || !document.body) return;
    const beats = document.querySelectorAll('#sheet .beat').length;
    const rail = document.querySelectorAll('#rail [data-railbeat]').length;
    const out = {
      beats, rail, saved: ($('#saved') || {}).textContent || '', errors: probeErrors.slice(),
      notes: G.notes.map((n) => n.text), rev: G.rev, heardRev: G.heardRev, pending: G.pending.length, answered: G.answered.length,
      stateId: G.stateId, clientId: G.clientId,
      marked: document.querySelectorAll('#sheet .ptb.landed[data-pt]').length,
      // the beats' jots; the no-Plan page's Tonight so far is its own field (Task 9 fix round 1)
      jots: Array.from(document.querySelectorAll('#sheet ul.jots:not(#tonight) li > span:not(.tm)'), (el) => el.textContent),
      tonight: Array.from(document.querySelectorAll('#tonight li > span:not(.tm)'), (el) => el.textContent),
      requests: { ...requests }, view: G.view, focusGroup: G.state ? focusedGroup() : null,
      // one section at a time (#918): the setting, and the section shown (null with it off)
      oneSection: oneSection(), section: (shownSection() || {}).id || null,
    };
    // one part's probe throwing must not freeze the rest: its message goes to dataset.probeError (tests only)
    for (const part of parts) {
      if (!part.probe) continue;
      try { Object.assign(out, part.probe()); } catch (e) { document.body.dataset.probeError = String((e && e.stack) || e).slice(0, 600); }
    }
    document.body.dataset.probe = JSON.stringify(out);
  }

  // ------------------------------------------------------------------ the seam
  // One dispatch path (`reduce`, a redraw, the queued write) and one render. Parts plug in here.
  window.RunSheetPage = {
    dispatch: act,
    // the id the next dispatch will carry, for actions whose rows are named after it (fightStart, fightJoin)
    nextId: () => `${G.clientId}-${G.seq + 1}`,
    model: () => G.model,
    state: () => G.state,
    derived: () => D(),
    ui: G.ui,
    render: update,
    drawing: () => drawing,
    // a press of the main button is held (its redraws wait for the release): the one press state parts read
    pressing: () => press.on,
    focusTo,
    // a thing in a section one section at a time does not show: its section is shown first (#918)
    reveal,
    parts,
    // helpers the parts share with the page
    esc, armBtn, armed, link, face, nameOf, getJson, ptAltHTML, PT_TITLE, focusedGroup, focusedPcGroup, groups, groupLabel, note, probe, cueHTML, unmaskOf, isUnmasked,
    // the no-Plan page (Task 8): the crew the sheet has not placed stand where the record has them, before Fight here
    placeCrew,
    // the fight's layout (plan 6a Task 10)
    layout: L, rightRoom, rightWidth, orderMin: () => G.om, paneTop, layoutProbe,
    OTHER_STATUS_PLACEHOLDER, SIDE_PRESETS, sideCss, swatches,
  };

  // ------------------------------------------------------------------ start
  async function start() {
    try {
      takeModel(await getJson('/api/model'));
      const st = await getJson('/api/state');
      G.stateId = st.stateId;
      G.state = st.state;
      G.rev = st.rev;
      G.savedRev = st.rev;
    } catch (e) {
      $('#sheet').innerHTML = `<section class="s"><h2>The run sheet could not start</h2><p class="warn">${esc(e.message)}</p><p class="muted">Reload the page once the server is running.</p></section>`;
      if (PROBE) { probeErrors.push(String(e.message)); document.body.dataset.probe = JSON.stringify({ beats: 0, rail: 0, saved: '', errors: probeErrors.slice(), notes: [] }); }
      return;
    }
    if (PROBE && params.get('stateId')) G.stateId = params.get('stateId');
    loadKept();
    applySides();
    render();
    // focus on a live control after a load, never the page (RF1, PRENTICE review M4): a part's (a running fight's
    // entry box), else the header's Jot
    if (!document.activeElement || document.activeElement === document.body) {
      const k = parts.map((part) => part.bootFocus && part.bootFocus()).find(Boolean) || '#hjot';
      if (document.querySelector(k)) focusTo(k);
    }
    listen();
    loadView();
  }
  start();
}());
