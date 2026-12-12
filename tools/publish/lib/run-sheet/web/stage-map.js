// Map mode: the one way an interactive map opens on the GM page, full screen under the top bar (the Wings and the
// Reference Panel go with the rest of the grid). It opens a map note: a campaign map (one whose `map_of` is the Campaign
// Overview: the top bar's Map button, Stage | Read | <its name>) or one from the Stage's Maps group (its Open). An
// interactive map's page comes from `/map/page?note=&half=` (the GM's route, by note and half, never a path), in one frame
// that is kept loaded, so the GM's place on the map survives a trip to Stage or Read; GM layer swaps in the GM half's page.
// An image map shows its picture whole, its GM layer (a GM half's picture) laid over it or swapped in, as the Stage's Maps
// card has it, on this page only. The Map button opens the one campaign map; two or more get a short picker, interactive
// first and that one picked (Enter opens it), so none is out of reach; no campaign map, no Map button. A part of
// stage-main.js.
//
// Show the players (in the top bar while an interactive map with a player half is open, or a Maps group card's Show): that
// map's player half's page goes up over everything on the players' screen (the `mapUp` action with its note;
// /players/map only ever serves the player half's page of the map that is up). A GM-only map is never Shown. Leaving Map
// mode leaves it up: the toggle, or the Stage panel's "<map> up · Take down", takes it down.
//
// While it is up, the players' map follows the GM's (`POST /api/map/view`, about twenty times a second while it changes,
// and once when it goes up) when the GM has that same map open: the map's own window.__map (the star map's: mode(),
// current(), camera, controls, ships) is read through the frame (same origin), and its mode, system, camera, the GM's pick
// and the crew's ship's button are sent. A map without __map is shown, never followed.
(function () {
  'use strict';
  const P = window.StagePage;
  if (!P) return;
  const $ = (s) => document.querySelector(s);
  let maps = []; // the campaign maps from GET /api/map: { note, title, interactive }, interactive first
  let label = null; // the Map button's name, or null: no campaign map, no button
  let on = false;
  let view = null;
  let cur = null; // the map open in the view: { note, gm } (gm: its GM layer is on)
  const S = () => P.state() || {};
  const isUp = () => S().mapUp === true;
  const upNote = () => (isUp() ? S().mapNote || null : null);
  const setUp = (up, note) => P.dispatch(up ? { type: 'mapUp', up: true, note } : { type: 'mapUp', up: false });
  const encodePath = (p) => String(p).split('/').map(encodeURIComponent).join('/');

  // a map note's entry in the model: the Maps group's and the campaign maps' (read.js), or null
  function entryOf(note) {
    const m = P.model() || {};
    for (const g of Object.values(m.mapGroups || {})) for (const e of [].concat(g.place, g.plan, g.up)) if (e && e.note === note) return e;
    return (m.campaignMaps || []).find((e) => e && e.note === note) || null;
  }
  const titleOf = (e) => (e && e.title) || String((e && e.note) || '').split('/').pop().replace(/\.md$/i, '');
  // an entry's page for the GM's view: the player half's, or the GM half's with its GM layer on (or a GM-only map)
  const halfOf = (e, gm) => (!e || !e.page ? null : e.page.player && !(gm && e.page.gm) ? 'player' : e.page.gm ? 'gm' : null);
  // an image map with a GM half whose picture can lie over or stand in for the player half's (the Stage card's GM layer)
  const imageLayer = (e) => Boolean(e && e.player && e.gm && e.pic && e.pic.player && e.pic.gm && !(e.page && (e.page.player || e.page.gm)));
  // a map that may go up on the players' screen: one whose player half shows the players a page (read.js `shown`)
  const showable = (e) => Boolean(e && e.player && e.show && e.shown && e.shown.page);

  // in Map, Map is pressed and the other two not; leaving, only Map lets go (stage-read.js presses the one clicked)
  function pills(map) {
    for (const id of map ? ['#mStage', '#mRead', '#mMap'] : ['#mMap']) {
      const b = $(id);
      if (!b) continue;
      const val = map && id === '#mMap';
      b.classList.toggle('on', val);
      b.setAttribute('aria-pressed', String(val));
    }
  }

  // open a map note in the view (Map mode): its interactive page in the frame, else its picture
  function open(note, opts = {}) {
    const e = entryOf(note);
    if (!view || !e) return;
    cur = { note, gm: Boolean(opts.gm) };
    pick(false);
    load();
    enter();
  }
  function load() {
    const e = cur && entryOf(cur.note);
    if (!e) return;
    const frame = view.querySelector('#mapFrame');
    const img = view.querySelector('#mapImg');
    const half = halfOf(e, cur.gm);
    if (half) {
      const src = `/map/page?note=${encodeURIComponent(e.note)}&half=${half}`;
      if (frame.getAttribute('src') !== src) frame.setAttribute('src', src);
      frame.title = titleOf(e);
      frame.hidden = false;
      img.hidden = true;
      view.querySelector('#mapLay').hidden = true;
      view.querySelector('#mapNone').hidden = true;
    } else {
      const lay = view.querySelector('#mapLay');
      const gmOn = cur.gm && imageLayer(e);
      const pic = gmOn && !e.overlay ? e.pic.gm : (e.player ? e.pic.player : e.pic.gm) || e.pic.gm;
      // no picture: the last map's is taken away, never left under this one's name
      if (pic) img.setAttribute('src', `/vault/${encodePath(pic)}`); else img.removeAttribute('src');
      view.querySelector('#mapNone').hidden = Boolean(pic);
      if (gmOn && e.overlay) { lay.setAttribute('src', `/vault/${encodePath(e.pic.gm)}`); lay.hidden = false; } else { lay.hidden = true; lay.removeAttribute('src'); }
      img.alt = titleOf(e);
      img.hidden = !pic;
      frame.hidden = true;
    }
    draw();
    if (on) P.probe();
  }
  function enter() {
    if (!view || !cur) return;
    on = true;
    $('#grid').hidden = true;
    const read = $('#read');
    if (read) read.hidden = true;
    view.hidden = false;
    $('#mapBar').hidden = false;
    pills(true);
    P.probe();
  }
  // Stage or Read was pressed: stage-read.js shows its own half; the map steps aside (its frame stays loaded)
  function leave() {
    if (!on) return;
    on = false;
    view.hidden = true;
    $('#mapBar').hidden = true;
    pick(false);
    pills(false);
    P.probe();
  }

  // the Map button: the only campaign map; two or more, the picker (the first, interactive ones first, picked). A campaign
  // map opens on the GM's own copy (its GM half, when it has one); a Maps group card's Open on the player half
  function mapButton() {
    const live = maps.filter((m) => entryOf(m.note));
    if (live.length === 1) open(live[0].note, { gm: true });
    else pick(!($('#mapPick') && !$('#mapPick').hidden));
  }
  function pick(show) {
    const el = $('#mapPick');
    if (!el) return;
    if (show) {
      el.innerHTML = maps.map((m, i) => `<button type="button" class="pill${i ? '' : ' sel'}" data-mappick="${P.esc(m.note)}"${i ? '' : ' aria-current="true"'}>${P.esc(m.title)}${m.interactive ? '' : ' <span class="mk">picture</span>'}</button>`).join('');
      const b = $('#mMap').getBoundingClientRect();
      el.style.left = `${Math.round(b.left)}px`;
      el.style.top = `${Math.round(b.bottom + 4)}px`;
    }
    el.hidden = !show;
    if (show) { const first = el.querySelector('[data-mappick]'); if (first) first.focus(); }
  }

  async function init() {
    const group = $('#topTools .mode');
    if (!group || !$('#grid')) return;
    try { maps = (await P.getJson('/api/map')).maps || []; } catch (e) { maps = []; }
    if (!Array.isArray(maps)) maps = [];
    label = !maps.length ? null : String((maps.length === 1 ? maps[0] : { title: 'Map' }).title || 'Map').slice(0, 40);
    if (label) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'pill';
      b.id = 'mMap';
      b.setAttribute('aria-pressed', 'false');
      b.title = 'The campaign map, full screen';
      b.textContent = label;
      group.append(b);
      b.addEventListener('click', mapButton);
      const pk = document.createElement('div');
      pk.className = 'mappick';
      pk.id = 'mapPick';
      pk.hidden = true;
      document.body.append(pk);
    }
    // the map's bar sits in the top bar beside the switch, in Map mode only: the map's own panels keep its corners
    const bar = document.createElement('span');
    bar.className = 'mapbar';
    bar.id = 'mapBar';
    bar.hidden = true;
    group.after(bar);
    view = document.createElement('div');
    view.className = 'mapview';
    view.id = 'mapView';
    view.hidden = true;
    view.innerHTML = '<iframe id="mapFrame" title="Map"></iframe><img id="mapImg" class="mapimg" alt="" hidden><img id="mapLay" class="mapimg maplay" alt="" hidden><p id="mapNone" class="mapnone" hidden>This map has no picture or page the run sheet can find: check its portrait.</p>';
    ($('#read') || $('#grid')).after(view);
    view.querySelector('#mapFrame').addEventListener('load', hookFrame);
    // the Stage panel's line while a map is up, beside "Live: what the players see"
    // (its own element on the line's right: stage-screen.js rewrites the line's words)
    const top = $('#stageTop');
    if (top) { const m = document.createElement('span'); m.className = 'maplive'; m.id = 'mapLive'; m.hidden = true; top.prepend(m); }
    document.addEventListener('click', (e) => {
      const t = e.target.closest && e.target.closest('#mapShow, #mapDown, #mapGm, [data-mappick], [data-mapopen], [data-mapshow]');
      if (!t) {
        if (!(e.target.closest && e.target.closest('#mMap, #mapPick'))) pick(false);
        return;
      }
      if (t.id === 'mapShow') setUp(!(cur && upNote() === cur.note), cur && cur.note);
      else if (t.id === 'mapDown') setUp(false);
      else if (t.id === 'mapGm') { if (cur) { cur.gm = !cur.gm; load(); } }
      else if (t.dataset.mappick) open(t.dataset.mappick, { gm: true });
      else if (t.dataset.mapopen) open(t.dataset.mapopen);
      else if (t.dataset.mapshow) setUp(upNote() !== t.dataset.mapshow, t.dataset.mapshow);
    });
    // Esc: a picker open closes; in Map mode, back to the Stage
    window.addEventListener('keydown', (e) => {
      if (e.key !== 'Escape') return;
      const pk = $('#mapPick');
      if (pk && !pk.hidden) { pick(false); e.preventDefault(); return; }
      if (!on) return;
      e.preventDefault();
      e.stopPropagation();
      const st = $('#mStage');
      if (st) st.click(); else leave();
    }, true);
    draw();
    setInterval(sync, SYNC_MS);
    for (const id of ['#mStage', '#mRead']) { const x = $(id); if (x) x.addEventListener('click', leave); }
    P.probe();
  }

  // ------------------------------------------------------------------ the map's own links
  // The map's "Open note ↗" (and recap ↗) links are obsidian:// links (../page on a published site): in this frame they
  // would only be blocked. A click on one opens that note in the Reference Panel instead, as the page opens any note
  // (Stage comes back, the map stays loaded); a note the vault does not have gets the page's small notice.
  function hookFrame() {
    const f = view && view.querySelector('#mapFrame');
    let d = null;
    try { d = f.contentDocument; } catch (e) { d = null; }
    if (!d || d.__runSheetHooked) return;
    d.__runSheetHooked = true;
    d.addEventListener('click', (e) => {
      const a = e.target && e.target.closest && e.target.closest('a[href]');
      if (!a) return;
      const href = a.getAttribute('href') || '';
      if (!/^obsidian:/i.test(href) && !/^\.\.\//.test(href)) return;
      e.preventDefault();
      e.stopPropagation();
      let file = '';
      try { file = /^obsidian:/i.test(href) ? (new URL(href).searchParams.get('file') || '') : decodeURIComponent(href.slice(3)).replace(/\.html?$/i, ''); } catch (err) { file = ''; }
      openFromMap(file, a.textContent);
    }, true);
    hookPicks(d);
  }
  async function openFromMap(file, words) {
    let p = null;
    if (file) { try { p = (await P.getJson(`/api/note/find?file=${encodeURIComponent(file)}`)).path || null; } catch (e) { p = null; } }
    if (!p || !window.StageFind || typeof window.StageFind.openNote !== 'function') {
      P.note(`The map's note ${file ? `"${file}"` : `(${String(words || '').trim()})`} is not in this vault.`, { id: `mapnote:${file}` });
      return;
    }
    if (on && $('#mStage')) $('#mStage').click();
    window.StageFind.openNote(p);
  }

  // ------------------------------------------------------------------ what the GM has picked on his map
  // The star map keeps its pick to itself; its right-hand panel shows it, as a kicker line and a heading. The pick is read
  // back from there as a ref (type and name, never the panel's words): a place or system, a lane, a ship (by name: each
  // copy numbers its ships itself), the voyage, or nothing (the sector's own panel). A Keeper's panel, a lost contact and
  // the heat are not read (null: the players' panel stays as it was). The server sends a named ref only when the players'
  // copy names it whole.
  // The crew's ship's button ("◆ Albatross", its sector label, a panel's Find): each press is counted, and the view is
  // "following the ship" until the GM takes the camera himself (a press or a wheel on the map) or picks something else.
  let pickNow = null;
  let crewN = 0;
  let follow = false;
  const CREW_BUTTONS = '#findcrew, [data-crew], .ship.crew';
  function readPick(d, m) {
    const panel = d.querySelector('#panel');
    if (!panel) return null;
    const h2 = panel.querySelector('h2');
    const kicker = ((panel.querySelector('.kicker') || {}).textContent || '').trim();
    const name = h2 ? h2.textContent.trim() : '';
    if (!name || /^keeper\b/i.test(kicker) || /^contact lost/i.test(kicker) || /^heat\b/i.test(kicker)) return null;
    if (/^voyage log/i.test(kicker)) return { type: 'voyage' };
    if (/^hyperspace lane/i.test(kicker)) return { type: 'route', name };
    if (/^sectors?\b/i.test(kicker)) return { type: 'none' };
    const ship = Array.isArray(m && m.ships) ? m.ships.find((x) => x && x.name === name) : null;
    if (ship) return { type: 'ship', name, crew: ship.f === 'crew' };
    return { type: 'ent', name };
  }
  function hookPicks(d) {
    const w = d.defaultView;
    const look = () => {
      let m = null;
      try { m = w.__map || null; } catch (e) { m = null; }
      const p = readPick(d, m);
      // the ship's own panel, or a system's (the ship's button enters its system first, a leg may cross several), keeps
      // following; anything else picked ends it
      const sys = m && typeof m.current === 'function' ? m.current() : null;
      if (!(p && ((p.type === 'ship' && p.crew) || (p.type === 'ent' && p.name === sys)))) follow = false;
      pickNow = p ? (p.name ? { type: p.type, name: p.name } : { type: p.type }) : null;
    };
    const watch = () => {
      const panel = d.querySelector('#panel');
      if (!panel) {
        // a page with no panel (yet): try again while it is still the frame's page; one navigated away from stops
        const frame = view && view.querySelector('#mapFrame');
        let current = false;
        try { current = Boolean(frame) && frame.contentDocument === d; } catch (e) { current = false; }
        if (current) setTimeout(watch, 500);
        return;
      }
      new w.MutationObserver(look).observe(panel, { childList: true, subtree: true, characterData: true });
      look();
    };
    watch();
    d.addEventListener('click', (e) => {
      if (e.target && e.target.closest && e.target.closest(CREW_BUTTONS)) { crewN++; follow = true; }
    }, true);
    // the GM takes the camera himself (a press or a wheel anywhere on his map but the ship's button): no longer following
    const own = (e) => { if (!(e.target && e.target.closest && e.target.closest(CREW_BUTTONS))) follow = false; };
    d.addEventListener('pointerdown', own, true);
    d.addEventListener('wheel', own, { capture: true, passive: true });
  }

  // ------------------------------------------------------------------ the players' map follows the GM's
  // About twenty times a second while it changes (and once when it goes up), so the players' map, easing toward each view,
  // moves smoothly. While the map flies on its own (the star map turns its controls off for a flight: entering a system,
  // the ship's button), the camera is held where it was last sent: a flight toward a system the players' copy lacks is
  // never traced, and the view that lands in it is not sent at all (the server's check).
  const SYNC_MS = 50;
  let lastSent = '';
  let wasUp = false;
  let held = null; // the camera last sent: { pos, target }
  let posting = false; // a view is on its way: the next waits for it, so the server never gets two out of order
  let seenServer = null; // the server the last view went to: another one has none of it
  let refused = { text: '', at: 0 }; // a view the server answered but did not take, tried again after a second
  const r3 = (p) => ({ x: Math.round(p.x * 1000) / 1000, y: Math.round(p.y * 1000) / 1000, z: Math.round(p.z * 1000) / 1000 });
  function viewNow() {
    const f = view && view.querySelector('#mapFrame');
    let m = null;
    try { m = f && f.contentWindow ? f.contentWindow.__map : null; } catch (e) { m = null; }
    if (!m || !m.camera || !m.controls || typeof m.mode !== 'function') return null;
    try {
      const flying = m.controls.enabled === false;
      // mid-flight with nothing sent yet (Show the players pressed during a flight): send nothing until it lands, so the
      // first view never traces a flight toward a GM-only system (review r4)
      if (flying && !held) return null;
      const cam = flying ? held : { pos: r3(m.camera.position), target: r3(m.controls.target) };
      const v = { mode: m.mode(), current: typeof m.current === 'function' ? m.current() : null, pos: cam.pos, target: cam.target, pick: pickNow, crew: crewN };
      if (typeof m.camera.fov === 'number') v.fov = Math.round(m.camera.fov * 100) / 100;
      if (follow) v.follow = true;
      const look = lookNow(f.contentDocument, m);
      if (look) v.look = look;
      return v;
    } catch (e) { return null; }
  }
  // his map's display settings (its own controls, and its timeline's step): the players' map matches them. Never the
  // Keeper layer (#lock): it is not read.
  const TOGGLE_IDS = { traffic: 'traffic', labels: 'labelsOn', orbits: 'orbitsOn', trail: 'trailOn', zoom: 'zoomOn', fog: 'fogOn', heat: 'heatOn' };
  function lookNow(d, m) {
    if (!d) return null;
    const out = {};
    const skin = d.querySelector('#skin');
    if (skin && skin.value) out.skin = skin.value;
    for (const [k, id] of Object.entries(TOGGLE_IDS)) { const b = d.getElementById(id); if (b && b.type === 'checkbox') out[k] = b.checked; }
    const sp = d.getElementById('speed');
    if (sp && sp.value !== '' && Number.isInteger(Number(sp.value))) out.speed = Number(sp.value);
    if (typeof m.horizon === 'function') { const h = m.horizon(); out.hz = Number.isInteger(h) ? h : null; }
    return Object.keys(out).length ? out : null;
  }
  function sync() {
    // only the map that is up, open here in its frame, drives the players'
    const up = isUp() && Boolean(cur) && upNote() === cur.note && Boolean(halfOf(entryOf(cur.note), cur.gm));
    if (up && !wasUp) lastSent = ''; // once on show, whether or not it moved
    wasUp = up;
    if (!up) return;
    // a server that started again has no view of ours (nor a screen's last one): send afresh
    const sid = typeof P.serverId === 'function' ? P.serverId() : null;
    if (sid && sid !== seenServer) { seenServer = sid; lastSent = ''; }
    const v = viewNow();
    if (!v) return;
    const text = JSON.stringify(v);
    if (text === lastSent || posting) return;
    if (text === refused.text && Date.now() - refused.at < 1000) return;
    lastSent = text;
    held = { pos: v.pos, target: v.target };
    posting = true;
    const miss = () => { lastSent = ''; };
    // a send that stalls (a connection gone quiet) is given up after 5 s, so the next view can go (Codex review)
    const ctl = typeof AbortController === 'function' ? new AbortController() : null;
    const stall = ctl ? setTimeout(() => ctl.abort(), 5000) : null;
    fetch('/api/map/view', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ view: v }), ...(ctl ? { signal: ctl.signal } : {}) })
      .then((r) => (r.ok ? r.json() : null))
      .then((b) => { if (!b || b.sent !== true) { refused = { text, at: Date.now() }; miss(); } })
      .catch(miss)
      .finally(() => { if (stall) clearTimeout(stall); posting = false; });
  }

  // the map's bar, and the Stage panel's line: drawn only when they change, so a press is never eaten by a redraw; a Maps
  // group card's Show is pressed while its map is up
  function draw() {
    if (!view) return;
    const e = cur && entryOf(cur.note);
    let bar = '';
    if (e) {
      bar = `<span class="mt">${P.esc(titleOf(e))}</span>`;
      if ((e.page && e.page.player && e.page.gm) || imageLayer(e)) {
        bar += `<button type="button" class="pill${cur.gm ? ' on' : ''}" id="mapGm" aria-pressed="${cur.gm}" title="The GM layer (this page only: never the players')">GM layer</button>`;
      }
      if (!e.player) bar += '<span class="mtag">GM only</span>';
      else if (showable(e)) {
        bar += upNote() === e.note
          ? `<span class="live"><span class="dot"></span>On the players' screen</span><button type="button" class="pill on" id="mapShow" aria-pressed="true" title="Take the map off the players' screen">Take the map down</button>`
          : `<button type="button" class="pill primary" id="mapShow" aria-pressed="false" title="Put the players' half of this map up over everything on their screen">Show the players</button>`;
      }
    }
    const el = $('#mapBar');
    if (el.dataset.h !== bar) { el.innerHTML = bar; el.dataset.h = bar; }
    const m = $('#mapLive');
    const shownE = upNote() ? entryOf(upNote()) : null;
    if (m) {
      const h = shownE ? `${P.esc(titleOf(shownE))} up · <button type="button" class="lk" id="mapDown" title="Take the map off the players' screen">Take down</button>` : '';
      if (m.dataset.h !== h) { m.innerHTML = h; m.dataset.h = h; }
      m.hidden = !shownE;
    }
    for (const b of document.querySelectorAll('[data-mapshow]')) {
      const val = upNote() === b.dataset.mapshow;
      b.classList.toggle('on', val);
      b.setAttribute('aria-pressed', String(val));
    }
  }

  const css = document.createElement('style');
  css.textContent = `
.mapview .mapimg { display: block; width: 100%; height: 100%; object-fit: contain; }
.mapview .maplay { position: absolute; inset: 0; pointer-events: none; }
.mappick .sel { border-color: var(--lamp); }
.mapview .mapimg[hidden], .mapview iframe[hidden], .mapview .mapnone[hidden] { display: none; }
.mapview .mapnone { margin: 2em; color: var(--muted); }
.mapbar .mt { font-weight: 600; }
.mapbar .mtag { font-size: 11px; border: 1px solid var(--line); border-radius: 4px; padding: 0 4px; }
.mappick { position: fixed; z-index: 60; display: flex; flex-direction: column; gap: 4px; padding: 6px; background: var(--panel); border: 1px solid var(--line); border-radius: 8px; box-shadow: 0 8px 24px #0006; }
.mappick[hidden] { display: none; }
.mappick .mk { font-size: 11px; opacity: .7; }
`;
  document.head.appendChild(css);

  P.parts.push({
    name: 'map',
    render() { draw(); },
    probe() {
      const frame = view && view.querySelector('#mapFrame');
      const img = view && view.querySelector('#mapImg');
      return {
        map: view ? { label, on, up: isUp(), note: cur ? cur.note : null, upNote: upNote(),
          src: frame && !frame.hidden ? frame.getAttribute('src') : null, img: img && !img.hidden ? img.getAttribute('src') : null,
          lay: (() => { const l = view.querySelector('#mapLay'); return l && !l.hidden ? l.getAttribute('src') : null; })() } : null,
      };
    },
  });
  window.StageMap = { open };
  // after stage-read.js has put #read in, so the map's view goes after it
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
}());
