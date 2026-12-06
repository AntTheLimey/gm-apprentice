// Show over everything (the Stage design, "The players' screen"): one picture over every panel on the players' screen
// until the GM takes it down, a part of stage-main.js. Every picture on the GM page (the scene's details, the note on the
// right, Read, the pictures behind a scene, Find, Pinned, Maps and handouts, the crew, Tonight) carries a small ⤢: a click
// puts that picture up over everything, another picture replaces it, and the ⤢ of the picture up takes it down. The live
// strip ("LIVE: what the players see") names what is over everything, with ■ Take it down. Escape does not take it down
// (too easy to hit by accident).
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
  const asked = new Map(); // `${pic}\n${note}` -> { state: 'asking' | 'ok' | 'no', why }
  let unmaskSig = '';

  const vaultPath = (src) => {
    const m = /^\/vault\/(.+)$/.exec(String(src || '').replace(/^https?:\/\/[^/]+/, ''));
    if (!m) return null;
    try { return m[1].split('/').map(decodeURIComponent).join('/'); } catch (e) { return null; }
  };
  const isNote = (p) => typeof p === 'string' && /\.md$/i.test(p);
  const keyOf = (pic, note) => `${pic || ''}\n${note || ''}`;

  // What the players' view says of this picture over everything (asked once per picture and note until the model or an
  // Unmask changes); null while it is asked.
  function decision(pic, note) {
    const k = keyOf(pic, note);
    const got = asked.get(k);
    if (got) return got.state === 'asking' ? null : got;
    asked.set(k, { state: 'asking', why: '' });
    const q = [pic ? `pic=${encodeURIComponent(pic)}` : '', note ? `note=${encodeURIComponent(note)}` : ''].filter(Boolean).join('&');
    P.getJson(`/api/overlayable?${q}`).then((r) => {
      asked.set(k, r && r.ok ? { state: 'ok', why: '' } : { state: 'no', why: String((r && r.why) || "The players' screen would not show this") });
      refresh();
      P.probe();
    }).catch(() => { asked.delete(k); });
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
      if (img.dataset.ov || !img.closest(SCOPE) || img.closest('.pfi')) continue;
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
    b.classList.toggle('on', up);
    b.setAttribute('aria-pressed', String(up));
    if (b.title !== title) { b.title = title; b.setAttribute('aria-label', title); }
  }
  function refresh() {
    for (const b of document.querySelectorAll('.ovb[data-ovpic]')) paint(b);
    drawLive();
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
      h = `<button type="button" id="nvShow" class="showb${up ? ' on' : ''}" data-ovnv="1" aria-pressed="${up}"${ok ? '' : ' disabled'} title="${esc(title)}">${up ? '■ Take it down' : '⤢ Show over everything'}</button>`;
    }
    if (slot.dataset.drawn !== h) { slot.innerHTML = h; slot.dataset.drawn = h; }
  }

  // ------------------------------------------------------------------ the live strip
  function drawLive() {
    let el = $('#overNow');
    const top = $('#stageTop');
    if (!el && top) {
      el = document.createElement('div');
      el.id = 'overNow';
      el.className = 'mount overnow';
      const live = top.querySelector('.live');
      if (live) live.after(el); else top.prepend(el);
    }
    if (!el) return;
    const o = current();
    let h = '';
    if (o) {
      const name = o.note ? P.nameOf(o.note) : PC.pictureWords(o.pic);
      const d = decision(o.pic, o.note);
      const refused = d && d.state === 'no' ? ` <span class="ovbad">The players' screen refuses it: ${esc(d.why)}</span>` : '';
      const thumb = o.pic ? `<img class="ovt" src="${esc(PC.picUrl(o.pic))}" alt="">` : '';
      h = `${thumb}<span class="ovl">Over everything on their screen: <b>${esc(name)}</b>${refused}</span><button type="button" class="pill on" id="ovDown" title="Take the picture down: the players see the panels again">■ Take it down</button>`;
    }
    if (el.dataset.drawn !== h) { el.innerHTML = h; el.dataset.drawn = h; el.hidden = !h; }
  }

  // ------------------------------------------------------------------ input
  document.addEventListener('click', (e) => {
    const b = e.target.closest && e.target.closest('.ovb[data-ovpic], #nvShow[data-ovnv], #ovDown');
    if (!b) return;
    // the other parts' click handlers leave these buttons alone (no data key of theirs)
    if (b.id === 'ovDown') { takeDown(); return; }
    if (b.id === 'nvShow') { const t = noteTarget(noteOpen()); if (t) show(t.pic, t.note); return; }
    show(b.dataset.ovpic, b.dataset.ovnote || null);
  });

  new MutationObserver((ms) => {
    for (const m of ms) for (const n of m.addedNodes) if (n.nodeType === 1 && (n.tagName === 'IMG' || n.querySelector('img'))) decorate(n);
  }).observe(document.body, { childList: true, subtree: true });

  // ------------------------------------------------------------------ looks
  const css = document.createElement('style');
  css.textContent = `
.ovw { position: relative; display: inline-block; max-width: 100%; vertical-align: top; }
.ovw.blk { display: block; width: fit-content; }
.ovw > .ovb, .ovb.abs { position: absolute; top: 4px; right: 4px; z-index: 1; }
.ovb { min-width: 22px; height: 22px; padding: 0 4px; border: 1px solid var(--line); border-radius: 5px; background: var(--panel); color: var(--ink); font-size: 13px; line-height: 1; cursor: pointer; opacity: .85; box-shadow: 0 1px 4px #0003; }
.ovb:hover, .ovb:focus-visible { opacity: 1; border-color: var(--lamp); color: var(--lamp); }
.ovb.on { opacity: 1; border-color: var(--live); color: var(--live); background: var(--lamp-soft); }
.ovb:disabled { opacity: .35; cursor: not-allowed; box-shadow: none; }
.ovb.sm { min-width: 20px; height: 20px; font-size: 12px; box-shadow: none; flex: none; }
.overnow { display: flex; align-items: center; gap: 8px; padding: 4px 8px; margin: 4px 0; border: 1px solid var(--live); border-radius: 8px; background: var(--lamp-soft); font-size: 13px; }
.overnow .ovt { width: 40px; height: 30px; object-fit: cover; border-radius: 4px; }
.overnow .ovl { flex: 1; min-width: 0; }
.overnow .ovbad { color: var(--bad); }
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
      const icons = Array.from(document.querySelectorAll('.ovb[data-ovpic]'), (b) => ({ pic: b.dataset.ovpic, note: b.dataset.ovnote || null, on: b.classList.contains('on'), disabled: b.disabled, title: b.title, where: (b.closest('[id]') || {}).id || '' }));
      return { overlay: { up: o, icons } };
    },
  });
  window.StageOverlay = { show, takeDown, isUp, decision, refresh };
}());
