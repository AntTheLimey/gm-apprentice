'use strict';
// Pure string helpers the run sheet reader builds on. Every one takes text that may be CRLF, may
// hold <!-- comments -->, may be empty or odd, and never throws: empty input gives '' or [].
//
// LINE INDEXES. `start` and `end` are line indexes into `cleanText(text)`: CRLF turned to LF, each
// <!-- ... --> comment cut out but its line breaks kept, so a multi-line comment leaves blank lines
// and never shifts the lines after it. `end` is INCLUSIVE. A caller that wants to know what no
// field took passes the same text to `unclaimed`, which cleans it the same way.

const { splitTableRow, wikilinkSpans, parseWikilink } = require('../wikilink');

// One fence rule for every reader here and beats.js's (CommonMark; both reviews of the Session 17 train): a line opens a
// fence with three or more of ` or ~ (a backtick run with a backtick after it is inline code, not a fence) and the fence
// closes on the same character, at least as long, with nothing after it, indented at most three more than its opener
// (CodeRabbit: a deeper run is the block's text; PRENTICE: a list item's indented block still closes on its own closer).
// The open fence is { mark, indent } (null when none); returns it after the line, and whether the line is a fence line.
const indentOf = (s) => { let n = 0; for (const c of s) { if (c === ' ') n += 1; else if (c === '\t') n += 4 - (n % 4); else break; } return n; };
function fenceStep(fence, line) {
  const f = String(line).match(/^(\s*)(`{3,}|~{3,})(.*)$/);
  if (fence !== null) {
    const closes = f && f[2][0] === fence.mark[0] && f[2].length >= fence.mark.length && !f[3].trim() && indentOf(f[1]) <= fence.indent + 3;
    return closes ? { fence: null, at: true } : { fence, at: false };
  }
  if (f && !(f[2][0] === '`' && f[3].includes('`'))) return { fence: { mark: f[2], indent: indentOf(f[1]) }, at: true };
  return { fence: null, at: false };
}

function cleanText(text) {
  const src = String(text == null ? '' : text).replace(/\r\n?/g, '\n').split('\n');
  const out = [];
  let inComment = false;
  let fence = null;
  for (const line of src) {
    if (!inComment) {
      const was = fence;
      const st = fenceStep(fence, line);
      fence = st.fence;
      if (was !== null || st.at) {
        out.push(line);
        continue;
      }
    }
    let res = '';
    let pos = 0;
    for (;;) {
      if (inComment) {
        const c = line.indexOf('-->', pos);
        if (c === -1) break; // the rest of the line is comment
        inComment = false;
        pos = c + 3;
      } else {
        const o = line.indexOf('<!--', pos);
        if (o === -1) { res += line.slice(pos); break; }
        res += line.slice(pos, o);
        inComment = true;
        pos = o + 4;
      }
    }
    out.push(res);
  }
  return out.join('\n');
}

const linesOf = (text) => cleanText(text).split('\n');
// true for each line inside a fenced code block, fence lines included
function fenceMask(lines) {
  let fence = null;
  // CommonMark, as beats.js reads a scene note (both reviews): a fence closes on its own character, at least as long, with
  // nothing after it, so a ```` example holding a ``` line stays one block
  return lines.map((l) => {
    const was = fence;
    const st = fenceStep(fence, l);
    fence = st.fence;
    return was !== null || st.at;
  });
}
const isBlank = (l) => l.trim() === '';
const HEADING = /^#{1,6}\s/;
const LABEL = /^(?:[-*+]\s+)?\*\*([^*\n]+?):\*\*[ \t]*(.*)$/;
const BLOCK_HEAD = /^\*\*([^*\n]+?):?\*\*[ \t]*$/;
const BULLET = /^(?:[-*+]|\d+[.)])\s+/;
const isQuote = (l) => /^\s*>/.test(l);
const isTableRow = (l) => /^\s*\|/.test(l);
const nameKey = (s) => String(s == null ? '' : s).trim().toLowerCase();
// A block head's name: `If the players...`, `If the players…` and `If the players` are one block.
const blockKey = (s) => nameKey(s).replace(/(?:\.{3}|…)$/, '');
// A heading line: group 1 the #s, group 2 the title. A closing run of #s counts only after a space
// (`## C#` is titled `C#`); notes.js reads note headings with the same rule.
const HEADING_LINE = /^(#{1,6})[ \t]+(.*?)(?:[ \t]+#+)?[ \t]*$/;
// A table's separator row cell: dashes, a colon either side allowed (`:-:` is one, as in GFM).
const SEP_CELL = /^:?-+:?$/;
const cellsOf = (l) => {
  const cells = splitTableRow(l.trim());
  if (cells[0].trim() === '') cells.shift();
  if (cells.length && cells[cells.length - 1].trim() === '') cells.pop();
  return cells.map((c) => c.trim());
};
// True for a table row whose every cell is a separator cell. Only the second line of a table is
// read as one (see tableRows); a `| - | - |` row is a row.
const isSeparatorRow = (l) => {
  if (!isTableRow(l)) return false;
  const cells = cellsOf(l);
  return cells.length > 0 && cells.every((c) => SEP_CELL.test(c));
};

// The `level` sections of a body, in order, duplicates kept. `text` is trimmed of blank edges.
// Text before the first heading comes back as { title: '', text } when it is not blank.
function sections(body, level) {
  const n = Number(level);
  const out = [];
  let cur = { title: '', lines: [] };
  let fence = null;
  for (const line of linesOf(body)) {
    const was = fence;
    const st = fenceStep(fence, line);
    fence = st.fence;
    const h = was === null && !st.at && n >= 1 ? line.match(HEADING_LINE) : null;
    if (h && h[1].length === n) {
      out.push(cur);
      cur = { title: h[2].trim(), lines: [] };
    } else {
      cur.lines.push(line);
    }
  }
  out.push(cur);
  return out
    .map((s) => ({ title: s.title, text: s.lines.join('\n').trim() }))
    .filter((s, i) => i > 0 || s.text !== '');
}

// Every `**Name:** value` or `- **Name:** value` line. The value runs from after the label to the
// next label line, bare bold block head (`**Then**`), blank line, bullet, table row, quote or heading; lines that wrap are joined
// with a space.
function labels(text) {
  const lines = linesOf(text);
  const fenced = fenceMask(lines);
  const out = [];
  for (let i = 0; i < lines.length; i++) {
    const m = fenced[i] ? null : lines[i].match(LABEL);
    if (!m) continue;
    const parts = m[2].trim() === '' ? [] : [m[2].trim()];
    let end = i;
    // an empty value makes this line a block head: the lines after it belong to block()
    while (parts.length > 0 && end + 1 < lines.length) {
      const nx = lines[end + 1];
      if (fenced[end + 1] || isBlank(nx) || LABEL.test(nx) || BLOCK_HEAD.test(nx) || BULLET.test(nx) || isTableRow(nx) || isQuote(nx) || HEADING.test(nx)) break;
      parts.push(nx.trim());
      end++;
    }
    out.push({ name: m[1].trim(), value: parts.join(' '), start: i, end });
    i = end;
  }
  return out;
}

// All values for `name` (case-insensitive), in order, joined with a blank line.
function label(text, name) {
  const key = nameKey(name);
  return labels(text).filter((l) => nameKey(l.name) === key && l.value !== '').map((l) => l.value).join('\n\n');
}

// True for a line that ends a block: a label line, a bare bold heading line (a parenthesis after it
// allowed: `**Open to the party** (any order)`), a quote or a heading. A label whose name is a link
// (`- **[[Ash]]:** wants X`) is an entry in the block, not a new label.
// (the parenthesis runs to the line's last `)`, so a place's own parentheses sit inside it: `(at Quay (Upper))`)
const HEAD_PAREN = /^\*\*[^*\n]+?\*\*[ \t]*\(.*\)[ \t]*$/;
function endsBlock(line) {
  const l = String(line == null ? '' : line);
  const lb = l.match(LABEL);
  return Boolean((lb && !lb[1].trim().startsWith('[[')) || BLOCK_HEAD.test(l) || HEAD_PAREN.test(l) || isQuote(l) || HEADING.test(l));
}

// Every block headed by a line that is only `**Name**` or `**Name:**` (case-insensitive), in order:
// the lines after the head up to the next line `endsBlock` stops at. Blank lines inside are kept;
// `value` is trimmed. `start` is the head line, `end` the last non-blank body line, `sub` the body
// lines (`start + 1` to `end`) as written, for a helper whose line indexes are then offset by `start + 1`.
// A bulleted `- **Name:**` straight under a block head is the block's first item unless it names a label
// the scene reads itself (`- **Place:** …`).
const FIELD_NAMES = new Set(['situation', 'place', 'starts it', 'entities', 'handouts', 'who', 'type', 'trigger', 'then', 'npcs', 'where they can go', 'open to the party', 'points to land', 'if the players', 'treasure', 'complications']);
const firstItem = (l) => { const m = /^[-*+]\s/.test(l) && l.match(LABEL); return Boolean(m) && !FIELD_NAMES.has(blockKey(m[1])); };

function blocks(text, name) {
  const key = blockKey(name);
  const lines = linesOf(text);
  const fenced = fenceMask(lines);
  const out = [];
  for (let at = 0; at < lines.length; at++) {
    const h = fenced[at] ? null : lines[at].match(BLOCK_HEAD);
    if (!h || blockKey(h[1]) !== key) continue;
    let end = at;
    // a bulleted `- **Lead:** words` that continues the list (no blank line before it) is an item
    // of the block, unless it names a field the scene reads itself; after a blank line it is the
    // next field. The first item is read whether or not blank lines come between it and the head.
    let first = at + 1;
    while (first < lines.length && isBlank(lines[first])) first++;
    const ends = (l, i) => fenced[i] || endsBlock(l) && !(firstItem(l) && (i <= first || !isBlank(lines[i - 1])) && !BLOCK_HEAD.test(l));
    for (let i = at + 1; i < lines.length && !ends(lines[i], i); i++) if (!isBlank(lines[i])) end = i;
    const sub = lines.slice(at + 1, end + 1).join('\n');
    out.push({ value: sub.trim(), start: at, end, sub });
    at = end;
  }
  return out;
}

// The first of `blocks`. Not found: { value: '', start: -1, end: -1 }.
function block(text, name) {
  const b = blocks(text, name)[0];
  return b ? { value: b.value, start: b.start, end: b.end } : { value: '', start: -1, end: -1 };
}

// The body rows of every table, in order: cells trimmed, an escaped pipe kept as written (`\\|`).
// A table whose second line is a separator row has a header: both are dropped. Any other line,
// a `| - | - |` row among them, is a row.
function tableRows(text) {
  const all = linesOf(text);
  const out = [];
  for (const r of tableRanges(text)) {
    const from = r.start + 1 <= r.end && isSeparatorRow(all[r.start + 1]) ? r.start + 2 : r.start;
    for (let i = from; i <= r.end; i++) out.push(cellsOf(all[i]));
  }
  return out;
}

// tableRows with each row's table header beside it (the header cells, or [] for a table with none): the PCs pane labels
// each cell by its column (Ant, Session 17)
function tableRowsWithHead(text) {
  const all = linesOf(text);
  const out = [];
  for (const r of tableRanges(text)) {
    const headed = r.start + 1 <= r.end && isSeparatorRow(all[r.start + 1]);
    const head = headed ? cellsOf(all[r.start]) : [];
    for (let i = headed ? r.start + 2 : r.start; i <= r.end; i++) out.push({ cells: cellsOf(all[i]), head });
  }
  return out;
}

// Each table's line range (header, separator and rows), fenced code skipped.
function tableRanges(text) {
  const lines = linesOf(text);
  const fenced = fenceMask(lines);
  const out = [];
  for (let i = 0; i < lines.length; i++) {
    if (fenced[i] || !isTableRow(lines[i])) continue;
    let end = i;
    while (end + 1 < lines.length && !fenced[end + 1] && isTableRow(lines[end + 1])) end++;
    out.push({ start: i, end });
    i = end;
  }
  return out;
}

// Top-level list items. Indented (nested) lines and wrapped lines fold into the item with '\n'.
// `box` is true for `- [ ]` / `- [x]`; the box is removed from `text`.
function bullets(text) {
  const lines = linesOf(text);
  const fenced = fenceMask(lines);
  const out = [];
  let cur = null;
  const flush = () => { if (cur) out.push(cur); cur = null; };
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    if (fenced[i]) {
      flush();
    } else if (BULLET.test(l)) {
      flush();
      let t = l.replace(BULLET, '').trimEnd();
      const b = t.match(/^\[([ xX])\][ \t]*(.*)$/);
      if (b) t = b[2];
      cur = { text: t, box: Boolean(b), start: i, end: i };
    } else if (cur && isBlank(l)) {
      // a blank line continues the item only when an indented line follows
      let j = i + 1;
      while (j < lines.length && isBlank(lines[j])) j++;
      if (j < lines.length && !fenced[j] && /^\s+\S/.test(lines[j]) && !isQuote(lines[j])) { i = j - 1; } else flush();
    } else if (cur && !HEADING.test(l) && !isTableRow(l) && !isQuote(l)) {
      cur.text += `\n${l.trimEnd()}`;
      cur.end = i;
    } else {
      flush();
    }
  }
  flush();
  return out;
}

// Wikilink targets in order, duplicates kept; `#heading` and `|alias` dropped; embeds skipped.
function links(text) {
  const ls = linesOf(text);
  const fenced = fenceMask(ls);
  const s = ls.map((l, i) => (fenced[i] ? '' : l)).join('\n');
  const out = [];
  for (const span of wikilinkSpans(s, true)) {
    if (s[span.index] === '!') continue;
    const target = parseWikilink(span.body).target.trim();
    if (target) out.push(target);
  }
  return out;
}

// The quoted lines (`> ...`), marker removed, as one string; separate quotes are joined with a
// blank line. A callout title line (`> [!type] ...`) is dropped.
function readAloud(text) {
  const groups = [];
  let cur = null;
  const all = linesOf(text);
  const fenced = fenceMask(all);
  for (const [i, l] of all.entries()) {
    if (fenced[i] || !isQuote(l)) { cur = null; continue; }
    const t = l.replace(/^\s*>[ \t]?/, '');
    if (!cur) { cur = []; groups.push(cur); }
    if (/^\s*\[![^\]]*\]/.test(t)) continue;
    cur.push(t.trimEnd());
  }
  return groups.map((g) => g.join('\n').trim()).filter(Boolean).join('\n\n');
}

// The line ranges of the quote groups readAloud reads.
function readAloudRanges(text) {
  const out = [];
  let cur = null;
  const all = linesOf(text);
  const fenced = fenceMask(all);
  all.forEach((l, i) => {
    if (fenced[i] || !isQuote(l)) { cur = null; return; }
    if (!cur) { cur = { start: i, end: i }; out.push(cur); } else cur.end = i;
  });
  return out;
}

// The lines no range covers (ranges are inclusive line indexes, see the top), joined with '\n'
// and trimmed of blank lines at both ends.
function unclaimed(text, claimed) {
  const taken = new Set();
  for (const r of Array.isArray(claimed) ? claimed : []) {
    if (!r || !Number.isInteger(r.start) || !Number.isInteger(r.end)) continue;
    for (let i = Math.max(r.start, 0); i <= r.end; i++) taken.add(i);
  }
  return linesOf(text).filter((_, i) => !taken.has(i)).join('\n').replace(/^(?:[ \t]*\n)+/, '').replace(/(?:\n[ \t]*)+$/, '').trim();
}

module.exports = { BULLET, FIELD_NAMES, LABEL, fenceMask, HEADING_LINE, isBlank, nameKey, blockKey, isSeparatorRow, cleanText, sections, labels, label, endsBlock, blocks, block, tableRows, tableRowsWithHead, tableRanges, bullets, links, readAloud, readAloudRanges, unclaimed };
