const { describe, it } = require('node:test');
const assert = require('node:assert');
const { templateBody, setRow, replace, sectionsOf, cutterBody } = require('../helpers/pc-template');
const { renderFitDSheet, isFitDConsumedTitle } = require('../../lib/templates/fitd/pc');
const { pcTemplateWithSettings: pcTemplate } = require('../helpers/settings-files');

const blank = () => templateBody('pc-fitd.md');


const render = (body, fm = { type: 'pc' }) => renderFitDSheet(fm, sectionsOf(body));
// The sheet is the prototype's (js/fitd-sheet.js): an action row's marked dots, a Who field's text.
const dotsFor = (html, action) => {
  const row = html.match(new RegExp(`<div class="act">((?:(?!</div>)[\\s\\S])*)<span class="n">${action}</span></div>`));
  return row ? (row[1].match(/class="dot on/g) || []).length : null;
};
const textOf = (html, field) => (html.match(new RegExp(`data-f="${field}"[^>]*>([^<]*)</textarea>`)) || [])[1];
const chosen = (html, kind) => (html.match(new RegExp(`class="on" data-k="${kind}" data-v="([^"]*)"`)) || [])[1] || null;
const vitals = html => html.match(/<div class="vitals"[\s\S]*?<nav class="ptabs"/)[0];

describe('renderFitDSheet from the real template body', () => {
  it('renders a sheet for the untouched template', () => {
    const html = render(blank());
    assert.ok(html.includes('<div class="bs v3">'));
    assert.ok(!html.includes('{'), 'no template placeholder reaches the sheet');
  });

  it('labels each identity field: playbook, heritage, background, look, vice', () => {
    const body = replace(cutterBody(), '**Look:** {Physical description}', '**Look:** Scarred, heavy coat');
    const html = render(body);
    assert.ok(html.includes('<h2>Cutter</h2>'));
    // Marrow Coast is no Blades heritage: no choice, the words kept whole as the detail
    assert.deepStrictEqual([chosen(html, 'heritage'), textOf(html, 'heritageDetail')], [null, 'Marrow Coast']);
    assert.deepStrictEqual([chosen(html, 'background'), textOf(html, 'backgroundDetail')], ['Labor', '']);
    assert.strictEqual(textOf(html, 'look'), 'Scarred, heavy coat');
    assert.deepStrictEqual([chosen(html, 'vice'), textOf(html, 'viceDetail')], ['Obligation', 'the old crew']);
  });

  it('reads an identity label with an ampersand in it', () => {
    const body = replace(cutterBody(), '**Vice/Purveyor:**', '**Vice & Purveyor:**');
    const html = render(body);
    assert.deepStrictEqual([chosen(html, 'vice'), textOf(html, 'viceDetail')], ['Obligation', 'the old crew']);
  });

  it('keeps a bracketed aside inside one trauma', () => {
    const html = render(setRow(cutterBody(), 'Trauma', ['Cold (since the fire, mostly); Haunted']));
    assert.ok(html.includes('<span class="tchip">Cold (since the fire, mostly)</span><span class="tchip">Haunted</span>'));
  });

  it('reads an identity label with its colon outside the bold', () => {
    const body = replace(cutterBody(), '**Heritage:** Marrow Coast', '**Heritage**: Marrow Coast');
    assert.strictEqual(textOf(render(body), 'heritageDetail'), 'Marrow Coast');
  });

  it('reads identity fields written on consecutive lines', () => {
    const body = replace(cutterBody(), '**Heritage:** Marrow Coast\n\n**Background:** Labor', '**Heritage:** Marrow Coast\n**Background:** Labor');
    const html = render(body);
    assert.strictEqual(textOf(html, 'heritageDetail'), 'Marrow Coast');
    assert.strictEqual(chosen(html, 'background'), 'Labor');
  });

  it('reads a wrapped or long value whole, never cut short', () => {
    const wrapped = render(replace(cutterBody(), '**Look:** {Physical description}', '**Look:** Tall, scarred\nand a limp.'));
    assert.strictEqual(textOf(wrapped, 'look'), 'Tall, scarred and a limp.');
    const markup = render(replace(cutterBody(), '**Look:** {Physical description}', '**Look:** tall and\n*very* thin'));
    assert.strictEqual(textOf(markup, 'look'), 'tall and very thin');
    const long = render(replace(cutterBody(), '**Look:** {Physical description}', `**Look:** ${'very '.repeat(30)}tall`));
    assert.strictEqual(textOf(long, 'look'), `${'very '.repeat(30)}tall`);
  });

  it('shows no empty trauma tracker over a trauma list', () => {
    const body = replace(setRow(cutterBody(), 'Trauma', ['']), '### Harm', '- Cold\n- Haunted\n\n### Harm');
    const html = render(body);
    assert.ok(vitals(html).includes('Trauma <b>0/4</b></span><span class="tchips"></span>'));
    assert.ok(html.split('<div class="fitd-left">')[1].includes('<li>Cold</li>'), 'the list is on the page under the sheet');
    assert.ok(vitals(render(setRow(cutterBody(), 'Trauma', ['']))).includes('Trauma <b>0/4</b></span><span class="tchips"></span>'));
  });

  it('takes the filled Trauma row when a blank one sits above it', () => {
    const html = render(replace(cutterBody(), '| Trauma | Cold, Haunted |', '| Trauma | |\n| Trauma | Cold |'));
    assert.ok(vitals(html).includes('Trauma <b>1/4</b></span><span class="tchips"><span class="tchip">Cold</span></span>'));
    assert.ok(!html.includes('fitd-left'));
  });

  it('leaves an unfilled identity field out', () => {
    assert.strictEqual(textOf(render(cutterBody()), 'look'), '');
  });

  it('does not repeat the Playbook line under the header', () => {
    const html = render(cutterBody());
    assert.ok(!html.includes('Playbook:') && !html.includes('fitd-left'));
    // The name, pinned: the prototype's sheet says it in four places (heading, items, abilities, start note), and the
    // Stat Sheet's Playbook line adds none (the old sheet said it once, in its identity block).
    assert.strictEqual(html.split('Cutter').length - 1, 4);
  });

  it('renders action ratings as dots, grouped by attribute', () => {
    const html = render(cutterBody());
    assert.strictEqual(dotsFor(html, 'Skirmish'), 3);
    assert.strictEqual(dotsFor(html, 'Wreck'), 1);
    assert.strictEqual(dotsFor(html, 'Command'), 2);
    assert.strictEqual(dotsFor(html, 'Hunt'), 0);
    assert.strictEqual((html.match(/<div class="act">/g) || []).length, 12);
    const groups = [...html.matchAll(/<div class="attr"><div class="bar"><span>([A-Za-z]+) /g)].map(m => m[1]);
    assert.deepStrictEqual(groups, ['Insight', 'Prowess', 'Resolve']);
    const prowess = html.split('<span>Prowess ')[1].split('<span>Resolve ')[0];
    assert.ok(prowess.includes('Skirmish') && !prowess.includes('Command'));
  });

  it('renders stress as a track and trauma as pills', () => {
    const html = render(cutterBody());
    const stress = vitals(html).match(/<div class="v-stress">[\s\S]*?<\/div>/)[0];
    assert.strictEqual((stress.match(/class="bx vs on"/g) || []).length, 4);
    assert.strictEqual((stress.match(/data-k="stress"/g) || []).length, 9);
    assert.ok(stress.includes('Stress <b>4/9</b>'));
    const trauma = vitals(html).match(/<div class="v-trauma">[\s\S]*?<\/div>/)[0];
    assert.ok(trauma.includes('>Cold<') && trauma.includes('>Haunted<'));
  });

  it('shows harm, armor uses and XP', () => {
    const html = render(cutterBody());
    assert.ok(html.includes('<input data-h="2-0" value="Cracked ribs" maxlength="200" aria-label="Harm level 2, first">'));
    // Used in the note; locked until carried tonight, as on the prototype
    assert.match(vitals(html), /class="abox on lock" data-k="armor-heavy"/);
    assert.match(vitals(html), /class="abox lock" data-k="armor-armor"/);
    assert.strictEqual((html.match(/class="tick on" data-k="xp-playbook"/g) || []).length, 5);
  });

  it('shows special abilities and stash', () => {
    const html = render(cutterBody());
    assert.ok(html.includes('<div class="ab own"><span class="cs"><span class="circ on" aria-hidden="true"></span></span><span><b>Battleborn:</b>'));
    assert.strictEqual((html.match(/class="bx on" data-k="coin"/g) || []).length, 2);
    assert.ok(html.includes('<span class="right">12 / 40</span>'));
  });
});

describe('renderFitDSheet drops nothing from a consumed section', () => {
  const cases = {
    'a rating above four': b => setRow(b, 'Hunt', ['MARKER 5']),
    'a Notes column on an action': b => replace(b, '| Action | Rating |\n|--------|--------|\n| Hunt | 0 |', '| Action | Rating | Notes |\n|---|---|---|\n| Hunt | 0 | MARKER |'),
    'an action table with no attribute name over it': b => replace(b, '### Stress & Trauma', '| Action | Rating |\n|---|---|\n| MARKER Flow | 2 |\n\n### Stress & Trauma'),
    'prose under the action tables': b => replace(b, '### Stress & Trauma', 'MARKER attuned to the ghost field.\n\n### Stress & Trauma'),
    'a stress value that is not n / max': b => setRow(b, 'Stress', ['MARKER lots']),
    'an extra Stress & Trauma row': b => replace(b, '| Trauma | Cold, Haunted |', '| Trauma | Cold, Haunted |\n| MARKER Vice | Overindulged |'),
    'an armor cell that is not yes or no': b => setRow(b, 'Special', ['MARKER once']),
    'prose beside the Playbook line': b => replace(b, '**Playbook:** Cutter', '**Playbook:** Cutter\n\nMARKER crew: the Tallow Street crew.'),
    'an unknown subsection': b => replace(b, '## Background', '### Healing Clock\n\nMARKER 2 of 4.\n\n## Background'),
    'a repeated ### Harm': b => replace(b, '## Background', '### Harm\n\nMARKER old wound.\n\n## Background'),
    'a repeated ## Special Abilities': b => b + '\n## Special Abilities\n\nMARKER veteran.\n',
    'an extra column in Stash & Coin': b => replace(b, '| Attribute | Value |\n|-----------|-------|\n| Coin | 2 |', '| Attribute | Value | Notes |\n|---|---|---|\n| Coin | 2 | MARKER |'),
    'braces an author wrote': b => replace(b, '**Battleborn:**', '{MARKER} **Battleborn:**'),
    'a line wrapped under Playbook': b => replace(b, '**Playbook:** Cutter', '**Playbook:** Cutter\nMARKER upgrade pending.'),
    'bold prose that starts with Playbook': b => replace(b, '**Playbook:** Cutter', '**Playbook:** Cutter\n\n**Playbook** MARKER moves are overleaf.'),
    'an attribute name over an empty table': b => replace(b, '### Stress & Trauma', '**MARKER Luck**\n\n| Action | Rating |\n|---|---|\n\n### Stress & Trauma'),
  };
  for (const [name, mutate] of Object.entries(cases)) {
    it(`keeps ${name}`, () => {
      const html = render(mutate(cutterBody()));
      assert.ok(html.includes('MARKER'), 'the marker must reach the sheet');
      assert.strictEqual(dotsFor(html, 'Command'), 2, 'the rest of the sheet still renders');
    });
  }
});

describe('pcTemplate with a FitD sheet', () => {
  const page = { frontmatter: { type: 'pc', player_name: 'X' }, displayTitle: 'Hero', outputPath: 'pcs/hero.html', title: 'Hero' };
  const sections = sectionsOf(cutterBody());
  const accordionTitles = html => [...html.matchAll(/<button class="accordion-header"[^>]*>([^<]*)</g)].map(m => m[1]);
  const build = (system, sheet) => pcTemplate(page, { html: '' }, sections, () => '', { siteTitle: 'S', footer: '' }, {}, undefined,
    { publishConfig: { system }, systemSheetHtml: sheet });

  it('drops the consumed sections and keeps the rest, for every alias', () => {
    for (const system of ['fitd', 'blades']) {
      const titles = accordionTitles(build(system, renderFitDSheet(page.frontmatter, sections)));
      for (const t of ['Stat Sheet', 'Special Abilities', 'Stash &amp; Coin', 'Friends &amp; Rivals', 'Long-Term Projects', 'Equipment', 'Notes']) assert.ok(!titles.includes(t), `${system}: ${t}`);
      for (const t of ['Background', 'Current Status']) assert.ok(titles.includes(t), `${system}: ${t}`);
    }
  });

  it('keeps every section when no sheet rendered', () => {
    assert.ok(accordionTitles(build('fitd', null)).includes('Stat Sheet'));
  });

  it('matches titles the way the renderer reads them', () => {
    assert.ok(isFitDConsumedTitle('Stash and Coin'));
    assert.ok(!isFitDConsumedTitle('Skills'));
  });
});

describe('renderFitDSheet body sections', () => {
  it('renders the Special Abilities section', () => {
    const html = render('## Special Abilities\n\n- Ghost Mind\n- Shadow\n');
    const left = html.split('<div class="fitd-left">')[1];
    assert.ok(left.includes('Ghost Mind') && left.includes('Shadow'), 'abilities no playbook names stay, as written');
  });
});

// The note body is the only source: a frontmatter copy of any stat is not read.
describe('renderFitDSheet ignores frontmatter stats', () => {
  const sentinel = {
    type: 'pc',
    action_ratings: { insight: { FMACTION: 4 } },
    stress: { current: 7, max: 9 },
    trauma: ['FMTRAUMA'],
    special_abilities: [{ name: 'FMABILITY', description: 'x' }, 'FMSTRING'],
    load: { level: 'FMLOAD', items: ['FMITEM'] },
  };

  it('returns null when only frontmatter carries stats', () => {
    assert.strictEqual(renderFitDSheet(sentinel, []), null);
  });

  it('renders a filled body sheet identically with or without them', () => {
    assert.strictEqual(render(cutterBody(), sentinel), render(cutterBody()));
  });

  it('leaves every frontmatter value off a sheet built from the template body', () => {
    const html = render(blank(), sentinel);
    for (const s of ['FMACTION', '7 / 9', 'FMTRAUMA', 'FMABILITY', 'FMSTRING', 'FMLOAD', 'FMITEM']) {
      assert.ok(!html.includes(s), `${s} must not come from frontmatter`);
    }
  });

  it('does not choke on malformed frontmatter values', () => {
    const html = renderFitDSheet({ type: 'pc', action_ratings: { insight: null, prowess: 'x' }, stress: 3, special_abilities: 'Mule', load: 'heavy' }, []);
    assert.strictEqual(html, null);
  });

  it('returns null when no FitD data present', () => {
    assert.strictEqual(renderFitDSheet({ type: 'pc' }, []), null);
  });
});
