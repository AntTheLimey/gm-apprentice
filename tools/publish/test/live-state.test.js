const { test } = require('node:test');
const assert = require('node:assert');
const ls = require('../js/live-state.js');

function fakeStorage(init) {
  const m = Object.assign({}, init);
  return {
    getItem: (k) => (k in m ? m[k] : null),
    setItem: (k, v) => { m[k] = String(v); },
    removeItem: (k) => { delete m[k]; },
    _m: m,
  };
}

// A fetch double whose promises resolve only when the test calls .resolve().
function deferredFetch() {
  const calls = [];
  function f(url, opts) {
    let resolve;
    const p = new Promise((r) => { resolve = r; });
    calls.push({ url, opts, resolve: () => resolve({ json: () => Promise.resolve({}) }) });
    return p;
  }
  f.calls = calls;
  return f;
}
const tick = () => new Promise((r) => setTimeout(r, 0));

test('playerKey prefers the cr:code session code', () => {
  const s = fakeStorage({ 'cr:code': JSON.stringify({ code: 'ABCD' }) });
  assert.equal(ls.playerKey(s), 'ABCD');
});

test('playerKey generates and persists a device id when no code', () => {
  const s = fakeStorage({});
  const id = ls.playerKey(s);
  assert.match(id, /^d[a-z0-9]+$/);
  assert.equal(ls.playerKey(s), id); // stable across calls
});

test('kvKey has the loadout:<campaign>:<pc>:<player> shape', () => {
  assert.equal(ls.kvKey('camp', ' ada-lovelace', 'ABCD'), 'loadout:camp: ada-lovelace:ABCD');
});

test('save writes localStorage and PUTs {key,state} to /api/loadout', async () => {
  const s = fakeStorage({ 'loadout:device': 'dX' });
  const f = deferredFetch();
  const store = ls.createStore({ campaignId: 'c', pcSlug: 'p', storage: s, fetch: f });
  store.save({ hp: 3 });
  assert.deepEqual(JSON.parse(s.getItem(store.key)), { hp: 3 });
  assert.equal(f.calls.length, 1);
  assert.equal(f.calls[0].url, '/api/loadout');
  assert.equal(f.calls[0].opts.method, 'PUT');
  assert.deepEqual(JSON.parse(f.calls[0].opts.body), { key: store.key, state: { hp: 3 } });
});

test('save coalesces: two rapid saves -> one in-flight PUT, then the latest', async () => {
  const s = fakeStorage({ 'loadout:device': 'dX' });
  const f = deferredFetch();
  const store = ls.createStore({ campaignId: 'c', pcSlug: 'p', storage: s, fetch: f });
  store.save({ hp: 1 });
  store.save({ hp: 2 }); // coalesced while #1 in flight
  assert.equal(f.calls.length, 1);
  f.calls[0].resolve();
  await tick();
  assert.equal(f.calls.length, 2);
  assert.deepEqual(JSON.parse(f.calls[1].opts.body).state, { hp: 2 });
});

test('hydrate applies remote state when no local change has occurred', async () => {
  const s = fakeStorage({ 'loadout:device': 'dX' });
  const f = (url) => Promise.resolve({ json: () => Promise.resolve({ state: { hp: 7 } }) });
  const store = ls.createStore({ campaignId: 'c', pcSlug: 'p', storage: s, fetch: f });
  let got = null;
  store.hydrate((blob) => { got = blob; });
  await tick(); await tick();
  assert.deepEqual(got, { hp: 7 });
});

test('hydrate is skipped once a local save has happened', async () => {
  const s = fakeStorage({ 'loadout:device': 'dX' });
  const f = (url) => Promise.resolve({ json: () => Promise.resolve({ state: { hp: 7 } }) });
  const store2 = ls.createStore({ campaignId: 'c', pcSlug: 'p', storage: s, fetch: f });
  store2.save({ hp: 1 });             // sets locallyChanged on store2
  let got = 'untouched';
  store2.hydrate((blob) => { got = blob; });
  await tick(); await tick();
  assert.equal(got, 'untouched');
});

test('fetch: false keeps the state in this browser only: save writes localStorage, nothing is sent or read (no backend)', async () => {
  const s = fakeStorage({ 'loadout:device': 'dX' });
  const real = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = () => { calls++; return Promise.resolve({ json: () => Promise.resolve({ state: { hp: 9 } }) }); };
  try {
    const store = ls.createStore({ campaignId: 'c', pcSlug: 'p', storage: s, fetch: false });
    store.save({ hp: 3 });
    let got = null;
    store.hydrate((st) => { got = st; });
    await tick(); await tick();
    assert.deepEqual(JSON.parse(s.getItem(store.key)), { hp: 3 });
    assert.equal(calls, 0);
    assert.equal(got, null);
  } finally { globalThis.fetch = real; }
});

// A fetch double answering each GET with `state` (null: KV has none) and each PUT with {}.
function kvFetch(state) {
  const calls = [];
  function f(url, opts) {
    calls.push({ url, opts });
    const body = opts && opts.method === 'PUT' ? {} : (state ? { state } : {});
    return Promise.resolve({ json: () => Promise.resolve(body) });
  }
  f.calls = calls;
  return f;
}
const puts = (f) => f.calls.filter((c) => c.opts && c.opts.method === 'PUT').map((c) => JSON.parse(c.opts.body));

test('a code set mid-session: the same PC\'s device-key state is adopted once under the code key, sent to KV only when KV has none', async () => {
  const s = fakeStorage({
    'loadout:device': 'dX',
    'cr:code': JSON.stringify({ code: 'ABCD' }),
    'loadout:c:p:dX': JSON.stringify({ hp: 3 }),
    'loadout:c:other:dX': JSON.stringify({ hp: 9 }),
  });
  const f = kvFetch(null);
  const store = ls.createStore({ campaignId: 'c', pcSlug: 'p', storage: s, fetch: f });
  assert.equal(store.key, 'loadout:c:p:ABCD');
  assert.deepEqual(store.readCache(), { hp: 3 });
  assert.equal(s.getItem('loadout:c:p:dX'), null, 'the device copy is taken, so a later code never adopts it again');
  assert.equal(s.getItem('loadout:c:other:dX'), JSON.stringify({ hp: 9 }), 'another PC\'s copy stays');
  assert.deepEqual(puts(f), [], 'nothing is sent before KV is asked');
  let got = null;
  store.hydrate((st) => { got = st; });
  await tick(); await tick();
  assert.equal(got, null);
  assert.deepEqual(puts(f), [{ key: 'loadout:c:p:ABCD', state: { hp: 3 } }], 'KV had none: the adopted state is sent');
});

test('a code set mid-session: KV\'s state under the code wins over the adopted device copy', async () => {
  const s = fakeStorage({ 'loadout:device': 'dX', 'cr:code': JSON.stringify({ code: 'ABCD' }), 'loadout:c:p:dX': JSON.stringify({ hp: 3 }) });
  const f = kvFetch({ hp: 7 });
  const store = ls.createStore({ campaignId: 'c', pcSlug: 'p', storage: s, fetch: f });
  let got = null;
  store.hydrate((st) => { got = st; });
  await tick(); await tick();
  assert.deepEqual(got, { hp: 7 });
  assert.deepEqual(store.readCache(), { hp: 7 });
  assert.deepEqual(puts(f), [], 'the newer KV record is never overwritten');
});

test('the next session\'s code adopts nothing: the device copy went with the first code', () => {
  const s = fakeStorage({ 'loadout:device': 'dX', 'cr:code': JSON.stringify({ code: 'ABCD' }), 'loadout:c:p:dX': JSON.stringify({ hp: 3 }) });
  ls.createStore({ campaignId: 'c', pcSlug: 'p', storage: s, fetch: kvFetch(null) });
  s.setItem('cr:code', JSON.stringify({ code: 'EFGH' }));
  assert.equal(ls.createStore({ campaignId: 'c', pcSlug: 'p', storage: s, fetch: kvFetch(null) }).readCache(), null);
});

test('no adoption when the code key already has state, or the device key has none, or there is no code', () => {
  const f = deferredFetch();
  const has = fakeStorage({ 'loadout:device': 'dX', 'cr:code': JSON.stringify({ code: 'ABCD' }), 'loadout:c:p:dX': '{"hp":3}', 'loadout:c:p:ABCD': '{"hp":5}' });
  assert.deepEqual(ls.createStore({ campaignId: 'c', pcSlug: 'p', storage: has, fetch: f }).readCache(), { hp: 5 });
  const none = fakeStorage({ 'loadout:device': 'dX', 'cr:code': JSON.stringify({ code: 'ABCD' }) });
  assert.equal(ls.createStore({ campaignId: 'c', pcSlug: 'p', storage: none, fetch: f }).readCache(), null);
  const bad = fakeStorage({ 'loadout:device': 'dX', 'cr:code': JSON.stringify({ code: 'ABCD' }), 'loadout:c:p:dX': '[1]' });
  assert.equal(ls.createStore({ campaignId: 'c', pcSlug: 'p', storage: bad, fetch: f }).readCache(), null);
  const noCode = fakeStorage({ 'loadout:device': 'dX', 'loadout:c:p:dX': '{"hp":3}' });
  assert.deepEqual(ls.createStore({ campaignId: 'c', pcSlug: 'p', storage: noCode, fetch: f }).readCache(), { hp: 3 });
  assert.equal(f.calls.length, 0);
});
