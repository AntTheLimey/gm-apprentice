const { describe, it } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { parseNote } = require('../../../lib/frontmatter');
const { extractSections } = require('../../../lib/processor');
const { parsePc, readPc } = require('../../../lib/templates/fitd/parse');
const { projectClock, healingClock, clockId } = require('../../../lib/templates/fitd/clocks');

const PCS = path.join(__dirname, '../../fixtures/fitd-vault/Characters/PCs');
const note = (name) => {
  const n = parseNote(fs.readFileSync(path.join(PCS, `${name}.md`), 'utf8').replace(/\r\n/g, '\n'));
  return { fm: n.data, sections: extractSections(n.content) };
};
const parsed = (name) => { const n = note(name); return parsePc(n.fm, n.sections); };
const harm = (h3, h2a, h2b, h1a, h1b) => ({ 3: [h3], 2: [h2a, h2b], 1: [h1a, h1b] });
const dots = (list) => {
  const names = ['hunt', 'study', 'survey', 'tinker', 'finesse', 'prowl', 'skirmish', 'wreck', 'attune', 'command', 'consort', 'sway'];
  return Object.fromEntries(names.map((n, i) => [n, list[i]]));
};

describe('parsePc on the fixture scoundrels', () => {
  it('Marta Greaves, a Veteran pick included', () => {
    assert.deepStrictEqual(parsed('Marta Greaves'), {
      playbook: 'cutter', alias: 'Hob',
      look: 'Broad, close-cropped grey hair, a coat with the regimental buttons cut off.',
      heritage: 'Skovlan', heritageDetail: 'a mining town that is now a crater',
      background: 'Military', backgroundDetail: 'Unity War, on the losing side',
      vice: 'Obligation', viceDetail: 'sends coin to her brother’s widow in Coalridge',
      stress: 2, trauma: ['Cold'], harm: harm('', '', '', '', ''), healing: 0,
      armor: { armor: true, heavy: false, special: false },
      abilities: { Battleborn: 1, Veteran: 1 },
      veteran: [{ from: 'lurk', name: 'Ambush' }],
      friends: { 'Sawtooth, a physicker': 'friend', 'Chael, a vicious thug': 'rival' },
      dots: dots([1, 0, 0, 0, 0, 0, 2, 1, 0, 2, 1, 0]),
      xp: { playbook: 6, insight: 1, prowess: 3, resolve: 2 },
      coin: 4, stash: 9, projects: [], notes: '',
    });
  });

  it('Nyra Vale, a project clock and an unparseable project row', () => {
    assert.deepStrictEqual(parsed('Nyra Vale'), {
      playbook: 'lurk', alias: 'Ash',
      look: 'Small, soot in the creases of her knuckles that never washes out, a grey scarf she will not take off.',
      heritage: 'Akoros', heritageDetail: 'born in Charhollow, five to a room',
      background: 'Labor', backgroundDetail: 'chimney sweep, then roof-runner',
      vice: 'Gambling', viceDetail: 'Spogg’s dice cellar under the Silkshore fish market',
      stress: 4, trauma: ['Paranoid'], harm: harm('', '', '', 'Bruised ribs', ''), healing: 0,
      armor: { armor: false, heavy: false, special: false },
      abilities: { Infiltrator: 1, Ambush: 1 },
      veteran: [],
      friends: { 'Telda, a beggar': 'friend', 'Darmot, a bluecoat': 'rival' },
      dots: dots([0, 1, 1, 1, 2, 3, 0, 0, 0, 0, 0, 0]),
      xp: { playbook: 3, insight: 2, prowess: 4, resolve: 1 },
      coin: 2, stash: 6,
      projects: [
        { kind: 'project', id: 'map-the-bell-tower-s-hidden-stair', label: 'Map the bell tower’s hidden stair', size: 8, filled: 3 },
        { text: 'Learn the Old Tongue | ongoing' },
      ],
      notes: '',
    });
  });

  it('Tobin Fell, harm and a part-filled healing clock', () => {
    assert.deepStrictEqual(parsed('Tobin Fell'), {
      playbook: 'whisper', alias: 'Inkwell',
      look: 'Tall, ink on his cuffs, speaks to empty corners and apologises to them.',
      heritage: 'Severos', heritageDetail: 'a horse-lord family that sent him away to study',
      background: 'Academic', backgroundDetail: 'failed out of Charterhall',
      vice: 'Faith', viceDetail: 'the Church of Ecstasy chapel on Lantern Row',
      stress: 6, trauma: [], harm: harm('', 'Spirit-burned hand', '', 'Shaken', ''), healing: 2,
      armor: { armor: false, heavy: false, special: true },
      abilities: { Compel: 1 },
      veteran: [],
      friends: { 'Quellyn, a witch': 'friend', 'Flint, a spirit trafficker': 'rival' },
      dots: dots([0, 2, 0, 0, 0, 1, 0, 0, 2, 1, 0, 1]),
      xp: { playbook: 5, insight: 3, prowess: 0, resolve: 4 },
      coin: 1, stash: 3,
      projects: [{ kind: 'project', id: 'bind-the-bellweather-ghost', label: 'Bind the Bellweather ghost', size: 6, filled: 2 }],
      notes: '',
    });
  });

  it('reads the crew name and leaves nothing over on a fixture note', () => {
    const n = note('Marta Greaves');
    const read = readPc(n.fm, n.sections);
    assert.strictEqual(read.crew, 'The Silk Lanterns');
    assert.deepStrictEqual(read.left, []);
  });
});

describe('parsePc reads what it can and leaves the rest', () => {
  const sections = (md) => extractSections(md);
  const read = (md) => readPc({ type: 'pc' }, sections(md));

  it('counts a Veteran line per filled circle and keeps each pick in its slot', () => {
    const r = read('## Stat Sheet\n\n**Playbook:** Cutter\n\n## Special Abilities\n\n**Veteran:**\n\n**Veteran:**\n\n**Ambush** (Veteran, Lurk):\n\n**Compel** (Veteran, Whisper):\n');
    assert.strictEqual(r.model.abilities.Veteran, 2);
    assert.deepStrictEqual(r.model.veteran, [{ from: 'lurk', name: 'Ambush' }, { from: 'whisper', name: 'Compel' }]);
    assert.deepStrictEqual(r.left, []);
  });

  it('keeps an ability worded unlike the playbook as the GM wrote it, its circle filled', () => {
    const r = read('## Stat Sheet\n\n**Playbook:** Cutter\n\n## Special Abilities\n\n**Mule:** I carry the whole crew\n');
    assert.deepStrictEqual(r.model.abilities, { Mule: 1 });
    assert.ok(r.left.some((l) => l.html.includes('I carry the whole crew')));
  });

  it('keeps an ability the playbook has not got, as written', () => {
    const r = read('## Stat Sheet\n\n**Playbook:** Cutter\n\n## Special Abilities\n\n**Ghost Mind:** You see ghosts.\n');
    assert.deepStrictEqual(r.model.abilities, {});
    assert.ok(r.left.some((l) => l.html.includes('Ghost Mind')));
  });

  it('splits a heritage choice from its detail, and keeps an unknown one whole as the detail', () => {
    const r = read('## Stat Sheet\n\n**Playbook:** Cutter\n\n## Background\n\n**Heritage:** Marrow Coast\n\n**Vice & Purveyor:** Weird — the bone chapel\n');
    assert.strictEqual(r.model.heritage, null);
    assert.strictEqual(r.model.heritageDetail, 'Marrow Coast');
    assert.strictEqual(r.model.vice, 'Weird');
    assert.strictEqual(r.model.viceDetail, 'the bone chapel');
  });

  it('keeps a project row it cannot read as a clock as text, cells joined', () => {
    const r = read('## Stat Sheet\n\n**Playbook:** Cutter\n\n## Long-Term Projects\n\n| Project | Clock | Progress |\n|---|---|---|\n| Dig | 8 | 9 |\n| | 8 | |\n');
    assert.deepStrictEqual(r.model.projects, [{ text: 'Dig | 8 | 9' }]);
  });

  it('a friend not on the playbook list keeps its mark', () => {
    const r = read('## Stat Sheet\n\n**Playbook:** Cutter\n\n## Friends & Rivals\n\n| NPC | Relationship |\n|---|---|\n| Old Bess | Friend |\n| | Friend / Rival |\n');
    assert.deepStrictEqual(r.model.friends, { 'Old Bess': 'friend' });
    assert.deepStrictEqual(r.left, []);
  });

  it('notes holding a picture or a link: the text box has the words, and the notes show under the sheet as written', () => {
    const r = read('## Stat Sheet\n\n**Playbook:** Cutter\n\n## Notes\n\n![](map.png)\n\n[Route](https://example.com/route)\n');
    assert.strictEqual(r.model.notes, 'Route');
    const notes = r.left.find((x) => /notes/i.test(x.title));
    assert.ok(notes && /<img/.test(notes.html) && /href="https:\/\/example\.com\/route"/.test(notes.html), JSON.stringify(r.left));
    assert.ok(!read('## Stat Sheet\n\n## Notes\n\nOwes Bess.\n').left.some((x) => /notes/i.test(x.title)), 'plain notes stay in the box only');
  });
  it('reads the player\'s notes as text and drops the template\'s placeholder', () => {
    assert.strictEqual(read('## Stat Sheet\n\n**Playbook:** Cutter\n\n## Notes\n\nOwes Bess.\n\n- a debt\n').model.notes, 'Owes Bess.\n- a debt');
    assert.strictEqual(read('## Stat Sheet\n\n## Notes\n\n{Player-facing notes. Protected — skills never modify.}\n').model.notes, '');
  });

  it('an unknown playbook is null', () => {
    assert.strictEqual(read('## Stat Sheet\n\n**Playbook:** {Playbook name}\n').model.playbook, null);
    assert.strictEqual(read('## Stat Sheet\n\n**Playbook:** Ghost\n').model.playbook, null);
  });
});

describe('clocks', () => {
  it('carry their kind, an id from the label, size and filled', () => {
    assert.strictEqual(clockId('Map the bell tower’s hidden stair'), 'map-the-bell-tower-s-hidden-stair');
    assert.deepStrictEqual(projectClock('Dig', 8, 2), { kind: 'project', id: 'dig', label: 'Dig', size: 8, filled: 2 });
    assert.deepStrictEqual(healingClock(3), { kind: 'healing', id: 'healing', label: 'Healing', size: 4, filled: 3 });
  });
});
