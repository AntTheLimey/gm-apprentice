/* The Blades in the Dark scoundrel sheet's markup (#1064): pure functions, state and data in, an
   HTML string out. Ported block by block from the approved prototype (v4), class names, data-k /
   data-act / data-i attributes, labels and texts kept exactly, because two callers draw with it:
   the site build (lib/templates/fitd/pc.js) for the static page, and the browser's live client for
   every redraw, binding its taps by those attributes. Nothing here touches the DOM or storage.
   `B` is the data the build ships (lib/templates/fitd/data.js blades(), window.BLADES in a page). */
(function (root) {
  'use strict';

  const LOADS = [['light', 'Light', 3], ['normal', 'Normal', 5], ['heavy', 'Heavy', 6]];
  const VET = 'Veteran';
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const cap = s => String(s || '').replace(/\b\w/g, c => c.toUpperCase());
  const keyOf = s => String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-');

  // ------------------------------------------------------------------ small parts
  function boxes(n, filled, k, o = {}) {
    let h = '';
    for (let i = 0; i < n; i++) {
      const lock = o.lockFrom != null && i >= o.lockFrom, turf = o.turfFrom != null && i >= o.turfFrom;
      h += `<button type="button" class="${o.cls || 'bx'}${i < filled ? ' on' : ''}${lock ? ' lock' : ''}${turf ? ' turf' : ''}" data-k="${esc(k)}" data-i="${i}"
        ${lock || turf ? 'aria-disabled="true"' : ''} aria-label="${esc(o.name || k)} ${i + 1} of ${esc(n)}${i < filled ? ', marked' : ''}${turf ? ', turf' : ''}${lock ? ', locked' : ''}"></button>`;
    }
    return `<span class="track${o.wrap ? ' ' + o.wrap : ''}">${h}</span>`;
  }
  // `fixed`: the first segments filled for good (Vigorous on the healing clock), which a tap cannot clear.
  function clock(size, filled, k, cls = '', fixed = 0) {
    const r = 46, c = 50, segs = [];
    for (let i = 0; i < size; i++) {
      const a0 = (i / size) * 2 * Math.PI - Math.PI / 2, a1 = ((i + 1) / size) * 2 * Math.PI - Math.PI / 2;
      const p = a => `${(c + r * Math.cos(a)).toFixed(2)} ${(c + r * Math.sin(a)).toFixed(2)}`;
      const fx = i < fixed;
      // one segment is the whole circle: two half arcs (one arc from a point to itself draws nothing)
      const d = size === 1 ? `M${p(a0)} A${r} ${r} 0 1 1 ${p(a0 + Math.PI)} A${r} ${r} 0 1 1 ${p(a0)} Z` : `M${c} ${c} L${p(a0)} A${r} ${r} 0 0 1 ${p(a1)} Z`;
      segs.push(`<path class="seg${i < filled ? ' on' : ''}${fx ? ' fixed' : ''}" data-k="${esc(k)}" data-i="${i}" tabindex="0" role="button"${fx ? ' aria-disabled="true"' : ''} aria-label="segment ${i + 1} of ${esc(size)}${i < filled ? ', filled' : ''}${fx ? ', for good' : ''}" d="${d}"/>`);
    }
    return `<svg class="clock ${cls}" viewBox="0 0 100 100">${segs.join('')}</svg>`;
  }
  const opts = (list, chosen, k) => `<div class="opts" role="group">${list.map(o => `<button type="button" class="${o === chosen ? 'on' : ''}" data-k="${esc(k)}" data-v="${esc(o)}" aria-pressed="${o === chosen}">${esc(o)}</button>`).join('')}</div>`;

  // ------------------------------------------------------------------ Veteran (shared by both sheets)
  // Each filled Veteran circle holds one ability from another playbook (scoundrel) or crew type (crew):
  // s.veteran[i] = { from, name }, or null while the circle is filled but nothing is chosen yet.
  const vetAll = (B, kind) => (kind === 'pc' ? B.playbooks : B.crews);
  const vetWord = kind => (kind === 'pc' ? 'playbook' : 'crew type');
  const vetAbility = (B, kind, pick) => pick && vetAll(B, kind)[pick.from] && vetAll(B, kind)[pick.from].abilities.find(a => a.name === pick.name);
  const vetPicks = (B, kind, s) => (s.veteran || []).slice(0, s.abilities[VET] || 0).map((p, i) => [i, p, vetAbility(B, kind, p)]).filter(([, , a]) => a);
  function vetRows(B, kind, own, s) {
    const n = s.abilities[VET] || 0, A = vetAll(B, kind);
    let h = '';
    for (let i = 0; i < n; i++) {
      const pick = (s.veteran || [])[i], a = vetAbility(B, kind, pick);
      if (s.vetOpen === i) {
        const taken = new Set((s.veteran || []).filter((p, j) => p && j !== i && j < n).map(p => p.from + '|' + p.name));
        const src = s.vetSrc && A[s.vetSrc] ? s.vetSrc : null;
        h += `<div class="vetpick" role="group" aria-label="Veteran ${i + 1}: choose an ability">
          <div class="sub">Veteran ${i + 1}: an ability from another ${vetWord(kind)}</div>
          <div class="vsrc">${Object.keys(A).filter(k => k !== own).map(k => `<button type="button" class="chip${k === src ? ' on' : ''}" data-act="vet-src" data-v="${esc(k)}" aria-pressed="${k === src}">${esc(A[k].name)}</button>`).join('')}</div>
          ${src ? A[src].abilities.filter(x => x.name !== VET).map(x => { const dup = taken.has(src + '|' + x.name), cur = pick && pick.from === src && pick.name === x.name;
              return `<button type="button" class="vetopt${cur ? ' on' : ''}" data-act="vet-pick" data-i="${i}" data-v="${esc(src)}" data-name="${esc(x.name)}" ${dup ? 'aria-disabled="true"' : ''}><b>${esc(x.name)}:</b> ${esc(x.text)}${dup ? ' <span class="mut small">(already taken)</span>' : ''}</button>`; }).join('')
            : `<p class="hint">Pick the ${vetWord(kind)} it comes from.</p>`}
          <button type="button" class="btn ghost" data-act="vet-cancel">${a ? 'Keep ' + esc(a.name) : 'Later'}</button></div>`;
      } else if (a) {
        h += `<div class="ab own vet"><span class="cs"><span class="vmark" aria-hidden="true">↳</span></span><span><b>${esc(a.name)}</b> <span class="from">(${esc(A[pick.from].name)})</span>: ${esc(a.text)} <button type="button" class="lnk" data-act="vet-open" data-i="${i}" aria-label="Change Veteran ${i + 1}">change</button></span></div>`;
      } else {
        h += `<div class="ab vet empty"><span class="cs"><span class="vmark" aria-hidden="true">↳</span></span><span><button type="button" class="btn ghost" data-act="vet-open" data-i="${i}">Choose Veteran ${i + 1}</button> <span class="mut small">an ability from another ${vetWord(kind)}</span></span></div>`;
      }
    }
    return h;
  }

  // ------------------------------------------------------------------ scoundrel sheet
  // A playbook the data does not have (a note naming none, or one not in this build) draws the
  // sheet's shared parts under the name the note gives, with no playbook lists.
  const noPlaybook = name => ({ name: name || '', tagline: '', friendsTitle: 'Friends & rivals', friends: [], abilities: [], items: [],
    xpTrigger: '', gather: [], startingDots: {}, alchemicals: [] });

  // The playbook's friends, then any the note names that the list has not got (the GM's own), so none is lost.
  const friendList = (P, s) => P.friends.concat(Object.keys(s.friends || {}).filter(f => !P.friends.includes(f)));

  // The sheet's state from a note's model (lib/templates/fitd/parse.js): what tonight adds (load, items
  // in use, Leech's bandolier and alchemicals) and the sheet's own view state start empty.
  function pcState(model) {
    return Object.assign({ load: null, used: {}, bandolier: [0, 0], alch: [], view: 'sheet', adv: null, veteran: [] },
      JSON.parse(JSON.stringify(model)), { view: 'sheet' });
  }

  // What the crew sheet changes on a scoundrel sheet, before any is read: no Mastery, nine stress
  // boxes, four trauma. `name` is the crew's.
  const noCrewEffects = name => ({ mastery: false, stressMax: 9, traumaMax: 4, name: name || '' });

  // What changes the numbers on a scoundrel sheet (plan call 4), read from the data's `effects`, never from names:
  // the crew's Mastery (common.mastery, every box filled) opens the fourth dot, and a crew upgrade with
  // pcStressBoxes / pcTraumaBoxes adds its boxes once every box of it is filled; the scoundrel's own abilities, and
  // those taken through Veteran, add stress boxes (Survivor), change the loads (Mule) and fill healing segments for
  // good (Vigorous). `crew`: { type, state: { mastery, upgrades } } or null; `name`: the crew's name for the sheet.
  function effectsFor(B, s, crew, name) {
    const C = B.common, E = { ...noCrewEffects(name), loads: null, healingFilled: 0 };
    const T = crew && crew.type && Object.prototype.hasOwnProperty.call(B.crews, crew.type) ? B.crews[crew.type] : null;
    if (T) {
      const cs = crew.state || {}, ups = cs.upgrades || {};
      const M = C.mastery || {};
      if (M.effects && M.effects.fourthDot && (cs.mastery || 0) >= M.boxes) E.mastery = true;
      for (const u of T.upgrades) {
        if (!u.effects || (ups[u.name] || 0) < u.boxes) continue;
        E.stressMax += u.effects.pcStressBoxes || 0;
        E.traumaMax += u.effects.pcTraumaBoxes || 0;
      }
    }
    const P = s.playbook && B.playbooks[s.playbook];
    const own = P ? P.abilities.filter(a => a.name !== VET && (s.abilities[a.name] || 0) > 0) : [];
    for (const a of own.concat(vetPicks(B, 'pc', s).map(([, , a]) => a))) {
      const fx = a.effects;
      if (!fx) continue;
      E.stressMax += fx.stressBoxes || 0;
      if (fx.loadLimits) E.loads = { ...fx.loadLimits };
      E.healingFilled = Math.max(E.healingFilled, fx.healingFilled || 0);
    }
    return E;
  }
  // The three loads with the limits the effects give (Mule's 5/7/8), else the book's 3/5/6.
  const loadsFor = E => LOADS.map(([k, n, m]) => [k, n, (E && E.loads && E.loads[k]) || m]);

  // The longest text each box takes (maxlength), and the client's cleaning bounds text from storage to the same.
  const TEXT_MAX = { alias: 200, look: 2000, heritageDetail: 2000, backgroundDetail: 2000, viceDetail: 2000, harm: 200, notes: 20000 };

  // renderPc(s, B, ctx) -> the sheet's HTML.
  //   s   — the state (pcState); s.playbook is the playbook's id
  //   ctx — { effects: effectsFor(...) (or the noCrewEffects shape), playbookName: the note's own word for an
  //         unknown playbook, refOpen: the teamwork box open (default true; the client passes the width's answer) }
  function renderPc(s, B, ctx) {
    ctx = ctx || {};
    const C = B.common, pbId = s.playbook;
    const P = (pbId && B.playbooks[pbId]) || noPlaybook(ctx.playbookName);
    const E = ctx.effects || noCrewEffects('');
    const loads = loadsFor(E), fixed = Math.min(4, E.healingFilled || 0), healShown = Math.min(4, s.healing + fixed);
    function itemRow(it, k, n) {
      const used = s.used[k] || 0, boxesN = it.boxes || Math.max(1, it.load || 1), linked = it.linked || it.load === 2;
      return `<div class="it"><span class="bxs${linked ? ' link' : ''}">${Array.from({ length: boxesN }, (_, i) => `<button type="button" class="bx sm${i < used ? ' on' : ''}" data-item="${esc(k)}" data-n="${esc(boxesN)}" data-link="${linked ? 1 : 0}" data-i="${i}" aria-label="${esc(n)} ${i + 1}${i < used ? ', in use' : ''}"></button>`).join('')}</span>
        <span class="nm${it.load === 0 ? ' zero' : ''}">${esc(n)}</span><span class="ld">${it.load === 0 ? 'no load' : (it.note && /1\+/.test(it.note) ? '1+ each' : esc(it.load) + ' load')}</span></div>`;
    }
    function loadUsed() {
      let n = 0;
      for (const it of P.items) {
        const u = s.used['pb:' + keyOf(it.name)] || 0;
        n += !u ? 0 : it.linked ? (it.load || 0) : it.boxes > 1 ? u * (it.load || 1) : (it.load || 0);
      }
      for (const it of C.standardItems) if (s.used['st:' + keyOf(it.name)]) n += it.load;
      return n;
    }

    const loadMax = s.load ? loads.find(l => l[0] === s.load)[2] : null, used = loadUsed();
    const armorOk = !!s.used['st:armor'], heavyOk = !!s.used['st:-heavy'];
    const attrRating = attr => C.actions[attr].filter(a => (s.dots[a.toLowerCase()] || 0) > 0).length;
    const full = k => (k === 'playbook' ? s.xp.playbook >= 8 : s.xp[k] >= 6);
    const advNotes = ['playbook', 'insight', 'prowess', 'resolve'].filter(full).map(k => `<div class="note"><p><strong>${cap(k)} XP is full.</strong> Clear it and take an advance: ${k === 'playbook' ? 'a new special ability' : 'one more dot in a ' + cap(k) + ' action'}.</p>
      <button type="button" class="btn" data-act="advance" data-v="${k}">Take the advance</button></div>`).join('');
    const stressNote = s.stress >= E.stressMax && s.trauma.length < E.traumaMax ? `<div class="note"><p><strong>Stress is full.</strong> Pick a trauma and stress clears, or carry on and sort it later.</p></div>` : '';
    const retire = s.trauma.length >= E.traumaMax ? `<div class="note"><p><strong>${s.trauma.length} traumas.</strong> The book says this scoundrel retires. Talk it over with the GM.</p></div>` : '';
    const healNote = healShown >= 4 ? `<div class="note"><p><strong>Healing clock full.</strong> Each harm drops one level and the clock clears.</p><button type="button" class="btn" data-act="heal">Drop my harm a level</button></div>`
      : s.newHarm ? `<div class="note"><p><strong>New harm</strong> clears the ticks on your healing clock.</p><button type="button" class="btn" data-act="clear-heal">Clear them</button><button type="button" class="btn ghost" data-act="keep-heal">Keep them</button></div>` : '';
    const encumbered = loadMax != null && used > loads[2][2];

    const tab = s.tab || 'play';
    const owned = P.abilities.filter(a => s.abilities[a.name] && a.name !== VET), vets = vetPicks(B, 'pc', s);
    const vetOwed = (s.abilities[VET] || 0) - vets.length, ownedN = owned.length + vets.length;
    const worst = [3, 2, 1].map(l => [l, s.harm[l].filter(Boolean)]).find(([, t]) => t.length);
    const auto = (f, label, ph) => `<textarea class="auto" rows="1" data-f="${esc(f)}" maxlength="${TEXT_MAX[f]}" aria-label="${esc(label)}" placeholder="${esc(ph || '')}">${esc(s[f])}</textarea>`;
    const tabs = [['play', 'Play'], ['gear', 'Gear'], ['advance', 'Advance'], ['life', 'Life']];
    const blk = (t, area, html, extra = '') => `<section class="blk${tab === t ? ' cur' : ''}" data-tab="${t}" data-a="${area}" ${extra}>${html}</section>`;

    return `<div class="bs v3">
      <div class="vitals" role="region" aria-label="Vitals">
        <div class="v-stress"><span class="vl">Stress <b>${esc(s.stress)}/${esc(E.stressMax)}</b></span>${boxes(E.stressMax, s.stress, 'stress', { name: 'Stress', cls: 'bx vs' })}</div>
        <div class="v-trauma"><span class="vl">Trauma <b>${s.trauma.length}/${E.traumaMax}</b></span><span class="tchips">${s.trauma.map(t => `<span class="tchip">${esc(t)}</span>`).join('')}</span><button type="button" class="chip mini" data-act="tpick" aria-expanded="${!!s.traumaOpen}">${s.traumaOpen ? 'Done' : s.trauma.length ? 'Change' : 'Add'}</button></div>
        <div class="v-harm"><span class="vl">Harm</span><b class="${worst ? 'warn' : ''}">${worst ? worst[0] + ': ' + esc(worst[1].join(', ')) : 'none'}</b></div>
        <div class="v-arm"><span class="vl">Armour</span>${[['armor', 'A', armorOk], ['heavy', 'H', heavyOk], ['special', 'S', true]].map(([k, l, ok]) => `<button type="button" class="abox${s.armor[k] ? ' on' : ''}${ok ? '' : ' lock'}" data-k="armor-${k}" ${ok ? '' : 'aria-disabled="true"'} aria-label="${k} armour${s.armor[k] ? ', used' : ''}${ok ? '' : ', not carried'}">${l}</button>`).join('')}</div>
        <div class="v-load"><span class="vl">Load</span><button type="button" class="chip mini${encumbered || (loadMax != null && used > loadMax) ? ' over' : ''}" data-act="tab" data-v="gear">${s.load ? esc(used + '/' + loadMax) : 'choose'}</button></div>
        ${s.traumaOpen || stressNote ? `<div class="v-pick">${stressNote}<div class="tnames" role="group" aria-label="Trauma">${C.traumas.map(t => `<button type="button" class="${s.trauma.includes(t) ? 'on' : ''}" data-k="trauma" data-v="${esc(t)}" aria-pressed="${s.trauma.includes(t)}">${esc(t)}</button>`).join('')}</div></div>` : ''}
        ${retire ? `<div class="v-pick">${retire}</div>` : ''}
      </div>
      <nav class="ptabs" aria-label="Sheet sections">${tabs.map(([k, n]) => `<button type="button" class="${tab === k ? 'on' : ''}" data-act="tab" data-v="${k}" aria-pressed="${tab === k}">${n}</button>`).join('')}</nav>
      <div class="pcgrid">
      <div class="prow"><div class="pcol">
      ${blk('play', 'harm', `<div class="bar"><span>Harm</span><span class="right">healing clock · armour</span></div>${healNote}
          <div class="hh"><div class="harm">
            <span class="l">3</span><input class="w" data-h="3-0" value="${esc(s.harm[3][0])}" maxlength="${TEXT_MAX.harm}" aria-label="Harm level 3"><span class="e">Need help</span>
            <span class="l">2</span><input data-h="2-0" value="${esc(s.harm[2][0])}" maxlength="${TEXT_MAX.harm}" aria-label="Harm level 2, first"><input data-h="2-1" value="${esc(s.harm[2][1])}" maxlength="${TEXT_MAX.harm}" aria-label="Harm level 2, second"><span class="e">−1d</span>
            <span class="l">1</span><input data-h="1-0" value="${esc(s.harm[1][0])}" maxlength="${TEXT_MAX.harm}" aria-label="Harm level 1, first"><input data-h="1-1" value="${esc(s.harm[1][1])}" maxlength="${TEXT_MAX.harm}" aria-label="Harm level 1, second"><span class="e">Less effect</span>
          </div><div class="side">${clock(4, healShown, 'healing', '', fixed)}<span class="mut small">Healing ${esc(healShown)}/4</span></div></div>
          <p class="hint">${armorOk ? '' : 'Armour opens when you carry Armor; Heavy with +Heavy. '}Special armour returns at downtime.</p>`)}
      ${blk('play', 'owned', `<div class="bar"><span>Your abilities</span><span class="right">${ownedN}</span></div>
          ${ownedN ? owned.map(a => `<div class="ab own"><span class="cs"><span class="circ on" aria-hidden="true"></span></span><span><b>${esc(a.name)}:</b> ${esc(a.text)}</span></div>`).join('')
            + vets.map(([, p, a]) => `<div class="ab own"><span class="cs"><span class="circ on" aria-hidden="true"></span></span><span><b>${esc(a.name)}</b> <span class="from">(Veteran, ${esc(B.playbooks[p.from].name)})</span>: ${esc(a.text)}</span></div>`).join('') : '<p class="mut small">None yet.</p>'}
          ${vetOwed > 0 ? `<p class="hint">Veteran: ${vetOwed} ability still to choose. <button type="button" class="lnk" data-act="tab" data-v="advance">Choose it</button></p>` : ''}
          <div class="bonus"><b>+</b><span><b>Push yourself</b> (take 2 stress) — or — accept a <b>devil's bargain</b>. Bonus die.</span></div>`)}
      </div><div class="pcol">
      ${blk('play', 'actions', `<div class="pbhead"><h2>${esc(P.name)}</h2><span class="tag">${esc(P.tagline)}</span></div>
          ${Object.entries(C.actions).map(([attr, acts]) => `<div class="attr"><div class="bar"><span>${esc(attr)} <span class="rating">(${attrRating(attr)})</span></span><span class="right">${boxes(6, s.xp[attr.toLowerCase()], 'xp-' + attr.toLowerCase(), { name: attr + ' XP', cls: 'tick' })}</span></div>
            ${acts.map(a => { const k = a.toLowerCase(), v = s.dots[k] || 0;
              return `<div class="act${s.adv === attr.toLowerCase() ? ' flash' : ''}">${[0, 1, 2, 3].map(i => `<button type="button" class="dot${i < v ? ' on' : ''}${i === 0 ? ' first' : ''}${i === 3 && !E.mastery ? ' lock' : ''}" data-k="dot" data-v="${esc(k)}" data-i="${i}" aria-label="${esc(a)} ${i + 1}${i < v ? ', marked' : ''}${i === 3 && !E.mastery ? ', needs Mastery' : ''}"></button>`).join('')}<span class="n">${esc(a)}</span></div>`; }).join('')}</div>`).join('')}
          <p class="hint">The number by each attribute is its resistance rating. ${E.mastery ? 'Mastery: the fourth dot is open.' : 'The fourth dot opens with the crew\'s Mastery.'}</p>
          ${advNotes}`)}
      </div><div class="pcol">
      ${blk('gear', 'gear', `<div class="bar"><span>Load</span><span class="right ${encumbered || (loadMax != null && used > loadMax) ? 'over' : ''}">${s.load ? `${esc(used)} / ${esc(loadMax)}${encumbered ? ' · encumbered' : ''}` : 'choose at the start of a score'}</span></div>
          <div class="load">${loads.map(([k, n, m]) => `<button type="button" class="chip${s.load === k ? ' on' : ''}" data-act="load" data-v="${k}">${m} ${n.toLowerCase()}</button>`).join('')}${s.load ? '<button type="button" class="chip" data-act="endscore">Score over</button>' : ''}</div>
          <p class="hint">${s.load ? 'Tick an item when you say you have it; both lists count.' : 'Choosing a load restores Armour and Heavy.'} Italic items have no load.</p>
          <div class="gearcols"><div><div class="sub">${esc(P.name)} items</div>${P.items.map(it => itemRow(it, 'pb:' + keyOf(it.name), it.name)).join('')}
            ${pbId === 'leech' ? `${[0, 1].map(b => `<div class="it">Bandolier ${b + 1} uses ${boxes(3, s.bandolier[b], 'band-' + b, { name: 'Bandolier ' + (b + 1) + ' use', cls: 'bx sm' })}</div>`).join('')}
              <div class="alch">${P.alchemicals.map(a => `<button type="button" class="chip${s.alch.includes(a) ? ' on' : ''}" data-k="alch" data-v="${esc(a)}">${esc(a)}</button>`).join('')}</div>` : ''}</div>
          <div><div class="sub">Standard items</div>${C.standardItems.map(it => itemRow({ load: it.load, boxes: it.load || 1, linked: it.load > 1 }, 'st:' + keyOf(it.name), it.name)).join('')}</div></div>`)}
      </div></div>
      ${blk('play', 'ref', `<details class="refbox"${ctx.refOpen === false ? '' : ' open'}><summary class="bar"><span>Teamwork · planning · gather information</span></summary>
          <div class="ref3"><div><div class="sub">Teamwork</div>${C.teamwork.map(t => `<div class="row">${esc(t)}</div>`).join('')}</div>
          <div><div class="sub">Planning & load</div>${C.plans.map(([p, d]) => `<div class="row"><b>${esc(p)}:</b> <i>${esc(d)}</i></div>`).join('')}</div>
          <div class="gather"><div class="sub">Gather information</div><ul>${P.gather.map(q => `<li>${esc(q)}</li>`).join('')}</ul></div></div></details>`)}
      <div class="prow"><div class="pcol">
      ${blk('advance', 'xp', `<div class="bar"><span>Playbook XP</span><span class="right">${boxes(8, s.xp.playbook, 'xp-playbook', { name: 'Playbook XP', cls: 'tick' })}</span></div>
          <div class="xptext"><p class="rule"><i>Every time you roll a desperate action, mark xp in that action's attribute.</i></p>
          <p class="rule">At the end of each session, for each item below, mark 1 xp (in your playbook or an attribute) or 2 xp if it happened a lot.</p>
          <ul><li>${esc(P.xpTrigger)}</li>${C.xpGeneral.map(x => `<li>${esc(x)}</li>`).join('')}</ul></div>
          <div class="mobile-only">${['insight', 'prowess', 'resolve'].map(a => `<div class="bar"><span>${cap(a)} XP</span><span class="right">${boxes(6, s.xp[a], 'xp-' + a, { name: cap(a) + ' XP', cls: 'tick' })}</span></div>`).join('')}</div>
          ${advNotes}`)}
      ${blk('life', 'money', `<div class="money"><div><div class="bar"><span>Coin</span></div><div class="coin2">${boxes(4, s.coin, 'coin', { name: 'Coin' })}</div></div>
          <div><div class="bar"><span>Stash</span><span class="right">${esc(s.stash)} / 40</span></div><div class="stash10">${boxes(40, s.stash, 'stash', { name: 'Stash' }).replace(/^<span class="track">|<\/span>$/g, '')}</div>
            <p class="hint">${s.stash <= 10 ? 'Lifestyle 0–1: poor soul' : s.stash <= 20 ? 'Lifestyle 2: meager' : s.stash < 40 ? 'Lifestyle 3: modest' : 'Lifestyle 4: fine'}</p></div></div>`)}
      ${blk('life', 'proj', `<div class="bar"><span>Long-term projects</span></div>
          ${s.projects.length ? s.projects.map((pr, i) => pr.id ? `<div class="proj">${clock(pr.size, pr.filled, 'proj-' + i, '')}<div><b>${esc(pr.label)}</b><div class="mut small">${esc(pr.filled)} / ${esc(pr.size)}${pr.added ? ` · new, goes in your notes at wrap-up <button type="button" class="lnk" data-act="proj-del" data-i="${i}" aria-label="Remove ${esc(pr.label)}">remove</button>` : ''}</div></div></div>` : `<p class="mut small"><i>${esc(pr.text)}</i> (kept as written: no clock size)</p>`).join('') : '<p class="mut small">None.</p>'}
          ${projAdd(s.projAdd)}`)}
      </div><div class="pcol">
      ${blk('advance', 'allab', `<div class="bar"><span>${esc(P.name)} abilities</span><span class="right">${ownedN} taken</span></div>
          ${P.abilities.map(a => { const n = s.abilities[a.name] || 0; return `<div class="ab${n ? ' own' : ''}${s.adv === 'playbook' && n < a.circles ? ' adv' : ''}"><span class="cs">${Array.from({ length: a.circles }, (_, i) => `<button type="button" class="circ${i < n ? ' on' : ''}" data-k="ab" data-v="${esc(a.name)}" data-i="${i}" aria-label="${esc(a.name)}${a.circles > 1 ? ' ' + (i + 1) : ''}${i < n ? ', taken' : ''}"></button>`).join('')}</span><span><b>${esc(a.name)}:</b> ${esc(a.text)}</span></div>${a.name === VET ? vetRows(B, 'pc', pbId, s) : ''}`; }).join('')}
          ${Object.keys(P.startingDots).length ? `<p class="startnote">${esc(P.name)} starts with ${Object.entries(P.startingDots).map(([a, n]) => esc(cap(a) + ' ' + n)).join(', ')}.</p>` : ''}`)}
      </div><div class="pcol">
      ${blk('life', 'who', `<div class="bar"><span>Who</span></div>
          <div class="field"><span>Alias</span>${auto('alias', 'Alias')}</div>
          <div class="field"><span>Crew</span><span>${esc(E.name)}</span></div>
          <div class="field"><span>Look</span>${auto('look', 'Look', 'A few words')}</div>
          <div class="field"><span>Heritage</span><div>${opts(C.heritages, s.heritage, 'heritage')}${auto('heritageDetail', 'Heritage detail', 'Family life')}</div></div>
          <div class="field"><span>Background</span><div>${opts(C.backgrounds, s.background, 'background')}${auto('backgroundDetail', 'Background detail', 'Specific history')}</div></div>
          <div class="field"><span>Vice</span><div>${opts(C.vices, s.vice, 'vice')}${auto('viceDetail', 'Vice purveyor', 'Purveyor: name and place')}</div></div>`)}
      ${blk('life', 'friends', `<div class="bar"><span>${esc(P.friendsTitle)}</span><span class="right">▲ friend · ▼ rival</span></div>
          ${friendList(P, s).map(f => { const m = s.friends[f]; return `<div class="fr${m ? ' mark' : ''}"><button type="button" class="tri up${m === 'friend' ? ' on' : ''}" data-k="friend" data-v="${esc(f)}" data-m="friend" aria-label="${esc(f)}: close friend" aria-pressed="${m === 'friend'}">▲</button><button type="button" class="tri down${m === 'rival' ? ' on' : ''}" data-k="friend" data-v="${esc(f)}" data-m="rival" aria-label="${esc(f)}: rival" aria-pressed="${m === 'rival'}">▼</button><span>${esc(f)}</span></div>`; }).join('')}`)}
      ${blk('life', 'notes', `<div class="bar"><span>Notes</span></div><textarea class="lined" data-f="notes" maxlength="${TEXT_MAX.notes}" aria-label="Notes">${esc(s.notes)}</textarea>`)}
      </div></div>
      </div></div>`;
  }

  // A new long-term project: its name and its clock's size (the book's 4, 6, 8 or 12), opened from a button.
  const PROJECT_SIZES = [4, 6, 8, 12], PROJECT_NAME_MAX = 120;
  function projAdd(a) {
    if (!a || !a.open) return `<button type="button" class="btn ghost" data-act="proj-open">Start a project</button>`;
    const size = PROJECT_SIZES.includes(a.size) ? a.size : 8;
    return `<div class="projadd"><input id="bs-proj-name" type="text" maxlength="${PROJECT_NAME_MAX}" aria-label="Project name" placeholder="What are you working on?" value="${esc(a.label || '')}">
      <div class="sizes" role="group" aria-label="Clock size">${PROJECT_SIZES.map((n) => `<button type="button" class="chip${n === size ? ' on' : ''}" data-act="proj-size" data-v="${n}" aria-pressed="${n === size}">${n}</button>`).join('')}</div>
      <button type="button" class="btn" data-act="proj-add">Add</button><button type="button" class="btn ghost" data-act="proj-cancel">Cancel</button></div>`;
  }

  const api = { renderPc, PROJECT_SIZES, PROJECT_NAME_MAX, pcState, noCrewEffects, effectsFor, loadsFor, TEXT_MAX, boxes, clock, opts, vetRows, vetPicks, vetAbility, LOADS, VET, esc, cap, keyOf };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.BladesSheet = api;
})(typeof window !== 'undefined' ? window : globalThis);
