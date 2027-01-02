'use strict';
// What a scoundrel's page gives its live sheet (#1064 Task 8, js/fitd-live.js): the island
// `<script type="application/json" id="fitd-live-data">{ campaignId, pcSlug, live, model, playbookName, crewName, crew }</script>`.
// campaignId and pcSlug: the PC store's identity (js/live-state.js, `loadout:<campaign>:<pc>:<player>`), as every
// system's live sheet has it. live: the site has the live backend (live stats on); without it the sheet is saved in
// the browser only. model: the note's state (parse.js), the vault layer under the store's. crew: the campaign's crew
// (crewInfo), whose record the page reads, never writes, for what the crew changes on the sheet; null with none.
const { liveDataScript } = require('../gurps/live-data');
const { clientFor } = require('../live-mount');
const { crewLiveData } = require('./crew-live-data');

const DOM_ID = clientFor('fitd').domId;

// A crew, as a scoundrel's page knows it: its record's key and note hash (the crew page's own, so a record from a
// hand-edited note reads as stale), its type and name, and the crew figures that change a scoundrel's sheet (Mastery,
// the upgrades), from the note. Null when the build gave no campaign or live key.
function crewInfo(model, type, meta) {
  const live = crewLiveData(model, type, meta);
  if (!live) return null;
  return { key: live.key, note: live.note, type, name: live.name, state: { mastery: live.seed.mastery, upgrades: live.seed.upgrades } };
}

// The crew a scoundrel belongs to: the one the PC's Crew line names; else the campaign's only crew; else none.
function crewFor(crews, crewName) {
  const list = Array.isArray(crews) ? crews.filter(Boolean) : [];
  const want = String(crewName || '').trim().toLowerCase();
  return list.find((c) => String(c.name).trim().toLowerCase() === want) || (list.length === 1 ? list[0] : null);
}

// The island's data for a scoundrel read from its note (fitd/pc.js), or null when the build gave no campaign or
// live key. `crew`: crewFor's answer.
function pcLiveData(read, meta, crew = null) {
  if (!meta || !meta.campaignId || !meta.pcSlug) return null;
  return {
    campaignId: meta.campaignId, pcSlug: meta.pcSlug, live: meta.live === true,
    model: read.model, playbookName: read.playbookName || '', crewName: read.crew || (crew ? crew.name : ''), crew: crew || null,
  };
}

const pcIsland = (data) => liveDataScript(data, DOM_ID);

module.exports = { crewInfo, crewFor, pcLiveData, pcIsland, DOM_ID };
