// The Stage's details pane (the Stage plan, Task 11), a part of stage-main.js. It draws #detail for the scene chosen in
// the Scenes list (`StagePage.selected()`), and reads the scene through `window.StageScenes` (stage-scenes.js).
//
// From the top (One run sheet 5.2, the rework's C1): the header (#dHead: the name with ✎, On their screen / Not shown
// yet, ▶ / ■, ⤢ Show the place alone (its picture over everything, stage-overlay.js), ⚔ Fight here, ⋯ with Delete on a scene made at the table, Read the whole scene →;
// no Save: saving is the apprentice's job); Who's here (#dWho: the crew, every PC and companion here (green), at another
// scene (amber) or on no scene (red, dashed), a click moves, All here / None; then the people and things, one row per
// kind with its label in a left column, people show or hide with a click and stay in the scene, a thing opens on the
// right (the Reference Panel) to read or look at, a person's known-as name and a foe's prep note read-only, Unmask on a
// disguised person, anything leaves with × (a corner badge on hover); + Add anyone or anything… at the foot, a floating
// list: tonight's cast and PCs at once, the vault's hits after, then "+ <typed>", someone new); Points to land
// (#dPoints); the picture behind (#dBehind: the scene's own pictures first, "Find another picture…" over the whole
// vault, the current one outlined, Back to the place); Maps (#dMaps, stage-maps.js); Threads here (#dThreads); the prep text, all open (#dPrep: the
// place's own, then the beat's When, Who, If they…, ...); Treasure (#dTreasure, read-only); GM notes (#dGm, a closed
// fold); Notes (n) (#dNotes, a closed fold of tonight's notes under this scene, each with ✕, two clicks). The players'
// preview is not here: the Stage panel above draws the scene as it will go up.
//
// Safety: a note or picture the search marks Keeper, a withheld note, and a picture nobody has vouched for yet are never
// offered as Show or as a picture behind. A Keeper person added from the add box goes in hidden.
//
// Every edit is an action (stage-state.js); a prep scene's package is seeded into the table state before its first one.
(function () {
  'use strict';
  const P = window.StagePage;
  const esc = P.esc;
  const $ = (s) => document.querySelector(s);
  const KINDS = ['People', 'Creatures', 'Items', 'Organisations', 'Places', 'Maps', 'Pictures', 'Documents and handouts', 'Events', 'Other'];
  // as search.js files a note by its type
  const KIND_OF_TYPE = {
    npc: 'People', pc: 'People', person: 'People',
    creature: 'Creatures', monster: 'Creatures',
    item: 'Items', prop: 'Items',
    faction: 'Organisations', organisation: 'Organisations', organization: 'Organisations',
    location: 'Places', place: 'Places',
    document: 'Documents and handouts', handout: 'Documents and handouts', reference: 'Documents and handouts',
    event: 'Events',
  };
  const PIC = /\.(jpe?g|png|webp|gif|svg|avif)$/i;
  const COUNT_CAP = 20; // the most of one note a fight from a scene brings (stage-state.js sceneCount caps it too)
  const UI = { key: null, renaming: false, backQ: '', backHits: null, addQ: '', addHits: null, known: {}, names: {}, asked: new Set(), ok: {}, timers: {},
    folds: {}, unmaskAsk: null, more: false, arm: null };
  const ARM_MS = 4000; // a two-click ✕ or Delete waits this long for its second click

  const M = () => P.model() || {};
  const S = () => P.state() || {};
  const SC = () => window.StageScenes;
  const stem = (p) => String(p || '').split('/').pop().replace(/\.md$/i, '');
  const encodePath = (p) => String(p).split('/').map(encodeURIComponent).join('/');
  const picUrl = (p) => `/vault/${encodePath(p)}`;
  const html = (h, plain) => h || (plain ? esc(plain) : '');
  const uniq = (xs) => [...new Set(xs.filter(Boolean))];
  // the system's word for the one behind the screen (K1): Keeper in Call of Cthulhu, GM in every other system
  const gmWord = () => (M().rules && M().rules.family === 'coc' ? 'Keeper' : 'GM');

  // ------------------------------------------------------------------ what the page knows of a note or picture
  // { name, kind, portrait, keeper, sure }: `sure` is false until something vouched for it (the model or the search), and
  // a note not yet sure is looked up once; until then it is never offered as Show or a picture behind.
  function info(p) {
    const i = infoRaw(p);
    // a name that is only the file's stem reads as words, as StagePage.nameOf reads it: never `Charles_Ashworth`
    return i.name === stem(p) ? { ...i, name: i.name.replace(/_/g, ' ') } : i;
  }
  function infoRaw(p) {
    const m = M();
    if (String(p).startsWith('new:')) return { name: p.slice(4), kind: 'People', portrait: null, keeper: false, sure: true };
    const pc = (m.pcs || []).find((x) => x.note === p) || (m.companions || []).find((x) => x.note === p);
    if (pc) return { name: pc.name, kind: 'People', portrait: pc.portrait || null, keeper: false, sure: true };
    const hit = UI.known[p];
    if (hit) return { name: hit.name || stem(p), kind: hit.kind || 'Other', portrait: hit.portrait || null, keeper: hit.keeper === true, sure: true };
    const c = (m.cast || []).find((x) => x.note === p);
    if (c) return { name: c.name, kind: KIND_OF_TYPE[String(c.type).toLowerCase()] || 'People', portrait: c.portrait || null, keeper: c.withheld === true || String(c.type).toLowerCase() === 'reference', sure: true };
    // a note that is not a person shows only when the model lists it as the players' (or the search vouched, above): a
    // withheld note, a Keeper reference and the Keeper half of a map pair never do
    const map = (m.mapNotes || {})[p];
    const place = Boolean((m.placeKeys || {})[p]);
    // a place the Plan never touched (a scene made at the table there) has its entry only in placeNotes, its picture
    // with it: the players' view finds it there too (players.js backdrop), so the GM's picture behind matches (fix wave FV, D2)
    const doc = map || (m.docNotes || {})[p] || (m.notes || {})[p] || (place ? (m.placeNotes || {})[p] : null);
    if (doc || place) {
      const d = doc || {};
      const kind = place ? 'Places' : map || String(d.docType).toLowerCase() === 'map' ? 'Maps' : (KIND_OF_TYPE[String(d.type || '').toLowerCase()] || 'Other');
      const listed = place || [].concat(m.showableDocs || [], m.showableMaps || [], m.showablePics || []).includes(p);
      const keeper = d.withheld === true || String(d.type || '').toLowerCase() === 'reference' || !listed;
      if (keeper && !listed) lookup(p);
      return { name: d.title || d.name || stem(p), kind, portrait: d.portrait || null, keeper, sure: !keeper || d.withheld === true || String(d.type || '').toLowerCase() === 'reference' };
    }
    lookup(p);
    return PIC.test(p)
      ? { name: window.RunSheetPageCommon.pictureWords(p), kind: 'Pictures', portrait: p, keeper: true, sure: false }
      : { name: UI.names[p] || stem(p).replace(/_/g, ' '), kind: 'Other', portrait: null, keeper: true, sure: false };
  }
  // Ask the search once for a note the model does not know (one added from the add box before a reload).
  function lookup(p) {
    if (UI.asked.has(p)) return;
    UI.asked.add(p);
    P.getJson(`/api/search?q=${encodeURIComponent(stem(p).replace(/_/g, ' '))}`).then((r) => {
      const hit = ((r && r.hits) || []).find((h) => h.path === p);
      if (hit) { UI.known[p] = hit; P.render(); return; }
      // not found by its file's words: its own name from the note itself (cold drive D8: a chip read the file's name where
      // Find showed "Ashworth's Chandernagore Chit"), for the chip's words only; it stays unsure, never offered
      P.getJson(`/api/note?path=${encodeURIComponent(p)}`).then((n) => { if (n && typeof n.name === 'string' && n.name) { UI.names[p] = n.name; P.render(); } }).catch(() => {});
    }).catch(() => { /* stays unsure: never offered to the players */ });
  }
  const keep = (hits) => { for (const h of hits || []) UI.known[h.path] = h; };
  const showable = (p) => { const i = info(p); return i.sure && !i.keeper; };
  const pictureOf = (p) => { const i = info(p); return i.portrait; };
  // Whether the players' view would put this up (/api/showable: its own decision), asked once per path until the model
  // changes. Unanswered counts as no: nothing is offered or outlined that the players may not see.
  function okToShow(p) {
    if (!p) return false;
    if (p in UI.ok) return UI.ok[p] === true;
    UI.ok[p] = null;
    // a check that fails is said once ('failed': not offered, not "Looking…"), never asked again in a loop; the next search,
    // or the next scene opened, asks afresh
    // an answer counts only for the model it was asked about: one landing after a model refresh (UI.ok replaced) is dropped
    const asked = UI.ok;
    fetch(`/api/showable?path=${encodeURIComponent(p)}`, { signal: AbortSignal.timeout(10000) }).then((r) => r.json()).then((j) => { if (UI.ok !== asked) return; UI.ok[p] = !!(j && j.ok); P.render(); })
      .catch(() => { if (UI.ok !== asked) return; UI.ok[p] = 'failed'; P.render(); });
    return false;
  }
  // a person is never a backdrop, whatever /api/showable says of them as a person
  const pickable = (p) => showable(p) && info(p).kind !== 'People' && !!pictureOf(p) && okToShow(p);
  // a paper the players may be shown that has no picture (cold drive D8, a text handout): it goes up behind the scene as
  // its name (players.js panelBackdrop), from its chip
  const paperUp = (p) => showable(p) && !pictureOf(p) && (M().showableDocs || []).includes(p) && okToShow(p);

  // ------------------------------------------------------------------ the scene as the table has it
  function view(key) {
    const m = SC().model(key);
    const c = SC().scene(key);
    const people = c ? c.people.slice() : uniq(((m && m.people) || []).map((x) => x.note));
    return {
      key, m, c, people,
      counts: c ? { ...(c.counts || {}) } : Object.fromEntries(((m && m.people) || []).filter((x) => x.note && x.count > 1).map((x) => [x.note, x.count])),
      hidden: c ? c.hidden.slice() : uniq((m && m.hidden) || []),
      things: c ? c.things.slice() : uniq([].concat((m && m.things) || [], (m && m.maps) || [], (m && m.handouts) || [])),
      backdrop: c ? c.backdrop || null : (m && m.backdrop) || null,
      planned: c ? c.pcs.slice() : [],
      place: SC().place(key),
      up: SC().isUp(key),
      // on the players' screen now (another scene's place alone hides it for that moment)
      onScreen: typeof SC().onScreen === 'function' ? SC().onScreen(key) : SC().isUp(key),
      name: SC().name(key),
      alone: !!(c && c.alone),
      // a scene not yet in the state reads its note's mark (`no_picture`, #1041): the first look is as the GM left it
      pictureOff: c ? !!c.pictureOff : !!(m && m.pictureOff),
    };
  }
  function shownNow(v, note) {
    if (v.up) { const p = (S().panels || {})[v.key]; return !!(p && Array.isArray(p.people) && p.people.includes(note)); }
    return !v.hidden.includes(note);
  }
  // Every scene edit goes through one door: StageScenes.act seeds a prep scene from the model first, then dispatches.
  const send = (a) => SC().act({ made: SC().made(a.key), ...a });

  // ------------------------------------------------------------------ the crew
  const crewList = () => (M().pcs || []).map((p) => ({ note: p.note, name: p.name, portrait: p.portrait, comp: false }))
    .concat((M().companions || []).map((p) => ({ note: p.note, name: p.name, portrait: p.portrait, comp: true })));
  // The scene key a note stands at: a hub's spot, else the beat.
  const standsAt = (note) => window.StagePoints.standsAt(M(), S(), note);
  // a scene key's beat and place, and whether it is the Plan's: stage-state.js's one copy
  const placeOfKey = (key) => window.RunSheetStage.placeOfKey(key);
  const isPlanKey = (key) => window.RunSheetStage.isPlanKey(key);
  function moveHere(v, who) {
    if (!isPlanKey(v.key) && !(S().improvised || []).some((i) => i.key === v.key)) {
      P.dispatch({ type: 'improvise', key: v.key, title: v.name, ...(v.place ? { place: v.place } : {}), quiet: true });
    }
    P.dispatch({ type: 'move', pc: who.note, to: { ...placeOfKey(v.key), title: v.name }, companion: who.comp });
  }
  // A PC ticked into the running fight (paused, the details show) is never moved by the crew row: the players' turn order
  // would go with their panel (one run sheet spec 5.4, Group 1 #3). A companion is never a fight's PC row.
  // The check and its notice are the crew box's (stage-crew.js), one copy for both.
  const inFight = (note) => window.StageCrew.inFight(note);
  const refuseInFight = (list) => window.StageCrew.refuse(list);
  function crewOn(v, who, on) {
    if (v.up) {
      if (!who.comp && inFight(who.note)) { refuseInFight([who]); return; }
      const here = standsAt(who.note) === v.key;
      if (on && !here) moveHere(v, who);
      else if (!on && here) P.dispatch({ type: 'move', pc: who.note, to: 'off', companion: who.comp });
      return;
    }
    if (on === v.planned.includes(who.note)) return;
    // a PC is planned for one scene at a time: planning them here takes them off the other's plan
    if (on) { const was = plannedAt(who.note); if (was && was !== v.key) send({ type: 'scenePc', key: was, pc: who.note, on: false }); }
    send({ type: 'scenePc', key: v.key, pc: who.note, on });
  }
  // the scene not up a note is planned for, if any: the one rule the fight reads too (stage-points.js)
  const plannedAt = (note) => window.StagePoints.plannedAt(S(), note);
  // All here / None on a scene up: one move for the whole crew, companions said, as the run sheet does
  function crewAll(v, on) {
    if (!v.up) { for (const p of crewList()) crewOn(view(v.key), p, on); return; }
    const all = crewList().filter((p) => (on ? standsAt(p.note) !== v.key : standsAt(p.note) === v.key));
    const held = all.filter((p) => !p.comp && inFight(p.note));
    if (held.length) refuseInFight(held);
    const list = all.filter((p) => !held.includes(p));
    if (!list.length) return;
    const comps = list.filter((p) => p.comp).map((p) => p.note);
    if (!on) { P.dispatch({ type: 'moveAll', pcs: list.map((p) => p.note), companions: comps, to: 'off' }); return; }
    if (!isPlanKey(v.key) && !(S().improvised || []).some((i) => i.key === v.key)) {
      P.dispatch({ type: 'improvise', key: v.key, title: v.name, ...(v.place ? { place: v.place } : {}), quiet: true });
    }
    P.dispatch({ type: 'moveAll', pcs: list.map((p) => p.note), companions: comps, to: { ...placeOfKey(v.key), title: v.name } });
  }
  const isHere = (v, note) => window.StagePoints.isHere(M(), S(), v, note);
  function onNoScene() {
    const planned = new Set(Object.values(S().scenes || {}).flatMap((c) => (c && Array.isArray(c.pcs) ? c.pcs : [])));
    return crewList().filter((p) => !standsAt(p.note) && !planned.has(p.note));
  }

  // ------------------------------------------------------------------ drawing
  function header(v) {
    const nm = UI.renaming
      ? `<input class="rename" id="dRename" value="${esc(v.name)}" aria-label="The scene's name" autocomplete="off">`
      : `<h2>${esc(v.name)}</h2><button type="button" class="pen" id="dPen" title="Rename this scene" aria-label="Rename this scene">✎</button>`;
    const go = v.up
      ? `<button type="button" class="pill on" id="dDown" title="Take it off the players' screen (it keeps everything)">■ Take it off their screen</button>`
      : `<button type="button" class="pill primary" id="dUp" title="Put it up for the players now">▶ Put it up for the players</button>`;
    const here = v.pictureOff ? null : v.backdrop || v.place || null;
    // ⤢ Show the place alone: the place's picture over everything (stage-overlay.js paints it and takes the click, as the
    // prototype did); ↩ only for a panel left bare by an older build's place-alone
    const herePic = here && pickable(here) ? pictureOf(here) : null;
    const alone = v.alone ? '<button type="button" class="pill" id="dAlone" aria-pressed="true" title="Show the people on the players\' screen again">↩ Show the people again</button>'
      : !herePic ? '' : `<button type="button" class="pill" id="dAlone" data-ovpic="${esc(herePic)}"${/\.md$/i.test(here) ? ` data-ovnote="${esc(here)}"` : ''} title="Just the picture, over everything, till you take it down">⤢ Show the place alone</button>`;
    // a system with no fight rows (rules.fights false, as gm-fight.js's allowed() reads it) has no Fight at all
    const fight = !(M().rules && M().rules.fights) ? '' : `<button type="button" class="pill" id="dFight" ${S().fight ? 'disabled' : ''} title="${S().fight ? 'A fight is running' : 'Start a fight with the PCs here and the people shown: the beat\'s planned foes are offered, not added'}">\u2694 Fight here</button>`;
    // ⋯ holds Delete, on a scene made at the table, once StageScenes.remove is there (One run sheet, Task 7)
    const canDelete = SC().made(v.key) === 'table' && typeof SC().remove === 'function';
    const del = UI.arm === `del:${v.key}`;
    const more = !canDelete ? '' : `<button type="button" class="pill sm" id="dMore" aria-expanded="${UI.more}" title="More for this scene" aria-label="More for this scene">⋯</button>${UI.more ? `<button type="button" class="pill sm${del ? ' arm' : ''}" id="dDelete" title="${del ? 'Click again to delete this scene' : 'Delete this scene made at the table (two clicks)'}">${del ? 'Delete? Click again' : 'Delete'}</button>` : ''}${UI.delSay && UI.delSay.key === v.key ? `<span class="dsay" id="dDeleteSay" role="status">${esc(UI.delSay.say)}</span>${UI.delSay.confirm ? '<button type="button" class="pill sm arm" id="dDeleteAnyway" title="Delete this scene all the same">Delete anyway</button>' : ''}` : ''}`;
    const read = window.StageRead && window.StageRead.has && window.StageRead.has(v.key)
      ? '<button type="button" class="pill sm" id="dReadAll" title="Read this scene\'s own section in Read; Table brings you back here">Read the whole scene →</button>' : '';
    return `<div class="dhead" id="dHead">${nm}<span class="state ${v.onScreen ? 'live' : 'draft'}">${v.onScreen ? 'On their screen' : v.up ? 'Not on their screen now: a place is shown alone' : 'Not shown yet'}</span>${go}${alone}${fight}${more}${read}</div>`;
  }
  function thumb(p, current) {
    const i = info(p);
    return `<button type="button" class="bth${p === current ? ' on' : ''}" data-back="${esc(p)}" aria-pressed="${p === current}" title="${p === current ? 'Behind the scene now' : `Put ${esc(i.name)} behind the scene`}"><img src="${esc(picUrl(i.portrait))}" alt=""><span>${esc(PIC.test(i.name) ? window.RunSheetPageCommon.pictureWords(i.name) : i.name.replace(/[-_]/g, ' '))}</span></button>`;
  }
  function behindRow(v, current) {
    const own = uniq([v.place].concat(v.things, v.backdrop ? [v.backdrop] : [])).filter(pickable);
    // the search box first, so it stays put as pictures come and go (the GM, 2026-12-06); what it finds right under it
    let h = `<div class="backrow" id="dBehind"><span class="lab">Picture behind</span><input id="backQ" class="q" placeholder="Find another picture…" value="${esc(UI.backQ)}" autocomplete="off" aria-label="Find another picture">`;
    if (UI.backQ.trim() && UI.backHits) {
      // a picture its note already offers (the note's portrait, here or among the hits) is not offered again as a bare file;
      // only a note that can be picked counts: a person's note cannot go behind the scene, so its portrait file stays offered
      const offered = UI.backHits.filter((x) => !x.keeper && x.portrait && !own.includes(x.path) && okToShow(x.path));
      const viaNote = new Set(offered.filter((x) => pickable(x.path)).concat(own.map((p) => ({ path: p, portrait: pictureOf(p) })))
        .filter((x) => x.portrait && x.portrait !== x.path).map((x) => x.portrait));
      const found = offered.filter((x) => !(x.path === x.portrait && viaNote.has(x.path))).map((x) => x.path);
      // a hit whose /api/showable answer is still on its way is not "nothing found" (it is drawn once the answer lands)
      const hitsOf = (v) => UI.backHits.some((x) => !x.keeper && x.portrait && UI.ok[x.path] === v);
      const none = hitsOf(null) ? 'Looking…' : hitsOf('failed') ? 'Could not check the pictures found: search again.' : 'No picture by that name.';
      h += `<div class="bths found" id="dFound">${found.map((p) => thumb(p, current)).join('') || `<span class="none">${none}</span>`}</div>`;
    }
    h += `<div class="bths" id="dOwn">${own.map((p) => thumb(p, current)).join('') || '<span class="none">No pictures of its own.</span>'}`;
    const placePic = v.place && pickable(v.place);
    if (placePic) {
      if (v.backdrop || v.pictureOff) h += `<button type="button" class="pill sm" id="dBackPlace">Back to the place</button>`;
      if (!v.pictureOff) h += `<button type="button" class="pill sm" id="dNoPic" title="No picture behind the scene (it keeps its place)">No picture</button>`;
    } else if (v.backdrop) h += `<button type="button" class="pill sm" id="dBackPlace">No picture</button>`;
    h += '</div>';
    return `${h}</div>`;
  }
  function crewRow(v) {
    const crew = crewList();
    if (!crew.length) return '';
    const btn = (p) => {
      const here = isHere(v, p.note);
      // standing at a scene up, else planned for one not up yet
      const at = standsAt(p.note) || plannedAt(p.note);
      const st = here ? 'on' : at ? 'else' : 'loose';
      const tip = here ? 'Here. Click to take them out of this scene' : at ? `At ${SC().name(at)}. Click to move them here` : 'On no scene. Click to put them here';
      return `<button type="button" class="cr ${st}" data-crew="${esc(p.note)}" aria-pressed="${here}" title="${esc(tip)}">${p.portrait ? `<img src="${esc(picUrl(p.portrait))}" alt="">` : ''}<span>${esc(window.RunSheetFightMath.shortName(p.name))}${p.comp ? '<i> (companion)</i>' : ''}<small>${here ? 'here' : at ? `at ${esc(SC().name(at))}` : 'no scene'}</small></span></button>`;
    };
    const loose = onNoScene();
    return `<div class="crewrow" id="dCrew"><span class="lab">PCs</span>${crew.map(btn).join('')}<span class="sp"></span><button type="button" class="pill sm" id="dAll">All here</button><button type="button" class="pill sm" id="dNone">None</button></div>`
      + `<p class="placed ${loose.length ? 'miss' : 'ok'}" id="dLoose">${loose.length ? `On no scene: <b>${loose.map((p) => esc(window.RunSheetFightMath.shortName(p.name))).join(', ')}</b>` : 'Every PC is on a scene.'}</p>`;
  }
  // A PC note: tonight's party, or any note the model or the search calls a PC (an absent player's, one not on the roster)
  const lc = (t) => String(t || '').toLowerCase();
  const isPcNote = (n) => (M().pcs || []).some((x) => x.note === n) || (M().cast || []).some((c) => c.note === n && lc(c.type) === 'pc')
    || lc(((M().notes || {})[n] || {}).type) === 'pc' || lc((UI.known[n] || {}).type) === 'pc';
  function inScene(v) {
    const groups = {};
    const put = (n, chip) => { const k = info(n).kind; (groups[k] = groups[k] || []).push(chip); };
    for (const n of v.people) {
      const i = info(n);
      const on = shownNow(v, n);
      const pic = showable(n) ? i.portrait : null;
      // a companion reaches the players only by being placed (#982), with the party: never by a Show here, so its chip says
      // where it stands and points at the PCs row, never "shown" (cold drive D5: Lucan read "shown" and never went up)
      // A party PC listed among a scene's people (a Plan's NPCs line, a scene note's entities) is the same: it stands by
      // being placed, never as one of the people (players.js draws it only as its PC tile)
      // any PC (#LAN: players.js leaves every PC out of a scene's people, tonight's party or not): never a person to show
      const pcHere = isPcNote(n);
      const comp = pcHere || (M().companions || []).some((x) => x.note === n);
      // a PC outside tonight's party has no chip in the PCs row: the players' screen leaves them out altogether
      const away = pcHere && !(M().pcs || []).some((x) => x.note === n);
      const compHere = comp && !away && isHere(v, n);
      const toggle = comp
        ? `<span class="cr ${compHere ? 'on' : 'hid'} comp" title="${compHere ? 'Here with the party: the players see them' : away ? 'A PC not in tonight\'s party: never on the players\' screen' : `${pcHere ? 'A PC' : 'A companion'} goes up with the party: put them here in the PCs row above`}">${pic ? `<img src="${esc(picUrl(pic))}" alt="">` : ''}<span>${esc(i.name)}<small>${compHere ? 'here, with the party' : away ? 'PC, not tonight' : 'not placed'}</small></span></span>`
        : i.keeper
        ? `<span class="cr hid keeper" title="${i.sure ? `From a ${gmWord()} note: never shown to the players` : 'Checking whether the players may see this…'}"><span>${esc(i.name)}<small>${i.sure ? `${gmWord()} · hidden` : 'hidden'}</small></span></span>`
        : `<button type="button" class="cr ${on ? 'on' : 'hid'}" data-showp="${esc(n)}" aria-pressed="${on}" title="${on ? 'Shown: click to hide from the players (stays in the scene)' : 'Hidden: click to show to the players'}">${pic ? `<img src="${esc(picUrl(pic))}" alt="">` : ''}<span>${esc(i.name)}<small>${on ? 'shown' : 'hidden'}</small></span></button>`;
      // how many of this note a fight started here brings in (decision 9; the GM: "what are all those x1"): a PC or a
      // companion is always one, so none; at one a quiet +; above one - xN + (cap 20), - at 2 back to the quiet +
      const cnt = Math.max(1, Math.min(COUNT_CAP, v.counts[n] || 1));
      const party = isPcNote(n) || (M().companions || []).some((x) => x.note === n);
      const times = i.keeper || party ? '' : cnt > 1
        ? `<span class="npc2"><button type="button" class="npx" data-cntd="${esc(n)}" title="One fewer in a fight started here" aria-label="${esc(`${i.name}: one fewer`)}">\u2212</button><b title="A fight started here brings in ${cnt}" aria-label="${esc(`${i.name}: ${cnt} in a fight`)}">\u00d7${cnt}</b><button type="button" class="npx" data-cnt="${esc(n)}"${cnt >= COUNT_CAP ? ' disabled' : ''} title="${cnt >= COUNT_CAP ? `${COUNT_CAP} at most` : 'One more in a fight started here'}" aria-label="${esc(`${i.name}: one more`)}">+</button></span>`
        : `<button type="button" class="npx npn quiet" data-cnt="${esc(n)}" title="More than one of these? A fight started here brings in this many" aria-label="${esc(`${i.name}: more than one in a fight`)}">+</button>`;
      const own = modelPerson(v, n);
      const aka = own && own.knownAs ? `<i class="aka" title="What the Plan calls them here">known as ${esc(own.knownAs)}</i>` : '';
      const pnote = own && own.prepNote ? `<span class="pnote" title="From prep">${esc(own.prepNote)}</span>` : '';
      put(n, `<span class="np${pnote ? ' wide' : ''}" data-in="${esc(n)}">${toggle}${aka}${times}${unmaskBtn(v, n)}<button type="button" class="npx x" data-rm="${esc(n)}" title="Out of this scene altogether" aria-label="Take ${esc(i.name)} out of the scene">×</button>${pnote}</span>`);
    }
    for (const n of v.things) {
      const i = info(n);
      const pic = showable(n) ? i.portrait : null;
      const behind = v.backdrop === n && !v.pictureOff;
      const paper = paperUp(n)
        ? `<button type="button" class="npx paper${behind ? ' on' : ''}" data-back="${esc(n)}" aria-pressed="${behind}" title="${behind ? 'Behind the scene now, as its name: click to take it off' : 'Put it up behind the scene: the players see its name (it has no picture)'}">${behind ? 'Up' : 'Show'}</button>` : '';
      // a thing is a button (L6): a click opens it on the right, in the Reference Panel, to read or look at
      put(n, `<span class="np thing" data-in="${esc(n)}"><button type="button" class="cr th" data-peek="${esc(n)}" title="Read or look at it, on the right">${pic ? `<img src="${esc(picUrl(pic))}" alt="">` : '<span class="doc" aria-hidden="true">📄</span>'}<span>${esc(i.name.replace(/_/g, ' '))}${i.keeper && i.sure ? `<small>${gmWord()}</small>` : ''}</span></button>${paper}<button type="button" class="npx x" data-rm="${esc(n)}" title="Out of this scene" aria-label="Take ${esc(i.name)} out of the scene">×</button></span>`);
    }
    const results = addResults(v, new Set(v.people.concat(v.things)));
    const kinds = KINDS.filter((k) => groups[k]);
    // + Add sits first, so it stays put as the scene fills up (the GM, 2026-12-06)
    return `<div class="inscene" id="dIn"><div class="ishead"><span class="addnpc"><input id="addQ" class="q" placeholder="+ Add anyone or anything…" value="${esc(UI.addQ)}" autocomplete="off" aria-label="Add anyone or anything to this scene">${results}</span></div>`
      + `${kinds.map((k) => `<div class="kgrp" data-kind="${esc(k)}"><span class="kl">${esc(k)}</span><div class="kchips">${groups[k].join('')}</div></div>`).join('') || '<p class="none">Nobody else here yet.</p>'}</div>`;
  }
  // + Add's rows (L3, L4, the prototype's): tonight's cast and the PCs at once (the local castSearch), then the vault's
  // hits as the search answers, 14 at most; then "+ <typed>", someone made up at the table (`new:Name`, as Find adds one)
  const ADD_MAX = 14;
  function addPaths() {
    const q = UI.addQ.trim();
    if (!q) return [];
    const RS = window.RunSheetState;
    const all = (M().cast || []).filter((c) => c.type !== 'pc' && c.note).concat((M().pcs || []).map((p) => ({ note: p.note, name: p.name })));
    const mine = RS && RS.castSearch ? RS.castSearch(all, q, 6).map((c) => c.note) : [];
    const vault = (UI.addHits || []).map((h) => h.path).filter((p) => p && !mine.includes(p));
    return uniq(mine.concat(vault)).slice(0, ADD_MAX);
  }
  function addResults(v, inIt) {
    const q = UI.addQ.trim();
    if (!q) return '';
    const row = (p) => {
      const i = info(p);
      const has = inIt.has(p);
      const pic = i.portrait ? `<img src="${esc(picUrl(i.portrait))}" alt="">` : '<span class="ph"></span>';
      const kind = `${i.keeper && i.sure ? `${gmWord()} · ` : ''}${i.kind}`;
      return has
        ? `<button type="button" class="ar in" data-unadd="${esc(p)}" title="Already in ${esc(v.name)}: click to take it out" aria-label="Remove ${esc(i.name)} from the scene">${pic}<span class="an">${esc(i.name.replace(/_/g, ' '))}<small>${esc(kind)}</small></span><b>−</b></button>`
        : `<button type="button" class="ar" data-add="${esc(p)}" title="Add it to ${esc(v.name)}" aria-label="Add ${esc(i.name)} to the scene">${pic}<span class="an">${esc(i.name.replace(/_/g, ' '))}<small>${esc(kind)}</small></span><b>+</b></button>`;
    };
    const np = `new:${q}`;
    const fresh = inIt.has(np)
      ? `<button type="button" class="ar new in" data-unadd="${esc(np)}" title="Take them out of ${esc(v.name)}" aria-label="Remove ${esc(q)} from the scene"><span class="an">${esc(q)}<small>someone new, in this scene</small></span><b>−</b></button>`
      : `<button type="button" class="ar new" data-addnew="${esc(q)}" title="Someone made up at the table: in the scene by name; wrap-up can make the note" aria-label="Add ${esc(q)}, someone new, to the scene"><span class="an">+ ${esc(q)}<small>someone new, with no note yet</small></span></button>`;
    return `<div class="addres" id="dAddRes">${addPaths().map(row).join('')}${fresh}</div>`;
  }
  // Who's here (2.8): the crew row and In this scene, merged: PCs first, then people and things, + Add at the foot
  const whosHere = (v) => `<div class="who" id="dWho"><p class="lab">Who's here</p>${crewRow(v)}${inScene(v)}</div>`;
  // The model's entry for a person in this scene (its known-as name and prep note), when the scene has one
  const modelPerson = (v, n) => ((v.m && v.m.people) || []).find((x) => x.note === n) || null;
  // Unmask (5.4, 2.6): only on a person whose note has a true name; the first click asks in place, ✓ sends the run
  // sheet's `unmask`; unmasked (tonight or carried from an earlier session), "Unmasked · undo" masks them again
  const unmaskOf = (n) => { const x = (M().notes || {})[n]; return x && x.unmask && x.unmask.name ? x.unmask : null; };
  const unmaskedNow = (n) => { const d = P.derived ? P.derived() : null; return Boolean(d && (d.unmaskedNow || []).some((u) => u.note === n)); };
  function unmaskBtn(v, n) {
    const um = unmaskOf(n);
    if (!um) return '';
    if (unmaskedNow(n)) return `<button type="button" class="npx um on" data-unmask="${esc(n)}" title="Mask them again: the players see the name they knew">Unmasked · undo</button>`;
    if (UI.unmaskAsk === n) {
      return `<span class="umask ask">Unmask as <b>${esc(um.name)}</b>? <button type="button" class="npx" data-unmask-yes="${esc(n)}" title="Yes: the players' screen shows the true name" aria-label="Yes, unmask as ${esc(um.name)}">✓</button> / <button type="button" class="npx" data-unmask-no="${esc(n)}" title="No" aria-label="No, keep the mask">✕</button></span>`;
    }
    return `<button type="button" class="npx um" data-unmask="${esc(n)}" title="Unmask: the players' screen shows their true name and face (asks first)">Unmask</button>`;
  }
  function unmask(v, n, on) {
    const um = unmaskOf(n);
    if (!um) return;
    P.dispatch({ type: 'unmask', note: n, on, name: um.name, was: info(n).name, beat: placeOfKey(v.key).beat, title: v.name });
  }
  function beatBody(b) {
    const part = (t, x) => (x ? `<p class="lab">${t}</p>${x}` : '');
    const nm = (w) => (w.note ? P.nameOf(w.note) : String(w.name || '').replace(/_/g, ' '));
    const who = (b.who || []).map((w) => `<li><b>${esc(nm(w))}</b>${w.count > 1 ? ` ×${w.count}` : ''}${w.dead ? ' (dead)' : ''}${w.wantsHtml || w.wants ? `: ${html(w.wantsHtml, w.wants)}` : ''}${w.playAsHtml || w.playAs ? `<br><i>Play as:</i> ${html(w.playAsHtml, w.playAs)}` : ''}</li>`).join('');
    const ifs = (b.ifs || []).map((x) => `<li><b>${html(x.doHtml, x.do)}</b> → ${html(x.thenHtml, x.then)}</li>`).join('');
    const para = (h, t) => { const x = html(h, t); return x ? `<p>${x}</p>` : ''; };
    return part('When', para(b.triggerHtml, b.trigger)) + para(b.situationHtml, b.situation) + part('Starts with', para(b.startsItHtml, b.startsIt))
      + (b.readAloudHtml || b.readAloud ? `<blockquote>${html(b.readAloudHtml, b.readAloud)}</blockquote>` : '')
      + part('Who', who ? `<ul>${who}</ul>` : '') + part('If they…', ifs ? `<ul>${ifs}</ul>` : '')
      + part('Complications', para(b.complicationsHtml, b.complications))
      + part('Then', b.thenHtml || (b.then ? `<p>${esc(b.then)}</p>` : '')) + (b.extraHtml || '');
  }
  // Points to land (decision 3): right below the controls that build the scene and above every other content, each with the
  // run sheet's box, words and two small buttons (stage-points.js draws the block and sends the one `mark`): a hub place's
  // own first, then the beat's as "Anywhere here", then the touchpoint of each PC placed here.
  function pointsBlock(v) {
    const SP = window.StagePoints;
    return SP ? SP.blockHtml(v) : '';
  }
  // the beat behind a scene: the Plan's, or a carried-over scene's note read as one (the model's noteBeat)
  const beatOf = (v) => (v.m && v.m.beat ? (M().beats || []).find((x) => x.key === v.m.beat) || null : (v.m && v.m.noteBeat) || null);
  function prepText(v) {
    const b = beatOf(v);
    if (!b) return `<div class="prep" id="dPrep"><p class="none">${v.m ? 'No prep text for this scene.' : 'Made at the table: nothing prepped.'}</p></div>`;
    const sp = v.m.hub ? (b.spots || []).find((x) => x.key === v.key) : null;
    let h = '';
    if (sp && (sp.mdHtml || sp.md)) h += `<p class="lab">The place</p>${html(sp.mdHtml, sp.md)}`;
    if (b.title !== v.name || sp) h += `<p class="lab">${sp ? 'The beat' : 'From prep'}: ${esc(b.title)}</p>`;
    return `<div class="prep" id="dPrep">${h}${beatBody(b)}</div>`;
  }
  // Points to land: stage-points.js's block once it has one (One run sheet, Task 6), else this file's own
  const pointsHtml = (v) => (window.StagePoints && typeof window.StagePoints.blockHtml === 'function' ? window.StagePoints.blockHtml(v) : pointsBlock(v));
  // Threads here: stage-threads.js's (Task 8) once it is there; until then an empty mount
  const threadsHtml = (v) => (window.StageThreads && typeof window.StageThreads.hereHtml === 'function' ? window.StageThreads.hereHtml(v) : '<div class="dthreads" id="dThreads" hidden></div>');
  // Maps (maps, 1.14.0): stage-maps.js's group for the scene's place, none until it is there
  const mapsHtml = (v) => (window.StageMaps && typeof window.StageMaps.blockHtml === 'function' ? window.StageMaps.blockHtml(v) : '');
  // Treasure (2.2): a plain read-only list, the scene's own Treasure block, then each foe's hoard under its name
  function treasureBlock(v) {
    const own = (v.m && v.m.treasure) || [];
    const hoards = ((v.m && v.m.hoards) || []).filter((x) => (x.items || []).length);
    if (!own.length && !hoards.length) return '';
    const li = (t) => `<li>${html(t.textHtml, t.text)}</li>`;
    return `<div class="dtreasure" id="dTreasure"><p class="lab">Treasure</p>${own.length ? `<ul class="own">${own.map(li).join('')}</ul>` : ''}`
      + `${hoards.map((x) => `<p class="hoard" data-hoard="${esc(x.note || x.name)}">${esc(x.note ? P.nameOf(x.note) : x.name)}'s hoard</p><ul>${x.items.map(li).join('')}</ul>`).join('')}</div>`;
  }
  // A fold the GM opened stays open through redraws (until another scene is selected)
  const foldOpen = (id) => (UI.folds[id] ? ' open' : '');
  // GM notes (2.2): a closed fold, only where a scene note has them (its gm-only part)
  function gmNotesBlock(v) {
    const b = beatOf(v);
    const h = b ? html(b.gmNotesHtml, b.gmNotes) : '';
    if (!h || !String(b.gmNotes || '').trim()) return '';
    return `<details class="dfold" id="dGm"${foldOpen('dGm')}><summary>GM notes</summary><div class="dfbody">${h}</div></details>`;
  }
  // Tonight's notes under a scene: a hub place's carry the place, any other scene's carry its own key as the beat
  function jotsAt(key) {
    const at = placeOfKey(key);
    return (S().jots || []).filter((j) => (at.spot ? j.spot === at.spot : j.beat === at.beat && !j.spot));
  }
  // A list of notes, each with ✕ (two clicks: the first turns it into "Remove?" for a moment). Tonight's fold uses it too.
  function jotsHtml(list) {
    return `<ul class="jots">${list.map((j) => {
      const armed = UI.arm === `jot:${j.id}`;
      // a note under no scene that names one (a deleted scene's, re-filed: spec 3.6, notes name their scene) says it
      const where = !j.beat && typeof j.title === 'string' && j.title.trim() ? `${esc(j.title.trim())}: ` : '';
      return `<li><span class="jt">${where}${esc(j.text)}</span><button type="button" class="npx${armed ? ' arm' : ''}" data-unjot="${esc(j.id)}" title="${armed ? 'Click again to remove this note' : 'Remove this note (two clicks)'}" aria-label="${armed ? 'Remove? Click again' : 'Remove this note'}">${armed ? 'Remove?' : '✕'}</button></li>`;
    }).join('')}</ul>`;
  }
  // Notes (n) (3.7): a closed fold of this scene's notes from tonight
  function notesBlock(v) {
    const list = jotsAt(v.key);
    if (!list.length) return '';
    return `<details class="dfold" id="dNotes"${foldOpen('dNotes')}><summary>Notes (${list.length})</summary>${jotsHtml(list)}</details>`;
  }
  // The first click of a two-click button arms it for ARM_MS; anything else armed is disarmed
  function arm(id) {
    clearTimeout(UI.timers.arm);
    UI.arm = id;
    UI.timers.arm = setTimeout(() => { UI.arm = null; P.render(); }, ARM_MS);
    P.render();
  }
  function disarm() { clearTimeout(UI.timers.arm); UI.arm = null; }
  document.addEventListener('toggle', (e) => {
    const t = e.target;
    if (t && (t.id === 'dGm' || t.id === 'dNotes')) UI.folds[t.id] = t.open;
  }, true);
  // ✕ on a note, here or in Tonight's "Not under a scene"
  document.addEventListener('click', (e) => {
    const t = e.target.closest && e.target.closest('[data-unjot]');
    if (!t) return;
    const id = t.dataset.unjot;
    if (UI.arm !== `jot:${id}`) { arm(`jot:${id}`); return; }
    disarm();
    P.dispatch({ type: 'unjot', jot: id });
  });

  function draw() {
    const el = $('#detail');
    if (!el) return;
    const key = P.selected ? P.selected() : null;
    let h;
    if (!key || !SC()) h = `<p class="none">${esc(SC() && SC().noneWords ? SC().noneWords() : 'Click a scene on the left to open it here. ▶ beside it puts it up for the players.')}</p>`;
    else {
      const v = view(key);
      const current = v.pictureOff ? null : v.backdrop || v.place || null;
      // Who's here and Points to land straight under the header (C1); the Stage panel above is the players' preview
      h = header(v) + whosHere(v) + pointsHtml(v) + behindRow(v, current) + mapsHtml(v) + threadsHtml(v) + prepText(v)
        + treasureBlock(v) + gmNotesBlock(v) + notesBlock(v);
    }
    if (el.dataset.drawn === h) return;
    const f = document.activeElement;
    const keepId = f && el.contains(f) && /^(backQ|addQ|dRename)$/.test(f.id) ? f.id : null;
    const caret = keepId ? f.selectionStart : null;
    // a crew chip pressed from the keyboard keeps focus through the redraw its press causes (#982)
    const keepCrew = f && el.contains(f) && f.dataset && f.dataset.crew ? f.dataset.crew : null;
    el.innerHTML = h;
    el.dataset.drawn = h;
    if (keepId) { const n = document.getElementById(keepId); if (n) { n.focus(); try { n.setSelectionRange(caret, caret); } catch (e) { /* not a text box */ } } }
    if (keepCrew) { const n = el.querySelector(`[data-crew="${CSS.escape(keepCrew)}"]`); if (n) n.focus(); }
    if (UI.renaming && !keepId) { const n = $('#dRename'); if (n) { n.focus(); n.select(); } }
    flipAdd(el);
  }
  // + Add's list floats under its box, or over it when the pane has more room above (the box sits low in a short pane)
  function flipAdd(el) {
    const res = el.querySelector('#dAddRes');
    const box = el.querySelector('#addQ');
    if (!res || !box) return;
    const pane = el.getBoundingClientRect();
    const b = box.getBoundingClientRect();
    const need = Math.min(res.scrollHeight, 320) + 8;
    const below = pane.bottom - b.bottom;
    const above = b.top - pane.top;
    const up = below < need && above > below;
    res.classList.toggle('up', up);
    // never taller than the room it has, so every row can be reached in a short pane
    res.style.maxHeight = `${Math.max(96, Math.min(320, (up ? above : below) - 8))}px`;
  }

  // ------------------------------------------------------------------ input
  function search(which, q) {
    clearTimeout(UI.timers[which]);
    UI.timers[which] = setTimeout(async () => {
      const t = q.trim();
      if (!t) { UI[`${which}Hits`] = null; P.render(); return; }
      try {
        const r = await P.getJson(`/api/search?q=${encodeURIComponent(t)}`);
        if (UI[`${which}Q`] !== q) return;
        keep(r.hits);
        // a new search asks again about pictures whose check failed before (the "try again" the box offers)
        for (const k of Object.keys(UI.ok)) if (UI.ok[k] === 'failed') delete UI.ok[k];
        UI[`${which}Hits`] = r.hits || [];
      } catch (e) { UI[`${which}Hits`] = []; }
      P.render();
    }, 150);
  }
  document.addEventListener('input', (e) => {
    if (e.target.id === 'backQ') { UI.backQ = e.target.value; search('back', UI.backQ); }
    // + Add: tonight's cast and the PCs show at once (addPaths), the vault's hits join when the search answers
    else if (e.target.id === 'addQ') { UI.addQ = e.target.value; search('add', UI.addQ); P.render(); }
  });
  // The add box's and the picture search's results are dropdowns: each closes (its box cleared) on a click outside the box
  // and its results, on Escape in the box, and on picking a result
  const BOXES = { add: '#addQ, #dAddRes', back: '#backQ, #dFound' };
  function closeBox(which) {
    if (!UI[`${which}Q`] && !UI[`${which}Hits`]) return false;
    clearTimeout(UI.timers[which]);
    UI[`${which}Q`] = '';
    UI[`${which}Hits`] = null;
    return true;
  }
  // on window, after the details' own click handler (on document) has run: the box closing replaces the details markup, and
  // the handler then no longer finds the clicked control in it, so a first click on a control would only close the search
  window.addEventListener('click', (e) => {
    let closed = false;
    for (const which of Object.keys(BOXES)) if (UI[`${which}Q`] && !(e.target.closest && e.target.closest(BOXES[which]))) closed = closeBox(which) || closed;
    if (closed) P.render();
  });
  document.addEventListener('keydown', (e) => {
    const which = e.target.id === 'addQ' ? 'add' : e.target.id === 'backQ' ? 'back' : null;
    if (!which || e.key !== 'Escape' || e.isComposing) return;
    e.preventDefault();
    if (closeBox(which)) { e.target.value = ''; P.render(); }
  });
  function add(v, path) {
    // what the search said, else what the model knows (tonight's cast and the PCs come from the local list)
    const hit = info(path);
    if (hit.kind === 'People' || hit.kind === 'Creatures') {
      // a Keeper person goes in hidden: hidden first, so they never reach the panel
      if (hit.keeper) send({ type: 'sceneHide', key: v.key, note: path, hidden: true });
      send({ type: 'sceneAdd', key: v.key, note: path, kind: 'person' });
    } else send({ type: 'sceneAdd', key: v.key, note: path, kind: 'thing' });
  }
  document.addEventListener('click', (e) => {
    const el = $('#detail');
    if (!el || !el.contains(e.target)) return;
    const key = P.selected ? P.selected() : null;
    if (!key) return;
    const v = view(key);
    const t = e.target.closest('button');
    if (!t) return;
    const d = t.dataset;
    const who = d.crew != null ? crewList().find((p) => p.note === d.crew) : null;
    if (t.id === 'dUp') SC().putUp(key);
    else if (t.id === 'dDown') SC().takeDown(key);
    else if (t.id === 'dFight') { if (window.StageFight) window.StageFight.start(key); }
    else if (d.cnt != null) { const n = v.counts[d.cnt] || 1; if (n < COUNT_CAP) send({ type: 'sceneCount', key, note: d.cnt, n: n + 1 }); }
    else if (d.cntd != null) { const n = v.counts[d.cntd] || 1; if (n > 1) send({ type: 'sceneCount', key, note: d.cntd, n: n - 1 }); }
    else if (t.id === 'dPen') { UI.renaming = true; P.render(); }
    else if (t.id === 'dBackPlace') { send(v.pictureOff ? { type: 'scenePictureOff', key, off: false } : { type: 'sceneBackdrop', key, note: null }); }
    else if (t.id === 'dNoPic') { send({ type: 'scenePictureOff', key, off: true }); }
    // ↩ on a panel left bare; "⤢ Show the place alone" itself is stage-overlay.js's (the overlay)
    else if (t.id === 'dAlone' && v.alone) send({ type: 'scenePlaceAlone', key, on: false, ...(v.place ? { place: v.place } : {}), companions: (M().companions || []).map((c) => c.note) });
    else if (d.back != null) {
      if (paperUp(d.back)) { send({ type: 'sceneBackdrop', key, note: v.backdrop === d.back ? null : d.back }); return; }
      if (!pickable(d.back)) return;
      // a picture picked from the search's results closes it
      if (t.closest('#dFound')) closeBox('back');
      send({ type: 'sceneBackdrop', key, note: d.back === v.place ? null : d.back });
    } else if (who) crewOn(v, who, !isHere(v, who.note));
    else if (t.id === 'dAll' || t.id === 'dNone') crewAll(v, t.id === 'dAll');
    else if (d.showp != null) {
      if (info(d.showp).keeper) return;
      send({ type: 'sceneHide', key, note: d.showp, hidden: shownNow(v, d.showp) });
    } else if (d.rm != null || d.unadd != null) { if (d.unadd != null) closeBox('add'); send({ type: 'sceneRemove', key, note: d.rm != null ? d.rm : d.unadd }); }
    else if (d.add != null) { closeBox('add'); add(v, d.add); }
    else if (d.addnew != null) { closeBox('add'); if (d.addnew.trim()) send({ type: 'sceneAdd', key, note: `new:${d.addnew.trim()}`, kind: 'person' }); }
    else if (d.peek != null) { if (window.StageFind && typeof window.StageFind.openNote === 'function') window.StageFind.openNote(d.peek); }
    else if (d.unmask != null) {
      if (unmaskedNow(d.unmask)) unmask(v, d.unmask, false);
      else { UI.unmaskAsk = d.unmask; P.render(); }
    } else if (d.unmaskYes != null) { UI.unmaskAsk = null; unmask(v, d.unmaskYes, true); }
    else if (d.unmaskNo != null) { UI.unmaskAsk = null; P.render(); }
    else if (t.id === 'dReadAll') { if (window.StageRead && window.StageRead.openAt) window.StageRead.openAt(key); }
    else if (t.id === 'dMore') { UI.more = !UI.more; UI.delSay = null; if (!UI.more && UI.arm === `del:${key}`) disarm(); P.render(); }
    else if (t.id === 'dDelete') {
      if (UI.arm !== `del:${key}`) { arm(`del:${key}`); return; }
      disarm();
      UI.more = false;
      const r = SC().remove ? SC().remove(key) : null;
      // refused: why, in place beside ⋯ (StageScenes.remove only answers; it shows nothing itself)
      UI.delSay = r && !r.ok && r.say ? { key, say: r.say, confirm: Boolean(r.confirm) } : null;
      P.render();
    } else if (t.id === 'dDeleteAnyway') {
      // the GM is never stopped (Ant, 2026-12-06): the reasons were said, this click goes ahead
      const r = SC().remove ? SC().remove(key, { confirmed: true }) : null;
      UI.delSay = r && !r.ok && r.say ? { key, say: r.say } : null;
      UI.more = false;
      P.render();
    }
  });
  let cancelled = false;
  document.addEventListener('keydown', (e) => {
    if (e.target.id !== 'dRename') return;
    if (e.key === 'Enter') { e.preventDefault(); e.target.blur(); }
    else if (e.key === 'Escape') { e.preventDefault(); cancelled = true; e.target.blur(); }
  });
  document.addEventListener('focusout', (e) => {
    if (e.target.id !== 'dRename' || !UI.renaming) return;
    UI.renaming = false;
    const key = P.selected ? P.selected() : null;
    if (!cancelled && key) SC().rename(key, e.target.value);
    cancelled = false;
    P.render();
  });
  document.addEventListener('stage:select', (e) => {
    const key = e.detail && e.detail.key;
    if (key === UI.key) return;
    // a scene opened asks again about pictures whose check failed (its thumbnails, its place, a paper's Show)
    for (const k of Object.keys(UI.ok)) if (UI.ok[k] === 'failed') delete UI.ok[k];
    UI.key = key;
    UI.renaming = false;
    UI.backQ = ''; UI.backHits = null; UI.addQ = ''; UI.addHits = null;
    UI.folds = {}; UI.unmaskAsk = null; UI.more = false;
    if (UI.arm && UI.arm.startsWith('del:')) disarm();
  });

  // ------------------------------------------------------------------ looks (kept here so the part is one file)
  const css = document.createElement('style');
  css.textContent = `
#detail .dhead { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; margin-bottom: 8px; }
#detail .dhead h2 { margin: 0; }
#detail .dhead .dsay { color: var(--bad); font-size: 12px; flex-basis: 100%; }
#detail .dhead .rename { font: inherit; font-size: 18px; padding: 2px 6px; }
#detail .state { font-size: 12px; color: var(--muted); }
#detail .state.live { color: var(--live); }
#detail .npc2 { display: inline-flex; align-items: center; gap: 3px; }
#detail .npc2 b { font-size: 13px; padding: 0 2px; }
#detail .npx.quiet { opacity: .55; }
#detail .npx.quiet:hover, #detail .npx.quiet:focus-visible { opacity: 1; }
#detail .npx:disabled { opacity: .4; cursor: default; }
#detail .pen, #detail .npx { border: 1px solid var(--line); background: var(--panel); color: var(--ink); border-radius: 5px; padding: 1px 6px; cursor: pointer; }
#detail .lab { color: var(--muted); font: 600 12px var(--body); margin: 8px 0 4px; display: block; }
#detail .backrow .bths { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; }
#detail .bth { display: flex; flex-direction: column; width: 120px; padding: 0; border: 2px solid transparent; border-radius: 8px; background: color-mix(in srgb, var(--bg) 60%, transparent); color: var(--ink); cursor: pointer; overflow: hidden; font: inherit; font-size: 11px; }
#detail .bth.on { border-color: var(--lamp); }
#detail .bth img { width: 100%; height: 68px; object-fit: cover; display: block; }
#detail .bth span { display: block; padding: 3px 5px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; text-align: left; }
#detail .q { font: inherit; padding: 3px 6px; min-width: 0; max-width: 100%; }
#detail .backrow #backQ { width: 240px; margin-bottom: 6px; }
#detail .bths.found { margin-bottom: 6px; padding-bottom: 6px; border-bottom: 1px dashed var(--line); }
#detail .crewrow, #detail .kchips { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; }
#detail .crewrow .sp { flex: 1; }
#detail .cr { display: inline-flex; align-items: center; gap: 4px; border: 1px solid var(--line); border-radius: 16px; padding: 2px 8px; background: var(--panel); color: var(--ink); font: inherit; font-size: 13px; cursor: pointer; }
#detail .cr img { width: 22px; height: 22px; border-radius: 50%; object-fit: cover; }
#detail .cr small { display: block; font-size: 10px; color: var(--muted); }
#detail .cr.on { border: 1px solid var(--ok); background: color-mix(in srgb, var(--ok) 22%, var(--panel)); }
#detail .cr.else { border: 1px solid color-mix(in srgb, var(--lamp) 55%, transparent); }
#detail .cr.loose { border: 1px dashed var(--bad, #b33); }
#detail .cr.loose small { color: var(--bad, #b33); }
#detail .cr.hid { opacity: .7; border-style: dashed; }
#detail .cr.keeper { cursor: default; }
#detail .cr.th { border: 1px solid color-mix(in srgb, var(--lamp) 40%, transparent); }
#detail .cr.th .doc { font-size: 16px; width: 22px; text-align: center; }
#detail .placed { font-size: 13px; margin: 4px 0; }
#detail .placed.miss { color: var(--bad, #b33); }
#detail .np { position: relative; display: inline-flex; align-items: center; gap: 2px; }
#detail .np .npx.x { position: absolute; top: -6px; right: -6px; width: 18px; height: 18px; border-radius: 50%; border: 0; background: #c33; color: #fff; font-size: 12px; line-height: 18px; padding: 0; opacity: 0; z-index: 1; }
#detail .np:hover .npx.x, #detail .np:focus-within .npx.x { opacity: 1; }
#detail .ishead { display: flex; gap: 8px; align-items: center; }
#detail .ishead .q { flex: 1; }
#detail .addnpc { position: relative; display: inline-flex; }
#detail .addnpc input { width: 240px; max-width: 100%; background: var(--bg); color: var(--ink); border: 1px dashed var(--line); border-radius: 999px; padding: 5px 12px; font: inherit; font-size: 13px; }
#detail .addres.up { top: auto; bottom: calc(100% + 4px); }
#detail .addres { position: absolute; left: 0; top: calc(100% + 4px); z-index: 30; width: 340px; max-width: calc(100vw - 32px); max-height: 320px; overflow: auto; background: var(--panel); border: 1px solid var(--line); border-radius: 8px; box-shadow: 0 12px 30px #000a; padding: 4px; }
#detail .ar { display: flex; align-items: center; gap: 8px; width: 100%; padding: 5px 6px; border: 0; background: none; color: var(--ink); font: inherit; font-size: 13px; text-align: left; cursor: pointer; border-radius: 6px; }
#detail .ar:hover, #detail .ar:focus-visible { background: color-mix(in srgb, var(--ink) 8%, transparent); }
#detail .ar img, #detail .ar .ph { width: 30px; height: 30px; border-radius: 5px; object-fit: cover; background: var(--line); flex: none; }
#detail .ar .an { flex: 1; min-width: 0; display: flex; flex-direction: column; }
#detail .ar .an small { color: var(--muted); font-size: 11px; }
#detail .ar b { color: var(--lamp); font-size: 16px; }
#detail .ar.in b { color: var(--bad, #b33); }
#detail .ar.new .an { color: var(--lamp); }
#detail .kgrp { display: flex; gap: 10px; align-items: flex-start; padding: 5px 0; border-top: 1px solid color-mix(in srgb, var(--line) 60%, transparent); }
#detail .kl { flex: none; width: 150px; font: 600 11px var(--mono); letter-spacing: .06em; text-transform: uppercase; color: var(--muted); padding-top: 8px; }
#detail .kchips { flex: 1; min-width: 0; padding-top: 4px; }
#detail .none { color: var(--muted); font-size: 13px; }
#detail .prep { margin-top: 10px; border-top: 1px solid var(--line); padding-top: 6px; }
#detail .who { margin-top: 6px; }
#detail .who > .lab { margin-top: 4px; }
#detail .inscene .ishead { margin: 2px 0 8px; }
#detail .np.wide { flex-wrap: wrap; }
#detail .aka { color: var(--muted); font-size: 12px; margin: 0 2px; }
#detail .pnote { flex-basis: 100%; color: var(--muted); font-size: 12px; padding: 0 8px; }
#detail .umask.ask { font-size: 12px; display: inline-flex; align-items: center; gap: 3px; }
#detail .npx.um.on { color: var(--live); border-color: var(--live); }
#detail .npx.paper.on { color: var(--live); border-color: var(--live); }
#detail .npx.arm, #detail .pill.arm { color: var(--bad, #b33); border-color: var(--bad, #b33); }
#detail .dtreasure, #detail .dfold { margin-top: 10px; border-top: 1px solid var(--line); padding-top: 6px; }
#detail .dtreasure ul, #detail .jots { margin: 2px 0; padding-left: 18px; }
#detail .dtreasure .hoard { margin: 6px 0 0; font-size: 12px; color: var(--muted); }
#detail .dfold > summary { cursor: pointer; color: var(--muted); font: 600 12px var(--body); }
#detail .jots li { display: flex; align-items: baseline; gap: 6px; }
#detail .jots .jt { flex: 1; }
`;
  document.head.appendChild(css);

  // ------------------------------------------------------------------ the part
  P.parts.push({
    name: 'details',
    onModel() { UI.ok = {}; },
    render: draw,
    probe() {
      const key = P.selected ? P.selected() : null;
      if (!key || !SC()) return { details: { key: null } };
      const v = view(key);
      const groups = {};
      for (const n of v.people.concat(v.things)) (groups[info(n).kind] = groups[info(n).kind] || []).push(n);
      return { details: { key, up: v.up, alone: v.alone, pictureOff: v.pictureOff, behind: v.pictureOff ? null : v.backdrop || v.place || null, groups, crew: crewList().map((p) => ({ note: p.note, here: isHere(v, p.note), at: standsAt(p.note) })) } };
    },
  });
  window.StageDetails = { info, jotsHtml };
}());
