'use strict';
// Driving the run sheet (the Stage, at `/`) by real input only (one run sheet, Task 4): helpers/cdp.js held clicks,
// typed keys and inserted text, never dispatchEvent or .click(). The ported tests of the old page share these.
// - openRunSheet(page, run, { probe, stateId, url }): load the run sheet and wait for it to settle; answers the probe
// - selectScene(page, key): a real click on the scene's row; waits for its details
// - startFightHere(page, key, { all, planned }): the scene selected, every PC here by All here (the default), ⚔ Fight
//   here; `planned` (the default) then clicks "+ the planned foes" when the Stage offers it, as the old page's Fight
//   took the beat's planned foes at once. Answers the probe once the fight is up and saved.
// - tap, fill, choose: a real click (after the box stops moving), a box's words replaced by typing, a select's option
//   by real keys
const assert = require('node:assert');

const PROBE = 'JSON.parse(document.body.dataset.probe || "null")';
const q = (v) => JSON.stringify(v);
const probe = (page) => page.evaluate(PROBE);
const until = (page, test, ms) => page.waitFor(`(() => { const p = ${PROBE}; return p && (${test}) && p; })()`, ms);
const settled = (page, ms) => until(page, 'p.ready && p.saved === "Saved" && p.pending === 0', ms);

async function openRunSheet(page, run, { probe: withProbe = true, stateId, url = '/' } = {}) {
  const query = [withProbe ? 'probe=1' : '', stateId !== undefined ? `stateId=${encodeURIComponent(stateId)}` : ''].filter(Boolean).join('&');
  await page.goto(`${run.base}${url}${query ? `?${query}` : ''}`);
  if (!withProbe) return page.waitFor('!!document.querySelector("#scenes")');
  return settled(page);
}

// A real click once the box has stopped moving (the details drawing in after a select) and is in view.
// The point is checked once more just before the press: if something covers it then (a notice drawn above pushes the
// page down), the press waits for the box again rather than land on the cover (macOS CI).
async function tap(page, sel, opts = {}) {
  for (let tries = 0; ; tries += 1) {
    await page.waitFor(`(() => { const e = document.querySelector(${q(sel)}); if (!e || e.disabled) return false; e.scrollIntoView({ block: 'nearest', inline: 'nearest' });
      const b = e.getBoundingClientRect(); const was = window.__tapAt; window.__tapAt = b.top + ',' + b.left;
      const y = b.top + b.height / 2; return was === window.__tapAt && y < innerHeight && y >= 0 && b.width > 0; })()`);
    const at = await page.evaluate(`(() => { const e = document.querySelector(${q(sel)}); if (!e) return null; const b = e.getBoundingClientRect();
      const x = b.left + ${opts.offsetX === undefined ? 'b.width / 2' : Number(opts.offsetX)}; const y = b.top + ${opts.offsetY === undefined ? 'b.height / 2' : Number(opts.offsetY)};
      const t = document.elementFromPoint(x, y); return { x, y, inView: x >= 0 && y >= 0 && x < innerWidth && y < innerHeight, hit: !!t && (t === e || e.contains(t)) }; })()`);
    if (at && at.inView && at.hit) {
      await page.clickAt(at.x, at.y, opts.holdMs === undefined ? {} : { holdMs: opts.holdMs });
      return at;
    }
    assert.ok(tries < 10, `click ${sel}: covered at the press ${q(at)}`);
    await page.evaluate('window.__tapAt = undefined');
  }
}

// A box's words replaced as a hand does it: a real click, everything in it selected (Cmd+A's effect), the new words
// typed. `enter` presses Enter after.
async function fill(page, sel, text, { enter = false } = {}) {
  await tap(page, sel);
  await page.evaluate(`(() => { const a = document.activeElement; if (a && typeof a.select === 'function') a.select(); })()`);
  if (String(text) === '') await page.key('Backspace');
  else await page.type(String(text));
  if (enter) await page.key('Enter');
}

const choose = (page, sel, text) => page.choose(sel, text);

async function selectScene(page, key) {
  await tap(page, `#scenes [data-sel=${q(key)}]`);
  await page.waitFor(`!!document.querySelector('#detail .dhead') && window.StageScenes.selected() === ${q(key)}`);
  return until(page, `p.details && p.details.key === ${q(key)}`);
}

async function startFightHere(page, key, { all = true, planned = true } = {}) {
  await selectScene(page, key);
  if (all) {
    const p = await probe(page);
    if (!p.details.crew.every((c) => c.here)) {
      await tap(page, '#dAll');
      await until(page, 'p.details && p.details.crew.length && p.details.crew.every((c) => c.here)');
    }
    await settled(page);
  }
  await tap(page, '#dFight');
  await until(page, 'p.fight && p.stageFight && p.stageFight.fighting');
  if (planned) {
    const p = await probe(page);
    if (p.plannedOffer > 0) {
      await tap(page, '[data-sfplanned]');
      await until(page, 'p.plannedOffer === 0');
    }
  }
  return settled(page);
}

module.exports = { PROBE, q, probe, until, settled, openRunSheet, tap, fill, choose, selectScene, startFightHere };
