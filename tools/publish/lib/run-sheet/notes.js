'use strict';
// The run sheet's view of a vault: every note by path, how a [[link]] resolves, and the sections a
// note holds. Read-only. Only the vault root not listing throws. The soft answers, each with a
// warning in `warnings`: a note whose frontmatter does not parse, or a file that cannot be read,
// keeps its name, reads as `{}` and is marked unreadable; a sub-folder that cannot be listed is
// left out; pictures that cannot be listed give no portraits.

const fs = require('node:fs');
const path = require('node:path');
const { scanAllNotes, scanAttachments } = require('../scanner');
const { parseNote } = require('../frontmatter');
const { nameList, gmAliasList, portraitBasename, strippedLines, noteSecretNames, unmaskedNameUnread, gmAliasKey } = require('../processor');
const { canonicalNfc, nfcLookupTable } = require('../unicode');
const { readSettings } = require('../settings/read');
const { readerFrom } = require('../vault-reader');
const { HEADING_LINE } = require('./plan-text');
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
// "# Marcus Hale", and the players' screen put them up as "someone"); '' when it has neither. Only the text before any
// gm-only fence is read, as the player site leaves it by the publisher's own strip chain (#969: a `# Count Varga` in a
// spoiler block or a comment is no name for the players' screen; a `> # heading` in a callout never matches below),
// and a heading's markup is dropped (`# **Viscount X**`, `# [[A|B]]`).
// A sheet's own title is no name (#986): the ttrpg-expert sheets start `# GURPS 4e Character Sheet`. Only "character sheet", or
// "sheet" right after a system name (`D&D 5e Sheet`), so `# Pathfinder Jane` stays a name.
const SHEET_TITLE = /character sheet|\b(?:gurps|d&d|dnd|call of cthulhu|coc|pathfinder|pf2e)\s+(?:\d\S*\s+)?sheet\b/i;
function ownName(fm, body) {
  if (fm && typeof fm.name === 'string' && fm.name.trim()) return fm.name.trim();
  // the whole body as the strip chain leaves it: a heading after a closed gm-only block is the players' (#975)
  const pub = strippedLines(String(body || '').replace(/\r/g, ''), false).lines;
  // the first heading outside a code fence (CodeRabbit: a fenced `# Example` is no name); a fence closes on a bare run
  // of its own marker at least as long as the one that opened it (`~~~html` inside `~~~md` is code)
  let fence = null;
  for (const line of pub) {
    const f = line.match(/^\s*(`{3,}|~{3,})/);
    if (fence) {
      if (f && f[1][0] === fence[0] && f[1].length >= fence.length && !line.slice(f[0].length).trim()) fence = null;
      continue;
    }
    if (f) { fence = f[1]; continue; }
    const m = line.match(/^#[ \t]+(.+?)[ \t#]*$/);
    if (!m) continue;
    // a heading that cleans to nothing (`# %% draft %%`) names nothing: read on
    const name = m[1].replace(/\[\[([^\]|]+)\|([^\]]+)\]\]/g, '$2').replace(/\[\[([^\]]+)\]\]/g, '$1').replace(/[*_`]/g, '').replace(/\s+/g, ' ').trim();
    if (name && !SHEET_TITLE.test(name)) return name;
  }
  return '';
}

// The name a person or place goes up by (cold drive D1): its own (`ownName`), else its file's name as words, as the player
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
function shownName(fm, body, rel) {
  const own = ownName(fm, body);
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

// The heading lines of a body: [{ level, title, start, end }] (start: line of the heading), fences skipped.
function headings(lines) {
  const out = [];
  let fence = null;
  lines.forEach((line, i) => {
    const f = /^\s*(```|~~~)/.exec(line);
    if (f) { fence = fence === null ? f[1] : (fence === f[1] ? null : fence); return; }
    if (fence) return;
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
    if (isLeftOut(rel)) { markExcluded(rel); continue; }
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

  // Resolve order as buildLinkMap: file name stem (non-superseded first, a superseded one redirecting
  // to its superseded_by), vault path, aliases, then gm_aliases.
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
  const byFileLookup = nfcLookupTable(fileKeys, { foldCase: true });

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
    resolve(target) {
      if (target === null || target === undefined) return null;
      const key = keyOf(target);
      if (!key) return null;
      const hit = lookup[key];
      return typeof hit === 'string' ? hit : null;
    },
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
    // heading (`ownName`); '' when it has none or is not a note the reader holds. Worked out once per note.
    nameOf(p) {
      const page = typeof p === 'string' ? byPath.get(p) : null;
      if (!page) return '';
      if (page.shownName === undefined) {
        const title = typeof page.fm.title === 'string' ? page.fm.title.trim() : '';
        const named = typeof page.fm.name === 'string' && page.fm.name.trim();
        const own = named || !title ? ownName(page.fm, page.body) : title;
        page.shownName = own && !title ? fullerName(own, p, page.fm) : own;
      }
      return page.shownName;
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

module.exports = { buildIndex, stemOf, stemName, ownName, shownName };
