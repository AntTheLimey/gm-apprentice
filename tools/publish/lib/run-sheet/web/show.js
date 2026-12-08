'use strict';
// What the GM shows the players (plan 5b decisions 6, 11 and 12). UMD like state.js: `module.exports` under
// node, `window.RunSheetShow` in a page, where it loads before state.js. state.js merges SHOW_HANDLERS into
// its own `reduce`; `groupsOf` says which panels the players' screen has.
//
// The state only says what the GM asked for: `panels[group] = { people, backdrop, placeOff }`, keyed by
// position (a beat key, or a hub spot's key), and `shownEver[note]`. Whether a note may go up at all, and
// under which name, is decided on the server by players.js, never here: `reduce` has no model.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.RunSheetShow = factory();
}(typeof self !== 'undefined' ? self : this, function () {
  const isObj = (v) => Boolean(v) && typeof v === 'object' && !Array.isArray(v);

  // The PCs who share a position, one group each: a beat, or a spot of a beat with more than one (a hub). The party's
  // companions standing there are the group's `companions` (#982).
  // In run order (the Plan's beats, then the improvised ones; within a beat, the beat itself, then its
  // spots), so a panel stays put when a PC joins it. Off-screen, unplaced and gone PCs are in none.
  //
  // `{ open: true }` (#914) also gives each panel the GM opened (`panels[key].open`) where no PC stands yet: a place up
  // on the players' screen by itself, in the same run order, so it keeps its spot when PCs arrive. Its `pcs` is [].
  // Which panel a position stands at, the one rule (groupsOf, and the stranded Move's guard, panelUpNow): at beat `beat`,
  // whose places are `spotKeys`, on the slot `slotSpot` (a hub place's key, or null for the beat's own). A beat of one
  // place is no hub: whoever stands at it is on the beat's panel, whatever spot key their position kept (Sol review, I2).
  function standsAt(pos, beat, spotKeys, slotSpot) {
    if (!pos || pos.off || pos.beat !== beat) return false;
    const hub = spotKeys.length > 1;
    const at = hub && pos.spot && spotKeys.includes(pos.spot) ? pos.spot : null;
    return at === slotSpot;
  }

  function groupsOf(model, state, { open = false } = {}) {
    const asked = (state && isObj(state.panels)) ? state.panels : {};
    const beats = (model.beats || []).concat(((state && state.improvised) || []).map((i) => ({ key: i.key, spots: [] })));
    const positions = (state && state.positions) || {};
    const groups = [];
    for (const b of beats) {
      const spots = b.spots || [];
      const hub = spots.length > 1;
      const slots = [{ key: b.key, spot: null }].concat(hub ? spots.map((x) => ({ key: x.key, spot: x.key })) : []);
      const spotKeys = spots.map((x) => x.key);
      for (const slot of slots) {
        const standing = (p) => standsAt(positions[p.note], b.key, spotKeys, slot.spot);
        const pcs = (model.pcs || []).filter(standing).map((p) => p.note);
        // the party's companions standing here (#982) go with the group; they make none of their own (no PC, no scene: it
        // happens off camera), so a companion placed alone shows only on a panel the GM put up there. The key is there
        // only when one stands here, so a vault with none reads as before.
        // only with a PC here: a panel the GM opened, or a fight's or a backdrop's, shows no companion standing there alone
        const companions = pcs.length ? (model.companions || []).filter(standing).map((p) => p.note) : [];
        // `hidden` (Ant, Session 17): the GM took it off the players' screen with PCs still there; the page lists it to bring
        // back, the players' view leaves it out. All off (panelPart) is the same: one rule (both reviews)
        if (pcs.length || (open && isObj(asked[slot.key]) && asked[slot.key].open === true)) groups.push({ key: slot.key, beat: b.key, spot: slot.spot, pcs, ...(companions.length ? { companions } : {}), ...(isObj(asked[slot.key]) && (asked[slot.key].hidden === true || asked[slot.key].allOff === true) ? { hidden: true } : {}) });
      }
    }
    return groups;
  }

  // The (already cloned) state's panel for a position, made when first named.
  function panelOf(s, group) {
    if (!isObj(s.panels)) s.panels = {};
    if (!isObj(s.panels[group])) s.panels[group] = { people: [], backdrop: null, placeOff: false };
    const p = s.panels[group];
    if (!Array.isArray(p.people)) p.people = [];
    return p;
  }

  // Shown is seen: every fight row of the note, and any row that joins later (decision 6).
  function markShown(s, note, at) {
    if (!isObj(s.shownEver)) s.shownEver = {};
    if (!s.shownEver[note]) s.shownEver[note] = at || true;
    if (s.fight && Array.isArray(s.fight.rows)) {
      for (const r of s.fight.rows) if (r.note === note && !r.seen) { r.seen = true; r.at = at; }
    }
  }

  // A take-down (✕, Hide, ■): the panel's entry is kept, bare and down, never deleted, and counts its take-downs in `downs`
  // (Sol review, C1), so a Fight sent by a page that has not yet heard of a take-down can be told from one sent by a page
  // that has (fightMayOpen's `seen`). Down it reads as a panel never opened: no people, no backdrop, its place not off, not
  // open. `as` is what a panel PCs stand at keeps instead (hidden, place off).
  // A panel with no entry and nobody standing there has nothing to take down: nothing is written, as before.
  function takeDown(s, group, as) {
    if (!isObj(s.panels)) s.panels = {};
    if (!as && !isObj(s.panels[group])) return;
    const was = isObj(s.panels[group]) ? s.panels[group] : {};
    const downs = (Number.isInteger(was.downs) && was.downs > 0 ? was.downs : 0) + 1;
    s.panels[group] = { people: [], backdrop: null, placeOff: false, ...(as || {}), downs };
  }

  // The overlay (the Stage's Show over everything, spec "The players' screen"): one picture over every panel until the GM
  // takes it down; another replaces it, and a fight keeps running underneath. `s.overlay = { pic, note }` (either may be
  // null, not both) or null. Whether it may go up, and under which caption, is players.js's decision (overlayOf), never
  // the reducer's. A note shown over everything is shown (the reveal, as a panel's Show): `shownEver` marks it at once; the
  // record counts it only once it stayed up the grace time (its `upTimes` token, OVER below).
  const PIC_PATH = /\.(jpe?g|png|webp|gif|svg|avif)$/i;
  function overlayOf(s) {
    const o = s && isObj(s.overlay) ? s.overlay : null;
    if (!o) return null;
    const pic = typeof o.pic === 'string' && o.pic && PIC_PATH.test(o.pic) ? o.pic : null;
    const note = typeof o.note === 'string' && o.note && !o.note.startsWith('new:') ? o.note : null;
    return pic || note ? { pic, note } : null;
  }
  // The overlay's clock key in `upTimes`: `#over|["<pic>","<note>"]`, which no note path, panel key or `#place` token
  // clashes with. overlayKeyOf reads one back (null for any other key).
  const OVER = '#over|';
  const overlayKey = (o) => OVER + JSON.stringify([o.pic || null, o.note || null]);
  function overlayKeyOf(k) {
    if (typeof k !== 'string' || !k.startsWith(OVER)) return null;
    try {
      const [pic, note] = JSON.parse(k.slice(OVER.length));
      return overlayOf({ overlay: { pic, note } });
    } catch { return null; }
  }

  const SHOW_HANDLERS = {
    // Show over everything (the overlay): `pic` and/or `note`; neither takes it down
    overlay(s, a, at) {
      const o = overlayOf({ overlay: { pic: a.pic, note: a.note } });
      s.overlay = o;
      if (o && o.note) markShown(s, o.note, at);
    },
    // Show who (#982): the players now know a placed companion by name. Only that: no panel is made, opened or changed, so
    // nothing the GM switched off comes back; its tile is on whichever panel it stands with
    seeCompanion(s, a, at) {
      if (typeof a.note !== 'string' || !a.note) return;
      markShown(s, a.note, at);
    },
    // On a panel, or off it. Off leaves the person seen: the players have seen them.
    show(s, a, at) {
      if (!a.group || typeof a.note !== 'string' || !a.note) return;
      const p = panelOf(s, a.group);
      if (a.on) {
        // `move` (#913): one person stands in one place; Shown at another, they leave the panels they were on
        if (a.move) for (const [k, other] of Object.entries(s.panels)) if (k !== a.group && isObj(other) && Array.isArray(other.people)) other.people = other.people.filter((x) => x !== a.note);
        if (!p.people.includes(a.note)) p.people.push(a.note);
        // Shown puts the panel up, PCs placed there or not: the GM's Show is the act that puts something on the screen
        p.open = true;
        delete p.hidden;
        // the GM's Show is the reveal: the panel and its NPCs come back on (both reviews: a person Shown on a panel with
        // NPCs or All off was marked seen, and named in the order, while the players saw nothing)
        delete p.allOff;
        delete p.npcsOff;
        markShown(s, a.note, at);
      } else p.people = p.people.filter((x) => x !== a.note);
    },
    // A beat's people who have notes, and its place.
    showBeat(s, a, at) {
      if (!a.group) return;
      const p = panelOf(s, a.group);
      for (const note of Array.isArray(a.people) ? a.people : []) {
        if (typeof note !== 'string' || !note) continue;
        if (!p.people.includes(note)) p.people.push(note);
        markShown(s, note, at);
      }
      if (typeof a.place === 'string' && a.place) p.backdrop = a.place;
      // the scene's own place shows again, a typed one too, whatever Hide or the old Place on panel left (Codex)
      p.placeOff = false;
      p.open = true;
      delete p.hidden;
      delete p.allOff;
      if ((Array.isArray(a.people) ? a.people : []).length) delete p.npcsOff;
    },
    // A beat's Hide (#952): what the GM put on its panel comes off, and its place. Nobody standing there, the panel goes;
    // PCs there, it comes off the players' screen too (Ant, Session 17: a PC not shown is simply not shown), kept bare and
    // hidden until something is Shown on it or a PC moves in. The fight's panel too (off means off).
    hideBeat(s, a) {
      if (typeof a.group !== 'string' || !a.group) return;
      const positions = isObj(s.positions) ? s.positions : {};
      // PCs only: a companion alone makes no scene (#982)
      const here = Object.keys(positions).filter((n) => { const p = positions[n]; return p && !p.off && !p.companion && (p.beat === a.group || p.spot === a.group); });
      // the fight's panel too (decision 2, off means off): the fight keeps running on the GM's side
      if (!here.length) { takeDown(s, a.group, null); return; }
      // PCs there keep their panel, bare: made if the state had none yet (a beat whose place showed by default)
      takeDown(s, a.group, { placeOff: true, hidden: true });
    },
    // A place or a map behind the panel; null goes back to the group's own place.
    backdrop(s, a) {
      if (!a.group) return;
      const p = panelOf(s, a.group);
      p.backdrop = typeof a.note === 'string' && a.note ? a.note : null;
      // a picture or place Shown puts the panel up, as a person Shown does
      if (p.backdrop) { p.open = true; delete p.hidden; delete p.allOff; }
    },
    // What a panel shows the players, part by part (Ant, 2026-12-02: "show/hide the PCs, the NPCs, or everything"):
    // `part` pcs, npcs or all, `on` false to hide it. Only the asking changes: who stands there and what was Shown are
    // kept, so turning a part back on puts it back as it was. Kept by position, as Place on panel is.
    panelPart(s, a) {
      if (typeof a.group !== 'string' || !a.group || !['pcs', 'npcs', 'all'].includes(a.part)) return;
      const p = panelOf(s, a.group);
      const key = { pcs: 'pcsOff', npcs: 'npcsOff', all: 'allOff' }[a.part];
      if (a.on) delete p[key]; else p[key] = true;
    },
    // Place on panel, off or on. Kept by position, so it holds for PCs who arrive later.
    placeOff(s, a) {
      if (!a.group) return;
      panelOf(s, a.group).placeOff = !!a.on;
    },
    // A panel of its own for a place (#914), beside the ones already up, PCs there or not. The place beat it is keyed
    // by is made first, by the page (`improvise`).
    openPanel(s, a, at) {
      if (typeof a.group !== 'string' || !a.group) return;
      const p = panelOf(s, a.group);
      // a panel that was off comes up empty: an older save's closed panel may still hold people (Codex)
      if (p.open !== true) { p.people = []; if (!a.place) p.backdrop = null; }
      p.open = true;
      delete p.hidden;
      delete p.allOff;
      // its place, when the page names it: shown again if Place on panel had it off, and the players have seen it,
      // so wrap-up can offer to publish it
      if (typeof a.place === 'string' && a.place) { p.placeOff = false; markShown(s, a.place, at); }
    },
    // Off the players' screen: the panel and what the GM put on it, the running fight's too (off means off); a panel
    // PCs stand at is hidden and emptied (Ant, Session 17: the ✕ took nothing off while PCs stood there), kept on the GM
    // page's list to bring back.
    closePanel(s, a) {
      if (typeof a.group !== 'string' || !a.group) return;
      const positions = isObj(s.positions) ? s.positions : {};
      // PCs only: a companion alone makes no scene (#982)
      const standing = Object.keys(positions).filter((n) => { const p = positions[n]; return p && !p.off && !p.companion && (p.beat === a.group || p.spot === a.group); });
      // mid-fight too (decision 2, off means off): the fight keeps running on the GM's side
      const here = standing.length > 0;
      // a panel PCs stand at may have no entry yet (it showed by default): made, hidden
      // everything on it goes with it (Ant: no blank pane, no faces left behind); only the GM page lists it to bring back
      takeDown(s, a.group, here ? { placeOff: true, open: false, hidden: true } : null);
    },
  };

  // The one answer to "which panels do the players see" (players.js and the Stage both ask it): every group, the GM's
  // open panels too, less the ones taken off (hidden, or All off: groupsOf marks both). Off means off (the GM,
  // 2026-12-04, decision 2): a running fight never keeps up or brings back a panel switched off; its order rides only on
  // the fight's panels that are up. `fightGroupKeys` is fight-math.js's (passed in: show.js loads without it); with no
  // fight running, or none given, no group is the fight's. Gives { groups, fightGroups }.
  function visibleGroups(model, state, { fightGroupKeys = null } = {}) {
    const all = groupsOf(model, state, { open: true });
    const f = state && state.fight;
    const fighting = !!(f && typeof f === 'object' && Array.isArray(f.rows));
    const groups = all.filter((g) => !g.hidden);
    const up = new Set(groups.map((g) => g.key));
    const fightGroups = fighting && typeof fightGroupKeys === 'function' ? fightGroupKeys(f, all).filter((k) => up.has(k)) : [];
    return { groups, fightGroups };
  }

  // The running fight's ticked PCs standing on no panel the players can see (decision 6, off means off): a panel taken
  // down mid-fight leaves them in the fight but on no screen, so the GM's view says so and offers one move. Gives
  // { pcs: [{ note, at }], target, move }: `at` is the group key they stand at (null when not placed), `target` the
  // first of the fight's own groups that is up ({ key, beat, spot }, null when every one is down), and `move(title)` the
  // run sheet's own moveAll action that brings them all there (null with no target). No fight, or nobody stranded:
  // `pcs` is []. `fightGroupKeys` as visibleGroups takes it.
  function strandedPcs(model, state, { fightGroupKeys = null } = {}) {
    const f = state && state.fight;
    const none = { pcs: [], target: null, move: () => null };
    if (!f || typeof f !== 'object' || !Array.isArray(f.rows)) return none;
    const all = groupsOf(model, state, { open: true });
    const up = new Set(visibleGroups(model, state, { fightGroupKeys }).groups.map((g) => g.key));
    const pcs = [];
    for (const r of f.rows) {
      if (!r || r.kind !== 'pc' || !r.in || typeof r.note !== 'string' || !r.note || pcs.some((x) => x.note === r.note)) continue;
      const g = all.find((x) => x.pcs.includes(r.note));
      if (g && up.has(g.key)) continue;
      pcs.push({ note: r.note, at: g ? g.key : null });
    }
    if (!pcs.length) return none;
    const key = (Array.isArray(f.groups) ? f.groups : []).find((k) => up.has(k)) || null;
    const g = key ? all.find((x) => x.key === key) : null;
    const target = g ? { key: g.key, beat: g.beat, spot: g.spot } : null;
    // `ifUp`: the reducer refuses the move when that panel is no longer up (taken down in another tab since the note was drawn)
    // `ifUpSpots`: the places of the target's beat, so the reducer (which has no model) tells who stands at that panel by
    // groupsOf's own rule (standsAt): a beat of one place is its beat's panel, whatever spot key a PC there kept
    const tb = target ? (model.beats || []).find((b) => b.key === target.beat) : null;
    const ifUpSpots = ((tb && tb.spots) || []).map((x) => x.key);
    const move = (title) => (target ? { type: 'moveAll', pcs: pcs.map((x) => x.note), companions: [], to: { beat: target.beat, spot: target.spot, title: String(title || '') }, ifUp: target.key, ifUpSpots } : null);
    return { pcs, target, move };
  }

  // Fight where no PC stands puts the scene's place up as its own panel (#914), only where the panel is neither up already
  // nor switched off (hidden, All off: decision 2, off means off). One rule: each page asks it of the panel it sees before
  // it sends a fightStart with `panel`, and the reducer asks it again of the panel as it is when the start is accepted.
  // `seen` (the reducer's second asking): the take-downs the page had seen of that panel (`panel.downs` in the action). A
  // panel taken down since then was the GM's choice the page never heard of, so it stays down (Sol review, C1: fail closed;
  // an older page that sends none has seen none).
  const downsOf = (panel) => (isObj(panel) && Number.isInteger(panel.downs) && panel.downs > 0 ? panel.downs : 0);
  const fightMayOpen = (panel, seen) => (seen === undefined || downsOf(panel) === (Number.isInteger(seen) && seen > 0 ? seen : 0))
    && (!isObj(panel) || (panel.open !== true && panel.hidden !== true && panel.allOff !== true));

  // Whether a panel is on the players' screen now, from the state alone (the reducer has no model): not hidden or All off,
  // and opened by the GM or with a PC standing there (a companion alone makes no scene, #982). The stranded Move asks it
  // of its destination when the move is applied (decision 6: a panel taken down since the note was drawn stays down).
  // `spotKeys` (the action's `ifUpSpots`): the places of the panel's beat, so "a PC standing there" is groupsOf's own rule
  // (standsAt); an action without them (an older page's) keeps the plain match of the position's key.
  function panelUpNow(s, key, spotKeys) {
    const p = s && isObj(s.panels) ? s.panels[key] : null;
    if (isObj(p) && (p.hidden === true || p.allOff === true)) return false;
    if (isObj(p) && p.open === true) return true;
    const pcsThere = Object.values((s && s.positions) || {}).filter((x) => x && !x.off && !x.companion);
    if (!Array.isArray(spotKeys)) return pcsThere.some((x) => (x.spot || x.beat) === key);
    const keys = spotKeys.filter((k) => typeof k === 'string' && k);
    const beat = keys.includes(key) ? key.slice(0, key.indexOf('.spot.')) : key;
    const slot = keys.includes(key) ? key : null;
    return pcsThere.some((x) => standsAt(x, beat, keys, slot));
  }

  // What the players see of a panel, by the switches players.js applies: nothing when the panel is off the screen (hidden,
  // All off), no PCs when their faces are off, no NPCs when theirs are. A missing panel shows nobody. The Stage's Fight
  // builds its roster from this, so the fight starts with who the players see.
  function panelShows(panel) {
    const off = !isObj(panel) || panel.hidden === true || panel.allOff === true;
    return { pcs: !off && panel.pcsOff !== true, npcs: !off && panel.npcsOff !== true };
  }

  // The people the players see on a panel. `panel` is `state.panels[key]`.
  function panelPeople(panel) {
    if (!panelShows(panel).npcs) return [];
    return Array.isArray(panel.people) ? panel.people.filter((x) => typeof x === 'string' && x) : [];
  }

  // Flicking isn't an event (one run sheet spec 5.8): something put up counts for the record only once it has stayed up the
  // grace time. The default of `vault.run_sheet.counts_after_seconds` (5), in ms; the server passes the vault's own.
  const GRACE_MS = 5000;

  // What a backdrop note (not a picture file, not a place typed tonight) is to the players, one rule for players.js (which
  // draws it) and derive (which counts it): a showable map (never the GM half of a pair), else a handout the player site
  // publishes, else a place; the model's entry for it (`portrait`, `name`, `named`, `withheld`), or null when the players'
  // screen never puts it up.
  const GM_SUFFIX = /\s*\(GM\)\s*$/i;
  const PICTURE = /\.(jpe?g|png|webp|gif|svg|avif)$/i;
  const stemOf = (p) => String(p || '').split('/').pop().replace(/\.md$/i, '');
  const own = (o, k) => Boolean(o) && Object.prototype.hasOwnProperty.call(o, k);
  function backdropInfo(model, note) {
    if (typeof note !== 'string' || !note || PICTURE.test(note)) return null;
    const m = model || {};
    const gmMaps = new Set((m.mapPairs || []).map((x) => x && x.gm));
    if ((m.showableMaps || []).includes(note) && !gmMaps.has(note) && !GM_SUFFIX.test(stemOf(note))) return (m.mapNotes || {})[note] || null;
    if ((m.showableDocs || []).includes(note) && !GM_SUFFIX.test(stemOf(note))) return (m.docNotes || {})[note] || null;
    // a place the Plan names, else any place in the vault a group can be moved to; a map is a place only as a showable map
    const n = own(m.notes, note) ? m.notes[note] : (own(m.placeNotes, note) ? m.placeNotes[note] : null);
    return n && n.docType !== 'map' && String(n.type || '').toLowerCase() === 'location' ? n : null;
  }

  // What is on the players' screen now, from the state alone (the reducer has no model), item for item as players.js draws
  // a panel:
  // - each panel up by panelUpNow (the state's own answer to visibleGroups), by its key;
  // - its people (panelPeople: none when NPCs or All are off), less the party's companions (players.js shows a companion
  //   only on the party row) and anyone made up at the table (`new:Name`, no note);
  // - unless the PCs switch is off, the PCs standing there, and the companions standing with them (only beside a PC);
  // - its backdrop, whatever Place on panel says (players.js draws `asked.backdrop` regardless; Place on panel only takes
  //   off the scene's own place). players.js may draw the backdrop itself, the panel's own place in its stead (a note
  //   with no picture), or nothing (a refused picture): that decision needs the vault, so with Place on panel on the own
  //   place behind it is kept too, as `<key>#place|<backdrop>`, and derive counts whichever the players' view's own
  //   decision says was drawn (players.js backdropJudge), neither without one;
  // - with no backdrop and Place on panel on, its own place, as `<key>#place` (a Plan beat's, a hub place's or the night's
  //   place beat's: derive maps it from the beat, and counts it only when the players' view drew it: a withheld or
  //   unnamed place with no picture is a blank panel).
  // Not here: a fight's foe tiles (fight naming is its own, instant). players.js also keeps a pictureless backdrop that is
  // the place a pre-#914 Fight here put behind the panel (`fight.backdrop`, older states only): the judge calls it
  // 'caption', so neither it nor the own place behind it counts, the safe way (a place left out, never one added).
  // Keys are note paths, panel keys (a beat key, or `<beat>.spot.<hash>`) and `#place` tokens, which never clash.
  // `cover` is the players' view's own decision, which the server alone can make (it has the model): `{ overlay, map }`,
  // each true (drawn, the default when not said) or false (refused, or not on): a drawn overlay or Map covers every panel
  // under it, so the panels' clocks wait while it is up; a refused overlay draws nothing, so it counts nothing and the
  // panels under it keep running. Under a drawn Map nothing is counted (whether the overlay shows over it is the page's
  // look, the safe side is none).
  const OWN_PLACE = '#place';
  function visibleNotes(s, cover) {
    const cv = isObj(cover) ? cover : {};
    const panels = s && isObj(s.panels) ? s.panels : {};
    const positions = s && isObj(s.positions) ? s.positions : {};
    const placed = Object.entries(positions).filter(([, p]) => isObj(p) && !p.off);
    const companions = new Set(placed.filter(([, p]) => p.companion).map(([n]) => n));
    const at = (p) => p.spot || p.beat;
    const keys = new Set(Object.keys(panels));
    for (const [, p] of placed) if (!p.companion && typeof at(p) === 'string') keys.add(at(p));
    const out = new Set();
    // the overlay over everything, by its own token: derive counts it by players.js's decision (overlayOf), never as a note
    const over = overlayOf(s);
    // a drawn overlay goes over the Map too (players.css: .ovl over .mapup), so it counts with the Map up; the Map alone
    // counts nothing, and covers the panels under it
    if (over && cv.overlay !== false) return [overlayKey(over)];
    if (s && s.mapUp === true && cv.map !== false) return [];
    // Show the place alone (spec 2.8, 3.14): the players see that one panel, its place with no faces, and nothing else.
    // Two at once: players.js shows the first in the players' order, which needs the model; none is counted (the record
    // never lists what the screen may not have drawn).
    const alone = [...keys].filter((k) => panelUpNow(s, k) && aloneKeyOf(s, [k]));
    if (alone.length > 1) return [...out];
    for (const key of keys) {
      if (!panelUpNow(s, key) || (alone.length && key !== alone[0])) continue;
      out.add(key);
      if (alone.length) {
        const bare = isObj(panels[key]) ? panels[key] : {};
        const behind = typeof bare.backdrop === 'string' && bare.backdrop ? bare.backdrop : null;
        if (behind) out.add(behind);
        if (bare.placeOff !== true) out.add(behind ? `${key}${OWN_PLACE}|${behind}` : key + OWN_PLACE);
        continue;
      }
      const panel = isObj(panels[key]) ? panels[key] : null;
      for (const note of panel ? panelPeople(panel) : []) if (!companions.has(note) && !note.startsWith('new:')) out.add(note);
      if (!panel || panel.pcsOff !== true) {
        const pcs = placed.filter(([, p]) => !p.companion && at(p) === key).map(([n]) => n);
        for (const note of pcs) out.add(note);
        if (pcs.length) for (const [note, p] of placed) if (p.companion && at(p) === key) out.add(note);
      }
      const back = panel && typeof panel.backdrop === 'string' && panel.backdrop ? panel.backdrop : null;
      if (back) out.add(back);
      if (panel && panel.placeOff === true) continue;
      out.add(back ? `${key}${OWN_PLACE}|${back}` : key + OWN_PLACE);
    }
    // A PC whose position kept a place's key (`spot`) stands on that place's panel only in a hub; in a beat of one place
    // players.js draws them on the beat's own panel (groupsOf's standsAt), which the reducer cannot tell from the state.
    // So the beat's own place is kept as well, as `<beat>#place~`, while that panel is not taken off and shows its place
    // (no backdrop, Place on panel on); derive counts it only for a beat that is no hub, and a hub place's token only for
    // a hub. A beat panel already up counts by its own `<beat>#place` above.
    for (const [, p] of alone.length ? [] : placed) {
      if (p.companion || typeof p.spot !== 'string' || !p.spot || p.spot === p.beat || typeof p.beat !== 'string') continue;
      const b = isObj(panels[p.beat]) ? panels[p.beat] : null;
      if (out.has(p.beat) || (b && (b.hidden === true || b.allOff === true || b.placeOff === true || (typeof b.backdrop === 'string' && b.backdrop)))) continue;
      out.add(`${p.beat}${OWN_PLACE}~`);
    }
    return [...out];
  }

  // Show the place alone (spec 2.8, 3.14): of `keys` (panel keys, in the players' order), the first whose scene is up showing
  // its place alone, else null. players.js draws that panel alone; one rule for it, the clocks and the GM's status.
  function aloneKeyOf(s, keys) {
    const scenes = s && isObj(s.scenes) ? s.scenes : {};
    const panels = s && isObj(s.panels) ? s.panels : {};
    return (Array.isArray(keys) ? keys : []).find((k) => isObj(scenes[k]) && scenes[k].alone === true && isObj(panels[k]) && panels[k].open === true) || null;
  }
  // Whether a panel up is off the players' screen for now because another scene shows its place alone (the GM's "On their
  // screen" says so). `fightGroupKeys` as visibleGroups takes it.
  function hiddenByAlone(model, state, key, opts = {}) {
    const keys = visibleGroups(model, state, opts).groups.map((g) => g.key);
    const a = aloneKeyOf(state, keys);
    return Boolean(a) && a !== key && keys.includes(key);
  }

  // Whether a note (or a panel key) has stayed on the players' screen `graceMs` in all, counting from `since` to `now` while
  // it is still up. No up time known is never past grace: a flash is never offered for publishing (spec 5.8). With no `now`
  // the wall clock is used (a page's derive), never "counts at once".
  const msOf = (t) => (t instanceof Date ? t.getTime() : typeof t === 'number' ? t : Date.parse(t));
  const upFor = (e, now) => {
    const done = Number.isFinite(e.ms) ? e.ms : 0;
    if (!e.since) return done;
    const open = msOf(now === undefined || now === null ? Date.now() : now) - msOf(e.since);
    return done + (Number.isFinite(open) && open > 0 ? open : 0);
  };
  function stayedUp(s, note, now, graceMs = GRACE_MS) {
    const e = s && isObj(s.upTimes) ? s.upTimes[note] : null;
    return isObj(e) && upFor(e, now) >= graceMs;
  }

  // Whether a scene ran tonight (spec 5.8): its panel stayed up past the grace time (a flick is not play), or a fight ran
  // there (the running one, or one ended). One rule for the record (state.js derive) and the Stage's sceneDelete.
  // Whether a fight was fought (final review, Important 2): Start, or a combat action the GM recorded (fight.js `acted`,
  // damage before initiative included). Fight here alone is setup. An ended fight saved before the flags counts.
  function fightPlayed(f) {
    if (!isObj(f)) return false;
    const own = (k) => Object.prototype.hasOwnProperty.call(f, k);
    if (!own('started') && !own('acted')) return true;
    return f.started === true || f.acted === true;
  }

  // A fight counts only once it was played (fightPlayed, round 2): one set up and ended unplayed ran nothing there.
  function sceneRan(s, key, now, graceMs = GRACE_MS) {
    const f = s && isObj(s.fight) && fightPlayed(s.fight) ? s.fight : null;
    const fought = Boolean(f && (f.scene === key || (Array.isArray(f.groups) && f.groups.includes(key))))
      || (s && Array.isArray(s.fights) ? s.fights : []).some((x) => x && x.scene === key && fightPlayed(x));
    return fought || stayedUp(s, key, now, graceMs);
  }

  // Whether the party's visit to a scene counts (#1024): setting up before play is not play. A PC counts there once they have
  // stayed the grace time, standing now (`visited[beat].now`, who since when) or in a stay that ended (`stood`, the longest
  // stay in ms per place key). `spotKey` asks about one hub place; none asks about the beat and all its places. A visit saved
  // before stays were kept has neither, and counts as it always did.
  function visitCounted(s, beat, now, graceMs = GRACE_MS, spotKey = null) {
    const v = s && isObj(s.visited) ? s.visited[beat] : null;
    if (!isObj(v)) return false;
    if (!isObj(v.stood)) return true;
    const ours = (k) => !spotKey || k === spotKey;
    if (Object.entries(v.stood).some(([k, ms]) => ours(k) && ms >= graceMs)) return true;
    const t = msOf(now === undefined || now === null ? Date.now() : now);
    return Object.values(isObj(v.now) ? v.now : {}).some((e) => isObj(e) && ours(e.k) && stayFor(e, t) >= graceMs);
  }
  // Whether one PC's placing counts: her own stay at that scene has run the grace time (a standing one by its clock, End of
  // night's credit at once). A scene with no stay data for her (a visit saved before stays were kept, or no visit) counts.
  function pcStayCounted(s, pc, beat, now, graceMs = GRACE_MS) {
    const v = s && isObj(s.visited) ? s.visited[beat] : null;
    if (!isObj(v) || !isObj(v.stood)) return true;
    const e = isObj(v.now) ? v.now[pc] : null;
    return !isObj(e) || stayFor(e, now === undefined || now === null ? Date.now() : now) >= graceMs;
  }
  // How long a PC's stay has run (ms) at `t`: what a server stop or restart banked (`ms`) and the open span since `since`.
  // A stay End of night closed while the PC stood there (`ended`) is play: it counts whatever the grace time (#1024).
  function stayFor(e, t) {
    if (e.ended === true) return Infinity;
    const open = e.since ? msOf(t) - msOf(e.since) : 0;
    return (Number.isFinite(e.ms) ? e.ms : 0) + (Number.isFinite(open) && open > 0 ? open : 0);
  }
  // The visit clocks as the screen clocks are (pauseUp, resumeUp): a stay's open span is banked when the server stops or
  // is found dead, and starts again when it is back, so time with the server down never counts toward a visit (#1024).
  function bankStays(s, end) {
    let any = false;
    for (const v of Object.values(s && isObj(s.visited) ? s.visited : {})) {
      for (const e of Object.values(isObj(v) && isObj(v.now) ? v.now : {})) {
        if (!isObj(e) || !e.since) continue;
        const span = end === null ? 0 : end - msOf(e.since);
        e.ms = (Number.isFinite(e.ms) ? e.ms : 0) + (Number.isFinite(span) && span > 0 ? span : 0);
        e.since = null;
        any = true;
      }
    }
    return any;
  }

  // How long until the first thing on the players' screen now, not yet past grace, passes it (ms, at least 0), or null when
  // nothing is waiting. The server re-writes the record then, so the last thing put up in a night still reaches it.
  function nextGraceMs(s, now, graceMs = GRACE_MS) {
    let next = null;
    for (const e of Object.values(s && isObj(s.upTimes) ? s.upTimes : {})) {
      if (!isObj(e) || !e.since) continue;
      const left = graceMs - upFor(e, now);
      if (left > 0 && (next === null || left < next)) next = left;
    }
    // a PC standing at a scene not yet the grace time counts there when they pass it (#1024)
    const t = msOf(now === undefined || now === null ? Date.now() : now);
    for (const v of Object.values(s && isObj(s.visited) ? s.visited : {})) {
      for (const e of Object.values(isObj(v) && isObj(v.now) ? v.now : {})) {
        const left = isObj(e) && e.since ? graceMs - stayFor(e, t) : 0;
        if (left > 0 && (next === null || left < next)) next = left;
      }
    }
    return next;
  }

  // The reducer's bookkeeping after every action: what came up starts its clock at `at`, what went down adds its span.
  function trackUp(s, at, cover) {
    if (!at || !Number.isFinite(msOf(at))) return;
    if (!isObj(s.upTimes)) s.upTimes = {};
    const up = new Set(visibleNotes(s, cover));
    for (const note of up) {
      const e = s.upTimes[note];
      if (!isObj(e)) s.upTimes[note] = { since: at, ms: 0 };
      else if (!e.since) e.since = at;
    }
    for (const [note, e] of Object.entries(s.upTimes)) {
      if (up.has(note) || !isObj(e) || !e.since) continue;
      const span = msOf(at) - msOf(e.since);
      s.upTimes[note] = { since: null, ms: (Number.isFinite(e.ms) ? e.ms : 0) + (Number.isFinite(span) && span > 0 ? span : 0) };
    }
  }

  // A server stopping: every open span ends at `at`, its time kept (nothing is shown while no server runs). True when any
  // span was open.
  function pauseUp(s, at) {
    if (!s || !at || !Number.isFinite(msOf(at))) return false;
    let any = bankStays(s, msOf(at));
    if (!isObj(s.upTimes)) return any;
    for (const [note, e] of Object.entries(s.upTimes)) {
      if (!isObj(e) || !e.since) continue;
      const span = msOf(at) - msOf(e.since);
      s.upTimes[note] = { since: null, ms: (Number.isFinite(e.ms) ? e.ms : 0) + (Number.isFinite(span) && span > 0 ? span : 0) };
      any = true;
    }
    return any;
  }

  // A server starting: a span left open (a stop that never closed it: a crash) ends at `lastAlive`, the last time the old
  // server is known to have run (its last state or record write), capped at `at`, so what the record listed stays and the
  // downtime never counts (spec 5.8); with no `lastAlive` it adds nothing. What is up starts again at `at`. True when
  // anything changed.
  function resumeUp(s, at, lastAlive = null, cover) {
    if (!s || !at || !Number.isFinite(msOf(at))) return false;
    const end = lastAlive !== null && lastAlive !== undefined && Number.isFinite(msOf(lastAlive)) ? Math.min(msOf(lastAlive), msOf(at)) : null;
    // the visit clocks: a span left open ends at `end`; every stay of a PC still placed starts again at `at`
    let stays = bankStays(s, end);
    for (const v of Object.values(isObj(s.visited) ? s.visited : {})) {
      for (const e of Object.values(isObj(v) && isObj(v.now) ? v.now : {})) {
        if (isObj(e) && !e.since) { e.since = at; stays = true; }
      }
    }
    if (!isObj(s.upTimes)) return stays;
    const before = JSON.stringify(s.upTimes);
    for (const e of Object.values(s.upTimes)) {
      if (!isObj(e) || !e.since) continue;
      const span = end === null ? 0 : end - msOf(e.since);
      e.ms = (Number.isFinite(e.ms) ? e.ms : 0) + (Number.isFinite(span) && span > 0 ? span : 0);
      e.since = null;
    }
    trackUp(s, at, cover);
    return stays || JSON.stringify(s.upTimes) !== before;
  }

  return { overlayOf, overlayKey, overlayKeyOf, OVER, aloneKeyOf, hiddenByAlone, pauseUp, resumeUp, groupsOf, visibleGroups, strandedPcs, panelPeople, panelShows, fightMayOpen, downsOf, panelUpNow, visibleNotes, stayedUp, sceneRan, visitCounted, pcStayCounted, stayFor, fightPlayed, nextGraceMs, trackUp, GRACE_MS, OWN_PLACE, PICTURE, backdropInfo, SHOW_HANDLERS };
}));
