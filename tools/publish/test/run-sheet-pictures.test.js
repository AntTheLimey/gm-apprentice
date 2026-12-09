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

  // Codex's review: each of these offered a Keeper picture before the fix
  it('a bold word inside a line never lifts a Keeper label; the label holds until a blank line', () => {
    const extra = '**Keeper map** (pins):\nRoutes to **hidden tunnels**\n![[routes.png]]\n\n**Show the players:**\n![[camp.png]]';
    assert.deepEqual(showablePictures([{ extra, spots: [] }], [], index), ['_attachments/scenes/camp.png']);
  });

  it('a picture inside a gm-only fence of the Plan, or under its GM Notes, is never offered, even when a beat also embeds it', () => {
    const { splitGm } = require('../lib/run-sheet/beats');
    const planBody = '## GM Notes\n![[notes-map.png]]\n\n## Planned Scenes\n### Camp\n<!-- gm-only -->\n![[annotated.png]]\n<!-- /gm-only -->\n';
    const beat = { extra: '![[annotated.png]] ![[notes-map.png]] ![[fine.png]]', spots: [] };
    assert.deepEqual(showablePictures([beat], [], index, { planBody, splitGm }), ['_attachments/scenes/fine.png']);
  });

  it('a Handouts row that says Keeper anywhere keeps its picture back, from the beats too', () => {
    const handouts = [{ name: '**Keeper map** [[routes.png]]', scene: '', status: '', text: '' }, { name: 'plan.png', scene: 'Scene 2', status: 'built', text: 'Keeper only: shooter pins' }];
    const beat = { extra: '**Show the players:**\n![[routes.png]]\n![[plan.png]]', spots: [] };
    assert.deepEqual(showablePictures([beat], handouts, index), []);
  });

  // CodeRabbit: a scene note's GM Notes section with no gm-only fence stays in the beat's text
  it('a picture under an unfenced GM Notes heading in a beat is the Keeper\'s, everywhere; one in a point is offered', () => {
    const beat = { extra: '## The camp\n![[camp.png]]\n\n## GM Notes\n![[routes.png]]\n\n## After\n![[later.png]]', points: [{ text: 'Show them ![[point.png]]' }], spots: [] };
    const other = { extra: '![[routes.png]]', spots: [] };
    assert.deepEqual(showablePictures([beat, other], [], index), ['_attachments/scenes/camp.png', '_attachments/scenes/later.png', '_attachments/scenes/point.png']);
  });

  it('a picture in a hub place own point is offered like one in a beat point', () => {
    const beat = { extra: '', points: [], spots: [{ md: '', points: [{ text: 'Show them ![[point.png]]' }] }] };
    assert.deepEqual(showablePictures([beat], [], index), ['_attachments/scenes/point.png']);
  });
});

describe('a note\'s own name', () => {
  const { ownName } = require('../lib/run-sheet/notes');
  it('its name:, else its first heading outside a code fence or a gm-only fence', () => {
    assert.equal(ownName({ name: 'Given' }, '# Heading'), 'Given');
    assert.equal(ownName({}, '```md\n# Example\n```\n# **Marcus Hale**'), 'Marcus Hale');
    assert.equal(ownName({}, '~~~~\n# One\n~~~\n# Two\n~~~~\n# Three'), 'Three');
    assert.equal(ownName({}, '<!-- gm-only -->\n# Secret Name'), '');
    assert.equal(ownName({}, 'no heading'), '');
  });
  it('#969: never a heading the player site hides: a spoiler block or a comment', () => {
    assert.equal(ownName({}, '<!-- spoiler -->\n# Count Varga\n<!-- /spoiler -->'), '');
    assert.equal(ownName({}, '<!-- spoiler -->\r\n# Count Varga\r\n<!-- /spoiler -->\r\n# The Ferryman'), 'The Ferryman');
    assert.equal(ownName({}, '%%\n# Count Varga\n%%\n# The Ferryman'), 'The Ferryman');
    assert.equal(ownName({}, '<!--\n# Count Varga\n-->'), '');
    assert.equal(ownName({}, '# %% draft %%\n# The Ferryman'), 'The Ferryman');
    assert.equal(ownName({}, '~~~md\n~~~html\n# Example\n~~~\n# Real'), 'Real');
  });
  it('#981: never a heading the player site leaves out: a stub page\'s cut, a hidden section, a secret label', () => {
    const stub = { publish: 'stub', publish_include_sections: ['Public'] };
    assert.equal(ownName(stub, '# Count Varga\n\n## Public\nA ferryman.'), '');
    assert.equal(ownName({ ...stub, publish_include_sections: ['Old Tom'] }, '# Old Tom\nA ferryman.'), 'Old Tom');
    const config = { exclude_sections: ['Count Varga'], exclude_callouts: false };
    assert.equal(ownName({}, '# Count Varga\nHe is the ferryman.\n# The Ferryman', { config }), 'The Ferryman');
    assert.equal(ownName({}, '# GM Notes\nsecret'), '');
    const rewrite = (t) => t.replace('|Count Varga]]', ']]');
    assert.equal(ownName({}, '# [[Ferryman|Count Varga]]', { rewrite }), 'Ferryman');
  });
});
