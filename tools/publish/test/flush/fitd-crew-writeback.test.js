// The Blades crew write-back (#1064 Task 10): the crew record the table changed live (/api/crew), put into the crew's
// note at wrap-up. Everything the seed holds is written, each to its own line, cell, row or list item; the rest of the
// note stays byte for byte. Then the flush command: the record learns the new note's hash (knownHashes holds both),
// --dry-run writes nothing and says the same, a record the note was edited past is left, one with no note is named.
const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { applyFitDCrewFlush, readCrewView } = require('../../lib/flush/fitd-crew-writeback');
const { crewSeed } = require('../../lib/templates/fitd/crew-live-data');
const { blades } = require('../../lib/templates/fitd/data');
const { runFlush } = require('../../lib/flush-cli');
const { site, CREW, GM_EDITS, GM_NOTES } = require('../helpers/fitd-site');

const T = blades().crews.shadows;
let core;
const sites = [];
const make = (edits) => { const st = site(edits); sites.push(st); return st; };
let plainSite, scratch;
before(async () => { core = await import('../../templates-scaffold/functions/api/crew-core.mjs'); plainSite = make(); scratch = make(); });
after(() => sites.forEach((st) => st.cleanup()));
const TEXT_OF = () => plainSite.note(CREW);

// The record as the crew page seeded it: the built island's seed and note hash.
const recordOfSite = (st) => { const ci = st.crewIsland(); return core.seedRecord(ci.seed, 1000, ci.note, null, ci.gen); };
// The record a note would seed, read as its page would read it (the note written into the scratch site).
const recordOfText = (md) => {
  scratch.write(CREW, md);
  const view = scratch.view(CREW);
  return core.seedRecord(crewSeed(readCrewView(view).model), 1000, view.crewNote(), null, 5);
};
const flushText = (md, state) => { scratch.write(CREW, md); return applyFitDCrewFlush(md, state, { view: scratch.view(CREW) }); };
// The state the table sees for the built page, with `change` applied to it.
const stateWith = (change, st = plainSite) => { const s = core.toState(recordOfSite(st)); change(s); return s; };

// A note's text with LF line ends: a checkout may give the fixture CRLF ends (Windows), which the writer keeps.
const lf = (s) => s.replace(/\r\n/g, '\n');
// The flush keeps the note's own line ends: a CRLF note gets no bare LF, an added line included.
function endsKept(before, after) {
  if (before.includes('\r\n')) assert.ok(!/(^|[^\r])\n/.test(after), 'a CRLF note keeps CRLF on every line');
  else assert.ok(!after.includes('\r'), 'an LF note gets no CR');
}

function diff(a, b) {
  const x = a.split(/\r?\n/), y = b.split(/\r?\n/);
  let s = 0;
  while (s < x.length && s < y.length && x[s] === y[s]) s++;
  let ex = x.length, ey = y.length;
  while (ex > s && ey > s && x[ex - 1] === y[ey - 1]) { ex--; ey--; }
  return { removed: x.slice(s, ex), added: y.slice(s, ey) };
}
function expectOnly(change, removed, added, st = plainSite) {
  const md = st.note(CREW);
  const res = applyFitDCrewFlush(md, stateWith(change, st), { view: st.view(CREW) });
  endsKept(md, res.markdown);
  assert.deepEqual(diff(md, res.markdown), { removed, added });
  assert.ok(res.changes.length >= 1);
  return res;
}

describe('fitd crew flush: note -> seed -> state -> note is identity', () => {
  it('the fixture crew, and one whose Notes hold a hidden callout and a picture', () => {
    for (const st of [plainSite, make(GM_EDITS)]) {
      const md = st.note(CREW);
      const res = applyFitDCrewFlush(md, core.toState(recordOfSite(st)), { view: st.view(CREW) });
      assert.equal(res.markdown, md);
      assert.deepEqual(res.changes, []);
      assert.deepEqual(res.skipped, []);
      assert.deepEqual(res.held, []);
      assert.equal(st.view(CREW).crewNote(), st.crewIsland().note, 'the flush reads the note to its page\'s hash');
    }
  });
  it('the written note reads back as the state it was written from', () => {
    const state = stateWith((s) => {
      s.heat = 6; s.tier = 2; s.claims['0-1'] = true; s.upgrades['Elite Rooks'] = 1; s.mastery = 2;
      s.cohorts[1] = null; s.cohorts[2] = { name: 'Gaddoc', type: 'Thugs', kind: 'gang', weak: false, impaired: true, broken: false, armor: true };
      s.factions = s.factions.filter((f) => f.id !== 'the-bluecoats').concat([{ id: 'the-crows', faction: 'The Crows', status: -1 }]);
      s.contacts = { 'Laroze, a bluecoat': 'favourite' }; s.notes = 'New words.'; s.reputation = 'Daring';
    });
    const res = flushText(TEXT_OF(), state);
    const back = core.toState(recordOfText(res.markdown));
    const again = flushText(res.markdown, back);
    assert.equal(again.markdown, res.markdown);
    for (const k of ['heat', 'tier', 'claims', 'upgrades', 'mastery', 'factions', 'contacts', 'notes', 'reputation']) assert.deepEqual(back[k], state[k], k);
    assert.deepEqual(back.cohorts.filter(Boolean), state.cohorts.filter(Boolean));
  });
});

describe('fitd crew flush: each field to its own place, nothing else changed', () => {
  it('the stat table', () => {
    expectOnly((s) => { s.heat = 5; }, ['| Heat | 3 |'], ['| Heat | 5 |']);
    expectOnly((s) => { s.rep = 7; }, ['| Rep | 5 / 12 |'], ['| Rep | 7 / 12 |']);
    expectOnly((s) => { s.hold = 'weak'; }, ['| Hold | Strong |'], ['| Hold | Weak |']);
    expectOnly((s) => { s.tier = 2; }, ['| Tier | 1 |'], ['| Tier | 2 |']);
    expectOnly((s) => { s.wanted = 1; }, ['| Wanted Level | 0 |'], ['| Wanted Level | 1 |']);
    expectOnly((s) => { s.coin = 9; }, ['| Coin | 3 |'], ['| Coin | 9 |']);
  });
  it('crew XP', () => expectOnly((s) => { s.xp = 4; }, ['**Crew XP:** 3 / 8'], ['**Crew XP:** 4 / 8']));
  it('the lair, reputation and hunting grounds', () => {
    expectOnly((s) => { s.lair = 'A barge.'; },
      ['**Lair:** The loft above a shuttered lantern-maker\'s shop on Lantern Row, Silkshore. Smells of lamp oil; the old wicks are still hanging.'], ['**Lair:** A barge.']);
    expectOnly((s) => { s.reputation = 'Strange'; }, ['**Reputation:** Subtle'], ['**Reputation:** Strange']);
    expectOnly((s) => { s.hunting = 'robbery'; },
      ['**Hunting Grounds:** Burglary — the merchant houses along the Silkshore canals'], ['**Hunting Grounds:** Robbery — the merchant houses along the Silkshore canals']);
  });
  it('claims: Turf n or the claim\'s name; a held claim\'s Where is kept', () => {
    expectOnly((s) => { s.claims['0-1'] = true; }, [], ['| Turf 1 | |']);
    expectOnly((s) => { s.claims['0-4'] = true; }, [], ['| Tavern | |']);
  });
  // R21: a claim given up live loses its row only when the GM wrote nothing under Where; otherwise the row stays, named.
  it('a claim given up live: its row goes when Where is empty, and stays (named) when Where has the GM\'s words', () => {
    const md = TEXT_OF();
    const kept = applyFitDCrewFlush(md, stateWith((s) => { delete s.claims['1-4']; }), { view: plainSite.view(CREW) });
    assert.equal(kept.markdown, md, 'the Lookouts row, with its Where note, stays');
    assert.deepEqual(kept.changes, []);
    assert.deepEqual(kept.kept, ['Lookouts']);
    const added = flushText(md, stateWith((s) => { s.claims['0-1'] = true; }));
    assert.ok(added.markdown.includes('| Turf 1 | |'));
    const gone = flushText(added.markdown, core.toState(recordOfSite(plainSite)));
    assert.equal(gone.markdown, md, 'the empty-Where row goes');
    assert.deepEqual(gone.changes, [{ text: '−Turf 1' }]);
    assert.deepEqual(gone.kept, []);
  });
  it('a Field | Value stat table, as the sheet reads it', () => {
    const st = make({ [CREW]: (t) => t.replace('| Attribute | Value |', '| Field | Value |') });
    expectOnly((s) => { s.heat = 5; }, ['| Heat | 3 |'], ['| Heat | 5 |'], st);
  });
  it('upgrades: the one list, Lair/Training/Quality/Mastery as the note has them', () => {
    expectOnly((s) => { s.lairUp.secure = 2; }, ['- Lair: Secure (1 of 2)'], ['- Lair: Secure']);
    expectOnly((s) => { delete s.upgrades['Thief Rigging']; }, ['- Thief Rigging'], []);
    expectOnly((s) => { s.mastery = 2; }, [], ['- Mastery (2 of 4)']);
    expectOnly((s) => { s.quality.Tools = 1; }, [], ['- Quality: Tools']);
    expectOnly((s) => { s.lairUp.vault = 1; }, [], ['- Lair: Vault (1 of 2)']);
  });
  it('an upgrade item holding a link is the GM\'s (the sheet leaves it as written): taking it live adds a plain item', () => {
    const st = make({ [CREW]: (t) => t.replace('- Thief Rigging', '- [Thief Rigging](https://example.com/rigging)') });
    expectOnly((s) => { s.upgrades['Thief Rigging'] = 1; }, [], ['- Thief Rigging'], st);
    assert.ok(st.note(CREW).includes('- [Thief Rigging](https://example.com/rigging)'));
  });
  it('an upgrade the crew type starts with, unticked live: its line is kept and named, as the sheet would mark it again', () => {
    for (const change of [(s) => { s.training.Prowess = 0; }, (s) => { s.lairUp.hidden = 0; }]) {
      const md = TEXT_OF();
      const res = applyFitDCrewFlush(md, stateWith(change), { view: plainSite.view(CREW) });
      assert.equal(res.markdown, md);
      assert.deepEqual(res.changes, []);
      assert.ok(res.skipped.some((x) => /crew type starts with it/.test(x)), res.skipped.join('; '));
    }
  });
  it('cohorts: a changed one\'s cells, a deleted one\'s row, a new one\'s row', () => {
    expectOnly((s) => { s.cohorts[1].weak = false; }, ['| Ilsa Brandt | Fence | 1 | Weak | Expert | No |'], ['| Ilsa Brandt | Fence | 1 | Healthy | Expert | No |']);
    expectOnly((s) => { Object.assign(s.cohorts[1], { type: 'Spy', weak: false, armor: true }); },
      ['| Ilsa Brandt | Fence | 1 | Weak | Expert | No |'], ['| Ilsa Brandt | Spy | 1 | Healthy | Expert | Yes |']);
    expectOnly((s) => { s.cohorts[1] = null; }, ['| Ilsa Brandt | Fence | 1 | Weak | Expert | No |'], []);
    expectOnly((s) => { s.cohorts[2] = { name: 'Gaddoc', type: 'Thugs', kind: 'gang', weak: false, impaired: false, broken: true, armor: true }; },
      [], ['| Gaddoc | Thugs | | Broken | Gang | Yes |']);
  });
  it('cohort slots are the rows as the page reads them: a gm-only word in a cell does not move them', () => {
    const st = make({ [CREW]: (t) => t.replace('| The Moths | Skulks | 1 | Healthy | Gang | No |', '| Old crew | Thugs | 2 | Healthy | Gang <!-- gm-only -->(retired)<!-- /gm-only --> | No |\n| The Moths | Skulks | 1 | Healthy | Gang | No |') });
    expectOnly((s) => { assert.equal(s.cohorts[1].name, 'The Moths'); s.cohorts[1].impaired = true; }, ['| The Moths | Skulks | 1 | Healthy | Gang | No |'], ['| The Moths | Skulks | 1 | Impaired | Gang | No |'], st);
  });
  it('factions: the status signed, a deleted row removed, a new one added; a linked name kept', () => {
    expectOnly((s) => { s.factions.find((f) => f.id === 'the-lampblacks').status = -3; }, ['| [[The Lampblacks]] | -2 |'], ['| [[The Lampblacks]] | -3 |']);
    expectOnly((s) => { s.factions.find((f) => f.id === 'the-bluecoats').status = 0; }, ['| [[The Bluecoats]] | -1 |'], ['| [[The Bluecoats]] | 0 |']);
    expectOnly((s) => { s.factions.find((f) => f.id === 'the-red-sashes').status = 2; }, ['| [[The Red Sashes]] | +1 |'], ['| [[The Red Sashes]] | +2 |']);
    expectOnly((s) => { s.factions = s.factions.filter((f) => f.id !== 'the-bluecoats'); }, ['| [[The Bluecoats]] | -1 |'], []);
    expectOnly((s) => { s.factions.push({ id: 'the-crows', faction: 'The Crows', status: 1 }); }, [], ['| The Crows | +1 |']);
  });
  it('a CRLF note: an added row takes the note\'s CRLF', () => {
    const st = make({ [CREW]: (t) => t.replace(/\n/g, '\r\n') });
    const res = expectOnly((s) => { s.factions.push({ id: 'the-crows', faction: 'The Crows', status: 1 }); }, [], ['| The Crows | +1 |'], st);
    assert.ok(res.markdown.includes('| The Crows | +1 |\r\n'));
  });
  it('contacts: the favourite', () => {
    const md = TEXT_OF();
    const res = applyFitDCrewFlush(md, stateWith((s) => { s.contacts = { 'Laroze, a bluecoat': 'favourite' }; }), { view: plainSite.view(CREW) });
    assert.deepEqual(diff(md, res.markdown), { removed: ['| Rigney, a tavern owner | Favourite |'], added: ['| Rigney, a tavern owner | |', '| Laroze, a bluecoat | Favourite |'] });
  });
  it('crew abilities and a Veteran pick from another crew type', () => {
    const md = TEXT_OF();
    const add = applyFitDCrewFlush(md, stateWith((s) => { s.abilities.Patron = 1; s.abilities.Veteran = 1; s.veteran = [{ from: 'bravos', name: 'Dangerous' }]; }), { view: plainSite.view(CREW) });
    const bravo = blades().crews.bravos.abilities.find((a) => a.name === 'Dangerous');
    const patron = T.abilities.find((a) => a.name === 'Patron');
    const vet = T.abilities.find((a) => a.name === 'Veteran');
    assert.ok(add.markdown.includes(`**Patron:** ${patron.text}`));
    assert.ok(add.markdown.includes(`**Veteran:** ${vet.text}`));
    assert.ok(add.markdown.includes(`**Dangerous** (Veteran, Bravos): ${bravo.text}`));
    const drop = flushText(add.markdown, core.toState(recordOfSite(plainSite)));
    assert.equal(drop.markdown, md);
  });
  it('notes when changed; GM Notes never', () => {
    const res = expectOnly((s) => { s.notes = 'Owe the Crows.'; },
      ['Shadows out of Silkshore. Two scores in: the Bellweather job (for the Red Sashes) and the canal-house burglary.'], ['Owe the Crows.']);
    assert.ok(lf(res.markdown).includes('## GM Notes\n\nThe Bluecoat captain Darmot has the Lampblack tunnel map. He bought it from Ilsa.'));
  });
});

describe('fitd crew flush: GM material is never overwritten (R17)', () => {
  it('Notes holding a hidden callout and a picture: a heat tapped is written, the Notes changed at the table are handed back', () => {
    const st = make(GM_EDITS);
    const md = st.note(CREW);
    const res = applyFitDCrewFlush(md, stateWith((s) => { s.heat = 7; s.notes = 'We owe everyone.'; }, st), { view: st.view(CREW) });
    assert.deepEqual(diff(md, res.markdown), { removed: ['| Heat | 3 |'], added: ['| Heat | 7 |'] });
    assert.ok(res.markdown.includes(GM_NOTES));
    assert.deepEqual(res.held, [{ field: 'Notes', text: 'We owe everyone.' }]);
  });
  it('a lair line holding a link is handed back; a cohort row holding a gm-only note is never removed', () => {
    const st = make({ [CREW]: (t) => t.replace('**Lair:** The loft', '**Lair:** The [[Lantern Row]] loft')
      .replace('| Ilsa Brandt | Fence | 1 | Weak | Expert | No |', '| Ilsa Brandt <!-- gm-only -->informant<!-- /gm-only --> | Fence | 1 | Weak | Expert | No |') });
    const md = st.note(CREW);
    const res = applyFitDCrewFlush(md, stateWith((s) => { s.lair = 'A barge.'; s.cohorts[1] = null; }, st), { view: st.view(CREW) });
    assert.equal(res.markdown, md);
    assert.deepEqual(res.held, [{ field: 'Lair', text: 'A barge.' }]);
    assert.ok(res.skipped.some((x) => /cohort Ilsa Brandt/.test(x)), res.skipped.join('; '));
  });
});

// The flush command on a built copy of the fixture, over a fake KV: the PC roster empty, the crew record under its key.
const KEY = 'crew:silkshore-debts:the-silk-lanterns';
function runCrew(patch, over = {}) {
  const st = make(over.edits || {});
  const rec = patch ? core.applyPatch(recordOfSite(st), patch, 2000) : null;
  if (over.after) over.after(st);
  const store = new Map();
  if (rec) store.set(KEY, JSON.stringify(rec));
  const lines = [];
  const adapter = {
    async get(k) { return k === 'roster:silkshore-debts' ? '[]' : store.has(k) ? store.get(k) : null; },
    async put(k, v) { store.set(k, v); },
    async list({ prefix }) { return { keys: [...store.keys()].filter((k) => k.startsWith(prefix)).map((name) => ({ name })) }; },
    ...(typeof over.adapter === 'function' ? over.adapter(store) : over.adapter),
  };
  const before = st.note(CREW);
  const done = runFlush({ configPath: st.configPath, adapter, out: (m) => lines.push(String(m)), dryRun: !!over.dryRun });
  return { done, st, rec, lines, store, before };
}

describe('fitd crew flush: the command', () => {
  it('writes the note and stores the new note\'s hash beside the old one (knownHashes holds both)', async () => {
    const r = runCrew({ heat: 6 });
    assert.equal(await r.done, 0, r.lines.join('\n'));
    const old = r.st.crewIsland().note;
    assert.equal(old, r.rec.knownHashes[0]);
    const written = r.st.note(CREW);
    assert.equal(written, r.before.replace('| Heat | 3 |', '| Heat | 6 |'));
    const stored = JSON.parse(r.store.get(KEY));
    r.st.rebuild();
    assert.notEqual(r.st.crewIsland().note, r.rec.knownHashes[0]);
    assert.deepEqual(stored.knownHashes, [r.rec.knownHashes[0], r.st.crewIsland().note]);
    assert.equal(stored.gen, r.rec.gen);
    assert.deepEqual(stored.fields, r.rec.fields);
    assert.ok(r.lines.some((l) => /✓ The Silk Lanterns — Heat 3→6/.test(l)), r.lines.join('\n'));
  });
  it('a tap that lands during the flush is kept: the record is read again before it learns the new hash', async () => {
    let reads = 0;
    const r = runCrew({ heat: 6 }, { adapter: (store) => ({
      async get(k) {
        if (k === 'roster:silkshore-debts') return '[]';
        if (k !== KEY) return null;
        // the first read is the flush's; by the second a phone has tapped Coin
        if (reads++ === 1) store.set(KEY, JSON.stringify(core.applyPatch(JSON.parse(store.get(KEY)), { coin: 3 }, 3000)));
        return store.get(KEY) || null;
      },
    }) });
    assert.equal(await r.done, 0, r.lines.join('\n'));
    assert.ok(reads >= 2, 'the record is read again');
    const stored = JSON.parse(r.store.get(KEY));
    assert.equal(core.toState(stored).coin, 3, 'the tap made during the flush survives');
    assert.equal(core.toState(stored).heat, 6);
    r.st.rebuild();
    assert.deepEqual(stored.knownHashes, [r.rec.knownHashes[0], r.st.crewIsland().note]);
  });
  it('--dry-run writes nothing, stores nothing and prints the same lines', async () => {
    const real = runCrew({ heat: 6 });
    await real.done;
    const dry = runCrew({ heat: 6 }, { dryRun: true });
    assert.equal(await dry.done, 0);
    assert.equal(dry.st.note(CREW), dry.before);
    assert.equal(dry.store.get(KEY), JSON.stringify(dry.rec));
    assert.deepEqual(dry.lines.filter((l) => !/DRY RUN/.test(l)).map((l) => l.replace('  (would write)', '')), real.lines);
  });
  it('a record the note was edited past is left as the note has it', async () => {
    const r = runCrew({ heat: 6 }, { after: (st) => st.write(CREW, st.note(CREW).replace('| Heat | 3 |', '| Heat | 4 |')) });
    const edited = r.st.note(CREW);
    assert.equal(await r.done, 0);
    assert.equal(r.st.note(CREW), edited);
    assert.ok(r.lines.some((l) => /edited since/.test(l)), r.lines.join('\n'));
  });
  it('a record the note was edited past prints where the table and the note differ, for the GM to copy across', async () => {
    const r = runCrew({ heat: 6, coin: 4, notes: 'Owe the Crows.\nAnd Ilsa.', upgrades: { 'Thief Rigging': null } }, { after: (st) => st.write(CREW, st.note(CREW).replace('| Heat | 3 |', '| Heat | 4 |')) });
    const edited = r.st.note(CREW);
    assert.equal(await r.done, 0);
    assert.equal(r.st.note(CREW), edited, 'still nothing written');
    const at = r.lines.findIndex((l) => /The Silk Lanterns — the table's sheet differs from the note/.test(l));
    assert.ok(at >= 0, r.lines.join('\n'));
    const rest = r.lines.slice(at + 1);
    assert.ok(rest.includes('      Heat: the table 6, the note 4'), r.lines.join('\n'));
    assert.ok(rest.some((l) => /^      Coin: the table 4, the note \d+$/.test(l)), r.lines.join('\n'));
    assert.ok(rest.includes('      Thief Rigging: in the note, not on the table\'s sheet'), r.lines.join('\n'));
    const notes = rest.indexOf('      Notes, the table\'s text:');
    assert.ok(notes >= 0, r.lines.join('\n'));
    assert.deepEqual(rest.slice(notes + 1, notes + 3), ['        Owe the Crows.', '        And Ilsa.']);
  });
  it('a record with no crew note is named, never made a note; a note with no record writes nothing', async () => {
    const r = runCrew(null, { adapter: { list: async () => ({ keys: [{ name: 'crew:silkshore-debts:the-old-crew' }] }) } });
    assert.equal(await r.done, 0);
    assert.equal(r.st.note(CREW), r.before);
    assert.ok(r.lines.some((l) => /the-old-crew/.test(l) && /no matching crew note/.test(l)), r.lines.join('\n'));
    assert.ok(r.lines.some((l) => /The Silk Lanterns — no live crew record yet/.test(l)));
  });
  it('only the campaign\'s crew records are named, whatever the store\'s list gives back', async () => {
    const keys = ['loadout:silkshore-debts:marta:ABCD', 'roster:silkshore-debts', 'crew:other:the-silk-lanterns', KEY, 'crew:silkshore-debts:gone'];
    const r = runCrew(null, { adapter: { list: async () => ({ keys: keys.map((name) => ({ name })) }) } });
    await r.done;
    assert.deepEqual(r.lines.filter((l) => /no matching crew note/.test(l)), ['⚠ gone — a crew record in KV with no matching crew note (skipped)']);
  });
  it('a claim given up live whose row keeps a Where note is named for the GM', async () => {
    const r = runCrew({ claims: { '1-4': null } });
    assert.equal(await r.done, 0, r.lines.join('\n'));
    assert.equal(r.st.note(CREW), r.before);
    assert.ok(r.lines.includes('  The Silk Lanterns — Lookouts: given up at the table; its row keeps your Where note, delete it by hand if you want'), r.lines.join('\n'));
  });
  it('upgrade changes say what the list now holds', async () => {
    const r = runCrew({ upgrades: { 'Thief Rigging': null }, lairUp: { secure: 2 }, mastery: 1 });
    await r.done;
    assert.ok(r.lines.some((l) => l.includes('−Thief Rigging, Lair: Secure (1 of 2)→Lair: Secure, +Mastery (1 of 4)')), r.lines.join('\n'));
  });
  it('the Notes held back are printed with the player\'s text', async () => {
    const r = runCrew({ notes: 'We owe\neveryone.' }, { edits: GM_EDITS });
    assert.equal(await r.done, 0);
    assert.equal(r.st.note(CREW), r.before);
    const at = r.lines.findIndex((l) => /The Silk Lanterns — Notes: changed at the table, but the note has GM material; not written/.test(l));
    assert.ok(at >= 0, r.lines.join('\n'));
    assert.deepEqual(r.lines.slice(at + 1, at + 3), ['      We owe', '      everyone.']);
  });
  it('a settings fault is said once, plainly; the in-memory build the flush reads with says nothing', async () => {
    const said = [];
    const saved = { log: console.log, warn: console.warn, error: console.error };
    console.log = console.warn = console.error = (...a) => said.push(a.join(' '));
    let r;
    try {
      r = runCrew({ heat: 6 });
      assert.equal(await r.done, 0);
    } finally { Object.assign(console, saved); }
    // The fixture's own hide lists lack built-in entries: the settings say so, once each, from flush's own read.
    assert.equal(said.filter((l) => /hide\.sections is your own list/.test(l)).length, 1, said.join('\n'));
    assert.equal(said.filter((l) => /hide\.fields is your own list/.test(l)).length, 1, said.join('\n'));
    assert.equal(new Set(said).size, said.length, `no line twice: ${said.join('\n')}`);
    assert.ok(!said.some((l) => /WARNING:|Scanning vault|Built link map|^\s*wrote /.test(l)), `nothing from the build: ${said.join('\n')}`);
    assert.ok(r.lines.some((l) => /Heat 3→6/.test(l)), r.lines.join('\n'));
  });
  it('a setting that stops the build stops a Blades flush, which says so in its report and writes nothing', async () => {
    const r = runCrew({ heat: 6 }, { after: (st) => {
      const cfg = require('node:path').join(st.vault, '_meta', 'vault-config.yaml');
      require('node:fs').writeFileSync(cfg, require('node:fs').readFileSync(cfg, 'utf8').replace(/^ {2}features:(\r?\n)/m, '  bogus_setting: 1$1  features:$1'));
    } });
    assert.equal(await r.done, 1);
    assert.equal(r.st.note(CREW), r.before);
    assert.ok(r.lines.some((l) => /could not read the notes as the site shows them \(build stopped/.test(l)), r.lines.join('\n'));
  });
  it('a crew record that cannot be read fails the run', async () => {
    const r = runCrew(null, { adapter: { get: async (k) => { if (k.startsWith('crew:')) throw new Error('Authentication error [code: 10000]'); return '[]'; } } });
    assert.equal(await r.done, 1);
    assert.ok(r.lines.some((l) => /could not read the crew record/.test(l)));
  });
});
