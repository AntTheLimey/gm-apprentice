'use strict';

// One page, one verdict — the single answer to "does this file publish, and why?".
//
// The rules used to live inline in build.js: an `isAutoExcluded` closure, a DRAFT
// filter, a `publish: none` filter and a manifest allowlist, each a separate pass.
// Nothing else could ask the question, so `manifest diff`, `doctor --site` and
// `explain` would each have had to re-derive it — and re-derive it slightly
// differently, which is how a tool ends up telling a GM a page will publish and
// then not publishing it. The rules live here now; build.js is just the first
// caller.
//
// `bucket` answers the GM's question (publish / exclude / you decide).
// `publishesPage(verdict)` answers the build's, which is not the same question:
// see the note on PUBLISHED_DECIDE_CODES.
//
// The evaluation order below is not arbitrary: it reproduces the order build.js
// applied its four passes in, because the build's console breakdown ("Auto-excluded
// N prep/draft file(s)", "Excluded N DRAFT entity/entities", "publish: false —
// skipped N file(s)") attributes each dropped page to whichever pass caught it
// first. A page carrying both `publish: false` and `status: planned` was counted as
// auto-excluded, and still is. The order is:
//
//   directory checks → IMAGE_GUIDANCE → NO_TYPE → TABLE_LOG → PREP_TYPE → STORY_COMPANION → DRAFT_EXCLUDED →
//   AUTO_EXCLUDED_* → MANIFEST_EXCLUDED/NEEDS_DECISION → WITHHELD → MANIFEST_UNLISTED →
//   PUBLISH_FALSE/NONE → KEEPER_MAP →
//   SUPERSEDED_NO_TARGET → OK
//
// SUPERSEDED_NO_TARGET sits last, immediately before OK, and that placement is
// load-bearing: it is the one `decide` the build still publishes, so putting it
// ahead of any real exclusion would make a superseded page outrank the manifest
// allowlist or an explicit `publish: false` and reach the site when the old build
// dropped it.
const { publishMode, isWithheld } = require('./processor');
const { storyOwnerPath, isStoryCompanion, matchExcludedDir } = require('./scanner');
const { getCanonStatus } = require('./templates/base');
const { entry } = require('./settings');
const { chapterStatusOf } = require('./shared-lists');
const { canonicalNfc } = require('./unicode');
const { isKeeperMap } = require('./keeper-pictures');

// The values that keep a note off a player site are listed once, in excluding-values.js.
const { AUTO_EXCLUDE_STATUS, AUTO_EXCLUDE_STAGE, AUTO_EXCLUDE_SOURCE, PREP_TYPES, TABLE_LOG_TYPES, DRAFT, ruleValue, hiddenFolderReason } = require('./excluding-values');

// Directories that never publish, whatever the config says. `_templates` is the
// lowercase spelling some vaults use; `personal` holds the GM's own licensed
// reference copies. These are belt-and-braces: a vault's excludeDirs normally
// stops the scanner from ever producing a page here, but `manifest diff` and
// `explain` walk the raw vault and would otherwise offer them as candidates.
const HOUSEKEEPING_DIRS = ['_meta', '_Templates', '_templates'];
const ALWAYS_EXCLUDE_DIRS = [...HOUSEKEEPING_DIRS, 'personal'];

// The notes the plugin itself writes into `_meta/` (the scaffold, the settings and the manifest): the one list of them.
// A note the GM put there, or typed "meta", is a campaign note like any other.
// (Named as a note's vault path is, without the .md.)
const PLUGIN_META_NOTES = ['index', 'entity-types', 'relationship-types', 'vault-config', 'vault-notes', 'publish-manifest'];
const LOWER_TEMPLATE_DIRS = ['_templates'];   // folder names are read in any case, as the scanner reads them

// The plugin's own housekeeping notes: any file in a templates folder (at any depth), and the files in
// PLUGIN_META_NOTES directly under `_meta/` while they are still typed "meta" (as the plugin writes them). They hold
// no campaign secret, so their names are not names a site link must avoid. Everything else stays a hidden name,
// whatever folder or type it has: the "personal" folder (the GM's own reference copies), a campaign note moved into
// `_meta` or written over one of the plugin's files there, a note typed "meta" by mistake. A note that names secrets
// of its own (withheld, gm_aliases, unmasked_name) or says publish: false is never housekeeping.
function hasEntries(value) {
  if (Array.isArray(value)) return value.some((v) => v != null && String(v).trim() !== '');
  return value != null && String(value).trim() !== '';
}
function isHousekeepingNote(vaultPath, frontmatter) {
  const fm = frontmatter || {};
  if (fm.withheld === true || fm.withheld === 'true' || hasEntries(fm.gm_aliases) || hasEntries(fm.unmasked_name)) return false;
  if (fm.publish === false || fm.publish === 'false') return false;
  const parts = String(vaultPath == null ? '' : vaultPath).replace(/\\/g, '/').split('/');
  if (parts.slice(0, -1).some((part) => LOWER_TEMPLATE_DIRS.includes(part.toLowerCase()))) return true;
  const typedMeta = fm.type == null || String(fm.type).trim().toLowerCase() === 'meta';
  return parts.length === 2 && parts[0].toLowerCase() === '_meta' && PLUGIN_META_NOTES.includes(parts[1]) && typedMeta;
}

// Trimmed and in lower case, as a status, stage or source is compared: a stray space keeps its meaning.
function lower(value) {
  return String(value == null ? '' : value).trim().toLowerCase();
}

// Which frontmatter field marks this file as prep, or null. Exported because
// build.js still reports "Auto-excluded N prep/draft file(s)" as its own line and
// needs to count the pages a manifest entry later re-included.
function autoExcludeCode(frontmatter) {
  const fm = frontmatter || {};
  // ruleValue: a list typed where one value belongs is read as the item that excludes.
  if (AUTO_EXCLUDE_STATUS.has(lower(ruleValue('status', fm.status)))) return 'AUTO_EXCLUDED_STATUS';
  if (AUTO_EXCLUDE_STAGE.has(lower(ruleValue('stage', fm.stage)))) return 'AUTO_EXCLUDED_STAGE';
  if (AUTO_EXCLUDE_SOURCE.has(lower(ruleValue('source', fm.source)))) return 'AUTO_EXCLUDED_SOURCE';
  return null;
}

function autoExcludeReason(code, frontmatter) {
  const field = { AUTO_EXCLUDED_STATUS: 'status', AUTO_EXCLUDED_STAGE: 'stage', AUTO_EXCLUDED_SOURCE: 'source' }[code];
  return `${field}: ${lower(ruleValue(field, frontmatter[field]))}`;
}

// The first path segment (excluding the filename) that names an always-excluded
// directory, as written in the path. Segment equality, not prefix matching — `_metadata/` is a normal folder.
// Case does not matter, as the scanner's folder tests do not: on a case-insensitive disk `_META/` is `_meta/`.
const LOWER_ALWAYS_EXCLUDE_DIRS = ALWAYS_EXCLUDE_DIRS.map((d) => d.toLowerCase());
function alwaysExcludedSegment(rel) {
  const segments = String(rel == null ? '' : rel).split('/');
  segments.pop();
  return segments.find((s) => LOWER_ALWAYS_EXCLUDE_DIRS.includes(s.toLowerCase())) || null;
}

// The Image Guidance note (the note `vault.images.guidance` names) holds the GM's directions for pictures. It is never
// published, whatever its frontmatter says: a GM writing it by hand may leave out `publish: false`. The path comes from
// publishConfig.imageGuidance (loadPublishConfig sets it), else the setting's default. Compared as the scanner compares
// folders: slashes either way, letter case and spaces around the path do not matter.
const vaultPathKey = (p) => canonicalNfc(String(p == null ? '' : p).trim().replace(/\\/g, '/').replace(/^(?:\.\/|\/)+/, '')).toLowerCase();
function isImageGuidance(rel, publishConfig) {
  const written = publishConfig && publishConfig.imageGuidance != null ? String(publishConfig.imageGuidance).trim() : '';
  const named = written || entry('vault.images.guidance').default;
  return vaultPathKey(rel) === vaultPathKey(named);
}

// Manifest sections are arrays; a page-by-page `includes()` would be quadratic on a
// large vault. Index each manifest object once and hang the index off it.
const manifestIndexes = new WeakMap();
function indexOf(manifest) {
  let idx = manifestIndexes.get(manifest);
  if (!idx) {
    idx = {
      publishing: new Set(manifest.publishing || []),
      excluded: new Set(manifest.excluded || []),
      needsDecision: new Set(manifest.needsDecision || []),
    };
    manifestIndexes.set(manifest, idx);
  }
  return idx;
}

// The PC page a `<Name>_Story.md` file belongs to, or null. Mirrors the condition
// pairStoryFiles splices on: same directory, stem minus the `_Story` suffix, and a
// scanned page there whose type is `pc`. `pageIndex` is a Map of vault-relative
// path to scanner page; without one there is nothing to resolve against and every
// story file falls through to the normal chain.
function storyCompanionPc(rel, pageIndex) {
  const owner = storyOwnerPath(rel);
  if (!pageIndex || owner === null) return null;
  const pc = pageIndex.get(owner);
  const story = pageIndex.get(String(rel));
  return pc && isStoryCompanion(pc.frontmatter, story ? story.frontmatter : { type: 'story' }) ? pc : null;
}

/**
 * Classify one file.
 *
 * @param {object} page A scanner page ({frontmatter, sourcePath, outputPath}), or —
 *   for a file the scanner never produced — {rel, frontmatter: null}.
 * @param {object} options
 * @param {string} options.rel Vault-relative posix path, NFC-canonicalized.
 * @param {object} options.publishConfig loadPublishConfig() output (exclude_drafts).
 * @param {object|null} options.manifest loadManifest() output, or null.
 * @param {boolean} [options.folderMapped=true] False for a file whose directory is
 *   absent from folderMap, which is why the scanner produced no page for it.
 * @param {Map<string,object>} [options.pageIndex] Vault-relative path to scanner
 *   page. Only needed to recognise a PC's story companion; omit it and story files
 *   are classified as ordinary pages.
 * @returns {{bucket:'publish'|'exclude'|'decide', code:string, reason:string,
 *   outputPath:string|null}}
 */
function decidePage(page, options) {
  const opts = options || {};
  const rel = opts.rel;
  const publishConfig = opts.publishConfig || {};
  const manifest = opts.manifest || null;
  const folderMapped = opts.folderMapped !== false;
  const frontmatter = (page && page.frontmatter) || null;
  const outputPath = (page && page.outputPath) || null;
  const verdict = (bucket, code, reason) => ({ bucket, code, reason, outputPath });

  const excludedDir = alwaysExcludedSegment(rel);
  if (excludedDir) return verdict('exclude', 'DIR_ALWAYS_EXCLUDED', `in ${excludedDir}/ — never published`);
  if (isImageGuidance(rel, publishConfig)) return verdict('exclude', 'IMAGE_GUIDANCE', 'the Image Guidance note is never published');
  // A file the site cannot make a page of needs the GM's decision, unless the publish list already records it as
  // excluded: then the GM has decided, and it is counted with the excluded (#793). The code still says why.
  const listedExcluded = !!(manifest && indexOf(manifest).excluded.has(rel));
  const unpaged = (code, why) => (listedExcluded
    ? verdict('exclude', code, `${why}; publish list: excluded`)
    : verdict('decide', code, why));
  if (!folderMapped) return unpaged('DIR_UNMAPPED', 'its folder is not in player_site.folder_map');
  if (!frontmatter || !frontmatter.type) return unpaged('NO_TYPE', 'no `type:` in frontmatter');
  // A Table Log holds foes' numbers, unmasked names and the GM's vitals: it is never a player page, whatever its
  // `publish:` says or a publish list holds (a hand-written one may have no `publish:` at all). The GM site pages it.
  if (TABLE_LOG_TYPES.has(lower(ruleValue('type', frontmatter.type)))) {
    return verdict('exclude', 'TABLE_LOG', 'a Table Log never publishes to the player site');
  }
  // Scenes and session Plans are prep by type: no status, publish list entry or setting puts them on the player site.
  if (PREP_TYPES.has(lower(ruleValue('type', frontmatter.type)))) {
    return verdict('exclude', 'PREP_TYPE', 'prep: scenes and Plans stay off the player site');
  }

  // A PC's story companion has no page of its own: the scanner folds it into the
  // PC (pairStoryFiles) and drops it from the page list, so the build never asks
  // about it. Anything walking the raw vault does, and "does not publish" would be
  // the wrong answer — the content is on the site, at the PC's URL.
  const storyPc = storyCompanionPc(rel, opts.pageIndex);
  if (storyPc) {
    // outputPath is null rather than the story file's own scanner path: no such page
    // is ever built, and handing a caller a URL the site does not serve is worse than
    // handing it nothing. The PC's page is the destination; `explain` resolves it
    // through storyCompanionPc.
    return {
      bucket: 'publish',
      code: 'STORY_COMPANION',
      reason: `merged into ${storyPc.displayTitle || storyPc.title}'s page`,
      outputPath: null,
    };
  }

  const index = manifest ? indexOf(manifest) : null;
  const listedForPublish = !!(index && index.publishing.has(rel));

  if (publishConfig.exclude_drafts && getCanonStatus(frontmatter) === DRAFT) {
    return verdict('exclude', 'DRAFT_EXCLUDED', 'canon_status: DRAFT and exclude_drafts is on');
  }

  // A chapter note the Story reads as planned (chapter pages): its chapter shows nowhere on the player site, so neither
  // does the note, whatever the publish list says. Read as the Story reads it, so the two always agree.
  if (frontmatter.type === 'chapter' && chapterStatusOf(ruleValue('status', frontmatter.status)) === 'planned') {
    return verdict('exclude', 'AUTO_EXCLUDED_STATUS', 'status: planned');
  }

  // The prep-state heuristics, overridden by an explicit publish list Publishing entry.
  if (!listedForPublish) {
    const auto = autoExcludeCode(frontmatter);
    if (auto) return verdict('exclude', auto, autoExcludeReason(auto, frontmatter));
  }

  // The publish list is an allowlist. A listed page falls through
  // rather than returning: `publish: false` still has to be honoured below.
  if (manifest && !listedForPublish) {
    if (index.excluded.has(rel)) return verdict('exclude', 'MANIFEST_EXCLUDED', 'publish list: excluded');
    if (index.needsDecision.has(rel)) return verdict('decide', 'MANIFEST_NEEDS_DECISION', 'publish list: needs a decision');
  }

  // A note whose own name is a secret (a cult the players have not heard of, a room they have
  // not found) publishes only when the publish list says so: a reveal puts it there (#619).
  // With no list it would otherwise publish, and the site would give the secret a page. A note that
  // also says `publish: false` keeps that answer below.
  if (!listedForPublish && isWithheld(frontmatter) && publishMode(frontmatter) !== 'none') return verdict('exclude', 'WITHHELD', 'withheld: true');

  if (manifest && !listedForPublish) {
    return verdict('decide', 'MANIFEST_UNLISTED', 'not on the publish list');
  }

  // `publish: false` is an instruction, not a heuristic — honoured always,
  // and never overridden by a manifest entry.
  if (publishMode(frontmatter) === 'none') {
    return frontmatter.publish === 'none'
      ? verdict('exclude', 'PUBLISH_NONE', 'publish: none')
      : verdict('exclude', 'PUBLISH_FALSE', 'publish: false');
  }

  // A GM half (a `player_version`, `keeper_overlay`, or a "(GM)" name) or a GM-only map is the Keeper's map whatever its
  // `publish:` says: the player site never gives it a page. The GM site shows it (decideGmPage).
  if (!opts.keeperMapsShow && isKeeperMap(frontmatter, rel)) {
    return verdict('exclude', 'KEEPER_MAP', 'a GM map (player_version, keeper_overlay or a "(GM)" name) never publishes to the player site');
  }

  // Ambiguous, not withheld: the page publishes, and the GM is asked which entity
  // replaced it so the link map can redirect. Last, so it can never outrank a real
  // exclusion.
  if (getCanonStatus(frontmatter) === 'SUPERSEDED' && !frontmatter.superseded_by) {
    return verdict('decide', 'SUPERSEDED_NO_TARGET', 'canon_status: SUPERSEDED with no superseded_by');
  }

  return verdict('publish', 'OK', listedForPublish ? 'publish list: publishing' : 'no publish list: publishing');
}

// The one `decide` code the build still emits a page for. A `decide` verdict
// usually means the file is being withheld until the GM classifies it, but
// SUPERSEDED_NO_TARGET asks for a successor reference, not for the page to
// disappear — dropping it would break every link that still names the old entity.
const PUBLISHED_DECIDE_CODES = new Set(['SUPERSEDED_NO_TARGET']);

function publishesPage(verdict) {
  return verdict.bucket === 'publish' || PUBLISHED_DECIDE_CODES.has(verdict.code);
}

// The codes for a whole note the player site holds back and the GM site can show (the `notes` switch).
const NOTE_CODES = new Set([
  'DRAFT_EXCLUDED', 'AUTO_EXCLUDED_STATUS', 'AUTO_EXCLUDED_STAGE', 'AUTO_EXCLUDED_SOURCE',
  'PREP_TYPE', 'MANIFEST_EXCLUDED', 'MANIFEST_NEEDS_DECISION', 'MANIFEST_UNLISTED',
  'WITHHELD', 'PUBLISH_FALSE', 'PUBLISH_NONE', 'TABLE_LOG',
]);

// A session's play records, either spelling of each type: its Play Notes, and a table assistant's export filed as
// its own Export note (#691), and the Table Log the run sheet or the GM files. The GM site always pages them. On the
// player site a Table Log never publishes (TABLE_LOG); Play Notes and an Export stay off only by `publish: false`
// (as their writers file them) or a publish list that leaves them out.
const PLAY_RECORD_TYPES = new Set(['session-play-notes', 'session_play_notes', 'session-export', 'session_export',
  'session-table-log', 'session_table_log']);
function isPlayRecord(frontmatter) {
  // Any case, as decidePage reads a type (TABLE_LOG among them), so the two rules agree.
  return !!frontmatter && PLAY_RECORD_TYPES.has(lower(ruleValue('type', frontmatter.type)));
}

// The GM site's verdict for one page. `options` is decidePage's plus `show` (a Set of the kinds the GM
// site shows), `hiddenFolders` (the player site's hide.folders) and `playerConfig` (the player site's
// publishConfig: the `player` verdict is decided against the real player site, not the GM site's twins).
// Every verdict carries `.player`, the verdict the player site gives the page.
function decideGmPage(page, options) {
  const opts = options || {};
  if (!opts.playerConfig) throw new Error('decideGmPage needs the player site\'s config (options.playerConfig)');
  const show = opts.show || new Set();
  const withPlayer = (v) => ({ ...v, player: v });

  const rel = opts.rel;
  // A never-shown folder: the player site's own verdict is the verdict, whatever the GM site shows.
  if (alwaysExcludedSegment(rel)) return withPlayer(decidePage(page, { ...opts, publishConfig: opts.playerConfig }));

  const outputPath = (page && page.outputPath) || null;
  // A session's play records always get a page here, whatever the notes switch says: its Story page links them.
  const playNotes = isPlayRecord(page && (page.sourceFrontmatter || page.frontmatter));
  const folder = matchExcludedDir(String(rel == null ? '' : rel), opts.hiddenFolders);
  if (folder !== undefined) {
    const publishConfig = opts.playerConfig;
    const player = {
      bucket: 'exclude',
      code: 'DIR_CONFIG_EXCLUDED',
      reason: hiddenFolderReason(folder, 'player_site.hide.folders'),
      outputPath,
    };
    if (!show.has('notes') && !playNotes) return withPlayer(player);
    return { bucket: 'publish', code: 'GM_SHOWN', reason: `hide.folders: ${folder}`, outputPath, player };
  }

  const player = decidePage(page, { ...opts, publishConfig: opts.playerConfig });
  if (player.code === 'KEEPER_MAP') {
    // The GM's own map: on the GM site it is judged as any other note is.
    const asNote = decidePage(page, { ...opts, publishConfig: opts.playerConfig, keeperMapsShow: true });
    if (publishesPage(asNote)) return { bucket: 'publish', code: 'GM_SHOWN', reason: player.reason, outputPath: asNote.outputPath, player };
    if (NOTE_CODES.has(asNote.code) && (show.has('notes') || playNotes)) {
      return { bucket: 'publish', code: 'GM_SHOWN', reason: asNote.reason, outputPath: asNote.outputPath, player };
    }
    return { ...asNote, player };
  }
  if (publishesPage(player)) return { ...player, player };
  if (NOTE_CODES.has(player.code) && (show.has('notes') || playNotes)) {
    return { bucket: 'publish', code: 'GM_SHOWN', reason: player.reason, outputPath: player.outputPath, player };
  }
  return { ...player, player };
}

module.exports = {
  decidePage,
  decideGmPage,
  isPlayRecord,
  NOTE_CODES,
  storyCompanionPc,
  publishesPage,
  autoExcludeCode,
  ALWAYS_EXCLUDE_DIRS,
  alwaysExcludedSegment,
  HOUSEKEEPING_DIRS,
  isHousekeepingNote,
  isImageGuidance,
  AUTO_EXCLUDE_STATUS,
  AUTO_EXCLUDE_STAGE,
  AUTO_EXCLUDE_SOURCE,
  PREP_TYPES,
};
