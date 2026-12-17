'use strict';
// The Stage's scene state (the Stage plan, Task 3). UMD like show.js: `module.exports` under node, `window.RunSheetStage`
// in a page, where it loads after show.js and before state.js. state.js merges STAGE_HANDLERS into its own `reduce` as it
// does SHOW_HANDLERS, then calls `link` so a scene put up can place its PCs with state.js's own `move`.
//
// `s.scenes[key] = { name, people, hidden, pcs, things, backdrop, made, place, savedTo }`, keyed by position: a one-place
// beat's key, or a hub place's spot key (`<beat>.spot.<hash>`, never the beat's own). `people` is the roster (hidden ones
// stay in it; `hidden` says which the players do not see), `pcs` the PCs planned for a scene not up, `things` everything
// that is not a person. `made` is 'prep' or 'table' ('table' unless the action says 'prep'). A scene is up when its panel
// (`s.panels[key]`, the same key) is open: every effect on the players' screen goes through show.js's handlers, so the
// Show log (`shownEver`) and the panel rules are the ones the GM already knows. Every change is an action, so a stale
// tab's action is applied onto the newer state and nothing is lost.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./show'));
  else root.RunSheetStage = factory(root.RunSheetShow);
}(typeof self !== 'undefined' ? self : this, function (Show) {
  const SH = Show.SHOW_HANDLERS;
  const isObj = (v) => Boolean(v) && typeof v === 'object' && !Array.isArray(v);
  const str = (v) => typeof v === 'string' && v !== '';
  let move = null; // state.js's HANDLERS.move, set by `link`
  let H = null; // state.js's HANDLERS (unimprovise), set by `link`
  let addPlaceEntry = null; // state.js's typed-place entry (addPlace's body), set by `link`

  // The scene for a key, made when first named. `a.made` only counts when it makes the scene.
  function sceneOf(s, key, a) {
    if (!isObj(s.scenes)) s.scenes = {};
    if (!isObj(s.scenes[key])) {
      s.scenes[key] = { name: '', people: [], hidden: [], pcs: [], things: [], backdrop: null, made: a && a.made === 'prep' ? 'prep' : 'table', place: null, savedTo: null };
    }
    const c = s.scenes[key];
    for (const f of ['people', 'hidden', 'pcs', 'things']) if (!Array.isArray(c[f])) c[f] = [];
    return c;
  }
  const isUp = (s, key) => isObj(s.panels) && isObj(s.panels[key]) && s.panels[key].open === true;
  const add = (list, x) => { if (!list.includes(x)) list.push(x); };
  const drop = (list, x) => list.filter((y) => y !== x);

  // A position key to the place a PC stands at: a hub spot's key is `<beat>.spot.<hash>`.
  function placeOfKey(key) {
    const dot = key.indexOf('.');
    return dot > 0 ? { beat: key.slice(0, dot), spot: key } : { beat: key, spot: null };
  }

  // A key that is not the Plan's: a beat is `b-`/`c-<hash>` and a hub spot `<beat>.spot.<hash>`; a carry-over scene (`sn-`) or one
  // made at the table is neither. Such a scene's PCs stand at an improvised beat of its key, so show.js's `groupsOf` gives them
  // a panel and the run sheet has a beat row for them.
  const isPlanKey = (key) => key.includes('.') || /^[bc]-/.test(key);
  function ensureBeat(s, key, c, at) {
    if (isPlanKey(key) || !Array.isArray(s.improvised) || s.improvised.some((i) => i.key === key)) return;
    // its own name when the table has it (a carried-over scene's comes with its seed); never a placeholder written into the
    // state, which the record would then log (cold drive D2): the readers name a nameless one (state.js improTitle)
    s.improvised.push({ key, title: str(c.name) ? c.name : '', at, ...(c.place ? { place: c.place } : {}) });
  }

  // What a save writes, as one short word: the package as it stands. `savedRev` holds the word of the package a save
  // actually wrote, so a scene changed since (or whose package was refused) reads as unsaved. Order does not matter.
  function fingerprint(c) {
    const list = (v) => (Array.isArray(v) ? v.filter((x) => typeof x === 'string').slice().sort() : []);
    const o = c && typeof c === 'object' ? c : {};
    // once a scene is saved its note keeps the name it was saved under: renaming it later is not an unsaved change
    // "No picture" (#1003) is a change the note must take (its backdrop emptied): in the word only while on, so every
    // word saved before stays as it was
    const parts = [o.savedTo ? '' : String(o.name || ''), String(o.place || ''), list(o.people), list(o.hidden), list(o.things), String(o.backdrop || '')];
    if (o.pictureOff === true) parts.push('no picture');
    const text = JSON.stringify(parts);
    let h = 0x811c9dc5;
    for (let i = 0; i < text.length; i++) { h ^= text.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
    return h.toString(16);
  }

  // A scene shown as the place alone keeps its people off the panel (they stay in the scene): whatever put someone on it
  // (Show brings the NPCs back on) is followed by this, and a scene with no picture off keeps the place's picture off.
  function keepSwitches(s, key, c, at) {
    if (!isUp(s, key)) return;
    if (c.alone) { SH.panelPart(s, { group: key, part: 'pcs', on: false }, at); SH.panelPart(s, { group: key, part: 'npcs', on: false }, at); }
    if (c.pictureOff) SH.placeOff(s, { group: key, on: true }, at);
  }

  // Shown people are no longer hidden in the scene at that key (when it has one).
  function unhide(s, key, notes) {
    const c = isObj(s.scenes) && isObj(s.scenes[key]) ? s.scenes[key] : null;
    if (c && Array.isArray(c.hidden)) c.hidden = c.hidden.filter((n) => !notes.includes(n));
  }

  // Whoever the scene holds hidden comes off its panel's list (the scene's hidden list is the truth).
  function dropHidden(s, key, c, at) {
    const panel = isObj(s.panels) && isObj(s.panels[key]) ? s.panels[key] : null;
    if (!panel || !Array.isArray(panel.people)) return;
    for (const note of c.hidden) if (panel.people.includes(note)) SH.show(s, { group: key, note, on: false }, at);
  }

  // A scene put up by a Fight (state.js fightStart's panel): its beat as ▶ registers it (sceneUp's ensureBeat), so a
  // carried-over (`sn-`) scene never up is a panel the players' screen has (Codex review). The scene's entry, when the
  // table has one, gives the title and place; else the Fight's own.
  function beatForFight(s, key, title, place, at) {
    if (!str(key)) return;
    const c = isObj(s.scenes) && isObj(s.scenes[key]) ? s.scenes[key] : {};
    ensureBeat(s, key, { name: c.name || (str(title) ? title : ''), place: c.place || (str(place) ? place : null) }, at);
  }

  // A carried-over (`sn-`) or table-made (`t-`) scene that has no beat yet gets its beat in the same step as a Show.
  function registerScene(s, group, at) {
    if (str(group) && !isPlanKey(group) && (/^(sn|t)-/.test(group) || (isObj(s.scenes) && isObj(s.scenes[group])))) {
      ensureBeat(s, group, isObj(s.scenes) && isObj(s.scenes[group]) ? s.scenes[group] : {}, at);
    }
  }

  // The PC plan is spent as the scene goes up: the planned PCs move there and the plan empties. Put it up (sceneUp) and a
  // Fight that puts the scene's panel up (state.js fightStart) both spend it here, so a fight never leaves the crew
  // planned for a scene the players see (the GM's chip and the players' screen tell one story).
  // `companions` (#982): which of the planned are the party's companions, as the page knows it
  // `keepFighters`: a PC ticked into the fight (running or paused) stays where they stand, so the players' turn order never
  // goes with a panel the crew row moved (Codex review: a crew chip on a scene that is down, or a second tab's queued
  // scenePc, then ▶). The page says so beforehand with the crew box's words (stage-crew.js refuse). A Fight's own start
  // spends without it: the PCs it ticked in are the ones it moves.
  const fighting = (s) => new Set(isObj(s.fight) && Array.isArray(s.fight.rows) ? s.fight.rows.filter((r) => isObj(r) && r.kind === 'pc' && r.in && str(r.note)).map((r) => r.note) : []);
  function spend(s, key, c, companions, at, keepFighters = false) {
    if (move && c.pcs.length) {
      const to = { ...placeOfKey(key), title: c.name || '' };
      const comp = Array.isArray(companions) ? companions : null;
      const held = keepFighters ? fighting(s) : new Set();
      for (const pc of c.pcs) if (!held.has(pc)) move(s, { pc, to, ...(comp ? { companion: comp.includes(pc) } : {}) }, at);
    }
    c.pcs = [];
  }
  // the same for a scene the table already has an entry for (a fight's panel on a scene never touched has no plan)
  function spendPlan(s, key, companions, at) {
    const c = isObj(s.scenes) && isObj(s.scenes[key]) ? s.scenes[key] : null;
    if (c && Array.isArray(c.pcs)) spend(s, key, c, companions, at);
  }

  const STAGE_HANDLERS = {
    // The run sheet's Show, with one addition: shown on a carried-over (`sn-`) or table-made (`t-`) scene that has no beat yet,
    // it registers the scene's beat in the same step, so the panel is a group the players' screen has.
    // A Show is the reveal: the person is no longer hidden in that scene, so the hidden list stays the one truth a take-down
    // reads (Sol review: a take-down never un-hides anyone by what an older panel list says).
    show(s, a, at) {
      if (a && a.on) registerScene(s, a.group, at);
      SH.show(s, a, at);
      if (a && a.on && str(a.group) && str(a.note)) unhide(s, a.group, [a.note]);
    },
    // The run sheet's Show of a beat's people: the same reveal for each.
    showBeat(s, a, at) {
      SH.showBeat(s, a, at);
      if (a && str(a.group) && Array.isArray(a.people)) unhide(s, a.group, a.people.filter(str));
    },
    // A picture or place Shown is a Show as much as a person is: the same registration, so the panel is a group the
    // players' screen has (review: a backdrop on a scene not up used to write a panel nobody saw).
    backdrop(s, a, at) {
      if (a && typeof a.note === 'string' && a.note) registerScene(s, a.group, at);
      SH.backdrop(s, a, at);
    },
    sceneName(s, a) {
      if (!str(a.key) || typeof a.name !== 'string') return;
      const name = a.name.trim();
      if (!name) return;
      sceneOf(s, a.key, a).name = name;
    },
    // `kind`: 'person' (people and creatures) to the roster, anything else to things. Up, a shown person goes on the panel.
    sceneAdd(s, a, at) {
      if (!str(a.key) || !str(a.note)) return;
      const c = sceneOf(s, a.key, a);
      if (a.kind === 'thing') { add(c.things, a.note); return; }
      add(c.people, a.note);
      // roster only (final review): adding to a scene that is up never puts anyone on the players' screen. Show, the play
      // button or the arrow back do that; a person already on the panel stays there
      if (isUp(s, a.key)) {
        const on = isObj(s.panels[a.key]) && Array.isArray(s.panels[a.key].people) && s.panels[a.key].people.includes(a.note);
        if (!on) add(c.hidden, a.note);
      }
    },
    sceneRemove(s, a, at) {
      if (!str(a.key) || !str(a.note)) return;
      const c = sceneOf(s, a.key, a);
      c.people = drop(c.people, a.note);
      c.hidden = drop(c.hidden, a.note);
      c.things = drop(c.things, a.note);
      c.pcs = drop(c.pcs, a.note);
      if (isObj(c.counts)) delete c.counts[a.note];
      if (isUp(s, a.key)) SH.show(s, { group: a.key, note: a.note, on: false }, at);
    },
    // Hidden stays in the scene; only the players' screen changes.
    sceneHide(s, a, at) {
      if (!str(a.key) || !str(a.note)) return;
      const c = sceneOf(s, a.key, a);
      if (a.hidden) add(c.hidden, a.note); else c.hidden = drop(c.hidden, a.note);
      if (isUp(s, a.key) && !c.alone && c.people.includes(a.note)) { SH.show(s, { group: a.key, note: a.note, on: !a.hidden }, at); keepSwitches(s, a.key, c, at); }
      // hidden while the scene shows the place alone: off the panel's list too, so a take-down never reads them as shown
      // there and ▶ never brings them back (open question 2 of the fight build); ↩ from alone puts back only the unhidden
      else if (isUp(s, a.key) && c.alone && a.hidden) SH.show(s, { group: a.key, note: a.note, on: false }, at);
    },
    // PCs planned for a scene that is not up. Up, its plan is spent already (sceneUp): a plan from a tab that missed it
    // going up is refused with words, never left to move the PC at the next put-up (CodeRabbit, PR #1014).
    scenePc(s, a) {
      if (!str(a.key) || !str(a.pc)) return;
      // up as the players' view reads it (StageScenes.isUp): a panel left open but hidden or All off is not up
      const pn = isObj(s.panels) && isObj(s.panels[a.key]) ? s.panels[a.key] : null;
      if (a.on && pn && pn.open === true && pn.hidden !== true && pn.allOff !== true) {
        const err = new Error(`scenePc: ${a.key} is up`);
        err.say = 'Not planned: that scene is already up. Move them there with its crew row instead.';
        throw err;
      }
      const c = sceneOf(s, a.key, a);
      // one pending scene per PC, whichever tab planned the other: a new plan takes them off every other one
      if (a.on) for (const k of Object.keys(s.scenes)) if (k !== a.key && isObj(s.scenes[k]) && Array.isArray(s.scenes[k].pcs)) s.scenes[k].pcs = drop(s.scenes[k].pcs, a.pc);
      if (a.on) add(c.pcs, a.pc); else c.pcs = drop(c.pcs, a.pc);
    },
    // A prep scene's package, written whole the first time a tab acts on it (Task 10 review): only when the scene has no
    // entry, so a stale tab's seed never re-adds someone another tab removed, and an empty package still makes the entry.
    // Hidden people are hidden as they arrive, and with the panel already open nobody reaches the players' screen by it.
    sceneSeed(s, a, at) {
      if (!str(a.key)) return;
      if (isObj(s.scenes) && isObj(s.scenes[a.key])) return;
      const c = sceneOf(s, a.key, { made: a.made === 'table' ? 'table' : 'prep' });
      const list = (v) => (Array.isArray(v) ? v.filter(str) : []);
      for (const n of list(a.hidden)) { add(c.hidden, n); add(c.people, n); }
      for (const n of list(a.people)) add(c.people, n);
      for (const n of list(a.things)) add(c.things, n);
      if (str(a.backdrop)) c.backdrop = a.backdrop;
      // the note says "No picture" (its `no_picture`, #1041): the scene starts with the picture off, as the GM left it
      if (a.pictureOff === true) c.pictureOff = true;
      if (str(a.place)) c.place = a.place;
      // a carried-over scene's own name (cold drive D2): the vault's, so its beat and the record name it
      if (str(a.name) && !c.name) c.name = a.name.trim();
      // "+ Make it a scene" (spec 5.5): the card, thread or clock it came from, for the record's Threads in play tonight
      if (isObj(a.from) && ['card', 'thread', 'clock'].includes(a.from.kind) && str(a.from.text)) {
        c.from = { kind: a.from.kind, id: str(a.from.id) ? a.from.id : '', text: a.from.text, ...(str(a.from.list) ? { list: a.from.list } : {}), ...(a.from.hidden === true ? { hidden: true } : {}) };
      }
      // a scene that is already a note: the package seeded is the one saved, so only later edits read as unsaved
      if (str(a.savedTo)) { c.savedTo = a.savedTo; c.savedRev = fingerprint(c); }
      // the roster as the note gave it (#1097): while the scene still matches it, the GM has changed nothing there, and a
      // later edit to the note is what the scene should show (followNotes)
      if (c.made === 'prep') c.seedRev = rosterRev(c);
      // the GM's scene data only (Codex review, Critical 1): seeded into a panel already up (a Fight put it up), nobody goes
      // on the players' screen by it, nor its picture. Whoever the panel does not show is held hidden, as sceneAdd holds one
      // added while up: only Show reveals them (▶ and ↩ show the unhidden alone), never a rename or any other first edit
      if (!isUp(s, a.key)) return;
      if (c.pictureOff) SH.placeOff(s, { group: a.key, on: true }, at); // taking a picture off is never a leak
      const panel = s.panels[a.key];
      const on = Array.isArray(panel.people) ? panel.people : [];
      for (const n of c.people) if (!on.includes(n)) add(c.hidden, n);
    },
    sceneBackdrop(s, a, at) {
      if (!str(a.key)) return;
      const c = sceneOf(s, a.key, a);
      c.backdrop = str(a.note) ? a.note : null;
      c.pictureBy = 'gm'; // the GM's own pick: a later note edit never changes it (#1097)
      if (c.backdrop) c.pictureOff = false; // a picture chosen is a picture again
      if (isUp(s, a.key)) { SH.backdrop(s, { group: a.key, note: c.backdrop }, at); if (c.backdrop) SH.placeOff(s, { group: a.key, on: false }, at); }
    },
    // The panel shows the place's picture alone: no faces, over everything. Everyone stays in the scene; only the players'
    // screen changes, so ↩ puts them back as they were. Not up, it only says how the scene will come up.
    scenePlaceAlone(s, a, at) {
      if (!str(a.key)) return;
      const c = sceneOf(s, a.key, a);
      c.alone = a.on === true;
      if (c.alone && !isUp(s, a.key)) {
        // one step: the panel comes up already bare, so no revision ever shows the people. `a.place`, `a.companions`
        // are what ▶ would carry (the page knows them).
        STAGE_HANDLERS.sceneUp(s, { key: a.key, made: a.made, ...(str(a.place) ? { place: a.place } : {}), ...(Array.isArray(a.companions) ? { companions: a.companions } : {}) }, at);
        return;
      }
      if (!isUp(s, a.key)) return;
      // ↩: the hidden list is the truth (Sol review, C2): a person the scene holds hidden is off the panel before its faces
      // come back on (an older save can hold them on the panel's list too, hidden while the place showed alone)
      if (!c.alone) dropHidden(s, a.key, c, at);
      for (const part of ['pcs', 'npcs']) SH.panelPart(s, { group: a.key, part, on: !c.alone }, at);
      // back from alone: who the GM had showing comes back on the panel
      if (!c.alone) for (const note of c.people) if (!c.hidden.includes(note)) SH.show(s, { group: a.key, note, on: true }, at);
    },
    // No picture behind the scene while it keeps its place: the backdrop is cleared and the place's own picture is off.
    // `off` false brings the place's picture back (the chosen backdrop is not restored).
    scenePictureOff(s, a, at) {
      if (!str(a.key)) return;
      const c = sceneOf(s, a.key, a);
      c.pictureOff = a.off === true;
      c.pictureBy = 'gm';
      if (c.pictureOff) c.backdrop = null;
      if (isUp(s, a.key)) {
        if (c.pictureOff) SH.backdrop(s, { group: a.key, note: null }, at);
        SH.placeOff(s, { group: a.key, on: c.pictureOff }, at);
      }
    },
    // Put it up: the panel, the people not hidden, the planned PCs, the picture behind. The PC plan is spent.
    // `a.people` and `a.hidden` (notes) seed a scene the table has no entry for yet, from the model's scene: the page passes
    // `model.scenes[key].people` (notes) and `.hidden`, so a person saved as hidden comes up hidden. An entry that exists is kept.
    sceneUp(s, a, at) {
      if (!str(a.key)) return;
      const fresh = !isObj(s.scenes) || !isObj(s.scenes[a.key]);
      const c = sceneOf(s, a.key, a);
      if (fresh) {
        for (const n of Array.isArray(a.people) ? a.people : []) if (str(n)) add(c.people, n);
        for (const n of Array.isArray(a.hidden) ? a.hidden : []) if (str(n)) { add(c.people, n); add(c.hidden, n); }
      }
      if (str(a.place)) c.place = a.place;
      ensureBeat(s, a.key, c, at); // crew or not: a scene with nobody planned still needs its beat to be a panel
      // ▶ is the GM's reveal: a carried-over scene's players' place takes its scene's place now, where its note moved it
      // while a PC stood there (followNotes waits for this, #1097)
      if (c.made === 'prep' && !isPlanKey(a.key) && Array.isArray(s.improvised)) {
        const imp = s.improvised.find((i) => isObj(i) && i.key === a.key);
        if (imp && (imp.place || null) !== (c.place || null)) { if (str(c.place)) imp.place = c.place; else delete imp.place; }
      }
      SH.openPanel(s, { group: a.key, place: c.place || undefined }, at);
      dropHidden(s, a.key, c, at); // up already, the same: a hidden person is never left on its panel
      if (!c.alone) for (const note of c.people) if (!c.hidden.includes(note)) SH.show(s, { group: a.key, note, on: true }, at);
      spend(s, a.key, c, a.companions, at, true);
      if (c.backdrop) SH.backdrop(s, { group: a.key, note: c.backdrop }, at);
      keepSwitches(s, a.key, c, at);
    },
    // Take it down, keeping it: whoever stood on the panel stays in the scene, so it comes back as it was.
    sceneDown(s, a, at) {
      if (!str(a.key)) return;
      const c = sceneOf(s, a.key, a);
      const panel = isObj(s.panels) && isObj(s.panels[a.key]) ? s.panels[a.key] : null;
      const on = panel && Array.isArray(panel.people) ? panel.people : [];
      // the hidden list is the truth (Sol review): an older save can hold a hidden person on the panel's list too (hidden
      // while the place showed alone, before that fix), and a take-down never un-hides them by it. A Show un-hides as it shows.
      for (const note of on) add(c.people, note);
      // up, a person the roster holds who is no longer on the panel was hidden there (the run sheet's Hide): still in the scene, hidden
      if (panel && panel.open === true && !c.alone) for (const note of c.people) if (!on.includes(note)) add(c.hidden, note);
      if (c.alone) for (const part of ['pcs', 'npcs']) SH.panelPart(s, { group: a.key, part, on: true }, at); // a panel kept bare comes back whole
      SH.closePanel(s, { group: a.key }, at);
      c.alone = false; // the place alone ends when the scene comes down
    },
    // A face x N before the fight (Stage Task 13): `counts[note]` = how many of this one note fight (2 to 20; 1 clears it).
    sceneCount(s, a) {
      if (!str(a.key) || !str(a.note)) return;
      const c = sceneOf(s, a.key, a);
      if (!isObj(c.counts)) c.counts = {};
      const n = Math.max(1, Math.min(20, Math.floor(Number(a.n)) || 1));
      if (n > 1) c.counts[a.note] = n; else delete c.counts[a.note];
    },
    // A scene from a typed name (spec 5.3): the place entry addPlace makes (`pn-<action id>`, so wrap-up gets its `New
    // place:` line) and the scene at that key, made at the table, with no vault place. A name the night already holds as a
    // typed place is that place's scene. The page knows the key before it sends (`pn-` + the action's id).
    sceneNew(s, a, at) {
      if (!addPlaceEntry || typeof a.name !== 'string') return;
      const key = addPlaceEntry(s, { name: a.name, id: a.id }, at);
      if (!key) return;
      const c = sceneOf(s, key, { made: 'table' });
      if (!c.name) c.name = s.improvised.find((i) => i.key === key).title;
    },
    // Delete a scene made at the table (spec 5.3, two clicks on the page). The GM is never stopped: while a PC stands
    // there, a fight runs there, it is on the players' screen or the party has been there tonight, a delete without
    // `a.confirmed` is refused with every reason in words (`err.confirm`, the page offers "Delete anyway"), and a confirmed
    // one does it: the PCs there go to no scene, the fight ends (its lines stay), the panel comes down and the scene leaves
    // the record. PCs only planned for it go with it; a companion left there alone goes too (#982, as unplace). The scene,
    // its beat (improvised entry, a typed place's `pn-` entry included) and what hangs on it go. Never a prep scene.
    sceneDelete(s, a, at) {
      if (!str(a.key)) return;
      const key = a.key;
      const c = isObj(s.scenes) && isObj(s.scenes[key]) ? s.scenes[key] : null;
      const no = (say, confirm) => { const err = new Error(`sceneDelete: ${key}: ${say}`); err.say = say; if (confirm) err.confirm = true; throw err; };
      if (!c || c.made !== 'table') no('Only a scene made at the table can be deleted.');
      const standing = (p) => isObj(p) && !p.off && !p.companion && (p.beat === key || p.spot === key);
      const pos = isObj(s.positions) ? Object.values(s.positions) : [];
      const f = isObj(s.fight) ? s.fight : null;
      const fightThere = Boolean(f && (f.beat === key || f.scene === key || (Array.isArray(f.groups) && f.groups.includes(key))
        || (isObj(f.backdrop) && (f.backdrop.place === key || f.backdrop.group === key))
        || (Array.isArray(f.rows) && f.rows.some((r) => isObj(r) && r.group === key))));
      // up as the players see it (show.js panelUpNow, visibleGroups' rule): a panel All off or hidden is not up
      const up = Show.panelUpNow(s, key);
      // played tonight (a PC stood there, a fight ran there, or it stayed up past the grace time, derive's rule).
      // `a.graceMs` is the vault's grace time (the server sets it from the vault on every delete it applies), 0 to 60 s
      const graceMs = Number.isFinite(a.graceMs) ? Math.min(60000, Math.max(0, a.graceMs)) : Show.GRACE_MS;
      const been = Show.visitCounted(s, key, at, graceMs) || Show.sceneRan(s, key, at, graceMs);
      const why = [];
      if (pos.some(standing)) why.push('A PC stands there: they will be on no scene.');
      if (fightThere) why.push('A fight is running there: it ends.');
      if (up) why.push('It is on the players\' screen: it comes down.');
      if (been) why.push('The party has been there tonight: it comes out of the record.');
      if (why.length && a.confirmed !== true) no(why.join(' '), true);
      if (fightThere && H && H.fightEnd) H.fightEnd(s, { fight: f.id }, at);
      // only a fight that ran there goes; one running at another scene stays
      if (fightThere && isObj(s.fight) && s.fight === f) s.fight = null;
      if (up) STAGE_HANDLERS.sceneDown(s, { key }, at);
      if (isObj(s.positions)) for (const [pc, p] of Object.entries(s.positions)) if (isObj(p) && (p.beat === key || p.spot === key)) delete s.positions[pc];
      if (isObj(s.upTimes)) for (const k of Object.keys(s.upTimes)) if (k === key || k.startsWith(`${key}.`)) delete s.upTimes[k];
      // the GM's notes filed under it are not lost with it (review fix): re-filed under no scene, the scene's name kept as
      // their title so the Log still says where they were typed
      const named = str(c.name) ? c.name : ((Array.isArray(s.improvised) ? s.improvised.find((i) => isObj(i) && i.key === key) : null) || {}).title;
      const under = (k) => typeof k === 'string' && (k === key || k.startsWith(`${key}.`));
      if (Array.isArray(s.jots)) {
        for (const j of s.jots) {
          if (!isObj(j) || !(under(j.beat) || under(j.spot))) continue;
          const title = str(named) ? named : j.title;
          j.beat = null; j.spot = null;
          if (str(title)) j.title = title;
        }
      }
      delete s.scenes[key];
      if (H) H.unimprovise(s, { key });
    },
    sceneSaved(s, a) {
      if (!str(a.key) || !str(a.path)) return;
      const c = sceneOf(s, a.key, a);
      c.savedTo = a.path; // the note made, whether or not its package went in
      if (str(a.rev)) c.savedRev = a.rev; // the package a save wrote, by `fingerprint`
    },
  };

  // After any action: a scene whose panel was open and no longer is (▶ off, a panel's ✕, Hide, whatever route) is no longer
  // shown as the place alone. "No picture" is the GM's choice for the scene's note (#1003), not for whether it is up: it stays
  // through a take-down, and ▶ puts the scene up without its picture again. `prev` is the state before the action.
  function settle(prev, s) {
    if (!isObj(s.scenes) || !isObj(prev && prev.panels)) return;
    for (const [key, c] of Object.entries(s.scenes)) {
      if (!isObj(c) || !c.alone) continue;
      if (!isObj(prev.panels[key]) || prev.panels[key].open !== true) continue;
      if (isObj(s.panels) && isObj(s.panels[key]) && s.panels[key].open === true) continue;
      if (c.alone && isObj(s.panels) && isObj(s.panels[key])) { delete s.panels[key].pcsOff; delete s.panels[key].npcsOff; }
      c.alone = false;
    }
  }

  // Whether a person a Stage Fight brings in (stage-fight.js who()) may still join, asked of the scene as it is now, by the
  // reducer when the join is applied (Sol final review, Critical: a stale tab's Fight joined an NPC another tab had just
  // hidden, and the players' order named them). The same rule as who(), from the state: never a person in the scene's
  // hidden list; when the page built its list from the panel up (`seenUp`) and the panel is still up, only one the players
  // see on it (show.js panelPeople); else one on the scene's roster. A scene with no entry yet has changed nothing since
  // the Plan's package the page read. A person not named is refused (fail closed).
  function sceneMayJoin(s, key, person, seenUp) {
    if (!str(key) || !str(person)) return false;
    const c = isObj(s.scenes) && isObj(s.scenes[key]) ? s.scenes[key] : null;
    if (c && Array.isArray(c.hidden) && c.hidden.includes(person)) return false;
    const panel = isObj(s.panels) && isObj(s.panels[key]) ? s.panels[key] : null;
    const upNow = Boolean(panel && panel.open === true && panel.hidden !== true && panel.allOff !== true);
    if (seenUp === true && upNow) return Show.panelPeople(panel).includes(person);
    return !c || (Array.isArray(c.people) && c.people.includes(person));
  }

  // Who can be seen at a key, as one short word (fix wave FG, replacing FE's revision counter, which two different changes
  // could each take to the same number: Sol FE review, Critical 1). Made of the scene's roster, hidden list, counts,
  // planned PCs and "place alone"; the panel's people and the switches that take faces off it (open, hidden, All off,
  // PCs off, NPCs off, take-downs); and where the PCs stand: every position at the key, and where each PC planned for the
  // scene stands (PRENTICE FE M3, Sol FE "PC moved"). The panel's picture (backdrop, place off) is left out: it shows
  // nobody, so a picture change never refuses a Fight. Computed from the state alone, by the page that builds a Fight and
  // again by the reducer that applies it, so nothing is stored; lists are sorted, so only what they hold counts.
  function seenPrint(s, key) {
    const c = isObj(s && s.scenes) && isObj(s.scenes[key]) ? s.scenes[key] : null;
    const p = isObj(s && s.panels) && isObj(s.panels[key]) ? s.panels[key] : null;
    const l = (v) => (Array.isArray(v) ? v.filter((x) => typeof x === 'string').slice().sort() : []);
    const pos = isObj(s && s.positions) ? s.positions : {};
    const where = (x) => (isObj(x) && !x.off ? [x.beat || null, x.spot || null, x.companion === true] : null);
    const at = Object.keys(pos).filter((pc) => isObj(pos[pc]) && !pos[pc].off && (pos[pc].beat === key || pos[pc].spot === key)).sort();
    const planned = c ? l(c.pcs) : [];
    const text = JSON.stringify([
      c ? [l(c.people), l(c.hidden), isObj(c.counts) ? Object.entries(c.counts).sort() : [], planned, c.alone === true] : null,
      p ? [l(p.people), p.open === true, p.hidden === true, p.allOff === true, p.pcsOff === true, p.npcsOff === true, Number.isInteger(p.downs) ? p.downs : 0] : null,
      at.map((pc) => [pc, where(pos[pc])]),
      planned.map((pc) => [pc, where(pos[pc])]),
    ]);
    let h = 0x811c9dc5;
    for (let i = 0; i < text.length; i++) { h ^= text.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
    return `${h.toString(16)}.${text.length.toString(16)}`;
  }

  // A prep scene's copy follows its note where the GM never chose otherwise (#1097): the table keeps its own copy of a
  // scene from the first time it is acted on, so an edit to the note after a look (prep's fix the night before) reached
  // the sheet only after a reset. Given the model's scenes (read.js: `{ key, made, people: [{ note, count }], hidden,
  // things, maps, handouts, backdrop, pictureOff, place }`), on a copy of the state, for each prep scene:
  // - its roster (people, hidden, things, place) takes the note's again while the scene is not up and the roster is still
  //   what the note gave it (`seedRev`, a fingerprint taken without the picture); the PCs planned there stay, and the
  //   counts the GM set; a person new to the roster brings the note's count;
  // - its picture takes the note's unless the GM chose one on the Stage (`pictureBy`: a picture, No picture, or the place
  //   back). A copy from before this rule does so only when it holds no picture and no "No picture": an empty field was
  //   never a choice.
  // The players' screen is never changed here: a scene up keeps its panel, and the new picture goes up at the next ▶.
  // Returns the new state, or the same one when nothing changed. A scene made at the table is the GM's: never touched.
  const rosterRev = (c) => fingerprint({ ...c, backdrop: null, pictureOff: false });
  function followNotes(state, scenes) {
    if (!isObj(state) || !isObj(state.scenes) || !Array.isArray(scenes)) return state;
    const byKey = new Map(scenes.filter((m) => isObj(m) && str(m.key)).map((m) => [m.key, m]));
    const l = (v) => (Array.isArray(v) ? v.filter(str) : []);
    let out = null;
    const edit = (key) => { if (!out) out = JSON.parse(JSON.stringify(state)); return out.scenes[key]; };
    for (const key of Object.keys(state.scenes)) {
      const c = state.scenes[key];
      const m = byKey.get(key);
      if (!isObj(c) || c.made !== 'prep' || !m || m.made === 'table') continue;
      const hidden = l(m.hidden);
      const listed = (Array.isArray(m.people) ? m.people : []).filter((x) => isObj(x) && str(x.note));
      const people = [...new Set(listed.map((x) => x.note).concat(hidden))];
      const things = [...new Set([].concat(l(m.things), l(m.maps), l(m.handouts)))];
      const place = str(m.place) ? m.place : null;
      const same = (a, b) => JSON.stringify(a.slice().sort()) === JSON.stringify(b.slice().sort());
      const matches = same(people, l(c.people)) && same(hidden, l(c.hidden)) && same(things, l(c.things)) && place === (c.place || null);
      // a copy saved before this rule (no `seedRev`) that is still exactly its note's package: nothing in it was the GM's,
      // so it takes the mark and follows from now on
      if (!str(c.seedRev) && matches) {
        const t = edit(key);
        t.seedRev = rosterRev(c);
        // an older copy never said who chose its picture: one that differs from the note's is kept as the GM's
        const noteBackdrop = str(m.backdrop) && m.pictureOff !== true ? m.backdrop : null;
        if ((str(c.backdrop) && c.backdrop !== noteBackdrop) || (c.pictureOff === true && m.pictureOff !== true)) t.pictureBy = 'gm';
      }
      const seed = out ? out.scenes[key].seedRev : c.seedRev;
      if (!isUp(state, key) && str(seed) && rosterRev(c) === seed) {
        if (!matches) {
          const t = edit(key);
          const before = new Set(l(c.people));
          Object.assign(t, { people, hidden, things, place });
          // a person the note no longer lists takes their count with them, so coming back they bring the note's
          if (isObj(t.counts)) for (const n of Object.keys(t.counts)) if (!people.includes(n)) delete t.counts[n];
          for (const x of listed) {
            if (before.has(x.note) || !(x.count > 1)) continue;
            if (!isObj(t.counts)) t.counts = {};
            if (t.counts[x.note] === undefined) t.counts[x.note] = Math.min(20, Math.floor(x.count));
          }
          t.seedRev = rosterRev(t);
          // a carried-over scene put up before keeps its place in its improvised entry too (players.js reads it there)
          // (never while a PC stands there: the players' screen shows that beat without its panel being opened)
          const imp = (out.improvised || []).find((i) => isObj(i) && i.key === key);
          const standing = Object.values(isObj(out.positions) ? out.positions : {}).some((p) => isObj(p) && !p.off && p.beat === key);
          if (imp && !standing && imp.place !== place) { if (place) imp.place = place; else delete imp.place; }
        }
      }
      if ((out ? out.scenes[key] : c).pictureBy === 'gm') continue;
      if (!str(c.seedRev) && (str(c.backdrop) || c.pictureOff === true)) continue;
      const want = { backdrop: str(m.backdrop) && m.pictureOff !== true ? m.backdrop : null, pictureOff: m.pictureOff === true };
      if ((c.backdrop || null) === want.backdrop && (c.pictureOff === true) === want.pictureOff) continue;
      const t = edit(key);
      t.backdrop = want.backdrop;
      if (want.pictureOff) t.pictureOff = true; else delete t.pictureOff;
    }
    return out || state;
  }

  // Who the players are kept from seeing at a key (Sol FE review, Critical 2: the old page's Fight here built its rows from the
  // beat's planned foes, and a creature the GM had Shown once and then hidden started seen, named in the players' order):
  // the scene's hidden list, and while its panel is up, anyone on the scene's roster the players do not see on it (hidden
  // there by a Hide, or the place shown alone). A Fight from the scene starts them unseen (state.js fightStart).
  // `seed`: the hidden list of the model's scene package, as the page sends it (the reducer has no model): a scene the
  // table never touched holds those, so a planned foe its package hides joins unseen. It only ever adds to who is held.
  function keptOff(s, key, seed) {
    const c = isObj(s && s.scenes) && isObj(s.scenes[key]) ? s.scenes[key] : null;
    const p = isObj(s && s.panels) && isObj(s.panels[key]) ? s.panels[key] : null;
    const l = (v) => (Array.isArray(v) ? v.filter(str) : []);
    const out = new Set(c ? l(c.hidden) : l(seed));
    if (c && p && p.open === true) {
      const on = new Set(Show.panelPeople(p));
      for (const n of l(c.people)) if (!on.has(n)) out.add(n);
    }
    return out;
  }

  return { STAGE_HANDLERS, followNotes, spendPlan, beatForFight, fighting, settle, fingerprint, sceneMayJoin, seenPrint, keptOff, placeOfKey, isPlanKey, link(handlers, fns) { move = handlers.move; H = handlers; addPlaceEntry = (fns && fns.addPlaceEntry) || null; } };
}));
