'use strict';
// A Blades scoundrel note, read into the sheet's state: the prototype's pcDefaults shape (Task 4, #1064).
// The note holds choices only; the lists (abilities, items, friends) come from data.js. The body
// sections follow skills/shared/templates/pc-fitd.md. What a consumed section holds that the sheet
// cannot place (a row it does not know, prose, a repeated or unknown subsection) comes back in
// `left`, as written, so the page shows it under the sheet: nothing the GM wrote is dropped.
const { escapeHtml } = require('../../processor');
const { decodeEntities, normalizeTitle } = require('../gurps/tables');
const {
  ATTRIBUTE_COLUMNS, aboveSubheadings, cellText, filled, yesNo, hasContent, subsections, consumeTable,
  stripTemplatePlaceholders, consumedTitleMatcher,
} = require('../sheet-parse');
const { isTemplateNote } = require('../../placeholders');
const { blades } = require('./data');
const { projectClock, projectIds, isClockRow } = require('./clocks');

// The `## ` sections the sheet takes over: each is on the sheet, or under it as written.
const CONSUMED = ['stat sheet', 'special abilities', 'friends & rivals', 'long-term projects', 'stash & coin', 'equipment', 'notes'];
// A note with none of these has no sheet: its other sections stay as they are.
const SHEET_SECTIONS = ['stat sheet', 'special abilities', 'stash & coin'];
const isFitDConsumedTitle = consumedTitleMatcher(CONSUMED);

const ACTION_COLUMNS = [/^action$/i, /^(rating|dots)$/i];
const ARMOR_COLUMNS = [/^type$/i, /^used$/i];
const HARM_COLUMNS = [/^level$/i, /^slot\s*1$/i, /^slot\s*2$/i];
const FRIEND_COLUMNS = [/^npc$/i, /^relationship$/i];
const PROJECT_COLUMNS = [/^project$/i, /^clock$/i, /^progress$/i];
const ITEM_COLUMNS = [/^item$/i, /^load$/i];
const MAX_STRESS = 20;

const lower = (s) => String(s).toLowerCase();
const findIn = (list, text) => list.find((x) => lower(x) === lower(text)) || null;
// Ability text compared loosely: case, quote style and punctuation never make a line the GM's own.
const loose = (s) => lower(decodeEntities(String(s))).replace(/[^a-z0-9]+/g, '');

// `<strong>Label:</strong> value` (colon inside or outside the bold) -> [label, valueHtml], or null.
function fieldOf(lineHtml) {
  const m = String(lineHtml).match(/^\s*<strong>\s*([^<]+?)\s*(?::\s*<\/strong>|<\/strong>\s*:)\s*([\s\S]*)$/i);
  return m ? [cellText(m[1]), m[2]] : null;
}

// Each paragraph's lines offered to `place(lineHtml)`; the lines it takes (true) leave the fragment.
// A paragraph emptied by that goes; what is left keeps its other lines as written.
function takeLines(html, place) {
  return String(html || '').replace(/<p>([\s\S]*?)<\/p>/gi, (whole, inner) => {
    const lines = inner.split(/\n|<br\s*\/?>\n?/i);
    const kept = lines.filter((line) => !(hasContent(line) && place(line)));
    if (kept.length === lines.length) return whole;
    return kept.some(hasContent) ? `<p>${kept.join('\n')}</p>` : '';
  });
}

const leftOf = (html) => (hasContent(html) ? html.trim() : '');

function blankModel(playbookId, P, C) {
  const dots = {};
  for (const acts of Object.values(C.actions)) for (const a of acts) dots[a.toLowerCase()] = 0;
  return {
    playbook: playbookId, alias: '', look: '', heritage: null, heritageDetail: '', background: null, backgroundDetail: '',
    vice: null, viceDetail: '', stress: 0, trauma: [], harm: { 3: [''], 2: ['', ''], 1: ['', ''] }, healing: 0,
    armor: { armor: false, heavy: false, special: false }, abilities: {}, veteran: [], friends: {}, dots,
    xp: { playbook: 0, insight: 0, prowess: 0, resolve: 0 }, coin: 0, stash: 0, projects: [], notes: '',
  };
}

// The id of the entry (playbook or crew type) a name names, or null.
function idByName(list, name) {
  const id = Object.keys(list).find((k) => lower(list[k].name) === lower(name));
  return id || null;
}
const playbookIdByName = (B, name) => idByName(B.playbooks, name);

// --- Stat Sheet ---------------------------------------------------------------------------------

function readTop(html, out) {
  return takeLines(html, (line) => {
    const f = fieldOf(line);
    if (!f) return false;
    const [label, valueHtml] = f;
    const value = filled(cellText(valueHtml));
    const key = lower(label);
    if (key === 'playbook' && out.playbookName === undefined) { out.playbookName = value; return true; }
    if (key === 'alias' && out.alias === undefined) { out.alias = value; return true; }
    // A wikilink the build has not resolved (a unit test's note) reads as its name.
    if (key === 'crew' && out.crew === undefined) { out.crew = value.replace(/^\[\[([^\]|]+)(?:\|([^\]]+))?\]\]$/, (w, t, l) => l || t); return true; }
    return false;
  });
}

function readActions(html, m, C) {
  const known = Object.values(C.actions).flat().map(lower);
  const seen = new Set();
  return String(html || '').replace(
    /<p>\s*<strong>([^<]+)<\/strong>\s*<\/p>\s*(<table[^>]*>[\s\S]*?<\/table>)/gi,
    (whole, name, table) => {
      let placed = 0;
      const unplaced = consumeTable(table, ACTION_COLUMNS, ([action, rating]) => {
        const k = lower(action);
        if (!known.includes(k) || seen.has(k) || !/^[0-4]?$/.test(rating)) return false;
        seen.add(k);
        m.dots[k] = parseInt(rating, 10) || 0;
        placed++;
        return true;
      });
      // Nothing placed and nothing left over: a name over an empty table, kept as written.
      if (placed === 0 && !unplaced) return whole;
      return unplaced ? `<p><strong>${name}</strong></p>\n${unplaced}` : '';
    });
}

function readStressTrauma(html, m, C) {
  const seen = new Set();
  return consumeTable(html, ATTRIBUTE_COLUMNS, ([label, value]) => {
    const key = lower(label);
    if (key === 'stress' && !seen.has(key)) {
      const s = value.match(/^(\d+)\s*\/\s*(\d+)$/);
      if (!s || Number(s[2]) > MAX_STRESS || Number(s[1]) > Number(s[2])) return false;
      seen.add(key);
      m.stress = Number(s[1]);
      return true;
    }
    if (key === 'trauma') {
      // The first filled row is the trauma list; a blank row only holds its place.
      if (!value) return true;
      if (seen.has(key)) return false;
      seen.add(key);
      m.trauma = value.split(/[,;](?![^(]*\))/).map((t) => t.trim()).filter((t) => t && t !== '—')
        .map((t) => findIn(C.traumas, t) || t);
      return true;
    }
    return false;
  });
}

function readHarm(html, m) {
  const seen = new Set();
  const cell = (c) => (c === '—' || c === '–' ? '' : c);
  let left = consumeTable(html, HARM_COLUMNS, ([level, a, b]) => {
    const l = (level.match(/^([123])\b/) || [])[1];
    if (!l || seen.has(l)) return false;
    if (l === '3' && cell(b)) return false;
    seen.add(l);
    m.harm[l] = l === '3' ? [cell(a)] : [cell(a), cell(b)];
    return true;
  });
  let healed = false;
  left = takeLines(left, (line) => {
    const f = fieldOf(line);
    const h = f && lower(f[0]) === 'healing' && cellText(f[1]).match(/^(\d)\s*\/\s*4$/);
    if (!h || healed || Number(h[1]) > 4) return false;
    healed = true;
    m.healing = Number(h[1]);
    return true;
  });
  return left;
}

function readArmor(html, m) {
  const seen = new Set();
  return consumeTable(html, ARMOR_COLUMNS, ([type, used]) => {
    const k = lower(type);
    const on = yesNo(used);
    if (!['armor', 'heavy', 'special'].includes(k) || seen.has(k) || on === null) return false;
    seen.add(k);
    m.armor[k] = on;
    return true;
  });
}

function readXp(html, m) {
  const seen = new Set();
  return takeLines(html, (line) => {
    const f = fieldOf(line);
    const which = f && (lower(f[0]).match(/^(playbook|insight|prowess|resolve) xp$/) || [])[1];
    const v = which && cellText(f[1]).match(/^(\d+)\s*\/\s*(\d+)$/);
    const max = which === 'playbook' ? 8 : 6;
    if (!v || seen.has(which) || Number(v[2]) !== max || Number(v[1]) > max) return false;
    seen.add(which);
    m.xp[which] = Number(v[1]);
    return true;
  });
}

const STAT_SUBSECTIONS = {
  'action ratings': readActions,
  'stress & trauma': readStressTrauma,
  harm: readHarm,
  'armor uses': readArmor,
  xp: readXp,
};

// --- Background (read for the Who block; the page shows the section as it always has) -----------

// `Skovlan — a mining town`: a choice from the list and its detail. A first part that is not on the
// list is no choice: the whole value is the detail, so nothing the GM wrote is lost.
function choiceAndDetail(value, list) {
  if (!value) return [null, ''];
  const whole = findIn(list, value);
  if (whole) return [whole, ''];
  const parts = value.match(/^(.+?)\s+[—–-]\s+([\s\S]+)$/);
  const pick = parts && findIn(list, parts[1].trim());
  return pick ? [pick, parts[2].trim()] : [null, value];
}

function readBackground(html, m, C) {
  const values = {};
  let open = null;   // the field a wrapped line goes on: the line above's, until a paragraph or a field ends it
  for (const [, inner] of String(html || '').matchAll(/<p>([\s\S]*?)<\/p>/gi)) {
    open = null;
    for (const line of inner.split(/\n|<br\s*\/?>\n?/i)) {
      const f = fieldOf(line);
      if (!f) {
        if (open && hasContent(line)) values[open] = `${values[open]} ${cellText(line)}`.trim();
        continue;
      }
      const key = lower(f[0]).replace(/\s*(?:\/|&amp;|&)\s*purveyor$/, '');
      open = ['heritage', 'background', 'look', 'vice'].includes(key) && values[key] === undefined ? key : null;
      if (open) values[open] = cellText(f[1]);
    }
  }
  for (const k of Object.keys(values)) values[k] = filled(values[k]);
  m.look = values.look || '';
  [m.heritage, m.heritageDetail] = choiceAndDetail(values.heritage, C.heritages);
  [m.background, m.backgroundDetail] = choiceAndDetail(values.background, C.backgrounds);
  [m.vice, m.viceDetail] = choiceAndDetail(values.vice, C.vices);
}

// --- Special Abilities ---------------------------------------------------------------------------

// `own`: the playbook's or crew type's abilities (null when unknown); `sources`: every playbook or
// crew type, where a Veteran pick comes from. Shared with the crew sheet (crew-parse.js).
function readAbilities(html, m, own, sources, placeholder) {
  const body = stripTemplatePlaceholders(html, [placeholder]);
  const keep = [];   // lines read but worded unlike the data: on the sheet, and kept as the GM wrote them
  const left = takeLines(body, (line) => {
    // `**Ambush** (Veteran, Lurk): text`: a pick from another playbook (or crew type).
    const vet = line.match(/^\s*<strong>\s*([^<]+?)\s*<\/strong>\s*\(\s*Veteran\s*,\s*([^)]+?)\s*\)\s*:\s*([\s\S]*)$/i);
    if (vet) {
      const from = idByName(sources, cellText(vet[2]));
      const a = from && sources[from].abilities.find((x) => lower(x.name) === lower(cellText(vet[1])));
      if (!a || a.name === 'Veteran') return false;
      m.veteran.push({ from, name: a.name });
      if (cellText(vet[3]) && loose(cellText(vet[3])) !== loose(a.text)) keep.push(line);
      return true;
    }
    const f = fieldOf(line);
    const a = f && own && own.find((x) => lower(x.name) === lower(f[0]));
    if (!a || (m.abilities[a.name] || 0) >= a.circles) return false;
    m.abilities[a.name] = (m.abilities[a.name] || 0) + 1;
    if (cellText(f[1]) && loose(cellText(f[1])) !== loose(a.text)) keep.push(line);
    return true;
  });
  return [keep.length ? `<p>${keep.join('\n')}</p>` : '', leftOf(left)].filter(Boolean).join('\n');
}

// --- The other sections --------------------------------------------------------------------------

function readFriends(html, m, P) {
  return consumeTable(html, FRIEND_COLUMNS, ([name, rel]) => {
    const r = lower(rel).replace(/\s+/g, ' ');
    const mark = r === 'friend' || r === 'close friend' ? 'friend' : r === 'rival' ? 'rival' : (r === '' || r === 'friend / rival') ? null : undefined;
    if (mark === undefined) return false;
    if (!name) return mark === null;   // the template's blank row
    const listed = P ? findIn(P.friends, name) : null;
    if (listed && mark === null) return true;
    m.friends[listed || name] = mark;
    return true;
  }, { links: true });
}

function readProjects(html, m) {
  const left = consumeTable(html, PROJECT_COLUMNS, (cells) => {
    const [label, size, progress] = cells;
    if (!label && !progress) return true;   // the template's blank row
    if (isClockRow(label, size, progress)) {
      m.projects.push(projectClock(label, Number(size), Number(progress) || 0));
    } else {
      const cut = cells.slice();
      while (cut.length && !cut[cut.length - 1]) cut.pop();
      m.projects.push({ text: cut.join(' | ') });
    }
    return true;
  }, { links: true });
  const clocks = m.projects.filter((p) => p.kind === 'project');
  projectIds(clocks.map((p) => p.label)).forEach((id, k) => { clocks[k].id = id; });
  return left;
}

function readStash(html, m) {
  const seen = new Set();
  return consumeTable(html, ATTRIBUTE_COLUMNS, ([label, value]) => {
    const key = lower(label);
    if (seen.has(key)) return false;
    if (key === 'coin' && /^\d$/.test(value) && Number(value) <= 4) { m.coin = Number(value); seen.add(key); return true; }
    const s = key === 'stash' && value.match(/^(\d+)(?:\s*\/\s*40)?$/);
    if (s && Number(s[1]) <= 40) { m.stash = Number(s[1]); seen.add(key); return true; }
    return false;
  });
}

// Load is chosen at the table each score: the template's Load line says so and is not kept.
function readEquipment(html) {
  const rest = takeLines(html, (line) => { const f = fieldOf(line); return !!f && lower(f[0]) === 'load'; });
  return consumeTable(rest, ITEM_COLUMNS, () => false);
}

// The player's notes, as the plain text the sheet's Notes box holds.
function readNotes(html, m) {
  const text = decodeEntities(String(html || '')
    .replace(/<li[^>]*>/gi, '- ')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|li|h\d|blockquote|div|tr|pre)>/gi, '\n')
    .replace(/<[^>]+>/g, ''));
  m.notes = text.split('\n').map((l) => l.trim()).filter((l) => l && !isTemplateNote(l)).join('\n');
  // A picture, a link or an embed has no place in the text box: the notes also show under the sheet as written.
  return /<(img|a|iframe|video|audio|picture|svg|object|embed)\b/i.test(String(html || '')) ? String(html) : '';
}

// readPc(frontmatter, sections) -> { model, crew, playbookName, left: [{ title, html }], sheet }
//   sheet: the note has a section a scoundrel sheet is built from (else no sheet is made)
function readPc(frontmatter, sections) {
  const B = blades();
  const C = B.common;
  const list = sections || [];
  const by = (title) => list.filter((s) => normalizeTitle(s.title) === normalizeTitle(title));
  const left = [];
  const leave = (title, html) => { const h = leftOf(html); if (h) left.push({ title, html: h }); };
  const repeats = (title) => by(title).slice(1).forEach((s) => leave(s.title, s.html));

  const top = {};
  const stat = by('stat sheet')[0];
  const topLeft = stat ? readTop(aboveSubheadings(stat.html), top) : '';
  const playbook = top.playbookName ? playbookIdByName(B, top.playbookName) : null;
  const P = playbook ? B.playbooks[playbook] : null;
  const m = blankModel(playbook, P, C);
  m.alias = top.alias || '';

  if (stat) {
    leave(stat.title, topLeft);
    const done = new Set();
    for (const sub of subsections(stat.html)) {
      const key = lower(sub.title).replace(/&amp;/g, '&');
      const read = !done.has(key) && STAT_SUBSECTIONS[key];
      done.add(key);
      leave(sub.title, read ? read(sub.html, m, C) : sub.html);
    }
  }
  repeats('stat sheet');

  const background = by('background')[0];
  if (background) readBackground(background.html, m, C);

  const readers = [
    ['special abilities', (h) => readAbilities(h, m, P && P.abilities, B.playbooks, 'Selected special abilities from playbook list.')],
    ['friends & rivals', (h) => readFriends(h, m, P)],
    ['long-term projects', (h) => readProjects(h, m)],
    ['stash & coin', (h) => readStash(h, m)],
    ['equipment', (h) => readEquipment(h)],
    ['notes', (h) => readNotes(h, m)],
  ];
  for (const [title, read] of readers) {
    const s = by(title)[0];
    if (s) leave(s.title, read(s.html));
    repeats(title);
  }

  return {
    model: m,
    crew: top.crew || '',
    playbookName: top.playbookName || '',
    left,
    sheet: SHEET_SECTIONS.some((t) => by(t).length > 0),
  };
}

const parsePc = (frontmatter, sections) => readPc(frontmatter, sections).model;

// What the sheet could not place, under it, each part under its own heading.
function leftHtml(left) {
  return left.map(({ title, html }) => `<h3>${escapeHtml(title)}</h3>\n${html}`).join('\n');
}

module.exports = {
  parsePc, readPc, leftHtml, isFitDConsumedTitle,
  // shared with the crew sheet (crew-parse.js)
  lower, loose, findIn, fieldOf, takeLines, leftOf, idByName, choiceAndDetail, readAbilities, readNotes,
};
