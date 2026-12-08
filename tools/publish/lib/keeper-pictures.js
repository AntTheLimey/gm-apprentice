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
//                           'gm-name' (named `X (GM)`, with no player map found), 'version' (a `player_version` that
//                           names no player map: a broken link, a picture, a note that is no map), or 'held' (an
//                           unpaired map the player site does not publish)
//                   from    'portrait' (its `portrait:`, the map's plate) or 'body' (a picture its body shows)
//                   samePlate  true when its player map's `portrait:` names this same plate (both halves show it)
//                   reason  the two in words
//   pictures      every Keeper picture's file name, sorted.
//
// A Keeper picture is a picture of a Keeper map: an entry of its `portrait:` field (a name or a list of them), or a
// picture its body shows (`![[plan.svg]]`, `![](_attachments/plan.svg)`, `<img src="plan.svg">`). A Keeper map is a
// `doc_type: map` note that is
//   - a GM half: it has a `player_version` (whatever it names), or is named `X (GM)`; published or not, since a Keeper
//     plate is the Keeper's even if it was put on the publish list by mistake; or
//   - any other map the player site does not publish (withheld, excluded, `publish: false`, a hidden folder).
// A picture that a map players may see shows them (a published map that is no GM half, or a GM map's own player twin,
// published or not) is the players' picture, not the Keeper's: read from that map's `portrait:` and from its body as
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
const { wikilinkRe, parseWikilink, refTarget } = require('./wikilink');
const { playerSafeMarkdown, stubCut, publishMode, publishedFrontmatter } = require('./processor');
const { entry } = require('./settings/registry');
const { noteResolver, isLeftOut } = require('./run-sheet/notes');

const PICTURE = /\.(jpe?g|png|webp|gif|svg|avif)$/i;
// A map named `X (GM)` is the GM half of the map `X` (the run sheet's map pairs, run-sheet/read.js, read it too).
const GM_SUFFIX = /\s*\(GM\)\s*$/i;
const EXTERNAL = /^(?:[a-z][a-z0-9+.-]*:|\/\/)/i;
const MD_IMAGE = /!\[[^\]]*\]\(\s*(<[^>]*>|[^)\s]+)(?:\s+["'][^)]*["'])?\s*\)/g;
const IMG_SRC = /<img\b[^>]*?\ssrc\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/gi;
const low = (s) => canonicalNfc(String(s == null ? '' : s)).trim().toLowerCase();
const keyOf = (picture) => {
  let p = String(picture || '').replace(/\\/g, '/').replace(/[?#].*$/, '').trim();
  try { p = decodeURIComponent(p); } catch (e) { /* as written */ }
  return canonicalNfc(path.posix.basename(p));
};

// A frontmatter link field (`"[[X]]"`, `[[X|label]]`, a list of them, or a bare name) as one target, or ''.
const linkTarget = (value) => refTarget(Array.isArray(value) ? value[0] : value);

// The player map a GM map names: its `player_version` when that resolves to another map, else, for a map named `X (GM)`,
// the note `X` (which the caller checks is a map). Null when it names none. The one pairing rule: the run sheet's map
// pairs (run-sheet/read.js) use it too.
//   versionTarget(gm) -> its `player_version` link target, '' for none
//   resolve(target)   -> the note a link target names, or null
//   isMap(note)       -> true for a `doc_type: map` note
//   stemOf(gm)        -> its file name without .md
function playerMapOf(gm, { versionTarget, resolve, isMap, stemOf }) {
  const t = versionTarget(gm);
  const named = t ? resolve(t) : null;
  if (isMap(named) && named !== gm) return named;
  const stem = stemOf(gm);
  return GM_SUFFIX.test(stem) ? resolve(stem.replace(GM_SUFFIX, '')) : null;
}

// The pictures of a note: each `portrait:` entry, then each picture `markdown` shows. [{ key, from }]
function picturesOf(frontmatter, markdown) {
  const out = [];
  const add = (target, from) => {
    const t = String(target || '').trim().replace(/^<|>$/g, '');
    if (!t || EXTERNAL.test(t) || !PICTURE.test(t.replace(/[?#].*$/, ''))) return;
    out.push({ key: keyOf(t), from });
  };
  const portrait = (frontmatter || {}).portrait;
  for (const p of Array.isArray(portrait) ? portrait : [portrait]) if (typeof p === 'string') add(refTarget(p), 'portrait');
  const md = String(markdown || '');
  for (const m of md.matchAll(wikilinkRe('g', true))) if (m[0].startsWith('!')) add(parseWikilink(m[1]).raw, 'body');
  for (const m of md.matchAll(MD_IMAGE)) add(m[1], 'body');
  for (const m of md.matchAll(IMG_SRC)) add(m[1] ?? m[2] ?? m[3], 'body');
  return out;
}

function keeperPictures({ notes, shown, rules = null }) {
  const strip = { excludeSections: entry('player_site.hide.sections').default, excludeCallouts: false, excludeFields: [], fieldOverrides: {}, ...(rules || {}) };
  // In path order, as the run sheet reads them: a name two notes share resolves the same way in both.
  const all = (notes || []).map((n) => ({ ...n, rel: canonicalNfc(String(n.rel).replace(/\\/g, '/')), frontmatter: n.frontmatter || {} }))
    .sort((a, b) => (a.rel < b.rel ? -1 : a.rel > b.rel ? 1 : 0));
  const byRel = new Map(all.map((n) => [n.rel, n]));
  const stemOf = (n) => n.rel.split('/').pop().replace(/\.md$/i, '');
  // The run sheet's link table, over the notes it reads.
  const { resolve: resolvePath } = noteResolver(all.filter((n) => !isLeftOut(n.rel)).map((n) => ({ path: n.rel, stem: stemOf(n), fm: n.frontmatter })));
  const resolve = (target) => byRel.get(resolvePath(target)) || null;
  const isMap = (n) => Boolean(n) && low(n.frontmatter.doc_type) === 'map';
  const versionTarget = (n) => linkTarget(n.frontmatter.player_version);
  const maps = all.filter(isMap);
  // What a map shows players, as the build makes its page: its portrait unless a hidden field takes it (the site's
  // exclude_fields, the note's publish_exclude_fields), and its body cut to a stub's included sections (publish: stub)
  // and then by the strip chain. [{ key, from }]
  const playersOf = (n) => {
    const fm = n.frontmatter;
    const shownFm = publishedFrontmatter(fm, strip.excludeFields, strip.fieldOverrides[n.rel] || {});
    const withhold = { excludeSections: strip.excludeSections, excludeCallouts: strip.excludeCallouts, frontmatter: fm };
    let md = String(n.markdown || '');
    if (publishMode(fm) === 'stub') md = stubCut(md, Array.isArray(fm.publish_include_sections) ? fm.publish_include_sections : [], withhold).text;
    return picturesOf({ portrait: shownFm.portrait }, playerSafeMarkdown(md, withhold).text);
  };

  const keeper = new Map();
  const players = new Set();
  const gmHalf = new Map();
  for (const m of maps) {
    const named = playerMapOf(m, { versionTarget, resolve, isMap, stemOf });
    const twin = isMap(named) && named !== m ? named : null;
    if (twin || versionTarget(m) || GM_SUFFIX.test(stemOf(m))) gmHalf.set(m, twin);
  }
  const WHAT = { portrait: "the Keeper map's plate (its portrait)", body: 'a picture the Keeper map shows' };
  const keep = (m, kind, twin) => {
    const why = {
      pair: `the Keeper half of a map pair (its player map is ${twin && twin.rel})`,
      'gm-name': 'a Keeper map (named "(GM)")',
      version: 'a Keeper map (its player_version names no player map)',
      held: 'a map the player site does not publish',
    }[kind];
    // The portrait first: a map's plate is its portrait, when it names one.
    const pics = picturesOf(m.frontmatter, m.markdown).sort((a, b) => (a.from === b.from ? 0 : a.from === 'portrait' ? -1 : 1));
    for (const { key, from } of pics) {
      if (keeper.has(key)) continue;
      const same = samePlate.has(key) && from === 'portrait';
      keeper.set(key, { note: m.rel, kind, from, twin: twin ? twin.rel : null, samePlate: same,
        reason: same ? `${WHAT[from]}: both halves of the map pair (its player map is ${twin.rel}) show the same plate` : `${WHAT[from]}: ${why}` });
    }
  };
  // A player map whose portrait names its GM half's own plate (the Keeper note copied, its portrait left as it was):
  // that plate stays the Keeper's, and the player map's page showing it is a finding.
  const samePlate = new Set();
  for (const m of maps) {
    if (gmHalf.has(m)) {
      const twin = gmHalf.get(m);
      if (twin) {
        const own = new Set(picturesOf(m.frontmatter, '').map((p) => p.key));
        // The twin's body pictures exempt what they show; its portrait never exempts the GM half's own portrait.
        for (const p of playersOf(twin)) {
          if (p.from === 'portrait' && own.has(p.key)) samePlate.add(p.key);
          else players.add(p.key);
        }
      }
      keep(m, twin ? 'pair' : GM_SUFFIX.test(stemOf(m)) ? 'gm-name' : 'version', twin);
    } else if (!shown(m.rel)) {
      keep(m, 'held', null);
    } else {
      for (const p of playersOf(m)) players.add(p.key);
    }
  }
  for (const p of players) if (!(keeper.get(p) || {}).samePlate) keeper.delete(p);
  return {
    has: (picture) => keeper.has(keyOf(picture)),
    why: (picture) => keeper.get(keyOf(picture)) || null,
    pictures: [...keeper.keys()].sort(),
  };
}

module.exports = { keeperPictures, playerMapOf, GM_SUFFIX };
