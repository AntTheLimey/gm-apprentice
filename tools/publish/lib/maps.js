'use strict';
// Maps per place (maps, 1.14.0): the one rule for which maps belong to which place, and which half is whose.
//
//   mapsOf(notes, { resolve, publishes, keeper, rules }) -> { byPlace: Map<placeKey, MapEntry[]>, faults: Fault[] }
//
//   notes      every note of the vault, as { rel, frontmatter, markdown }
//   resolve    (target) -> the note a link target names, or null
//   publishes  (note) -> true when the site being built shows it
//   keeper     true for the GM site; left out (a player site), GM halves and GM-only maps are in no entry at all
//   rules      the player site's strip rules (keeper-pictures.js keeperPictures' `rules`): on a player site a player
//              half's picture is read from what its page shows players (playerPicturesOf), never its GM Notes, gm-only
//              blocks or a portrait a hidden field takes
//
//   MapEntry = { note, title, place, player, gm, overlay, picture: { player, gm }, interactive }
//     note      the entry's own note: its player half, else its GM-only map
//     place     the place note its `map_of` names; placeKey = that note's `rel`
//     player    the player half or null; gm the GM half or null (always null unless `keeper`)
//     overlay   the GM half is a see-through layer (`keeper_overlay`) over the player half
//     picture   each half's picture: its `portrait`, else its first embed (keeper-pictures.js picturesOf; on a player site
//               playerPicturesOf), as a file name
//     interactive  the entry's picture is an `.html` page
//   Fault = { code, note, detail }: map-of-blank, map-of-unresolved, overlay-no-base, pair-place-disagrees
//
// Halves pair by `player_version` only (keeper-pictures.js playerMapOf). A GM half (a `player_version`,
// `keeper_overlay`, or a "(GM)" name: gmNamed) takes its place from its player half; a GM-only map carries its own
// `map_of`. An entry is listed only when its note AND its place publish (fail closed).
const { fieldTarget } = require('./wikilink');
const { canonicalNfc } = require('./unicode');
const { playerMapOf, picturesOf, playerPicturesOf, isKeeperMap, overlayOn, MAP_FILE } = require('./keeper-pictures');
const { MAP_PAGE } = require('./scanner');
const { cutValueComments } = require('./frontmatter');

const low = (s) => canonicalNfc(String(s == null ? '' : s)).trim().toLowerCase();
const isMap = (n) => Boolean(n) && low((n.frontmatter || {}).doc_type) === 'map';
const linkOf = (v) => fieldTarget(v).trim();
const stem = (rel) => String(rel || '').replace(/\\/g, '/').split('/').pop().replace(/\.md$/i, '');
function mapsOf(notes, { resolve, publishes, keeper = false, rules = null }) {
  // The GM site shows a map whole; a player site shows what the map's page shows players.
  const pictureOf = (n) => {
    if (!n) return null;
    const first = (keeper ? picturesOf(n.frontmatter || {}, n.markdown || '', null, n.rel, MAP_FILE) : playerPicturesOf(n, rules))[0];
    return first ? first.key : null;
  };
  const byPlace = new Map();
  const faults = [];
  const fault = (code, note, detail = '') => faults.push({ code, note, detail });
  const maps = (notes || []).filter(isMap);
  const fmOf = (n) => n.frontmatter || {};
  const isGm = (n) => isKeeperMap(fmOf(n), n.rel);
  const versionTarget = (n) => linkOf(fmOf(n).player_version);
  const twinOf = new Map();
  for (const m of maps.filter(isGm)) {
    // a twin that is itself a GM map is no player half: the GM map stays on its own
    const twin = playerMapOf(m, { versionTarget, resolve, isMap });
    twinOf.set(m, twin && !isGm(twin) ? twin : null);
  }
  const gmOf = new Map();
  for (const [gm, twin] of twinOf) if (twin && !gmOf.has(twin)) gmOf.set(twin, gm);

  const placeOf = (n) => {
    const raw = fmOf(n).map_of;
    const t = linkOf(raw);
    if (!t) return { blank: true };
    return { place: resolve(t) || null, target: t };
  };

  const entries = [];
  for (const m of maps) {
    if (isGm(m)) {
      if (twinOf.get(m)) continue; // listed with its player half
      if (overlayOn(fmOf(m).keeper_overlay)) fault('overlay-no-base', m, 'keeper_overlay names no player map');
      entries.push({ player: null, gm: m });
    } else {
      entries.push({ player: m, gm: gmOf.get(m) || null });
    }
  }

  for (const { player, gm } of entries) {
    const note = player || gm;
    const where = placeOf(note);
    if (where.blank) { fault('map-of-blank', note); continue; }
    if (!where.place) { fault('map-of-unresolved', note, where.target); continue; }
    if (player && gm && linkOf(fmOf(gm).map_of)) {
      const own = resolve(linkOf(fmOf(gm).map_of));
      if (own !== where.place) fault('pair-place-disagrees', gm, linkOf(fmOf(gm).map_of));
    }
    if (!publishes(where.place)) continue;
    if (!keeper && !player) continue;
    if (!publishes(note)) continue;
    const shownGm = keeper ? gm : null;
    const picture = { player: pictureOf(player), gm: pictureOf(shownGm) };
    const own = picture.player || picture.gm;
    const entry = {
      note,
      // the name as the site shows it: a `%% comment %%` or `<!-- -->` in it is the GM's, never a title
      title: String(cutValueComments(fmOf(note).name || '') || '').trim() || stem(note.rel),
      place: where.place,
      player,
      gm: shownGm,
      overlay: Boolean(player && shownGm && overlayOn(fmOf(shownGm).keeper_overlay)),
      picture,
      interactive: Boolean(own && MAP_PAGE.test(own)),
    };
    const key = where.place.rel;
    if (!byPlace.has(key)) byPlace.set(key, []);
    byPlace.get(key).push(entry);
  }
  return { byPlace, faults };
}

// What each fault says, for the build's warnings. Faults carry GM text (a place's name): they go to the log, never a page.
const MAP_FAULT_WORDS = {
  'map-of-blank': 'this map has no `map_of`, so it shows on no place\'s page',
  'map-of-unresolved': 'this map\'s `map_of` names no note, so it shows on no place\'s page',
  'overlay-no-base': 'this map has `keeper_overlay` but no `player_version` naming the map it lies over',
  'pair-place-disagrees': 'this GM map\'s `map_of` names a different place than its player map; the player map\'s place is used',
};

module.exports = { mapsOf, MAP_FAULT_WORDS };
