'use strict';
// The Stage's Maps group (maps, 1.14.0): the maps the GM's Focus Detail lists for a scene's place.
//
//   mapGroup(place, { byPlace, planMaps, parentOf }) -> { place: Entry[], plan: Entry[], up: Entry[], upPlace }
//
//   place     the scene's place note (a vault path), or null: a scene with no place lists the Plan's maps only
//   byPlace   Map<place path, Entry[]>: mapsOf's entries (keeper: true), keyed by the place their `map_of` names
//   planMaps  Entry[]: the maps the Plan links, first seen first
//   parentOf  (place) -> the place its `parent_location` names, or null (place-tree.js placeChain walks it)
//
// The order: the place's own maps, then the Plan's, then the nearest ancestor with a map not already listed (one
// ancestor only). An entry is listed once, in the first group that has it (by its `note`).
const { placeChain } = require('../place-tree');

function mapGroup(place, { byPlace, planMaps = [], parentOf }) {
  const seen = new Set();
  const take = (list) => (list || []).filter((e) => !seen.has(e.note) && seen.add(e.note));
  const own = place ? take(byPlace.get(place)) : [];
  const plan = take(planMaps);
  let up = [];
  let upPlace = null;
  if (place) {
    for (const a of placeChain(place, { parentOf }).slice(1)) {
      up = take(byPlace.get(a));
      if (up.length) { upPlace = a; break; }
    }
  }
  return { place: own, plan, up, upPlace };
}

module.exports = { mapGroup };
