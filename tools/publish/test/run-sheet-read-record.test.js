'use strict';
// The no-Plan record reader: Last time, World, Coming up, the lead card and where the crew is, from the last Wrap-Up.
const { describe, it, after } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { readRecord, ENTITY_TYPES } = require('../lib/run-sheet/read-record');
const { areaOf } = require('../lib/run-sheet/web/record-rank');
const { copyRecordFixture } = require('./helpers/record-fixture');
const { present } = require('../lib/run-sheet/present');
const { buildIndex } = require('../lib/run-sheet/notes');
const { removeFixture } = require('./helpers/systems-fixture');

const made = [];
after(() => { for (const d of made) removeFixture(d); });

const S13 = 'Chapters/Chapter 3/Sessions/Session 13/Session 13 - Unlit.md';
const S14 = 'Chapters/Chapter 3/Sessions/Session 14/Session 14 - Ledger.md';
const W14 = 'Chapters/Chapter 3/Sessions/Session 14/Session 14 - Ledger - Wrap-Up.md';
const W13 = 'Chapters/Chapter 3/Sessions/Session 13/Session 13 - Unlit - Wrap-Up.md';
const S15 = 'Chapters/Chapter 3/Sessions/Session 15/Session 15 - Next.md';
const CH3 = 'Chapters/Chapter 3/Chapter 3.md';
const loc = (n) => `Locations/${n}.md`;
const npc = (n) => `Characters/NPCs/${n}.md`;

const session = (over = {}) => ({
  index: null, title: 'Session 15', number: 15, chapter: CH3, after: S14, played: false, playDate: null, planVault: false, fromRecord: true, ...over,
});

let crlfMode = false; // the vault last opened is CRLF, so the files a test adds are too
function open({ crlf = false, drop = [] } = {}) {
  crlfMode = crlf;
  const dir = copyRecordFixture({ crlf, drop });
  made.push(dir);
  return dir;
}
// Rewrite a vault file's text (LF in, the file's own line ends out).
function edit(dir, rel, fn) {
  const f = path.join(dir, rel);
  const raw = fs.readFileSync(f, 'utf8');
  const crlf = raw.includes('\r\n');
  const out = fn(raw.replace(/\r\n/g, '\n'));
  fs.writeFileSync(f, crlf ? out.replace(/\n/g, '\r\n') : out);
}
const put = (dir, rel, text) => {
  fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
  fs.writeFileSync(path.join(dir, rel), crlfMode ? text.replace(/\r?\n/g, '\r\n') : text);
};
// The real Wrap-Up template, filed as Session 14's Wrap-Up (its session link pointed at Session 14).
const TEMPLATE_WRAP = fs.readFileSync(path.join(__dirname, '..', '..', '..', 'skills', 'shared', 'templates', 'session-wrap.md'), 'utf8')
  .replace(/\r\n/g, '\n').replace(/^session:.*$/m, 'session: "[[Session 14 - Ledger]]"');

describe('readRecord', () => {
  // Task 8: the sheet re-reads the model once the session is filed. The new index names no party of its own, so the
  // party stays the one the record gave (the latest Wrap-Up's), not an empty list: the PCs the GM placed stay on the page.
  for (const crlf of [false, true]) {
    it(`a session filed tonight keeps the record's party${crlf ? ' (CRLF)' : ''}`, () => {
      const dir = open({ crlf });
      const before = readRecord(dir, session());
      put(dir, S15, '---\ntype: session\nsession_number: 15\nchapter: "[[Chapter 3]]"\nstatus: planned\n---\n\n# Session 15 - Next\n');
      const m = readRecord(dir, session({ index: S15, title: 'Session 15 - Next' }));
      assert.ok(before.pcs.length > 0);
      assert.deepStrictEqual(m.pcs.map((p) => p.note), before.pcs.map((p) => p.note));
      assert.strictEqual(m.partyFrom, before.partyFrom);
    });
  }
  // Someone named in the last played session's Play Notes is seen on the players' screen before tonight is filed, as after.
  for (const crlf of [false, true]) {
    it(`a person named in after's Play Notes is seen before the filing and after it${crlf ? ' (CRLF)' : ''}`, () => {
      const dir = open({ crlf });
      const P14 = 'Chapters/Chapter 3/Sessions/Session 14/Session 14 - Ledger - Play Notes.md';
      put(dir, P14, '---\ntype: session-play-notes\nsession: "[[Session 14 - Ledger]]"\n---\n\n# Play Notes\n\nThe crew met Odalys Venn at the shop door.\n');
      const want = { [npc('Odalys Venn')]: 'named in Session 14' };
      assert.deepStrictEqual(readRecord(dir, session()).seenFrom, want);
      put(dir, S15, '---\ntype: session\nsession_number: 15\nchapter: "[[Chapter 3]]"\nstatus: planned\n---\n\n# Session 15 - Next\n');
      assert.deepStrictEqual(readRecord(dir, session({ index: S15, title: 'Session 15 - Next' })).seenFrom, want);
    });
  }
  it('#986: a PC\'s name on a no-Plan night is the one rule: name:, title:, the heading, then the file\'s words', () => {
    const dir = open();
    const J = 'Characters/PCs/Joss Harker.md';
    const jfile = path.join(dir, J);
    const base = fs.readFileSync(jfile, 'utf8').replace(/\r\n/g, '\n');
    const nameWith = (text) => { fs.writeFileSync(jfile, text); const m = readRecord(dir, session()); return [m.record.names[J], m.pcs.find((p) => p.note === J).name]; };
    // `title:` is the rail's alone, as before: the PCs pane keeps the PC's name or file words
    // the heading names a PC with no name:, on the rail and in the PCs pane alike
    assert.deepStrictEqual(nameWith(`${base}\n# Joss of the Harbour\n`), ['Joss of the Harbour', 'Joss of the Harbour']);
    assert.deepStrictEqual(nameWith(base.replace('type: pc', 'type: pc\ntitle: Titled Joss')), ['Titled Joss', 'Joss Harker']);
    assert.deepStrictEqual(nameWith(base), ['Joss Harker', 'Joss Harker']);
  });

  it('the header and the no-Plan line', () => {
    const dir = open();
    const m = readRecord(dir, session({ planVault: true }));
    assert.strictEqual(m.record.header, "Session 15: built from Session 14's Wrap-Up");
    assert.strictEqual(m.record.noPlanLine, 'No Plan for Session 15: this is built from the record. session-prep makes one.');
    assert.strictEqual(m.record.from, W14);
    assert.strictEqual(m.record.fromSession, S14);
    assert.strictEqual(m.record.leftOut, 'Points to land and If-they need a Plan.');
    // Task 5 fills the cards and Background (the fixture's own are pinned in 'the possible scenes' below)
    assert.ok(Array.isArray(m.record.cards) && Array.isArray(m.record.background));
    // a vault with no Plan anywhere has no such line
    assert.strictEqual(readRecord(dir, session({ planVault: false })).record.noPlanLine, null);
    // the shared core still gives the party and the cast
    assert.strictEqual(m.pcs.length, 4);
  });

  it('a played, unwrapped session says so in its header', () => {
    const dir = open();
    const m = readRecord(dir, session({ played: true, playDate: '2026-11-29' }));
    assert.strictEqual(m.record.header, 'Session 15: played 29 Nov, not wrapped up yet');
    // the same record below it
    assert.strictEqual(m.record.from, W14);
    assert.ok(m.record.lastTime.recap);
    assert.strictEqual(readRecord(dir, session({ played: true, playDate: null })).record.header, 'Session 15: played, not wrapped up yet');
  });

  it('no Wrap-Up at all: no record yet', () => {
    const dir = open({ drop: [W13, W14] });
    const m = readRecord(dir, session({ number: 1, after: null, title: 'Session 1' }));
    assert.strictEqual(m.record.header, 'Session 1: from the record, none written yet');
    assert.strictEqual(m.record.from, null);
    assert.strictEqual(m.record.fromSession, null);
    assert.strictEqual(m.record.comingUp.empty, 'No record yet: nothing is coming up.');
    assert.strictEqual(m.record.comingUp.lead, null);
    assert.strictEqual(m.record.lastTime.recap, '');
    assert.strictEqual(m.record.lastTime.playDate, null);
    assert.strictEqual(m.record.world.location, null);
  });

  for (const crlf of [false, true]) {
    const tag = crlf ? ' (CRLF)' : '';

    it(`last time is the recap's first two paragraphs and the play date${tag}`, () => {
      const m = readRecord(open({ crlf }), session());
      const { recap, playDate } = m.record.lastTime;
      assert.strictEqual(playDate, '6 Nov');
      assert.match(recap, /^The crew spent the morning at the \[\[Harbour Festival Grounds\]\]/);
      assert.match(recap, /Harl Brannock\]\] arrived before they could read it twice\.$/);
      assert.doesNotMatch(recap, /Harl took the page/);
      assert.strictEqual(recap.split(/\n\s*\n/).length, 2);
      assert.doesNotMatch(recap, /\r/);
    });

    it(`the world reads from the World State's labels${tag}`, () => {
      const w = readRecord(open({ crlf }), session()).record.world;
      assert.strictEqual(w.date, 'Day 11');
      assert.strictEqual(w.location, loc('The Salt Inn'));
      // Changed on purpose (Task 11b, F5 and F9): each World State value is shown word for word; the split into
      // sentences is the lead card's search alone
      assert.deepStrictEqual(w.threats, ["Corvin's guild wants payback. Harl is closing in on the crew."]);
      assert.deepStrictEqual(w.clocks, ['The Harbour Festival opens at dusk on Day 14. The next shift of lamplighters starts at midnight.']);
      assert.match(w.md, /Day 11/);
    });

    it(`coming up: the handoff, the intentions, and the lead card at the Harbour Festival Grounds${tag}`, () => {
      const c = readRecord(open({ crlf }), session()).record.comingUp;
      assert.strictEqual(c.empty, null);
      assert.match(c.handoff, /^The crew sits in \[\[The Salt Inn\]\] after dark/);
      assert.doesNotMatch(c.handoff, /gm-only/);
      assert.strictEqual(c.intentions.length, 2);
      assert.match(c.intentions[0], /^\*\*Festival schedule:\*\*/);
      const lead = c.lead;
      assert.strictEqual(lead.title, 'The Harbour Festival opens at dusk on Day 14.');
      assert.strictEqual(lead.clock, 'The Harbour Festival opens at dusk on Day 14.');
      assert.strictEqual(lead.place, loc('Harbour Festival Grounds'));
      assert.deepStrictEqual(lead.people, [npc('Harl Brannock'), npc('Odalys Venn')]);
      // no threat links a note or names one in full, so none is tied to the clock
      assert.deepStrictEqual(lead.hits, []);
      assert.strictEqual(lead.md, c.handoff);
    });
  }

  for (const crlf of [false, true]) {
    const tag = crlf ? ' (CRLF)' : '';
    it(`a clock naming no place gives a placeless lead and no guess${tag}`, () => {
      const dir = open({ crlf });
      edit(dir, W14, (t) => t.replace('The Harbour Festival opens at dusk on Day 14. ', ''));
      const lead = readRecord(dir, session()).record.comingUp.lead;
      assert.strictEqual(lead.title, 'The next shift of lamplighters starts at midnight.');
      assert.strictEqual(lead.place, null);
      assert.deepStrictEqual(lead.hits, []);
      assert.match(lead.md, /^The crew sits in/);
      assert.deepStrictEqual(lead.people, [npc('Harl Brannock'), npc('Odalys Venn')]);
    });

    // Changed on purpose (Task 11b, F5 and F9): the items the page shows are the label's line and its nested bullets,
    // word for word; sentences and semicolons split for the lead card's search only (the lead's title below)
    it(`World State labels may hold several items: nested bullets, each word for word${tag}`, () => {
      const dir = open({ crlf });
      edit(dir, W14, (t) => t
        .replace(/- \*\*Active threats:\*\*.*\n/, '- **Active threats:**\n  - The guild wants payback.\n  - Harl closes in; the harbourmaster waits.\n')
        .replace(/- \*\*Ticking clocks:\*\*.*\n/, '- **Ticking clocks:** The Harbour Festival opens at dusk; the lamps go out at noon.\n'));
      const w = readRecord(dir, session()).record.world;
      assert.deepStrictEqual(w.threats, ['The guild wants payback.', 'Harl closes in; the harbourmaster waits.']);
      assert.deepStrictEqual(w.clocks, ['The Harbour Festival opens at dusk; the lamps go out at noon.']);
      assert.strictEqual(readRecord(dir, session()).record.comingUp.lead.title, 'The Harbour Festival opens at dusk');
    });

    it(`where they are comes from the World State\'s Location, and each PC note gives its own${tag}`, () => {
      const w = readRecord(open({ crlf }), session()).record.whereNow;
      assert.strictEqual(w.place, loc('The Salt Inn'));
      assert.strictEqual(w.from, 'world-state');
      assert.strictEqual(w.text, 'The Salt Inn');
      assert.strictEqual(w.byPc['Characters/PCs/Pell Rowan.md'], loc('The Salt Inn'));
      assert.strictEqual(w.byPc['Characters/PCs/Joss Harker.md'], null);
      assert.deepStrictEqual(Object.keys(w.byPc).sort(), ['Joss Harker', 'Mirren Fell', 'Pell Rowan', 'Yarrow Tide'].map((n) => `Characters/PCs/${n}.md`));
    });

    // Changed on purpose (Task 8 fix round 2, the coordinator's ruling): tonight's own positions live in the state (the
    // same state file survives a restart and a played-not-wrapped reopen), so whereNow never reads tonight's Table Log.
    // It reads the latest wrapped-up session's (`after`'s) Last placed at the table first: where the crew starts tonight.
    const L14 = 'Chapters/Chapter 3/Sessions/Session 14/Session 14 - Ledger - Table Log.md';
    const whereEnded = (lines) => (t) => t.replace('## Log\n', `## Last placed at the table\n\n${lines}\n\n## Log\n`);
    it(`the last session's Table Log's Last placed at the table wins${tag}`, () => {
      const dir = open({ crlf });
      edit(dir, L14, whereEnded('- [[Mirren Fell]]: [[Marrow Market]]\n- [[Joss Harker]]: not placed'));
      const w = readRecord(dir, session()).record.whereNow;
      assert.strictEqual(w.place, loc('Marrow Market'));
      assert.strictEqual(w.from, 'table-log');
      assert.strictEqual(w.text, 'Marrow Market');
    });

    // #1011: a PC note with no Location of its own falls back to the last Table Log's line for that PC; a note's own wins
    it(`a PC with no Location line is left where the last Table Log put them${tag}`, () => {
      const dir = open({ crlf });
      edit(dir, L14, whereEnded('- [[Joss Harker]]: [[Marrow Market]]\n- [[Pell Rowan]]: [[Marrow Market]]\n- [[Mirren Fell]]: not placed'));
      const w = readRecord(dir, session()).record.whereNow;
      assert.strictEqual(w.byPc['Characters/PCs/Joss Harker.md'], loc('Marrow Market'));
      assert.strictEqual(w.byPc['Characters/PCs/Pell Rowan.md'], loc('The Salt Inn'), 'the PC note\'s own Location wins');
      assert.strictEqual(w.byPc['Characters/PCs/Mirren Fell.md'], null, 'not placed gives nothing');
    });

    // #1011 (Codex): a place named in the GM's note after the placement is not where the PC is
    it(`a place in the trailing GM's note never moves the PC${tag}`, () => {
      const dir = open({ crlf });
      edit(dir, L14, whereEnded("- [[Joss Harker]]: [[Marrow Market]]; the GM's note: ask about [[The Salt Inn]]"));
      const w = readRecord(dir, session()).record.whereNow;
      assert.strictEqual(w.byPc['Characters/PCs/Joss Harker.md'], loc('Marrow Market'));
    });

    // CodeRabbit (#1040): a PC note that HAS a Location which resolves to no place ("On the road from ...") is not "no Location"
    it(`a PC note's own Location that names no place is not replaced by the Table Log${tag}`, () => {
      const dir = open({ crlf });
      edit(dir, 'Characters/PCs/Pell Rowan.md', (t) => t.replace('**Location:** [[The Salt Inn]]', '**Location:** On the road from [[The Salt Inn]]'));
      edit(dir, L14, whereEnded('- [[Pell Rowan]]: [[Marrow Market]]'));
      const w = readRecord(dir, session()).record.whereNow;
      assert.strictEqual(w.byPc['Characters/PCs/Pell Rowan.md'], null);
    });

    // CodeRabbit (#1040): a Table Log placement is read as a Location is: a place they came from is no placement
    it(`a Table Log placement of "On the road from" a place puts no one there${tag}`, () => {
      const dir = open({ crlf });
      edit(dir, L14, whereEnded('- [[Joss Harker]]: On the road from [[The Salt Inn]]\n- [[Mirren Fell]]: back at [[Marrow Market]]'));
      const w = readRecord(dir, session()).record.whereNow;
      assert.strictEqual(w.byPc['Characters/PCs/Joss Harker.md'], null);
      assert.strictEqual(w.byPc['Characters/PCs/Mirren Fell.md'], loc('Marrow Market'));
    });

    // #1011 (Codex): the party-level place is read the same way, from placements only
    it(`a place linked only in a GM's note is not where the party is${tag}`, () => {
      const dir = open({ crlf });
      edit(dir, L14, whereEnded("- [[Mirren Fell]]: not placed; the GM's note: ask about [[Marrow Market]]"));
      const w = readRecord(dir, session()).record.whereNow;
      assert.strictEqual(w.place, loc('The Salt Inn'));
      assert.strictEqual(w.from, 'world-state');
    });

    it(`an older Table Log's Where everyone ended is read too (decision 5)${tag}`, () => {
      const dir = open({ crlf });
      edit(dir, L14, (t) => t.replace('## Log\n', '## Where everyone ended\n\n- [[Mirren Fell]]: [[Marrow Market]]\n\n## Log\n'));
      const w = readRecord(dir, session()).record.whereNow;
      assert.strictEqual(w.place, loc('Marrow Market'));
      assert.strictEqual(w.from, 'table-log');
    });

    it(`tonight's own Table Log is never read for where the crew is${tag}`, () => {
      const dir = open({ crlf });
      put(dir, S15, '---\ntype: session\nsession_number: 15\nchapter: "[[Chapter 3]]"\ndocuments:\n  table_log: "[[Session 15 - Next - Table Log]]"\n---\n\n# Session 15 - Next\n');
      put(dir, 'Chapters/Chapter 3/Sessions/Session 15/Session 15 - Next - Table Log.md',
        '---\ntype: session-table-log\nsession: "[[Session 15 - Next]]"\n---\n\n## Last placed at the table\n\n- [[Pell Rowan]]: [[Marrow Market]]\n- [[Joss Harker]]: not placed\n\n## Log\n\n- Pell went inland.\n');
      for (const played of [false, true]) {
        const w = readRecord(dir, session({ index: S15, played })).record.whereNow;
        assert.strictEqual(w.place, loc('The Salt Inn'), `played: ${played}`);
        assert.strictEqual(w.from, 'world-state');
      }
    });

    it(`the most specific place wins, by the parent chain${tag}`, () => {
      const dir = open({ crlf });
      edit(dir, L14, whereEnded('- [[Mirren Fell]]: [[Harbour District]]\n- [[Joss Harker]]: [[Dock Row]]'));
      assert.strictEqual(readRecord(dir, session()).record.whereNow.place, loc('Dock Row'));
    });

    // Changed on purpose (Task 11b, F8): the Handoff's first place now comes before the PC notes, so this test takes the
    // fixture Handoff's link out too, to leave the PC notes as the only place
    it(`with no Location anywhere but the PC notes, the PC notes give the place${tag}`, () => {
      const dir = open({ crlf });
      edit(dir, W14, (t) => t.replace('- **Location:** [[The Salt Inn]]\n', '- **Location:**\n')
        .replace('The crew sits in [[The Salt Inn]] after dark', 'The crew sits in the inn after dark'));
      const w = readRecord(dir, session()).record.whereNow;
      assert.strictEqual(w.place, loc('The Salt Inn'));
      assert.strictEqual(w.from, 'pc-notes');
    });

    it(`a template-fresh Wrap-Up gives no Coming up line and says it has no Handoff${tag}`, () => {
      const dir = open({ crlf, drop: [W13] });
      put(dir, W14, TEMPLATE_WRAP);
      edit(dir, 'Characters/PCs/Pell Rowan.md', (t) => t.replace('**Location:** [[The Salt Inn]]', '**Location:**'));
      const r = readRecord(dir, session()).record;
      assert.strictEqual(r.comingUp.empty, 'The last Wrap-Up has no Handoff yet.');
      assert.strictEqual(r.comingUp.handoff, '');
      assert.deepStrictEqual(r.comingUp.intentions, []);
      assert.strictEqual(r.comingUp.lead, null);
      assert.strictEqual(r.lastTime.recap, '');
      assert.deepStrictEqual([r.world.date, r.world.location, r.world.threats, r.world.clocks], ['', null, [], []]);
      assert.deepStrictEqual([r.whereNow.place, r.whereNow.from, r.whereNow.text], [null, null, '']);
      assert.ok(Object.values(r.whereNow.byPc).every((v) => v === null));
    });

  }

  it('two places sharing the clock word give no place, and a stop word never names one', () => {
    const dir = open();
    // Harbour District and Harbour Festival Grounds both hold "harbour"
    edit(dir, W14, (t) => t.replace(/- \*\*Ticking clocks:\*\*.*\n/, '- **Ticking clocks:** The harbour bells ring at dusk.\n'));
    const lead = readRecord(dir, session()).record.comingUp.lead;
    assert.strictEqual(lead.place, null);
    assert.deepStrictEqual(lead.hits, []);
    // "market" is a kind of place, not Marrow Market
    edit(dir, W14, (t) => t.replace(/- \*\*Ticking clocks:\*\*.*\n/, '- **Ticking clocks:** The market closes at night.\n'));
    assert.strictEqual(readRecord(dir, session()).record.comingUp.lead.place, null);
  });

  // Carried over from Task 6: a map's GM half (a `location` with `doc_type: map`, paired with the players' half) is never
  // the lead card's place and never counts in a card's places, even when a clock word names it uniquely.
  for (const crlf of [false, true]) {
    it(`a map's GM half is never the lead's place nor a card's place, even when a clock word names it${crlf ? ' (CRLF)' : ''}`, () => {
      const dir = open({ crlf });
      put(dir, loc('Lanternhall Map (GM)'), '---\ntype: location\nname: Lanternhall Map (GM)\ndoc_type: map\nplayer_version: "[[Lanternhall Map]]"\nlocation_type: building\nparent_location: "[[Harbour District]]"\n---\n\nThe GM map.\n');
      put(dir, loc('Lanternhall Map'), '---\ntype: location\nname: Lanternhall Map\ndoc_type: map\nlocation_type: building\nparent_location: "[[Harbour District]]"\n---\n\nThe players\' map.\n');
      // "lanternhall" is unique to the map pair; the clock names it, and a threat links the GM half
      edit(dir, W14, (t) => t.replace(/- \*\*Ticking clocks:\*\*.*\n/, '- **Ticking clocks:** The Lanternhall bell tolls at dusk.\n')
        .replace(/- \*\*Active threats:\*\*.*\n/, "- **Active threats:** [[Corvin Tash]] waits near [[Lanternhall Map (GM)]].\n"));
      const m = readRecord(dir, session());
      const lead = m.record.comingUp.lead;
      const gm = loc('Lanternhall Map (GM)');
      const players = loc('Lanternhall Map');
      assert.ok(lead, 'there is a lead card');
      assert.ok(lead.place !== gm && lead.place !== players, `the lead's place is ${lead.place}`);
      for (const c of [lead, ...m.record.cards]) {
        assert.ok(!(c.places || []).includes(gm) && !(c.places || []).includes(players), `a card's places hold the map: ${JSON.stringify(c.places)}`);
        assert.ok(c.place !== gm && c.place !== players, `a card's place is the map: ${c.place}`);
      }
      assert.ok(!(m.placeKeys || {})[gm], 'the GM half has no place key');
      assert.ok(!JSON.stringify(m.record.whereNow).includes('Lanternhall'));
    });
  }

  it('a word three places share gives no place, a stop word beside it changes nothing', () => {
    const dir = open();
    put(dir, loc('Harbour Gate'), '---\ntype: location\nname: Harbour Gate\nlocation_type: district\nparent_location: "[[Veyland]]"\n---\n');
    edit(dir, W14, (t) => t.replace(/- \*\*Ticking clocks:\*\*.*\n/, '- **Ticking clocks:** The bell at Harbour Gate rings.\n'));
    // "harbour" matches three places; "gate" is a stop word; none is unique, so there is none
    assert.strictEqual(readRecord(dir, session()).record.comingUp.lead.place, null);
  });

  it('a threat that names a note in full or by link ties it to the clock; a decoy sharing a common word does not', () => {
    const dir = open();
    put(dir, 'Factions/Harbour Guard.md', '---\ntype: faction\nname: Harbour Guard\n---\n\nThe festival watch.\n');
    put(dir, 'Characters/NPCs/Master Hale.md', '---\ntype: npc\nname: Master Hale\naliases:\n  - Old Hale\n---\n\nStands at the Harbour Festival Grounds.\n');
    edit(dir, W14, (t) => t.replace(/- \*\*Active threats:\*\*.*\n/, "- **Active threats:** [[Corvin Tash]]'s guild wants payback. Old Hale watches the crew. The harbour is tense.\n"));
    const lead = readRecord(dir, session()).record.comingUp.lead;
    assert.strictEqual(lead.place, loc('Harbour Festival Grounds'));
    // Corvin by link, Master Hale by alias; Harbour Guard shares only "harbour" with the threats, so it is no hit
    assert.deepStrictEqual(lead.hits, [npc('Corvin Tash'), npc('Master Hale')]);
  });

  it('areaOf walks to the settlement the place is in', () => {
    // areaOf now lives in web/record-rank.js and takes the record's loc map (test changed on purpose)
    const L = readRecord(open(), session()).record.loc;
    assert.strictEqual(areaOf(loc('The Salt Inn'), L), loc('Harbour District'));
    assert.strictEqual(areaOf(loc('Veyland'), L), loc('Veyland'));
    assert.strictEqual(areaOf(null, L), null);
  });
});

// ---- Possible scenes (Task 5; one card per line, the GM's ruling 2026-12-06). Expected titles and counts are written
// from the rules, not from the code: Threads/NPC follow-ups/Intentions only; a ticked or struck item is gone; a line that
// says there is nothing is gone; one card per line, never merged by person or by a note one hop away, titled by its bold
// lead, else the first person it names, else its own first clause. Changed on purpose (2026-12-06): the cards joined by
// person and by one-hop notes are gone with the joins (on Canticle's Session 17 one "Hawthorne Surlish" card held six
// lines and a run of links), and their tests with them.
const ODALYS = npc('Odalys Venn');
const CORVIN = npc('Corvin Tash');
const HARL = npc('Harl Brannock');
const titles = (m) => m.record.cards.map((c) => c.title);
const BASE = ['Who paid the guild', 'Unsigned notes', 'Odalys Venn', 'Harl Brannock', 'Corvin Tash', 'Guildhall visit'];

describe('the possible scenes', () => {
  for (const crlf of [false, true]) {
    const tag = crlf ? ' (CRLF)' : '';

    it(`cards come only from the three sources, one per line${tag}`, () => {
      const m = readRecord(open({ crlf }), session());
      // The ledger-page thread alone shares three words with the ticked checklist line (ledger, page, safe), and the ferry
      // toll is struck, so what is left: Who paid, Unsigned notes, the follow-ups for Odalys, Harl and Corvin, and the
      // Guildhall visit. The Festival schedule is the lead's, not a card.
      assert.deepStrictEqual(titles(m), BASE);
      assert.ok(m.record.cards.every((c) => c.items.length === 1));
      assert.deepStrictEqual(m.record.cards.map((c) => c.items[0].source), ['Unresolved Threads', 'Unresolved Threads',
        'NPCs Needing Follow-Up', 'NPCs Needing Follow-Up', 'NPCs Needing Follow-Up', 'Player-Stated Intentions']);
      const all = m.record.cards.flatMap((c) => c.items.map((i) => i.md)).join('\n');
      // PC Carry-Forward never makes a card
      assert.doesNotMatch(all, /guild's mark|Faced down|Talked Corvin|upside down|Keep watch on the Salt Inn/);
      assert.doesNotMatch(all, /\r/);
    });

    it(`two lines about one NPC are two cards, each with only its own line's notes${tag}`, () => {
      const cs = readRecord(open({ crlf }), session()).record.cards;
      const paid = cs[0];
      const odalys = cs[2];
      assert.deepStrictEqual([paid.title, paid.led], ['Who paid the guild', true]);
      assert.deepStrictEqual(paid.items, [{ md: '**Who paid the guild:** [[Odalys Venn]] swears she never paid to have the Dock Row lamp left unlit, so someone else did.', source: 'Unresolved Threads' }]);
      assert.deepStrictEqual([odalys.title, odalys.led], ['Odalys Venn', true]);
      assert.match(odalys.items[0].md, /^\*\*\[\[Odalys Venn\]\]:\*\*/);
      for (const c of [paid, odalys]) assert.deepStrictEqual([c.people, c.notes, c.places, c.named], [[ODALYS], [ODALYS], [], []]);
      const guildhall = cs[5];
      assert.deepStrictEqual([guildhall.people, guildhall.named], [[CORVIN], []]);
    });

    it(`a plain-words thread keeps its own card, titled by its own bold lead${tag}`, () => {
      const c = readRecord(open({ crlf }), session()).record.cards[1];
      assert.strictEqual(c.title, 'Unsigned notes');
      assert.deepStrictEqual([c.people, c.places, c.notes, c.named], [[], [], [], []]);
    });

    it(`a line with no bold lead is titled by the first person it names, else its first clause${tag}`, () => {
      const dir = open({ crlf });
      edit(dir, W14, (t) => t.replace('- **Unsigned notes:** someone keeps slipping the crew notes with no name on them.\n',
        '- Someone keeps slipping the crew notes with no name on them, always at dusk.\n- The harbourmaster says [[Harl Brannock]] still holds the page.\n'));
      const cs = readRecord(dir, session()).record.cards;
      const notes = cs.find((c) => /slipping/.test(c.items[0].md));
      const harl = cs.find((c) => /harbourmaster/.test(c.items[0].md));
      assert.deepStrictEqual([notes.title, notes.led], ['Someone keeps slipping the crew notes with no…', false]);
      assert.deepStrictEqual([harl.title, harl.led, harl.people], ['Harl Brannock', false, [HARL]]);
    });

    it(`a person a line names in plain words, with no link, is the only name the card adds${tag}`, () => {
      const dir = open({ crlf });
      edit(dir, W14, (t) => t.replace('- **Unsigned notes:** someone keeps', '- **Unsigned notes:** Odalys Venn keeps'));
      const c = readRecord(dir, session()).record.cards.find((x) => x.title === 'Unsigned notes');
      assert.deepStrictEqual([c.people, c.named], [[ODALYS], [ODALYS]]);
      // Odalys's own follow-up is still its own card
      assert.deepStrictEqual(titles(readRecord(dir, session())), BASE);
    });

    it(`a ticked or struck item makes no card${tag}`, () => {
      const dir = open({ crlf });
      const all = readRecord(dir, session()).record.cards.flatMap((c) => c.items.map((i) => i.md)).join('\n');
      assert.doesNotMatch(all, /ferry toll/i); // struck through
      assert.doesNotMatch(all, /Ledger page:/); // ticked: ledger, page, safe shared with the [x] line, and no other item shares as many
      // un-tick the checklist line and the ledger page comes back, a card of its own
      edit(dir, W14, (t) => t.replace('- [x] ~~Decide', '- [ ] ~~Decide'));
      const m = readRecord(dir, session());
      assert.deepStrictEqual(titles(m), ['Ledger page', ...BASE]);
      assert.deepStrictEqual(m.record.cards[0].people, [ODALYS, HARL]);
      assert.doesNotMatch(m.record.cards.flatMap((c) => c.items.map((i) => i.md)).join('\n'), /ferry toll/i);
    });

    it(`a ticked line drops one item, the closer one, and on a tie drops neither${tag}`, () => {
      const dir = open({ crlf });
      const textOf = (m) => m.record.cards.flatMap((c) => c.items.map((i) => i.md)).join('\n');
      // Tie: Harl's follow-up also shares three words with the ticked line (decide, ledger, page), as the Ledger page
      // thread does (ledger, page, safe). Neither goes.
      edit(dir, W14, (t) => t.replace('decide what he does with the page tonight.', 'decide what he does with the ledger page tonight.'));
      let m = readRecord(dir, session());
      assert.match(textOf(m), /\*\*Ledger page:\*\*/);
      assert.match(textOf(m), /what he does with the ledger page/);
      assert.deepStrictEqual(titles(m), ['Ledger page', ...BASE]);
      // Harl's line now shares four (decide, ledger, page, safe): the closer one goes, the Ledger page thread stays
      edit(dir, W14, (t) => t.replace('with the ledger page tonight.', 'with the ledger page and the safe tonight.'));
      m = readRecord(dir, session());
      assert.match(textOf(m), /\*\*Ledger page:\*\*/);
      assert.doesNotMatch(textOf(m), /what he does with/);
      assert.deepStrictEqual(titles(m), ['Ledger page', ...BASE.filter((x) => x !== 'Harl Brannock')]);
    });

    it(`the festival intention is the lead card's schedule, and Guildhall visit stays a card${tag}`, () => {
      const m = readRecord(open({ crlf }), session());
      const lead = m.record.comingUp.lead;
      assert.strictEqual(lead.word, 'festival');
      assert.strictEqual(lead.schedule.length, 1);
      assert.match(lead.schedule[0], /^\*\*Festival schedule:\*\*/);
      assert.ok(m.record.cards.every((c) => c.items.every((i) => !/Festival schedule/.test(i.md))));
      assert.match(m.record.cards[5].items[0].md, /^\*\*Guildhall visit:\*\*/);
    });

    it(`Background holds the consequences and the carried item${tag}`, () => {
      const bg = readRecord(open({ crlf }), session()).record.background;
      assert.deepStrictEqual(bg.map((b) => b.from), ['Pending Consequences', 'Pending Consequences', 'Resolved Threads']);
      assert.match(bg[0].md, /^\*\*The page is gone:\*\* \[\[Harl Brannock\]\] will log the ledger page as port evidence/);
      assert.match(bg[1].md, /^\*\*Corvin's wound:\*\*/);
      // Changed on purpose (Task 11b, F1: one bullet is one line, word for word): the bullet's own full stop stays.
      assert.strictEqual(bg[2].md, "The question of who opened the chandler's safe: carried on a live list.");
      for (const b of bg) assert.doesNotMatch(b.md, /[\r\n]/);
    });

    it(`card ids are stable across two reads, and across line ends${tag}`, () => {
      const dir = open({ crlf });
      const a = readRecord(dir, session()).record.cards.map((c) => c.id);
      const b = readRecord(dir, session()).record.cards.map((c) => c.id);
      assert.deepStrictEqual(a, b);
      assert.ok(a.every((id) => /^[0-9a-f]{12}$/.test(id)));
      assert.strictEqual(new Set(a).size, a.length);
      const other = readRecord(open({ crlf: !crlf }), session()).record.cards.map((c) => c.id);
      assert.deepStrictEqual(a, other);
    });

    it(`one line in two sections is two cards with their own ids${tag}`, () => {
      const dir = open({ crlf });
      edit(dir, W14, (t) => t.replace('- **[[Corvin Tash]]:** decide what the guild learns of the scuffle.\n',
        '- **[[Corvin Tash]]:** decide what the guild learns of the scuffle.\n- **Unsigned notes:** someone keeps slipping the crew notes with no name on them.\n'));
      const cs = readRecord(dir, session()).record.cards.filter((c) => c.title === 'Unsigned notes');
      assert.deepStrictEqual(cs.map((c) => c.items[0].source), ['Unresolved Threads', 'NPCs Needing Follow-Up']);
      assert.notStrictEqual(cs[0].id, cs[1].id);
    });
  }

  it('only an item that is one struck span drops; a partly struck item is live', () => {
    const dir = open();
    edit(dir, W14, (t) => t.replace('- **Unsigned notes:** someone keeps slipping the crew notes with no name on them.',
      '- ~~Old rumour~~ the crew still hear of a masked buyer ~~maybe~~\n- ~~**Dead lead:** nothing came of it.~~'));
    const all = readRecord(dir, session()).record.cards.flatMap((c) => c.items.map((i) => i.md)).join('\n');
    assert.match(all, /masked buyer/);
    assert.doesNotMatch(all, /Dead lead/);
  });
  it('an intention naming no lead word is a card of its own, and a placeless lead has no schedule', () => {
    const dir = open();
    edit(dir, W14, (t) => t.replace('The Harbour Festival opens at dusk on Day 14. ', ''));
    const m = readRecord(dir, session());
    assert.deepStrictEqual(m.record.comingUp.lead.schedule, []);
    assert.deepStrictEqual(titles(m), [...BASE.slice(0, 5), 'Festival schedule', 'Guildhall visit']);
  });

  it('a template-fresh Wrap-Up and a missing one make no cards and no Background', () => {
    const dir = open({ drop: [W13] });
    put(dir, W14, TEMPLATE_WRAP);
    const r = readRecord(dir, session()).record;
    assert.deepStrictEqual([r.cards, r.background], [[], []]);
    const none = readRecord(open({ drop: [W13, W14] }), session({ number: 1, after: null, title: 'Session 1' })).record;
    assert.deepStrictEqual([none.cards, none.background], [[], []]);
  });
});

// ---- Task 11b: shapes the proof found on copies of real vaults (the shapes only; every word here is the fixture's own).
describe('real-vault shapes (Task 11b)', () => {
  for (const crlf of [false, true]) {
    const tag = crlf ? ' (CRLF)' : '';

    // F1: a Background line is one whole bullet, never cut into sentences; an initialism's dots are not sentence ends.
    it(`F1: a Background line is the whole bullet, initialisms and bold kept${tag}`, () => {
      const dir = open({ crlf });
      edit(dir, W14, (t) => t
        .replace("- **Corvin's wound:**", '- **The Q.R.L. charter** is lodged with the port. **Harl** has read it twice.\n- **Corvin\'s wound:**')
        .replace("- The question of who opened the chandler's safe: carried on a live list.",
          "- **The chandler's safe** was opened by a hand the crew never saw. The Q.R.L. agent was in town that week. — closed: carried on the shared list (Session 14)"));
      const bg = readRecord(dir, session()).record.background;
      assert.deepStrictEqual(bg.map((b) => b.md), [
        '**The page is gone:** [[Harl Brannock]] will log the ledger page as port evidence, so the crew cannot use it openly.',
        '**The Q.R.L. charter** is lodged with the port. **Harl** has read it twice.',
        "**Corvin's wound:** [[Corvin Tash]] was cut in the scuffle and will blame the crew to his guild.",
        "**The chandler's safe** was opened by a hand the crew never saw. The Q.R.L. agent was in town that week. — closed: carried on the shared list (Session 14)",
      ]);
    });

    // F7: a Resolved Threads entry is Background only when it says it is carried on, carried forward or still live.
    it(`F7: a closed entry holding the word "carried" is not Background${tag}`, () => {
      const dir = open({ crlf });
      edit(dir, W14, (t) => t.replace("- The question of who opened the chandler's safe: carried on a live list.\n",
        "- The question of who opened the chandler's safe: carried on a live list.\n"
        + '- Means to haul the lamp oil up from the cellar herself. — closed: Mirren carried the casks up the stair; Pell held the door. (Mirren Fell)\n'
        + '- Whether the deputy keeps his word. — closed: carried forward to the next session (Session 14)\n'
        + '- The bell-ringer\'s debt. — closed: still live on the shared list\n'
        // the open wording before "closed:" says nothing: the closure decides (Canticle's shape, found on the re-run)
        + '- The deputy\'s offer is still live at the inn. — closed: retired by the keeper: he withdrew it (Joss Harker)\n'
        // fix round 1: a "closed:" mid-sentence is no closure, and "carried on his back" is the physical sense
        + '- Whether the quay bridge holds is still live — the road is closed: the crew must go round\n'
        + '- Joss means to bring the old lamp home. — closed: Joss carried on his back the old lamp to the inn (Joss Harker)\n'
        // fix round 2: "carried on to …" carries; "re-closed:" is no closure, so the whole entry is read
        + '- Who rang the bell at noon. — closed: carried on to the next session (Session 14)\n'
        + '- The lamp-man\'s debt is still live. — re-closed: the keeper looked again\n'));
      const bg = readRecord(dir, session()).record.background.filter((b) => b.from === 'Resolved Threads').map((b) => b.md);
      assert.deepStrictEqual(bg, [
        "The question of who opened the chandler's safe: carried on a live list.",
        'Whether the deputy keeps his word. — closed: carried forward to the next session (Session 14)',
        "The bell-ringer's debt. — closed: still live on the shared list",
        'Whether the quay bridge holds is still live — the road is closed: the crew must go round',
        'Who rang the bell at noon. — closed: carried on to the next session (Session 14)',
        "The lamp-man's debt is still live. — re-closed: the keeper looked again",
      ]);
    });

    // F4 / F6: an item that only says there is nothing reads as empty: no lead from "none.", no card from "None left open".
    it(`F4: a World State value of "none." is empty: no clock, no threat, no lead${tag}`, () => {
      const dir = open({ crlf });
      edit(dir, W14, (t) => t.replace(/- \*\*Ticking clocks:\*\*.*\n/, '- **Ticking clocks:** none.\n')
        .replace(/- \*\*Active threats:\*\*.*\n/, '- **Active threats:** None.\n'));
      const r = readRecord(dir, session()).record;
      assert.deepStrictEqual([r.world.clocks, r.world.threats], [[], []]);
      assert.strictEqual(r.comingUp.lead, null);
      assert.doesNotMatch(r.world.md, /none/i);
      // the Festival schedule intention is no lead's schedule now: it is a card of its own
      assert.ok(r.cards.some((c) => c.items.some((i) => /Festival schedule/.test(i.md))));
    });

    it(`F6: an item that says nothing is open makes no card; one that only starts with a "no" word does${tag}`, () => {
      const dir = open({ crlf });
      edit(dir, W14, (t) => t.replace('- **Unsigned notes:** someone keeps slipping the crew notes with no name on them.\n',
        '- **None left open by the quay.** The lamp is lit again and the guild has gone quiet. The ledger is the port\'s.\n'
        // changed on purpose (fix round 2: "No <kind>" takes at most one of yet, left, open, remain(s), pending, new,
        // known after it): "No open threads this session." would now stay
        + '- Nothing.\n- n/a\n- —\n- No open threads yet.\n'
        + '- Nothing stops the deputy from reading the page aloud.\n- No one knows who rang the bell.\n'));
      const all = readRecord(dir, session()).record.cards.flatMap((c) => c.items.map((i) => i.md));
      assert.ok(!all.some((m) => /None left open|^Nothing\.$|^n\/a$|^—$|No open threads/.test(m)), all.join('\n'));
      assert.ok(all.includes('Nothing stops the deputy from reading the page aloud.'));
      assert.ok(all.includes('No one knows who rang the bell.'));
    });

    // F5 / F9: the in-game date and every World State value are shown word for word, links as links; the split into
    // items is for the lead card's search only.
    it(`F5: the World lines are the record's words, links rendered, never re-joined${tag}`, () => {
      const dir = open({ crlf });
      edit(dir, W14, (t) => t
        .replace('- **In-game date:** Day 11', '- **In-game date:** Day 11; three days to the [[Harbour Festival Grounds|fair]].')
        .replace(/- \*\*Active threats:\*\*.*\n/, '- **Active threats:** Corvin (the guild, the cut); Harl and the deputy; the bell-ringer.\n')
        .replace(/- \*\*Ticking clocks:\*\*.*\n/, '- **Ticking clocks:** Day 12 the market at dawn; Day 14 the Harbour Festival at dusk.\n'));
      const m = readRecord(dir, session());
      const w = m.record.world;
      assert.strictEqual(w.date, 'Day 11; three days to the [[Harbour Festival Grounds|fair]].');
      assert.deepStrictEqual(w.threats, ['Corvin (the guild, the cut); Harl and the deputy; the bell-ringer.']);
      assert.deepStrictEqual(w.clocks, ['Day 12 the market at dawn; Day 14 the Harbour Festival at dusk.']);
      assert.strictEqual(w.md, [
        '- **In-game date:** Day 11; three days to the [[Harbour Festival Grounds|fair]].',
        '- **Location:** [[The Salt Inn]]',
        '- **Active threats:** Corvin (the guild, the cut); Harl and the deputy; the bell-ringer.',
        '- **Ticking clocks:** Day 12 the market at dawn; Day 14 the Harbour Festival at dusk.',
      ].join('\n'));
      // the search still splits: the lead is the clause that names a place
      assert.strictEqual(m.record.comingUp.lead.title, 'Day 14 the Harbour Festival at dusk.');
      assert.strictEqual(m.record.comingUp.lead.place, loc('Harbour Festival Grounds'));
      // rendered: the alias shown, the link a link, no markup left
      const p = present(m, { index: buildIndex(dir) }).record.world;
      assert.match(p.dateHtml, /^Day 11; three days to the <a class="lk" data-note="Locations\/Harbour Festival Grounds\.md">fair<\/a>\.$/);
      assert.deepStrictEqual(p.clocksHtml, ['Day 12 the market at dawn; Day 14 the Harbour Festival at dusk.']);
      assert.doesNotMatch(p.mdHtml, /\[\[|\*\*/);
    });

    // Fix round 1: the In-game date is a World line like the others: nested items stay items, never joined.
    it(`F5: an In-game date of nested items keeps each as its own line${tag}`, () => {
      const dir = open({ crlf });
      edit(dir, W14, (t) => t.replace('- **In-game date:** Day 11\n', '- **In-game date:**\n  - Day 11, at dusk.\n  - Three days to the [[Harbour Festival Grounds|fair]].\n'));
      const m = readRecord(dir, session());
      const w = m.record.world;
      assert.strictEqual(w.date, 'Day 11, at dusk.\nThree days to the [[Harbour Festival Grounds|fair]].');
      assert.match(w.md, /^- \*\*In-game date:\*\*\n {2}- Day 11, at dusk\.\n {2}- Three days to the \[\[Harbour Festival Grounds\|fair\]\]\.$/m);
      const p = present(m, { index: buildIndex(dir) }).record.world;
      assert.match(p.dateHtml, /^Day 11, at dusk\.<br>Three days to the <a class="lk" [^>]*>fair<\/a>\.$/);
    });

    it(`F5: the Location line is its own words, with nested bullets kept as items${tag}`, () => {
      const dir = open({ crlf });
      edit(dir, W14, (t) => t
        .replace('- **Location:** [[The Salt Inn]]', '- **Location:** the crew at [[The Salt Inn]], with the deputy outside.')
        .replace(/- \*\*Ticking clocks:\*\*.*\n/, '- **Ticking clocks:**\n  - The Harbour Festival opens at dusk; the lamps go out.\n  - The deputy reports at noon.\n'));
      const w = readRecord(dir, session()).record.world;
      assert.strictEqual(w.location, loc('The Salt Inn'));
      assert.deepStrictEqual(w.clocks, ['The Harbour Festival opens at dusk; the lamps go out.', 'The deputy reports at noon.']);
      assert.match(w.md, /^- \*\*Location:\*\* the crew at \[\[The Salt Inn\]\], with the deputy outside\.$/m);
      assert.match(w.md, /^- \*\*Ticking clocks:\*\*\n {2}- The Harbour Festival opens at dusk; the lamps go out\.\n {2}- The deputy reports at noon\.$/m);
    });

    // F2 / F10: a name inside a longer matched name is not that person: the longest match wins.
    it(`F2: a person whose whole name is another's first name is not named inside that full name${tag}`, () => {
      const dir = open({ crlf });
      put(dir, npc('Corvin'), '---\nname: Corvin\ntype: npc\n---\n\nAn old ferryman at the festival.\n');
      const m = readRecord(dir, session());
      const corvin = m.record.cards.find((c) => c.title === 'Corvin Tash');
      assert.deepStrictEqual(corvin.people, [CORVIN]);
      assert.ok(m.record.cards.every((c) => !c.people.includes(npc('Corvin'))), JSON.stringify(m.record.cards.map((c) => c.people)));
      // said on its own, the name is his
      edit(dir, W14, (t) => t.replace('- **Unsigned notes:** someone keeps', '- **Unsigned notes:** Corvin keeps'));
      const solo = readRecord(dir, session()).record.cards.find((c) => /Unsigned notes/.test(c.items[0].md));
      assert.deepStrictEqual(solo.people, [npc('Corvin')]);
    });

    // Fix round 1: the same shape said in plain words, no link: the full name "Corvin Tash" holds "Corvin", and only
    // the longer name counts; a lone "Corvin" later in the line is the other man.
    it(`F2: a full name said without a link names only that person; the short name alone names the other${tag}`, () => {
      const dir = open({ crlf });
      put(dir, npc('Corvin'), '---\nname: Corvin\ntype: npc\n---\n\nAn old ferryman.\n');
      const LINE = '- **Unsigned notes:** someone keeps slipping the crew notes with no name on them.\n';
      const peopleOn = (line, re) => {
        edit(dir, W14, (t) => t.replace(LINE, line));
        const card = readRecord(dir, session()).record.cards.find((c) => c.items.some((i) => re.test(i.md)));
        edit(dir, W14, (t) => t.replace(line, LINE));
        return card.people;
      };
      const one = peopleOn('- **Unsigned notes:** Corvin Tash says the notes come from the quay.\n', /come from the quay/);
      assert.ok(one.includes(CORVIN) && !one.includes(npc('Corvin')), JSON.stringify(one));
      const both = peopleOn('- **The ferry:** Corvin Tash and old Corvin both want the crossing.\n', /want the crossing/);
      assert.ok(both.includes(CORVIN) && both.includes(npc('Corvin')), JSON.stringify(both));
    });

    it(`F10: an alias is not named inside another person's full name${tag}`, () => {
      const dir = open({ crlf });
      put(dir, npc('Harl Dunmore'), '---\nname: Harl Dunmore\ntype: npc\naliases: [Harl, Harl the Ferryman]\n---\n\nThe ferryman.\n');
      const m = readRecord(dir, session());
      const harl = m.record.cards.find((c) => c.title === 'Harl Brannock');
      assert.deepStrictEqual(harl.people, [HARL]);
      assert.ok(m.record.cards.every((c) => !c.people.includes(npc('Harl Dunmore'))));
    });

    it(`F2: a threat naming a full name is no hit for the man whose name is its first word${tag}`, () => {
      const dir = open({ crlf });
      put(dir, npc('Corvin'), '---\nname: Corvin\ntype: npc\n---\n\nAn old ferryman at the festival.\n');
      edit(dir, W14, (t) => t.replace(/- \*\*Active threats:\*\*.*\n/, "- **Active threats:** Corvin Tash's guild wants payback.\n"));
      const lead = readRecord(dir, session()).record.comingUp.lead;
      assert.strictEqual(lead.place, loc('Harbour Festival Grounds'));
      assert.deepStrictEqual(lead.hits, [CORVIN]);
    });

    // F11: titles, chips and people show each note's display name (name, else title, else the stem with `_` as spaces),
    // and a card's title comes only from notes its items link or name, never from a note one hop away.
    it(`F11: a card and the names map show display names, never a raw stem${tag}`, () => {
      const dir = open({ crlf });
      put(dir, npc('Ottilie_Marsh'), '---\ntype: npc\n---\n\nA bell-ringer.\n');
      put(dir, 'Items/Ferry_Charter.md', '---\ntype: item\ntitle: The Ferry Charter\n---\n');
      edit(dir, 'Characters/PCs/Pell Rowan.md', (t) => t.replace('type: pc\n', 'type: pc\nname: Pell Rowan-Ashe\n'));
      edit(dir, W14, (t) => t.replace('- **Unsigned notes:** someone keeps slipping the crew notes with no name on them.\n',
        '- **[[Ottilie_Marsh]]** rings the bell at odd hours.\n- [[Ferry_Charter]] terms are still unsigned.\n'));
      const r = readRecord(dir, session()).record;
      const ts = r.cards.map((c) => c.title);
      assert.ok(ts.includes('Ottilie Marsh'), ts.join(' | '));
      // its first clause, the link read as the note's title
      assert.ok(ts.includes('The Ferry Charter terms are still unsigned'), ts.join(' | '));
      assert.ok(ts.every((x) => !x.includes('_')), ts.join(' | '));
      assert.strictEqual(r.names[npc('Ottilie_Marsh')], 'Ottilie Marsh');
      assert.strictEqual(r.names['Items/Ferry_Charter.md'], 'The Ferry Charter');
      assert.strictEqual(r.names['Characters/PCs/Pell Rowan.md'], 'Pell Rowan-Ashe');
      assert.strictEqual(r.names['Characters/PCs/Joss Harker.md'], 'Joss Harker');
      assert.strictEqual(r.names[CORVIN], 'Corvin Tash');
      assert.strictEqual(r.names[loc('The Salt Inn')], 'The Salt Inn');
    });

    // Changed on purpose (2026-12-06, one card per line): these two joined on Dock Row, one hop away; now each is its own.
    it(`F11: two lines whose people share a place one hop away stay two cards${tag}`, () => {
      const dir = open({ crlf });
      put(dir, npc('Mags_Orrel'), '---\ntype: npc\nrelationships:\n  - target: "[[Dock Row]]"\n    type: based_at\n---\n');
      put(dir, npc('Tobin Reave'), '---\nname: Tobin Reave\ntype: npc\nrelationships:\n  - target: "[[Dock Row]]"\n    type: located_at\n---\n');
      edit(dir, W14, (t) => t.replace('- **[[Corvin Tash]]:** decide what the guild learns of the scuffle.\n',
        '- **[[Corvin Tash]]:** decide what the guild learns of the scuffle.\n- **[[Mags_Orrel]]:** decide whether she sells the oil.\n- **[[Tobin Reave]]:** decide where he sleeps tonight.\n'));
      const r = readRecord(dir, session()).record;
      const mags = r.cards.find((c) => c.items.some((i) => /Mags_Orrel/.test(i.md)));
      const tobin = r.cards.find((c) => c.items.some((i) => /Tobin Reave/.test(i.md)));
      assert.notStrictEqual(mags, tobin);
      assert.deepStrictEqual([mags.title, mags.items.length, mags.people, mags.places], ['Mags Orrel', 1, [npc('Mags_Orrel')], []]);
      assert.deepStrictEqual([tobin.title, tobin.items.length, tobin.people], ['Tobin Reave', 1, [npc('Tobin Reave')]]);
    });

    // F8: where they are: the last Table Log's Last placed at the table, the World State's Location, the first place the
    // Handoff links (never one it says they came "from"), and the PC notes only when the record says nothing of where.
    it(`F8: the Handoff's first place comes before the PC notes${tag}`, () => {
      const dir = open({ crlf });
      edit(dir, W14, (t) => t.replace('- **Location:** [[The Salt Inn]]\n', '- **Location:**\n')
        .replace('The crew sits in [[The Salt Inn]] after dark', 'The crew waits in [[Marrow Market]] after dark, a day from [[The Salt Inn]]'));
      const w = readRecord(dir, session()).record.whereNow;
      assert.deepStrictEqual([w.place, w.from, w.text], [loc('Marrow Market'), 'handoff', 'Marrow Market']);
    });

    it(`F8: a record that says the crew left a place, and names no other, puts them nowhere, whatever the PC notes say${tag}`, () => {
      const dir = open({ crlf });
      edit(dir, W14, (t) => t.replace('- **Location:** [[The Salt Inn]]', '- **Location:** the crew has walked down to the coast; [[Mirren Fell]] went ahead.')
        .replace('The crew sits in [[The Salt Inn]] after dark, arguing', 'Dawn; the crew has walked down from [[The Salt Inn]], arguing'));
      const w = readRecord(dir, session()).record.whereNow;
      // Pell's note still says The Salt Inn: that note is older than the record
      assert.strictEqual(w.byPc['Characters/PCs/Pell Rowan.md'], loc('The Salt Inn'));
      assert.deepStrictEqual([w.place, w.from, w.text], [null, null, '']);
    });

    // CodeRabbit round 2 (T5): only the "from" mention is dropped, not every mention of that place.
    it(`F8: a World State Location that places the crew at a place and later says they left from it keeps the first mention${tag}`, () => {
      const dir = open({ crlf });
      edit(dir, W14, (t) => t.replace('- **Location:** [[The Salt Inn]]\n', '- **Location:** Back at [[The Salt Inn]]. We left from [[The Salt Inn]] at dawn.\n'));
      const m = readRecord(dir, session());
      assert.strictEqual(m.record.world.location, loc('The Salt Inn'));
    });

    // Fix round 1: an item is empty only when the nothing-phrase is the whole item (or the bold heading of one, as
    // "**None left open by the quay.**" heads its gloss); any further clause keeps it.
    it(`F6: a nothing-phrase with a further clause says something, and stays${tag}`, () => {
      const keep = ['None new; the old one still ticks: the deputy rides at dawn.', 'Nothing new, but the bell rings at dusk.',
        'None pending — except the toll, due Friday.', 'No threats remain but the Guild', 'No clocks tick except the tide',
        'No threats near the Guild', 'Nothing stops the deputy from reading the page aloud.'];
      const dir = open({ crlf });
      edit(dir, W14, (t) => t.replace('- **Unsigned notes:** someone keeps slipping the crew notes with no name on them.\n',
        `${keep.map((k) => `- ${k}`).join('\n')}\n`)
        .replace(/- \*\*Ticking clocks:\*\*.*\n/, '- **Ticking clocks:** Nothing new, but the bell rings at dusk.\n'));
      const r = readRecord(dir, session()).record;
      const all = r.cards.flatMap((c) => c.items.map((i) => i.md));
      for (const k of keep) assert.ok(all.includes(k), `${k} stays: ${all.join(' | ')}`);
      assert.deepStrictEqual(r.world.clocks, ['Nothing new, but the bell rings at dusk.']);
    });

    // The GM's ruling (2026-12-06): a line that opens by saying there is nothing is no thread, whatever gloss follows it,
    // unless the rest turns against it. Changed on purpose: "None. The deputy rides at dawn." stayed (fix round 1); it now
    // drops, as "**Nothing pending.** The Marrow Market reopens at dawn." already did. The lines are real Wrap-Ups' own.
    it(`a line that opens by saying there is nothing is no card; one that turns against it is${tag}`, () => {
      const drop = ['None new stated at the table; the session stopped mid-fight.', // Canticle, Session 17
        '**None recorded.** The export ends with the party back at the [[The Salt Inn]] and states no plans for Thursday.', // Canticle, Session 13
        'None. The deputy rides at dawn.', 'Nothing new.', 'No new intentions this session.'];
      const keep = ["**None stated beyond the contract.** The crew are on the guild's security detail. [[Corvin Tash]]'s wishlist waits on money.", // Dead End, Session 13
        'No stated plans beyond the group\'s intention to travel toward the coast.', // Canticle, Session 1
        'No one knows who rang the bell.',
        'No new guards will arrive; [[Corvin Tash]] plans to break out at dawn.', // CodeRabbit round 2 (S1)
        'No new guards will arrive. [[Corvin Tash]] plans to break out at dawn.']; // the same after a full stop (Codex review)
      const dir = open({ crlf });
      edit(dir, W14, (t) => t.replace('- **Guildhall visit:**', `${[...drop, ...keep].map((k) => `- ${k}`).join('\n')}\n- **Guildhall visit:**`));
      const all = readRecord(dir, session()).record.cards.map((c) => c.items[0].md);
      for (const k of keep) assert.ok(all.includes(k), `${k} stays: ${all.join(' | ')}`);
      for (const d of drop) assert.ok(!all.includes(d), `${d} drops`);
    });

    // Canticle's Session 17 carry-forward, its own words (the run sheet's wall-of-text card, 2026-12-06): every line is a
    // card of its own, titled by its bold lead, and the intention that says nothing is none.
    it(`Canticle's Session 17 carry-forward: one card per line, no merged Surlish card${tag}`, () => {
      const dir = open({ crlf });
      const who = ['Hawthorne_Surlish', 'Charles_Ashworth', 'Marcus_Hale', 'Otto_von_Kaunitz', 'The_Shikarri', 'Yellow_Sashed_Gun_Bearer', 'Hugh_Cavendish', 'Pishi'];
      // Ashworth, Hale and Kaunitz are tied to Surlish by their relationships: the old joins merged their lines into his
      for (const n of who) put(dir, npc(n), `---\ntype: npc\n${['Charles_Ashworth', 'Marcus_Hale', 'Otto_von_Kaunitz'].includes(n) ? 'relationships:\n  - target: "[[Hawthorne_Surlish]]"\n    type: works_for\n' : ''}---\n`);
      const carry = [
        '#### Unresolved Threads', '',
        "- **The ambush at the hunt is half-exposed.** [[The_Shikarri]] confessed to Pratap that [[Hawthorne_Surlish|Surlish's]] servant paid to put Freddy at the west station and drive the tiger at him; [[Pishi]] told Katherine the [[Yellow_Sashed_Gun_Bearer|yellow-sashed man]] was put on the west side because a sahib paid.",
        '- **[[Otto_von_Kaunitz|Kaunitz]] is a vacant shell at [[Charles_Ashworth|Ashworth\'s]] hunt,** led about by servants, eating petals. Freddy asked Surlish about him openly and got hostility.',
        '- **The duel stands:** pistols, Sunday evening 16 October after the drive, [[Hugh_Cavendish|Hugh]] seconding Freddy.',
        "- **[[The_Shikarri]] has taken money from both sides** and has Pratap's promise of silence.", '',
        '#### Player-Stated Intentions', '', '- None new stated at the table; the session stopped mid-fight.', '',
        '#### NPCs Needing Follow-Up', '',
        '- **[[Hawthorne_Surlish]]:** killed the tiger and saved Adrien; his gun-bearer failed. How he plays the evening duel now.',
        "- **[[Yellow_Sashed_Gun_Bearer]]:** escape, capture or death in Session 18's opening round.",
        '- **[[Charles_Ashworth]]:** a shot fired from the grass at one of his guests, on his hunt; his response.',
        "- **[[Marcus_Hale]]:** his interest in Katherine; he is also Surlish's second at the duel (Plan).",
        '- **[[Otto_von_Kaunitz]]:** what he does or says next.', '',
      ].join('\n');
      edit(dir, W14, (t) => t.replace(/#### Unresolved Threads[\s\S]*?(?=### World State)/, carry.replace('#### NPCs Needing Follow-Up', '#### Resolved Threads\n\n#### Pending Consequences\n\n#### NPCs Needing Follow-Up') + '\n'));
      const cs = readRecord(dir, session()).record.cards;
      assert.deepStrictEqual(cs.map((c) => c.title), ['The ambush at the hunt is half-exposed', "Kaunitz is a vacant shell at Ashworth's hunt",
        'The duel stands', 'The Shikarri', 'Hawthorne Surlish', 'Yellow Sashed Gun Bearer',
        'Charles Ashworth', 'Marcus Hale', 'Otto von Kaunitz']);
      // every line opens in bold, so each shows alone; "**[[The_Shikarri]] has taken money…**" is a bold subject, not a
      // lead, so the person it names titles it
      assert.ok(cs.every((c) => c.items.length === 1 && c.led));
      const surlish = cs.find((c) => c.title === 'Hawthorne Surlish');
      assert.deepStrictEqual([surlish.people, surlish.places], [[npc('Hawthorne_Surlish')], []]);
      // Hale's line says "Surlish" in plain words: Surlish is the one name his card adds under the line
      assert.deepStrictEqual(cs.find((c) => c.title === 'Marcus Hale').named, [npc('Hawthorne_Surlish')]);
      assert.ok(cs.every((c) => !/None new stated/.test(c.items[0].md)));
    });

    // Task 12, F2: a bold nothing-heading keeps its item, heading and all, whenever the rest turns against it (still,
    // except, but…), named or not: keeping a finished item costs a glance, dropping a live one loses it. A rest with no
    // such word glosses why nothing is open and drops, even one that names people (Snowbound's shape: "The dragon is
    // dead, … [[Sister X]]"), and so does a plain fact with none ("The Marrow Market reopens", accepted).
    it(`F2: a bold nothing-heading over a live fact keeps the item; over a gloss it drops${tag}`, () => {
      const keep = ['**Nothing new.** Except Odalys still wants the ledger back.',
        '**No threats.** The guild still watches [[Dock Row]].',
        '**Nothing pending.** But the Marrow Market opens at dawn.',
        '**No threats.** But the bell still rings at dusk.'];
      const drop = ['**None left open by the quay.** The lamp is lit again and the guild has gone quiet.',
        '**None left open by the story.** The safe is shut, Corvin is mended and [[Harl Brannock]] has closed the case.',
        '**Nothing pending.** The Marrow Market reopens at dawn.'];
      const dir = open({ crlf });
      edit(dir, W14, (t) => t.replace('- **Unsigned notes:** someone keeps slipping the crew notes with no name on them.\n',
        `${[...keep, ...drop].map((k) => `- ${k}`).join('\n')}\n`)
        .replace(/- \*\*Active threats:\*\*.*\n/, '- **Active threats:** **No threats.** The guild still watches [[Dock Row]].\n'));
      const r = readRecord(dir, session()).record;
      const all = r.cards.flatMap((c) => c.items.map((i) => i.md));
      for (const k of keep) assert.ok(all.includes(k), `${k} stays: ${all.join(' | ')}`);
      for (const d of drop) assert.ok(!all.includes(d), `${d} drops: ${all.join(' | ')}`);
      assert.deepStrictEqual(r.world.threats, ['**No threats.** The guild still watches [[Dock Row]].']);
    });

    // Task 12 (Task 4's deferred edges): a placeholder paragraph with a block anchor after it, a bold-labelled
    // placeholder bullet, and a ';' inside quotes.
    it(`Task 4 edges: an anchored placeholder and a labelled one read as empty; a quoted ';' is no split${tag}`, () => {
      const dir = open({ crlf });
      edit(dir, W14, (t) => t
        .replace('## Narrative Recap\n', '## Narrative Recap\n\n{More recap to come, every entity [[wiki-linked]].} ^more\n')
        .replace('- **Unsigned notes:** someone keeps slipping the crew notes with no name on them.\n',
          '- **Unsigned notes:** someone keeps slipping the crew notes with no name on them.\n- **Thread name:** {what is still open}\n- **MAJOR —** {arc-level beat}\n')
        .replace(/- \*\*Ticking clocks:\*\*.*\n/, '- **Ticking clocks:** Day 14 the "Harbour Festival; the big one" opens at dusk.\n'));
      const r = readRecord(dir, session()).record;
      assert.ok(r.lastTime.recap && !/[{}]|\^more/.test(r.lastTime.recap), r.lastTime.recap);
      const all = r.cards.flatMap((c) => c.items.map((i) => i.md));
      assert.ok(!all.some((m) => /\{/.test(m)), all.join(' | '));
      assert.strictEqual(r.comingUp.lead.title, 'Day 14 the "Harbour Festival; the big one" opens at dusk.');
    });

    // CodeRabbit #895: a bullet that is all bold is a live item; a bold label with nothing after it is still empty.
    it(`a bullet written all in bold stays; a bare bold label reads as empty${tag}`, () => {
      const dir = open({ crlf });
      edit(dir, W14, (t) => t.replace('- **Unsigned notes:** someone keeps slipping the crew notes with no name on them.\n',
        '- **Find the missing courier**\n- **Thread name:**\n'));
      const all = readRecord(dir, session()).record.cards.flatMap((c) => c.items.map((i) => i.md));
      assert.ok(all.includes('**Find the missing courier**'), all.join(' | '));
      assert.ok(!all.some((m) => /Thread name/.test(m)), all.join(' | '));
    });

    // CodeRabbit #895: the same words in two sections make two cards, and each keeps an id of its own, read after read.
    it(`two cards with the same words have different ids, the same on every read${tag}`, () => {
      const dir = open({ crlf });
      edit(dir, W14, (t) => t.replace('- **Unsigned notes:** someone keeps slipping the crew notes with no name on them.\n',
        '- Wait for the morning bell.\n').replace('#### Pending Consequences\n', '- Wait for the morning bell.\n\n#### Pending Consequences\n'));
      const ids = () => readRecord(dir, session()).record.cards.filter((c) => c.items.some((i) => i.md === 'Wait for the morning bell.')).map((c) => c.id);
      const first = ids();
      assert.strictEqual(first.length, 2);
      assert.notStrictEqual(first[0], first[1]);
      assert.deepStrictEqual(ids(), first);
    });

    // CodeRabbit #895: a Handoff that says the crew left a place, with an empty World State Location, does not let a PC
    // note put them back there.
    it(`a Handoff that says the crew left a place keeps a PC note from putting them back there${tag}`, () => {
      const dir = open({ crlf });
      edit(dir, W14, (t) => t.replace('- **Location:** [[The Salt Inn]]\n', '- **Location:**\n')
        .replace('The crew sits in [[The Salt Inn]] after dark', 'The crew has left from [[The Salt Inn]] after dark'));
      const w = readRecord(dir, session()).record.whereNow;
      assert.strictEqual(w.byPc['Characters/PCs/Pell Rowan.md'], loc('The Salt Inn'));
      assert.deepStrictEqual([w.place, w.from], [null, null]);
    });

    // Final review (Important 4): a PC note "On the road from [[The Salt Inn]]" names only the place they left: no
    // fallback puts them back there, so the crew box shows no Put them back.
    it(`a PC note naming only the place they left gives no place to put them back${tag}`, () => {
      const dir = open({ crlf });
      edit(dir, 'Characters/PCs/Pell Rowan.md', (t) => t.replace('**Location:** [[The Salt Inn]]', '**Location:** On the road from [[The Salt Inn]]'));
      let w = readRecord(dir, session()).record.whereNow;
      assert.strictEqual(w.byPc['Characters/PCs/Pell Rowan.md'], null);
      // a later sentence naming the place they left, the same
      edit(dir, 'Characters/PCs/Pell Rowan.md', (t) => t.replace('**Location:** On the road from [[The Salt Inn]]', '**Location:** On the road. They came from [[The Salt Inn]] at dawn.'));
      w = readRecord(dir, session()).record.whereNow;
      assert.strictEqual(w.byPc['Characters/PCs/Pell Rowan.md'], null);
      // the place they left and the place they are: the place they are
      edit(dir, 'Characters/PCs/Pell Rowan.md', (t) => t.replace('**Location:** On the road. They came from [[The Salt Inn]] at dawn.', '**Location:** Dawn. In [[Marrow Market]], a day from [[The Salt Inn]].'));
      w = readRecord(dir, session()).record.whereNow;
      assert.strictEqual(w.byPc['Characters/PCs/Pell Rowan.md'], loc('Marrow Market'));
    });

    // Changed on purpose (2026-12-06, one card per line): these two joined on Marrow Market, titled by it; now each line is
    // its own card, titled by its own bold lead.
    it(`two lines naming one place are two cards, each titled by its own bold lead${tag}`, () => {
      const dir = open({ crlf });
      put(dir, npc('Tamsin Reed'), '---\nname: Tamsin Reed\ntype: npc\n---\n');
      put(dir, npc('Bram Kettering'), '---\nname: Bram Kettering\ntype: npc\n---\n');
      edit(dir, W14, (t) => t.replace('- **Unsigned notes:** someone keeps slipping the crew notes with no name on them.\n',
        '- **Stall fire:** [[Tamsin Reed]] watches the stalls at [[Marrow Market]].\n- **Smoke:** Bram Kettering tells Tamsin Reed about [[Marrow Market]].\n'));
      const cs = readRecord(dir, session()).record.cards;
      const fire = cs.find((c) => c.items.some((i) => /Stall fire/.test(i.md)));
      const smoke = cs.find((c) => c.items.some((i) => /Smoke/.test(i.md)));
      assert.deepStrictEqual([fire.title, fire.items.length, fire.places, fire.named], ['Stall fire', 1, [loc('Marrow Market')], []]);
      assert.deepStrictEqual([smoke.title, smoke.items.length, smoke.named], ['Smoke', 1, [npc('Bram Kettering'), npc('Tamsin Reed')]]);
    });

    it(`F1: a clock is never split at an initialism's dots${tag}`, () => {
      const dir = open({ crlf });
      edit(dir, W14, (t) => t.replace(/- \*\*Ticking clocks:\*\*.*\n/, '- **Ticking clocks:** The Q.R.L. Council marches on the Harbour Festival Grounds at noon. The bell rings at dusk.\n'));
      const lead = readRecord(dir, session()).record.comingUp.lead;
      assert.strictEqual(lead.title, 'The Q.R.L. Council marches on the Harbour Festival Grounds at noon.');
      assert.strictEqual(lead.place, loc('Harbour Festival Grounds'));
    });
  }
});

// Task 12 (Task 5's deferred minor): a card's subject types come from the ontology, and every template's type is either
// one of them or a record, a PC or a meta note, named here: a new template type fails this until it is placed.
describe('the subject types', () => {
  const NOT_SUBJECTS = new Set(['pc', 'character-story', 'chapter', 'scene', 'session', 'session-plan', 'session_wrap', 'plan',
    'adventure-brief', 'campaign_overview', 'world_flags', 'meta']);
  const dir = path.join(__dirname, '..', '..', '..', 'skills', 'shared', 'templates');
  const types = fs.readdirSync(dir).filter((f) => f.endsWith('.md')).map((f) => {
    const m = /^type:\s*(\S+)/m.exec(fs.readFileSync(path.join(dir, f), 'utf8'));
    return [f, m ? m[1] : null];
  });
  it('every template type is a subject or named as not one', () => {
    for (const [f, t] of types) assert.ok(ENTITY_TYPES.has(t) !== NOT_SUBJECTS.has(t), `${f}: ${t}`);
  });
  it('the ontology\'s entity types are subjects, and heritage and world_domain among them', () => {
    for (const t of ['npc', 'npc_group', 'creature', 'deity', 'faction', 'guild', 'location', 'item', 'relic', 'document', 'map', 'prop',
      'clue', 'event', 'ritual', 'heritage', 'world_domain']) assert.ok(ENTITY_TYPES.has(t), t);
    for (const t of ['pc', 'person', 'character', 'agent', 'plan', 'world_flags', 'session']) assert.ok(!ENTITY_TYPES.has(t), t);
  });
});

// #919, PRENTICE review 1: Hand over takes the site's papers (document, its alias handout, a prop) the player site
// publishes as a full page; a prop only as the site reveals it (withheld, it is unrevealed); never a stub, an
// unpublished note or a GM's copy
describe('the handouts Hand over may Show (#919)', () => {
  it('document, handout and a revealed prop; not a withheld prop, a stub, an unpublished note or a GM copy', () => {
    const dir = copyRecordFixture();
    made.push(dir);
    fs.mkdirSync(path.join(dir, 'Documents'), { recursive: true });
    const note = (name, fm) => fs.writeFileSync(path.join(dir, 'Documents', `${name}.md`), `---\nname: ${name}\n${fm}\n---\n\nWords.\n`);
    note('Torn Letter', 'type: document');
    note('Harbour Pass', 'type: handout');
    note('Brass Key', 'type: prop');
    note('Sealed Ledger', 'type: prop\nwithheld: true');
    note('Half Page', 'type: document\npublish: stub');
    note('Keeper Draft', 'type: document\npublish: false');
    note('Torn Letter (GM)', 'type: document');
    const m = readRecord(dir, session());
    assert.deepStrictEqual(m.showableDocs.filter((p) => p.startsWith('Documents/')),
      ['Documents/Brass Key.md', 'Documents/Harbour Pass.md', 'Documents/Torn Letter.md']);
  });
});

// #932 review: a paper under a folder player_site.hide.folders names is not on the player site, so Hand over never
// offers it, though its own page decision would publish it
describe('Hand over and hidden folders (#932 review)', () => {
  it('a document or a map under a hidden folder is not offered; the same note elsewhere is', () => {
    const dir = copyRecordFixture();
    made.push(dir);
    for (const d of ['Documents', 'Secret Papers']) fs.mkdirSync(path.join(dir, d), { recursive: true });
    const note = (d, name) => fs.writeFileSync(path.join(dir, d, `${name}.md`), `---\nname: ${name}\ntype: document\n---\n\nWords.\n`);
    note('Documents', 'Open Letter');
    note('Secret Papers', 'Hidden Letter');
    fs.writeFileSync(path.join(dir, 'Secret Papers', 'Hidden Map.md'), '---\nname: Hidden Map\ntype: document\ndoc_type: map\n---\n\nA map.\n');
    fs.writeFileSync(path.join(dir, 'Documents', 'Open Map.md'), '---\nname: Open Map\ntype: document\ndoc_type: map\n---\n\nA map.\n');
    fs.appendFileSync(path.join(dir, '_meta', 'vault-config.yaml'), '  hide:\n    folders:\n      - Secret Papers\n');
    const m = readRecord(dir, session());
    assert.ok(m.showableDocs.includes('Documents/Open Letter.md'), 'the open one is offered');
    assert.ok(!m.showableDocs.includes('Secret Papers/Hidden Letter.md'), 'the hidden one is not');
    assert.ok(m.showableMaps.includes('Documents/Open Map.md'), 'the open map is offered');
    assert.ok(!m.showableMaps.includes('Secret Papers/Hidden Map.md'), 'the hidden map is not');
  });
});

describe('#1025: Touched since the last played session', () => {
  const log = (dir, notes) => {
    fs.mkdirSync(path.join(dir, '_meta'), { recursive: true });
    fs.writeFileSync(path.join(dir, '_meta', 'touched.json'), JSON.stringify({ version: 1, notes }));
  };
  const listed = (dir) => readRecord(dir, session()).record.touched;
  it('lists the entity notes touched from the start of the last played session\'s day, newest first', () => {
    const dir = open();
    log(dir, {
      [npc('Odalys Venn')]: '2026-11-07T09:00:00Z',
      [loc('Dock Row')]: '2026-11-06T00:00:00Z',
      [npc('Sister Imry')]: '2026-11-05T23:59:59Z',
      [loc('Marrow Market')]: '2026-11-20T18:30:00Z',
    });
    const t = listed(dir);
    assert.strictEqual(t.since, 'Session 14');
    assert.deepStrictEqual(t.notes.map((n) => n.note), [loc('Marrow Market'), npc('Odalys Venn'), loc('Dock Row')]);
  });
  it('skips a PC, a note that is gone and anything that is no entity note', () => {
    const dir = open();
    log(dir, {
      'Characters/PCs/Pell Rowan.md': '2026-11-08T09:00:00Z',
      [npc('Nobody Here')]: '2026-11-08T09:00:00Z',
      [S14]: '2026-11-08T09:00:00Z',
      [npc('Odalys Venn')]: '2026-11-08T09:00:00Z',
    });
    assert.deepStrictEqual(listed(dir).notes.map((n) => n.note), [npc('Odalys Venn')]);
  });
  it('is empty with no log, a corrupt log or nothing since; a listed note is named', () => {
    const dir = open();
    assert.deepStrictEqual(listed(dir).notes, []);
    fs.mkdirSync(path.join(dir, '_meta'), { recursive: true });
    fs.writeFileSync(path.join(dir, '_meta', 'touched.json'), '{not json');
    assert.deepStrictEqual(listed(dir).notes, []);
    log(dir, { [npc('Odalys Venn')]: '2026-10-01T00:00:00Z' });
    assert.deepStrictEqual(listed(dir).notes, []);
    log(dir, { [npc('Odalys Venn')]: '2026-11-08T00:00:00Z' });
    assert.strictEqual(readRecord(dir, session()).record.names[npc('Odalys Venn')], 'Odalys Venn');
  });
  it('counts only what was touched after the wrap-up wrote, when the log says when', () => {
    const dir = open();
    fs.mkdirSync(path.join(dir, '_meta'), { recursive: true });
    fs.writeFileSync(path.join(dir, '_meta', 'touched.json'), JSON.stringify({
      version: 1,
      wrapup_at: '2026-11-07T12:00:00Z',
      notes: {
        [npc('Sister Imry')]: '2026-11-06T09:00:00Z', // after the play day began, before the wrap-up: prep or wrap-up work
        [npc('Odalys Venn')]: '2026-11-07T12:00:01Z',
        [loc('Dock Row')]: '2026-11-09T08:00:00Z',
      },
    }));
    assert.deepStrictEqual(listed(dir).notes.map((n) => n.note), [loc('Dock Row'), npc('Odalys Venn')]);
    // an earlier wrapup_at than the play day changes nothing: the later of the two cuts
    fs.writeFileSync(path.join(dir, '_meta', 'touched.json'), JSON.stringify({ version: 1, wrapup_at: '2026-11-01T00:00:00Z', notes: { [npc('Sister Imry')]: '2026-11-05T09:00:00Z' } }));
    assert.deepStrictEqual(listed(dir).notes, []);
  });
  it('a played session whose Wrap-Up is deferred is the cutoff, not the last wrapped-up one', () => {
    const dir = open();
    put(dir, S15, '---\ntype: session\nsession_number: 15\nchapter: "[[Chapter 3]]"\nstatus: played\nplay_date: "2026-11-13"\n---\n\n# Session 15 - Next\n');
    fs.mkdirSync(path.join(dir, '_meta'), { recursive: true });
    fs.writeFileSync(path.join(dir, '_meta', 'touched.json'), JSON.stringify({ version: 1, notes: {
      [npc('Sister Imry')]: '2026-11-10T09:00:00Z', // before Session 15 was played
      [npc('Odalys Venn')]: '2026-11-14T09:00:00Z',
    } }));
    const m = readRecord(dir, session({ number: 16, title: 'Session 16' })).record.touched;
    assert.strictEqual(m.since, 'Session 15');
    assert.deepStrictEqual(m.notes.map((n) => n.note), [npc('Odalys Venn')]);
  });
});
