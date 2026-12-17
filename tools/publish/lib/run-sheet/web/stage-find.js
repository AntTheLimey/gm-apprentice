// The Stage's Find, Pinned and Maps-and-handouts lists, the note that reads on the right, and the one-line Note box (the
// Stage plan, Task 12), a part of stage-main.js. Find lists tonight's people first: with nothing typed, the people tonight
// is about (record-rank.js tonightPeople); typed, tonight's people and places, then anything the vault search adds. A
// hit is one chip: a picture, its name and kind, ☆/★ (pin for tonight) and +/− (in the scene or not). The name opens
// the note in the right column, over Tonight, with ← Tonight to go back; any `a[data-note]` link anywhere does the same,
// Read mode's too (the page goes back to Table). Every control shows the
// state it is in and what a click does: + Add to scene / − Remove, ⤢ Show over everything / ■ Take it down (the note's
// picture over every panel, stage-overlay.js), ☆ Pin for tonight / ★ Pinned · Unpin; a Maps and handouts hit's In scene puts
// it behind the scene chosen. A Keeper-only result is marked with the system's word (Keeper in CoC, GM elsewhere) and never offers Show (the server holds it back as well).
// Find's typed results close on a click outside Find and the note it opened, on Escape, and on opening a hit.
// The scene acted on is the selected one (`StagePage.selected()`); a prep scene's package is seeded first. "+ name (new)"
// adds someone made up at the table, `new:Name`. A place's + makes a scene there (`StageScenes.makeAt`).
(function () {
  'use strict';
  const P = window.StagePage;
  const RS = window.RunSheetState;
  const esc = P.esc;
  const $ = (s) => document.querySelector(s);
  const UI = { q: '', hits: [], busy: false, err: '', ticket: 0, open: null, openTicket: 0, hl: -1, moreMaps: false };
  const seen = new Map(); // path -> what a vault search said of it

  const M = () => P.model() || {};
  const S = () => P.state() || {};
  const SC = () => window.StageScenes;
  const PICFILE = /\.(jpe?g|png|webp|gif|svg|avif)$/i;
  const stem = (p) => String(p || '').split('/').pop().replace(/\.md$/i, '');
  const isNew = (p) => typeof p === 'string' && p.startsWith('new:');
  const picUrl = (p) => `/vault/${String(p).split('/').map(encodeURIComponent).join('/')}`;
  const PEOPLE = new Set(['People', 'Creatures']);
  const sel = () => (P.selected ? P.selected() : null);
  const pins = () => (S().pins || []).filter((p) => typeof p === 'string');

  // ------------------------------------------------------------------ what a path is
  const castOf = (p) => (M().cast || []).find((c) => c.note === p) || null;
  const pcOf = (p) => (M().pcs || []).find((c) => c.note === p) || null;
  const noteKeeper = new Map(); // path -> what /api/note said (keeper or not) once the note was opened
  const asked = new Set();
  // { path, name, kind, portrait, keeper, map, type, sure }. `sure` is false until the model, a search or the note itself
  // vouched for the path; an unsure path is taken for Keeper's (never offered as Show) and looked up once.
  function infoOf(p) {
    if (isNew(p)) return { path: p, name: p.slice(4), kind: 'People', portrait: null, keeper: false, map: false, type: 'new', sure: true };
    const m = M();
    const v = seen.get(p);
    const c = castOf(p);
    const pc = pcOf(p);
    const place = (m.placeKeys || {})[p] ? ((m.placeNotes || {})[p] || {}) : null;
    const mapNote = (m.mapNotes || {})[p] || null;
    const doc = mapNote || (m.docNotes || {})[p] || null;
    const isMap = Boolean(mapNote) || (m.showableMaps || []).includes(p);
    const pic = PICFILE.test(p);
    let kind = v ? v.kind : null;
    if (!kind) {
      if (pc || (c && c.type !== 'creature')) kind = 'People';
      else if (c) kind = 'Creatures';
      else if (place) kind = 'Places';
      else if (isMap) kind = 'Maps';
      else if (pic || (m.showablePics || []).includes(p)) kind = 'Pictures';
      else if (doc) kind = 'Documents and handouts';
      else kind = 'Other';
    }
    const name = (v && v.name) || (pc && pc.name) || (c && c.name) || (place && place.name) || (doc && doc.name) || P.nameOf(p);
    const portrait = (v && v.portrait) || (pc && pc.portrait) || (c && c.portrait) || (place && place.portrait) || (doc && doc.portrait) || (pic ? p : null);
    const vouched = Boolean(v || c || pc || place || doc || noteKeeper.has(p) || (m.showablePics || []).includes(p));
    let keeper = true;
    if (v) keeper = v.keeper === true;
    else if (noteKeeper.has(p)) keeper = noteKeeper.get(p);
    else if (pc || place) keeper = false;
    else if (c || doc) keeper = ((c || doc).withheld === true);
    else if ((m.showablePics || []).includes(p)) keeper = false;
    if (!vouched) lookup(p);
    return { path: p, name, kind, portrait: portrait || null, keeper, map: isMap || Boolean(v && v.map), type: (v && v.type) || '', sure: vouched };
  }
  // The search, once, for a path nothing here knows (a pin after a reload, a link in Read).
  function lookup(p) {
    if (asked.has(p)) return;
    asked.add(p);
    P.getJson(`/api/search?q=${encodeURIComponent(stem(p).replace(/_/g, ' '))}`).then((r) => {
      const hit = ((r && r.hits) || []).find((h) => h.path === p);
      if (hit) { seen.set(p, hit); P.render(); }
    }).catch(() => { /* stays unsure: never offered to the players */ });
  }
  const isPerson = (it) => PEOPLE.has(it.kind);
  // What the Show button may offer: only what the players' view itself would put up. The server answers that
  // (`/api/showable`, players.js's own decision with the current Keeper set), once per path; until it has answered,
  // and for anything Keeper's, vouched for by nobody or a GM half, there is no Show.
  const eligible = new Map(); // path -> true | false | 'asking'
  function showable(it, withheld) {
    if (isNew(it.path)) return true;
    if (!it.sure || it.keeper || withheld || /\bGM\b/.test(it.name) || /\(GM\)/i.test(it.path)) return false;
    const got = eligible.get(it.path);
    if (got === undefined) {
      eligible.set(it.path, 'asking');
      P.getJson(`/api/showable?path=${encodeURIComponent(it.path)}`).then((r) => { eligible.set(it.path, Boolean(r && r.ok)); P.render(); }).catch(() => { eligible.delete(it.path); });
    }
    return got === true;
  }

  // ------------------------------------------------------------------ the scene it acts on
  function inScene(p) {
    const key = sel();
    if (!key) return false;
    const c = SC().scene(key);
    if (c) return [].concat(c.people, c.things, c.pcs).includes(p);
    const m = SC().model(key);
    return Boolean(m) && ((m.people || []).some((x) => x.note === p) || [].concat(m.things || [], m.maps || [], m.handouts || []).includes(p));
  }
  // Every scene edit goes through StageScenes.act (it seeds a prep scene, then dispatches).
  const act = (a) => SC().act(a);
  function needScene() {
    if (sel()) return false;
    P.note('Choose a scene first, then +.', { id: 'find-no-scene' });
    return true;
  }
  // + on a person with no scene chosen (the prototype's rule): a scene at their last known place from the record
  // (`record.peopleAt`), made at the table and chosen, so the + lands there; with no known place, the notice
  function atLastPlace(p) {
    if (sel() || !isPerson(infoOf(p))) return false;
    const last = ((M().record || {}).peopleAt || {})[p];
    return typeof last === 'string' && last ? Boolean(SC().makeAt(last)) : false;
  }
  function addTo(p) {
    if (!atLastPlace(p) && needScene()) return;
    const it = infoOf(p);
    const key = sel();
    const made = SC().made(key);
    // adding is not showing: on a scene that is up, a person comes in hidden and the GM Shows them on their own
    if (isPerson(it) && SC().isUp(key)) act({ type: 'sceneHide', key, note: p, hidden: true, made });
    act({ type: 'sceneAdd', key, note: p, kind: isPerson(it) ? 'person' : 'thing', made });
  }
  function removeFrom(p) {
    if (needScene()) return;
    const key = sel();
    act({ type: 'sceneRemove', key, note: p, made: SC().made(key) });
  }
  function shownNow(p) {
    const key = sel();
    const panel = key ? (S().panels || {})[key] : null;
    if (!panel) return false;
    return (panel.people || []).includes(p) || panel.backdrop === p;
  }
  function toggleShow(p) {
    if (needScene()) return;
    const key = sel();
    const it = infoOf(p);
    const made = SC().made(key);
    const panel = (S().panels || {})[key];
    if (isPerson(it)) {
      const up = SC().isUp(key);
      if (shownNow(p)) { act(up ? { type: 'sceneHide', key, note: p, hidden: true, made } : { type: 'show', key, group: key, note: p, on: false }); return; }
      // this one person only: a scene not up gets a panel with them alone (▶ is the only way the whole scene goes up)
      if (!inScene(p)) act({ type: 'sceneAdd', key, note: p, kind: 'person', made });
      const c = SC().scene(key);
      if (c && c.hidden.includes(p)) act({ type: 'sceneHide', key, note: p, hidden: false, made });
      act({ type: 'show', key, group: key, note: p, on: true });
      return;
    }
    // the panel's own backdrop (show.js), so Show puts it on the players' screen at once, the scene up or not
    act({ type: 'backdrop', key, group: key, note: panel && panel.backdrop === p ? null : p });
  }
  const togglePin = (p) => P.dispatch({ type: 'pin', note: p, on: !pins().includes(p) });

  // ------------------------------------------------------------------ the chip
  // the system's word (K1): Keeper in Call of Cthulhu, GM in every other system
  const gmWord = () => (M().rules && M().rules.family === 'coc' ? 'Keeper' : 'GM');
  const kindLabel = (it) => `${it.keeper ? `${gmWord()} · ` : ''}${it.kind}`;
  function addBtn(it, big = false) {
    const p = esc(it.path);
    const where = sel() ? SC().name(sel()) : 'scene';
    if (it.kind === 'Places' && !isNew(it.path)) {
      return `<button type="button" ${big ? 'id="nvAdd" ' : ''}class="add" data-newscene="${p}" title="A new scene at this place, made at the table (the players see nothing yet)" aria-label="New scene at ${esc(it.name)}">${big ? '+ New scene here' : '+'}</button>`;
    }
    if (inScene(it.path)) {
      return `<button type="button" ${big ? 'id="nvAdd" ' : ''}class="add on" data-unadd="${p}" title="Take out of ${esc(where)}" aria-label="Remove ${esc(it.name)} from ${esc(where)}">${big ? `− Remove from ${esc(where)}` : '−'}</button>`;
    }
    return `<button type="button" ${big ? 'id="nvAdd" ' : ''}class="add" data-add="${p}" title="Add to ${esc(where)}" aria-label="Add ${esc(it.name)} to ${esc(where)}">${big ? `+ Add to ${esc(where)}` : '+'}</button>`;
  }
  function pinBtn(it, big = false) {
    const on = pins().includes(it.path);
    const p = esc(it.path);
    return `<button type="button" ${big ? 'id="nvPin" ' : ''}class="pinb${on ? ' on' : ''}" data-pin="${p}" aria-pressed="${on}" title="${on ? 'Pinned for tonight. Click to unpin' : 'Not pinned. Click to pin for tonight'}" aria-label="${on ? 'Unpin' : 'Pin'} ${esc(it.name)}">${big ? (on ? '★ Pinned · Unpin' : '☆ Pin for tonight') : (on ? '★' : '☆')}</button>`;
  }
  // Maps and handouts' In scene: the picture behind the scene chosen (⤢ on its picture shows it over everything instead)
  function showBtn(it) {
    if (!showable(it, false)) return '';
    const on = shownNow(it.path);
    const p = esc(it.path);
    return `<button type="button" class="showb${on ? ' on' : ''}" data-show="${p}" aria-pressed="${on}" title="${on ? 'Behind the scene chosen. Click to take it down' : 'Put it up behind the scene chosen, on the players\' screen'}">${on ? '■ Take it down' : 'In scene'}</button>`;
  }
  function chip(it, { show = false, hl = false } = {}) {
    const pic = it.portrait ? `<img class="pic" src="${esc(picUrl(it.portrait))}" alt="">` : '<span class="pic"></span>';
    return `<div class="fchip${isPerson(it) ? ' person' : ''}${it.keeper ? ' keeper' : ''}${hl ? ' hl' : ''}" data-hit="${esc(it.path)}">${pic}<button type="button" class="fn" data-open="${esc(it.path)}" title="Read the note here">${esc(it.name)}<br><span class="fk">${esc(kindLabel(it))}</span></button>${pinBtn(it)}${show ? showBtn(it) : ''}${addBtn(it)}</div>`;
  }

  // ------------------------------------------------------------------ Find
  // tonight's findables: the Plan's cast, the PCs, the known places
  function findables() {
    const m = M();
    const cast = (m.cast || []).filter((c) => c.type !== 'pc' && c.note);
    return cast.concat((m.pcs || []).map((x) => ({ note: x.note, name: x.name })))
      .concat(Object.keys(m.placeKeys || {}).map((note) => ({ note, name: P.nameOf(note), aliases: ((m.placeNotes || {})[note] || {}).aliases || [] })));
  }
  // with nothing typed: the people tonight is about (record-rank.js tonightPeople), nearest the crew first
  function tonightsPeople() {
    const RR = window.RunSheetRecordRank;
    if (!RR || !RR.tonightPeople) return [];
    const TS = window.StageThreads;
    const where = TS && TS.crewPlace ? TS.crewPlace() : null;
    const upKeys = SC() ? (M().scenes || []).map((s) => s.key).filter((k) => SC().isUp(k)) : [];
    // the people live now (final review, Minor 2): every scene up, Plan's or made at the table, and who it shows
    const liveKeys = SC() ? [...new Set(upKeys.concat(Object.keys(S().scenes || {}), Object.keys(S().panels || {})))].filter((k) => SC().isUp(k)) : [];
    const live = RR.liveNotes ? RR.liveNotes(S(), liveKeys) : [];
    return RR.tonightPeople(M(), { where, upKeys, live, max: 12 });
  }
  function tonight(q) {
    if (!q) return tonightsPeople().map(infoOf);
    return RS.castSearch(findables(), q, 8).map((c) => infoOf(c.note));
  }
  // Enter with no highlight (the old page's rule, FM.enterChoice, one with the Add box and Move them): the first hit its
  // words truly name (a word start of its name, a whole alias, a near typo), tonight's first, then the vault's; never one
  // found only by words inside an alias. Null when none: the arrows pick any hit.
  function enterPick() {
    const FM = window.RunSheetFightMath;
    const q = UI.q.trim();
    if (!FM || !FM.enterChoice || !q) return null;
    const shown = new Set(hitPaths());
    const mine = FM.enterChoice(findables(), q, RS.castSearch, 8);
    if (mine && shown.has(mine.note)) return mine.note;
    const vault = findRows().vault.map((x) => ({ note: x.path, name: x.name }));
    const other = FM.enterChoice(vault, q, (c) => c, vault.length);
    return other && shown.has(other.note) ? other.note : null;
  }
  function findRows() {
    const q = UI.q.trim();
    const mine = tonight(q);
    const have = new Set(mine.map((x) => x.path));
    const rest = (q ? UI.hits : []).filter((h) => !have.has(h.path)).map((h) => infoOf(h.path));
    return { tonight: mine, vault: rest };
  }
  function drawFind() {
    const el = $('#findRows');
    if (!el) return;
    const q = UI.q.trim();
    const { tonight: a, vault: b } = findRows();
    let h = '';
    // the arrow keys' highlight: one count over both lists, in the order they are drawn
    if (a.length) h += `<div class="flab">${q ? 'Tonight' : 'Tonight\'s people'}</div>${a.map((x, i) => chip(x, { hl: i === UI.hl })).join('')}`;
    if (b.length) h += `<div class="flab">From the vault</div>${b.map((x, i) => chip(x, { hl: a.length + i === UI.hl })).join('')}`;
    if (UI.busy) h += '<p class="none">Searching…</p>';
    else if (UI.err) h += `<p class="none bad">${esc(UI.err)}</p>`;
    else if (q && !a.length && !b.length) h += '<p class="none">Nothing by that name.</p>';
    else if (!q && !a.length) h += '<p class="none" id="findNone">Nobody is tied to tonight yet: type a name above to find anyone.</p>';
    if (q) {
      const np = `new:${q}`;
      h += inScene(np)
        ? `<div class="fchip new" data-hit="${esc(np)}"><span class="pic"></span><span class="fn">${esc(q)}<br><span class="fk">someone new, in this scene</span></span><button type="button" class="add on" data-unadd="${esc(np)}" title="Take out of the scene" aria-label="Remove ${esc(q)}">−</button></div>`
        : `<button type="button" class="pill addnew" data-new="${esc(q)}" title="Someone made up at the table: on the scene by name; wrap-up can make the note">+ ${esc(q)} (new)</button>`;
    }
    if (el.dataset.drawn !== h) {
      el.innerHTML = h;
      el.dataset.drawn = h;
      const lit = el.querySelector('.fchip.hl');
      if (lit) lit.scrollIntoView({ block: 'nearest' });
    }
  }
  // The hits as drawn, tonight's then the vault's: what the arrow keys walk through and Enter opens.
  const hitPaths = () => { const r = findRows(); return r.tonight.concat(r.vault).map((x) => x.path); };
  function stepHighlight(by) {
    const n = hitPaths().length;
    if (!n) return;
    UI.hl = UI.hl < 0 ? (by > 0 ? 0 : n - 1) : (UI.hl + by + n) % n;
    drawFind();
    P.probe();
  }
  async function search() {
    const q = UI.q.trim();
    const ticket = ++UI.ticket;
    UI.err = '';
    if (!q) { UI.hits = []; UI.busy = false; drawFind(); P.probe(); return; }
    UI.busy = true;
    drawFind();
    P.probe();
    let hits = [];
    try {
      const j = await P.getJson(`/api/search?q=${encodeURIComponent(q)}`);
      hits = Array.isArray(j.hits) ? j.hits : [];
    } catch (e) {
      if (ticket !== UI.ticket) return;
      UI.err = 'The vault search did not answer.';
    }
    if (ticket !== UI.ticket) return;
    for (const h of hits) seen.set(h.path, h);
    UI.hits = hits;
    UI.busy = false;
    drawFind();
    P.probe();
  }

  // ------------------------------------------------------------------ Pinned, Maps and handouts
  function drawPins() {
    const el = $('#pins');
    if (!el) return;
    const list = pins();
    const h = list.length ? list.map((p) => chip(infoOf(p))).join('') : '<p class="none">☆ a note to pin it here for the night.</p>';
    if (el.dataset.drawn !== h) { el.innerHTML = h; el.dataset.drawn = h; }
  }
  // Tonight's (#1102): the Plan's handouts, the pictures it shows that are no scene's own picture (each goes up with its
  // scene), and the maps tonight's scenes reach: a scene's own `maps`, its place's maps and the nearest place above's,
  // and the maps the Plan links. Every other map the players may be shown waits under More maps, folded.
  function tonightMaps(m) {
    const out = new Set();
    const groups = m.mapGroups || {};
    const take = (g) => { for (const e of [].concat((g && g.place) || [], (g && g.up) || [], (g && g.plan) || [])) for (const n of [e && e.note, e && e.player]) if (n) out.add(n); };
    take(groups['']);
    for (const sc of m.scenes || []) {
      for (const x of sc.maps || []) out.add(x);
      if (sc.place) take(groups[sc.place]);
    }
    for (const b of m.beats || []) for (const p of [b.place, ...(b.spots || []).map((x) => x && x.note)]) if (p) take(groups[p]);
    return out;
  }
  function drawHandouts() {
    const el = $('#handouts');
    if (!el) return;
    const m = M();
    const backdrops = new Set((m.scenes || []).map((sc) => sc && sc.backdrop).filter(Boolean));
    const near = tonightMaps(m);
    // a map that is a scene's own picture goes up with its scene, as a picture does
    const maps = (m.showableMaps || []).filter((p) => !backdrops.has(p));
    const paths = [...new Set([].concat((m.handouts || []).map((x) => x.note).filter(Boolean), (m.showablePics || []).filter((p) => !backdrops.has(p)), maps.filter((p) => near.has(p))))];
    const more = maps.filter((p) => !near.has(p) && !paths.includes(p));
    const fold = more.length ? `<details class="moremaps" id="moreMaps"${UI.moreMaps ? ' open' : ''}><summary class="lab">More maps (${more.length})</summary>${more.map((p) => chip(infoOf(p), { show: true })).join('')}</details>` : '';
    const h = paths.length || fold ? paths.map((p) => chip(infoOf(p), { show: true })).join('') + fold : '<p class="none">None tonight.</p>';
    if (el.dataset.drawn !== h) { el.innerHTML = h; el.dataset.drawn = h; }
  }
  // the fold stays as the GM left it across redraws
  document.addEventListener('toggle', (e) => { if (e.target && e.target.id === 'moreMaps') { UI.moreMaps = e.target.open; const el = $('#handouts'); if (el) el.dataset.drawn = ''; } }, true);

  // ------------------------------------------------------------------ the note on the right
  function openNote(p) {
    if (!p) return;
    if ($('#read') && !$('#read').hidden && $('#mStage')) $('#mStage').click();
    if ($('#grid') && $('#grid').classList.contains('rfold') && $('#runfold')) $('#runfold').click();
    const ticket = ++UI.openTicket;
    const info = infoOf(p);
    UI.open = { path: p, loaded: false, withheld: false, type: '' };
    drawNote();
    P.probe();
    const done = (fn) => { if (ticket !== UI.openTicket || !UI.open) return; fn(UI.open); drawNote(); P.probe(); };
    // a picture or a map's picture is no note: it shows itself, here
    if (PICFILE.test(p)) { done((o) => { o.loaded = true; o.pic = p; o.html = ''; o.name = info.name; o.type = 'picture'; }); return; }
    P.getJson(`/api/note?path=${encodeURIComponent(p)}`).then((n) => {
      done((o) => { o.loaded = true; o.name = n.name; o.type = n.type || ''; o.withheld = Boolean(n.withheld); noteKeeper.set(p, n.keeper === true || n.withheld === true); o.pic = n.portrait || null; o.html = n.html || ''; o.connectionsHtml = n.connectionsHtml || ''; o.location = n.location || null; });
    }).catch((e) => {
      done((o) => { o.loaded = true; o.failed = String((e && e.message) || e); o.name = info.name; });
    });
  }
  function closeNote() {
    UI.open = null;
    UI.openTicket++;
    drawNote();
    P.probe();
  }
  // A person's own location field, as the note says it (spec 3.29): read-only, and it can be stale
  const noteLink = (p, words) => `<a data-note="${esc(p)}">${esc(words)}</a>`;
  function lastAt(loc) {
    if (!loc || !loc.name) return '';
    return `<p class="nvlast">The note says: last at ${loc.path ? noteLink(loc.path, loc.name) : esc(loc.name)}</p>`;
  }
  // A note's connections (spec 3.12, #915, #1022): the player site's own section, drawn by the site's renderer on the
  // server (lib/templates/connections.js, the vault's tree, web or cards) with the GM's whole view, so a tie the site
  // keeps back (gm_only) shows here, marked "GM-only", and never in the players' view. The site's own script
  // (/cx/connections.js, js/connections.js) turns the lists into tabs and the layout once the note is on the page; a
  // link in it is `#note=<path>` and opens that note in the panel (the click handler below).
  const connectionsHTML = (o) => o.connectionsHtml || '';
  // the site's script is loaded once (/cx/connections.js, in stage.html) and draws each section it is asked to
  function drawConnections() {
    if (window.GmConnections && $('#noteView .cx')) window.GmConnections.init();
  }
  // The static part (the words and the picture) is drawn once per opening; the buttons again at every render.
  // What the right column shows is one chooser's (stage-fight-host.js StageRight: a note, then a fight's cut, then
  // Tonight), so a note opened mid-fight covers the cut and its back button returns to it.
  const right = () => { if (window.StageRight) window.StageRight.apply(); else if ($('#cards')) $('#cards').hidden = Boolean(UI.open); };
  function drawNote() {
    const el = $('#noteView');
    if (!el) return;
    const o = UI.open;
    el.hidden = !o;
    if (!o) { el.innerHTML = ''; el.dataset.drawn = ''; right(); return; }
    const it = infoOf(o.path);
    const head = `<div class="nvhead"><button type="button" class="pill" id="nvBack">← Tonight</button><span class="fk">${esc(it.keeper || o.withheld ? `${gmWord()} · ` : '')}${esc(o.type || it.kind)}${o.withheld ? ' · withheld from players' : ''}</span></div>`;
    const key = `${o.path}|${o.loaded}|${o.failed || ''}`;
    if (el.dataset.drawn !== key) {
      el.dataset.drawn = key;
      el.innerHTML = `${head}<h3 class="nvname">${esc(o.name || it.name)}</h3><div class="nvbtns" id="nvBtns"></div>`
        + (!o.loaded ? '<p class="none">Opening…</p>' : o.failed ? `<p class="bad">That note could not be opened (${esc(o.failed)}).</p>` : `${lastAt(o.location)}${o.pic ? `<img class="nvpic" data-ovnote="${esc(PICFILE.test(o.path) ? '' : o.path)}" src="${esc(picUrl(o.pic))}" alt="">` : ''}<div class="nvbody">${o.html || ''}</div>${connectionsHTML(o)}`);
      el.scrollTop = 0;
      drawConnections();
    }
    const b = $('#nvBtns');
    if (b) {
      // + Add to the scene, and the note's own picture over everything (stage-overlay.js fills #nvShowSlot): two plain acts
      const html = `${addBtn(it, true)}<span id="nvShowSlot"></span>${pinBtn(it, true)}`;
      if (b.dataset.drawn !== html) { b.innerHTML = html; b.dataset.drawn = html; }
      if (window.StageOverlay) window.StageOverlay.refresh();
    }
    right();
  }

  // ------------------------------------------------------------------ input
  // Where a note typed in the Note box belongs (3.6): the running fight's scene, else the scene selected (a hub place
  // sends its beat and itself, any other scene its own key as the beat), else no scene (Tonight's "Not under a scene").
  // A scene that is not the Plan's and has no beat yet gets its improvised beat first, quietly, as placing a PC there
  // does, so the record files the note under the scene and never as a beat the Plan lost.
  function jotAt() {
    const s = P.state() || {};
    const f = s.fight;
    const key = (f && ((typeof f.scene === 'string' && f.scene) || f.beat)) || (SC() ? SC().selected() : null);
    if (!key) return { beat: null, spot: null };
    const RSt = window.RunSheetStage;
    const at = RSt.placeOfKey(key);
    const title = SC() ? SC().name(key) : '';
    if (!RSt.isPlanKey(key) && !(s.improvised || []).some((i) => i.key === key)) {
      const place = SC() ? SC().place(key) : null;
      P.dispatch({ type: 'improvise', key, title: title || 'A scene', ...(place ? { place } : {}), quiet: true });
    }
    return { ...at, ...(title ? { title } : {}) };
  }
  const input = () => $('#findIn');
  document.addEventListener('input', (e) => {
    if (e.target.id !== 'findIn') return;
    UI.q = e.target.value;
    UI.hl = -1;
    search();
  });
  document.addEventListener('focusin', (e) => { if (e.target.id === 'findIn') e.target.select(); });
  // Find's typed results are a dropdown: they close (the box cleared, tonight's people back) on a click outside Find and the
  // note it opened, on Escape (below) and on opening a hit
  function closeFind() {
    if (!UI.q) return;
    UI.q = '';
    UI.hl = -1;
    const box = input();
    if (box) box.value = '';
    search();
  }
  document.addEventListener('click', (e) => {
    if (!UI.q || (e.target.closest && e.target.closest('#find, #noteView'))) return;
    closeFind();
  });
  document.addEventListener('keydown', (e) => {
    if (e.target.id === 'findIn' && e.key === 'Escape' && !e.isComposing) { e.target.value = ''; UI.q = ''; UI.hl = -1; e.target.blur(); search(); return; }
    // Find's keys (spec 5.10): the arrows move a highlight through the hits, Enter opens the highlighted note, or with none
    // the first hit its words truly name (enterPick)
    if (e.target.id === 'findIn' && (e.key === 'ArrowDown' || e.key === 'ArrowUp') && !e.isComposing) { e.preventDefault(); stepHighlight(e.key === 'ArrowDown' ? 1 : -1); return; }
    if (e.target.id === 'findIn' && e.key === 'Enter' && !e.isComposing) {
      e.preventDefault();
      const p = UI.hl < 0 ? enterPick() : hitPaths()[UI.hl];
      if (p) { openNote(p); closeFind(); }
      else if (UI.q.trim() && hitPaths().length) P.note('Pick one from the list (arrows, then Enter).', { id: 'find-enter' });
      return;
    }
    if (e.target.id === 'noteIn') {
      if (e.key === 'Enter' && !e.isComposing) {
        e.preventDefault();
        const text = e.target.value.trim();
        if (text) { P.dispatch({ type: 'jot', ...jotAt(), text }); P.note('Noted for wrap-up.', { id: `jot-${Date.now()}` }); }
        e.target.value = '';
      } else if (e.key === 'Escape') e.target.blur();
      return;
    }
    // a box that takes words keeps its keys; a tick box or a button lets N through, as the old page's J (D2). A list keeps
    // its letters (they pick an option), all but a fight's status list, whose letters pick nothing (gm-fight.js)
    const t = e.target;
    const tag = t.tagName || '';
    const typing = tag === 'TEXTAREA' || t.isContentEditable
      || (tag === 'INPUT' && !/^(checkbox|radio|button|submit|reset|range|color|file)$/i.test(t.type || ''))
      || (tag === 'SELECT' && !(t.matches && t.matches('select[data-fstatus]')));
    if (typing || e.metaKey || e.ctrlKey || e.altKey) return;
    if (e.key === '/' && input()) {
      e.preventDefault();
      // folded Wings (the GM's fold, or the page's in a fight) opens first, as its own tab does, so the box is on
      // screen to type in
      const tab = $('#lunfold');
      if (!input().getClientRects().length && tab && tab.getClientRects().length) tab.click();
      input().focus();
    }
    else if ((e.key === 'n' || e.key === 'N') && $('#noteIn')) { e.preventDefault(); $('#noteIn').focus(); }
  });
  document.addEventListener('click', (e) => {
    const link = e.target.closest('a[data-note]');
    if (link) { e.preventDefault(); openNote(link.dataset.note); return; }
    // a name in the Connections section, in any of its layouts: `#note=<vault path>`
    const cx = e.target.closest('.cx a[href^="#note="]');
    // the site's script has already used a first touch on an unselected row to show its line: not a click to follow
    if (cx && e.defaultPrevented) return;
    if (cx) { e.preventDefault(); try { openNote(decodeURIComponent(cx.getAttribute('href').slice(6))); } catch { /* a link no one wrote */ } return; }
    const t = e.target.closest('#find button, #pins button, #handouts button, #noteView button');
    if (!t) return;
    const d = t.dataset;
    if (d.open != null) { openNote(d.open); if (t.closest('#find')) closeFind(); }
    else if (d.pin != null) togglePin(d.pin);
    else if (d.add != null) addTo(d.add);
    else if (d.unadd != null) removeFrom(d.unadd);
    else if (d.show != null) toggleShow(d.show);
    else if (d.newscene != null) SC().makeAt(d.newscene);
    else if (d.new != null) { if (!needScene()) addTo(`new:${d.new}`); }
    else if (t.id === 'nvBack') closeNote();
  });
  // A note link in the right column's own text, or in Read mode, opens here (stage-read.js leaves them to this part)
  document.addEventListener('keydown', (e) => {
    const a = e.target.closest && e.target.closest('a[data-note]:not([href])');
    if (a && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); openNote(a.dataset.note); }
  });

  // a note link is reached by keyboard too: marked once, wherever it is drawn (Read, the note on the right)
  const decorate = (root) => { for (const a of root.querySelectorAll ? root.querySelectorAll('a[data-note]:not([href]):not([role])') : []) { a.tabIndex = 0; a.setAttribute('role', 'link'); } };
  new MutationObserver((ms) => { for (const m of ms) for (const n of m.addedNodes) if (n.nodeType === 1) decorate(n); }).observe(document.body, { childList: true, subtree: true });
  decorate(document.body);

  // ------------------------------------------------------------------ looks
  const css = document.createElement('style');
  css.textContent = `
#findIn, #noteIn { width: 100%; box-sizing: border-box; font: inherit; padding: 6px 8px; border: 1px solid var(--line); border-radius: 6px; background: var(--bg); color: var(--ink); }
.flab { color: var(--muted); font: 600 12px var(--body); padding: 8px 2px 2px; }
.fchip { display: flex; align-items: center; gap: 4px; padding: 3px 0; }
.fchip .pic { width: 30px; height: 30px; flex: none; border-radius: 6px; object-fit: cover; background: var(--line); }
.fchip.person .pic { border-radius: 50%; }
.fchip .fn { flex: 1; min-width: 0; text-align: left; background: none; border: 0; color: var(--ink); font: inherit; font-size: 13px; line-height: 1.25; padding: 2px 4px; cursor: pointer; overflow-wrap: anywhere; }
.fk { color: var(--muted); font: 500 11px var(--mono); }
.fchip.keeper .fk { color: var(--bad); }
.fchip button.pinb, .fchip button.add, .fchip button.showb { border: 1px solid var(--line); background: var(--panel); color: var(--ink); border-radius: 5px; min-width: 26px; padding: 2px 6px; cursor: pointer; }
.fchip button.pinb.on { color: var(--lamp); border-color: var(--lamp); }
.fchip button.add.on, .fchip button.showb.on { color: var(--live); border-color: var(--live); }
#find .none, #pins .none, #handouts .none { color: var(--muted); font-size: 13px; margin: 4px; }
#find .addnew { display: block; margin-top: 6px; }
#noteView[hidden] { display: none; }
.nvhead { display: flex; align-items: center; gap: 8px; }
.nvname { font-family: var(--display); margin: 8px 0; }
.nvbtns { display: flex; flex-wrap: wrap; gap: 6px; margin: 6px 0 10px; }
.nvbtns button { border: 1px solid var(--line); background: var(--bg); color: var(--ink); border-radius: 6px; padding: 4px 10px; font-size: 13px; cursor: pointer; }
.nvbtns button.on, .nvbtns button#nvPin[aria-pressed="true"] { border-color: var(--lamp); color: var(--lamp); }
.nvbtns button.showb.on { border-color: var(--live); color: var(--live); }
.nvpic { max-width: 100%; max-height: 320px; object-fit: contain; border-radius: 8px; display: block; margin: 8px 0; }
.nvbody { line-height: 1.5; font-size: 14px; }
.nvbody img { max-width: 100%; max-height: 240px; height: auto; object-fit: contain; }
.nvbody a[data-note] { color: var(--lamp); cursor: pointer; }
.fchip.hl { background: var(--panel); outline: 1px solid var(--lamp); border-radius: 6px; }
.nvlast { color: var(--muted); font-size: 13px; margin: 4px 0 8px; }
.nvlast a[data-note] { color: var(--lamp); cursor: pointer; }
/* The site's Connections section (/cx/connections.css) is written for the site's colour names: the run sheet's stand in. */
#noteView .cx { --text: var(--ink); --text-muted: var(--muted); --accent: var(--lamp); --accent-dim: var(--lamp-soft); --success: var(--ok); --danger: var(--bad);
  --bg-card: var(--raise); --border: var(--line); --font-body: var(--body); --font-heading: var(--display); margin-top: 14px; border-top: 1px solid var(--line); padding-top: 8px; font-size: 14px; }
`;
  document.head.appendChild(css);

  // the note bar: the last note filed, beside the box (the prototype's "Last: <text>")
  function drawLastNote() {
    const el = $('#lastNote');
    if (!el) return;
    const last = (S().jots || []).slice(-1)[0];
    const w = last && last.text ? `Last: ${last.text}` : '';
    if (el.textContent !== w) { el.textContent = w; el.title = w; }
  }

  // ------------------------------------------------------------------ mount, once
  function mount() {
    const f = $('#find');
    if (f && !$('#findIn')) f.innerHTML = '<input id="findIn" type="search" placeholder="Find anyone or anything (/)" aria-label="Find anyone or anything" autocomplete="off"><div id="findRows"></div>';
    const n = $('#noteBar');
    if (n && !$('#noteIn')) n.innerHTML = '<input id="noteIn" type="text" placeholder="Note for wrap-up (N)" aria-label="A note for wrap-up" autocomplete="off"><span class="last" id="lastNote"></span>';
    const c = $('#cards');
    if (c && !$('#noteView')) {
      const v = document.createElement('div');
      v.id = 'noteView';
      v.className = 'mount';
      v.hidden = true;
      c.before(v);
    }
  }
  mount();

  // openNote: Focus Detail's things open here too (stage-details.js data-peek)
  window.StageFind = { open: () => UI.open, openNote };
  P.parts.push({
    name: 'find',
    onModel() { eligible.clear(); },
    render() {
      mount();
      drawFind();
      drawPins();
      drawHandouts();
      drawNote();
      drawLastNote();
    },
    probe() {
      const { tonight: a, vault: b } = findRows();
      const row = (src) => (x) => ({ path: x.path, src, kind: x.kind, keeper: x.keeper, in: inScene(x.path), pinned: pins().includes(x.path) });
      return { find: { q: UI.q, busy: UI.busy, hl: UI.hl, rows: a.map(row('tonight')).concat(b.map(row('vault'))), open: UI.open ? { path: UI.open.path, loaded: UI.open.loaded } : null, pins: pins().length } };
    },
  });
}());
