// The Stage's layout (Task 9): the side columns fold to nothing (a small floating tab at the edge opens each again)
// and widen by dragging their inner edge; the right column spreads over the middle with ⟨ Wide; the divider between
// the live panels and the details drags; the left column's sections fold. All of it is remembered per browser under
// one localStorage key, `stage:layout`, which holds layout only, never play state. A browser that keeps nothing
// (a private window, storage blocked) still works: the page starts from the defaults.
(function () {
  'use strict';
  const KEY = 'stage:layout';
  const MIN_SIDE = 200;
  const MIN_TOP = 100; // the panels keep at least this much
  const MIN_DETAIL = 120; // and so do the details
  const $ = (s) => document.querySelector(s);

  function read() {
    try {
      const v = JSON.parse(window.localStorage.getItem(KEY) || '{}');
      return v && typeof v === 'object' && !Array.isArray(v) ? v : {};
    } catch (e) { return {}; }
  }
  const L = read();
  function keep() { try { window.localStorage.setItem(KEY, JSON.stringify(L)); } catch (e) { /* not kept */ } }
  const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
  const clampSide = (w) => Math.round(Math.max(MIN_SIDE, Math.min(window.innerWidth * 0.6, w)));

  let grid;
  function setSide(side, px, save) {
    const w = clampSide(px);
    grid.style.setProperty(side === 'l' ? '--lw' : '--rw', `${w}px`);
    if (save) { L[`${side}w`] = w; keep(); }
  }
  function setTop(px, save) {
    const mid = $('#middle');
    const room = mid ? mid.getBoundingClientRect().height : window.innerHeight;
    const max = Math.max(MIN_TOP, room - MIN_DETAIL);
    const h = Math.round(Math.max(MIN_TOP, Math.min(max, px)));
    document.documentElement.style.setProperty('--top', `${h}px`);
    if (save) { L.split = h; keep(); }
  }
  function flag(cls, on) {
    grid.classList.toggle(cls, on);
    if (on) L[cls] = true; else delete L[cls];
    if (cls === 'rwide') $('#rwide').textContent = on ? '⟩ Back' : '⟨ Wide';
  }

  // a held press on a handle, followed until it is let go (pointer capture: the move goes on off the handle)
  function dragging(handle, onMove, onEnd) {
    handle.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      // Wide spreads the right column over the middle: its width then is not the column's own, never to be kept
      if (handle.dataset.side === 'r' && grid.classList.contains('rwide')) return;
      e.preventDefault();
      try { handle.setPointerCapture(e.pointerId); } catch (err) { /* no capture: moves still reach the handle */ }
      handle.classList.add('on');
      const start = onMove.start(e);
      const mv = (ev) => onMove(ev, start);
      const up = () => {
        handle.removeEventListener('pointermove', mv);
        handle.removeEventListener('pointerup', up);
        handle.removeEventListener('pointercancel', up);
        handle.classList.remove('on');
        onEnd();
      };
      handle.addEventListener('pointermove', mv);
      handle.addEventListener('pointerup', up);
      handle.addEventListener('pointercancel', up);
    });
  }

  function init() {
    grid = $('#grid');
    if (num(L.lw)) setSide('l', L.lw, false);
    if (num(L.rw)) setSide('r', L.rw, false);
    if (num(L.split)) setTop(L.split, false);
    grid.classList.toggle('lfold', L.lfold === true);
    grid.classList.toggle('rfold', L.rfold === true);
    flag('rwide', L.rwide === true && L.rfold !== true);

    $('#lfold').addEventListener('click', () => { flag('lfold', true); keep(); });
    $('#lunfold').addEventListener('click', () => { flag('lfold', false); keep(); });
    $('#rfold').addEventListener('click', () => { flag('rfold', true); flag('rwide', false); keep(); });
    $('#runfold').addEventListener('click', () => { flag('rfold', false); keep(); });
    $('#rwide').addEventListener('click', () => { flag('rwide', !grid.classList.contains('rwide')); keep(); });

    for (const g of document.querySelectorAll('.vgrip')) {
      const side = g.dataset.side;
      const col = side === 'l' ? $('#left') : $('#right');
      const move = (ev, s) => setSide(side, s.w + (side === 'l' ? ev.clientX - s.x : s.x - ev.clientX), false);
      move.start = (e) => ({ x: e.clientX, w: col.getBoundingClientRect().width });
      dragging(g, move, () => setSide(side, col.getBoundingClientRect().width, true));
    }

    // the live area is only as tall as its content, up to --top (fix wave FV, C1): the divider keeps where the GM let go
    // as that maximum, never the content's height, so one panel up today never shrinks the room many panels get later
    const split = $('#split');
    const top = $('#stageTop');
    let dragged = null;
    const moveSplit = (ev, s) => { dragged = s.h + ev.clientY - s.y; setTop(dragged, false); };
    moveSplit.start = (e) => { dragged = null; return { y: e.clientY, h: top.getBoundingClientRect().height }; };
    dragging(split, moveSplit, () => { if (dragged !== null) setTop(dragged, true); });
    // double-click puts the divider back where it started
    split.addEventListener('dblclick', () => { document.documentElement.style.removeProperty('--top'); delete L.split; keep(); });

    shut = new Set(Array.isArray(L.shut) ? L.shut.filter((x) => typeof x === 'string') : []);
    opened = new Set(Array.isArray(L.opened) ? L.opened.filter((x) => typeof x === 'string') : []);
    for (const d of document.querySelectorAll('details.sec[data-sec]')) {
      if (shut.has(d.dataset.sec)) d.open = false;
      d.addEventListener('toggle', () => {
        // a fold the page set itself (startOpen) is not the GM's choice
        if (d.dataset.auto === String(d.open)) { delete d.dataset.auto; return; }
        delete d.dataset.auto;
        const sec = d.dataset.sec;
        if (d.open) { shut.delete(sec); opened.add(sec); } else { shut.add(sec); opened.delete(sec); }
        L.shut = [...shut];
        L.opened = [...opened];
        keep();
      });
    }
  }
  let shut = new Set();
  let opened = new Set();

  // The left column's sections in the order a layout gives them (spec 5.1: a Plan session and one from the record order
  // them differently), by their `data-sec`; the drag handle stays last.
  function order(secs) {
    const left = $('#left');
    if (!left) return;
    const grip = $('#lgrip');
    for (const name of secs) {
      const d = left.querySelector(`:scope > details.sec[data-sec="${name}"]`);
      if (d) left.insertBefore(d, grip);
    }
  }
  // A section's fold as the layout starts it, unless the GM folded or opened it himself in this browser.
  function startOpen(sec, open) {
    if (shut.has(sec) || opened.has(sec)) return;
    const d = document.querySelector(`details.sec[data-sec="${sec}"]`);
    if (!d || d.open === open) return;
    d.dataset.auto = String(open);
    d.open = open;
  }

  // what the layout is now, for the page's probe (tests only)
  function probe() {
    if (!grid) return null; // asked before init (a slow load): nothing laid out yet
    return {
      lfold: grid.classList.contains('lfold'),
      rfold: grid.classList.contains('rfold'),
      rwide: grid.classList.contains('rwide'),
      shut: Array.from(document.querySelectorAll('details.sec[data-sec]:not([open])'), (d) => d.dataset.sec),
    };
  }

  // a part keeps its own small piece under the same key (Preview's place and size): read and written whole, so the
  // layout's own keys are never lost
  function getPart(name) { const v = L[name]; return v && typeof v === 'object' && !Array.isArray(v) ? v : null; }
  function setPart(name, value) { if (value == null) delete L[name]; else L[name] = value; keep(); }

  window.StageLayout = { init, probe, KEY, getPart, setPart, order, startOpen };
}());
