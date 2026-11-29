'use strict';
// Foes: the fight rows. A note's stat block and its numbers are read by the vault's system (systems/: D&D's name,
// AC, HP, initiative and boss counters from `### Stats`; the block itself is kept as written). Works with what it
// has: a foe whose stat block lacks numbers is still a foe, with null numbers and a warning; nothing here throws.

const { stemName } = require('./notes');
const fate = require('../fate');
const { itemKeys } = require('./keys');
const { bullets, links } = require('./plan-text');
const { startingSide } = require('./sides');
const { systemFor } = require('./systems');

const DND = systemFor(null);
// The notes that stand for several people at once (beats.js): a counted link to one gives rows.
const GROUP_TYPES = new Set(['faction', 'organization', 'npc_group']);

// What a note gives a fight row: null for a note the index lacks; `stats` '' when it has none. The system reads the
// stat block and its numbers (`readFoe`), so the place a block is found is one place.
function inspect(notePath, index, system = DND) {
  if (!index.has(notePath)) return null;
  const note = index.read(notePath);
  const fm = note.fm || {};
  const type = String(fm.type || '').toLowerCase();
  const name = String(fm.name || stemName(notePath));
  const read = system.readFoe({ notePath, index, text: note.body });
  const stats = read.stats;
  return { name, type, stats, read, treasure: stats ? index.gmSection(notePath, 'Treasure') : '' };
}

// The starting side of a note (sides.js), from its own frontmatter and stats and the Plan's context:
// `sides` is `{ quickRef: Map(note -> the Quick Reference row's words), partyNotes }`, or null for none.
// `whoText` is what the row's own who line says about it ('' when it says nothing: that is its word); null when
// the row has no who line of its own (a row added in the fight, a cast entry), which then reads every beat's who
// lines about the note (`sides.who`).
function sideOf(notePath, index, sides, whoText = null, statsText = '') {
  const ctx = sides || {};
  return startingSide({
    whoText: whoText !== null ? whoText : (ctx.who && ctx.who.get(notePath)) || '', statsText,
    quickRefText: (ctx.quickRef && ctx.quickRef.get(notePath)) || '',
    fm: index.read(notePath).fm || {},
    partyNotes: ctx.partyNotes || [],
    resolve: (t) => index.resolve(t),
  });
}

function warner(seen, warnings) {
  return (kind, notePath, text) => {
    const k = JSON.stringify([kind, notePath, text]);
    if (seen.has(k)) return;
    seen.add(k);
    warnings.push({ kind, note: notePath, text });
  };
}

// The note-less numbers of a blank row: nothing to read, so every figure is null for the GM to type.
const BLANK_NUMS = () => ({ ac: null, hp: null, init: null, from: {}, legendaryResistance: 0, legendaryActions: 0, recharge: [], rechargeAt: {}, lair: false, lairActions: '', dex: null, speed: null });
const NO_NUMBERS = (name) => `${name}: no numbers in the vault: type them in the fight, or fill them in prep`;

// A blank row's entry: no stat block, so no numbers, for a fight beat the GM types them into (S6-D7). `label` is
// what its rows are called; `notePath` is null for a line with no note. `benched` rows start unticked (D4).
function blankEntry(notePath, label, type, n, side, benched) {
  return { notePath, n, info: { name: label, type, stats: '', treasure: '' }, nums: BLANK_NUMS(), hpStart: null, fpStart: null, prepNote: null, side, benched };
}

// One who entry read for a fight: its note's numbers and how many, or null when it makes no foe. A
// creature with no Stats, or any entry counted more than once with none, warns `no-stats`; so does an
// entry for a beat that `blank`s its statless entries (`blank` is `{ label }`, the name a group note's
// rows go by, or null), which gives them rows with blank numbers instead of none: a creature or counted
// entry ticked in, a single statless NPC benched with no warning. Any other single entry with no Stats is a
// social one: no row, no warning.
// `canFight` is false for a beat that cannot fight (see beatCanFight): the numbers it lacks then go
// into the row's `prepNote` instead of a warning, for the Fight to say when it is wanted (5b).
function entry(notePath, index, count, add, canFight = true, sides = null, whoText = null, system = DND, blank = null) {
  const info = inspect(notePath, index, system);
  if (!info) return null;
  const n = Number.isInteger(count) && count > 0 ? count : 1;
  if (!info.stats) {
    const crowd = info.type === 'creature' || n > 1;
    const label = blank && GROUP_TYPES.has(info.type) && blank.label ? blank.label : info.name;
    // `blank` false is a beat that makes no row for this one (the dead): nothing to type into, so no warning
    if (crowd && blank !== false) add('no-stats', notePath, NO_NUMBERS(label));
    if (!blank || !(crowd || info.type === 'npc')) return null;
    return blankEntry(notePath, label, info.type, crowd ? n : 1, sideOf(notePath, index, sides, whoText, ''), !crowd);
  }
  const { nums, lacks: missing } = info.read;
  let prepNote = null;
  if (canFight) missing.forEach((w) => add(w.kind, notePath, w.text));
  else if (missing.length) prepNote = missing.map((w) => w.text).join('; ');
  if (system.stockNoActions && system.stockNoActions(info.stats)) {
    const text = `${info.name} names a stock stat block but no actions are in the vault: fill them in prep (gma stat-fill)`;
    if (canFight) add('stock-no-actions', notePath, text);
    else prepNote = prepNote ? `${prepNote}; ${text}` : text;
  }
  return { notePath, n, info, nums, hpStart: info.read.hpStart ?? null, fpStart: info.read.fpStart ?? null, prepNote, side: sideOf(notePath, index, sides, whoText, info.stats) };
}

// Can this beat fight: its Type is combat, fight, battle or ambush, or it is a contingency, or its who holds a
// creature or a count above 1. A beat with no type (no field, or an empty one) can.
function beatCanFight(beat, index) {
  if (beat.type === undefined || beat.type === null || !String(beat.type).trim() || beat.contingency) return true;
  if (/\b(?:combat|fight|battle|ambush)\b/.test(String(beat.type))) return true;
  return (beat.who || []).some((w) => (w.count || 1) > 1 || (w.note && index.has(w.note) && String((index.read(w.note).fm || {}).type || '').toLowerCase() === 'creature'));
}

// The fight rows for a list of entries, keyed together so no two share a key, and numbered per
// note across the list (two lines of one creature give `Wolf 1` to `Wolf 5`). An ally starts from
// `carried` (the reader's `{ of(note) }`: `{ hp, log }` from the latest Table Log naming the ally,
// or null) when it has a figure: `hpNow` is that figure and `carriedFrom` the log; `hp` stays the
// note's. A foe never carries, and an ally with no figure has both null. An ally's carried MP, SAN or FP
// (step 6b) is `mpNow`, `sanNow` or `fpNow`, on the row only when carried and the row has that pool.
function rows(entries, beatKey, carried = null, system = DND) {
  const idOf = (e) => e.notePath || `name:${e.info.name}`;
  const paths = entries.flatMap((e) => Array(e.n).fill(idOf(e)));
  const keys = itemKeys(beatKey, 'foe', paths);
  const total = new Map();
  for (const p of paths) total.set(p, (total.get(p) || 0) + 1);
  const at = new Map();
  let k = 0;
  return entries.flatMap((e) => Array.from({ length: e.n }, () => {
    const i = (at.get(idOf(e)) || 0) + 1;
    at.set(idOf(e), i);
    const { info, nums } = e;
    const got = e.side.ally && carried && e.notePath ? carried.of(e.notePath, i) : null;
    const hpNow = got && got.hp !== null ? got.hp : null;
    const sysRow = system.foeRow(nums);
    return {
      key: keys[k++], note: e.notePath || null, name: total.get(idOf(e)) > 1 ? `${info.name} ${i}` : info.name,
      ally: e.side.ally, allyFrom: e.side.allyFrom, allyBy: e.side.allyBy, ac: nums.ac, hp: nums.hp, init: nums.init,
      legendaryResistance: nums.legendaryResistance, legendaryActions: nums.legendaryActions,
      recharge: nums.recharge, rechargeAt: nums.rechargeAt, lair: nums.lair, lairActions: nums.lairActions, stats: info.stats,
      ...sysRow,
      hpNow, carriedFrom: hpNow === null ? null : got.log, prepNote: e.prepNote, hpStart: e.hpStart,
      ...carriedPools(got, sysRow),
      ...(e.fpStart == null ? {} : { fpStart: e.fpStart }),
      ...(e.benched ? { benched: true } : {}),
    };
  }));
}

// The pools an ally carried from an earlier Table Log, for those its row holds: { mpNow, sanNow, fpNow }.
function carriedPools(got, row) {
  const out = {};
  if (!got) return out;
  for (const k of ['mp', 'san', 'fp']) if (typeof got[k] === 'number' && row[k] !== undefined && row[k] !== null) out[`${k}Now`] = got[k];
  return out;
}

// One note's foes, `count` of them. Exported for the Fight's Add (step 5).
function foesOf(notePath, index, count = 1, beatKey, seen = new Set(), carried = null, sides = null, system = DND) {
  const warnings = [];
  const e = entry(notePath, index, count, warner(seen, warnings), true, sides, null, system);
  return { foes: e ? rows([e], beatKey, carried, system) : [], warnings };
}

// A line with no note: counted (`Tarred dockhands x4`), blank rows named and numbered by the line's words, which
// are all there is to read its side from; single (`The shikarri`), one benched row with no warning, as D4 gives a
// statless NPC.
function noteless(w, whoText, sides, add) {
  const label = w.name;
  const single = !(w.count > 1);
  if (!single) add('no-stats', null, NO_NUMBERS(label));
  const side = startingSide({ whoText, quickRefText: '', statsText: '', fm: {}, partyNotes: ((sides || {}).partyNotes) || [], resolve: null });
  return blankEntry(null, label, '', single ? 1 : w.count, side, single);
}

// Every `who` entry of a beat, planned or contingency. `seen` carries one Plan's warnings across beats;
// `carried` is the allies' carried vitals, as `rows` reads them.
// `others` is every beat of the Plan: a contingency's Then links skip people a planned beat already lists.
function foesFor(beat, index, seen = new Set(), carried = null, sides = null, system = DND, others = []) {
  const warnings = [];
  const add = warner(seen, warnings);
  const entries = [];
  const texts = [];
  const doneNotes = new Set();
  const canFight = beatCanFight(beat, index);
  for (const w of beat.who || []) {
    const wants = `${w.wants || ''} ${w.knownAs || ''}`.trim();
    // a fight beat's statless entries get blank rows: a group note's rows go by the line's own words
    // (the dead are bodies, never fighters: they get none)
    const blank = canFight ? (w.dead ? false : { label: w.knownAs && w.knownAs !== w.name ? w.knownAs : '' }) : null;
    const e = w.note ? entry(w.note, index, w.count, add, canFight, sides, wants, system, blank)
      : canFight && !w.dead ? noteless(w, wants, sides, add) : null;
    if (!e) continue;
    // a dead one is a body, never a fighter, stat block or none (CodeRabbit on #887); its treasure still counts
    if (!w.dead) entries.push(e);
    if (doneNotes.has(w.note)) continue;
    doneNotes.add(w.note);
    for (const b of bullets(e.info.treasure)) texts.push({ text: b.text, box: b.box });
  }
  if (!(beat.who || []).length) {
    const kindOf = (p) => (index.has(p) ? String((index.read(p).fm || {}).type || '').toLowerCase() : '');
    // the dead are bodies, never fighters (the who path's rule, lib/fate.js): no row, no warning
    const living = (p) => !fate.isDeadBody(index.read(p).body, index.read(p).fm);
    const people = (paths) => [...new Set(paths)].filter((p) => p && ['npc', 'creature'].includes(kindOf(p)) && living(p));
    if (beat.contingency) {
      // no NPCs block: its Then lines name the people who arrive, so they are ticked, statless ones too (they
      // get a blank row and the warning), minus anyone a planned beat already lists
      const planned = new Set(others.filter((o) => o !== beat && !o.contingency).flatMap((o) => (o.who || []).map((w) => w.note)));
      for (const p of people(links(beat.then || '').map((l) => index.resolve(l))).filter((p) => !planned.has(p))) {
        const e = entry(p, index, 1, add, true, sides, '', system, { label: '' });
        if (!e) continue;
        if (e.benched) { e.benched = false; add('no-stats', p, NO_NUMBERS(e.info.name)); }
        entries.push(e);
      }
      if (entries.length) add('who-from-then', null, `${beat.title}: no NPCs block; its rows come from the people its Then lines link`);
    } else if (canFight) {
      // an older Plan's fight names its people in Entities only: creatures ticked, NPCs benched
      for (const p of people(beat.entities || [])) {
        const e = entry(p, index, 1, add, true, sides, '', system, { label: '' });
        if (!e) continue;
        if (e.info.type === 'npc') e.benched = true;
        entries.push(e);
      }
      if (entries.length) add('who-from-entities', beat.sceneNote || null, `${beat.title}: no NPCs list; the fight rows come from its Entities line (NPCs unticked)`);
    }
  }
  const foes = rows(entries, beat.key, carried, system);
  // A scene that lists its own treasure stands alone: a note's hoard is the same loot in other words.
  const own = (beat.treasure || []).map((t) => t.text);
  const fresh = own.length ? [] : texts;
  const keys = itemKeys(beat.key, 'loot', fresh.map((t) => t.text));
  const treasure = fresh.map((t, i) => ({ key: keys[i], text: t.text, box: t.box, item: index.itemOf(t.text) }));
  return { foes, treasure, warnings };
}

// ---- a group note's stat lines (#880) ----
// A group note (npc_group, faction, organization) holds several kinds of foe, each its own stat line, in any shape a
// GM writes one: a heading or a line in bold names the kind ("⭐ Moreau's Veterans (all use this stat line)",
// "Female Nurses (x6)", "4 gunmen"), and its figures follow, under sub-headings (Characteristics, Derived, Skills...)
// or none. Each kind is read with the system's own reader, as a note's block is; a kind with no HP is no line.
const COUNTED = /[([]\s*[x×]\s*(\d{1,3})\s*[)\]]|\s[x×]\s*(\d{1,3})\s*$/iu;
// the words a stat block's own parts go by: a heading of one of these is a part of the kind above it, never a kind
const PART = /^(?:characteristics|derived(?:\s+\w+)?|stats|statistics|stat block|attributes|skills|combat skills|other skills|attacks|combat attacks|weapons|armou?r|notes|traits(?:\s*[/&]\s*notes)?|special(?:\s+\w+)?|abilities|sanity(?:\s+loss)?|morale|tactics|gm notes|behaviou?r\b.*|spells|equipment|gear|(?:bonus\s+|legendary\s+|lair\s+|mythic\s+)?actions|reactions|traits|features|powers|skills?\s*&\s*\w+|melee|ranged|defen[cs]es)\s*:?$/i;
const plainTitle = (t) => String(t).replace(/[*_`\\]/g, '').replace(/\s+/g, ' ').trim();
// a title with its leading marks (a star, an emoji, a list number) gone
const bare = (t) => plainTitle(t).replace(/^[^\p{L}\d]+/u, '').replace(/^\d+\.\s*/, '').trim();
function headOf(line) {
  const h = /^(#{1,6})[ \t]+(.+?)[ \t]*#*[ \t]*$/.exec(line);
  if (h) return bare(h[2]);
  // a line wholly in bold, short, with no figures but a count: "**⭐ Netmenders (x4)**"
  const b = /^\s*\*\*(.+?)\*\*\s*$/.exec(line);
  if (!b) return null;
  const t = bare(b[1]);
  // a leading count is the kind's own ("**4 gunmen**", CodeRabbit #908); any other figure makes it a line of figures
  if (!t || t.length > 70 || /\d/.test(t.replace(COUNTED, '').replace(/^\d{1,3}\s+(?=\p{L})/u, ''))) return null;
  return t;
}
// The label and count a kind's title gives: brackets and what follows a spaced dash or a colon go; "(x6)" or a leading
// number is the count.
function labelOf(title) {
  let t = title;
  let count = 1;
  const c = COUNTED.exec(t);
  if (c) { count = Number(c[1] || c[2]); t = t.replace(COUNTED, ' '); }
  t = t.replace(/\s*\([^)]*\)/g, ' ').split(/\s+[—–-]\s+|:/)[0].replace(/\s+/g, ' ').trim();
  const lead = /^(\d{1,3})\s+(\p{L}.*)$/u.exec(t);
  if (lead) { count = Number(lead[1]); t = lead[2]; }
  return { label: t, count: Math.max(1, Math.min(20, count)) };
}
// A line holding a run of figures ("STR 70, CON 70, DEX 60", "STR 55 | CON 60 | HP 12", "STR 75 CON 70 DEX 65") is put
// one figure to a line, as the systems' readers take a block; a table row (it starts with |) is left as it is.
const FIGURE = String.raw`(?:STR|CON|SIZ|DEX|INT|POW|APP|EDU|HP|MP|SAN|Luck|DB|Build|Move|MOV|Armou?r|ST|DX|IQ|HT|Will|Per|FP|Speed|Basic Speed|Dodge|Parry|Block|DR|AC|Init(?:iative)?)`;
const FIGURE_AT = new RegExp(String.raw`(?:^|[\s,.;|*])${FIGURE}\b[\s*:]*[+-]?\d`, 'g');
function oneFigureALine(line) {
  if (/^\s*\|/.test(line) || (line.match(FIGURE_AT) || []).length < 2) return [line];
  const flat = line.replace(/\*\*/g, '').replace(/^\s*[*\-\u2022]\s+/, '');
  return flat.split(new RegExp(String.raw`\s*[,;|\u00b7]\s*|\.\s+|\s+(?=${FIGURE}\b[\s:]*[+-]?\d)`)).map((x) => x.replace(/\.\s*$/, '').trim()).filter(Boolean);
}
// a line giving a kind's HP: "HP 12", "**HP:** 11", "**Hit Points** 22"
const HP_AT = /(?:^|[\s,.;|*])(?:HP|Hit Points)\b[\s*:]*\d/i;
function kindsOf(body) {
  const lines = String(body == null ? '' : body).replace(/\r\n?/g, '\n').split('\n');
  let fence = false;
  // each line with the kind title it could open, a heading's or a bold line's
  const cand = lines.map((line) => {
    if (/^\s*(```|~~~)/.test(line)) fence = !fence;
    const head = fence ? null : headOf(line);
    return head && !PART.test(head) ? { head, bold: !/^#{1,6}[ \t]/.test(line) } : null;
  });
  // the lines from i to the next title
  const runHasHp = (i) => {
    for (let j = i + 1; j < lines.length && !cand[j]; j++) if (HP_AT.test(lines[j])) return true;
    return false;
  };
  const kinds = [];
  let cur = null;
  let curHp = false;
  lines.forEach((line, i) => {
    const c = cand[i];
    // a bold line after a kind that has its HP opens another only when its own lines give one (CodeRabbit #908): a
    // bold note or trait ("**• They run when two are down.**") stays in its kind
    if (c && !(c.bold && cur && curHp && !runHasHp(i))) {
      cur = { title: c.head, lines: [] };
      curHp = false;
      kinds.push(cur);
      return;
    }
    if (!cur) return;
    if (HP_AT.test(line)) curHp = true;
    // a heading inside a kind is written as a bold line, so the kind's text is one block for the system's reader
    cur.lines.push(...(/^#{1,6}[ \t]/.test(line) ? [`**${plainTitle(line.replace(/^#+/, ''))}**`] : oneFigureALine(line)));
  });
  return kinds;
}
// groupLines(notePath, index, system) -> [{ label, count, foe }]: `foe` a fight row's foe object (its key the line's
// own), [] for a note that is no group or holds no line with figures.
function groupLines(notePath, index, system = DND) {
  if (!index.has(notePath)) return [];
  const note = index.read(notePath);
  if (!GROUP_TYPES.has(String((note.fm || {}).type || '').toLowerCase())) return [];
  const out = [];
  kindsOf(note.body).forEach((k) => {
    const { label, count } = labelOf(k.title);
    if (!label) return;
    const text = `### Stats\n\n${k.lines.join('\n')}`;
    // the system reads the kind as a person's note: its own frontmatter for the one read
    const one = Object.create(index);
    one.read = (p) => (p === notePath ? { fm: { type: 'npc', name: label }, body: text } : index.read(p));
    const read = system.readFoe({ notePath, index: one, text });
    if (!read.stats || !read.nums || read.nums.hp === null || read.nums.hp === undefined) return;
    const e = { notePath, n: 1, info: { name: label, type: 'npc_group', stats: read.stats, treasure: '' }, nums: read.nums, hpStart: read.hpStart ?? null,
      fpStart: read.fpStart ?? null, prepNote: null, side: { ally: false, allyFrom: null, allyBy: null } };
    const [foe] = rows([e], `group.${notePath}#${out.length + 1}`, null, system);
    out.push({ label, count, foe });
  });
  return out;
}

module.exports = { foesOf, foesFor, sideOf, beatCanFight, groupLines, GROUP_TYPES };
