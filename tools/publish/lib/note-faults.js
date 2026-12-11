'use strict';

// Faults in a NOTE that change what the site shows. The codes:
//
//   NAMED_NO_PAGE   a vault note with no page, linked from a published page that prints its
//                   name as plain words
//   COMMENT_STRAY   a `%%` that is not a comment (unclosed, or straight after a number);
//                   in a frontmatter value, also a comment or hidden block never closed
//   FENCE_UNCLOSED  a code fence never closed: the page prints the text below it as code (its hidden markers are obeyed)
//   ALIAS_IN_PROSE  a `gm_aliases` name (or a disguised NPC's `unmasked_name`) printed on a published page
//   WITHHELD_IN_PROSE    the file name, title or alias of a note marked `withheld: true`,
//                        printed on a published page, in the search index or in the file
//                        name of a copied attachment (#291)
//   WITHHELD_NAME_PUBLIC a withheld name that a published page also answers to, which so
//                        cannot be searched for
//   ALIAS_NAME_PUBLIC    a `gm_aliases` or `unmasked_name` name that a published page also answers to, which so
//                        cannot be searched for (a name the note only lists in its own `aliases` is still searched)
//   UNMASKED_NAME_UNREAD an `unmasked_name` that is there but names no one (`"[[]]"`), so no true name is searched
//   WITHHELD_PUBLISHED   a note marked `withheld: true` that the site publishes (an error)
//   WITHHELD_FLAG_UNREADABLE  a `withheld:` value that is not true or false (read as false)
//   COMPANION_FLAG_UNREADABLE a `companion:` value that is not true or false (read as false: the note may be
//                        pictured on Story pages)
//   NEVER_SHOW_IN_PROSE  a word listed under `player_site.never_show` printed on a published page
//                        (deploy stops on it: the leak gate looks for it in the finished folder)
//   TOHIT_UNREAD    a row of a GURPS PC sheet the to-hit calculator cannot fully read, with
//                   why and the fix (the calculator's own words, from tohit-data.js); a row
//                   it reads but that is written another way, or whose numbers do not add
//                   up, is information
//   SKILL_BELOW_BASE  a skill of a CoC investigator written below the base worked out for it
//                     from the characteristics (information; the sheet shows the number written)
//   HEADING_IN_HIDDEN_BLOCK  a withheld section's heading written inside a hidden block, so the text
//                     after the block is withheld with it (information; the build says so per page)
//   TABLE_OVERWIDE  a table with a row wider than its header, which the renderer widens so no cell
//                     is lost (information; the build says so per page)
//   MOMENT_KIND_UNKNOWN  a Memorable Moments tag, `#moment/<tag>`, that names none of the five kinds
//                     (the moment shows with no kind; the build says so per note)
//   UNFILLED_PLACEHOLDER  a paragraph or list item that is only a template placeholder (`{To flesh out.}`), left
//                     off the page with any heading it emptied; the row names the section (#720)
//   PROP_NOT_COPIED  a prop note's file, its address or a file it links that the site cannot
//                     publish (missing, outside the note's folder, a kind it does not copy, an
//                     address taken or not a path, a link in the site folder), or a prop's
//                     style, `## The Text` or container that cannot be used (an unusable
//                     style, a missing `## The Text`, a `prop_container` naming no container);
//                     the plan's own words, from props/plan.js and the build
//   CHAPTER_STATUS_UNKNOWN  a chapter note with no `status:`, or one that is not planned, active or complete
//                     (its Story page shows only its heading and sessions)
//   CHAPTER_NO_TEASER  an active chapter with no `## Teaser` (its Story page shows no text)
//   CHAPTER_ACTIVE_MANY  one of two or more active chapters (only the chapter being played should be)
//   CHAPTER_PLANNED_PLAYED  a planned chapter holding played sessions, which so have no Story page
//   CHAPTER_TITLE_SHARED  a chapter with the title of another, so sessions naming it go to the first
//   SESSION_NO_CHAPTER  a played session no chapter heads, where chapters show, so it has no Story page
//   CHAPTER_REF_UNSHOWN  a played session whose `chapter:` names no chapter page on this site (a misspelt link,
//                     or a chapter note that does not publish here), so it has no Story page
//                     (these seven: the Story's chapter bookkeeping, from build.js, one row per note)
//   PCS_ADDRESS     a vault folder of PCs in play that player_site.folder_map publishes outside characters/pcs, where
//                     the party page and its Party Status board are built, so they are on neither (one row per
//                     folder, its path the folder; from build.js, with the folder_map change as its fix) (#744)
//
// Nothing here reads a page a second way, and nothing here knows which field a template
// prints. The names are decided by the page as the build makes it: every link to a note
// with no page is given an invisible mark in its words, the page is rendered once more by
// the build's own renderer, and a mark that comes out in the HTML is a name the page prints.
// That holds for every page the build writes: a note's own page and a PC's story page, and
// the pages built from many notes (the section indexes, the timeline, the story, the landing
// page), where a name is counted against the note the link is written in. The names on a
// page's Connections are read from the model the page holds. A secret name is looked
// for in the text of each page that was written. The stray `%%` and the unclosed fence are
// facts the strip chain reports as it runs (processor.js noteFacts).
// The build runs the audit; `doctor --site` runs the build in memory and lists what it found.
const fs = require('fs');
const path = require('path');
const { parseNote, valueStrays } = require('./frontmatter');
const { wikilinkRe, parseWikilink, labelsForLinks } = require('./wikilink');
const { canonicalNfc } = require('./unicode');
const { isAgentFile } = require('./agent-files');
const { SWITCH_WORDS } = require('./settings/types');
const { decidePage, publishesPage } = require('./publish-decision');
const { gmAliasList, unmaskedNames, unmaskedNameUnread, noteSecretNames, nameList, gmAliasKey, wikiTargetLabel, humanizeName, isWithheld } = require('./processor');
const { kindOfType } = require('./kind-label');
const { STORY_SUFFIX } = require('./scanner');
const { NO_PAGE_TYPES } = require('./excluding-values');
const { decodeEntities } = require('./templates/gurps/tables');

const CODES = ['ALIAS_IN_PROSE', 'NEVER_SHOW_IN_PROSE', 'WITHHELD_PUBLISHED', 'WITHHELD_IN_PROSE', 'WITHHELD_NAME_PUBLIC', 'ALIAS_NAME_PUBLIC', 'UNMASKED_NAME_UNREAD', 'WITHHELD_FLAG_UNREADABLE', 'COMPANION_FLAG_UNREADABLE', 'FENCE_UNCLOSED', 'COMMENT_STRAY', 'NAMED_NO_PAGE', 'TOHIT_UNREAD', 'SKILL_BELOW_BASE', 'HEADING_IN_HIDDEN_BLOCK', 'TABLE_OVERWIDE', 'PROP_NOT_COPIED', 'MOMENT_KIND_UNKNOWN', 'UNFILLED_PLACEHOLDER', 'CHAPTER_STATUS_UNKNOWN', 'CHAPTER_NO_TEASER', 'CHAPTER_ACTIVE_MANY', 'CHAPTER_PLANNED_PLAYED', 'CHAPTER_TITLE_SHARED', 'SESSION_NO_CHAPTER', 'CHAPTER_REF_UNSHOWN', 'PCS_ADDRESS'];
// The Story's chapter bookkeeping: one closing line for all of them.
const CHAPTER_CODES = new Set(CODES.slice(CODES.indexOf('CHAPTER_STATUS_UNKNOWN'), CODES.indexOf('CHAPTER_REF_UNSHOWN') + 1));
const WORST = 3;
// The human report names this many of the pages that link a note with no page.
const PAGES_SHOWN = 3;
const CONTEXT = 80;
const STAYS_HIDDEN = /^\s*stays\s+hidden\s*:/i;

const fold = (name) => canonicalNfc(name).replace(/_/g, ' ').replace(/\s+/g, ' ').trim().toLowerCase();
const plural = (n, one, many) => (n === 1 ? one : many);
const esc = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const clip = (text, max = 160) => (text.length > max ? text.slice(0, max - 1) + '…' : text);
const baseName = (rel) => path.posix.basename(rel, '.md');
const isPlain = (v) => !!v && typeof v === 'object' && Object.getPrototypeOf(v) === Object.prototype;

// --- the mark ---------------------------------------------------------------------------
// A number written in zero-width characters between two word joiners. It prints nothing,
// survives the renderer and every template, and the heading reader (heading-key.js) drops
// zero-width characters, so a marked label names the same section the plain one did.
const MARK_EDGE = '⁠';
const MARK_RE = /⁠([‌‍]+)⁠/g;
const markOf = (id) => MARK_EDGE + id.toString(2).replace(/0/g, '‌').replace(/1/g, '‍') + MARK_EDGE;

function marksIn(html) {
  const ids = new Set();
  for (const m of String(html || '').matchAll(MARK_RE)) {
    ids.add(parseInt(m[1].replace(/‌/g, '0').replace(/‍/g, '1'), 2));
  }
  return ids;
}

// --- a built page as text ---------------------------------------------------------------
const BLOCK_TAGS = new Set(('address article aside blockquote br caption dd details div dl dt fieldset figcaption figure '
  + 'footer form h1 h2 h3 h4 h5 h6 header hr li main nav ol p pre section summary table tbody td tfoot th thead title tr ul '
  + 'text option button label').split(' '));
// Entities the templates write that decodeEntities does not know.
const MORE_ENTITIES = {
  rsaquo: '›', lsaquo: '‹', raquo: '»', laquo: '«', mdash: '—', ndash: '–', hellip: '…', rarr: '→', larr: '←',
  middot: '·', bull: '•', times: '×', copy: '©', nbsp: ' ', rsquo: '’', lsquo: '‘', rdquo: '”', ldquo: '“', apos: "'",
  // Characters that print nothing (#415): decoded so a name split by one reads whole once they are taken out.
  shy: '\u00ad', zerowidthspace: '\u200b', nobreak: '\u2060',
};
// Every entity a page may hold that the reader knows, as its character.
const decodeAll = (s) => decodeEntities(s).replace(/&([a-z]+);/gi, (whole, name) => MORE_ENTITIES[name.toLowerCase()] || whole);
const PRINTED_ATTRS = /\s(?:alt|title|aria-label|content|placeholder)="([^"]*)"/gi;
// With the `data-…` values a page carries for its filters and scripts: not printed, but in
// the page a visitor is sent.
const CARRIED_ATTRS = /\s(?:alt|title|aria-label|content|placeholder|data-[a-z0-9-]+)="([^"]*)"/gi;

// The text a built page shows, one line per block, entities decoded. Scripts and styles
// are not text. `attributes: true` adds the words a tag carries in `alt`, `title`,
// `aria-label` and `content` (`'all'`: in a `data-…` attribute and on a link's own tag as
// well). `links` says what to do with the words of a link to another
// page of the site (that page's own name): true keeps them, false leaves them out, 'fence'
// keeps them between LINK_OPEN and LINK_CLOSE so a reader can tell them from the page's own.
const LINK_OPEN = '\u0002';
const LINK_CLOSE = '\u0003';
// `spaced: true` is for reading: the small inline boxes a sheet is made of (a stat's label
// and its number) are set apart by a space instead of run together.
const BOX_TAGS = new Set(['span', 'small', 'label', 'abbr', 'tspan', 'b', 'i', 'kbd', 'sup', 'sub', 'a']);
function pageText(html, { links = true, attributes = false, spaced = false } = {}) {
  let s = String(html || '')
    .replace(/<(script|style|template)\b[\s\S]*?<\/\1\s*>/gi, '\n')
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/[\u0002\u0003]/g, '');
  if (links !== true) {
    s = s.replace(/<a\b([^>]*)>([\s\S]*?)<\/a\s*>/gi, (whole, attrs, inner) => (
      /\shref="(?:[a-z][a-z0-9+.-]*:|\/\/)/i.test(attrs) ? inner
        // 'all': the link's own tag stays, for the words it carries.
        : links === 'fence' ? `${attributes === 'all' ? `<a${attrs}>` : ''}${LINK_OPEN}${inner}${LINK_CLOSE}` : ' '));
  }
  s = s.replace(/<\/?([a-zA-Z][a-zA-Z0-9-]*)\b([^>]*)>/g, (whole, tag, attrs) => {
    let extra = '';
    if (attributes) for (const m of attrs.matchAll(attributes === 'all' ? CARRIED_ATTRS : PRINTED_ATTRS)) extra += ` ${m[1]} `;
    const name = tag.toLowerCase();
    return (BLOCK_TAGS.has(name) ? '\n' : spaced && BOX_TAGS.has(name) ? ' ' : '') + extra;
  });
  return decodeAll(s)
    .replace(MARK_RE, '').split('\n')
    .map((line) => line.replace(/\s+/g, ' ').trim()).filter(Boolean).join('\n');
}

// The part of a built page that is the page itself: inside <main>, where there is one.
function mainOf(html) {
  const m = /<main\b[^>]*>([\s\S]*)<\/main\s*>/i.exec(String(html || ''));
  return m ? m[1] : String(html || '');
}

// How a name is compared with the text of a page: the renderer turns a straight quote into
// a curly one, and a page may carry either.
const foldQuotes = (text) => canonicalNfc(text).replace(/[\u2018\u2019\u02bc\u2032]/g, "'").replace(/[\u201c\u201d\u2033]/g, '"')
  // A character that prints nothing (a zero-width space or joiner, a soft hyphen) does not make a different name.
  // And a name in the other Unicode form (an NFD file name, an NFC page) is the same name.
  .replace(/[\u200b-\u200d\u2060\ufeff\u00ad]/g, '');

// How a secret name is looked for in a text: as whole words, in any capitals, with a space, an underscore or a hyphen
// between its words, whichever the name has. A word's edge is a letter or digit of a script written with spaces between
// words: a script written without them (Chinese, Japanese, Thai…) runs a name into the particle after it ("影の王は"),
// so a letter of one is no edge. A plural ("the Lord Zorns") is matched too; read the hits with nameHits, which decides
// when a plural is the name ("hopes" is a word, not the note Hope).
const NO_SPACE = '\\p{scx=Han}\\p{scx=Hiragana}\\p{scx=Katakana}\\p{scx=Hangul}\\p{scx=Thai}\\p{scx=Lao}\\p{scx=Khmer}\\p{scx=Myanmar}';
const SPACED = `(?:(?=[\\p{L}\\p{N}])[^${NO_SPACE}])`;
const NAME_SEP = /[\s_\-\u2010\u2011]+/;
function nameMatcher(alias) {
  const words = foldQuotes(String(alias).trim()).split(NAME_SEP).filter(Boolean);
  const last = words.pop() || '';
  const end = last.slice(-1);
  const cased = end.toLowerCase() !== end.toUpperCase();
  const plural = cased ? `(?<plural>${/(?:s|x|z|ch|sh)$/i.test(last) ? 'es' : 's'})?` : '';
  const re = new RegExp(`(?<!${SPACED})${words.map((w) => `${esc(w)}[\\s_\\-\\u2010\\u2011]+`).join('')}(?<last>${esc(last)})${plural}(?!${SPACED})`, 'giu');
  re.oneWord = words.length === 0;
  return re;
}

// Whether a capitalised plural of a one-word name, at match `m` in `text`, is written where only a name would carry the
// capital: mid-sentence, on a line that is no markdown heading, with no capitalised word right before or after it. At a
// sentence start, in a heading or in a run of capitalised words ("Lost Hopes"), the capital says nothing.
function capitalMidSentence(text, m) {
  const lineStart = text.lastIndexOf('\n', m.index - 1) + 1;
  const lineEnd = text.indexOf('\n', m.index) < 0 ? text.length : text.indexOf('\n', m.index);
  if (/^ {0,3}#{1,6}(?:\s|$)/.test(text.slice(lineStart, lineEnd))) return false;
  const before = text.slice(lineStart, m.index);
  const lead = before.replace(/[\s"'“‘([*_~`>]+$/u, '');
  if (lead === '' || /[.!?…]$/.test(lead) || /^\s*(?:[-*+]|\d+[.)])$/.test(lead)) return false;
  // The word before or after, across spaces or a breadcrumb's separator ("Home›Hopes›Lost Hopes").
  const prev = /(\p{L}[\p{L}\p{N}'’]*)[\s›»|/·]+$/u.exec(before);
  if (prev && /^\p{Lu}/u.test(prev[1])) return false;
  return !/^[\s›»|/·]+\p{Lu}/u.test(text.slice(m.index + m[0].length, lineEnd));
}

// The hits of a name matcher in a text. A plural counts only where the name's last word is written with a capital, and
// for a one-word name only where that capital is mid-sentence (capitalMidSentence): "Hopes were high" and "## Lost
// Hopes" are words, "the Hopes" is the note Hope. A name of more words ("the Lord Zorns") counts anywhere.
function nameHits(re, text) {
  re.lastIndex = 0;
  const s = String(text);
  return [...s.matchAll(re)].filter((m) => !(m.groups && m.groups.plural)
    || (/^\p{Lu}/u.test(m.groups.last) && (!re.oneWord || capitalMidSentence(s, m))));
}
const hasName = (re, text) => nameHits(re, text).length > 0;

// Why each vault note has no page, or null when it has one. A scanned page carries the
// publish decision's own code; a note the scan never turned into a page gets the reason
// the scan gave (no type, unparseable, unmapped folder) or DIR_EXCLUDED.
function noPageReason(rel, page, input, skipped) {
  if (page) {
    const verdict = input.verdicts.get(page);
    if (!verdict) return null;   // a PC's story companion: its text is on the PC's story page
    if (!publishesPage(verdict)) return verdict.code;
    // A prop its container lists with no page of its own (previews.js listedOnly) has none by its emptiness, not its type.
    if (!input.getsNoPage(page)) return null;
    return NO_PAGE_TYPES.has((page.sourceFrontmatter || page.frontmatter || {}).type) ? 'TYPE_NEVER_PUBLISHES' : 'LISTED_ONLY';
  }
  const dir = rel.includes('/') ? rel.slice(0, rel.lastIndexOf('/')) : '';
  const always = decidePage({ rel, frontmatter: null }, { rel, publishConfig: input.publishConfig, manifest: input.manifest });
  if (always.code === 'DIR_ALWAYS_EXCLUDED') return always.code;
  if (skipped.malformed.has(rel)) return 'FILE_UNPARSEABLE';
  if (skipped.untyped.has(rel)) return 'NO_TYPE';
  if (skipped.neverPublish.has(rel)) return 'PUBLISH_FALSE';
  if (skipped.unmapped.has(dir)) return 'DIR_UNMAPPED';
  return 'DIR_EXCLUDED';
}

// Whether a `withheld:` value is one the build reads on purpose, as a yes or as a no.
function flagReadable(v) {
  if (v == null || typeof v === 'boolean') return true;
  if (typeof v === 'number') return v === 0 || v === 1;
  if (typeof v !== 'string') return false;
  const t = v.trim().toLowerCase();
  return t === '' || SWITCH_WORDS.has(t) || /^\+?0*[01](?:\.0*)?$/.test(t);
}

function noteRel(note) {
  return canonicalNfc(String(note.vaultPath).replace(/\\/g, '/') + '.md');
}

// Every name a link can reach a no-page note by, folded: its file name, its vault path, its
// `aliases`; and each `gm_aliases` name, which the build rewrites to the owner's title. First
// note (by path) wins a name; a name some published page also answers to is that page's.
function indexNoPageNotes(records, publicNames) {
  const index = new Map();
  const put = (key, record, viaAlias) => {
    if (!key || publicNames.has(key) || index.has(key)) return;
    index.set(key, { record, viaAlias });
  };
  for (const record of records) {
    const fm = record.frontmatter || {};
    put(fold(baseName(record.rel)), record, false);
    put(fold(record.rel.replace(/\.md$/, '')), record, false);
    for (const a of Array.isArray(fm.aliases) ? fm.aliases : []) put(fold(String(a)), record, false);
    for (const a of gmAliasList(fm)) put(fold(a), record, true);
  }
  return index;
}

// 1-based line of the file that holds body line `bodyLine` (0-based) of `source`. The file is
// read only now, for a page that has a finding. Null when the line cannot be placed.
function fileLine(readFile, abs, source, bodyLine) {
  if (bodyLine === null || bodyLine === undefined) return null;
  let raw;
  try { raw = readFile(abs); } catch (e) { return null; }
  const lines = raw.split(/\r\n?|\n/);
  const src = String(source).split(/\r\n?|\n/);
  const want = src[bodyLine];
  const guess = lines.length - src.length + bodyLine;
  if (guess >= 0 && lines[guess] === want) return guess + 1;
  const found = lines.indexOf(want);
  return found === -1 ? null : found + 1;
}

/**
 * The secret names of a vault and how to look for them: every gm_aliases name, every disguised NPC's unmasked_name,
 * and the names of the notes marked withheld, with the matcher for each. Shared by the build's note audit and by the
 * leak gate, which runs it over the finished folder.
 *
 * @param {object} input
 * @param {object[]} input.notes          scanAllNotes(vaultPath)
 * @param {Set<string>} input.publishedRels  the vault paths of the notes that get a page
 * @param {function} input.outOf          vault path -> the note's page on the site, or null; or a list of the files
 *   it puts there (the leak gate: its page, then its prop's files)
 * @param {object} input.linkMap          the link map of the published pages
 * @returns {{names: object[], probe: RegExp|null, mayHold: function, secretKeys: Set<string>, collisions: object[],
 *   aliasCollisions: object[], publishedWithheld: object[], unreadableFlags: object[], unreadUnmasked: object[],
 *   publicNames: Set<string>, privateNames: Set<string>}}
 */
function secretNamesOf(input) {
  const secretKeys = new Set();
  const aliasOwners = new Map();   // folded alias -> { alias, rel }
  const withheldOwners = new Map();   // folded name of a `withheld: true` note -> { alias, rel }
  const publishedWithheld = [];       // withheld notes the site publishes: { rel, out } (out as outOf gives it)
  const unreadableFlags = [];         // notes whose `withheld:` is neither true nor false: { rel, value }
  const unreadableCompanions = [];    // notes whose `companion:` is neither true nor false: { rel, value }
  const unreadUnmasked = [];          // notes whose `unmasked_name` is there but names no one: { rel, value }
  for (const note of input.notes) {
    const rel = noteRel(note);
    // Names are read from the note as it is on disk: a published page's own frontmatter has
    // had its gm_aliases removed by the time the build asks.
    const fm = note.frontmatter || {};
    for (const alias of gmAliasList(fm)) {
      secretKeys.add(gmAliasKey(alias));
      if (!aliasOwners.has(fold(alias))) aliasOwners.set(fold(alias), { alias, rel, field: 'gm_aliases' });
    }
    // A disguised NPC's true name is searched as a gm_aliases name is; it resolves no link, so it is no secret key.
    for (const alias of unmaskedNames(fm)) {
      if (!aliasOwners.has(fold(alias))) aliasOwners.set(fold(alias), { alias, rel, field: 'unmasked_name' });
    }
    const unread = unmaskedNameUnread(fm);
    if (unread !== null) unreadUnmasked.push({ rel, value: unread });
    // A withheld note's own names: its file name, its title and its aliases (its gm_aliases
    // are searched as every gm_aliases name is).
    if (Object.prototype.hasOwnProperty.call(fm, 'withheld') && !flagReadable(fm.withheld)) unreadableFlags.push({ rel, value: fm.withheld });
    if (Object.prototype.hasOwnProperty.call(fm, 'companion') && !flagReadable(fm.companion)) unreadableCompanions.push({ rel, value: fm.companion });
    if (isWithheld(fm) && input.publishedRels.has(rel)) {
      // Its name is on the site by its own page: one finding for that, and no search for it.
      publishedWithheld.push({ rel, out: input.outOf(rel) });
    } else if (isWithheld(fm)) {
      for (const name of [baseName(rel).replace(/_/g, ' '), note.displayTitle, typeof fm.title === 'string' ? labelsForLinks(fm.title) : '',
        ...nameList(fm.aliases)]) {
        const text = typeof name === 'string' ? name.trim() : '';
        if (text && !withheldOwners.has(fold(text))) withheldOwners.set(fold(text), { alias: text, rel });
      }
    }
  }

  const publicNames = new Set(Object.keys(input.linkMap).map(fold));
  // A secret name a note also lists under its own `aliases` (so a link to it resolves in Obsidian) is in the link
  // map, but it is no public name: the site takes it out of `aliases` (publishedFrontmatter), and a link to it prints
  // the owner's public name (gm_aliases) or the name as plain text (unmasked_name, then a finding), so it is searched
  // like any secret (#796). Only a name a published page really
  // answers to (its file name, its path, an alias that is not its own secret) is public.
  const ownSecretAliases = new Set();
  const answered = new Set();
  for (const note of input.notes) {
    const fm = note.frontmatter || {};
    const rel = noteRel(note);
    const secret = new Set(noteSecretNames(fm).map(fold));
    for (const a of nameList(fm.aliases)) if (secret.has(fold(a))) ownSecretAliases.add(fold(a));
    if (!input.publishedRels.has(rel)) continue;
    answered.add(fold(baseName(rel))).add(fold(rel.replace(/\.md$/i, '')));
    for (const a of nameList(fm.aliases)) if (!secret.has(fold(a))) answered.add(fold(a));
  }
  const privateNames = new Set([...ownSecretAliases].filter((k) => !answered.has(k)));
  for (const key of privateNames) publicNames.delete(key);
  // A secret name a published page answers to is on the site already, so it cannot be searched for: it is told once
  // (ALIAS_NAME_PUBLIC) and left out of the search.
  const aliasCollisions = [];
  for (const [key, owner] of [...aliasOwners]) {
    if (!publicNames.has(key)) continue;
    aliasCollisions.push({ ...owner, key });
    aliasOwners.delete(key);
  }
  // A withheld name a published page also answers to is on the site already, so it cannot
  // be searched for: it is told once (WITHHELD_NAME_PUBLIC) and left out of the search. A
  // name gm_aliases already searches is that search's.
  const collisions = [];
  for (const [key, owner] of [...withheldOwners]) {
    if (aliasOwners.has(key)) withheldOwners.delete(key);
    else if (publicNames.has(key)) { collisions.push({ ...owner, key }); withheldOwners.delete(key); }
  }
  const names = [...aliasOwners.values()].map((a) => ({
    ...a,
    kind: 'alias',
    // Between the words of a name a space, an underscore or a hyphen all read as the same
    // name ("The_Watcher", "The-Watcher"), whichever of them gm_aliases has.
    re: nameMatcher(a.alias),
  })).concat([...withheldOwners.values()].map((a) => ({ ...a, kind: 'withheld', re: nameMatcher(a.alias) })))
    // The GM's never-show words (player_site.never_show): searched as names are, but a public name that holds one is no
    // excuse (the GM said never), so none is dropped for colliding with one. They belong to no note.
    .concat([...new Map((input.neverShow || []).map((w) => [fold(w), w])).values()].map((w) => ({ alias: w, rel: null, kind: 'never_show', re: nameMatcher(w) })));
  // One cheap look at the raw HTML decides whether a page is read at all: the longest word
  // of each secret name. A name with no word of three letters is looked for on every page.
  const probeWords = names.map((a) => (foldQuotes(a.alias).match(/[\p{L}\p{N}]+/gu) || []).sort((x, y) => y.length - x.length)[0] || '');
  const probe = names.length === 0 ? null
    : probeWords.some((w) => w.length < 3) ? /(?:)/
      : new RegExp([...new Set(probeWords)].map(esc).join('|'), 'iu');

  // Whether the raw HTML of a page could hold a secret name. A character that prints nothing
  // (or its entity) may stand inside a word of the page, so a page that holds one is looked
  // at again with those taken out, as the name is compared.
  const HIDDEN_CHAR = /[\u200b-\u200d\u2060\ufeff\u00ad]|&(?:shy|ZeroWidthSpace|NoBreak|#\d+|#x[0-9a-f]+);/i;
  const COMBINING = /[\u0300-\u036f]/;
  const mayHold = (html) => probe.test(html) || ((HIDDEN_CHAR.test(html) || COMBINING.test(html)) && probe.test(foldQuotes(decodeAll(String(html)))));
  return { names, probe, mayHold, secretKeys, collisions, aliasCollisions, publishedWithheld, unreadableFlags, unreadableCompanions, unreadUnmasked, publicNames, privateNames };
}

// The words that are a public name of the site (a page's name or title): a link to one prints it, so it is no leak.
// `privateNames` (secretNamesOf): link-map keys that are a note's own secret name, which no link prints.
function publicWordsOf(linkMap, published, privateNames = new Set()) {
  // Both sides with their quotes straightened: a private `Captain O’Rook` must drop the key it is.
  const priv = new Set([...privateNames].map((k) => fold(foldQuotes(k))));
  const set = new Set(Object.keys(linkMap).map((k) => fold(foldQuotes(k))).filter((k) => !priv.has(k)));
  for (const page of published) set.add(fold(foldQuotes(page.displayTitle || '')));
  return set;
}

// The public names of the site that hold a secret name as a part ("Zorn Manor" holds the withheld "Zorn", "Rook Hollow"
// the GM alias "Rook"), as one pattern that finds them in a text, or null. The leak gate takes them out of every file (a
// public name is on the site already); the audit only out of a pull-quote (findSecretNames), so it still tells the GM
// about a page whose own name or words hold one. A never-show word is not excused by one (the GM said never).
function holdersOf(names, publicWords) {
  const holders = [];
  const secret = names.filter((n) => n.kind !== 'never_show');
  for (const w of publicWords) {
    if (!w) continue;
    const text = foldQuotes(w);
    if (secret.some((n) => hasName(n.re, text))) holders.push(text);
  }
  if (holders.length === 0) return null;
  const parts = [...new Set(holders)].sort((a, b) => b.length - a.length)
    .map((h) => h.split(/[\s_\-‐‑]+/).filter(Boolean).map(esc).join('[\\s_\\-\\u2010\\u2011]+'));
  return new RegExp('(?<![\\p{L}\\p{N}])(?:' + parts.join('|') + ')(?![\\p{L}\\p{N}])', 'giu');
}

// A page with each link to another site that prints its own address taken out.
function withoutAutolinks(html) {
  return html.replace(/<a\b[^>]*\shref="((?:[a-z][a-z0-9+.-]*:|\/\/)[^"]*)"[^>]*>([\s\S]*?)<\/a\s*>/gi, (whole, href, inner) => {
    const words = decodeAll(inner.replace(/<[^>]*>/g, '')).trim();
    let address = decodeAll(href);
    try { address = decodeURI(address); } catch (e) { /* as written */ }
    return words && !/\s/.test(words) && address.endsWith(words.replace(/^[a-z][a-z0-9+.-]*:\/\//i, '')) ? ' ' : whole;
  });
}

// A page's secret names: the hits of `names` (secretNamesOf's matchers) in the HTML of one built file, each
// { kind, alias, owner, re, count, context }. On a listing page (a page made of many notes) nothing is blanked.
// `only: 'withheld'` looks for withheld names alone: for texts that have never been read for gm_aliases names (the
// records the search index is made of).
// `holders` (holdersOf) is taken out of the page's pull-quote before a gm_aliases or withheld name is looked for: the
// pull-quote is the page's own text again with each link printed as plain words, so a link to "Rook Hollow" there is
// the public name, not the GM alias "Rook" (#797). Elsewhere a link is fenced and blanked as below, and inside a
// link that is more than a name (a card: a place within, a figure known there, with its excerpt) each holder is
// blanked too: the card prints the other page's public name. A never-show word is looked for in the page as printed.
const PULL_QUOTE = /(<div class="pull-quote(?:\s[^"]*)?">)([\s\S]*?)(<\/div>)/g;
function findSecretNames(html, names, { publicWords, holders = null, linkHolders = null, listing = false, only = null } = {}) {
  if (holders) {
    const options = { publicWords, listing, only };
    const never = names.filter((a) => a.kind === 'never_show');
    const secret = names.filter((a) => a.kind !== 'never_show');
    const unheld = String(html).replace(PULL_QUOTE, (m, open, inner, close) => {
      // Tags and comments out first, as the page is read: a name split by them ("Ro<em>ok</em>") stays whole.
      const text = foldQuotes(decodeAll(inner.replace(/<!--[\s\S]*?-->/g, '').replace(/<[^>]*>/g, '')));
      const left = text.replace(holders, ' ');
      return left === text ? m : open + left.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;') + close;
    });
    return [
      ...(secret.length ? findSecretNames(unheld, secret, { ...options, linkHolders: holders }) : []),
      ...(never.length ? findSecretNames(html, never, options) : []),
    ];
  }
  const hits = [];
  // The page's own text first; a name found only in its <head> or in a tag's words (the
  // tab title, a description, an image's alt) is on the site too.
  // What a link to another page prints is that page's public name, not this page's words:
  // it is blanked for the search and kept for the sentence shown. A label is this page's
  // own words, so it is searched: only words that are a public name of the site are blanked.
  const whole = String(html);
  const headEnd = whole.search(/<\/head\s*>/i);
  const bodyHtml = headEnd === -1 ? whole : whole.slice(headEnd);
  // On an index page a link is a whole card (a name, and fields of the note under it), so
  // there nothing is blanked: every word on it is taken from some note.
  const blank = (text) => (listing ? text : text.replace(/\u0002([^\u0003]*)\u0003/g, (m, inner) => {
    if (publicWords.has(fold(inner))) return LINK_OPEN.repeat(m.length);
    // One line at a time: a card's title and the excerpt under it are separate lines, and a public name in neither.
    return linkHolders ? m.split('\n').map((line) => line.replace(linkHolders, (h) => LINK_OPEN.repeat(h.length))).join('\n') : m;
  }));
  const body = foldQuotes(pageText(bodyHtml, { links: 'fence' }));
  const bodyOwn = blank(body);
  let boxes = null;
  let rest = null;
  // A page's pull-quote is its first paragraph again: a name in both is written once, and counted once.
  const quoted = /<div class="pull-quote(?:\s[^"]*)?">/.test(bodyHtml);
  let unquoted = null;
  for (const a of names) {
    if (only && a.kind !== only) continue;
    let text = body;
    // A never-show word is a finding inside a public name too.
    const own = a.kind === 'never_show' ? (t) => t : blank;
    let matches = nameHits(a.re, a.kind === 'never_show' ? body : bodyOwn);
    let count = matches.length;
    if (count > 1 && quoted) {
      if (unquoted === null) unquoted = foldQuotes(pageText(bodyHtml.replace(/<div class="pull-quote(?:\s[^"]*)?">[\s\S]*?<\/div>/g, ' '), { links: 'fence' }));
      count = nameHits(a.re, own(unquoted)).length || count;
    }
    if (matches.length === 0) {
      // A sheet's small boxes run a label and its value together ("TL" and the name).
      if (boxes === null) boxes = foldQuotes(pageText(bodyHtml, { links: 'fence', spaced: true }));
      text = boxes;
      matches = nameHits(a.re, own(boxes));
      count = matches.length;
    }
    if (matches.length === 0) {
      // An index page's cards are links that carry a note's fields in their attributes.
      if (rest === null) rest = foldQuotes(pageText(whole, { links: 'fence', attributes: listing ? 'all' : true }));
      text = rest;
      matches = nameHits(a.re, own(rest)).slice(0, 1);
      count = matches.length;
    }
    if (matches.length === 0) continue;
    const at = matches[0].index;
    const start = Math.max(text.lastIndexOf('\n', at) + 1, at - CONTEXT);
    const stop = Math.min(...[text.indexOf('\n', at), at + matches[0][0].length + CONTEXT, text.length].filter((x) => x >= 0));
    hits.push({
      kind: a.kind, alias: a.alias, owner: a.rel, re: a.re, count, field: a.field,
      // A one-word name the page also writes in lower case reads as an everyday word there (#454).
      lowerCase: a.re.oneWord && matches.some((m) => /^\p{Ll}/u.test(m.groups.last)),
      context: clip(text.slice(start, stop).replace(/[\u0002\u0003]/g, '').trim(), 2 * CONTEXT + a.alias.length),
    });
  }
  return hits;
}


/**
 * Start the audit of one vault, from what the build holds once its link map is made.
 *
 * @param {object} input
 * @param {string} input.vaultPath
 * @param {object[]} input.notes       scanAllNotes(vaultPath): every .md in the vault
 * @param {object[]} input.corpus      every scanned page, before story files are folded in
 * @param {Map} input.verdicts         page -> publish decision, for the pages after folding
 * @param {object} input.report        the scan report ({untyped, unmapped, malformed})
 * @param {object[]} input.published   the pages that get a page (no world-flags notes)
 * @param {object} input.linkMap       the link map of those pages
 * @param {object} input.publishConfig
 * @param {object|null} input.manifest loadManifest() output
 * @param {function} input.relOf       page -> vault-relative path
 * @param {function} input.getsNoPage  page -> true for a published note with no page
 * @param {function} input.printsField (page, path of a frontmatter value) -> false when the
 *   site removes that field from the page's frontmatter before anything reads it
 * @param {function} [input.readFile]
 * @returns {object} the audit:
 *   read(rel, html, out)              a page as it was built, looked through for secret names;
 *                                     `out` (its path on the site) for a page not built from one note
 *   mark(page)                        the page's texts with every link to a no-page note marked,
 *                                     or null when it has none
 *   mayPrint(marked, html)            false only when the built page cannot be printing any of them
 *   printed(page, marked, html, storyHtml)  the marked page as rendered: which marks came out
 *   listing(out, html)                a page built from many notes, rendered with every note marked
 *   findings(facts)                   every finding; facts(page) -> { source, strays, openFence }
 */
function startNoteAudit(input) {
  const readFile = input.readFile || ((p) => fs.readFileSync(p, 'utf8'));
  const scanned = new Map(input.corpus.map((p) => [input.relOf(p), p]));
  const publishedRels = new Set(input.published.map((p) => input.relOf(p)));
  const noPage = [];               // records: { rel, why, page, frontmatter, displayTitle }
  const skipped = {
    malformed: new Set(input.report.malformed.map((m) => canonicalNfc(m.rel))),
    untyped: new Set(input.report.untyped.map(canonicalNfc)),
    neverPublish: new Set((input.report.neverPublish || []).map(canonicalNfc)),
    unmapped: new Set(input.report.unmapped.map((u) => canonicalNfc(u.dir))),
  };
  const secrets = secretNamesOf({ notes: input.notes, publishedRels, outOf: (rel) => (scanned.get(rel) || {}).outputPath, linkMap: input.linkMap, neverShow: input.publishConfig.never_show });
  const { secretKeys, collisions, aliasCollisions, publishedWithheld, unreadableFlags, unreadableCompanions = [], unreadUnmasked, probe, mayHold, publicNames, privateNames } = secrets;
  const secretNames = secrets.names;
  for (const note of input.notes) {
    const rel = noteRel(note);
    if (isAgentFile(rel)) continue;   // the vault agent's instructions: not a note, so never a note with no page
    const why = noPageReason(rel, scanned.get(rel), input, skipped);
    if (why) noPage.push({ rel, page: scanned.get(rel), why, frontmatter: note.frontmatter || {}, displayTitle: note.displayTitle || baseName(rel).replace(/_/g, ' ') });
  }
  noPage.sort((a, b) => (a.rel < b.rel ? -1 : 1));
  const index = noPage.length > 0 ? indexNoPageNotes(noPage, publicNames) : new Map();

  // rel -> { record, pages: Set (notes whose own page prints the name), via: Map (note ->
  // the index and listing pages that print the name from it), printed: Map }
  const named = new Map();
  const covered = new Set();   // link targets (NFC) that name a note with no page
  const secretHits = [];
  const marks = [];            // marks[id - 1] = { record, words, source }, for the whole vault
  // The marks the vault's own text holds, read once from what the pages are made of.
  let ownIds = null;
  const ownMarks = () => {
    if (ownIds === null) {
      ownIds = new Set();
      for (const page of input.corpus) {
        const text = [page.markdown, page.publishedMarkdown, page.storyMarkdown, page.displayTitle, JSON.stringify(page.frontmatter || {})]
          .filter((t) => typeof t === 'string').join('\n');
        if (text.includes(MARK_EDGE)) for (const id of marksIn(text)) ownIds.add(id);
      }
    }
    return ownIds;
  };
  const storyRelOf = (page) => input.relOf(page).replace(/\.md$/i, STORY_SUFFIX);

  const lookup = (parsed) => {
    if (input.linkMap[parsed.raw] || input.linkMap[parsed.name]) return null;
    return index.get(fold(parsed.name)) || index.get(fold(parsed.name.split('/').pop())) || null;
  };
  const entryOf = (record) => {
    let entry = named.get(record.rel);
    if (!entry) { entry = { record, pages: new Set(), via: new Map(), printed: new Map() }; named.set(record.rel, entry); }
    return entry;
  };
  const sawWords = (entry, words) => {
    if (!entry.printed.has(words.toLowerCase())) entry.printed.set(words.toLowerCase(), words);
  };

  // Every text of `page` a page of the site is built from (its body, the body as published,
  // its story, its frontmatter, its title), each with every link to a no-page note marked.
  // null when it holds no such link. A mark knows the note its link is written in.
  function mark(page) {
    if (index.size === 0) return null;
    const ids = [];
    let source = input.relOf(page);
    // A number the vault already writes as a mark in its own text is passed over (a hole in
    // `marks`, which every reader of a mark skips), so it is never read as a name.
    const tag = (record, words) => {
      while (ownMarks().has(marks.length + 1)) marks.push(null);
      marks.push({ record, words, source });
      ids.push(marks.length);
      return markOf(marks.length);
    };
    const links = (text, withBang) => {
      if (typeof text !== 'string' || !text.includes('[[')) return text;
      return text.replace(wikilinkRe('g', withBang), (whole, body) => {
        const parsed = parseWikilink(body);
        const bang = whole.startsWith('!') ? '!' : '';
        const hit = lookup(parsed);
        if (!hit) return whole;
        covered.add(canonicalNfc(parsed.name.trim()));
        // The words the link prints, as resolveWikiLinks prints an unresolved one.
        const label = parsed.display.trim();
        const words = label && !secretKeys.has(gmAliasKey(label)) ? label
          : hit.viaAlias ? hit.record.displayTitle : wikiTargetLabel(parsed.raw);
        if (!words) return whole;
        // The label the marked link carries is the one the heading reader would read off the
        // plain link (its own label, else the target's name), so a heading that holds the link
        // names the same section marked and unmarked.
        return `${bang}[[${parsed.raw}|${tag(hit.record, words)}${parsed.display || parsed.name}]]`;
      });
    };
    const deep = (value) => {
      if (typeof value === 'string') return links(value, false);
      if (Array.isArray(value)) return value.map(deep);
      if (isPlain(value)) {
        const out = {};
        for (const [k, v] of Object.entries(value)) out[k] = deep(v);
        return out;
      }
      return value;
    };
    const fm = page.frontmatter || {};
    const frontmatter = deep(fm);
    // A relationship's target is a link with or without its brackets.
    if (Array.isArray(fm.relationships)) {
      frontmatter.relationships = frontmatter.relationships.map((r) => {
        if (!isPlain(r) || typeof r.target !== 'string' || r.target.includes('[[') || !r.target.trim()) return r;
        const parsed = parseWikilink(r.target.trim());
        const hit = lookup(parsed);
        if (!hit) return r;
        covered.add(canonicalNfc(parsed.name.trim()));
        const words = humanizeName(parsed.name.trim());
        return Object.assign({}, r, { target: `[[${parsed.raw}|${tag(hit.record, words)}${words}]]` });
      });
    }
    const markdown = links(page.markdown || '', true);
    // The body as published feeds what is made from a note beside its page: its opening
    // lines on a card or an index, the recap a hub or the landing page takes.
    const publishedMarkdown = typeof page.publishedMarkdown === 'string' ? links(page.publishedMarkdown, true) : page.publishedMarkdown;
    // The title a page prints is read from the frontmatter when the note is scanned, with a
    // labelled link in it already turned into its label: the marked title is made the same way.
    const displayTitle = typeof fm.title === 'string' && page.displayTitle === labelsForLinks(fm.title)
      ? labelsForLinks(frontmatter.title) : links(page.displayTitle, false);
    source = storyRelOf(page);
    const storyMarkdown = page.storyMarkdown ? links(page.storyMarkdown, true) : page.storyMarkdown;
    return ids.length === 0 ? null : { markdown, publishedMarkdown, storyMarkdown, frontmatter, displayTitle, ids };
  }

  // Whether a page as built could be printing one of the names `marked` holds. Most links to
  // a note with no page sit in a hidden part or in a field the page does not print; such a
  // page needs no second render to say so. The test may only ever say yes too often: a name
  // is ruled out only when one of its words, as letters and digits, is nowhere in the HTML.
  // Whatever stands between the words there (a space, `&amp;`, a tag) is not looked at. A
  // word the renderer may itself change is not asked for (a `(c)` or `(tm)`, a character
  // reference). Markup inside a name needs no care: it is not letters, so the name's words
  // are already the pieces it leaves.
  function mayPrint(marked, html) {
    if (marked.names === undefined) {
      const names = new Map();
      for (const id of marked.ids) {
        const { words } = marks[id - 1];
        if (names.has(words)) continue;
        const plain = words.replace(/\((?:c|r|tm|p)\)/gi, ' ').replace(/&[a-z0-9#]+;/gi, ' ');
        names.set(words, plain.toLowerCase().match(/[\p{L}\p{N}]+/gu) || []);
      }
      marked.names = [...names.values()];
      // A name with no letter or digit left to look for is never ruled out.
      marked.always = marked.names.some((runs) => runs.length === 0);
      const longest = marked.names.map((runs) => runs.slice().sort((x, y) => y.length - x.length)[0]);
      // One pass over the raw HTML settles most pages: the longest word of any of the names.
      marked.probe = marked.always ? null : new RegExp([...new Set(longest)].map(esc).join('|'), 'i');
    }
    if (marked.always) return true;
    if (!marked.probe.test(html)) return false;
    const lower = String(html).toLowerCase();
    return marked.names.some((runs) => runs.every((run) => lower.includes(run)));
  }

  // The marked page as rendered: each mark that came out is a name the page prints.
  function printed(page, marked, html, storyHtml) {
    const note = (rel, ids) => {
      for (const id of ids) {
        const m = marks[id - 1];
        if (!m) continue;
        const entry = entryOf(m.record);
        entry.pages.add(rel);
        sawWords(entry, m.words);
      }
    };
    note(input.relOf(page), marksIn(html));
    if (storyHtml) note(storyRelOf(page), marksIn(storyHtml));
  }

  // A page that is not one note's own (an index, the landing page, the timeline, a story
  // chapter), rendered with every note marked: a mark that came out is a name that page
  // prints from the note the link is written in. It is counted against that note, which is
  // the file the fix is made in, and the finding names the page.
  function listing(out, html) {
    for (const id of marksIn(html)) {
      const m = marks[id - 1];
      if (!m) continue;
      const entry = entryOf(m.record);
      if (!entry.via.has(m.source)) entry.via.set(m.source, new Set());
      entry.via.get(m.source).add(out);
      sawWords(entry, m.words);
    }
  }

  // A page as it was built, looked through for secret names. `rel` is the note it is built
  // from; for a page that is not one note's own, `out` is its path on the site instead.
  // Every name a page of the site answers to, folded: the words a link with no label of its
  // own prints, and the titles pages print. Made when first asked.
  let publicSet = null;
  let holders;
  const publicWords = () => {
    if (publicSet === null) {
      publicSet = publicWordsOf(input.linkMap, input.published, privateNames);
      // A link to a public name that holds a secret name ("Rook Hollow", the GM alias "Rook"), flattened in a
      // pull-quote, is the public name (#797).
      holders = holdersOf(secretNames, publicSet);
    }
    return publicSet;
  };
  // `only: 'withheld'` looks for withheld names alone: for texts that have never been read for
  // gm_aliases names (the records the search index is made of).
  function read(rel, html, out = null, where = 'the page', only = null) {
    if (!probe || (only && !secretNames.some((a) => a.kind === only)) || !mayHold(html)) return;
    const options = { publicWords: publicWords(), holders, listing: out !== null, only };
    // A note's own page has its addresses read on their own (readAddresses): a link that prints its own address (a
    // bare https://… in the text) is told as an address for a withheld name, not as words of the page.
    const plain = out === null && where === 'the page' ? withoutAutolinks(String(html)) : String(html);
    const hits = plain === String(html) ? findSecretNames(html, secretNames, options)
      : [...findSecretNames(plain, secretNames.filter((a) => a.kind === 'withheld'), options), ...findSecretNames(html, secretNames.filter((a) => a.kind !== 'withheld'), options)];
    for (const hit of hits) secretHits.push({ ...hit, rel, out, where });
  }

  // The address of a link on a page that is not one of the site's own files: a Markdown-style
  // `[x](Lord_Zorn.md)` or `[x](lord_zorn.html)` is written to the page as it stands, and so is
  // an address on another site (`https://…/Lord_Zorn`), whose words a reader sees too. Withheld names only.
  const SITE_ASSETS = /\.(?:css|js|json|png|jpe?g|gif|webp|svg|avif|woff2?|ttf|otf)$/i;
  // The site's own pages, by file name: a page whose name holds a withheld name (lord-zorn-jr.html) is a public name.
  let sitePages = null;
  const isSitePage = (value) => {
    if (sitePages === null) {
      sitePages = new Set(['index', '404', 'story', 'timeline', 'search']);
      for (const page of input.published) if (page.outputPath) sitePages.add(path.posix.basename(String(page.outputPath), '.html').toLowerCase());
    }
    return sitePages.has(path.posix.basename(value.replace(/\\/g, '/'), path.posix.extname(value)).toLowerCase());
  };
  const EXTERNAL = /^(?:[a-z][a-z0-9+.-]*:|\/\/)/i;
  function readAddresses(rel, html) {
    if (!secretNames.some((a) => a.kind === 'withheld')) return;
    const seenNames = new Set();
    for (const m of String(html).matchAll(/\shref="([^"]*)"/gi)) {
      const written = decodeEntities(m[1]);
      const external = EXTERNAL.test(written);
      // Another site's address is read whole (its path, query and anchor are all printed in it); one of this site's
      // is read without its anchor, which names a heading of the page.
      let value = external ? written.replace(EXTERNAL, '').replace(/\+/g, ' ') : written.replace(/[?#].*$/, '');
      if (!value || (!external && (SITE_ASSETS.test(value) || (/\.html?$/i.test(value) && isSitePage(value))))) continue;
      try { value = decodeURIComponent(value); } catch (e) { /* as written */ }
      const address = foldQuotes(value.replace(/\.md$/i, ''));
      for (const a of secretNames) {
        if (a.kind !== 'withheld' || seenNames.has(a.alias)) continue;
        if (!hasName(a.re, address)) continue;
        seenNames.add(a.alias);
        secretHits.push({ kind: 'withheld', alias: a.alias, owner: a.rel, re: a.re, rel, out: null, where: 'address', count: 1, context: m[1] });
      }
    }
  }

  // A copied file (an attachment) whose name carries a withheld name. `file` is its path in
  // the vault, `copied` its path on the site. The name is on the site in the file's address.
  function readFileName(file, copied = file) {
    if (!secretNames.some((a) => a.kind === 'withheld')) return;
    const address = foldQuotes(String(copied).replace(/\.[^./]+$/, ''));
    for (const a of secretNames) {
      if (a.kind !== 'withheld') continue;
      if (!hasName(a.re, address)) continue;
      secretHits.push({
        kind: 'withheld', alias: a.alias, owner: a.rel, re: a.re, rel: file, out: null, where: 'file', count: 1,
        context: path.posix.basename(String(copied)),
      });
    }
  }

  // The secret-name findings. A name printed on a note's own page is that note's. One that
  // an index or listing page prints is counted against each note the page could have it
  // from (a note whose title, published frontmatter or published body holds the name), and
  // against the page itself when no note does.
  function aliasFindings(kind = 'alias') {
    const withheld = kind === 'withheld';
    const never = kind === 'never_show';
    const code = never ? 'NEVER_SHOW_IN_PROSE' : withheld ? 'WITHHELD_IN_PROSE' : 'ALIAS_IN_PROSE';
    const out = new Map();   // "path\nalias" -> finding
    // A withheld name that is one word and that some page writes in lower case is an everyday word (#454): every
    // ordinary use of it is a row, and rewording each would be endless. The name has to go: a file name by renaming
    // the note, a title or alias by taking it off (a title adds a name to look for; it never replaces the file name).
    const everyday = new Set(secretHits.filter((h) => h.kind === 'withheld' && h.lowerCase).map((h) => h.alias));
    const fixLine = (alias, owner, file, field) => {
      if (file) return `rename the file, and the embeds that name it, so that its name does not hold "${alias}"`;
      if (never) return `reword it, or move it into a part of the note players do not see (a GM Notes section, a gm-only block); deploy stops while the player site shows it. If the word no longer needs guarding, take it off player_site.never_show`;
      if (withheld && everyday.has(alias)) {
        const what = fold(baseName(owner).replace(/_/g, ' ')) === fold(alias)
          ? `rename the note (${owner}) to a name players will not write by chance and remove any matching title or aliases; campaign-qa offers to rename it, links included`
          : `take it out of the title or aliases of ${owner}`;
        return `"${alias}" is an everyday word, so every ordinary use of it is reported: ${what}. If the name is no secret, take withheld: true off`;
      }
      if (withheld) {
        return `reword it to a name the players know, in the text or in the frontmatter field or title that holds it; or, in the text, link the note ([[${alias}]]): a link with no label of its own prints a neutral word (${[...new Set(Object.values(input.publishConfig.withheld_words))].join(', ')}) in place of a withheld note's name; where it is an ordinary word and not the name, the finding stays until the note is no longer marked withheld`;
      }
      if (field === 'unmasked_name') return `reword it to the public name, in the text or in the frontmatter field or title that holds it, until wrap-up unmasks ${owner} (gma reveal --unmask)`;
      return `reword it to the public name, in the text or in the frontmatter field or title that holds it; or, in the text, link the name ([[${alias}]]): the build prints the page's public title for a linked GM alias`;
    };
    const told = (hit, rel) => (never ? `"${hit.alias}", a word you listed under player_site.never_show` : withheld
      ? `"${hit.alias}", the name of ${hit.owner === rel ? 'this note, which you marked withheld' : `a note you marked withheld (${hit.owner})`}`
      : `"${hit.alias}", a name you keep secret in ${hit.field || 'gm_aliases'}${hit.owner === rel ? '' : ` (of ${hit.owner})`}`);
    // A finding for a disguised NPC's true name says so, for the build's summary line.
    const unmaskedField = (hit) => (hit.field === 'unmasked_name' ? { field: 'unmasked_name' } : {});
    const base = (hit) => (never ? { word: hit.alias } : withheld ? { name: hit.alias, ...(everyday.has(hit.alias) ? { everyday: true } : {}) } : { alias: hit.alias });
    const hits = secretHits.filter((h) => h.kind === kind);
    for (const hit of hits.filter((h) => h.out === null)) {
      // A name a note's own page prints is told as that; the same name only the search index
      // holds (read after the pages) is told only when the page does not print it.
      if (hit.where !== 'the page' && out.has(`${hit.rel}\n${hit.alias}`)) continue;
      out.set(`${hit.rel}\n${hit.alias}`, {
        code, severity: 'warning', path: hit.rel,
        detail: hit.where === 'file'
          ? `${told(hit, hit.rel)}, is in the file name of an attachment the site copies`
          : hit.where === 'address' ? `${told(hit, hit.rel)}, is in the address of a link on the page`
            : `${told(hit, hit.rel)}, is printed on ${hit.where}${hit.count > 1 ? ` ${hit.count} times` : ''}`,
        fix: fixLine(hit.alias, hit.owner, hit.where === 'file', hit.field),
        ...base(hit), ...unmaskedField(hit), owner: hit.owner, count: hit.count, context: hit.context, listings: [],
      });
    }
    const listed = hits.filter((h) => h.out !== null);
    if (listed.length === 0) return [...out.values()];
    const strings = (value, into) => {
      if (typeof value === 'string') into.push(value);
      else if (Array.isArray(value)) value.forEach((v) => strings(v, into));
      else if (isPlain(value)) Object.values(value).forEach((v) => strings(v, into));
      return into;
    };
    const textOf = new Map();
    // A link's label is the note's own words; a link with none prints the page it goes to by that page's public name, so
    // `[[Rook_Hollow]]` is not this note holding the GM alias "Rook" (#797), as a link is blanked on a page.
    const ownWords = (text) => text.replace(/!?\[\[([^\]|]*)(?:\|([^\]]*))?\]\]/g, (m, target, label) => (label === undefined ? ' ' : label));
    const holds = (page, re) => {
      if (!textOf.has(page)) {
        textOf.set(page, foldQuotes(ownWords(strings(page.frontmatter || {}, [String(page.displayTitle || ''), String(page.publishedMarkdown || '')]).join('\n'))));
      }
      return hasName(re, textOf.get(page));
    };
    for (const hit of listed) {
      // A section index lists the notes of its own folder: where one of those holds the
      // name, it is theirs. Any other page (the landing page, the timeline) may have it from
      // any note.
      const holders = input.published.filter((page) => holds(page, hit.re));
      const dir = /\/index\.html$/.test(hit.out) ? hit.out.replace(/index\.html$/, '') : null;
      const inDir = dir === null ? [] : holders.filter((page) => String(page.outputPath).startsWith(dir));
      const sources = (inDir.length > 0 ? inDir : holders).map((page) => input.relOf(page)).sort();
      for (const rel of sources.length > 0 ? sources : [hit.out]) {
        const key = `${rel}\n${hit.alias}`;
        if (!out.has(key)) {
          const secret = withheld ? 'a note you marked withheld' : 'a name you keep secret in gm_aliases';
          const named = never ? `"${hit.alias}", a word you listed under player_site.never_show,` : null;
          out.set(key, {
            code, severity: 'warning', path: rel,
            detail: named ? (sources.length > 0 ? `${named} is in this note's title, frontmatter or text, and an index or listing page prints it` : `${named} is printed on this page of the site, which is not built from one note`)
              : sources.length > 0
              ? `"${hit.alias}", ${withheld ? `the name of ${hit.owner === rel ? 'this note, which you marked withheld' : `${secret} (${hit.owner})`}` : `a name you keep secret in ${hit.field || 'gm_aliases'}${hit.owner === rel ? '' : ` (of ${hit.owner})`}`}, is in this note's title, frontmatter or text, and an index or listing page prints it`
              : `"${hit.alias}", ${withheld ? `the name of ${secret} (${hit.owner})` : `a name you keep secret in ${hit.field || 'gm_aliases'} (of ${hit.owner})`}, is printed on this page of the site, which is not built from one note`,
            fix: fixLine(hit.alias, hit.owner, false, hit.field),
            ...base(hit), ...unmaskedField(hit), owner: hit.owner, count: hit.count, context: hit.context, listings: [],
          });
        }
        const finding = out.get(key);
        if (!finding.listings.includes(hit.out)) finding.listings.push(hit.out);
      }
    }
    for (const finding of out.values()) finding.listings.sort();
    return [...out.values()];
  }

  function findings(facts) {
    const pages = input.published.slice().sort((a, b) => (input.relOf(a) < input.relOf(b) ? -1 : 1));
    const found = [];

    // --- comments and fences: facts the strip chain reported -----------------------
    for (const page of pages) {
      const rel = input.relOf(page);
      const v = facts(page) || {};
      const abs = path.join(input.vaultPath, rel);
      const sourceLine = (n) => clip(String(String(v.source).split(/\r\n?|\n/)[n] || '').trim());
      for (const stray of v.strays || []) {
        const line = fileLine(readFile, abs, v.source, stray.line);
        const unclosed = stray.kind === 'UNCLOSED';
        found.push({
          code: 'COMMENT_STRAY', severity: 'warning', path: rel,
          detail: unclosed
            ? `a %% on ${line ? `line ${line}` : 'this page'} is never closed, so it hides the rest of the note`
            : `a %% on ${line ? `line ${line}` : 'this page'} comes straight after a number, so it reads as a comment and hides what lies between it and the next %%`,
          fix: unclosed
            ? 'if it is a comment, add the closing %% where it ends; if it is a percent sign, write a single % or "percent"'
            : 'if it is a percent sign, write a single % or "percent"; if it opens a comment, put a space before it',
          where: 'body', kind: stray.kind, line, field: null, text: sourceLine(stray.line),
        });
      }
      for (const entry of page.commentValues || []) {
        // A field the site removes prints nothing, so a stray in it changes nothing shown.
        if (!input.printsField(page, entry.field)) continue;
        for (const { kind, mark } of valueStrays(entry.value)) {
          found.push({
            code: 'COMMENT_STRAY', severity: 'warning', path: rel,
            detail: kind === 'UNCLOSED'
              ? `the ${entry.field}: value holds a ${mark} that is never closed, so it hides the rest of the value`
              : `the ${entry.field}: value holds a %% straight after a number, so it hides what lies between it and the next %%`,
            fix: mark === '%%'
              ? 'write a single % or "percent", or put the sign in backticks, unless it is meant as a comment'
              : mark === '<!--'
                ? 'add the closing --> where the comment ends, or take the <!-- out'
                : `add the closing ${mark.replace('<!-- ', '<!-- /')} where the hidden text ends, or take the marker out`,
            where: 'frontmatter', kind, mark, line: null, field: entry.field, text: clip(entry.value),
          });
        }
      }
      if (v.openFence) {
        const fenceLine = fileLine(readFile, abs, v.source, v.openFence.line);
        const markerLine = fileLine(readFile, abs, v.source, v.openFence.markerLine);
        const marker = `the ${v.openFence.marker} marker${markerLine ? ` on line ${markerLine}` : ''}`;
        found.push({
          code: 'FENCE_UNCLOSED', severity: 'warning', path: rel,
          detail: fenceLine
            ? `the code fence on line ${fenceLine} never closes, so the page prints everything below it as code; ${marker} below it is still obeyed and its text kept hidden`
            : `${marker} sits below a code fence that never closes: the page prints the text around it as code; its own text is kept hidden`,
          fix: 'add the closing fence after the code: a line of the same marks, at least as many, with nothing after them, so the text below it reads as written',
          line: fenceLine, marker: v.openFence.marker, markerLine,
          text: v.openFence.line === null ? '' : sourceLine(v.openFence.line),
        });
      }
    }

    found.push(...aliasFindings());
    // The publish list's written reason for a note (a publishing or excluded entry may have one; only excluded settles).
    const reasons = () => ({
      get: (rel) => {
        const list = input.manifest;
        const section = !list ? null : (list.excluded || []).includes(rel) ? 'excluded' : (list.publishing || []).includes(rel) ? 'publishing' : null;
        return section ? { section, annotation: (list.reasons && list.reasons.get(rel)) || null } : null;
      },
    });
    // --- the names of withheld notes ---------------------------------------------------
    // Not settled by a "stays hidden:" reason: that answers the link report (NAMED_NO_PAGE)
    // only. A name in plain text is fixed in the sentence or by taking the flag off.
    found.push(...aliasFindings('withheld'));
    found.push(...aliasFindings('never_show'));
    for (const c of collisions) {
      const answers = Object.entries(input.linkMap).find(([key]) => fold(key) === c.key);
      const answering = answers ? input.published.find((p) => p.outputPath === answers[1]) : null;
      const pageRel = answering ? input.relOf(answering) : null;
      found.push({
        code: 'WITHHELD_NAME_PUBLIC', severity: 'warning', path: c.rel,
        detail: `"${c.alias}" is withheld, but ${pageRel ? `the published page ${pageRel}` : 'a published page'} answers to the same name, so it is not looked for on the site`,
        fix: `take withheld: true off this note, or give ${pageRel || 'the published page'} another title or alias`,
        name: c.alias, owner: c.rel, page: pageRel,
      });
    }
    for (const c of aliasCollisions) {
      const answers = Object.entries(input.linkMap).find(([key]) => fold(key) === c.key);
      const answering = answers ? input.published.find((p) => p.outputPath === answers[1]) : null;
      const pageRel = answering ? input.relOf(answering) : null;
      const kept = c.field === 'unmasked_name' ? 'the true name in unmasked_name' : 'a name kept secret in gm_aliases';
      found.push({
        code: 'ALIAS_NAME_PUBLIC', severity: 'warning', path: c.rel,
        detail: `"${c.alias}", ${kept}, is also the name of ${pageRel ? `the published page ${pageRel}` : 'a published page'}, so it is not looked for on the site`,
        // A name that is the page's own file name or path stays its name whatever its title or aliases say.
        fix: `if the name is a secret, ${pageRel && [fold(baseName(pageRel)), fold(pageRel.replace(/\.md$/i, ''))].includes(c.key)
          ? `rename ${pageRel} (campaign-qa offers to rename it, links included)`
          : `give ${pageRel || 'the published page'} another title or alias`}; if it is not, take it out of ${c.field}`,
        name: c.alias, field: c.field, owner: c.rel, page: pageRel,
      });
    }
    for (const u of unreadUnmasked) {
      found.push({
        code: 'UNMASKED_NAME_UNREAD', severity: 'warning', path: u.rel,
        detail: `unmasked_name holds ${u.value}, which names no one, so no true name is looked for on the site`,
        fix: 'write the true name as plain text, or as one [[link]] to its note',
        value: u.value,
      });
    }
    // A withheld note the site publishes: one error for the contradiction. The build does not
    // refuse; the publish decision stays where it is.
    for (const w of publishedWithheld) {
      found.push({
        code: 'WITHHELD_PUBLISHED', severity: 'error', path: w.rel,
        detail: `is marked withheld and is being published: page ${w.out || 'of the site'}`,
        fix: 'remove withheld from the note if its name is not a secret, or stop it publishing (publish: false in its frontmatter, or take it off the publish list: manifest apply --exclude "<path>=<why>")',
        page: w.out || null,
      });
    }
    for (const u of unreadableFlags) {
      const value = typeof u.value === 'string' ? u.value : JSON.stringify(u.value);
      found.push({
        code: 'WITHHELD_FLAG_UNREADABLE', severity: 'warning', path: u.rel,
        detail: `withheld: ${value} is not true or false, so the note is read as not withheld`,
        fix: 'write withheld: true or false',
        value,
      });
    }
    for (const u of unreadableCompanions) {
      const value = typeof u.value === 'string' ? u.value : JSON.stringify(u.value);
      found.push({
        code: 'COMPANION_FLAG_UNREADABLE', severity: 'warning', path: u.rel,
        detail: `companion: ${value} is not true or false, so the note is read as not a companion and may be pictured on Story pages`,
        fix: 'write companion: true or false',
        value,
      });
    }
    // --- NAMED_NO_PAGE: one finding per note --------------------------------------------
    if (named.size > 0) {
      for (const [rel, entry] of named) {
        const { record } = entry;
        const listed = reasons().get(rel);
        const reason = (listed && listed.annotation) || null;
        // A note kept off by its own `withheld: true` (no list entry needed, #619) prints the neutral word by
        // design: the flag itself is the GM's "stays hidden", so the row is settled and only a note.
        const keptByFlag = record.why === 'WITHHELD';
        const settled = keptByFlag || !!(listed && listed.section === 'excluded' && reason && STAYS_HIDDEN.test(reason));
        const type = typeOfNote(record, readFile, input.vaultPath);
        // The campaign Overview is normally unpublished, and every top-level place names it as its parent (1.14.0): a link
        // to it is never a "no page" fault (the player site shows no crumb for it). A withheld Overview stays a fault.
        if (String(type || '').trim().toLowerCase() === 'campaign_overview' && !isWithheld(record.frontmatter)) continue;
        const kind = kindOfType(type);
        // A note whose own page prints the name, and a note an index or listing page prints
        // it from, are both pages that name it; the second kind is said apart.
        const pagesNaming = [...new Set([...entry.pages, ...entry.via.keys()])].sort();
        const viaListing = [...entry.via.keys()].filter((p) => !entry.pages.has(p)).sort();
        const listings = [...new Set([...entry.via.values()].flatMap((outs) => [...outs]))].sort();
        const printed = [...entry.printed.values()];
        const name = baseName(rel);
        // A note marked withheld: a published page linking it is an error (still only a report),
        // and the words it prints are the placeholder, not its name.
        const withheld = isWithheld(record.frontmatter);
        let fix;
        // Recording a decision on the publish list is advice only for a vault that has one: on a vault with none,
        // `manifest apply` would write a list holding that one entry, and every other note would leave the site.
        const orRecord = (what) => (input.manifest ? `; or ${what}` : '');
        // The command that turns the links on one page into words, whole, so the row stands alone: it prints a
        // preview, and writes when run again with --write.
        const unlink = (extra = '') => `gma links "<vault>" unlink "${rel.replace(/\.md$/, '')}" --in "<page>"${extra}; it prints a preview; run it again with --write`;
        if (record.why === 'LISTED_ONLY') {
          fix = `its container lists it; write words in the body of ${rel}, or a tie, to give it a page of its own, or turn the link to ${name} into plain words (${unlink()})`;
        } else if (withheld && keptByFlag) {
          fix = `nothing to do: ${name} is marked withheld, so it stays off the site and links to it print a neutral word; to print the words the players know instead: ${unlink(' --as "<words>"')}`;
        } else if (withheld) {
          fix = `${name} is marked withheld, so it stays off the site: turn the links to it into the words the players know (${unlink(' --as "<words>"')})${orRecord(`leave the neutral word it prints and record that with manifest apply --exclude "${rel}=stays hidden: <why>"`)}`;
        } else if (kind === 'entity') {
          // Listing a note under Publishing gives it a page only when the manifest is what holds it back.
          const page = String(record.why).startsWith('MANIFEST_')
            ? `then put it on the publish list so it gets a page: manifest apply --publish "${rel}"`
            : `but the publish list is not what keeps it off the site (${record.why}): run explain "${rel}" for the rule`;
          fix = `move what only you should know under a ## GM Notes heading in ${rel}, ${page}${orRecord(`leave it hidden and record that with manifest apply --exclude "${rel}=stays hidden: <why>"`)}`;
        } else if (kind === 'working') {
          fix = `turn the link to ${name} into plain words (${unlink()}) or reword the sentence; a working note like this never gets a page`;
        } else {
          fix = `give ${rel} a type: in its frontmatter, then decide whether it gets a page or the link becomes plain words`;
        }
        found.push({
          code: 'NAMED_NO_PAGE', severity: keptByFlag ? 'info' : withheld ? 'error' : 'warning', path: rel,
          detail: `has no page (${record.why}) but is ${withheld ? 'linked from' : 'named on'} ${plural(pagesNaming.length, '1 published page', `${pagesNaming.length} published pages`)} as ${printed.slice(0, 3).map((w) => `"${w}"`).join(', ')}${printed.length > 3 ? ', …' : ''}`
            + (viaListing.length > 0 ? `; for ${viaListing.length} of them it is an index or listing page that prints the name, from that note (${listings.slice(0, 2).join(', ')}${listings.length > 2 ? ', …' : ''})` : ''),
          fix,
          why: record.why, reason, pages: pagesNaming, pageCount: pagesNaming.length, printed, kind, type, settled,
          listings, viaListing,
          ...(withheld ? { withheld: true } : {}),
        });
      }
    }

    for (const c of calcRows) found.push({ code: c.code || 'TOHIT_UNREAD', severity: c.severity === 'info' ? 'info' : 'warning', path: c.rel, detail: c.detail, fix: c.fix });
    for (const m of momentTags) found.push({ code: 'MOMENT_KIND_UNKNOWN', severity: 'warning', path: m.rel, detail: `Memorable Moments: "#moment/${m.tag}" is not a kind (${m.kinds.join(', ')})`, fix: 'Change the tag to one of the five kinds, or remove it' });
    const sorted = sortFindings(found);
    // The targets that name a note with no page, printed or not, settled or not: the
    // dead-link check leaves them out (a link to a note that exists is not a dead link).
    Object.defineProperty(sorted, 'namedTargets', { value: covered });
    return sorted;
  }

  // The to-hit calculator's report for one PC sheet (`rel`, the PC's note).
  const calcRows = [];
  function calculator(rel, rows) {
    // The same row twice (a PC's Story note is rendered for its page and for its own Story page) is one finding.
    for (const r of rows || []) if (r && r.detail && !calcRows.some((c) => c.rel === rel && c.detail === r.detail && c.code === r.code)) calcRows.push({ rel, code: r.code, severity: r.severity, detail: r.detail, fix: r.fix || '' });
  }

  // A Memorable Moments tag that names no kind: `rel` is the wrap-up note, `tag` the word after `#moment/`.
  const momentTags = [];
  function momentKinds(rel, tags, kinds) {
    for (const tag of tags || []) momentTags.push({ rel, tag, kinds });
  }

  return { read, readAddresses, readFileName, mark, mayPrint, printed, listing, calculator, momentKinds, findings, storyRelOf };
}

// A no-page note's `type`: from its scanned page, else from its file (the scan never read a
// note in an excluded folder). null for a note with no type or none that can be read.
function typeOfNote(record, readFile, vaultPath) {
  let type = null;
  if (record.page) type = record.page.frontmatter && record.page.frontmatter.type;
  else if (record.why !== 'NO_TYPE' && record.why !== 'FILE_UNPARSEABLE') {
    try { type = (parseNote(readFile(path.join(vaultPath, record.rel))).data || {}).type; } catch (e) { /* unreadable: no type */ }
  }
  return type ? String(type) : null;
}

// Most-named notes first, then by path: the order a GM works down the list.
function sortFindings(findings) {
  const rank = (f) => CODES.indexOf(f.code);
  return findings.slice().sort((a, b) => {
    if (rank(a) !== rank(b)) return rank(a) - rank(b);
    if (a.code === 'NAMED_NO_PAGE' && a.severity !== b.severity) return a.severity === 'error' ? -1 : 1;
    if (a.code === 'NAMED_NO_PAGE' && a.pageCount !== b.pageCount) return b.pageCount - a.pageCount;
    if (a.path !== b.path) return a.path < b.path ? -1 : 1;
    return (a.line || 0) - (b.line || 0);
  });
}

// One line per code for the build: the count, the worst three, and where to go. Settled
// findings are not counted; a code with none left prints nothing.
function summaryLines(findings) {
  const open = findings.filter((f) => !f.settled);
  const lines = [];
  const where = "campaign-qa's Site Faults check fixes";
  for (const code of CODES) {
    const rows = open.filter((f) => f.code === code);
    const n = rows.length;
    if (n === 0) continue;
    const these = plural(n, 'it', 'these');
    if (code === 'NAMED_NO_PAGE') {
      const mostNamed = (list) => list.slice(0, WORST).map((f) => `${baseName(f.path)} ${f.pageCount} ${plural(f.pageCount, 'page', 'pages')}`).join(', ');
      const plain = rows.filter((f) => !f.withheld);
      const kept = rows.filter((f) => f.withheld);
      if (plain.length > 0) {
        const m = plain.length;
        lines.push(`${m} ${plural(m, 'note is', 'notes are')} named on published pages but ${plural(m, 'has', 'have')} no page, so the name prints as plain words (most named: ${mostNamed(plain)}) — ${where} ${plural(m, 'it', 'these')}.`);
      }
      // A withheld note's name does not print: a neutral word does. The link is the fault.
      if (kept.length > 0) {
        const m = kept.length;
        lines.push(`${m} ${plural(m, 'note marked withheld is', 'notes marked withheld are')} linked from published pages, where a neutral word prints in its place (most linked: ${mostNamed(kept)}) — ${where} ${plural(m, 'it', 'these')}.`);
      }
    } else if (code === 'WITHHELD_PUBLISHED') {
      lines.push(`${n} ${plural(n, 'note marked withheld is published', 'notes marked withheld are published')} (${rows.slice(0, WORST).map((f) => baseName(f.path)).join(', ')}), so ${plural(n, 'its name is', 'their names are')} on the site — ${where} ${these}.`);
    } else if (code === 'WITHHELD_FLAG_UNREADABLE') {
      for (const f of rows.slice(0, 10)) lines.push(`${f.path}: withheld: ${f.value} is not true or false, so the note is read as not withheld.`);
      if (rows.length > 10) lines.push(`${rows.length - 10} more notes have a withheld: value that is not true or false.`);
    } else if (code === 'COMPANION_FLAG_UNREADABLE') {
      for (const f of rows.slice(0, 10)) lines.push(`${f.path}: companion: ${f.value} is not true or false, so the note is read as not a companion and may be pictured on Story pages.`);
      if (rows.length > 10) lines.push(`${rows.length - 10} more notes have a companion: value that is not true or false.`);
    } else if (code === 'COMMENT_STRAY') {
      const worst = rows.slice(0, WORST).map((f) => (f.where === 'frontmatter' ? `${f.path} ${f.field}:` : `${f.path}${f.line ? ` line ${f.line}` : ''}`));
      // A comment or hidden block never closed in a frontmatter value is counted here too.
      const what = rows.every((f) => !f.mark || f.mark === '%%') ? 'stray %%' : plural(n, 'stray comment mark', 'stray comment marks');
      lines.push(`${n} ${what} in published notes (${worst.join(', ')}) — ${where} ${these}.`);
    } else if (code === 'FENCE_UNCLOSED') {
      const worst = rows.slice(0, WORST).map((f) => `${f.path}${f.line ? ` line ${f.line}` : ''}`);
      lines.push(`${n} published ${plural(n, 'note has a code fence that never closes', 'notes have a code fence that never closes')}, so hidden text below it is published (${worst.join(', ')}) — ${where} ${these}.`);
    } else if (code === 'WITHHELD_IN_PROSE') {
      const byName = new Map();
      for (const f of rows) byName.set(f.name, (byName.get(f.name) || 0) + 1);
      const worst = [...byName].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1)).slice(0, WORST)
        .map(([name, pages]) => `${name} ${pages} ${plural(pages, 'page', 'pages')}`);
      lines.push(`${byName.size} withheld ${plural(byName.size, 'name is', 'names are')} printed on published pages (${worst.join(', ')}) — ${where} ${plural(byName.size, 'it', 'these')}.`);
    } else if (code === 'NEVER_SHOW_IN_PROSE') {
      const byWord = new Map();
      for (const f of rows) byWord.set(f.word, (byWord.get(f.word) || 0) + 1);
      const worst = [...byWord].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1)).slice(0, WORST)
        .map(([word, pages]) => `${word} ${pages} ${plural(pages, 'note', 'notes')}`);
      lines.push(`${byWord.size} never-show ${plural(byWord.size, 'word is', 'words are')} printed on published pages, so deploy will stop (${worst.join(', ')}) — ${where} ${plural(byWord.size, 'it', 'these')}.`);
    } else if (code === 'TOHIT_UNREAD') {
      // Rows it cannot read; a row whose numbers do not add up is only information.
      const unread = rows.filter((f) => f.severity !== 'info');
      if (unread.length === 0) continue;
      const byPc = new Map();
      for (const f of unread) byPc.set(f.path, (byPc.get(f.path) || 0) + 1);
      const worst = [...byPc].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1)).slice(0, WORST).map(([p, k]) => `${baseName(p)} ${k}`);
      const m = unread.length;
      lines.push(`${m} ${plural(m, 'row of a PC sheet is', 'rows of PC sheets are')} not fully read by the to-hit calculator (${worst.join(', ')}) — ${where} ${plural(m, 'it', 'these')}.`);
    } else if (code === 'MOMENT_KIND_UNKNOWN') {
      const notes = [...new Set(rows.map((f) => f.path))];
      const k = rows.length;
      lines.push(`${k} moment ${plural(k, 'tag names', 'tags name')} no kind (${notes.slice(0, WORST).map((p) => baseName(p)).join(', ')}) — ${where} ${plural(k, 'it', 'these')}.`);
    } else if (code === 'UNFILLED_PLACEHOLDER') {
      const notes = [...new Set(rows.map((f) => f.path))];
      const k = rows.length;
      lines.push(`${k} unfilled ${plural(k, 'placeholder is', 'placeholders are')} left off pages (${notes.slice(0, WORST).map((p) => baseName(p)).join(', ')}) — ${where} ${plural(k, 'it', 'these')}.`);
    } else if (CHAPTER_CODES.has(code)) {
      // Each was said on its own line as the Story was built; the closing line counts them all, once.
      if (code !== CODES.find((c) => CHAPTER_CODES.has(c) && open.some((f) => f.code === c))) continue;
      const k = open.filter((f) => CHAPTER_CODES.has(f.code)).length;
      lines.push(`${k} chapter bookkeeping ${plural(k, 'fault keeps', 'faults keep')} the Story from showing a chapter or session as it should (each said above) — ${where} ${plural(k, 'it', 'these')}.`);
    } else if (code === 'SKILL_BELOW_BASE') {
      continue;   // information for campaign-qa; the build has nothing to say about it
    } else if (code === 'HEADING_IN_HIDDEN_BLOCK' || code === 'TABLE_OVERWIDE') {
      continue;   // information for campaign-qa; the build said it per page as it went
    } else if (code === 'PROP_NOT_COPIED') {
      // One prop can raise several rows (a file, a style, its container): the count is of props.
      const props = [...new Set(rows.map((f) => f.path))];
      const worst = [...new Set(props.map((p) => baseName(p)))].slice(0, WORST);
      const k = props.length;
      lines.push(`${k} ${plural(k, 'prop', 'props')} could not be put on the site as asked (${worst.join(', ')}) — ${where} ${plural(k, 'it', 'these')}.`);
    } else if (code === 'PCS_ADDRESS') {
      continue;   // the build said it per folder as it went, with the fix
    } else if (code === 'ALIAS_NAME_PUBLIC') {
      const names = [...new Set(rows.map((f) => f.name))].sort();
      lines.push(`${names.length} secret ${plural(names.length, 'name is also the name of a published page', 'names are also the names of published pages')}, so ${plural(names.length, 'it is', 'they are')} not looked for (${names.slice(0, WORST).join(', ')}) — ${where} ${plural(names.length, 'it', 'these')}.`);
    } else if (code === 'UNMASKED_NAME_UNREAD') {
      for (const f of rows.slice(0, 10)) lines.push(`${f.path}: unmasked_name holds ${f.value}, which names no one, so no true name is looked for on the site.`);
      if (rows.length > 10) lines.push(`${rows.length - 10} more notes have an unmasked_name that names no one.`);
    } else if (code === 'WITHHELD_NAME_PUBLIC') {
      const names = [...new Set(rows.map((f) => f.name))];
      lines.push(`${names.length} withheld ${plural(names.length, 'name is also the name of a published page', 'names are also the names of published pages')}, so ${plural(names.length, 'it is', 'they are')} not looked for (${names.slice(0, WORST).join(', ')}) — ${where} ${plural(names.length, 'it', 'these')}.`);
    } else {
      // A gm_aliases name and a disguised NPC's unmasked name each get their own line.
      for (const [what, group] of [[['GM alias is', 'GM aliases are'], rows.filter((f) => f.field !== 'unmasked_name')],
        [['unmasked name is', 'unmasked names are'], rows.filter((f) => f.field === 'unmasked_name')]]) {
        if (group.length === 0) continue;
        const byAlias = new Map();
        for (const f of group) byAlias.set(f.alias, (byAlias.get(f.alias) || 0) + 1);
        const worst = [...byAlias].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1)).slice(0, WORST)
          .map(([alias, pages]) => `${alias} ${pages} ${plural(pages, 'page', 'pages')}`);
        lines.push(`${byAlias.size} ${plural(byAlias.size, ...what)} printed on published pages (${worst.join(', ')}) — ${where} ${plural(byAlias.size, 'it', 'these')}.`);
      }
    }
  }
  return lines;
}

module.exports = { startNoteAudit, summaryLines, PAGES_SHOWN, kindOfType, pageText, mainOf, CODES, MARK_RE, foldQuotes, secretNamesOf, publicWordsOf, holdersOf, findSecretNames, nameMatcher, nameHits, hasName };
