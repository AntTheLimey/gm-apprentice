'use strict';
// The Blades in the Dark scoundrel sheet on a PC page (#1064): the note read into the sheet's state
// (parse.js), drawn by the same module the browser redraws with (js/fitd-sheet.js), so the static
// page is the prototype's sheet showing the note. A crew note (isCrew) gets the crew sheet (crew.js).
const { splitWidened, withRowNotes } = require('../sheet-parse');
const { isCrew } = require('../../crew');
const { blades } = require('./data');
const { readPc, leftHtml, isFitDConsumedTitle } = require('./parse');
const { renderCrewSheet, crewPage, isCrewConsumedTitle } = require('./crew');
const { renderPc, pcState, noCrewEffects } = require('../../../js/fitd-sheet.js');

// One read of a note per page: the build hands the renderer and the page template the same sections array, so the
// page's header (fitdPage) reuses the sheet's read. Held only as long as the array is.
const reads = new WeakMap();
function readOnce(frontmatter, allSections) {
  const key = Array.isArray(allSections) ? allSections : null;
  if (key && reads.has(key)) return reads.get(key);
  const { sections, notes } = splitWidened(allSections, isFitDConsumedTitle);
  const read = { ...readPc(frontmatter, sections), notes };
  if (key) reads.set(key, read);
  return read;
}

// The sheet's HTML, or null when the note has nothing a sheet is made from. What the sheet cannot
// place follows it as written; a cell beyond a table's header is listed in "Notes on rows".
// `meta` is the build's (a crew's sheet takes its name from meta.title).
function renderFitDSheet(frontmatter, allSections, meta) {
  if (isCrew(frontmatter)) return renderCrewSheet(frontmatter, allSections, meta);
  const read = readOnce(frontmatter, allSections);
  if (!read.sheet) return null;
  const html = renderPc(pcState(read.model), blades(), { effects: noCrewEffects(read.crew), playbookName: read.playbookName });
  const left = read.left.length ? `<div class="fitd-left">\n${leftHtml(read.left)}\n</div>` : '';
  return withRowNotes(`<div class="fitd-sheet">${html}${left}</div>`, read.notes);
}

// The sections a note's sheet takes over, for pc.js: the scoundrel sheet's, or the crew sheet's.
const fitdConsumedTitleMatcher = (frontmatter) => (isCrew(frontmatter) ? isCrewConsumedTitle : isFitDConsumedTitle);

// What a Blades page shows around the sheet (pc.js): a scoundrel's alias at the head of the header,
// or a crew's type ({ crewType }; null when the crew has no sheet).
// `title`: the page's (a crew's sheet is read with it as the crew's name).
function fitdPage(frontmatter, sections, title) {
  if (isCrew(frontmatter)) return crewPage(frontmatter, sections, title);
  return { alias: readOnce(frontmatter, sections).model.alias };
}

module.exports = { renderFitDSheet, isFitDConsumedTitle, fitdConsumedTitleMatcher, fitdPage };
