const { test, before } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { parseNote } = require('../lib/frontmatter');
const { extractSections } = require('../lib/processor');
const { parseCrew } = require('../lib/templates/fitd/crew-parse');
const { crewSeed, seedHash } = require('../lib/templates/fitd/crew');

let fn, core;
before(async () => {
  fn = await import('../templates-scaffold/functions/api/crew.js');
  core = await import('../templates-scaffold/functions/api/crew-core.mjs');
});

function fakeKV() {
  const store = new Map();
  const puts = [];
  return {
    store, puts,
    async get(k) { return store.has(k) ? store.get(k) : null; },
    async put(k, v, o) { puts.push({ k, o }); store.set(k, v); },
    async delete(k) { store.delete(k); },
    async list() { throw new Error('kv.list() must never be called'); },
  };
}
const KEY = 'crew:c1:silk-lanterns';
const withCode = (kv) => { kv.store.set('config:code', 'ABC123'); return kv; };
const put = (kv, body) => fn.onRequestPut({
  request: new Request('https://s.pages.dev/api/crew', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }),
  env: { INBOX: kv },
});
const get = (kv, key, note) => fn.onRequestGet({
  request: new Request(`https://s.pages.dev/api/crew?key=${encodeURIComponent(key)}${note ? `&note=${note}` : ''}`),
  env: { INBOX: kv },
});
const send = (kv, extra) => put(kv, { key: KEY, code: 'abc123', ...extra });

const FILE = path.join(__dirname, 'fixtures/fitd-vault/Characters/Crew/The Silk Lanterns.md');
const fixtureSeed = () => {
  const n = parseNote(fs.readFileSync(FILE, 'utf8').replace(/\r\n/g, '\n'));
  return crewSeed(parseCrew(n.data, extractSections(n.content), 'The Silk Lanterns'));
};

test('isValidCrewKey: prefix, three parts, campaign id, length cap', () => {
  assert.equal(core.isValidCrewKey('crew:c:slug'), true);
  assert.equal(core.isValidCrewKey('loadout:c:p:d'), false);
  assert.equal(core.isValidCrewKey('crew:c'), false);
  assert.equal(core.isValidCrewKey('crew::slug'), false);
  assert.equal(core.isValidCrewKey('crew:c:a:b'), false);
  assert.equal(core.isValidCrewKey('crew:c:' + 'x'.repeat(200)), false);
  assert.equal(core.isValidCrewKey(5), false);
});

test('the fixture crew seed round-trips through seed PUT and GET deep-equal', async () => {
  const kv = withCode(fakeKV());
  const seed = fixtureSeed();
  const res = await send(kv, { seed, note: seedHash(seed) });
  assert.equal(res.status, 200);
  assert.deepStrictEqual((await res.json()).state, seed);
  const got = await (await get(kv, KEY, seedHash(seed))).json();
  assert.deepStrictEqual(got.state, seed);
  assert.equal(got.stale, false);
  assert.deepStrictEqual(core.toState(core.seedRecord(seed, 5, 'h')), seed);
  assert.deepStrictEqual(JSON.parse(kv.store.get(KEY)).knownHashes, [seedHash(seed)]);
  assert.ok(kv.puts.every((p) => p.o && p.o.expirationTtl === core.TTL || p.k === 'config:code'));
});

test('a seed with every shape of value round-trips (veteran, features, sparse cohorts)', () => {
  const seed = {
    tier: 2, hold: 'weak', rep: 0, heat: 0, wanted: 0, coin: 0, xp: 0, mastery: 0, reputation: '', lair: '', hunting: '',
    huntingDetail: '', deity: '', notes: '', abilities: { A: 1 }, upgrades: {}, lairUp: {}, training: {}, quality: {}, claims: {}, contacts: {},
    cohorts: [null, { name: 'X' }, null, { name: 'Y' }], veteran: [null, { from: 'a', name: 'b' }],
    factions: [{ id: 'z', faction: 'Z', status: 1 }, { id: 'a', faction: 'A', status: 0 }], features: ['Zed', 'Alpha'],
  };
  assert.deepStrictEqual(core.toState(core.seedRecord(seed, 1, 'h')), seed);
});

test('two phones patching different fields both survive', () => {
  let r = core.seedRecord({ heat: 1, coin: 1 }, 1, 'h');
  r = core.applyPatch(r, { heat: 2 }, 10);
  r = core.applyPatch(r, { coin: 5 }, 11);
  const s = core.toState(r);
  assert.equal(s.heat, 2);
  assert.equal(s.coin, 5);
});

test('the later arrival wins per field', () => {
  let r = core.seedRecord({ heat: 1 }, 1, 'h');
  r = core.applyPatch(r, { heat: 2 }, 10);
  r = core.applyPatch(r, { heat: 3 }, 11);
  assert.equal(core.toState(r).heat, 3);
  assert.equal(r.fields.heat.t, 11);
});

test('two upgrades ticked on two phones both survive (map keys)', () => {
  let r = core.seedRecord({ upgrades: {} }, 1, 'h');
  r = core.applyPatch(r, { upgrades: { Alpha: 1 } }, 10);
  r = core.applyPatch(r, { upgrades: { Beta: 2 } }, 10);
  assert.deepStrictEqual(core.toState(r).upgrades, { Alpha: 1, Beta: 2 });
});

test('null deletes a map key or list item and a later add revives it', () => {
  let r = core.seedRecord({ claims: { '1-3': true }, cohorts: [{ name: 'M' }], features: ['F'], factions: [{ id: 'f', faction: 'F', status: 1 }] }, 1, 'h');
  r = core.applyPatch(r, { claims: { '1-3': null }, cohorts: { 0: null }, features: { F: null }, factions: { f: null } }, 10);
  let s = core.toState(r);
  assert.deepStrictEqual(s.claims, {});
  assert.deepStrictEqual(s.cohorts, [null, null, null, null]);
  assert.deepStrictEqual(s.features, []);
  assert.deepStrictEqual(s.factions, []);
  r = core.applyPatch(r, { claims: { '1-3': true }, cohorts: { 2: { name: 'N' } }, features: { F: true }, factions: { f: { faction: 'F', status: 2 } } }, 11);
  s = core.toState(r);
  assert.deepStrictEqual(s.claims, { '1-3': true });
  assert.equal(s.cohorts[2].name, 'N');
  assert.deepStrictEqual(s.features, ['F']);
  assert.deepStrictEqual(s.factions, [{ id: 'f', faction: 'F', status: 2 }]);
});

test('applyPatch does not change the record it is given', () => {
  const r = core.seedRecord({ heat: 1 }, 1, 'h');
  const before = JSON.stringify(r);
  core.applyPatch(r, { heat: 9 }, 2);
  assert.equal(JSON.stringify(r), before);
});

test('PATCH over HTTP is stamped by the server and merges', async () => {
  const kv = withCode(fakeKV());
  await send(kv, { seed: { heat: 1, upgrades: {} }, note: 'h1' });
  await send(kv, { patch: { upgrades: { A: 1 } } });
  const res = await send(kv, { patch: { upgrades: { B: 1 }, heat: 4 } });
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.ok, true);
  assert.deepStrictEqual(body.state.upgrades, { A: 1, B: 1 });
  assert.equal(body.state.heat, 4);
  const rec = JSON.parse(kv.store.get(KEY));
  assert.equal(typeof rec.fields.heat.t, 'number');
});

test('a whole-sheet PUT is refused: both patch and seed, or neither, is 400', async () => {
  const kv = withCode(fakeKV());
  assert.equal((await send(kv, { patch: {}, seed: {}, note: 'h' })).status, 400);
  assert.equal((await send(kv, {})).status, 400);
  assert.equal((await send(kv, { state: { heat: 9 } })).status, 400);
  assert.equal((await send(kv, { seed: { heat: 1 } })).status, 400); // no note
  assert.equal(kv.store.has(KEY), false);
});

test('a bad or missing code is 403 and nothing is written', async () => {
  const kv = withCode(fakeKV());
  assert.equal((await put(kv, { key: KEY, code: 'WRONG', seed: { heat: 1 }, note: 'h' })).status, 403);
  assert.equal((await put(kv, { key: KEY, seed: { heat: 1 }, note: 'h' })).status, 403);
  const closed = fakeKV(); // no session code set
  assert.equal((await send(closed, { seed: { heat: 1 }, note: 'h' })).status, 403);
  assert.equal(kv.store.has(KEY), false);
  assert.equal(closed.store.size, 0);
});

test('a bad key is 400 for GET and PUT', async () => {
  const kv = withCode(fakeKV());
  assert.equal((await get(kv, 'loadout:c:p:d')).status, 400);
  assert.equal((await put(kv, { key: 'req:x', code: 'abc123', patch: {} })).status, 400);
});

test('a patch to an unseeded crew is refused', async () => {
  const kv = withCode(fakeKV());
  assert.equal((await send(kv, { patch: { heat: 1 } })).status, 409);
  assert.equal(kv.store.has(KEY), false);
});

test('GET of nothing is {}', async () => {
  const kv = withCode(fakeKV());
  assert.deepStrictEqual(await (await get(kv, KEY, 'h')).json(), {});
});

test('a hand edit (new hash) reseeds; the old page then is not stale-new', async () => {
  const kv = withCode(fakeKV());
  await send(kv, { seed: { heat: 1 }, note: 'h1' });
  await send(kv, { patch: { heat: 3 } });
  assert.equal((await (await get(kv, KEY, 'h2')).json()).stale, true);
  const res = await send(kv, { seed: { heat: 0, coin: 7 }, note: 'h2' });
  assert.equal(res.status, 200);
  const state = (await res.json()).state;
  assert.equal(state.heat, 0);
  assert.equal(state.coin, 7);
  assert.deepStrictEqual(JSON.parse(kv.store.get(KEY)).knownHashes, ['h1', 'h2']);
  assert.equal((await (await get(kv, KEY, 'h2')).json()).stale, false);
});

test('a stale page (old, known hash) never reseeds', async () => {
  const kv = withCode(fakeKV());
  await send(kv, { seed: { heat: 1 }, note: 'h1' });
  await send(kv, { seed: { heat: 0 }, note: 'h2' });
  await send(kv, { patch: { heat: 5 } });
  const res = await send(kv, { seed: { heat: 1 }, note: 'h1' });
  assert.equal(res.status, 409);
  assert.equal((await res.json()).state.heat, 5);
  assert.equal(core.toState(JSON.parse(kv.store.get(KEY))).heat, 5);
});

test('knownHashes keeps at most 4, newest last, no repeats', () => {
  let r = core.seedRecord({}, 1, 'a');
  for (const h of ['b', 'c', 'd', 'e', 'c']) r = core.addKnownHash(r, h);
  assert.deepStrictEqual(r.knownHashes, ['b', 'd', 'e', 'c']);
});

test('writes never call kv.list() (the fake throws on it)', async () => {
  const kv = withCode(fakeKV());
  await send(kv, { seed: { heat: 1 }, note: 'h' });
  await send(kv, { patch: { heat: 2 } });
  await get(kv, KEY, 'h');
});

test('sync-functions: crew.js and crew-core.mjs (with the cores they import) follow live stats', () => {
  const map = require('../lib/sync-functions').featuresByFile();
  for (const f of ['api/crew.js', 'api/crew-core.mjs', 'api/loadout-core.mjs', 'api/inbox-core.mjs']) {
    assert.ok(map.get(f) && map.get(f).has('liveStats'), `${f} follows liveStats`);
  }
});

test('GET and every PUT response carry stamps: path -> t for every entry, deletions included', async () => {
  const kv = withCode(fakeKV());
  const seeded = await (await send(kv, { seed: { heat: 1, upgrades: { Steady: 1 }, claims: { '1-3': true }, cohorts: [{ name: 'M' }], factions: [{ id: 'the-red-sashes', faction: 'R', status: 1 }], veteran: [null, { from: 'a', name: 'b' }], features: ['Tough'] }, note: 'h1' })).json();
  const paths = ['heat', 'upgrades.Steady', 'claims.1-3', 'cohorts.0', 'factions.the-red-sashes', 'veteran.1', 'features.Tough'];
  for (const p of paths) assert.equal(typeof seeded.stamps[p], 'number', p);
  const res = await (await send(kv, { patch: { upgrades: { Steady: null }, features: { Tough: null } } })).json();
  assert.ok(res.stamps['upgrades.Steady'] >= seeded.stamps['upgrades.Steady']);
  assert.equal(typeof res.stamps['features.Tough'], 'number', 'a deleted entry keeps its stamp');
  const got = await (await get(kv, KEY, 'h1')).json();
  assert.deepStrictEqual(got.stamps, res.stamps);
  assert.equal(core.stamps(JSON.parse(kv.store.get(KEY)))['upgrades.Steady'], res.stamps['upgrades.Steady']);
});

test('a lost write shows in GET: the field is back at its old value with a stamp older than the PUT reported', async () => {
  const kv = withCode(fakeKV());
  await send(kv, { seed: { heat: 1, coin: 1 }, note: 'h1' });
  const stale = JSON.parse(kv.store.get(KEY));
  const a = core.applyPatch(stale, { heat: 4 }, stale.fields.heat.t + 100); // phone A's PUT, computed from the stale record
  const b = core.applyPatch(stale, { coin: 9 }, stale.fields.heat.t + 101); // phone B's PUT, same stale record, written last
  kv.store.set(KEY, JSON.stringify(a));
  const reportedByA = core.stamps(a).heat;
  kv.store.set(KEY, JSON.stringify(b));
  const got = await (await get(kv, KEY, 'h1')).json();
  assert.equal(got.state.heat, 1);
  assert.equal(got.state.coin, 9);
  assert.ok(got.stamps.heat < reportedByA, 'the client sees heat older than the stamp it was told: resend');
});

test('list slot ids out of range are ignored: cohorts 0-3, veteran 0-2, nothing written, GET still works', async () => {
  const kv = withCode(fakeKV());
  await send(kv, { seed: { heat: 1 }, note: 'h1' });
  const before = kv.store.get(KEY);
  for (const patch of [{ cohorts: { 999999999: { name: 'X' }, 4: { name: 'Y' }, '-1': { name: 'Z' }, '01': { name: 'W' } } }, { veteran: { 3: { from: 'a', name: 'b' }, 999999999: { from: 'a', name: 'b' } } }]) {
    const r = core.applyPatch(JSON.parse(before), patch, 5);
    assert.deepStrictEqual(r, JSON.parse(before));
  }
  await send(kv, { patch: { cohorts: { 999999999: { name: 'X' } }, veteran: { 3: {} } } });
  assert.equal(kv.store.get(KEY), before);
  const got = await (await get(kv, KEY, 'h1')).json();
  assert.equal(got.state.cohorts.length, 4);
  assert.equal(got.state.veteran.length, 0);
  const ok = core.applyPatch(JSON.parse(before), { cohorts: { 3: { name: 'D' } }, veteran: { 2: { from: 'a', name: 'b' } } }, 5);
  assert.equal(core.toState(ok).cohorts[3].name, 'D');
  assert.equal(core.toState(ok).veteran.length, 3);
});

test('__proto__, constructor and prototype are ignored as map keys and list ids', () => {
  const r0 = core.seedRecord({ heat: 1 }, 1, 'h');
  const json = '{"upgrades":{"__proto__":1,"constructor":1,"prototype":1,"Ok":1},"features":{"__proto__":true},"factions":{"__proto__":{"faction":"X"},"constructor":null,"fine":{"faction":"F","status":0}}}';
  const r = core.applyPatch(r0, JSON.parse(json), 5);
  const s = core.toState(r);
  assert.deepStrictEqual(s.upgrades, { Ok: 1 });
  assert.deepStrictEqual(s.features, []);
  assert.deepStrictEqual(s.factions.map((f) => f.id), ['fine']);
  assert.deepStrictEqual(Object.keys(core.stamps(r)).filter((k) => /__proto__|constructor|prototype/.test(k)), []);
  assert.equal({}.polluted, undefined);
});

// ------------------------------------------------------------------ round 1 (#1064 Task 7 review)
const BAD = '<img src=x onerror=alert(1)>';

test('a patch value that is not the field\'s kind is ignored; a string with markup is kept as text for the page to escape', async () => {
  const kv = withCode(fakeKV());
  const seed = fixtureSeed();
  await send(kv, { seed, note: seedHash(seed), gen: 1 });
  const res = await send(kv, { patch: {
    hold: BAD, heat: 99, coin: '3', tier: 1.5, rep: -1, notes: 7, hunting: { x: 1 }, lair: 'x'.repeat(core.MAX_TEXT + 1),
    upgrades: { Steady: 'a', Ironhook: 9 }, claims: { '0-1': 'yes' }, contacts: { Rolan: 1 },
    cohorts: { 0: { name: BAD, type: 'Thugs', kind: 'gang', weak: false, impaired: false, broken: false, armor: false }, 1: { name: 'X', kind: BAD }, 2: { name: 'Y', weak: 'yes' } },
    factions: { 'the-red-sashes': { id: 'the-red-sashes', faction: 'The Red Sashes', status: 9 } },
    veteran: { 0: { from: 1, name: 'x' } },
  } });
  assert.equal(res.status, 200);
  const s = (await res.json()).state;
  for (const f of ['hold', 'heat', 'coin', 'tier', 'rep', 'notes', 'hunting', 'lair']) assert.deepStrictEqual(s[f], seed[f], f);
  assert.deepStrictEqual(s.upgrades, seed.upgrades);
  assert.deepStrictEqual(s.claims, seed.claims);
  assert.deepStrictEqual(s.contacts, seed.contacts);
  assert.equal(s.cohorts[0].name, BAD, 'a name is text: kept, and escaped where it is drawn');
  assert.deepStrictEqual(s.cohorts[1], seed.cohorts[1]);
  assert.deepStrictEqual(s.cohorts[2], seed.cohorts[2]);
  assert.deepStrictEqual(s.factions, seed.factions);
  assert.deepStrictEqual(s.veteran, seed.veteran);
  // and good values still go in
  const ok = await (await send(kv, { patch: { hold: 'weak', heat: 9, hunting: null, notes: 'n'.repeat(core.MAX_NOTES) } })).json();
  assert.equal(ok.state.hold, 'weak');
  assert.equal(ok.state.heat, 9);
  assert.equal(ok.state.hunting, null);
});

test('build generations: an older build\'s seed is refused with the current state; a newer one reseeds; the same build reseeds an unknown note', async () => {
  const kv = withCode(fakeKV());
  const seed = fixtureSeed();
  assert.equal((await send(kv, { seed, note: 'n1', gen: 200 })).status, 200);
  await send(kv, { patch: { heat: 6 } });
  const older = await send(kv, { seed: { ...seed, heat: 1 }, note: 'n0', gen: 100 });
  assert.equal(older.status, 409);
  const body = await older.json();
  assert.equal(body.error, 'older');
  assert.equal(body.state.heat, 6);
  assert.ok(body.stamps && body.stamps.heat);
  assert.equal(core.toState(JSON.parse(kv.store.get(KEY))).heat, 6, 'the record is untouched');
  // the same build, an unknown note: reseeds, as before generations
  assert.equal((await send(kv, { seed: { ...seed, heat: 2 }, note: 'n2', gen: 200 })).status, 200);
  assert.equal(core.toState(JSON.parse(kv.store.get(KEY))).heat, 2);
  // a newer build (the GM republished): reseeds
  assert.equal((await send(kv, { seed: { ...seed, heat: 4 }, note: 'n3', gen: 300 })).status, 200);
  const rec = JSON.parse(kv.store.get(KEY));
  assert.equal(core.toState(rec).heat, 4);
  assert.equal(rec.gen, 300);
  // a patch keeps the generation
  await send(kv, { patch: { heat: 5 } });
  assert.equal(JSON.parse(kv.store.get(KEY)).gen, 300);
});

// ------------------------------------------------------------------ round 2
test('a PUT that ignored a value says so: dropped lists its paths (a patch and a seed)', async () => {
  const kv = withCode(fakeKV());
  const seed = fixtureSeed();
  const long = 'n'.repeat(core.MAX_NOTES + 1);
  const seeded = await (await send(kv, { seed: { ...seed, notes: long }, note: 'n1', gen: 1 })).json();
  assert.equal(seeded.ok, true);
  assert.deepStrictEqual(seeded.dropped, ['notes']);
  const patched = await (await send(kv, { patch: { notes: long, heat: 4, upgrades: { Steady: 'x' }, cohorts: { 1: { kind: 'boss' } } } })).json();
  assert.equal(patched.ok, true);
  assert.deepStrictEqual(patched.dropped.sort(), ['cohorts.1', 'notes', 'upgrades.Steady']);
  assert.equal(patched.state.heat, 4);
  const clean = await (await send(kv, { patch: { heat: 5 } })).json();
  assert.equal(clean.dropped, undefined, 'nothing ignored: no dropped');
});

// ------------------------------------------------------------------ final review
test('a list item carrying inherited names (constructor, toString, __proto__) is not stored and is no 500', async () => {
  const kv = withCode(fakeKV());
  const seed = fixtureSeed();
  await send(kv, { seed, note: seedHash(seed), gen: 1 });
  const body = '{"key":"' + KEY + '","code":"abc123","patch":{"cohorts":{"0":{"name":"A","constructor":"x"},"1":{"name":"B","toString":"x"},"2":{"name":"C","__proto__":{"x":1}}},'
    + '"veteran":{"0":{"from":"a","name":"b","hasOwnProperty":"x"}},"factions":{"f":{"faction":"F","status":1,"valueOf":2}}}}';
  const res = await fn.onRequestPut({
    request: new Request('https://s.pages.dev/api/crew', { method: 'PUT', headers: { 'content-type': 'application/json' }, body }),
    env: { INBOX: kv },
  });
  assert.equal(res.status, 200);
  const out = await res.json();
  assert.deepStrictEqual(out.state.cohorts, seed.cohorts);
  assert.deepStrictEqual(out.state.veteran, seed.veteran);
  assert.deepStrictEqual(out.state.factions, seed.factions);
  assert.deepStrictEqual(out.dropped.sort(), ['cohorts.0', 'cohorts.1', 'cohorts.2', 'factions.f', 'veteran.0']);
});
