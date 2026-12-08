'use strict';
// The run sheet's shared pieces (Stage fight plan, Task 3): names, faces and links; the two-click button; an arrivals
// cue; Points to land's marks and the action a mark sends; a panel's name for the GM. The Stage and its fight
// (stage-fight-host.js) bind these, so people are named one way (#950) and a point ticked anywhere writes the same Table
// Log line. UMD like show.js: `module.exports` under node (the tests), `window.RunSheetPageCommon` in the browser.
// Nothing here holds page state: the page passes its own model, state and ui in.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./show'), require('./state'));
  else root.RunSheetPageCommon = factory(root.RunSheetShow, root.RunSheetState);
}(typeof self !== 'undefined' ? self : this, function (SHOW, RS) {
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const stem = (p) => String(p || '').split('/').pop().replace(/\.md$/i, '');
  const encodePath = (p) => String(p).split('/').map(encodeURIComponent).join('/');
  const picUrl = (p) => (p ? `/vault/${encodePath(p)}` : null);
  // a link's words: a file's underscored name reads as words (#950: "Marcus_Hale" in Who's here)
  const words = (t) => (typeof t === 'string' && t.includes('_') && !/\s/.test(t.trim()) ? t.replace(/_+/g, ' ').trim() : t);
  // a picture file has no name of its own: its file name as words, no extension (cold drive: Find listed
  // "chitpur-road.jpg"); search.js names its picture hits the same way
  const PICTURE = /\.(jpe?g|png|webp|gif|svg|avif)$/i;
  const pictureWords = (p) => {
    const file = String(p || '').split('/').pop();
    const w = file.replace(PICTURE, '').replace(/[-_]+/g, ' ').replace(/\s+/g, ' ').trim();
    return w ? w.charAt(0).toUpperCase() + w.slice(1) : file;
  };

  // ------------------------------------------------------------------ names, faces and links
  // `getModel()` is read on every call: a page swaps its model when the vault changes.
  function names(getModel) {
    const M = () => getModel() || {};
    const noteInfo = (p) => (M().notes && M().notes[p]) || (M().placeNotes && M().placeNotes[p]) || null;
    const castOf = (p) => (M().cast || []).find((c) => c.note === p) || null;
    const pcOf = (p) => (M().pcs || []).find((x) => x.note === p) || null;
    // a place goes by its title, the reader's one rule (place-name.js): never a folder note's "index"
    // the no-Plan page names every note by the record's display name first (Task 11b, F11: never a raw file stem)
    const recName = (p) => { const r = M().record; return (r && r.names && r.names[p]) || null; };
    // a name that is only its file's stem reads as words (#950: "Adrien_de_Montferrand" on the sheet)
    const spaced = (p, n) => (typeof n === 'string' && n === stem(p) ? n.replace(/_/g, ' ') : n);
    const rawNameOf = (p) => { const rn = recName(p); if (rn) return rn; const pc = pcOf(p); if (pc) return pc.name; const c = castOf(p); if (c) return c.name; const n = noteInfo(p); return n ? (n.title || n.name) : PICTURE.test(String(p || '')) ? pictureWords(p) : stem(p); };
    const nameOf = (p) => spaced(p, rawNameOf(p));
    const portraitOf = (p) => { const pc = pcOf(p); if (pc && pc.portrait) return pc.portrait; const n = noteInfo(p); if (n && n.portrait) return n.portrait; const c = castOf(p); return c ? c.portrait : null; };
    const unmaskOf = (p) => { const n = noteInfo(p); return n && n.unmask ? n.unmask : null; };
    const isUnmasked = (d, p) => d.unmaskedNow.some((u) => u.note === p);
    const link = (p, text) => (p ? `<a class="lk" data-note="${esc(p)}">${esc(words(text) || nameOf(p))}</a>` : esc(words(text) || ''));
    function face(p, cls = 'face', d = null) {
      const um = d && isUnmasked(d, p) ? unmaskOf(p) : null;
      const pic = (um && um.portrait) || portraitOf(p);
      const nm = (um && um.name) || nameOf(p);
      if (pic) return `<img class="${cls}" src="${esc(picUrl(pic))}" alt="">`;
      return `<span class="${cls}" aria-hidden="true">${esc(String(nm || '?').trim().charAt(0).toUpperCase())}</span>`;
    }
    return { noteInfo, castOf, pcOf, recName, nameOf, rawNameOf, portraitOf, unmaskOf, isUnmasked, link, face };
  }

  // ------------------------------------------------------------------ the two-click button
  // The first click arms it (3 s), the second does it. `ui.armed` is the page's; `update` redraws the page.
  function createArm({ ui, update, now = () => Date.now(), later = (fn, ms) => setTimeout(fn, ms) }) {
    function armBtn(id, label, attrs, title = '') {
      const on = ui.armed && ui.armed.id === id && now() - ui.armed.at <= 3000;
      const cls = /class="([^"]*)"/.exec(attrs);
      const rest = attrs.replace(/\s*class="[^"]*"/, '');
      return `<button type="button" ${rest} data-arm="${esc(id)}" class="${cls ? cls[1] : ''} ${on ? 'arm' : ''}" title="${esc(title || label)}">${on ? 'Sure? click again' : esc(label)}</button>`;
    }
    // Taking something off: the first click arms, a second within 3 s does it.
    function armed(id, then) {
      const r = RS.armClick(ui.armed, id, now());
      ui.armed = r.armed;
      if (r.fire) { then(); return; }
      update();
      later(() => { if (ui.armed && ui.armed.id === id && now() - ui.armed.at > 3000) { ui.armed = null; update(); } }, 3100);
    }
    return { armBtn, armed };
  }

  // ------------------------------------------------------------------ an arrivals cue
  // While a fight runs, each person it names has Add to fight (a benched row is ticked in), whether or not the Who
  // line names them too (proof M1); else Bring in for anyone not here yet.
  function cueHTML(state, nameOf, b, a, inWho) {
    const f = state && state.fight;
    const fighting = (p) => Boolean(f) && f.rows.some((r) => r.note === p && r.in);
    const btn = (p) => {
      if (f) return fighting(p) ? '' : `<button type="button" data-faddcast="${esc(p)}" title="Tick ${esc(nameOf(p))} into the fight">Add ${esc(nameOf(p))} to the fight</button>`;
      return inWho.has(p) ? '' : `<button type="button" data-bringin="${esc(p)}" data-beat="${esc(b.key)}">Bring in ${esc(nameOf(p))}</button>`;
    };
    return `<div class="cue"><b>${esc(a.when)}:</b> <span>${a.textHtml || esc(a.text)}</span>${(a.people || []).map(btn).join('')}</div>`;
  }

  // ------------------------------------------------------------------ Points to land
  // A point's box (and its words) marks it landed, and any mark goes back with one click (audit S7); missed and
  // overtaken have a small button each, and a second click on the same one clears it.
  const PT = { '': '', landed: '✓', missed: '✗', overtaken: '⊘' };
  const PT_TITLE = { '': 'Not marked. Click: landed ✓', landed: 'Landed ✓. Click: clear', missed: 'Tried and missed ✗. Click: clear', overtaken: 'Overtaken ⊘. Click: clear' };
  const PT_ALT = [['missed', '✗', 'Tried and missed'], ['overtaken', '⊘', 'Overtaken']];
  const ptAltHTML = (p, b, st) => `<span class="ptalt">${PT_ALT.map(([m, sym, w]) => `<button type="button" class="mini ${st === m ? 'on' : ''}" data-ptalt="${m}" data-ptkey="${esc(p.key)}" data-ptfocus="${esc(`${p.key}:${m}`)}" data-beat="${esc(b.key)}" aria-pressed="${st === m}" title="${st === m ? `${w} ${sym}. Click: clear` : `${w} ${sym}`}" aria-label="${w}">${sym}</button>`).join('')}</span>`;
  // A click on a point's words is a click on its box; a link in them still opens its note (the caller tries links first).
  const pointButton = (el) => {
    const w = el && el.closest ? el.closest('.pt-t') : null;
    return w && w.parentElement ? w.parentElement.querySelector('button[data-pt]') : null;
  };
  // The action a point's box (`data-pt`) or one of its small buttons (`data-ptalt`, `data-ptkey`) sends: the box goes
  // unmarked to landed and any mark back to none; a button sets its mark, or none when the point already has it. The
  // Table Log line is written from the action's beat title and the point's words. Null for anything else.
  // A beat's point, or a hub place's own (`beat.spots[].points[]`): the point and the place it belongs to (null for the beat's).
  function findPoint(beat, key) {
    if (!beat) return {};
    const own = (beat.points || []).find((x) => x.key === key);
    if (own) return { p: own, sp: null };
    for (const sp of beat.spots || []) {
      const p = (sp.points || []).find((x) => x.key === key);
      if (p) return { p, sp };
    }
    return {};
  }
  // A place's scene key, the one rule (stage-points.js and the fight's cut both ask it): a hub's place is its own scene; a
  // beat of one place (a hub cut down to one, or a non-hub beat with `(at <its place>)`) is the beat's own scene, so its
  // lone place answers to the beat's key.
  const sceneKeyOf = (beat, sp) => ((beat && beat.spots) || []).length > 1 ? sp.key : beat.key;
  // The places of a fight's beat `b` with Points to land of their own that the fight is at: the Stage scene it started from
  // and the places its panels stand for, each by its spot key or (a beat of one place) the beat's key (Sol review I5): a fight
  // on a beat of one place is at that place. In the beat's order.
  function placesOfFight(f, b) {
    if (!f || !b) return [];
    const at = new Set([f.scene, f.beat].concat(f.groups || []).filter(Boolean));
    return (b.spots || []).filter((sp) => (at.has(sp.key) || at.has(sceneKeyOf(b, sp))) && (sp.points || []).length);
  }
  // A hub place's point says its place in the Table Log title (`Beat · Place`), as state.js's derive does.
  function pointMark(dataset, state, beats) {
    const d = dataset || {};
    if (!d.pt && !d.ptalt) return null;
    const key = d.pt || d.ptkey;
    const b = (beats || []).find((x) => x.key === d.beat) || null;
    const { p, sp } = findPoint(b, key);
    const cur = (state && state.points && state.points[key] && state.points[key].mark) || '';
    const want = d.pt ? (cur ? '' : 'landed') : (cur === d.ptalt ? '' : d.ptalt);
    return { type: 'mark', point: key, mark: want, beat: d.beat, beatTitle: b ? (sp ? `${b.title} · ${sp.name}` : b.title) : '', text: p ? p.text : '' };
  }
  // A point's row: its box, its words (a click on them takes the box), and the two small buttons. `st` is its mark.
  const pointRow = (p, b, st) => `<li class="${st}"><button class="ptb ${st}" data-pt="${esc(p.key)}" data-beat="${esc(b.key)}" type="button" title="${esc(PT_TITLE[st])}" aria-label="${esc(PT_TITLE[st])}">${PT[st]}</button><span class="pt-t">${p.textHtml || esc(p.text)}</span>${ptAltHTML(p, b, st)}</li>`;

  // ------------------------------------------------------------------ panels
  // A group's name for the GM: the beat's title, and the spot at a hub (`d` is the derived state: its beats).
  function groupLabel(key, d) {
    for (const b of (d && d.beats) || []) {
      if (b.key === key) return b.title;
      const sp = (b.spots || []).find((x) => x.key === key);
      if (sp) return `${b.title} · ${sp.name}`;
    }
    return key;
  }
  // The groups of PCs on the players' screen (show.js decides).
  const groups = (model, state) => (SHOW && model && state ? SHOW.groupsOf(model, state) : []);

  // ------------------------------------------------------------------ PCs in the fight on no screen (decision 6)
  // Off means off: a panel the GM took down stays down through a fight, so a ticked PC standing on it is in the fight but
  // on no panel the players can see. The GM's view says so (never the players'), who and where, with one button that
  // moves them all to the fight's panel (show.js strandedPcs decides who and where to). The page draws this and sends
  // `action` on a click of `[data-strand-move]`. `nameOf(note)` and `label(key)` are the page's. `{ html: '', action: null }`
  // when nobody is stranded; `action` is null when none of the fight's panels is up (nowhere to move them): then `putBack`
  // is the fight's start panel's key, which the page puts back up on a click of `[data-strand-up]`, sending `regroup` (when
  // not null) after it.
  // The panel a scene key answers to in the Plan as it is now, by the players' view's own rule (show.js groupsOf, standsAt):
  // a hub place's key is its own panel; a place of a beat of one place, or a place gone from its beat, is the beat's
  // panel (Sol final review: the put-back sent a spot key the players' view no longer draws). Any other key is itself.
  function panelKeyNow(model, key) {
    const beats = (model && model.beats) || [];
    for (const b of beats) {
      if (b.key === key) return key;
      if ((b.spots || []).some((x) => x.key === key)) return (b.spots || []).length > 1 ? key : b.key;
    }
    const beat = String(key).includes('.spot.') ? String(key).slice(0, String(key).indexOf('.spot.')) : null;
    return beat && beats.some((b) => b.key === beat) ? beat : key;
  }
  function stranded(model, state, { fightGroupKeys, nameOf, label }) {
    const s = SHOW && model && state ? SHOW.strandedPcs(model, state, { fightGroupKeys }) : { pcs: [] };
    if (!s.pcs.length) return { html: '', action: null };
    const n = s.pcs.length;
    const by = new Map();
    for (const x of s.pcs) {
      const k = x.at ? `at ${label(x.at)}` : 'placed nowhere';
      if (!by.has(k)) by.set(k, []);
      by.get(k).push(nameOf(x.note));
    }
    const where = [...by].map(([k, ns]) => `${ns.map(esc).join(', ')} (${esc(k)})`).join('; ');
    const to = s.target ? label(s.target.key) : null;
    // none of the fight's panels up (fix wave FV, C2): one button puts the fight's own start panel back up, by the same act
    // as its ▶ (the GM's click, never done for him); the note then recomputes, Move offered if still needed
    const f = state.fight || {};
    const first = to ? null : [f.scene].concat(Array.isArray(f.groups) ? f.groups : [], f.beat).find((k) => typeof k === 'string' && k) || null;
    const start = first ? panelKeyNow(model, first) : null;
    // the fight's keys that answer to that panel under another key (a hub cut down to one place): the put-back moves the
    // fight there too (`regroup`, sent with the put-back), so the panel that comes up carries the order (Sol FS review, I)
    const from = start ? [...new Set([f.scene].concat(Array.isArray(f.groups) ? f.groups : []).filter((k) => typeof k === 'string' && k && k !== start && panelKeyNow(model, k) === start))] : [];
    const regroup = from.length && f.id != null ? { type: 'fightRegroup', fight: f.id, from, to: start } : null;
    const btn = to ? ` <button type="button" class="primary" id="strandMove" data-strand-move="1">Move ${esc(n === 1 ? nameOf(s.pcs[0].note) : `all ${n}`)} to ${esc(to)}</button>`
      : start ? ` <button type="button" class="primary" id="strandUp" data-strand-up="${esc(start)}">\u25b6 Put ${esc(label(start))} back up</button>` : '';
    const html = `<div class="strand" id="strandNote" role="status"><b>${n} PC${n === 1 ? '' : 's'} in this fight ${n === 1 ? 'is' : 'are'} on no panel the players can see:</b> ${where}.${btn}</div>`;
    return { html, action: to ? s.move(to) : null, putBack: start, regroup: to ? null : regroup };
  }

  // The notice when the server kept a hand-changed Table Log aside (`record-kept`) (fix wave FV, C10)
  const keptText = (p) => `The Table Log was changed outside the sheet; the earlier text is kept at ${p}.`;

  // The notice when the Table Log could not be written (`record-failed`, or `record-failing` in the model's notices)
  const recordFailedText = (error) => `The Table Log could not be written: ${error || 'no reason given'}. The sheet keeps the state and tries again.`;

  return { esc, stem, encodePath, picUrl, words, pictureWords, names, createArm, keptText, recordFailedText, cueHTML, PT, PT_TITLE, PT_ALT, ptAltHTML, pointButton, pointMark, pointRow, findPoint, sceneKeyOf, placesOfFight, groupLabel, groups, stranded, panelKeyNow };
}));
