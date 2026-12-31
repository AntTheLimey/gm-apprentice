'use strict';
// A Blades crew note, read into the crew sheet's state: the prototype's crewDefaults shape (Task 5,
// #1064). The note holds choices only; the lists (claims map, abilities, upgrades, contacts) come from
// data.js. The body sections follow skills/shared/templates/crew-fitd.md. What a consumed section holds
// that the sheet cannot place comes back in `left`, as written, so the page shows it under the sheet.
// A claim's Where column has no place on the sheet: the claim is placed and its row kept there too.
const { normalizeTitle } = require('../gurps/tables');
const { ATTRIBUTE_COLUMNS, cellText, filled, yesNo, consumeTable, consumedTitleMatcher } = require('../sheet-parse');
const { blades, turfSquare } = require('./data');
const { lower, findIn, fieldOf, takeLines, leftOf, idByName, choiceAndDetail, readAbilities, readNotes } = require('./parse');

// The `## ` sections the crew sheet takes over: each is on the sheet, or under it as written.
const CONSUMED = ['stat sheet', 'background', 'special abilities', 'claims', 'cohorts', 'crew upgrades',
  'faction status', 'contacts', 'notes'];
const isCrewConsumedTitle = consumedTitleMatcher(CONSUMED);

const CLAIM_COLUMNS = [/^claim$/i, /^where$/i];
const COHORT_COLUMNS = [/^cohort$/i, /^type$/i, /^quality$/i, /^status$/i, /^gang\s*\/\s*expert$/i, /^armou?r$/i];
const FACTION_COLUMNS = [/^faction$/i, /^status$/i];
const CONTACT_COLUMNS = [/^contact$/i, /^relationship$/i];

// A faction's id: its name in lower case, runs of anything else as one dash (the prototype's keyOf).
const keyOf = (s) => String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-');
// A wikilink the build has not resolved (a unit test's note) reads as its name.
const unlink = (s) => String(s).replace(/^\[\[([^\]|]+)(?:\|([^\]]+))?\]\]$/, (w, t, l) => l || t);

// The prototype's crewDefaults(type): the crew type's starting lair and training already marked.
function blankModel(T) {
  const P = T.preset || {};
  return {
    name: '', reputation: '', lair: '', hunting: null, huntingDetail: '', tier: 0, hold: 'strong', rep: 0, heat: 0, wanted: 0, coin: 2, xp: 0,
    abilities: {}, veteran: [], claims: {}, upgrades: {}, lairUp: { ...(P.lair || {}) },
    training: Object.fromEntries((P.training || []).map((t) => [t, 1])), quality: {}, mastery: 0,
    cohorts: [null, null, null, null], contacts: {}, factions: [], notes: '', deity: '', features: [],
  };
}

// --- Stat Sheet ---------------------------------------------------------------------------------

const STAT_ROWS = {
  tier: (v) => (/^[0-4]$/.test(v) ? Number(v) : null),
  hold: (v) => (/^(strong|weak)$/i.test(v) ? lower(v) : null),
  rep: (v) => { const m = v.match(/^(\d+)(?:\s*\/\s*12)?$/); return m && Number(m[1]) <= 12 ? Number(m[1]) : null; },
  heat: (v) => (/^\d$/.test(v) ? Number(v) : null),
  wanted: (v) => (/^[0-4]$/.test(v) ? Number(v) : null),
  coin: (v) => (/^\d+$/.test(v) && Number(v) <= 16 ? Number(v) : null),
};
const STAT_LABELS = { tier: 'tier', hold: 'hold', rep: 'rep', heat: 'heat', 'wanted level': 'wanted', wanted: 'wanted', coin: 'coin' };

function readStats(html, m, top) {
  const seen = new Set();
  const rest = consumeTable(html, ATTRIBUTE_COLUMNS, ([label, value]) => {
    const key = STAT_LABELS[lower(label)];
    const v = key && !seen.has(key) ? STAT_ROWS[key](value) : null;
    if (v === null) return false;
    seen.add(key);
    m[key] = v;
    return true;
  });
  return takeLines(rest, (line) => {
    const f = fieldOf(line);
    const key = f && lower(f[0]);
    const value = f ? filled(cellText(f[1])) : '';
    if (key === 'crew type' && top.typeName === undefined) { top.typeName = value; return true; }
    const xp = key === 'crew xp' && !seen.has('xp') && value.match(/^(\d)\s*\/\s*8$/);
    if (xp && Number(xp[1]) <= 8) { seen.add('xp'); m.xp = Number(xp[1]); return true; }
    return false;
  });
}

// --- Background: the lair, the reputation, the hunting grounds, a Cult's deity and features -----

function readBackground(html, m, T, C) {
  const seen = new Set();
  return takeLines(html, (line) => {
    const f = fieldOf(line);
    const key = f && lower(f[0]);
    if (!key || seen.has(key)) return false;
    const value = filled(cellText(f[1]));
    if (key === 'lair') { m.lair = value; seen.add(key); return true; }
    if (key === 'reputation') {
      const rep = value ? findIn(C.reputations, value) : '';
      if (rep === null) return false;
      m.reputation = rep; seen.add(key); return true;
    }
    if (key === lower(T.huntingLabel)) {
      const [pick, detail] = choiceAndDetail(value, T.huntingOptions);
      m.hunting = pick; m.huntingDetail = detail; seen.add(key); return true;
    }
    // A Cult's deity and its two features. The template's unfilled lines are no one's; on another crew type
    // a filled line has no place on the sheet and stays as written.
    if (key === 'deity' || key === 'features') {
      seen.add(key);
      if (!value) return true;
      if (!T.deityFeatures) return false;
      if (key === 'deity') { m.deity = value; return true; }
      const words = value.split(/\s*[,;]\s*/).filter(Boolean);
      const known = words.map((w) => findIn(T.deityFeatures, w)).filter(Boolean);
      m.features = [...new Set(known)].slice(0, 2);
      // A word not on the list, or more than two: the features read go on the sheet and the line stays too.
      return known.length === words.length && m.features.length === words.length;
    }
    return false;
  });
}

// --- Claims: `Turf n` (the turf squares in reading order) or a claim's name on the map ----------

function readClaims(html, m, type, T) {
  return consumeTable(html, CLAIM_COLUMNS, ([name, where]) => {
    if (!name && !where) return true;   // the template's blank row
    const turf = name.match(/^turf\s+(\d+)$/i);
    let at = null;
    if (turf) at = turfSquare(type, Number(turf[1]));
    else {
      const hits = [];
      T.claims.forEach((row, r) => row.forEach((cl, c) => {
        if (cl.name !== 'Turf' && !(r === 1 && c === 2) && lower(cl.name) === lower(name)) hits.push([r, c]);
      }));
      if (hits.length === 1) at = hits[0];
    }
    const key = at && `${at[0]}-${at[1]}`;
    if (!key || m.claims[key]) return false;
    m.claims[key] = true;
    return !where;   // where the claim is has no place on the sheet: its row stays under it
  }, { links: true });
}

// --- Cohorts ------------------------------------------------------------------------------------

function readCohorts(html, m) {
  let n = 0;
  return consumeTable(html, COHORT_COLUMNS, ([name, type, , status, kind, armor]) => {
    if (!name && !type) return true;   // the template's blank row
    const k = lower(kind), st = lower(status), arm = yesNo(armor);
    if (n >= 4 || !['gang', 'expert'].includes(k) || !['healthy', 'weak', 'impaired', 'broken', ''].includes(st) || arm === null) return false;
    m.cohorts[n++] = { name: unlink(name), type, kind: k, weak: st === 'weak', impaired: st === 'impaired', broken: st === 'broken', armor: arm };
    return true;
  }, { links: true });
}

// --- Crew Upgrades: one list ---------------------------------------------------------------------

// Each plain list item offered to `place(text)`; the items it takes leave the list, and a list
// emptied by that goes.
function takeItems(html, place) {
  return String(html || '').replace(/<ul>([\s\S]*?)<\/ul>/gi, (whole, inner) => {
    if (/<(ul|ol)[ >]/i.test(inner)) return whole;
    const items = inner.match(/<li>[\s\S]*?<\/li>/gi) || [];
    const kept = items.filter((li) => {
      const body = li.replace(/^<li>|<\/li>$/gi, '');
      return /<[a-z]/i.test(body) || !place(cellText(body));
    });
    if (kept.length === items.length) return whole;
    return kept.length ? `<ul>\n${kept.join('\n')}\n</ul>` : '';
  });
}

function readUpgrades(html, m, T, C) {
  const seen = new Set();
  return takeItems(html, (text) => {
    const parts = text.match(/^(.+?)(?:\s*\(\s*(\d+)\s+of\s+(\d+)\s*\))?$/i);
    if (!parts) return false;
    const [, label, n, of] = parts;
    // n boxes of a thing with `boxes` boxes: `Name` is all of them.
    const count = (boxes) => (n === undefined ? boxes : Number(of) === boxes && Number(n) >= 1 && Number(n) <= boxes ? Number(n) : null);
    const prefixed = label.match(/^(lair|training|quality)\s*:\s*(.+)$/i);
    let slot = null, v = null;
    if (prefixed) {
      const kind = lower(prefixed[1]), what = prefixed[2].trim();
      if (kind === 'lair') {
        const entry = T.lair.find((l) => lower(l.name) === lower(what) && !seen.has('lair:' + l.id));
        if (entry) { slot = ['lairUp', entry.id]; v = count(entry.boxes); }
      } else {
        const name = findIn(kind === 'training' ? C.training : C.quality, what);
        if (name) { slot = [kind, name]; v = count(1); }
      }
    } else if (lower(label) === 'mastery') {
      slot = ['mastery']; v = count(C.mastery.boxes);
    } else {
      const u = T.upgrades.find((x) => lower(x.name) === lower(label));
      if (u) { slot = ['upgrades', u.name]; v = count(u.boxes); }
    }
    const id = slot && (slot[0] === 'lairUp' ? 'lair:' + slot[1] : slot.join(':'));
    if (!slot || v === null || seen.has(id)) return false;
    seen.add(id);
    if (slot.length === 1) m[slot[0]] = v;
    else m[slot[0]][slot[1]] = v;
    return true;
  });
}

// --- Faction Status, Contacts -------------------------------------------------------------------

function readFactions(html, m) {
  return consumeTable(html, FACTION_COLUMNS, ([faction, status]) => {
    if (!faction && !status) return true;   // the template's blank row
    const name = unlink(faction);
    if (!name || !/^[+-]?[0-3]$/.test(status) || m.factions.some((f) => f.id === keyOf(name))) return false;
    m.factions.push({ id: keyOf(name), faction: name, status: Number(status) });
    return true;
  }, { links: true });
}

function readContacts(html, m, T) {
  return consumeTable(html, CONTACT_COLUMNS, ([contact, rel]) => {
    if (!contact && !rel) return true;   // the template's blank row
    const listed = findIn(T.contacts, unlink(contact));
    const r = lower(rel);
    if (!listed) return false;
    if (r === '') return true;
    if (!/^favou?rite$/.test(r) || Object.keys(m.contacts).length) return false;
    m.contacts[listed] = 'favourite';
    return true;
  }, { links: true });
}

// readCrew(frontmatter, sections, title) -> { type, model, left: [{ title, html }], sheet }
//   sheet: the note names a crew type the sheet knows (else no sheet is made)
function readCrew(frontmatter, sections, title = '') {
  const B = blades();
  const C = B.common;
  const list = sections || [];
  const by = (t) => list.filter((s) => normalizeTitle(s.title) === normalizeTitle(t));
  const left = [];
  const leave = (t, html) => { const h = leftOf(html); if (h) left.push({ title: t, html: h }); };

  const stat = by('stat sheet')[0];
  const top = {};
  const probe = blankModel({});
  const statLeft = stat ? readStats(stat.html, probe, top) : '';
  const type = top.typeName ? idByName(B.crews, top.typeName) : null;
  if (!type) return { type: null, model: probe, left: [], sheet: false };

  const T = B.crews[type];
  const m = Object.assign(blankModel(T), { name: title || '' });
  for (const k of ['tier', 'hold', 'rep', 'heat', 'wanted', 'coin', 'xp']) m[k] = probe[k];
  leave(stat.title, statLeft);

  const readers = [
    ['stat sheet', null],
    ['background', (h) => readBackground(h, m, T, C)],
    ['special abilities', (h) => readAbilities(h, m, T.abilities, B.crews, 'Selected special abilities from crew type list.')],
    ['claims', (h) => readClaims(h, m, type, T)],
    ['cohorts', (h) => readCohorts(h, m)],
    ['crew upgrades', (h) => readUpgrades(h, m, T, C)],
    ['faction status', (h) => readFactions(h, m)],
    ['contacts', (h) => readContacts(h, m, T)],
    ['notes', (h) => readNotes(h, m)],
  ];
  for (const [t, read] of readers) {
    const found = by(t);
    if (read && found[0]) leave(found[0].title, read(found[0].html));
    found.slice(1).forEach((s) => leave(s.title, s.html));
  }
  return { type, model: m, left, sheet: true };
}

const parseCrew = (frontmatter, sections, title) => readCrew(frontmatter, sections, title).model;

module.exports = { parseCrew, readCrew, isCrewConsumedTitle };
