'use strict';
// The Stage's preview of a scene before ▶ (POST /api/stage/asif): the players' view as it will be once the scene goes up,
// built by the store's own steps on a copy of the state (store.preview) and the players' own view (forPlayers) with every
// guard. What is checked: it equals the real players' view after the same ▶; nothing is saved and `rev` stays; only ▶'s
// own actions, for the one scene asked, at most 60, are taken; a hidden person and a withheld place stay out of it as
// they do of the real view; the GM-only `gm` list names each panel's notes; and the players' door never passes it.
const { describe, it, after } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const { createTableServer, listenLocal } = require('../lib/run-sheet/server');
const { listSessions, pickSession, stateFileFor } = require('../lib/run-sheet/sessions');
const { createPlayersDoor } = require('../lib/run-sheet/players-door');
const { copyFixture, removeFixture } = require('./helpers/systems-fixture');
const { makePng } = require('./helpers/make-png');

const PARTY = ['Characters/PCs/Ada Moss.md', 'Characters/PCs/Ben Hart.md'];
const GATE = 'b-d5e382792a';
const GATE_HOUSE = 'b-038c340fe7.spot.56c8eab37e'; // a hub's place whose note is withheld
const LUCAN = 'Characters/NPCs/Lucan Grey.md';
const ASH = 'Characters/NPCs/Brother Ash.md';

const made = [];
const closers = [];
after(async () => {
  for (const c of closers) { try { await c(); } catch { /* closed already */ } }
  for (const d of made) removeFixture(d);
});

function req(port, method, url, body) {
  return new Promise((resolve, reject) => {
    const s = body === undefined ? null : JSON.stringify(body);
    const r = http.request({ host: '127.0.0.1', port, method, path: url, agent: false, headers: s ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(s) } : {} }, (res) => {
      let d = '';
      res.on('data', (c) => { d += c; });
      res.on('end', () => { let json = null; try { json = JSON.parse(d); } catch { /* not json */ } resolve({ status: res.statusCode, json, text: d }); });
    });
    r.on('error', reject);
    r.end(s);
  });
}

async function runSheet(edit = null) {
  const vault = copyFixture('run-sheet-app');
  made.push(vault);
  if (edit) edit(vault);
  const picked = pickSession(listSessions(vault), 'Session 02 - The Test', vault);
  assert.ok(picked.session, picked.error);
  const { file } = stateFileFor(vault, picked.session);
  const t = createTableServer({ vaultPath: vault, session: picked.session, party: PARTY, threadsCmd: null, deps: { delayMs: 20, retryMs: [20], log: () => {}, playersDoorPort: 0 } });
  const port = await listenLocal(t.server, 0);
  closers.push(() => t.close());
  const model = (await req(port, 'GET', '/api/model')).json.model;
  return { ...t, port, model, stateFile: file };
}

// The actions the Stage's ▶ sends for a prep scene (stage-scenes.js asIf): its seed, a count per face, the put-up
function asIf(model, key, { hidden } = {}) {
  const m = model.scenes.find((x) => x.key === key);
  const out = [{ type: 'sceneSeed', key, made: 'prep', people: m.people.map((p) => p.note).filter(Boolean), hidden: hidden || (m.hidden || []).slice(),
    things: [...new Set([].concat(m.things || [], m.maps || [], m.handouts || []))], backdrop: m.backdrop || null, ...(m.pictureOff ? { pictureOff: true } : {}), ...(m.place ? { place: m.place } : {}) }];
  for (const x of m.people) if (x.note && x.count > 1) out.push({ type: 'sceneCount', key, note: x.note, n: x.count, made: 'prep' });
  out.push({ type: 'sceneUp', key, made: 'prep', companions: (model.companions || []).map((c) => c.note), ...(m.place ? { place: m.place } : {}) });
  return out;
}
// picture ids differ by route (the GM's preview names its own): compare the rest
const noPics = (v) => JSON.parse(JSON.stringify(v).replace(/\/players\/pic\/[0-9a-f]{20}/g, 'PIC'));

describe('POST /api/stage/asif', () => {
  // #1041: a scene whose note says no_picture goes up without the place's picture, from a fresh Stage
  it('a scene whose note says no_picture shows the players no picture; one without the mark shows the place\'s', async () => {
    const edit = (marked) => (vault) => {
      fs.mkdirSync(path.join(vault, '_attachments'), { recursive: true });
      fs.writeFileSync(path.join(vault, '_attachments/gate.png'), makePng(8, 8));
      fs.writeFileSync(path.join(vault, 'Locations/The Gate.md'), '---\nname: The Gate\ntype: location\nportrait: gate.png\n---\n\n## Overview\n\nThe Gate, in the frost.\n');
      if (marked) {
        fs.writeFileSync(path.join(vault, 'Chapters/Chapter 1/Scenes/Quiet Gate.md'), '---\ntype: scene\nchapter: "[[Chapter 1]]"\nstatus: planned\nlocations: ["[[The Gate]]"]\nno_picture: true\n---\n\nQuiet.\n');
      }
    };
    const plain = await runSheet(edit(false));
    const gate = plain.model.scenes.find((x) => x.key === GATE);
    const shown = (await req(plain.port, 'POST', '/api/stage/asif', { key: GATE, actions: asIf(plain.model, GATE) })).json.view.panels;
    assert.ok(shown.length && shown[0].backdrop, 'ordinary inheritance: the place\'s picture shows');
    assert.ok(gate && !gate.pictureOff);

    const t = await runSheet(edit(true));
    const quiet = t.model.scenes.find((x) => x.sceneNote && /Quiet Gate\.md$/.test(x.sceneNote));
    assert.ok(quiet && quiet.pictureOff === true, 'the model reads the marker');
    assert.strictEqual(quiet.place, 'Locations/The Gate.md');
    const r = await req(t.port, 'POST', '/api/stage/asif', { key: quiet.key, actions: asIf(t.model, quiet.key) });
    assert.equal(r.status, 200, r.text);
    assert.deepEqual(r.json.rejected, []);
    const panel = r.json.view.panels[r.json.at];
    assert.ok(panel, 'the scene goes up');
    assert.ok(!panel.backdrop, `no picture behind it: ${JSON.stringify(panel).slice(0, 200)}`);
  });

  it('equals the players\' real view after the same ▶, and names the scene\'s panel', async () => {
    const t = await runSheet();
    const actions = asIf(t.model, GATE);
    const asif = await req(t.port, 'POST', '/api/stage/asif', { key: GATE, actions });
    assert.equal(asif.status, 200, asif.text);
    assert.deepEqual(asif.json.rejected, []);
    assert.ok(asif.json.view.panels.length >= 1, 'the scene shows as a panel');
    assert.equal(asif.json.keys[asif.json.at], GATE, '`at` is the scene\'s panel');

    const st = (await req(t.port, 'GET', '/api/state')).json;
    const put = await req(t.port, 'POST', '/api/actions', { stateId: st.stateId, base: st.rev, clientId: 'test', actions: actions.map((a, i) => ({ ...a, id: `t-${i}` })) });
    assert.equal(put.status, 200, put.text);
    let real = null;
    for (let i = 0; i < 100; i++) {
      real = (await req(t.port, 'GET', '/api/players/view')).json;
      if (real && real.panels && real.panels.length === asif.json.view.panels.length) break;
      await new Promise((r) => setTimeout(r, 20));
    }
    assert.deepEqual(noPics(asif.json.view), noPics(real), 'the preview is the view the players get');

    // up now: asked with no actions, it is the live screen, the same again
    const live = await req(t.port, 'POST', '/api/stage/asif', { key: GATE, actions: [] });
    assert.deepEqual(noPics(live.json.view), noPics(real));
    assert.equal(live.json.keys[live.json.at], GATE);
  });

  it('saves nothing: the state and its rev stay as they were, and no file is written', async () => {
    const t = await runSheet();
    const before = (await req(t.port, 'GET', '/api/state')).json;
    const existed = fs.existsSync(t.stateFile);
    const r = await req(t.port, 'POST', '/api/stage/asif', { key: GATE, actions: asIf(t.model, GATE) });
    assert.equal(r.status, 200, r.text);
    assert.ok(r.json.view.panels.length >= 1);
    await new Promise((res) => setTimeout(res, 120)); // past the store's write delay
    const afterIt = (await req(t.port, 'GET', '/api/state')).json;
    assert.equal(afterIt.rev, before.rev, 'rev unchanged');
    assert.deepEqual(afterIt.state, before.state, 'the state unchanged');
    assert.equal(fs.existsSync(t.stateFile), existed, 'no state file written');
    const players = (await req(t.port, 'GET', '/api/players/view')).json;
    assert.deepEqual(players.panels, [], 'the players see nothing new');
  });

  it('takes only ▶\'s own actions, for the scene asked, at most as many as the live endpoint takes', async () => {
    const t = await runSheet();
    const bad = [
      { key: GATE, actions: [{ type: 'move', key: GATE, pc: PARTY[0], to: GATE }] },
      { key: GATE, actions: [{ type: 'overlay', key: GATE, note: LUCAN }] },
      { key: GATE, actions: [{ type: 'sceneUp', key: 'b-5b66cfef25', made: 'prep' }] },
      { key: GATE, actions: [{ type: 'sceneUp', made: 'prep' }] },
      { key: GATE, actions: Array.from({ length: 201 }, () => ({ type: 'sceneCount', key: GATE, note: LUCAN, n: 2, made: 'prep' })) },
      { key: GATE, actions: 'sceneUp' },
      { key: GATE },
      { key: GATE, actions: [null] },
    ];
    for (const b of bad) {
      const r = await req(t.port, 'POST', '/api/stage/asif', b);
      assert.equal(r.status, 400, JSON.stringify(b).slice(0, 120));
    }
    const st = (await req(t.port, 'GET', '/api/state')).json;
    assert.equal(st.rev, 0, 'nothing refused changed anything');
  });

  it('takes a seed, 59 counts and a put-up (61 actions), as the live endpoint does', async () => {
    const t = await runSheet();
    const actions = [{ type: 'sceneSeed', key: GATE, made: 'prep' }]
      .concat(Array.from({ length: 59 }, () => ({ type: 'sceneCount', key: GATE, note: LUCAN, n: 2, made: 'prep' })), [{ type: 'sceneUp', key: GATE, made: 'prep' }]);
    assert.equal(actions.length, 61);
    const r = await req(t.port, 'POST', '/api/stage/asif', { key: GATE, actions });
    assert.equal(r.status, 200, r.text);
  });

  it('every guard of the players\' view holds: a hidden person and a withheld place stay out', async () => {
    const t = await runSheet();
    // the control: planned and not hidden, Brother Ash is on the panel (Lucan is the Plan's hidden one: never there)
    const shown = await req(t.port, 'POST', '/api/stage/asif', { key: GATE, actions: asIf(t.model, GATE) });
    assert.match(JSON.stringify(shown.json.view), /Brother Ash/, 'shown, he is there (so the next check means something)');
    assert.doesNotMatch(JSON.stringify(shown.json.view), /Lucan/, 'the Plan\'s hidden person is not');
    // Brother Ash planned, hidden as he arrives: on no panel, by name or by face
    const r = await req(t.port, 'POST', '/api/stage/asif', { key: GATE, actions: asIf(t.model, GATE, { hidden: [ASH, LUCAN] }) });
    assert.equal(r.status, 200, r.text);
    assert.doesNotMatch(JSON.stringify(r.json.view), /Brother Ash|Lucan/, 'a hidden person never reaches the view');
    assert.ok(!r.json.gm[r.json.at].people.includes(ASH), 'nor the panel the GM acts on');
    // the hub's withheld place: its panel never names it
    const h = await req(t.port, 'POST', '/api/stage/asif', { key: GATE_HOUSE, actions: asIf(t.model, GATE_HOUSE) });
    assert.equal(h.status, 200, h.text);
    assert.ok(h.json.at >= 0, 'the withheld place\'s panel is drawn');
    assert.equal(h.json.gm[h.json.at].place, 'Locations/The Gate House.md', 'the GM still knows the place');
    assert.doesNotMatch(JSON.stringify(h.json.view), /Gate House/, 'a withheld place\'s name never reaches the view');
    // the GM-only list stays out of the view itself
    for (const v of [r.json.view, h.json.view]) assert.doesNotMatch(JSON.stringify(v), /\.md\b|Characters\/|Locations\//, 'no vault path in the view');
  });

  it('takes the never-show words as the real players\' view does: a caption and a picture holding one stay out of both', async () => {
    // the players fixture, with player_site.never_show set: one word in a person's name, one in a picture's file name
    const vault = copyFixture('run-sheet-players');
    made.push(vault);
    const cfg = path.join(vault, '_meta', 'vault-config.yaml');
    const listed = fs.readFileSync(cfg, 'utf8').replace(/player_site:(\r?\n)/, '$&  never_show: [Quiet Dead, gatehouse]$1');
    assert.match(listed, /never_show: \[Quiet Dead, gatehouse\]/);
    fs.writeFileSync(cfg, listed);
    const picked = pickSession(listSessions(vault), 'Session 02 - The Test', vault);
    assert.ok(picked.session, picked.error);
    const t = createTableServer({ vaultPath: vault, session: picked.session, party: PARTY, threadsCmd: null, deps: { delayMs: 20, retryMs: [20], log: () => {}, playersDoorPort: 0 } });
    const port = await listenLocal(t.server, 0);
    closers.push(() => t.close());
    const put = async (o) => {
      const st = (await req(port, 'GET', '/api/state')).json;
      const r = await req(port, 'POST', '/api/actions', { stateId: st.stateId, base: st.rev, clientId: 'test', actions: [{ id: `nv-${st.rev}`, type: 'overlay', ...o }] });
      assert.equal(r.status, 200, r.text);
    };
    const realAfter = async (test) => {
      let real = null;
      for (let i = 0; i < 100; i++) {
        real = (await req(port, 'GET', '/api/players/view')).json;
        if (real && test(real)) return real;
        await new Promise((r) => setTimeout(r, 20));
      }
      return real;
    };
    // Quiet Dead's own face goes up, but the caption naming him is dropped, on the players' screen and in the GM's copy
    await put({ note: 'Characters/NPCs/Quiet Dead.md' });
    const real = await realAfter((v) => Boolean(v.overlay));
    assert.ok(real.overlay && real.overlay.pic, 'his face is up (so the caption check means something)');
    assert.equal(real.overlay.caption, null, 'the players\' screen drops the never-show caption');
    const asif = await req(port, 'POST', '/api/stage/asif', { key: '', actions: [] });
    assert.equal(asif.status, 200, asif.text);
    assert.deepEqual(noPics(asif.json.view), noPics(real), 'the GM\'s copy is the players\' view');
    assert.doesNotMatch(JSON.stringify(asif.json.view), /Quiet Dead/);
    assert.deepEqual(asif.json.basis.overlay, { pic: null, note: 'Characters/NPCs/Quiet Dead.md' }, 'the GM is told which overlay it was built on');
    // a picture whose file name holds a never-show word never goes up, in either
    await put({ pic: '_attachments/gatehouse-room.png' });
    const real2 = await realAfter((v) => !v.overlay);
    assert.equal(real2.overlay, undefined, 'the players\' screen refuses it');
    const asif2 = await req(port, 'POST', '/api/stage/asif', { key: '', actions: [] });
    assert.deepEqual(noPics(asif2.json.view), noPics(real2));
    assert.equal(asif2.json.view.overlay, undefined, 'nor does the GM\'s copy show it');
  });

  it('names what the GM\'s controls act on, panel by panel, outside the view', async () => {
    const t = await runSheet();
    const r = await req(t.port, 'POST', '/api/stage/asif', { key: GATE, actions: asIf(t.model, GATE) });
    const g = r.json.gm[r.json.at];
    assert.equal(r.json.gm.length, r.json.keys.length);
    assert.equal(g.key, GATE);
    assert.equal(g.place, 'Locations/The Gate.md');
    assert.ok(g.people.includes('Characters/NPCs/Brother Ash.md'), JSON.stringify(g));
    assert.deepEqual(Object.keys(g).sort(), ['fight', 'key', 'party', 'pcs', 'people', 'pictured', 'place', 'tiles']);
    // the note behind each face the players' panel draws, one for one with the view's faces (the Stage's × and ⤢ go on them)
    const p = r.json.view.panels[r.json.at];
    assert.equal(g.tiles.pcs.length, p.pcs.length);
    assert.equal(g.tiles.party.length, (p.party || []).length);
    assert.equal(g.tiles.people.length, p.people.length);
    assert.ok(g.tiles.people.includes('Characters/NPCs/Brother Ash.md'), JSON.stringify(g.tiles));
    assert.ok(!('gm' in r.json.view));
  });

  it('the players\' door never passes it', async () => {
    const t = await runSheet();
    const door = createPlayersDoor({ innerPort: () => t.port, port: 0 });
    const p = await door.start();
    closers.push(() => door.stop());
    assert.equal((await req(p, 'POST', '/api/stage/asif', { key: GATE, actions: [] })).status, 404);
    assert.equal((await req(p, 'GET', '/api/stage/asif')).status, 404);
    // the same route answers on the run sheet's own port, so the 404s are the door's
    assert.equal((await req(t.port, 'POST', '/api/stage/asif', { key: GATE, actions: [] })).status, 200);
  });
});

// #981: the preview is the players' view, so a heading the player site withholds names no one there either. Brother Ash,
// on the Gate's panel, made a `publish: stub` page whose `# Count Varga` sits before its one included section.
describe('POST /api/stage/asif: a withheld heading (#981)', () => {
  it('names no one in the preview; the GM\'s model keeps the name', async () => {
    const t = await runSheet((vault) => {
      const file = path.join(vault, ...ASH.split('/'));
      const text = fs.readFileSync(file, 'utf8').replace(/^name: .*\r?\n/m, '').replace(/^type: /m, 'publish: stub\npublish_include_sections: [Public]\ntype: ')
        .replace(/^---\r?\n\r?\n/m, '---\n\n# Count Varga\n\n## Public\nThe gate warden.\n\n');
      fs.writeFileSync(file, text);
    });
    assert.equal(t.model.notes[ASH].name, 'Count Varga', 'the GM keeps the true name');
    const r = await req(t.port, 'POST', '/api/stage/asif', { key: GATE, actions: asIf(t.model, GATE) });
    assert.equal(r.status, 200, r.text);
    assert.ok(r.json.gm[r.json.at].people.includes(ASH), 'he is on the panel (so the next check means something)');
    assert.doesNotMatch(JSON.stringify(r.json.view), /Varga/, 'the preview never names him by the withheld heading');
  });
});
