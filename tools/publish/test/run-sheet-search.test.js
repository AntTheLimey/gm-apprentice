'use strict';
const { describe, it, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { buildIndex } = require('../lib/run-sheet/notes');
const { searchVault, pictureFiles, keeperPicture } = require('../lib/run-sheet/search');
const { keeperPictures } = require('../lib/run-sheet/keeper-pictures');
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
  'NPCs/Villain.md': '---\ntype: npc\nwithheld: true\nportrait: villain.png\n---\n\n# Villain\n\n![[plot.png]] ![[both.png]]\n',
  'NPCs/Hero.md': '---\ntype: npc\nportrait: hero.png\n---\n\n# Hero\n',
  'Locations/Docks.md': '---\ntype: location\n---\n\n# Docks\n\n![[both.png]]\n',
  'Sessions/Session_1.md': '---\ntype: session\n---\n\n# Session 1\n\n![[gm-paper.png]] ![[paper-and-scene.png]]\n',
  'Scenes/Docks_Scene.md': '---\ntype: scene\npublished: false\n---\n\n# Docks Scene\n\n![[scene-only.png]] ![[paper-and-scene.png]]\n',
  "NPCs/Roy's_Register.md": '---\ntype: document\n---\n\n# Roy\u2019s Register\n',
  'NPCs/Meg_Cavendish.md': '---\ntype: npc\nname: Meg \u2014 Cavendish\n---\n\nMeg.\n',
  '_Templates/Hound_Template.md': '---\ntype: npc\n---\n\n# Hound\n',
};
const PICS = ['villain.png', 'hero.png', 'plot.png', 'both.png', 'gm-paper.png', 'scene-only.png', 'paper-and-scene.png', 'hound.png', 'quay.png', 'shared.png', 'vault-plan.png', 'vault-keeper.png', 'vault-players.png', 'lantern-dusk.png'];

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
    // named as words, never its file name (the cold drive: "chitpur-road.jpg" in Find)
    assert.equal(hit.name, 'Lantern dusk');
    assert.equal(find('night hound').find((h) => h.kind === 'Pictures').name, 'Hound');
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

  it('a withheld NPC\'s portrait is keeper; a published NPC\'s is not', () => {
    assert.equal(find('villain.png').find((h) => h.path.endsWith('villain.png')).keeper, true);
    assert.equal(find('hero.png').find((h) => h.path.endsWith('hero.png')).keeper, false);
  });

  it('a withheld note is keeper, so is its picture, unless a published note embeds it too', () => {
    const hits = find('villain');
    assert.equal(byName(hits, 'Villain').keeper, true);
    assert.equal(find('plot').find((h) => h.path.endsWith('plot.png')).keeper, true);
    assert.equal(find('both').find((h) => h.path.endsWith('both.png')).keeper, false);
  });

  it('pictures only in a GM paper are keeper; an unpublished scene note is not keeper on its own', () => {
    assert.equal(find('gm paper').find((h) => h.path.endsWith('gm-paper.png')).keeper, true);
    assert.equal(find('scene only').find((h) => h.path.endsWith('scene-only.png')).keeper, false);
    assert.equal(find('paper and scene').find((h) => h.path.endsWith('paper-and-scene.png')).keeper, false);
  });

  it('apostrophes and dashes in names do not stop a match', () => {
    assert.ok(byName(find('roys register'), 'Roy\u2019s Register'));
    assert.ok(byName(find('meg cavendish'), 'Meg \u2014 Cavendish'));
    assert.ok(byName(find('meg \u2014 cavendish'), 'Meg \u2014 Cavendish'));
  });

  it('marks a plate the players\' view would refuse as the Keeper\'s', () => {
    const dir = vault();
    const idx = buildIndex(dir);
    const plain = searchVault(idx, pictureFiles(dir), 'hero').find((h) => h.path.endsWith('hero.png'));
    assert.equal(plain.keeper, false);
    const keeper = { has: (p) => p.endsWith('hero.png') };
    assert.equal(searchVault(idx, pictureFiles(dir), 'hero', { keeper }).find((h) => h.path.endsWith('hero.png')).keeper, true);
  });

  it('a picture fenced gm-only in a note is the Keeper\'s in Find', () => {
    const dir = vault();
    fs.writeFileSync(path.join(dir, 'Locations', 'Gate.md'), '---\ntype: location\n---\n\n# Gate\n\n![[quay.png]]\n\n<!--gm-only-->\n![[lantern-dusk.png]]\n<!--/gm-only-->\n');
    const hits = searchVault(buildIndex(dir), pictureFiles(dir), 'lantern');
    assert.equal(byName(hits, 'Lantern dusk').keeper, true);
    assert.equal(byName(searchVault(buildIndex(dir), pictureFiles(dir), 'quay'), 'Quay').keeper, false);
  });

  it('lists every same-named picture under its own path: a root plate.png is never the attachment (PRENTICE M4)', () => {
    const dir = vault();
    fs.writeFileSync(path.join(dir, 'plate.png'), makePng(8, 8));
    fs.writeFileSync(path.join(dir, '_attachments', 'plate.png'), makePng(8, 8));
    fs.mkdirSync(path.join(dir, 'World'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'World', 'plate.png'), makePng(8, 8));
    const hits = searchVault(buildIndex(dir), pictureFiles(dir), 'plate').filter((h) => h.kind === 'Pictures');
    // a root file is listed as ./plate.png: qualified, so its Show opens that file, never the attachment by name
    assert.deepStrictEqual(hits.map((h) => h.path).sort(), ['./plate.png', 'World/plate.png', '_attachments/plate.png']);
    assert.deepStrictEqual(hits.map((h) => h.portrait).sort(), ['World/plate.png', '_attachments/plate.png', 'plate.png']);
  });
  it('a Keeper map\'s partial-path embed marks the file it opens as the Keeper\'s', () => {
    const dir = vault();
    fs.mkdirSync(path.join(dir, 'World', 'Maps'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'World', 'Maps', 'cellar-plate.png'), makePng(8, 8));
    fs.mkdirSync(path.join(dir, 'Maps'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'Maps', 'Cellar (GM).md'), '---\ntype: document\ndoc_type: map\n---\n\n![[Maps/cellar-plate.png]]\n');
    const idx = buildIndex(dir);
    const keeper = keeperPictures({ notes: idx, shown: [], config: {} });
    const hit = searchVault(idx, pictureFiles(dir), 'cellar plate', { keeper }).find((h) => h.path === 'World/Maps/cellar-plate.png');
    assert.ok(hit, 'listed');
    assert.equal(hit.keeper, true);
  });
});
