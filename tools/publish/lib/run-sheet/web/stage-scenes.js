// The Stage's Scenes list (the Stage plan, Task 10), a part of stage-main.js. It draws #scenes (the Plan's scenes in
// order, a hub beat's places folding under it with "n up", contingencies in italics, then Made at the table), the live
// panels in #panels (each tagged "Details below ↓" when its details are open) and the line in #detnote when the details
// are for a scene not up. Clicking a scene's name only selects it: nothing is sent, the players see nothing. ▶ puts it
// up (sceneUp, its prep package seeded into the table state first), ■ takes it down (sceneDown keeps who was on it).
// ✎ renames (Enter or leaving the box saves, Esc cancels). The box at the foot takes a place (its suggestions are the
// vault's places) or any typed name ("+ New scene: <typed>"); Enter or + makes a scene made at the table there: at a known
// place (`makeAt`; Find's + on a place, Task 12, calls it too) or, for a name, a new place and its scene in one (`sceneNew`,
// spec 5.3). `StageScenes.remove(key)` deletes a scene made at the table (the details' ⋯ Delete, Task 5, asks twice first).
//
// Every scene edit from any part goes through `StageScenes.act(action)`, never `StagePage.dispatch` directly: it seeds
// a prep scene's package (people, hidden, picture behind) into the table state first, so the first edit cannot lose it.
//
// Selection is the page's, not the state's (another window keeps its own): `StagePage.selected()` gives the key,
// `StageScenes.select(key)` sets it, and every change fires `stage:select` on document ({ detail: { key } }) before the
// page redraws. The details pane (Task 11) reads the rest through `window.StageScenes` (see the bottom of this file).
(function () {
  'use strict';
  const P = window.StagePage;
  const SH = window.RunSheetShow;
  const esc = P.esc;
  const $ = (s) => document.querySelector(s);
  const UI = { sel: null, renaming: null, shut: {} };

  const M = () => P.model() || {};
  const S = () => P.state() || {};
  const modelScene = (key) => (M().scenes || []).find((x) => x.key === key) || null;
  const stateScene = (key) => (S().scenes || {})[key] || null;
  const improvised = (key) => (S().improvised || []).find((i) => i.key === key) || null;
  // Up is what the players' view shows: show.js's visibleGroups, the one rule players.js uses too (open panels and PCs'
  // groups alike, less those taken off, a running fight's too: off means off). A PC moved there puts it up; All off downs it.
  const visibleGroups = () => (SH ? SH.visibleGroups(M(), S(), { fightGroupKeys: window.RunSheetFightMath && window.RunSheetFightMath.fightGroupKeys }).groups : []);
  const isUp = (key) => visibleGroups().some((g) => g.key === key);
  // up and on the players' screen now: not while another scene shows its place alone (spec 2.8, 3.14), which hides it
  const onScreen = (key) => isUp(key) && !(SH && SH.hiddenByAlone && SH.hiddenByAlone(M(), S(), key, { fightGroupKeys: window.RunSheetFightMath && window.RunSheetFightMath.fightGroupKeys }));
  function nameOf(key) {
    const c = stateScene(key);
    if (c && c.name) return c.name;
    const m = modelScene(key);
    if (m) return m.name;
    const i = improvised(key);
    return i ? i.title : key;
  }
  const placeOf = (key) => { const c = stateScene(key); const m = modelScene(key); const i = improvised(key); return (c && c.place) || (m && m.place) || (i && i.place) || null; };
  const madeOf = (key) => { const c = stateScene(key); if (c) return c.made; const m = modelScene(key); return m ? (m.made || 'prep') : 'table'; };

  // ------------------------------------------------------------------ points to land (stage-points.js)
  // The beat a scene (or panel) key hangs its points on, the groups it shows (a hub place's own first, then the beat's), and
  // how many are still open: a chip on its row and its panel, none shown at 0 or when there are no points.
  const SPTS = () => window.StagePoints;
  const beatOf = (key) => (SPTS() ? SPTS().beatFor(P.derived().beats, M().scenes, key) : null);
  const pointGroups = (key) => { const b = beatOf(key); return b ? { beat: b, groups: SPTS().groupsForScene(b, key) } : { beat: null, groups: [] }; };
  const openPoints = (key) => (SPTS() ? SPTS().openCount(P.derived().beats, M().scenes, S().points || {}, key) : 0);
  const ptCount = (key) => { const n = openPoints(key); return n ? `<span class="ptn" title="${n} point${n === 1 ? '' : 's'} to land still open">${n} point${n === 1 ? '' : 's'}</span>` : ''; };

  // ------------------------------------------------------------------ acting
  function select(key) {
    if (UI.sel === key) return;
    UI.sel = key || null;
    UI.renaming = null;
    document.dispatchEvent(new CustomEvent('stage:select', { detail: { key: UI.sel } }));
    P.render();
  }
  // A prep scene's package, as one sceneSeed: the reducer writes it only when the scene has no entry (so a stale tab
  // re-adds nobody, and an empty package still makes the entry), hidden people hidden as they arrive. Every edit sends
  // it first. A planned person with no note stays out: a name is not a path.
  const notes = (m) => (m.people || []).map((p) => p.note).filter(Boolean);
  function seed(key) { for (const a of seedActions(key)) P.dispatch(a); }
  // SKETCH (mid/opt): the actions ▶ would send, for the players' view as it would be (StageScreen)
  function asIf(key) {
    const place = placeOf(key);
    return seedActions(key).concat({ type: 'sceneUp', key, made: madeOf(key), companions: (M().companions || []).map((c) => c.note), ...(place ? { place } : {}) });
  }
  function seedActions(key) {
    const out = [];
    const m = modelScene(key);
    if (!m) return out;
    const fresh = !stateScene(key);
    // a carried-over scene (`sn-`) sends its name too: the state holds no other copy of it (cold drive D2)
    out.push({ type: 'sceneSeed', key, made: m.made === 'table' ? 'table' : 'prep', ...(/^sn-/.test(key) && m.name ? { name: m.name } : {}), people: notes(m), hidden: (m.hidden || []).slice(),
      things: [...new Set([].concat(m.things || [], m.maps || [], m.handouts || []).filter((x) => typeof x === 'string'))], backdrop: m.backdrop || null, ...(m.place ? { place: m.place } : {}), ...(m.savedTo ? { savedTo: m.savedTo } : {}) });
    // a face's planned count (x N) rides along only on the first seed, so another tab's change is never undone
    if (fresh) for (const x of m.people || []) if (x.note && x.count > 1) out.push({ type: 'sceneCount', key, note: x.note, n: x.count, made: m.made === 'table' ? 'table' : 'prep' });
    return out;
  }
  // Every scene edit goes through here (Tasks 11 and 12 too): the seed first, then the edit.
  function act(a) {
    if (a && a.key) seed(a.key);
    P.dispatch(a);
  }
  function putUp(key) {
    const place = placeOf(key);
    // a PC planned here who is in the fight stays where they stand: said with the crew box's words
    if (window.StageCrew) window.StageCrew.sayKept(key);
    act({ type: 'sceneUp', key, made: madeOf(key), companions: (M().companions || []).map((c) => c.note), ...(place ? { place } : {}) });
  }
  function takeDown(key) { act({ type: 'sceneDown', key }); }
  // + on a place: a new scene there, made at the table, named after the place, selected at once. The players' screen
  // knows a panel by a beat or an improvised place, so the scene is an improvised place too. A table scene already at that
  // place under the place's own name (a PC put back there, say) is that scene again: two of the same name are one to the GM.
  function makeAt(place) {
    if (!place) return null;
    const name = P.nameOf(place);
    const same = Object.keys(S().scenes || {}).concat((S().improvised || []).map((i) => i.key))
      .find((k) => madeOf(k) === 'table' && placeOf(k) === place && nameOf(k) === name);
    if (same) {
      if (!(S().improvised || []).some((i) => i.key === same)) P.dispatch({ type: 'improvise', key: same, title: name, place, quiet: true });
      select(same);
      return same;
    }
    const key = `t-${P.nextId()}`;
    P.dispatch({ type: 'improvise', key, title: name, place, quiet: true });
    // the scene holds its place from the start, so a rename and a save before ▶ keep it
    P.dispatch({ type: 'sceneSeed', key, made: 'table', place });
    P.dispatch({ type: 'sceneName', key, name, made: 'table' });
    select(key);
    return key;
  }
  // A scene from a typed name (spec 5.3): one sceneNew makes the place entry (`pn-<action id>`, wrap-up's `New place:`)
  // and the scene, selected at once. A name the night already holds as a typed place is that place's scene again.
  function newScene(name) {
    const n = String(name || '').replace(/\s+/g, ' ').trim();
    if (!n) return null;
    const key = `pn-${String(P.nextId()).replace(/\./g, '-')}`;
    P.dispatch({ type: 'sceneNew', name: n });
    const FM = window.RunSheetFightMath;
    const had = stateScene(key) ? key : ((S().improvised || []).find((i) => i.newPlace && FM && FM.sameName(i.title, n)) || {}).key;
    if (had && stateScene(had)) select(had);
    return had || null;
  }
  // Delete a scene made at the table. The reducer's own rule is asked first, on the state as it is (it refuses while a PC
  // stands there, a fight runs there, it is up, or the party has been there tonight), so the caller hears why: `{ ok, say? }`.
  // It shows nothing itself: the caller (the details' ⋯ Delete) says it in place. `graceMs` is the vault's grace time.
  // A scene the model reads from the vault (a carried-over `sn-` note) is a note already: deleting its table entry would
  // only bring it back from the model, so it is refused here too.
  function remove(key) {
    const no = (say) => ({ ok: false, say });
    if (modelScene(key)) return no('Not deleted: this scene is a note in the vault already.');
    const secs = P.settings().countsAfterSeconds;
    const a = { type: 'sceneDelete', key, ...(Number.isFinite(secs) ? { graceMs: secs * 1000 } : {}) };
    try { window.RunSheetState.reduce(S(), { ...a }, new Date().toISOString()); } catch (e) {
      return no(e && e.say ? String(e.say) : 'That scene could not be deleted.');
    }
    P.dispatch(a);
    return { ok: true };
  }
  // The box at the foot: a place's name (as its suggestion gives it) is that place; any other text is a new scene's name.
  function placeNamed(text) {
    const FM = window.RunSheetFightMath;
    const places = Object.keys(M().placeKeys || {});
    return places.find((p) => P.nameOf(p) === text) || places.find((p) => FM && FM.sameName(P.nameOf(p), text)) || null;
  }
  function makeFromBox() {
    const box = $('#sceneNew');
    const text = box ? box.value.replace(/\s+/g, ' ').trim() : '';
    if (!text) { P.note('Type a name or a place first, then +.', { id: 'scene-new-place' }); return; }
    box.value = '';
    const place = placeNamed(text);
    if (place) makeAt(place); else newScene(text);
  }
  // The suggestion for what is typed: "+ New scene: <typed>", first, as long as it is not a place's own name.
  function offerNew(box) {
    const list = $('#sceneNewList');
    if (!list || !box) return;
    const old = list.querySelector('option.typed');
    if (old) old.remove();
    const text = box.value.replace(/\s+/g, ' ').trim();
    if (!text || placeNamed(text)) return;
    const o = document.createElement('option');
    o.className = 'typed';
    o.value = text;
    o.label = `+ New scene: ${text}`;
    list.prepend(o);
  }
  function rename(key, name) {
    const n = String(name || '').trim();
    if (n && n !== nameOf(key)) act({ type: 'sceneName', key, name: n, made: madeOf(key) });
  }
  function startRename(key) { UI.renaming = key; P.render(); }

  // ------------------------------------------------------------------ drawing
  // The list: the model's prep scenes in Plan order (a hub's places grouped), then the ones made at the table (the
  // model's carry-over marked so, and the table state's own).
  function rows() {
    const out = [];
    const seen = new Set();
    for (const m of M().scenes || []) { seen.add(m.key); out.push({ key: m.key, hub: m.hub, beat: m.beat, contingency: m.contingency, made: m.made === 'table' ? 'table' : 'prep' }); }
    for (const key of Object.keys(S().scenes || {})) if (!seen.has(key) && S().scenes[key].made === 'table') out.push({ key, made: 'table' });
    return out;
  }
  function row(r, cls = '') {
    const k = esc(r.key);
    const up = isUp(r.key);
    const nm = UI.renaming === r.key
      ? `<input class="rename" id="renameIn" data-key="${k}" value="${esc(nameOf(r.key))}" aria-label="The scene's name" autocomplete="off">`
      : `<button type="button" class="sbtn" data-sel="${k}" title="Open its details (the players see nothing yet)"><span class="dot"></span><span class="sn">${esc(nameOf(r.key))}</span>${ptCount(r.key)}</button>`;
    const pencil = UI.sel === r.key && UI.renaming !== r.key ? `<button type="button" class="go pen" data-rename="${k}" title="Rename this scene" aria-label="Rename ${esc(nameOf(r.key))}">✎</button>` : '';
    const go = up
      ? `<button type="button" class="go on" data-down="${k}" title="Take it off the players' screen" aria-label="Take ${esc(nameOf(r.key))} down">■</button>`
      : `<button type="button" class="go" data-go="${k}" title="Put it up for the players now" aria-label="Put ${esc(nameOf(r.key))} up">▶</button>`;
    return `<div class="srow${cls}${up ? ' up' : ''}${UI.sel === r.key ? ' sel' : ''}${r.contingency ? ' if' : ''}" data-row="${k}">${nm}${pencil}${go}</div>`;
  }
  function renderList() {
    const el = $('#scenes');
    if (!el) return;
    const all = rows();
    let h = '';
    const prep = all.filter((r) => r.made === 'prep');
    for (let i = 0; i < prep.length; i++) {
      const r = prep[i];
      if (!r.hub) { h += row(r); continue; }
      const spots = [];
      while (i < prep.length && prep[i].hub === r.hub) spots.push(prep[i++]);
      i--;
      const open = !UI.shut[r.hub];
      const n = spots.filter((x) => isUp(x.key)).length;
      const title = (M().beats || []).find((b) => b.key === r.hub);
      h += `<div class="sgrp"><button type="button" class="sbeat" data-hub="${esc(r.hub)}" aria-expanded="${open}">${open ? '▾' : '▸'} ${esc(title ? title.title : r.beat || 'Places')}${n ? ` <span class="cnt">${n} up</span>` : ''}</button>`;
      if (open) h += spots.map((x) => row(x, ' sub')).join('');
      h += '</div>';
    }
    const table = all.filter((r) => r.made === 'table');
    h += '<div class="slab">Made at the table</div>';
    h += table.length ? table.map((r) => row(r)).join('') : '<p class="none">None yet: type a name or a place below, then +.</p>';
    const names = [...new Set(Object.keys(M().placeKeys || {}).map((p) => P.nameOf(p)))];
    h += `<div class="snew"><input id="sceneNew" list="sceneNewList" placeholder="A place, or a new scene's name…" aria-label="A place or a name for a new scene" autocomplete="off"><datalist id="sceneNewList">${names.map((n) => `<option value="${esc(n)}"></option>`).join('')}</datalist><button type="button" class="go" id="sceneNewGo" title="A new scene there, made at the table (the players see nothing yet)" aria-label="New scene">+</button></div>`;
    // drawn again only when it changed, so the rename box is not swapped under the GM's hand; what is typed in the box at
    // the foot (and its focus) survives a redraw
    if (el.dataset.drawn !== h) {
      const was = $('#sceneNew');
      const typed = was ? was.value : '';
      const focused = Boolean(was) && document.activeElement === was;
      el.innerHTML = h;
      el.dataset.drawn = h;
      const now = $('#sceneNew');
      if (now && typed) { now.value = typed; offerNew(now); }
      if (now && focused) now.focus();
    }
    const box = $('#renameIn');
    if (box && document.activeElement !== box) { box.focus(); box.select(); }
  }
  function renderPanels() {
    const el = $('#panels');
    if (!el) return;
    const ps = visibleGroups();
    el.innerHTML = ps.length
      ? `<div class="spanels">${ps.map((g) => `<div class="spanel" data-panel="${esc(g.key)}">${UI.sel === g.key ? '<span class="det">Details below ↓</span>' : ''}<button type="button" class="nm" data-sel="${esc(g.key)}" title="Open its details">${esc(nameOf(g.key))}${ptCount(g.key)}</button><button type="button" class="go on" data-down="${esc(g.key)}" title="Take it off the players' screen">■ Take it down</button></div>`).join('')}</div>`
      : '<p class="none">Nothing on the players\' screen yet. ▶ beside a scene puts it up.</p>';
    const note = $('#detnote');
    if (note) note.innerHTML = UI.sel && !isUp(UI.sel) ? `Details below are for <b>${esc(nameOf(UI.sel))}</b>, not shown yet: none of these panels.` : '';
  }
  // Until the details pane (Task 11) is there, the details say at least which scene they are for.
  function renderDetail() {
    if (window.StageDetails) return;
    const el = $('#detail');
    if (!el) return;
    el.innerHTML = UI.sel
      ? `<h2>${esc(nameOf(UI.sel))}</h2><p class="state">${onScreen(UI.sel) ? 'On their screen' : isUp(UI.sel) ? 'Not on their screen now: a place is shown alone' : 'Not shown yet'}</p>`
      : `<p class="none">${esc(noneWords())}</p>`;
  }
  // The words for the middle with no scene chosen: with no scene at all (a night from the record with nothing carried
  // over), what to do instead (cold drive D9: "Click a scene on the left" pointed at an empty list)
  function noneWords() {
    return rows().length
      ? 'Click a scene on the left to open it here. ▶ beside it puts it up for the players.'
      : 'No scenes yet. Type a place or a new scene\'s name in the box under Scenes on the left, then +.';
  }

  // ------------------------------------------------------------------ input
  document.addEventListener('click', (e) => {
    const t = e.target.closest('[data-sel],[data-go],[data-down],[data-hub],[data-rename]');
    if (!t || !t.closest('#scenes, #panels')) return;
    const d = t.dataset;
    if (d.sel != null) select(d.sel);
    else if (d.go != null) putUp(d.go);
    else if (d.down != null) takeDown(d.down);
    else if (d.rename != null) startRename(d.rename);
    else if (d.hub != null) { UI.shut[d.hub] = !UI.shut[d.hub]; P.render(); }
  });
  document.addEventListener('click', (e) => {
    if (e.target.closest('#sceneNewGo')) makeFromBox();
  });
  document.addEventListener('input', (e) => { if (e.target.id === 'sceneNew') offerNew(e.target); });
  let cancelled = false;
  document.addEventListener('keydown', (e) => {
    if (e.target.id === 'sceneNew' && e.key === 'Enter' && !e.isComposing) { e.preventDefault(); makeFromBox(); return; }
    if (e.target.id !== 'renameIn') return;
    if (e.key === 'Enter') { e.preventDefault(); e.target.blur(); }
    else if (e.key === 'Escape') { e.preventDefault(); cancelled = true; e.target.blur(); }
  });
  document.addEventListener('focusout', (e) => {
    if (e.target.id !== 'renameIn' || UI.renaming == null) return;
    const key = UI.renaming;
    UI.renaming = null;
    if (!cancelled) rename(key, e.target.value);
    cancelled = false;
    P.render();
  });

  // ------------------------------------------------------------------ the part and its seam
  P.parts.push({
    name: 'scenes',
    render() {
      if (UI.sel && !rows().some((r) => r.key === UI.sel) && !isUp(UI.sel)) {
        UI.sel = null;
        UI.renaming = null;
        document.dispatchEvent(new CustomEvent('stage:select', { detail: { key: null } }));
      }
      renderList();
      renderPanels();
      renderDetail();
    },
    probe() {
      return { scenes: { sel: UI.sel, renaming: UI.renaming, rows: rows().map((r) => ({ key: r.key, name: nameOf(r.key), made: r.made, up: isUp(r.key), hub: r.hub || null })) } };
    },
  });
  P.selected = () => UI.sel;
  window.StageScenes = { asIf, pointGroups, openPoints, noneWords, selected: () => UI.sel, select, name: nameOf, place: placeOf, made: madeOf, isUp, onScreen, seed, act, putUp, takeDown, makeAt, newScene, remove, rename, startRename, model: modelScene, scene: stateScene };
}());
