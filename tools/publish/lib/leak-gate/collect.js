'use strict';
// The hidden text of a vault, for the leak gate (#293): every part a hiding rule keeps off the player site, as pieces of
// four words or more, each with its note and why it is hidden. Made by the GM site's own marking code with every kind
// on (the GM site's switches decide what it shows, not what the player site must not), without building GM pages.
// Also the player site's own source text: a hidden piece that a published note also says is not hidden.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { withPathNamedPages } = require('../map-pages');
const { scanVaultReport, scanAllNotes, buildLinkMap, scanAttachments, MAP_PAGE, STORY_SUFFIX } = require('../scanner');
const { resolveConfig, loadPublishConfig, loadVaultConfig, vaultRelPath, scanConfigFor } = require('../config');
const { readSettings, forSite } = require('../settings');
const { loadManifest } = require('../manifest');
const { publishedPages } = require('../published-pages');
const { ALWAYS_EXCLUDE_DIRS } = require('../publish-decision');
const { getsNoPage, decideNoPage, listedOnly, rowsFor } = require('../previews');
const { pcKeepList, storyMomentsOn } = require('../pc-prose');
const { pairHubs } = require('../session-hub');
const { playerFoldPlan } = require('../published-view');
const { foldLabelsOf, labelFoldedLinks } = require('../story-fold');
const { chapterShownMarkdown } = require('../story-spine');
const { chapterStatusOf } = require('../shared-lists');
const { ruleValue, WORKSPACE_DIRS } = require('../excluding-values');
const { labelsForLinks, linkText, refTarget } = require('../wikilink');
const { isWrapUp } = require('../session-hub');
const { parseNote } = require('../frontmatter');
const { canonicalNfc } = require('../unicode');
const { entry: registryEntry } = require('../settings/registry');
const {
  playerSafeMarkdown, stubMarked, stubCut, hiddenFieldsOf, publishedFrontmatter, pcHeadingsUnstable, publishMode, isWithheld, stripLeadingH1, gmAliasRewriter,
  resolveImageEmbeds, resolveWikiLinks, extractSections, portraitBasename,
} = require('../processor');
const { getRenderer } = require('../templates/pc-registry');
const { pageText } = require('../note-faults');
const { createMarks, markKinds, sanitize, markedSpans } = require('../gm-marks');
const { piecesOfMarkdown, piecesOfValue, piecesOfHtml, fieldRunsOf, tableRunsOf, textsOfMarkdown, wordsOf, stringsOfValue, MIN_WORDS } = require('./text');
const { TEXT_EXT, fileText } = require('./match');
const { planProps, planStatePictures, stateFileOf, bytesOf, textOf } = require('../props/plan');
const { placeCollection, propTaken, containerItems, propRow, sealedTitlesOn, stateFieldsOf, stateFieldsOfListed } = require('../props/collection');
const { cutHtml } = require('../props/html-cut');
const { styledPageProblem } = require('../props/page');
const { pathProblem } = require('../props/files');
const { buildConnections } = require('../connections');
const { overviewView, houseRulesOf, sharedEntries, threadsOnPage, withSharedThreads } = require('../shared-threads');
const { sitePathOf } = require('../templates/four-oh-four');
const { keeperPictures, gmNamed } = require('../keeper-pictures');
const { addressKey: addressKeyOf } = require('../props/address');
const { normalizeEntry, resolveBanner, bannerAttachment, oneBanner } = require('../banners');
const { DIR_LABELS } = require('../templates/base');

const sha1 = (bytes) => crypto.createHash('sha1').update(bytes).digest('hex');
const FONT_EXTS = new Set(['.woff2', '.woff', '.ttf', '.otf']);

const NEVER_SHOWN = ALWAYS_EXCLUDE_DIRS.map((d) => d.toLowerCase());
const neverShown = (rel) => rel.split('/').slice(0, -1).some((s) => NEVER_SHOWN.includes(s.toLowerCase()));
// The plugin's own working folders, at the top of the vault: reports, inbox, archive and drafts that routinely quote the
// published site. Only these: a folder the GM lists in hide.folders (a "Secrets" folder) is collected like any other.
const WORKING_DIRS = [...WORKSPACE_DIRS, '_archive'].map((d) => d.toLowerCase());
const inWorkingDir = (rel) => WORKING_DIRS.includes(rel.split('/')[0].toLowerCase());
// The fields a page prints under the tool's own labels (occupation as "Role"), as "label value".
// `wrapUp` is the Wrap-Up a session index pairs with, if any: its page, and its preview, then print its in-game date
// (previews.js rowsFor), so the date a GM-only World State repeats is no secret (#704).
function printedRows(page, wrapUp = null) {
  const ctx = { hubWrapUps: { get: () => wrapUp } };
  try { return rowsFor(page, ctx).filter(([, text]) => text).map(([label, text]) => `${label} ${text}`); } catch (e) { return []; }
}
// The text of a PC's character sheet, made as the build makes it (build.js, case 'pc') from the note's published body
// and fields: each part the sheet puts on the page (the sheet, its combat, spells and equipment tabs, its vitals), as
// the page reads. A sheet prints the note's own rows in its own order (D&D's Bonus action block runs a feature's name
// into its summary), so a hidden line with the same rules words (an NPC stat block's "Flurry of Blows (1 Focus).") is
// shown there from the PC's note, not from the hidden one (#752). Only words of the published body and the sheet's own
// labels: with sheets off (a PC keep list) the build makes no sheet, and none is read. A sheet that cannot be made here
// excuses nothing. Its pictures resolve against the player site's attachments, as the build's do: an embed the build
// turns into a picture (in a section's heading, say) is not dropped here.
function sheetTexts(shownMd, fields, { system, playerConfig, linkMap, outputPath, imageMap }) {
  const renderer = getRenderer(system);
  if (!renderer) return [];
  const rules = playerConfig.rules_lists || {};
  const meta = {
    system, live: false, tohit: playerConfig.tohit_calculator === 'on',
    gurpsReference: rules.gurpsReference !== false, cocSkillList: rules.cocSkillList !== false,
  };
  let rendered;
  try {
    const md = resolveWikiLinks(resolveImageEmbeds(shownMd, imageMap, outputPath, null, { warn: false, portraitBasename: portraitBasename(fields) }), linkMap, outputPath);
    rendered = renderer(fields, extractSections(md), meta);
  } catch (e) { return []; }
  const parts = typeof rendered === 'string' ? [rendered]
    : Object.entries(rendered || {}).filter(([key, html]) => /Html$/.test(key) && typeof html === 'string').map(([, html]) => html);
  return parts.map((html) => pageText(html, { attributes: true })).filter((text) => text.trim());
}

// A paused scene's snapshot opens with the line the update tool writes under `## Paused`, `After [[Session]].`
// (vault_write.py scene-paused). When that session is published the line says nothing but its title, which the site
// prints, so it is not hidden text (#765). Only that one line, only when its link names a published note: the snapshot
// under it is still hidden, and so is the line when the session is not on the site.
const PAUSED_HEADING = /^##[ \t]+Paused[ \t]*$/;
const PAUSED_AFTER = /^After (\[\[[^\]|]+\]\])\.$/;   // a bare link only: a label is the GM's own words
function withoutPausedAfter(md, linkMap) {
  const lines = md.split('\n');
  const at = lines.findIndex((l) => PAUSED_HEADING.test(l.replace(/\r$/, '')));
  if (at < 0) return md;
  let i = at + 1;
  while (i < lines.length && !lines[i].trim()) i++;
  const m = i < lines.length ? PAUSED_AFTER.exec(lines[i].trim()) : null;
  if (!m || !(canonicalNfc(linkText(m[1]).key.trim()) in linkMap)) return md;
  return [...lines.slice(0, i), ...lines.slice(i + 1)].join('\n');
}

const HELD_TITLE = 'the title of an unpublished prop';
const HELD_FIELD = 'a field of an unpublished prop';
const clip = (s, max = 160) => (s.length > max ? `${s.slice(0, max - 1)}…` : s);

// `outputDir`, when given, is the built site: a made page the build could not write there (a link on its path) is no
// shipping prop's. `vaultPath`, when given, reads that vault (a working copy) through the site's rules.
function collectHidden({ configPath, outputDir = null, vaultPath: givenVault = null }) {
  const resolvedConfig = path.resolve(configPath || './vault.config.json');
  const siteDir = path.dirname(resolvedConfig);
  const rawConfig = loadVaultConfig(resolvedConfig);
  const vaultPath = givenVault ? path.resolve(givenVault) : path.resolve(siteDir, rawConfig.vaultPath);
  rawConfig.vaultPath = vaultPath;
  const player = forSite(readSettings({ vaultPath, siteConfig: rawConfig, siteDir }), 'player');
  const keptBy = player.vault.kept_by;
  // The GM's own words that must never reach players (player_site.never_show): looked for on every kind of vault.
  const neverShow = (player.site.never_show || []).filter((w) => typeof w === 'string' && w.trim());
  const empty = { sitePath: '/', vaultPath, siteDir, keptBy, neverShow, ownCopies: new Map(), keeper: keeperPictures({ notes: [], shown: () => false }), playerImages: {}, allImages: {}, mapPages: {}, noteOfPage: new Map(), bannerUses: [], campaignImage: null, pieces: [], visible: [], warnings: [], notes: [], published: [], publishedRels: new Set(), linkMap: {}, outOf: () => [], propOwner: new Map(), propFiles: new Set(), madeFiles: new Set(), stateFiles: new Set(), heldProps: [], heldNotePages: [], heldTitles: [], plannedTitles: [], sealedOn: new Map(), collectionAddress: null, siteTakes: () => false, keeps: () => false };
  const quiet = () => {};
  const { config } = resolveConfig(rawConfig, vaultPath, quiet, { quietStops: true, siteDir });
  const playerConfig = loadPublishConfig(vaultPath, rawConfig, quiet, { quietStops: true, siteDir, site: 'player' });
  // A vault kept by a player holds nothing hidden, so the leak check skips it; `leaks pictures` still reads the player
  // site's attachments from here.
  if (keptBy === 'player') return { ...empty, playerImages: scanAttachments(scanConfigFor(Object.assign({}, config, { vaultPath }), playerConfig)) };
  const manifest = loadManifest(vaultPath, { warn: quiet });
  const relOf = (page) => vaultRelPath(vaultPath, page.sourcePath);

  // Every folder but the never-shown ones, as the GM site showing whole notes reads it.
  const scanConfig = Object.assign({}, config, { vaultPath, excludeDirs: ALWAYS_EXCLUDE_DIRS });
  const pages = scanVaultReport(scanConfig).pages;
  const corpus = pages.slice();
  const show = new Set(markKinds());
  const { verdicts, playerPublished } = publishedPages(pages, {
    vaultPath, publishConfig: playerConfig, manifest, relOf, site: 'gm', show, hiddenFolders: playerConfig.exclude_dirs, playerConfig,
  });
  // Which notes get no page, as the player site's build decides it.
  decideNoPage(playerPublished, { excludeSections: playerConfig.exclude_sections, excludeCallouts: playerConfig.exclude_callouts });
  const published = playerPublished.filter((p) => !getsNoPage(p));
  const publishedSet = new Set(published);
  // The props a container lists with no page of their own (previews.js listedOnly): published, shown in their listings.
  const listedSet = new Set(playerPublished.filter((p) => listedOnly(p)));
  const shownSet = new Set([...published, ...listedSet]);
  const linkMap = buildLinkMap(published);
  const shownRels = new Set([...shownSet].map((p) => canonicalNfc(relOf(p))));
  const notes = scanAllNotes(vaultPath);
  const hubs = pairHubs(corpus, published, { vaultPath, allNotes: notes, withheldWords: playerConfig.withheld_words });
  // A wrap-up the player site folds into a Story page (story-fold.js) is linked, unaliased, by that page's title: the
  // build prints the label. So such a link is read both ways, by the note it names and by the label, in hidden text
  // and in what players may already read. The plan is the one explain reads (published-view.js playerFoldPlan).
  // The player site's attachments, as its build scans them: for the fold plan and a PC sheet's pictures.
  const playerScan = scanConfigFor(Object.assign({}, config, { vaultPath }), playerConfig);
  const playerImages = scanAttachments(playerScan);
  const scannedRel = new Map(Object.entries(playerImages).map(([key, e]) => [key, e.relPath]));
  const attachmentsFolder = String(playerScan.attachmentsDir || registryEntry('vault.attachments').default).replace(/\\/g, '/').replace(/^\.\/|\/+$/g, '');
  const foldPlanned = playerFoldPlan(published, hubs, playerConfig, playerImages, vaultPath);
  const foldLabels = foldLabelsOf(foldPlanned, linkMap);
  const relabel = (md) => (foldLabels.size ? labelFoldedLinks(md, linkMap, { labels: foldLabels }) : md);
  const bothWays = (md) => { const r = relabel(md); return r === md ? [md] : [md, r]; };
  const relabelValue = (v) => (typeof v === 'string' ? relabel(v)
    : Array.isArray(v) ? v.map(relabelValue)
      : v && typeof v === 'object' && !(v instanceof Date) ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, relabelValue(x)])) : v);
  const once = (pieces) => { const seen = new Set(); return pieces.filter((p) => { const key = wordsOf(p).join(' '); return seen.has(key) ? false : seen.add(key); }); };
  const hiddenOf = (md) => once(bothWays(md).flatMap(piecesOfMarkdown));
  const hiddenOfValue = (v) => (foldLabels.size ? once([...piecesOfValue(v), ...piecesOfValue(relabelValue(v))]) : piecesOfValue(v));

  const excludeSections = playerConfig.exclude_sections;
  const excludeCallouts = playerConfig.exclude_callouts;
  const excludeFields = playerConfig.exclude_fields;
  const fieldOverrides = playerConfig.overrides.fields || {};
  const pcKeepSections = pcKeepList(playerConfig);
  const imageMap = pcKeepSections ? scanAttachments(scanConfig) : {};
  const mark = { marks: createMarks(), show, sanitized: true };

  const pieces = [];
  const visible = [];
  const warnings = [];
  const add = (texts, note, reason) => {
    for (const shown of texts) {
      const words = wordsOf(shown);
      pieces.push({ words, text: words.join(' '), shown: clip(shown), note, reason });
    }
  };
  const addMarked = (markdown, note) => {
    for (const span of markedSpans(markdown, mark.marks)) add(hiddenOf(span.text), note, span.label);
  };

  // Each PC page carries the Overview's shared threads that name it, as the build puts them there (#674): added to its
  // markdown before it is read, so they count as published text there and its stub cut and strips treat them as the
  // build's do. The Overview is usually left off the publish list, so its body is hidden text everywhere else.
  // The build reads them after its GM-alias rewrite (pairHubs `apply`), which this check does not make on its pages: the
  // Overview's copy is rewritten the same way first, so a thread reads as the site prints it.
  const scannedPaths = new Set(corpus.map((p) => p.sourcePath));
  const aliasRewriter = gmAliasRewriter(corpus.concat(notes.filter((n) => !scannedPaths.has(n.sourcePath))), published, notes, playerConfig.withheld_words);
  const overviewMd = overviewView({ allNotes: notes, corpus, config: scanConfig, rewrite: aliasRewriter ? aliasRewriter.markdown : null,
    viewOptions: { gm: false, mark: null, excludeCallouts, excludeSections, pcKeepSections, storyMoments: storyMomentsOn(playerConfig) } });
  const sharedAll = overviewMd === null ? [] : sharedEntries(overviewMd);
  // The Overview's House Rules section is the House Rules page's text, public whether or not the Overview publishes, so
  // it is visible text: the Overview's body is hidden text otherwise, and the page would match it.
  const houseRulesMd = overviewMd === null ? '' : houseRulesOf(overviewMd);
  if (houseRulesMd) visible.push('House Rules', ...bothWays(houseRulesMd).flatMap((md) => [textsOfMarkdown(md, { headings: true }).join('\n'), ...tableRunsOf(md)]));
  // The party page (the PCs' generated index) lists every shared thread, one that names nobody too: visible text there,
  // as the build prints it (build.js partyThreads). Not when the GM wrote that index, or no PC page is in the folder.
  const partyPage = published.some((p) => String(p.outputPath || '').startsWith('characters/pcs/'))
    && !published.some((p) => p.outputPath === 'characters/pcs/index.html');
  if (partyPage && overviewMd !== null) {
    const partyMd = sharedEntries(overviewMd, { all: true }).map((e) => `- ${e.text}${e.since ? ` (since ${e.since})` : ''}`).join('\n');
    if (partyMd) visible.push('Open Threads', ...bothWays(partyMd).flatMap((md) => [textsOfMarkdown(md, { headings: true }).join('\n'), ...tableRunsOf(md)]));
  }
  if (sharedAll.length) {
    for (const page of published) {
      if (String((page.frontmatter || {}).type).trim().toLowerCase() !== 'pc') continue;
      page.markdown = withSharedThreads(page.markdown, threadsOnPage(page, sharedAll, { linkMap, pages: published, outOfPlay: playerConfig.statuses.out_of_play }));
    }
  }

  const publishedRels = new Set();
  const outputOf = new Map();
  // Each published note's body as its page shows it (the build's publishedMarkdown): a styled prop's page is made from it.
  const shownBodyOf = new Map();
  // A prop its container lists with no page of its own is read as a published note too: its listing row and state entry
  // print its title and published fields, so its hidden fields and the hidden parts of its body are hidden text.
  for (const page of [...published, ...listedSet]) {
    const rel = relOf(page);
    publishedRels.add(rel);
    if (!listedSet.has(page)) outputOf.set(rel, page.outputPath);
    if (page.storyMarkdown) publishedRels.add(rel.replace(/\.md$/i, STORY_SUFFIX));
    const fm = page.frontmatter || {};
    const overrides = fieldOverrides[rel] || {};
    for (const h of hiddenFieldsOf(fm, excludeFields, overrides)) add(hiddenOfValue(h.value), rel, h.label);
    const shownFields = publishedFrontmatter(fm, excludeFields, overrides);
    // A chapter note the player site folds into its chapter page (chapter pages) has no page: players read only its
    // title, its dates, its overview once complete, and the part chapterShownMarkdown keeps (below). Its other fields
    // are hidden text.
    const chapterUnit = foldPlanned.has(page) && foldPlanned.get(page).kind === 'chapter' && !isWrapUp(page) ? foldPlanned.get(page) : null;
    if (chapterUnit) {
      const shownKeys = new Set(['title', 'date_range', ...(chapterUnit.status === 'complete' ? ['overview'] : [])]);
      visible.push(String(page.displayTitle || ''), chapterUnit.title);
      // Its chapter page's session list, as the page prints it: each row's number (the list's own marker) and title.
      for (const row of chapterUnit.sessions || []) visible.push(`${row.number == null ? '' : row.number} ${row.title}`);
      for (const [key, value] of Object.entries(shownFields)) {
        if (shownKeys.has(key)) visible.push(...stringsOfValue(value));
        else add(hiddenOfValue(value), rel, `${key} (a chapter note shows players only its Teaser, overview and Recap)`);
      }
    } else if (listedSet.has(page)) {
      // No page of its own: only what its listing row and its container's state entry print is visible (its title,
      // prop_title, prop_line and the state fields), never a field nothing prints.
      visible.push(String(page.displayTitle || ''), ...stringsOfValue([shownFields.prop_title, shownFields.prop_line, ...Object.values(stateFieldsOf(shownFields))]));
    } else {
      visible.push(String(page.displayTitle || ''), ...fieldRunsOf(shownFields, page.displayTitle), ...printedRows({ ...page, frontmatter: shownFields }, hubs.get(page) || null));
      if (foldLabels.size) visible.push(...fieldRunsOf(relabelValue(shownFields), page.displayTitle));
    }
    if (hubs.has(page)) {
      add(hiddenOf(page.markdown), rel, 'session index body (its Wrap-Up publishes)');
      continue;
    }
    // The page as the build holds it when it asks: the note's own frontmatter apart, the published one in its place (the
    // portrait named there decides which image embed the headings check drops).
    const asBuilt = { ...page, sourceFrontmatter: fm, frontmatter: publishedFrontmatter(fm, excludeFields, overrides) };
    if (pcKeepSections && pcHeadingsUnstable(asBuilt, linkMap, excludeSections, imageMap, { excludeCallouts, pcKeepSections })) {
      add(hiddenOf(page.markdown), rel, 'note body (a link label changes its headings)');
      continue;
    }
    const options = { excludeSections, excludeCallouts, frontmatter: fm, pcKeepSections, storyMoments: storyMomentsOn(playerConfig) };
    // As the build picks a PC page (build.js, case 'pc').
    const isPc = fm.type === 'pc';
    for (const source of [page.markdown, page.storyMarkdown].filter((t) => typeof t === 'string')) {
      let text = sanitize(source);
      let shownText = source;
      if (publishMode(fm) === 'stub') {
        const include = Array.isArray(fm.publish_include_sections) ? fm.publish_include_sections : [];
        const withhold = { excludeSections, excludeCallouts, frontmatter: fm };
        text = stubMarked(text, include, withhold, mark);
        shownText = stubCut(source, include, withhold).text;
      }
      addMarked(playerSafeMarkdown(text, { ...options, mark }).text, rel);
      // Read as the hidden pieces are (textsOfMarkdown), so a sentence the GM wrote in both places matches; its blocks as
      // one run, in order, as the page shows them (a table row's cells, a callout's title and its text, a heading).
      const shownMarkdown = playerSafeMarkdown(shownText, options).text;
      if (source === page.markdown) shownBodyOf.set(page, shownMarkdown);
      // A folded chapter note: its whole published body is hidden text, but for the part its chapter page shows.
      if (chapterUnit) {
        add(hiddenOf(shownMarkdown), rel, 'chapter note body (a chapter note shows players only its Teaser, overview and Recap)');
        const part = chapterShownMarkdown(shownMarkdown, chapterUnit);
        for (const shownMd of bothWays(part)) visible.push(textsOfMarkdown(shownMd, { headings: true }).join('\n'), ...tableRunsOf(shownMd));
        continue;
      }
      // A folded wrap-up's page is its Story page, under the unit's title.
      const titles = [String(page.displayTitle || ''), ...(foldPlanned.has(page) ? [foldPlanned.get(page).title] : [])];
      for (const shownMd of bothWays(shownMarkdown)) {
        visible.push(textsOfMarkdown(shownMd, { headings: true }).join('\n'));
        // The page's title heads its body in place of the note's own leading H1 (the build drops it), so the title runs
        // on into the first words under it: "[[Wrap Up]] — narrative recap" is a page title and the heading players see
        // next.
        if (source === page.markdown) for (const title of titles) visible.push([title, ...textsOfMarkdown(stripLeadingH1(shownMd), { headings: true })].join('\n'));
        visible.push(...tableRunsOf(shownMd));
        if (source === page.markdown && isPc && !pcKeepSections) {
          visible.push(...sheetTexts(shownMd, shownFields, { system: playerConfig.system, playerConfig, linkMap, outputPath: page.outputPath, imageMap: playerImages }));
        }
      }
    }
  }

  // Every other note's body is hidden text: no page publishes it. The folders that never publish and the plugin's own
  // working folders are left out (WORKING_DIRS); a folder the GM hides is not.
  const scannedByRel = new Map(corpus.map((p) => [relOf(p), p]));
  // The titles of planned chapters (chapter pages): a planned chapter shows nowhere on the player site, and its title is
  // its likeliest spoiler, too short to be a hidden piece. Two words or more, looked for whole on every page (index.js).
  const plannedTitles = [];
  for (const note of notes) {
    const rel = canonicalNfc(String(note.vaultPath).replace(/\\/g, '/') + '.md');
    const fm = note.frontmatter || {};
    if (publishedRels.has(rel) || neverShown(rel) || inWorkingDir(rel)) continue;
    // Read as the publish decision reads it: a list-valued status is the item that excludes.
    if (fm.type !== 'chapter' || chapterStatusOf(ruleValue('status', fm.status)) !== 'planned') continue;
    // Its title as the Story would print it: the title, else the file name (scanner.js displayTitle).
    const title = (fm.title != null && fm.title !== '' ? labelsForLinks(String(fm.title)).trim() : '')
      || String(note.displayTitle || '').trim();
    if (wordsOf(title).length >= 2) plannedTitles.push({ title, note: rel });
  }
  for (const note of notes) {
    const rel = canonicalNfc(String(note.vaultPath).replace(/\\/g, '/') + '.md');
    if (publishedRels.has(rel) || neverShown(rel) || inWorkingDir(rel)) continue;
    const page = scannedByRel.get(rel);
    if (page && shownSet.has(page)) continue;
    const verdict = page ? verdicts.get(page) : null;
    let body = page ? page.markdown : null;
    if (body == null) {
      // A note that cannot be read is checked as its whole text (it fails closed), and said.
      let raw = '';
      // A note that cannot be read at all stops the check: its text could be anywhere on the site.
      try { raw = fs.readFileSync(note.sourcePath, 'utf8'); } catch (e) { throw new Error(`Leak check: ${rel} could not be read (${e.message}), so its text cannot be checked. Fix the file and deploy again.`); }
      try { body = parseNote(raw).content; } catch (e) {
        body = raw;
        warnings.push(`Leak check: the frontmatter of ${rel} cannot be read (${String(e.message).split('\n')[0]}); its whole text is checked.`);
      }
    }
    const why = verdict && verdict.player ? verdict.player.reason : 'not on the site';
    add(hiddenOf(withoutPausedAfter(body, linkMap)), rel, `unpublished note: ${why}`);
  }

  // What a page's Connections section prints (lib/connections.js), made as the build makes it from the published
  // frontmatter: each group's label with each name under it ("Trusted by" and a name), words the page says itself. A tie
  // to a name with no page counts here as a note's (left off the page), so nothing is read in that the page leaves out.
  if (playerConfig.connections !== 'off') {
    const view = published.map((p) => ({ ...p, frontmatter: publishedFrontmatter(p.frontmatter || {}, excludeFields, fieldOverrides[relOf(p)] || {}) }));
    const cx = buildConnections({ pages: view, linkMap, backlinks: {}, hubPairs: new Map(), imageMap: {}, extras: new Map(), pageFor: () => undefined, noteExists: () => true });
    for (const page of view) {
      for (const tab of cx.for(page).tabs) for (const group of tab.groups) for (const it of group.items) visible.push(`${group.label} ${it.title}`);
    }
  }

  // The props, planned as the player build plans them (props/plan.js): a prop ships with its note's full page, never
  // with a stub's, at an address no page, tool folder, props page or (by default) kept folder takes, cut of its Keeper
  // parts. The props page is placed as the build places it (props/collection.js).
  const pageOutputs = published.map((p) => p.outputPath);
  const keptDirs = player.site.keep || [];
  const { collection } = placeCollection({ pages: published, settingsLike: playerConfig, pageOutputs, keptDirs });
  const taken = propTaken({ pageOutputs, keptDirs, collection });
  const propPlan = planProps({
    vaultPath, pages: corpus, relOf,
    ships: (p) => publishedSet.has(p) && publishMode(p.sourceFrontmatter || p.frontmatter) !== 'stub',
    taken,
    cutKeeper: true,
    heldLinks: true,
  });
  const { props } = propPlan;
  // What each container lists, as the build's listings show it: the pictures its state file names ship as its files
  // (props/plan.js), from the items' published fields.
  const listed = containerItems({ props, isShown: (pg) => shownSet.has(pg), excludeFields, fieldOverrides, hasPage: (pg) => publishedSet.has(pg) });
  const publishedFieldsOf = (p) => publishedFrontmatter(p.page.sourceFrontmatter || p.page.frontmatter || {}, excludeFields, fieldOverrides[p.rel] || {});
  planStatePictures(propPlan, stateFieldsOfListed(listed, { props, fieldsOf: publishedFieldsOf }));
  // Each file a shipping prop puts on the site, and its notes: there it is their published form. A file two props share
  // byte for byte is written once and belongs to both.
  const propOwner = new Map();
  const propOuts = new Map();
  const own = (out, rel) => {
    const key = canonicalNfc(out);
    if (!propOwner.has(key)) propOwner.set(key, new Set());
    propOwner.get(key).add(rel);
    if (!propOuts.has(rel)) propOuts.set(rel, []);
    propOuts.get(rel).push(out);
  };
  const heldProps = [];
  // A container's state file (prop_state) is a file the tool makes, as a container's page is: read as text, with no
  // hidden text of another note excused on it, only its sealed titles (sealedOn). One the build could not write is not.
  const stateFiles = new Set();
  const madeState = (p) => {
    const state = stateFileOf(p);
    if (!state || (outputDir && (pathProblem(outputDir, p.address) || pathProblem(outputDir, state.out)))) return;
    madeFiles.add(canonicalNfc(state.out));
    stateFiles.add(canonicalNfc(state.out));
    if (!propOuts.has(p.rel)) propOuts.set(p.rel, []);
    propOuts.get(p.rel).push(state.out);
  };
  // The page each unpublished prop note would have, at its scanned output path (index.js watches links to it). Not one
  // inside a kept folder: the build writes no page there, so a file there is the GM's own.
  const heldNotePages = [];
  // The pages the tool makes for shipping props (a styled page, a container's page): read as ordinary pages, their words
  // their notes' published words. Not a prop file of their note: no hidden text of another note is excused on them.
  const madeFiles = new Set();
  const shownName = (p, source) => {
    try { return path.relative(fs.realpathSync(path.dirname(p.page.sourcePath)), source).split(path.sep).join('/'); } catch (e) { return path.basename(source); }
  };
  // The titles of 2 words or more of unpublished props that are not withheld (a withheld one is a secret name already):
  // looked for whole, as written, in the kept folders (index.js), where an old listing can outlive the build.
  const heldTitles = [];
  const usedStyles = new Map();
  const heldLinked = [];
  for (const p of props) {
    // A prop whose note the site does not publish: the title a listing would print for it is hidden text (an old props
    // page naming it). Allowed only where a container lists it sealed (sealedOn, below). Not one in the plugin's working
    // folders, whose notes are left out as above.
    if (!shownSet.has(p.page) && !inWorkingDir(p.rel)) {
      const title = propRow(p, { isShown: () => false, excludeFields, fieldOverrides }).title;
      add([title], p.rel, HELD_TITLE);
      // Its line and the fields a container's state file would give it: no listing prints them (a sealed row is its title).
      const heldFm = p.page.sourceFrontmatter || p.page.frontmatter || {};
      add(piecesOfValue([heldFm.prop_line, ...Object.values(stateFieldsOf(heldFm))]), p.rel, HELD_FIELD);
      if (!isWithheld(p.page.sourceFrontmatter || p.page.frontmatter) && wordsOf(title).length >= 2) heldTitles.push({ title, note: p.rel });
    }
    if (!shownSet.has(p.page) && p.page.outputPath && !taken.keeps(p.page.outputPath)) heldNotePages.push({ rel: p.rel, address: p.page.outputPath });
    if (!p.source) {
      // A page the build does not make is not on the site: its address is no shipping prop's. A styled page whose note
      // shows no words under ## The Text (styledPageProblem, which the build's make pass asks of the same player view; a
      // note with no body here is one its page withholds whole, '' to the build too), and a made page whose path in the
      // site folder is not a plain folder or file (props/files.js), as the build blocks them.
      const unmade = styledPageProblem(p, shownBodyOf.get(p.page) ?? '') !== null
        || Boolean(outputDir && p.address && pathProblem(outputDir, p.address));
      if (p.ships && p.address && p.made && !unmade) {
        madeFiles.add(canonicalNfc(p.address));
        if (p.style) usedStyles.set(p.style.name, p.style);
        if (!propOuts.has(p.rel)) propOuts.set(p.rel, []);
        propOuts.get(p.rel).push(p.address);
        madeState(p);
      } else if (!p.ships && p.address) {
        // A held prop the tool would make a page for (its style may not have loaded): a page at its address is stale.
        heldProps.push({ rel: p.rel, address: p.address, hash: null, size: null, byBytes: false });
      }
      continue;
    }
    if (p.ships && p.address && p.files.length) {
      madeState(p);
      for (const f of p.files) {
        if (f.made === 'state') continue;
        own(f.out, p.rel);
        // What the cut takes out of a page or SVG: hidden text of the note, if it reaches the site. A hidden sentence the
        // same file also shows players (a GM's credits line beside the one players got) is on that page anyway: not hidden.
        if (!f.cut || !bytesOf(f)) continue;
        const cut = cutHtml(textOf(bytesOf(f)).text);
        const shownWords = ` ${wordsOf(fileText(f.out, cut.text)).join(' ')} `;
        for (const run of cut.cut) {
          add(piecesOfHtml(run).filter((t) => !shownWords.includes(` ${wordsOf(t).join(' ')} `)), p.rel, `a hidden part of its prop file (${shownName(p, f.source)})`);
        }
      }
      for (const out of p.shared) own(out, p.rel);
      continue;
    }
    // A prop that does not ship: its whole file is hidden, and so is any file at its address or with its bytes.
    const verdict = verdicts.get(p.page);
    const fm = p.page.sourceFrontmatter || p.page.frontmatter;
    const why = p.ships ? 'its file is not copied (PROP_NOT_COPIED)'
      : publishedSet.has(p.page) && publishMode(fm) === 'stub' ? 'publish: stub'
        : verdict && verdict.player ? verdict.player.reason : 'not on the site';
    let bytes;
    // A prop file that cannot be read stops the check, as a note does: its text could be anywhere on the site.
    try { bytes = fs.readFileSync(p.source); } catch (e) { throw new Error(`Leak check: the prop file of ${p.rel} could not be read (${e.message}), so its text cannot be checked. Fix the file and deploy again.`); }
    // A file with words is found by them; one with none (a map SVG of lines alone), or that is not text, by its bytes.
    const isText = TEXT_EXT.has(path.extname(p.source).toLowerCase());
    const texts = isText ? piecesOfHtml(textOf(bytes).text) : [];
    if (isText) add(texts, p.rel, `unpublished prop: ${why}`);
    // An empty file holds no secret (and every site has an empty .nojekyll).
    heldProps.push({ rel: p.rel, address: p.address, hash: p.hash, size: bytes.length, byBytes: bytes.length > 0 && !texts.some((x) => wordsOf(x).length >= MIN_WORDS) });
    // A file its page links that cannot be read stops the check, as the prop file does: a copy of it could be anywhere.
    const unread = (p.heldUnread || [])[0];
    if (unread) throw new Error(`Leak check: the file "${unread.link}" that the prop file of ${p.rel} links could not be read (${unread.error}), so a copy of it cannot be found. Fix the file and deploy again.`);
    // The files its page links (its stylesheet, its pictures, its Keeper parts' too), known by their bytes in a kept
    // folder (index.js). Not a font: a typeface is no secret. Not an empty file.
    for (const f of p.heldLinked || []) {
      const linkedBytes = bytesOf(f);
      if (!linkedBytes || !linkedBytes.length || FONT_EXTS.has(path.extname(f.out).toLowerCase())) continue;
      heldLinked.push({ rel: p.rel, address: null, hash: sha1(linkedBytes), size: linkedBytes.length, byBytes: true, linked: true });
    }
  }
  // Excused where the built site already shows the same bytes (index.js propUnrevealed).
  heldProps.push(...heldLinked);

  // The words a style's layout (and its sheet) writes around every page made with it are the build's own, on the site
  // for players: already visible, as a published page's words are. Only a style a page on this site is made with.
  for (const style of usedStyles.values()) {
    for (const template of [style.layout, style.sheet]) {
      visible.push(...piecesOfHtml(String(template || '').replace(/\{\{\{?[^{}]*\}?\}\}/g, '\n')));
    }
  }

  // Where a container lists an item the players have not found by its title alone: that title's words, on that
  // container's page and on the props page, are no finding, whichever hidden note also says them (a prep note's list of
  // props to plant): the page prints those words and no more (index.js), and so does its state file. Never a withheld
  // item's title (containerItems lists none).
  const sealedOn = new Map();
  for (const [address, titles] of sealedTitlesOn(listed, collection && collection.address)) {
    sealedOn.set(canonicalNfc(address), new Set([...titles.values()].map((title) => wordsOf(title).join(' '))));
  }

  // The Keeper's pictures (keeper-pictures.js), from every note of the vault and what the player site shows: a page that
  // shows one is a finding (index.js keeperPictureFindings). A note the page scan leaves out (a folder the site never
  // maps or always hides) comes from the vault's note scan (scanAllNotes, which keeps a map's fields and body and a
  // named note's aliases): a Keeper map is most often one of them. Only a map's body is kept; the rest count by their
  // path and names.
  const isMapFm = (fm) => String((fm || {}).doc_type || '').trim().toLowerCase() === 'map';
  const keeperNotes = corpus.map((p) => {
    const frontmatter = p.sourceFrontmatter || p.frontmatter || {};
    return { rel: canonicalNfc(relOf(p)), frontmatter, markdown: isMapFm(frontmatter) ? p.markdown : '' };
  });
  const scannedRels = new Set(keeperNotes.map((n) => n.rel));
  for (const note of notes) {
    const rel = canonicalNfc(String(note.vaultPath).replace(/\\/g, '/') + '.md');
    if (scannedRels.has(rel)) continue;
    const frontmatter = note.frontmatter || {};
    keeperNotes.push({ rel, frontmatter, markdown: isMapFm(frontmatter) ? String(note.body || '') : '' });
  }
  // A GM map from before 1.14.0 (named `X (GM)`, with neither `player_version` nor a `keeper_overlay` key) refuses the
  // build: only `player_version` pairs a map now, and the update writes it. This is how a vault not yet updated fails
  // closed (the update gives every `(GM)` map a `keeper_overlay`); it pairs nothing.
  const legacy = keeperNotes.filter((n) => isMapFm(n.frontmatter) && gmNamed(n.rel, n.frontmatter)
    && !n.frontmatter.player_version && !Object.prototype.hasOwnProperty.call(n.frontmatter, 'keeper_overlay'));
  if (legacy.length) {
    // The update leaves a record copy alone (an archived note, a QA report, a Midwife draft: migrate_vault.py
    // is_record_copy), so for one of those the fix is by hand.
    const recordCopy = (rel) => ['_QA', '_archive', '_midwife'].includes(rel.split('/')[0]) && rel.includes('/');
    throw new Error(legacy.map((n) => (recordCopy(n.rel)
      ? `${n.rel} looks like a GM map from before 1.14.0, and the update leaves this folder alone: set \`keeper_overlay: false\` in it by hand (its pictures stay the Keeper's) before building`
      : `${n.rel} looks like a GM map from before 1.14.0; run the update (\`gma migrate\`) before building`)).join('\n'));
  }
  const keeper = keeperPictures({
    notes: keeperNotes, shown: (rel) => shownRels.has(rel), rules: { excludeSections, excludeCallouts, excludeFields, fieldOverrides },
  });
  for (const w of keeper.warnings) warnings.push(`Leak check: ${w}.`);
  // The banners the player site shows, at their source (a banner's picture may be pasted in as SVG, or re-encoded under
  // images/banners/, so its address says nothing): each published page's `banner:` (and its link), the default page
  // banner, each section's banner (its setting or its folder's _banner file) and the landing banner. Each is
  // { page, setting, name }: the page whose `banner:` names the picture, or the setting that does, and the picture's
  // file name, which keeperPictureFindings (index.js) looks up.
  const bannerUses = [];
  // A setting's banner file as the build finds it (build.js bannerFile): a path that leads to a file in the vault, or a
  // bare name that is no file at the vault's top, the attachment of that name. A path that leads nowhere is shown as
  // nothing, so it names no picture here.
  const vaultRoot = path.resolve(vaultPath);
  const settingFile = (value) => {
    const v = String(value);
    if (!v.includes('/') && !fs.existsSync(path.resolve(vaultRoot, v)) && playerImages[canonicalNfc(v)]) return path.basename(v);
    const full = path.resolve(vaultRoot, v);
    return full.startsWith(vaultRoot + path.sep) && fs.existsSync(full) && fs.statSync(full).isFile() ? path.basename(v) : null;
  };
  const bannerNames = (raw) => {
    let v = raw;
    while (Array.isArray(v) && v.length === 1) v = v[0];
    if (Array.isArray(v) && v.length === 0) return [];
    const entry = normalizeEntry(Array.isArray(v) ? null : v);
    // A link is placed only with a banner whose picture is found (build.js placeBanner returns before it otherwise).
    const file = (x) => settingFile(String(x).replace(/\\/g, '/'));
    const image = entry && entry.image ? file(entry.image) : null;
    return image ? [image, entry.link ? file(entry.link) : null].filter(Boolean) : [];
  };
  // A page's own `banner:`, as the build shows it (build.js pageBannerHtml): its picture must be an attachment, a
  // name with a folder must lead to that attachment; else the page shows the site's banner (above) or none. Its link is
  // a picture only when the banner is one.
  const pageBannerNames = (raw) => {
    const entry = normalizeEntry(oneBanner(raw));
    const found = entry && bannerAttachment(entry.image, playerImages, attachmentsFolder, scannedRel);
    if (!found || found.why) return [];
    const out = [found.name];
    const linkFound = entry.link && bannerAttachment(entry.link, playerImages, attachmentsFolder, scannedRel);
    if (linkFound && !linkFound.why) out.push(linkFound.name);
    return out;
  };
  // The site's default page banner is shown only by a page with no usable banner of its own (build.js pageBannerHtml):
  // none set, or one that names no attachment; `banner: false` shows none.
  let defaultBannerUsed = false;
  for (const page of published) {
    const fm = publishedFrontmatter(page.sourceFrontmatter || page.frontmatter || {}, excludeFields, fieldOverrides[relOf(page)] || {});
    if (!page.outputPath) continue;
    if (fm.banner) for (const name of pageBannerNames(fm.banner)) bannerUses.push({ page: page.outputPath, setting: null, name });
    if (fm.banner === false) continue;
    if (!fm.banner || pageBannerNames(fm.banner).length === 0) defaultBannerUsed = true;
  }
  if (defaultBannerUsed) for (const name of bannerNames(playerConfig.page_banner)) bannerUses.push({ page: null, setting: 'player_site.theme.page_banner', name });
  for (const dir of Object.keys(DIR_LABELS)) {
    const configured = normalizeEntry((playerConfig.banners || {})[dir]);
    const entry = resolveBanner(dir, { vaultPath, folderMap: config.folderMap, banners: playerConfig.banners });
    if (!entry) continue;
    const setting = configured ? `player_site.lists.banners.${dir}` : `the section banner file ${entry.image}`;
    for (const name of bannerNames(entry)) bannerUses.push({ page: null, setting, name });
  }
  // The Dead End props page's cover (player_site.props.cover): a picture, copied under images/banners/props/ (a
  // [[wikilink]] names a prop, no picture).
  const propsCover = ((playerConfig.props || {}).cover || '').toString().trim();
  // the build finds it by its vault path alone (build.js resolveVaultAsset), no attachment of that name
  const coverFull = propsCover && !/^\[\[/.test(propsCover) ? path.resolve(vaultRoot, propsCover) : null;
  if (coverFull && coverFull.startsWith(vaultRoot + path.sep) && fs.existsSync(coverFull) && fs.statSync(coverFull).isFile()) {
    bannerUses.push({ page: null, setting: 'player_site.props.cover', what: 'props cover', name: path.basename(coverFull) });
  }
  const landing = ((playerConfig.landing || {}).banner || {}).image;
  if (landing) for (const name of bannerNames(landing)) bannerUses.push({ page: null, setting: 'player_site.landing.banner.image', name });

  // Every attachment, the hidden folders' too: a Keeper picture's bytes, found wherever a copy of it lands on the site.
  const allImages = scanAttachments(Object.assign({}, config, { vaultPath, excludeDirs: [] }));
  // The interactive maps (`.html`) of the vault, hidden folders' too: a GM half's page is a Keeper file, found by its bytes.
  // A name two files share (one in a hidden folder the build never sees, say) keeps every file: each is a Keeper candidate.
  const mapPages = withPathNamedPages(scanAttachments(Object.assign({}, config, { vaultPath, excludeDirs: [] }), undefined, MAP_PAGE, { keepClashes: true }), vaultPath,
    notes.map((n) => ({ frontmatter: n.frontmatter || {}, markdown: n.body || '' })), { keepClashes: true });
  // Each published page's note and the pictures its `portrait:` names, by the page's address: what a finding on it says
  // to change.
  const noteOfPage = new Map();
  for (const page of published) {
    if (!page.outputPath) continue;
    const portrait = (page.sourceFrontmatter || page.frontmatter || {}).portrait;
    const portraits = (Array.isArray(portrait) ? portrait : [portrait]).filter((x) => typeof x === 'string').map((x) => path.posix.basename(refTarget(x).replace(/\\/g, '/')));
    noteOfPage.set(addressKeyOf(page.outputPath), { rel: canonicalNfc(relOf(page)), portraits });
  }

  // A note's outputs: its page, then its prop's files.
  const outOf = (rel) => [outputOf.get(rel), ...(propOuts.get(rel) || [])].filter(Boolean);
  // The GM's own pages (player_site.own_pages, #850): the build moves each to its kept copy and frames it at its
  // address. A copy's address, by the copy.
  const { ownFileOf } = require('../templates/own-page');
  const ownCopies = new Map((playerConfig.own_pages || []).map((address) => [canonicalNfc(ownFileOf(address)), canonicalNfc(address)]));
  return {
    vaultPath, siteDir, keptBy, neverShow, ownCopies, keeper, playerImages, allImages, mapPages, noteOfPage, bannerUses, campaignImage: (playerConfig.theme || {}).campaign_image || null, images: playerConfig.images, pieces, visible, warnings, notes, published, publishedRels, linkMap, outOf,
    propOwner, propFiles: new Set(propOwner.keys()), madeFiles, stateFiles, heldProps, heldNotePages, heldTitles, plannedTitles, sealedOn,
    keeps: (rel) => taken.keeps(rel),
    // The path the site is served under ('/', or '/campaign/' on a project site): a rooted link is read below it.
    sitePath: sitePathOf(config.siteUrl),
    collectionAddress: collection && collection.address ? canonicalNfc(collection.address) : null,
    // An address the site itself fills (a page, a file it needs, a tool folder): a held prop there is not what is there.
    siteTakes: (address) => Boolean(taken.has(address, { explicit: true })),
  };
}

module.exports = { collectHidden, HELD_TITLE };
