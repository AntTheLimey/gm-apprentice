// A Blades crew built into a site (#1064 Task 5): a gm-only fence inside a section the crew sheet takes (Stat Sheet,
// Background, Claims, Notes) never reaches the player page, not on the sheet, not in what it shows under itself as
// written, and never reaches the crew's seed (the state the live sheet starts from).
const { describe, it, before, after } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');

// Every read the build makes, recorded before the build loads the crew sheet (crew.js holds its own reference).
const crewParse = require('../../lib/templates/fitd/crew-parse');
const reads = [];
const realRead = crewParse.readCrew;
crewParse.readCrew = (...a) => { const r = realRead(...a); reads.push(r); return r; };
const { crewSeed } = require('../../lib/templates/fitd/crew');
const { buildPc } = require('../helpers/pc-vault');

const FIXTURE = fs.readFileSync(path.join(__dirname, '../fixtures/fitd-vault/Characters/Crew/The Silk Lanterns.md'), 'utf8').replace(/\r\n/g, '\n');
const crewBody = () => FIXTURE.replace(/^---\n[\s\S]*?\n---\n/, '');
const SECRETS = ['GMFENCE-STAT', 'GMFENCE-BG', 'GMFENCE-CLAIM', 'GMFENCE-NOTES', 'Darmot', 'tunnel map', 'informant', 'smuggles opium', 'Bess is dead', 'secret door'];

describe('build integration: a Blades crew with gm-only fences in its sheet sections', () => {
  let out;
  before(() => {
    let b = crewBody();
    b = b.replace('**Crew XP:** 3 / 8', '**Crew XP:** 3 / 8\n\n<!-- gm-only -->\nGMFENCE-STAT the Tier is a front: Darmot pays them.\n<!-- /gm-only -->');
    b = b.replace('**Reputation:** Subtle', '**Reputation:** Subtle\n\nThe <!-- gm-only -->GMFENCE-BG Ilsa is an informant<!-- /gm-only --> crew.');
    b = b.replace('| Lookouts | the old bell tower over Lantern Row |', '| Lookouts | the old bell tower over Lantern Row |\n\n<!-- gm-only -->\nGMFENCE-CLAIM the bell tower has a secret door.\n<!-- /gm-only -->');
    b = b.replace('and the canal-house burglary.', 'and the canal-house burglary.\n\n<!-- gm-only -->\nGMFENCE-NOTES Bess is dead; Rigney smuggles opium.\n<!-- /gm-only -->');
    out = buildPc('fitd', b, {}, {}, { frontmatter: 'sheet_kind: crew' });
  });
  after(() => fs.rmSync(out.root, { recursive: true, force: true }));

  it('shows the crew sheet and the player text, never the fenced text', () => {
    // live stats off: the sheet is saved in the browser, with no code bar (#1064 R12)
    assert.ok(out.html.includes('<div class="bs v3">'));
    assert.ok(!out.html.includes('codebar'));
    // the live sheet's island carries the seed, so the fence check below covers it too
    const island = JSON.parse(out.html.match(/<script type="application\/json" id="fitd-crew-data">([\s\S]*?)<\/script>/)[1]);
    assert.equal(island.live, false);
    assert.equal(island.key, 'crew:test:test-hero');
    assert.equal(island.type, 'shadows');
    assert.ok(island.seed.notes.includes('canal-house burglary.'));
    assert.ok(out.html.includes('<span>Name</span><span>Test Hero</span>'));
    assert.ok(out.html.includes('canal-house burglary.</textarea>'), 'the notes outside the fence are on the sheet');
    assert.ok(out.html.includes('the old bell tower over Lantern Row'), 'the claims\' Where column follows the sheet');
    for (const s of SECRETS) assert.ok(!out.html.includes(s), s);
  });

  it('the seed the build read carries none of it', () => {
    const crew = reads.filter((r) => r.sheet);
    assert.ok(crew.length >= 1);
    for (const r of crew) {
      const seed = JSON.stringify(crewSeed(r.model)) + JSON.stringify(r.left);
      for (const s of SECRETS) assert.ok(!seed.includes(s), s);
      assert.strictEqual(r.model.notes, 'Shadows out of Silkshore. Two scores in: the Bellweather job (for the Red Sashes) and the canal-house burglary.');
    }
  });
});

describe('build integration: a Blades PC\'s link preview prints what its page header prints', () => {
  it('a scoundrel with a sheet drops age and nationality, as its page does; a PC with no sheet keeps them', () => {
    const { site } = require('../helpers/fitd-site');
    const st = site({});
    try {
      st.write(path.join('Characters', 'PCs', 'Ada Quill.md'), '---\ntype: pc\nplayer_name: "Sim player D"\nage: 51\nnationality: "Iruvian"\ndisplay_meta: [age, nationality]\n---\n\n## Background\n\nA retired fence.\n');
      st.rebuild();
      const cards = JSON.parse(fs.readFileSync(path.join(st.work, 'docs', 'previews.json'), 'utf8'));
      const facts = (slug) => cards[`characters/pcs/${slug}.html`].f.map(([label]) => label);
      assert.ok(!facts('marta-greaves').includes('Age') && !facts('marta-greaves').includes('Nationality'), facts('marta-greaves').join(', '));
      assert.ok(facts('ada-quill').includes('Age') && facts('ada-quill').includes('Nationality'), facts('ada-quill').join(', '));
      const page = fs.readFileSync(path.join(st.work, 'docs', 'characters', 'pcs', 'ada-quill.html'), 'utf8');
      assert.match(page, /Iruvian/, 'the page prints it too');
    } finally { st.cleanup(); }
  });
});
