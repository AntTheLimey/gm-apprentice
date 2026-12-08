'use strict';
// Threads on the run sheet (one run sheet spec 5.5, 5.1), in a real browser against the real server, by real input only
// (helpers/cdp.js held clicks), never dispatchEvent or .click(). The threads command's answer is a fixed one naming the
// record fixture's people and places (and a thread the record's cards already show), as `gma table --threads-cmd` gives it.
// - a Plan session: Threads is the last section, folded to one line with its counts;
// - a session from the record: Threads leads the Wings, open, the record's cards first, ranked by where the crew
//   stands now (they re-rank as a PC moves), the thread lists after without any thread a card shows;
// - Park moves a thread to dormant, marked, with Undo; a card has + Make it a scene and never Close / Park / Wake;
// - + Make it a scene makes and selects a scene with the card's place and people; Threads here lists the scene's threads
//   and a link in one opens its note; the clock card leads Tonight and makes its scene at its place.
const { describe, it, after } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { createTableServer, listenLocal } = require('../lib/run-sheet/server');
const { listSessions, pickSession, stateFileFor } = require('../lib/run-sheet/sessions');
const { browserSkip } = require('./helpers/browser');
const { withPage } = require('./helpers/cdp');
const { copyFixture, removeFixture } = require('./helpers/systems-fixture');
const { copyRecordFixture } = require('./helpers/record-fixture');

const PROBE = 'JSON.parse(document.body.dataset.probe || "null")';
const TP = `(${PROBE}).threads`;
const q = (v) => JSON.stringify(v);
const ODALYS = 'Characters/NPCs/Odalys Venn.md';
const PELL = 'Characters/PCs/Pell Rowan.md';
const FESTIVAL = 'Locations/Harbour Festival Grounds.md';
// one card per line (2026-12-06): Odalys's follow-up, and her other line, Who paid the guild
const CARD_ODALYS = '1a112659a93b';
const CARD_PAID = 'bfae9866e043';
const CARD_HARL = '210a7921373a';
const ODALYS_TEXT = 'What does [[Odalys Venn]] owe the guild?';
const IMRY = 'Characters/NPCs/Sister Imry.md';
const HIDDEN_TEXT = '[[Sister Imry]] forged the guild seal herself';

const RECORD_THREADS = {
  current: 15,
  shared: [
    // the record's "Unsigned notes" card shows this one: it is left out of the lists
    { text: 'someone keeps slipping the crew notes with no name on them', hidden: false, party: true, involves: [], age: 1, stale: false },
    { text: ODALYS_TEXT, hidden: false, party: false, involves: [], age: 3, stale: true },
    { text: 'The festival lamps at [[Harbour Festival Grounds]]', hidden: false, party: true, involves: [], age: 1, stale: false },
    { text: HIDDEN_TEXT, hidden: true, party: true, involves: [], age: 1, stale: false },
  ],
  pcs: [{ pc: PELL, name: 'Pell Rowan', threads: [{ text: 'Get the page back from [[Harl Brannock]]', hidden: false, age: 1, stale: false }] }],
  dormant: [{ text: 'The drowned bell of [[Dock Row]]', hidden: false, involves: [], since: 'Session 9' }],
  unlisted: [],
};
const PLAN_THREADS = {
  current: 2,
  shared: [
    { text: 'Who rang the bell?', hidden: false, party: true, involves: [], age: 1, stale: false },
    { text: 'The road north closes', hidden: false, party: true, involves: [], age: 4, stale: true },
  ],
  pcs: [{ pc: 'Characters/PCs/Ada Moss.md', name: 'Ada Moss', threads: [{ text: 'Find her brother', hidden: false, age: 1, stale: false }] }],
  dormant: [],
  unlisted: [],
};

const made = [];
const servers = [];
after(async () => {
  for (const t of servers) { try { await t.close(); } catch { /* closed already */ } }
  for (const d of made) removeFixture(d);
});

// Canticle's Session 17 carry-forward, its own words, in place of the record fixture's (its people as NPC notes; Ashworth,
// Hale and Kaunitz tied to Surlish, as the old joins merged them).
const SURLISH = 'Characters/NPCs/Hawthorne_Surlish.md';
const CANTICLE_CARRY = [
  '#### Unresolved Threads', '',
  "- **The ambush at the hunt is half-exposed.** [[The_Shikarri]] confessed to Pratap that [[Hawthorne_Surlish|Surlish's]] servant paid to put Freddy at the west station and drive the tiger at him; [[Pishi]] told Katherine the [[Yellow_Sashed_Gun_Bearer|yellow-sashed man]] was put on the west side because a sahib paid. The gun-bearer fired twice at Freddy and is running for the trees, still in sight.",
  '- **[[Otto_von_Kaunitz|Kaunitz]] is a vacant shell at [[Charles_Ashworth|Ashworth\'s]] hunt,** led about by servants, eating petals, snorting gunpowder, and saying he has "achieved Samapti". Freddy asked Surlish about him openly and got hostility.',
  "- **The duel stands:** pistols, Sunday evening 16 October after the drive, [[Hugh_Cavendish|Hugh]] seconding Freddy. Freddy is now wounded in the left arm, and Surlish has just saved Adrien's life in front of the whole hunt.",
  "- **[[The_Shikarri]] has taken money from both sides** and has Pratap's promise of silence.", '',
  '#### Resolved Threads', '', '#### Player-Stated Intentions', '', '- None new stated at the table; the session stopped mid-fight.', '',
  '#### Pending Consequences', '', '#### NPCs Needing Follow-Up', '',
  '- **[[Hawthorne_Surlish]]:** killed the tiger and saved Adrien; his gun-bearer failed. How he plays the evening duel now.',
  "- **[[Yellow_Sashed_Gun_Bearer]]:** escape, capture or death in Session 18's opening round.",
  '- **[[Charles_Ashworth]]:** a shot fired from the grass at one of his guests, on his hunt; his response.',
  "- **[[Marcus_Hale]]:** his interest in Katherine; he is also Surlish's second at the duel (Plan).",
  '- **[[Otto_von_Kaunitz]]:** what he does or says next.', '', '',
].join('\n');
function canticleCarry(vault) {
  for (const n of ['Hawthorne_Surlish', 'Charles_Ashworth', 'Marcus_Hale', 'Otto_von_Kaunitz', 'The_Shikarri', 'Yellow_Sashed_Gun_Bearer', 'Hugh_Cavendish', 'Pishi']) {
    const tie = ['Charles_Ashworth', 'Marcus_Hale', 'Otto_von_Kaunitz'].includes(n) ? 'relationships:\n  - target: "[[Hawthorne_Surlish]]"\n    type: works_for\n' : '';
    fs.writeFileSync(path.join(vault, 'Characters', 'NPCs', `${n}.md`), `---\ntype: npc\n${tie}---\n`);
  }
  const w = path.join(vault, 'Chapters', 'Chapter 3', 'Sessions', 'Session 14', 'Session 14 - Ledger - Wrap-Up.md');
  const t = fs.readFileSync(w, 'utf8');
  const out = t.replace(/#### Unresolved Threads[\s\S]*?(?=### World State)/, CANTICLE_CARRY);
  assert.notStrictEqual(out, t);
  fs.writeFileSync(w, out);
}

async function start(which, { carry = false, reader = true } = {}) {
  let t;
  const threadsCmd = reader ? ['gma', 'session-context', '--threads', '--json'] : null;
  if (which === 'record') {
    const vault = copyRecordFixture();
    made.push(vault);
    if (carry) canticleCarry(vault);
    const session = pickSession(listSessions(vault), null, vault).session;
    const { file, stateId } = stateFileFor(vault, session);
    t = createTableServer({ vaultPath: vault, session, stateFile: file, stateId, threadsCmd,
      deps: { delayMs: 20, log: () => {}, runThreads: async () => ({ ok: true, out: JSON.stringify(RECORD_THREADS) }) } });
  } else {
    const vault = copyFixture('run-sheet-app');
    made.push(vault);
    const picked = pickSession(listSessions(vault), 'Session 02 - The Test', vault);
    t = createTableServer({ vaultPath: vault, session: picked.session, party: ['Characters/PCs/Ada Moss.md', 'Characters/PCs/Ben Hart.md'], threadsCmd,
      deps: { delayMs: 20, log: () => {}, runThreads: async () => ({ ok: true, out: JSON.stringify(PLAN_THREADS) }) } });
  }
  const port = await listenLocal(t.server, 0);
  servers.push(t);
  const base = `http://127.0.0.1:${port}`;
  return { ...t, base, model: (await (await fetch(`${base}/api/model`)).json()).model };
}
const state = async (run) => (await (await fetch(`${run.base}/api/state`)).json()).state;
const ready = (page) => page.waitFor(`(() => { const p = ${PROBE}; return p && p.ready && p.saved === "Saved" && p.threads && p.threads.loaded && p; })()`);
const settled = (page) => page.waitFor(`(() => { const p = ${PROBE}; return p && p.pending === 0 && p.saved === "Saved" && p; })()`);
async function tap(page, sel) {
  const r = await page.click(sel);
  assert.ok(r.inView && r.hit, `click ${sel}: ${q(r)}`);
}
async function open(page, run) {
  await page.goto(`${run.base}/?probe=1`);
  return ready(page);
}
const idOf = (list, text) => require('../lib/run-sheet/web/threads').threadId(list, text);

describe('threads on the run sheet', { skip: browserSkip() }, () => {
  it('a Plan session folds Threads to one line with counts', async () => {
    const run = await start('plan');
    await withPage({}, async (page) => {
      const p = await open(page, run);
      assert.deepStrictEqual(p.errors, []);
      assert.deepStrictEqual(p.threads.left, ['find', 'pins', 'scenes', 'handouts', 'crew', 'threads']);
      assert.strictEqual(p.threads.open, false, 'folded');
      assert.strictEqual(p.threads.line, 'Threads · 3 · 1 quiet');
      await tap(page, '#threadsSum');
      await page.waitFor(`${TP}.open === true && ${TP}.rows.length === 3`);
      const text = await page.evaluate('document.getElementById("threads").textContent');
      assert.match(text, /Shared/);
      assert.match(text, /Ada Moss/);
      assert.match(text, /quiet for 4 sessions/);
    });
  });

  it('a record session puts Threads right under Scenes (the GM\'s call, 2026-12-06: the box the first screen names stays in view), cards first, ranked by the crew\'s place', async () => {
    const run = await start('record');
    await withPage({}, async (page) => {
      const p = await open(page, run);
      assert.deepStrictEqual(p.errors, []);
      assert.deepStrictEqual(p.threads.left, ['find', 'pins', 'scenes', 'threads', 'handouts', 'crew']);
      assert.strictEqual(p.threads.open, true);
      // the record has the crew at the Salt Inn: Odalys's two lines (she is there) and Harl's (Dock Row, the same district) are here
      assert.strictEqual(p.threads.where, 'Locations/The Salt Inn.md');
      assert.deepStrictEqual(p.threads.cards.slice(0, 3).sort(), [CARD_PAID, CARD_ODALYS, CARD_HARL].sort());
      // the cards come before any thread, and the thread a card shows is not listed again
      const firstThread = await page.evaluate('(() => { const all = Array.from(document.querySelectorAll("#threads [data-card], #threads [data-thread]")); return all.findIndex((e) => e.dataset.thread); })()');
      assert.strictEqual(firstThread, p.threads.cards.length);
      assert.ok(!p.threads.rows.includes(idOf('shared', RECORD_THREADS.shared[0].text)), 'a card already shows it');
      assert.ok(p.threads.rows.includes(idOf('shared', ODALYS_TEXT)));
      // Pell goes to Marrow Market (another city): the cards re-rank
      await tap(page, '#sceneNew');
      await page.type('Marrow Market');
      await tap(page, '#sceneNewGo');
      await page.waitFor(`!!document.querySelector(${q(`#detail [data-crew=${q(PELL)}]`)})`);
      await tap(page, `#detail [data-crew=${q(PELL)}]`);
      await tap(page, '#dUp');
      await page.waitFor(`${TP}.where === "Locations/Marrow Market.md"`);
      const after = (await page.evaluate(PROBE)).threads.cards;
      assert.notDeepStrictEqual(after.slice(0, 3).sort(), [CARD_PAID, CARD_ODALYS, CARD_HARL].sort(), `re-ranked: ${q(after)}`);
      assert.deepStrictEqual(after.slice(-3).sort(), [CARD_PAID, CARD_ODALYS, CARD_HARL].sort(), 'Odalys and Harl are elsewhere now');
      assert.deepStrictEqual((await page.evaluate(PROBE)).errors, []);
    });
  });

  it('Park moves the thread to dormant with Undo', async () => {
    const run = await start('record');
    const id = idOf('shared', ODALYS_TEXT);
    await withPage({}, async (page) => {
      await open(page, run);
      await tap(page, `#threads [data-thmove="park"][data-th="${id}"]`);
      await page.waitFor(`!!document.querySelector('#threads details[data-thfold="dormant"][open] [data-thread="${id}"].moved')`);
      assert.match(await page.evaluate(`document.querySelector('[data-thread="${id}"]').textContent`), /Parked/);
      await settled(page);
      const st = await state(run);
      assert.deepStrictEqual({ ...st.threadMoves[id], at: undefined }, { list: 'shared', text: ODALYS_TEXT, move: 'park', at: undefined });
      await tap(page, `#threads [data-thmove="undo"][data-th="${id}"]`);
      await page.waitFor(`!document.querySelector('#threads details[data-thfold="dormant"] [data-thread="${id}"]') && !!document.querySelector('#threads [data-thread="${id}"]:not(.moved)')`);
      await settled(page);
      assert.deepStrictEqual((await state(run)).threadMoves, {});
    });
  });

  it('an NPC follow-up card has Make it a scene and no Close', async () => {
    const run = await start('record');
    await withPage({}, async (page) => {
      await open(page, run);
      const card = `#threads [data-card="${CARD_HARL}"]`;
      assert.match(await page.evaluate(`document.querySelector('${card}').textContent`), /NPCs Needing Follow-Up/);
      assert.ok(await page.evaluate(`!!document.querySelector('${card} [data-thcard]')`));
      assert.strictEqual(await page.evaluate(`document.querySelectorAll('${card} [data-thmove]').length`), 0);
      assert.doesNotMatch(await page.evaluate(`document.querySelector('${card}').textContent`), /Close|Park|Wake/);
    });
  });

  it('Make it a scene makes and selects a scene with the card\'s place and people', async () => {
    const run = await start('record');
    await withPage({}, async (page) => {
      await open(page, run);
      await tap(page, `#threads [data-card="${CARD_ODALYS}"] [data-thcard]`);
      const key = `tm-${CARD_ODALYS}`;
      await page.waitFor(`(${PROBE}).scenes.sel === ${q(key)}`);
      await settled(page);
      const sc = (await state(run)).scenes[key];
      assert.deepStrictEqual(sc.people, [ODALYS]);
      assert.strictEqual(sc.made, 'table');
      assert.strictEqual(sc.name, 'Odalys Venn');
      assert.strictEqual(sc.from.kind, 'card');
      assert.strictEqual(sc.from.id, CARD_ODALYS);
      // a second click opens the same scene again, no second one
      await tap(page, `#threads [data-card="${CARD_ODALYS}"] [data-thcard]`);
      await settled(page);
      assert.strictEqual(Object.keys((await state(run)).scenes).filter((k) => k.startsWith('tm-')).length, 1);
      // nothing went up
      assert.ok(!((await state(run)).panels || {})[key]);
    });
  });

  it('Threads here shows the scene\'s threads and opens a note on a click', async () => {
    const run = await start('record');
    await withPage({}, async (page) => {
      await open(page, run);
      await tap(page, `#threads [data-card="${CARD_ODALYS}"] [data-thcard]`);
      await page.waitFor('!!document.querySelector("#dThreads [data-here]")');
      const here = (await page.evaluate(PROBE)).threads.here;
      assert.deepStrictEqual(here, [idOf('shared', ODALYS_TEXT)]);
      assert.match(await page.evaluate('document.getElementById("dThreads").textContent'), /quiet for 3 sessions/);
      await tap(page, `#dThreads a[data-note=${q(ODALYS)}]`);
      await page.waitFor(`((${PROBE}).find.open || {}).path === ${q(ODALYS)}`);
      // Pell placed here brings his own thread, marked with him
      await tap(page, `#detail [data-crew=${q(PELL)}]`);
      await page.waitFor(`${TP}.here.length === 2`);
      assert.match(await page.evaluate('document.getElementById("dThreads").textContent'), /Get the page back from Harl Brannock \(Pell Rowan\)/);
    });
  });

  it('a scene made from a hidden thread is named plainly, its people hidden, and the players see none of it', async () => {
    const run = await start('record');
    const id = idOf('shared', HIDDEN_TEXT);
    await withPage({}, async (page) => {
      await open(page, run);
      await tap(page, `#threads [data-thmake="${id}"]`);
      await page.waitFor(`(${PROBE}).scenes.sel === ${q(`tm-${id}`)}`);
      await settled(page);
      const sc = (await state(run)).scenes[`tm-${id}`];
      assert.strictEqual(sc.name, 'Sister Imry');
      assert.deepStrictEqual([sc.people, sc.hidden], [[IMRY], [IMRY]]);
      assert.deepStrictEqual([sc.from.hidden, sc.from.list], [true, 'shared']);
      await tap(page, '#dUp');
      await settled(page);
      const players = await (await fetch(`${run.base}/api/players/view`)).text();
      assert.ok(players.includes('panels'), players.slice(0, 200));
      assert.doesNotMatch(players, /forged|guild seal|Imry/);
    });
  });

  it('the clock card leads Tonight on a record session', async () => {
    const run = await start('record');
    await withPage({}, async (page) => {
      const p = await open(page, run);
      assert.strictEqual(p.tonight.titles[0], 'The clock ticking now');
      assert.ok(!p.tonight.titles.includes('Odalys Venn'), `the cards left Tonight: ${q(p.tonight.titles)}`);
      await tap(page, '#cards [data-thclock]');
      await page.waitFor(`String((${PROBE}).scenes.sel).startsWith("tm-clock")`);
      await settled(page);
      const key = (await page.evaluate(PROBE)).scenes.sel;
      const sc = (await state(run)).scenes[key];
      assert.strictEqual(sc.place, FESTIVAL);
      assert.deepStrictEqual(sc.people.sort(), ['Characters/NPCs/Harl Brannock.md', ODALYS].sort());
      assert.strictEqual(sc.from.kind, 'clock');
      assert.deepStrictEqual((await page.evaluate(PROBE)).errors, []);
    });
  });

  // The GM's ruling (2026-12-06), on Canticle's Session 17 carry-forward, its own words: one Threads section in two named
  // parts; one card per wrap-up line, never a merged card or a run of links; the intention that says nothing is no card.
  it('Canticle\'s carry-forward: two named parts, one card per line, no placeholder card, a scene with only its line\'s people', async () => {
    const run = await start('record', { carry: true });
    await withPage({}, async (page) => {
      const p = await open(page, run);
      assert.deepStrictEqual(p.errors, []);
      assert.deepStrictEqual(p.threads.parts, ["From last session's wrap-up", 'Open threads in the vault']);
      // nine lines, nine cards, each holding one line and no list of links
      assert.strictEqual(p.threads.cards.length, 9);
      const shape = await page.evaluate(`Array.from(document.querySelectorAll('#threads [data-card]'), (c) => ({ lines: c.querySelectorAll('.thline').length, lists: c.querySelectorAll('ul, li').length, who: (c.querySelector('.thwho') || {}).textContent || '', text: c.textContent }))`);
      assert.ok(shape.every((c) => c.lines === 1 && c.lists === 0), q(shape));
      const text = await page.evaluate('document.getElementById("threads").textContent');
      assert.doesNotMatch(text, /None new stated/);
      assert.doesNotMatch(text, /gma table|Start the sheet/);
      const surlish = shape.find((c) => /^Hawthorne Surlish: killed the tiger/.test(c.text));
      assert.ok(surlish, q(shape.map((c) => c.text)));
      assert.doesNotMatch(surlish.text, /Charles Ashworth|Marcus Hale|Kaunitz/, 'only its own line');
      // Hale's line says "Surlish" in plain words: the one name added under it
      assert.strictEqual(shape.find((c) => /^Marcus Hale:/.test(c.text)).who, 'Hawthorne Surlish');
      // T4: the source tag and + Make it a scene share one row; a line that opens in bold has no title above it
      const rowsOf = await page.evaluate(`Array.from(document.querySelectorAll('#threads [data-card]'), (c) => { const f = c.querySelector('.thcf'); const t = f && f.querySelector('.thm'); const b = f && f.querySelector('[data-thcard]');
        return { title: (c.querySelector('.thct') || {}).textContent || null, line: c.querySelector('.thline').textContent, oneRow: Boolean(t && b && Math.abs(t.getBoundingClientRect().top - b.getBoundingClientRect().top) < b.getBoundingClientRect().height) }; })`);
      assert.ok(rowsOf.every((c) => c.oneRow), q(rowsOf));
      const kaunitz = rowsOf.find((c) => /^Kaunitz is a vacant shell/.test(c.line));
      assert.ok(kaunitz && kaunitz.title === null, q(kaunitz));
      assert.ok(rowsOf.every((c) => c.title === null || !c.line.startsWith(c.title)), 'no title said twice');
      // the wrap-up's cards, then the vault's lists, each under its heading
      const order = await page.evaluate(`Array.from(document.querySelectorAll('#threads [data-thpart], #threads [data-card], #threads [data-thread]'), (e) => e.dataset.thpart || (e.dataset.card ? 'card' : 'thread'))`);
      assert.strictEqual(order[0], 'wrapup');
      assert.strictEqual(order.indexOf('vault'), order.lastIndexOf('card') + 1);
      assert.ok(order.indexOf('thread') > order.indexOf('vault'));
      // + Make it a scene on Surlish's card: a scene with Surlish alone, never the people of the lines once merged with his
      const id = await page.evaluate(`Array.from(document.querySelectorAll('#threads [data-card]')).find((c) => /^Hawthorne Surlish: killed/.test(c.textContent)).dataset.card`);
      await tap(page, `#threads [data-card="${id}"] [data-thcard]`);
      await page.waitFor(`(${PROBE}).scenes.sel === ${q(`tm-${id}`)}`);
      await settled(page);
      const sc = (await state(run)).scenes[`tm-${id}`];
      assert.deepStrictEqual([sc.name, sc.people], ['Hawthorne Surlish', [SURLISH]]);
    });
  });

  it('wrap-up cards that cannot be read say so in their own part; the vault part still draws', async () => {
    const run = await start('record');
    await withPage({}, async (page) => {
      await open(page, run);
      // the cards' ranking fails in the page (the one step between the record and the cards)
      await page.evaluate('window.RunSheetRecordRank.rankCards = () => { throw new Error("no ranking"); }; window.StagePage.render()');
      await page.waitFor('!!document.querySelector(\'#threads [data-thwhy="wrapup"]\')');
      assert.strictEqual((await page.evaluate('document.querySelector(\'#threads [data-thwhy="wrapup"]\').textContent')).trim(), "Last session's wrap-up threads couldn't be read: no ranking.");
      const p = await page.evaluate(PROBE);
      assert.deepStrictEqual(p.threads.parts, ["From last session's wrap-up", 'Open threads in the vault']);
      assert.deepStrictEqual(p.threads.cards, []);
      assert.ok(p.threads.rows.length > 0, 'the vault\'s threads still listed');
    });
  });

  it('with no thread reader, the vault part says the threads could not be read and why, never a command to run', async () => {
    const run = await start('record', { reader: false });
    await withPage({}, async (page) => {
      // no thread lists to load: `open` would wait for them
      await page.goto(`${run.base}/?probe=1`);
      await page.waitFor('!!document.querySelector("#threads .thwhy")');
      const p = await page.evaluate(PROBE);
      assert.deepStrictEqual(p.threads.parts, ["From last session's wrap-up", 'Open threads in the vault']);
      const why = await page.evaluate('document.querySelector("#threads .thwhy").textContent');
      assert.strictEqual(why.trim(), "The vault's open threads couldn't be read: this copy of the run sheet has no thread reader beside it.");
      assert.doesNotMatch(await page.evaluate('document.getElementById("threads").textContent'), /gma table|Start the sheet/);
    });
  });
});
