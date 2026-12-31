// The Blades save-back end to end (#1064 Task 10): build the fixture campaign, tap the sheets live (the PC blobs as
// the page saves them, the crew record as /api/crew keeps it), flush, rebuild from the flushed notes. The rebuilt
// pages start from what the table tapped; a sheet nobody touched is byte for byte the note it was; a second flush
// writes nothing; the crew's rebuilt page carries the note hash the flush taught the record, so it does not reseed.
const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { build } = require('../../lib/build');
const { runFlush } = require('../../lib/flush-cli');
const { blades } = require('../../lib/templates/fitd/data');
const { blobOf, stateFrom } = require('../../js/fitd-live.js');

const FIXTURE = path.join(__dirname, '..', 'fixtures', 'fitd-vault');
const B = blades();
const PC_FILES = { 'marta-greaves': 'Marta Greaves', 'nyra-vale': 'Nyra Vale', 'tobin-fell': 'Tobin Fell' };
const CREW_FILE = path.join('Characters', 'Crew', 'The Silk Lanterns.md');
const island = (html, id) => {
  const m = html.match(new RegExp(`<script type="application/json" id="${id}">([\\s\\S]*?)</script>`));
  return m ? JSON.parse(m[1].replace(/\\u003c/g, '<')) : null;
};

function quiet(f) {
  const log = console.log, warn = console.warn;
  console.log = () => {}; console.warn = () => {};
  try { return f(); } finally { console.log = log; console.warn = warn; }
}

describe('fitd flush round trip: build, tap, flush, rebuild', () => {
  let work, vault, configPath, core;
  const pcIsland = (slug) => island(fs.readFileSync(path.join(work, 'docs', 'characters', 'pcs', `${slug}.html`), 'utf8'), 'fitd-live-data');
  const crewIsland = () => island(fs.readFileSync(path.join(work, 'docs', 'characters', 'crew', 'the-silk-lanterns.html'), 'utf8'), 'fitd-crew-data');
  const note = (rel) => fs.readFileSync(path.join(vault, rel), 'utf8');
  const pcNote = (slug) => note(path.join('Characters', 'PCs', `${PC_FILES[slug]}.md`));

  before(async () => {
    core = await import('../../templates-scaffold/functions/api/crew-core.mjs');
    work = fs.mkdtempSync(path.join(os.tmpdir(), 'gm-publish-fitd-flush-'));
    vault = path.join(work, 'vault');
    fs.cpSync(FIXTURE, vault, { recursive: true });
    configPath = path.join(work, 'config.json');
    fs.writeFileSync(configPath, JSON.stringify({ vaultPath: vault }));
    quiet(() => build({ configPath, assumeKv: true }));
  });
  after(() => fs.rmSync(work, { recursive: true, force: true }));

  it('the flush reads a crew note to the very hash its page was built with', () => {
    const view = quiet(() => build({ configPath, inMemory: true, pcView: true, assumeKv: true })).pcView.of(path.join(vault, CREW_FILE));
    assert.equal(crewIsland().note, view.crewNote());
  });

  it('writes what was tapped, leaves an untouched sheet byte for byte, and the rebuild starts from it', async () => {
    const before = Object.fromEntries(Object.keys(PC_FILES).map((s) => [s, pcNote(s)]));
    const crewBefore = note(CREW_FILE);
    const states = {};
    const blobs = {};
    for (const slug of Object.keys(PC_FILES)) {
      const isl = pcIsland(slug);
      const s = stateFrom(isl.model, {}, B);
      blobs[slug] = { s, campaign: isl.campaignId };
    }
    const campaign = blobs['marta-greaves'].campaign;
    // Marta: stress, a trauma, harm, healing, armour, XP, a dot, an ability, a Veteran pick dropped, coin and the who.
    const m = blobs['marta-greaves'].s;
    Object.assign(m, { stress: 4, trauma: ['Cold', 'Reckless'], healing: 1, coin: 2, stash: 11, alias: 'Hobnail', heritageDetail: 'the crater town' });
    m.harm[2][0] = 'Cracked ribs'; m.armor.heavy = true; m.xp.playbook = 0; m.xp.prowess = 4; m.dots.prowl = 1;
    m.abilities.Bodyguard = 1; m.veteran = [];
    m.friends['Chael, a vicious thug'] = 'friend';
    m.load = 'heavy'; m.used = { 'st:Lantern': 1 };
    m.notes = 'Owes Lark a knife.';
    // Nyra: a project's progress.
    const nv = blobs['nyra-vale'].s;
    nv.projects.find((p) => p.id).filled = 6;
    // Tobin: nothing tapped but the load (never written).
    blobs['tobin-fell'].s.load = 'light';
    for (const [slug, { s }] of Object.entries(blobs)) states[`loadout:${campaign}:${slug}:ABCD`] = { ...blobOf(s), updatedAt: 10 };

    const ci = crewIsland();
    let record = core.seedRecord(ci.seed, 1000, ci.note, null, ci.gen);
    record = core.applyPatch(record, { heat: 5, xp: 4, claims: { '0-1': true, '1-4': null }, upgrades: { 'Thief Rigging': null }, lairUp: { secure: 2 },
      cohorts: { 1: null }, factions: { 'the-lampblacks': { id: 'the-lampblacks', faction: 'The Lampblacks', status: -3 } }, notes: 'Owe the Crows.' }, 2000);

    const store = new Map(Object.entries(states).map(([k, v]) => [k, JSON.stringify(v)]));
    store.set(`roster:${campaign}`, JSON.stringify(Object.keys(states)));
    store.set(ci.key, JSON.stringify(record));
    const adapter = {
      async get(k) { return store.has(k) ? store.get(k) : null; },
      async put(k, v) { store.set(k, v); },
      async list({ prefix }) { return { keys: [...store.keys()].filter((k) => k.startsWith(prefix)).map((name) => ({ name })) }; },
    };
    const lines = [];
    assert.equal(await runFlush({ configPath, adapter, out: (l) => lines.push(l) }), 0, lines.join('\n'));
    assert.equal(pcNote('tobin-fell'), before['tobin-fell'], 'an untouched sheet is byte for byte as it was');
    assert.notEqual(pcNote('marta-greaves'), before['marta-greaves']);
    assert.notEqual(note(CREW_FILE), crewBefore);
    assert.ok(!note(CREW_FILE).includes('Ilsa Brandt | Fence'), 'the deleted cohort\'s row went');
    assert.ok(note(CREW_FILE).replace(/\r\n/g, '\n').includes('## GM Notes\n\nThe Bluecoat captain Darmot has the Lampblack tunnel map.'));

    quiet(() => build({ configPath, assumeKv: true }));
    const mm = pcIsland('marta-greaves').model;
    for (const k of ['stress', 'trauma', 'healing', 'coin', 'stash', 'alias', 'heritageDetail', 'harm', 'armor', 'xp', 'dots', 'abilities', 'veteran', 'friends', 'notes']) {
      assert.deepEqual(mm[k], m[k], k);
    }
    assert.deepEqual(pcIsland('nyra-vale').model.projects, nv.projects);
    // The crew page starts from the record: its seed is the record's state, and the record knows its note.
    const after = crewIsland();
    const want = core.toState(record);
    for (const k of ['heat', 'xp', 'upgrades', 'lairUp', 'factions', 'notes']) assert.deepEqual(after.seed[k], want[k], k);
    // R21: Lookouts, given up live, keeps its row for the Where words in it (named for the GM); the rest is the record's
    assert.deepEqual(after.seed.claims, { ...want.claims, '1-4': true });
    assert.ok(lines.some((l) => /The Silk Lanterns — Lookouts: given up at the table; its row keeps your Where note/.test(l)), lines.join('\n'));
    assert.deepEqual(after.seed.cohorts.filter(Boolean), want.cohorts.filter(Boolean));
    const stored = JSON.parse(store.get(ci.key));
    assert.deepEqual(stored.knownHashes, [ci.note, after.note]);

    // A second flush finds every note already holding its record.
    const snapshot = Object.fromEntries(Object.keys(PC_FILES).map((s) => [s, pcNote(s)]));
    const crewNow = note(CREW_FILE);
    const again = [];
    assert.equal(await runFlush({ configPath, adapter, out: (l) => again.push(l) }), 0);
    for (const s of Object.keys(PC_FILES)) assert.equal(pcNote(s), snapshot[s], s);
    assert.equal(note(CREW_FILE), crewNow);
    assert.ok(again.some((l) => /The Silk Lanterns — no change/.test(l)), again.join('\n'));
  });
});

// Round 1 (review): flush reads a note as its page does. A hidden callout and a picture in the Notes are the page's
// business: a sheet nobody tapped is left byte for byte, and the crew's note hash is the page's, so its record is
// written (never "edited since").
describe('fitd flush round trip: notes holding a hidden callout and a picture', () => {
  const { site, GM_EDITS, CREW } = require('../helpers/fitd-site');
  let s, core;
  before(async () => { core = await import('../../templates-scaffold/functions/api/crew-core.mjs'); s = site(GM_EDITS); });
  after(() => s.cleanup());

  it('only Tobin\'s load tapped and the crew\'s heat: Tobin untouched, the crew written, its Notes kept', async () => {
    const B = blades();
    const tobin = s.pcIsland('tobin-fell');
    const t = stateFrom(tobin.model, {}, B);
    t.load = 'heavy';
    const marta = s.pcIsland('marta-greaves');
    const ci = s.crewIsland();
    const record = core.applyPatch(core.seedRecord(ci.seed, 1000, ci.note, null, ci.gen), { heat: 6 }, 2000);
    const store = new Map([
      [`roster:${tobin.campaignId}`, JSON.stringify([`loadout:${tobin.campaignId}:tobin-fell:ABCD`, `loadout:${tobin.campaignId}:marta-greaves:ABCD`])],
      [`loadout:${tobin.campaignId}:tobin-fell:ABCD`, JSON.stringify({ ...blobOf(t), updatedAt: 5 })],
      [`loadout:${tobin.campaignId}:marta-greaves:ABCD`, JSON.stringify({ ...blobOf(stateFrom(marta.model, {}, B)), updatedAt: 5 })],
      [ci.key, JSON.stringify(record)],
    ]);
    const adapter = { async get(k) { return store.has(k) ? store.get(k) : null; }, async put(k, v) { store.set(k, v); } };
    const before = { tobin: s.pcNote('Tobin Fell'), marta: s.pcNote('Marta Greaves'), crew: s.note(CREW) };
    const lines = [];
    assert.equal(await runFlush({ configPath: s.configPath, adapter, out: (l) => lines.push(l) }), 0, lines.join('\n'));
    assert.equal(s.pcNote('Tobin Fell'), before.tobin, lines.join('\n'));
    assert.equal(s.pcNote('Marta Greaves'), before.marta, lines.join('\n'));
    const crew = s.note(CREW);
    assert.equal(crew, before.crew.replace('| Heat | 3 |', '| Heat | 6 |'), lines.join('\n'));
    assert.ok(crew.includes('> [!secret] Keeper') && crew.includes('![[crest.png]]'));
    s.rebuild();
    assert.deepEqual(JSON.parse(store.get(ci.key)).knownHashes, [ci.note, s.crewIsland().note]);
  });
});
