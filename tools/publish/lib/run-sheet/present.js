'use strict';
// The GM's view of the run sheet model: each markdown field rendered to HTML on the server, so the page
// ships no markdown parser (plan decision 9). The words stay: a field `f` gains a sibling `fHtml`, so the
// page's state and the Table Log keep the Plan's own text. `[[link]]` becomes an anchor the drawer opens
// (`data-note`, the vault-relative path), or a `missing` span; `![[picture]]` becomes `/vault/<path>`.
// Raw HTML in a note is never run (`createRenderer` is `html: false`). The players' view is players.js.

const crypto = require('node:crypto');
const path = require('node:path');
const { createRenderer } = require('../markdown');

const md = createRenderer();
const PICTURE = /\.(jpe?g|png|webp|gif|svg|avif)$/i;
const OPEN = '';
const SHUT = '';

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
const encodePath = (p) => p.split('/').map(encodeURIComponent).join('/');

function linkHtml({ bang, inner }, index) {
  const bar = inner.indexOf('|');
  const target = (bar >= 0 ? inner.slice(0, bar) : inner).trim();
  const label = bar >= 0 ? inner.slice(bar + 1).trim() : '';
  const note = target.split('#')[0].trim();
  const shown = (s) => s.split('/').pop().replace(/\.md$/i, '');
  if (bang && PICTURE.test(note)) {
    const pic = index.picture(note);
    if (!pic) return `<span class="lk missing">${esc(shown(note))}</span>`;
    const width = /^\d+(x\d+)?$/.test(label) ? ` width="${label.split('x')[0]}"` : '';
    const alt = label && !width ? label : path.posix.basename(pic);
    return `<img src="/vault/${esc(encodePath(pic))}" alt="${esc(alt)}"${width}>`;
  }
  const hit = note ? index.resolve(note) : null;
  const text = label || linkWords(target, note, hit, index);
  if (!hit) return `<span class="lk missing">${esc(text)}</span>`;
  return `<a class="lk" data-note="${esc(hit)}">${esc(text)}</a>`;
}

// A link's words with no |label. One written as a file's name or path shows the note's own name (#971:
// [[Roy_Register_of_the_Thirty]] is "Roy's Register of the Thirty"); one written as an alias keeps the GM's words.
// With no name, the file's underscored name reads as words (#950: "Charles_Ashworth"). A #heading follows the
// note's words as "Note › Heading".
function linkWords(target, note, hit, index) {
  const byFile = Boolean(hit) && Boolean(index.byFile) && index.byFile(note);
  const alias = Boolean(hit) && Boolean(index.byFile) && !byFile;
  const own = byFile ? index.nameOf(hit) : '';
  // with no name, the file's words: the note it opens when it resolves (a superseded name's replacement), else as written
  const file = byFile ? hit : note;
  const words = alias ? note : own || file.split('/').pop().replace(/\.md$/i, '').replace(/_+/g, ' ').trim();
  const head = target.includes('#') ? target.slice(target.indexOf('#') + 1).trim() : '';
  return head ? (words ? `${words} › ${head}` : head) : words;
}

// Markdown to HTML with the vault's links. `inline` for a one-line field (no wrapping <p>).
// Each link waits in the markdown as a placeholder holding a fresh random token, so no text in a
// note (an entity markdown decodes, say) can pass for one. Inside an attribute (a picture's alt
// text) a link gives only its words.
function toHtml(text, index, { inline = false } = {}) {
  if (text === null || text === undefined || text === '') return '';
  const links = [];
  const token = crypto.randomBytes(6).toString('hex');
  // An HTML comment (a `<!-- gm-only -->` fence) is never shown: `html: false` would print it as text.
  const src = String(text).replace(/<!--[\s\S]*?-->/g, '').replace(/[\uE000\uE001]/g, '').replace(/(!?)\[\[([^\]\n]+?)\]\]/g, (m, bang, inner) => {
    links.push({ bang: bang === '!', inner });
    return `${OPEN}${token}:${links.length - 1}${SHUT}`;
  });
  const html = inline ? md.renderInline(src) : md.render(src);
  const mark = new RegExp(`${OPEN}${token}:(\\d+)${SHUT}`, 'g');
  const words = (i) => {
    const l = links[Number(i)];
    const bar = l.inner.indexOf('|');
    const target = (bar >= 0 ? l.inner.slice(0, bar) : l.inner).split('#')[0];
    if (bar >= 0 && !l.bang) return esc(l.inner.slice(bar + 1).trim());
    if (l.bang && PICTURE.test(target.trim())) return esc(target.split('/').pop().trim());
    const note = target.trim();
    return esc(linkWords(l.inner.slice(0, bar >= 0 ? bar : undefined).trim(), note, note ? index.resolve(note) : null, index));
  };
  return html
    .replace(/="([^"]*)"/g, (attr, value) => `="${value.replace(mark, (m, i) => words(i))}"`)
    .replace(mark, (m, i) => linkHtml(links[Number(i)], index));
}

// `obj[f + 'Html']` for each field of `fields` that holds a string.
function addHtml(obj, fields, index, inline) {
  if (!obj || typeof obj !== 'object') return;
  for (const f of fields) {
    if (typeof obj[f] === 'string') obj[`${f}Html`] = toHtml(obj[f], index, { inline });
  }
}

// A foe row's stat block and lair actions, rendered beside the text (the text fields stay as they are).
function addFoeHtml(foe, index) {
  addHtml(foe, ['stats', 'lairActions'], index, false);
}

const BEAT_BLOCKS = ['situation', 'startsIt', 'readAloud', 'complications', 'gmNotes', 'extra', 'then', 'trigger'];

function present(model, { index }) {
  const m = structuredClone(model);
  addHtml(m.brief, Object.keys(m.brief || {}), index, false);
  // a beat, and a carried-over scene's note read as one (One run sheet, Task 5), alike
  const beatHtml = (b) => {
    addHtml(b, BEAT_BLOCKS, index, false);
    for (const s of b.spots || []) {
      addHtml(s, ['md'], index, false);
      for (const p of s.points || []) addHtml(p, ['text'], index, true);
    }
    for (const p of b.points || []) addHtml(p, ['text'], index, true);
    for (const x of b.ifs || []) addHtml(x, ['do', 'then'], index, true);
    for (const t of b.treasure || []) addHtml(t, ['text'], index, true);
    for (const w of b.who || []) addHtml(w, ['wants', 'playAs'], index, true);
    for (const a of b.arrivals || []) addHtml(a, ['text'], index, true);
    for (const f of b.foes || []) addFoeHtml(f, index);
  };
  for (const b of m.beats || []) beatHtml(b);
  for (const sc of m.scenes || []) if (sc.noteBeat) beatHtml(sc.noteBeat);
  // a scene's treasure (One run sheet, Task 5), links as links on its details
  for (const sc of m.scenes || []) {
    for (const t of sc.treasure || []) addHtml(t, ['text'], index, true);
    for (const h of sc.hoards || []) for (const t of h.items || []) addHtml(t, ['text'], index, true);
  }
  for (const p of m.prep || []) addHtml(p, ['md'], index, false);
  if (typeof m.threads === 'string') m.threadsHtml = toHtml(m.threads, index);
  // the Scene cell too: a link there reads as the place's name (audit S5), never `[[The Loop]]`
  for (const h of m.handouts || []) addHtml(h, ['name', 'scene', 'text'], index, true);
  for (const c of m.cast || []) if (c.foe) addFoeHtml(c.foe, index);
  // a caster PC's spells, rendered as a foe's stat block is, for the fight panel's fold
  for (const p of m.pcs || []) addHtml(p, ['spells'], index, false);
  // the PCs table's words (Task 34): a Thread or a Moment's `**bold**` and `[[link]]` shown as such, not as markup
  for (const p of m.pcs || []) addHtml(p, ['moment', 'touch', 'arc', 'thread'], index, true);
  for (const p of m.pcs || []) for (const x of p.parts || []) addHtml(x, ['text'], index, true);
  for (const p of m.people || []) addHtml(p, ['playAs', 'wants', 'now', 'where'], index, true);
  // the no-Plan sheet's record (Task 8): each markdown field gains its `…Html`, so a `[[link]]` opens the drawer
  const r = m.record;
  if (r) {
    addHtml(r.lastTime, ['recap'], index, false);
    addHtml(r.world, ['md'], index, false);
    // the In-game date and the Clocks, as the record wrote them, links as links (Task 11b, F5 and F9)
    if (r.world && typeof r.world.date === 'string' && r.world.date) r.world.dateHtml = r.world.date.split('\n').map((t) => toHtml(t, index, { inline: true })).join('<br>');
    if (r.world && Array.isArray(r.world.clocks)) r.world.clocksHtml = r.world.clocks.map((t) => toHtml(t, index, { inline: true }));
    // the Active threats too (fix wave FV, S2: the Stage's Tonight showed `[[X|Y]]` and `**` raw)
    if (r.world && Array.isArray(r.world.threats)) r.world.threatsHtml = r.world.threats.map((t) => toHtml(t, index, { inline: true }));
    const cu = r.comingUp || {};
    addHtml(cu, ['handoff'], index, false);
    if (Array.isArray(cu.intentions)) cu.intentionsHtml = cu.intentions.map((t) => toHtml(t, index, { inline: true }));
    if (cu.lead) {
      addHtml(cu.lead, ['md'], index, false);
      if (typeof cu.lead.title === 'string') cu.lead.titleHtml = toHtml(cu.lead.title, index, { inline: true });
      if (Array.isArray(cu.lead.schedule)) cu.lead.scheduleHtml = cu.lead.schedule.map((t) => toHtml(t, index, { inline: true }));
    }
    for (const c of r.cards || []) for (const it of c.items || []) addHtml(it, ['md'], index, true);
    for (const b of r.background || []) addHtml(b, ['md'], index, true);
  }
  return m;
}

module.exports = { present, toHtml };
