// The Focus Detail's Maps group (maps, 1.14.0), a part of stage-main.js: `StageMaps.blockHtml(v)` draws #dMaps for the
// scene `v` (stage-details.js puts it under the picture behind, so Points to land stay first). The model's `mapGroups`
// (read.js, map-group.js) gives, for the scene's place, its own maps, then the Plan's, then the nearest ancestor's; a
// scene with no place, or a place with none of its own or above, gets the Plan's (the '' group). No maps: no block.
//
// Each map shows its player half's picture. "GM layer" (on a map with a GM half, this page only) lays the GM overlay over
// it, or swaps in the GM's own copy; a GM-only map shows its own picture, marked GM only. ⤢ Show (stage-overlay.js's
// `.ovb[data-ovpic]`, the players' view deciding) sends the player half's picture and note only: a GM half's file is never
// on a Show button, and the pictures here get no ⤢ of their own (stage-overlay.js NEVER holds #dMaps).
(function () {
  'use strict';
  const P = window.StagePage;
  if (!P) return;
  const esc = P.esc;
  const UI = { gm: {} }; // map note -> its GM layer is on
  const M = () => P.model() || {};
  const encodePath = (p) => String(p).split('/').map(encodeURIComponent).join('/');
  const picUrl = (p) => `/vault/${encodePath(p)}`;
  const stem = (p) => String(p || '').split('/').pop().replace(/\.md$/i, '');

  // an interactive (.html) map: Open shows it whole over the page in a sandboxed frame (/map/page, the GM's route), the GM
  // layer there swapping in the GM half's page. Not Shown to the players yet: /players/map serves only the Map setting's file.
  function pageCard(e) {
    const show = '<button type="button" class="ovb mno" disabled title="An interactive map cannot go up on the players\' screen from here yet">⤢</button>';
    return `<div class="mcard mpage${e.player ? '' : ' gmonly'}" data-map="${esc(e.note)}"><div class="mpic"><span class="none">Interactive map</span></div>`
      + `<div class="mrow"><span class="mt">${esc(e.title || stem(e.note))}</span>${e.player ? '' : '<span class="mtag">GM only</span>'}`
      + `<button type="button" class="pill" data-mapopen="${esc(e.note)}" title="Open the map here, full size (this page only)">Open</button>${show}</div></div>`;
  }

  function card(e) {
    if (!(e.player ? e.pic.player : e.pic.gm) && e.page && (e.page.player || e.page.gm)) return pageCard(e);
    const gmOn = Boolean(e.gm && e.player && UI.gm[e.note]);
    const base = e.player ? e.pic.player : e.pic.gm;
    let pics = '';
    if (gmOn && !e.overlay && e.pic.gm) pics = `<img class="mgm" src="${esc(picUrl(e.pic.gm))}" alt="">`;
    else {
      if (base) pics = `<img src="${esc(picUrl(base))}" alt="">`;
      if (gmOn && e.pic.gm) pics += `<img class="mgm mlay" src="${esc(picUrl(e.pic.gm))}" alt="">`;
    }
    const layer = e.gm && e.player
      ? `<button type="button" class="pill mgl${gmOn ? ' on' : ''}" data-mapgm="${esc(e.note)}" aria-pressed="${gmOn}" title="${gmOn ? 'Hide the GM layer (this page only)' : 'Show the GM layer here (this page only: never the players\')'}">GM layer</button>` : '';
    const show = e.player && e.pic.player && e.show
      ? `<button type="button" class="ovb" data-ovpic="${esc(e.pic.player)}" data-ovnote="${esc(e.player)}" disabled title="Checking whether the players may see this…">⤢</button>`
      : `<button type="button" class="ovb mno" disabled title="${e.player ? (e.pic.player ? 'Not on the player site: never shown to the players' : 'No picture to show') : 'GM only: never shown to the players'}">⤢</button>`;
    return `<div class="mcard${e.player ? '' : ' gmonly'}" data-map="${esc(e.note)}"><div class="mpic">${pics || '<span class="none">No picture</span>'}</div>`
      + `<div class="mrow"><span class="mt">${esc(e.title || stem(e.note))}</span>${e.player ? '' : '<span class="mtag">GM only</span>'}${layer}${show}</div></div>`;
  }

  function blockHtml(v) {
    const all = M().mapGroups || {};
    const g = (v && v.place && all[v.place]) || all[''];
    if (!g || !(g.place.length + g.plan.length + g.up.length)) return '';
    const part = (label, list) => (list.length ? `<p class="mlab">${esc(label)}</p><div class="mcards">${list.map(card).join('')}</div>` : '');
    const above = g.upPlace ? `In ${P.nameOf(g.upPlace)}` : 'Above';
    return `<div class="dmaps" id="dMaps"><p class="lab">Maps</p>${part('Here', g.place)}${part('From the Plan', g.plan)}${part(above, g.up)}</div>`;
  }

  // ------------------------------------------------------------------ an interactive map, opened
  const OPEN = { e: null, gm: false };
  const entryOf = (note) => {
    for (const g of Object.values(M().mapGroups || {})) for (const e of [].concat(g.place, g.plan, g.up)) if (e && e.note === note) return e;
    return null;
  };
  function drawOpen() {
    let el = document.getElementById('mapsPage');
    if (!OPEN.e) { if (el) el.remove(); return; }
    const e = OPEN.e;
    const half = e.player && e.page.player && !(OPEN.gm && e.page.gm) ? 'player' : 'gm';
    const src = `/map/page?note=${encodeURIComponent(e.note)}&half=${half}`;
    if (!el) {
      el = document.createElement('div');
      el.id = 'mapsPage';
      el.className = 'mpopen';
      document.body.append(el);
    }
    const layer = e.player && e.page.player && e.page.gm
      ? `<button type="button" class="pill mgl${OPEN.gm ? ' on' : ''}" id="mapsPageGm" aria-pressed="${OPEN.gm}" title="The GM layer (this page only: never the players')">GM layer</button>` : '';
    const bar = `<div class="mpbar"><span class="mt">${esc(e.title || stem(e.note))}</span>${layer}<button type="button" class="pill" id="mapsPageClose" title="Close the map (Esc)">Close</button></div>`;
    if (el.dataset.bar !== bar) { const f = el.querySelector('iframe'); el.innerHTML = bar; if (f) el.append(f); el.dataset.bar = bar; }
    let f = el.querySelector('iframe');
    if (!f) { f = document.createElement('iframe'); f.setAttribute('sandbox', 'allow-scripts'); f.title = e.title || 'Map'; el.append(f); }
    if (f.getAttribute('src') !== src) f.setAttribute('src', src);
  }
  function openMap(note) { OPEN.e = entryOf(note); OPEN.gm = false; drawOpen(); }
  function closeMap() { OPEN.e = null; drawOpen(); }
  document.addEventListener('click', (e) => {
    const t = e.target.closest && e.target.closest('[data-mapopen], #mapsPageGm, #mapsPageClose');
    if (!t) return;
    if (t.id === 'mapsPageClose') closeMap();
    else if (t.id === 'mapsPageGm') { OPEN.gm = !OPEN.gm; drawOpen(); }
    else openMap(t.dataset.mapopen);
  });
  window.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape' || !OPEN.e) return;
    e.preventDefault();
    e.stopPropagation();
    closeMap();
  }, true);

  document.addEventListener('click', (e) => {
    const b = e.target.closest && e.target.closest('[data-mapgm]');
    if (!b) return;
    const k = b.dataset.mapgm;
    UI.gm[k] = !UI.gm[k];
    P.render();
  });

  const css = document.createElement('style');
  css.textContent = `
.dmaps .mlab { margin: 6px 0 4px; font-size: 12px; color: var(--muted, inherit); }
.dmaps .mcards { display: flex; flex-wrap: wrap; gap: 8px; }
.dmaps .mcard { width: 200px; border: 1px solid var(--line); border-radius: 6px; padding: 4px; }
.dmaps .mcard.gmonly { border-style: dashed; }
.dmaps .mpic { position: relative; }
.dmaps .mpic img { display: block; width: 100%; height: auto; }
.dmaps .mpic img.mlay { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: fill; }
.dmaps .mrow { display: flex; align-items: center; gap: 4px; margin-top: 4px; }
.dmaps .mt { flex: 1; font-size: 13px; }
.dmaps .mtag { font-size: 11px; border: 1px solid var(--line); border-radius: 4px; padding: 0 4px; }
.dmaps .mgl.on { border-color: var(--lamp); color: var(--lamp); }
.mpopen { position: fixed; inset: 0; z-index: 50; display: flex; flex-direction: column; background: #000; }
.mpopen .mpbar { display: flex; align-items: center; gap: 6px; padding: 6px 10px; background: var(--panel); color: var(--ink); }
.mpopen .mpbar .mt { flex: 1; }
.mpopen .mgl.on { border-color: var(--lamp); color: var(--lamp); }
.mpopen iframe { flex: 1; width: 100%; border: 0; }
`;
  document.head.appendChild(css);

  P.parts.push({
    name: 'maps',
    render() {},
    probe() {
      const f = document.querySelector('#mapsPage iframe');
      return { maps: Array.from(document.querySelectorAll('#dMaps .mcard'), (c) => ({ note: c.dataset.map, pics: Array.from(c.querySelectorAll('img'), (i) => i.getAttribute('src')) })), mapOpen: f ? f.getAttribute('src') : null };
    },
  });
  window.StageMaps = { blockHtml };
}());
