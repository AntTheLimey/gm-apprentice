'use strict';
// The Blades scoundrel sheet's live client (#1064 Task 8), its parts that touch no page: the effects the crew and the
// scoundrel's own abilities have on the sheet (plan call 4: Mastery, the crew's stress and trauma upgrades, Mule,
// Survivor, Vigorous, each also through Veteran), drawn by the render module; the blob the PC store keeps (the live
// part of the sheet, never its view); anything read back from storage or the server made safe to draw; and the
// crew watch, which reads the crew record every 20 s while the page is visible (the server's, or this browser's copy
// with no backend) and never writes it.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const S = require('../js/fitd-sheet.js');
const L = require('../js/fitd-live.js');
const { blades } = require('../lib/templates/fitd/data');

const B = blades();
const clone = (o) => JSON.parse(JSON.stringify(o));
const tick = () => new Promise((r) => setTimeout(r, 0));
const settle = async () => { for (let i = 0; i < 6; i++) await tick(); };

// A scoundrel's state as the build reads one from a note (parse.js blankModel), for a playbook.
function model(playbook, over = {}) {
  const dots = {};
  for (const acts of Object.values(B.common.actions)) for (const a of acts) dots[a.toLowerCase()] = 0;
  return {
    playbook, alias: '', look: '', heritage: null, heritageDetail: '', background: null, backgroundDetail: '',
    vice: null, viceDetail: '', stress: 0, trauma: [], harm: { 3: [''], 2: ['', ''], 1: ['', ''] }, healing: 0,
    armor: { armor: false, heavy: false, special: false }, abilities: {}, veteran: [], friends: {}, dots,
    xp: { playbook: 0, insight: 0, prowess: 0, resolve: 0 }, coin: 0, stash: 0, projects: [], notes: '', ...over,
  };
}
const state = (playbook, over) => S.pcState(model(playbook, over));
const crew = (type, st) => ({ key: 'crew:t:c', note: 'h', type, name: 'The Crew', state: { mastery: 0, upgrades: {}, ...st } });

test('crew effects: none without a crew; Mastery full opens the fourth dot; a full stress or trauma upgrade adds a box', () => {
  const s = state('cutter');
  assert.deepEqual(S.effectsFor(B, s, null, 'X'), { mastery: false, stressMax: 9, traumaMax: 4, name: 'X', loads: null, healingFilled: 0 });
  assert.equal(S.effectsFor(B, s, crew('shadows', { mastery: 3 })).mastery, false);
  assert.equal(S.effectsFor(B, s, crew('shadows', { mastery: 4 })).mastery, true);
  // Shadows' Steady (3 boxes, +1 stress box): only when every box is filled
  assert.equal(S.effectsFor(B, s, crew('shadows', { upgrades: { Steady: 2 } })).stressMax, 9);
  assert.equal(S.effectsFor(B, s, crew('shadows', { upgrades: { Steady: 3 } })).stressMax, 10);
  // Assassins' Hardened: +1 trauma box
  assert.equal(S.effectsFor(B, s, crew('assassins', { upgrades: { Hardened: 3 } })).traumaMax, 5);
  // an upgrade of that name on a crew type whose data gives it no effect does nothing
  assert.equal(S.effectsFor(B, s, crew('assassins', { upgrades: { Steady: 3 } })).stressMax, 9);
  // a crew type the data has not got: no effects
  assert.equal(S.effectsFor(B, s, crew('nope', { mastery: 4 })).mastery, false);
});

test('ability effects: Mule, Survivor and Vigorous, owned or taken through Veteran', () => {
  const mule = S.effectsFor(B, state('cutter', { abilities: { Mule: 1 } }), null);
  assert.deepEqual(mule.loads, { light: 5, normal: 7, heavy: 8 });
  const vetMule = S.effectsFor(B, state('lurk', { abilities: { Veteran: 1 }, veteran: [{ from: 'cutter', name: 'Mule' }] }), null);
  assert.deepEqual(vetMule.loads, { light: 5, normal: 7, heavy: 8 });
  // a pick past the filled Veteran circles counts for nothing
  assert.equal(S.effectsFor(B, state('lurk', { abilities: { Veteran: 0 }, veteran: [{ from: 'cutter', name: 'Mule' }] }), null).loads, null);
  assert.equal(S.effectsFor(B, state('hound', { abilities: { Survivor: 1 } }), null).stressMax, 10);
  assert.equal(S.effectsFor(B, state('whisper', { abilities: { Veteran: 1 }, veteran: [{ from: 'hound', name: 'Survivor' }] }), crew('shadows', { upgrades: { Steady: 3 } })).stressMax, 11);
  assert.equal(S.effectsFor(B, state('cutter', { abilities: { Vigorous: 1 } }), null).healingFilled, 1);
  assert.equal(S.effectsFor(B, state('whisper', { abilities: { Veteran: 2 }, veteran: [null, { from: 'cutter', name: 'Vigorous' }] }), null).healingFilled, 1);
  // an ability not taken has no effect
  assert.equal(S.effectsFor(B, state('cutter', { abilities: { Mule: 0 } }), null).loads, null);
});

test('the sheet draws Mule\'s loads 5/7/8 and counts against them; encumbered past the heavy load', () => {
  const s = state('cutter', { abilities: { Mule: 1 } });
  let E = S.effectsFor(B, s, null);
  let html = S.renderPc(s, B, { effects: E });
  for (const t of ['>5 light<', '>7 normal<', '>8 heavy<']) assert.ok(html.includes(t), t);
  s.load = 'normal';
  s.used = { 'st:a-blade-or-two': 1 };
  html = S.renderPc(s, B, { effects: E });
  assert.ok(html.includes('data-act="tab" data-v="gear">1/7</button>'));
  // 7 load on a Mule is not encumbered (it would be past 6 without Mule)
  s.load = 'heavy';
  for (const k of ['st:a-blade-or-two', 'st:throwing-knives', 'st:a-pistol', 'st:a-2nd-pistol', 'st:a-large-weapon', 'st:burglary-gear']) s.used[k] = 1;
  const used = Number(S.renderPc(s, B, { effects: E }).match(/data-v="gear">(\d+)\/8</)[1]);
  assert.ok(used > 6 && used <= 8, `used ${used}`);
  assert.ok(!S.renderPc(s, B, { effects: E }).includes('encumbered'));
  E = S.effectsFor(B, state('cutter'), null);
  assert.ok(S.renderPc(s, B, { effects: E }).includes('encumbered'), 'without Mule the same load is encumbered');
});

test('Vigorous: one healing segment filled for good, the clock full at three more', () => {
  const s = state('cutter', { abilities: { Vigorous: 1 } });
  const E = S.effectsFor(B, s, null);
  let html = S.renderPc(s, B, { effects: E });
  const segs = html.match(/<path class="seg[^"]*" data-k="healing"[^>]*>/g);
  assert.equal(segs.length, 4);
  assert.match(segs[0], /class="seg on fixed"/);
  assert.match(segs[0], /aria-disabled="true"/);
  assert.doesNotMatch(segs[1], /seg on|aria-disabled/);
  assert.ok(html.includes('Healing 1/4'));
  assert.ok(!html.includes('Healing clock full'));
  s.healing = 3;
  html = S.renderPc(s, B, { effects: E });
  assert.ok(html.includes('Healing 4/4'));
  assert.ok(html.includes('Healing clock full'));
  // without Vigorous three ticks are not full
  assert.ok(!S.renderPc(s, B, { effects: S.effectsFor(B, state('cutter'), null) }).includes('Healing clock full'));
});

test('every text box has a length limit', () => {
  const html = S.renderPc(state('cutter'), B, {});
  const boxes = html.match(/<(textarea|input)\b[^>]*>/g);
  assert.equal(boxes.length, 11); // alias, look, three details, five harm cells, notes
  for (const b of boxes) assert.match(b, /maxlength="\d+"/, b);
  assert.match(html, /data-f="notes" maxlength="20000"/);
});

test('the blob the store keeps: the live part, tonight\'s load and items, v:1; never the view', () => {
  const s = state('leech', { alias: 'Nix', stress: 3 });
  Object.assign(s, { load: 'normal', used: { 'pb:x': 1 }, bandolier: [1, 2], alch: ['Fire Oil'], tab: 'gear', adv: 'playbook',
    traumaOpen: true, vetOpen: 0, vetSrc: 'cutter', newHarm: true, view: 'sheet' });
  const blob = L.blobOf(s);
  assert.equal(blob.v, 1);
  assert.equal(blob.alias, 'Nix');
  assert.equal(blob.stress, 3);
  assert.deepEqual(blob.bandolier, [1, 2]);
  assert.deepEqual(blob.alch, ['Fire Oil']);
  assert.equal(blob.load, 'normal');
  for (const k of ['tab', 'adv', 'traumaOpen', 'vetOpen', 'vetSrc', 'newHarm', 'view', 'playbook']) assert.ok(!(k in blob), k);
  // the blob is a copy
  blob.used.x = 1;
  assert.ok(!('x' in s.used));
});

test('a blob from storage or the server is made safe: numbers in range, words from their lists, text bounded', () => {
  const bad = {
    v: 1, alias: 'x'.repeat(5000), look: 7, notes: 'n'.repeat(30000), heritage: 'Mars', background: 'Military', vice: '<b>',
    stress: 99, trauma: ['Cold', 'Cold', 'Bogus', 3], harm: { 3: ['<img src=x onerror=alert(1)>'], 2: ['a', 'b', 'c'], 1: 'no' },
    healing: -2, armor: { armor: 'yes', heavy: true }, abilities: { Mule: 9, Nope: 1, __proto__: { x: 1 } },
    veteran: [{ from: 'lurk', name: 'Ambush' }, { from: 'mars', name: 'X' }, 'junk', null, { from: 'lurk', name: 'A' }],
    friends: { Sawtooth: 'friend', Chael: 'enemy' }, dots: { hunt: 7, study: 'x', bogus: 2 }, xp: { playbook: 12, insight: -1 },
    coin: 5, stash: 41, load: 'huge', used: { 'pb:a': 9, 'st:b': 'x', other: 1 }, bandolier: [5, -1, 2], alch: ['Fire Oil', 'Pie'],
    projects: [{ kind: 'project', id: 'p', label: 'L', size: 8, filled: 11 }, { text: 'kept' }, 'junk', { kind: 'project', id: 'q', label: 'Q', size: 99, filled: 1 }],
  };
  const c = L.cleanBlob(bad, B, 'cutter');
  assert.equal(c.alias.length, S.TEXT_MAX.alias);
  assert.equal(c.look, '');
  assert.equal(c.notes.length, 20000);
  assert.equal(c.heritage, null);
  assert.equal(c.background, 'Military');
  assert.equal(c.vice, null);
  assert.equal(c.stress, 12);
  assert.deepEqual(c.trauma, ['Cold']);
  assert.deepEqual(c.harm, { 3: ['<img src=x onerror=alert(1)>'], 2: ['a', 'b'], 1: ['', ''] });
  assert.equal(c.healing, 0);
  assert.deepEqual(c.armor, { armor: false, heavy: true, special: false });
  assert.deepEqual(c.abilities, { Mule: 1 });
  assert.deepEqual(c.veteran, [{ from: 'lurk', name: 'Ambush' }, null, null]);
  assert.deepEqual(c.friends, { Sawtooth: 'friend' });
  assert.equal(c.dots.hunt, 4);
  assert.equal(c.dots.study, 0);
  assert.ok(!('bogus' in c.dots));
  assert.deepEqual(c.xp, { playbook: 8, insight: 0, prowess: 0, resolve: 0 });
  assert.equal(c.coin, 4);
  assert.equal(c.stash, 40);
  assert.equal(c.load, null);
  assert.deepEqual(c.used, { 'pb:a': 3, 'st:b': 0 });
  assert.deepEqual(c.bandolier, [3, 0]);
  assert.deepEqual(c.alch, []); // a Cutter has no alchemicals
  assert.deepEqual(c.projects, [{ kind: 'project', id: 'p', label: 'L', size: 8, filled: 8 }, { text: 'kept' }, { kind: 'project', id: 'q', label: 'Q', size: 12, filled: 1 }]);
  assert.equal(Object.getPrototypeOf(c.abilities), Object.prototype);
  // only the fields the blob has: a partial blob cleans to a partial state
  assert.deepEqual(L.cleanBlob({ stress: 2 }, B, 'cutter'), { stress: 2 });
  assert.deepEqual(L.cleanBlob(null, B, 'cutter'), {});
  assert.deepEqual(L.cleanBlob({ alch: ['Fire Oil', 'Pie'] }, B, 'leech'), { alch: ['Fire Oil'] });
});

test('the sheet\'s state: the note\'s, with the blob laid over it; the playbook always the note\'s', () => {
  const m = model('cutter', { alias: 'Hob', stress: 2, coin: 1 });
  const s = L.stateFrom(m, { stress: 5, playbook: 'leech', load: 'light' }, B);
  assert.equal(s.playbook, 'cutter');
  assert.equal(s.alias, 'Hob');
  assert.equal(s.stress, 5);
  assert.equal(s.load, 'light');
  assert.deepEqual(s.bandolier, [0, 0]);
  assert.equal(s.view, 'sheet');
  assert.equal(L.stateFrom(m, null, B).stress, 2);
});

// A project added to the note (by a change request) after the player's sheet was saved: the saved blob holds the whole
// project list as it was, so the note's new one is added (by id); a project the blob has keeps its saved progress.
test('a project the note gained since the sheet was saved shows, beside the saved ones with their progress', () => {
  const lantern = { kind: 'project', id: 'lantern', label: 'Fix the lantern', size: 8, filled: 0 };
  const boat = { kind: 'project', id: 'boat', label: 'Buy a boat', size: 6, filled: 0 };
  const m = model('cutter', { projects: [lantern, boat] });
  const s = L.stateFrom(m, { projects: [{ ...lantern, filled: 3 }] }, B);
  assert.deepEqual(s.projects.map((p) => [p.id, p.filled]), [['lantern', 3], ['boat', 0]]);
  // the party board reads the same way (js/fitd-party.js calls stateFrom)
  assert.deepEqual(L.stateFrom(m, { projects: [] }, B).projects.map((p) => p.id), ['lantern', 'boat']);
});

// A fetch double: every call waits until the test answers it with { status, body }.
function fakeFetch() {
  const calls = [];
  function f(url, opts = {}) {
    let answer;
    const p = new Promise((r) => { answer = r; });
    const call = { url, method: opts.method || 'GET' };
    call.answer = (status, body) => answer({ status, ok: status >= 200 && status < 300, json: () => Promise.resolve(body) });
    calls.push(call);
    return p;
  }
  f.calls = calls;
  return f;
}
function memStorage(init = {}) {
  const m = new Map(Object.entries(init));
  return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k), m };
}
function fakeDoc(visible = true) {
  const handlers = [];
  return { visibilityState: visible ? 'visible' : 'hidden', addEventListener: (t, h) => { if (t === 'visibilitychange') handlers.push(h); }, fire() { handlers.forEach((h) => h()); } };
}
function timers() {
  const t = { list: [], si: (f, ms) => { t.list.push({ f, ms }); return t.list.length; }, ci: (id) => { t.list[id - 1] = null; } };
  t.fire = () => t.list.filter(Boolean).forEach((x) => x.f());
  return t;
}

test('crew watch, live: GET /api/crew every 20 s while visible; the record\'s mastery and upgrades; the seed when there is none or it is stale', async () => {
  const fetch = fakeFetch(), doc = fakeDoc(), t = timers(), seen = [];
  const c = crew('shadows', { mastery: 1 });
  const w = L.createCrewWatch({ fetch, crew: c, live: true, doc, setInterval: t.si, clearInterval: t.ci, onCrew: (st) => seen.push(st) });
  w.start();
  await settle();
  assert.equal(fetch.calls.length, 1);
  assert.equal(fetch.calls[0].url, '/api/crew?key=crew%3At%3Ac&note=h');
  assert.equal(fetch.calls[0].method, 'GET');
  assert.equal(t.list[0].ms, L.POLL_MS);
  assert.equal(L.POLL_MS, 20000);
  fetch.calls[0].answer(200, { state: { mastery: 4, upgrades: { Steady: 3, x: 'q' }, heat: 5, notes: 'secret' }, stamps: {}, stale: false });
  await settle();
  assert.deepEqual(seen.at(-1), { mastery: 4, upgrades: { Steady: 3, x: 0 } });
  // stale: the GM edited the crew note; the record waits for the crew sheet to reseed, the page uses the note's
  t.fire(); await settle();
  fetch.calls[1].answer(200, { state: { mastery: 4, upgrades: {} }, stamps: {}, stale: true });
  await settle();
  assert.deepEqual(seen.at(-1), { mastery: 1, upgrades: {} });
  // no record yet
  t.fire(); await settle();
  fetch.calls[2].answer(200, {});
  await settle();
  assert.equal(seen.length, 2, 'nothing new: no call');
  // never a write
  assert.ok(fetch.calls.every((q) => q.method === 'GET'));
  // hidden: the timer stops; back: one poll at once
  doc.visibilityState = 'hidden'; doc.fire();
  assert.ok(t.list.every((x) => x === null));
  doc.visibilityState = 'visible'; doc.fire(); await settle();
  assert.equal(fetch.calls.length, 4);
});

test('crew watch, no backend: this browser\'s copy of the crew sheet, while its note is the build\'s; no request', async () => {
  const fetch = fakeFetch(), doc = fakeDoc(), t = timers(), seen = [];
  const storage = memStorage({ 'fitd-crew:crew:t:c': JSON.stringify({ note: 'h', state: { mastery: 4, upgrades: { Steady: 3 } } }) });
  const w = L.createCrewWatch({ fetch, crew: crew('shadows'), live: false, storage, doc, setInterval: t.si, clearInterval: t.ci, onCrew: (st) => seen.push(st) });
  w.start();
  await settle();
  assert.deepEqual(seen.at(-1), { mastery: 4, upgrades: { Steady: 3 } });
  // the GM edited the note: the browser's copy is from before it
  storage.setItem('fitd-crew:crew:t:c', JSON.stringify({ note: 'old', state: { mastery: 4, upgrades: {} } }));
  t.fire(); await settle();
  assert.deepEqual(seen.at(-1), { mastery: 0, upgrades: {} });
  assert.equal(fetch.calls.length, 0);
});

test('crew watch: a PC with no crew reads nothing', async () => {
  const fetch = fakeFetch(), t = timers(), seen = [];
  const w = L.createCrewWatch({ fetch, crew: null, live: true, doc: fakeDoc(), setInterval: t.si, clearInterval: t.ci, onCrew: (st) => seen.push(st) });
  w.start();
  await settle();
  assert.equal(fetch.calls.length, 0);
  assert.equal(t.list.length, 0);
});

test('a one-segment clock is a whole circle, so its fill shows', () => {
  const d = S.clock(1, 1, 'proj-0').match(/ d="([^"]+)"/)[1];
  assert.equal(d, 'M50.00 4.00 A46 46 0 1 1 50.00 96.00 A46 46 0 1 1 50.00 4.00 Z');
  assert.match(S.clock(4, 1, 'proj-0'), / d="M50 50 L50.00 4.00 A46 46 0 0 1 96.00 50.00 Z"/, 'other sizes keep their wedges');
  assert.match(S.clock(1, 0, 'proj-0'), /class="seg"/);
  assert.match(S.clock(1, 1, 'proj-0'), /class="seg on"/);
});

// A project the player starts on the sheet: its id is made as the note's rows make theirs, it is new until the note
// has it, and a blob's `added` mark survives cleaning.
test('a started project gets the note\'s kind of id, a book size, and stays new until the note has it', () => {
  const lantern = { kind: 'project', id: 'get-map', label: 'Get map', size: 8, filled: 0 };
  const p = L.newProject([lantern], '  Get   map ', 5);
  assert.deepEqual(p, { kind: 'project', id: 'get-map-2', label: 'Get map', size: 8, filled: 0, added: true });
  assert.equal(L.newProject([], '   '), null);
  assert.equal(L.newProject([], 'Boat', 12).size, 12);
  const m = model('cutter', { projects: [lantern] });
  const kept = L.stateFrom(m, { projects: [lantern, p] }, B);
  assert.equal(kept.projects[1].added, true);
  const written = L.stateFrom(model('cutter', { projects: [lantern, { ...p, added: undefined }] }), { projects: [lantern, { ...p, filled: 2 }] }, B);
  assert.equal(written.projects[1].added, undefined);
  assert.equal(written.projects[1].filled, 2);
});
