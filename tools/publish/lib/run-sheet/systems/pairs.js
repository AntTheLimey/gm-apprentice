'use strict';
// A block's key/value pairs, for any system's reader. A stat block is written in several shapes; each gives
// (key, value-text) pairs, and the system picks the keys it knows by its own aliases (`keyOf(text)` -> a key or
// null), so nothing here knows a game. Never throws: a block with no pairs gives [].
//   1 `**HP** 13 · **MP** 16`, `ST 11 · DX 11`      2 `**HP:** 13 | **MP:** 12`
//   3 a vertical row `| HP | 13 |`                    4 paired cells `| HP 13 | MP 10 |`
//   5 a header row of keys with the values on the next row `| STR | CON | DEX |`

// Bold, underscores and backticks go; runs of space collapse.
const clean = (s) => String(s == null ? '' : s).replace(/\*\*|__|`/g, '').replace(/\s+/g, ' ').trim();
const cellsOf = (line) => line.trim().replace(/^\||\|$/g, '').split('|').map(clean);
const isSep = (cells) => cells.every((c) => /^:?-{2,}:?$/.test(c) || c === '');
const isRow = (line) => /^\s*\|/.test(line);

function pairs(md, keyOf) {
  const out = [];
  const lines = String(md == null ? '' : md).replace(/\r\n?/g, '\n').split('\n');
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (isRow(line)) {
      const cells = cellsOf(line);
      if (isSep(cells)) continue;
      const keys = cells.map(keyOf);
      if (cells.length >= 3 && keys.filter(Boolean).length >= Math.max(3, Math.ceil(cells.length / 2))) {
        let j = i + 1;
        while (j < lines.length && isRow(lines[j]) && isSep(cellsOf(lines[j]))) j++;
        if (j < lines.length && isRow(lines[j])) {
          const vals = cellsOf(lines[j]);
          if (vals.length === cells.length && !vals.map(keyOf).some(Boolean)) {
            keys.forEach((k, n) => { if (k) out.push([k, vals[n]]); });
            i = j;
            continue;
          }
        }
      }
      const k0 = keyOf(cells[0]);
      if (k0 && cells.length >= 2 && cells[1] !== '') { out.push([k0, cells[1]]); continue; }
      for (const c of cells) {
        const m = /^(.+?)[:\s]\s*(-?[\d.].*)$/.exec(c);
        if (m && keyOf(m[1])) out.push([keyOf(m[1]), m[2].trim()]);
      }
      continue;
    }
    for (const part of line.split(/\s[·|•]\s|\s\|\s?/)) {
      const words = clean(part).replace(/^[-*+]\s+/, '').split(' ');
      // the key is the first one to four words (`HP`, `Basic Speed`), a colon allowed after it
      for (let n = 1; n <= Math.min(4, words.length - 1); n++) {
        const k = keyOf(words.slice(0, n).join(' ').replace(/:$/, ''));
        if (k) { out.push([k, words.slice(n).join(' ').replace(/^:\s*/, '').replace(/^\([^)\d]*\)\s*:?\s*/, '')]); break; }
      }
    }
  }
  return out;
}

// The first value written for a key, or null.
const firstOf = (ps, key) => { const p = ps.find(([k]) => k === key); return p ? p[1] : null; };

// The number a value starts with (`7 / 13 flying` is 7, `+2` is 2), or null when it starts with none.
const leadingNumber = (v) => {
  const m = /^\+?(-?\d+(?:\.\d+)?)/.exec(String(v == null ? '' : v).trim());
  return m ? Number(m[1]) : null;
};

// A pool's value written `6/12` (current over maximum, GURPS's current may be below 0) or `12 (currently 4)`: its
// maximum, and the current it starts at (null when the value states none), both from the one declaration.
const POOL_PAIR = /^\s*\(?\s*(-?\d+)\s*\/\s*(\d+)/;
const poolMax = (v) => { const m = POOL_PAIR.exec(String(v == null ? '' : v)); return m ? Number(m[2]) : leadingNumber(String(v == null ? '' : v).replace(/^\(\s*/, '')); };
const poolNow = (v) => {
  const t = String(v == null ? '' : v);
  const m = POOL_PAIR.exec(t) || /\(\s*currently[ \t]+(-?\d+)\s*\)/i.exec(t);
  return m ? Number(m[1]) : null;
};

// A line holding a run of figures ("STR 70, CON 70, DEX 60", "STR 55 | CON 60 | HP 12", "STR 75 CON 70 DEX 65") is put
// one figure to a line, as the systems' readers take a block; a table row (it starts with |) is left as it is. What a
// bracket holds stays with its figure (`Armour 2 (coat, helmet)`): its commas and stops are not between figures.
// A figure's name may be written in words (`Damage Bonus +1D4`, `Dexterity 60`, #927): the CoC reader's own names.
const FIGURE = String.raw`(?:Damage Bonus|Hit Points|Magic Points|Sanity|Strength|Constitution|Size|Dexterity|Intelligence|Power|Willpower|Appearance|Education|STR|CON|SIZ|DEX|INT|POW|APP|EDU|HP|MP|SAN|Luck|DB|Build|Move|MOV|Armou?r|ST|DX|IQ|HT|Will|Per|FP|Speed|Basic Speed|Dodge|Parry|Block|DR|AC|Init(?:iative)?)`;
// A figure counts when its value is a number (`DEX 60`, `+1D4`) that no lowercase word runs on from (`Move 8 miles` is
// prose, not MOV), or `none` (`Armour none`). The number is taken whole before that check (the lookahead and \1), so
// `Move 85 miles` cannot pass by stopping at the 8.
const FIGURE_AT = new RegExp(String.raw`(?:^|[\s,.;|*])${FIGURE}\b[\s*:]*(?:[+-]?(?=(\d[\dD.+\-]*))\1(?![ \t]+[a-z])|none\b)`, 'g');
function oneFigureALine(line) {
  if (/^\s*\|/.test(line) || (line.match(FIGURE_AT) || []).length < 2) return [line];
  const HELD = { ',': '\u0001', ';': '\u0002', '|': '\u0003', '\u00b7': '\u0004', '.': '\u0005', ' ': '\u0006', '\t': '\u0007' };
  const back = Object.fromEntries(Object.entries(HELD).map(([k, v]) => [v, k]));
  const flat = line.replace(/\*\*/g, '').replace(/^\s*[*\-\u2022]\s+/, '')
    .replace(/\([^()]*\)/g, (m) => m.replace(/[,;|\u00b7. \t]/g, (ch) => HELD[ch]));
  return flat.split(new RegExp(String.raw`\s*[,;|\u00b7]\s*|\.\s+|\s+(?=${FIGURE}\b[\s:]*[+-]?\d)`))
    .map((x) => x.replace(/\.\s*$/, '').replace(/[\u0001-\u0007]/g, (ch) => back[ch]).trim()).filter(Boolean);
}

// The first line of an error's message, for a note that says why a sheet could not be read.
const firstLine = (e) => String((e && e.message) || e).split('\n')[0];

module.exports = { pairs, firstOf, leadingNumber, poolMax, poolNow, clean, firstLine, cellsOf, isSep, isRow, oneFigureALine };
