// The Blades scoundrel write-back (#1064 Task 10): what a player tapped live, put into their note at wrap-up. Each
// live field goes to its own line or cell and nothing else in the note changes (a byte compare outside it); a value
// the note already holds writes nothing; load, items in use, the bandolier and the alchemicals are never written.
const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { applyFitDFlush } = require('../../lib/flush/fitd-writeback');
const { blades } = require('../../lib/templates/fitd/data');
const { blobOf, stateFrom } = require('../../js/fitd-live.js');
const { site, PCS, GM_EDITS, GM_NOTES } = require('../helpers/fitd-site');

const B = blades();
const slugOf = (name) => name.toLowerCase().replace(/ /g, '-');
const relOf = (name) => path.join(PCS, `${name}.md`);
// Sites are built once each: the fixture as it is, and each variant a test edits its notes into.
const sites = new Map();
const siteFor = (key = 'plain', edits = {}) => { if (!sites.has(key)) sites.set(key, site(edits)); return sites.get(key); };
after(() => { for (const st of sites.values()) st.cleanup(); });
const variant = (key, name, edit) => siteFor(key, { [relOf(name)]: edit });
// The blob a page saves before anything is tapped: the built page's own island, as the live sheet starts from it.
const blobFor = (st, name) => blobOf(stateFrom(st.pcIsland(slugOf(name)).model, {}, B));
const flush = (st, name, blob, opts = {}) => applyFitDFlush(st.pcNote(name), blob, { view: st.view(relOf(name)), ...opts });
const TEXT = (name, st = siteFor()) => st.pcNote(name);

// A note's text with LF line ends: a checkout may give the fixture CRLF ends (Windows), which the writer keeps.
const lf = (s) => s.replace(/\r\n/g, '\n');
// The flush keeps the note's own line ends: a CRLF note gets no bare LF, an added line included.
function endsKept(before, after) {
  if (before.includes('\r\n')) assert.ok(!/(^|[^\r])\n/.test(after), 'a CRLF note keeps CRLF on every line');
  else assert.ok(!after.includes('\r'), 'an LF note gets no CR');
}

// The lines that differ: [before, after] pairs, in order (a line added or removed has null on its other side).
function diff(a, b) {
  const x = a.split(/\r?\n/), y = b.split(/\r?\n/);
  let s = 0;
  while (s < x.length && s < y.length && x[s] === y[s]) s++;
  let ex = x.length, ey = y.length;
  while (ex > s && ey > s && x[ex - 1] === y[ey - 1]) { ex--; ey--; }
  return { removed: x.slice(s, ex), added: y.slice(s, ey) };
}

// One tap: the page's blob with `change` applied, flushed. The lines that changed must be exactly these.
function tapped(name, change, st = siteFor()) {
  const blob = blobFor(st, name);
  change(blob);
  const md = st.pcNote(name);
  const res = flush(st, name, blob);
  endsKept(md, res.markdown);
  return { md, res };
}
function expectOnly(name, change, removed, added, st) {
  const { md: before, res } = tapped(name, change, st);
  assert.deepEqual(diff(before, res.markdown), { removed, added });
  assert.ok(res.changes.length >= 1, 'a change is reported');
  return res;
}

describe('fitd flush: a note its built page\'s blob matches', () => {
  for (const [key, edits] of [['plain', {}], ['gm', GM_EDITS]]) {
    for (const name of ['Marta Greaves', 'Nyra Vale', 'Tobin Fell']) {
      it(`${name}${key === 'gm' ? ', Notes holding a hidden callout and a picture' : ''}: nothing written, nothing named`, () => {
        const st = siteFor(key, edits);
        const res = flush(st, name, blobFor(st, name));
        assert.equal(res.markdown, st.pcNote(name));
        assert.deepEqual(res.changes, []);
        assert.deepEqual(res.skipped, []);
        assert.deepEqual(res.held, []);
      });
    }
  }
});

describe('fitd flush: each field to its own line or cell, nothing else changed', () => {
  it('stress', () => expectOnly('Marta Greaves', (b) => { b.stress = 5; }, ['| Stress | 2 / 9 |'], ['| Stress | 5 / 9 |']));
  it('stress past the note\'s boxes (Survivor) raises the count beside it', () =>
    expectOnly('Marta Greaves', (b) => { b.stress = 10; }, ['| Stress | 2 / 9 |'], ['| Stress | 10 / 10 |']));
  it('trauma', () => expectOnly('Marta Greaves', (b) => { b.trauma = ['Cold', 'Haunted']; }, ['| Trauma | Cold |'], ['| Trauma | Cold, Haunted |']));
  it('harm, a cell per slot', () => {
    expectOnly('Marta Greaves', (b) => { b.harm[2][0] = 'Broken arm'; }, ['| 2 (Serious) | | |'], ['| 2 (Serious) | Broken arm | |']);
    expectOnly('Nyra Vale', (b) => { b.harm[1][0] = ''; }, ['| 1 (Minor) | Bruised ribs | |'], ['| 1 (Minor) | | |']);
  });
  it('both harm slots of one level changed: both cells written', () =>
    expectOnly('Marta Greaves', (b) => { b.harm[2] = ['Broken arm', 'Cracked skull']; }, ['| 2 (Serious) | | |'], ['| 2 (Serious) | Broken arm | Cracked skull |']));
  it('a Stat | Value table, as the sheet reads it: stress and coin written', () => {
    const st = variant('stat-header', 'Marta Greaves', (t) => t.replace(/\| Attribute \| Value \|/g, '| Stat | Value |'));
    expectOnly('Marta Greaves', (b) => { b.stress = 5; }, ['| Stress | 2 / 9 |'], ['| Stress | 5 / 9 |'], st);
    expectOnly('Marta Greaves', (b) => { b.coin = 1; }, ['| Coin | 4 |'], ['| Coin | 1 |'], st);
  });
  it('a pipe in harm text cannot make a cell', () =>
    expectOnly('Marta Greaves', (b) => { b.harm[3][0] = 'Cut | deep'; }, ['| 3 (Fatal) | | — |'], ['| 3 (Fatal) | Cut \\| deep | — |']));
  it('healing (the stored ticks)', () => expectOnly('Marta Greaves', (b) => { b.healing = 2; }, ['**Healing:** 0 / 4'], ['**Healing:** 2 / 4']));
  it('armour', () => expectOnly('Marta Greaves', (b) => { b.armor.armor = false; b.armor.special = true; },
    ['| Armor | Yes |', '| Heavy | No |', '| Special | No |'], ['| Armor | No |', '| Heavy | No |', '| Special | Yes |']));
  it('XP, each track', () => {
    expectOnly('Marta Greaves', (b) => { b.xp.playbook = 8; }, ['**Playbook XP:** 6 / 8'], ['**Playbook XP:** 8 / 8']);
    expectOnly('Marta Greaves', (b) => { b.xp.resolve = 0; }, ['**Resolve XP:** 2 / 6'], ['**Resolve XP:** 0 / 6']);
  });
  it('action dots', () => expectOnly('Marta Greaves', (b) => { b.dots.prowl = 2; }, ['| Prowl | 0 |'], ['| Prowl | 2 |']));
  it('coin and stash', () => {
    expectOnly('Marta Greaves', (b) => { b.coin = 1; }, ['| Coin | 4 |'], ['| Coin | 1 |']);
    expectOnly('Marta Greaves', (b) => { b.stash = 12; }, ['| Stash | 9 / 40 |'], ['| Stash | 12 / 40 |']);
  });
  it('alias and look (R5)', () => {
    expectOnly('Marta Greaves', (b) => { b.alias = 'Hobnail'; }, ['**Alias:** Hob'], ['**Alias:** Hobnail']);
    expectOnly('Marta Greaves', (b) => { b.look = 'Tall,\nscarred.'; },
      ['**Look:** Broad, close-cropped grey hair, a coat with the regimental buttons cut off.'], ['**Look:** Tall, scarred.']);
  });
  it('a look followed straight away by a heading or a list: only the look\'s line is written', () => {
    for (const [key, after] of [['look-heading', '### History\nBorn abroad.'], ['look-list', '- scar on the left hand']]) {
      const st = variant(key, 'Marta Greaves', (t) => t.replace('buttons cut off.\n', `buttons cut off.\n${after}\n`));
      expectOnly('Marta Greaves', (b) => { b.look = 'Short.'; },
        ['**Look:** Broad, close-cropped grey hair, a coat with the regimental buttons cut off.'], ['**Look:** Short.'], st);
      assert.ok(st.pcNote('Marta Greaves').includes(after));
    }
  });
  it('a missing alias line goes under the Playbook line', () => {
    const full = TEXT('Marta Greaves');
    const st = variant('no-alias', 'Marta Greaves', (t) => t.replace('**Alias:** Hob\n\n', ''));
    const { res } = tapped('Marta Greaves', (b) => { b.alias = 'Hob'; }, st);
    assert.equal(lf(res.markdown), lf(full));
  });
  it('heritage, background and vice: the choice and its detail', () => {
    expectOnly('Marta Greaves', (b) => { b.heritage = 'Iruvia'; },
      ['**Heritage:** Skovlan — a mining town that is now a crater'], ['**Heritage:** Iruvia — a mining town that is now a crater']);
    expectOnly('Marta Greaves', (b) => { b.backgroundDetail = 'deserted at Ulf Ironborn'; },
      ['**Background:** Military — Unity War, on the losing side'], ['**Background:** Military — deserted at Ulf Ironborn']);
    expectOnly('Marta Greaves', (b) => { b.vice = 'Faith'; b.viceDetail = ''; },
      ['**Vice/Purveyor:** Obligation — sends coin to her brother\'s widow in Coalridge'], ['**Vice/Purveyor:** Faith']);
  });
  it('a friend becomes a rival, and a listed name marked live gets a row', () => {
    expectOnly('Marta Greaves', (b) => { b.friends['Chael, a vicious thug'] = 'friend'; }, ['| Chael, a vicious thug | Rival |'], ['| Chael, a vicious thug | Friend |']);
    const P = B.playbooks.cutter;
    const other = P.friends.find((f) => !['Sawtooth, a physicker', 'Chael, a vicious thug'].includes(f));
    expectOnly('Marta Greaves', (b) => { b.friends[other] = 'rival'; }, [], [`| ${other} | Rival |`]);
  });
  it('a name not on the playbook\'s list is never added as a row', () => {
    const { res, md } = tapped('Marta Greaves', (b) => { b.friends['Somebody | evil'] = 'friend'; });
    assert.equal(res.markdown, md);
  });
  it('project progress, by the project\'s name', () => {
    expectOnly('Nyra Vale', (b) => { b.projects[0].filled = 5; },
      ['| Map the bell tower\'s hidden stair | 8 | 3 |'], ['| Map the bell tower\'s hidden stair | 8 | 5 |']);
  });
  it('two projects whose names make the same id: each keeps its own clock', () => {
    const st = variant('same-id', 'Nyra Vale', (t) => t.replace('| Learn the Old Tongue | ongoing | |', '| Get map | 4 | 1 |\n| Get-map | 6 | 2 |'));
    const ids = st.pcIsland('nyra-vale').model.projects.filter((p) => p.id).map((p) => p.id);
    assert.equal(new Set(ids).size, ids.length, ids.join(', '));
    expectOnly('Nyra Vale', (b) => { b.projects.find((p) => p.label === 'Get-map').filled = 5; }, ['| Get-map | 6 | 2 |'], ['| Get-map | 6 | 5 |'], st);
    expectOnly('Nyra Vale', (b) => { b.projects.find((p) => p.label === 'Get map').filled = 3; }, ['| Get map | 4 | 1 |'], ['| Get map | 4 | 3 |'], st);
  });
  it('a project the note no longer has is named, never added back; the unreadable row is left as it is', () => {
    const md = TEXT('Nyra Vale');
    const blob = blobFor(siteFor(), 'Nyra Vale');
    blob.projects.push({ kind: 'project', id: 'forge-papers', label: 'Forge papers', size: 6, filled: 2 });
    const res = flush(siteFor(), 'Nyra Vale', blob);
    assert.equal(res.markdown, md);
    assert.ok(res.skipped.some((s) => /Forge papers/.test(s) && /not in the note/.test(s)), res.skipped.join('; '));
    assert.ok(md.includes('| Learn the Old Tongue | ongoing | |'));
  });
});

describe('fitd flush: a project the player started on the sheet', () => {
  const started = (label, size, filled = 0) => ({ kind: 'project', id: label.toLowerCase().replace(/[^a-z0-9]+/g, '-'), label, size, filled, added: true });
  it('fills the template\'s unnamed row', () => {
    expectOnly('Marta Greaves', (b) => { b.projects.push(started('Buy a share of the Lamp', 6, 2)); },
      ['| | 8 | |'], ['| Buy a share of the Lamp | 6 | 2 |']);
  });
  it('goes after the last row when none is unnamed, and reads back with the sheet\'s id', () => {
    const res = expectOnly('Tobin Fell', (b) => { b.projects.push(started('Forge | papers', 8)); },
      [], ['| Forge \\| papers | 8 | 0 |']);
    assert.ok(res.changes.some((c) => /Forge/.test(c.field) && c.to === '0 / 8'), JSON.stringify(res.changes));
    const st = variant('started', 'Tobin Fell', () => res.markdown);
    assert.ok(st.pcIsland('tobin-fell').model.projects.some((p) => p.id === 'forge-papers' && p.size === 8));
  });
  // The note after a wrap-up, rebuilt, read by the phone that still holds the night's blob: one project, no longer
  // new, and the next wrap-up writes only its progress.
  const roundTrip = (key, name, edit, projects) => {
    const first = variant(`${key}-1`, name, edit);
    const blob = blobFor(first, name);
    blob.projects.push(...projects);
    const res = flush(first, name, blob);
    const st = variant(`${key}-2`, name, () => res.markdown);
    const model = st.pcIsland(slugOf(name)).model;
    const state = stateFrom(model, blob, B);
    assert.deepEqual(state.projects.filter((p) => p.added), []);
    assert.equal(state.projects.length, model.projects.length, state.projects.map((p) => p.id).join(', '));
    assert.equal(flush(st, name, blob).markdown, res.markdown, 'a second wrap-up of the same record writes nothing');
    return { res, model };
  };
  it('a name with markdown, comment or typographer marks reads back as typed and is never written twice', () => {
    const names = ['Learn **Old Tongue**', 'The _red_ sash', 'Ask [[Lord Scurlock]]', 'Map `x` ~~y~~', 'Find %%the%% vault', 'A <!-- b --> c',
      'Copy (c) the seal', 'Salt &amp; smoke', 'Two {{x}} y'];
    for (const [i, name] of names.entries()) {
      const { model } = roundTrip(`marks-${i}`, 'Tobin Fell', (t) => t, [started(name, 8, 3)]);
      const got = model.projects.filter((p) => p.filled === 3 && p.size === 8);
      assert.deepEqual(got.map((p) => p.label), [name.replace('--', '–')]);   // the site's own dash
    }
  });
  it('a second project of the same name whose first was removed takes the id its row gets', () => {
    roundTrip('twice', 'Tobin Fell', (t) => t, [{ ...started('Get map', 6, 1), id: 'get-map-2' }]);
  });
  const blankRow = (row, after = '') => (t) => t.replace('| | 8 | |', row + after);
  it('a row with the GM\'s words, or short of its cells, is never the unnamed row', () => {
    for (const [i, row] of ['| | 8 | GM: wait for the contact |', '| | ask Ant | |', '| | 8 | | later |', '| |', '| %%secret%% | 8 | |'].entries()) {
      const st = variant(`not-blank-${i}`, 'Marta Greaves', blankRow(row));
      expectOnly('Marta Greaves', (b) => { b.projects.push(started('Get map', 6, 2)); }, [], ['| Get map | 6 | 2 |'], st);
    }
  });
  it('the unnamed row above a project of the same id is left: filling it would swap their clocks', () => {
    const edit = blankRow('| | 8 | |', '\n| Get map | 4 | 1 |');
    const st = variant('swap', 'Marta Greaves', edit);
    expectOnly('Marta Greaves', (b) => { b.projects.push({ ...started('Get-map', 6, 2), id: 'get-map-2' }); }, [], ['| Get-map | 6 | 2 |'], st);
    roundTrip('swap', 'Marta Greaves', edit, [{ ...started('Get-map', 6, 2), id: 'get-map-2' }]);
  });
  it('two started the same night: the unnamed row, then a row of its own', () => {
    const { model } = roundTrip('two', 'Marta Greaves', (t) => t, [started('Get map', 6, 2), { ...started('Get-map', 4, 1), id: 'get-map-2' }]);
    assert.deepEqual(model.projects.map((p) => [p.id, p.label, p.filled]), [['get-map', 'Get map', 2], ['get-map-2', 'Get-map', 1]]);
  });
  it('one the note already has (written at an earlier wrap-up) writes only its progress', () => {
    expectOnly('Nyra Vale', (b) => { b.projects[0] = { ...b.projects[0], filled: 4, added: true }; },
      ['| Map the bell tower\'s hidden stair | 8 | 3 |'], ['| Map the bell tower\'s hidden stair | 8 | 4 |']);
  });
});

describe('fitd flush: special abilities and Veteran picks', () => {
  const cutter = B.playbooks.cutter;
  const text = (name) => cutter.abilities.find((a) => a.name === name).text;
  it('an ability taken live writes its line, with the data\'s text', () => {
    const md = TEXT('Marta Greaves');
    const { res } = tapped('Marta Greaves', (b) => { b.abilities.Bodyguard = 1; });
    assert.equal(lf(res.markdown), lf(md).replace('+1d.\n', `+1d.\n\n**Bodyguard:** ${text('Bodyguard')}\n`));
  });
  it('an ability removed live removes its line', () => {
    const md = TEXT('Marta Greaves');
    const { res } = tapped('Marta Greaves', (b) => { delete b.abilities.Battleborn; });
    assert.ok(!res.markdown.includes('**Battleborn:**'));
    assert.equal(lf(res.markdown), lf(md).replace(`**Battleborn:** ${text('Battleborn')}\n\n`, ''));
  });
  it('a Veteran pick writes its line, and a dropped one removes it', () => {
    const lurk = B.playbooks.lurk.abilities.find((a) => a.name === 'Infiltrator');
    const md = TEXT('Marta Greaves');
    const { res } = tapped('Marta Greaves', (b) => { b.abilities.Veteran = 2; b.veteran = [b.veteran[0], { from: 'lurk', name: 'Infiltrator' }]; });
    assert.equal(lf(res.markdown), lf(md).replace('+1d.\n', `+1d.\n\n**Veteran:** ${text('Veteran')}\n\n**Infiltrator** (Veteran, Lurk): ${lurk.text}\n`));
    const dropped = flush(siteFor(), 'Marta Greaves', Object.assign(blobFor(siteFor(), 'Marta Greaves'), { veteran: [] }));
    assert.ok(!dropped.markdown.includes('Ambush'));
    assert.deepEqual(diff(md, dropped.markdown).added, []);
    assert.ok(dropped.changes.some((c) => /Ambush/.test(c.text)));
  });
  it('a line whose text the GM rewrote is never removed: it is named for the GM', () => {
    const st = variant('rewritten', 'Marta Greaves', (t) => t.replace(/\*\*Battleborn:\*\* .*/, '**Battleborn:** GM-added limitation: only after midnight.')
      .replace(/(\*\*Ambush\*\* \(Veteran, Lurk\):) .*/, '$1 Only from rooftops, in this campaign.'));
    const { md, res } = tapped('Marta Greaves', (b) => { delete b.abilities.Battleborn; b.veteran = []; }, st);
    assert.equal(res.markdown, md);
    assert.ok(res.skipped.some((x) => /^Battleborn .*GM's own words/.test(x)), res.skipped.join('; '));
    assert.ok(res.skipped.some((x) => /^Ambush \(Veteran\) .*GM's own words/.test(x)), res.skipped.join('; '));
    assert.ok(!res.changes.some((c) => /Battleborn|Ambush/.test(c.text || '')));
  });
  it('a pick the data does not know is never written', () => {
    const res = flush(siteFor(), 'Marta Greaves', Object.assign(blobFor(siteFor(), 'Marta Greaves'), { abilities: { Battleborn: 1, Veteran: 2 }, veteran: [{ from: 'lurk', name: 'Ambush' }, { from: 'lurk', name: 'Made up' }] }));
    assert.ok(!res.markdown.includes('Made up'));
  });
  it('a line the GM wrote that the data does not know is never removed', () => {
    const st = variant('old-wound', 'Marta Greaves', (t) => t.replace('## Special Abilities\n\n', '## Special Abilities\n\n**Old Wound:** aches in the rain.\n\n'));
    const { res } = tapped('Marta Greaves', (b) => { b.abilities = {}; b.veteran = []; }, st);
    assert.ok(res.markdown.includes('**Old Wound:** aches in the rain.'));
    assert.ok(!res.markdown.includes('**Battleborn:**') && !res.markdown.includes('**Veteran:**') && !res.markdown.includes('Ambush'));
  });
});

describe('fitd flush: what is never written', () => {
  it('load, items in use, bandolier and alchemicals', () => {
    const md = TEXT('Marta Greaves');
    const res = flush(siteFor(), 'Marta Greaves', Object.assign(blobFor(siteFor(), 'Marta Greaves'), { load: 'heavy', used: { 'pb:Fine fighting weapon': 2 }, bandolier: [2, 1], alch: ['Alcahest'] }));
    assert.equal(res.markdown, md);
    assert.deepEqual(res.changes, []);
  });
  it('Notes: written when the player changed them; GM Notes never', () => {
    const md = TEXT('Marta Greaves');
    const res = flush(siteFor(), 'Marta Greaves', Object.assign(blobFor(siteFor(), 'Marta Greaves'), { notes: 'Owes Lark a knife.\n## GM Notes\nnot a heading' }));
    const d = diff(md, res.markdown);
    assert.deepEqual(d.removed, ['{Player-facing notes. Protected — skills never modify.}']);
    assert.deepEqual(d.added, ['Owes Lark a knife.', '\\## GM Notes', 'not a heading']);
    assert.ok(lf(res.markdown).endsWith('## GM Notes\n\n{Keeper-only notes. Protected — skills never modify.}\n'));
  });
  it('the writer\'s own escapes are the player\'s words: a heading-like line and a pipe in harm are written over next time', () => {
    const first = flush(siteFor(), 'Marta Greaves', Object.assign(blobFor(siteFor(), 'Marta Greaves'), { notes: '# Remember' }));
    const second = (() => { const b = blobFor(siteFor(), 'Marta Greaves'); b.harm[3][0] = 'Cut | deep'; return flush(siteFor(), 'Marta Greaves', b); })();
    assert.ok(first.markdown.includes('\\# Remember') && second.markdown.includes('Cut \\| deep'));
    const st = variant('own-escapes', 'Marta Greaves', (t) => t.replace('{Player-facing notes. Protected — skills never modify.}', '\\# Remember')
      .replace('| 3 (Fatal) | | — |', '| 3 (Fatal) | Cut \\| deep | — |'));
    const res = flush(st, 'Marta Greaves', (() => { const b = blobFor(st, 'Marta Greaves'); b.notes = 'New words.'; b.harm[3][0] = 'Scar'; return b; })());
    assert.deepEqual(res.held, []);
    assert.ok(res.markdown.includes('## Notes\n\nNew words.\n') && res.markdown.includes('| 3 (Fatal) | Scar | — |'), res.markdown);
  });
  it('Notes holding a gm-only block are not rewritten: the player\'s text is handed back (R17)', () => {
    const st = variant('gm-only', 'Marta Greaves', (t) => t.replace('{Player-facing notes. Protected — skills never modify.}', 'Mine.\n\n<!-- gm-only -->\nSECRET\n<!-- /gm-only -->'));
    const md = st.pcNote('Marta Greaves');
    const res = flush(st, 'Marta Greaves', Object.assign(blobFor(st, 'Marta Greaves'), { notes: 'Changed.' }));
    assert.equal(res.markdown, md);
    assert.deepEqual(res.held, [{ field: 'Notes', text: 'Changed.' }]);
    assert.ok(res.skippedFields.includes('notes'));
  });
  it('a hostile blob: unknown words, out-of-range numbers and stray keys write nothing they would not', () => {
    const res = flush(siteFor(), 'Marta Greaves', Object.assign(blobFor(siteFor(), 'Marta Greaves'), { stress: 999, trauma: ['<b>x</b>'], heritage: 'Mars', dots: { hunt: 9 }, __proto__: { coin: 4 } }));
    assert.ok(res.markdown.includes('| Stress | 12 / 12 |'));
    assert.ok(res.markdown.includes('| Trauma | |'));
    assert.ok(res.markdown.includes('**Heritage:** a mining town that is now a crater'));
    assert.ok(res.markdown.includes('| Hunt | 4 |'));
    assert.ok(!res.markdown.includes('<b>'));
  });
  it('a CRLF note keeps its line ends', () => {
    const st = variant('crlf', 'Marta Greaves', (t) => t.replace(/\n/g, '\r\n'));
    const md = st.pcNote('Marta Greaves');
    assert.ok(md.includes('\r\n'));
    const res = flush(st, 'Marta Greaves', Object.assign(blobFor(st, 'Marta Greaves'), { coin: 0 }));
    assert.equal(res.markdown, md.replace('| Coin | 4 |', '| Coin | 0 |'));
  });
  it('a CRLF note: an added line or row takes the note\'s CRLF', () => {
    const st = variant('crlf', 'Marta Greaves', (t) => t.replace(/\n/g, '\r\n'));
    const other = B.playbooks.cutter.friends.find((f) => !['Sawtooth, a physicker', 'Chael, a vicious thug'].includes(f));
    const { md, res } = tapped('Marta Greaves', (b) => { b.abilities.Bodyguard = 1; b.friends[other] = 'rival'; }, st);
    assert.ok(res.markdown.includes(`**Bodyguard:** ${B.playbooks.cutter.abilities.find((a) => a.name === 'Bodyguard').text}\r\n`));
    assert.ok(res.markdown.includes(`| ${other} | Rival |\r\n`));
    assert.ok(res.markdown.split('\r\n').length > md.split('\r\n').length);
  });
});

describe('fitd flush: GM material is never overwritten (R17)', () => {
  it('Notes holding a hidden callout and a picture: a change at the table is handed back, the note kept', () => {
    const st = siteFor('gm', GM_EDITS);
    const md = st.pcNote('Tobin Fell');
    const res = flush(st, 'Tobin Fell', Object.assign(blobFor(st, 'Tobin Fell'), { notes: 'My own words now.' }));
    assert.equal(res.markdown, md);
    assert.ok(md.includes(GM_NOTES));
    assert.deepEqual(res.held, [{ field: 'Notes', text: 'My own words now.' }]);
  });
  it('a look holding a link, a harm cell in italics: held; a plain cell beside it is written', () => {
    const st = variant('shaped', 'Nyra Vale', (t) => t.replace('a grey scarf she will not take off.', 'a grey scarf from [[Coalridge]].')
      .replace('| 1 (Minor) | Bruised ribs | |', '| 1 (Minor) | *Bruised ribs* | |'));
    const md = st.pcNote('Nyra Vale');
    const res = flush(st, 'Nyra Vale', (() => { const b = blobFor(st, 'Nyra Vale'); b.look = 'Tall now.'; b.harm[1] = ['Healed', 'Sprained wrist']; return b; })());
    assert.deepEqual(res.held.map((h) => h.field).sort(), ['Harm 1', 'Look']);
    assert.ok(res.held.some((h) => h.text === 'Tall now.'));
    assert.deepEqual(diff(md, res.markdown), { removed: ['| 1 (Minor) | *Bruised ribs* | |'], added: ['| 1 (Minor) | *Bruised ribs* | Sprained wrist |'] });
    assert.ok(res.skippedFields.includes('look') && res.skippedFields.includes('harm'));
  });
  it('a value with no place is kept for a retry, and a retry writes only the fields named', () => {
    const st = variant('no-coin', 'Marta Greaves', (t) => t.replace('| Coin | 4 |\n', ''));
    const md = st.pcNote('Marta Greaves');
    const first = flush(st, 'Marta Greaves', Object.assign(blobFor(st, 'Marta Greaves'), { coin: 2, stress: 5 }));
    assert.deepEqual(first.skippedFields, ['coin']);
    const retry = flush(siteFor(), 'Marta Greaves', Object.assign(blobFor(siteFor(), 'Marta Greaves'), { coin: 2, stress: 5 }), { only: ['coin'] });
    assert.deepEqual(diff(TEXT('Marta Greaves'), retry.markdown), { removed: ['| Coin | 4 |'], added: ['| Coin | 2 |'] });
    assert.ok(md.includes('| Stress | 2 / 9 |'));
  });
});
