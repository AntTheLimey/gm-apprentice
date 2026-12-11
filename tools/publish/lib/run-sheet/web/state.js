'use strict';
// The run sheet's play state, as one pure module. It runs in node (the Table Log writer, the tests)
// and in the browser (the page) with no build step: `module.exports` under node, `window.RunSheetState`
// in a page. No DOM, no fetch, no clock: time comes in as an argument. `reduce` is the one way state
// changes and `derive` the one way the page and the record read it, so they cannot disagree.
//
// State is stored against the reader's keys (beat, spot, point, loot, handout), each with the words
// it had, so an item whose key the Plan later loses can still be shown (an orphan) and re-attached.
// `rev`, `stateId`, `recordHash`, `filed` and `aliveAt` belong to the server: `reduce` never touches them. Keys the page
// does not know pass through `reduce` and `derive` untouched.
//
// The fight (plan 5b) lives here too: fight-math.js holds its pure helpers and fight.js its handlers, which
// `reduce` takes as its own. In a page both load before this file; under node it requires them. show.js
// (what the GM shows the players) and stage-state.js (the Stage's scenes) join the same way.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./fight-math'), require('./fight'), require('./show'), require('./stage-state'));
  else root.RunSheetState = factory(root.RunSheetFightMath, root.RunSheetFight, root.RunSheetShow, root.RunSheetStage);
}(typeof self !== 'undefined' ? self : this, function (FM, Fight, Show, Stage) {
  const APPLIED_KEEP = 500;
  const POINT_MARKS = ['landed', 'missed', 'overtaken'];

  function emptyState({ stateId, session, plan } = {}) {
    return {
      version: 1, stateId: stateId || null, rev: 0, session: session || null, plan: plan || null, startedAt: null,
      applied: [], recordHash: null,
      positions: {}, visited: {}, points: {}, fired: {}, stopped: null, improvised: [],
      brought: {}, unmask: {}, handouts: {}, loot: {}, jots: [], events: [],
      // End of night (spec 5.7): `where` the GM's own words for where a PC ended, `notes` a one-line note each, `award`
      // the advancement box ({ unit, party, byPc }); `advancement` is the old typed text, kept for an older state
      end: { vitals: {}, where: {}, notes: {}, advancement: '', award: null },
      // the reminder the GM put on the players' screen from End of night ({ id, text }), or null
      reminder: null,
      attached: {},
      fight: null, fights: [], panels: {}, shownEver: {},
      // how long each note (and panel) has been on the players' screen (spec 5.8, flicking isn't an event):
      // { [note]: { since: iso|null, ms } }, kept by `reduce` after every action
      upTimes: {},
      // the notes the GM pinned to the rail tonight (#925), in the order pinned
      pins: [],
      // the one picture over everything on the players' screen ({ pic, note }, show.js overlay), or null
      overlay: null,
      // an interactive map up over everything on the players' screen (the player half's page of the map note `mapNote`, a
      // campaign map or one of the Stage's Maps group), until the GM takes it down
      mapUp: false,
      mapNote: null,
      // the notes whose rows the players saw by name in a fight that has ended (final review, ledger 86): a foe
      // starts seen from it, never an inferred ally (re-review)
      seenEver: {},
      // the last side the GM set per note (plan 6a): 'foe' | 'ally' | 'neutral'
      sides: {},
      // the no-Plan sheet (Task 7, D2): the title the GM typed for the session, and `filed` ({ index, at }), which the
      // server sets once it has filed the session. The title is refused from then on: wrap-up renames a filed note.
      title: '',
      filed: null,
      // the GM's thread clicks (spec 5.5): { [thread id]: { list, text, move: 'close'|'park'|'wake', at } }, for wrap-up to
      // write to the vault. players.js never reads it.
      threadMoves: {},
      // the handouts the players saw past the grace time, kept by the server when the record first lists them (final
      // review, Important 3): [{ key, text, name, note }]. One shown stays handed over when its Plan row goes. Never a page's.
      handedEver: [],
    };
  }

  // A saved state brought up to this version's shape: each top-level key (and each `end.*` key) that is
  // missing is filled from `fresh` (emptyState), so a file an older version wrote still derives. A key
  // of the wrong kind (an array where an object belongs) throws, code BAD_STATE: the file is broken.
  function upgrade(state, fresh) {
    const bad = (why) => { const e = new TypeError(`the saved state is not one this sheet can read: ${why}`); e.code = 'BAD_STATE'; return e; };
    const kind = (v) => (Array.isArray(v) ? 'array' : v === null ? 'null' : typeof v);
    const fill = (obj, base, where) => {
      if (kind(obj) !== 'object') throw bad(`${where || 'the state'} is not an object`);
      const out = { ...obj };
      for (const [k, v] of Object.entries(base)) {
        if (!has(out, k) || out[k] === undefined) { out[k] = clone(v); continue; }
        // Only the containers are checked: they are what derive reads into. A scalar (stateId, plan,
        // startedAt…) or a key the empty state leaves null (stopped) takes any value.
        if ((kind(v) === 'object' || kind(v) === 'array') && kind(out[k]) !== kind(v)) throw bad(`${where ? `${where}.` : ''}${k} is ${kind(out[k])}, not ${kind(v)}`);
      }
      return out;
    };
    const base = fresh || emptyState({});
    const out = fill(state, base, '');
    out.end = fill(out.end, base.end, 'end');
    // The entries derive and the handlers read into: each one an object (a `null` jot would stop the page).
    const entries = (list, where) => list.forEach((v, i) => { if (kind(v) !== 'object') throw bad(`${where}[${i}] is ${kind(v)}, not object`); });
    for (const k of ['jots', 'events', 'improvised']) entries(out[k], k);
    for (const k of ['positions', 'visited', 'points', 'fired', 'loot', 'handouts']) {
      for (const [id, v] of Object.entries(out[k])) if (kind(v) !== 'object') throw bad(`${k}.${id} is ${kind(v)}, not object`);
    }
    // #961: a PC a saved state has off-screen is simply not placed
    if (Object.values(out.positions).some((v) => v.off)) out.positions = Object.fromEntries(Object.entries(out.positions).filter(([, v]) => !v.off));
    for (const [id, v] of Object.entries(out.brought)) {
      if (kind(v) !== 'array') throw bad(`brought.${id} is ${kind(v)}, not array`);
      entries(v, `brought.${id}`);
    }
    if (out.stopped !== null && kind(out.stopped) !== 'object') throw bad(`stopped is ${kind(out.stopped)}, not object`);
    // The fight and the players' panels: a running fight is an object or null, each fight's rows a list
    // of objects, and each group's panel an object. `shownEver` and `seenEver` hold a time (or true) per note: any value.
    if (out.fight !== null && kind(out.fight) !== 'object') throw bad(`fight is ${kind(out.fight)}, not object`);
    entries(out.fights, 'fights');
    for (const [where, f] of [...(out.fight ? [['fight', out.fight]] : []), ...out.fights.map((f, i) => [`fights[${i}]`, f])]) {
      if (f.rows === undefined) continue;
      if (kind(f.rows) !== 'array') throw bad(`${where}.rows is ${kind(f.rows)}, not array`);
      entries(f.rows, `${where}.rows`);
    }
    for (const [id, v] of Object.entries(out.panels)) if (kind(v) !== 'object') throw bad(`panels.${id} is ${kind(v)}, not object`);
    if (out.title !== undefined) out.title = cleanTitle(out.title);
    return out;
  }

  // The session title as the state keeps it: text, trimmed, at most 80 characters (UTF-16 units, as the box's maxlength
  // counts them), a character the limit would split left out whole. One rule for the action and for a whole state a page
  // PUTs (upgrade runs on every PUT).
  const TITLE_MAX = 80;
  const cleanTitle = (v) => (typeof v === 'string' ? v.trim().slice(0, TITLE_MAX).replace(/[\uD800-\uDBFF]$/, '') : '');

  const clone = (v) => (typeof structuredClone === 'function' ? structuredClone(v) : JSON.parse(JSON.stringify(v)));
  const has = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
  const stem = (p) => String(p || '').split('/').pop().replace(/\.md$/, '');

  // `from` is a beat key (no dot) or a single item key. A beat key also carries every key under it
  // (`<beat>.pt.<hash>`), so an item whose text is unchanged is re-homed by its hash alone.
  function rewriter(from, to) {
    const beat = !String(from).includes('.');
    return (k) => {
      if (typeof k !== 'string') return k;
      if (k === from) return to;
      if (beat && k.startsWith(`${from}.`)) return to + k.slice(from.length);
      return k;
    };
  }
  function rekey(obj, re) {
    // keys the rewrite leaves alone go in first, so a moved value wins a collision
    const out = {};
    const moved = [];
    for (const [k, v] of Object.entries(obj || {})) { if (re(k) === k) out[k] = v; else moved.push([re(k), v]); }
    for (const [k, v] of moved) out[k] = v;
    return out;
  }

  // The visits rekeyed (Attach): as rekey, but a moved visit landing on one the destination already has keeps both PCs' stays
  // (#1024): the longest stay per place and every standing PC's clock. A visit saved before stays were kept has none, and the
  // merged one then counts as it always did.
  function rekeyVisited(obj, re) {
    const out = {};
    const moved = [];
    for (const [k, v] of Object.entries(obj || {})) { if (re(k) === k) out[k] = v; else moved.push([re(k), v]); }
    const isO = (x) => Boolean(x) && typeof x === 'object' && !Array.isArray(x);
    for (const [k, v] of moved) {
      const dest = out[k];
      if (!isO(dest) || !isO(v)) { out[k] = v; continue; }
      const merged = { ...v };
      if (isO(dest.stood) && isO(v.stood)) {
        merged.stood = { ...dest.stood };
        for (const [sk, ms] of Object.entries(v.stood)) merged.stood[sk] = Math.max(merged.stood[sk] || 0, ms);
        merged.now = { ...(isO(dest.now) ? dest.now : {}), ...(isO(v.now) ? v.now : {}) };
      } else { delete merged.stood; delete merged.now; }
      out[k] = merged;
    }
    return out;
  }

  // The players' panels rekeyed (Attach): as rekey, a moved panel wins a collision, except a bare one that is not up (a
  // kept-down entry: no people, no backdrop, not open) never replaces a panel that is up or has contents (Sol final review)
  const bareDown = (p) => !p || typeof p !== 'object' || (p.open !== true && !(Array.isArray(p.people) && p.people.length) && !p.backdrop);
  // Whichever entry wins, a switch that takes faces off the players' screen (hidden, All off, PCs off) on either survives
  // into it (Sol FS review, Critical 2: a PC whose panel the GM took down was shown by an Attach onto a live panel). Off
  // means off: the merged panel stays down rather than show someone the GM took off.
  // NPCs off and the place's picture off too (Sol FE review, I: the destination's NPCs off was dropped, and Brother Venn
  // came back on).
  const OFF_SWITCHES = ['hidden', 'allOff', 'pcsOff', 'npcsOff', 'placeOff'];
  function rekeyPanels(obj, re) {
    const out = {};
    const moved = [];
    for (const [k, v] of Object.entries(obj || {})) { if (re(k) === k) out[k] = v; else moved.push([re(k), v]); }
    for (const [k, v] of moved) {
      if (!has(out, k)) { out[k] = v; continue; }
      const destWins = !(!bareDown(v) || bareDown(out[k]));
      const [win, lose] = destWins ? [out[k], v] : [v, out[k]];
      let off = OFF_SWITCHES.filter((f) => lose && typeof lose === 'object' && lose[f] === true && !(win && win[f] === true));
      // the moved place's take-down (with PCs on it) onto a destination the GM has up (PRENTICE FE review, M4): the
      // destination stays up with its picture, and the PCs stay off it (PCs off), never shown
      if (destWins && off.includes('hidden') && win && typeof win === 'object' && win.open === true) {
        off = off.filter((f) => f !== 'hidden');
        if (win.pcsOff !== true && !off.includes('pcsOff')) off.push('pcsOff');
      }
      out[k] = off.length && win && typeof win === 'object' ? { ...win, ...Object.fromEntries(off.map((f) => [f, true])) } : win;
    }
    return out;
  }
  // The beat a hub place's key hangs on (`<beat>.spot.<hash>`), or null for a key that is no spot's
  const spotBeat = (k) => (typeof k === 'string' && k.includes('.spot.') ? k.slice(0, k.indexOf('.spot.')) : null);

  // A group move's word on one of its notes (#982): companion or not, when the action lists its companions; nothing (keep
  // what the position had) when it does not
  const flagOf = (a, pc) => (Array.isArray(a.companions) ? { companion: a.companions.includes(pc) } : {});
  const log = (s, at, beat, text, title) => { s.events.push({ at, beat: beat || null, text, ...(title ? { title } : {}) }); };

  // Each handler changes the (already cloned) state `s`. `a.id` is made by the page; fields beyond
  // the action's own words (titles, text) are the words to keep for an orphan or the Log.
  // A panel's PCs / NPCs / All switches (panelPart) are for the scene being played: the last PC leaving a panel that is not
  // up by itself resets them, so a place returned to later starts as it was shown (review).
  function clearLeftSwitches(s, key) {
    const p = s.panels && s.panels[key];
    if (!p || typeof p !== 'object' || p.open === true) return;
    // only a PC staying keeps them: a companion left alone makes no scene (#982: no PCs, no scene; it is off camera). A PC
    // stays on this panel by groupsOf's slot rule: its spot's panel at a hub, else its beat's, so a PC at a hub's named spot
    // never keeps the hub's own panel (the reducer has no model: a position's spot is set only at a hub)
    const stays = Object.values(s.positions || {}).some((x) => x && !x.off && !x.companion && (x.spot || x.beat) === key);
    if (stays) return;
    delete p.pcsOff; delete p.npcsOff; delete p.allOff;
  }
  // A place typed tonight (#913), as one entry: its place beat keyed `pn-<action id>` (as Move them keys one), with one Log
  // line. A name the night already holds as a typed place is that place again, nothing added. Returns the place's key, or
  // null when nothing was typed (or the key is taken). addPlace and the Stage's sceneNew (Task 7) both make it here.
  function addPlaceEntry(s, a, at) {
    const name = String(a.name == null ? '' : a.name).replace(/\s+/g, ' ').trim();
    if (!name) return null;
    const had = s.improvised.find((i) => i.newPlace && FM.sameName(i.title, name));
    if (had) return had.key;
    // keyed by the action's own id, as Move them keys one (PRENTICE #913 review 5)
    const key = `pn-${String(a.id != null ? a.id : s.improvised.length + 1).replace(/\./g, '-')}`;
    if (s.improvised.some((i) => i.key === key)) return null;
    s.improvised.push({ key, title: name, at, place: null, newPlace: true });
    log(s, at, key, `${name} (a new place).`, name);
    return key;
  }

  // A PC's stay at a scene (#1024: setting up before play is not play). The visit keeps who stands there since when
  // (`now`) and, when a stay ends, the longest one per place key (`stood`, ms): Show.visitCounted reads both.
  const isObj = (v) => Boolean(v) && typeof v === 'object' && !Array.isArray(v);
  const msAt = (t) => Date.parse(t);
  // `at` here is the server's receipt time, never a queued action's own (a move queued while the server was stopped would
  // credit the whole gap as a stay, CodeRabbit #1040): narrative records keep the action's own time
  function endStay(s, was, pc, at) {
    const v = was && !was.off && !was.companion && isObj(s.visited) ? s.visited[was.beat] : null;
    if (!isObj(v) || !isObj(v.now) || !isObj(v.now[pc])) return;
    const e = v.now[pc];
    delete v.now[pc];
    // End of night's credit is provisional (a save part-way through the night sets it): a PC who moves on has stayed as long
    // as the clock says, so the stay ends by its own time
    delete e.ended;
    const ms = Show.stayFor(e, at);
    if (!isObj(v.stood)) v.stood = {};
    if (Number.isFinite(ms) && ms > (v.stood[e.k] || 0)) v.stood[e.k] = ms;
  }

  // The time the server got the action reduce() is applying: every stay a move starts or ends counts from it, however
  // the move is reached (a scene put up, a Fight, a group move), so a move queued while the server was down never
  // counts the gap (#1024). Set and cleared by reduce(); a narrative record keeps the action's own `at`.
  let receivedNow = null;
  const HANDLERS = {
    setTitle(s, a) { s.title = cleanTitle(a.title); },
    move(s, a, at, received) {
      if (!a.pc) return;
      const stayAt = received || receivedNow || at;
      const to = a.to;
      // #961: no Off-screen; an old page's 'off' leaves the PC not placed
      if (to === 'off' || (to && to.off)) {
        const was = s.positions[a.pc];
        endStay(s, was, a.pc, stayAt);
        delete s.positions[a.pc];
        if (was && !was.off) clearLeftSwitches(s, was.spot || was.beat);
        return;
      }
      if (!to || !to.beat) return;
      const was = s.positions[a.pc];
      // a PC placed again, where she stands or elsewhere, is no longer where play ended (End of night's credit, #1024)
      const standing = was && !was.off && !was.companion && isObj(s.visited) && isObj(s.visited[was.beat]) && isObj(s.visited[was.beat].now) ? s.visited[was.beat].now[a.pc] : null;
      if (isObj(standing)) delete standing.ended;
      // a companion's position says so (#982), so the switches' rule can tell it from a PC's without the model. The page
      // says on every move (`companion`, a boolean: the note's own flag now, so a henchman made a PC tonight counts as one
      // from its next move); an action that does not say (an older page's) keeps what the position had
      const companion = typeof a.companion === 'boolean' ? a.companion : Boolean(was && was.companion === true);
      s.positions[a.pc] = { beat: to.beat, spot: to.spot || null, ...(companion ? { companion: true } : {}) };
      // a PC moving in brings the panel they join back up (Ant, Session 17): only that one (a hub's spot, else the beat),
      // and only on a real move (both reviews: a move to one spot un-hid the hub's own panel)
      const joins = to.spot || to.beat;
      const moved = !was || was.off || was.beat !== to.beat || (was.spot || null) !== (to.spot || null);
      // only a PC: a companion arriving brings no panel back and records no visit (#982: no PCs, no scene)
      const pc = !s.positions[a.pc].companion;
      if (pc && moved && s.panels && s.panels[joins] && s.panels[joins].hidden) delete s.panels[joins].hidden;
      // and from All off too (review: an hour later the party came back and its panel never showed)
      if (pc && moved && s.panels && s.panels[joins]) delete s.panels[joins].allOff;
      if (moved && was && !was.off) clearLeftSwitches(s, was.spot || was.beat);
      if (moved) endStay(s, was, a.pc, stayAt);
      if (!pc) return;
      if (!s.visited[to.beat]) s.visited[to.beat] = { title: to.title || '', at, stood: {}, now: {} };
      // a hub's spot keeps its own first arrival, for the Table Log's Places the party went (Task 13 proof)
      const v = s.visited[to.beat];
      // a visit saved before stays were kept stays as it is (it counts); a new one starts this PC's stay
      if (moved && isObj(v) && isObj(v.stood)) {
        if (!isObj(v.now)) v.now = {};
        v.now[a.pc] = { k: to.spot || to.beat, since: stayAt };
      }
      if (to.spot && v && typeof v === 'object') {
        if (!v.spots || typeof v.spots !== 'object' || Array.isArray(v.spots)) v.spots = {};
        if (!v.spots[to.spot]) v.spots[to.spot] = at;
      }
    },
    // `companions` (#982): which of `pcs` are the party's companions, as the page knows it now
    // `ifUp` (the stranded Move, decision 6): only onto a panel that is still up; one taken down since the note was drawn
    // stays down (off means off), and the page is told why
    moveAll(s, a, at, received) {
      if (typeof a.ifUp === 'string' && a.ifUp && !Show.panelUpNow(s, a.ifUp, Array.isArray(a.ifUpSpots) ? a.ifUpSpots : undefined)) {
        const err = new Error(`moveAll: ${a.ifUp} is no longer up`);
        err.say = 'Not moved: the fight\'s panel was taken down meanwhile. Put a panel up, then move them.';
        throw err;
      }
      for (const pc of a.pcs || []) HANDLERS.move(s, { pc, to: a.to, ...flagOf(a, pc) }, at, received);
    },
    mark(s, a, at) {
      if (!a.point) return;
      if (!POINT_MARKS.includes(a.mark)) { delete s.points[a.point]; return; }
      s.points[a.point] = { mark: a.mark, beat: a.beat || null, beatTitle: a.beatTitle || '', text: a.text || '', at };
    },
    jot(s, a, at) {
      const text = String(a.text == null ? '' : a.text).trim();
      if (!text) return;
      s.jots.push({ id: a.id, beat: a.beat || null, spot: a.spot || null, text, at, ...(a.title ? { title: a.title } : {}) });
    },
    // A jot's id is the id of the action that added it, so the removal marks that action applied: an add replayed after it
    // (another tab's, re-sent after a crash the removal reached the server first) changes nothing (#1028)
    unjot(s, a) {
      s.jots = s.jots.filter((j) => j.id !== a.jot);
      if (a.jot != null && !(s.applied || []).includes(a.jot)) s.applied = (s.applied || []).concat(a.jot).slice(-APPLIED_KEEP);
    },
    fire(s, a, at) {
      if (!a.beat) return;
      if (a.on) {
        if (s.fired[a.beat]) return;
        s.fired[a.beat] = { title: a.title || '', at };
        log(s, at, a.beat, 'Contingency fired.', a.title);
      } else delete s.fired[a.beat];
    },
    stop(s, a, at) {
      if (!a.beat) { s.stopped = null; return; }
      s.stopped = { beat: a.beat, title: a.title || '', at };
      log(s, at, a.beat, 'Stopped here.', a.title);
    },
    // `place` (plan 6a Task 7): a known place's note, for Fight here. Its key is the reader's `pl-<hash>`.
    improvise(s, a, at) {
      const title = String(a.title || '').trim();
      if (!title) return;
      // the key comes from the action, never from what the state holds, so a re-applied action keeps its beat
      const key = a.key || (a.id != null ? `i-${a.id}` : `i-${s.improvised.length + 1}`);
      if (s.improvised.some((i) => i.key === key)) return;
      s.improvised.push({ key, title, at, ...(typeof a.place === 'string' && a.place ? { place: a.place } : {}) });
      // Fight here's own place beat is quiet: its "Fight starts at…" line says it (review M4)
      if (!a.quiet) log(s, at, key, 'Improvised beat.', title);
    },
    // Move them (plan 6a Task 7): the PCs to a known place (`place`, with the reader's `key` and its `title`) or
    // to a typed name (`name`), making its place beat if it has none. A typed name the night already holds, in
    // any case and with or without "the", is that place again; a new one is keyed `pn-<action id>`. One Log line.
    // A place the Plan has a beat or hub spot for (`to`, from `planTarget`) is that beat: the PCs move as `move`
    // moves them, and the line names the beat (review I1), so no second beat shadows the Plan's.
    moveGroup(s, a, at) {
      const pcs = (Array.isArray(a.pcs) ? a.pcs : []).filter((p) => typeof p === 'string' && p);
      if (!pcs.length) return;
      const said = () => pcs.map((pc, i) => String((Array.isArray(a.names) && a.names[i]) || '').trim() || stem(pc));
      const verb = (names) => `${names.join(', ')} ${names.length > 1 ? 'move' : 'moves'} to`;
      if (a.to && typeof a.to === 'object' && typeof a.to.beat === 'string' && a.to.beat) {
        const to = { beat: a.to.beat, spot: a.to.spot || null, title: String(a.to.title || '') };
        for (const pc of pcs) HANDLERS.move(s, { pc, to, ...flagOf(a, pc) }, at);
        const where = String(a.title || '').trim() || stem(a.place) || to.title;
        const label = String(a.to.label || to.title || '').trim();
        log(s, at, to.beat, `${verb(said())} ${where}${label ? ` (the Plan's beat: ${label})` : ''}.`, to.title);
        return;
      }
      let place;
      if (typeof a.place === 'string' && a.place) {
        const key = String(a.key || '');
        if (!key || key.includes('.')) return;
        place = s.improvised.find((i) => i.key === key);
        if (!place) { place = { key, title: String(a.title || '').trim() || stem(a.place), at, place: a.place }; s.improvised.push(place); }
      } else {
        const name = String(a.name == null ? '' : a.name).replace(/\s+/g, ' ').trim();
        if (!name) return;
        place = s.improvised.find((i) => i.newPlace && FM.sameName(i.title, name));
        if (!place) {
          const key = `pn-${String(a.id != null ? a.id : s.improvised.length + 1).replace(/\./g, '-')}`;
          if (s.improvised.some((i) => i.key === key)) return;
          place = { key, title: name, at, place: null, newPlace: true };
          s.improvised.push(place);
        }
      }
      for (const pc of pcs) HANDLERS.move(s, { pc, to: { beat: place.key, spot: null, title: place.title }, ...flagOf(a, pc) }, at);
      log(s, at, place.key, `${verb(said())} ${place.title}${place.newPlace ? ' (a new place)' : ''}.`, place.title);
    },
    // A place typed tonight with nobody moved there yet (#913): its place beat, keyed `pn-<action id>` as Move them keys
    // one, or the night's place of that name again. The page opens its panel next (`openPanel`). One Log line.
    addPlace(s, a, at) { addPlaceEntry(s, a, at); },
    // Close / Park / Wake on a thread (spec 5.5): one click, recorded for wrap-up; `move: null` is its Undo. The thread's
    // id rides as `thread` (`id` is the action's own).
    threadMove(s, a, at) {
      if (typeof a.thread !== 'string' || !a.thread) return;
      if (!s.threadMoves || typeof s.threadMoves !== 'object' || Array.isArray(s.threadMoves)) s.threadMoves = {};
      if (a.move === null) { delete s.threadMoves[a.thread]; return; }
      if (!['close', 'park', 'wake'].includes(a.move) || typeof a.text !== 'string' || !a.text.trim()) return;
      s.threadMoves[a.thread] = { list: typeof a.list === 'string' ? a.list : '', text: a.text, move: a.move, at: at || null, ...(a.hidden === true ? { hidden: true } : {}) };
    },
    // A note pinned to the rail, or taken off it (#925): the night's own list, kept with the sheet
    pin(s, a) {
      if (typeof a.note !== 'string' || !a.note) return;
      if (!Array.isArray(s.pins)) s.pins = [];
      s.pins = s.pins.filter((p) => p !== a.note);
      if (a.on) s.pins.push(a.note);
    },
    // Take off (v8, review F13): a place typed tonight that nobody stands at goes, with its lines; never while the
    // running fight is at it or has it behind a panel (review M2).
    unplace(s, a) {
      const place = s.improvised.find((i) => i.key === a.key);
      if (!place || !place.newPlace) return;
      // a PC standing there keeps it; a companion left there alone goes with it (#982: no PCs, no scene)
      if (Object.values(s.positions).some((p) => p && p.beat === a.key && !p.companion)) return;
      if (placeInFight(s, a.key)) return;
      // nor while it is up on the players' screen by itself (#914)
      if (s.panels && s.panels[a.key] && s.panels[a.key].open === true) return;
      HANDLERS.unimprovise(s, { key: a.key });
    },
    unimprovise(s, a) {
      s.improvised = s.improvised.filter((i) => i.key !== a.key);
      delete s.visited[a.key];
      delete s.brought[a.key];
      delete s.fired[a.key];
      if (s.stopped && s.stopped.beat === a.key) s.stopped = null;
      const under = (k) => k === a.key || k.startsWith(`${a.key}.`);
      for (const m of ['points', 'loot']) for (const k of Object.keys(s[m])) if (under(k)) delete s[m][k];
      for (const [pc, p] of Object.entries(s.positions)) if (p.beat === a.key) delete s.positions[pc];
      s.jots = s.jots.filter((j) => j.beat !== a.key);
      // its panel's entry too, a taken-down one included (Sol final review): a place gone leaves nothing kept in the save
      if (s.panels && typeof s.panels === 'object') for (const k of Object.keys(s.panels)) if (under(k)) delete s.panels[k];
      // a fight's lines stay: the fight happened, wherever it was started
      s.events = s.events.filter((e) => e.beat !== a.key || e.fight);
    },
    bring(s, a, at) {
      if (!a.beat || !a.note) return;
      const list = s.brought[a.beat] || (s.brought[a.beat] = []);
      if (list.some((b) => b.note === a.note)) return;
      list.push({ note: a.note, name: a.name || stem(a.note), at });
      log(s, at, a.beat, `${a.name || stem(a.note)} brought in.`, a.title);
    },
    unbring(s, a, at) {
      const gone = (s.brought[a.beat] || []).find((b) => b.note === a.note);
      if (!gone) return;
      s.brought[a.beat] = s.brought[a.beat].filter((b) => b.note !== a.note);
      if (!s.brought[a.beat].length) delete s.brought[a.beat];
      log(s, at, a.beat, `${gone.name || stem(a.note)} taken off.`, a.title);
    },
    unmask(s, a, at) {
      if (!a.note || (a.on && !a.name)) return;
      s.unmask[a.note] = { on: !!a.on, name: a.name || '', at };
      const was = a.was || stem(a.note);
      log(s, at, a.beat, a.on ? `${was} unmasked as ${a.name}.` : `${was} masked again.`, a.title);
    },
    handOver(s, a, at) {
      if (!a.handout) return;
      if (!a.on) { delete s.handouts[a.handout]; return; }
      s.handouts[a.handout] = { text: a.text || '', ...(a.name ? { name: a.name } : {}), note: a.note || null, at };
      // the handout's name (the page sends it), never its Notes cell; a name that ends a sentence gets no second stop
      const name = String(a.name || stem(a.note) || a.text || 'a handout').trim();
      log(s, at, null, `Handed over: ${/[.!?]["'”’)]?$/.test(name) ? name : `${name}.`}`);
    },
    loot(s, a, at) {
      if (!a.item) return;
      if (!a.to) { delete s.loot[a.item]; return; }
      s.loot[a.item] = { to: a.to, text: a.text || '', item: a.note || null, beat: a.beat || null, beatTitle: a.beatTitle || '', at };
    },
    attach(s, a) {
      if (!a.from || !a.to || a.from === a.to) return;
      const re = rewriter(a.from, a.to);
      for (const k of ['points', 'visited', 'fired', 'brought', 'loot', 'handouts']) s[k] = k === 'visited' ? rekeyVisited(s[k], re) : rekey(s[k], re);
      // a hub place's first arrival goes with its place (Sol review, I4): a spot reattached keeps its visit; of two, the earlier
      for (const v of Object.values(s.visited)) {
        if (!v || typeof v !== 'object' || !v.spots || typeof v.spots !== 'object' || Array.isArray(v.spots)) continue;
        const out = {};
        for (const [k, t] of Object.entries(v.spots)) { const nk = re(k); out[nk] = has(out, nk) && String(out[nk]) < String(t) ? out[nk] : t; }
        v.spots = out;
      }
      // and its stays (#1024): the longest stay per place key, and who stands there now, follow the place's new key
      for (const v of Object.values(s.visited)) {
        if (!isObj(v)) continue;
        if (isObj(v.stood)) {
          const out = {};
          for (const [k, ms] of Object.entries(v.stood)) { const nk = re(k); out[nk] = Math.max(out[nk] || 0, ms); }
          v.stood = out;
        }
        if (isObj(v.now)) for (const e of Object.values(v.now)) if (isObj(e)) e.k = re(e.k);
      }
      for (const v of Object.values(s.points)) v.beat = re(v.beat);
      for (const v of Object.values(s.loot)) v.beat = re(v.beat);
      for (const p of Object.values(s.positions)) { if (p.beat) { p.beat = re(p.beat); p.spot = re(p.spot); } }
      if (s.stopped) s.stopped.beat = re(s.stopped.beat);
      for (const j of s.jots) { j.beat = re(j.beat); j.spot = re(j.spot); }
      // a spot attached to a place in another hub (Sol final review): who stood there, the jots there and the place's first
      // arrival move to that hub too, so the PC stands at the new place and its points read reached
      const [fromBeat, toBeat] = [spotBeat(a.from), spotBeat(a.to)];
      let movedFight = null;
      if (fromBeat && toBeat && fromBeat !== toBeat) {
        for (const p of Object.values(s.positions)) if (p && p.beat === fromBeat && p.spot === a.to) p.beat = toBeat;
        for (const j of s.jots) if (j.beat === fromBeat && j.spot === a.to) j.beat = toBeat;
        const old = s.visited[fromBeat];
        const t = old && typeof old === 'object' && old.spots && typeof old.spots === 'object' ? old.spots[a.to] : undefined;
        if (t !== undefined) {
          delete old.spots[a.to];
          // the old hub's first arrival was this place's (no PC stood at the hub itself first): it goes with the place,
          // and the hub's first arrival is its earliest place left, if any (Sol FE review, Minor: two visited places
          // moved out left the hub reached by the first one's arrival)
          const fromHere = old.at != null && String(old.at) === String(t);
          const rest = Object.values(old.spots).map(String).sort();
          if (fromHere && rest.length) old.at = rest[0];
          // a new destination visit keeps stays as the old one did (grace data), a visit saved before them counts as it did
          if (!s.visited[toBeat] || typeof s.visited[toBeat] !== 'object') s.visited[toBeat] = { title: String(a.title || ''), at: t, ...(isObj(old.stood) ? { stood: {}, now: {} } : {}) };
          const v = s.visited[toBeat];
          // the place's stays go with it: the longest ended one, and who stands there still
          if (isObj(old.stood) && isObj(v.stood) && old.stood[a.to] !== undefined) {
            v.stood[a.to] = Math.max(v.stood[a.to] || 0, old.stood[a.to]);
            delete old.stood[a.to];
          }
          if (isObj(old.now) && isObj(v.now)) {
            for (const [pc, e] of Object.entries(old.now)) if (isObj(e) && e.k === a.to) { v.now[pc] = e; delete old.now[pc]; }
          }
          if (!v.spots || typeof v.spots !== 'object' || Array.isArray(v.spots)) v.spots = {};
          if (!has(v.spots, a.to) || String(t) < String(v.spots[a.to])) v.spots[a.to] = t;
          // the old hub's visit emptied (Sol FS review, PRENTICE FS M1): it goes, so the old hub is "not reached" unless
          // something else reached it. Kept when another of its places was visited, when the hub was reached before this
          // place (an earlier first arrival: a PC stood at the hub itself), or when a PC stands there now
          const left = Object.keys(old.spots).length > 0;
          const earlier = !fromHere && old.at != null && String(old.at) < String(t);
          const standing = Object.values(s.positions).some((p) => p && !p.off && !p.companion && p.beat === fromBeat);
          if (!left && !earlier && !standing) delete s.visited[fromBeat];
        }
        // the fights at that place go with it (Sol FS review, PRENTICE FS M1): the running one's beat (so "+ the planned
        // foes" offers the new hub's) and an ended one's (so the record files it under the new hub), with their Log lines
        const atPlace = (f) => f && f.beat === fromBeat && (f.scene === a.to || (!f.scene && Array.isArray(f.groups) && f.groups.length > 0 && f.groups.every((g) => g === a.to)));
        // run after the rekeys below (the fights' keys rewritten first); a running fight has no `endedAt`
        movedFight = (f) => {
          if (!atPlace(f)) return;
          f.beat = toBeat;
          for (const e of s.events) {
            if (!e || !e.fight || e.beat !== fromBeat || String(e.at) < String(f.startedAt)) continue;
            if (f.endedAt != null && String(e.at) > String(f.endedAt)) continue;
            e.beat = toBeat;
          }
        };
      }
      for (const e of s.events) e.beat = re(e.beat);
      // the fight, its thresholds and lit marks, and the ended fights follow the beat (Review M10)
      const rows = (list) => { for (const r of list || []) { r.group = re(r.group); r.foeKey = re(r.foeKey); } };
      if (s.fight) {
        const f = s.fight;
        f.beat = re(f.beat);
        // the fight's scene goes with its panels (Sol final review): a stale scene key sent the Stage's Clear all to Find
        if (typeof f.scene === 'string') f.scene = re(f.scene);
        f.groups = (f.groups || []).map(re);
        for (const t of f.thresholds || []) { t.beat = re(t.beat); t.key = re(t.key); }
        // a lit key is `<threshold key>|<row id>`: only the part before the bar names a place
        f.lit = Object.fromEntries(Object.entries(f.lit || {}).map(([k, v]) => {
          const i = k.lastIndexOf('|');
          return [i < 0 ? re(k) : `${re(k.slice(0, i))}${k.slice(i)}`, v];
        }));
        rows(f.rows);
        // a join still undoable keeps the groups and thresholds it added under their new keys
        for (const j of Object.values(f.joins && typeof f.joins === 'object' ? f.joins : {})) {
          j.groups = (j.groups || []).map(re);
          j.thresholds = (j.thresholds || []).map(re);
        }
        if (f.backdrop && typeof f.backdrop === 'object') f.backdrop = { group: re(f.backdrop.group), place: re(f.backdrop.place) };
      }
      for (const f of s.fights || []) { f.beat = re(f.beat); if (typeof f.scene === 'string') f.scene = re(f.scene); rows(f.rows); }
      if (movedFight) { if (s.fight) movedFight(s.fight); for (const f of s.fights || []) movedFight(f); }
      // the players' panels are kept by position, so they move with it (Review M10)
      if (s.panels && typeof s.panels === 'object') s.panels = rekeyPanels(s.panels, re);
      s.attached[a.from] = a.to;
    },
    // Each field set here is stamped with when, so a later fight or long rest can be told from it (decision 17).
    endSet(s, a, at) {
      // End of night: the PCs still standing where they stand are where play ended, so those stays count whatever the grace
      // time (#1024: the night's last move would never reach a long grace). Provisional: a later move of that PC clears it,
      // so a part-way save, or one during setup, credits nothing that does not stay.
      for (const v of Object.values(s.visited)) {
        if (isObj(v) && isObj(v.now)) for (const e of Object.values(v.now)) if (isObj(e)) e.ended = true;
      }
      for (const [id, v] of Object.entries(a.vitals || {})) {
        const old = s.end.vitals[id] || {};
        // each field keeps its own time: a conditions edit must not make an older HP look newer than a fight
        const was = old.at && typeof old.at === 'object' ? old.at : (old.at ? { hp: old.at, max: old.at, conditions: old.at } : {});
        const stamp = { ...was };
        for (const k of Object.keys(v)) stamp[k] = at;
        const next = { ...old, ...v, at: stamp };
        // a figure sent as null was blanked: it goes, as one never set (CodeRabbit on #887: undefined never reached
        // the server, so a blanked figure came back)
        for (const [k, x] of Object.entries(v)) if (x === null && k !== 'conditions') { delete next[k]; delete next.at[k]; }
        s.end.vitals[id] = next;
      }
      for (const [pc, text] of Object.entries(a.where || {})) { if (String(text || '').trim()) s.end.where[pc] = String(text); else delete s.end.where[pc]; }
      if (typeof a.advancement === 'string') s.end.advancement = a.advancement;
      if (a.notes && typeof a.notes === 'object') {
        if (!s.end.notes || typeof s.end.notes !== 'object') s.end.notes = {};
        for (const [pc, text] of Object.entries(a.notes)) { if (String(text || '').trim()) s.end.notes[pc] = String(text); else delete s.end.notes[pc]; }
      }
      // the award box: a whole number, 0 or more, for the party and per PC; a blank one, a fraction or a negative goes;
      // nothing left is no award
      if (a.award === null) s.end.award = null;
      else if (a.award && typeof a.award === 'object') {
        const n = (v) => {
          if (v === '' || v === null || v === undefined || typeof v === 'boolean') return null;
          const x = Number(v);
          return Number.isInteger(x) && x >= 0 ? x : null;
        };
        const byPc = {};
        for (const [pc, v] of Object.entries(a.award.byPc && typeof a.award.byPc === 'object' ? a.award.byPc : {})) if (n(v) !== null) byPc[pc] = n(v);
        const party = n(a.award.party);
        s.end.award = party === null && !Object.keys(byPc).length ? null
          : { unit: a.award.unit === 'cp' ? 'cp' : 'xp', party, byPc };
      }
    },
    // End of night's reminder (spec 5.7): `item` { id } goes up on the players' screen, null takes it down. Only the id
    // is kept: the players' view sends the model's own text for it (players.js). A text an older page sent is ignored.
    remind(s, a) {
      const it = a.item;
      s.reminder = it && typeof it === 'object' && typeof it.id === 'string' && it.id ? { id: it.id } : null;
    },
    // A long rest sets every row to full; `longRest {on: false}` takes it back, with the figures the GM had set.
    longRest(s, a, at) {
      if (a.on === false) {
        for (const v of Object.values(s.end.vitals)) {
          if (v.rested) { if (v.hp === undefined) v.hp = v.rested.hp; if (v.max === undefined) v.max = v.rested.max; delete v.rested; }
          if (v.hp === undefined) delete v.hp;
          if (v.max === undefined) delete v.max;
        }
        delete s.end.longRest;
        delete s.end.longRestAt;
        return;
      }
      for (const v of Object.values(s.end.vitals)) {
        if (v.hp !== undefined || v.max !== undefined) v.rested = { hp: v.hp, max: v.max };
        delete v.hp; delete v.max;
      }
      s.end.longRest = true;
      s.end.longRestAt = at;
    },
  };
  Object.assign(HANDLERS, Fight.FIGHT_HANDLERS, Show.SHOW_HANDLERS, Stage.STAGE_HANDLERS);
  // Show the players an interactive map (its note), or take it down (stage-map.js): only ever its player half's page, which
  // the server lets up only for a map the GM's page lists with a player half that may be shown. Leaving the GM's Map mode
  // leaves it up.
  HANDLERS.mapUp = (s, a) => {
    s.mapUp = a.up === true && typeof a.note === 'string' && a.note.length > 0 && a.note.length <= 1000;
    s.mapNote = s.mapUp ? a.note : null;
    // showing one map takes the other down: a picture up over everything would cover the map the GM just put up
    if (s.mapUp) s.overlay = null;
  };
  // Fight where nobody stands (`panel: { group, place }`): the place goes up as its own panel in the same step as the start,
  // and only when the start is accepted (a losing start or a stale tab's puts nothing up) and the panel is neither up nor
  // switched off as it stands now (show.js fightMayOpen: off means off)
  const fightStartOnly = HANDLERS.fightStart;
  // a row of someone the players are kept from seeing at the scene (stage-state.js keptOff): it goes in unseen
  const unseenIn = (off, r) => Boolean(r) && typeof r === 'object' && r.kind !== 'pc' && r.kind !== 'lair' && off.has(r.note);
  HANDLERS.fightStart = (s, a, at) => {
    const had = s.fight;
    // A Fight from a scene (`scene`, the Stage's Fight) says who it saw could be seen there when it built
    // its list (`scenePrint`, stage-state.js seenPrint: the scene, its panel and where the PCs stand, never the picture).
    // The reducer works it out again from the state it holds and refuses the start whole on any difference, fail closed:
    // no PC and nobody from the scene goes on the players' order from a view the GM has changed (fix wave FG, replacing
    // FE's counter, which two different changes could take to the same number).
    if (!had && typeof a.scene === 'string' && a.scene) {
      // a page older than the sheet sends none: pressing Fight again there would only be refused again (PRENTICE FE M1)
      if (typeof a.scenePrint !== 'string') {
        const err = new Error(`fightStart: ${a.scene} sent no scenePrint (a page older than the server)`);
        err.say = 'This page is older than the sheet: reload it, then press Fight.';
        throw err;
      }
      if (a.scenePrint !== Stage.seenPrint(s, a.scene)) {
        const err = new Error(`fightStart: ${a.scene} changed since the page built its fight`);
        err.say = 'The scene changed in another window: the fight did not start. Check it and press Fight again.';
        throw err;
      }
    }
    // whoever the players are kept from seeing at the scene starts unseen, so the order never names them, whatever an
    // earlier Show marked (Sol FE review, Critical 2)
    const off = !had && typeof a.scene === 'string' && a.scene && Array.isArray(a.rows) ? Stage.keptOff(s, a.scene) : null;
    fightStartOnly(s, off && off.size ? { ...a, rows: a.rows.map((r) => (unseenIn(off, r) ? { ...r, seen: false } : r)) } : a, at);
    const p = a.panel;
    if (had || !s.fight || !p || typeof p !== 'object' || typeof p.group !== 'string' || !p.group) return;
    // `p.downs`: the take-downs the page had seen of it; one since (another tab's) keeps it down (Sol review, C1)
    if (!Show.fightMayOpen(s.panels && s.panels[p.group], Number.isInteger(p.downs) ? p.downs : 0)) return;
    // the scene's beat first, as ▶ registers it: a carried-over scene never up is a panel the players have (Codex review)
    Stage.beatForFight(s, p.group, a.title, p.place, at);
    Show.SHOW_HANDLERS.openPanel(s, { group: p.group, place: typeof p.place === 'string' && p.place ? p.place : null }, at);
    // a scene whose picture is off (its note's `no_picture`, #1041) is up without the place's picture, Fight or ▶
    if (isObj(s.scenes) && isObj(s.scenes[p.group]) && s.scenes[p.group].pictureOff === true) Show.SHOW_HANDLERS.placeOff(s, { group: p.group, on: true }, at);
    // the scene is up now: its PC plan is spent as ▶ spends it (stage-state.js spendPlan), so the planned crew stands there
    Stage.spendPlan(s, p.group, p.companions, at);
  };
  // A Stage Fight's people join one by one after the start (`scene`, `person`, `seenUp`: stage-fight.js): each is asked
  // again of the scene as it is when the join is applied, so a person another tab hid meanwhile never joins (Sol final
  // review, Critical). Refused, the page says who and why.
  const fightJoinOnly = HANDLERS.fightJoin;
  HANDLERS.fightJoin = (s, a0, at) => {
    // "+ the planned foes" on a fight from a scene: the beat's planned foes the players are kept from seeing there join
    // unseen, as at the start (Sol FE review, Critical 2)
    const off = a0 && a0.planned && s.fight && s.fight.id === a0.fight && typeof s.fight.scene === 'string' && Array.isArray(a0.rows) ? Stage.keptOff(s, s.fight.scene, a0.sceneHidden) : null;
    const a = off && off.size ? { ...a0, rows: a0.rows.map((r) => (unseenIn(off, r) ? { ...r, seen: false } : r)) } : a0;
    // a scene's join, onto the fight it was sent for: refused whole when who can be seen there has changed since the start
    // (the start's own panel counts as part of the start: reduce records the print after it, `f.scenePrint`)
    const f = s.fight;
    // no fight of its own running (its start was refused, or it ended): nothing joins, and nothing more is said
    if (!a || a.scene === undefined || !f || f.id !== a.fight) { fightJoinOnly(s, a, at); return; }
    if (f.scene !== a.scene || typeof f.scenePrint !== 'string' || f.scenePrint !== Stage.seenPrint(s, a.scene)) {
      const err = new Error(`fightJoin: ${String(a.scene)} changed since the fight started`);
      err.say = 'The scene changed in another window: nobody from it joined. Check it, then add them on the fight screen.';
      throw err;
    }
    if (!Stage.sceneMayJoin(s, a.scene, a.person, a.seenUp)) {
      const err = new Error(`fightJoin: ${String(a.person)} is not on ${String(a.scene)} for the players now`);
      const who = String(a.personName || '').trim() || 'Someone';
      err.say = `Not in the fight: ${who} was hidden or taken off the scene meanwhile, so the fight left them out.`;
      throw err;
    }
    fightJoinOnly(s, a, at);
  };
  Stage.link(HANDLERS, { addPlaceEntry });

  // Whether the running fight is at a place beat, or has it behind a panel.
  const placeInFight = (s, key) => Boolean(s.fight && (s.fight.beat === key || (s.fight.backdrop && s.fight.backdrop.place === key)));

  // Where Move them takes a group to a place the Plan already has (review I1): the beat whose place it is, or a
  // hub's spot that names it; of several, the first not yet visited, else the first. Null when the Plan has
  // none (the place gets a `pl-` beat of its own). `label` names the beat, and the spot at a hub.
  // `pcs` (Fight here, final review O2): when one of these PCs stands at one of the place's beats or spots now,
  // that one, before the first unvisited.
  function planTarget(model, state, note, pcs) {
    const hits = [];
    for (const b of (model && model.beats) || []) {
      if (b.contingency) continue;
      const spots = b.spots || [];
      if (b.place === note) hits.push({ beat: b.key, spot: null, title: b.title, label: b.title });
      else if (spots.length > 1) {
        const sp = spots.find((x) => x.note === note);
        if (sp) hits.push({ beat: b.key, spot: sp.key, title: b.title, label: `${b.title} · ${sp.name}` });
      }
    }
    const positions = (state && state.positions) || {};
    const standing = (pcs || []).map((p) => positions[p]).filter((x) => x && !x.off);
    const here = hits.find((h) => standing.some((x) => x.beat === h.beat && (h.spot === null || x.spot === h.spot)));
    if (here) return here;
    const visited = (state && state.visited) || {};
    return hits.find((h) => !visited[h.beat]) || hits[0] || null;
  }

  // An action made before an `attach` (queued in another window, or re-applied on a newer state) still
  // names the old keys: map them through what was attached. `key` is an improvised or place beat's
  // (improvise, moveGroup, unplace: review M3).
  const KEY_FIELDS = ['beat', 'point', 'item', 'handout', 'spot', 'group', 'key'];
  function remapKey(attached, k) {
    if (typeof k !== 'string' || !attached) return k;
    let cur = k;
    for (let n = 0; n < 10; n++) {
      let next = has(attached, cur) ? attached[cur] : null;
      if (next === null) {
        const dot = cur.indexOf('.');
        if (dot > 0 && has(attached, cur.slice(0, dot))) next = attached[cur.slice(0, dot)] + cur.slice(dot);
      }
      if (next === null || next === cur) break;
      cur = next;
    }
    return cur;
  }
  function remapAction(attached, a) {
    if (a.type === 'attach' || !attached || !Object.keys(attached).length) return a;
    const out = { ...a };
    for (const f of KEY_FIELDS) if (out[f] != null) out[f] = remapKey(attached, out[f]);
    if (out.to && typeof out.to === 'object') out.to = { ...out.to, beat: remapKey(attached, out.to.beat), spot: remapKey(attached, out.to.spot) };
    // a fight action built before the attach: its groups, rows and thresholds
    const re = (k) => remapKey(attached, k);
    if (Array.isArray(out.groups)) out.groups = out.groups.map(re);
    if (Array.isArray(out.rows)) out.rows = out.rows.map((r) => (r && typeof r === 'object' ? { ...r, group: re(r.group), foeKey: re(r.foeKey) } : r));
    if (Array.isArray(out.thresholds)) out.thresholds = out.thresholds.map((t) => (t && typeof t === 'object' ? { ...t, beat: re(t.beat), key: re(t.key) } : t));
    if (out.backdrop && typeof out.backdrop === 'object') out.backdrop = { ...out.backdrop, group: re(out.backdrop.group), place: re(out.backdrop.place) };
    return out;
  }

  // reduce(state, action, at) -> a new state. An action id already in `applied` changes nothing; an
  // unknown action returns the same object.
  function reduce(state, action, at, received, ctx) {
    if (!action || typeof action !== 'object' || !has(HANDLERS, action.type)) return state;
    if (action.id != null && state.applied && state.applied.includes(action.id)) return state;
    // a title once the session is filed is refused: the state is left as it was
    if (action.type === 'setTitle' && state.filed) return state;
    const s = clone(state);
    // typing a title is not play (D2)
    if (!s.startedAt && action.type !== 'setTitle') s.startedAt = at || null;
    receivedNow = received || at || null;
    try {
      HANDLERS[action.type](s, remapAction(s.attached, action), at || null, received || at || null);
    } finally { receivedNow = null; }
    Stage.settle(state, s);
    // a Fight from a scene: who could be seen there after the start itself (its own panel opened), which its joins ask
    if (action.type === 'fightStart' && !state.fight && s.fight && typeof s.fight.scene === 'string') s.fight.scenePrint = Stage.seenPrint(s, s.fight.scene);
    // what is on the players' screen now against what was: the clocks the grace time reads (spec 5.8), from the time the
    // server got the action when it says (a batch from a page back from a cut shows the players only its end), else `at`
    // `ctx.cover(s)`: what the players' view draws over the panels, which only the server (with the model) can say
    Show.trackUp(s, received || at || null, ctx && typeof ctx.cover === 'function' ? ctx.cover(s) : undefined);
    if (action.id != null) {
      s.applied = (s.applied || []).concat(action.id).slice(-APPLIED_KEEP);
    }
    // the server's keys are never the page's to change
    s.rev = state.rev;
    s.stateId = state.stateId;
    s.recordHash = state.recordHash;
    if (has(state, 'filed')) s.filed = state.filed; else delete s.filed;
    if (has(state, 'aliveAt')) s.aliveAt = state.aliveAt; else delete s.aliveAt;
    if (has(state, 'handedEver')) s.handedEver = state.handedEver;
    return s;
  }

  // A handout's name for the Log: its note's name, else the row's first cell with its links read as words.
  function handoutName(h) {
    if (!h) return '';
    if (h.note) return stem(h.note);
    return String(h.name || '').replace(/\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/g, (m, target, alias) => alias || target.split('/').pop()).trim();
  }

  function cyclePoint(mark) {
    const i = POINT_MARKS.indexOf(mark);
    return i === -1 ? POINT_MARKS[0] : (POINT_MARKS[i + 1] || '');
  }

  // Taking something off takes two clicks within the window: the first arms, the second fires.
  function armClick(armed, id, nowMs, windowMs = 3000) {
    if (armed && armed.id === id && nowMs - armed.at <= windowMs) return { fire: true, armed: null };
    return { fire: false, armed: { id, at: nowMs } };
  }

  const fold = (s) => String(s == null ? '' : s).normalize('NFD').replace(/[̀-ͯ]/g, '').normalize('NFC').toLowerCase();

  // Name, aliases and gm aliases, case and accent blind. A word-prefix match comes before a
  // match inside a word; within a rank, the name's own match comes first, then by name.
  function castSearch(cast, query, limit = 8) {
    const q = fold(query).trim();
    if (!q) return [];
    const rank = (c) => {
      const fields = [[c.name, 0], ...(c.aliases || []).map((x) => [x, 1]), ...(c.gmAliases || []).map((x) => [x, 1])];
      let best = Infinity;
      for (const [text, base] of fields) {
        const t = fold(text);
        if (!t) continue;
        let r = Infinity;
        if (t.startsWith(q)) r = base;
        else if (t.split(/[^\p{L}\p{N}]+/u).some((w) => w.startsWith(q))) r = 2 + base;
        else if (t.includes(q)) r = 4 + base;
        best = Math.min(best, r);
      }
      return best;
    };
    return (cast || [])
      .map((c, i) => ({ c, i, r: rank(c) }))
      .filter((x) => x.r !== Infinity)
      .sort((a, b) => a.r - b.r || fold(a.c.name).localeCompare(fold(b.c.name)) || a.i - b.i)
      .slice(0, limit)
      .map((x) => x.c);
  }

  // A note's side as the GM has it now (plan 6a): the side set tonight, then one carried from an earlier
  // Table Log, then the reader's (`readerAlly`). 'foe' | 'ally' | 'neutral'.
  function sideNow(model, state, note, readerAlly) {
    return FM.noteSide(state.sides, model.sidesCarried, note, readerAlly).side;
  }

  // An improvised beat's title as the page and the record name it (cold drive D2): a scene's own name (the table's entry, then
  // the vault's scene note: a carried-over `sn-` scene's name lives in the model, not the state), else the title it was
  // made with. A typed place keeps the name it was typed as. Never a placeholder while a name exists.
  function improTitle(model, state, i) {
    if (!i || i.newPlace) return i ? i.title : '';
    const c = state.scenes && typeof state.scenes === 'object' ? state.scenes[i.key] : null;
    const m = (model.scenes || []).find((x) => x && x.key === i.key);
    const own = [c && c.name, m && m.name].find((v) => typeof v === 'string' && v.trim());
    return own ? own.trim() : (typeof i.title === 'string' && i.title.trim() ? i.title : 'A scene');
  }
  const improvisedOf = (model, state) => state.improvised.map((i) => (i && !i.newPlace ? { ...i, title: improTitle(model, state, i) } : i));

  // The beats the page shows: the Plan's, the improvised ones, and each beat's "Who's here" with
  // whoever the GM brought in.
  function beatsOf(model, state) {
    const cast = new Map((model.cast || []).map((c) => [c.note, c]));
    // a brought-in ally gets a fight row too (unless the beat already has one), so it has a vitals row
    const broughtFoes = (key, foes) => (state.brought[key] || []).flatMap((x) => {
      const f = (cast.get(x.note) || {}).foe;
      return f && sideNow(model, state, x.note, f.ally) === 'ally' && !foes.some((o) => o.note === x.note) ? [{ ...f, key: `${key}.brought.${x.note}`, broughtIn: true }] : [];
    });
    const real = (model.beats || []).map((b) => {
      const extra = (state.brought[b.key] || []).map((x) => {
        const c = cast.get(x.note) || {};
        return { key: `${b.key}.brought.${x.note}`, note: x.note, name: c.name || x.name, knownAs: '', count: 1,
          wants: c.wants || '', playAs: c.playAs || '', dead: !!c.dead, brought: true };
      });
      if (!extra.length) return b;
      const foes = b.foes || [];
      return { ...b, who: (b.who || []).concat(extra), foes: foes.concat(broughtFoes(b.key, foes)) };
    });
    // A place beat (plan 6a Task 7) is an improvised beat at a place: a known one (`place`, its people from the
    // model's placePeople, v8's placeBeat) or one typed tonight (`newPlace`, nobody yet). No Points, no If-they.
    // Its people's foes are keyed under it; anyone but a creature joins a fight benched.
    const impro = improvisedOf(model, state).map((i) => {
      const place = typeof i.place === 'string' && i.place ? i.place : null;
      const people = place ? ((model.placePeople && model.placePeople[place]) || []).filter((n) => typeof n === 'string') : [];
      const who = people.map((note) => {
        const c = cast.get(note) || {};
        return { key: `${i.key}.who.${note}`, note, name: c.name || stem(note), knownAs: '', count: 1, wants: c.wants || '', playAs: c.playAs || '', dead: !!c.dead };
      }).concat((state.brought[i.key] || []).filter((x) => !people.includes(x.note))
        .map((x) => ({ key: `${i.key}.brought.${x.note}`, note: x.note, name: x.name, brought: true, count: 1 })));
      const own = people.flatMap((note) => {
        const c = cast.get(note);
        return c && c.foe ? [{ ...c.foe, key: `${i.key}.foe.${note}`, benched: c.type !== 'creature' }] : [];
      });
      return {
        key: i.key, title: i.title, impro: true, contingency: false, sceneNote: null, place, spots: [],
        placeBeat: Boolean(place || i.newPlace), newPlace: Boolean(i.newPlace),
        who, points: [], ifs: [], treasure: [], foes: own.concat(broughtFoes(i.key, own)), handouts: [], entities: place ? [place] : [],
      };
    });
    return real.concat(impro);
  }

  const lower = (x) => String(x == null ? '' : x).trim().toLowerCase();
  // The party note a PC fight row stands for: by path, then by name (decision 18); null when neither holds.
  function partyNoteOf(model, row) {
    const pcs = model.pcs || [];
    // a row saved before #950 holds the PC's underscored file name; the model's is spaced now (Codex)
    const nm = (x) => lower(x).replace(/_/g, ' ');
    // and one saved before #986 holds the file's words, not the note's own name: they come first
    const file = (x) => nm(String(x.note || '').split('/').pop().replace(/\.md$/i, ''));
    const p = pcs.find((x) => x.note === row.note) || pcs.find((x) => nm(row.name) && file(x) === nm(row.name))
      || pcs.find((x) => nm(x.name) && nm(x.name) === nm(row.name));
    return p ? p.note : null;
  }
  const condText = (r) => Fight.statusesOf(r).join(', ');
  // "Changed" means the row differs from where it started; touched and put back is not changed (Review L7).
  // A max corrected in the fight counts (a row from before the start kept its max has none to compare).
  // A pool the row started with (CoC's MP, SAN and Luck, GURPS's FP: step 6b) that moved counts too.
  const POOLS = ['fp', 'mp', 'san', 'luck', 'er'];
  function changed(r) {
    const st = r.start || {};
    const same = (x, y) => JSON.stringify((x || []).slice().sort()) === JSON.stringify((y || []).slice().sort());
    return r.hp !== st.hp || (has(st, 'max') && r.max !== st.max) || !same(r.conds, st.conds)
      || (r.exhaustion || 0) !== (st.exhaustion || 0) || !!r.conc !== !!st.conc
      || POOLS.some((k) => has(st, k) && r[k] !== st[k]);
  }
  // The pools a fight row holds, by the row's own names (fp/fpMax, mp/mpMax, san/sanMax, luck, er/erMax), for the
  // vitals Task 20 writes; a pool the row lacks is left out, so a D&D figure is as before.
  const POOL_FIGURES = ['fp', 'fpMax', 'mp', 'mpMax', 'san', 'sanMax', 'luck', 'er', 'erMax'];
  function poolFigures(r) {
    const out = {};
    for (const k of POOL_FIGURES) if (typeof r[k] === 'number' && Number.isFinite(r[k])) out[k] = r[k];
    if (Object.keys(out).length && r.poolAt) out.poolAt = r.poolAt;
    return out;
  }
  // Each PC's and ally's figures from every fight, ended or running, that changed it or had a status cleared
  // after it: vitals rowId -> [figure], oldest fight first. All are replayed, so a rest between two fights
  // still sees the HP the first one left (a later fight's figure stays the current one).
  function fightFigures(model, state) {
    const out = new Map();
    const allies = new Map();
    const fights = (Array.isArray(state.fights) ? state.fights : []).concat(state.fight && Array.isArray(state.fight.rows) ? [state.fight] : []);
    for (const f of fights) {
      for (const r of f.rows || []) {
        let rowId = null;
        if (r.kind === 'pc') rowId = partyNoteOf(model, r);
        else if (r.kind === 'ally' && r.note) {
          rowId = r.copy > 1 ? `${r.note}#${r.copy}` : r.note;
          if (!allies.has(rowId)) allies.set(rowId, { rowId, ally: true, copy: r.copy || 1, note: r.note, name: r.name, base: { hp: (r.start || {}).hp ?? r.max ?? null, max: r.max ?? null, ...poolBase(r.start || {}, r, nightPools(model)) } });
        }
        // HP and max at their own time, conditions at theirs (Review H1); a row from before them reads `at`
        const at = r.at || f.endedAt || f.startedAt || null;
        const clears = Array.isArray(r.clears) ? r.clears.filter((c) => c && Array.isArray(c.removed)) : [];
        const moved = changed(r);
        if (!rowId || (!moved && !clears.length)) continue;
        if (!out.has(rowId)) out.set(rowId, []);
        // the pools this fight moved (a pool it left alone is not the fight's figure: the vitals keep theirs)
        const st = r.start || {};
        const poolsMoved = POOLS.filter((k) => has(st, k) && r[k] !== st[k]);
        out.get(rowId).push({ changed: moved, hp: r.hp, max: r.max, conditions: condText(r), condAt: r.condAt || at, hpAt: r.hpAt || at, clears, ...poolFigures(r), poolsMoved });
      }
    }
    return { figures: out, allies };
  }
  // A long rest: HP to max, Down and Stable gone, Exhaustion one lower; every other status kept.
  function restedConditions(text) {
    return String(text || '').split(/[,;]/).map((x) => x.trim()).filter(Boolean).flatMap((c) => {
      if (/^(?:Down|Stable)$/i.test(c)) return [];
      const m = /^Exhaustion\s+(\d+)$/i.exec(c);
      if (m) return Number(m[1]) > 1 ? [`Exhaustion ${Number(m[1]) - 1}`] : [];
      return [c];
    }).join(', ');
  }

  // A conditions text with the statuses a clear took off; an Exhaustion clear takes any Exhaustion level.
  function withoutStatuses(text, removed) {
    const gone = new Set(removed);
    const tired = removed.some((x) => /^Exhaustion\b/.test(x));
    return String(text || '').split(/[,;]/).map((x) => x.trim()).filter(Boolean)
      .filter((c) => !gone.has(c) && !(tired && /^Exhaustion\b/i.test(c))).join(', ');
  }

  // The system's vitals columns (model.rules.vitals: the ontology's `run_sheet.vitals`, each { column, field, shape,
  // max?, pcs_only? }), and the pools among them (step 6b: CoC's MP, SAN and Luck, GURPS's FP). Each pool's max is
  // the field its column names (`max`); a model with none has no pools, as D&D.
  function vitalColumns(model) {
    const v = model && model.rules && model.rules.vitals;
    return Array.isArray(v) ? v.filter((c) => c && typeof c === 'object' && typeof c.field === 'string') : [];
  }
  const poolColumns = (model) => vitalColumns(model).filter((c) => c.field !== 'hp' && c.field !== 'conditions');
  // The pools the night holds: the columns', and any other pool the system's fight keeps (model.rules.pools, each
  // { key, max }: GURPS's Energy Reserve), which has no column. Such a pool is replayed like the others, so the next
  // fight that night starts from it, but it is never written to the Table Log (vitalsRecorded reads the columns) and
  // so never carried to the next session.
  function nightPools(model) {
    const cols = poolColumns(model);
    const more = (model && model.rules && Array.isArray(model.rules.pools) ? model.rules.pools : [])
      .filter((p) => p && typeof p.key === 'string' && !cols.some((c) => c.field === p.key))
      .map((p) => ({ field: p.key, max: typeof p.max === 'string' ? p.max : null, column: null }));
    return cols.concat(more);
  }
  const numOr = (...xs) => { for (const x of xs) if (typeof x === 'number' && Number.isFinite(x)) return x; return null; };
  // A pool's current figure as the readers name it: `mpNow`, `sanNow`, `fpNow` (a PC's sheet, a carried figure);
  // Luck is `luck`.
  const nowOf = (o, k) => (k === 'luck' ? o.luck : o[`${k}Now`]);
  // A PC's pools from its sheet's numbers.
  function pcPools(p, cols) {
    const out = {};
    for (const c of cols) { out[c.field] = numOr(nowOf(p, c.field), c.max && p[c.max]); if (c.max) out[c.max] = numOr(p[c.max]); }
    return out;
  }
  // An ally's from its fight row as the reader gave it: a carried figure first (the last Table Log's), then a block's
  // stated start (`fpStart`), then the block's figure. Luck is a PC's alone.
  function allyPools(f, cols) {
    const out = {};
    for (const c of cols) {
      out[c.field] = c.pcs_only ? null : numOr(nowOf(f, c.field), f[`${c.field}Start`], f[c.field], c.max && f[c.max]);
      if (c.max) out[c.max] = numOr(f[c.max], f[c.field]);
    }
    return out;
  }
  // A fought ally's (one only a fight held), from the fight row: where it started, and its maxima.
  function poolBase(start, r, cols) {
    const out = {};
    for (const c of cols) {
      out[c.field] = c.pcs_only ? null : numOr(start[c.field], c.max && r[c.max]);
      if (c.max) out[c.max] = numOr(r[c.max]);
    }
    return out;
  }
  // The pools an end-panel vitals entry holds, as `MP 4` (its column word and figure), for a line about vitals kept for
  // someone the Plan no longer has (the record's Changed since play started, and the end panel's).
  function poolWords(model, v) {
    return poolColumns(model).filter((c) => v && v[c.field] !== undefined && v[c.field] !== null && v[c.field] !== '')
      .map((c) => `${c.column} ${String(v[c.field]).replace(/\s+/g, ' ').trim()}`);
  }

  // Ally rows: one per ally note, a copy row for each extra number a beat holds (`Guard 2`), and any ally a
  // fight held. Each row's figure is the latest of: the note, each fight that changed it, the end panel,
  // a long rest (decision 17). `source` says where the HP came from.
  function vitalRows(model, state, beats, reached) {
    const rows = [];
    const cols = nightPools(model);
    for (const p of model.pcs || []) {
      rows.push({ rowId: p.note, ally: false, copy: 1, note: p.note, name: p.name, base: { hp: p.hpNow ?? p.hpMax ?? null, max: p.hpMax ?? null, ...pcPools(p, cols) } });
    }
    const allies = new Map();
    const inPlay = new Set();
    for (const b of beats) {
      const seen = new Map();
      for (const f of b.foes || []) {
        // the side as the GM has it now: a reader-ally set neutral or foe has no vitals row (review P-S4)
        if (sideNow(model, state, f.note, f.ally) !== 'ally') continue;
        if (reached.has(b.key) || f.broughtIn) inPlay.add(f.note);
        const copy = (seen.get(f.note) || 0) + 1;
        seen.set(f.note, copy);
        if (!allies.has(f.note)) allies.set(f.note, []);
        const list = allies.get(f.note);
        if (!list[copy - 1]) list[copy - 1] = { rowId: copy === 1 ? f.note : `${f.note}#${copy}`, ally: true, copy, note: f.note, name: f.name, base: { hp: f.hpNow ?? f.hp ?? null, max: f.hp ?? null, ...allyPools(f, cols) } };
      }
    }
    for (const list of allies.values()) for (const r of list) if (r) rows.push(r);
    const { figures, allies: fought } = fightFigures(model, state);
    for (const [rowId, r] of fought) {
      if (rows.some((x) => x.rowId === rowId)) continue;
      // an ally in a fight the GM has set to another side since
      if (sideNow(model, state, r.note, true) !== 'ally') continue;
      rows.push(r);
      inPlay.add(r.note);
    }
    const ord = (t) => (typeof t === 'string' ? t : '');
    return rows.map((r) => {
      let o = state.end.vitals[r.rowId] || {};
      const covered = state.end.longRest && (!r.ally || inPlay.has(r.note));
      // an ally who was not in play keeps the figures the GM set before the rest, unless set again since
      if (state.end.longRest && !covered && o.rested) o = { ...o, hp: o.hp !== undefined ? o.hp : o.rested.hp, max: o.max !== undefined ? o.max : o.rested.max };
      const setHp = o.hp !== undefined && o.hp !== '';
      const setMax = o.max !== undefined && o.max !== '';
      const fig = { hp: r.base.hp, max: r.base.max, conditions: '', source: 'note', at: null };
      // each pool (CoC's MP, SAN and Luck, GURPS's FP, Energy Reserve) is a figure of its own, with its own source
      // and time, replayed as HP is: the note's, then each fight that moved it, then the end panel
      const pool = {};
      const maxima = {};
      for (const c of cols) {
        pool[c.field] = { fig: r.base[c.field] ?? null, source: 'note' };
        if (c.max) maxima[c.max] = r.base[c.max] ?? null;
      }
      const steps = [];
      const ffs = figures.get(r.rowId) || [];
      for (const ff of ffs) {
        if (ff.changed) {
          steps.push({ t: ord(ff.hpAt), k: 0, run: () => Object.assign(fig, { hp: ff.hp, max: ff.max ?? fig.max, source: 'fight', at: ff.hpAt }) });
          for (const c of cols) {
            const k = c.field;
            if (!(ff.poolsMoved || []).includes(k) || typeof ff[k] !== 'number') continue;
            // each pool at the time it moved (fight.js stamps `poolAt` per pool; an older row holds one time for all)
            const pa = ff.poolAt && typeof ff.poolAt === 'object' ? ff.poolAt[k] : ff.poolAt;
            steps.push({ t: ord(pa || ff.hpAt), k: 0, run: () => {
              pool[k] = { fig: ff[k], source: 'fight' };
              if (c.max && typeof ff[c.max] === 'number') maxima[c.max] = ff[c.max];
            } });
          }
          // the text is the row's now: a status cleared since is gone already, and its clear below takes it off
          // whatever stands then too (an end-panel edit, a rest's Exhaustion step), never puts the fight's back
          steps.push({ t: ord(ff.condAt), k: 0, run: () => { fig.conditions = ff.conditions; } });
        }
        for (const c of ff.clears) steps.push({ t: ord(c.at), k: 0, run: () => { fig.conditions = withoutStatuses(fig.conditions, c.removed); } });
      }
      // each field has its own time; a 5a row holds one time for all of them, a row with none loses to a fight
      const when = (k) => (o.at && typeof o.at === 'object' ? o.at[k] : o.at);
      if (setMax) steps.push({ t: ord(when('max')), k: 1, run: () => { fig.max = o.max; } });
      if (o.conditions !== undefined) steps.push({ t: ord(when('conditions')), k: 1, run: () => { fig.conditions = o.conditions || ''; } });
      let restSkipped = false;
      // the HP and max the GM set before the rest (the rest set them aside) stand at their own times, before it,
      // so a 0 typed then still means the rest does nothing
      const typed = (x) => x !== undefined && x !== null && x !== '';
      if (covered && o.rested) {
        const rest = ord(state.end.longRestAt);
        const before = (k) => [ord(when(k)), rest].sort()[0];
        if (typed(o.rested.max)) steps.push({ t: before('max'), k: 1, run: () => { fig.max = o.rested.max; } });
        if (typed(o.rested.hp)) steps.push({ t: before('hp'), k: 1, run: () => Object.assign(fig, { hp: o.rested.hp, source: 'end', at: when('hp') || null }) });
      }
      if (covered) {
        // SRD: a creature at 0 HP gets no long rest benefit; its row is left as it is
        steps.push({ t: ord(state.end.longRestAt), k: 2, run: () => {
          if (fig.hp === 0) { restSkipped = true; return; }
          // SRD 5.2.1: a long rest restores a reduced HP maximum too
          if (typeof r.base.max === 'number' && (typeof fig.max !== 'number' || fig.max < r.base.max)) fig.max = r.base.max;
          Object.assign(fig, { hp: fig.max, conditions: restedConditions(fig.conditions), source: 'rest', at: state.end.longRestAt || null });
        } });
      }
      // a long rest moves the HP the GM had set aside, so an HP still set was typed after it
      if (setHp) steps.push({ t: covered ? [ord(when('hp')), ord(state.end.longRestAt)].sort().pop() : ord(when('hp')), k: 3, run: () => Object.assign(fig, { hp: o.hp, source: 'end', at: when('hp') || null }) });
      for (const { field: k } of cols) {
        if (o[k] !== undefined && o[k] !== '') steps.push({ t: ord(when(k)), k: 3, run: () => { pool[k] = { fig: o[k], source: 'end' }; } });
      }
      steps.sort((x, y) => (x.t < y.t ? -1 : x.t > y.t ? 1 : x.k - y.k)).forEach((x) => x.run());
      const pools = {};
      for (const { field: k } of cols) { pools[k] = pool[k].fig; pools[`${k}Source`] = pool[k].source; }
      return { restSkipped, rowId: r.rowId, ally: r.ally, copy: r.copy, note: r.note, name: r.name,
        hp: fig.hp, max: fig.max, conditions: fig.conditions, ...pools, ...maxima,
        set: has(state.end.vitals, r.rowId), rest: fig.source === 'rest', setHp: fig.source === 'end',
        fight: ffs.some((x) => x.changed), source: fig.source, at: fig.at };
    });
  }

  // `now` and `graceMs` (spec 5.8): the record's clock and the vault's grace time; what is put up counts only once it has
  // stayed up that long. With no `now` the wall clock is used; with no `graceMs`, the setting's default.
  // `backdropSeen(note, { panel, place })`: the players' view's own decision for a backdrop (players.js backdropJudge; the
  // server passes it); without it no backdrop note, and no panel's own place, counts.
  function derive(model, state, { now, graceMs = Show.GRACE_MS, backdropSeen = null } = {}) {
    const beats = beatsOf(model, state);
    const byKey = new Map(beats.map((b) => [b.key, b]));
    const spotKeys = new Set();
    const pointKeys = new Set();
    const lootKeys = new Set();
    for (const b of beats) {
      (b.spots || []).forEach((x) => spotKeys.add(x.key));
      (b.points || []).forEach((x) => pointKeys.add(x.key));
      (b.spots || []).forEach((sp) => (sp.points || []).forEach((x) => pointKeys.add(x.key)));
      (b.treasure || []).forEach((x) => lootKeys.add(x.key));
    }
    // a PC's touchpoint is a point of its own key, one per night: `tp:<pc note>` (stage-points.js)
    const touchOf = new Map((model.pcs || []).filter((p) => p.touch).map((p) => [`tp:${p.note}`, p]));
    for (const k of touchOf.keys()) pointKeys.add(k);
    const handoutKeys = new Set((model.handouts || []).map((h) => h.key));

    // A scene was played when its panel stayed up past the grace time (spec 5.8: a flick is not play) or a fight ran there.
    // One rule for a beat's own panel and a hub place's.
    const sceneRan = (k) => Show.sceneRan(state, k, now, graceMs);

    // a beat is reached if it is visited, marked, fired or stopped in, or its scene ran (above); a note filed under it is
    // not play there (One run sheet, Task 5: a note goes under the selected scene, and selecting a scene is not playing it)
    const reached = new Set(Object.keys(state.visited).filter((k) => Show.visitCounted(state, k, now, graceMs)));
    for (const p of Object.values(state.points)) if (p.beat) reached.add(p.beat);
    for (const k of Object.keys(state.fired)) reached.add(k);
    if (state.stopped) reached.add(state.stopped.beat);
    for (const b of beats) if (sceneRan(b.key)) reached.add(b.key);

    // A hub place is reached (PRENTICE review, I1) when a PC moved there, one of its own points is marked, or its scene
    // ran (sceneRan: up past the grace time, or a fight at it). Every sign is kept by this beat's spot key: a place's note
    // Shown is not one, since the same place can be in two beats (PRENTICE final review, I2). A beat of one place is as the beat.
    const placeReached = (b, sp) => {
      const visited = state.visited[b.key];
      return Boolean(visited && typeof visited === 'object' && visited.spots && visited.spots[sp.key] && Show.visitCounted(state, b.key, now, graceMs, sp.key))
        || (sp.points || []).some((p) => state.points[p.key] && POINT_MARKS.includes(state.points[p.key].mark))
        || sceneRan(sp.key);
    };
    const isHub = (b) => (b.spots || []).length > 1;
    // a hub with a place reached is reached itself (Sol final review): never "not reached" beside its place's open points
    for (const b of beats) if (isHub(b) && b.spots.some((sp) => placeReached(b, sp))) reached.add(b.key);

    const pointsBy = { landed: [], missed: [], overtaken: [], open: [] };
    for (const b of beats) {
      if (b.contingency) continue;
      for (const p of b.points || []) {
        const mark = state.points[p.key] && state.points[p.key].mark;
        const row = { key: p.key, beat: b.key, beatTitle: b.title, text: p.text };
        if (POINT_MARKS.includes(mark)) pointsBy[mark].push(row);
        else if (reached.has(b.key)) pointsBy.open.push(row);
      }
      // a hub place's own points: the row says the place, and counts with the beat it hangs on (open only once that place
      // was reached: a hub's visits are kept by place; a beat of one place is as the beat)
      for (const sp of b.spots || []) for (const p of sp.points || []) {
        const mark = state.points[p.key] && state.points[p.key].mark;
        const row = { key: p.key, beat: b.key, beatTitle: `${b.title} \u00b7 ${sp.name}`, text: p.text };
        if (POINT_MARKS.includes(mark)) pointsBy[mark].push(row);
        else if (isHub(b) ? placeReached(b, sp) : reached.has(b.key)) pointsBy.open.push(row);
      }
    }
    // a ticked touchpoint is a landed point whose words are the PC's name and the touch
    for (const [k, pc] of touchOf) {
      const m = state.points[k];
      if (!m || !POINT_MARKS.includes(m.mark)) continue;
      const b = m.beat && byKey.get(m.beat);
      pointsBy[m.mark].push({ key: k, beat: m.beat || null, beatTitle: (b && b.title) || m.beatTitle || 'Touchpoint', text: `${pc.name}: ${pc.touch}` });
    }
    const notReached = beats
      .filter((b) => !b.contingency && !b.impro && !reached.has(b.key))
      .map((b) => ({ key: b.key, title: b.title, note: b.sceneNote || null }));

    const whereEnded = (model.pcs || []).map((pc) => {
      const pos = state.positions[pc.note];
      const text = state.end.where[pc.note] || '';
      // End of night's one-line note (spec 5.7); an older state has no `notes`
      const note = (state.end.notes && typeof state.end.notes === 'object' && state.end.notes[pc.note]) || '';
      const r = { pc: pc.note, name: pc.name, status: 'unplaced', beat: null, spot: null, place: null, spotName: null, title: '', text, note, counted: true };
      if (!pos) return r;
      const beat = byKey.get(pos.beat);
      if (!beat) return { ...r, status: 'gone', title: '(gone from the Plan)' };
      const spot = pos.spot && (beat.spots || []).length > 1 ? (beat.spots.find((x) => x.key === pos.spot) || null) : null;
      if (pos.spot && !spot && (beat.spots || []).length > 1) return { ...r, status: 'gone', beat, title: '(gone from the Plan)' };
      // placed, and stayed the grace time (or its visit saved before stays): until then the placing is setting up, not record (#1024)
      // by her own stay, not the scene's: another PC who stayed longer does not make her placing count (#1024)
      const counted = Show.pcStayCounted(state, pc.note, pos.beat, now, graceMs);
      return { ...r, counted, status: spot ? 'spot' : 'beat', beat, spot,
        place: (spot && spot.note) || beat.place || null,
        spotName: spot && !spot.note ? spot.name : null,
        title: spot ? `${beat.title} · ${spot.name}` : beat.title };
    });

    const vitals = vitalRows(model, state, beats, reached);
    const vitalsRecorded = vitals
      .filter((v) => v.set || v.rest || v.fight)
      .map((v) => {
        // a pool goes into the record only when a fight or the end panel set it, as HP; its max goes with it
        const pools = {};
        for (const c of poolColumns(model)) {
          const k = c.field;
          if (v[`${k}Source`] === 'note' || v[k] === null || v[k] === undefined) continue;
          // a `pcs_only` column (Luck) is never an ally's
          if (c.pcs_only && v.ally) continue;
          pools[k] = v[k];
          if (c.max) pools[c.max] = v[c.max] ?? null;
        }
        return { rowId: v.rowId, ally: v.ally, copy: v.copy, note: v.note, name: v.name,
          hp: v.source === 'note' ? null : v.hp, max: v.max, conditions: v.conditions, source: v.source, at: v.at, ...pools };
      });

    const loot = [];
    for (const b of beats) {
      for (const t of b.treasure || []) {
        const l = state.loot[t.key];
        if (l && l.to) loot.push({ key: t.key, beat: b.key, beatTitle: b.title, text: t.text, item: t.item || l.item || null, to: l.to });
      }
    }

    const titleOf = (key, saved) => (byKey.get(key) ? byKey.get(key).title : saved || '');
    const entries = state.jots.map((j, i) => ({ at: j.at, o: i, beatKey: j.beat, beatTitle: j.beat ? titleOf(j.beat, j.title) : (j.title || ''), text: j.text, id: j.id }))
      .concat(state.events.map((e, i) => ({ at: e.at, o: 1e6 + i, beatKey: e.beat, beatTitle: e.beat ? titleOf(e.beat, e.title) : '', text: e.text, ...(e.fight ? { fight: true } : {}), ...(e.fid != null ? { fid: e.fid } : {}), ...(e.tookBack ? { tookBack: true } : {}) })));
    // a long rest passes over anyone at 0 HP, and says so at the time of the rest
    for (const v of vitals) {
      if (v.restSkipped) entries.push({ at: state.end.longRestAt, o: 2e6, beatKey: null, beatTitle: '', text: `${v.name} is at 0 HP, so the long rest does nothing for them.` });
    }
    const logLines = entries.sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : a.o - b.o)).map(({ o, ...rest }) => rest);

    // one entry per note: the state's entry decides on or off; a carried unmasking shows only when the state is silent
    const unmaskedNow = [];
    const maskedAgain = [];
    const noteIds = new Set([...Object.keys(model.notes || {}), ...Object.keys(state.unmask)]);
    for (const note of noteIds) {
      const since = model.notes && model.notes[note] && model.notes[note].unmask && model.notes[note].unmask.since;
      const u = state.unmask[note];
      if (u) {
        if (u.on) unmaskedNow.push({ note, name: u.name, carried: false });
        else if (since) maskedAgain.push({ note });
      } else if (since) unmaskedNow.push({ note, name: model.notes[note].unmask.name, carried: true });
    }

    // anything keyed that the Plan no longer holds
    const orphans = [];
    const seenBeat = new Map();
    // A beat's title as the actions made in it carried it: a beat known only by a brought-in person or
    // a PC standing there still shows its title, never its key.
    const savedTitle = new Map();
    const keep = (key, title) => { if (key && title && !savedTitle.has(key)) savedTitle.set(key, title); };
    for (const e of state.events) keep(e.beat, e.title);
    for (const j of state.jots) keep(j.beat, j.title);
    for (const p of Object.values(state.points)) keep(p.beat, p.beatTitle);
    for (const l of Object.values(state.loot)) keep(l.beat, l.beatTitle);
    const beatOrphan = (key, title0, use) => {
      if (byKey.has(key)) return;
      const title = title0 || savedTitle.get(key) || '';
      if (!seenBeat.has(key)) { const o = { kind: 'beat', key, text: title || '', beatTitle: title || '', value: [] }; seenBeat.set(key, o); orphans.push(o); }
      const o = seenBeat.get(key);
      if (title && !o.text) { o.text = title; o.beatTitle = title; }
      if (!o.value.includes(use)) o.value.push(use);
    };
    for (const [k, v] of Object.entries(state.visited)) if (Show.visitCounted(state, k, now, graceMs)) beatOrphan(k, v.title, 'visited');
    for (const [k, v] of Object.entries(state.fired)) beatOrphan(k, v.title, 'fired');
    if (state.stopped) beatOrphan(state.stopped.beat, state.stopped.title, 'stopped');
    for (const k of Object.keys(state.brought)) beatOrphan(k, '', 'brought');
    // a jot in a beat the Plan lost: the beat shows, so its jots can be attached to what it became
    for (const j of state.jots) if (j.beat) beatOrphan(j.beat, j.title, 'jotted in');
    for (const [pc, p] of Object.entries(state.positions)) {
      if (!p.beat) continue;
      if (!byKey.has(p.beat)) beatOrphan(p.beat, '', `stood: ${pc}`);
      else if (p.spot && (byKey.get(p.beat).spots || []).length > 1 && !spotKeys.has(p.spot)) orphans.push({ kind: 'spot', key: p.spot, text: '', beatTitle: byKey.get(p.beat).title, value: pc });
    }
    for (const [k, v] of Object.entries(state.points)) if (!pointKeys.has(k)) orphans.push({ kind: 'point', key: k, text: v.text, beatTitle: v.beatTitle, value: v.mark });
    for (const [k, v] of Object.entries(state.loot)) if (!lootKeys.has(k)) orphans.push({ kind: 'loot', key: k, text: v.text, beatTitle: v.beatTitle, value: v.to });
    for (const [k, v] of Object.entries(state.handouts)) if (!handoutKeys.has(k)) orphans.push({ kind: 'handout', key: k, text: v.name || v.text, beatTitle: '', value: 'handed over' });
    // vitals the GM set for a row the model no longer has (a note renamed or dropped mid-session)
    const rowIds = new Set(vitals.map((v) => v.rowId));
    const given = (x) => x !== undefined && x !== null && x !== '';
    for (const [id, v] of Object.entries(state.end.vitals)) {
      if (rowIds.has(id) || !v || typeof v !== 'object') continue;
      const hp = given(v.hp) ? v.hp : (v.rested && given(v.rested.hp) ? v.rested.hp : null);
      const max = given(v.max) ? v.max : (v.rested && given(v.rested.max) ? v.rested.max : null);
      const conditions = String(v.conditions || '').trim();
      if (hp === null && max === null && !conditions) continue;
      const m = /^(.*)#(\d+)$/.exec(id);
      orphans.push({ kind: 'vitals', key: id, note: m ? m[1] : id, copy: m ? Number(m[2]) : 1, text: '', beatTitle: '', value: { hp, max, conditions } });
    }

    // Up past grace (spec 5.8): a note or a panel key that stayed on the players' screen the grace time, as players.js drew
    // it. A panel's own place, which the reducer cannot name, is kept as `<key>#place` while the panel shows it with no
    // backdrop, and as `<key>#place|<backdrop>` behind a backdrop; either is seen only when the players' view drew it
    // there (the judge's 'own').
    // A page's derive has no `now`: it gets the wall clock.
    // The own places as players.js draws them (placeOf): a beat's panel shows the beat's place; a hub place's panel its
    // note, else the beat's. A beat of one place has no panel of its own place (groupsOf): a PC whose position kept that
    // place's key stands on the beat's panel, counted by `<beat>#place~` (show.js visibleNotes), never by the spot's note.
    const ownPlace = new Map();
    const hubSpots = new Set();
    for (const b of beats) {
      if (b.place) ownPlace.set(b.key + Show.OWN_PLACE, b.place);
      const hub = (b.spots || []).length > 1;
      if (!hub && b.place) ownPlace.set(`${b.key}${Show.OWN_PLACE}~`, b.place);
      if (hub) for (const sp of b.spots) { hubSpots.add(sp.key); if (sp.note || b.place) ownPlace.set(sp.key + Show.OWN_PLACE, sp.note || b.place); }
    }
    // What the players' screen drew behind a panel: the caller's judge, the players' view's own decision (players.js
    // backdropJudge, the server passes it): 'itself', 'caption', 'own' (the panel's own place in its stead) or 'none'. A
    // judge that fails, or none given (a page's derive), is 'none': neither a backdrop note nor any panel's own place
    // counts. Under-counting is safe; the record never lists what the screen did not draw.
    const outcomeOf = (note, behind) => {
      if (typeof backdropSeen !== 'function') return 'none';
      try { return backdropSeen(note, behind); } catch { return 'none'; }
    };
    const upTimes = state.upTimes && typeof state.upTimes === 'object' ? state.upTimes : {};
    // a panel's own place counts only when the judge says the panel drew it ('own'): behind a backdrop (`<key>#place|<b>`)
    // or with none (`<key>#place`, `<beat>#place~`); a blank panel (a withheld or unnamed place with no picture) names none
    const placeShownBy = (k) => {
      const at = k.indexOf(Show.OWN_PLACE);
      if (at < 0) return null;
      const bar = k.indexOf(`${Show.OWN_PLACE}|`);
      const place = ownPlace.get(bar < 0 ? k : k.slice(0, bar + Show.OWN_PLACE.length)) || null;
      if (!place) return null;
      const behind = bar < 0 ? null : k.slice(bar + Show.OWN_PLACE.length + 1);
      return outcomeOf(behind, { panel: k.slice(0, at), place }) === 'own' ? place : null;
    };
    // a note that is a backdrop kind counts as itself only when the screen drew it so; a person by its own clock
    // a text paper (a showable doc with no picture) is drawn as its name, 'caption': handed over all the same (cold drive D8)
    const asItself = (note) => {
      if (!(Show.backdropInfo(model, note) || Show.PICTURE.test(note))) return true;
      const o = outcomeOf(note);
      return o === 'itself' || (o === 'caption' && (model.showableDocs || []).includes(note));
    };
    // Shown over everything (the overlay): its token counts for its note (a person, a place, a map, a handout), or for its
    // picture when it has no note, once it stayed up past grace and the players' view drew it (the judge's `overlay`
    // decision; none given, never)
    const overlaysUp = Object.keys(upTimes).map((k) => ({ k, o: Show.overlayKeyOf(k) }))
      .filter((x) => x.o && Show.stayedUp(state, x.k, now, graceMs) && outcomeOf(null, { overlay: x.o }) === 'itself').map((x) => x.o);
    const overlayUp = (note) => overlaysUp.some((o) => (o.note || o.pic) === note);
    const upPastGrace = (note) => (asItself(note) && Show.stayedUp(state, note, now, graceMs))
      || Object.keys(upTimes).some((k) => placeShownBy(k) === note && Show.stayedUp(state, k, now, graceMs))
      || overlayUp(note);

    // Contingencies that fired: the explicit Fire (older states), one whose scene stayed up past grace, or one fought in
    // (at once). A scene is the beat's panel or one of its places'.
    // a fight set up and never fought (Fight here alone) fires nothing (final review, Important 2)
    const foughtAt = new Set([...(Array.isArray(state.fights) ? state.fights : []), ...(state.fight ? [state.fight] : [])]
      .filter((f) => f && typeof f === 'object' && typeof f.scene === 'string' && Show.fightPlayed(f)).map((f) => f.scene));
    const fired = Object.entries(state.fired).map(([beat, v]) => ({ beat, title: titleOf(beat, v.title) }));
    for (const b of beats) {
      if (!b.contingency || has(state.fired, b.key)) continue;
      // a beat's panel, or a hub place's (a beat of one place has only the beat's panel)
      const scenes = [b.key, ...(b.spots || []).map((sp) => sp.key).filter((k) => hubSpots.has(k))];
      if (scenes.some((k) => foughtAt.has(k) || Show.stayedUp(state, k, now, graceMs))) fired.push({ beat: b.key, title: b.title });
    }

    // Handouts handed over: those handed over by hand, then every Plan handout, map or picture that stayed up past grace,
    // then any other picture that did (shown from Find), once each
    const handedOver = Object.entries(state.handouts).map(([key, v]) => ({ key, text: v.text, name: v.name || '', note: v.note }));
    const listed = new Set(handedOver.map((h) => h.note).filter(Boolean));
    for (const h of model.handouts || []) {
      // handed over already (by hand, or its note): its picture is that handout too, never a second line
      if (has(state.handouts, h.key) || (h.note && listed.has(h.note))) { if (h.note) listed.add(h.note); if (h.pic) listed.add(h.pic); continue; }
      if (![h.note, h.pic].some((x) => typeof x === 'string' && x && upPastGrace(x))) continue;
      handedOver.push({ key: h.key, text: h.text || '', name: handoutName(h), note: h.note || null });
      if (h.note) listed.add(h.note);
      if (h.pic) listed.add(h.pic);
    }
    for (const note of [].concat(model.showableDocs || [], model.showableMaps || [], model.showablePics || [])) {
      if (typeof note !== 'string' || !note || listed.has(note) || !upPastGrace(note)) continue;
      listed.add(note);
      handedOver.push({ key: note, text: '', name: /\.md$/i.test(note) ? stem(note) : stem(note).replace(/\.[^./]+$/, ''), note });
    }
    // People Shown (#989): a person (the model's note, else the cast's, as the players' view finds one) put on the players' screen and left up past grace, by the time first Shown. A PC is no
    // one Shown (placing is its own line), a place or a picture is listed above.
    const shownPeople = Object.entries(state.shownEver && typeof state.shownEver === 'object' ? state.shownEver : {})
      .filter(([note]) => ['npc', 'creature'].includes(String((has(model.notes || {}, note) ? model.notes[note] : (model.cast || []).find((c) => c.note === note) || {}).type || '').toLowerCase()) && upPastGrace(note))
      .map(([note, at]) => ({ note, at: typeof at === 'string' ? at : '' }));
    // a picture the screen drew that no list offers (shown from Find): the up times know it; past grace and drawn as itself
    // (upPastGrace's players' view check), once per picture path
    for (const note of Object.keys(upTimes)) {
      if (!Show.PICTURE.test(note) || note.includes(Show.OWN_PLACE) || listed.has(note) || !upPastGrace(note)) continue;
      listed.add(note);
      handedOver.push({ key: note, text: '', name: stem(note).replace(/\.[^./]+$/, ''), note });
    }
    // a picture shown over everything by itself (no note), from Find, Read or a note's text: handed over as one shown behind
    // a panel is
    for (const o of overlaysUp) {
      if (o.note || listed.has(o.pic)) continue;
      listed.add(o.pic);
      handedOver.push({ key: o.pic, text: '', name: stem(o.pic).replace(/\.[^./]+$/, ''), note: o.pic });
    }
    // and every one the record has listed as seen before (the server's `handedEver`): the players saw it, whatever the
    // Plan offers now
    for (const h of Array.isArray(state.handedEver) ? state.handedEver : []) {
      if (!h || typeof h !== 'object' || typeof h.note !== 'string' || !h.note || listed.has(h.note)) continue;
      listed.add(h.note);
      handedOver.push({ key: String(h.key || h.note), text: String(h.text || ''), name: String(h.name || ''), note: h.note });
    }

    return {
      beats, reached, whereEnded, pointsBy, notReached, orphans, vitals, vitalsRecorded, loot,
      log: logLines,
      stopped: state.stopped ? { beat: state.stopped.beat, title: titleOf(state.stopped.beat, state.stopped.title) } : null,
      fired,
      improvised: improvisedOf(model, state),
      handedOver,
      shownPeople,
      upPastGrace,
      // the notes shown over everything past grace (the overlay), for the record's Threads in play
      overlayNotes: [...new Set(overlaysUp.map((o) => o.note).filter(Boolean))],
      unmaskedNow, maskedAgain,
      // the sides the GM set this session, one per note, for the Table Log's Sides set
      sidesSet: Object.entries(state.sides && typeof state.sides === 'object' ? state.sides : {})
        .filter(([, side]) => FM.isSide(side)).map(([note, side]) => ({ note, side })),
      advancement: state.end.advancement || '',
      award: state.end.award && typeof state.end.award === 'object' ? state.end.award : null,
      fight: fightView(model, state, byKey, unmaskedNow),
      fightLog: logLines.filter((l) => l.fight),
      afterFight: afterFightOf(model, state, unmaskedNow),
    };
  }

  // The GM's name for a fight row: unmasked when Unmask is on (this session or carried), then the copy number.
  function namer(rows, unmaskedNow) {
    const unmasked = new Map(unmaskedNow.map((u) => [u.note, u.name]));
    return (r) => FM.gmName(r, (note) => unmasked.get(note) || null, FM.copiesOf(rows, r));
  }

  // The running fight with what the page draws from it: rows (a PC row whose note left the party marked
  // `gone`), whose panel shows, which rows are Bloodied and which thresholds are lit now.
  function fightView(model, state, byKey, unmaskedNow) {
    const f = state.fight;
    if (!f || typeof f !== 'object') return null;
    const raw = Array.isArray(f.rows) ? f.rows : [];
    const name = namer(raw, unmaskedNow);
    const rows = raw.map((r) => ({ ...r, gmName: name(r), ...(r.kind === 'pc' && !partyNoteOf(model, r) ? { gone: true } : {}) }));
    const acting = FM.actingRow({ ...f, rows }, null);
    const bloodied = new Set(rows.filter((r) => FM.isBloodied(r)).map((r) => r.id));
    const lit = new Set();
    for (const t of f.thresholds || []) if (rows.some((r) => FM.isLit(t, r))) lit.add(t.key);
    return { ...f, view: { rows, acting, bloodied, lit, beatGone: !byKey.has(f.beat) } };
  }

  // The last ended fight's rows that still hold a status, for the After the fight box; null while a fight
  // runs or when none is left.
  function afterFightOf(model, state, unmaskedNow) {
    if (state.fight) return null;
    const fights = Array.isArray(state.fights) ? state.fights : [];
    const f = fights[fights.length - 1];
    if (!f) return null;
    const rows = Array.isArray(f.rows) ? f.rows : [];
    const name = namer(rows, unmaskedNow);
    const left = rows.filter((r) => r.kind !== 'lair' && Fight.statusesOf(r).length)
      .map((r) => ({ id: r.id, kind: r.kind, note: r.note, name: name(r), statuses: Fight.statusesOf(r) }));
    return left.length ? { fight: f.id, title: f.title || '', rows: left } : null;
  }

  return { emptyState, upgrade, reduce, derive, cyclePoint, armClick, castSearch, planTarget, fightFigures, vitalColumns, poolWords };
}));
