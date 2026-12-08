// The players' screen in the Stage panel (the top of the middle), a part of stage-main.js (#screen). It is their screen,
// not a likeness: the players' own renderer (players/render.js) and stylesheet (players/players.css) in a frame of their
// 1600 x 900, scaled to fit the room the divider leaves. Live, it is what they see now. With a scene chosen that is not
// up, it is the screen as it will be once ▶ puts it up: the server runs the page's own ▶ actions on a copy of the state and
// builds the players' view from it (POST /api/stage/asif, nothing kept), and that scene's panel is drawn dashed beside the
// live ones, "Not on their screen yet". The label above says "Building: <scene>. + adds to it." meanwhile.
//
// Over each panel lies the GM's own layer (#panels, never part of what the players are sent), the Stage prototype's tile
// controls on the real panel:
// - a click on the panel selects its scene; the selected one carries "Details below ↓";
// - Fight (the scene's fight, stage-fight.js), or "In the fight" on a panel the running fight shows on; Take down on
//   every live one (mid-fight too: off means off), ▶ Put it up on the dashed one;
// - the panel's name: a click renames it (Enter saves, Esc cancels);
// - on each face the players' screen draws (on the selected panel, and on another under the pointer), two small buttons
//   placed over that face: × (off the scene) and ⤢ (over everything, stage-overlay.js's decision: disabled when the
//   players' view refuses it). The layer draws no face of its own: the players' faces are the faces;
// - the scene's package down the right edge: a click shows a picture over everything, or reads a paper; × on hover takes
//   it out of the scene;
// - on the selected panel, "+ Planned for this beat (n)": the beat's planned people not in the scene yet, one pick each;
// - no picture behind it: the place's name in large type across it.
// Under the screen, while fewer than four panels are up, a dashed "+ New panel: find a place" opens Find.
(function () {
  'use strict';
  const P = window.StagePage;
  const R = window.RunSheetPlayersRender;
  const W = 1600;
  const H = 900;
  const MAX_PANELS = 4;
  const esc = P.esc;
  const encodePath = (p) => String(p).split('/').map(encodeURIComponent).join('/');
  const picUrl = (p) => `/vault/${encodePath(p)}`;
  // the outlines, inside the frame (its own document): sized for the players' 1600 x 900, shrunk with it
  const CSS = '.panel.pending{outline:8px dashed #e7a65a;outline-offset:-8px}'
    + '.panel.sel{outline:8px solid #e7a65a;outline-offset:-8px}';
  const UI = { keys: [], gm: [], at: -1, pending: false, last: null, drawn: '', layer: '', ticket: 0, timer: 0, renaming: null, waiting: 0, pressed: false, pressT: 0, rows: [] };
  const $ = (s) => document.querySelector(s);
  const M = () => P.model() || {};
  const S = () => P.state() || {};
  const SC = () => window.StageScenes;
  const OV = () => window.StageOverlay;
  const info = (n) => (window.StageDetails ? window.StageDetails.info(n) : { name: P.nameOf(n), portrait: null, keeper: true, sure: false });

  // The frame, written once (and again if the browser gave it a fresh document): the players' stylesheet and the outlines.
  // The GM's layer lies over it in the page's own document, so a click never reaches the frame.
  function frame(host) {
    let box = host.querySelector('.scrbox');
    if (!box) {
      host.innerHTML = '<div class="scrbox"><iframe class="scr" title="The players\' screen" tabindex="-1"></iframe><div class="gml" id="panels"></div><div class="gmnote" id="gmNote" hidden></div></div><div class="gmnew" id="gmNew"></div>';
      box = host.querySelector('.scrbox');
    }
    const f = box.querySelector('iframe');
    const d = f.contentDocument;
    if (d && !d.getElementById('screen')) {
      d.open();
      d.write(`<!doctype html><html><head><link rel="stylesheet" id="pcss" href="/players/players.css"><style>${CSS}</style></head><body><main id="screen"></main></body></html>`);
      d.close();
      UI.drawn = '';
      UI.layer = '';
      // the panels take their places only once the players' stylesheet is in: the layer is measured again then
      const css = d.getElementById('pcss');
      if (css) css.addEventListener('load', () => { UI.layer = ''; paint(); });
    }
    return { box, f, d };
  }
  // As wide as the middle, and no taller than the Stage panel's room (the divider sets it) less the lines above and below
  function fit(host, box, f) {
    const top = $('#stageTop');
    let used = 0;
    if (top) for (const el of top.children) if (el !== host && !el.hidden) used += el.getBoundingClientRect().height + 10;
    const nw = $('#gmNew');
    if (nw && !nw.hidden) used += nw.getBoundingClientRect().height + 6;
    const room = top ? top.clientHeight : NaN;
    const wide = host.getBoundingClientRect().width || W / 4;
    const w = Number.isFinite(room) && room > 0 ? Math.max(160, Math.min(wide, ((room - used) * W) / H)) : wide;
    box.style.width = `${Math.round(w)}px`;
    box.style.height = `${Math.round((w * H) / W)}px`;
    f.style.transform = `scale(${w / W})`;
    return w / W;
  }
  function paint() {
    const host = $('#screen');
    if (!host) return;
    // the frame stands at its full size from the first redraw, before the server's first answer: drawn only once that
    // came, it pushed Focus Detail down under a click already on its way (a Point to land ticked just as its scene was chosen)
    const { box, f, d } = frame(host);
    newPanel();
    const scale = fit(host, box, f);
    const scr = d && d.getElementById('screen');
    if (!scr || !UI.last) return;
    const { view, pics } = UI.last;
    // the view names its pictures by id; on the GM's own page they are the vault's files (the players' route never serves these)
    const html = R.renderPlayers(view).replace(/\/players\/pic\/([0-9a-f]{20})/g, (m, id) => (pics && pics[id] ? `/vault/${encodePath(pics[id])}` : m));
    const sig = `${html}|${UI.at}|${UI.pending}`;
    if (sig !== UI.drawn) {
      UI.drawn = sig;
      scr.innerHTML = html;
      const ps = scr.querySelectorAll('.panel:not(.ordp)');
      if (UI.at >= 0 && ps[UI.at]) ps[UI.at].classList.add(UI.pending ? 'pending' : 'sel');
      host.dataset.pending = UI.pending && UI.at >= 0 ? UI.keys[UI.at] : '';
    }
    // The GM's chip row has a row of its own at the top of each panel (#1033): a transparent border, which the players'
    // fitPanels leaves out of the room it fits the faces into, so no chip lies over a portrait. Its height is what the
    // chips measured last time (layer, below); it depends on the panel's width alone, so it settles after one more draw. A trade, on purpose: the GM's preview fits
    // its faces into less room than the players' screen has, so its faces can be a little smaller there.
    // On a very short panel the row takes at most a third of it, so the faces always keep the rest (a wrapped row may
    // then lie over their tops: better than no faces at all).
    [...scr.querySelectorAll('.panel:not(.ordp)')].forEach((p, i) => {
      p.style.borderTop = '';
      const room = Math.round(Math.min(UI.rows[i] / scale, p.getBoundingClientRect().height / 3));
      if (UI.rows[i] && room > 0) p.style.borderTop = `${room}px solid transparent`;
    });
    R.fitPanels(scr);
    layer(box, scr, scale);
    notice(box, view);
  }
  // A notice put up from End of night is on their screen as a card over the panels (the frame draws it, as they see it);
  // here is its own take-down, so the GM need not reopen End of night to end it (#1035)
  function notice(box, view) {
    const el = box.querySelector('#gmNote');
    if (!el) return;
    const up = Boolean(view && view.reminder && view.reminder.text);
    const h = up ? '<span>A notice is on their screen</span><button type="button" class="pill" data-remind-down="1" title="Take the notice off the players\' screen">Take it down</button>' : '';
    if (el.innerHTML !== h) el.innerHTML = h;
    el.hidden = !up;
  }

  // ------------------------------------------------------------------ the GM's layer
  const isPc = (n) => (M().pcs || []).some((x) => x.note === n);
  const isComp = (n) => (M().companions || []).some((x) => x.note === n);
  // the scene's own lists as the table has them, else as prep planned them (as the details read them)
  function sceneOf(key) {
    const c = SC().scene(key);
    const m = SC().model(key);
    const uniq = (xs) => [...new Set(xs.filter((x) => typeof x === 'string' && x))];
    return {
      people: c ? (c.people || []).slice() : uniq(((m && m.people) || []).map((x) => x.note)),
      things: c ? (c.things || []).slice() : uniq([].concat((m && m.things) || [], (m && m.maps) || [], (m && m.handouts) || [])),
      m,
    };
  }
  // The beat's planned people not in the scene yet (prototype: plannedMissing): a hub's place shares its beat's list
  function plannedMissing(key) {
    const sc = sceneOf(key);
    const beat = sc.m && sc.m.beat ? (M().beats || []).find((b) => b.key === sc.m.beat) : null;
    if (!beat) return [];
    const on = new Set(sc.people);
    return [...new Set((beat.who || []).map((w) => w.note).filter((n) => n && !on.has(n) && !isPc(n) && !isComp(n)))];
  }
  // ⤢ as the players' view decides it: up now (a click takes it down), allowed, waiting, or refused with why
  function showBtn(pic, note, cls) {
    const O = OV();
    if (!O || !pic) return '';
    const up = O.isUp(pic, note);
    const d = up ? { state: 'ok' } : O.decision(pic, note);
    if (!d) UI.waiting += 1;
    const ok = Boolean(d && d.state === 'ok');
    const title = up ? 'Over everything on the players\' screen now: click to take it down'
      : !d ? 'Checking whether the players may see this…'
        : ok ? 'Show over everything on the players\' screen' : `Not shown to the players: ${d.why}`;
    return `<button type="button" class="${cls}${up ? ' on' : ''}" data-gmshow="${esc(pic)}"${note ? ` data-note="${esc(note)}"` : ''} aria-pressed="${up}"${ok ? '' : ' disabled'} title="${esc(title)}" aria-label="${esc(title)}">⤢</button>`;
  }
  // The GM's two buttons on one of the players' own faces (the frame draws the face; the layer draws no face of its own):
  // × at its top right takes the person out of the scene, ⤢ at its top left shows their picture over everything. `r`: the
  // face's box on the layer, in page pixels.
  function face(key, n, kind, r) {
    const i = info(n);
    const pic = i.portrait || null;
    const name = String(i.name || P.nameOf(n));
    const st = `left:${Math.round(r.left)}px;top:${Math.round(r.top)}px;width:${Math.round(r.width)}px;height:${Math.round(r.height)}px`;
    return `<div class="gface${kind === 'pc' ? ' pc' : ''}" data-face="${esc(n)}" style="${st}">`
      + `<button type="button" class="x" data-gmoff="${esc(n)}" data-key="${esc(key)}" data-kind="${kind}" title="Take ${esc(name)} off the scene" aria-label="Take ${esc(name)} off">×</button>${showBtn(pic, n, 'sh')}</div>`;
  }
  // Each face the players' panel draws, with the note behind it (the server's `tiles`, in the panel's drawing order: its PCs,
  // then the party's companions, then its people) and its picture's box on the layer. A face with no note (a fight's tile
  // by name alone) gets no buttons.
  function facesOn(p, g, scale) {
    const t = g.tiles || { pcs: [], party: [], people: [] };
    const pr = p.getBoundingClientRect();
    const box = (el) => {
      const f = el.querySelector('.face') || el;
      const r = f.getBoundingClientRect();
      return { left: (r.left - pr.left) * scale, top: (r.top - pr.top) * scale, width: r.width * scale, height: r.height * scale };
    };
    const out = [];
    const crew = [...t.pcs.map((n) => [n, 'pc']), ...t.party.map((n) => [n, 'party'])];
    [...p.querySelectorAll('.pcs > .tile')].forEach((el, k) => { if (crew[k]) out.push({ n: crew[k][0], kind: crew[k][1], r: box(el) }); });
    [...p.querySelectorAll('.ppl > .tile')].forEach((el, k) => { const n = t.people[k]; if (n) out.push({ n, kind: 'person', r: box(el) }); });
    return out;
  }
  function pack(key) {
    const items = sceneOf(key).things.map((n) => {
      const i = info(n);
      const pic = i.portrait || (/\.(jpe?g|png|webp|gif|svg|avif)$/i.test(n) ? n : null);
      const name = String(i.name || '').replace(/_/g, ' ');
      const d = pic && OV() ? (OV().isUp(pic, n) ? { state: 'ok' } : OV().decision(pic, n)) : null;
      const show = Boolean(d && d.state === 'ok');
      const inner = pic ? `<img src="${esc(picUrl(pic))}" alt="">` : '<span class="doc">📄</span>';
      const btn = show
        ? `<button type="button" class="pkb" data-gmshow="${esc(pic)}" data-note="${esc(n)}" title="${esc(name)}: show over everything" aria-label="Show ${esc(name)} over everything">${inner}</button>`
        : `<a href="#" class="pkb" data-note="${esc(n)}" title="${esc(name)}: read it" aria-label="Read ${esc(name)}">${inner}</a>`;
      return `<div class="pk">${btn}<button type="button" class="pkx" data-gmpkx="${esc(n)}" data-key="${esc(key)}" title="Take ${esc(name)} out of the scene" aria-label="Take ${esc(name)} out of the scene">×</button></div>`;
    }).join('');
    return items ? `<div class="pack">${items}</div>` : '';
  }
  // `cap`: the players' own place-name strip at the panel's foot, its height in page pixels (0: none, a withheld or
  // unnamed place has no caption on their screen)
  function tile(i, key, g, rect, scale, cap, fs) {
    const captioned = cap > 0;
    const sel = i === UI.at;
    const pending = sel && UI.pending;
    const name = SC().name(key);
    const fights = Boolean(M().rules && M().rules.fights);
    const nm = UI.renaming === key
      ? `<input class="nmin" id="gmRenameIn" data-key="${esc(key)}" value="${esc(name)}" aria-label="The panel's name" autocomplete="off">`
      : `<span class="nm" data-gmrename="${esc(key)}" title="Click to rename" role="button" tabindex="0">${esc(name)}</span>`;
    const n = SC().openPoints ? SC().openPoints(key) : 0;
    const pts = n ? `<span class="ptn" title="${n} point${n === 1 ? '' : 's'} to land still open">${n} point${n === 1 ? '' : 's'}</span>` : '';
    // a panel the running fight shows on says so in place of Fight, and keeps Take down (off means off, mid-fight too)
    const acts = (g.fight ? '<span class="badge fgt">In the fight</span>'
      : fights ? `<button type="button" class="pill primary" data-gmfight="${esc(key)}"${S().fight ? ' disabled title="A fight is running"' : ' title="Start a fight here"'}>Fight</button>` : '')
      + (pending ? `<button type="button" class="pill" data-gmgo="${esc(key)}" title="Put it up for the players now">▶ Put it up</button>`
        : `<button type="button" class="pill" data-down="${esc(key)}" title="Take it off the players' screen">Take down</button>`);
    const badges = `${sel ? '<span class="badge det">Details below ↓</span>' : ''}${pending ? '<span class="badge pend">Not on their screen yet</span>' : ''}`;
    // a place typed tonight is known by its scene key, never by a note: its title, not the key (pn-…)
    const typed = g.place ? (S().improvised || []).find((x) => x && x.newPlace && x.key === g.place) : null;
    const place = typed ? typed.title : g.place ? P.nameOf(g.place) : name;
    const faces = fs.map((x) => face(key, x.n, x.kind, x.r)).join('');
    const miss = sel ? plannedMissing(key) : [];
    const planned = miss.length ? `<select class="planned" data-planned="${esc(key)}" aria-label="Add someone the beat plans"><option value="">+ Planned for this beat (${miss.length})</option>${miss.map((x) => `<option value="${esc(x)}">${esc(info(x).name)}</option>`).join('')}</select>` : '';
    const st = `left:${Math.round(rect.left * scale)}px;top:${Math.round(rect.top * scale)}px;width:${Math.round(rect.width * scale)}px;height:${Math.round(rect.height * scale)}px`;
    return `<div class="gt${sel ? ' sel' : ''}${pending ? ' pending' : ''}" ${pending ? 'data-pending' : 'data-panel'}="${esc(key)}" style="${st}">`
      + `${g.pictured ? '' : `<div class="noplace">${esc(place)}${captioned ? '' : '<small>Their screen shows no name here</small>'}</div>`}<div class="head">${nm}${pts}${acts}${badges || planned ? `<span class="brow">${badges}${planned}</span>` : ''}</div>`
      + `<div class="faces">${faces}</div>${pack(key)}</div>`;
  }
  // the players' caption strip's height from the panel's foot, scaled, with a little air (0 when there is none)
  function capHeight(p, scale) {
    const c = p.querySelector('.cap');
    if (!c) return 0;
    const r = c.getBoundingClientRect();
    return r.height > 0 ? (p.getBoundingClientRect().bottom - r.top) * scale + 4 : 0;
  }
  function layer(box, scr, scale) {
    const el = box.querySelector('#panels');
    if (!el || !SC()) return;
    UI.waiting = 0;
    // measured only with the players' stylesheet in (before it, every panel is an unstyled strip at the top: Dead End's
    // two panels side by side measured as two thin rows); its load draws the layer
    const css = scr.ownerDocument.getElementById('pcss');
    if (!css || !css.sheet) { el.innerHTML = ''; UI.layer = ''; return; }
    const ps = [...scr.querySelectorAll('.panel:not(.ordp)')];
    const h = ps.map((p, i) => {
      const key = UI.keys[i];
      const g = UI.gm[i];
      return key && g ? tile(i, key, g, p.getBoundingClientRect(), scale, capHeight(p, scale), facesOn(p, g, scale)) : '';
    }).join('');
    // drawn again only when it changed, and never while the GM is picking from a panel's list (its choice would be lost),
    // so the rename box and the list are not swapped under the GM's hand
    // nor while a press is held on it: a redraw between press and release would eat the click
    const picking = document.activeElement && document.activeElement.matches && document.activeElement.matches('#panels select');
    if (h !== UI.layer && !picking && !UI.pressed) {
      UI.layer = h;
      el.innerHTML = h;
    }
    // each panel's chip row as it stands: a change is drawn once more, with the panels' rows made to fit it
    const need = [...el.querySelectorAll('.gt')].map((t) => { const hd = t.querySelector('.head'); return hd ? Math.ceil(hd.getBoundingClientRect().height) : 0; });
    if (need.join() !== UI.rows.join()) { UI.rows = need; UI.layer = ''; setTimeout(paint, 0); }
    const box2 = $('#gmRenameIn');
    if (box2 && document.activeElement !== box2) { box2.focus(); box2.select(); }
    // a ⤢ still waiting for the players' view's answer: look again shortly (the answer itself redraws nothing here)
    clearTimeout(UI.waitT);
    if (UI.waiting) UI.waitT = setTimeout(paint, 400);
  }
  function newPanel() {
    const el = $('#gmNew');
    if (!el) return;
    const up = UI.keys.length - (UI.pending && UI.at >= 0 ? 1 : 0);
    const h = up < MAX_PANELS ? '<button type="button" class="gnew" data-gmnew="1" title="Find a place, then + on it">+ New panel: find a place</button>' : '';
    if (el.innerHTML !== h) el.innerHTML = h;
    el.hidden = !h;
  }

  // ------------------------------------------------------------------ input
  const act = (a) => SC().act({ made: SC().made(a.key), ...a });
  function takeOff(key, n, kind) {
    if (kind === 'pc' || kind === 'party') {
      if (kind === 'pc' && window.StageCrew && window.StageCrew.inFight(n)) { window.StageCrew.refuse([{ note: n }]); return; }
      P.dispatch({ type: 'move', pc: n, to: 'off', ...(kind === 'party' ? { companion: true } : {}) });
      return;
    }
    act({ type: 'sceneRemove', key, note: n });
  }
  function addPlanned(key, n) {
    if (info(n).keeper) act({ type: 'sceneHide', key, note: n, hidden: true });
    act({ type: 'sceneAdd', key, note: n, kind: 'person' });
  }
  function rename(save) {
    const key = UI.renaming;
    const box = $('#gmRenameIn');
    UI.renaming = null;
    if (save && key && box) SC().rename(key, box.value);
    UI.layer = '';
    P.render();
  }
  document.addEventListener('click', (e) => {
    const lay = e.target.closest && e.target.closest('#panels, #gmNew, #gmNote');
    if (!lay) return;
    const t = e.target.closest('button, a, select, input, [data-gmrename]');
    if (t && t.matches('[data-gmnew]')) { const f = $('#findIn'); if (f) { f.focus(); f.select(); } return; }
    const d = t ? t.dataset : {};
    if (t && t.tagName === 'A') return; // a paper: stage-find.js reads it (a[data-note])
    if (t && (t.tagName === 'SELECT' || t.tagName === 'INPUT')) return;
    if (d.remindDown != null) { P.dispatch({ type: 'remind', item: null }); return; }
    if (d.gmshow != null) { if (OV()) OV().show(d.gmshow, d.note || null); return; }
    if (d.gmoff != null) { takeOff(d.key, d.gmoff, d.kind); return; }
    if (d.gmpkx != null) { act({ type: 'sceneRemove', key: d.key, note: d.gmpkx }); return; }
    if (d.gmfight != null) { if (window.StageFight) window.StageFight.start(d.gmfight); return; }
    if (d.gmgo != null) { SC().putUp(d.gmgo); return; }
    if (d.down != null) { SC().takeDown(d.down); return; }
    if (d.gmrename != null) { SC().select(d.gmrename); UI.renaming = d.gmrename; UI.layer = ''; P.render(); return; }
    const tl = e.target.closest('.gt');
    if (tl) SC().select(tl.dataset.panel || tl.dataset.pending);
  });
  document.addEventListener('change', (e) => {
    const t = e.target;
    if (!t.matches || !t.matches('#panels select[data-planned]') || !t.value) return;
    addPlanned(t.dataset.planned, t.value);
  });
  // the list left: the panel is drawn again (its list one shorter)
  document.addEventListener('focusout', (e) => { if (e.target.matches && e.target.matches('#panels select')) setTimeout(paint, 0); });
  // A press held on the layer holds its redraws (a redraw between press and release would eat the click, #852). It ends on
  // release, and also whenever the release may never come here: the pointer let go off the window or captured elsewhere,
  // the window losing focus or hidden, or past PRESS_MAX at the latest. The redraw owed meanwhile follows at once.
  const PRESS_MAX = 2000;
  document.addEventListener('pointerdown', (e) => {
    if (!(e.target.closest && e.target.closest('#panels'))) return;
    UI.pressed = true;
    clearTimeout(UI.pressT);
    UI.pressT = setTimeout(release, PRESS_MAX);
  }, true);
  function release() {
    clearTimeout(UI.pressT);
    if (!UI.pressed) return;
    UI.pressed = false;
    setTimeout(paint, 0);
  }
  for (const t of ['pointerup', 'pointercancel', 'lostpointercapture']) document.addEventListener(t, release, true);
  window.addEventListener('blur', release);
  document.addEventListener('visibilitychange', () => { if (document.hidden) release(); });
  document.addEventListener('keydown', (e) => {
    if (e.target.id === 'gmRenameIn') {
      if (e.key === 'Enter') { e.preventDefault(); rename(true); } else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); rename(false); }
      return;
    }
    if (e.target.matches && e.target.matches('#panels [data-gmrename]') && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); e.target.click(); }
  }, true);
  document.addEventListener('focusout', (e) => { if (e.target.id === 'gmRenameIn' && UI.renaming) rename(true); });

  async function load() {
    const mine = ++UI.ticket;
    const key = P.selected ? P.selected() : null;
    const up = Boolean(key && SC() && SC().isUp(key));
    const actions = key && SC() && !up ? SC().asIf(key) : [];
    try {
      const res = await fetch('/api/stage/asif', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ key: key || '', actions }), signal: AbortSignal.timeout(10000) });
      if (!res.ok) throw new Error(String(res.status));
      const r = await res.json();
      if (mine !== UI.ticket) return;
      // the pick moved while this was in flight: its answer is for the old pick, and the redraw that moved it asks again
      if ((P.selected ? P.selected() : null) !== key || Boolean(key && SC() && SC().isUp(key)) !== up) return;
      UI.keys = r.keys || [];
      UI.gm = r.gm || [];
      UI.at = typeof r.at === 'number' ? r.at : -1;
      UI.pending = Boolean(key && !up);
      UI.last = { view: r.view, pics: r.pics, basis: r.basis || null };
      label();
      paint();
      // the GM's overlay over the middle is drawn from this answer (stage-overlay.js): draw it again with it
      if (OV() && typeof OV().refresh === 'function') OV().refresh();
      P.probe();
    } catch (e) { /* keeps what it showed; the next redraw asks again */ }
  }
  // The words above it: live, or the scene being built (picked, not up yet: the prototype's line)
  function label() {
    const live = $('#stageTop > .live');
    if (!live) return;
    const key = P.selected ? P.selected() : null;
    const name = UI.pending && key && SC() ? SC().name(key) : null;
    const h = name ? `<span class="dot"></span>Building: <b>${esc(name)}</b>. + adds to it.` : '<span class="dot"></span>Live: what the players see';
    if (live.innerHTML !== h) live.innerHTML = h;
  }
  window.addEventListener('resize', () => paint());
  // the divider sets --top on the page: the screen follows it as it is dragged
  if (typeof MutationObserver !== 'undefined') new MutationObserver(() => paint()).observe(document.documentElement, { attributes: true, attributeFilter: ['style'] });

  P.parts.push({
    name: 'screen',
    // every redraw asks again (a state change, a choice, the model): one question at a time, the newest answer kept
    render() {
      paint();
      clearTimeout(UI.timer);
      UI.timer = setTimeout(load, 60);
    },
    probe() {
      return { screen: { keys: UI.keys.slice(), at: UI.at, pending: UI.pending, renaming: UI.renaming } };
    },
  });
  // The overlay as the players' screen has it in the last answer (its picture as the vault's file, its caption) and the
  // overlay and unmasks that answer was built on (`basis`), for stage-overlay.js; null before the first answer.
  function overlay() {
    if (!UI.last || !UI.last.basis) return null;
    const o = UI.last.view && UI.last.view.overlay;
    const id = o && typeof o.pic === 'string' ? (/^\/players\/pic\/([0-9a-f]{20})$/.exec(o.pic) || [])[1] : null;
    const pic = id && UI.last.pics ? UI.last.pics[id] || null : null;
    return { basis: UI.last.basis, shown: o ? { pic, caption: typeof o.caption === 'string' && o.caption ? o.caption : null } : null };
  }
  window.StageScreen = { refresh: () => load(), overlay };
}());
