'use strict';
// The players' page (plan 5b Task 7). It GETs the players' view, keeps an event stream open for the next
// one, and draws each with render.js. It holds no GM data and no dice, and asks for no other route (but the Map's
// own frame, /players/map, while the GM has it up).
// `?probe=1` writes what it measured to `document.body.dataset.probe` (the tests read it).
(function () {
  const R = window.RunSheetPlayersRender;
  const screen = document.getElementById('screen');
  const probing = /[?&]probe=1(?:&|$)/.test(location.search);
  const errors = [];
  let view = null;
  let ticket = 0;

  function setOffline(off) { document.body.classList.toggle('offline', off); }

  function measure() {
    const px = (sel, f) => {
      const all = Array.from(document.querySelectorAll(sel), f).filter((n) => n > 0);
      return all.length ? Math.min(...all) : null;
    };
    const faceMinPx = px('.face', (e) => Math.min(e.getBoundingClientRect().width, e.getBoundingClientRect().height));
    const nameMinPx = px('.nm', (e) => parseFloat(getComputedStyle(e).fontSize));
    // the turn order's names, apart: a long order shrinks to fit its panel (Session 17)
    const orderMinPx = px('.ord .who b', (e) => parseFloat(getComputedStyle(e).fontSize));
    document.body.dataset.probe = JSON.stringify({
      // the place panels; the turn order is a panel of its own (#897 b), counted apart
      panels: document.querySelectorAll('.panel:not(.ordp)').length,
      order: document.querySelectorAll('.panel.ordp').length,
      campaign: view ? view.campaign : null,
      // the place panels whose people run past their bottom edge (Session 17): none, at any count
      overflow: Array.from(document.querySelectorAll('.panel:not(.ordp) > .scene')).filter((s) => s.scrollHeight > s.parentElement.clientHeight + 1).length,
      faceMinPx: faceMinPx == null ? null : Math.round(faceMinPx * 10) / 10,
      nameMinPx: nameMinPx == null ? null : Math.round(nameMinPx * 10) / 10,
      orderMinPx: orderMinPx == null ? null : Math.round(orderMinPx * 10) / 10,
      // the picture over everything (Show over everything), and its caption
      overlay: document.querySelector('.ovl') ? { caption: (document.querySelector('.ovl .ovc') || {}).textContent || null } : null,
      // the Map over everything
      map: Boolean(mapBox && !mapBox.hidden),
      errors,
    });
  }

  // Fitted to the screen, then a long order that still runs past its panel (nobody scrolls a screen on the wall) is moved
  // so the turn being taken stays in sight, a third of the way down; after every draw and every resize (Codex)
  function fit() {
    R.fitPanels(screen);
    for (const li of screen.querySelectorAll('.ord .row.cur')) {
      const box = li.closest('.grid');
      if (!box) continue;
      if (box.scrollHeight <= box.clientHeight) { box.scrollTop = 0; continue; }
      box.scrollTop += li.getBoundingClientRect().top - box.getBoundingClientRect().top - box.clientHeight / 3;
    }
  }

  // An interactive map over everything (view.map, the GM's Show the players): its player half's page (/players/map) in a frame of its own
  // beside the screen, so a redraw of the panels never reloads it; loaded the first time it goes up and kept, hidden, after.
  let mapBox = null;
  function drawMap(v) {
    const up = Boolean(v && v.map === true);
    if (up && !mapBox) {
      mapBox = document.createElement('div');
      mapBox.className = 'mapup';
      mapBox.id = 'mapUp';
      mapBox.innerHTML = '<iframe id="mapFrame" title="Map" src="/players/map"></iframe>';
      document.body.append(mapBox);
      mapBox.querySelector('iframe').addEventListener('load', displayOnly);
    }
    // another map put up (its key changed): the frame loads it afresh
    if (mapBox && up && v.mapKey && mapBox.dataset.key && mapBox.dataset.key !== v.mapKey) {
      const f = mapBox.querySelector('iframe');
      const fresh = f.cloneNode(false);
      fresh.addEventListener('load', displayOnly);
      f.replaceWith(fresh);
      // the last map's view belongs to its frame: the new map waits for the GM's own view of it
      goal = null;
      clearTimeout(mapWait);
      snap = true;
      pickSeen = '';
    }
    if (mapBox && up && v.mapKey) mapBox.dataset.key = v.mapKey;
    if (mapBox && up && mapBox.hidden) {
      // shown again: a frame that loaded no map (the file was missing the first time: the error page) is made afresh, so
      // the GM fixing the file and pressing Show the players works; a healthy one is kept (a redraw never gets here)
      const f = mapBox.querySelector('iframe');
      let loaded = false;
      try { loaded = Boolean(f.contentDocument && f.contentDocument.body && f.contentDocument.body.childNodes.length); } catch (e) { loaded = false; }
      if (loaded && !usable(frameMap())) {
        const fresh = f.cloneNode(false);
        fresh.addEventListener('load', displayOnly);
        f.replaceWith(fresh);
      }
    }
    if (mapBox) { if (up && mapBox.hidden) snap = true; mapBox.hidden = !up; }
    if (up) followMap();
  }

  // The GM's map's view while it is up (the stream's `map`). The players' map goes where his is by the map's own navigation
  // (enterSystem / toSector), shows what he picked (the map's own onPick, with that ref: their copy draws its own panel),
  // and its camera eases toward his every frame (their own mouse is off meanwhile, so its damping never fights the GM).
  // His ship's button presses theirs (their copy plays the ship's leg itself, and its camera follows their own ship until he
  // takes the camera back). A system their copy does not have fails quietly there and they stay where they were; a map
  // without window.__map is shown, never moved.
  let goal = null;      // the newest view
  let mapBusy = false;
  let mapWait = 0;
  let snap = true;      // the next frame jumps straight to the goal (a new system, a first view)
  let crewSeen = 0;
  let pickSeen = '';
  const frameMap = () => {
    const f = mapBox && mapBox.querySelector('iframe');
    try { return f && f.contentWindow ? f.contentWindow.__map || null : null; } catch (e) { return null; }
  };
  const usable = (m) => Boolean(m && m.camera && m.controls && typeof m.mode === 'function');
  async function followMap() {
    if (mapBusy || !goal || !mapBox || mapBox.hidden) return;
    const m = frameMap();
    if (!usable(m)) { clearTimeout(mapWait); mapWait = setTimeout(followMap, 500); return; }
    mapBusy = true;
    const v = goal;
    try {
      displayOnly();
      try { applyLook(m, v.look); } catch (e) { errors.push(String(e)); }
      // his ship's button: theirs too, once per press; his count starts again at 0 when his page reloads, and the next
      // press must still be mirrored (review r4)
      if (typeof v.crew === 'number' && v.crew < crewSeen) crewSeen = v.crew;
      if (typeof v.crew === 'number' && v.crew > crewSeen) {
        crewSeen = v.crew;
        if (v.follow) {
          const b = mapBox.querySelector('iframe').contentDocument.querySelector('#findcrew');
          if (b) { b.click(); pickSeen = JSON.stringify(v.pick || null); }
        }
      }
      if (!v.follow) {
        if (v.mode === 'system' && v.current && m.current() !== v.current && typeof m.enterSystem === 'function') { await m.enterSystem(v.current); snap = true; }
        else if (v.mode === 'sector' && m.mode() !== 'sector' && typeof m.toSector === 'function') { await m.toSector(); snap = true; }
        const pk = JSON.stringify(v.pick || null);
        if (v.pick !== undefined && pk !== pickSeen && here(m, v)) { pickSeen = pk; showPick(m, v.pick); }
      }
    } catch (e) { errors.push(String(e)); }
    mapBusy = false;
    if (goal !== v) followMap();
  }
  // Their screen is a display, not a control: the map's own controls, help, legend, timeline, ship button and Keeper
  // toggle are hidden, and nothing on it takes a click; the map and its right-hand panel's words stay.
  const DISPLAY_ONLY = '#help, #legend, #controls, #timeline, #findcrew, #lock, #keyin, #hint, #tip, #panel .back, #panel a.btn, #panel .linkbtn { display: none !important; }'
    + ' html, body, body * { pointer-events: none !important; }';
  function displayOnly() {
    let d = null;
    try { d = mapBox.querySelector('iframe').contentDocument; } catch (e) { d = null; }
    if (!d || !d.head || d.getElementById('playersDisplayOnly')) return;
    const st = d.createElement('style');
    st.id = 'playersDisplayOnly';
    st.textContent = DISPLAY_ONLY;
    d.head.append(st);
  }
  // the GM's display settings: set on their map's own controls, each with the event the map listens for (never the Keeper
  // layer), and the timeline's step by the map's setHorizon
  const TOGGLE_IDS = { traffic: 'traffic', labels: 'labelsOn', orbits: 'orbitsOn', trail: 'trailOn', zoom: 'zoomOn', fog: 'fogOn', heat: 'heatOn' };
  function applyLook(m, look) {
    if (!look) return;
    const w = mapBox.querySelector('iframe').contentWindow;
    const d = w.document;
    const skin = d.getElementById('skin');
    if (skin && typeof look.skin === 'string' && skin.value !== look.skin && [...skin.options].some((o) => o.value === look.skin)) {
      skin.value = look.skin;
      skin.dispatchEvent(new w.Event('change', { bubbles: true }));
    }
    for (const [k, id] of Object.entries(TOGGLE_IDS)) {
      const b = d.getElementById(id);
      if (b && typeof look[k] === 'boolean' && b.checked !== look[k]) { b.checked = look[k]; b.dispatchEvent(new w.Event('change', { bubbles: true })); }
    }
    const sp = d.getElementById('speed');
    if (sp && Number.isInteger(look.speed) && Number(sp.value) !== look.speed) { sp.value = String(look.speed); sp.dispatchEvent(new w.Event('input', { bubbles: true })); }
    if ('hz' in look && typeof m.setHorizon === 'function' && typeof m.horizon === 'function') {
      const want = look.hz === null ? Infinity : look.hz;
      if (m.horizon() !== want) m.setHorizon(look.hz);
    }
  }
  const here = (m, v) => (v.mode === 'system' ? m.current() === v.current : m.mode() === 'sector');
  // the GM's pick, as their own map would show it: never a camera flight (the camera is his)
  function showPick(m, p) {
    if (typeof m.onPick !== 'function') return;
    if (!p) return;
    if (p.type === 'ent' || p.type === 'route') m.onPick({ type: p.type, name: p.name }, false, false);
    else if (p.type === 'voyage') m.onPick({ type: 'voyage' }, false, false);
    else if (p.type === 'ship') {
      const s = (m.ships || []).find((x) => x && x.name === p.name);
      if (s) m.onPick({ type: 'ship', id: s.id }, false, false);
    } else if (p.type === 'none' && m.mode() === 'sector') {
      // the sector's own panel: the map's Escape puts it back (in a system, Escape would leave the system)
      const w = mapBox.querySelector('iframe').contentWindow;
      w.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    }
  }
  // every frame: ease the camera toward the GM's (a third of the way), snapping when close or on a new system
  const EASE = 0.3;
  const EPS = 1e-3;
  function ease() {
    requestAnimationFrame(ease);
    const v = goal;
    if (!v || !mapBox || mapBox.hidden || mapBusy || v.follow) return;
    const m = frameMap();
    if (!usable(m) || !here(m, v)) return;
    const c = m.camera.position;
    const t = m.controls.target;
    m.controls.enabled = false; // their mouse and its damping are off while the GM drives
    const k = snap ? 1 : EASE;
    snap = false;
    let far = 0;
    for (const [a, b] of [[c, v.pos], [t, v.target]]) {
      const nx = a.x + (b.x - a.x) * k;
      const ny = a.y + (b.y - a.y) * k;
      const nz = a.z + (b.z - a.z) * k;
      far = Math.max(far, Math.abs(b.x - nx), Math.abs(b.y - ny), Math.abs(b.z - nz));
      a.set(nx, ny, nz);
    }
    if (far < EPS) { c.set(v.pos.x, v.pos.y, v.pos.z); t.set(v.target.x, v.target.y, v.target.z); }
    if (typeof v.fov === 'number' && typeof m.camera.fov === 'number' && m.camera.fov !== v.fov) {
      m.camera.fov = v.fov;
      if (typeof m.camera.updateProjectionMatrix === 'function') m.camera.updateProjectionMatrix();
    }
    if (typeof m.controls.update === 'function') m.controls.update();
  }
  requestAnimationFrame(ease);

  function draw(next) {
    view = next;
    screen.innerHTML = R.renderPlayers(view);
    drawMap(view);
    fit();
    if (view && view.campaign) document.title = `${view.campaign} - players' screen`;
    if (probing) measure();
  }

  async function load() {
    const mine = ++ticket;
    try {
      const res = await fetch('/api/players/view', { cache: 'no-store' });
      if (!res.ok) throw new Error(String(res.status));
      const next = await res.json();
      if (mine === ticket) { draw(next); setOffline(false); }
    } catch (e) {
      if (mine === ticket) setOffline(true);
    }
  }

  function listen() {
    const es = new EventSource('/api/players/events');
    es.addEventListener('hello', () => { setOffline(false); load(); });
    es.addEventListener('view', (ev) => {
      ticket++; // an answer still on its way is older than this
      try { draw(JSON.parse(ev.data)); setOffline(false); } catch (e) { errors.push(String(e)); }
    });
    es.addEventListener('map', (ev) => {
      try { goal = JSON.parse(ev.data); } catch (e) { errors.push(String(e)); return; }
      followMap();
    });
    es.addEventListener('error', () => setOffline(true));
  }

  window.addEventListener('error', (ev) => { errors.push(String(ev.message)); if (probing) measure(); });
  window.addEventListener('unhandledrejection', (ev) => { errors.push(String(ev.reason)); if (probing) measure(); });
  // a window resized (the wall screen goes full-screen) fits its panels again
  let fitting = 0;
  window.addEventListener('resize', () => { cancelAnimationFrame(fitting); fitting = requestAnimationFrame(() => { fit(); if (probing) measure(); }); });
  if (probing) measure();
  load();
  listen();
}());
