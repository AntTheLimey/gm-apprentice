'use strict';
// Making and removing scenes (one run sheet, Task 7, spec 5.3) in a real browser against the real server, on Canticle's
// shape (run-sheet-coc). Real input only (helpers/cdp.js: held clicks, typed text, real keys), never dispatchEvent. The box
// at the foot of the Scenes list takes any typed name (a new place and its scene in one) or a vault place's name (a scene
// there); a scene made at the table is deleted from the details' ⋯ (Task 5) with two clicks, never while it is up.
const { describe, it, after } = require('node:test');
const assert = require('node:assert');
const { createTableServer, listenLocal } = require('../lib/run-sheet/server');
const { listSessions, pickSession } = require('../lib/run-sheet/sessions');
const { browserSkip } = require('./helpers/browser');
const { withPage } = require('./helpers/cdp');
const { copyFixture, removeFixture } = require('./helpers/systems-fixture');
const fs = require('node:fs');
const path = require('node:path');
const YAML = require('yaml');

const PROBE = 'JSON.parse(document.body.dataset.probe || "null")';
const S = `(${PROBE}).scenes`;
const q = (v) => JSON.stringify(v);
const PARTY = ['Characters/PCs/Iris Calder.md', 'Characters/PCs/Jonas Finch.md', 'Characters/PCs/Mabel Quill.md'];

const made = [];
const servers = [];
after(async () => {
  for (const t of servers) { try { await t.close(); } catch { /* closed already */ } }
  for (const d of made) removeFixture(d);
});

// `grace`: the vault's grace time in seconds (vault.run_sheet.counts_after_seconds): 60 so ▶ then ■ by hand is a flick,
// 0 so anything put up has been played
async function start({ grace } = {}) {
  const vault = copyFixture('run-sheet-coc');
  made.push(vault);
  if (grace !== undefined) {
    const cfgPath = path.join(vault, '_meta', 'vault-config.yaml');
    const cfg = YAML.parse(fs.readFileSync(cfgPath, 'utf8'));
    cfg.vault = { ...(cfg.vault || {}), run_sheet: { ...((cfg.vault || {}).run_sheet || {}), counts_after_seconds: grace } };
    fs.writeFileSync(cfgPath, YAML.stringify(cfg));
  }
  const picked = pickSession(listSessions(vault), 'Session 01 - Fog Bound', vault);
  assert.ok(picked.session, picked.error);
  const t = createTableServer({ vaultPath: vault, session: picked.session, party: PARTY, deps: { delayMs: 20, log: () => {} } });
  const port = await listenLocal(t.server, 0);
  servers.push(t);
  const base = `http://127.0.0.1:${port}`;
  const model = (await (await fetch(`${base}/api/model`)).json()).model;
  return { ...t, base, model };
}
const ready = (page) => page.waitFor(`(() => { const p = ${PROBE}; return p && p.ready && p.saved === "Saved" && p; })()`);
const settled = (page) => page.waitFor(`(() => { const p = ${PROBE}; return p && p.pending === 0 && p.saved === "Saved"; })()`);
const server = async (run) => (await (await fetch(`${run.base}/api/state`)).json()).state;
async function tap(page, sel) {
  const r = await page.click(sel);
  assert.ok(r.inView && r.hit, `click ${sel}: ${q(r)}`);
}
async function open(page, run) {
  await page.goto(`${run.base}/?probe=1`);
  return ready(page);
}
// the box at the foot: a held click into it, the text typed, then Enter
async function typeScene(page, text) {
  await tap(page, '#sceneNew');
  await page.type(text);
  await page.key('Enter');
}

describe('making and removing scenes (Task 7)', { skip: browserSkip() }, () => {
  it('typing a name and Enter makes and selects the scene', async () => {
    const run = await start();
    await withPage({}, async (page) => {
      await open(page, run);
      await tap(page, '#sceneNew');
      await page.type('The Old Mill');
      // the suggestion offers the typed name as a new scene; typing alone makes nothing
      const offer = await page.evaluate('Array.from(document.querySelectorAll("#sceneNewList option.typed"), (o) => [o.value, o.label])');
      assert.deepStrictEqual(offer, [['The Old Mill', '+ New scene: The Old Mill']]);
      assert.strictEqual((await page.evaluate(PROBE)).scenes.sel, null);
      await page.key('Enter');
      await page.waitFor(`(() => { const s = ${S}; return s.sel && s.rows.some((r) => r.key === s.sel && r.made === 'table'); })()`);
      const s = (await page.evaluate(PROBE)).scenes;
      assert.match(s.sel, /^pn-/);
      const row = s.rows.find((r) => r.key === s.sel);
      assert.strictEqual(row.name, 'The Old Mill');
      assert.strictEqual(row.up, false, 'made, not shown');
      assert.strictEqual(await page.evaluate('document.getElementById("sceneNew").value'), '', 'the box is cleared');
      await settled(page);
      const st = await server(run);
      assert.strictEqual(st.scenes[s.sel].made, 'table');
      assert.strictEqual(st.scenes[s.sel].place, null);
      assert.ok(st.improvised.some((i) => i.key === s.sel && i.newPlace === true && i.title === 'The Old Mill'), 'the place entry too');
      // the same name again is that scene again, not a second one
      await typeScene(page, 'the old mill');
      await settled(page);
      const s2 = (await page.evaluate(PROBE)).scenes;
      assert.strictEqual(s2.rows.filter((r) => r.made === 'table').length, 1);
      assert.strictEqual(s2.sel, s.sel);
      assert.deepStrictEqual((await page.evaluate(PROBE)).errors, []);
    });
  });

  it('a known place\'s suggestion makes a scene there', async () => {
    const run = await start();
    const place = Object.keys(run.model.placeKeys)[0];
    await withPage({}, async (page) => {
      await open(page, run);
      const name = await page.evaluate(`window.StagePage.nameOf(${q(place)})`);
      const sugg = await page.evaluate('Array.from(document.querySelectorAll("#sceneNewList option"), (o) => o.value)');
      assert.ok(sugg.includes(name), `the vault's places are suggested: ${q(sugg)}`);
      await tap(page, '#sceneNew');
      await page.type(name);
      // a place's own name is not offered as a new scene
      assert.strictEqual(await page.evaluate('document.querySelectorAll("#sceneNewList option.typed").length'), 0);
      await tap(page, '#sceneNewGo');
      await page.waitFor(`(() => { const s = ${S}; return s.sel && s.rows.some((r) => r.key === s.sel && r.made === 'table'); })()`);
      const s = (await page.evaluate(PROBE)).scenes;
      assert.match(s.sel, /^t-/, 'a scene at the place, not a typed place');
      assert.strictEqual(s.rows.find((r) => r.key === s.sel).name, name);
      await settled(page);
      const st = await server(run);
      assert.strictEqual(st.scenes[s.sel].place, place);
      assert.ok(!st.improvised.some((i) => i.newPlace), 'no New place made');
    });
  });

  it('what is typed survives a redraw from another window', async () => {
    const run = await start();
    await withPage({}, async (page) => {
      await open(page, run);
      await tap(page, '#sceneNew');
      await page.type('Half a na');
      // another window makes a scene: the list redraws under the GM's hand
      await fetch(`${run.base}/api/actions`, { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ stateId: (await server(run)).stateId, base: (await (await fetch(`${run.base}/api/state`)).json()).rev, clientId: 'other', actions: [{ id: 'other-1', type: 'sceneNew', name: 'Elsewhere' }] }) });
      await page.waitFor(`${S}.rows.some((r) => r.name === 'Elsewhere')`);
      assert.strictEqual(await page.evaluate('document.getElementById("sceneNew").value'), 'Half a na');
      assert.strictEqual(await page.evaluate('document.activeElement && document.activeElement.id'), 'sceneNew');
      await page.type('me');
      await page.key('Enter');
      await page.waitFor(`${S}.rows.some((r) => r.name === 'Half a name' && r.key === ${S}.sel)`);
    });
  });

  it('StageScenes.remove refuses while it is up, and deletes it once down', async () => {
    const run = await start({ grace: 60 });
    await withPage({}, async (page) => {
      await open(page, run);
      await typeScene(page, 'The Old Mill');
      await page.waitFor(`!!${S}.sel`);
      const key = (await page.evaluate(PROBE)).scenes.sel;
      await tap(page, `[data-go=${q(key)}]`);
      await page.waitFor(`${S}.rows.some((r) => r.key === ${q(key)} && r.up)`);
      const no = await page.evaluate(`window.StageScenes.remove(${q(key)})`);
      assert.strictEqual(no.ok, false);
      assert.match(no.say, /players' screen/);
      assert.ok(!(await page.evaluate(PROBE)).notes.some((n) => /players' screen/.test(n)), 'remove only answers: its caller says it');
      assert.ok((await page.evaluate(PROBE)).scenes.rows.some((r) => r.key === key), 'still there');
      await tap(page, `[data-down=${q(key)}]`);
      await page.waitFor(`${S}.rows.some((r) => r.key === ${q(key)} && !r.up)`);
      // a scene the vault holds (the Plan's, here) is never deleted
      const prep = run.model.scenes[0].key;
      assert.strictEqual((await page.evaluate(`window.StageScenes.remove(${q(prep)})`)).ok, false);
      assert.ok((await page.evaluate(PROBE)).scenes.rows.some((r) => r.key === prep));
      assert.deepStrictEqual(await page.evaluate(`window.StageScenes.remove(${q(key)})`), { ok: true });
      await page.waitFor(`!${S}.rows.some((r) => r.key === ${q(key)}) && ${S}.sel === null`);
      await settled(page);
      const st = await server(run);
      assert.strictEqual(st.scenes[key], undefined);
      assert.ok(!st.improvised.some((i) => i.key === key));
    });
  });

  // The ⋯ menu and its Delete are Task 5's (stage-details.js, #dMore / #dDelete); a refusal is said in place (#dDeleteSay).
  it('⋯ Delete asks twice and removes it', async () => {
    const run = await start({ grace: 60 });
    await withPage({}, async (page) => {
      await open(page, run);
      await typeScene(page, 'The Old Mill');
      await page.waitFor(`!!${S}.sel`);
      const key = (await page.evaluate(PROBE)).scenes.sel;
      await settled(page);
      await tap(page, '#dMore');
      await page.waitFor('!!document.querySelector("#dDelete")');
      await tap(page, '#dDelete');
      await settled(page);
      assert.ok((await page.evaluate(PROBE)).scenes.rows.some((r) => r.key === key), 'one click only asks');
      assert.match(await page.evaluate('document.getElementById("dDelete").textContent'), /Click again/);
      await tap(page, '#dDelete');
      await page.waitFor(`!${S}.rows.some((r) => r.key === ${q(key)})`);
      await settled(page);
      assert.strictEqual((await server(run)).scenes[key], undefined);
      assert.deepStrictEqual((await page.evaluate(PROBE)).errors, []);
    });
  });

  // a deleted scene's notes are not lost with it (stage-state.js sceneDelete): re-filed under no scene, they show in
  // Tonight's "Not under a scene", each led by the scene's name (stage-details.js jotsHtml)
  it('a note under a deleted scene shows in Tonight\'s Not under a scene with its scene\'s name', async () => {
    const run = await start({ grace: 60 });
    await withPage({}, async (page) => {
      await open(page, run);
      await typeScene(page, 'The Old Mill');
      await page.waitFor(`!!${S}.sel`);
      const key = (await page.evaluate(PROBE)).scenes.sel;
      await settled(page);
      await tap(page, '#noteIn');
      await page.type('The wheel creaks.');
      await page.key('Enter');
      await settled(page);
      let j = (await server(run)).jots.find((x) => x.text === 'The wheel creaks.');
      assert.ok(j && j.beat === key, `filed under the scene: ${q(j)}`);
      assert.strictEqual(await page.evaluate('!!document.getElementById("tLoose")'), false, 'nothing under no scene yet');
      await tap(page, '#dMore');
      await page.waitFor('!!document.querySelector("#dDelete")');
      await tap(page, '#dDelete');
      await page.waitFor('/Click again/.test(document.getElementById("dDelete").textContent)');
      await tap(page, '#dDelete');
      await page.waitFor(`!${S}.rows.some((r) => r.key === ${q(key)})`);
      await settled(page);
      j = (await server(run)).jots.find((x) => x.text === 'The wheel creaks.');
      assert.deepStrictEqual([j.beat, j.spot, j.title], [null, null, 'The Old Mill'], 're-filed under no scene, its name kept');
      await page.waitFor('!!document.getElementById("tLoose")');
      assert.strictEqual(await page.evaluate('document.getElementById("tLoose").textContent.replace(/\\s+/g, " ").trim().startsWith("Not under a scene (1)")'), true);
      await tap(page, '#tLoose > summary');
      await page.waitFor('document.getElementById("tLoose").open');
      assert.strictEqual(await page.evaluate('document.querySelector("#tLoose .jt").textContent'), 'The Old Mill: The wheel creaks.');
      assert.deepStrictEqual((await page.evaluate(PROBE)).errors, []);
    });
  });

  it('⋯ Delete on a scene that is up, or was played tonight, says why in place, keeps it, and Delete anyway deletes it', async () => {
    const run = await start({ grace: 0 });
    await withPage({}, async (page) => {
      await open(page, run);
      await typeScene(page, 'The Old Mill');
      await page.waitFor(`!!${S}.sel`);
      const key = (await page.evaluate(PROBE)).scenes.sel;
      const twice = async () => {
        await tap(page, '#dMore');
        await page.waitFor('!!document.querySelector("#dDelete")');
        await tap(page, '#dDelete');
        await page.waitFor('/Click again/.test(document.getElementById("dDelete").textContent)');
        await tap(page, '#dDelete');
        await page.waitFor('!!document.getElementById("dDeleteSay")');
        return page.evaluate('document.getElementById("dDeleteSay").textContent');
      };
      await tap(page, '#dUp');
      await page.waitFor(`${S}.rows.some((r) => r.key === ${q(key)} && r.up)`);
      assert.match(await twice(), /players' screen/);
      await tap(page, '#dDown');
      await page.waitFor(`${S}.rows.some((r) => r.key === ${q(key)} && !r.up)`);
      assert.match(await twice(), /party has been there tonight: it comes out of the record/);
      await settled(page);
      assert.ok((await server(run)).scenes[key], 'kept');
      assert.deepStrictEqual((await page.evaluate(PROBE)).notes.filter((n) => /party has been there/.test(n)), [], 'said in place, not as a page note');
      // the GM is never stopped (Ant, 2026-12-06): Delete anyway goes ahead
      await tap(page, '#dDeleteAnyway');
      await settled(page);
      assert.strictEqual((await server(run)).scenes[key], undefined, 'deleted');
      assert.ok(!((await server(run)).visited || {})[key], 'and out of the record');
    });
  });

  // Escape (my call): the text stays in the box and nothing is made; Enter or + makes it, ✕-ing it is the GM's to do.
  it('Escape in the box keeps the text and makes nothing', async () => {
    const run = await start();
    await withPage({}, async (page) => {
      await open(page, run);
      await tap(page, '#sceneNew');
      await page.type('The Old Mill');
      await page.key('Escape');
      await settled(page);
      assert.strictEqual(await page.evaluate('document.getElementById("sceneNew").value'), 'The Old Mill');
      const p = await page.evaluate(PROBE);
      assert.strictEqual(p.scenes.sel, null);
      assert.ok(!p.scenes.rows.some((r) => r.made === 'table'), 'nothing made');
      assert.ok(!Object.keys((await server(run)).scenes || {}).length);
    });
  });

  // Picking a suggestion by ArrowDown/Enter is not tested: headless Chrome draws no datalist popup, so ArrowDown never
  // highlights one (checked 2026-12-05: "The" + ArrowDown + Enter made a scene named "The"). Typing a place's full name,
  // which is what the suggestion fills in, is the test above.
});
