/* The Blades in the Dark scoundrel sheet, live (#1064 Task 8): the player taps everything on their own sheet at the
   table, advances included. The taps are the approved prototype's (v4) renderPc handlers, ported as written; the sheet
   is redrawn by js/fitd-sheet.js (window.BladesSheet), the same module the build draws the static page with. What the
   prototype kept in one browser goes to the PC store instead (js/live-state.js: KV through /api/loadout, then this
   browser's copy, then the note), as every system's live sheet does. A sheet has one writer, its player, so the whole
   live part goes as one blob: the note's fields the table changes, tonight's load and items, Leech's bandolier and
   alchemicals, and `v: 1`; never the view (tab, an advance being taken, an open picker).
   The crew changes the sheet (plan call 4): the page reads the crew record every 20 s while it is visible, never while
   hidden, and never writes it: GET /api/crew, or with no live backend the crew sheet's copy in this browser. A record
   older than the crew note (a hand edit not yet reseeded) or none at all: the note's figures, from the island.
   The island `#fitd-live-data` holds { campaignId, pcSlug, live, model, playbookName, crewName, crew }
   (lib/templates/fitd/live-data.js). Pure parts are exported for Node tests; the page part runs only in a browser. */
(function (root) {
  'use strict';

  const node = typeof module !== 'undefined' && module.exports;
  const S = node ? require('./fitd-sheet.js') : root.BladesSheet;
  const Cl = node ? require('./fitd-client.js') : root.BladesClient;
  if (!S || !Cl) return;
  const { clone, isObj, intIn, text, has, entries, tap } = Cl;
  const POLL_MS = 20000;
  const TABS = ['play', 'gear', 'advance', 'life'];

  // The sheet's fields a player changes, all saved: the note's (its playbook aside) and tonight's.
  const LIVE_KEYS = ['alias', 'look', 'heritage', 'heritageDetail', 'background', 'backgroundDetail', 'vice', 'viceDetail',
    'stress', 'trauma', 'harm', 'healing', 'armor', 'abilities', 'veteran', 'friends', 'dots', 'xp', 'coin', 'stash',
    'projects', 'notes', 'load', 'used', 'bandolier', 'alch'];
  function blobOf(s) {
    const out = {};
    for (const k of LIVE_KEYS) if (s[k] !== undefined) out[k] = clone(s[k]);
    out.v = 1;
    return out;
  }

  // A blob from storage or the server made safe to draw, whatever it holds: numbers whole and in range, words from
  // their lists, text bounded as the sheet's boxes are (S.TEXT_MAX); anything else dropped. Only the fields the blob
  // has: a partial blob cleans to a partial state.
  const STRESS_TOP = 12, VET_SLOTS = 3, ITEM_BOXES = 3, BANDOLIER_USES = 3, CLOCK_TOP = 12;
  const MARKS = ['friend', 'rival', null];
  function cleanBlob(b, B, pbId) {
    if (!isObj(b)) return {};
    const C = B.common, P = pbId && has(B.playbooks, pbId) ? B.playbooks[pbId] : null, T = S.TEXT_MAX, out = {};
    for (const f of ['alias', 'look', 'heritageDetail', 'backgroundDetail', 'viceDetail', 'notes']) if (has(b, f)) out[f] = text(b[f], T[f]);
    const pick = (v, list) => (typeof v === 'string' && list.includes(v) ? v : null);
    if (has(b, 'heritage')) out.heritage = pick(b.heritage, C.heritages);
    if (has(b, 'background')) out.background = pick(b.background, C.backgrounds);
    if (has(b, 'vice')) out.vice = pick(b.vice, C.vices);
    if (has(b, 'stress')) out.stress = intIn(b.stress, 0, STRESS_TOP, 0);
    if (has(b, 'trauma')) out.trauma = [...new Set((Array.isArray(b.trauma) ? b.trauma : []).filter((t) => C.traumas.includes(t)))];
    if (has(b, 'harm')) {
      const h = isObj(b.harm) ? b.harm : {};
      const row = (l, n) => { const r = Array.isArray(h[l]) ? h[l] : []; return Array.from({ length: n }, (_, i) => text(r[i], T.harm)); };
      out.harm = { 3: row(3, 1), 2: row(2, 2), 1: row(1, 2) };
    }
    if (has(b, 'healing')) out.healing = intIn(b.healing, 0, 4, 0);
    if (has(b, 'armor')) { const a = isObj(b.armor) ? b.armor : {}; out.armor = { armor: a.armor === true, heavy: a.heavy === true, special: a.special === true }; }
    if (has(b, 'abilities')) {
      const circles = new Map((P ? P.abilities : []).map((a) => [a.name, a.circles]));
      out.abilities = Object.fromEntries(entries(b.abilities).filter(([k]) => circles.has(k)).map(([k, v]) => [k, intIn(v, 0, circles.get(k), 0)]));
    }
    if (has(b, 'veteran')) {
      out.veteran = (Array.isArray(b.veteran) ? b.veteran : []).slice(0, VET_SLOTS).map((p) => (isObj(p) && typeof p.from === 'string'
        && has(B.playbooks, p.from) && typeof p.name === 'string' ? { from: p.from, name: p.name.slice(0, 200) } : null));
    }
    if (has(b, 'friends')) out.friends = Object.fromEntries(entries(b.friends).filter(([k, v]) => k.length <= 200 && MARKS.includes(v)));
    if (has(b, 'dots')) {
      const d = isObj(b.dots) ? b.dots : {};
      out.dots = {};
      for (const acts of Object.values(C.actions)) for (const a of acts) { const k = a.toLowerCase(); out.dots[k] = intIn(has(d, k) ? d[k] : 0, 0, 4, 0); }
    }
    if (has(b, 'xp')) {
      const x = isObj(b.xp) ? b.xp : {};
      out.xp = { playbook: intIn(x.playbook, 0, 8, 0), insight: intIn(x.insight, 0, 6, 0), prowess: intIn(x.prowess, 0, 6, 0), resolve: intIn(x.resolve, 0, 6, 0) };
    }
    if (has(b, 'coin')) out.coin = intIn(b.coin, 0, 4, 0);
    if (has(b, 'stash')) out.stash = intIn(b.stash, 0, 40, 0);
    if (has(b, 'load')) out.load = S.LOADS.some(([k]) => k === b.load) ? b.load : null;
    if (has(b, 'used')) out.used = Object.fromEntries(entries(b.used).filter(([k]) => /^(pb|st):/.test(k) && k.length <= 200).map(([k, v]) => [k, intIn(v, 0, ITEM_BOXES, 0)]));
    if (has(b, 'bandolier')) { const r = Array.isArray(b.bandolier) ? b.bandolier : []; out.bandolier = [intIn(r[0], 0, BANDOLIER_USES, 0), intIn(r[1], 0, BANDOLIER_USES, 0)]; }
    if (has(b, 'alch')) out.alch = [...new Set((Array.isArray(b.alch) ? b.alch : []).filter((a) => P && (P.alchemicals || []).includes(a)))];
    if (has(b, 'projects')) {
      out.projects = (Array.isArray(b.projects) ? b.projects : []).map((p) => {
        if (!isObj(p)) return null;
        if (typeof p.id === 'string') {
          const size = intIn(p.size, 1, CLOCK_TOP, 4);
          const out = { kind: 'project', id: p.id.slice(0, 200), label: text(p.label, 200), size, filled: intIn(p.filled, 0, size, 0) };
          return p.added === true ? { ...out, added: true } : out;
        }
        return typeof p.text === 'string' ? { text: text(p.text, 2000) } : null;
      }).filter(Boolean);
    }
    return out;
  }

  const projectBase = (label) => String(label).toLowerCase().replace(/[^a-z0-9]+/g, '-');

  // The saved projects against the note's: one the player started (`added`) is the note's once its row is there. A row
  // of its name that no saved project has is its row too, whatever number its id was given (an earlier one of the same
  // name was removed before wrap-up, so the row took that one's id).
  function settleProjects(saved, inNote) {
    const rows = (inNote || []).filter((p) => p.id), noteIds = new Set(rows.map((p) => p.id));
    const taken = new Set(saved.map((p) => p.id).filter(Boolean));
    return saved.map((p) => {
      if (!p.added) return p;
      const row = noteIds.has(p.id) ? p : rows.find((r) => !taken.has(r.id) && projectBase(r.label) === projectBase(p.label));
      if (!row) return p;
      taken.add(row.id);
      const { added, ...rest } = p;
      return { ...rest, id: row.id };
    });
  }

  // The sheet's state: the note's (its model, the vault layer), the store's blob laid over it. The playbook is always
  // the note's. Projects merge by id: the blob saves the whole list, so one the note gained since (a change request
  // adds them; none is deleted live) is added after the saved ones, which keep their saved progress. A project the
  // player started (`added`) is new until the note has it: wrap-up writes it there, and from then it is the note's.
  function stateFrom(model, blob, B) {
    const note = S.pcState(model), saved = cleanBlob(blob, B, model.playbook);
    if (Array.isArray(saved.projects)) {
      const settled = settleProjects(saved.projects, note.projects), ids = new Set(settled.map((p) => p.id).filter(Boolean));
      saved.projects = [...settled, ...(note.projects || []).filter((p) => p.id && !ids.has(p.id))];
    }
    return { ...note, ...saved, playbook: model.playbook, view: 'sheet' };
  }

  // A project the player starts: its id made as the note's rows make theirs (lib/templates/fitd/clocks.js), so the row
  // wrap-up adds reads back with the same id. Null for a name with nothing in it.
  function newProject(projects, label, size) {
    const name = String(label || '').replace(/\s+/g, ' ').trim().slice(0, S.PROJECT_NAME_MAX);
    if (!name) return null;
    const base = projectBase(name), used = new Set(projects.map((p) => p.id).filter(Boolean));
    let id = base;
    for (let k = 2; used.has(id); k++) id = `${base}-${k}`;
    return { kind: 'project', id, label: name, size: S.PROJECT_SIZES.includes(size) ? size : 8, filled: 0, added: true };
  }

  // The crew figures that change a scoundrel's sheet, cleaned: Mastery and the upgrades.
  function cleanCrew(st) {
    const c = isObj(st) ? st : {};
    return { mastery: intIn(c.mastery, 0, 4, 0), upgrades: Object.fromEntries(entries(c.upgrades).map(([k, v]) => [k, intIn(v, 0, 4, 0)])) };
  }

  // The crew watch. o: crew (the island's: { key, note, type, state } or null), live, fetch, storage, onCrew(figures)
  // (called when they change), doc; clean (the cleaning of a record's state; default cleanCrew: Mastery and the
  // upgrades; the party board gives its own, js/fitd-party.js); for tests setInterval, clearInterval. Reads only.
  function createCrewWatch(o) {
    const si = o.setInterval || ((f, ms) => setInterval(f, ms));
    const ci = o.clearInterval || ((id) => clearInterval(id));
    const crew = o.crew;
    const clean = o.clean || cleanCrew;
    const seed = () => clean(crew && crew.state);
    let last = crew ? JSON.stringify(seed()) : null, timer = null;
    const give = (st) => { const j = JSON.stringify(st); if (j === last) return; last = j; o.onCrew(st); };
    function poll() {
      if (!crew) return;
      if (!o.live) {
        let kept = null;
        try { kept = JSON.parse(o.storage.getItem('fitd-crew:' + crew.key)); } catch (e) { kept = null; }
        give(isObj(kept) && kept.note === crew.note && isObj(kept.state) ? clean(kept.state) : seed());
        return;
      }
      Promise.resolve().then(() => o.fetch(`/api/crew?key=${encodeURIComponent(crew.key)}&note=${encodeURIComponent(crew.note)}`))
        .then((res) => res.json())
        .then((j) => give(isObj(j) && isObj(j.state) && !j.stale ? clean(j.state) : seed()))
        .catch(() => {});
    }
    // Every 20 s while the page is visible; none while hidden; one at once on coming back.
    function arm() {
      if (timer) { ci(timer); timer = null; }
      if (o.doc && o.doc.visibilityState === 'hidden') return;
      poll();
      timer = si(poll, POLL_MS);
    }
    function start() {
      if (!crew) return;
      if (o.doc && o.doc.addEventListener) o.doc.addEventListener('visibilitychange', arm);
      arm();
    }
    return { start, poll };
  }

  const api = { LIVE_KEYS, blobOf, cleanBlob, stateFrom, settleProjects, newProject, cleanCrew, createCrewWatch, POLL_MS };
  if (node) module.exports = api;
  root.BladesLive = api;

  // ------------------------------------------------------------------ the page
  if (typeof document === 'undefined' || typeof window === 'undefined') return;

  function mount() {
    const island = document.getElementById('fitd-live-data');
    const B = window.BLADES, LS = window.__liveState;
    const first = document.querySelector('.fitd-sheet > .bs');
    if (!island || !B || !LS || !first) return;
    let data;
    try { data = JSON.parse(island.textContent); } catch (e) { return; }
    if (!isObj(data) || !data.campaignId || !data.pcSlug || !isObj(data.model)) return;
    const host = first.parentElement, live = data.live === true, model = data.model, C = B.common, VET = S.VET;
    const crew = isObj(data.crew) ? data.crew : null;
    const pcStore = LS.createStore({ campaignId: data.campaignId, pcSlug: data.pcSlug, ...(live ? {} : { fetch: false }) });
    const viewKey = `fitd-pc-view:${data.campaignId}:${data.pcSlug}`;
    const view = Cl.store.get(viewKey, null);

    let s = stateFrom(model, pcStore.readCache(), B);
    if (TABS.includes(view)) s.tab = view;
    let crewNow = crew ? cleanCrew(crew.state) : null;
    let saved = JSON.stringify(blobOf(s));
    const effects = () => S.effectsFor(B, s, crew ? { type: crew.type, state: crewNow } : null, data.crewName);
    const attrOf = (a) => Object.keys(C.actions).find((k) => C.actions[k].map((x) => x.toLowerCase()).includes(a));

    // The text box a redraw must give back: a Who field, the notes, a harm cell, or a new project's name.
    const textBox = (a) => (!a || !host.contains(a) || !/^(INPUT|TEXTAREA)$/.test(a.tagName) ? null
      : a.id === 'bs-proj-name' ? '#bs-proj-name' : a.dataset.f ? `[data-f="${a.dataset.f}"]` : a.dataset.h ? `[data-h="${a.dataset.h}"]` : null);
    // A new project's name box: its words kept on the page (never saved) while the player picks a size.
    const projName = () => { const el = host.querySelector('#bs-proj-name'); if (el && s.projAdd) s.projAdd.label = el.value; return el ? el.value : ''; };
    function addProject() {
      const p = newProject(s.projects, projName(), s.projAdd && s.projAdd.size);
      if (!p) { Cl.toast('Give the project a name first'); return; }
      s.projects = [...s.projects, p]; s.projAdd = null; save();
    }
    const redraw = Cl.createRedraw({
      host, textBox,
      render: () => S.renderPc(s, B, { effects: effects(), playbookName: data.playbookName, refOpen: matchMedia('(min-width: 761px)').matches }),
    });
    const draw = redraw.draw;
    // The live part kept (this browser, and KV with the backend), when it changed.
    function persist() {
      const j = JSON.stringify(blobOf(s));
      if (j === saved) return;
      saved = j;
      pcStore.save(JSON.parse(j));
    }
    const save = () => { persist(); draw(); };

    host.addEventListener('click', (e) => {
      const b = e.target.closest('[data-k],[data-act],[data-item]');
      if (!b || !b.closest('.bs') || b.getAttribute('aria-disabled') === 'true') return;
      const k = b.dataset.k, i = Number(b.dataset.i), v = b.dataset.v, act = b.dataset.act, E = effects();
      const before = clone(s);
      const undo = () => { s = before; save(); };
      if (b.dataset.item) {
        const n = Number(b.dataset.n), linked = b.dataset.link === '1', cur = s.used[b.dataset.item] || 0;
        s.used[b.dataset.item] = linked ? (cur ? 0 : n) : tap(cur, i);
        if (b.dataset.item === 'st:armor' && !s.used['st:armor']) s.armor.armor = false;
        if (b.dataset.item === 'st:-heavy' && !s.used['st:-heavy']) s.armor.heavy = false;
      } else if (k === 'stress') s.stress = Math.min(E.stressMax, tap(s.stress, i));
      else if (k === 'trauma') {
        if (s.trauma.includes(v)) s.trauma = s.trauma.filter((t) => t !== v);
        else if (s.trauma.length < E.traumaMax) { s.trauma.push(v); if (s.stress >= E.stressMax) { s.stress = 0; Cl.toast(`${v}: trauma taken, stress cleared`, undo); } }
      } else if (k === 'coin') s.coin = tap(s.coin, i);
      else if (k === 'stash') s.stash = tap(s.stash, i);
      // Vigorous: its segments are filled for good, and the ticks are counted past them
      else if (k === 'healing') { const f = Math.min(4, E.healingFilled || 0); s.healing = Math.max(0, tap(Math.min(4, s.healing + f), i) - f); }
      else if (k && k.startsWith('armor-')) { const a = k.slice(6); s.armor[a] = !s.armor[a]; }
      else if (k && k.startsWith('xp-')) { const a = k.slice(3); s.xp[a] = tap(s.xp[a], i); }
      else if (k && k.startsWith('proj-')) { const p = s.projects[Number(k.slice(5))]; p.filled = tap(p.filled, i); }
      else if (k && k.startsWith('band-')) { const n = Number(k.slice(5)); s.bandolier[n] = tap(s.bandolier[n], i); }
      else if (k === 'alch') s.alch = s.alch.includes(v) ? s.alch.filter((x) => x !== v) : [...s.alch, v];
      else if (k === 'heritage' || k === 'background' || k === 'vice') {
        const grp = b.closest('.opts');
        // a phone opens a list with a choice made first: a tap on the closed list shows its choices
        if (matchMedia('(max-width: 760px)').matches && grp.querySelector('button.on') && !grp.classList.contains('editing')) { grp.classList.add('editing'); return; }
        s[k] = s[k] === v ? null : v;
      } else if (k === 'friend') s.friends[v] = s.friends[v] === b.dataset.m ? null : b.dataset.m;
      else if (k === 'ab') {
        const was = s.abilities[v] || 0, now = tap(was, i);
        s.abilities[v] = now;
        if (now > was) {
          if (s.adv === 'playbook') { s.xp.playbook = 0; s.adv = null; }
          if (v !== VET) Cl.toast(`${v}: taken`, undo);
        }
        if (v === VET) Cl.vetCircles(B, 'pc', s, was, now, undo);
      } else if (Cl.vetClick(B, 'pc', s, act, b, undo)) { /* handled */ } else if (k === 'dot') {
        if (i === 3 && !E.mastery) { Cl.toast('The fourth dot needs the crew\'s Mastery upgrade'); return; }
        const was = s.dots[v] || 0; s.dots[v] = tap(was, i);
        const attr = attrOf(v).toLowerCase();
        if (s.dots[v] > was && s.adv === attr) { s.xp[attr] = 0; s.adv = null; Cl.toast(`${S.cap(v)} advanced`, undo); }
      } else if (act === 'advance') { s.adv = v; Cl.toast(v === 'playbook' ? 'Choose a new ability: the open ones are outlined' : `Add a dot to a ${S.cap(v)} action`); }
      else if (act === 'heal') {
        const next = { 3: [''], 2: ['', ''], 1: ['', ''] };
        for (const l of [3, 2]) for (const t of s.harm[l].filter(Boolean)) { const row = next[l - 1], j = row.findIndex((x) => !x); if (j !== -1) row[j] = t; }
        s.harm = next; s.healing = 0;
      } else if (act === 'clear-heal') { s.healing = 0; s.newHarm = false; }
      else if (act === 'keep-heal') s.newHarm = false;
      else if (act === 'load') { s.load = v; s.armor.armor = false; s.armor.heavy = false; }
      else if (act === 'endscore') { s.load = null; s.used = {}; s.armor.armor = false; s.armor.heavy = false; }
      else if (act === 'tab') { s.tab = v; Cl.store.set(viewKey, v); draw(); Cl.scrollToTabs(host); return; }
      else if (act === 'tpick') s.traumaOpen = !s.traumaOpen;
      else if (act === 'proj-open') { s.projAdd = { open: true, size: 8, label: '' }; draw(); const el = host.querySelector('#bs-proj-name'); if (el) el.focus(); return; }
      else if (act === 'proj-size') { projName(); s.projAdd.size = Number(v); draw(); return; }
      else if (act === 'proj-cancel') { s.projAdd = null; draw(); return; }
      else if (act === 'proj-add') { addProject(); return; }
      else if (act === 'proj-del') { const p = s.projects[i]; if (!p || !p.added) return; s.projects = s.projects.filter((_, j) => j !== i); Cl.toast(`${p.label}: removed`, undo); }
      else return;
      save();
    });
    // A text box's words are saved when it changes, and again when it is left: a redraw gives back a box being typed
    // in as a new element, which may then fire no change of its own. The same words saved twice send nothing.
    function saveBox(t) {
      if (!t || !t.closest || !t.closest('.bs') || !textBox(t)) return;
      if (t.id === 'bs-proj-name') { projName(); return; }
      if (t.dataset.f) { if (s[t.dataset.f] !== t.value) { s[t.dataset.f] = t.value; persist(); } return; }
      const [l, j] = t.dataset.h.split('-'), had = s.harm[l][Number(j)], now = t.value.trim();
      if (had === now) return;
      s.harm[l][Number(j)] = now;
      if (!had && now && s.healing > 0) s.newHarm = true;
      save();
    }
    host.addEventListener('change', (e) => saveBox(e.target));
    host.addEventListener('focusout', (e) => saveBox(e.target));
    host.addEventListener('keydown', (e) => { if (e.key === 'Enter' && e.target.id === 'bs-proj-name') { e.preventDefault(); addProject(); } });
    Cl.keyActivate(host);
    Cl.pinOnSheetPage();

    const storage = { getItem: (key) => { try { return localStorage.getItem(key); } catch (e) { return null; } } };
    const watch = createCrewWatch({
      crew, live, storage, doc: document, fetch: (...a) => window.fetch(...a),
      onCrew: (st) => { crewNow = st; redraw.drawSoon(); },
    });
    // with no backend, the crew sheet in another tab of this browser shows at once
    if (crew && !live) addEventListener('storage', (e) => { if (e.key === 'fitd-crew:' + crew.key) watch.poll(); });

    draw();
    document.documentElement.classList.add('fitd-live-active');
    watch.start();
    // KV, when it has this sheet, over this browser's copy; this phone's view stays
    if (live) {
      pcStore.hydrate((remote) => {
        const keep = { tab: s.tab, adv: s.adv, traumaOpen: s.traumaOpen, vetOpen: s.vetOpen, vetSrc: s.vetSrc, newHarm: s.newHarm, projAdd: s.projAdd };
        s = { ...stateFrom(model, remote, B), ...keep };
        saved = JSON.stringify(blobOf(s));
        redraw.drawSoon();
      });
    }
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', mount);
  else mount();
})(typeof window !== 'undefined' ? window : globalThis);
