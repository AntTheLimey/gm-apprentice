'use strict';

// `lines` command: answer, for text handed in on stdin, what the build would publish.
//
// vault_check (Python) has to know which lines of a note reach the site: its leak
// checks scan only those, and its writers refuse a repair that would publish a line
// that was hidden. It used to keep its own copy of the strip chain and the section
// filter, held "line for line" with processor.js by hand. This command is that
// knowledge asked for instead of copied: every answer comes from the functions the
// build itself calls, so there is nothing to drift.
//
// One JSON request per input line, one JSON answer per output line, in order, until
// stdin closes. A caller with many notes keeps one process open for its whole run.
//
//   {"op":"published","text":…,"excludeSections":[…],"publish":"all|stub|none","include":[…]}
//       -> {"text":…}        the body the site renders (the `publish:` gate, then
//                            playerSafeMarkdown), exclude list only
//   {"op":"sections","text":…,"excludeSections":[…]}
//       -> {"withheldBy":[…]}  per line of `text`: the excluded section that
//                            withholds it, or null
//   {"op":"stub","text":…,"include":[…],"excludeSections":[…]}
//       -> {"kept":[…]}      per line of `text`: whether a `publish: stub` page with
//                            these `publish_include_sections` keeps it. A line in a
//                            gm-only block, a spoiler block or a comment is not kept;
//                            nor, when `excludeSections` is given, one it withholds
//
//   {"op":"name","text":…,"vault":…|null,"rel":…|null,"heading":true|false}
//       -> {"name":…}        the name the run sheet's players' screen gives the note (run-sheet/notes.js ownName):
//                            its `name:` as the site's field rules leave it, else its first `# heading` the player
//                            site publishes (the gm_aliases rewrite, then a stub page's cut, the hidden sections and
//                            the strip chain), never a secret name or a withheld word; "" when none. With
//                            `vault`, that vault's settings and every note's gm_aliases; without, the built-in
//                            settings and the note's own (`rel`, its vault path, names it). vaultlib.first_h1
//                            asks this with `heading: true`, the `name:` aside (#981)
//
//   {"op":"withheld","text":…}
//       -> {"withheld":…,"names":[…]}  for a whole note: whether the build reads it as withheld (its YAML reader, its
//                            flag rule), and the names its title, aliases and gm_aliases give it, as the build reads them
//
//   {"op":"cut","text":…}
//       -> {"cut":[…]}       per line of `text`: the line as the strip chain leaves it
//                            (the build's own: gm-only, spoiler, HTML and %% comments),
//                            or null when the chain removes it; and {"unbalanced":[…]}, each
//                            gm-only or spoiler marker the block strips found unbalanced:
//                            {line (of `text`), marker, close}, a closer with nothing open
//                            or an opener never closed (a tool older than #441 leaves it out).
//   {"op":"cut","text":…,"excludeSections":[…],"type":…,"pcKeepSections":[…]|null,"storyMoments":false,"excludeCallouts":…}
//       -> also {"withheldBy":[…]}  with the page's section rules (`excludeSections` given; `type`, the note's
//                            `type:`; `pcKeepSections` while sheets are off; `excludeCallouts`, the hidden callouts,
//                            true or a list of types): the hidden callouts are cut too, and per line of `text` the
//                            section that withholds it, or null, as the build reads it (#447: a withheld heading
//                            in a hidden block withholds the text after the block). A tool older than that answers
//                            without `withheldBy`.
//                            vault_check's gm-leak reads a note's lines from this answer
//                            (`build_lines`), not from a model of its own
//
//   {"op":"site","vault":…}
//       -> {"publishes":…,"site":…,"siteDir":…}  whether the vault's settings have the site's
//                            block (`player_site:`; `publish:` on the old file), whether the vault
//                            has a site (`player_site.publish`; unset, a folder says yes), and the
//                            site folder `player_site.folder` names (an absolute path; null when the site is off or no
//                            folder is named, which for a site that is on means it is still
//                            to be set up). Read with the build's own YAML parser, so
//                            vault_check does not read that file a second way.
//
//   {"op":"dates","values":[…]}
//       -> {"dates":[{"iso":"1814-08-12"|null,"day":bool}]}  each in-game date as the timeline page reads it
//                            (`parseDate`); `day` is false when no day of the month was named, so the
//                            date is a placed guess. vault_check's timeline --order asks this.
//
//   {"op":"moments","text":…,"excludeCallouts":…}
//       -> {"kinds":[…],"section":null|{"heading","title","hidden","cards":[…],"unknownTags":[…]}}
//                            the five moment kinds (story-moments.js), and for a wrap-up's body the Memorable Moments
//                            section the Story page reads (the first top-level `##` the moments rule names, after the
//                            strip chain and the hidden callouts, `excludeCallouts` as in `cut`). Each card as drawn
//                            (kind, null for none; shape, main, speaker, context), its first and last lines, whether a
//                            tag can go on it (not a heading or a table), and the lines of the tags that name it
//                            ({line, lone}), all counted in `text`; and the tags that name no kind. A moments heading
//                            that only the strip chain hides (gm-only, a comment) is `hidden: true`, with no cards.
//                            moments.py tags wrap-ups from this, so the tagger never reads a card a second way.
//
//   {"op":"fate","text":…}
//       -> {"fate":…|null,"dead":bool}  a note's hidden fate (the last unstruck bold sentence bullet of its GM Notes >
//                            Behind the Scenes, lib/fate.js) and whether it is dead: the fate says so when there is
//                            one, else the note's own frontmatter `status`. npc_stats.is_dead asks this (#788).
//
//   {"op":"frontmatter","text":…}
//       -> {"ok":true,"data":{…}} | {"ok":false,"why":…}  a whole note's frontmatter as the build and the run sheet's
//                            Stage read it (frontmatter.js parseNote: its YAML reader, a duplicate key refused), as
//                            JSON (a date as its ISO text). scene-package reads the note it would write with this
//                            before it writes, and refuses a result the Stage could not read or that lost a value.
//
//   {"op":"command","args":["settings",…]|["explain","--all",…],"cwd":…,"env":{…}}
//       -> {"rc":…,"stdout":…,"stderr":…}  the command run as `gm-publish <args>` runs it, from the
//                            same option reader and the same function, in `cwd` with `env` (both
//                            optional), with what it printed and its exit code. Every file is read
//                            again for each question: nothing is kept between them. Python's settings
//                            reads and its `explain --all` ask this, so a run starts Node once.
//
// A request that cannot be answered gets {"error":…}; the process carries on.
const { StringDecoder } = require('string_decoder');
const os = require('os');
const path = require('path');
const { readSettings, nameIn, fileLabel } = require('./settings');
const { cutLines, findHeadings, playerSafeMarkdown, keepOnlySections, keptSectionFlags, sectionVerdicts, isWithheld, nameList, gmAliasList } = require('./processor');
const { parseNote } = require('./frontmatter');
const { hiddenFate, isDead } = require('./fate');
const { labelsForLinks } = require('./wikilink');
const { KINDS, parseMoments } = require('./story-moments');
const { isMomentsHeading } = require('./heading-key');

// A request is checked, not coerced: a list that is not a list read as "no list"
// would answer "nothing is withheld".
function list(request, key) {
  const value = request[key];
  if (!Array.isArray(value) || value.some((s) => typeof s !== 'string')) {
    throw new Error(`${key} must be a list of strings`);
  }
  return value;
}

// What the vault's settings file says about publishing, from one read through the settings
// package. A file that is not there says nothing publishes; one that cannot be parsed is
// an error (the reader throws it), not a "no".
function site(vault) {
  if (typeof vault !== 'string' || vault === '') throw new Error('vault must be a path');
  const { values, origins, faults, file } = readSettings({ vaultPath: vault, siteConfig: {} });
  if (!file.exists || !file.hasSiteBlock) {
    // A stray `publish` at the top is not a setting at all: the site's settings go under player_site.
    if (faults.some((f) => f.name === 'publish')) {
      throw new Error(`publish in ${fileLabel()} is not a setting; the site's settings go under player_site`);
    }
    return { publishes: false, site: false, siteDir: null };
  }
  // `publish.site` is the switch, decided where the build decides it. Off: there is no
  // site, whatever site_dir says. Unset, in a vault written before the switch, a site_dir
  // says on. An unreadable value is off, as for the other switches.
  const on = values.player_site.publish;
  const raw = values.player_site.folder;
  const origin = origins['player_site.folder'];
  const blank = origin === 'default' || (typeof raw === 'string' && raw.trim() === '');
  if (!on || blank) return { publishes: true, site: on, siteDir: null };
  if (origin === 'fault' || typeof raw !== 'string') throw new Error(`${nameIn('player_site.folder')} in ${fileLabel()} is not a path`);
  return { publishes: true, site: true, siteDir: siteDirPath(vault, raw) };
}

// The folder a `publish.site_dir` value names: `~` is the home folder (`~/` or `~\`), and a relative
// path is taken from the vault. `init` and `update-pin` compare sites through this too.
function siteDirPath(vault, raw) {
  const text = raw.trim();
  const expanded = text === '~' || text.startsWith('~/') || text.startsWith('~\\') ? path.join(os.homedir(), text.slice(1)) : text;
  return path.resolve(vault, expanded);
}

// The Memorable Moments of a wrap-up's body, as the Story page reads them (see the op above).
function topHeadings(text) {
  const { headingAt } = findHeadings(text);
  return [...headingAt]
    .filter(([, h]) => !h.nested && h.level === 2 && h.title !== '')
    .map(([line, h]) => ({ line, end: h.end, title: h.title }))
    .sort((a, b) => a.line - b.line);
}

function moments(text, excludeCallouts) {
  const kept = [];
  const from = [];
  const cut = excludeCallouts ? cutLines(text, { excludeSections: [], excludeCallouts }).cut : cutLines(text).cut;
  cut.forEach((line, i) => { if (line !== null) { kept.push(line); from.push(i); } });
  const tops = topHeadings(kept.join('\n'));
  const at = tops.findIndex((h) => isMomentsHeading(h.title));
  if (at < 0) {
    const raw = topHeadings(text.replace(/\r/g, '')).find((h) => isMomentsHeading(h.title));
    return { kinds: KINDS, section: raw ? { heading: raw.line, title: raw.title, hidden: true, cards: [], unknownTags: [] } : null };
  }
  const head = tops[at];
  const stop = at + 1 < tops.length ? tops[at + 1].line : kept.length;
  const parsed = parseMoments(kept.slice(head.end, stop).join('\n'));
  const line = (i) => (i === undefined ? null : from[head.end + i]);
  return {
    kinds: KINDS,
    section: {
      heading: from[head.line],
      title: head.title,
      hidden: false,
      cards: parsed.cards.map((c) => ({
        kind: c.kind, shape: c.shape, main: c.main, ...(c.quote ? { quote: c.quote } : {}), speaker: c.speaker, context: c.context,
        first: line(c.lines && c.lines.first), last: line(c.lines && c.lines.last),
        taggable: Boolean(c.lines) && !['heading_open', 'table_open'].includes(c.lines.token),
        tags: c.lines ? c.lines.tags.map((t) => ({ line: line(t.line), lone: t.lone })) : [],
      })),
      unknownTags: parsed.unknownTags,
    },
  };
}

function answer(request) {
  if (!request || typeof request !== 'object' || Array.isArray(request)) throw new Error('a request is a JSON object');
  if (request.op === 'site') return site(request.vault);
  if (request.op === 'dates') {
    const { parseDateDetail } = require('./timeline');
    return { dates: list(request, 'values').map((v) => {
      const { date, dayKnown } = parseDateDetail(v);
      return { iso: Number.isNaN(date.getTime()) ? null : date.toISOString().slice(0, 10), day: dayKnown };
    }) };
  }
  if (typeof request.text !== 'string') throw new Error('text must be a string');
  const { text } = request;
  switch (request.op) {
    case 'published': {
      const publish = request.publish === undefined ? 'all' : request.publish;
      if (!['all', 'stub', 'none'].includes(publish)) throw new Error('publish must be all, stub or none');
      const excludeSections = list(request, 'excludeSections');
      const include = publish === 'stub' ? list(request, 'include') : [];
      if (publish === 'none') return { text: '' };
      // The stub reduction runs first, as in the build (see sheet-cli playerSafeBody).
      const body = publish === 'stub' ? keepOnlySections(text, include, { excludeSections }) : text;
      return { text: playerSafeMarkdown(body, { excludeSections }).text };
    }
    case 'moments': {
      const callouts = request.excludeCallouts === undefined || request.excludeCallouts === null ? false : request.excludeCallouts;
      if (typeof callouts !== 'boolean') list(request, 'excludeCallouts');
      return moments(text, callouts);
    }
    case 'fate': {
      let fm;
      try { fm = parseNote(text).data || {}; } catch (e) { fm = {}; }
      return { fate: hiddenFate(text), dead: isDead(text, fm) };
    }
    case 'sections':
      return { withheldBy: sectionVerdicts(text, list(request, 'excludeSections')) };
    case 'stub':
      return { kept: keptSectionFlags(text, list(request, 'include'),
        { excludeSections: request.excludeSections === undefined ? [] : list(request, 'excludeSections') }) };
    case 'frontmatter': {
      let data;
      try { data = parseNote(text).data || {}; } catch (e) { return { ok: false, why: String(e.message).split('\n')[0] }; }
      return { ok: true, data: JSON.parse(JSON.stringify(data)) };
    }
    case 'name': {
      // The name the run sheet's players' screen gives the note (notes.js ownName): with `vault`, read with that
      // vault's publish settings and the gm_aliases its notes declare, as the run sheet reads it; without, the built-in
      // settings and the note's own gm_aliases. Every note of the vault is read again for each question.
      const { ownName, nameView, buildIndex } = require('./run-sheet/notes');
      const vault = request.vault === undefined || request.vault === null ? null : request.vault;
      if (vault !== null && typeof vault !== 'string') throw new Error('vault must be a string');
      let note;
      try { note = parseNote(text.replace(/\r\n?/g, '\n')); } catch (e) { throw new Error(`the frontmatter cannot be read (${String(e.message).split('\n')[0]})`); }
      const fm = note.data || {};
      const rel = request.rel === undefined || request.rel === null ? '' : request.rel;
      if (typeof rel !== 'string') throw new Error('rel must be a string');
      const own = { stem: rel ? path.posix.basename(rel.replace(/\\/g, '/'), path.posix.extname(rel)) : '', fm, path: rel };
      let notes = [own];
      if (vault !== null) {
        const index = buildIndex(vault);
        // the vault's copy of the note is its own (read first, as the run sheet reads it); the text asked about after
        notes = index.notes().map((p) => ({ stem: path.posix.basename(p, '.md'), fm: index.read(p).fm, path: p })).concat(own);
      }
      // `heading: true` asks for the heading's name alone, the note's `name:` aside
      const named = request.heading === true ? { ...fm, name: undefined } : fm;
      return { name: ownName(named, note.content, nameView(vault, notes), rel) };
    }
    case 'withheld': {
      let fm;
      try { fm = parseNote(text).data || {}; } catch (e) { throw new Error(`the frontmatter cannot be read (${String(e.message).split('\n')[0]})`); }
      const title = typeof fm.title === 'string' ? labelsForLinks(fm.title).trim() : '';
      return { withheld: isWithheld(fm), names: [...(title ? [title] : []), ...nameList(fm.aliases), ...gmAliasList(fm)] };
    }
    case 'cut': {
      // The page's section rules, when they are asked about: `excludeSections` says they are.
      if (request.excludeSections === undefined) return cutLines(text);
      const type = request.type;
      if (type !== undefined && type !== null && typeof type !== 'string') throw new Error('type must be a string');
      const callouts = request.excludeCallouts === undefined ? false : request.excludeCallouts;
      if (typeof callouts !== 'boolean') list(request, 'excludeCallouts');
      return cutLines(text, {
        excludeSections: list(request, 'excludeSections'),
        frontmatter: type ? { type } : null,
        pcKeepSections: request.pcKeepSections === undefined || request.pcKeepSections === null ? null : list(request, 'pcKeepSections'),
        storyMoments: request.storyMoments === false ? false : undefined,
        excludeCallouts: callouts,
      });
    }
    default:
      throw new Error(`unknown op: ${JSON.stringify(request.op)}`);
  }
}

function answerLine(line) {
  try {
    return JSON.stringify(answer(JSON.parse(line)));
  } catch (err) {
    return JSON.stringify({ error: err.message });
  }
}

// The commands the `command` op runs: each reads its words as bin/gm-publish.js does, then runs.
// A parse error is { error }; otherwise { run } returns the exit code (or a promise of it).
const COMMANDS = {
  settings(args) {
    const { settingsOptions, runSettings } = require('./settings/cli');
    const parsed = settingsOptions(args.slice(1));
    return parsed.error ? parsed : { run: () => runSettings(parsed.options) };
  },
  explain(args) {
    if (args[1] !== '--all') return null;
    const { explainAllOptions, runExplainAll } = require('./explain-cli');
    const parsed = explainAllOptions(args.slice(2));
    return parsed.error ? parsed : { run: () => runExplainAll(parsed.options) };
  },
};

// Put `env` in place of process.env (the same object, so os.homedir() and children see it);
// returns what to put back.
function swapEnv(env) {
  const before = { ...process.env };
  for (const key of Object.keys(process.env)) if (!Object.prototype.hasOwnProperty.call(env, key)) delete process.env[key];
  for (const [key, value] of Object.entries(env)) process.env[key] = String(value);
  return before;
}

// Runs one command as a fresh `gm-publish <args>` would: in its folder, with its environment, the
// once-per-process notices forgotten, stdout and stderr caught. A throw is what bin's catch prints.
async function runCommand(request) {
  const args = list(request, 'args');
  const pick = Object.prototype.hasOwnProperty.call(COMMANDS, args[0]) ? COMMANDS[args[0]](args) : null;
  if (!pick) throw new Error('command runs settings or explain --all');
  if (pick.error) return { rc: 1, stdout: '', stderr: `Error: ${pick.error}\n` };
  if (request.cwd !== undefined && typeof request.cwd !== 'string') throw new Error('cwd must be a path');
  if (request.env !== undefined && (!request.env || typeof request.env !== 'object' || Array.isArray(request.env))) throw new Error('env must be an object');
  const caught = { stdout: '', stderr: '' };
  const writes = { stdout: process.stdout.write, stderr: process.stderr.write };
  const catcher = (name) => (chunk, encoding, done) => {
    caught[name] += typeof chunk === 'string' ? chunk : Buffer.from(chunk).toString(typeof encoding === 'string' ? encoding : 'utf8');
    const callback = typeof encoding === 'function' ? encoding : done;
    if (typeof callback === 'function') process.nextTick(callback);
    return true;
  };
  const cwd = process.cwd();
  let env = null;
  try {
    if (request.cwd) process.chdir(request.cwd);
    if (request.env) env = swapEnv(request.env);
    process.stdout.write = catcher('stdout');
    process.stderr.write = catcher('stderr');
    let rc;
    try {
      rc = await pick.run();
    } catch (err) {
      console.error(err.message);
      rc = 1;
    }
    return { rc: typeof rc === 'number' ? rc : 0, ...caught };
  } finally {
    process.stdout.write = writes.stdout;
    process.stderr.write = writes.stderr;
    if (env) swapEnv(env);
    process.chdir(cwd);
  }
}

// One answer line for one request line; a `command` is awaited, the rest answer at once.
async function answerLineAsync(line) {
  let request;
  try {
    request = JSON.parse(line);
  } catch (err) {
    return JSON.stringify({ error: err.message });
  }
  if (!request || typeof request !== 'object' || request.op !== 'command') return answerLine(line);
  try {
    return JSON.stringify(await runCommand(request));
  } catch (err) {
    return JSON.stringify({ error: err.message });
  }
}

// Resolves 0 when stdin closes. `deps.input` / `deps.write` are test seams.
// Requests are split on `\n` alone: readline also breaks at U+2028 and U+2029, which
// are legal inside a JSON string, and one split request would put every later answer
// out of step with its question.
function runLines(deps) {
  const d = deps || {};
  const input = d.input || process.stdin;
  const write = d.write || ((s) => process.stdout.write(s));
  return new Promise((resolve) => {
    const decoder = new StringDecoder('utf8');
    let pending = '';
    // Answers go out in the order asked: a `command` that awaits holds back the ones after it.
    let queue = Promise.resolve();
    const take = (line) => {
      const request = line.replace(/\r$/, '');
      if (request.trim() === '') return;
      queue = queue.then(() => answerLineAsync(request)).then((said) => write(`${said}\n`));
    };
    input.on('data', (chunk) => {
      pending += typeof chunk === 'string' ? chunk : decoder.write(chunk);
      let at;
      while ((at = pending.indexOf('\n')) !== -1) {
        take(pending.slice(0, at));
        pending = pending.slice(at + 1);
      }
    });
    input.on('end', () => {
      take(pending + decoder.end());
      queue.then(() => resolve(0));
    });
  });
}

module.exports = { runLines, answer, answerLine, siteDirPath };
