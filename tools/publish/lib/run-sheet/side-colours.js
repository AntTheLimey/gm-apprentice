'use strict';
// The run sheet's side colours: a vault setting (vault.run_sheet.side_colours and .own_colours.*), read into the
// model, and changed with `gma settings`. The rows' damage box (vault.run_sheet.row_damage_box) is read here too.
const { getPath } = require('../settings/types');
const { REGISTRY } = require('../settings/registry');

const SIDES = ['pc', 'ally', 'foe', 'neutral'];
const HEX = /^#[0-9a-f]{6}$/i;
// The first site tool that reads a `vault.run_sheet` key: an older one stops a player build on an unknown key under
// `vault` (settings/layout.js), so the route does not write for a site pinned to one. Named once; it follows the release.
const SITE_TOOL_FROM = '1.70.47';
const PRESETS = REGISTRY.find((e) => e.name === 'vault.run_sheet.side_colours').values;
const DEFAULT_OWN = Object.fromEntries(SIDES.map((k) => [k, REGISTRY.find((e) => e.name === `vault.run_sheet.own_colours.${k}`).default]));

// { preset, own } from the settings' values, and the prep notes for each own colour that is not #rrggbb (it reads as
// its default).
function readSideColours(values) {
  const warnings = [];
  const held = getPath(values, ['vault', 'run_sheet']) || {};
  const preset = PRESETS.includes(held.side_colours) ? held.side_colours : 'pens';
  const own = {};
  for (const k of SIDES) {
    const v = held.own_colours && held.own_colours[k];
    if (typeof v === 'string' && HEX.test(v.trim())) own[k] = v.trim().toLowerCase();
    else {
      own[k] = DEFAULT_OWN[k];
      if (v !== undefined && v !== DEFAULT_OWN[k]) warnings.push({ kind: 'side-colours', note: null, text: `vault.run_sheet.own_colours.${k} is "${v}", not a colour like #2c7739 (#rrggbb): the default ${DEFAULT_OWN[k]} is used` });
    }
  }
  return { sideColours: { preset, own }, warnings };
}

// The fight rows' type-in damage box (#916), a vault setting beside the colours: on only when the vault says true.
const readRowDamageBox = (values) => (getPath(values, ['vault', 'run_sheet']) || {}).row_damage_box === true;

// The grace time (vault.run_sheet.counts_after_seconds, spec 5.8): a whole number of seconds from 0 to 60, else its default.
const COUNTS_AFTER = REGISTRY.find((e) => e.name === 'vault.run_sheet.counts_after_seconds');
const readCountsAfter = (values) => {
  const v = (getPath(values, ['vault', 'run_sheet']) || {}).counts_after_seconds;
  return Number.isInteger(v) && v >= COUNTS_AFTER.min && v <= COUNTS_AFTER.max ? v : COUNTS_AFTER.default;
};

module.exports = { SIDES, HEX, PRESETS, SITE_TOOL_FROM, DEFAULT_OWN, readSideColours, readRowDamageBox, readCountsAfter };
