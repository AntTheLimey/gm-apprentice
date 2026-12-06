// The players' screen in the Stage's middle, a part of stage-main.js (#screen). It is their screen, not a likeness: the
// players' own renderer (players/render.js) and stylesheet (players/players.css) in a frame of their 1600 x 900, scaled
// to fit the room the divider leaves. Live, it is what they see now. With a scene chosen that is not up, it is the screen
// as it will be once ▶ puts it up: the server runs the page's own ▶ actions on a copy of the state and builds the players'
// view from it (POST /api/stage/asif, nothing kept), and that scene's panel is outlined dashed, "Not on their screen yet".
// The chosen scene's panel, up, is outlined solid. A click on a panel chooses its scene; its details open below.
(function () {
  'use strict';
  const P = window.StagePage;
  const R = window.RunSheetPlayersRender;
  const W = 1600;
  const H = 900;
  const encodePath = (p) => String(p).split('/').map(encodeURIComponent).join('/');
  // the outlines, inside the frame (its own document): sized for the players' 1600 x 900, shrunk with it
  const CSS = 'html,body{cursor:pointer}'
    + '.panel.pending{outline:8px dashed #e7a65a;outline-offset:-8px}'
    + '.panel.pending::after{content:"Not on their screen yet";position:absolute;top:16px;right:16px;font:700 30px system-ui,sans-serif;background:#e7a65a;color:#1a1306;padding:6px 16px;border-radius:8px}'
    + '.panel.sel{outline:8px solid #e7a65a;outline-offset:-8px}';
  const UI = { keys: [], at: -1, pending: false, last: null, drawn: '', ticket: 0, timer: 0, asked: '' };
  const $ = (s) => document.querySelector(s);

  // The frame, written once (and again if the browser gave it a fresh document): the players' stylesheet, the outlines,
  // and a click that chooses the panel's scene.
  function frame(host) {
    let box = host.querySelector('.scrbox');
    if (!box) {
      host.innerHTML = '<div class="scrbox"><iframe class="scr" title="The players\' screen" tabindex="-1"></iframe></div>';
      box = host.querySelector('.scrbox');
    }
    const f = box.querySelector('iframe');
    const d = f.contentDocument;
    if (d && !d.getElementById('screen')) {
      d.open();
      d.write(`<!doctype html><html><head><link rel="stylesheet" href="/players/players.css"><style>${CSS}</style></head><body><main id="screen"></main></body></html>`);
      d.close();
      d.addEventListener('click', (e) => {
        const pnl = e.target.closest && e.target.closest('.panel:not(.ordp)');
        if (!pnl) return;
        const i = [...d.querySelectorAll('.panel:not(.ordp)')].indexOf(pnl);
        if (UI.keys[i] && window.StageScenes) window.StageScenes.select(UI.keys[i]);
      });
      UI.drawn = '';
    }
    fit(host, box, f);
    return d;
  }
  // As wide as the middle, and no taller than the room above the divider leaves it (the label above it counted)
  function fit(host, box, f) {
    const top = $('#stageTop');
    const label = top ? top.querySelector('.live') : null;
    const room = top ? parseFloat(getComputedStyle(top).maxHeight) : NaN;
    const used = label ? label.getBoundingClientRect().height + 10 : 0;
    const wide = host.getBoundingClientRect().width || W / 4;
    const w = Number.isFinite(room) && room > 0 ? Math.max(160, Math.min(wide, ((room - used) * W) / H)) : wide;
    box.style.width = `${Math.round(w)}px`;
    box.style.height = `${Math.round((w * H) / W)}px`;
    f.style.transform = `scale(${w / W})`;
  }
  function paint() {
    const host = $('#screen');
    if (!host) return;
    // the frame stands at its full size from the first redraw, before the server's first answer: drawn only once that
    // came, it pushed Focus Detail down under a click already on its way (a Point to land ticked just as its scene was chosen)
    const d = frame(host);
    const scr = d && d.getElementById('screen');
    if (!scr || !UI.last) return;
    const { view, pics } = UI.last;
    // the view names its pictures by id; on the GM's own page they are the vault's files (the players' route never serves these)
    const html = R.renderPlayers(view).replace(/\/players\/pic\/([0-9a-f]{20})/g, (m, id) => (pics && pics[id] ? `/vault/${encodePath(pics[id])}` : m));
    const sig = `${html}|${UI.at}|${UI.pending}`;
    if (sig !== UI.drawn) {
      UI.drawn = sig;
      scr.innerHTML = html;
      const ps = scr.querySelectorAll('.panel:not(.ordp)');
      ps.forEach((p, i) => { p.dataset.scene = UI.keys[i] || ''; });
      if (UI.at >= 0 && ps[UI.at]) ps[UI.at].classList.add(UI.pending ? 'pending' : 'sel');
      host.dataset.pending = UI.pending && UI.at >= 0 ? UI.keys[UI.at] : '';
    }
    R.fitPanels(scr);
  }
  async function load() {
    const mine = ++UI.ticket;
    const SC = window.StageScenes;
    const key = P.selected ? P.selected() : null;
    const up = Boolean(key && SC && SC.isUp(key));
    const actions = key && SC && !up ? SC.asIf(key) : [];
    try {
      const res = await fetch('/api/stage/asif', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ key: key || '', actions }), signal: AbortSignal.timeout(10000) });
      if (!res.ok) throw new Error(String(res.status));
      const r = await res.json();
      if (mine !== UI.ticket) return;
      UI.keys = r.keys || [];
      UI.at = typeof r.at === 'number' ? r.at : -1;
      UI.pending = Boolean(key && !up);
      UI.last = { view: r.view, pics: r.pics };
      paint();
      label();
    } catch (e) { /* keeps what it showed; the next redraw asks again */ }
  }
  // The words above it: live, or the screen once the chosen scene goes up
  function label() {
    const live = $('#stageTop > .live');
    if (!live) return;
    const SC = window.StageScenes;
    const key = P.selected ? P.selected() : null;
    const name = UI.pending && key && SC ? SC.name(key) : null;
    const h = name ? `<span class="dot"></span>Their screen once <b>${P.esc(name)}</b> goes up · dashed: not up yet` : '<span class="dot"></span>Live: what the players see';
    if (live.innerHTML !== h) live.innerHTML = h;
  }
  window.addEventListener('resize', () => paint());
  // the divider sets --top on the page: the screen follows it as it is dragged
  if (typeof MutationObserver !== 'undefined') new MutationObserver(() => paint()).observe(document.documentElement, { attributes: true, attributeFilter: ['style'] });

  P.parts.push({
    name: 'screen',
    // every redraw asks again (a state change, a choice, the model): one question at a time, the newest answer kept
    render() {
      paint();
      clearTimeout(UI.timer);
      UI.timer = setTimeout(load, 60);
    },
    probe() {
      return { screen: { keys: UI.keys.slice(), at: UI.at, pending: UI.pending } };
    },
  });
  window.StageScreen = { refresh: () => load() };
}());
