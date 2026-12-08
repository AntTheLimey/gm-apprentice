'use strict';
// The Keeper's pictures of a vault (#996): the pictures players must never be shown, wherever a page embeds them.
//
//   keeperPictures({ notes, shown }) -> { has(picture), why(picture), pictures }
//
//   notes   every note of the vault, as { rel, frontmatter, markdown }: `rel` its vault-relative path ("Documents/Maps/
//           Map_X.md"), `frontmatter` its fields as read, `markdown` its body (the leak gate passes the scanned pages).
//   shown   (rel) -> true when the player site publishes the note (a page, or a row in a listing).
//
//   has(picture)  true when the picture is a Keeper one. `picture` is a file name ("plan.svg"), an attachments-relative
//                 path ("locations/plan.svg"), a vault-relative one ("_attachments/locations/plan.svg") or a site address
//                 ("images/locations/plan.svg"): pictures are known by their file name, as the build resolves an embed
//                 (scanner.js scanAttachments keys the attachments by it). A re-encoded copy's name (plan.webp for
//                 plan.png) is not the picture's: the leak gate looks for both addresses (leak-gate/index.js).
//   why(picture)  { note, reason } for a Keeper picture (the note it is the picture of, and why that note is the Keeper's),
//                 else null.
//   pictures      every Keeper picture's file name, sorted.
//
// A Keeper picture is the picture of a Keeper map: its `portrait:` field, or a picture its body embeds. A Keeper map is a
// `doc_type: map` note that is
//   - the GM half of a pair (playerMapOf below: its `player_version` names another map, or it is `X (GM)` beside `X`),
//     published or not: a Keeper plate is the Keeper's even if it was put on the publish list by mistake; or
//   - any other map the player site does not publish (withheld, excluded, `publish: false`, a hidden folder): a map left
//     off the site is a plate the players have not been given.
// A picture that is also the picture of a map players may see (a published map that is no GM half, or a GM map's own
// player twin, published or not) is the players' picture, not the Keeper's: a Keeper note that shows its player plate
// beside its own does not make that plate a secret.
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

const PICTURE = /\.(jpe?g|png|webp|gif|svg|avif)$/i;
const GM_SUFFIX = /\s*\(GM\)\s*$/i;
const low = (s) => canonicalNfc(String(s == null ? '' : s)).trim().toLowerCase();
const keyOf = (picture) => canonicalNfc(path.posix.basename(String(picture || '').replace(/\\/g, '/').replace(/[?#].*$/, '').trim()));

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

// Each picture a note shows of its own: its `portrait:` field, then every picture its body embeds (`![[plan.svg]]`).
function picturesOf(note) {
  const out = [];
  const portrait = (note.frontmatter || {}).portrait;
  const named = typeof portrait === 'string' ? refTarget(portrait) : '';
  if (PICTURE.test(named)) out.push(keyOf(named));
  for (const m of String(note.markdown || '').matchAll(wikilinkRe('g', true))) {
    if (!m[0].startsWith('!')) continue;
    const target = parseWikilink(m[1]).raw.trim();
    if (PICTURE.test(target)) out.push(keyOf(target));
  }
  return [...new Set(out)];
}

function keeperPictures({ notes, shown }) {
  const all = (notes || []).map((n) => ({ ...n, rel: canonicalNfc(String(n.rel).replace(/\\/g, '/')) }));
  // A link names a note by its path (without .md) or its file name, as Obsidian resolves it; a name two notes share
  // names neither (no guess).
  const byName = new Map();
  const name = (key, note) => {
    const k = low(key);
    byName.set(k, byName.has(k) && byName.get(k) !== note ? null : note);
  };
  for (const n of all) {
    const noExt = n.rel.replace(/\.md$/i, '');
    name(noExt, n);
    name(noExt.split('/').pop(), n);
  }
  const resolve = (target) => byName.get(low(String(target).replace(/\.md$/i, ''))) || null;
  const isMap = (n) => Boolean(n) && low((n.frontmatter || {}).doc_type) === 'map';
  const stemOf = (n) => n.rel.split('/').pop().replace(/\.md$/i, '');
  const versionTarget = (n) => linkTarget((n.frontmatter || {}).player_version);
  const maps = all.filter(isMap);

  const keeper = new Map();
  const players = new Set();
  const gmHalf = new Map();
  for (const m of maps) {
    const named = playerMapOf(m, { versionTarget, resolve, isMap, stemOf });
    const twin = isMap(named) && named !== m ? named : null;
    if (twin || GM_SUFFIX.test(stemOf(m))) gmHalf.set(m, twin);
  }
  for (const m of maps) {
    const pictures = picturesOf(m);
    if (gmHalf.has(m)) {
      const twin = gmHalf.get(m);
      const reason = twin ? `the Keeper half of a map pair (its player map is ${twin.rel})` : 'a Keeper map (named "(GM)")';
      for (const p of pictures) if (!keeper.has(p)) keeper.set(p, { note: m.rel, reason });
      if (twin) for (const p of picturesOf(twin)) players.add(p);
    } else if (!shown(m.rel)) {
      for (const p of pictures) if (!keeper.has(p)) keeper.set(p, { note: m.rel, reason: 'a map the player site does not publish' });
    } else {
      for (const p of pictures) players.add(p);
    }
  }
  for (const p of players) keeper.delete(p);
  return {
    has: (picture) => keeper.has(keyOf(picture)),
    why: (picture) => keeper.get(keyOf(picture)) || null,
    pictures: [...keeper.keys()].sort(),
  };
}

module.exports = { keeperPictures, playerMapOf, picturesOf, GM_SUFFIX };
