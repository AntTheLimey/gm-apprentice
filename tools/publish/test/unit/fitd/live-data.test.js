// What a scoundrel's page gives its live sheet (#1064 Task 8): the island `#fitd-live-data` after the sheet, with the
// note's state, the store's identity (campaign id and the page's live key), whether the site has the live backend,
// and the campaign's crew (its record's key and note, and what of it changes a scoundrel's sheet). The static page
// draws the same effects the live sheet does, from the crew note's figures.
const { describe, it } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { parseNote } = require('../../../lib/frontmatter');
const { extractSections } = require('../../../lib/processor');
const { renderFitDSheet } = require('../../../lib/templates/fitd/pc');
const { renderCrewSheet, crewInfoOf } = require('../../../lib/templates/fitd/crew');
const { pcLiveData, crewFor, DOM_ID } = require('../../../lib/templates/fitd/live-data');
const lm = require('../../../lib/templates/live-mount');

const VAULT = path.join(__dirname, '../../fixtures/fitd-vault/Characters');
const note = (rel) => {
  const n = parseNote(fs.readFileSync(path.join(VAULT, `${rel}.md`), 'utf8').replace(/\r\n/g, '\n'));
  return { fm: n.data, sections: extractSections(n.content) };
};
const islandOf = (html, id) => {
  const m = html.match(new RegExp(`<script type="application/json" id="${id}">([\\s\\S]*?)</script>`));
  return m ? JSON.parse(m[1].replace(/\\u003c/g, '<')) : null;
};
const crewMeta = { campaignId: 'silkshore-debts', pcSlug: 'the-silk-lanterns', live: true, gen: 5, title: 'The Silk Lanterns' };
const lanterns = () => { const n = note('Crew/The Silk Lanterns'); return crewInfoOf(n.fm, n.sections, crewMeta); };
const pcMeta = (over = {}) => ({ campaignId: 'silkshore-debts', pcSlug: 'marta-greaves', live: true, title: 'Marta Greaves', fitdCrews: [lanterns()], ...over });
const marta = (meta) => { const n = note('PCs/Marta Greaves'); return renderFitDSheet(n.fm, n.sections, meta); };

describe('the crew a scoundrel\'s page reads', () => {
  it('is the crew record\'s key and note hash, as the crew page has them, its type and name, and the figures that change a PC sheet', () => {
    const info = lanterns();
    const n = note('Crew/The Silk Lanterns');
    const crewIsland = islandOf(renderCrewSheet(n.fm, n.sections, crewMeta), 'fitd-crew-data');
    assert.deepStrictEqual(info, {
      key: crewIsland.key, note: crewIsland.note, type: 'shadows', name: 'The Silk Lanterns',
      state: { mastery: crewIsland.seed.mastery, upgrades: crewIsland.seed.upgrades },
    });
    assert.strictEqual(info.key, 'crew:silkshore-debts:the-silk-lanterns');
  });

  it('is null for a crew note with no sheet, or a build that gave no campaign', () => {
    const n = note('Crew/The Silk Lanterns');
    assert.strictEqual(crewInfoOf(n.fm, n.sections, {}), null);
    assert.strictEqual(crewInfoOf(n.fm, [], crewMeta), null);
  });

  it('is the crew the PC\'s Crew line names; the only crew when it names none the campaign has; none among several', () => {
    const a = { key: 'crew:c:a', name: 'The Silk Lanterns' }, b = { key: 'crew:c:b', name: 'Red Hands' };
    assert.strictEqual(crewFor([b, a], 'the silk lanterns'), a);
    assert.strictEqual(crewFor([a], 'Someone Else'), a);
    assert.strictEqual(crewFor([a], ''), a);
    assert.strictEqual(crewFor([a, b], 'Nobody'), null);
    assert.strictEqual(crewFor([], 'The Silk Lanterns'), null);
    assert.strictEqual(crewFor(undefined, 'x'), null);
  });
});

describe('the scoundrel page\'s island', () => {
  it('follows the sheet: the note\'s state, the store\'s identity, live, the crew', () => {
    const html = marta(pcMeta());
    const island = islandOf(html, DOM_ID);
    assert.strictEqual(DOM_ID, 'fitd-live-data');
    assert.ok(html.indexOf('<div class="fitd-sheet">') < html.indexOf(`id="${DOM_ID}"`));
    assert.strictEqual(island.campaignId, 'silkshore-debts');
    assert.strictEqual(island.pcSlug, 'marta-greaves');
    assert.strictEqual(island.live, true);
    assert.strictEqual(island.model.playbook, 'cutter');
    assert.strictEqual(island.model.alias, 'Hob');
    assert.strictEqual(island.model.stress, 2);
    assert.deepStrictEqual(island.model.veteran, [{ from: 'lurk', name: 'Ambush' }]);
    assert.strictEqual(island.playbookName, 'Cutter');
    assert.strictEqual(island.crewName, 'The Silk Lanterns');
    assert.deepStrictEqual(island.crew, lanterns());
  });

  it('says live false on a site with no live backend; null crew with no crew note', () => {
    const island = islandOf(marta(pcMeta({ live: false, fitdCrews: [] })), DOM_ID);
    assert.strictEqual(island.live, false);
    assert.strictEqual(island.crew, null);
  });

  it('is left out when the build gives no campaign or live key (a unit render)', () => {
    assert.strictEqual(islandOf(marta(undefined), DOM_ID), null);
    assert.strictEqual(pcLiveData({ model: {} }, {}), null);
  });

  it('cannot close its script tag', () => {
    const n = note('PCs/Marta Greaves');
    const i = n.sections.findIndex((s) => /Stat Sheet/.test(s.title));
    n.sections[i] = { ...n.sections[i], html: n.sections[i].html.replace('Hob', 'Hob&lt;/script&gt;') };
    const html = renderFitDSheet(n.fm, n.sections, pcMeta());
    assert.strictEqual((html.match(/<\/script>/g) || []).length, 1);
  });
});

describe('the static sheet draws the crew\'s effects', () => {
  it('Mastery full opens the fourth dot; Steady full adds a stress box', () => {
    const info = { ...lanterns(), state: { mastery: 4, upgrades: { Steady: 3 } } };
    const html = marta(pcMeta({ fitdCrews: [info] }));
    assert.ok(!html.includes(', needs Mastery'));
    assert.ok(html.includes('Mastery: the fourth dot is open.'));
    assert.ok(html.includes('Stress <b>2/10</b>'));
    assert.strictEqual((html.match(/data-k="stress"/g) || []).length, 10);
  });

  it('without them, the fourth dot needs Mastery and stress has nine', () => {
    const html = marta(pcMeta());
    assert.ok(html.includes(', needs Mastery'));
    assert.ok(html.includes('Stress <b>2/9</b>'));
  });
});

describe('the scoundrel page\'s scripts', () => {
  it('fitd has a live client, and a scoundrel page loads the store, the data, the sheet, the shared client and the live sheet in order', () => {
    assert.deepStrictEqual(lm.clientFor('fitd'), { script: 'fitd-live.js', domId: 'fitd-live-data' });
    assert.deepStrictEqual(lm.pcScriptHrefs('../../'), ['live-state.js', 'fitd-data.js', 'fitd-sheet.js', 'fitd-client.js', 'fitd-live.js'].map((f) => '../../js/' + f));
    assert.deepStrictEqual(lm.CREW_SCRIPTS, ['fitd-data.js', 'fitd-sheet.js', 'fitd-crew-sheet.js', 'fitd-client.js', 'fitd-crew.js']);
  });
});
