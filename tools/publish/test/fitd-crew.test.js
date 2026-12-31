'use strict';
// The Blades crew sheet's live client (#1064 Task 7), its parts that touch no page: the patch a tap makes, the
// coalescing of taps into one PUT at a time, the field-by-field merge of what the server holds, the resend of a
// write the server lost (confirm-and-retry), the seed the page sends, and the poll that pauses while the page is hidden.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const crew = require('../js/fitd-crew.js');

const clone = (o) => JSON.parse(JSON.stringify(o));
const tick = () => new Promise((r) => setTimeout(r, 0));
const settle = async () => { for (let i = 0; i < 6; i++) await tick(); };

const SEED = {
  tier: 1, hold: 'strong', rep: 3, heat: 2, wanted: 0, coin: 2, xp: 3, mastery: 0, reputation: 'Subtle', lair: 'a loft',
  hunting: null, huntingDetail: '', deity: '', notes: 'n',
  abilities: { Everyone: 1 }, upgrades: {}, lairUp: { vault: 0 }, training: { Insight: 1 }, quality: {}, claims: { '1-3': true }, contacts: { Rolan: 'favourite' },
  cohorts: [{ name: 'Lanterns', type: 'Thugs', kind: 'gang', weak: false, impaired: false, broken: false, armor: false }, null, null, null],
  veteran: [], factions: [{ id: 'the-red-sashes', faction: 'The Red Sashes', status: 1 }], features: [],
};

// A fetch double: every call waits until the test answers it with { status, body }.
function fakeFetch() {
  const calls = [];
  function f(url, opts = {}) {
    let answer;
    const p = new Promise((r) => { answer = r; });
    const call = { url, method: opts.method || 'GET', body: opts.body ? JSON.parse(opts.body) : null };
    call.answer = (status, body) => answer({ status, ok: status >= 200 && status < 300, json: () => Promise.resolve(body) });
    calls.push(call);
    return p;
  }
  f.calls = calls;
  f.puts = () => calls.filter((c) => c.method === 'PUT');
  f.gets = () => calls.filter((c) => c.method === 'GET');
  return f;
}

function makeSync(over = {}) {
  const fetch = fakeFetch();
  let local = { ...clone(SEED), name: 'The Silk Lanterns', tab: 'claims' };
  const seen = [];
  let locked = 0;
  const sync = crew.createSync({
    fetch, key: 'crew:test:the-silk-lanterns', note: 'h1', gen: 77, seed: clone(SEED),
    code: () => 'ABCD',
    getLocal: () => local,
    onState: (s, changed) => { local = s; seen.push({ s, changed }); },
    onLocked: () => { locked++; },
    now: () => 1000,
    ...over,
  });
  // A tap: a change to the local state, as the page makes one.
  const tap = (fn) => { const before = clone(local); fn(local); return sync.change(before, local); };
  return { sync, fetch, tap, seen, get local() { return local; }, set local(v) { local = v; }, get locked() { return locked; } };
}

test('diffPatch: scalars, map entries added and removed, features, slots and factions by id', () => {
  const a = clone(SEED);
  const b = clone(SEED);
  b.heat = 5;
  b.upgrades.Steady = 1;
  delete b.claims['1-3'];
  b.contacts = { Marlo: 'favourite' };
  b.features = ['Forgotten'];
  b.cohorts[1] = { name: '', type: '', kind: 'gang', weak: false, impaired: false, broken: false, armor: false };
  b.cohorts[0].weak = true;
  b.veteran = [{ from: 'bravos', name: 'Dangerous' }];
  b.factions[0].status = -2;
  assert.deepEqual(crew.diffPatch(a, b), {
    heat: 5,
    upgrades: { Steady: 1 },
    claims: { '1-3': null },
    contacts: { Rolan: null, Marlo: 'favourite' },
    features: { Forgotten: true },
    cohorts: { 0: b.cohorts[0], 1: b.cohorts[1] },
    veteran: { 0: { from: 'bravos', name: 'Dangerous' } },
    factions: { 'the-red-sashes': b.factions[0] },
  });
  // UI state and the name are never sent
  const c = clone(SEED);
  Object.assign(c, { tab: 'cohorts', sel: '0-1', vetOpen: 0, vetSrc: 'bravos', name: 'x' });
  assert.deepEqual(crew.diffPatch(SEED, c), {});
  // a dropped Veteran slot goes as null; a map key with a dot keeps it
  const d = clone(SEED); d.veteran = [{ from: 'bravos', name: 'Dangerous' }, { from: 'cult', name: 'Anointed' }];
  const e = clone(d); e.veteran = e.veteran.slice(0, 1); e.upgrades['Hidden. Lair'] = 1;
  assert.deepEqual(crew.diffPatch(d, e), { veteran: { 1: null }, upgrades: { 'Hidden. Lair': 1 } });
  assert.deepEqual(crew.patchPaths(crew.diffPatch(d, e)).sort(), ['upgrades.Hidden. Lair', 'veteran.1']);
});

test('mergeState: the server wins field by field, except where a local change is still on its way', () => {
  const local = { ...clone(SEED), heat: 6, tab: 'cohorts', sel: '0-1' };
  local.upgrades.Steady = 2;
  const server = clone(SEED);
  server.heat = 3; server.rep = 7; server.upgrades = { Steady: 1, Ironhook: 1 }; server.claims = {}; server.features = ['Forgotten'];
  const { state, changed } = crew.mergeState(local, server, new Set(['heat', 'upgrades.Steady']));
  assert.equal(state.heat, 6, 'a pending heat is not overwritten');
  assert.equal(state.rep, 7);
  assert.deepEqual(state.upgrades, { Steady: 2, Ironhook: 1 });
  assert.deepEqual(state.claims, {}, 'a claim another phone gave up goes');
  assert.deepEqual(state.features, ['Forgotten']);
  assert.equal(state.tab, 'cohorts', 'this phone\'s own view stays');
  assert.equal(state.sel, '0-1');
  assert.deepEqual(changed, { rep: true, upgrades: true, claims: true, features: true });
  // a pending deletion stays deleted
  const l2 = clone(SEED); delete l2.claims['1-3'];
  assert.deepEqual(crew.mergeState(l2, clone(SEED), new Set(['claims.1-3'])).state.claims, {});
});

test('one PUT in flight: taps made while it is out go together in the next', async () => {
  const t = makeSync();
  t.tap((s) => { s.heat = 3; });
  await settle();
  assert.equal(t.fetch.puts().length, 1);
  assert.deepEqual(t.fetch.puts()[0].body, { key: 'crew:test:the-silk-lanterns', code: 'ABCD', patch: { heat: 3 } });
  t.tap((s) => { s.heat = 4; });
  t.tap((s) => { s.upgrades.Steady = 1; });
  t.tap((s) => { s.claims['0-2'] = true; });
  await settle();
  assert.equal(t.fetch.puts().length, 1, 'nothing more while one is out');
  const server = { ...clone(SEED), heat: 3 };
  t.fetch.puts()[0].answer(200, { ok: true, state: server, stamps: { heat: 500 } });
  await settle();
  assert.equal(t.fetch.puts().length, 2);
  assert.deepEqual(t.fetch.puts()[1].body.patch, { heat: 4, upgrades: { Steady: 1 }, claims: { '0-2': true } });
  // the answer to the first PUT did not undo the taps still waiting
  assert.equal(t.local.heat, 4);
  assert.equal(t.local.upgrades.Steady, 1);
});

test('the first state heard after the page opens flashes nothing: it is the crew as it stands, not a change arriving', async () => {
  const t = makeSync();
  t.sync.poll();
  await settle();
  t.fetch.gets()[0].answer(200, { state: { ...clone(SEED), heat: 6, coin: 0, rep: 7 }, stamps: { heat: 900, coin: 100, rep: 900 }, stale: false });
  await settle();
  assert.equal(t.local.heat, 6);
  assert.deepEqual(t.seen.at(-1).changed, {});
  // the next poll that brings a change flashes it
  t.sync.poll();
  await settle();
  t.fetch.gets()[1].answer(200, { state: { ...clone(SEED), heat: 7, coin: 0, rep: 7 }, stamps: { heat: 950, coin: 100, rep: 900 }, stale: false });
  await settle();
  assert.deepEqual(t.seen.at(-1).changed, { heat: true });
});

test('a poll merges the server state, keeps a pending field, and flashes what another phone changed', async () => {
  const t = makeSync();
  // the page's first poll, at load: the crew as it stands
  t.sync.poll();
  await settle();
  t.fetch.gets()[0].answer(200, { state: clone(SEED), stamps: {}, stale: false });
  await settle();
  t.tap((s) => { s.coin = 3; });
  await settle();
  t.sync.poll();
  await settle();
  const get = t.fetch.gets()[1];
  assert.equal(get.url, '/api/crew?key=crew%3Atest%3Athe-silk-lanterns&note=h1');
  get.answer(200, { state: { ...clone(SEED), heat: 6, coin: 0 }, stamps: { heat: 900, coin: 100 }, stale: false });
  await settle();
  assert.equal(t.local.heat, 6);
  assert.equal(t.local.coin, 3, 'the in-flight coin stays');
  assert.deepEqual(t.seen.at(-1).changed, { heat: true });
});

test('confirm-and-retry: a write the server lost is sent again once; a newer write from another phone is left alone', async () => {
  let now = 1000;
  const t = makeSync({ now: () => now });
  t.tap((s) => { s.heat = 5; s.rep = 4; });
  await settle();
  t.fetch.puts()[0].answer(200, { ok: true, state: { ...clone(SEED), heat: 5, rep: 4 }, stamps: { heat: 500, rep: 500 } });
  await settle();
  now = 21000;
  // another phone's PUT read the record before ours and wrote after it: heat is back at 2 with its old stamp;
  // rep was changed again by another phone later (a newer stamp)
  t.sync.poll();
  await settle();
  t.fetch.gets()[0].answer(200, { state: { ...clone(SEED), heat: 2, rep: 9 }, stamps: { heat: 100, rep: 700 }, stale: false });
  await settle();
  assert.equal(t.fetch.puts().length, 2, 'one resend');
  assert.deepEqual(t.fetch.puts()[1].body.patch, { heat: 5 });
  assert.equal(t.local.heat, 5, 'the page keeps showing the write while it is resent');
  assert.equal(t.local.rep, 9, 'the newer write wins');
  t.fetch.puts()[1].answer(200, { ok: true, state: { ...clone(SEED), heat: 5, rep: 9 }, stamps: { heat: 800, rep: 700 } });
  await settle();
  // the next poll confirms it: nothing more is sent
  t.sync.poll();
  await settle();
  t.fetch.gets()[1].answer(200, { state: { ...clone(SEED), heat: 5, rep: 9 }, stamps: { heat: 800, rep: 700 }, stale: false });
  await settle();
  assert.equal(t.fetch.puts().length, 2);
});

test('confirm-and-retry: a lost write seen in another PUT\'s answer is resent too', async () => {
  const t = makeSync();
  t.tap((s) => { s.upgrades.Steady = 1; });
  await settle();
  t.fetch.puts()[0].answer(200, { ok: true, state: { ...clone(SEED), upgrades: { Steady: 1 } }, stamps: { 'upgrades.Steady': 500 } });
  await settle();
  t.tap((s) => { s.heat = 7; });
  await settle();
  // our second PUT's read missed the first (it was lost): the answer has no Steady at all
  t.fetch.puts()[1].answer(200, { ok: true, state: { ...clone(SEED), heat: 7 }, stamps: { heat: 600 } });
  await settle();
  assert.equal(t.fetch.puts().length, 3);
  assert.deepEqual(t.fetch.puts()[2].body.patch, { upgrades: { Steady: 1 } });
});

test('a crew nobody has seeded: the patch is answered 409, the seed goes, then the patch', async () => {
  const t = makeSync();
  t.tap((s) => { s.heat = 4; });
  await settle();
  t.fetch.puts()[0].answer(409, { error: 'noseed' });
  await settle();
  assert.deepEqual(t.fetch.puts()[1].body, { key: 'crew:test:the-silk-lanterns', code: 'ABCD', seed: SEED, note: 'h1', gen: 77 });
  t.fetch.puts()[1].answer(200, { ok: true, state: clone(SEED), stamps: { heat: 400 } });
  await settle();
  assert.deepEqual(t.fetch.puts()[2].body.patch, { heat: 4 });
  assert.equal(t.local.heat, 4);
});

test('a stale record (the note was edited by hand) gets one seed PUT, and its old state is not shown', async () => {
  const t = makeSync();
  t.sync.poll();
  await settle();
  t.fetch.gets()[0].answer(200, { state: { ...clone(SEED), heat: 8 }, stamps: { heat: 1 }, stale: true });
  await settle();
  assert.equal(t.local.heat, 2);
  assert.equal(t.fetch.puts().length, 1);
  assert.deepEqual(t.fetch.puts()[0].body, { key: 'crew:test:the-silk-lanterns', code: 'ABCD', seed: SEED, note: 'h1', gen: 77 });
  t.fetch.puts()[0].answer(200, { ok: true, state: clone(SEED), stamps: {} });
  await settle();
  t.sync.poll();
  await settle();
  t.fetch.gets()[1].answer(200, { state: clone(SEED), stamps: {}, stale: false });
  await settle();
  assert.equal(t.fetch.puts().length, 1, 'one seed only');
});

test('no record and no code: nothing is sent; the seed goes once the sheet is unlocked', async () => {
  let code = null;
  const t = makeSync({ code: () => code });
  t.sync.poll();
  await settle();
  t.fetch.gets()[0].answer(200, {});
  await settle();
  assert.equal(t.fetch.puts().length, 0);
  code = 'ABCD';
  t.sync.unlocked();
  await settle();
  assert.equal(t.fetch.puts().length, 1);
  assert.ok(t.fetch.puts()[0].body.seed);
});

test('a refused code (403): the pending taps are dropped, the page is told, and it shows the server again', async () => {
  const t = makeSync();
  t.sync.poll();
  await settle();
  t.fetch.gets()[0].answer(200, { state: clone(SEED), stamps: {}, stale: false });
  await settle();
  t.tap((s) => { s.heat = 9; });
  await settle();
  t.tap((s) => { s.rep = 1; });
  t.fetch.puts()[0].answer(403, { error: 'code' });
  await settle();
  assert.equal(t.locked, 1);
  assert.equal(t.local.heat, 2);
  assert.equal(t.local.rep, 3);
  assert.equal(t.fetch.puts().length, 1, 'nothing more sent');
});

test('the poll runs every 20 s while the page is visible, and stops while it is hidden', async () => {
  const timers = [];
  const listeners = {};
  const doc = { visibilityState: 'visible', addEventListener: (n, f) => { listeners[n] = f; } };
  const t = makeSync({
    doc,
    setInterval: (f, ms) => { const id = { f, ms, on: true }; timers.push(id); return id; },
    clearInterval: (id) => { if (id) id.on = false; },
  });
  t.sync.start();
  await settle();
  assert.equal(t.fetch.gets().length, 1, 'a poll at once');
  const live = () => timers.filter((x) => x.on);
  assert.equal(live().length, 1);
  assert.equal(live()[0].ms, 20000);
  t.fetch.gets()[0].answer(200, { state: clone(SEED), stamps: {}, stale: false });
  live()[0].f();
  await settle();
  assert.equal(t.fetch.gets().length, 2);
  t.fetch.gets()[1].answer(200, { state: clone(SEED), stamps: {}, stale: false });
  doc.visibilityState = 'hidden';
  listeners.visibilitychange();
  assert.equal(live().length, 0, 'no timer while hidden');
  doc.visibilityState = 'visible';
  listeners.visibilitychange();
  await settle();
  assert.equal(t.fetch.gets().length, 3, 'a poll on coming back');
  assert.equal(live().length, 1);
});

test('a network failure keeps the patch and sends it with the next poll', async () => {
  const t = makeSync();
  t.tap((s) => { s.heat = 1; });
  await settle();
  t.fetch.puts()[0].answer(500, {});
  await settle();
  assert.equal(t.fetch.puts().length, 1);
  assert.equal(t.local.heat, 1);
  t.sync.poll();
  await settle();
  t.fetch.gets()[0].answer(200, { state: clone(SEED), stamps: { heat: 1 }, stale: false });
  await settle();
  assert.equal(t.local.heat, 1, 'still pending, so the server\'s 2 is not shown');
  assert.equal(t.fetch.puts().length, 2);
  assert.deepEqual(t.fetch.puts()[1].body.patch, { heat: 1 });
});

// ------------------------------------------------------------------ round 1: server state is never trusted as markup
const { blades } = require('../lib/templates/fitd/data');
const CrewSheet = require('../js/fitd-crew-sheet.js');
const PcSheet = require('../js/fitd-sheet.js');
const BAD = '<img src=x onerror=alert(1)>';

test('the crew sheet draws markup from any field as text', () => {
  const s = CrewSheet.crewState({ ...clone(SEED), name: BAD });
  for (const f of ['tier', 'hold', 'rep', 'heat', 'wanted', 'coin', 'xp', 'mastery', 'reputation', 'lair', 'hunting', 'huntingDetail', 'deity', 'notes']) s[f] = BAD;
  s.cohorts[0] = { name: BAD, type: BAD, kind: BAD, weak: BAD, impaired: false, broken: false, armor: false };
  s.factions = [{ id: BAD, faction: BAD, status: BAD }];
  s.upgrades = { [BAD]: 1 }; s.contacts = { [BAD]: 'favourite' }; s.features = [BAD];
  s.lairUp = { vault: BAD }; s.veteran = [{ from: BAD, name: BAD }]; s.abilities = { Veteran: 1 };
  for (const type of ['shadows', 'cult', 'smugglers']) {
    const html = CrewSheet.renderCrew(s, blades(), { type, open: true });
    assert.ok(!html.includes('<img'), `${type}: raw markup on the sheet`);
  }
});

test('the scoundrel sheet draws markup from any field as text', () => {
  const B = blades();
  const s = PcSheet.pcState({ playbook: 'cutter', name: BAD, alias: BAD, look: BAD, heritage: BAD, heritageDetail: BAD, background: BAD, backgroundDetail: BAD,
    vice: BAD, viceDetail: BAD, stress: BAD, trauma: [BAD], harm: { 3: [BAD], 2: [BAD, BAD], 1: [BAD, BAD] }, healing: BAD, armor: { armor: BAD },
    abilities: {}, friends: { [BAD]: 'friend' }, dots: { hunt: BAD }, xp: { playbook: BAD, insight: BAD, prowess: BAD, resolve: BAD }, coin: BAD, stash: BAD,
    projects: [{ id: 'p', label: BAD, size: BAD, filled: BAD }, { text: BAD }], notes: BAD, used: { [BAD]: BAD } });
  s.traumaOpen = true;
  const html = PcSheet.renderPc(s, B, {});
  assert.ok(!html.includes('<img'), 'raw markup on the scoundrel sheet');
});

test('cleanState: numbers clamped to whole numbers in range, words from their lists, text as bounded text', () => {
  const lists = { reputations: ['Subtle', 'Strange'], huntingOptions: ['burglary', 'robbery'], crewTypes: ['bravos', 'cult'] };
  const s = crew.cleanState({
    tier: 9, rep: '4', heat: -3, wanted: 'x', coin: 2.6, xp: null, hold: BAD, reputation: BAD, hunting: 'Burglary', lair: 5, notes: 'n'.repeat(30000),
    upgrades: { Steady: '2', Ironhook: 99, __proto__: 1 }, claims: { '0-1': true, '9-9': true, '1-0': 'yes' }, contacts: { Rolan: 'favourite', Marlo: BAD },
    features: [BAD, 3, BAD], cohorts: [{ name: BAD, kind: BAD, weak: 'yes' }, 'x'], veteran: [{ from: 'bravos', name: 'Dangerous' }, { from: BAD, name: 'x' }, 7],
    factions: [{ faction: 'The Red Sashes', status: 9 }, { faction: 5 }, null],
  }, lists);
  assert.deepEqual([s.tier, s.rep, s.heat, s.wanted, s.coin, s.xp, s.hold, s.reputation, s.hunting, s.lair], [4, 4, 0, 0, 3, 0, 'strong', '', 'burglary', '']);
  assert.equal(s.notes.length, 20000);
  assert.deepEqual(s.upgrades, { Steady: 2, Ironhook: 4 });
  assert.equal(Object.getPrototypeOf(s.upgrades), Object.prototype);
  assert.deepEqual(s.claims, { '0-1': true });
  assert.deepEqual(s.contacts, { Rolan: 'favourite' });
  assert.deepEqual(s.features, [BAD]);
  assert.deepEqual(s.cohorts, [{ name: BAD, type: '', kind: 'gang', weak: false, impaired: false, broken: false, armor: false }, null, null, null]);
  assert.deepEqual(s.veteran, [{ from: 'bravos', name: 'Dangerous' }, null, null]);
  assert.deepEqual(s.factions, [{ id: 'the-red-sashes', faction: 'The Red Sashes', status: 3 }]);
  assert.deepEqual(crew.cleanState({ heat: 2 }), { heat: 2 }, 'absent fields stay absent');
});

test('a poll bringing a bad value draws the cleaned one', async () => {
  const t = makeSync({ lists: { reputations: ['Subtle'] } });
  t.sync.poll();
  await settle();
  t.fetch.gets()[0].answer(200, { state: { ...clone(SEED), hold: BAD, heat: '<b>', reputation: BAD }, stamps: {}, stale: false });
  await settle();
  assert.equal(t.local.hold, 'strong');
  assert.equal(t.local.heat, 0);
  assert.equal(t.local.reputation, '');
});

test('an older build\'s page: its seed is refused (409 older), it shows the record, and it never seeds again', async () => {
  const t = makeSync();
  t.sync.poll();
  await settle();
  t.fetch.gets()[0].answer(200, { state: { ...clone(SEED), heat: 8 }, stamps: { heat: 5 }, stale: true });
  await settle();
  assert.equal(t.fetch.puts().length, 1);
  t.fetch.puts()[0].answer(409, { ok: false, error: 'older', state: { ...clone(SEED), heat: 8 }, stamps: { heat: 5 } });
  await settle();
  assert.equal(t.local.heat, 8);
  t.sync.poll();
  await settle();
  t.fetch.gets()[1].answer(200, { state: { ...clone(SEED), heat: 9 }, stamps: { heat: 6 }, stale: true });
  await settle();
  assert.equal(t.local.heat, 9, 'the newer record is shown');
  assert.equal(t.fetch.puts().length, 1, 'no second seed');
  t.tap((s) => { s.rep = 6; });
  await settle();
  assert.deepEqual(t.fetch.puts()[1].body.patch, { rep: 6 }, 'its taps still go');
});

test('after a seed, writes confirmed before it are not resent over the new seed', async () => {
  let now = 1000;
  const t = makeSync({ now: () => now });
  t.tap((s) => { s.upgrades.Steady = 1; });
  await settle();
  t.fetch.puts()[0].answer(200, { ok: true, state: { ...clone(SEED), upgrades: { Steady: 1 } }, stamps: { 'upgrades.Steady': 500 } });
  await settle();
  // the GM edited the note: the page is stale, so its seed goes
  t.sync.poll();
  await settle();
  t.fetch.gets()[0].answer(200, { state: clone(SEED), stamps: {}, stale: true });
  await settle();
  t.fetch.puts()[1].answer(200, { ok: true, state: clone(SEED), stamps: { heat: 900 } });
  await settle();
  now = 5000;
  t.sync.poll();
  await settle();
  t.fetch.gets()[1].answer(200, { state: clone(SEED), stamps: { heat: 900 }, stale: false });
  await settle();
  assert.equal(t.fetch.puts().length, 2, 'Steady is not sent again');
});

test('a change the server will not take (413) is dropped, said, and not resent', async () => {
  const dropped = [];
  const t = makeSync({ onDropped: (st) => dropped.push(st) });
  t.sync.poll();
  await settle();
  t.fetch.gets()[0].answer(200, { state: clone(SEED), stamps: {}, stale: false });
  await settle();
  t.tap((s) => { s.notes = 'x'; });
  await settle();
  t.tap((s) => { s.heat = 5; });
  t.fetch.puts()[0].answer(413, { error: 'big' });
  await settle();
  assert.deepEqual(dropped, [413]);
  assert.equal(t.local.notes, 'n', 'the page shows the server again for it');
  assert.deepEqual(t.fetch.puts()[1].body.patch, { heat: 5 }, 'the next tap still goes');
  t.fetch.puts()[1].answer(200, { ok: true, state: { ...clone(SEED), heat: 5 }, stamps: { heat: 9 } });
  t.sync.poll();
  await settle();
  t.fetch.gets()[1].answer(200, { state: { ...clone(SEED), heat: 5 }, stamps: { heat: 9 }, stale: false });
  await settle();
  assert.equal(t.fetch.puts().length, 2, 'the notes are never sent again');
});

// ------------------------------------------------------------------ round 2
for (const error of ['older', 'known']) {
  test(`a seed answered 409 ${error} also ends the lost-write watch`, async () => {
    let now = 1000;
    const t = makeSync({ now: () => now });
    t.tap((s) => { s.upgrades.Steady = 1; });
    await settle();
    t.fetch.puts()[0].answer(200, { ok: true, state: { ...clone(SEED), upgrades: { Steady: 1 } }, stamps: { 'upgrades.Steady': 500 } });
    await settle();
    t.sync.poll();
    await settle();
    t.fetch.gets()[0].answer(200, { state: clone(SEED), stamps: {}, stale: true });
    await settle();
    t.fetch.puts()[1].answer(409, { ok: false, error, state: clone(SEED), stamps: { heat: 900 } });
    await settle();
    now = 5000;
    t.sync.poll();
    await settle();
    t.fetch.gets()[1].answer(200, { state: clone(SEED), stamps: { heat: 900 }, stale: false });
    await settle();
    assert.equal(t.fetch.puts().length, 2, 'Steady is not sent over the record');
  });
}

test('a patch answered with another 409 reloads from the state it brings, with no "too big" notice', async () => {
  const dropped = [];
  const t = makeSync({ onDropped: (st) => dropped.push(st) });
  t.tap((s) => { s.heat = 4; });
  await settle();
  t.fetch.puts()[0].answer(409, { error: 'noseed' });
  await settle();
  t.fetch.puts()[1].answer(200, { ok: true, state: clone(SEED), stamps: {} });
  await settle();
  t.fetch.puts()[2].answer(409, { error: 'noseed' }); // again: the seed did not take
  await settle();
  assert.deepEqual(dropped, []);
  assert.equal(t.local.heat, 2, 'shows the server again');
  t.tap((s) => { s.rep = 7; });
  await settle();
  t.fetch.puts().at(-1).answer(409, { ok: false, error: 'other', state: { ...clone(SEED), rep: 9 }, stamps: { rep: 3 } });
  await settle();
  assert.deepEqual(dropped, []);
  assert.equal(t.local.rep, 9, 'reloaded from the state the 409 brought');
});

test('a PUT whose answer lists dropped fields: said once, the field shows the server again, and it is not resent', async () => {
  let now = 1000;
  const refused = [];
  const t = makeSync({ now: () => now, onRefused: (paths) => refused.push(paths) });
  t.tap((s) => { s.notes = 'x'.repeat(30); s.heat = 6; });
  await settle();
  t.fetch.puts()[0].answer(200, { ok: true, state: { ...clone(SEED), heat: 6 }, stamps: { heat: 500, notes: 1 }, dropped: ['notes'] });
  await settle();
  assert.deepEqual(refused, [['notes']]);
  assert.equal(t.local.notes, 'n');
  assert.equal(t.local.heat, 6);
  now = 5000;
  t.sync.poll();
  await settle();
  t.fetch.gets()[0].answer(200, { state: { ...clone(SEED), heat: 6 }, stamps: { heat: 500, notes: 1 }, stale: false });
  await settle();
  assert.equal(t.fetch.puts().length, 1);
});

test('a seed whose notes the server dropped (too long) says so once', async () => {
  const refused = [];
  const t = makeSync({ onRefused: (p) => refused.push(p) });
  t.sync.poll();
  await settle();
  t.fetch.gets()[0].answer(200, {});
  await settle();
  t.fetch.puts()[0].answer(200, { ok: true, state: { ...clone(SEED), notes: undefined }, stamps: {}, dropped: ['notes'] });
  await settle();
  assert.deepEqual(refused, [['notes']]);
});

test('in a page without js/fitd-client.js the crew client stops quietly, leaving the static sheet', () => {
  const vm = require('node:vm');
  const src = require('node:fs').readFileSync(require.resolve('../js/fitd-crew.js'), 'utf8');
  const win = { document: { readyState: 'complete', getElementById: () => { throw new Error('mounted'); }, querySelector: () => null } };
  win.window = win;
  assert.doesNotThrow(() => vm.runInNewContext(src, win));
  assert.equal(win.BladesCrewLive, undefined);
});

// The field rules are written twice, once for the page (js/fitd-crew.js, a browser script) and once for the server
// (crew-core.mjs, a module): they must say the same, field by field.
test('the page and the server keep the same crew field rules: names, ranges and text lengths', async () => {
  const core = await import('../templates-scaffold/functions/api/crew-core.mjs');
  const R = crew.RULES;
  assert.deepEqual(R.SCALARS, core.SCALARS);
  assert.deepEqual(R.MAPS, core.MAPS);
  const scalarsRuled = [...Object.keys(R.RANGES), 'hold', ...Object.keys(R.TEXT)].sort();
  assert.deepEqual(scalarsRuled, [...core.SCALARS].sort(), 'every scalar has one rule on the page');
  const takes = (patch) => { const dropped = []; core.applyPatch(core.emptyRecord(), patch, 1, dropped); return dropped.length === 0; };
  for (const [f, [lo, hi]] of Object.entries(R.RANGES)) {
    assert.ok(takes({ [f]: lo }) && takes({ [f]: hi }), f);
    assert.ok(!takes({ [f]: lo - 1 }) && !takes({ [f]: hi + 1 }), f);
  }
  for (const [m, hi] of Object.entries(R.MAP_RANGES)) {
    assert.ok(takes({ [m]: { k: 0 } }) && takes({ [m]: { k: hi } }), m);
    assert.ok(!takes({ [m]: { k: -1 } }) && !takes({ [m]: { k: hi + 1 } }), m);
  }
  for (const [f, max] of Object.entries(R.TEXT)) {
    const word = 'x'.repeat(max);
    assert.ok(takes({ [f]: word }), f);
    assert.ok(!takes({ [f]: word + 'x' }), f);
  }
});

test('a seed the server will not take (413) is said once and not sent again on later polls', async () => {
  const dropped = [];
  const t = makeSync({ onDropped: (st) => dropped.push(st) });
  t.sync.poll();
  await settle();
  t.fetch.gets()[0].answer(200, {});
  await settle();
  assert.ok(t.fetch.puts()[0].body.seed, 'the seed goes');
  t.fetch.puts()[0].answer(413, { error: 'big' });
  await settle();
  for (let k = 1; k <= 2; k++) {
    t.sync.poll();
    await settle();
    t.fetch.gets()[k].answer(200, {});
    await settle();
  }
  assert.equal(t.fetch.puts().length, 1, 'no seed again');
  assert.deepEqual(dropped, [413], 'said once');
});
