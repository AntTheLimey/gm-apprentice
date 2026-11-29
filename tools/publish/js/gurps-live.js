/* GURPS live-session recalc: equipment loadout + current HP/FP with the Reeling
   and Tired condition penalties. Pure helpers are exported for Node tests; the
   DOM bootstrap at the bottom only runs in a browser. Mirrors js/change-request.js. */
(function (root) {
  'use strict';

  function sumCarriedWeight(items, checked) {
    return (items || []).reduce((sum, it) => sum + (checked[it.key] ? (it.weight || 0) : 0), 0);
  }

  // B350, encumbrance in other gravity. Above 1G the extra weight is (body weight + everything
  // carried) x (gravity - 1), added to the carried weight; below 1G carried gear counts at gravity x
  // its weight, and body weight plays no part. No gravity, or 1, is 1G. Above 1G with no body
  // weight, only the gear's share is added and bodyMissing says so (the sheet asks for a Weight row
  // rather than guess one). The one place this sum is made: the sheet and the party board call it.
  function gravityLoad(carried, gravity, bodyWeight) {
    if (typeof gravity !== 'number' || !isFinite(gravity) || gravity < 0 || gravity === 1) {
      return { load: carried, gravity: null, bodyMissing: false };
    }
    var body = typeof bodyWeight === 'number' && bodyWeight > 0 ? bodyWeight : null;
    var load = gravity < 1 ? carried * gravity : carried + ((body || 0) + carried) * (gravity - 1);
    return { load: Math.round(load * 1000) / 1000, gravity: gravity, bodyMissing: gravity > 1 && body === null };
  }

  // B350 + B57 + B60, the DX penalty for gravity other than the one a character is used to. Each
  // G-Increment (0.2G, wider with Improved G-Tolerance) between local and home gravity (default 1G)
  // is -1 DX to agility and ballistic tasks, Beam Weapons exempt. G-Experience halves it (-1 per two
  // full increments) when it is "(All)", names this gravity, or has no qualifier (then `assumed`).
  // `traits` is the sheet's advantage rows ({name, cost}); trait names match in any case. Zero
  // gravity is the Free Fall rule's, so no penalty here. Total G-Intolerance (S222, #665): 0.05G steps,
  // one more step anywhere off home gravity, and G-Experience does not halve it. The one place this is worked out: the sheet
  // notice, the to-hit data and the party board all call it.
  var TOLERANCE_STEPS = [[25, 10], [20, 5], [15, 1], [10, 0.5], [5, 0.3]];   // points -> increment in G (B60)
  function gravityDx(local, home, traits) {
    var out = { dx: 0, increments: 0, incrementG: 0.2, halved: false, assumed: false, total: false };
    if (typeof local !== 'number' || !isFinite(local) || local <= 0) return out;
    var h = typeof home === 'number' && isFinite(home) && home > 0 ? home : 1;
    var list = traits || [];
    // The first whole number in the cost cell ("5 pts, 1 lvl" is 5).
    function firstInt(t) { var m = /\d+/.exec(String((t && t.cost) || '')); return m ? parseInt(m[0], 10) : NaN; }
    var improved = 0;
    var intolerant = 0;
    list.forEach(function (t) {
      var name = String((t && t.name) || '');
      var pts = firstInt(t);
      if (/improved\s+g-?\s*tolerance/i.test(name) && isFinite(pts)) {
        for (var i = 0; i < TOLERANCE_STEPS.length; i++) {
          if (pts >= TOLERANCE_STEPS[i][0]) { improved = Math.max(improved, TOLERANCE_STEPS[i][1]); break; }
        }
      } else if (/^\s*total\s+g-?\s*intolerance/i.test(name)) {
        out.total = true;   // S222: 0.05G steps, one more step anywhere off home, no G-Experience
      } else if (/^\s*g-?\s*intolerance/i.test(name)) {
        // B137: an increment of 0.1G is -10 points, 0.05G is -20; the name's own figure wins.
        var q = /(\d*\.?\d+)\s*g/i.exec(name);
        var inc = q ? parseFloat(q[1]) : (pts === 20 ? 0.05 : pts === 10 ? 0.1 : 0);
        if (inc > 0 && inc < 0.2) intolerant = inc;
      }
    });
    if (out.total) out.incrementG = 0.05;
    else if (improved) out.incrementG = improved;
    else if (intolerant) out.incrementG = intolerant;
    var off = Math.abs(local - h);
    var n = Math.floor(off / out.incrementG + 1e-9);
    if (out.total && off > 1e-9) n += 1;
    out.increments = n;
    if (out.total) { out.dx = n; return out; }
    list.forEach(function (t) {
      var name = String((t && t.name) || '');
      if (!/^\s*g-?\s*experience/i.test(name)) return;
      var q = /\(([^)]*)\)/.exec(name);
      var qual = q ? q[1].trim() : '';
      if (!qual) { out.halved = true; out.assumed = true; return; }
      if (/\ball\b/i.test(qual)) { out.halved = true; return; }
      // Several gravities may be named ("0.5G, 1.2G"): any one that is this gravity will do.
      (qual.match(/\d*\.?\d+/g) || []).forEach(function (x) {
        if (Math.abs(parseFloat(x) - local) < 1e-9) out.halved = true;
      });
    });
    out.dx = out.halved ? Math.floor(n / 2) : n;
    return out;
  }

  function levelForWeight(total, levels) {
    for (let i = 0; i < levels.length; i++) {
      if (total <= levels[i].maxWeight) return { level: i, overloaded: false };
    }
    return { level: levels.length - 1, overloaded: true };
  }

  function pair(arr, level) {
    return arr ? { base: arr[0], cur: arr[level] } : null;
  }

  function halveUp(x) { return Math.ceil(x / 2); }

  function applyModifiers(data, level, vitals) {
    const lv = data.levels[level];
    const skills = {};
    for (const k of Object.keys(data.skills || {})) skills[k] = pair(data.skills[k], level);
    const weapons = {};
    for (const k of Object.keys(data.weapons || {})) {
      const w = data.weapons[k];
      weapons[k] = { key: w.key, table: w.table, nth: w.nth, toHit: pair(w.toHit, level), parry: pair(w.parry, level), block: pair(w.block, level) };
    }
    // Encumbrance-adjusted (pre-condition) Move/Dodge from the answer key.
    const encMove = lv.move, encDodge = lv.dodge;
    const baseSt = data.vitals && data.vitals.st != null ? data.vitals.st : null;
    let move = encMove, dodge = encDodge, st = baseSt;
    let reeling = false, tired = false;
    if (vitals) {
      // Both charts state "All effects are cumulative" — halve in sequence (B419/B426).
      if (vitals.hp && 3 * vitals.hp.cur < vitals.hp.max) {
        reeling = true; move = halveUp(move); dodge = halveUp(dodge);
      }
      if (vitals.fp && 3 * vitals.fp.cur < vitals.fp.max) {
        tired = true; move = halveUp(move); dodge = halveUp(dodge);
        if (st != null) st = halveUp(st);  // ST-based quantities (BL, enc, damage) are NOT re-derived
      }
    }
    return {
      level, levelName: lv.name,
      move: { base: data.levels[0].move, enc: encMove, cur: move },
      dodge: { base: data.levels[0].dodge, enc: encDodge, cur: dodge },
      st: baseSt != null ? { base: baseSt, cur: st != null ? st : baseSt } : null,
      reeling, tired, skills, weapons,
    };
  }

  // Derive the panel's effects-row content from a recalc result. Move/Dodge show
  // when either condition is active (before = encumbrance-adjusted, after =
  // condition-adjusted); ST shows only when Tired. Sub-zero HP/FP add a static
  // GM reminder (informational, not enforced — the deeper ladder is out of scope).
  function vitalsView(r, vitals) {
    const deltas = [];
    if (r.reeling || r.tired) {
      deltas.push({ field: 'move', before: r.move.enc, after: r.move.cur });
      deltas.push({ field: 'dodge', before: r.dodge.enc, after: r.dodge.cur });
      if (r.tired && r.st) deltas.push({ field: 'st', before: r.st.base, after: r.st.cur });
    }
    const notes = [];
    if (vitals && vitals.hp && vitals.hp.cur <= 0) notes.push('0 HP — GM: consciousness rolls apply');
    if (vitals && vitals.fp && vitals.fp.cur <= 0) notes.push('0 FP — GM: collapse rolls apply');
    return { active: !!(r.reeling || r.tired), reeling: r.reeling, tired: r.tired, deltas, notes };
  }

  // Compose the SP1/SP2 chain into one flat live view for the party board.
  // Used by BOTH build-time render (state=null → authored defaults) and the
  // browser poller (state = latest KV blob). Stale state (buildVersion drift)
  // falls back to defaults exactly as the per-sheet client does.
  function deriveLive(pc, state) {
    const items = pc.items || [];
    // KV present -> current. Freshness = a usable state blob, not a build match.
    const fresh = !!(state && typeof state === 'object' && state.items);
    let vitals;
    // The sheet's own ticks first; a saved state then sets the items it names. An item added to
    // the sheet after the state was saved keeps its default (a key saved as false stays false).
    const checked = {};
    items.forEach(function (it) { checked[it.key] = !!it.defaultCarried; });
    if (fresh) {
      Object.keys(state.items).forEach(function (k) { checked[k] = !!state.items[k]; });
      vitals = pc.vitals ? {
        hp: state.hp != null ? { cur: state.hp, max: pc.vitals.hp.max } : pc.vitals.hp,
        fp: state.fp != null ? { cur: state.fp, max: pc.vitals.fp.max } : pc.vitals.fp,
      } : null;
    } else {
      vitals = pc.vitals ? { hp: pc.vitals.hp, fp: pc.vitals.fp } : null;
    }
    const g = gravityLoad(sumCarriedWeight(items, checked), pc.gravity, pc.bodyWeight);
    const level = levelForWeight(g.load, pc.levels).level;
    const fx = pc.gravityFx || null;   // present when local or home gravity is not 1G (#629)
    const gdx = fx ? gravityDx(fx.local, fx.home, fx.traits) : null;
    const r = applyModifiers(pc, level, vitals || undefined);
    return {
      hp: vitals ? vitals.hp : null,
      fp: vitals ? vitals.fp : null,
      encLevel: level,
      encName: r.levelName,
      move: { base: r.move.base, enc: r.move.enc, cur: r.move.cur },
      dodge: { base: r.dodge.base, enc: r.dodge.enc, cur: r.dodge.cur },
      st: r.st ? { base: r.st.base, cur: r.st.cur } : null,
      reeling: r.reeling,
      tired: r.tired,
      load: g.load,
      gravity: g.gravity,
      gravityLocal: fx ? fx.local : null,
      gravityDx: gdx ? gdx.dx : 0,
      bodyMissing: g.bodyMissing,
    };
  }

  const api = { sumCarriedWeight, gravityLoad, gravityDx, levelForWeight, applyModifiers, vitalsView, deriveLive };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.__gurpsLive = api;

  // --- DOM bootstrap (browser only) ---
  if (typeof document === 'undefined') return;
  document.addEventListener('DOMContentLoaded', function () {
    var el = document.getElementById('gurps-live-data');
    if (!el) return;
    var data;
    try { data = JSON.parse(el.textContent); } catch (e) { return; }
    if (!data || !data.levels) return;

    var toggles = Array.prototype.slice.call(document.querySelectorAll('.eq-toggle'));
    var panel = document.querySelector('.gl-status-panel');
    var vitalInputs = { hp: document.querySelector('[data-gl-vital="hp"]'), fp: document.querySelector('[data-gl-vital="fp"]') };
    var lastVital = { hp: null, fp: null };
    var store = root.__liveState.createStore({ campaignId: data.campaignId, pcSlug: data.pcSlug });

    function defaults() {
      var m = {}; (data.items || []).forEach(function (it) { m[it.key] = !!it.defaultCarried; }); return m;
    }
    function readLocal() {
      var s = store.readCache();
      return s && s.items ? s.items : null;
    }
    function persist(checked, vit) {
      store.save({ v: data.buildVersion, items: checked, hp: vit.hp, fp: vit.fp });
    }
    function currentVitals() {
      var v = data.vitals || null;
      if (!v) return null;
      // A box left blank (or a lone "-" mid-typing) keeps the last figure it held.
      function read(kind, seed) {
        var input = vitalInputs[kind];
        if (!input) return seed;
        var n = parseInt(input.value, 10);
        if (!isNaN(n)) lastVital[kind] = n;
        return lastVital[kind] != null ? lastVital[kind] : seed;
      }
      return { hp: { cur: read('hp', v.hp.cur), max: v.hp.max },
               fp: { cur: read('fp', v.fp.cur), max: v.fp.max } };
    }

    function currentChecked() {
      var m = {}; toggles.forEach(function (t) { m[t.getAttribute('data-item-key')] = t.checked; }); return m;
    }
    function setText(id, val) { var n = document.getElementById(id); if (n) n.textContent = val; }

    // The weapon tables are printed in the Sheet tab and again in the Combat tab. An entry owns the
    // nth row of its key in its own table (Melee Attacks or Ranged Attacks), in both tabs; found by
    // the block's heading, as the to-hit calculator does. An entry with no table (older data) owns
    // every row of its name.
    function weaponCells(w, name, cls) {
      var key = w.key != null ? w.key : name;
      if (!w.table) return Array.prototype.slice.call(document.querySelectorAll('[data-weapon-key="' + cssq(key) + '"] ' + cls));
      var title = w.table === 'ranged' ? 'Ranged Attacks' : 'Melee Attacks';
      var out = [];
      document.querySelectorAll('#tab-sheet .wide, #tab-combat .wide').forEach(function (block) {
        var head = block.querySelector('h2');
        if (!head || head.textContent.trim() !== title) return;
        var seen = 0;
        block.querySelectorAll('[data-weapon-key]').forEach(function (tr) {
          if (tr.getAttribute('data-weapon-key') !== key) return;
          if (seen++ !== (w.nth || 0)) return;
          var cell = tr.querySelector(cls);
          if (cell) out.push(cell);
        });
      });
      return out;
    }

    function recalc(doPersist) {
      var checked = currentChecked();
      var vit = currentVitals();
      var total = api.sumCarriedWeight(data.items, checked);
      var g = api.gravityLoad(total, data.gravity, data.bodyWeight);
      var lvl = api.levelForWeight(g.load, data.levels);
      var r = api.applyModifiers(data, lvl.level, vit || undefined);
      setText('gl-weight', Math.round(total * 10) / 10);
      setText('gl-load', Math.round(g.load * 10) / 10);
      setText('gl-level', r.levelName + (lvl.overloaded ? ' (overloaded!)' : ''));
      // Move/Dodge appear in several places (readout, Attributes, status pips,
      // Combat chips); update every live field so they all track encumbrance.
      document.querySelectorAll('[data-gl-field="move"]').forEach(function (el) { el.textContent = r.move.cur; });
      document.querySelectorAll('[data-gl-field="dodge"]').forEach(function (el) { el.textContent = r.dodge.cur; });
      if (r.st) document.querySelectorAll('[data-gl-field="st"]').forEach(function (el) { el.textContent = r.st.cur; });
      document.querySelectorAll('.enc [data-level], table.enc tr[data-level]').forEach(function (row) {
        row.classList.toggle('cur', Number(row.getAttribute('data-level')) === lvl.level);
      });
      Object.keys(r.skills).forEach(function (name) {
        var row = document.querySelector('[data-skill-key="' + cssq(name) + '"] .sk-cur');
        if (row && r.skills[name]) row.textContent = r.skills[name].cur;
      });
      Object.keys(r.weapons).forEach(function (name) {
        var w = r.weapons[name];
        if (w.toHit) weaponCells(w, name, '.wp-tohit').forEach(function (el) { el.textContent = w.toHit.cur; });
        if (w.parry) weaponCells(w, name, '.wp-parry').forEach(function (el) { el.textContent = w.parry.cur; });
      });
      if (panel && vit) renderPanel(api.vitalsView(r, vit));
      if (doPersist && vit) persist(checked, { hp: vit.hp.cur, fp: vit.fp.cur });
      else if (doPersist) persist(checked, { hp: null, fp: null });
    }

    function renderPanel(view) {
      if (!panel) return;
      panel.classList.toggle('reeling', view.reeling);
      panel.classList.toggle('tired', view.tired);
      var rb = panel.querySelector('.gl-badge-reeling'); if (rb) rb.hidden = !view.reeling;
      var tb = panel.querySelector('.gl-badge-tired'); if (tb) tb.hidden = !view.tired;
      var effects = panel.querySelector('.gl-status-effects');
      var byField = {}; view.deltas.forEach(function (d) { byField[d.field] = d; });
      ['move', 'dodge', 'st'].forEach(function (f) {
        var span = panel.querySelector('[data-gl-delta="' + f + '"]');
        if (!span) return;
        var d = byField[f];
        span.hidden = !d;
        if (d) {
          var before = span.querySelector('.gl-delta-before'); if (before) before.textContent = d.before;
          var after = span.querySelector('.gl-delta-after'); if (after) after.textContent = d.after;
        }
      });
      var note = panel.querySelector('.gl-status-note');
      if (note) { note.hidden = view.notes.length === 0; note.textContent = view.notes.join('  •  '); }
      if (effects) effects.hidden = !(view.active || view.notes.length > 0);
    }
    function cssq(s) { return String(s).replace(/["\\]/g, '\\$&'); }

    function applyChecked(map) {
      toggles.forEach(function (t) {
        var k = t.getAttribute('data-item-key');
        if (Object.prototype.hasOwnProperty.call(map, k)) t.checked = !!map[k];
      });
    }

    // Initial state: KV -> localStorage -> defaults.
    var initial = readLocal() || defaults();
    (function seedCachedVitals() {
      var s = store.readCache();
      if (s) {
        if (vitalInputs.hp && s.hp != null) vitalInputs.hp.value = s.hp;
        if (vitalInputs.fp && s.fp != null) vitalInputs.fp.value = s.fp;
      }
    })();
    applyChecked(initial);
    var readout = document.querySelector('.gl-readout'); if (readout) readout.hidden = false;
    document.documentElement.classList.add('gl-active');
    recalc(false);
    // Late KV hydration: the store skips this if the player already changed a
    // control, and seeds the local cache with any accepted remote state.
    store.hydrate(function (state) {
      if (state && state.items) {
        applyChecked(state.items);
        if (vitalInputs.hp && state.hp != null) vitalInputs.hp.value = state.hp;
        if (vitalInputs.fp && state.fp != null) vitalInputs.fp.value = state.fp;
        recalc(false);
      }
    });

    toggles.forEach(function (t) { t.addEventListener('change', function () { recalc(true); }); });
    Array.prototype.slice.call(document.querySelectorAll('.gl-step')).forEach(function (btn) {
      btn.addEventListener('click', function () {
        var kind = btn.getAttribute('data-gl-step');
        var delta = parseInt(btn.getAttribute('data-delta'), 10) || 0;
        var input = vitalInputs[kind];
        if (!input) return;
        var n = parseInt(input.value, 10); if (isNaN(n)) n = 0;
        input.value = n + delta;
        recalc(true);
      });
    });
    ['hp', 'fp'].forEach(function (kind) {
      var input = vitalInputs[kind];
      if (!input) return;
      // A text box with a number keypad: keep it to a whole number (a leading minus allowed), so the figure shown is
      // the figure the sheet uses and saves. A blank box or a lone "-" is left while typing and, on leaving the box,
      // shows the figure in use again.
      input.addEventListener('input', function () {
        var clean = input.value.replace(/[^\d-]/g, '').replace(/(?!^)-/g, '');
        if (clean !== input.value) input.value = clean;
        recalc(true);
      });
      input.addEventListener('change', function () {
        if (!/\d/.test(input.value)) { var v = currentVitals(); if (v) input.value = v[kind].cur; }
      });
    });
    var reset = document.getElementById('gl-reset');
    if (reset) reset.addEventListener('click', function () {
      applyChecked(defaults());
      if (data.vitals) {
        if (vitalInputs.hp) vitalInputs.hp.value = data.vitals.hp.cur;
        if (vitalInputs.fp) vitalInputs.fp.value = data.vitals.fp.cur;
      }
      recalc(true);
    });
  });
})(typeof window !== 'undefined' ? window : globalThis);
