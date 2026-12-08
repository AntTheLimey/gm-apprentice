'use strict';
// The leak gate and Keeper pictures (#996): a published page that shows a Keeper map's plate is a finding that stops
// deploy, named by the page, the picture and the Keeper note. The player plate, a Keeper plate in a gm-only block and an
// unpublished note's embed are not.
const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { leakSite } = require('../helpers/leak-site');
const { listFileText } = require('../helpers/publish-list');
const { runLeakGate, formatFindings } = require('../../lib/leak-gate');

const SVG = (mark) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><path d="M0 0 L10 ${mark} Z"/></svg>\n`;
const KEEPER_MAP = '---\ntype: document\ntitle: "Plan of the Compound (Keeper)"\ndoc_type: map\nportrait: "_attachments/locations/compound-plan.svg"\nplayer_version: "[[Map_Compound]]"\npublish: false\n---\n\nThe Keeper copy.\n\n![[compound-plan.svg]]\n';
const PLAYER_MAP = '---\ntype: document\ntitle: "Plan of the Compound"\ndoc_type: map\nportrait: "_attachments/locations/compound-plan-player.svg"\nplayer_version: ""\n---\n\n![[compound-plan-player.svg]]\n';
const PLACE = (embed, gm = '') => `---\ntype: location\n---\n\nA walled compound by the river.\n\n${embed}\n${gm}`;
const GM_ONLY = '\n## Keeper plan\n\n<!-- gm-only -->\n![[compound-plan.svg]]\n<!-- /gm-only -->\n';
const GM_NOTES = '\n## GM Notes\n\n### Keeper plan\n\n![[compound-plan.svg]]\n';
const SCENE = '---\ntype: scene\n---\n\n## Show the players\n\n![[compound-plan-player.svg]]\n\n## GM Notes\n\n![[compound-plan.svg]]\n';
const vault = (place, extra = {}) => ({
  '_attachments/locations/compound-plan.svg': SVG(1),
  '_attachments/locations/compound-plan-player.svg': SVG(2),
  'Documents/Maps/Map_Compound_Keeper.md': KEEPER_MAP,
  'Documents/Maps/Map_Compound.md': PLAYER_MAP,
  'Locations/Compound.md': place,
  'Scenes/Scene_Gate.md': SCENE,
  '_meta/publish-list.yaml': listFileText({
    publishing: ['Documents/Maps/Map_Compound.md', 'Locations/Compound.md'],
    excluded: ['Documents/Maps/Map_Compound_Keeper.md — the Keeper copy'],
  }),
  ...extra,
});
const gate = (s) => runLeakGate({ configPath: s.configPath, outputDir: s.outputDir });
const pick = (f) => ({ code: f.code, page: f.page, text: f.text, note: f.note });
const within = (fn, files, settings) => { const s = leakSite(files, settings); try { return fn(s); } finally { s.cleanup(); } };
const KEEPER_FINDING = { code: 'KEEPER_PICTURE', page: 'locations/compound.html', text: 'images/locations/compound-plan.svg', note: 'Documents/Maps/Map_Compound_Keeper.md' };

describe('leak gate: Keeper pictures (#996)', () => {
  it('a published page that embeds the Keeper plate is a finding naming the page, the picture and the Keeper note', () => within((s) => {
    assert.match(fs.readFileSync(path.join(s.outputDir, 'locations', 'compound.html'), 'utf8'), /images\/locations\/compound-plan\.svg/);
    const result = gate(s);
    assert.deepEqual(result.findings.map(pick), [KEEPER_FINDING]);
    const lines = formatFindings(result).join('\n');
    assert.match(lines, /locations\/compound\.html: "images\/locations\/compound-plan\.svg"/);
    assert.match(lines, /from Documents\/Maps\/Map_Compound_Keeper\.md \(a Keeper picture: the picture of the Keeper half of a map pair/);
  }, vault(PLACE('![[compound-plan.svg]]'))));

  it('the player plate on the same page is no finding', () => within((s) => {
    assert.match(fs.readFileSync(path.join(s.outputDir, 'locations', 'compound.html'), 'utf8'), /compound-plan-player\.svg/);
    assert.deepEqual(gate(s).findings, []);
  }, vault(PLACE('![[compound-plan-player.svg]]'))));

  for (const [what, gm] of [['a gm-only block', GM_ONLY], ['its GM Notes section', GM_NOTES]]) {
    it(`the Keeper plate in ${what} of a published page is no finding (the build strips it)`, () => within((s) => {
      assert.doesNotMatch(fs.readFileSync(path.join(s.outputDir, 'locations', 'compound.html'), 'utf8'), /compound-plan\.svg/);
      assert.deepEqual(gate(s).findings, []);
    }, vault(PLACE('![[compound-plan-player.svg]]', gm))));
  }

  it("an unpublished note's embed of the Keeper plate is no finding", () => within((s) => {
    assert.ok(!fs.existsSync(path.join(s.outputDir, 'scenes')));
    assert.deepEqual(gate(s).findings, []);
  }, vault(PLACE('![[compound-plan-player.svg]]'))));

  it('a copy of the Keeper plate that no page links is a finding of the file itself', () => within((s) => {
    const dest = path.join(s.outputDir, 'images', 'locations', 'compound-plan.svg');
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.writeFileSync(dest, SVG(1));
    assert.deepEqual(gate(s).findings.map(pick), [{ ...KEEPER_FINDING, page: 'images/locations/compound-plan.svg' }]);
  }, vault(PLACE('![[compound-plan-player.svg]]'))));

  it('a srcset or a CSS url() of the Keeper plate is a finding too', () => within((s) => {
    const page = path.join(s.outputDir, 'locations', 'compound.html');
    const html = fs.readFileSync(page, 'utf8');
    const at = html.lastIndexOf('</main>');
    fs.writeFileSync(page, `${html.slice(0, at)}<img srcset="../images/locations/compound-plan.svg 2x"><div style="background: url('/images/locations/compound-plan.svg')"></div>${html.slice(at)}`);
    assert.deepEqual(gate(s).findings.map(pick), [KEEPER_FINDING]);
  }, vault(PLACE('![[compound-plan-player.svg]]'))));

  it('a re-encoded copy of a Keeper picture (plan.png shipped as plan.webp) is looked for at its new address', () => within((s) => {
    const page = path.join(s.outputDir, 'locations', 'compound.html');
    const html = fs.readFileSync(page, 'utf8');
    const at = html.lastIndexOf('</main>');
    fs.writeFileSync(page, `${html.slice(0, at)}<img src="../images/locations/compound-plan.webp">${html.slice(at)}`);
    assert.deepEqual(gate(s).findings.map(pick), [{ ...KEEPER_FINDING, text: 'images/locations/compound-plan.webp' }]);
  }, Object.fromEntries(Object.entries({
    ...vault(PLACE('![[compound-plan-player.svg]]')),
    '_attachments/locations/compound-plan.png': Buffer.from('not really a png'),
    'Documents/Maps/Map_Compound_Keeper.md': KEEPER_MAP.replace(/compound-plan\.svg/g, 'compound-plan.png'),
  }).filter(([rel]) => rel !== '_attachments/locations/compound-plan.svg')), { player: { images: { optimize: true, format: 'webp' } } }));
});
