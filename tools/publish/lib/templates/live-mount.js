// Maps a campaign's system id to its live-tracking client. Single source of
// truth so pc.js does not hard-code any one system. Keyed by canonical system id; the
// aliases that name each are the shared list (shared-lists.js).
const { systemId } = require('../shared-lists');

const CLIENTS = {
  'gurps-4e': { script: 'gurps-live.js', domId: 'gurps-live-data' },
  'coc-7e': { script: 'coc-live.js', domId: 'coc-live-data' },
  'coc-7e-regency': { script: 'coc-live.js', domId: 'coc-live-data' },
  'dnd-5e-2024': { script: 'dnd-live.js', domId: 'dnd-live-data' },
  'fitd': { script: 'fitd-live.js', domId: 'fitd-live-data' },
};

function clientFor(system) {
  const id = systemId(system);
  return (id && CLIENTS[id]) || null;
}

// Ordered <script src> hrefs: the shared store must load before the client that
// reads window.__liveState. Empty when the system has no live client.
function liveScriptHrefs(rootHref, system) {
  const c = clientFor(system);
  if (!c) return [];
  return [rootHref + 'js/live-state.js', rootHref + 'js/' + c.script];
}

// A Blades crew page's sheet scripts (#1064), in load order: the Blades data (window.BLADES), the shared sheet parts,
// the crew sheet's markup, what both live sheets share in the browser, then its live client. Loaded with live stats
// on or off: with no backend the crew sheet is saved in the browser.
const CREW_SCRIPTS = ['fitd-data.js', 'fitd-sheet.js', 'fitd-crew-sheet.js', 'fitd-client.js', 'fitd-crew.js'];
function crewScriptHrefs(rootHref) {
  return CREW_SCRIPTS.map((f) => rootHref + 'js/' + f);
}

// A Blades scoundrel page's (#1064 Task 8), in load order: the PC store, the Blades data, the sheet's markup, the
// shared browser parts, then the live sheet (fitd's client above). Loaded with live stats on or off, as the crew's
// are: with no backend the sheet is saved in the browser. A scoundrel page loads these in place of liveScriptHrefs.
const PC_SCRIPTS = ['live-state.js', 'fitd-data.js', 'fitd-sheet.js', 'fitd-client.js', CLIENTS.fitd.script];
function pcScriptHrefs(rootHref) {
  return PC_SCRIPTS.map((f) => rootHref + 'js/' + f);
}

module.exports = { clientFor, liveScriptHrefs, crewScriptHrefs, pcScriptHrefs, CREW_SCRIPTS, PC_SCRIPTS };
