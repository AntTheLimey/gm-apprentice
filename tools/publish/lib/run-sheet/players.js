'use strict';
// The players' view (plan 5b §6.8, decisions 5-12): everything the players' window is ever sent, built on
// the server from the model and the state. It is a whitelist: each object below is made key by key, and a
// key not written here is a bug (the leak test checks keys). Nothing from the GM page passes through.
//
// Names come from the notes alone: a note's own `name`, else its file's name as words (cold drive D1, as the player
// site titles it), the withheld word, or the note's unmasked name after Unmask. Never Plan text, never a disguise's
// file name (a disguised NPC's file may be named for who he really is: notes.js shownName), never words the state
// carries: a fight row's unseen word and whether it is a PC are the model's too (Review L1). A note the model does not
// hold, or of the wrong kind, is dropped.
//
// A row's side is the row's, as the GM has it now (plan 6a, review P1): the running fight's row, then the
// side the GM set (`state.sides`), then one carried from an earlier session, then the reader's. An ally goes
// up with its name and HP only once it is seen; an ally not seen, a foe and a neutral send exactly a foe's
// keys, so the players' screen never tells a neutral from a foe and the reader never puts a name there by
// itself (an ally it infers starts unseen). A withheld note still shows only its withheld word.
// The GM page is the trusted author of fight rows (`kind` and `seen` included); the server's Origin check
// on the actions route is the boundary (review M6).
// Pictures go out as opaque ids (`picId(path)`); the server maps an id back to a file.
//
// The places the state's own words reach the players: a place the GM typed tonight in Move them goes up as its
// plain name, the panel's caption, and as nothing else (plan 6a Task 7 / Global Constraints (typed place)); a foe
// he made up at the table with "+ New" (no note, `addedNew`) goes up by the name he typed, once it is seen, as its
// order row's name and nothing else (#897 k). A known place a group moves to, or that Fight here puts behind a panel,
// is a note like any other; a row with a note, or a Plan's own no-note foe line (it has a foeKey), never goes by its
// row's name.

const path = require('node:path');
const FM = require('./web/fight-math');
const { statusesOf } = require('./web/fight');
const { visibleGroups, aloneKeyOf, backdropInfo, PICTURE } = require('./web/show');
const { deriveLive } = require('../../js/gurps-live');

const PERSON = new Set(['npc', 'creature', 'pc']);
const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const has = (o, k) => Boolean(o) && Object.prototype.hasOwnProperty.call(o, k);
// A PC's short name: fight-math's one rule (FM.shortName), the GM page's chips use it too
const firstWord = FM.shortName;

function layoutOf(n) {
  if (n === 0) return 'none';
  if (n === 1) return 'n1';
  if (n === 2) return 'n2';
  if (n <= 4) return 'n4';
  if (n <= 6) return 'n6';
  if (n <= 8) return 'n8';
  return 'n9';
}

const { pickable } = require('./keeper-pictures');
const { nameMatcher, hasName, foldQuotes } = require('../note-faults');

// Why the overlay (Show over everything) refuses a picture, in the GM's words: the disabled ⤢'s title says it.
const OVER_WHY = {
  nothing: 'Nothing to show',
  noPicture: 'No picture to show',
  notAPicture: 'Not a picture in the vault',
  keeper: "A Keeper picture: never shown to the players",
  noKeeper: "The Keeper's pictures are not worked out yet",
  truth: "A disguise's true face: only Unmask shows it",
  withheld: "Withheld: the players never see this person",
  meta: 'A picture of the vault\'s own settings',
  neverShow: 'Its file name holds a word the vault never shows (player_site.never_show)',
  notShown: "Not something the players' screen shows",
};

// forPlayers(model, state, { withheldWords, campaign, picId, keeper }) -> PlayersView
// `keeper`: `keeperPictures(...)` (keeper-pictures.js), built once per index by the server; a picture it holds is the
// Keeper's plate and is never put up, picked or offered. Without it nothing is held back on that count.
function forPlayers(model, state, { withheldWords, campaign, picId, keeper, expose, picture, groupKeys, neverShow = [], cover = null, map = false } = {}) {
  // A picture path as one vault-relative identity, or null: `./` and `..` folded, an escape or a backslash refused, and
  // with `picture` (the index's resolver) the file found there, else null.
  // `resolved`: the path is already an identity the index gave (a portrait it resolved), so a root file stays qualified and is
  // never looked up by its bare name again
  const canonicalPicture = (raw, resolved = false) => {
    if (typeof raw !== 'string' || raw.includes('\0') || raw.includes('\\')) return null;
    const norm = path.posix.normalize(raw.replace(/^\/+/, ''));
    if (!norm || norm === '.' || norm === '..' || norm.startsWith('../')) return null;
    // a name written with a folder (`./plate.png` from a Stage listing) stays qualified: the index opens that file
    // exactly, never a same-named attachment by name
    const asked = (resolved || raw.includes('/')) && !norm.includes('/') ? `./${norm}` : norm;
    return typeof picture === 'function' ? (picture(asked) || null) : norm;
  };
  // a Keeper plate, or a disguise's true face (shown only by its Unmask, `person` below), is never put up as a picture
  const isKeeper = (p) => Boolean(keeper && typeof keeper.has === 'function' && (keeper.has(p) || (typeof keeper.truth === 'function' && keeper.truth(p))));
  const st = state || {};
  const words = withheldWords || model.withheldWords || {};
  const personWord = String(words.person || '');
  const notes = model.notes || {};
  const cast = new Map((model.cast || []).map((c) => [c.note, c]));
  // `unmasked` (#1016): the note whose Unmask put this picture up (a disguise's true face); the route may then lift that
  // note's own Keeper hold on it, and no other
  const picOf = (p, unmasked = null) => (typeof p === 'string' && p && typeof picId === 'function' ? `/players/pic/${picId(p, unmasked)}` : null);

  // A note as the model holds it: its own entry, else the cast's (a person brought in from outside the Plan).
  const infoOf = (note) => (typeof note === 'string' && has(notes, note) ? notes[note] : cast.get(note) || null);
  // Unmasked: the state's word when it has one, else an unmasking carried from an earlier session.
  const unmasked = (note, info) => {
    if (!info || !info.unmask) return false;
    const u = has(st.unmask, note) ? st.unmask[note] : null;
    return u ? Boolean(u.on) : Boolean(info.unmask.since);
  };

  // The name the players may see a named note by: its `playerName` (the player site's reading, #981), never the GM's
  // `name` when the model carries one; a model made before it (a test's) has only `name`.
  const shownOf = (info) => (typeof info.playerName === 'string' ? info.playerName : info.name);

  // A person as the players may see them, or null when the note is not a person the model holds.
  // `known` is false when the name is the withheld word.
  function person(note) {
    const info = infoOf(note);
    if (!info || !PERSON.has(String(info.type || '').toLowerCase())) return null;
    if (unmasked(note, info)) return { name: String(info.unmask.name || personWord), pic: picOf(info.unmask.portrait, note), known: Boolean(info.unmask.name) };
    if (info.withheld) return { name: personWord, pic: null, known: false };
    if (!info.named) return { name: personWord, pic: picOf(info.portrait), known: false };
    return { name: shownOf(info), pic: picOf(info.portrait), known: true };
  }

  // The party's companions (#982), and one as the players may see it on the party row: as a fight names a person, its
  // unseen word with no picture (its `unseen_as`, else the person word) until the players have seen it (Shown tonight,
  // named in a fight, on the player site or named in an earlier session: fight-math's seen rule), or the GM unmasked it;
  // then `person`, so withheld still gives only the withheld word.
  const companionNotes = new Set((model.companions || []).map((c) => c.note));
  const seenNow = (note) => Boolean((st.shownEver && st.shownEver[note]) || (st.seenEver && st.seenEver[note])
    || (model.seenFrom && typeof model.seenFrom[note] === 'string' && model.seenFrom[note]));
  function partyPerson(note) {
    const info = infoOf(note);
    if (!info || !PERSON.has(String(info.type || '').toLowerCase())) return null;
    // withheld first: its word, whatever its unseen word (an explicit Unmask still shows its true self, as `person` rules)
    if (unmasked(note, info) || info.withheld || seenNow(note)) return person(note);
    const c = cast.get(note);
    const word = (c && c.unseenAs) || info.unseenAs || personWord;
    return { name: word, pic: null, known: false };
  }

  // The night's place beats (plan 6a Task 7): a known place's note, or a place typed tonight, by beat key.
  const improvised = new Map((Array.isArray(st.improvised) ? st.improvised : []).filter((i) => i && typeof i === 'object' && typeof i.key === 'string').map((i) => [i.key, i]));
  // A place typed tonight: its plain name as the caption, no picture.
  function typedPlace(key) {
    const i = typeof key === 'string' ? improvised.get(key) : null;
    const name = i && i.newPlace === true && typeof i.title === 'string' ? i.title.replace(/\s+/g, ' ').trim() : '';
    return name ? { backdrop: null, caption: name } : null;
  }
  // A backdrop: a place, a place typed tonight, or a map that may be shown; null for anything else.
  function backdrop(note) {
    if (typeof note !== 'string' || !note) return null;
    const typed = typedPlace(note);
    if (typed) return typed;
    // a picture the Plan's beats or Handouts offer (#951), or one the GM picked by its vault path in Find: the picture
    // itself, with no caption (its file's name is no name). A Keeper plate and a `_meta` picture are never put up.
    // The players' view refuses every Keeper picture (keeper-pictures.js: a Keeper plate, or one only Keeper notes
    // embed), and Find marks the same set.
    // With no keeper set at all it fails closed: no picked picture goes up.
    if (PICTURE.test(note)) {
      // one canonical identity first (./ and .. folded, the file found, as the index resolves a picture), so a spelling
      // never gets past the Keeper check that another would not
      const canon = canonicalPicture(note);
      if (!canon || !keeper || isKeeper(canon) || !pickable(canon)) return null;
      return { backdrop: picOf(canon), caption: null };
    }
    // a showable map, a handout the player site publishes (#919), else a place the Plan names or any place in the vault a
    // group can be moved to (plan 6a Task 7): show.js's backdropInfo, the one rule (derive counts by it too). A map reaches
    // the screen only as a showable map. A place need not publish: a backdrop is only ever set by the GM's own act (Move
    // them, Fight here, Show), and that act is the reveal (Ant, Task 7 fix round 1); wrap-up then offers to publish it
    const info = backdropInfo(model, note);
    if (!info) return null;
    // its picture by the same check a picked one passes (the route refuses the rest): a portrait a GM map holds is no
    // picture here, so the panel falls back as for a note with none, never reports a picture the players cannot load
    const face = typeof info.portrait === 'string' && info.portrait && !isKeeper(info.portrait) && pickable(info.portrait) ? info.portrait : null;
    return { backdrop: picOf(face), caption: info.withheld || !info.named ? null : shownOf(info) };
  }

  // What a panel draws behind it, the one decision (the panels below and the record's judge both ask it): the backdrop note
  // as `itself` (its picture); its `caption` only (a place typed tonight, or the place a pre-#914 Fight here put there);
  // the panel's `own` place in its stead (a note with no picture, or no backdrop: `ownBack` gives it, null when Place on
  // panel is off), when it draws a picture or a name; else `none` (refused: a Keeper, unpickable or missing picture; or no
  // own place that shows anything).
  function panelBackdrop(note, ownBack, fightAt) {
    const none = { outcome: 'none', back: { backdrop: null, caption: null } };
    // the own place counts as drawn only when it shows something: a withheld or unnamed place with no picture is a blank
    // panel (its back is the same nothing as `none`'s)
    const own = () => { const o = ownBack(); return o && (o.backdrop || o.caption) ? { outcome: 'own', back: o } : none; };
    if (typeof note !== 'string' || !note) return own();
    const shown = backdrop(note);
    if (!shown) return none;
    // a paper the players may be shown that has no picture (cold drive D8, a text handout) goes up as its name, as a place
    // typed tonight does: never the panel's own place in its stead
    const textPaper = shown.backdrop === null && Boolean(shown.caption) && (model.showableDocs || []).includes(note);
    if (shown.backdrop === null && !typedPlace(note) && note !== fightAt && !textPaper) return own();
    return { outcome: shown.backdrop ? 'itself' : 'caption', back: shown };
  }

  // The GM's never-show words (player_site.never_show), as the leak gate looks for them: whole words, any capitals
  const neverRes = (Array.isArray(neverShow) ? neverShow : []).filter((w) => typeof w === 'string' && w.trim()).map((w) => nameMatcher(w));
  const holdsNever = (text) => neverRes.some((re) => hasName(re, foldQuotes(String(text || ''))));

  // Show over everything (the overlay): one picture over every panel, `{ pic, note }` as the state keeps it. One decision
  // for the players' view, the GM page's ⤢ (`GET /api/overlayable`) and the record's judge: { ok: true, pic, caption }
  // with the picture's one vault identity, or { ok: false, why }. Show is the reveal, by the same rules as a person or a
  // place shown, and the picture passes the guards a picked picture passes:
  // - a person (or a PC) by `person`'s rules: withheld, refused outright; its caption the name the players may know
  //   ("someone" when unnamed); a disguise's true face only once Unmask is on, as the face `person` gives;
  // - a place, a showable map or a published handout by `backdrop`'s rules (backdropInfo): the caption its name, none
  //   when withheld or unnamed; a GM map half or an unpublished paper is no such note: only a picture asked for goes up,
  //   with no caption;
  // - the picture: one canonical identity (canonicalPicture), never a Keeper plate, never a disguise's true face (but the
  //   person's own unmasked face above), never a `_meta` picture, never one whose file name holds a never-show word, and
  //   none at all with no Keeper set (fail closed);
  // - a caption holding a never-show word is dropped.
  function overlayOf(o) {
    const no = (why) => ({ ok: false, why: OVER_WHY[why] });
    if (!o || typeof o !== 'object') return no('nothing');
    const note = typeof o.note === 'string' && o.note && !o.note.startsWith('new:') ? o.note : null;
    let asked = typeof o.pic === 'string' && o.pic ? o.pic : null;
    if (!note && !asked) return no('nothing');
    let caption = null;
    let own = null; // the note's own picture as the players may see it (a raw vault path)
    let face = null; // a person's own face, which may be a disguise's true face once unmasked
    if (note) {
      const info = infoOf(note);
      const pc = pcs.get(note);
      const isPerson = Boolean(pc) || Boolean(info && PERSON.has(String(info.type || '').toLowerCase()));
      if (isPerson) {
        if (info && info.withheld && !unmasked(note, info)) return no('withheld');
        if (info && !person(note)) return no('notShown');
        const shown = pcShown(note, pc ? pc.name : '');
        caption = pc ? shown.name : person(note).name;
        if (info && unmasked(note, info)) face = info.unmask.portrait || null;
        else face = (info && info.portrait) || (pc && pc.portrait) || null;
        own = face;
        // the person's own picture asked for as the page has it (the note's portrait: a disguise's mask) is the face the
        // players may see now, the true one once unmasked, as the panels draw them
        const mine = [info && info.portrait, pc && pc.portrait].filter((x) => typeof x === 'string' && x).map((x) => canonicalPicture(x, true));
        // only a pick that resolves to the same file: two paths that resolve to nothing (null) are not the same picture
        const askedCanon = asked ? canonicalPicture(asked) : null;
        if (askedCanon && mine.includes(askedCanon)) asked = null;
      } else {
        const b = backdropInfo(model, note);
        if (b) {
          caption = b.withheld || !b.named ? null : shownOf(b);
          own = typeof b.portrait === 'string' && b.portrait ? b.portrait : null;
        } else if (!asked) return no('notShown');
      }
    }
    const raw = asked || own;
    if (!raw) return no('noPicture');
    if (!PICTURE.test(raw)) return no('notAPicture');
    const canon = canonicalPicture(raw, raw === own);
    if (!canon) return no('notAPicture');
    if (!keeper) return no('noKeeper');
    const ownFace = face ? canonicalPicture(face, true) === canon : false;
    // an unmasked person's true face: the Unmask lifts that note's own Keeper hold and no other (#1016), as the picture route does
    const lifted = ownFace && note && unmasked(note, infoOf(note)) && typeof keeper.why === 'function' && keeper.why(canon).every((n) => n === note);
    if (typeof keeper.has === 'function' && keeper.has(canon) && !lifted) return no('keeper');
    if (typeof keeper.truth === 'function' && keeper.truth(canon) && !ownFace) return no('truth');
    // a disguised person's true face, asked for by any spelling while the mask is on (whoever else uses the file)
    if (note) {
      const info = infoOf(note);
      const truth = info && info.unmask && !unmasked(note, info) && typeof info.unmask.portrait === 'string' ? canonicalPicture(info.unmask.portrait, true) : null;
      if (truth && truth === canon) return no('truth');
    }
    if (!pickable(canon)) return no('meta');
    if (holdsNever(canon.split('/').pop().replace(/\.[^.]+$/, ''))) return no('neverShow');
    return { ok: true, pic: canon, caption: caption && !holdsNever(caption) ? String(caption) : null, ...(lifted ? { unmaskedBy: note } : {}) };
  }

  // The GM side asks the same decisions (`GET /api/showable`, `GET /api/overlayable`): what this view would put up, never
  // a second rule.
  if (typeof expose === 'function') expose({ person, backdrop, panelBackdrop, overlay: overlayOf });

  // A PC as the players may see it (final review, Critical 2): by `person`'s guard, the one rule, so a withheld PC is the
  // withheld word with no picture and a disguised one (its name kept back) the word with its face, never the party's
  // name (its file's); a known name by its first word. The party's own name and picture only for a note the model does
  // not hold (the reader holds every party note).
  const pcs = new Map((model.pcs || []).map((p) => [p.note, p]));
  // (a Blades crew note is `type: pc`, but the model gives it the type `crew`: it is never a PC here, nor in a fight row)
  const isPcNote = (note) => { const i = infoOf(note); return Boolean(i && String(i.type || '').toLowerCase() === 'pc'); };
  function pcShown(note, fallback) {
    const p = pcs.get(note);
    const info = infoOf(note);
    if (!info) return { name: firstWord(p ? p.name : fallback), pic: picOf(p && p.portrait) };
    const g = person(note);
    if (!g) return { name: personWord, pic: null };
    const pic = g.pic || (info.withheld && !unmasked(note, info) ? null : picOf(p && p.portrait));
    return { name: g.known ? firstWord(g.name) : personWord, pic };
  }
  const pcName = (note, fallback) => pcShown(note, fallback).name;
  const pcOut = (note) => pcShown(note, '');

  const beats = new Map((model.beats || []).map((b) => [b.key, b]));
  // the notes the model makes allies: a beat's ally, or a cast entry's (one brought in); the last word on a
  // row whose own side cannot be read
  const allies = new Set((model.beats || []).flatMap((b) => (b.foes || []).filter((x) => x && x.ally).map((x) => x.note))
    .concat((model.cast || []).filter((c) => c.foe && c.foe.ally).map((c) => c.note)));
  const sideOf = (r) => FM.sideOfRow(r) || FM.noteSide(st.sides, model.sidesCarried, r.note, allies.has(r.note)).side;
  // A group's own place: its Plan beat's (or hub spot's) place, else its place beat's (plan 6a Task 7, review
  // P3): a known place's note, or the key of a place typed tonight.
  function placeOf(g) {
    const b = beats.get(g.beat);
    if (!b) {
      const i = improvised.get(g.beat);
      if (!i) return null;
      if (typeof i.place === 'string' && i.place) return i.place;
      return i.newPlace === true ? i.key : null;
    }
    const spot = g.spot ? (b.spots || []).find((x) => x.key === g.spot) : null;
    return (spot && spot.note) || b.place || null;
  }

  const playersRules = () => (model.rules && model.rules.players) || {};
  const order = orderOf();

  // every panel the players see: each group of PCs, and each place the GM put up by itself (#914), less the ones taken
  // off unless the running fight shows on them; every group holding a ticked PC shows the order, not only the groups
  // the fight was started with (proof M2). show.js's visibleGroups is the one rule; the Stage asks it too.
  const { groups: all, fightGroups } = visibleGroups(model, st, { fightGroupKeys: FM.fightGroupKeys });
  // Show the place alone (one run sheet spec 2.8, 3.14: the picture full screen for a moment, then back): while a scene up
  // shows its place alone, that panel is the whole screen, its picture with no faces and no order. Nothing in the state
  // changes for it, so ↩ gives the screen back as it was. Only ever fewer panels and fewer faces.
  const aloneKey = aloneKeyOf(st, all.map((g) => g.key));
  const groups = aloneKey ? all.filter((g) => g.key === aloneKey) : all;
  const drawn = [];
  const panels = groups.map((g, i) => {
    const asked = (st.panels && st.panels[g.key]) || {};
    // a Shown place with no picture keeps the group's own place behind the panel, captioned as its own; a place typed
    // tonight has no picture to defer to: its name shows. `fight.backdrop` is only in states saved before #914 (Fight
    // here then put the place behind the focused panel; it now opens the place's own panel)
    const fightAt = st.fight && st.fight.backdrop && st.fight.backdrop.group === g.key ? st.fight.backdrop.place : null;
    const { back } = panelBackdrop(asked.backdrop, () => (asked.placeOff ? null : backdrop(placeOf(g))), fightAt);
    // the party's companions standing here (#982), beside the PCs, each as a fight names a person (partyPerson): its
    // unseen word with no picture until the players have seen it, never as a PC is named
    const party = [];
    const partyNotes = [];
    for (const note of Array.isArray(g.companions) ? g.companions : []) {
      const p = companionNotes.has(note) ? partyPerson(note) : null;
      if (p) { party.push({ name: p.name, pic: p.pic }); partyNotes.push(note); }
    }
    // a companion reaches the players only by being placed (#982): never as one of a panel's people (a Show kept from
    // before it was placed, or from before it died), so the PCs switch, the party's, takes it off whatever was Shown
    const seenPeople = new Set();
    const people = [];
    for (const note of Array.isArray(asked.people) ? asked.people : []) {
      // a party PC stands on a panel by being placed (its PC tile), never as one of its people too: a scene that lists a PC
      // among its people (a Plan's NPCs line, a scene note's entities) drew them twice, once as a stranger's tile. A PC not
      // in tonight's party (an absent player's) is never one of the people either: a PC is never drawn as an NPC
      if (seenPeople.has(note) || companionNotes.has(note) || pcs.has(note) || isPcNote(note)) continue;
      seenPeople.add(note);
      // someone made up at the table (`new:Name`) and shown: their typed name, plain; no portrait, no link, no lookup
      if (typeof note === 'string' && note.startsWith('new:')) {
        const name = note.slice(4).replace(/\s+/g, ' ').trim().slice(0, 80);
        if (name) people.push({ name, pic: null, typed: note });
        continue;
      }
      const p = person(note);
      if (p) people.push({ name: p.name, pic: p.pic, note, known: p.known });
    }
    const fighting = !aloneKey && order && fightGroups.includes(g.key);
    // the fight's foes on the place panel too (#897 b): a foe's own picture, else one tile per group by its name,
    // counting the ones not Down ("Security Guard ×5"); one that goes by its unseen word as that word (#921, "Someone
    // ×2"); an undetected one is not in the order, so never here
    if (fighting) {
      const byName = new Map();
      // a person already on the panel (Shown, or added from Find) is one of the fight's rows by note, not by name (fix
      // wave FV, D1: an unnamed one showed as "someone" with its picture and again as "Someone"): their tile stands for
      // every row of that note, counting the copies not Down beside it (cold drive D6: three wolves were a "Frost Wolf"
      // tile and a "Frost Wolf ×2" tile; now one "Frost Wolf ×3", never folded into a count-less tile: Sol final review)
      // A row joins a tile only by its public identity (final review, Critical 3): a named tile counts the rows the players
      // see by that name, an unnamed tile the rows that go by its word; a row of the same note that the players know
      // otherwise (one named wolf, one set to unnamed) is its own tile by its own word, so a count never says what it is
      const onPanel = new Map(people.filter((x) => x.note).map((x) => [x.note, { n: 0, known: x.known, word: String(x.name).toLowerCase() }]));
      const sameFace = (t, r) => (t.known ? r.hidden === false : r.hidden === true && String(r.name).replace(/\s+\d+$/, '').toLowerCase() === t.word);
      for (const [k, r] of order.rows.entries()) {
        if (!('wound' in r) || r.lair) continue;
        // a companion fought as a foe is in the order, never a tile here: the party row is its only place (#982)
        if (companionNotes.has(order.notes[k])) continue;
        const up = !(r.out || (r.wound && r.wound.level === 3));
        const tile = onPanel.get(order.notes[k]);
        if (tile && sameFace(tile, r)) { tile.n += up ? 1 : 0; continue; }
        if (r.pic) { if (!people.some((x) => x.name === r.name)) people.push({ name: r.name, pic: r.pic }); continue; }
        // an unseen one by its word, whatever its number
        const base = String(r.name).replace(/\s+\d+$/, '');
        byName.set(base, (byName.get(base) || 0) + (up ? 1 : 0));
      }
      for (const x of people) {
        const n = x.note ? onPanel.get(x.note).n : 0;
        if (n > 1) x.name = `${x.name} \u00d7${n}`;
      }
      for (const [base, n] of byName) if (n > 0 && !people.some((x) => x.name === base)) people.push({ name: n > 1 ? `${base} \u00d7${n}` : base, pic: null });
    } else {
      // before a fight, a face the GM set at x N in the scene (Stage Task 13) shows its number too: the GM's chip read
      // "Frost Wolf x3", the players' tile "Frost Wolf" (cold drive)
      const counts = (st.scenes && st.scenes[g.key] && st.scenes[g.key].counts) || {};
      for (const x of people) {
        const n = x.note ? Math.floor(Number(counts[x.note])) : 0;
        if (n > 1) x.name = `${x.name} \u00d7${Math.min(n, 20)}`;
      }
    }
    // the note behind each face the panel draws, in its drawing order (GM only, for the Stage's controls on the faces; a
    // fight's tile drawn by name alone has none)
    const off = aloneKey || asked.pcsOff === true;
    drawn[i] = {
      pcs: off ? [] : g.pcs.slice(),
      party: off || !party.length ? [] : partyNotes,
      people: aloneKey || asked.npcsOff === true ? [] : people.map((x) => x.note || x.typed || null),
    };
    return {
      id: `p${i + 1}`,
      // the GM's PCs or NPCs switch off on this panel (panelPart): those faces leave it, the place stays. The PCs switch is
      // the party's: the companions standing here (#982) go with it
      pcs: aloneKey || asked.pcsOff === true ? [] : g.pcs.map(pcOut),
      // only when a companion stands here and the party is on: a vault with none sends what it sent before
      ...(party.length && !aloneKey && asked.pcsOff !== true ? { party } : {}),
      // a tile's note is this function's own (D1, one tile per note): never sent
      people: aloneKey || asked.npcsOff === true ? [] : people.map((x) => ({ name: x.name, pic: x.pic })),
      backdrop: back.backdrop,
      caption: back.caption,
      order: fighting ? { round: order.round, paused: order.paused, title: order.title, rows: order.rows.map((r) => ({ ...r, ...(r.statuses ? { statuses: r.statuses.slice() } : {}),
        ...(r.wound ? { wound: { ...r.wound } } : {}), ...(r.flags ? { flags: r.flags.map((x) => ({ ...x })) } : {}), ...(r.cols ? { cols: r.cols.map((c) => ({ ...c })) } : {}) })) } : null,
    };
  });

  // The scene behind each panel, in the panels' order, for the GM's own copy of the screen (the Stage, /api/stage/asif), and
  // what the GM's controls over each panel act on: the notes standing there as the panel draws them (PCs and the party's
  // companions unless switched off, the people the GM put up), its place, whether a picture is behind it and whether the
  // fight's order shows there. GM only: never part of the view.
  if (typeof groupKeys === 'function') {
    groupKeys(groups.map((g) => g.key), groups.map((g, i) => {
      const asked = (st.panels && st.panels[g.key]) || {};
      const pcsOn = !aloneKey && asked.pcsOff !== true;
      const people = !aloneKey && asked.npcsOff !== true && Array.isArray(asked.people) ? asked.people : [];
      return {
        key: g.key,
        pcs: pcsOn ? g.pcs.slice() : [],
        party: pcsOn && Array.isArray(g.companions) ? g.companions.filter((n) => companionNotes.has(n)) : [],
        // no PC is ever a person here, the party's or another's (an absent player's), as the players' people loop has it
        people: [...new Set(people.filter((n) => typeof n === 'string' && !pcs.has(n) && !isPcNote(n) && !companionNotes.has(n)))],
        place: placeOf(g),
        pictured: Boolean(panels[i].backdrop),
        fight: Boolean(panels[i].order),
        tiles: drawn[i],
      };
    }));
  }

  // End of night's reminder (spec 5.7), only while the GM has one up: the model's own words for the id he pressed (a
  // fixed paraphrase, or the House Rules' public Luck line), never the state's text, and nothing else of End of night
  const rem = st.reminder && typeof st.reminder === 'object' && typeof st.reminder.id === 'string'
    ? ((model.endOfNight && Array.isArray(model.endOfNight.reminders) ? model.endOfNight.reminders : []).find((r) => r && r.id === st.reminder.id) || null) : null;
  // Show over everything (the overlay): the one picture over every panel, its public picture id and caption only
  const over = st.overlay ? overlayOf(st.overlay) : null;
  // The campaign's picture (player_site.theme.campaign_image) behind the campaign's name while nothing is up: by the
  // overlay's picture guards, as a picture asked for with no note (no Keeper plate, no disguise's true face, no `_meta`
  // picture, no never-show word in its file name, none with no Keeper set); refused, the plain card as before
  const coverPic = !panels.length && typeof cover === 'string' && cover ? overlayOf({ pic: cover }) : null;
  return {
    campaign: String(campaign || model.campaign || ''), layout: layoutOf(panels.length), panels,
    ...(coverPic && coverPic.ok ? { cover: picOf(coverPic.pic) } : {}),
    ...(rem && typeof rem.text === 'string' && rem.text ? { reminder: { text: rem.text } } : {}),
    ...(over && over.ok ? { overlay: { pic: picOf(over.pic, over.unmaskedBy || null), caption: over.caption } } : {}),
    // an interactive map over everything (Show the players): a flag, and a key that changes with the map (a hash: never its
    // note or page) so the screen loads the new one; the page asks /players/map, which serves only its player half's page
    ...(typeof map === 'string' && map && st.mapUp === true ? { map: true, mapKey: map } : {}),
  };

  // The running fight's order as the players know it (decision 7): ticked rows only, in the GM's order.
  function orderOf() {
    const f = st.fight;
    if (!f || typeof f !== 'object' || !Array.isArray(f.rows)) return null;
    // Bloodied is D&D's condition: a system whose words give none ('') shows none, and a model without words keeps D&D's
    const bloodiedWord = FM.bloodiedWord(model.rules && model.rules.words);
    // a PC and the unseen word as the model has them, never as the row says; an ally by the row's side, once
    // seen (an unseen ally is numbered and named as a foe is)
    const kindOf = (r) => {
      if (r.kind === 'lair') return 'lair';
      const info = infoOf(r.note);
      if (pcs.has(r.note) || (info && String(info.type || '').toLowerCase() === 'pc')) return 'pc';
      return sideOf(r) === 'ally' && r.seen === true ? 'ally' : 'foe';
    };
    const wordOf = (r) => {
      const c = cast.get(r.note);
      const n = has(notes, r.note) ? notes[r.note] : null;
      return (c && c.unseenAs) || (n && n.unseenAs) || personWord;
    };
    // an undetected foe (#920) counts for nothing the players see, its unseen word's numbers included
    const rowsIn = f.rows.filter((r) => r && typeof r === 'object' && !r.undetected).map((r) => ({ ...r, kind: kindOf(r) }));
    // Next is the next row the players can see (#920): an undetected foe's turn passes unmarked
    const all = f.rows.filter((r) => r && typeof r === 'object');
    let nextId = null;
    if (f.started && f.turn) {
      let at = f.turn;
      for (let i = 0; i < all.length; i++) {
        const nx = FM.nextLive(all, at);
        if (!nx || !nx.row || nx.row.id === f.turn) break;
        if (!nx.row.undetected) { nextId = nx.row.id; break; }
        at = nx.row.id;
      }
    }
    // On an undetected foe's turn the order keeps the last row the players saw act as current (PRENTICE #920
    // review 2): a turn with nobody in it would tell them someone hidden is acting
    let shownTurn = f.turn;
    const turnAt = all.findIndex((r) => r.id === f.turn);
    if (turnAt >= 0 && all[turnAt].undetected) {
      shownTurn = null;
      for (let i = 1; i < all.length; i++) {
        const r = all[(turnAt - i + all.length) % all.length];
        if (!r.undetected && r.in && FM.takesTurn(r, f.rows)) { shownTurn = r.id; break; }
      }
    }
    // the row shown as current is never Next as well: with one visible row, a hidden turn would light it (#933 review)
    if (nextId !== null && nextId === shownTurn) nextId = null;
    // a number is fixed under the row's own word; one that disagrees with the model's word (or repeats) is
    // dropped, and every foe is numbered again by the model's word in the stored order
    // a foe made up tonight with "+ New", seen: its typed name, plain (#897 k)
    const madeUp = (r) => (r.seen === true && r.addedNew === true && !r.note && !r.foeKey && typeof r.name === 'string'
      ? r.name.replace(/\s+/g, ' ').trim().slice(0, 80) || null : null);
    const wordKey = FM.unseenKey;
    const taken = new Set();
    const clash = rowsIn.some((r) => {
      if (r.kind !== 'foe' || r.unseenN === null || r.unseenN === undefined) return false;
      const key = `${wordKey(wordOf(r))}#${r.unseenN}`;
      const bad = wordKey(r.word) !== wordKey(wordOf(r)) || taken.has(key);
      taken.add(key);
      return bad;
    });
    const unseen = FM.unseenLabels(clash ? rowsIn.map((r) => (r.kind === 'foe' ? { ...r, unseenN: null } : r)) : rowsIn, wordOf);
    const ticked = rowsIn.filter((r) => r.in);
    // A row's number is by its public identity (final review round 2): among the rows the players see by that name (seen,
    // known, ticked in, never an undetected one), 1 up in the GM's copy order; none when it is the only one. The GM's own
    // copy number would say what an unnamed or hidden row is ("Shadow" beside "Amber Wolf 2").
    const knownName = (r) => {
      if (r.kind === 'pc' || r.kind === 'lair' || madeUp(r)) return null;
      const p = r.kind === 'foe' ? (r.seen ? person(r.note) : null) : person(r.note);
      return p && p.known ? p.name : null;
    };
    const publicN = new Map();
    const byFace = new Map();
    for (const r of ticked) {
      const nm = knownName(r);
      if (nm === null) continue;
      const k = `${r.note}\u0000${nm}`;
      if (!byFace.has(k)) byFace.set(k, []);
      byFace.get(k).push(r);
    }
    for (const list of byFace.values()) {
      if (list.length < 2) continue;
      list.slice().sort((a, b) => (Number(a.copy) || 0) - (Number(b.copy) || 0)).forEach((r, i) => publicN.set(r.id, i + 1));
    }
    const withCopy = (name, r) => (publicN.has(r.id) ? `${name} ${publicN.get(r.id)}` : name);
    const rows = ticked.map((r) => {
      // Out and Next by the fight's own turn rule (CodeRabbit #908: FM.takesTurn and nextLive, as the reducer moves the
      // turn): a Lair whose owners are all Out is skipped; a foe at 0 HP still in the order is neither
      const base = { ini: isNum(r.ini) ? r.ini : null, current: r.id === shownTurn, out: Boolean(r.out) || !FM.takesTurn(r, f.rows), next: r.id === nextId };
      // a foe's row (#897 b): its name, a wound in words and its statuses, a picture once seen by name; never a number,
      // its place in the order included (`ini` null)
      const foeBase = { ...base, ini: null };
      if (r.kind === 'lair') return { name: 'Lair', ...foeBase, lair: true, wound: null, statuses: [], pic: null, hidden: false };
      const conds = statusesOf({ conds: Array.isArray(r.conds) ? r.conds : [], exhaustion: r.exhaustion, conc: r.conc }).map(String);
      if (r.kind === 'foe') {
        const p = r.seen ? person(r.note) : null;
        const made = madeUp(r);
        const known = Boolean(made || (p && p.known));
        const name = made || (p && p.known ? withCopy(p.name, r) : (unseen.get(r.id) || personWord));
        return { name, ...foeBase, lair: false, wound: woundOf(r), statuses: conds, pic: known && p ? p.pic : null, hidden: !known, ...manoeuvreOf(r, known) };
      }
      let name;
      let named = true;
      if (r.kind === 'pc') name = pcName(r.note, personWord);
      else {
        const p = person(r.note);
        named = Boolean(madeUp(r) || (p && p.known));
        name = madeUp(r) || (p && p.known ? withCopy(p.name, r) : personWord);
      }
      const hp = isNum(r.hp) ? `${r.hp}${isNum(r.max) ? `/${r.max}` : ''}${r.temp > 0 ? ` +${r.temp}` : ''}` : null;
      const statuses = statusesOf({ conds: Array.isArray(r.conds) ? r.conds : [], exhaustion: r.exhaustion, conc: r.conc }).map(String)
        .concat(bloodiedWord && FM.isBloodied(r) ? [bloodiedWord] : []);
      return { name, ...base, lair: false, hp, statuses, ...pcTable(r), ...manoeuvreOf(r, named) };
    });
    // the heading before round 1, a fixed word of the system's description (#897 b); D&D's for a model with none
    const title = String((model.rules && model.rules.words && model.rules.words.orderTitle) || 'Roll initiative');
    // `notes` (#982) is the panel's own: each row's note, so the place panel leaves the party's companions out; the panel
    // copies round, paused, title and rows by name, never this
    return { round: f.started && isNum(f.round) ? f.round : null, paused: Boolean(f.paused), rows, title, notes: ticked.map((r) => r.note) };

    // A row's manoeuvre in the system's words (#1026), declared openly at the table: a PC's always, a foe's or an ally's
    // by the seen rule its name follows (`shown`); Aim's and Evaluate's turns in a row and All-Out Defence's choice with it.
    // Nothing for a system with no manoeuvre chips or a row with none chosen.
    function manoeuvreOf(r, shown) {
      const D = (model.rules && model.rules.fight && model.rules.fight.defences) || (model.rules && model.rules.defences) || null;
      const c = shown && D && Array.isArray(D.chips) && typeof r.manoeuvre === 'string' ? D.chips.find((x) => x.key === r.manoeuvre) : null;
      if (!c) return {};
      const n = r.manoeuvre === 'aim' ? r.aim : r.manoeuvre === 'evaluate' ? r.evaluate : null;
      const count = isNum(n) && n > 1 ? ` ${Math.floor(n)}` : '';
      const defence = r.manoeuvre === 'all-out defence' && typeof r.aodDefence === 'string' && r.aodDefence ? ` (${r.aodDefence})` : '';
      return { manoeuvre: `${c.name}${count}${defence}` };
    }

    // A foe's wound in the system's words (#897 b): { text, level } (0 unhurt to 3 down) from its HP against its max,
    // never the figures; null with no HP.
    function woundOf(r) {
      const w = playersRules().wound;
      const at = (level) => ({ text: String(w.words[level]), level });
      // down by the system's own rule (fight-math isDown, the GM's "dropped" jot's too): a GURPS foe at 0 HP who stayed
      // conscious is not Down (Sol final review)
      if (!w || !Array.isArray(w.words) || !isNum(r.hp) || !isNum(r.max) || r.max <= 0) return w && w.words && FM.isDown({ ...r, hp: null }, w) ? at(3) : null;
      if (FM.isDown(r, w)) return at(3);
      if (r.hp < r.max * (isNum(w.low) ? w.low : 1 / 3)) return at(2);
      return at(r.hp < r.max ? 1 : 0);
    }
    // A PC's (or a seen ally's) table cells (#897 b): the system's columns, a picture, Reeling or Tired, the encumbrance
    function pcTable(r) {
      const P = playersRules();
      const pc = pcs.get(r.note) || null;
      const live = pc && pc.roster && Array.isArray(pc.roster.levels) && pc.roster.levels.length ? safeLive(pc.roster, r) : null;
      // every row the fight's whole column list (PRENTICE review 1), so the headings never shift: a caster's column only
      // when a caster fights; a cell a row has no figure for is empty. An ally goes up with its HP alone (plan 6a).
      const cols = fightCols().map((c) => {
        const out = { label: String(c.label) };
        if ((c.caster && r.caster !== true) || (r.kind !== 'pc' && c.now !== 'hp')) return { ...out, now: null };
        if (c.roster) {
          const v = live && live[c.roster];
          // no encumbrance table on the sheet: the row's own figure, as it is
          if (!v) return { ...out, now: isNum(r[c.roster]) ? r[c.roster] : null };
          return { ...out, now: v.cur, ...(v.cur !== v.enc ? { was: v.enc } : {}), ...(c.roster === 'move' ? { max: v.base } : {}) };
        }
        if (c.field) {
          const v = r[c.field];
          return { ...out, now: isNum(v) ? (isNum(c.places) ? Number(v.toFixed(c.places)) : v) : null, ...(isNum(c.places) ? { places: c.places } : {}) };
        }
        const now = r[c.now];
        const max = r[c.max];
        // a D&D PC's temporary HP rides in its HP cell, apart from the ordinary HP and its bar (CodeRabbit #908)
        const temp = c.now === 'hp' && isNum(r.temp) && r.temp > 0 ? { temp: r.temp } : {};
        return { ...out, now: isNum(now) ? now : null, max: isNum(max) ? max : null, ...temp, ...(c.bar ? { bar: String(c.bar) } : {}) };
      });
      const H = Array.isArray(P.halving) ? P.halving : [];
      const flags = [];
      const low = (now, max) => isNum(now) && isNum(max) && 3 * now < max;
      if (H[0] && (live ? live.reeling : low(r.hp, r.max))) flags.push({ text: String(H[0].text), tint: String(H[0].tint) });
      if (H[1] && (live ? live.tired : low(r.fp, r.fpMax))) flags.push({ text: String(H[1].text), tint: String(H[1].tint) });
      if (r.kind !== 'pc') flags.length = 0;
      const tags = r.kind === 'pc' && live && live.encLevel > 0 && live.encName ? [String(live.encName)] : [];
      return { cols, flags, tags, pic: r.kind === 'pc' ? pcShown(r.note, '').pic : (person(r.note) || {}).pic || null };
    }
    function fightCols() {
      const anyCaster = f.rows.some((x) => x && x.in && x.caster === true && (pcs.has(x.note) || x.kind === 'pc'));
      return (playersRules().cols || []).filter((c) => !c.caster || anyCaster);
    }
    // The pools as the row shows them (CodeRabbit #908), the one source for the derivation and the flags: the row's own
    // figure and maximum, else the sheet's
    function poolsShown(roster, r) {
      const v = (roster && roster.vitals) || {};
      const pool = (now, max, sheet) => ({ cur: isNum(now) ? now : (sheet ? sheet.cur : null), max: isNum(max) ? max : (sheet ? sheet.max : null) });
      return { hp: pool(r.hp, r.max, v.hp), fp: pool(r.fp, r.fpMax, v.fp) };
    }
    function safeLive(roster, r) {
      try {
        const shown = poolsShown(roster, r);
        return deriveLive({ ...roster, vitals: { ...(roster.vitals || {}), hp: shown.hp, fp: shown.fp }, skills: {}, weapons: {} }, { items: {}, hp: shown.hp.cur, fp: shown.fp.cur });
      } catch (e) { return null; }
    }
  }
}

// The players' screen's own decision for a backdrop (spec 5.8), for the record's grace time: `judge(note)` is 'itself' when
// the screen draws the note as itself, and `judge(note, { panel, place })` the outcome behind that panel (panelBackdrop:
// 'itself' | 'caption' | 'own' | 'none'), `place` being the panel's own place. One view built per state; anything that
// fails is 'none', so neither the backdrop nor the own place is counted (fail closed).
function backdropJudge(model, state, opts = {}) {
  let seen = null;
  try { forPlayers(model, state, { ...opts, picId: () => 'x', expose: (x) => { seen = x; } }); } catch { seen = null; }
  const fb = state && state.fight && state.fight.backdrop;
  return (note, { panel = null, place = null, overlay = null } = {}) => {
    try {
      if (!seen) return 'none';
      // the overlay over everything: drawn as itself, or refused
      if (overlay) return seen.overlay(overlay).ok ? 'itself' : 'none';
      const fightAt = fb && panel !== null && fb.group === panel ? fb.place : null;
      return seen.panelBackdrop(note, () => (typeof place === 'string' && place ? seen.backdrop(place) : null), fightAt).outcome;
    } catch { return 'none'; }
  };
}

module.exports = { forPlayers, layoutOf, backdropJudge };
