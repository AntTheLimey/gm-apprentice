'use strict';
// The Blades party board (#1064 Task 9): the crew strip and a card per scoundrel, drawn by js/fitd-party.js, the module
// the browser repaints it with from each PC's saved state and the crew's record. The static board shows the notes'
// values. entries: [{ name, outputPath, portrait, data }] where data is fitd/pc.js fitdBoardData's; a crew note gives
// none, so the crew is never a card.
const { boardHtml } = require('../../../js/fitd-party');
const { blades } = require('./data');
const { relativeHref, encodeHref } = require('../../processor');

function buildFitdPartyManifest(campaignId, entries) {
  const list = (entries || []).filter((e) => e && e.data);
  const crews = new Map();
  for (const e of list) if (e.data.crew && !crews.has(e.data.crew.key)) crews.set(e.data.crew.key, e.data.crew);
  const pcs = list.map((e) => ({
    pcSlug: e.data.pcSlug, name: e.name, outputPath: e.outputPath, portrait: e.portrait != null ? e.portrait : null,
    playbook: e.data.playbook || null, playbookName: e.data.playbookName || '', player: e.data.player || '',
    crewKey: e.data.crewKey || null, model: e.data.model,
  })).sort((a, b) => String(a.name).localeCompare(String(b.name)));
  if (!pcs.length) return null;
  return { campaignId, pcs, crews: [...crews.values()].sort((a, b) => String(a.name).localeCompare(String(b.name))) };
}

function renderFitdBoard(manifest, rosterOutputPath) {
  if (!manifest || !manifest.pcs || !manifest.pcs.length) return null;
  const hrefs = {};
  for (const pc of manifest.pcs) hrefs[pc.pcSlug] = encodeHref(relativeHref(rosterOutputPath, pc.outputPath));
  for (const c of manifest.crews || []) if (c.outputPath) hrefs[c.key] = encodeHref(relativeHref(rosterOutputPath, c.outputPath));
  return boardHtml(blades(), manifest, { hrefs, crewStates: {}, blobs: {} });
}

module.exports = { buildFitdPartyManifest, renderFitdBoard };
