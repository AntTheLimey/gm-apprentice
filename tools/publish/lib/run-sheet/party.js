'use strict';
// The party's PCs for the run sheet. Who is in the party comes from the caller (the Plan only says
// what to do with them); the Plan's Spotlight, Touchpoint and Roster lines are matched onto them.
// Never throws: a PC missing rows reads with null numbers and '' text, and a warning where it helps.

const { isCrew } = require('../crew');
const { canonicalNfc } = require('../unicode');
const { replaceWikilinks, parseWikilink } = require('../wikilink');
const { sections, tableRowsWithHead, tableRanges, bullets, unclaimed, labels, cleanText, links, LABEL } = require('./plan-text');
const { stemOf, stemName, gmName } = require('./notes');
const { systemFor } = require('./systems');
const { shortName: firstWord } = require('./web/fight-math');

const low = (s) => canonicalNfc(String(s || '')).trim().toLowerCase();
// The note names a cell links, as plain words: `[[Ada Moss|Ada]]` is `Ada Moss`. Matches a PC by name.
const linkedNames = (cell) => replaceWikilinks(String(cell), (_l, body) => parseWikilink(body).name)
  .replace(/[*_`]/g, '').trim();

// A bullet line's subject, the parenthesis after a bold name (or ''), and the rest:
// `**Name:** rest`, `**[[Name]]:** rest`, `**[[Name]]** (Player): rest`.
function bulletSubject(text) {
  const m = text.match(/^\*\*(.+?)\*\*[ \t]*(.*)$/s);
  if (!m) return null;
  let name = m[1];
  let rest = m[2];
  let paren = '';
  if (/:\s*$/.test(name)) {
    name = name.replace(/:\s*$/, '');
  } else {
    const p = rest.match(/^\(([^)]*)\)/);
    if (p) paren = p[1].trim();
    rest = rest.replace(/^(?:\([^)]*\))?[ \t]*:?[ \t]*/, '');
  }
  return { name: linkedNames(name), link: links(name)[0] || null, paren, rest: rest.trim() };
}

const SECTIONS = [
  { re: /^spotlight/i, field: 'spotlight' },
  { re: /^touchpoint/i, field: 'touchpoint' },
  { re: /^pc\s+roster/i, field: 'roster' },
];

// A PC's open thread: the label's own text, or the first bullet under it with "(+N more)" for the rest.
// The label is bare (`**Open threads:**`, bullets as siblings) or a list item (`- **Open threads:**`,
// bullets nested under it); a sibling of the list item ends its list. A dash value reads empty.
function threadOf(body) {
  const lines = cleanText(body).split('\n');
  const l = labels(body).find((x) => low(x.name) === 'open threads');
  if (!l) return '';
  // the value is read off the label line itself: `labels` folds an indented bullet under a
  // list-item label into its value, which would hide the nested list
  const head = lines[l.start];
  const ITEM = /^([ \t]*)(?:[-*+]|\d+[.)])\s+(.*)$/;
  const parts = [((head.match(LABEL) || [])[2] || '').trim()].filter(Boolean);
  for (let i = l.start + 1; parts.length > 0 && i <= l.end && !ITEM.test(lines[i]); i++) parts.push(lines[i].trim());
  const value = parts.join(' ');
  if (value && !/^[—–-]+$/.test(value)) return value;
  if (value) return '';
  const indentOf = (s) => s.match(/^[ \t]*/)[0].replace(/\t/g, '    ').length;
  const asItem = /^[ \t]*[-*+]\s/.test(head);
  // the label line's own indent: nested bullets must sit deeper; bare-label siblings set their own
  const floor = asItem ? indentOf(head) : -1;
  const items = [];
  let level = null;
  for (let i = l.start + 1; i < lines.length; i++) {
    if (level === null && lines[i].trim() === '') continue; // blank lines may precede the first bullet
    const m = lines[i].match(ITEM);
    if (!m) break; // a blank line or any other text ends the list
    const ind = indentOf(m[1]);
    if (ind <= floor) break;
    if (level === null) level = ind;
    if (ind === level) items.push(m[2].trim());
    else if (ind < level) break;
  }
  if (items.length === 0) return '';
  return items[0] + (items.length > 1 ? ` (+${items.length - 1} more)` : '');
}

// `system` reads each PC's numbers from its sheet (systems/index.js; D&D's when none is given).
function readPcs(planBody, index, party, system = systemFor(null)) {
  const warnings = [];
  const seen = new Set();
  const warn = (kind, note, text) => {
    const k = JSON.stringify([kind, note, text]);
    if (!seen.has(k)) { seen.add(k); warnings.push({ kind, note, text }); }
  };
  const list = Array.isArray(party) ? party : [];
  if (list.length === 0) warn('no-party', null, 'no party was given: the sheet shows no PCs');

  const all = index.notes();
  const pcs = [];
  for (const given of list) {
    const want = canonicalNfc(String(given || ''));
    const p = all.find((n) => canonicalNfc(n) === want) || null;
    const note = index.read && p ? p : null;
    const fm = note ? index.read(note).fm : null;
    if (!note || String(fm.type || '').toLowerCase() !== 'pc' || isCrew(fm)) {
      if (!note) warn('missing-pc', null, `${given} is in the party but not in the vault`);
      else if (index.read(note).unreadable) warn('unreadable-pc', note, `${given}: frontmatter does not parse, so it cannot be read as a PC: left out of the party`);
      else warn('not-a-pc', note, `${given} is not a PC note in the vault: left out of the party`);
      continue;
    }
    if (pcs.some((x) => x.note === note)) continue;
    const body = index.read(note).body;
    const read = system.readPc({ notePath: note, index, fm, body });
    // a reader's word about the sheet for the GM's build warnings (CoC's spells check failing, final review M2)
    if (typeof read.warning === 'string' && read.warning) warn('pc-reader', note, `${stemOf(note)}: ${read.warning}`);
    // a portrait that cannot be found is the index's warning, never a throw
    const portrait = index.portrait(note);
    pcs.push({
      note,
      // the note's own name (`name:`, else its heading), else its file's name as words (#950, #986)
      name: gmName(fm, body) || stemName(note), // the GM's own name for a PC; the players' screen reads ownName
      player: String(fm.player_name || ''),
      portrait,
      role: '', moment: '', touch: '', arc: '',
      // the Plan's words for this PC, each under its own label (a table's column header, else the section's word), in the
      // Plan's order: the PCs pane stacks them full width (Ant, Session 17)
      parts: [],
      thread: threadOf(body),
      ...read.numbers,
      // a caster's spells as the sheet writes them, for the fight panel's fold (GURPS, Task 10)
      ...(typeof read.spells === 'string' && read.spells ? { spells: read.spells } : {}),
      ...(read.note ? { prepNote: read.note } : {}),
      // GURPS's roster figures for the players' turn order (#897 b): deriveLive's input, never sent as is
      ...(read.roster ? { roster: read.roster } : {}),
    });
  }
  pcs.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));

  const matchPc = (name, link) => {
    // a link that resolves is the answer: a PC, or a note that is no PC of the party (an NPC) and so matches nobody
    const target = link ? index.resolve(link) : null;
    if (target) return pcs.find((p) => p.note === target) || null;
    // a line's underscored file name matches the PC's spaced one (#950)
    const k = low(name).replace(/_/g, ' ').trim();
    if (!k) return null;
    // the file's own words first (what the sheet called a PC before #986), then the note's own name, then a first name
    const one = (hits, what) => {
      if (hits.length > 1) warn('ambiguous-pc', null, `"${name}" is the ${what} of ${hits.length} party PCs (${hits.map((p) => p.name).join(', ')}): the line is left unmatched`);
      return hits.length === 1 ? hits[0] : undefined;
    };
    const byFile = pcs.filter((p) => low(stemName(p.note)) === k);
    if (byFile.length) return one(byFile, 'file name') || null;
    const byName = pcs.filter((p) => low(p.name) === k);
    if (byName.length) return one(byName, 'name') || null;
    const firsts = pcs.filter((p) => [p.name, stemName(p.note)].some((n) => low(firstWord(n)) === k));
    if (firsts.length > 1) {
      warn('ambiguous-pc', null, `"${name}" is the first name of ${firsts.length} party PCs (${firsts.map((p) => p.name).join(', ')}): the line is left unmatched`);
      return null;
    }
    return firsts[0] || null;
  };
  const add = (pc, field, text) => { if (text) pc[field] = pc[field] ? `${pc[field]}\n${text}` : text; };

  const unmatched = [];
  for (const sec of sections(planBody, 2)) {
    const kind = SECTIONS.find((s) => s.re.test(sec.title));
    if (!kind) continue;
    const word = { spotlight: 'Moment', touchpoint: 'Touchpoint' }[kind.field] || 'Arc';
    const apply = (name, link, cells, given, raw, paren = '', head = []) => {
      const pc = matchPc(name, link);
      if (!pc) { unmatched.push({ section: sec.title, text: raw }); return; }
      // a parenthesis that is not the PC's player says something about the line: it is kept
      const rest = paren && low(paren) !== low(pc.player) ? `(${paren}) ${given}`.trim() : given;
      // a spotlight table's second column is the PC's role, shown by the name, unless its head says it is something else
      // (Canticle's "Hook on the table")
      const roleCol = !!cells && kind.field === 'spotlight' && (!head.length || /^\s*role\s*$/i.test(String(head[1] || '').replace(/[*_]/g, '')));
      if (cells) {
        cells.forEach((c, i) => { if (i && c && !(roleCol && i === 1)) pc.parts.push({ label: String(head[i] || '').replace(/[*_]/g, '').trim() || word, text: c }); });
      } else if (rest) pc.parts.push({ label: word, text: rest });
      if (kind.field === 'spotlight') {
        if (cells) {
          // a column headed Touchpoint is the PC's touchpoint, never their moment
          const isTouch = (i) => /^touchpoint/i.test(String(head[i] || '').replace(/[*_]/g, '').trim());
          if (roleCol) add(pc, 'role', cells[1] || '');
          const from = roleCol ? 2 : 1;
          add(pc, 'moment', cells.slice(from).filter((c, i) => !isTouch(from + i)).filter(Boolean).join(' · '));
          add(pc, 'touch', cells.slice(from).filter((c, i) => isTouch(from + i)).filter(Boolean).join(' · '));
        } else add(pc, 'moment', rest);
      } else if (kind.field === 'touchpoint') {
        add(pc, 'touch', cells ? cells.slice(1).join(' · ') : rest);
      } else {
        add(pc, 'arc', cells ? cells.slice(1).join(' · ') : rest);
      }
    };
    for (const { cells, head } of tableRowsWithHead(sec.text)) {
      if (!cells[0]) { if (cells.some(Boolean)) unmatched.push({ section: sec.title, text: cells.join(' | ').trim() }); continue; }
      apply(linkedNames(cells[0]), links(cells[0])[0] || null, cells, '', cells.join(' | '), '', head);
    }
    for (const b of bullets(sec.text)) {
      const s = bulletSubject(b.text);
      if (!s) { unmatched.push({ section: sec.title, text: b.text }); continue; }
      apply(s.name, s.link, null, s.rest, b.text, s.paren);
    }
    // prose lines no row or bullet took are kept, one per line
    for (const line of unclaimed(sec.text, [...tableRanges(sec.text), ...bullets(sec.text)]).split('\n')) {
      if (line.trim()) unmatched.push({ section: sec.title, text: line.trim() });
    }
  }
  return { pcs, unmatched, warnings };
}

module.exports = { readPcs, threadOf, SECTIONS };
