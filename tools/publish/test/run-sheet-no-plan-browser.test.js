'use strict';
// A night played from the record (no Plan; plan Task 8) on the run sheet (one run sheet, Task 4: the Stage at `/`), in a
// real browser, against the real server on the record fixture (test/fixtures/run-sheet-record: Sessions 13 and 14
// wrapped up, Session 15 not in the vault yet). Real input only: a held mouse press, key events and Input.insertText
// (helpers/cdp.js, helpers/stage-page.js), never dispatchEvent or .click(). The filing (`gma table-file`) is faked through
// deps.runFileLog, as the server tests fake it. What is checked: the page opens clean with no "no Plan" words; Fight here
// ticking the crew in once and never an empty chip (P7); the Table Log filed on the first action; nothing new on the
// players' screen; display names; the fight's jot buttons; more than one place up (#914). The old page's Where they are,
// rail, title box, card ranking and drawer retired: .superpowers/sdd/2026-12-05-one-run-sheet/retired-tests.md.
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
const SP = require('./helpers/stage-page');

const PROBE = 'JSON.parse(document.body.dataset.probe || "null")';
const WIDTHS = [1449, 1280, 1100];
const HEIGHT = 762;
const S15 = 'Chapters/Chapter 3/Sessions/Session 15';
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
const q = JSON.stringify;
const until = (page, test, ms) => page.waitFor(`(() => { const p = ${PROBE}; return p && (${test}) && p; })()`, ms);
const settled = (page) => until(page, 'p.saved === "Saved" && p.pending === 0');
const noSideways = (page) => page.evaluate('document.documentElement.scrollWidth <= window.innerWidth');
// the run sheet (one run sheet, Task 4: the Stage at `/`), driven by real input (helpers/stage-page.js)
const open = (page, run) => SP.openRunSheet(page, run, { url: '' });
// A scene made at the table at a place, typed into the scene list's box and +: its key once its details are drawn.
async function newScene(page, name) {
  const was = await page.evaluate('window.StageScenes.selected()');
  await SP.tap(page, '#sceneNew');
  await page.type(name);
  await SP.tap(page, '#sceneNewGo');
  await page.waitFor(`(() => { const k = window.StageScenes.selected(); return k && k !== ${q(was)} && !!document.querySelector('#detail .dhead'); })()`);
  const key = await page.evaluate('window.StageScenes.selected()');
  await settled(page);
  return key;
}
// Every PC here by the details' All here.
async function allHere(page) {
  await SP.tap(page, '#dAll');
  await until(page, 'p.details && p.details.crew.length && p.details.crew.filter((c) => !c.comp).every((c) => c.here)');
  return settled(page);
}
const view = (run) => api(run, '/api/players/view');

describe('a night played from the record, on the run sheet', { skip: browserSkip() }, () => {
  // global constraint: a session played from the record is a first-class layout, and the page's words never say "no
  // Plan". The old page's first screen (Where they are, Move them, the title box, the rail) retired: retired-tests.md
  for (const width of WIDTHS) {
    it(`opens with no script error, no sideways scroll and no D&D word on a GURPS night (${width})`, async () => {
      const run = await startRec();
      await withPage({ width, height: HEIGHT }, async (page) => {
        await open(page, run);
        const text = await page.evaluate('document.body.innerText');
        assert.doesNotMatch(text, /\b(AC|Long rest|initiative)\b/);
        assert.strictEqual(await noSideways(page), true, 'no sideways scroll');
        assert.deepStrictEqual((await probe(page)).errors, []);
      });
    });
  }

  it('the page\'s words never say "no Plan"', async () => {
    const run = await startRec();
    await withPage({ width: 1449, height: HEIGHT }, async (page) => {
      await open(page, run);
      assert.doesNotMatch(await page.evaluate('document.body.innerText'), /no Plan/i, 'Table mode');
      await SP.tap(page, '#mRead');
      await page.waitFor('!document.getElementById("read").hidden && !!document.querySelector("#read .lab")');
      const read = await page.evaluate('document.body.innerText');
      assert.doesNotMatch(read, /no Plan/i, 'Read mode');
      assert.match(read, /from the record/i, 'Read mode says what it runs on (its head is in capitals)');
      assert.match(read, /Session 15: built from Session 14's Wrap-Up/, 'Read mode names the record it is built from');
    });
  });

  // Fight here puts a scene's panel up and spends its PC plan as ▶ does: the crew planned there stands there, for the
  // chip and the players' screen alike (a bug found porting these: the chip read the place alone, or the crew there while
  // the players saw nobody)
  it('Fight here at the Salt Inn ticks the crew in once', async () => {
    const run = await startRec();
    await withPage({ width: 1449, height: HEIGHT }, async (page) => {
      await open(page, run);
      const key = await newScene(page, 'The Salt Inn');
      await SP.startFightHere(page, key, { planned: false });
      await page.waitFor('document.querySelector("#side .fin .gchip")');
      const p = await probe(page);
      assert.deepStrictEqual(p.fight.rows.filter((r) => r.kind === 'pc').map((r) => r.in), [true, true, true, true], 'the four stand there');
      const chips = await page.evaluate('Array.from(document.querySelectorAll("#side .fin .gchip"), (c) => c.textContent)');
      assert.strictEqual(chips.length, 1, `one chip: ${chips.join(' | ')}`);
      assert.match(chips[0], /^Joss, Mirren, Pell, Yarrow · The Salt Inn$/);
      assert.deepStrictEqual(await page.evaluate('Array.from(document.querySelectorAll("#side [data-faddgroup]"), (b) => b.textContent)'), [], 'nobody left to add');
      // the plan is spent: they stand there, and the players' panel shows them
      const st = await stateOf(run);
      assert.deepStrictEqual(st.scenes[key].pcs, [], 'the plan is spent');
      for (const r of p.fight.rows.filter((x) => x.kind === 'pc')) assert.strictEqual(st.positions[r.note] && st.positions[r.note].beat, key, r.note);
      const v = await view(run);
      assert.strictEqual(v.panels.length, 1);
      assert.strictEqual(v.panels[0].pcs.length, 4, 'the players see the crew at the fight');
      assert.ok(!(await page.evaluate('document.body.innerText')).includes('placed nowhere'), 'no stranded note');
      assert.deepStrictEqual((await probe(page)).errors, []);
    });
  });

  it('Fight here away from the crew offers the crew once, with no empty chip', async () => {
    const run = await startRec();
    await withPage({ width: 1449, height: HEIGHT }, async (page) => {
      await open(page, run);
      await newScene(page, 'The Salt Inn');
      await allHere(page);
      const fest = await newScene(page, 'Harbour Festival Grounds');
      await SP.startFightHere(page, fest, { all: false, planned: false });
      await page.waitFor('document.querySelector("#side .fadd")');
      const p = await probe(page);
      assert.deepStrictEqual(p.fight.rows.filter((r) => r.kind === 'pc').map((r) => r.in), [false, false, false, false], 'nobody stands there');
      const adds = await page.evaluate('Array.from(document.querySelectorAll("#side [data-faddgroup]"), (b) => b.textContent)');
      assert.strictEqual(adds.length, 1, `the crew offered once: ${q(adds)}`);
      // not up, the Salt Inn holds the crew's plan, not the crew: the offer says so
      assert.strictEqual(adds[0], '+ the crew planned for The Salt Inn');
      const chips = await page.evaluate('Array.from(document.querySelectorAll("#side .fin .gchip"), (c) => c.textContent)');
      assert.ok(chips.every((c) => !c.startsWith('—')), `no empty chip: ${chips.join(' | ')}`);
      await SP.tap(page, '#side [data-faddgroup]');
      await until(page, 'p.fight && p.fight.rows.filter((r) => r.kind === "pc" && r.in).length === 4');
      const after = await page.evaluate('Array.from(document.querySelectorAll("#side .fin .gchip"), (c) => c.textContent)');
      assert.strictEqual(after.filter((c) => /Joss/.test(c)).length, 1, `the crew once: ${after.join(' | ')}`);
      assert.ok(after.some((c) => c === 'Joss, Mirren, Pell, Yarrow · planned for The Salt Inn'), after.join(' | '));
      // the crew joined the fight, not the scene: the Salt Inn is not among the fight's places (it never ran there)
      const st = await stateOf(run);
      const inn = Object.keys(st.scenes).find((k) => st.scenes[k].name === 'The Salt Inn');
      assert.ok(!st.fight.groups.includes(inn), q(st.fight.groups));
      assert.ok(after.every((c) => !c.startsWith('—')), `no empty chip: ${after.join(' | ')}`);
      assert.deepStrictEqual((await probe(page)).errors, []);
    });
  });

  // A 3.4: the Table Log files itself on the first action (the old page's title box is A 3.5, dropped)
  it('the first Note files tonight\'s Table Log, once', async () => {
    const run = await startRec();
    await withPage({ width: 1449, height: HEIGHT }, async (page) => {
      await open(page, run);
      assert.strictEqual(run.filer.calls.length, 0, 'nothing filed on opening');
      await SP.tap(page, '#noteIn');
      await page.type('The crew lands at Dock Row.');
      await page.key('Enter');
      await settled(page);
      for (let i = 0; i < 50 && run.filer.calls.length === 0; i++) await page.sleep(100);
      assert.strictEqual(run.filer.calls.length, 1, 'filed on the first action');
      await SP.tap(page, '#noteIn');
      await page.type('Pell buys lamp oil.');
      await page.key('Enter');
      await settled(page);
      await page.sleep(300);
      assert.strictEqual(run.filer.calls.length, 1, 'once');
      assert.ok((await stateOf(run)).jots.some((j) => j.text === 'The crew lands at Dock Row.'));
      assert.deepStrictEqual((await probe(page)).errors, []);
    });
  });

  for (const width of [1449, 1100]) {
    it(`the players' screen shows no card text (${width})`, async () => {
      const run = await startRec();
      await withPage({ width, height: HEIGHT }, async (page) => {
        await open(page, run);
        const views = [];
        // a players' view, or the test fails: an error body holds no card text, and proves nothing (CodeRabbit #895)
        const look = async () => {
          const res = await fetch(`${run.base}api/players/view`);
          assert.strictEqual(res.status, 200);
          const v = await res.json();
          assert.ok(v && typeof v.campaign === 'string' && Array.isArray(v.panels), `a players' view: ${q(v).slice(0, 200)}`);
          views.push(q(v));
        };
        // the players' own event stream, read the whole time
        let streamed = '';
        const stream = http.get(`${run.base}api/players/events`, (res) => { res.setEncoding('utf8'); res.on('data', (c) => { streamed += c; }); });
        stream.on('error', () => {});
        await look();
        // Read mode (the record's cards, Background, Last time), and back
        await SP.tap(page, '#mRead');
        await page.sleep(300);
        await look();
        await SP.tap(page, '#mStage');
        await page.sleep(200);
        // a fight at the festival and back, then the crew put up at the Salt Inn
        const fest = await newScene(page, 'Harbour Festival Grounds');
        await SP.startFightHere(page, fest, { all: false, planned: false });
        await look();
        await SP.tap(page, '#fEnd');
        await SP.tap(page, '#fEnd');
        await until(page, '!p.fight');
        await settled(page);
        await newScene(page, 'The Salt Inn');
        await allHere(page);
        await SP.tap(page, '#dUp');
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

  // Task 11b, F11: a vault whose notes are named by their stems with `_` (Canticle's shape) shows display names
  it('a vault of underscored stems shows display names, and the Table Log names her by hers', async () => {
    const run = await startRec({ underscored: true, crlf: true });
    await withPage({ width: 1449, height: HEIGHT }, async (page) => {
      await open(page, run);
      assert.doesNotMatch(await page.evaluate('document.body.innerText'), /Mirren_Fell/);
      await newScene(page, 'Marrow Market');
      assert.match(await page.evaluate('document.getElementById("detail").innerText'), /Mirren/);
      await allHere(page);
      assert.doesNotMatch(await page.evaluate('document.body.innerText'), /Mirren_Fell/);
      // what the page wrote names her by her note's path only, never the stem as a name
      assert.doesNotMatch(JSON.stringify(await stateOf(run)), /Mirren_Fell(?!\.md)/);
      assert.deepStrictEqual((await probe(page)).errors, []);
    });
  });
});

// #897 d at one width: a fight on a night played from the record offers no Plan words
describe('the no-Plan fight\'s jot buttons', { skip: browserSkip() }, () => {
  // #897 d: a no-Plan fight offers no Plan words ("Bargain offered.", "Contingency fired."); "<name> dropped." names the
  // row that last went down (fix wave FV, D3: never one only hurt), and every jot button says it writes that line
  it(`the jot buttons on a no-Plan fight: only "<name> dropped.", for the row last down`, async () => {
    const run = await startRec();
    await withPage({ width: 1449, height: HEIGHT }, async (page) => {
      await open(page, run);
      const key = await newScene(page, 'The Salt Inn');
      await SP.startFightHere(page, key, { planned: false });
      await page.waitFor('document.querySelector("#fightCut")');
      const jots = () => page.evaluate('Array.from(document.querySelectorAll("#fightCut [data-fjot]"), (b) => [b.textContent, b.title])');
      assert.deepStrictEqual(await jots(), [], 'nobody hurt yet: no jot buttons');
      const p = await probe(page);
      const pc = p.fight.rows.find((r) => r.kind === 'pc' && r.in && typeof r.hp === 'number');
      const hit = async (n, test) => {
        await SP.fill(page, `[data-fhp="${pc.id}"]`, `-${n}`, { enter: true });
        await until(page, `(() => { const r = p.fight && p.fight.rows.find((x) => x.id === ${q(pc.id)}); return r && (${test}) && p.saved === 'Saved' && p.pending === 0; })()`);
      };
      await hit(3, `r.hp === ${pc.hp - 3}`);
      // fix wave FV, D3 changed this on purpose: hurt is not dropped; the jot comes once the row is down
      assert.deepStrictEqual(await jots(), [], 'hurt, not down: no "dropped"');
      await hit(pc.hp - 3, 'r.hp === 0');
      // this fixture is GURPS: at 0 HP a combatant is Reeling and may stay up on an HT roll (B419), so 0 HP is not down;
      // at -5xHP death is automatic, and the jot comes
      assert.deepStrictEqual(await jots(), [], 'GURPS at 0 HP: Reeling, not dropped');
      assert.ok(typeof pc.max === 'number' && pc.max > 0, `the PC row has its max HP: ${q(pc)}`);
      await hit(5 * pc.max, 'r.hp <= -5 * r.max');
      await page.waitFor('document.querySelector("#fightCut [data-fjot]")');
      const line = `${pc.name} dropped.`;
      assert.deepStrictEqual(await jots(), [[`Jot: ${line}`, `Writes "${line}" to the fight's notes`]]);
      await SP.tap(page, '#fightCut [data-fjot]');
      await settled(page);
      assert.ok((await stateOf(run)).jots.some((j) => j.text === line), 'the line is jotted');
      assert.deepStrictEqual((await probe(page)).errors, []);
    });
  });
});

// #914, by real input: a second place goes up on the players' screen as its own panel beside the crew's, a person Shown
// goes to it, a fight there holds the order on it, and ■ takes it down. The crew's panel never changes. (One run sheet,
// Task 4: each place is a scene, ▶ puts it up, ■ takes it down; the old page's drawer and its On screen ✓ retired.)
describe('more than one place on the players\' screen (#914)', { skip: browserSkip() }, () => {
  const crewPanel = (v) => v.panels.find((pn) => pn.pcs.length);
  async function crewUp(page, run) {
    await open(page, run);
    await newScene(page, 'The Salt Inn');
    await allHere(page);
    await SP.tap(page, '#dUp');
    await settled(page);
    const v = await view(run);
    assert.strictEqual(v.panels.length, 1);
    return JSON.stringify(crewPanel(v));
  }
  it('▶ on a second place adds its own panel; a person Shown goes to it; a fight there leaves the crew\'s alone; ■ takes it off', async () => {
    const run = await startRec();
    await withPage({ width: 1449, height: HEIGHT }, async (page) => {
      const crewBefore = await crewUp(page, run);
      const hd = await newScene(page, 'Harbour District');
      await SP.tap(page, '#dUp');
      await settled(page);
      let v = await view(run);
      assert.strictEqual(v.panels.length, 2, 'two panels');
      assert.strictEqual(v.layout, 'n2');
      assert.strictEqual(v.panels.find((pn) => !pn.pcs.length).caption, 'Harbour District');
      assert.strictEqual(JSON.stringify(crewPanel(v)), crewBefore, 'the crew\'s panel is as it was');
      // a person added to the live Harbour District scene, then Shown there
      await SP.tap(page, '#findIn');
      await page.type('venn');
      await page.waitFor('(() => { const f = JSON.parse(document.body.dataset.probe).find; return f && f.q === "venn" && f.busy === false; })()');
      const VENN = await page.evaluate('(() => { const r = JSON.parse(document.body.dataset.probe).find.rows.find((x) => /Odalys Venn/.test(x.path)); return r && r.path; })()');
      assert.ok(VENN, 'Find has Odalys Venn');
      await SP.tap(page, `#find [data-hit=${q(VENN)}] [data-add]`);
      await settled(page);
      // added to a scene that is up, she comes in hidden; her chip in the details shows her (the note's Show puts her
      // picture over everything instead)
      await SP.tap(page, `#detail [data-showp=${q(VENN)}]`);
      await page.waitFor(`document.querySelector(${q(`#detail [data-showp="${VENN}"]`)}).getAttribute('aria-pressed') === 'true'`);
      await settled(page);
      v = await view(run);
      assert.deepStrictEqual(v.panels.find((pn) => !pn.pcs.length).people.map((x) => x.name), ['Odalys Venn']);
      assert.deepStrictEqual(crewPanel(v).people, [], 'not on the crew\'s');
      // a fight at Harbour District, where no PC stands: the order goes on its panel; the crew's keeps its place
      await SP.startFightHere(page, hd, { all: false, planned: false });
      v = await view(run);
      assert.strictEqual(v.panels.length, 2);
      assert.ok(v.panels.find((pn) => !pn.pcs.length).order, 'the order is on Harbour District\'s panel');
      assert.strictEqual(crewPanel(v).caption, 'The Salt Inn', 'the crew\'s place is not replaced');
      await SP.tap(page, '#fEnd');
      await SP.tap(page, '#fEnd');
      await until(page, '!p.fight && p.saved === "Saved" && p.pending === 0');
      // ■ on Harbour District: the crew's panel is all that is left
      await SP.tap(page, `#scenes [data-down=${q(hd)}]`);
      await settled(page);
      v = await view(run);
      assert.strictEqual(v.panels.length, 1);
      assert.strictEqual(v.panels[0].caption, 'The Salt Inn');
      assert.deepStrictEqual((await probe(page)).errors, []);
    });
  });
});

// A 3.25 (#75): where the record left the crew, one click per PC to put them there. Built in Task 10 (the crew box's
// "left at <place>" and its button); the old page's Where they are row and its Show retired.
describe('where the record left the crew (A 3.25)', { skip: browserSkip() }, () => {
  it('the crew box says where the record left a PC (Pell, The Salt Inn), and one click puts him there with no move logged', async () => {
    const run = await startRec();
    await withPage({ width: 1449, height: HEIGHT }, async (page) => {
      await open(page, run);
      await page.waitFor('/left at The Salt Inn/i.test(document.getElementById("crew").innerText)', 3000);
      // the first PC's button, found by its words and marked so a real click can name it (cold drive D3 changed its words on
      // purpose: "Put Pell back there", one PC named)
      const ok = await page.evaluate(`(() => { const b = Array.from(document.querySelectorAll('#crew button')).find((x) => /where (they|she|he) (was|were) left|left at|^Put \\S+ back there$/i.test(x.textContent.trim())); if (!b) return false; b.setAttribute('data-test-putback', ''); return true; })()`);
      assert.ok(ok, 'a put-back button in the crew box');
      await SP.tap(page, '[data-test-putback]');
      await settled(page);
      const p = await probe(page);
      // the crew row's `at` is the scene's key: the scene made there stands at the record's place for them
      const back = p.crew.filter((c) => c.at && c.leftAt === 'Locations/The Salt Inn.md');
      assert.strictEqual(back.length, 1, `one PC put back: ${q(p.crew)}`);
      assert.strictEqual(await page.evaluate(`window.StageScenes.place(${q(back[0].at)})`), 'Locations/The Salt Inn.md', 'the scene is at the Salt Inn');
      const s = await stateOf(run);
      assert.ok(!s.events.some((l) => /\bmove/i.test(l.text || '')), `putting the crew where the record has them logs no move: ${q(s.events)}`);
    });
  });
});

// #919 / A 2.10: with no Plan, Threads lists the record's cards and the vault's open threads (Task 8); the players' screen
// holds no thread text. The old page's Hand over half is the Stage's Maps and handouts (stage-browser).
describe('Threads on a night played from the record (#919, A 2.10)', { skip: browserSkip() }, () => {
  it('the threads show, ranked near the crew, with + Make it a scene; none reach the players', async () => {
    const run = await startRec({ threads: true });
    await withPage({ width: 1449, height: HEIGHT }, async (page) => {
      await open(page, run);
      await page.waitFor('!!document.querySelector("#threads li, #threads .thread")', 3000);
      const text = await page.evaluate('document.getElementById("threads").innerText');
      assert.match(text, /What did the Lamplighter read on air, and who sent it\?/);
      assert.match(text, /Unsigned notes/);
      assert.match(text, /Make it a scene/);
      const v = JSON.stringify(await view(run));
      for (const w of ['Lamplighter read on air', 'Unsigned notes']) assert.ok(!v.includes(w), `the players' screen holds "${w}"`);
    });
  });
});

// #915 / A 3.12: a note's connections, grouped as on the player site; a click on one opens it (Task 10)
describe('a note\'s connections (#915, A 3.12)', { skip: browserSkip() }, () => {
  it('Corvin Tash: his guild and his place under their groups; a click opens the place', async () => {
    const run = await startRec();
    await withPage({ width: 1449, height: HEIGHT }, async (page) => {
      await open(page, run);
      await SP.tap(page, '#findIn');
      await page.type('corvin');
      const CORVIN = 'Characters/NPCs/Corvin Tash.md';
      await page.waitFor(`!!document.querySelector(${q(`#find [data-hit="${CORVIN}"] [data-open]`)})`);
      await SP.tap(page, `#find [data-hit="${CORVIN}"] [data-open]`);
      await page.waitFor('/Lamplighters Guild/.test((document.getElementById("noteView") || {}).textContent || "")', 3000);
      const text = await page.evaluate('document.getElementById("noteView").textContent');
      assert.match(text, /Harbour Festival Grounds/);
      // #1022: the site's own renderer draws the Connections; its links are `#note=<path>`
      await page.waitFor('!!document.querySelector("#noteView .cx.cx-live .cx-app")');
      const link = `#noteView .cx-app a[href=${q(`#note=${encodeURIComponent('Locations/Harbour Festival Grounds.md')}`)}]`;
      await SP.tap(page, link);
      await page.waitFor('(() => { const f = JSON.parse(document.body.dataset.probe).find; return f && f.open && f.open.path === "Locations/Harbour Festival Grounds.md" && f.open.loaded; })()');
      assert.match(await page.evaluate('document.getElementById("noteView").textContent'), /Corvin Tash/, 'and back the other way');
      assert.deepStrictEqual((await probe(page)).errors, []);
    });
  });
});
