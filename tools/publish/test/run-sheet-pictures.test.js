'use strict';
// The pictures the GM may Show the players (#951): embedded in a beat's own words or named by a Handouts row, never
// one the Keeper's alone by its file's name or the bold label it sits under.
const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { showablePictures } = require('../lib/run-sheet/pictures');

// an index that finds any picture under _attachments/scenes/
const index = { picture: (n) => (/missing/.test(n) ? null : `_attachments/scenes/${n.split('/').pop()}`) };

describe('pictures the GM may show', () => {
  it('a beat\'s embeds under "Show the players", not the Keeper map under its own label (Canticle Session 17)', () => {
    const extra = [
      '**Show the players:**',
      '![[scene-hunt-camp-aerial.jpg]]',
      '![[map-hunt-camp-player.jpg]]',
      '',
      '**Keeper map** (shooter, sightline, clue pins):',
      '![[map-hunt-camp-plan.jpg]]',
    ].join('\n');
    assert.deepEqual(showablePictures([{ extra, spots: [] }], [], index),
      ['_attachments/scenes/map-hunt-camp-player.jpg', '_attachments/scenes/scene-hunt-camp-aerial.jpg']);
  });

  it('a Keeper or GM picture by its file name is never offered; GM notes are never read; a missing one is left out', () => {
    const beat = { readAloud: '![[map-drive-keeper.jpg]] ![[plan-gm.png]] ![[drive-aerial.jpg]] ![[missing.jpg]]', gmNotes: '![[secret-camp.jpg]] ![[gm-notes-only.jpg]]', spots: [{ md: '![[spot.webp|200]]' }] };
    assert.deepEqual(showablePictures([beat], [], index), ['_attachments/scenes/drive-aerial.jpg', '_attachments/scenes/spot.webp']);
  });

  it('a Handouts row naming a picture, plainly or as a link; not a note, not a Keeper picture', () => {
    const handouts = [{ name: 'map-tiger-drive-player.jpg' }, { name: '[[camp-dusk.png]]' }, { name: '[[Roy_Register]]' }, { name: 'map-drive-keeper.jpg' }];
    assert.deepEqual(showablePictures([], handouts, index), ['_attachments/scenes/camp-dusk.png', '_attachments/scenes/map-tiger-drive-player.jpg']);
  });

  it('a non-picture embed is no picture', () => {
    assert.deepEqual(showablePictures([{ extra: '![[Some Note]] ![[doc.pdf]]', spots: [] }], [], index), []);
  });
});
