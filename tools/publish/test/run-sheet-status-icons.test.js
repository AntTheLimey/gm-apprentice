'use strict';
// #922: the statuses as icons. Every status a system offers or the fight sets has a drawing; a status that carries a
// figure (Exhaustion 3, Shock −2, crippled (arm), a bout's rounds) keeps it; a status the GM typed keeps its words;
// the players' turn order draws the icon with the name for a screen reader and in the title.
const { describe, it } = require('node:test');
const assert = require('node:assert');
const SI = require('../lib/run-sheet/web/players/status-icons.js');
const { renderPlayers } = require('../lib/run-sheet/web/players/render.js');
const { dnd } = require('../lib/run-sheet/systems/dnd');
const { gurps } = require('../lib/run-sheet/systems/gurps');
const { coc } = require('../lib/run-sheet/systems/coc');

const rulesOf = (s) => { const d = s.describe(); return d.rules || d; };

describe('status icons (#922)', () => {
  it('every status a system offers, and every mark the fight puts on a row, has a drawing', () => {
    const names = new Set();
    for (const s of [dnd, gurps, coc]) {
      const r = rulesOf(s);
      for (const x of r.statuses || []) names.add(x);
      // the marks on the row's strip: the halving words and 0 or less (the −N×HP lines are the panel's track)
      for (const m of (r.fight && r.fight.marks) || r.marks || []) if (!m.times) names.add(m.name);
      const tired = r.tiredAt || (r.fight && r.fight.tiredAt);
      if (tired) names.add(tired.name || 'Tired');
      if (r.words && r.words.bloodied) names.add(r.words.bloodied);
    }
    for (const x of ['Concentrating', 'Exhaustion 1', 'Exhaustion 6', 'Shock −2', 'crippled (leg)', 'bout: 3 rounds', 'card waiting']) names.add(x);
    const missing = [...names].filter((n) => !SI.iconFor(n));
    assert.deepStrictEqual(missing, [], `no drawing for: ${missing.join(', ')}`);
  });

  it('a figure the status carries is kept; a status the GM typed has no drawing', () => {
    const at = (l) => { const i = SI.iconFor(l); return i && [i.name, i.figure]; };
    assert.deepStrictEqual(at('Exhaustion 3'), ['Exhaustion', '3']);
    assert.deepStrictEqual(at('Shock −4'), ['Shock', '−4']);
    assert.deepStrictEqual(at('Shock -1'), ['Shock', '−1']);
    assert.deepStrictEqual(at('crippled (arm)'), ['crippled', 'arm']);
    // a sided place keeps its words (#922 review, Codex)
    assert.deepStrictEqual(at('crippled (left arm)'), ['crippled', 'left arm']);
    assert.deepStrictEqual(at('bout: 1 round'), ['bout of madness', '1']);
    assert.deepStrictEqual(at('bout: 7 rounds'), ['bout of madness', '7']);
    // a typed status that only starts like a bout stays words (#922 review, Codex)
    assert.strictEqual(SI.iconFor('bout: 3 rounds until the ritual ends'), null);
    assert.deepStrictEqual(at('prone'), ['Prone', '']);
    assert.strictEqual(SI.iconFor('Hidden in smoke'), null);
    assert.strictEqual(SI.iconFor(''), null);
  });

  it('each status has its own kind, so a swapped drawing or colour shows (#922 review, PRENTICE)', () => {
    // set E as Anna approved it (Codex's kinds): the colour each status is drawn in
    const KIND = {
      injury: ['Poisoned', 'Down', 'Bloodied', 'Mortal wound', 'Reeling', '0 or less', 'Major wound', 'Dying'],
      mind: ['Charmed', 'Frightened', 'Stunned', 'Temporary insanity', 'Indefinite insanity', 'bout of madness'],
      body: ['Blinded', 'Deafened', 'Grappled', 'Incapacitated', 'Invisible', 'Paralyzed', 'Petrified', 'Prone', 'Restrained', 'Unconscious', 'Kneeling', 'crippled'],
      strain: ['Exhaustion', 'Tired', 'Shock'],
      support: ['Stable', 'Concentrating'],
      prompt: ['card waiting'],
    };
    const got = {};
    for (const [name, [kind]] of Object.entries(SI.ICONS)) (got[kind] = got[kind] || []).push(name);
    for (const k of Object.keys(got)) got[k].sort();
    for (const k of Object.keys(KIND)) KIND[k].sort();
    assert.deepStrictEqual(got, KIND);
  });

  it('each drawing is one colour from the page, with no ids to clash and nothing that runs', () => {
    for (const [name, [kind, svg]] of Object.entries(SI.ICONS)) {
      assert.ok(SI.KINDS[kind], `${name}: kind ${kind}`);
      assert.match(svg, /^<svg [^>]*fill="currentColor"/, name);
      assert.doesNotMatch(svg, /\sid=|url\(#|<script|\son\w+=|href=/i, name);
    }
  });

  it('the players\' order: an icon with the name for a screen reader, a figure after it, typed words as before', () => {
    const view = {
      layout: 'none',
      panels: [{ id: 'p1', pcs: [], people: [], order: { round: 1, paused: false, title: 'Order', rows: [
        { name: 'Ada', ini: 12, current: false, out: false, next: false, lair: false, hp: '9/12', statuses: ['Prone', 'Exhaustion 2', 'Hidden in smoke <b>'], cols: [] },
      ] } }],
    };
    const html = renderPlayers(view);
    assert.match(html, /<span class="chip st ic k-body" title="Prone"><svg [^>]*>.*?<\/svg><span class="sr">Prone<\/span><\/span>/);
    assert.match(html, /<span class="chip st ic k-strain" title="Exhaustion 2" data-v="2"><svg/);
    assert.match(html, /<span class="chip st">Hidden in smoke &lt;b&gt;<\/span>/);
  });
});
