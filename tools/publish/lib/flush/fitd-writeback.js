'use strict';
// Blades in the Dark scoundrel write-back (#1064 Task 10): what a player tapped on their live sheet, put into the
// PC's note at wrap-up. Players keep their own sheets: a field is written only when its live value differs from what
// the note says now, and only its own line or cell changes; every other byte of the note stays as it was. "What the
// note says now" is what its page says: the build's own reading of the note (`view`, from build's `pcView`: the
// page's sections, with the site's hiding rules, pictures and links), read by the sheet's own parser (parse.js).
// Never written: the load, the items in use, the bandolier, the alchemicals (they last a score), and `## GM Notes`
// under any path. A line the player page does not show (a gm-only block, a hidden callout, a withheld section) is never
// touched. GM material is never overwritten (R17): a text field (Notes, the look, the alias, a detail, a harm cell)
// whose note text holds anything the page hides or changes (a hidden callout, a gm-only block, a picture, a link,
// formatting) is not written; the player's new text is handed back in `held` for the GM to paste. The live record can
// be written by anyone who knows the site: it is cleaned as the page cleans it (cleanBlob) and only words the data
// knows are added as new lines or rows. No KV, no fs, no config.
const { parseNote } = require('../frontmatter');
const { resolveWikiLinks, cutLines } = require('../processor');
const { isTemplateNote } = require('../placeholders');
const { splitWidened, normalizeTitle } = require('../templates/gurps/tables');
const { splitTableRow } = require('../wikilink');
const { outlineNote, plain } = require('./dnd-writeback');
const { readPc, isFitDConsumedTitle, findIn, idByName, loose } = require('../templates/fitd/parse');
const { projectIds, isClockRow } = require('../templates/fitd/clocks');
const { blades } = require('../templates/fitd/data');
const { ATTRIBUTE_COLUMNS } = require('../templates/sheet-parse');
const { cleanBlob, settleProjects } = require('../../js/fitd-live.js');

const lower = (s) => String(s).toLowerCase();
const esc = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// The sections a sheet parser reads from the page's own sections (the build's view): the widened ones put back, as the
// sheet's renderer has them (fitd/pc.js, fitd/crew.js).
const viewSections = (view, matcher) => splitWidened(view.sections, matcher).sections;

// What makes a note's text more than the player's words (R17): something the page hides or embeds, or something it
// shows otherwise than as written (a link, formatting, raw HTML).
const HIDES = /<!--|%%|!\[|\{\{/;
const SHAPES = /\[\[|\]\(|<|[*_`~\\]/;
// The escapes this writer itself writes (cellValue's `\|`, safeLine's line-start escape) with what they escape: the
// player's own words, not GM formatting, so a later edit of them is written.
const OWN_ESCAPE = /^(\s*)\\(#+|>|<|`{3}|~{3}|=+\s*$|-+\s*$|[*_](\s*[*_]){2,}\s*$)/;
const withoutOwnEscapes = (text) => String(text).split('\n').map((l) => l.replace(OWN_ESCAPE, '$1')).join('\n').replace(/\\\|/g, '');

// A value as a short printable word for the flush report: the record is public, so no control character reaches it.
function shown(v) {
  const s = String(v == null ? '' : v).replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]+/g, ' ').trim();
  return s.length > 40 ? s.slice(0, 39) + '…' : s;
}

// One line of text for a `**Label:** value` line or a table cell.
const oneLine = (s) => String(s == null ? '' : s).replace(/\s*[\r\n]+\s*/g, ' ').trim();
const cellValue = (s) => oneLine(s).replace(/\\?\|/g, '\\|');

// A name the player typed, as a cell that reads back as typed: markdown, comment and typographer marks escaped, so the
// row's id is the one the sheet gave it.
const typedCell = (s) => oneLine(s).replace(/[\\`*_[\]<~|]|%(?=%)|(?<=%)%|\{(?=\{)|(?<=<)!|&(?=#?\w+;)|\((?=(?:c|r|tm|p)\))/gi, '\\$&');

// A cell's words as the page shows them: wikilinks as their text, markdown rendered, tags gone.
const cellWords = (raw) => plain(resolveWikiLinks(String(raw == null ? '' : raw), {}, 'x/page.html'));

// --- the editor -----------------------------------------------------------------------------------

// The note's lines, its outline (outlineNote: sections, subsections, tables, by line), and the edits collected
// against the lines as they are; `result()` applies them from the bottom up, so no edit moves another's line.
// `rules`: the strips' rules the page was built with (the view's), so a line is open only when the page shows it.
function noteEditor(markdown, rules) {
  const src = String(markdown);
  const raw = src.split('\n');
  const cr = raw.map((l) => l.endsWith('\r'));
  const lines = raw.map((l) => l.replace(/\r$/, ''));
  const crNew = cr.filter(Boolean).length * 2 > cr.length;
  const { sections, inCode } = outlineNote(lines);
  // A line the player page never shows (a gm-only or spoiler block, a hidden callout, a comment, a withheld section):
  // never read, never edited. The body is cut as the page's is; the front matter is never a field.
  const shown = lines.map(() => false);
  const onPage = lines.map(() => null);   // each line as the page has it (a part cut), or null (cut whole, withheld)
  try {
    const text = lines.join('\n');
    const body = parseNote(text).content;
    if (text.endsWith(body)) {
      const off = text.slice(0, text.length - body.length).split('\n').length - 1;
      const { cut, withheldBy } = cutLines(body, rules || undefined);
      cut.forEach((line, k) => {
        shown[off + k] = line === lines[off + k] && !(withheldBy && withheldBy[k]);
        if (line != null && !(withheldBy && withheldBy[k])) onPage[off + k] = line;
      });
    }
  } catch (err) { /* nothing is open: nothing is written */ }
  const open = (i) => shown[i] === true;
  const ops = [];
  const touched = new Set();
  const e = {
    lines, sections, inCode, open,
    // A table row's cells as the page has them (a gm-only part cut), or null when the page does not show the row.
    pageCells: (i) => {
      const l = onPage[i];
      if (l == null) return null;
      const segs = splitTableRow(l);
      return (/\|\s*$/.test(l) ? segs.slice(1, -1) : segs.slice(1)).map((c) => c.trim());
    },
    section: (title) => sections.find((s) => s.norm === normalizeTitle(title)),
    sub: (sec, key) => (sec ? sec.subs.find((s) => s.key === key) : undefined),
    // A line's text with the edits made to it so far: several cells of one row compose into one line.
    text: (i) => { const o = ops.find((x) => x.i === i && x.kind === 'set'); return o ? o.text : lines[i]; },
    set(i, text) {
      const o = ops.find((x) => x.i === i && x.kind === 'set');
      if (o) o.text = text;
      else if (lines[i] !== text && !touched.has(i)) { touched.add(i); ops.push({ i, kind: 'set', text }); }
    },
    del(i) { if (!touched.has(i)) { touched.add(i); ops.push({ i, kind: 'del' }); } },
    after(i, texts) { ops.push({ i, kind: 'after', texts }); },
    deleted: (i) => ops.some((o) => o.i === i && o.kind === 'del'),
    // R17: the note's text at these lines is the player's words only (all shown, nothing hidden or reshaped).
    plain: (idxs, text) => idxs.every((i) => shown[i] === true) && !HIDES.test(text) && !SHAPES.test(withoutOwnEscapes(text)),
    // A line that holds something the page hides: never removed.
    hiding: (i) => shown[i] !== true || HIDES.test(lines[i]),
    changed: () => ops.length > 0,
    result() {
      const rows = lines.map((t, i) => ({ t, cr: cr[i] }));
      const order = ops.map((o, n) => ({ ...o, n })).sort((a, b) => b.i - a.i || (a.kind === 'after' ? -1 : 1) - (b.kind === 'after' ? -1 : 1) || b.n - a.n);
      for (const o of order) {
        if (o.kind === 'after') rows.splice(o.i + 1, 0, ...o.texts.map((t) => ({ t, cr: crNew })));
        else if (o.kind === 'set') rows[o.i] = { t: o.text, cr: cr[o.i] };
        else rows.splice(o.i, 1);
      }
      return rows.map((r) => r.t + (r.cr ? '\r' : '')).join('\n');
    },
  };
  // A line removed with the blank line after it when it stood as a paragraph of its own, so no gap is left twice.
  e.drop = (i, end) => {
    e.del(i);
    const alone = (i === 0 || lines[i - 1].trim() === '') && i + 1 < end && lines[i + 1].trim() === '';
    if (alone && !touched.has(i + 1)) e.del(i + 1);
  };
  return e;
}

// `**Label:** value` (the colon inside or outside the bold) -> { prefix, value }, or null.
function fieldParts(line, labelRe) {
  const m = String(line).match(new RegExp(`^(\\s*\\*\\*\\s*(?:${labelRe})\\s*(?::\\s*\\*\\*|\\*\\*\\s*:)[ \\t]*)(.*)$`, 'i'));
  return m ? { prefix: m[1], value: m[2] } : null;
}

// A line that starts a markdown block of its own (a heading, list item, quote, table row, fence, raw HTML or rule),
// so it never continues a wrapped field's paragraph.
const BLOCK_START = /^\s{0,3}(#{1,6}(\s|$)|[-*+]\s|\d+[.)]\s|>|\||`{3}|~{3}|<|([-*_])(\s*\3){2,}\s*$)/;

// The first `**Label:**` line in lines [from, to) the page reads: { i, prefix, value, more } (more: the lines that
// continue it, when `wrap`, as the Background's fields wrap), or null.
function fieldLine(e, from, to, labelRe, wrap) {
  for (let i = from; i < to; i++) {
    if (e.inCode.has(i) || !e.open(i)) continue;
    const f = fieldParts(e.lines[i], labelRe);
    if (!f) continue;
    const more = [];
    if (wrap) {
      for (let j = i + 1; j < to && e.lines[j].trim() !== '' && !/^\s*\*\*[^*]+?(?::\s*\*\*|\*\*\s*:)/.test(e.lines[j]) && !BLOCK_START.test(e.lines[j]) && e.open(j) && !e.inCode.has(j); j++) more.push(j);
    }
    return { i, ...f, more };
  }
  return null;
}

// The last line of a field (`**Label:** …`) in lines [from, to), or -1.
function lastFieldLine(e, from, to) {
  let last = -1;
  for (let i = from; i < to; i++) if (!e.inCode.has(i) && e.open(i) && /^\s*\*\*[^*]+?\*\*/.test(e.lines[i])) last = i;
  return last;
}

// A table's first row whose label (the first cell's words) is `label`, among the rows the page reads.
function rowOf(e, tables, label) {
  for (const t of tables) for (const r of t.rows) if (e.open(r.i) && lower(cellWords(r.cells[0])) === lower(label)) return r;
  return null;
}

// Content cell `idx` of a row set to `to`; false when the row stops short of it (a cell is never added).
function setCell(e, row, idx, to) {
  const segs = splitTableRow(e.text(row.i));
  const at = idx + 1;
  if (at >= segs.length - (row.trailing ? 1 : 0)) return false;
  const inner = segs[at].trim();
  if (inner === to) return true;
  segs[at] = to === '' ? ' ' : inner ? segs[at].replace(inner, () => to) : ` ${to} `;
  e.set(row.i, segs.join('|'));
  row.cells[idx] = to;
  return true;
}

// The first whole number of a cell (or a line's value) swapped for `n`, the rest kept (`2 / 9` -> `5 / 9`); `n`
// whole when there is none.
const swapFirst = (raw, n) => (/\d+/.test(raw) ? raw.replace(/\d+/, String(n)) : String(n));
// `a / b` with both numbers swapped, the spacing kept.
const swapPair = (raw, a, b) => {
  const m = String(raw).match(/^(\D*?)(\d+)(\s*\/\s*)(\d+)([\s\S]*)$/);
  return m ? `${m[1]}${a}${m[3]}${b}${m[5]}` : `${a} / ${b}`;
};

// A table of a section (or subsection) whose header is `columns`, the first one.
function tableOf(part, columns) {
  return part ? part.tables.find((t) => columns.every((re, i) => re.test(t.header[i] || ''))) : undefined;
}

// A row added to a table: into its first blank row (the template's), else after its last row.
function addRow(e, table, cells) {
  const blank = table.rows.find((r) => e.open(r.i) && !e.deleted(r.i) && !r.used && !cellWords(r.cells[0]) && !cellWords(r.cells[1] || ''));
  if (blank) {
    blank.used = true;
    cells.forEach((c, i) => setCell(e, blank, i, c));
    return;
  }
  appendRow(e, table, cells);
}
function appendRow(e, table, cells) {
  const at = table.rows.length ? table.rows[table.rows.length - 1].i : table.head + 1;
  e.after(at, ['|' + cells.map((c) => (c ? ` ${c} ` : ' ')).join('|') + '|']);
}

// --- Special Abilities: the owned abilities' lines, a line per circle, and the Veteran picks --------

// `own`: the playbook's (or crew type's) abilities; `sources`: every playbook (or crew type), where a pick comes from.
// `have` / `want`: { abilities, veteran } from the note and from the live record. An ability taken writes
// `**Name:** text`; a Veteran pick `**Name** (Veteran, Source): text`, with the data's text; one removed removes its
// line. A line the data does not know is the GM's and is never removed.
function writeAbilities(e, sec, own, sources, have, want, changes, skipped, retry) {
  const before = skipped.length;
  abilitiesInto(e, sec, own, sources, have, want, changes, skipped);
  if (retry && skipped.length > before) { retry.add('abilities'); retry.add('veteran'); }
}
function abilitiesInto(e, sec, own, sources, have, want, changes, skipped) {
  const vetRe = /^\s*\*\*\s*(.+?)\s*\*\*\s*\(\s*Veteran\s*,\s*([^)]+?)\s*\)\s*:(.*)$/i;
  const ownLines = new Map(), vetLines = [];
  // A line whose text is not the data's (the GM rewrote it, as the parser keeps it) is never removed: it is named.
  const custom = new Set();
  const rewritten = (i, body, a) => { const t = plain(body).trim(); if (t && loose(t) !== loose(a.text)) custom.add(i); };
  let last = -1, placeholder = -1;
  if (sec) {
    for (let i = sec.start; i < sec.end; i++) {
      if (e.inCode.has(i) || !e.open(i)) continue;
      const line = e.lines[i];
      if (/^\s*\{[^}]*\}\s*$/.test(line)) { placeholder = i; continue; }
      const v = line.match(vetRe);
      if (v) {
        const from = idByName(sources, plain(v[2]));
        const a = from && sources[from].abilities.find((x) => lower(x.name) === lower(plain(v[1])));
        if (a && a.name !== 'Veteran') { vetLines.push({ i, key: `${from}|${a.name}` }); rewritten(i, v[3], a); }
        last = i;
        continue;
      }
      const f = line.match(/^\s*\*\*\s*(.+?)\s*(?::\s*\*\*|\*\*\s*:)(.*)$/);
      if (!f) continue;
      last = i;
      const a = own && own.find((x) => lower(x.name) === lower(plain(f[1])));
      if (!a) continue;
      rewritten(i, f[2], a);
      if (!ownLines.has(a.name)) ownLines.set(a.name, []);
      ownLines.get(a.name).push(i);
    }
  }
  const adds = [];
  const removes = [];
  const said = [];
  if (want.abilities) {
    for (const a of own || []) {
      const lines = (ownLines.get(a.name) || []).slice(0, a.circles);
      const h = Math.min(have.abilities[a.name] || 0, lines.length);
      const w = want.abilities[a.name] || 0;
      if (w > h) { for (let k = h; k < w; k++) adds.push(`**${a.name}:** ${a.text}`); said.push({ text: `+${a.name}${w - h > 1 ? ` ×${w - h}` : ''}` }); }
      if (w < h) {
        // the lines in the data's words go first; a rewritten one stays and is named
        const held = lines.slice(0, h);
        const out = [...held.filter((i) => !custom.has(i)).reverse(), ...held.filter((i) => custom.has(i)).reverse()].slice(0, h - w);
        const gone = out.filter((i) => !custom.has(i));
        removes.push(...gone);
        if (gone.length) said.push({ text: `−${a.name}${gone.length > 1 ? ` ×${gone.length}` : ''}` });
        if (gone.length < out.length) skipped.push(`${shown(a.name)} (its line holds the GM's own words: remove it by hand)`);
      }
    }
  }
  if (want.veteran) {
    const circles = (want.abilities || have.abilities).Veteran || 0;
    const live = want.veteran.slice(0, circles).filter(Boolean);
    const left = live.map((p) => `${p.from}|${p.name}`);
    for (const l of vetLines) {
      const k = left.indexOf(l.key);
      if (k >= 0) left.splice(k, 1);
      else if (custom.has(l.i)) skipped.push(`${shown(l.key.split('|')[1])} (Veteran) (its line holds the GM's own words: remove it by hand)`);
      else { removes.push(l.i); said.push({ text: `−${shown(l.key.split('|')[1])} (Veteran)` }); }
    }
    for (const key of left) {
      const [from, name] = key.split('|');
      const a = sources[from] && sources[from].abilities.find((x) => x.name === name);
      if (!a || a.name === 'Veteran') { skipped.push(`veteran pick ${shown(name)}`); continue; }
      adds.push(`**${a.name}** (Veteran, ${sources[from].name}): ${a.text}`);
      said.push({ text: `+${a.name} (Veteran, ${sources[from].name})` });
    }
  }
  if (!adds.length && !removes.length) return;
  if (!sec) { skipped.push('special abilities'); return; }
  // A line that holds something the page hides stays (R17).
  if (removes.some((i) => e.hiding(i))) { skipped.push('special abilities (a line to remove holds GM material)'); return; }
  changes.push(...said);
  for (const i of removes) e.drop(i, sec.end);
  if (!adds.length) return;
  const block = adds.flatMap((l, k) => (k ? ['', l] : [l]));
  if (last >= 0) e.after(last, ['', ...block]);
  else if (placeholder >= 0) { e.set(placeholder, block[0]); if (block.length > 1) e.after(placeholder, block.slice(1)); }
  else e.after(sec.start - 1, ['', ...block]);
}

// --- Notes: the player's own words, written only when changed; never inside a gm-only block --------

// A line of the player's text that markdown would read as something else (a heading, a fence, a rule, a quote, raw
// HTML) escaped, so it stays their words and never makes a section.
const safeLine = (l) => (/^\s*(#|>|<|`{3}|~{3}|=+\s*$|-+\s*$|[*_](\s*[*_]){2,}\s*$)/.test(l) ? `\\${l.trimStart()}` : l.replace(/^\s{4,}/, ''));

// The Notes section is the player's words only (R17): each line shown and plain, or blank, or the template's note.
function notesArePlain(e, sec) {
  for (let i = sec.start; i < sec.end; i++) {
    const l = e.lines[i];
    if (l.trim() === '' || isTemplateNote(l)) continue;
    if (!e.plain([i], l) || /^\s*(#|>|\||\d+[.)]\s)/.test(l)) return false;
  }
  return true;
}

function writeNotes(e, sec, have, want, changes, skipped, held) {
  if (want === undefined || want === have) return;
  if (!sec) { skipped.push('notes'); return; }
  if (!notesArePlain(e, sec)) { held.push({ field: 'Notes', text: want }); return; }
  for (let i = sec.start; i < sec.end; i++) e.del(i);
  const text = String(want).split(/\r?\n/).map(safeLine);
  while (text.length && text[text.length - 1].trim() === '') text.pop();
  e.after(sec.start - 1, text.length ? ['', ...text, ''] : ['']);
  changes.push({ text: 'Notes' });
}

// --- the scoundrel --------------------------------------------------------------------------------

const ACTION_COLUMNS = [/^action$/i, /^(rating|dots)$/i];
const HARM_COLUMNS = [/^level$/i, /^slot\s*1$/i, /^slot\s*2$/i];
const ARMOR_COLUMNS = [/^type$/i, /^used$/i];
const FRIEND_COLUMNS = [/^npc$/i, /^relationship$/i];
const PROJECT_COLUMNS = [/^project$/i, /^clock$/i, /^progress$/i];
const VICE_LABEL = 'vice(?:\\s*(?:\\/|&amp;|&)\\s*purveyor)?';
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const choice = (pick, detail) => (pick ? (detail ? `${pick} — ${detail}` : pick) : detail || '');

// The live record cut to the fields named (a retry of what an earlier flush could not place).
function narrowed(record, only) {
  const keep = new Set(only);
  return Object.fromEntries(Object.entries(record).filter(([k]) => keep.has(k)));
}

// applyFitDFlush(markdown, record, { view, only }) -> { markdown, changes, skipped, skippedFields, held }
//   view: the build's reading of this note (pcView.of: { frontmatter, sections, rules }); only: the record's fields
//   to write (a retry). changes: { field, from, to } or { text } per thing written; skipped: what the note had no
//   place for; skippedFields: the record's fields not written, to retry; held: [{ field, text }], a text field changed
//   at the table that was not written because the note's text holds GM material (R17), with the player's new text.
function applyFitDFlush(markdown, record, options = {}) {
  const changes = [], skipped = [], held = [], retry = new Set();
  const done = (e) => ({ markdown: e && e.changed() ? e.result() : markdown, changes, skipped, skippedFields: [...retry], held });
  if (!record || typeof record !== 'object' || !options.view) return done(null);
  const B = blades(), C = B.common;
  const n = readPc(options.view.frontmatter, viewSections(options.view, isFitDConsumedTitle)).model;
  const P = n.playbook ? B.playbooks[n.playbook] : null;
  const L = cleanBlob(Array.isArray(options.only) ? narrowed(record, options.only) : record, B, n.playbook);
  const e = noteEditor(markdown, options.view.rules);
  const has = (k) => Object.prototype.hasOwnProperty.call(L, k);

  const stat = e.section('stat sheet');
  const statSub = (k) => e.sub(stat, k);
  // write() -> true (written), false (no place for it) or { held: text } (GM material in the way, R17).
  const scalarField = (field, from, to, write, key) => {
    const r = write();
    if (r === true) { changes.push({ field, from: shown(from), to: shown(to) }); return; }
    retry.add(key);
    if (r && r.held !== undefined) held.push({ field, text: r.held });
    else skipped.push(lower(field));
  };
  // A text field's line written only when the note's text there is the player's words alone.
  const textLine = (f, value) => {
    if (!e.plain([f.i, ...f.more], [f.value, ...f.more.map((j) => e.lines[j])].join(' '))) return { held: value };
    e.set(f.i, f.prefix + value);
    for (const j of f.more) e.del(j);
    return true;
  };
  const textCell = (row, idx, value, shownValue) => (e.plain([row.i], row.cells[idx] || '') ? setCell(e, row, idx, value) : { held: shownValue });

  // Alias: above the Stat Sheet's subsections. A missing line goes under the Playbook line.
  if (has('alias') && oneLine(L.alias) !== n.alias) {
    const top = stat ? [stat.start, stat.subs.length ? stat.subs[0].head : stat.end] : null;
    const f = top && fieldLine(e, top[0], top[1], 'alias');
    scalarField('Alias', n.alias, oneLine(L.alias), () => {
      if (f) return textLine(f, oneLine(L.alias));
      const pb = top && fieldLine(e, top[0], top[1], 'playbook');
      if (!pb) return false;
      e.after(pb.i, ['', `**Alias:** ${oneLine(L.alias)}`]);
      return true;
    }, 'alias');
  }

  // The Who: heritage, background, vice (each a choice and its detail) and the look, in the Background section.
  const bg = e.section('background');
  const whoField = (field, labelRe, label, value, was, key) => {
    if (value === was) return;
    const f = bg && fieldLine(e, bg.start, bg.end, labelRe, true);
    scalarField(field, was, value, () => {
      if (f) return textLine(f, value);
      if (!bg) return false;
      const last = lastFieldLine(e, bg.start, bg.end);
      e.after(last >= 0 ? last : bg.start - 1, ['', `**${label}:** ${value}`]);
      return true;
    }, key);
  };
  for (const [k, label, labelRe, list] of [['heritage', 'Heritage', 'heritage', C.heritages], ['background', 'Background', 'background', C.backgrounds], ['vice', 'Vice/Purveyor', VICE_LABEL, C.vices]]) {
    if (!has(k) && !has(k + 'Detail')) continue;
    const pick = has(k) ? L[k] : n[k], detail = has(k + 'Detail') ? oneLine(L[k + 'Detail']) : n[k + 'Detail'];
    if (pick === n[k] && detail === n[k + 'Detail']) continue;
    whoField(label, labelRe, label, choice(findIn(list, pick || '') || null, detail), choice(n[k], n[k + 'Detail']), k);
    if (retry.has(k)) retry.add(k + 'Detail');
  }
  if (has('look')) whoField('Look', 'look', 'Look', oneLine(L.look), n.look, 'look');

  // Action ratings: each action's first row in the Action Ratings tables.
  const actions = statSub('action ratings');
  const actionTables = actions ? actions.tables.filter((t) => ACTION_COLUMNS.every((re, i) => re.test(t.header[i] || ''))) : [];
  if (has('dots')) {
    for (const a of Object.values(C.actions).flat()) {
      const k = lower(a);
      if ((L.dots[k] || 0) === (n.dots[k] || 0)) continue;
      const row = rowOf(e, actionTables, a);
      scalarField(a, n.dots[k] || 0, L.dots[k], () => !!row && setCell(e, row, 1, String(L.dots[k])), 'dots');
    }
  }

  // Stress and trauma. Stress over the note's boxes (Survivor, a crew upgrade) raises the count beside it.
  const st = tableOf(statSub('stress & trauma'), ATTRIBUTE_COLUMNS);
  if (has('stress') && L.stress !== n.stress) {
    const row = st && rowOf(e, [st], 'stress');
    scalarField('Stress', n.stress, L.stress, () => {
      if (!row) return false;
      const m = String(row.cells[1]).match(/(\d+)\s*\/\s*(\d+)/);
      return setCell(e, row, 1, m ? swapPair(row.cells[1], L.stress, Math.max(Number(m[2]), L.stress)) : `${L.stress} / ${Math.max(9, L.stress)}`);
    }, 'stress');
  }
  if (has('trauma')) {
    // A trauma the GM wrote that the list does not know stays: the page cannot hold it, so it never left.
    const want = [...L.trauma, ...n.trauma.filter((t) => !C.traumas.includes(t) && !L.trauma.includes(t))];
    if (!same(want, n.trauma)) {
      const rows = st ? st.rows.filter((r) => e.open(r.i) && lower(cellWords(r.cells[0])) === 'trauma') : [];
      const row = rows.find((r) => cellWords(r.cells[1] || '')) || rows[0];
      scalarField('Trauma', n.trauma.join(', ') || '—', want.join(', ') || '—', () => !!row && textCell(row, 1, cellValue(want.join(', ')), want.join(', ')), 'trauma');
    }
  }

  // Harm: each level's row, a cell per slot. Healing: the ticks stored (Vigorous's fixed segment is not one).
  const harmSub = statSub('harm');
  if (has('harm')) {
    const ht = tableOf(harmSub, HARM_COLUMNS);
    for (const l of ['3', '2', '1']) {
      const row = ht && ht.rows.find((r) => e.open(r.i) && (cellWords(r.cells[0]).match(/^([123])\b/) || [])[1] === l);
      L.harm[l].forEach((v, j) => {
        if (oneLine(v) === (n.harm[l][j] || '')) return;
        scalarField(`Harm ${l}`, n.harm[l][j] || '—', oneLine(v) || '—', () => !!row && textCell(row, j + 1, cellValue(v), oneLine(v)), 'harm');
      });
    }
  }
  if (has('healing') && L.healing !== n.healing) {
    const f = harmSub && fieldLine(e, harmSub.start, harmSub.end, 'healing');
    scalarField('Healing', n.healing, L.healing, () => {
      if (f) { e.set(f.i, f.prefix + swapFirst(f.value, L.healing)); return true; }
      if (!harmSub) return false;
      const ht = tableOf(harmSub, HARM_COLUMNS);
      e.after(ht && ht.rows.length ? ht.rows[ht.rows.length - 1].i : harmSub.start - 1, ['', `**Healing:** ${L.healing} / 4`]);
      return true;
    }, 'healing');
  }

  // Armour: Yes or No in each row of Armor Uses.
  if (has('armor')) {
    const at = tableOf(statSub('armor uses'), ARMOR_COLUMNS);
    for (const k of ['armor', 'heavy', 'special']) {
      if (L.armor[k] === n.armor[k]) continue;
      const row = at && rowOf(e, [at], k);
      scalarField(k[0].toUpperCase() + k.slice(1), n.armor[k] ? 'Yes' : 'No', L.armor[k] ? 'Yes' : 'No', () => !!row && setCell(e, row, 1, L.armor[k] ? 'Yes' : 'No'), 'armor');
    }
  }

  // XP: a line per track.
  if (has('xp')) {
    const xs = statSub('xp');
    for (const k of ['playbook', 'insight', 'prowess', 'resolve']) {
      if (L.xp[k] === n.xp[k]) continue;
      const label = `${k[0].toUpperCase()}${k.slice(1)} XP`;
      const f = xs && fieldLine(e, xs.start, xs.end, esc(label));
      scalarField(label, n.xp[k], L.xp[k], () => {
        if (f) { e.set(f.i, f.prefix + swapFirst(f.value, L.xp[k])); return true; }
        if (!xs) return false;
        const last = lastFieldLine(e, xs.start, xs.end);
        e.after(last >= 0 ? last : xs.start - 1, ['', `**${label}:** ${L.xp[k]} / ${k === 'playbook' ? 8 : 6}`]);
        return true;
      }, 'xp');
    }
  }

  // Special abilities and the Veteran picks.
  if (has('abilities') || has('veteran')) {
    writeAbilities(e, e.section('special abilities'), P && P.abilities, B.playbooks, n,
      { abilities: has('abilities') ? L.abilities : null, veteran: has('veteran') ? L.veteran : null }, changes, skipped, retry);
  }

  // Friends and rivals: the mark beside a name. Only a name on the playbook's list is ever added as a row.
  if (has('friends')) {
    const sec = e.section('friends & rivals');
    const ft = sec && tableOf(sec, FRIEND_COLUMNS);
    const keyOf = (label) => (P && findIn(P.friends, label)) || label;
    const keys = new Set([...Object.keys(L.friends), ...Object.keys(n.friends)]);
    for (const k of keys) {
      const listed = !!(P && findIn(P.friends, k));
      const want = Object.prototype.hasOwnProperty.call(L.friends, k) ? L.friends[k] : listed ? null : n.friends[k];
      const was = n.friends[k] || null;
      if ((want || null) === was) continue;
      const row = ft && ft.rows.find((r) => e.open(r.i) && cellWords(r.cells[0]) && keyOf(cellWords(r.cells[0])) === k);
      const word = want ? want[0].toUpperCase() + want.slice(1) : '';
      scalarField(`Friend ${shown(k)}`, was || '—', want || '—', () => {
        if (row) return setCell(e, row, 1, word);
        if (!ft || !listed || !want) return false;
        addRow(e, ft, [cellValue(k), word]);
        return true;
      }, 'friends');
    }
  }

  // Long-term projects: the progress of the row of the same name. A project the player started on the sheet
  // (`added`) and the note lacks gets its row: into the template's unnamed row, else after the last (also when a row filled there would
  // change another project's id, which its place in the list can decide). Any other project
  // the note no longer has is named, never added back; a row the page could not read is left as it is.
  if (has('projects')) {
    const sec = e.section('long-term projects');
    const pt = sec && tableOf(sec, PROJECT_COLUMNS);
    // The rows the sheet reads as clocks, by their ids as the sheet gives them (parse.js).
    const clockRows = pt ? pt.rows.filter((r) => e.open(r.i) && isClockRow(...[0, 1, 2].map((k) => cellWords(r.cells[k] || '').trim()))) : [];
    const rowIds = projectIds(clockRows.map((r) => cellWords(r.cells[0]).trim()));
    const unnamed = pt ? pt.rows.filter((r) => e.open(r.i) && !e.deleted(r.i) && r.cells.length >= 3
      && r.cells.every((c, i) => (i === 1 ? /^\d*$/ : /^$/).test(c))) : [];
    let list = clockRows.map((r, k) => ({ i: r.i, label: cellWords(r.cells[0]).trim(), id: rowIds[k] }));
    // The list with a row at line `i`, or null when that changes an id.
    const withRow = (i, p) => {
      const next = [...list, { i, label: p.label, id: p.id }].sort((a, b) => a.i - b.i);
      return projectIds(next.map((r) => r.label)).every((id, k) => id === next[k].id) ? next : null;
    };
    for (const p of settleProjects(L.projects, n.projects)) {
      if (!p.id) continue;
      const np = n.projects.find((q) => q.id === p.id);
      if (!np && p.added) {
        const label = typedCell(p.label || '');
        if (!pt || !label) { skipped.push(`project "${shown(p.label)}" (no Long-Term Projects table)`); retry.add('projects'); continue; }
        const cells = [label, String(p.size), String(p.filled || 0)];
        const blank = unnamed.findIndex((r) => withRow(r.i, p));
        if (blank >= 0) {
          const [row] = unnamed.splice(blank, 1);
          list = withRow(row.i, p);
          cells.forEach((c, i) => setCell(e, row, i, c));
        } else {
          list.push({ i: Infinity, label: p.label, id: p.id });
          appendRow(e, pt, cells);
        }
        changes.push({ field: `Project ${shown(p.label)}`, from: '—', to: `${p.filled || 0} / ${p.size}` });
        continue;
      }
      if (!np) { skipped.push(`project "${shown(p.label)}" (not in the note)`); continue; }   // never retried: never re-added
      if (np.filled === p.filled) continue;
      const row = clockRows[rowIds.indexOf(p.id)];
      scalarField(`Project ${shown(np.label)}`, np.filled, p.filled, () => !!row && setCell(e, row, 2, String(p.filled)), 'projects');
    }
  }

  // Coin and stash.
  const sc = tableOf(e.section('stash & coin'), ATTRIBUTE_COLUMNS);
  for (const k of ['coin', 'stash']) {
    if (!has(k) || L[k] === n[k]) continue;
    const row = sc && rowOf(e, [sc], k);
    scalarField(k[0].toUpperCase() + k.slice(1), n[k], L[k], () => !!row && setCell(e, row, 1, swapFirst(row.cells[1] || '', L[k])), k);
  }

  // Notes: the player's own words, only when they changed them.
  if (has('notes')) {
    const before = held.length + skipped.length;
    writeNotes(e, e.section('notes'), n.notes, String(L.notes).replace(/\r\n?/g, '\n'), changes, skipped, held);
    if (held.length + skipped.length > before) retry.add('notes');
  }

  return done(e);
}

module.exports = {
  applyFitDFlush,
  // shared with the crew write-back (fitd-crew-writeback.js)
  viewSections, noteEditor, fieldLine, lastFieldLine, rowOf, setCell, swapFirst, tableOf, addRow, cellWords, cellValue,
  oneLine, shown, choice, writeAbilities, writeNotes, VICE_LABEL, SHAPES, HIDES,
};
