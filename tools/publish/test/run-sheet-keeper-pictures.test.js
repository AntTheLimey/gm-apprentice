'use strict';
const { describe, it, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { buildIndex } = require('../lib/run-sheet/notes');
const { keeperPictures, pictureRefs, wrapPublishes } = require('../lib/run-sheet/keeper-pictures');
const shared = require('../lib/keeper-pictures');
const { makePng } = require('./helpers/make-png');
const { forPlayers } = require('../lib/run-sheet/players');
const { searchVault } = require('../lib/run-sheet/search');

const made = [];
after(() => { for (const d of made) fs.rmSync(d, { recursive: true, force: true }); });
const NOTES = {
  'Maps/Vault_Map.md': '---\ntype: document\ndoc_type: map\nplayer_version: "[[Vault_Map_Players]]"\nportrait: keeper-plate.png\n---\n\n![[both.png]]\n',
  'Maps/Vault_Map_Players.md': '---\ntype: document\ndoc_type: map\nportrait: players-plate.png\n---\n\n![[both.png]]\n\n<!--gm-only-->\n![[fenced.png]]\n<!--/gm-only-->\n',
  'Maps/Cave (GM).md': '---\ntype: document\ndoc_type: map\nplayer_version: "[[Cave]]"\nkeeper_overlay: false\n---\n\n![[cave-gm.png]]\n',
  'Maps/Cave.md': '---\ntype: document\ndoc_type: map\n---\n\n![[cave.png]]\n',
  'Maps/Unpublished.md': '---\ntype: document\ndoc_type: map\n---\n\n![[unpub.png]]\n',
  'NPCs/Hero.md': '---\ntype: npc\nportrait: hero.png\n---\n\n# Hero\n',
};
Object.assign(NOTES, {
  'Maps/Stub.md': '---\ntype: document\ndoc_type: map\npublish: stub\npublish_include_sections: [Overview]\n---\n\n## Overview\n\n![[stub-open.png]]\n\n## Rest\n\n![[stub-cut.png]]\n',
  'Maps/Sections.md': '---\ntype: document\ndoc_type: map\nportrait: face-hidden.png\npublish_exclude_fields: [portrait]\n---\n\n## Notes\n\n![[sec-open.png]]\n\n## Secrets\n\n![[sec-hidden.png]]\n\n> [!gm]\n> ![[callout.png]]\n',
  'Maps/Copy (GM).md': '---\ntype: document\ndoc_type: map\nplayer_version: "[[Copy]]"\nkeeper_overlay: false\nportrait: copied.png\n---\n\nKeeper.\n',
  'Maps/Copy.md': '---\ntype: document\ndoc_type: map\nportrait: copied.png\n---\n\nPlayers.\n',
});
Object.assign(NOTES, {
  'Notes/Ref.md': '---\ntype: reference\n---\n\n![[ref-only.png]] ![[ref-and-npc.png]]\n',
  'NPCs/Villain.md': '---\ntype: npc\nwithheld: true\n---\n\n![[withheld-body.png]]\n',
  'Locations/Docks.md': '---\ntype: location\n---\n\n![[ref-and-npc.png]]\n',
  'Scenes/Docks_Scene.md': '---\ntype: scene\npublished: false\n---\n\n![[scene-only.png]]\n',
  'Locations/Hidden_Gate.md': '---\ntype: location\nwithheld: true\nportrait: hidden-face.png\n---\n\nA gate.\n',
  'NPCs/Hidden_Npc.md': '---\ntype: npc\nwithheld: true\nportrait: npc-face.png\nunmasked_portrait: npc-true.png\n---\n\nHim.\n',
  'Notes/Ref2.md': '---\ntype: reference\n---\n\n![alt text](../_attachments/md-img.png "title") <img src="_attachments/html%2Dimg.png" width="40"> ![web](https://example.com/web.png)\n',
  'Maps/Md_Map (GM).md': '---\ntype: document\ndoc_type: map\n---\n\n![k](_attachments/map-md.png)\n',
  'Maps/Disguised (GM).md': '---\ntype: document\ndoc_type: map\n---\n\n![[innocent.png]]\n',
  'Maps/Traps.md': '---\ntype: document\ndoc_type: map\nkeeper_overlay: true\n---\n\n![[cave-traps.png]]\n',
  'Plans/Plan.md': '---\ntype: plan\n---\n\n![[plan-only.png]]\n',
  'NPCs/Masked.md': '---\ntype: npc\nunmasked_name: The Count\nportrait: mask-face.png\nunmasked_portrait: mask-true.png\n---\n\nA guest.\n',
  'Sessions/S3_Wrap_Up.md': '---\ntype: session_wrap\n---\n\n## Narrative Recap\n\nSomething white woke.\n\n![[wrap-recap.png]]\n\n<!--gm-only-->\n![[wrap-fenced.png]]\n<!--/gm-only-->\n\n## Secrets\n\n![[wrap-secret.png]]\n',
  'Sessions/S2_Wrap_Up.md': '---\ntype: session_wrap\npublish: false\n---\n\n## Narrative Recap\n\n![[wrap-unpub.png]]\n',
});
const CONFIG = { exclude_sections: ['Secrets'], exclude_callouts: ['gm'] };
const SHOWN = ['Maps/Vault_Map_Players.md', 'Maps/Cave.md', 'Maps/Stub.md', 'Maps/Sections.md', 'Maps/Copy.md'];
const PICS = ['cave-traps', 'wrap-recap', 'wrap-fenced', 'wrap-secret', 'wrap-unpub', 'innocent', 'npc-face', 'npc-true', 'md-img', 'html-img', 'map-md', 'hidden-face', 'ref-only', 'ref-and-npc', 'withheld-body', 'scene-only', 'plan-only', 'stub-open', 'stub-cut', 'sec-open', 'sec-hidden', 'callout', 'face-hidden', 'copied', 'keeper-plate', 'players-plate', 'both', 'fenced', 'cave-gm', 'cave', 'unpub', 'hero', 'mask-face', 'mask-true'];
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

describe('keeperPictures: one map rule with the leak check (#996)', () => {
  const idx = buildIndex(vault());
  const stage = keeperPictures({ notes: idx, shown: SHOWN, config: CONFIG });
  const gate = shared.keeperPictures({
    notes: idx.notes().map((rel) => { const { fm, body } = idx.read(rel); return { rel, frontmatter: fm, markdown: body }; }),
    shown: (rel) => SHOWN.includes(rel),
    rules: { excludeSections: CONFIG.exclude_sections, excludeCallouts: CONFIG.exclude_callouts },
  });
  it('the Stage holds every plate the leak check holds, for the same notes', () => {
    assert.ok(gate.pictures.length >= 5, gate.pictures.join());
    for (const name of gate.pictures) assert.ok(stage.has(pic(name.replace(/\.png$/, ''))), `${name} is a Keeper plate to the leak check, not to the Stage`);
  });
  it('the Stage and the leak check name the same Keeper map behind a plate', () => {
    for (const name of gate.pictures) assert.ok(stage.why(pic(name.replace(/\.png$/, ''))).includes(gate.why(name).note), name);
  });
  it('the Stage also holds what only it reads: the GM Notes of a shown map and a picture only Keeper notes embed', () => {
    for (const n of ['fenced', 'ref-only', 'withheld-body', 'plan-only']) assert.ok(stage.has(pic(n)), n);
    for (const n of ['fenced', 'ref-only', 'withheld-body']) assert.ok(!gate.has(`${n}.png`), `${n} is the Stage's alone`);
  });
});

describe('keeperPictures', () => {
  const k = keeperPictures({ notes: buildIndex(vault()), shown: SHOWN, config: CONFIG, publishes: wrapPublishes({ config: CONFIG, manifest: null }) });
  it('holds the plate of a GM half and of a map the site does not publish', () => {
    for (const n of ['keeper-plate', 'cave-gm', 'unpub', 'fenced']) assert.ok(k.has(pic(n)), n);
    assert.deepEqual(k.why(pic('unpub')), ['Maps/Unpublished.md']);
  });
  it('lets a players\' map show its portrait and its public embeds, even when a GM half embeds them too', () => {
    for (const n of ['players-plate', 'both', 'cave', 'hero']) assert.ok(!k.has(pic(n)), n);
  });
  it('reads a shown map as the site does: stub cut, excluded sections, callouts, a dropped portrait', () => {
    for (const n of ['stub-open', 'sec-open']) assert.ok(!k.has(pic(n)), n);
    for (const n of ['stub-cut', 'sec-hidden', 'callout', 'face-hidden']) assert.ok(k.has(pic(n)), n);
  });
  it('a lone overlay half (no player_version, no "(GM)" name) is never pickable: its picture is held even where the site would publish it', () => {
    const k2 = keeperPictures({ notes: buildIndex(vault()), shown: [...SHOWN, 'Maps/Traps.md'], config: CONFIG });
    assert.ok(k.has(pic('cave-traps')) && k2.has(pic('cave-traps')));
    let view = null;
    forPlayers({ notes: {}, beats: [] }, {}, { keeper: k2, picture: (p) => p, picId: (p) => p, expose: (v) => { view = v; } });
    assert.equal(view.backdrop(pic('cave-traps')), null);
  });
  it('a twin\'s portrait naming the Keeper half\'s file does not free it', () => {
    assert.ok(k.has(pic('copied')));
  });
  it('holds a picture only Keeper notes embed; one also in a published note, or only in an unpublished scene, is free', () => {
    for (const n of ['ref-only', 'withheld-body', 'plan-only']) assert.ok(k.has(pic(n)), n);
    for (const n of ['ref-and-npc', 'scene-only', 'hidden-face']) assert.ok(!k.has(pic(n)), n);
  });
  it('a picture a published Wrap-Up\'s recap shows is the site\'s, never held; its hidden parts and an unpublished one\'s are (#1043)', () => {
    assert.ok(!k.has(pic('wrap-recap')), 'the recap the Story page shows');
    for (const n of ['wrap-fenced', 'wrap-secret', 'wrap-unpub']) assert.ok(k.has(pic(n)), n);
  });
  it('a picture the Stage offers is never held, though the Plan embeds it; one the Plan does not offer is', () => {
    const idx = buildIndex(vault());
    const both = keeperPictures({ notes: idx, shown: SHOWN, config: CONFIG, offered: [pic('plan-only')] });
    assert.ok(!both.has(pic('plan-only')));
    assert.ok(keeperPictures({ notes: idx, shown: SHOWN, config: CONFIG, offered: [] }).has(pic('plan-only')));
  });
  it('holds a withheld NPC\'s portraits; only a withheld place\'s own portrait is let through', () => {
    assert.ok(k.has(pic('npc-face')) && k.has(pic('npc-true')));
    assert.ok(!k.has(pic('hidden-face')));
  });
  it('reads markdown images and img tags as embeds, in notes and maps alike', () => {
    for (const n of ['md-img', 'html-img', 'map-md']) assert.ok(k.has(pic(n)), n);
  });
  it('an img tag is read by its own src, never a data-src before it, quoted or not', () => {
    assert.deepEqual(pictureRefs('<img data-src="thumb.png" src="north-map.png">'), ['north-map.png']);
    assert.deepEqual(pictureRefs("<img alt='x' src='a.png'> <img src=b.png width=4>"), ['a.png', 'b.png']);
    // CodeRabbit round 2 (T2): a `src=` written inside another attribute's value is no attribute
    assert.deepEqual(pictureRefs('<img alt="src=sample.png" src="map.png">'), ['map.png']);
    assert.deepEqual(pictureRefs("<img title='a > b src=sample.png' src=map.png>"), ['map.png']);
    // a stray quote throws the attribute reading off: the plainer reading still finds the src, so the hold fails closed
    assert.ok(pictureRefs(`<img alt=don't src="k.png">`).includes('k.png'));
    assert.ok(pictureRefs('<img title=5" src="k.png">').includes('k.png'));
  });
  it('a disguise\'s true face is the Unmask\'s alone: never put up as a picture, and Find marks it', () => {
    assert.ok(k.truth(pic('mask-true')) && !k.truth(pic('mask-face')) && !k.has(pic('mask-face')));
    let view = null;
    forPlayers({ notes: {}, beats: [] }, {}, { keeper: k, picture: (p) => p, picId: (p) => p, expose: (v) => { view = v; } });
    assert.equal(view.backdrop(pic('mask-true')), null);
    assert.ok(view.backdrop(pic('mask-face')));
    const hits = searchVault(buildIndex(vault()), null, 'masked', { keeper: k });
    assert.equal(hits.find((h) => h.portrait === pic('mask-true')).keeper, true);
    assert.equal(hits.find((h) => h.portrait === pic('mask-face')).keeper, false);
  });
  it('an offered picture is freed from the GM-paper hold only, never from a Keeper map\'s', () => {
    const idx = buildIndex(vault());
    const k2 = keeperPictures({ notes: idx, shown: SHOWN, config: CONFIG, offered: [pic('innocent'), pic('ref-only'), pic('plan-only')] });
    assert.ok(k2.has(pic('innocent')), 'a Keeper map half');
    assert.ok(k2.has(pic('ref-only')), 'a reference');
    assert.ok(!k2.has(pic('plan-only')), 'the Plan only');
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

// One identity per picture (Codex C2, PRENTICE M1): an embed is held as every file it could open, named by its real path.
describe('keeperPictures: one identity per picture', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rs-keeper-id-'));
  made.push(dir);
  const put = (rel, text) => { fs.mkdirSync(path.join(dir, path.dirname(rel)), { recursive: true }); fs.writeFileSync(path.join(dir, rel), text); };
  put('Maps/Cellar (GM).md', '---\ntype: document\ndoc_type: map\n---\n\n![[./Pictures/plate.png]]\n');
  put('Maps/Local (GM).md', '---\ntype: document\ndoc_type: map\n---\n\n![k](./local.png)\n');
  put('Maps/Players.md', '---\ntype: document\ndoc_type: map\n---\n\n![[./both.png]]\n');
  for (const p of ['Pictures/plate.png', 'Maps/local.png', 'Maps/both.png', 'both.png', '_attachments/keeper.png']) put(p, makePng(8, 8));
  put('Maps/Keeper (GM).md', '---\ntype: document\ndoc_type: map\nportrait: keeper.png\n---\n\nK.\n');
  const idx = buildIndex(dir);
  const k = keeperPictures({ notes: idx, shown: ['Maps/Players.md'], config: {} });
  it('a wiki embed with ./ and a folder outside the pictures folder is held as that file', () => {
    assert.ok(k.has('Pictures/plate.png'));
    assert.deepEqual([...new Set(k.why('Pictures/plate.png'))], ['Maps/Cellar (GM).md']);
  });
  it('a markdown embed from the note\'s own folder is held as that file', () => {
    assert.ok(k.has('Maps/local.png'));
  });
  it('a players\' map embed that could mean two files frees neither', () => {
    assert.ok(k.has('Maps/both.png') && k.has('both.png'), JSON.stringify([...k.pictures]));
  });
  it('the index names a picture by its real path: ./ and a/../ folded, the disk\'s own letter case', () => {
    assert.strictEqual(idx.picture('./Pictures/plate.png'), 'Pictures/plate.png');
    assert.strictEqual(idx.picture('Maps/../Pictures/plate.png'), 'Pictures/plate.png');
    assert.strictEqual(idx.picture('../plate.png'), null);
    const blind = fs.existsSync(path.join(dir, '_attachments', 'KEEPER.PNG'));
    if (blind) {
      assert.strictEqual(idx.picture('_attachments/KEEPER.png'), '_attachments/keeper.png');
      assert.ok(k.has(idx.picture('_Attachments/Keeper.png')));
    }
  });
});

// A same-named copy (Codex C2, PRENTICE I1): a Keeper map's bare embed is held as every file a reader could open for
// that name, the one beside the note or at the root and the one in the pictures folder alike. A name with a folder
// never falls back to its bare name (Codex minor), and a root picture's identity stays that file (PRENTICE M4).
describe('keeperPictures: a bare embed holds every same-named copy', () => {
  const vaultWith = (files) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rs-keeper-twin-'));
    made.push(dir);
    for (const [rel, text] of Object.entries(files)) {
      fs.mkdirSync(path.join(dir, path.dirname(rel)), { recursive: true });
      fs.writeFileSync(path.join(dir, rel), text === null ? makePng(8, 8) : text);
    }
    return buildIndex(dir);
  };
  const MAP = '---\ntype: document\ndoc_type: map\n---\n\n![[plate.png]]\n';
  it('Maps/plate.png beside the map and _attachments/plate.png: both held', () => {
    const idx = vaultWith({ 'Maps/Cellar (GM).md': MAP, 'Maps/plate.png': null, '_attachments/plate.png': null });
    const k = keeperPictures({ notes: idx, shown: [], config: {} });
    assert.strictEqual(idx.picture('plate.png'), '_attachments/plate.png', 'the name the Stage puts up');
    assert.ok(k.has('Maps/plate.png') && k.has('_attachments/plate.png'), JSON.stringify([...k.pictures]));
  });
  it('a root plate.png and _attachments/plate.png: both held', () => {
    const idx = vaultWith({ 'Maps/Cellar (GM).md': MAP, 'plate.png': null, '_attachments/plate.png': null });
    const k = keeperPictures({ notes: idx, shown: [], config: {} });
    assert.ok(k.has('plate.png') && k.has('_attachments/plate.png'), JSON.stringify([...k.pictures]));
  });
  it('a stale link with a folder holds no unrelated picture of its bare name', () => {
    const idx = vaultWith({ 'Maps/Cellar (GM).md': '---\ntype: document\ndoc_type: map\n---\n\n![[Old Maps/plate.png]] ![k](Old Maps/other.png)\n',
      '_attachments/plate.png': null, '_attachments/other.png': null, 'plate.png': null });
    const k = keeperPictures({ notes: idx, shown: [], config: {} });
    assert.deepStrictEqual([...k.pictures], []);
  });
  it('a Markdown image path is read from its note\'s folder', () => {
    const idx = vaultWith({ 'World/Maps/Cellar (GM).md': '---\ntype: document\ndoc_type: map\n---\n\n![k](sub/plate.png) ![k](../keep.png)\n',
      'World/Maps/sub/plate.png': null, 'World/keep.png': null, '_attachments/plate.png': null });
    const k = keeperPictures({ notes: idx, shown: [], config: {} });
    assert.deepStrictEqual([...k.pictures].sort(), ['World/Maps/sub/plate.png', 'World/keep.png']);
  });
  it('a bare name resolves as the site does (the attachment first); a root picture is still itself by its own path', () => {
    const idx = vaultWith({ 'plate.png': null, '_attachments/plate.png': null, 'only.png': null });
    assert.strictEqual(idx.picture('plate.png'), '_attachments/plate.png', 'the site\'s copy');
    assert.strictEqual(idx.picture('only.png'), 'only.png', 'no attachment: the root file');
    assert.strictEqual(idx.pictureAt('plate.png'), 'plate.png');
    assert.strictEqual(idx.pictureAt('_attachments/plate.png'), '_attachments/plate.png');
    assert.strictEqual(idx.pictureAt('nope.png'), null);
  });
  it('a partial path with no exact file holds every file whose path ends with it, as Obsidian opens it', () => {
    const idx = vaultWith({ 'Maps/Cellar (GM).md': '---\ntype: document\ndoc_type: map\n---\n\n![[Maps/plate.png]] ![[maps/Deep.png]]\n',
      'World/Maps/plate.png': null, 'Other/Maps/plate.png': null, 'World/NotMaps/plate.png': null, 'X/Maps/deep.png': null, '_attachments/plate.png': null });
    const k = keeperPictures({ notes: idx, shown: [], config: {} });
    assert.deepStrictEqual([...k.pictures].sort(), ['Other/Maps/plate.png', 'World/Maps/plate.png', 'X/Maps/deep.png']);
  });
  it('an exact file wins over a partial-path match', () => {
    const idx = vaultWith({ 'Maps/Cellar (GM).md': '---\ntype: document\ndoc_type: map\n---\n\n![[Maps/plate.png]]\n',
      'Maps/plate.png': null, 'World/Maps/plate.png': null });
    const k = keeperPictures({ notes: idx, shown: [], config: {} });
    assert.deepStrictEqual([...k.pictures], ['Maps/plate.png']);
  });
});

// CodeRabbit on PR #1046: the Wrap-Up exemption frees only what the site really shows (#1043).
describe('keeperPictures: the Wrap-Up exemption is the site\'s own reading', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rs-keeper-wrap-'));
  made.push(dir);
  const put = (rel, text) => { fs.mkdirSync(path.join(dir, path.dirname(rel)), { recursive: true }); fs.writeFileSync(path.join(dir, rel), text); };
  put('Sessions/S1_Wrap_Up.md', '---\ntype: session_wrap\n---\n\n## Narrative Recap\n\n![[ok.png]]\n\n![[both.png]]\n\n## Secrets\n\n![[sec.png]]\n');
  put('Sessions/S2_Wrap_Up.md', '---\ntype: session_wrap\nwithheld: true\n---\n\n## Narrative Recap\n\n![[wh.png]]\n');
  put('Sessions/S3_Wrap_Up.md', '---\ntype: session-wrap-up\n---\n\n## Narrative Recap\n\n![[alias1.png]]\n');
  put('Sessions/S4_Wrap_Up.md', '---\ntype: session-wrapup\n---\n\n## Narrative Recap\n\n![[alias2.png]]\n');
  put('Plans/Hidden_Plan.md', '---\ntype: plan\nwithheld: true\n---\n\n![[ok.png]]\n');
  put('Plans/Plan.md', '---\ntype: plan\n---\n\n![[./both.png]]\n');
  for (const p of ['ok', 'sec', 'wh', 'alias1', 'alias2']) put(`_attachments/${p}.png`, makePng(8, 8));
  put('both.png', makePng(8, 8));
  put('_attachments/both.png', makePng(8, 8));
  const idx = buildIndex(dir);
  const cfg = { exclude_sections: ['Secrets'], exclude_callouts: [] };
  const run = (extra) => keeperPictures({ notes: idx, shown: [], config: cfg, publishes: wrapPublishes({ config: cfg, manifest: null }), ...extra });
  const k = run({});
  it('a withheld Wrap-Up with no publish list entry frees nothing', () => {
    assert.ok(k.has('_attachments/wh.png'));
  });
  it('the Wrap-Up type aliases are Wrap-Ups', () => {
    assert.ok(!k.has('_attachments/alias1.png') && !k.has('_attachments/alias2.png'));
  });
  it('a hidden section stays held', () => {
    assert.ok(k.has('_attachments/sec.png'));
  });
  it('unreadable settings, or no publish decision, free nothing', () => {
    // pictures a readable, published Wrap-Up frees (both.png) or its hidden section holds (sec.png)
    assert.ok(!k.has('_attachments/both.png'), 'freed when the settings read');
    assert.ok(run({ config: null }).has('_attachments/both.png'), 'held with no settings');
    assert.ok(run({ config: null }).has('_attachments/sec.png'), 'a hidden section stays held with no settings');
    assert.ok(run({ publishes: undefined }).has('_attachments/both.png'), 'held with no publish decision');
  });
  it('frees only the picture the site resolves for a bare embed', () => {
    assert.ok(!k.has('_attachments/both.png'), 'the attachment the site shows');
    assert.ok(k.has('both.png'), 'the root file the Plan holds');
  });
  it('a picture a withheld Plan also holds keeps that hold', () => {
    assert.ok(k.has('_attachments/ok.png'));
  });
});
