// The Blades crew sheet (#1064 Task 5): the crew note read into the prototype's crew state
// (lib/templates/fitd/crew-parse.js), drawn by js/fitd-crew-sheet.js (the module the browser redraws
// with), and the crew page around it. The markup is the prototype's (v4); the whole sheet was compared
// with the prototype's own draw() when ported. Each block is checked here for the parts it must carry.
const { describe, it } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { parseNote } = require('../../../lib/frontmatter');
const { extractSections } = require('../../../lib/processor');
const { parseCrew, readCrew } = require('../../../lib/templates/fitd/crew-parse');
const { crewSeed, seedHash, renderCrewSheet } = require('../../../lib/templates/fitd/crew');
const { renderFitDSheet, fitdPage } = require('../../../lib/templates/fitd/pc');
const { getRenderer, getConsumedTitleMatcher } = require('../../../lib/templates/pc-registry');
const { blades } = require('../../../lib/templates/fitd/data');
const C = require('../../../js/fitd-crew-sheet.js');
const { pcTemplateWithSettings: pcTemplate } = require('../../helpers/settings-files');

const FILE = path.join(__dirname, '../../fixtures/fitd-vault/Characters/Crew/The Silk Lanterns.md');
const TEXT = fs.readFileSync(FILE, 'utf8').replace(/\r\n/g, '\n');
const noteOf = (text) => { const n = parseNote(text); return { fm: n.data, sections: extractSections(n.content) }; };
const fixture = () => noteOf(TEXT);
const META = { title: 'The Silk Lanterns' };
const count = (html, re) => (html.match(re) || []).length;
// A block of the crew sheet by its data-a area (the prototype's crew blocks are divs).
const block = (html, area) => {
  const m = html.match(new RegExp(`<div data-tab="[a-z]+" data-a="${area}" class="[^"]*" style="--o:\\d+">([\\s\\S]*?)</div>\\s*(?=<div data-tab=|</div><div class="pcol">|</div></div>)`));
  assert.ok(m, `the sheet has a ${area} block`);
  return m[1];
};
// The fixture's state with changes, drawn as the static page draws it.
const draw = (change = {}, type = 'shadows', ctx = {}) => {
  const n = fixture();
  const s = Object.assign(C.crewState(parseCrew(n.fm, n.sections, 'The Silk Lanterns')), change);
  return C.renderCrew(s, blades(), Object.assign({ type }, ctx));
};

const SILK = {
  name: 'The Silk Lanterns', reputation: 'Subtle',
  lair: 'The loft above a shuttered lantern-maker’s shop on Lantern Row, Silkshore. Smells of lamp oil; the old wicks are still hanging.',
  hunting: 'burglary', huntingDetail: 'the merchant houses along the Silkshore canals',
  tier: 1, hold: 'strong', rep: 5, heat: 3, wanted: 0, coin: 3, xp: 3,
  abilities: { 'Everyone Steals': 1 }, veteran: [], claims: { '1-3': true, '1-4': true }, upgrades: { 'Thief Rigging': 1 },
  lairUp: { hidden: 1, secure: 1 }, training: { Prowess: 1 }, quality: {}, mastery: 0,
  cohorts: [
    { name: 'The Moths', type: 'Skulks', kind: 'gang', weak: false, impaired: false, broken: false, armor: false },
    { name: 'Ilsa Brandt', type: 'Fence', kind: 'expert', weak: true, impaired: false, broken: false, armor: false },
    null, null],
  contacts: { 'Rigney, a tavern owner': 'favourite' },
  factions: [
    { id: 'the-red-sashes', faction: 'The Red Sashes', status: 1 },
    { id: 'the-lampblacks', faction: 'The Lampblacks', status: -2 },
    { id: 'the-bluecoats', faction: 'The Bluecoats', status: -1 }],
  notes: 'Shadows out of Silkshore. Two scores in: the Bellweather job (for the Red Sashes) and the canal-house burglary.',
  deity: '', features: [],
};

describe('the crew note, read', () => {
  it('is the prototype\'s crew state, exactly', () => {
    const n = fixture();
    assert.deepStrictEqual(parseCrew(n.fm, n.sections, 'The Silk Lanterns'), SILK);
  });

  it('knows the crew type and keeps the claims\' Where column under the sheet, as written', () => {
    const n = fixture();
    const r = readCrew(n.fm, n.sections, 'The Silk Lanterns');
    assert.strictEqual(r.type, 'shadows');
    assert.strictEqual(r.sheet, true);
    assert.deepStrictEqual(r.left.map((l) => l.title), ['Claims']);
    assert.ok(r.left[0].html.includes('right of the lair: the canal-side warehouses'));
    assert.ok(r.left[0].html.includes('the old bell tower over Lantern Row'));
  });

  it('reads the same every time: ids stable across parses', () => {
    const a = fixture(), b = fixture();
    assert.deepStrictEqual(parseCrew(a.fm, a.sections, 'X'), parseCrew(b.fm, b.sections, 'X'));
    assert.deepStrictEqual(parseCrew(a.fm, a.sections, 'X').factions.map((f) => f.id), ['the-red-sashes', 'the-lampblacks', 'the-bluecoats']);
  });

  it('the one upgrade list: full, partial, lair by id, training, quality, mastery, the crew type\'s own', () => {
    const t = TEXT.replace(/## Crew Upgrades\n\n[\s\S]*?\n\n## /, '## Crew Upgrades\n\n- Steady (2 of 3)\n- Elite Rooks\n- Lair: Vault (1 of 2)\n- Lair: Workshop\n- Quality: Tools\n- Training: Insight\n- Mastery (4 of 4)\n- A pet raven\n\n## ');
    const n = noteOf(t);
    const r = readCrew(n.fm, n.sections, 'X');
    assert.deepStrictEqual(r.model.upgrades, { Steady: 2, 'Elite Rooks': 1 });
    assert.deepStrictEqual(r.model.lairUp, { hidden: 1, vault: 1, workshop: 1 });   // Hidden: the Shadows' own start
    assert.deepStrictEqual(r.model.quality, { Tools: 1 });
    assert.deepStrictEqual(r.model.training, { Prowess: 1, Insight: 1 });
    assert.strictEqual(r.model.mastery, 4);
    const crewUp = r.left.find((l) => l.title === 'Crew Upgrades');
    assert.ok(crewUp && crewUp.html.includes('A pet raven') && !crewUp.html.includes('Steady'));
  });

  it('a claim named on the map takes its square; one not on it is kept under the sheet', () => {
    const t = TEXT.replace('| Lookouts | the old bell tower over Lantern Row |', '| Tavern | |\n| A floating casino | |');
    const n = noteOf(t);
    const r = readCrew(n.fm, n.sections, 'X');
    assert.deepStrictEqual(r.model.claims, { '1-3': true, '0-4': true });
    const left = r.left.find((l) => l.title === 'Claims').html;
    assert.ok(left.includes('A floating casino') && !left.includes('Tavern'));
  });

  it('a contact not on the crew type\'s list, or a second favourite, is kept under the sheet', () => {
    const t = TEXT.replace('| Rigney, a tavern owner | Favourite |', '| Rigney, a tavern owner | Favourite |\n| Dowler, an explorer | Favourite |\n| Old Mags | Favourite |\n| Fitz, a collector | |');
    const n = noteOf(t);
    const r = readCrew(n.fm, n.sections, 'X');
    assert.deepStrictEqual(r.model.contacts, { 'Rigney, a tavern owner': 'favourite' });
    const left = r.left.find((l) => l.title === 'Contacts').html;
    assert.ok(left.includes('Dowler') && left.includes('Old Mags') && !left.includes('Fitz'));
  });

  it('a Cult\'s deity and features from Background; an unknown feature keeps the line under the sheet', () => {
    const cult = (deity, features) => TEXT.replace('**Crew Type:** Shadows', '**Crew Type:** Cult')
      .replace('**Hunting Grounds:**', `**Deity:** ${deity}\n\n**Features:** ${features}\n\n**Hunting Grounds:**`);
    let n = noteOf(cult('The Forgotten God', 'Cruel, serene'));
    let r = readCrew(n.fm, n.sections, 'X');
    assert.strictEqual(r.model.deity, 'The Forgotten God');
    assert.deepStrictEqual(r.model.features, ['cruel', 'serene']);
    // (the Shadows' Hunting Grounds line is no Cult's, so Background keeps that line alone)
    const bg = r.left.find((l) => l.title === 'Background');
    assert.ok(!bg || (!bg.html.includes('Deity') && !bg.html.includes('Features')));
    n = noteOf(cult('The Forgotten God', 'cruel, shiny'));
    r = readCrew(n.fm, n.sections, 'X');
    assert.deepStrictEqual(r.model.features, ['cruel']);
    assert.ok(r.left.find((l) => l.title === 'Background').html.includes('cruel, shiny'));
  });

  it('the template\'s unfilled Deity and Features lines are no one\'s; a Deity on another crew type is kept', () => {
    let n = noteOf(TEXT.replace('**Hunting Grounds:**', '**Deity:** {Cult crews only: the god you serve}\n\n**Features:** {Cult crews only: two of the deity features, comma-separated}\n\n**Hunting Grounds:**'));
    let r = readCrew(n.fm, n.sections, 'X');
    assert.ok(!r.left.some((l) => l.title === 'Background'));
    assert.strictEqual(r.model.deity, '');
    n = noteOf(TEXT.replace('**Hunting Grounds:**', '**Deity:** The Forgotten God\n\n**Hunting Grounds:**'));
    r = readCrew(n.fm, n.sections, 'X');
    assert.strictEqual(r.model.deity, '');
    assert.ok(r.left.find((l) => l.title === 'Background').html.includes('The Forgotten God'));
  });

  it('a crew with no known crew type has no sheet', () => {
    const n = noteOf(TEXT.replace('**Crew Type:** Shadows', '**Crew Type:** {Assassins / Bravos / Cult / Hawkers / Shadows / Smugglers}'));
    assert.strictEqual(readCrew(n.fm, n.sections, 'X').sheet, false);
    assert.strictEqual(renderFitDSheet(n.fm, n.sections, META), null);
  });
});

describe('the crew seed', () => {
  const n = fixture();
  const model = parseCrew(n.fm, n.sections, 'The Silk Lanterns');

  it('is the live state: everything but the name and the UI', () => {
    const seed = crewSeed(Object.assign({}, model, { tab: 'cohorts', sel: '0-1', vetOpen: 0, vetSrc: 'bravos' }));
    const { name, ...rest } = model;
    assert.deepStrictEqual(seed, rest);
    assert.ok(name);
  });

  it('hashes to the same sha-256 whatever the key order', () => {
    const seed = crewSeed(model);
    const reversed = Object.fromEntries(Object.entries(seed).reverse().map(([k, v]) => [k,
      v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).reverse()) : v]));
    assert.match(seedHash(seed), /^[0-9a-f]{64}$/);
    assert.strictEqual(seedHash(reversed), seedHash(seed));
    assert.notStrictEqual(seedHash(Object.assign({}, seed, { heat: 4 })), seedHash(seed));
  });

  it('never carries the GM Notes', () => {
    assert.ok(n.sections.some((s) => s.title === 'GM Notes'));
    assert.ok(!JSON.stringify(crewSeed(model)).includes('Darmot'));
  });
});

describe('the crew sheet, The Silk Lanterns', () => {
  const n = fixture();
  const html = renderFitDSheet(n.fm, n.sections, META);

  it('is the prototype\'s locked crew sheet in the page\'s sheet wrapper, Claims the open tab', () => {
    assert.ok(html.startsWith('<div class="fitd-sheet"><div class="bs v3 locked">'));
    assert.ok(html.includes('<span><strong>Read-only.</strong> Enter tonight\'s session code to change the crew sheet.</span><input id="bs-code" placeholder="Code" aria-label="Session code" autocomplete="off"><button type="button" class="btn" data-act="unlock">Unlock</button>'));
    assert.ok(html.includes('<nav class="ptabs" aria-label="Crew sheet sections">'));
    assert.ok(html.includes('<button type="button" class="on" data-act="ctab" data-v="claims" aria-pressed="true">Claims</button>'));
    assert.ok(html.includes('<div class="pcgrid crewv3">'));
  });

  it('vitals: heat, wanted, coin, rep, tier and hold, crew XP', () => {
    const vit = html.match(/<div class="vitals"[\s\S]*?<nav class="ptabs"/)[0];
    assert.ok(vit.includes('Heat <b>3/9</b>') && vit.includes('Wanted <b>0/4</b>'));
    assert.strictEqual(count(vit, /class="bx vs on" data-k="heat"/g), 3);
    assert.ok(vit.includes('<span class="vl">Coin</span><b>3/4</b>'));
    assert.ok(vit.includes('<span class="vl">Rep</span><b>5/11</b>'));
    assert.ok(vit.includes('<span class="vl">Tier</span><b>I</b> <span class="vl" style="margin-left:4px">strong</span>'));
    assert.ok(vit.includes('<span class="vl">Crew XP</span><b>3/8</b>'));
  });

  it('claims grid with connections: the lair, held and reachable squares, lit links', () => {
    const b = block(html, 'claims');
    assert.ok(b.includes('<div class="claims g9">'));
    assert.ok(b.includes('<div class="claim lair" style="grid-row:3;grid-column:5">LAIR</div>'));
    assert.strictEqual(count(b, /<button type="button" class="claim/g), 14);
    assert.ok(b.includes('class="claim held" style="grid-row:3;grid-column:7" data-k="claim" data-v="1-3" aria-pressed="true" aria-label="Turf, held"'));
    assert.ok(b.includes('data-v="1-4" aria-pressed="true" aria-label="Lookouts: +1d to Survey or Hunt on your turf, held"'));
    assert.match(b, /class="claim reach" style="grid-row:3;grid-column:3" data-k="claim" data-v="1-1"/);
    assert.strictEqual(count(b, /<i class="cx h/g), 12);
    assert.strictEqual(count(b, /<i class="cx v/g), 10);
    // lair to Turf and Turf to Lookouts: both held, both lit
    assert.ok(b.includes('<i class="cx h on lit" style="grid-row:3;grid-column:6"></i>'));
    assert.ok(b.includes('<i class="cx h on lit" style="grid-row:3;grid-column:8"></i>'));
    assert.ok(b.includes('Tap a claim to see it. Outlined claims connect to what you hold.'));
  });

  it('rep with turf-locked boxes, hold, tier', () => {
    const b = block(html, 'rep');
    assert.ok(b.includes('<span class="right">5 / 11 · 1 turf</span>'));
    assert.strictEqual(count(b, /data-k="rep"/g), 12);
    assert.strictEqual(count(b, /class="bx on" data-k="rep"/g), 5);
    assert.ok(b.includes('class="bx turf" data-k="rep" data-i="11"'));
    assert.ok(b.includes('aria-label="Rep 12 of 12, turf"'));
    assert.ok(b.includes('<button type="button" class="chip on" data-k="hold" data-v="strong">Strong</button>'));
    assert.ok(b.includes('<button type="button" class="dot on" data-k="tier" data-i="0" aria-label="Tier 1, marked"></button>'));
    assert.strictEqual(count(b, /data-k="tier"/g), 4);
  });

  it('coin with vault-locked boxes', () => {
    const b = block(html, 'heat');
    assert.ok(b.includes('<span class="right">3 / 4</span>'));
    assert.strictEqual(count(b, /data-k="coin"/g), 16);
    assert.strictEqual(count(b, /class="bx sm lock" data-k="coin"/g), 12);
    assert.ok(b.includes('the Vault upgrade opens 4 more, a second opens 8 more'));
    const vault1 = block(draw({ lairUp: { hidden: 1, secure: 1, vault: 1 } }), 'heat');
    assert.ok(vault1.includes('3 / 8') && count(vault1, /lock" data-k="coin"/g) === 8);
    const vault2 = block(draw({ lairUp: { vault: 2 } }), 'heat');
    assert.ok(vault2.includes('3 / 16') && count(vault2, /lock" data-k="coin"/g) === 0);
  });

  it('the crew type\'s head, abilities and crew XP', () => {
    assert.ok(block(html, 'head').includes('<h2>Shadows</h2><span class="tag">thieves, spies, and saboteurs</span>'));
    const ab = block(html, 'abil');
    assert.ok(ab.includes('<div class="ab own"><span class="cs"><button type="button" class="circ on" data-k="ab" data-v="Everyone Steals" data-i="0" aria-label="Everyone Steals, taken"></button>'));
    assert.strictEqual(count(ab, /data-v="Veteran"/g), 2);   // a crew's Veteran has two circles
    const xp = block(html, 'xp');
    assert.strictEqual(count(xp, /class="tick on" data-k="xp"/g), 3);
    assert.ok(xp.includes('<li>Execute a successful espionage, sabotage, or theft operation.</li>'));
    assert.ok(!xp.includes('Crew XP is full'));
    assert.ok(block(draw({ xp: 8 }), 'xp').includes('<button type="button" class="btn" data-act="crewadv">Clear crew XP</button>'));
  });

  it('Veteran rows: a pick from another crew type, an empty circle', () => {
    const vet = block(draw({ abilities: { 'Everyone Steals': 1, Veteran: 2 }, veteran: [{ from: 'bravos', name: 'Dangerous' }] }), 'abil');
    assert.ok(vet.includes('<div class="ab own vet"><span class="cs"><span class="vmark" aria-hidden="true">↳</span></span><span><b>Dangerous</b> <span class="from">(Bravos)</span>:'));
    assert.ok(vet.includes('<button type="button" class="btn ghost" data-act="vet-open" data-i="1">Choose Veteran 2</button> <span class="mut small">an ability from another crew type</span>'));
  });

  it('cohorts: two from the note, two to add', () => {
    const b = block(html, 'cohorts');
    assert.ok(b.includes('<input class="txt" data-coh="0" data-cf="name" value="The Moths" aria-label="Cohort 1 name" placeholder="Name" maxlength="200" style="flex:1">'));
    assert.ok(b.includes('<button type="button" class="chip on" data-k="cohkind" data-i="1" data-v="expert">Expert</button>'));
    assert.ok(b.includes('<button type="button" class="chip on" data-k="cohflag" data-i="1" data-v="weak">Weak</button>'));
    assert.strictEqual(count(b, /data-k="cohadd"/g), 2);
    assert.ok(!html.includes('data-a="veh"'), 'only Smugglers have a vehicle');
  });

  it('identity: the title as the name (not editable), reputation, lair; hunting grounds; notes', () => {
    const b = block(html, 'id');
    assert.ok(b.includes('<div class="field"><span>Name</span><span>The Silk Lanterns</span></div>'));
    assert.ok(!b.includes('data-f="name"'));
    assert.ok(b.includes('<button type="button" class="on" data-k="reputation" data-v="Subtle" aria-pressed="true">Subtle</button>'));
    assert.ok(b.includes('<textarea class="auto" rows="1" data-f="lair" aria-label="Lair" maxlength="2000">The loft above a shuttered lantern-maker’s shop'));
    assert.ok(!b.includes('Deity'));
    const h = block(html, 'hunt');
    assert.ok(h.includes('<div class="bar"><span>Hunting Grounds</span></div>'));
    assert.ok(h.includes('data-k="hunting" data-v="Burglary" aria-pressed="true"'));
    assert.ok(h.includes('aria-label="Where" maxlength="2000">the merchant houses along the Silkshore canals</textarea>'));
    assert.ok(html.includes('<textarea data-f="notes" aria-label="Notes" maxlength="20000">Shadows out of Silkshore.'));
  });

  it('upgrades, contacts, lair by id, quality, training, mastery', () => {
    const up = block(html, 'contup');
    assert.ok(up.includes('class="bx sm on" data-k="up:Thief Rigging" data-i="0"'));
    assert.ok(up.includes('<span class="bxs link"><span class="track"><button type="button" class="bx sm" data-k="up:Steady"'));
    const ct = block(html, 'contacts');
    assert.ok(ct.includes('<div class="fr mark"><button type="button" class="tri up on" data-k="contact" data-v="Rigney, a tavern owner" aria-pressed="true" aria-label="Rigney, a tavern owner: favourite">▶</button>'));
    assert.strictEqual(count(ct, /data-k="contact"/g), 6);
    const lq = block(html, 'lairq');
    assert.ok(lq.includes('class="bx sm on" data-k="lair:hidden" data-i="0"'));
    assert.ok(lq.includes('class="bx sm on" data-k="lair:secure" data-i="0"') && lq.includes('class="bx sm" data-k="lair:secure" data-i="1"'));
    assert.ok(lq.includes('aria-label="Vault 1 of 2"'));
    assert.strictEqual(count(lq, /data-k="qual:/g), 6);
    const tr = block(html, 'train');
    assert.ok(tr.includes('class="bx sm on" data-k="train:Prowess"'));
    assert.strictEqual(count(tr, /data-k="mastery"/g), 4);
    assert.ok(tr.includes('All four: PCs may raise actions to 4.'));
  });

  it('faction status on the -3 to +3 scale', () => {
    const b = block(html, 'fac');
    assert.ok(b.includes('<span><b>The Lampblacks</b> <span class="mut small">Hostile</span></span>'));
    assert.ok(b.includes('<button type="button" class="on neg" data-k="fstat" data-i="1" data-v="-2" aria-label="The Lampblacks: Hostile">-2</button>'));
    assert.ok(b.includes('data-v="1" aria-label="The Red Sashes: Helpful">+1</button>'));
    assert.ok(block(draw({ factions: [] }), 'fac').includes('<p class="mut small">None yet.</p>'));
  });

  it('what the sheet cannot place follows it', () => {
    assert.ok(html.includes('<div class="fitd-left">\n<h3>Claims</h3>'));
    assert.ok(html.includes('right of the lair: the canal-side warehouses'));
  });

  it('unlocked, the code bar says so', () => {
    assert.ok(draw({}, 'shadows', { open: true }).includes('<strong>Unlocked on this phone</strong> for 72 hours.'));
  });
});

describe('the crew types\' own parts', () => {
  it('Smugglers: the vehicle block, edges and flaws; two vehicle lair rows by id', () => {
    const html = draw({ lairUp: { 'vehicle-1': 1 } }, 'smugglers');
    const v = block(html, 'veh');
    assert.ok(v.includes('<div class="bar"><span>Vehicle</span></div>'));
    assert.ok(v.includes('<p class="small"><b>Nimble:</b> The vehicle handles easily.'));
    assert.ok(v.includes('<b>Flaws</b>'));
    const lq = block(html, 'lairq');
    assert.ok(lq.includes('data-k="lair:vehicle-1"') && lq.includes('data-k="lair:vehicle-2"'));
  });

  it('Cult: deity and the features to choose two from', () => {
    const b = block(draw({ deity: 'The Forgotten God', features: ['cruel', 'serene'] }, 'cult'), 'id');
    assert.ok(b.includes('<div class="field"><span>Deity</span><textarea class="auto" rows="1" data-f="deity" aria-label="Deity" maxlength="2000">The Forgotten God</textarea></div>'));
    assert.ok(b.includes('<button type="button" class="on" data-k="feature" data-v="cruel">cruel</button>'));
    assert.ok(b.includes('<button type="button" class="" data-k="feature" data-v="alluring">alluring</button>'));
    assert.ok(b.includes('<p class="hint">Choose two.</p>'));
  });
});

describe('the crew page', () => {
  const n = fixture();
  const page = { frontmatter: n.fm, displayTitle: 'The Silk Lanterns', outputPath: 'characters/crew/the-silk-lanterns.html', title: 'The Silk Lanterns' };
  const html = pcTemplate(page, { html: '' }, n.sections, () => '', { siteTitle: 'S', footer: '' }, {}, undefined,
    { publishConfig: { system: 'fitd' }, systemSheetHtml: renderFitDSheet(n.fm, n.sections, META) });

  it('heads with the crew type alone', () => {
    const meta = html.match(/<div class="meta">([\s\S]*?)<\/div>/)[1];
    assert.strictEqual(meta.trim(), '<span><span class="label">Crew</span> Shadows</span>');
  });

  it('with nothing to tell, has one tab, the Crew Sheet', () => {
    const bar = html.match(/<div class="tab-bar">([\s\S]*?)<\/div>/)[1];
    assert.strictEqual(count(bar, /class="pc-tab/g), 1);
    assert.ok(bar.includes('>Crew Sheet</button>'));
    assert.ok(!html.includes('id="tab-story"') && !html.includes('id="tab-journey"') && !html.includes('id="tab-equipment"'));
  });

  it('loads the sheet\'s stylesheet and marks the page a sheet page', () => {
    assert.ok(html.includes('<link rel="stylesheet" href="../../css/fitd-sheet.css">'));
    assert.match(html, /<body class="bs-page"/);
  });

  it('takes its sections: none left as accordions but what the sheet does not read', () => {
    const titles = [...html.matchAll(/<button class="accordion-header"[^>]*>([^<]*)</g)].map((m) => m[1]);
    for (const t of ['Stat Sheet', 'Background', 'Special Abilities', 'Claims', 'Cohorts', 'Crew Upgrades', 'Faction Status', 'Contacts', 'Notes']) assert.ok(!titles.includes(t), t);
    const matcher = getConsumedTitleMatcher('fitd', n.fm);
    assert.ok(matcher('Crew Upgrades') && matcher('Background') && !matcher('Prison Claims') && !matcher('GM Notes'));
  });

  it('the registry draws the crew sheet for a crew note; fitdPage gives its crew type', () => {
    assert.ok(getRenderer('fitd')(n.fm, n.sections, META).includes('<div class="pcgrid crewv3">'));
    assert.deepStrictEqual(fitdPage(n.fm, n.sections), { crewType: 'Shadows' });
  });

  it('keeps the Story and Journey tabs when they have something to show, after the Crew Sheet', () => {
    const withStory = pcTemplate(page, { html: '' }, n.sections, () => '', { siteTitle: 'S', footer: '' }, {}, undefined,
      { publishConfig: { system: 'fitd' }, systemSheetHtml: renderFitDSheet(n.fm, n.sections, META),
        storyHref: 'story/characters/the-silk-lanterns.html', storyLines: [{ n: 1, title: 'The Bellweather job', line: 'They took it.', href: 'story/chapter-1.html#s1' }],
        timelineStrip: '<span>S1</span>' });
    const bar = withStory.match(/<div class="tab-bar">([\s\S]*?)<\/div>/)[1];
    assert.deepStrictEqual([...bar.matchAll(/>([^<]+)<\/button>/g)].map((m) => m[1]), ['Crew Sheet', 'Story', 'Journey']);
    assert.ok(bar.includes('class="pc-tab active" data-tab="sheet"'));
    assert.ok(withStory.includes('id="tab-story"') && withStory.includes('The Bellweather job'));
    assert.ok(withStory.includes('id="tab-journey"') && !withStory.includes('id="tab-equipment"'));
    assert.ok(withStory.includes("['sheet', 'story', 'journey']"));
  });

  it('reads the note once for the sheet and the page header', () => {
    const parse = require('../../../lib/templates/fitd/crew-parse');
    const real = parse.readCrew;
    let calls = 0;
    parse.readCrew = (...a) => { calls++; return real(...a); };
    try {
      for (const m of ['crew', 'pc']) delete require.cache[require.resolve(`../../../lib/templates/fitd/${m}`)];
      const fresh = require('../../../lib/templates/fitd/pc');
      const m = noteOf(TEXT);
      fresh.renderFitDSheet(m.fm, m.sections, META);
      assert.deepStrictEqual(fresh.fitdPage(m.fm, m.sections, 'The Silk Lanterns'), { crewType: 'Shadows' });
      assert.strictEqual(calls, 1);
    } finally {
      parse.readCrew = real;
      for (const m of ['crew', 'pc']) delete require.cache[require.resolve(`../../../lib/templates/fitd/${m}`)];
    }
  });

  it('renderCrewSheet is what the registry draws', () => {
    assert.strictEqual(renderCrewSheet(n.fm, n.sections, META), renderFitDSheet(n.fm, n.sections, META));
  });
});

describe('a crew made from the real template', () => {
  it('reads with nothing of the template left under the sheet but what the GM must fill', () => {
    const tpl = fs.readFileSync(path.join(__dirname, '../../../../../skills/shared/templates/crew-fitd.md'), 'utf8').replace(/\r\n/g, '\n')
      .replace('**Crew Type:** {Assassins / Bravos / Cult / Hawkers / Shadows / Smugglers}', '**Crew Type:** Cult');
    const n = noteOf(tpl);
    const r = readCrew(n.fm, n.sections, 'X');
    assert.strictEqual(r.sheet, true);
    assert.strictEqual(r.model.deity, '');
    assert.deepStrictEqual(r.model.features, []);
    const bg = r.left.find((l) => l.title === 'Background');
    assert.ok(!bg || (!bg.html.includes('Deity') && !bg.html.includes('Features')), bg && bg.html);
  });
});
