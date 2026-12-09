// End of night (spec 5.7), a part of stage-main.js: the top bar's "End of night" button and its panel. Never required:
// nothing nags, and nothing is sent until the GM presses Save (closing it unsaved changes nothing).
// First, where each PC is: prefilled from where the run sheet last placed them, editable, with a one-line note each; what
// the GM changes or notes goes into "Last placed at the table" as his word. Then the system's own step (model.endOfNight,
// end-of-night.js): a GM award box (one amount for the party, a PC's own behind "per PC"), or reminders the GM puts on the
// players' screen with one click and takes down with another. No HP, Sanity, conditions, Luck figures or long rest.
(function () {
  'use strict';
  const P = window.StagePage;
  if (!P) return;
  const esc = P.esc;
  const $ = (s) => document.querySelector(s);
  let box = null;
  let btn = null;
  let perPc = false;
  // the session the open draft was typed for (CodeRabbit, PR #1014): the page moved to another session (a run sheet
  // restarted for it at the same address) closes the draft unsaved, so its words never go in as the new session's
  let draftFor = null;
  const sessionNow = () => (P.stateId ? P.stateId() : null);

  const m = () => P.model() || {};
  const eon = () => m().endOfNight || { award: null, reminders: [] };
  const pcsOf = () => (m().pcs || []).filter((p) => p && p.note);

  // Where the run sheet last placed a PC, as words ('' when nowhere): the scene's own name, else the place's.
  function placing(w) {
    if (!w || !w.beat || w.status === 'unplaced' || w.status === 'gone') return '';
    const st = P.state() || {};
    const scenes = st.scenes && typeof st.scenes === 'object' ? st.scenes : {};
    const sc = scenes[w.spot ? w.spot.key : w.beat.key];
    if (sc && typeof sc.name === 'string' && sc.name.trim()) return sc.name.trim();
    if (w.spot) return `${w.beat.title} · ${w.spot.name}`;
    const n = w.place && ((m().placeNotes || {})[w.place] || (m().notes || {})[w.place]);
    return (n && (n.title || ((n.gmNamed !== undefined ? n.gmNamed : n.named) && n.name))) || w.beat.title || '';
  }
  const rowsNow = () => {
    const d = P.derived();
    const by = new Map(((d && d.whereEnded) || []).map((w) => [w.pc, w]));
    return pcsOf().map((pc) => {
      const w = by.get(pc.note) || {};
      const placed = placing(w);
      return { note: pc.note, name: P.nameOf(pc.note) || pc.name || pc.note, placed, where: w.text || placed, note2: w.note || '' };
    });
  };

  function awardHtml() {
    const a = eon().award;
    if (!a) return '';
    const st = P.state() || {};
    const saved = st.end && st.end.award && typeof st.end.award === 'object' ? st.end.award : null;
    const byPc = (saved && saved.byPc) || {};
    const v = (x) => (typeof x === 'number' && Number.isFinite(x) ? String(x) : '');
    const unit = a.unit === 'cp' ? 'cp' : 'XP';
    const rows = perPc ? `<div class="eaw-pcs">${pcsOf().map((pc) => `<label class="erow"><span>${esc(P.nameOf(pc.note) || pc.name)}</span><input type="number" step="1" min="0" data-eaw-pc="${esc(pc.note)}" value="${esc(v(byPc[pc.note]))}" aria-label="${esc(`${a.label} for ${P.nameOf(pc.note) || pc.name}`)}"></label>`).join('')}</div>` : '';
    return `<section class="esec" id="eAward"><h3>${esc(a.label)}</h3>`
      + `<label class="erow"><span>The party</span><input type="number" step="1" min="0" id="eParty" value="${esc(v(saved && saved.party))}" aria-label="${esc(`${a.label} for the party`)}"> ${unit}</label>`
      + `<button type="button" class="pill sm" id="ePerPc" aria-pressed="${perPc}">per PC</button>${rows}`
      + '<p class="ehint">Blank is no award; wrap-up writes it to the sheets.</p></section>';
  }

  function remindHtml() {
    const list = eon().reminders || [];
    if (!list.length) return '';
    const up = (P.state() || {}).reminder;
    return `<section class="esec" id="eRemind"><h3>For the players</h3>${list.map((r) => {
      const on = Boolean(up && up.id === r.id);
      return `<div class="erem${on ? ' up' : ''}" data-erem="${esc(r.id)}"><b>${esc(r.label)}</b>`
        + (on ? `<span class="eon">On their screen</span><button type="button" class="pill sm" data-erem-down="${esc(r.id)}" aria-label="${esc(`Take ${r.label} down`)}">Take it down</button>`
          : `<button type="button" class="pill sm" data-erem-up="${esc(r.id)}" aria-label="${esc(`Put ${r.label} on their screen`)}">Put it on their screen</button>`)
        + '</div>';
    }).join('')}</section>`;
  }

  function fill() {
    const rows = rowsNow();
    box.innerHTML = '<div class="ebar"><b>End of night</b><span class="ehint">optional, all of it</span><span class="sp"></span>'
      + '<button type="button" id="eClose" title="Close without saving" aria-label="Close End of night without saving">×</button></div>'
      + '<div class="ebody"><section class="esec"><h3>Where they are</h3>'
      + (rows.length ? `<table class="ewhere"><tbody>${rows.map((r) => `<tr data-epc="${esc(r.note)}"><th scope="row">${esc(r.name)}</th>`
        + `<td><input type="text" data-ewhere="${esc(r.note)}" data-placed="${esc(r.placed)}" value="${esc(r.where)}" placeholder="not placed" aria-label="${esc(`Where ${r.name} is`)}"></td>`
        + `<td><input type="text" data-enote="${esc(r.note)}" value="${esc(r.note2)}" placeholder="a one-line note" aria-label="${esc(`A note on ${r.name}`)}"></td></tr>`).join('')}</tbody></table>`
        : '<p class="ehint">No PCs in this session.</p>')
      + `</section>${awardHtml()}<div class="eact"><button type="button" class="pill" id="eSave">Save</button></div>${remindHtml()}</div>`;
  }

  function open(on) {
    if (!box) return;
    if (on) {
      // the per-PC boxes open by themselves when a PC's own amount was saved
      const aw = ((P.state() || {}).end || {}).award;
      perPc = Boolean(aw && aw.byPc && Object.keys(aw.byPc).length);
      draftFor = sessionNow();
      fill();
    }
    box.hidden = !on;
    btn.classList.toggle('on', on);
    btn.setAttribute('aria-pressed', String(on));
    P.probe();
  }

  // the draft is for another session than the page shows now: closed, nothing sent, and the GM told
  function stale() {
    if (!box || box.hidden || draftFor === sessionNow()) return false;
    open(false);
    P.note('End of night closed unsaved: this page now shows another session. Open it again for this one.', { id: `end-stale:${sessionNow()}` });
    return true;
  }

  function save() {
    if (stale()) return;
    const where = {};
    const notes = {};
    for (const el of box.querySelectorAll('[data-ewhere]')) {
      const v = el.value.trim();
      // the placing left as it was is no word of the GM's: it stays the run sheet's hint
      where[el.dataset.ewhere] = v && v !== String(el.dataset.placed || '').trim() ? v : '';
    }
    for (const el of box.querySelectorAll('[data-enote]')) notes[el.dataset.enote] = el.value.trim();
    const action = { type: 'endSet', where, notes };
    const a = eon().award;
    if (a) {
      const party = $('#eParty');
      const byPc = {};
      for (const el of box.querySelectorAll('[data-eaw-pc]')) if (el.value.trim() !== '') byPc[el.dataset.eawPc] = Number(el.value);
      const pv = party && party.value.trim() !== '' ? Number(party.value) : null;
      action.award = pv === null && !Object.keys(byPc).length ? null : { unit: a.unit, party: pv, byPc };
    }
    P.dispatch(action);
    open(false);
  }

  // the per-PC boxes come and go without losing what was typed in the other boxes
  const keyOf = (el) => (el.dataset.ewhere ? `w:${el.dataset.ewhere}` : el.dataset.enote ? `n:${el.dataset.enote}` : el.id || `p:${el.dataset.eawPc}`);
  function togglePerPc() {
    const typed = new Map(Array.from(box.querySelectorAll('input'), (el) => [keyOf(el), el.value]));
    perPc = !perPc;
    const tmp = document.createElement('div');
    tmp.innerHTML = awardHtml();
    box.querySelector('#eAward').replaceWith(tmp.firstElementChild);
    for (const el of box.querySelectorAll('input')) if (typed.has(keyOf(el))) el.value = typed.get(keyOf(el));
    const b = box.querySelector('#ePerPc');
    if (b) b.focus();
  }

  function build() {
    const mount = $('#endTop');
    if (!mount) return;
    mount.innerHTML = '<button type="button" class="pill" id="endBtn" aria-pressed="false" title="Optional: where everyone ended, and the system\'s end-of-session step">End of night</button>';
    btn = mount.querySelector('#endBtn');
    box = document.createElement('div');
    box.className = 'endpanel';
    box.id = 'endPanel';
    box.hidden = true;
    box.setAttribute('role', 'dialog');
    box.setAttribute('aria-label', 'End of night');
    document.body.appendChild(box);
    btn.addEventListener('click', () => open(box.hidden));
    // Escape closes it, as it closes the players' door (cold drive D9), focus back on its button; what is typed is kept
    document.addEventListener('keydown', (e) => {
      if (e.key !== 'Escape' || !box || box.hidden) return;
      open(false);
      if (btn) btn.focus();
    });
    box.addEventListener('click', (e) => {
      const t = e.target.closest('button');
      if (!t) return;
      if (t.id === 'eClose') open(false);
      else if (t.id === 'eSave') save();
      else if (t.id === 'ePerPc') togglePerPc();
      else if (t.dataset.eremUp) {
        const r = (eon().reminders || []).find((x) => x.id === t.dataset.eremUp);
        if (r) P.dispatch({ type: 'remind', item: { id: r.id } });
      } else if (t.dataset.eremDown) P.dispatch({ type: 'remind', item: null });
    });
  }

  const css = document.createElement('style');
  css.textContent = `
.endpanel { position: fixed; top: calc(var(--toph, 48px) + 8px); right: 12px; z-index: 40; width: min(560px, calc(100vw - 24px));
  max-height: calc(100vh - var(--toph, 48px) - 24px); overflow: auto; background: var(--panel); border: 1px solid var(--line);
  border-radius: 10px; box-shadow: 0 10px 32px rgba(0,0,0,.25); font-size: 13px; }
.endpanel .ebar { display: flex; align-items: center; gap: 8px; padding: 8px 12px; border-bottom: 1px solid var(--line); position: sticky; top: 0; background: var(--panel); }
.endpanel .ebar .sp { flex: 1; }
.endpanel .ebar button { border: 0; background: none; font-size: 18px; cursor: pointer; color: var(--ink); }
.endpanel .ebody { padding: 4px 12px 12px; }
.endpanel h3 { font-size: 13px; margin: 10px 0 6px; }
.endpanel .ehint { color: var(--muted); font-size: 12px; }
.endpanel .ewhere { width: 100%; border-collapse: collapse; }
.endpanel .ewhere th { text-align: left; font-weight: 600; padding: 3px 6px 3px 0; white-space: nowrap; }
.endpanel .ewhere td { padding: 3px 0 3px 4px; }
.endpanel input[type=text] { width: 100%; }
.endpanel input[type=number] { width: 6em; }
.endpanel .erow { display: flex; align-items: center; gap: 8px; margin: 4px 0; }
.endpanel .erow > span { min-width: 8em; }
.endpanel .eaw-pcs { margin-top: 6px; }
.endpanel .eact { margin: 10px 0 4px; }
.endpanel .erem { display: flex; align-items: center; gap: 8px; margin: 6px 0; }
.endpanel .erem b { flex: 1; }
.endpanel .erem.up b { color: var(--lamp); }
.endpanel .eon { color: var(--muted); font-size: 12px; }
`;
  document.head.appendChild(css);

  build();
  P.parts.push({
    name: 'end',
    // only the reminders follow the state while it is open: the boxes keep what the GM is typing
    render() {
      if (!box || box.hidden || stale()) return;
      const sec = box.querySelector('#eRemind');
      if (!sec) return;
      const h = remindHtml();
      if (sec.outerHTML !== h) { const tmp = document.createElement('div'); tmp.innerHTML = h; sec.replaceWith(tmp.firstElementChild); }
    },
    probe() {
      const up = (P.state() || {}).reminder;
      return { endOfNight: { open: Boolean(box && !box.hidden), rows: box ? box.querySelectorAll('[data-epc]').length : 0, reminder: up ? up.id : null } };
    },
  });
}());
