// The Blades scoundrel write-back (#1064 Task 10): what a player tapped live, put into their note at wrap-up. Each
// live field goes to its own line or cell and nothing else in the note changes (a byte compare outside it); a value
// the note already holds writes nothing; load, items in use, the bandolier and the alchemicals are never written.
const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { applyFitDFlush, noteSections } = require('../../lib/flush/fitd-writeback');
const { readPc, isFitDConsumedTitle } = require('../../lib/templates/fitd/parse');
const { blades } = require('../../lib/templates/fitd/data');
const { pcState } = require('../../js/fitd-sheet.js');
const { blobOf } = require('../../js/fitd-live.js');

const PCS = path.join(__dirname, '..', 'fixtures', 'fitd-vault', 'Characters', 'PCs');
const TEXT = (name) => fs.readFileSync(path.join(PCS, `${name}.md`), 'utf8').replace(/\r\n/g, '\n');
const modelOf = (md) => { const { fm, sections } = noteSections(md, isFitDConsumedTitle); return readPc(fm, sections).model; };
// The blob a page saves for the note as it stands: the note's own state, nothing tapped.
const blobFor = (md) => blobOf(pcState(modelOf(md)));
const B = blades();

// The lines that differ: [before, after] pairs, in order (a line added or removed has null on its other side).
function diff(a, b) {
  const x = a.split('\n'), y = b.split('\n');
  let s = 0;
  while (s < x.length && s < y.length && x[s] === y[s]) s++;
  let ex = x.length, ey = y.length;
  while (ex > s && ey > s && x[ex - 1] === y[ey - 1]) { ex--; ey--; }
  return { removed: x.slice(s, ex), added: y.slice(s, ey) };
}

// One tap: the note's blob with `change` applied, flushed. The lines that changed must be exactly these.
function tapped(name, change, md = TEXT(name)) {
  const blob = blobFor(md);
  change(blob);
  return { md, res: applyFitDFlush(md, blob) };
}
function expectOnly(name, change, removed, added, md) {
  const { md: before, res } = tapped(name, change, md);
  assert.deepEqual(diff(before, res.markdown), { removed, added });
  assert.ok(res.changes.length >= 1, 'a change is reported');
  return res;
}

describe('fitd flush: a note its own blob matches', () => {
  for (const name of ['Marta Greaves', 'Nyra Vale', 'Tobin Fell']) {
    it(`${name}: nothing written, nothing named`, () => {
      const md = TEXT(name);
      const res = applyFitDFlush(md, blobFor(md));
      assert.equal(res.markdown, md);
      assert.deepEqual(res.changes, []);
      assert.deepEqual(res.skipped, []);
    });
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
  it('a missing alias line goes under the Playbook line', () => {
    const full = TEXT('Marta Greaves');
    const md = full.replace('**Alias:** Hob\n\n', '');
    const { res } = tapped('Marta Greaves', (b) => { b.alias = 'Hob'; }, md);
    assert.equal(res.markdown, full);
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
  it('a project the note no longer has is named, never added back; the unreadable row is left as it is', () => {
    const md = TEXT('Nyra Vale');
    const blob = blobFor(md);
    blob.projects.push({ kind: 'project', id: 'forge-papers', label: 'Forge papers', size: 6, filled: 2 });
    const res = applyFitDFlush(md, blob);
    assert.equal(res.markdown, md);
    assert.ok(res.skipped.some((s) => /Forge papers/.test(s) && /not in the note/.test(s)), res.skipped.join('; '));
    assert.ok(md.includes('| Learn the Old Tongue | ongoing | |'));
  });
});

describe('fitd flush: special abilities and Veteran picks', () => {
  const cutter = B.playbooks.cutter;
  const text = (name) => cutter.abilities.find((a) => a.name === name).text;
  it('an ability taken live writes its line, with the data\'s text', () => {
    const md = TEXT('Marta Greaves');
    const { res } = tapped('Marta Greaves', (b) => { b.abilities.Bodyguard = 1; });
    assert.equal(res.markdown, md.replace('+1d.\n', `+1d.\n\n**Bodyguard:** ${text('Bodyguard')}\n`));
  });
  it('an ability removed live removes its line', () => {
    const md = TEXT('Marta Greaves');
    const { res } = tapped('Marta Greaves', (b) => { delete b.abilities.Battleborn; });
    assert.ok(!res.markdown.includes('**Battleborn:**'));
    assert.equal(res.markdown, md.replace(`**Battleborn:** ${text('Battleborn')}\n\n`, ''));
  });
  it('a Veteran pick writes its line, and a dropped one removes it', () => {
    const lurk = B.playbooks.lurk.abilities.find((a) => a.name === 'Infiltrator');
    const md = TEXT('Marta Greaves');
    const { res } = tapped('Marta Greaves', (b) => { b.abilities.Veteran = 2; b.veteran = [b.veteran[0], { from: 'lurk', name: 'Infiltrator' }]; });
    assert.equal(res.markdown, md.replace('+1d.\n', `+1d.\n\n**Veteran:** ${text('Veteran')}\n\n**Infiltrator** (Veteran, Lurk): ${lurk.text}\n`));
    const dropped = applyFitDFlush(md, Object.assign(blobFor(md), { veteran: [] }));
    assert.ok(!dropped.markdown.includes('Ambush'));
    assert.deepEqual(diff(md, dropped.markdown).added, []);
    assert.ok(dropped.changes.some((c) => /Ambush/.test(c.text)));
  });
  it('a pick the data does not know is never written', () => {
    const md = TEXT('Marta Greaves');
    const res = applyFitDFlush(md, Object.assign(blobFor(md), { abilities: { Battleborn: 1, Veteran: 2 }, veteran: [{ from: 'lurk', name: 'Ambush' }, { from: 'lurk', name: 'Made up' }] }));
    assert.ok(!res.markdown.includes('Made up'));
  });
  it('a line the GM wrote that the data does not know is never removed', () => {
    const md = TEXT('Marta Greaves').replace('## Special Abilities\n\n', '## Special Abilities\n\n**Old Wound:** aches in the rain.\n\n');
    const { res } = tapped('Marta Greaves', (b) => { b.abilities = {}; b.veteran = []; }, md);
    assert.ok(res.markdown.includes('**Old Wound:** aches in the rain.'));
    assert.ok(!res.markdown.includes('**Battleborn:**') && !res.markdown.includes('**Veteran:**') && !res.markdown.includes('Ambush'));
  });
});

describe('fitd flush: what is never written', () => {
  it('load, items in use, bandolier and alchemicals', () => {
    const md = TEXT('Marta Greaves');
    const res = applyFitDFlush(md, Object.assign(blobFor(md), { load: 'heavy', used: { 'pb:Fine fighting weapon': 2 }, bandolier: [2, 1], alch: ['Alcahest'] }));
    assert.equal(res.markdown, md);
    assert.deepEqual(res.changes, []);
  });
  it('Notes: written when the player changed them; GM Notes never', () => {
    const md = TEXT('Marta Greaves');
    const res = applyFitDFlush(md, Object.assign(blobFor(md), { notes: 'Owes Lark a knife.\n## GM Notes\nnot a heading' }));
    const d = diff(md, res.markdown);
    assert.deepEqual(d.removed, ['{Player-facing notes. Protected — skills never modify.}']);
    assert.deepEqual(d.added, ['Owes Lark a knife.', '\\## GM Notes', 'not a heading']);
    assert.ok(res.markdown.endsWith('## GM Notes\n\n{Keeper-only notes. Protected — skills never modify.}\n'));
  });
  it('Notes holding a gm-only block are not rewritten', () => {
    const md = TEXT('Marta Greaves').replace('{Player-facing notes. Protected — skills never modify.}', 'Mine.\n\n<!-- gm-only -->\nSECRET\n<!-- /gm-only -->');
    const res = applyFitDFlush(md, Object.assign(blobFor(md), { notes: 'Changed.' }));
    assert.equal(res.markdown, md);
    assert.ok(res.skipped.some((s) => /notes/.test(s)));
  });
  it('a hostile blob: unknown words, out-of-range numbers and stray keys write nothing they would not', () => {
    const md = TEXT('Marta Greaves');
    const res = applyFitDFlush(md, Object.assign(blobFor(md), { stress: 999, trauma: ['<b>x</b>'], heritage: 'Mars', dots: { hunt: 9 }, __proto__: { coin: 4 } }));
    assert.ok(res.markdown.includes('| Stress | 12 / 12 |'));
    assert.ok(res.markdown.includes('| Trauma | |'));
    assert.ok(res.markdown.includes('**Heritage:** a mining town that is now a crater'));
    assert.ok(res.markdown.includes('| Hunt | 4 |'));
    assert.ok(!res.markdown.includes('<b>'));
  });
  it('a CRLF note keeps its line ends', () => {
    const md = TEXT('Marta Greaves').replace(/\n/g, '\r\n');
    const res = applyFitDFlush(md, Object.assign(blobFor(md), { coin: 0 }));
    assert.equal(res.markdown, md.replace('| Coin | 4 |', '| Coin | 0 |'));
  });
});
