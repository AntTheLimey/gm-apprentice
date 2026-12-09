'use strict';
// Records cases.json for test/unit/fence-differential.test.js (#999, #974): each note shape with what main's strip
// chain publishes for it, read three ways (playerSafeMarkdown with [!gm] callouts and GM Notes withheld; the strips on
// the note with CRLF line ends; the `lines` command's cut). The test then holds the tool to never publishing a word
// main hid, except the words listed under `allow`, each with its reason.
//
//   node record.js <main's tools/publish/lib/processor.js> shapes/*.json > cases.json
//
// A shapes file is a JSON list of [name, note]. Random shapes are added with a fixed seed. A word the branch shows
// that main hid must fall in one of the reasons below, or the recording stops: a new kind is for a person to judge.
const path = require('path');
const fs = require('fs');

const MAIN = require(path.resolve(process.argv[2]));
const BRANCH = require('../../../lib/processor');
const { fenceMap } = require('../../../lib/fences');

const opts = { excludeCallouts: ['gm'], excludeSections: ['GM Notes'] };
const MODES = {
  safe: (P, md) => P.playerSafeMarkdown(md, opts).text,
  crlf: (P, md) => P.strippedLines(md.replace(/\r?\n/g, '\r\n'), ['gm']).lines.join('\n'),
  cut: (P, md) => P.cutLines(md, opts).cut.map((c) => (c == null ? '' : c)).join('\n'),
};
const words = (t) => t.split(/\s+/).filter(Boolean);

// Seeded shapes from the same pieces the differential fuzz used.
let seed = 999;
const rnd = () => { seed = (seed + 0x6D2B79F5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
let k = 0;
const S = () => `SECRET${++k}`;
const P = () => `PUB${++k}`;
const pieces = [
  () => '```', () => '````', () => '~~~', () => '```js', () => '``` a`b', () => '```dataview', () => '```dataviewjs',
  () => '~~~dataview', () => '````dataview', () => '    ```', () => '  ```', () => '> ```', () => '- ```', () => '`````',
  () => '<!--', () => '-->', () => `<!-- ${S()} -->`, () => `${P()} <!-- ${S()}`, () => `${S()} --> ${P()}`,
  () => '<!-- gm-only -->', () => '<!-- /gm-only -->', () => '<!-- spoiler -->', () => '<!-- /spoiler -->',
  () => 'const literal = `%%`;', () => `// %% ${S()}`, () => `dv.p(\`%%\`) ${S()}`,
  () => '%%', () => `%% ${S()} %%`, () => `${P()} %% ${S()}`, () => '> [!gm]', () => `> ${S()}`, () => `> ${P()}`,
  () => P(), () => P(), () => '', () => '## GM Notes', () => `## ${P()}`, () => `dv.p("\`\`\`") ${S()}`,
];
const random = [];
for (let i = 0; i < 150; i++) {
  const lines = [];
  for (let j = 0, n = 2 + Math.floor(rnd() * 9); j < n; j++) lines.push(pieces[Math.floor(rnd() * pieces.length)]());
  random.push([`random ${i}`, lines.join('\n') + '\n']);
}

// Why a word main hid may show now. Each is the page as the renderer and Obsidian read the note.
function why(md, mode, extra) {
  const lines = md.split('\n');
  const dv = fenceMap(md).fences.filter((f) => /^dataview/.test(f.info));
  if (!extra.some((w) => /SECRET|private/.test(w))) {
    return 'recovered: text main hid only because it misread a fence (a ``` in a dataview string ended the query, or a fence line inside a comment), shown as the page reads it';
  }
  if (dv.some((f) => lines.slice(f.start, f.end).some((l) => /^ {0,3}#{1,6} /.test(l)))) {
    return 'a heading written inside a dataview query is no heading (the query is cut with it), so the section it seemed to open withholds nothing';
  }
  // Below a fence that never closes the strips fail closed (#999): a word main hid there that the branch shows is
  // allowed only when it is no hidden text (handled above as recovered), never a secret.
  const fenced = fenceMap(md).closedFenced;
  const secretLines = lines.map((l, n) => n).filter((n) => /SECRET|private/.test(lines[n]) && extra.some((w) => lines[n].includes(w)));
  if (secretLines.length && secretLines.every((n) => fenced[n])) {
    return 'inside a closed code fence, after a dataview block main misread: code, printed as code';
  }
  if (JUDGED.has(md)) return JUDGED.get(md);
  return null;
}
// Shapes judged by hand: what main hid here it hid by misreading a fence, and the branch reads the note as Obsidian does.
const JUDGED = new Map([
  ['````dataview\n`````\n  ```\n> PUB48934\n%% SECRET48935 %%\n```\n\n    PUB48936\n> ```\n- PUB48937\n',
    'inside a closed code fence after a dataview block main misread: code, printed as code'],
  ['    ```\nPUB134886 <!-- SECRET134887\n   ```\n> SECRET134888\n<!-- SECRET134889 -->\n<!-- spoiler -->\nPUB134890 %% SECRET134891\n`````\nPUB134892 %% SECRET134893\n``` x',
    'the %% before it closes a comment once the fence line inside the HTML comment above is cut with it (main read that line as a fence and leaked the comment)'],
  ['```dataview\n%%\n    ```\n\n  ```\n\n  ```\nPUB81533 %% SECRET81534\n```\n```dataview',
    'inside a closed code fence after a dataview block main misread: code, printed as code'],
  ['> PUB157455\n\t```\n<!--\n## GM Notes\n  ```\n## PUB157456\n<!-- /gm-only -->\n\nSECRET157457 --> PUB157458\n    PUB157459\n',
    'after the HTML comment, which ends at the first --> as Obsidian ends it; main read the 4-space ``` as a fence and a heading inside the comment as a section'],
]);

const out = [];
const shapes = [];
for (const f of process.argv.slice(3)) shapes.push(...JSON.parse(fs.readFileSync(f, 'utf8')));
shapes.push(...random);
let unjudged = 0;
for (const [name, md] of shapes) {
  const main = {};
  const allow = {};
  for (const [mode, run] of Object.entries(MODES)) {
    main[mode] = run(MAIN, md);
    const have = new Set(words(main[mode]));
    const extra = [...new Set(words(run(BRANCH, md)).filter((w) => !have.has(w)))];
    if (extra.length === 0) continue;
    const reason = why(md, mode, extra);
    if (reason === null) { unjudged++; process.stderr.write(`UNJUDGED ${mode} ${name} ${JSON.stringify(md)} ${JSON.stringify(extra)}\n`); }
    allow[mode] = { words: extra, why: reason };
  }
  out.push(Object.keys(allow).length ? { name, md, main, allow } : { name, md, main });
}
if (unjudged) { process.stderr.write(`${unjudged} unjudged\n`); process.exit(1); }
process.stdout.write(`${JSON.stringify(out, null, 1)}\n`);
