/* What the two live Blades sheets (#1064) share in the browser: the scoundrel sheet (js/fitd-live.js) and the crew
   sheet (js/fitd-crew.js). One copy of each, so the two never drift:
   - the cleaning helpers anything read from storage or a server goes through before it is drawn;
   - the prototype's (v4) small page parts: the tap rule, the textarea grow, the toast with Undo, the keyboard on a
     clock segment, the vitals strip pinned under the site's header, the scroll to the phone tabs;
   - the Veteran picker's taps (the prototype's vetClick and vetCircles), for either sheet;
   - the redraw: the sheet is drawn again through its render module and replaces the old one, keeping the box being
     typed in (its unsaved text, caret, selection, scroll and focus); a redraw that is not a tap (a poll's) waits while
     a finger is down on the sheet, and while a box on it had a key in the last 10 s (replacing it would drop the
     keyboard on iOS), and comes on release, when the box is left, or after 10 s without a key.
   Pure parts are exported for Node tests; the page parts touch the DOM only when called. Browser global:
   window.BladesClient. Loaded after js/fitd-sheet.js (window.BladesSheet). */
(function (root) {
  'use strict';

  // ------------------------------------------------------------------ cleaning (pure)
  const clone = (o) => JSON.parse(JSON.stringify(o));
  const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
  const BAD_KEYS = ['__proto__', 'constructor', 'prototype'];
  // A whole number in [lo, hi]; `d` when it is no number at all.
  const intIn = (v, lo, hi, d) => { const n = Math.round(Number(v)); return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : d; };
  // Text of at most `max` characters; '' for anything not text.
  const text = (v, max) => (typeof v === 'string' ? v.slice(0, max) : '');
  const has = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
  // An object's own entries, the keys that could reach a prototype left out; none for a non-object.
  const entries = (o) => (isObj(o) ? Object.entries(o).filter(([k]) => !BAD_KEYS.includes(k)) : []);
  // The prototype's tap on a track: the box past the last filled fills to it; the last filled box empties itself.
  const tap = (cur, i) => (i === cur - 1 ? i : i + 1);
  const TYPE_QUIET_MS = 10000;

  const S = () => root.BladesSheet || (typeof module !== 'undefined' && module.exports ? require('./fitd-sheet.js') : null);

  // ------------------------------------------------------------------ the page's small parts
  const store = {
    get(k, d) { try { const v = JSON.parse(localStorage.getItem(k)); return v == null ? d : v; } catch (e) { return d; } },
    set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* private mode: this phone only */ } },
    del(k) { try { localStorage.removeItem(k); } catch (e) { /* as above */ } },
  };
  const grow = (t) => { t.style.height = 'auto'; t.style.height = t.scrollHeight + 2 + 'px'; };

  let toastT;
  function toast(msg, undo) {
    const old = document.querySelector('.bs-toast'); if (old) old.remove();
    const t = document.createElement('div'); t.className = 'bs-toast'; t.setAttribute('role', 'status');
    t.innerHTML = `<span>${S().esc(msg)}</span>${undo ? '<button type="button">Undo</button>' : ''}`;
    if (undo) t.querySelector('button').onclick = () => { undo(); t.remove(); };
    document.body.appendChild(t); clearTimeout(toastT); toastT = setTimeout(() => t.remove(), 5000);
  }
  // Enter or Space on a clock segment taps it.
  function keyActivate(el) {
    el.addEventListener('keydown', (e) => { if ((e.key === 'Enter' || e.key === ' ') && e.target.classList && e.target.classList.contains('seg')) { e.preventDefault(); e.target.dispatchEvent(new MouseEvent('click', { bubbles: true })); } });
  }
  // Pins the vitals strip just under the site's own pinned header, whatever its height.
  function pinTop() {
    const hd = [...document.querySelectorAll('body > header, body > nav, header, .site-header, .topnav')].find((e) => ['sticky', 'fixed'].includes(getComputedStyle(e).position));
    document.documentElement.style.setProperty('--vt', (hd ? Math.round(hd.getBoundingClientRect().height) : 0) + 'px');
  }
  function pinOnSheetPage() { if (document.body.classList.contains('bs-page')) { pinTop(); addEventListener('resize', pinTop); } }
  // After a phone tab is chosen: the tabs scrolled to just under the pinned vitals (only where the tabs show).
  function scrollToTabs(host) {
    const t = host.querySelector('.ptabs'), vit = host.querySelector('.vitals');
    if (t && getComputedStyle(t).display !== 'none') {
      const off = parseInt(getComputedStyle(document.documentElement).getPropertyValue('--vt')) || 0;
      scrollTo({ top: t.getBoundingClientRect().top + scrollY - off - vit.offsetHeight - 6 });
    }
  }
  // The code bar's shake, and focus to its box (the crew sheet's read-only nudge).
  function nudge(el) { if (!el) return; el.classList.remove('nudge'); void el.offsetWidth; el.classList.add('nudge'); }

  // ------------------------------------------------------------------ Veteran (the prototype's, for either sheet)
  // kind 'pc' picks from other playbooks, 'crew' from other crew types.
  const vetAll = (B, kind) => (kind === 'pc' ? B.playbooks : B.crews);
  // A Veteran tap; true when it was one. `restore` is the toast's Undo.
  function vetClick(B, kind, st, act, b, restore) {
    if (act === 'vet-open') { st.vetOpen = Number(b.dataset.i); const p = (st.veteran || [])[st.vetOpen]; st.vetSrc = p ? p.from : null; return true; }
    if (act === 'vet-src') { st.vetSrc = b.dataset.v; return true; }
    if (act === 'vet-cancel') { st.vetOpen = null; st.vetSrc = null; return true; }
    if (act === 'vet-pick') {
      const n = Number(b.dataset.i); st.veteran = st.veteran || [];
      while (st.veteran.length <= n) st.veteran.push(null);
      st.veteran[n] = { from: b.dataset.v, name: b.dataset.name }; st.vetOpen = null; st.vetSrc = null;
      toast(`${b.dataset.name} (${vetAll(B, kind)[b.dataset.v].name}): taken as Veteran`, restore);
      return true;
    }
    return false;
  }
  // After the Veteran circles change from `was` to `now`: open the picker on the first empty slot, or drop picks past `now`.
  function vetCircles(B, kind, st, was, now, restore) {
    st.veteran = (st.veteran || []).slice();
    if (now > was) { const n = [...Array(now).keys()].find((j) => !S().vetAbility(B, kind, st.veteran[j])); if (n != null) { st.vetOpen = n; st.vetSrc = null; } }
    else {
      const gone = st.veteran.slice(now).map((p) => S().vetAbility(B, kind, p)).filter(Boolean).map((a) => a.name);
      st.veteran = st.veteran.slice(0, now); if (st.vetOpen != null && st.vetOpen >= now) { st.vetOpen = null; st.vetSrc = null; }
      if (gone.length) toast(`Veteran: ${gone.join(', ')} dropped`, restore);
    }
  }

  // ------------------------------------------------------------------ the redraw
  // o: host (the stable `.fitd-sheet`), render() -> the new `.bs` HTML, textBox(el) -> the selector that finds a
  // text box again after a redraw (null for anything else), drawn() after each redraw.
  function createRedraw(o) {
    const host = o.host;
    let deferred = false, pressing = false, lastKey = 0, retry = null;
    function draw() {
      const a = document.activeElement, box = o.textBox(a);
      const keep = box && { value: a.value, start: a.selectionStart, end: a.selectionEnd, dir: a.selectionDirection, top: a.scrollTop };
      const old = host.querySelector(':scope > .bs');
      const tmp = document.createElement('div'); tmp.innerHTML = o.render();
      old.replaceWith(tmp.firstElementChild);
      host.querySelectorAll('textarea.auto').forEach(grow);
      const n = keep && host.querySelector(':scope > .bs ' + box);
      if (n) {
        n.value = keep.value;
        if (n.matches('textarea.auto')) grow(n);
        n.focus({ preventScroll: true });
        try { n.setSelectionRange(keep.start, keep.end, keep.dir || 'none'); } catch (e) { /* a box with no caret */ }
        n.scrollTop = keep.top;
      }
      deferred = false;
      if (o.drawn) o.drawn();
    }
    const typingNow = () => !!o.textBox(document.activeElement) && Date.now() - lastKey < TYPE_QUIET_MS;
    function later() {
      clearTimeout(retry); retry = null;
      if (!deferred || pressing) return;
      if (typingNow()) { retry = setTimeout(later, TYPE_QUIET_MS - (Date.now() - lastKey) + 50); return; }
      draw();
    }
    // A redraw that is not this phone's tap: now, or when the finger is up and the typing has paused.
    function drawSoon() {
      if (pressing || typingNow()) { deferred = true; later(); return; }
      draw();
    }
    host.addEventListener('input', (e) => { if (o.textBox(e.target)) lastKey = Date.now(); });
    host.addEventListener('focusout', () => setTimeout(later, 0));
    host.addEventListener('pointerdown', () => { pressing = true; });
    document.addEventListener('pointerup', () => { pressing = false; setTimeout(later, 0); });
    document.addEventListener('pointercancel', () => { pressing = false; setTimeout(later, 0); });
    document.addEventListener('input', (e) => { if (e.target.matches && e.target.matches('textarea.auto')) grow(e.target); });
    return { draw, drawSoon };
  }

  const api = {
    clone, isObj, BAD_KEYS, intIn, text, has, entries, tap, TYPE_QUIET_MS,
    store, grow, toast, keyActivate, pinTop, pinOnSheetPage, scrollToTabs, nudge, vetClick, vetCircles, createRedraw,
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.BladesClient = api;
})(typeof window !== 'undefined' ? window : globalThis);
