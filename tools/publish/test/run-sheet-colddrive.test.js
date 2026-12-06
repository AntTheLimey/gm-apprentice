'use strict';
// The cold drive on copies of the GM's real campaigns (2026-12-05) found these; each fixture here has the vault's real
// note shapes, which tidy fixtures had hidden: PC and NPC notes with no `name:` and no heading, file names with `_`,
// links by file name, a scene note named only by its `# heading`, Location lines that name a planet, a city and a club in
// one sentence, threads with `**` round a link, and the threads command's PC lists by file name.
const { describe, it, after } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { readRunSheet } = require('../lib/run-sheet/read');
const { readRecord } = require('../lib/run-sheet/read-record');
const { readTableLog } = require('../lib/run-sheet/table-log');
const { forPlayers, backdropJudge } = require('../lib/run-sheet/players');
const { createTableServer, listenLocal } = require('../lib/run-sheet/server');
const { listSessions, pickSession } = require('../lib/run-sheet/sessions');
const { copyRecordFixture } = require('./helpers/record-fixture');
const { removeFixture } = require('./helpers/systems-fixture');
const RS = require('../lib/run-sheet/web/state');
const R = require('../lib/run-sheet/record');
const TH = require('../lib/run-sheet/web/threads');
const RR = require('../lib/run-sheet/web/record-rank');

const FIXTURE = path.join(__dirname, 'fixtures', 'run-sheet-app');
const PLAN = 'Chapters/Chapter 1/Sessions/Session 02/Session 02 - The Test - Plan.md';
const ADA = 'Characters/PCs/Ada Moss.md';
const BEN = 'Characters/PCs/Ben Hart.md';
const FREDDY = 'Characters/PCs/Freddy_Cavendish.md';
const HUGH = 'Characters/NPCs/Hugh_Cavendish.md';
const VARGA = 'Characters/NPCs/Count_Varga.md';
const DUEL = 'Chapters/Chapter 1/Scenes/Scene_The_Duel.md';
const CHIT = 'Documents/Ashworth_Chandernagore_Chit.md';

const made = [];
// a test's own text in the line ends of the file it edits: a Windows checkout, or a GM's notes, may be CRLF
const inEol = (fileText, text) => (fileText.includes('\r\n') ? text.replace(/\r?\n/g, '\r\n') : text);
const servers = [];
after(async () => {
  for (const s of servers) await s.close();
  for (const d of made) fs.rmSync(d, { recursive: true, force: true });
});
const write = (dir, rel, text) => {
  fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
  fs.writeFileSync(path.join(dir, rel), text);
};

// The D&D fixture with Canticle's shapes added: Freddy's PC note (frontmatter, then `## Background`: no name, no heading),
// Hugh's NPC note the same, a disguised count whose file is named for who he really is, and The Duel's scene note (named
// only by `# The Duel`, its people linked by file name).
function canticleShaped() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rs-colddrive-'));
  made.push(dir);
  fs.cpSync(FIXTURE, dir, { recursive: true });
  write(dir, FREDDY, '---\ntype: pc\ncanon_status: AUTHORITATIVE\naliases: ["Frederick Cavendish"]\nplayer_name: "Jay"\nstatus: alive\n---\n\n## Background\n\nA second son with a seat at every table.\n');
  write(dir, HUGH, '---\ntype: npc\ncanon_status: AUTHORITATIVE\nstatus: alive\n---\n\n## Overview\n\nFreddy\'s elder brother, his second.\n');
  write(dir, VARGA, '---\ntype: npc\nunmasked_name: "Count Varga"\nstatus: alive\n---\n\n## Overview\n\nA guest nobody quite placed.\n');
  write(dir, DUEL, '---\ntype: scene\ncanon_status: DRAFT\nchapter: "[[Chapter 1]]"\nstatus: planned\nplayed_in: []\nentities:\n  - "[[Freddy_Cavendish]]"\n  - "[[Hugh_Cavendish]]"\n  - "[[Count_Varga]]"\nlocations: []\nmaps: []\n---\n\n# The Duel\n\nPistols at dusk, after the hunt. See **Before the ground**.\n');
  return dir;
}
const T0 = Date.parse('2026-12-05T19:00:00.000Z');
let n = 0;
const at = () => new Date(T0 + (++n) * 60000).toISOString();
const act = (s, a) => RS.reduce(s, { id: `cd-${++n}`, ...a }, at());

describe('a person with no name of its own goes up by its file\'s name (cold drive D1)', () => {
  const dir = canticleShaped();
  const model = readRunSheet(dir, PLAN, { party: [ADA, BEN, FREDDY] });
  const duel = model.scenes.find((x) => x.sceneNote === DUEL);
  const view = (s) => forPlayers(model, s, { withheldWords: model.withheldWords, campaign: model.campaign, picId: (p) => p.replace(/\W/g, '') });

  it('the carried-over scene reads with its heading\'s name and its people by note', () => {
    assert.ok(duel, 'The Duel is a carried-over scene');
    assert.strictEqual(duel.name, 'The Duel');
    assert.deepStrictEqual(duel.people.map((p) => p.note).sort(), [VARGA, FREDDY, HUGH].sort());
  });

  // Freddy's half changed on purpose (rework lane LAN, job 3): Freddy is a PC (here not in tonight's party, as on the Plan's
  // roster), and a PC is never drawn as one of a scene's people, an NPC tile; he goes up only by being placed, as his PC tile
  it('▶ on The Duel: Hugh goes up by name, Freddy (a PC in its people) never as an NPC tile; the disguised count stays the withheld word', () => {
    let s = RS.emptyState({ stateId: 's', session: 'x', plan: PLAN });
    // as the page sends it (stage-scenes.js seed, then ▶)
    s = act(s, { type: 'sceneSeed', key: duel.key, made: 'prep', name: duel.name, people: duel.people.map((p) => p.note), hidden: [], things: [], backdrop: null, savedTo: DUEL });
    s = act(s, { type: 'sceneUp', key: duel.key, made: 'prep', companions: [] });
    const people = view(s).panels.flatMap((p) => p.people.map((x) => x.name));
    assert.ok(!people.some((x) => /Freddy|Frederick/.test(x)), JSON.stringify(people));
    assert.ok(people.includes('Hugh Cavendish'), JSON.stringify(people));
    assert.ok(people.includes(model.withheldWords.person), 'the disguise keeps its file\'s name back');
    assert.ok(!JSON.stringify(view(s)).includes('Varga'), 'never the disguised file\'s name');
    // the cast says the same to Find and the fight: his file's name as words, the players may see it
    const c = model.cast.find((x) => x.note === FREDDY);
    assert.deepStrictEqual([c.name, c.named], ['Freddy Cavendish', true]);
    assert.deepStrictEqual([model.cast.find((x) => x.note === VARGA).named], [false]);
  });
});

describe('a carried-over scene keeps its name once shown (cold drive D2)', () => {
  const dir = canticleShaped();
  const model = readRunSheet(dir, PLAN, { party: [ADA, BEN, FREDDY] });
  const duel = model.scenes.find((x) => x.sceneNote === DUEL);
  const index = { resolve: () => null };
  const sections = (s) => readTableLog(R.tableLogBody(model, s, { linkFor: R.linkFor(index), backdropSeen: backdropJudge(model, s, { keeper: { has: () => false } }) })).sections;
  const fresh = () => RS.emptyState({ stateId: 's', session: 'x', plan: PLAN });

  it('▶ as the page sends it: its beat, the Table Log and the fight bar name The Duel, never "A scene"', () => {
    let s = act(fresh(), { type: 'sceneSeed', key: duel.key, made: 'prep', name: duel.name, people: [HUGH], hidden: [], things: [], savedTo: DUEL });
    s = act(s, { type: 'sceneUp', key: duel.key, made: 'prep', companions: [] });
    assert.strictEqual(s.improvised.find((i) => i.key === duel.key).title, 'The Duel');
    const sec = sections(s);
    assert.strictEqual(sec.get('Last scene up'), "- On the players' screen: The Duel");
    assert.ok(!/A scene/.test([...sec.values()].join('\n')), 'no placeholder anywhere in the record');
    // the fight bar's label is the derived beat's title (page-common.js groupLabel)
    assert.strictEqual(RS.derive(model, s).beats.find((b) => b.key === duel.key).title, 'The Duel');
  });

  it('a state an older page wrote ("A scene", no name in the state) still reads The Duel', () => {
    let s = act(fresh(), { type: 'show', group: duel.key, note: HUGH, on: true });
    s = { ...s, improvised: s.improvised.map((i) => (i.key === duel.key ? { ...i, title: 'A scene' } : i)) };
    const sec = sections(s);
    assert.strictEqual(sec.get('Last scene up'), "- On the players' screen: The Duel");
    assert.strictEqual(RS.derive(model, s).improvised.find((i) => i.key === duel.key).title, 'The Duel');
    assert.strictEqual(RS.derive(model, s).beats.find((b) => b.key === duel.key).title, 'The Duel');
  });

  it('a Show before any seed writes no placeholder into the state', () => {
    const s = act(fresh(), { type: 'show', group: duel.key, note: HUGH, on: true });
    assert.strictEqual(s.improvised.find((i) => i.key === duel.key).title, '');
  });
});

describe('where they were left is the most specific place (cold drive D3)', () => {
  const PELL = 'Characters/PCs/Pell Rowan.md';
  const JOSS = 'Characters/PCs/Joss Harker.md';
  const W14 = 'Chapters/Chapter 3/Sessions/Session 14/Session 14 - Ledger - Wrap-Up.md';
  const session = { index: null, title: 'Session 15', number: 15, chapter: 'Chapters/Chapter 3/Chapter 3.md', after: 'Chapters/Chapter 3/Sessions/Session 14/Session 14 - Ledger.md', played: false, playDate: null, planVault: false, fromRecord: true };
  for (const crlf of [false, true]) it(`Dead End\'s shape: planet, city, club and district in one sentence, then where they lodge; a place they came back from is not where they are${crlf ? ' (CRLF)' : ''}`, () => {
    const dir = copyRecordFixture({ crlf });
    made.push(dir);
    const edit = (rel, from, to) => {
      const f = path.join(dir, rel);
      const t = fs.readFileSync(f, 'utf8');
      assert.ok(inEol(t, from), `${rel} holds ${from}`);
      fs.writeFileSync(f, t.replace(inEol(t, from), inEol(t, to)));
    };
    // the Salt Inn sits in Dock Row in the Harbour District, in Veyland; Marrow Market in Veyland
    edit('Locations/Harbour District.md', 'name: Harbour District\n', 'name: Harbour District\nparent_location: "[[Veyland]]"\n');
    edit(PELL, '**Location:** [[The Salt Inn]]', '**Location:** on [[Veyland]] (1.2G), in [[Harbour District]], at [[The Salt Inn]] in [[Dock Row]] with [[Joss Harker]], as [[Corvin Tash]]\'s guests for the evening. Lodging at the [[Marrow Market]].');
    const joss = path.join(dir, JOSS);
    const jt = fs.readFileSync(joss, 'utf8');
    fs.writeFileSync(joss, jt.replace(/(\r?\n)*$/, inEol(jt, '\n\n**Location:** on [[Veyland]] (1.2G), at the bar of the [[Marrow Market]] with [[Pell Rowan]], where the crew lodge, after the crowd turned their cab back from the [[Harbour Festival Grounds]]. St. Brannock\'s bells were ringing.\n')));
    edit(W14, '- **Location:** [[The Salt Inn]]', '- **Location:** [[Harbour District]] on [[Veyland]]. Pell is at [[The Salt Inn]], and Joss is at the [[Marrow Market]] bar.');
    const m = readRecord(dir, session);
    assert.strictEqual(m.record.whereNow.byPc[PELL], 'Locations/The Salt Inn.md');
    assert.strictEqual(m.record.whereNow.byPc[JOSS], 'Locations/Marrow Market.md');
    assert.strictEqual(m.record.world.location, 'Locations/Harbour District.md', 'the World State\'s first sentence: the district, not the world');
    removeFixture(dir);
  });
});

describe('a card with no person to name it is titled by its own words, never cut mid-thought (cold drive)', () => {
  for (const crlf of [false, true]) it(`Dead End\'s shapes: a bold lead with a colon, a bold subject in a sentence, a long plain line${crlf ? ' (CRLF)' : ''}`, () => {
    const dir = copyRecordFixture({ crlf });
    made.push(dir);
    const W14 = 'Chapters/Chapter 3/Sessions/Session 14/Session 14 - Ledger - Wrap-Up.md';
    const f = path.join(dir, W14);
    const t = fs.readFileSync(f, 'utf8');
    const from = '- **Unsigned notes:** someone keeps slipping the crew notes with no name on them.\n';
    assert.ok(t.includes(inEol(t, from)));
    fs.writeFileSync(f, t.replace(inEol(t, from), inEol(t, `${from}- **Watchers on the crew:** two figures in a van down the street and a rider on a dirt bike with binoculars.
- **The gulls on the balconies** over the square, panicked and in no registry anyone holds.
- **The crew** have taken the long supply run out past the breakwater to the far islands.
- Nobody stated a new plan at the table; the session stopped mid-fight.
`)));
    const session = { index: null, title: 'Session 15', number: 15, chapter: 'Chapters/Chapter 3/Chapter 3.md', after: 'Chapters/Chapter 3/Sessions/Session 14/Session 14 - Ledger.md', played: false, playDate: null, planVault: false, fromRecord: true };
    const titles = readRecord(dir, session).record.cards.map((c) => c.title);
    for (const want of ['Unsigned notes', 'Watchers on the crew', 'The gulls on the balconies over the square', 'The crew have taken the long supply run…', 'Nobody stated a new plan at the table']) {
      assert.ok(titles.includes(want), `${want} in ${titles.join(' | ')}`);
    }
    removeFixture(dir);
  });
});

describe('the clock ticking now reads as a heading (cold drive)', () => {
  it('Dead End\'s shape: a clock line written lower case after its label', () => {
    const dir = copyRecordFixture();
    made.push(dir);
    const W14 = 'Chapters/Chapter 3/Sessions/Session 14/Session 14 - Ledger - Wrap-Up.md';
    const f = path.join(dir, W14);
    const t = fs.readFileSync(f, 'utf8');
    const from = '- **Ticking clocks:** The Harbour Festival opens at dusk on Day 14.';
    assert.ok(t.includes(from));
    fs.writeFileSync(f, t.replace(from, '- **Ticking clocks:** the post-festival gridlock at the Harbour Festival, and the clerk\'s levy.'));
    const session = { index: null, title: 'Session 15', number: 15, chapter: 'Chapters/Chapter 3/Chapter 3.md', after: 'Chapters/Chapter 3/Sessions/Session 14/Session 14 - Ledger.md', played: false, playDate: null, planVault: false, fromRecord: true };
    const lead = readRecord(dir, session).record.comingUp.lead;
    assert.match(lead.title, /^The post-festival gridlock/);
    assert.match(lead.clock, /^the post-festival gridlock/, 'the record\'s own words are kept as written');
    removeFixture(dir);
  });
});

// Find's "Tonight's people" with nothing typed (the cold drive: Dead End listed the vault A to Z, "Aco Brownlow, Adelina
// Feliciano, Aequorea victoria"). The model as the page gets it, from the server (links as `data-note` HTML).
async function modelFrom(t) {
  const port = await listenLocal(t.server, 0);
  servers.push(t);
  return new Promise((resolve, reject) => {
    http.get({ host: '127.0.0.1', port, path: '/api/model', headers: { Host: `127.0.0.1:${port}` } }, (res) => {
      const c = [];
      res.on('data', (x) => c.push(x));
      res.on('end', () => resolve(JSON.parse(Buffer.concat(c).toString('utf8')).model));
    }).on('error', reject);
  });
}
describe('Tonight\'s people are tonight\'s (cold drive)', () => {
  it('from the record (Dead End\'s shapes): the clock, Handoff, intentions, cards and Last time\'s people, nearest first; never the vault A to Z, never a PC', async () => {
    const dir = copyRecordFixture();
    made.push(dir);
    // people nobody links tonight, named to sort first, as Dead End's do
    write(dir, 'Characters/NPCs/Aco Brownlow.md', '---\ntype: npc\nstatus: alive\n---\n\n## Overview\n\nA fixer.\n');
    write(dir, 'Characters/NPCs/Adelina Feliciano.md', '---\ntype: npc\nstatus: alive\n---\n\n## Overview\n\nA dealer.\n');
    write(dir, 'Creatures/Aequorea victoria.md', '---\ntype: creature\n---\n\nA jellyfish.\n');
    // Dead End's Handoff shape: places and people by file name, a PC linked too
    const W14 = 'Chapters/Chapter 3/Sessions/Session 14/Session 14 - Ledger - Wrap-Up.md';
    const f = path.join(dir, W14);
    const text = fs.readFileSync(f, 'utf8');
    const from = 'The crew sits in [[The Salt Inn]] after dark, arguing over [[Harl Brannock]] taking the page. [[Odalys Venn]] is upstairs and has heard all of it.';
    assert.ok(text.includes(from));
    fs.writeFileSync(f, text.replace(from, 'Session 15 opens after dark at [[The Salt Inn]], with [[Pell Rowan]] and Joss arguing over [[Harl Brannock]]\'s offer of work, and [[Odalys Venn]] upstairs.'));
    const session = pickSession(listSessions(dir), null, dir).session;
    assert.ok(session && session.fromRecord);
    const model = await modelFrom(createTableServer({ vaultPath: dir, session, deps: { delayMs: 20, log: () => {} } }));
    const where = model.record.whereNow.place;
    const list = RR.tonightPeople(model, { where });
    const names = list.map((n) => model.cast.find((c) => c.note === n).name);
    for (const no of ['Aco Brownlow', 'Adelina Feliciano', 'Aequorea victoria', 'Sister Imry']) assert.ok(!names.includes(no), `${no} in ${names}`);
    assert.ok(list.every((n) => !(model.pcs || []).some((p) => p.note === n) && model.cast.find((c) => c.note === n).type !== 'pc'), 'never a PC');
    // Harl (Dock Row) and Odalys (the Salt Inn) stand in the crew's area: first, in the Handoff's order; Corvin, with no
    // place on record, whom the cards and Last time name, after them
    assert.strictEqual(where, 'Locations/The Salt Inn.md');
    assert.deepStrictEqual(names, ['Harl Brannock', 'Odalys Venn', 'Corvin Tash']);
    // with the crew placed nowhere known, nobody is nearer: the order is the sources' (the Handoff's first)
    assert.deepStrictEqual(RR.tonightPeople(model, { where: null }).map((n) => model.cast.find((c) => c.note === n).name), ['Harl Brannock', 'Odalys Venn', 'Corvin Tash']);
    assert.ok(list.length <= 12);
    removeFixture(dir);
  });

  it('from a Plan (the D&D fixture): the scenes up now first, then the Plan\'s other scenes, then its cast; never the vault A to Z, never a PC', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rs-colddrive-'));
    made.push(dir);
    fs.cpSync(FIXTURE, dir, { recursive: true });
    const picked = pickSession(listSessions(dir), 'Session 02 - The Test', dir);
    const model = await modelFrom(createTableServer({ vaultPath: dir, session: picked.session, party: [ADA, BEN], deps: { delayMs: 20, log: () => {} } }));
    const name = (n) => model.cast.find((c) => c.note === n).name;
    assert.deepStrictEqual(RR.tonightPeople(model).map(name), ['Brother Ash', 'Frost Wolf', 'Lucan Grey', 'Sister Fen']);
    const tower = model.scenes.find((s) => s.name === 'The Bell Tower');
    assert.deepStrictEqual(RR.tonightPeople(model, { upKeys: [tower.key] }).map(name), ['Sister Fen', 'Brother Ash', 'Frost Wolf', 'Lucan Grey']);
    // the vault's other people (Abbot Rime, the Glacier Wyrm...) are Find's to find, not tonight's
    assert.ok(!RR.tonightPeople(model).map(name).includes('Abbot Rime'));
    // nothing tied to tonight: no list
    assert.deepStrictEqual(RR.tonightPeople({ cast: model.cast, pcs: model.pcs, scenes: [], people: [] }), []);
  });

  // Final review (Minor 2): the people added during play are tonight's too: the live scenes' rosters and the people shown
  // now come first, before the ranking and the cap, so a vault NPC on the players' screen is never missing from the list.
  it('the live scenes\' rosters and the people shown now lead the list, before the cap', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rs-colddrive-'));
    made.push(dir);
    fs.cpSync(FIXTURE, dir, { recursive: true });
    const picked = pickSession(listSessions(dir), 'Session 02 - The Test', dir);
    const model = await modelFrom(createTableServer({ vaultPath: dir, session: picked.session, party: [ADA, BEN], deps: { delayMs: 20, log: () => {} } }));
    const RIME = 'Characters/NPCs/Abbot Rime.md';
    const WYRM = 'Creatures/Glacier Wyrm.md';
    // an improvised scene up with the Abbot in its roster; the Wyrm shown on its panel
    const state = { scenes: { 'pn-x': { people: [RIME], made: 'table' }, 'pn-y': { people: ['new:Odd Man', ADA], made: 'table' } },
      panels: { 'pn-x': { open: true, people: [RIME, WYRM] } } };
    const live = RR.liveNotes(state, ['pn-x']);
    assert.deepStrictEqual(live, [RIME, WYRM], 'the up scene\'s roster, then who is shown; never a made-up name; a PC is the list\'s to drop');
    const list = RR.tonightPeople(model, { live, max: 3 });
    assert.deepStrictEqual(list.slice(0, 2), [RIME, WYRM]);
    assert.strictEqual(list.length, 3);
    assert.ok(!RR.tonightPeople(model, { live: [ADA] }).includes(ADA), 'never a PC');
  });
});

describe('threads render their markdown and name a PC\'s list readably (cold drive D4)', () => {
  // the threads command's answer as Canticle gives it: a PC's list by file name, `**` round a link
  const ANSWER = {
    shared: [{ text: '**[[Hugh_Cavendish|Hugh]] has left the hunt** and taken the second carriage.', hidden: false, party: true, involves: [] }],
    pcs: [{ pc: FREDDY, name: 'Freddy_Cavendish', threads: [{ text: '**The duel is set:** [[Hugh_Cavendish]] stands second.', hidden: false }] }],
    dormant: [],
  };

  it('a PC\'s list goes by readable words, its id unchanged; a move\'s line names the list so', () => {
    const items = TH.itemsOf(ANSWER);
    const mine = items.find((x) => x.pc === FREDDY);
    assert.strictEqual(mine.list, 'Freddy Cavendish');
    assert.strictEqual(mine.pcName, 'Freddy Cavendish');
    assert.strictEqual(mine.id, TH.threadId('Freddy_Cavendish', ANSWER.pcs[0].threads[0].text), 'a move saved tonight still matches');
    assert.deepStrictEqual(TH.moveLines({ a: { move: 'close', text: mine.text, list: 'Freddy_Cavendish', at: '1' } }),
      ['Closed: **The duel is set:** [[Hugh_Cavendish]] stands second. (Freddy Cavendish)']);
  });

  it('/api/threads sends each thread\'s words as HTML too: bold round a link, the link by the note\'s name; the record keeps the words', async () => {
    const dir = canticleShaped();
    const picked = pickSession(listSessions(dir), 'Session 02 - The Test', dir);
    const t = createTableServer({ vaultPath: dir, session: picked.session, party: [ADA, BEN, FREDDY], threadsCmd: ['gma', 'session-context', 'v', '--threads', '--json'],
      deps: { delayMs: 20, retryMs: [20], runThreads: async () => ({ ok: true, out: JSON.stringify(ANSWER) }) } });
    const port = await listenLocal(t.server, 0);
    servers.push(t);
    const body = await new Promise((resolve, reject) => {
      http.get({ host: '127.0.0.1', port, path: '/api/threads', headers: { Host: `127.0.0.1:${port}` } }, (res) => {
        const c = [];
        res.on('data', (x) => c.push(x));
        res.on('end', () => resolve(JSON.parse(Buffer.concat(c).toString('utf8'))));
      }).on('error', reject);
    });
    const shared = body.threads.shared[0];
    assert.strictEqual(shared.text, ANSWER.shared[0].text, 'the words as the vault has them');
    assert.match(shared.html, /^<strong><a class="lk" data-note="Characters\/NPCs\/Hugh_Cavendish\.md">Hugh<\/a> has left the hunt<\/strong> and taken/);
    assert.ok(!shared.html.includes('**'), shared.html);
    const own = body.threads.pcs[0].threads[0];
    assert.match(own.html, /<strong>The duel is set:<\/strong> <a class="lk" data-note="Characters\/NPCs\/Hugh_Cavendish\.md">Hugh Cavendish<\/a> stands second\./);
    // the page's item carries it through to Threads here
    const here = TH.threadsHere(body.threads, { people: [HUGH] });
    assert.ok(here.length === 2 && here.every((x) => x.html && !x.html.includes('**')), JSON.stringify(here));
  });
});

describe('a text handout goes up as its name (cold drive D8)', () => {
  it('a paper the players may be shown, with no picture: its own heading\'s name on the panel, and handed over past grace', () => {
    const dir = canticleShaped();
    write(dir, CHIT, '---\ntype: document\ncanon_status: AUTHORITATIVE\naliases: ["Ashworth\'s Chit"]\ndocument_type: "chit (private note)"\n---\n\n# Ashworth\'s Chandernagore Chit\n\nA note in his own hand.\n');
    const model = readRunSheet(dir, PLAN, { party: [ADA, BEN] });
    // the players may be shown it (a Plan Handouts row, or the player site): as the reader lists it
    model.showableDocs = [...(model.showableDocs || []), CHIT];
    model.docNotes = { ...(model.docNotes || {}), [CHIT]: { path: CHIT, name: 'Ashworth\'s Chandernagore Chit', named: true, type: 'document', docType: '', withheld: false, portrait: null } };
    const gate = model.beats[0];
    let s = act(RS.emptyState({ stateId: 's', session: 'x', plan: PLAN }), { type: 'move', pc: ADA, to: { beat: gate.key, spot: null, title: gate.title } });
    s = act(s, { type: 'backdrop', group: gate.key, note: CHIT });
    const v = forPlayers(model, s, { withheldWords: model.withheldWords, campaign: model.campaign, picId: () => 'x' });
    assert.deepStrictEqual([v.panels[0].backdrop, v.panels[0].caption], [null, 'Ashworth\'s Chandernagore Chit']);
    // two minutes on: past the grace time
    const later = new Date(T0 + (n + 2) * 60000).toISOString();
    const d = RS.derive(model, s, { now: later, backdropSeen: backdropJudge(model, s, { keeper: { has: () => false } }) });
    assert.strictEqual(d.upPastGrace(CHIT), true, 'it was drawn, as its name');
  });

  it('the reader names a paper by its own heading, never its file name', () => {
    const dir = canticleShaped();
    write(dir, CHIT, '---\ntype: document\n---\n\n# Ashworth\'s Chandernagore Chit\n\nA note.\n');
    const { shownName } = require('../lib/run-sheet/notes');
    assert.deepStrictEqual(shownName({ type: 'document' }, '# Ashworth\'s Chandernagore Chit\n', CHIT), { name: 'Ashworth\'s Chandernagore Chit', named: true });
    assert.deepStrictEqual(shownName({ type: 'document' }, 'No heading.\n', CHIT), { name: 'Ashworth Chandernagore Chit', named: true });
  });
});
