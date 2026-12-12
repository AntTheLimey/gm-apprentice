'use strict';
// Show over everything (the overlay, the Stage design's "The players' screen"): one picture over every panel on the
// players' screen until the GM takes it down. The state keeps one `overlay` ({ pic, note }); players.js decides whether it
// goes up and under which caption, by the rules a person or a place shown goes by; the record counts it only past the
// grace time, as a handout handed over, a person seen or a place shown.
const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const path = require('node:path');
const { readRunSheet } = require('../lib/run-sheet/read');
const { readTableLog } = require('../lib/run-sheet/table-log');
const RS = require('../lib/run-sheet/web/state');
const SHOW = require('../lib/run-sheet/web/show');
const R = require('../lib/run-sheet/record');
const M = require('../lib/run-sheet/web/fight-math');
const { forPlayers, backdropJudge } = require('../lib/run-sheet/players');
const { keeperPictures } = require('../lib/run-sheet/keeper-pictures');
const { buildIndex } = require('../lib/run-sheet/notes');
const { renderPlayers } = require('../lib/run-sheet/web/players/render');

const FIXTURE = path.join(__dirname, 'fixtures', 'run-sheet-players');
const PLAN = 'Chapters/Chapter 1/Sessions/Session 03/Session 03 - Next - Plan.md';
const ADA = 'Characters/PCs/Ada Moss.md';
const BEN = 'Characters/PCs/Ben Hart.md';
const GILT = 'Characters/NPCs/Masked Gilt.md';
const ABBOT = 'Characters/NPCs/Hidden Abbot.md';
const QUIET = 'Characters/NPCs/Quiet Dead.md';
const GATE = 'Locations/The Gate.md';
const GATE_HOUSE = 'Locations/The Gate House.md';
const MAP = 'Documents/Map of the Gate.md';
const GM_MAP = 'Documents/Map of the Gate (GM).md';
const A = (f) => `_attachments/${f}`;
const model = readRunSheet(FIXTURE, PLAN, { party: [ADA, BEN] });
const FIGHT = model.beats.find((b) => b.title === 'Ashfall Reckoning');
const idx = buildIndex(FIXTURE);
const keeper = keeperPictures({ notes: idx, shown: model.showableMaps });

const picId = (p) => crypto.createHash('sha256').update(p).digest('hex').slice(0, 20);
const pic = (p) => `/players/pic/${picId(p)}`;
const opts = (extra = {}) => ({ withheldWords: model.withheldWords, campaign: model.campaign, picId, keeper, picture: (p) => idx.picture(p), ...extra });
const view = (s, extra) => forPlayers(model, s, opts(extra));
const decide = (o, s = fresh(), extra) => { let seen = null; forPlayers(model, s, opts({ ...extra, expose: (x) => { seen = x; } })); return seen.overlay(o); };

let n = 0;
const T0 = Date.parse('2026-11-20T19:00:00.000Z');
const sec = (k) => new Date(T0 + k * 1000).toISOString();
const fresh = () => RS.emptyState({ stateId: 's', session: 'x', plan: PLAN });
const play = (steps, start) => steps.reduce((s, [t, a]) => RS.reduce(s, { id: `o-${++n}`, ...a }, sec(t)), start || fresh());
const over = (o) => ({ type: 'overlay', ...o });
const down = { type: 'overlay' };

describe('the overlay in the state', () => {
  it('starts empty; Show puts one picture up, another replaces it, an empty one takes it down', () => {
    assert.equal(fresh().overlay, null);
    let s = play([[0, over({ pic: A('gate-map.png') })]]);
    assert.deepEqual(s.overlay, { pic: A('gate-map.png'), note: null });
    s = play([[1, over({ pic: A('gilt-face.png'), note: GILT })]], s);
    assert.deepEqual(s.overlay, { pic: A('gilt-face.png'), note: GILT }, 'the second replaces the first');
    s = play([[2, down]], s);
    assert.equal(s.overlay, null);
  });

  it('refuses what is no picture and no note; a made-up person is no note', () => {
    for (const a of [{ pic: 'Notes/x.md' }, { note: 'new:Mahouts' }, { pic: 7 }, {}]) assert.equal(play([[0, over(a)]]).overlay, null, JSON.stringify(a));
  });

  it('a note shown over everything is shown (the reveal): shownEver at once, as a panel\'s Show', () => {
    const s = play([[0, over({ note: GILT })]]);
    assert.equal(s.shownEver[GILT], sec(0));
  });

  it('a fight keeps running underneath; taking it down leaves the fight and the panels as they were', () => {
    let s = play([[0, { type: 'move', pc: BEN, to: { beat: FIGHT.key, spot: null, title: FIGHT.title } }]]);
    const b = M.rowsForFight({ model, derived: RS.derive(model, s), state: s, beatKey: FIGHT.key, idBase: 'f1' });
    s = play([[1, { type: 'fightStart', beat: FIGHT.key, title: FIGHT.title, groups: b.groups, rows: b.rows, thresholds: b.thresholds }]], s);
    const before = JSON.stringify({ fight: s.fight, panels: s.panels });
    s = play([[2, over({ pic: A('gate-map.png') })], [3, down]], s);
    assert.equal(JSON.stringify({ fight: s.fight, panels: s.panels }), before);
    const v = view(play([[4, over({ pic: A('gate-map.png') })]], s));
    assert.ok(v.panels[0].order, 'the order is still sent, under the overlay');
    assert.ok(v.overlay);
  });

  it('has its own clock token: up with it, closed when it goes, never the note\'s own key', () => {
    let s = play([[0, over({ pic: A('gilt-face.png'), note: GILT })]]);
    const key = SHOW.overlayKey({ pic: A('gilt-face.png'), note: GILT });
    assert.ok(SHOW.visibleNotes(s).includes(key));
    assert.ok(!SHOW.visibleNotes(s).includes(GILT));
    assert.deepEqual(SHOW.overlayKeyOf(key), { pic: A('gilt-face.png'), note: GILT });
    s = play([[9, down]], s);
    assert.deepEqual(s.upTimes[key], { since: null, ms: 9000 });
  });
});

describe('the overlay on the players\' screen', () => {
  it('sends only the picture\'s public id and its caption', () => {
    const v = view(play([[0, over({ note: QUIET })]]));
    assert.deepEqual(Object.keys(v).sort(), ['campaign', 'layout', 'overlay', 'panels']);
    assert.deepEqual(Object.keys(v.overlay).sort(), ['caption', 'pic']);
    assert.deepEqual(v.overlay, { pic: pic(A('quiet-face.png')), caption: 'Quiet Dead' });
    assert.ok(!JSON.stringify(v).includes('quiet-face'), 'no file name');
    assert.ok(!('overlay' in view(fresh())), 'none until the GM shows one');
  });

  it('a person\'s own picture, a place, a map, a PC, and a bare picture with no caption', () => {
    assert.deepEqual(view(play([[0, over({ note: GATE })]])).overlay, { pic: pic(A('gate-place.png')), caption: 'The Gate' });
    assert.equal(view(play([[0, over({ note: MAP })]])).overlay.pic, pic(A('gate-map.png')));
    assert.deepEqual(view(play([[0, over({ note: ADA })]])).overlay, { pic: pic(A('ada.png')), caption: 'Ada' }, 'a PC by the name the panels give');
    assert.deepEqual(view(play([[0, over({ pic: A('gatehouse-room.png') })]])).overlay, { pic: pic(A('gatehouse-room.png')), caption: null });
  });

  it('a withheld person is refused, by their note or their picture', () => {
    for (const o of [{ note: ABBOT }, { note: ABBOT, pic: A('abbot-face.png') }, { pic: A('abbot-face.png') }]) {
      const v = view(play([[0, over(o)]]));
      assert.ok(!('overlay' in v), JSON.stringify(o));
      assert.ok(!JSON.stringify(v).includes(picId(A('abbot-face.png'))));
    }
    assert.match(decide({ note: ABBOT }).why, /Withheld/);
  });

  it('a disguise\'s true face is refused while masked, by any route; unmasked, it goes up with the true name', () => {
    for (const o of [{ note: GILT, pic: A('truename-face.png') }, { pic: A('truename-face.png') }, { pic: './_attachments/truename-face.png' }]) {
      const v = view(play([[0, over(o)]]));
      assert.ok(!('overlay' in v), JSON.stringify(o));
      assert.ok(!JSON.stringify(v).includes(picId(A('truename-face.png'))));
    }
    assert.match(decide({ pic: A('truename-face.png') }).why, /true face/);
    assert.deepEqual(view(play([[0, over({ note: GILT })]])).overlay, { pic: pic(A('gilt-face.png')), caption: 'Masked Gilt' }, 'the mask\'s face and name');
    const s = play([[0, { type: 'unmask', note: GILT, on: true, name: 'Lucan Truename', was: 'Masked Gilt', beat: FIGHT.key, title: FIGHT.title }], [1, over({ note: GILT })]]);
    assert.deepEqual(view(s).overlay, { pic: pic(A('truename-face.png')), caption: 'Lucan Truename' });
    // the page's chip still holds the mask's picture: asked for with his note, it is his face as the panels draw it now
    const chip = play([[2, over({ note: GILT, pic: A('gilt-face.png') })]], s);
    assert.deepEqual(view(chip).overlay, { pic: pic(A('truename-face.png')), caption: 'Lucan Truename' });
  });

  it('a pick that resolves to no file is refused, never swapped for the person\'s current face (two missing paths are not the same picture)', () => {
    const unmasked = play([[0, { type: 'unmask', note: GILT, on: true, name: 'Lucan Truename', was: 'Masked Gilt', beat: FIGHT.key, title: FIGHT.title }]]);
    // the mask's old file is gone from the vault, and so is the pick
    const gone = (p) => (p === A('gilt-face.png') || p === A('nowhere.png') ? null : idx.picture(p));
    const refused = decide({ note: GILT, pic: A('nowhere.png') }, unmasked, { picture: gone });
    assert.equal(refused.ok, false, JSON.stringify(refused));
    assert.equal(decide({ note: GILT }, unmasked, { picture: gone }).ok, true, 'no pick: the current face, as before');
  });

  it('a Keeper plate and a GM map are refused; the GM map\'s note gives no picture', () => {
    for (const o of [{ pic: A('gate-gm-secret.png') }, { note: GM_MAP }, { note: GM_MAP, pic: A('gate-gm-secret.png') }]) {
      const v = view(play([[0, over(o)]]));
      assert.ok(!('overlay' in v), JSON.stringify(o));
      assert.ok(!JSON.stringify(v).includes(picId(A('gate-gm-secret.png'))));
    }
    assert.match(decide({ pic: A('gate-gm-secret.png') }).why, /Keeper/);
  });

  it('with no Keeper set at all nothing goes up; a _meta picture, an escape and a missing file never do', () => {
    assert.ok(!('overlay' in view(play([[0, over({ pic: A('gate-map.png') })]]), { keeper: undefined })));
    for (const p of ['_meta/site/banner.png', '../outside.png', A('missing.png'), 'Notes/x.txt']) assert.ok(!('overlay' in view(play([[0, over({ pic: p })]]))), p);
  });

  it('never_show: a picture whose file name holds a never-show word is refused; a caption holding one is dropped', () => {
    const extra = { neverShow: ['Quiet Dead', 'gatehouse'] };
    assert.deepEqual(view(play([[0, over({ note: QUIET })]]), extra).overlay, { pic: pic(A('quiet-face.png')), caption: null });
    assert.ok(!('overlay' in view(play([[0, over({ pic: A('gatehouse-room.png') })]]), extra)));
    assert.match(decide({ pic: A('gatehouse-room.png') }, fresh(), extra).why, /never_show/);
  });

  it('an unnamed person goes up by the person word; a withheld place\'s picture with no caption', () => {
    const m = JSON.parse(JSON.stringify(model));
    m.notes[QUIET].named = false;
    const v = forPlayers(m, play([[0, over({ note: QUIET })]]), opts());
    assert.deepEqual(v.overlay, { pic: pic(A('quiet-face.png')), caption: m.withheldWords.person });
    assert.deepEqual(view(play([[0, over({ note: GATE_HOUSE })]])).overlay, { pic: pic(A('gatehouse-room.png')), caption: null });
  });

  it('a person with no picture has nothing to show', () => {
    assert.ok(!('overlay' in view(play([[0, over({ note: BEN })]]))));
    assert.match(decide({ note: BEN }).why, /No picture/);
  });

  it('render draws it over the panels, its caption escaped, only from the players\' own picture route', () => {
    const html = renderPlayers({ campaign: 'C', layout: 'none', panels: [], overlay: { pic: pic('x.png'), caption: '<b>Gate</b>' } });
    assert.match(html, /<div class="ovl"><img src="\/players\/pic\/[0-9a-f]{20}" alt=""><span class="ovc">&lt;b&gt;Gate&lt;\/b&gt;<\/span><\/div>/);
    assert.ok(!renderPlayers({ campaign: 'C', layout: 'none', panels: [], overlay: { pic: '/vault/x.png', caption: 'X' } }).includes('ovl'));
  });
});

describe('the overlay in the record (past the grace time)', () => {
  const judged = (s) => backdropJudge(model, s, { keeper, picture: (p) => idx.picture(p) });
  const NOTES = new Map([['The Gate', GATE], ['Masked Gilt', GILT], ['Map of the Gate', MAP]]);
  const linkFor = R.linkFor({ resolve: (t) => NOTES.get(t) || null });
  const log = (s, t) => readTableLog(R.tableLogBody(model, s, { linkFor, now: sec(t), backdropSeen: judged(s) })).sections;
  const lines = (m, name) => (m.get(name) || '').trim().split('\n').filter(Boolean);

  it('a picture shown over everything 6 s is handed over; 2 s is not', () => {
    const p = A('gatehouse-room.png');
    assert.deepEqual(lines(log(play([[0, over({ pic: p })], [6, down]]), 10), 'Handouts handed over').length, 1);
    assert.deepEqual(lines(log(play([[0, over({ pic: p })], [2, down]]), 10), 'Handouts handed over'), []);
  });

  it('a picture asked for by a note-less overlay that no list offers is handed over once, by its path', () => {
    const p = A('gate-map.png');
    const got = lines(log(play([[0, over({ pic: p })], [7, down], [8, over({ pic: p })], [20, down]]), 30), 'Handouts handed over');
    assert.deepEqual(got, [`- [[${p}]]`]);
  });

  it('a showable map shown over everything past grace is handed over by its note', () => {
    assert.deepEqual(lines(log(play([[0, over({ note: MAP })], [6, down]]), 10), 'Handouts handed over'), ['- [[Map of the Gate]]']);
  });

  it('a Plan place shown over everything past grace is under Places the party went; 2 s is not', () => {
    assert.deepEqual(lines(log(play([[0, over({ note: GATE })], [6, down]]), 10), R.PLACES_WENT), ['- [[The Gate]]']);
    assert.deepEqual(lines(log(play([[0, over({ note: GATE })], [2, down]]), 10), R.PLACES_WENT), []);
  });

  it('a person shown over everything past grace is seen (upPastGrace, for Threads in play); a portrait is no handout', () => {
    const s = play([[0, over({ note: GILT })], [6, down]]);
    const d = RS.derive(model, s, { now: sec(10), backdropSeen: judged(s) });
    assert.ok(d.upPastGrace(GILT));
    assert.deepEqual(d.overlayNotes, [GILT]);
    assert.deepEqual(d.handedOver, []);
    const short = play([[0, over({ note: GILT })], [2, down]]);
    assert.ok(!RS.derive(model, short, { now: sec(10), backdropSeen: judged(short) }).upPastGrace(GILT));
  });

  it('a refused overlay up 60 s counts for nothing: a Keeper plate, a withheld person, a true face', () => {
    for (const o of [{ pic: A('gate-gm-secret.png') }, { note: ABBOT }, { pic: A('truename-face.png') }]) {
      const s = play([[0, over(o)], [60, down]]);
      const d = RS.derive(model, s, { now: sec(70), backdropSeen: judged(s) });
      assert.deepEqual(d.handedOver, [], JSON.stringify(o));
      assert.ok(!d.upPastGrace(o.note || o.pic), JSON.stringify(o));
      const body = R.tableLogBody(model, s, { linkFor, now: sec(70), backdropSeen: judged(s) });
      assert.ok(!body.includes('gm-secret') && !body.includes('Hidden Abbot') && !body.includes('truename'), JSON.stringify(o));
    }
  });

  it('no judge: nothing shown over everything counts', () => {
    const s = play([[0, over({ pic: A('gatehouse-room.png') })], [60, down]]);
    assert.deepEqual(RS.derive(model, s, { now: sec(70) }).handedOver, []);
  });

  it('the server keeps a handed-over overlay picture as seen (handedEver)', () => {
    const s = play([[0, over({ pic: A('gatehouse-room.png') })], [9, down]]);
    const ever = R.handedEverNext(model, s, { now: sec(10), backdropSeen: judged(s) });
    assert.deepEqual(ever.map((h) => h.note), [A('gatehouse-room.png')]);
  });
});

// What covers the panels stops their grace clocks, and what the players' view refuses covers nothing (the server's cover
// decision, as players.js draws it; the reducer has no model).
describe('the grace clocks under the overlay and the Map', () => {
  const B0 = model.beats[0];
  const cover = (s) => (s.overlay ? { overlay: backdropJudge(model, s, { keeper, picture: (p) => idx.picture(p) })(null, { overlay: s.overlay }) === 'itself' } : {});
  const playC = (steps) => steps.reduce((s, [t, a]) => RS.reduce(s, { id: `c-${++n}`, ...a }, sec(t), sec(t), { cover }), fresh());
  const put = { type: 'move', pc: ADA, to: { beat: B0.key, spot: null, title: B0.title } };

  it('a panel under a drawn overlay waits: its clock holds from the time the overlay comes up until it goes', () => {
    const s = playC([[0, put], [1, over({ pic: A('gatehouse-room.png') })], [9, down]]);
    assert.deepEqual(s.upTimes[B0.key], { since: sec(9), ms: 1000 });
    assert.deepEqual(s.upTimes[ADA], { since: sec(9), ms: 1000 });
    // the same with no cover decision at all: a drawn overlay is the default
    const d = play([[0, put], [1, over({ pic: A('gatehouse-room.png') })], [9, down]]);
    assert.deepEqual(d.upTimes[B0.key], { since: sec(9), ms: 1000 });
  });

  it('a panel opened under a drawn overlay does not count while it is covered', () => {
    const s = playC([[0, over({ pic: A('gatehouse-room.png') })], [1, put], [9, down]]);
    assert.deepEqual(s.upTimes[B0.key], { since: sec(9), ms: 0 });
  });

  it('an overlay the players\' view refuses counts nothing and covers nothing: the panel under it keeps running', () => {
    const s = playC([[0, put], [1, over({ note: ABBOT })], [20, down]]);
    assert.ok(!Object.keys(s.upTimes).some((k) => SHOW.overlayKeyOf(k)), 'no clock for the refused overlay');
    assert.deepEqual(s.upTimes[B0.key], { since: sec(0), ms: 0 });
  });

  it('a picture shown over the Map counts, as it is drawn over it; the panels under both still wait', () => {
    const s = playC([[0, put], [1, { type: 'mapUp', up: true, note: 'Documents/Star Map.md' }], [2, over({ pic: A('gatehouse-room.png') })], [12, down]]);
    const k = Object.keys(s.upTimes).find((x) => SHOW.overlayKeyOf(x));
    assert.ok(k, 'the overlay has a clock');
    assert.strictEqual(s.upTimes[k].ms, 10000);
    // the picture comes down but the Map is still up: the panel still waits
    assert.deepEqual(s.upTimes[B0.key], { since: null, ms: 1000 });
  });

  it('a drawn Map covers the panels; with no map that may go up it covers nothing', () => {
    const steps = [[0, put], [1, { type: 'mapUp', up: true, note: 'Documents/Star Map.md' }], [9, { type: 'mapUp', up: false }]];
    assert.deepEqual(playC(steps).upTimes[B0.key], { since: sec(9), ms: 1000 });
    const none = steps.reduce((s, [t, a]) => RS.reduce(s, { id: `c-${++n}`, ...a }, sec(t), sec(t), { cover: () => ({ map: false }) }), fresh());
    assert.deepEqual(none.upTimes[B0.key], { since: sec(0), ms: 0 });
  });
});
