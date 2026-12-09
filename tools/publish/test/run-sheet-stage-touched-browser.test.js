'use strict';
// #1025: a no-Plan night shows "Touched since Session N" with tonight's threads, in a real browser against the real
// server, by real clicks. The list is the entity notes in `_meta/touched.json` logged since the last played session's
// day, newest first; a link opens its note in the Reference Panel; no list when nothing qualifies.
const { describe, it, after } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { createTableServer, listenLocal } = require('../lib/run-sheet/server');
const { listSessions, pickSession, stateFileFor } = require('../lib/run-sheet/sessions');
const { browserSkip } = require('./helpers/browser');
const { withPage } = require('./helpers/cdp');
const { removeFixture } = require('./helpers/systems-fixture');
const { copyRecordFixture } = require('./helpers/record-fixture');

const PROBE = 'JSON.parse(document.body.dataset.probe || "null")';
const q = (v) => JSON.stringify(v);
const ODALYS = 'Characters/NPCs/Odalys Venn.md';
const MARKET = 'Locations/Marrow Market.md';
const DOCK = 'Locations/Dock Row.md';
const SHOT = process.env.TOUCHED_SHOT || '';

const made = [];
const servers = [];
after(async () => {
  for (const t of servers) { try { await t.close(); } catch { /* closed already */ } }
  for (const d of made) removeFixture(d);
});

async function start(notes) {
  const vault = copyRecordFixture();
  made.push(vault);
  if (notes) {
    fs.mkdirSync(path.join(vault, '_meta'), { recursive: true });
    fs.writeFileSync(path.join(vault, '_meta', 'touched.json'), JSON.stringify({ version: 1, notes }));
  }
  const session = pickSession(listSessions(vault), null, vault).session;
  const { file, stateId } = stateFileFor(vault, session);
  const t = createTableServer({ vaultPath: vault, session, stateFile: file, stateId, threadsCmd: null, deps: { delayMs: 20, log: () => {} } });
  const port = await listenLocal(t.server, 0);
  servers.push(t);
  return { ...t, base: `http://127.0.0.1:${port}` };
}
const ready = (page) => page.waitFor(`(() => { const p = ${PROBE}; return p && p.ready && p.saved === "Saved" && p; })()`);

describe('Touched since, on a no-Plan night', { skip: browserSkip() }, () => {
  it('lists the touched notes newest first, and a link opens its note in the Reference Panel', async () => {
    const run = await start({
      [ODALYS]: '2026-11-07T09:00:00Z',
      [DOCK]: '2026-11-06T00:00:00Z',
      [MARKET]: '2026-11-20T18:30:00Z',
      'Locations/Veyland.md': '2026-11-05T23:00:00Z',
    });
    await withPage({}, async (page) => {
      await page.goto(`${run.base}/?probe=1`);
      const p = await ready(page);
      assert.deepStrictEqual(p.errors, []);
      const head = await page.evaluate('(document.querySelector("#threads [data-thpart=touched]") || {}).textContent');
      assert.strictEqual(head, 'Touched since Session 14');
      const rows = await page.evaluate('Array.from(document.querySelectorAll("#threads [data-touched]"), (e) => e.dataset.touched)');
      assert.deepStrictEqual(rows, [MARKET, ODALYS, DOCK]);
      if (SHOT) await page.screenshot(SHOT);
      const r = await page.click(`#threads [data-touched=${q(ODALYS)}] a[data-note]`);
      assert.ok(r.inView && r.hit, q(r));
      await page.waitFor(`((${PROBE}).find.open || {}).path === ${q(ODALYS)}`);
    });
  });

  it('shows no list when the log is missing or holds nothing since the last session', async () => {
    for (const notes of [null, { [ODALYS]: '2026-10-01T00:00:00Z' }]) {
      const run = await start(notes);
      await withPage({}, async (page) => {
        await page.goto(`${run.base}/?probe=1`);
        await ready(page);
        assert.strictEqual(await page.evaluate('document.querySelectorAll("#threads [data-thpart=touched], #threads [data-touched]").length'), 0);
      });
    }
  });
});
