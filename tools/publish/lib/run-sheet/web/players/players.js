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

  // The Map over everything (view.map, the GM's Show the players): their copy of it (/players/map) in a frame of its own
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
    }
    if (mapBox) mapBox.hidden = !up;
    if (up) followMap();
  }

  // The GM's map's view while it is up (the stream's `map`): the players' map goes where his is, by the map's own
  // navigation (enterSystem / toSector), then its camera. A system their copy does not have fails quietly there and they
  // stay where they were; a map without window.__map is shown, never moved. One view at a time, the newest kept.
  let mapView = null;
  let mapBusy = false;
  let mapWait = 0;
  async function followMap() {
    if (mapBusy || !mapView || !mapBox || mapBox.hidden) return;
    const f = mapBox.querySelector('iframe');
    let m = null;
    try { m = f.contentWindow ? f.contentWindow.__map : null; } catch (e) { m = null; }
    if (!m || !m.camera || !m.controls || typeof m.mode !== 'function') { clearTimeout(mapWait); mapWait = setTimeout(followMap, 500); return; }
    mapBusy = true;
    const v = mapView;
    mapView = null;
    try {
      if (v.mode === 'system' && v.current && m.current() !== v.current && typeof m.enterSystem === 'function') await m.enterSystem(v.current);
      else if (v.mode === 'sector' && m.mode() !== 'sector' && typeof m.toSector === 'function') await m.toSector();
      const there = v.mode === 'system' ? m.current() === v.current : m.mode() === 'sector';
      if (there) {
        m.camera.position.set(v.pos.x, v.pos.y, v.pos.z);
        m.controls.target.set(v.target.x, v.target.y, v.target.z);
        if (typeof m.controls.update === 'function') m.controls.update();
      }
    } catch (e) { errors.push(String(e)); }
    mapBusy = false;
    if (mapView) followMap();
  }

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
      try { mapView = JSON.parse(ev.data); } catch (e) { errors.push(String(e)); return; }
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
