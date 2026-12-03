'use strict';
// The Keeper's pictures: the plates the players' screen and the Find box must never show.
// The rule (one place, so it can be replaced whole): the plate (portrait or embeds) of a `doc_type: map` note that is
// a GM half (any `player_version`, or named `X (GM)`) or a map the site does not publish, minus the pictures a players'
// map shows in its player-visible parts (its portrait and the embeds outside its gm-only fences).
//
// keeperPictures({ notes, shown }) -> { has(pic), why(pic), pictures }
//   notes: the run sheet's notes index (notes.js `buildIndex`): notes(), read(p) -> { fm, body }, portrait(p),
//          picture(name). Walked once per call, so the caller builds this once per index, never per request.
//   shown: the map notes the players may be shown: the model's `showableMaps` (published, never a GM half), as an
//          array or Set. A map outside it is the Keeper's; with none given, every map's plate is.
//   has(pic): true when the vault-relative picture path is a Keeper plate. why(pic): the map notes behind it, or [].
//   pictures: the Set of those paths.

const { splitGm } = require('./beats');

const PICTURE = /\.(jpe?g|png|webp|gif|svg|avif)$/i;
const EMBED = /!\[\[([^\]|#]+)(?:[|#][^\]]*)?\]\]/g;
const GM_SUFFIX = /\s*\(GM\)\s*$/i;
const lc = (v) => String(v == null ? '' : v).trim().toLowerCase();
const stemOf = (p) => String(p || '').split('/').pop().replace(/\.md$/i, '');

function keeperPictures({ notes, shown } = {}) {
  const showable = new Set(shown || []);
  const plates = new Map(); // picture path -> map notes whose plate it is, GM or unpublished
  const open = new Set(); // pictures a players' map shows in its player-visible parts
  const platesOf = (index, p, body) => {
    const out = new Set();
    const face = index.portrait(p);
    if (face) out.add(face);
    for (const m of String(body || '').matchAll(EMBED)) {
      const name = m[1].trim();
      if (!PICTURE.test(name)) continue;
      const pic = index.picture(name);
      if (pic) out.add(pic);
    }
    return out;
  };
  if (notes) {
    for (const p of notes.notes()) {
      const { fm, body } = notes.read(p);
      const f = fm || {};
      if (lc(f.doc_type) !== 'map') continue;
      const gmHalf = Boolean(f.player_version) || GM_SUFFIX.test(stemOf(p));
      if (!gmHalf && showable.has(p)) {
        for (const pic of platesOf(notes, p, splitGm(body).pub)) open.add(pic);
      } else {
        for (const pic of platesOf(notes, p, body)) {
          if (!plates.has(pic)) plates.set(pic, []);
          plates.get(pic).push(p);
        }
      }
    }
  }
  for (const pic of open) plates.delete(pic);
  return { has: (pic) => plates.has(pic), why: (pic) => (plates.get(pic) || []).slice(), pictures: new Set(plates.keys()) };
}

module.exports = { keeperPictures };
