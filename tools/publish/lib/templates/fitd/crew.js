'use strict';
// The Blades in the Dark crew sheet on a crew page (#1064 Task 5): the note read into the crew state
// (crew-parse.js), drawn by the same module the browser redraws with (js/fitd-crew-sheet.js), so the
// static page is the prototype's crew sheet showing the note, read-only until tonight's code.
const { splitWidened, withRowNotes } = require('../sheet-parse');
const { blades } = require('./data');
const { readCrew, isCrewConsumedTitle } = require('./crew-parse');
const { leftHtml } = require('./parse');
const { renderCrew, crewState } = require('../../../js/fitd-crew-sheet.js');
const { crewSeed, seedHash, crewLiveData, crewIsland } = require('./crew-live-data');
const { crewInfo } = require('./live-data');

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
  // A site with no live backend saves the crew in the browser: no code bar (nothing to unlock).
  const html = renderCrew(crewState(read.model), blades(), { type: read.type, preview: !!meta && meta.live === false });
  const left = read.left.length ? `<div class="fitd-left">\n${leftHtml(read.left)}\n</div>` : '';
  const live = crewLiveData(read.model, read.type, meta);
  return withRowNotes(`<div class="fitd-sheet">${html}${left}</div>`, read.notes) + (live ? '\n' + crewIsland(live) : '');
}

// What a crew page shows around the sheet (templates/pc.js): the crew type's name. Null without a sheet.
// `title` is the page's, as the build gave the renderer, so the page reuses the sheet's read.
function crewPage(frontmatter, sections, title) {
  const read = readOnce(frontmatter, sections, title || '');
  return read.sheet ? { crewType: blades().crews[read.type].name } : null;
}

// The crew as its scoundrels' pages know it (fitd/live-data.js crewInfo), from the same read the crew page makes,
// so the key and note hash are the crew page's own. Null without a sheet or without a campaign. `meta` is the crew
// page's (the build's: its title, campaign id and live key).
function crewInfoOf(frontmatter, allSections, meta) {
  const read = readOnce(frontmatter, allSections, (meta && meta.title) || '');
  return read.sheet ? crewInfo(read.model, read.type, meta) : null;
}

// The crew as the party board knows it (js/fitd-party.js): the record's key and note hash (the crew page's own), type
// and name, and the seed's figures the strip and the cards read (not the notes, cohorts or contacts). Null without a
// sheet or a campaign.
const BOARD_SEED = ['tier', 'hold', 'heat', 'wanted', 'coin', 'rep', 'xp', 'mastery', 'upgrades', 'lairUp', 'claims'];
function crewBoardOf(frontmatter, allSections, meta) {
  const read = readOnce(frontmatter, allSections, (meta && meta.title) || '');
  const live = read.sheet ? crewLiveData(read.model, read.type, meta) : null;
  if (!live) return null;
  return { key: live.key, note: live.note, type: live.type, name: live.name, seed: Object.fromEntries(BOARD_SEED.filter((k) => k in live.seed).map((k) => [k, live.seed[k]])) };
}

module.exports = { renderCrewSheet, crewPage, crewInfoOf, crewBoardOf, crewSeed, seedHash, isCrewConsumedTitle };
