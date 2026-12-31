/* The Blades in the Dark crew sheet's markup (#1064): pure functions, state and data in, an HTML
   string out. Ported from the approved prototype (v4) renderCrew draw(), class names, data-k /
   data-act / data-i attributes, labels and texts kept exactly, because two callers draw with it: the
   site build (lib/templates/fitd/crew.js) for the static page, and the browser's live client for every
   redraw. Two departures, both ruled: the crew name is the note's title as plain text (not a field),
   and lair upgrades are keyed by the lair entry's id (`lair:vault`), not its name. The small parts
   (boxes, opts, Veteran rows, esc) are the scoundrel sheet's, from js/fitd-sheet.js, which a page
   loads first. `B` is the data the build ships (window.BLADES in a page). */
(function (root) {
  'use strict';

  const S = typeof module !== 'undefined' && module.exports ? require('./fitd-sheet.js') : root.BladesSheet;
  const { boxes, opts, vetRows, VET, esc, cap } = S;
  const STATUS = { 3: 'Allies', 2: 'Friendly', 1: 'Helpful', 0: 'Neutral', '-1': 'Interfering', '-2': 'Hostile', '-3': 'War' };
  const TIERS = ['0', 'I', 'II', 'III', 'IV'];

  // The crew state a sheet draws from a parsed note (crew-parse.js): the note's model with the UI's own
  // fields cleared, as the prototype's renderCrew sets them on load.
  function crewState(model) {
    const s = JSON.parse(JSON.stringify(model));
    s.vetOpen = null; s.vetSrc = null; s.veteran = s.veteran || [];
    return s;
  }

  // The claims map's rules for a crew type and a state: what is held, and what a held square reaches.
  function claimMap(T, s) {
    const conn = T.connections;
    const neighbours = (r, c) => {
      const out = [];
      if (c < 4 && conn.h[r][c]) out.push([r, c + 1]);
      if (c > 0 && conn.h[r][c - 1]) out.push([r, c - 1]);
      if (r < 2 && conn.v[r][c]) out.push([r + 1, c]);
      if (r > 0 && conn.v[r - 1][c]) out.push([r - 1, c]);
      return out;
    };
    const isHeld = (r, c) => (r === 1 && c === 2) || !!s.claims[`${r}-${c}`];
    const reachable = (r, c) => neighbours(r, c).some(([a, b]) => isHeld(a, b));
    const turfHeld = () => Object.keys(s.claims).filter(k => s.claims[k] && T.claims[k[0]][k[2]].name === 'Turf').length;
    return { conn, neighbours, isHeld, reachable, turfHeld };
  }

  // Coin the crew can hold: 4, then the Vault lair upgrade's caps (8, 16) as its boxes fill.
  function coinCap(T, s) {
    const v = T.lair.find(l => l.effects && l.effects.coinCap);
    const n = v ? s.lairUp[v.id] || 0 : 0;
    return n ? v.effects.coinCap[Math.min(n, v.effects.coinCap.length) - 1] : 4;
  }

  // The most rep a crew can hold: 12 less each Turf claim held.
  const repMax = (T, s) => 12 - claimMap(T, s).turfHeld();

  // renderCrew(s, B, ctx) -> HTML. ctx: { type (crew type id), open (unlocked by tonight's code), refused (the server
  // turned the code down: the locked bar says so),
  // preview (a blank crew type: no code bar), changed ({ field: true } flashes what another phone changed) }
  function renderCrew(s, B, ctx) {
    const C = B.common, type = ctx.type, T = B.crews[type], preview = !!ctx.preview, changed = ctx.changed || {};
    const { conn, isHeld, reachable, turfHeld } = claimMap(T, s);
    const open = preview || !!ctx.open, turf = turfHeld(), capN = coinCap(T, s);
    const fl = k => (changed[k] ? ' flash' : '');
    const ctab = s.tab || 'claims';
    const ctabs = [['claims', 'Claims'], ['upgrades', 'Upgrades'], ['cohorts', 'Cohorts'], ['contacts', 'Contacts']];
    return `<div class="bs v3${open ? '' : ' locked'}">
        ${preview ? '' : `<div class="codebar${open ? ' open' : ''}">${open
          ? `<span><strong>Unlocked on this phone</strong> for 72 hours. Changes save as you tap; everyone sees them.</span><button type="button" class="btn ghost" data-act="lock">Lock</button>`
          : `<span><strong>Read-only.</strong> ${ctx.refused ? 'That code didn\'t work, or no session is open tonight.' : 'Enter tonight\'s session code to change the crew sheet.'}</span><input id="bs-code" placeholder="Code" aria-label="Session code" autocomplete="off"><button type="button" class="btn" data-act="unlock">Unlock</button>`}</div>`}
        <div class="vitals" role="region" aria-label="Crew vitals">
          <div class="${fl('heat')}"><span class="vl">Heat <b>${esc(s.heat)}/9</b></span>${boxes(9, s.heat, 'heat', { name: 'Heat', cls: 'bx vs' })}</div>
          <div><span class="vl">Wanted <b>${esc(s.wanted)}/4</b></span>${boxes(4, s.wanted, 'wanted', { name: 'Wanted level', cls: 'bx vs' })}</div>
          <div class="${fl('coin')}"><span class="vl">Coin</span><b>${esc(s.coin)}/${esc(capN)}</b></div>
          <div class="${fl('rep')}"><span class="vl">Rep</span><b>${esc(s.rep)}/${repMax(T, s)}</b></div>
          <div><span class="vl">Tier</span><b>${esc(TIERS[s.tier])}</b> <span class="vl" style="margin-left:4px">${esc(s.hold)}</span></div>
          <div><span class="vl">Crew XP</span><b>${esc(s.xp)}/8</b></div>
        </div>
        <nav class="ptabs" aria-label="Crew sheet sections">${ctabs.map(([k, n]) => `<button type="button" class="${ctab === k ? 'on' : ''}" data-act="ctab" data-v="${k}" aria-pressed="${ctab === k}">${n}</button>`).join('')}</nav>
        <div class="pcgrid crewv3">
        <div class="prow crow"><div class="pcol">
          <div data-tab="claims" data-a="claims" class="${ctab === 'claims' ? 'cur ' : ''}blk" style="--o:3">
            <div class="bar"><span>Claims</span><span class="right">tap a connected claim to take it</span></div>
            <div class="claims g9">${(() => { let h = '';
              for (let r = 0; r < 3; r++) {
                for (let c = 0; c < 5; c++) {
                  const cl = T.claims[r][c], lair = r === 1 && c === 2, held = isHeld(r, c), reach = !held && reachable(r, c), sel = s.sel === `${r}-${c}`;
                  h += lair ? `<div class="claim lair" style="grid-row:${r * 2 + 1};grid-column:${c * 2 + 1}">LAIR</div>`
                    : `<button type="button" class="claim${held ? ' held' : ''}${reach ? ' reach' : ''}${sel ? ' sel' : ''}" style="grid-row:${r * 2 + 1};grid-column:${c * 2 + 1}" data-k="claim" data-v="${r}-${c}" aria-pressed="${held}" aria-label="${esc(cl.name)}${cl.benefit ? ': ' + esc(cl.benefit) : ''}${held ? ', held' : reach ? ', can take' : ''}"><b>${esc(cl.name)}</b><span>${esc(cl.benefit)}</span></button>`;
                  if (c < 4) h += `<i class="cx h${conn.h[r][c] ? ' on' : ''}${conn.h[r][c] && isHeld(r, c) && isHeld(r, c + 1) ? ' lit' : ''}" style="grid-row:${r * 2 + 1};grid-column:${c * 2 + 2}"></i>`;
                  if (r < 2) h += `<i class="cx v${conn.v[r][c] ? ' on' : ''}${conn.v[r][c] && isHeld(r, c) && isHeld(r + 1, c) ? ' lit' : ''}" style="grid-row:${r * 2 + 2};grid-column:${c * 2 + 1}"></i>`;
                }
              }
              return h; })()}</div>
            <div class="claimtip" aria-live="polite">${s.sel ? (() => { const [r, c] = s.sel.split('-').map(Number), cl = T.claims[r][c], held = !!s.claims[s.sel], ok = held || reachable(r, c);
              return `<b>${esc(cl.name)}</b>${cl.benefit ? ': ' + esc(cl.benefit) : ''} ${ok ? `<button type="button" class="btn" data-act="claimgo">${held ? 'Give it up' : 'Claim it'}</button>` : '<span class="mut">Not connected to anything you hold yet: take a claim next to it first.</span>'}`; })() : '<span class="mut">Tap a claim to see it. Outlined claims connect to what you hold.</span>'}</div>
          </div>
          <div data-tab="claims" data-a="rep" class="${ctab === 'claims' ? 'cur ' : ''}blk${fl('rep')}" style="--o:2">
            <div class="bar"><span>Rep</span><span class="right">${esc(s.rep)} / ${repMax(T, s)}${turf ? ` · ${turf} turf` : ''}</span></div>
            ${boxes(12, s.rep, 'rep', { name: 'Rep', turfFrom: repMax(T, s) })}
            <div class="grid2" style="margin-top:8px">
              <div><div class="bar"><span>Hold</span></div><div class="load">${['weak', 'strong'].map(h => `<button type="button" class="chip${s.hold === h ? ' on' : ''}" data-k="hold" data-v="${h}">${cap(h)}</button>`).join('')}</div></div>
              <div><div class="bar"><span>Tier</span><span class="right">${esc(TIERS[s.tier])}</span></div><span class="tierc">${[0, 1, 2, 3].map(i => `<button type="button" class="dot${i < s.tier ? ' on' : ''}" data-k="tier" data-i="${i}" aria-label="Tier ${i + 1}${i < s.tier ? ', marked' : ''}"></button>`).join('')}</span></div>
            </div>
          </div>
          <div data-tab="claims" data-a="heat" class="${ctab === 'claims' ? 'cur ' : ''}blk${fl('heat')}${fl('coin')}" style="--o:4">
            <div class="bar"><span>Coin</span><span class="right">${esc(s.coin)} / ${esc(capN)}</span></div>
            <div class="coins16">${boxes(16, s.coin, 'coin', { name: 'Crew coin', cls: 'bx sm', lockFrom: capN })}</div>
            <p class="hint">4 boxes; the Vault upgrade opens 4 more, a second opens 8 more. Upon crew advance, each PC gets stash = Tier+2.</p>
          </div>
        </div><div class="pcol">
          <div data-tab="upgrades" data-a="head" class="${ctab === 'upgrades' ? 'cur ' : ''}blk" style="--o:0"><div class="pbhead"><h2>${esc(T.name)}</h2><span class="tag">${esc(T.tagline)}</span></div></div>
          <div data-tab="upgrades" data-a="abil" class="${ctab === 'upgrades' ? 'cur ' : ''}blk" style="--o:6">
            <div class="bar"><span>Special abilities</span></div>
            ${T.abilities.map(a => { const n = s.abilities[a.name] || 0; return `<div class="ab${n ? ' own' : ''}"><span class="cs">${Array.from({ length: a.circles }, (_, i) => `<button type="button" class="circ${i < n ? ' on' : ''}" data-k="ab" data-v="${esc(a.name)}" data-i="${i}" aria-label="${esc(a.name)}${i < n ? ', taken' : ''}"></button>`).join('')}</span><span><b>${esc(a.name)}:</b> ${esc(a.text)}</span></div>${a.name === VET ? vetRows(B, 'crew', type, s) : ''}`; }).join('')}
          </div>
          <div data-tab="upgrades" data-a="xp" class="${ctab === 'upgrades' ? 'cur ' : ''}blk xptext" style="--o:7">
            <div class="bar"><span>Crew XP</span><span class="right">${boxes(8, s.xp, 'xp', { name: 'Crew XP', cls: 'tick' })}</span></div>
            <p class="rule">At the end of each session, for each item below, mark 1 xp (or 2 xp if it happened a lot).</p>
            <ul>${T.xpTriggers.map(x => `<li>${esc(x)}</li>`).join('')}</ul>
            ${s.xp >= 8 ? `<div class="note"><p><strong>Crew XP is full.</strong> Clear it and take a crew advance: a new ability or two upgrade boxes.</p><button type="button" class="btn" data-act="crewadv">Clear crew XP</button></div>` : ''}
          </div>
        </div><div class="pcol">
          <div data-tab="cohorts" data-a="cohorts" class="${ctab === 'cohorts' ? 'cur ' : ''}blk" style="--o:5">
            <div class="bar"><span>Cohorts</span><span class="right">new cohort: 2 · add type: 2</span></div>
            ${s.cohorts.map((c, i) => c ? `<div class="cohort"><div class="row"><input class="txt" data-coh="${i}" data-cf="name" value="${esc(c.name)}" aria-label="Cohort ${i + 1} name" placeholder="Name" maxlength="200" style="flex:1"><input class="txt" data-coh="${i}" data-cf="type" value="${esc(c.type)}" aria-label="Cohort ${i + 1} type" placeholder="Type" maxlength="200" style="flex:1"></div>
                <div class="row">${['gang', 'expert'].map(k => `<button type="button" class="chip${c.kind === k ? ' on' : ''}" data-k="cohkind" data-i="${i}" data-v="${k}">${cap(k)}</button>`).join('')}
                ${['weak', 'impaired', 'broken', 'armor'].map(k => `<button type="button" class="chip${c[k] ? ' on' : ''}" data-k="cohflag" data-i="${i}" data-v="${k}">${cap(k)}</button>`).join('')}</div></div>`
              : `<div class="cohort"><button type="button" class="chip" data-k="cohadd" data-i="${i}">+ Add a cohort</button></div>`).join('')}
          </div>
          ${type === 'smugglers' ? `<div data-tab="cohorts" data-a="veh" class="${ctab === 'cohorts' ? 'cur ' : ''}blk xptext" style="--o:10"><div class="bar"><span>Vehicle</span></div><div class="grid2"><div><b>Edges</b>${T.vehicle.edges.map(([n, t]) => `<p class="small"><b>${esc(n)}:</b> ${esc(t)}</p>`).join('')}</div><div><b>Flaws</b>${T.vehicle.flaws.map(([n, t]) => `<p class="small"><b>${esc(n)}:</b> ${esc(t)}</p>`).join('')}</div></div></div>` : ''}
        </div></div>
        <div class="prow crow"><div class="pcol">
          <div data-tab="contacts" data-a="id" class="${ctab === 'contacts' ? 'cur ' : ''}blk" style="--o:1">
            <div class="field"><span>Name</span><span>${esc(s.name)}</span></div>
            <div class="field"><span>Reputation</span>${opts(C.reputations, s.reputation, 'reputation')}</div>
            <div class="field"><span>Lair</span><textarea class="auto" rows="1" data-f="lair" aria-label="Lair" maxlength="2000">${esc(s.lair)}</textarea></div>
            ${type === 'cult' ? `<div class="field"><span>Deity</span><textarea class="auto" rows="1" data-f="deity" aria-label="Deity" maxlength="2000">${esc(s.deity)}</textarea></div>
              <div class="field"><span>Features</span><div>${`<div class="opts">${T.deityFeatures.map(f => `<button type="button" class="${s.features.includes(f) ? 'on' : ''}" data-k="feature" data-v="${esc(f)}">${esc(f)}</button>`).join('')}</div>`}<p class="hint">Choose two.</p></div></div>` : ''}
          </div>
          <div data-tab="contacts" data-a="hunt" class="${ctab === 'contacts' ? 'cur ' : ''}blk" style="--o:9"><div class="bar"><span>${esc(cap(T.huntingLabel))}</span></div>${opts(T.huntingOptions.map(cap), s.hunting ? cap(s.hunting) : null, 'hunting')}<textarea class="auto" rows="1" data-f="huntingDetail" aria-label="Where" maxlength="2000">${esc(s.huntingDetail)}</textarea></div>
          <div data-tab="contacts" data-a="notes" class="${ctab === 'contacts' ? 'cur ' : ''}blk notes-blk" style="--o:20"><div class="bar"><span>Notes</span></div><textarea data-f="notes" aria-label="Notes" maxlength="20000">${esc(s.notes)}</textarea></div>
        </div><div class="pcol">
          <div data-tab="upgrades" data-a="contup" class="${ctab === 'upgrades' ? 'cur ' : ''}blk" style="--o:8">
            <div><div class="bar"><span>Crew upgrades</span></div>${T.upgrades.map(u => `<div class="it"><span class="bxs${u.boxes > 1 ? ' link' : ''}">${boxes(u.boxes, s.upgrades[u.name] || 0, 'up:' + u.name, { name: u.name, cls: 'bx sm' })}</span><span>${esc(u.name)}${u.note ? ` <span class="mut small">(${esc(u.note)})</span>` : ''}</span></div>`).join('')}</div>
          <div data-tab="contacts" data-a="contacts" class="${ctab === 'contacts' ? 'cur ' : ''}blk" style="--o:8">
            <div><div class="bar"><span>Contacts</span></div>${T.contacts.map(c => `<div class="fr${s.contacts[c] ? ' mark' : ''}"><button type="button" class="tri up${s.contacts[c] ? ' on' : ''}" data-k="contact" data-v="${esc(c)}" aria-pressed="${!!s.contacts[c]}" aria-label="${esc(c)}: favourite">▶</button><span>${esc(c)}</span></div>`).join('')}</div>
            </div>
          </div>
        </div><div class="pcol">
          <div data-tab="upgrades" data-a="lairq" class="${ctab === 'upgrades' ? 'cur ' : ''}blk grid2" style="--o:11">
            <div><div class="bar"><span>Lair</span></div>${T.lair.map(l => `<div class="chk">${boxes(l.boxes, s.lairUp[l.id] || 0, 'lair:' + l.id, { name: l.name, cls: 'bx sm' })} ${esc(l.name.trim())}</div>`).join('')}</div>
            <div><div class="bar"><span>Quality</span></div>${C.quality.map(n => `<div class="chk">${boxes(1, s.quality[n] || 0, 'qual:' + n, { name: n + ' quality', cls: 'bx sm' })} ${esc(n)}</div>`).join('')}</div>
          </div>
          <div data-tab="upgrades" data-a="train" class="${ctab === 'upgrades' ? 'cur ' : ''}blk grid2" style="--o:12">
            <div><div class="bar"><span>Training</span></div>${C.training.map(n => `<div class="chk">${boxes(1, s.training[n] || 0, 'train:' + n, { name: n + ' training', cls: 'bx sm' })} ${esc(n)}</div>`).join('')}</div>
            <div><div class="bar"><span>Mastery</span></div><div class="chk">${boxes(4, s.mastery || 0, 'mastery', { name: 'Mastery', cls: 'bx sm' })}</div><p class="hint">All four: PCs may raise actions to 4.</p></div>
          </div>
          <div data-tab="contacts" data-a="fac" class="${ctab === 'contacts' ? 'cur ' : ''}blk" style="--o:13">
            <div class="bar"><span>Faction status</span></div>
            ${s.factions.length ? s.factions.map((f, i) => `<div class="fr" style="justify-content:space-between;flex-wrap:wrap"><span><b>${esc(f.faction)}</b> <span class="mut small">${esc(STATUS[f.status])}</span></span><span class="fscale">${[-3, -2, -1, 0, 1, 2, 3].map(v => `<button type="button" class="${f.status === v ? 'on' : ''}${v < 0 ? ' neg' : ''}" data-k="fstat" data-i="${i}" data-v="${v}" aria-label="${esc(f.faction)}: ${STATUS[v]}">${v > 0 ? '+' + v : v}</button>`).join('')}</span></div>`).join('') : '<p class="mut small">None yet.</p>'}
          </div>
        </div></div>
        </div></div>`;
  }

  const api = { renderCrew, crewState, claimMap, coinCap, repMax, STATUS, TIERS };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.BladesCrewSheet = api;
})(typeof window !== 'undefined' ? window : globalThis);
