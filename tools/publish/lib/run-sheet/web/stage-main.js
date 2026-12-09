// The run sheet's page, the Stage (Task 9): boot, the server link and the render loop. The page keeps one
// { model, state, rev, stateId }; every GM act is an action: `RunSheetState.reduce` here at once, queued, and sent in
// order to `POST /api/actions`, which runs the same reduce on its own state. A 409 'stale' takes the server's state and
// re-applies the queue; a 409 'session' reloads model and state and drops the queue; no answer keeps the queue and asks
// `/api/state` again every 2 s. `/api/events` says when another window wrote, when the server saved, and when it
// restarted (a new serverId: what it answered but never saved goes again).
//
// The page draws nothing of its own beyond the title and the save word: each part (stage-scenes.js, stage-details.js,
// stage-find.js, ...) plugs in through `window.StagePage.parts.push({ render, probe?, onEvent?, onModel? })` and draws
// into its mount (see stage.html: #find #pins #scenes #handouts #crew, #screen, #detail, #noteBar, #cards,
// #topTools). A part that throws is reported and skipped; the others still draw. Layout is stage-layout.js's.
(function () {
  'use strict';
  const RS = window.RunSheetState;
  const $ = (s) => document.querySelector(s);
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const params = new URLSearchParams(location.search);
  const PROBE = params.get('probe') === '1';
  const probeErrors = [];
  if (PROBE) {
    window.addEventListener('error', (e) => { probeErrors.push(String(e.message || e)); });
    window.addEventListener('unhandledrejection', (e) => { probeErrors.push(String((e.reason && e.reason.message) || e.reason)); });
  }
  const randomId = () => {
    const c = window.crypto || {};
    if (c.randomUUID) return c.randomUUID().slice(0, 8);
    return `${Date.now().toString(16)}${Math.floor(performance.now()).toString(16)}`.slice(-8);
  };

  const G = {
    model: null, session: null, stateId: null, serverId: null, retired: new Set(), tableLog: null,
    state: null, rev: 0, ready: false,
    pending: [], answered: [], inflight: false, clientId: randomId(), seq: 0, switching: false,
    down: false, putFailing: false, saveFailed: false, putRev: 0, savedRev: 0, heardRev: 0,
    retry: null, resyncTimer: null, notes: [],
    settings: {}, // the last { sideColours, rowDamageBox, countsAfterSeconds } heard (the model, a hello, a setting's event)
  };
  const parts = [];
  const MAX_SEND = 200; // the server takes at most 200 actions in one POST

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

  // ------------------------------------------------------------------ talking to the server
  async function getJson(url) {
    const res = await fetch(url, { cache: 'no-store' });
    let body = null;
    try { body = await res.json(); } catch (e) { /* not JSON */ }
    if (!res.ok) { const err = new Error((body && body.error) || `${url}: ${res.status}`); err.status = res.status; throw err; }
    return body;
  }

  // The model and the state, read until both are one server's for one session: the table can switch sessions on the port
  // between the two reads, and a page holding one session's heading with another's stateId saves under the wrong one (#1028)
  async function readBoth() {
    for (let i = 0; ; i++) {
      const m = await getJson('/api/model');
      const st = await getJson('/api/state');
      if (m.stateId === st.stateId && m.serverId === st.serverId) return { m, st };
      if (i >= 4) throw new Error('the server changed sessions while the page was reading it');
    }
  }

  // `of`: the id of the action the notice tells of; when the server (or a rebase) refuses that action, the notice goes with
  // it (PRENTICE FE review, M2: a refused Fight first said "Fight at X: 3 in.", then that it did not start)
  function note(text, { kind = '', id = null, of = null } = {}) {
    if (id && G.notes.some((n) => n.id === id)) return;
    G.notes.push({ text, kind, id: id || `n${G.notes.length}-${Date.now()}`, ...(of != null ? { of } : {}) });
    renderNotes();
    probe();
  }
  const dropNotesOf = (actionId) => { G.notes = G.notes.filter((n) => n.of === undefined || n.of !== actionId); };
  // Each notice has a ✕ (a fight posts many, and they piled up): gone from this page only.
  // A notice changes the bar's height, and the whole middle moves with it: one landing between a press and its release
  // moved the box under the GM's hand (a GURPS hit-point box lost its click to the one beside it). So the bar waits while
  // a press is held, and catches up just after the release's click (or after 2 s, or when the window loses focus).
  let notesHeld = false;
  let notesOwed = false;
  let notesCap = null;
  const releaseNotes = () => {
    if (!notesHeld) return;
    notesHeld = false;
    clearTimeout(notesCap);
    if (notesOwed) setTimeout(() => { if (!notesHeld && notesOwed) renderNotes(); }, 0);
  };
  document.addEventListener('pointerdown', () => {
    notesHeld = true;
    clearTimeout(notesCap);
    notesCap = setTimeout(releaseNotes, 2000);
  }, true);
  for (const ev of ['pointerup', 'pointercancel']) document.addEventListener(ev, releaseNotes, true);
  window.addEventListener('blur', releaseNotes);
  function renderNotes() {
    if (notesHeld) { notesOwed = true; return; }
    notesOwed = false;
    const el = $('#notices');
    if (el) el.innerHTML = G.notes.map((n) => `<p class="${esc(n.kind)}">${esc(n.text)} <button type="button" class="ndis" data-ndismiss="${esc(n.id)}" title="Dismiss" aria-label="Dismiss this notice">✕</button></p>`).join('');
  }
  document.addEventListener('click', (ev) => {
    const t = ev.target.closest && ev.target.closest('[data-ndismiss]');
    if (!t) return;
    G.notes = G.notes.filter((n) => n.id !== t.dataset.ndismiss);
    renderNotes();
    probe();
  });

  function takeModel(m) {
    G.model = m.model;
    G.session = m.session;
    G.tableLog = m.tableLog;
    serverIs(m.serverId);
    for (const n of m.notices || []) {
      if (n.kind === 'state-broken') note(n.text, { kind: 'bad', id: `broken:${n.path}` });
      // a hand-changed Table Log kept aside (fix wave FV, C10)
      else if (n.kind === 'record-kept') note(window.RunSheetPageCommon.keptText(n.path), { id: `kept:${n.path}` });
    }
    G.saveFailed = (m.notices || []).some((n) => n.kind === 'save-failing');
    const failing = (m.notices || []).find((n) => n.kind === 'record-failing');
    if (failing) note(window.RunSheetPageCommon.recordFailedText(failing.error), { kind: 'bad', id: `rf:${failing.error}` });
    else recordOk();
    const pf = (m.notices || []).find((n) => n.kind === 'players-failing');
    if (pf) playersFailed(pf.text); else playersOk();
    takeSettings({ sideColours: G.model.sideColours, rowDamageBox: G.model.rowDamageBox, countsAfterSeconds: G.model.countsAfterSeconds });
    for (const p of parts) if (p.onModel) safely(p, () => p.onModel(G.model));
  }

  // The record's failure notices all begin `rf:`; the record writing again takes them away.
  function recordOk() {
    const before = G.notes.length;
    G.notes = G.notes.filter((n) => !String(n.id).startsWith('rf:'));
    if (G.notes.length !== before) { renderNotes(); probe(); }
  }
  // The players' screen could not be rebuilt (server.js refreshPlayers): it keeps showing what it showed, so the GM is told
  // until it updates again (CodeRabbit, PR #1014: the save word said Saved while the players saw the old scene).
  const PF = 'players-failing';
  function playersFailed(text) {
    if (G.notes.some((n) => n.id === PF && n.text === text)) return;
    G.notes = G.notes.filter((n) => n.id !== PF);
    note(String(text || "The players' screen could not be updated."), { kind: 'bad', id: PF });
  }
  function playersOk() {
    const before = G.notes.length;
    G.notes = G.notes.filter((n) => n.id !== PF);
    if (G.notes.length !== before) { renderNotes(); probe(); }
  }
  // The vault's run sheet settings as last heard: only the ones given, so a hello without one changes nothing.
  function takeSettings(s) {
    if (!s) return;
    for (const k of ['sideColours', 'rowDamageBox', 'countsAfterSeconds']) if (s[k] !== undefined) G.settings[k] = s[k];
  }

  // a server this page has moved on from is never taken back (a read it answered late is stale)
  const retired = (id) => Boolean(id) && G.retired.has(id);
  // A read from a server the page has not been introduced to: only the event stream's hello moves the page to a new
  // server (it always comes from the one running now), so such a read waits and goes again. A read can be old: one held
  // across two quick restarts would otherwise take a dead server for the live one (Codex review, round 2)
  const unheard = (id) => Boolean(id) && Boolean(G.serverId) && id !== G.serverId;
  function serverIs(id) {
    if (retired(id)) return;
    if (G.serverId && id && id !== G.serverId) {
      G.retired.add(G.serverId);
      const queued = new Set(G.pending.map((p) => p.a.id));
      G.pending = G.answered.filter((x) => !queued.has(x.a.id)).map(({ a, at }) => ({ a, at })).concat(G.pending);
      G.answered = [];
      G.putRev = 0;
      G.savedRev = 0;
      G.heardRev = 0;
    }
    if (id) G.serverId = id;
  }
  function saved(rev) { G.savedRev = Math.max(G.savedRev, rev); prune(); }
  function prune() { G.answered = G.answered.filter((x) => x.rev > G.savedRev); }

  // A queued action the reducer refuses on the newer state (the stranded Move onto a panel taken down since) is dropped
  // with its words for the GM, as the server drops it, and the rest go on (Sol review I1, PRENTICE M1): one refusal never
  // stops the queue or leaves the page down.
  function refused(e, a) { dropNotesOf(a.id); note(e && e.say ? String(e.say) : `One change could not be applied: ${a.type}.`, { kind: 'bad', id: `rejected:${a.id}` }); }
  function rebase(serverState, rev) {
    let s = serverState;
    const kept = [];
    for (const p of G.pending) {
      try { s = RS.reduce(s, p.a, p.at); kept.push(p); } catch (e) { refused(e, p.a); }
    }
    G.pending = kept;
    G.state = s;
    G.rev = rev;
  }

  // Every change: reduce, redraw, send.
  function act(a) {
    if (G.switching || !G.state) return;
    a.id = `${G.clientId}-${++G.seq}`;
    const at = new Date().toISOString();
    a.at = at;
    try { G.state = RS.reduce(G.state, a, at); } catch (e) { refused(e, a); return; }
    G.pending.push({ a, at });
    render();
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
        // the server this page is on: a restarted one refuses the batch (409) until the page has caught up with it
        body: JSON.stringify({ stateId: G.stateId, serverId: G.serverId, base: G.rev, actions: batch.map((p) => p.a), clientId: G.clientId }),
      });
    } catch (e) {
      G.inflight = false;
      lost();
      return;
    }
    let body = null;
    try { body = await res.json(); } catch (e) { /* not JSON */ }
    G.inflight = false;
    // an answer from a server this page has moved on from (it restarted while the batch was in flight): the batch is still
    // owed to the new one, so it stays queued and goes again (the store skips an action id it has already applied)
    if (res.ok && body && retired(body.serverId)) { G.retry = setTimeout(() => { G.retry = null; pump(); }, 0); return; }
    if (res.ok && body && typeof body.rev === 'number' && body.state && typeof body.state === 'object') {
      const sent = new Set(batch.map((p) => p.a.id));
      G.pending = G.pending.filter((p) => !sent.has(p.a.id));
      const rejected = Array.isArray(body.rejected) ? body.rejected : [];
      const bad = new Set(rejected.map((x) => x.id));
      for (const p of batch) if (!bad.has(p.a.id)) G.answered.push({ a: p.a, at: p.at, rev: body.rev });
      for (const x of rejected) dropNotesOf(x.id);
      for (const x of rejected) note(x.say ? String(x.say) : `One change could not be applied: ${x.type}.`, { kind: 'bad', id: `rejected:${x.id}` });
      G.putRev = Math.max(G.putRev, body.rev);
      G.putFailing = false;
      const before = JSON.stringify(G.state);
      rebase(body.state, body.rev);
      prune();
      if (JSON.stringify(G.state) !== before) render();
      else indicator();
      if (!G.pending.length && G.heardRev > G.rev) refresh();
      pump();
      return;
    }
    if (res.status === 409 && body) { await conflict(body); return; }
    if (res.status === 400) {
      const sent = new Set(batch.map((p) => p.a.id));
      G.pending = G.pending.filter((p) => !sent.has(p.a.id));
      const what = batch.length === 1 ? 'One change' : `${batch.length} changes`;
      note(`${what} could not be applied: ${(body && body.error) || 'the server refused them'}.`, { kind: 'bad', id: `refused:${batch[0].a.id}` });
      try {
        const st = await getJson('/api/state');
        // an edit sent and answered while this read was out is newer than it: an older snapshot never goes over it. Revisions
        // compare only on one server: a restarted one counts from its own (PRENTICE review)
        if (unheard(st.serverId)) { lost(); return; }
        if (st.stateId === G.stateId && st.rev >= G.rev) rebase(st.state, st.rev);
      } catch (e) { lost(); return; }
      render();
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
      G.switching = true;
      try {
        const { m, st } = await readBoth();
        takeModel(m);
        G.stateId = st.stateId;
        G.serverId = st.serverId || G.serverId;
        G.state = st.state;
        G.rev = st.rev;
        G.putRev = st.rev;
        G.savedRev = st.rev;
      } catch (e) { G.switching = false; lost(); return; }
      G.switching = false;
      note(`This page was showing ${was}; it now shows ${body.label || (G.session && G.session.label) || 'another session'}.`);
      render();
      return;
    }
    try {
      const st = await getJson('/api/state');
      // refused by a server the page has not heard from yet: it waits for that server's hello (resync then catches it
      // up). Refused by the one it has heard (the hello came first): this read catches it up now
      if (unheard(st.serverId) || (body.reason === 'stale' && body.serverId !== G.serverId)) { lost(); return; }
      // two refusals at once run two of these: a read older than an edit answered meanwhile never goes over it
      if (st.rev >= G.rev) rebase(st.state, st.rev);
      // a restart is no other window's change: nothing to say (PRENTICE review, round 4)
      if (body.reason !== 'stale') note('Another window changed the sheet; reloaded.', { id: `stale:${G.rev}` });
    } catch (e) { lost(); return; }
    render();
    pump();
  }

  // a stream opened lately is given time for its hello: reopening on every 2 s poll could cut each one before it spoke
  // (Codex review, round 4)
  const REHELLO_MS = 10000;
  function rehello() {
    if (G.es && Date.now() - (G.esAt || 0) < REHELLO_MS) return;
    if (G.es) { try { G.es.close(); } catch (e) { /* closed */ } }
    G.es = null;
    listen();
  }
  function lost() {
    G.down = true;
    indicator();
    if (!G.resyncTimer) G.resyncTimer = setTimeout(resync, 2000);
  }
  async function resync() {
    G.resyncTimer = null;
    let st;
    try { st = await getJson('/api/state'); } catch (e) { lost(); return; }
    // a server answering whose hello never came (a stream gone quiet without an error, a laptop asleep through the
    // restart): the stream is opened again, so its hello comes (PRENTICE review, round 3)
    if (unheard(st.serverId)) { rehello(); lost(); return; }
    if (st.stateId !== G.stateId) { await conflict({ reason: 'session', label: st.label || '' }); G.down = false; indicator(); return; }
    if (st.serverId && st.serverId === G.serverId && st.rev < G.rev) { G.down = false; indicator(); pump(); return; }
    serverIs(st.serverId);
    rebase(st.state, st.rev);
    G.down = false;
    render();
    pump();
  }

  // Another window wrote: take the server's state when nothing of ours is waiting.
  async function refresh() {
    if (G.inflight || G.pending.length) return;
    try {
      const st = await getJson('/api/state');
      if (G.inflight || G.pending.length || st.stateId !== G.stateId || unheard(st.serverId)) return;
      if (st.rev <= G.rev) return;
      G.state = st.state;
      G.rev = st.rev;
      render();
    } catch (e) { lost(); }
  }

  // The events a part may want as they come (onEvent(name, data)); the page's own handling comes first.
  const PASSED = ['hello', 'saved', 'state', 'players-ok', 'row-damage-box', 'door', 'record-kept', 'save-failed', 'record-failed', 'record-ok', 'players-failed'];
  function listen() {
    let es;
    try { es = new EventSource('/api/events'); } catch (e) { return; }
    G.es = es;
    G.esAt = Date.now();
    const data = (ev) => { try { return JSON.parse(ev.data); } catch (e) { return {}; } };
    const own = {
      hello: (d) => {
        const restarted = G.serverId && d.serverId && d.serverId !== G.serverId;
        serverIs(d.serverId);
        if (typeof d.savedRev === 'number') saved(d.savedRev);
        if (d.status) {
          G.saveFailed = d.status.saving === 'failing';
          if (d.status.record === 'failing') note(window.RunSheetPageCommon.recordFailedText(d.status.recordError), { kind: 'bad', id: `rf:${d.status.recordError}` });
          else recordOk();
          if (d.status.players === 'failing') playersFailed(`The players' screen could not be updated: ${d.status.playersError}`);
          else playersOk();
        }
        // every hello carries the vault's settings: a change made while this page was cut off sent its event to nobody.
        // Each part applies them as it would the matching event (stage-fight-host.js).
        takeSettings(d.settings);
        if (G.down || restarted) { if (G.resyncTimer) { clearTimeout(G.resyncTimer); G.resyncTimer = null; } resync(); }
        // another window wrote between our load and this stream (or while it reconnected): the hello's rev says so
        else if (typeof d.rev === 'number' && d.rev > G.rev) { G.heardRev = Math.max(G.heardRev, d.rev); refresh(); }
        indicator();
      },
      saved: (d) => { saved(d.rev || 0); G.saveFailed = false; indicator(); },
      'save-failed': () => { G.saveFailed = true; indicator(); },
      'row-damage-box': (d) => { if (typeof d.on === 'boolean') takeSettings({ rowDamageBox: d.on }); },
      'record-failed': (d) => { recordOk(); note(window.RunSheetPageCommon.recordFailedText(d.error), { kind: 'bad', id: `rf:${d.error}` }); },
      'record-ok': () => recordOk(),
      'players-failed': (d) => playersFailed(d.text),
      'players-ok': () => playersOk(),
      'record-kept': (d) => { if (d.path) note(window.RunSheetPageCommon.keptText(d.path), { id: `kept:${d.path}` }); },
      state: (d) => {
        if (d.clientId === G.clientId) return;
        if (typeof d.rev === 'number') G.heardRev = Math.max(G.heardRev, d.rev);
        refresh();
      },
    };
    for (const name of PASSED) {
      es.addEventListener(name, (ev) => {
        const d = data(ev);
        if (own[name]) own[name](d);
        for (const p of parts) if (p.onEvent) safely(p, () => p.onEvent(name, d));
      });
    }
    // any error says Not connected, as gm.js did: while the browser retries a dead server the stream stays CONNECTING,
    // never CLOSED; lost() asks /api/state every 2 s and a blip clears on the first answer (or the next hello)
    es.onerror = () => { if (!G.down) lost(); };
  }

  // ------------------------------------------------------------------ drawing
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

  function safely(p, fn) {
    try { fn(); } catch (e) {
      const msg = `${p.name || 'a part'}: ${String((e && e.message) || e)}`;
      if (PROBE) probeErrors.push(msg);
      if (window.console) console.error(e); // eslint-disable-line no-console
    }
  }

  // The redraw loop is the run sheet's own (redraw.js): every change redraws the page whole, then puts focus, caret and
  // half-typed words back, and a press of the mouse holds the redraws until its click has landed (#852). The fight view
  // (stage-fight-host.js) lives on it; the Stage's own parts gain focus kept through a redraw. `render` is its update.
  const RD = window.RunSheetRedraw.create({
    draw,
    ready: () => Boolean(G.model && G.state),
    parts,
    // a point's box and its two small buttons, an arrivals cue's Add, the cut's way to the whole beat, the stranded Move
    focusAttrs: ['data-pt', 'data-ptfocus', 'data-faddcast', 'data-pane', 'data-strand-move', 'data-strand-up'],
    // the fight's boxes keep their half-typed words through a redraw, as on the run sheet
    typingScope: '#side, #fightPane, #fightTop',
    typingSelects: 'select[data-fstatus], select[data-fvis]',
  });
  function render() { RD.update(); }
  function draw() {
    if (!G.model || !G.state) return;
    const m = G.model;
    const label = G.session && G.session.label;
    $('#ttl').textContent = [m.campaign, label].filter(Boolean).join(' · ') || 'Run sheet';
    document.title = label || m.campaign ? `Run sheet · ${label || m.campaign}` : 'Run sheet';
    for (const p of parts) if (p.render) safely(p, () => p.render());
    indicator();
  }

  // ------------------------------------------------------------------ the probe (tests only)
  function probe() {
    if (!PROBE || !document.body) return;
    const out = {
      ready: G.ready, saved: ($('#saved') || {}).textContent || '', errors: probeErrors.slice(),
      notes: G.notes.map((n) => n.text), rev: G.rev, heardRev: G.heardRev, pending: G.pending.length, answered: G.answered.map((x) => ({ rev: x.rev, id: x.a.id })), requests: { ...requests }, stateId: G.stateId, serverId: G.serverId, clientId: G.clientId,
      layout: window.StageLayout ? window.StageLayout.probe() : null,
    };
    for (const p of parts) if (p.probe) safely(p, () => Object.assign(out, p.probe()));
    document.body.dataset.probe = JSON.stringify(out);
  }

  // ------------------------------------------------------------------ the seam
  // The Stage's one rule for a note's name is page-common's (the run sheet's own: record name, PC, cast, note title, else the
  // stem read as words, #950). Every person's name on the Stage goes through StagePage.nameOf.
  const { nameOf } = window.RunSheetPageCommon.names(() => G.model);

  window.StagePage = {
    dispatch: act,
    nameOf,
    nextId: () => `${G.clientId}-${G.seq + 1}`,
    model: () => G.model,
    settings: () => ({ ...G.settings }),
    state: () => G.state,
    session: () => G.session,
    // the session this page sends its actions for (End of night binds its draft to it)
    stateId: () => G.stateId,
    // the server this page is talking to (it changes when the server starts again)
    serverId: () => G.serverId,
    derived: () => RS.derive(G.model, G.state),
    // the focus-keeping redraw (redraw.js): what every part calls after a change
    render,
    drawing: RD.drawing,
    pressing: RD.pressing,
    focusTo: RD.focusTo,
    parts,
    getJson, note, esc, probe,
  };

  window.addEventListener('beforeunload', (ev) => {
    if (!G.pending.length) return;
    ev.preventDefault();
    ev.returnValue = '';
  });

  // ------------------------------------------------------------------ start
  async function start() {
    if (window.StageLayout) window.StageLayout.init();
    try {
      const { m, st } = await readBoth();
      takeModel(m);
      G.stateId = st.stateId;
      G.state = st.state;
      G.rev = st.rev;
      G.savedRev = st.rev;
      if (PROBE && params.get('stateId')) G.stateId = params.get('stateId'); // tests only: a page for another session
    } catch (e) {
      $('#detail').innerHTML = `<h2>The run sheet could not start</h2><p class="bad">${esc(e.message)}</p><p>Reload the page once the server is running.</p>`;
      if (PROBE) probeErrors.push(String(e.message));
      probe();
      return;
    }
    G.ready = true;
    render();
    listen();
    barHeight();
  }
  // The bar grows with its content on a narrow window (a door error adds a row); the page below follows it through --toph.
  // The notices bar under it is measured too (--noteh): a long notice (a fight naming everyone in it) wraps there and
  // the columns shrink to fit, never pushed off the screen.
  function barHeight() {
    if (typeof ResizeObserver === 'undefined') return;
    for (const [id, prop] of [['top', '--toph'], ['notices', '--noteh']]) {
      const bar = document.getElementById(id);
      if (!bar) continue;
      const set = () => document.documentElement.style.setProperty(prop, `${Math.ceil(bar.getBoundingClientRect().height)}px`);
      new ResizeObserver(set).observe(bar);
      set();
    }
  }
  // parts load after this file and push themselves in; the start waits for them
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
  else start();
}());
