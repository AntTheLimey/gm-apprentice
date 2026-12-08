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
// `fenceMap(text)` -> { fenced, fences }: `fenced[n]` is true for line n of `text.split('\n')` when it is in a fenced
// code block, its fence lines included; `fences` is each block, { start, end (exclusive), info, markup }, by line.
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
  for (const tok of tokens) {
    const [start, end] = tok.map;
    fences.push({ start, end, info: tok.info.trim(), markup: tok.markup });
    for (let n = start; n < end && n < count; n++) fenced[n] = true;
  }
  return { fenced, fences };
}

// `fenceMap(lines.join('\n')).fenced`, for a reader that holds the lines.
const fencedLines = (lines) => fenceMap(lines.join('\n')).fenced;

module.exports = { fenceMap, fencedLines };
