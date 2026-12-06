// The run sheet's crew box (one run sheet spec 5.1, Group 1 #4), a part of stage-main.js. It draws #crew in the left
// column: each PC and companion, a face, and where they stand (a scene's name, or "on no scene"; a scene not up they are
// planned for says so). A click on the scene's name selects that scene, as a click on the Scenes list does: nothing is
// sent, the players see nothing.
//
// On a session played from the record (spec 3.25), each PC the record left somewhere (`model.record.whereNow.byPc`) gets
// "Put <name> back there" under "left at <place>" (cold drive D3: named for the one PC it moves): one click, one PC, never automatic (the record says where they were, not where tonight
// starts). It puts the PC at a scene made at the table at that place, the one already there, else a new one
// (`tm-place-<hash of the place>`, so two PCs left at one place meet in one scene and a split party comes back split),
// then moves them there as the crew row does. A PC ticked into the running fight is never moved (spec 5.4).
(function () {
  'use strict';
  const P = window.StagePage;
  const esc = P.esc;
  const $ = (s) => document.querySelector(s);
  const M = () => P.model() || {};
  const S = () => P.state() || {};
  const SC = () => window.StageScenes;
  const picUrl = (p) => `/vault/${String(p).split('/').map(encodeURIComponent).join('/')}`;
  // "Ada Moss" -> "AM"; one word -> its first two letters
  const initials = (n) => { const w = String(n || '').trim().split(/\s+/).filter(Boolean); return (w.length > 1 ? w[0][0] + w[w.length - 1][0] : (w[0] || '').slice(0, 2)).toUpperCase(); };
  const shortName = (n) => (window.RunSheetFightMath ? window.RunSheetFightMath.shortName(n) : n);

  const crewList = () => (M().pcs || []).map((p) => ({ note: p.note, name: p.name, portrait: p.portrait, comp: false }))
    .concat((M().companions || []).map((p) => ({ note: p.note, name: p.name, portrait: p.portrait, comp: true })));
  // The scene key a note stands at: a hub's spot, else the beat (stage-details.js reads positions the same way).
  function standsAt(note) {
    const pos = (S().positions || {})[note];
    if (!pos || pos.off || !pos.beat) return null;
    const b = (M().beats || []).find((x) => x.key === pos.beat);
    return b && (b.spots || []).length > 1 && pos.spot ? pos.spot : pos.beat;
  }
  // the scene not up a note is planned for, if any
  function plannedAt(note) {
    const all = S().scenes || {};
    return Object.keys(all).find((k) => all[k] && Array.isArray(all[k].pcs) && all[k].pcs.includes(note)) || null;
  }
  // Whether a PC is ticked into the running fight (paused or not): moving them would take the players' order with them.
  const inFight = (note) => Boolean(S().fight && Array.isArray(S().fight.rows) && S().fight.rows.some((r) => r && r.kind === 'pc' && r.note === note && r.in));

  // ------------------------------------------------------------------ Put them where they were left
  const leftAt = (note) => {
    const r = M().record;
    const by = r && r.whereNow && r.whereNow.byPc;
    return by && typeof by[note] === 'string' && by[note] ? by[note] : null;
  };
  // a short, stable key for a place: the same in every tab
  function placeKey(place) {
    let h = 5381;
    for (const ch of String(place)) h = ((h * 33) ^ ch.codePointAt(0)) >>> 0;
    return `tm-place-${h.toString(36)}`;
  }
  // a scene made at the table at this place: one the state has, else one the improvised list has
  function tableSceneAt(place) {
    const keys = Object.keys(S().scenes || {}).concat((S().improvised || []).map((i) => i.key));
    return keys.find((k) => SC().made(k) === 'table' && SC().place(k) === place) || null;
  }
  function putBack(who) {
    const place = leftAt(who.note);
    if (!place) return;
    if (inFight(who.note)) { refuse(who); return; }
    const name = P.nameOf(place);
    let key = tableSceneAt(place);
    if (!key) {
      key = placeKey(place);
      P.dispatch({ type: 'improvise', key, title: name, place, quiet: true });
      P.dispatch({ type: 'sceneSeed', key, made: 'table', place, name });
      P.dispatch({ type: 'sceneName', key, name, made: 'table' });
    } else if (!(S().improvised || []).some((i) => i.key === key)) {
      // a scene the players' screen does not know yet as a panel (stage-details.js moveHere does the same)
      P.dispatch({ type: 'improvise', key, title: SC().name(key), place, quiet: true });
    }
    P.dispatch({ type: 'move', pc: who.note, to: { beat: key, spot: null, title: SC().name(key) }, companion: false });
  }
  // the notice for PCs held by the fight, here and in the scene's crew row (stage-details.js)
  function refuse(list) {
    const l = [].concat(list);
    P.note(`${l.map((p) => shortName(p.name)).join(', ')} ${l.length === 1 ? 'is' : 'are'} in the fight: end it or tick them out of it before moving them.`, { id: `crew-in-fight:${l.map((p) => p.note).join('|')}` });
  }

  // ------------------------------------------------------------------ drawing
  function where(p) {
    const at = standsAt(p.note);
    if (at) return { key: at, word: '' };
    const plan = plannedAt(p.note);
    if (plan) return { key: plan, word: 'planned for ' };
    return { key: null, word: '' };
  }
  function row(p) {
    const w = where(p);
    const face = p.portrait ? `<img class="cbf" src="${esc(picUrl(p.portrait))}" alt="">` : `<span class="cbf">${esc(initials(p.name))}</span>`;
    const at = w.key
      ? `<button type="button" class="cbat" data-crewsel="${esc(w.key)}" title="Open ${esc(SC().name(w.key))} (the players see nothing)">${esc(w.word)}${esc(SC().name(w.key))}</button>`
      : '<span class="cbat loose">on no scene</span>';
    let back = '';
    const place = p.comp ? null : leftAt(p.note);
    if (place) {
      const there = w.key && !w.word && SC().place(w.key) === place;
      back = there ? '' : `<div class="cbback"><small>left at ${esc(P.nameOf(place))}</small><button type="button" class="pill sm" data-crewback="${esc(p.note)}" title="${esc(`Put ${shortName(p.name)} at ${P.nameOf(place)}, where the record left them: the place goes up on the players' screen`)}">${esc(`Put ${shortName(p.name)} back there`)}</button></div>`;
    }
    return `<div class="cbrow" data-crewpc="${esc(p.note)}">${face}<span class="cbn">${esc(shortName(p.name))}${p.comp ? '<i> (companion)</i>' : ''}</span>${at}${back}</div>`;
  }
  function draw() {
    const el = $('#crew');
    if (!el || !SC()) return;
    const crew = crewList();
    const h = crew.length ? crew.map(row).join('') : '<p class="none">No PCs in the party.</p>';
    if (el.dataset.drawn !== h) { el.innerHTML = h; el.dataset.drawn = h; }
  }

  // ------------------------------------------------------------------ input
  document.addEventListener('click', (e) => {
    const t = e.target.closest('#crew [data-crewsel], #crew [data-crewback]');
    if (!t) return;
    if (t.dataset.crewsel != null) { SC().select(t.dataset.crewsel); return; }
    const who = crewList().find((p) => p.note === t.dataset.crewback);
    if (who) putBack(who);
  });

  const css = document.createElement('style');
  css.textContent = `
#crew .cbrow { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; padding: 3px 0; }
#crew .cbf { width: 28px; height: 28px; flex: none; border-radius: 50%; object-fit: cover; background: var(--line); display: inline-flex; align-items: center; justify-content: center; font: 600 11px var(--body); color: var(--muted); }
#crew .cbn { font-size: 13px; }
#crew .cbn i { color: var(--muted); font-style: normal; font-size: 11px; }
#crew .cbat { margin-left: auto; font-size: 12px; color: var(--muted); }
#crew button.cbat { background: none; border: 0; padding: 2px 4px; cursor: pointer; color: var(--lamp); font: inherit; font-size: 12px; text-align: right; }
#crew .cbback { flex-basis: 100%; display: flex; flex-wrap: wrap; align-items: center; gap: 4px 6px; padding-left: 34px; font-size: 12px; color: var(--muted); }
#crew .cbback small { flex: 1 1 auto; min-width: 6em; }
#crew .cbback button { flex: none; margin-left: auto; }
#crew .none { color: var(--muted); font-size: 13px; margin: 4px; }
`;
  document.head.appendChild(css);

  P.parts.push({
    name: 'crew',
    render: draw,
    probe() {
      return { crew: crewList().map((p) => { const w = where(p); return { note: p.note, at: w.key, planned: Boolean(w.word), leftAt: p.comp ? null : leftAt(p.note) }; }) };
    },
  });
  // Putting a scene up (▶, or ⤢ on a scene that is down) spends its PC plan, but a PC planned there who is in the fight
  // stays where they stand (the reducer keeps them: stage-state.js spend): said beforehand with the words above.
  function sayKept(key) {
    const st = (S().scenes || {})[key];
    if (!st || !Array.isArray(st.pcs) || !st.pcs.length || !window.RunSheetStage) return;
    const held = window.RunSheetStage.fighting(S());
    const kept = (M().pcs || []).filter((p) => st.pcs.includes(p.note) && held.has(p.note));
    if (kept.length) refuse(kept);
  }
  window.StageCrew = { standsAt, inFight, refuse, putBack, sayKept };
}());
