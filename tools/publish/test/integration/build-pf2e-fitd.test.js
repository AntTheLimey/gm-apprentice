// tools/publish/test/integration/build-pf2e-fitd.test.js
const { describe, it, before, after } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const { buildPc } = require('../helpers/pc-vault');
const { druidBody, cutterBody } = require('../helpers/pc-template');

// #272: a PF2e or FitD PC written to its template's body structure got no sheet.
// The vault is made from the real template (helpers/pc-vault.js), not kept as a fixture.

const accordionTitles = html => [...html.matchAll(/<button class="accordion-header"[^>]*>([^<]*)</g)].map(m => m[1]);

describe('build integration — PF2e PC', () => {
  let out;
  before(() => { out = buildPc('pf2e', druidBody()); });
  after(() => fs.rmSync(out.root, { recursive: true, force: true }));

  it('renders the structured sheet', () => {
    assert.ok(out.html.includes('pf2e-sheet'));
    assert.match(out.html, /<span>Level 2<\/span><span>Druid \(Leaf\)<\/span>/);
    assert.match(out.html, /<span class="stat-label">HP<\/span><span class="stat-value">20 \/ 26</);
    assert.match(out.html, /<span class="stat-label">Rank 1<\/span><span class="stat-value">2 \/ 3</);
  });
  it('does not repeat consumed sections as accordions', () => {
    const titles = accordionTitles(out.html);
    for (const t of ['Stat Sheet', 'Skills', 'Spellcasting', 'Proficiencies']) assert.ok(!titles.includes(t), t);
    assert.ok(titles.includes('Class Feats'));
  });
  it('withholds GM Notes', () => assert.ok(!out.html.includes('GM-SECRET')));
});

describe('build integration — FitD PC', () => {
  let out;
  before(() => { out = buildPc('fitd', cutterBody()); });
  after(() => fs.rmSync(out.root, { recursive: true, force: true }));

  it('renders the structured sheet', () => {
    assert.ok(out.html.includes('class="fitd-sheet"'));
    assert.ok(out.html.includes('<div class="pbhead"><h2>Cutter</h2>'));
    assert.strictEqual((out.html.match(/<div class="act">/g) || []).length, 12);
    assert.ok(out.html.includes('Stress <b>4/9</b>'));
    assert.ok(out.html.includes('css/fitd-sheet.css') && fs.existsSync(`${out.out}/css/fitd-sheet.css`), 'the sheet\'s stylesheet is linked and written');
  });
  it('does not repeat consumed sections as accordions', () => {
    const titles = accordionTitles(out.html);
    for (const t of ['Stat Sheet', 'Special Abilities', 'Stash &amp; Coin', 'Friends &amp; Rivals', 'Long-Term Projects', 'Equipment', 'Notes']) assert.ok(!titles.includes(t), t);
    assert.ok(titles.includes('Current Status'));
  });
  it('withholds GM Notes', () => assert.ok(!out.html.includes('GM-SECRET')));
});

// A gm-only fence inside a section the Blades sheet takes (Stat Sheet, Notes) never reaches the player page: not
// on the sheet, not in what it shows under itself as written.
describe('build integration — FitD PC with gm-only fences in sheet sections', () => {
  let out;
  before(() => {
    let b = cutterBody();
    b = b.replace('**Playbook:** Cutter', '**Playbook:** Cutter\n\n<!-- gm-only -->\nGMFENCE-TOP she is a Bluecoat informant.\n<!-- /gm-only -->');
    b = b.replace('| Trauma | Cold, Haunted |', '| Trauma | Cold, Haunted |\n\nA <!-- gm-only -->GMFENCE-INLINE the ribs are faked<!-- /gm-only --> note.');
    b = b.replace('{Player-facing notes. Protected — skills never modify.}', 'Owes Bess.\n\n<!-- gm-only -->\nGMFENCE-NOTES Bess is dead.\n<!-- /gm-only -->');
    out = buildPc('fitd', b);
  });
  after(() => fs.rmSync(out.root, { recursive: true, force: true }));

  it('shows the sheet and the player\'s notes, never the fenced text', () => {
    assert.ok(out.html.includes('<div class="bs v3">'));
    assert.ok(out.html.includes('>Owes Bess.</textarea>'), 'the notes outside the fence are on the sheet');
    for (const s of ['GMFENCE-TOP', 'GMFENCE-INLINE', 'GMFENCE-NOTES', 'Bluecoat informant', 'Bess is dead', 'ribs are faked']) {
      assert.ok(!out.html.includes(s), s);
    }
  });
});

