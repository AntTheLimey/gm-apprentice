'use strict';
// A place's link-preview card says "Part of <parent>" only for a parent the site shows: an unpublished place's name
// is on no card (the page drops that crumb the same way), and the Overview's own parent shows as the campaign's name.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { build } = require('../lib/build');
const { writeNewConfig } = require('./helpers/settings-files');

const loc = (parent, extra = '') => `---\ntype: location\n${parent ? `parent_location: "[[${parent}]]"\n` : ''}${extra}---\n\nA place.\n`;
const FILES = {
  '_Campaign/Overview.md': '---\ntype: campaign_overview\ncampaign: Salt Road\n---\n\nA coast.\n',
  'Locations/Harbour.md': loc('Overview'),
  'Locations/Inn.md': loc('Harbour'),
  'Locations/Hidden_Fort.md': loc('Overview', 'publish: false\n'),
  'Locations/Fort_Gate.md': loc('Hidden_Fort'),
  'Walled/Old_Keep.md': loc('Overview'),
  'Locations/Keep_Yard.md': loc('Old_Keep'),
  'Locations/Dock.md': loc('Locations/Harbour'),
};

function previews(gm = false) {
  const gmRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'prev-gm-'));
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'prev-'));
  const vault = path.join(root, 'vault');
  for (const [rel, text] of Object.entries(FILES)) {
    fs.mkdirSync(path.dirname(path.join(vault, rel)), { recursive: true });
    fs.writeFileSync(path.join(vault, rel), text);
  }
  writeNewConfig(vault, {
    version: 1,
    player_site: { folder_map: { Locations: 'locations', Walled: 'walled', ...(gm ? { _Campaign: 'campaign' } : {}) }, hide: { folders: ['_meta', '_Templates', 'Walled'] } },
    ...(gm ? { gm_site: { publish: true, folder: path.join(gmRoot, 'site') } } : {}),
  });
  const configPath = path.join(root, 'vault.config.json');
  fs.writeFileSync(configPath, JSON.stringify({ vaultPath: './vault' }));
  const saved = { log: console.log, warn: console.warn };
  console.log = () => {}; console.warn = () => {};
  try { build(gm ? { configPath, site: 'gm' } : { configPath }); } finally { Object.assign(console, saved); }
  return JSON.parse(fs.readFileSync(path.join(gm ? path.join(gmRoot, 'site') : path.join(root, 'docs'), 'previews.json'), 'utf8'));
}
const partOf = (card) => ((card.f || []).find(([l]) => l === 'Part of') || [])[1];

test('player cards never name an unpublished place; a published parent and a published parent still shows', () => {
  const cards = previews();
  assert.equal(partOf(cards['locations/fort-gate.html']), undefined);
  assert.equal(partOf(cards['locations/keep-yard.html']), undefined);
  assert.equal(partOf(cards['locations/inn.html']), 'Harbour');
  assert.equal(partOf(cards['locations/harbour.html']), undefined);
  // a path-form link to a published parent shows, as the page's crumb resolves it
  assert.ok(partOf(cards['locations/dock.html']), 'a path-form parent link lost its row');
  // the unpublished Overview's `campaign:` is never read; nothing shows (an Overview with no page has no row)
  assert.doesNotMatch(JSON.stringify(cards), /Hidden Fort|Old Keep|Salt Road/);
});

test('the GM site keeps the names', () => {
  const cards = previews(true);
  assert.equal(partOf(cards['locations/fort-gate.html']), 'Hidden Fort');
});
