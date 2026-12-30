'use strict';
// The Blades in the Dark scoundrel sheet on a PC page (#1064): the note read into the sheet's state
// (parse.js), drawn by the same module the browser redraws with (js/fitd-sheet.js), so the static
// page is the prototype's sheet showing the note. A crew note keeps its old sheet until the crew
// sheet comes (crew-interim.js).
const { splitWidened, withRowNotes } = require('../sheet-parse');
const { isCrew } = require('../../crew');
const { blades } = require('./data');
const { readPc, leftHtml, isFitDConsumedTitle } = require('./parse');
const { renderCrewInterim, isCrewInterimConsumedTitle } = require('./crew-interim');
const { renderPc, pcState, noCrewEffects } = require('../../../js/fitd-sheet.js');

// The sheet's HTML, or null when the note has nothing a sheet is made from. What the sheet cannot
// place follows it as written; a cell beyond a table's header is listed in "Notes on rows".
function renderFitDSheet(frontmatter, allSections) {
  if (isCrew(frontmatter)) return renderCrewInterim(frontmatter, allSections);
  const { sections, notes } = splitWidened(allSections, isFitDConsumedTitle);
  const read = readPc(frontmatter, sections);
  if (!read.sheet) return null;
  const html = renderPc(pcState(read.model), blades(), { effects: noCrewEffects(read.crew), playbookName: read.playbookName });
  const left = read.left.length ? `<div class="fitd-left">\n${leftHtml(read.left)}\n</div>` : '';
  return withRowNotes(`<div class="fitd-sheet">${html}${left}</div>`, notes);
}

// The sections a note's sheet takes over, for pc.js: the scoundrel sheet's, or a crew's old ones.
const fitdConsumedTitleMatcher = (frontmatter) => (isCrew(frontmatter) ? isCrewInterimConsumedTitle : isFitDConsumedTitle);

// What a scoundrel's page shows around the sheet (pc.js): the alias at the head of the header.
// Null for a crew, whose page is not a scoundrel's.
function fitdPage(frontmatter, sections) {
  if (isCrew(frontmatter)) return null;
  return { alias: readPc(frontmatter, sections).model.alias };
}

module.exports = { renderFitDSheet, isFitDConsumedTitle, fitdConsumedTitleMatcher, fitdPage };
