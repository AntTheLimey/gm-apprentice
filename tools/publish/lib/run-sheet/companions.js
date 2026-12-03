'use strict';
// The party's companions for the run sheet (#982): every npc or creature note marked `companion: true` (an Ally, a
// follower, a familiar, a cohort, a mount), read by the site's own rule for the flag (processor.js flagIsYes, as
// story-figures.js reads it). The party is the session's PCs plus these; the GM places each on a scene as a PC is
// placed. A dead one (lib/fate.js, the rule the cast and the beats use) is left out, and so is a PC (it is in the
// party as a PC already) and a note whose frontmatter does not parse (its flag cannot be read). Never throws.

const { stemName, ownName } = require('./notes');
const { flagIsYes } = require('../processor');
const fate = require('../fate');

const TYPES = new Set(['npc', 'creature']);

function readCompanions(index) {
  const out = [];
  for (const p of index.notes()) {
    const read = index.read(p);
    if (!read || read.unreadable) continue;
    const fm = read.fm || {};
    if (!TYPES.has(String(fm.type || '').trim().toLowerCase())) continue;
    if (!flagIsYes(fm.companion)) continue;
    if (fate.isDeadBody(read.body, fm)) continue;
    out.push({ note: p, name: ownName(fm, read.body) || stemName(p), portrait: index.portrait(p) });
  }
  return out.sort((a, b) => a.name.localeCompare(b.name) || (a.note < b.note ? -1 : a.note > b.note ? 1 : 0));
}

module.exports = { readCompanions };
