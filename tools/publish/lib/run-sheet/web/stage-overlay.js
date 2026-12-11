// Show over everything (the Stage design, "The players' screen"): one picture over every panel on the players' screen
// until the GM takes it down, a part of stage-main.js. Every picture on the GM page (the scene's details, the note on the
// right, Read, the pictures behind a scene, Find, Pinned, Maps and handouts, the crew, Tonight) carries a small ⤢: a click
// puts that picture up over everything, another picture replaces it, and the ⤢ of the picture up (drawn ■) takes it down.
// As in the approved prototype, the GM page draws the same picture over its middle column (#ov), with its caption, a bar
// "● Over everything on the players' screen" and "Take it down (Esc)": a click anywhere on it, or Escape, takes it down.
// Escape closes an open list or box first (Find, the add box, the picture search, a rename); the next Escape takes it down.
// The note on the right has "⤢ Show to table" (■ Take it down), and the Focus Detail's "⤢ Show the place alone"
// (stage-details.js #dAlone, data-ovpic) puts the place's picture up the same way.
//
// Safety: the players' view decides (players.js overlayOf, asked through `GET /api/overlayable`): a Keeper picture, a
// withheld person, a disguise's true face, a never-show word or a picture outside the vault never gets an active ⤢, only
// a disabled one whose title says why; until the server has answered the ⤢ waits, disabled.
//
// A picture's note (its caption on the players' screen, by the name rules faces go by) is the note it stands for where the
// page says so: a Find or Pinned hit, a person or thing in the scene, a PC, a picture behind the scene, the note open on
// the right (`data-ovnote`). A picture inside a note's text, Read or prep goes up by itself, with no caption.
(function () {
  'use strict';
  const P = window.StagePage;
  if (!P) return;
  const esc = P.esc;
  const $ = (s) => document.querySelector(s);
  const S = () => P.state() || {};
  const PC = window.RunSheetPageCommon;
  // where a picture on the GM page gets its ⤢: never the live strip, the players' preview or a fight's panes
  const SCOPE = '#detail, #noteView, #read, #find, #pins, #handouts, #crew, #cards';
  // a picture drawn small (a chip's face, a Find hit): the ⤢ stands beside it, not on it
  const SMALL = '.cr, .fchip .pic, .cbf';
  // pictures that never get one: a fight's face, the Focus Detail's "+ Add anyone or anything…" rows (their − is there), and
  // its Maps group (stage-maps.js draws its own ⤢, for a map's player half only: never on a GM half's picture)
  const NEVER = '.pfi, #dAddRes, #dMaps';
  // every button that puts a given picture up: the ⤢ icons and the Focus Detail's "⤢ Show the place alone"
  const BTNS = '.ovb[data-ovpic], #dAlone[data-ovpic]';
  const asked = new Map(); // `${pic}\n${note}` -> { state: 'asking' | 'ok' | 'no', why }
  let unmaskSig = '';

  const vaultPath = (src) => {
    const m = /^\/vault\/(.+)$/.exec(String(src || '').replace(/^https?:\/\/[^/]+/, ''));
    if (!m) return null;
    try {
      const p = m[1].split('/').map(decodeURIComponent).join('/');
      // a file at the vault's root keeps its folder mark, as Find gives it: a bare name would be looked up by name, and
      // could be a same-named file in _attachments instead
      return p.includes('/') ? p : `./${p}`;
    } catch (e) { return null; }
  };
  const isNote = (p) => typeof p === 'string' && /\.md$/i.test(p);
  const keyOf = (pic, note) => `${pic || ''}\n${note || ''}`;

  // What the players' view says of this picture over everything (asked once per picture and note until the model or an
  // Unmask changes); null while it is asked.
  function decision(pic, note) {
    const k = keyOf(pic, note);
    const got = asked.get(k);
    if (got) return got.state === 'asking' ? null : got;
    // an answer counts only while this request's entry is still the one held: a model reload or an Unmask clears `asked`
    // and asks again, and the older reply, arriving after, must not put its answer over the newer one
    const mine = { state: 'asking', why: '' };
    asked.set(k, mine);
    const q = [pic ? `pic=${encodeURIComponent(pic)}` : '', note ? `note=${encodeURIComponent(note)}` : ''].filter(Boolean).join('&');
    P.getJson(`/api/overlayable?${q}`).then((r) => {
      if (asked.get(k) !== mine) return;
      asked.set(k, r && r.ok ? { state: 'ok', why: '' } : { state: 'no', why: String((r && r.why) || "The players' screen would not show this") });
      refresh();
      P.probe();
    }).catch(() => { if (asked.get(k) === mine) asked.delete(k); });
    return null;
  }

  const current = () => window.RunSheetShow.overlayOf(S());
  // the picture up over everything now is this one (by its picture; a note-only overlay by its note)
  function isUp(pic, note) {
    const o = current();
    if (!o) return false;
    return o.pic ? o.pic === pic : (o.note || null) === (note || null);
  }

  function show(pic, note) {
    if (isUp(pic, note)) { takeDown(); return; }
    const d = decision(pic, note);
    if (!d || d.state !== 'ok') return;
    P.dispatch({ type: 'overlay', ...(pic ? { pic } : {}), ...(note ? { note } : {}) });
  }
  function takeDown() { P.dispatch({ type: 'overlay' }); }

  // ------------------------------------------------------------------ the ⤢ on every picture
  // The note a picture stands for, where the page says so (see the top); null for a picture in a text.
  function noteFor(img) {
    const own = img.closest('[data-ovnote]');
    if (own) return own.dataset.ovnote || null;
    if (img.closest('.nvbody, #read, .prep, #cards')) return null;
    for (const [sel, attr] of [['.fchip[data-hit]', 'hit'], ['[data-in]', 'in'], ['[data-crew]', 'crew'], ['[data-crewpc]', 'crewpc'], ['[data-back]', 'back']]) {
      const el = img.closest(sel);
      if (el && isNote(el.dataset[attr])) return el.dataset[attr];
    }
    return null;
  }
  function decorate(root) {
    const scope = root && root.querySelectorAll ? root : document;
    const imgs = [];
    if (scope.matches && scope.matches('img')) imgs.push(scope);
    for (const img of scope.querySelectorAll ? scope.querySelectorAll('img') : []) imgs.push(img);
    for (const img of imgs) {
      if (img.dataset.ov || !img.closest(SCOPE) || img.closest(NEVER)) continue;
      const pic = vaultPath(img.getAttribute('src'));
      if (!pic) continue;
      img.dataset.ov = '1';
      const note = noteFor(img);
      const host = img.closest('button') || img;
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'ovb';
      b.dataset.ovpic = pic;
      if (note) b.dataset.ovnote = note;
      b.textContent = '⤢';
      const box = host.parentElement;
      const small = host.closest(SMALL);
      if (small) {
        b.classList.add('sm');
        small.after(b);
      } else if (host === img && box && box.id === 'dPrev') {
        // the players' preview is placed already: the ⤢ sits in its corner, the picture left at its own shape
        b.classList.add('abs');
        box.append(b);
      } else {
        const wrap = document.createElement('span');
        wrap.className = 'ovw';
        if (getComputedStyle(host).display === 'block') wrap.classList.add('blk');
        host.before(wrap);
        wrap.append(host, b);
      }
      paint(b);
    }
  }
  // each ⤢ as it stands now: active, up (a click takes it down), waiting for the server, or refused with why
  function paint(b) {
    const pic = b.dataset.ovpic;
    const note = b.dataset.ovnote || null;
    const up = isUp(pic, note);
    const d = up ? { state: 'ok' } : decision(pic, note);
    const ok = Boolean(d && d.state === 'ok');
    const title = up ? 'Over everything on the players\' screen now: click to take it down'
      : !d ? 'Checking whether the players may see this…'
        : ok ? 'Show over everything on the players\' screen' : `Not shown to the players: ${d.why}`;
    b.disabled = !ok;
    // the prototype's flip: an icon shows ■ while its picture is up, a labelled button "■ Take it down"
    const label = b.id === 'dAlone' ? (up ? '■ Take it down' : '⤢ Show the place alone') : up ? '■' : '⤢';
    if (b.textContent !== label) b.textContent = label;
    b.classList.toggle('on', up);
    b.setAttribute('aria-pressed', String(up));
    if (b.title !== title) { b.title = title; b.setAttribute('aria-label', title); }
  }
  function refresh() {
    for (const b of document.querySelectorAll(BTNS)) paint(b);
    drawOv();
    drawNoteButton();
  }

  // ------------------------------------------------------------------ the note on the right: Show over everything
  // stage-find.js draws #nvBtns with an empty #nvShow slot; this fills it: the note's own picture over everything
  function noteOpen() { return window.StageFind && typeof window.StageFind.open === 'function' ? window.StageFind.open() : null; }
  function noteTarget(o) {
    if (!o || !o.loaded || o.failed) return null;
    if (/\.(jpe?g|png|webp|gif|svg|avif)$/i.test(o.path)) return { pic: o.path, note: null };
    return { pic: o.pic || null, note: o.path };
  }
  function drawNoteButton() {
    const slot = $('#nvShowSlot');
    if (!slot) return;
    const t = noteTarget(noteOpen());
    let h = '';
    if (t) {
      const up = isUp(t.pic, t.note);
      const d = up ? { state: 'ok' } : decision(t.pic, t.note);
      const ok = Boolean(d && d.state === 'ok');
      const title = up ? 'Over everything on the players\' screen now: click to take it down'
        : !d ? 'Checking whether the players may see this…'
          : ok ? 'Its picture over everything on the players\' screen, until you take it down' : `Not shown to the players: ${d.why}`;
      h = `<button type="button" id="nvShow" class="showb${up ? ' on' : ''}" data-ovnv="1" aria-pressed="${up}"${ok ? '' : ' disabled'} title="${esc(title)}">${up ? '■ Take it down' : '⤢ Show to table'}</button>`;
    }
    if (slot.dataset.drawn !== h) { slot.innerHTML = h; slot.dataset.drawn = h; }
  }

  // ------------------------------------------------------------------ over the middle column (the prototype's #ov)
  // the unmasks as on or off by note, the part of the state the overlay's face and caption turn on (each side's own clock
  // stamps them, so `at` is left out)
  const unmasksOf = (u) => JSON.stringify(Object.keys(u || {}).sort().map((k) => [k, Boolean(u[k] && u[k].on)]));
  // the players' resolved overlay for `o`, or null while the last answer was built on another overlay or other unmasks
  function theirs(o) {
    const scr = window.StageScreen && typeof window.StageScreen.overlay === 'function' ? window.StageScreen.overlay() : null;
    if (!scr || !scr.basis) return null;
    const b = window.RunSheetShow.overlayOf({ overlay: scr.basis.overlay });
    if (!b || b.pic !== o.pic || b.note !== o.note) return null;
    if (unmasksOf(scr.basis.unmask) !== unmasksOf(S().unmask)) return null;
    return scr;
  }
  function drawOv() {
    let el = $('#ov');
    const mid = $('#middle');
    if (!el && mid) {
      el = document.createElement('div');
      el.id = 'ov';
      mid.append(el);
    }
    if (!el) return;
    const o = current();
    if (!o) {
      if (el.dataset.drawn) { el.innerHTML = ''; el.dataset.drawn = ''; }
      el.hidden = true;
      return;
    }
    // what the players' screen shows, never the GM's own picture and name for the note: a disguise's mask and alias while
    // masked, the true face and name once unmasked, no caption where theirs has none. Taken from the players' own view
    // (stage-screen.js's last answer) only while that was built on this overlay and these unmasks; until then the bar alone.
    const got = theirs(o);
    const pic = got && got.shown ? got.shown.pic : null;
    const cap = got && got.shown ? got.shown.caption : null;
    const d = decision(o.pic, o.note);
    const refused = (got && !got.shown) || (d && d.state === 'no') ? `<span class="ovbad">The players' screen refuses it${d && d.state === 'no' ? `: ${esc(d.why)}` : ''}</span>` : '';
    // the shell (the overlay and its bar, Take it down) is drawn once and kept while a picture is up; only the picture,
    // caption and refusal inside it change, so the answer arriving between a press and its release never eats the click
    if (!el.querySelector('#ovUp')) {
      el.innerHTML = `<div class="overlay" id="ovUp" title="Click to take it down"><span class="ovpic" style="display:contents"></span><div class="bar"><span class="live"><span class="dot"></span>Over everything on the players' screen</span><span class="ovwhy" style="display:contents"></span><button type="button" class="pill primary" id="ovDown" title="Take the picture down: the players see the panels again">Take it down (Esc)</button></div></div>`;
      el.dataset.drawn = '1';
    }
    el.hidden = false;
    const up = el.querySelector('#ovUp');
    if (got) delete up.dataset.waiting; else up.dataset.waiting = '1';
    const slot = (sel, h) => { const x = el.querySelector(sel); if (x && x.dataset.h !== h) { x.innerHTML = h; x.dataset.h = h; } };
    slot('.ovpic', `${pic ? `<img src="${esc(PC.picUrl(pic))}" alt="">` : ''}${cap ? `<div class="cap">${esc(cap)}</div>` : ''}`);
    slot('.ovwhy', refused);
  }

  // ------------------------------------------------------------------ input
  document.addEventListener('click', (e) => {
    const b = e.target.closest && e.target.closest(`${BTNS}, #nvShow[data-ovnv], #ov .overlay`);
    if (!b) return;
    // the other parts' click handlers leave these buttons alone (no data key of theirs); a click anywhere on the picture
    // over the middle takes it down, as in the prototype
    if (b.closest('#ov')) { takeDown(); return; }
    if (b.id === 'nvShow') { const t = noteTarget(noteOpen()); if (t) show(t.pic, t.note); return; }
    show(b.dataset.ovpic, b.dataset.ovnote || null);
  });

  // Escape takes it down, unless it closes something first: a list or box with words in it (Find, the add box, the
  // picture search), a rename, the End of night box or the players' door. Those close on this press; the next one takes it
  // down. Read before their own handlers run (capture), since they empty the box as they close it.
  function escapeCloses(e) {
    const t = e.target;
    if (t && /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName) && (t.value || /^(dRename|renameIn)$/.test(t.id))) return true;
    const end = $('#endPanel');
    if (end && !end.hidden) return true;
    const door = $('.stage-door-pop');
    return Boolean(door && !door.hidden);
  }
  window.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape' || e.isComposing || !current() || escapeCloses(e)) return;
    e.preventDefault();
    takeDown();
  }, true);

  new MutationObserver((ms) => {
    for (const m of ms) for (const n of m.addedNodes) if (n.nodeType === 1 && (n.tagName === 'IMG' || n.querySelector('img'))) decorate(n);
  }).observe(document.body, { childList: true, subtree: true });

  // ------------------------------------------------------------------ looks
  const css = document.createElement('style');
  css.textContent = `
.ovw { position: relative; display: inline-block; max-width: 100%; vertical-align: top; }
.ovw.blk { display: block; width: fit-content; }
.ovw { min-width: 30px; } /* a tiny picture: its ⤢ stays on it, not out over a column's edge */
.ovw > .ovb, .ovb.abs { position: absolute; top: 4px; right: 4px; z-index: 1; }
.ovb { min-width: 22px; height: 22px; padding: 0 4px; border: 1px solid var(--line); border-radius: 5px; background: var(--panel); color: var(--ink); font-size: 13px; line-height: 1; cursor: pointer; opacity: .85; box-shadow: 0 1px 4px #0003; }
.ovb:hover, .ovb:focus-visible { opacity: 1; border-color: var(--lamp); color: var(--lamp); }
.ovb.on { opacity: 1; border-color: var(--live); color: var(--live); background: var(--lamp-soft); }
.ovb:disabled { opacity: .35; cursor: not-allowed; box-shadow: none; }
.ovb.sm { min-width: 20px; height: 20px; font-size: 12px; box-shadow: none; flex: none; }
`;
  document.head.appendChild(css);

  P.parts.push({
    name: 'overlay',
    onModel() { asked.clear(); },
    render() {
      // an Unmask changes what a person's picture may show: ask again
      const sig = JSON.stringify(S().unmask || {});
      if (sig !== unmaskSig) { unmaskSig = sig; asked.clear(); }
      decorate(document);
      refresh();
    },
    probe() {
      const o = current();
      const icons = Array.from(document.querySelectorAll(BTNS), (b) => ({ pic: b.dataset.ovpic, note: b.dataset.ovnote || null, on: b.classList.contains('on'), disabled: b.disabled, title: b.title, where: (b.closest('[id]') || {}).id || '' }));
      return { overlay: { up: o, icons } };
    },
  });
  window.StageOverlay = { show, takeDown, isUp, decision, refresh };
}());
