'use strict';
// The players' screen as markup (plan 5b Task 7). UMD like the other run-sheet scripts: `module.exports`
// under node, `window.RunSheetPlayersRender` in a page. The players' page draws with it, and so does the
// GM page's preview (Task 9), so the two always look alike.
//
// `renderPlayers(view) -> html string`. The view is the players' own (server-filtered); everything in it
// that is a word goes through `esc`, and a picture is used only when it is the players' own picture
// route. Nothing here knows a GM key, a dice roll or a vault path.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.RunSheetPlayersRender = factory();
}(typeof self !== 'undefined' ? self : this, function () {
  const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
  const esc = (v) => String(v == null ? '' : v).replace(/[&<>"']/g, (c) => ESC[c]);
  const PIC = /^\/players\/pic\/[0-9a-f]{20}$/;
  const picOf = (p) => (typeof p === 'string' && PIC.test(p) ? p : null);
  const LAYOUTS = ['none', 'n1', 'n2', 'n4', 'n6', 'n8', 'n9'];
  // the statuses' icons (#922): the page's global, or the module under node
  // eslint-disable-next-line no-undef
  const SI = typeof RunSheetStatusIcons !== 'undefined' ? RunSheetStatusIcons : (typeof require === 'function' ? require('./status-icons.js') : null);
  // A status on the turn order: its icon when it has one (the name in the title and for a screen reader), else words
  function statusChip(st) {
    const ic = SI && SI.inner(st);
    if (!ic) return `<span class="chip st">${esc(st)}</span>`;
    return `<span class="chip st ic k-${ic.kind}" title="${esc(st)}"${ic.figure ? ` data-v="${esc(ic.figure)}"` : ''}>${ic.html}</span>`;
  }

  // A face and a name, as a tile. No picture: a plain silhouette.
  function face(who, cls) {
    const pic = picOf(who && who.pic);
    // a person with no picture: their initials (a foe's group, "Security Guard ×5": SG, #897 b), a PC the silhouette
    const mono = String(cls).split(' ').includes('person') && !pic ? monoOf(String((who && who.name) || '').replace(/\s*\u00d7\d+$/, '')).mono : '';
    const blank = mono ? `<span class="face mono" aria-hidden="true">${esc(mono)}</span>` : '<span class="face ph" aria-hidden="true"></span>';
    return `<div class="tile ${cls}">${pic ? `<img class="face" src="${pic}" alt="">` : blank}<span class="nm">${esc(who && who.name)}</span></div>`;
  }

  // ---- the turn order (#897 b): a panel of its own, a table like the player site's party roster ----
  const num = (v) => (typeof v === 'number' && Number.isFinite(v));
  // a name's initials, and its number when it ends in one ("Security Guard 3": SG, 3)
  function monoOf(name) {
    const m = /^(.*?)\s+(\d+)$/.exec(String(name || ''));
    const base = m ? m[1] : String(name || '');
    return { mono: base.split(/\s+/).filter(Boolean).map((w) => w.charAt(0)).join('').slice(0, 2).toUpperCase(), no: m ? m[2] : '' };
  }
  function disc(r) {
    const pic = picOf(r.pic);
    let inner;
    if (pic) inner = `<img src="${pic}" alt="">`;
    else if (r.hidden) inner = '<span class="mg blank"></span>';
    else inner = `<span class="mg">${esc(monoOf(r.name).mono)}</span>`;
    const no = 'wound' in r && !r.hidden && !pic && monoOf(r.name).no ? `<span class="no">${esc(monoOf(r.name).no)}</span>` : '';
    return `<span class="disc" aria-hidden="true">${inner}${no}</span>`;
  }
  function cell(c) {
    if (!c || !num(c.now)) return '<span class="num none">—</span>';
    const now = num(c.places) ? c.now.toFixed(c.places) : String(c.now);
    const was = num(c.was) ? `<span class="was">${esc(c.was)}</span>` : '';
    const temp = num(c.temp) && c.temp > 0 ? `<span class="tmp">+${esc(c.temp)}</span>` : '';
    if (c.bar && num(c.max)) {
      const pct = c.max > 0 ? Math.max(0, Math.min(100, Math.round((c.now / c.max) * 100))) : 0;
      return `<span class="vital"><span class="v${3 * c.now < c.max ? ' low' : ''}">${esc(now)}<span class="of">/${esc(c.max)}</span>${temp}</span>`
        + `<span class="bar ${c.bar === 'blue' ? 'blue' : 'red'}" aria-hidden="true"><i style="width:${pct}%"></i><span class="third"></span></span></span>`;
    }
    return `<span class="num">${was}${esc(now)}${num(c.max) ? `<span class="of">/${esc(c.max)}</span>` : ''}${temp}</span>`;
  }
  function orderRow(r, labels) {
    const cls = ['row'];
    if (r.current) cls.push('cur');
    // struck by the fight's own turn rule (the row's `out`), never by its wound
    if (r.out) cls.push('out');
    if (r.lair) cls.push('lair');
    const flags = Array.isArray(r.flags) ? r.flags : [];
    // the system's halving words (a PC's), each with its tint: the row takes the first one's
    const tint = (f) => (f && f.tint === 'cold' ? 'cold' : 'hot');
    if (flags.length) cls.push(`t-${tint(flags[0])}`);
    const sub = [];
    if (r.current) sub.push('<span class="now">Acting</span>');
    else if (r.next) sub.push('<span class="nxt">Next</span>');
    for (const t of Array.isArray(r.tags) ? r.tags : []) sub.push(`<span class="enc">${esc(t)}</span>`);
    for (const f of flags) sub.push(`<span class="chip t-${tint(f)}">⚠ ${esc(f && f.text)}</span>`);
    for (const st of Array.isArray(r.statuses) ? r.statuses : []) sub.push(statusChip(st));
    if (typeof r.manoeuvre === 'string' && r.manoeuvre) sub.push(`<span class="man">${esc(r.manoeuvre)}</span>`);
    const who = `<span class="who"><b>${esc(r.name)}${r.current ? '<span class="sr"> (their turn)</span>' : ''}</b>${sub.length ? `<span class="sub">${sub.join('')}</span>` : ''}</span>`;
    let rest;
    // each cell by its column's label (PRENTICE review 1): a row without one leaves it empty
    if (Array.isArray(r.cols)) rest = labels.map((l) => cell(r.cols.find((c) => c && c.label === l))).join('');
    else if (r.wound) rest = `<span class="wound w-${Math.max(0, Math.min(3, Number(r.wound.level) || 0))}"><i></i>${esc(r.wound.text)}</span>`;
    else rest = '<span class="wound none"></span>';
    return `<div class="${cls.join(' ')}">${disc(r)}${who}${rest}</div>`;
  }

  function order(o) {
    const rows = Array.isArray(o.rows) ? o.rows : [];
    const head = rows.find((r) => Array.isArray(r.cols) && r.cols.length);
    const labels = head ? head.cols.map((c) => c.label) : [];
    const title = esc(o.title || 'Roll initiative');
    const round = o.round == null ? '' : `<div class="round"><small>Round</small>${esc(o.round)}</div>`;
    return `<article class="panel ordp"><section class="ord" style="--cols:${labels.length}"><header class="ohead"><h2 class="rd">${title}</h2>`
      + `${o.paused ? '<span class="paused">Paused</span>' : ''}${round}</header>`
      + `<div class="grid${labels.length ? '' : ' nocols'}"><div class="ch" aria-hidden="true"><span></span><span class="l"></span>${labels.map((l) => `<span>${esc(l)}</span>`).join('')}</div>`
      + `${rows.map((r) => orderRow(r, labels)).join('')}</div></section></article>`;
  }

  function panel(p) {
    const bg = picOf(p.backdrop);
    const cap = p.caption ? `<div class="cap">${esc(p.caption)}</div>` : '';
    const scene = `<div class="scene">${bg ? `<img class="bg" src="${bg}" alt="">` : ''}`
      // the party's companions (#982) stand with the PCs, each drawn as a person is (no picture: their initials)
      + `<div class="pcs">${(p.pcs || []).map((x) => face(x, 'pc')).join('')}${(Array.isArray(p.party) ? p.party : []).map((x) => face(x, 'person comp')).join('')}</div><div class="gap"></div>`
      + `<div class="ppl">${(p.people || []).map((x) => face(x, 'person')).join('')}</div>${cap}</div>`;
    return `<article class="panel">${scene}</article>`;
  }

  // the layout by how many panels share the screen, the turn order one of them (#897 b: an equal share)
  const layoutFor = (n) => (n === 0 ? 'none' : n === 1 ? 'n1' : n === 2 ? 'n2' : n <= 4 ? 'n4' : n <= 6 ? 'n6' : n <= 8 ? 'n8' : 'n9');

  // End of night's reminder (spec 5.7): a card over the panels, its lines as the GM's run sheet gives them ("- " a bullet)
  function reminder(r) {
    if (!r || typeof r.text !== 'string' || !r.text.trim()) return '';
    const lines = r.text.split('\n').map((l) => l.trim()).filter(Boolean);
    const head = lines[0] && !lines[0].startsWith('- ') ? lines.shift() : '';
    const items = lines.map((l) => `<li>${esc(l.replace(/^- /, ''))}</li>`).join('');
    return `<div class="remind" role="note">${head ? `<p class="rh">${esc(head)}</p>` : ''}${items ? `<ul>${items}</ul>` : ''}</div>`;
  }

  // Show over everything (the overlay, as the Stage prototype draws it): one picture over every panel at its own shape, its
  // caption at the foot; the panels (and a fight's order) stay drawn beneath it
  function overlay(o) {
    const pic = picOf(o && o.pic);
    if (!pic) return '';
    return `<div class="ovl"><img src="${pic}" alt=""><span class="ovc">${esc(o.caption || '')}</span></div>`;
  }
  function renderPlayers(view) {
    const v = view && typeof view === 'object' ? view : {};
    const card = reminder(v.reminder);
    return `${screenOf(v)}${card}${overlay(v.overlay)}`;
  }
  function screenOf(v) {
    const layout = LAYOUTS.includes(v.layout) ? v.layout : 'none';
    const panels = Array.isArray(v.panels) ? v.panels : [];
    if (!panels.length) {
      // nothing up: the campaign's picture full-bleed with its name over it, else its name alone
      const cover = picOf(v.cover);
      if (cover) return `<div class="mon none cover"><img class="cov" src="${cover}" alt=""><div class="empty">${esc(v.campaign)}</div></div>`;
      return `<div class="mon none"><div class="empty">${esc(v.campaign)}</div></div>`;
    }
    // one turn order for the fight, however many panels carry it: a panel of its own after the places
    const fight = panels.find((p) => p && p.order);
    if (!fight) return `<div class="mon ${layout}">${panels.map(panel).join('')}</div>`;
    return `<div class="mon ${layoutFor(panels.length + 1)} fight">${panels.map(panel).join('')}${order(fight.order)}</div>`;
  }

  // A crowded panel's faces and names shrink until everyone fits inside it (Ant, Session 17: 6 PCs and 12 people ran
  // off the bottom). The layout's sizes are the most a face gets; each panel is fitted on its own, by halving between
  // the smallest face (16px) and that. Run after every draw and resize; a place with no DOM (the tests' node) skips it.
  function fitPanels(root) {
    if (!root || typeof root.querySelectorAll !== 'function' || typeof getComputedStyle !== 'function') return;
    for (const sc of root.querySelectorAll('.panel:not(.ordp) > .scene')) {
      const box = sc.parentElement;
      sc.style.removeProperty('--face');
      sc.style.removeProperty('--name');
      const fits = () => sc.scrollHeight <= box.clientHeight + 1 && sc.scrollHeight <= sc.clientHeight + 1;
      if (!box.clientHeight || fits()) continue;
      const cs = getComputedStyle(sc);
      const face = parseFloat(cs.getPropertyValue('--face')) || 88;
      const name = parseFloat(cs.getPropertyValue('--name')) || 20;
      const set = (f) => { sc.style.setProperty('--face', `${f}px`); sc.style.setProperty('--name', `${Math.max(11, (name * f) / face)}px`); };
      let lo = 16;
      let hi = face;
      for (let i = 0; i < 10; i++) { const mid = (lo + hi) / 2; set(mid); if (fits()) lo = mid; else hi = mid; }
      set(Math.floor(lo));
    }
    // the turn order too (Ant, Session 17: 6 PCs and 10 foes ran off the bottom): its rows and type shrink until the
    // whole list fits its panel, down to 6px; past that the current turn is kept in sight by scrolling, as before
    for (const ord of root.querySelectorAll('.panel.ordp > .ord')) {
      const grid = ord.querySelector('.grid');
      ord.style.removeProperty('--ord');
      if (!grid) continue;
      const fits = () => {
        const rows = grid.querySelectorAll('.row');
        const last = rows[rows.length - 1];
        return grid.scrollHeight <= grid.clientHeight + 1 && (!last || last.getBoundingClientRect().bottom <= grid.getBoundingClientRect().bottom + 1);
      };
      if (!ord.clientHeight || fits()) continue;
      const size = parseFloat(getComputedStyle(ord).fontSize) || 20;
      const set = (f) => ord.style.setProperty('--ord', `${f}px`);
      let lo = 6;
      let hi = size;
      for (let i = 0; i < 10; i++) { const mid = (lo + hi) / 2; set(mid); if (fits()) lo = mid; else hi = mid; }
      set(Math.floor(lo * 10) / 10);
    }
  }

  return { renderPlayers, fitPanels, esc };
}));
