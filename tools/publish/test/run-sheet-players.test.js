'use strict';
// The players' view (plan 5b Task 6): `forPlayers` builds, from the model and the state, the only thing the
// players' window is ever sent. It is a whitelist: these tests pin its keys as well as its words.
const { describe, it, after } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { readRunSheet } = require('../lib/run-sheet/read');
const RS = require('../lib/run-sheet/web/state');
const M = require('../lib/run-sheet/web/fight-math');
const { forPlayers } = require('../lib/run-sheet/players');
const { keeperPictures } = require('../lib/run-sheet/keeper-pictures');
const { buildIndex } = require('../lib/run-sheet/notes');

const FIXTURE = path.join(__dirname, 'fixtures', 'run-sheet-players');
const PLAN = 'Chapters/Chapter 1/Sessions/Session 03/Session 03 - Next - Plan.md';
const ADA = 'Characters/PCs/Ada Moss.md';
const BEN = 'Characters/PCs/Ben Hart.md';
const GILT = 'Characters/NPCs/Masked Gilt.md';
const ABBOT = 'Characters/NPCs/Hidden Abbot.md';
const QUIET = 'Characters/NPCs/Quiet Dead.md';
const VENN = 'Characters/NPCs/Brother Venn.md';
const WOLF = 'Creatures/Frost Wolf.md';
const MEPHIT = 'Creatures/Ice Mephit.md';
const GATE = 'Locations/The Gate.md';
const MAP = 'Documents/Map of the Gate.md';
const GM_MAP = 'Documents/Map of the Gate (GM).md';
const model = readRunSheet(FIXTURE, PLAN, { party: [ADA, BEN] });
const FIGHT = model.beats.find((b) => b.title === 'Ashfall Reckoning');
const HUB = model.beats.find((b) => b.spots.length > 1);
const [SPOT1, SPOT2] = HUB.spots.map((s) => s.key);
const clone = (o) => JSON.parse(JSON.stringify(o));

const made = [];
after(() => { for (const d of made) fs.rmSync(d, { recursive: true, force: true }); });
// A copy of the fixture with one note's text changed, read again.
function reread(rel, edit) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rs-players-view-'));
  made.push(dir);
  fs.cpSync(FIXTURE, dir, { recursive: true });
  const file = path.join(dir, ...rel.split('/'));
  fs.writeFileSync(file, edit(fs.readFileSync(file, 'utf8')));
  return readRunSheet(dir, PLAN, { party: [ADA, BEN] });
}

const picId = (p) => crypto.createHash('sha256').update(p).digest('hex').slice(0, 20);
const pic = (p) => `/players/pic/${picId(p)}`;
const view = (s, m = model) => forPlayers(m, s, { withheldWords: m.withheldWords, campaign: m.campaign, picId });

let n = 0;
const T0 = Date.parse('2026-11-20T19:00:00.000Z');
const now = () => new Date(T0 + (++n) * 60000).toISOString();
const fresh = () => RS.emptyState({ stateId: 's', session: 'x', plan: PLAN });
const act = (s, a) => RS.reduce(s, { id: `a${++n}`, ...a }, now());
const move = (s, pc, beat, spot) => act(s, { type: 'move', pc, to: { beat: beat.key, spot: spot || null, title: beat.title } });
// A fight on the beat as the page starts one; `bench` names notes whose rows start unticked.
const fightAt = (s, beat, { m = model, bench = [] } = {}) => {
  const id = `f${++n}`;
  const b = M.rowsForFight({ model: m, derived: RS.derive(m, s), state: s, beatKey: beat.key, idBase: id });
  const rows = b.rows.map((r) => (bench.some(([note, copy]) => r.note === note && (copy === undefined || r.copy === copy)) ? { ...r, in: false } : r));
  return RS.reduce(s, { id, type: 'fightStart', beat: beat.key, title: beat.title, groups: b.groups, rows, thresholds: b.thresholds }, now());
};
const F = (s, a) => act(s, { fight: s.fight.id, ...a });
const rowOf = (s, note, copy = 1) => s.fight.rows.find((r) => r.note === note && (r.kind === 'pc' || r.copy === copy));
// Ben at the fight, the fight started
const benFight = (opts) => fightAt(move(fresh(), BEN, FIGHT), FIGHT, opts);
const orderNames = (v, i = 0) => v.panels[i].order.rows.map((r) => r.name);
const orderRow = (v, name) => v.panels[0].order.rows.find((r) => r.name === name);
const keys = (o) => Object.keys(o).sort();

describe('the players\' view', () => {
  it('is a whitelist: these keys and no others', () => {
    let s = benFight();
    s = act(s, { type: 'show', group: FIGHT.key, note: GILT, on: true });
    const v = view(s);
    assert.deepEqual(keys(v), ['campaign', 'layout', 'panels']);
    assert.equal(v.campaign, 'The Test Campaign');
    assert.equal(v.layout, 'n1');
    const p = v.panels[0];
    assert.deepEqual(keys(p), ['backdrop', 'caption', 'id', 'order', 'pcs', 'people']);
    assert.equal(p.id, 'p1');
    for (const x of p.pcs.concat(p.people)) assert.deepEqual(keys(x), ['name', 'pic']);
    // #897 b changed this on purpose: the order carries its heading before the first round, in the system's words
    assert.deepEqual(keys(p.order), ['paused', 'round', 'rows', 'title']);
  });

  // #951: a picture the model offers goes behind a panel with nobody placed, with no caption; one it does not offer, never
  it('a picture the model offers is a backdrop, uncaptioned; a Keeper plate shows nothing', () => {
    const pic = '_attachments/scenes/camp-player.jpg';
    const m = { ...model, showablePics: [pic] };
    const s = RS.reduce(RS.emptyState({ stateId: 's', session: 'x', plan: PLAN }), { id: 'p1', type: 'backdrop', group: FIGHT.key, note: pic }, '2026-11-20T19:00:00.000Z');
    const ids = [];
    const v = forPlayers(m, s, { picId: (p) => { ids.push(p); return 'id1'; }, keeper: { has: () => false } });
    assert.equal(v.panels.length, 1);
    assert.equal(v.panels[0].backdrop, '/players/pic/id1');
    assert.equal(v.panels[0].caption, null);
    assert.ok(ids.includes(pic));
    const keeper = RS.reduce(s, { id: 'p2', type: 'backdrop', group: FIGHT.key, note: '_attachments/scenes/camp-keeper.jpg' }, '2026-11-20T19:01:00.000Z');
    assert.equal(forPlayers(m, keeper, { picId: () => 'id2', keeper: { has: (p) => p === '_attachments/scenes/camp-keeper.jpg' } }).panels[0].backdrop, null);
  });

  // Task 8 (Stage): the GM's hand-picked pictures, the Keeper's plates, the sizes
  describe('picked pictures and the Keeper', () => {
    const keeper = keeperPictures({ notes: buildIndex(FIXTURE), shown: model.showableMaps });
    const back = (note, m = model, k = keeper) => {
      const s = RS.reduce(RS.emptyState({ stateId: 's', session: 'x', plan: PLAN }), { id: 'p1', type: 'backdrop', group: FIGHT.key, note }, '2026-11-20T19:00:00.000Z');
      return forPlayers(m, s, { picId, keeper: k }).panels[0];
    };
    it('a hand-picked player picture shows as overlay and backdrop', () => {
      const p = back('_attachments/gate-map.png');
      assert.deepEqual([p.backdrop, p.caption], [pic('_attachments/gate-map.png'), null]);
      const q = back('_attachments/ada.png', { ...model, showablePics: [] });
      assert.equal(q.backdrop, pic('_attachments/ada.png'), 'not on the offered list: still the GM\'s pick');
      assert.ok(keeper.has('_attachments/gate-gm-secret.png'));
      assert.ok(!keeper.has('_attachments/gate-map.png'), 'the players\' map shows its plate');
    });
    it('a Keeper plate is refused as overlay and as backdrop', () => {
      const secret = '_attachments/gate-gm-secret.png';
      for (const m of [model, { ...model, showablePics: [secret] }]) {
        const p = back(secret, m);
        assert.equal(p.backdrop, null);
        assert.ok(!JSON.stringify(p).includes(picId(secret)));
      }
    });
    it('the player half of a map pair shows, the Keeper half does not', () => {
      assert.equal(back('_attachments/gate-map.png').backdrop, pic('_attachments/gate-map.png'));
      assert.equal(back('_attachments/gate-gm-secret.png').backdrop, null);
    });
    it('with no keeper set at all, no picked picture goes up', () => {
      const s = RS.reduce(RS.emptyState({ stateId: 's', session: 'x', plan: PLAN }), { id: 'p1', type: 'backdrop', group: FIGHT.key, note: '_attachments/gate-map.png' }, '2026-11-20T19:00:00.000Z');
      assert.equal(forPlayers(model, s, { picId }).panels[0].backdrop, null);
    });
    it('a picture only Keeper notes embed is refused as a backdrop; reverse cases show', () => {
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rs-players-keeper-'));
      made.push(dir);
      fs.mkdirSync(path.join(dir, '_attachments'));
      const write = (rel, text) => { fs.mkdirSync(path.join(dir, path.dirname(rel)), { recursive: true }); fs.writeFileSync(path.join(dir, rel), text); };
      for (const n of ['ref-only', 'npc-only', 'both', 'scene-only']) fs.writeFileSync(path.join(dir, '_attachments', `${n}.png`), 'x');
      write('Notes/Ref.md', '---\ntype: reference\n---\n\n![[ref-only.png]] ![[both.png]]\n');
      write('NPCs/Villain.md', '---\ntype: npc\nwithheld: true\n---\n\n![[npc-only.png]]\n');
      write('Locations/Docks.md', '---\ntype: location\n---\n\n![[both.png]]\n');
      write('Scenes/S.md', '---\ntype: scene\npublished: false\n---\n\n![[scene-only.png]]\n');
      const k = keeperPictures({ notes: buildIndex(dir), shown: [] });
      for (const n of ['ref-only', 'npc-only']) {
        const p = back(`_attachments/${n}.png`, model, k);
        assert.deepEqual([p.backdrop, p.caption], [null, null], n);
        assert.ok(!JSON.stringify(p).includes(picId(`_attachments/${n}.png`)), n);
      }
      for (const n of ['both', 'scene-only']) assert.equal(back(`_attachments/${n}.png`, model, k).backdrop, pic(`_attachments/${n}.png`), n);
    });
    it('a Plan-only picture shows when the model offers it, and is refused when it does not', () => {
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rs-players-offered-'));
      made.push(dir);
      fs.mkdirSync(path.join(dir, '_attachments'));
      fs.mkdirSync(path.join(dir, 'Plans'));
      for (const n of ['offered', 'plain']) fs.writeFileSync(path.join(dir, '_attachments', `${n}.png`), 'x');
      fs.writeFileSync(path.join(dir, 'Plans', 'P.md'), '---\ntype: plan\n---\n\n![[offered.png]] ![[plain.png]]\n');
      const idx = buildIndex(dir);
      const k = keeperPictures({ notes: idx, shown: [], offered: ['_attachments/offered.png'] });
      assert.equal(back('_attachments/offered.png', { ...model, showablePics: ['_attachments/offered.png'] }, k).backdrop, pic('_attachments/offered.png'));
      assert.equal(back('_attachments/plain.png', model, k).backdrop, null);
    });
    it('a withheld NPC\'s portrait named as a backdrop is refused; a withheld place\'s still shows', () => {
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rs-players-withheld-'));
      made.push(dir);
      fs.mkdirSync(path.join(dir, '_attachments'));
      fs.mkdirSync(path.join(dir, 'NPCs'));
      fs.mkdirSync(path.join(dir, 'Locations'));
      for (const n of ['npc', 'place']) fs.writeFileSync(path.join(dir, '_attachments', `${n}.png`), 'x');
      fs.writeFileSync(path.join(dir, 'NPCs', 'N.md'), '---\ntype: npc\nwithheld: true\nportrait: npc.png\n---\n\nHim.\n');
      fs.writeFileSync(path.join(dir, 'Locations', 'L.md'), '---\ntype: location\nwithheld: true\nportrait: place.png\n---\n\nIt.\n');
      const k = keeperPictures({ notes: buildIndex(dir), shown: [] });
      assert.equal(back('_attachments/npc.png', model, k).backdrop, null);
      assert.equal(back('_attachments/place.png', model, k).backdrop, pic('_attachments/place.png'));
    });
    it('every spelling of a picture path is one identity: ./, .., a missing file', () => {
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rs-players-canon-'));
      made.push(dir);
      fs.mkdirSync(path.join(dir, 'Pictures'));
      fs.mkdirSync(path.join(dir, 'Notes'));
      fs.writeFileSync(path.join(dir, 'Pictures', 'plate.png'), 'x');
      fs.writeFileSync(path.join(dir, 'Pictures', 'free.png'), 'x');
      fs.writeFileSync(path.join(dir, 'Notes', 'Ref.md'), '---\ntype: reference\n---\n\n![[Pictures/plate.png]]\n');
      const idx = buildIndex(dir);
      const k = keeperPictures({ notes: idx, shown: [] });
      const s = (note) => RS.reduce(RS.emptyState({ stateId: 's', session: 'x', plan: PLAN }), { id: 'p1', type: 'backdrop', group: FIGHT.key, note }, '2026-11-20T19:00:00.000Z');
      const got = (note) => forPlayers(model, s(note), { picId, keeper: k, picture: (p) => idx.picture(p) }).panels[0].backdrop;
      assert.equal(got('Pictures/plate.png'), null);
      assert.equal(got('./Pictures/plate.png'), null, 'the ./ spelling is the same file');
      assert.equal(got('Pictures/../Pictures/plate.png'), null);
      assert.equal(got('../outside.png'), null, 'an escape');
      assert.equal(got('Pictures/missing.png'), null, 'a missing file');
      assert.equal(got('./Pictures/free.png'), pic('Pictures/free.png'), 'the free picture shows, as its one identity');
    });
    it('_meta pictures are refused', () => {
      assert.equal(back('_meta/site/banner.png').backdrop, null);
      assert.equal(back('Notes/_Meta/x.jpg').backdrop, null);
    });
    it('a withheld place\'s portrait still shows as a backdrop when the GM puts it up, caption hidden', () => {
      const m = clone(model);
      m.notes[GATE].withheld = true;
      const p = back(GATE, m);
      assert.deepEqual([p.backdrop, p.caption], [pic(m.notes[GATE].portrait), null]);
    });
  });

  // #897 b: GURPS and CoC roll no initiative; the heading before round 1 is the system's own
  it('the order\'s heading before round 1 is the system\'s: Roll initiative, or the turn order by Basic Speed or DEX', () => {
    const { systemFor } = require('../lib/run-sheet/systems');
    const s = benFight();
    assert.equal(view(s).panels[0].order.title, 'Roll initiative');
    for (const [id, want] of [['dnd-5e-2024', 'Roll initiative'], ['gurps-4e', 'Turn order by Basic Speed'], ['coc-7e', 'Turn order by DEX']]) {
      const m = { ...model, rules: systemFor(id).describe() };
      assert.equal(view(s, m).panels[0].order.title, want, id);
      const { renderPlayers } = require('../lib/run-sheet/web/players/render');
      assert.ok(renderPlayers(view(s, m)).includes(`class="rd">${want}</h2>`), `${id}: drawn`);
    }
  });

  // #897 b changed this on purpose: a foe's row has its wound in words, its statuses, a picture once seen and whether
  // it goes by its unseen word; never a number (its ini is null), never hp
  it('foe rows carry a wound in words and statuses, never a number; foe and Lair rows have no hp key', () => {
    const v = view(benFight());
    const rows = v.panels[0].order.rows;
    const foes = rows.filter((r) => !('hp' in r));
    assert.ok(foes.length >= 8, 'every ticked foe and the Lair row');
    for (const r of foes) {
      assert.deepEqual(keys(r), ['current', 'hidden', 'ini', 'lair', 'name', 'next', 'out', 'pic', 'statuses', 'wound']);
      assert.strictEqual(r.ini, null);
    }
    const lair = rows.find((r) => r.lair);
    assert.ok(lair && !('hp' in lair) && lair.wound === null);
    assert.ok(foes.filter((r) => !r.lair && r.wound).every((r) => ['Unhurt', 'Hurt', 'Badly hurt', 'Down'][r.wound.level] === r.wound.text));
  });

  it('PC and ally rows carry HP and statuses', () => {
    let s = benFight();
    s = F(s, { type: 'hp', row: rowOf(s, BEN).id, entry: '-3' });
    s = F(s, { type: 'hp', row: rowOf(s, BEN).id, entry: 't5' });
    s = F(s, { type: 'status', row: rowOf(s, BEN).id, add: 'Prone' });
    s = F(s, { type: 'exhaustion', row: rowOf(s, BEN).id, level: 2 });
    s = F(s, { type: 'concentrating', row: rowOf(s, BEN).id, on: true });
    const venn = rowOf(s, VENN);
    s = F(s, { type: 'hp', row: venn.id, entry: `-${Math.ceil(venn.max / 2) + 1}` });
    const v = view(s);
    const ben = orderRow(v, 'Ben');
    // #897 b changed this on purpose: the table's cells (D&D: HP with its bar, AC), flags, tags, the PC's picture
    assert.deepEqual(keys(ben), ['cols', 'current', 'flags', 'hp', 'ini', 'lair', 'name', 'next', 'out', 'pic', 'statuses', 'tags']);
    assert.deepEqual(ben.cols.map((c) => [c.label, c.now, c.max]), [['HP', 17, 20], ['AC', ben.cols[1].now, undefined]]);
    assert.equal(ben.hp, '17/20 +5');
    // the temporary HP rides in the HP cell and shows beside the ordinary HP (CodeRabbit #908)
    assert.strictEqual(ben.cols[0].temp, 5);
    const { renderPlayers: rp } = require('../lib/run-sheet/web/players/render');
    assert.match(rp(v), /17<span class="of">\/20<\/span><span class="tmp">\+5<\/span>/);
    assert.deepEqual(ben.statuses, ['Prone', 'Exhaustion 2', 'Concentrating']);
    const ally = orderRow(v, 'Brother Venn');
    assert.ok(ally, 'an ally is named');
    assert.match(ally.hp, /^\d+\/\d+$/);
    assert.deepEqual(ally.statuses, ['Bloodied']);
  });

  it('an ally of a system with no Bloodied word shows none (CoC, GURPS): the same fight, the word given up', () => {
    let s = benFight();
    const venn = rowOf(s, VENN);
    s = F(s, { type: 'hp', row: venn.id, entry: `-${Math.ceil(venn.max / 2) + 1}` });
    assert.deepEqual(orderRow(view(s), 'Brother Venn').statuses, ['Bloodied']);
    const other = clone(model);
    other.rules.words.bloodied = '';
    assert.deepEqual(orderRow(view(s, other), 'Brother Venn').statuses, []);
  });

  it('the Lair row shows at 20', () => {
    const lair = view(benFight()).panels[0].order.rows.find((r) => r.lair);
    // #897 b changed this on purpose: no number on a row that is not a PC's
    assert.deepEqual(lair, { name: 'Lair', ini: null, current: false, out: false, next: false, lair: true, wound: null, statuses: [], pic: null, hidden: false });
  });

  it('the turn order: the round, whose turn, the number that set it, Out', () => {
    let s = benFight();
    assert.equal(view(s).panels[0].order.round, null, 'before the first turn');
    s = F(s, { type: 'setInit', row: rowOf(s, BEN).id, ini: 30 });
    s = F(s, { type: 'fightNext', from: null, round: 0 });
    s = F(s, { type: 'out', row: rowOf(s, WOLF).id, on: true });
    const o = view(s).panels[0].order;
    assert.equal(o.round, 1);
    assert.equal(o.rows[0].name, 'Ben');
    assert.equal(o.rows[0].ini, 30);
    assert.equal(o.rows[0].current, true);
    assert.equal(o.rows.filter((r) => r.current).length, 1);
    assert.equal(o.rows.filter((r) => r.out).length, 1);
  });

  it('paused keeps the order, marked', () => {
    let s = benFight();
    s = F(s, { type: 'fightPause', on: true });
    const o = view(s).panels[0].order;
    assert.equal(o.paused, true);
    assert.ok(o.rows.length > 0);
  });

  it('an unticked row is not on the order and takes no number', () => {
    let s = benFight({ bench: [[WOLF], [MEPHIT, 2]] });
    let names = orderNames(view(s));
    assert.ok(!names.includes('Ada'), 'an unticked PC is not on the order');
    assert.ok(names.includes('A mephit'), 'a lone mephit is not numbered');
    assert.ok(!names.some((x) => /^Mephit \d/.test(x)));
    assert.deepEqual(names.filter((x) => /^Stranger/.test(x)), ['Stranger 1', 'Stranger 2', 'Stranger 3', 'Stranger 4']);
    s = F(s, { type: 'fightTick', row: rowOf(s, WOLF).id, in: true });
    names = orderNames(view(s));
    assert.ok(names.includes('Stranger 5'), 'a number is given at the first tick');
  });

  it('a row whose stored word differs from the model\'s never shares a label', () => {
    let s = benFight();
    const strangers = s.fight.rows.filter((r) => r.kind === 'foe' && r.in && /^Stranger/.test(orderNames(view(s))[s.fight.rows.filter((x) => x.in).indexOf(r)]));
    assert.ok(strangers.length >= 2);
    const word = strangers[0].word;
    s = { ...s, fight: { ...s.fight, rows: s.fight.rows.map((r) => {
      if (r.id === strangers[0].id) return { ...r, word: 'a hooded one', unseenN: 1 };
      if (r.id === strangers[1].id) return { ...r, word, unseenN: 1 };
      return r;
    }) } };
    const names = orderNames(view(s)).filter((x) => /^Stranger/.test(x));
    assert.equal(new Set(names).size, names.length, names.join(', '));
  });

  it('two unseen copies are told apart', () => {
    let s = benFight();
    assert.deepEqual(orderNames(view(s)).filter((x) => /ephit/.test(x)), ['Mephit 1', 'Mephit 2']);
    s = act(s, { type: 'show', group: FIGHT.key, note: MEPHIT, on: true });
    assert.deepEqual(orderNames(view(s)).filter((x) => /ephit/.test(x)), ['Ice Mephit 1', 'Ice Mephit 2']);
  });

  // #921 changed the panels on purpose: a foe that goes by its unseen word is on the panel by that word ("Stranger ×4").
  // These tests are about the people known by name: `known` leaves the unseen words' tiles out.
  const known = (v, pn = 0) => {
    const o = v.panels[pn].order;
    const words = new Set(o ? o.rows.filter((r) => r.hidden).map((r) => String(r.name).replace(/\s+\d+$/, '')) : []);
    return v.panels[pn].people.filter((x) => !words.has(String(x.name).replace(/ \u00d7\d+$/, '')));
  };
  it('shown then removed stays named; unseen again on untick', () => {
    let s = benFight();
    const before = orderNames(view(s));
    const i = s.fight.rows.filter((r) => r.in).findIndex((r) => r.note === WOLF);
    assert.match(before[i], /^Stranger \d$/);
    s = act(s, { type: 'show', group: FIGHT.key, note: WOLF, on: true });
    assert.equal(orderNames(view(s))[i], 'Frost Wolf');
    s = act(s, { type: 'show', group: FIGHT.key, note: WOLF, on: false });
    assert.equal(orderNames(view(s))[i], 'Frost Wolf');
    // #897 b changed this on purpose: a foe seen by name stands on the place panel during the fight, Shown or not
    assert.deepEqual(known(view(s)), [{ name: 'Frost Wolf', pic: null }]);
    s = F(s, { type: 'seen', row: rowOf(s, WOLF).id, on: false });
    assert.equal(orderNames(view(s))[i], before[i], 'its own number again');
    assert.deepEqual(known(view(s)), [], 'unseen again: no longer by its name');
  });

  it('a seen withheld foe keeps the word; a seen disguised foe keeps the disguise until Unmask', () => {
    let s = benFight();
    const inRows = s.fight.rows.filter((r) => r.in);
    const ai = inRows.findIndex((r) => r.note === ABBOT);
    const gi = inRows.findIndex((r) => r.note === GILT);
    const abbotWas = orderNames(view(s))[ai];
    s = act(s, { type: 'show', group: FIGHT.key, note: ABBOT, on: true });
    s = act(s, { type: 'show', group: FIGHT.key, note: GILT, on: true });
    let v = view(s);
    assert.equal(orderNames(v)[ai], abbotWas);
    assert.equal(orderNames(v)[gi], 'Masked Gilt');
    s = act(s, { type: 'unmask', note: GILT, on: true, name: 'Lucan Truename', was: 'Masked Gilt' });
    v = view(s);
    assert.equal(orderNames(v)[gi], 'Lucan Truename');
    assert.ok(!JSON.stringify(v).includes('Hidden Abbot'));
  });

  it('a withheld person shows the word and no face; unmasked shows the true name and face', () => {
    let s = move(fresh(), BEN, FIGHT);
    s = act(s, { type: 'show', group: FIGHT.key, note: ABBOT, on: true });
    assert.deepEqual(view(s).panels[0].people, [{ name: 'a stranger', pic: null }]);
    const m = clone(model);
    m.notes[GILT].withheld = true;
    let t = act(move(fresh(), BEN, FIGHT), { type: 'show', group: FIGHT.key, note: GILT, on: true });
    assert.deepEqual(view(t, m).panels[0].people, [{ name: 'a stranger', pic: null }]);
    t = act(t, { type: 'unmask', note: GILT, on: true, name: 'Lucan Truename', was: 'Masked Gilt' });
    assert.deepEqual(view(t, m).panels[0].people, [{ name: 'Lucan Truename', pic: pic('_attachments/truename-face.png') }]);
    // an unmasking carried from an earlier session counts while the state is silent; masked again does not
    m.notes[GILT].unmask.since = 'Chapters/Chapter 1/Sessions/Session 02/Session 02 - The Test - Table Log.md';
    const u = act(move(fresh(), BEN, FIGHT), { type: 'show', group: FIGHT.key, note: GILT, on: true });
    assert.equal(view(u, m).panels[0].people[0].name, 'Lucan Truename');
    const w = act(u, { type: 'unmask', note: GILT, on: false, was: 'Masked Gilt' });
    assert.equal(view(w, m).panels[0].people[0].name, 'a stranger');
    // the unmasked name is the note's, never words the state carries
    const x = act(move(fresh(), BEN, FIGHT), { type: 'show', group: FIGHT.key, note: QUIET, on: true });
    const y = act(x, { type: 'unmask', note: QUIET, on: true, name: 'Typed In', was: 'Quiet Dead' });
    assert.equal(view(y).panels[0].people[0].name, 'Quiet Dead');
  });

  it('a disguised NPC flips on Unmask in panels and on the turn order', () => {
    let s = benFight();
    s = act(s, { type: 'show', group: FIGHT.key, note: GILT, on: true });
    let v = view(s);
    assert.deepEqual(known(v), [{ name: 'Masked Gilt', pic: pic('_attachments/gilt-face.png') }]);
    assert.ok(orderNames(v).includes('Masked Gilt'));
    s = act(s, { type: 'unmask', note: GILT, on: true, name: 'Lucan Truename', was: 'Masked Gilt' });
    v = view(s);
    assert.deepEqual(known(v), [{ name: 'Lucan Truename', pic: pic('_attachments/truename-face.png') }]);
    assert.ok(orderNames(v).includes('Lucan Truename'));
    assert.ok(!JSON.stringify(v).includes('Masked Gilt'));
  });

  it('the server drops what is not a person or a place', () => {
    let s = move(fresh(), BEN, FIGHT);
    for (const note of [GM_MAP, MAP, PLAN, 'Characters/NPCs/Nobody.md', GATE, GILT]) s = act(s, { type: 'show', group: FIGHT.key, note, on: true });
    assert.deepEqual(view(s).panels[0].people.map((p) => p.name), ['Masked Gilt']);
    let t = act(move(fresh(), BEN, FIGHT), { type: 'showBeat', group: FIGHT.key, people: [GM_MAP, PLAN, 'Characters/NPCs/Nobody.md', GILT], place: GILT });
    let p = view(t).panels[0];
    assert.deepEqual(p.people.map((x) => x.name), ['Masked Gilt']);
    assert.deepEqual([p.backdrop, p.caption], [null, null], 'a person is no backdrop');
    t = act(t, { type: 'backdrop', group: FIGHT.key, note: 'Locations/Nowhere.md' });
    p = view(t).panels[0];
    assert.deepEqual([p.backdrop, p.caption], [null, null], 'a missing note is no backdrop');
    t = act(t, { type: 'backdrop', group: FIGHT.key, note: MAP });
    p = view(t).panels[0];
    assert.deepEqual([p.backdrop, p.caption], [pic('_attachments/gate-map.png'), 'Map of the Gate'], 'a showable map is');
  });

  // #919, PRENTICE review 2: a handout behind a panel only as the reader lists it (showableDocs)
  it('a published handout is a backdrop; an unpublished, a GM copy or a Plan-named one is not; a withheld one has no caption', () => {
    const m = clone(model);
    const pic0 = m.notes[GATE].portrait;
    const doc = (p, name, over = {}) => ({ path: p, name, named: true, type: 'document', docType: 'letter', withheld: false, portrait: pic0, ...over });
    const LETTER = 'Documents/Torn Letter.md', SEALED = 'Documents/Sealed Letter.md', GMDOC = 'Documents/Torn Letter (GM).md';
    const HIDDEN = 'Documents/Keeper Draft.md', NAMED = 'Documents/Plan Letter.md';
    m.showableDocs = [LETTER, SEALED, GMDOC];
    m.docNotes = { [LETTER]: doc(LETTER, 'Torn Letter'), [SEALED]: doc(SEALED, 'Sealed Letter', { withheld: true }), [GMDOC]: doc(GMDOC, 'Torn Letter (GM)'), [HIDDEN]: doc(HIDDEN, 'Keeper Draft') };
    m.notes[NAMED] = { ...doc(NAMED, 'Plan Letter') };
    const on = (note) => { const v = view(act(move(fresh(), BEN, FIGHT), { type: 'backdrop', group: FIGHT.key, note }), m).panels[0]; return [v.backdrop, v.caption]; };
    assert.deepEqual(on(LETTER), [view(act(move(fresh(), BEN, FIGHT), { type: 'backdrop', group: FIGHT.key, note: GATE })).panels[0].backdrop, 'Torn Letter'], 'published: picture and name');
    assert.deepEqual(on(SEALED)[1], null, 'withheld: no caption');
    assert.ok(on(SEALED)[0], 'withheld: its picture still');
    for (const note of [GMDOC, HIDDEN, NAMED]) assert.deepEqual(on(note), [null, null], note);
  });

  it('a GM map backdrop in the state shows nothing', () => {
    let s = move(fresh(), BEN, FIGHT);
    s = act(s, { type: 'backdrop', group: FIGHT.key, note: GM_MAP });
    const v = view(s);
    assert.deepEqual([v.panels[0].backdrop, v.panels[0].caption], [null, null]);
    const text = JSON.stringify(v);
    assert.ok(!text.includes('GM') && !text.includes(picId('_attachments/gate-gm-secret.png')));
  });

  it('a GM map typed as a place is still no backdrop', () => {
    const m = clone(model);
    m.notes[GM_MAP] = { ...m.notes[GATE], path: GM_MAP, name: 'Map of the Gate (GM)', docType: 'map', portrait: m.notes[GATE].portrait.replace('gate-place', 'gate-gm-secret') };
    let s = move(fresh(), BEN, FIGHT);
    s = act(s, { type: 'backdrop', group: FIGHT.key, note: GM_MAP });
    const v = view(s, m);
    assert.deepEqual([v.panels[0].backdrop, v.panels[0].caption], [null, null]);
    assert.ok(!JSON.stringify(v).includes(picId('_attachments/gate-gm-secret.png')));
  });

  it('a group\'s place is its backdrop; a withheld place has no caption', () => {
    let s = move(fresh(), BEN, FIGHT);
    s = move(s, ADA, HUB, SPOT1);
    s = act(s, { type: 'move', pc: 'Characters/PCs/Nobody.md', to: { beat: HUB.key, spot: SPOT2 } });
    const v = view(s);
    assert.deepEqual([v.panels[0].backdrop, v.panels[0].caption], [pic('_attachments/gate-place.png'), 'The Gate']);
    assert.deepEqual([v.panels[1].backdrop, v.panels[1].caption], [pic('_attachments/gatehouse-room.png'), null]);
    assert.ok(!JSON.stringify(v).includes('Gate House'));
    assert.equal(v.panels.length, 2, 'a PC not in the party makes no panel');
  });

  it('place off and back', () => {
    let s = move(fresh(), BEN, FIGHT);
    s = act(s, { type: 'placeOff', group: FIGHT.key, on: true });
    assert.deepEqual([view(s).panels[0].backdrop, view(s).panels[0].caption], [null, null]);
    s = act(s, { type: 'placeOff', group: FIGHT.key, on: false });
    assert.equal(view(s).panels[0].caption, 'The Gate');
    // a Shown backdrop stands while the place is off
    s = act(s, { type: 'placeOff', group: FIGHT.key, on: true });
    s = act(s, { type: 'backdrop', group: FIGHT.key, note: MAP });
    assert.equal(view(s).panels[0].caption, 'Map of the Gate');
  });

  it('place off before anyone arrives holds when they do', () => {
    let s = act(fresh(), { type: 'placeOff', group: SPOT1, on: true });
    assert.deepEqual(view(s).panels, []);
    s = move(s, ADA, HUB, SPOT1);
    assert.deepEqual([view(s).panels[0].backdrop, view(s).panels[0].caption], [null, null]);
  });

  it('PCs show their first name and their face; a PC with no picture has none', () => {
    let s = move(fresh(), BEN, FIGHT);
    s = move(s, ADA, FIGHT);
    assert.deepEqual(view(s).panels[0].pcs, [{ name: 'Ada', pic: pic('_attachments/ada.png') }, { name: 'Ben', pic: null }]);
  });

  // Session 17: a PC whose note's name opens with a title is called by the name after it, bold markers dropped
  it('a PC\'s short name skips a title', () => {
    const s = move(fresh(), ADA, FIGHT);
    for (const [h1, want] of [['**Viscount Adrien de Montferrand**', 'Adrien'], ['Havildar Pratap Singh', 'Pratap'], ['Lieutenant Nathaniel Holt', 'Nathaniel']]) {
      const m = reread(ADA, (t) => t.replace('type: pc', `type: pc\nname: "${h1}"`));
      assert.equal(view(s, m).panels[0].pcs[0].name, want, h1);
    }
  });

  it('a renamed PC\'s name follows the note', () => {
    const m = reread(ADA, (t) => t.replace('type: pc', 'type: pc\nname: Adelaide Moss'));
    const s = move(fresh(), ADA, FIGHT);
    assert.equal(view(s).panels[0].pcs[0].name, 'Ada');
    assert.equal(view(s, m).panels[0].pcs[0].name, 'Adelaide');
  });

  it('#986: a PC whose file name has underscores shows its own name on the players\' screen, never the file\'s words', () => {
    const NEW = 'Characters/PCs/Montferrand_Adrien.md';
    reread(ADA, (t) => t);
    const dir = made[made.length - 1];
    fs.writeFileSync(path.join(dir, ...NEW.split('/')), '---\ntype: pc\nname: Viscount Adrien de Montferrand\nplayer_name: Sam\n---\nA viscount.\n');
    const m2 = readRunSheet(dir, PLAN, { party: [NEW, BEN] });
    const s = move(fresh(), NEW, FIGHT);
    const v = JSON.stringify(view(s, m2));
    assert.equal(view(s, m2).panels[0].pcs[0].name, 'Adrien');
    // a PC the model holds no note entry for goes by the party's name for it
    const bare = clone(m2);
    delete bare.notes[NEW];
    bare.cast = (bare.cast || []).filter((c) => c.note !== NEW);
    assert.equal(view(s, bare).panels[0].pcs[0].name, 'Adrien');
    assert.ok(!/Montferrand_|Montferrand Adrien/.test(v), 'no file name, in any form');
  });

  it('#986: a PC whose note opens with the sheet\'s own title shows its file\'s words on the players\' screen, not the title', () => {
    const NEW = 'Characters/PCs/Sela_Drake.md';
    reread(ADA, (t) => t);
    const dir = made[made.length - 1];
    fs.writeFileSync(path.join(dir, ...NEW.split('/')), '---\ntype: pc\nplayer_name: Sam\n---\n# GURPS 4e Character Sheet\n\n## Identity\n');
    const m2 = readRunSheet(dir, PLAN, { party: [NEW, BEN] });
    const s = move(fresh(), NEW, FIGHT);
    assert.equal(view(s, m2).panels[0].pcs[0].name, 'Sela');
    assert.ok(!/GURPS/.test(JSON.stringify(view(s, m2))));
  });

  // Cold drive D1 changed this on purpose: a note with no name of its own goes up by its file's name as words, as the
  // player site titles it (Freddy's and Six's PC notes have no `name:` and no heading). Only a disguise keeps it back.
  it('a name with none of its own falls back to the file\'s name as words; a disguise\'s never does', () => {
    const m = reread(QUIET, (t) => t.replace(/name: Quiet Dead\r?\n/, ''));
    const m2 = reread(GATE, (t) => t.replace(/name: The Gate\r?\n/, ''));
    let s = move(fresh(), BEN, FIGHT);
    s = act(s, { type: 'show', group: FIGHT.key, note: QUIET, on: true });
    assert.equal(view(s, m).panels[0].people[0].name, 'Quiet Dead');
    assert.equal(view(s, m2).panels[0].caption, null, 'a place goes up by a name of its own only, as before');
    for (const secret of ['gm_aliases: [Quiet Dead]', 'unmasked_name: Lord Quiet', 'unmasked_portrait: quiet-face.png']) {
      const d = reread(QUIET, (t) => t.replace(/name: Quiet Dead\r?\n/, `${secret}\n`));
      assert.equal(view(s, d).panels[0].people[0].name, 'a stranger', secret);
      assert.ok(!JSON.stringify(view(s, d)).includes('Quiet'), secret);
    }
  });

  it('both fighting panels show the order; the third does not', () => {
    const CAL = 'Characters/PCs/Cal Ward.md';
    const m = clone(model);
    m.pcs.push({ note: CAL, name: 'Cal Ward', player: '', portrait: null, ac: 10, hpMax: 9, hpNow: 9, init: 0 });
    let s = move(fresh(), BEN, FIGHT);
    s = move(s, ADA, HUB, SPOT1);
    s = act(s, { type: 'move', pc: CAL, to: { beat: HUB.key, spot: SPOT2, title: HUB.title } });
    s = fightAt(s, FIGHT, { m });
    const id = `j${++n}`;
    const j = M.joinRows({ model: m, derived: RS.derive(m, s), state: s, fight: s.fight, add: { group: SPOT1 }, idBase: id });
    s = RS.reduce(s, { id, type: 'fightJoin', fight: s.fight.id, rows: j.rows, tick: j.tick, groups: j.groups, thresholds: j.thresholds, label: '' }, now());
    const v = view(s, m);
    assert.equal(v.layout, 'n4');
    assert.deepEqual(v.panels.map((p) => p.pcs.map((x) => x.name)), [['Ben'], ['Ada'], ['Cal']]);
    assert.ok(v.panels[0].order && v.panels[1].order);
    assert.deepEqual(v.panels[0].order, v.panels[1].order, 'one turn order');
    assert.equal(v.panels[2].order, null);
    assert.ok(orderNames(v, 0).includes('Ada') && orderNames(v, 0).includes('Ben'));
  });

  it('layout names for 0, 1, 2, 3, 5, 7 and 9 groups', () => {
    const want = { 0: 'none', 1: 'n1', 2: 'n2', 3: 'n4', 4: 'n4', 5: 'n6', 6: 'n6', 7: 'n8', 8: 'n8', 9: 'n9', 12: 'n9' };
    for (const [count, layout] of Object.entries(want)) {
      const m = clone(model);
      const k = Number(count);
      m.beats = Array.from({ length: k }, (_, i) => ({ key: `b-${i}`, title: `Beat ${i}`, place: null, spots: [], who: [], foes: [], points: [], ifs: [] }));
      m.pcs = Array.from({ length: k }, (_, i) => ({ note: `Characters/PCs/P${i}.md`, name: `P${i} X`, portrait: null }));
      let s = fresh();
      for (let i = 0; i < k; i++) s = act(s, { type: 'move', pc: `Characters/PCs/P${i}.md`, to: { beat: `b-${i}`, spot: null } });
      const v = view(s, m);
      assert.equal(v.layout, layout, `${count} groups`);
      assert.equal(v.panels.length, k, 'never a panel dropped');
      assert.deepEqual(v.panels.map((p) => p.id), Array.from({ length: k }, (_, i) => `p${i + 1}`));
    }
  });

  it('pictures are opaque ids: no vault path or file name', () => {
    let s = benFight();
    s = move(s, ADA, FIGHT);
    s = act(s, { type: 'show', group: FIGHT.key, note: GILT, on: true });
    const text = JSON.stringify(view(s));
    for (const bad of ['_attachments', '.png', '.md', 'Characters/', 'Locations/']) assert.ok(!text.includes(bad), bad);
    assert.ok(text.includes('/players/pic/'));
  });

  it('a state with no fight or panel keys (a 5a file) still gives a view', () => {
    const s = move(fresh(), BEN, FIGHT);
    for (const k of ['fight', 'fights', 'panels', 'shownEver']) delete s[k];
    const v = view(s);
    assert.equal(v.panels.length, 1);
    assert.equal(v.panels[0].order, null);
  });
});

describe('the PR review and the proof', () => {
  const WYRM = 'Creatures/Glacier Wyrm.md';
  // retitled by plan 6a fix round 1 / review M5: under P1 the row's side is the row's, and an ally goes up
  // named only once seen; whether a row is a PC, and its unseen word, are still the model's (L1)
  it('P1: a row\'s side is the row\'s but an unseen ally row is a foe; a PC and the unseen word come from the model', () => {
    const s = clone(benFight());
    const w = s.fight.rows.find((r) => r.note === WYRM);
    w.kind = 'ally';
    assert.equal(w.seen, false, 'the hand-made ally row is unseen');
    const m1 = s.fight.rows.find((r) => r.note === MEPHIT);
    m1.word = 'The white dragon from the Plan';
    const v = view(s);
    const text = JSON.stringify(v);
    assert.ok(!text.includes('Glacier Wyrm') && !text.includes('7342'), 'a foe sent as an unseen ally is still a foe');
    assert.ok(!text.includes('white dragon'), 'the word is the model\'s');
    assert.ok(orderNames(v).includes('Mephit 1'));
    // a PC row named in the state only: no state words
    const t = clone(benFight());
    const ben = t.fight.rows.find((r) => r.note === BEN);
    ben.note = 'Characters/PCs/Nobody.md';
    ben.name = 'Secret Name';
    assert.ok(!JSON.stringify(view(t)).includes('Secret'));
  });

  // plan 6a fix round 1 / review M5, M6: the deliberate path. The GM page is the trusted author of fight rows,
  // so a row it sends as a seen ally goes up named, with its HP
  it('P1: a row sent as a seen ally goes up with its name and HP', () => {
    const s = clone(benFight());
    const w = s.fight.rows.find((r) => r.note === WYRM);
    Object.assign(w, { kind: 'ally', seen: true });
    const r = orderRow(view(s), 'Glacier Wyrm');
    assert.ok(r, 'named');
    assert.match(r.hp, /^7342\/7342$/);
    assert.ok(Array.isArray(r.statuses));
  });

  it('proof M2: a Fight where no PC stands shows the order on the panels of every ticked PC', () => {
    let s = move(fresh(), BEN, HUB, SPOT1);
    s = move(s, ADA, HUB, SPOT2);
    s = fightAt(s, FIGHT);
    const v = view(s);
    assert.equal(v.panels.length, 2);
    assert.ok(v.panels[0].order && v.panels[1].order, 'both panels show the order');
    assert.deepEqual(v.panels[0].order, v.panels[1].order);
    // a fight that has only Ben's group: Ada, ticked in later, brings her panel's order
    let t = move(fresh(), BEN, FIGHT);
    t = move(t, ADA, HUB, SPOT1);
    t = fightAt(t, FIGHT);
    assert.equal(view(t).panels[1].order, null);
    t = F(t, { type: 'fightTick', row: rowOf(t, ADA).id, in: true });
    assert.ok(view(t).panels[1].order);
  });

  it('proof Low: a Shown place with no picture keeps the group\'s own place', () => {
    const YARD = 'Locations/The Chapel Yard.md';
    const m = clone(model);
    m.notes[YARD] = { ...m.notes[GATE], path: YARD, name: 'The Chapel Yard', portrait: null };
    let s = move(fresh(), BEN, FIGHT);
    s = act(s, { type: 'backdrop', group: FIGHT.key, note: YARD });
    const p = view(s, m).panels[0];
    assert.deepEqual([p.backdrop, p.caption], [pic('_attachments/gate-place.png'), 'The Gate']);
    // with the place off there is nothing to keep
    s = act(s, { type: 'placeOff', group: FIGHT.key, on: true });
    assert.deepEqual([view(s, m).panels[0].backdrop, view(s, m).panels[0].caption], [null, null]);
  });
});

// #897 b: the GURPS turn-order table, as the party roster: Speed to two places, HP and FP over max, Move and Dodge from
// the roster's derivation (a Reeling halving keeps the figure before it), the encumbrance; a foe's wound by GURPS's
// thresholds and no number. Built by hand on GURPS's own description.
describe('the players\' GURPS turn-order table (#897 b)', () => {
  const { systemFor } = require('../lib/run-sheet/systems');
  const SIX = 'Characters/PCs/Six.md';
  const level = (name, move, dodge, num) => ({ name, num, maxWeight: 20 * (num + 1), move, dodge });
  const m = {
    campaign: 'T', withheldWords: { person: 'someone' }, rules: systemFor('gurps-4e').describe(), beats: [], cast: [], notes: {},
    pcs: [{ note: SIX, name: 'Six', portrait: 'img/six.png', roster: { levels: [level('None', 7, 8, 0), level('Light', 5, 7, 1), level('Medium', 4, 6, 2), level('Heavy', 2, 5, 3), level('X-Heavy', 1, 4, 4)],
      items: [{ key: 'pack', weight: 30, defaultCarried: true }], vitals: { hp: { cur: 13, max: 13 }, fp: { cur: 12, max: 12 }, st: 13 } } }],
  };
  const st = (rows) => ({ positions: { [SIX]: { beat: 'b', spot: null } }, panels: {}, fight: { id: 'f', groups: ['b'], started: true, round: 2, turn: 'r1', rows } });
  const pcRow = (o) => ({ id: 'r1', kind: 'pc', note: SIX, name: 'Six', in: true, ini: 7, hp: 13, max: 13, fp: 12, fpMax: 12, conds: [], ...o });
  const foe = (o) => ({ id: 'f1', kind: 'foe', note: null, foeKey: null, name: 'Security Guard 1', addedNew: true, seen: true, in: true, ini: 5.5, hp: 11, max: 11, conds: [], ...o });
  const rowsOf = (s) => forPlayers({ ...m, beats: [{ key: 'b', title: 'Here', place: null, spots: [] }] }, s, { picId: () => 'a'.repeat(20) }).panels[0].order.rows;
  it('a PC: Speed 7.00, HP and FP over max with bars, Move and Dodge at the sheet\'s encumbrance, the level named', () => {
    const [six] = rowsOf(st([pcRow()]));
    assert.deepStrictEqual(six.cols, [{ label: 'Speed', now: 7, places: 2 }, { label: 'HP', now: 13, max: 13, bar: 'red' }, { label: 'FP', now: 12, max: 12, bar: 'blue' },
      { label: 'Move', now: 5, max: 7 }, { label: 'Dodge', now: 7 }]);
    assert.deepStrictEqual([six.flags, six.tags, six.pic], [[], ['Light'], `/players/pic/${'a'.repeat(20)}`]);
  });
  it('Reeling halves Move and Dodge, the figure before it kept', () => {
    const [six] = rowsOf(st([pcRow({ hp: 4 })]));
    assert.deepStrictEqual(six.cols.slice(3), [{ label: 'Move', now: 3, was: 5, max: 7 }, { label: 'Dodge', now: 4, was: 7 }]);
    assert.deepStrictEqual(six.flags, [{ text: 'Reeling', tint: 'hot' }]);
  });
  // CodeRabbit #908: Reeling, Tired and the halved figures go by the maximum the row shows, not the sheet's
  it('the derived figures use the row\'s own maximum', () => {
    const [six] = rowsOf(st([pcRow({ hp: 5, max: 16, fp: 5, fpMax: 16 })]));
    assert.deepStrictEqual(six.cols[1], { label: 'HP', now: 5, max: 16, bar: 'red' });
    assert.deepStrictEqual(six.flags.map((f) => f.text), ['Reeling', 'Tired']);
    assert.strictEqual(six.cols[3].was, 5, 'Move halved from its encumbered 5');
  });
  // Sol final review: GURPS's own down rule (B419): 0 HP is HT to stay conscious each turn, so a foe there is Reeling
  // until it fails (Unconscious) or is Out; it was Down at 0 HP before
  it('a foe: Unhurt, Hurt, Reeling under a third and at 0 HP, Down once Unconscious or Out; never a number; hidden goes by its word', () => {
    const words = [11, 8, 3, 0].map((hp) => rowsOf(st([pcRow(), foe({ hp })]))[1].wound.text);
    assert.deepStrictEqual(words, ['Unhurt', 'Hurt', 'Reeling', 'Reeling']);
    assert.strictEqual(rowsOf(st([pcRow(), foe({ hp: 0, conds: ['Unconscious'] })]))[1].wound.text, 'Down');
    assert.strictEqual(rowsOf(st([pcRow(), foe({ hp: 4, out: true })]))[1].wound.text, 'Down');
    // PRENTICE FS review, M2: at or below -5xHP (automatic death, B419) the players read Down before the GM clicks Out
    const max = st([pcRow(), foe({})]).fight.rows[1].max;
    assert.strictEqual(rowsOf(st([pcRow(), foe({ hp: -5 * max })]))[1].wound.text, 'Down');
    assert.strictEqual(rowsOf(st([pcRow(), foe({ hp: -5 * max + 1 })]))[1].wound.text, 'Reeling');
    const [, g] = rowsOf(st([pcRow(), foe({ conds: ['Prone'] })]));
    assert.deepStrictEqual([g.name, g.ini, g.hidden, g.pic, g.statuses, 'hp' in g], ['Security Guard 1', null, false, null, ['Prone'], false]);
    const [, h] = rowsOf(st([pcRow(), foe({ seen: false })]));
    assert.deepStrictEqual([h.hidden, h.pic], [true, null]);
    assert.match(h.name, /^Someone/i);
  });
  // #1026: a manoeuvre is declared openly at the table; a PC's shows on the row, Aim's turns and an All-Out choice too;
  // a foe's follows its name's seen rule (an unseen foe's never reaches the players)
  it('a PC\'s manoeuvre shows on its row with Aim\'s count and All-Out Defence\'s choice; a foe\'s only once seen', () => {
    const [a, b] = rowsOf(st([pcRow({ manoeuvre: 'aim', aim: 2 }), foe({ manoeuvre: 'all-out defence', aodDefence: 'dodge' })]));
    assert.strictEqual(a.manoeuvre, 'Aim 2');
    assert.strictEqual(b.manoeuvre, 'All-Out Defence (dodge)');
    const [c, d] = rowsOf(st([pcRow({ manoeuvre: 'attack' }), foe({ seen: false, manoeuvre: 'all-out attack' })]));
    assert.strictEqual(c.manoeuvre, 'Attack');
    assert.ok(!('manoeuvre' in d), 'an unseen foe shows none');
    const [e] = rowsOf(st([pcRow()]));
    assert.ok(!('manoeuvre' in e), 'none chosen, none sent');
    const { renderPlayers } = require('../lib/run-sheet/web/players/render');
    const v = forPlayers({ ...m, beats: [{ key: 'b', title: 'Here', place: null, spots: [] }] }, st([pcRow({ manoeuvre: 'aim', aim: 2 })]), { picId: () => 'a'.repeat(20) });
    assert.match(renderPlayers(v), /class="man"[^>]*>Aim 2</);
  });
});

// PRENTICE review 1: every PC and seen-ally row carries the system's whole column list, a cell it lacks empty (an ally
// has HP alone; a non-caster no MP), so the screen's headings never shift with whoever acts first. CoC's MP column is
// there only when a caster is in the fight. The page fills cells by label.
describe('the players\' table columns are the system\'s, whoever acts first (PRENTICE review 1)', () => {
  const { systemFor } = require('../lib/run-sheet/systems');
  const { renderPlayers } = require('../lib/run-sheet/web/players/render');
  const A = 'Characters/PCs/A.md';
  const B = 'Characters/PCs/B.md';
  const ALLY = 'Characters/NPCs/Ally.md';
  const mk = (sys) => ({ campaign: 'T', withheldWords: { person: 'someone' }, rules: systemFor(sys).describe(), cast: [],
    beats: [{ key: 'b', title: 'Here', place: null, spots: [], foes: [{ note: ALLY, ally: true }] }],
    notes: { [ALLY]: { type: 'npc', name: 'Corvin', named: true } },
    pcs: [{ note: A, name: 'Ann' }, { note: B, name: 'Bo' }] });
  const st = (rows) => ({ positions: { [A]: { beat: 'b', spot: null }, [B]: { beat: 'b', spot: null } }, panels: {}, sides: {},
    fight: { id: 'f', groups: ['b'], started: true, round: 1, turn: rows[0].id, rows } });
  const pc = (id, note, o) => ({ id, kind: 'pc', note, name: note, in: true, ini: 5, hp: 10, max: 12, fp: 9, fpMax: 10, san: 50, sanMax: 60, mp: 7, mpMax: 9, ac: 14, conds: [], ...o });
  const ally = { id: 'a', kind: 'ally', note: ALLY, name: 'Corvin', in: true, seen: true, ini: 9, hp: 6, max: 10, ac: 13, conds: [] };
  const labelsOf = (v) => v.panels[0].order.rows.filter((r) => r.cols).map((r) => r.cols.map((c) => c.label).join(','));
  for (const [sys, want] of [['gurps-4e', 'Speed,HP,FP,Move,Dodge'], ['dnd-5e-2024', 'HP,AC'], ['coc-7e', 'HP,SAN']]) {
    it(`${sys}: a seen ally first, every row the same columns; the ally's other cells empty`, () => {
      const m = mk(sys);
      const v = forPlayers(m, st([ally, pc('p1', A), pc('p2', B)]), {});
      assert.deepStrictEqual(labelsOf(v), [want, want, want]);
      const a = v.panels[0].order.rows[0];
      assert.deepStrictEqual(a.cols.filter((c) => c.label !== 'HP').map((c) => c.now), want.split(',').filter((l) => l !== 'HP').map(() => null));
      const html = renderPlayers(v);
      const heads = [...html.matchAll(/<div class="ch"[^>]*>(.*?)<\/div>/g)][0][1];
      assert.strictEqual([...heads.matchAll(/<span>([^<]+)<\/span>/g)].map((x) => x[1]).join(','), want);
    });
  }
  it('CoC: MP only when a caster fights; a non-caster acting first keeps the caster\'s MP column', () => {
    const m = mk('coc-7e');
    const v = forPlayers(m, st([pc('p1', A), pc('p2', B, { caster: true })]), {});
    assert.deepStrictEqual(labelsOf(v), ['HP,SAN,MP', 'HP,SAN,MP']);
    const [ann, bo] = v.panels[0].order.rows;
    assert.deepStrictEqual([ann.cols[2].now, bo.cols[2].now, bo.cols[2].max], [null, 7, 9]);
  });
});

// CodeRabbit #908: Next and the strike-through come from the fight's own turn rule (FM.takesTurn, nextLive), never from
// a foe's wound: a foe at 0 HP still in the order is next and not struck; a Lair whose owners are all Out is skipped.
// A foe-only order has a grid with no figure columns.
describe('the players\' order: Next and Out from the fight\'s turn rule (CodeRabbit #908)', () => {
  const { systemFor } = require('../lib/run-sheet/systems');
  const { renderPlayers } = require('../lib/run-sheet/web/players/render');
  const A = 'Characters/PCs/A.md';
  const m = { campaign: 'T', withheldWords: { person: 'someone' }, rules: systemFor('gurps-4e').describe(), cast: [], notes: {}, pcs: [{ note: A, name: 'Ann' }],
    beats: [{ key: 'b', title: 'Here', place: null, spots: [] }] };
  const foe = (id, o) => ({ id, kind: 'foe', note: null, foeKey: null, name: id, addedNew: true, seen: true, in: true, ini: 5, hp: 10, max: 10, conds: [], ...o });
  const st = (rows, turn) => ({ positions: { [A]: { beat: 'b', spot: null } }, panels: {}, fight: { id: 'f', groups: ['b'], started: true, round: 1, turn, rows } });
  const pc = { id: 'p', kind: 'pc', note: A, name: 'Ann', in: true, ini: 7, hp: 10, max: 10, conds: [] };
  // Sol final review: in GURPS a foe at 0 HP who has not failed HT to stay conscious is up, so its wound is Reeling (was Down)
  it('a foe at 0 HP, still in, is next and not struck; its wound says Reeling (GURPS: up until Unconscious)', () => {
    const v = forPlayers(m, st([pc, foe('Thug', { hp: 0 }), foe('Guard')], 'p'), {});
    const rows = v.panels[0].order.rows;
    assert.deepStrictEqual(rows.map((r) => [r.name, r.next, r.out]), [['Ann', false, false], ['Thug', true, false], ['Guard', false, false]]);
    assert.strictEqual(rows[1].wound.text, 'Reeling');
    const html = renderPlayers(v);
    assert.match(html, /<div class="row[^"]*"[^>]*>.*?Thug.*?<span class="nxt">Next<\/span>/s);
    assert.doesNotMatch(html.split('Thug')[0].split('<div class="row').pop(), /\bout\b/);
  });
  // #920: an undetected foe is nowhere on the players' screen: not in the order, not on the panel, no number, and Next
  // passes it. #921: an unseen (unnamed) foe is on the panel by its unseen word.
  it('an undetected foe is not shown, numbered or next; an unnamed one is on the panel by its word', () => {
    const rows = [pc, foe('Lurker', { seen: false, undetected: true }), foe('Thug', { seen: false, addedNew: false }), foe('Thug2', { seen: false, addedNew: false }), foe('Guard')];
    const v = forPlayers(m, st(rows, 'p'), {});
    const order = v.panels[0].order.rows;
    assert.deepStrictEqual(order.map((r) => [r.name, r.next]), [['Ann', false], ['Someone 1', true], ['Someone 2', false], ['Guard', false]], 'Lurker passed over, Next on the first visible');
    assert.ok(!JSON.stringify(v).includes('Lurker'));
    assert.deepStrictEqual(v.panels[0].people.map((x) => x.name).sort(), ['Guard', 'Someone \u00d72'], 'the unnamed two on the panel by their word');
    // detected, the Lurker takes the next number
    const RS = require('../lib/run-sheet/web/state');
    let s = { ...RS.emptyState({ stateId: 's', session: 'x', plan: 'p' }), ...st(rows.map((r) => ({ ...r })), 'p') };
    s = RS.reduce(s, { id: 'd1', type: 'detect', fight: 'f', row: 'Lurker', on: true }, '2026-11-29T20:00:00.000Z');
    const r2 = s.fight.rows.find((r) => r.id === 'Lurker');
    assert.strictEqual(r2.undetected, false);
    assert.strictEqual(r2.seen, false);
    assert.ok(forPlayers(m, s, {}).panels[0].order.rows.some((r) => /^Someone \d$/.test(r.name) && r.name !== 'Someone 1' && r.name !== 'Someone 2'), 'a number of its own');
    // named, then lost track of: undetected again, unseen
    s = RS.reduce(s, { id: 'd2', type: 'seen', fight: 'f', row: 'Lurker', on: true }, '2026-11-29T20:01:00.000Z');
    s = RS.reduce(s, { id: 'd3', type: 'detect', fight: 'f', row: 'Lurker', on: false }, '2026-11-29T20:02:00.000Z');
    const r3 = s.fight.rows.find((r) => r.id === 'Lurker');
    assert.deepStrictEqual([r3.undetected, r3.seen], [true, false]);
  });
  // PRENTICE #920 review: an undetected foe's turn shows no empty turn; unnamed to undetected never shows the name;
  // a hidden foe turned ally is on the order
  it('on an undetected foe\'s turn the last row seen to act stays current; hiding an unnamed foe never names it', () => {
    const RS = require('../lib/run-sheet/web/state');
    const rows = [pc, foe('Lurker', { seen: false, undetected: true }), foe('Thug', { seen: false, addedNew: false, name: 'Brother Kell' })];
    const order = forPlayers(m, st(rows, 'Lurker'), {}).panels[0].order.rows;
    assert.deepStrictEqual(order.map((r) => [r.name, r.current, r.next]), [['Ann', true, false], ['Someone', false, true]], 'Ann stays current; nobody hidden is');
    let s = { ...RS.emptyState({ stateId: 's', session: 'x', plan: 'p' }), ...st(rows.map((r) => ({ ...r })), 'p') };
    // the pick's one step to undetected
    s = RS.reduce(s, { id: 'h1', type: 'detect', fight: 'f', row: 'Thug', on: false }, '2026-11-29T20:00:00.000Z');
    const v = forPlayers(m, s, {});
    assert.ok(!JSON.stringify(v).includes('Brother Kell') && !JSON.stringify(v).includes('Thug'), 'never named on the way');
    assert.deepStrictEqual(v.panels[0].order.rows.map((r) => r.name), ['Ann']);
    // a hidden watcher turned ally is on the players' order by name
    s = RS.reduce(s, { id: 'h2', type: 'setSide', fight: 'f', row: 'Lurker', side: 'ally' }, '2026-11-29T20:01:00.000Z');
    const lurker = s.fight.rows.find((r) => r.id === 'Lurker');
    assert.deepStrictEqual([lurker.undetected, lurker.seen], [false, true]);
    assert.ok(forPlayers(m, s, {}).panels[0].order.rows.some((r) => r.name === 'Lurker'));
  });
  // #933 review: with one row the players see, a hidden foe's turn leaves that row current and never Next as well
  it('on a hidden turn with one visible row, that row is current and not Next', () => {
    const order = forPlayers(m, st([pc, foe('Lurker', { seen: false, undetected: true })], 'Lurker'), {}).panels[0].order.rows;
    assert.deepStrictEqual(order.map((r) => [r.name, r.current, r.next]), [['Ann', true, false]]);
  });
  // #933 review: a foe hidden before the fight starts leaves no gap in its run's numbers (an ambusher set up hidden);
  // once it runs, the numbers the players have seen stay. Either way the hidden foe gives its number up.
  it('hidden before the start, the run is numbered again; hidden once it runs, the numbers stay', () => {
    const RS = require('../lib/run-sheet/web/state');
    const unseen = (id, n) => foe(id, { seen: false, addedNew: false, word: 'someone', unseenN: n });
    const names = (started) => {
      const base = st([pc, unseen('T1', 1), unseen('T2', 2), unseen('T3', 3)], 'p');
      base.fight.started = started;
      let s = { ...RS.emptyState({ stateId: 's', session: 'x', plan: 'p' }), ...base };
      s = RS.reduce(s, { id: 'h', type: 'detect', fight: 'f', row: 'T1', on: false }, '2026-11-30T15:00:00.000Z');
      assert.strictEqual(s.fight.rows.find((r) => r.id === 'T1').unseenN, null, 'its number goes with it');
      return forPlayers(m, s, {}).panels[0].order.rows.map((r) => r.name);
    };
    assert.deepStrictEqual(names(false), ['Ann', 'Someone 1', 'Someone 2'], 'before the start: no gap');
    assert.deepStrictEqual(names(true), ['Ann', 'Someone 2', 'Someone 3'], 'running: as the players saw them');
  });
  it('a Lair whose owners are all Out is skipped: struck, never next', () => {
    const v = forPlayers(m, st([pc, foe('Dragon', { out: true, lair: true }), { id: 'L', kind: 'lair', name: 'Lair action', in: true, ini: 20, of: ['Dragon'], conds: [] }, foe('Guard')], 'p'), {});
    const rows = v.panels[0].order.rows;
    assert.deepStrictEqual(rows.map((r) => [r.name, r.next, r.out]), [['Ann', false, false], ['Dragon', false, true], ['Lair', false, true], ['Guard', true, false]]);
  });
  it('a foe-only order: the grid has no figure columns', () => {
    const v = forPlayers(m, st([{ ...pc, in: false }, foe('Thug'), foe('Guard')], 'Thug'), {});
    assert.match(renderPlayers(v), /class="grid nocols"/);
    const css = fs.readFileSync(path.join(__dirname, '..', 'lib', 'run-sheet', 'web', 'players', 'players.css'), 'utf8');
    assert.match(css, /\.ord \.grid\.nocols \{ grid-template-columns: 2\.1em minmax\(0, 1fr\) max-content; \}/);
  });
});

// Fix wave FV, D1 (the cold drive on Dead End): an NPC added from Find and not yet named to the players, Shown on the panel,
// then Fight here. The panel's person and the fight's row are one note: the players see it once (the panel's own tile,
// as the GM showed it), never "someone" with its picture and "Someone" without. Two genuine copies (x2) still show as two.
describe('one person on the panel and in the fight shows once (fix wave FV, D1)', () => {
  const { systemFor } = require('../lib/run-sheet/systems');
  const A = 'Characters/PCs/A.md';
  const CLUB = 'NPCs/Clubber.md';
  const m = { campaign: 'T', withheldWords: { person: 'someone' }, rules: systemFor('gurps-4e').describe(), cast: [],
    notes: { [CLUB]: { path: CLUB, name: 'Clubber', named: false, type: 'npc', portrait: 'img/clubber.png' } },
    pcs: [{ note: A, name: 'Ann' }], beats: [{ key: 'b', title: 'Here', place: null, spots: [] }] };
  const pc = { id: 'p', kind: 'pc', note: A, name: 'Ann', in: true, ini: 7, hp: 10, max: 10, conds: [] };
  const club = (id, o) => ({ id, kind: 'foe', note: CLUB, foeKey: null, name: 'Clubber', seen: false, in: true, ini: 5, hp: 10, max: 10, conds: [], ...o });
  const st = (rows) => ({ positions: { [A]: { beat: 'b', spot: null } }, panels: { b: { open: true, people: [CLUB] } },
    fight: { id: 'f', groups: ['b'], started: true, round: 1, turn: 'p', rows } });
  const picId = (p) => p.replace(/\W/g, '');
  it('unnamed: one tile, the panel\'s own (its word and picture); the order still has its row', () => {
    const v = forPlayers(m, st([pc, club('c1')]), { picId });
    assert.deepStrictEqual(v.panels[0].people, [{ name: 'someone', pic: '/players/pic/imgclubberpng' }]);
    assert.deepStrictEqual(v.panels[0].order.rows.map((r) => r.name), ['Ann', 'Someone']);
  });
  it('named and seen: one tile', () => {
    const named = { ...m, notes: { [CLUB]: { ...m.notes[CLUB], named: true } } };
    const v = forPlayers(named, st([pc, club('c1', { seen: true })]), { picId });
    assert.deepStrictEqual(v.panels[0].people.map((x) => x.name), ['Clubber']);
  });
  // Cold drive D6 changed these on purpose: the panel's tile stands for every row of its note and says how many are up
  // ("Frost Wolf ×3"), where it was one count-less tile plus a "×2" tile for the rest. Never a count lost (Sol final review).
  it('two genuine copies (x2) show as one tile counting both', () => {
    const v = forPlayers(m, st([pc, club('c1'), club('c2', { copy: 2 })]), { picId });
    assert.deepStrictEqual(v.panels[0].people, [{ name: 'someone \u00d72', pic: '/players/pic/imgclubberpng' }]);
    const named = { ...m, notes: { [CLUB]: { ...m.notes[CLUB], named: true } } };
    const w = forPlayers(named, st([pc, club('c1', { seen: true, copy: 1 }), club('c2', { seen: true, copy: 2 })]), { picId });
    assert.deepStrictEqual(w.panels[0].people.map((x) => x.name), ['Clubber \u00d72']);
    // one Down: the count is the ones still up
    const x = forPlayers(named, st([pc, club('c1', { seen: true, copy: 1 }), club('c2', { seen: true, copy: 2, hp: 0, out: true })]), { picId });
    assert.deepStrictEqual(x.panels[0].people.map((y) => y.name), ['Clubber']);
  });
  // Sol final review (Minor): the x2 cases above have a portrait; without one the second copy's tile went by the same
  // name as the panel's and was folded into it, its count lost
  it('two copies without a portrait, named and unnamed: one tile with the count', () => {
    const bare = (named) => ({ ...m, notes: { [CLUB]: { ...m.notes[CLUB], portrait: null, named } } });
    const v = forPlayers(bare(true), st([pc, club('c1', { seen: true, copy: 1 }), club('c2', { seen: true, copy: 2 })]), { picId });
    assert.deepStrictEqual(v.panels[0].people, [{ name: 'Clubber \u00d72', pic: null }]);
    assert.deepStrictEqual(v.panels[0].order.rows.map((r) => r.name), ['Ann', 'Clubber 1', 'Clubber 2']);
    const u = forPlayers(bare(false), st([pc, club('c1'), club('c2', { copy: 2 })]), { picId });
    assert.deepStrictEqual(u.panels[0].people.map((y) => y.name), ['someone \u00d72']);
    // one copy only: still one tile
    assert.strictEqual(forPlayers(bare(true), st([pc, club('c1', { seen: true })]), { picId }).panels[0].people.length, 1);
  });
});

// Final review (Critical 2): a PC goes up by the same guard as anyone (players.js person): a withheld PC's tile and
// order row show the withheld word and no picture; a disguised PC (its name kept back) never falls back to the party's
// name, its file's.
describe('a PC on the party panel and the order passes the withheld guard (final review, Critical 2)', () => {
  const { systemFor } = require('../lib/run-sheet/systems');
  const R = 'Characters/PCs/Secret_Regent.md';
  const pcNote = (over) => ({ path: R, name: 'Secret Regent', named: true, type: 'pc', withheld: false, portrait: 'img/regent.png', ...over });
  const mk = (over) => ({ campaign: 'T', withheldWords: { person: 'someone' }, rules: systemFor('gurps-4e').describe(), cast: [],
    notes: { [R]: pcNote(over) }, pcs: [{ note: R, name: 'Secret Regent', portrait: 'img/regent.png' }],
    beats: [{ key: 'b', title: 'Here', place: null, spots: [] }] });
  const st = { positions: { [R]: { beat: 'b', spot: null } }, panels: {},
    fight: { id: 'f', groups: ['b'], started: true, round: 1, turn: 'p', rows: [{ id: 'p', kind: 'pc', note: R, name: 'Secret Regent', in: true, ini: 7, hp: 10, max: 10, conds: [] }] } };
  const picId = (p) => p.replace(/\W/g, '');
  it('withheld: the word, no picture, on the tile and the order', () => {
    const v = forPlayers(mk({ withheld: true }), st, { picId });
    assert.deepStrictEqual(v.panels[0].pcs, [{ name: 'someone', pic: null }]);
    assert.deepStrictEqual([v.panels[0].order.rows[0].name, v.panels[0].order.rows[0].pic], ['someone', null]);
    assert.ok(!JSON.stringify(v).includes('Secret') && !JSON.stringify(v).includes('regent'), JSON.stringify(v));
  });
  it('disguised (named: false): the word, never the party\'s file name', () => {
    const v = forPlayers(mk({ named: false }), st, { picId });
    assert.strictEqual(v.panels[0].pcs[0].name, 'someone');
    assert.strictEqual(v.panels[0].order.rows[0].name, 'someone');
    assert.ok(!JSON.stringify(v).includes('Secret'), JSON.stringify(v));
  });
  // round 2 cross-check: a PC's true self goes up only after the GM's own reveal (tonight's Unmask, or one an earlier
  // session's Table Log recorded); a true name in its note alone never does
  it('a disguised PC\'s true name shows only after a reveal, never from its note alone', () => {
    const u = { name: 'Lady Truename', portrait: 'img/true.png', since: null };
    const masked = forPlayers(mk({ unmask: u }), st, { picId });
    assert.ok(!JSON.stringify(masked).includes('Truename') && !JSON.stringify(masked).includes('imgtruepng'), JSON.stringify(masked));
    const carried = forPlayers(mk({ unmask: { ...u, since: 'S02 - Table Log.md' } }), st, { picId });
    assert.deepStrictEqual(carried.panels[0].pcs, [{ name: 'Truename', pic: '/players/pic/imgtruepng' }]);
    const tonight = forPlayers(mk({ unmask: u }), { ...st, unmask: { [R]: { on: true, name: 'Lady Truename' } } }, { picId });
    assert.strictEqual(tonight.panels[0].pcs[0].name, 'Truename');
  });
  it('a plain PC still goes up by the first word of its name, with its picture', () => {
    const v = forPlayers(mk({}), st, { picId });
    assert.deepStrictEqual(v.panels[0].pcs, [{ name: 'Secret', pic: '/players/pic/imgregentpng' }]);
    assert.strictEqual(v.panels[0].order.rows[0].name, 'Secret');
  });
});

// Final review (Critical 3): a face's ×N counts only the rows the players know as that face. With one Amber Wolf named
// and another set to unnamed, the face is "Amber Wolf" and the unnamed one is its own tile by its word: a "×2" would
// tell the players what the second row is.
describe('a face\'s count is over each row\'s public identity (final review, Critical 3)', () => {
  const { systemFor } = require('../lib/run-sheet/systems');
  const A = 'Characters/PCs/A.md';
  const W = 'Creatures/Amber Wolf.md';
  const m = { campaign: 'T', withheldWords: { person: 'someone' }, rules: systemFor('gurps-4e').describe(),
    cast: [{ note: W, unseenAs: 'Shadow' }],
    notes: { [W]: { path: W, name: 'Amber Wolf', named: true, type: 'creature', portrait: null, unseenAs: 'Shadow' } },
    pcs: [{ note: A, name: 'Ann' }], beats: [{ key: 'b', title: 'Here', place: null, spots: [] }] };
  const pc = { id: 'p', kind: 'pc', note: A, name: 'Ann', in: true, ini: 7, hp: 10, max: 10, conds: [] };
  const wolf = (id, o) => ({ id, kind: 'foe', note: W, foeKey: null, name: 'Amber Wolf', seen: true, in: true, ini: 5, hp: 10, max: 10, conds: [], ...o });
  const st = (rows) => ({ positions: { [A]: { beat: 'b', spot: null } }, panels: { b: { open: true, people: [W] } },
    fight: { id: 'f', groups: ['b'], started: true, round: 1, turn: 'p', rows } });
  it('one named, one unnamed: "Amber Wolf" and "Shadow", never "Amber Wolf ×2"', () => {
    const v = forPlayers(m, st([pc, wolf('w1', { copy: 1 }), wolf('w2', { copy: 2, seen: false })]), {});
    const names = v.panels[0].people.map((x) => x.name).sort();
    assert.deepStrictEqual(names, ['Amber Wolf', 'Shadow']);
    assert.ok(!JSON.stringify(v).includes('×2'), JSON.stringify(v.panels[0].people));
  });
  it('an undetected copy counts for nothing', () => {
    const v = forPlayers(m, st([pc, wolf('w1', { copy: 1 }), wolf('w2', { copy: 2, seen: false, undetected: true })]), {});
    assert.deepStrictEqual(v.panels[0].people.map((x) => x.name), ['Amber Wolf']);
  });
  // round 2: the order numbers copies by what the players can see, never by the GM's copy numbers
  it('the order numbers the named copies the players see, 1 up: never beside an unnamed one, never past an undetected one', () => {
    const order = (rows) => forPlayers(m, st([pc, ...rows]), {}).panels[0].order.rows.map((r) => r.name).slice(1);
    assert.deepStrictEqual(order([wolf('w1', { copy: 1, seen: false }), wolf('w2', { copy: 2 })]), ['Shadow', 'Amber Wolf']);
    assert.deepStrictEqual(order([wolf('w1', { copy: 1, seen: false, undetected: true }), wolf('w2', { copy: 2 }), wolf('w3', { copy: 3 })]), ['Amber Wolf 1', 'Amber Wolf 2']);
    assert.deepStrictEqual(order([wolf('w1', { copy: 1 }), wolf('w2', { copy: 2 })]), ['Amber Wolf 1', 'Amber Wolf 2']);
    // the GM's order, not the copy numbers', may put copy 3 first: its number is still by copy among the named
    assert.deepStrictEqual(order([wolf('w3', { copy: 3 }), wolf('w1', { copy: 1, seen: false }), wolf('w2', { copy: 2 })]), ['Amber Wolf 2', 'Shadow', 'Amber Wolf 1']);
  });
  it('two named copies still count as two', () => {
    const v = forPlayers(m, st([pc, wolf('w1', { copy: 1 }), wolf('w2', { copy: 2 })]), {});
    assert.deepStrictEqual(v.panels[0].people.map((x) => x.name), ['Amber Wolf ×2']);
  });
});

// CodeRabbit: a place whose portrait a GM map holds: the players' picture route refuses it, so the panel must not say it
// drew the place's picture; the place goes up by its name instead (or the panel's own place)
describe('a place whose portrait is a Keeper plate', () => {
  const QUAY = 'Locations/Quay.md';
  const HELD = '_attachments/quay-map.png';
  const model = { notes: { [QUAY]: { type: 'location', name: 'Quay', named: true, portrait: HELD } }, beats: [] };
  const keeper = { has: (p) => p === HELD, truth: () => false };
  let view = null;
  forPlayers(model, {}, { keeper, picId: (p) => p, picture: (p) => p, expose: (v) => { view = v; } });
  it('draws no picture for it: the caption, else the panel\'s own place', () => {
    assert.equal(view.backdrop(QUAY).backdrop, null);
    assert.equal(view.backdrop(QUAY).caption, 'Quay');
    const own = { backdrop: '/players/pic/own', caption: 'Mill' };
    assert.deepEqual(view.panelBackdrop(QUAY, () => own, null), { outcome: 'own', back: own });
    assert.notEqual(view.panelBackdrop(QUAY, () => null, null).outcome, 'itself');
  });
});

describe('the GM\'s panel list (groupKeys)', () => {
  it('never lists a PC as a person standing there, an absent player\'s PC included', () => {
    // Ben is a PC note but not in tonight's party; a scene's people name him beside Brother Venn
    const m = readRunSheet(FIXTURE, PLAN, { party: [ADA] });
    assert.deepEqual(m.pcs.map((p) => p.note), [ADA], 'Ben is not in the party tonight');
    const sc = m.scenes.find((x) => x.place);
    let s = fresh();
    s = act(s, { type: 'sceneSeed', key: sc.key, made: 'prep', people: [BEN, VENN], hidden: [], things: [], backdrop: null, place: sc.place });
    s = act(s, { type: 'sceneUp', key: sc.key, made: 'prep', companions: [], place: sc.place });
    let gm = null;
    const v = forPlayers(m, s, { withheldWords: m.withheldWords, campaign: m.campaign, picId, groupKeys: (k, g) => { gm = g; } });
    assert.deepEqual(v.panels[0].people.map((p) => p.name), ['Brother Venn'], 'the players see Venn alone');
    assert.deepEqual(gm[0].people, [VENN], 'the GM\'s layer draws no NPC face for Ben');
    assert.deepEqual(gm[0].pcs, []);
  });
  it('names the note behind each face the players see, in their drawing order (the Stage puts its × and ⤢ on them)', () => {
    const m = readRunSheet(FIXTURE, PLAN, { party: [ADA] });
    const sc = m.scenes.find((x) => x.place);
    let s = fresh();
    // Ben (an absent player's PC) is skipped by the players' loop; a person typed at the table is drawn by name
    s = act(s, { type: 'sceneSeed', key: sc.key, made: 'prep', people: [BEN, VENN, 'new:Old Tom'], hidden: [], things: [], backdrop: null, place: sc.place });
    s = act(s, { type: 'sceneUp', key: sc.key, made: 'prep', companions: [], place: sc.place });
    s = act(s, { type: 'move', pc: ADA, to: { beat: sc.key, spot: null, title: sc.name } });
    let gm = null;
    const v = forPlayers(m, s, { withheldWords: m.withheldWords, campaign: m.campaign, picId, groupKeys: (k, g) => { gm = g; } });
    const i = v.panels.findIndex((p) => p.people.length);
    assert.ok(i >= 0, JSON.stringify(v.panels));
    assert.deepEqual(v.panels[i].people.map((p) => p.name), ['Brother Venn', 'Old Tom']);
    assert.deepEqual(gm[i].tiles.people, [VENN, 'new:Old Tom'], 'one note per drawn face, Ben (never drawn) left out');
    assert.equal(gm[i].tiles.pcs.length, v.panels[i].pcs.length, 'one per PC face');
    assert.equal(gm[i].tiles.party.length, (v.panels[i].party || []).length);
    assert.ok(!('tiles' in v.panels[i]) && !JSON.stringify(v).includes('.md'), 'the notes stay out of the view');
  });
});

describe('nothing up: the campaign\'s picture behind its name (player_site.theme.campaign_image)', () => {
  const R = require('../lib/run-sheet/web/players/render');
  const COVER = '_attachments/campaign-header.jpg';
  const opts = (more) => ({ withheldWords: model.withheldWords, campaign: 'The Test', picId, keeper: { has: () => false }, picture: (p) => p, ...more });
  it('is the picture by its players\' id, drawn full-bleed with the name over it', () => {
    const v = forPlayers(model, fresh(), opts({ cover: COVER }));
    assert.equal(v.panels.length, 0);
    assert.equal(v.cover, `/players/pic/${picId(COVER)}`);
    assert.ok(!JSON.stringify(v).includes('campaign-header'), 'never the file\'s path');
    const html = R.renderPlayers(v);
    assert.match(html, /<div class="mon none cover"><img class="cov" src="\/players\/pic\/[0-9a-f]{20}" alt=""><div class="empty">The Test<\/div>/);
  });
  it('none set, or refused: the plain card as before', () => {
    const plain = (v) => { assert.ok(!('cover' in v), JSON.stringify(v)); assert.equal(R.renderPlayers(v), '<div class="mon none"><div class="empty">The Test</div></div>'); };
    plain(forPlayers(model, fresh(), opts({})));
    // a never-show word in its file name
    plain(forPlayers(model, fresh(), opts({ cover: '_attachments/campaign-secret-header.jpg', neverShow: ['secret'] })));
    // a `_meta` picture, a Keeper plate, no Keeper set at all (fail closed), not a picture, outside the vault
    plain(forPlayers(model, fresh(), opts({ cover: '_meta/campaign-header.jpg' })));
    plain(forPlayers(model, fresh(), opts({ cover: COVER, keeper: { has: (p) => p === COVER } })));
    plain(forPlayers(model, fresh(), opts({ cover: COVER, keeper: null })));
    plain(forPlayers(model, fresh(), opts({ cover: 'Documents/Notes.md' })));
    plain(forPlayers(model, fresh(), opts({ cover: '../outside.jpg' })));
    // the file not there (the index's resolver finds nothing)
    plain(forPlayers(model, fresh(), opts({ cover: COVER, picture: () => null })));
  });
  it('a panel up: no cover in the view', () => {
    const sc = model.scenes.find((x) => x.place);
    let s = fresh();
    s = act(s, { type: 'sceneSeed', key: sc.key, made: 'prep', people: [], hidden: [], things: [], backdrop: null, place: sc.place });
    s = act(s, { type: 'sceneUp', key: sc.key, made: 'prep', companions: [], place: sc.place });
    const v = forPlayers(model, s, opts({ cover: COVER }));
    assert.ok(v.panels.length > 0);
    assert.ok(!('cover' in v));
  });
});

describe('the campaign\'s picture through the real server and the players\' picture route', () => {
  const { createTableServer, listenLocal } = require('../lib/run-sheet/server');
  const { listSessions, pickSession } = require('../lib/run-sheet/sessions');
  const dirs = [];
  const open = [];
  after(async () => { for (const t of open) await t.close(); for (const d of dirs) fs.rmSync(d, { recursive: true, force: true }); });
  // a copy of the fixture with the campaign's picture set (and the file there, unless `missing`), `extra` lines under player_site
  async function serve({ image = '_attachments/campaign-header.png', missing = false, extra = '' } = {}) {
    const vault = fs.mkdtempSync(path.join(os.tmpdir(), 'rs-cover-'));
    dirs.push(vault);
    fs.cpSync(FIXTURE, vault, { recursive: true });
    if (!missing) fs.copyFileSync(path.join(vault, '_attachments', 'gate-place.png'), path.join(vault, ...image.split('/')));
    const cfg = path.join(vault, '_meta', 'vault-config.yaml');
    fs.writeFileSync(cfg, fs.readFileSync(cfg, 'utf8').replace(/player_site:(\r?\n)/, `$&  theme:$1    campaign_image: ${image}$1${extra}`));
    const picked = pickSession(listSessions(vault), 'Session 02 - The Test', vault);
    assert.ok(picked.session, picked.error);
    const t = createTableServer({ vaultPath: vault, session: picked.session, party: [], threadsCmd: null, deps: { delayMs: 20, retryMs: [20], log: () => {} } });
    const port = await listenLocal(t.server, 0);
    open.push(t);
    const base = `http://127.0.0.1:${port}`;
    await fetch(`${base}/api/model`);
    return { base, view: async () => (await fetch(`${base}/api/players/view`)).json() };
  }
  it('set and there: the view carries it by id, and the route serves the file', async () => {
    const s = await serve();
    const v = await s.view();
    assert.match(String(v.cover), /^\/players\/pic\/[0-9a-f]{20}$/, JSON.stringify(v));
    assert.ok(!JSON.stringify(v).includes('campaign-header'));
    const pic = await fetch(`${s.base}${v.cover}`);
    assert.equal(pic.status, 200);
    assert.equal(pic.headers.get('content-type'), 'image/png');
  });
  it('missing file, a never-show word in its name, or kept in _meta: no picture, the plain card', async () => {
    for (const o of [{ missing: true }, { image: '_attachments/campaign-secret.png', extra: '  never_show: [secret]\n' }, { image: '_meta/campaign-header.png' }]) {
      const v = await (await serve(o)).view();
      assert.ok(!('cover' in v), `${JSON.stringify(o)}: ${JSON.stringify(v)}`);
    }
  });
});

// The grace clocks follow what the players' view draws over the panels, decided by the server (it has the model): a drawn
// overlay holds the panels' clocks, a refused one counts nothing and holds nothing.
describe('the grace clocks under an overlay, through the real server', () => {
  const { createTableServer, listenLocal } = require('../lib/run-sheet/server');
  const { listSessions, pickSession } = require('../lib/run-sheet/sessions');
  const dirs = [];
  const open = [];
  after(async () => { for (const t of open) await t.close(); for (const d of dirs) fs.rmSync(d, { recursive: true, force: true }); });
  async function serve() {
    const vault = fs.mkdtempSync(path.join(os.tmpdir(), 'rs-cover-clock-'));
    dirs.push(vault);
    fs.cpSync(FIXTURE, vault, { recursive: true });
    const picked = pickSession(listSessions(vault), 'Session 02 - The Test', vault);
    assert.ok(picked.session, picked.error);
    const t = createTableServer({ vaultPath: vault, session: picked.session, party: [], threadsCmd: null, deps: { delayMs: 20, retryMs: [20], log: () => {} } });
    const port = await listenLocal(t.server, 0);
    open.push(t);
    const base = `http://127.0.0.1:${port}`;
    const beat = (await (await fetch(`${base}/api/model`)).json()).model.beats[0];
    const send = async (actions) => {
      const { state, rev } = await (await fetch(`${base}/api/state`)).json();
      const r = await fetch(`${base}/api/actions`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ stateId: state.stateId, base: rev, clientId: 'g1', actions }) });
      assert.equal(r.status, 200);
      return (await (await fetch(`${base}/api/state`)).json()).state;
    };
    return { beat, send };
  }
  const id = (() => { let k = 0; return () => `cc-${++k}`; })();
  const put = (beat) => ({ id: id(), type: 'move', pc: ADA, to: { beat: beat.key, spot: null, title: beat.title } });

  it('a drawn overlay holds the panel\'s clock', async () => {
    const { beat, send } = await serve();
    await send([put(beat)]);
    const s = await send([{ id: id(), type: 'overlay', pic: '_attachments/gatehouse-room.png' }]);
    assert.equal(s.upTimes[beat.key].since, null, JSON.stringify(s.upTimes));
  });

  it('a refused overlay (a withheld person) counts nothing and the panel keeps running', async () => {
    const { beat, send } = await serve();
    await send([put(beat)]);
    const s = await send([{ id: id(), type: 'overlay', note: 'Characters/NPCs/Hidden Abbot.md' }]);
    assert.ok(s.upTimes[beat.key].since, JSON.stringify(s.upTimes));
    assert.ok(!Object.keys(s.upTimes).some((k) => k.startsWith('#over|')), JSON.stringify(s.upTimes));
  });
});

// #981 review: the name a person goes by on the players' screen is the player site's, by the build's order and rules.
describe('a person\'s name as the player site shows it (#981 review)', () => {
  // A copy of the fixture with notes edited ({ rel: (text) => text }) and settings added, read again.
  function rereadAll(edits, settings = '') {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rs-players-981-'));
    made.push(dir);
    fs.cpSync(FIXTURE, dir, { recursive: true });
    for (const [rel, edit] of Object.entries(edits)) {
      const file = path.join(dir, ...rel.split('/'));
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, edit(fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : ''));
    }
    if (settings) fs.appendFileSync(path.join(dir, '_meta', 'vault-config.yaml'), settings);
    return readRunSheet(dir, PLAN, { party: [ADA, BEN] });
  }
  // QUIET with no name: and this body (and frontmatter lines added)
  const quiet = (body, fm = '') => (t) => t.replace(/name: Quiet Dead\r?\n/, fm).replace(/\n## Overview[\s\S]*$/, `\n${body}\n`);
  const venn = (fm) => (t) => t.replace('type: npc', `type: npc\n${fm}`);
  const shown = (m) => {
    let s = move(fresh(), BEN, FIGHT);
    s = act(s, { type: 'show', group: FIGHT.key, note: QUIET, on: true });
    return view(s, m).panels[0].people[0].name;
  };

  it('the gm_aliases rewrite comes before the section cut, both ways', () => {
    // the site rewrites [[Count Varga]] to [[Brother Venn]], then hides the section it heads
    const cut = rereadAll({ [QUIET]: quiet('# [[Count Varga]]\nA ferryman.'), [VENN]: venn('gm_aliases: [Count Varga]') },
      '  hide:\n    sections: [Brother Venn]\n');
    assert.equal(shown(cut), 'a stranger');
    // and a hidden "Count Varga" no longer heads anything once rewritten
    const kept = rereadAll({ [QUIET]: quiet('# [[Count Varga]]\nA ferryman.'), [VENN]: venn('gm_aliases: [Count Varga]') },
      '  hide:\n    sections: [Count Varga]\n');
    assert.equal(shown(kept), 'Brother Venn');
  });

  it('a plain heading that is a secret name is no name', () => {
    for (const [body, fm] of [['# Count Varga', 'gm_aliases: [Count Varga]\n'], ['# **Count Varga**', 'gm_aliases: [Count Varga]\n'],
      ['# Count Varga', 'unmasked_name: Count Varga\n']]) {
      const m = rereadAll({ [QUIET]: quiet(body, fm) });
      assert.equal(shown(m), 'a stranger', `${fm}${body}`);
      assert.equal(m.notes[QUIET].named, false);
    }
    // another note's secret name too
    const other = rereadAll({ [QUIET]: quiet('# Count Varga'), [VENN]: venn('gm_aliases: [Count Varga]') });
    assert.equal(shown(other), 'a stranger');
    // the reverse: a heading after it that is no secret names the note
    const after = rereadAll({ [QUIET]: quiet('# Count Varga\n\n# The Ferryman', 'gm_aliases: [Count Varga]\n') });
    assert.equal(shown(after), 'The Ferryman');
  });

  it('an anchored link shows its page, as the site prints it', () => {
    const m = rereadAll({ [QUIET]: quiet('# [[Brother Venn#Count Varga|Count Varga]]'), [VENN]: venn('gm_aliases: [Count Varga]') });
    assert.equal(shown(m), 'Brother Venn');
  });

  it('a name: the field rules hide is no name; map and handout captions too', () => {
    // a hidden `name:` is no name; the note then goes up by its file's name, as the site titles its page (cold drive D1)
    const oldTom = (t) => t.replace('name: Quiet Dead', 'name: Old Tom');
    const per = rereadAll({ [QUIET]: (t) => oldTom(t).replace('type: npc', 'type: npc\npublish_exclude_fields: [name]') });
    assert.equal(shown(per), 'Quiet Dead');
    const all = rereadAll({ [QUIET]: oldTom }, '  hide:\n    fields: [name]\n');
    assert.equal(shown(all), 'Quiet Dead');
    assert.equal(all.notes[QUIET].name, 'Old Tom');
    assert.equal(all.mapNotes[MAP].named, false);
    // the reverse: nothing hides it
    assert.equal(shown(model), 'Quiet Dead');
    assert.equal(model.mapNotes[MAP].name, 'Map of the Gate');
    assert.equal(model.mapNotes[MAP].named, true);
  });

  it('hide settings the reader refuses: no heading names anyone', () => {
    const m = rereadAll({ [QUIET]: quiet('# Old Tom') }, '  hide:\n    sections: [Ferry, {a: 1}]\n');
    assert.equal(shown(m), 'a stranger');
    assert.ok(m.warnings.some((w) => w.kind === 'unreadable-settings'));
    assert.equal(shown(rereadAll({ [QUIET]: quiet('# Old Tom') })), 'Old Tom');
  });

  it('hide.sections refused but hide.fields valid: the field exclusion is kept, name: stays hidden (CodeRabbit, #1032)', () => {
    const oldTom = (t) => t.replace('name: Quiet Dead', 'name: Old Tom');
    const m = rereadAll({ [QUIET]: oldTom }, '  hide:\n    sections: [Ferry, {a: 1}]\n    fields: [name]\n');
    assert.equal(shown(m), 'Quiet Dead');
    assert.ok(m.warnings.some((w) => w.kind === 'unreadable-settings'));
    // the reverse: with no field exclusion the readable name still shows
    assert.equal(shown(rereadAll({ [QUIET]: oldTom }, '  hide:\n    sections: [Ferry, {a: 1}]\n')), 'Old Tom');
  });

  it('round 2: a secret inside a longer heading is no name, on word boundaries', () => {
    const cases = [['# Count Varga, the Ferryman', 'gm_aliases: [Count Varga]\n'], ['# The Ferryman (Count Varga)', 'gm_aliases: [Count Varga]\n'],
      ['# [[Count Varga]] the Ferryman', 'gm_aliases: [Count Varga]\n'], ['# [[Brother Venn]] (Count Varga)', 'gm_aliases: [Count Varga]\n'],
      ['# Count Varga', 'gm_aliases: [Varga]\n'], ['# Count_Varga', 'gm_aliases: [Count Varga]\n'], ['# **Count_Varga**', 'gm_aliases: [Count Varga]\n']];
    // never the secret: no name at all, or (a link by it) the name the site rewrites it to
    for (const [body, fm] of cases) assert.ok(!/varga/i.test(shown(rereadAll({ [QUIET]: quiet(body, fm) }))), `${fm}${body}`);
    assert.equal(shown(rereadAll({ [QUIET]: quiet('# Count Varga, the Ferryman', 'gm_aliases: [Count Varga]\n') })), 'a stranger');
    // the reverse: a short secret inside an unrelated word is no match
    assert.equal(shown(rereadAll({ [QUIET]: quiet('# The Vargas Ferryman', 'gm_aliases: [Varga]\n') })), 'The Vargas Ferryman');
  });

  it('round 2: the GM keeps the true name; only the players\' side is filtered', () => {
    const m = rereadAll({ [QUIET]: quiet('# Count Varga', 'gm_aliases: [Count Varga]\n') });
    assert.equal(m.notes[QUIET].name, 'Count Varga');
    assert.equal(m.cast.find((c) => c.note === QUIET).name, 'Count Varga');
    assert.equal(shown(m), 'a stranger');
    assert.ok(!JSON.stringify(view(move(fresh(), BEN, FIGHT), m)).includes('Count Varga'));
  });

  it('round 2: a note\'s own true name another note unmasks to stays its own', () => {
    const ROOK = 'Characters/NPCs/Captain Rook.md';
    const m = rereadAll({ [QUIET]: quiet('# The Masked Man', 'unmasked_name: "[[Captain Rook]]"\n'),
      [ROOK]: () => '---\ntype: npc\n---\n# Captain Rook\n' });
    assert.equal(m.notes[ROOK] ? m.notes[ROOK].named : m.cast.find((c) => c.note === ROOK).named, true);
    assert.equal(shown(m), 'The Masked Man');
  });

  it('round 2: the secret set holds when the settings are refused; hide.fields refused hides name:', () => {
    const refused = rereadAll({ [QUIET]: quiet('', 'name: Count Varga\ngm_aliases: [Count Varga]\n') }, '  hide:\n    sections: [Ferry, {a: 1}]\n');
    assert.equal(shown(refused), 'a stranger');
    const fields = rereadAll({ [QUIET]: (t) => t.replace('name: Quiet Dead', 'name: Old Tom') }, '  hide:\n    fields: [name, {a: 1}]\n');
    assert.equal(shown(fields), 'Quiet Dead');
    // the reverse: an unrelated refused setting leaves name: naming the note
    assert.equal(shown(rereadAll({}, '  hide:\n    sections: [Ferry, {a: 1}]\n')), 'Quiet Dead');
  });

  it('round 2: the rewrite prints a display title, which a hidden section cuts', () => {
    const m = rereadAll({ [QUIET]: quiet('# [[Count Varga]]\nA ferryman.'), [VENN]: venn('title: The Ferryman\ngm_aliases: [Count Varga]') },
      '  hide:\n    sections: [The Ferryman]\n');
    assert.equal(shown(m), 'a stranger');
  });

  it('a withheld word is no name', () => {
    const m = rereadAll({ [QUIET]: quiet('# [[Lodge]]'), 'Characters/NPCs/Lodge.md': () => '---\ntype: npc\nwithheld: true\n---\n' });
    assert.equal(m.notes[QUIET].named, false);
  });
});


// #981 on the Stage: the issue's three shapes, each a heading the player site withholds, name no one anywhere on the
// players' screen: a person Shown on a panel, the fight order (Brother Venn is the fight's ally), the overlay (Quiet Dead,
// who has a face), a place's caption and a paper's caption. The GM's own model keeps the true name.
describe('a withheld heading names no one on the players\' screen (#981, the Stage)', () => {
  function rereadAll(edits, settings = '') {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rs-players-981s-'));
    made.push(dir);
    fs.cpSync(FIXTURE, dir, { recursive: true });
    for (const [rel, edit] of Object.entries(edits)) {
      const file = path.join(dir, ...rel.split('/'));
      fs.writeFileSync(file, edit(fs.readFileSync(file, 'utf8')));
    }
    if (settings) fs.appendFileSync(path.join(dir, '_meta', 'vault-config.yaml'), settings);
    return readRunSheet(dir, PLAN, { party: [ADA, BEN] });
  }
  const PAPER = "Chapters/Chapter 1/Props/Ash's Note.md";
  // a note's `name:` taken off, these frontmatter lines added, and this heading put first in its body
  const headed = (fm, head) => (t) => t.replace(/^name: .*\r?\n/m, '').replace(/^type: /m, `${fm}type: `).replace(/^---\r?\n\r?\n/m, `---\n\n${head}\n\n`);
  const SHAPES = [
    ['a stub page\'s cut', 'publish: stub\npublish_include_sections: [Public]\n', '# Count Varga\n\n## Public\nA ferryman.', ''],
    ['a hidden section', '', '# Count Varga\nThe ferryman.', '  hide:\n    sections: [Count Varga]\n'],
    ['a gm_aliases label', 'gm_aliases: [Count Varga]\n', '# [[Ferryman|Count Varga]]', ''],
  ];
  // every players'-side surface at once: Venn Shown and in the fight's order, Quiet Dead over everything, the Gate as a
  // place caption, the paper as a caption
  const surfaces = (m) => {
    let s = fightAt(move(fresh(), BEN, FIGHT), FIGHT, { m });
    s = act(s, { type: 'show', group: FIGHT.key, note: VENN, on: true });
    const fight = view(s, m);
    const over = forPlayers(m, act(s, { type: 'overlay', note: QUIET }), { withheldWords: m.withheldWords, picId, keeper: { has: () => false, truth: () => false } });
    const gate = view(act(move(fresh(), BEN, FIGHT), { type: 'backdrop', group: FIGHT.key, note: GATE }), m);
    const paper = view(act(move(fresh(), BEN, FIGHT), { type: 'backdrop', group: FIGHT.key, note: PAPER }), m);
    return { fight, over, gate, paper };
  };

  for (const [what, fm, head, settings] of SHAPES) {
    it(`${what}: no surface names Count Varga; the GM still does`, () => {
      const m = rereadAll({ [VENN]: headed(fm, head), [QUIET]: headed(fm, head), [GATE]: headed(fm, head), [PAPER]: headed(fm, head) }, settings);
      const v = surfaces(m);
      // the checks mean something: Venn is on the panel and in the order, the paper and the Gate are up
      assert.ok(v.fight.panels[0].people.length >= 1 && v.fight.panels[0].order.rows.length >= 3, JSON.stringify(v.fight.panels[0]));
      assert.ok(v.over.overlay && v.over.overlay.pic, 'Quiet Dead\'s face is up');
      for (const [k, x] of Object.entries(v)) assert.doesNotMatch(JSON.stringify(x), /Varga/, `${what}: ${k}`);
      assert.equal(m.notes[VENN].name, 'Count Varga', 'the GM keeps the true name');
      assert.equal(m.placeNotes[GATE].title, 'Count Varga', 'the GM\'s place title too');
    });
  }

  it('the reverse: a heading the site publishes names the person, the place and the paper everywhere', () => {
    const fm = 'publish: stub\npublish_include_sections: [Count Varga]\n';
    const m = rereadAll({ [VENN]: headed(fm, '# Count Varga\nThe ferryman.'), [QUIET]: headed(fm, '# Count Varga\nThe ferryman.'), [GATE]: headed('', '# Count Varga'), [PAPER]: headed('', '# Count Varga') });
    const v = surfaces(m);
    assert.ok(v.fight.panels[0].people.some((p) => p.name === 'Count Varga'), JSON.stringify(v.fight.panels[0].people));
    assert.ok(orderNames(v.fight).includes('Count Varga'), JSON.stringify(orderNames(v.fight)));
    assert.equal(v.over.overlay.caption, 'Count Varga');
    assert.equal(v.gate.panels[0].caption, 'Count Varga');
    assert.equal(v.paper.panels[0].caption, 'Count Varga');
  });
});

// #981 follow-up: a group note's `name:` (cast.js readGroups) is the GM's Add box's word only. No players'-side path reads
// it: its stat lines join a fight as foe rows of the group's note, and a foe row goes up by person(), which names only a
// person (npc, creature, pc), so even seen they go by the unseen word; Show, a backdrop and an overlay of the group note
// are refused for the same reason. Pinned here, with its name hidden and not hidden alike.
describe('a group note\'s name never reaches the players\' screen (#981 follow-up)', () => {
  const GROUP = 'Groups/Saltmarsh Brawl.md';
  const groupNote = (fm) => `---\ntype: npc_group\nname: Count Varga\n${fm}---\n\n## Tallowmen (x2)\n\nHP 14, AC 12\n`;
  function withGroup(fm) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rs-players-981g-'));
    made.push(dir);
    fs.cpSync(FIXTURE, dir, { recursive: true });
    fs.mkdirSync(path.join(dir, 'Groups'), { recursive: true });
    fs.writeFileSync(path.join(dir, ...GROUP.split('/')), groupNote(fm));
    return readRunSheet(dir, PLAN, { party: [ADA, BEN] });
  }
  for (const [what, fm] of [['hidden by publish_exclude_fields', 'publish_exclude_fields: [name]\n'], ['not hidden', '']]) {
    it(`its name ${what}: the GM's Add box has it; no players' surface does`, () => {
      const m = withGroup(fm);
      const g = (m.groups || []).find((x) => x.note === GROUP);
      assert.ok(g && g.lines.length >= 1, JSON.stringify(m.groups));
      assert.equal(g.name, 'Count Varga', 'the GM\'s Add box names the group');
      let s = fightAt(move(fresh(), BEN, FIGHT), FIGHT, { m });
      const before = orderNames(view(s, m)).length;
      const add = M.joinRows({ model: m, derived: RS.derive(m, s), state: s, fight: s.fight, add: { lines: { note: GROUP, picks: [{ at: 0, count: 2 }] } }, idBase: 'g' });
      assert.equal(add.refused, null);
      s = F(s, { type: 'fightJoin', rows: add.rows.map((r) => ({ ...r, seen: true })), tick: [], groups: add.groups, thresholds: add.thresholds, label: '' });
      assert.ok(s.fight.rows.some((r) => r.note === GROUP), 'the lines joined the fight');
      assert.equal(orderNames(view(s, m)).length, before + 2, 'and are in the players\' order (so the check means something)');
      s = act(s, { type: 'show', group: FIGHT.key, note: GROUP, on: true });
      const views = [view(s, m), view(act(s, { type: 'backdrop', group: FIGHT.key, note: GROUP }), m),
        forPlayers(m, act(s, { type: 'overlay', note: GROUP }), { withheldWords: m.withheldWords, picId, keeper: { has: () => false, truth: () => false } })];
      for (const v of views) assert.doesNotMatch(JSON.stringify(v), /Varga|Saltmarsh/, JSON.stringify(v).slice(0, 400));
    });
  }
});
