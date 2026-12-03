// Tonight, the right column's own page (the Stage plan, Task 12), a part of stage-main.js: drawn into #cards (a note opened
// from anywhere hides it, stage-find.js, and ← Tonight brings it back). With a Plan: the brief, then each beat as a
// compact card (its title, When and Who); a click selects that beat's scene on the left (nothing is shown to the players).
// With no Plan (the record): the record's cards, the same sections Read mode reads (`StageRead.sections`), one folding
// card each, the first open.
(function () {
  'use strict';
  const P = window.StagePage;
  const esc = P.esc;
  const $ = (s) => document.querySelector(s);
  const nameOf = (n) => String(n || '').replace(/^.*\//, '').replace(/\.md$/i, '');
  let drawn = 0;

  // the scene a beat opens: its own, or a hub's first place
  function sceneFor(m, beat) {
    const sc = m.scenes || [];
    const own = sc.find((x) => x.key === beat.key) || sc.find((x) => x.hub === beat.key);
    return own ? own.key : null;
  }
  function beatCard(m, b) {
    const who = (b.who || []).map((w) => esc(w.note ? nameOf(w.note) : String(w.name || '').replace(/_/g, ' '))).join(', ');
    const key = sceneFor(m, b);
    return `<button type="button" class="tbeat${b.contingency ? ' if' : ''}" data-tbeat="${esc(key || '')}"${key ? '' : ' disabled'} title="${key ? 'Open this scene on the left' : 'No scene for this beat'}"><b>${b.contingency ? 'If: ' : ''}${esc(b.title)}</b>${b.triggerHtml ? `<span class="tw"><i>When</i> ${b.triggerHtml}</span>` : ''}${who ? `<span class="tw"><i>Who</i> ${who}</span>` : ''}</button>`;
  }
  function html(m) {
    if (m.record && window.StageRead) {
      return window.StageRead.sections(m).map((s, i) => `<details class="tcard"${i === 0 ? ' open' : ''}><summary>${esc(s.title)}</summary><div class="tbody">${s.html}</div></details>`).join('');
    }
    let h = '';
    const b = m.brief;
    if (b && (b.overviewHtml || b.overview)) h += `<details class="tcard" open><summary>The Brief</summary><div class="tbody">${b.overviewHtml || esc(b.overview)}</div></details>`;
    const beats = (m.beats || []).filter((x) => !x.contingency).concat((m.beats || []).filter((x) => x.contingency));
    if (beats.length) h += `<div class="lab">Beats</div>${beats.map((x) => beatCard(m, x)).join('')}`;
    const clocks = Array.isArray(m.clocks) ? m.clocks : [];
    if (clocks.length) h += `<details class="tcard" open><summary>Clocks</summary><div class="tbody"><ul>${clocks.map((c) => `<li>${esc(typeof c === 'string' ? c : c.title || c.text || '')}</li>`).join('')}</ul></div></details>`;
    return h || '<p class="none">Nothing prepared for tonight.</p>';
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
#cards .tbeat { display: block; width: 100%; text-align: left; border: 1px solid var(--line); border-radius: 8px; background: var(--bg); color: var(--ink); font: inherit; font-size: 13px; padding: 6px 10px; margin: 4px 0; cursor: pointer; }
#cards .tbeat.if b { font-style: italic; }
#cards .tbeat:disabled { opacity: .55; cursor: default; }
#cards .tw { display: block; color: var(--muted); }
#cards .tw i { font: 500 11px var(--mono); text-transform: uppercase; margin-right: 4px; }
#cards .none { color: var(--muted); font-size: 13px; }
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
