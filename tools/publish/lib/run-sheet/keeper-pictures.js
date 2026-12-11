'use strict';
// The Keeper's pictures: the plates the players' screen and the Find box must never show.
// The map rule is the shared one, lib/keeper-pictures.js (the leak check uses it too): the plate (portrait or embeds) of
// a `doc_type: map` note that is a GM half (any `player_version`, or named `X (GM)`) or a map the site does not
// publish, minus the pictures a players' map shows in its player-visible parts. This file reads it with the index's
// picture identities and adds what only the Stage holds: the parts of a shown map the players do not read, pictures only
// Keeper notes embed (withheld, reference, GM papers), a disguise's true face. It holds at least what the leak check does.
//
// keeperPictures({ notes, shown }) -> { has(pic), why(pic), pictures }
//   notes: the run sheet's notes index (notes.js `buildIndex`): notes(), read(p) -> { fm, body }, portrait(p),
//          picture(name). Walked once per call, so the caller builds this once per index, never per request.
//   publishes: wrapPublishes({ config, manifest }), the site's own publication decision; the Wrap-Up exemption needs it.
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

const { isWithheld } = require('../processor');
const { splitGm } = require('./beats');
const { keeperPictures: mapPlates, pictureRefs } = require('../keeper-pictures');
const { decidePage, publishesPage } = require('../publish-decision');
const { WRAP_UP_TYPES } = require('../shared-lists');
const { mapFolder } = require('../scanner');

const PICTURE = /\.(jpe?g|png|webp|gif|svg|avif)$/i;
const GM_SUFFIX = /\s*\(GM\)\s*$/i;
// Plans, sessions, wrap-ups, chapters and the campaign note are the Keeper's own papers.
const GM_PAPERS = /^(plan|session|wrap|chapter|campaign)/;
const lc = (v) => String(v == null ? '' : v).trim().toLowerCase();
const stemOf = (p) => String(p || '').split('/').pop().replace(/\.md$/i, '');

// The files an embed in note `from` names, as the index's identities (notes.js `picturesFor`: by vault path, by path
// from the note's folder, else by name), so a Keeper hold covers every file the embed could open.
function refPictures(index, name, from) {
  if (typeof index.picturesFor === 'function') return index.picturesFor(name, from);
  const pic = index.picture(name);
  return pic ? [pic] : [];
}
// Whether the site publishes a note, by its own decision (publish-decision.js decidePage: the publish list, withheld,
// status, folder map), never a rule written again here. `config` is the site's publish settings, `manifest` its publish
// list (null: none). Used for the Wrap-Up exemption below; without it nothing is exempted.
function wrapPublishes({ config, manifest }) {
  const map = config && config.folder_map && typeof config.folder_map === 'object' ? config.folder_map : {};
  const mapped = (rel) => !Object.keys(map).length || !rel.includes('/') || mapFolder(rel.slice(0, rel.lastIndexOf('/')), map) !== null;
  return (rel, fm) => publishesPage(decidePage({ rel, frontmatter: fm || {} }, { rel, publishConfig: config || {}, manifest: manifest || null, folderMapped: mapped(rel) }));
}
const isMap = (fm) => lc(fm.doc_type) === 'map';
// A note the players must not see: withheld, a Keeper reference, a map's GM half, or one of the GM's own papers.
// (An unpublished scene note is none of these: it embeds player-safe place pictures.)
const keeperNote = (fm, p = '') => {
  const f = fm || {};
  return isWithheld(f) || lc(f.type) === 'reference' || GM_PAPERS.test(lc(f.type))
    || (isMap(f) && (Boolean(f.player_version) || f.keeper_overlay === true || GM_SUFFIX.test(stemOf(p))));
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
    const info = { note: p, keeper: keeperNote(fm, p), map: isMap(fm || {}), paper: GM_PAPERS.test(lc((fm || {}).type)), withheld: isWithheld(fm || {}) };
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

function keeperPictures({ notes, shown, config, offered, publishes } = {}) {
  const showable = new Set(shown || []);
  const offeredSet = new Set(offered || []);
  const cfg = config || {};
  const add = (map, pic, p) => { if (!map.has(pic)) map.set(pic, []); map.get(pic).push(p); };
  // The map rule is the shared one (lib/keeper-pictures.js, which the leak check uses): the plate (portrait or embeds)
  // of a GM half or of a map the site does not publish, and what a players' map shows. Read here with the index's own
  // picture identities (a bare embed is every file it could open; a list of notes it cannot resolve holds nothing).
  const hard = new Map(); // picture path -> GM-half and unpublished maps whose plate it is
  const soft = new Map(); // picture path -> shown maps' plate parts the players do not read
  let openEmbeds = new Set(); // pictures a players' map shows in its player-visible reading
  let openFaces = new Set(); // a players' map's portrait the site keeps
  if (notes) {
    const faceOf = new Map();
    const shared = mapPlates({
      notes: notes.notes().map((rel) => { const { fm, body } = notes.read(rel); return { rel, frontmatter: fm || {}, markdown: body }; }),
      shown: (rel) => showable.has(rel),
      rules: { excludeSections: cfg.exclude_sections, excludeCallouts: cfg.exclude_callouts, excludeFields: cfg.exclude_fields || [], fieldOverrides: (cfg.overrides || {}).fields || {} },
      identity: {
        body: (name, from) => refPictures(notes, name, from),
        // the index's reading of the portrait field (once per note: it warns of one it cannot find), when the note shows one
        portrait: (rel, fm) => {
          if (!fm || fm.portrait === undefined || fm.portrait === null || fm.portrait === '') return [];
          if (!faceOf.has(rel)) { const f = notes.portrait(rel); faceOf.set(rel, f ? [f] : []); }
          return faceOf.get(rel);
        },
      },
    });
    for (const [pic, by] of shared.detail.hard) for (const n of by) add(hard, pic, n);
    for (const [pic, by] of shared.detail.soft) for (const n of by) add(soft, pic, n);
    openEmbeds = shared.detail.embeds;
    openFaces = shared.detail.faces;
  }
  // and a picture only Keeper notes embed (the same rule Find marks by)
  // A withheld place's own portrait is the exception (Ant, Task 7: a backdrop is only ever set by the GM's own act, and
  // that act is the reveal): a picture that is a withheld note's own face is not held here, though Find still marks it.
  // A Wrap-Up is one of the GM's papers, but the site publishes its recap on the Story page (#1043): a picture it shows
  // there, read as the site reads it (hidden sections, callouts, gm-only fences and comments out), is the site's, and the
  // GM-paper hold never keeps it. Its hidden parts, and a Wrap-Up that does not publish, stay held.
  // Only with the site's settings and its publication decision in hand (`publishes`): an unreadable settings file, or no
  // decision, frees nothing. Only the picture the site resolves for a `![[name]]` embed is freed (notes.picture, the
  // site's own attachment lookup), never every file the name could open.
  const wrapShown = new Set();
  if (notes && config && typeof publishes === 'function') {
    const { readerView } = require('../site-doctor');
    for (const p of notes.notes()) {
      const { fm, body } = notes.read(p);
      if (!WRAP_UP_TYPES.has(lc((fm || {}).type)) || !publishes(p, fm || {})) continue;
      let text;
      try {
        text = readerView({ markdown: body || '', frontmatter: fm || {} }, { exclude_sections: [], exclude_callouts: [], exclude_fields: [], ...config }, { rel: p }).safe.text;
      } catch { continue; } // the site's reading could not be made: the hold stands
      for (const m of text.matchAll(/!\[\[([^\]|#]+?)(?:\|[^\]]*)?\]\]/g)) {
        const name = m[1].trim();
        if (name.includes('/') || name.includes('\\') || !PICTURE.test(name)) continue;
        const pic = notes.picture(name);
        if (pic) wrapShown.add(pic);
      }
    }
  }
  if (notes) {
    for (const [pic, by] of embedsOf(notes).byPic) {
      if (by.some((e) => e.face) || !keeperPicture(by)) continue;
      // a picture a published Wrap-Up shows is freed from the GM-paper hold alone, as an offered one is
      if (wrapShown.has(pic) && by.every((e) => e.paper && !e.withheld)) continue;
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

module.exports = { keeperPictures, wrapPublishes, pickable, listedPath, keeperNote, keeperPicture, embedsOf, pictureRefs, GM_PAPERS };
