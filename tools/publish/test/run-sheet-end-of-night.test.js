'use strict';
// End of night (spec 5.7): the system's end-of-session step per system (end-of-night.js), and the model's own, read
// with the House Rules from the Overview's player-safe published view (read.js).
const { describe, it, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { endOfNightFor } = require('../lib/run-sheet/end-of-night');
const { readRunSheet } = require('../lib/run-sheet/read');
const RS = require('../lib/run-sheet/web/state');

const FIXTURE = path.join(__dirname, 'fixtures', 'run-sheet-players');
const PLAN = 'Chapters/Chapter 1/Sessions/Session 02/Session 02 - The Test - Plan.md';
const made = [];
after(() => { for (const d of made) fs.rmSync(d, { recursive: true, force: true }); });

describe('End of night per system (spec 5.7)', () => {
  it('gurps offers a cp award and no reminders', () => {
    for (const id of ['gurps-4e', 'gurps', 'GURPS']) {
      const e = endOfNightFor(id);
      assert.equal(e.award.unit, 'cp', id);
      assert.ok(e.award.label);
      assert.deepEqual(e.reminders, []);
    }
  });

  it('coc offers luck and development and no award', () => {
    for (const id of ['coc-7e', 'coc', 'coc-7e-regency']) {
      const e = endOfNightFor(id);
      assert.equal(e.award, null, id);
      assert.deepEqual(e.reminders.map((r) => r.id), ['luck', 'development']);
      assert.equal(e.reminders[0].text, 'Roll for Luck: roll over your Luck to gain 1D10');
      assert.equal(e.reminders[1].label, "Chapter's end: development phase");
      assert.match(e.reminders[1].text, /^Chapter's end: development phase\n- /);
      for (const r of e.reminders) assert.ok(r.label && r.text);
    }
  });

  it('coc luck uses a House Rules line mentioning Luck', () => {
    const houseRules = '- Firearms jam on 96+.\n### Luck\n- **Luck** recovers 2D10 when you roll over it, after each session.\n- Another Luck line.';
    const e = endOfNightFor('coc-7e', { houseRules, leaks: () => false });
    assert.equal(e.reminders[0].text, 'Luck recovers 2D10 when you roll over it, after each session.');
    // no secret check given: fail closed, the book's (Codex review, follow-up)
    assert.equal(endOfNightFor('coc-7e', { houseRules }).reminders[0].text, 'Roll for Luck: roll over your Luck to gain 1D10');
    // a check that throws: the book's too
    assert.equal(endOfNightFor('coc-7e', { houseRules, leaks: () => { throw new Error('x'); } }).reminders[0].text, 'Roll for Luck: roll over your Luck to gain 1D10');
    // none mentioning Luck: the book's
    assert.equal(endOfNightFor('coc-7e', { houseRules: '- Firearms jam on 96+.' }).reminders[0].text, 'Roll for Luck: roll over your Luck to gain 1D10');
    // a word that only contains it is no mention
    assert.equal(endOfNightFor('coc-7e', { houseRules: '- Plucky heroes get a reroll.' }).reminders[0].text, 'Roll for Luck: roll over your Luck to gain 1D10');
  });

  it('fitd offers the xp questions', () => {
    for (const id of ['fitd', 'blades']) {
      const e = endOfNightFor(id);
      assert.equal(e.award, null);
      assert.deepEqual(e.reminders.map((r) => r.id), ['xp']);
      const [head, ...qs] = e.reminders[0].text.split('\n');
      // the 1-or-2 XP rule is every question's, so it heads the card (Task 9 review, minor 2)
      assert.match(head, /1 XP for each.*2 if it came up a lot/);
      assert.ok(qs.length >= 3 && qs.every((x) => x.startsWith('- ') && !/\bXP\b.*2/.test(x)), `the questions, one a line: ${qs}`);
    }
  });

  it('dnd and pf2e offer xp', () => {
    for (const id of ['dnd-5e-2024', 'dnd', 'pf2e', 'pathfinder']) {
      const e = endOfNightFor(id);
      assert.equal(e.award.unit, 'xp', id);
      assert.deepEqual(e.reminders, []);
    }
  });

  it('an unknown system offers nothing', () => {
    for (const id of [null, undefined, '', 'traveller', 42]) assert.deepEqual(endOfNightFor(id), { award: null, reminders: [] });
  });

  it('asks for no HP, Sanity or Luck figure: an award is advancement only, a reminder is words', () => {
    for (const id of ['gurps', 'coc', 'dnd', 'pf2e', 'fitd']) {
      const e = endOfNightFor(id);
      if (e.award) assert.doesNotMatch(e.award.label, /\b(HP|hit points|Sanity|Luck)\b/i);
    }
  });
});

describe('the model\'s End of night (read.js)', () => {
  function vaultWith({ system, overview }) {
    const vault = fs.mkdtempSync(path.join(os.tmpdir(), 'rs-eon-'));
    made.push(vault);
    fs.cpSync(FIXTURE, vault, { recursive: true });
    const cfg = path.join(vault, '_meta', 'vault-config.yaml');
    fs.writeFileSync(cfg, fs.readFileSync(cfg, 'utf8').replace('system: dnd-5e-2024', `system: ${system}`));
    if (overview) fs.writeFileSync(path.join(vault, 'Campaign Overview.md'), overview);
    return vault;
  }

  it('a CoC campaign reads its Luck line from the House Rules as the site prints them, never a GM-only part', () => {
    const overview = '---\ntype: campaign_overview\n---\n\n# The Test\n\n## House Rules\n\n<!-- gm-only -->\nLuck GMONLYSENTINEL: secretly 3D10.\n<!-- /gm-only -->\n\n- Luck: roll over it after each session to gain 2D10.\n\n## GM Notes\n\nLuck GMNOTESENTINEL\n';
    const m = readRunSheet(withSystem('coc-7e', overview), PLAN, {});
    assert.equal(m.endOfNight.reminders[0].text, 'Luck: roll over it after each session to gain 2D10.');
    assert.doesNotMatch(JSON.stringify(m.endOfNight), /SENTINEL/);
  });

  it('a Luck rule only in a GM-only part leaves the book\'s reminder', () => {
    const overview = '---\ntype: campaign_overview\n---\n\n## House Rules\n\n<!-- gm-only -->\nLuck GMONLYSENTINEL: secretly 3D10.\n<!-- /gm-only -->\n\n- Firearms jam on 96+.\n';
    const m = readRunSheet(withSystem('coc-7e', overview), PLAN, {});
    assert.equal(m.endOfNight.reminders[0].text, 'Roll for Luck: roll over your Luck to gain 1D10');
  });

  // Codex review, Critical 2: a Luck line that still names a secret after the site's rewrite (a withheld name as plain words,
  // a gm_aliases name, a disguised NPC's true name, by a link the rewrite prints as plain text) falls back to the book's
  // reminder, by the leak gate's own secret-name check
  it('a Luck line that names a withheld note, a GM alias or a true name gives the book\'s reminder', () => {
    const LUCK = 'Roll for Luck: roll over your Luck to gain 1D10';
    const rule = (line) => `---\ntype: campaign_overview\n---\n\n## House Rules\n\n- ${line}\n`;
    for (const line of ['Luck returns when Hidden Abbot grants a blessing.', 'Luck returns when [[Lucan Truename]] grants a blessing.',
      'Luck returns when The Pale Courier Two grants a blessing.', 'Luck returns when Lucan Truename grants a blessing.',
      // `plain` drops `_`: the line as written is checked too
      'Luck returns when Hidden_Abbot grants a blessing.', 'Luck returns when *Hidden_Abbot* grants a blessing.']) {
      const m = readRunSheet(withSystem('coc-7e', rule(line)), PLAN, {});
      assert.equal(m.endOfNight.reminders[0].text, LUCK, line);
    }
    // positive control: a public name stays, and the rewritten link to a withheld note is the withheld word
    assert.equal(readRunSheet(withSystem('coc-7e', rule('Luck returns when Masked Gilt grants a blessing.')), PLAN, {}).endOfNight.reminders[0].text,
      'Luck returns when Masked Gilt grants a blessing.');
    const m = readRunSheet(withSystem('coc-7e', rule('Luck returns when [[Hidden Abbot]] grants a blessing.')), PLAN, {});
    assert.equal(m.endOfNight.reminders[0].text, `Luck returns when ${m.withheldWords.person} grants a blessing.`);
  });

  it('a Luck line holding a player_site.never_show word gives the book\'s reminder', () => {
    const vault = withSystem('coc-7e', '---\ntype: campaign_overview\n---\n\n## House Rules\n\n- Luck returns at the Ember Vault after each session.\n');
    const cfg = path.join(vault, '_meta', 'vault-config.yaml');
    // positive control: without the word listed the line goes up
    assert.equal(readRunSheet(vault, PLAN, {}).endOfNight.reminders[0].text, 'Luck returns at the Ember Vault after each session.');
    // a Windows checkout's config is CRLF: a match on `\n` alone missed, and the test read an unguarded config
    const listed = fs.readFileSync(cfg, 'utf8').replace(/player_site:(\r?\n)/, '$&  never_show: [Ember Vault]$1');
    assert.match(listed, /never_show: \[Ember Vault\]/);
    fs.writeFileSync(cfg, listed);
    assert.equal(readRunSheet(vault, PLAN, {}).endOfNight.reminders[0].text, 'Roll for Luck: roll over your Luck to gain 1D10');
  });

  it('a GURPS campaign gets the cp box; the fixture\'s D&D the XP box', () => {
    assert.equal(readRunSheet(withSystem('gurps-4e'), PLAN, {}).endOfNight.award.unit, 'cp');
    assert.equal(readRunSheet(FIXTURE, PLAN, {}).endOfNight.award.unit, 'xp');
  });

  function withSystem(system, overview) { return vaultWith({ system, overview }); }
});

describe('End of night in the state (state.js)', () => {
  const fresh = () => RS.emptyState({ stateId: 's', session: 'x', plan: PLAN });
  let n = 0;
  const act = (s, a) => RS.reduce(s, { id: `e-${++n}`, ...a }, '2026-12-05T20:00:00.000Z');

  it('endSet keeps notes and an award; a blank one goes; null clears the award', () => {
    let s = act(fresh(), { type: 'endSet', where: { A: 'the crypt' }, notes: { A: 'wounded', B: '' }, award: { unit: 'cp', party: 3, byPc: { A: 4, B: '' } } });
    assert.deepEqual([s.end.where, s.end.notes, s.end.award], [{ A: 'the crypt' }, { A: 'wounded' }, { unit: 'cp', party: 3, byPc: { A: 4 } }]);
    s = act(s, { type: 'endSet', notes: { A: '' }, award: { unit: 'cp', party: '', byPc: {} } });
    assert.deepEqual([s.end.notes, s.end.award], [{}, null]);
    s = act(s, { type: 'endSet', award: { unit: 'xp', party: 100 } });
    assert.deepEqual(s.end.award, { unit: 'xp', party: 100, byPc: {} });
    s = act(s, { type: 'endSet', award: null });
    assert.equal(s.end.award, null);
  });

  it('an award is a whole number, 0 or more: a fraction or a negative is no amount', () => {
    let s = act(fresh(), { type: 'endSet', award: { unit: 'cp', party: 2.5, byPc: { A: -1, B: '4', C: 0, D: 'x', E: true } } });
    assert.deepEqual(s.end.award, { unit: 'cp', party: null, byPc: { B: 4, C: 0 } });
    s = act(s, { type: 'endSet', award: { unit: 'cp', party: -3, byPc: { A: 1.5 } } });
    assert.equal(s.end.award, null, 'nothing left: no award');
  });

  it('remind puts a reminder up and null takes it down; only the id is kept', () => {
    let s = act(fresh(), { type: 'remind', item: { id: 'luck', text: 'x' } });
    assert.deepEqual(s.reminder, { id: 'luck' });
    s = act(s, { type: 'remind', item: null });
    assert.equal(s.reminder, null);
  });

  it('an old state with no notes, award or reminder loads and derives', () => {
    const old = fresh();
    delete old.reminder;
    old.end = { vitals: {}, where: {}, advancement: 'Ada levels' };
    const up = RS.upgrade(old, fresh());
    assert.deepEqual([up.end.notes, up.end.award, up.reminder, up.end.advancement], [{}, null, null, 'Ada levels']);
    // a state this branch saved before the review, its reminder with a text: loads, and the next remind takes it down
    const was = { ...fresh(), reminder: { id: 'luck', text: 'old copy' } };
    const up2 = RS.upgrade(was, fresh());
    assert.deepEqual(up2.reminder, { id: 'luck', text: 'old copy' });
    assert.equal(act(up2, { type: 'remind', item: null }).reminder, null);
  });
});
