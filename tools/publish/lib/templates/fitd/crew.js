'use strict';
// The Blades in the Dark crew sheet on a crew page (#1064 Task 5): the note read into the crew state
// (crew-parse.js), drawn by the same module the browser redraws with (js/fitd-crew-sheet.js), so the
// static page is the prototype's crew sheet showing the note, read-only until tonight's code.
const crypto = require('node:crypto');
const { splitWidened, withRowNotes } = require('../sheet-parse');
const { blades } = require('./data');
const { readCrew, isCrewConsumedTitle } = require('./crew-parse');
const { leftHtml } = require('./parse');
const { renderCrew, crewState } = require('../../../js/fitd-crew-sheet.js');

// One read of a note per page, as fitd/pc.js does for a scoundrel: the sheet and the page header share it.
const reads = new WeakMap();
function readOnce(frontmatter, allSections, title) {
  const key = Array.isArray(allSections) ? allSections : null;
  const hit = key && reads.get(key);
  if (hit && hit.title === title) return hit.read;
  const { sections, notes } = splitWidened(allSections, isCrewConsumedTitle);
  const read = { ...readCrew(frontmatter, sections, title), notes };
  if (key) reads.set(key, { title, read });
  return read;
}

// The sheet's HTML, or null when the note names no crew type the sheet knows. `meta.title` is the
// page's title: the crew's name on the sheet. What the sheet cannot place follows it as written.
function renderCrewSheet(frontmatter, allSections, meta) {
  const read = readOnce(frontmatter, allSections, (meta && meta.title) || '');
  if (!read.sheet) return null;
  const html = renderCrew(crewState(read.model), blades(), { type: read.type });
  const left = read.left.length ? `<div class="fitd-left">\n${leftHtml(read.left)}\n</div>` : '';
  return withRowNotes(`<div class="fitd-sheet">${html}${left}</div>`, read.notes);
}

// What a crew page shows around the sheet (templates/pc.js): the crew type's name. Null without a sheet.
function crewPage(frontmatter, sections) {
  const key = Array.isArray(sections) ? sections : null;
  const hit = key && reads.get(key);
  const read = hit ? hit.read : readOnce(frontmatter, sections, '');
  return read.sheet ? { crewType: blades().crews[read.type].name } : null;
}

// The live part of the crew state: everything the sheet changes at the table, so not the name (the
// note's title) and not what only one phone's view holds (tab, selected claim, an open Veteran picker).
const NOT_SEEDED = ['name', 'tab', 'sel', 'vetOpen', 'vetSrc'];
function crewSeed(model) {
  const seed = JSON.parse(JSON.stringify(model));
  for (const k of NOT_SEEDED) delete seed[k];
  return seed;
}

// sha-256 hex of the seed as canonical JSON (keys sorted at every level), so key order never matters.
const canonical = (v) => (Array.isArray(v) ? `[${v.map(canonical).join(',')}]`
  : v && typeof v === 'object' ? `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${canonical(v[k])}`).join(',')}}`
    : JSON.stringify(v));
const seedHash = (seed) => crypto.createHash('sha256').update(canonical(seed)).digest('hex');

module.exports = { renderCrewSheet, crewPage, crewSeed, seedHash, isCrewConsumedTitle };
