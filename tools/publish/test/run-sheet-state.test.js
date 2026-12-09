'use strict';
const { describe, it } = require('node:test');
const assert = require('node:assert');
const path = require('node:path');
const { readRunSheet } = require('../lib/run-sheet/read');
const RS = require('../lib/run-sheet/web/state');

const FIXTURE = path.join(__dirname, 'fixtures', 'run-sheet-app');
const PLAN = 'Chapters/Chapter 1/Sessions/Session 02/Session 02 - The Test - Plan.md';
const ADA = 'Characters/PCs/Ada Moss.md';
const BEN = 'Characters/PCs/Ben Hart.md';
const LUCAN = 'Characters/NPCs/Lucan Grey.md';
const model = readRunSheet(FIXTURE, PLAN, { party: [ADA, BEN] });
const GATE = model.beats[0];
const TOWER = model.beats[1];
const HUB = model.beats[2];
const T0 = '2026-11-20T19:00:00.000Z';
const at = (n) => new Date(Date.parse(T0) + n * 60000).toISOString();

let n = 0;
const act = (a) => ({ id: `t-${++n}`, ...a });
// a Fight from a scene sends who it saw could be seen there (fix wave FG): as a current page would, from the state it acts on
const Stage = require('../lib/run-sheet/web/stage-state');
const printed = (s, a) => (a.type === 'fightStart' && typeof a.scene === 'string' && a.scenePrint === undefined ? { ...a, scenePrint: Stage.seenPrint(s, a.scene) } : a);
const run = (actions, start) => actions.reduce((s, a, i) => RS.reduce(s, act(printed(s, a)), at(i)), start || fresh());
const fresh = () => RS.emptyState({ stateId: 'chapter-1--session-02', session: model.session.index, plan: PLAN });
const to = (b, spot) => ({ beat: b.key, spot: spot || null, title: b.title });
const deepFreeze = (o) => { Object.values(o).forEach((v) => { if (v && typeof v === 'object') deepFreeze(v); }); return Object.freeze(o); };
const clone = (o) => JSON.parse(JSON.stringify(o));

// a hand-made model with an ally that has two copies
const allyModel = () => {
  const m = clone(model);
  const foe = (name, key, hpNow) => ({ key, note: 'Characters/NPCs/Guard.md', name, ally: true, ac: 12, hp: 11, hpNow });
  m.beats[0].foes = [foe('Guard 1', 'k.foe.g', 8), foe('Guard 2', 'k.foe.g~2', null)];
  m.beats[2].foes = [foe('Guard 1', 'h.foe.g', null)];
  return m;
};

describe('run sheet state', () => {
  it('an untouched session derives an empty record', () => {
    const d = RS.derive(model, fresh());
    assert.strictEqual(d.reached.size, 0);
    assert.deepStrictEqual(d.whereEnded.map((w) => w.status), ['unplaced', 'unplaced']);
    assert.strictEqual(d.notReached.length, model.beats.filter((b) => !b.contingency).length);
    assert.deepStrictEqual(d.pointsBy, { landed: [], missed: [], overtaken: [], open: [] });
    assert.deepStrictEqual(d.vitals.map((v) => v.rowId), [ADA, BEN, LUCAN]);
    assert.strictEqual(d.vitals[0].hp, 22);
    assert.strictEqual(d.vitals[0].max, 30);
    assert.deepStrictEqual(d.vitalsRecorded, []);
    assert.deepStrictEqual(d.orphans, []);
    assert.deepStrictEqual(d.log, []);
  });

  it('a beat the party left without a mark is reached', () => {
    const s = run([{ type: 'move', pc: ADA, to: to(GATE) }, { type: 'move', pc: ADA, to: to(TOWER) }]);
    const d = RS.derive(model, s);
    assert.ok(d.reached.has(GATE.key));
    assert.ok(!d.notReached.some((b) => b.key === GATE.key));
    assert.deepStrictEqual(d.pointsBy.open.filter((p) => p.beat === GATE.key).map((p) => p.key), GATE.points.map((p) => p.key));
    assert.ok(d.notReached.some((b) => b.key === HUB.key));
  });

  it('only GM-set vitals are recorded', () => {
    let s = run([{ type: 'endSet', vitals: { [ADA]: { hp: 15 } } }]);
    let d = RS.derive(model, s);
    assert.strictEqual(d.vitalsRecorded.length, 1);
    assert.deepStrictEqual([d.vitalsRecorded[0].rowId, d.vitalsRecorded[0].hp, d.vitalsRecorded[0].max], [ADA, 15, 30]);
    // conditions only: a blank HP cell (Review R4)
    s = run([{ type: 'endSet', vitals: { [BEN]: { conditions: 'poisoned' } } }]);
    d = RS.derive(model, s);
    assert.strictEqual(d.vitalsRecorded.length, 1);
    assert.strictEqual(d.vitalsRecorded[0].hp, null);
    assert.strictEqual(d.vitalsRecorded[0].conditions, 'poisoned');
    assert.strictEqual(d.vitals.find((v) => v.rowId === BEN).hp, 20);
  });

  // CodeRabbit on #887: a figure blanked in the end panel goes as null (JSON keeps it; undefined it drops) and clears
  it('a blank end-panel figure, sent as null through JSON, clears the saved one', () => {
    const sent = JSON.parse(JSON.stringify({ type: 'endSet', vitals: { [ADA]: { hp: null } } }));
    let s = run([{ type: 'endSet', vitals: { [ADA]: { hp: 15 } } }, sent]);
    assert.strictEqual('hp' in s.end.vitals[ADA], false);
    const d = RS.derive(model, s);
    assert.strictEqual(d.vitals.find((v) => v.rowId === ADA).hp, 22);
  });

  it("rowIds: a PC's path, an ally's path, #2 for its second copy", () => {
    const d = RS.derive(allyModel(), fresh());
    const G = 'Characters/NPCs/Guard.md';
    assert.deepStrictEqual(d.vitals.map((v) => v.rowId), [ADA, BEN, G, `${G}#2`]);
    assert.deepStrictEqual(d.vitals.map((v) => v.copy || 1), [1, 1, 1, 2]);
    assert.strictEqual(d.vitals[2].hp, 8);
    assert.strictEqual(d.vitals[3].hp, 11);
  });

  it('ally copies are numbered in vitals', () => {
    const d = RS.derive(allyModel(), fresh());
    assert.deepStrictEqual(d.vitals.filter((v) => v.ally).map((v) => v.name), ['Guard 1', 'Guard 2']);
  });

  it('reduce leaves rev and recordHash alone', () => {
    const s0 = { ...fresh(), rev: 7, recordHash: 'abc' };
    const s1 = RS.reduce(s0, act({ type: 'jot', beat: GATE.key, spot: null, text: 'hi' }), at(1));
    assert.strictEqual(s1.rev, 7);
    assert.strictEqual(s1.recordHash, 'abc');
    assert.strictEqual(s1.stateId, s0.stateId);
  });

  it('an action id already applied is dropped', () => {
    const a = act({ type: 'mark', point: GATE.points[0].key, mark: 'landed', beat: GATE.key, beatTitle: GATE.title, text: 'the tracks' });
    const s1 = RS.reduce(fresh(), a, at(1));
    const s2 = RS.reduce(s1, { ...a, mark: 'missed' }, at(2));
    assert.strictEqual(s2, s1);
    assert.strictEqual(s2.points[GATE.points[0].key].mark, 'landed');
  });

  it('applied keeps the last 500 ids', () => {
    let s = fresh();
    for (let i = 0; i < 510; i++) s = RS.reduce(s, { id: `x-${i}`, type: 'jot', beat: null, spot: null, text: String(i) }, at(0));
    assert.strictEqual(s.applied.length, 500);
    assert.strictEqual(s.applied[0], 'x-10');
    assert.strictEqual(s.applied[499], 'x-509');
  });

  it('re-applying pending actions on a newer state lands each once', () => {
    const a1 = act({ type: 'jot', beat: GATE.key, spot: null, text: 'one' });
    const a2 = act({ type: 'jot', beat: GATE.key, spot: null, text: 'two' });
    const serverState = RS.reduce(fresh(), a1, at(1));
    const merged = [a1, a2].reduce((s, a) => RS.reduce(s, a, at(2)), serverState);
    assert.deepStrictEqual(merged.jots.map((j) => j.text), ['one', 'two']);
  });

  it('cyclePoint goes landed, missed, overtaken, clear', () => {
    assert.strictEqual(RS.cyclePoint(''), 'landed');
    assert.strictEqual(RS.cyclePoint('landed'), 'missed');
    assert.strictEqual(RS.cyclePoint('missed'), 'overtaken');
    assert.strictEqual(RS.cyclePoint('overtaken'), '');
    assert.strictEqual(RS.cyclePoint(undefined), 'landed');
  });

  it('a marked point reaches its beat', () => {
    const p = TOWER.points[0] || GATE.points[1];
    const owner = TOWER.points[0] ? TOWER : GATE;
    const s = run([{ type: 'mark', point: p.key, mark: 'landed', beat: owner.key, beatTitle: owner.title, text: p.text }]);
    const d = RS.derive(model, s);
    assert.ok(d.reached.has(owner.key));
    assert.deepStrictEqual(d.pointsBy.landed.map((x) => [x.key, x.beatTitle, x.text]), [[p.key, owner.title, p.text]]);
    const cleared = run([{ type: 'mark', point: p.key, mark: '' , beat: owner.key, beatTitle: owner.title, text: p.text }], s);
    assert.ok(!(p.key in cleared.points));
  });

  describe('a hub place own points (decision 4)', () => {
    const withSpotPoints = () => {
      const m = clone(model);
      const hub = m.beats.find((b) => b.key === HUB.key);
      hub.spots = [{ key: `${HUB.key}-spot-a`, name: 'The chapel', note: null, md: '', people: [], points: [{ key: `${HUB.key}-spot-a-pt-1`, text: 'The knife is hers', box: true }, { key: `${HUB.key}-spot-a-pt-2`, text: 'She will not say why', box: true }] }];
      return { m, hub, sp: hub.spots[0] };
    };
    const mark = (hub, sp, p, how) => ({ type: 'mark', point: p.key, mark: how, beat: hub.key, beatTitle: `${hub.title} · ${sp.name}`, text: p.text });

    it('a landed place point counts like a beat point, and the row says the place', () => {
      const { m, hub, sp } = withSpotPoints();
      const s = run([mark(hub, sp, sp.points[0], 'landed'), mark(hub, sp, sp.points[1], 'missed')]);
      const d = RS.derive(m, s);
      assert.deepStrictEqual(d.pointsBy.landed.map((x) => [x.key, x.beat, x.beatTitle, x.text]), [[sp.points[0].key, hub.key, `${hub.title} · The chapel`, 'The knife is hers']]);
      assert.deepStrictEqual(d.pointsBy.missed.map((x) => x.key), [sp.points[1].key]);
      assert.ok(d.reached.has(hub.key));
      assert.deepStrictEqual(d.orphans.filter((o) => o.kind === 'point'), []);
    });

    it('an unmarked place point is open once the beat is reached, and not before', () => {
      const { m, hub, sp } = withSpotPoints();
      assert.deepStrictEqual(RS.derive(m, fresh()).pointsBy.open.filter((x) => x.beat === hub.key), []);
      const d = RS.derive(m, run([{ type: 'stop', beat: hub.key, title: hub.title }]));
      assert.deepStrictEqual(d.pointsBy.open.filter((x) => x.beat === hub.key).map((x) => x.key), sp.points.map((p) => p.key));
    });

    // Sol I3: the reducer records visits by spot, so a hub place's open points read "reached" only for a place that was
    it('a hub place point is open only once that place was reached, not when another place of the beat was', () => {
      const { m, hub, sp } = withSpotPoints();
      const other = { key: `${HUB.key}-spot-b`, name: 'The ferry', note: null, md: '', people: [], points: [{ key: `${HUB.key}-spot-b-pt-1`, text: 'The ferry is late', box: true }] };
      hub.spots.push(other);
      const open = (s) => RS.derive(m, s).pointsBy.open.filter((x) => x.beat === hub.key).map((x) => x.key).sort();
      const at = (spot) => run([{ type: 'move', pc: ADA, to: to(hub, spot.key) }]);
      assert.deepStrictEqual(open(at(sp)), sp.points.map((p) => p.key).sort(), 'only the chapel was reached');
      assert.deepStrictEqual(open(at(other)), [other.points[0].key]);
      assert.deepStrictEqual(open(fresh()), []);
      // the beat's own points are open once the beat is reached, whichever place
      hub.points = [{ key: `${HUB.key}-pt-1`, text: 'Whole scene', box: true }];
      assert.ok(open(at(other)).includes(`${HUB.key}-pt-1`));
    });

    // PRENTICE review I1 (fix wave FQ): a place played with no PC placed there (decision 5) is reached by its own marks, by
    // being put up, or by a fight there, so its other open points stay under Reached but not landed
    it('a hub place played without a PC: ▶ it, tick one point, the other is open', () => {
      const { m, hub, sp } = withSpotPoints();
      const other = { key: `${HUB.key}-spot-b`, name: 'The ferry', note: null, md: '', people: [], points: [{ key: `${HUB.key}-spot-b-pt-1`, text: 'The ferry is late', box: true }] };
      hub.spots.push(other);
      const open = (s) => RS.derive(m, s).pointsBy.open.filter((x) => x.beat === hub.key).map((x) => x.key).sort();
      // the reproduced scenario: ▶ the chapel, nobody placed, tick "The knife is hers"
      let s = run([{ type: 'sceneUp', key: sp.key }, mark(hub, sp, sp.points[0], 'landed')]);
      assert.deepStrictEqual(open(s), [sp.points[1].key], 'Hale\'s clue is listed, the ferry\'s is not');
      // a mark alone reaches the place
      assert.deepStrictEqual(open(run([mark(hub, sp, sp.points[0], 'missed')])), [sp.points[1].key]);
      // put up and taken down since, nothing marked: still reached
      assert.deepStrictEqual(open(run([{ type: 'openPanel', group: sp.key }, { type: 'closePanel', group: sp.key }])), sp.points.map((p) => p.key).sort());
      // a fight's panel there, running or the Stage scene of an ended one
      // changed on purpose by the final review round 2 (I2): a fight set up there and not yet played reaches nothing; Start does
      const foe = { id: 'k1', kind: 'foe', note: null, foeKey: null, name: 'Knife', addedNew: true, seen: true, in: true, ini: 5, hp: 10, max: 10, conds: [] };
      s = run([{ type: 'fightStart', beat: hub.key, scene: sp.key, title: 'Knives', groups: [sp.key], rows: [foe], thresholds: [] }]);
      assert.deepStrictEqual(open(s), [], 'set up, not played');
      s = run([{ type: 'fightNext', fight: s.fight.id, from: null, round: 0 }], s);
      assert.deepStrictEqual(open(s), sp.points.map((p) => p.key).sort(), 'a running fight there');
      s = run([{ type: 'fightEnd', fight: s.fight.id }], s);
      assert.deepStrictEqual(open(s), sp.points.map((p) => p.key).sort(), 'an ended fight there');
      // its place's note Shown elsewhere is no longer a sign (PRENTICE final review, I2: the note is not kept per beat; its
      // own panel put up is the sign, as above)
      const noted = clone(m);
      noted.beats.find((b) => b.key === hub.key).spots[0].note = 'Locations/Chapel.md';
      assert.deepStrictEqual(RS.derive(noted, run([{ type: 'show', group: 'elsewhere', note: 'Locations/Chapel.md', on: true }])).pointsBy.open.map((x) => x.key).sort(), []);
      // nothing at all: not reached
      assert.deepStrictEqual(open(fresh()), []);
    });

    // PRENTICE final review, I2: one place in two hubs. Putting up beat 2's chapel says nothing of beat 5's
    it('the same place in two hubs: putting it up in one leaves the other unreached', () => {
      const m = clone(model);
      const chapel = (b, tag) => ({ key: `${b.key}.spot.${tag}`, name: 'The chapel', note: 'Locations/Chapel.md', md: '', people: [], points: [{ key: `${b.key}.spot.${tag}.pt`, text: `Chapel clue ${tag}`, box: true }] });
      const ferry = (b) => ({ key: `${b.key}.spot.ferry`, name: 'The ferry', note: null, md: '', people: [], points: [] });
      const [b2, b5] = [m.beats[1], m.beats[2]];
      b2.spots = [chapel(b2, 'two'), ferry(b2)];
      b5.spots = [chapel(b5, 'five'), ferry(b5)];
      // the GM's ▶ of beat 2's chapel: its panel up with its place (openPanel marks the note shown)
      const s = run([{ type: 'openPanel', group: b2.spots[0].key, place: 'Locations/Chapel.md' }]);
      assert.ok(s.shownEver['Locations/Chapel.md'], 'the note was Shown');
      const d = RS.derive(m, s);
      assert.deepStrictEqual(d.pointsBy.open.map((x) => x.key), [b2.spots[0].points[0].key], 'beat 5\'s chapel clue is not reached');
      assert.ok(d.notReached.some((b) => b.key === b5.key));
    });

    // Sol final review (Minor): a hub whose place was put up is reached itself, never under "not reached" beside that place's
    // open points
    it('a hub whose place was put up, nobody placed, is reached and not listed as not reached', () => {
      const { m, hub, sp } = withSpotPoints();
      hub.spots.push({ key: `${HUB.key}-spot-b`, name: 'The ferry', note: null, md: '', people: [], points: [] });
      // an earlier beat played, then the chapel put up without a PC, a mark or a jot
      const s = run([{ type: 'move', pc: ADA, to: to(GATE) }, { type: 'openPanel', group: sp.key }]);
      const d = RS.derive(m, s);
      assert.deepStrictEqual(d.pointsBy.open.filter((x) => x.beat === hub.key).map((x) => x.key).sort(), sp.points.map((p) => p.key).sort());
      assert.ok(d.reached.has(hub.key));
      assert.ok(!d.notReached.some((b) => b.key === hub.key), 'not both reached and not reached');
    });

    // Sol review I4 (fix wave FQ): Attach moves a PC from an old spot key to the new one, and her recorded visit with her
    it('attaching a hub spot moves its visit too, so the place stays reached', () => {
      const { m, hub, sp } = withSpotPoints();
      const old = `${HUB.key}.spot.old`; // a real spot key: the attach rewrites that key alone
      hub.spots.push({ key: `${HUB.key}-spot-b`, name: 'The ferry', note: null, md: '', people: [], points: [] });
      let s = run([{ type: 'move', pc: ADA, to: to(hub, old) }]);
      assert.ok(s.visited[hub.key].spots[old]);
      s = run([{ type: 'attach', from: old, to: sp.key }], s);
      assert.strictEqual(s.positions[ADA].spot, sp.key);
      assert.ok(s.visited[hub.key].spots[sp.key], 'the visit moved with her');
      assert.strictEqual(s.visited[hub.key].spots[old], undefined);
      assert.deepStrictEqual(RS.derive(m, s).pointsBy.open.filter((x) => x.beat === hub.key).map((x) => x.key).sort(), sp.points.map((p) => p.key).sort());
    });

    // Sol final review (I): the chosen spot is in another hub. The PC, her visit and her jots there go to that hub too
    it('attaching a hub spot to a place in another hub moves the PC, the visit and the jots to that hub', () => {
      const m = clone(model);
      const tower = m.beats.find((b) => b.key === TOWER.key);
      const chapel = { key: `${TOWER.key}.spot.chapel`, name: 'The chapel', note: null, md: '', people: [], points: [{ key: `${TOWER.key}.spot.chapel.pt`, text: 'The knife is hers', box: true }] };
      tower.spots = [chapel, { key: `${TOWER.key}.spot.ferry`, name: 'The ferry', note: null, md: '', people: [], points: [] }];
      const old = `${HUB.key}.spot.old`;
      let s = run([{ type: 'move', pc: ADA, to: to(HUB, old) }, { type: 'jot', beat: HUB.key, spot: old, text: 'Candles lit' }]);
      s = run([{ type: 'attach', from: old, to: chapel.key, title: TOWER.title }], s);
      assert.deepStrictEqual(s.positions[ADA], { beat: TOWER.key, spot: chapel.key });
      assert.ok(s.visited[TOWER.key] && s.visited[TOWER.key].spots[chapel.key], 'the visit moved to the new hub');
      // fix wave FE (Sol FS review, PRENTICE FS M1): the old hub's emptied visit goes with it, not left behind empty
      assert.strictEqual(s.visited[HUB.key], undefined);
      assert.deepStrictEqual([s.jots[0].beat, s.jots[0].spot], [TOWER.key, chapel.key]);
      const d = RS.derive(m, s);
      assert.strictEqual(d.whereEnded.find((w) => w.pc === ADA).status, 'spot', 'she stands at the new chapel, not the old hub');
      assert.ok(d.pointsBy.open.some((x) => x.key === chapel.points[0].key), 'the new chapel\'s point is reached but not landed');
    });

    // Sol FS review (I) and PRENTICE FS M1: visit only the old hub's chapel, fight there, then the Plan moves the chapel to
    // another hub and the GM attaches it. The old hub is not reached any more (its point is not "Reached but not landed"),
    // the fight is the new hub's ("+ the planned foes" offers the new hub's foes), and the record files it there
    it('attaching across hubs takes the old hub\'s emptied visit away and moves the fight\'s beat, running or ended', () => {
      const FM = require('../lib/run-sheet/web/fight-math');
      const m = clone(model);
      const hub = m.beats.find((b) => b.key === HUB.key);
      const tower = m.beats.find((b) => b.key === TOWER.key);
      const chapel = { key: `${TOWER.key}.spot.chapel`, name: 'The chapel', note: null, md: '', people: [], points: [] };
      tower.spots = [chapel, { key: `${TOWER.key}.spot.ferry`, name: 'The ferry', note: null, md: '', people: [], points: [] }];
      hub.points = [{ key: `${HUB.key}.pt.dawn`, text: 'Dawn breaks', box: true }];
      const foe = (key, name, note) => ({ key, note, name, ally: false, ac: 12, hp: 9, init: 1 });
      hub.foes = [foe(`${HUB.key}.foe.guard`, 'Old Hub Guard', 'Characters/NPCs/Brother Ash.md')];
      tower.foes = [foe(`${TOWER.key}.foe.wolf`, 'New Hub Wolf', 'Creatures/Frost Wolf.md')];
      const old = `${HUB.key}.spot.old`;
      const ok = (s) => {
        const d = RS.derive(m, s);
        assert.strictEqual(s.visited[HUB.key], undefined, 'the old hub\'s emptied visit is gone');
        assert.ok(d.notReached.some((b) => b.key === HUB.key), 'the old hub is not reached');
        assert.ok(!d.pointsBy.open.some((x) => x.key === `${HUB.key}.pt.dawn`), 'its point is not "Reached but not landed"');
        assert.ok(d.reached.has(TOWER.key));
      };
      const begin = [{ type: 'move', pc: ADA, to: to(HUB, old) }, { id: 'xf1', type: 'fightStart', beat: HUB.key, scene: old, title: 'Knives', groups: [old], rows: [], thresholds: [] }];
      // the running fight
      let s = run([...begin, { type: 'attach', from: old, to: chapel.key, title: TOWER.title }]);
      ok(s);
      assert.strictEqual(s.fight.beat, TOWER.key, 'the running fight is the new hub\'s');
      const offer = FM.joinRows({ model: m, derived: RS.derive(m, s), state: s, fight: s.fight, add: { beat: s.fight.beat, foesOnly: true }, idBase: 'p' });
      assert.deepStrictEqual(offer.rows.map((r) => r.note), ['Creatures/Frost Wolf.md'], '"+ the planned foes" offers the new hub\'s foes');
      assert.ok(s.events.filter((e) => e.fight).every((e) => e.beat === TOWER.key), 'its Log lines too');
      // an ended fight
      let e = run([...begin.map((x) => ({ ...x, ...(x.id ? { id: 'xf2' } : {}) })), { type: 'fightEnd', fight: 'xf2' }, { type: 'attach', from: old, to: chapel.key, title: TOWER.title }]);
      ok(e);
      assert.strictEqual(e.fights[0].beat, TOWER.key, 'the ended fight is filed under the new hub');
      assert.ok(e.events.filter((x) => x.fight).every((x) => x.beat === TOWER.key));
      // another of the old hub's places visited: the old hub stays reached
      const k = run([{ type: 'move', pc: BEN, to: to(HUB, hub.spots[1].key) }, ...begin.map((x) => ({ ...x, ...(x.id ? { id: 'xf3' } : {}) })), { type: 'attach', from: old, to: chapel.key, title: TOWER.title }]);
      assert.ok(k.visited[HUB.key], 'kept: Ben\'s visit there');
      assert.ok(RS.derive(m, k).reached.has(HUB.key));
    });

    // Sol FE review (Minor): the party visits two of the old hub's places, never the hub itself, and each is attached to a
    // place in another hub: the old hub's first arrival was the first place's, so it goes with it, and the hub is not reached
    it('two visited places attached out of a hub one by one leave it not reached', () => {
      const m = clone(model);
      const hub = m.beats.find((b) => b.key === HUB.key);
      const tower = m.beats.find((b) => b.key === TOWER.key);
      const [a1, a2] = [`${TOWER.key}.spot.chapel`, `${TOWER.key}.spot.ferry`];
      tower.spots = [{ key: a1, name: 'The chapel', note: null, md: '', people: [], points: [] }, { key: a2, name: 'The ferry', note: null, md: '', people: [], points: [] }];
      const [o1, o2] = [`${HUB.key}.spot.one`, `${HUB.key}.spot.two`];
      let s = run([{ type: 'move', pc: ADA, to: to(HUB, o1) }, { type: 'move', pc: ADA, to: to(HUB, o2) }]);
      assert.deepStrictEqual(Object.keys(s.visited[HUB.key].spots).sort(), [o1, o2].sort());
      s = run([{ type: 'attach', from: o1, to: a1, title: TOWER.title }], s);
      assert.ok(s.visited[HUB.key], 'the second place still reaches it');
      s = run([{ type: 'attach', from: o2, to: a2, title: TOWER.title }], s);
      assert.strictEqual(s.visited[HUB.key], undefined, 'nothing reached the old hub any more');
      assert.ok(!RS.derive(m, s).reached.has(HUB.key), 'the old hub is not reached');
      assert.deepStrictEqual(Object.keys(s.visited[TOWER.key].spots).sort(), [a1, a2].sort());
      // the hub itself reached first (a PC stood there before either place): kept
      let k = run([{ type: 'move', pc: BEN, to: to(HUB) }, { type: 'move', pc: BEN, to: to(TOWER) }, { type: 'move', pc: ADA, to: to(HUB, o1) }, { type: 'move', pc: ADA, to: to(HUB, o2) }]);
      k = run([{ type: 'attach', from: o1, to: a1, title: TOWER.title }, { type: 'attach', from: o2, to: a2, title: TOWER.title }], k);
      assert.ok(k.visited[HUB.key], 'kept: the hub itself was reached first');
    });

    // Sol FE review (I): NPCs off on the destination survive an Attach the moved panel wins
    it('attach keeps the destination\'s NPCs off (and picture off) whichever entry wins', () => {
      const { forPlayers } = require('../lib/run-sheet/players');
      const VENN = 'Characters/NPCs/Brother Venn.md';
      const old = `${HUB.key}.spot.old`;
      const nu = `${HUB.key}.spot.new`;
      let s = run([{ type: 'openPanel', group: nu }, { type: 'panelPart', group: nu, part: 'npcs', on: false }, { type: 'placeOff', group: nu, on: true },
        { type: 'openPanel', group: old }, { type: 'show', group: old, note: VENN, on: true }]);
      s = run([{ type: 'attach', from: old, to: nu }], s);
      assert.deepStrictEqual(s.panels[nu].people, [VENN], 'the moved panel won');
      assert.strictEqual(s.panels[nu].npcsOff, true, 'NPCs off survives');
      assert.strictEqual(s.panels[nu].placeOff, true, 'picture off survives');
      assert.ok(!JSON.stringify(forPlayers(model, s, {}).panels).includes('Venn'), 'Venn is not on the players\' screen');
    });

    // Sol final review (I): the old spot's bare down entry never overwrites a live panel at the new key
    it('attach keeps a live panel at the new key over the old key\'s bare taken-down entry', () => {
      const old = `${HUB.key}.spot.old`;
      const nu = `${HUB.key}.spot.new`;
      let s = run([{ type: 'openPanel', group: old }, { type: 'closePanel', group: old },
        { type: 'openPanel', group: nu, place: 'Locations/Chapel.md' }, { type: 'show', group: nu, note: LUCAN, on: true }, { type: 'backdrop', group: nu, note: 'Locations/Map.md' }]);
      assert.strictEqual(s.panels[old].downs, 1);
      s = run([{ type: 'attach', from: old, to: nu }], s);
      assert.strictEqual(s.panels[nu].open, true, 'still up');
      assert.deepStrictEqual(s.panels[nu].people, [LUCAN]);
      assert.strictEqual(s.panels[nu].backdrop, 'Locations/Map.md');
      assert.strictEqual(s.panels[old], undefined);
      // a moved panel with contents still wins, as before
      let t = run([{ type: 'openPanel', group: old }, { type: 'show', group: old, note: LUCAN, on: true }, { type: 'openPanel', group: nu }]);
      t = run([{ type: 'attach', from: old, to: nu }], t);
      assert.deepStrictEqual(t.panels[nu].people, [LUCAN]);
    });

    // Sol FS review, Critical 2: Ada's panel taken down with her on it, the Plan renames her spot, the GM puts the new
    // spot's panel up for its backdrop, then attaches: Ada never appears because of the Attach (as at 80ea6359).
    // Rewritten for PRENTICE FE review M4 (brief FG item 6): the destination the GM put up stays up with its picture, and
    // Ada stays off it by PCs off, rather than the whole panel going down.
    it('attach onto a live panel keeps a PC the GM took off the players\' screen off it, and the panel and its picture up', () => {
      const { forPlayers } = require('../lib/run-sheet/players');
      const m = clone(model);
      const hub = m.beats.find((b) => b.key === HUB.key);
      const old = `${HUB.key}.spot.old`;
      const nu = hub.spots[0].key;
      let s = run([{ type: 'move', pc: ADA, to: to(HUB, old) }, { type: 'closePanel', group: old }]);
      assert.strictEqual(s.panels[old].hidden, true, 'taken down with Ada on it');
      s = run([{ type: 'openPanel', group: nu }, { type: 'backdrop', group: nu, note: 'Locations/The Gate.md' }], s);
      s = run([{ type: 'attach', from: old, to: nu }], s);
      assert.strictEqual(s.positions[ADA].spot, nu);
      assert.notStrictEqual(s.panels[nu].hidden, true, 'the panel the GM put up stays up');
      assert.strictEqual(s.panels[nu].open, true);
      assert.strictEqual(s.panels[nu].pcsOff, true, 'the take-down survives the merge as PCs off');
      assert.strictEqual(s.panels[nu].backdrop, 'Locations/The Gate.md', 'its picture is kept');
      const vp = forPlayers(m, s, { picId: (p) => p }).panels;
      assert.strictEqual(vp.length, 1, `the panel is on the players' screen: ${JSON.stringify(vp)}`);
      const shown = vp.flatMap((p) => (p.pcs || []).concat(p.people || []).map((x) => x.note || x.name || x));
      assert.ok(!JSON.stringify(shown).includes('Ada'), `Ada is not on the players' screen: ${JSON.stringify(shown)}`);
      // and the other way round: a live panel attached onto a key whose PCs' panel was taken down keeps it down
      let t = run([{ type: 'move', pc: BEN, to: to(HUB, nu) }, { type: 'closePanel', group: nu }, { type: 'openPanel', group: old }, { type: 'show', group: old, note: LUCAN, on: true }]);
      t = run([{ type: 'attach', from: old, to: nu }], t);
      assert.strictEqual(t.panels[nu].hidden, true);
      assert.ok(!JSON.stringify(forPlayers(m, t, {}).panels).includes('Ben'));
    });

    // Sol final review (I): Attach moves fight.scene along with fight.groups
    it('attach moves the fight\'s scene with its panels, the running fight\'s and an ended one\'s', () => {
      const old = `${HUB.key}.spot.old`;
      const nu = `${HUB.key}.spot.new`;
      let s = run([{ id: 'fs1', type: 'fightStart', beat: HUB.key, scene: old, title: 'Knives', groups: [old], rows: [], thresholds: [] }]);
      s = run([{ type: 'attach', from: old, to: nu }], s);
      assert.deepStrictEqual([s.fight.scene, s.fight.groups], [nu, [nu]]);
      let e = run([{ id: 'fs2', type: 'fightStart', beat: HUB.key, scene: old, title: 'Knives', groups: [old], rows: [], thresholds: [] }, { type: 'fightEnd', fight: 'fs2' }]);
      e = run([{ type: 'attach', from: old, to: nu }], e);
      assert.strictEqual(e.fights[0].scene, nu);
    });

    it('a mark whose point left the Plan is still an orphan; one on a place point is not', () => {
      const { m, hub, sp } = withSpotPoints();
      const s = run([mark(hub, sp, { key: 'gone-pt', text: 'x' }, 'landed'), mark(hub, sp, sp.points[0], 'landed')]);
      assert.deepStrictEqual(RS.derive(m, s).orphans.filter((o) => o.kind === 'point').map((o) => o.key), ['gone-pt']);
    });

    it('a model without place points derives as before', () => {
      assert.ok(model.beats.every((b) => b.spots.every((x) => !('points' in x))));
    });
  });

  it('stopped here is reached, never not reached', () => {
    const s = run([{ type: 'stop', beat: HUB.key, title: HUB.title }]);
    const d = RS.derive(model, s);
    assert.ok(d.reached.has(HUB.key));
    assert.ok(!d.notReached.some((b) => b.key === HUB.key));
    assert.strictEqual(d.stopped.beat, HUB.key);
    assert.ok(d.log.some((l) => /Stopped here/.test(l.text) && l.beatKey === HUB.key));
    assert.strictEqual(RS.derive(model, run([{ type: 'stop', beat: null }], s)).stopped, null);
  });

  it('moving a PC to a hub spot; an old page\'s off leaves them not placed', () => {
    const spot = HUB.spots[0];
    let s = run([{ type: 'move', pc: ADA, to: to(HUB, spot.key) }]);
    let w = RS.derive(model, s).whereEnded.find((x) => x.pc === ADA);
    assert.deepStrictEqual([w.status, w.beat.key, w.spot.key, w.place], ['spot', HUB.key, spot.key, spot.note]);
    // a spot with no note keeps its words
    const words = HUB.spots.find((x) => !x.note);
    s = run([{ type: 'move', pc: ADA, to: to(HUB, words.key) }]);
    w = RS.derive(model, s).whereEnded.find((x) => x.pc === ADA);
    assert.strictEqual(w.place, HUB.place);
    assert.strictEqual(w.spot.name, words.name);
    s = run([{ type: 'move', pc: ADA, to: 'off' }], s);
    // #961: no Off-screen; an old page's 'off' leaves the PC not placed, and a saved one reads so
    assert.strictEqual(RS.derive(model, s).whereEnded.find((x) => x.pc === ADA).status, 'unplaced');
    assert.strictEqual(s.positions[ADA], undefined);
    assert.deepStrictEqual(RS.upgrade({ ...RS.emptyState({}), positions: { [ADA]: { off: true }, [BEN]: { beat: GATE.key, spot: null } } }).positions, { [BEN]: { beat: GATE.key, spot: null } });
    // moveAll places the named PCs together
    s = run([{ type: 'moveAll', to: to(GATE), pcs: [ADA, BEN] }]);
    assert.deepStrictEqual(RS.derive(model, s).whereEnded.map((x) => x.status), ['beat', 'beat']);
    assert.ok(s.visited[GATE.key]);
  });

  it('GM words for where a PC ended win over the position', () => {
    const s = run([{ type: 'move', pc: ADA, to: to(GATE) }, { type: 'endSet', where: { [ADA]: 'in the cellar' } }]);
    assert.strictEqual(RS.derive(model, s).whereEnded.find((x) => x.pc === ADA).text, 'in the cellar');
  });

  it('improvised beats are keyed from the action id and log a line', () => {
    const s = run([{ id: 'x1', type: 'improvise', title: 'A stranger at the well' }, { id: 'x2', type: 'improvise', title: 'The well again' }]);
    assert.deepStrictEqual(s.improvised.map((i) => i.key), ['i-x1', 'i-x2']);
    const d = RS.derive(model, s);
    assert.ok(d.beats.some((b) => b.key === 'i-x1' && b.impro && b.title === 'A stranger at the well'));
    assert.ok(d.log.some((l) => /Improvised beat/.test(l.text) && /stranger/.test(l.beatTitle)));
    const s2 = run([{ type: 'unimprovise', key: 'i-x1' }], s);
    assert.deepStrictEqual(s2.improvised.map((i) => i.key), ['i-x2']);
  });

  it('a stale re-apply keeps a move and a jot on the improvised beat they were made in', () => {
    const base = run([{ id: 'b1', type: 'improvise', title: 'Tavern brawl' }]);
    const queued = [{ id: 'a1', type: 'improvise', title: 'Ambush on road' },
      { id: 'a2', type: 'move', pc: ADA, to: { beat: 'i-a1', title: 'Ambush on road' } },
      { id: 'a3', type: 'jot', beat: 'i-a1', text: 'Ash got stabbed' }];
    const s = queued.reduce((st, a, i) => RS.reduce(st, a, at(i)), base);
    assert.strictEqual(s.positions[ADA].beat, 'i-a1');
    assert.deepStrictEqual(s.jots.map((j) => j.beat), ['i-a1']);
    assert.deepStrictEqual(s.improvised.map((i) => i.key), ['i-b1', 'i-a1']);
  });

  it('removing an improvised beat clears its stop, fire, points and loot, so a later one starts clean', () => {
    let s = run([{ id: 'q1', type: 'improvise', title: 'Q' }, { type: 'stop', beat: 'i-q1', title: 'Q' }, { type: 'fire', beat: 'i-q1', on: true },
      { type: 'mark', point: 'i-q1.pt.h', mark: 'landed', beat: 'i-q1' }, { type: 'loot', item: 'i-q1.loot.h', to: 'Ada', beat: 'i-q1' }]);
    s = run([{ type: 'unimprovise', key: 'i-q1' }], s);
    assert.deepStrictEqual([s.stopped, s.fired, s.points, s.loot], [null, {}, {}, {}]);
  });

  it("bring adds a cast entry to Who's here; unbring takes it off", () => {
    const s = run([{ type: 'bring', beat: TOWER.key, note: 'Characters/NPCs/Abbot Rime.md', name: 'Abbot Rime' }]);
    const who = RS.derive(model, s).beats.find((b) => b.key === TOWER.key).who;
    assert.ok(who.some((w) => w.note === 'Characters/NPCs/Abbot Rime.md' && w.brought));
    assert.strictEqual(who.length, TOWER.who.length + 1);
    // twice is once
    const twice = run([{ type: 'bring', beat: TOWER.key, note: 'Characters/NPCs/Abbot Rime.md', name: 'Abbot Rime' }], s);
    assert.strictEqual(twice.brought[TOWER.key].length, 1);
    const off = run([{ type: 'unbring', beat: TOWER.key, note: 'Characters/NPCs/Abbot Rime.md' }], s);
    assert.strictEqual(RS.derive(model, off).beats.find((b) => b.key === TOWER.key).who.length, TOWER.who.length);
  });

  it('unmask on and off, and the Log line', () => {
    const N = 'Characters/NPCs/Brother Ash.md';
    let s = run([{ type: 'unmask', note: N, on: true, name: 'Ashur', was: 'Brother Ash' }]);
    let d = RS.derive(model, s);
    assert.deepStrictEqual(d.unmaskedNow.map((u) => [u.note, u.name]), [[N, 'Ashur']]);
    assert.ok(d.log.some((l) => /Brother Ash unmasked as Ashur/.test(l.text)));
    s = run([{ type: 'unmask', note: N, on: false, name: 'Ashur', was: 'Brother Ash' }], s);
    d = RS.derive(model, s);
    assert.deepStrictEqual(d.unmaskedNow, []);
    assert.ok(d.log.some((l) => /masked again/.test(l.text)));
  });

  it('a carried unmasking starts on, and turning it off is recorded', () => {
    const N = 'Characters/NPCs/Brother Ash.md';
    const m = clone(model);
    m.notes[N] = { ...(m.notes[N] || {}), unmask: { name: 'Ashur', since: 'Log.md' } };
    assert.deepStrictEqual(RS.derive(m, fresh()).unmaskedNow.map((u) => u.note), [N]);
    const off = RS.derive(m, run([{ type: 'unmask', note: N, on: false, name: 'Ashur' }]));
    assert.deepStrictEqual(off.unmaskedNow, []);
    assert.deepStrictEqual(off.maskedAgain.map((u) => u.note), [N]);
  });

  it('loot to a PC and to the party', () => {
    const [a, b] = GATE.treasure;
    const s = run([
      { type: 'loot', item: a.key, to: ADA, text: a.text, note: null, beat: GATE.key, beatTitle: GATE.title },
      { type: 'loot', item: b.key, to: 'party', text: b.text, note: null, beat: GATE.key, beatTitle: GATE.title },
    ]);
    const d = RS.derive(model, s);
    assert.deepStrictEqual(d.loot.map((l) => [l.key, l.to]), [[a.key, ADA], [b.key, 'party']]);
    const un = run([{ type: 'loot', item: a.key, to: '' }], s);
    assert.strictEqual(RS.derive(model, un).loot.length, 1);
  });

  it('the handed-over Log line names the handout, never its Notes cell (proof defect 3)', () => {
    const h = model.handouts[0];
    assert.ok(h.text, 'the fixture row has a Notes cell');
    const s = run([{ type: 'handOver', handout: h.key, on: true, text: h.text, name: "Ash's Note", note: h.note }]);
    const d = RS.derive(model, s);
    assert.deepStrictEqual(d.log.map((l) => l.text), ["Handed over: Ash's Note."]);
    assert.deepStrictEqual(d.handedOver.map((x) => x.name), ["Ash's Note"]);
    // a name that ends in a full stop or a quote gets no second one
    const q = run([{ type: 'handOver', handout: 'x', on: true, name: 'A note that says "Run."', note: null }]);
    assert.deepStrictEqual(RS.derive(model, q).log.map((l) => l.text), ['Handed over: A note that says "Run."']);
  });

  it('fired contingencies and handed-over handouts', () => {
    const c = model.beats.find((x) => x.contingency);
    const h = model.handouts[0];
    const s = run([{ type: 'fire', beat: c.key, on: true, title: c.title }, { type: 'handOver', handout: h.key, on: true, text: h.text, note: h.note }]);
    const d = RS.derive(model, s);
    assert.ok(d.fired.some((f) => f.beat === c.key));
    assert.ok(d.reached.has(c.key));
    assert.deepStrictEqual(d.handedOver.map((x) => x.key), [h.key]);
    assert.ok(d.log.some((l) => /Contingency fired/.test(l.text)) && d.log.some((l) => /handed over/i.test(l.text)));
    const off = run([{ type: 'fire', beat: c.key, on: false }, { type: 'handOver', handout: h.key, on: false }], s);
    assert.deepStrictEqual([RS.derive(model, off).fired, RS.derive(model, off).handedOver], [[], []]);
  });

  it('jots and events share one Log in time order', () => {
    const s = run([
      { type: 'jot', beat: GATE.key, spot: null, text: 'they knock', title: GATE.title },
      { type: 'fire', beat: model.beats.find((x) => x.contingency).key, on: true, title: 'Wolves' },
      { type: 'jot', beat: null, spot: null, text: 'a free note' },
    ]);
    const log = RS.derive(model, s).log;
    assert.deepStrictEqual(log.map((l) => l.text).length, 3);
    assert.strictEqual(log[0].text, 'they knock');
    assert.strictEqual(log[0].beatTitle, GATE.title);
    assert.strictEqual(log[2].beatKey, null);
    const un = run([{ type: 'unjot', jot: s.jots[0].id }], s);
    assert.strictEqual(un.jots.length, 1);
  });

  // #1028: tab B's delete reaches a restarted server before tab A replays the add it was answered for, but never saved
  it('a jot removed before its add arrives stays removed when the add is replayed', () => {
    const add = { type: 'jot', id: 'tabA-1', beat: null, spot: null, text: 'lost in the crash' };
    const s = RS.reduce(fresh(), { type: 'unjot', id: 'tabB-1', jot: 'tabA-1' }, at(0));
    const back = RS.reduce(s, add, at(1));
    assert.deepStrictEqual(back.jots, [], 'the replayed add is dropped');
    // the usual order is unchanged: an add, then its removal
    const both = RS.reduce(RS.reduce(fresh(), add, at(0)), { type: 'unjot', id: 'tabB-1', jot: 'tabA-1' }, at(1));
    assert.deepStrictEqual(both.jots, []);
    assert.strictEqual(both.applied.filter((x) => x === 'tabA-1').length, 1, 'the add\'s id is kept once');
  });

  it('long rest sets every vitals row to max', () => {
    const s = run([{ type: 'endSet', vitals: { [ADA]: { hp: 3, conditions: 'prone' } } }, { type: 'longRest' }]);
    const d = RS.derive(model, s);
    // the party, and no ally from a beat nobody reached
    assert.deepStrictEqual(d.vitalsRecorded.map((v) => v.rowId), [ADA, BEN]);
    assert.deepStrictEqual(d.vitalsRecorded.map((v) => v.hp), d.vitalsRecorded.map((v) => v.max));
    assert.strictEqual(d.vitals.find((v) => v.rowId === ADA).hp, 30);
    // an edit after a long rest wins
    const d2 = RS.derive(model, run([{ type: 'endSet', vitals: { [ADA]: { hp: 12 } } }], s));
    assert.strictEqual(d2.vitalsRecorded.find((v) => v.rowId === ADA).hp, 12);
  });

  it('a long rest covers an ally in a reached beat, and can be undone with the figures kept', () => {
    const allyBeat = model.beats.find((b) => (b.foes || []).some((f) => f.ally));
    assert.ok(allyBeat, 'the fixture has an ally in a beat');
    const s = run([{ type: 'move', pc: ADA, to: to(allyBeat) }, { type: 'endSet', vitals: { [ADA]: { hp: 3 } } }, { type: 'longRest' }]);
    assert.ok(RS.derive(model, s).vitalsRecorded.some((v) => v.ally));
    const u = run([{ type: 'longRest', on: false }], s);
    assert.strictEqual(u.end.longRest, undefined);
    assert.strictEqual(RS.derive(model, u).vitals.find((v) => v.rowId === ADA).hp, 3);
    assert.deepStrictEqual(RS.derive(model, u).vitalsRecorded.map((v) => v.rowId), [ADA]);
  });

  it('an ally brought in gets a vitals row', () => {
    // an ally no beat lists as a foe, brought into a beat with none
    const c = model.cast.find((x) => x.foe && x.foe.ally && !model.beats.some((b) => (b.foes || []).some((f) => f.note === x.note)));
    assert.ok(c, 'the fixture has an ally in no beat');
    assert.ok(!(TOWER.foes || []).some((f) => f.note === c.note));
    assert.ok(!RS.derive(model, fresh()).vitals.some((v) => v.note === c.note), 'no row before');
    const brought = RS.derive(model, run([{ type: 'bring', beat: TOWER.key, note: c.note, name: c.name }]));
    assert.ok(brought.vitals.some((v) => v.note === c.note), 'a row after');
  });

  it('an ally not in play keeps its pre-rest figures, unless the GM sets them again after the rest', () => {
    const m = clone(model);
    const s = run([{ type: 'endSet', vitals: { [LUCAN]: { hp: 4, max: 20 } } }, { type: 'longRest' }], RS.emptyState({ stateId: 'x' }));
    const row = (st) => RS.derive(m, st).vitals.find((v) => v.rowId === LUCAN);
    assert.deepStrictEqual([row(s).hp, row(s).max], [4, 20], 'not in play: the rest does not cover it');
    const later = run([{ type: 'endSet', vitals: { [LUCAN]: { hp: 7 } } }], s);
    assert.deepStrictEqual([row(later).hp, row(later).max], [7, 20], 'the edit after the rest stands');
  });

  it('attach: the moved state wins a key collision, and later actions follow the attach', () => {
    let s = run([{ type: 'mark', point: 'b-old.pt.aaa', mark: 'landed', beat: 'b-old', text: 'old' },
      { type: 'mark', point: 'b-new.pt.aaa', mark: 'missed', beat: 'b-new', text: 'new' }]);
    s = run([{ type: 'attach', from: 'b-old', to: 'b-new' }], s);
    assert.strictEqual(s.points['b-new.pt.aaa'].mark, 'landed');
    s = run([{ type: 'mark', point: 'b-old.pt.bbb', mark: 'landed', beat: 'b-old' }], s);
    assert.ok(s.points['b-new.pt.bbb'] && !s.points['b-old.pt.bbb']);
  });

  it('a carried unmasking turned off and on again shows once; no name logs nothing', () => {
    const m = { ...model, notes: { ...model.notes, 'N.md': { unmask: { since: 'log', name: 'Hob' } } } };
    const s = run([{ type: 'unmask', note: 'N.md', on: false }, { type: 'unmask', note: 'N.md', on: true, name: 'Hob' }]);
    assert.deepStrictEqual(RS.derive(m, s).unmaskedNow, [{ note: 'N.md', name: 'Hob', carried: false }]);
    const none = run([{ type: 'unmask', note: 'N.md', on: true }]);
    assert.deepStrictEqual([none.events.length, Object.keys(none.unmask)], [0, []]);
  });

  it('advancement is stored as typed', () => {
    const s = run([{ type: 'endSet', advancement: 'level 6\nmilestone' }]);
    assert.strictEqual(s.end.advancement, 'level 6\nmilestone');
  });

  it('armClick fires only on a second click within 3000 ms', () => {
    let r = RS.armClick(null, 'x', 1000);
    assert.strictEqual(r.fire, false);
    assert.deepStrictEqual(r.armed, { id: 'x', at: 1000 });
    r = RS.armClick(r.armed, 'x', 4000);
    assert.strictEqual(r.fire, true);
    assert.strictEqual(r.armed, null);
    // too late: re-arms
    r = RS.armClick({ id: 'x', at: 0 }, 'x', 3001);
    assert.strictEqual(r.fire, false);
    assert.deepStrictEqual(r.armed, { id: 'x', at: 3001 });
    // another button: re-arms on that one
    r = RS.armClick({ id: 'x', at: 0 }, 'y', 100);
    assert.deepStrictEqual([r.fire, r.armed.id], [false, 'y']);
  });

  it('castSearch finds by alias and gm alias, any case and accent', () => {
    const cast = [
      { note: 'a.md', name: 'Hésta Vale', aliases: [], gmAliases: [] },
      { note: 'b.md', name: 'Brother Ash', aliases: ['the Warden'], gmAliases: ['Ashur'] },
      { note: 'c.md', name: 'Ashley Tanner', aliases: [], gmAliases: [] },
      { note: 'd.md', name: 'Old Hesta', aliases: [], gmAliases: [] },
    ];
    assert.deepStrictEqual(RS.castSearch(cast, 'hesta').map((c) => c.note), ['a.md', 'd.md']);
    assert.deepStrictEqual(RS.castSearch(cast, 'WARDEN').map((c) => c.note), ['b.md']);
    assert.deepStrictEqual(RS.castSearch(cast, 'ashur').map((c) => c.note), ['b.md']);
    assert.deepStrictEqual(RS.castSearch(cast, 'ash').map((c) => c.note), ['c.md', 'b.md']);
    assert.deepStrictEqual(RS.castSearch(cast, '  '), []);
    assert.strictEqual(RS.castSearch(cast, 'a', 2).length, 2);
  });

  it('a renamed point becomes an orphan with its text', () => {
    const p = GATE.points[0];
    const s = run([{ type: 'mark', point: p.key, mark: 'landed', beat: GATE.key, beatTitle: GATE.title, text: p.text }]);
    const m = clone(model);
    m.beats[0].points[0] = { ...p, key: `${p.key}-new`, text: 'the fresh tracks' };
    const d = RS.derive(m, s);
    assert.strictEqual(d.orphans.length, 1);
    assert.deepStrictEqual(
      [d.orphans[0].kind, d.orphans[0].key, d.orphans[0].text, d.orphans[0].beatTitle, d.orphans[0].value],
      ['point', p.key, p.text, GATE.title, 'landed'],
    );
    assert.deepStrictEqual(d.pointsBy.landed, []);
  });

  it('attach moves the state to the new key and the orphan goes', () => {
    const p = GATE.points[0];
    const s = run([{ type: 'mark', point: p.key, mark: 'landed', beat: GATE.key, beatTitle: GATE.title, text: p.text }]);
    const m = clone(model);
    m.beats[0].points[0] = { ...p, key: `${p.key}-new`, text: 'the fresh tracks' };
    const s2 = run([{ type: 'attach', from: p.key, to: `${p.key}-new` }], s);
    assert.ok(!(p.key in s2.points));
    assert.strictEqual(s2.points[`${p.key}-new`].mark, 'landed');
    assert.strictEqual(s2.attached[p.key], `${p.key}-new`);
    const d = RS.derive(m, s2);
    assert.deepStrictEqual(d.orphans, []);
    assert.deepStrictEqual(d.pointsBy.landed.map((x) => x.key), [`${p.key}-new`]);
  });

  it('a renamed beat: attaching the beat re-homes its points by text hash', () => {
    const [p0, p1] = GATE.points;
    const s = run([
      { type: 'mark', point: p0.key, mark: 'landed', beat: GATE.key, beatTitle: GATE.title, text: p0.text },
      { type: 'mark', point: p1.key, mark: 'missed', beat: GATE.key, beatTitle: GATE.title, text: p1.text },
      { type: 'move', pc: ADA, to: to(GATE) },
    ]);
    const NEW = 'b-renamed001';
    const m = clone(model);
    const b = m.beats[0];
    const re = (k) => k.replace(GATE.key, NEW);
    b.key = NEW;
    b.title = 'The Gate (renamed)';
    b.points = b.points.map((p, i) => (i === 1 ? { ...p, key: `${NEW}.pt.differenthash`, text: 'changed words' } : { ...p, key: re(p.key) }));
    const before = RS.derive(m, s);
    assert.ok(before.orphans.some((o) => o.kind === 'beat' && o.key === GATE.key));
    assert.ok(before.orphans.some((o) => o.kind === 'point' && o.key === p0.key));
    const s2 = run([{ type: 'attach', from: GATE.key, to: NEW }], s);
    const d = RS.derive(m, s2);
    assert.deepStrictEqual(d.pointsBy.landed.map((x) => x.key), [re(p0.key)]);
    assert.deepStrictEqual(d.orphans.map((o) => [o.kind, o.key, o.text]), [['point', re(p1.key), p1.text]]);
    assert.strictEqual(s2.positions[ADA].beat, NEW);
    assert.ok(s2.visited[NEW] && !s2.visited[GATE.key]);
  });

  it('a beat the Plan lost that only holds jots is listed, and attaching it moves the jots', () => {
    const renamed = clone(model);
    renamed.beats[1].key = 'b-tower-renamed';
    const s = run([{ type: 'jot', beat: TOWER.key, text: 'the bell cracked', title: TOWER.title }]);
    const o = RS.derive(renamed, s).orphans.find((x) => x.kind === 'beat' && x.key === TOWER.key);
    assert.ok(o, 'the lost beat is listed');
    assert.deepStrictEqual([o.text, o.value], [TOWER.title, ['jotted in']]);
    const moved = run([{ type: 'attach', from: TOWER.key, to: 'b-tower-renamed' }], s);
    assert.strictEqual(moved.jots[0].beat, 'b-tower-renamed');
    assert.deepStrictEqual(RS.derive(renamed, moved).orphans, []);
  });

  it('a renamed beat known only by a brought-in person, a jot and a point shows its title (proof defect 2)', () => {
    const p0 = GATE.points[0];
    const N = 'Characters/NPCs/Abbot Rime.md';
    const renamed = () => { const m = clone(model); m.beats[0].key = 'b-renamed002'; m.beats[0].title = 'The Gate (renamed)'; m.beats[0].points = []; return m; };
    // the bring action carries the beat's title
    const one = RS.derive(renamed(), run([{ type: 'bring', beat: GATE.key, note: N, name: 'Abbot Rime', title: GATE.title }]));
    const b = one.orphans.find((x) => x.kind === 'beat' && x.key === GATE.key);
    assert.deepStrictEqual([b.text, b.beatTitle, b.value], [GATE.title, GATE.title, ['brought']]);
    // brought with no title of its own (an old state): the title comes from a jot there, or from a point there
    const fromJot = run([{ type: 'jot', beat: GATE.key, text: 'snow', title: GATE.title }]);
    fromJot.brought[GATE.key] = [{ note: N, name: 'Abbot Rime', at: at(0) }];
    assert.strictEqual(RS.derive(renamed(), fromJot).orphans.find((x) => x.kind === 'beat').text, GATE.title);
    const fromPoint = run([{ type: 'mark', point: p0.key, mark: 'landed', beat: GATE.key, beatTitle: GATE.title, text: p0.text }]);
    fromPoint.brought[GATE.key] = [{ note: N, name: 'Abbot Rime', at: at(0) }];
    assert.strictEqual(RS.derive(renamed(), fromPoint).orphans.find((x) => x.kind === 'beat').text, GATE.title);
    // a PC standing in a beat the Plan lost (no visited record) gets the title from a jot there
    const st = run([{ type: 'jot', beat: GATE.key, text: 'snow', title: GATE.title }]);
    st.positions[ADA] = { beat: GATE.key, spot: null };
    assert.strictEqual(RS.derive(renamed(), st).orphans.find((x) => x.kind === 'beat').text, GATE.title);
  });

  it('taking a brought-in person off writes a Log line; bringing back does not double (proof defect 4)', () => {
    const N = 'Characters/NPCs/Abbot Rime.md';
    const s = run([
      { type: 'bring', beat: TOWER.key, note: N, name: 'Abbot Rime', title: TOWER.title },
      { type: 'unbring', beat: TOWER.key, note: N, title: TOWER.title },
      { type: 'unbring', beat: TOWER.key, note: N, title: TOWER.title },
      { type: 'bring', beat: TOWER.key, note: N, name: 'Abbot Rime', title: TOWER.title },
    ]);
    assert.deepStrictEqual(RS.derive(model, s).log.map((l) => [l.beatTitle, l.text]), [
      [TOWER.title, 'Abbot Rime brought in.'],
      [TOWER.title, 'Abbot Rime taken off.'],
      [TOWER.title, 'Abbot Rime brought in.'],
    ], 'a second Remove of someone not there writes nothing');
    assert.strictEqual(s.brought[TOWER.key].length, 1);
  });

  it('vitals set for someone no longer in the model are an orphan, not lost (PR review L2)', () => {
    const GONE = 'Characters/NPCs/Garrick Fell.md';
    const s = run([{ type: 'endSet', vitals: { [GONE]: { hp: 4, conditions: 'Exhaustion 1' }, [`${GONE}#2`]: { conditions: '' }, [ADA]: { hp: 9 } } }]);
    const d = RS.derive(model, s);
    assert.deepStrictEqual(d.vitalsRecorded.map((v) => v.rowId), [ADA]);
    const o = d.orphans.filter((x) => x.kind === 'vitals');
    assert.deepStrictEqual(o.map((x) => [x.key, x.note, x.copy, x.value]), [[GONE, GONE, 1, { hp: 4, max: null, conditions: 'Exhaustion 1' }]], 'an empty row is no orphan');
    const two = RS.derive(model, run([{ type: 'endSet', vitals: { [`${GONE}#2`]: { hp: 3 } } }]));
    assert.deepStrictEqual(two.orphans.map((x) => [x.kind, x.note, x.copy]), [['vitals', GONE, 2]]);
  });

  it('unknown keys and actions are left alone', () => {
    const s0 = { ...fresh(), fight: { round: 2 }, rolls: [1] };
    const s1 = RS.reduce(s0, act({ type: 'jot', beat: null, spot: null, text: 'x' }), at(1));
    assert.deepStrictEqual(s1.fight, { round: 2 });
    assert.deepStrictEqual(s1.rolls, [1]);
    assert.strictEqual(RS.reduce(s1, act({ type: 'dance' }), at(2)), s1);
    assert.strictEqual(RS.reduce(s1, null, at(2)), s1);
    assert.doesNotThrow(() => RS.derive(model, s1));
    assert.deepStrictEqual(RS.derive(model, s1).fightLog, []);
  });

  it('reduce never mutates its input', () => {
    let s = deepFreeze(fresh());
    const p = GATE.points[0];
    const as = [
      { type: 'move', pc: ADA, to: to(GATE) }, { type: 'moveAll', to: to(TOWER), pcs: [ADA, BEN] },
      { type: 'mark', point: p.key, mark: 'landed', beat: GATE.key, beatTitle: GATE.title, text: p.text },
      { type: 'jot', beat: GATE.key, spot: null, text: 'x' }, { type: 'fire', beat: 'c-1', on: true, title: 'C' },
      { type: 'stop', beat: GATE.key, title: GATE.title }, { type: 'improvise', title: 'I' },
      { type: 'bring', beat: GATE.key, note: 'n.md', name: 'N' }, { type: 'unmask', note: 'n.md', on: true, name: 'M' },
      { type: 'handOver', handout: 'h', on: true, text: 't', note: null }, { type: 'loot', item: 'l', to: 'party', text: 'l' },
      { type: 'endSet', vitals: { [ADA]: { hp: 1 } }, where: { [ADA]: 'x' }, advancement: 'a' },
      { type: 'longRest' }, { type: 'attach', from: GATE.key, to: 'b-z' }, { type: 'unbring', beat: 'b-z', note: 'n.md' },
    ];
    for (const a of as) s = deepFreeze(RS.reduce(s, act(a), at(1)));
    assert.ok(s.applied.length === as.length);
  });
});

describe('RS.upgrade (third review M3)', () => {
  it('fills every missing key, end.* too, so a partial state derives', () => {
    for (const partial of [{}, { rev: 3, stateId: 'x' }, (() => { const s = fresh(); delete s.visited; delete s.end.where; return s; })()]) {
      const up = RS.upgrade(partial, fresh());
      assert.deepStrictEqual(Object.keys(up).sort(), Object.keys(fresh()).sort());
      assert.deepStrictEqual(Object.keys(up.end).sort(), Object.keys(fresh().end).sort());
      assert.doesNotThrow(() => RS.derive(model, up));
    }
  });

  it('keeps what is there, and keys it does not know', () => {
    const s = run([{ type: 'mark', point: GATE.points[0].key, mark: 'landed', beat: GATE.key, beatTitle: GATE.title, text: GATE.points[0].text }]);
    s.later = { fights: true };
    const up = RS.upgrade(s, fresh());
    assert.deepStrictEqual(up, s);
    assert.notStrictEqual(up, s, 'a copy');
  });

  it('a key of the wrong kind is refused, code BAD_STATE', () => {
    for (const bad of [{ positions: [] }, { jots: {} }, { end: [] }, { end: { vitals: 'x' } }, { points: null }]) {
      assert.throws(() => RS.upgrade(bad, fresh()), (e) => e.code === 'BAD_STATE', JSON.stringify(bad));
    }
    assert.throws(() => RS.upgrade([], fresh()), (e) => e.code === 'BAD_STATE');
    assert.doesNotThrow(() => RS.upgrade({ stopped: { beat: 'b' }, startedAt: '2026-11-20T19:00:00.000Z' }, fresh()), 'a key left null takes a value');
  });

  it('an entry derive reads into that is not an object is refused, code BAD_STATE', () => {
    for (const bad of [{ jots: [null] }, { events: ['x'] }, { improvised: [1] }, { positions: { a: null } }, { points: { k: 1 } },
      { brought: { b: {} } }, { brought: { b: [null] } }, { stopped: 'b' }]) {
      assert.throws(() => RS.upgrade(bad, fresh()), (e) => e.code === 'BAD_STATE', JSON.stringify(bad));
    }
    // a valid older save still fills what is missing
    assert.doesNotThrow(() => RS.derive(model, RS.upgrade({ jots: [{ id: 'j1', beat: null, text: 'x', at: T0 }] }, fresh())));
  });
});

// plan 6a Task 5: the sides the GM sets live in the state
describe('the sides memory', () => {
  it('a new state holds no sides; an old saved state with no sides derives, and gets an empty memory', () => {
    assert.deepStrictEqual(fresh().sides, {});
    const old = fresh();
    delete old.sides;
    const d = RS.derive(model, old);
    assert.deepStrictEqual(d.sidesSet, []);
    assert.ok(d.vitals.some((v) => v.note === LUCAN), 'the reader-ally keeps its vitals row');
    assert.deepStrictEqual(RS.upgrade(old, fresh()).sides, {});
  });

  it('a side nobody can read in the memory is passed over', () => {
    const s = fresh();
    s.sides = { [LUCAN]: 'friendly', 'Characters/NPCs/Brother Ash.md': null };
    const d = RS.derive(model, s);
    assert.deepStrictEqual(d.sidesSet, []);
    assert.ok(d.vitals.some((v) => v.note === LUCAN));
  });
});

// plan 6a Task 7: Fight here at any place, and Move them
describe('place beats and Move them', () => {
  const { forPlayers } = require('../lib/run-sheet/players');
  const FM = require('../lib/run-sheet/web/fight-math');
  const YARD = 'Locations/The Chapel Yard.md';
  const view = (s, m = model) => forPlayers(m, s, { withheldWords: m.withheldWords, campaign: m.campaign, picId: () => '0'.repeat(20) });

  it('moveGroup to a known place, and its panel shows it', () => {
    const key = model.placeKeys[YARD];
    assert.match(key, /^pl-[0-9a-f]{8}$/);
    const s = run([{ type: 'move', pc: ADA, to: to(GATE) }, { type: 'move', pc: BEN, to: to(GATE) },
      { type: 'moveGroup', pcs: [ADA, BEN], place: YARD, key, title: 'The Chapel Yard', names: ['Ada', 'Ben'] }]);
    assert.deepStrictEqual([s.positions[ADA], s.positions[BEN]], [{ beat: key, spot: null }, { beat: key, spot: null }]);
    const d = RS.derive(model, s);
    const b = d.beats.find((x) => x.key === key);
    assert.ok(b && b.placeBeat && b.place === YARD && !b.newPlace, 'the place beat is made');
    assert.deepStrictEqual([b.points, b.ifs], [[], []], 'no Points, no If-they');
    assert.deepStrictEqual(d.log.map((l) => l.text), ['Ada, Ben move to The Chapel Yard.'], 'one log line, no Improvised beat line');
    const v = view(s);
    assert.strictEqual(v.panels.length, 1);
    assert.strictEqual(v.panels[0].caption, 'The Chapel Yard', 'the players see the place moved to');
    // moving there again makes no second beat
    const s2 = run([{ type: 'moveGroup', pcs: [ADA], place: YARD, key, title: 'The Chapel Yard', names: ['Ada'] }], s);
    assert.strictEqual(s2.improvised.filter((i) => i.key === key).length, 1);
  });

  it('moveGroup to a typed name makes a new place', () => {
    let s = run([{ type: 'move', pc: ADA, to: to(GATE) }, { id: 'mg1', type: 'moveGroup', pcs: [ADA], name: 'The Docks', names: ['Ada'] }]);
    assert.deepStrictEqual(s.improvised.map((i) => [i.key, i.title, i.newPlace]), [['pn-mg1', 'The Docks', true]]);
    assert.strictEqual(s.positions[ADA].beat, 'pn-mg1');
    let d = RS.derive(model, s);
    const b = d.beats.find((x) => x.key === 'pn-mg1');
    assert.ok(b.placeBeat && b.newPlace && b.place === null);
    assert.strictEqual(d.log.at(-1).text, 'Ada moves to The Docks (a new place).');
    // the same name typed again, any case and with or without "the", is the same place
    s = run([{ id: 'mg2', type: 'moveGroup', pcs: [BEN], name: 'docks', names: ['Ben'] }], s);
    assert.deepStrictEqual(s.improvised.map((i) => i.key), ['pn-mg1']);
    assert.strictEqual(s.positions[BEN].beat, 'pn-mg1');
    d = RS.derive(model, s);
    assert.ok(d.log.some((l) => l.text === 'Ben moves to The Docks (a new place).'));
    // nothing typed, or nobody to move, does nothing
    assert.deepStrictEqual(run([{ type: 'moveGroup', pcs: [ADA], name: '  ' }], s).improvised, s.improvised);
    assert.deepStrictEqual(run([{ type: 'moveGroup', pcs: [], name: 'Elsewhere' }], s).improvised, s.improvised);
  });

  it('unplace takes back a typed place', () => {
    let s = run([{ type: 'move', pc: ADA, to: to(GATE) }, { id: 'up1', type: 'moveGroup', pcs: [ADA], name: 'The Docks', names: ['Ada'] }]);
    // someone stands there: it stays
    let s2 = run([{ type: 'unplace', key: 'pn-up1' }], s);
    assert.deepStrictEqual(s2.improvised.map((i) => i.key), ['pn-up1']);
    s = run([{ type: 'move', pc: ADA, to: to(TOWER) }], s);
    s2 = run([{ type: 'unplace', key: 'pn-up1' }], s);
    assert.deepStrictEqual(s2.improvised, []);
    assert.ok(!RS.derive(model, s2).log.some((l) => /Docks/.test(l.text)), 'its move line goes with it');
    // only a typed place: a known place beat or an improvised beat is not taken back by unplace
    const k = model.placeKeys[YARD];
    const s3 = run([{ type: 'improvise', key: k, title: 'The Chapel Yard', place: YARD }, { id: 'ib', type: 'improvise', title: 'A beat' },
      { type: 'unplace', key: k }, { type: 'unplace', key: 'i-ib' }]);
    assert.deepStrictEqual(s3.improvised.map((i) => i.key), [k, 'i-ib']);
  });

  // Sol final review (Minor): a typed place put up, taken down, then taken back leaves no panel entry behind
  it('unplace takes the typed place\'s panel entry with it, a taken-down one too', () => {
    let s = run([{ id: 'pp1', type: 'addPlace', name: 'The Docks' }, { type: 'openPanel', group: 'pn-pp1' }, { type: 'closePanel', group: 'pn-pp1' }]);
    assert.ok(s.panels['pn-pp1'] && s.panels['pn-pp1'].downs === 1, 'the take-down kept its entry');
    s = run([{ type: 'unplace', key: 'pn-pp1' }], s);
    assert.deepStrictEqual(s.improvised, []);
    assert.strictEqual(s.panels['pn-pp1'], undefined, 'no entry left in the save');
  });

  it('End fight returns the panel to the group\'s own place', () => {
    const key = model.placeKeys[YARD];
    let s = run([{ type: 'move', pc: ADA, to: to(GATE) }, { type: 'improvise', key, title: 'The Chapel Yard', place: YARD }]);
    const before = view(s).panels[0].caption;
    assert.strictEqual(before, 'The Gate');
    const id = 'fh1';
    const built = FM.rowsForFight({ model, derived: RS.derive(model, s), state: s, beatKey: key, groups: [GATE.key], idBase: id });
    s = RS.reduce(s, { id, type: 'fightStart', beat: key, title: 'The Chapel Yard', groups: built.groups, rows: built.rows, thresholds: built.thresholds, backdrop: { group: GATE.key, place: YARD } }, at(5));
    assert.strictEqual(s.panels[GATE.key].backdrop, YARD);
    assert.strictEqual(view(s).panels[0].caption, 'The Chapel Yard', 'Fight here puts the place behind the focused panel');
    // Fight here moves nobody
    assert.strictEqual(s.positions[ADA].beat, GATE.key);
    assert.strictEqual(RS.derive(model, s).whereEnded[0].title, GATE.title);
    s = RS.reduce(s, { id: 'fh2', type: 'fightEnd', fight: id }, at(6));
    assert.strictEqual(s.panels[GATE.key].backdrop, null);
    assert.strictEqual(view(s).panels[0].caption, 'The Gate', 'back to the group\'s own place');
  });

  it('End fight leaves a backdrop the GM changed during the fight', () => {
    const key = model.placeKeys[YARD];
    let s = run([{ type: 'move', pc: ADA, to: to(GATE) }, { type: 'improvise', key, title: 'The Chapel Yard', place: YARD }]);
    s = RS.reduce(s, { id: 'fh3', type: 'fightStart', beat: key, title: 'The Chapel Yard', groups: [GATE.key], rows: [], thresholds: [], backdrop: { group: GATE.key, place: YARD } }, at(5));
    s = run([{ type: 'backdrop', group: GATE.key, note: 'Locations/The Bell Tower Room.md' }], s);
    s = RS.reduce(s, { id: 'fh4', type: 'fightEnd', fight: 'fh3' }, at(6));
    assert.strictEqual(s.panels[GATE.key].backdrop, 'Locations/The Bell Tower Room.md');
  });
});

// Task 7 fix round 1
describe('place beats (fix round 1)', () => {
  const YARD = 'Locations/The Chapel Yard.md';
  it('review M2: unplace refuses while the running fight is at the place or has it behind a panel', () => {
    let s = run([{ type: 'move', pc: ADA, to: to(GATE) }, { id: 'm2', type: 'moveGroup', pcs: [ADA], name: 'The Docks', names: ['Ada'] },
      { type: 'move', pc: ADA, to: to(GATE) }]);
    const at = run([{ id: 'f1', type: 'fightStart', beat: 'pn-m2', title: 'The Docks', groups: [GATE.key], rows: [], thresholds: [] }, { type: 'unplace', key: 'pn-m2' }], s);
    assert.deepStrictEqual(at.improvised.map((i) => i.key), ['pn-m2'], 'the fight is at it');
    const behind = run([{ id: 'f2', type: 'fightStart', beat: GATE.key, title: 'The Gate', groups: [GATE.key], rows: [], thresholds: [], backdrop: { group: GATE.key, place: 'pn-m2' } }, { type: 'unplace', key: 'pn-m2' }], s);
    assert.deepStrictEqual(behind.improvised.map((i) => i.key), ['pn-m2'], 'it is behind a panel');
    const ended = run([{ type: 'fightEnd', fight: 'f1' }, { type: 'unplace', key: 'pn-m2' }], at);
    assert.deepStrictEqual(ended.improvised, [], 'after End fight it can go');
  });

  it('review M3: a queued improvise, moveGroup or unplace names its key through an attach', () => {
    let s = run([{ id: 'q1', type: 'improvise', title: 'Old' }, { type: 'attach', from: 'i-q1', to: 'i-new' }]);
    s = run([{ type: 'jot', beat: 'i-q1', text: 'x' }, { type: 'improvise', key: 'i-q1', title: 'Old again' }], s);
    assert.strictEqual(s.jots[0].beat, 'i-new');
    assert.ok(s.improvised.some((i) => i.key === 'i-new'), 'the queued improvise lands on the new key');
    assert.ok(!s.improvised.some((i) => i.key === 'i-q1' && i.title === 'Old again'));
    s = run([{ type: 'moveGroup', pcs: [ADA], place: YARD, key: 'i-q1', title: 'The Chapel Yard', names: ['Ada'] }], s);
    assert.strictEqual(s.positions[ADA].beat, 'i-new');
  });

  it('review M4: Fight here\'s quiet improvise writes no Improvised beat line', () => {
    const key = model.placeKeys[YARD];
    const s = run([{ type: 'improvise', key, title: 'The Chapel Yard', place: YARD, quiet: true }]);
    assert.deepStrictEqual(s.events, []);
    assert.ok(RS.derive(model, s).beats.some((b) => b.key === key));
    assert.strictEqual(run([{ type: 'improvise', title: 'Loud' }]).events.length, 1, 'a plain improvise still logs');
  });
});

describe('fight figures by system (step 6b Task 6)', () => {
  it('fightFigures records fp, mp, san and luck by their row names', () => {
    const { systemFor } = require('../lib/run-sheet/systems');
    const M = require('../lib/run-sheet/web/fight-math');
    const COC = systemFor('coc-7e').describe().fight;
    const ada = model.pcs.find((p) => p.note === ADA);
    const pc = M.blankRow({ id: 'r1', kind: 'pc', note: ADA, name: ada.name, hp: 9, max: 11, mp: 10, mpMax: 12, san: 55, sanMax: 60, luck: 45 });
    const withStart = { ...pc, start: { hp: 9, max: 11, conds: [], exhaustion: 0, conc: false, mp: 10, san: 55, luck: 45 } };
    let s = run([{ type: 'fightStart', id: 'f1', title: 'T', rules: COC, rows: [withStart] }]);
    s = RS.reduce(s, act({ type: 'hp', fight: 'f1', row: 'r1', entry: 's-6' }), at(50));
    const figures = RS.fightFigures(model, s).figures.get(ADA);
    assert.ok(figures, 'a SAN loss alone is a change');
    const f = figures[figures.length - 1];
    assert.deepStrictEqual([f.hp, f.max, f.mp, f.mpMax, f.san, f.sanMax, f.luck], [9, 11, 10, 12, 49, 60, 45]);
    assert.strictEqual(f.fp, undefined, 'a pool the row lacks is not recorded');
  });
});

// Step 6b Task 20: the vitals rows hold the system's pools, each a figure of its own with its own time.
describe("vitals: each system's pools (Task 20)", () => {
  const COC = readRunSheet(path.join(__dirname, 'fixtures', 'run-sheet-coc'), 'Chapters/Chapter 1/Sessions/Session 01/Session 01 - Fog Bound - Plan.md', {});
  const GURPS = readRunSheet(path.join(__dirname, 'fixtures', 'run-sheet-gurps'), 'Chapters/Chapter 1/Sessions/Session 01/Session 01 - Crates - Plan.md', {});
  const IRIS = 'Characters/PCs/Iris Calder.md';
  const ORRIN = 'Characters/PCs/Orrin Tate.md';
  const empty = () => RS.emptyState({ stateId: 'x' });
  const at2 = (n) => at(n);
  const rowOf = (m, s, id) => RS.derive(m, s).vitals.find((v) => v.rowId === id);
  const recOf = (m, s, id) => RS.derive(m, s).vitalsRecorded.find((v) => v.rowId === id);
  // an ended fight whose row for `note` moved the pools named in `now` from `start`
  const fought = (s, note, start, now, when) => ({ ...s, fights: [...(s.fights || []), { beat: 'b', startedAt: when, endedAt: when,
    rows: [{ kind: 'pc', note, name: 'x', hp: start.hp, max: start.max, conds: [], exhaustion: 0, start: { conds: [], exhaustion: 0, ...start }, ...start, ...now, poolAt: when, at: when }] }] });

  it("a PC's row starts from the sheet's pools, and none is recorded untouched", () => {
    const r = rowOf(COC, empty(), IRIS);
    assert.deepStrictEqual([r.hp, r.max, r.mp, r.mpMax, r.san, r.sanMax, r.luck], [9, 11, 13, 13, 62, 99, 55]);
    assert.strictEqual(recOf(COC, empty(), IRIS), undefined);
    const g = rowOf(GURPS, empty(), ORRIN);
    assert.deepStrictEqual([g.hp, g.fp, g.fpMax], [12, 11, 11]);
  });

  it('an end-panel pool is recorded alone; HP stays out of the record', () => {
    const s = RS.reduce(empty(), act({ type: 'endSet', vitals: { [IRIS]: { san: 48 } } }), at2(1));
    const v = recOf(COC, s, IRIS);
    assert.deepStrictEqual([v.hp, v.san, v.sanMax, v.mp], [null, 48, 99, undefined]);
    assert.strictEqual(typeof s.end.vitals[IRIS].at.san, 'string');
  });

  it('each pool keeps its own time: a later fight wins over an earlier end-panel figure, and a later one over the fight', () => {
    let s = RS.reduce(empty(), act({ type: 'endSet', vitals: { [IRIS]: { mp: 5, san: 50 } } }), at2(1));
    s = fought(s, IRIS, { hp: 9, max: 11, mp: 5, mpMax: 13, san: 50, sanMax: 99 }, { mp: 2 }, at2(5));
    let r = rowOf(COC, s, IRIS);
    // the fight moved MP, not SAN: SAN stays the end panel's
    assert.deepStrictEqual([r.mp, r.mpSource, r.san, r.sanSource], [2, 'fight', 50, 'end']);
    s = RS.reduce(s, act({ type: 'endSet', vitals: { [IRIS]: { mp: 7 } } }), at2(9));
    r = rowOf(COC, s, IRIS);
    assert.deepStrictEqual([r.mp, r.mpSource, r.san], [7, 'end', 50]);
    // a conditions edit after the fight never makes the older MP look newer than it
    s = RS.reduce(fought(RS.reduce(empty(), act({ type: 'endSet', vitals: { [IRIS]: { mp: 5 } } }), at2(1)), IRIS, { hp: 9, max: 11, mp: 5, mpMax: 13 }, { mp: 1 }, at2(5)),
      act({ type: 'endSet', vitals: { [IRIS]: { conditions: 'Prone' } } }), at2(8));
    assert.strictEqual(rowOf(COC, s, IRIS).mp, 1);
  });

  it("one time per pool: the fight moves MP, the end panel then sets MP, the fight then moves SAN: the end panel's MP holds", () => {
    const FM = require('../lib/run-sheet/web/fight-math');
    let s = RS.reduce(empty(), act({ type: 'move', pc: IRIS, to: { beat: COC.beats[0].key, spot: null, title: COC.beats[0].title } }), at2(0));
    const built = FM.rowsForFight({ model: COC, derived: RS.derive(COC, s), state: s, beatKey: COC.beats[0].key, idBase: 'f1' });
    s = RS.reduce(s, act({ id: 'f1', type: 'fightStart', beat: COC.beats[0].key, title: 'T', rules: COC.rules.fight, groups: built.groups, rows: built.rows, thresholds: [] }), at2(1));
    const row = s.fight.rows.find((r) => r.note === IRIS);
    s = RS.reduce(s, act({ type: 'hp', fight: 'f1', row: row.id, entry: 'm-3' }), at2(2));
    s = RS.reduce(s, act({ type: 'endSet', vitals: { [IRIS]: { mp: 6 } } }), at2(3));
    s = RS.reduce(s, act({ type: 'hp', fight: 'f1', row: row.id, entry: 's-2' }), at2(4));
    const r = s.fight.rows.find((x) => x.note === IRIS);
    assert.deepStrictEqual(r.poolAt, { mp: at2(2), san: at2(4) }, 'fight.js stamps each pool at its own time');
    const v = rowOf(COC, s, IRIS);
    assert.deepStrictEqual([v.mp, v.mpSource, v.san, v.sanSource], [6, 'end', 60, 'fight']);
    // a row saved before 6b's fix round held one time for all its pools: still read, for every pool
    const old = JSON.parse(JSON.stringify(s));
    old.fight.rows.find((x) => x.note === IRIS).poolAt = at2(4);
    assert.deepStrictEqual([rowOf(COC, old, IRIS).mp, rowOf(COC, old, IRIS).mpSource], [10, 'fight']);
  });

  it('a GURPS fight that took FP below 0 is recorded with its max', () => {
    const s = fought(empty(), ORRIN, { hp: 12, max: 12, fp: 11, fpMax: 11 }, { hp: -3, fp: -2 }, at2(3));
    const v = recOf(GURPS, s, ORRIN);
    assert.deepStrictEqual([v.hp, v.max, v.fp, v.fpMax], [-3, 12, -2, 11]);
  });

  it('the next fight starts from the pools the night holds', () => {
    const s = RS.reduce(empty(), act({ type: 'endSet', vitals: { [IRIS]: { mp: 4, san: 47 } } }), at2(1));
    const d = RS.derive(COC, s);
    const FM = require('../lib/run-sheet/web/fight-math');
    const rows = FM.rowsForFight({ model: COC, derived: d, state: s, beatKey: COC.beats[0].key, idBase: 'f' }).rows;
    const iris = rows.find((r) => r.note === IRIS);
    assert.deepStrictEqual([iris.mp, iris.mpMax, iris.san], [4, 13, 47]);
  });
});

// The no-Plan sheet (Task 7, D2): the title box names the session until it is filed. Typing a title is not something
// happening at the table: it never makes the Table Log hold anything, so it never files.
describe('the session title', () => {
  const { tableLogBody, isEmptySkeleton } = require('../lib/run-sheet/record');
  const links = (p) => `[[${String(p).split('/').pop().replace(/\.md$/, '')}]]`;

  it('setTitle trims and keeps at most 80 characters', () => {
    assert.strictEqual(run([{ type: 'setTitle', title: '  The Lamp Fair  ' }]).title, 'The Lamp Fair');
    assert.strictEqual(run([{ type: 'setTitle', title: 'x'.repeat(120) }]).title, 'x'.repeat(80));
    assert.strictEqual(run([{ type: 'setTitle', title: 'A' }, { type: 'setTitle', title: '' }]).title, '');
    assert.strictEqual(run([{ type: 'setTitle', title: null }]).title, '');
    // a character the limit would split is left out whole, never half (CodeRabbit #895)
    assert.strictEqual(run([{ type: 'setTitle', title: `${'x'.repeat(79)}🌙` }]).title, 'x'.repeat(79));
    assert.strictEqual(run([{ type: 'setTitle', title: `${'x'.repeat(78)}🌙` }]).title, `${'x'.repeat(78)}🌙`);
  });

  it('setTitle is refused after filing: the state is left as it was', () => {
    const filed = { ...run([{ type: 'setTitle', title: 'The Lamp Fair' }]), filed: { index: 'S/Session 15 - The Lamp Fair.md', at: T0 } };
    const after = RS.reduce(filed, act({ type: 'setTitle', title: 'Something else' }), at(5));
    assert.strictEqual(after, filed, 'the same state: nothing changed, not even applied');
    assert.strictEqual(after.title, 'The Lamp Fair');
  });

  it('a page never changes filed: it is the server\'s', () => {
    const s = { ...fresh(), filed: { index: 'S/x.md', at: T0 } };
    const a = RS.reduce(s, act({ type: 'jot', text: 'hello' }), at(1));
    assert.deepStrictEqual(a.filed, s.filed);
    const b = RS.reduce(fresh(), act({ type: 'jot', text: 'hello' }), at(1));
    assert.strictEqual(b.filed, null);
  });

  it('a state with only a title is still the empty skeleton, and sets no start time', () => {
    const s = run([{ type: 'setTitle', title: 'The Lamp Fair' }]);
    assert.strictEqual(s.startedAt, null, 'a title is not play');
    assert.ok(isEmptySkeleton(tableLogBody(model, s, { linkFor: links })));
    const played = run([{ type: 'setTitle', title: 'The Lamp Fair' }, { type: 'jot', text: 'The crew lands.' }]);
    assert.ok(!isEmptySkeleton(tableLogBody(model, played, { linkFor: links })));
  });

  it('upgrade (every PUT) keeps the title rule: trimmed, at most 80 characters, text only', () => {
    assert.strictEqual(RS.upgrade({ title: `  ${'z'.repeat(90)} ` }, fresh()).title, 'z'.repeat(80));
    assert.strictEqual(RS.upgrade({ title: 42 }, fresh()).title, '');
    assert.strictEqual(RS.upgrade({}, fresh()).title, '');
  });

  it('an empty state has a blank title and is not filed', () => {
    assert.strictEqual(fresh().title, '');
    assert.strictEqual(fresh().filed, null);
  });

  it('upgrade keeps an adopted no-Plan state when a Plan session opens it (its session and plan null)', () => {
    // prep ran mid-play: the Plan session takes the number-named state the no-Plan sheet filed
    const saved = {
      ...RS.emptyState({ stateId: 'chapter-3--session-15' }),
      jots: [{ id: 'j1', beat: null, spot: null, text: 'The crew lands.', at: T0 }],
      title: 'The Lamp Fair',
      filed: { index: 'Chapters/Chapter 3/Sessions/Session 15/Session 15 - The Lamp Fair.md', at: T0 },
    };
    const up = RS.upgrade(saved, RS.emptyState({ stateId: 'chapter-3--session-15', session: 'Chapters/Chapter 3/Sessions/Session 15/Session 15 - The Lamp Fair.md', plan: PLAN }));
    assert.strictEqual(up.session, null);
    assert.strictEqual(up.plan, null);
    assert.deepStrictEqual(up.jots, saved.jots);
    assert.strictEqual(up.title, 'The Lamp Fair');
    assert.deepStrictEqual(up.filed, saved.filed);
    assert.doesNotThrow(() => RS.derive(model, up));
  });

  it('#986: a saved fight row with a stale note path and the old file-words name finds its PC, not another PC\'s own name', () => {
    const A = 'Characters/PCs/Adrien_de_Montferrand.md';
    const B = 'Characters/PCs/Other_Man.md';
    const m = { pcs: [{ note: A, name: 'Viscount Adrien de Montferrand', hpMax: 20, hpNow: 20 }, { note: B, name: 'Adrien de Montferrand', hpMax: 9, hpNow: 9 }], beats: [], companions: [], notes: {}, cast: [] };
    const s = RS.emptyState({ stateId: 's', session: 'x', plan: null });
    s.fight = { id: 'f1', started: true, round: 1, rows: [{ id: 'r1', kind: 'pc', note: 'Gone/Path.md', name: 'Adrien_de_Montferrand', hp: 15, max: 20, start: { hp: 20, max: 20 }, in: true }] };
    const d = RS.derive(m, s);
    const v = (note) => d.vitals.find((x) => x.rowId === note);
    assert.deepStrictEqual([v(A).hp, v(A).source], [15, 'fight']);
    assert.deepStrictEqual([v(B).hp, v(B).source], [9, 'note']);
    assert.ok(!d.fight.view.rows[0].gone);
  });
});
