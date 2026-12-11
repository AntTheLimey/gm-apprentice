'use strict';
// The leak gate (#293): the finished player site, after every build step, read for hidden text and secret names.
// It writes nothing. deploy refuses on a finding; `leaks` lists, checks, accepts and prunes.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { performance } = require('perf_hooks');
const { loadPublishList } = require('../manifest');
const { collectHidden, HELD_TITLE } = require('./collect');
const { foldQuotes } = require('../note-faults');
const { createMatcher, readOutput, listFiles, stateFileText } = require('./match');
const { nameFindings, neverShowFindings } = require('./names');
const { wordsOf, nameSet, onlyNames } = require('./text');
const { isSettledHeading, settledHeadingGone } = require('../settled-headings');
const { isAcceptedTie } = require('../accepted-ties');
const { indexTexts } = require('./index-text');
const { addressKey } = require('../props/address');
const { canonicalNfc } = require('../unicode');
const { decodeEntities } = require('../templates/gurps/tables');
const { cssRefs } = require('../props/links');
const { resolveImageConfig, OPTIMIZABLE_EXT } = require('../image-optimize');

const findingId = (page, text) => crypto.createHash('sha1').update(`${page}\n${text}`).digest('hex').slice(0, 6);
const keyOf = (page, text) => `${page}\n${text}`;
// A file a visitor opens as a page. A search index entry is named after its index file and its page's address
// ("search-index.json#npcs/ada.html"): a data file, as the index is.
const isPage = (rel) => /\.html?$/i.test(rel) && !rel.includes('#');
// A never-show word is its own rule: a finding of it, and an acceptance of it, never stand for another rule's on the
// same page and text (an older accepted withheld name must not let a newly listed word through).
const NEVER_NOTE = 'player_site.never_show';
const findingKey = (f) => (f.code === 'NEVER_SHOW' ? `never\n${keyOf(f.page, f.text)}` : keyOf(f.page, f.text));
const acceptedKey = (a) => (a.note === NEVER_NOTE ? `never\n${keyOf(a.page, a.text)}` : keyOf(a.page, a.text));
const byPageText = (a, b) => (a.page < b.page ? -1 : a.page > b.page ? 1 : a.text < b.text ? -1 : a.text > b.text ? 1 : 0);

// A file of a prop the site does not publish: one at the prop's address (unless a shipping prop or the site itself has
// it), or any other file with the bytes of the prop file (a PDF, a picture, a word-less SVG copied by hand), or a file
// in a kept folder with the bytes of a file its page links (its stylesheet, its pictures). A prop file with words is
// found by its text. And a page, SVG or
// stylesheet that links that address, or the page its note would have (an old listing left in a kept folder, however
// short the prop's title): no page the site builds links either.
const UNREVEALED = 'the prop file of a note the site does not publish';
const UNREVEALED_LINKED = 'a file the prop page of a note the site does not publish links';
const LINK_ATTR = /\s(?:href|src|xlink:href|data|poster)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/gi;
const SRCSET_ATTR = /\s(?:srcset|imagesrcset)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/gi;
const STYLE_ATTR = /\sstyle\s*=\s*(?:"([^"]*)"|'([^']*)')/gi;
const STYLE_BLOCK = /<style\b[^>]*>([\s\S]*?)<\/style\s*>/gi;
const EXTERNAL = /^(?:[a-z][a-z0-9+.-]*:|\/\/)/i;
// The files whose links are read: a page or SVG, and a stylesheet.
const MARKUP_PAGE = new Set(['.html', '.htm', '.svg']);
const LINKING = new Set([...MARKUP_PAGE, '.css']);
// The site addresses a page, SVG or stylesheet at `rel` links: each href or src, each srcset candidate, each CSS url()
// (in a style attribute, a <style> block or a stylesheet) and @import, read relative to the file, without its query or
// anchor. A rooted link is read from the site's top: on a project site (served under `sitePath`, '/campaign/') that
// path is taken off first.
function linkedAddresses(rel, raw, sitePath = '/') {
  const values = [];
  const attr = (m) => decodeEntities(m[1] ?? m[2] ?? m[3] ?? '');
  if (path.posix.extname(rel).toLowerCase() === '.css') values.push(...cssRefs(raw));
  else {
    for (const m of raw.matchAll(LINK_ATTR)) values.push(attr(m));
    for (const m of raw.matchAll(SRCSET_ATTR)) {
      for (const cand of attr(m).split(',')) values.push(cand.trim().split(/\s+/)[0]);
    }
    for (const m of raw.matchAll(STYLE_ATTR)) values.push(...cssRefs(attr(m)));
    for (const m of raw.matchAll(STYLE_BLOCK)) values.push(...cssRefs(m[1]));
  }
  const out = [];
  for (const value of values) {
    let v = String(value || '').trim().replace(/[?#].*$/, '');
    if (!v || EXTERNAL.test(v)) continue;
    try { v = decodeURIComponent(v); } catch (e) { /* as written */ }
    let joined;
    if (v.startsWith('/')) joined = path.posix.normalize(sitePath !== '/' && v.startsWith(sitePath) ? v.slice(sitePath.length) : v.slice(1));
    else joined = path.posix.join(path.posix.dirname(rel), v);
    if (joined && joined !== '.' && !joined.startsWith('..')) out.push(joined);
  }
  return out;
}
function propUnrevealed({ outputDir, hidden, files }) {
  const found = [];
  if (!hidden.heldProps.length && !hidden.heldNotePages.length) return found;
  const shipped = new Set([...hidden.propFiles, ...hidden.madeFiles].map(addressKey));
  const atAddress = new Map();
  for (const h of hidden.heldProps) {
    if (h.address && !shipped.has(addressKey(h.address)) && !hidden.siteTakes(h.address) && !atAddress.has(addressKey(h.address))) atAddress.set(addressKey(h.address), h);
  }
  // The page an unpublished prop note would have: the build never links a page it does not publish, so a link there
  // (an old listing's row of a plain prop) is its prop shown. Only a link: a file there is read by its text.
  const linkedOnly = new Map(atAddress);
  for (const h of hidden.heldNotePages) {
    const key = addressKey(h.address);
    if (!shipped.has(key) && !hidden.siteTakes(h.address) && !linkedOnly.has(key)) linkedOnly.set(key, h);
  }
  const bySize = new Map();
  for (const h of hidden.heldProps) {
    // A page the tool would make has no bytes to know it by: only its address is watched. A prop file with words is
    // found by them (collect.js byBytes).
    if (!h.byBytes) continue;
    if (!bySize.has(h.size)) bySize.set(h.size, []);
    bySize.get(h.size).push(h);
  }
  const add = (page, h) => {
    const text = wordsOf(h.rel).join(' ');
    found.push({ id: findingId(page, text), kind: 'name', code: 'PROP_UNREVEALED', page, text, shown: page, note: h.rel, reason: h.linked ? UNREVEALED_LINKED : UNREVEALED });
  };
  if (linkedOnly.size) {
    for (const file of files) {
      if (!LINKING.has(file.ext)) continue;
      for (const address of linkedAddresses(file.rel, file.raw, hidden.sitePath)) {
        const at = linkedOnly.get(addressKey(address));
        if (at) add(file.rel, at);
      }
    }
  }
  // A file a held page links is watched only in a kept folder: the build empties the rest of the site folder and writes
  // its own files there (a shipping prop's, a style's, the pictures a published page shows, banners). Bytes the build
  // put on the site are shown to players already, as text a published page says is: a kept copy of them is no finding
  // (a stylesheet or letterhead reused across props).
  const onSite = new Set();
  const keptHits = [];
  for (const rel of listFiles(outputDir)) {
    const shipped = hidden.propFiles.has(canonicalNfc(rel));
    if (!shipped) {
      const at = atAddress.get(addressKey(rel));
      if (at) { add(rel, at); continue; }
    }
    if (!bySize.size) continue;
    const kept = !shipped && hidden.keeps(rel);
    const full = path.join(outputDir, ...rel.split('/'));
    let size;
    try { size = fs.statSync(full).size; } catch (e) { continue; }
    const same = bySize.get(size);
    if (!same) continue;
    const hash = crypto.createHash('sha1').update(fs.readFileSync(full)).digest('hex');
    if (!kept) for (const x of same) if (x.linked && x.hash === hash) onSite.add(hash);
    if (shipped) continue;
    const h = same.find((x) => x.hash === hash && !x.linked);
    if (h) { add(rel, h); continue; }
    if (kept) {
      const l = same.find((x) => x.hash === hash && x.linked);
      if (l) keptHits.push([rel, l]);
    }
  }
  for (const [rel, h] of keptHits) if (!onSite.has(h.hash)) add(rel, h);
  return found;
}

// A Keeper picture on the player site (#996, keeper-pictures.js): each page, SVG or stylesheet that shows one (an img
// src, a srcset, a CSS url(), a link) is a finding, named by the page, the picture and the Keeper map it belongs to. A
// copy of it that no such file links (a data file names it, a hand copy) is a finding of the file itself. A Keeper plate
// inside GM Notes or a gm-only block is stripped before the page is written, so it is no finding.
// The build keeps no record of where it copied each file, so a picture is looked for at every address it can have:
//   - images/<its path under the attachments folder>, as the build copies an attachment, and the same path re-encoded
//     to the image format when the build optimizes it (image-optimize.js; not when another attachment has that name);
//   - images/<its file name>, re-encoded the same way, when it is player_site.theme.campaign_image (build.js copies the
//     campaign image there);
//   - any file on the site with its bytes (a banner, a kept folder, a step after the build).
const KEEPER_PICTURE = 'a Keeper picture';
// What to change, for each shape of finding (leak-findings.md says the same to the GM).
function keeperFix({ why, page, pageNote, name, campaignImage, portraitOwners = [] }) {
  if (!page) return 'nothing on the site links this copy: find what puts the file there (player_site.theme.campaign_image, a banner, a kept folder, an after_build step) and stop it';
  if (pageNote && pageNote.rel === why.note) return 'the Keeper map itself is on the publish list: take it off the list';
  if (why.samePlate && pageNote && pageNote.rel === why.twin) return "both halves of the pair show the same plate: give the player map its own picture (its portrait: names the Keeper's)";
  if (pageNote && pageNote.portraits.includes(name)) return `it is the portrait: of ${pageNote.rel}: replace or clear that portrait`;
  if (!pageNote) {
    // A listing (a folder's index, the landing page) prints a published note's portrait on its card.
    const owner = [...portraitOwners].find((n) => n.portraits.includes(name));
    if (owner) return `it is the portrait: of ${owner.rel}, shown on its card here: replace or clear that portrait`;
    return campaignImage && path.posix.basename(String(campaignImage)) === name ? 'it is player_site.theme.campaign_image: choose another picture'
      : 'find what puts it on this page (a theme setting, a step after the build) and stop it';
  }
  if (why.kind === 'pair') return `point the embed at the player map's picture (${why.twin}), or move it into GM Notes or a gm-only block`;
  if (why.kind === 'overlay') return "move the embed into GM Notes or a gm-only block: the map is a Keeper overlay (keeper_overlay: true)";
  if (why.kind === 'gm-only') return 'the map is named "(GM)" and has no player map: move the embed into GM Notes or a gm-only block';
  if (why.kind === 'version') return "point the embed at the player map's picture, or move it into GM Notes or a gm-only block; the map's player_version names no player map";
  return 'move the embed into GM Notes or a gm-only block, publish the map if the players have it, or accept it';
}
function keeperPictureFindings({ outputDir, hidden, files, images }) {
  const found = [];
  const keeper = hidden.keeper;
  if (!keeper.pictures.length) return found;
  const atAddress = new Map();
  const put = (address, name) => { if (!atAddress.has(addressKey(address))) atAddress.set(addressKey(address), { address, name }); };
  const taken = new Set(Object.values(hidden.playerImages).map((e) => String(e.relPath).toLowerCase()));
  const encoded = (rel) => (images.optimize && OPTIMIZABLE_EXT.test(rel) ? rel.replace(OPTIMIZABLE_EXT, `.${images.format}`) : null);
  const both = (rel, name) => {
    put(`images/${rel}`, name);
    const enc = encoded(rel);
    if (enc && !taken.has(enc.toLowerCase())) put(`images/${enc}`, name);
  };
  for (const name of keeper.pictures) {
    const entry = hidden.playerImages[name] || (hidden.mapPages || {})[name];
    // a clashed map page name: every file it could be
    if (entry) for (const e of entry.all || [entry]) both(e.relPath, name);
  }
  const ci = hidden.campaignImage;
  if (ci && !EXTERNAL.test(String(ci)) && keeper.has(String(ci))) both(path.posix.basename(String(ci).replace(/\\/g, '/')), path.posix.basename(String(ci).replace(/\\/g, '/')));
  // By bytes: each Keeper picture's file, wherever the site has a copy of it.
  const bySize = new Map();
  for (const name of keeper.pictures) {
    const entry = hidden.allImages[name] || (hidden.mapPages || {})[name] || hidden.playerImages[name];
    if (!entry) continue;
    for (const e of entry.all || [entry]) {
      let size;
      try { size = fs.statSync(e.sourcePath).size; } catch (err) { continue; }
      if (!size) continue;
      if (!bySize.has(size)) bySize.set(size, []);
      bySize.get(size).push({ name, source: e.sourcePath, hash: null });
    }
  }
  const sha = (file) => crypto.createHash('sha1').update(fs.readFileSync(file)).digest('hex');
  if (bySize.size) {
    for (const rel of listFiles(outputDir)) {
      let size;
      try { size = fs.statSync(path.join(outputDir, ...rel.split('/'))).size; } catch (e) { continue; }
      const same = bySize.get(size);
      if (!same) continue;
      const hash = sha(path.join(outputDir, ...rel.split('/')));
      for (const x of same) {
        if (x.hash === null) { try { x.hash = sha(x.source); } catch (e) { x.hash = ''; } }
        if (x.hash === hash) { put(rel, x.name); break; }
      }
    }
  }
  // A banner, found at its source (collect.js bannerUses): a page whose `banner:` names a Keeper picture, or a banner
  // setting that does. Its address can say nothing (an SVG banner is pasted into the page; a picture banner is copied
  // under images/banners/, re-encoded when the site optimizes pictures).
  const bannerSaid = new Set();
  for (const use of hidden.bannerUses || []) {
    if (!keeper.has(use.name)) continue;
    const page = use.page || use.setting;
    if (bannerSaid.has(`${page}\n${use.name}`)) continue;
    bannerSaid.add(`${page}\n${use.name}`);
    const why = keeper.why(use.name);
    const fix = use.page ? "it is the page's banner: choose another picture or remove the banner"
      : `it is the site's ${use.what || 'banner'} setting ${use.setting}: choose another picture`;
    found.push({
      id: findingId(page, use.name), kind: 'picture', code: 'KEEPER_PICTURE', page, text: use.name, shown: use.name, note: why.note,
      reason: `${KEEPER_PICTURE}, ${why.reason}; ${fix}`,
    });
  }
  if (!atAddress.size) return found;
  // A banner's copy under images/banners/ (and every page that links it) is the banner finding above, said once
  const saidAtSource = new Set((hidden.bannerUses || []).filter((u) => keeper.has(u.name)).map((u) => canonicalNfc(u.name).toLowerCase()));
  const bannerCopy = (k) => /^images\/banners\//i.test(k.address) && saidAtSource.has(canonicalNfc(path.posix.basename(k.address)).toLowerCase());
  const add = (page, k, linked) => {
    if (bannerCopy(k)) return;
    const why = keeper.why(k.name);
    const pageNote = linked ? hidden.noteOfPage.get(addressKey(page)) : null;
    const fix = keeperFix({ why, page: linked ? page : null, pageNote, name: k.name, campaignImage: hidden.campaignImage, portraitOwners: hidden.noteOfPage.values() });
    found.push({
      id: findingId(page, k.address), kind: 'picture', code: 'KEEPER_PICTURE', page, text: k.address, shown: k.address, note: why.note,
      reason: `${KEEPER_PICTURE}, ${why.reason}; ${fix}`,
    });
  };
  const linked = new Set();
  for (const file of files) {
    if (!LINKING.has(file.ext)) continue;
    const seen = new Set();
    for (const address of linkedAddresses(file.rel, file.raw, hidden.sitePath)) {
      const key = addressKey(address);
      const k = atAddress.get(key);
      if (!k || seen.has(key)) continue;
      seen.add(key);
      linked.add(key);
      add(file.rel, k, true);
    }
  }
  for (const rel of listFiles(outputDir)) {
    const key = addressKey(rel);
    const k = atAddress.get(key);
    if (k && !linked.has(key)) add(rel, k, false);
  }
  return found;
}

// An unpublished prop's title in a kept folder (an old listing the build no longer cleans): looked for as a whole phrase,
// as written, so a title of two or three words, too short to be hidden text, still counts there. One word is not looked
// for (too common to tell). A listing's own sealed title stays allowed (sealedOn). A title the player site's own text
// already says is no secret, by the rule a hidden piece is (`visible`, as words), and a page this build writes (a prop's
// file, a page it makes, the props page) is not read here: the GM cannot clear a finding there by editing it.
const NOT_WORD = '(?<![\\p{L}\\p{N}])';
const NOT_WORD_AFTER = '(?![\\p{L}\\p{N}])';
const escapeRe = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
function heldTitleFindings({ files, hidden }) {
  const found = [];
  if (!hidden.heldTitles.length) return found;
  const shown = hidden.visible.map((text) => ` ${wordsOf(text).join(' ')} `);
  const titles = hidden.heldTitles.map((h) => ({
    ...h,
    text: wordsOf(h.title).join(' '),
    re: new RegExp(NOT_WORD + foldQuotes(h.title).trim().split(/\s+/).map(escapeRe).join('\\s+') + NOT_WORD_AFTER, 'u'),
  })).filter((t) => !shown.some((run) => run.includes(` ${t.text} `)));
  if (!titles.length) return found;
  const built = (rel) => {
    const key = canonicalNfc(rel);
    return hidden.madeFiles.has(key) || hidden.propFiles.has(key) || (hidden.collectionAddress !== null && addressKey(key) === addressKey(hidden.collectionAddress));
  };
  for (const file of files) {
    if (!hidden.keeps(file.rel) || built(file.rel)) continue;
    const sealed = hidden.sealedOn.get(canonicalNfc(file.rel));
    const text = foldQuotes(file.text || '');
    for (const t of titles) {
      if (sealed && sealed.has(t.text)) continue;
      const m = t.re.exec(text);
      if (!m) continue;
      found.push({ id: findingId(file.rel, t.text), kind: 'text', code: 'HIDDEN_TEXT', page: file.rel, text: t.text, shown: m[0].replace(/\s+/g, ' '), note: t.note, reason: HELD_TITLE });
    }
  }
  return found;
}

// A planned chapter's title (collect.js plannedTitles) printed on any page: a chapter that shows nowhere, named. Not a
// title the site prints anyway (another note's words, a public name).
const PLANNED_TITLE = 'the title of a planned chapter, which the player site does not show';
function plannedTitleFindings({ files, hidden }) {
  const found = [];
  if (!(hidden.plannedTitles || []).length) return found;
  const shown = hidden.visible.map((text) => ` ${wordsOf(text).join(' ')} `);
  const titles = hidden.plannedTitles.map((h) => ({ ...h, text: wordsOf(h.title).join(' ') }))
    .filter((t) => !shown.some((run) => run.includes(` ${t.text} `)));
  for (const file of files) {
    const words = ` ${wordsOf(file.text || '').join(' ')} `;
    for (const t of titles) {
      if (!words.includes(` ${t.text} `)) continue;
      found.push({ id: findingId(file.rel, t.text), kind: 'text', code: 'HIDDEN_TEXT', page: file.rel, text: t.text, shown: t.title, note: t.note, reason: PLANNED_TITLE });
    }
  }
  return found;
}

function runLeakGate({ configPath, outputDir }) {
  const start = performance.now();
  const done = (r) => ({ skipped: null, missing: false, findings: [], unneeded: [], warnings: [], files: 0, ...r, seconds: (performance.now() - start) / 1000 });
  const hidden = collectHidden({ configPath, outputDir });
  if (hidden.keptBy === 'player' && hidden.neverShow.length === 0) {
    return done({ skipped: 'The leak check is skipped: this vault is kept by a player (vault.kept_by: player), so it holds nothing hidden.' });
  }
  if (!fs.existsSync(outputDir)) return done({ missing: true });

  // A hidden piece the player site's own text also says is not hidden (the GM wrote it in both places).
  // So is one that is only the site's public names (see onlyNames).
  const names = nameSet([...Object.keys(hidden.linkMap), ...hidden.published.map((p) => p.displayTitle || '')]);
  const pieces = hidden.pieces.filter((p) => !onlyNames(p.words, names));
  const all = createMatcher(pieces);
  const alsoVisible = new Set();
  for (const text of hidden.visible) for (const hit of all.scan(wordsOf(text))) alsoVisible.add(hit.piece);
  const looked = pieces.filter((p) => !alsoVisible.has(p));
  const matcher = createMatcher(looked);

  const files = readOutput(outputDir);
  // A container's state file is read as the data it holds (match.js stateFileText).
  for (const file of files) {
    if (!hidden.stateFiles.has(canonicalNfc(file.rel))) continue;
    file.text = stateFileText(file.raw);
    file.words = wordsOf(file.text);
  }
  const raw = new Map();
  for (const file of files) {
    // A shipping prop's own file is its note's published form: another note's hidden text there is the prop's (a letter
    // a scene quotes), its own note's hidden text is a leak as anywhere.
    const owners = hidden.propOwner.get(canonicalNfc(file.rel));
    // A listing (a container's page, the props page) prints the title of an item the players have not found: those
    // words, and any hidden piece whose words run wholly inside them, are no finding there. Titles and pieces are both
    // words joined by single spaces, so a padded `includes` matches whole words in order, never part of a word.
    const titles = hidden.sealedOn.get(canonicalNfc(file.rel));
    const sealed = titles && [...titles].map((t) => ` ${t} `);
    for (const { piece } of matcher.scan(file.words)) {
      if (owners !== undefined && !owners.has(piece.note)) continue;
      if (sealed && sealed.some((t) => t.includes(` ${piece.text} `))) continue;
      const key = keyOf(file.rel, piece.text);
      if (raw.has(key)) continue;
      raw.set(key, { id: findingId(file.rel, piece.text), kind: 'text', code: 'HIDDEN_TEXT', page: file.rel, text: piece.text, shown: piece.shown, note: piece.note, reason: piece.reason });
    }
  }
  const warnings = [...(hidden.warnings || [])];
  // A text file that still has NUL characters once decoded (match.js reads UTF-16 with no byte-order mark when its NULs
  // show it) may run words together: what it found stands, and the GM is told words may be missed.
  for (const file of files) {
    if (file.raw.includes('\u0000')) {
      warnings.push(`Leak check: ${file.rel} has NUL characters that no text encoding explains, so words in it may be missed. Save it as UTF-8.`);
    }
  }
  // The search index holds its entries' text as single terms, in no order: read as the build kept it, sentence by sentence,
  // entry by entry, each text of an entry on its own (index-text.js).
  for (const { file, entries } of indexTexts({ files, siteDir: hidden.siteDir, warnings })) {
    for (const { href, texts } of entries) {
      const page = `${file.rel}#${href}`;
      for (const text of texts) {
        for (const { piece } of matcher.scan(wordsOf(text))) {
          const key = keyOf(page, piece.text);
          if (raw.has(key)) continue;
          raw.set(key, { id: findingId(page, piece.text), kind: 'text', code: 'HIDDEN_TEXT', page, text: piece.text, shown: piece.shown, note: piece.note, reason: piece.reason });
        }
      }
    }
  }
  // The name checks add theirs here, before the accepted list is applied.
  for (const f of nameFindings({ files, allFiles: listFiles(outputDir), hidden, findingId })) {
    const key = keyOf(f.page, f.text);
    if (!raw.has(key)) raw.set(key, f);
  }
  for (const f of propUnrevealed({ outputDir, hidden, files })) {
    const key = keyOf(f.page, f.text);
    if (!raw.has(key)) raw.set(key, f);
  }
  for (const f of keeperPictureFindings({ outputDir, hidden, files, images: resolveImageConfig(hidden.images || {}) })) {
    const key = keyOf(f.page, f.text);
    if (!raw.has(key)) raw.set(key, f);
  }
  // A page already found for a prop (its link, or its title as hidden text) is told once.
  const toldFor = new Set([...raw.values()].map((f) => `${f.page}\n${f.note}`));
  for (const f of heldTitleFindings({ files, hidden })) {
    const key = keyOf(f.page, f.text);
    if (!raw.has(key) && !toldFor.has(`${f.page}\n${f.note}`)) raw.set(key, f);
  }
  for (const f of plannedTitleFindings({ files, hidden })) {
    const key = keyOf(f.page, f.text);
    if (!raw.has(key)) raw.set(key, f);
  }
  for (const f of neverShowFindings({ files, allFiles: listFiles(outputDir), words: hidden.neverShow, findingId, published: hidden.published })) {
    const key = findingKey(f);
    if (!raw.has(key)) raw.set(key, f);
  }

  // The whole file, an accepted-only one included (loadManifest answers null for that: it is no publish list).
  const list = loadPublishList(hidden.vaultPath, { warn: () => {} });
  // A heading gm-leak's settled for players is no finding of this gate (settled-headings.js): it is no longer needed
  // only when its note is gone or no longer has that heading.
  const everyAccepted = (list && list.accepted) || [];
  // A hostile tie the GM left (accepted-ties.js) is no finding of this gate either, and is never pruned here.
  const accepted = everyAccepted.filter((a) => !isSettledHeading(a) && !isAcceptedTie(a));
  const acceptedKeys = new Set(accepted.map(acceptedKey));
  // A sentence accepted on a page also covers its copy in that page's search index entry
  // ("search-index.json#npcs/ada.html"), so an accept written before the index was read still stands.
  const entryPage = (f) => (f.code !== 'NEVER_SHOW' && f.page.includes('#') ? f.page.slice(f.page.indexOf('#') + 1) : null);
  const coveredByPage = (f) => entryPage(f) !== null && acceptedKeys.has(keyOf(entryPage(f), f.text));
  const inEntries = new Set([...raw.values()].filter((f) => entryPage(f) !== null).map((f) => keyOf(entryPage(f), f.text)));
  // A GM's own page moves to its kept copy when the build frames it (map/index.html -> map/index.own.html, #850): a
  // sentence accepted on its address also covers the copy, so an accept written before the page was framed still
  // stands (#878).
  // Both sides in one Unicode form: a name with accents may be written either way in the settings, on disk or in the list.
  const nfcKey = (a) => acceptedKey({ ...a, page: canonicalNfc(a.page) });
  const acceptedNfc = new Set(accepted.map(nfcKey));
  const atAddress = (f) => {
    const address = hidden.ownCopies.get(canonicalNfc(f.page));
    return address === undefined ? null : findingKey({ ...f, page: address });
  };
  const onCopies = new Set([...raw.values()].map(atAddress).filter(Boolean));
  const findings = [...raw.values()].filter((f) => !acceptedKeys.has(findingKey(f)) && !coveredByPage(f) && !acceptedNfc.has(atAddress(f))).sort(byPageText);
  const unneeded = [...accepted.filter((a) => !raw.has(acceptedKey(a)) && !onCopies.has(nfcKey(a)) && !(a.note !== NEVER_NOTE && inEntries.has(keyOf(a.page, a.text)))),
    ...everyAccepted.filter((a) => isSettledHeading(a) && settledHeadingGone(hidden.vaultPath, a))];
  return done({ findings, unneeded, warnings, files: files.length });
}

// The lines a person reads: one block per leak (a sentence from one note), its first page, the sentence, the other files
// it is in, where it came from and why it is hidden. A page comes before a data file (the previews, the search index).
function formatFindings(result) {
  const lines = [];
  const groups = new Map();
  const pageFirst = (a, b) => Number(!isPage(a.page)) - Number(!isPage(b.page));
  for (const f of [...result.findings].sort(pageFirst)) {
    // A never-show word has no note of its own, and is accepted page by page: one block per page.
    const key = f.code === 'NEVER_SHOW' ? `${f.note}\n${f.text}\n${f.page}` : `${f.note}\n${f.text}`;
    if (groups.has(key)) groups.get(key).push(f); else groups.set(key, [f]);
  }
  for (const [f, ...rest] of groups.values()) {
    lines.push(`  [${f.id}] ${f.page}: "${f.shown}"`);
    if (rest.length) lines.push(`         also in ${rest.map((r) => `${r.page} [${r.id}]`).join(', ')}`);
    lines.push(`         from ${f.note} (${f.reason})`);
  }
  for (const a of result.unneeded) {
    lines.push(isSettledHeading(a)
      ? `  no longer needed: the settled heading "${a.text}" in ${a.page}, which the note no longer has (leaks prune removes it)`
      : `  no longer needed: the accepted "${a.text}" on ${a.page} (leaks prune removes it)`);
  }
  return lines;
}

function gateSummary(result) {
  return {
    checked: !result.skipped && !result.missing, skipped: result.skipped, missing: result.missing,
    files: result.files, seconds: Number(result.seconds.toFixed(2)), findings: result.findings, unneeded: result.unneeded,
    warnings: result.warnings || [],
  };
}

module.exports = { runLeakGate, findingId, formatFindings, gateSummary, isPage, keeperFix };
