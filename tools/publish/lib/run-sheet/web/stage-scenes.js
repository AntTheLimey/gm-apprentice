// The Stage's Scenes list (the Stage plan, Task 10), a part of stage-main.js. It draws #scenes (the Plan's scenes in
// order, a hub beat's places folding under it with "n up", contingencies in italics, then Made at the table), the live
// panels in #panels (each tagged "Details below ↓" when its details are open) and the line in #detnote when the details
// are for a scene not up. Clicking a scene's name only selects it: nothing is sent, the players see nothing. ▶ puts it
// up (sceneUp, its prep package seeded into the table state first), ■ takes it down (sceneDown keeps who was on it).
// ✎ renames (Enter or leaving the box saves, Esc cancels). A place chosen at the foot, then +, makes a scene made at the
// table (Find's + on a place, Task 12, calls `StageScenes.makeAt`).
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
  // groups alike, less those taken off, a running fight's too: off means off). A PC moved there from / puts it up; All off downs it.
  const visibleGroups = () => (SH ? SH.visibleGroups(M(), S(), { fightGroupKeys: window.RunSheetFightMath && window.RunSheetFightMath.fightGroupKeys }).groups : []);
  const isUp = (key) => visibleGroups().some((g) => g.key === key);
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
  function seed(key) {
    const m = modelScene(key);
    if (!m) return;
    const fresh = !stateScene(key);
    P.dispatch({ type: 'sceneSeed', key, made: m.made === 'table' ? 'table' : 'prep', people: notes(m), hidden: (m.hidden || []).slice(),
      things: [...new Set([].concat(m.things || [], m.maps || [], m.handouts || []).filter((x) => typeof x === 'string'))], backdrop: m.backdrop || null, ...(m.place ? { place: m.place } : {}), ...(m.savedTo ? { savedTo: m.savedTo } : {}) });
    // a face's planned count (x N) rides along only on the first seed, so another tab's change is never undone
    if (fresh) for (const x of m.people || []) if (x.note && x.count > 1) P.dispatch({ type: 'sceneCount', key, note: x.note, n: x.count, made: m.made === 'table' ? 'table' : 'prep' });
  }
  // Every scene edit goes through here (Tasks 11 and 12 too): the seed first, then the edit.
  function act(a) {
    if (a && a.key) seed(a.key);
    P.dispatch(a);
  }
  function putUp(key) {
    const place = placeOf(key);
    act({ type: 'sceneUp', key, made: madeOf(key), companions: (M().companions || []).map((c) => c.note), ...(place ? { place } : {}) });
  }
  function takeDown(key) { act({ type: 'sceneDown', key }); }
  // + on a place: a new scene there, made at the table, named after the place, selected at once. The players' screen
  // knows a panel by a beat or an improvised place, so the scene is an improvised place too.
  function makeAt(place) {
    if (!place) return null;
    const key = `t-${P.nextId()}`;
    const name = P.nameOf(place);
    P.dispatch({ type: 'improvise', key, title: name, place, quiet: true });
    // the scene holds its place from the start, so a rename and a save before ▶ keep it
    P.dispatch({ type: 'sceneSeed', key, made: 'table', place });
    P.dispatch({ type: 'sceneName', key, name, made: 'table' });
    select(key);
    return key;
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
    h += table.length ? table.map((r) => row(r)).join('') : '<p class="none">None yet: + on a place starts one.</p>';
    const places = Object.keys(M().placeKeys || {});
    if (places.length) {
      h += `<div class="snew"><select id="sceneNew" aria-label="A place for a new scene"><option value="">A place for a new scene…</option>${places.map((p) => `<option value="${esc(p)}">${esc(P.nameOf(p))}</option>`).join('')}</select><button type="button" class="go" id="sceneNewGo" title="A new scene at this place, made at the table (the players see nothing yet)" aria-label="New scene at this place">+</button></div>`;
    }
    // drawn again only when it changed, so an open dropdown or the rename box is not swapped under the GM's hand
    if (el.dataset.drawn !== h) { el.innerHTML = h; el.dataset.drawn = h; }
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
      ? `<h2>${esc(nameOf(UI.sel))}</h2><p class="state">${isUp(UI.sel) ? 'On their screen' : 'Not shown yet'}</p>`
      : '<p class="none">Click a scene on the left to open it here. ▶ beside it puts it up for the players.</p>';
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
    if (!e.target.closest('#sceneNewGo')) return;
    const pick = $('#sceneNew');
    if (!pick || !pick.value) { P.note('Choose a place first, then +.', { id: 'scene-new-place' }); return; }
    const place = pick.value;
    pick.value = '';
    makeAt(place);
  });
  let cancelled = false;
  document.addEventListener('keydown', (e) => {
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
  window.StageScenes = { pointGroups, openPoints, selected: () => UI.sel, select, name: nameOf, place: placeOf, made: madeOf, isUp, seed, act, putUp, takeDown, makeAt, rename, startRename, model: modelScene, scene: stateScene };
}());
