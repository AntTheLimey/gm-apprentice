'use strict';
// Fix wave FV (the cold drives of the Stage with fights on three campaign copies, 2026-12-04), each case rebuilt here in
// a scratch copy of a test fixture, in a real Chrome against the real server, by real input only (helpers/cdp.js held
// clicks, typed keys), never dispatchEvent or .click(). Setup that is not the behaviour under test goes through the
// page's own dispatch.
const { describe, it, after } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createTableServer, listenLocal } = require('../lib/run-sheet/server');
const { listSessions, pickSession } = require('../lib/run-sheet/sessions');
const { browserSkip } = require('./helpers/browser');
const { withPage } = require('./helpers/cdp');
const { copyFixture, removeFixture } = require('./helpers/systems-fixture');

const PROBE = 'JSON.parse(document.body.dataset.probe || "null")';
const PLAYERS = path.join(__dirname, 'fixtures', 'run-sheet-players');
const ADA = 'Characters/PCs/Ada Moss.md';
const BEN = 'Characters/PCs/Ben Hart.md';
const q = (v) => JSON.stringify(v);

// A place no Plan touches, with a picture of its own (D2), and one that goes by an alias and an H1 but no `name` (S1)
const MILL = 'Locations/The Mill.md';
const BAR = 'Locations/Pauls_Bar.md';
function morePlaces(v) {
  fs.writeFileSync(path.join(v, MILL), '---\nname: The Mill\ntype: location\nportrait: gate-place.png\n---\n\n## Overview\n\nA mill by the frozen stream.\n');
  fs.writeFileSync(path.join(v, BAR), '---\ntype: location\naliases: [The canteen bar]\nportrait: gatehouse-room.png\n---\n\n# Paulie\'s Bar\n\nDrinks.\n');
}

const made = [];
const servers = [];
after(async () => {
  for (const t of servers) { try { await t.close(); } catch { /* closed already */ } }
  for (const d of made) { try { d(); } catch { /* gone */ } }
});

async function serve({ fixture = null, session = 'Session 02 - The Test', party = [ADA, BEN], write } = {}) {
  let vault;
  if (fixture) {
    vault = copyFixture(fixture);
    made.push(() => removeFixture(vault));
  } else {
    vault = fs.mkdtempSync(path.join(os.tmpdir(), 'rs-ffv-'));
    fs.cpSync(PLAYERS, vault, { recursive: true });
    made.push(() => fs.rmSync(vault, { recursive: true, force: true }));
  }
  if (write) write(vault);
  const picked = pickSession(listSessions(vault), session, vault);
  assert.ok(picked.session, picked.error);
  const t = createTableServer({ vaultPath: vault, session: picked.session, party, deps: { delayMs: 20, log: () => {} } });
  const port = await listenLocal(t.server, 0);
  servers.push(t);
  const base = `http://127.0.0.1:${port}`;
  const model = (await (await fetch(`${base}/api/model`)).json()).model;
  return { ...t, vault, base, model };
}

const until = (page, test, ms) => page.waitFor(`(() => { const p = ${PROBE}; return p && (${test}) && p; })()`, ms);
const settled = (page) => until(page, 'p.saved === "Saved" && p.pending === 0');
const serverState = async (run) => (await (await fetch(`${run.base}/api/state`)).json()).state;
const view = async (run) => (await (await fetch(`${run.base}/api/players/view`)).json());
async function tap(page, sel, opts) {
  // a hand waits for a box still settling to stop moving
  await page.waitFor(`(() => { const e = document.querySelector(${q(sel)}); if (!e) return false; e.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    const b = e.getBoundingClientRect(); const was = window.__tapAt; window.__tapAt = b.top + ',' + b.left;
    const y = b.top + b.height / 2; return was === window.__tapAt && y < innerHeight && y >= 0; })()`);
  const r = await page.click(sel, opts);
  assert.ok(r.inView && r.hit, `click ${sel}: ${q(r)}`);
  return r;
}
async function openStage(page, run) {
  await page.goto(`${run.base}/stage?probe=1`);
  return until(page, 'p.ready && p.saved === "Saved"');
}
async function viewUntil(run, test, what) {
  const end = Date.now() + 8000;
  let v = null;
  while (Date.now() < end) {
    v = await view(run);
    if (test(v)) return v;
    await new Promise((r) => { setTimeout(r, 60); });
  }
  assert.fail(`${what}: ${q(v)}`);
}
// + on a place, by the Scenes list's own box and button
async function sceneAt(page, run, place, label) {
  await page.choose('#sceneNew', label);
  await tap(page, '#sceneNewGo');
  await page.waitFor('!!window.StageScenes.selected() && !!document.querySelector("#detail .dhead")');
  const key = await page.evaluate('window.StageScenes.selected()');
  await settled(page);
  assert.strictEqual((await serverState(run)).scenes[key].place, place);
  return key;
}

describe('a scene made at the table finds its place\'s own picture (fix wave FV, D2/S3)', { skip: browserSkip() }, () => {
  it('the details offer it as the picture behind and "What they\'ll see" shows it, as the players then get it', async () => {
    const run = await serve({ write: morePlaces });
    assert.ok(!run.model.notes[MILL], 'the Plan does not touch the place: only placeNotes holds it');
    assert.ok(run.model.placeNotes[MILL] && run.model.placeNotes[MILL].portrait, 'it has a picture');
    await withPage({}, async (page) => {
      await openStage(page, run);
      const key = await sceneAt(page, run, MILL, 'The Mill');
      await page.waitFor(`!!document.querySelector('#dOwn [data-back=${q(MILL)}]')`);
      assert.strictEqual(await page.evaluate('!!document.querySelector("#dOwn .none")'), false, 'never "No pictures of its own"');
      await page.waitFor('!!document.querySelector("#dPrev img.pbg")');
      const pv = await page.evaluate('document.querySelector("#dPrev").dataset.pic');
      assert.strictEqual(pv, run.model.placeNotes[MILL].portrait);
      // put it up: the players get that place's picture
      await tap(page, '#dUp');
      await settled(page);
      const v = await viewUntil(run, (x) => x.panels.length === 1, 'one panel up');
      assert.ok(v.panels[0].backdrop, 'the players get the place\'s picture');
      assert.strictEqual(v.panels[0].caption, 'The Mill');
      assert.ok((await serverState(run)).panels[key].open);
      assert.deepStrictEqual((await page.evaluate(PROBE)).errors, []);
    });
  });
});
