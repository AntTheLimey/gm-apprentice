const path = require('path');
const { parseNote, cutValueComments, commentFields } = require('./frontmatter');
const { shapeFrontmatter } = require('./frontmatter-shape');
const { getCanonStatus } = require('./templates/base');
const { canonicalNfc, nfcLookupTable } = require('./unicode');
const { linkText, labelsForLinks } = require('./wikilink');
const { entry, nameIn, fileLabel } = require('./settings');
const { WRAP_UP_TYPES } = require('./shared-lists');
const { readerFrom, readError } = require('./vault-reader');
const { publishMode } = require('./processor');
const { isAgentFile } = require('./agent-files');

// Note types whose folder the site leaves unmapped by design, so the scanner does not warn that they will not publish.
const QUIET_UNMAPPED_TYPES = new Set(['adventure-brief']);

// A listing or a read through `rd`, with a failure named by its vault-relative path.
function listing(rd, vaultPath, dir) {
  try { return rd.readdir(dir); } catch (err) { throw readError(toPosix(path.relative(vaultPath, dir)) || '.', err); }
}
function reading(rd, vaultPath, file) {
  try { return rd.readFile(file); } catch (err) { throw readError(toPosix(path.relative(vaultPath, file)), err); }
}

function slugify(name) {
  const slug = name
    // Decompose accented characters (NFD) and drop the resulting combining marks (#139)
    // so "González" slugifies to "gonzalez" instead of falling through to the
    // catch-all replace and turning each accent into a stray hyphen ("gonz-lez"). Also
    // makes NFC- and NFD-typed filenames — which look identical but differ byte-for-byte
    // — produce the same slug regardless of which normal form the source file used.
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/['']/g, '')
    .replace(/&/g, 'and')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
  return slug || 'untitled';
}

// The key a PC's live state (current HP/SAN, loadouts, the party board, flush) is stored
// under. A PC note's `live_key` pins it; with none it is the slug of the filename, as it
// always was. A rename writes `live_key`, so the state stays with the character. Every
// place that derives or matches this key goes through here.
function pcLiveKey(frontmatter, title) {
  const pinned = frontmatter && typeof frontmatter.live_key === 'string' ? frontmatter.live_key.trim() : '';
  return slugify(pinned || title);
}

function toPosix(p) {
  return p.split(path.sep).join('/');
}

// exclude_dirs entries are already normalized (slashes, leading "./", trailing "/",
// absolute→vault-relative) by config.js's loadPublishConfig before they reach here — but
// case is not, deliberately: a GM's own casing survives dedup for display. Matching must
// still be case-insensitive, because the filesystem the scanner walks may or may not be
// (macOS/Windows: case-insensitive by default; Linux: case-sensitive). Without this, a
// hiding-list entry spelled "GM" and another spelled "gm" collapse
// to one surviving spelling in the list, and whichever one wins case-sensitively matches
// the on-disk folder on macOS but silently fails to exclude it on Linux.
// Returns the excludeDirs entry that matched relPath (in its own configured casing, for
// display — "in NPCs/Hidden/ — listed in excludeDirs" should show the GM's own spelling),
// or undefined if none matched. dirIsExcluded is this with only the boolean kept.
function matchExcludedDir(relPath, excludeDirs) {
  if (!Array.isArray(excludeDirs) || excludeDirs.length === 0) return undefined;
  const lower = relPath.toLowerCase();
  return excludeDirs.find((ex) => {
    const exLower = String(ex).toLowerCase();
    return lower === exLower || lower.startsWith(exLower + '/');
  });
}

function dirIsExcluded(relPath, excludeDirs) {
  return matchExcludedDir(relPath, excludeDirs) !== undefined;
}

// The folder_map entry a vault folder is published by: [its vault folder, its address], the longest that holds it,
// or null when none does.
function folderMapEntry(vaultRelPath, folderMap) {
  const rel = toPosix(vaultRelPath);
  const entries = Object.entries(folderMap).sort(([a], [b]) => b.length - a.length);
  return entries.find(([vaultDir]) => rel === vaultDir || rel.startsWith(vaultDir + '/')) || null;
}

function mapFolder(vaultRelPath, folderMap) {
  const entry = folderMapEntry(vaultRelPath, folderMap);
  return entry ? entry[1] + toPosix(vaultRelPath).substring(entry[0].length) : null;
}

// The walk, and everything it learned — including the two classes of file it could
// NOT turn into a page. scanVault() prints those as warnings and throws the detail
// away; `manifest diff`, `doctor --site` and `explain` need the detail itself, so
// the walk reports and the printing lives one level up.
// `quiet` skips the one warning printed during the walk (a page-slug collision) for a
// caller that only needs the pages and will have the build report it.
function scanVaultReport(config, { quiet = false, deps } = {}) {
  const rd = readerFrom(deps);
  const { vaultPath, excludeDirs, folderMap } = config;
  const pages = [];
  // Vault-relative paths of .md files carrying no `type:`. They never publish,
  // and skipping them in silence is how a GM ends up hunting for a note that
  // was never going to appear.
  const untyped = [];
  // Vault-relative paths of .md files with no `type:` that say `publish: false` (or `none`).
  // The GM already answered for them, so they are counted, not reported as a fault.
  const neverPublish = [];
  // Directories holding typed pages that no folderMap entry covers, in first-seen
  // order, each with the number of pages it silently swallowed.
  const unmapped = [];
  const unmappedByDir = new Map();
  // .md files gray-matter could not parse at all (bad YAML, an unterminated quoted
  // scalar, …). Distinct from `untyped`: those parse fine and simply lack `type:`.
  // A malformed file never produced frontmatter to inspect, so it belongs in its
  // own bucket rather than silently vanishing — `doctor --site` and `explain` need
  // to say the file itself is broken, not "no type:".
  const malformed = [];
  // Frontmatter values of the wrong type, in notes with a `type:`: { rel, field, problem }.
  // Each was put into shape or left unread, so the build goes on; the GM is told.
  const mistyped = [];
  // Output path -> the vault-relative source that first claimed it. Stripping combining
  // marks (#139) collapses names that used to slug apart ("Renée"/"Renee" both give
  // renee.html), and the later page silently overwrites the earlier one on disk.
  const claimedOutputPaths = new Map();

  function walk(dir) {
    const entries = listing(rd, vaultPath, dir);
    for (const entry of entries) {
      const fullPath = path.join(dir, entry.name);
      const relPath = toPosix(path.relative(vaultPath, fullPath));

      if (entry.isDirectory()) {
        if (dirIsExcluded(relPath, excludeDirs) || entry.name.startsWith('.')) continue;
        walk(fullPath);
      } else if (entry.name.endsWith('.md')) {
        if (isAgentFile(relPath)) continue;   // the vault agent's instructions: not a note
        const raw = reading(rd, vaultPath, fullPath);
        let frontmatter, content;
        try {
          ({ data: frontmatter, content } = parseNote(raw));
        } catch (e) {
          malformed.push({ rel: relPath, fullPath, message: e.message });
          continue;
        }
        // Read before the cut removes them: the note-faults audit reports a stray `%%`, or a
        // comment or hidden block never closed, in a value.
        const commentValues = raw.includes('%%') || raw.includes('<!--') ? commentFields(frontmatter) : [];
        frontmatter = cutValueComments(frontmatter);
        // A value of the wrong type in a field read as text or as a list (frontmatter-shape.js).
        const shaped = shapeFrontmatter(frontmatter);
        frontmatter = shaped.frontmatter;

        // Said for a note the site reads, and for a `type:` that could not be read at all.
        for (const { field, problem } of shaped.wrong) {
          if (frontmatter.type || field === 'type') mistyped.push({ rel: relPath, field, problem });
        }
        if (!frontmatter.type) { // skip files without typed frontmatter
          (publishMode(frontmatter) === 'none' ? neverPublish : untyped).push(relPath);
          continue;
        }

        const dirRel = path.relative(vaultPath, dir);
        const outputDir = mapFolder(dirRel, folderMap);
        if (!outputDir && dirRel !== '') {
          // The Midwife's adventure brief (Adventures/<Name>/) stays off the site until the GM maps its folder (#678),
          // so it is not a page the GM is told will not publish: only other notes there are (issue 839).
          if (QUIET_UNMAPPED_TYPES.has(String(frontmatter.type).trim().toLowerCase())) continue;
          const dirKey = toPosix(dirRel);
          let entry = unmappedByDir.get(dirKey);
          if (!entry) {
            entry = { dir: dirKey, typedFileCount: 0 };
            unmappedByDir.set(dirKey, entry);
            unmapped.push(entry);
          }
          entry.typedFileCount++;
          continue;
        }

        const baseName = path.basename(entry.name, '.md');
        const displayTitle = displayTitleOf(frontmatter, baseName);
        const slug = slugify(baseName);
        const outputPath = outputDir
          ? outputDir + '/' + slug + '.html'
          : slug + '.html';

        if (claimedOutputPaths.has(outputPath)) {
          if (!quiet) console.warn(
            `scanner: page slug collision — "${outputPath}" is produced by both ` +
            `"${claimedOutputPaths.get(outputPath)}" and "${relPath}". The latter will be used. ` +
            `Rename one of the files so they slugify apart.`
          );
        } else {
          claimedOutputPaths.set(outputPath, relPath);
        }

        pages.push({
          sourcePath: fullPath,
          // Vault-relative path without `.md`: the target of an Obsidian path
          // link (`[[Locations/Drageby]]`), which names one page when two
          // folders hold a note of the same name.
          vaultPath: relPath.replace(/\.md$/i, ''),
          title: baseName,
          displayTitle,
          slug,
          outputPath,
          outputDir: outputDir || '',
          frontmatter,
          markdown: content,
          ...(commentValues.length > 0 ? { commentValues } : {}),
        });
      }
    }
  }

  walk(vaultPath);
  return { pages, untyped, neverPublish, unmapped, malformed, mistyped, vaultPath };
}

// The build's entry point: the pages, with the three "could not publish this"
// classes reported to the console rather than returned.
function scanVault(config, opts = {}) {
  return warnScanReport(scanVaultReport(config, opts));
}

const MISTYPED_SHOWN = 10;

// Prints what the walk could not publish and hands back the pages. The build keeps
// the report too, to repeat the unparseable files where the GM reads (#287).
function warnScanReport(report) {
  const { pages, untyped, neverPublish = [], unmapped, malformed, mistyped = [], vaultPath } = report;
  // The messages name a setting, and the file, as this vault's file writes them.
  const folderMapName = nameIn('player_site.folder_map');
  const hideFoldersName = nameIn('player_site.hide.folders');
  for (const { fullPath, message } of malformed) {
    console.warn(`scanner: skipping ${fullPath} — malformed frontmatter: ${message}`);
  }
  for (const { rel, field, problem } of mistyped.slice(0, MISTYPED_SHOWN)) {
    console.warn(`scanner: ${rel} — ${field}: ${problem}.`);
  }
  if (mistyped.length > MISTYPED_SHOWN) {
    console.warn(`scanner: and ${mistyped.length - MISTYPED_SHOWN} more frontmatter value(s) of the wrong type.`);
  }
  for (const { dir } of unmapped) {
    console.warn(`scanner: skipping "${dir}" — not in ${folderMapName}; typed pages inside will not publish. Add it to ${folderMapName} in ${fileLabel()} to publish, or to ${hideFoldersName} to silence this warning.`);
  }
  if (untyped.length > 0) {
    const shown = untyped.slice(0, 5).join(', ');
    const more = untyped.length > 5 ? ` (+${untyped.length - 5} more)` : '';
    console.warn(
      `scanner: skipped ${untyped.length} file(s) with no \`type:\` in frontmatter — ` +
      `they will not publish: ${shown}${more}. Add \`type:\` to publish them, mark a note ` +
      `\`publish: false\` (\`manifest never-publish --untyped\` marks them all), or list ` +
      `their folder in ${hideFoldersName} (${fileLabel()}) to silence this.`
    );
  }
  if (neverPublish.length > 0) {
    console.log(`scanner: ${neverPublish.length} note(s) with no \`type:\` marked publish: false, left out.`);
  }
  return pages;
}

// Titles/aliases in, output paths out. Keys are canonicalized to NFC (#139) and the table is
// wrapped so lookups canonicalize too: the wikilink text a GM types inside a note and the
// filename it names are authored in different apps and routinely disagree on normal form,
// which used to render the link as plain text with no warning. Values — the output paths —
// are stored exactly as given; nothing here rewrites an emitted path or URL.
// The three kinds of name a `[[link]]` reaches a page by, NFC. buildLinkMap keys on
// these and nothing else, and session-hub.js pairs a session index with its Wrap-Up
// through linkKeys, so a pairing link resolves exactly as the same link in a page body.
// A page's display title: its `title:` (a YAML number, `title: 1984`, is the title as a string; a labelled link
// prints its label wherever the title goes, wikilink.js), else the file name with `_` as spaces.
// A map (`doc_type: map`) with no `title:` is titled by its `name:`, the name its place's Maps list shows.
function displayTitleOf(frontmatter, baseName) {
  const fm = frontmatter || {};
  const isMap = String(fm.doc_type || '').trim().toLowerCase() === 'map';
  const t = fm.title || (isMap && typeof fm.name === 'string' ? fm.name.trim() : '');
  return (t ? labelsForLinks(String(t)) : '') || String(baseName).replace(/_/g, ' ');
}

function titleKey(page) { return canonicalNfc(page.title); }
function pathKey(page) { return page.vaultPath ? canonicalNfc(page.vaultPath) : null; }
function aliasKeys(page) {
  const aliases = page.frontmatter && page.frontmatter.aliases;
  return Array.isArray(aliases) ? aliases.map(canonicalNfc) : [];
}
function linkKeys(page) {
  return [titleKey(page), pathKey(page), ...aliasKeys(page)].filter(Boolean);
}

function buildLinkMap(pages) {
  // No prototype: a note called `constructor` or `__proto__` is a name like any other, and a
  // link to a name with no note finds nothing (not an inherited function).
  const map = Object.create(null);

  // Pass 1: add all canonical titles (non-superseded first so they claim their own names)
  for (const page of pages) {
    if (getCanonStatus(page.frontmatter) !== 'SUPERSEDED') {
      map[titleKey(page)] = page.outputPath;
    }
  }

  // Pass 2: add superseded titles, redirecting to their superseded_by target if possible
  for (const page of pages) {
    if (getCanonStatus(page.frontmatter) === 'SUPERSEDED') {
      const title = titleKey(page);
      if (title in map) continue;
      const supersededBy = page.frontmatter.superseded_by;
      if (supersededBy) {
        const targetName = canonicalNfc(linkText(supersededBy).key.trim());
        map[title] = map[targetName] || page.outputPath;
      } else {
        map[title] = page.outputPath;
      }
    }
  }

  // Pass 3: add vault paths (`[[Folder/Name]]`). A path names exactly one file, so it
  // goes in before aliases: an alias spelled like a path must not claim it. Titles can't
  // contain `/`, so none of these collide with pass 1.
  for (const page of pages) {
    const key = pathKey(page);
    if (key && !(key in map)) map[key] = page.outputPath;
  }

  // Pass 4: add aliases (only if not already claimed by a canonical title or path)
  for (const page of pages) {
    for (const key of aliasKeys(page)) {
      if (!(key in map)) {
        map[key] = page.outputPath;
      }
    }
  }

  // Links are followed as Obsidian follows them, letter case aside (#790).
  return nfcLookupTable(map, { foldCase: true });
}

// The interactive maps among the attachments: `.html` pages (maps, 1.14.0), scanned apart from the pictures so that no
// `![[plan.html]]` embed ever reads one as a picture.
const MAP_PAGE = /\.html?$/i;

// `keepClashes` (the leak gate): a map page name two files share keeps both, as `all` on its entry, rather than none.
// scanAttachments' tables -> the map page names two files in the pictures folder share (refused).
const CLASHED = new WeakMap();

function scanAttachments(config, deps, kinds, { keepClashes = false } = {}) {
  const rd = readerFrom(deps);
  const { vaultPath, attachmentsDir, excludeDirs } = config;
  const attachmentsPath = path.join(vaultPath, attachmentsDir || entry('vault.attachments').default);
  const map = Object.create(null);

  // Wrapped on this path too: the returned type must not depend on whether _attachments/ exists.
  if (!rd.exists(attachmentsPath)) return nfcLookupTable(map);

  // Same vault-relative exclusion rule scanVaultReport applies to pages (#210): a GM who
  // lists a folder in excludeDirs — including a subfolder of the attachments tree, e.g.
  // "_attachments/gm-maps" — means it in both places. Without this, a GM-only map or
  // hidden-NPC portrait dropped there ships on every build regardless of mode.
  const excludes = Array.isArray(excludeDirs) ? excludeDirs : [];

  // The walk below only tests CHILD directories against excludeDirs — it never checks
  // the attachments root itself, so a GM who excludes the whole attachments folder (e.g.
  // vault settings that give GM-only attachments their own directory and excludes
  // it wholesale) still got every image directly under that root scanned and copied
  // (CodeRabbit review, PR #234). Check the root the same way before ever walking it.
  const attachmentsRootRel = toPosix(path.relative(vaultPath, attachmentsPath));
  if (dirIsExcluded(attachmentsRootRel, excludes)) {
    console.warn(`scanner: attachments root "${attachmentsRootRel}" is listed in ${nameIn('player_site.hide.folders')} — no attachments scanned`);
    return nfcLookupTable(map);
  }

  const IMAGE_EXTS = kinds || /\.(jpe?g|png|webp|gif|svg|avif)$/i;
  const clashed = new Set();

  function walk(dir) {
    const entries = listing(rd, vaultPath, dir);
    for (const entry of entries) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        const relDir = toPosix(path.relative(vaultPath, full));
        if (dirIsExcluded(relDir, excludes) || entry.name.startsWith('.')) continue;
        walk(full);
      } else if (IMAGE_EXTS.test(entry.name)) {
        const relPath = toPosix(path.relative(attachmentsPath, full));
        // Key canonicalized to NFC (#139) so a `portrait:` value or `![[embed]]` typed in the
        // other normal form still finds the file. sourcePath and relPath keep the filesystem's
        // own bytes — they name a real file and become the copied output path.
        const key = canonicalNfc(entry.name);
        if (key in map && kinds === MAP_PAGE) {
          // a map page is opened by its name: two files with one name cannot be told apart, so neither is any map's
          clashed.add(key);
          map[key].all = (map[key].all || [{ sourcePath: map[key].sourcePath, relPath: map[key].relPath }]).concat([{ sourcePath: full, relPath }]);
          continue;
        } else if (key in map) {
          console.warn(
            `scanner: attachment basename collision — "${entry.name}" found at both ` +
            `"${map[key].relPath}" and "${relPath}". The latter will be used.`
          );
        }
        map[key] = {
          sourcePath: full,
          relPath,
        };
      }
    }
  }

  walk(attachmentsPath);
  for (const key of clashed) {
    console.warn(`scanner: two map pages are named "${key}", so no map shows either: give each its own file name`);
    if (!keepClashes) delete map[key];
  }
  const table = nfcLookupTable(map);
  // The refused names, so a page a map names by path never brings a clashed name back (map-pages.js).
  if (clashed.size) CLASHED.set(table, clashed);
  return table;
}

// The entries of a scanAttachments table whose real file is inside the vault: a link that leads out of the vault names a
// file that is none of the vault's. (Map pages are scanned through it: a page is copied whole. A map page may live
// anywhere in the vault, its builder rewriting it in place, with a link to it in the attachments folder.)
function insideVault(table, config) {
  const fs = require('fs');
  const real = (p) => { try { return fs.realpathSync(p); } catch (e) { return null; } };
  const root = real(config.vaultPath);
  const kept = Object.create(null);
  for (const [key, e] of Object.entries(table)) {
    const file = real(e.sourcePath);
    if (root && file && file.startsWith(root.endsWith(path.sep) ? root : root + path.sep)) kept[key] = e;
    else console.warn(`scanner: "${e.relPath}" leads outside the vault, so it is not copied`);
  }
  const out = nfcLookupTable(kept);
  if (CLASHED.has(table)) CLASHED.set(out, CLASHED.get(table));
  return out;
}

// A PC's story is the note beside it named `<PC stem>_Story.md` (and typed
// `character-story`). The one place that convention is written: the pairing below, the
// build's story-companion verdict and the rename answer all go through these.
const STORY_SUFFIX = '_Story.md';
function storyPathOf(pcRel) {
  return String(pcRel).replace(/\.md$/, STORY_SUFFIX);
}
// The PC path a story path would belong to, or null for a path that is not named like one.
function storyOwnerPath(rel) {
  const r = String(rel || '');
  return r.endsWith(STORY_SUFFIX) ? r.slice(0, -STORY_SUFFIX.length) + '.md' : null;
}

// Whether a note beside a PC is hidden as that PC's story: any page the scanner produced
// (so, one with a `type:`) at `<PC>_Story.md` beside a `pc`. The build, the story-companion
// verdict and the rename answer all ask this. (Only a `character-story` also supplies the
// story's text; that is pairStoryFiles's own business.)
function isStoryCompanion(pcFrontmatter, storyFrontmatter) {
  return !!(pcFrontmatter && pcFrontmatter.type === 'pc' && storyFrontmatter && storyFrontmatter.type);
}

function pairStoryFiles(pages, vaultPath, deps) {
  const rd = readerFrom(deps);
  const pcPages = pages.filter(p => p.frontmatter.type === 'pc');
  const storyIndices = new Set();

  for (const pc of pcPages) {
    const pcDir = path.dirname(pc.sourcePath);
    const pcBase = path.basename(pc.sourcePath, '.md');
    const storyPath = path.join(pcDir, pcBase + STORY_SUFFIX);

    const idx = pages.findIndex(p => p.sourcePath === storyPath);
    if (idx !== -1 && isStoryCompanion(pc.frontmatter, pages[idx].frontmatter)) storyIndices.add(idx);

    if (rd.exists(storyPath)) {
      let data, content;
      // A file that cannot be read stops the scan; one that reads but does not parse is skipped, with a warning.
      const text = reading(rd, vaultPath, storyPath);
      try {
        ({ data, content } = parseNote(text));
      } catch (e) {
        console.warn(`scanner: skipping story file ${storyPath} — malformed frontmatter: ${e.message}`);
        continue;
      }
      if (data.type !== 'character-story') continue;
      pc.storyMarkdown = content;
    }
  }

  for (const idx of [...storyIndices].sort((a, b) => b - a)) {
    pages.splice(idx, 1);
  }
}

// Every note in the vault with just its name and frontmatter, ignoring
// excludeDirs, folderMap and `type:` (#212). GM aliases are resolved against
// this, because Obsidian resolves a link to any note in the vault, and a
// GM-only folder the site never scans is the likeliest home for a secret.
const HOUSEKEEPING_TYPE_LINE = /^type[ \t]*:\s*["']?(meta|template)["']?\s*$/m;
// A map (`doc_type: map`): its fields and body are read, for the leak check's Keeper pictures (keeper-pictures.js).
// The key alone is looked for (on a line, or in a one-line flow mapping `{type: document, doc_type: map}`); the parsed,
// trimmed value then decides whether it is a map (a quoted or spaced "map" is one).
const MAP_DOC_LINE = /(?:^|[{,])[ \t]*["']?doc_type["']?[ \t]*:/m;
const SESSION_TYPE_LINE = new RegExp(`^type[ \\t]*:\\s*["']?(session|${[...WRAP_UP_TYPES].join('|')})["']?\\s*$`, 'm');
// A scene and a session Plan: the Story page reads which session a scene was played in, and a scene's picture.
const PREP_TYPE_LINE = /^type[ \t]*:\s*["']?(scene|session-plan)["']?\s*$/m;
// A chapter note is read too: the leak check needs a planned chapter's status even when it has no title: (collect.js).
const CHAPTER_TYPE_LINE = /^type[ \t]*:\s*["']?chapter["']?\s*$/m;
// The Campaign Overview is read too: the build picks the one whose Open Threads go on PC pages (build.js).
const OVERVIEW_TYPE_LINE = /^type[ \t]*:\s*["']?campaign_overview["']?\s*$/im;

function scanAllNotes(vaultPath, deps) {
  const rd = readerFrom(deps);
  const out = [];
  (function walk(dir) {
    // A folder that cannot be listed stops the scan: a quiet return here left its notes out of the audit (#424).
    const entries = listing(rd, vaultPath, dir);
    for (const e of entries) {
      if (e.name.startsWith('.') || e.name === 'node_modules') continue;
      const full = path.join(dir, e.name);
      if (e.isDirectory()) { walk(full); continue; }
      if (!e.isFile() || !e.name.toLowerCase().endsWith('.md')) continue;
      const title = e.name.slice(0, -3);
      let frontmatter = {};
      let body;
      // A note that cannot be read stops the scan; one that reads but does not parse keeps its name below.
      const text = reading(rd, vaultPath, full);
      try {
        // Only a note that declares aliases (or an `unmasked_name`, or is `withheld`, or has a `companion:` value to check)
        // needs its frontmatter parsed — or a session index or Wrap-Up the scan skipped, which session-hub.js still counts when it
        // resolves a pairing link (a same-titled hub elsewhere makes a link ambiguous).
        // A note directly in _meta is read too: its type says whether it is the plugin's own (publish-decision.js).
        // A key written `withheld :` or `"withheld":` is the same key to YAML, so it is looked for so too (#352).
        const inMeta = path.relative(vaultPath, full).split(path.sep)[0] === '_meta';
        // A scene or a session Plan is read too (story-figures.js sceneCandidates), and a scene keeps its body.
        if (inMeta || /^["']?(?:(?:gm_)?aliases|unmasked_name|withheld|companion|title|publish)["']?[ \t]*:/m.test(text) || HOUSEKEEPING_TYPE_LINE.test(text) || SESSION_TYPE_LINE.test(text) || PREP_TYPE_LINE.test(text) || CHAPTER_TYPE_LINE.test(text) || OVERVIEW_TYPE_LINE.test(text) || MAP_DOC_LINE.test(text)) {
          const note = parseNote(text);
          frontmatter = note.data || {};
          if (frontmatter.type === 'scene' || String(frontmatter.doc_type || '').trim().toLowerCase() === 'map') body = note.content;
        }
      } catch (err) {
        // Its name still counts. A secret that silently stops being
        // protected is the one failure that must not be quiet.
        // A key written `"gm_aliases":` or `'unmasked_name':` is the same key to YAML.
        const secretField = (/^["']?(gm_aliases|unmasked_name)["']?[ \t]*:/m.exec(text) || [])[1];
        if (secretField) {
          console.warn(`WARNING: ${path.relative(vaultPath, full)} has ${secretField} but its frontmatter `
            + `can't be read (${err.message.split('\n')[0]}); ${secretField === 'gm_aliases' ? 'those names are NOT hidden' : 'its true name is NOT looked for'} on the site.`);
        }
        if (/^["']?withheld["']?[ \t]*:/m.test(text)) {
          console.warn(`WARNING: ${path.relative(vaultPath, full)} has withheld but its frontmatter `
            + `can't be read (${err.message.split('\n')[0]}); its name is NOT looked for on the site.`);
        }
      }
      out.push({
        title, displayTitle: title.replace(/_/g, ' '), frontmatter, sourcePath: full,
        vaultPath: toPosix(path.relative(vaultPath, full)).replace(/\.md$/i, ''),
        ...(body === undefined ? {} : { body }),
      });
    }
  })(vaultPath);
  return out;
}

module.exports = { CLASHED, MAP_PAGE, insideVault, displayTitleOf, scanAllNotes, slugify, pcLiveKey, storyPathOf, storyOwnerPath, isStoryCompanion, STORY_SUFFIX, scanVault, scanVaultReport, warnScanReport, buildLinkMap, linkKeys, mapFolder, folderMapEntry, scanAttachments, pairStoryFiles, dirIsExcluded, matchExcludedDir };
