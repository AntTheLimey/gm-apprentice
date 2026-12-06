// Tonight, the Reference Panel's own page (the Stage plan, Task 12), a part of stage-main.js: drawn into #cards (a note opened
// from anywhere hides it, stage-find.js, and ← Tonight brings it back). With a Plan: the brief, then each beat as a
// card of its Points still to land, tickable (a hub's places first, then "Anywhere here"); a click on a beat's title or a
// place's name selects that scene on the left (nothing is shown to the players).
// From the record: the clock ticking now leads, then Last time, World, Handoff and intentions (recordHtml); the record's
// cards are in the left column's Threads (stage-threads.js).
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
  // Played from the record (spec 5.1): the clock ticking now, then Last time, the World, the Handoff and what the players
  // said they'd do; anything the record carries in the background folded at the end. The record's cards are in the
  // Threads section on the left (stage-threads.js), ranked near the crew.
  function recordHtml(r) {
    const html = (h, md) => h || esc(md || '');
    const card = (title, body, open, cls = '') => (body ? `<details class="tcard${cls}"${open ? ' open' : ''}><summary>${esc(title)}</summary><div class="tbody">${body}</div></details>` : '');
    const cu = r.comingUp || {};
    const lead = cu.lead;
    let h = '';
    if (lead) {
      const link = (p) => `<a class="lk" data-note="${esc(p)}">${esc(P.nameOf(p))}</a>`;
      const sched = lead.scheduleHtml || (lead.schedule || []).map(esc);
      const people = (lead.people || []).map(link).join(' · ');
      const body = `<p class="tclock"><b>${html(lead.titleHtml, lead.title)}</b>${lead.place ? ` <span class="tat">at ${link(lead.place)}</span>` : ''}</p>`
        + (people ? `<p class="tsub">People</p><p>${people}</p>` : '')
        + ((lead.hits || []).length ? `<p class="tsub">What could hit this</p><p>${lead.hits.map(link).join(' · ')}</p>` : '')
        + (sched.length ? `<p class="tsub">Schedule</p><ul>${sched.map((x) => `<li>${x}</li>`).join('')}</ul>` : '')
        + '<p><button type="button" class="thb mk" data-thclock="1" title="A scene made at the table for this clock, with its place and people">+ Make it a scene</button></p>';
      h += card('The clock ticking now', body, true, ' tlead');
    }
    if (r.lastTime) h += card('Last time', html(r.lastTime.recapHtml, r.lastTime.recap).trim(), !lead);
    if (r.world) {
      const w = r.world;
      const each = (xs, hs) => (xs || []).map((x, i) => html((hs || [])[i], x));
      const li = (w.date ? [`<li><b>Date:</b> ${html(w.dateHtml, w.date)}</li>`] : [])
        .concat(each(w.threats, w.threatsHtml).map((x) => `<li><b>Threat:</b> ${x}</li>`), each(w.clocks, w.clocksHtml).map((x) => `<li><b>Clock:</b> ${x}</li>`));
      h += card('The world', li.length ? `<ul>${li.join('')}</ul>` : '', false);
    }
    const ho = html(cu.handoffHtml, cu.handoff).trim();
    h += card('Handoff', ho, false);
    const inSched = new Set((lead && lead.schedule) || []);
    const said = (cu.intentions || []).map((t, i) => [t, (cu.intentionsHtml || [])[i] || esc(t)]).filter(([t]) => !inSched.has(t)).map((x) => x[1]);
    h += card("What the players said they'd do", said.length ? `<ul>${said.map((x) => `<li>${x}</li>`).join('')}</ul>` : '', false);
    h += card('Background', (r.background || []).length ? `<ul>${r.background.map((b) => `<li>${html(b.mdHtml, b.md)}</li>`).join('')}</ul>` : '', false);
    return h || `<p class="none">${esc(cu.empty || 'Nothing on the record.')}</p>`;
  }
  function html(m) {
    if (m.record) return recordHtml(m.record) + loose();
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
#cards .tcard { border: 1px solid var(--line); border-radius: 8px; margin: 6px 0; background: var(--raise); }
#cards .tcard > summary { cursor: pointer; padding: 6px 10px; font-weight: 600; }
#cards .tbody { padding: 0 10px 8px; font-size: 13px; line-height: 1.45; }
#cards .tbody img { max-width: 100%; max-height: 200px; object-fit: contain; }
#cards .tbeat { border: 1px solid var(--line); border-radius: 8px; background: var(--raise); margin: 6px 0; padding: 4px 6px 6px; font-size: 13px; }
#cards .tbeat.quiet { padding-bottom: 4px; opacity: .8; }
#cards .tbh { display: flex; justify-content: space-between; align-items: baseline; gap: 8px; width: 100%; text-align: left; border: 0; background: none; color: var(--ink); font: inherit; padding: 2px 4px; cursor: pointer; }
#cards .tbh:disabled { cursor: default; }
#cards .tbeat.if .tbh b { font-style: italic; }
#cards .tcount { color: var(--muted); font-size: 12px; white-space: nowrap; }
#cards .tspot { display: block; border: 0; background: none; color: var(--muted); font: 600 12px/1.4 var(--body); padding: 6px 4px 0; cursor: pointer; text-align: left; }
/* the rows compact, as the prototype's (P2 stage-tonight.js at 1cd7c945): a 22 px box, a hairline between rows */
#cards ul.pts { list-style: none; margin: 2px 0 0; padding: 0; }
#cards ul.pts li { display: grid; grid-template-columns: 26px minmax(0, 1fr) auto; gap: 6px; align-items: start; padding: 4px 2px; border-top: 1px solid var(--line); line-height: 1.4; }
#cards ul.pts li > span { padding-top: 0; }
#cards .ptb { min-width: 22px; width: 22px; height: 22px; border: 1.5px solid var(--line); border-radius: 4px; background: var(--panel); color: var(--ink); cursor: pointer; padding: 0; font-size: 13px; line-height: 1; }
#cards .ptb.missed { border-color: var(--bad); color: var(--bad); }
#cards ul.pts .ptalt { padding-top: 0; }
#cards ul.pts .ptalt .mini { border-radius: 4px; font-size: 12px; }
#cards .tspot:hover, #cards .tbh:hover b { text-decoration: underline; }
#cards .none { color: var(--muted); font-size: 13px; }
#cards .tlead { border-color: var(--lamp); }
#cards .tsub { color: var(--muted); font: 600 12px var(--body); margin: 8px 0 2px; }
#cards .tat { color: var(--muted); }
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
      return { tonight: { cards: el ? el.querySelectorAll('.tcard').length : 0, beats: el ? el.querySelectorAll('[data-tbeat]').length : 0, shown: el ? !el.hidden : false, titles: el ? Array.from(el.querySelectorAll('.tcard > summary'), (x) => x.textContent) : [] } };
    },
  });
}());
