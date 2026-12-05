'use strict';
// The Stage's Points to land logic (stage-points.js; decisions 3, 4 and 8), pure, on the Plan FP's fixture holds: which
// points a scene or beat shows (a hub place's own first, then the beat's as "Anywhere here"), which are open, the row each
// draws as and the one `mark` a click sends. The same mark, in a real browser against /, is run-sheet-stage-points-browser.
const { describe, it, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { readRunSheet } = require('../lib/run-sheet/read');
const RS = require('../lib/run-sheet/web/state');
const SP = require('../lib/run-sheet/web/stage-points');

const FIXTURE = path.join(__dirname, 'fixtures', 'run-sheet-players');
const PLAN = 'Chapters/Chapter 1/Sessions/Session 03/Session 03 - Next - Plan.md';
const ADA = 'Characters/PCs/Ada Moss.md';
const made = [];
after(() => { for (const d of made) fs.rmSync(d, { recursive: true, force: true }); });

const vault = fs.mkdtempSync(path.join(os.tmpdir(), 'rs-stagepoints-'));
made.push(vault);
fs.cpSync(FIXTURE, vault, { recursive: true });
// FP's hub fixture, plus a one-place beat with a point of its own
fs.writeFileSync(path.join(vault, PLAN), `${fs.readFileSync(path.join(__dirname, 'fixtures', 'run-sheet-hub-points-plan.md'), 'utf8')}
**Points to land**
- [ ] The bell rings once before dawn.

### Scene 2: The Road
**Place:** [[The Gate]]
**Points to land**
- [ ] Ada spots the tracks. <script>x</script>
- [ ] A rider is seen on the ridge.
`);
const model = readRunSheet(vault, PLAN, { party: [ADA] });
const state0 = () => RS.emptyState({ stateId: 's', session: 'x', plan: PLAN });
const derived = (s) => RS.derive(model, s);
const hub = model.beats.find((b) => (b.spots || []).length > 1);
const road = model.beats.find((b) => b.title === 'The Road');
const spot = (n) => hub.spots.find((s) => s.name === n);
const wing = spot('The guest wing');
const chapel = spot('The chapel');
const walls = spot('The walls');
const act = (s, a) => RS.reduce(s, { id: `a${Math.random()}`, ...a }, '2026-12-04T10:00:00.000Z');

describe('which points a scene shows', () => {
  it('the fixture reads: two places with their own points, the beat\'s own, a plain beat', () => {
    assert.equal(wing.points.length, 2);
    assert.equal(chapel.points.length, 1);
    assert.equal(walls.points, undefined);
    assert.equal(hub.points.length, 1);
    assert.equal(road.points.length, 2);
  });
  it('a hub place: its own first, named, then the beat\'s as Anywhere here', () => {
    const g = SP.groupsForScene(hub, wing.key);
    assert.deepEqual(g.map((x) => [x.key, x.name, x.points.length]), [[wing.key, 'The guest wing', 2], [null, 'Anywhere here', 1]]);
    assert.deepEqual(g[0].points.map((p) => p.text), wing.points.map((p) => p.text), 'its own first');
  });
  it('a hub place with none of its own shows the beat\'s alone, unnamed; a beat with none shows nothing', () => {
    assert.deepEqual(SP.groupsForScene(hub, walls.key).map((x) => [x.name, x.points.length]), [[null, 1]]);
    assert.deepEqual(SP.groupsForScene({ key: 'b', points: [], spots: [] }, 'b'), []);
    assert.deepEqual(SP.groupsForScene(null, 'x'), []);
  });
  it('Tonight\'s groups: each place with points in order, then the beat\'s; Anywhere here only when a place is above it', () => {
    assert.deepEqual(SP.groupsForBeat(hub).map((x) => [x.name, x.points.length]), [['The guest wing', 2], ['The chapel', 1], ['Anywhere here', 1]]);
    assert.deepEqual(SP.groupsForBeat(road).map((x) => [x.name, x.points.length]), [[null, 2]]);
  });
  it('the beat a key belongs to: a hub place\'s hub, the beat itself, none for a scene made at the table', () => {
    const beats = derived(state0()).beats;
    assert.equal(SP.beatFor(beats, model.scenes, wing.key).key, hub.key);
    assert.equal(SP.beatFor(beats, model.scenes, road.key).key, road.key);
    assert.equal(SP.beatFor(beats, model.scenes, 't-9'), null);
  });
});

describe('what is still open', () => {
  const beats = (s) => derived(s).beats;
  const count = (s, key) => SP.openCount(beats(s), model.scenes, s.points, key);
  it('counts a place\'s own and the beat\'s; landed and overtaken drop out; tried and missed stays open', () => {
    let s = state0();
    assert.deepEqual([wing.key, chapel.key, walls.key, road.key].map((k) => count(s, k)), [3, 2, 1, 2]);
    s = act(s, { type: 'mark', point: wing.points[0].key, mark: 'landed', beat: hub.key });
    assert.equal(count(s, wing.key), 2);
    assert.equal(count(s, chapel.key), 2, 'another place is not touched by it');
    s = act(s, { type: 'mark', point: wing.points[1].key, mark: 'missed', beat: hub.key });
    assert.equal(count(s, wing.key), 2, 'tried and missed is still out there');
    s = act(s, { type: 'mark', point: wing.points[1].key, mark: 'overtaken', beat: hub.key });
    assert.equal(count(s, wing.key), 1);
    s = act(s, { type: 'mark', point: hub.points[0].key, mark: 'landed', beat: hub.key });
    assert.equal(count(s, wing.key), 0);
    assert.equal(count(s, walls.key), 0, 'the beat\'s point lands for every place');
    assert.equal(count(s, chapel.key), 1);
  });
  it('0 for a scene with no beat or no points', () => {
    assert.equal(count(state0(), 't-9'), 0);
  });
  it('openIn and totalIn say what Tonight\'s header says', () => {
    let s = state0();
    const g = SP.groupsForBeat(hub);
    assert.deepEqual([SP.openIn(g, s.points), SP.totalIn(g)], [4, 4]);
    s = act(s, { type: 'mark', point: chapel.points[0].key, mark: 'landed', beat: hub.key });
    s = act(s, { type: 'mark', point: wing.points[0].key, mark: 'missed', beat: hub.key });
    assert.deepEqual([SP.openIn(g, s.points), SP.totalIn(g)], [3, 4]);
  });
});

describe('the one mark action', () => {
  const beats = () => derived(state0()).beats;
  const marks = (point, mark) => ({ [point]: { mark } });
  it('the box: unmarked to landed, any mark back to none; a button its mark, or none when it is already that', () => {
    const p = road.points[0];
    const base = { beat: road.key };
    assert.equal(SP.markAction(beats(), {}, { pt: p.key, ...base }).mark, 'landed');
    for (const m of ['landed', 'missed', 'overtaken']) assert.equal(SP.markAction(beats(), marks(p.key, m), { pt: p.key, ...base }).mark, '', `box on ${m}`);
    assert.equal(SP.markAction(beats(), {}, { ptalt: 'missed', ptkey: p.key, ...base }).mark, 'missed');
    assert.equal(SP.markAction(beats(), marks(p.key, 'missed'), { ptalt: 'missed', ptkey: p.key, ...base }).mark, '');
    assert.equal(SP.markAction(beats(), marks(p.key, 'landed'), { ptalt: 'overtaken', ptkey: p.key, ...base }).mark, 'overtaken');
  });
  it('a beat point\'s action is exactly the run sheet\'s: point, mark, beat, beatTitle, text', () => {
    const p = road.points[1];
    assert.deepEqual(SP.markAction(beats(), {}, { pt: p.key, beat: road.key }),
      { type: 'mark', point: p.key, mark: 'landed', beat: road.key, beatTitle: road.title, text: p.text });
  });
  it('a hub place\'s point says its place in the title, as the Table Log\'s rows do; the state keeps it', () => {
    const p = chapel.points[0];
    const a = SP.markAction(beats(), {}, { pt: p.key, beat: hub.key });
    assert.equal(a.beatTitle, `${hub.title} · The chapel`);
    assert.equal(a.text, p.text);
    const s = act(state0(), a);
    const row = derived(s).pointsBy.landed.find((r) => r.key === p.key);
    assert.equal(row.beatTitle, a.beatTitle, 'the Table Log\'s row reads the same');
  });
  it('a button naming no point sends nothing; a point the Plan lost keeps its key and an empty title', () => {
    assert.equal(SP.markAction(beats(), {}, {}), null);
    assert.equal(SP.markAction(beats(), {}, undefined), null);
    const a = SP.markAction(beats(), {}, { pt: 'gone', beat: 'nope' });
    assert.deepEqual([a.point, a.mark, a.beatTitle, a.text], ['gone', 'landed', '', '']);
  });
});

describe('one source with the run sheet (page-common.js)', () => {
  const PC = require('../lib/run-sheet/web/page-common');
  it('a Stage mark and row are a / mark and row: the same functions, for a beat point and a hub place\'s', () => {
    const bs = derived(state0()).beats;
    for (const [p, b] of [[road.points[0], road], [chapel.points[0], hub]]) {
      const d = { pt: p.key, beat: b.key };
      assert.deepEqual(SP.markAction(bs, {}, d), PC.pointMark(d, { points: {} }, bs));
      for (const m of ['', 'landed', 'missed', 'overtaken']) assert.equal(SP.rowHtml(p, b, m ? { [p.key]: { mark: m } } : {}), PC.pointRow(p, b, m));
    }
  });
  it('the labels and symbols are page-common\'s own, not copies', () => {
    assert.strictEqual(SP.PT, PC.PT);
    assert.strictEqual(SP.PT_TITLE, PC.PT_TITLE);
    assert.strictEqual(SP.PT_ALT, PC.PT_ALT);
  });
});

describe('the row', () => {
  it('is the run sheet\'s: a box with its three states, the words, the two small buttons', () => {
    const p = road.points[1];
    const li = (m) => SP.rowHtml(p, road, m ? { [p.key]: { mark: m } } : {});
    assert.match(li(''), /^<li class=""><button class="ptb " data-pt="[^"]+" data-beat="[^"]+" type="button" title="Not marked\. Click: landed ✓" aria-label="Not marked\. Click: landed ✓"><\/button>/);
    for (const [m, sym] of [['landed', '✓'], ['missed', '✗'], ['overtaken', '⊘']]) {
      const h = li(m);
      assert.match(h, new RegExp(`^<li class="${m}"><button class="ptb ${m}"`));
      assert.ok(h.includes(`>${sym}</button><span class="pt-t">`), m);
      assert.ok(h.includes(`class="mini on" data-ptalt="${m}"`) || m === 'landed', `the ${m} button is on`);
    }
    assert.equal((li('').match(/data-ptalt="/g) || []).length, 2);
  });
  it('words come from the server\'s HTML when it gave some, and are escaped when it did not', () => {
    const plain = SP.rowHtml({ key: 'k', text: 'a <b>&</b> c' }, { key: 'b' }, {});
    assert.ok(plain.includes('<span class="pt-t">a &lt;b&gt;&amp;&lt;/b&gt; c</span>'));
    const rich = SP.rowHtml({ key: 'k', text: 'x', textHtml: '<a class="lk" data-note="n">X</a>' }, { key: 'b' }, {});
    assert.ok(rich.includes('<span class="pt-t"><a class="lk" data-note="n">X</a></span>'));
    assert.ok(!SP.rowHtml(road.points[0], road, {}).includes('<script>'), 'a script in a point is never live');
  });
});

describe('a beat of exactly one place (Sol I5, PRENTICE M2)', () => {
  const { readBeats } = require('../lib/run-sheet/beats');
  const { buildIndex } = require('../lib/run-sheet/notes');
  const FIX = path.join(__dirname, 'fixtures', 'run-sheet');
  const plan = (body) => readBeats(`## Planned Scenes\n\n${body}\n`, buildIndex(FIX)).beats[0];
  // a hub cut down to one place, and a non-hub beat with `(at <its place>)`
  const cut = plan('### Scene 1: The Abbey (hub)\n**Where they can go**\n- **The chapel:** a knife.\n\n**Points to land** (at The chapel)\n- [ ] The knife is hers.\n\n**Points to land**\n- [ ] The bell.\n');
  const plain = plan('### Scene 1: The Gate\n**Place:** [[The Gate House]]\n\n**Points to land** (at The Gate House)\n- [ ] The lodge is warm.\n');
  const scenesOf = (b) => [{ key: b.key, beat: b.key }];

  it('the reader hangs the list on its one place in both shapes', () => {
    assert.equal(cut.spots.length, 1);
    assert.deepEqual(cut.spots[0].points.map((p) => p.text), ['The knife is hers.']);
    assert.deepEqual(plain.spots[0].points.map((p) => p.text), ['The lodge is warm.']);
  });
  it('the scene (the beat\'s key) shows the place\'s points, first and named, then the beat\'s', () => {
    assert.deepEqual(SP.groupsForScene(cut, cut.key).map((g) => [g.key, g.name, g.points.length]), [[cut.key, 'The chapel', 1], [null, 'Anywhere here', 1]]);
    assert.deepEqual(SP.groupsForScene(plain, plain.key).map((g) => [g.key, g.name, g.points.length]), [[plain.key, plain.spots[0].name, 1]]);
  });
  it('the scene counts them open until landed', () => {
    const marks = {};
    assert.equal(SP.openCount([cut], scenesOf(cut), marks, cut.key), 2);
    assert.equal(SP.openCount([plain], scenesOf(plain), marks, plain.key), 1);
    const landed = { [plain.spots[0].points[0].key]: { mark: 'landed' } };
    assert.equal(SP.openCount([plain], scenesOf(plain), landed, plain.key), 0);
  });
  it('Tonight\'s place heading opens a scene that exists: the beat\'s own key, not a spot key', () => {
    for (const b of [cut, plain]) {
      const g = SP.groupsForBeat(b).find((x) => x.name && x.name !== SP.ANYWHERE);
      assert.equal(g.key, b.key);
      assert.ok(scenesOf(b).some((sc) => sc.key === g.key));
    }
  });
});
