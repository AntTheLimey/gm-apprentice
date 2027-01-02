'use strict';
// The badges a PC page's header shows after the player: the note's `display_meta` list,
// else the site's `header_facts`. The one definition: the page header (templates/pc.js) and the link
// preview card (previews.js) both read it, so they cannot disagree.
const { plainMetaValue, plainRefValue, extractSections, stripGmOnly, playerSafeMarkdown, NOTE_NAME_FIELDS } = require('./processor');
const { backgroundParts } = require('./pc-background');
const { excerptFromMarkdown } = require('./excerpt');
const { labelsForLinks } = require('./wikilink');

function formatLabel(fieldName) {
  return String(fieldName)
    .replace(/_/g, ' ')
    .replace(/\b\w/g, c => c.toUpperCase());
}

// `defaults` is the site's `header_facts` setting: what a note with no `display_meta` of its own shows.
function headerMetaFields(fm, defaults) {
  if (!Array.isArray(defaults)) throw new Error('headerMetaFields was not given the site\'s header_facts; the caller must pass publishConfig.header_facts');
  return Array.isArray(fm.display_meta) ? fm.display_meta : defaults;
}

// [label, text] for each header badge that has a value, in order. The text is what the
// reader sees: a wikilink as its label, a Date as the date written, a bare note name as
// words (a field that names a note, see NOTE_NAME_FIELDS).
// A field the page knows names a note, or a value of a field it does not know that is written
// as a note's name is: capitals, underscores, no spaces (`Old_Tom`). A lower-case one
// (`field_agent`) is free text and keeps its underscores.
const BARE_NOTE_NAME = /^\p{Lu}[^\s\[\]|]*_[^\s\[\]|]*$/u;
const namesNote = (field, raw) => NOTE_NAME_FIELDS.has(field) || (typeof raw === 'string' && BARE_NOTE_NAME.test(raw.trim()));

// The badges a Blades scoundrel's page leaves out: the sheet's Who block is who they are (#1064).
const BLADES_DROPPED = /^(Age|Nationality)$/;

// `drop`: labels the page leaves out (BLADES_DROPPED on a Blades scoundrel's page).
function headerMeta(fm, defaults, drop = null) {
  return headerMetaFields(fm, defaults)
    .filter(field => fm[field] != null && fm[field] !== '')
    .filter(field => !(drop && drop.test(formatLabel(field))))
    .map(field => [formatLabel(field), (namesNote(field, fm[field]) ? plainRefValue(fm[field]) : plainMetaValue(fm[field])).trim()]);
}

// The hook a PC page opens with, first that says something: the note's `hook`, the first
// sentence of its backstory (`### Backstory`, or the older one-line field), its key_traits,
// the first sentence of the published body with the sheet's own lines dropped. The one
// definition: the page (templates/pc.js), the preview card (previews.js) and the Characters
// index card all call it. Printed as the prologue shows it: a labelled link the GM wrote prints its
// label (read in the source), and a `[[ ]]` a player typed (escaped by the sync) stays as typed.
// `from` says which: 'hook', 'backstory', 'traits' or 'excerpt' ('' with no text).
function pcEpithet(page) {
  const fm = page.frontmatter || {};
  const hook = labelsForLinks(typeof fm.hook === 'string' ? fm.hook : '').trim();
  if (hook) return { text: hook, from: 'hook' };
  // With no published text the note itself is read through the player strip chain, so a
  // gm-only block, a %% comment and the two crossed never give anything up.
  const source = stripGmOnly(page && page.publishedMarkdown != null ? page.publishedMarkdown
    : playerSafeMarkdown((page && page.markdown) || '').text);
  // Any other comment is an authoring note, never story (the renderer would print it as text).
  const parts = backgroundParts(extractSections(labelsForLinks(source.replace(/<!--[\s\S]*?(?:-->|$)/g, ''))));
  const opening = parts ? parts.firstSentence.trim() : '';
  if (opening) return { text: opening, from: 'backstory' };
  const traits = Array.isArray(fm.key_traits)
    ? fm.key_traits.map(t => String(t == null ? '' : t).trim()).filter(Boolean).join(', ')
    : String(fm.key_traits || '');
  const traitText = labelsForLinks(traits).trim();
  if (traitText) return { text: traitText, from: 'traits' };
  const excerpt = excerptFromMarkdown(source, { skipSheetLines: true });
  return { text: excerpt, from: excerpt ? 'excerpt' : '' };
}

// `cocFolio`: the page is the CoC folio, which shows the hook only when the note gives one (its
// `hook` or its backstory's opening), so a card or preview of it says the same.
function pcEpithetText(page, { cocFolio = false } = {}) {
  const quote = pcEpithet(page);
  return !cocFolio || quote.from === 'hook' || quote.from === 'backstory' ? quote.text : '';
}

module.exports = { BLADES_DROPPED, headerMetaFields, headerMeta, pcEpithet, pcEpithetText };
