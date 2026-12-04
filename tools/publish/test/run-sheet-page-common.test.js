'use strict';
// page-common.js: what the run sheet's GM pages share (Stage fight plan, Task 3). `/` binds these (gm.js), and the
// Stage reuses them, so the two pages name people one way and a point ticked on either sends the same action.
const { describe, it } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const WEB = path.join(__dirname, '..', 'lib', 'run-sheet', 'web');
const PC = require(path.join(WEB, 'page-common.js'));

const ADA = 'Characters/PCs/Ada Moss.md';
const HALE = 'Characters/NPCs/Marcus_Hale.md';
const VEIL = 'Characters/NPCs/The Veiled Lady.md';
const TIGER = 'Creatures/The_Tiger.md';
const model = {
  pcs: [{ note: ADA, name: 'Ada Moss', portrait: 'Images/ada.png' }],
  cast: [{ note: TIGER, name: 'The Tiger' }],
  notes: {
    [HALE]: { name: 'Marcus_Hale' },
    [VEIL]: { name: 'The Veiled Lady', portrait: 'Images/veil.png', unmask: { name: 'Lady Anne', portrait: 'Images/anne/face 1.png' } },
  },
};

describe('names, faces and links', () => {
  const N = PC.names(() => model);
  it('a PC goes by its record name, a cast row by its name', () => {
    assert.equal(N.nameOf(ADA), 'Ada Moss');
    assert.equal(N.nameOf(TIGER), 'The Tiger');
  });
  it('a name that is only its file stem reads as words (#950)', () => {
    assert.equal(N.nameOf(HALE), 'Marcus Hale');
    assert.equal(N.nameOf('Characters/NPCs/Nobody_Known.md'), 'Nobody Known');
    assert.equal(N.link(HALE), '<a class="lk" data-note="Characters/NPCs/Marcus_Hale.md">Marcus Hale</a>');
    assert.equal(N.link(HALE, 'Marcus_Hale'), '<a class="lk" data-note="Characters/NPCs/Marcus_Hale.md">Marcus Hale</a>');
  });
  it('the no-Plan page names a note by the record first', () => {
    const R = PC.names(() => ({ ...model, record: { names: { [HALE]: 'Inspector Hale' } } }));
    assert.equal(R.nameOf(HALE), 'Inspector Hale');
  });
  it('the model is read on every call', () => {
    let m = model;
    const R = PC.names(() => m);
    assert.equal(R.nameOf(ADA), 'Ada Moss');
    m = { pcs: [{ note: ADA, name: 'Ada Moss-Hart' }] };
    assert.equal(R.nameOf(ADA), 'Ada Moss-Hart');
  });
  it('an unmasked face shows the unmasked portrait; masked, the note\'s own', () => {
    const d = { unmaskedNow: [{ note: VEIL, name: 'Lady Anne' }] };
    assert.equal(N.face(VEIL, 'face', d), '<img class="face" src="/vault/Images/anne/face%201.png" alt="">');
    assert.equal(N.face(VEIL, 'face', { unmaskedNow: [] }), '<img class="face" src="/vault/Images/veil.png" alt="">');
    assert.equal(N.face(VEIL), '<img class="face" src="/vault/Images/veil.png" alt="">');
    assert.ok(N.isUnmasked(d, VEIL));
    assert.equal(N.unmaskOf(VEIL).name, 'Lady Anne');
  });
  it('no portrait: the first letter of the name', () => {
    assert.equal(N.face(HALE, 'face sm'), '<span class="face sm" aria-hidden="true">M</span>');
  });
});

describe('groupLabel', () => {
  const d = { beats: [{ key: 'b1', title: 'The Docks', spots: [] }, { key: 'hub', title: 'The Fair', spots: [{ key: 'hub.s1', name: 'The Tiger Pit' }] }] };
  it('a beat by its title, a hub spot by the hub and the spot', () => {
    assert.equal(PC.groupLabel('b1', d), 'The Docks');
    assert.equal(PC.groupLabel('hub.s1', d), 'The Fair · The Tiger Pit');
  });
  it('an unknown key is itself', () => {
    assert.equal(PC.groupLabel('nowhere', d), 'nowhere');
  });
});

describe('pointMark: the action a point sends (the Table Log line on /)', () => {
  const beats = [{ key: 'b1', title: 'The Docks', points: [{ key: 'b1.p0', text: 'Hale lies about the ship' }] }];
  const st = (mark) => ({ points: mark ? { 'b1.p0': { mark } } : {} });
  it('the box: unmarked to landed, any mark back to none', () => {
    const want = { type: 'mark', point: 'b1.p0', mark: 'landed', beat: 'b1', beatTitle: 'The Docks', text: 'Hale lies about the ship' };
    assert.deepEqual(PC.pointMark({ pt: 'b1.p0', beat: 'b1' }, st(''), beats), want);
    assert.equal(PC.pointMark({ pt: 'b1.p0', beat: 'b1' }, st('landed'), beats).mark, '');
    assert.equal(PC.pointMark({ pt: 'b1.p0', beat: 'b1' }, st('missed'), beats).mark, '');
  });
  it('a small button: its mark, or none when the point already has it', () => {
    assert.equal(PC.pointMark({ ptalt: 'missed', ptkey: 'b1.p0', beat: 'b1' }, st(''), beats).mark, 'missed');
    assert.equal(PC.pointMark({ ptalt: 'missed', ptkey: 'b1.p0', beat: 'b1' }, st('missed'), beats).mark, '');
    assert.equal(PC.pointMark({ ptalt: 'overtaken', ptkey: 'b1.p0', beat: 'b1' }, st('missed'), beats).mark, 'overtaken');
  });
  it('a point whose beat is gone still marks, with no title or words', () => {
    assert.deepEqual(PC.pointMark({ pt: 'x.p0', beat: 'x' }, st(''), beats), { type: 'mark', point: 'x.p0', mark: 'landed', beat: 'x', beatTitle: '', text: '' });
  });
  it('a hub place\'s own point marks too, its place in the title (the one rule for / and the Stage)', () => {
    const hub = [{ key: 'h', title: 'The Abbey', points: [], spots: [{ key: 'h.spot.chapel', name: 'The chapel', points: [{ key: 'h.spot.chapel.p0', text: 'The bell tolls' }] }] }];
    assert.deepEqual(PC.pointMark({ pt: 'h.spot.chapel.p0', beat: 'h' }, { points: {} }, hub),
      { type: 'mark', point: 'h.spot.chapel.p0', mark: 'landed', beat: 'h', beatTitle: 'The Abbey · The chapel', text: 'The bell tolls' });
    assert.equal(PC.pointMark({ ptalt: 'overtaken', ptkey: 'h.spot.chapel.p0', beat: 'h' }, { points: { 'h.spot.chapel.p0': { mark: 'landed' } } }, hub).mark, 'overtaken');
  });
  it('pointRow draws the one row: box, words, two small buttons', () => {
    const h = PC.pointRow(beats[0].points[0], beats[0], 'landed');
    assert.match(h, /^<li class="landed"><button class="ptb landed" data-pt="b1.p0" data-beat="b1"[^>]*>✓<\/button><span class="pt-t">Hale lies about the ship<\/span><span class="ptalt">/);
  });
  it('anything else is no point', () => {
    assert.equal(PC.pointMark({ note: ADA }, st(''), beats), null);
  });
  it('the box and its buttons carry what pointMark reads', () => {
    const p = beats[0].points[0];
    const alt = PC.ptAltHTML(p, beats[0], 'missed');
    assert.match(alt, /data-ptalt="missed" data-ptkey="b1.p0" data-ptfocus="b1.p0:missed" data-beat="b1" aria-pressed="true" title="Tried and missed ✗. Click: clear"/);
    assert.match(alt, /data-ptalt="overtaken"[^>]*aria-pressed="false" title="Overtaken ⊘"/);
    assert.equal(PC.PT_TITLE[''], 'Not marked. Click: landed ✓');
  });
});

describe('createArm: the two-click button', () => {
  function arm() {
    let t = 1000;
    const timers = [];
    const ui = { armed: null };
    let draws = 0;
    const A = PC.createArm({ ui, update: () => { draws += 1; }, now: () => t, later: (fn, ms) => timers.push({ fn, ms }) });
    return { A, ui, timers, draws: () => draws, at: (ms) => { t = ms; } };
  }
  it('the first click arms and redraws; a second within 3 s does it', () => {
    const k = arm();
    let done = 0;
    k.A.armed('fightEnd', () => { done += 1; });
    assert.equal(done, 0);
    assert.equal(k.draws(), 1);
    assert.match(k.A.armBtn('fightEnd', 'End fight', 'id="fEnd" class="x"'), /^<button type="button" id="fEnd" data-arm="fightEnd" class="x arm" title="End fight">Sure\? click again<\/button>$/);
    k.at(3999);
    k.A.armed('fightEnd', () => { done += 1; });
    assert.equal(done, 1);
    assert.equal(k.ui.armed, null);
    assert.match(k.A.armBtn('fightEnd', 'End fight', 'id="fEnd"'), />End fight</);
  });
  it('a second click after 3 s only arms again', () => {
    const k = arm();
    let done = 0;
    k.A.armed('x', () => { done += 1; });
    k.at(4001);
    k.A.armed('x', () => { done += 1; });
    assert.equal(done, 0);
    assert.equal(k.ui.armed.at, 4001);
  });
  it('left alone, it disarms and redraws after 3 s', () => {
    const k = arm();
    k.A.armed('x', () => {});
    assert.equal(k.timers.length, 1);
    assert.equal(k.timers[0].ms, 3100);
    k.at(4101);
    k.timers[0].fn();
    assert.equal(k.ui.armed, null);
    assert.equal(k.draws(), 2);
  });
  it('a click on another button arms that one instead', () => {
    const k = arm();
    let done = 0;
    k.A.armed('a', () => { done += 1; });
    k.A.armed('b', () => { done += 1; });
    assert.equal(done, 0);
    assert.equal(k.ui.armed.id, 'b');
  });
});

describe('cueHTML', () => {
  const N = PC.names(() => model);
  const b = { key: 'b1' };
  const a = { when: 'Arriving', text: 'the Tiger', people: [TIGER, HALE] };
  it('no fight: Bring in anyone the Who line does not name', () => {
    const h = PC.cueHTML({ fight: null }, N.nameOf, b, a, new Set([HALE]));
    assert.match(h, /data-bringin="Creatures\/The_Tiger.md" data-beat="b1">Bring in The Tiger</);
    assert.doesNotMatch(h, /Bring in Marcus/);
  });
  it('in a fight: Add to the fight for anyone not ticked in', () => {
    const h = PC.cueHTML({ fight: { rows: [{ note: TIGER, in: true }] } }, N.nameOf, b, a, new Set());
    assert.doesNotMatch(h, /The Tiger to the fight/);
    assert.match(h, /data-faddcast="Characters\/NPCs\/Marcus_Hale.md"[^>]*>Add Marcus Hale to the fight</);
  });
});

describe('groups', () => {
  it('nothing before a model and a state', () => {
    assert.deepEqual(PC.groups(null, null), []);
  });
});

describe('the file', () => {
  it('parses in a browser context and sets window.RunSheetPageCommon from RunSheetShow and RunSheetState', () => {
    const src = fs.readFileSync(path.join(WEB, 'page-common.js'), 'utf8');
    const ctx = { RunSheetShow: { groupsOf: () => [{ key: 'g' }] }, RunSheetState: { armClick: () => ({ fire: true, armed: null }) } };
    ctx.self = ctx;
    vm.runInNewContext(src, ctx);
    assert.equal(typeof ctx.RunSheetPageCommon.pointMark, 'function');
    assert.deepEqual(ctx.RunSheetPageCommon.groups({}, {}), [{ key: 'g' }]);
  });
  it('gm.html loads it after state.js and before gm.js', () => {
    const html = fs.readFileSync(path.join(WEB, 'gm.html'), 'utf8');
    const at = (f) => html.indexOf(`src="/web/${f}"`);
    assert.ok(at('state.js') > 0 && at('page-common.js') > at('state.js') && at('gm.js') > at('page-common.js'));
  });
  it('gm.html loads every shared script (redraw.js and the rest) after state.js and before gm.js, each once, each a real file', () => {
    const html = fs.readFileSync(path.join(WEB, 'gm.html'), 'utf8');
    const srcs = [...html.matchAll(/<script src="([^"]+)"/g)].map((m) => m[1]);
    assert.strictEqual(new Set(srcs).size, srcs.length, 'no script twice');
    const at = (f) => srcs.indexOf(`/web/${f}`);
    for (const f of ['state.js', 'page-common.js', 'redraw.js', 'fight-frame.js']) assert.ok(at(f) >= 0, `${f} is loaded`);
    // page-common.js and redraw.js take state.js's place in the order; both come before gm.js, which calls them at start
    assert.ok(at('state.js') < at('page-common.js') && at('state.js') < at('redraw.js'), 'redraw.js and page-common.js after state.js');
    for (const f of ['page-common.js', 'redraw.js', 'fight-frame.js', 'side-colours.js', 'show.js']) assert.ok(at(f) < at('gm.js'), `${f} before gm.js`);
    assert.ok(at('gm-fight.js') > at('gm.js'), 'gm-fight.js after gm.js');
    for (const s of srcs.filter((x) => x.startsWith('/web/'))) assert.ok(fs.existsSync(path.join(WEB, s.slice('/web/'.length))), `${s} exists`);
  });
});

describe('the Attach menu lists every point a beat holds (Sol I4, review wave)', () => {
  it("the beat's own, then each place's, labelled with its place", () => {
    const b = { title: 'The Abbey', points: [{ key: 'a', text: 'Bell' }], spots: [{ name: 'Chapel', points: [{ key: 'c', text: 'Knife' }] }, { name: 'Walls' }] };
    assert.deepStrictEqual(PC.attachablePoints(b), [['a', 'The Abbey: Bell'], ['c', 'The Abbey \u00b7 Chapel: Knife']]);
    assert.deepStrictEqual(PC.attachablePoints({ title: 'T' }), []);
  });
});

it('/ draws its Attach menu from attachablePoints (drift guard: no second list of points)', () => {
  const gm = fs.readFileSync(path.join(WEB, 'gm.js'), 'utf8');
  assert.match(gm, /kind === 'point'\) out\.push\(\.\.\.PC\.attachablePoints\(b\)\)/);
  assert.doesNotMatch(gm, /for \(const p of b\.points \|\| \[\]\) out\.push/);
});

// Fix wave FQ (Sol review I5, PRENTICE I2): the fight's cut lists a place's own points by the one place-key rule
describe("the fight's cut: the places it is at (placesOfFight)", () => {
  const spot = (key, name, n) => ({ key, name, points: Array.from({ length: n }, (_, i) => ({ key: `${key}.pt.${i}`, text: `${name} ${i}` })) });
  const hub = { key: 'b-hub', spots: [spot('b-hub.spot.a', 'Chapel', 2), spot('b-hub.spot.b', 'Walls', 1), spot('b-hub.spot.c', 'Yard', 0)] };
  const names = (f, b) => PC.placesOfFight(f, b).map((x) => x.name);

  it('a hub: the scene and the panels it holds, by spot key, in the beat\'s order; a place with no points is left out', () => {
    assert.deepStrictEqual(names({ beat: 'b-hub', scene: 'b-hub.spot.b', groups: ['b-hub.spot.a', 'b-hub.spot.c'] }, hub), ['Chapel', 'Walls']);
    assert.deepStrictEqual(names({ beat: 'b-hub', groups: ['b-hub'] }, hub), [], 'the hub\'s own key is none of its places');
  });
  it('a beat of one place (a hub cut down to one, or a non-hub beat): its place answers to the beat\'s key', () => {
    const one = { key: 'b-one', spots: [spot('b-one.spot.x', 'Gate House', 2)] };
    assert.deepStrictEqual(names({ beat: 'b-one', scene: 'b-one', groups: ['b-one'] }, one), ['Gate House'], 'the Stage\'s scene is the beat key');
    assert.deepStrictEqual(names({ beat: 'b-one', groups: [] }, one), ['Gate House'], 'a fight on the beat is at its one place');
    assert.deepStrictEqual(PC.placesOfFight(null, one), []);
  });
  it('one rule: stage-points.js and gm-fight.js both use page-common\'s (drift guard)', () => {
    assert.strictEqual(require(path.join(WEB, 'stage-points.js')).groupsForBeat({ key: 'b-one', spots: [spot('b-one.spot.x', 'G', 1)] })[0].key, 'b-one');
    assert.match(fs.readFileSync(path.join(WEB, 'stage-points.js'), 'utf8'), /const \{ sceneKeyOf \} = PC;/);
    assert.match(fs.readFileSync(path.join(WEB, 'gm-fight.js'), 'utf8'), /RunSheetPageCommon\.placesOfFight\(f, b\)/);
  });
});

// Sol final review (I): "Put back up" targets the panel the players' view draws for the fight's scene in the Plan as it is
// now. A hub cut down to one place answers to its beat's key, so the button must send that key, not the stale spot key.
describe('the stranded note\'s put-back key follows the current Plan', () => {
  const RS = require(path.join(WEB, 'state.js'));
  const SHOW = require(path.join(WEB, 'show.js'));
  const FM = require(path.join(WEB, 'fight-math.js'));
  const BEN = 'Characters/PCs/Ben Hart.md';
  const chapel = { key: 'b-hub.spot.chapel', name: 'Chapel', note: 'Locations/Chapel.md' };
  const plan = (spots) => ({ pcs: [{ note: ADA, name: 'Ada Moss' }, { note: BEN, name: 'Ben Hart' }], beats: [{ key: 'b-gate', title: 'Gate', spots: [] }, { key: 'b-hub', title: 'Hub', spots }] });
  // the fight started at the chapel; Ada stands at the Gate, whose panel the GM took down; the chapel's panel is not up
  const state = () => {
    let s = RS.emptyState({ stateId: 'x', session: 1, plan: 'p' });
    s = RS.reduce(s, { id: 'a1', type: 'move', pc: ADA, to: { beat: 'b-gate', spot: null, title: 'Gate' } }, '2026-12-04T10:00:00.000Z');
    s = RS.reduce(s, { id: 'a2', type: 'closePanel', group: 'b-gate' }, '2026-12-04T10:01:00.000Z');
    s.fight = { id: 'f1', beat: 'b-hub', scene: chapel.key, groups: [chapel.key], rows: [{ id: 'r1', kind: 'pc', note: ADA, in: true }], thresholds: [] };
    return s;
  };
  const opts = { fightGroupKeys: FM.fightGroupKeys, nameOf: (n) => n, label: (k) => k };
  it('a hub of two places: the chapel\'s own key', () => {
    const r = PC.stranded(plan([chapel, { key: 'b-hub.spot.ferry', name: 'Ferry' }]), state(), opts);
    assert.strictEqual(r.putBack, chapel.key);
  });
  it('the hub cut down to the chapel alone: the beat\'s key, which the players\' view then draws', () => {
    const m = plan([chapel]);
    const r = PC.stranded(m, state(), opts);
    assert.strictEqual(r.putBack, 'b-hub');
    assert.match(r.html, /data-strand-up="b-hub"/);
    let s = RS.reduce(state(), { id: 'a3', type: 'openPanel', group: r.putBack }, '2026-12-04T10:02:00.000Z');
    assert.ok(SHOW.visibleGroups(m, s).groups.some((g) => g.key === 'b-hub'), 'the put-back panel is on the players\' screen');
    // Sol FS review (I): past "the panel is visible": the put-back sends `regroup` with it, so the fight is the panel's
    assert.deepStrictEqual(r.regroup, { type: 'fightRegroup', fight: 'f1', from: [chapel.key], to: 'b-hub' });
    s = RS.reduce(s, { id: 'a4', ...r.regroup }, '2026-12-04T10:02:01.000Z');
    assert.deepStrictEqual([s.fight.scene, s.fight.groups], ['b-hub', ['b-hub']]);
    assert.deepStrictEqual(SHOW.visibleGroups(m, s, { fightGroupKeys: FM.fightGroupKeys }).fightGroups, ['b-hub'], 'the panel carries the order');
    const after = PC.stranded(m, s, opts);
    assert.match(after.html, /data-strand-move="1"/, 'Move is offered for Ada');
    assert.doesNotMatch(after.html, /data-strand-up/, 'not "Put back up" again');
    assert.deepStrictEqual(after.action && after.action.to.beat, 'b-hub');
    s = RS.reduce(s, { id: 'a5', ...after.action }, '2026-12-04T10:03:00.000Z');
    assert.strictEqual(PC.stranded(m, s, opts).html, '', 'moved: nobody stranded');
  });
  it('a hub of two places has nothing to regroup: the put-back key is the fight\'s own', () => {
    assert.strictEqual(PC.stranded(plan([chapel, { key: 'b-hub.spot.ferry', name: 'Ferry' }]), state(), opts).regroup, null);
  });
  it('the chapel gone from its beat: the beat\'s key; a key in no beat is itself', () => {
    assert.strictEqual(PC.stranded(plan([{ key: 'b-hub.spot.yard', name: 'Yard' }, { key: 'b-hub.spot.ferry', name: 'Ferry' }]), state(), opts).putBack, 'b-hub');
    assert.strictEqual(PC.panelKeyNow(plan([]), 'pn-1'), 'pn-1');
  });
});
