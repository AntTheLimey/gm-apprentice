'use strict';
// One section at a time (#918) in a real browser, on the Plan fixture (test/fixtures/run-sheet-app) and the no-Plan
// record fixture (test/fixtures/run-sheet-record), against the real server. Real input only: a held mouse press, key
// events and Input.insertText (helpers/cdp.js), never dispatchEvent or .click(). What is checked: the rail's box turns
// the vault setting on and the middle holds one section; the rail picks another and marks it; a beat or a card link
// shows its section; End of night and a Find still work; a reload keeps the section; one column keeps the long scroll;
// a fight's Whole run sheet shows the section picked; the box off brings the long scroll back.
const { describe, it, after } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const YAML = require('yaml');
const { createTableServer, listenLocal } = require('../lib/run-sheet/server');
const { listSessions, pickSession, stateFileFor } = require('../lib/run-sheet/sessions');
const { browserSkip } = require('./helpers/browser');
const { withPage } = require('./helpers/cdp');
const { copyRecordFixture } = require('./helpers/record-fixture');
const { removeFixture } = require('./helpers/systems-fixture');

const PROBE = 'JSON.parse(document.body.dataset.probe || "null")';
const FIXTURE = path.join(__dirname, 'fixtures', 'run-sheet-app');
const PARTY = ['Characters/PCs/Ada Moss.md', 'Characters/PCs/Ben Hart.md'];
const OPENED = new Date(2026, 10, 29, 20, 15);

// each copy with its own way out: a Plan copy is its own temp folder; a record copy sits in one (removeFixture)
const made = [];
const servers = [];
after(async () => {
  for (const s of servers) await s.close();
  for (const gone of made) gone();
});

// On by default since #952: these checks start from off, so the vault says so first, unless `asIs` leaves it unset.
function sayOff(vault) {
  const file = path.join(vault, '_meta', 'vault-config.yaml');
  const doc = fs.existsSync(file) ? (YAML.parse(fs.readFileSync(file, 'utf8')) || {}) : {};
  doc.vault = { ...(doc.vault || {}), run_sheet: { ...((doc.vault || {}).run_sheet || {}), one_section: false } };
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, YAML.stringify(doc));
}

async function startPlan({ asIs = false } = {}) {
  const vault = fs.mkdtempSync(path.join(os.tmpdir(), 'rs-onesec-'));
  made.push(() => fs.rmSync(vault, { recursive: true, force: true }));
  fs.cpSync(FIXTURE, vault, { recursive: true });
  if (!asIs) sayOff(vault);
  const picked = pickSession(listSessions(vault), 'Session 02 - The Test', vault);
  assert.ok(picked.session, picked.error);
  const t = createTableServer({ vaultPath: vault, session: picked.session, party: PARTY, deps: { delayMs: 50, log: () => {} } });
  const port = await listenLocal(t.server, 0);
  servers.push(t);
  const base = `http://127.0.0.1:${port}/`;
  const model = (await (await fetch(`${base}api/model`)).json()).model;
  return { ...t, vault, base, model };
}

async function startRec() {
  const vault = copyRecordFixture();
  made.push(() => removeFixture(vault));
  sayOff(vault);
  const session = pickSession(listSessions(vault), null, vault).session;
  assert.ok(session && session.fromRecord, 'the record gives Session 15');
  const { file, stateId } = stateFileFor(vault, session);
  const filed = [];
  const t = createTableServer({ vaultPath: vault, session, stateFile: file, stateId,
    fileLog: { cmd: ['gma', 'table-file', 'VAULT', '--number', '15', '--chapter', 'Chapter 3'], takesTitle: true },
    deps: { delayMs: 50, log: () => {}, now: () => OPENED, runFileLog: async (cmd) => { filed.push(cmd); return { ok: false, out: '' }; } } });
  const port = await listenLocal(t.server, 0);
  servers.push(t);
  return { ...t, vault, filed, base: `http://127.0.0.1:${port}/` };
}

const probe = (page) => page.evaluate(PROBE);
const until = (page, test, ms) => page.waitFor(`(() => { const p = ${PROBE}; return p && (${test}) && p; })()`, ms);
const settledPlan = (page) => until(page, 'p.beats > 0 && p.saved === "Saved" && p.pending === 0');
const settledRec = (page) => until(page, 'p.saved === "Saved" && p.pending === 0 && document.getElementById("where")');
// the sections the middle shows, in order
const shown = (page) => page.evaluate(`Array.from(document.querySelectorAll('#sheet > section.s'), (x) => (getComputedStyle(x).display === 'none' ? null : x.id)).filter(Boolean)`);
const all = (page) => page.evaluate(`Array.from(document.querySelectorAll('#sheet > section.s'), (x) => x.id)`);
const marked = (page) => page.evaluate(`Array.from(document.querySelectorAll('#rail a[aria-current="true"]'), (a) => a.dataset.go)`);
const vaultSays = (vault) => ((YAML.parse(fs.readFileSync(path.join(vault, '_meta', 'vault-config.yaml'), 'utf8')).vault || {}).run_sheet || {}).one_section;
// an element's top within the window, below the sticky header
const inWindow = (page, sel) => page.evaluate(`(() => { const e = document.querySelector(${JSON.stringify(sel)}); if (!e) return false;
  const head = (document.getElementById('top') || { getBoundingClientRect: () => ({ bottom: 0 }) }).getBoundingClientRect().bottom;
  const r = e.getBoundingClientRect(); return getComputedStyle(e).display !== 'none' && r.height > 0 && r.top >= head - 1 && r.top < innerHeight; })()`);
// a rail link, by real input, then the section it shows
async function pick(page, go, section) {
  await page.click(`#rail a[data-go="${go}"]`);
  await until(page, `p.section === ${JSON.stringify(section)}`);
  assert.deepStrictEqual(await shown(page), [section], `only ${section} after the rail's ${go}`);
}

describe('one section at a time in a browser', { skip: browserSkip() }, () => {
  // #952: a vault that never set it gets one section at a time
  it('on by default: a vault with no setting shows one section', async () => {
    const was = process.env.GMA_ONE_SECTION_DEFAULT;
    process.env.GMA_ONE_SECTION_DEFAULT = 'on';
    try {
      const run = await startPlan({ asIs: true });
      await withPage({ width: 1449, height: 762 }, async (page) => {
        await page.goto(`${run.base}?probe=1`);
        await settledPlan(page);
        assert.strictEqual((await probe(page)).oneSection, true);
        assert.strictEqual((await shown(page)).length, 1);
        assert.strictEqual(await page.evaluate('document.getElementById("oneSec").checked'), true);
      });
    } finally { process.env.GMA_ONE_SECTION_DEFAULT = was; }
  });

  it('the Plan sheet: on, the rail picks, a beat, End of night, Find, a reload, one column, off', async () => {
    const run = await startPlan();
    await withPage({ width: 1449, height: 762 }, async (page) => {
      await page.goto(`${run.base}?probe=1`);
      await settledPlan(page);
      const every = await all(page);
      assert.ok(every.length >= 8, `the sheet's sections: ${every}`);
      // off, as the vault says: the long scroll, nothing marked, the box unticked
      assert.strictEqual((await probe(page)).oneSection, false);
      assert.deepStrictEqual(await shown(page), every);
      assert.deepStrictEqual(await marked(page), []);
      assert.strictEqual(await page.evaluate('document.getElementById("oneSec").checked'), false);

      // on: the vault holds it, and the middle holds the section the GM was reading (the first, at the top)
      await page.click('#oneSec');
      const on = await until(page, 'p.oneSection === true');
      assert.strictEqual(vaultSays(run.vault), true);
      assert.deepStrictEqual(await shown(page), [every[0]]);
      assert.strictEqual(on.section, every[0]);
      assert.deepStrictEqual(await marked(page), every[0] === 'brief' ? ['brief'] : [every[0]]);
      // every section has its rail link now, the Brief too when there is one
      const links = await page.evaluate('Array.from(document.querySelectorAll("#rail a[data-go]"), (a) => a.dataset.go).filter((g) => !g.startsWith("beat:"))');
      for (const id of every) assert.ok(links.includes(id), `the rail links ${id}: ${links}`);

      // the rail picks another, and marks it
      await pick(page, 'people', 'people');
      assert.deepStrictEqual(await marked(page), ['people']);
      await pick(page, 'end', 'end');
      // a beat's link shows The run, at that beat; the header's jot names it
      const last = run.model.beats.filter((b) => !b.contingency).pop();
      await page.click(`#rail a[data-go="beat:${last.key}"]`);
      await until(page, 'p.section === "run"');
      assert.deepStrictEqual(await shown(page), ['run']);
      assert.ok(await inWindow(page, `[id="beat:${last.key}"]`), 'the beat jumped to is in the window');
      assert.strictEqual(await page.evaluate('document.getElementById("hjot").placeholder'), `Jot (J) → ${last.title}`);
      // the header's End of night shows its section
      await page.click('#endBtn');
      await until(page, 'p.section === "end"');
      assert.deepStrictEqual(await shown(page), ['end']);
      // the keyboard: a rail link and Enter
      await page.evaluate('document.querySelector(\'#rail a[data-go="pcs"]\').focus()');
      await page.key('Enter');
      await until(page, 'p.section === "pcs"');
      assert.deepStrictEqual(await shown(page), ['pcs']);

      // Find ("/", typed words, Enter) opens the note in the drawer, the section shown stays
      await page.key('/');
      await page.waitFor('document.activeElement && document.activeElement.id === "find"');
      await page.type('Garrick');
      await page.key('Enter');
      await page.waitFor('document.querySelector("#drawer.open h2")');
      assert.match(await page.evaluate('document.querySelector("#drawer h2").textContent'), /Garrick Fell/);
      assert.deepStrictEqual(await shown(page), ['pcs']);
      await page.key('Escape');
      await page.waitFor('!document.getElementById("drawer").classList.contains("open")');

      // a reload keeps the setting and the section
      await pick(page, 'threads', 'threads');
      await page.reload();
      await settledPlan(page);
      assert.strictEqual((await probe(page)).section, 'threads');
      assert.deepStrictEqual(await shown(page), ['threads']);
      assert.deepStrictEqual(await marked(page), ['threads']);
      assert.strictEqual(await page.evaluate('document.getElementById("oneSec").checked'), true);
      assert.strictEqual(await page.evaluate('document.documentElement.scrollWidth <= window.innerWidth'), true, 'no sideways scroll');

      // one column has no rail to pick from: the long scroll, the setting still on
      await page.resize(1000, 762);
      await page.waitFor('getComputedStyle(document.getElementById("rail")).display === "none"');
      assert.deepStrictEqual(await shown(page), every);
      await page.resize(1449, 762);
      // the page's own resize handler puts the find box back under the rail's heading, moving what is below it
      await page.waitFor('getComputedStyle(document.getElementById("rail")).display !== "none" && Boolean(document.querySelector("#rail #find"))');
      await page.evaluate('new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))');
      assert.deepStrictEqual(await shown(page), ['threads']);

      // off: the long scroll is back, at the section that was shown, and the vault says so
      await page.click('#oneSec');
      await until(page, 'p.oneSection === false && p.section === null');
      assert.strictEqual(vaultSays(run.vault), false);
      assert.deepStrictEqual(await shown(page), every);
      assert.deepStrictEqual(await marked(page), []);
      assert.ok(await inWindow(page, '#threads'), 'Threads, the section that was shown, is in the window');
      assert.deepStrictEqual((await probe(page)).errors, []);
    });
  });

  it('turned on mid-page: the section across the window, not a sliver above it; a box typed in when another window turns it on keeps its section, words, focus and caret (#918 review)', async () => {
    const run = await startPlan();
    await withPage({ width: 1449, height: 762 }, async (page) => {
      await page.goto(`${run.base}?probe=1`);
      await settledPlan(page);
      // a section with a tall one after it; scrolled so only a 20 px sliver of the first is left under the header
      const pair = await page.evaluate(`(() => {
        const head = document.getElementById('top').getBoundingClientRect().bottom;
        const list = Array.from(document.querySelectorAll('#sheet > section.s[id]'));
        for (let i = 0; i + 1 < list.length; i++) {
          if (list[i + 1].getBoundingClientRect().height < innerHeight * 0.6) continue;
          scrollBy(0, list[i].getBoundingClientRect().bottom - head - 20);
          return [list[i].id, list[i + 1].id, Math.round(list[i].getBoundingClientRect().bottom - head)];
        }
        return null;
      })()`);
      assert.ok(pair, 'a section with a tall one after it');
      assert.ok(pair[2] > 0 && pair[2] <= 24, `a sliver of ${pair[0]} left: ${pair[2]} px`);
      await page.click('#oneSec');
      const on = await until(page, 'p.oneSection === true');
      assert.strictEqual(on.section, pair[1], `${pair[1]} shows, not the sliver of ${pair[0]}`);
      await page.click('#oneSec');
      await until(page, 'p.oneSection === false');

      // a text box low in the window, in a section below the one across the window's upper third
      const box = await page.evaluate(`(() => {
        const head = document.getElementById('top').getBoundingClientRect().bottom;
        const list = Array.from(document.querySelectorAll('#sheet > section.s[id]'));
        const boxes = Array.from(document.querySelectorAll('#sheet > section.s[id] input:not([type]), #sheet > section.s[id] input[type="text"]'));
        for (const b of boxes) {
          const own = b.closest('section.s[id]');
          if (own === list[0]) continue;
          b.id = b.id || 'probe-box';
          scrollBy(0, b.getBoundingClientRect().top - innerHeight * 0.85);
          const line = head + (innerHeight - head) / 3;
          const across = list.find((x) => { const r = x.getBoundingClientRect(); return r.top <= line && r.bottom > line; });
          if (across && across !== own) return { sel: '#' + CSS.escape(b.id), own: own.id, across: across.id };
          if (b.id === 'probe-box') b.removeAttribute('id');
        }
        return null;
      })()`);
      assert.ok(box, 'a box below the section across the window');
      await page.click(box.sel);
      await page.waitFor(`document.activeElement === document.querySelector(${JSON.stringify(box.sel)})`, 2000);
      await page.type('zq');
      const [typed, caret] = await page.evaluate(`(() => { const b = document.querySelector(${JSON.stringify(box.sel)}); return [b.value, b.selectionStart]; })()`);
      assert.ok(typed.includes('zq'), typed);
      // another window turns it on
      const r = await fetch(`${run.base}api/settings/one-section`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ on: true }) });
      assert.strictEqual(r.status, 200);
      const now = await until(page, 'p.oneSection === true');
      assert.strictEqual(now.section, box.own, `the box's own ${box.own} shows, not ${box.across}`);
      const after = await page.evaluate(`(() => { const a = document.activeElement; const r = a && a.getBoundingClientRect(); return { tag: a && a.tagName, value: a && a.value, caret: a && a.selectionStart, drawn: Boolean(r && r.height > 0) }; })()`);
      assert.deepStrictEqual([after.tag, after.value, after.caret, after.drawn], ['INPUT', typed, caret, true], JSON.stringify(after));
    });
  });

  it('a window that was cut off when the setting changed picks it up on reconnecting (#941 review)', async () => {
    const run = await startPlan();
    const port = Number(new URL(run.base).port);
    await withPage({ width: 1449, height: 762 }, async (page) => {
      await page.goto(`${run.base}?probe=1`);
      await settledPlan(page);
      assert.strictEqual((await probe(page)).oneSection, false);
      // the server goes; meanwhile the vault's setting changes with no event to tell this page
      await run.close();
      const cfg = path.join(run.vault, '_meta', 'vault-config.yaml');
      const doc = YAML.parse(fs.readFileSync(cfg, 'utf8'));
      doc.vault = { ...(doc.vault || {}), run_sheet: { ...((doc.vault || {}).run_sheet || {}), one_section: true } };
      fs.writeFileSync(cfg, YAML.stringify(doc));
      // back on the same port: the page reconnects and reads the setting again
      const picked = pickSession(listSessions(run.vault), 'Session 02 - The Test', run.vault);
      const t = createTableServer({ vaultPath: run.vault, session: picked.session, party: PARTY, deps: { delayMs: 50, log: () => {} } });
      await listenLocal(t.server, port);
      servers.push(t);
      const now = await until(page, 'p.oneSection === true', 20000);
      assert.deepStrictEqual(await shown(page), [now.section]);
    });
  });

  it('the Plan sheet in a fight: the rail opens the Whole run sheet at the section picked', async () => {
    const run = await startPlan();
    await withPage({ width: 1449, height: 762 }, async (page) => {
      await page.goto(`${run.base}?probe=1`);
      await settledPlan(page);
      await page.click('#oneSec');
      await until(page, 'p.oneSection === true');
      const b = run.model.beats[0];
      await pick(page, `beat:${b.key}`, 'run');
      await page.click(`[id="beat:${b.key}"] [data-fight]`);
      await page.waitFor('document.querySelector("#sheet > .rbar")');
      // the cut: no sections, nothing hidden
      assert.deepStrictEqual(await shown(page), []);
      // the rail open beside the fight, People: the whole sheet, People only
      if (await page.evaluate('getComputedStyle(document.getElementById("railFold")).display === "none"')) await page.click('#railOpen');
      await page.click('#rail a[data-go="people"]');
      await until(page, 'p.section === "people"');
      assert.deepStrictEqual(await shown(page), ['people']);
      assert.ok(await page.evaluate('Boolean(document.querySelector("#sheet > .rbar"))'), 'still the fight\'s pane');
      assert.deepStrictEqual((await probe(page)).errors, []);
    });
  });

  it('the no-Plan sheet: on, the rail picks a section and a card, Find, a reload, off', async () => {
    const run = await startRec();
    await withPage({ width: 1449, height: 762 }, async (page) => {
      await page.goto(`${run.base}?probe=1`);
      await settledRec(page);
      const every = await all(page);
      assert.deepStrictEqual(every.slice(0, 5), ['where', 'coming', 'scenes', 'background', 'last']);
      assert.deepStrictEqual(await shown(page), every);
      // the long scroll's rail is as it was: no links of its own for the scenes, Background or Last time
      const before = await page.evaluate('Array.from(document.querySelectorAll("#rail a[data-go]"), (a) => a.dataset.go)');
      for (const id of ['scenes', 'background', 'last']) assert.ok(!before.includes(id), `no ${id} link with the setting off`);

      await page.click('#oneSec');
      await until(page, 'p.oneSection === true && p.section === "where"');
      assert.deepStrictEqual(await shown(page), ['where']);
      assert.strictEqual(vaultSays(run.vault), true);
      // the title box above the sections stays
      assert.ok(await inWindow(page, '#rtitle'), 'the title box shows');
      // every section has its link
      await pick(page, 'scenes', 'scenes');
      await pick(page, 'background', 'background');
      await pick(page, 'last', 'last');
      await pick(page, 'handover', 'handover');
      // a card's link shows Possible scenes, at the card
      const card = await page.evaluate('document.querySelector(\'#rail a[data-go^="card:"]\').dataset.go');
      await page.click(`#rail a[data-go="${card}"]`);
      await until(page, 'p.section === "scenes"');
      assert.deepStrictEqual(await shown(page), ['scenes']);
      assert.ok(await inWindow(page, `[id="${card}"]`), 'the card is in the window');

      // Find opens The Salt Inn in the drawer
      await page.key('/');
      await page.waitFor('document.activeElement && document.activeElement.id === "find"');
      await page.type('Salt');
      await page.key('Enter');
      await page.waitFor('document.querySelector("#drawer.open h2")');
      assert.match(await page.evaluate('document.querySelector("#drawer h2").textContent'), /Salt Inn/);
      await page.key('Escape');

      // a reload keeps the section
      await pick(page, 'people', 'people');
      await page.reload();
      await settledRec(page);
      assert.strictEqual((await probe(page)).section, 'people');
      assert.deepStrictEqual(await shown(page), ['people']);

      // off: the long scroll, and the rail as it was
      await page.click('#oneSec');
      await until(page, 'p.oneSection === false');
      assert.strictEqual(vaultSays(run.vault), false);
      assert.deepStrictEqual(await shown(page), every);
      assert.deepStrictEqual(await page.evaluate('Array.from(document.querySelectorAll("#rail a[data-go]"), (a) => a.dataset.go)'), before);
      // a look files nothing (#855)
      assert.deepStrictEqual(run.filed, []);
      assert.deepStrictEqual((await probe(page)).errors, []);
    });
  });
});
