// The scoundrel sheet as the build draws it (lib/templates/fitd/pc.js over js/fitd-sheet.js), from the
// fixture notes. The markup is the prototype's (v4): each block below is checked for the parts it
// must carry; the whole sheet was compared byte for byte with the prototype's own draw() when ported.
const { describe, it } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { parseNote } = require('../../../lib/frontmatter');
const { extractSections } = require('../../../lib/processor');
const { renderFitDSheet, isFitDConsumedTitle, fitdPage } = require('../../../lib/templates/fitd/pc');
const { getRenderer, getConsumedTitleMatcher } = require('../../../lib/templates/pc-registry');
const sheet = require('../../../js/fitd-sheet.js');
const { pcTemplateWithSettings: pcTemplate } = require('../../helpers/settings-files');

const VAULT = path.join(__dirname, '../../fixtures/fitd-vault/Characters');
const note = (rel) => {
  const n = parseNote(fs.readFileSync(path.join(VAULT, `${rel}.md`), 'utf8').replace(/\r\n/g, '\n'));
  return { fm: n.data, sections: extractSections(n.content) };
};
const sheetOf = (rel) => { const n = note(rel); return renderFitDSheet(n.fm, n.sections); };
// A block of the sheet by its data-a area.
const block = (html, area) => {
  const m = html.match(new RegExp(`<section class="blk[^"]*" data-tab="[a-z]+" data-a="${area}" >([\\s\\S]*?)</section>`));
  assert.ok(m, `the sheet has a ${area} block`);
  return m[1];
};
const count = (html, re) => (html.match(re) || []).length;

describe('the scoundrel sheet, Marta Greaves', () => {
  const html = sheetOf('PCs/Marta Greaves');

  it('is the prototype\'s sheet inside the page\'s sheet wrapper, Play the open tab', () => {
    assert.ok(html.startsWith('<div class="fitd-sheet"><div class="bs v3">'));
    assert.ok(html.includes('<nav class="ptabs" aria-label="Sheet sections">'));
    assert.ok(html.includes('<button type="button" class="on" data-act="tab" data-v="play" aria-pressed="true">Play</button>'));
    for (const area of ['harm', 'owned', 'actions', 'ref']) assert.match(html, new RegExp(`class="blk cur" data-tab="play" data-a="${area}"`));
    for (const area of ['gear', 'xp', 'allab', 'money', 'proj', 'who', 'friends', 'notes']) assert.match(html, new RegExp(`class="blk" data-tab="[a-z]+" data-a="${area}"`));
  });

  it('vitals: stress of nine, trauma, worst harm, armour, load', () => {
    const vit = html.match(/<div class="vitals"[\s\S]*?<nav class="ptabs"/)[0];
    assert.ok(vit.includes('Stress <b>2/9</b>'));
    assert.strictEqual(count(vit, /class="bx vs on" data-k="stress"/g), 2);
    assert.strictEqual(count(vit, /data-k="stress"/g), 9);
    assert.ok(vit.includes('Trauma <b>1/4</b>') && vit.includes('<span class="tchip">Cold</span>'));
    assert.ok(vit.includes('<b class="">none</b>'));
    // Armour used in the note, locked until Armor is carried tonight
    assert.ok(vit.includes('class="abox on lock" data-k="armor-armor" aria-disabled="true" aria-label="armor armour, used, not carried">A</button>'));
    assert.ok(vit.includes('data-k="armor-special"  aria-label="special armour">S</button>'));
    assert.ok(vit.includes('data-act="tab" data-v="gear">choose</button>'));
  });

  it('harm with the healing clock', () => {
    const b = block(html, 'harm');
    assert.ok(b.includes('<input class="w" data-h="3-0" value="" maxlength="200" aria-label="Harm level 3">'));
    assert.strictEqual(count(b, /<path class="seg" data-k="healing"/g), 4);
    assert.ok(b.includes('Healing 0/4'));
  });

  it('your abilities: her own and her Veteran pick', () => {
    const b = block(html, 'owned');
    assert.ok(b.includes('<span class="right">2</span>'));
    assert.ok(b.includes('<b>Battleborn:</b> You may expend your special armor'));
    assert.ok(b.includes('<b>Ambush</b> <span class="from">(Veteran, Lurk)</span>: When you attack from hiding'));
    assert.ok(!b.includes('<b>Veteran:</b>'));
    assert.ok(b.includes('<b>Push yourself</b>'));
  });

  it('actions: dots, resistance ratings, attribute XP, the locked fourth dot', () => {
    const b = block(html, 'actions');
    assert.ok(b.includes('<div class="pbhead"><h2>Cutter</h2><span class="tag">a dangerous &amp; intimidating fighter</span></div>'));
    assert.ok(b.includes('Insight <span class="rating">(1)</span>') && b.includes('Prowess <span class="rating">(2)</span>') && b.includes('Resolve <span class="rating">(2)</span>'));
    const act = (name) => b.match(new RegExp(`<div class="act">((?:(?!</div>)[\\s\\S])*)<span class="n">${name}</span></div>`))[1];
    assert.strictEqual(count(act('Skirmish'), /class="dot on/g), 2);
    assert.strictEqual(count(act('Command'), /class="dot on/g), 2);
    assert.strictEqual(count(act('Hunt'), /class="dot on/g), 1);
    assert.strictEqual(count(b, /needs Mastery/g), 12);
    assert.strictEqual(count(b, /class="tick on" data-k="xp-prowess"/g), 3);
    assert.ok(b.includes('The fourth dot opens with the crew\'s Mastery.'));
  });

  it('load and both item lists', () => {
    const b = block(html, 'gear');
    assert.ok(b.includes('choose at the start of a score'));
    assert.strictEqual(count(b, /data-act="load"/g), 3);
    assert.ok(b.includes('<div class="sub">Cutter items</div>') && b.includes('<div class="sub">Standard items</div>'));
    assert.ok(b.includes('<span class="bxs link">') && b.includes('data-item="pb:fine-heavy-weapon"'));
    assert.ok(b.includes('data-item="st:-heavy"'));
    assert.ok(b.includes('<span class="nm zero">Manacles &amp; chain</span><span class="ld">no load</span>'));
  });

  it('teamwork, planning and gather information, open', () => {
    const b = block(html, 'ref');
    assert.ok(b.startsWith('<details class="refbox" open>'));
    assert.ok(b.includes('<div class="row">Assist a teammate</div>'));
    assert.ok(b.includes('<div class="row"><b>Assault:</b> <i>Point of attack</i></div>'));
    assert.ok(b.includes('<li>How can I hurt them?</li>'));
  });

  it('playbook XP and its triggers', () => {
    const b = block(html, 'xp');
    assert.strictEqual(count(b, /class="tick on" data-k="xp-playbook"/g), 6);
    assert.strictEqual(count(b, /data-k="xp-playbook"/g), 8);
    assert.ok(b.includes('<li>You addressed a challenge with violence or coercion.</li>'));
    assert.ok(b.includes('<div class="mobile-only">'));
  });

  it('coin, stash and lifestyle', () => {
    const b = block(html, 'money');
    assert.strictEqual(count(b, /class="bx on" data-k="coin"/g), 4);
    assert.ok(b.includes('<span class="right">9 / 40</span>'));
    assert.strictEqual(count(b, /data-k="stash"/g), 40);
    assert.ok(b.includes('Lifestyle 0–1: poor soul'));
  });

  it('no projects', () => {
    assert.ok(block(html, 'proj').includes('<p class="mut small">None.</p>'));
  });

  it('every Cutter ability, the Veteran circle filled and its pick below it', () => {
    const b = block(html, 'allab');
    assert.ok(b.includes('<span class="right">2 taken</span>'));
    assert.strictEqual(count(b, /data-k="ab" data-v="Veteran"/g), 3);
    assert.strictEqual(count(b, /class="circ on" data-k="ab" data-v="Veteran"/g), 1);
    assert.ok(b.includes('<div class="ab own vet"><span class="cs"><span class="vmark" aria-hidden="true">↳</span></span><span><b>Ambush</b> <span class="from">(Lurk)</span>'));
    assert.ok(b.includes('aria-label="Change Veteran 1">change</button>'));
    assert.ok(b.includes('<p class="startnote">Cutter starts with Skirmish 2, Command 1.</p>'));
  });

  it('who: alias, crew, look, heritage, background, vice', () => {
    const b = block(html, 'who');
    assert.ok(b.includes('data-f="alias" maxlength="200" aria-label="Alias" placeholder="">Hob</textarea>'));
    assert.ok(b.includes('<span>Crew</span><span>The Silk Lanterns</span>'));
    assert.ok(b.includes('>Broad, close-cropped grey hair, a coat with the regimental buttons cut off.</textarea>'));
    assert.ok(b.includes('class="on" data-k="heritage" data-v="Skovlan" aria-pressed="true"'));
    assert.ok(b.includes('>a mining town that is now a crater</textarea>'));
    assert.ok(b.includes('class="on" data-k="background" data-v="Military"'));
    assert.ok(b.includes('class="on" data-k="vice" data-v="Obligation"'));
  });

  it('friends and rivals', () => {
    const b = block(html, 'friends');
    assert.ok(b.includes('<span>Dangerous Friends</span>'));
    assert.ok(b.includes('<div class="fr mark"><button type="button" class="tri up on" data-k="friend" data-v="Sawtooth, a physicker"'));
    assert.ok(b.includes('class="tri down on" data-k="friend" data-v="Chael, a vicious thug"'));
    assert.strictEqual(count(b, /<div class="fr/g), 5);
  });

  it('notes, empty when the note holds only the template line', () => {
    assert.ok(block(html, 'notes').includes('<textarea class="lined" data-f="notes" maxlength="20000" aria-label="Notes"></textarea>'));
  });

  it('nothing under the sheet: the note is all read', () => {
    assert.ok(!html.includes('fitd-left'));
  });
});

describe('the other fixture scoundrels', () => {
  it('Nyra\'s projects: a clock, and the row with no clock size as written', () => {
    const b = block(sheetOf('PCs/Nyra Vale'), 'proj');
    assert.strictEqual(count(b, /<path class="seg[^"]*" data-k="proj-0"/g), 8);
    assert.strictEqual(count(b, /<path class="seg on" data-k="proj-0"/g), 3);
    assert.ok(b.includes('<b>Map the bell tower’s hidden stair</b><div class="mut small">3 / 8</div>'));
    assert.ok(b.includes('<p class="mut small"><i>Learn the Old Tongue | ongoing</i> (kept as written: no clock size)</p>'));
  });

  it('Tobin\'s harm and part-filled healing clock', () => {
    const html = sheetOf('PCs/Tobin Fell');
    assert.ok(html.includes('<b class="warn">2: Spirit-burned hand</b>'));
    const b = block(html, 'harm');
    assert.ok(b.includes('value="Spirit-burned hand" maxlength="200" aria-label="Harm level 2, first"'));
    assert.strictEqual(count(b, /<path class="seg on" data-k="healing"/g), 2);
  });
});

describe('the sheet module', () => {
  it('draws a sheet from state with the teamwork box closed when asked', () => {
    const { blades } = require('../../../lib/templates/fitd/data');
    const n = note('PCs/Marta Greaves');
    const s = sheet.pcState(require('../../../lib/templates/fitd/parse').parsePc(n.fm, n.sections));
    const html = sheet.renderPc(s, blades(), { effects: sheet.noCrewEffects('X'), refOpen: false });
    assert.ok(html.includes('<details class="refbox"><summary'));
    assert.deepStrictEqual([s.load, s.used, s.bandolier, s.alch, s.adv], [null, {}, [0, 0], [], null]);
  });

  it('crew effects open the fourth dot and add boxes', () => {
    const { blades } = require('../../../lib/templates/fitd/data');
    const s = sheet.pcState(require('../../../lib/templates/fitd/parse').parsePc({}, note('PCs/Marta Greaves').sections));
    const html = sheet.renderPc(s, blades(), { effects: { mastery: true, stressMax: 10, traumaMax: 5, name: 'X' } });
    assert.ok(html.includes('Stress <b>2/10</b>') && html.includes('Trauma <b>1/5</b>'));
    assert.ok(!html.includes('needs Mastery'));
  });
});

describe('what the sheet cannot place stays on the page', () => {
  const render = (md) => renderFitDSheet({ type: 'pc' }, extractSections(md));
  it('an unknown ability and a stress the sheet cannot read go under the sheet, as written', () => {
    const html = render('## Stat Sheet\n\n**Playbook:** Cutter\n\n### Stress & Trauma\n\n| Attribute | Value |\n|---|---|\n| Stress | lots |\n\n## Special Abilities\n\n**Ghost Mind:** You see ghosts.\n');
    const left = html.split('<div class="fitd-left">')[1];
    assert.ok(left.includes('<h3>Stress &amp; Trauma</h3>') && left.includes('<td>lots</td>'));
    assert.ok(left.includes('<h3>Special Abilities</h3>') && left.includes('Ghost Mind'));
  });

  it('a friend not on the playbook list is on the sheet', () => {
    const html = render('## Stat Sheet\n\n**Playbook:** Cutter\n\n## Friends & Rivals\n\n| NPC | Relationship |\n|---|---|\n| Old Bess | Rival |\n');
    assert.ok(block(html, 'friends').includes('class="tri down on" data-k="friend" data-v="Old Bess"'));
  });

  it('no sheet without a section to build it from', () => {
    assert.strictEqual(render('## Notes\n\nHello.\n'), null);
    assert.strictEqual(renderFitDSheet({ type: 'pc' }, []), null);
  });
});

describe('which sections the sheet takes', () => {
  it('a scoundrel\'s: the sheet\'s sections, never Background or Current Status', () => {
    for (const t of ['Stat Sheet', 'Special Abilities', 'Friends & Rivals', 'Long-Term Projects', 'Stash & Coin', 'Equipment', 'Notes']) assert.ok(isFitDConsumedTitle(t), t);
    for (const t of ['Background', 'Current Status', 'GM Notes']) assert.ok(!isFitDConsumedTitle(t), t);
    assert.ok(getConsumedTitleMatcher('blades', { type: 'pc' })('Notes'));
  });

  it('a crew note gets the crew sheet, which takes the crew sections (crew.test.js)', () => {
    const crew = note('Crew/The Silk Lanterns');
    const matcher = getConsumedTitleMatcher('fitd', crew.fm);
    assert.ok(matcher('Stat Sheet') && matcher('Claims') && !matcher('Friends & Rivals'));
    const html = getRenderer('fitd')(crew.fm, crew.sections, { title: 'The Silk Lanterns' });
    assert.ok(html.includes('<div class="pcgrid crewv3">'));
  });
});

describe('a Blades PC page', () => {
  const n = note('PCs/Marta Greaves');
  const fm = { ...n.fm, display_meta: ['occupation', 'age', 'nationality'] };
  const page = { frontmatter: fm, displayTitle: 'Marta Greaves', outputPath: 'characters/pcs/marta-greaves.html', title: 'Marta Greaves' };
  const build = (system = 'fitd') => pcTemplate(page, { html: '' }, n.sections, () => '', { siteTitle: 'S', footer: '' }, {}, undefined,
    { publishConfig: { system }, systemSheetHtml: renderFitDSheet(fm, n.sections) });
  const html = build();

  it('heads with the alias and drops age and nationality', () => {
    const meta = html.match(/<div class="meta">([\s\S]*?)<\/div>/)[1];
    assert.ok(/^\s*<span><span class="label">Alias<\/span> Hob<\/span>\s*<span><span class="label">Player<\/span>/.test(meta), meta);
    assert.ok(meta.includes('Occupation') && !meta.includes('Age') && !meta.includes('Nationality'));
  });

  it('has no Equipment tab: the items are on the sheet', () => {
    assert.ok(!html.includes('data-tab="equipment"') && !html.includes('id="tab-equipment"'));
    assert.ok(!html.includes("'equipment'"), 'the tab script answers to no equipment hash');
  });

  it('loads the sheet\'s stylesheet and marks the page a sheet page', () => {
    assert.ok(html.includes('<link rel="stylesheet" href="../../css/fitd-sheet.css">'));
    assert.match(html, /<body class="bs-page"/);
  });

  it('keeps Background and Current Status off the sheet', () => {
    const titles = [...html.matchAll(/<button class="accordion-header"[^>]*>([^<]*)</g)].map((m) => m[1]);
    assert.ok(titles.includes('Current Status'));
    for (const t of ['Stat Sheet', 'Special Abilities', 'Friends &amp; Rivals', 'Long-Term Projects', 'Stash &amp; Coin', 'Equipment', 'Notes']) assert.ok(!titles.includes(t), t);
  });

  it('a page of another system is untouched', () => {
    const other = pcTemplate(page, { html: '' }, n.sections, () => '', { siteTitle: 'S', footer: '' }, {}, undefined, { publishConfig: { system: 'gurps-4e' } });
    assert.ok(!other.includes('fitd-sheet.css') && !other.includes('bs-page') && other.includes('data-tab="equipment"'));
    assert.ok(other.includes('<span class="label">Age</span>'));
  });

  it('loads the live sheet\'s scripts with a sheet, live stats on or off; none of them without a sheet', () => {
    const at = (html, f) => html.split(`js/${f}"`).length - 1;
    for (const stats of [true, false]) {
      const withSheet = pcTemplate(page, { html: '' }, n.sections, () => '', { siteTitle: 'S', footer: '' }, {}, undefined,
        { publishConfig: { system: 'fitd', live: { stats } }, systemSheetHtml: renderFitDSheet(fm, n.sections) });
      for (const f of ['live-state.js', 'fitd-live.js']) assert.strictEqual(at(withSheet, f), 1, `${f} with a sheet, stats ${stats}`);
      const none = pcTemplate(page, { html: '' }, n.sections, () => '', { siteTitle: 'S', footer: '' }, {}, undefined,
        { publishConfig: { system: 'fitd', live: { stats } }, systemSheetHtml: null });
      for (const f of ['live-state.js', 'fitd-live.js', 'fitd-sheet.js']) assert.strictEqual(at(none, f), 0, `${f} without a sheet, stats ${stats}`);
    }
  });

  it('fitdPage reads the alias, and a crew\'s crew type', () => {
    assert.deepStrictEqual(fitdPage(n.fm, n.sections), { alias: 'Hob' });
    const crew = note('Crew/The Silk Lanterns');
    assert.deepStrictEqual(fitdPage(crew.fm, crew.sections), { crewType: 'Shadows' });
  });
});

describe('one read per page', () => {
  it('fitdPage reuses the sheet\'s read of the same sections', () => {
    const parse = require('../../../lib/templates/fitd/parse');
    const n = note('PCs/Marta Greaves');
    const real = parse.readPc;
    let calls = 0;
    parse.readPc = (...a) => { calls++; return real(...a); };
    try {
      // fitd/pc.js holds its own reference to readPc, so count through a fresh copy of the module
      delete require.cache[require.resolve('../../../lib/templates/fitd/pc')];
      const fresh = require('../../../lib/templates/fitd/pc');
      fresh.renderFitDSheet(n.fm, n.sections);
      assert.deepStrictEqual(fresh.fitdPage(n.fm, n.sections), { alias: 'Hob' });
      assert.strictEqual(calls, 1);
    } finally {
      parse.readPc = real;
      delete require.cache[require.resolve('../../../lib/templates/fitd/pc')];
    }
  });
});
