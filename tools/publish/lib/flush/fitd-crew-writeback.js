'use strict';
// Blades in the Dark crew write-back (#1064 Task 10): the crew record the table changed live (/api/crew), put into
// the crew's note at wrap-up. Everything the crew seed holds is written (R3), each to its own line, cell, row or list
// item, and only where the record differs from what the note says now; every other byte stays as it was. A claim's
// Where text is kept; a cohort, faction or claim deleted live loses its row; `## GM Notes` is never written. The
// record is public: it is cleaned as the crew page cleans it (cleanState), and only names the data knows are added,
// apart from a faction (a name the table typed). The note is read as its page reads it (the build's `view`), and GM
// material is never overwritten (R17): a text field whose note text the page hides or reshapes is handed back in
// `held`, and a row or line that holds something the page hides is never removed. No KV, no fs, no config.
const { blades, turfNumber, turfSquare } = require('../templates/fitd/data');
const { readCrew, isCrewConsumedTitle } = require('../templates/fitd/crew-parse');
const { findIn } = require('../templates/fitd/parse');
const { yesNo, ATTRIBUTE_COLUMNS } = require('../templates/sheet-parse');
const { cleanState } = require('../../js/fitd-crew.js');
const {
  viewSections, noteEditor, fieldLine, lastFieldLine, rowOf, setCell, swapFirst, tableOf, addRow, cellWords, cellValue,
  oneLine, shown, choice, writeAbilities, writeNotes, SHAPES, HIDES,
} = require('./fitd-writeback');
const { plain } = require('./dnd-writeback');

const lower = (s) => String(s).toLowerCase();
const CLAIM_COLUMNS = [/^claim$/i, /^where$/i];
const COHORT_COLUMNS = [/^cohort$/i, /^type$/i, /^quality$/i, /^status$/i, /^gang\s*\/\s*expert$/i, /^armou?r$/i];
const FACTION_COLUMNS = [/^faction$/i, /^status$/i];
const CONTACT_COLUMNS = [/^contact$/i, /^relationship$/i];
const keyOf = (s) => String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-');
const signed = (n) => (n > 0 ? `+${n}` : String(n));
const cap = (s) => s[0].toUpperCase() + s.slice(1);
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

// The crew's note read as its page reads it (the build's view): { type, model } (model null when the note names no
// crew type).
function readCrewView(view) {
  const read = readCrew(view.frontmatter, viewSections(view, isCrewConsumedTitle), view.title || '');
  return read.sheet ? { type: read.type, model: read.model } : { type: null, model: null };
}

// --- Crew Upgrades: one list, an item per upgrade --------------------------------------------------

// Every slot the list can hold, with the note's count, the record's, and its item's words.
function upgradeSlots(T, C, n, L) {
  const words = (name, count, boxes) => (count >= boxes ? name : `${name} (${count} of ${boxes})`);
  const out = [];
  const has = (k) => Object.prototype.hasOwnProperty.call(L, k);
  // The crew type's starting lair and training: the sheet marks them whatever the note says (crew-parse's blankModel).
  const P = T.preset || {};
  if (has('upgrades')) for (const u of T.upgrades) out.push({ id: `upgrades:${u.name}`, name: u.name, have: n.upgrades[u.name] || 0, want: L.upgrades[u.name] || 0, text: (c) => words(u.name, c, u.boxes) });
  if (has('lairUp')) for (const l of T.lair) out.push({ id: `lair:${l.id}`, name: `Lair: ${l.name}`, have: n.lairUp[l.id] || 0, want: L.lairUp[l.id] || 0, text: (c) => words(`Lair: ${l.name}`, c, l.boxes), preset: !!(P.lair || {})[l.id] });
  if (has('training')) for (const t of C.training) out.push({ id: `training:${t}`, name: `Training: ${t}`, have: n.training[t] || 0, want: L.training[t] || 0, text: () => `Training: ${t}`, preset: (P.training || []).includes(t) });
  if (has('quality')) for (const q of C.quality) out.push({ id: `quality:${q}`, name: `Quality: ${q}`, have: n.quality[q] || 0, want: L.quality[q] || 0, text: () => `Quality: ${q}` });
  if (has('mastery')) out.push({ id: 'mastery', name: 'Mastery', have: n.mastery || 0, want: L.mastery || 0, text: (c) => words('Mastery', c, C.mastery.boxes) });
  return out;
}

// The slot a list item's words name, as the crew parser reads them, or null.
function slotOfItem(text, T, C) {
  const parts = text.match(/^(.+?)(?:\s*\(\s*(\d+)\s+of\s+(\d+)\s*\))?$/i);
  if (!parts) return null;
  const label = parts[1];
  const prefixed = label.match(/^(lair|training|quality)\s*:\s*(.+)$/i);
  if (prefixed) {
    const kind = lower(prefixed[1]), what = prefixed[2].trim();
    if (kind === 'lair') { const l = T.lair.find((x) => lower(x.name) === lower(what)); return l ? `lair:${l.id}` : null; }
    const name = findIn(kind === 'training' ? C.training : C.quality, what);
    return name ? `${kind}:${name}` : null;
  }
  if (lower(label) === 'mastery') return 'mastery';
  const u = T.upgrades.find((x) => lower(x.name) === lower(label));
  return u ? `upgrades:${u.name}` : null;
}

function writeUpgrades(e, sec, T, C, n, L, changes, skipped) {
  const slots = upgradeSlots(T, C, n, L).filter((s) => s.want !== s.have);
  if (!slots.length) return;
  if (!sec) { skipped.push('crew upgrades'); return; }
  const items = new Map();
  let last = -1, placeholder = -1;
  for (let i = sec.start; i < sec.end; i++) {
    if (e.inCode.has(i) || !e.open(i)) continue;
    if (/^\s*\{[^}]*\}\s*$/.test(e.lines[i])) { placeholder = i; continue; }
    const m = e.lines[i].match(/^(\s*[-*+]\s+)(.*?)\s*$/);
    if (!m) continue;
    last = i;
    // an item with a link or formatting the crew parser leaves as written (takeItems): the GM's, never an upgrade's
    if (SHAPES.test(m[2]) || HIDES.test(m[2])) continue;
    const id = slotOfItem(plain(m[2]), T, C);
    if (id && !items.has(id)) items.set(id, { i, bullet: m[1] });
  }
  const adds = [];
  for (const s of slots) {
    const item = items.get(s.id);
    if (s.preset && !s.want) { skipped.push(`${s.name} (the crew type starts with it)`); continue; }
    if (item) {
      if (s.want) e.set(item.i, item.bullet + s.text(s.want));
      else e.del(item.i);
    } else if (s.want) adds.push(`- ${s.text(s.want)}`);
    else { skipped.push(`${s.name} (the crew type starts with it)`); continue; }
    changes.push({ text: !s.want ? `−${s.text(s.have)}` : !s.have ? `+${s.text(s.want)}` : `${s.text(s.have)}→${s.text(s.want)}` });
  }
  if (!adds.length) return;
  if (last >= 0) e.after(last, adds);
  else if (placeholder >= 0) { e.set(placeholder, adds[0]); if (adds.length > 1) e.after(placeholder, adds.slice(1)); }
  else e.after(sec.start - 1, ['', ...adds]);
}

// --- Claims: a row per claim held, `Turf n` or the claim's name; a row's Where is never touched -----

function claimKeyOfRow(name, type, T) {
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
  return at ? `${at[0]}-${at[1]}` : null;
}

function writeClaims(e, sec, type, T, n, L, changes, skipped, kept) {
  const lair = (k) => k === '1-2';
  const want = new Set(Object.keys(L.claims).filter((k) => L.claims[k] && !lair(k)));
  const have = new Set(Object.keys(n.claims).filter((k) => n.claims[k] && !lair(k)));
  const gained = [...want].filter((k) => !have.has(k)), lost = [...have].filter((k) => !want.has(k));
  if (!gained.length && !lost.length) return;
  const table = tableOf(sec, CLAIM_COLUMNS);
  if (!table) { skipped.push('claims'); return; }
  const rows = new Map();
  // Every row the parser placed, shown or not: one that holds GM material is reported, never removed.
  for (const r of table.rows) {
    const k = claimKeyOfRow(cellWords(r.cells[0]), type, T);
    if (k && !rows.has(k)) rows.set(k, r);
  }
  const name = (k) => {
    const [r, c] = k.split('-').map(Number);
    const n2 = turfNumber(type, r, c);
    return n2 ? `Turf ${n2}` : T.claims[r][c].name;
  };
  for (const k of lost) {
    const r = rows.get(k);
    if (r && e.hiding(r.i)) skipped.push(`claim ${name(k)} (its row holds GM material)`);
    // R21: a Where the GM wrote keeps the row (named for the GM to delete by hand); an empty one goes with the claim
    else if (r && cellWords(r.cells[1] || '').trim()) kept.push(name(k));
    else if (r) { e.del(r.i); changes.push({ text: `−${name(k)}` }); }
  }
  for (const k of gained) {
    const [r, c] = k.split('-').map(Number);
    if (!T.claims[r] || !T.claims[r][c]) continue;
    addRow(e, table, [name(k), '']);
    changes.push({ text: `+${name(k)}` });
  }
}

// --- Cohorts: the rows the page placed, one per slot in order ---------------------------------------

const STATUSES = ['healthy', 'weak', 'impaired', 'broken', ''];
const statusOf = (c) => (c.broken ? 'Broken' : c.impaired ? 'Impaired' : c.weak ? 'Weak' : 'Healthy');

function writeCohorts(e, sec, n, L, changes, skipped, held) {
  if (same(L.cohorts, n.cohorts)) return;
  const table = tableOf(sec, COHORT_COLUMNS);
  if (!table) { skipped.push('cohorts'); return; }
  // The rows the crew parser placed, in order: slot k is the k-th. The parser reads the page, so a row the page does
  // not show is never a slot, and a row is read with any gm-only part cut, as the page has it.
  const placed = table.rows.filter((r) => {
    const cells = e.pageCells(r.i);
    if (!cells) return false;
    const c = cells.map((x) => cellWords(x || ''));
    if (!c[0] && !c[1]) return false;
    return ['gang', 'expert'].includes(lower(c[4] || '')) && STATUSES.includes(lower(c[3] || '')) && yesNo(c[5] || '') !== null;
  }).slice(0, 4);
  for (let k = 0; k < 4; k++) {
    const want = L.cohorts[k] || null, have = n.cohorts[k] || null, row = have ? placed[k] : null;
    if (same(want, have)) continue;
    const label = shown((want || have).name || (want || have).type || `cohort ${k + 1}`);
    if (!want) {
      if (row && e.hiding(row.i)) skipped.push(`cohort ${label} (its row holds GM material)`);
      else if (row) { e.del(row.i); changes.push({ text: `−${label}` }); }
      continue;
    }
    const cells = [cellValue(want.name), cellValue(want.type), null, statusOf(want), cap(want.kind), want.armor ? 'Yes' : 'No'];
    if (row && !e.open(row.i)) { skipped.push(`cohort ${label} (its row holds GM material)`); continue; }
    if (row) {
      // A name or type that changed, over note text the page hides or reshapes, is the GM's (R17).
      const textOk = [0, 1].every((i) => cellWords(row.cells[i] || '') === oneLine(i ? want.type : want.name) || e.plain([row.i], row.cells[i] || ''));
      if (!textOk) { held.push({ field: `Cohort ${label}`, text: `${oneLine(want.name)} (${oneLine(want.type)})` }); continue; }
      cells.forEach((v, i) => {
        if (v === null) return;
        // A name or type that reads the same (a link, emphasis) is left as written.
        if ((i === 0 || i === 1) && cellWords(row.cells[i] || '') === oneLine(i ? want.type : want.name)) return;
        if (i === 3 && lower(cellWords(row.cells[3] || '')) === lower(v)) return;
        if (i === 4 && lower(cellWords(row.cells[4] || '')) === lower(v)) return;
        if (i === 5 && yesNo(cellWords(row.cells[5] || '')) === want.armor) return;
        setCell(e, row, i, v);
      });
      changes.push({ text: `${label} changed` });
    } else {
      addRow(e, table, cells.map((v) => (v === null ? '' : v)));
      changes.push({ text: `+${label}` });
    }
  }
}

// --- Faction Status: `| Faction | Status |`, the status signed --------------------------------------

function writeFactions(e, sec, n, L, changes, skipped) {
  if (same(L.factions, n.factions)) return;
  const table = tableOf(sec, FACTION_COLUMNS);
  if (!table) { skipped.push('faction status'); return; }
  const rows = new Map();
  for (const r of table.rows) {
    const name = cellWords(r.cells[0]);
    if (name && /^[+-]?[0-3]$/.test(cellWords(r.cells[1] || '')) && !rows.has(keyOf(name))) rows.set(keyOf(name), r);
  }
  const ids = new Set(L.factions.map((f) => f.id));
  for (const f of n.factions) {
    if (ids.has(f.id)) continue;
    const r = rows.get(f.id);
    if (r && e.hiding(r.i)) skipped.push(`faction ${shown(f.faction)} (its row holds GM material)`);
    else if (r) { e.del(r.i); changes.push({ text: `−${shown(f.faction)}` }); }
  }
  for (const f of L.factions) {
    const was = n.factions.find((x) => x.id === f.id);
    if (was && was.status === f.status) continue;
    const r = rows.get(f.id);
    if (was && r && !e.open(r.i)) { skipped.push(`faction ${shown(f.faction)} (its row holds GM material)`); continue; }
    if (was && r) { setCell(e, r, 1, signed(f.status)); changes.push({ field: shown(f.faction), from: signed(was.status), to: signed(f.status) }); continue; }
    if (was) { skipped.push(`faction ${shown(f.faction)}`); continue; }
    addRow(e, table, [cellValue(f.faction), signed(f.status)]);
    changes.push({ text: `+${shown(f.faction)} ${signed(f.status)}` });
  }
}

// --- Contacts: the favourite --------------------------------------------------------------------------

function writeContacts(e, sec, T, n, L, changes, skipped) {
  const fav = (m) => T.contacts.filter((c) => m[c] === 'favourite');
  if (same(fav(L.contacts), fav(n.contacts))) return;
  const table = tableOf(sec, CONTACT_COLUMNS);
  if (!table) { skipped.push('contacts'); return; }
  for (const c of T.contacts) {
    const want = L.contacts[c] === 'favourite', have = n.contacts[c] === 'favourite';
    if (want === have) continue;
    const row = table.rows.find((r) => e.open(r.i) && findIn([c], cellWords(r.cells[0])));
    if (row) setCell(e, row, 1, want ? 'Favourite' : '');
    else if (want) addRow(e, table, [c, 'Favourite']);
    else continue;
    changes.push({ text: `${want ? '+' : '−'}Favourite ${c}` });
  }
}

// applyFitDCrewFlush(markdown, state, { view }) -> { markdown, changes, skipped, held, kept }
//   kept: claims given up live whose row stays for the Where words the GM wrote in it.
//   state: the record's crew state (crew-core toState); view: the build's reading of the crew's note (pcView.of).
function applyFitDCrewFlush(markdown, state, opts = {}) {
  const changes = [], skipped = [], held = [], kept = [];
  const B = blades(), C = B.common;
  if (!opts.view) return { markdown, changes, skipped, held, kept };
  const { type, model: n } = readCrewView(opts.view);
  if (!type || !state || typeof state !== 'object') return { markdown, changes, skipped, held, kept };
  const T = B.crews[type];
  const L = cleanState(state, { reputations: C.reputations, huntingOptions: T.huntingOptions, crewTypes: Object.keys(B.crews) });
  const e = noteEditor(markdown, opts.view.rules);
  const has = (k) => Object.prototype.hasOwnProperty.call(L, k);
  const said = (field, from, to, ok) => {
    if (ok === true) changes.push({ field, from: shown(from), to: shown(to) });
    else if (ok && ok.held !== undefined) held.push({ field, text: ok.held });
    else skipped.push(lower(field));
  };

  // The Stat Sheet's table, and the Crew XP line.
  const stat = e.section('stat sheet');
  const table = tableOf(stat, ATTRIBUTE_COLUMNS);
  const ROWS = [['tier', 'Tier', ['tier']], ['hold', 'Hold', ['hold']], ['rep', 'Rep', ['rep']], ['heat', 'Heat', ['heat']], ['wanted', 'Wanted Level', ['wanted level', 'wanted']], ['coin', 'Coin', ['coin']]];
  for (const [k, field, labels] of ROWS) {
    if (!has(k) || L[k] === n[k]) continue;
    const row = table && labels.map((l) => rowOf(e, [table], l)).find(Boolean);
    const to = k === 'hold' ? cap(L.hold) : null;
    said(field, k === 'hold' ? cap(n.hold) : n[k], to || L[k], !!row && setCell(e, row, 1, to || swapFirst(row.cells[1] || '', L[k])));
  }
  if (has('xp') && L.xp !== n.xp) {
    const f = stat && fieldLine(e, stat.start, stat.end, 'crew xp');
    said('Crew XP', n.xp, L.xp, !!f && (e.set(f.i, f.prefix + swapFirst(f.value, L.xp)), true));
  }

  // Background: the lair, the reputation, the hunting grounds, a Cult's deity and features.
  const bg = e.section('background');
  const bgField = (field, labelRe, value, was) => {
    if (value === was) return;
    const f = bg && fieldLine(e, bg.start, bg.end, labelRe);
    said(field, was || '—', value || '—', (() => {
      if (f) {
        if (!e.plain([f.i], f.value)) return { held: value };
        e.set(f.i, f.prefix + value);
        return true;
      }
      if (!bg) return false;
      const last = lastFieldLine(e, bg.start, bg.end);
      e.after(last >= 0 ? last : bg.start - 1, ['', `**${field}:** ${value}`]);
      return true;
    })());
  };
  const esc = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  if (has('lair')) bgField('Lair', 'lair', oneLine(L.lair), n.lair);
  if (has('reputation')) bgField('Reputation', 'reputation', L.reputation, n.reputation);
  if (has('hunting') || has('huntingDetail')) {
    const pick = has('hunting') ? (L.hunting ? findIn(T.huntingOptions, L.hunting) : null) : n.hunting;
    const detail = has('huntingDetail') ? oneLine(L.huntingDetail) : n.huntingDetail;
    const label = T.huntingLabel.replace(/\b[a-z]/g, (c) => c.toUpperCase());
    if (lower(pick || '') !== lower(n.hunting || '') || detail !== n.huntingDetail) bgField(label, esc(T.huntingLabel), choice(pick && cap(pick), detail), choice(n.hunting && cap(n.hunting), n.huntingDetail));
  }
  if (T.deityFeatures) {
    if (has('deity')) bgField('Deity', 'deity', oneLine(L.deity), n.deity);
    if (has('features')) {
      const want = L.features.map((f) => findIn(T.deityFeatures, f)).filter(Boolean).slice(0, 2);
      if (!same(want, n.features)) bgField('Features', 'features', want.join(', '), n.features.join(', '));
    }
  }

  // Special abilities and the Veteran picks (from another crew type).
  if (has('abilities') || has('veteran')) {
    writeAbilities(e, e.section('special abilities'), T.abilities, B.crews, n,
      { abilities: has('abilities') ? L.abilities : null, veteran: has('veteran') ? L.veteran : null }, changes, skipped);
  }

  if (has('claims')) writeClaims(e, e.section('claims'), type, T, n, L, changes, skipped, kept);
  if (has('cohorts')) writeCohorts(e, e.section('cohorts'), n, L, changes, skipped, held);
  writeUpgrades(e, e.section('crew upgrades'), T, C, n, L, changes, skipped);
  if (has('factions')) writeFactions(e, e.section('faction status'), n, L, changes, skipped);
  if (has('contacts')) writeContacts(e, e.section('contacts'), T, n, L, changes, skipped);
  if (has('notes')) writeNotes(e, e.section('notes'), n.notes, String(L.notes).replace(/\r\n?/g, '\n'), changes, skipped, held);

  return { markdown: e.changed() ? e.result() : markdown, changes, skipped, held, kept };
}

module.exports = { applyFitDCrewFlush, readCrewView };
