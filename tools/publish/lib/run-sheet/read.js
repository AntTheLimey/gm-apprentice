'use strict';
// The run sheet reader: one session Plan and the notes it links, as one plain-data model (the
// shape is in the run-sheet reader plan). Read-only.
//
// Works with what it has: the one throw is a Plan file that cannot be read. Everything else that
// is missing or odd reads as an empty value ('' / [] / null) and a warning, a prep note for the GM.
// Nothing the Plan holds is dropped silently: a section no field takes goes to `prep`, and so do
// the lines a section's reader left over.

const crypto = require('node:crypto');
const path = require('node:path');
const pt = require('./plan-text');
const { buildIndex, stemOf, ownName, gmName, shownName } = require('./notes');
// the kinds of note that are people: one with no name of its own goes up by its file's name (cold drive D1)
const PERSON_TYPES = new Set(['npc', 'creature', 'pc']);
const { placeTitle } = require('./place-name');
const { readBeats, sceneSection, splitGm } = require('./beats');
const { readPcs, SECTIONS: PC_SECTIONS } = require('./party');
const { sessionParty } = require('./session-party');
const { readPeople, TITLE: PEOPLE_TITLE } = require('./people');
const { readHandouts, TITLE: HANDOUTS_TITLE } = require('./handouts');
const { showablePictures, handoutPicture, KEEPERS } = require('./pictures');
const { listedPath } = require('./keeper-pictures');
const { foesFor } = require('./foes');
const { systemFor } = require('./systems');
const { readTableLog, VITALS } = require('./table-log');
const { orderedSessions } = require('../story-spine');
const { displayTitleOf, mapFolder, matchExcludedDir, buildLinkMap, MAP_PAGE } = require('../scanner');
const { secretNamesOf, publicWordsOf, findSecretNames } = require('../note-faults');
const { loadPublishConfig } = require('../config');
const { unmaskedPlayAsOf } = require('./people-from-notes');
const { parseNote } = require('../frontmatter');
const { readSettings } = require('../settings/read');
const { readSideColours, readRowDamageBox, readCountsAfter } = require('./side-colours');
const { readerFrom } = require('../vault-reader');
const { isWithheld, nameList, unmaskedNames, unmaskedNameUnread, publishMode, gmAliasRewriter } = require('../processor');
const { canonicalNfc } = require('../unicode');
const { sceneStatusOf } = require('../shared-lists');
const { decidePage, publishesPage } = require('../publish-decision');
const { loadManifest } = require('../manifest');
const { pathNamesOf } = require('../map-pages');
const { mapFileOf } = require('./map-file');
const { playerMapOf, GM_SUFFIX, gmNamed, overlayOn, picturesOf, playerPicturesOf, MAP_FILE } = require('../keeper-pictures');
const { tableLogOf, isPlayed } = require('./sessions');
const { readCast, readGroups } = require('./cast');
const { readCompanions } = require('./companions');
const { readSeen } = require('./seen');
const { placeKey, normalise } = require('./keys');
const { endOfNightFor } = require('./end-of-night');
const { pcKeepList, storyMomentsOn } = require('../pc-prose');
const { overviewView, houseRulesOf } = require('../shared-threads');
const { SIDES_SET } = require('./record');
const { isSide } = require('./web/fight-math');
const { mapsOf } = require('../maps');
const { mapGroup } = require('./map-group');
const { parentByField } = require('../place-tree');

const toPosix = (p) => p.split(path.sep).join('/');
const low = (s) => canonicalNfc(String(s == null ? '' : s)).trim().toLowerCase();
const firstLine = (s) => String(s || '').split('\n')[0];

// The Plan's sections a field takes: the part readers' own tests, and the brief's three plus threads.
const FIELDS = [
  ['overview', (t) => low(t) === 'session overview'],
  ['world', (t) => low(t) === 'world state'],
  ['stops', (t) => low(t) === 'session end objectives'],
  ['threads', (t) => low(t) === 'active threads'],
  ['handouts', (t) => HANDOUTS_TITLE.test(t)],
  ['people', (t) => PEOPLE_TITLE.test(t)],
  ['planned', (t) => sceneSection(t) === 'planned'],
  ['contingency', (t) => sceneSection(t) === 'contingency'],
  ['pc', (t) => PC_SECTIONS.some((s) => s.re.test(t))],
];
const fieldOf = (title) => (FIELDS.find(([, test]) => test(String(title || ''))) || [null])[0];

// Every primitive string under `value`, depth first.
function stringsOf(value, out = []) {
  if (Array.isArray(value)) value.forEach((v) => stringsOf(v, out));
  else if (value && typeof value === 'object') Object.values(value).forEach((v) => stringsOf(v, out));
  else if (typeof value === 'string') out.push(value);
  return out;
}

// A frontmatter link field (`"[[X]]"`, a list of them, or a bare name) as one target, or ''.
const fmTarget = (v) => {
  const x = Array.isArray(v) ? v[0] : v;
  const s = x == null ? '' : String(x);
  return pt.links(s)[0] || s.trim();
};

// For each `##` section, every link in it must be on the page: in what came from that section
// (its fields' strings and paths, or its `prep` entry); a party PC counts in every section, its row
// being on the page. `resolve(target)` gives a path, null for a link to nowhere (that is a
// missing-note warning, not repeated here); by default the model's own `links` map answers, and a
// target it does not know is looked for by its text alone.
function completeness(planBody, model, { resolve } = {}) {
  const res = typeof resolve === 'function'
    ? resolve
    : (t) => (model.links && Object.prototype.hasOwnProperty.call(model.links, t) ? model.links[t] : undefined);
  const m = model || {};
  const prepOf = (title) => (m.prep || []).filter((p) => p.title === title);
  const partsOf = (title) => {
    const f = fieldOf(title);
    const brief = m.brief || {};
    switch (f) {
      case 'overview': return [brief.overview];
      case 'world': return [brief.world, prepOf(title)];
      case 'stops': return [brief.stops];
      case 'threads': return [m.threads];
      case 'handouts': return [m.handouts, prepOf(title)];
      case 'people': return [m.people, prepOf(title)];
      case 'planned': return [(m.beats || []).filter((b) => !b.contingency), prepOf(title)];
      case 'contingency': return [(m.beats || []).filter((b) => b.contingency), prepOf(title)];
      case 'pc': return [m.pcs, (m.unmatchedPcLines || []).filter((u) => u.section === title)];
      default: return [prepOf(title)];
    }
  };
  // A party PC is on the page in its own row, whichever section links it; a companion is on it too, in the Here strips (#982).
  const party = (m.pcs || []).map((p) => p.note).concat((m.companions || []).map((c) => c.note));
  const out = [];
  const seen = new Set();
  for (const sec of pt.sections(planBody, 2)) {
    const strings = [...stringsOf(partsOf(sec.title)), ...party];
    const paths = new Set(strings);
    const targets = new Set();
    for (const s of strings) {
      for (const t of pt.links(s)) {
        targets.add(low(t));
        const p = res(t);
        if (p) paths.add(p);
      }
    }
    for (const t of pt.links(sec.text)) {
      const p = res(t);
      if (p === null) continue;
      if (targets.has(low(t)) || (p && paths.has(p))) continue;
      const name = sec.title || 'the text before the first section';
      const text = `${name}: [[${t}]] is in the Plan but not on the page`;
      if (seen.has(text)) continue;
      seen.add(text);
      out.push({ kind: 'not-on-page', note: m.plan || null, text });
    }
  }
  return out;
}

// The vitals an ally carries from one session's Table Log to the next (`readCarried`), and the column word a warning
// names each by. Luck is a PC's alone; Energy Reserve is no Table Log column.
const CARRIED = ['hp', 'mp', 'san', 'fp'];
const COLUMN_WORD = { hp: 'HP', mp: 'MP', san: 'SAN', fp: 'FP' };

// A Plan's sheet: reads the Plan file, then the shared core reads the rest.
function readRunSheet(vaultPath, planPath, { party = [], deps } = {}) {
  const rd = readerFrom(deps);
  const abs = path.resolve(vaultPath, planPath);
  const plan = toPosix(path.relative(vaultPath, abs));
  // A Plan outside the vault cannot be read as part of it: the one error, like an unreadable file.
  if (plan === '' || plan === '..' || plan.startsWith('../') || path.isAbsolute(plan)) {
    throw new Error(`run sheet: the Plan ${planPath} is not inside the vault ${vaultPath}`);
  }
  let text;
  try {
    text = rd.readFile(abs);
  } catch (err) {
    throw new Error(`run sheet: could not read the Plan ${plan}: ${firstLine(err.message)}`, { cause: err });
  }
  text = String(text).replace(/\r\n?/g, '\n');

  const early = [];
  let fm = {};
  let body = text;
  try {
    const parsed = parseNote(text);
    fm = parsed.data || {};
    body = parsed.content;
  } catch (err) {
    early.push({ kind: 'unreadable-frontmatter', note: plan, text: `frontmatter does not parse: ${firstLine(err.message)}` });
  }
  return readSheet(vaultPath, { planRel: plan, fm, body, party, deps, early });
}

// The Overview's House Rules as the player site prints them ('' when none, or when anything fails to read): the
// Overview vaultlib picks, through the site's GM-alias rewrite and its player-safe strip chain, as the build and the leak
// gate make it (build.js, leak-gate/collect.js: overviewView with `rewrite`, then houseRulesOf). The rewrite is built
// over every note the index holds, page-shaped as the scanner makes them; `publishes(rel)` says which publish to the
// player site (a published page's own name is public). With no answer (the publish list unread) none counts as
// published, so every secret name is rewritten: the safe way. Returns `{ text, leaks(line) }`: whether a line of it
// still names a secret.
function houseRulesFor(vaultPath, index, { deps, publishes = null } = {}) {
  try {
    const fmOf = (p) => index.read(p).fm || {};
    const overviews = index.notes().filter((p) => low(fmOf(p).type) === 'campaign_overview');
    if (!overviews.length) return { text: '', leaks: () => true };
    const pc = loadPublishConfig(vaultPath, {}, () => {}, { quietStops: true, site: 'player', deps });
    const pages = index.notes().map((p) => ({
      title: stemOf(p), displayTitle: displayTitleOf(fmOf(p), stemOf(p)), vaultPath: p.replace(/\.md$/i, ''),
      sourcePath: path.join(vaultPath, p), frontmatter: fmOf(p), markdown: index.read(p).body || '', rel: p,
    }));
    const published = typeof publishes === 'function' ? pages.filter((pg) => { try { return publishes(pg.rel); } catch { return false; } }) : [];
    const aliasRewriter = gmAliasRewriter(pages, published, pages, pc.withheld_words);
    const corpus = pages.filter((pg) => overviews.includes(pg.rel));
    const view = overviewView({ allNotes: corpus, corpus, config: { vaultPath }, rewrite: aliasRewriter ? aliasRewriter.markdown : null,
      viewOptions: { gm: false, mark: null, excludeCallouts: pc.exclude_callouts, excludeSections: pc.exclude_sections, pcKeepSections: pcKeepList(pc), storyMoments: storyMomentsOn(pc) } });
    const text = view === null ? '' : houseRulesOf(view);
    // Whether a line of it still names a secret (a withheld note's name as plain words, a gm_aliases name, a disguised NPC's
    // true name, a player_site.never_show word): the leak gate's own secret-name search (note-faults.js), over the same pages and the same published set.
    // Any doubt reads as a secret.
    const secrets = secretNamesOf({ notes: pages, publishedRels: new Set(published.map((pg) => canonicalNfc(pg.rel))), outOf: () => null, linkMap: buildLinkMap(published), neverShow: pc.never_show });
    const publicWords = publicWordsOf(buildLinkMap(published), published, secrets.privateNames);
    const esc = (t) => String(t).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    const leaks = (line) => {
      try { return Boolean(secrets.probe) && secrets.mayHold(esc(line)) && findSecretNames(esc(line), secrets.names, { publicWords }).length > 0; } catch { return true; }
    };
    return { text, leaks };
  } catch { return { text: '', leaks: () => true }; }
}

// The shared core. With a Plan (`planRel`, its `fm` and `body`) the session is read from the Plan; with none, `session`
// ({ index, title, chapter, number, after }) is the session the record gave: its index path (null when not filed yet),
// and `after`, the latest wrapped-up session, which the carried vitals and the party walk from when there is no index.
// `early` holds warnings the caller already has (the Plan's frontmatter), kept first.
// `index`: an index of the vault the caller has just built (the record reader's), else one is built here.
function readSheet(vaultPath, { planRel = null, fm = {}, body = '', session = null, party = [], deps, early = [], index: built = null } = {}) {
  const plan = planRel;
  const given = session || {};
  const warnings = [...early];
  const portraits = new Map();
  const unmasks = new Map();
  const add = (list) => { for (const w of list || []) warnings.push(w); };

  let system = null;
  let campaign = path.basename(path.resolve(vaultPath));
  const withheldWords = { person: 'someone', place: 'somewhere' };
  let publishConfig = {};
  let sideColours = readSideColours({}).sideColours;
  let rowDamageBox = false;
  try {
    // Settings values are nested by group: `vault.system` is values.vault.system.
    const settingsRead = readSettings({ vaultPath, deps });
    const values = settingsRead.values || {};
    // The reader already swaps a word that is not allowed for the default; it says so only in its faults, which the sheet does not show.
    for (const f of settingsRead.faults || []) {
      if (f.name === 'vault.run_sheet.side_colours' && f.kind === 'not-allowed') add([{ kind: 'side-colours', note: null, text: `vault.run_sheet.side_colours is ${JSON.stringify(String(f.value).slice(0, 40))}, not pens, colour_blind or own: pens is used` }]);
    }
    system = (values.vault && values.vault.system) || null;
    const colours = readSideColours(values);
    sideColours = colours.sideColours;
    add(colours.warnings);
    rowDamageBox = readRowDamageBox(values);
    const site = values.player_site || {};
    publishConfig = site;
    if (typeof site.title === 'string' && site.title.trim()) campaign = site.title.trim();
    for (const k of ['person', 'place']) {
      const w = site.withheld_words && site.withheld_words[k];
      if (typeof w === 'string' && w.trim()) withheldWords[k] = w;
    }
  } catch (err) {
    warnings.push({ kind: 'unreadable-settings', note: null, text: `the vault's settings could not be read (${firstLine(err.message)}): the game system is unknown` });
  }

  // the vault's system reads the foes and the PCs and describes the rest (model.rules); none runs as D&D
  const sys = systemFor(system);
  const index = built || buildIndex(vaultPath, { deps });
  const fmOf = (p) => (index.has(p) ? index.read(p).fm || {} : {});
  // A link that resolves to no note warns once, saying why (missing, ambiguous, in a skipped folder).
  const warnedLinks = new Set();
  const warnLink = (t) => {
    const why = index.linkProblem(t);
    if (!why || warnedLinks.has(low(why.text))) return;
    warnedLinks.add(low(why.text));
    warnings.push({ kind: why.kind, note: null, text: why.text });
  };
  const resolveFm = (v) => {
    const t = fmTarget(v);
    if (!t) return null;
    const p = index.resolve(t);
    if (p === null) warnLink(t);
    return p;
  };

  // Session.
  const sessionIndex = plan ? resolveFm(fm.session) : (given.index || null);
  const chapter = plan ? resolveFm(fm.chapter) : (given.chapter || null);
  const sessionNumber = Number.isInteger(given.number) ? given.number : null;
  const title = plan
    ? (sessionIndex ? stemOf(sessionIndex) : stemOf(plan).replace(/\s+-\s+plan$/i, ''))
    : (given.title || (sessionNumber !== null ? `Session ${sessionNumber}` : 'Session'));
  const numberOf = (planFm, indexPath, fallback) => {
    for (const v of [fmOf(indexPath).session_number, planFm.session_number]) {
      const n = Number(v);
      if (v !== undefined && v !== null && v !== '' && Number.isInteger(n)) return n;
    }
    const m = /\bsession\s+0*(\d+)\b/i.exec(fallback);
    return m ? Number(m[1]) : null;
  };
  const number = plan ? numberOf(fm, sessionIndex, fmTarget(fm.session) || title) : sessionNumber;

  // The parts.
  const sections = pt.sections(body, 2);
  const joined = (field) => sections.filter((s) => fieldOf(s.title) === field).map((s) => s.text).filter(Boolean).join('\n\n');
  const beatsRead = readBeats(body, index);
  add(beatsRead.warnings);
  const beats = beatsRead.beats;
  const seen = new Set();
  const carried = readCarried();
  // The sides the GM set in earlier sessions' fights, the latest per note (plan 6a): a fight starts from
  // them. Read here, so a Sides set line that does not read warns with the rest.
  const sidesCarried = carried ? carried.sides() : {};
  // The session's own party (the index field, the wrap-up, the Plan's roster), else the one given, and the
  // Plan's NPC Quick Reference: what a row's starting side reads (sides.js). Their warnings are added below.
  let own = sessionParty({ index, sessionPath: sessionIndex || given.after || null, planBody: body, given: party, planPath: plan });
  // A no-Plan session filed tonight: its new index names no party of its own, so the party stays the one the record gave
  // (the latest Wrap-Up's), and the PCs the GM placed before the filing stay on the sheet (Task 8).
  if (!plan && sessionIndex && given.after && own.from === 'given') own = sessionParty({ index, sessionPath: given.after, planBody: body, given: party, planPath: plan });
  add(own.warnings);
  const peopleRead = readPeople(body, index);
  const quickRef = new Map();
  for (const x of peopleRead.people) {
    // Links come out whole: a note named "Allies of Ostia" is a name, not the Plan's word. Cells stay `|`-joined.
    if (x.note) quickRef.set(x.note, [quickRef.get(x.note), x.cells.slice(1).map((c) => c.replace(/\[\[[^\]]*\]\]/g, '')).join(' | ')].filter(Boolean).join(' | '));
  }
  // What each beat's who line says about a note, for the cast entry of a person no beat's fight row covers.
  const who = new Map();
  for (const b of beats) for (const w of b.who || []) if (w.note) who.set(w.note, `${who.get(w.note) || ''} ${w.wants || ''} ${w.knownAs || ''}`.trim());
  const sides = { quickRef, partyNotes: own.party, who };
  // a scene's details show its own Treasure block and every foe's hoard, each list as it is (One run sheet, Task 5);
  // beat.treasure keeps foes.js's one-list rule for wrap-up's loot
  const ownTreasure = new Map();
  const hoardsOf = new Map();
  for (const beat of beats) {
    ownTreasure.set(beat.key, beat.treasure.map((t) => ({ key: t.key, text: t.text, box: t.box })));
    const r = foesFor(beat, index, seen, carried, sides, sys, beats);
    hoardsOf.set(beat.key, r.hoards);
    beat.foes = r.foes;
    beat.treasure.push(...r.treasure);
    add(r.warnings);
  }
  // An ally's own Plan line may state where they stand ("32 of 38 HP"): the first such figure in Plan
  // order is the figure for every row of that ally, in every beat, and wins over the Table Log and the
  // note. The second number is a reading aid; the note's HP stays the maximum.
  const planHp = new Map();
  for (const beat of beats) {
    for (const w of beat.who) {
      const m = w.note && /(\d+)\s*(?:of|\/)\s*(\d+)\s*HP\b/i.exec(w.wants || '');
      if (m && !planHp.has(w.note)) planHp.set(w.note, Number(m[1]));
    }
  }
  for (const beat of beats) {
    for (const f of beat.foes) {
      if (f.ally && planHp.has(f.note)) { f.hpNow = planHp.get(f.note); f.carriedFrom = plan; }
    }
  }
  const pcsRead = readPcs(body, index, own.party, sys);
  add(pcsRead.warnings);
  add(peopleRead.warnings);
  const handoutsRead = readHandouts(body, index);

  // Prep: every section no field takes, World State too, and what a reader left over, in Plan order.
  const prep = [];
  // Each leftover is pushed once, keyed as its reader keyed it: a scene section's preamble by its
  // exact title (beats.js), the handouts' and people's by field (each reader joins its sections).
  const leftOnce = new Set();
  const leftover = (sec, key, md) => {
    if (leftOnce.has(key)) return;
    leftOnce.add(key);
    if (md) prep.push({ title: sec.title, md });
  };
  for (const sec of sections) {
    const f = fieldOf(sec.title);
    if (f === null || f === 'world') prep.push({ title: sec.title, md: sec.text });
    else if (f === 'planned' || f === 'contingency') leftover(sec, `scenes:${sec.title}`, beatsRead.preamble[sec.title] || '');
    else if (f === 'handouts') leftover(sec, f, handoutsRead.leftover);
    else if (f === 'people') leftover(sec, f, peopleRead.leftover);
  }

  // Places and maps: every note the Plan links, first seen first; a beat's own paths (a scene
  // note's locations among them) count where its section stands.
  const linked = [];
  const beatsDone = new Set();
  for (const sec of sections) {
    if (!beatsDone.has(sec.title)) {
      beatsDone.add(sec.title);
      beats.forEach((b, i) => {
        if (beatsRead.sections[i] !== sec.title) return;
        linked.push(b.sceneNote, b.place, ...b.spots.map((s) => s.note), ...b.entities, ...b.handouts, ...b.who.map((w) => w.note));
      });
    }
    for (const t of pt.links(sec.text)) linked.push(index.resolve(t));
  }
  const uniq = (list) => [...new Set(list.filter((p) => index.has(p)))];
  const places = uniq(linked).filter((p) => low(fmOf(p).type) === 'location');
  const maps = uniq(linked).filter((p) => low(fmOf(p).doc_type) === 'map');

  // Map pairs: a GM map and the map players see. The GM map's `player_version` names it (a name pair
  // pairs nothing since 1.14.0); a twin the Plan does not link is found in the index. A map with no
  // partner is not listed, and a broken `player_version` link is simply no pair (and no throw).
  const isMap = (p) => p !== null && index.has(p) && low(fmOf(p).doc_type) === 'map';
  const mapPairs = [];
  const pairSeen = new Set();
  const pair = (gm, player) => {
    if (!isMap(gm) || !isMap(player) || gm === player || pairSeen.has(`${gm}\n${player}`)) return;
    pairSeen.add(`${gm}\n${player}`);
    mapPairs.push({ gm, player });
  };
  const allMaps = index.notes().filter(isMap);
  // A GM map's player map: its `player_version` when that resolves to a map. A
  // `player_version` that names no note, or a note that is no map, warns on a GM map the Plan links: the
  // GM asked for a pair the sheet cannot make from it.
  const playerVersionWarning = (gm) => {
    const t = fmTarget(fmOf(gm).player_version);
    const named = t ? index.resolve(t) : null;
    if (!t || (isMap(named) && named !== gm)) return;
    const why = named === gm ? 'is this map itself' : named !== null ? 'is not a map (no doc_type: map)'
      : ((index.linkProblem(t) || {}).text || `[[${t}]] matches no note in the vault`).replace(`[[${t}]] `, '');
    warnings.push({ kind: 'map-pair', note: gm, text: `its player_version [[${t}]] ${why}` });
  };
  // The one pairing rule, which the leak check's Keeper pictures use too (keeper-pictures.js).
  const playerOf = (gm) => playerMapOf(gm, { versionTarget: (g) => fmTarget(fmOf(g).player_version), resolve: (t) => index.resolve(t), isMap });
  const playerFor = new Map(allMaps.map((g) => [g, playerOf(g)]));

  // The maps the GM may Show the players: every map the player site would publish, bar the GM half of a pair.
  // A manifest that does not read leaves the list empty (nothing is known to publish) and says so.
  let manifest = null;
  let manifestRead = true;
  try {
    manifest = loadManifest(vaultPath, { warn: () => {} });
  } catch (err) {
    manifestRead = false;
    warnings.push({ kind: 'map-list', note: null, text: 'the publish list could not be read: no map can be Shown' });
  }
  // A GM half also by its `(GM)` name or `keeper_overlay: true`: it pairs nothing then, but is never Shown.
  const gmHalves = new Set([...allMaps.filter((g) => gmNamed(g, fmOf(g)) || overlayOn(fmOf(g).keeper_overlay)), ...[...playerFor].filter(([, v]) => v).map(([g]) => g)]);
  // A folder player_site.folder_map leaves out is not published, as the scanner says (a vault with no map set,
  // no site set up, leaves each map to its own publish rule).
  const folderMap = publishConfig.folder_map && typeof publishConfig.folder_map === 'object' ? publishConfig.folder_map : {};
  const folderMapped = (rel) => !Object.keys(folderMap).length || !rel.includes('/') || mapFolder(rel.slice(0, rel.lastIndexOf('/')), folderMap) !== null;
  // The one publish decision, for a map and for a person's note alike.
  const publishes = (rel) => publishesPage(decidePage({ rel, frontmatter: fmOf(rel) }, { rel, publishConfig, manifest, folderMapped: folderMapped(rel) }));
  // The handouts that may be Shown (#919): the site's papers (document, its alias handout, prop), not maps and not a
  // GM's copy, that the player site publishes as a full page (a stub page shows its name only). A prop also as the
  // site reveals it: withheld, it is unrevealed (props/collection.js), so never Shown (PRENTICE review 1).
  const PAPERS = new Set(['document', 'handout', 'prop']);
  const showableDoc = (p) => {
    const fm = fmOf(p);
    const type = low(fm.type);
    if (!PAPERS.has(type) || isMap(p) || GM_SUFFIX.test(stemOf(p)) || !publishes(p) || publishMode(fm) === 'stub') return false;
    return type !== 'prop' || !isWithheld(fm);
  };
  // The strict publish settings, read once: the Hand over lists and the seen list below all need them.
  let strict = null;
  if (manifestRead) { try { strict = loadPublishConfig(vaultPath, {}, () => {}, { quietStops: true, deps }); } catch { strict = null; } }
  // a paper under a folder player_site.hide.folders names is never on the player site, so never Shown (#932 review);
  // with the settings unread, no paper can be told safe
  const hiddenDir = (rel) => matchExcludedDir(rel.includes('/') ? rel.slice(0, rel.lastIndexOf('/')) : '', strict.exclude_dirs);
  const showableDocs = !manifestRead || !strict ? [] : index.notes().filter((p) => showableDoc(p) && !hiddenDir(p)).sort();
  // a map too: one under a hidden folder is never Shown (#932 review, the same gap the papers had)
  const showableMaps = !manifestRead || !strict ? [] : allMaps.filter((m) => !gmHalves.has(m) && publishes(m) && !hiddenDir(m)).sort();
  for (const p of maps) {
    playerVersionWarning(p);
    pair(p, playerFor.get(p));
    // p as the player map: any GM map that points at it, by field or by name
    for (const g of allMaps) if (g !== p && playerFor.get(g) === p) pair(g, p);
  }

  // A link to nowhere anywhere in the Plan warns once (beats warn for theirs; the same text merges).
  for (const w of warnings) if (w.note === null) warnedLinks.add(low(w.text));
  for (const t of pt.links(body)) if (index.resolve(t) === null) warnLink(t);

  // A map is never a place the party stands at (final review O5, carried to the beats by the scoped check): a beat's
  // place or a hub spot whose note is a map, or a GM map half, keeps its words and its key but no note, so it is
  // never linked as a place, in the Table Log's Last placed at the table or Places the party went, where reveal_scan
  // would offer to publish a GM map. Done here, after the maps above are read, so the Plan's own map links still count.
  const notAPlace = (p) => Boolean(p) && (isMap(p) || gmHalves.has(p));
  for (const b of beats) {
    if (notAPlace(b.place)) { if (!b.placeText) b.placeText = stemOf(b.place); b.place = null; b.placeFrom = null; }
    for (const sp of b.spots || []) if (notAPlace(sp.note)) sp.note = null;
  }

  const runLong = readRunLong();
  const scenes = readScenes();

  const model = {
    system,
    rules: sys.describe(),
    campaign,
    withheldWords,
    sideColours,
    rowDamageBox,
    plan,
    session: { index: sessionIndex, title, chapter, number },
    brief: { overview: joined('overview'), world: joined('world'), stops: joined('stops') },
    handouts: handoutsRead.handouts,
    pcs: pcsRead.pcs,
    // the party's companions (#982): every living `companion: true` npc or creature, placed on a scene as a PC is
    companions: readCompanions(index),
    partyFrom: own.from,
    unmatchedPcLines: pcsRead.unmatched,
    beats,
    scenes,
    people: peopleRead.people,
    places,
    maps,
    mapPairs,
    threads: joined('threads'),
    runLong,
    prep,
    cast: [],
    groups: [],
    notes: {},
    links: {},
    warnings: [],
  };

  // Links: every [[target]] in every string of the model, and in the Plan's own text (a field that
  // took a link as a path, such as a beat's who, still answers for it), as written.
  for (const s of [body, ...stringsOf([model.session, model.brief, model.handouts, model.pcs, model.unmatchedPcLines,
    model.beats, model.people, model.threads, model.prep])]) {
    for (const t of pt.links(s)) if (!Object.prototype.hasOwnProperty.call(model.links, t)) model.links[t] = index.resolve(t);
  }

  if (plan) add(completeness(body, model, { resolve: (t) => index.resolve(t) }));
  // The index's warnings about notes this sheet touches (a note a warning names among them, such
  // as a PC whose frontmatter does not parse), and those about the vault as a whole. Each touched
  // note's portraits (its unmasked one too) are looked for first, so one that matches no picture warns here.
  const touched = new Set([...stringsOf(model), ...warnings.map((w) => w.note)].filter((x) => index.has(x)));
  for (const p of touched) { portraitOf(p); unmaskOf(p); }
  index.loadNames();
  add(index.warnings.filter((w) => w.note === null || w.kind === 'unreadable-folder' || touched.has(w.note)));
  const kept = new Set();
  for (const w of warnings) {
    const k = JSON.stringify([w.kind, w.note, w.text]);
    if (kept.has(k)) continue;
    kept.add(k);
    model.warnings.push({ kind: w.kind, note: w.note === undefined ? null : w.note, text: w.text });
  }

  // Notes: one per note path anywhere in the model.
  for (const s of stringsOf(model)) {
    if (!index.has(s) || model.notes[s]) continue;
    model.notes[s] = noteOf(s);
  }
  if (plan && !model.notes[plan]) model.notes[plan] = noteOf(plan, fm);
  // Places the party can go (plan 6a Task 7): every location note in the vault, keyed for its place beat
  // (`pl-<hash>`, keys.js), with the npc and creature notes whose `location` links it, and its own entry in
  // `placeNotes` (as `notes` holds one), for its name and picture on both screens. `notes` stays the notes this
  // sheet touches. A `location` that names no place places nobody.
  // A map is never a place to go (final review O5), even typed `location`: its GM half would go behind a panel and
  // into the Table Log, where wrap-up's reveal_scan would offer to publish it. Every `doc_type: map` note, the GM
  // half of every pair among them, stays out of placeKeys, placeNotes and Move them's list.
  const locations = index.notes().filter((p) => low(fmOf(p).type) === 'location' && !isMap(p) && !gmHalves.has(p)).sort();
  const isPlace = new Set(locations);
  model.placeKeys = Object.fromEntries(locations.map((p) => [p, placeKey(p)]));
  model.placePeople = {};
  for (const p of index.notes()) {
    const pfm = fmOf(p);
    if (!['npc', 'creature'].includes(low(pfm.type))) continue;
    const t = fmTarget(pfm.location);
    const at = t ? index.resolve(t) : null;
    if (!at || !isPlace.has(at)) continue;
    (model.placePeople[at] = model.placePeople[at] || []).push(p);
  }
  for (const list of Object.values(model.placePeople)) list.sort();
  model.placeNotes = Object.fromEntries(locations.map((p) => [p, model.notes[p] || noteOf(p)]));
  // The cast is read last: its notes are never "touched", and its warnings stay on each entry.
  model.cast = readCast(index, { carried, sides, system: sys });
  // the group notes whose stat lines the Fight's Add offers (#880)
  model.groups = readGroups(index, { system: sys });
  model.sidesCarried = sidesCarried;
  // Added last, so these paths make no `notes` entries or links of their own: a Plan that names no map reads as before.
  model.showableMaps = showableMaps;
  // A foe's starting seen: it publishes, or an earlier played session named it. A publish list that does
  // not read leaves nothing known to publish, so nothing starts seen.
  model.seenFrom = {};
  // whether a note publishes to the player site (null when the publish list or settings cannot be read): the seen list
  // and End of night's House Rules (their alias rewrite) both ask it
  let publishesToPlayers = null;
  if (!manifestRead) {
    model.warnings.push({ kind: 'seen-list', note: null, text: 'the publish list could not be read: no foe starts seen, and names from earlier sessions are not read either' });
  } else {
    // The strict answer, for a name the players will read: the player site is on, the note is not under a
    // hidden folder, and the page decision is made with the config-shaped settings (exclude_drafts and the
    // rest), as the build makes it. The Hand over lists above take only its hidden folders, not its site switch.
    if (!strict) {
      model.warnings.push({ kind: 'seen-list', note: null, text: 'the publish settings could not be read: no foe starts seen, and names from earlier sessions are not read either' });
    } else {
      const strictMap = strict.folder_map && typeof strict.folder_map === 'object' ? strict.folder_map : {};
      const strictMapped = (rel) => !Object.keys(strictMap).length || !rel.includes('/') || mapFolder(rel.slice(0, rel.lastIndexOf('/')), strictMap) !== null;
      publishesToPlayers = (rel) => strict.switches.site === true
        && !hiddenDir(rel)
        && publishesPage(decidePage({ rel, frontmatter: fmOf(rel) }, { rel, publishConfig: strict, manifest, folderMapped: strictMapped(rel) }));
      // With no Plan, a session not filed yet reads every session up to and including `after` (as readCarried does).
      model.seenFrom = readSeen({
        vaultPath, index, sessionIndex: sessionIndex || (plan ? given.after : null) || null, after: plan ? null : given.after || null, publishes: publishesToPlayers, config: strict, deps,
      });
    }
  }
  // What the players' screen needs of each: its name and its picture.
  // A paper a Handouts row names is the GM's to hand over, published yet or not (#959, Ant: "just because I print it
  // out, doesnt mean I dont also want to show it on the big screen"): showable by its picture, unless the row says it is
  // the Keeper's, the note is a GM's copy or a map, or the player site hides its folder. Unread settings: none.
  // Held back (both reviews of #959): a note any table row of the Plan marks as the Keeper's, the comments in it
  // included (once the Keeper's, never offered, as pictures.js rules); a row only inside a gm-only part; a withheld note
  // (an unrevealed prop, a secret name: kept as #919 ruled); a note whose own file name, name or picture says Keeper.
  const rowNotes = (text) => {
    const out = [];
    for (const line of String(text || '').split('\n')) {
      if (!line.includes('|') || !line.includes('[[')) continue;
      for (const m of line.matchAll(/\[\[([^\]|#]+)/g)) { const n = index.resolve(m[1].trim()); if (n) out.push({ n, line }); }
    }
    return out;
  };
  const keeperRowNotes = new Set(rowNotes(body).filter((x) => KEEPERS.test(x.line)).map((x) => x.n));
  const publicRowNotes = new Set(rowNotes(splitGm(body).pub).map((x) => x.n));
  const keeperNote = (p) => {
    const fm = fmOf(p);
    const pic = portraitOf(p);
    return KEEPERS.test(stemOf(p)) || KEEPERS.test(String(fm.name || '')) || Boolean(pic && KEEPERS.test(path.posix.basename(pic)));
  };
  const handoutDocs = !manifestRead || !strict ? [] : (model.handouts || []).filter((h) => {
    const p = h && h.note;
    if (!p || !index.has(p) || isMap(p) || GM_SUFFIX.test(stemOf(p)) || hiddenDir(p)) return false;
    if (!PAPERS.has(low(fmOf(p).type)) || isWithheld(fmOf(p))) return false;
    if (keeperRowNotes.has(p) || !publicRowNotes.has(p) || keeperNote(p)) return false;
    return !KEEPERS.test([h.name, h.scene, h.status, h.text].join(' '));
  }).map((h) => h.note);
  model.showableDocs = [...new Set([...showableDocs, ...handoutDocs])].sort();
  // the pictures the GM may Show (#951): embedded in a beat's own words or named by a Handouts row, never the Keeper's;
  // one under a folder the player site hides is never Shown, as a map or a paper there is not (#932 review)
  // with the publish settings unread no picture can be told safe from a hidden folder, as no map or paper can (Codex)
  model.showablePics = !manifestRead || !strict ? [] : showablePictures(beats, model.handouts, index, { planBody: body, splitGm }).filter((p) => !hiddenDir(p));
  for (const h of model.handouts || []) { const pic = handoutPicture(h.name, index); if (pic && model.showablePics.includes(pic)) h.pic = pic; }
  // a paper's name as the rest of the sheet names a note (cold drive D8: the chip read "Ashworth Chandernagore Chit" where
  // its own heading is "Ashworth's Chandernagore Chit"): its own name, else its file's name as words (notes.js shownName)
  model.docNotes = Object.fromEntries(model.showableDocs.map((m) => {
    const mfm = fmOf(m);
    const body = index.has(m) ? index.read(m).body : '';
    // the GM's caption; the players' is the player site's reading of its name (#981): `named`, `playerName`
    const own = index.has(m) ? index.ownName(m) : '';
    return [m, { path: m, name: shownName(mfm, body, m).name, named: Boolean(own), playerName: own ? shownName(mfm, body, m, own).name : '', type: low(mfm.type), docType: low(mfm.doc_type), withheld: isWithheld(mfm), portrait: portraitOf(m) }];
  }));
  model.mapNotes = Object.fromEntries(showableMaps.map((m) => {
    const mfm = fmOf(m);
    // the GM's caption is its `name:`; the players' is that name as the player site publishes it (#981 review)
    const own = index.fieldName(m);
    const gmOwn = typeof mfm.name === 'string' ? mfm.name.trim() : '';
    const named = Boolean(own);
    return [m, { path: m, name: gmOwn || stemOf(m), named, playerName: own, type: low(mfm.type), docType: 'map', withheld: isWithheld(mfm), portrait: portraitOf(m) }];
  }));
  // The Stage's Maps group (maps, 1.14.0): for each place, its own maps, the Plan's, then the nearest ancestor's
  // (map-group.js), by mapsOf's halves (keeper: the GM's view holds GM halves and GM-only maps). Every map is listed to
  // the GM whatever it publishes; `show` is the player half only, and only when it is a showable map: a GM half is
  // never offered (the players' view still decides each Show, players.js overlayOf).
  Object.assign(model, readMapGroups());
  // End of night (spec 5.7): the system's end-of-session step, and on a CoC campaign the House Rules' Luck line, read
  // from the Overview's player-safe published view (the House Rules page's own text), since a reminder may go up on
  // the players' screen. Added last: its words are no note paths.
  const rules = houseRulesFor(vaultPath, index, { deps, publishes: publishesToPlayers });
  model.endOfNight = endOfNightFor(system, { houseRules: rules.text, leaks: rules.leaks });
  return model;

  function readMapGroups() {
    const objs = new Map();
    const objOf = (rel) => {
      if (!rel || !index.has(rel)) return null;
      if (!objs.has(rel)) objs.set(rel, { rel, frontmatter: fmOf(rel), markdown: isMap(rel) ? index.read(rel).body || '' : '' });
      return objs.get(rel);
    };
    const found = mapsOf(allMaps.map(objOf), { resolve: (t) => objOf(index.resolve(t)), publishes: () => true, keeper: true });
    const picOf = (n, key) => (n ? portraitOf(n.rel) || (key ? index.picture(key) : null) : null);
    const shown = new Set(showableMaps);
    // What a player map shows the players, as the player site makes its page (keeper-pictures.js playerPicturesOf, with
    // the site's own strip rules, as the Keeper set reads a shown map): its picture or page, never one its GM Notes, a
    // gm-only block or a hidden field holds. The raw picture above stays the GM's own view; Show and /players/map use
    // this alone. With the settings unread nothing is shown (no map is showable then either).
    const rules = strict ? { excludeSections: strict.exclude_sections, excludeCallouts: strict.exclude_callouts, excludeFields: strict.exclude_fields || [], fieldOverrides: (strict.overrides || {}).fields || {} } : null;
    const shownOf = (rel) => {
      if (!rel || !rules || !shown.has(rel) || gmHalves.has(rel) || !index.has(rel)) return { pic: null, page: null };
      const first = playerPicturesOf({ rel, frontmatter: fmOf(rel), markdown: index.read(rel).body || '' }, rules, null, MAP_FILE)[0];
      if (!first) return { pic: null, page: null };
      if (MAP_PAGE.test(first.key)) return { pic: null, page: index.mapPage(first.key) };
      return { pic: (first.from === 'portrait' ? portraitOf(rel) : null) || index.picture(first.key), page: null };
    };
    const entryOf = (e) => ({
      note: e.note.rel,
      title: e.title,
      player: e.player ? e.player.rel : null,
      gm: e.gm ? e.gm.rel : null,
      overlay: e.overlay,
      pic: { player: picOf(e.player, e.picture.player), gm: picOf(e.gm, e.picture.gm) },
      // an interactive map's page per half (the GM page opens it at /map/page; Show the players serves the player half's)
      page: { player: e.player ? index.mapPage(e.picture.player) : null, gm: e.gm ? index.mapPage(e.picture.gm) : null },
      shown: shownOf(e.player ? e.player.rel : null),
      interactive: e.interactive,
    });
    const withShow = (x) => Object.assign(x, { show: Boolean(x.player && (x.shown.pic || x.shown.page)) });
    const byPlace = new Map();
    const all = [];
    for (const [placeRel, list] of found.byPlace) {
      const out = list.map((e) => withShow(entryOf(e)));
      byPlace.set(placeRel, out);
      all.push(...out);
    }
    // a Plan-linked map with no place still shows, by itself: a GM half alone is GM-only
    const loose = []; // the placeless entries made here, so a Plan linking both halves of a pair lists it once
    const planMaps = [...new Set(maps.map((rel) => {
      const hit = [...all, ...loose].find((e) => e.note === rel || e.player === rel || e.gm === rel);
      if (hit) return hit;
      const isGmHalf = gmHalves.has(rel);
      // both halves of a pair with no place, by the one pairing rule: the Plan may link either
      const twin = isGmHalf ? playerFor.get(rel) : null;
      const player = isGmHalf ? (twin && !gmHalves.has(twin) ? twin : null) : rel;
      const gm = isGmHalf ? rel : (allMaps.find((g) => g !== rel && playerFor.get(g) === rel) || null);
      const fm = fmOf(rel);
      const view = (n) => {
        if (!n) return { pic: null, pg: null };
        const first = picturesOf(fmOf(n), index.read(n).body || '', null, n, MAP_FILE)[0];
        // no portrait: its first embedded picture, as picOf has it for a placed map (an .html one is its page)
        return { pic: portraitOf(n) || (first && !MAP_PAGE.test(first.key) ? index.picture(first.key) : null),
          pg: first ? index.mapPage(first.key) : null };
      };
      const p = view(player);
      const g = view(gm);
      const own = isGmHalf ? g : p;
      const made = withShow({ note: rel, title: String(fm.name || '').trim() || stemOf(rel), player, gm, overlay: Boolean(gm && player && overlayOn(fmOf(gm).keeper_overlay)),
        pic: { player: p.pic, gm: g.pic }, page: { player: p.pg, gm: g.pg }, shown: shownOf(player),
        interactive: !own.pic && Boolean(own.pg) });
      loose.push(made);
      return made;
    }))];
    // the build's one parent rule (place-tree.js), by the run sheet's link lookup
    const parentOf = parentByField({ fieldsOf: fmOf, resolve: (t) => index.resolve(t) });
    const out = {};
    const nothing = mapGroup(null, { byPlace, planMaps, parentOf });
    if (nothing.plan.length) out[''] = nothing;
    for (const p of locations) {
      const g = mapGroup(p, { byPlace, planMaps, parentOf });
      if (g.place.length || g.up.length) out[p] = g;
    }
    // The campaign maps (Map mode): the maps whose `map_of` names the Campaign Overview, as mapsOf resolves any place
    // (the run sheet's link lookup, then the note's type), interactive ones first. Several are legal (a 2D world map
    // and a 3D one); none, no Map button.
    const overviews = new Set(index.notes().filter((p) => low(fmOf(p).type) === 'campaign_overview'));
    const campaign = [...byPlace].filter(([p]) => overviews.has(p)).flatMap(([, list]) => list);
    campaign.sort((a, b) => Number(b.interactive) - Number(a.interactive));
    // The GM's map pages (server.js shownMap refuses each as the players' page, by its real file): every `.html` any map
    // note names that is not the players' (every GM half, GM-only map and map the site does not show, whole; a shown
    // map's parts the players do not read), whether or not the Stage lists that note, so no grouping can let one out.
    const gmMapPages = new Set();
    for (const rel of allMaps) {
      const body = index.read(rel).body || '';
      const raw = picturesOf(fmOf(rel), body, null, rel, MAP_FILE).map((x) => x.key);
      for (const name of pathNamesOf({ frontmatter: fmOf(rel), markdown: body })) raw.push(path.posix.basename(name));
      const open = rules && shown.has(rel) && !gmHalves.has(rel) ? new Set(playerPicturesOf({ rel, frontmatter: fmOf(rel), markdown: body }, rules, null, MAP_FILE).map((x) => x.key)) : new Set();
      for (const key of raw) {
        if (!MAP_PAGE.test(key) || open.has(key)) continue;
        const pg = index.mapPage(key);
        if (pg) gmMapPages.add(pg);
      }
    }
    // a player page that is one of those GM pages (by its real file) is never Show'n (server.js shownMap refuses it): no
    // Show for it, so the Stage never says it is up
    const gmFiles = new Set([...gmMapPages].map((g) => mapFileOf(vaultPath, g)).filter(Boolean));
    if (gmFiles.size) {
      for (const e of new Set([...all, ...planMaps, ...campaign])) {
        if (e.show && e.shown && e.shown.page && gmFiles.has(mapFileOf(vaultPath, e.shown.page))) e.show = false;
      }
    }
    return { mapGroups: out, campaignMaps: campaign, gmMapPages: [...gmMapPages].sort() };
  }

  // The index's answer, asked once per note (a picture that cannot be found is its warning).
  function portraitOf(p) {
    if (!portraits.has(p)) portraits.set(p, index.has(p) ? index.portrait(p) : null);
    return portraits.get(p);
  }

  function noteOf(p, ownFm) {
    const read = index.has(p) ? index.read(p) : { fm: ownFm || {}, unreadable: false };
    const nfm = read.fm || {};
    const portrait = portraitOf(p);
    // the GM's reading (`gm`, `shown`) and the players' (`own`, `seen`: the player site's reading of its name, #981): the
    // GM's screens keep the true name; the players' screen reads only `named` and `playerName`
    const gm = index.has(p) ? index.gmName(p) : gmName(nfm, '');
    const own = index.has(p) ? index.ownName(p) : ownName(nfm, '');
    const shown = shownName(nfm, read.body, p, gm);
    const seen = shownName(nfm, read.body, p, own);
    const person = PERSON_TYPES.has(low(nfm.type));
    return {
      path: p,
      // its own name (`name:`, else its `# heading`), else its file's name as words (#950)
      name: shown.name,
      // whether the players may see a name, and which (`playerName`): a person's file's name too (cold drive D1), never
      // a disguise's (notes.js shownName); a place or a paper only by a name of its own, as before (an unnamed place goes
      // up captionless)
      named: person ? seen.named : Boolean(own),
      playerName: seen.name,
      // the same for the GM's own screens
      gmNamed: person ? shown.named : Boolean(gm),
      type: low(nfm.type),
      withheld: isWithheld(nfm),
      unseenAs: typeof nfm.unseen_as === 'string' ? nfm.unseen_as.trim() : '',
      unreadable: Boolean(read.unreadable),
      portrait,
      location: typeof nfm.location === 'string' ? nfm.location : '',
      docType: low(nfm.doc_type),
      aliases: nameList(nfm.aliases),
      // a place's title, by the one rule (place-name.js); null for any other note
      title: low(nfm.type) === 'location' ? placeTitle(p, nfm, gm) : null,
      unmask: unmaskOf(p),
    };
  }

  // A disguised NPC's true self, behind the sheet's Unmask: only a note with one `unmasked_name` has
  // one (a `gm_aliases` name alone is no disguise). The name is read as reveal reads it (a link is the
  // name it links); a value that names no one, or several names (which reveal refuses), gives no Unmask
  // and a warning, as does a true face with no true name. Its face is null and its play-as '' when the
  // note gives none. Asked once per note, as the portrait is.
  function unmaskOf(p) {
    if (!unmasks.has(p)) {
      const nfm = index.has(p) ? index.read(p).fm || {} : {};
      const names = unmaskedNames(nfm);
      const unread = unmaskedNameUnread(nfm);
      const noSheet = ': no Unmask on the sheet';
      if (names.length > 1) warnings.push({ kind: 'unmask', note: p, text: `unmasked_name is a list of ${names.length} names; give it the one true name${noSheet}` });
      else if (unread !== null) warnings.push({ kind: 'unmask', note: p, text: `unmasked_name holds ${unread}, which names no one${noSheet}` });
      else if (names.length === 0 && nameList(nfm.unmasked_portrait).length > 0) {
        warnings.push({ kind: 'unmask', note: p, text: `unmasked_portrait is set but unmasked_name is empty${noSheet}` });
      }
      const name = names.length === 1 ? names[0] : null;
      unmasks.set(p, name ? { name, portrait: index.portrait(p, 'unmasked_portrait'), playAs: unmaskedPlayAsOf(p, index), since: carried ? carried.unmaskedSince(p) : null } : null);
    }
    return unmasks.get(p);
  }

  // The allies' carried vitals: `{ of(note) }` gives `{ hp, log }`, from the latest Table Log before this
  // session whose vitals name the ally (an empty HP cell is passed over; an unreadable one stops the
  // walk with `hp` null), or null. MP, SAN and FP (step 6b: CoC's and GURPS's columns) walk the same way,
  // each on its own: `mp`, `san` and `fp` are on it when a log gave one (null when its cell was unreadable),
  // and `hp` and `log` are null when only a pool was found. A log with no such column gives that pool nothing.
  // Luck is a PC's alone and never carried; Energy Reserve is no column, so it is not carried either.
  // The walk goes back through the sessions before this one in the site's story order (story-spine
  // orderedSessions: chapter, then number), never number alone, and counts only played ones: `status`
  // played (or wrap-up, reviewed), or a Play Notes, Export, Table Log or Wrap-Up linked from
  // `documents`. A session's Table Log is its `documents.table_log`, else the one `session-table-log`
  // note whose `session:` names the index; one of another type is not read. Each log is read once, and
  // only as far back as an ally asks. A link that names no note or the wrong type, a Who cell that names
  // no note, and an HP cell that holds no number each warn once, naming the note they are in.
  function readCarried() {
    if (!sessionIndex && !given.after) return null;
    // Page-shaped as the scanner makes them (its displayTitleOf: `title:`, else the stem), so a chapter
    // a session names by title owns it here as on the site. The notes ordered are every note the reader
    // indexes (not only those the site pages), and sessions with equal sort keys (two with no
    // session_number in one chapter) keep the index's path order, where the site keeps its walk order.
    const pages = index.notes().map((p) => ({
      title: stemOf(p), displayTitle: displayTitleOf(fmOf(p), stemOf(p)), frontmatter: fmOf(p), sourcePath: path.join(vaultPath, p), rel: p,
    }));
    const order = orderedSessions(pages);
    // A session in the order: every session before it. One not filed yet (no index, or one the order lacks): every
    // session up to and including `after`, the latest with a Wrap-Up.
    const here = sessionIndex ? order.findIndex((pg) => pg.rel === sessionIndex) : -1;
    const at = here >= 0 ? here : (plan ? -1 : order.findIndex((pg) => pg.rel === given.after) + 1);
    if (at < 1) return null;
    const earlier = order.slice(0, at).map((pg) => pg.rel).reverse();
    const logOf = (s) => {
      const r = tableLogOf(index, s);
      if (r.warning) warnings.push(r.warning);
      return r.log;
    };
    // Per earlier played session, newest first, read when first asked: Map<note path, hit points>.
    const read = [];
    let next = 0;
    const bad = new Set();
    const readNext = () => {
      while (next < earlier.length) {
        const s = earlier[next++];
        if (!isPlayed(index, s)) continue;
        const log = logOf(s);
        if (!log) continue;
        // per carried field: Map<row id, figure>, and the rows whose cell is empty (this log recorded nothing
        // for that copy)
        const figs = {};
        const blank = {};
        for (const f of CARRIED) { figs[f] = new Map(); blank[f] = new Set(); }
        const t = readTableLog(index.read(log).body);
        if (t.unnamed) warnings.push({ kind: 'table-log', note: log, text: `${VITALS}: a table's header row names no column the sheet reads, so it is not read: nobody starts from it` });
        // An empty HP cell is nothing recorded: the walk goes on past it. An unreadable one stops it,
        // for its own ally and copy only.
        const rowKey = (who, copy) => `${low(who)}#${copy > 1 ? copy : 1}`;
        const unreadWho = {};
        for (const f of CARRIED) unreadWho[f] = new Set(t.unread.filter((u) => (u.field || 'hp') === f).map((u) => rowKey(u.who, u.copy)));
        for (const v of t.vitals) {
          const who = index.resolve(v.who);
          if (who === null) {
            if (bad.has(low(v.who))) continue;
            bad.add(low(v.who));
            const why = (index.linkProblem(v.who) || {}).text || `[[${v.who}]] matches no note in the vault`;
            warnings.push({ kind: 'table-log', note: log, text: `${VITALS}: ${why}; nobody starts from that row` });
            continue;
          }
          const id = v.copy > 1 ? `${who}#${v.copy}` : who;
          for (const f of CARRIED) {
            const fig = v[`${f}Now`];
            if ((fig === null || fig === undefined) && !unreadWho[f].has(rowKey(v.who, v.copy))) { blank[f].add(id); continue; }
            if (!figs[f].has(id)) figs[f].set(id, fig === undefined ? null : fig);
          }
        }
        const unread = new Set();
        for (const u of t.unread) {
          const field = u.field || 'hp';
          if (!CARRIED.includes(field)) continue;
          const who = index.resolve(u.who);
          const k = `${who}\u0000${field}\u0000${low(u.cell)}`;
          if (who === null || unread.has(k)) continue;
          unread.add(k);
          warnings.push({ kind: 'table-log', note: log, text: `${VITALS}: the ${COLUMN_WORD[field]} cell "${u.cell}" for [[${u.who}]] holds no number it can read (current/max or current): it starts from its note` });
        }
        // `Unmasked this session`: `- [[Note]] as Name` unmasks, `- [[Note]] masked again` cancels.
        const unmasked = [];
        for (const b of pt.bullets(t.sections.get('Unmasked this session') || '')) {
          const target = pt.links(b.text)[0];
          const note = target ? index.resolve(target) : null;
          if (note !== null) unmasked.push({ note, on: !/\bmasked again\s*[.!]?\s*$/i.test(b.text) });
        }
        // `Sides set`: `- [[Note]]: ally` (foe, ally or neutral), as the writer makes it.
        const sidesSet = [];
        for (const b of pt.bullets(t.sections.get(SIDES_SET) || '')) {
          const target = pt.links(b.text)[0];
          const note = target ? index.resolve(target) : null;
          const m = /\]\]\s*:\s*([A-Za-z]+)\s*[.!]?\s*$/.exec(b.text);
          const side = m ? m[1].toLowerCase() : '';
          if (note === null) {
            const why = target ? ((index.linkProblem(target) || {}).text || `[[${target}]] matches no note in the vault`) : `"${b.text.trim()}" links no note`;
            warnings.push({ kind: 'table-log', note: log, text: `${SIDES_SET}: ${why}; that side is not carried` });
          } else if (!isSide(side)) {
            warnings.push({ kind: 'table-log', note: log, text: `${SIDES_SET}: "${b.text.trim()}" names no side the sheet reads (foe, ally or neutral); that side is not carried` });
          } else sidesSet.push({ note, side });
        }
        read.push({ log, figs, blank, unmasked, sidesSet });
        return true;
      }
      return false;
    };
    const found = new Map();
    let since = null;
    let sides = null;
    return {
      // The side each note was last set to, walking every earlier played log oldest first: a later log's
      // line wins, and within one log the last line does. Reads every earlier log.
      sides() {
        if (sides === null) {
          while (readNext());
          sides = {};
          for (const r of [...read].reverse()) for (const x of r.sidesSet) sides[x.note] = x.side;
        }
        return { ...sides };
      },
      // The log an unmasking began in, walking every earlier played log oldest first: a later
      // `masked again` cancels it, a later unmasking after that begins it afresh. Null when the
      // note is masked. Reads every earlier log, so it is asked only of a note that has an Unmask.
      unmaskedSince(note) {
        if (since === null) {
          while (readNext());
          since = new Map();
          for (const r of [...read].reverse()) {
            for (const u of r.unmasked) {
              if (!u.on) since.delete(u.note);
              else if (!since.has(u.note)) since.set(u.note, r.log);
            }
          }
        }
        return since.get(note) || null;
      },
      // Copy 2 and up read their own row (`Guard 2`), falling back to the note's copy-less row.
      of(note, copy = 1) {
        const id = copy > 1 ? `${note}#${copy}` : note;
        if (!found.has(id)) {
          const hit = {};
          for (const f of CARRIED) {
            for (let i = 0; !hit[f] && (i < read.length || readNext()); i++) {
              const h = read[i].figs[f];
              // a blank row of this copy's own: nothing recorded here, never the copy-less row instead
              if (!h.has(id) && read[i].blank[f].has(id)) continue;
              const k = h.has(id) ? id : note;
              if (h.has(k)) hit[f] = { fig: h.get(k), log: read[i].log };
            }
          }
          let got = null;
          if (Object.keys(hit).length) {
            got = { hp: hit.hp ? hit.hp.fig : null, log: hit.hp ? hit.hp.log : null };
            for (const f of CARRIED) if (f !== 'hp' && hit[f]) got[f] = hit[f].fig;
          }
          found.set(id, got);
        }
        return found.get(id);
      },
    };
  }

  // The Stage's scenes (plan Task 4): a Plan's beats in Plan order, a hub's places each one scene, then the chapter's
  // Scene notes still to play that no beat holds (carry-over). Nothing here throws: a note that does not read
  // gives the entry what it has. The package comes from links the vault holds (the scene note's entities, maps,
  // handouts, backdrop, its `places` block, the Plan's Handouts table by scene), never from a file's name.
  // people: [{ note, name, count, knownAs?, prepNote? }]; things, maps, handouts: strings (a note's path, else the link's
  // target or the row's words); backdrop: a string or ''; treasure: [{ key, text, box }] (its own block) and hoards:
  // [{ note, name, items: [{ text, box }] }] (each foe's), read-only; a carried-over scene's noteBeat: its note as a beat.
  function readScenes() {
    const typeOf = (p) => low(fmOf(p).type);
    const isPerson = (p) => ['pc', 'npc', 'creature'].includes(typeOf(p));
    const targets = (v) => (Array.isArray(v) ? v : (v ? [v] : [])).flatMap((x) => {
      const t = String(x == null ? '' : x);
      const ls = pt.links(t);
      return ls.length ? ls : (t.trim() ? [t.trim()] : []);
    });
    // a link as the package holds it: the note's path, else the picture file it finds (by its vault path, or by name in
    // the pictures folder; one at the root as `./name`, as the Stage lists pictures, so it is never read again as a
    // same-named one in the pictures folder), else the target as written
    const refOf = (t) => {
      const bare = String(t).replace(/^!?\[\[|\]\]$/g, '').split('|')[0].trim();
      const note = index.resolve(t);
      if (note) return note;
      const pic = typeof index.picture === 'function' && index.picture(bare);
      return pic ? listedPath(pic) : bare;
    };
    const refs = (v) => targets(v).map(refOf).filter(Boolean);
    const personOf = (note, name, count = 1) => ({ note, name: name || (note ? stemOf(note) : ''), count });
    const sceneName = (n) => {
      const nfm = fmOf(n);
      const own = [nfm.title, nfm.name].find((v) => typeof v === 'string' && v.trim());
      const h1 = (splitGm(index.read(n).body).pub.match(/^#\s+(.+?)\s*#*\s*$/m) || [])[1];
      return own ? own.trim() : h1 ? h1.replace(/[*_`]/g, '').trim() : stemOf(n).replace(/^Scene[_\s]+/i, '').replace(/_/g, ' ');
    };
    const placesOf = (nfm) => {
      const v = nfm && nfm.places;
      return v && typeof v === 'object' && !Array.isArray(v) ? v : {};
    };
    // the scene note's own package (`places` aside), as plain lists
    const packageOf = (nfm) => {
      // `no_picture` (the Stage's "No picture", #1041): true or false when the GM chose, null when the note says nothing
      const np = String(nfm.no_picture === undefined || nfm.no_picture === null ? '' : nfm.no_picture).trim().toLowerCase();
      const out = { people: [], hidden: [], shown: [], things: [], maps: refs(nfm.maps), handouts: refs(nfm.handouts), backdrop: refs(nfm.backdrop)[0] || '', noPicture: np === 'true' ? true : np === 'false' ? false : null };
      // `entities` is every note the scene links (#1099): its people count as present only where the scene names nobody
      // in an NPCs list of its own (readScenes decides), and a document there is in the scene only when it is a handout too
      for (const p of targets(nfm.entities).map((t) => index.resolve(t)).filter(Boolean)) (isPerson(p) ? out.people.push(personOf(p)) : out.things.push(p));
      out.things = out.things.filter((p) => !['document', 'handout'].includes(typeOf(p)) || out.handouts.includes(p));
      // `hidden`: people in the scene the players are not shown (the Stage saves them here)
      for (const p of targets(nfm.hidden).map((t) => index.resolve(t)).filter(Boolean)) {
        out.hidden.push(p);
        if (!out.people.some((x) => x.note === p)) out.people.push(personOf(p));
      }
      // a hub place's `shown`: people the scene hides at every place, revealed at this one (the Stage saves them here)
      out.shown = targets(nfm.shown).map((t) => index.resolve(t)).filter(Boolean);
      return out;
    };
    const uniqBy = (list, keyOf) => { const seen = new Set(); return list.filter((x) => { const k = keyOf(x); if (seen.has(k)) return false; seen.add(k); return true; }); };
    const keyFor = (notePath) => `sn-${crypto.createHash('sha1').update(String(notePath)).digest('hex').slice(0, 8)}`;

    // The Plan's `### Scene N: ...` headings, paired with the beats in order, so a Handouts row's "Scene 2" finds its beat.
    const norm = (t) => normalise(String(t).replace(/^\s*scene\s+\d+\s*:\s*/i, '').replace(/\((?:hub|routing)\)/gi, '').replace(/\[\[([^\]|]*)\|?([^\]]*)\]\]/g, (_m, a, b) => b || a));
    const numbers = new Map(); // beat key -> the number in its heading
    const headings = [];
    for (const m of String(body).matchAll(/^###\s+(.*?)\s*#*\s*$/gm)) {
      const n = /^\s*scene\s+(\d+)\b/i.exec(m[1]);
      if (n) headings.push({ n: Number(n[1]), text: m[1], link: (pt.links(m[1])[0] || null) });
    }
    const taken = new Set();
    for (const h of headings) {
      const b = beats.find((x) => !taken.has(x.key) && ((h.link && x.sceneNote && index.resolve(h.link) === x.sceneNote) || norm(h.text) === norm(x.title)));
      if (b) { taken.add(b.key); numbers.set(b.key, h.n); }
    }
    // A Scene cell: the whole cell, each `,`/`;` part whole (`The Crown and Anchor`), and a part that names no scene
    // whole split at `&` and `and` (`Research and Rescue` is one scene when the Plan has one by that name, two when it
    // has Research and Rescue apart), always outside links (`[[Scenes/Research and Rescue]]` stays one).
    const hits = (tok, b) => {
      const t = tok.trim();
      if (!t) return false;
      const link = pt.links(t)[0];
      if (link && b.sceneNote && index.resolve(link) === b.sceneNote) return true;
      const num = /^scene\s*(\d+)\s*$/i.exec(t);
      if (num) return numbers.get(b.key) === Number(num[1]);
      return norm(t) === norm(b.title);
    };
    const cellParts = (cell) => {
      const kept = [];
      const masked = cell.replace(/\[\[[^\]]*\]\]/g, (m) => `\u0000${kept.push(m) - 1}\u0000`);
      const unmask = (tok) => tok.replace(/\u0000(\d+)\u0000/g, (_m, n) => kept[Number(n)]);
      const toks = [unmask(masked)];
      for (const part of masked.split(/[,;]/)) {
        const whole = unmask(part);
        toks.push(whole);
        // a part names a scene whole only as one link or plain words: `[[Research]] and [[Rescue]]` still splits
        const oneName = pt.links(whole).length === 0 || /^\s*\[\[[^\]]*\]\]\s*$/.test(whole);
        if (!(oneName && beats.some((x) => hits(whole, x)))) toks.push(...part.split(/&|\band\b/i).map(unmask));
      }
      return toks;
    };
    const rowsFor = (b) => handoutsRead.handouts.filter((h) => cellParts(String(h.scene || '')).some((tok) => hits(tok, b)))
      .map((h) => h.note || h.name).filter(Boolean);

    const out = [];
    try {
      for (const b of beats) {
        const nfm = b.sceneNote ? fmOf(b.sceneNote) : {};
        const base = packageOf(nfm);
        const rows = rowsFor(b);
        const placeBlocks = placesOf(nfm);
        // A place's block, by the note its key names (the writer keys it by the place's path). A key that names no note
        // matches a spot of that name with no note; a key that names several notes (an older `[[Quay]]` once a second
        // Quay was added) matches none, so its shown list lifts no hold anywhere (fail closed).
        const blockFor = (spot) => {
          for (const k of Object.keys(placeBlocks)) {
            const t = pt.links(k)[0] || k;
            const hit = index.resolve(t);
            const byName = !hit && !index.isAmbiguous(t) && !spot.note && norm(t) === norm(spot.name);
            if ((hit && hit === spot.note) || byName) return placeBlocks[k] && typeof placeBlocks[k] === 'object' ? placeBlocks[k] : {};
          }
          return {};
        };
        const spots = b.spots || [];
        const hub = spots.length > 1;
        const whoPeople = (b.who || []).map((w) => personOf(w.note, w.name, w.count || 1));
        // who is here (#1099): the NPCs list, when the scene has one; a scene with none (or one the Stage saved at the table)
        // has only its linked people to go on. The people it holds hidden are always in it (the Stage saved them so).
        const linkedHere = (pk) => (whoPeople.length && low(nfm.made_at) !== 'table' ? pk.people.filter((x) => pk.hidden.includes(x.note)) : pk.people);
        for (const one of hub ? spots : [spots[0] || null]) {
          // a one-place beat has no block of its own for the rest, but the place it picked keeps its saved picture setting
          // (a Plan that links a hub and picks one place still gets that place's `no_picture`, #1041)
          const noBlock = { people: [], hidden: [], shown: [], things: [], maps: [], handouts: [], backdrop: '', noPicture: null };
          const chosen = !hub && one ? packageOf(blockFor(one)) : null;
          const block = hub ? packageOf(blockFor(one)) : chosen ? { ...noBlock, backdrop: chosen.backdrop, noPicture: chosen.noPicture } : noBlock;
          // the place's own mark wins over the scene's; with a mark on, no picture is inherited from anywhere (#1041)
          const pictureOff = (block.noPicture !== null ? block.noPicture : base.noPicture) === true;
          const own = hub ? (one.ofBeat ? whoPeople.filter((w) => (one.people || []).includes(w.note)) : (one.people || []).map((p) => personOf(p))) : (one && one.people && one.people.length ? one.people.map((p) => personOf(p)) : whoPeople);
          out.push({
            key: hub ? one.key : b.key,
            name: hub ? one.name : b.title,
            beat: b.key,
            place: hub ? (one.note || null) : ((one && one.note) || b.place || null),
            made: low(nfm.made_at) === 'table' ? 'table' : 'prep',
            hub: hub ? b.key : null,
            contingency: Boolean(b.contingency),
            // a one-place beat also holds the people the scene note lists (saved at the table), after the Plan's own with their counts
            people: uniqBy([...own, ...block.people, ...(hub ? base.people.filter((x) => base.hidden.includes(x.note)) : linkedHere(base))], (p) => p.note || p.name),
            // the scene's hidden hold every place but where a place shows them; a place's own hidden always hold
            hidden: uniqBy([...base.hidden.filter((x) => !block.shown.includes(x)), ...block.hidden], (x) => x),
            things: uniqBy([...base.things, ...block.things], (x) => x),
            maps: uniqBy([...base.maps, ...block.maps], (x) => x),
            handouts: uniqBy([...base.handouts, ...block.handouts, ...(b.handouts || []), ...rows], (x) => x),
            // a place that took its picture back (its own `no_picture: false`) shows its own place, as in play, not the hub's backdrop
            backdrop: pictureOff ? '' : block.backdrop || (block.noPicture === false ? '' : base.backdrop),
            pictureOff,
            sceneNote: b.sceneNote || null,
            // a scene made at the table and now in the Plan is already a note: the Stage updates it, never makes it again
            // (a hub's places too, when the next Plan spreads it over several: each saves into the note's place block)
            ...(b.sceneNote && low(nfm.made_at) === 'table' ? { savedTo: b.sceneNote } : {}),
            // the scene's treasure (One run sheet, Task 5), read-only on the page: its own Treasure block, then each foe's
            // hoard by foe (both, whatever foes.js's loot rule keeps for wrap-up)
            treasure: ownTreasure.get(b.key) || [],
            hoards: hoardsOf.get(b.key) || [],
          });
          // a person's known-as name (the who line's own words, when they differ from the name) and a foe's prep note
          // (the numbers a beat that cannot fight lacks: foes.js), read-only in Who's here
          for (const p of out[out.length - 1].people) {
            const w = p.note ? (b.who || []).find((x) => x.note === p.note) : (b.who || []).find((x) => !x.note && x.name === p.name);
            if (w && w.knownAs && w.knownAs !== w.name) p.knownAs = w.knownAs;
            const f = p.note ? (b.foes || []).find((x) => x.note === p.note && x.prepNote) : null;
            if (f) p.prepNote = f.prepNote;
          }
        }
      }
      const held = new Set(beats.map((b) => b.sceneNote).filter(Boolean));
      for (const n of runLong.scenes) {
        if (held.has(n)) continue;
        const nfm = fmOf(n);
        const pk = packageOf(nfm);
        const nb = noteBeat(n);
        const listedWho = ((nb && nb.beat.who) || []).map((w) => personOf(w.note, w.name, w.count || 1));
        out.push({
          key: keyFor(n),
          name: sceneName(n),
          beat: null,
          place: targets(nfm.locations).map((t) => index.resolve(t)).find(Boolean) || pk.things.find((p) => typeOf(p) === 'location') || null,
          made: low(nfm.made_at) === 'table' ? 'table' : 'prep',
          hub: null,
          contingency: false,
          // the note's own NPCs list read as a beat's who (with its counts) first, then its package's people
          // (#1099: its linked people only when the note names nobody in an NPCs list, or the Stage made it; hidden always)
          people: uniqBy([...listedWho, ...(listedWho.length && low(nfm.made_at) !== 'table' ? pk.people.filter((x) => pk.hidden.includes(x.note)) : pk.people)], (p) => p.note || p.name),
          hidden: pk.hidden,
          things: pk.things,
          maps: pk.maps,
          handouts: pk.handouts,
          backdrop: pk.noPicture === true ? '' : pk.backdrop,
          pictureOff: pk.noPicture === true,
          sceneNote: n,
          // the scene note read as a Plan beat is (beats.js, foes.js): its prep text, GM notes, Treasure and foes' hoards
          noteBeat: nb ? nb.beat : null,
          treasure: nb ? nb.treasure : [],
          hoards: nb ? nb.hoards : [],
          savedTo: n, // a carried-over scene is already a note: the Stage updates it, never makes it again
        });
      }
    } catch (err) {
      warnings.push({ kind: 'scenes-unreadable', note: null, text: `the run sheet's scenes could not all be read (${firstLine(err.message)})` });
    }
    return out;
  }

  // A carried-over scene note read by the same parsers a Plan's `### [[Scene note]]` beat is read by (beats.js readBeats,
  // foes.js foesFor), for the details panel only: its warnings are the Plan's business, not this note's, so none are kept.
  // Null when it does not read as one beat.
  function noteBeat(n) {
    try {
      const read = readBeats(`## Planned Scenes\n\n### [[${n.replace(/\.md$/i, '')}]]\n`, index);
      const nb = read.beats.length === 1 ? read.beats[0] : null;
      if (!nb || nb.sceneNote !== n) return unreadable(n, 'it does not read as one scene');
      const treasure = nb.treasure.map((t) => ({ key: t.key, text: t.text, box: t.box }));
      const r = foesFor(nb, index, new Set(), carried, sides, sys, [nb]);
      return { beat: nb, treasure, hoards: r.hoards };
    } catch (err) {
      return unreadable(n, firstLine(err.message));
    }
  }
  // one warning per carried-over scene note that gives the details nothing (it prints in `gma table`)
  function unreadable(n, why) {
    warnings.push({ kind: 'scene-unreadable', note: n, text: `a carried-over scene could not be read for its details (${why}): its prep text, treasure and GM notes do not show` });
    return null;
  }

  // If you run long: never above the chapter. The chapter folder is the chapter note's folder,
  // else the nearest folder above the Plan holding a Sessions folder; the vault root is never one.
  function readRunLong() {
    const empty = { nextPlan: null, scenes: [], planning: [], contingencies: beats.filter((b) => b.contingency).map((b) => b.key) };
    let dir = chapter ? path.posix.dirname(chapter) : null;
    if (!dir || dir === '.') {
      dir = null;
      for (let d = plan ? path.posix.dirname(plan) : null; d && d !== '.' && !d.startsWith('..'); d = path.posix.dirname(d)) {
        if (index.notes().some((n) => n.startsWith(`${d}/Sessions/`))) { dir = d; break; }
      }
    }
    if (!dir) {
      if (!plan) return empty;
      warnings.push({ kind: 'no-chapter', note: plan, text: 'the Plan names no chapter and sits in no chapter folder: if you run long, the page has nothing to fall back on' });
      return empty;
    }
    const inChapter = index.notes().filter((n) => n.startsWith(`${dir}/`) && n !== plan);
    let nextPlan = null;
    if (number !== null) {
      nextPlan = inChapter.find((n) => {
        const nfm = fmOf(n);
        if (low(nfm.type) !== 'session-plan') return false;
        const ix = index.resolve(fmTarget(nfm.session) || null);
        return numberOf(nfm, ix, fmTarget(nfm.session) || stemOf(n)) === number + 1;
      }) || null;
    }
    // The scenes to play that no beat holds (#1101), by the prep queue's rule (scene_queue.py): `planned` or `paused`, an
    // older word read as the one it means (`ready` is planned, `modified` played). A paused scene is always offered. A
    // planned one is not when it sits in a session folder (an older layout's history), nor when an earlier session's Plan
    // set it as a beat (`### [[Scene]]`): that is old prep never closed, not a scene held for later.
    const sessionFolder = (n) => n.split('/').slice(0, -1).some((d) => /^sessions$/i.test(d) || /^session[ _]?\d+/i.test(d));
    const earlier = new Set();
    if (number !== null) {
      for (const n of index.notes()) {
        if (n === plan || low(fmOf(n).type) !== 'session-plan') continue;
        const nfm = fmOf(n);
        const k = numberOf(nfm, index.resolve(fmTarget(nfm.session) || null), fmTarget(nfm.session) || stemOf(n));
        if (k === null || k >= number) continue;
        for (const m of String(index.read(n).body || '').matchAll(/^###\s+(.*)$/gm)) {
          for (const l of pt.links(m[1])) { const hit = index.resolve(l); if (hit) earlier.add(hit); }
        }
      }
    }
    const scenes = inChapter.filter((n) => {
      const nfm = fmOf(n);
      if (low(nfm.type) !== 'scene') return false;
      const status = sceneStatusOf(nfm.status);
      if (status === 'paused') return true;
      return status === 'planned' && !sessionFolder(n) && !earlier.has(n);
    });
    const planning = inChapter.filter((n) => n.startsWith(`${dir}/Planning/`)).map((n) => {
      const nfm = fmOf(n);
      return {
        note: n,
        kind: String(nfm.plan_type || nfm.type || ''),
        heads: pt.sections(index.read(n).body, 2).map((s) => s.title).filter(Boolean).slice(0, 8),
      };
    });
    return { ...empty, nextPlan, scenes, planning };
  }
}

// The vault's run sheet settings as the model reads them, alone: the events stream's hello carries them, so a page that
// reconnects (or connected while one changed) draws the vault's values without asking for the whole model.
function runSheetSettings({ vaultPath, deps } = {}) {
  const read = readSettings({ vaultPath, deps });
  const values = read.values || {};
  return { sideColours: readSideColours(values).sideColours, rowDamageBox: readRowDamageBox(values), countsAfterSeconds: readCountsAfter(values) };
}

module.exports = { readRunSheet, readSheet, completeness, runSheetSettings };
