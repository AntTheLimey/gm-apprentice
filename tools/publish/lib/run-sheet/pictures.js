'use strict';
// The pictures the GM may Show the players (#951): every `![[picture]]` in a beat's own words (never its GM Notes, which
// the beat reader keeps apart in `gmNotes`), and every Handouts & Props row that names a picture. A picture the Keeper's
// alone says so: by its file's name (`map-camp-keeper.jpg`, `plan-gm.png`) or by the bold label it sits under
// (`**Keeper map**`); such a one is never offered. Each is the vault-relative path the players' screen serves.

const path = require('path');
const { links } = require('./plan-text');

const PICTURE = /\.(jpe?g|png|webp|gif|svg|avif)$/i; // the same list as present.js
const KEEPERS = /keeper|(^|[^a-z])gm([^a-z]|$)|gm[ _-]?only|secret/i;
// the beat fields the players may be shown from: every block but gmNotes
const BEAT_FIELDS = ['situation', 'startsIt', 'readAloud', 'complications', 'extra', 'then', 'trigger'];

const keepersOnly = (pic, label) => KEEPERS.test(path.posix.basename(pic)) || (label && KEEPERS.test(label));

// The pictures embedded in some markdown, each with the bold label it sits under (the last `**…**` before it, on its
// line or an earlier one).
function embedsIn(md, index) {
  const out = [];
  let label = '';
  for (const line of String(md || '').split('\n')) {
    // a line's own pieces in order: bold labels and picture embeds
    const re = /\*\*([^*]+)\*\*|!\[\[([^\]|#]+)(?:[|#][^\]]*)?\]\]/g;
    let m;
    while ((m = re.exec(line))) {
      if (m[1] !== undefined) { label = m[1]; continue; }
      const name = m[2].trim();
      if (!PICTURE.test(name)) continue;
      const pic = index.picture(name);
      if (pic) out.push({ pic, label });
    }
  }
  return out;
}

// A Handouts row's picture: its first cell names a picture file, plainly or as a link.
function handoutPicture(name, index) {
  const first = links(name)[0] || String(name || '').trim();
  return PICTURE.test(first) ? index.picture(first) : null;
}

function showablePictures(beats, handouts, index) {
  const pics = new Set();
  for (const b of beats || []) {
    const md = BEAT_FIELDS.map((f) => (typeof b[f] === 'string' ? b[f] : '')).concat((b.spots || []).map((s) => (typeof s.md === 'string' ? s.md : '')));
    for (const text of md) for (const { pic, label } of embedsIn(text, index)) if (!keepersOnly(pic, label)) pics.add(pic);
  }
  for (const h of handouts || []) {
    const pic = handoutPicture(h.name, index);
    if (pic && !keepersOnly(pic, '')) pics.add(pic);
  }
  return [...pics].sort();
}

module.exports = { showablePictures, handoutPicture, embedsIn, KEEPERS };
