const { isCrew } = require('./crew');
const { scopeColorScheme, headScript, storageKey } = require('./color-mode');
const { configureColorMode, configureLinkPreviews, configureConnections, configureCredit, configureExtraStylesheets, configureThemeHooks, EXTRA_CSS_DIR } = require('./templates/base');
const { hasSheetStructure } = require('./templates/sheet-parse');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { withPathNamedPages } = require('./map-pages');
const { MAP_PAGE, insideVault, scanVaultReport, warnScanReport, buildLinkMap, scanAttachments, scanAllNotes, pcLiveKey, STORY_SUFFIX, slugify, folderMapEntry } = require('./scanner');
const { optimizeImages, resolveImageConfig, imageCacheDir, ignoreCacheInGit, detectEncoder, CACHE_FOLDER } = require('./image-optimize');
const { indexTextPath, writeIndexText } = require('./leak-gate/index-text');
const { readStoryAddresses, writeStoryAddresses, movedSessions, sharedSessionNames } = require('./story-addresses');
const { bannerAttachment, oneBanner, resolveBanner, renderBanner, normalizeEntry, defaultAlt, isSvg, bannerSlug, copiedBannerFiles } = require('./banners');
const { pcKeepList, storyMomentsOn, storyPicturesOn, scenePicturesMode, retiredSheetFieldsFor, retiredSheetFieldsMessage } = require('./pc-prose');
const { nameList, gmAliasList, gmAliasRewriter, strippedLines, sectionWithholder, noteFacts, keptFlags, stubCut, stubMarked, hiddenFieldsOf, unstableBodyMarked, unstableSectionsMarked, pcHeadingsUnstable, HEADINGS_UNSTABLE_WARNING, processContent, playerSafeMarkdown, extractSections, filterSections, filterFields, publishedFrontmatter, isGmOnlyEdge, publishMode, keepOnlySections, resolveImageEmbeds, resolveWikiLinks, relativePath, relativeHref, escapeHtml, plainMetaValue, portraitBasename, encodeHref, isWebImageAddress } = require('./processor');
const { pairHubs, isPlayedSession, REGISTRABLE_TYPES } = require('./session-hub');
const { generateNav, pcTemplate, npcTemplate, creatureTemplate, locationTemplate, itemTemplate, factionTemplate, eventTemplate, heritageTemplate, worldDomainTemplate, wikiTemplate, sessionBodyHtml, indexTemplate, landingTemplate, fourOhFourTemplate, DIR_LABELS, getRenderer } = require('./templates/index');
const { noticeText } = require('./notice');
const { parseNote } = require('./frontmatter');
const { mapsOf, MAP_FAULT_WORDS } = require('./maps');
const { placeTree, parentByField } = require('./place-tree');
const { shownFiles } = require('./templates/place-zones');
const { gazetteerTemplate, GAZETTEER_ADDRESS } = require('./templates/gazetteer');
const { noteResolver, isLeftOut } = require('./run-sheet/notes');
const { fontNamesOfFile, licenceOf } = require('./font-names');
const { getsNoPage, decideNoPage, noPageFor, listedOnly } = require('./previews');
const { runSteps } = require('./settings/steps');
const { startNoteAudit, summaryLines, pageText, mainOf, MARK_RE } = require('./note-faults');
const { ignoringMark } = require('./heading-key');
const { linkText, parseWikilink, refTarget } = require('./wikilink');
const { nameIn, fileLabel } = require('./settings');
const { resolveConfig, loadPublishConfig, assertNoStops, vaultRelPath, scanConfigFor, loadVaultConfig, siteOff, outputFolderOf } = require('./config');
const { clipValue, isDressed, skinsCss, fontFamiliesFor } = require('./skins');
const { loadManifest } = require('./manifest');
const { canonicalNfc } = require('./unicode');
const { systemId } = require('./shared-lists');
const { CREW_SCRIPTS, PC_SCRIPTS } = require('./templates/live-mount');
const { real, resolveGmFolder, gmFolderProblem, insideGitWorkTree, gmPage, writeMarker, ROBOTS_TXT } = require('./gm-site');
const { publishView: sharedPublishView } = require('./published-view');
const { overviewView, houseRulesOf, sharedEntries, threadsOnPage, withSharedThreads, pcOwnThreads, newestFirst } = require('./shared-threads');
const { createMarks, markKinds, sanitize, unmark, withoutMarked } = require('./gm-marks');
const { generateThemeCSS, paletteScheme, googleFontNames, FONT_FORMATS, fontOutputPath } = require('./theme');
const fontsLib = require('./fonts');
const { KINDS, parseMoments, momentsHtml } = require('./story-moments');
const { buildStorySpine, probeSpine, chapterShownMarkdown, gmStoryNotes, storyPagesFor, chapterOfSession, chapterMatchesSession, chapterStatus, characterStoryGroup } = require('./story-spine');
const { figureCandidates, pageNames, nameHolders, sceneCandidates } = require('./story-figures');
const { foldPlan, applyFold, isFolded, isFoldedChapterNote, labelFoldedHeadings } = require('./story-fold');
const { storyPage: renderStoryUnit, characterStoryPage } = require('./templates/story');
const { storyLanding } = require('./templates/story-landing');
const { isSessionStory, sessionLines } = require('./story-sessions');
const { backgroundParts } = require('./pc-background');
const { partyDataScript } = require('./party-manifest');
const { boardFor } = require('./party-board-registry');
const { getBoardData } = require('./templates/pc-registry');
const { hasRealKvId, detectInbox, detectStatusBar } = require('./backend-flags');
const { publishesPage, autoExcludeCode, isHousekeepingNote, ALWAYS_EXCLUDE_DIRS } = require('./publish-decision');
const { WORKSPACE_DIRS } = require('./excluding-values');
const { publishedPages } = require('./published-pages');
const { isOutOfPlay } = require('./pc-status');
const { sheetSourceOf } = require('./sheet-source');
const { pcIdentity } = require('./templates/pc-identity');
const { planProps, planStatePictures } = require('./props/plan');
const { propHrefFor, propOutputs, keptCopyOutputs, pathProblem } = require('./props/files');
const { keptRecordPath, readKeptRecord, writeKeptRecord, hashOf } = require('./props/kept-record');
const { HANDS_FILE } = require('./props/hands');
const { styleFontFamilies, FONTS_CSS, BASE_CSS } = require('./props/page');
const { COLLECTION_ADDRESS, COLLECTION_FALLBACK, collectionSettingsOf, placeCollection, propTaken, latestProps, shownRows, containerItems, stateFieldsOfListed } = require('./props/collection');
const { makeProps } = require('./props/make');
const { collectionTemplate } = require('./templates/props-page');

// Where the retired PC roster note's page was (#729); it now sends the reader to the party page.
const OLD_ROSTER_ADDRESS = 'campaign/player-characters.html';

const TOOL_VERSION = require('../package.json').version;

// Run `fn` with the console quiet: the in-memory build prints nothing, and a page rendered a
// second time for the audit must not repeat its warnings.
function quietly(fn) {
  const saved = { log: console.log, warn: console.warn, error: console.error };
  console.log = console.warn = console.error = () => {};
  try { return fn(); } finally { Object.assign(console, saved); }
}

// A frontmatter value with `fn` applied to every string in it, at any depth (the GM build's sanitize and unmark).
function mapStrings(v, fn) {
  if (typeof v === 'string') return fn(v);
  if (Array.isArray(v)) return v.map((x) => mapStrings(x, fn));
  if (v && typeof v === 'object' && !(v instanceof Date)) {
    const out = {};
    for (const [k, x] of Object.entries(v)) out[k] = mapStrings(x, fn);
    return out;
  }
  return v;
}

// Reads a link the GM wrote in a setting (a menu entry's `link`, a banner's `link`), in this order:
//   text starting http:// or https://     an address outside the site, as written
//   the name of a note that has a page     that page (names are matched as the link map matches them)
//   the name of a note with no page        dropped: { kind: 'none' }; the caller warns, and prints nothing
//   anything else                          an address on the site, as written
// The notes with no page are known to the link map itself: the build registers every note's names against it
// (`rememberHiddenNames`), so a caller cannot forget them. A name matches in any letter case, as a wiki-link does;
// a note's file name, title and aliases all count.
// Returns { kind: 'outside' | 'page' | 'site' | 'none', href }.
const HIDDEN_NAMES = new WeakMap();   // link map -> Set of lower-cased names of the notes
const LOWER_KEYS = new WeakMap();     // link map -> Map of lower-cased key -> output path

const foldName = (name) => name.toLowerCase().replace(/_/g, ' ').replace(/\s+/g, ' ').trim();

// A name is folded two ways, and a link is hidden if any of its path segments matches either: the lower-cased name
// (spaces and underscores alike) and the slug the build gives page file names (so hyphens count too).
const HIDDEN_SLUGS = new WeakMap();   // link map -> Set of slugs of the notes' names

function rememberHiddenNames(linkMap, notes) {
  const names = new Set();
  const slugs = new Set();
  for (const note of notes) {
    const fm = note.frontmatter || {};
    const vaultPath = String(note.vaultPath).replace(/\\/g, '/');
    // The plugin's own housekeeping notes hold no secret, and a link may carry their names (an index.html address).
    if (isHousekeepingNote(vaultPath, fm)) continue;
    const all = [path.posix.basename(vaultPath), vaultPath, note.displayTitle, typeof fm.title === 'string' ? fm.title : '',
      ...nameList(fm.aliases), ...gmAliasList(fm)];
    for (const name of all) {
      if (typeof name !== 'string' || !name.trim()) continue;
      names.add(foldName(canonicalNfc(name)));
      const slug = slugify(canonicalNfc(name));
      if (slug !== 'untitled') slugs.add(slug);
    }
  }
  HIDDEN_NAMES.set(linkMap, names);
  HIDDEN_SLUGS.set(linkMap, slugs);
}

// The parts of a link's path, tidied: slashes and dot segments normalised, empty parts dropped, and a .html / .htm / .md
// ending taken off each part.
const pathParts = (text) => path.posix.normalize(`/${text.replace(/\\/g, '/')}`).split('/')
  .filter(Boolean).map((part) => part.replace(/\.(?:html?|md)$/i, ''));

// Addresses that are not a note and not on the site, and may stand as written (a mail or phone link).
const PASS_SCHEME_RE = /^(?:mailto|tel):/i;
const ANY_SCHEME_RE = /^[a-z][a-z0-9+.-]*:/i;

// The page of a note named in another letter case, or with underscores for spaces (the names of notes with pages
// are in the link map); undefined when no page has that name.
function foldedPagePath(linkMap, name) {
  if (!LOWER_KEYS.has(linkMap)) {
    const keys = new Map();
    for (const key of Object.keys(linkMap)) if (!keys.has(foldName(key))) keys.set(foldName(key), linkMap[key]);
    LOWER_KEYS.set(linkMap, keys);
  }
  return LOWER_KEYS.get(linkMap).get(foldName(name));
}

// A written address as one key: slashes and dot segments normalised, a folder as its index.html; lower-cased unless
// `exact`.
const addressOf = (text, exact = false) => {
  const v = text.replace(/\\/g, '/').replace(/[?#][\s\S]*$/, '');
  const norm = path.posix.normalize(`/${v}`).slice(1);
  const at = v.endsWith('/') || norm === '' ? path.posix.join(norm, 'index.html') : norm;
  return exact ? at : at.toLowerCase();
};

// A written link's address as the resolver reads it: percent-escapes decoded as a browser would, the query and
// heading off, NFC; null when an escape is malformed.
const linkAddressOf = (text) => {
  try { return canonicalNfc(decodeURIComponent(String(text).trim()).trim().replace(/[?#][\s\S]*$/, '')); } catch (e) { return null; }
};

// A link is read in this order: (1) an address the site serves besides its pages (`addresses`: each shipping prop's
// files, the props page), spelled exactly, stands in the site's spelling; (2) a note's name, as always; (3) an address
// inside a kept folder (`kept`) stands as written when it names a file (any ending but .md, which names a note) or a
// folder (a trailing /); then a page's address, and anything else unless it names a hidden note.
function resolveSiteLink(link, { linkMap = Object.create(null), pages = [], addresses = [], kept = [] } = {}) {
  const text = String(link == null ? '' : link).trim();
  if (/^https?:\/\//i.test(text)) return { kind: 'outside', href: text };
  if (PASS_SCHEME_RE.test(text)) return { kind: 'outside', href: text };
  if (ANY_SCHEME_RE.test(text) && !/^[a-z]:[\\/]/i.test(text)) return { kind: 'none', href: null };
  // The target is read as a wiki-link target is: brackets, `|label`, `#heading`, `^block` and `.md` come off, in
  // either spelling. The site has no heading anchors, so a heading is dropped. The name is tried with its folder
  // path and then without it.
  const wiki = /^\[\[([\s\S]+)\]\]$/.exec(text);
  // Percent-escapes are read as the browser would read them; one that is malformed is a link nobody can vouch for.
  let decoded;
  try { decoded = decodeURIComponent(wiki ? wiki[1] : text); } catch (e) { return { kind: 'none', href: null }; }
  const target = canonicalNfc(parseWikilink(decoded).name.replace(/\?[\s\S]*$/, '').trim());
  const parts = pathParts(target);
  const after = (/[?#][\s\S]*$/.exec(text) || [''])[0];
  const bare = canonicalNfc(decoded.trim().replace(/[?#][\s\S]*$/, ''));
  const addressLike = !wiki && (/[\\/]/.test(bare) || /\.html?$/i.test(bare));
  if (addressLike) {
    const at = addressOf(bare, true);
    const served = addresses.find((a) => addressOf(String(a), true) === at);
    if (served) return { kind: 'site', href: `${served}${after}` };
  }
  const name = parts.length ? canonicalNfc(parts.join('/')) : '';
  if (name) {
    const candidates = [name];
    const last = parts[parts.length - 1];
    if (last !== name) candidates.push(last);
    for (const candidate of candidates) {
      const exact = linkMap[candidate] || (pages.find(p => canonicalNfc(p.title) === candidate) || {}).outputPath;
      if (exact) return { kind: 'page', href: exact };
      const loose = foldedPagePath(linkMap, candidate);
      if (loose) return { kind: 'page', href: loose };
    }
  }
  // A bracketed link is a note, and no page was found for it: never printed.
  if (wiki) return { kind: 'none', href: null };
  if (addressLike && (/\/$/.test(bare) || /\.(?!md$)[a-z0-9]+$/i.test(path.posix.basename(bare)))) {
    const at = addressOf(bare);
    if (kept.some((k) => at.startsWith(addressOf(`${String(k).replace(/[\\/]+$/, '')}/`).slice(0, -'index.html'.length)))) {
      return { kind: 'site', href: text.replace(/^\.\//, '') };
    }
  }
  // The address of a published page stands, in the site's spelling.
  const address = parts.join('/').toLowerCase();
  const page = Object.values(linkMap).find((p) => pathParts(String(p)).join('/').toLowerCase() === address);
  if (page) return { kind: 'site', href: /\.html?$/i.test(bare) ? `${page}${after}` : text.replace(/^\.\//, '') };
  // Anything else: if ANY part of the path is the name, file name, title, alias or slug of a hidden note, it is dropped.
  const hiddenNames = HIDDEN_NAMES.get(linkMap) || new Set();
  const hiddenSlugs = HIDDEN_SLUGS.get(linkMap) || new Set();
  if (parts.some((part) => hiddenNames.has(foldName(part)) || hiddenSlugs.has(slugify(part)))) return { kind: 'none', href: null };
  return { kind: 'site', href: text.replace(/^\.\//, '') };
}

// Build the site. With `options.inMemory` every page is rendered exactly as it would be
// written, and nothing is written, cleaned, copied or printed: `doctor --site` and
// `explain --shown` read the site this way, so what they report is what the build makes.
//   options.vaultPath   another vault through this site's rules (`--vault`)
//   options.rawConfig   the site file already parsed
//   options.shownFor    in memory: a vault-relative note path; the result's `shown` is what
//                       the site holds of it, built as if it published, and `shownProp` the
//                       files of its prop (shownPropOf)
// Returns { noteFaults, shown, shownProp, renderErrors, warnings }: renderErrors are what failed to render (a build that
// has any also throws, with the same list on the error as `renderErrors`), warnings the text of every warning the
// build printed, without its "WARNING:" prefix. Both are still printed.
function build(options = {}) {
  const warnings = [];
  const run = () => {
    try {
      return { ...collectingWarnings(warnings, () => buildSite(options)), warnings };
    } catch (err) {
      if (err && typeof err === 'object') err.warnings = warnings;
      throw err;
    }
  };
  return options.inMemory ? quietly(run) : run();
}

// Run `fn`, copying each console.warn into `warnings` (and still passing it on).
function collectingWarnings(warnings, fn) {
  const passOn = console.warn;
  console.warn = (...args) => {
    warnings.push(args.join(' ').replace(/^\s*WARNING:\s*/, '').trim());
    passOn.apply(console, args);
  };
  try { return fn(); } finally { console.warn = passOn; }
}

function buildSite(options) {
  const dry = options.inMemory === true;
  // `options.only === 'sheets'`: rebuild the PC pages and write nothing else (see `writes` below).
  if (options.only !== undefined && options.only !== 'sheets') throw new Error(`Unknown --only value: ${options.only}. The only one is sheets.`);
  const onlySheets = options.only === 'sheets' && !dry;
  // What this build writes: 'all' (a full build), 'sheets' (the PC pages alone) or 'none' (in memory).
  const writes = dry ? 'none' : onlySheets ? 'sheets' : 'all';
  // When this build ran (ms): the generation a live Blades crew sheet's seed carries.
  const buildGen = Date.now();
  const configPath = options.configPath || './vault.config.json';
  const resolvedConfigPath = path.resolve(configPath);
  const configDir = path.dirname(resolvedConfigPath);
  const rawConfig = options.rawConfig ? Object.assign({}, options.rawConfig) : loadVaultConfig(resolvedConfigPath);
  rawConfig.vaultPath = options.vaultPath ? path.resolve(options.vaultPath) : path.resolve(configDir, rawConfig.vaultPath);
  // `options.site`: 'player' (the default) or 'gm', the GM site: its own folder, every hidden part kept and marked.
  if (options.site !== undefined && options.site !== 'player' && options.site !== 'gm') throw new Error(`build: unknown site "${options.site}"`);
  const gm = options.site === 'gm';
  const printWarning = (m) => console.warn(`  WARNING: ${m}`);
  const { config, publishConfig } = resolveConfig(rawConfig, rawConfig.vaultPath, printWarning,
    gm ? { quietStops: true, siteDir: configDir, site: 'gm' } : { quietStops: true, siteDir: configDir });
  if (gm && publishConfig.gm.publish !== true) {
    throw new Error('The GM site is off for this vault (gm_site.publish). Turn it on with settings set gm_site.publish=on.');
  }
  assertNoStops(publishConfig, 'build');
  // The GM site: the player site's own settings, read once, decide what players see (the reason a page or a name is
  // marked); the kinds of mark the GM site shows; and the table of marks this build makes.
  const playerConfig = gm ? loadPublishConfig(rawConfig.vaultPath, rawConfig, () => {}, { quietStops: true, siteDir: configDir, site: 'player' }) : publishConfig;
  const show = gm ? new Set(markKinds().filter((kind) => publishConfig.gm.show[kind] === true)) : new Set();
  const mark = gm ? { marks: createMarks(), show, sanitized: true } : null;
  const markOpt = gm ? { mark } : {};
  // `outputDirOverride` is the local preview's too: it builds into a temp directory, never the site's own.
  const outputDir = gm ? gmOutputDir() : options.outputDirOverride ? path.resolve(options.outputDirOverride) : path.resolve(configDir, config.outputDir);
  // Where the player site is written, which may be outside the site folder: the GM folder must not meet it either.
  const playerOutputDir = gm ? path.resolve(configDir, outputFolderOf(config)) : null;
  function gmOutputDir() {
    if (options.outputDirOverride) throw new Error('The GM site is never previewed: the preview is the player site\'s. Build the GM site into its own folder (gm_site.folder).');
    if (!publishConfig.gm.folder) throw new Error('The GM site has no folder (gm_site.folder). Set one with settings set gm_site.folder=<folder>, beside the player site folder.');
    return resolveGmFolder(publishConfig.gm.folder, configDir);
  }
  // The GM site's folder is checked before any step runs and before anything is written or deleted.
  if (gm && !dry) {
    const problem = gmFolderProblem(outputDir, { playerSiteDir: configDir, playerOutputDir, vaultPath: rawConfig.vaultPath });
    if (problem) throw new Error(problem);
    if (insideGitWorkTree(outputDir)) printWarning('The GM site\'s folder is inside a git repository; do not push it.');
  }
  // The player site's switch does not stop the GM site: its own (gm_site.publish) was checked above.
  const off = gm ? null : siteOff(publishConfig.switches);
  // A setting named in a message is named as this vault's file writes it.
  const nm = (name) => nameIn(name);
  if (off && !dry) throw new Error(off);
  // Every HTML file goes through here: on the GM site it is marked (gmPage); on the player site it is written as made.
  // `gmCssHref`: where a page the tool makes with no style.css link (a styled prop page) finds css/gm.css.
  // A page is never written through a link in the site folder (a kept folder that is a link may lead
  // into the vault): such a page is skipped with a warning, and false is returned (#507).
  function writeHtml(full, html, page, { gmCssHref = null } = {}) {
    if (linkOnPath(full)) { refuseLinked(full); return false; }
    respell(full);
    fs.writeFileSync(full, gm ? gmPage(html, {
      marks: mark.marks, hiddenBecause: page && page.gmHiddenBecause, hidden: page && page.gmHidden,
      linkMap: publishConfig._linkMap || {}, from: (page && page.outputPath) || '', gmCssHref,
    }) : html);
    return true;
  }
  // A JSON file the GM site writes holds no mark: the words between them are kept.
  const jsonText = (data) => (gm ? unmark(JSON.stringify(data)) : JSON.stringify(data));
  // Each site's build steps hear which site they run for and where it is built.
  const stepEnv = { GM_APPRENTICE_SITE: gm ? 'gm' : 'player', GM_APPRENTICE_OUTPUT: outputDir };
  // The vault's build steps run only for the `build` and `deploy` commands (`options.runSteps`): never in a dry build,
  // the preview, or any command that only reads. Before anything is read from the vault, in the site folder.
  const runningSteps = options.runSteps === true && !dry && !options.outputDirOverride;
  // A fast build finds a full build first: with none there is nothing to update, and nothing is written.
  if (onlySheets) {
    const there = gm ? fs.existsSync(path.join(outputDir, 'gm-build.json')) : fs.existsSync(path.join(outputDir, 'index.html'));
    if (!there) throw new Error(`There is no full build in ${outputDir} to update. Run gm-apprentice-publish build --site ${gm ? 'gm' : 'player'} first.`);
  }
  // The steps before the build do not run for a fast build: they make files it does not write.
  if (runningSteps && !onlySheets) {
    // An output folder the build would refuse stops it before any step runs (a step may change it, so the check also stays below).
    assertSafeOutputDir();
    if (publishConfig.steps.before.length) runSteps(publishConfig.steps.before, { cwd: configDir, label: 'before_build', log: options.stepsLog, stdio: options.stepsStdio, extraEnv: stepEnv });
  }

  if (config.host === 'cloudflare-pages' && typeof config.siteUrl === 'string' && /github\.io/i.test(config.siteUrl)) {
    console.warn(
      `⚠️  ${nm('player_site.host')} is "cloudflare-pages" but ${nm('player_site.url')} looks like a GitHub Pages URL (${config.siteUrl}).\n` +
      `   Cloudflare serves at the root, so the 404 page's links will break.\n` +
      `   Set ${nm('player_site.url')} to your Cloudflare URL (e.g. https://<project>.pages.dev) and rebuild.`
    );
  }

  // The switches decide what the GM wants; the host and a KV store (wrangler.toml, next to the site's
  // vault.config.json) decide whether it can work: the live features run on Cloudflare Pages Functions and KV, so a
  // GitHub Pages site has none, whatever a leftover wrangler.toml holds. Templates read publishConfig.live and
  // nothing else, so this must run before any page renders. A switch on without them is withheld and said so.
  const switches = publishConfig.switches || {};
  // `assumeKv` is the local preview's (scripts/live-preview.js): a store that is in memory, with no wrangler.toml.
  const onCloudflare = config.host === 'cloudflare-pages';
  const kvWired = options.assumeKv === true || (onCloudflare && hasRealKvId(configDir));
  // The GM site has no live stats and no inbox, whatever the player site says: it has no store to keep them.
  publishConfig.live = gm ? { stats: false, inbox: false } : {
    stats: switches.liveStats === true && kvWired,
    inbox: switches.inbox === true && kvWired,
  };
  if (!kvWired && !gm) {
    const why = onCloudflare
      ? 'this site has no KV store wired'
      : `${nm('player_site.host')} is "${config.host}", and these need Cloudflare Pages (Functions and KV): set ${nm('player_site.host')} to cloudflare-pages, or turn the feature off`;
    if (switches.liveStats === true) console.warn(`  WARNING: ${nm('player_site.features.live_stats')} is on but ${why}; live stats are not published`);
    if (switches.inbox === true) console.warn(`  WARNING: ${nm('player_site.features.inbox')} is on but ${why}; the change-request inbox is not published`);
  }
  const genrePreset = publishConfig.theme.genre;
  publishConfig._genrePreset = genrePreset;
  const manifest = loadManifest(config.vaultPath);
  // What players do not see has one source, the player site's settings: the GM site reads these from playerConfig, so a
  // mark always means "hidden from players".
  const hideFrom = gm ? playerConfig : publishConfig;
  const excludeSections = hideFrom.exclude_sections;
  // The PC keep-list: null while character sheets are on, otherwise the sections a PC publishes.
  const pcKeepSections = pcKeepList(publishConfig);
  // `player_site.story.moments`: the GM site reads the player site's value, as it does the hiding settings.
  const storyMoments = storyMomentsOn(hideFrom);
  // `player_site.story.pictures`: read the same way, so both sites picture the same (an injected config without `story` means on).
  const storyPictures = storyPicturesOn(hideFrom);
  // The one derivation of "sheets off": the filter's own answer, handed to the page template.
  const sheetsOff = pcKeepSections !== null;
  const excludeCallouts = hideFrom.exclude_callouts;
  const excludeFields = hideFrom.exclude_fields;
  const fieldOverrides = hideFrom.overrides.fields || {};

  function assertSafeOutputDir() {
    if (gm) {
      const problem = gmFolderProblem(outputDir, { playerSiteDir: configDir, playerOutputDir, vaultPath: config.vaultPath });
      if (problem) throw new Error(problem);
      return;
    }
    // Real paths: a link in the site folder that leads to the vault is the vault.
    // A folder not made yet is judged by its nearest folder that exists, so it is compared the same way as the vault.
    const resolved = real(outputDir);
    const root = path.parse(resolved).root;
    if (resolved === root) {
      throw new Error(`Refusing to clean filesystem root: ${resolved}`);
    }
    const resolvedVault = real(config.vaultPath);
    if (resolved === resolvedVault || resolvedVault.startsWith(resolved + path.sep)) {
      throw new Error(`Refusing to clean the output folder (${nm('player_site.output')}) that contains the vault: ${resolved}`);
    }
    if (resolved.startsWith(resolvedVault + path.sep)) {
      throw new Error(`Refusing to write the output folder (${nm('player_site.output')}) inside the vault: ${resolved}`);
    }
  }

  function cleanOutput() {
    if (writes !== 'all') return;
    if (!fs.existsSync(outputDir)) return;
    assertSafeOutputDir();
    for (const entry of fs.readdirSync(outputDir)) {
      // A kept folder is kept in any letter case: this can only keep more. The GM site's folder keeps nothing.
      if (!gm && config.preserveDirs.some((kept) => kept.toLowerCase() === entry.toLowerCase())) continue;
      const full = path.join(outputDir, entry);
      fs.rmSync(full, { recursive: true, force: true });
    }
  }

  // A file's path below the site folder, with forward slashes.
  function outRel(full) {
    return path.relative(outputDir, full).split(path.sep).join('/');
  }
  // Whether a folder on a file's path below the site folder is a link (the props' guard, pathProblem).
  function linkOnPath(full) {
    const rel = outRel(full);
    return !rel.startsWith('../') && !path.isAbsolute(rel) && pathProblem(outputDir, rel) === 'link';
  }

  // The record of the files this build writes into kept folders (#506): only a full build of the player site into its
  // own folder keeps one, and only where the image cache may live (never in the output folder or the vault).
  // The Story addresses each session has had (story-addresses.js): kept, and read, only by the player site's own full
  // build, where the image cache may live.
  const storyAddressesOn = !gm && !dry && writes === 'all' && !options.outputDirOverride
    && !!imageCacheDir(configDir, { outputDirs: [outputDir], vaultPath: config.vaultPath });
  const keptRecord = (!gm && !dry && writes === 'all' && !options.outputDirOverride
    && imageCacheDir(configDir, { outputDirs: [outputDir], vaultPath: config.vaultPath })) ? keptRecordPath(configDir) : null;
  const { files: keptRecorded, replaced: keptRecordedReplaced, problem: keptRecordProblem } = keptRecord ? readKeptRecord(keptRecord) : { files: {}, replaced: new Set(), problem: null };
  // The recorded spellings of each path, by lower case, for recordedHashFor.
  const keptRecordedSpellings = new Map();
  for (const out of Object.keys(keptRecorded)) {
    const key = out.toLowerCase();
    keptRecordedSpellings.set(key, [...(keptRecordedSpellings.get(key) || []), out]);
  }
  // What the record says the tool wrote at `out`: its own entry, or one of another spelling only where the disk makes
  // the two one file (a disk that does not tell case apart). On a disk that does, another spelling's hash never says
  // whose a file is.
  function recordedHashFor(out) {
    if (Object.hasOwn(keptRecorded, out)) return keptRecorded[out];
    for (const other of keptRecordedSpellings.get(out.toLowerCase()) || []) {
      if (twoFiles(other, out) === 'one') return keptRecorded[other];
    }
    return undefined;
  }
  // The recorded copies whose first write replaced a file of the GM's own (#560), and this build's, by exact spelling:
  // after a case-only address change on a disk that tells case apart, the new name replaced nothing of the GM's.
  const keptWasMine = new Set(keptRecordedReplaced);
  const keptMineNow = new Set();
  const keptWritten = new Map();   // lower-case out -> [out, hash]
  const inKeptFolder = (out) => config.preserveDirs.some((d) => out.toLowerCase().startsWith(`${d.toLowerCase().replace(/\/+$/, '')}/`));
  // Before a write that replaces a file in a kept folder: whether that file is the GM's, neither what this build writes
  // nor what the record says the tool wrote there.
  function keptIsMine(full, out, data) {
    if (!keptRecord || !inKeptFolder(out)) return false;
    let have;
    // A file that cannot be read cannot be shown to be the tool's: it is taken as the GM's, and marked.
    try { have = fs.readFileSync(full); } catch (e) { return true; }
    const hash = hashOf(have);
    return hash !== hashOf(data) && hash !== recordedHashFor(out);
  }
  // `mine`: the write replaced a file of the GM's. A copy that did once stays marked while the tool writes it.
  function keptWrote(out, data, mine = false) {
    if (!keptRecord || !inKeptFolder(out)) return;
    keptWritten.set(out.toLowerCase(), [out, hashOf(data)]);
    if (mine || keptWasMine.has(out)) keptMineNow.add(out);
  }
  // Before a write over a file of the GM's: the mark is saved first, so a build that stops after the write still has
  // it. The record names the path with the bytes about to be written; if the write never happens the GM's file there
  // differs from them, and is left. A record that could not be read is never written over.
  const keptEarly = { files: { ...keptRecorded }, replaced: new Set(keptRecordedReplaced) };
  function keptMarkFirst(out, data) {
    if (!keptRecord || keptRecordProblem) return;
    keptEarly.files[out] = hashOf(data);
    keptEarly.replaced.add(out);
    try { writeKeptRecord(keptRecord, keptEarly.files, [...keptEarly.replaced]); } catch (e) {
      if (!e.code) throw e;
      printWarning(`could not record in ${CACHE_FOLDER}/kept-writes.json that ${out} replaces a file of yours (${e.code}); if this build stops before it ends, the mark is lost`);
    }
  }
  // Whether a file is about to be written over one of the GM's: then its mark is saved before the write.
  function keptReplacing(full, out, data) {
    const mine = fs.existsSync(full) && keptIsMine(full, out, data);
    if (mine) keptMarkFirst(out, data);
    return mine;
  }
  const REPLACED_MINE = "it had replaced a file of yours; see the site repo's history";
  // Whether two spellings of a path, differing only in letter case, are two files. Only 'two' lets the old one be
  // removed: every folder on both paths lists each spelling as its own entry (compared in NFC), and the two have
  // different inodes. 'one': not both are listed, and the old spelling still opens a file, as on a disk that does not
  // tell case apart (macOS, Windows), which lists one name; a network share may give each spelling an inode of its
  // own, so the listing decides. 'gone': not both are listed and the old spelling opens nothing. 'unknown': a folder
  // or file could not be read, or both are listed with one inode (hard links: two entries for one file).
  function twoFiles(oldOut, newOut) {
    try {
      const listed = (out) => {
        let dir = outputDir;
        for (const part of out.split('/')) {
          const want = canonicalNfc(part);
          if (!fs.readdirSync(dir).some((n) => canonicalNfc(n) === want)) return false;
          dir = path.join(dir, part);
        }
        return true;
      };
      const oldFull = path.join(outputDir, ...oldOut.split('/'));
      if (!listed(oldOut) || !listed(newOut)) return fs.existsSync(oldFull) ? 'one' : 'gone';
      const x = fs.statSync(oldFull, { bigint: true });
      const y = fs.statSync(path.join(outputDir, ...newOut.split('/')), { bigint: true });
      return x.dev !== y.dev || x.ino !== y.ino ? 'two' : 'unknown';
    } catch (e) { return 'unknown'; }
  }
  // A kept-folder copy's bytes, or its removal; an error the file system gives is said with the path, and the build
  // carries on (null / false). An error with no code is a fault of the tool's and is thrown.
  function keptBytes(full, out) {
    try { return fs.readFileSync(full); } catch (e) {
      if (!e.code) throw e;
      printWarning(`could not read the kept-folder copy ${out} (${e.code}); it is left`);
      return null;
    }
  }
  function keptRemove(full, out) {
    try { fs.unlinkSync(full); return true; } catch (e) {
      if (!e.code) throw e;
      printWarning(`could not remove the kept-folder copy ${out} (${e.code}); remove it by hand`);
      return false;
    }
  }
  // A recorded file this build did not write again goes while it holds the bytes the tool wrote; one the GM has
  // changed stays, is said once, and leaves the record. One behind a link, or one that could not be read or removed,
  // is left and stays recorded. A record that could not be read is left as it is, and removes nothing.
  function cleanKeptRecord() {
    if (keptRecordProblem) {
      printWarning(`${CACHE_FOLDER}/kept-writes.json in the site folder could not be read (${keptRecordProblem}); it is left as it is, so no kept-folder copy it names is removed this build. Delete it to start a new record (copies it named then stay in the kept folders until removed by hand).`);
      return;
    }
    const next = {};
    for (const [out, hash] of Object.entries(keptRecorded)) {
      const key = out.toLowerCase();
      if (!inKeptFolder(out)) continue;
      const full = path.join(outputDir, ...out.split('/'));
      // Written again, perhaps in another letter case (#560): on a disk that tells case apart the old name is a file
      // of its own, and is looked at as any other recorded file is.
      const again = keptWritten.get(key);
      if (again && again[0] === out) continue;
      const files = again ? twoFiles(out, again[0]) : null;
      if (files === 'one') {
        // One file under both spellings: it is still the copy that replaced the GM's.
        if (keptWasMine.has(out)) keptMineNow.add(again[0]);
        continue;
      }
      if (files === 'gone') continue;   // the old copy is not there: nothing to remove, and no mark to pass on
      if (files === 'unknown') {
        // In doubt it is left, said, and kept in the record with its mark, for a later build to settle.
        console.log(`  left in kept folder: ${out} (could not tell whether it is ${again[0]})`);
        next[out] = hash;
        continue;
      }
      const why = pathProblem(outputDir, out);
      if (why === 'link') {
        if (fs.existsSync(full)) next[out] = hash;
        if (!keptHandled.has(key)) console.log(`  left in kept folder: ${out} (a folder on its path is a link)`);
        continue;
      }
      if (why || !fs.existsSync(full)) continue;
      const have = keptBytes(full, out);
      if (have === null) { next[out] = hash; continue; }
      const same = hashOf(have) === hash;
      if (keptHandled.has(key)) { if (same) next[out] = hash; continue; }
      if (!same) { console.log(`  left in kept folder: ${out} (it differs from what the tool wrote)`); continue; }
      if (!keptRemove(full, out)) { next[out] = hash; continue; }
      const reason = again ? `its address is now ${again[0]}` : 'the tool wrote it, and no prop writes it now';
      console.log(`  removed from kept folder: ${out} (${reason}${keptWasMine.has(out) ? `; ${REPLACED_MINE}` : ''})`);
    }
    for (const [out, hash] of keptWritten.values()) next[out] = hash;
    // A copy written this build is marked as its write said; one carried over keeps the mark it had.
    const mine = Object.keys(next).filter((out) => keptMineNow.has(out) || keptWasMine.has(out));
    try { writeKeptRecord(keptRecord, next, mine); } catch (e) {
      if (!e.code) throw e;
      printWarning(`could not write ${CACHE_FOLDER}/kept-writes.json in the site folder (${e.code}); the kept-folder files this build wrote are not recorded`);
      return;
    }
    ignoreCacheInGit(configDir);
  }

  // Every file the build writes into the site folder goes through writeHtml, writeOut or copyOut (#507): one whose path
  // leads through a link in the site folder (a kept folder that is a link may lead into the vault) is not written, is
  // said, and is an error of the build, so the deploy waits until the link is replaced with a real folder.
  const linkRefusals = [];
  function refuseLinked(full) {
    const rel = outRel(full);
    printWarning(`${rel} was not written: a folder on its path in the site folder is a link`);
    linkRefusals.push(`${rel}: not written, a folder on its path in the site folder is a link (replace the link with a real folder)`);
  }
  function writeOut(full, data) {
    if (linkOnPath(full)) { refuseLinked(full); return false; }
    ensureDir(full);
    respell(full);
    fs.writeFileSync(full, data);
    return true;
  }
  function copyOut(from, full) {
    if (linkOnPath(full)) { refuseLinked(full); return false; }
    ensureDir(full);
    respell(full);
    fs.copyFileSync(from, full);
    return true;
  }
  // A file in a kept folder whose address changed only in letter case (#576): on a disk that does not tell case apart
  // (macOS, Windows) the write would land in the old file and keep its old spelling, which git records no rename for,
  // so the deployed site would keep the old address. Before the write each name on the path below the kept folder that
  // differs only in case is renamed to the new spelling, in two steps through a temporary name (a case-only rename is
  // not done in one step everywhere). Only where the new spelling is not listed in its folder yet opens: on a disk that
  // tells case apart the two spellings are two things, and nothing is renamed here. A folder is renamed only when the
  // tool made it: every file in it is one the kept record names, or this build wrote. A folder of the GM's is left,
  // and said once.
  const respellRefused = new Set();
  function respell(full) {
    if (gm) return;
    const rel = outRel(full);
    const kept = config.preserveDirs.map((d) => d.replace(/\/+$/, '')).find((d) => rel.toLowerCase().startsWith(`${d.toLowerCase()}/`));
    if (!kept) return;
    const parts = rel.split('/');
    const keptParts = kept.split('/').length;
    // The kept folder itself is the GM's and never renamed: an address that spells it in another case is said once,
    // as its link may not open on a host that tells case apart.
    for (let i = 0; i < keptParts; i++) {
      const at = parts.slice(0, i + 1).join('/');
      if (respellRefused.has(`kept:${at.toLowerCase()}`)) break;
      let names;
      try { names = fs.readdirSync(path.join(outputDir, ...parts.slice(0, i))); } catch (e) { if (!e.code) throw e; break; }
      if (names.some((n) => canonicalNfc(n) === canonicalNfc(parts[i]))) continue;
      const have = names.find((n) => canonicalNfc(n).toLowerCase() === canonicalNfc(parts[i]).toLowerCase());
      // A disk that tells case apart makes the address's spelling a folder of its own: nothing to say.
      if (!have || !fs.existsSync(path.join(outputDir, ...parts.slice(0, i + 1)))) break;
      respellRefused.add(`kept:${at.toLowerCase()}`);
      const disk = [...parts.slice(0, i), have].join('/');
      printWarning(`the kept folder ${disk} is spelled ${at} in an address (${rel}): the folder keeps its spelling, so a link to it may not open on a host that tells letter case apart; spell the address as the folder is`);
      break;
    }
    for (let i = keptParts; i < parts.length; i++) {
      const dir = path.join(outputDir, ...parts.slice(0, i));
      const want = parts[i];
      let have;
      try {
        if (!fs.existsSync(path.join(dir, want))) return;
        const names = fs.readdirSync(dir);
        if (names.some((n) => canonicalNfc(n) === canonicalNfc(want))) continue;
        have = names.find((n) => canonicalNfc(n).toLowerCase() === canonicalNfc(want).toLowerCase());
        if (!have) continue;
      } catch (e) {
        if (!e.code) throw e;
        // The write goes ahead; it may land on a name of another case, so that is said.
        printWarning(`could not list ${outRel(dir)} (${e.code}), so ${rel} may keep the letter case it had on this disk`);
        return;
      }
      const said = (name) => [...parts.slice(0, i), name].join('/');
      const leaf = i === parts.length - 1;
      if (!leaf) {
        if (respellRefused.has(said(have))) continue;
        const theirs = toolsFolder(path.join(dir, have), said(have));
        if (theirs !== true) {
          respellRefused.add(said(have));
          const why = theirs === false ? 'it holds files the tool did not write, or that were changed since'
            : theirs === 'unrecorded' ? 'this build keeps no record of the files the tool wrote in kept folders'
              : `it could not be read (${theirs})`;
          // A build that keeps no record (a preview, a sheets-only build) leaves it to the next full build.
          const then = theirs === 'unrecorded' ? 'the next full build renames it if the tool made it' : 'rename it yourself if it should change';
          printWarning(`${said(have)} keeps its spelling, though an address now spells it ${said(want)}: ${why}; ${then}`);
          continue;
        }
      }
      if (!renameCase(dir, have, want, said)) return;
      console.log(`  renamed in kept folder: ${said(have)} to ${said(want)} (its address changed case)`);
    }
  }
  // Whether every file in a kept-folder folder is the tool's: named in the kept record by its spelling on disk and
  // still holding the bytes recorded, or written by this build. True, false, 'unrecorded' (a build that keeps no
  // record: a preview, a dry or sheets-only build), or the error code of a folder that could not be read.
  function toolsFolder(full, rel) {
    if (!keptRecord) return 'unrecorded';
    try {
      const files = [];
      const walk = (d, r) => {
        for (const e of fs.readdirSync(d, { withFileTypes: true })) {
          if (e.isDirectory()) walk(path.join(d, e.name), `${r}/${e.name}`);
          else files.push(`${r}/${e.name}`);
        }
      };
      walk(full, rel);
      // A folder above this one renamed in case this build leaves the record under its old spelling: that entry
      // counts when both spellings name one file.
      const recordedAs = (f) => (Object.hasOwn(keptRecorded, f) ? f
        : Object.keys(keptRecorded).find((r) => r.toLowerCase() === f.toLowerCase() && twoFiles(r, f) === 'one'));
      return files.every((f) => {
        if (keptWritten.has(f.toLowerCase())) return true;
        const r = recordedAs(f);
        return r !== undefined && hashOf(fs.readFileSync(path.join(outputDir, ...f.split('/')))) === keptRecorded[r];
      });
    } catch (e) {
      if (!e.code) throw e;
      return e.code;
    }
  }
  // Renames `have` to `want` in `dir` through a temporary name no file has; false, said as a warning, if the disk
  // refuses. A put-back that fails too is said with where the file now is.
  function renameCase(dir, have, want, said) {
    const from = path.join(dir, have);
    let temp = path.join(dir, `${have}.case-${process.pid}.tmp`);
    for (let n = 1; fs.existsSync(temp); n++) temp = path.join(dir, `${have}.case-${process.pid}-${n}.tmp`);
    try {
      fs.renameSync(from, temp);
    } catch (e) {
      if (!e.code) throw e;
      printWarning(`could not rename ${said(have)} to ${said(want)} (${e.code}); it keeps its old spelling on this disk`);
      return false;
    }
    try {
      fs.renameSync(temp, path.join(dir, want));
    } catch (e) {
      if (!e.code) throw e;
      // Put back as it was, so the write lands where the file was.
      try { fs.renameSync(temp, from); } catch (e2) {
        if (!e2.code) throw e2;
        printWarning(`could not rename ${said(have)} to ${said(want)} (${e.code}), nor put it back (${e2.code}): it is now at ${outRel(temp)}; rename it to ${said(want)} by hand`);
        return false;
      }
      printWarning(`could not rename ${said(have)} to ${said(want)} (${e.code}); it keeps its old spelling on this disk`);
      return false;
    }
    return true;
  }

  // A temporary name a letter-case rename left in a kept folder (a build stopped between its two steps, or a put-back
  // the disk refused): said, never removed, as it holds the file.
  function reportCaseTemps() {
    const { caseTemps } = require('./git-case');
    for (const d of config.preserveDirs) {
      const kept = d.replace(/\/+$/, '');
      for (const r of caseTemps(path.join(outputDir, ...kept.split('/')))) {
        printWarning(`left in kept folder: ${kept}/${r}, a temporary name from a letter-case rename that did not finish; give it back its name (the part before .case-) by hand`);
      }
    }
  }

  // No folder is made through a link in the site folder: the write that follows is refused by the writers above.
  function ensureDir(filePath) {
    if (linkOnPath(filePath)) return;
    const dir = path.dirname(filePath);
    fs.mkdirSync(dir, { recursive: true });
  }

  // Every stylesheet the build writes goes through scopeColorScheme, so its light-mode
  // rules also answer to the reader's toggle (#260).
  function copyCSS() {
    if (writes !== 'all') return;
    const src = path.join(__dirname, '../css/style.css');
    const dest = path.join(outputDir, 'css/style.css');
    ensureDir(dest);
    const tohit = fs.readFileSync(path.join(__dirname, '../css/tohit.css'), 'utf8');
    writeOut(dest, scopeColorScheme(joinTohitCss(fs.readFileSync(src, 'utf8'), tohit)));
  }

  // A Blades site's scoundrel sheet has its own stylesheet, linked from the PC pages that show the sheet
  // (templates/pc.js). A sheets-only build writes those pages, so it writes the stylesheet with them.
  function copyFitdSheetCSS() {
    if (!(writes === 'all' || writes === 'sheets') || systemId(publishConfig.system) !== 'fitd') return;
    const dest = path.join(outputDir, 'css/fitd-sheet.css');
    ensureDir(dest);
    if (writeOut(dest, scopeColorScheme(fs.readFileSync(path.join(__dirname, '../css/fitd-sheet.css'), 'utf8')))) console.log('  wrote css/fitd-sheet.css');
  }

  // A Blades site's sheet scripts read the Blades data from js/fitd-data.js (window.BLADES), written from the one
  // data source (lib/templates/fitd/data). A sheets-only build writes the sheet pages, so it writes their scripts too
  // (a full build copies every script in js/).
  function writeFitdScripts() {
    if (!(writes === 'all' || writes === 'sheets') || systemId(publishConfig.system) !== 'fitd') return;
    const dest = path.join(outputDir, 'js', 'fitd-data.js');
    ensureDir(dest);
    if (writeOut(dest, require('./templates/fitd/data').browserScript())) console.log('  wrote js/fitd-data.js');
    if (writes === 'sheets') for (const f of new Set([...CREW_SCRIPTS, ...PC_SCRIPTS])) if (f !== 'fitd-data.js') copyOneJS(f);
  }

  // The GM site's own files: the band and mark styles, and a robots.txt that asks every crawler to stay out.
  function writeGmFiles() {
    if (writes !== 'all' || !gm) return;
    const dest = path.join(outputDir, 'css/gm.css');
    ensureDir(dest);
    const cssOk = writeOut(dest, scopeColorScheme(fs.readFileSync(path.join(__dirname, '../css/gm.css'), 'utf8')));
    const robotsOk = writeOut(path.join(outputDir, 'robots.txt'), ROBOTS_TXT);
    if (cssOk && robotsOk) console.log('  wrote css/gm.css and robots.txt');
    else if (cssOk) console.log('  wrote css/gm.css');
    else if (robotsOk) console.log('  wrote robots.txt');
  }

  // A genre preset's own CSS may hardcode a Google Fonts @import for its default look
  // (scifi's Rajdhani) independent of theme.fonts.heading/body — that import is baked
  // into the static css/themes/*.css file, so theme.js's fontsPreamble (which only sees
  // the GM's configured fonts) never touches it. theme.fonts.source: local means no
  // request to Google at all, so strip any such @import line on copy (#211 follow-up).
  // Without a files entry supplying the preset's own font (e.g. Rajdhani), the stack
  // falls back to the next family in the preset's own --font-heading list.
  const GOOGLE_FONTS_IMPORT_RE = /^@import\s+url\(['"]?https?:\/\/(fonts\.googleapis\.com|fonts\.gstatic\.com)[^)]*\)\s*;\s*$/;

  function copyGenreCSS() {
    if (writes !== 'all') return;
    if (!genrePreset) return;
    const src = path.join(__dirname, `../css/themes/${genrePreset}.css`);
    const dest = path.join(outputDir, `css/themes/${genrePreset}.css`);
    ensureDir(dest);
    const fontsCfg = publishConfig.theme.fonts || {};
    let css = fs.readFileSync(src, 'utf8');
    if (fontsCfg.source === 'local' || fontsCfg.source === 'self-host') {
      css = css
        .split('\n')
        .filter((line) => !GOOGLE_FONTS_IMPORT_RE.test(line.trim()))
        .join('\n');
    }
    if (writeOut(dest, scopeColorScheme(css))) console.log(`  wrote css/themes/${genrePreset}.css`);
  }

  // `gm-publish init` scaffolds css/overrides.css next to vault.config.json as the seam for
  // durable per-site CSS. It is the only stylesheet the build does not generate, so it is the
  // only one safe to hand-edit — theme.css is rewritten every build. Returns whether a link
  // tag should be emitted; absent file means no link, no 404.
  function copyOverridesCSS() {
    const src = path.join(configDir, 'css/overrides.css');
    if (!fs.existsSync(src)) return false;
    // A sheets-only build copies it too: the pages it writes link it, and nothing else reads it.
    if (writes === 'none') return true;
    const dest = path.join(outputDir, 'css/overrides.css');
    // Output inside the site dir: never rewrite the GM's own source file.
    if (path.resolve(src) === path.resolve(dest)) return true;
    ensureDir(dest);
    if (writeOut(dest, scopeColorScheme(fs.readFileSync(src, 'utf8')))) console.log('  wrote css/overrides.css');
    return true;
  }

  // The vault's extra stylesheets (player_site.theme.stylesheets): each path is looked for in the vault, then in the site
  // folder, never outside the two. Each found .css is copied to css/extra/ under its own file name (a full build) and
  // linked on every page (a sheets-only build copies them too: its pages link them). Each goes through scopeColorScheme,
  // as every stylesheet the build writes does, so its light and dark rules answer to the reader's toggle. A missing file, one that is not a .css and a second file of the same name are warnings: the
  // build goes on without them. Returns the file names to link, in the order written.
  function copyExtraStylesheets() {
    const setting = nm('player_site.theme.stylesheets');
    const vaultRoot = path.resolve(config.vaultPath);
    const siteRoot = path.resolve(configDir);
    const inside = (root, p) => p.startsWith(root + path.sep);
    // A link inside either folder is followed and must land inside it too, or a file from elsewhere would be published.
    const real = (p) => { try { return fs.realpathSync(p); } catch (e) { return null; } };
    const roots = [vaultRoot, siteRoot].map((root) => ({ root, real: real(root) }));
    const kept = new Map();
    for (const written of publishConfig.stylesheets || []) {
      let pointsOut = false;
      // `found` is the path as written (its file name names the copy); its target is checked by its real path.
      const found = roots.map(({ root }) => path.resolve(root, written)).find((p, i) => {
        if (!inside(roots[i].root, p) || !fs.existsSync(p)) return false;
        const target = real(p);
        if (!target || !roots[i].real || !inside(roots[i].real, target)) { pointsOut = true; return false; }
        return fs.statSync(target).isFile();
      });
      if (!found && pointsOut) {
        printWarning(`${setting} entry "${written}" is a link to a file outside the vault (${vaultRoot}) and the site folder (${siteRoot}); it is left out`);
        continue;
      }
      if (!found) {
        printWarning(`${setting} entry "${written}" was not found in the vault (${vaultRoot}) or the site folder (${siteRoot}); it is left out`);
        continue;
      }
      if (path.extname(found).toLowerCase() !== '.css') {
        printWarning(`${setting} entry "${written}" is not a .css file; it is left out`);
        continue;
      }
      const name = path.basename(found);
      if (kept.has(name)) {
        printWarning(`${setting} entry "${written}" has the same file name as "${kept.get(name).written}"; only the first is used`);
        continue;
      }
      kept.set(name, { written, found });
    }
    if (writes !== 'none') {
      for (const [name, { found }] of kept) {
        const dest = path.join(outputDir, ...EXTRA_CSS_DIR.split('/'), name);
        ensureDir(dest);
        if (writeOut(dest, scopeColorScheme(fs.readFileSync(found, 'utf8')))) console.log(`  wrote ${EXTRA_CSS_DIR}/${name}`);
      }
    }
    return [...kept.keys()];
  }

  // The to-hit calculator's script is copied after the pages are written, and only when one of them
  // loads it: a GURPS PC page with weapon rows, its Combat tab and the calculator on (#420).
  const TOHIT_SCRIPT = 'gurps-tohit.js';
  const TOHIT_SCRIPT_TAG = /<script\b[^>]*\bsrc="[^"]*js\/gurps-tohit\.js"/;
  let tohitScriptLoaded = false;
  function copyOneJS(file) {
    const dest = path.join(outputDir, 'js', file);
    ensureDir(dest);
    if (copyOut(path.join(__dirname, '../js', file), dest)) console.log(`  wrote js/${file}`);
  }
  function siteCssHasCredit() {
    try { return fs.readFileSync(path.join(outputDir, 'css', 'style.css'), 'utf8').includes('.credit-raven'); } catch (_) { return false; }
  }
  function copyJS() {
    // A sheets-only build writes pages whose header leaves its menu clicks to js/nav.js, so it
    // refreshes that one script: the site may still hold the older one (#439).
    if (writes === 'sheets') { copyOneJS('nav.js'); return; }
    if (writes !== 'all') return;
    const jsDir = path.join(__dirname, '../js');
    if (!fs.existsSync(jsDir)) return;
    for (const file of fs.readdirSync(jsDir)) {
      if (!file.endsWith('.js')) continue;
      // The link-preview script is for a site that has the cards file; with previews off no
      // page loads it, so it is not copied.
      if (file === 'previews.js' && publishConfig.link_previews === 'off') continue;
      // Likewise the Connections script: with Connections off no page holds a section or loads it.
      if (file === 'connections.js' && publishConfig.connections === 'off') continue;
      if (file === TOHIT_SCRIPT) continue;
      copyOneJS(file);
    }
  }

  // theme.fonts.source: 'self-host' (#270): read the vault's font cache (filled by the async
  // prefetch before build()) into @font-face rules and a list of files to copy. Includes a
  // genre preset's own Google font (scifi's Rajdhani), whose @import copyGenreCSS strips.
  // A cache miss warns and leaves the family on its fallback stack — never a Google import.
  let selfHosted = null;
  function selfHostedFonts() {
    if (selfHosted) return selfHosted;
    const fonts = publishConfig.theme.fonts || {};
    selfHosted = { css: '', files: [] };
    if (fonts.source === 'self-host') {
      const families = fontsLib.selfHostFamilies(fonts, fontsLib.presetFamiliesFor(publishConfig.theme));
      selfHosted = fontsLib.selfHostedFontFaces(config.vaultPath, families, console.warn, { offline: options.offline === true });
    }
    return selfHosted;
  }

  // Source 'google' means every visitor's browser calls Google on page load. Say so, once
  // per build, whenever an import is actually emitted (#270).
  function warnGoogleFonts() {
    const fonts = publishConfig.theme.fonts || {};
    if (fonts.source === 'local' || fonts.source === 'self-host') return;
    const names = [...googleFontNames(fonts), ...fontsLib.presetFamiliesFor(publishConfig.theme)]
      .filter((v, i, a) => a.indexOf(v) === i);
    if (names.length === 0) return;
    console.warn(`  WARNING: ${fontsLib.GOOGLE_WARNING(names.join(', '))}`);
  }

  // The typefaces the site serves from fonts/, for NOTICE.txt: each Google family by its folder and
  // one of its files (whose name table says its copyright and licence), and the paths of the fonts
  // the GM supplied. A file two sources share (a skin's and a style's typeface) is copied once.
  const servedGoogleFonts = new Map();
  const servedLocalFonts = [];
  const fontsWritten = new Set();
  // `props`: the prop styles' fonts, which are recorded, said and marked in a kept folder as the styles' files are
  // (#560).
  function copyFontFiles(files, { props = false } = {}) {
    if (writes !== 'all') return;
    for (const f of files) {
      if (fontsWritten.has(f.rel)) continue;
      fontsWritten.add(f.rel);
      const out = `fonts/${f.rel}`;
      const dest = path.join(outputDir, 'fonts', f.rel);
      ensureDir(dest);
      const tracked = props && keptRecord && inKeptFolder(out);
      const data = tracked ? fs.readFileSync(f.from) : null;
      const mine = tracked && keptReplacing(dest, out, data);
      if (!copyOut(f.from, dest)) continue;
      if (tracked) keptWrote(out, data, mine);
      if (f.family && !servedGoogleFonts.has(f.family)) servedGoogleFonts.set(f.family, { folder: f.rel.split('/')[0], from: f.from });
      console.log(`  wrote ${out}`);
      if (mine) console.log(`  replaces kept file: ${out}`);
    }
  }

  function copySelfHostedFonts() {
    copyFontFiles(selfHostedFonts().files);
  }

  function writeThemeCSS() {
    if (writes !== 'all') return;
    warnGoogleFonts();
    const css = scopeColorScheme(generateThemeCSS(publishConfig.theme, { selfHostCss: selfHostedFonts().css }));
    const dest = path.join(outputDir, 'css/theme.css');
    ensureDir(dest);
    if (writeOut(dest, css)) console.log('  wrote css/theme.css');
  }

  // theme.fonts.source: 'local' (#211): the @font-face rules theme.js writes into
  // css/theme.css reference "../fonts/<fontOutputPath(path)>" — copy each listed file to
  // that same path (the full relative subpath, not just the basename, so two fonts that
  // happen to share a filename in different subfolders don't overwrite each other —
  // #211 follow-up) so the reference resolves. Same vault-relative safety check as
  // campaign_image: resolves against vaultPath, throws if it escapes the vault, warns
  // and skips (never fails the build) if the file just isn't there. A path whose
  // extension isn't a real font format is rejected with a warning before any of that —
  // otherwise a mistyped `files[].path` (e.g. a GM's .md page) would get copied straight
  // into the public site.
  function copyThemeFonts() {
    if (writes !== 'all') return;
    const fontsCfg = publishConfig.theme.fonts || {};
    copySelfHostedFonts();
    const files = Array.isArray(fontsCfg.files) ? fontsCfg.files : [];
    if (files.length === 0) return;
    const vaultRoot = path.resolve(config.vaultPath);
    for (const f of files) {
      if (!f || !f.path) continue;
      const outPath = fontOutputPath(f.path);
      const ext = outPath.includes('.') ? outPath.split('.').pop().toLowerCase() : '';
      if (!Object.prototype.hasOwnProperty.call(FONT_FORMATS, ext)) {
        console.warn(`  WARNING: ${nm('player_site.theme.fonts.files')} entry "${f.path}" is not a supported font file (.woff2/.woff/.ttf/.otf) — skipping`);
        continue;
      }
      const vaultFontPath = path.resolve(vaultRoot, f.path);
      if (!vaultFontPath.startsWith(vaultRoot + path.sep)) {
        throw new Error(`Refusing to copy font file outside vault: ${f.path}`);
      }
      if (!fs.existsSync(vaultFontPath)) {
        console.warn(`  WARNING: ${nm('player_site.theme.fonts.files')} entry "${f.path}" not found in the vault — skipping`);
        continue;
      }
      // outPath now carries the GM's full relative subpath (not just a basename), so a
      // path containing ".." segments could otherwise escape outputDir/fonts/ on write —
      // the same class of check as vaultFontPath above, applied to the destination.
      const fontsRoot = path.resolve(outputDir, 'fonts');
      const dest = path.resolve(fontsRoot, outPath);
      if (dest !== fontsRoot && !dest.startsWith(fontsRoot + path.sep)) {
        console.warn(`  WARNING: ${nm('player_site.theme.fonts.files')} entry "${f.path}" resolves outside the site's fonts/ directory — skipping`);
        continue;
      }
      ensureDir(dest);
      if (!copyOut(vaultFontPath, dest)) continue;
      if (!servedLocalFonts.includes(outPath)) servedLocalFonts.push(outPath);
      console.log(`  wrote fonts/${outPath}`);
    }
  }

  function writeNoJekyll() {
    if (writes !== 'all') return;
    writeOut(path.join(outputDir, '.nojekyll'), '');
  }

  function write404() {
    if (writes !== 'all') return;
    const html = fourOhFourTemplate({
      siteTitle: config.siteTitle,
      siteUrl: config.siteUrl,
      four_oh_four: publishConfig.four_oh_four,
      theme: publishConfig.theme,
      genrePreset: publishConfig._genrePreset,
      overridesCss: publishConfig._overridesCss,
    });
    if (writeHtml(path.join(outputDir, '404.html'), html)) console.log('  wrote 404.html');
  }

  // The GM's own pages (player_site.own_pages, #850), each put under the site's menu bar once the after_build steps
  // have put it on the site: the page moves aside to `<name>.own.html` and a site page framing it takes its address.
  // A page already framed (a rebuild whose steps left it as it was) is framed again from the kept copy, so its menu
  // is this build's.
  function frameOwnPages(navFor, stepsRan) {
    const { ownPageTemplate, ownPageTitle, ownFileOf, FRAME_MARK } = require('./templates/own-page');
    for (const address of publishConfig.own_pages || []) {
      const parts = address.split('/');
      if (!/\.html?$/i.test(address) || address.startsWith('/') || address.includes('\\') || parts.some((s) => s === '' || s === '.' || s === '..')) {
        console.warn(`  WARNING: ${nm('player_site.own_pages')} lists "${address}", which is not an address on the site ending in .html (such as map/index.html) — left as it is`);
        continue;
      }
      const at = path.join(outputDir, ...parts);
      const ownAt = path.join(outputDir, ...ownFileOf(address).split('/'));
      if (!fs.existsSync(at)) {
        // Only worth a word when the steps ran: a build without them has nothing there to frame.
        if (stepsRan) console.warn(`  WARNING: ${nm('player_site.own_pages')} lists "${address}", but the build and its after_build steps put no page there — no page to put under the menu`);
        continue;
      }
      if (linkOnPath(at) || linkOnPath(ownAt)) { refuseLinked(linkOnPath(at) ? at : ownAt); continue; }
      if (!fs.readFileSync(at, 'utf8').includes(FRAME_MARK)) fs.renameSync(at, ownAt);
      else if (!fs.existsSync(ownAt)) {
        console.warn(`  WARNING: ${nm('player_site.own_pages')}: "${address}" is a framed page whose own page (${ownFileOf(address)}) is gone — left as it is`);
        continue;
      }
      const title = ownPageTitle(fs.readFileSync(ownAt, 'utf8'), address, config.siteTitle);
      if (writeHtml(at, ownPageTemplate(address, title, navFor, config, publishConfig))) console.log(`  wrote ${address} (your page ${ownFileOf(address)} under the site's menu)`);
    }
  }

  // An unclosed <!-- comment -->, gm-only or spoiler marker strips the rest of the file to
  // EOF. That is the right behavior — never leak the block — but it must not be silent, or
  // an author who forgot a `-->` loses the tail of the page with no signal.
  function logWarnings(outputPath, warnings) {
    for (const warning of warnings || []) {
      console.warn(`  WARNING: ${outputPath}: ${warning}`);
    }
  }

  function copyImages(imageMap) {
    if (writes === 'none') return;   // a fast build copies the pictures its pages use, so an after_build step can convert them
    let copied = 0;
    for (const entry of Object.values(imageMap)) {
      const dest = path.join(outputDir, 'images', entry.relPath);
      ensureDir(dest);
      if (copyOut(entry.encodedPath || entry.sourcePath, dest)) copied += 1;
    }
    console.log(`Copied ${copied} images`);
  }

  // Main build logic
  if (!dry) assertSafeOutputDir();
  // scanConfigFor routes the scanner through the vault's normalized player_site.hide.folders
  // (#209), and scanAttachments applies the same skip list to the attachments tree (#210).
  // `explain`, `manifest diff` and `doctor --site` use the same helper so all four predict
  // exactly the same exclusions the build applies.
  // The GM site showing whole notes reads every folder but the plugin's own (its working folders among them: no site
  // shows those, and no build asks the GM about them) and the GM's personal one; a page in a
  // folder the player site hides is then marked with that reason.
  const scanConfig = gm && show.has('notes')
    ? Object.assign({}, config, { excludeDirs: [...ALWAYS_EXCLUDE_DIRS, ...WORKSPACE_DIRS] })
    : scanConfigFor(config, hideFrom);
  console.log('Scanning vault:', config.vaultPath);
  const scanReport = scanVaultReport(scanConfig);
  let pages = warnScanReport(scanReport);
  // A fast build checks the folders PC pages go in: every PC the scan found, kept or not.
  const scannedPcDirs = onlySheets ? new Set(pages.filter((p) => p.frontmatter.type === 'pc').map((p) => path.posix.dirname(p.outputPath))) : null;
  console.log(`Found ${pages.length} pages`);
  // Capture the scanned pages before the manifest/draft filters reassign `pages` to the published
  // subset, so templates can reach context that is excluded from rendering — above all the
  // `_Campaign` overview, which is normally unpublished. This preserves page *membership* only:
  // the page objects are shared, so any later field-level frontmatter filtering on published pages
  // is visible here too. Use corpus to reach excluded *pages* (e.g. the overview), not to recover
  // fields stripped from a *published* page.
  const corpus = pages.slice();

  // NFC-normalized (#139): manifest.publishing/excluded entries are already canonicalized
  // by manifest.js's stripInlineComment, so every Set.has()/lookup comparison against them
  // below needs the scanned path in the same normal form — otherwise an NFD-typed filename
  // (e.g. from an editor or OS that decomposes accents) silently fails to match its NFC
  // manifest entry, or vice versa.
  function vaultRelPathOf(page) {
    return vaultRelPath(config.vaultPath, page.sourcePath);
  }

  // A Publishing entry that matches no scanned file silently removes nothing and publishes
  // nothing — the page just never appears. Say so, so a typo can't blackhole a page.
  // Played sessions the manifest would withhold (#277): reported once, at the end of the
  // build, because the per-file warning drowns in a real build's log.
  const unpublishedPlayedSessions = [];
  const unlistedRecords = [];
  if (manifest && !gm) {
    const scanned = new Set(corpus.map(vaultRelPathOf));
    for (const entry of manifest.publishing) {
      if (!scanned.has(entry)) {
        console.warn(`  WARNING: the publish list names "${entry}" but no such page was scanned`);
      }
    }

    // Reverse direction (#101): a played session/chapter present in the vault but absent from
    // the manifest silently never publishes — session-wrapup writes canon but never registers
    // the file, and the allowlist then drops it with no signal. The landing "Latest Session"
    // block falls back to the previous session while showing the new date, which reads as a
    // broken link. Warn on registrable types that are in neither the Publishing nor the
    // Excluded list (a deliberate exclusion is a decision, not an oversight).
    // The publish list is enforced as an allowlist (the filter below), so the warning is true.
    // The warning itself waits for the verdicts below (#828).
    const registered = new Set([...manifest.publishing, ...(manifest.excluded || [])]);
    for (const page of corpus) {
      const type = page.frontmatter && page.frontmatter.type;
      if (!REGISTRABLE_TYPES.has(type)) continue;
      const rel = vaultRelPathOf(page);
      if (!registered.has(rel)) {
        if (isPlayedSession(page.frontmatter)) {
          unpublishedPlayedSessions.push({ rel, title: page.title || path.basename(rel, '.md') });
          continue;
        }
        unlistedRecords.push({ page, rel, type });
      }
    }
  }

  // One verdict per page, from the shared decision module — the same call
  // `manifest diff`, `doctor --site` and `explain` make, so what those commands
  // predict is exactly what the build does. Everything that is not published is
  // dropped below, before the link map, so a link to a withheld page resolves to
  // nothing and renders as plain text rather than as a broken href. Story companion
  // files are folded into their PC first (the DRAFT rule needs that pairing). The
  // rename tool asks the same function for the pages the link map is built from.
  const { verdicts, published, playerPublished } = publishedPages(pages, {
    vaultPath: config.vaultPath, publishConfig, manifest, relOf: vaultRelPathOf,
    ...(gm ? { site: 'gm', show, hiddenFolders: playerConfig.exclude_dirs, playerConfig } : {}),
  });
  if (gm) {
    for (const page of pages) {
      const verdict = verdicts.get(page);
      if (verdict.code === 'GM_SHOWN') page.gmHiddenBecause = verdict.reason;
    }
    // A note cannot forge a mark: its own private-use characters go once, here, before the build puts any marks
    // of its own into its text (a secret alias, a stub's cut), which the strips then keep (`mark.sanitized`).
    // So every text given to a strip with this `mark` must come from `corpus`, sanitized here.
    for (const page of corpus) {
      page.markdown = sanitize(page.markdown);
      if (page.storyMarkdown) page.storyMarkdown = sanitize(page.storyMarkdown);
      page.frontmatter = mapStrings(page.frontmatter, sanitize);
      if (typeof page.displayTitle === 'string') page.displayTitle = sanitize(page.displayTitle);
    }
  }
  // In memory, for `explain --shown`: the note asked about is built as if it published, so
  // what it would put on the site can be read before it is given a page. A story companion
  // is shown with its PC. A `publish: false` note is never built.
  const shownRel = dry && options.shownFor ? canonicalNfc(options.shownFor) : null;
  const shownPage = shownRel === null ? null
    : pages.find(p => vaultRelPathOf(p) === shownRel)
      || pages.find(p => p.storyMarkdown && vaultRelPathOf(p).replace(/\.md$/i, STORY_SUFFIX) === shownRel) || null;
  if (shownPage && !publishesPage(verdicts.get(shownPage)) && publishMode(shownPage.frontmatter) !== 'none') {
    verdicts.set(shownPage, { bucket: 'publish', code: 'OK', reason: 'built as if it published', outputPath: shownPage.outputPath });
    published.push(shownPage);
  }
  const withCode = (...codes) => pages.filter(p => codes.includes(verdicts.get(p).code));

  // A session or chapter the build holds back as prep (status prepped or planned, a prep stage or
  // source) is not an oversight: it publishes once it is played (#828). Listing it now would
  // publish it before play, so only the others are named.
  for (const { page, rel, type } of unlistedRecords) {
    const verdict = verdicts.get(page);
    if (verdict && verdict.code.startsWith('AUTO_EXCLUDED_')) continue;
    const kind = type === 'chapter' ? 'chapter' : 'session';
    console.warn(`  WARNING: "${rel}" (type: ${type}) is present in the vault but not on the publish list — this ${kind} will NOT publish. Put it on the list with manifest apply --publish "${rel}" (manifest publish-played does it for finished sessions).`);
  }

  const draftExcluded = withCode('DRAFT_EXCLUDED');
  // The counts of what the player site holds back are the player build's to print.
  if (!gm && draftExcluded.length > 0) console.log(`Excluded ${draftExcluded.length} DRAFT entity/entities`);

  const autoExcluded = withCode(
    'AUTO_EXCLUDED_STATUS', 'AUTO_EXCLUDED_STAGE', 'AUTO_EXCLUDED_SOURCE');
  if (!gm && autoExcluded.length > 0) console.log(`Auto-excluded ${autoExcluded.length} prep/draft file(s)`);

  if (!gm && manifest) {
    // A scene, Plan or Table Log on the publish list is never published; say so for each, once.
    const listed = new Set(manifest.publishing);
    for (const p of withCode('PREP_TYPE')) {
      if (listed.has(vaultRelPathOf(p))) printWarning(`prep note on the publish list: ${vaultRelPathOf(p)} never publishes`);
    }
    for (const p of withCode('TABLE_LOG')) {
      if (listed.has(vaultRelPathOf(p))) printWarning(`Table Log on the publish list: ${vaultRelPathOf(p)} never publishes`);
    }
  }

  if (!gm && manifest) {
    // A prep file the GM explicitly listed under Publishing: named here because a
    // reader landing on a published prep page deserves an explanation for why it's
    // there. decidePage checks the manifest allowlist before the auto-exclude
    // heuristics (publish-decision.js's evaluation order), so a re-included page's
    // verdict code is OK, not AUTO_EXCLUDED_* — it never reaches the "Auto-excluded
    // N" tally above at all. That count is therefore always the pages genuinely
    // withheld today, not "auto-excluded, then some put back": this line is purely
    // informational rather than a subtraction from the one above it.
    const reincluded = pages.filter(p => autoExcludeCode(p.frontmatter) && publishesPage(verdicts.get(p)));
    if (reincluded.length > 0) {
      console.log(`Manifest override: re-included ${reincluded.length} auto-excluded file(s)`);
    }
  }

  if (!gm && manifest) {
    // Everything the earlier rules let through: the manifest allowlist is the only
    // thing between these pages and the site. decidePage evaluates the allowlist
    // before `publish: false`, in the order build's own passes ran, so both those
    // codes count as having reached this stage.
    const beforeManifest = new Set([
      'DRAFT_EXCLUDED', 'AUTO_EXCLUDED_STATUS', 'AUTO_EXCLUDED_STAGE', 'AUTO_EXCLUDED_SOURCE',
      'PREP_TYPE', 'TABLE_LOG', 'DIR_ALWAYS_EXCLUDED', 'IMAGE_GUIDANCE', 'DIR_UNMAPPED', 'NO_TYPE',
    ]);
    const reachedManifest = pages.filter(p => !beforeManifest.has(verdicts.get(p).code));
    // Allowlist membership alone, exactly as the old pass counted it: `publish: false`
    // was dropped by a LATER pass, so a page that is both listed and never-publish
    // still counted on this line. It is subtracted on the next line instead.
    const allowSet = new Set(manifest.publishing);
    const kept = reachedManifest.filter(p => allowSet.has(vaultRelPathOf(p)));
    console.log(`Manifest filter: ${reachedManifest.length} → ${kept.length} pages`);
  }

  const heldBack = withCode('WITHHELD');
  if (!gm && heldBack.length > 0) console.log(`Kept off ${heldBack.length} note(s) marked withheld (a reveal publishes them)`);

  const neverPublish = withCode('PUBLISH_FALSE', 'PUBLISH_NONE');
  if (!gm && neverPublish.length > 0) {
    console.log(`publish: false — skipped ${neverPublish.length} file(s)`);
  }

  // A note the build writes no page for (previews.js getsNoPage) leaves the list here, with
  // the unpublished: the link map, backlinks, Connections, indexes, search and cards all read
  // `pages`, so none of them can name it or link to a file that is not built.
  // Which notes get no page is decided once, for this site: a listed-only prop is judged on the body this site shows.
  decideNoPage(published, gm ? { gm: true, show, excludeSections, excludeCallouts } : { excludeSections, excludeCallouts });
  // The GM site: the pages the player site writes a page for, judged as the player site judges them (a listed-only prop
  // whose words are all the GM's has a page here and none there), for the pictures a Story page may show.
  const playerPaged = gm ? new Set(playerPublished.filter((p) => !noPageFor(p, { excludeSections, excludeCallouts }))) : null;
  // The chapter notes this site does not publish, for the Story's warnings: a session naming one is told why.
  const publishedSet = new Set(published);
  const unshownChapters = pages.filter((p) => p.frontmatter && p.frontmatter.type === 'chapter' && !publishedSet.has(p));
  pages = published.filter(p => !getsNoPage(p));
  // A page whose address leads through a link in a kept folder (a full build's clean leaves only those; a fast build
  // cleans nothing) is never written (#507). It leaves the list here, like an unpublished note, so no link, index or
  // search entry names a page the site does not have; the build counts it an error.
  const linkedOut = (out) => (writes === 'sheets' || (!gm && config.preserveDirs.some((d) => d.toLowerCase() === String(out).split('/')[0].toLowerCase())))
    && linkOnPath(path.join(outputDir, ...String(out).split('/')));
  pages = pages.filter((p) => {
    if (!p.outputPath || !linkedOut(p.outputPath)) return true;
    refuseLinked(path.join(outputDir, ...p.outputPath.split('/')));
    return false;
  });
  // The props a container lists with no page of their own (previews.js listedOnly): its listing and state file show
  // them, from their published frontmatter (reduced with the pages' below).
  const listedOnlyPages = published.filter((p) => listedOnly(p));

  const linkMap = buildLinkMap(pages);
  console.log(`Built link map with ${Object.keys(linkMap).length} entries`);

  // The props page: one per site, when it publishes a prop note. Its address is decided here, so
  // no prop takes it, the menu links it and each prop page's bar links it. A fast build writes no
  // page of it, but its sheets' menus link it as a full build's do.
  const keptDirs = gm ? [] : config.preserveDirs;
  const placed = placeCollection({ pages, settingsLike: publishConfig, pageOutputs: pages.map((p) => p.outputPath), keptDirs, site: gm ? 'gm' : 'player', name: nm('player_site.props.address') });
  if (placed.warning) console.warn(`  WARNING: ${placed.warning}`);
  // A [[wikilink]] in the words prints as its name, as the landing banner's does.
  let collection = placed.collection && { ...placed.collection, title: plainMetaValue(placed.collection.title), intro: placed.collection.intro && plainMetaValue(placed.collection.intro) };

  // The props the player site ships: a prop note's own file, at its address, with the files
  // it links. A prop ships with its note's full page; a stub's prop does not. A fast build
  // plans none. The doctor reads the plan from publishConfig._props.
  const propPlan = onlySheets ? null : planProps({
    vaultPath: config.vaultPath, pages: corpus, relOf: vaultRelPathOf,
    // The GM site shows every prop of every note it shows, uncut while Keeper blocks are on; it keeps no folder.
    ships: gm ? (p) => pages.includes(p) : (p) => pages.includes(p) && publishMode(p.sourceFrontmatter || p.frontmatter) !== 'stub',
    taken: propTaken({ pageOutputs: pages.map((p) => p.outputPath), keptDirs, collection }),
    cutKeeper: gm ? !show.has('gm_only_blocks') : true, cleanup: writes === 'all' && !gm,
  });
  publishConfig._props = propPlan;
  // What else the site serves at an address, for the links the GM writes (resolveSiteLink): each shipping prop's
  // files and the props page, the GM's own pages (player_site.own_pages, which the after_build steps put there, so a
  // link to `map/index.html` is that page, not a note named `index`), and the kept folders.
  const siteLinks = {
    addresses: [...(propPlan ? propPlan.props.filter((p) => p.ships).flatMap((p) => p.files.map((f) => f.out)) : []),
      ...(collection ? [collection.address] : []), ...(publishConfig.own_pages || [])],
    kept: keptDirs,
  };
  for (const r of propPlan ? propPlan.problems : []) console.warn(`  WARNING: ${r.rel}: ${r.detail} — ${r.fix}`);

  // A GM alias must never reach the site (#212): rewrite every one to the
  // title of the note that owns it, in every scanned page's body and
  // frontmatter, before anything renders or derives from them. Owners come
  // from the whole vault; the rewrite runs over the corpus, not just `pages`,
  // because the landing page also reads unpublished pages.
  // pairHubs does that rewrite (in place, `apply`) and then pairs each session index with
  // its Wrap-Up — the one alias-then-pair path `explain` and `manifest publish-played`
  // take too, so all three pair on the same frontmatter (#276).
  const allNotes = scanAllNotes(config.vaultPath);   // read once: the pairing and the note-faults audit both take it
  rememberHiddenNames(linkMap, allNotes);
  // Whether a parent_location link opens the campaign Overview, resolved as a link is: a path-style link by the note
  // whose path ends with it, a bare one by file name first, then by name: or alias when no note has that file name.
  // The Locations listing reads a top-level place whose parent is the Overview as having no parent, so the regions
  // stay grouped by location_type.
  {
    const key = (v) => canonicalNfc(String(v).replace(/_/g, ' ').trim()).toLowerCase();
    const notesHere = allNotes || [];
    const overviews = notesHere.filter((n) => String((n.frontmatter || {}).type || '').trim().toLowerCase() === 'campaign_overview');
    const stems = new Set(notesHere.map((n) => key(path.posix.basename(n.vaultPath))));
    publishConfig._isOverviewRef = (ref) => {
      const target = key(refTarget(ref).replace(/\.md$/i, ''));
      if (!target || !overviews.length) return false;
      if (target.includes('/')) return overviews.some((n) => key(n.vaultPath) === target || key(n.vaultPath).endsWith('/' + target));
      if (stems.has(target)) return overviews.some((n) => key(path.posix.basename(n.vaultPath)) === target);
      return overviews.some((n) => [(n.frontmatter || {}).name, ...[].concat((n.frontmatter || {}).aliases || [])]
        .some((v) => typeof v === 'string' && v.trim() && key(v) === target));
    };
  }
  // The GM site follows the player site: names are withheld, and hub bodies give way to Wrap-Ups, by what the player
  // site publishes; the GM site then keeps those names, marked.
  const onPlayerSite = gm ? new Set(playerPublished) : null;
  const hubPairs = gm
    ? pairHubs(corpus, pages.filter((p) => onPlayerSite.has(p)), { vaultPath: config.vaultPath, apply: true, allNotes, withheldWords: publishConfig.withheld_words, mark })
    : pairHubs(corpus, pages, { vaultPath: config.vaultPath, apply: true, allNotes, withheldWords: publishConfig.withheld_words });

  // Reduce every page's frontmatter to its PUBLISHED view before anything
  // derived is built from it.
  //
  // This used to run ~80 lines further down, after backlinks, the search index
  // and Connections had all already read the raw frontmatter — so
  // excluding a field removed it from the page and left it in every derived
  // view (#166). Excluding `relationships` still drew the old graph, with the
  // secret targets as node labels; excluding `occupation` still shipped it as
  // the search-index subtitle. The link map is built above and is what redirect
  // resolution actually consults, so `aliases`/`canon_status` are safe to strip
  // from here on.
  //
  // A session index with a published Wrap-Up has its body withheld (#276; the rule is
  // session-hub.js's). Decided for every page before this loop reduces any frontmatter,
  // and the body emptied inside it, before the published view is computed, so search,
  // backlinks, recency, Connections and the landing fallback agree with the
  // page. A hub linking a prepped NPC who never appeared must not become that NPC's
  // "Mentions".
  //
  // The pairs are computed HERE, once, on the unreduced frontmatter, and handed to every
  // reader — the session page, the Saga, the landing recap and recency. None of them
  // pairs on its own: excluding `documents`, `session` or `aliases` below would leave a
  // late re-pairing blind to the very links that paired the page (#276 final review).
  const hubWrapUps = new Map();
  for (const page of pages) {
    if (hubPairs.has(page)) hubWrapUps.set(page, hubPairs.get(page));
  }
  const stubFacts = new Map();
  hubWrapUps.linked = hubPairs.linked;
  // The pairs the Story spine reads (#543), paired here on the unreduced frontmatter as hubWrapUps is: the player
  // site's own; the GM site pairs hubs with every wrap-up it shows (a second, read-only pairing) for the Story pages
  // only, while which hub bodies are withheld still follows the player site.
  const storyPairs = gm
    ? (() => {
      const all = pairHubs(corpus, pages, { vaultPath: config.vaultPath, allNotes, withheldWords: publishConfig.withheld_words, mark });
      const onSite = new Set(pages);
      const out = new Map([...all].filter(([hub, wrap]) => onSite.has(hub) && onSite.has(wrap)));
      out.linked = all.linked;
      return out;
    })()
    : hubWrapUps;
  // Each PC page also shows the Overview's shared threads that name that PC (or the party). They are added to the PC's
  // markdown here, before the stub cut and the GM marks run, so both sites cut or mark them by the rules every other
  // line of its Current Status follows (a stub that cuts the section cuts them; the GM site marks what players do not
  // see). The link map exists by now (built above); the Overview's view is computed on a copy, always, published or
  // not (it is usually left off the publish list), by the same player-safe strip chain, and only its `## Open Threads`
  // section is read from it. A gm-only shared thread stays off the GM site's PC page too. A view that cannot be made
  // gives nothing, never the raw text. The Overview itself gets no page.
  // The same view gives the House Rules page its section: house rules are always public, so the page is made from the
  // Overview's published view whether or not the Overview itself publishes (`houseRulesMd`, '' with none).
  // An Overview in a folder the site never reads is scanned afresh and has not had the GM-alias rewrite the corpus has
  // (pairHubs, above): the leak check makes the same rewrite, so the page and the check read one text.
  const scannedPaths = new Set(corpus.map((p) => p.sourcePath));
  const aliasRewriter = gmAliasRewriter(corpus.concat(allNotes.filter((n) => !scannedPaths.has(n.sourcePath))), gm ? pages.filter((p) => onPlayerSite.has(p)) : pages, allNotes, publishConfig.withheld_words, gm ? mark : undefined);
  const overviewMd = overviewView({ allNotes, corpus, config, rewrite: aliasRewriter ? aliasRewriter.markdown : null, rewriteFreshOnly: true, viewOptions: { gm, mark, excludeCallouts, excludeSections, pcKeepSections, storyMoments },
    what: 'shared threads were left off the PC pages and the House Rules page was not built',
    warn: (message) => console.warn(`  WARNING: ${message}`) });
  const sharedAll = overviewMd === null ? [] : sharedEntries(overviewMd);
  // The party page lists every shared thread, one with no `involves` tail too (a PC page shows only those naming it).
  const partyShared = overviewMd === null ? [] : sharedEntries(overviewMd, { all: true });
  let houseRulesMd = overviewMd === null ? '' : houseRulesOf(overviewMd);
  // A note of the GM's already at house-rules.html keeps it: no generated page, no second menu link.
  const houseRulesOwner = houseRulesMd ? pages.find((p) => p.outputPath === 'house-rules.html') : null;
  if (houseRulesOwner) {
    console.warn(`  WARNING: ${vaultRelPathOf(houseRulesOwner)} owns house-rules.html, so the Overview's House Rules section is not published as a page of its own while that note keeps the address`);
    houseRulesMd = '';
  }
  for (const page of pages) {
    if (sharedAll.length && String((page.frontmatter || {}).type).trim().toLowerCase() === 'pc') {
      page.markdown = withSharedThreads(page.markdown, threadsOnPage(page, sharedAll, { linkMap, pages, outOfPlay: publishConfig.statuses.out_of_play }));
    }
    if (hubWrapUps.has(page)) page.markdown = '';
    // `publish: stub` — emit the page shell so navigation and links still work,
    // but keep only the sections the GM explicitly named. Applied to
    // page.markdown itself, before the published view is computed, so every
    // downstream reader sees the same reduced body.
    if (publishMode(page.frontmatter) === 'stub') {
      const include = Array.isArray(page.frontmatter.publish_include_sections)
        ? page.frontmatter.publish_include_sections
        : [];
      // The cut is made on what the whole note publishes: cut first, and the heading or
      // marker that hid a line goes with it, so the strips below could not (#320). An
      // unclosed marker is reported from here: the cut text no longer holds it.
      const withhold = { excludeSections, excludeCallouts, frontmatter: page.frontmatter,
        warn: (message) => console.warn(`  WARNING: ${page.outputPath}: ${message}`) };
      // The cut text no longer holds a stray %% or an unclosed fence either: kept for the audit.
      const source = String(page.markdown || '');
      if (gm && show.has('sections')) {
        // The GM site's stub page is the whole note, what the stub cuts marked. The note was sanitized when it was
        // read, so the strips that run on it later keep these marks.
        // Its cut is decided by the player strips, which would warn in their own words; the page's marked strips say it.
        const quiet = { ...withhold, warn: undefined };
        const said = new Set();   // the one fault of one note is said once, though both texts are cut
        const warn = (message) => { if (!said.has(message)) { said.add(message); withhold.warn(message); } };
        page.markdown = stubMarked(source, include, quiet, mark, { warn });
        if (page.storyMarkdown) page.storyMarkdown = stubMarked(page.storyMarkdown, include, quiet, mark, { warn });
      } else {
        const cut = stubCut(source, include, withhold);
        stubFacts.set(page, { source, strays: cut.strays, openFence: cut.openFence, hidden: cut.hidden });
        page.markdown = cut.text;
        // A PC's story companion is a SEPARATE file paired in by the scanner and
        // rendered on its own page. Reducing only page.markdown left a stubbed PC
        // publishing its complete story — the same content the stub exists to
        // withhold, one URL over.
        if (page.storyMarkdown) {
          page.storyMarkdown = keepOnlySections(page.storyMarkdown, include, withhold);
        }
      }
    }
    const overridesForFile = fieldOverrides[vaultRelPathOf(page)] || {};
    // The section strip reads the file's own `type` (a handout's Keeper sections,
    // #280), which exclude_fields or publish_exclude_fields can remove from the
    // reader-facing copy below. Keep the original for it.
    page.sourceFrontmatter = page.frontmatter;
    page.frontmatter = publishedFrontmatter(
      page.frontmatter, excludeFields, overridesForFile);
    // The GM page lists what that took out, in its "Hidden from players" panel.
    if (gm) {
      page.gmHidden = show.has('fields') || show.has('relationships')
        ? hiddenFieldsOf(page.sourceFrontmatter, excludeFields, overridesForFile).filter((h) => show.has(h.kind))
        : [];
    }
  }
  for (const page of listedOnlyPages) {
    page.sourceFrontmatter = page.frontmatter;
    page.frontmatter = publishedFrontmatter(page.frontmatter, excludeFields, fieldOverrides[vaultRelPathOf(page)] || {});
  }

  // Two PCs on one live key would share one set of live stats (HP, loadouts, party board).
  {
    const byKey = new Map();
    for (const page of pages) {
      const fm = page.sourceFrontmatter || page.frontmatter;
      if (!fm || fm.type !== 'pc' || isCrew(fm)) continue;   // a crew's live record is its own (crew:…)
      const key = pcLiveKey(fm, page.title);
      byKey.set(key, (byKey.get(key) || []).concat(vaultRelPathOf(page)));
    }
    for (const [key, rels] of byKey) {
      if (rels.length > 1) console.warn(`  WARNING: ${rels.join(' and ')} share the live key "${key}", so they share one set of live stats. Give one a different live_key in its frontmatter.`);
    }
  }

  // Scanned here, not later, because the keep-list stability check below reads it.
  const imageMap = scanAttachments(scanConfig);
  // The interactive maps (`.html`) of the same attachments: copied beside the pictures, only those a map's entry shows.
  // A page whose real file is outside the vault (a link out of it) is none of the vault's: never copied. One elsewhere in
  // the vault (a link to it, its builder rewriting it in place) is the vault's; only a page a map's entry shows is copied.
  let mapPages = insideVault(scanAttachments(scanConfig, undefined, MAP_PAGE), scanConfig);
  const usedMapPages = new Set();
  // Each attachment's place under the attachments folder, as scanned: the image encoder later renames a picture it
  // encodes. A banner written with a folder must lead here (#362).
  const attachmentsFolder = String(scanConfig.attachmentsDir || require('./settings/registry').entry('vault.attachments').default).replace(/\\/g, '/').replace(/^\.\/|\/+$/g, '');
  const scannedRel = new Map(Object.entries(imageMap).map(([key, e]) => [key, e.relPath]));

  const { buildBacklinks, backlinksOf } = require('./backlinks');
  const { buildSearchIndex } = require('./search-index');
  const { scoreByRecency } = require('./recency');

  // Compute each page's "published view" — markdown with gm-only/spoiler blocks and
  // excluded sections removed — once, so derived widgets (backlinks, recency, the
  // Connections) never surface names that only appear in unpublished content
  // (B6 spoiler leak). Spoiler blocks are unrevealed narrative content, not permanent
  // secrets, but they're just as unpublished until reconcile's reveal step strips the
  // fence — until then they must never surface in a derived widget either.
  // What the strip chain reports as it runs (a stray %%, an unclosed fence), kept for the
  // note-faults audit at the end: the chain is not run a second time for it.
  const stripFacts = new Map();
  const publishView = (page) => sharedPublishView(page, { gm, mark, excludeCallouts, excludeSections, pcKeepSections, storyMoments }, { stubFacts, stripFacts });

  // Every page but a PC's first: the Story spine reads the wrap-ups' published views to decide which wrap-up folds.
  const isPcPage = (page) => String((page.sourceFrontmatter || page.frontmatter || {}).type).trim().toLowerCase() === 'pc';
  // Out of play by the note's own status: a site that hides the status field has taken it off `frontmatter` only.
  const outOfPlay = (page) => isOutOfPlay(page.sourceFrontmatter || page.frontmatter, publishConfig.statuses.out_of_play);
  for (const page of pages) if (!isPcPage(page)) publishView(page);

  // One page per session (#543): a wrap-up a Story unit claims has no page of its own. It moves onto its Story page's
  // address, under the session's title, and every link-map key that named it now names the Story page; it stays in
  // `pages`, a source of links and words like any page (backlinks, Connections, recency, search, cards, landing).
  const storyProbe = probeSpine(pages, storyPairs, imageMap);
  // The GM site: the addresses of the player site's own Story pages, from its pages and its pairs, so each GM Story
  // page can say what players see there (story-spine.js `players`). Before the fold, as the player site reads them.
  // Its pairs keep `linked`: a wrap-up linked to a session players do not see never stands in for another session.
  const playerPairs = gm ? Object.assign(new Map([...hubWrapUps].filter(([hub, wrap]) => onPlayerSite.has(hub) && onPlayerSite.has(wrap))),
    { linked: hubWrapUps.linked }) : null;
  // The pictures the player site has: a folder it hides is not scanned there.
  const playerImages = gm && show.has('notes') ? scanAttachments(scanConfigFor(config, hideFrom)) : imageMap;
  // Each address maps to the wrap-up the player page there is made from (or null), for the GM page that holds its own
  // wrap-up back with no recap of the players' to lead it: its chapter counts what the player page pictures (#569).
  const playerStory = gm ? new Map(probeSpine(pages.filter((p) => onPlayerSite.has(p)), playerPairs, playerImages).map((u) => [u.outputPath, u.wrapUpPage || null])) : null;
  const storyPlayers = gm ? { has: (out) => playerStory.has(out), shows: (page) => onPlayerSite.has(page), wrapUpAt: (out) => playerStory.get(out) || null } : null;
  // On the player site each shown chapter's note folds into its chapter page too (chapter pages): it has no page of its
  // own, and its published view becomes only what the chapter page shows of it (its Teaser or Recap), so nothing that
  // reads views (search, backlinks, recency, excerpts) reads any other part. Its whole view is kept for the old
  // introduction address's test (story-spine.js).
  applyFold(foldPlan(storyProbe, { chapters: !gm }), linkMap);
  for (const page of pages) {
    if (!isFoldedChapterNote(page)) continue;
    page.notePublishedMarkdown = page.publishedMarkdown || '';
    page.publishedMarkdown = chapterShownMarkdown(page.notePublishedMarkdown, page.foldedInto);
  }
  // The Chapters section merges into the Story So Far there: it leaves the menu, and its index (still the breadcrumb of
  // the other notes kept in the chapters folder) leads to the Story So Far.
  const chaptersMerged = pages.some((p) => isFoldedChapterNote(p) && /^chapters\//.test(p.foldedFrom));
  if (chaptersMerged) for (const page of pages) if (!isFolded(page) && /^chapters(\/|$)/.test(page.outputDir || '')) page.storySection = 'chapters';
  LOWER_KEYS.delete(linkMap);   // its folded spellings were read from the old addresses
  // The pages a Story page may picture beside its recap (story-figures.js), read once, after the fold has given each
  // page its final address. On the GM site only those the player site writes a page for, with a portrait the player
  // site has (and this one too), by their names as players read them, so both sites picture the same pages under the
  // same captions. Both spine calls below take this one list. A session's Story page also pictures the scenes played
  // in it: the scene notes never publish, and their pictures are named by the pages their places and people link, by
  // the same rules, with a picture both sites have. A name counts only where it is not inside a longer name of any
  // page players see (nameHolders, the same pages, PCs too). With `player_site.story.pictures` off there is none, and
  // no picture is copied for a Story page.
  const figureRules = { onPlayerSite: playerPaged, excludeFields, overridesOf: (page) => fieldOverrides[vaultRelPathOf(page)] || {},
    marks: mark ? mark.marks : null };
  const scenesOf = storyPictures ? sceneCandidates(allNotes, { names: pageNames(pages, figureRules), imageMap: playerImages, linkMap,
    folded: (name) => foldedPagePath(linkMap, name) }) : null;
  const storyFigures = storyPictures ? { scenePictures: scenePicturesMode(hideFrom), candidates: figureCandidates(pages, { imageMap: playerImages, ...figureRules })
    .filter((c) => c.key in imageMap),
    blockers: nameHolders(pages, figureRules),
    scenesFor: (unit) => scenesOf(unit).filter((c) => c.key in imageMap) } : null;

  // A PC note whose link or embed labels would change its headings is withheld whole
  // while character sheets are off. Decided once, here, so the page, its sections and
  // the search/backlink text all get the same answer. A heading's link to a folded wrap-up is read by the title it
  // prints (labelFoldedHeadings), so the keep-list and the page agree on it.
  for (const page of pages) {
    if (!isPcPage(page)) continue;
    page.markdown = labelFoldedHeadings(page.markdown, linkMap);
    if (page.storyMarkdown) page.storyMarkdown = labelFoldedHeadings(page.storyMarkdown, linkMap);
    if (!pcKeepSections) continue;
    page.headingsUnstable = pcHeadingsUnstable(page, linkMap, excludeSections, imageMap, { excludeCallouts, pcKeepSections });
    if (page.headingsUnstable) console.warn(`  WARNING: ${page.outputPath}: ${HEADINGS_UNSTABLE_WARNING}`);
  }
  for (const page of pages) if (isPcPage(page)) publishView(page);

  // `options.pcView` (in memory, for flush): no page is rendered. The result's `pcView.of(sourcePath)` is a published PC
  // note as its page reads it: its sections (pcSectionsOf, the page's own), the page's frontmatter and title, the rules
  // the strips ran with, and for a Blades crew `crewNote()`, the note hash its page's live sheet carries. Null for a
  // note the site has no PC page for.
  if (dry && options.pcView) {
    const byPath = new Map(pages.filter(isPcPage).map((p) => [path.resolve(p.sourcePath), p]));
    return {
      pcView: {
        of(sourcePath) {
          const page = byPath.get(path.resolve(sourcePath));
          if (!page) return null;
          const fm = page.sourceFrontmatter || page.frontmatter;
          const sections = pcSectionsOf(page, new Set());
          return {
            title: page.displayTitle || page.title, frontmatter: page.frontmatter, sections,
            rules: { excludeSections, excludeCallouts, pcKeepSections, storyMoments, frontmatter: fm },
            crewNote() {
              const info = require('./templates/fitd/crew').crewInfoOf(page.frontmatter, sections, sheetMeta(page));
              return info ? info.note : null;
            },
          };
        },
      },
    };
  }

  // Whether a Story section will exist. Computed early (pure function of pages) so the
  // top nav — threaded into every page, including story pages built later — can point
  // the Story group at story.html. Must match what buildStory() emits below.
  const hasStory = storyProbe.length > 0
    || pages.some(p => p.frontmatter && p.frontmatter.type === 'pc' && p.storyMarkdown);

  // Build-time data pipeline
  const backlinks = buildBacklinks(pages, linkMap);
  console.log(`Built backlinks for ${Object.keys(backlinks).length} entities`);

  const sessions = pages.filter(p => p.frontmatter.type === 'session');
  const chapters = pages.filter(p => p.frontmatter.type === 'chapter');
  const npcs = pages.filter(p => p.frontmatter.type === 'npc');
  const locations = pages.filter(p => p.frontmatter.type === 'location');

  const landingConfig = (publishConfig.landing || {});
  const recencyWindow = landingConfig.recency_window;

  // Pinned entries come first, in the order the GM listed them; recency fills
  // whatever slots are left. This is the supported way to override the scoring
  // heuristic — without it a GM who knows which entities matter this session
  // has to reverse-engineer a score to feature them, and cannot break a tie at
  // all. Named by the same form a wiki-link uses (the filename), so a name that
  // can be linked can be pinned.
  function withFeatured(scored, candidates, featured, max, label) {
    const names = Array.isArray(featured) ? featured.filter(n => typeof n === 'string') : [];
    if (names.length === 0) return scored.slice(0, max);
    const byName = new Map(candidates.map(p => [canonicalNfc(p.title), p]));
    const pinned = [];
    const seen = new Set();
    for (const name of names) {
      const page = byName.get(canonicalNfc(name));
      if (!page) {
        // Silence here would repeat the very complaint this fixes: config that
        // looks applied and does nothing.
        console.warn(`  WARNING: ${nm(`player_site.landing.${label}`)} names "${name}", which is not a published ${label.replace('featured_', '').replace(/s$/, '')} — check spelling, or it may be excluded from the site`);
        continue;
      }
      if (seen.has(page.outputPath)) continue;
      seen.add(page.outputPath);
      pinned.push({ page, score: Infinity, pinned: true });
    }
    const rest = scored.filter(s => !seen.has(s.page.outputPath));
    return [...pinned, ...rest].slice(0, max);
  }

  const maxNPCs = landingConfig.max_npcs;
  const maxLocations = landingConfig.max_locations;

  const recentNPCs = withFeatured(
    scoreByRecency(npcs, sessions, chapters, {
      gone: publishConfig.statuses.gone, window: recencyWindow, max: maxNPCs, type: 'npc', wrapUpFor: hubWrapUps,
    }),
    npcs, landingConfig.featured_npcs, maxNPCs, 'featured_npcs');

  const recentLocations = withFeatured(
    scoreByRecency(locations, sessions, chapters, {
      gone: publishConfig.statuses.gone, window: recencyWindow, max: maxLocations, type: 'location', wrapUpFor: hubWrapUps,
    }),
    locations, landingConfig.featured_locations, maxLocations, 'featured_locations');

  // Quick links: a short GM-curated row of "go here first" pages — a map, a
  // calendar, a house-rules page. Resolved here rather than in the template so
  // an unresolvable name warns once, in the same place as the featured_* names.
  const quickLinks = [];
  {
    const names = Array.isArray(landingConfig.quick_links)
      ? landingConfig.quick_links.filter(n => typeof n === 'string')
      : [];
    const byName = new Map(pages.map(p => [canonicalNfc(p.title), p]));
    const seen = new Set();
    for (const name of names) {
      const page = byName.get(canonicalNfc(name));
      if (!page) {
        console.warn(`  WARNING: ${nm('player_site.landing.quick_links')} names "${name}", which is not a published page — check spelling, or it may be excluded from the site`);
        continue;
      }
      if (seen.has(page.outputPath)) continue;
      seen.add(page.outputPath);
      quickLinks.push(page);
    }
  }
  publishConfig._quickLinks = quickLinks;

  console.log(`Recency: ${recentNPCs.length} NPCs, ${recentLocations.length} locations`
    + (quickLinks.length ? `, ${quickLinks.length} quick links` : ''));

  // Search index (skip if searchEnabled explicitly set to false in config)
  const searchEnabled = config.searchEnabled !== false;
  // The GM site's index is made from its pages' marked text with the marks taken out: it holds every word, hidden ones
  // too, and no token.
  const unmarked = (p) => {
    const view = { ...p, frontmatter: mapStrings(p.frontmatter, unmark) };
    for (const f of ['displayTitle', 'markdown']) if (typeof p[f] === 'string') view[f] = unmark(p[f]);
    if (typeof p.gmMarkedPublished === 'string') view.publishedMarkdown = unmark(p.gmMarkedPublished);
    return view;
  };
  // A chapter note folded where its chapter wrap-up is folded too is found once, as that page: the wrap-up's entry,
  // holding also what the page shows of the note (its Recap, where the wrap-up has none), and nothing else of it.
  const noteShownAt = new Map(pages.filter(isFoldedChapterNote).map((p) => [p.outputPath, p.publishedMarkdown || '']));
  const foldedWrapAt = new Set(pages.filter((p) => isFolded(p) && !isFoldedChapterNote(p)).map((p) => p.outputPath));
  const searchPages = pages.filter((p) => !(isFoldedChapterNote(p) && foldedWrapAt.has(p.outputPath)))
    .map((p) => (isFolded(p) && !isFoldedChapterNote(p) && (noteShownAt.get(p.outputPath) || '').trim()
      ? { ...p, publishedMarkdown: `${p.publishedMarkdown || ''}\n\n${noteShownAt.get(p.outputPath)}` } : p));
  const searchData = searchEnabled ? buildSearchIndex(gm ? searchPages.map(unmarked) : searchPages) : null;

  publishConfig._linkMap = linkMap;
  publishConfig._backlinks = backlinks;
  publishConfig._recentNPCs = recentNPCs;
  publishConfig._recentLocations = recentLocations;

  // What each page's subject is connected to (lib/connections.js), built once from the
  // published list. The pairs handed over are `hubWrapUps` (hub page -> its Wrap-Up, only
  // for hubs in `pages`), not the raw `hubPairs`, which also pairs unpublished hubs.
  const { buildConnections, connectionExtrasOf } = require('./connections');
  const connectionExtras = new Map();
  // A name's page in any spelling, and whether a name is a note at all (published or not): a tie or a participant
  // that names a note with no page is the Keeper's side of the story, and is left off the page (#476).
  const pageFor = (name) => foldedPagePath(linkMap, name) || foldedPagePath(linkMap, path.posix.basename(name));
  const noteExists = (name) => { const names = HIDDEN_NAMES.get(linkMap); const folded = (n) => foldName(canonicalNfc(n)); return names.has(folded(name)) || names.has(folded(path.posix.basename(name))); };
  publishConfig._hiddenNote = (name) => !linkMap[name] && !pageFor(name) && noteExists(name);
  publishConfig._connections = publishConfig.connections === 'off' ? null
    : buildConnections({ pages, linkMap, backlinks, hubPairs: hubWrapUps, imageMap, extras: connectionExtras, pageFor, noteExists, isOverviewRef: publishConfig._isOverviewRef });
  // The lists a session or chapter page gathers (who appeared, what happened, which sessions
  // a chapter holds). `for(page)` reads `connectionExtras` lazily, so filling it after the
  // index is built is sound; nothing asks for a model until a page renders.
  for (const [page, extras] of connectionExtrasOf(pages, { backlinks, hubPairs: hubWrapUps })) connectionExtras.set(page, extras);

  // Where the timeline actually lives. Decided after field filtering — so an excluded
  // `in_game_date` can't resurrect a timeline the GM meant to suppress — but before the nav
  // is built, so the nav link and the events/ redirect can't disagree with the renderer.
  // A root timeline.html is generated only when dated events exist; failing that, an
  // authored Timeline page (which a folderMap may place anywhere, e.g.
  // campaign/timeline.html) is the real target. With neither, Events keeps its own index.
  const { buildTimelineData, eventsNaming, renderTimelineHTML, renderTimelineStrip } = require('./timeline');
  const timelineData = buildTimelineData(pages);
  const generatesTimeline = timelineData.events.length > 0;
  // An authored Timeline takes Events over only when players would find something on it:
  // a title and bare headings (what a new vault starts with) would hide the list of events.
  const hasEntries = (p) => playerSafeMarkdown(p.markdown, { excludeCallouts, excludeSections, frontmatter: p.sourceFrontmatter || p.frontmatter, ...markOpt }).text
    .split('\n').some(line => line.trim() && !/^#{1,6}\s/.test(line.trim()));
  const authoredTimeline = pages.find(p => p.frontmatter.type === 'timeline' && hasEntries(p))
    || pages.find(p => p.outputPath.split('/').pop() === 'timeline.html' && hasEntries(p));
  const timelineHref = generatesTimeline
    ? 'timeline.html'
    : (authoredTimeline ? authoredTimeline.outputPath : null);

  console.log(`Found ${Object.keys(imageMap).length} image files`);

  // A picture a setting names (the campaign image, a banner, the props cover) is copied by its own step, not with
  // the attachments, and goes through the same encode: the landing hero is the first picture every visitor loads.
  // Returns where the bytes come from and the address they are written to, which is the one the page prints.
  // Without the cache each call gets its own scratch folder, since the encoder names its files 0.webp, 1.webp per
  // call and an attachment's encoded file waits in the scratch folder until the attachments are copied. The
  // attachments' addresses are claimed, so a campaign image hero.png never becomes an attachment's hero.webp.
  function encodedAsset(sourceFull, outRel, alsoClaimed = []) {
    if (!imagesEncoder) return { from: sourceFull, outRel };
    const one = { [path.basename(sourceFull)]: { sourcePath: sourceFull, relPath: outRel } };
    const tmpDir = imagesTmpDir && fs.mkdtempSync(path.join(imagesTmpDir, 'asset-'));
    // An attachment's own address is claimed too, where an encoded one used to be: a note banner's link is copied
    // there as it is (#362).
    const others = Object.entries(imageMap).filter(([, e]) => e.sourcePath !== sourceFull);
    const claimed = [...others.map(([, e]) => `images/${e.relPath}`), ...others.map(([key]) => `images/${scannedRel.get(key)}`), ...alsoClaimed];
    optimizeImages(one, publishConfig.images, tmpDir, { cacheDir: imagesCacheDir, encoder: imagesEncoder, claimed });
    const entry = Object.values(one)[0];
    return { from: entry.encodedPath || sourceFull, outRel: entry.relPath };
  }
  // The address each such picture was written to, for the file-name audit.
  const assetOutRel = new Map();

  // Re-encode before a single page renders. The tool owns both the image copy and every
  // `<img src>`, so converting here means the new extension flows into references at
  // emission time — no rewriting of generated HTML, and no string-matching URL-encoded
  // paths (`images/Rock%20Lavey.jpg`) that an external postbuild would silently miss.
  //
  // The cost of that ordering: player mode only learns which images are actually referenced
  // (`usedImages`) while rendering, so an unreferenced attachment is encoded here and then
  // dropped at copy time. Correct, just wasted work — and unavoidable without emitting a
  // `src` before knowing the extension it will end up with. The image cache in the site
  // folder makes it one encode per picture, ever, not one per build.
  let imagesTmpDir = null;
  let imagesCacheDir = null;
  let imagesEncoder = null;
  if (!dry && resolveImageConfig(publishConfig.images).optimize) {
    const cacheDir = imagesCacheDir = imageCacheDir(configDir, {
      outputDirs: [outputDir, ...(playerOutputDir ? [playerOutputDir] : [])],
      vaultPath: config.vaultPath,
    });
    if (cacheDir) ignoreCacheInGit(configDir);
    else imagesTmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gm-publish-img-'));
    imagesEncoder = detectEncoder();
    const stats = optimizeImages(imageMap, publishConfig.images, imagesTmpDir, { cacheDir, encoder: imagesEncoder });
    if (stats.reason) {
      console.warn(`  WARNING: image optimization requested but skipped — ${stats.reason}`);
    } else {
      const mb = bytes => (bytes / 1024 / 1024).toFixed(1);
      const saved = stats.bytesBefore > 0
        ? Math.round((1 - stats.bytesAfter / stats.bytesBefore) * 100)
        : 0;
      console.log(
        `Optimized ${stats.converted} image(s) via ${stats.encoder}: ` +
        `${mb(stats.bytesBefore)} MB → ${mb(stats.bytesAfter)} MB (${saved}% smaller)` +
        `${stats.skipped ? `, ${stats.skipped} left as-is` : ''}` +
        `${stats.failed ? `, ${stats.failed} failed` : ''}` +
        `${cacheDir ? `; ${stats.encoded} encoded now, the rest from the image cache` : ''}`
      );
    }
  }

  // The pictures a container's state file names ship beside it: the items its listing shows name them in their
  // published fields, so this waits for the published view. Planned before the paths are checked below.
  if (propPlan) {
    const site = gm ? 'gm' : 'player';
    const shownPages = new Set([...pages, ...listedOnlyPages]);
    const listed = containerItems({ props: propPlan.props, isShown: (pg) => shownPages.has(pg), excludeFields, fieldOverrides, site });
    for (const r of planStatePictures(propPlan, stateFieldsOfListed(listed, { props: propPlan.props, site }))) console.warn(`  WARNING: ${r.rel}: ${r.detail} — ${r.fix}`);
  }

  // The maps each place shows on this site (maps.js): the GM site adds the GM halves, the player site never has one in
  // an entry. Keyed by the place note's vault path (NFC). Faults carry GM text, so they are build warnings only.
  const mapsByPlace = new Map();
  let homeMapRels = [];
  let gazetteerPlan = null;
  // Each place page's (and the Overview page's) child places, by output path, and the one parent rule: set below.
  const placeChildren = new Map();
  let placeParentOf = () => null;
  {
    const mapNotes = (allNotes || []).map((n) => ({ rel: canonicalNfc(n.vaultPath + '.md'), frontmatter: n.frontmatter || {}, markdown: n.body || '', title: n.title }));
    // A page a map note names by a vault path (its portrait or embed written with a folder) joins the table under its file name.
    mapPages = withPathNamedPages(mapPages, scanConfig.vaultPath, mapNotes);
    const byRel = new Map(mapNotes.map((n) => [n.rel, n]));
    const { resolve: resolvePath } = noteResolver(mapNotes.filter((n) => !isLeftOut(n.rel)).map((n) => ({ path: n.rel, stem: n.title, fm: n.frontmatter })));
    const shownRels = new Set(pages.map((p) => canonicalNfc(vaultRelPathOf(p))));
    // The Overview counts as published for listing its maps only: its own page and fields publish as they always did.
    const overviews = new Set(mapNotes.filter((n) => String(n.frontmatter.type || '').trim().toLowerCase() === 'campaign_overview').map((n) => n.rel));
    const found = mapsOf(mapNotes, { resolve: (t) => byRel.get(resolvePath(t)) || null, publishes: (n) => shownRels.has(n.rel) || overviews.has(n.rel), keeper: gm,
      rules: { excludeSections, excludeCallouts, excludeFields, fieldOverrides } });
    // An interactive map's page is one of this site's files only when a card shows it (place-zones.js shownFiles); mapsOf
    // holds no GM half's page on a player site (a GM half is in no entry there), so the Keeper's page is never copied. A
    // sheets-only build writes no Maps zone, so it copies none.
    for (const entries of found.byPlace.values()) {
      for (const e of entries) {
        e.files = {};
        const { main, layer } = shownFiles(e);
        for (const name of [main, layer]) {
          if (name && MAP_PAGE.test(name) && mapPages[name]) { e.files[name] = mapPages[name]; if (!onlySheets) usedMapPages.add(name); }
        }
      }
    }
    for (const [rel, entries] of found.byPlace) mapsByPlace.set(rel, entries);
    homeMapRels = [...overviews].filter((rel) => !shownRels.has(rel));
    // Faults do not depend on the site: a caller building both sites in one run passes the same `options.said` object
    // to each build, and whichever builds first says them; with none, every build says them.
    if (!(options.said && options.said.mapFaults)) {
      for (const f of found.faults) console.warn(`  WARNING: ${f.note.rel}: ${MAP_FAULT_WORDS[f.code] || f.code}${f.detail ? ` (${f.detail})` : ''}`);
      if (options.said) options.said.mapFaults = true;
    }
    const pageOfRel = new Map(pages.map((p) => [canonicalNfc(vaultRelPathOf(p)), p]));
    const overview = mapNotes.find((n) => overviews.has(n.rel)) || null;
    // A published page's fields as published; a note the site does not publish (only ever walked through) is read from
    // the scanned corpus, whole, whatever kept it off (a folder rule, the publish list, a draft). The all-notes scan
    // reads only some notes' fields, so it is the last resort.
    const corpusByRel = new Map(corpus.map((p) => [canonicalNfc(vaultRelPathOf(p)), p]));
    // A note neither scanned nor read in full (a hidden folder's) has its fields read from its file, for its parent only.
    const sourceOf = new Map(allNotes.map((n) => [canonicalNfc(n.vaultPath + '.md'), n.sourcePath]));
    const fromDisk = new Map();
    const readFields = (n) => {
      if (!fromDisk.has(n.rel)) {
        let fm = {};
        try { fm = parseNote(fs.readFileSync(sourceOf.get(n.rel), 'utf8')).data || {}; } catch (e) { /* unreadable: no parent known, so it hangs from the campaign */ }
        fromDisk.set(n.rel, fm);
      }
      return fromDisk.get(n.rel);
    };
    const fieldsOf = (n) => {
      const held = pageOfRel.get(n.rel) || corpusByRel.get(n.rel);
      if (held) return held.frontmatter || {};
      return n.frontmatter && n.frontmatter.type ? n.frontmatter : readFields(n);
    };
    // A place's parent: the note its `parent_location` names, by the run sheet's link table (file name, path, aliases).
    // The one parent rule: the Gazetteer, the Locations index, "Places Within" and the Overview's page all read it.
    const parentNote = parentByField({ fieldsOf, resolve: (t) => byRel.get(resolvePath(t)) || null });
    // The Gazetteer: the place tree from the campaign down (place-tree.js), each node's maps, pruned to places that
    // list a map or have one below. A place hangs from its nearest published ancestor, so an unpublished place's name
    // is on no node. The campaign links to the landing page, or on the GM site to its Overview's own page.
    if (found.byPlace.size) {
      const places = mapNotes.filter((n) => shownRels.has(n.rel) && (fieldsOf(n).type === 'location' || found.byPlace.has(n.rel)));
      const tree = placeTree(places, { overview, parentOf: parentNote, publishes: (n) => shownRels.has(n.rel) });
      const grow = (n) => {
        const page = pageOfRel.get(n.note.rel);
        const children = n.children.map(grow).filter(Boolean)
          .sort((a, b) => a.title.localeCompare(b.title));
        const entries = found.byPlace.get(n.note.rel) || [];
        return page && (entries.length || children.length) ? { title: page.displayTitle, outputPath: page.outputPath, entries, children } : null;
      };
      const top = tree.children.map(grow).filter(Boolean).sort((a, b) => a.title.localeCompare(b.title));
      const rootEntries = [...overviews].flatMap((rel) => found.byPlace.get(rel) || []);
      if (top.length || rootEntries.length) {
        const overviewPage = overview ? pageOfRel.get(overview.rel) : null;
        gazetteerPlan = {
          name: publishConfig.gazetteer.name,
          root: { title: (gm && String((overview && overview.frontmatter.campaign) || '').trim()) || config.siteTitle || 'Campaign', outputPath: overviewPage ? overviewPage.outputPath : 'index.html', entries: rootEntries, children: top },
        };
      }
    }
    // The place tree over this site's place pages (place-tree.js): each place hangs from its nearest ancestor with a page,
    // walking through a note the site does not publish (never shown). A parent is given as its page when the site has
    // one, else as its note. "Places Within" on a place's page and on the Overview's page lists a node's children; the
    // Locations index is built on the same parent rule.
    const asNote = (x) => (!x ? null : byRel.get(x.rel) === x ? x : byRel.get(canonicalNfc(vaultRelPathOf(x))) || null);
    placeParentOf = (x) => {
      const n = asNote(x);
      const up = n && parentNote(n);
      return up ? pageOfRel.get(up.rel) || up : null;
    };
    const overviewPlace = overview ? pageOfRel.get(overview.rel) || overview : null;
    const placeTreeRoot = placeTree(pages.filter((p) => p.frontmatter.type === 'location'), { overview: overviewPlace, parentOf: placeParentOf });
    const childrenOf = (node) => node.children.map((c) => c.note).sort((a, b) => a.displayTitle.localeCompare(b.displayTitle));
    const walk = (node) => { if (node.note && node.note.outputPath) placeChildren.set(node.note.outputPath, childrenOf(node)); node.children.forEach(walk); };
    walk(placeTreeRoot);
  }
  // The Gazetteer lives at maps/index.html. It is written only when it lists a map; then anything else that would
  // put a file at that address (a page of the vault, an own_pages entry, a kept folder, a prop, the props page) would be
  // overwritten or overwrite it, so the build stops, before anything is cleaned or written.
  if (gazetteerPlan) {
    // One file in any letter case or normal form (props/address.js addressKey), as the site's disk may read it.
    const { addressKey } = require('./props/address');
    const isGaz = (a) => typeof a === 'string' && addressKey(a) === addressKey(GAZETTEER_ADDRESS);
    const owner = pages.find((p) => isGaz(p.outputPath) && !isFolded(p));
    const prop = propPlan && propPlan.props.find((p) => p.ships && p.files.some((f) => isGaz(f.out)));
    const kept = keptDirs.find((d) => addressKey(d.replace(/\/+$/, '')) === addressKey(GAZETTEER_ADDRESS.split('/')[0]));
    const by = owner ? `${vaultRelPathOf(owner)} lands there`
      : (publishConfig.own_pages || []).some(isGaz) ? `${nm('player_site.own_pages')} lists it`
        : collection && isGaz(collection.address) ? `${nm('player_site.props.address')} puts the props page there`
          : prop ? `the prop ${prop.rel || 'note'} is shipped there`
            : kept ? `its folder is kept (${nm('player_site.keep')}), so what is in it is yours`
              : null;
    if (by) throw new Error(`${GAZETTEER_ADDRESS} is the Gazetteer's address (the page listing every map), but ${by}. Move that to another address. Nothing was written.`);
  }

  cleanOutput();
  // A prop file is never written through a link in the site folder (a kept folder can hold
  // one): such a file is not written, and its note does not link it. In memory (the doctor)
  // nothing was cleaned, so only a kept folder is looked in: all that a clean would leave.
  const propBlocked = new Set();
  const survivesClean = (out) => !dry || config.preserveDirs.some((kept) => kept.toLowerCase() === out.split('/')[0].toLowerCase());
  if (propPlan && (writes === 'all' || dry)) {
    for (const p of propPlan.props) {
      for (const f of p.ships && p.address ? p.files : []) {
        const why = survivesClean(f.out) && pathProblem(outputDir, f.out);
        if (!why) continue;
        propBlocked.add(f.out);
        const detail = why === 'link' ? `${f.out} was not written: a folder on its path in the site folder is a link` : `${f.out} was not written: something that is not a file is at that address in the site folder`;
        const row = { rel: p.rel, code: 'PROP_NOT_COPIED', severity: 'warning', detail, fix: why === 'link' ? 'replace the link with a real folder, or give the prop another prop_address' : 'give the prop another prop_address' };
        propPlan.problems.push(row);
        console.warn(`  WARNING: ${row.rel}: ${row.detail} — ${row.fix}`);
      }
      // A prop page that is not written takes the files it links with it.
      if (p.files.length && propBlocked.has(p.files[0].out)) for (const f of p.files) propBlocked.add(f.out);
    }
  }
  // The props page is never written through a link either: then the site has none, and nothing links it.
  // A full build looks after the clean; the doctor and a sheets-only build (which cleans nothing) look
  // only in a kept folder, all that a full build's clean would leave, so all three link it alike.
  const keptOnSite = (out) => !gm && config.preserveDirs.some((kept) => kept.toLowerCase() === out.split('/')[0].toLowerCase());
  if (collection && (writes === 'all' || keptOnSite(collection.address)) && pathProblem(outputDir, collection.address)) {
    console.warn(`  WARNING: ${nm('player_site.props.address')} "${collection.address}": its path in the site folder is not a plain folder, so the site has no props page`);
    collection = null;
  }
  // The GM site's folder is its own from here: the marker goes in first (finished: null) and is written again last.
  if (gm && writes === 'all') {
    fs.mkdirSync(outputDir, { recursive: true });
    writeMarker(outputDir, { version: TOOL_VERSION, now: null });
  }
  // Only a genre preset ships two palettes. A custom palette has one, and theme.css writes
  // it after the preset, so with one set a toggle would change nothing visible.
  const twoPalettes = Boolean(genrePreset) && !publishConfig.theme.palette;
  // One palette is one mode: the palette's own lightness (the built-in palette is light), else, for a genre the tool
  // does not know, style.css's plain dark base (#885).
  configureColorMode(twoPalettes
    ? headScript(publishConfig.theme.default_mode, storageKey(config.siteUrl || config.siteTitle || configDir))
    : '', publishConfig.theme.palette ? paletteScheme(publishConfig.theme.palette) : 'dark');
  if (!twoPalettes && publishConfig.theme.default_mode !== 'system') {
    console.warn(`${nm('player_site.theme.default_mode')} "${publishConfig.theme.default_mode}" has no effect: `
      + `it needs a genre preset (${nm('player_site.theme.genre')}) and no custom ${nm('player_site.theme.palette')}, the themes with two palettes`);
  }
  configureLinkPreviews(publishConfig.link_previews);
  configureConnections(publishConfig.connections);
  // The player site's alone: the GM site is the GM's own copy.
  // A sheets-only build writes pages beside the stylesheet the last full build left: one from before the credit's marks
  // would show them unstyled, so they wait for the next full build.
  configureCredit(!gm && publishConfig.credit === true && (writes !== 'sheets' || siteCssHasCredit()));
  copyCSS();
  copyFitdSheetCSS();
  writeFitdScripts();
  writeGmFiles();
  copyJS();
  copyGenreCSS();
  writeThemeCSS();
  copyThemeFonts();
  publishConfig._overridesCss = copyOverridesCSS();
  configureExtraStylesheets(copyExtraStylesheets());
  configureThemeHooks(publishConfig.theme_hooks === true);

  const campaignImageSource = publishConfig.theme.campaign_image;
  let campaignImageCopied = false;
  // Resolve campaign_image: copy from vault to output and rewrite to output-relative path
  if (writes === 'all' && publishConfig.theme.campaign_image) {
    const imgVal = publishConfig.theme.campaign_image;
    if (!isWebImageAddress(imgVal)) {
      const vaultRoot = path.resolve(config.vaultPath);
      const vaultImgPath = path.resolve(vaultRoot, imgVal);
      if (!vaultImgPath.startsWith(vaultRoot + path.sep)) {
        throw new Error(`Refusing to copy campaign_image outside vault: ${imgVal}`);
      }
      if (fs.existsSync(vaultImgPath)) {
        const { from, outRel } = encodedAsset(vaultImgPath, 'images/' + path.basename(imgVal));
        const dest = path.join(outputDir, outRel);
        ensureDir(dest);
        if (copyOut(from, dest)) {
          assetOutRel.set(vaultImgPath, outRel);
          publishConfig.theme.campaign_image = outRel;
          console.log(`  copied campaign image → ${outRel}`);
          campaignImageCopied = true;
        }
      }
    }
  }

  writeNoJekyll();

  // Write search index (only if search is enabled)
  if (writes !== 'all') {
    // nothing is written
  } else if (searchData) {
    const searchDest = path.join(outputDir, 'search-index.json');
    const searchJson = jsonText(searchData);
    const searchOk = writeOut(searchDest, searchJson);
    if (searchOk) console.log('  wrote search-index.json');
    // The text the player index is made from, kept beside the site for the leak gate (index-text.js). Not for a
    // preview's folder: the site's own index is the one deploy checks.
    if (searchOk && !gm && !options.outputDirOverride && imageCacheDir(configDir, { outputDirs: [outputDir], vaultPath: config.vaultPath })) {
      writeIndexText(indexTextPath(configDir), searchJson, searchData.records);
      ignoreCacheInGit(configDir);
    }

    // Copy lunr.js client library
    const lunrSrc = require.resolve('lunr');
    const lunrDest = path.join(outputDir, 'js', 'lunr.js');
    ensureDir(lunrDest);
    if (copyOut(lunrSrc, lunrDest)) console.log('  wrote js/lunr.js');
  } else {
    console.log('  search disabled — skipping search-index.json');
  }

  write404();

  // The GM's extra menu entries (player_site.menu_extra), each link read by resolveSiteLink. An entry that
  // names a note with no page is left out, with a warning, and prints nothing. The labels of the rest are
  // texts the note audit reads.
  const menuExtra = [];
  // The GM site leaves out an inherited entry that links to a player own page this site does not have (#1061): the
  // page is no more there than its after_build step, so the link would be dead. Entries set under gm_site are kept.
  // Compared in NFC, as a written link is (linkAddressOf): a name typed decomposed still matches.
  const ownKey = (a) => addressOf(canonicalNfc(a), true);
  const ownHere = new Set((publishConfig.own_pages || []).map(ownKey));
  const missingPlayerOwn = (link) => {
    if (!gm || (publishConfig.origins || {})['gm_site.menu_extra'] === 'file') return false;
    const bare = linkAddressOf(link);
    return bare !== null && (playerConfig.own_pages || []).some((a) => ownKey(a) === ownKey(bare) && !ownHere.has(ownKey(a)));
  };
  for (const item of publishConfig.menu_extra || []) {
    if (missingPlayerOwn(item.link)) continue;
    const read = resolveSiteLink(item.link, { linkMap, pages, ...siteLinks });
    if (read.kind === 'none') {
      console.warn(`  WARNING: ${nm('player_site.menu_extra')} entry "${item.label}" links to "${item.link}", which is a note the site makes no page of, or an address the site cannot link to — it is left out of the menu`);
      continue;
    }
    menuExtra.push({ label: item.label, href: read.href, external: read.kind === 'outside', group: item.group || null });
  }
  // The menu links the Gazetteer only when it lists a map (gazetteerPlan).
  const navOptions = { hasStory, timelineHref, merged: chaptersMerged ? ['chapters'] : [], extra: menuExtra, collection: collection ? { href: collection.address, label: collection.title } : null,
    houseRules: houseRulesMd ? { href: 'house-rules.html', label: 'House Rules' } : null,
    gazetteer: gazetteerPlan ? { href: GAZETTEER_ADDRESS, label: gazetteerPlan.name } : null };
  const navFor = generateNav(pages, navOptions);
  // The props page's link from a page at `out`, for its bar: relative, encoded; null when the site has none.
  const collectionHrefFrom = (out) => (collection ? encodeHref(relativeHref(out, collection.address)) : null);

  // Render each page
  const usedImages = new Set();
  // The attachments a note banner's `link` names: copied as they are, at their own address, not encoded (#362).
  const bannerLinks = new Set();
  // The CoC sheet masthead renders a campaign-level crest (publishConfig.sheet_crest);
  // register it so the image-manifest pruning below doesn't drop it from the output.
  if (publishConfig.sheet_crest) {
    // Canonical NFC (#139): usedImages is matched against imageMap's own (NFC) keys by the
    // player-mode prune below, so a crest named in the other normal form must register the
    // key the map actually holds — otherwise the crest resolves on the page and is then
    // never copied.
    const crestBase = canonicalNfc(String(publishConfig.sheet_crest).split('/').pop());
    if (crestBase && imageMap[crestBase]) usedImages.add(crestBase);
  }
  const sheetsWritten = [];   // a fast build's PC pages: { rel, isNew }
  let errorCount = 0;
  const renderErrors = [];   // what failed to render, for a caller that gets no console (the in-memory build)
  let auditGaps = 0;         // pages the note-faults audit could not render a second time
  const partyEntries = [];
  // PCs whose system has a sheet renderer that produced no sheet (#273).
  const sheetlessPcs = [];
  const retiredFieldPcs = [];
  // Rows of PC sheets the to-hit calculator cannot fully read: { rel, rows }, for the audit.
  const tohitRows = [];
  // Notes with a table wider than its header: { rel, rows } (TABLE_OVERWIDE), for the audit.
  const tableRows = [];
  const SHEETLESS_NAMED = 8;   // names printed before "and N more"
  const partyCampaignId = require('./scanner').slugify(config.siteTitle || 'campaign');
  // The Party Status board on the party page (the PCs' index), made once every PC page has been rendered.
  const party = { board: null, partyManifest: null, live: false };
  const dressedSkins = new Set();
  let anyDressed = false;
  // One page as the site prints it: { html }. `fx` is where the render's side
  // effects go (images used, warnings, party-board entries, the sheet tallies, a dressed
  // sheet): the build's own (`liveFx`), or throwaway ones when the audit renders a page again.
  // The body of a PC note whose headings a link label changes: none on the player site; on the GM site the whole note
  // after the strips, in one mark (processContent marks the page's own copy the same way).
  const unstableBodyWarned = new Set();
  function unstableBody(page) {
    const warn = (message) => {
      if (unstableBodyWarned.has(page)) return;
      unstableBodyWarned.add(page);
      console.warn(`  WARNING: ${page.outputPath}: ${message}`);
    };
    return gm ? unstableBodyMarked(strippedLines(String(page.markdown || ''), excludeCallouts, mark).lines.join('\n'), mark, { warn }) : '';
  }

  // The picture at the top of a note's page (#362): the note's own `banner:`, or the site's default
  // (player_site.theme.page_banner). A section's banner stays on its list. The note's picture is an attachment,
  // found by name as a portrait or an embed is, and goes out with the page's other pictures, so a page that does
  // not publish takes none with it. The default is the site's own, found and copied once, as a section banner is.
  let defaultPageBanner;
  function sitePageBanner() {
    if (defaultPageBanner !== undefined) return defaultPageBanner;
    const entry = normalizeEntry(publishConfig.page_banner);
    if (publishConfig.page_banner != null && publishConfig.page_banner !== '' && !entry) {
      console.warn(`  WARNING: ${nm('player_site.theme.page_banner')} names no picture — no page banner is shown`);
    }
    defaultPageBanner = entry ? placeBanner(entry, 'page', {
      label: nm('player_site.theme.page_banner'), linkLabel: `the link of ${nm('player_site.theme.page_banner')}`, copy: writes !== 'none',
    }) : null;
    return defaultPageBanner;
  }
  // The attachment a banner names: { key, name, entry }, or { why } when it names none. A bare name is looked up as a
  // portrait's is; a name with a folder must lead to that attachment, from the vault or from the attachments folder,
  // so a same-named picture elsewhere is never shown in its place. A web address is never looked up.
  const attachmentOf = (raw) => bannerAttachment(raw, imageMap, attachmentsFolder, scannedRel);
  // `at` is the page the banner is printed on: the note's own, or a Story page that shows the note (#837).
  function pageBannerHtml(page, fx, at = page.outputPath) {
    const raw = page.frontmatter.banner;
    const fromDir = at.substring(0, at.lastIndexOf('/'));
    const site = () => { const placed = sitePageBanner(); return placed ? bannerAt(placed, fromDir, { page: true }) : ''; };
    if (raw === undefined || raw === null || raw === '') return site();
    if (raw === false) return '';
    const entry = normalizeEntry(oneBanner(raw));
    const found = entry && attachmentOf(entry.image);
    if (!found || found.why) {
      const why = found && found.why ? found.why : 'is not a picture in the attachments folder';
      fx.warn(page.outputPath, [`banner "${entry ? entry.image : JSON.stringify(raw)}" ${why} — the page shows ${sitePageBanner() ? 'the site\'s page banner' : 'no banner'}`]);
      return site();
    }
    const { key, name } = found;
    if (isSvg(name) && !entry.link) return renderBanner({ svg: fs.readFileSync(found.entry.sourcePath, 'utf8') }, { page: true });
    let linkHref = null;
    if (entry.link) {
      const linkFound = attachmentOf(entry.link);
      if (linkFound && !linkFound.why) {
        // As it is, as a section banner's link file is: the larger picture is not shrunk.
        fx.bannerLinks.add(linkFound.key);
        linkHref = relativePath(fromDir, 'images/' + scannedRel.get(linkFound.key));
      } else {
        fx.warn(page.outputPath, [`banner link "${entry.link}" is not a picture in the attachments folder — the banner is not a link`]);
      }
    }
    fx.usedImages.add(key);
    return renderBanner({ imageHref: relativePath(fromDir, 'images/' + found.entry.relPath), linkHref, alt: entry.alt || defaultAlt(name) }, { page: true });
  }

  // A Story page shows its session's (or chapter's) banner, or its Wrap-Up's when the note sets none (#837). With
  // neither, the site's page banner, as on any page. A note with a page of its own says its banner's faults there; a
  // note folded into the Story page has none, so `warn` (given on the live pass only, so once) says them here.
  const hasBanner = (p) => !!p && p.frontmatter.banner !== undefined && p.frontmatter.banner !== null && p.frontmatter.banner !== '';
  function storyBannerHtml(unit, fx, warn = null) {
    const from = hasBanner(unit.sourcePage) || !hasBanner(unit.wrapUpPage) ? unit.sourcePage : unit.wrapUpPage;
    const says = warn && isFolded(from) ? warn : () => {};
    return from ? pageBannerHtml(from, { ...fx, warn: says }, unit.outputPath) : '';
  }

  // The maps of an Overview with no page on this site, for the home page
  const homeMaps = () => ({ entries: homeMapRels.flatMap((rel) => mapsByPlace.get(rel) || []), useImage: (name) => usedImages.add(name) });
  const mapsFor = (page) => mapsByPlace.get(canonicalNfc(vaultRelPathOf(page))) || [];

  // A PC note's sections as its page reads them: the note made player-safe (or marked, on the GM site), its pictures
  // and links resolved. `usedImages` collects the pictures it shows.
  function pcSectionsOf(page, usedImages) {
    let filtered = page.headingsUnstable ? unstableBody(page) : playerSafeMarkdown(page.markdown, { excludeCallouts, excludeSections, pcKeepSections, storyMoments, frontmatter: page.sourceFrontmatter || page.frontmatter, ...markOpt }).text;
    // Images before wikilinks: resolveWikiLinks' `[[…]]` pattern also matches the inner
    // brackets of an `![[image.png]]` embed and would flatten it to literal text.
    filtered = resolveImageEmbeds(filtered, imageMap, page.outputPath, usedImages, {
      portraitBasename: portraitBasename(page.frontmatter),
    });
    filtered = resolveWikiLinks(filtered, linkMap, page.outputPath);
    let sections = extractSections(filtered, gm ? { preamble: true } : undefined);
    if (gm && page.headingsUnstable) sections = unstableSectionsMarked(sections, mark);
    return sections;
  }
  // What the build tells a PC's sheet renderer about the page.
  function sheetMeta(page) {
    return {
      system: publishConfig.system,
      // The page's title (a Blades crew sheet shows it as the crew's name).
      title: page.displayTitle || page.title,
      campaignId: require('./scanner').slugify(config.siteTitle || 'campaign'),
      pcSlug: pcLiveKey(page.sourceFrontmatter || page.frontmatter, page.title),
      live: publishConfig.live.stats === true,
      // This build's time: a Blades crew page's seed carries it, so a page from an older build never reseeds.
      gen: buildGen,
    };
  }
  // A Blades campaign's crews, as its scoundrels' pages know them (fitd/crew.js crewInfoOf): each crew page's record
  // key and note hash, read the way the crew page reads its note, so the two agree. Read once, on first need.
  // The party board's crews (fitd/crew.js crewBoardOf, with each crew page's outputPath), read with the same pass.
  let fitdCrewList = null, fitdBoardCrewList = null;
  function fitdCrewLists() {
    if (fitdCrewList) return;
    const { crewInfoOf, crewBoardOf } = require('./templates/fitd/crew');
    fitdCrewList = []; fitdBoardCrewList = [];
    for (const p of pages.filter((q) => q.frontmatter.type === 'pc' && !isFolded(q) && isCrew(q.sourceFrontmatter || q.frontmatter))) {
      const sections = pcSectionsOf(p, new Set()), meta = sheetMeta(p);
      const info = crewInfoOf(p.frontmatter, sections, meta), board = crewBoardOf(p.frontmatter, sections, meta);
      if (info) fitdCrewList.push(info);
      if (board) fitdBoardCrewList.push({ ...board, outputPath: p.outputPath });
    }
  }
  function fitdCrews() { fitdCrewLists(); return fitdCrewList; }
  function fitdBoardCrews() { fitdCrewLists(); return fitdBoardCrewList; }

  function renderPage(page, fx) {
    const usedImages = fx.usedImages;
    const bannerHtml = pageBannerHtml(page, fx);
    if (page.frontmatter.portrait) {
      const basename = canonicalNfc(String(page.frontmatter.portrait).split('/').pop());
      if (basename && imageMap[basename]) usedImages.add(basename);
    }
    const processed = processContent(page, linkMap, excludeSections, imageMap, { usedImages, excludeCallouts, pcKeepSections, storyMoments, ...markOpt });
    processed.bannerHtml = bannerHtml;
    fx.warn(page.outputPath, processed.warnings);
    if (processed.overwide.length || processed.unfilled.length) fx.tableRows.push({ rel: vaultRelPathOf(page), rows: [...processed.overwide, ...processed.unfilled] });
    let html;

    switch (page.frontmatter.type) {
      case 'pc': {
        // Warnings are dropped here, not ignored: processContent above ran this same
        // strip chain over the same markdown and already reported them.
        const sections = pcSectionsOf(page, usedImages);

        let storyHtml;
        let storyLines;
        // The page links to the story's own page (storyHref below) and lists a line per session;
        // rendering it here registers the images it uses. Both renders read it, so the leak audit
        // sees the same page; the warnings are the live render's alone.
        const storyPath = page.storyMarkdown ? `story/characters/${require('./scanner').slugify(page.title)}.html` : null;
        if (page.storyMarkdown) {
          const storyPage = {
            markdown: page.storyMarkdown,
            frontmatter: {},
            outputPath: page.outputPath,
          };
          const storyProcessed = processContent(storyPage, linkMap, excludeSections, imageMap, { usedImages: fx.usedImages, excludeCallouts, ...markOpt });
          if (fx === liveFx) fx.warn(page.outputPath, storyProcessed.warnings);
          if (fx === liveFx && audit && storyProcessed.unfilled.length) fx.tableRows.push({ rel: audit.storyRelOf(page), rows: storyProcessed.unfilled });
          storyHtml = storyProcessed.html && storyProcessed.html.trim() ? storyProcessed.html : undefined;
          storyLines = sessionLines(storyHtml).map((l) => ({ ...l, href: storyPath + l.href }));
        }
        const ownParts = backgroundParts(sections);
        backstoryOf.set(page, ownParts && ownParts.backstoryHtml ? ownParts.backstoryHtml : '');

        const system = publishConfig.system;
        // With sheets off the renderer is never called: no sheet, tab, panel, island or party entry exists to leak.
        const systemRenderer = sheetsOff ? null : getRenderer(system);
        const meta = {
          ...sheetMeta(page),
          buildVersion: require('crypto').createHash('sha1')
            .update(JSON.stringify({ f: page.frontmatter, s: sections })).digest('hex').slice(0, 12),
          // A Blades scoundrel's sheet reads its crew's record for what the crew changes on it.
          ...(systemRenderer && systemId(system) === 'fitd' ? { fitdCrews: fitdCrews(), fitdBoardCrews: fitdBoardCrews() } : {}),
          tohit: publishConfig.tohit_calculator === 'on',
          // The tool's own rules lists on the sheet: each on unless the vault turned it off.
          gurpsReference: !publishConfig.rules_lists || publishConfig.rules_lists.gurpsReference !== false,
          cocSkillList: !publishConfig.rules_lists || publishConfig.rules_lists.cocSkillList !== false,
        };
        const rendered = systemRenderer ? systemRenderer(page.frontmatter, sections, meta) : null;
        // A renderer returns an object (CoC, GURPS, D&D), or (PF2e, FitD) the sheet as a string.
        // A string sheet that is only passed-through text placed no stats.
        const systemOut = (rendered && typeof rendered === 'object')
          ? rendered
          : { sheetHtml: rendered || null, sheetless: !!rendered && !hasSheetStructure(rendered) };
        // A renderer that returns the sheet as a string (Blades) cannot carry the party board's data: the registry has it.
        const boardData = !systemOut.liveData && !systemOut.boardOnly && systemOut.sheetHtml ? getBoardData(system) : null;
        if (boardData) systemOut.boardOnly = boardData(page.frontmatter, sections, meta) || undefined;
        // A PC page with no sheet says nothing on its Character Sheet tab, and
        // nothing else would tell the GM. A renderer reports it by returning no
        // sheetHtml, or `sheetless` when (CoC) its frame renders regardless.
        // `sheet_source` on the PC records that the sheet is kept elsewhere, which
        // is the answer, not a gap. Read from the source frontmatter:
        // `exclude_fields` may hide it from the page. A stub publishes named
        // sections only, so it is not expected to carry a sheet.
        const sourceFm = page.sourceFrontmatter || page.frontmatter;
        const sheetSource = sheetSourceOf(sourceFm);
        // The identity strip reads the note with GM content stripped but before the keep-list,
        // for this and nothing else. A note whose headings shift has no readable body.
        let identity = [];
        if (sheetsOff) {
          const identityText = page.headingsUnstable ? (gm ? resolveWikiLinks(unstableBody(page), linkMap, page.outputPath) : '') : resolveWikiLinks(
            playerSafeMarkdown(page.markdown, { excludeCallouts, excludeSections, frontmatter: sourceFm, ...markOpt }).text,
            linkMap, page.outputPath);
          identity = pcIdentity(system, page.frontmatter, extractSections(identityText));
        }
        const sheetless = !!systemRenderer && (!systemOut.sheetHtml || systemOut.sheetless === true);
        const sheetExpected = !sheetSource && publishMode(sourceFm) !== 'stub';
        if (sheetless && sheetExpected) fx.sheetlessPcs.push(page.displayTitle || page.title);
        // A frontmatter stat is not read; with sheets off no sheet is built, so nothing is lost.
        if (!sheetsOff) {
          const retired = retiredSheetFieldsFor(sourceFm, system);
          if (retired.length) fx.retiredFieldPcs.push({ rel: vaultRelPathOf(page), names: retired });
        }
        // A system renderer may report structural warnings (e.g. a CoC sheet whose body
        // diverges from the contract and parses near-empty, #107). Surface them like other
        // page warnings instead of shipping a silently-broken sheet — unless the sheet is
        // empty on purpose (kept elsewhere, or a stub).
        if (systemOut.warnings && systemOut.warnings.length && !(sheetless && !sheetExpected)) {
          fx.warn(page.outputPath, systemOut.warnings);
        }
        // A dead or retired PC's calculator is used by no one: its rows are not reported.
        if (systemOut.tohitRows && systemOut.tohitRows.length && !outOfPlay(page)) {
          fx.tohitRows.push({ rel: vaultRelPathOf(page), rows: systemOut.tohitRows });
        }
        // Out-of-play PCs (retired, dead, missing…) keep their sheet page but stay
        // off the party page's Party Status board (#265).
        // A Blades crew is no one at the table: its sheet page stays, but it is not on the board.
        if ((systemOut.liveData || systemOut.boardOnly) && !outOfPlay(page) && !isCrew(sourceFm)) {
          // Root-relative output path of the PC portrait, for the party-board
          // thumbnail. Resolved the same way portraitImg does (imageMap keyed
          // by bare basename → the scanner's relPath under images/).
          const pBase = portraitBasename(page.frontmatter);
          const pEntry = pBase && imageMap ? imageMap[pBase] : null;
          const portrait = pEntry ? 'images/' + pEntry.relPath : null;
          fx.partyEntries.push({ name: page.displayTitle || page.title, outputPath: page.outputPath, portrait, data: systemOut.liveData || systemOut.boardOnly });
        }
        // A Blades scoundrel's page drops age and nationality from its header only when it has its sheet: its link
        // preview follows the page (previews.js).
        page.hasSystemSheet = !!systemOut.sheetHtml;
        html = pcTemplate(page, processed, sections, navFor, config, imageMap, storyHtml, {
          publishConfig,
          pages,
          systemSheetHtml: systemOut.sheetHtml || null,
          systemCombatHtml: systemOut.combatHtml || null,
          systemEquipmentHtml: systemOut.equipmentHtml || null,
          systemSpellsHtml: systemOut.spellsHtml || null,
          systemVitalsHtml: systemOut.vitalsHtml || null,
          systemLiveData: systemOut.liveData || null,
          systemTohitData: systemOut.tohitData || null,
          systemStatusPanelHtml: systemOut.statusPanelHtml || null,
          systemRecordHtml: systemOut.recordHtml || null,
          systemStatusBarHtml: systemOut.statusBarHtml || null,
          identity,
          sheetsOff,
          // The PC's own events (#323), not the campaign's: the landing page has those.
          timelineStrip: renderTimelineStrip(eventsNaming(timelineData, page.outputPath, linkMap), { maxEvents: publishConfig.limits.timeline_events, from: page.outputPath }),
          onLook: fx.onLook,
          storyHref: storyPath,
          storyLines,
        });
        break;
      }
      case 'npc':
        if (fx === liveFx && isSessionStory(processed.html)) npcStories.push({ title: page.displayTitle, outputPath: page.outputPath });
        html = npcTemplate(page, processed, navFor, config, imageMap, {
          pages, linkMap, publishConfig,
        });
        break;
      case 'creature':
        html = creatureTemplate(page, processed, navFor, config, imageMap, { publishConfig, linkMap });
        break;
      case 'location':
        html = locationTemplate(page, processed, navFor, config, imageMap, {
          pages, linkMap, publishConfig, maps: mapsFor(page), useImage: (name) => usedImages.add(name), placesWithin: placeChildren.get(page.outputPath) || [],
        });
        break;
      case 'item':
        html = itemTemplate(page, processed, navFor, config, imageMap, linkMap, { publishConfig });
        break;
      case 'faction':
      case 'organization':
        html = factionTemplate(page, processed, navFor, config, imageMap, linkMap, pages, { publishConfig });
        break;
      case 'event':
        html = eventTemplate(page, processed, navFor, config, imageMap, linkMap, { publishConfig });
        break;
      case 'heritage':
        html = heritageTemplate(page, processed, navFor, config, imageMap, { publishConfig, linkMap });
        break;
      case 'world_domain':
        html = worldDomainTemplate(page, processed, navFor, config, imageMap, { publishConfig, linkMap });
        break;
      default: {
        if (page.frontmatter.type === 'session') {
          const wrapUp = hubWrapUps.get(page);
          if (wrapUp) {
            // The page shell stays the wiki page's; only the article body is generated.
            const chapter = chapterOfSession(page, pages);
            processed.html = sessionBodyHtml(page, { wrapUp, chapter, recapChars: publishConfig.limits.recap_chars });
          }
        }
        html = wikiTemplate(page, processed, navFor, config, imageMap, { publishConfig, linkMap, pages, propHref: propHrefFor(propPlan, page, propBlocked), maps: mapsFor(page), useImage: (name) => usedImages.add(name), placesWithin: placeChildren.get(page.outputPath) || [] });
        break;
      }
    }
    return { html };
  }

  // The party page's Party Status board, for the page at `outputPath`: { boardHtml, dataScript, clientScripts }, empty
  // when the site has no board.
  // The party page's Open Threads: the Overview's shared threads, newest first, each with the PCs in play it names
  // (`everyone` for the party's), and each PC in play's own Open threads from its published view. `dirPages` are the
  // party page's pages. Nothing on a site with no shared or own thread.
  function partyThreads(dirPages) {
    const inPlay = dirPages
      .filter((p) => String((p.frontmatter || {}).type).trim().toLowerCase() === 'pc'
        && !isCrew(p.sourceFrontmatter || p.frontmatter) && !outOfPlay(p))
      .sort((a, b) => String(a.displayTitle).localeCompare(String(b.displayTitle)));
    const names = (target, page) => {
      const found = resolveSiteLink(`[[${target}]]`, { linkMap, pages });
      return found.kind === 'page' && found.href === page.outputPath;
    };
    // A thread naming every PC in play, one by one, is everyone's too.
    const shared = newestFirst(partyShared).map((e) => {
      const pcs = e.party ? [] : inPlay.filter((p) => e.involves.some((t) => names(t, p)));
      const everyone = e.party || (inPlay.length > 1 && pcs.length === inPlay.length);
      return { markdown: e.text, since: e.since, everyone, pcs: everyone ? [] : pcs };
    });
    const own = inPlay.map((page) => ({ page, markdown: pcOwnThreads(page.publishedMarkdown) })).filter((o) => o.markdown);
    return shared.length || own.length ? { shared, own } : null;
  }

  function partyBoard(outputPath) {
    if (!party.board || !party.partyManifest) return {};
    const boardHtml = party.board.renderBoard(party.partyManifest, outputPath, { live: party.live });
    const onBoard = party.partyManifest.pcs.map((pc) => pc.outputPath);
    if (!party.live) return { boardHtml, onBoard, css: party.board.css };
    return { boardHtml, onBoard, dataScript: partyDataScript(party.partyManifest, party.board.scriptId), clientScripts: party.board.clientScripts, css: party.board.css };
  }

  const liveFx = {
    usedImages, bannerLinks, warn: logWarnings, partyEntries, sheetlessPcs, retiredFieldPcs, tohitRows, tableRows,
    onLook: (look, p) => {
      for (const n of look.notes) console.warn(`  WARNING: ${p.vaultPath ? p.vaultPath + '.md' : p.title}: ${n.key} ${JSON.stringify(clipValue(n.value))} ${n.problem}; ignored`);
      if (isDressed(look)) { anyDressed = true; dressedSkins.add(look.skin); }
    },
  };
  const scratchFx = () => ({ usedImages: new Set(), bannerLinks: new Set(), warn: () => {}, partyEntries: [], sheetlessPcs: [], retiredFieldPcs: [], tohitRows: [], tableRows: [], onLook: () => {} });

  // The note-faults audit reads each page as it is written (`seen`), and at the end renders
  // again the pages that link a note with no page (`namedOnPages`). The GM build has none: on the GM site every
  // marked name and section would read as a fault, and the player build reports the notes' faults.
  const audit = gm ? null : startNoteAudit({
    vaultPath: config.vaultPath, notes: allNotes, corpus, verdicts, report: scanReport, published: pages, linkMap,
    publishConfig, manifest, relOf: vaultRelPathOf, getsNoPage,
    // Whether a frontmatter value (`occupation`, `relationships[0].description`) is still in
    // the frontmatter the site reads. Asked of publishedFrontmatter itself, the one function
    // that removes fields (the exclude lists, the note's own list, gm_aliases, a gm_only
    // relationship), with the note as it was read and with the field put back in case its
    // whole value was a comment and the cut took it.
    printsField: (page, fieldPath) => {
      const top = String(fieldPath).split(/[.[]/)[0];
      const source = page.sourceFrontmatter || page.frontmatter || {};
      const overridesForFile = fieldOverrides[vaultRelPathOf(page)] || {};
      const own = (o) => Object.prototype.hasOwnProperty.call(o, top);
      if (own(source) && !own(page.frontmatter || {})) return false;
      if (!own(source) && !own(publishedFrontmatter({ ...source, [top]: 'x' }, excludeFields, overridesForFile))) return false;
      // One relationship of several: it is gone when it is marked gm_only.
      const row = /^relationships\[(\d+)\]/.exec(String(fieldPath));
      return !(row && Array.isArray(source.relationships) && isGmOnlyEdge(source.relationships[Number(row[1])]));
    },
  });
  const shown = { page: null, story: null };
  const markedOf = new Map();   // page -> its links to no-page notes, marked (null when it has none)
  const toRender = new Map();   // the pages that may print one of those names: rendered a second time
  function seen(rel, html, page, isStory) {
    if (gm) return;
    audit.read(rel, html);
    audit.readAddresses(rel, html);
    if (page === shownPage) shown[isStory ? 'story' : 'page'] = html;
    // A folded wrap-up's page is its Story page, read here: the audit's marked pass renders it again with the other
    // listings (eachListing), not as a page of its own.
    if (isFolded(page)) return;
    if (toRender.has(page)) return;
    if (!markedOf.has(page)) markedOf.set(page, audit.mark(page));
    const marked = markedOf.get(page);
    if (marked && audit.mayPrint(marked, html)) toRender.set(page, marked);
  }
  // What the site holds of the note `explain --shown` asked about: the text of its page as
  // built (and of a PC's story page), its link-preview card, and what the search index
  // holds of it. null when the build makes no page of it.
  function shownOf() {
    if (!shownPage || !pages.includes(shownPage)) return null;
    const text = (html) => (html === null ? null : pageText(mainOf(html), { spaced: true }));
    // The image files the page shows (a portrait, an embed): they are copied to the site with it.
    const images = [...new Set([shown.page, shown.story].filter(Boolean)
      .flatMap((html) => [...mainOf(html).matchAll(/<img\b[^>]*\ssrc="([^"]+)"/gi)].map((m) => m[1]))
      .filter((src) => !/^(?:[a-z][a-z0-9+.-]*:|\/\/)/i.test(src))
      .map((src) => { try { return decodeURIComponent(src); } catch (e) { return src; } })
      .map((src) => src.replace(/^(?:\.\.?\/)+/, '')))].sort();
    const fm = shownPage.frontmatter || {};
    let card = null;
    if (publishConfig.link_previews !== 'off') {
      const { cardFor } = require('./previews');
      const { usesCocFolio } = require('./templates/pc');
      card = cardFor(shownPage, { imageMap, excludeSections, hubWrapUps, cocFolio: usesCocFolio(publishConfig, sheetsOff), bladesSheet: !sheetsOff && systemId(publishConfig.system) === 'fitd', limits: publishConfig.limits, headerFacts: publishConfig.header_facts, linkMap });
    }
    const { subtitleOf } = require('./search-index');
    // The Connections the page prints, as its own island holds them: the same data, so a tie to a name with no
    // page counts too.
    const cx = publishConfig._connections && shown.page && shown.page.includes('class="cx"')
      ? require('./templates/connections').islandOf(publishConfig._connections.for(shownPage), shownPage.outputPath) : null;
    return {
      connections: cx && (cx.t.length > 0 || cx.m.length > 0) ? cx : null,
      // A story companion asked about by its own path shows the story page alone.
      page: vaultRelPathOf(shownPage) === shownRel ? text(shown.page) : null,
      story: text(shown.story),
      images,
      card,
      search: searchEnabled ? {
        title: shownPage.displayTitle || '', subtitle: subtitleOf(fm),
        aliases: Array.isArray(fm.aliases) ? fm.aliases : [],
        body: shownPage.publishedMarkdown || '',
      } : null,
    };
  }
  // The files the site would hold for the prop note asked about, as this build made them (`props pages --note`
  // prints them to count their pages): { files: [{ out, text | bytes | from }], warnings }, its own page first; or
  // { why } when there is no page to print. A styled page brings the base sheet, its style's files, the typefaces
  // the font cache holds and the pictures it shows. `warnings`: what the build said of this prop, its hand
  // registry and a typeface it did not have, so a count laid out in fallback type says so.
  function shownPropOf() {
    if (shownRel === null) return null;
    if (!shownPage) {
      const dir = path.posix.dirname(shownRel);
      const unmapped = dir !== '.' && require('./scanner').mapFolder(dir, config.folderMap || {}) === null;
      return { why: unmapped ? `the site does not read this note: its folder ${dir} is not in ${nameIn('player_site.folder_map')}` : 'the site does not read this note' };
    }
    const p = propPlan && propPlan.props.find((x) => x.page === shownPage);
    if (!p) return { why: 'not a prop note' };
    const { outputs } = propOutputs({ props: [p] }, { collectionAddress: collection && collection.address });
    if (!outputs.length || propBlocked.has(p.address)) {
      const said = propPlan.problems.find((r) => r.rel === p.rel);
      if (said) return { why: said.detail };
      if (!p.ships) return { why: 'its note never publishes in full (publish: false, or a stub), so its prop never ships' };
      return { why: p.made || p.source ? 'its page is not made' : 'it names no prop_style or prop_file, so it has no page to print' };
    }
    // An unstyled container's page is a listing in the site's own look, which only the built site has.
    if (p.made === 'container' && !p.style) return { why: "a container's page without a style uses the site's own look: count it once it is built" };
    const files = outputs.map((f) => ({ out: f.out, text: f.text, bytes: f.bytes }));
    const styled = Boolean(p.style && typeof p.made_html === 'string');
    const warnings = propPlan.problems.filter((r) => r.rel === p.rel || (styled && r.rel === HANDS_FILE)).map((r) => r.detail);
    const missing = styled ? styleFontFamilies(p.style, p.fields).filter((f) => !fontsLib.readFamilyCache(config.vaultPath, f)) : [];
    if (missing.length) warnings.push(`${missing.map((f) => `"${f}"`).join(', ')} ${missing.length === 1 ? 'is' : 'are'} not in the vault's font cache, so the page is laid out in fallback type`);
    if (styled) {
      files.push({ out: BASE_CSS, from: path.join(__dirname, '../css/props.css') });
      const st = propPlan.styles.find((x) => x.name === p.style.name);
      for (const f of st ? st.files : []) files.push({ out: f.out, from: f.source });
      if (styleFonts.css) {
        files.push({ out: FONTS_CSS, text: styleFonts.css });
        for (const f of styleFonts.files) files.push({ out: `fonts/${f.rel}`, from: f.from });
      }
      const dir = path.posix.dirname(p.address);
      const srcs = new Set([...p.made_html.matchAll(/<img\b[^>]*\ssrc="([^"]+)"/gi)]
        .map((m) => { try { return path.posix.join(dir, decodeURIComponent(m[1])); } catch (e) { return null; } }));
      for (const entry of Object.values(imageMap)) {
        if (srcs.has(`images/${entry.relPath}`)) files.push({ out: `images/${entry.relPath}`, from: entry.encodedPath || entry.sourcePath });
      }
    }
    return { files, warnings: [...new Set(warnings)] };
  }

  // A fast build deletes nothing. A PC page already in the folder that a full build would no longer write
  // (the note went unpublished, left the publish list, or was renamed) stops it before it writes anything.
  if (onlySheets) {
    const wanted = new Set(pages.map((p) => p.outputPath));
    const stale = [];
    for (const dir of scannedPcDirs) {
      const folder = path.join(outputDir, ...dir.split('/'));
      if (!fs.existsSync(folder)) continue;
      for (const f of fs.readdirSync(folder)) {
        const rel = dir === '.' ? f : `${dir}/${f}`;
        if (f.endsWith('.html') && f !== 'index.html' && !wanted.has(rel)) stale.push(rel);
      }
    }
    // The same for a PC's story page: one in the folder whose PC no longer gets a story page.
    const stories = new Set(pages.filter((p) => p.frontmatter.type === 'pc' && p.storyMarkdown && !getsNoPage(p))
      .map((p) => `story/characters/${slugify(p.title)}.html`));
    const storyDir = path.join(outputDir, 'story', 'characters');
    if (fs.existsSync(storyDir)) {
      for (const f of fs.readdirSync(storyDir)) {
        const rel = `story/characters/${f}`;
        if (f.endsWith('.html') && f !== 'index.html' && !stories.has(rel)) stale.push(rel);
      }
    }
    if (stale.length) throw new Error(`${stale.join(', ')} ${stale.length === 1 ? 'is' : 'are'} on the site but a full build would no longer write ${stale.length === 1 ? 'it' : 'them'}. Run a full build (gm-apprentice-publish build --site ${gm ? 'gm' : 'player'}); a sheets-only build deletes nothing. Nothing was written.`);
  }

  const { collectionBuilt, styleFonts } = makeProps({ propPlan, propBlocked, pages, listedOnlyPages, hubPairs: hubWrapUps, linkMap, imageMap, usedImages, config, options, publishConfig, collection,
    collectionHrefFrom, navFor, gm, mark, onPlayerSite, excludeFields, fieldOverrides, coverName: nm('player_site.props.cover') });

  // Published NPC pages whose body runs session by session (story-sessions.js), in page order.
  const npcStories = [];
  // Each PC page's own backstory (processed, GM-only text already stripped or marked), kept for its story page's prologue.
  const backstoryOf = new WeakMap();
  for (const page of pages) {
    try {
      // A wrap-up folded into its Story page is written as part of that page.
      if (getsNoPage(page) || isFolded(page)) continue;
      // A fast build renders the PC pages and no others.
      if (onlySheets && page.frontmatter.type !== 'pc') continue;
      const out = renderPage(page, liveFx);
      seen(vaultRelPathOf(page), out.html, page, false);
      if (TOHIT_SCRIPT_TAG.test(out.html)) tohitScriptLoaded = true;
      // A fast build writes no page of the people a PC page lists, so their pictures are copied for this one.
      if (onlySheets && publishConfig._connections) useConnectionImages(publishConfig._connections.for(page));
      if (writes === 'none') continue;
      const outPath = path.join(outputDir, page.outputPath);
      const isNew = onlySheets && !fs.existsSync(outPath);
      ensureDir(outPath);
      if (!writeHtml(outPath, out.html, page)) continue;
      if (onlySheets) sheetsWritten.push({ rel: page.outputPath, isNew });
      console.log(`  wrote ${page.outputPath}`);
    } catch (e) {
      errorCount++;
      renderErrors.push(`${page.outputPath}: ${e.message}`);
      console.error(`  ERROR rendering ${page.outputPath}: ${e.message}`);
    }
  }
  // A fast build writes it too: the sheets it writes carry data blocks this version of the script reads.
  if (tohitScriptLoaded && writes !== 'none') copyOneJS(TOHIT_SCRIPT);

  // The pictures a Connections model names (`images/<relPath>`) count as used, as a full build counts them
  // through the pages that own them.
  function useConnectionImages(model) {
    const byRel = new Map(Object.entries(imageMap).map(([basename, entry]) => [`images/${entry.relPath}`, basename]));
    const walk = (v) => {
      if (Array.isArray(v)) v.forEach(walk);
      else if (v && typeof v === 'object') {
        if (typeof v.image === 'string' && byRel.has(v.image)) usedImages.add(byRel.get(v.image));
        Object.values(v).forEach(walk);
      }
    };
    walk(model);
  }

  // A fast build also writes each PC's story page, as a full build does (not the story's contents page).
  const storiesWritten = [];
  if (onlySheets) {
    for (const pc of pages.filter((p) => p.frontmatter.type === 'pc' && p.storyMarkdown && !getsNoPage(p))) {
      try {
        const { story, html } = renderCharacterStory(pc, liveFx);
        const full = path.join(outputDir, story.outputPath);
        ensureDir(full);
        if (writeHtml(full, html, { gmHiddenBecause: pc.gmHiddenBecause })) {
          storiesWritten.push(story.outputPath);
          console.log(`  wrote ${story.outputPath}`);
        }
      } catch (e) {
        errorCount++;
        renderErrors.push(`${pc.title} story: ${e.message}`);
        console.error(`  ERROR rendering the story of ${pc.title}: ${e.message}`);
      }
    }
  }

  // Written only when a PC page was dressed; an untouched site gets no skins.css.
  if (anyDressed && writes === 'all') {
    const dest = path.join(outputDir, 'css/skins.css');
    ensureDir(dest);
    // The skins' typefaces come from the vault's font cache and are served from the site,
    // whatever theme.fonts.source says. The @font-face rules sit outside every @media
    // block; a miss warns once and the skins keep their fallback stacks.
    let warned = false;
    const faces = fontsLib.selfHostedFontFaces(config.vaultPath, fontFamiliesFor([...dressedSkins]), () => {
      if (warned) return;
      warned = true;
      console.warn(`  WARNING: the typefaces for the sheet skins are not in the vault's font cache and could not be downloaded; the skins use fallback type. ${fontsLib.missAdvice(options.offline === true)}`);
    }, { offline: options.offline === true });
    if (writeOut(dest, faces.css + scopeColorScheme(skinsCss([...dressedSkins])))) console.log('  wrote css/skins.css');
    copyFontFiles(faces.files);
  }

  if (!onlySheets) {
    // The party board always renders as a static initiative table from
    // published values. When the status-bar tier is on it also goes live
    // (JSON island + client poll of /api/loadout-list). When off, the same
    // table renders without the live layer.
    // The GM site has no party board: it is the live layer's, which the GM site never has.
    party.board = sheetsOff || gm || !partyEntries.length ? null : boardFor(publishConfig.system);
    party.live = publishConfig.live.stats;
    // Guarded like every other render path so a manifest-build failure
    // does not abort the banners/story/timeline/landing stages that follow.
    if (party.board) {
      try {
        party.partyManifest = party.board.buildManifest(partyCampaignId, partyEntries);
      } catch (e) {
        errorCount++;
        renderErrors.push(`the party board: ${e.message}`);
        console.error(`  ERROR building party manifest: ${e.message}`);
      }
    }
  }

  // Link-preview cards, written once every page is: `pages` is the published list (a
  // publish: false page and an excluded draft are absent), each page carries its filtered
  // frontmatter and publishedMarkdown, and a card is kept only if its page file exists.
  // cleanOutput() wipes a stale previews.json.
  // A fast build reads the PC pages' cards for the audit and writes none.
  if (publishConfig.link_previews !== 'off') {
    const { buildPreviews, onlyBuiltPages } = require('./previews');
    const { usesCocFolio } = require('./templates/pc');
    // A chapter note folded into its chapter page has no card: players never read the note.
    const cards = buildPreviews(pages.filter((p) => !isFoldedChapterNote(p)), { imageMap, excludeSections, hubWrapUps, cocFolio: usesCocFolio(publishConfig, sheetsOff), bladesSheet: !sheetsOff && systemId(publishConfig.system) === 'fitd', limits: publishConfig.limits, headerFacts: publishConfig.header_facts, linkMap });
    // A chapter wrap-up folded into its chapter page is that chapter's card: it says Chapter, not Session.
    for (const p of pages) if (isFolded(p) && p.foldedInto.kind === 'chapter' && cards[p.outputPath]) cards[p.outputPath].k = 'Chapter';
    // The cards are read for withheld names in their own right, whatever the pages print (and
    // also when nothing is written): every string of every card, under the note it is made from.
    const byHref = new Map(pages.map((p) => [p.outputPath, p]));
    const cardStrings = (v) => (typeof v === 'string' ? [v] : Array.isArray(v) ? v.flatMap(cardStrings) : []);
    if (!gm) for (const [key, card] of Object.entries(cards)) {
      const page = byHref.get(key);
      const text = Object.values(card).flatMap(cardStrings).join('\n');
      if (page && text && (!onlySheets || page.frontmatter.type === 'pc')) audit.read(vaultRelPathOf(page), `<main><p>${text.replace(/&/g, '&amp;').replace(/</g, '&lt;')}</p></main>`, null, 'the link previews', 'withheld');
    }
    if (writes === 'all') {
      // A folded wrap-up's card is its Story page's, which the story pages below write.
      const storyBound = new Set(pages.filter(isFolded).map((p) => p.outputPath));
      const built = onlyBuiltPages(cards, (key) => storyBound.has(key) || fs.existsSync(path.join(outputDir, ...key.split('/'))));
      if (writeOut(path.join(outputDir, 'previews.json'), jsonText(built))) console.log('  wrote previews.json');
    }
  }

  // Copy images — only the images referenced by published pages. This
  // always applies, publish list or not (#210): `pages` is already filtered to
  // what actually publishes (decidePage's verdicts, above), and `usedImages` is populated
  // from that filtered set regardless of whether a manifest exists, so gating this on
  // `manifest` just meant a manifest-less player build shipped every GM-only image.
  // A recap's picture counts as used: the story pages are rendered once here, for the set only.
  if (!onlySheets) {
    const spineForSet = buildStorySpine(pages, linkMap, storyPairs, { imageMap, usedImages, warn: true }, { marked: gm, marks: mark ? mark.marks : null, players: storyPlayers, figures: storyFigures });
    // A Story page's banner picture is copied too, a folded Wrap-Up's among them (it has no page of its own).
    for (const unit of spineForSet || []) storyBannerHtml(unit, { usedImages, bannerLinks });
  }
  // The House Rules page is rendered here, before the pictures are chosen, so a picture used only in a rule is copied.
  const houseRulesHtml = houseRulesMd
    ? processContent({ markdown: houseRulesMd, frontmatter: {}, outputPath: 'house-rules.html' }, linkMap, excludeSections, imageMap, { usedImages, excludeCallouts }).html
    : '';
  // The party page lists every shared thread, the ones on no PC page too: their pictures are copied with the rest.
  for (const e of partyShared) resolveImageEmbeds(e.text, imageMap, 'characters/pcs/index.html', usedImages, { warn: false });
  // The Gazetteer and the home page are written after the copy: their map pictures are registered here, as each card
  // shows them (place-zones.js shownFiles), so a layer only they show is copied too.
  if (!onlySheets) {
    const listed = gazetteerPlan ? [...mapsByPlace.values()].flat() : homeMapRels.flatMap((rel) => mapsByPlace.get(rel) || []);
    for (const e of listed) {
      const { main, layer } = shownFiles(e);
      for (const name of [main, layer]) if (name && !MAP_PAGE.test(name) && imageMap[name]) usedImages.add(name);
    }
  }
  const filteredMap = {};
  for (const [basename, entry] of Object.entries(imageMap)) {
    if (usedImages.has(basename)) filteredMap[basename] = entry;
  }
  copyImages(filteredMap);
  if (writes !== 'none') {
    for (const name of usedMapPages) {
      const dest = path.join(outputDir, 'images', mapPages[name].relPath);
      ensureDir(dest);
      copyOut(mapPages[name].sourcePath, dest);
    }
  }
  if (writes !== 'none') {
    for (const key of bannerLinks) {
      const dest = path.join(outputDir, 'images', scannedRel.get(key));
      ensureDir(dest);
      copyOut(imageMap[key].sourcePath, dest);
    }
  }
  const suffix = campaignImageCopied ? ' (+ campaign image)' : '';
  if (!onlySheets) console.log(`${gm ? 'GM site' : 'Player site'}: copied ${Object.keys(filteredMap).length} referenced images${suffix}`);

  const PARTY_DIR = 'characters/pcs';
  // The party page and its Party Status board are built at characters/pcs and nowhere else (#744): a PC in play whose
  // folder player_site.folder_map sends to another address is on neither. Said once per folder, with the change that
  // brings it back; the Site Faults check offers it.
  if (!onlySheets) {
    const away = new Map();
    for (const p of pages) {
      if (!isPcPage(p) || outOfPlay(p) || isCrew(p.sourceFrontmatter || p.frontmatter)) continue;
      if (p.outputPath.startsWith(`${PARTY_DIR}/`)) continue;
      const folder = path.posix.dirname(vaultRelPathOf(p));
      if (!away.has(folder)) away.set(folder, []);
      away.get(folder).push(p);
    }
    for (const [folder, pcs] of away) {
      const names = pcs.map((p) => p.displayTitle).join(', ');
      const at = path.posix.dirname(pcs[0].outputPath);
      const detail = `${pcs.length} ${pcs.length === 1 ? 'character page publishes' : 'character pages publish'} at ${at === '.' ? 'the top of the site' : `${at}/`} (${names}), so ${pcs.length === 1 ? 'it is' : 'they are'} not on the party page, which is built (with its Party Status board) only at ${PARTY_DIR}/`;
      // A note at the vault's top level has no folder for the map to name: it moves into the PCs' folder instead.
      const entry = folder === '.' ? null : folderMapEntry(folder, config.folderMap || {});
      let fix;
      if (!entry) fix = `move ${pcs.length === 1 ? 'the note' : 'the notes'} into the folder player_site.folder_map publishes at ${PARTY_DIR}`;
      else if (entry[0] === folder) fix = `set "${folder}" in player_site.folder_map back to ${PARTY_DIR} (it says ${entry[1]})`;
      else fix = `add "${folder}": "${PARTY_DIR}" to player_site.folder_map (now "${entry[0]}" sends it to ${entry[1]}${folder.slice(entry[0].length)})`;
      const where = folder === '.' ? 'the vault\'s top level' : folder;
      console.warn(`  WARNING: ${where}: ${detail}: ${fix}`);
      if (audit) audit.calculator(folder === '.' ? vaultRelPathOf(pcs[0]) : folder, [{ code: 'PCS_ADDRESS', severity: 'warning', detail, fix }]);
    }
  }

  // Generate index pages for each output directory
  const dirs = {};
  for (const page of pages) {
    // A folded wrap-up has no page in a folder: its words are its Story page's.
    if (isFolded(page)) continue;
    const dir = page.outputDir;
    if (!dirs[dir]) dirs[dir] = [];
    dirs[dir].push(page);
  }

  // Section-index banners. Resolved and copied before the index loop so each index page can
  // be handed finished HTML with hrefs already relative to its own depth.
  function resolveVaultAsset(vaultRelPath, label) {
    const vaultRoot = path.resolve(config.vaultPath);
    const full = path.resolve(vaultRoot, vaultRelPath);
    if (full !== vaultRoot && !full.startsWith(vaultRoot + path.sep)) {
      console.warn(`  WARNING: ${label} "${vaultRelPath}" resolves outside the vault — skipping`);
      return null;
    }
    if (!fs.existsSync(full)) {
      console.warn(`  WARNING: ${label} "${vaultRelPath}" not found in the vault — skipping`);
      return null;
    }
    if (!fs.statSync(full).isFile()) {
      console.warn(`  WARNING: ${label} "${vaultRelPath}" is not a file — skipping`);
      return null;
    }
    return full;
  }

  // Namespaced by section, because the conventional banner filename is identical in every
  // section folder: Locations/_banner.png and Creatures/_banner.png would otherwise both
  // land on images/banners/_banner.png, and whichever copied last would show on both pages.
  // The dir may itself contain a slash ("characters/npcs"), so flatten it to one segment.
  // A banner's picture is encoded as the campaign image is; a file its link points at is copied as it is, and its
  // address is `claimed`, so the picture's encoded name never lands on it.
  function copyBannerAsset(sourceFull, dir, { picture = true, claimed = [] } = {}) {
    const asIs = `images/banners/${bannerSlug(dir)}/${path.basename(sourceFull)}`;
    const { from, outRel } = picture ? encodedAsset(sourceFull, asIs, claimed) : { from: sourceFull, outRel: asIs };
    const dest = path.join(outputDir, outRel);
    ensureDir(dest);
    if (copyOut(from, dest) && picture) assetOutRel.set(sourceFull, outRel);
    return outRel;
  }

  // A banner's files, found in the vault and copied to images/banners/<slug>/: { svg } for an SVG that is inlined,
  // { image, link, alt } with their addresses from the site root otherwise; null when its picture is not there
  // (reported). `copy` false finds the addresses without writing a file. Section lists and the page banner share it.
  // A banner's file: a path in the vault, or, for a bare name that is no file at the vault's top, the attachment of that
  // name (what a `[[Harbour.png]]` link means in Obsidian). null when there is none; `label` reports why, as a section
  // banner always has, and with no label nothing is said.
  function bannerFile(value, label) {
    const vaultRoot = path.resolve(config.vaultPath);
    if (!String(value).includes('/') && !fs.existsSync(path.resolve(vaultRoot, value))) {
      const attachment = imageMap[canonicalNfc(String(value))];
      if (attachment) return attachment.sourcePath;
    }
    if (label) return resolveVaultAsset(value, label);
    const full = path.resolve(vaultRoot, value);
    return full.startsWith(vaultRoot + path.sep) && fs.existsSync(full) && fs.statSync(full).isFile() ? full : null;
  }

  function placeBanner(entry, slug, { label, linkLabel, copy = true }) {
    const imageFull = bannerFile(entry.image, label);
    if (!imageFull) return null;

    // Inline SVG keeps its internal <a> links clickable; an <img> would not. A banner that
    // declares a link target is asking for the anchor instead, so it goes down the <img> path.
    if (isSvg(imageFull) && !entry.link) return { svg: fs.readFileSync(imageFull, 'utf8') };

    const place = (full, opts) => (copy ? copyBannerAsset(full, slug, opts) : `images/banners/${bannerSlug(slug)}/${path.basename(full)}`);
    let link = null;
    if (entry.link) {
      const linkFull = bannerFile(entry.link, linkLabel);
      if (linkFull) link = place(linkFull, { picture: false });
    }
    return { image: place(imageFull, { claimed: link ? [link] : [] }), link, alt: entry.alt || defaultAlt(imageFull) };
  }

  // A placed banner as the page at `fromDir` prints it.
  function bannerAt(placed, fromDir, opts) {
    if (placed.svg) return renderBanner({ svg: placed.svg }, opts);
    return renderBanner({
      imageHref: relativePath(fromDir, placed.image),
      linkHref: placed.link ? relativePath(fromDir, placed.link) : null,
      alt: placed.alt,
    }, opts);
  }

  function buildBanners(dirs) {
    const rendered = {};
    for (const dir of dirs) {
      const entry = resolveBanner(dir, {
        vaultPath: config.vaultPath,
        folderMap: config.folderMap,
        banners: publishConfig.banners,
      });
      if (!entry) continue;
      const placed = placeBanner(entry, dir, { label: `banner for "${dir}"`, linkLabel: `banner link for "${dir}"` });
      if (!placed) continue;
      rendered[dir] = bannerAt(placed, dir);
      console.log(`  ${placed.svg ? 'inlined' : 'wrote'} banner for ${dir}/index.html`);
    }
    return rendered;
  }

  publishConfig._banners = writes !== 'all' ? {} : buildBanners(Object.keys(DIR_LABELS));

  // The landing page's banner (player_site.landing.banner.*). Its picture is found and copied by the section
  // banners' helpers, to images/banners/landing/; its link is read by resolveSiteLink, as a menu entry's is.
  // `image` and `link` leave here as the hrefs the page prints (null when there is none to print). A banner with
  // a link and nothing else shows nothing.
  let landingBannerResolved = false;
  function resolveLandingBanner() {
    if (landingBannerResolved) return;
    landingBannerResolved = true;
    const banner = publishConfig.landing.banner;
    // A [[wikilink]] in the words prints as its name, as it does in page text (the note audit reads what prints).
    if (banner.title) banner.title = plainMetaValue(banner.title);
    if (banner.text) banner.text = plainMetaValue(banner.text);
    if (!banner.title && !banner.text && !banner.image) {
      if (banner.link) console.warn(`  WARNING: ${nm('player_site.landing.banner.link')} is set but the banner has no title, text or picture — no banner is shown`);
      banner.link = null;
      return;
    }
    if (banner.image && !isWebImageAddress(banner.image)) {
      const imageFull = resolveVaultAsset(banner.image, nm('player_site.landing.banner.image'));
      banner.image = imageFull ? (writes !== 'all' ? `images/banners/landing/${path.basename(imageFull)}` : copyBannerAsset(imageFull, 'landing')) : null;
    }
    if (banner.link) {
      const read = resolveSiteLink(banner.link, { linkMap, pages, ...siteLinks });
      if (read.kind === 'none') {
        console.warn(`  WARNING: ${nm('player_site.landing.banner.link')} is "${banner.link}", which is a note the site makes no page of, or an address the site cannot link to — the banner is not a link`);
        banner.link = null;
      } else {
        banner.link = { href: read.href, external: read.kind === 'outside' };
      }
    }
  }

  // The props page's cover picture and words, resolved once: a web address as written, a vault picture copied
  // as the landing banner's is (to images/banners/props/). Then the landing page's box of the newest props.
  let collectionResolved = false;
  function resolveCollection() {
    if (collectionResolved || !collectionBuilt) return;
    collectionResolved = true;
    const cover = collectionBuilt.cover;
    if (cover && !isWebImageAddress(cover)) {
      const imageFull = resolveVaultAsset(cover, nm('player_site.props.cover'));
      collectionBuilt.cover = imageFull ? (writes !== 'all' ? `images/banners/props/${path.basename(imageFull)}` : copyBannerAsset(imageFull, 'props')) : null;
      // Named after the vault's file, as a section banner is: a withheld name in it is in its address.
      if (imageFull && !gm) audit.readFileName(canonicalNfc(String(cover).replace(/\\/g, '/')), collectionBuilt.cover);
    }
    const latest = collection.latest > 0 ? latestProps(collectionBuilt, collection.latest) : [];
    publishConfig._propsLatest = latest.length
      ? { title: collectionBuilt.title, heading: collection.latestTitle, href: collectionBuilt.address, rows: latest, total: shownRows(collectionBuilt).length }
      : null;
  }

  const { timelineTemplate } = require('./templates/timeline-page');
  const { houseRulesTemplate } = require('./templates/house-rules-page');

  // Every page of the site that is not one note's own, in the order the build writes them:
  // the section indexes, the timeline, the story chapters, the story's contents page and the
  // landing page. Each prints words taken from many notes. `emit(out, html, said)` gets the
  // page's path on the site, its HTML and the line the build prints for it. `live` is the
  // build's own pass; the audit's pass (every note marked) asks for the pages again and
  // skips what holds no note's words (a redirect) and what is a note's own page (a PC's story). A Story page also hands
  // `emit` a 4th argument: the page it is written as (its address, and on the GM site the folded wrap-up's banner and
  // hidden-fields panel).
  // The wrap-ups folded into each Story page (story-fold.js), by its address.
  const foldedOnto = new Map();
  for (const page of pages) {
    if (isFolded(page)) foldedOnto.set(page.outputPath, (foldedOnto.get(page.outputPath) || []).concat(page));
  }
  // What the GM Story page shows after the cards: the wrap-up's parts that go there (its GM Notes), then links to the
  // session's Play Notes, its Export and its Table Log when they have a page.
  function gmAfter(unit) {
    const parts = (unit.after || []).map((a) => a.html).join('\n');
    const exportHref = unit.kind === 'session' ? exportHrefOf(unit) : null;
    const tableLogHref = unit.kind === 'session' ? docHrefOf(unit, 'table_log') : null;
    // A wrap-up whose source_document names the Export is not naming Play Notes: that page is linked as the Export.
    const notesHref = unit.kind === 'session' ? playNotesHrefOf(unit) : null;
    const href = notesHref && notesHref !== exportHref ? notesHref : null;
    if (href) unit.playNotesHref = href;
    unit.afterHtml = parts ? `<section class="story-gm-after">\n${parts}\n</section>` : '';
    const link = (to, label) => `<p class="story-playnotes"><a href="${encodeHref(relativeHref(unit.outputPath, to))}">${label}</a></p>`;
    unit.playNotesHtml = [href && link(href, 'Play Notes for this session →'),
      exportHref && link(exportHref, 'Export for this session →'),
      tableLogHref && link(tableLogHref, 'Table Log for this session →')].filter(Boolean).join('\n');
    // A chapter page links its chapter note's own page, the GM's workbench, where the GM site writes one.
    const note = unit.kind === 'chapter' ? unit.sourcePage : null;
    unit.gmNoteHtml = note && pages.includes(note) && !getsNoPage(note) && !isFolded(note)
      ? `<p class="story-chapter-gm-note"><a href="${encodeHref(relativeHref(unit.outputPath, note.outputPath))}">Chapter note (GM)</a></p>` : '';
  }
  // A session's Play Notes: the note its `documents.play_notes` names, else its wrap-up's `source_document`; the
  // address of its page, or null when it has none.
  function playNotesHrefOf(unit) {
    const fmOf = (p) => (p && (p.sourceFrontmatter || p.frontmatter)) || {};
    const docs = fmOf(unit.sourcePage).documents;
    const ref = [docs && docs.play_notes, fmOf(unit.wrapUpPage).source_document].find((r) => typeof r === 'string' && r.trim());
    if (!ref) return null;
    const found = resolveSiteLink(ref.trim(), { linkMap });
    return found.kind === 'page' ? found.href : null;
  }
  // The address of the page a session's `documents.<key>` names, or null when it names none or has no page.
  function docHrefOf(unit, key) {
    const fm = (unit.sourcePage && (unit.sourcePage.sourceFrontmatter || unit.sourcePage.frontmatter)) || {};
    const ref = fm.documents && fm.documents[key];
    if (typeof ref !== 'string' || !ref.trim()) return null;
    const found = resolveSiteLink(ref.trim(), { linkMap });
    return found.kind === 'page' ? found.href : null;
  }
  // A session's Export (#691): the note its `documents.export` names.
  function exportHrefOf(unit) { return docHrefOf(unit, 'export'); }
  // A page that sends the reader on to `toPath` at once (a meta refresh, its canonical address, and a plain link for a
  // reader that does not follow it): an old address kept working.
  function redirectPage(fromPath, toPath, label) {
    const rel = encodeHref(relativeHref(fromPath, toPath));
    return `<!DOCTYPE html><html><head><meta http-equiv="refresh" content="0;url=${rel}"><link rel="canonical" href="${rel}"></head><body><a href="${rel}">${escapeHtml(label)}</a></body></html>`;
  }
  function eachListing(emit, live) {
    for (const [dir, label] of Object.entries(DIR_LABELS)) {
      // Written whether or not other notes are left in the folder: an old bookmark of the index still leads somewhere.
      // A note the GM wrote as that index keeps its page.
      if (dir === 'chapters' && chaptersMerged) {
        if (live && !pages.some((p) => p.outputPath === `${dir}/index.html` && !isFolded(p))) emit(`${dir}/index.html`, redirectPage(`${dir}/index.html`, 'story.html', 'Story so far'), `  wrote ${dir}/index.html (redirect → story.html)`);
        continue;
      }
      // Redirect events/ at the timeline only when one exists; with no timeline the redirect
      // would dangle, so fall through and give events its own index.
      if (dir === 'events' && timelineHref) {
        if (live) emit(`${dir}/index.html`, redirectPage(`${dir}/index.html`, timelineHref, 'Timeline'), `  wrote ${dir}/index.html (redirect → ${timelineHref})`);
        continue;
      }
      let dirPages = [];
      for (const [pageDir, pageDirPages] of Object.entries(dirs)) {
        if (pageDir === dir || pageDir.startsWith(dir + '/')) {
          dirPages = dirPages.concat(pageDirPages);
        }
      }
      const isParty = dir === PARTY_DIR;
      // The party page was once a note's (the PC roster, `_Campaign/Player Characters.md`, retired in #729): the
      // address that note had sends a reader to the PCs' index, generated or the GM's own, unless a note has its own
      // page there now.
      const oldRosterRedirect = () => {
        if (isParty && live && !pages.some((p) => p.outputPath === OLD_ROSTER_ADDRESS)) {
          emit(OLD_ROSTER_ADDRESS, redirectPage(OLD_ROSTER_ADDRESS, `${dir}/index.html`, label), `  wrote ${OLD_ROSTER_ADDRESS} (redirect → ${dir}/index.html)`);
        }
      };
      const authoredIndex = dirPages.find(p => p.outputPath === dir + '/index.html');
      if (authoredIndex) {
        // A note the GM wrote as the PCs' index is the party page, as written: the Party Status board is the
        // generated page's (publish-site's cloudflare-pages.md says so).
        if (live) console.log(`  skipped ${dir}/index.html (authored index page${isParty && party.board ? '; the Party Status board is on the generated party page only' : ''})`);
        oldRosterRedirect();
        continue;
      }
      // A section with nothing in it has no index (a Sessions folder holding only folded wrap-ups). The menu and the
      // landing page's cards already leave it out, and a page that lists nothing is only a dead end.
      if (dirPages.length === 0) continue;
      emit(`${dir}/index.html`, indexTemplate(dir, label, dirPages, navFor, config, publishConfig, imageMap, {
        cocFolio: require('./templates/pc').usesCocFolio(publishConfig, sheetsOff),
        party: isParty ? partyBoard(`${dir}/index.html`) : undefined,
        threads: isParty ? partyThreads(dirPages) : null,
        placeParentOf,
      }), `  wrote ${dir}/index.html${isParty && party.board ? ' (party board)' : ''}`);
      oldRosterRedirect();
    }

    // Timeline page
    if (generatesTimeline) {
      // The events are read from the notes as they stand: marked, in the audit's pass.
      const data = live ? timelineData : buildTimelineData(pages);
      emit('timeline.html', timelineTemplate(renderTimelineHTML(data), navFor, config, publishConfig), '  wrote timeline.html');
      publishConfig._timelineStrip = renderTimelineStrip(data, { maxEvents: publishConfig.limits.timeline_events });
    }

    // The story: its chapters, each PC's own story, its contents page.
    // On the GM site each Story page reads its wrap-up's marked view: its GM-only parts in place, marked.
    const spine = buildStorySpine(pages, linkMap, storyPairs, { imageMap, usedImages }, { marked: gm, marks: mark ? mark.marks : null, players: storyPlayers, figures: storyFigures });
    // The fold was planned on the probe spine (probeSpine), which reads recaps as this one does. Should the two ever
    // disagree, a folded wrap-up would be on no page: said, never silent.
    if (live) {
      // What the Story cannot show is said: a planned chapter's played sessions, and sessions whose chapter is no
      // chapter page here.
      // Each is also a Site Faults finding on the player site (note-faults.js), with the fix campaign-qa offers.
      const chapterFault = (rel, code, detail, fix) => { if (audit) audit.calculator(rel, [{ code, severity: 'warning', detail, fix }]); };
      const plannedPlayed = (note, held) => {
        const detail = `this chapter is planned, so its played sessions have no Story page: ${held.map(vaultRelPathOf).join(', ')}`;
        console.warn(`  WARNING: ${vaultRelPathOf(note)}: ${detail}`);
        chapterFault(vaultRelPathOf(note), 'CHAPTER_PLANNED_PLAYED', detail, 'set status: to active if this chapter is being played, or complete if it is over; if those sessions belong to another chapter, change their chapter: field to name it');
      };
      // One row per planned chapter: its sessions can arrive by their chapter: field and by its folder (below).
      const plannedHeld = new Map();
      const holdFor = (note, held) => { if (!plannedHeld.has(note)) plannedHeld.set(note, []); plannedHeld.get(note).push(...held); };
      for (const { chapter, sessions: held } of spine.heldBackSessions) holdFor(chapter, held);
      for (const { ref, sessions: held } of spine.unpublishedChapters) {
        // A planned chapter is kept off the player site by its status, so it is named as the GM site names it.
        const note = unshownChapters.find((c) => chapterMatchesSession(c, held[0]));
        if (note && chapterStatus(note) === 'planned') {
          holdFor(note, held);
        } else {
          console.warn(`  WARNING: sessions name the chapter "${ref}", which is not a chapter page on this site (it does not publish here, or no chapter note has that name), so they have no Story page: ${held.map(vaultRelPathOf).join(', ')}`);
          for (const session of held) {
            chapterFault(vaultRelPathOf(session), 'CHAPTER_REF_UNSHOWN', `its chapter: field names "${ref}", which is not a chapter page on this site, so it has no Story page`,
              'check the chapter: link\'s spelling against the chapter note\'s name, or the chapter note\'s publish settings');
          }
        }
      }
      // A session with no chapter: field in a planned chapter's folder is that chapter's (the GM site reads it so):
      // the planned chapter's row, not "no chapter".
      const loose = [];
      for (const session of spine.unchapteredSessions) {
        const note = chapterOfSession(session, unshownChapters);
        if (note && chapterStatus(note) === 'planned') holdFor(note, [session]);
        else loose.push(session);
      }
      for (const [note, held] of plannedHeld) plannedPlayed(note, [...new Set(held)]);
      if (loose.length) {
        console.warn(`  WARNING: played sessions with no chapter have no Story page (give each a chapter: field): ${loose.map(vaultRelPathOf).join(', ')}`);
        for (const session of loose) {
          chapterFault(vaultRelPathOf(session), 'SESSION_NO_CHAPTER', 'a played session with no chapter: field, so it has no Story page',
            'give it a chapter: field linking the chapter note it was played in');
        }
      }
      for (const [first, later] of spine.duplicateChapters) {
        console.warn(`  WARNING: ${vaultRelPathOf(first)} and ${vaultRelPathOf(later)} have the same title; the second's Story page is ${spine.find((u) => u.sourcePage === later).outputPath} and sessions naming that title go to the first`);
        chapterFault(vaultRelPathOf(later), 'CHAPTER_TITLE_SHARED', `has the same title as ${vaultRelPathOf(first)}, so sessions naming that title go to the first chapter`,
          'give one of the two chapters another title (its title: field), and change any session\'s chapter: field that names it by the old title');
      }
      // The chapter bookkeeping the GM sets (chapter pages): said, one line each.
      const chapterUnits = spine.filter((u) => u.kind === 'chapter');
      for (const u of chapterUnits) {
        const raw = ((u.sourcePage.frontmatter || {}).status);
        // A status the player site's hide.fields takes off reads as none on the Story (explain agrees); say so.
        const own = ((u.sourcePage.sourceFrontmatter || {}).status);
        const blank = (v) => v == null || String(v).trim() === '';
        const hidden = blank(raw) && !blank(own);
        const ownExcludes = (u.sourcePage.sourceFrontmatter || {}).publish_exclude_fields;
        const byNote = hidden && Array.isArray(ownExcludes) && ownExcludes.some((f) => String(f).trim() === 'status');
        const why = byNote ? 'its status is hidden by its own publish_exclude_fields, so the Story reads it as none'
          : hidden ? 'its status is hidden by hide.fields, so the Story reads it as none'
          : blank(raw) ? 'no status' : `status "${raw}" is not planned, active or complete`;
        const rel = vaultRelPathOf(u.sourcePage);
        if (u.status === 'unknown') {
          const detail = `${why}, so its Story page shows only its heading and sessions`;
          console.warn(`  WARNING: ${rel}: ${detail}`);
          chapterFault(rel, 'CHAPTER_STATUS_UNKNOWN', detail, byNote
            ? 'take status off this note\'s publish_exclude_fields: the Story reads a chapter\'s status to know what to show'
            : hidden
            ? 'take status off the player site\'s hide.fields: the Story reads a chapter\'s status to know what to show'
            : 'set status: to planned (not yet reached: players see nothing of it), active (being played) or complete (over)');
        }
        if (u.status === 'active' && !u.teaserHtml) {
          // A Teaser the note has but a publish rule takes off (hide.sections, publish_include_sections, a gm-only
          // fence) is not a missing one: the fix names the rule, not "write it".
          const written = /^##[ \t]+teaser[ \t]*#*[ \t]*$/im.test(String(u.sourcePage.markdown || ''));
          const detail = written ? 'an active chapter whose ## Teaser is hidden on the player site, so its Story page shows no text'
            : 'an active chapter with no ## Teaser, so its Story page shows no text';
          console.warn(`  WARNING: ${rel}: ${detail}`);
          chapterFault(rel, 'CHAPTER_NO_TEASER', detail, written
            ? 'let the ## Teaser publish: check the player site\'s hide.sections, this note\'s publish_include_sections, and any gm-only fence around it'
            : 'write a ## Teaser section in the chapter note: for players, spoiler-free (where the adventurers start, their situation, how the plot opens); the Teaser is yours to write');
        }
      }
      const active = chapterUnits.filter((u) => u.status === 'active');
      if (active.length > 1) {
        console.warn(`  WARNING: more than one chapter is active (only the chapter being played should be): ${active.map((u) => vaultRelPathOf(u.sourcePage)).join(', ')}`);
        for (const u of active) {
          const others = active.filter((o) => o !== u).map((o) => vaultRelPathOf(o.sourcePage));
          chapterFault(vaultRelPathOf(u.sourcePage), 'CHAPTER_ACTIVE_MANY', `one of ${active.length} active chapters (also ${others.join(', ')})`,
            'keep status: active on the chapter being played only; set each other one to complete if it is over, or planned if it is not yet reached');
        }
      }
      const written = new Set(spine.map((u) => u.outputPath));
      for (const [out, wraps] of foldedOnto) {
        if (written.has(out)) continue;
        for (const w of wraps) console.warn(`  WARNING: ${vaultRelPathOf(w)}: its Story page (${out}) was not written, so this wrap-up shows on no page and links to it are broken; please report this as a bug`);
      }
    }
    for (const unit of spine) {
      if (unit.moments) {
        const parsed = parseMoments(unit.moments.markdown);
        const cards = momentsHtml(parsed, { title: unit.moments.title, unitKind: unit.kind });
        // Moments the player site hides (the setting, hide.sections, a gm-only fence) are the GM site's cards inside
        // the hiding run's own mark, a panel round the block (one per token: a panel's token stands alone).
        const { hidden } = unit.moments;
        const panels = (tokens) => (tokens.match(/\uE000[0-9a-z]+\uE001|\uE002/g) || []).map((t) => `<p>${t}</p>\n`).join('');
        unit.momentsHtml = hidden && cards ? `${panels(hidden.open)}${cards}\n${panels(hidden.close)}` : cards;
        // A tag that names no kind is said once per note, on the player site's live pass.
        if (live && !gm && unit.wrapUpPage) {
          audit.momentKinds(vaultRelPathOf(unit.wrapUpPage), parsed.unknownTags, KINDS);
          for (const tag of parsed.unknownTags) console.warn(`  WARNING: ${vaultRelPathOf(unit.wrapUpPage)}: Memorable Moments: "#moment/${tag}" is not a kind (${KINDS.join(', ')}); the moment shows with no kind`);
        }
      }
      const folded = (foldedOnto.get(unit.outputPath) || [])[0];
      if (gm) gmAfter(unit);
      // A wrap-up players do not see, on a Story page they have: its parts in one mark, after their own recap.
      // Otherwise, where players have no Story page here (or no recap of theirs to lead one), the page's banner says why.
      const notes = gm ? gmStoryNotes(unit, { playerHas: playerStory.has(unit.outputPath), shows: (p) => onPlayerSite.has(p), folded }) : { banner: null, held: null };
      if (notes.held) {
        const why = (unit.wrapUpPage && unit.wrapUpPage.gmHiddenBecause) || 'the player site leaves it out';
        notes.held.open = mark.marks.open('notes', `This wrap-up is held back from players: ${why}`);
        notes.held.close = mark.marks.close();
      } else delete unit.heldBack;
      unit.bannerHtml = storyBannerHtml(unit, { usedImages, bannerLinks }, live ? logWarnings : null);
      const html = renderStoryUnit(unit, config, publishConfig, navFor);
      // The GM site writes the page with its folded wrap-up's hidden-fields panel, and a banner when players have no
      // Story page here (with the reason): nothing the wrap-up's own page showed is lost.
      emit(unit.outputPath, html, `  wrote ${unit.outputPath}`,
        { outputPath: unit.outputPath, gmHiddenBecause: notes.banner, gmHidden: folded ? folded.gmHidden : [] });
      // Each wrap-up folded into this page is read on it, as its own page was: its faults are its note's.
      if (live) for (const page of foldedOnto.get(unit.outputPath) || []) seen(vaultRelPathOf(page), html, page, false);
      // A chapter's old introduction page (story/<chapter>-intro.html, where one was written) leads to its chapter page.
      if (live && unit.oldOutputPath) {
        emit(unit.oldOutputPath, redirectPage(unit.oldOutputPath, unit.outputPath, unit.title), `  wrote ${unit.oldOutputPath} (redirect → ${unit.outputPath})`);
      }
      // So does the chapter note's own old page, on the player site, where the note folded into it.
      if (live) for (const page of (foldedOnto.get(unit.outputPath) || []).filter(isFoldedChapterNote)) {
        emit(page.foldedFrom, redirectPage(page.foldedFrom, unit.outputPath, unit.title), `  wrote ${page.foldedFrom} (redirect → ${unit.outputPath})`);
      }
    }
    // A session that moved chapter keeps its old Story address (story-addresses.js): on the player site's own full
    // build, each earlier address of a session the Story shows, where this build writes no page, leads to its page now.
    if (live && storyAddressesOn) {
      // null: a record that could not be read nor moved aside, left as it is (no redirect from it, no record written).
      const record = readStoryAddresses(configDir, { warn: (msg) => console.warn(`  WARNING: ${msg}`) });
      const previous = record || new Map();
      // Sessions whose notes share a file name keep no old address: said, never silent.
      for (const name of sharedSessionNames(spine, vaultRelPathOf)) {
        const notes = spine.filter((u) => u.kind === 'session' && path.posix.basename(vaultRelPathOf(u.sourcePage)).normalize('NFC') === name).map((u) => vaultRelPathOf(u.sourcePage));
        console.warn(`  WARNING: ${notes.join(', ')} share the file name "${name}", so if one moves chapter its old Story address will not redirect (rename one to fix this)`);
      }
      const taken = new Set([...pages.map((p) => p.outputPath), ...spine.map((u) => u.outputPath),
        ...spine.map((u) => u.oldOutputPath).filter(Boolean), ...pages.filter(isFoldedChapterNote).map((p) => p.foldedFrom)]);
      for (const { from, to } of movedSessions(previous, spine, vaultRelPathOf, taken)) {
        const unit = spine.find((u) => u.outputPath === to);
        emit(from, redirectPage(from, to, unit.title), `  wrote ${from} (redirect → ${to}: the session moved chapter)`);
      }
      if (record) writeStoryAddresses(configDir, spine, vaultRelPathOf, previous);
      ignoreCacheInGit(configDir);
    }
    if (live) characterStories = buildCharacterStories();
    if (spine.length || characterStories.length || npcStories.length) {
      emit('story.html', storyLanding(spine, characterStories, config, publishConfig, navFor, npcStories), '  wrote story.html');
    }

    // The House Rules page: the Overview's `## House Rules` section, as players see it, whenever it holds a rule.
    if (houseRulesMd) {
      emit('house-rules.html', houseRulesTemplate(houseRulesHtml, navFor, config, publishConfig), '  wrote house-rules.html');
    }

    // The Gazetteer: every map by place, when the site lists at least one.
    if (gazetteerPlan) {
      emit(GAZETTEER_ADDRESS, gazetteerTemplate(gazetteerPlan, navFor, config, publishConfig, { imageMap, useImage: (name) => usedImages.add(name) }), `  wrote ${GAZETTEER_ADDRESS}`);
    }

    // The props page. One set in a kept folder replaces the file there, and the build says so.
    if (collectionBuilt) {
      resolveCollection();
      const out = collectionBuilt.address;
      const full = path.join(outputDir, ...out.split('/'));
      if (live && !dry && pathProblem(outputDir, out)) {
        console.warn(`  WARNING: ${out} was not written: its path in the site folder is not a plain folder`);
      } else {
        const replaced = live && !dry && collection.replacesKept && fs.existsSync(full);
        const html = collectionTemplate(collectionBuilt, navFor, config, publishConfig);
        const mine = replaced && keptReplacing(full, out, html);
        emit(out, html, `  wrote ${out}`);
        if (live && !dry && !linkOnPath(full) && fs.existsSync(full)) keptWrote(out, html, mine);
        if (replaced) console.log(`  replaces kept file: ${out}`);
      }
    }

    // Landing page
    resolveLandingBanner();
    emit('index.html', landingTemplate(pages, navFor, config, publishConfig, imageMap, corpus, hubWrapUps, storyPagesFor(spine), homeMaps()), '  wrote index.html');
  }
  let characterStories = [];

  // A PC's story page (its `_Story.md` companion), as it is written. `fx` as for renderPage.
  function renderCharacterStory(pc, fx) {
    const { slugify } = require('./scanner');
    const outputPath = `story/characters/${slugify(pc.title)}.html`;
    const storyObj = { markdown: pc.storyMarkdown, frontmatter: {}, outputPath };
    const processed = processContent(storyObj, linkMap, excludeSections, imageMap, { usedImages: fx.usedImages, excludeCallouts, ...markOpt });
    fx.warn(outputPath, processed.warnings);
    if ((processed.overwide.length || processed.unfilled.length) && audit) fx.tableRows.push({ rel: audit.storyRelOf(pc), rows: [...processed.overwide, ...processed.unfilled] });
    const story = {
      title: pc.displayTitle, outputPath, html: processed.html,
      sheetOutputPath: pc.outputPath, prologueHtml: backstoryOf.get(pc) || '', group: characterStoryGroup(pc.frontmatter, publishConfig.statuses.fallen),
    };
    const html = characterStoryPage(story, config, publishConfig, navFor);
    if (fx === liveFx && !gm) seen(audit.storyRelOf(pc), html, pc, true);
    return { story, html };
  }

  function buildCharacterStories() {
    const stories = [];
    for (const pc of pages.filter(p => p.frontmatter.type === 'pc' && p.storyMarkdown)) {
      const { story, html } = renderCharacterStory(pc, liveFx);
      stories.push(story);
      if (writes !== 'all') continue;
      const full = path.join(outputDir, story.outputPath);
      ensureDir(full);
      if (writeHtml(full, html, { gmHiddenBecause: pc.gmHiddenBecause })) console.log(`  wrote ${story.outputPath}`);
    }
    return stories;
  }

  // The search index holds a subtitle read from fields a page may not print at all
  // (`occupation` on a location): read for a secret name as the page is, note by note.
  if (searchData && !gm) {
    const byHref = new Map(pages.map((p) => [p.outputPath, p]));
    const onlyPc = (page) => !onlySheets || page.frontmatter.type === 'pc';
    const escapeText = (t) => String(t).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    const strings = (v) => (typeof v === 'string' ? [v] : Array.isArray(v) ? v.flatMap(strings)
      : v && typeof v === 'object' ? Object.values(v).flatMap(strings) : []);
    for (const doc of Object.values(searchData.documents)) {
      const page = byHref.get(doc.href);
      const text = strings(doc.subtitle).join(' ');
      if (page && text && onlyPc(page)) audit.read(vaultRelPathOf(page), `<main><p>${escapeText(text)}</p></main>`, null, 'the search index');
      // Every other string of the entry the search shows (its title, its type).
      const rest = strings(Object.entries(doc).filter(([k]) => k !== 'href' && k !== 'subtitle').map(([, v]) => v)).join('\n');
      if (page && rest && onlyPc(page)) audit.read(vaultRelPathOf(page), `<main><p>${escapeText(rest)}</p></main>`, null, 'the search index', 'withheld');
    }
    // And every field of every record the index is built from, whichever fields it holds: its
    // aliases are words no page prints. Withheld names only, as the page text is read for the rest.
    for (const { page, record } of searchData.records) {
      const text = strings(Object.entries(record).filter(([k]) => k !== 'id').map(([, v]) => v)).join('\n');
      if (text && onlyPc(page)) audit.read(vaultRelPathOf(page), `<main><p>${escapeText(text)}</p></main>`, null, 'the search index', 'withheld');
    }
  }

  // The files copied to the site are named after the vault's files: a withheld name in one of
  // them is in the address of the file. Attachments, then the other files a site copies from
  // the vault: the campaign image, a section banner, the page banner and a font.
  if (!gm) {
    for (const [name, entry] of Object.entries(imageMap)) {
      if (!usedImages.has(name)) continue;
      audit.readFileName(canonicalNfc(vaultRelPathOf({ sourcePath: entry.sourcePath })), `images/${entry.relPath}`);
    }
    for (const key of bannerLinks) audit.readFileName(canonicalNfc(vaultRelPathOf({ sourcePath: imageMap[key].sourcePath })), `images/${scannedRel.get(key)}`);
    for (const name of usedMapPages) audit.readFileName(canonicalNfc(vaultRelPathOf({ sourcePath: mapPages[name].sourcePath })), `images/${mapPages[name].relPath}`);
    const vaultRoot = path.resolve(config.vaultPath);
    const there = (rel) => fs.existsSync(path.resolve(vaultRoot, rel));
    const rel = (p) => canonicalNfc(String(p).replace(/\\/g, '/'));
    if (!onlySheets && campaignImageSource && !isWebImageAddress(campaignImageSource) && there(campaignImageSource)) {
      audit.readFileName(rel(campaignImageSource), assetOutRel.get(path.resolve(vaultRoot, campaignImageSource)) || `images/${path.basename(campaignImageSource)}`);
    }
    for (const dir of onlySheets ? [] : Object.keys(DIR_LABELS)) {
      const entry = resolveBanner(dir, { vaultPath: config.vaultPath, folderMap: config.folderMap, banners: publishConfig.banners });
      if (!entry) continue;
      for (const file of copiedBannerFiles(entry)) {
        if (there(file)) audit.readFileName(rel(file), assetOutRel.get(path.resolve(vaultRoot, file)) || `images/banners/${bannerSlug(dir)}/${path.basename(file)}`);
        else readBannerFileName(file, dir);
      }
    }
    // The page banner's files, when a page printed it.
    if (defaultPageBanner) {
      for (const file of copiedBannerFiles(normalizeEntry(publishConfig.page_banner))) readBannerFileName(file, 'page');
    }
    // A banner's file found as bannerFile finds it (a path, or an attachment by its name), under the address it was
    // copied to.
    function readBannerFileName(file, slug) {
      const full = bannerFile(file, null);
      if (full) audit.readFileName(rel(path.relative(vaultRoot, full)), assetOutRel.get(full) || `images/banners/${bannerSlug(slug)}/${path.basename(full)}`);
    }
    const fonts = (publishConfig.theme.fonts && Array.isArray(publishConfig.theme.fonts.files)) ? publishConfig.theme.fonts.files : [];
    for (const f of onlySheets ? [] : fonts) {
      if (f && f.path && there(f.path)) audit.readFileName(rel(f.path), `fonts/${fontOutputPath(f.path)}`);
    }
  }

  // Written, and read by the note-faults audit for a secret name. In memory nothing is
  // written, and every one of them is still made: what they print is part of the site.
  // A fast build writes none of them, and the audit's second pass over them is left out.
  if (!onlySheets) eachListing((out, html, said, page) => {
    if (!gm) audit.read(null, html, out);
    if (dry) return;
    const full = path.join(outputDir, out);
    ensureDir(full);
    if (writeHtml(full, html, page)) console.log(said);
  }, true);

  // Each prop's files, read by the note-faults audit as they are written: a withheld name in a
  // prop page, or in the name of any file a prop puts on the site, is a fault of its note.
  const stylesWritten = new Set();   // the styles of the styled pages written
  const keptHandled = new Set();     // kept-folder copies the plan's own clean-up looked at (lower case)
  if (propPlan) {
    const { outputs, failed } = propOutputs(propPlan, { collectionAddress: collection && collection.address });
    propPlan.problems.push(...failed);
    // A kept folder is never cleaned, so a prop written into one by an earlier build would
    // outlive its note: each file still holding exactly what the tool wrote there goes. A
    // file with other bytes may be the GM's own and stays (the leak gate reads it).
    if (writes === 'all') {
      const writing = new Set(outputs.map((f) => f.out.toLowerCase()));
      const kept = config.preserveDirs.map((d) => d.toLowerCase().replace(/\/+$/, ''));
      // Its bar linked the props page if that build had one: at this build's address, or a default.
      const collectionAddresses = [...new Set([null, collection && collection.address, COLLECTION_ADDRESS, COLLECTION_FALLBACK, collectionSettingsOf(publishConfig).address])];
      for (const f of keptCopyOutputs(propPlan, { collectionAddresses })) {
        const key = f.out.toLowerCase();
        if (writing.has(key) || !kept.some((d) => key.startsWith(`${d}/`))) continue;
        keptHandled.add(key);
        const full = path.join(outputDir, ...f.out.split('/'));
        if (!fs.existsSync(full)) continue;
        const why = pathProblem(outputDir, f.out);
        if (why === 'link') { console.log(`  left in kept folder: ${f.out} (a folder on its path is a link)`); continue; }
        if (why) continue;
        const have = keptBytes(full, f.out);
        if (have === null) continue;
        // What the tool would write now, or what an earlier build recorded writing there (#506): either is the tool's.
        const ours = f.wants.some((want) => have.equals(want)) || recordedHashFor(f.out) === hashOf(have);
        if (!ours) { console.log(`  left in kept folder: ${f.out} (it differs from what the tool would write)`); continue; }
        if (!keptRemove(full, f.out)) continue;
        console.log(`  removed from kept folder: ${f.out} (its prop is not published${keptWasMine.has(f.out) ? `; ${REPLACED_MINE}` : ''})`);
      }
    }
    for (const r of failed) console.warn(`  WARNING: ${r.rel}: ${r.detail} — ${r.fix}`);
    let written = 0;
    const shipped = new Set();
    for (const f of outputs) {
      logWarnings(f.rel, f.warnings);
      if (audit && f.text !== undefined && /\.(?:html?|svg)$/i.test(f.out)) {
        audit.read(f.rel, f.text);
        audit.readAddresses(f.rel, f.text);
      }
      if (audit) audit.readFileName(f.rel, f.out);
      if (writes !== 'all' || propBlocked.has(f.out)) continue;
      if (pathProblem(outputDir, f.out)) {   // checked again as it is written
        const row = { rel: f.rel, code: 'PROP_NOT_COPIED', severity: 'warning', detail: `${f.out} was not written: its path in the site folder is not a plain folder`, fix: 'give the prop another prop_address' };
        propPlan.problems.push(row);
        console.warn(`  WARNING: ${row.rel}: ${row.detail} — ${row.fix}`);
        continue;
      }
      const full = path.join(outputDir, ...f.out.split('/'));
      ensureDir(full);
      const replaced = f.replacesKept && fs.existsSync(full);
      const data = f.text !== undefined ? f.text : f.bytes;
      const mine = replaced && keptReplacing(full, f.out, data);
      // A write the guard refuses (a link put there since the check above) is said there, counted and recorded as nothing.
      const done = f.isPage
        ? writeHtml(full, f.text, propPlan.props.find((p) => p.rel === f.rel).page, { gmCssHref: f.made ? encodeHref(relativeHref(f.out, 'css/gm.css')) : null })
        : writeOut(full, data);
      if (!done) continue;
      written += 1;
      if (typeof f.made === 'string') stylesWritten.add(f.made);
      keptWrote(f.out, data, mine);
      console.log(`  wrote ${f.out}`);
      if (f.was) console.log(`  ${f.out}: written as UTF-8 (it was ${f.was})`);
      shipped.add(f.rel);
      if (replaced) console.log(`  replaces kept file: ${f.out}`);
    }
    // The files of each style a made page uses are read by the note-faults audit as the first
    // prop (by vault path) that uses the style: a withheld name in one of their names is that note's fault.
    const styleUser = new Map();
    for (const p of propPlan.props.filter((x) => typeof x.made_html === 'string' && x.style && !propBlocked.has(x.address))
      .sort((a, b) => (a.rel < b.rel ? -1 : a.rel > b.rel ? 1 : 0))) {
      if (!styleUser.has(p.style.name)) styleUser.set(p.style.name, p.rel);
    }
    const usedStyles = propPlan.styles.filter((st) => styleUser.has(st.name));
    if (audit) for (const st of usedStyles) for (const f of st.files) audit.readFileName(styleUser.get(st.name), f.out);
    // Those files, the tool's base sheet and the styles' fonts are written only when a styled page
    // is, and never through a link in the site folder: one that would be is a problem of that note.
    const writeFile = (out, data, rel, what) => {
      if (pathProblem(outputDir, out)) {
        const row = { rel, code: 'PROP_NOT_COPIED', severity: 'warning', detail: `${out} (${what}) was not written: its path in the site folder is not a plain folder`, fix: 'replace the link in the site folder with a real folder' };
        propPlan.problems.push(row);
        console.warn(`  WARNING: ${row.rel}: ${row.detail} — ${row.fix}`);
        return;
      }
      const full = path.join(outputDir, ...out.split('/'));
      ensureDir(full);
      // A file of the GM's in a kept folder at a style's path is replaced, said and marked as a prop's is (#560).
      const mine = keptReplacing(full, out, data);
      if (!writeOut(full, data)) return;
      keptWrote(out, data, mine);
      written += 1;
      console.log(`  wrote ${out}`);
      if (mine) console.log(`  replaces kept file: ${out}`);
    };
    const writtenStyles = usedStyles.filter((st) => stylesWritten.has(st.name));
    if (writtenStyles.length > 0) {
      const first = styleUser.get(writtenStyles[0].name);
      writeFile(BASE_CSS, fs.readFileSync(path.join(__dirname, '../css/props.css')), first, "the styled pages' base sheet");
      for (const st of writtenStyles) {
        if (st.replaces) console.log(`  style "${st.name}": the vault's own (_meta/prop-styles/${st.name}) replaces the plugin's`);
        for (const f of st.files) writeFile(f.out, fs.readFileSync(f.source), styleUser.get(st.name), `a file of the style "${st.name}"`);
      }
      if (styleFonts.css) {
        writeFile(FONTS_CSS, styleFonts.css, first, "the prop styles' typefaces");
        copyFontFiles(styleFonts.files, { props: true });
      }
    }
    if (writes === 'all' && propPlan.props.length > 0) console.log(`Props: ${shipped.size} published (${written} files)`);
  }
  if (!gm && writes !== 'none') reportCaseTemps();
  if (keptRecord) cleanKeptRecord();

  // The licence notices for what the site ships (#428): written once everything else is, so it
  // names every style and typeface the build put on the site.
  if (writes === 'all') {
    const styles = propPlan ? propPlan.styles.filter((st) => st.from === 'plugin' && stylesWritten.has(st.name)).map((st) => st.name) : [];
    // Each Google font's copyright and licence, from its own file. One whose file does not say a
    // licence the tool knows is listed with its licence page, and the build says so.
    const googleFonts = [...servedGoogleFonts].map(([family, { folder, from }]) => {
      const names = fontNamesOfFile(from);
      const licence = names ? licenceOf(names.licenceUrl) : null;
      if (!licence) console.warn(`  WARNING: the licence of the font "${family}" (fonts/${folder}/) could not be read from its file; NOTICE.txt points to its licence page on Google Fonts instead`);
      return { family, folder, copyright: names ? names.copyright : null, licence };
    });
    if (writeOut(path.join(outputDir, 'NOTICE.txt'), noticeText({ lunr: !!searchData, styles, googleFonts, localFonts: servedLocalFonts }))) console.log('  wrote NOTICE.txt');
  }

  // Last thing before "Done", so it is the line the GM reads (#277). A session in Excluded
  // is a decision and never lands here; one in Needs Decision or in no section does.
  // Split by what publish-played will do with each (its own plan, so this never promises
  // to publish a session it will only list as unclear): a reviewed one with a Wrap-Up
  // that pairs and publishes gets ticked; the rest — no Wrap-Up at all (recap-in-hub
  // vaults), a Wrap-Up not reviewed yet or not publishing, a stale site pin — are asked
  // about, each with publish-played's own reason.
  if (unpublishedPlayedSessions.length > 0 && writes === 'all') {
    let plan = null;
    try {
      const { planPublishPlayed, surveyVault } = require('./manifest-cli');
      plan = planPublishPlayed(surveyVault({ configPath: resolvedConfigPath }, {}));
    } catch (_) { /* no plan: promise nothing */ }
    const reasons = new Map(plan ? plan.unclear.map((u) => [u.path, u.reason]) : []);
    const titles = (list) => list.map((s) => s.title).join(', ');
    const why = (list) => list.map((s) => (reasons.has(s.rel) ? `${s.title} (${reasons.get(s.rel)})` : s.title)).join(', ');
    const plural = (n, one, many) => (n === 1 ? one : many);
    const withWrap = plan ? unpublishedPlayedSessions.filter((s) => plan.ticks.has(s.rel)) : [];
    const without = unpublishedPlayedSessions.filter((s) => !withWrap.includes(s));
    if (withWrap.length > 0) {
      const n = withWrap.length;
      console.warn(`  WARNING: ${n} played session${plural(n, '', 's')} with a Wrap-Up ${plural(n, "isn't", "aren't")} published yet: ${titles(withWrap)} — \`manifest publish-played\` (run by publish-site before every build) will publish ${plural(n, 'it', 'them')}.`);
    }
    if (without.length > 0) {
      const n = without.length;
      console.warn(`  WARNING: ${n} played session${plural(n, " isn't", "s aren't")} published yet and need${plural(n, 's', '')} the GM's say: ${why(without)} — publish-site asks the GM about ${plural(n, 'it', 'these')}.`);
    }
  }

  for (const { rel, names } of retiredFieldPcs) {
    console.warn(`  WARNING: ${rel}: ${retiredSheetFieldsMessage(names)}`);
  }

  if (sheetlessPcs.length > 0) {
    const n = sheetlessPcs.length;
    const shown = sheetlessPcs.slice(0, SHEETLESS_NAMED);
    const more = n > shown.length ? `, and ${n - shown.length} more` : '';
    console.warn(`  WARNING: ${n} PC${n === 1 ? '' : 's'} published with no character sheet (${shown.join(', ')}${more}) — the site found no stats it can read. Fill in ## Stat Sheet to the system template's layout, or set sheet_source on the PC to say where the sheet is kept. \`gma vault-check <vault> pc-body\` lists each file.`);
  }

  // The scanner said this once, above every `wrote …` line, where nobody reads (#287).
  // The build read nothing from these files: a note that would have had a page has
  // none, and a story companion's text is missing from its PC.
  if (scanReport.malformed.length > 0) {
    const UNPARSEABLE_NAMED = 8;   // files printed before "and N more"
    const firstLine = (text) => String(text).split('\n')[0].trim().replace(/:$/, '');
    const n = scanReport.malformed.length;
    const shown = scanReport.malformed.slice(0, UNPARSEABLE_NAMED).map((m) => `${m.rel} (${firstLine(m.message)})`);
    const more = n > shown.length ? `, and ${n - shown.length} more` : '';
    console.warn(`  WARNING: the build skipped ${n} note${n === 1 ? '' : 's'} whose frontmatter is not valid YAML: ${shown.join('; ')}${more} — a skipped note has no page on the site, and a skipped story file (…_Story.md) is missing from its PC's page. Fix the frontmatter and rebuild. \`gma vault-check <vault> frontmatter\` lists each file.`);
  }

  // Live stats and the inbox used to be detected from a deployed backend; unset now means
  // off. A deployed feature whose switch neither file sets is never lost silently: the line
  // says what happened and what to do, whatever else the site file holds. Not said for live
  // stats when character_sheets is off (that is the GM's own choice, and the files are removed).
  const unset = switches.unset || [];
  // (The update does not switch such a feature on, so the line says what works now: set the switch.)
  const lost = (key, is, subject, them, its) => console.warn(
    `  WARNING: ${subject} ${is} deployed on this site but ${nm(`player_site.features.${key}`)} is not set, so ${them === 'them' ? 'they are' : 'it is'} off. Set ${nm(`player_site.features.${key}`)} to true to keep ${them}, or to false to remove ${its} functions.`);
  // The GM site has neither, so it says nothing of them: the player build does.
  if (!gm && unset.includes('live_stats') && switches.characterSheets !== false && detectStatusBar(configDir)) lost('live_stats', 'are', 'live stats', 'them', 'their');
  if (!gm && unset.includes('inbox') && detectInbox(configDir)) lost('inbox', 'is', 'the inbox', 'it', 'its');

  // Faults in the notes themselves: one line per code, after every other warning, and
  // nothing for a vault with none. `doctor --site` lists the same findings in full.
  // A note with no page is named where a page prints the words of a link to it. Which
  // links a page prints is the page's own business (its template, its sections), so each
  // page that links such a note and may be printing its name (`seen`) is rendered once more
  // with those links marked, by the same renderPage, and the marks that come out in the
  // HTML are the names it prints.
  //
  // A page that is not one note's own prints words from many notes: an index its entries'
  // fields, the landing page a recap, a story chapter a session's cast. Those are rendered
  // once more too, with every note marked at once, and a mark that comes out there is
  // counted against the note the link is written in (audit.listing).
  //
  // While either runs, the heading reader takes the mark out of a title before reading it,
  // so a heading that holds a marked link hides or shows what it does in the build proper.
  const FIELDS = ['markdown', 'publishedMarkdown', 'storyMarkdown', 'frontmatter', 'displayTitle'];
  const putOn = (page, marked) => {
    const own = {};
    for (const f of FIELDS) {
      own[f] = page[f];
      if (f in page && marked[f] !== undefined) page[f] = marked[f];
    }
    return own;
  };
  const takeOff = (page, own) => { for (const f of FIELDS) if (f in page) page[f] = own[f]; };
  if (!gm) quietly(() => ignoringMark(MARK_RE, () => {
    for (const page of pages) {
      const marked = toRender.get(page);
      if (!marked) continue;
      const own = putOn(page, marked);
      let html = '';
      let storyHtml = '';
      try {
        const out = renderPage(page, scratchFx());
        html = out.html;
      } catch (e) { auditGaps++; }
      try {
        if (own.storyMarkdown && page.frontmatter.type === 'pc') storyHtml = renderCharacterStory(page, scratchFx()).html;
      } catch (e) { auditGaps++; }
      takeOff(page, own);
      audit.printed(page, marked, html, storyHtml);
    }

    // The landing page also reads notes that have no page (the campaign overview).
    for (const page of corpus) if (!markedOf.has(page)) markedOf.set(page, audit.mark(page));
    const everyMarked = [...markedOf].filter(([, marked]) => marked);
    if (everyMarked.length === 0) return;
    const owns = everyMarked.map(([page, marked]) => putOn(page, marked));
    const strip = publishConfig._timelineStrip;
    try {
      if (!onlySheets) eachListing((out, html) => audit.listing(out, html), false);
    } catch (e) {
      auditGaps++;
    } finally {
      everyMarked.forEach(([page], k) => takeOff(page, owns[k]));
      publishConfig._timelineStrip = strip;
    }
  }));
  if (auditGaps > 0) {
    console.warn(`  WARNING: the note-faults check could not read ${auditGaps} page${auditGaps === 1 ? '' : 's'} a second time; a note named there with no page may be missing from its list.`);
  }
  // The encoded bytes are now in the output tree, the banners' and props cover's too, which are written late.
  // Scratch dir lives under os.tmpdir(), so a build that throws before reaching here leaks nothing the OS won't reclaim.
  if (imagesTmpDir) fs.rmSync(imagesTmpDir, { recursive: true, force: true });

  // Every file is written: the after steps run, then the check of the notes and "Done!".
  // What was not written through a link is an error of the build: the deploy waits (#507).
  errorCount += linkRefusals.length;
  renderErrors.push(...linkRefusals);
  if (runningSteps && errorCount === 0 && publishConfig.steps.after.length) runSteps(publishConfig.steps.after, { cwd: configDir, label: 'after_build', log: options.stepsLog, stdio: options.stepsStdio, extraEnv: stepEnv });
  // Not on a build that writes nothing (doctor, explain --shown) or into a preview folder, where no step runs: neither
  // has the GM's page to frame. A sheets-only build runs the steps, which put the bare page back, so it frames it.
  // A page a step put under a link in the site folder is not framed, and that is an error of the build too.
  if (errorCount === 0 && writes !== 'none' && !options.outputDirOverride) {
    const counted = linkRefusals.length;
    frameOwnPages(navFor, runningSteps);
    errorCount += linkRefusals.length - counted;
    renderErrors.push(...linkRefusals.slice(counted));
  }
  if (!gm) for (const pc of tohitRows) audit.calculator(pc.rel, pc.rows);
  if (!gm) for (const t of tableRows) audit.calculator(t.rel, t.rows);
  if (audit && propPlan) for (const r of propPlan.problems) audit.calculator(r.rel, [r]);
  // A withheld heading inside a hidden block (#447): the text after it is withheld; campaign-qa offers to move it.
  if (!gm) {
    for (const [page, facts] of stripFacts) {
      audit.calculator(vaultRelPathOf(page), (facts.hidden || []).map((h) => ({
        code: 'HEADING_IN_HIDDEN_BLOCK', severity: 'info',
        detail: `the heading "${h.title}" is inside a hidden block (a gm-only block, a comment or a hidden callout), so the text after the block is withheld as part of that section`,
        fix: 'move the heading out of the hidden block if that section is meant to start there; if the text after the block should publish, leave the heading where it is and put that text under a heading the site shows',
      })));
    }
  }
  const noteFaults = gm ? [] : audit.findings((page) => stripFacts.get(page));
  if (options.onNoteFaults) options.onNoteFaults(noteFaults);
  for (const line of summaryLines(noteFaults)) console.warn(`  WARNING: ${line}`);

  if (dry) {
    return { noteFaults, shown: shownOf(), shownProp: shownPropOf(), renderErrors, auditGaps, faults: publishConfig.faults };
  }

  if (errorCount > 0) {
    console.log(`Done with ${errorCount} error(s).`);
    const err = new Error(`Build completed with ${errorCount} render error(s)`);
    err.errorCount = errorCount;
    err.renderErrors = renderErrors;
    throw err;
  }
  // Last of all, the marker again, with the time the GM build finished (one that stopped before here left `built: null`).
  if (onlySheets) {
    const n = sheetsWritten.length;
    const m = storiesWritten.length;
    console.log(`Updated ${n} character page${n === 1 ? '' : 's'}${m ? ` and ${m} story page${m === 1 ? '' : 's'}` : ''}; nothing else was rewritten.`);
    const fresh = sheetsWritten.filter((w) => w.isNew).length;
    if (fresh > 0) console.log(`${fresh} character page${fresh === 1 ? ' is' : 's are'} new; a full build updates the menu and the lists that link ${fresh === 1 ? 'it' : 'them'}.`);
    return { noteFaults, shown: null, renderErrors, faults: publishConfig.faults };
  }
  if (gm) writeMarker(outputDir, { version: TOOL_VERSION });
  console.log('Done!');
  return { noteFaults, shown: null, renderErrors, faults: publishConfig.faults };
}

// The to-hit calculator's rules live in css/tohit.css (the run sheet's GM page loads it too); css/style.css holds
// this marker line where they were cut, and the site's stylesheet is written with them joined back in there, so
// it comes out as before (step 6b Task 24, D8a). Line ends are the source's own (a CRLF checkout keeps CRLF).
const TOHIT_MARKER = "/* @join css/tohit.css: the to-hit calculator's rules, joined in here by the site build (lib/build.js copyCSS) */";
function joinTohitCss(style, tohit) {
  const at = style.indexOf(TOHIT_MARKER);
  if (at < 0) throw new Error('css/style.css has lost the line that joins in css/tohit.css');
  let end = at + TOHIT_MARKER.length;
  if (style.startsWith('\r\n', end)) end += 2; else if (style[end] === '\n') end += 1;
  return style.slice(0, at) + tohit + style.slice(end);
}

module.exports = { build, resolveSiteLink, rememberHiddenNames, TOHIT_MARKER, joinTohitCss };

// Allow running directly: node lib/build.js
// Prefetches self-hosted fonts first, as the CLI does; build() itself only reads the cache.
if (require.main === module) {
  fontsLib.buildWithFonts().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
