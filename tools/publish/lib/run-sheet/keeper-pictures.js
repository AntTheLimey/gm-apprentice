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
//   offered: pictures the Stage offers to Show (the model's `showablePics`, and the portraits of its `showableDocs`),
//          as an array or Set. Freed from the GM-paper hold only (the Plan or a session embeds it, #951), never from a
//          Keeper map's, a withheld note's or a reference's; a Plan-only picture the Plan does not offer stays held.
//   shown: the map notes the players may be shown: the model's `showableMaps` (published, never a GM half), as an
//          array or Set. A map outside it is the Keeper's; with none given, every map's plate is.
//   has(pic): true when the vault-relative picture path is a Keeper plate. why(pic): the map notes behind it, or [].
//   truth(pic): true when it is a disguise's `unmasked_portrait` and nothing the players may see uses it: only the
//          Unmask shows it (players.js), never a picture Show, an offer or Find.
//   pictures: the Set of those paths.

const { playerSafeMarkdown, stubCut, publishMode, publishedFrontmatter, isWithheld } = require('../processor');
const { splitGm } = require('./beats');

const PICTURE = /\.(jpe?g|png|webp|gif|svg|avif)$/i;
const EMBED = /!\[\[([^\]|#]+)(?:[|#][^\]]*)?\]\]/g;
const GM_SUFFIX = /\s*\(GM\)\s*$/i;
// Plans, sessions, wrap-ups, chapters and the campaign note are the Keeper's own papers.
const GM_PAPERS = /^(plan|session|wrap|chapter|campaign)/;
const lc = (v) => String(v == null ? '' : v).trim().toLowerCase();
const stemOf = (p) => String(p || '').split('/').pop().replace(/\.md$/i, '');

const MD_IMAGE = /!\[[^\]]*\]\(\s*(<[^>]+>|[^)\s]+)(?:\s+(?:"[^"]*"|'[^']*'))?\s*\)/g;
// An `<img>` tag whole (a quoted value may hold a `>`), then its attributes one by one, so `src` is read only as an
// attribute of its own: never from inside another attribute's quoted value (`alt="src=x.png"`) nor as the tail of `data-src`.
const IMG_TAG = /<img\b((?:[^>"']|"[^"]*"|'[^']*')*)(?:>|$)/gi;
const ATTR = /([^\s"'<>\/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+)))?/g;
// The plainer reading too, a `src` anywhere in the tag: a stray quote (`alt=don't`) throws the attribute reading off, and
// a hold must fail closed, so every picture either reading finds is held (PRENTICE review)
const HTML_IMAGE = /<img\b[^>]*?\ssrc\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/gi;
function imgSrcs(text) {
  const out = new Set();
  for (const tag of text.matchAll(IMG_TAG)) {
    for (const a of tag[1].matchAll(ATTR)) {
      if (a[1].toLowerCase() === 'src') out.add(a[2] ?? a[3] ?? a[4]);
    }
  }
  for (const m of text.matchAll(HTML_IMAGE)) out.add(m[1] ?? m[2] ?? m[3]);
  return out;
}
// The picture names a text embeds, in every syntax a note is read in: `![[wikilink]]`, `![alt](path)` and `<img src>`.
// A web address is no vault picture.
// The files an embed in note `from` names, as the index's identities (notes.js `picturesFor`: by vault path, by path
// from the note's folder, else by name), so a Keeper hold covers every file the embed could open.
function refPictures(index, name, from) {
  if (typeof index.picturesFor === 'function') return index.picturesFor(name, from);
  const pic = index.picture(name);
  return pic ? [pic] : [];
}
function pictureRefs(text) {
  const out = [];
  const src = String(text || '');
  for (const m of src.matchAll(EMBED)) out.push(m[1].trim());
  const local = (raw) => {
    let r = String(raw || '').trim().replace(/^<|>$/g, '').split(/[?#]/)[0];
    if (!r || /^[a-z][a-z0-9+.-]*:/i.test(r) || r.startsWith('//')) return;
    try { r = decodeURIComponent(r); } catch { /* as written */ }
    // `../_attachments/x.png` from a note's folder: kept as written, the index finds it from the note's folder too
    out.push(r);
  };
  for (const m of src.matchAll(MD_IMAGE)) local(m[1]);
  for (const v of imgSrcs(src)) local(v);
  return out.filter((n) => PICTURE.test(n));
}

const isMap = (fm) => lc(fm.doc_type) === 'map';
// A note the players must not see: withheld, a Keeper reference, a map's GM half, or one of the GM's own papers.
// (An unpublished scene note is none of these: it embeds player-safe place pictures.)
const keeperNote = (fm, p = '') => {
  const f = fm || {};
  return isWithheld(f) || lc(f.type) === 'reference' || GM_PAPERS.test(lc(f.type))
    || (isMap(f) && (Boolean(f.player_version) || GM_SUFFIX.test(stemOf(p))));
};

// The one place that decides whether a picture is the Keeper's by where it is embedded: only in Keeper notes.
// `embeddedIn` is the notes embedding it, as { note, keeper }. To follow another rule, change this function only.
function keeperPicture(embeddedIn) {
  return embeddedIn.length > 0 && embeddedIn.every((e) => e.keeper);
}

// Per index: which notes embed which pictures (body embeds read through splitGm, a gm-only fenced one counts as the
// Keeper's whatever the note is, plus portrait and unmasked_portrait). Worked out once.
const embedCache = new WeakMap();
function embedsOf(index) {
  if (embedCache.has(index)) return embedCache.get(index);
  const byPic = new Map(); // picture path -> [{ note, keeper, map }]
  const byNote = new Map(); // note path -> [picture path]
  for (const p of index.notes()) {
    const { fm, body } = index.read(p);
    const info = { note: p, keeper: keeperNote(fm, p), map: isMap(fm || {}), paper: GM_PAPERS.test(lc((fm || {}).type)) };
    const pics = new Set();
    const faces = new Set(); // a withheld place's own `portrait`: the GM's act of putting the place up reveals it
    const truths = new Set(); // a disguise's `unmasked_portrait`: shown only by the GM's Unmask, never as a picture
    for (const field of ['portrait', 'unmasked_portrait']) {
      const pic = index.portrait(p, field);
      if (pic) {
        if (field === 'unmasked_portrait' && !pics.has(pic)) truths.add(pic); else truths.delete(pic);
        pics.add(pic);
        if (field === 'portrait' && isWithheld(fm || {}) && lc((fm || {}).type) === 'location') faces.add(pic);
      }
    }
    const parts = splitGm(body);
    const fenced = new Set();
    for (const [text, gm] of [[parts.pub, false], [parts.gm, true]]) {
      for (const name of pictureRefs(text)) {
        for (const pic of refPictures(index, name, p)) {
          pics.add(pic);
          faces.delete(pic);
          truths.delete(pic);
          if (gm) fenced.add(pic);
        }
      }
    }
    byNote.set(p, [...pics]);
    for (const pic of pics) {
      if (!byPic.has(pic)) byPic.set(pic, []);
      byPic.get(pic).push({ ...(fenced.has(pic) && !info.keeper ? { ...info, keeper: true } : info), ...(faces.has(pic) ? { face: true } : {}), ...(truths.has(pic) ? { truth: true } : {}) });
    }
  }
  const got = { byPic, byNote };
  embedCache.set(index, got);
  return got;
}

function keeperPictures({ notes, shown, config, offered } = {}) {
  const showable = new Set(shown || []);
  const offeredSet = new Set(offered || []);
  const cfg = config || {};
  const hard = new Map(); // picture path -> GM-half and unpublished maps whose plate it is
  const soft = new Map(); // picture path -> shown maps' plate parts the players do not read
  const openEmbeds = new Set(); // pictures a players' map shows in its player-visible reading
  const openFaces = new Set(); // a players' map's portrait the site keeps
  const add = (map, pic, p) => { if (!map.has(pic)) map.set(pic, []); map.get(pic).push(p); };
  // `sure`: only an embed that names one file (one that could mean two frees neither, fail closed)
  const bodyEmbeds = (index, body, from, sure = false) => {
    const out = new Set();
    for (const name of pictureRefs(body)) {
      const pics = refPictures(index, name, from);
      if (!sure || pics.length === 1) for (const pic of pics) out.add(pic);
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
        for (const pic of bodyEmbeds(notes, body, p)) add(hard, pic, p);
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
      const seen = bodyEmbeds(notes, read, p, true);
      for (const pic of seen) openEmbeds.add(pic);
      for (const pic of bodyEmbeds(notes, body, p)) if (!seen.has(pic)) add(soft, pic, p);
      if (face) {
        const kept = Object.prototype.hasOwnProperty.call(publishedFrontmatter(f, cfg.exclude_fields || [], ((cfg.overrides || {}).fields || {})[p] || {}), 'portrait');
        if (kept) openFaces.add(face); else add(soft, face, p);
      }
    }
  }
  // and a picture only Keeper notes embed (the same rule Find marks by)
  // A withheld place's own portrait is the exception (Ant, Task 7: a backdrop is only ever set by the GM's own act, and
  // that act is the reveal): a picture that is a withheld note's own face is not held here, though Find still marks it.
  if (notes) {
    for (const [pic, by] of embedsOf(notes).byPic) {
      if (by.some((e) => e.face) || !keeperPicture(by)) continue;
      // an offered picture is freed from the GM-paper hold alone (only the Plan or a session embeds it), never from a
      // Keeper map's, a withheld note's or a reference's
      if (offeredSet.has(pic) && by.every((e) => e.paper)) continue;
      for (const e of by) add(hard, pic, e.note);
    }
  }
  const plates = new Map(soft);
  for (const [pic, by] of hard) plates.set(pic, (plates.get(pic) || []).concat(by));
  // a picture a players' map shows in its text is the site's; a twin's portrait only frees what no Keeper half holds,
  // so a copied note's portrait line cannot free a Keeper plate
  for (const pic of openEmbeds) plates.delete(pic);
  for (const pic of openFaces) if (!hard.has(pic)) plates.delete(pic);
  // a disguise's true face no players' note uses otherwise: the Unmask's alone (players.js `person`), never put up as a
  // picture, offered or listed as free (Find marks it), so a generic Show cannot reveal it before the Unmask
  const truths = new Set();
  if (notes) {
    for (const [pic, by] of embedsOf(notes).byPic) {
      if (!plates.has(pic) && by.some((e) => e.truth) && by.every((e) => e.truth || e.keeper)) truths.add(pic);
    }
  }
  return {
    has: (pic) => plates.has(pic), why: (pic) => (plates.get(pic) || []).slice(), pictures: new Set(plates.keys()),
    truth: (pic) => truths.has(pic),
  };
}

// A picture's identity as the Stage lists it and sends it back: a root-level file as `./plate.png`, so it names that
// file exactly and never reads as a bare name (which resolves the site's way, to a same-named attachment first).
const listedPath = (id) => (typeof id === 'string' && id && !id.includes('/') ? `./${id}` : id);

// A picture path the GM may pick for the players' screen: a picture file, never under `_meta`.
const pickable = (p) => typeof p === 'string' && PICTURE.test(p) && !p.includes('\0') && !p.includes('\\')
  && !p.split('/').some((s) => s.toLowerCase() === '_meta');

module.exports = { keeperPictures, pickable, listedPath, keeperNote, keeperPicture, embedsOf, pictureRefs, GM_PAPERS };
