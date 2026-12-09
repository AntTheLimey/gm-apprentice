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
async function tap(page, sel, opts) {
  await page.waitFor(`(() => { const e = document.querySelector(${q(sel)}); if (!e || e.disabled) return false; e.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    const b = e.getBoundingClientRect(); const was = window.__tapAt; window.__tapAt = b.top + ',' + b.left;
    const y = b.top + b.height / 2; return was === window.__tapAt && y < innerHeight && y >= 0 && b.width > 0; })()`);
  const r = await page.click(sel, opts);
  assert.ok(r.inView && r.hit, `click ${sel}: ${q(r)}`);
  return r;
}

// Waits until the box holds still and is the topmost thing at its centre for 15 animation frames running (a notice drawn
// under the top bar, or a redraw, can move a box near the window's foot between a helper's check and the press: macOS CI,
// #1047). Call it before a `tap` that has missed; it changes nothing the tap does. The frame loop gives up at the same
// 20 s as the wait, so a box that never settles fails then, with what covers it, instead of at the 30 s CDP timeout.
async function settleOn(page, sel) {
  try {
  await page.waitFor(`new Promise((done) => { const at = () => { const e = document.querySelector(${q(sel)}); if (!e) return ''; e.scrollIntoView({ block: 'nearest', inline: 'nearest' }); const r = e.getBoundingClientRect();
    const top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    return [r.top, r.left, r.width, r.height, document.body.scrollHeight, top && (top === e || e.contains(top))].join(); };
    const end = Date.now() + 20000; let last = at(); let still = 0; const tick = () => { const now = at(); still = now && now === last && now.endsWith('true') ? still + 1 : 0; last = now; if (still >= 15) done(true); else if (Date.now() > end) done(false); else requestAnimationFrame(tick); }; tick(); })`, 20000);
  } catch (e) {
    const now = await page.evaluate(`(() => { const e = document.querySelector(${q(sel)}); if (!e) return 'no such box'; const r = e.getBoundingClientRect(); const t = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      return JSON.stringify({ rect: [r.top, r.left, r.width, r.height], top: t ? t.outerHTML.slice(0, 160) : null, innerHeight }); })()`).catch(() => 'page gone');
    throw new Error(`${sel} never held still and uncovered: ${now}`);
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

module.exports = { PROBE, q, probe, until, settled, openRunSheet, tap, settleOn, fill, choose, selectScene, startFightHere };
