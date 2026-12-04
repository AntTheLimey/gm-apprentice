'use strict';
// What every fight layout test holds (plan 6a Task 10), shared by the layout and the systems browser tests: no row
// clipped, no sideways scroll, the probe's layout fields there, no script errors, no part probe that threw. `p` is the page's probe.
const assert = require('node:assert');

function sane(p, where = '') {
  const l = p.layout;
  assert.ok(l, `${where}: a layout in the probe`);
  for (const k of ['railW', 'sheetW', 'paneTop']) assert.strictEqual(typeof l[k], 'number', `${where}: layout.${k}`);
  for (const k of ['folded', 'pvOpen']) assert.strictEqual(typeof l[k], 'boolean', `${where}: layout.${k}`);
  assert.ok(l.grip && typeof l.grip.shown === 'boolean', `${where}: layout.grip`);
  assert.ok('pvTop' in l && 'pvBottom' in l && 'cutTop' in l, `${where}: layout.pvTop, pvBottom, cutTop`);
  const over = (l.rows || []).filter((r) => r.over);
  assert.deepStrictEqual(over.map((r) => r.name), [], `${where}: rows clipped`);
  assert.strictEqual(l.wide, false, `${where}: the page scrolls sideways`);
  assert.deepStrictEqual(p.errors, [], `${where}: script errors`);
  // a part's probe that threw is caught in the page so the others still answer; the test's probe reads it as probeError
  assert.ok(!p.probeError, `${where}: a part's probe threw: ${p.probeError}`);
}

// The same for the fight inside the Stage (Stage fight plan, Task 9): `sane` checks /'s own layout fields; the Stage's
// probe has its own (stage-fight-host.js layoutProbe, with StageLayout's spread first).
function stageSane(p, where = '') {
  const l = p.layout;
  assert.ok(l, `${where}: a layout in the probe`);
  for (const k of ['lfold', 'rfold', 'rwide', 'beside']) assert.strictEqual(typeof l[k], 'boolean', `${where}: layout.${k}`);
  for (const k of ['middleW', 'sideW', 'orderMin', 'paneTop']) assert.strictEqual(typeof l[k], 'number', `${where}: layout.${k}`);
  assert.ok(l.auto && typeof l.auto.l === 'boolean' && typeof l.auto.r === 'boolean', `${where}: layout.auto`);
  assert.ok(Array.isArray(l.rows) && l.rows.length > 0, `${where}: the order's rows measured`);
  const over = l.rows.filter((r) => r.over);
  assert.deepStrictEqual(over.map((r) => r.name), [], `${where}: rows clipped`);
  assert.strictEqual(l.wide, false, `${where}: the page scrolls sideways`);
  assert.ok(l.sideW >= l.orderMin, `${where}: the fight's column (${l.sideW}) holds the order's least width (${l.orderMin})`);
  assert.deepStrictEqual(p.errors, [], `${where}: script errors`);
  assert.ok(!p.probeError, `${where}: a part's probe threw: ${p.probeError}`);
}

// Where focus is: the control's first data-f attribute and its value ("data-fini=<id>"), else '#<id>', its tag, or 'body'.
const where = (page) => page.evaluate(`(() => { const a = document.activeElement; if (!a || a === document.body) return 'body';
  const x = Array.from(a.attributes).find((n) => n.name.startsWith('data-f')); return x ? x.name + '=' + x.value : (a.id ? '#' + a.id : a.tagName); })()`);
// The focused box's words and selection: [value, selectionStart, selectionEnd], or null.
const picked = (page) => page.evaluate('(() => { const a = document.activeElement; return a && typeof a.selectionStart === "number" ? [a.value, a.selectionStart, a.selectionEnd] : null; })()');
// A rail jump's landing (Task 23 fix round 1): the target's top against the sticky bar's bottom, and in a fight the
// pane's top under its own bar.
const landing = (page, sel) => page.evaluate(`(() => { const e = document.querySelector(${JSON.stringify(sel)}); const bar = document.querySelector('.top').getBoundingClientRect().bottom;
  const sheet = document.querySelector('#sheet'); const rbar = sheet && sheet.querySelector('.rbar');
  return { top: e.getBoundingClientRect().top, bar, sheetTop: sheet.getBoundingClientRect().top, rbar: rbar ? rbar.offsetHeight : 0,
    scrollY, sheetScroll: sheet.scrollTop, maxY: document.documentElement.scrollHeight - innerHeight, maxSheet: sheet.scrollHeight - sheet.clientHeight }; })()`);

// #867's walk on a closed status list `list`, by real keys: two arrows add nothing; where they moved it (Windows, Linux),
// Esc puts it back with nothing added, and Enter adds the one shown, once. `conds()` reads the row's statuses.
async function arrowStatus(page, list, conds) {
  const r = await page.click(list);
  assert.ok(r.inView && r.hit, `click ${list}: ${JSON.stringify(r)}`);
  await page.key('Escape');
  assert.strictEqual(await page.evaluate(`document.activeElement === document.querySelector(${JSON.stringify(list)})`), true, 'the list has focus');
  const value = () => page.evaluate(`document.querySelector(${JSON.stringify(list)}).value`);
  await page.key('ArrowDown');
  await page.key('ArrowDown');
  await page.sleep(300);
  assert.deepStrictEqual(await conds(), [], 'two arrows added no status');
  const shown = await value();
  if (process.platform === 'linux') assert.ok(shown, 'the arrows moved the closed list (Linux Chrome)');
  if (!shown) return;
  await page.key('Escape');
  await page.sleep(200);
  assert.strictEqual(await value(), '', 'Esc put the list back');
  assert.deepStrictEqual(await conds(), [], 'Esc added nothing');
  await page.key('ArrowDown');
  const want = await value();
  assert.ok(want, 'an arrow moved it again');
  await page.key('Enter');
  await page.waitFor(`(() => { const p = JSON.parse(document.body.dataset.probe || "null"); const r = p && p.fight.rows.find((x) => x.conds.includes(${JSON.stringify(want)})); return r && p.saved === "Saved" && p.pending === 0; })()`, 5000);
  assert.deepStrictEqual(await conds(), [want], 'Enter added the status shown, once');
  // Tab away from a list arrowed to a status adds it, and focus lands on the next control, not the page
  await page.key('ArrowDown');
  const next = await value();
  assert.ok(next, 'an arrow moved it again');
  await page.key('Tab');
  await page.waitFor(`(() => { const p = JSON.parse(document.body.dataset.probe || "null"); const r = p && p.fight.rows.find((x) => x.conds.includes(${JSON.stringify(next)})); return r && p.saved === "Saved" && p.pending === 0; })()`, 5000);
  assert.deepStrictEqual(await conds(), [want, next], 'Tab added the status shown');
  assert.strictEqual(await page.evaluate('document.activeElement !== document.body && document.activeElement !== null'), true, 'focus is on a control after the Tab');
}

module.exports = { sane, stageSane, where, picked, landing, arrowStatus };
