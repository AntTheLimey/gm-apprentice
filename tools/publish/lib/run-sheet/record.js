'use strict';
// The Table Log writer: the 21-section body a session's state renders to, and the rewrite of a Table
// Log note around it (skills/shared/session-document-chain.md §3c; the reader is table-log.js).
// Pure: it reads no file and no clock. The server (step 7) decides when to write and what to keep aside.

const crypto = require('node:crypto');
const path = require('node:path');
const RS = require('./web/state');
const SHOW = require('./web/show');
const FM = require('./web/fight-math');
const { fingerprint } = require('./web/stage-state');
const TH = require('./web/threads');
const { fenceMask } = require('./plan-text');
const { vitalsColumns } = require('../shared-lists');

// The sides the GM set in a fight (plan 6a), one `- [[Note]]: side` per note; the reader carries the latest.
const SIDES_SET = 'Sides set';
// every known place a PC stood at tonight, linked, in order of first arrival (Task 13 proof: Ant's ruling, a place the
// players go to becomes visible and published; reveal_scan reads this section)
const PLACES_WENT = 'Places the party went';
// The campaign's threads (spec 5.5): those whose people or place stayed on the players' screen past the grace time, or
// whose "+ Make it a scene" scene did (a hint for wrap-up, never proof), and the GM's Close / Park / Wake clicks, which
// wrap-up writes to the thread lists.
const THREADS_IN_PLAY = 'Threads in play tonight';
const THREAD_MOVES = 'Thread moves';
// The Stage's scenes made at the table that the GM never saved to the vault; wrap-up offers them as Scene notes.
const UNSAVED_SCENES = 'Scenes made at the table, not saved';
// The same list as `TABLE_LOG_SECTIONS` in skills/shared/scripts/vault_write.py; a test compares the two.
const TABLE_LOG_SECTIONS = [
  // what was recorded, never an ending (the GM, Session 17): the log never assumes the night was wrapped up
  'Last placed at the table', 'Last scene up', 'Points landed',
  'Tried and missed', 'Overtaken', 'Reached but not landed',
  'Not reached', 'Changed since play started',
  'Contingencies that fired', 'Improvised beats', PLACES_WENT, THREADS_IN_PLAY, THREAD_MOVES,
  'Unmasked this session', SIDES_SET, 'Handouts handed over', UNSAVED_SCENES, 'Log', 'Loot',
  'Vitals at the end', 'Advancement',
];
const VITALS = 'Vitals at the end';
// An Improvised beats line for a place typed tonight (plan 6a Task 7): `- New place: The Docks`.
const NEW_PLACE = 'New place:';
// The vitals table's header and separator rows: Who, then the system's columns (model.rules.vitals, the ontology's
// `run_sheet.vitals`; D&D's `| Who | HP | Conditions |` when none). vault_write.table_log_vitals_head writes the same.
const vitalsHead = (cols) => {
  const names = ['Who', ...cols.map((c) => c.column)];
  return `| ${names.join(' | ')} |\n|${' --- |'.repeat(names.length)}`;
};
const columnsOf = (model) => {
  const cols = RS.vitalColumns(model);
  return cols.length ? cols : vitalsColumns(model && model.system);
};

const lf = (s) => String(s == null ? '' : s).replace(/\r\n?/g, '\n');
const one = (s) => String(s == null ? '' : s).replace(/\s+/g, ' ').trim();
const low = (s) => String(s).trim().toLowerCase();
const TITLES = new Set(TABLE_LOG_SECTIONS.map(low));
// The first two sections' old headings (Table Logs written before the GM's decision, "never an ending"). Readers accept
// them; a rewrite replaces them with the new ones, so a log never holds both.
const OLD_HEADINGS = { 'where everyone ended': 'Last placed at the table', 'stopped in': 'Last scene up' };
const OLD_TITLES = new Set(Object.keys(OLD_HEADINGS));

// `[[stem]]` when the vault resolves that stem to this very note, else the path without `.md`.
function linkFor(index) {
  return (p) => {
    const stem = path.posix.basename(p, '.md');
    return index.resolve(stem) === p ? `[[${stem}]]` : `[[${String(p).replace(/\.md$/, '')}]]`;
  };
}

function localTime(iso) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '--:--';
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

// The handouts to keep as seen (final review, Important 3): the state's `handedEver` with every handout this write finds
// up past grace, or null when it adds none. The server keeps it, so a handout the players saw stays in the record when its
// Plan row goes. The reveal is judged with the hand marks set aside (round 2: a tick by hand hid the reveal from the
// capture); a tick alone is never kept, as the GM may untick it. Same options as tableLogBody.
function handedEverNext(model, state, { now, graceMs, backdropSeen } = {}) {
  const shownOnly = { ...(state || {}), handouts: {}, handedEver: [] };
  const d = RS.derive(model, shownOnly, { now, backdropSeen, ...(graceMs !== undefined ? { graceMs } : {}) });
  const ever = Array.isArray(state && state.handedEver) ? state.handedEver.filter((h) => h && typeof h === 'object') : [];
  const have = new Set(ever.map((h) => h.note));
  const add = d.handedOver.filter((h) => typeof h.note === 'string' && h.note && !have.has(h.note))
    .map((h) => ({ key: h.key, text: h.text || '', name: h.name || '', note: h.note }));
  return add.length ? ever.concat(add) : null;
}

// A section is its heading and its text; an empty one is a bare heading.
function render(sections) {
  return sections.map(({ title, text }) => (text ? `## ${title}\n\n${text}\n` : `## ${title}\n`)).join('\n');
}

// `now` and `graceMs` (spec 5.8, flicking isn't an event): the time it is written and the vault's grace time
// (`vault.run_sheet.counts_after_seconds`). A place, handout, map, picture or contingency put up counts only once it has
// stayed on the players' screen that long; the server passes both.
// `threads`: the server's cached `/api/threads` answer's `threads` (null when none was read tonight: Threads in play then
// names only the scenes made from a thread, card or clock).
// `resolve`: the vault index's link resolver (title -> note path), so a thread's bare link names one note (by path).
// `threadsKept`: the Threads in play tonight lines the Table Log holds now, passed when a threads read failed (`threads`
// null): they are kept, never erased by a night whose threads could not be read; the lines this state gives join them.
// `backdropSeen`: the players' view's own decision for a backdrop (players.js backdropJudge), so a picture the screen refuses,
// or an own place it did not draw (a blank panel), never counts; without it neither a backdrop nor any own place counts.
function tableLogBody(model, state, { linkFor: link, timeOf = localTime, now, graceMs, backdropSeen, threads = null, threadsKept = null, resolve = null } = {}) {
  const d = RS.derive(model, state, { now, backdropSeen, ...(graceMs !== undefined ? { graceMs } : {}) });
  const bullets = (items) => items.map((t) => `- ${t}`).join('\n');
  const sec = {};
  const beatByKey = new Map(d.beats.map((b) => [b.key, b]));
  const who = (to) => (to === 'party' ? 'the party' : link(to));
  // a place's link carries its title when the link's own words would not say it (a folder note's `[[…/index]]`)
  const placeLink = (p) => {
    const n = (model.placeNotes && model.placeNotes[p]) || (model.notes && model.notes[p]) || null;
    const t = n && n.title;
    const l = link(p);
    const shown = l.slice(2, -2).split('/').pop();
    return t && shown !== t ? `${l.slice(0, -2)}|${t.replace(/[|\]]/g, ' ')}]]` : l;
  };

  // Everyone left unplaced is "not placed", but only when someone was placed: a GM who touched
  // nothing gets a bare section, never a made-up "everyone at beat 1".
  // A placing that has not stayed the grace time yet is setting up (#1024): it is "not placed" here, and alone it files nothing.
  const placedNow = (w) => w.status !== 'unplaced' && w.counted !== false;
  const anyPlaced = d.whereEnded.some((w) => placedNow(w) || w.text || w.note);
  sec['Last placed at the table'] = bullets(d.whereEnded.filter((w) => anyPlaced).map((w) => {
    let at;
    if (w.text) at = one(w.text);
    else if (!placedNow(w)) at = 'not placed';
    else if (w.status === 'gone') at = one(w.title);
    else if (w.place) at = `${placeLink(w.place)}${w.spotName ? ` (${one(w.spotName)})` : ''}`;
    else at = one(w.title);
    // End of night's words (spec 5.7): only what the GM typed is his word. A typed where is marked `(the GM's word)`; the
    // run sheet's placing, or "not placed", stays a hint even when he added a note (stage-end.js's rule), and the note
    // goes after it as `the GM's note: ...`, so wrap-up never reads a stale placing as where the GM said the PC ended
    const note = one(w.note);
    return `${link(w.pc)}: ${at}${w.text ? " (the GM's word)" : ''}${note ? `; the GM's note: ${note}` : ''}`;
  }));

  // The scenes on the players' screen when this was last written, and the GM's own Stop here mark if he made one.
  const nameOfGroup = (key) => {
    const scene = state.scenes && state.scenes[key];
    if (scene && scene.name) return scene.name;
    // an improvised beat's title is derive's (state.js improTitle): a carried-over scene by its own name (cold drive D2)
    for (const b of d.beats) {
      if (b.key === key) return b.title;
      const spot = (b.spots || []).find((x) => x.key === key);
      if (spot) return `${b.title} · ${spot.name}`;
    }
    const planned = (model.scenes || []).find((x) => x.key === key);
    if (planned && planned.name) return planned.name;
    const made = (state.improvised || []).find((x) => x.key === key);
    return made && made.title ? made.title : key;
  };
  // the players' view's own selection (players.js): with a scene shown as its place alone, that panel only (final review)
  const { groups: allUp } = SHOW.visibleGroups(model, state, { fightGroupKeys: FM.fightGroupKeys });
  const aloneKey = SHOW.aloneKeyOf(state, allUp.map((g) => g.key));
  const up = aloneKey ? allUp.filter((g) => g.key === aloneKey) : allUp;
  const lastUp = up.map((g) => `On the players' screen: ${one(nameOfGroup(g.key))}`);
  if (d.stopped) {
    const b = beatByKey.get(d.stopped.beat);
    lastUp.push(`Marked "stop here": ${one(d.stopped.title)}${b && b.place ? ` (${link(b.place)})` : ''}`);
  }
  sec['Last scene up'] = bullets(lastUp);

  const point = (p) => `${one(p.beatTitle)}: ${one(p.text)}`;
  sec['Points landed'] = bullets(d.pointsBy.landed.map(point));
  sec['Tried and missed'] = bullets(d.pointsBy.missed.map(point));
  sec.Overtaken = bullets(d.pointsBy.overtaken.map(point));
  sec['Reached but not landed'] = bullets(d.pointsBy.open.map(point));
  // Nothing reached yet means play has not started: a bare section, not "every beat".
  sec['Not reached'] = d.reached.size ? bullets(d.notReached.map((b) => one(b.title))) : '';

  sec['Changed since play started'] = bullets(d.orphans.map((o) => {
    const text = one(o.text);
    const beat = one(o.beatTitle);
    if (o.kind === 'point') return `Point "${text}"${beat ? ` (${beat})` : ''}: ${one(o.value)}; no longer in the Plan`;
    if (o.kind === 'loot') return `Loot "${text}"${beat ? ` (${beat})` : ''}: to ${who(o.value)}; no longer in the Plan`;
    if (o.kind === 'handout') return `Handout "${text}": handed over; no longer in the Plan`;
    if (o.kind === 'spot') return `Spot${beat ? ` in "${beat}"` : ''}: ${link(o.value)} stood there; no longer in the Plan`;
    if (o.kind === 'vitals') {
      const v = o.value;
      const hp = v.hp !== null ? `HP ${one(v.hp)}${v.max !== null ? `/${one(v.max)}` : ''}` : v.max !== null ? `HP max ${one(v.max)}` : '';
      // the system's pools the GM set on the end panel (MP, SAN, Luck, FP), by their column words
      const pools = RS.poolWords(model, v);
      return `Vitals for ${link(o.note)}${o.copy > 1 ? ` ${o.copy}` : ''}: ${[hp, ...pools, one(v.conditions)].filter(Boolean).join(', ')}; no longer in the Plan`;
    }
    const uses = o.value.map((v) => (v.startsWith('stood: ') ? `${link(v.slice(7))} stood there` : v));
    return `Beat "${text || o.key}": ${uses.join(', ')}; no longer in the Plan`;
  }));

  sec['Contingencies that fired'] = bullets(d.fired.map((f) => one(f.title)));
  // a place typed tonight (plan 6a Task 7) is `New place: <name>`, plain words: it has no note yet, and wrap-up
  // offers to make one. A known place the players were at tonight is its link: a PC was moved there (visited),
  // even if they left, or a fight was fought there (Fight here). reveal_scan reads these links and offers to
  // publish an unpublished place: the players have seen it (Ant, Task 7 fix round 1, review I2).
  // a visit counts once a PC stayed the grace time (#1024: setting up before play is not play)
  const grace = graceMs !== undefined ? graceMs : SHOW.GRACE_MS;
  const visited = Object.fromEntries(Object.entries((state && state.visited) || {}).filter(([k]) => SHOW.visitCounted(state, k, now, grace)));
  // a place put up on the players' screen as its own panel (#914) has been seen too, once it stayed up the grace time
  // (spec 5.8): a flash is never offered for publishing. shownEver itself stays instant (the players' names, fight naming).
  const shownEver = (state && state.shownEver) || {};
  const shown = (note) => Boolean(shownEver[note]) && d.upPastGrace(note);
  // a fight set up and never fought (Fight here alone, no Start, no combat action) is no fight (final review, Important 2)
  const allFights = [...(Array.isArray(state && state.fights) ? state.fights : []), ...(state && state.fight ? [state.fight] : [])].filter((f) => f && typeof f === 'object');
  const fought = new Set(allFights.filter(SHOW.fightPlayed).map((f) => f.beat));
  // A scene made at the table, typed, from a thread or put up from Find, is an idea until it is played (final review,
  // Important 1: the one test for every improvised scene, not only "+ Make it a scene"'s `tm-`): it counts here only once
  // a PC stood there, a fight was fought there, or its panel stayed on the players' screen the grace time. Until then it
  // is only under Scenes made at the table, not saved; wrap-up reads this section as what happened. An `i-` beat is the
  // old GM page's own "Improvised beat" line, the GM's word that it happened.
  const played = (i) => String(i.key).startsWith('i-') || Boolean(visited[i.key]) || fought.has(i.key)
    || SHOW.stayedUp(state, i.key, now, grace);
  sec['Improvised beats'] = bullets(d.improvised.filter(played).map((i) => {
    if (i.newPlace) return `${NEW_PLACE} ${one(i.title)}`;
    if (typeof i.place === 'string' && i.place && (visited[i.key] || fought.has(i.key) || shown(i.place))) return placeLink(i.place);
    return one(i.title);
  }));
  // Places the party went: a Plan beat's place, a hub spot's note, a known place's own beat. A place typed tonight
  // stays plain words under Improvised beats (it has no note). One link a place, by the time a PC first stood there.
  const went = [];
  const spotSuffix = (k) => String(k).split('.spot.')[1] || null;
  for (const [key, v] of Object.entries(visited)) {
    const b = beatByKey.get(key);
    if (!b || !v || typeof v !== 'object' || b.newPlace) continue;
    const spots = b.spots || [];
    if (spots.length > 1) {
      for (const [sk, sat] of Object.entries(v.spots && typeof v.spots === 'object' ? v.spots : {})) {
        const sp = spots.find((x) => x.key === sk || (spotSuffix(x.key) && spotSuffix(x.key) === spotSuffix(sk)));
        if (sp && sp.note && SHOW.visitCounted(state, key, now, grace, sk)) went.push({ note: sp.note, at: sat });
      }
    } else {
      const note = b.place || (spots[0] && spots[0].note) || null;
      if (note) went.push({ note, at: v.at });
    }
  }
  // a Plan place (or hub spot) the GM put up on the players' screen with Show (#914) has been seen too, no PC there
  for (const b of beatByKey.values()) {
    if (!b || b.newPlace) continue;
    for (const note of [b.place, ...(b.spots || []).map((sp) => sp && sp.note)]) {
      if (typeof note === 'string' && note && shown(note)) went.push({ note, at: typeof shownEver[note] === 'string' ? shownEver[note] : '' });
    }
  }
  went.sort((x, y) => String(x.at || '').localeCompare(String(y.at || '')));
  const wentSeen = new Set();
  sec[PLACES_WENT] = bullets(went.filter((x) => !wentSeen.has(x.note) && wentSeen.add(x.note)).map((x) => placeLink(x.note)));
  // the notes that may have been up: every note the screen clock knows, and every place a panel could have shown
  const candidates = new Set(Object.keys((state && state.upTimes) || {}).filter((k) => !k.includes('#')));
  for (const b of d.beats) for (const n of [b.place, ...(b.spots || []).map((sp) => sp && sp.note)]) if (typeof n === 'string' && n) candidates.add(n);
  for (const sc of scenesOf(state)) if (sc && typeof sc.place === 'string' && sc.place) candidates.add(sc.place);
  for (const i of d.improvised) if (i && typeof i.place === 'string' && i.place) candidates.add(i.place);
  // and every note shown over everything past grace (the overlay keeps its own clock token, never the note's)
  for (const n of d.overlayNotes || []) candidates.add(n);
  sec[THREADS_IN_PLAY] = bullets(TH.inPlay(threads, state, {
    upPastGrace: d.upPastGrace,
    sceneUp: (k) => SHOW.stayedUp(state, k, now, grace),
    candidates: [...candidates],
    resolve,
  }));
  if (!threads && typeof threadsKept === 'string' && threadsKept.trim()) {
    const kept = threadsKept.split('\n').map((l) => l.trimEnd()).filter((l) => l.trim());
    const ours = sec[THREADS_IN_PLAY] ? sec[THREADS_IN_PLAY].split('\n') : [];
    sec[THREADS_IN_PLAY] = [...kept, ...ours.filter((l) => !kept.includes(l))].join('\n');
  }
  sec[THREAD_MOVES] = bullets(TH.moveLines(state && state.threadMoves));
  sec['Unmasked this session'] = bullets(
    d.unmaskedNow.filter((u) => !u.carried).map((u) => `${link(u.note)} as ${one(u.name)}`)
      .concat(d.maskedAgain.map((u) => `${link(u.note)} masked again`)),
  );
  sec[SIDES_SET] = bullets(d.sidesSet.map((x) => `${link(x.note)}: ${x.side}`));
  sec['Handouts handed over'] = bullets(d.handedOver.map((h) => (h.note ? link(h.note) : one(h.name || h.text))));

  // Scenes made at the table and never saved (`made: 'table'`, no `savedTo`), each with its package. A table file
  // from before the Stage has no `scenes`; anything odd reads as nothing, never a throw.
  const pkg = (list) => (Array.isArray(list) ? list : [])
    .filter((x) => typeof x === 'string' && x).map((x) => (/\.md$/i.test(x) ? link(x) : one(x)));
  const scenes = state && state.scenes && typeof state.scenes === 'object' && !Array.isArray(state.scenes) ? Object.entries(state.scenes) : [];
  // #1041: "No picture" is a marker on the scene's note (`no_picture`). The note the model read (`sceneNote`, `pictureOff`) is
  // what the vault holds; a scene whose picture choice differs from it (a prep scene too, not only one made at the table) is
  // offered as an update to that note, so wrap-up writes the marker (scene-package --no-picture) or clears it (--picture-back).
  const noteOf = (key) => (Array.isArray(model && model.scenes) ? model.scenes : []).find((x) => x && x.key === key) || null;
  const pictureMoved = (key, sc) => { const m = noteOf(key); return Boolean(m && m.sceneNote && Boolean(sc.pictureOff) !== Boolean(m.pictureOff)); };
  sec[UNSAVED_SCENES] = bullets(scenes.filter(([key, sc]) => sc && typeof sc === 'object' && (sc.made === 'table' ? !sc.savedTo || fingerprint(sc) !== sc.savedRev : pictureMoved(key, sc))).map(([key, sc]) => {
    const hidden = new Set(pkg(sc.hidden));
    const parts = [];
    // a hub's place (`<beat>.spot.<hash>`) saves into the note's block for that place
    const at = key.includes('.spot.') ? ' at its place' : '';
    const m = noteOf(key);
    const picture = sc.pictureOff === true ? 'no picture' : m && m.pictureOff ? 'picture back' : '';
    if (sc.made !== 'table') {
      // only the picture choice changed: the note already holds everything else
      // a hub spot with no Place note is named by its own name (what `--place` takes for a place that is no note), so the
      // save never lands as the scene-wide mark
      const where = typeof (sc.place || m.place) === 'string' && (sc.place || m.place) ? (sc.place || m.place) : (at ? one(sc.name) || one(m.name) : '');
      parts.push(`already a note, update it${at}: ${one(m.sceneNote)}`);
      if (at && where) parts.push(`place: ${/\.md$/i.test(where) ? link(where) : one(where)}`);
      parts.push(picture);
      // a picture chosen after the marker: saved with it, so the choice is not lost
      if (picture === 'picture back' && typeof sc.backdrop === 'string' && sc.backdrop) parts.push(`backdrop: ${one(sc.backdrop)}`);
      return `${one(sc.name) || one(m.name) || '(unnamed scene)'}; ${parts.join('; ')}`;
    }
    if (typeof sc.savedTo === 'string' && sc.savedTo) parts.push(`already a note, update it${at}: ${one(sc.savedTo)}`);
    if (typeof sc.place === 'string' && sc.place) parts.push(`place: ${/\.md$/i.test(sc.place) ? link(sc.place) : one(sc.place)}`);
    // a scene typed by name is a place typed tonight too (final review round 2): said here, so wrap-up offers the Place
    // with the Scene even when the scene was never played (no `New place:` line under Improvised beats then)
    else if ((Array.isArray(state.improvised) ? state.improvised : []).some((i) => i && i.key === key && i.newPlace === true)) parts.push('a new place');
    const people = pkg(sc.people).map((p) => (hidden.has(p) ? `${p} (hidden)` : p));
    if (people.length) parts.push(`people: ${people.join(', ')}`);
    if (pkg(sc.pcs).length) parts.push(`PCs: ${pkg(sc.pcs).join(', ')}`);
    if (pkg(sc.things).length) parts.push(`things: ${pkg(sc.things).join(', ')}`);
    if (typeof sc.backdrop === 'string' && sc.backdrop) parts.push(`backdrop: ${one(sc.backdrop)}`);
    // "No picture" (#1041): wrap-up writes the note's `no_picture` marker (scene-package --no-picture), or clears it (--picture-back)
    if (picture) parts.push(picture);
    const name = one(sc.name) || '(unnamed scene)';
    return parts.length ? `${name}; ${parts.join('; ')}` : name;
  }));

  // the GM's "Took back" line stays on the page: the Table Log keeps no trace of an add that never was
  // the lines of a fight set up and never fought stay out: it did not happen
  const unfought = new Set(allFights.filter((f) => !SHOW.fightPlayed(f)).map((f) => f.id));
  // a person Shown past grace is one `Shown:` line, at the time first Shown; wrap-up offers it as a candidate the GM confirms
  // (reveal_scan reads it only as proof the person was met, so `reveal --publish` takes them once confirmed; it is no row)
  const logged = d.log.filter((l) => !l.tookBack && !(l.fid != null && unfought.has(l.fid))).map((l) => ({ at: l.at, text: `${l.beatTitle ? `${one(l.beatTitle)}: ` : ''}${one(l.text)}` }));
  const shownLines = (d.shownPeople || []).map((x) => ({ at: x.at, text: `Shown: ${link(x.note)}` }));
  sec.Log = bullets([...logged, ...shownLines].map((x, i) => ({ ...x, i })).sort((x, y) => (x.at < y.at ? -1 : x.at > y.at ? 1 : x.i - y.i)).map((x) => `${timeOf(x.at)} ${x.text}`));

  sec.Loot = bullets(d.loot.map((l) => `${l.item ? link(l.item) : one(l.text)} to ${who(l.to)}`));

  const cell = (s) => one(s).replace(/\|/g, '/');
  // a figure is written with an ASCII hyphen-minus (`-3/12`), never U+2212: `sheet set` and the reader take `-`
  const figure = (x) => cell(String(x)).replace(/\u2212/g, '-');
  const cols = columnsOf(model);
  const rows = d.vitalsRecorded.map((v) => {
    const name = `${link(v.note)}${v.copy > 1 ? ` ${v.copy}` : ''}`;
    // The page sends what was typed: a `|` or a line break in a figure must not break the row.
    const set = (x) => x !== null && x !== undefined && x !== '';
    const cells = cols.map((c) => {
      if (c.field === 'conditions') return cell(v.conditions);
      // Luck (`pcs_only`) is never an ally's
      if (c.pcs_only && v.ally) return '';
      const now = v[c.field];
      if (!set(now)) return '';
      const max = c.max && v[c.max];
      let out = c.shape === 'current/max' && set(max) ? `${figure(now)}/${figure(max)}` : figure(now);
      // a figure from a fight says when it was taken; one set on the end panel or by a long rest is bare (decision 17)
      if (c.field === 'hp' && v.source === 'fight' && v.at) out += ` (after the fight, ${timeOf(v.at)})`;
      return out;
    });
    return `| ${name} | ${cells.join(' | ')} |`;
  });
  sec[VITALS] = rows.length ? `${vitalsHead(cols)}\n${rows.join('\n')}` : '';

  // Each non-empty line the GM typed is one bullet, so a typed `## ` never makes a section.
  // End of night's award box (spec 5.7): the party's amount for every PC, a PC's own amount over it, one line a PC;
  // an older state's typed text is kept below, a line a bullet
  const award = d.award;
  const awarded = [];
  if (award) {
    const unit = award.unit === 'cp' ? 'cp' : 'XP';
    const byPc = award.byPc && typeof award.byPc === 'object' ? award.byPc : {};
    const num = (v) => typeof v === 'number' && Number.isFinite(v);
    const pcs = (model.pcs || []).map((p) => p.note);
    for (const pc of [...pcs, ...Object.keys(byPc).filter((k) => !pcs.includes(k))]) {
      const n = num(byPc[pc]) ? byPc[pc] : num(award.party) ? award.party : null;
      if (n !== null) awarded.push(`${link(pc)}: ${n} ${unit}`);
    }
  }
  sec.Advancement = bullets([...awarded, ...lf(d.advancement).split('\n').map((l) => l.trim()).filter(Boolean)]);

  return render(TABLE_LOG_SECTIONS.map((title) => ({ title, text: sec[title] || '' })));
}

const scenesOf = (state) => (state && state.scenes && typeof state.scenes === 'object' && !Array.isArray(state.scenes) ? Object.values(state.scenes) : []);

// A section's text without the blank lines round it; a first line's indent is kept (an indented
// code block or a nested bullet means something).
const unpad = (text) => text.replace(/^(?:[ \t]*\n)+/, '').replace(/\s+$/, '');

// The file's `##` sections: `head` is everything above the first one. A `## ` inside a code fence is
// the fence's text, never a section.
function split(fileText) {
  const lines = lf(fileText).split('\n');
  const fenced = fenceMask(lines);
  const head = [];
  const sections = [];
  let cur = null;
  lines.forEach((line, i) => {
    const m = fenced[i] ? null : /^##[ \t]+(.+?)[ \t]*$/.exec(line);
    if (m) { cur = { title: m[1], lines: [] }; sections.push(cur); } else if (cur) cur.lines.push(line);
    else head.push(line);
  });
  return { head: head.join('\n'), sections: sections.map((s) => ({ title: s.title, text: unpad(s.lines.join('\n')) })) };
}

const FM_TYPE = /^---\n([\s\S]*?)\n---(?:\n|$)/;
function isTableLog(fileText) {
  const m = FM_TYPE.exec(lf(fileText));
  return !!m && /^type:\s*["']?session-table-log["']?\s*$/m.test(m[1]);
}

// The note with its 21 sections replaced by `body`: the frontmatter, everything above the first `##`
// and any `##` section that is not one of the 21 (kept after Advancement, in order) stay as they are.
function rewriteTableLog(fileText, body) {
  if (!isTableLog(fileText)) {
    const e = new Error('not a Table Log note (type: session-table-log): not written');
    e.code = 'NOT_A_TABLE_LOG';
    throw e;
  }
  const crlf = /\r\n/.test(fileText);
  const { head, sections } = split(fileText);
  const own = sections.filter((s) => !TITLES.has(low(s.title)) && !OLD_TITLES.has(low(s.title)));
  let out = `${head.replace(/\s+$/, '')}\n\n${lf(body).trim()}\n`;
  if (own.length) out += `\n${render(own)}`;
  return crlf ? out.replace(/\n/g, '\r\n') : out;
}

// The file's 21-section body, normalised: LF, trimmed, in file order. What a hash is taken over. An old heading is
// still part of the body, as written, so a log written before the rename hashes as the server last wrote it.
function recordBodyOf(fileText) {
  return render(split(fileText).sections.filter((s) => TITLES.has(low(s.title)) || OLD_TITLES.has(low(s.title)))).trim();
}

const bodyHash = (body) => crypto.createHash('sha1').update(lf(body).trim()).digest('hex');

// No section holds a bullet, a table data row or any other text. A header-only table counts as empty.
function isEmptySkeleton(body) {
  const { sections } = split(`## x\n${lf(body)}`.replace(/^## x\n(?=## )/, ''));
  const sepRow = (l) => /^\|?[\s:|-]*-[\s:|-]*\|?$/.test(l) && /\|/.test(l);
  return sections.every((s) => {
    const lines = s.text.split('\n').map((l) => l.trim()).filter(Boolean);
    return lines.every((l, i) => sepRow(l) || (/^\|/.test(l) && lines[i + 1] !== undefined && sepRow(lines[i + 1])));
  });
}

// Whether a body gives a session note a reason to be filed: anything but the "On the players' screen" lines of Last scene up,
// which the log writes for what was up when something else happened (a placement, a mark), never as the first thing.
const SCREEN_LINE = /^[ \t]*[-*][ \t]+On the players' screen:.*$/gm;
const worthFiling = (body) => !isEmptySkeleton(lf(body).replace(SCREEN_LINE, ''));

// True when the file's body is not what the server last wrote and holds something: copy it aside first.
function needsBackup(fileText, recordHash) {
  const b = recordBodyOf(fileText);
  if (isEmptySkeleton(b)) return false;
  return bodyHash(b) !== recordHash;
}

module.exports = {
  handedEverNext, TABLE_LOG_SECTIONS, OLD_HEADINGS, SIDES_SET, PLACES_WENT, THREADS_IN_PLAY, THREAD_MOVES, NEW_PLACE, tableLogBody, rewriteTableLog, recordBodyOf, bodyHash, isEmptySkeleton, worthFiling, needsBackup, linkFor, timeOf: localTime };
