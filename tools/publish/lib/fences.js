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
// as the comment strip reads it. A %% in an inline code span is literal.
function withoutPercentComments(src, fences) {
  const inFence = new Set();
  for (const tok of fences) for (let n = tok.map[0]; n < tok.map[1]; n++) inFence.add(n);
  let open = false;
  return src.split('\n').map((line, n) => {
    if (!open && inFence.has(n)) return line;
    let out = '';
    for (let i = 0; i < line.length;) {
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
    // Closed when its last line is a closing fence: the same mark, at least as many, nothing after them. One that runs
    // to the end of the note, or of its callout or list item, never closed.
    const prefix = tok.level === 0 ? ' {0,3}' : '[ \\t>]*';
    const closer = new RegExp(`^${prefix}\\${tok.markup[0]}{${tok.markup.length},}[ \\t]*$`);
    const closed = end - 1 > start && closer.test(lines[end - 1] || '');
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

module.exports = { fenceMap, fencedLines, closedFencedLines };
