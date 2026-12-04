'use strict';
// The no-Plan run sheet's GM page (plan Task 8) in a real browser, against the real server on the record fixture
// (test/fixtures/run-sheet-record: Sessions 13 and 14 wrapped up, Session 15 not in the vault yet). Real input only:
// a held mouse press, key events and Input.insertText (helpers/cdp.js), never dispatchEvent or .click(). Every test runs
// at 1449, 1280 and 1100 wide, 762 high. The filing (`gma table-file`) is faked through deps.runFileLog, as the server
// tests fake it. What is checked: where the crew is, Move them and Fight here on the first screen (audit P1, P6); the
// rail in the page's order, again after a move (P2, P5); Move them re-ranking the cards; Fight here ticking the crew in
// once and never an empty chip (P7); the title box before and after the filing (D2, D8); nothing new on the players'
// screen; and no sideways scroll.
const { describe, it, after } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const { createTableServer, listenLocal } = require('../lib/run-sheet/server');
const { rowBoxOn } = require('./helpers/row-damage-box');
const { listSessions, pickSession, stateFileFor } = require('../lib/run-sheet/sessions');
const { browserSkip } = require('./helpers/browser');
const { withPage } = require('./helpers/cdp');
const { copyRecordFixture } = require('./helpers/record-fixture');
const { removeFixture } = require('./helpers/systems-fixture');

const PROBE = 'JSON.parse(document.body.dataset.probe || "null")';
const WIDTHS = [1449, 1280, 1100];
const HEIGHT = 762;
const SHOTS = path.join(__dirname, '..', '..', '..', 'tests', 'proof-runs', 'run-sheet-no-plan', 'shots');
const S15 = 'Chapters/Chapter 3/Sessions/Session 15';
const SALT = 'Locations/The Salt Inn.md';
const FESTIVAL = 'Locations/Harbour Festival Grounds.md';
const CMD = ['gma', 'table-file', 'VAULT', '--number', '15', '--chapter', 'Chapter 3'];
// the night the sheet opens, in local time (D3)
const OPENED = new Date(2026, 10, 29, 20, 15);
// Words of the fixture's cards, Coming up, Background and Last time: none may reach the players' screen.
const SECRET_WORDS = ['swears she never paid', 'hides the crew', 'slipping the crew notes', 'does with the page', 'learns of the scuffle',
  'Lamplighters Guild hall', 'arguing over', 'heard all of it', 'port evidence', 'blame the crew', "chandler's safe", 'lamp oil',
  'Festival schedule', 'opens at dusk', 'lamplighters starts at midnight', 'Unsigned notes', 'Possible scenes', 'Coming up'];

const made = [];
const servers = [];
after(async () => {
  for (const s of servers) await s.close();
  for (const d of made) removeFixture(d);
});

// Stands in for `gma table-file`: the index and its empty Table Log, the index's CREATED row first (the server tests' own).
function tableFiler(vault, { delayMs = 0 } = {}) {
  const calls = [];
  const runFileLog = async (cmd) => {
    calls.push(cmd);
    if (delayMs) await new Promise((r) => setTimeout(r, delayMs));
    const a = cmd.find((x) => x.startsWith('--title='));
    const stem = `Session 15 - ${a ? a.slice('--title='.length) : 'untitled'}`;
    const idx = `${S15}/${stem}.md`;
    const log = `${S15}/${stem} - Table Log.md`;
    fs.mkdirSync(path.join(vault, S15), { recursive: true });
    fs.writeFileSync(path.join(vault, idx), `---\ntype: session\nsession_number: 15\nchapter: "[[Chapter 3]]"\nplay_date: "${cmd[cmd.indexOf('--play-date') + 1]}"\nstatus: planned\ndocuments:\n  plan: null\n  table_log: "[[${stem} - Table Log]]"\n  wrap_up: null\n---\n\n# ${stem}\n`);
    fs.writeFileSync(path.join(vault, log), `---\ntype: session-table-log\nsession: "[[${stem}]]"\ncreated_by: run-sheet\n---\n\n# ${stem} - Table Log\n\n## Log\n`);
    return { ok: true, out: `CREATED\t${idx}\t\tsession template\nCREATED\t${log}\t\tthe Table Log's 18 sections, empty\n` };
  };
  return { calls, runFileLog };
}

// Every note under `dir`, its text passed through `fn` (the file's own line ends kept).
function rewriteAll(dir, fn) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const f = path.join(dir, e.name);
    if (e.isDirectory()) rewriteAll(f, fn);
    else if (e.name.endsWith('.md')) fs.writeFileSync(f, fn(fs.readFileSync(f, 'utf8')));
  }
}

async function startRec({ crlf = false, prepped = null, noPlace = false, underscored = false, pcOnly = false, fileDelayMs = 0, threads = false, handouts = false } = {}) {
  const vault = copyRecordFixture({ crlf });
  made.push(vault);
  // a test here types into a row's damage box (#916: a setting, off unless set)
  rowBoxOn(vault);
  // #919: two handouts, one with a picture
  if (handouts) {
    fs.mkdirSync(path.join(vault, 'Documents'), { recursive: true });
    fs.mkdirSync(path.join(vault, '_attachments'), { recursive: true });
    fs.copyFileSync(path.join(__dirname, 'fixtures', 'run-sheet-players', '_attachments', 'gate-map.png'), path.join(vault, '_attachments', 'torn-letter.png'));
    fs.writeFileSync(path.join(vault, 'Documents/Torn Letter.md'), '---\nname: Torn Letter\ntype: document\ndoc_type: letter\nportrait: "[[torn-letter.png]]"\n---\n\nA letter, torn.\n');
    fs.writeFileSync(path.join(vault, 'Documents/Ship Manifest.md'), '---\nname: Ship Manifest\ntype: document\ndoc_type: contract\n---\n\nA list of cargo.\n');
    // and a map, so Hand over holds both lists (#932 review: one no-panel note, not the Plan's as well)
    fs.writeFileSync(path.join(vault, 'Documents/Harbour Map.md'), '---\nname: Harbour Map\ntype: document\ndoc_type: map\nportrait: "[[torn-letter.png]]"\n---\n\nThe harbour.\n');
  }
  // Task 11b, F11: a vault whose notes are named by their stems with `_` (Canticle's shape): Mirren's PC note is
  // Mirren_Fell, with no name of its own, and a follow-up links an NPC note Ottilie_Marsh
  if (underscored) {
    fs.renameSync(path.join(vault, 'Characters/PCs/Mirren Fell.md'), path.join(vault, 'Characters/PCs/Mirren_Fell.md'));
    rewriteAll(vault, (t) => t.split('Mirren Fell').join('Mirren_Fell'));
    fs.writeFileSync(path.join(vault, 'Characters/NPCs/Ottilie_Marsh.md'), '---\ntype: npc\n---\n\nA bell-ringer.\n');
    const w = path.join(vault, 'Chapters/Chapter 3/Sessions/Session 14/Session 14 - Ledger - Wrap-Up.md');
    const t = fs.readFileSync(w, 'utf8');
    const nl = t.includes('\r\n') ? '\r\n' : '\n';
    fs.writeFileSync(w, t.replace(`- **Unsigned notes:** someone keeps slipping the crew notes with no name on them.${nl}`,
      `- **[[Ottilie_Marsh]]** rings the bell at odd hours.${nl}`));
  }
  // a record that names no place for the crew: the World State's Location and Pell's note's are left empty
  if (noPlace) {
    const blank = (rel, from, to) => {
      const f = path.join(vault, rel);
      const t = fs.readFileSync(f, 'utf8');
      assert.ok(t.includes(from), `${rel} holds ${from}`);
      fs.writeFileSync(f, t.replace(from, to));
    };
    blank('Chapters/Chapter 3/Sessions/Session 14/Session 14 - Ledger - Wrap-Up.md', '**Location:** [[The Salt Inn]]', '**Location:**');
    blank('Characters/PCs/Pell Rowan.md', '**Location:** [[The Salt Inn]]', '**Location:**');
    // Changed on purpose (Task 11b, F8): the Handoff's first place now places the crew too, so it goes as well
    blank('Chapters/Chapter 3/Sessions/Session 14/Session 14 - Ledger - Wrap-Up.md', 'The crew sits in [[The Salt Inn]]', 'The crew sits in the inn');
  }
  // Task 11b, F8: a record that says nothing of where the crew is (no Location, no place in the Handoff): only Pell's
  // PC note places them
  if (pcOnly) {
    const w = path.join(vault, 'Chapters/Chapter 3/Sessions/Session 14/Session 14 - Ledger - Wrap-Up.md');
    const t = fs.readFileSync(w, 'utf8');
    assert.ok(t.includes('**Location:** [[The Salt Inn]]') && t.includes('The crew sits in [[The Salt Inn]]'));
    fs.writeFileSync(w, t.replace('**Location:** [[The Salt Inn]]', '**Location:**').replace('The crew sits in [[The Salt Inn]]', 'The crew sits in the inn'));
  }
  // session-prep filed Session 15's index (no Plan, no Table Log): the sheet opens it, named
  if (prepped) {
    fs.mkdirSync(path.join(vault, S15), { recursive: true });
    fs.writeFileSync(path.join(vault, S15, `${prepped}.md`), `---\ntype: session\nsession_number: 15\nchapter: "[[Chapter 3]]"\nstatus: planned\ndocuments:\n  plan: null\n  table_log: null\n  wrap_up: null\n---\n\n# ${prepped}\n`);
  }
  const session = pickSession(listSessions(vault), null, vault).session;
  assert.ok(session && session.fromRecord, 'the record gives Session 15');
  const { file, stateId } = stateFileFor(vault, session);
  const filer = tableFiler(vault, { delayMs: fileDelayMs });
  // #919: the threads command's answer pasted from a real run on the Dead Air test vault
  const real = threads ? fs.readFileSync(path.join(__dirname, 'fixtures', 'threads', 'dead-air-threads.json'), 'utf8') : null;
  const t = createTableServer({ vaultPath: vault, session, stateFile: file, stateId, fileLog: prepped ? ['gma', 'table-log-new'] : { cmd: CMD, takesTitle: true },
    ...(threads ? { threadsCmd: ['gma', 'session-context', vault, '--threads', '--json'] } : {}),
    deps: { delayMs: 50, log: () => {}, now: () => OPENED, runFileLog: filer.runFileLog, ...(threads ? { runThreads: async () => ({ ok: true, out: real }) } : {}) } });
  const port = await listenLocal(t.server, 0);
  servers.push(t);
  return { ...t, vault, port, filer, base: `http://127.0.0.1:${port}/` };
}
const api = async (run, url) => (await fetch(`${run.base.slice(0, -1)}${url}`)).json();
const stateOf = async (run) => (await api(run, '/api/state')).state;
const probe = (page) => page.evaluate(PROBE);
const settled = (page) => page.waitFor(`(() => { const p = ${PROBE}; return p && p.saved === 'Saved' && p.pending === 0 && document.getElementById('where') && p; })()`);

// An element wholly in the window (both edges, both ways) and the thing under its centre is itself.
const inView = (page, sel) => page.evaluate(`(() => { const e = document.querySelector(${JSON.stringify(sel)}); if (!e) return { found: false };
  const r = e.getBoundingClientRect(); const top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
  return { found: true, left: r.left, right: r.right, top: r.top, bottom: r.bottom,
    whole: r.left >= 0 && r.top >= 0 && r.right <= innerWidth && r.bottom <= innerHeight && r.width > 0 && r.height > 0,
    hit: Boolean(top) && (top === e || e.contains(top)) }; })()`);
const noSideways = (page) => page.evaluate('document.documentElement.scrollWidth <= window.innerWidth');
// The rail's links in order, and whether their targets stand in the same order down the page.
const railNames = (page) => page.evaluate('Array.from(document.querySelectorAll("#rail a[data-go]"), (a) => a.textContent.trim())');
const railInPageOrder = (page) => page.evaluate(`(() => { const ids = Array.from(document.querySelectorAll('#rail a[data-go]'), (a) => a.dataset.go);
  const els = ids.map((id) => document.getElementById(id)); if (els.some((e) => !e)) return { ok: false, missing: ids.filter((id, i) => !els[i]) };
  for (let i = 1; i < els.length; i++) if (!(els[i - 1].compareDocumentPosition(els[i]) & Node.DOCUMENT_POSITION_FOLLOWING)) return { ok: false, at: ids[i] };
  return { ok: true }; })()`);
const cardTitles = (page, group) => page.evaluate(`Array.from(document.querySelectorAll('#scenes [data-cards="${group}"] .card h3'), (h) => h.textContent.trim())`);

const BEFORE_MOVE = ['Where they are', 'Coming up', 'Odalys Venn', 'Harl Brannock', 'Unsigned notes: someone keeps slipping', 'Corvin Tash',
  'Places', 'People', 'Threads', 'Handouts', 'The PCs', 'End of the night'];
const AFTER_MOVE = ['Where they are', 'Coming up', 'Unsigned notes: someone keeps slipping', 'Corvin Tash', 'Places', 'People', 'Threads', 'Handouts', 'The PCs', 'End of the night'];

describe('the no-Plan page in a browser', { skip: browserSkip() }, () => {
  for (const width of WIDTHS) {
    it(`the first screen holds where they are, Move them and Fight here (${width})`, async () => {
      const run = await startRec();
      await withPage({ width, height: HEIGHT }, async (page) => {
        await page.goto(`${run.base}?probe=1`);
        await settled(page);
        assert.strictEqual(await page.evaluate('window.scrollY'), 0);
        const head = await page.evaluate('document.querySelector("#rhead").textContent');
        assert.match(head, /Session 15, no Plan: built from Session 14's Wrap-Up/);
        const row = await page.evaluate('document.querySelector("#where .wrow").textContent');
        for (const n of ['Joss', 'Mirren', 'Pell', 'Yarrow']) assert.match(row, new RegExp(n));
        assert.match(row, /The Salt Inn/);
        for (const sel of ['#where .wrow .who', '#where .wrow .pchip:first-child', '#where .wrow .pchip:last-child', '#where .wrow [data-movebox]',
          `#where .wrow [data-fplace="${SALT}"]`, '#rtitle']) {
          const v = await inView(page, sel);
          assert.ok(v.found && v.whole && v.hit, `${sel} wholly on the first screen at ${width}: ${JSON.stringify(v)}`);
        }
        assert.strictEqual(await noSideways(page), true, 'no sideways scroll');
        // the title box: optional, with the date the sheet opened as its placeholder
        assert.strictEqual(await page.evaluate('document.getElementById("rtitle").placeholder'), '29 Nov 2026');
        assert.match(await page.evaluate('document.querySelector("label[for=rtitle]").textContent'), /Tonight's title \(optional\)/);
        assert.match(await page.evaluate('document.querySelector("#rleft").textContent'), /^Points to land and If-they need a Plan\.$/);
        // the Plan sheet's sections are not drawn (Hand over is the no-Plan one since #919: no Plan's handouts list)
        assert.strictEqual(await page.evaluate('Boolean(document.getElementById("run") || document.querySelector("#handover [data-hand], #handover .where-party"))'), false);
        // the players' preview, with nobody placed, says so without the Plan's word "beat"
        assert.match(await page.evaluate('document.getElementById("side").textContent'), /Nothing is on the players' screen: they see the campaign's name\. Place someone, or press Show on a place\./);
        // the party came from the last Wrap-Up, not tonight's
        assert.match(await page.evaluate('document.querySelector("#pcs").textContent'), /from the last Wrap-Up/);
        // no D&D word on a GURPS sheet
        const text = await page.evaluate('document.getElementById("sheet").textContent');
        assert.doesNotMatch(text, /\b(AC|Long rest|initiative|level \d)\b/);
        fs.mkdirSync(SHOTS, { recursive: true });
        await page.screenshot(path.join(SHOTS, `task-8-first-screen-${width}.png`));
        assert.deepStrictEqual((await probe(page)).errors, []);
      });
    });

    it(`the rail matches the page's order, and again after Move them (${width})`, async () => {
      const run = await startRec({ crlf: width === 1280 });
      await withPage({ width, height: HEIGHT }, async (page) => {
        await page.goto(`${run.base}?probe=1`);
        await settled(page);
        assert.deepStrictEqual(await railNames(page), BEFORE_MOVE);
        assert.deepStrictEqual(await railInPageOrder(page), { ok: true });
        // a rail card jumps to its card: out of view before, the press lands on the link, the page scrolls, the heading
        // is then wholly in view. A Here card and a Could-come card.
        const { model } = await api(run, '/api/model');
        const idOf = (t) => model.record.cards.find((c) => c.title === t).id;
        for (const t of ['Odalys Venn', 'Corvin Tash']) {
          const head = `[id="card:${idOf(t)}"] h3`;
          // a slow machine lands the wheel's scroll after the turn returns: wait for the top before measuring
          if (t === 'Corvin Tash') { await page.wheel(400, 400, -20000); await page.waitFor('window.scrollY === 0'); }
          const was = await inView(page, head);
          assert.ok(was.found && !was.whole, `${t}'s card is out of view before the jump: ${JSON.stringify(was)}`);
          const y0 = await page.evaluate('window.scrollY');
          const hit = await page.click(`#rail a[data-go="card:${idOf(t)}"]`);
          assert.ok(hit.inView && hit.hit, `the rail link takes the press: ${JSON.stringify(hit)}`);
          await page.waitFor(`window.scrollY !== ${y0}`);
          await page.sleep(100);
          const v = await inView(page, head);
          assert.ok(v.whole, `${t}'s heading is in view: ${JSON.stringify(v)}`);
          assert.strictEqual(await page.evaluate(`document.querySelector(${JSON.stringify(head)}).textContent`), t);
        }
        await page.wheel(400, 400, -20000);
        await page.waitFor('window.scrollY === 0');
        // Move them, by the keyboard, to the other city
        await page.click('#where .wrow input[data-movebox]');
        await page.type('Marrow');
        await page.waitFor('document.querySelector("#where [data-movepick]")');
        await page.key('Enter');
        await settled(page);
        await page.waitFor('/Marrow Market/.test(document.querySelector("#where .wrow").textContent)');
        assert.deepStrictEqual(await railNames(page), AFTER_MOVE);
        assert.deepStrictEqual(await railInPageOrder(page), { ok: true });
        assert.strictEqual(await noSideways(page), true);
        assert.deepStrictEqual((await probe(page)).errors, []);
      });
    });

    it(`Move them to the other city re-ranks: Here empties (${width})`, async () => {
      const run = await startRec();
      await withPage({ width, height: HEIGHT }, async (page) => {
        await page.goto(`${run.base}?probe=1`);
        await settled(page);
        assert.deepStrictEqual(await cardTitles(page, 'here'), ['Odalys Venn', 'Harl Brannock']);
        assert.deepStrictEqual(await cardTitles(page, 'could'), ['Unsigned notes: someone keeps slipping', 'Corvin Tash']);
        // every card names where its bullets came from
        assert.match(await page.evaluate('document.querySelector("#scenes .card").textContent'), /Unresolved Threads/);
        assert.deepStrictEqual(await page.evaluate('Array.from(document.querySelectorAll("#places .place a.lk"), (a) => a.textContent)'), ['The Salt Inn']);
        await page.click('#where .wrow input[data-movebox]');
        await page.type('Marrow Mar');
        await page.waitFor('document.querySelector("#where [data-movepick]")');
        await page.click('#where [data-movepick]');
        await settled(page);
        await page.waitFor('/Marrow Market/.test(document.querySelector("#where .wrow").textContent)');
        assert.deepStrictEqual(await cardTitles(page, 'here'), []);
        assert.match(await page.evaluate('document.querySelector("#scenes [data-cards=here]").textContent'), /Nothing on the record is here/);
        assert.deepStrictEqual(await cardTitles(page, 'elsewhere'), ['Odalys Venn', 'Harl Brannock']);
        assert.strictEqual(await page.evaluate('document.querySelector("#scenes details[data-cards=elsewhere]").open'), false, 'Elsewhere is folded');
        assert.deepStrictEqual(await page.evaluate('Array.from(document.querySelectorAll("#places .place a.lk"), (a) => a.textContent)'), ['Marrow Market']);
        const s = await stateOf(run);
        // all four PCs moved, not one (CodeRabbit #895)
        assert.deepStrictEqual(Object.keys(s.positions).sort(), ['Joss Harker', 'Mirren Fell', 'Pell Rowan', 'Yarrow Tide'].map((n) => `Characters/PCs/${n}.md`));
        assert.ok(Object.values(s.positions).every((p) => p && p.beat === 'pl-3b2cc69c'), JSON.stringify(s.positions));
        assert.deepStrictEqual((await probe(page)).errors, []);
      });
    });

    it(`Fight here at the Salt Inn ticks the crew in once (${width})`, async () => {
      const run = await startRec();
      await withPage({ width, height: HEIGHT }, async (page) => {
        await page.goto(`${run.base}?probe=1`);
        await settled(page);
        await page.click(`#where .wrow [data-fplace="${SALT}"]`);
        await page.waitFor(`(() => { const p = ${PROBE}; return p && p.fight && p.saved === 'Saved' && p.pending === 0 && p; })()`);
        await page.waitFor('document.querySelector("#side .fin .gchip")');
        const p = await probe(page);
        assert.deepStrictEqual(p.fight.rows.filter((r) => r.kind === 'pc').map((r) => r.in), [true, true, true, true], 'the four stand there');
        const chips = await page.evaluate('Array.from(document.querySelectorAll("#side .fin .gchip"), (c) => c.textContent)');
        assert.strictEqual(chips.length, 1, `one chip: ${chips.join(' | ')}`);
        assert.match(chips[0], /Joss, Mirren, Pell, Yarrow · The Salt Inn/);
        assert.deepStrictEqual(await page.evaluate('Array.from(document.querySelectorAll("#side [data-faddgroup]"), (b) => b.textContent)'), [], 'nobody left to add');
        const s = await stateOf(run);
        assert.ok(!s.events.some((l) => /\bmove/i.test(l.text || '')), `placing the crew where the record has them logs no move: ${JSON.stringify(s.events)}`);
        assert.deepStrictEqual((await probe(page)).errors, []);
      });
    });

    it(`Fight here away from the crew offers the crew once, with no empty chip (${width})`, async () => {
      const run = await startRec();
      await withPage({ width, height: HEIGHT }, async (page) => {
        await page.goto(`${run.base}?probe=1`);
        await settled(page);
        await page.click(`#coming .lead [data-fplace="${FESTIVAL}"]`);
        // the fight is saved before the next press: its place's own panel goes up first (#914), and the server's
        // redraw would land under the press (#852's rule)
        await page.waitFor(`(() => { const p = ${PROBE}; return p && p.fight && p.saved === 'Saved' && p.pending === 0 && p; })()`);
        await page.waitFor('document.querySelector("#side .fadd")');
        const p = await probe(page);
        assert.deepStrictEqual(p.fight.rows.filter((r) => r.kind === 'pc').map((r) => r.in), [false, false, false, false], 'nobody stands there');
        const adds = await page.evaluate('Array.from(document.querySelectorAll("#side [data-faddgroup]"), (b) => b.textContent)');
        assert.deepStrictEqual(adds, ['+ the crew at The Salt Inn']);
        const chips = await page.evaluate('Array.from(document.querySelectorAll("#side .fin .gchip"), (c) => c.textContent)');
        assert.ok(chips.every((c) => !c.startsWith('—')), `no empty chip: ${chips.join(' | ')}`);
        const hit = await page.click('#side [data-faddgroup]');
        assert.ok(hit.inView && hit.hit, `the crew's button takes the press: ${JSON.stringify(hit)}`);
        await page.waitFor(`(() => { const p = ${PROBE}; return p && p.fight && p.fight.rows.filter((r) => r.kind === 'pc' && r.in).length === 4 && p; })()`);
        const after = await page.evaluate('Array.from(document.querySelectorAll("#side .fin .gchip"), (c) => c.textContent)');
        assert.strictEqual(after.filter((c) => /Joss/.test(c)).length, 1, `the crew once: ${after.join(' | ')}`);
        assert.ok(after.every((c) => !c.startsWith('—')), `no empty chip: ${after.join(' | ')}`);
        assert.deepStrictEqual((await probe(page)).errors, []);
      });
    });

    it(`typing a title then a jot files under that title, and the box then says Filed as (${width})`, async () => {
      const run = await startRec();
      await withPage({ width, height: HEIGHT }, async (page) => {
        await page.goto(`${run.base}?probe=1`);
        await settled(page);
        // a title the vault can't use is named while the box holds it (D8)
        await page.click('#rtitle');
        await page.type('Lamp/Fair');
        await page.waitFor('/A title can\'t hold/.test(document.getElementById("rtbad").textContent)');
        assert.strictEqual(await page.evaluate('document.getElementById("rtbad").textContent'), 'A title can\'t hold \\ / : * ? " < > | # ^ [ ]');
        for (let i = 0; i < 'Lamp/Fair'.length; i++) await page.key('Backspace');
        await page.waitFor('document.getElementById("rtbad").textContent === ""');
        await page.type('The Lamp Fair');
        // the jot box, then a line and Enter
        await page.click('#hjot');
        await page.type('The crew lands at Dock Row.');
        await page.key('Enter');
        await page.waitFor('/Filed as: Session 15 - The Lamp Fair/.test((document.getElementById("rfiled") || {}).textContent || "")');
        assert.strictEqual(await page.evaluate('document.getElementById("rtitle")'), null, 'the box is gone once filed');
        assert.strictEqual(run.filer.calls.length, 1);
        assert.ok(run.filer.calls[0].includes('--title=The Lamp Fair'), JSON.stringify(run.filer.calls[0]));
        const v = await inView(page, '#rfiled');
        assert.ok(v.whole, JSON.stringify(v));
        assert.deepStrictEqual((await probe(page)).errors, []);
      });
    });

    // Review Focus 5 (fix round 1): a crew split across two places, then each group focused in turn. The cards, the
    // places and the rail re-rank around the focused group's place, and the rail keeps the page's order.
    it(`a split crew re-ranks around whichever group is focused (${width})`, async () => {
      const run = await startRec({ crlf: width === 1100 });
      const PELL = 'Characters/PCs/Pell Rowan.md';
      await withPage({ width, height: HEIGHT }, async (page) => {
        await page.goto(`${run.base}?probe=1`);
        await settled(page);
        // pick Pell, then Move them: Pell alone goes to Marrow Market
        await page.click(`#where [data-wpick="${PELL}"]`);
        await page.waitFor(`document.querySelector('#where [data-wpick="${PELL}"]').getAttribute('aria-pressed') === 'true'`);
        await page.click(`#where [data-wrow="__crew"] input[data-movebox]`);
        await page.type('Marrow');
        await page.waitFor('document.querySelector("#where [data-movepick]")');
        await page.key('Enter');
        await settled(page);
        await page.waitFor('document.querySelectorAll("#where .wrow").length === 2');
        const s = await stateOf(run);
        assert.deepStrictEqual(Object.keys(s.positions), [PELL], 'only Pell moved');
        const rows = await page.evaluate('Array.from(document.querySelectorAll("#where .wrow"), (r) => r.textContent)');
        assert.match(rows.find((r) => /Pell/.test(r)), /Marrow Market/);
        assert.match(rows.find((r) => /Joss/.test(r)), /The Salt Inn/);
        assert.ok(!/Pell/.test(rows.find((r) => /Joss/.test(r))), 'Pell left the crew\'s row');
        const marrow = async () => {
          assert.deepStrictEqual(await cardTitles(page, 'here'), []);
          assert.deepStrictEqual(await page.evaluate('Array.from(document.querySelectorAll("#places .place a.lk"), (a) => a.textContent)'), ['Marrow Market']);
          assert.deepStrictEqual(await railNames(page), AFTER_MOVE);
          assert.deepStrictEqual(await railInPageOrder(page), { ok: true });
        };
        const salt = async () => {
          assert.deepStrictEqual(await cardTitles(page, 'here'), ['Odalys Venn', 'Harl Brannock']);
          assert.deepStrictEqual(await page.evaluate('Array.from(document.querySelectorAll("#places .place a.lk"), (a) => a.textContent)'), ['The Salt Inn']);
          assert.deepStrictEqual(await railNames(page), BEFORE_MOVE);
          assert.deepStrictEqual(await railInPageOrder(page), { ok: true });
        };
        // the moved group is focused
        await marrow();
        // the rail shows the same two groups, with their faces
        const rail = await page.evaluate('Array.from(document.querySelectorAll("#rail a[data-pgroup]"), (a) => a.textContent)');
        assert.deepStrictEqual(rail.map((t) => t.replace(/[A-Z]+$/, '')), ['Marrow Market', 'The Salt Inn']);
        // focus the crew still at the inn (its row's Focus), then Pell's group again (from the rail)
        await page.click('#where [data-wrow="__crew"] [data-pgroup]');
        await page.waitFor('document.querySelector("#where [data-wrow=__crew]").classList.contains("focus")');
        await salt();
        await page.click('#rail a[data-pgroup="pl-3b2cc69c"]');
        await page.waitFor('document.querySelector("#where [data-wrow=pl-3b2cc69c]").classList.contains("focus")');
        await marrow();
        // Move them for one group moves that group alone: the crew at the inn goes to Dock Row; Pell stays
        await page.click('#where [data-wrow="__crew"] input[data-movebox]');
        await page.type('Dock Row');
        await page.waitFor('document.querySelector("#where [data-wrow=__crew] [data-movepick]")');
        await page.key('Enter');
        await settled(page);
        const after = await stateOf(run);
        assert.strictEqual(after.positions[PELL].beat, 'pl-3b2cc69c');
        assert.ok(['Joss Harker', 'Mirren Fell', 'Yarrow Tide'].every((n) => after.positions[`Characters/PCs/${n}.md`].beat === 'pl-dccbec2f'));
        assert.deepStrictEqual(await cardTitles(page, 'here'), ['Odalys Venn', 'Harl Brannock'], 'Dock Row is focused now: the harbour cards');
        assert.deepStrictEqual(await railInPageOrder(page), { ok: true });
        assert.strictEqual(await noSideways(page), true);
        assert.deepStrictEqual((await probe(page)).errors, []);
      });
    });

    // #897 a: the crew row puts the crew on the players' screen where the record has them, in one click; opening the
    // page places nothing, and a record that names no place offers no button
    it(`"Show on players' screen" on the crew row places the crew where the record has them (${width})`, async () => {
      const run = await startRec();
      await withPage({ width, height: HEIGHT }, async (page) => {
        await page.goto(`${run.base}?probe=1`);
        await settled(page);
        const before = await api(run, '/api/players/view');
        assert.deepStrictEqual(before.panels, [], 'opening the page places nobody');
        assert.deepStrictEqual((await stateOf(run)).positions, {}, 'and holds no position');
        assert.strictEqual(run.filer.calls.length, 0, 'and files nothing');
        const btn = '#where .wrow [data-wshow]';
        assert.strictEqual(await page.evaluate(`document.querySelector(${JSON.stringify(btn)}).textContent`), "Show on players' screen");
        const v = await inView(page, btn);
        assert.ok(v.found && v.whole && v.hit, `the button is on the first screen: ${JSON.stringify(v)}`);
        await page.click(btn);
        await settled(page);
        await page.waitFor('!document.querySelector("#where .wrow [data-wshow]")');
        const view = await api(run, '/api/players/view');
        assert.strictEqual(view.panels.length, 1);
        assert.strictEqual(view.panels[0].caption, 'The Salt Inn');
        assert.deepStrictEqual(view.panels[0].pcs.map((p) => p.name), ['Joss', 'Mirren', 'Pell', 'Yarrow']);
        const s = await stateOf(run);
        assert.strictEqual(Object.keys(s.positions).length, 4);
        assert.ok(!s.events.some((l) => /\bmove/i.test(l.text || '')), `placing the crew logs no move: ${JSON.stringify(s.events)}`);
        assert.deepStrictEqual((await probe(page)).errors, []);
      });
      const bare = await startRec({ noPlace: true });
      await withPage({ width, height: HEIGHT }, async (page) => {
        await page.goto(`${bare.base}?probe=1`);
        await settled(page);
        assert.strictEqual(await page.evaluate('document.querySelector("#where .wrow [data-wshow]")'), null, 'no place on the record, no button');
      });
    });

    it(`a pick goes when its PC moves by another route (${width})`, async () => {
      const run = await startRec();
      const PELL = 'Characters/PCs/Pell Rowan.md';
      await withPage({ width, height: HEIGHT }, async (page) => {
        await page.goto(`${run.base}?probe=1`);
        await settled(page);
        await page.click(`#where [data-wpick="${PELL}"]`);
        await page.waitFor(`document.querySelector('#where [data-wpick="${PELL}"]').getAttribute('aria-pressed') === 'true'`);
        // Fight here moves the crew, Pell with them, to where the record has them; then the fight ends
        await page.click(`#where .wrow [data-fplace="${SALT}"]`);
        await page.waitFor(`(() => { const p = ${PROBE}; return p && p.fight && p.saved === 'Saved' && p.pending === 0 && p; })()`);
        await page.click('#fEnd');
        await page.click('#fEnd');
        await page.waitFor(`(() => { const p = ${PROBE}; return p && !p.fight && p; })()`);
        await settled(page);
        assert.strictEqual(await page.evaluate('document.querySelectorAll("#where [data-wpick][aria-pressed=true]").length'), 0, 'no stale pick');
        // so Move them moves the whole row, not Pell alone
        await page.click('#where .wrow input[data-movebox]');
        await page.type('Marrow');
        await page.waitFor('document.querySelector("#where [data-movepick]")');
        await page.key('Enter');
        await settled(page);
        const s = await stateOf(run);
        assert.ok(Object.values(s.positions).length === 4 && Object.values(s.positions).every((p) => p.beat === 'pl-3b2cc69c'), JSON.stringify(s.positions));
        assert.deepStrictEqual((await probe(page)).errors, []);
      });
    });

    it(`a Session 15 that session-prep filed says Filed as, read-only (${width})`, async () => {
      const run = await startRec({ prepped: 'Session 15 - The Lamp Fair' });
      await withPage({ width, height: HEIGHT }, async (page) => {
        await page.goto(`${run.base}?probe=1`);
        await settled(page);
        assert.strictEqual(await page.evaluate('document.getElementById("rtitle")'), null, 'no title box');
        assert.strictEqual(await page.evaluate('document.getElementById("rindex").textContent.replace(/\\s+/g, " ").trim()'), 'Filed as: Session 15 - The Lamp Fair');
        assert.deepStrictEqual((await probe(page)).errors, []);
      });
    });

    it(`a redraw from another window mid-title commits nothing; Enter does (${width})`, async () => {
      const run = await startRec();
      await withPage({ width, height: HEIGHT }, async (page) => {
        await page.goto(`${run.base}?probe=1`);
        await settled(page);
        await page.click('#rtitle');
        await page.type('The Lamp');
        // another window writes the state: the page redraws while the box has focus
        const got = await api(run, '/api/state');
        await page.evaluate('window.__mark = document.getElementById("rtitle")');
        const put = await fetch(`${run.base}api/state`, { method: 'PUT', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ stateId: got.stateId, base: got.rev, state: got.state, clientId: 'another-window' }) });
        assert.strictEqual(put.status, 200);
        await page.waitFor('document.getElementById("rtitle") !== window.__mark', 5000);
        await page.sleep(300);
        assert.strictEqual((await stateOf(run)).title, '', 'nothing committed by the redraw');
        assert.strictEqual(await page.evaluate('document.getElementById("rtitle").value'), 'The Lamp');
        assert.strictEqual(await page.evaluate('document.activeElement.id'), 'rtitle', 'the box keeps focus');
        await page.type(' Fair');
        await page.key('Enter');
        await page.waitFor(`(() => { const p = ${PROBE}; return p && p.saved === 'Saved' && p.pending === 0 && p; })()`);
        assert.strictEqual((await stateOf(run)).title, 'The Lamp Fair');
        assert.deepStrictEqual(run.filer.calls, [], 'a title files nothing');
        assert.deepStrictEqual((await probe(page)).errors, []);
      });
    });

    it(`the players' screen shows no card text (${width})`, async () => {
      const run = await startRec();
      await withPage({ width, height: HEIGHT }, async (page) => {
        await page.goto(`${run.base}?probe=1`);
        await settled(page);
        const views = [];
        // a players' view, or the test fails: an error body holds no card text, and proves nothing (CodeRabbit #895)
        const look = async () => {
          const res = await fetch(`${run.base}api/players/view`);
          assert.strictEqual(res.status, 200);
          const v = await res.json();
          assert.ok(v && typeof v.campaign === 'string' && Array.isArray(v.panels), `a players' view: ${JSON.stringify(v).slice(0, 200)}`);
          views.push(JSON.stringify(v));
        };
        // the players' own event stream, read the whole time
        let streamed = '';
        const stream = http.get(`${run.base}api/players/events`, (res) => { res.setEncoding('utf8'); res.on('data', (c) => { streamed += c; }); });
        stream.on('error', () => {});
        await look();
        // open Background, a card's people in the drawer, a fight at the lead's place and back, Move them
        await page.click('#background summary');
        await page.click('#scenes .card a.lk');
        await page.waitFor('document.querySelector("#drawer.open")');
        await page.key('Escape');
        // the drawer slides away over 0.18 s; a hand clicks what it sees once the drawer has gone, not under it
        await page.waitFor('getComputedStyle(document.getElementById("drawer")).visibility === "hidden"');
        await look();
        await page.click(`#coming .lead [data-fplace="${FESTIVAL}"]`);
        await page.waitFor(`(() => { const p = ${PROBE}; return p && p.fight && p.saved === 'Saved' && p.pending === 0 && p; })()`);
        await look();
        await page.click('#fEnd');
        await page.click('#fEnd');
        await page.waitFor(`(() => { const p = ${PROBE}; return p && !p.fight && p; })()`);
        await settled(page);
        await page.click('#where .wrow input[data-movebox]');
        await page.type('Marrow');
        await page.waitFor('document.querySelector("#where [data-movepick]")');
        await page.key('Enter');
        await settled(page);
        await look();
        await page.sleep(300);
        stream.destroy();
        // at least one players' view came down the stream, not only its hello
        const streamedViews = [...streamed.matchAll(/event: view\ndata: (.*)\n/g)].map((m) => JSON.parse(m[1]));
        assert.ok(streamedViews.length > 0 && streamedViews.every((v) => Array.isArray(v.panels)), `a view on the stream: ${streamed.slice(0, 200)}`);
        views.push(streamed);
        for (const v of views) for (const w of SECRET_WORDS) assert.ok(!v.toLowerCase().includes(w.toLowerCase()), `the players' screen holds "${w}": ${v.slice(0, 400)}`);
        assert.deepStrictEqual((await probe(page)).errors, []);
      });
    });
  }
});

// Task 9: the frustration audit's items on the no-Plan page (docs/superpowers/plans/2026-11-22-run-sheet-no-plan-ux-audit.md),
// each named by its number, by real input only, at 1449, 1280 and 1100 wide, 762 high.
describe('the audit\'s frustrations on the no-Plan page (Task 9)', { skip: browserSkip() }, () => {
  const tap = async (page, sel, opts) => {
    const r = await page.click(sel, opts);
    assert.ok(r.inView && r.hit, `click ${sel}: ${JSON.stringify(r)}`);
    return r;
  };
  for (const width of WIDTHS) {
    // S8: the drawer stayed open until Esc or Close
    it(`S8: a click on the sheet outside the drawer closes it (${width})`, async () => {
      const run = await startRec();
      await withPage({ width, height: HEIGHT }, async (page) => {
        await page.goto(`${run.base}?probe=1`);
        await settled(page);
        await tap(page, `#where a.lk[data-note="${SALT}"]`);
        await page.waitFor('document.querySelector("#drawer.open h2")');
        // the drawer slides in (0.18 s): a hand waits for it to stop
        await page.waitFor('Math.round(document.getElementById("drawer").getBoundingClientRect().right) === innerWidth');
        await page.sleep(250);
        await tap(page, '#drawer h2');
        assert.strictEqual(await page.evaluate('document.getElementById("drawer").classList.contains("open")'), true, 'a click inside keeps it open');
        await tap(page, '#where h2', { offsetX: 6 });
        await page.waitFor('!document.getElementById("drawer").classList.contains("open")', 2000);
        assert.deepStrictEqual((await probe(page)).errors, []);
      });
    });

    // S6: Enter on a typed new place did nothing, and an empty box said nothing
    it(`S6: Enter in Move them makes a typed new place; with nothing typed it says why beside the box (${width})`, async () => {
      const run = await startRec();
      await withPage({ width, height: HEIGHT }, async (page) => {
        await page.goto(`${run.base}?probe=1`);
        await settled(page);
        await tap(page, '#where input[data-moveg]');
        await page.key('Enter');
        await page.waitFor('(document.querySelector("#where [data-movesay]") || {}).textContent === "Type a place, or pick one from the list"', 2000);
        const v = await inView(page, '#where [data-movesay]');
        assert.ok(v.whole, `beside the box, in view: ${JSON.stringify(v)}`);
        assert.deepStrictEqual((await stateOf(run)).positions, {}, 'nobody moved');
        // fix round 1: "The Old Inn" shares only its last word with The Salt Inn, which the list offers for a click; Enter
        // makes the typed place
        await page.type('The Old Inn');
        await page.waitFor('Array.from(document.querySelectorAll("#where [data-movepick]"), (b) => b.textContent).includes("The Salt Inn")');
        await page.key('Enter');
        await settled(page);
        const s = await stateOf(run);
        const typed = s.improvised.find((i) => i.newPlace);
        assert.strictEqual(typed && typed.title, 'The Old Inn');
        assert.ok(Object.values(s.positions).length === 4 && Object.values(s.positions).every((x) => x.beat === typed.key), 'the crew went there');
        assert.match(await page.evaluate('document.querySelector("#where .wrow").textContent'), /The Old Inn/);
        assert.deepStrictEqual((await probe(page)).errors, []);
      });
    });

    // S4: a no-Plan night has no beats, so a jot had nowhere to land on the page: "Tonight so far" tops Coming up
    it(`S4: tonight's jots top Coming up, newest first, and each says "Noted under" for 3 s (${width})`, async () => {
      const run = await startRec();
      await withPage({ width, height: HEIGHT }, async (page) => {
        await page.goto(`${run.base}?probe=1`);
        await settled(page);
        assert.strictEqual(await page.evaluate('document.getElementById("tonight")'), null, 'no list before the first jot');
        // the page opens with focus in the header's Jot box: the GM just types
        assert.strictEqual(await page.evaluate('document.activeElement.id'), 'hjot');
        await page.type('Venn arrives soaked');
        await page.key('Enter');
        await settled(page);
        // nobody placed: the jot is the night's, and Noted says so (fix round 1)
        await page.waitFor('(document.getElementById("hnoted") || {}).textContent === "Noted under the night"', 1000);
        const v = await inView(page, '#hnoted');
        assert.ok(v.whole, `Noted in view: ${JSON.stringify(v)}`);
        await page.type('Brannock pays in lamp oil');
        await page.key('Enter');
        await settled(page);
        await page.waitFor('document.querySelectorAll("#tonight li").length === 2');
        const list = await page.evaluate('Array.from(document.querySelectorAll("#tonight li > span:not(.tm)"), (e) => e.textContent)');
        assert.deepStrictEqual(list, ['Brannock pays in lamp oil', 'Venn arrives soaked'], 'newest first');
        // fix round 1: the probe's jots are the beats' alone; tonight's list has its own field
        const pr = await probe(page);
        assert.deepStrictEqual([pr.jots, pr.tonight], [[], ['Brannock pays in lamp oil', 'Venn arrives soaked']]);
        assert.match(await page.evaluate('document.querySelector("#coming h4.lab").textContent'), /^Tonight so far$/, 'at the top of Coming up');
        assert.ok(await page.evaluate('document.getElementById("tonight").compareDocumentPosition(document.querySelector("#coming .lead")) & Node.DOCUMENT_POSITION_FOLLOWING'), 'above the lead card');
        await page.waitFor('(document.getElementById("hnoted") || {}).textContent === ""', 4000);
        assert.strictEqual(await noSideways(page), true);
        assert.deepStrictEqual((await probe(page)).errors, []);
      });
    });

    // S3, P3, P4: no find box; People in card order; a place only by its exact name
    it(`S3, P3, P4: the find box finds "salt" and "harb", Enter opens the first hit; People A to Z; no datalist (${width})`, async () => {
      const run = await startRec();
      await withPage({ width, height: HEIGHT }, async (page) => {
        await page.goto(`${run.base}?probe=1`);
        await settled(page);
        assert.strictEqual(await page.evaluate('document.querySelectorAll("datalist, input[list]").length'), 0, 'no datalist in the page');
        const names = await page.evaluate('Array.from(document.querySelectorAll("#people tbody tr td:first-child a[data-note]"), (a) => a.textContent.trim())');
        assert.deepStrictEqual(names, ['Corvin Tash', 'Harl Brannock', 'Odalys Venn'], 'People A to Z');
        const v = await inView(page, '#find');
        assert.ok(v.whole && v.hit, `the find box is on the first screen: ${JSON.stringify(v)}`);
        const hits = () => page.evaluate('Array.from(document.querySelectorAll("#findHits [data-findhit]"), (b) => [b.querySelector(".n").textContent, b.querySelector(".k").textContent])');
        await tap(page, '#find');
        await page.type('salt');
        await page.waitFor('document.querySelector("#findHits [data-findhit]")');
        assert.deepStrictEqual((await hits())[0], ['The Salt Inn', 'place']);
        // a hit is a real button: a held click opens it
        await tap(page, '#findHits [data-findhit]');
        await page.waitFor('document.querySelector("#drawer.open h2") && document.querySelector("#drawer h2").textContent === "The Salt Inn"');
        await page.key('Escape');
        await tap(page, '#find');
        await page.type('harb');
        await page.waitFor('document.querySelectorAll("#findHits [data-findhit]").length >= 2');
        assert.deepStrictEqual((await hits()).slice(0, 2), [['Harbour District', 'place'], ['Harbour Festival Grounds', 'place']]);
        await page.key('Enter');
        await page.waitFor('document.querySelector("#drawer.open h2") && document.querySelector("#drawer h2").textContent === "Harbour District"');
        await page.key('Escape');
        await tap(page, '#find');
        await page.type('venn');
        await page.waitFor('document.querySelector("#findHits [data-findhit]")');
        assert.deepStrictEqual(await hits(), [['Odalys Venn', 'person']]);
        // Esc in the box closes the list and leaves the words
        await page.key('Escape');
        assert.strictEqual(await page.evaluate('document.querySelectorAll("#findHits [data-findhit]").length'), 0);
        assert.strictEqual(await page.evaluate('document.getElementById("find").value'), 'venn');
        // fix round 1: Enter with no hits says so beside the box, as Move them does; typing takes it away
        await page.type('zzq');
        await page.key('Enter');
        await page.waitFor('(document.getElementById("findSay") || {}).textContent === "Nothing matches"', 2000);
        const say = await inView(page, '#findSay');
        assert.ok(say.whole, `beside the box, in view: ${JSON.stringify(say)}`);
        assert.strictEqual(await page.evaluate('document.getElementById("drawer").classList.contains("open")'), false);
        await page.key('Backspace');
        assert.strictEqual(await page.evaluate('document.getElementById("findSay").textContent'), '');
        assert.strictEqual(await noSideways(page), true);
        assert.deepStrictEqual((await probe(page)).errors, []);
      });
    });

    // S2: the players' column was a fixed 400 px with no fold or grip; the sheet 480 at 1100
    it(`S2: the players' column folds and drags on the no-Plan page as on the Plan sheet (${width})`, async () => {
      const run = await startRec();
      await withPage({ width, height: HEIGHT }, async (page) => {
        await page.goto(`${run.base}?probe=1`);
        await settled(page);
        const col = () => page.evaluate(`({ side: Math.round(document.getElementById('side').getBoundingClientRect().width), sheet: Math.round(document.getElementById('sheet').getBoundingClientRect().width), folded: document.getElementById('app').classList.contains('sidef') })`);
        let c = await col();
        if (width === 1100) {
          assert.deepStrictEqual([c.folded, c.side, c.sheet], [true, 40, 1100 - 220 - 40], 'folded by itself at 1100');
          await tap(page, '#sideOpen');
          c = await col();
          assert.strictEqual(c.folded, false);
        } else {
          assert.deepStrictEqual([c.folded, c.side], [false, 400]);
          const g = await page.box('#grip');
          await page.drag(g.left + g.width / 2, 400, g.left + g.width / 2 - 60, 400);
          assert.strictEqual((await col()).side, 460, 'the grip drags');
          await tap(page, '#sideFold');
          c = await col();
          assert.deepStrictEqual([c.folded, c.side, c.sheet], [true, 40, width - 220 - 40]);
        }
        assert.strictEqual(await noSideways(page), true);
        assert.deepStrictEqual((await probe(page)).errors, []);
      });
    });

    // P9 (pinned, never seen on this page): the prototype put a 20 x 17 px Show beside nearly every link, so a near miss on
    // a link could put something on the players' screen. The cards carry no Show at all, and a press just beside a link
    // opens nothing and shows nothing.
    // Task 11b, F11: the chips, the cards, People and the PCs show display names, never a raw file stem.
    it(`F11: a vault of underscored stems shows display names on the chips, cards, People and PCs (${width})`, async () => {
      const run = await startRec({ underscored: true, crlf: width === 1280 });
      await withPage({ width, height: HEIGHT }, async (page) => {
        await page.goto(`${run.base}?probe=1`);
        await settled(page);
        const chips = await page.evaluate('Array.from(document.querySelectorAll("#where .pchip .pick"), (b) => b.textContent.trim())');
        // each chip is the face's initial (no portrait) and the first word of the name
        assert.ok(chips.some((c) => /Mirren$/.test(c)) && chips.every((c) => !c.includes('_')), JSON.stringify(chips));
        const text = (sel) => page.evaluate(`document.querySelector(${JSON.stringify(sel)}).textContent`);
        // a card's own lines keep the record's words (a bare [[Ottilie_Marsh]] reads as written); its title, the chips,
        // People, the PCs and the rail show display names
        const heads = await page.evaluate('Array.from(document.querySelectorAll("#scenes .card h3"), (h) => h.textContent).join(" | ")');
        assert.doesNotMatch(heads, /_/, heads);
        for (const sel of ['#where', '#people', '#pcs', '#rail']) assert.doesNotMatch(await text(sel), /Mirren_Fell|Ottilie_Marsh/, sel);
        assert.ok((await cardTitles(page, 'here')).concat(await cardTitles(page, 'could')).includes('Ottilie Marsh'));
        assert.match(await text('#people'), /Ottilie Marsh/);
        assert.match(await text('#pcs'), /Mirren Fell/);
        // Move them: the Table Log's line names her by her display name too
        await page.click('#where .wrow input[data-movebox]');
        await page.type('Marrow');
        await page.waitFor('document.querySelector("#where [data-movepick]")');
        await page.key('Enter');
        await settled(page);
        await page.waitFor('/Marrow Market/.test(document.querySelector("#where .wrow").textContent)');
        assert.doesNotMatch(await text('#where'), /Mirren_Fell/);
        const s = await stateOf(run);
        assert.match(JSON.stringify(s.events), /Mirren/);
        assert.doesNotMatch(JSON.stringify(s.events), /Mirren_Fell(?!\.md)/);
        assert.deepStrictEqual((await probe(page)).errors, []);
      });
    });

    // Task 11b, F8: a place only the PC notes give is said to come from them, not from the record.
    it(`F8: where they are says "from the PC notes" when only the PC notes place the crew (${width})`, async () => {
      const run = await startRec({ pcOnly: true, crlf: width === 1100 });
      await withPage({ width, height: HEIGHT }, async (page) => {
        await page.goto(`${run.base}?probe=1`);
        await settled(page);
        const row = await page.evaluate('document.querySelector("#where .wrow").textContent');
        assert.match(row, /at The Salt Inn from the PC notes/);
        assert.doesNotMatch(row, /from the record/);
        const v = await inView(page, '#where .wrow .at .note');
        assert.ok(v.found && v.whole, JSON.stringify(v));
        assert.deepStrictEqual((await probe(page)).errors, []);
      });
    });

    // Task 11b, F3: while the filing runs the page says so beside the title box, and the box takes no typing.
    it(`F3: while the filing runs, "Filing Session 15…" stands beside a read-only title box (${width})`, async () => {
      const run = await startRec({ fileDelayMs: 1500, crlf: width === 1449 });
      await withPage({ width, height: HEIGHT }, async (page) => {
        await page.goto(`${run.base}?probe=1`);
        await settled(page);
        assert.strictEqual(await page.evaluate('document.getElementById("rfiling")'), null, 'nothing is filing yet');
        await page.click('#hjot');
        await page.type('The crew lands at Dock Row.');
        await page.key('Enter');
        await page.waitFor('/Filing Session 15…/.test((document.getElementById("rfiling") || {}).textContent || "")');
        assert.strictEqual(await page.evaluate('document.getElementById("rtitle").readOnly'), true);
        const v = await inView(page, '#rfiling');
        assert.ok(v.found && v.whole, JSON.stringify(v));
        const box = await page.evaluate('(() => { const a = document.getElementById("rtitle").getBoundingClientRect(); const b = document.getElementById("rfiling").getBoundingClientRect(); return { boxBottom: a.bottom, top: b.top, sameRow: b.top < a.bottom + 30 }; })()');
        assert.ok(box.sameRow, `beside the box: ${JSON.stringify(box)}`);
        // typing in it changes nothing while the filing runs
        await page.click('#rtitle');
        await page.type('Late');
        assert.strictEqual(await page.evaluate('document.getElementById("rtitle").value'), '');
        await page.waitFor('/Filed as: Session 15 - 29 Nov 2026/.test((document.getElementById("rfiled") || {}).textContent || "")', 5000);
        assert.strictEqual(await page.evaluate('document.getElementById("rfiling")'), null);
        assert.strictEqual(run.filer.calls.length, 1);
        assert.ok(run.filer.calls[0].includes('--title=29 Nov 2026'), JSON.stringify(run.filer.calls[0]));
        fs.mkdirSync(SHOTS, { recursive: true });
        await page.screenshot(path.join(SHOTS, `task-11b-f3-filed-${width}.png`));
        assert.deepStrictEqual((await probe(page)).errors, []);
      });
    });

    // CodeRabbit #895: a model read that fails once after the filing is read again (the filing is not), and the box says
    // Filed as when it comes; the title box stays read-only until then.
    it(`F3: a model read that fails after the filing is tried again, and the box then says Filed as (${width})`, async () => {
      const run = await startRec();
      await withPage({ width, height: HEIGHT }, async (page) => {
        await page.goto(`${run.base}?probe=1`);
        await settled(page);
        await page.evaluate(`(() => { const real = window.fetch; let fail = 1;
          window.fetch = (u, o) => (/\\/api\\/model/.test(String(u)) && fail-- > 0 ? Promise.reject(new TypeError('Failed to fetch')) : real(u, o)); })()`);
        await page.click('#hjot');
        await page.type('The crew lands at Dock Row.');
        await page.key('Enter');
        await page.waitFor('/Filed as: Session 15 - 29 Nov 2026/.test((document.getElementById("rfiled") || {}).textContent || "")', 5000);
        assert.strictEqual(await page.evaluate('document.getElementById("rtitle")'), null, 'the box is gone once filed');
        assert.strictEqual(run.filer.calls.length, 1, 'filed once');
      });
    });

    it(`P9: no Show beside the cards' links; a near miss shows the players nothing (${width})`, async () => {
      const run = await startRec();
      await withPage({ width, height: HEIGHT }, async (page) => {
        await page.goto(`${run.base}?probe=1`);
        await settled(page);
        const cards = await page.evaluate(`(() => { const cs = Array.from(document.querySelectorAll('#scenes .card, #coming .card'));
          return { cards: cs.length, links: cs.reduce((n, c) => n + c.querySelectorAll('a[data-note]').length, 0),
            shows: cs.reduce((n, c) => n + Array.from(c.querySelectorAll('button')).filter((b) => /show/i.test(b.textContent + ' ' + b.title)).length, 0) }; })()`);
        assert.ok(cards.cards >= 3 && cards.links >= 3, JSON.stringify(cards));
        // changed on purpose (#913, Ant: cards must act): a card's Show sits on its own row under the card, never
        // beside a link, so a near miss still lands on nothing
        const loose = await page.evaluate(`Array.from(document.querySelectorAll('#scenes .card button, #coming .card button')).filter((b) => /show/i.test(b.textContent + ' ' + b.title) && !b.closest('.cbtns')).length`);
        assert.strictEqual(loose, 0, 'every card Show is in its own row');
        const a = await page.box('#scenes .card a[data-note]');
        await page.clickAt(a.right + 3, a.top + a.height / 2);
        await page.sleep(300);
        assert.strictEqual(await page.evaluate('document.getElementById("drawer").classList.contains("open")'), false);
        const s = await stateOf(run);
        assert.deepStrictEqual(s.panels || {}, {}, 'nothing on any panel');
        assert.deepStrictEqual((await probe(page)).errors, []);
      });
    });
  }
});

// #897 d at one width: the pane holding the fight's cut is open beside the order at 1449
describe('the no-Plan fight\'s jot buttons', { skip: browserSkip() }, () => {
  // #897 d: a no-Plan fight offers no Plan words ("Bargain offered.", "Contingency fired."); "<name> dropped." names the
  // row that last went down (fix wave FV, D3: never one only hurt), and every jot button says it writes that line
  it(`the jot buttons on a no-Plan fight: only "<name> dropped.", for the row last down`, async () => {
    const run = await startRec();
    await withPage({ width: 1449, height: HEIGHT }, async (page) => {
      await page.goto(`${run.base}?probe=1`);
      await settled(page);
      await page.click(`#where .wrow [data-fplace="${SALT}"]`);
      await page.waitFor(`(() => { const p = ${PROBE}; return p && p.fight && p.saved === 'Saved' && p.pending === 0 && p; })()`);
      await page.waitFor('document.querySelector("#fightCut")');
      const jots = () => page.evaluate('Array.from(document.querySelectorAll("#fightCut [data-fjot]"), (b) => [b.textContent, b.title])');
      assert.deepStrictEqual(await jots(), [], 'nobody hurt yet: no jot buttons');
      const p = await probe(page);
      const pc = p.fight.rows.find((r) => r.kind === 'pc' && r.in && typeof r.hp === 'number');
      await page.click(`[data-fhp="${pc.id}"]`);
      await page.type('-3');
      await page.key('Enter');
      await page.waitFor(`(() => { const p = ${PROBE}; const r = p && p.fight && p.fight.rows.find((x) => x.id === ${JSON.stringify(pc.id)}); return r && r.hp === ${pc.hp - 3} && p.saved === 'Saved' && p.pending === 0; })()`);
      // fix wave FV, D3 changed this on purpose: hurt is not dropped; the jot comes once the row is down
      assert.deepStrictEqual(await jots(), [], 'hurt, not down: no "dropped"');
      await page.click(`[data-fhp="${pc.id}"]`);
      await page.type(`-${pc.hp - 3}`);
      await page.key('Enter');
      await page.waitFor(`(() => { const p = ${PROBE}; const r = p && p.fight && p.fight.rows.find((x) => x.id === ${JSON.stringify(pc.id)}); return r && r.hp === 0 && p.saved === 'Saved' && p.pending === 0; })()`);
      // this fixture is GURPS: at 0 HP a combatant is Reeling and may stay up on an HT roll (B419; final review, FS item
      // 5), so 0 HP is not down; at -5xHP death is automatic (FE item 5), and the jot comes
      assert.deepStrictEqual(await jots(), [], 'GURPS at 0 HP: Reeling, not dropped');
      assert.ok(typeof pc.max === 'number' && pc.max > 0, `the PC row has its max HP: ${JSON.stringify(pc)}`);
      await page.click(`[data-fhp="${pc.id}"]`);
      await page.type(`-${5 * pc.max}`);
      await page.key('Enter');
      await page.waitFor(`(() => { const p = ${PROBE}; const r = p && p.fight && p.fight.rows.find((x) => x.id === ${JSON.stringify(pc.id)}); return r && r.hp <= -5 * r.max && p.saved === 'Saved' && p.pending === 0; })()`);
      await page.waitFor('document.querySelector("#fightCut [data-fjot]")');
      const line = `${pc.name} dropped.`;
      assert.deepStrictEqual(await jots(), [[`Jot: ${line}`, `Writes "${line}" to the fight's notes`]]);
      await page.click('#fightCut [data-fjot]');
      await page.waitFor(`(() => { const p = ${PROBE}; return p && p.saved === 'Saved' && p.pending === 0 && p; })()`);
      assert.ok((await stateOf(run)).jots.some((j) => j.text === line), 'the line is jotted');
      assert.deepStrictEqual((await probe(page)).errors, []);
    });
  });

});

// #914, by real input: a place goes up on the players' screen as its own panel beside the crew's, a person Shown goes
// to it, Fight here with nobody there holds the order on it, and its ✕ takes it off. The crew's panel never changes.
describe('more than one place on the players\' screen (#914)', { skip: browserSkip() }, () => {
  for (const width of WIDTHS) {
    it(`Show on a place adds its own panel; Fight here there leaves the crew's alone; On screen ✓ takes it off (${width})`, async () => {
      const run = await startRec();
      await withPage({ width, height: HEIGHT }, async (page) => {
        await page.goto(`${run.base}?probe=1`);
        await settled(page);
        await page.click('#where .wrow [data-wshow]');
        await settled(page);
        const crewPanel = (v) => v.panels.find((pn) => pn.pcs.length);
        let view = await api(run, '/api/players/view');
        assert.strictEqual(view.panels.length, 1);
        const crewBefore = JSON.stringify(crewPanel(view));
        // the drawer slides in: a click waits until it stands in the window
        const slidIn = () => page.waitFor('(() => { const r = document.querySelector("#drawer").getBoundingClientRect(); return r.right <= innerWidth + 1 && r.left >= 0; })()');
        const openPlace = async (word, name) => {
          await page.click('#find');
          await page.type(word);
          await page.waitFor('document.querySelector("#findHits [data-findhit]")');
          await page.key('Enter');
          await page.waitFor(`document.querySelector("#drawer.open h2") && document.querySelector("#drawer h2").textContent === ${JSON.stringify(name)}`);
          await slidIn();
        };
        await openPlace('harb', 'Harbour District');
        const show = await page.click('#drawer [data-pshowplace]');
        assert.ok(show.inView && show.hit, `the drawer's Show takes the click: ${JSON.stringify(show)}`);
        await settled(page);
        view = await api(run, '/api/players/view');
        assert.strictEqual(view.panels.length, 2, 'two panels');
        assert.strictEqual(view.layout, 'n2');
        const harbour = view.panels.find((pn) => !pn.pcs.length);
        assert.strictEqual(harbour.caption, 'Harbour District');
        assert.strictEqual(JSON.stringify(crewPanel(view)), crewBefore, 'the crew\'s panel is as it was');
        await page.waitFor('document.querySelector("#drawer [data-pclose]") && /On screen/.test(document.querySelector("#drawer [data-pclose]").textContent)');
        await page.key('Escape');
        // a person Shown on the place just put up
        await page.click('#find');
        await page.type('venn');
        await page.waitFor('document.querySelector("#findHits [data-findhit]")');
        await page.key('Enter');
        // #913: the pick starts at where she was last known; Harbour District, just put up, is picked by hand
        await page.waitFor('document.querySelector("#drawer.open #dshow [data-pshowperson]")');
        await slidIn();
        await page.choose('#drawer select[data-pshowat^="dr:"]', 'Harbour District');
        await page.click('#drawer #dshow [data-pshowperson]');
        await settled(page);
        view = await api(run, '/api/players/view');
        assert.deepStrictEqual(view.panels.find((pn) => !pn.pcs.length).people.map((x) => x.name), ['Odalys Venn']);
        assert.deepStrictEqual(crewPanel(view).people, [], 'not on the crew\'s');
        await page.key('Escape');
        // Fight here at Harbour District, where nobody stands: the order goes on its panel; the crew's keeps its place
        await openPlace('harb', 'Harbour District');
        await page.click('#drawer [data-fplace]');
        await page.waitFor(`(() => { const p = ${PROBE}; return p && p.fight && p.saved === 'Saved' && p.pending === 0 && p; })()`);
        view = await api(run, '/api/players/view');
        assert.strictEqual(view.panels.length, 2);
        assert.ok(view.panels.find((pn) => !pn.pcs.length).order, 'the order is on Harbour District\'s panel');
        assert.strictEqual(crewPanel(view).caption, 'The Salt Inn', 'the crew\'s place is not replaced');
        if (await page.evaluate('document.querySelector("#drawer.open") !== null')) await page.key('Escape');
        await page.waitFor('!document.querySelector("#drawer.open") && document.querySelector("#drawer").getBoundingClientRect().left >= innerWidth && document.querySelector("#fEnd")');
        for (let i = 0; i < 2; i++) {
          const end = await page.click('#fEnd');
          const over = await page.evaluate(`(() => { const e = document.elementFromPoint(${end.x}, ${end.y}); return e ? e.outerHTML.slice(0, 200) : null; })()`);
          assert.ok(end.inView && end.hit, `End fight takes click ${i + 1}: ${JSON.stringify(end)} under it: ${over}`);
        }
        await page.waitFor(`(() => { const p = ${PROBE}; return p && !p.fight && p.saved === 'Saved' && p.pending === 0 && p; })()`);
        // its ✕: On screen ✓ in its drawer takes it off; the crew's panel is all that is left
        await openPlace('harb', 'Harbour District');
        await page.click('#drawer [data-pclose]');
        await settled(page);
        view = await api(run, '/api/players/view');
        assert.strictEqual(view.panels.length, 1);
        assert.strictEqual(view.panels[0].caption, 'The Salt Inn');
        assert.deepStrictEqual((await probe(page)).errors, []);
      });
    });
  }
  // off means off (decision 2), FW: a place panel a fight started on has the same On screen control as any other,
  // not the words "on the players' screen"; its click takes the panel down and the fight runs on
  it('a place panel the fight started on keeps its On screen control, and it takes the panel down mid-fight', async () => {
    const run = await startRec();
    await withPage({ width: 1449, height: HEIGHT }, async (page) => {
      await page.goto(`${run.base}?probe=1`);
      await settled(page);
      await page.click('#where .wrow [data-wshow]');
      await settled(page);
      const slidIn = () => page.waitFor('(() => { const r = document.querySelector("#drawer").getBoundingClientRect(); return r.right <= innerWidth + 1 && r.left >= 0; })()');
      const openPlace = async () => {
        await page.click('#find');
        await page.type('harb');
        await page.waitFor('document.querySelector("#findHits [data-findhit]")');
        await page.key('Enter');
        await page.waitFor('document.querySelector("#drawer.open h2") && document.querySelector("#drawer h2").textContent === "Harbour District"');
        await slidIn();
      };
      await openPlace();
      await page.click('#drawer [data-pshowplace]');
      await settled(page);
      await page.click('#drawer [data-fplace]');
      await page.waitFor(`(() => { const p = ${PROBE}; return p && p.fight && p.saved === 'Saved' && p.pending === 0 && p; })()`);
      let view = await api(run, '/api/players/view');
      assert.ok(view.panels.find((pn) => !pn.pcs.length).order, 'the order is on Harbour District\'s panel');
      if (!(await page.evaluate('document.querySelector("#drawer.open") !== null'))) await openPlace();
      await page.waitFor('document.querySelector("#drawer [data-pclose]")');
      assert.ok(/On screen/.test(await page.evaluate('document.querySelector("#drawer [data-pclose]").textContent')), 'the control is On screen');
      assert.ok(!/on the players' screen/.test(await page.evaluate('document.querySelector("#drawer").textContent')), 'not the words');
      await page.click('#drawer [data-pclose]');
      // the fight's page has no #where: wait on the save alone
      await page.waitFor(`(() => { const p = ${PROBE}; return p && p.saved === 'Saved' && p.pending === 0 && p; })()`);
      view = await api(run, '/api/players/view');
      assert.strictEqual(view.panels.filter((pn) => !pn.pcs.length).length, 0, 'Harbour District is down');
      assert.ok((await probe(page)).fight, 'the fight runs on');
      assert.deepStrictEqual((await probe(page)).errors, []);
    });
  });

});

// #913, by real input: the rows act. People's Show starts at the person's last known place and moves them when Shown
// elsewhere; "Another place…" searches every place; a card's Show puts its people up (its own place when it names one);
// a place typed in Places goes up by itself, a vault place's name being that place; All places filters and Shows.
describe('Places, Possible scenes and People rows act (#913)', { skip: browserSkip() }, () => {
  it('a person\'s Show at their last known place then elsewhere, Another place…, a card\'s Show, New place, All places', async () => {
    const run = await startRec();
    const { model } = await api(run, '/api/model');
    const rec = model.record;
    await withPage({ width: 1449, height: HEIGHT }, async (page) => {
      await page.goto(`${run.base}?probe=1`);
      await settled(page);
      await page.click('#where .wrow [data-wshow]');
      await settled(page);
      const view = () => api(run, '/api/players/view');
      const at = rec.peopleAt || {};
      const rows = () => page.evaluate(`Array.from(document.querySelectorAll('#people tbody tr'), (tr) => { const a = tr.querySelector('td:first-child a[data-note]'); const sel = tr.querySelector('select[data-pshowat]'); return a && sel ? { note: a.dataset.note, id: sel.dataset.pshowat, value: sel.value } : null; }).filter(Boolean)`);
      const centre = (sel) => page.evaluate(`document.querySelector(${JSON.stringify(sel)}).scrollIntoView({ block: 'center' })`);
      const press = async (sel, what) => { await centre(sel); const h = await page.click(sel); assert.ok(h.inView && h.hit, `${what} takes the click: ${JSON.stringify(h)}`); await settled(page); };
      // People: someone last known at a place not up yet; the pick starts there, as a new panel
      const row = (await rows()).find((r) => model.placeKeys[at[r.note]] && at[r.note] !== rec.whereNow.place);
      assert.ok(row, `someone last known at a place not up yet: ${JSON.stringify(await rows())}`);
      const person = row.note;
      assert.strictEqual(row.value, `p:${at[person]}`, 'the pick starts at their last known place');
      const show = (r) => `#people button[data-pshowid="${r.id}"]`;
      await press(show(row), 'Show');
      assert.strictEqual((await view()).panels.length, 2, 'a panel at their last known place');
      const keyAt = model.placeKeys[at[person]];
      assert.ok((await stateOf(run)).panels[keyAt].people.includes(person));
      // Shown on the crew's panel: they move, off the one they were on
      const s1 = await stateOf(run);
      const crewKey = s1.positions[Object.keys(s1.positions)[0]].beat;
      const sel = `select[data-pshowat="${row.id}"]`;
      const label = await page.evaluate(`Array.from(document.querySelector(${JSON.stringify(sel)}).options).find((o) => o.value === 'g:${crewKey}').textContent`);
      await centre(sel);
      await page.choose(sel, label);
      await page.waitFor(`document.querySelector(${JSON.stringify(sel)}).value === 'g:${crewKey}'`);
      await press(show(row), 'Show');
      const s2 = await stateOf(run);
      assert.ok(s2.panels[crewKey].people.includes(person) && !s2.panels[keyAt].people.includes(person), 'moved to the crew\'s panel');
      // Another place…: a search over every place; Enter takes the first hit, a new panel there
      const other = (await rows()).find((r) => r.note !== person);
      const osel = `select[data-pshowat="${other.id}"]`;
      await centre(osel);
      await page.choose(osel, 'Another place');
      const find = `input[data-pshowfind="${other.id}"]`;
      await page.waitFor(`document.querySelector(${JSON.stringify(find)})`);
      await page.click(find);
      await page.type('marrow');
      await page.waitFor(`document.querySelector('[data-pshowhits="${other.id}"] button')`);
      assert.match(await page.evaluate(`document.querySelector('[data-pshowhits="${other.id}"] button').textContent`), /Marrow Market/);
      await page.key('Enter');
      await settled(page);
      const marrow = model.placeKeys[Object.keys(model.placeKeys).find((n) => /Marrow Market/.test(n))];
      assert.ok((await stateOf(run)).panels[marrow].people.includes(other.note), `${other.note} on Marrow Market's new panel`);
      assert.strictEqual((await view()).panels.length, 3);
      // a card with no place of its own: Show its people, to the focused panel (Marrow Market, just used)
      const card = rec.cards.find((c) => !(c.places || []).length && (c.people || []).some((p) => p !== person && p !== other.note));
      assert.ok(card, 'a card naming people and no place');
      const btn = `[id="card:${card.id}"] [data-cardshow]`;
      assert.match(await page.evaluate(`document.querySelector(${JSON.stringify(btn)}).textContent`), /^Show its people$/);
      await press(btn, 'the card\'s Show');
      const s3 = await stateOf(run);
      const who = card.people.find((p) => p !== person && p !== other.note);
      assert.ok(s3.panels[marrow].people.includes(who), `${who} on the focused panel`);
      assert.strictEqual((await view()).panels.length, 3, 'no panel at anyone\'s last known place');
      // New place: a name typed now goes up by itself; a vault place's name is that place, never a second one
      for (const [typed, caption] of [['The Rope Walk', 'The Rope Walk'], ['harbour district', 'Harbour District']]) {
        await centre('#newPlace');
        await page.click('#newPlace');
        await page.type(typed);
        await page.key('Enter');
        await settled(page);
        const vv = await view();
        assert.ok(vv.panels.some((pn) => pn.caption === caption && !pn.pcs.length), `${caption} is up: ${JSON.stringify(vv.panels.map((pn) => [pn.caption, pn.pcs.length]))} ${JSON.stringify((await stateOf(run)).improvised.map((i) => i.title))}`);
      }
      const typedNow = (await stateOf(run)).improvised.filter((i) => i.newPlace).map((i) => i.title);
      assert.deepStrictEqual(typedNow, ['The Rope Walk'], 'Harbour District is the vault\'s place');
      // All places: open, filter, Show
      const fold = '#places details[data-fold="rec-allplaces"] summary';
      await press(fold, 'All places');
      await page.waitFor('document.querySelector("input[data-apfilter]")');
      // a place not up yet, by the name the list shows it under: the filter keeps it, and its Show puts it up
      const pick = await page.evaluate('(() => { const b = document.querySelector(".allplaces [data-pshowplace]"); const a = b && b.closest("li").querySelector("a[data-note]"); return a ? a.textContent.trim() : null; })()');
      assert.ok(pick, 'All places lists a place not up yet, with Show');
      await page.click('input[data-apfilter]');
      await page.type(pick.slice(0, 5));
      const want = JSON.stringify(pick.slice(0, 5).toLowerCase());
      await page.waitFor(`(() => { const r = Array.from(document.querySelectorAll(".allplaces li a[data-note]")); return r.length > 0 && r.every((a) => a.textContent.toLowerCase().includes(${want})); })()`);
      const before = (await view()).panels.length;
      const first = '.allplaces [data-pshowplace]';
      await press(first, 'All places\' Show');
      assert.strictEqual((await view()).panels.length, before + 1);
      assert.deepStrictEqual((await probe(page)).errors, []);
      assert.strictEqual(await noSideways(page), true);
    });
  });
});

// #919, by real input: with no Plan, Threads lists the vault's open threads (as prep reads them) and Hand over lists
// the handouts and maps the player site publishes, each with Show behind the focused panel
describe('Threads and Hand over with no Plan (#919)', { skip: browserSkip() }, () => {
  it('the threads show, ↻ reads them again; a handout with a picture goes up behind the crew\'s panel', async () => {
    const run = await startRec({ threads: true, handouts: true });
    await withPage({ width: 1449, height: HEIGHT }, async (page) => {
      await page.goto(`${run.base}?probe=1`);
      await settled(page);
      assert.deepStrictEqual(await railNames(page), ['Where they are', 'Coming up', 'Odalys Venn', 'Harl Brannock', 'Unsigned notes: someone keeps slipping', 'Corvin Tash',
        'Places', 'People', 'Threads', 'Handouts', 'The PCs', 'End of the night']);
      assert.deepStrictEqual(await railInPageOrder(page), { ok: true });
      await page.waitFor('document.querySelector("#threads .threads li")');
      const text = await page.evaluate('document.getElementById("threads").textContent');
      assert.match(text, /What did the Lamplighter read on air, and who sent it\?/);
      assert.match(text, /Callum Ashdown/);
      await page.evaluate('document.getElementById("threadsFresh").scrollIntoView({ block: "center" })');
      const again = await page.click('#threadsFresh');
      assert.ok(again.inView && again.hit, `↻ takes the click: ${JSON.stringify(again)}`);
      await page.waitFor('document.querySelector("#threads .threads li")');
      // no panel up: Hand over says once why there is no Show, in the no-Plan words (#932 review)
      const notes = await page.evaluate('Array.from(document.querySelectorAll("#handover p.note"), (n) => n.textContent)');
      assert.deepStrictEqual(notes, ["Put a PC or a place on the players' screen to have a panel to show them on."]);
      assert.match(await page.evaluate('document.getElementById("handover").textContent'), /Harbour Map/);
      // Hand over: both handouts listed; the one with no picture has no Show
      await page.click('#where .wrow [data-wshow]');
      await settled(page);
      const ho = await page.evaluate('Array.from(document.querySelectorAll("#handover ul.maps:first-of-type li"), (li) => [li.querySelector("a").textContent, Boolean(li.querySelector("[data-docshow]"))])');
      assert.deepStrictEqual(ho, [['Ship Manifest', false], ['Torn Letter', true]]);
      const btn = '#handover [data-docshow="Documents/Torn Letter.md"]';
      await page.evaluate(`document.querySelector(${JSON.stringify(btn)}).scrollIntoView({ block: 'center' })`);
      const sh = await page.click(btn);
      assert.ok(sh.inView && sh.hit, `Show takes the click: ${JSON.stringify(sh)}`);
      await settled(page);
      const v = await api(run, '/api/players/view');
      assert.strictEqual(v.panels[0].caption, 'Torn Letter');
      assert.ok(v.panels[0].backdrop, 'its picture is behind the panel');
      assert.deepStrictEqual((await probe(page)).errors, []);
    });
  });
});

// #915, by real input: a note's drawer has its connections, grouped as on the player site; a click on one opens it
describe('a note\'s connections in the drawer (#915)', { skip: browserSkip() }, () => {
  it('Corvin Tash: his guild and his place under their groups; a click opens the place', async () => {
    const run = await startRec();
    await withPage({ width: 1449, height: HEIGHT }, async (page) => {
      await page.goto(`${run.base}?probe=1`);
      await settled(page);
      await page.click('#find');
      await page.type('corvin');
      await page.waitFor('document.querySelector("#findHits [data-findhit]")');
      await page.key('Enter');
      await page.waitFor('document.querySelector("#drawer.open #dconn")');
      await page.waitFor('(() => { const r = document.querySelector("#drawer").getBoundingClientRect(); return r.right <= innerWidth + 1 && r.left >= 0; })()');
      const text = await page.evaluate('document.getElementById("dconn").textContent');
      assert.match(text, /Lamplighters Guild/);
      assert.match(text, /Harbour Festival Grounds/);
      const link = '#dconn a[data-note="Locations/Harbour Festival Grounds.md"]';
      await page.evaluate(`document.querySelector(${JSON.stringify(link)}).scrollIntoView({ block: 'center' })`);
      const hit = await page.click(link);
      assert.ok(hit.inView && hit.hit, `the connection takes the click: ${JSON.stringify(hit)}`);
      await page.waitFor('document.querySelector("#drawer.open h2") && document.querySelector("#drawer h2").textContent === "Harbour Festival Grounds"');
      assert.match(await page.evaluate('document.getElementById("dconn") ? document.getElementById("dconn").textContent : ""'), /Corvin Tash/, 'and back the other way');
      assert.deepStrictEqual((await probe(page)).errors, []);
    });
  });
});

// #925, by real input: a note found is pinned from its drawer to a folding list at the top of the rail; the pin opens
// it again, lasts a reload, and ✕ unpins it
describe('pinned notes in the rail (#925)', { skip: browserSkip() }, () => {
  it('Pin in the drawer, open from the rail, still there after a reload, ✕ unpins', async () => {
    const run = await startRec();
    await withPage({ width: 1449, height: HEIGHT }, async (page) => {
      await page.goto(`${run.base}?probe=1`);
      await settled(page);
      await page.click('#find');
      await page.type('corvin');
      await page.waitFor('document.querySelector("#findHits [data-findhit]")');
      await page.key('Enter');
      await page.waitFor('document.querySelector("#drawer.open #dpin") && document.querySelector("#drawer").getBoundingClientRect().right <= innerWidth + 1');
      const pin = await page.click('#dpin');
      assert.ok(pin.inView && pin.hit, `Pin takes the click: ${JSON.stringify(pin)}`);
      await settled(page);
      await page.waitFor('document.getElementById("dpin").textContent === "Pinned ✓"');
      assert.deepStrictEqual((await stateOf(run)).pins, ['Characters/NPCs/Corvin Tash.md']);
      await page.key('Escape');
      await page.waitFor('document.querySelector("#drawer").getBoundingClientRect().left >= innerWidth');
      const railPin = '#rail .pins a[data-note="Characters/NPCs/Corvin Tash.md"]';
      await page.waitFor(`document.querySelector(${JSON.stringify(railPin)})`);
      const open = await page.click(railPin);
      assert.ok(open.inView && open.hit, `the pin takes the click: ${JSON.stringify(open)}`);
      await page.waitFor('document.querySelector("#drawer.open h2") && document.querySelector("#drawer h2").textContent === "Corvin Tash"');
      await page.key('Escape');
      await page.reload();
      await settled(page);
      await page.waitFor(`document.querySelector(${JSON.stringify(railPin)})`);
      const un = await page.click('#rail .pins [data-unpin="Characters/NPCs/Corvin Tash.md"]');
      assert.ok(un.inView && un.hit, `✕ takes the click: ${JSON.stringify(un)}`);
      await settled(page);
      assert.deepStrictEqual((await stateOf(run)).pins, []);
      await page.waitFor('!document.querySelector("#rail .pins")');
      assert.deepStrictEqual((await probe(page)).errors, []);
    });
  });
});
