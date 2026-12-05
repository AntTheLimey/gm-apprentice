'use strict';
// The no-Plan sheet's ranking of cards around where the crew stands, as pure helpers. UMD like fight-math.js:
// `module.exports` under node (read-record.js), `window.RunSheetRecordRank` in a page. No DOM, no fetch, no vault
// index: `loc` is the plain map `{ <place path>: { parent: <path>|null, type } }` the reader puts on the model, and
// `peopleAt` is `{ <npc path>: <place path> }`. Nothing here changes its input.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.RunSheetRecordRank = factory();
}(typeof self !== 'undefined' ? self : this, function () {
  const AREA_TYPES = /^(city|town|village|settlement|space station|station|outpost|base|ship)$/i;
  const STEPS = 12;

  // The settlement a place is in: the first place on its parent chain (itself first, at most 12 steps) whose type is a
  // settlement; else its parent, else itself. A place the map does not know is its own area.
  function areaOf(place, loc) {
    if (!place) return null;
    const map = loc || {};
    if (!map[place]) return place;
    let cur = place;
    for (let d = 0; cur && map[cur] && d < STEPS; d++) {
      if (AREA_TYPES.test(String(map[cur].type || ''))) return cur;
      cur = map[cur].parent;
    }
    return map[place].parent || place;
  }

  // Is `place` the area itself or inside it (on its parent chain, at most 12 steps)?
  function within(place, area, loc) {
    let cur = place;
    for (let d = 0; cur && d < STEPS; d++) {
      if (cur === area) return true;
      cur = loc && loc[cur] ? loc[cur].parent : null;
    }
    return false;
  }

  // Here: a place the card names, or a person it names who stands in the area. Could come to them: the card names no
  // place and none of its people has one on record. Elsewhere: it names places, none in the area. Order is kept.
  // `where` is a place path, null (no place known: every card could come), or a typed name that is not in `loc`
  // (no area, so no card is Here).
  function rankCards(cards, where, loc, peopleAt) {
    const out = { here: [], could: [], elsewhere: [] };
    const area = where && loc && loc[where] ? areaOf(where, loc) : null;
    for (const c of cards || []) {
      const named = [...(c.places || []), ...(c.people || []).map((p) => (peopleAt || {})[p]).filter(Boolean)];
      if (!where || !named.length) out.could.push(c);
      else if (area && named.some((p) => within(p, area, loc))) out.here.push(c);
      else out.elsewhere.push(c);
    }
    return out;
  }

  // Where they are, the places inside it, then the places the Here cards name; each once.
  function placesFor(where, loc, hereCards) {
    const map = loc || {};
    const list = [];
    if (where && map[where]) list.push(where);
    if (where) list.push(...Object.keys(map).sort().filter((p) => p !== where && within(p, where, map)));
    for (const c of hereCards || []) list.push(...(c.places || []));
    return [...new Set(list)];
  }

  // Find's "Tonight's people" with nothing typed: the people tonight is about, never the vault A to Z, never a PC; only
  // the cast's own people (npc, creature), so Find's one guard for a withheld person (its KEEPER mark) still holds. At
  // most `max`. From the record: the clock card's people, then those the Handoff, What the players said they'd do, the
  // thread cards (in their nearness order) and Last time link, each once; then nearest first, as the cards rank: one on
  // record inside the crew's area (`where`), one with no place on record, then the rest. From a Plan: the people in the
  // scenes up now (`upKeys`), then in the Plan's other scenes in its order, then the Plan's cast. Nothing tied to tonight:
  // an empty list.
  const unesc = (s) => String(s).replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
  const notesIn = (html) => [...String(html || '').matchAll(/data-note="([^"]*)"/g)].map((x) => unesc(x[1]));
  // `live` (final review, Minor 2): the people on the scenes up now and on the players' screen (liveNotes), tonight's
  // before anyone the record or the Plan ties to it, ahead of the ranking and the cap: a vault NPC added in play is one.
  // Never a PC or a place. One outside the cast is Find's to vouch for (stage-find.js infoOf holds it as the Keeper's
  // until its note says otherwise), so the KEEPER guard still holds.
  function tonightPeople(model, { where = null, upKeys = [], live = [], max = 12 } = {}) {
    const m = model || {};
    const pcs = new Set((m.pcs || []).map((p) => p && p.note));
    const people = new Set((m.cast || []).filter((c) => c && c.note && c.type !== 'pc' && !pcs.has(c.note)).map((c) => c.note));
    const castType = new Map((m.cast || []).filter((c) => c && c.note).map((c) => [c.note, c.type]));
    const lead = [];
    for (const n of Array.isArray(live) ? live : []) {
      if (typeof n !== 'string' || !/\.md$/i.test(n) || pcs.has(n) || castType.get(n) === 'pc' || lead.includes(n)) continue;
      if ((m.placeKeys && Object.prototype.hasOwnProperty.call(m.placeKeys, n)) || (m.docNotes && Object.prototype.hasOwnProperty.call(m.docNotes, n))) continue;
      lead.push(n);
    }
    const order = [];
    const add = (n) => { if (typeof n === 'string' && people.has(n) && !order.includes(n)) order.push(n); };
    const withLead = (rest) => lead.concat(rest.filter((n) => !lead.includes(n))).slice(0, max);
    const r = m.record;
    if (r) {
      const cu = r.comingUp || {};
      const lead = cu.lead || {};
      (lead.people || []).forEach(add);
      (lead.hits || []).forEach(add);
      notesIn(cu.handoffHtml || lead.mdHtml).forEach(add);
      for (const h of cu.intentionsHtml || []) notesIn(h).forEach(add);
      const rk = rankCards(r.cards || [], where, r.loc || {}, r.peopleAt || {});
      for (const c of [...rk.here, ...rk.could, ...rk.elsewhere]) {
        (c.people || []).forEach(add);
        for (const i of c.items || []) notesIn(i.mdHtml).forEach(add);
      }
      notesIn((r.lastTime || {}).recapHtml).forEach(add);
      const loc = r.loc || {};
      const area = where && loc[where] ? areaOf(where, loc) : null;
      // no place known for the crew: nobody is nearer than anyone (rankCards: every card could come)
      const tier = (n) => { if (!where) return 1; const at = (r.peopleAt || {})[n]; if (!at) return 1; return area && within(at, area, loc) ? 0 : 2; };
      const ranked = order.map((n, i) => ({ n, i, t: tier(n) })).sort((a, b) => a.t - b.t || a.i - b.i).map((x) => x.n);
      return withLead(ranked);
    }
    const up = new Set(upKeys || []);
    const scenes = m.scenes || [];
    for (const s of scenes.filter((x) => up.has(x.key)).concat(scenes.filter((x) => !up.has(x.key)))) for (const p of s.people || []) add(p && p.note);
    for (const p of m.people || []) add(p && p.note);
    return withLead(order);
  }

  // The people live now (final review, Minor 2), for tonightPeople's `live`: each scene up's roster (`upKeys`, in order),
  // then the people shown on those panels; vault notes only, each once (a made-up `new:` name has no note to open).
  function liveNotes(state, upKeys) {
    const s = state || {};
    const obj = (o) => (o && typeof o === 'object' && !Array.isArray(o) ? o : {});
    const keys = (Array.isArray(upKeys) ? upKeys : []).filter((k) => typeof k === 'string');
    const out = [];
    const add = (n) => { if (typeof n === 'string' && /\.md$/i.test(n) && !out.includes(n)) out.push(n); };
    for (const k of keys) { const c = obj(obj(s.scenes)[k]); (Array.isArray(c.people) ? c.people : []).forEach(add); }
    for (const k of keys) { const p = obj(obj(s.panels)[k]); (Array.isArray(p.people) ? p.people : []).forEach(add); }
    return out;
  }

  return { areaOf, rankCards, placesFor, tonightPeople, liveNotes };
}));
