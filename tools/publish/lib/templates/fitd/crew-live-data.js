'use strict';
// What a crew page gives its live sheet (#1064 Task 7, js/fitd-crew.js): the island
// `<script type="application/json" id="fitd-crew-data">{ key, note, gen, seed, name, type, live }</script>`.
// key: the crew's record in KV, `crew:<campaignId>:<crewSlug>` (the slug is the page's live key, as a PC's).
// seed: the note's crew state, all the sheet changes at the table (crewSeed); note: its hash, which tells the
// server a hand edit of the note from the record it holds; gen: the build's time, so a page from an older build
// never reseeds a record a newer one made. live: the site has the live backend (live stats on);
// without it the sheet is saved in the browser only.
const crypto = require('node:crypto');
const { liveDataScript } = require('../gurps/live-data');

const DOM_ID = 'fitd-crew-data';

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

// The island's data for a crew read from its note, or null when the build gave no campaign or live key.
function crewLiveData(model, type, meta) {
  if (!meta || !meta.campaignId || !meta.pcSlug) return null;
  const seed = crewSeed(model);
  return { key: `crew:${meta.campaignId}:${meta.pcSlug}`, note: seedHash(seed), gen: Number.isFinite(meta.gen) ? meta.gen : 0, seed, name: model.name || '', type, live: meta.live === true };
}

const crewIsland = (data) => liveDataScript(data, DOM_ID);

module.exports = { crewSeed, seedHash, crewLiveData, crewIsland, DOM_ID };
