// The fight on the Stage (Stage fight plan, Tasks 8-10). gm-fight.js stays the only fight code: it reads
// `window.RunSheetPage` once, as it loads, and this file defines it from the Stage's own pieces
// (StagePage: dispatch, model, state, the redraw) and the shared modules (page-common.js: names, faces, links,
// the two-click button, cues and point marks; fight-frame.js: the order's least width, the beside switch, the order /
// panel divider, kept scrolls; side-colours.js). It loads after stage-main.js and before gm-fight.js and gm-tohit.js,
// which push their parts into `RunSheetPage.parts`; one Stage part here calls their hooks and puts what they draw where
// the Stage has room for it:
// - the middle (#fightHost, #side): the order's toolbar, Add, the order in its own scroll, the divider, the acting panel
//   (beside the order once the middle holds the order's least width and the panel's 420 px). While the fight runs (not
//   paused) the details and the divider above them are hidden; the live panels stay, compact, so a take-down is in reach
//   (decision 2, off means off).
// - the right column (#fightPane): the fight's cut, or its whole beat, under a header naming the fight; a Tonight toggle
//   shows Tonight's cards instead (a UI choice, never saved). A note opened from anywhere covers it; its back button
//   returns to it. One chooser decides (window.StageRight).
// - the top of the middle (#fightTop): the PCs in the fight on no panel the players can see (decision 6), the paused
//   strip, and after End fight the after box (statuses still on, Clear all).
// The middle under the order's least width folds the left column, then the right, by the page itself: never saved, held
// until the window is resized (`lauto`, `rauto`); a tab opens its column over the middle (`lover`, `rover`). The fight's
// own split is kept in `stage:layout` as `fight: { acth }`. A test (run-sheet-stage-fight-host.test.js) holds that this
// file defines every RunSheetPage member gm-fight.js and gm-tohit.js read.
(function () {
  'use strict';
  const SP = window.StagePage;
  const RS = window.RunSheetState;
  const SHOW = window.RunSheetShow;
  const PC = window.RunSheetPageCommon;
  const FF = window.RunSheetFightFrame;
  const FM = window.RunSheetFightMath;
  const SC = window.RunSheetSideColours;
  if (!SP || !RS || !PC || !FF) return;
  const $ = (s) => document.querySelector(s);
  const { esc } = SP;
  const NARROW = 1000; // the one-column fight (fight.css's narrow rule): no divider
  const STACKED = 760; // the Stage's own one-column page (stage.css)
  const parts = []; // gm-fight's and gm-tohit's
  const ui = { focus: null, focusGroup: null, pcGroup: null, pane: 'cut', armed: null };
  const H = {
    om: FF.ORDER_FLOOR, pane: null, tonight: false, booted: false, wasFight: null, wasPaused: false,
    held: { l: false, r: false }, opened: { l: false, r: false }, auto: { l: false, r: false },
    acth: null,
  };
  const update = () => SP.render();

  // ------------------------------------------------------------------ the shared pieces, bound to the Stage
  const N = PC.names(() => SP.model());
  const { armBtn, armed } = PC.createArm({ ui, update });
  const cueHTML = (b, a, inWho) => PC.cueHTML(SP.state(), N.nameOf, b, a, inWho);
  // A PC placed nowhere and planned for a scene not up yet (stage-points.js): the crew row's "else planned for" rule. One
  // standing anywhere, or set off (an older save's `off`), is not planned anywhere for the fight.
  function plannedOnly(note) {
    const SPt = window.StagePoints;
    const s = SP.state();
    if (!SPt || !s) return null;
    const pos = (s.positions || {})[note];
    if (pos) return null;
    return SPt.plannedAt(s, note);
  }
  // Where each planned PC is for the crew's join ("+ the crew planned for X"): a note -> group key map, as fight-math's
  // joinRows takes `positions`. Everyone else goes by where they stand (the state's positions).
  function placements() {
    const out = {};
    for (const p of (SP.model() || {}).pcs || []) { const k = plannedOnly(p.note); if (k) out[p.note] = k; }
    return out;
  }
  // The groups the fight reads (its chips, "+ the crew at …"): the panels' groups, and a scene not up yet with a crew
  // planned for it, marked `planned` (it says "planned for", never that they are there: the players' screen shows them
  // nowhere). A scene put up, by ▶ or by Fight here, has spent its plan, so its crew stands there.
  function groups() {
    const out = PC.groups(SP.model(), SP.state());
    for (const p of (SP.model() || {}).pcs || []) {
      const k = plannedOnly(p.note);
      if (!k) continue;
      let g = out.find((x) => x.key === k);
      // a scene taken down with a PC still standing there: a PC planned for it joins with them ("+ … at X" brings both), so
      // the group names them too, each marked planned (`plannedPcs`), never as standing there
      if (g && !g.planned) { g.pcs.push(p.note); g.plannedPcs = (g.plannedPcs || []).concat(p.note); continue; }
      if (!g) {
        const dot = k.indexOf('.');
        g = { key: k, beat: dot > 0 ? k.slice(0, dot) : k, spot: dot > 0 ? k : null, pcs: [], planned: true };
        out.push(g);
      }
      g.pcs.push(p.note);
    }
    return out;
  }
  // a panel's name for the GM: the beat's title (and a hub's place), else the Stage's own name for a scene made at the table
  function groupLabel(key, d = SP.derived()) {
    const l = PC.groupLabel(key, d);
    return l === key && window.StageScenes ? window.StageScenes.name(key) : l;
  }
  function applySides() {
    if (!SC) return;
    let el = document.getElementById('sideVars');
    if (!el) { el = document.createElement('style'); el.id = 'sideVars'; document.head.appendChild(el); }
    el.textContent = SC.sideCss(SC.readChoice((SP.model() || {}).sideColours));
  }

  function sideColoursHeard(data) {
    const m = SP.model();
    const c = SC && SC.readChoice(data);
    if (m && c) { m.sideColours = c; applySides(); }
  }
  function rowBoxHeard(on) {
    const m = SP.model();
    if (!m || typeof on !== 'boolean' || Boolean(m.rowDamageBox) === on) return;
    for (const p of parts) if (p.rowBoxChanged) p.rowBoxChanged(on);
    m.rowDamageBox = on;
    update();
  }

  // ------------------------------------------------------------------ the right column: one chooser
  // A note opened from anywhere covers the rest; then the fight's pane (unless the GM asked for Tonight); then Tonight.
  function applyRight() {
    const pane = $('#fightPane');
    const cards = $('#cards');
    const nv = $('#noteView');
    const noteOpen = Boolean(nv && !nv.hidden);
    const fight = Boolean(H.pane);
    if (pane) pane.hidden = noteOpen || !fight || H.tonight;
    if (cards) cards.hidden = noteOpen || (fight && !H.tonight);
    const lab = $('#rlab');
    if (lab) { lab.textContent = fight ? `⚔ ${H.pane.title}` : 'Tonight'; lab.classList.toggle('fightlab', fight); }
    const tg = $('#rTonight');
    if (tg) {
      tg.hidden = !fight || noteOpen;
      tg.textContent = H.tonight ? '⚔ The fight' : 'Tonight';
      tg.setAttribute('aria-pressed', String(H.tonight));
      tg.title = H.tonight ? 'Back to the fight\'s cut' : 'Show Tonight\'s cards; the fight keeps running';
    }
    const back = $('#nvBack');
    if (back) back.textContent = fight && !H.tonight ? '← The fight' : '← Tonight';
  }
  window.StageRight = { apply: applyRight };

  // ------------------------------------------------------------------ the fight's pane on the right
  function paneHTML(pane, d) {
    const v = ui.pane === 'beat' ? 'beat' : 'cut';
    const fb = d.beats.find((b) => b.key === pane.beat);
    const mb = (SP.model().beats || []).find((b) => b.key === pane.beat);
    // the column's header names the fight: a bar only for the way back from the whole beat
    if (v === 'beat' && fb && mb && window.StageRead && window.StageRead.beatBody) {
      const bar = `<div class="rbar"><span class="t">⚔ ${esc(pane.title)}</span><button type="button" id="paneCut" data-pane="cut">Cut it down</button></div>`;
      const before = parts.map((p) => (p.beforeBeat ? p.beforeBeat(fb) || '' : '')).join('');
      return `${bar}${before}<div class="beatfull"><h3>${esc(fb.title)}</h3>${window.StageRead.beatBody(mb)}</div>`;
    }
    return pane.cut;
  }
  // The pane brought to its top (Fight, Resume, Cut it down); true when the right column shows the fight's pane.
  function paneTop() {
    if (!H.pane) return false;
    const r = $('#right');
    if (r) r.scrollTop = 0;
    return !($('#fightPane') || {}).hidden;
  }

  // ------------------------------------------------------------------ the fight's layout
  const px = (v) => { const n = parseFloat(v); return Number.isFinite(n) ? n : 0; };
  // The middle's room for #side with the left and right columns open or folded (the grid less the open columns and the
  // middle's padding, 40 px beside a folded column), and the folds as they stand now (the GM's, or the page's held ones).
  function roomNow() {
    const grid = $('#grid');
    const cs = getComputedStyle(grid);
    const lw = px(cs.getPropertyValue('--lw')) || 290;
    const rw = px(cs.getPropertyValue('--rw')) || 320;
    const gw = grid.clientWidth;
    const room = (l, r) => gw - (l ? 0 : lw) - (r ? 0 : rw) - (l ? 40 : 14) - (r ? 40 : 14);
    return { room, l: grid.classList.contains('lfold') || (H.held.l && !H.opened.l), r: grid.classList.contains('rfold') || (H.held.r && !H.opened.r) };
  }
  // Whether the order's least width `om` fits the fight as it is laid out now: no column would fold for it and the panel
  // stays beside the order or under it as it is.
  function fitsAsIs(om) {
    const { room, l, r } = roomNow();
    const side = $('#side');
    const border = side.offsetWidth - side.clientWidth;
    const w = side.getBoundingClientRect().width - border;
    return room(l, r) >= om && FF.beside(w, om - border).beside === FF.beside(w, H.om - border).beside;
  }
  // A short middle (notices in the bar take from it, --noteh) shrank the order below its toolbar plus its rows' least
  // height (68 px, fight.css), and its last rows ran on under the acting panel's divider, where a click met the divider.
  // The order is held at that least height; its toolbar's own size changes (a wrap, the quick figures box) re-measure it.
  const ORDER_ROWS_MIN = 68;
  let topSeen = null;
  const topWatch = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(() => holdOrder());
  function holdOrder() {
    const fo = $('#fightHost .fview .fo');
    const top = fo && fo.querySelector('.fotop');
    if (!top) return;
    if (topWatch && top !== topSeen) { topWatch.disconnect(); topWatch.observe(top); topSeen = top; }
    fo.style.minHeight = '';
    const cs = getComputedStyle(fo);
    const least = Math.ceil(top.getBoundingClientRect().height + parseFloat(cs.paddingTop) + parseFloat(cs.paddingBottom) + ORDER_ROWS_MIN);
    if (least > (parseFloat(cs.minHeight) || 0)) fo.style.minHeight = `${least}px`;
  }
  function applyLayout() {
    const host = $('#fightHost');
    const grid = $('#grid');
    if (!host || !grid) return;
    const fighting = !host.hidden;
    FF.applySplit(host, fighting ? H.acth : null);
    if (fighting) holdOrder();
    H.auto = { l: false, r: false };
    if (!fighting || window.innerWidth <= STACKED) {
      H.held = { l: false, r: false };
      H.opened = { l: false, r: false };
      for (const c of ['lauto', 'rauto', 'lover', 'rover']) grid.classList.remove(c);
      host.classList.remove('beside');
      return;
    }
    // the GM's own folds stay his; the page folds the left, then the right, while the middle is under the order's least
    // width, and holds them until the window is resized (#897 g, ruling R5). Never saved.
    const lf = grid.classList.contains('lfold');
    const rf = grid.classList.contains('rfold');
    const { room, l: l0, r: r0 } = roomNow();
    let l = l0;
    let r = r0;
    if (room(l, r) < H.om && !l && !H.opened.l) { l = true; H.auto.l = true; }
    if (room(l, r) < H.om && !r && !H.opened.r) { r = true; H.auto.r = true; }
    H.held.l = H.held.l || H.auto.l;
    H.held.r = H.held.r || H.auto.r;
    grid.classList.toggle('lauto', !lf && H.held.l);
    grid.classList.toggle('rauto', !rf && H.held.r);
    grid.classList.toggle('lover', !lf && H.held.l && H.opened.l);
    grid.classList.toggle('rover', !rf && H.held.r && H.opened.r);
    // the acting panel beside the order once #side holds the order's least width and the panel's working width
    const side = $('#side');
    const border = side.offsetWidth - side.clientWidth;
    const { beside, ordw } = FF.beside(side.getBoundingClientRect().width - border, H.om - border);
    host.classList.toggle('beside', beside);
    host.style.setProperty('--ordw', `${ordw}px`);
  }
  // a tab opening a column the page folded: over the middle; its Fold closes it again (never a saved fold). Capture: the
  // Stage's own fold buttons (stage-layout.js) would otherwise save a fold the GM never made.
  document.addEventListener('click', (ev) => {
    const grid = $('#grid');
    const t = grid && ev.target.closest && ev.target.closest('#lunfold, #runfold, #lfold, #rfold');
    if (!t) return;
    const side = t.id === 'lunfold' || t.id === 'lfold' ? 'l' : 'r';
    if (!grid.classList.contains(`${side}auto`)) return;
    ev.stopPropagation();
    H.opened[side] = t.id === 'lunfold' || t.id === 'runfold';
    applyLayout();
    SP.probe();
  }, true);
  window.addEventListener('resize', () => { H.held = { l: false, r: false }; H.opened = { l: false, r: false }; H.nameMax = null; if (SP.state()) update(); });
  // The order / panel divider (fight-frame.js): its height kept in the Stage's own layout key, `stage:layout`, as `fight`
  {
    const kept = window.StageLayout && window.StageLayout.getPart('fight');
    if (kept && typeof kept.acth === 'number' && Number.isFinite(kept.acth)) H.acth = kept.acth;
  }
  FF.bindOrderSplit({
    set: (h) => { H.acth = h; },
    save: () => { if (window.StageLayout) window.StageLayout.setPart('fight', H.acth == null ? null : { acth: H.acth }); },
    apply: () => { applyLayout(); SP.probe(); },
    narrow: () => window.innerWidth <= NARROW,
  });

  function layoutProbe() {
    const box = (el) => (el ? el.getBoundingClientRect() : null);
    const r = (v) => (v == null ? null : Math.round(v));
    const grid = $('#grid');
    const pb = box($('#fightPane'));
    return {
      // the Stage's own first: gm-fight's probe puts this under `layout`, where the Stage's tests read lfold and the rest
      ...(window.StageLayout ? window.StageLayout.probe() : {}),
      middleW: r(box($('#middle')).width), sideW: r(box($('#side')).width), orderMin: H.om,
      beside: $('#fightHost').classList.contains('beside'), acth: H.acth,
      auto: { l: grid.classList.contains('lauto'), r: grid.classList.contains('rauto') },
      over: { l: grid.classList.contains('lover'), r: grid.classList.contains('rover') },
      // the widest name's reserve kept since the running fight's Start (#side's names are cut to it where a wider one will not fit)
      nameMax: H.nameMax == null ? null : r(H.nameMax),
      paneTop: r(($('#right') || {}).scrollTop),
      paneBox: pb && pb.width ? { top: r(pb.top), bottom: r(pb.bottom), left: r(pb.left), right: r(pb.right) } : null,
    };
  }

  // ------------------------------------------------------------------ the seam gm-fight.js reads (once, as it loads)
  window.RunSheetPage = {
    dispatch: (a) => SP.dispatch(a),
    nextId: () => SP.nextId(),
    model: () => SP.model(),
    state: () => SP.state(),
    derived: () => SP.derived(),
    getJson: (u) => SP.getJson(u),
    note: (t, o) => SP.note(t, o),
    probe: () => SP.probe(),
    esc,
    ui,
    // the focus-keeping redraw (redraw.js, through stage-main.js)
    render: update,
    drawing: () => SP.drawing(),
    pressing: () => SP.pressing(),
    focusTo: (k) => SP.focusTo(k),
    parts,
    armBtn, armed, link: N.link, face: N.face, nameOf: N.nameOf, unmaskOf: N.unmaskOf, isUnmasked: N.isUnmasked,
    cueHTML, ptAltHTML: PC.ptAltHTML, PT_TITLE: PC.PT_TITLE,
    groups, groupLabel, placements,
    paneTop,
    layoutProbe,
    orderMin: () => H.om,
  };

  // ------------------------------------------------------------------ the Stage part that draws the fight
  const lastFight = () => { const fs = SP.state().fights || []; return fs[fs.length - 1] || null; };
  // Decision 6: a ticked PC on a panel that is down is on no screen. Said on the GM's view only (page-common.js).
  const stranded = () => PC.stranded(SP.model(), SP.state(), { fightGroupKeys: FM && FM.fightGroupKeys, nameOf: N.nameOf, label: (k) => groupLabel(k) });
  // The top of the middle: the stranded note while a fight runs; paused, the strip; with no fight, the after box (the
  // fight's beat's, when that beat is in the Plan: gm-fight's beforeBeat, as / draws it above the beat).
  function topHTML(d) {
    const f = SP.state().fight;
    const note = f ? stranded().html : '';
    // running, sheetTop is the cut, which is the right column's
    let h = f && !f.paused ? '' : parts.map((p) => (p.sheetTop ? p.sheetTop(d) || '' : '')).join('');
    if (!h && !f) {
      const lf = lastFight();
      const b = lf && d.beats.find((x) => x.key === lf.beat);
      if (b) h = parts.map((p) => (p.beforeBeat ? p.beforeBeat(b) || '' : '')).join('');
    }
    return note + h;
  }
  // the scene a fight was started from (or its beat's scene), when the Stage lists it
  const sceneOfFight = (f) => {
    const S = window.StageScenes;
    if (!f || !S) return null;
    for (const k of [f.scene, f.beat]) if (k && (S.model(k) || S.scene(k))) return k;
    return null;
  };
  const live = (k) => { const el = k && document.querySelector(k); return el && el.offsetParent !== null ? k : null; };
  const lost = () => { const a = document.activeElement; return !a || a === document.body || !a.isConnected || a.offsetParent === null; };
  // Focus after the fight changes under the GM (Pause, Resume, End, from here or another window): a live control, never
  // the page. Only when focus is on nothing: a GM typing elsewhere keeps his place.
  function refocus(keys) {
    setTimeout(() => {
      if (!lost()) return;
      const k = keys().find(live);
      if (k) SP.focusTo(k);
    }, 0);
  }

  SP.parts.push({
    name: 'stage-fight-host',
    // the redraw keeps focus on the fight's controls by these (redraw.js reads each part's), and owes them the release
    get focusAttrs() { return [].concat(...parts.map((p) => p.focusAttrs || [])); },
    afterPress() { for (const p of parts) if (p.afterPress) p.afterPress(); },
    onModel() { applySides(); },
    render() {
      const d = SP.derived();
      const f = SP.state().fight;
      // both every time: each has its own work (a new fight's id, a lost damage box)
      let sideH = null;
      for (const p of parts) if (p.side) { const h = p.side(); if (sideH == null && h != null) sideH = h; }
      let pane = null;
      for (const p of parts) if (p.pane) { const x = p.pane(d); if (!pane && x) pane = x; }
      const fighting = sideH != null;
      const host = $('#fightHost');
      $('#middle').classList.toggle('fighting', fighting);
      host.hidden = !fighting;
      const keptScroll = FF.keepScroll();
      const right = $('#right');
      const rTop = right ? right.scrollTop : 0;
      const hadPane = Boolean(H.pane);
      $('#side').innerHTML = fighting ? sideH : '';
      H.pane = pane;
      if (!pane) { H.tonight = false; ui.pane = 'cut'; }
      const fp = $('#fightPane');
      fp.innerHTML = pane ? paneHTML(pane, d) : '';
      for (const a of fp.querySelectorAll('a[data-pane]')) { a.tabIndex = 0; a.setAttribute('role', 'button'); }
      const hadAfter = Boolean(document.querySelector('#afterFight'));
      $('#fightTop').innerHTML = topHTML(d);
      applyRight();
      keptScroll();
      if (pane && hadPane && right) right.scrollTop = rTop;
      // A name reserves its whole width up to the system's cap (CoC 10 rem, else 14) wherever that fits. From Start, a
      // name added mid-fight that would need more room than the fight has (a column folding, the panel leaving the
      // order's side) reserves no more than the widest name had: it is cut in its row, its number kept in view
      // (gm-fight.js nameParts), never given room that moves the split (#897 g: the columns fold at Fight, never
      // mid-fight). A new fight or a resize measures afresh.
      const measured = {};
      let om = fighting ? FF.orderMin(d, parts, $('#side'), null, measured) : FF.ORDER_FLOOR;
      const started = fighting && f && f.started;
      if (!started) H.nameFor = null;
      else if (H.nameFor !== f.id || H.nameMax == null) { H.nameFor = f.id; H.nameMax = measured.name || null; }
      else if (om <= H.om || fitsAsIs(om)) H.nameMax = Math.max(H.nameMax, measured.name || 0);
      else om = FF.orderMin(d, parts, $('#side'), H.nameMax);
      H.om = om;
      applyLayout();
      for (const p of parts) if (p.afterLayout) p.afterLayout();

      const paused = Boolean(f && f.paused);
      // Pause brings the details back, the fight's scene selected; focus to Resume
      if (paused && !H.wasPaused) {
        const k = sceneOfFight(f);
        if (k && window.StageScenes.selected() !== k) setTimeout(() => window.StageScenes.select(k), 0);
        refocus(() => ['#fResume']);
      }
      // Resume (or a page that hears another window's Resume): the cut at its top, focus on the fight's live control
      if (f && !paused && H.wasPaused) {
        paneTop();
        refocus(() => [parts.map((p) => p.bootFocus && p.bootFocus()).find(Boolean), '#fNext']);
      }
      // After End: the after box's Clear all, else the fight's scene in Scenes; never the page, never Fight
      if (!f && H.wasFight) {
        const k = sceneOfFight(H.wasFight);
        refocus(() => ['#fAfterAll', k ? `#scenes [data-sel="${CSS.escape(k)}"]` : null, '#findIn']);
      }
      // Clear all (or the last ✕) empties the after box: the last fight's scene in Scenes, never the page
      if (!f && hadAfter && !document.querySelector('#afterFight')) {
        const lf = lastFight();
        const k = lf ? sceneOfFight(lf) : null;
        refocus(() => [k ? `#scenes [data-sel="${CSS.escape(k)}"]` : null, '#findIn']);
      }
      H.wasPaused = paused;
      H.wasFight = f || null;
      // a page loaded with a fight running: focus on its live control, never the page. Only the first draw with the state
      // in hand: a fight started here later is not a load (fix wave FV, C7: this queued Start over the blank row's box
      // that Fight here had just focused)
      if (!H.booted && SP.state()) {
        H.booted = true;
        if (fighting && lost()) {
          const k = parts.map((p) => p.bootFocus && p.bootFocus()).find(Boolean);
          if (k) setTimeout(() => SP.focusTo(k), 0);
        }
      }
    },
    onEvent(name, data) {
      // another window turned the rows' damage box on or off (#916), as gm.js hears it
      if (name === 'row-damage-box') rowBoxHeard(data.on);
      // every hello carries the vault's settings: one changed while this page was cut off is applied as its event would
      // have been. A hello with none (the vault's settings could not be read) changes nothing.
      if (name === 'hello' && data && data.settings) {
        if (data.settings.sideColours !== undefined) sideColoursHeard(data.settings.sideColours);
        rowBoxHeard(data.settings.rowDamageBox);
      }
    },
    probe() {
      const out = {};
      // gm-fight's and gm-tohit's own (their `layout` carries the Stage's, spread first by layoutProbe)
      for (const p of parts) if (p.probe) { try { Object.assign(out, p.probe()); } catch (e) { out.probeError = String((e && e.message) || e); } }
      const st = SP.state();
      return {
        ...out,
        stageFight: {
          fighting: !$('#fightHost').hidden, pane: Boolean(H.pane), paneShown: !$('#fightPane').hidden, cardsShown: !$('#cards').hidden,
          tonight: H.tonight, view: ui.pane, label: ($('#rlab') || {}).textContent || null,
          top: Array.from($('#fightTop').children, (e) => e.id || e.className),
          stranded: st && st.fight ? stranded().html.replace(/<[^>]+>/g, '') : '',
        },
      };
    },
  });

  // The fight's clicks: gm-fight's and gm-tohit's own for anything inside the fight's mounts; then the cut's way to the
  // whole beat and back, its points (page-common's mark, the one / sends), and the stranded Move. A link to a note is the
  // Find part's (stage-find.js): it opens on the right, over the cut.
  document.addEventListener('click', (ev) => {
    const inFight = ev.target.closest && ev.target.closest('#fightHost, #fightPane, #fightTop, #tohitDlg');
    if (inFight) {
      if (ev.target.closest('a[data-note]')) return;
      for (const p of parts) if (p.click && p.click(ev)) return;
      let t = ev.target.closest('button, a[data-pane]');
      if (!t) t = PC.pointButton(ev.target);
      if (!t || t.disabled) return;
      const d = t.dataset;
      if (d.pane) { ui.pane = d.pane; update(); paneTop(); SP.probe(); return; }
      // the note goes with them: focus to the fight's next step, never the page
      if (d.strandMove) { const a = stranded().action; if (a) { SP.dispatch(a); SP.focusTo(['#fNext', '#fPause'].find((k) => document.querySelector(k))); } return; }
      // none of the fight's panels up (fix wave FV, C2): its scene back up by the scene row's own ▶ (StageScenes.putUp)
      if (d.strandUp) {
        const { putBack: k, regroup } = stranded();
        if (k === d.strandUp && window.StageScenes) { window.StageScenes.putUp(k); if (regroup) SP.dispatch(regroup); SP.focusTo(['#strandMove', '#fNext', '#fPause'].find((x) => document.querySelector(x))); }
        return;
      }
      const a = PC.pointMark(d, SP.state(), SP.derived().beats);
      if (a) SP.dispatch(a);
      return;
    }
    const tg = ev.target.closest && ev.target.closest('#rTonight');
    if (tg) { H.tonight = !H.tonight; applyRight(); if (!H.tonight) paneTop(); SP.probe(); }
  });
  // Enter on the cut's "full beat ↓" (a link with no address) does what a click does
  document.addEventListener('keydown', (ev) => {
    const t = ev.target;
    if (ev.key !== 'Enter' || ev.isComposing || !t.closest || !t.closest('#fightPane') || !t.matches('a[data-pane]')) return;
    ev.preventDefault();
    ui.pane = t.dataset.pane;
    update();
    paneTop();
    SP.probe();
  });
}());
