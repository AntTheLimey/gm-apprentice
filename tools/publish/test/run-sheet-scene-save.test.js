'use strict';
// Saving a Stage scene into the vault (Stage plan Task 6): the commands, and the route that runs them.
const { describe, it, after } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { createTableServer, listenLocal } = require('../lib/run-sheet/server');
const { listSessions, pickSession, stateIdOf } = require('../lib/run-sheet/sessions');
const { execFile } = require('node:child_process');
const { sceneSaveCommands, saveScene } = require('../lib/run-sheet/scene-save');

const FIXTURE = path.join(__dirname, 'fixtures', 'run-sheet-app');
const NOTE = 'Chapters/Chapter 1/Scenes/Dawn Camp.md';
const made = [];
const servers = [];
after(async () => {
  for (const s of servers) await s.close();
  for (const d of made) fs.rmSync(d, { recursive: true, force: true });
});

const scene = (over = {}) => ({ name: 'The Quay', people: [], hidden: [], pcs: [], things: [], backdrop: null, made: 'table', place: null, savedTo: null, ...over });
const session = { chapter: 'Chapters/Chapter 1/Chapter 1 - Start.md' };
const pkgOf = (c) => JSON.parse(c.stdin);

describe('sceneSaveCommands', () => {
  it('made at the table: scene-new then scene-package', () => {
    const cmds = sceneSaveCommands(scene({ people: ['NPCs/Roy.md'], place: 'Locations/Quay.md', backdrop: 'Pictures/q.png' }), null, session);
    assert.deepStrictEqual(cmds[0].args, ['scene-new', '--chapter', 'Chapter 1 - Start', '--title', 'The Quay']);
    assert.deepStrictEqual(cmds[1].args, ['scene-package', '--scene', 'The Quay', '--replace-backdrop']);
    assert.deepStrictEqual(pkgOf(cmds[1]), { entities: ['NPCs/Roy.md'], backdrop: 'Pictures/q.png', locations: ['Locations/Quay.md'], made_at: 'table' });
  });

  it('prep scene: scene-package only', () => {
    const cmds = sceneSaveCommands(scene({ name: 'Dawn Camp', made: 'prep', people: ['NPCs/Roy.md'] }), { sceneNote: NOTE, name: 'Dawn Camp' }, session);
    assert.strictEqual(cmds.length, 1);
    assert.deepStrictEqual(cmds[0].args, ['scene-package', '--scene', NOTE]);
    assert.deepStrictEqual(pkgOf(cmds[0]), { entities: ['NPCs/Roy.md'] });
  });

  it('a scene saved before is packaged on the note it was saved to', () => {
    const cmds = sceneSaveCommands(scene({ savedTo: 'Chapters/Chapter 1/Scenes/The Quay.md' }), null, session);
    assert.deepStrictEqual(cmds.map((c) => c.args[0]), ['scene-package']);
  });

  it('hub place passes --place, with no locations or made_at', () => {
    const ms = { key: 'b1.spot.ab12', hub: true, place: 'Locations/Chapel.md', sceneNote: NOTE };
    const cmds = sceneSaveCommands(scene({ made: 'prep', people: ['NPCs/Roy.md'], things: ['Items/Lantern.md'] }), ms, session);
    assert.deepStrictEqual(cmds[0].args, ['scene-package', '--scene', NOTE, '--place', 'Locations/Chapel.md']);
    assert.deepStrictEqual(pkgOf(cmds[0]), { entities: ['NPCs/Roy.md', 'Items/Lantern.md'] });
  });

  it('things are sorted by what each note is; hidden people are in the scene', () => {
    const kinds = { 'Maps/Quay.md': 'map', 'Docs/Letter.md': 'handout' };
    const cmds = sceneSaveCommands(scene({ people: ['NPCs/Roy.md'], hidden: ['NPCs/Roy.md', 'NPCs/Spy.md'], things: ['Maps/Quay.md', 'Docs/Letter.md', 'Items/Lantern.md'] }), null, session, { kindOf: (n) => kinds[n] || 'entity' });
    assert.deepStrictEqual(pkgOf(cmds[1]), { entities: ['Items/Lantern.md'], hidden: ['NPCs/Roy.md', 'NPCs/Spy.md'], maps: ['Maps/Quay.md'], handouts: ['Docs/Letter.md'], made_at: 'table' });
  });

  it('made-up people go in the Situation line, not the links', () => {
    const cmds = sceneSaveCommands(scene({ people: ['new:Mahout Raj', 'NPCs/Roy.md'] }), null, session);
    assert.deepStrictEqual(pkgOf(cmds[1]).entities, ['NPCs/Roy.md']);
    assert.deepStrictEqual(pkgOf(cmds[1]).also_here, ['Mahout Raj']);
  });

  it('refuses a scene with no name, or a session with no chapter', () => {
    assert.throws(() => sceneSaveCommands(scene({ name: ' ' }), null, session), /name the scene/);
    assert.throws(() => sceneSaveCommands(scene(), null, { chapter: null }), /no chapter/);
  });
});

function req(port, method, url, body) {
  return new Promise((resolve, reject) => {
    const data = JSON.stringify(body);
    const r = http.request({ host: '127.0.0.1', port, method, path: url, headers: { Host: `127.0.0.1:${port}`, 'Content-Type': 'application/json' } }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => resolve({ status: res.statusCode, json: JSON.parse(Buffer.concat(chunks).toString('utf8') || 'null') }));
    });
    r.on('error', reject);
    r.end(data);
  });
}

// A server on a copy of the fixture, with a fake for `gma vault-write`: every command it is handed is kept.
async function start({ refuse = null, slow = 0 } = {}) {
  const vault = fs.mkdtempSync(path.join(os.tmpdir(), 'rs-scene-save-'));
  made.push(vault);
  fs.cpSync(FIXTURE, vault, { recursive: true });
  const calls = [];
  const runSceneSave = async (cmd, stdin) => {
    calls.push({ cmd, stdin });
    if (slow) await new Promise((r) => { setTimeout(r, slow); });
    const sub = cmd[cmd.indexOf('vault-write') + 2];
    const write = cmd.includes('--write');
    if (refuse && refuse === sub && !write) return { ok: false, refused: true, why: 'a note named "The Quay" already exists' };
    if (sub === 'scene-new' && write) return { ok: true, out: 'CREATED\tChapters/Chapter 1/Scenes/The Quay.md\t\tscene template\n' };
    return { ok: true, out: '' };
  };
  const picked = pickSession(listSessions(vault), 'Session 02 - The Test', vault);
  const t = createTableServer({ vaultPath: vault, session: picked.session, fileLog: ['py', 'gma.py', 'vault-write', vault, 'table-log-new'], deps: { delayMs: 20, retryMs: [20], runSceneSave, runFileLog: () => ({ ok: true }) } });
  const port = await listenLocal(t.server, 0);
  const run = { ...t, port, stateId: stateIdOf(picked.session), vault, calls };
  servers.push(run);
  return run;
}
const act = (run, actions) => req(run.port, 'POST', '/api/actions', { stateId: run.stateId, actions });
const saved = (run, key) => run.store.get().state.scenes[key].savedTo;

describe('POST /api/scene-save', () => {
  it('previews, then writes, each command, and sceneSaved records the path', async () => {
    const run = await start();
    await act(run, [{ type: 'sceneName', key: 'sn-1', name: 'The Quay' }, { type: 'sceneAdd', key: 'sn-1', note: 'new:Mahout Raj' }, { type: 'sceneAdd', key: 'sn-1', note: 'Characters/NPCs/Brother Ash.md' }]);
    const r = await req(run.port, 'POST', '/api/scene-save', { key: 'sn-1' });
    assert.strictEqual(r.status, 200, JSON.stringify(r.json));
    assert.strictEqual(r.json.path, 'Chapters/Chapter 1/Scenes/The Quay.md');
    const sent = run.calls.map((c) => c.cmd.slice(c.cmd.indexOf('vault-write') + 2));
    assert.deepStrictEqual(sent.map((c) => [c[0], c.includes('--write')]), [['scene-new', false], ['scene-new', true], ['scene-package', false], ['scene-package', true]]);
    assert.strictEqual(sent[3][sent[3].indexOf('--scene') + 1], 'Chapters/Chapter 1/Scenes/The Quay.md', 'the package goes to the note that was made');
    assert.strictEqual(run.calls[0].cmd[run.calls[0].cmd.indexOf('vault-write') + 1], run.vault);
    assert.deepStrictEqual(JSON.parse(run.calls[3].stdin).also_here, ['Mahout Raj']);
    assert.strictEqual(saved(run, 'sn-1'), 'Chapters/Chapter 1/Scenes/The Quay.md');
  });

  it('a refused preview writes nothing and answers 409 with its message', async () => {
    const run = await start({ refuse: 'scene-new' });
    await act(run, [{ type: 'sceneName', key: 'sn-1', name: 'The Quay' }]);
    const r = await req(run.port, 'POST', '/api/scene-save', { key: 'sn-1' });
    assert.strictEqual(r.status, 409);
    assert.match(r.json.error, /already exists/);
    assert.ok(run.calls.every((c) => !c.cmd.includes('--write')), 'no --write was sent');
    assert.strictEqual(run.calls.length, 1, 'the second command never ran');
    assert.strictEqual(saved(run, 'sn-1'), null);
  });

  it('a package refused after the note was made keeps the note, so a retry packages it', async () => {
    const run = await start({ refuse: 'scene-package' });
    await act(run, [{ type: 'sceneName', key: 'sn-1', name: 'The Quay' }]);
    const r = await req(run.port, 'POST', '/api/scene-save', { key: 'sn-1' });
    assert.strictEqual(r.status, 409);
    assert.strictEqual(saved(run, 'sn-1'), 'Chapters/Chapter 1/Scenes/The Quay.md');
  });

  it('a scene that is not on the Stage is a 404', async () => {
    const run = await start();
    const r = await req(run.port, 'POST', '/api/scene-save', { key: 'nope' });
    assert.strictEqual(r.status, 404);
  });
});

describe('guards and notes', () => {
  it('two posts for one scene: one save, one 409', async () => {
    const run = await start({ slow: 80 });
    await act(run, [{ type: 'sceneName', key: 'sn-1', name: 'The Quay' }]);
    const [a, b] = await Promise.all([req(run.port, 'POST', '/api/scene-save', { key: 'sn-1' }), req(run.port, 'POST', '/api/scene-save', { key: 'sn-1' })]);
    assert.deepStrictEqual([a.status, b.status].sort(), [200, 409]);
    assert.match((a.status === 409 ? a : b).json.error, /already saving/);
    assert.strictEqual(run.calls.filter((c) => c.cmd.includes('scene-new') && c.cmd.includes('--write')).length, 1);
  });

  it('close() waits for a save that is running', async () => {
    const run = await start({ slow: 100 });
    await act(run, [{ type: 'sceneName', key: 'sn-1', name: 'The Quay' }]);
    const posted = req(run.port, 'POST', '/api/scene-save', { key: 'sn-1' });
    await new Promise((r) => { setTimeout(r, 30); });
    await run.close();
    assert.strictEqual(run.calls.filter((c) => c.cmd.includes('--write')).length, 2, 'both writes finished before close returned');
    await posted.catch(() => {});
  });

  it('made-up people at a hub place are named in the answer, not lost silently', async () => {
    const cmds = sceneSaveCommands(scene({ made: 'prep', people: ['new:Raj', 'NPCs/Roy.md'] }), { key: 'b1.spot.ab', hub: true, place: 'Locations/Chapel.md', sceneNote: NOTE }, session);
    assert.deepStrictEqual(cmds.notWritten, ['Raj']);
    assert.ok(!('also_here' in pkgOf(cmds[0])));
  });

  // the real gma on a copy of the fixture: awkward titles through scene-new, then scene-package on the path it made
  for (const title of ["Roy's Register", 'Wächter', 'Margaret "Meg" Cavendish']) {
    it(`real gma: ${title}`, async () => {
      const vault = fs.mkdtempSync(path.join(os.tmpdir(), 'rs-scene-real-'));
      made.push(vault);
      fs.cpSync(FIXTURE, vault, { recursive: true });
      const gma = path.join(__dirname, '..', '..', '..', 'skills', 'shared', 'scripts', 'gma.py');
      const run = (cmd, stdin) => new Promise((resolve) => {
        const child = execFile(cmd[0], cmd.slice(1), { maxBuffer: 1 << 20 }, (err, out, errText) => resolve(err ? { ok: false, why: (out.split('\n').find((l) => l.startsWith('ERROR')) || errText || err.message).trim() } : { ok: true, out }));
        child.stdin.end(stdin);
      });
      const cmds = sceneSaveCommands(scene({ name: title, people: ['new:Old Tam', 'Characters/NPCs/Brother Ash.md'] }), null, { chapter: 'Chapters/Chapter 1/Chapter 1.md' });
      const r = await saveScene(cmds, { base: ['python3', gma, 'vault-write', vault], run });
      assert.strictEqual(r.ok, true, r.error);
      const text = fs.readFileSync(path.join(vault, r.path), 'utf8');
      if (title.includes('"')) { // the file name drops the quotes; the title as typed is kept in `name`
        assert.ok(!r.path.includes('"'));
        assert.match(text, /^name: "Margaret \\"Meg\\" Cavendish"$/m);
      }
      assert.match(text, /made_at: table/);
      assert.match(text, /\[\[Brother Ash\]\]/);
      assert.match(text, /Also here, with no note yet: Old Tam\./);
    });
  }
});

describe('what is saved, and read back', () => {
  const other = { chapter: 'Chapters/Chapter 1/Chapter 1.md' };
  const gma = path.join(__dirname, '..', '..', '..', 'skills', 'shared', 'scripts', 'gma.py');
  const realRun = (cmd, stdin) => new Promise((resolve) => {
    const child = execFile(cmd[0], cmd.slice(1), { maxBuffer: 1 << 20 }, (err, out, errText) => resolve(err ? { ok: false, why: (out.split('\n').find((l) => l.startsWith('ERROR')) || errText || err.message).trim() } : { ok: true, out }));
    child.stdin.end(stdin);
  });
  const copy = () => {
    const vault = fs.mkdtempSync(path.join(os.tmpdir(), 'rs-scene-rt-'));
    made.push(vault);
    fs.cpSync(FIXTURE, vault, { recursive: true });
    return vault;
  };
  const { readRunSheet } = require('../lib/run-sheet/read');
  const PLAN = 'Chapters/Chapter 1/Sessions/Session 02/Session 02 - The Test - Plan.md';
  const ASH = 'Characters/NPCs/Brother Ash.md';

  it('a picture thing is a handout, and a read keeps it', async () => {
    const vault = copy();
    fs.mkdirSync(path.join(vault, 'Pictures'), { recursive: true });
    fs.writeFileSync(path.join(vault, 'Pictures', 'quay.png'), 'x');
    const cmds = sceneSaveCommands(scene({ things: ['Pictures/quay.png'] }), null, other);
    assert.deepStrictEqual(pkgOf(cmds[1]).handouts, ['Pictures/quay.png']);
    assert.ok(!pkgOf(cmds[1]).entities);
    const r = await saveScene(cmds, { base: ['python3', gma, 'vault-write', vault], run: realRun });
    assert.strictEqual(r.ok, true, r.error);
    const sc = readRunSheet(vault, PLAN).scenes.find((x) => x.sceneNote === r.path);
    assert.ok(sc && sc.handouts.some((h) => /quay\.png$/.test(h)), JSON.stringify(sc));
  });

  it('a hidden person is saved as hidden, read back hidden, and the first put-up leaves them off the panel', async () => {
    const vault = copy();
    const cmds = sceneSaveCommands(scene({ people: [ASH], hidden: [ASH] }), null, other);
    assert.deepStrictEqual(pkgOf(cmds[1]).hidden, [ASH]);
    assert.ok(!pkgOf(cmds[1]).entities);
    const r = await saveScene(cmds, { base: ['python3', gma, 'vault-write', vault], run: realRun });
    assert.strictEqual(r.ok, true, r.error);
    const sc = readRunSheet(vault, PLAN).scenes.find((x) => x.sceneNote === r.path);
    assert.deepStrictEqual(sc.hidden, [ASH]);
    assert.ok(sc.people.some((p) => p.note === ASH));
    const RS = require('../lib/run-sheet/web/state');
    const up = RS.reduce(RS.emptyState({}), { type: 'sceneUp', key: sc.key, people: sc.people.map((p) => p.note), hidden: sc.hidden }, new Date().toISOString());
    assert.deepStrictEqual(up.scenes[sc.key].hidden, [ASH]);
    assert.ok(!JSON.stringify(up.panels[sc.key] || {}).includes('Brother Ash'), 'not on the players screen');
  });

  it('the Stage backdrop replaces a hand-set one only through --replace-backdrop', () => {
    const cmds = sceneSaveCommands(scene({ backdrop: 'Pictures/q.png', savedTo: NOTE }), null, other);
    assert.ok(cmds[0].args.includes('--replace-backdrop'));
    assert.ok(!sceneSaveCommands(scene({ savedTo: NOTE }), null, other)[0].args.includes('--replace-backdrop'));
  });

  it('a path that leaves the vault is refused, not read', async () => {
    const run = await start();
    await act(run, [{ type: 'sceneName', key: 'sn-1', name: 'The Quay' }, { type: 'sceneAdd', key: 'sn-1', note: '../../etc/hosts', kind: 'thing' }]);
    const r = await req(run.port, 'POST', '/api/scene-save', { key: 'sn-1' });
    assert.strictEqual(r.status, 409);
    assert.match(r.json.error, /outside the vault/);
    assert.strictEqual(run.calls.length, 0);
  });
});
