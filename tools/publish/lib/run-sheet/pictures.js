'use strict';
// The pictures the GM may Show the players (#951): every `![[picture]]` in a beat's own words, and every Handouts &
// Props row that names a picture, less any picture the Keeper's anywhere. A picture is the Keeper's when its file's name
// says so (`map-camp-keeper.jpg`, `plan-gm.png`), when it sits under a label that says so (`**Keeper map**` opening a
// line, kept until a blank line or a heading), when its Handouts row says so, or when it is embedded inside a gm-only
// fence of the Plan, a beat's GM notes, or a `## GM Notes` section. Once the Keeper's, never offered, wherever else it
// also appears. Each is the vault-relative path the players' screen serves.

const path = require('path');
const { links, sections } = require('./plan-text');

const PICTURE = /\.(jpe?g|png|webp|gif|svg|avif)$/i; // the same list as present.js
const KEEPERS = /keeper|(^|[^a-z])gm([^a-z]|$)|gm[ _-]?only|secret/i;
// the beat fields the players may be shown from: every block but gmNotes
const BEAT_FIELDS = ['situation', 'startsIt', 'readAloud', 'complications', 'extra', 'then', 'trigger'];
const EMBED = /!\[\[([^\]|#]+)(?:[|#][^\]]*)?\]\]/g;

const keeperName = (pic) => KEEPERS.test(path.posix.basename(pic));

// The pictures embedded in some markdown, each with the label it sits under: a `**label**` opening a line holds until a
// blank line or a heading. A bold word inside a line is no label (Codex: "Routes to **hidden tunnels**" under a Keeper
// label must not lift it).
function embedsIn(md, index) {
  const out = [];
  let label = '';
  let gm = false; // under a `GM Notes` heading, until the next heading (CodeRabbit: an unfenced one in a scene note)
  for (const line of String(md || '').split('\n')) {
    const t = line.trim();
    const head = t.match(/^#{1,6}\s+(.*)$/);
    if (head) gm = /^gm notes\b/i.test(head[1].replace(/[*_]/g, '').trim());
    if (!t || head) { label = ''; if (!t) continue; }
    const lead = t.match(/^\*\*([^*]+)\*\*/);
    if (lead) label = lead[1];
    for (const m of line.matchAll(EMBED)) {
      const name = m[1].trim();
      if (!PICTURE.test(name)) continue;
      const pic = index.picture(name);
      if (pic) out.push({ pic, label: gm ? 'GM Notes' : label });
    }
  }
  return out;
}

// A Handouts row's picture: its first cell names a picture file, plainly or as a link.
function handoutPicture(name, index) {
  const first = links(name)[0] || String(name || '').replace(/\*\*[^*]*\*\*/g, '').trim();
  return PICTURE.test(first) ? index.picture(first) : null;
}

// `planBody` is the Plan's whole text, fences and all: its gm-only parts and its `## GM Notes` section mark their
// pictures the Keeper's.
function showablePictures(beats, handouts, index, { planBody = '', splitGm = null } = {}) {
  const offered = new Set();
  const keepers = new Set();
  const keep = (md) => { for (const { pic } of embedsIn(md, index)) keepers.add(pic); };
  if (splitGm) keep(splitGm(planBody).gm);
  for (const s of sections(planBody, 2)) if (/^gm notes\b/i.test(s.title)) keep(s.text);
  for (const b of beats || []) {
    keep(b.gmNotes);
    // the structured blocks too: a picture in a point, an If row or a treasure line (CodeRabbit)
    const md = BEAT_FIELDS.map((f) => (typeof b[f] === 'string' ? b[f] : ''))
      .concat((b.spots || []).map((s) => (typeof s.md === 'string' ? s.md : '')))
      .concat((b.spots || []).flatMap((s) => (s.points || []).map((x) => String((x && x.text) || ''))))
      .concat((b.points || []).map((x) => String((x && x.text) || '')), (b.treasure || []).map((x) => String((x && x.text) || '')))
      .concat((b.ifs || []).map((x) => `${(x && x.do) || ''} ${(x && x.then) || ''}`));
    for (const text of md) {
      for (const { pic, label } of embedsIn(text, index)) {
        if (keeperName(pic) || (label && KEEPERS.test(label))) keepers.add(pic);
        else offered.add(pic);
      }
    }
  }
  for (const h of handouts || []) {
    const pic = handoutPicture(h.name, index);
    if (!pic) continue;
    // the whole row speaks for its picture: a Keeper word in any cell keeps it back
    if (keeperName(pic) || KEEPERS.test([h.name, h.scene, h.status, h.text].join(' '))) keepers.add(pic);
    else offered.add(pic);
  }
  return [...offered].filter((p) => !keepers.has(p)).sort();
}

module.exports = { showablePictures, handoutPicture, embedsIn, KEEPERS };
