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
// The mark is the run sheet's own (gm.js's points click handler): the box takes unmarked to landed and any mark to none; a
// small button its mark, or none when it is already that. A hub place's point says its place in the row's title
// (`Beat · Place`), as state.js's derive does for the Table Log.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(null);
  else root.StagePoints = factory(root);
}(typeof self !== 'undefined' ? self : this, function (root) {
  // the run sheet's own marks, words and row (page-common.js): one source for `/` and the Stage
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
  const sceneKeyOf = (beat, s) => (list(beat.spots).length > 1 ? s.key : beat.key);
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
  // pointMark, the one `/` sends too. Null when the button names no point.
  const markAction = (beats, marks, d) => PC.pointMark(d, { points: marks }, beats);
  // A point's row, the run sheet's markup (page-common's pointRow)
  const rowHtml = (p, beat, marks) => PC.pointRow(p, beat, markOf(marks, p.key));

  const api = { PT, PT_TITLE, PT_ALT, ANYWHERE, markOf, isOpen, beatFor, groupsForScene, groupsForBeat, openIn, totalIn, openCount, findPoint: PC.findPoint, markAction, rowHtml };

  // ------------------------------------------------------------------ in the page: the one click handler
  // Any `.stgpts` list (the details panel's, Tonight's) takes the box, the words and the two buttons here.
  if (root && root.document && root.StagePage) {
    const P = root.StagePage;
    api.mark = (d) => {
      const a = markAction(P.derived().beats, (P.state() || {}).points || {}, d);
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
