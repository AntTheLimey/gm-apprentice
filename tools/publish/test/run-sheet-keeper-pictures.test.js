'use strict';
const { describe, it, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { buildIndex } = require('../lib/run-sheet/notes');
const { keeperPictures } = require('../lib/run-sheet/keeper-pictures');
const { makePng } = require('./helpers/make-png');

const made = [];
after(() => { for (const d of made) fs.rmSync(d, { recursive: true, force: true }); });
const NOTES = {
  'Maps/Vault_Map.md': '---\ntype: document\ndoc_type: map\nplayer_version: "[[Vault_Map_Players]]"\nportrait: keeper-plate.png\n---\n\n![[both.png]]\n',
  'Maps/Vault_Map_Players.md': '---\ntype: document\ndoc_type: map\nportrait: players-plate.png\n---\n\n![[both.png]]\n\n<!--gm-only-->\n![[fenced.png]]\n<!--/gm-only-->\n',
  'Maps/Cave (GM).md': '---\ntype: document\ndoc_type: map\n---\n\n![[cave-gm.png]]\n',
  'Maps/Cave.md': '---\ntype: document\ndoc_type: map\n---\n\n![[cave.png]]\n',
  'Maps/Unpublished.md': '---\ntype: document\ndoc_type: map\n---\n\n![[unpub.png]]\n',
  'NPCs/Hero.md': '---\ntype: npc\nportrait: hero.png\n---\n\n# Hero\n',
};
const PICS = ['keeper-plate', 'players-plate', 'both', 'fenced', 'cave-gm', 'cave', 'unpub', 'hero'];
function vault() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rs-keeper-'));
  made.push(dir);
  for (const [rel, text] of Object.entries(NOTES)) {
    fs.mkdirSync(path.join(dir, path.dirname(rel)), { recursive: true });
    fs.writeFileSync(path.join(dir, rel), text);
  }
  fs.mkdirSync(path.join(dir, '_attachments'), { recursive: true });
  for (const p of PICS) fs.writeFileSync(path.join(dir, '_attachments', `${p}.png`), makePng(8, 8));
  return dir;
}
const pic = (n) => `_attachments/${n}.png`;

describe('keeperPictures', () => {
  const k = keeperPictures({ notes: buildIndex(vault()), shown: ['Maps/Vault_Map_Players.md', 'Maps/Cave.md'] });
  it('holds the plate of a GM half and of a map the site does not publish', () => {
    for (const n of ['keeper-plate', 'cave-gm', 'unpub', 'fenced']) assert.ok(k.has(pic(n)), n);
    assert.deepEqual(k.why(pic('unpub')), ['Maps/Unpublished.md']);
  });
  it('lets a players\' map show its portrait and its public embeds, even when a GM half embeds them too', () => {
    for (const n of ['players-plate', 'both', 'cave', 'hero']) assert.ok(!k.has(pic(n)), n);
  });
  it('lists them and answers false for a stranger', () => {
    assert.ok(k.pictures instanceof Set && k.pictures.has(pic('cave-gm')));
    assert.equal(k.has('nope.png'), false);
    assert.deepEqual(k.why('nope.png'), []);
  });
  it('with no notes or no shown list it holds what it can', () => {
    assert.equal(keeperPictures({}).has(pic('both')), false);
    const none = keeperPictures({ notes: buildIndex(vault()) });
    assert.ok(none.has(pic('cave')) && none.has(pic('players-plate')));
  });
});
