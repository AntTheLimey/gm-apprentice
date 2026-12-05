// Read mode (Task 14): the Plan, or the record when a campaign has no Plan (Dead End), as a page to read, one section
// at a time: the Brief, then each beat; a hub beat's places are sub-sections of it. A sidebar jumps to any section or
// place; ← Previous / Next → step through them. Every field of a beat shows (When, Who, If they…, …). The top bar's
// Table | Read switch hides the Stage's three columns while reading; nothing here changes the play state.
(function () {
  'use strict';
  const $ = (s) => document.querySelector(s);
  const P = () => window.StagePage;
  const esc = (s) => P().esc(s);
  const html = (h, md) => h || esc(md || '');
  const nameOf = (note) => P().nameOf(note);
  let read; let mode = 'table'; let sec = 0; let secs = [];
  let backTo = null; // the scene "Read the whole scene →" came from: Table selects it again

  function beatBody(b) {
    const part = (t, x) => (x ? `<p class="lab">${t}</p>${x}` : '');
    const who = (b.who || []).map((w) => `<li><b>${esc(w.note ? nameOf(w.note) : String(w.name || '').replace(/_/g, ' '))}</b>${w.count > 1 ? ` ×${w.count}` : ''}${w.dead ? ' (dead)' : ''}${w.wantsHtml || w.wants ? `: ${w.wantsHtml || esc(w.wants)}` : ''}${w.playAsHtml || w.playAs ? `<br><i>Play as:</i> ${w.playAsHtml || esc(w.playAs)}` : ''}</li>`).join('');
    const ifs = (b.ifs || []).map((x) => `<li><b>${x.doHtml || esc(x.do || '')}</b> → ${x.thenHtml || esc(x.then || '')}</li>`).join('');
    const points = (b.points || []).map((x) => `<li>${x.textHtml || esc(x.text || '')}</li>`).join('');
    return part('When', b.triggerHtml) + (b.situationHtml || '') + part('Starts with', b.startsItHtml)
      + (b.readAloudHtml ? `<blockquote>${b.readAloudHtml}</blockquote>` : '')
      + part('Who', who ? `<ul>${who}</ul>` : '') + part('If they…', ifs ? `<ul>${ifs}</ul>` : '')
      + part('Points', points ? `<ul>${points}</ul>` : '') + part('Complications', b.complicationsHtml)
      + part('Then', b.thenHtml) + (b.extraHtml || '');
  }

  // [{ title, html, subs: [{ title, html }] }]: the page's sections in order
  function sections(m) {
    const out = [];
    const head = `<p class="lab">${esc(m.campaign)} · ${esc((m.session && m.session.title) || '')} · ${m.plan ? 'from the Plan' : 'from the record'}</p>`;
    if (m.record) {
      const r = m.record;
      let h = head;
      // the record's markdown as the rest of the Stage draws it (fix wave FV, S2): links and bold rendered, never raw; a
      // heading with nothing under it is not drawn
      if (r.comingUp) {
        const ho = html(r.comingUp.handoffHtml, r.comingUp.handoff);
        if (ho.trim()) h += `<h3>Handoff</h3><p>${ho}</p>`;
        const said = [].concat(r.comingUp.intentionsHtml || []);
        if (said.length) h += `<h3>What the players said they'd do</h3><ul>${said.map((x) => `<li>${x}</li>`).join('')}</ul>`;
      }
      if (r.world) {
        const w = r.world;
        const each = (xs, hs) => (xs || []).map((x, i) => html((hs || [])[i], x));
        const li = (w.date ? [`<li><b>Date:</b> ${html(w.dateHtml, w.date)}</li>`] : [])
          .concat(each(w.threats, w.threatsHtml).map((x) => `<li><b>Threat:</b> ${x}</li>`), each(w.clocks, w.clocksHtml).map((x) => `<li><b>Clock:</b> ${x}</li>`));
        if (li.length) h += `<h3>The world</h3><ul>${li.join('')}</ul>`;
      }
      if (r.lastTime && html(r.lastTime.recapHtml, r.lastTime.recap).trim()) h += `<h3>Last time</h3><p>${html(r.lastTime.recapHtml, r.lastTime.recap)}</p>`;
      if ((r.background || []).length) h += `<h3>Background</h3><ul>${r.background.map((b) => `<li>${html(b.mdHtml, b.md)}</li>`).join('')}</ul>`;
      out.push({ title: r.header || 'Tonight', html: h, subs: [] });
      for (const c of r.cards || []) out.push({ title: c.title, html: (c.items || []).map((i) => `<p>${html(i.mdHtml, i.md)}</p>`).join(''), subs: [] });
      runLong(m, out);
      return out;
    }
    if (m.brief) {
      let h = `${head}${html(m.brief.overviewHtml, m.brief.overview)}<h3>The world</h3>${html(m.brief.worldHtml, m.brief.world)}${m.brief.stopsHtml ? `<h3>Stops</h3>${m.brief.stopsHtml}` : ''}`;
      for (const p of m.prep || []) h += `<h3>${esc(p.title)}</h3>${html(p.mdHtml, p.md)}`;
      out.push({ title: 'The Brief', html: h, subs: [] });
    }
    for (const b of m.beats || []) {
      const subs = [];
      let h = head && !out.length ? head : '';
      h += beatBody(b);
      if ((b.spots || []).length > 1) {
        for (const sp of b.spots) {
          const t = sp.note ? nameOf(sp.note) : String(sp.name || '').replace(/_/g, ' ');
          subs.push({ title: t, key: sp.key });
          h += `<h3 id="rd-${out.length}-${subs.length - 1}">${esc(t)}</h3>${sp.mdHtml || (sp.md ? `<p>${esc(sp.md)}</p>` : '')}`;
        }
      }
      h += b.gmNotesHtml || '';
      out.push({ title: b.title, html: h, subs, contingency: !!b.contingency, beat: b.key });
    }
    if (!out.length) out.push({ title: 'Nothing to read', html: `${head}<p>Nothing to read yet for this session.</p>`, subs: [] });
    else runLong(m, out);
    return out;
  }

  // If you run long (spec 5.10, 3.22), the last section: the next Plan, the chapter's unplayed scenes (model.runLong, the
  // reader's), and tonight's contingencies, each jumping to its own section here. A note opens on the right (stage-find.js
  // takes every a[data-note]). An empty row is left out; with nothing to list, no section.
  function runLong(m, out) {
    const N = m.runLong || {};
    const link = (p) => `<a data-note="${esc(p)}">${esc(nameOf(p))}</a>`;
    const conts = out.map((s, i) => ({ s, i })).filter((x) => x.s.contingency);
    const row = (label, val) => `<p><b>${label}:</b> ${val}</p>`;
    // only the rows with something in them; with none, no section at all (a Plan night or one from the record)
    const h = (N.nextPlan ? row('Next Plan', link(N.nextPlan)) : '')
      + ((N.scenes || []).length ? row('Unplayed scenes', N.scenes.map(link).join(' · ')) : '')
      + (conts.length ? row('Tonight\'s contingencies', conts.map((x) => `<button type="button" class="lk" data-gosec="${x.i}">${esc(x.s.title)}</button>`).join(' · ')) : '');
    if (!h) return;
    out.push({ title: 'If you run long', html: h, subs: [], cls: 'runlong' });
  }

  function draw() {
    const m = P().model();
    if (!m) return;
    secs = sections(m);
    sec = Math.max(0, Math.min(secs.length - 1, sec));
    const toc = secs.map((s, i) => `<button type="button" class="h2" data-sec="${i}">${esc(s.title)}</button>${s.subs.map((x, j) => `<button type="button" class="h3" data-sec="${i}" data-sub="${i}-${j}">${esc(x.title)}</button>`).join('')}`).join('');
    const body = secs.map((s, i) => {
      const cls = [s.contingency ? 'contingency' : '', s.cls || ''].filter(Boolean).join(' ');
      return `<section data-sec="${i}"${cls ? ` class="${cls}"` : ''}><h2>${esc(s.title)}</h2>${s.html}</section>`;
    }).join('');
    read.innerHTML = `<nav class="toc" aria-label="Sections">${toc}</nav><article class="readbody">${body}<div class="secnav"><button type="button" class="pill" id="rdPrev">← Previous</button><span class="sp"></span><button type="button" class="pill" id="rdNext">Next →</button></div></article>`;
    show(sec);
  }
  // a hub's place has its own heading, `rd-<section>-<place>`, for its sidebar button to scroll to
  function show(i, sub) {
    if (!secs.length) return;
    sec = Math.max(0, Math.min(secs.length - 1, i));
    for (const s of read.querySelectorAll('.readbody section')) s.hidden = Number(s.dataset.sec) !== sec;
    for (const b of read.querySelectorAll('.toc button')) b.classList.toggle('on', Number(b.dataset.sec) === sec && (b.classList.contains('h2') ? !sub : b.dataset.sub === sub));
    $('#rdPrev').disabled = sec === 0;
    $('#rdNext').disabled = sec === secs.length - 1;
    const target = sub ? read.querySelector(`#rd-${sub}`) : null;
    if (target) target.scrollIntoView(); else read.scrollTop = 0;
    if (P()) P().probe();
  }

  function setMode(next) {
    mode = next;
    const on = next === 'read';
    read.hidden = !on;
    $('#grid').hidden = on;
    for (const [id, val] of [['#mTable', !on], ['#mRead', on]]) { $(id).classList.toggle('on', val); $(id).setAttribute('aria-pressed', String(val)); }
    if (on) draw();
    else if (backTo) {
      const key = backTo;
      backTo = null;
      if (window.StageScenes) window.StageScenes.select(key);
      const d = $('#detail');
      if (d && d.scrollIntoView) d.scrollIntoView({ block: 'nearest' });
    }
    P().probe();
  }

  // A scene's own section in Read: its beat's, and for a hub's place that place's heading under it. Null for a scene with
  // no beat (made at the table, carried over) or a session read from the record.
  function sectionOf(key) {
    const m = P().model();
    const sc = m && !m.record ? (m.scenes || []).find((x) => x.key === key) : null;
    if (!sc || !sc.beat) return null;
    const all = sections(m);
    const i = all.findIndex((s) => s.beat === sc.beat);
    if (i < 0) return null;
    const j = sc.hub ? all[i].subs.findIndex((x) => x.key === key) : -1;
    return { i, sub: j >= 0 ? `${i}-${j}` : undefined };
  }
  // "Read the whole scene →" (2.8): Read at this scene's own section; the Table toggle brings the GM back to it
  function openAt(key) {
    const at = sectionOf(key);
    if (!at || !read) return false;
    backTo = key;
    sec = at.i;
    setMode('read');
    if (at.sub) show(at.i, at.sub);
    return true;
  }

  // Tonight (stage-tonight.js) draws the record's cards from the same sections Read does
  // whether a scene has a section to read (asked by every draw of the details, so it never builds the sections)
  function has(key) {
    const m = P() && P().model();
    const sc = m && !m.record ? (m.scenes || []).find((x) => x.key === key) : null;
    return Boolean(sc && sc.beat && (m.beats || []).some((b) => b.key === sc.beat));
  }
  window.StageRead = { sections, beatBody, openAt, has };

  function init() {
    if (!window.StagePage || !$('#mRead')) return;
    read = document.createElement('div');
    read.className = 'read';
    read.id = 'read';
    read.hidden = true;
    $('#grid').after(read);
    $('#mTable').addEventListener('click', () => setMode('table'));
    $('#mRead').addEventListener('click', () => setMode('read'));
    read.addEventListener('click', (e) => {
      const b = e.target.closest('.toc button');
      if (b) { show(Number(b.dataset.sec), b.dataset.sub); return; }
      const go = e.target.closest('[data-gosec]');
      if (go) { show(Number(go.dataset.gosec)); return; }
      if (e.target.closest('#rdPrev')) show(sec - 1);
      else if (e.target.closest('#rdNext')) show(sec + 1);
    });
    P().parts.push({
      name: 'read',
      render() {},
      onModel() { if (mode === 'read') { const was = read.scrollTop; draw(); read.scrollTop = was; } },
      probe() {
        const shown = mode === 'read' ? Array.from(read.querySelectorAll('.readbody section'), (s) => !s.hidden) : [];
        return { read: { mode, sec, sections: secs.length, shown: shown.filter(Boolean).length, record: !!(P().model() || {}).record } };
      },
    });
  }
  init();
}());
