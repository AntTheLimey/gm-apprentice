'use strict';
// The campaign's threads on the run sheet (one run sheet spec 5.5), as pure helpers. UMD like record-rank.js:
// `module.exports` under node (record.js, the tests), `window.RunSheetThreads` in a page. No DOM, no fetch, no clock.
//
// `threads` is the `threads` of `/api/threads` (session_context.py thread_data): { shared[{ text, hidden, party, involves[],
// age, stale }], pcs[{ pc, name, threads[{ text, hidden, age, stale }] }], dormant[{ text, hidden, involves[], since }],
// unlisted[] }. Its fields are uneven: no links (they are the `[[...]]` in the text), `involves` names PCs only (by their
// link names), a PC's own threads have no `involves`. On the page a thread is matched to notes by its links' last part,
// the note's file stem, case folded (the page has no vault index); the record's inPlay matches by path (see there).
//
// `moves` is the state's `threadMoves`: { [id]: { list, text, move: 'close'|'park'|'wake', at } }, the GM's clicks,
// written to the vault by wrap-up. Nothing here is ever on the players' screen: players.js never reads threads or moves.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.RunSheetThreads = factory();
}(typeof self !== 'undefined' ? self : this, function () {
  const isObj = (v) => Boolean(v) && typeof v === 'object' && !Array.isArray(v);
  const str = (v) => typeof v === 'string' && v !== '';
  const one = (s) => String(s == null ? '' : s).replace(/\s+/g, ' ').trim();
  const fold = (s) => one(s).toLowerCase();
  const stemOf = (p) => fold(String(p || '').split('/').pop().replace(/\.md$/i, ''));
  // a file's name as words: underscores as spaces (as present.js names a link with no name of its own)
  const readable = (s) => one(String(s == null ? '' : s).replace(/_+/g, ' ')) || one(s);
  const MOVES = ['close', 'park', 'wake'];
  // the list words a move names: the shared list, the dormant list, or the PC's own (by the PC's name)
  const SHARED = 'shared';
  const DORMANT = 'dormant';

  // A thread's id: its list and its words, hashed (two FNV-1a passes, 16 hex). No dot, so a scene keyed `tm-<id>` is never
  // read as a Plan place (stage-state.js isPlanKey).
  function threadId(list, text) {
    const s = `${one(list)}\n${one(text)}`;
    const pass = (seed) => {
      let h = seed;
      for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
      return h.toString(16).padStart(8, '0');
    };
    return pass(0x811c9dc5) + pass(0x01000193);
  }

  // The `[[...]]` targets in a thread's words: `[[A|alias]]` and `[[A#part]]` are A.
  function linksOf(text) {
    return [...String(text || '').matchAll(/\[\[([^\]|#]+)(?:[|#][^\]]*)?\]\]/g)].map((m) => m[1].trim()).filter(Boolean);
  }

  // A thread's words as plain text: links by their alias or last part, no bold or italics.
  function plain(text) {
    return one(String(text || '').replace(/\[\[([^\]|#]+)(?:#[^\]|]*)?(?:\|([^\]]+))?\]\]/g, (m, a, b) => b || a.split('/').pop())
      .replace(/\*\*([^*]+)\*\*/g, '$1').replace(/(^|[^*\w])\*([^*\s][^*]*)\*(?!\w)/g, '$1$2'));
  }

  // Every thread as one flat item: { id, list, text, hidden, involves, pc?, pcName?, quiet?, since?, dormant? }.
  // `quiet` is the sessions since a wrap-up last named it, only on a stale one.
  function itemsOf(threads) {
    const t = isObj(threads) ? threads : {};
    const out = [];
    const arr = (v) => (Array.isArray(v) ? v : []);
    // `idList` is the list as the threads command names it (the id is made of it, so a move saved tonight keeps matching);
    // `html` is the server's rendering of the words (server.js, `/api/threads`), when it sent one
    const base = (x, list, idList = list) => ({
      id: threadId(idList, x.text), list, text: String(x.text), hidden: x.hidden === true,
      involves: arr(x.involves).filter(str), ...(x.stale === true && Number.isFinite(x.age) ? { quiet: x.age } : {}),
      ...(str(x.html) ? { html: x.html } : {}),
    });
    for (const x of arr(t.shared)) if (isObj(x) && str(x.text)) out.push({ ...base(x, SHARED), party: x.party === true });
    for (const pc of arr(t.pcs)) {
      if (!isObj(pc)) continue;
      const raw = one(pc.name) || stemOf(pc.pc);
      // a PC's list by a readable name (cold drive D4: the command gives the file's name, "Katherine_Ward"); wrap-up's
      // threads tool reads `_` and a space alike
      const name = readable(raw);
      for (const x of arr(pc.threads)) if (isObj(x) && str(x.text)) out.push({ ...base(x, name, raw), pc: str(pc.pc) ? pc.pc : null, pcName: name });
    }
    for (const x of arr(t.dormant)) if (isObj(x) && str(x.text)) out.push({ ...base(x, DORMANT), dormant: true, ...(str(x.since) ? { since: x.since } : {}) });
    return out;
  }

  const moveOf = (moves, id) => (isObj(moves) && isObj(moves[id]) && MOVES.includes(moves[id].move) ? moves[id].move : null);
  // open now, the GM's clicks counted: an open thread not closed or parked, or a dormant one woken
  const isOpen = (it, moves) => { const mv = moveOf(moves, it.id); return it.dormant ? mv === 'wake' : mv !== 'close' && mv !== 'park'; };

  // The Threads section's groups: the Plan's own pick (`plan`, passed through), the shared list, each PC's, dormant, and
  // the ones closed tonight. A click moves a thread to its new group at once, marked with its move (`moved`), for Undo:
  // Close to closed, Park to dormant, Wake back to shared.
  function threadGroups(threads, moves, { plan = null } = {}) {
    const out = { plan, shared: [], pcs: [], dormant: [], closed: [] };
    const byPc = new Map();
    for (const it of itemsOf(threads)) {
      const mv = moveOf(moves, it.id);
      const x = mv ? { ...it, moved: mv } : it;
      if (mv === 'close') out.closed.push(x);
      else if (mv === 'park' && !it.dormant) out.dormant.push(x);
      else if (mv === 'wake' && it.dormant) out.shared.push(x);
      else if (it.dormant) out.dormant.push(x);
      else if (it.list === SHARED) out.shared.push(x);
      else {
        if (!byPc.has(it.list)) { byPc.set(it.list, { pc: it.pc, name: it.pcName, threads: [] }); out.pcs.push(byPc.get(it.list)); }
        byPc.get(it.list).threads.push(x);
      }
    }
    return out;
  }

  // The open threads a scene touches (spec 5.5, Threads here): each whose links name one of the scene's people, its place or
  // its things; a shared one that involves a PC placed there; and every placed PC's own, marked with the PC (`pc`). The
  // GM's moves count: a closed or parked thread is gone, a woken one back. Hidden ones stay: this is the GM's page only.
  // `pcs` are PC note paths. Shared ones first, then by PC.
  function threadsHere(threads, { people = [], place = null, things = [], pcs = [], moves = null } = {}) {
    const notes = new Set([...people, place, ...things].filter(str).map(stemOf));
    const pcStems = new Set(pcs.filter(str).map(stemOf));
    const out = [];
    for (const it of itemsOf(threads)) {
      if (!isOpen(it, moves)) continue;
      const linked = linksOf(it.text).some((l) => notes.has(stemOf(l)));
      const ownPc = it.pc && pcStems.has(stemOf(it.pc));
      const involves = !it.pc && it.involves.some((n) => pcStems.has(stemOf(n)));
      if (!linked && !ownPc && !involves) continue;
      out.push({ id: it.id, list: it.list, text: it.text, hidden: it.hidden, ...(it.html ? { html: it.html } : {}), ...(it.pc ? { pc: it.pc, pcName: it.pcName } : {}), ...(it.quiet != null ? { quiet: it.quiet } : {}) });
    }
    return out;
  }
  const quietWords = (n) => `quiet for ${n} session${n === 1 ? '' : 's'}`;

  // The words a card or thread is matched on: plain, case folded, no punctuation at the ends.
  const key = (t) => fold(plain(t)).replace(/^[\s\p{P}]+|[\s\p{P}]+$/gu, '');
  // Threads less any whose words a card already shows (spec 5.5: the record's cards lead, the lists follow without a
  // thread a card shows). One holding the other counts: a wrap-up line often adds to the thread's words.
  function cardsFirst(cards, threads) {
    const shown = [];
    for (const c of Array.isArray(cards) ? cards : []) for (const i of (c && c.items) || []) if (i && str(i.md)) shown.push(key(i.md));
    return (Array.isArray(threads) ? threads : []).filter((t) => {
      const k = key(t.text);
      return !k || !shown.some((s) => s && (s === k || s.includes(k) || k.includes(s)));
    });
  }

  // "Threads in play tonight" (spec 5.5, the Table Log): one line per thread whose linked people or place stayed on the
  // players' screen past the grace time (`upPastGrace(note)`, derive's), or whose scene made with "+ Make it a scene"
  // (`tm-<id>`) did (`sceneUp(key)`). `candidates` are the note paths that may have been up. Wrap-up reads it as a hint.
  // A link is matched by path (review fix: two notes may share a file name): one with a folder names its note (or the one
  // whose path ends so); a bare one is the note `resolve(link)` gives (the vault's index, the server's), else its name.
  function inPlay(threads, state, { upPastGrace, sceneUp, candidates = [], resolve = null } = {}) {
    const s = isObj(state) ? state : {};
    const lines = [];
    const seen = new Set();
    const said = [];
    // a hidden thread is marked as the log marks a hidden person: `(hidden)`
    const add = (id, text, list, hidden, thread = true) => {
      if (seen.has(id) || !str(text)) return;
      seen.add(id);
      if (thread) said.push(key(text));
      lines.push(`${one(text)}${list ? ` (${list})` : ''}${hidden ? ' (hidden)' : ''}`);
    };
    // a card's or the clock's scene says a thread already written (by its link, or as its own made scene) in other words:
    // one line, the thread's. Two threads are never folded into one: each is its own line, list and mark.
    const told = (text) => { const k = key(text); return Boolean(k) && said.some((x) => x && (x === k || x.includes(k) || k.includes(x))); };
    const up = typeof upPastGrace === 'function' ? candidates.filter((n) => str(n) && upPastGrace(n)) : [];
    const upSet = new Set(up.map(stemOf));
    const pathKey = (p) => fold(String(p).replace(/\.md$/i, ''));
    const upPaths = up.map(pathKey);
    const resolved = (l) => { if (typeof resolve !== 'function') return null; try { const p = resolve(l); return str(p) ? p : null; } catch { return null; } };
    const linkUp = (l) => {
      if (l.includes('/')) { const k = pathKey(l); return upPaths.some((p) => p === k || p.endsWith(`/${k}`)); }
      const p = resolved(l);
      return p ? upPaths.includes(pathKey(p)) : upSet.has(stemOf(l));
    };
    const scenes = isObj(s.scenes) ? s.scenes : {};
    const madeUp = (id) => typeof sceneUp === 'function' && isObj(scenes[`tm-${id}`]) && sceneUp(`tm-${id}`);
    for (const it of itemsOf(threads)) {
      if (madeUp(it.id) || linksOf(it.text).some(linkUp)) add(it.id, it.text, it.dormant ? DORMANT : it.list, it.hidden);
    }
    // a card or the clock made into a scene, or a thread whose list was not read tonight
    const LIST = { card: 'the last wrap-up', clock: 'the clock' };
    for (const [k, sc] of Object.entries(scenes)) {
      if (!k.startsWith('tm-') || !isObj(sc) || !isObj(sc.from) || typeof sceneUp !== 'function' || !sceneUp(k)) continue;
      const madeOfThread = sc.from.kind === 'thread';
      if (!madeOfThread && told(sc.from.text)) continue;
      add(String(sc.from.id || k.slice(3)), sc.from.text, LIST[sc.from.kind] || sc.from.list || '', sc.from.hidden === true, madeOfThread);
    }
    return lines;
  }

  // "Thread moves" (spec 5.5): `Closed: <text> (<list>)`, `Parked: ...`, `Woke: ...`, in the order clicked.
  const MOVE_WORD = { close: 'Closed', park: 'Parked', wake: 'Woke' };
  function moveLines(moves) {
    return Object.values(isObj(moves) ? moves : {})
      .filter((m) => isObj(m) && MOVES.includes(m.move) && str(m.text))
      .sort((a, b) => String(a.at || '').localeCompare(String(b.at || '')))
      .map((m) => `${MOVE_WORD[m.move]}: ${one(m.text)}${str(m.list) ? ` (${readable(m.list)})` : ''}${m.hidden === true ? ' (hidden)' : ''}`);
  }

  return { threadId, linksOf, plain, readable, itemsOf, threadGroups, threadsHere, quietWords, cardsFirst, inPlay, moveLines, isOpen, MOVES, SHARED, DORMANT };
}));
