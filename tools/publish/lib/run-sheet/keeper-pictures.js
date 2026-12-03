'use strict';
// The Keeper's pictures: the plates the players' screen and the Find box must never show.
// The rule (one place, so it can be replaced whole): the plate (portrait or embeds) of a `doc_type: map` note that is
// a GM half (any `player_version`, or named `X (GM)`) or a map the site does not publish, minus the pictures a players'
// map shows in its player-visible parts (its portrait and the embeds outside its gm-only fences).
//
// keeperPictures({ notes, shown }) -> { has(pic), why(pic), pictures }
//   notes: the run sheet's notes index (notes.js `buildIndex`): notes(), read(p) -> { fm, body }, portrait(p),
//          picture(name). Walked once per call, so the caller builds this once per index, never per request.
//   config: the player site's publish settings (config.js loadPublishConfig): exclude_sections, exclude_callouts,
//          exclude_fields, overrides.fields. A shown map is read as the site shows it (processor.js: stubCut,
//          playerSafeMarkdown, publishedFrontmatter); omitted, no section or field is hidden.
//   shown: the map notes the players may be shown: the model's `showableMaps` (published, never a GM half), as an
//          array or Set. A map outside it is the Keeper's; with none given, every map's plate is.
//   has(pic): true when the vault-relative picture path is a Keeper plate. why(pic): the map notes behind it, or [].
//   pictures: the Set of those paths.

const { playerSafeMarkdown, stubCut, publishMode, publishedFrontmatter } = require('../processor');

const PICTURE = /\.(jpe?g|png|webp|gif|svg|avif)$/i;
const EMBED = /!\[\[([^\]|#]+)(?:[|#][^\]]*)?\]\]/g;
const GM_SUFFIX = /\s*\(GM\)\s*$/i;
const lc = (v) => String(v == null ? '' : v).trim().toLowerCase();
const stemOf = (p) => String(p || '').split('/').pop().replace(/\.md$/i, '');

function keeperPictures({ notes, shown, config } = {}) {
  const showable = new Set(shown || []);
  const cfg = config || {};
  const hard = new Map(); // picture path -> GM-half and unpublished maps whose plate it is
  const soft = new Map(); // picture path -> shown maps' plate parts the players do not read
  const openEmbeds = new Set(); // pictures a players' map shows in its player-visible reading
  const openFaces = new Set(); // a players' map's portrait the site keeps
  const add = (map, pic, p) => { if (!map.has(pic)) map.set(pic, []); map.get(pic).push(p); };
  const embedsOf = (index, body) => {
    const out = new Set();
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
      const face = notes.portrait(p);
      const gmHalf = Boolean(f.player_version) || GM_SUFFIX.test(stemOf(p));
      if (gmHalf || !showable.has(p)) {
        for (const pic of embedsOf(notes, body)) add(hard, pic, p);
        if (face) add(hard, face, p);
        continue;
      }
      // a players' map as the site shows it: a stub cut to its named sections, then the one strip chain (gm-only,
      // callouts, excluded sections); its portrait unless publish_exclude_fields (or exclude_fields) drops it
      const rules = { excludeSections: cfg.exclude_sections, excludeCallouts: cfg.exclude_callouts, frontmatter: f };
      const mine = String(body || '').replace(/\r\n?/g, '\n');
      const cut = publishMode(f) === 'stub'
        ? stubCut(mine, Array.isArray(f.publish_include_sections) ? f.publish_include_sections : [], rules).text : mine;
      const read = playerSafeMarkdown(cut, rules).text;
      const seen = embedsOf(notes, read);
      for (const pic of seen) openEmbeds.add(pic);
      for (const pic of embedsOf(notes, body)) if (!seen.has(pic)) add(soft, pic, p);
      if (face) {
        const kept = Object.prototype.hasOwnProperty.call(publishedFrontmatter(f, cfg.exclude_fields || [], ((cfg.overrides || {}).fields || {})[p] || {}), 'portrait');
        if (kept) openFaces.add(face); else add(soft, face, p);
      }
    }
  }
  const plates = new Map(soft);
  for (const [pic, by] of hard) plates.set(pic, (plates.get(pic) || []).concat(by));
  // a picture a players' map shows in its text is the site's; a twin's portrait only frees what no Keeper half holds,
  // so a copied note's portrait line cannot free a Keeper plate
  for (const pic of openEmbeds) plates.delete(pic);
  for (const pic of openFaces) if (!hard.has(pic)) plates.delete(pic);
  return { has: (pic) => plates.has(pic), why: (pic) => (plates.get(pic) || []).slice(), pictures: new Set(plates.keys()) };
}

// A picture path the GM may pick for the players' screen: a picture file, never under `_meta`.
const pickable = (p) => typeof p === 'string' && PICTURE.test(p) && !p.includes('\0') && !p.includes('\\')
  && !p.split('/').some((s) => s.toLowerCase() === '_meta');

module.exports = { keeperPictures, pickable };
