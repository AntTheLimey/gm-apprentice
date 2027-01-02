'use strict';
// The Blades party board (#1064 Task 9): the crew strip and a card per scoundrel, drawn by js/fitd-party.js from the
// build's manifest and, live, from each PC's saved blob and the crew's record.
const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { parseNote } = require('../lib/frontmatter');
const { extractSections } = require('../lib/processor');
const P = require('../js/fitd-party.js');
const L = require('../js/fitd-live.js');
const { blades } = require('../lib/templates/fitd/data');
const { crewInfoOf, crewBoardOf } = require('../lib/templates/fitd/crew');
const { fitdBoardData } = require('../lib/templates/fitd/pc');
const { buildFitdPartyManifest, renderFitdBoard } = require('../lib/templates/fitd/party-board');

const B = blades();
const VAULT = path.join(__dirname, 'fixtures/fitd-vault/Characters');
const note = (rel) => {
  const n = parseNote(fs.readFileSync(path.join(VAULT, `${rel}.md`), 'utf8').replace(/\r\n/g, '\n'));
  return { fm: n.data, sections: extractSections(n.content) };
};
const crewMeta = { campaignId: 'silkshore-debts', pcSlug: 'the-silk-lanterns', live: true, gen: 1, title: 'The Silk Lanterns' };
const crewNote = () => note('Crew/The Silk Lanterns');
const board = () => ({ ...crewBoardOf(crewNote().fm, crewNote().sections, crewMeta), outputPath: 'characters/crew/the-silk-lanterns.html' });
const info = () => crewInfoOf(crewNote().fm, crewNote().sections, crewMeta);
const entry = (rel, slug, extra = {}) => {
  const n = note(`PCs/${rel}`);
  const meta = { campaignId: 'silkshore-debts', pcSlug: slug, live: true, title: rel, fitdCrews: [info()], fitdBoardCrews: [board()], ...extra };
  return { name: rel, outputPath: `characters/pcs/${slug}.html`, portrait: null, data: fitdBoardData(n.fm, n.sections, meta) };
};
const entries = () => [entry('Tobin Fell', 'tobin-fell'), entry('Marta Greaves', 'marta-greaves'), entry('Nyra Vale', 'nyra-vale')];
const manifest = () => buildFitdPartyManifest('silkshore-debts', entries());
const draw = (m, o = {}) => P.boardInner(B, m, { hrefs: {}, crewStates: {}, blobs: {}, ...o });

describe('the board\'s data from the notes', () => {
  it('lists the scoundrels by name and never the crew; one crew once', () => {
    const m = manifest();
    assert.deepEqual(m.pcs.map((p) => p.name), ['Marta Greaves', 'Nyra Vale', 'Tobin Fell']);
    assert.equal(m.campaignId, 'silkshore-debts');
    assert.equal(m.crews.length, 1);
    assert.equal(m.crews[0].key, 'crew:silkshore-debts:the-silk-lanterns');
    assert.ok(m.pcs.every((p) => p.crewKey === m.crews[0].key));
    assert.equal(buildFitdPartyManifest('c', []), null);
  });
  it('gives a crew note no data at all', () => {
    const n = crewNote();
    assert.equal(fitdBoardData(n.fm, n.sections, { campaignId: 'c', pcSlug: 'x', fitdCrews: [] }), null);
  });
  it('carries what a card needs and not the notes or the look', () => {
    const marta = manifest().pcs.find((p) => p.pcSlug === 'marta-greaves');
    assert.equal(marta.playbook, 'cutter');
    assert.equal(marta.playbookName, 'Cutter');
    assert.ok(marta.player);
    for (const k of ['notes', 'look', 'projects', 'friends', 'dots', 'xp']) assert.ok(!(k in marta.model), k);
    for (const k of ['stress', 'trauma', 'harm', 'healing', 'armor', 'abilities', 'veteran', 'coin', 'stash']) assert.ok(k in marta.model, k);
    assert.ok(!('notes' in manifest().crews[0].seed) && !('cohorts' in manifest().crews[0].seed));
  });
});

describe('the strip and the cards, from the notes alone', () => {
  const html = draw(manifest());
  it('the strip: crew name, tier and hold, heat, wanted, coin of its cap, rep of its max, crew XP', () => {
    const c = board().seed;
    const strip = html.match(/<div class="strip">[\s\S]*?<\/div>/)[0];
    assert.match(strip, /The Silk Lanterns/);
    assert.match(strip, new RegExp(`<span class="k">Tier</span>${['0', 'I', 'II', 'III', 'IV'][c.tier]} ${c.hold}`));
    assert.match(strip, new RegExp(`<span class="k">Heat</span>${c.heat} / 9`));
    assert.match(strip, new RegExp(`<span class="k">Wanted</span>${c.wanted}<`));
    assert.match(strip, new RegExp(`<span class="k">Coin</span>${c.coin} / 4<`));
    const turf = Object.keys(c.claims).filter((k) => c.claims[k] && B.crews.shadows.claims[k[0]][k[2]].name === 'Turf').length;
    assert.match(strip, new RegExp(`<span class="k">Rep</span>${c.rep} / ${12 - turf}<`));
    assert.match(strip, new RegExp(`<span class="k">Crew XP</span>${c.xp} / 8<`));
  });
  it('a card per scoundrel: playbook, alias, player, stress meter, trauma, harm, healing, armour left, load, coin and stash', () => {
    const cards = html.match(/<div class="pc">/g);
    assert.equal(cards.length, 3);
    const marta = html.split('<div class="pc">').find((c) => c.includes('Marta Greaves'));
    assert.match(marta, /<h4><a href="[^"]*" data-pc="marta-greaves">Marta Greaves<\/a><\/h4>/);
    assert.match(marta, /Cutter/);
    for (const label of ['Stress', 'Trauma', 'Harm', 'Healing', 'Armour left', 'Load', 'Coin · stash']) assert.match(marta, new RegExp(`<span>${label}</span>`), label);
    assert.match(marta, /<div class="meter" style="--n:9">(<i class="(on)?"><\/i>){9}<\/div>/);
    assert.match(marta, /<span>Armour left<\/span><b>1 of 1<\/b>/);   // nothing carried yet: special armour only
    assert.match(marta, /<span>Healing<\/span><b>\d \/ 4<\/b>/);
  });
  it('is the prototype\'s markup: section, heading, strip, grid', () => {
    assert.match(html, /^<h2>Party Status<\/h2>\s*<div class="strip">/);
    assert.match(html, /<div class="pcs">/);
    assert.match(P.boardHtml(B, manifest(), { hrefs: {}, crewStates: {}, blobs: {} }), /^<section class="bs bs-board" aria-label="Party status">/);
  });
});

describe('the cards follow the saved blobs', () => {
  const m = () => manifest();
  const card = (html, name) => html.split('<div class="pc">').find((c) => c.includes(name));
  it('stress, trauma, the worst harm, healing, armour used, load, coin and stash', () => {
    const blob = { stress: 6, trauma: ['Cold'], harm: { 3: [''], 2: ['Broken ribs', ''], 1: ['Bruised', ''] }, healing: 2, armor: { armor: true, heavy: false, special: true }, load: 'normal', coin: 3, stash: 17, alias: 'Red' };
    const c = card(draw(m(), { blobs: { 'marta-greaves': blob } }), 'Marta');
    assert.match(c, /<span>Stress<\/span><b>6 \/ 9<\/b>/);
    assert.equal((c.match(/<i class="on">/g) || []).length, 6);
    assert.match(c, /<span>Trauma<\/span><b>Cold<\/b>/);
    assert.match(c, /<span>Harm<\/span><b class="warn">2: Broken ribs<\/b>/);
    assert.match(c, /<span>Healing<\/span><b>2 \/ 4<\/b>/);
    assert.match(c, /<span>Armour left<\/span><b>0 of 1<\/b>/);   // special used, nothing carried
    const carrying = card(draw(m(), { blobs: { 'marta-greaves': { ...blob, used: { 'st:armor': 1, 'st:-heavy': 1 } } } }), 'Marta');
    assert.match(carrying, /<span>Armour left<\/span><b>1 of 3<\/b>/);   // armor and special used, heavy left
    assert.match(c, /<span>Load<\/span><b>normal<\/b>/);
    assert.match(c, /<span>Coin · stash<\/span><b>3 · 17<\/b>/);
    assert.match(c, /“Red”/);
  });
  it('with no harm, "none"; with no load, "not chosen"; with no trauma, a dash', () => {
    const c = card(draw(m(), { blobs: { 'marta-greaves': { harm: { 3: [''], 2: ['', ''], 1: ['', ''] }, trauma: [], load: null } } }), 'Marta');
    assert.match(c, /<span>Harm<\/span><b class="">none<\/b>/);
    assert.match(c, /<span>Load<\/span><b>not chosen<\/b>/);
    assert.match(c, /<span>Trauma<\/span><b>—<\/b>/);
  });
  it('the stress maximum includes the crew\'s upgrade boxes and Survivor, also through Veteran', () => {
    const mm = m();
    const ups = B.crews.shadows.upgrades.find((u) => u.effects && u.effects.pcStressBoxes);
    assert.ok(ups, 'the data has a crew upgrade that adds stress boxes');
    const crewStates = { [mm.crews[0].key]: { ...mm.crews[0].seed, upgrades: { [ups.name]: ups.boxes } } };
    let c = card(draw(mm, { crewStates, blobs: { 'marta-greaves': { stress: 2 } } }), 'Marta');
    assert.match(c, /<span>Stress<\/span><b>2 \/ 10<\/b>/);
    assert.match(c, /--n:10/);
    const surv = Object.values(B.playbooks).flatMap((p) => p.abilities).find((a) => a.effects && a.effects.stressBoxes);
    const from = Object.keys(B.playbooks).find((k) => B.playbooks[k].abilities.includes(surv));
    c = card(draw(mm, { crewStates, blobs: { 'marta-greaves': { abilities: { Veteran: 1 }, veteran: [{ from, name: surv.name }] } } }), 'Marta');
    assert.match(c, /<span>Stress<\/span><b>2 \/ 11<\/b>/);
  });
  it('Vigorous\'s fixed healing segment counts', () => {
    const vig = Object.entries(B.playbooks).flatMap(([k, p]) => p.abilities.map((a) => [k, a])).find(([, a]) => a.effects && a.effects.healingFilled);
    const c = card(draw(manifest(), { blobs: { 'marta-greaves': { healing: 1, abilities: { Veteran: 1 }, veteran: [{ from: vig[0], name: vig[1].name }] } } }), 'Marta');
    assert.match(c, /<span>Healing<\/span><b>2 \/ 4<\/b>/);
  });
  it('every word from a blob is escaped or dropped', () => {
    const evil = '<img src=x onerror=alert(1)>';
    const c = card(draw(manifest(), { blobs: { 'marta-greaves': { alias: evil, trauma: [evil, 'Cold'], harm: { 3: [evil], 2: ['', ''], 1: ['', ''] }, load: evil, stress: '99', coin: evil } } }), 'Marta');
    assert.doesNotMatch(c, /<img/);
    assert.match(c, /&lt;img src=x onerror=alert\(1\)&gt;/);     // harm text is the player's, shown escaped
    assert.match(c, /<span>Stress<\/span><b>12 \/ 9<\/b>/);
    assert.match(c, /<span>Load<\/span><b>not chosen<\/b>/);
  });
});

describe('the strip follows the crew\'s record', () => {
  const strip = (m, st) => draw(m, { crewStates: { [m.crews[0].key]: st } }).match(/<div class="strip">[\s\S]*?<\/div>/)[0];
  it('heat, wanted, tier, hold, coin, rep and XP from the record', () => {
    const m = manifest();
    const s = strip(m, { ...m.crews[0].seed, tier: 2, hold: 'weak', heat: 6, wanted: 3, coin: 3, rep: 5, xp: 7 });
    assert.match(s, /Tier<\/span>II weak/);
    assert.match(s, /Heat<\/span>6 \/ 9/);
    assert.match(s, /Wanted<\/span>3</);
    assert.match(s, /Coin<\/span>3 \/ 4</);
    assert.match(s, /Rep<\/span>5 \/ /);
    assert.match(s, /Crew XP<\/span>7 \/ 8/);
  });
  it('the Vault lair upgrade raises the coin cap; turf lowers the rep maximum', () => {
    const m = manifest();
    const T = B.crews.shadows;
    const vault = T.lair.find((l) => l.effects && l.effects.coinCap);
    const turf = []; T.claims.forEach((row, r) => row.forEach((c, i) => { if (c.name === 'Turf') turf.push(`${r}-${i}`); }));
    assert.ok(turf.length >= 2);
    const s = strip(m, { ...m.crews[0].seed, coin: 6, lairUp: { [vault.id]: 1 }, claims: { [turf[0]]: true, [turf[1]]: true } });
    assert.match(s, new RegExp(`Coin</span>6 / ${vault.effects.coinCap[0]}<`));
    assert.match(s, /Rep<\/span>\d+ \/ 10</);
  });
  it('a crew with no seed or a hostile record draws what it can and never markup', () => {
    const m = manifest();
    const s = strip(m, { tier: '<b>', hold: '<i>', heat: 'x', coin: 99, rep: -4 });
    assert.doesNotMatch(s, /<b>|<i>/);
  });
  it('no crew in the manifest: no strip', () => {
    const m = manifest(); m.crews = []; m.pcs.forEach((p) => { p.crewKey = null; });
    assert.doesNotMatch(draw(m), /class="strip"/);
  });
});

describe('the board\'s page (static render)', () => {
  it('draws the section with each name linked relative to the party page, and carries the crew link', () => {
    const html = renderFitdBoard(manifest(), 'characters/pcs/index.html', { live: true });
    assert.match(html, /<section class="bs bs-board"/);
    assert.match(html, /href="marta-greaves\.html" data-pc="marta-greaves"/);
    assert.match(html, /href="\.\.\/crew\/the-silk-lanterns\.html" data-crew="crew:silkshore-debts:the-silk-lanterns"/);
    assert.equal(renderFitdBoard(null, 'x.html'), null);
  });
});

describe('the crew watch on the board', () => {
  it('reads the record with the board\'s own cleaning, GET only', async () => {
    const m = manifest(), crew = { key: m.crews[0].key, note: m.crews[0].note, type: m.crews[0].type, state: m.crews[0].seed };
    const seen = [], urls = [];
    const clean = (st) => ({ ...m.crews[0].seed, ...P.cleanCrewRecord(B, st) });
    const w = L.createCrewWatch({
      crew, live: true, clean, doc: null, storage: null,
      fetch: async (u, init) => { urls.push([u, init]); return { json: async () => ({ state: { heat: 8, tier: 99, notes: 'x' }, stale: false }) }; },
      onCrew: (st) => seen.push(st),
    });
    w.poll();
    await new Promise((r) => setImmediate(r));
    assert.equal(urls.length, 1);
    assert.match(urls[0][0], /^\/api\/crew\?key=crew%3Asilkshore-debts%3Athe-silk-lanterns&note=/);
    assert.equal(urls[0][1], undefined);
    assert.equal(seen[0].heat, 8);
    assert.equal(seen[0].tier, 4);
    assert.ok(!('notes' in seen[0]));
  });
});

describe('shared figures and partial records', () => {
  it('the crew sheet exports repMax: 12 less the turf held, the one rule the sheet and the board use', () => {
    const R = require('../js/fitd-crew-sheet.js');
    const T = B.crews.shadows;
    const turf = []; T.claims.forEach((row, r) => row.forEach((c, i) => { if (c.name === 'Turf') turf.push(`${r}-${i}`); }));
    assert.equal(R.repMax(T, { claims: {} }), 12);
    assert.equal(R.repMax(T, { claims: { [turf[0]]: true, [turf[1]]: true } }), 10);
  });
  it('a partial record changes only the fields it has; the rest stay the seed\'s', () => {
    const m = manifest(), seed = m.crews[0].seed;
    assert.deepEqual(P.cleanCrewRecord(B, { heat: 8 }), { heat: 8 });
    assert.deepEqual(P.cleanCrewRecord(B, {}), {});
    assert.deepEqual(P.cleanCrewRecord(B, null), {});
    const s = draw(m, { crewStates: { [m.crews[0].key]: { heat: 8 } } }).match(/<div class="strip">[\s\S]*?<\/div>/)[0];
    assert.match(s, /Heat<\/span>8 \/ 9/);
    assert.match(s, new RegExp(`Coin</span>${seed.coin} / 4<`));
    assert.match(s, new RegExp(`Crew XP</span>${seed.xp} / 8<`));
  });
});
