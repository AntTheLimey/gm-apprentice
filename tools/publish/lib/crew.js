'use strict';
// A Blades in the Dark crew sheet is a `type: pc` note with `sheet_kind: crew` (absent: a character). It has a sheet
// page like a PC's, but it is no one at the table: every list of PCs (the party board, the party page, the run
// sheet's party, the live PC sheets) leaves it out. The same rule as vaultlib.is_crew.

function isCrew(frontmatter) {
  const kind = frontmatter && typeof frontmatter === 'object' ? frontmatter.sheet_kind : null;
  return typeof kind === 'string' && kind.trim().toLowerCase() === 'crew';
}

module.exports = { isCrew };
