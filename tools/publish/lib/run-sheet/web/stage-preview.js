// Preview (Task 14): a floating mirror of the players' screen, their real page (/players) in an iframe, live (the page
// follows the server's own events), shrunk to fit. Closed until the top bar's Preview is pressed or a fight starts; drag it by its bar,
// resize it from its corner (it keeps the screen's 16:9 shape); where it sits and how big it is are remembered with the
// rest of the layout, under `stage:layout` (stage-layout.js). The frame takes no input: it is a picture. The server lets
// the sheet frame /players and nothing else.
(function () {
  'use strict';
  const MIN_W = 240;
  const BAR = 30; // the bar's height, for keeping it on screen
  const $ = (s) => document.querySelector(s);
  let box; let view; let frame; let btn; let place = null;
  let openedFor = null; // the fight it last opened itself for: closed by the GM in that fight, it stays closed
  // tests only: a test page (`?probe=1`) opens it with a fight only when it asks (`&autopreview=1`), so the floating box
  // never lands on a control the other tests click (stage-main.js's `stateId` is the same kind of switch)
  const params = new URLSearchParams(window.location.search);
  const AUTO = params.get('probe') !== '1' || params.get('autopreview') === '1';

  const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
  function kept() {
    const v = window.StageLayout && window.StageLayout.getPart ? window.StageLayout.getPart('preview') : null;
    return v && num(v.x) !== null && num(v.y) !== null && num(v.w) !== null ? { x: v.x, y: v.y, w: v.w } : null;
  }
  function keep() {
    if (window.StageLayout && window.StageLayout.setPart && place) window.StageLayout.setPart('preview', place);
  }
  function fit() {
    const w = box.getBoundingClientRect().width;
    frame.style.transform = `scale(${w / 1600})`;
    view.style.height = `${Math.round((w * 9) / 16)}px`;
  }
  function put(p) {
    const w = Math.round(Math.max(MIN_W, Math.min(window.innerWidth - 8, p.w)));
    const x = Math.round(Math.max(0, Math.min(window.innerWidth - Math.min(w, 120), p.x)));
    const y = Math.round(Math.max(0, Math.min(window.innerHeight - BAR, p.y)));
    place = { x, y, w };
    box.style.left = `${x}px`;
    box.style.top = `${y}px`;
    box.style.right = 'auto';
    box.style.width = `${w}px`;
    fit();
  }
  function open(on) {
    box.hidden = !on;
    btn.classList.toggle('on', on);
    btn.setAttribute('aria-pressed', String(on));
    if (on) {
      if (frame.getAttribute('src') !== '/players') frame.setAttribute('src', '/players');
      const k = kept();
      if (k) put(k); else fit();
    } else frame.removeAttribute('src'); // closed: nothing is loaded or listening
    if (window.StagePage) window.StagePage.probe();
  }

  // a held press followed until it is let go
  function follow(handle, start, move) {
    handle.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 || e.target.closest('button')) return;
      e.preventDefault();
      try { handle.setPointerCapture(e.pointerId); } catch (err) { /* moves still reach the handle */ }
      const s = start(e);
      const mv = (ev) => move(ev, s);
      const up = () => {
        handle.removeEventListener('pointermove', mv);
        handle.removeEventListener('pointerup', up);
        handle.removeEventListener('pointercancel', up);
        keep();
      };
      handle.addEventListener('pointermove', mv);
      handle.addEventListener('pointerup', up);
      handle.addEventListener('pointercancel', up);
    });
  }

  function build() {
    box = document.createElement('div');
    box.className = 'preview';
    box.id = 'preview';
    box.hidden = true;
    box.setAttribute('role', 'dialog');
    box.setAttribute('aria-label', "The players' screen");
    box.innerHTML = '<div class="pvbar" id="pvbar"><span class="dot"></span>Their screen, live<span class="sp"></span>'
      + '<button type="button" id="pvclose" title="Close (it stays live for them)" aria-label="Close the preview">×</button></div>'
      + '<div class="pvview" id="pvview"><iframe title="The players\' screen, live" tabindex="-1"></iframe></div>'
      + '<div class="pvgrip" id="pvgrip" title="Drag to resize" aria-hidden="true"></div>';
    document.body.appendChild(box);
    view = box.querySelector('#pvview');
    frame = box.querySelector('iframe');
    btn = $('#previewBtn');
    btn.addEventListener('click', () => open(box.hidden));
    box.querySelector('#pvclose').addEventListener('click', () => open(false));
    const bar = box.querySelector('#pvbar');
    follow(bar,
      (e) => { const r = box.getBoundingClientRect(); return { dx: e.clientX - r.left, dy: e.clientY - r.top, w: r.width }; },
      (ev, s) => put({ x: ev.clientX - s.dx, y: ev.clientY - s.dy, w: s.w }));
    follow(box.querySelector('#pvgrip'),
      (e) => { const r = box.getBoundingClientRect(); return { x: e.clientX, w: r.width, left: r.left, top: r.top }; },
      (ev, s) => put({ x: s.left, y: s.top, w: s.w + ev.clientX - s.x }));
    window.addEventListener('resize', () => { if (!box.hidden) { if (place) put(place); else fit(); } });
  }

  function init() {
    if (!window.StagePage || !$('#previewBtn')) return;
    build();
    window.StagePage.parts.push({
      name: 'preview',
      // a fight on this page (set up or running, a reload into one too) takes the Stage panel's place in the middle,
      // so the players' screen comes up here instead, once per fight
      render() {
        const f = window.StagePage.state().fight;
        if (!AUTO || !f || !$('#middle.fighting') || openedFor === f.id) return;
        openedFor = f.id;
        if (!box.hidden) return;
        open(true);
        // never placed by the GM: at the foot of the Wings, as wide as they are, off the fight's order and panel in the
        // middle and the cut on the right (the Wings folded: where the top bar's Preview puts it)
        const wings = $('#left') ? $('#left').getBoundingClientRect() : null;
        if (!kept() && wings && wings.width >= MIN_W + 8) {
          const w = wings.width - 8;
          put({ x: wings.left + 4, y: window.innerHeight - Math.round((w * 9) / 16) - BAR - 4, w });
        }
      },
      probe() {
        const r = box.hidden ? null : box.getBoundingClientRect();
        return { preview: { open: !box.hidden, x: r && Math.round(r.left), y: r && Math.round(r.top), w: r && Math.round(r.width) } };
      },
    });
  }
  init();
}());
