// The Focus Detail's Maps group (maps, 1.14.0), a part of stage-main.js: `StageMaps.blockHtml(v)` draws #dMaps for the
// scene `v` (stage-details.js puts it under the picture behind, so Points to land stay first). The model's `mapGroups`
// (read.js, map-group.js) gives, for the scene's place, its own maps, then the Plan's, then the nearest ancestor's; a
// scene with no place, or a place with none of its own or above, gets the Plan's (the '' group). No maps: no block.
//
// Each map shows its player half's picture. "GM layer" (on a map with a GM half, this page only) lays the GM overlay over
// it, or swaps in the GM's own copy; a GM-only map shows its own picture, marked GM only. ⤢ Show (stage-overlay.js's
// `.ovb[data-ovpic]`, the players' view deciding) sends the picture the player half shows the players (read.js `shown`, the player site's rule) and its note only: a GM half's file is never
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

  // an interactive (.html) map: Open shows it in Map mode (stage-map.js, the one way an interactive map opens here), its
  // GM layer there swapping in the GM half's page. Show (stage-map.js's [data-mapshow]) puts its player half's page up on
  // the players' screen; a GM-only map, or one the player site does not show, has none.
  function pageCard(e) {
    const up = (P.state() || {}).mapUp === true && (P.state() || {}).mapNote === e.note;
    const show = e.player && e.show && e.shown && e.shown.page
      ? `<button type="button" class="ovb mshow${up ? ' on' : ''}" data-mapshow="${esc(e.note)}" aria-pressed="${up}" title="Put this map up on the players' screen (its players' half), or take it down">⤢</button>`
      : `<button type="button" class="ovb mno" disabled title="${e.player ? 'Not on the player site: never shown to the players' : 'GM only: never shown to the players'}">⤢</button>`;
    return `<div class="mcard mpage${e.player ? '' : ' gmonly'}" data-map="${esc(e.note)}"><div class="mpic"><span class="none">Interactive map</span></div>`
      + `<div class="mrow"><span class="mt">${esc(e.title || stem(e.note))}</span>${e.player ? '' : '<span class="mtag">GM only</span>'}`
      + `<button type="button" class="pill" data-mapopen="${esc(e.note)}" title="Open the map full screen (Map mode, this page only)">Open</button>${show}</div></div>`;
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
    const show = e.player && e.show && e.shown && e.shown.pic
      ? `<button type="button" class="ovb" data-ovpic="${esc(e.shown.pic)}" data-ovnote="${esc(e.player)}" disabled title="Checking whether the players may see this…">⤢</button>`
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
`;
  document.head.appendChild(css);

  P.parts.push({
    name: 'maps',
    render() {},
    probe() {
      return { maps: Array.from(document.querySelectorAll('#dMaps .mcard'), (c) => ({ note: c.dataset.map, pics: Array.from(c.querySelectorAll('img'), (i) => i.getAttribute('src')) })) };
    },
  });
  window.StageMaps = { blockHtml };
}());
