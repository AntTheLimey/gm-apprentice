'use strict';
// The Stage's fight adapter (stage-fight-host.js) against the fight code it hosts (Stage fight plan, Task 8). gm-fight.js
// and gm-tohit.js read `window.RunSheetPage` as `RP`; on the Stage the adapter defines it. A member either file reads
// that the adapter does not define would break the Stage silently (an undefined call deep in a click), so this test reads
// both files for every `RP.<name>` and every name taken from RP by destructuring, and runs the adapter in a bare
// browser-like sandbox to list what it defines. Each one read must be there, but for the ones gm-fight.js only calls
// behind a check that they exist (placeCrew: Fight here on /'s place, which the Stage never draws).
const { describe, it } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const WEB = path.join(__dirname, '..', 'lib', 'run-sheet', 'web');
const read = (f) => fs.readFileSync(path.join(WEB, f), 'utf8');
// gm-fight.js calls these only as `if (... && RP.x) RP.x()`: the adapter leaves them out on purpose
const OPTIONAL = { placeCrew: /&& RP\.placeCrew\) RP\.placeCrew\(\)/ };

function used(src) {
  const names = new Set(Array.from(src.matchAll(/\bRP\.([A-Za-z_$][\w$]*)/g), (m) => m[1]));
  for (const m of src.matchAll(/const\s*\{([^}]*)\}\s*=\s*RP\b/g)) for (const n of m[1].split(',')) if (n.trim()) names.add(n.split(':')[0].trim());
  return names;
}

// The adapter run in a sandbox with just enough of a page: what it puts on window.RunSheetPage.
function adapterMembers() {
  const el = () => ({ classList: { toggle() {}, contains: () => false, add() {}, remove() {} }, style: { setProperty() {}, removeProperty() {} }, addEventListener() {}, querySelectorAll: () => [], hidden: true });
  const window = {
    StagePage: { esc: (s) => String(s), parts: [], render() {}, model: () => ({}), state: () => ({}), derived: () => ({ beats: [] }) },
    RunSheetState: { armClick: () => ({ armed: null, fire: false }) },
    RunSheetShow: {},
    RunSheetPageCommon: require(path.join(WEB, 'page-common.js')),
    // the divider's listeners are the page's document's: none in this sandbox
    RunSheetFightFrame: { ...require(path.join(WEB, 'fight-frame.js')), bindOrderSplit() {} },
    RunSheetSideColours: require(path.join(WEB, 'side-colours.js')),
    RunSheetFightMath: {},
    StageLayout: { getPart: () => null, setPart() {}, probe: () => ({}) },
    addEventListener() {},
    innerWidth: 1449,
  };
  const document = { addEventListener() {}, querySelector: () => el(), querySelectorAll: () => [], getElementById: () => null, head: { appendChild() {} }, createElement: el };
  vm.runInNewContext(read('stage-fight-host.js'), { window, document, CSS: { escape: (s) => s }, getComputedStyle: () => ({ getPropertyValue: () => '' }), setTimeout });
  assert.ok(window.RunSheetPage, 'the adapter defined window.RunSheetPage');
  return window.RunSheetPage;
}

describe('the Stage\'s fight adapter defines what the fight code reads', () => {
  const RP = adapterMembers();
  for (const file of ['gm-fight.js', 'gm-tohit.js']) {
    it(`every RunSheetPage member ${file} reads is the adapter's`, () => {
      const src = read(file);
      const names = used(src);
      assert.ok(names.size > (file === 'gm-fight.js' ? 25 : 3), `${file}: ${[...names].join(' ')}`);
      const missing = [...names].filter((n) => !(n in RP) && !OPTIONAL[n]);
      assert.deepStrictEqual(missing, [], `${file} reads RunSheetPage.${missing.join(', .')}, which the Stage's adapter does not define`);
      for (const n of [...names].filter((x) => OPTIONAL[x] && !(x in RP))) {
        const calls = src.split(`RP.${n}`).length - 1;
        const guarded = (src.match(new RegExp(OPTIONAL[n].source, 'g')) || []).length * 2;
        assert.strictEqual(guarded, calls, `${file}: every RP.${n} is behind a check that it is there`);
      }
    });
  }

  it('the members the Stage shares with / are the shared modules\' own, bound to the Stage', () => {
    const PC = require(path.join(WEB, 'page-common.js'));
    assert.strictEqual(RP.ptAltHTML, PC.ptAltHTML);
    assert.strictEqual(RP.PT_TITLE, PC.PT_TITLE);
    for (const n of ['link', 'face', 'nameOf', 'unmaskOf', 'isUnmasked', 'armBtn', 'armed', 'cueHTML', 'groups', 'groupLabel', 'focusedPcGroup', 'paneTop', 'layoutProbe', 'render', 'focusTo']) {
      assert.strictEqual(typeof RP[n], 'function', n);
    }
    assert.strictEqual(RP.layout.pv, true, 'no "Players\' screen ▸" on the Stage: its top bar has Preview');
    assert.strictEqual(RP.reveal(), false, 'the Stage has no one-section mode');
  });

  it('a test of the guard itself: a member the adapter lacks is named', () => {
    const names = used('const { esc, nope } = RP; RP.dispatch(); RP.alsoNope();');
    assert.deepStrictEqual([...names].filter((n) => !(n in RP)).sort(), ['alsoNope', 'nope']);
  });
});

describe('stage.html loads the fight in the order the adapter needs', () => {
  it('the shared modules, then stage-main.js, then the adapter, then gm-fight.js and the to-hit; fight.css after stage.css', () => {
    const html = read('stage.html');
    const at = (s) => { const i = html.indexOf(s); assert.ok(i >= 0, `stage.html has ${s}`); return i; };
    const order = ['/web/state.js', '/web/side-colours.js', '/web/page-common.js', '/web/redraw.js', '/web/fight-frame.js', '/web/stage-main.js',
      '/players/status-icons.js', '/web/stage-fight-host.js', '/web/gm-fight.js', '/tohit/gurps-tohit.js', '/web/gm-tohit.js', '/web/stage-fight.js'];
    for (let i = 1; i < order.length; i++) assert.ok(at(`src="${order[i - 1]}"`) < at(`src="${order[i]}"`), `${order[i - 1]} before ${order[i]}`);
    assert.ok(at('href="/web/page-base.css"') < at('href="/web/stage.css"') && at('href="/web/stage.css"') < at('href="/web/fight.css"'), 'page-base.css, stage.css, fight.css');
    assert.ok(at('href="/web/fight.css"') < at('href="/tohit/tohit.css"'));
    assert.ok(!html.includes('/web/gm.css'), 'the Stage never loads gm.css');
    for (const id of ['fightHost', 'fightPane', 'fightTop', 'tohitDlg']) assert.match(html, new RegExp(`id="${id}"`), id);
    assert.match(html, /class="fhost app part-side rsbase" id="fightHost"/, 'the fight\'s host carries fight.css\'s and page-base.css\'s scopes');
  });
});
