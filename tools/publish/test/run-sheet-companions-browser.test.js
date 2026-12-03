'use strict';
// The party's companions on the GM page and the players' screen (#982), in a real browser against the real server, on a
// copy of the players' fixture (Lucan Grey is the party's companion). Every press is real input through the page's own
// controls: a mouse click on a Here strip's button, or Enter on the focused one. Skipped without Chrome, except on CI.
// RS_SHOTS=<dir> keeps screenshots.
const { describe, it, after } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createTableServer, listenLocal } = require('../lib/run-sheet/server');
const { listSessions, pickSession } = require('../lib/run-sheet/sessions');
const { browserSkip } = require('./helpers/browser');
const { withPage } = require('./helpers/cdp');

const FIXTURE = path.join(__dirname, 'fixtures', 'run-sheet-players');
const SESSION = 'Session 03 - Next';
const ADA = 'Characters/PCs/Ada Moss.md';
const BEN = 'Characters/PCs/Ben Hart.md';
const LUCAN = 'Characters/NPCs/Lucan Grey.md';
const PROBE = 'JSON.parse(document.body.dataset.probe || "null")';
const SHOTS = process.env.RS_SHOTS || '';

const made = [];
const servers = [];
after(async () => {
  for (const s of servers) { try { await s.close(); } catch { /* closed already */ } }
  for (const d of made) fs.rmSync(d, { recursive: true, force: true });
});

async function start(edit) {
  const vault = fs.mkdtempSync(path.join(os.tmpdir(), 'rs-comp-page-'));
  made.push(vault);
  fs.cpSync(FIXTURE, vault, { recursive: true });
  if (edit) edit(vault);
  const picked = pickSession(listSessions(vault), SESSION, vault);
  assert.ok(picked.session, picked.error);
  const t = createTableServer({ vaultPath: vault, session: picked.session, party: [ADA, BEN], deps: { delayMs: 20, log: () => {} } });
  const port = await listenLocal(t.server, 0);
  servers.push(t);
  const base = `http://127.0.0.1:${port}`;
  const model = (await (await fetch(`${base}/api/model`)).json()).model;
  return { ...t, vault, base, model };
}
const getState = async (run) => (await (await fetch(`${run.base}/api/state`)).json()).state;
const settled = (page) => page.waitFor(`(() => { const p = ${PROBE}; return p && p.saved === "Saved" && p.pending === 0 && p; })()`);
const q = (s) => JSON.stringify(s);
async function shot(page, name) {
  if (SHOTS) { fs.mkdirSync(SHOTS, { recursive: true }); await page.screenshot(path.join(SHOTS, `${name}.png`)); }
}

describe('the party\'s companions in a browser', { skip: browserSkip() }, () => {
  it('a companion is placed from the Here strip, listed with the party, up on the players\' screen, and taken off', async () => {
    const run = await start();
    const beat = run.model.beats.find((b) => b.title === 'Ashfall Reckoning');
    const strip = `[id="beat:${beat.key}"] .here-strip`;
    await withPage({ width: 1280, height: 900 }, async (page) => {
      await page.goto(`${run.base}/?probe=1`);
      await settled(page);
      // the companion's button is in the strip, after the PCs, set apart as a companion
      const btn = await page.evaluate(`(() => { const b = document.querySelector(${q(`${strip} button.pcb.comp[data-move="${LUCAN}"]`)}); return b && { label: b.getAttribute('aria-label'), pressed: b.getAttribute('aria-pressed') }; })()`);
      assert.deepStrictEqual(btn, { label: 'Lucan Grey, companion', pressed: 'false' });
      // Ada, then Lucan, by mouse
      await page.click(`${strip} button[data-move="${ADA}"]`);
      await settled(page);
      await page.click(`${strip} button.pcb.comp[data-move="${LUCAN}"]`);
      await page.waitFor(`Boolean(document.querySelector(${q(`${strip} button.pcb.comp.on[data-move="${LUCAN}"][aria-pressed="true"]`)}))`);
      await settled(page);
      let s = await getState(run);
      assert.deepStrictEqual(s.positions[LUCAN], { beat: beat.key, spot: null, companion: true });
      // Who's here lists Lucan with the party, apart from the scene's own people; the players have not seen him, so his one
      // button is Show who, the reveal
      const who = await page.evaluate(`(() => { const box = document.querySelector(${q(`[id="beat:${beat.key}"] .party-here`)}); return box && { text: box.innerText, shows: [...box.querySelectorAll('[data-show], [data-seec]')].map((b) => b.textContent) }; })()`);
      assert.ok(who && /With the party/i.test(who.text) && who.text.includes('Lucan Grey') && /companion/.test(who.text), JSON.stringify(who));
      assert.deepStrictEqual(who.shows, ['Show who']);
      await shot(page, 'gm-1280');

      // the players' screen: Ada and, unseen, the person word for Lucan, with no picture
      const players = await page.newTab(`${run.base}/players?probe=1`);
      await players.waitFor('Boolean(document.querySelector(".tile.comp"))');
      const tiles = () => players.evaluate('(() => ({ pcs: [...document.querySelectorAll(".tile.pc .nm")].map((e) => e.textContent), party: [...document.querySelectorAll(".tile.comp .nm")].map((e) => e.textContent), pics: document.querySelectorAll(".tile.comp img").length, text: document.body.innerText }))()');
      let seen = await tiles();
      assert.deepStrictEqual(seen.pcs, ['Ada']);
      assert.deepStrictEqual(seen.party, [run.model.withheldWords.person]);
      assert.ok(!seen.text.includes('Lucan') && !seen.text.includes('Pale Courier'), seen.text);
      // Show who, by mouse: his name goes up with the party, once
      await page.click(`[id="beat:${beat.key}"] .party-here button[data-seec="${LUCAN}"]`);
      await players.waitFor('[...document.querySelectorAll(".tile.comp .nm")].some((e) => e.textContent === "Lucan Grey")');
      await settled(page);
      seen = await tiles();
      assert.deepStrictEqual(seen.party, ['Lucan Grey']);
      assert.ok(!seen.text.includes('Pale Courier'), 'never the gm alias');
      assert.strictEqual(await players.evaluate('[...document.querySelectorAll(".nm")].filter((e) => e.textContent === "Lucan Grey").length'), 1, 'once, with the party');
      await shot(players, 'players-1280');

      // Enter on the pressed button takes him off the scene: not placed, and off the players' screen
      await page.evaluate(`document.querySelector(${q(`${strip} button.pcb.comp.on[data-move="${LUCAN}"]`)}).focus()`);
      await page.key('Enter');
      await page.waitFor(`Boolean(document.querySelector(${q(`${strip} button.pcb.comp[data-move="${LUCAN}"][aria-pressed="false"]`)}))`);
      await settled(page);
      s = await getState(run);
      assert.ok(!(LUCAN in s.positions), 'not placed');
      await players.waitFor('!document.querySelector(".tile.comp") && document.querySelectorAll(".tile.pc").length === 1');
    });
  });

  it('Everyone takes a placed companion along, and leaves one not placed where it is', async () => {
    const run = await start();
    // beat 1, then the hub (its first spot's strip)
    const [b1, b2] = run.model.beats.filter((b) => !b.contingency);
    assert.ok(b1 && b2 && b2.spots.length > 1, 'a beat and a hub');
    await withPage({ width: 1280, height: 900 }, async (page) => {
      await page.goto(`${run.base}/?probe=1`);
      await settled(page);
      // Everyone at beat 1 with no companion placed: the PCs only
      await page.click(`[id="beat:${b1.key}"] .here-strip button[data-all]`);
      await settled(page);
      let s = await getState(run);
      assert.ok(s.positions[ADA] && s.positions[BEN] && !(LUCAN in s.positions), JSON.stringify(s.positions));
      // Lucan placed at beat 1, then Everyone to beat 2: he goes too
      await page.click(`[id="beat:${b1.key}"] .here-strip button.pcb.comp[data-move="${LUCAN}"]`);
      await settled(page);
      await page.click(`[id="beat:${b2.key}"] .here-strip button[data-all]`);
      await settled(page);
      s = await getState(run);
      for (const p of [ADA, BEN, LUCAN]) assert.strictEqual(s.positions[p].beat, b2.key, p);
      // Lucan's flag taken off mid-session: his saved place is a stray, on no panel; the page lists it to take off
      const note = path.join(run.vault, ...LUCAN.split('/'));
      fs.writeFileSync(note, fs.readFileSync(note, 'utf8').replace('companion: true', 'companion: false'));
      await page.reload();
      await settled(page);
      assert.match(await page.evaluate('(document.getElementById("stray") || {}).innerText || ""'), /Lucan Grey/);
      await page.click(`#stray button[data-offc="${LUCAN}"]`);
      await page.waitFor('!document.getElementById("stray")');
      await settled(page);
      assert.ok(!(LUCAN in (await getState(run)).positions), 'taken off');
      fs.writeFileSync(note, fs.readFileSync(note, 'utf8').replace('companion: false', 'companion: true'));
      await page.reload();
      await settled(page);
      // an improvised beat lists nobody: with a companion there, Who's here has the party, and no "Nobody listed"
      await page.click('#newBeat');
      await page.type('The Shed');
      await page.key('Enter');
      await page.waitFor('[...document.querySelectorAll(".beat h3")].some((h) => h.textContent === "The Shed")');
      await settled(page);
      const shed = await page.evaluate('[...document.querySelectorAll(".beat")].find((b) => b.querySelector("h3").textContent === "The Shed").dataset.beat');
      const shedStrip = `[id="beat:${shed}"] .here-strip`;
      assert.match(await page.evaluate(`document.querySelector(${q(`[id="beat:${shed}"]`)}).innerText`), /Nobody listed/);
      await page.click(`${shedStrip} button[data-move="${BEN}"]`);
      await settled(page);
      await page.click(`${shedStrip} button.pcb.comp[data-move="${LUCAN}"]`);
      await page.waitFor(`Boolean(document.querySelector(${q(`[id="beat:${shed}"] .party-here`)}))`);
      await settled(page);
      assert.doesNotMatch(await page.evaluate(`document.querySelector(${q(`[id="beat:${shed}"]`)}).innerText`), /Nobody listed/);
      const p = await page.evaluate(PROBE);
      assert.deepStrictEqual(p.errors || [], []);
    });
  });

  it('400 wide, three companions: the strip wraps inside the page, and the keyboard places them with focus kept', async () => {
    const run = await start((vault) => {
      fs.writeFileSync(path.join(vault, 'Characters', 'NPCs', 'Tamsin Reed.md'), '---\nname: Tamsin Reed\ntype: npc\ncompanion: true\n---\n\nA guide.\n');
      fs.mkdirSync(path.join(vault, 'Creatures'), { recursive: true });
      fs.writeFileSync(path.join(vault, 'Creatures', 'Bramble.md'), '---\nname: Bramble the Mule\ntype: creature\ncompanion: true\n---\n\nA mule.\n');
    });
    assert.deepStrictEqual(run.model.companions.map((c) => c.name), ['Bramble the Mule', 'Lucan Grey', 'Tamsin Reed']);
    const beat = run.model.beats.find((b) => b.title === 'Ashfall Reckoning');
    const strip = `[id="beat:${beat.key}"] .here-strip`;
    await withPage({ width: 400, height: 860 }, async (page) => {
      await page.goto(`${run.base}/?probe=1`);
      await settled(page);
      const fit = () => page.evaluate(`(() => { const st = document.querySelector(${q(strip)}); const r = st.getBoundingClientRect();
        return { page: document.documentElement.scrollWidth <= innerWidth, chips: [...st.querySelectorAll('button.pcb.comp')].map((b) => { const x = b.getBoundingClientRect(); return x.left >= r.left - 1 && x.right <= r.right + 1; }) }; })()`);
      assert.deepStrictEqual(await fit(), { page: true, chips: [true, true, true] });
      const key = (note) => `pcb:${note}:${beat.key}`;
      const BRAMBLE = 'Creatures/Bramble.md';
      // focus Bramble's chip, then real keys: Enter places her and focus stays on her chip through the redraw; Tab goes
      // on to Lucan's, Enter places him
      await page.evaluate(`document.querySelector(${q(`${strip} button.pcb.comp[data-move="${BRAMBLE}"]`)}).focus()`);
      await page.key('Enter');
      await page.waitFor(`Boolean(document.querySelector(${q(`${strip} button.pcb.comp.on[data-move="${BRAMBLE}"]`)}))`);
      await settled(page);
      assert.strictEqual(await page.evaluate('document.activeElement && document.activeElement.dataset.pfocus'), key(BRAMBLE));
      await page.key('Tab');
      assert.strictEqual(await page.evaluate('document.activeElement && document.activeElement.dataset.pfocus'), key(LUCAN));
      await page.key('Enter');
      await page.waitFor(`Boolean(document.querySelector(${q(`${strip} button.pcb.comp.on[data-move="${LUCAN}"]`)}))`);
      await settled(page);
      const s = await getState(run);
      assert.deepStrictEqual([s.positions[BRAMBLE], s.positions[LUCAN]].map((x) => x && x.beat), [beat.key, beat.key]);
      assert.ok(!('Characters/NPCs/Tamsin Reed.md' in s.positions));
      assert.deepStrictEqual(await fit(), { page: true, chips: [true, true, true] });
      await shot(page, 'gm-400-three');
    });
  });

  it('no Plan: Where they are\'s companion chips place and take off a companion with the group, by mouse and keyboard', async () => {
    const { copyRecordFixture } = require('./helpers/record-fixture');
    const { removeFixture } = require('./helpers/systems-fixture');
    const { stateFileFor } = require('../lib/run-sheet/sessions');
    const vault = copyRecordFixture();
    after(() => removeFixture(vault));
    fs.writeFileSync(path.join(vault, 'Characters', 'NPCs', 'Wren Hollis.md'), '---\nname: Wren Hollis\ntype: npc\ncompanion: true\n---\n\nA deckhand.\n');
    const WREN = 'Characters/NPCs/Wren Hollis.md';
    const session = pickSession(listSessions(vault), null, vault).session;
    const { file, stateId } = stateFileFor(vault, session);
    const t = createTableServer({ vaultPath: vault, session, stateFile: file, stateId, deps: { delayMs: 20, log: () => {} } });
    const port = await listenLocal(t.server, 0);
    servers.push(t);
    const run = { base: `http://127.0.0.1:${port}` };
    await withPage({ width: 1280, height: 900 }, async (page) => {
      await page.goto(`${run.base}/?probe=1`);
      await page.waitFor(`(() => { const p = ${PROBE}; return p && p.saved === 'Saved' && document.getElementById('where') && p; })()`);
      // the crew, put up where the record has them
      await page.click('[data-wshow]');
      const chip = `.wrow button.pick.comp[data-pfocus^="wcomp:${WREN}:"]`;
      await page.waitFor(`Boolean(document.querySelector(${q(chip)}))`);
      await settled(page);
      await page.click(chip);
      await page.waitFor(`Boolean(document.querySelector(${q(`${chip}.on`)}))`);
      await settled(page);
      let s = await getState(run);
      assert.strictEqual(s.positions[WREN].companion, true);
      // the players have not seen Wren: Show who beside his chip tells them, and changes no panel
      const model = (await (await fetch(`${run.base}/api/model`)).json()).model;
      assert.ok(!(model.seenFrom || {})[WREN], 'Wren starts unseen');
      const panelsBefore = JSON.stringify(s.panels);
      await page.click(`.wrow button[data-seec="${WREN}"]`);
      await page.waitFor(`!document.querySelector(${q(`.wrow button[data-seec="${WREN}"]`)})`);
      await settled(page);
      s = await getState(run);
      assert.ok(s.shownEver[WREN], 'seen');
      assert.strictEqual(JSON.stringify(s.panels), panelsBefore, 'no panel changed');
      // keyboard: Enter on the lit chip takes Wren off, and focus comes back to the chip
      await page.evaluate(`document.querySelector(${q(`${chip}.on`)}).focus()`);
      await page.key('Enter');
      await page.waitFor(`Boolean(document.querySelector(${q(`${chip}:not(.on)`)}))`);
      await settled(page);
      s = await getState(run);
      assert.ok(!(WREN in s.positions));
      assert.match(String(await page.evaluate('document.activeElement && document.activeElement.dataset.pfocus')), /^wcomp:/);
    });
  });

  it('a companion has no plain Show anywhere: Who\'s here, People and the drawer say it travels with the party', async () => {
    const GILT = 'Characters/NPCs/Masked Gilt.md';
    const run = await start((vault) => {
      const f = path.join(vault, ...GILT.split('/'));
      fs.writeFileSync(f, fs.readFileSync(f, 'utf8').replace(/\r\n/g, '\n').replace('type: npc\n', 'type: npc\ncompanion: true\n'));
    });
    const beat = run.model.beats.find((b) => b.title === 'Ashfall Reckoning');
    await withPage({ width: 1280, height: 900 }, async (page) => {
      await page.goto(`${run.base}/?probe=1`);
      await settled(page);
      // Ben at the gate, so the beat has a panel to Show to; Gilt is in its NPCs line, not placed
      await page.click(`[id="beat:${beat.key}"] .here-strip button[data-move="${BEN}"]`);
      await settled(page);
      const row = await page.evaluate(`(() => { const a = document.querySelector(${q(`[id="beat:${beat.key}"] .who a[data-note="${GILT}"]`)}); const r = a && a.closest('.who');
        return r && { show: Boolean(r.querySelector('[data-show], [data-seec], [data-unshow]')), text: r.innerText }; })()`);
      assert.ok(row && !row.show && /travels with the party/.test(row.text), JSON.stringify(row));
      // the drawer, opened by a real click on his name
      await page.click(`[id="beat:${beat.key}"] .who a[data-note="${GILT}"]`);
      await page.waitFor('document.getElementById("drawer").classList.contains("open") && Boolean(document.getElementById("dshow")) && /travels with the party/.test(document.getElementById("dshow").innerText)');
      const dr = await page.evaluate('(() => { const d = document.getElementById("dshow"); return { text: d.innerText, buttons: d.querySelectorAll("button, select").length }; })()');
      assert.ok(/travels with the party/.test(dr.text) && dr.buttons === 0, JSON.stringify(dr));
      await page.key('Escape');
      // nothing put him on the players' screen
      const s = await getState(run);
      assert.ok(!s.shownEver || !s.shownEver[GILT]);
      assert.ok(!Object.values(s.panels || {}).some((x) => (x.people || []).includes(GILT)));
    });
  });
});
