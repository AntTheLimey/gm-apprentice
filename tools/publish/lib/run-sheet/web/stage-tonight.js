// Tonight, the right column's own page (the Stage plan, Task 12), a part of stage-main.js: drawn into #cards (a note opened
// from anywhere hides it, stage-find.js, and ← Tonight brings it back). With a Plan: the brief, then each beat as a
// card of its Points still to land, tickable (a hub's places first, then "Anywhere here"); a click on a beat's title or a
// place's name selects that scene on the left (nothing is shown to the players).
// With no Plan (the record): the record's cards, the same sections Read mode reads (`StageRead.sections`), one folding
// card each, the first open.
// Either way, at the foot: the notes typed tonight under no scene, in a closed "Not under a scene (n)" fold (#tLoose),
// each with ✕ (two clicks; stage-details.js draws the list and handles it).
(function () {
  'use strict';
  const P = window.StagePage;
  const esc = P.esc;
  const $ = (s) => document.querySelector(s);
  let drawn = 0;
  let looseOpen = false; // the fold, kept as the GM left it through redraws
  document.addEventListener('toggle', (e) => { if (e.target && e.target.id === 'tLoose') looseOpen = e.target.open; }, true);
  function loose() {
    const list = ((P.state() && P.state().jots) || []).filter((j) => !j.beat);
    if (!list.length || !window.StageDetails) return '';
    return `<details class="tcard" id="tLoose"${looseOpen ? ' open' : ''}><summary>Not under a scene (${list.length})</summary><div class="tbody">${window.StageDetails.jotsHtml(list)}</div></details>`;
  }

  // the scene a beat opens: its own, or a hub's first place
  function sceneFor(m, beat) {
    const sc = m.scenes || [];
    const own = sc.find((x) => x.key === beat.key) || sc.find((x) => x.hub === beat.key);
    return own ? own.key : null;
  }
  // Each beat as its Points still to land (decision 8: the old title / When / Who cards "don't bring any value"). A hub's
  // places first, each its own list, then "Anywhere here". A tick drops the point off this list (the details panel still
  // shows it, to clear); tried and missed stays, marked. A beat with nothing open folds to one line. Rows are
  // stage-points.js's, so a click is the same `mark` as on the details panel.
  function beatCard(m, b) {
    const SP = window.StagePoints;
    const marks = (P.state() && P.state().points) || {};
    const key = sceneFor(m, b);
    const groups = SP.groupsForBeat(b);
    // the open touchpoints of the PCs placed at this beat's scenes go with its points, last
    const tps = SP.beatTouchpoints(m, P.state(), b);
    const total = SP.totalIn(groups) + tps.length;
    const open = SP.openIn(groups, marks) + tps.filter((t) => SP.isOpen(marks, t)).length;
    const done = total - open;
    const count = !total ? 'no points' : open ? `${open} open${done ? ` \u00b7 ${done} done` : ''}` : 'all landed';
    const head = `<button type="button" class="tbh" data-tbeat="${esc(key || '')}"${key ? '' : ' disabled'} title="${key ? 'Open this scene on the left' : 'No scene for this beat'}"><b>${b.contingency ? 'If: ' : ''}${esc(b.title)}</b><span class="tcount">${count}</span></button>`;
    if (!open) return `<div class="tbeat quiet${b.contingency ? ' if' : ''}" data-beat="${esc(b.key)}">${head}</div>`;
    const body = groups.map((g) => ({ g, shown: g.points.filter((p) => SP.isOpen(marks, p)) })).filter((x) => x.shown.length)
      .map(({ g, shown }) => `${g.name ? `<button type="button" class="tspot" data-tbeat="${esc(g.key || key || '')}" title="Open this place on the left">${esc(g.name)}</button>` : ''}<ul class="pts">${shown.map((p) => SP.rowHtml(p, b, marks)).join('')}</ul>`).join('')
      + (tps.some((t) => SP.isOpen(marks, t)) ? `<ul class="pts tps">${tps.filter((t) => SP.isOpen(marks, t)).map((t) => SP.tpRowHtml(t, b, marks)).join('')}</ul>` : '');
    return `<div class="tbeat stgpts${b.contingency ? ' if' : ''}" data-beat="${esc(b.key)}">${head}${body}</div>`;
  }
  function html(m) {
    if (m.record && window.StageRead) {
      return window.StageRead.sections(m).map((s, i) => `<details class="tcard"${i === 0 ? ' open' : ''}><summary>${esc(s.title)}</summary><div class="tbody">${s.html}</div></details>`).join('') + loose();
    }
    let h = '';
    const b = m.brief;
    if (b && (b.overviewHtml || b.overview)) h += `<details class="tcard" open><summary>The Brief</summary><div class="tbody">${b.overviewHtml || esc(b.overview)}</div></details>`;
    const beats = (m.beats || []).filter((x) => !x.contingency).concat((m.beats || []).filter((x) => x.contingency));
    if (beats.length) h += `<div class="lab">Points still to land</div>${beats.map((x) => beatCard(m, x)).join('')}`;
    const clocks = Array.isArray(m.clocks) ? m.clocks : [];
    if (clocks.length) h += `<details class="tcard" open><summary>Clocks</summary><div class="tbody"><ul>${clocks.map((c) => `<li>${esc(typeof c === 'string' ? c : c.title || c.text || '')}</li>`).join('')}</ul></div></details>`;
    return (h || '<p class="none">Nothing prepared for tonight.</p>') + loose();
  }

  document.addEventListener('click', (e) => {
    const t = e.target.closest('[data-tbeat]');
    if (!t || !t.closest('#cards') || !t.dataset.tbeat || !window.StageScenes) return;
    window.StageScenes.select(t.dataset.tbeat);
  });

  const css = document.createElement('style');
  css.textContent = `
#cards .tcard { border: 1px solid var(--line); border-radius: 8px; margin: 6px 0; background: var(--bg); }
#cards .tcard > summary { cursor: pointer; padding: 6px 10px; font-weight: 600; }
#cards .tbody { padding: 0 10px 8px; font-size: 13px; line-height: 1.45; }
#cards .tbody img { max-width: 100%; max-height: 200px; object-fit: contain; }
#cards .tbeat { border: 1px solid var(--line); border-radius: 8px; background: var(--bg); margin: 6px 0; padding: 4px 6px 6px; font-size: 13px; }
#cards .tbeat.quiet { padding-bottom: 4px; opacity: .8; }
#cards .tbh { display: flex; justify-content: space-between; align-items: baseline; gap: 8px; width: 100%; text-align: left; border: 0; background: none; color: var(--ink); font: inherit; padding: 2px 4px; cursor: pointer; }
#cards .tbh:disabled { cursor: default; }
#cards .tbeat.if .tbh b { font-style: italic; }
#cards .tcount { color: var(--muted); font-size: 12px; white-space: nowrap; }
#cards .tspot { display: block; border: 0; background: none; color: var(--muted); font: 600 12px/1.4 var(--mono); padding: 6px 4px 0; cursor: pointer; text-align: left; }
#cards .tspot:hover, #cards .tbh:hover b { text-decoration: underline; }
#cards .none { color: var(--muted); font-size: 13px; }
#cards .jots { margin: 2px 0; padding-left: 18px; }
#cards .jots li { display: flex; align-items: baseline; gap: 6px; }
#cards .jots .jt { flex: 1; }
#cards .jots .npx { border: 1px solid var(--line); background: var(--panel); color: var(--ink); border-radius: 5px; padding: 1px 6px; cursor: pointer; }
#cards .jots .npx.arm { color: var(--bad, #b33); border-color: var(--bad, #b33); }
`;
  document.head.appendChild(css);

  P.parts.push({
    name: 'tonight',
    render() {
      const el = $('#cards');
      const m = P.model();
      if (!el || !m) return;
      const h = html(m);
      if (el.dataset.drawn !== h) { el.innerHTML = h; el.dataset.drawn = h; drawn += 1; }
    },
    probe() {
      const el = $('#cards');
      return { tonight: { cards: el ? el.querySelectorAll('.tcard').length : 0, beats: el ? el.querySelectorAll('[data-tbeat]').length : 0, shown: el ? !el.hidden : false } };
    },
  });
}());
