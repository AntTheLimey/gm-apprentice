/* The Blades in the Dark party board (#1064 Task 9): the crew strip and a card per scoundrel, ported from the approved
   prototype's (v4) renderBoard, class names and texts kept. Two callers draw with it, as the sheets are: the site build
   (lib/templates/fitd/party-board.js) for the static board, from the notes' values, and the browser, which paints
   over it from each PC's saved blob (the freshest per PC from /api/loadout-list, js/party-core.js) and the crew's record
   (GET /api/crew, read only, through js/fitd-live.js createCrewWatch on the board's own poll, never while hidden).
   A card's numbers are the sheet's own: the stress maximum comes from effectsFor (crew upgrades, Survivor, also through
   Veteran), the coin cap and the turf-lowered rep maximum from the crew sheet's helpers (js/fitd-crew-sheet.js).
   Everything read from a blob or a record goes through the sheets' cleaning before it is drawn, and is escaped.
   The island `#fitd-party-data` holds { campaignId, pcs: [{ pcSlug, name, outputPath, playbook, playbookName, player,
   crewKey, model }], crews: [{ key, note, type, name, outputPath, seed }] } (lib/templates/fitd/party-board.js).
   Pure parts are exported for Node tests; the page part runs only in a browser. */
(function (root) {
  'use strict';

  const node = typeof module !== 'undefined' && module.exports;
  const S = node ? require('./fitd-sheet.js') : root.BladesSheet;
  const L = node ? require('./fitd-live.js') : root.BladesLive;
  const R = node ? require('./fitd-crew-sheet.js') : root.BladesCrewSheet;
  const CL = node ? require('./fitd-crew.js') : root.BladesCrewLive;
  if (!S || !L || !R || !CL) return;
  const { esc } = S;
  const obj = (v) => (v !== null && typeof v === 'object' && !Array.isArray(v) ? v : {});

  // A crew record's state made safe to draw (the crew sheet's own cleaning), cut to the figures the board reads: the
  // record's notes and cohorts are not held. Only the fields the record has.
  const FIGURES = ['tier', 'hold', 'heat', 'wanted', 'coin', 'rep', 'xp', 'mastery', 'upgrades', 'lairUp', 'claims'];
  const cleanCrewRecord = (B, st) => {
    const c = CL.cleanState(st, { crewTypes: Object.keys(B.crews) });
    return Object.fromEntries(FIGURES.filter((k) => k in c).map((k) => [k, c[k]]));
  };

  // A crew's figures for the strip: the record laid over the note's seed, cleaned. Null for a crew type the data lacks.
  function crewFigures(B, crew, record) {
    const T = Object.prototype.hasOwnProperty.call(B.crews, crew.type) ? B.crews[crew.type] : null;
    if (!T) return null;
    const st = { claims: {}, lairUp: {}, upgrades: {}, ...cleanCrewRecord(B, crew.seed), ...cleanCrewRecord(B, record) };
    return { st, cap: R.coinCap(T, st), repMax: R.repMax(T, st) };
  }

  function stripHtml(B, crew, record, href) {
    const f = crewFigures(B, crew, record);
    if (!f) return '';
    const c = f.st, tier = R.TIERS[c.tier] || '0';
    return `<div class="strip"><a href="${esc(href)}" data-crew="${esc(crew.key)}">${esc(crew.name)}</a><span><span class="k">Tier</span>${esc(tier)} ${esc(c.hold)}</span>
          <span><span class="k">Heat</span>${esc(c.heat)} / 9</span><span><span class="k">Wanted</span>${esc(c.wanted)}</span><span><span class="k">Coin</span>${esc(c.coin)} / ${esc(f.cap)}</span>
          <span><span class="k">Rep</span>${esc(c.rep)} / ${esc(f.repMax)}</span><span><span class="k">Crew XP</span>${esc(c.xp)} / 8</span></div>`;
  }

  // One scoundrel's card. `blob`: the freshest saved state or null; `crew`: the crew's { type } with `crewState`.
  function cardHtml(B, pc, blob, crew, crewState, href) {
    const s = L.stateFrom(pc.model, blob || {}, B);
    const f = crew ? crewFigures(B, crew, crewState) : null;
    const E = S.effectsFor(B, s, f ? { type: crew.type, state: { mastery: f.st.mastery || 0, upgrades: f.st.upgrades } } : null, crew ? crew.name : '');
    const worst = [3, 2, 1].map((l) => [l, (obj(s.harm)[l] || []).filter(Boolean)]).find(([, t]) => t.length);
    // the armour the sheet lets them use now: armor and heavy only while carried (the sheet's load), special always
    const used = obj(s.used), carried = { armor: !!used['st:armor'], heavy: !!used['st:-heavy'], special: true };
    const armorHas = ['armor', 'heavy', 'special'].filter((a) => carried[a]);
    const armorLeft = armorHas.filter((a) => !obj(s.armor)[a]).length;
    const trauma = Array.isArray(s.trauma) ? s.trauma : [];
    const max = E.stressMax;
    const who = [esc(pc.playbookName), s.alias ? '“' + esc(s.alias) + '”' : '', esc(pc.player)].filter(Boolean).join(' · ');
    return `<div class="pc"><h4><a href="${esc(href)}" data-pc="${esc(pc.pcSlug)}">${esc(pc.name)}</a></h4><div class="mut small">${who}</div>
            <div class="ln"><span>Stress</span><b>${esc(s.stress)} / ${esc(max)}</b></div><div class="meter" style="--n:${max}">${Array.from({ length: max }, (_, i) => `<i class="${i < s.stress ? 'on' : ''}"></i>`).join('')}</div>
            <div class="ln"><span>Trauma</span><b>${trauma.length ? esc(trauma.join(', ')) : '—'}</b></div>
            <div class="ln"><span>Harm</span><b class="${worst ? 'warn' : ''}">${worst ? esc(worst[0]) + ': ' + esc(worst[1].join(', ')) : 'none'}</b></div>
            <div class="ln"><span>Healing</span><b>${esc(Math.min(4, s.healing + (E.healingFilled || 0)))} / 4</b></div>
            <div class="ln"><span>Armour left</span><b>${armorLeft} of ${armorHas.length}</b></div>
            <div class="ln"><span>Load</span><b>${esc(s.load || 'not chosen')}</b></div>
            <div class="ln"><span>Coin · stash</span><b>${esc(s.coin)} · ${esc(s.stash)}</b></div></div>`;
  }

  // The board's inside. ctx: { hrefs: { <pcSlug or crew key>: href }, crewStates: { <crew key>: record }, blobs: { <pcSlug>: blob } }.
  function boardInner(B, manifest, ctx) {
    const hrefs = ctx.hrefs || {}, states = ctx.crewStates || {}, blobs = ctx.blobs || {};
    const crews = manifest.crews || [], byKey = Object.fromEntries(crews.map((c) => [c.key, c]));
    return `<h2>Party Status</h2>
        ${crews.map((c) => stripHtml(B, c, states[c.key], hrefs[c.key] || '')).join('')}
        <div class="pcs">${manifest.pcs.map((pc) => {
    const crew = pc.crewKey ? byKey[pc.crewKey] : null;
    return cardHtml(B, pc, blobs[pc.pcSlug], crew, crew ? states[crew.key] : null, hrefs[pc.pcSlug] || '');
  }).join('')}</div>`;
  }
  const boardHtml = (B, manifest, ctx) => `<section class="bs bs-board" aria-label="Party status">${boardInner(B, manifest, ctx)}</section>`;

  const api = { cleanCrewRecord, crewFigures, boardInner, boardHtml };
  if (node) module.exports = api;
  root.BladesParty = api;

  // ------------------------------------------------------------------ the page
  if (typeof document === 'undefined' || typeof window === 'undefined') return;
  const core = root.__partyCore;
  if (!core || !core.mountBoard || !root.BLADES) return;

  // `active()`: tells the board's poll the crew changed, so a crew-only change keeps it polling (party-core).
  function setup(manifest, active) {
    const B = root.BLADES, host = document.querySelector('.bs-board');
    if (!host) return null;
    const hrefs = {};
    host.querySelectorAll('a[data-pc]').forEach((a) => { hrefs[a.getAttribute('data-pc')] = a.getAttribute('href') || ''; });
    host.querySelectorAll('a[data-crew]').forEach((a) => { hrefs[a.getAttribute('data-crew')] = a.getAttribute('href') || ''; });
    const crews = manifest.crews || [], crewStates = {};
    let blobs = {}, drawn = host.innerHTML;
    function redraw() {
      const html = boardInner(B, manifest, { hrefs, crewStates, blobs });
      if (html !== drawn) { drawn = html; host.innerHTML = html; }
    }
    // The crew's record is read on the board's own poll (watch.poll), never on a timer of its own and never written.
    const watches = crews.map((c) => L.createCrewWatch({
      crew: { key: c.key, note: c.note, type: c.type, state: c.seed }, live: true, doc: null, storage: null,
      fetch: (...a) => window.fetch(...a),
      clean: (st) => ({ ...cleanCrewRecord(B, c.seed), ...cleanCrewRecord(B, st) }),
      onCrew: (st) => { const seen = c.key in crewStates; crewStates[c.key] = st; redraw(); if (seen && active) active(); },
    }));
    return function paint(states) {
      blobs = core.groupLatestByPc(states || {});
      redraw();
      watches.forEach((w) => w.poll());
    };
  }
  core.mountBoard({ dataElId: 'fitd-party-data', setup });
})(typeof window !== 'undefined' ? window : globalThis);
