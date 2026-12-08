'use strict';
// Where a note's fenced code is, asked of markdown-it's block parser, the parser the site renders with (#999). One
// reading for every fence reader in the tool: the strips (processor.js), the run sheet's heading readers and the
// excerpt. The parser settles what a hand-written toggle kept getting wrong: a fence closes only on a bare run of its
// own mark at least as long as the opener's, a backtick opener's info may hold no backtick, four spaces of indent is
// no fence, and a fence in a callout or a list item ends where that block ends.
//
// HTML is read as Obsidian reads it (`html: true`): a ``` line inside a `<!-- -->` comment is part of the comment, not
// a fence, since every comment is gone before the page renders.
//
// `fenceMap(text)` -> { fenced, fences }: `fenced[n]` is true for line n of `text.split('\n')` when it is in a fenced
// code block, its fence lines included; `fences` is each block, { start, end (exclusive), info, markup }, by line.
// Line numbers are `split('\n')`'s whatever the line endings: CRLF reads as LF, a lone CR as a space.

const MarkdownIt = require('markdown-it');

const parser = new MarkdownIt({ html: true });

function fenceMap(text) {
  const src = String(text == null ? '' : text).replace(/\r\n/g, '\n').replace(/\r/g, ' ').replace(/\0/g, '�');
  const count = src.split('\n').length;
  const fenced = new Array(count).fill(false);
  const fences = [];
  const tokens = [];
  parser.block.parse(src, parser, {}, tokens);
  for (const tok of tokens) {
    if (tok.type !== 'fence' || !tok.map) continue;
    const [start, end] = tok.map;
    fences.push({ start, end, info: tok.info.trim(), markup: tok.markup });
    for (let n = start; n < end && n < count; n++) fenced[n] = true;
  }
  return { fenced, fences };
}

// `fenceMap(lines.join('\n')).fenced`, for a reader that holds the lines.
const fencedLines = (lines) => fenceMap(lines.join('\n')).fenced;

module.exports = { fenceMap, fencedLines };
