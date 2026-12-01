'use strict';
// The fight rows' type-in damage box (#916) is a vault setting, off unless set. The browser tests that type into a
// row's box (`data-fhp`) turn it on in their temp vault, through the settings writer, so the rows draw as they did.
const { applyChanges } = require('../../lib/settings/write');

function rowBoxOn(vault) {
  applyChanges(vault, [{ op: 'set', name: 'vault.run_sheet.row_damage_box', value: true }]);
}

module.exports = { rowBoxOn };
