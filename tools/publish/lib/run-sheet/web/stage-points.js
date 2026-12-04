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
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.StagePoints = factory(root);
}(typeof self !== 'undefined' ? self : this, function (root) {
  // the run sheet's own words and symbols for a point's states (gm.js PT, PT_TITLE, PT_ALT)
  const PT = { '': '', landed: '✓', missed: '✗', overtaken: '⊘' };
  const PT_TITLE = { '': 'Not marked. Click: landed ✓', landed: 'Landed ✓. Click: clear', missed: 'Tried and missed ✗. Click: clear', overtaken: 'Overtaken ⊘. Click: clear' };
  const PT_ALT = [['missed', '✗', 'Tried and missed'], ['overtaken', '⊘', 'Overtaken']];
  const ANYWHERE = 'Anywhere here';

  const list = (v) => (Array.isArray(v) ? v : []);
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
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
  function groupsForScene(beat, key) {
    if (!beat) return [];
    const spot = list(beat.spots).find((s) => s.key === key && list(s.points).length);
    const own = list(beat.points);
    if (spot) return [{ key: spot.key, name: spot.name, points: spot.points }].concat(own.length ? [{ key: null, name: ANYWHERE, points: own }] : []);
    return own.length ? [{ key: null, name: null, points: own }] : [];
  }
  // Every group of a beat, for Tonight: each place with points (its own list) in order, then the beat's.
  function groupsForBeat(beat) {
    const out = list(beat.spots).filter((s) => list(s.points).length).map((s) => ({ key: s.key, name: s.name, points: s.points }));
    const own = list(beat.points);
    if (own.length) out.push({ key: null, name: out.length ? ANYWHERE : null, points: own });
    return out;
  }
  const openIn = (groups, marks) => groups.reduce((n, g) => n + g.points.filter((p) => isOpen(marks, p)).length, 0);
  const totalIn = (groups) => groups.reduce((n, g) => n + g.points.length, 0);
  // how many points a scene (or a panel, the same key) still has open; 0 for none
  const openCount = (beats, scenes, marks, key) => openIn(groupsForScene(beatFor(beats, scenes, key), key), marks);

  // the point with this key on this beat (its own or a place's), and the place if it is one
  function findPoint(beat, key) {
    if (!beat) return {};
    const own = list(beat.points).find((x) => x.key === key);
    if (own) return { p: own, sp: null };
    for (const sp of list(beat.spots)) {
      const p = list(sp.points).find((x) => x.key === key);
      if (p) return { p, sp };
    }
    return {};
  }
  // The one mark action: `d` is a button's dataset (data-pt, or data-ptalt with data-ptkey, and data-beat). Null when the
  // button names no point.
  function markAction(beats, marks, d) {
    const key = d && (d.pt || d.ptkey);
    if (!key) return null;
    const beat = list(beats).find((x) => x.key === d.beat) || null;
    const { p, sp } = findPoint(beat, key);
    const cur = markOf(marks, key);
    // the box: unmarked to landed, any mark back to none; a button: its mark, or none when it is already that
    const want = d.pt ? (cur ? '' : 'landed') : (cur === d.ptalt ? '' : d.ptalt);
    return { type: 'mark', point: key, mark: want, beat: d.beat, beatTitle: beat ? (sp ? `${beat.title} · ${sp.name}` : beat.title) : '', text: p ? p.text : '' };
  }

  // A point's row, the run sheet's markup: its box, its words (a click on them takes the box), and the two small buttons.
  const altHtml = (p, beat, st) => `<span class="ptalt">${PT_ALT.map(([m, sym, words]) => `<button type="button" class="mini ${st === m ? 'on' : ''}" data-ptalt="${m}" data-ptkey="${esc(p.key)}" data-ptfocus="${esc(`${p.key}:${m}`)}" data-beat="${esc(beat.key)}" aria-pressed="${st === m}" title="${st === m ? `${words} ${sym}. Click: clear` : `${words} ${sym}`}" aria-label="${words}">${sym}</button>`).join('')}</span>`;
  function rowHtml(p, beat, marks) {
    const st = markOf(marks, p.key);
    return `<li class="${st}"><button class="ptb ${st}" data-pt="${esc(p.key)}" data-beat="${esc(beat.key)}" type="button" title="${esc(PT_TITLE[st])}" aria-label="${esc(PT_TITLE[st])}">${PT[st]}</button><span class="pt-t">${p.textHtml || esc(p.text)}</span>${altHtml(p, beat, st)}</li>`;
  }

  const api = { PT, PT_TITLE, PT_ALT, ANYWHERE, markOf, isOpen, beatFor, groupsForScene, groupsForBeat, openIn, totalIn, openCount, findPoint, markAction, rowHtml };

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
