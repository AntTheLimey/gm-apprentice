'use strict';
// #1022: the run sheet's Connections are the player site's own section (lib/templates/connections.js), drawn for the GM:
// the vault's layout, the GM's whole view (gm_only ties marked "GM-only"), and none of that in what the site publishes.
const { describe, it, after } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { createTableServer, listenLocal } = require('../lib/run-sheet/server');
const { listSessions, pickSession } = require('../lib/run-sheet/sessions');
const { renderConnections } = require('../lib/templates/connections');
const { buildVault } = require('./helpers/build-vault');
const { writeSettings } = require('./helpers/vault-files');
const { copyFixture, removeFixture } = require('./helpers/systems-fixture');

const ASH = 'Characters/NPCs/Brother Ash.md';
const PATRON = 'Characters/NPCs/Secret Patron.md';
const SECRET_LINE = 'Pays him in secret.';
const made = [];
const servers = [];
after(async () => {
  for (const t of servers) { try { await t.close(); } catch { /* closed */ } }
  for (const d of made) removeFixture(d);
});

async function noteOf(settings, rel = ASH) {
  const vault = copyFixture('run-sheet-app');
  made.push(vault);
  fs.writeFileSync(path.join(vault, PATRON), '---\nname: Secret Patron\ntype: npc\npublish: false\n---\n\nPays for everything.\n');
  const f = path.join(vault, ASH);
  fs.writeFileSync(f, fs.readFileSync(f, 'utf8').replace(/^---\r?\n/, `---\nrelationships:\n  - target: "[[Secret Patron]]"\n    type: employed_by\n    gm_only: true\n    description: ${SECRET_LINE}\n  - target: "[[Lucan Grey]]"\n    type: allied_with\n    tone: warm\n    description: Old friends.\n`));
  if (settings) writeSettings(vault, settings);
  const picked = pickSession(listSessions(vault), 'Session 02 - The Test', vault);
  const t = createTableServer({ vaultPath: vault, session: picked.session, party: [], deps: { delayMs: 20, log: () => {} } });
  const port = await listenLocal(t.server, 0);
  servers.push(t);
  return (await (await fetch(`http://127.0.0.1:${port}/api/note?path=${encodeURIComponent(rel)}`)).json()).connectionsHtml;
}

describe('the run sheet draws a note\'s Connections with the site\'s renderer (#1022)', () => {
  it('follows the vault\'s layout, the site\'s default (tree) when none is set', async () => {
    assert.match(await noteOf(null), /<section class="cx" data-cx-mode="tree"/);
    for (const mode of ['web', 'cards', 'tree']) {
      assert.match(await noteOf({ 'player_site.features.connections': mode }), new RegExp(`data-cx-mode="${mode}"`));
    }
  });

  it('with the site\'s Connections off, the GM still has them, as a tree', async () => {
    assert.match(await noteOf({ 'player_site.features.connections': 'off' }), /data-cx-mode="tree"/);
  });

  it('shows the GM\'s whole view: a gm_only tie is there and marked GM-only; links open notes in the panel', async () => {
    const html = await noteOf(null);
    const island = JSON.parse(/<script type="application\/json" class="cx-data">([^]*?)<\/script>/.exec(html)[1]);
    const items = island.t.flatMap((t) => t.g.flatMap((g) => g.d));
    const patron = items.find((it) => it.t === 'Secret Patron');
    assert.ok(patron, 'the secret tie shows');
    assert.deepStrictEqual(patron.l, [`GM-only: ${SECRET_LINE}`]);
    assert.strictEqual(patron.h, `#note=${encodeURIComponent(PATRON)}`);
    const lucan = items.find((it) => it.t === 'Lucan Grey');
    assert.deepStrictEqual(lucan.l, ['Old friends.'], 'a tie the site shows is not marked');
    assert.strictEqual(lucan.o, 'w', 'tones are warm, hostile or neutral, as on the site');
    assert.match(html, /<span class="cx-line">GM-only: Pays him in secret\.<\/span>/, 'and in the plain list too');
  });

  it('a private tie and a public one to the same note merge without the private tone or a hidden mark (reciprocal)', async () => {
    const vault = copyFixture('run-sheet-app');
    made.push(vault);
    const put = (rel, tie) => { const f = path.join(vault, rel); fs.writeFileSync(f, fs.readFileSync(f, 'utf8').replace(/^---\r?\n/, `---\n${tie}`)); };
    put(ASH, 'relationships:\n  - target: "[[Lucan Grey]]"\n    type: knows\n    tone: hostile\n    gm_only: true\n');
    put('Characters/NPCs/Lucan Grey.md', 'relationships:\n  - target: "[[Brother Ash]]"\n    type: knows\n');
    const picked = pickSession(listSessions(vault), 'Session 02 - The Test', vault);
    const t = createTableServer({ vaultPath: vault, session: picked.session, party: [], deps: { delayMs: 20, log: () => {} } });
    const port = await listenLocal(t.server, 0);
    servers.push(t);
    const note = async (rel) => (await (await fetch(`http://127.0.0.1:${port}/api/note?path=${encodeURIComponent(rel)}`)).json());
    const itemOf = (n, title) => n.connections.tabs.flatMap((x) => x.groups.flatMap((g) => g.items)).find((it) => it.title === title);
    const ash = await note(ASH);
    const lucan = itemOf(ash, 'Lucan Grey');
    assert.ok(lucan, 'the tie shows');
    assert.strictEqual(lucan.tone, null, 'the private tie\'s hostile tone is not taken by a shown tie');
    assert.ok(!lucan.gmOnly, 'it is a tie the site shows, so not marked whole');
    // and the other way round: Lucan sees Ash through his own public tie, plus Ash's private one
    const back = await note('Characters/NPCs/Lucan Grey.md');
    assert.strictEqual(itemOf(back, 'Brother Ash').tone, null);
    assert.doesNotMatch(ash.connectionsHtml + back.connectionsHtml, /cx-hostile|>hostile</, 'no hostile tone drawn from a private tie');
  });

  it('words a private tie and a public one share are the reader\'s: no GM-only mark on them', async () => {
    const vault = copyFixture('run-sheet-app');
    made.push(vault);
    const put = (rel, tie) => { const f = path.join(vault, rel); fs.writeFileSync(f, fs.readFileSync(f, 'utf8').replace(/^---\r?\n/, `---\n${tie}`)); };
    put(ASH, 'relationships:\n  - target: "[[Lucan Grey]]"\n    type: knows\n    description: Old friends.\n    gm_only: true\n');
    put('Characters/NPCs/Lucan Grey.md', 'relationships:\n  - target: "[[Brother Ash]]"\n    type: knows\n    description: Old friends.\n');
    const picked = pickSession(listSessions(vault), 'Session 02 - The Test', vault);
    const t = createTableServer({ vaultPath: vault, session: picked.session, party: [], deps: { delayMs: 20, log: () => {} } });
    const port = await listenLocal(t.server, 0);
    servers.push(t);
    for (const rel of [ASH, 'Characters/NPCs/Lucan Grey.md']) {
      const html = (await (await fetch(`http://127.0.0.1:${port}/api/note?path=${encodeURIComponent(rel)}`)).json()).connectionsHtml;
      assert.match(html, /Old friends\./, rel);
      assert.doesNotMatch(html, /GM-only/, rel);
    }
  });

  it('a gm_only tie with no words gets a GM-only line that is its own, never "From <name>\'s page"', () => {
    const model = { subject: { title: 'Ash', outputPath: 'a.md' }, mentions: [], tabs: [{ id: 'people', label: 'People', groups: [{ label: 'Employed by', items: [
      { title: 'Patron', outputPath: 'p.md', kind: 'NPC', tone: null, lines: [], own: 0, sessions: null, image: null, gmOnly: true }] }] }] };
    const html = renderConnections(model, { mode: 'tree', currentOutputPath: 'a.md', gm: true });
    const it = JSON.parse(/<script type="application\/json" class="cx-data">([^]*?)<\/script>/.exec(html)[1]).t[0].g[0].d[0];
    assert.deepStrictEqual(it.l, ['GM-only']);
    assert.strictEqual(it.f, 1, 'its own line, so the page does not label it as from another page');
  });

  it('the site\'s own script and its stylesheet block are served as they are', async () => {
    const vault = copyFixture('run-sheet-app');
    made.push(vault);
    const picked = pickSession(listSessions(vault), 'Session 02 - The Test', vault);
    const t = createTableServer({ vaultPath: vault, session: picked.session, party: [], deps: { delayMs: 20, log: () => {} } });
    const port = await listenLocal(t.server, 0);
    servers.push(t);
    const js = await (await fetch(`http://127.0.0.1:${port}/cx/connections.js?n=1`)).text();
    assert.strictEqual(js, fs.readFileSync(path.join(__dirname, '..', 'js', 'connections.js'), 'utf8'));
    const css = await (await fetch(`http://127.0.0.1:${port}/cx/connections.css`)).text();
    assert.match(css, /^\/\* Connections \*\//);
    assert.match(css, /\.cx-card/);
  });
});

describe('the player site still keeps gm_only ties back (#1022)', () => {
  const note = (fm, body = '') => `---\n${fm}\n---\n${body}\n`;
  const FILES = {
    'NPCs/Ash.md': note('type: npc\nrelationships:\n  - target: "[[Patron]]"\n    type: employed_by\n    gm_only: true\n    description: SITELEAK secret line.\n  - target: "[[Lucan]]"\n    type: allied_with\n    description: Old friends.', 'Ash.'),
    'NPCs/Patron.md': note('type: npc', 'Patron.'),
    'NPCs/Lucan.md': note('type: npc', 'Lucan.'),
  };
  for (const mode of ['tree', 'web', 'cards']) {
    it(`${mode}: the built page has no gm_only tie and no GM-only marker`, () => {
      const s = buildVault(FILES, { settings: { 'player_site.features.connections': mode } });
      try {
        const html = s.read('npcs', 'ash.html');
        assert.match(html, new RegExp(`data-cx-mode="${mode}"`));
        assert.match(html, /Old friends\./);
        assert.doesNotMatch(html, /SITELEAK|GM-only|Patron/);
      } finally { s.cleanup(); }
    });
  }

  it('the renderer shows a marker only when asked for the GM\'s view', () => {
    const model = { subject: { title: 'Ash', outputPath: 'a.md' }, mentions: [], tabs: [{ id: 'people', label: 'People', groups: [{ label: 'Employed by', items: [
      { title: 'Patron', outputPath: 'p.md', kind: 'NPC', tone: null, lines: ['Secret.'], own: 1, sessions: null, image: null, gmOnly: true, gmLines: ['Secret.'] }] }] }] };
    const site = renderConnections(model, { mode: 'tree', currentOutputPath: 'a.md' });
    assert.doesNotMatch(site, /GM-only/);
    const gm = renderConnections(model, { mode: 'tree', currentOutputPath: 'a.md', gm: true });
    assert.match(gm, /GM-only: Secret\./);
    const bare = { ...model, tabs: [{ ...model.tabs[0], groups: [{ label: 'Employed by', items: [{ ...model.tabs[0].groups[0].items[0], lines: [], gmLines: [] }] }] }] };
    assert.match(renderConnections(bare, { mode: 'tree', currentOutputPath: 'a.md', gm: true }), /<span class="cx-line">GM-only<\/span>/);
  });
});
