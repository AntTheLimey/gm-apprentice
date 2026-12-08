// The Map (vault.run_sheet.map): a third mode on the top bar's switch, Stage | Read | <label>, only when the vault names a
// map. Map mode fills the whole page under the top bar (the Wings and the Reference Panel go with the rest of the grid):
// the GM's own copy of the map (`/map/gm`, the players' copy when there is no GM copy), in a frame that is loaded once and
// kept, so the GM's place on the map survives a trip to Stage or Read. A part of stage-main.js.
//
// Show the players (one toggle in the top bar while in Map): the players' copy goes up over everything on the players' screen
// (the `mapUp` action; /players/map only ever serves their copy). Leaving Map mode leaves it up: the toggle, or the Stage
// panel's "Map up · Take down", takes it down.
//
// While it is up, the players' map follows the GM's (`POST /api/map/view`, about twenty times a second while it changes,
// and once when it goes up): the map's own window.__map (the star map's: mode(), current(), camera, controls, ships) is
// read through the frame (same origin), and its mode, system, camera, the GM's pick and the crew's ship's button are
// sent. A map without __map is shown, never followed.
(function () {
  'use strict';
  const P = window.StagePage;
  if (!P) return;
  const $ = (s) => document.querySelector(s);
  let info = null; // { label, gm } from GET /api/map, or null: no Map
  let on = false;
  let view = null;
  const S = () => P.state() || {};
  const isUp = () => S().mapUp === true;
  const setUp = (up) => P.dispatch({ type: 'mapUp', up });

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

  function enter() {
    if (!view) return;
    on = true;
    const frame = view.querySelector('#mapFrame');
    if (!frame.getAttribute('src')) frame.setAttribute('src', '/map/gm');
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
    pills(false);
    P.probe();
  }

  async function init() {
    const group = $('#topTools .mode');
    if (!group || !$('#grid')) return;
    try { info = (await P.getJson('/api/map')).map || null; } catch (e) { info = null; }
    if (!info) { P.probe(); return; }
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'pill';
    b.id = 'mMap';
    b.setAttribute('aria-pressed', 'false');
    b.title = info.gm ? 'Your own copy of the map, full screen' : "The players' map, full screen";
    b.textContent = info.label;
    group.append(b);
    // the toggle sits in the top bar beside the switch, in Map mode only: the map's own panels keep its corners
    const bar = document.createElement('span');
    bar.className = 'mapbar';
    bar.id = 'mapBar';
    bar.hidden = true;
    group.after(bar);
    view = document.createElement('div');
    view.className = 'mapview';
    view.id = 'mapView';
    view.hidden = true;
    view.innerHTML = `<iframe id="mapFrame" title="${P.esc(info.label)}"></iframe>`;
    ($('#read') || $('#grid')).after(view);
    view.querySelector('#mapFrame').addEventListener('load', hookFrame);
    b.addEventListener('click', enter);
    // the Stage panel's line while the map is up, beside "Live: what the players see"
    // (its own element on the line's right: stage-screen.js rewrites the line's words)
    const top = $('#stageTop');
    if (top) { const m = document.createElement('span'); m.className = 'maplive'; m.id = 'mapLive'; m.hidden = true; top.prepend(m); }
    document.addEventListener('click', (e) => {
      const t = e.target.closest && e.target.closest('#mapShow, #mapDown');
      if (t) setUp(t.id === 'mapShow' ? !isUp() : false);
    });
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
      if (!panel) { setTimeout(watch, 500); return; }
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
    const up = isUp();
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

  // the toggle on the map, and the Stage panel's line: drawn only when they change, so a press is never eaten by a redraw
  function draw() {
    if (!view) return;
    const up = isUp();
    const bar = up ? `<span class="live"><span class="dot"></span>On the players' screen</span><button type="button" class="pill on" id="mapShow" aria-pressed="true" title="Take the map off the players' screen">Take the map down</button>`
      : `<button type="button" class="pill primary" id="mapShow" aria-pressed="false" title="Put the players' copy of the map up over everything on their screen">Show the players</button>`;
    const el = $('#mapBar');
    if (el.dataset.h !== bar) { el.innerHTML = bar; el.dataset.h = bar; }
    const m = $('#mapLive');
    if (m) {
      const h = up ? `${P.esc(info.label)} up · <button type="button" class="lk" id="mapDown" title="Take the map off the players' screen">Take down</button>` : '';
      if (m.dataset.h !== h) { m.innerHTML = h; m.dataset.h = h; }
      m.hidden = !up;
    }
  }

  P.parts.push({
    name: 'map',
    render() { draw(); },
    probe() {
      const frame = view && view.querySelector('#mapFrame');
      return { map: info ? { label: info.label, gm: info.gm, on, up: isUp(), src: frame ? frame.getAttribute('src') : null } : null };
    },
  });
  // after stage-read.js has put #read in, so the map's view goes after it
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
}());
