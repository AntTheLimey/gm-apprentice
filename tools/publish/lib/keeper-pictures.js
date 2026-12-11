'use strict';
// The Keeper's pictures of a vault (#996): the pictures players must never be shown, wherever a page embeds them.
//
//   keeperPictures({ notes, shown, rules }) -> { has(picture), why(picture), pictures }
//
//   notes   EVERY note of the vault, as { rel, frontmatter, markdown }: `rel` its vault-relative path ("Documents/Maps/
//           Map_X.md"), `frontmatter` its fields as read, `markdown` its body. Unpublished notes and notes in folders the
//           site never maps or always hides (`_archive`, a "Private Maps" folder) belong here too: a Keeper map is
//           most often one of them. The leak gate passes its scanned pages and reads the rest (leak-gate/collect.js).
//   shown   (rel) -> true when the player site publishes the note (a page, or a row in a listing).
//   rules   the player site's strip rules, { excludeSections, excludeCallouts, excludeFields, fieldOverrides } as the
//           build reads them (config.js exclude_sections, exclude_callouts, exclude_fields, overrides.fields); the
//           settings' defaults when left out. What a map shows players is what the build puts on its page: its
//           `portrait:` unless a hidden field takes it, and its body cut to a stub's included sections
//           (processor.js stubCut) and by the strip chain (playerSafeMarkdown): its GM Notes, gm-only blocks and
//           hidden callouts are the Keeper's.
//
//   has(picture)  true when the picture is a Keeper one. `picture` is a file name ("plan.svg"), an attachments-relative
//                 path ("locations/plan.svg"), a vault-relative one ("_attachments/locations/plan.svg") or a site address
//                 ("images/locations/plan.svg"). Pictures are known by their file name, exactly as written (letter case
//                 counts), as the build resolves an embed: scanner.js scanAttachments keys the attachments by file name,
//                 and two files of one name in two folders are one picture to it (the last one found wins), so they
//                 are one here. A re-encoded copy's name (plan.webp for plan.png) is not the picture's: the leak gate
//                 looks for that address itself (leak-gate/index.js).
//   why(picture)  { note, reason, kind, from, twin } for a Keeper picture, else null:
//                   note    the Keeper map it is the picture of
//                   kind    'pair' (the GM half of a pair: its `player_version` names its player map, `twin`),
//                           'overlay' (`keeper_overlay: true`, with no player map found), 'version' (a `player_version`
//                           that names no player map: a broken link, a picture, a note that is no map), 'gm-only' (named
//                           `X (GM)` with neither: a GM-only map), or 'held' (an unpaired map the player site does not
//                           publish)
//                   from    'portrait' (its `portrait:`, the map's plate) or 'body' (a picture its body shows)
//                   samePlate  true when its player map's `portrait:` names this same plate (both halves show it)
//                   reason  the two in words
//   pictures      every Keeper picture's file name, sorted.
//
// A Keeper picture is a picture of a Keeper map: an entry of its `portrait:` field (a name or a list of them), or a
// picture its body shows (`![[plan.svg]]`, `![](_attachments/plan.svg)`, `<img src="plan.svg">`). A Keeper map is a
// `doc_type: map` note that is
//   - a GM half: it has a `player_version` (whatever it names), `keeper_overlay: true`, or is named `X (GM)` (file or `name:`; a name
//     pairs nothing since 1.14.0, but still holds the map's pictures: a hold fails closed); published or not, since a Keeper
//     plate is the Keeper's even if it was put on the publish list by mistake; or
//   - any other map the player site does not publish (withheld, excluded, `publish: false`, a hidden folder).
// A picture that a map players may see shows them (a published map that is no GM half, or a GM map's own player twin
// the site publishes; an unpublished twin is a Keeper map itself and frees nothing) is the players' picture, not the Keeper's: read from that map's `portrait:` and from its body as
// the player site shows it, never from its GM-only parts (a player map's "Keeper copy: ![[plan.svg]]" under GM Notes
// does not make the Keeper plate the players'). A twin's portrait never exempts its GM half's own portrait: when both
// name one file, the GM copied the Keeper note and left its portrait, and the plate stays the Keeper's.
//
// A twin is found as the run sheet finds it: playerMapOf below, over the same link table (run-sheet/notes.js
// noteResolver: file name, path, aliases; the reader's left-out folders skipped).
//
// What is not a Keeper picture, checked against three real campaign vaults (2026-12-03): a picture embedded anywhere
// else in an unpublished note (20 such pictures are rightly on Canticle's site: a scene's "Show the players" embeds the
// pictures its location pages print), a reference note's pictures (4 NPC faces from a chapter's NPC list are on its
// site), a picture whose file name says secret or keeper (one scene picture there names a "secret chamber"; the run
// sheet's own Show list, run-sheet/pictures.js, guesses by name where a guess is safe), and a withheld NPC's portrait
// (none of the three vaults has one; a face players met before they learned the name is theirs).
const path = require('path');
const { canonicalNfc } = require('./unicode');
const { refTarget, fieldTarget } = require('./wikilink');
const { playerSafeMarkdown, stubCut, publishMode, publishedFrontmatter } = require('./processor');
const { entry } = require('./settings/registry');
const { noteResolver, isLeftOut } = require('./run-sheet/notes');
const { readSwitch } = require('./settings/types');
const { MAP_PAGE } = require('./scanner');

const PICTURE = /\.(jpe?g|png|webp|gif|svg|avif)$/i;
// What a map note can show: a picture, or an interactive page (`.html`, maps 1.14.0). A GM half's page is as much the
// Keeper's as its plate: held here, the leak gate looks for its copies like any Keeper picture's.
const MAP_FILE = new RegExp(`${PICTURE.source}|${MAP_PAGE.source}`, 'i');
// A map named `X (GM)`: pairs nothing (only `player_version` pairs), but its pictures stay the Keeper's, and one with
// neither `player_version` nor a `keeper_overlay` key is from before 1.14.0 (leak-gate/collect.js refuses the build).
const GM_SUFFIX = /\s*\(GM\)\s*$/i;
// A map is GM-named by its file name or by its `name:` field (the update reads both), so a hold fails closed either way.
const gmNamed = (rel, fm) => GM_SUFFIX.test(String(rel || '').split('/').pop().replace(/\.md$/i, ''))
  || (typeof (fm || {}).name === 'string' && GM_SUFFIX.test(fm.name));
// `keeper_overlay` as a hold reads it: true, or a hand-quoted "true" (a switch word, settings/types.js), so a quoted value fails closed.
const overlayOn = (v) => readSwitch(v) === true;
// A GM half or a GM-only map, by its own fields: a `doc_type: map` with a `player_version` (whatever it names),
// `keeper_overlay` on, or a "(GM)" name. The one rule: maps.js lists it as the GM's, the player site gives it no page
// (publish-decision.js KEEPER_MAP).
const isKeeperMap = (fm, rel) => {
  const f = fm || {};
  return canonicalNfc(String(f.doc_type == null ? '' : f.doc_type)).trim().toLowerCase() === 'map'
    && (Boolean(f.player_version) || overlayOn(f.keeper_overlay) || gmNamed(rel, f));
};
const EXTERNAL = /^(?:[a-z][a-z0-9+.-]*:|\/\/)/i;
const IMG_SRC = /<img\b[^>]*?\ssrc\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/gi;
const low = (s) => canonicalNfc(String(s == null ? '' : s)).trim().toLowerCase();
const keyOf = (picture) => {
  let p = String(picture || '').replace(/\\/g, '/').replace(/[?#].*$/, '').trim();
  try { p = decodeURIComponent(p); } catch (e) { /* as written */ }
  return canonicalNfc(path.posix.basename(p));
};


// The player map a GM map names: its `player_version` when that resolves to another map; null otherwise (a name pair
// `X (GM)` / `X` pairs nothing since 1.14.0: the update writes the `player_version`). The one pairing rule: the run
// sheet's map pairs (run-sheet/read.js) use it too.
//   versionTarget(gm) -> its `player_version` link target, '' for none
//   resolve(target)   -> the note a link target names, or null
//   isMap(note)       -> true for a `doc_type: map` note
function playerMapOf(gm, { versionTarget, resolve, isMap }) {
  const t = versionTarget(gm);
  const named = t ? resolve(t) : null;
  return isMap(named) && named !== gm ? named : null;
}

// The picture names a text embeds, in every syntax a note is read in: `![[wikilink]]`, `![alt](path)` and `<img src>`,
// as written (a wikilink's `|size` and `#` dropped, a Markdown path decoded and cut at `?`/`#`). A web address is no
// vault picture. The one reader: the Stage (run-sheet/keeper-pictures.js) reads embeds through it too.
const EMBED = /!\[\[([^\]|#]+)(?:[|#][^\]]*)?\]\]/g;
const MD_IMAGE_STAGE = /!\[[^\]]*\]\(\s*(<[^>]+>|[^)\s]+)(?:\s+(?:"[^"]*"|'[^']*'))?\s*\)/g;
// An `<img>` tag whole (a quoted value may hold a `>`), then its attributes one by one, so `src` is read only as an
// attribute of its own: never from inside another attribute's quoted value (`alt="src=x.png"`) nor as the tail of `data-src`.
const IMG_TAG = /<img\b((?:[^>"']|"[^"]*"|'[^']*')*)(?:>|$)/gi;
const ATTR = /([^\s"'<>\/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+)))?/g;
function imgSrcs(text) {
  const out = new Set();
  for (const tag of text.matchAll(IMG_TAG)) {
    for (const a of tag[1].matchAll(ATTR)) {
      if (a[1].toLowerCase() === 'src') out.add(a[2] ?? a[3] ?? a[4]);
    }
  }
  // The plainer reading too, a `src` anywhere in the tag: a stray quote (`alt=don't`) throws the attribute reading off,
  // and a hold must fail closed, so every picture either reading finds is held
  for (const m of text.matchAll(IMG_SRC)) out.add(m[1] ?? m[2] ?? m[3]);
  return out;
}
function pictureRefs(text, kinds = PICTURE) {
  // In source order, however each is written: the first one is a card's picture (maps.js).
  const out = [];
  const src = String(text || '');
  for (const m of src.matchAll(EMBED)) out.push([m.index, m[1].trim()]);
  const local = (at, raw) => {
    let r = String(raw || '').trim().replace(/^<|>$/g, '').split(/[?#]/)[0];
    if (!r || EXTERNAL.test(r)) return;
    try { r = decodeURIComponent(r); } catch { /* as written */ }
    // `../_attachments/x.png` from a note's folder: kept as written, the index finds it from the note's folder too
    out.push([at, r]);
  };
  for (const m of src.matchAll(MD_IMAGE_STAGE)) local(m.index, m[1]);
  for (const v of imgSrcs(src)) local(src.indexOf(v), v);
  return out.sort((a, b) => a[0] - b[0]).map(([, name]) => name).filter((n) => kinds.test(n));
}

// The pictures of a note: each `portrait:` entry, then each picture `markdown` shows. [{ keys, from }]: `keys` are the
// picture identities one reference could mean (one, by file name, unless `identity` says more: the Stage's index names a
// bare embed as every file it could open); more than one makes the reference `ambiguous`.
//   identity.body(name, rel) -> keys; identity.portrait(rel, frontmatter) -> keys (the Stage's index reads both)
//   kinds  the file names that count as pictures (maps.js adds `.html`, an interactive map)
function picturesOf(frontmatter, markdown, identity = null, rel = '', kinds = PICTURE) {
  const out = [];
  const push = (keys, from) => { for (const key of keys) out.push({ key, from, ambiguous: keys.length > 1 }); };
  if (identity && identity.portrait) {
    push(identity.portrait(rel, frontmatter || {}), 'portrait');
  } else {
    const portrait = (frontmatter || {}).portrait;
    for (const p of Array.isArray(portrait) ? portrait : [portrait]) {
      const t = typeof p === 'string' ? refTarget(p).trim().replace(/^<|>$/g, '') : '';
      if (t && !EXTERNAL.test(t) && kinds.test(t.replace(/[?#].*$/, ''))) push([keyOf(t)], 'portrait');
    }
  }
  for (const name of pictureRefs(markdown, kinds)) push(identity && identity.body ? identity.body(name, rel) : [keyOf(name)], 'body');
  return out;
}

// The player site's strip rules, the settings' defaults for any left out.
const stripRules = (rules) => ({ excludeSections: entry('player_site.hide.sections').default, excludeCallouts: false, excludeFields: [], fieldOverrides: {}, ...(rules || {}) });

// What a map shows players, as the build makes its page: its portrait unless a hidden field takes it (the site's
// exclude_fields, the note's publish_exclude_fields), and its body cut to a stub's included sections (publish: stub)
// and then by the strip chain. [{ key, from, ambiguous }]. The one reader: maps.js takes a player map's picture from it.
//   n      { rel, frontmatter, markdown }
//   rules  keeperPictures' `rules`
function playerPicturesOf(n, rules = null, identity = null, kinds = MAP_FILE) {
  const strip = stripRules(rules);
  const fm = n.frontmatter || {};
  const shownFm = publishedFrontmatter(fm, strip.excludeFields, strip.fieldOverrides[n.rel] || {});
  const withhold = { excludeSections: strip.excludeSections, excludeCallouts: strip.excludeCallouts, frontmatter: fm };
  let md = String(n.markdown || '');
  if (publishMode(fm) === 'stub') md = stubCut(md, Array.isArray(fm.publish_include_sections) ? fm.publish_include_sections : [], withhold).text;
  return picturesOf({ portrait: shownFm.portrait }, playerSafeMarkdown(md, withhold).text, identity, n.rel, kinds);
}

function keeperPictures({ notes, shown, rules = null, identity = null }) {
  const strip = stripRules(rules);
  // In path order, as the run sheet reads them: a name two notes share resolves the same way in both.
  // `rel` stays as the caller wrote it (the caller's index is keyed by it: a macOS file name may be decomposed); `key` is
  // its composed form, which the link table and the order use.
  const all = (notes || []).map((n) => { const rel = String(n.rel).replace(/\\/g, '/'); return { ...n, rel, key: canonicalNfc(rel), frontmatter: n.frontmatter || {} }; })
    .sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
  const byRel = new Map(all.map((n) => [n.key, n]));
  const stemOf = (n) => n.key.split('/').pop().replace(/\.md$/i, '');
  // The run sheet's link table, over the notes it reads.
  const { resolve: resolvePath } = noteResolver(all.filter((n) => !isLeftOut(n.key)).map((n) => ({ path: n.key, stem: stemOf(n), fm: n.frontmatter })));
  const resolve = (target) => byRel.get(resolvePath(target)) || null;
  const isMap = (n) => Boolean(n) && low(n.frontmatter.doc_type) === 'map';
  const versionTarget = (n) => fieldTarget(n.frontmatter.player_version);
  const hasVersion = (n) => Boolean(n.frontmatter.player_version);
  const isOverlay = (n) => overlayOn(n.frontmatter.keeper_overlay);
  const maps = all.filter(isMap);
  const playersOf = (n) => playerPicturesOf(n, strip, identity);

  const keeper = new Map();
  const players = new Set();
  // For the Stage (run-sheet/keeper-pictures.js), which holds more than the leak check does: every plate a Keeper map
  // holds (`hard`: key -> notes), a players' map's own parts the players do not read (`soft`), and what the players'
  // maps the site publishes show as text (`embeds`) and as a portrait (`faces`); an unpublished twin frees nothing there.
  const hard = new Map();
  const soft = new Map();
  const embeds = new Set();
  const faces = new Set();
  const addTo = (map, key, rel) => { if (!map.has(key)) map.set(key, []); map.get(key).push(rel); };
  const gmHalf = new Map();
  for (const m of maps) {
    const twin = playerMapOf(m, { versionTarget, resolve, isMap });
    // a `player_version` that is there but names nothing (`[""]`) still marks a GM half, as does a `(GM)` name: a hold
    // fails closed
    if (twin || hasVersion(m) || isOverlay(m) || gmNamed(m.key, m.frontmatter)) gmHalf.set(m, twin);
  }
  // An overlay with no player map to lay over: its pictures stay the Keeper's, and the GM is told.
  const warnings = [];
  for (const [m, twin] of gmHalf) {
    if (!twin && isOverlay(m)) warnings.push(`${m.rel} is a Keeper overlay (keeper_overlay: true) with no player map: set its player_version to the map it lays over; its pictures stay the Keeper's`);
  }
  const WHAT = { portrait: "the Keeper map's plate (its portrait)", body: 'a picture the Keeper map shows' };
  const keep = (m, kind, twin) => {
    const why = {
      pair: `the Keeper half of a map pair (its player map is ${twin && twin.rel})`,
      overlay: 'a Keeper overlay (keeper_overlay: true, no player map found)',
      'gm-only': 'a GM-only map (named "(GM)")',
      version: 'a Keeper map (its player_version names no player map)',
      held: 'a map the player site does not publish',
    }[kind];
    // The portrait first: a map's plate is its portrait, when it names one.
    const pics = picturesOf(m.frontmatter, m.markdown, identity, m.rel, MAP_FILE).sort((a, b) => (a.from === b.from ? 0 : a.from === 'portrait' ? -1 : 1));
    for (const { key, from } of pics) {
      addTo(hard, key, m.rel);
      if (keeper.has(key)) continue;
      const same = samePlate.has(key) && from === 'portrait';
      keeper.set(key, { note: m.rel, kind, from, twin: twin ? twin.rel : null, samePlate: same,
        reason: same ? `${WHAT[from]}: both halves of the map pair (its player map is ${twin.rel}) show the same plate` : `${WHAT[from]}: ${why}` });
    }
  };
  // A player map whose portrait names its GM half's own plate (the Keeper note copied, its portrait left as it was):
  // that plate stays the Keeper's, and the player map's page showing it is a finding.
  const samePlate = new Set();
  // A GM half's pictures are the Keeper's whatever its player_version resolves to: only its own resolved, published twin
  // frees one (what the twin's player-visible body shows), never another map that happens to show the same file.
  const gmHolds = new Map(); // key -> GM halves whose pictures include it
  const twinFrees = new Map(); // key -> GM halves whose published twin's body shows it
  const pairOf = new Map(); // a same plate's map pair: the GM half and its player map, for the finding
  for (const m of maps) {
    if (gmHalf.has(m)) {
      const twin = gmHalf.get(m);
      // Only a player map the site publishes: an unpublished one is a Keeper map itself, and frees nothing; nor does a
      // published GM half of another pair (it has a player_version of its own), whose pictures stay the Keeper's
      if (twin && shown(twin.rel) && !gmHalf.has(twin)) {
        const own = new Set(picturesOf(m.frontmatter, '', identity, m.rel, MAP_FILE).map((p) => p.key));
        // The published twin's body pictures exempt what they show; its portrait never exempts the GM half's own portrait.
        for (const p of playersOf(twin)) {
          if (p.from === 'portrait' && own.has(p.key)) { samePlate.add(p.key); if (!pairOf.has(p.key)) pairOf.set(p.key, { note: m.rel, twin: twin.rel }); }
          else if (!p.ambiguous) { players.add(p.key); addTo(twinFrees, p.key, m); }
        }
      }
      for (const p of picturesOf(m.frontmatter, m.markdown, identity, m.rel, MAP_FILE)) addTo(gmHolds, p.key, m);
      keep(m, twin ? 'pair' : isOverlay(m) ? 'overlay' : hasVersion(m) ? 'version' : 'gm-only', twin);
    } else if (!shown(m.rel)) {
      keep(m, 'held', null);
    } else {
      const read = playersOf(m);
      for (const p of read) if (!p.ambiguous) { players.add(p.key); (p.from === 'portrait' ? faces : embeds).add(p.key); }
      // what the note holds that the players do not read: GM Notes, gm-only blocks, hidden callouts, a dropped portrait
      const seen = new Set(read.filter((p) => !p.ambiguous).map((p) => p.key));
      for (const p of picturesOf(m.frontmatter, m.markdown, identity, m.rel, MAP_FILE)) if (!seen.has(p.key)) addTo(soft, p.key, m.rel);
    }
  }
  // Decided from the completed same-plate set: a plate a later map adds counts as much as one the first holder saw.
  const gmKept = (k) => gmHolds.has(k) && !gmHolds.get(k).every((m) => (twinFrees.get(k) || []).includes(m));
  for (const k of [...players]) if (gmKept(k) && !samePlate.has(k)) { players.delete(k); embeds.delete(k); faces.delete(k); }
  for (const p of players) {
    if (!samePlate.has(p)) { keeper.delete(p); continue; }
    const held = keeper.get(p);
    const pair = pairOf.get(p);
    if (held && !held.samePlate) {
      // the finding names the pair that shares the plate, not whichever map held the picture first
      keeper.set(p, { note: pair.note, kind: 'pair', from: 'portrait', twin: pair.twin, samePlate: true,
        reason: `${WHAT.portrait}: both halves of the map pair (its player map is ${pair.twin}) show the same plate` });
    }
  }
  return {
    has: (picture) => keeper.has(keyOf(picture)),
    why: (picture) => keeper.get(keyOf(picture)) || null,
    pictures: [...keeper.keys()].sort(),
    warnings,
    detail: { hard, soft, embeds, faces },
  };
}

module.exports = { keeperPictures, playerPicturesOf, isKeeperMap, playerMapOf, pictureRefs, picturesOf, PICTURE, MAP_FILE, GM_SUFFIX, gmNamed, overlayOn };
