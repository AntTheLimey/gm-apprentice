'use strict';
// The run sheet's view of a vault: every note by path, how a [[link]] resolves, and the sections a
// note holds. Read-only. Only the vault root not listing throws. The soft answers, each with a
// warning in `warnings`: a note whose frontmatter does not parse, or a file that cannot be read,
// keeps its name, reads as `{}` and is marked unreadable; a sub-folder that cannot be listed is
// left out; pictures that cannot be listed give no portraits.

const fs = require('node:fs');
const path = require('node:path');
const { withPathNamedPages } = require('../map-pages');
const { scanAllNotes, scanAttachments, displayTitleOf, MAP_PAGE } = require('../scanner');
const { parseNote } = require('../frontmatter');
const { nameList, gmAliasList, gmAliasRewriter, noteSecretNames, plainMetaValue, publishedFrontmatter, portraitBasename, strippedLines, unmaskedNameUnread, gmAliasKey } = require('../processor');
const { labelsForLinks } = require('../wikilink');
const { loadPublishConfig } = require('../config');
const { entry } = require('../settings/registry');
const { canonicalNfc, nfcLookupTable } = require('../unicode');
const { readSettings } = require('../settings/read');
const { readerFrom } = require('../vault-reader');
const { HEADING_LINE } = require('./plan-text');
const { fencedLines } = require('../fences');
const { WORKSPACE_FOLDERS } = require('../shared-lists');
const FM = require('./web/fight-math');

// The folders the reader never indexes, matched in any case: housekeeping, and the plugin's workspace
// folders as every tool lists them (the ontology's workspace_folders, `_inbox` among them).
const LEFT_OUT_DIRS = ['_Templates', '_meta', '_archive', 'node_modules', ...WORKSPACE_FOLDERS];
const LEFT_OUT = new Set(LEFT_OUT_DIRS.map((d) => d.toLowerCase()));

const toPosix = (p) => p.split(path.sep).join('/');
const PICTURE_FILE = /\.(jpe?g|png|webp|gif|svg|avif)$/i;
const isLeftOut = (rel) => rel.split('/').slice(0, -1).some((seg) => seg.startsWith('.') || LEFT_OUT.has(seg.toLowerCase()));
const stemOf = (rel) => path.posix.basename(rel, path.posix.extname(rel));
// A name shown for a note with none of its own: its stem with underscores as spaces (`Harmonische_Wachter`).
const stemName = (rel) => stemOf(rel).replace(/_+/g, ' ').replace(/\s+/g, ' ').trim() || stemOf(rel);
// A note's own name: its `name:`, else its first `# heading` (Canticle's NPCs carry no `name:` but head their page
// "# Marcus Hale", and the players' screen put them up as "someone"); '' when it has neither. Each is read as the player
// site has it, so the players' screen never shows a name the site withholds (#969, #975, #981):
// - `name:` through the published field view (`fieldName`): hide.fields, its per-note exceptions by `rel`, the note's
//   own publish_exclude_fields;
// - the heading from the body the site publishes, in the build's order: the gm_aliases rewrite (`view.rewrite`, the
//   build's gmAliasRewriter) first, then site-doctor's readerView (a `publish: stub` page's cut, the hidden sections
//   and callouts, the strip chain); a link in it reads as the site prints it (plainMetaValue: its label, else its
//   page), markup dropped;
// - a secret name (any note's gm_aliases or unmasked_name, `view.secret`) or a withheld word is no name: the site
//   drops the leading heading, so the leak check never reads it there.
// `view.config` is the vault's publish settings (loadPublishConfig's shape; the built-in ones when not given).
// A sheet's own title is no name (#986): the ttrpg-expert sheets start `# GURPS 4e Character Sheet`. Only "character sheet", or
// "sheet" right after a system name (`D&D 5e Sheet`), so `# Pathfinder Jane` stays a name.
const SHEET_TITLE = /character sheet|\b(?:gurps|d&d|dnd|call of cthulhu|coc|pathfinder|pf2e)\s+(?:\d\S*\s+)?sheet\b/i;
function ownName(fm, body, view = {}, rel = '') {
  const field = fieldName(fm, view, rel);
  if (field) return field;
  const text = view.rewrite ? view.rewrite(String(body || '')) : String(body || '');
  // no `#` at all: nothing the site publishes can be a heading (the cuts only take lines away; a comment cut can join
  // a `#` to its text, so the `# ` is looked for in what the cuts leave)
  if (!text.includes('#')) return '';
  const { readerView } = require('../site-doctor');
  const pub = readerView({ markdown: text, frontmatter: fm || {} }, view.config || DEFAULT_VIEW, { rel }).safe.text.split('\n');
  // the first heading outside a code fence (CodeRabbit: a fenced `# Example` is no name), fences as the page reads
  // them (fences.js: `~~~html` inside `~~~md` is code, a 4-space ``` is none)
  const fenced = fencedLines(pub);
  for (const [i, line] of pub.entries()) {
    if (fenced[i]) continue;
    const m = line.match(/^#[ \t]+(.+?)[ \t#]*$/);
    if (!m) continue;
    // a heading that cleans to nothing (`# %% draft %%`), or to a name the players may not see, names nothing: read on.
    // The label is checked before the markup strip too, so `# Count_Varga` reads as two words, not one.
    const label = plainMetaValue(m[1]);
    const name = label.replace(/[*_`]/g, '').replace(/\s+/g, ' ').trim();
    if (SHEET_TITLE.test(name)) continue; // a sheet's own title is no name (#986): read on
    if (mayShow(label, fm, view, rel) && mayShow(name, fm, view, rel)) return name;
  }
  return '';
}

// A note's `name:` as the player site publishes it (publishedFrontmatter, the build's field view, with the per-note
// exceptions for `rel`), '' when the site leaves it out or it is no name the players may see. `view.fieldsRefused`:
// the reader refused player_site.hide.fields, so the GM tried to hide fields and which is not known: ''.
function fieldName(fm, view = {}, rel = '') {
  if (view.fieldsRefused) return '';
  const config = view.config || DEFAULT_VIEW;
  const overrides = (config.overrides && config.overrides.fields) || {};
  const shown = publishedFrontmatter(fm || {}, config.exclude_fields || [], overrides[rel] || {});
  const name = typeof shown.name === 'string' ? shown.name.trim() : '';
  return mayShow(name, fm, view, rel) ? name : '';
}

// The words of every secret name these notes declare (gm_aliases, unmasked_name), as the leak gate reads prose
// (leak-gate/text.js wordsOf): [[words…], …]. Frontmatter only, so it needs no settings.
function secretWords(fms) {
  const { wordsOf } = require('../leak-gate/text');
  const out = [];
  const seen = new Set();
  for (const fm of fms) {
    for (const n of noteSecretNames(fm || {})) {
      const words = wordsOf(labelsForLinks(String(n)).replace(/\[\[|\]\]/g, ' '));
      const key = words.join(' ');
      if (words.length && !seen.has(key)) { seen.add(key); out.push(words); }
    }
  }
  return out;
}

// Whether `words` holds `run` as consecutive whole words.
function holds(words, run) {
  for (let i = 0; i + run.length <= words.length; i++) if (run.every((w, j) => words[i + j] === w)) return true;
  return false;
}

// Whether `name` may name a note on the players' screen: not blank, no link left unprinted, no withheld word (it says
// the name is kept from the players), and no secret name inside it, word for word (`view.secret`, secretWords over every
// note; the note's own when not given; # Count Varga, the Ferryman holds Count Varga, # Vargas holds no Varga). A secret
// that is the note's own name (its file's stem, `title:`, or a public alias: another note's unmasked_name pointing at
// it) is no secret on its own page: that name shows as its file's name on the site anyway.
function mayShow(name, fm, view, rel = '') {
  if (!name || name.includes('[[')) return false;
  const { wordsOf } = require('../leak-gate/text');
  const words = wordsOf(name.replace(/_/g, ' '));
  const own = fm || {};
  const words0 = words.join(' ');
  const wordsKey = (t) => wordsOf(String(t).replace(/_/g, ' ')).join(' ');
  const config = view.config || DEFAULT_VIEW;
  const withheld = config.withheld_words || DEFAULT_VIEW.withheld_words;
  if (Object.values(withheld).some((w) => typeof w === 'string' && wordsKey(w) === words0)) return false;
  const ownSecret = new Set(noteSecretNames(own).map(wordsKey));
  const ownNames = new Set([rel ? stemOf(rel) : '', typeof own.title === 'string' ? own.title : '',
    ...nameList(own.aliases).filter((a) => !ownSecret.has(wordsKey(a)))].map(wordsKey).filter(Boolean));
  const secret = view.secret || secretWords([own]);
  return !secret.some((run) => !ownNames.has(run.join(' ')) && holds(words, run));
}

// The built-in settings, for a caller with no vault settings to hand (a note read on its own).
const DEFAULT_VIEW = {
  exclude_sections: entry('player_site.hide.sections').default,
  exclude_callouts: entry('player_site.hide.callouts').default,
  exclude_fields: entry('player_site.hide.fields').default,
  overrides: { fields: {} },
};
Object.defineProperty(DEFAULT_VIEW, 'withheld_words', {
  value: Object.fromEntries(['person', 'place', 'thing'].map((k) => [k, entry(`player_site.withheld_words.${k}`).default])),
  enumerable: false,
});

// The view `ownName` reads a name with: `config`, the vault's publish settings (the built-in ones with no vault);
// `rewrite`, the build's own gm_aliases rewrite (gmAliasRewriter) over `notes` ([{ stem, fm, path }]), each with its
// display title (`title:`) as the build gives it, taking no note as published (as sheet-cli does: which notes publish is
// not known here), so every secret name a note declares is rewritten and none left showing; and `secret`, secretWords
// over those notes. Throws when the vault's settings cannot be read, or when the reader refuses a setting that decides
// what is hidden (a stop in player_site.hide or withheld_words, which loadPublishConfig would quietly read as its
// built-in value); the error's `setting` names a refused one.
function nameView(vaultPath, notes, deps) {
  const config = vaultPath ? loadPublishConfig(vaultPath, {}, () => {}, { quietStops: true, deps }) : DEFAULT_VIEW;
  const refusals = (config.faults || []).filter((f) => f && f.level === 'stop' && typeof f.setting === 'string'
    && /^player_site\.(hide|withheld_words)(\.|$)/.test(f.setting));
  // `settings`: every refused one; `config`: what was read, a refused setting at its built-in value
  if (refusals.length) throw Object.assign(new Error(`${refusals[0].setting} cannot be read`), { setting: refusals[0].setting, settings: refusals.map((f) => f.setting), config });
  const rewriter = gmAliasRewriter(notes.map((n) => ({ title: n.stem, displayTitle: displayTitleOf(n.fm || {}, n.stem), frontmatter: n.fm || {}, sourcePath: n.path })), [], [], config.withheld_words);
  return { config, rewrite: rewriter ? rewriter.markdown : null, secret: secretWords(notes.map((n) => n.fm)) };
}

// A note's own name as the GM reads it: its `name:`, else its first `# heading` outside a code fence as the strip chain
// leaves the body (gm-only, spoiler, comments: #969, #975), markup dropped; '' when none. The GM page, the cast, the
// drawer and link words go by this; only the players' screen reads `ownName`.
function gmName(fm, body) {
  if (fm && typeof fm.name === 'string' && fm.name.trim()) return fm.name.trim();
  const pub = strippedLines(String(body || '').replace(/\r/g, ''), false).lines;
  const fenced = fencedLines(pub);
  for (const [i, line] of pub.entries()) {
    if (fenced[i]) continue;
    const m = line.match(/^#[ \t]+(.+?)[ \t#]*$/);
    if (!m) continue;
    const name = m[1].replace(/\[\[([^\]|]+)\|([^\]]+)\]\]/g, '$2').replace(/\[\[([^\]]+)\]\]/g, '$1').replace(/[*_`]/g, '').replace(/\s+/g, ' ').trim();
    if (name && !SHEET_TITLE.test(name)) return name;
  }
  return '';
}

// The name a person or place goes up by (cold drive D1): its own (`own`, below), else its file's name as words, as the player
// site titles a page with no name (Canticle's and Dead End's PC notes carry neither `name:` nor a heading, and the players'
// screen put Freddy and Six up as "someone"). `named` says the players may see it: only a disguise keeps a file's name
// back (a note with a secret name, `gm_aliases` or `unmasked_name`, or a true face: its file may be named for who he
// really is; or a title the strip chain hid), so it stays unnamed and goes up by the withheld word. A withheld note is the caller's to hold back.
// A title the strip chain hid (final review, Critical 1: `Secret_Regent.md` headed `# Secret Regent` in a gm-only block)
// is the note's real name, and its file may carry the same words. The rule (round 3, made structural): any H1-like text
// anywhere in the raw note, inside or outside comments, fences, `%%` or gm-only blocks, at a line start or after
// whitespace, `>`, `-->` or `%%`, keeps the file's name back. A `## Section` never counts, and a hidden marker with no H1 in it
// does not either (Freddy's gm-only notes, Six's comment). Only ever a refusal.
const RAW_H1 = /(^|[^#\w])#(?!#)[ \t]+(\S[^\n]*)/g;
// A sheet heading is exempt only while the players can see it: one the strip chain removed (inside gm-only) still keeps the
// file's name back, so the raw note may not hold more sheet headings than the stripped one.
const h1s = (text) => [...String(text).matchAll(RAW_H1)].map((m) => m[2]);
function rawHasTitle(body) {
  const raw = h1s(body || '');
  if (raw.some((t) => !SHEET_TITLE.test(t))) return true;
  const shown = h1s(strippedLines(String(body || '').replace(/\r/g, ''), false).lines.join('\n'));
  return raw.length > shown.filter((t) => SHEET_TITLE.test(t)).length;
}
// A heading that drops a rank or title the file's name carries (`Captain Marcus Hale.md` headed `# Marcus Hale`) is the
// same person: the full name, the file's, is the one shown. Only leading title words (fight-math's list, the one rule
// FM.shortName skips) may differ, so a file named for a secret is never let through; a `name:` is the note's own word.
function fullerName(own, rel, fm) {
  if (fm && typeof fm.name === 'string' && fm.name.trim()) return own;
  const words = (s) => String(s).split(/\s+/).filter(Boolean);
  const o = words(own);
  const f = words(stemName(rel));
  const extra = f.length - o.length;
  if (extra < 1) return own;
  const same = o.every((w, i) => w.toLowerCase() === f[extra + i].toLowerCase());
  if (!same || !f.slice(0, extra).every((w) => FM.isTitleWord(w))) return own;
  // a full name the note marks private (`gm_aliases`, `unmasked_name`) is the name behind the disguise: the public heading stays
  // (compared as the publisher compares them, gmAliasKey: `Captain_Marcus_Hale` is `Captain Marcus Hale`)
  const full = gmAliasKey(f.join(' '));
  return noteSecretNames(fm || {}).some((n) => gmAliasKey(n) === full) ? own : f.join(' ');
}
// `own` is the note's own name as the screen reads it: the GM's (`gmName`) when not given; the players' screen passes
// the player site's reading (`ownName`, #981), so a heading the site withholds is no name there and, being an H1 in the
// raw note, keeps the file's name back too.
function shownName(fm, body, rel, own = gmName(fm, body)) {
  if (own) return { name: fullerName(own, rel, fm), named: true };
  const f = fm || {};
  const disguised = noteSecretNames(f).length > 0 || unmaskedNameUnread(f) !== null || nameList(f.unmasked_portrait).length > 0
    || rawHasTitle(body);
  return { name: stemName(rel), named: !disguised };
}

function wikiTarget(value) {
  const m = /\[\[([^\]|#]+)/.exec(String(value || ''));
  if (m) return m[1].trim();
  return String(value || '').split(/[|#]/)[0].trim();
}

// The heading lines of a body: [{ level, title, start, end }] (start: line of the heading), fenced code skipped as
// the page reads it (fences.js).
function headings(lines) {
  const out = [];
  const fenced = fencedLines(lines);
  lines.forEach((line, i) => {
    if (fenced[i]) return;
    const m = HEADING_LINE.exec(line);
    if (m) out.push({ level: m[1].length, title: m[2].trim(), at: i });
  });
  return out;
}

// The text under the first heading of `level` titled `title`, to the next heading of that level or higher.
function sectionOf(body, title, level, from = 0, to = Infinity) {
  const lines = body.split('\n');
  const heads = headings(lines);
  const want = canonicalNfc(title).trim().toLowerCase();
  const i = heads.findIndex((h) => h.at >= from && h.at < to && h.level === level && canonicalNfc(h.title).toLowerCase() === want);
  if (i < 0) return null;
  const next = heads.slice(i + 1).find((h) => h.level <= level);
  const end = next ? next.at : lines.length;
  return { text: lines.slice(heads[i].at + 1, end).join('\n').trim(), start: heads[i].at, end };
}

// How a link names a note, from the notes as { path, stem, fm }: the table every reader of the index looks a link up in.
// Resolve order as buildLinkMap: file name stem (non-superseded first, a superseded one redirecting to its
// superseded_by), vault path, aliases, then gm_aliases. `warn(kind, note, text)` hears of a name several notes share.
// Returns `lookup` (key -> path), `byFileLookup` (key -> true for a file's own name or path, false for an alias) and
// `ambiguous` (the keys that name several notes); `resolve(target)` looks a link's target up, null for none. The leak
// check's Keeper pictures resolve a map's `player_version` with it (keeper-pictures.js), so both agree on a map's twin.
function noteResolver(pages, warn = () => {}) {
  const table = Object.create(null);
  const stems = new Map();
  for (const p of pages) {
    const k = canonicalNfc(p.stem);
    if (!stems.has(k)) stems.set(k, []);
    stems.get(k).push(p);
  }
  const ambiguous = new Set();
  const superseded = (p) => String(p.fm.canon_status || '').toUpperCase() === 'SUPERSEDED';
  for (const [k, group] of stems) {
    const live = group.filter((p) => !superseded(p));
    if (live.length > 1) {
      warn('ambiguous-name', null, `${group[0].stem} names ${live.length} notes (${live.map((p) => p.path).join(', ')}); link them by path`);
      ambiguous.add(k);
      continue;
    }
    if (live.length === 1) table[k] = live[0].path;
  }
  for (const [k, group] of stems) {
    if (k in table || ambiguous.has(k) || !group.some(superseded)) continue;
    const p = group.find(superseded);
    const target = p.fm.superseded_by ? canonicalNfc(wikiTarget(p.fm.superseded_by)) : null;
    table[k] = (target && table[target]) || p.path;
  }
  for (const p of pages) {
    const k = canonicalNfc(p.path.replace(/\.md$/i, ''));
    if (!(k in table)) table[k] = p.path;
  }
  // Which keys a file's own name or path gives (true) and which an alias (false), keyed as `table` is, so the lookup
  // below picks the same winning key for both: a link by a file's name shows the note's name (#971).
  const fileKeys = Object.fromEntries(Object.keys(table).map((k) => [k, true]));
  for (const p of pages) {
    for (const a of [...nameList(p.fm.aliases), ...gmAliasList(p.fm)]) {
      const k = canonicalNfc(a);
      if (!(k in table) && !ambiguous.has(k)) { table[k] = p.path; fileKeys[k] = false; }
    }
  }
  // Letter case aside, as a link is followed everywhere on the site (scanner.js buildLinkMap; #790).
  const lookup = nfcLookupTable(table, { foldCase: true });
  const byFileLookup = nfcLookupTable(fileKeys, { foldCase: true });
  const resolve = (target) => {
    if (target === null || target === undefined) return null;
    const key = canonicalNfc(wikiTarget(target)).replace(/\.md$/i, '');
    const hit = key ? lookup[key] : undefined;
    return typeof hit === 'string' ? hit : null;
  };
  // The keys, case folded, that name several notes: an ambiguous stem, or keys differing only by case that name
  // different notes (the folded lookup above answers neither).
  let foldedAmbiguousSet = null;
  const foldedAmbiguous = () => {
    if (foldedAmbiguousSet) return foldedAmbiguousSet;
    foldedAmbiguousSet = new Set([...ambiguous].map((k) => k.toLowerCase()));
    const seen = new Map();
    for (const k of Object.keys(table)) {
      const f = k.toLowerCase();
      if (seen.has(f) && seen.get(f) !== table[k]) foldedAmbiguousSet.add(f);
      else if (!seen.has(f)) seen.set(f, table[k]);
    }
    return foldedAmbiguousSet;
  };
  return { lookup, byFileLookup, ambiguous, foldedAmbiguous, resolve };
}

function buildIndex(vaultPath, { deps } = {}) {
  const rd = readerFrom(deps);
  const warnings = [];
  const seen = new Set();
  const warn = (kind, note, text) => {
    const key = JSON.stringify([kind, note, text]);
    if (seen.has(key)) return;
    seen.add(key);
    warnings.push({ kind, note, text });
  };

  const pages = [];
  // Every note the publisher scans that declares a secret name, the run sheet's left-out folders included (an archived
  // note's gm_aliases is still rewritten on the site), for the names view: [{ stem, fm, path }].
  const leftOutNotes = [];
  const declared = () => pages.map((p) => ({ stem: p.stem, fm: p.fm, path: p.path })).concat(leftOutNotes);
  // Notes in a folder the reader leaves out, by stem and by path without `.md`: a link to one says so.
  const excluded = new Set();
  const markExcluded = (rel) => {
    excluded.add(canonicalNfc(stemOf(rel)));
    excluded.add(canonicalNfc(rel.replace(/\.md$/i, '')));
  };
  // The scan reads every note once; a file it cannot read is answered empty there, so the walk goes on,
  // and is read (and fails) again below, where it is marked unreadable. A folder that cannot be listed still throws.
  const scanDeps = {
    ...(deps || {}),
    readFile: (p) => { try { return rd.readFile(p); } catch { return ''; } },
    // A sub-folder that cannot be listed is warned about and left out; the vault root still throws.
    readdir: (dir) => {
      try { return rd.readdir(dir); } catch (err) {
        const rel = toPosix(path.relative(vaultPath, dir));
        if (!rel) throw err;
        warn('unreadable-folder', rel, `could not be listed: ${String(err.message).split('\n')[0]}`);
        return [];
      }
    },
  };
  for (const page of scanAllNotes(vaultPath, scanDeps)) {
    const rel = toPosix(path.relative(vaultPath, page.sourcePath));
    if (isLeftOut(rel)) {
      markExcluded(rel);
      leftOutNotes.push({ stem: stemOf(rel), fm: page.frontmatter || {}, path: rel });
      continue;
    }
    let text = null;
    let fm = {};
    let body = '';
    let unreadable = false;
    // A file that cannot be read keeps its name, like one whose frontmatter does not parse.
    try { text = rd.readFile(page.sourcePath).replace(/\r\n?/g, '\n'); } catch (err) {
      unreadable = true;
      warn('unreadable-note', rel, `could not be read: ${String(err.message).split('\n')[0]}`);
    }
    if (text !== null) try {
      const parsed = parseNote(text);
      fm = parsed.data || {};
      body = parsed.content;
    } catch (err) {
      unreadable = true;
      body = text;
      warn('unreadable-frontmatter', rel, `frontmatter does not parse: ${String(err.message).split('\n')[0]}`);
    }
    pages.push({ path: rel, stem: stemOf(rel), fm, body, unreadable });
  }
  pages.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  const byPath = new Map(pages.map((p) => [p.path, p]));

  const { byFileLookup, ambiguous, foldedAmbiguous, resolve: resolveTarget } = noteResolver(pages, warn);

  // Notes in dot folders (`.trash`): the scan never walks them, so they are listed only when a link
  // fails to resolve, once. `.git` and node_modules hold no notes of the GM's.
  let dotWalked = false;
  const walkDotFolders = () => {
    if (dotWalked) return;
    dotWalked = true;
    const walk = (dir, inDot) => {
      // Listed only to name excluded notes: a folder that cannot be listed here names none. The
      // scan already warned about any folder it needed and could not list.
      let entries;
      try { entries = rd.readdir(dir); } catch { return; }
      for (const e of entries) {
        const full = path.join(dir, e.name);
        const dot = inDot || e.name.startsWith('.');
        if (e.isDirectory()) {
          // a dot folder can sit at any depth, so every folder is listed (names only)
          if (e.name !== '.git' && e.name !== 'node_modules') walk(full, dot);
        } else if (dot && e.isFile() && e.name.toLowerCase().endsWith('.md')) {
          markExcluded(toPosix(path.relative(vaultPath, full)));
        }
      }
    };
    walk(vaultPath, false);
  };

  // Pictures: found lazily, once. A picture folder that cannot be listed gives no portraits and a warning.
  let attachments = null;
  const attached = () => {
    if (attachments) return attachments;
    try {
      const settings = readSettings({ vaultPath, deps });
      // Settings values are nested by group: `vault.attachments` is values.vault.attachments.
      const values = settings.values || {};
      const dir = values.vault && values.vault.attachments;
      // The GM sees every portrait: the players' hide list does not apply, only the workspace
      // folders the index itself leaves out.
      attachments = scanAttachments({ vaultPath, attachmentsDir: dir, excludeDirs: LEFT_OUT_DIRS }, deps);
    } catch (err) {
      attachments = {};
      warn('unreadable-attachments', null, `the vault's pictures could not be listed (${String(err.message).split('\n')[0]}): the sheet shows no portraits`);
    }
    return attachments;
  };
  // Interactive map pages (`.html`, scanner MAP_PAGE) in the pictures folder, by name, as the site build finds them:
  // found lazily, once; none when the folder cannot be listed.
  let mapPages = null;
  const mapPaged = () => {
    if (mapPages) return mapPages;
    try {
      const values = readSettings({ vaultPath, deps }).values || {};
      mapPages = scanAttachments({ vaultPath, attachmentsDir: values.vault && values.vault.attachments, excludeDirs: LEFT_OUT_DIRS }, deps, MAP_PAGE);
      // A page a map note names by a vault path (a folder in its portrait or embed) is that file, _meta and all.
      const maps = [...byPath.values()].filter((pg) => !pg.unreadable).map((pg) => ({ frontmatter: pg.fm, markdown: pg.body }));
      mapPages = withPathNamedPages(mapPages, vaultPath, maps);
    } catch (err) { mapPages = {}; }
    return mapPages;
  };
  // The vault's publish settings and the site's gm_aliases rewrite over every note (`nameView`), for the names the
  // players' screen shows: read once, null when the settings cannot be read.
  // `fallback` is what a note is read with when they cannot: the secret names (frontmatter, no settings needed), and
  // with player_site.hide.fields refused, no `name:` either.
  let viewRead = false;
  let view = null;
  let fallback = null;
  const publishView = () => {
    if (viewRead) return view;
    viewRead = true;
    try {
      view = nameView(vaultPath, declared(), deps);
    } catch (err) {
      // Only the settings that could not be trusted are given up: a valid hide.fields still hides `name:` when hide.sections
      // is the one refused; with the fields themselves in doubt `name:` is suppressed, never read by the defaults.
      const refused = err.settings || [err.setting];
      fallback = { secret: secretWords(declared().map((n) => n.fm)), config: err.config,
        fieldsRefused: refused.some((st) => /^player_site\.hide\.(fields|field_exceptions)$/.test(String(st || ''))) };
      warn('unreadable-settings', null, `the publish settings could not be read (${String(err.message).split('\n')[0]}): no note is named by its heading`);
    }
    return view;
  };
  const keyOf = (target) => canonicalNfc(wikiTarget(target)).replace(/\.md$/i, '');

  // A picture's one identity (Codex C2, PRENTICE M1): the file's real path (links followed, each part as the disk
  // spells it, so `_attachments/PLATE.png` on a disk that ignores case is `_attachments/plate.png`), vault-relative,
  // when it is a regular picture file inside the vault and not in a folder the reader skips; else null. The Keeper
  // index, the players' view and the picture route all name a picture by this, so no spelling slips between them.
  let realVault;
  const identities = new Map();
  const identity = (abs) => {
    if (identities.has(abs)) return identities.get(abs);
    let out = null;
    try {
      if (realVault === undefined) realVault = rd.realpath(vaultPath);
      const real = rd.realpath(abs);
      const rel = path.relative(realVault, real);
      if (rel && rel !== '..' && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel) && fs.statSync(real).isFile()) {
        const posix = toPosix(rel);
        if (PICTURE_FILE.test(posix) && !isLeftOut(posix)) out = posix;
      }
    } catch { out = null; }
    identities.set(abs, out);
    return out;
  };
  // Every picture file in the vault (skipped folders included; `identity` refuses those), as [lowercase NFC vault
  // path, absolute path], listed once per index: for partial-path embeds (`picturesFor`).
  let pictureList = null;
  const allPictures = () => {
    if (pictureList) return pictureList;
    pictureList = [];
    const walk = (dir, rel) => {
      let entries;
      try { entries = rd.readdir(dir); } catch { return; }
      for (const e of entries) {
        const full = path.join(dir, e.name);
        const r = rel ? `${rel}/${e.name}` : e.name;
        if (e.isDirectory()) { if (e.name !== '.git' && e.name !== 'node_modules') walk(full, r); }
        else if (PICTURE_FILE.test(e.name)) pictureList.push([canonicalNfc(r).toLowerCase(), full]);
      }
    };
    walk(vaultPath, '');
    return pictureList;
  };
  // A vault path (`./` and `a/../` folded) as an absolute one, or null when it leaves the vault.
  const inVault = (rel) => {
    const n = path.posix.normalize(rel);
    if (!n || n === '.' || n === '..' || n.startsWith('../') || path.posix.isAbsolute(n)) return null;
    return path.join(vaultPath, ...n.split('/'));
  };
  const cleanName = (name) => String(name == null ? '' : name).trim().replace(/\\/g, '/');

  const self = {
    resolve: resolveTarget,
    // True when the target resolves by a file's name or path (a superseded one's redirect too), not by an alias.
    byFile(target) {
      if (self.resolve(target) === null) return false;
      return byFileLookup[keyOf(target)] === true;
    },
    // True when the target names several notes and so resolves to none.
    // Letter case aside, as `resolve` follows a link: `[[quay]]` is as ambiguous as `[[Quay]]`, and so is a name
    // two notes share only once case is folded.
    isAmbiguous(target) {
      if (target === null || target === undefined || self.resolve(target) !== null) return false;
      const key = keyOf(target);
      if (ambiguous.has(key)) return true;
      return foldedAmbiguous().has(key.toLowerCase());
    },
    // Why `target` resolves to no note, as a warning's kind and text: it names several notes, it is a
    // note in a folder the reader skips, or it matches none. Null when it resolves.
    linkProblem(target) {
      const t = String(target == null ? '' : target).trim();
      if (!t || self.resolve(t) !== null) return null;
      if (self.isAmbiguous(t)) return { kind: 'ambiguous-link', text: `[[${t}]] names several notes in the vault: link it by path` };
      walkDotFolders();
      if (excluded.has(keyOf(t))) return { kind: 'excluded-note', text: `[[${t}]] is a note in a folder the reader skips (a dot or workspace folder)` };
      return { kind: 'missing-note', text: `[[${t}]] matches no note in the vault` };
    },
  };

  const need = (p) => {
    const page = byPath.get(p);
    if (!page) throw new Error(`run sheet: no note at ${p}`);
    return page;
  };

  return Object.assign(self, {
    read(p) {
      const page = need(p);
      return { fm: page.fm, body: page.body, unreadable: page.unreadable };
    },
    // `### title` inside the note's `## GM Notes`, or '' when it is not there.
    gmSection(p, title) {
      const body = need(p).body;
      const gm = sectionOf(body, 'GM Notes', 2);
      if (!gm) return '';
      const sub = sectionOf(body, title, 3, gm.start, gm.end);
      return sub ? sub.text : '';
    },
    section(p, title, level = 2) {
      const sec = sectionOf(need(p).body, title, level);
      return sec ? sec.text : '';
    },
    notes() { return pages.map((p) => p.path); },
    // Every note the publisher scans, left-out folders too, as { stem, fm, path }: the names view reads secret declarations
    // from all of them, while the run sheet selects from `notes()`.
    declaredNotes() { return declared(); },
    // The item (or prop) note a loot line is about: the note its leading link names, else the note whose
    // name or alias opens the line, up to a `(`, a `,` or the end. Null when no item note does.
    itemOf(text) {
      const t = String(text == null ? '' : text).replace(/^[\s*_]+/, '');
      const isItem = (p) => {
        if (p === null || !byPath.has(p)) return false;
        const type = String(byPath.get(p).fm.type || '').trim().toLowerCase();
        return type === 'item' || type === 'prop';
      };
      const link = /^\[\[([^\]]+)\]\]/.exec(t);
      const lead = link ? link[1] : t.split(/[(,]/)[0].replace(/[\s*_.:;]+$/, '');
      const hit = lead ? self.resolve(lead) : null;
      return isItem(hit) ? hit : null;
    },
    has(p) { return typeof p === 'string' && byPath.has(p); },
    // The name the GM page shows a note by: its `name:`, else its `title:` (a chapter, a brief), else its first
    // heading as the GM reads it (`gmName`); '' when it has none or is not a note the reader holds. Worked out once.
    nameOf(p) {
      const page = typeof p === 'string' ? byPath.get(p) : null;
      if (!page) return '';
      if (page.shownName === undefined) {
        const title = typeof page.fm.title === 'string' ? page.fm.title.trim() : '';
        const named = typeof page.fm.name === 'string' && page.fm.name.trim();
        const own = named || !title ? self.gmName(p) : title;
        page.shownName = own && !title ? fullerName(own, p, page.fm) : own;
      }
      return page.shownName;
    },
    // Reads the publish settings for the names now, so a warning they give is in `warnings` (read.js reads them early).
    loadNames() { publishView(); },
    // The note's own name as the GM reads it (`gmName`); '' when it has none or is not a note the reader holds.
    gmName(p) {
      const page = typeof p === 'string' ? byPath.get(p) : null;
      if (!page) return '';
      if (page.gmName === undefined) page.gmName = gmName(page.fm, page.body);
      return page.gmName;
    },
    // The note's own name as the players' screen may show it (`ownName`), read with the vault's publish settings and
    // the site's gm_aliases rewrite; '' when it has none or is not a note the reader holds. Settings that cannot be
    // read leave a heading naming no one: which heading the site shows is not known. A `name:` is then read by the
    // built-in field rules and the note's own publish_exclude_fields.
    ownName(p) {
      const page = typeof p === 'string' ? byPath.get(p) : null;
      if (!page) return '';
      if (page.ownName === undefined) {
        const view = publishView();
        page.ownName = view ? ownName(page.fm, page.body, view, page.path) : fieldName(page.fm, fallback, page.path);
      }
      return page.ownName;
    },
    // The note's `name:` as the player site publishes it (`fieldName`), for a caption; '' when it is hidden or none.
    fieldName(p) {
      const page = typeof p === 'string' ? byPath.get(p) : null;
      if (!page) return '';
      const view = publishView();
      return fieldName(page.fm, view || fallback, page.path);
    },
    // The picture a name or vault path names, as its one identity (above), or null. A path with a folder
    // (`Pictures/rook.png`, `./Pictures/rook.png`, `./rook.png` for one at the root, as the Stage lists it) is that file
    // exactly (Codex I1: never a same-named picture in the pictures folder); a bare name (`rook.png`) is resolved as the published site resolves it (one source, no drift):
    // the one in the pictures folder by its name, else one at the vault's root. Never a folder the reader skips.
    picture(name) {
      const raw = cleanName(name);
      const n = raw.replace(/^\/+/, '');
      if (!n || !PICTURE_FILE.test(n) || n.includes('\0')) return null;
      const norm = path.posix.normalize(n);
      // qualified as written (`./plate.png`, `/plate.png`, `Maps/../plate.png`): that file exactly, never by name
      if (!raw.includes('/')) {
        const hit = attached()[norm];
        if (hit) return identity(hit.sourcePath);
      }
      return self.pictureAt(norm);
    },
    // The picture file at exactly this vault path, as its identity, or null: no lookup by name. Find lists each file
    // by this (PRENTICE M4), so a root `plate.png` is listed as itself, never as a same-named attachment.
    pictureAt(rel) {
      const n = cleanName(rel).replace(/^\/+/, '');
      if (!n || !PICTURE_FILE.test(n) || n.includes('\0')) return null;
      const abs = inVault(n);
      return abs ? identity(abs) : null;
    },
    // Every picture an embed in note `from` might mean, as identities: the file by its vault path and by its path
    // from the note's folder (`./plate.png`, `../_attachments/x.png`: a Markdown image is read from its note's folder,
    // and both readings are held, fail closed). A bare name (no folder once `./` is folded) also means the file at
    // the root and the one in the pictures folder by its name, all of them at once (Codex C2, PRENTICE I1): `picture`
    // and the site can each open a different one, so holding only one would serve the other. A name with a folder
    // never falls back to its bare name (Codex minor): a stale `Old Maps/plate.png` holds no unrelated `plate.png`; with no
    // exact file it holds every file whose path ends with it, as Obsidian opens a partial path.
    // The Keeper's hold reads embeds through this, so an embed is held as every file it could open.
    picturesFor(name, from) {
      const n = cleanName(name);
      if (!n || !PICTURE_FILE.test(n) || n.includes('\0')) return [];
      const out = new Set();
      const dir = typeof from === 'string' ? path.posix.dirname(from) : '.';
      const add = (abs) => { const id = abs ? identity(abs) : null; if (id) out.add(id); };
      const vaultRel = n.replace(/^\/+/, '');
      add(inVault(vaultRel));
      if (!n.startsWith('/')) add(inVault(path.posix.join(dir, n)));
      const norm = path.posix.normalize(vaultRel);
      if (!norm.includes('/')) {
        const hit = attached()[norm];
        if (hit) add(hit.sourcePath);
        const named = self.picture(norm);
        if (named) out.add(named);
      } else if (!out.size && !norm.startsWith('../')) {
        // Obsidian opens a partial path (`Maps/plate.png`) as any file whose path ends with it
        // (`World/Maps/plate.png`): with no exact file, every such file is held (fail closed)
        const tail = `/${canonicalNfc(norm).toLowerCase()}`;
        for (const [low, abs] of allPictures()) if (low.endsWith(tail)) add(abs);
      }
      return [...out];
    },
    // An interactive map page (`plate.html`) by its name, vault-relative, or null.
    mapPage(name) {
      const hit = typeof name === 'string' && MAP_PAGE.test(name) ? mapPaged()[name] : null;
      if (!hit) return null;
      // a path-named page's sourcePath is its real path: read against the vault's real root when the vault is reached through a link
      let rel = toPosix(path.relative(vaultPath, hit.sourcePath));
      if (rel.startsWith('../')) { try { rel = toPosix(path.relative(fs.realpathSync(vaultPath), hit.sourcePath)); } catch { /* as read */ } }
      return rel;
    },
    // The note's portrait picture, vault-relative, or null. A portrait the frontmatter names that no
    // picture the reader sees matches warns `no-portrait` on that note. `field` names another
    // picture field read the same way (a disguised NPC's `unmasked_portrait`).
    portrait(p, field = 'portrait') {
      // A picture written as a link (`[[rook.png]]`, `![[a/rook.png|200]]`) or as a list of one is that picture,
      // as reveal --unmask reads it.
      const raw = [need(p).fm[field]].flat(Infinity).filter((v) => typeof v === 'string' && v.trim());
      const one = raw.length === 1 ? raw[0].trim() : raw.length ? raw : null;
      const link = typeof one === 'string' ? /^!?\[\[([\s\S]*?)\]\]$/.exec(one) : null;
      const written = link ? link[1].split('|')[0].trim() : one;
      const name = portraitBasename({ portrait: written });
      if (!name) return null;
      // a disguise's true face written with a folder is that file exactly (#1016): never a same-named picture elsewhere
      // (a Keeper map's plate), which the Unmask would then put on the players' route
      if (field === 'unmasked_portrait' && typeof written === 'string' && written.includes('/')) {
        // written with a folder (`./x.png` is the root's x.png): that file exactly, or none; never a same-named picture elsewhere
        const exact = self.picture(written);
        if (exact) return exact;
        warn('no-portrait', p, `its ${field} ${written} matches no picture in the vault: the Unmask has no face`);
        return null;
      }
      const hit = attached()[name];
      const rel = hit ? toPosix(path.relative(vaultPath, hit.sourcePath)) : null;
      const id = hit ? identity(hit.sourcePath) : null;
      if (id) return id;
      const lacks = field === 'portrait' ? 'no portrait on the sheet' : 'the Unmask has no face';
      warn('no-portrait', p, rel
        ? `its ${field} ${name} is in a folder the reader skips: ${lacks}`
        : `its ${field} ${name} matches no picture in the vault: ${lacks}`);
      return null;
    },
    warnings,
  });
}

module.exports = { buildIndex, noteResolver, isLeftOut, stemOf, stemName, ownName, gmName, nameView, shownName, sectionOf };
