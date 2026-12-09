'use strict';
// Where a note's fenced code is, asked of markdown-it's block parser, the parser the site renders with (#999). One
// reading for every fence reader in the tool: the strips (processor.js), the run sheet's heading readers and the
// excerpt. The parser settles what a hand-written toggle kept getting wrong: a fence closes only on a bare run of its
// own mark at least as long as the opener's, a backtick opener's info may hold no backtick, four spaces of indent is
// no fence, and a fence in a callout or a list item ends where that block ends.
//
// Comments are read as Obsidian reads them: a ``` line inside a `<!-- -->` comment (`html: true`) or a `%%` comment
// is part of the comment, not a fence, since every comment is gone before the page renders.
//
// `fenceMap(text)` -> { fenced, closedFenced, fences }: `fenced[n]` is true for line n of `text.split('\n')` when it is
// in a fenced code block, its fence lines included, `closedFenced[n]` when that block closes; `fences` is each block,
// { start, end (exclusive), info, markup, closed }, by line.
// Line numbers are `split('\n')`'s whatever the line endings: CRLF reads as LF, a lone CR as a space.

const MarkdownIt = require('markdown-it');

const parser = new MarkdownIt({ html: true });

function fenceTokens(src) {
  const tokens = [];
  parser.block.parse(src, parser, {}, tokens);
  return tokens.filter((tok) => tok.type === 'fence' && tok.map);
}

// `src` with its %% comments blanked, markers included, line breaks kept: what Obsidian reads first. A %% on a line
// in a fence (`fences`, the first parse) is code, unless a comment is already open: that runs on to its closing %%,
// as the comment strip reads it. A %% in an inline code span is literal, and so is one inside an HTML comment.
function withoutPercentComments(src, fences) {
  const inFence = new Set();
  for (const tok of fences) for (let n = tok.map[0]; n < tok.map[1]; n++) inFence.add(n);
  let open = false;
  let html = false;   // inside an HTML comment, which may run over lines: a %% there opens nothing
  return src.split('\n').map((line, n) => {
    if (!open && !html && inFence.has(n)) return line;
    let out = '';
    for (let i = 0; i < line.length;) {
      if (!open && html) {
        const end = line.indexOf('-->', i);
        const stop = end === -1 ? line.length : end + 3;
        out += line.slice(i, stop);
        if (end !== -1) html = false;
        i = stop;
        continue;
      }
      if (!open && line.startsWith('<!--', i)) { html = true; out += '<!--'; i += 4; continue; }
      if (line[i] === '%' && line[i + 1] === '%') { out += '  '; open = !open; i += 2; continue; }
      if (open) { out += ' '; i++; continue; }
      if (line[i] === '`') {
        let run = 1;
        while (line[i + run] === '`') run++;
        const close = new RegExp('(?<!`)`{' + run + '}(?!`)').exec(line.slice(i + run));
        const stop = close ? i + run + close.index + run : i + run;
        out += line.slice(i, stop);
        i = stop;
        continue;
      }
      out += line[i++];
    }
    return out;
  }).join('\n');
}

// Whether markdown-it closed a fence token on a closing line of its own: the token's content then holds every line
// of its map but the opener and that closer.
function closedByMarker(tok) {
  const [start, end] = tok.map;
  const contentLines = tok.content === '' ? 0 : tok.content.split('\n').length - (tok.content.endsWith('\n') ? 1 : 0);
  return end - start >= 2 && contentLines === end - start - 2;
}

function fenceMap(text) {
  const src = String(text == null ? '' : text).replace(/\r\n/g, '\n').replace(/\r/g, ' ').replace(/\0/g, '�');
  const count = src.split('\n').length;
  const fenced = new Array(count).fill(false);
  const fences = [];
  let tokens = fenceTokens(src);
  // A fence line inside a %% comment is hidden with the comment: it opens and closes nothing (#999).
  if (src.includes('%%')) tokens = fenceTokens(withoutPercentComments(src, tokens));
  const lines = src.split('\n');
  const closedFenced = new Array(count).fill(false);
  for (const tok of tokens) {
    const [start, end] = tok.map;
    // Closed when the parser took a closing line for it: its content is every line but the opener and the closer
    // (a text test took a backtick line indented past a list item's content for a closer, Codex). A fence its callout
    // or list item ends is closed by it: text follows the block. Only one that runs on to the end of the note never
    // closed.
    const closed = closedByMarker(tok) || (tok.level > 0 && lines.slice(end).some((l) => l.trim() !== ''));
    fences.push({ start, end, info: tok.info.trim(), markup: tok.markup, closed });
    for (let n = start; n < end && n < count; n++) {
      fenced[n] = true;
      if (closed) closedFenced[n] = true;
    }
  }
  return { fenced, closedFenced, fences };
}

// `fenceMap(lines.join('\n')).fenced`, for a reader that holds the lines.
const fencedLines = (lines) => fenceMap(lines.join('\n')).fenced;
// The lines of fences that close, for the strips: below a fence that never closes (a half-deleted code block, an
// ordinary typo) every hiding marker is obeyed as if the lines were not code, so the strips fail closed (#999).
const closedFencedLines = (lines) => fenceMap(lines.join('\n')).closedFenced;

module.exports = { fenceMap, fencedLines, closedFencedLines, closedByMarker };
