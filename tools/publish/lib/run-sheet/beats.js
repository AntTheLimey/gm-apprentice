'use strict';
// The beats of a session Plan: each `###` under `## Planned Scenes`, then each under
// `## Contingency Scenes`, read into what the GM sees when the PCs reach that scene.
//
// Works with what it has: a beat missing any part still reads, with '' / [] / null in its place
// and a warning (a prep note, never a condition). Nothing is dropped silently: every line of a
// beat's text is in a field or in `extra`. A line is claimed by a field only when the field holds
// all of it; a line it can hold only part of (a Handouts line with words after the link, a link the
// vault lacks) stays whole in `extra` as well.

const { isCrew } = require('../crew');
const pt = require('./plan-text');
const fate = require('../fate');
const { stemOf, ownName } = require('./notes');
const { nameList, gmAliasList } = require('../processor');
const { placeTitle } = require('./place-name');
const { beatKeys, itemKeys } = require('./keys');
const { playAsOf } = require('./people-from-notes');
const { parseWikilink } = require('../wikilink');
const { markersIn } = require('../markers');

const { LABEL, isBlank, nameKey } = pt;
const { blockKey } = pt;

const SCENE_N = /^\s*scene\s+\d+\s*:\s*/i;
const HUB_MARK = /\s*\((hub|routing)\)\s*/i;
// What a list of links may hold between them and still be only links: `and`, spaces, punctuation.
const SEPARATORS = /[\s,;&.·]+/g;
const onlySeparators = (s) => s.replace(/\band\b/gi, '').replace(SEPARATORS, '') === '';
const LINK_ONLY = /^\s*\[\[([^\]]+)\]\]\s*$/;
// A Place line that starts with one link: group 1 the link, group 2 what follows it.
// the next link of a run of places: a separator (a comma, `and`, `or`, `&`, `+`, a slash, an arrow, `then`), then a link
const PLACE_RUN_NEXT = /^\s*(?:[,;/&+]|→|->|\b(?:and|or|then)\b)\s*(?:(?:and|or|then)\s+)?\[\[([^\]]+)\]\]([\s\S]*)$/i;
const PLACE_LINK_FIRST = /^\s*\[\[([^\]]+)\]\]([\s\S]*)$/;
const LINK = /!?\[\[[^\]]*\]\]/g;
// `**[[Note]]:** wants`, `**[[Note]] (3):** wants`, `**[[Note]]** (known as): wants` (bullet marker removed)
const NPC_LINE = /^\*\*\[\[([^\]]+)\]\](?:\s*\(([^)]*)\))?:?\*\*:?[ \t]*(?:\(([^)]*)\)[ \t]*:)?\s*([\s\S]*)$/;
// A hub spot line: a bold name at a line start that is not a label (`**X:**`).
const SPOT = /^\*\*([^*\n]+?)\*\*(?!\*)(.*)$/;
// A bare bold head, maybe with a parenthesis after it: `**Open to the party** (scenes 1-8)`.
const GROUP_HEAD = /^\*\*([^*\n]+?):?\*\*[ \t]*(\([^)]*\))?[ \t]*$/;
// A spot group bullet led by a bold name: `**The guest wing:** rest` (bullet marker removed).
const NAMED_BULLET = /^\*\*([^*\n]+?):?\*\*:?[ \t]*([\s\S]*)$/;
// The hub block heads (`**Where they can go**`, legacy `**Open to the party**`): a scene holding one is a hub.
const WHERE_HEAD = /^\*\*(?:Where they can go|Open to the party):?\*\*[ \t]*(?:\([^)]*\))?[ \t]*$/i;
// A pointer bullet leads to another scene: it ends `— Scene N` or `, Scene N` (a parenthesis or a few
// words may follow) or `(Scene N)`, or its lead (a bold lead, or a bare link first) links a note of
// type scene. A lead linking a location note keeps the bullet a place whatever its words end in. A
// link whose note is no scene, or is unknown, leads a place. A bold lead with a colon (`**Great hall:** …,
// Scene 1`) is a place whatever its tail says. plan_check.py holds the same rule.
const POINTER_BULLET = /^.*(?:[—–-]\s*|,\s*)Scenes?\s+\d+(?:\s*\([^)]*\)|,?\s+\S+(?:\s+\S+){0,2})?[\s.]*$|^.*\(\s*Scenes?\s+\d+\s*\)[\s.]*$/;
// An NPCs-block bullet led by a bold plain name (`- **The shikarri:** wants a clean drive`): a person
// with no note. plan_check.py's _NPC_LINE_RE reads the same two forms.
const PLAIN_NPC_LINE = /^\*\*([^*\[\]\n(]+?)(?:\s*\(([^)]*)\))?:?\*\*:?[ \t]*(?:\(([^)]*)\)[ \t]*:)?\s*([\s\S]*)$/;
// A reinforcements cue (`- **Arriving, start of round 3:** [[Sister Wren]] and four Brothers`): a plain bold lead that
// opens with a cue word or holds `round N`. With npc or creature links after it, it is an arrival, never a person.
// plan_check.py holds the same rule.
const CUE_LEAD = /^(?:arriv(?:es?|ing)\b|enter|reinforcements?\b|later\b|when\b|after\b|at round\b|on round\b)|\bround\s+\d+/i;
const CUE_LINE = /^\*\*([^*\[\]\n]+?)\*\*:?[ \t]*([\s\S]*)$/;
const BARE_LINK_LEAD = /^(!?\[\[[^\]]+\]\])/;
const BOLD_LEAD = /^\*\*([^*\n]+?)\*\*/;
const COLON_LEAD = /^\*\*[^*\n]+?(?::\*\*|\*\*:)/;
// Two or more links led together: `**[[Sister Wren]] and [[Durgan Flintmere]]:** want X` (bullet marker removed).
const MULTI_NPC = /^\*\*(\[\[[^\]]+\]\](?:(?:\s*,\s*and\s+|\s*,\s*|\s+and\s+|\s*&\s*)\[\[[^\]]+\]\])+):?\*\*:?[ \t]*([\s\S]*)$/;
// A bold lead that holds a link and other words: `**[[Pip Callow]] the stable boy:** wants` or
// `**[[Ice Mephit]] ×6:** wants`. Group 1 the lead (a colon may end it), group 2 the words after.
const WORDY_LEAD = /^\*\*([^*\n]*?\[\[[^*\n]*?)\*\*:?[ \t]*([\s\S]*)$/;
// The notes that stand for several people at once: a counted link to one is a group entry.
const GROUP_TYPES = new Set(['faction', 'organization', 'npc_group']);
const NUMBER_WORDS = { two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12 };
const NUMBER_WORD_COUNT = new RegExp(`^(${Object.keys(NUMBER_WORDS).join('|')})\\s+(\\S[\\s\\S]*)$`, 'i');
// The count a person's words carry: a leading digit (`6 ice mephits`), a leading number word
// (`Six ice mephits`, for a creature note only: `Three Fingers` is a name), or `×6` / `6×` at the end.
// plan_check.py needs no copy of this: it counts no people.
const countIn = (text, wordsOk) => {
  const t = text.trim();
  let m = t.match(/^(\d+)$/);
  if (m) return Number(m[1]) > 0 ? { count: Number(m[1]), rest: '' } : null;
  m = t.match(/^(\d+)(?:\s*[×x])?\s+(\S[\s\S]*)$/i);
  if (m && Number(m[1]) > 0) return { count: Number(m[1]), rest: m[2].trim() };
  m = wordsOk ? t.match(NUMBER_WORD_COUNT) : null;
  if (m) return { count: NUMBER_WORDS[m[1].toLowerCase()], rest: m[2].trim() };
  m = t.match(/^([\s\S]*?)(?:^|\s)(?:[×x]\s*(\d+)|(\d+)\s*[×x])$/i);
  const n = m ? Number(m[2] || m[3]) : 0;
  return n > 0 ? { count: n, rest: m[1].trim() } : null;
};
// A hub place bullet led by a bare link and a separator: `[[The Chapel]]: Rosie is here`, `[[The Chapel]] - …`.
const LINK_THEN_SEP = /^(\[\[[^\]]+\]\])\s*(?:[:,;]|[—–-](?=\s)|$)\s*([\s\S]*)$/;
const BLOCK_NAMES = new Set(['npcs', 'points to land', 'if the players', 'treasure', 'complications', 'then']);

const linesOf = (text) => pt.cleanText(text).split('\n');
const offset = (items, by) => items.map((x) => ({ ...x, start: x.start + by, end: x.end + by }));
const linkParts = (body) => {
  const w = parseWikilink(body);
  const target = String(w.target || '').trim();
  return { target, display: String(w.display || '').trim(), name: target.split('/').pop() };
};
// A bare bold head that names no field and no note opens a hub's spot group.
const isGroupHead = (line) => {
  const g = line.match(GROUP_HEAD);
  return Boolean(g) && !g[1].trim().startsWith('[[') && !BLOCK_NAMES.has(blockKey(g[1]));
};
// The brief's hub shape: `**[[The Gate House]]**: words` or `**The orchard**: words` on its own line.
const isSpotLine = (line) => {
  const m = line.match(SPOT);
  return Boolean(m) && !LABEL.test(line) && !m[1].trim().endsWith(':') && !isGroupHead(line)
    && !(GROUP_HEAD.test(line) && BLOCK_NAMES.has(blockKey(m[1])));
};
const endsSpot = (line) => pt.endsBlock(line) || GROUP_HEAD.test(line) || isSpotLine(line);

// A scene note's body split at its GM fences: the public text, and each fenced part. The fences are
// read the one way the publish tool reads them (markers.js): `<!--gm-only-->` and `<!-- GM-ONLY -->`
// are fences too. An opener inside a fence, or a closer outside one, is a comment and changes nothing.
function splitGm(body) {
  const src = String(body || '');
  const pub = [];
  const gm = [];
  let from = 0;
  let open = false;
  for (const m of markersIn(src)) {
    if (m.name !== 'gm-only' || m.close !== open) continue;
    (open ? gm : pub).push(src.slice(from, m.index));
    from = m.index + m.length;
    open = !open;
  }
  (open ? gm : pub).push(src.slice(from));
  return {
    pub: pub.map((x) => x.trim()).filter(Boolean).join('\n\n'),
    gm: gm.map((x) => pt.cleanText(x).replace(/^##[ \t]+GM Notes[ \t#]*$/im, '').trim()).filter(Boolean).join('\n\n'),
  };
}

// A scene note written in sections (Ant, 2026-12-01: Canticle's Sunday Drive kept its If-table, its people and its
// duel under `##` headings, and the sheet read none of it): a heading that names one of the scene's blocks reads as
// that block's bold head (`## If the players...` as `**If the players...**`), and `## Situation` or `## Starts it`
// takes its paragraph as the field's words. Any other heading stays, and its section shows under it on the page.
// Only the blocks and fields the GM page alone reads (Codex): never Place (the players' screen captions it), Trigger or
// Then (a planned beat shows neither), or a hub's routing heads (they would re-key saved spots).
const HEADING_BLOCKS = new Set(['npcs', 'who', "who's here", 'points to land', 'if the players', 'treasure', 'complications']);
const HEADING_FIELDS = new Set(['situation', 'starts it']);
function headingsAsLabels(md) {
  const lines = String(md || '').split('\n');
  const out = [];
  let fence = null; // the open code fence's marker: nothing inside one is read (PRENTICE)
  let titled = false;
  for (let i = 0; i < lines.length; i++) {
    // CommonMark: a fence closes on the same character, at least as long, with nothing after it (CodeRabbit: a
    // four-backtick example may hold a three-backtick line)
    const f = lines[i].match(/^ {0,3}(`{3,}|~{3,})(.*)$/);
    if (fence) {
      out.push(lines[i]);
      if (f && f[1][0] === fence[0] && f[1].length >= fence.length && !f[2].trim()) fence = null;
      continue;
    }
    if (f && !(f[1][0] === '`' && f[2].includes('`'))) { fence = f[1]; out.push(lines[i]); continue; }
    // the scene's own `# title` is the beat's title already: not left to stand alone in its text (PRENTICE)
    if (!titled && /^#[ \t]+\S/.test(lines[i])) { titled = true; continue; }
    const h = lines[i].match(/^#{2,4}[ \t]+(.+?)[ \t]*(?:#+[ \t]*)?$/);
    const name = h ? h[1].replace(/[*_]/g, '').trim() : '';
    const key = blockKeyOf(name);
    if (h && HEADING_BLOCKS.has(key)) { out.push(`**${key === "who's here" || key === 'who' ? 'NPCs' : name}**`); continue; }
    if (h && HEADING_FIELDS.has(key)) {
      let j = i + 1;
      while (j < lines.length && !lines[j].trim()) j++;
      const para = [];
      // a plain paragraph only: a fence, a table, a list, a quote, a heading, a bold label or a picture ends it, so no
      // label (a Keeper map's) is ever joined into the line before it (Codex)
      while (j < lines.length && lines[j].trim() && !/^\s*(```|~~~|\||[-*+]\s|\d+[.)]\s|>|#{1,6}\s|\*\*|!\[\[)/.test(lines[j])) para.push(lines[j++].trim());
      if (para.length) {
        out.push(`**${name}:** ${para.join(' ')}`);
        // a blank line keeps what stopped the paragraph (a picture) out of the field's words (CodeRabbit)
        if (j < lines.length && lines[j].trim()) out.push('');
        i = j - 1;
        continue;
      }
    }
    out.push(lines[i]);
  }
  return out.join('\n');
}
const blockKeyOf = (s) => String(s || '').trim().toLowerCase().replace(/(?:\.{3}|…)$/, '').replace(/:$/, '').trim();

// 'planned' or 'contingency' for the two `##` sections beats are read from, else null.
const sceneSection = (title) => ({ 'planned scenes': 'planned', 'contingency scenes': 'contingency' })[nameKey(title)] || null;

function readBeats(planBody, index) {
  const warnings = [];
  const missing = new Set();
  const warnMissing = (target) => {
    const k = nameKey(target);
    if (missing.has(k)) return;
    missing.add(k);
    const why = index.linkProblem(target);
    if (why) warnings.push({ kind: why.kind, note: null, text: why.text });
  };
  const resolve = (target) => {
    const p = index.resolve(target);
    if (p === null && String(target || '').trim()) warnMissing(String(target).trim());
    return p;
  };
  // A note whose person is dead: its hidden fate says so, else its `status` (lib/fate.js, the one rule, #788).
  // An NPCs line, a Who line or a place bullet naming one keeps them, marked `dead`, with a `dead-in-scene` warning.
  const isDeadNote = (p) => {
    if (!p || !index.has(p)) return false;
    const note = index.read(p);
    return fate.isDeadBody(note.body, note.fm);
  };
  // a Blades crew sheet is `type: pc` but no one at the table: its own word, so a Who line keeps its link
  const typeOf = (p) => (!p ? '' : isCrew(index.read(p).fm) ? 'crew' : nameKey(index.read(p).fm.type));

  const claimed = {};
  const preamble = {};
  const heads = [];
  for (const sec of pt.sections(planBody, 2)) {
    const kind = sceneSection(sec.title);
    if (!kind) continue;
    claimed[sec.title] = true;
    pt.sections(sec.text, 3).forEach((s, i) => {
      if (i === 0 && s.title === '') {
        preamble[sec.title] = preamble[sec.title] ? `${preamble[sec.title]}\n\n${s.text}` : s.text;
        return;
      }
      heads.push({ heading: s.title, text: s.text, contingency: kind === 'contingency', section: sec.title });
    });
  }

  const beats = heads.map((h) => readBeat(h));
  const keys = beatKeys(beats.map((b) => ({ title: b.keyTitle || b.title, contingency: b.contingency })));
  beats.forEach((b, i) => {
    b.key = keys[i];
    delete b.keyTitle;
    const whoKeys = itemKeys(b.key, 'who', b.who.map((w) => w.note || w.name));
    b.who.forEach((w, j) => { w.key = whoKeys[j]; });
    const spotKeys = itemKeys(b.key, 'spot', b.spots.map((s) => s.note || s.name));
    b.spots.forEach((s, j) => { s.key = spotKeys[j]; });
    for (const s of b.spots) if (s.points) { const ks = itemKeys(s.key, 'pt', s.points.map((x) => x.text)); s.points.forEach((x, j) => { x.key = ks[j]; }); }
    const arrKeys = itemKeys(b.key, 'arrive', b.arrivals.map((a) => a.text));
    b.arrivals.forEach((a, j) => { a.key = arrKeys[j]; });
    for (const [field, kind, textOf] of [['points', 'pt', (x) => x.text], ['treasure', 'loot', (x) => x.text], ['ifs', 'if', (x) => x.do]]) {
      const ks = itemKeys(b.key, kind, b[field].map(textOf));
      b[field].forEach((x, j) => { x.key = ks[j]; });
    }
  });
  // Keys first in each object, in the model's field order.
  const ordered = beats.map((b) => ({
    key: b.key, title: b.title, contingency: b.contingency, sceneNote: b.sceneNote, place: b.place, placeText: b.placeText, placeFrom: b.placeFrom,
    spots: b.spots.map((s) => ({ key: s.key, name: s.name, note: s.note, md: s.md, people: s.people, ...(s.ofBeat ? { ofBeat: true } : {}), ...(s.points ? { points: s.points.map((x) => ({ key: x.key, text: x.text, box: x.box })) } : {}) })),
    situation: b.situation, startsIt: b.startsIt, readAloud: b.readAloud, gmNotes: b.gmNotes,
    complications: b.complications, trigger: b.trigger, then: b.then,
    who: b.who.map((w) => ({ key: w.key, note: w.note, name: w.name, knownAs: w.knownAs, count: w.count, wants: w.wants, playAs: w.playAs, dead: w.dead })),
    points: b.points.map((x) => ({ key: x.key, text: x.text, box: x.box })),
    ifs: b.ifs.map((x) => ({ key: x.key, do: x.do, then: x.then })),
    treasure: b.treasure.map((x) => ({ key: x.key, text: x.text, box: x.box, item: index.itemOf(x.text) })),
    handouts: b.handouts, entities: b.entities, foes: [], extra: b.extra,
    type: b.type,
    arrivals: b.arrivals.map((a) => ({ key: a.key, when: a.when, text: a.text, people: a.people })),
  }));
  // `sections[i]` is the `##` title beat i was read under.
  return { beats: ordered, sections: heads.map((h) => h.section), claimed, preamble, warnings };

  // Does `words` name the place: its name, title, an alias or its file's stem as words, whole words, any case?
  function namesPlace(words, p) {
    const fm = (index.has(p) && index.read(p).fm) || {};
    const names = [placeName(p), placeTitle(p, fm), fm.name, ...(Array.isArray(fm.aliases) ? fm.aliases : [fm.aliases]), stemOf(p).replace(/_/g, ' ')]
      .filter((n) => typeof n === 'string' && n.trim()).map((n) => n.trim());
    return names.some((n) => new RegExp(`(?:^|[^\\p{L}\\p{N}])${n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?:$|[^\\p{L}\\p{N}])`, 'iu').test(words));
  }
  function isMapNote(p) { const fm = (index.has(p) && index.read(p).fm) || {}; return String(fm.doc_type || '').toLowerCase() === 'map'; }

  // A place's name by the one rule (place-name.js): its own name, else its file's as words
  function placeName(p) { const r = index.has(p) ? index.read(p) : null; return placeTitle(p, (r && r.fm) || {}, r ? ownName(r.fm, r.body) : ''); }

  // A file's name as words: underscores spaced, a scene note's Scene_ prefix gone.
  function tidyStem(n) { return String(n || '').replace(/^Scene[_\s]+/i, '').replace(/_/g, ' ').trim(); }

  function readBeat({ heading, text: planText, contingency }) {
    let title = heading.replace(SCENE_N, '').trim();
    let keyTitle = null; // what the beat's key is made from, when the shown title is the scene note's own
    let sceneNote = null;
    let gmNotes = '';
    let text = planText;
    let planStart = 0; // the first line of the Plan's own text in `text`
    let noteFm = null;
    // `### [[Note]]`, `### Scene 2: [[Note]]` and `### [[Note]] (hub)` all name a scene note.
    const mark = heading.match(HUB_MARK);
    const sm = title.replace(HUB_MARK, ' ').trim().match(LINK_ONLY);
    if (!sm && pt.links(heading).length) {
      warnings.push({ kind: 'scene-note-not-read', note: null, text: `${heading} holds a link but not only a link, so no scene note is read for it: make the heading the link alone` });
    }
    if (sm) {
      // The scene lives in its own note: its public text, then the Plan's lines; its fenced parts are gmNotes.
      const l = linkParts(sm[1]);
      title = (l.display || l.name) + (mark ? ` (${mark[1].toLowerCase()})` : '');
      sceneNote = resolve(l.target);
      if (sceneNote) {
        const note = index.read(sceneNote);
        noteFm = note.fm || {};
        const { pub, gm } = splitGm(note.body);
        // the scene's own name, never its file's (#950: "Scene_Roys_Register" on the sheet): its title or name, else
        // its first heading, else the file name without the Scene_ prefix, spaced
        if (!l.display) {
          const own = [noteFm.title, noteFm.name].find((v) => typeof v === 'string' && v.trim());
          const h1 = (pub.match(/^#\s+(.+?)\s*#*\s*$/m) || [])[1];
          const named = own ? own.trim() : h1 ? h1.replace(/[*_`]/g, '').trim() : tidyStem(l.name);
          // the key keeps the link's own words, so a saved state's positions and panels still find their beat (Codex)
          if (named) { keyTitle = title; title = named + (mark ? ` (${mark[1].toLowerCase()})` : ''); }
        }
        gmNotes = gm;
        const own = headingsAsLabels(pub);
        text = own ? `${own}\n\n${planText}` : planText;
        planStart = own ? own.split('\n').length + 1 : 0;
      }
    }

    const lines = linesOf(text);
    const fenced = pt.fenceMask(lines);
    const ranges = [];
    const claim = (start, end = start) => ranges.push({ start, end });
    const isClaimed = (i) => ranges.some((r) => i >= r.start && i <= r.end);
    const blockHeads = [];
    const blocksOf = (name) => pt.blocks(text, name).map((b) => ({ head: b.start, start: b.start + 1, end: b.end, sub: b.sub, value: b.value }));
    const allLabels = pt.labels(text);
    const labelsNamed = (name) => allLabels.filter((l) => nameKey(l.name) === nameKey(name) && l.value !== '');
    const labelValue = (name) => {
      const ls = labelsNamed(name);
      ls.forEach((l) => claim(l.start, l.end));
      return ls.map((l) => l.value).join('\n\n');
    };

    // A line of links: its resolved notes; the line is claimed only when it is nothing but
    // links the vault holds and separators.
    const linkLine = (name) => {
      const out = [];
      for (const l of labelsNamed(name)) {
        let whole = true;
        for (const t of pt.links(l.value)) {
          const p = resolve(t);
          if (p) out.push(p); else whole = false;
        }
        if (whole && onlySeparators(l.value.replace(LINK, ''))) claim(l.start, l.end);
      }
      return out;
    };

    // Entities: the note's locations, the scene note, the Plan's **Entities:**, the note's entities.
    const fmTargets = (v) => (Array.isArray(v) ? v : (v ? [v] : [])).flatMap((x) => {
      const s = String(x == null ? '' : x);
      const ls = pt.links(s);
      return ls.length ? ls : (s.trim() ? [s.trim()] : []);
    });
    const fmPaths = (v) => fmTargets(v).map(resolve).filter(Boolean);
    const entities = [];
    const addEntity = (p) => { if (p && !entities.includes(p)) entities.push(p); };
    if (noteFm) fmPaths(noteFm.locations).forEach(addEntity);
    addEntity(sceneNote);
    linkLine('Entities').forEach(addEntity);
    if (noteFm) fmPaths(noteFm.entities).forEach(addEntity);
    let place = entities.find((p) => typeOf(p) === 'location') || null;
    let placeFrom = null;
    if (place) placeFrom = noteFm && fmPaths(noteFm.locations).includes(place) ? 'scene-note' : 'entities';
    // The Plan's `**Place:**` wins over the scene note's and Entities: a line that starts with one
    // link to a location note gives that place, and the words after the link (their leading
    // punctuation trimmed) are the placeText; anything else is words, kept as placeText, and gives
    // no place. A link to a note of another type is words too.
    let placeText = '';
    const morePlaces = [];
    // The Plan's own Place line, when it has one, is the scene's; else the scene note's.
    const allPlace = labelsNamed('Place');
    const placeLines = allPlace.some((l) => l.start >= planStart) ? allPlace.filter((l) => l.start >= planStart) : allPlace;
    if (placeLines.length) {
      allPlace.forEach((l) => claim(l.start, l.end));
      const lm = placeLines.length === 1 ? placeLines[0].value.match(PLACE_LINK_FIRST) : null;
      let linked = lm ? resolve(linkParts(lm[1]).target) : null;
      if (linked && typeOf(linked) !== 'location') linked = null;
      if (linked) {
        place = linked;
        placeFrom = 'place';
        // A line of several places (#1002, a montage: `[[Garden Reach]], [[Cavendish Compound]] and [[Fort William]]`): the
        // run of location links that follows the first, each after a separator. They become the beat's spots, as a hub's
        // places are; the first stays the beat's place, and the words after the run are the GM's words.
        let tail = lm[2];
        for (let m = tail.match(PLACE_RUN_NEXT); m; m = tail.match(PLACE_RUN_NEXT)) {
          const next = resolve(linkParts(m[1]).target);
          if (!(next && typeOf(next) === 'location' && !isMapNote(next))) break;
          if (next !== place && !morePlaces.includes(next)) morePlaces.push(next);
          tail = m[2];
        }
        placeText = tail.replace(/^[\s,;:.—–-]+/, '').trim();
      } else {
        // words alone give no place of their own, but (#997, first half) a Plan pointer may still point at one: a link
        // on any of the Plan's own Place lines wins, else the scene note's place (its Place line's link, then its
        // `locations:`) when the Plan's words name it. A scene note's own words are never a pointer; a map is never chosen.
        const planLines = allPlace.filter((l) => l.start >= planStart);
        const words = placeLines.map((l) => l.value).join('\n\n');
        const isLoc = (p) => p && typeOf(p) === 'location' && !isMapNote(p);
        let found = null;
        let from = null;
        if (planLines.length) {
          // a line must start with its link, as plan-check reads it: a link mid-sentence is words
          found = planLines.map((l) => l.value.match(PLACE_LINK_FIRST)).map((m) => (m ? resolve(linkParts(m[1]).target) : null)).find(isLoc) || null;
          if (found) from = 'place';
          else {
            const cands = allPlace.filter((l) => l.start < planStart).map((l) => l.value.match(PLACE_LINK_FIRST))
              .map((m) => (m ? resolve(linkParts(m[1]).target) : null)).concat(noteFm ? fmPaths(noteFm.locations) : []);
            found = cands.find((p) => isLoc(p) && namesPlace(words, p)) || null;
            if (found) from = 'scene-note';
          }
        }
        place = found;
        placeFrom = from;
        placeText = placeLines.map((l) => l.value).join('\n\n');
      }
    }

    // Who: the NPCs blocks, then the Who lines, then (in a hub) each spot's NPC lines.
    const who = [];
    const inWho = (note, name) => who.some((w) => (note ? w.note === note : !w.note && w.name === name));
    // Every person a bullet's lead names: one for `**[[Note]]:**` or a plain bold name, one per link
    // for a lead of several links, all sharing the words after it. Only npc and creature notes are
    // people there: a linked item, place or PC is not.
    const isFolk = (note) => ['npc', 'creature'].includes(typeOf(note));
    const npcsFrom = (itemText, plain = false) => {
      const multi = itemText.match(MULTI_NPC);
      if (multi) {
        return (multi[1].match(LINK) || []).map((lk) => npcFrom(`**${lk}:** ${multi[2]}`, false)).filter((n) => {
          const note = n && n.target ? resolve(n.target) : null;
          return n && (!note || isFolk(note));
        });
      }
      const one = npcFrom(itemText, plain);
      return one ? [one] : wordyNpcs(itemText);
    };
    // A person's count, as written in their words (`Six ice mephits`, `×6`), and the words left.
    const withCount = (known, note, base) => {
      const c = countIn(known, typeOf(note) === 'creature');
      return c ? { count: c.count, counted: true, rest: c.rest } : { count: base, counted: false, rest: known };
    };
    // `**[[Pip Callow]] the stable boy:** wants`: the lead's npc and creature links are people (a
    // first link to a note the vault lacks too); the lead's other words go with theirs.
    const wordyNpcs = (itemText) => {
      const m = itemText.match(WORDY_LEAD);
      if (!m) return [];
      const lead = m[1].replace(/[\s:]+$/, '');
      const after = m[2].replace(/\s+/g, ' ').trim();
      const found = (lead.match(LINK) || []).map((raw) => {
        const lp = raw.startsWith('!') ? null : linkParts(raw.slice(2, -2));
        return { raw, lp, note: lp ? resolve(lp.target) : null };
      });
      let folks = found.filter((f, i) => f.lp && (f.note ? isFolk(f.note) : i === 0));
      // a first link to a group note (a faction, organization or npc group) is one entry when the lead counts it
      const group = !folks.length && found[0] && found[0].lp && found[0].note && GROUP_TYPES.has(typeOf(found[0].note));
      if (group) folks = [found[0]];
      if (!folks.length) return [];
      let at = 0;
      let extra = lead.replace(LINK, () => {
        const f = found[at++];
        return folks.includes(f) || !f.lp ? '' : f.lp.display || f.lp.name;
      }).replace(/\s+/g, ' ').replace(/^[\s,;:.—–-]+|[\s,;:—–-]+$/g, '');
      let loose = null;
      if (folks.length === 1 && extra) {
        loose = countIn(extra, typeOf(folks[0].note) === 'creature');
        if (loose) extra = loose.rest;
      }
      if (group && !loose && !withCount(found[0].lp.display, found[0].note, 1).counted) return [];
      const wants = extra && after ? `${extra}: ${after}` : (extra || after);
      return folks.map((f) => {
        const w = withCount(f.lp.display, f.note, 1);
        return {
          target: f.lp.target, name: f.lp.name, knownAs: w.rest,
          count: w.counted ? w.count : (loose ? loose.count : 1), counted: w.counted || Boolean(loose), wants,
        };
      });
    };
    const npcFrom = (itemText, plain = false) => {
      const m = itemText.match(NPC_LINE);
      if (!m) {
        const q = plain ? itemText.match(PLAIN_NPC_LINE) : null;
        if (!q) return null;
        const name = q[1].trim();
        if (pt.FIELD_NAMES.has(blockKey(name))) return null;
        // the count or alias sits inside the bold (`**Guards (2):**`) or after it (`**Guards** (2):`)
        const p = (q[2] !== undefined ? q[2] : (q[3] === undefined ? '' : q[3])).trim();
        const counted = /^\d+$/.test(p);
        const wants = q[4].replace(/\s+/g, ' ').trim();
        if (counted) return { target: '', name, knownAs: name, count: Number(p), counted, wants };
        // a count in the name itself (`Tarred dockhands ×4`, `4 guards`, `four guards`): the name keeps the rest.
        // A number word counts only before lower-case words, so `Three Fingers` stays a name.
        const c = countIn(name, /^\S+\s+[a-z]/.test(name));
        if (c && c.rest) return { target: '', name: c.rest, knownAs: p || c.rest, count: c.count, counted: true, wants };
        return { target: '', name, knownAs: p || name, count: 1, counted: false, wants };
      }
      const l = linkParts(m[1]);
      const paren = (m[2] !== undefined ? m[2] : m[3]);
      const p = paren === undefined ? '' : paren.trim();
      const counted = /^\d+$/.test(p);
      const known = p && !counted ? p : l.display;
      // `(6)` is the count; else a number in the alias or name (`[[Ice Mephit|Six ice mephits]]`) is
      const w = counted ? { count: Number(p), counted: true, rest: known } : withCount(known, resolve(l.target), 1);
      return { target: l.target, name: l.name, knownAs: w.rest, count: w.count, counted: w.counted, wants: m[4].replace(/\s+/g, ' ').trim() };
    };
    const person = (note, n) => ({ note, name: n.name, knownAs: n.knownAs, count: n.count, wants: n.wants, playAs: playAsOf(note, index), dead: isDeadNote(note) });

    // An arrival: a plain bold cue lead and the npc or creature notes its words link.
    const arrivals = [];
    const cueOf = (itemText) => {
      const m = itemText.match(CUE_LINE);
      if (!m) return null;
      const when = m[1].trim().replace(/[\s:]+$/, '');
      const words = m[2].replace(/\s+/g, ' ').trim();
      if (!CUE_LEAD.test(when)) return null;
      const people = [];
      for (const lk of (words.match(LINK) || []).filter((x) => !x.startsWith('!'))) {
        const p = resolve(linkParts(lk.slice(2, -2)).target);
        if (p && isFolk(p) && !people.includes(p)) people.push(p);
      }
      return people.length ? { when, text: words, people } : null;
    };

    // Whether each entry's count was written as a number (`(3)`), by who index.
    const countedAt = [];
    const npcBlocks = blocksOf('NPCs');
    for (const b of npcBlocks) {
      blockHeads.push(b);
      for (const item of offset(pt.bullets(b.sub), b.start)) {
        const cue = cueOf(item.text);
        if (cue) {
          arrivals.push(cue);
          claim(item.start, item.end);
          continue;
        }
        const ns = npcsFrom(item.text, true);
        if (!ns.length) continue;
        let held = false;
        for (const n of ns) {
          const note = n.target ? resolve(n.target) : null;
          const at = who.findIndex((w) => (note ? w.note === note : !w.note && w.name === n.name));
          if (at !== -1) {
            // One person listed twice: two written counts add up, and the second line's words join the
            // first's unless they say the same; otherwise the second line stays in extra.
            if (!(countedAt[at] && n.counted)) continue;
            who[at].count += n.count;
            const same = (a, b) => a.replace(/\s+/g, ' ').trim().toLowerCase() === b.replace(/\s+/g, ' ').trim().toLowerCase();
            if (n.wants && !same(n.wants, who[at].wants)) who[at].wants = who[at].wants ? `${who[at].wants}; ${n.wants}` : n.wants;
          } else {
            countedAt[who.length] = n.counted;
            who.push(person(note, n));
          }
          held = true;
        }
        if (held) claim(item.start, item.end);
      }
    }

    for (const l of labelsNamed('Who')) {
      let rest = l.value;
      for (const m of l.value.match(LINK) || []) {
        if (m.startsWith('!')) continue;
        const lp = linkParts(m.slice(2, -2));
        const note = resolve(lp.target);
        const type = typeOf(note);
        if (note && type === 'pc') { rest = rest.replace(m, ''); continue; } // PCs are the party
        if (note && type !== 'npc' && type !== 'creature') continue; // a place or thing: its words stay
        if (!inWho(note, lp.name)) {
          who.push(person(note, { name: lp.name, knownAs: lp.display, count: 1, wants: '' }));
        }
        rest = rest.replace(m, '');
      }
      // Nothing left but list separators: the line is held. Any other words (`or`, `the bell-ringer`,
      // a place's link) mean the line is only partly held, so it stays whole in extra.
      if (onlySeparators(rest)) claim(l.start, l.end);
    }

    let spots = [];
    const hasWhere = lines.some((l, i) => !fenced[i] && WHERE_HEAD.test(l));
    const isHub = /\(hub\)/i.test(heading) || hasWhere;
    if (isHub) {
      const found = [];
      const taken = (note, name) => (note && ['pc', 'crew'].includes(typeOf(note))) || inWho(note, name);
      // Spot groups: a bare bold head with no field slot, one spot per top-level bullet under it.
      lines.forEach((line, i) => {
        // a scene with a Where they can go block takes its places from that block alone: other bold
        // lists below it stay in extra. A hub without one keeps the old rule, any bare bold head.
        if (fenced[i] || !isGroupHead(line) || (hasWhere && !WHERE_HEAD.test(line))) return;
        let end = i;
        // every bullet is a spot here, a bold-named one (`- **The chapel:** …`) included
        for (let j = i + 1; j < lines.length && !fenced[j] && (/^[-*+]\s/.test(lines[j]) || !endsSpot(lines[j])); j++) if (!isBlank(lines[j])) end = j;
        const paren = Boolean(line.match(GROUP_HEAD)[2]);
        if (!paren) blockHeads.push({ head: i, start: i + 1, end }); // a parenthesis keeps the head in extra
        for (const item of offset(pt.bullets(lines.slice(i + 1, end + 1).join('\n')), i + 1)) {
          const [first, ...more] = item.text.split('\n');
          // a pointer bullet leads to another scene: no spot, and its line stays in extra
          const lead = first.match(BOLD_LEAD);
          const leadLinks = lead ? (lead[1].match(LINK) || []) : (first.match(BARE_LINK_LEAD) || []).slice(1);
          const leadTypes = leadLinks.map((m) => typeOf(resolve(linkParts(m.replace(/^!?\[\[|\]\]$/g, '')).target)));
          if (leadTypes.includes('scene') || (!COLON_LEAD.test(first) && POINTER_BULLET.test(first) && !leadTypes.includes('location'))) continue;
          // a routing line: its only links are scene notes (`- When the wandering winds down: [[Lucan's Call]]`)
          if (!COLON_LEAD.test(first)) {
            const all = (item.text.match(LINK) || []).filter((m) => !m.startsWith('!'));
            if (all.length && all.every((m) => typeOf(resolve(linkParts(m.slice(2, -2)).target)) === 'scene')) continue;
          }
          const nb = item.text.match(NAMED_BULLET);
          let name;
          let rest;
          if (nb) { name = nb[1].trim(); rest = nb[2]; } else {
            // a plain bullet is named by its first line
            // a bare link first ends the name when a separator follows it (`: `, ` - `, `,`, ` — `)
            const led = first.match(LINK_THEN_SEP);
            const dash = first.indexOf(' — ');
            if (led) { name = led[1]; rest = led[2]; } else {
              name = dash === -1 ? first : first.slice(0, dash);
              rest = dash === -1 ? '' : first.slice(dash + 3);
            }
            rest += more.length ? `\n${more.join('\n')}` : '';
          }
          const nameLinks = name.match(LINK) || [];
          let note = nameLinks.length ? resolve(linkParts(nameLinks[0].replace(/^!?\[\[|\]\]$/g, '')).target) : null;
          if (note && typeOf(note) !== 'location') note = null; // a spot's note is a location, never a person or a thing
          name = name.replace(LINK, (m) => { const l = linkParts(m.replace(/^!?\[\[|\]\]$/g, '')); return l.display || l.name; }).trim();
          // The bullet's words are the spot's (`md`); the NPCs and creatures it links join who, without
          // those words as their wants. The bullet is held whole.
          const md = rest.trim();
          const people = [];
          found.push({ i: item.start, name, note, md, people });
          for (const m of (md.match(LINK) || []).filter((x) => !x.startsWith('!'))) {
            const lp = linkParts(m.slice(2, -2));
            const p = resolve(lp.target);
            const type = typeOf(p);
            if (!p || (type !== 'npc' && type !== 'creature')) continue;
            if (!isDeadNote(p) && !people.includes(p)) people.push(p); // a place's people are the living; the dead stay in who
            if (taken(p, lp.name)) continue;
            who.push(person(p, { name: lp.name, knownAs: lp.display, count: 1, wants: '' }));
          }
          claim(item.start, item.end);
        }
      });
      // Bold-name spot lines, each followed by its `- **[[Note]]:**` NPC lines.
      lines.forEach((line, i) => {
        if (fenced[i] || hasWhere || !isSpotLine(line)) return;
        const raw = line.match(SPOT)[1].trim();
        const lm = raw.match(LINK_ONLY);
        let note = null;
        let name = raw;
        if (lm) {
          const l = linkParts(lm[1]);
          note = resolve(l.target);
          name = l.display || l.name;
        }
        if (note && typeOf(note) !== 'location') note = null;
        found.push({ i, name, note });
        let end = i;
        for (let j = i + 1; j < lines.length && !fenced[j] && !endsSpot(lines[j]); j++) end = j;
        for (const item of offset(pt.bullets(lines.slice(i + 1, end + 1).join('\n')), i + 1)) {
          if (isClaimed(item.start)) continue;
          const ns = npcsFrom(item.text);
          let held = false;
          for (const n of ns) {
            const p = resolve(n.target);
            if (taken(p, n.name)) continue; // left in extra
            who.push(person(p, n));
            held = true;
          }
          if (held) claim(item.start, item.end);
        }
      });
      spots = found.sort((a, b) => a.i - b.i).map((x) => ({ name: x.name, note: x.note, md: x.md || '', people: x.people || [] }));
    } else if (place) {
      // a montage's people are at each of its places (a hub's spot names its own; this line names none): the living in who
      const here = morePlaces.length ? who.map((w) => w.note).filter((n, i, all) => n && !isDeadNote(n) && all.indexOf(n) === i) : [];
      spots = [place, ...morePlaces].map((note) => ({ name: placeName(note), note, md: '', people: [...here], ...(morePlaces.length ? { ofBeat: true } : {}) }));
    }

    // Lists and tables.
    const listOf = (name) => {
      const out = [];
      for (const b of blocksOf(name)) {
        blockHeads.push(b);
        for (const item of offset(pt.bullets(b.sub), b.start)) {
          out.push({ text: item.text, box: item.box });
          claim(item.start, item.end);
        }
      }
      return out;
    };
    const points = listOf('Points to land');
    // A place's own Points to land: `**Points to land** (at <place>)` and its bullets. They go on the place whose
    // name matches exactly once "at/in/by", "the" and case are set aside, never on the beat; a heading that names
    // no place of this scene, or has no bullets, is left as read before (in extra), never dropped or guessed at.
    const placeKey = (n) => String(n || '').toLowerCase().replace(/[\u2019']/g, "'").replace(/^(?:at|in|by)\s+/, '').replace(/^the\s+/, '').replace(/\s+/g, ' ').trim();
    // A name as the reader shows it (an underscored stem reads with spaces), then placeKey's words.
    // Only a real note extension (`.md`) is a file's: a full stop inside a name is the name's ("St. Mary's Chapel", Sol
    // review I3), never an extension to cut.
    const nameWords = (n) => placeKey(String(n || '').trim().replace(/\.md$/i, '').replace(/_+/g, ' ').replace(/\s+/g, ' ').trim());
    // The names a place answers to: as its bullet names it, and (when it links a note) the note's own name, stem and aliases.
    const namesOfSpot = (sp) => {
      const out = [nameWords(sp.name)];
      if (sp.note && index.has(sp.note)) {
        const fm = index.read(sp.note).fm || {};
        out.push(nameWords(stemOf(sp.note)), nameWords(index.nameOf(sp.note)));
        for (const a of [...nameList(fm.aliases), ...gmAliasList(fm)]) out.push(nameWords(a));
      }
      return out.filter(Boolean);
    };
    // A heading's place: a `[[link]]` (its note, and the words it shows) or plain words (the note they resolve to, if any).
    const headOf = (raw) => {
      const text = String(raw || '').trim().replace(/^(?:at|in|by)\s+/i, '');
      const lm = text.match(/^\[\[([^\]]+)\]\]$/);
      if (lm) {
        const l = linkParts(lm[1]);
        return { note: index.resolve(l.target), link: true, words: [nameWords(l.display), nameWords(l.name)].filter(Boolean) };
      }
      return { note: index.resolve(text), words: [nameWords(text)].filter(Boolean) };
    };
    lines.forEach((line, i) => {
      if (fenced[i]) return;
      // The outer parentheses: a place's own name may hold some (`Quay (Upper)`).
      const m = line.match(/^\*\*Points to land:?\*\*[ \t]*\((.*)\)[ \t]*$/i);
      if (!m) return;
      const head = headOf(m[1]);
      if (!head.note && !head.words.length) return;
      // A linked heading goes on the place with its note; names decide only when no place has it. Plain words
      // stay names, so a name two places answer to stays ambiguous.
      const byNote = head.link && head.note ? spots.filter((x) => x.note === head.note) : [];
      const hits = byNote.length ? byNote : spots.filter((x) => namesOfSpot(x).some((n) => head.words.includes(n)));
      if (hits.length !== 1) return;
      let end = i;
      let j = i + 1;
      while (j < lines.length && isBlank(lines[j])) j++;
      for (; j < lines.length && !fenced[j]; j++) {
        // an indented line carries on the item above it; an indented table row is no part of the list (pt.bullets drops
        // it), so it ends the list and stays in the scene's own text (CodeRabbit round 3)
        if (pt.BULLET.test(lines[j]) || (/^\s+[^\s|]/.test(lines[j]) && end > i)) { end = j; continue; }
        // A blank line between two bullets keeps the list going; before anything else it ends it.
        if (!isBlank(lines[j]) || end === i) break;
        let k = j;
        while (k < lines.length && isBlank(lines[k])) k++;
        if (k >= lines.length || fenced[k] || !pt.BULLET.test(lines[k])) break;
        j = k - 1;
      }
      if (end === i) return;
      const items = offset(pt.bullets(lines.slice(i + 1, end + 1).join('\n')), i + 1);
      hits[0].points = (hits[0].points || []).concat(items.map((x) => ({ text: x.text, box: x.box })));
      claim(i, end);
    });
    const treasure = listOf('Treasure');
    const ifs = [];
    for (const b of blocksOf('If the players')) {
      blockHeads.push(b);
      for (const r of pt.tableRows(b.sub)) ifs.push({ do: r[0] || '', then: r.slice(1).filter(Boolean).join(' · ') });
      for (const r of offset(pt.tableRanges(b.sub), b.start)) {
        // A header other than `| Do | Then |` says something: it stays in extra.
        const sep = r.start + 1 <= r.end && pt.isSeparatorRow(lines[r.start + 1]);
        const cells = lines[r.start].split('|').map((c) => nameKey(c)).filter(Boolean);
        const plain = cells.length === 2 && cells[0] === 'do' && cells[1] === 'then';
        claim(sep && !plain ? r.start + 1 : r.start, r.end);
      }
    }
    const wholeBlock = (name) => blocksOf(name).map((b) => {
      claim(b.head, b.end);
      return b.value;
    }).filter(Boolean).join('\n\n');
    const complications = wholeBlock('Complications');
    const then = wholeBlock('Then');

    const handouts = [];
    linkLine('Handouts').forEach((p) => { if (!handouts.includes(p)) handouts.push(p); });

    const situation = labelValue('Situation');
    // The Plan's own Starts it line, when it has one, is the scene's opening, as written; else the scene note's (#1036)
    const startsIt = (() => {
      const ls = labelsNamed('Starts it');
      ls.forEach((l) => claim(l.start, l.end));
      const own = ls.filter((l) => l.start >= planStart);
      return (own.length ? own : ls).map((l) => l.value).join('\n\n');
    })();
    const trigger = labelValue('Trigger');
    const readAloud = pt.readAloud(text);
    for (const r of pt.readAloudRanges(text)) {
      // A callout title (`> [!note] Title words`) is not read aloud: its line stays in extra.
      for (let i = r.start; i <= r.end; i++) if (!/^\s*>\s*\[![^\]]*\][+-]?[ \t]*\S/.test(lines[i])) claim(i);
    }

    // A block head is claimed when every line under it is; otherwise it stays to head its leftovers.
    for (const b of blockHeads) {
      let all = true;
      for (let i = b.start; i <= b.end; i++) if (!isBlank(lines[i]) && !isClaimed(i)) all = false;
      if (all) claim(b.head);
    }

    const left = pt.unclaimed(text, ranges).replace(/\n[ \t]*\n(?:[ \t]*\n)+/g, '\n\n');
    const extra = left;

    const type = nameKey(pt.label(text, 'Type').split(/[.\n]/)[0]); // plan-check reads the value up to its first period
    const hubLike = isHub || /\((?:hub|routing)\)/i.test(heading) || /^\s*scene\s+0\b/i.test(heading) || type === 'transition';
    for (const w of who) {
      if (w.dead) warnings.push({ kind: 'dead-in-scene', note: sceneNote, text: `${title} lists ${w.name}, whose note says dead (by its status or a hidden fate), as here; the page shows them as written.` });
    }
    if (!contingency && who.length === 0 && !hubLike) {
      const why = npcBlocks.length ? 'has no NPC lines the sheet can read' : 'has no **NPCs** block';
      warnings.push({ kind: 'no-npcs-block', note: sceneNote, text: `${title} ${why}, so the page shows nobody here.` });
    }

    if (!contingency && !hubLike && !place && !placeText) {
      warnings.push({ kind: 'no-place', note: sceneNote, text: `${title} has no **Place:** line, so the page does not say where it happens.` });
    }

    return {
      type, arrivals, title, keyTitle, contingency, sceneNote, place, placeText, placeFrom, spots, situation, startsIt, readAloud, gmNotes,
      complications, trigger, then, who, points, ifs, treasure, handouts, entities, extra,
    };
  }
}

module.exports = { readBeats, sceneSection, splitGm };
