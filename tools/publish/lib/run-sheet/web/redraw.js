'use strict';
// The run sheet's redraw loop (Stage fight plan, Task 4), shared by `/` (gm.js) and the Stage: every change redraws
// the page whole, then puts focus, caret and half-typed words back; a press of the mouse holds the redraws until its
// click has landed (#852); an end-panel box whose words differ from the saved ones commits before the redraw that
// would swallow its `change`. Browser only: `window.RunSheetRedraw.create(opts)`, once per page, at the point in the
// page's script where these listeners belong (they are added when it is called).
//
// opts:
//   draw()            draws the page; `ready()` says whether there is anything to draw yet
//   ready()           true once the page has a model and a state
//   parts             the page's parts, read live: each part's `focusAttrs` and `afterPress`
//   focusAttrs        the page's own attributes that name a control across a redraw (`[attr="value"]`)
//   commitOnChange    the boxes that commit on `change` (see above). The commit marks the box (`dataset.sent`) and fires
//                     the box's `change` itself; the redraw then removes the box and the browser fires a second `change`.
//                     The page's change handler must drop that second one: `isEcho(ev)` says when, from this same
//                     selector (call it first thing; never keep a copy of the selector)
//   drafts            the boxes whose words are kept as drafts through a redraw (filled back only when empty)
//   typingScope       where a focused box's words are put back after a redraw
//   typingSelects     the lists that keep their pick the same way (#867, #933 review)
//   beforeUpdate()    runs before each update's redraw (the page's prunes)
//   reveal(el)        shows a thing a page mode hides before focus goes to it (#918); () => false when there is none
// An option left out takes its default; one passed as `undefined` overrides the default with undefined (Object.assign),
// so pass a page's own or leave the key out.
//
// create() returns { update, render, focusTo, focusKey, drawing(), pressing(), drafts(), isEcho(ev) }.
(function () {
  if (typeof window === 'undefined') return;
  function create(opts) {
    const o = Object.assign({
      ready: () => true, parts: [], focusAttrs: [], commitOnChange: '', drafts: '', typingScope: 'body', typingSelects: '',
      beforeUpdate: () => {}, reveal: () => false,
    }, opts);
    let drafts = {};

    // A control inside a pane marked `data-fscope` (the fight's cut) is named with its pane: the same point can be drawn
    // in the hidden scene details too, earlier on the page, and the plain key would find that copy first (Sol review).
    // Controls in no such pane keep their plain key.
    function focusKey(el) {
      const scope = el.closest ? el.closest('[data-fscope]') : null;
      const pre = scope ? `[data-fscope="${CSS.escape(scope.getAttribute('data-fscope'))}"] ` : '';
      for (const a of o.focusAttrs.concat(...o.parts.map((p) => p.focusAttrs || []))) {
        const v = el.getAttribute(a);
        if (v) return `${pre}[${a}="${CSS.escape(v)}"]`;
      }
      return el.id ? `#${CSS.escape(el.id)}` : null;
    }
    let committing = false;
    let renders = 0;

    // A press holds the redraws (review F1). Pressing the mouse leaves the box being edited, and its commit
    // redraws; a redraw between press and release replaces what is under the pointer, so no click fires.
    // The commit's action goes at once; the redraw waits until after the click (or a release with no click,
    // a cancelled press or the window losing focus), and then focus goes where the click put it. However long
    // the press is held: only a release that never comes is cut off, after 2 s.
    // `n` counts presses: a timer set for one press never ends the next (#852). On a slow machine a click's handler
    // can run long enough for the next press to be waiting; the browser takes that press before the timer the last
    // release set, and the timer would then drop the new press's hold, so a redraw mid-press ate its click.
    const press = { on: false, owed: false, timer: null, n: 0 };
    function endHold() {
      clearTimeout(press.timer);
      press.on = false;
      if (press.owed) { press.owed = false; update(); }
      // what a part owes the release, after the click has landed and the redraw has come (Task 23, D3c: the fight's held
      // rows are placed now, never on the press, so nothing moves under the pointer)
      for (const p of o.parts) if (p.afterPress) p.afterPress();
    }
    const endHoldOf = (n) => () => { if (press.n === n) endHold(); };
    document.addEventListener('pointerdown', (ev) => {
      if (ev.button !== 0) return;
      press.on = true;
      press.n++;
      clearTimeout(press.timer);
      // A release that never comes is cut off after 2 s. A press held that long ends its hold here, mid-press: the
      // redraw owed comes, and afterPress may place the fight's held rows (Task 23) while the button is still down.
      press.timer = setTimeout(endHoldOf(press.n), 2000);
    }, true);
    // the click's own handlers redraw as usual (capture, before them); a redraw still owed comes after them
    window.addEventListener('click', () => { press.on = false; }, true);
    window.addEventListener('click', endHold);
    // a release with no click: the click, when there is one, comes in the same task as the release
    document.addEventListener('pointerup', () => { if (press.on) setTimeout(endHoldOf(press.n), 0); }, true);
    document.addEventListener('pointercancel', endHold, true);
    window.addEventListener('blur', () => { if (press.on) endHold(); });

    // Focus a part moved on purpose (Tab to the next box): a redraw that finds focus on nothing puts it back
    // there, by the box's key, wherever its row now stands. Any press, or focus going elsewhere, forgets it.
    let wantFocus = null;
    function focusTo(key) {
      wantFocus = key;
      const el = key && document.querySelector(key);
      if (!el) return null;
      o.reveal(el);
      el.focus({ preventScroll: false });
      if (el.select) el.select();
      return el;
    }
    document.addEventListener('pointerdown', () => { wantFocus = null; }, true);
    document.addEventListener('focusin', (ev) => { if (wantFocus && ev.target.getAttribute && focusKey(ev.target) !== wantFocus) wantFocus = null; });

    // Every change: redraw, then put focus, caret and half-typed words back.
    function update() {
      if (press.on) { press.owed = true; return; }
      // called from inside a redraw (a box the redraw removes fires blur and change): once it is done
      if (drawing) { drawAgain = true; return; }
      press.owed = false;
      o.beforeUpdate();
      let a = document.activeElement;
      if ((!a || a === document.body) && wantFocus) a = document.querySelector(wantFocus) || a;
      if (!committing && o.commitOnChange && a && a.matches && a.matches(o.commitOnChange) && a.value.trim() !== a.defaultValue.trim()) {
        const before = renders;
        committing = true;
        // the redraw that follows removes the box, and the browser fires its own `change`: that one sends nothing
        a.dataset.sent = a.value;
        try { a.dispatchEvent(new Event('change', { bubbles: true })); } finally { committing = false; }
        if (renders !== before) return; // the change's action redrew
      }
      const sel = a && a !== document.body && a.getAttribute ? focusKey(a) : null;
      const caret = a && typeof a.selectionStart === 'number' ? [a.selectionStart, a.selectionEnd] : null;
      drafts = {};
      if (o.drafts) document.querySelectorAll(o.drafts).forEach((el) => { if (el.value) drafts[focusKey(el)] = el.value; });
      // the box being typed in keeps its words too (an end-panel box changes the state only on blur)
      // and a status list keeps the status arrowed to and not yet added (#867), a foe's visibility pick the one typed (#933 review)
      const typing = sel && a.closest && a.closest(o.typingScope) && (/^(INPUT|TEXTAREA)$/.test(a.tagName) || (o.typingSelects && a.matches && a.matches(o.typingSelects))) ? a.value : null;
      render();
      // a box whose owner changed in the redraw (the panel's amount, now an exchange's owed damage: #937 review) shows the
      // new owner's words, never the old typing, so what it shows is what Apply sends
      // and the mark that it was typed in (#940): a figure typed as the one worked out, put back into a box whose default is
      // now that figure, is still the GM's own when it is left
      // A text box nobody typed in (still its own default, no mark) takes the redraw's figure instead (#940 review: a worked-
      // out Dodge 8 focused while another window moves Speed to 6 shows 9 and still follows Speed; its old 8 put back would
      // be sent on Tab as the GM's own)
      const untouched = typing !== null && /^(INPUT|TEXTAREA)$/.test(a.tagName) && a.value === a.defaultValue && a.dataset.dirty === undefined;
      if (typing !== null && !untouched) {
        const el = document.querySelector(sel);
        if (el && (el.dataset.fpown || '') === (a.dataset.fpown || '')) {
          el.value = typing;
          if (a.dataset.dirty !== undefined) el.dataset.dirty = '';
        }
      }
      for (const [k, v] of Object.entries(drafts)) { const el = k && document.querySelector(k); if (el && !el.value) el.value = v; }
      if (sel) {
        const el = document.querySelector(sel);
        if (el) { el.focus({ preventScroll: true }); if (caret && el.setSelectionRange) try { el.setSelectionRange(caret[0], caret[1]); } catch (e) { /* not a text box */ } }
      }
    }

    // A focused box the redraw removes fires blur and change while `innerHTML` is being set; a redraw from
    // in there would throw ("the node to be removed is no longer a child"), leave the page half drawn and
    // focus on nothing. So the handlers can tell (`drawing()`), and a redraw asked for meanwhile comes after.
    let drawing = false;
    let drawAgain = false;
    function render() {
      if (drawing) { drawAgain = true; return; }
      drawing = true;
      try {
        if (o.ready()) { renders++; o.draw(); }
      } finally { drawing = false; }
      if (drawAgain) { drawAgain = false; setTimeout(update, 0); }
    }

    // the browser's own `change` for a commit-on-change box that `update` has just sent, fired as the redraw removes it
    const isEcho = (ev) => {
      const t = ev && ev.target;
      return Boolean(drawing && o.commitOnChange && t && t.matches && t.matches(o.commitOnChange) && t.dataset
        && t.dataset.sent !== undefined && t.dataset.sent === t.value);
    };

    return {
      update, render, focusTo, focusKey, isEcho,
      drawing: () => drawing,
      // a press of the main button is held (its redraws wait for the release)
      pressing: () => press.on,
      drafts: () => drafts,
    };
  }
  window.RunSheetRedraw = { create };
}());
