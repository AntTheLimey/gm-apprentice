'use strict';
const { describe, it, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { buildIndex } = require('../lib/run-sheet/notes');
const { searchVault, pictureFiles, keeperPicture } = require('../lib/run-sheet/search');
const { makePng } = require('./helpers/make-png');

const made = [];
after(() => { for (const d of made) fs.rmSync(d, { recursive: true, force: true }); });

const NOTES = {
  'Items/Brass_Key.md': '---\ntype: item\nname: Brass Key\naliases: [Cellar Key]\n---\n\nA key.\n',
  'Creatures/Night_Hound.md': '---\ntype: creature\nname: Night Hound\n---\n\nGrowls. ![[hound.png]]\n',
  'Factions/Harmonische_Wächter.md': '---\ntype: faction\n---\n\n# Harmonische Wächter\n',
  'Locations/Quay.md': '---\ntype: location\n---\n\n# Quay\n\n![[quay.png]] ![[shared.png]]\n',
  'Scenes/Quay_Scene.md': '---\ntype: scene\npublished: false\n---\n\n# Quay Scene\n\n![[shared.png]]\n',
  'Notes/Quay_Secrets.md': '---\ntype: reference\n---\n\n# Quay Secrets\n\n![[shared.png]] ![[vault-plan.png]]\n',
  'Maps/Vault_Map.md': '---\ntype: document\ndoc_type: map\nplayer_version: "[[Vault_Map_Players]]"\n---\n\n# Vault Map\n\n![[vault-keeper.png]]\n',
  'Maps/Vault_Map_Players.md': '---\ntype: document\ndoc_type: map\n---\n\n# Vault Map Players\n\n![[vault-players.png]]\n',
  'Plans/Hound_Plan.md': '---\ntype: plan\n---\n\n# Hound Plan\n',
  '_Templates/Hound_Template.md': '---\ntype: npc\n---\n\n# Hound\n',
};
const PICS = ['hound.png', 'quay.png', 'shared.png', 'vault-plan.png', 'vault-keeper.png', 'vault-players.png', 'lantern-dusk.png'];

function vault() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rs-search-'));
  made.push(dir);
  for (const [rel, text] of Object.entries(NOTES)) {
    fs.mkdirSync(path.join(dir, path.dirname(rel)), { recursive: true });
    fs.writeFileSync(path.join(dir, rel), text);
  }
  fs.mkdirSync(path.join(dir, '_attachments'), { recursive: true });
  for (const p of PICS) fs.writeFileSync(path.join(dir, '_attachments', p), makePng(8, 8));
  return dir;
}
const find = (q, opts) => {
  const dir = vault();
  return searchVault(buildIndex(dir), pictureFiles(dir), q, opts);
};
const byName = (hits, name) => hits.find((h) => h.name === name);

describe('run sheet search', () => {
  it('finds an item, a creature and a faction by name', () => {
    assert.equal(byName(find('brass'), 'Brass Key').kind, 'Items');
    assert.equal(byName(find('night hound'), 'Night Hound').kind, 'Creatures');
    assert.equal(byName(find('harmonische'), 'Harmonische Wächter').kind, 'Organisations');
  });

  it('finds by alias', () => {
    assert.equal(byName(find('cellar key'), 'Brass Key').path, 'Items/Brass_Key.md');
  });

  it('lists pictures embedded in a matching note', () => {
    const pic = find('night hound').find((h) => h.kind === 'Pictures');
    assert.equal(pic.path, '_attachments/hound.png');
    assert.equal(pic.from, 'Creatures/Night_Hound.md');
    assert.equal(pic.keeper, false);
  });

  it('marks a Keeper reference note and its pictures keeper', () => {
    const hits = find('quay secrets');
    assert.equal(byName(hits, 'Quay Secrets').keeper, true);
    assert.equal(hits.find((h) => h.path.endsWith('vault-plan.png')).keeper, true);
  });

  it('a picture embedded in a Keeper note and a published location is not keeper', () => {
    const hits = find('shared');
    assert.equal(hits.find((h) => h.path.endsWith('shared.png')).keeper, false);
    // the unpublished scene note embeds it too, and is no Keeper note either
    assert.equal(keeperPicture([{ note: 'a', keeper: true }, { note: 'b', keeper: false }]), false);
    assert.equal(keeperPicture([]), false);
  });

  it('marks the Keeper half of a map pair keeper and the player half not', () => {
    const hits = find('vault map');
    const keeper = hits.find((h) => h.path === 'Maps/Vault_Map.md');
    const players = hits.find((h) => h.path === 'Maps/Vault_Map_Players.md');
    assert.equal(keeper.keeper, true);
    assert.equal(keeper.map, true);
    assert.equal(keeper.kind, 'Maps');
    assert.equal(players.keeper, false);
    assert.equal(players.map, true);
    assert.equal(hits.find((h) => h.path.endsWith('vault-keeper.png')).keeper, true);
    assert.equal(hits.find((h) => h.path.endsWith('vault-players.png')).keeper, false);
    assert.equal(hits.find((h) => h.path.endsWith('vault-players.png')).map, true);
  });

  it('finds a picture file by its name', () => {
    const hit = find('lantern dusk')[0];
    assert.equal(hit.kind, 'Pictures');
    assert.equal(hit.path, '_attachments/lantern-dusk.png');
    assert.equal(hit.from, '');
  });

  it('accents and dashes match', () => {
    assert.equal(byName(find('wachter'), 'Harmonische Wächter').kind, 'Organisations');
    assert.ok(find('lantern-dusk').length > 0);
  });

  it('skips plans and templates', () => {
    assert.deepEqual(find('hound').filter((h) => /Plan|Template/.test(h.path)), []);
  });

  it('an empty search finds nothing; the limit holds', () => {
    assert.deepEqual(find('  '), []);
    assert.equal(find('a', { limit: 2 }).length, 2);
  });
});
