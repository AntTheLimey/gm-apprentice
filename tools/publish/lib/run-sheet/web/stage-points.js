'use strict';
// The Stage's Points to land (decisions 3, 4 and 8), one place for what the details panel, the Scenes list and Tonight all
// draw: which points a scene or beat holds, which are still open, the row each is drawn as, and the ONE `mark` action a
// click sends. UMD like show.js: `module.exports` under node (the pure parts are tested there), `window.StagePoints` in
// the page, where it loads after stage-main.js and before the parts that draw with it.
//
// A beat's points are `beat.points[]`; a hub place's own are `beat.spots[].points[]` (`key`, `text`, `box`, `textHtml`),
// shown first, then the beat's as "Anywhere here". A point is open until it is landed or overtaken: tried and missed (✗)
// stays open, marked, so it is still out there.
//
// The mark is the run sheet's own (page-common.js pointMark): the box takes unmarked to landed and any mark to none; a
// small button its mark, or none when it is already that. A hub place's point says its place in the row's title
// (`Beat · Place`), as state.js's derive does for the Table Log.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(null);
  else root.StagePoints = factory(root);
}(typeof self !== 'undefined' ? self : this, function (root) {
  // the run sheet's own marks, words and row (page-common.js): one source
  const PC = root && root.RunSheetPageCommon ? root.RunSheetPageCommon : require('./page-common');
  const { PT, PT_TITLE, PT_ALT } = PC;
  const ANYWHERE = 'Anywhere here';

  const list = (v) => (Array.isArray(v) ? v : []);
  const markOf = (marks, key) => (marks && marks[key] && marks[key].mark) || '';
  const isOpen = (marks, p) => { const m = markOf(marks, p.key); return m !== 'landed' && m !== 'overtaken'; };

  // The beat a scene key belongs to: a hub place's own hub, else the beat itself; null for a scene made at the table.
  function beatFor(beats, scenes, key) {
    const sc = list(scenes).find((x) => x && x.key === key);
    const cand = sc ? (sc.hub || sc.beat || null) : String(key).split('.spot.')[0];
    return (cand && list(beats).find((b) => b.key === cand)) || null;
  }

  // The groups of points a scene shows, in order: a hub place's own first (named), then the beat's. A beat's points
  // are named "Anywhere here" only when a place's own sit above them. `key` is the scene's key; a hub's place is a spot key.
  // A place's scene key: a hub's place is its own scene; a beat of one place (a hub cut down to one, or a non-hub beat with
  // `(at <its place>)`) is the beat's own scene, so its lone place answers to the beat's key.
  const { sceneKeyOf } = PC;
  function groupsForScene(beat, key) {
    if (!beat) return [];
    const spot = list(beat.spots).find((s) => sceneKeyOf(beat, s) === key && list(s.points).length);
    const own = list(beat.points);
    if (spot) return [{ key: sceneKeyOf(beat, spot), name: spot.name, points: spot.points }].concat(own.length ? [{ key: null, name: ANYWHERE, points: own }] : []);
    return own.length ? [{ key: null, name: null, points: own }] : [];
  }
  // Every group of a beat, for Tonight: each place with points (its own list) in order, then the beat's.
  function groupsForBeat(beat) {
    const out = list(beat.spots).filter((s) => list(s.points).length).map((s) => ({ key: sceneKeyOf(beat, s), name: s.name, points: s.points }));
    const own = list(beat.points);
    if (own.length) out.push({ key: null, name: out.length ? ANYWHERE : null, points: own });
    return out;
  }
  const openIn = (groups, marks) => groups.reduce((n, g) => n + g.points.filter((p) => isOpen(marks, p)).length, 0);
  const totalIn = (groups) => groups.reduce((n, g) => n + g.points.length, 0);
  // how many points a scene (or a panel, the same key) still has open; 0 for none
  const openCount = (beats, scenes, marks, key) => openIn(groupsForScene(beatFor(beats, scenes, key), key), marks);

  // The one mark action: `d` is a button's dataset (data-pt, or data-ptalt with data-ptkey, and data-beat): page-common's
  // pointMark. Null when the button names no point.
  // A touchpoint's own text is the PC's name and the touch, as the Table Log's line says it (`pcs` is the model's).
  const markAction = (beats, marks, d, pcs) => {
    const a = PC.pointMark(d, { points: marks }, beats);
    if (a && isTp(a.point)) {
      const pc = list(pcs).find((p) => tpKey(p.note) === a.point);
      if (pc) a.text = `${pc.name}: ${pc.touch || ''}`;
    }
    return a;
  };
  // A point's row, the run sheet's markup (page-common's pointRow)
  const rowHtml = (p, beat, marks) => PC.pointRow(p, beat, markOf(marks, p.key));

  // ------------------------------------------------------------------ PCs' touchpoints
  // A PC's touchpoint is a point to land of its own, `tp:<pc note>`: one key per PC per night, so ticked in one scene it
  // shows ticked in every scene that lists it. It is listed where the PC is placed (stands, or is planned), last of all.
  const shortOf = (n) => (root && root.RunSheetFightMath ? root.RunSheetFightMath.shortName(n) : String(n || '').trim().split(/\s+/)[0] || '');
  const tpKey = (note) => `tp:${note}`;
  const isTp = (key) => String(key).startsWith('tp:');
  // `v.here`: the notes of the PCs placed at the scene. A PC with no touchpoint, or not placed, has no row.
  function touchpointsFor(model, v) {
    const here = new Set(list(v && v.here));
    return list(model && model.pcs).filter((p) => here.has(p.note) && (p.touch || p.touchHtml)).map((p) => ({
      key: tpKey(p.note), pc: p.note, name: shortOf(p.name), text: p.touch || '', textHtml: typeof p.touchHtml === 'string' ? p.touchHtml : '',
    }));
  }
  // a touchpoint as a point (words led by the PC's short name), so the run sheet's own row draws it
  const tpPoint = (t) => ({ key: t.key, text: `${t.name}: ${t.text}`, textHtml: `<b>${PC.esc(t.name)}</b> ${t.textHtml || PC.esc(t.text)}` });
  // The one placement rule (stage-details.js asks it too): the scene key a note stands at (a hub's spot, else the beat),
  // and whether a PC is placed at a scene: standing there when it is up, else planned for it.
  function standsAt(model, state, note) {
    const pos = ((state && state.positions) || {})[note];
    if (!pos || pos.off || !pos.beat) return null;
    const b = list(model && model.beats).find((x) => x.key === pos.beat);
    return b && list(b.spots).length > 1 && pos.spot ? pos.spot : pos.beat;
  }
  // the scene not up a note is planned for, if any (putting a scene up spends its plan: stage-state.js spendPlan)
  function plannedAt(state, note) {
    const all = (state && state.scenes) || {};
    const panels = (state && state.panels) || {};
    return Object.keys(all).find((k) => all[k] && list(all[k].pcs).includes(note) && !(panels[k] && panels[k].open === true)) || null;
  }
  const isHere = (model, state, v, note) => (v.up ? standsAt(model, state, note) === v.key : list(v.planned).includes(note));
  const placedHere = (model, state, v) => list(model && model.pcs).map((p) => p.note).filter((n) => isHere(model, state, v, n));
  // The whole Points to land block of a scene: its groups (the beat's own and a hub place's), then the touchpoints of
  // the PCs placed here, last, each led by the PC's short name. `v` is the details view (`key`, `name`, `up`, `planned`).
  function blockHtml(v) {
    const P = root.StagePage;
    const model = P.model();
    const state = P.state() || {};
    const marks = state.points || {};
    const { beat: b, groups } = root.StageScenes.pointGroups(v.key);
    const tps = touchpointsFor(model, { here: placedHere(model, state, v) });
    if (!groups.length && !tps.length) return '';
    const holder = b || { key: '', title: '' };
    const body = groups.map((g) => `${g.name ? `<p class="dpl" data-group="${PC.esc(g.key || '')}">${PC.esc(g.name)}</p>` : ''}<ul class="pts">${g.points.map((p) => rowHtml(p, holder, marks)).join('')}</ul>`).join('')
      + (tps.length ? `<ul class="pts tps">${tps.map((t) => tpRowHtml(t, holder, marks)).join('')}</ul>` : '');
    return `<div class="dpts stgpts" id="dPoints"><p class="lab">Points to land${b && b.title !== v.name ? ` \u00b7 ${PC.esc(b.title)}` : ''}</p>${body}</div>`;
  }
  // The touchpoints still open for the PCs placed at any scene of a beat (Tonight): standing there, or planned there.
  function beatTouchpoints(model, state, beat) {
    const own = (k) => String(k) === beat.key || String(k).split('.spot.')[0] === beat.key;
    const stands = (state && state.positions) || {};
    const scenes = (state && state.scenes) || {};
    const here = list(model && model.pcs).map((p) => p.note).filter((n) => {
      const pos = stands[n];
      if (pos && !pos.off && pos.beat === beat.key) return true;
      return Object.keys(scenes).some((k) => own(k) && scenes[k] && list(scenes[k].pcs).includes(n));
    });
    return touchpointsFor(model, { here });
  }
  const tpRowHtml = (t, beat, marks) => PC.pointRow(tpPoint(t), beat, markOf(marks, t.key)).replace('<li class="', `<li data-tp="${PC.esc(t.pc)}" class="`);

  const api = { standsAt, plannedAt, isHere, placedHere, PT, PT_TITLE, PT_ALT, ANYWHERE, markOf, isOpen, beatFor, groupsForScene, groupsForBeat, openIn, totalIn, openCount, findPoint: PC.findPoint, markAction, rowHtml, touchpointsFor, beatTouchpoints, tpRowHtml, blockHtml, isTp };

  // ------------------------------------------------------------------ in the page: the one click handler
  // Any `.stgpts` list (the details panel's, Tonight's) takes the box, the words and the two buttons here.
  if (root && root.document && root.StagePage) {
    const P = root.StagePage;
    api.mark = (d) => {
      const a = markAction(P.derived().beats, (P.state() || {}).points || {}, d, (P.model() || {}).pcs);
      if (a) P.dispatch(a);
    };
    root.document.addEventListener('click', (e) => {
      const box = e.target.closest && e.target.closest('.stgpts');
      if (!box || e.target.closest('a[data-note]')) return;
      let t = e.target.closest('button[data-pt], button[data-ptalt]');
      if (!t) { const w = e.target.closest('.pt-t'); if (w && w.parentElement) t = w.parentElement.querySelector('button[data-pt]'); }
      if (t) api.mark(t.dataset);
    });
  }
  return api;
}));
