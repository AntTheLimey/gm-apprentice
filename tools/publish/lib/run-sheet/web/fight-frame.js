'use strict';
// The fight's frame on the run sheet (Stage fight plan, Task 5): the order's least width, the
// switch that puts the acting panel beside the order, the order / panel divider, and the boxes that keep their scroll
// through a redraw. The page owns where these sit and what it keeps; this holds the measures and the gestures. UMD like
// show.js: `module.exports` under node (the constants and `beside`, for tests), `window.RunSheetFightFrame` in the browser.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.RunSheetFightFrame = factory();
}(typeof self !== 'undefined' ? self : this, function () {
  const ORDER_FLOOR = 560;
  const ORDER_CAP = 860; // the order's width once the acting panel sits beside it
  // The acting panel's working width: it goes beside the order once the middle holds the order's least width and
  // this (review F10; final review P4.6, which replaced a fixed 1,200 px), and keeps at least this beside it.
  const ACT_W = 420;

  // The order's least width: its widest row with every item as tight as it goes (a chip at its 2.4 rem, the name
  // whole up to 14 rem), plus the order box's padding, the scroll box's gutter and the column's border. Never under 560.
  // `side` is the fight's column (`#side`); `parts` the page's parts (their `measureRows` and `nameCap`).
  // `nameMax` (px), where given, lowers the cap: a name added after Start reserves no more than the widest name had then,
  // and is cut with "…" in its row (its title holds it whole), so the columns keep their widths mid-fight. `out.name`
  // answers the widest name's reserved width, for the page to keep.
  function orderMin(d, parts, side, nameMax, out) {
    const ol = side && side.querySelector('ol.to');
    const fo = ol && ol.closest('.fo');
    if (!ol || !fo) return ORDER_FLOOR;
    ol.classList.add('measure');
    // the rows a part measures with as well (gm-fight.js measureRows: a row with every figure), taken out again below
    const extra = [];
    for (const part of parts) {
      for (const html of (part.measureRows && part.measureRows(d)) || []) {
        const t = document.createElement('template');
        t.innerHTML = String(html).trim();
        const li = t.content.firstElementChild;
        if (li) { li.setAttribute('aria-hidden', 'true'); ol.appendChild(li); extra.push(li); }
      }
    }
    let row = 0;
    // a row's second line (statuses that do not fit, a box's words) is never measured: it wraps
    // a name longer than its 6 rem least keeps its whole width (up to 14 rem) as its least, so a font wider than a
    // Mac's never cuts it: the row's other items shrink first
    // (a part may set its own: CoC's 11 rem, Task 38 fix round)
    const rem = parts.map((part) => part.nameCap && part.nameCap(d)).find((x) => typeof x === 'number' && x > 0) || 14;
    const cap = Math.min(rem * parseFloat(getComputedStyle(document.documentElement).fontSize || '16'), nameMax > 0 ? nameMax : Infinity);
    let widest = 0;
    for (const nm of ol.querySelectorAll(':scope > li > .nm')) {
      nm.style.minWidth = '';
      if (nm.scrollWidth > nm.clientWidth + 1) nm.style.minWidth = `${Math.ceil(Math.min(nm.scrollWidth, cap))}px`;
      widest = Math.max(widest, nm.getBoundingClientRect().width);
    }
    if (out) out.name = Math.ceil(widest);
    for (const li of ol.children) if (li.dataset.row2 === undefined) row = Math.max(row, li.scrollWidth + li.offsetWidth - li.clientWidth);
    for (const li of extra) li.remove();
    ol.classList.remove('measure');
    const round = fo.offsetWidth - ol.clientWidth + (side.offsetWidth - side.clientWidth);
    return Math.max(ORDER_FLOOR, Math.ceil(row + round));
  }

  // The acting panel beside the order, or under it: beside once the fight's width `fv` holds the order's least `ordMin`
  // and the panel's working width. `ordw` is the order's width (`--ordw`): up to its cap beside, else all of `fv`.
  function beside(fv, ordMin) {
    const on = fv >= ordMin + ACT_W;
    return { beside: on, ordw: on ? Math.max(ordMin, Math.min(ORDER_CAP, fv - ACT_W)) : fv };
  }

  // The panel's height the GM dragged (`--acth`, and `actset` while one is kept) on the element the fight's CSS reads.
  function applySplit(el, acth) {
    el.classList.toggle('actset', acth != null);
    if (acth != null) el.style.setProperty('--acth', `${acth}px`); else el.style.removeProperty('--acth');
  }

  // The order / panel divider (Ant, Session 17): drag it, or arrow keys on it, to share the fight column's height; a
  // double-click goes back to the default. Delegated: the fight view is redrawn under it. Once per page.
  // set(h): keep the panel's height (null: the default); save(): write it where the page keeps its layout;
  // apply(): lay the page out again; narrow(): the one-column layout, which grows with its content.
  function bindOrderSplit({ set, save, apply, narrow }) {
    const ACT_MIN = 80;
    const ORDER_KEEP = 120;
    const clampAct = (h, view) => Math.round(Math.max(ACT_MIN, Math.min(h, view.getBoundingClientRect().height - ORDER_KEEP)));
    let drag = null;
    document.addEventListener('pointerdown', (ev) => {
      const t = ev.target && ev.target.closest ? ev.target.closest('.fsplit') : null;
      // the one-column layout grows with its content: no height to share there (Codex)
      if (!t || ev.button !== 0 || narrow()) return;
      ev.preventDefault();
      drag = { id: ev.pointerId };
      document.body.classList.add('dragging', 'rowdrag');
    });
    document.addEventListener('pointermove', (ev) => {
      if (!drag || ev.pointerId !== drag.id) return;
      // the button let go where the page could not hear it (outside the window): the drag ends (both reviews)
      if (!(ev.buttons & 1)) { end(); return; }
      const view = document.querySelector('.fview');
      if (!view) return;
      set(clampAct(view.getBoundingClientRect().bottom - ev.clientY, view));
      apply();
    });
    function end() { if (!drag) return; drag = null; document.body.classList.remove('dragging', 'rowdrag'); save(); }
    document.addEventListener('pointerup', end);
    document.addEventListener('pointercancel', end);
    window.addEventListener('blur', end);
    document.addEventListener('dblclick', (ev) => { if (ev.target && ev.target.closest && ev.target.closest('.fsplit')) { set(null); save(); apply(); } });
    document.addEventListener('keydown', (ev) => {
      const t = ev.target && ev.target.closest ? ev.target.closest('.fsplit') : null;
      if (!t || (ev.key !== 'ArrowUp' && ev.key !== 'ArrowDown')) return;
      ev.preventDefault();
      const view = document.querySelector('.fview');
      const act = view && view.querySelector('.act');
      if (!act) return;
      set(clampAct(act.getBoundingClientRect().height + (ev.key === 'ArrowUp' ? 24 : -24), view));
      save();
      apply();
    });
  }

  // The boxes that scroll on their own (`data-keepscroll`) keep their place through a redraw: call before the redraw,
  // and call what it returns after.
  function keepScroll() {
    const kept = {};
    document.querySelectorAll('[data-keepscroll]').forEach((el) => { kept[el.dataset.keepscroll] = el.scrollTop; });
    return () => { document.querySelectorAll('[data-keepscroll]').forEach((el) => { if (kept[el.dataset.keepscroll]) el.scrollTop = kept[el.dataset.keepscroll]; }); };
  }

  return { ORDER_FLOOR, ORDER_CAP, ACT_W, orderMin, beside, applySplit, bindOrderSplit, keepScroll };
}));
