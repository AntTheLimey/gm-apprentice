// SKETCH (mid/opt): the players' screen drawn small on the Stage, by the players' own renderer (players/render.js) and
// stylesheet (players/players.css) in a frame, so it is their screen, not a likeness. With a scene chosen that is not up,
// it is the screen as it will be after ▶ (the server works it out on a copy of the state: /api/players/asif), that
// scene's panel outlined dashed, "Not on their screen yet". The chosen scene's panel, up, is outlined solid. A click on a
// panel chooses its scene. `StageScreen.mount(host)` draws into host; every page redraw refreshes it.
(function () {
  'use strict';
  const P = window.StagePage;
  const R = window.RunSheetPlayersRender;
  const W = 1600;
  const H = 900;
  const encodePath = (p) => String(p).split('/').map(encodeURIComponent).join('/');
  const CSS = 'html,body{cursor:pointer}'
    + '.panel.pending{outline:8px dashed #e7a65a;outline-offset:-8px}'
    + '.panel.pending::after{content:"Not on their screen yet";position:absolute;top:16px;right:16px;font:700 30px system-ui,sans-serif;background:#e7a65a;color:#1a1306;padding:6px 16px;border-radius:8px}'
    + '.panel.sel{outline:8px solid #e7a65a;outline-offset:-8px}';
  let host = null;
  let keys = [];
  let drawn = '';
  let ticket = 0;
  let timer = 0;
  let last = null;

  function frame() {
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
        if (keys[i] && window.StageScenes) window.StageScenes.select(keys[i]);
      });
      drawn = '';
    }
    const w = box.getBoundingClientRect().width || 480;
    f.style.transform = `scale(${w / W})`;
    box.style.height = `${Math.round((w * H) / W)}px`;
    return d;
  }
  function paint() {
    if (!host || !last) return;
    const d = frame();
    const scr = d && d.getElementById('screen');
    if (!scr) return;
    const { view, pics, at, pending } = last;
    let html = R.renderPlayers(view);
    html = html.replace(/\/players\/pic\/([0-9a-f]{20})/g, (m, id) => (pics && pics[id] ? `/vault/${encodePath(pics[id])}` : m));
    const sig = `${html}|${at}|${pending}`;
    if (sig === drawn) { R.fitPanels(scr); return; }
    drawn = sig;
    scr.innerHTML = html;
    const ps = scr.querySelectorAll('.panel:not(.ordp)');
    if (at >= 0 && ps[at]) ps[at].classList.add(pending ? 'pending' : 'sel');
    R.fitPanels(scr);
  }
  async function load() {
    const mine = ++ticket;
    const key = P.selected ? P.selected() : null;
    const SC = window.StageScenes;
    const up = key && SC ? SC.isUp(key) : false;
    const acts = key && SC && !up ? SC.asIf(key) : [];
    try {
      const r = await P.getJson(`/api/players/asif?key=${encodeURIComponent(key || '')}&a=${encodeURIComponent(JSON.stringify(acts))}`);
      if (mine !== ticket) return;
      keys = r.keys || [];
      last = { view: r.view, pics: r.pics, at: r.at, pending: Boolean(key && !up) };
      paint();
    } catch (e) { /* keeps what it showed */ }
  }
  function refresh() { clearTimeout(timer); timer = setTimeout(load, 80); }
  window.addEventListener('resize', () => paint());
  window.StageScreen = {
    mount(el) { if (host !== el) { host = el; drawn = ''; } paint(); refresh(); },
    pendingName() { const key = P.selected ? P.selected() : null; return key && window.StageScenes && !window.StageScenes.isUp(key) ? window.StageScenes.name(key) : null; },
  };
}());

// Option A: the middle-top IS the players' screen; the scene chosen and not up is drawn into it, pending.
(function () {
  'use strict';
  const P = window.StagePage;
  P.parts.push({
    name: 'screen',
    render() {
      const el = document.getElementById('screen');
      if (!el) return;
      window.StageScreen.mount(el);
      const live = document.querySelector('#stageTop > .live');
      const n = window.StageScreen.pendingName();
      const h = n ? `<span class="dot"></span>Their screen once <b>&nbsp;${P.esc(n)}&nbsp;</b> goes up · dashed: not up yet` : '<span class="dot"></span>Live: what the players see';
      if (live && live.innerHTML !== h) live.innerHTML = h;
    },
  });
}());
