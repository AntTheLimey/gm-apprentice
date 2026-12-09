// The campaign's threads on the run sheet (one run sheet spec 5.5; a first pass, judged in use), a part of stage-main.js.
// It draws the Wings's #threads section and gives the scene details their "Threads here" (`StageThreads.hereHtml`).
//
// - A session played from the record: the section is open and leads the column, in two named parts. "From last
//   session's wrap-up": the record's cards, one per line of its Unresolved Threads, NPCs Needing Follow-Up and
//   Player-Stated Intentions (read-record.js: never merged, a line saying there is nothing never a card), ranked by
//   nearness to where the crew stands now (record-rank.js, live positions: they re-rank as the PCs move), each with
//   "+ Make it a scene". Above them, when the touched log has any (#1025): "Touched since Session N", the entity
//   notes the GM made or edited since that session's day, newest first, each opening its note. "Open threads in the vault": the vault's thread lists, less any thread a card already shows.
// - A Plan session: the section is one line ("Threads · 14 · 3 quiet") that opens to the Plan's Active Threads, then the
//   shared list, each PC's, dormant folded.
// - Close / Park / Wake on each thread (never on a card): one click, never required; the thread moves to its new group
//   at once, marked, with Undo. The click is a `threadMove` action (the state's `threadMoves`, the Table Log's "Thread
//   moves"); wrap-up writes it to the vault.
// - Every thread's links open their note on a click (stage-find.js opens any `a[data-note]`).
//
// The threads are read here, from `/api/threads`, and nowhere else: nothing of them goes into the state but the GM's
// moves, and players.js never reads those (Review Focus 3).
(function () {
  'use strict';
  const P = window.StagePage;
  const TH = window.RunSheetThreads;
  const RR = window.RunSheetRecordRank;
  const esc = P.esc;
  const $ = (s) => document.querySelector(s);
  const UI = { data: undefined, asked: false, layout: null, made: 0, open: null };

  const M = () => P.model() || {};
  const S = () => P.state() || {};
  const SC = () => window.StageScenes;
  const REC = () => M().record || null;
  const stemOf = (p) => String(p || '').split('/').pop().replace(/\.md$/i, '').toLowerCase();
  const isPc = (p) => (M().pcs || []).some((x) => x.note === p);

  // ------------------------------------------------------------------ reading the threads
  function load(fresh) {
    UI.asked = true;
    P.getJson(`/api/threads${fresh ? '?fresh=1' : ''}`)
      .then((t) => { UI.data = t || { threads: null }; }, (e) => { UI.data = { threads: null, why: e.message }; })
      .then(() => P.render());
  }
  const threads = () => (UI.data && UI.data.threads) || null;

  // Every note the model knows, by its file stem: a thread's `[[link]]` opens the note it names.
  function notesByStem() {
    const m = M();
    const out = new Map();
    const add = (p) => { if (typeof p === 'string' && p && !out.has(stemOf(p))) out.set(stemOf(p), p); };
    for (const p of (m.pcs || []).concat(m.companions || [], m.cast || [])) add(p && p.note);
    for (const k of Object.keys(m.placeNotes || {})) add(k);
    for (const k of Object.keys(m.notes || {})) add(k);
    for (const k of Object.keys((REC() && REC().names) || {})) add(k);
    for (const k of Object.keys(m.docNotes || {})) add(k);
    return out;
  }
  // A thread's words as the page draws them: each link its note's link (its alias, else its name), plain words otherwise.
  // The server's rendering first (`html`, present.js's inline markdown and links: a `**` round a link is bold, cold drive D4);
  // this pass only for an answer without it.
  function textHtml(text, byStem, html) {
    if (typeof html === 'string' && html) return html;
    // a `**` a link splits is no pair inside one stretch of words: any left over goes too, never shown raw
    const words = (t) => esc(String(t).replace(/\*\*([^*]+)\*\*/g, '$1').replace(/(^|[^*\w])\*([^*\s][^*]*)\*(?!\w)/g, '$1$2').replace(/\*\*/g, '').replace(/\s+/g, ' '));
    let out = '';
    let last = 0;
    const re = /\[\[([^\]|#]+)(?:#[^\]|]*)?(?:\|([^\]]+))?\]\]/g;
    let m;
    while ((m = re.exec(text))) {
      out += words(text.slice(last, m.index));
      const path = byStem.get(stemOf(m[1]));
      const shown = m[2] || (path ? P.nameOf(path) : m[1].split('/').pop());
      out += path ? `<a class="lk" data-note="${esc(path)}">${esc(shown)}</a>` : esc(shown);
      last = re.lastIndex;
    }
    return (out + words(text.slice(last))).trim();
  }
  // The places and people a thread's links name, as the model knows them (for "+ Make it a scene").
  function notesOf(text, byStem) {
    const paths = TH.linksOf(text).map((l) => byStem.get(stemOf(l))).filter(Boolean);
    const isPlace = (p) => Boolean((M().placeKeys || {})[p]);
    return { place: paths.find(isPlace) || null, people: [...new Set(paths.filter((p) => !isPlace(p) && !isPc(p)))] };
  }

  // ------------------------------------------------------------------ where the crew stands
  // The place most PCs stand at now (a scene's place, else its beat's), else where the record left them.
  function crewPlace() {
    const count = new Map();
    for (const pc of M().pcs || []) {
      const pos = (S().positions || {})[pc.note];
      if (!pos || pos.off || !pos.beat) continue;
      const key = pos.spot || pos.beat;
      const b = (M().beats || []).find((x) => x.key === pos.beat);
      const sp = b && pos.spot ? (b.spots || []).find((x) => x.key === pos.spot) : null;
      const place = (SC() && SC().place(key)) || (sp && sp.note) || (b && b.place) || ((S().improvised || []).find((i) => i.key === pos.beat) || {}).place || null;
      if (place) count.set(place, (count.get(place) || 0) + 1);
    }
    const best = [...count.entries()].sort((a, b) => b[1] - a[1])[0];
    return best ? best[0] : ((REC() && REC().whereNow && REC().whereNow.place) || null);
  }
  function rankedCards() {
    const r = REC();
    if (!r) return [];
    const where = crewPlace();
    const rk = RR ? RR.rankCards(r.cards || [], where, r.loc || {}, r.peopleAt || {}) : { here: [], could: r.cards || [], elsewhere: [] };
    return [...rk.here.map((c) => ({ c, near: 'here' })), ...rk.could.map((c) => ({ c, near: 'could' })), ...rk.elsewhere.map((c) => ({ c, near: 'elsewhere' }))];
  }

  // ------------------------------------------------------------------ + Make it a scene
  // A scene made at the table from a card, a thread or the clock card, keyed `tm-<id>` (one scene per card: a second
  // click opens it again), with the card's place and people, then selected. `from` stays with the scene, so the record's
  // "Threads in play tonight" names what it came from once it has stayed up the grace time.
  // A hidden thread's people go in hidden (sceneSeed's `hidden`: they never reach the players' screen until shown) and its
  // scene takes a plain name, never the thread's words.
  function makeScene({ kind, id, text, name, place = null, people = [], list = '', hidden = false }) {
    const sc = SC();
    if (!sc || !id) return null;
    const key = `tm-${id}`;
    if (!sc.scene(key)) {
      const title = String(name || '').trim() || 'New scene';
      const who = people.filter((p) => typeof p === 'string' && p && !isPc(p));
      P.dispatch({ type: 'improvise', key, title, ...(place ? { place } : {}), quiet: true });
      P.dispatch({ type: 'sceneSeed', key, made: 'table', ...(place ? { place } : {}), people: who, ...(hidden ? { hidden: who } : {}),
        from: { kind, id, text: String(text || title), ...(list ? { list } : {}), ...(hidden ? { hidden: true } : {}) } });
      P.dispatch({ type: 'sceneName', key, name: title, made: 'table' });
      UI.made += 1;
    }
    sc.select(key);
    return key;
  }
  const cardText = (c) => (c.items || []).map((i) => String(i.md).replace(/\s+/g, ' ').trim()).join(' · ');
  function fromCard(id) {
    const c = ((REC() || {}).cards || []).find((x) => x.id === id);
    if (!c) return;
    const place = (c.places || []).find((p) => (M().placeKeys || {})[p]) || null;
    makeScene({ kind: 'card', id: c.id, text: cardText(c), name: c.title, place, people: c.people || [] });
  }
  function fromThread(id) {
    const it = TH.itemsOf(threads()).find((x) => x.id === id);
    if (!it) return;
    const n = notesOf(it.text, notesByStem());
    // a hidden thread's scene is named for the place or the person it names, else "New scene"
    const name = it.hidden ? (n.place ? P.nameOf(n.place) : n.people.length ? P.nameOf(n.people[0]) : 'New scene') : TH.plain(it.text).slice(0, 60);
    makeScene({ kind: 'thread', id: it.id, text: it.text, name, place: n.place, people: n.people, list: it.dormant ? TH.DORMANT : it.list, hidden: it.hidden });
  }
  // the clock card (stage-tonight.js): the last wrap-up's top clock, its place and people
  function fromClock() {
    const lead = REC() && REC().comingUp && REC().comingUp.lead;
    if (!lead) return;
    makeScene({ kind: 'clock', id: `clock${TH.threadId('clock', lead.title).slice(0, 10)}`, text: lead.title, name: lead.title.slice(0, 60), place: (M().placeKeys || {})[lead.place] ? lead.place : null, people: lead.people || [] });
  }

  // ------------------------------------------------------------------ drawing
  const moveBtn = (it, move, label, title) => `<button type="button" class="thb" data-thmove="${esc(move)}" data-th="${esc(it.id)}" title="${esc(title)}">${label}</button>`;
  const MOVED = { close: 'Closed', park: 'Parked', wake: 'Woke' };
  function threadRow(it, byStem, { make = true } = {}) {
    const marks = `${it.hidden ? ' <span class="thm">hidden</span>' : ''}${it.quiet != null ? ` <span class="thm quiet">${esc(TH.quietWords(it.quiet))}</span>` : ''}${it.since ? ` <span class="thm">since ${esc(TH.plain(it.since))}</span>` : ''}`;
    let btns;
    if (it.moved) btns = `<span class="thm moved">${MOVED[it.moved]}</span><button type="button" class="thb" data-thmove="undo" data-th="${esc(it.id)}" title="Take this back">Undo</button>`;
    else if (it.dormant) btns = moveBtn(it, 'wake', 'Wake', 'Back from dormant: it is live again') + moveBtn(it, 'close', 'Close', 'Finished, or never a thread');
    else btns = moveBtn(it, 'close', 'Close', 'Finished, or never a thread') + moveBtn(it, 'park', 'Park', 'Left behind: to dormant');
    const mk = make && !it.moved ? `<button type="button" class="thb mk" data-thmake="${esc(it.id)}" title="A scene made at the table for this thread, with its place and people">+ Make it a scene</button>` : '';
    return `<li class="thr${it.moved ? ' moved' : ''}" data-thread="${esc(it.id)}"><span class="tht">${textHtml(it.text, byStem, it.html)}</span>${marks}<span class="thbs">${btns}${mk}</span></li>`;
  }
  // A card is one wrap-up line: the line itself (its own bold lead is its title; a title above it only when it has none),
  // the wrap-up section it came from as a small tag, and a person it names in plain words with no link, as a link. Never
  // the links its words already hold.
  function cardRow({ c, near }) {
    const it = (c.items || [])[0] || { md: '', source: '' };
    const named = (c.named || []).map((p) => `<a class="lk" data-note="${esc(p)}">${esc(P.nameOf(p))}</a>`).join(' · ');
    return `<div class="thcard" data-card="${esc(c.id)}" data-near="${near}">${c.led ? '' : `<b class="thct">${esc(c.title)}</b> `}<span class="thline">${it.mdHtml || esc(it.md)}</span>${named ? `<p class="thwho">${named}</p>` : ''}<div class="thcf"><span class="thm">${esc(it.source)}</span><button type="button" class="thb mk" data-thcard="${esc(c.id)}" title="A scene made at the table for this line, with its place and people">+ Make it a scene</button></div></div>`;
  }
  // #1025: the entity notes the GM made or edited since the last played session, newest first, each opening in the
  // Reference Panel as any note link does; nothing when none qualifies.
  function touchedHtml() {
    const t = (REC() || {}).touched;
    if (!t || !(t.notes || []).length) return '';
    return `<h3 class="thpart" data-thpart="touched">Touched since ${esc(t.since || 'last session')}</h3><ul class="thl thtouched">${t.notes.map((n) => `<li class="thr" data-touched="${esc(n.note)}"><a class="lk" data-note="${esc(n.note)}">${esc(P.nameOf(n.note))}</a></li>`).join('')}</ul>`;
  }
  // Why the vault's thread lists could not be read, in a few words (`why` is the server's: no reader beside the tool, a
  // read that took too long, the reader's own error line).
  const whyWords = (why) => (why === 'no-cmd' ? 'this copy of the run sheet has no thread reader beside it' : why || 'no answer');
  function listsHtml(cards) {
    const t = threads();
    if (UI.data === undefined) return '<p class="none">Reading the vault\'s open threads…</p>';
    const again = '<button type="button" class="thb" id="threadsFresh" title="Read the threads again">↻</button>';
    if (!t) return `<p class="none thwhy" data-thwhy="vault">The vault's open threads couldn't be read: ${esc(whyWords(UI.data && UI.data.why))}. ${UI.data && UI.data.why === 'no-cmd' ? '' : again}</p>`;
    const byStem = notesByStem();
    const g = TH.threadGroups(t, S().threadMoves || {});
    const keep = (list) => (cards ? TH.cardsFirst(cards, list) : list);
    let h = '';
    const shared = keep(g.shared);
    if (shared.length) h += `<p class="thlab">Shared</p><ul class="thl">${shared.map((x) => threadRow(x, byStem)).join('')}</ul>`;
    for (const pc of g.pcs) {
      const mine = keep(pc.threads);
      if (mine.length) h += `<p class="thlab">${pc.pc ? `<a class="lk" data-note="${esc(pc.pc)}">${esc(pc.name)}</a>` : esc(pc.name)}</p><ul class="thl">${mine.map((x) => threadRow(x, byStem)).join('')}</ul>`;
    }
    if (!h) h += '<p class="none">No open threads.</p>';
    const fold = (id, title, rows, open) => (rows.length ? `<details class="thfold" data-thfold="${id}"${open ? ' open' : ''}><summary>${title} (${rows.length})</summary><ul class="thl">${rows.join('')}</ul></details>` : '');
    // a thread parked tonight keeps the dormant fold open, so its Undo stays in view
    h += fold('dormant', 'Dormant', g.dormant.map((x) => threadRow(x, byStem)), g.dormant.some((x) => x.moved) || UI.open === 'dormant');
    h += fold('closed', 'Closed tonight', g.closed.map((x) => threadRow(x, byStem, { make: false })), true);
    return `${h}<p class="thfoot">${again}</p>`;
  }
  // the counts in the one line: open threads, and how many have gone quiet
  function counts() {
    const t = threads();
    if (!t) return '';
    const moves = S().threadMoves || {};
    const open = TH.itemsOf(t).filter((x) => TH.isOpen(x, moves));
    const quiet = open.filter((x) => x.quiet != null).length;
    return ` · ${open.length}${quiet ? ` · ${quiet} quiet` : ''}`;
  }
  function sectionHtml() {
    if (REC()) {
      // the wrap-up's cards, ranked here: a failure says so in its own part, and the vault's part still draws
      let cards = [];
      let why = '';
      try { cards = rankedCards(); } catch (e) { why = (e && e.message) || 'no answer'; }
      const touched = touchedHtml();
      if (why) return `${touched}<h3 class="thpart${touched ? ' thsep' : ''}" data-thpart="wrapup">From last session's wrap-up</h3><p class="none thwhy" data-thwhy="wrapup">Last session's wrap-up threads couldn't be read: ${esc(why)}.</p><h3 class="thpart thsep" data-thpart="vault">Open threads in the vault</h3>${listsHtml(null)}`;
      const head = touched + (cards.length ? `<h3 class="thpart${touched ? ' thsep' : ''}" data-thpart="wrapup">From last session's wrap-up</h3>${cards.map(cardRow).join('')}` : '');
      return `${head}<h3 class="thpart${head ? ' thsep' : ''}" data-thpart="vault">Open threads in the vault</h3>${listsHtml(cards.map((x) => x.c))}`;
    }
    const plan = M().threadsHtml ? `<h3 class="thpart" data-thpart="plan">The Plan's Active Threads</h3><div class="thplan">${M().threadsHtml}</div>` : '';
    return `${plan}<h3 class="thpart${plan ? ' thsep' : ''}" data-thpart="vault">Open threads in the vault</h3>${listsHtml(null)}`;
  }

  // Threads here, for the scene details (stage-details.js draws it as its #dThreads block, under Points to land): the scene's people, place and
  // things against each thread's links, the PCs standing (or planned) there against `involves`, and each such PC's own.
  function pcsAt(v) {
    const out = new Set(v.planned || []);
    for (const pc of M().pcs || []) {
      const pos = (S().positions || {})[pc.note];
      if (!pos || pos.off || !pos.beat) continue;
      const b = (M().beats || []).find((x) => x.key === pos.beat);
      const at = b && (b.spots || []).length > 1 && pos.spot ? pos.spot : pos.beat;
      if (at === v.key) out.add(pc.note);
    }
    return [...out];
  }
  function hereHtml(v) {
    // the mount stays in the details' order (stage-details.js), hidden while the scene touches no thread
    const none = '<div class="dthreads" id="dThreads" hidden></div>';
    const t = threads();
    if (!t || !v) return none;
    const byStem = notesByStem();
    const list = TH.threadsHere(t, { people: v.people || [], place: v.place || null, things: v.things || [], pcs: pcsAt(v), moves: S().threadMoves || {} });
    if (!list.length) return none;
    const row = (x) => `<li class="thr" data-here="${esc(x.id)}"><span class="tht">${textHtml(x.text, byStem, x.html)}</span>${x.pc ? ` (<a class="lk thpc" data-note="${esc(x.pc)}">${esc(x.pcName)}</a>)` : ''}${x.hidden ? ' <span class="thm">hidden</span>' : ''}${x.quiet != null ? ` <span class="thm quiet">${esc(TH.quietWords(x.quiet))}</span>` : ''}</li>`;
    return `<div class="dthreads" id="dThreads"><p class="lab">Threads here</p><ul class="thl">${list.map(row).join('')}</ul></div>`;
  }

  // ------------------------------------------------------------------ the layout (spec 5.1)
  const ORDER = {
    plan: ['find', 'pins', 'scenes', 'handouts', 'crew', 'threads'],
    record: ['find', 'pins', 'scenes', 'threads', 'handouts', 'crew'],
  };
  function arrange() {
    const layout = REC() ? 'record' : 'plan';
    if (UI.layout === layout) return;
    UI.layout = layout;
    if (window.StageLayout && window.StageLayout.order) window.StageLayout.order(ORDER[layout]);
    // on a Plan session it starts as one line, on a session from the record open; the GM's own fold is kept after that
    if (window.StageLayout && window.StageLayout.startOpen) window.StageLayout.startOpen('threads', layout === 'record');
  }

  // ------------------------------------------------------------------ input
  document.addEventListener('click', (e) => {
    const t = e.target.closest('button');
    if (!t || !t.closest('#threads, #dThreads, #cards')) return;
    const d = t.dataset;
    if (t.id === 'threadsFresh') { UI.data = undefined; load(true); P.render(); return; }
    if (d.thcard != null) { fromCard(d.thcard); return; }
    if (d.thmake != null) { fromThread(d.thmake); return; }
    if (d.thclock != null) { fromClock(); return; }
    if (d.thmove != null) {
      const it = TH.itemsOf(threads()).find((x) => x.id === d.th);
      if (!it) return;
      if (d.thmove === 'undo') P.dispatch({ type: 'threadMove', thread: it.id, move: null });
      else P.dispatch({ type: 'threadMove', thread: it.id, list: it.dormant ? TH.DORMANT : it.list, text: it.text, move: d.thmove, ...(it.hidden ? { hidden: true } : {}) });
    }
  });
  document.addEventListener('toggle', (e) => {
    const f = e.target;
    if (f && f.dataset && f.dataset.thfold === 'dormant') UI.open = f.open ? 'dormant' : null;
    if (f && f.dataset && f.dataset.sec === 'threads') P.probe();
  }, true);

  const css = document.createElement('style');
  css.textContent = `
#threads .thlab { color: var(--muted); font: 600 12px var(--body); margin: 8px 2px 2px; }
#threads .thpart { color: var(--ink); font: 600 12px var(--body); text-transform: uppercase; letter-spacing: .04em; margin: 8px 2px 4px; }
#threads .thsep { border-top: 1px solid var(--line); padding-top: 8px; margin-top: 10px; }
#threads .thplan { font-size: 13px; line-height: 1.4; }
.thl { list-style: none; margin: 2px 0; padding: 0; }
.thr { font-size: 13px; line-height: 1.35; padding: 4px 2px; border-bottom: 1px dashed var(--line); }
.thr.moved .tht { color: var(--muted); }
.thr .thbs { display: inline-flex; flex-wrap: wrap; gap: 4px; margin-left: 6px; vertical-align: middle; }
.thm { color: var(--muted); font: 500 11px var(--mono); }
.thm.quiet { color: var(--lamp); }
.thm.moved { color: var(--ink); }
.thb { border: 1px solid var(--line); background: var(--panel); color: var(--ink); border-radius: 5px; padding: 1px 6px; font-size: 12px; cursor: pointer; }
.thb.mk { color: var(--lamp); border-color: var(--lamp); }
#threads .thcard { border: 1px solid var(--line); border-radius: 8px; background: var(--bg); padding: 6px 8px; margin: 6px 0; font-size: 13px; line-height: 1.4; }
#threads .thcard .thline { overflow-wrap: anywhere; }
#threads .thcard[data-near="elsewhere"] { opacity: .75; }
#threads .thwho { margin: 2px 0 4px; font-size: 12px; }
#threads .thcf { display: flex; align-items: center; justify-content: space-between; gap: 6px; margin-top: 4px; }
#threads .thcf .thb { flex: none; white-space: nowrap; }
.thfold > summary { cursor: pointer; color: var(--muted); font-size: 12px; padding: 4px 2px; }
.thfoot { margin: 6px 0 0; }
#threads .none { color: var(--muted); font-size: 13px; margin: 4px; }
#dThreads .lab { margin: 10px 0 4px; }
a.lk[data-note] { color: var(--lamp); cursor: pointer; }
`;
  document.head.appendChild(css);

  P.parts.push({
    name: 'threads',
    onModel() { UI.layout = null; },
    render() {
      if (!UI.asked) load(false);
      arrange();
      const el = $('#threads');
      if (el) {
        const h = sectionHtml();
        if (el.dataset.drawn !== h) { el.innerHTML = h; el.dataset.drawn = h; }
      }
      const sum = $('#threadsSum');
      if (sum) { const w = `Threads${counts()}`; if (sum.textContent !== w) sum.textContent = w; }
    },
    probe() {
      const el = $('#threads');
      const sec = el ? el.closest('details') : null;
      return {
        threads: {
          loaded: UI.data !== undefined && Boolean(threads()),
          layout: UI.layout,
          open: sec ? sec.open : null,
          line: ($('#threadsSum') || {}).textContent || '',
          left: Array.from(document.querySelectorAll('#left > details.sec[data-sec]'), (d) => d.dataset.sec),
          cards: el ? Array.from(el.querySelectorAll('[data-card]'), (c) => c.dataset.card) : [],
          parts: el ? Array.from(el.querySelectorAll('[data-thpart]'), (h) => h.textContent) : [],
          rows: el ? Array.from(el.querySelectorAll('[data-thread]'), (r) => r.dataset.thread) : [],
          here: Array.from(document.querySelectorAll('#dThreads [data-here]'), (r) => r.dataset.here),
          where: crewPlace(),
          made: UI.made,
        },
      };
    },
  });
  window.StageThreads = { hereHtml, makeScene, fromClock, crewPlace };
}());
