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
    assert.deepStrictEqual(cmds[0].args, ['scene-new', '--chapter', 'Chapter 1 - Start', '--title', 'The Quay', '--step-name']);
    assert.deepStrictEqual(cmds[1].args, ['scene-package', '--scene', 'The Quay', '--replace-backdrop']);
    assert.deepStrictEqual(pkgOf(cmds[1]), { entities: ['NPCs/Roy.md'], unhide: ['NPCs/Roy.md'], backdrop: 'Pictures/q.png', locations: ['Locations/Quay.md'], made_at: 'table' });
  });

  it('prep scene: scene-package only', () => {
    const cmds = sceneSaveCommands(scene({ name: 'Dawn Camp', made: 'prep', people: ['NPCs/Roy.md'] }), { sceneNote: NOTE, name: 'Dawn Camp' }, session);
    assert.strictEqual(cmds.length, 1);
    assert.deepStrictEqual(cmds[0].args, ['scene-package', '--scene', NOTE]);
    assert.deepStrictEqual(pkgOf(cmds[0]), { entities: ['NPCs/Roy.md'], unhide: ['NPCs/Roy.md'] });
  });

  it('a scene saved before is packaged on the note it was saved to', () => {
    const cmds = sceneSaveCommands(scene({ savedTo: 'Chapters/Chapter 1/Scenes/The Quay.md' }), null, session);
    assert.deepStrictEqual(cmds.map((c) => c.args[0]), ['scene-package']);
  });

  it('hub place passes --place, with no locations or made_at', () => {
    const ms = { key: 'b1.spot.ab12', hub: true, place: 'Locations/Chapel.md', sceneNote: NOTE };
    const cmds = sceneSaveCommands(scene({ made: 'prep', people: ['NPCs/Roy.md'], things: ['Items/Lantern.md'] }), ms, session);
    assert.deepStrictEqual(cmds[0].args, ['scene-package', '--scene', NOTE, '--place', 'Locations/Chapel.md']);
    assert.deepStrictEqual(pkgOf(cmds[0]), { entities: ['NPCs/Roy.md', 'Items/Lantern.md'], unhide: ['NPCs/Roy.md'] });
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

  it('a new scene asks the writer to step a taken name; the batch then names the file the writer picked', async () => {
    const cmds = sceneSaveCommands(scene({ name: 'Quay', place: 'Locations/Quay.md' }), null, session);
    assert.deepStrictEqual(cmds[0].args.slice(-3), ['--title', 'Quay', '--step-name']);
    assert.ok(!('name' in pkgOf(cmds[1])), 'no name until the writer says the file name differs');
    const calls = [];
    const run = async (cmd, stdin) => {
      calls.push({ cmd, stdin });
      if (!cmd.includes('batch')) return { ok: true, out: 'WOULD-CREATE\tChapters/Chapter 1/Scenes/Quay - Scene.md\t\tscene template\n' };
      return { ok: true, out: cmd.includes('--write') ? 'CREATED\tChapters/Chapter 1/Scenes/Quay - Scene.md\t\tscene template\n' : '' };
    };
    const r = await saveScene(cmds, { base: ['gma', 'vault-write', '/v'], run });
    assert.deepStrictEqual(r, { ok: true, path: 'Chapters/Chapter 1/Scenes/Quay - Scene.md' });
    assert.deepStrictEqual(calls[0].cmd.slice(3), ['scene-new', '--chapter', 'Chapter 1 - Start', '--title', 'Quay', '--step-name']);
    const lines = calls[1].stdin.split('\n');
    assert.strictEqual(lines[0], "=== scene-new --chapter 'Chapter 1 - Start' --title 'Quay - Scene'", 'the batch names the file exactly, no stepping');
    assert.strictEqual(lines[1], "=== scene-package --scene 'Quay - Scene'");
    assert.strictEqual(JSON.parse(lines[2]).name, 'Quay');
    assert.deepStrictEqual(JSON.parse(lines[2]).locations, ['Locations/Quay.md']);
  });

  it('a preview that names no new file saves nothing', async () => {
    const cmds = sceneSaveCommands(scene(), null, session);
    const calls = [];
    const r = await saveScene(cmds, { base: ['gma', 'vault-write', '/v'], run: async (cmd) => { calls.push(cmd); return { ok: true, out: '' }; } });
    assert.strictEqual(r.ok, false);
    assert.match(r.error, /did not say what the new scene note would be called/);
    assert.strictEqual(calls.length, 1);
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
async function start({ refuse = null, slow = 0, real = false } = {}) {
  const vault = fs.mkdtempSync(path.join(os.tmpdir(), 'rs-scene-save-'));
  made.push(vault);
  fs.cpSync(FIXTURE, vault, { recursive: true });
  const calls = [];
  const runSceneSave = async (cmd, stdin) => {
    calls.push({ cmd, stdin });
    if (slow) await new Promise((r) => { setTimeout(r, slow); });
    const sub = cmd[cmd.indexOf('vault-write') + 2];
    const write = cmd.includes('--write');
    // a batch's commands are its `=== <command>` lines
    const subs = sub === 'batch' ? [...String(stdin).matchAll(/^=== (\S+)/gm)].map((m) => m[1]) : [sub];
    if (refuse && subs.includes(refuse) && !write) return { ok: false, refused: true, why: 'a note named "The Quay" already exists' };
    if (subs.includes('scene-new') && write) return { ok: true, out: 'CREATED\tChapters/Chapter 1/Scenes/The Quay.md\t\tscene template\n' };
    if (sub === 'scene-new') return { ok: true, out: 'WOULD-CREATE\tChapters/Chapter 1/Scenes/The Quay.md\t\tscene template\n' }; // the name preview
    return { ok: true, out: '' };
  };
  const picked = pickSession(listSessions(vault), 'Session 02 - The Test', vault);
  // `real`: the real `gma vault-write`, on the copy
  const gmaPy = path.join(__dirname, '..', '..', '..', 'skills', 'shared', 'scripts', 'gma.py');
  const realSave = (cmd, stdin) => new Promise((resolve) => {
    calls.push({ cmd, stdin });
    const child = execFile(cmd[0], cmd.slice(1), { maxBuffer: 1 << 20 }, (err, out, errText) => resolve(err ? { ok: false, why: (out.split('\n').find((l) => l.startsWith('ERROR')) || errText || err.message).trim() } : { ok: true, out }));
    child.stdin.end(stdin);
  });
  const realDeps = real ? { runSceneSave: realSave, sceneBase: ['python3', gmaPy, 'vault-write', vault] } : { runSceneSave };
  const t = createTableServer({ vaultPath: vault, session: picked.session, fileLog: ['py', 'gma.py', 'vault-write', vault, 'table-log-new'], deps: { delayMs: 20, retryMs: [20], ...realDeps, runFileLog: () => ({ ok: true }) } });
  const port = await listenLocal(t.server, 0);
  const run = { ...t, port, stateId: stateIdOf(picked.session), vault, calls };
  servers.push(run);
  return run;
}
const act = (run, actions) => req(run.port, 'POST', '/api/actions', { stateId: run.stateId, actions });
const saved = (run, key) => run.store.get().state.scenes[key].savedTo;

describe('POST /api/scene-save', () => {
  it('a new scene and its package: one batch, previewed, then written; sceneSaved records the path', async () => {
    const run = await start();
    await act(run, [{ type: 'sceneName', key: 'sn-1', name: 'The Quay' }, { type: 'sceneAdd', key: 'sn-1', note: 'new:Mahout Raj' }, { type: 'sceneAdd', key: 'sn-1', note: 'Characters/NPCs/Brother Ash.md' }]);
    const r = await req(run.port, 'POST', '/api/scene-save', { key: 'sn-1' });
    assert.strictEqual(r.status, 200, JSON.stringify(r.json));
    assert.strictEqual(r.json.path, 'Chapters/Chapter 1/Scenes/The Quay.md');
    const sent = run.calls.map((c) => c.cmd.slice(c.cmd.indexOf('vault-write') + 2));
    assert.deepStrictEqual([sent[0][0], ...sent[0].slice(-3)], ['scene-new', '--title', 'The Quay', '--step-name'], 'the writer is asked for the file name first');
    assert.deepStrictEqual(sent.slice(1), [['batch', '-'], ['batch', '-', '--write']]);
    assert.strictEqual(run.calls[1].stdin, run.calls[2].stdin, 'the write is the batch that was previewed');
    const blocks = run.calls[1].stdin.split('\n');
    assert.match(blocks[0], /^=== scene-new --chapter \S.* --title 'The Quay'$/);
    assert.strictEqual(blocks[1], "=== scene-package --scene 'The Quay'", 'the package finds the note the batch is making');
    assert.deepStrictEqual(JSON.parse(blocks[2]).also_here, ['Mahout Raj']);
    assert.strictEqual(run.calls[0].cmd[run.calls[0].cmd.indexOf('vault-write') + 1], run.vault);
    assert.strictEqual(saved(run, 'sn-1'), 'Chapters/Chapter 1/Scenes/The Quay.md');
  });

  it('a refused preview writes nothing and answers 409 with its message', async () => {
    const run = await start({ refuse: 'scene-new' });
    await act(run, [{ type: 'sceneName', key: 'sn-1', name: 'The Quay' }]);
    const r = await req(run.port, 'POST', '/api/scene-save', { key: 'sn-1' });
    assert.strictEqual(r.status, 409);
    assert.match(r.json.error, /already exists/);
    assert.ok(run.calls.every((c) => !c.cmd.includes('--write')), 'no --write was sent');
    assert.strictEqual(run.calls.length, 1, 'only the preview ran');
    assert.strictEqual(saved(run, 'sn-1'), null);
  });

  it('a refused package refuses the whole batch: no note is made, the scene stays unsaved', async () => {
    const run = await start({ refuse: 'scene-package' });
    await act(run, [{ type: 'sceneName', key: 'sn-1', name: 'The Quay' }]);
    const r = await req(run.port, 'POST', '/api/scene-save', { key: 'sn-1' });
    assert.strictEqual(r.status, 409);
    assert.ok(run.calls.every((c) => !c.cmd.includes('--write')), 'no --write was sent');
    assert.strictEqual(saved(run, 'sn-1'), null);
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
    assert.strictEqual(run.calls.filter((c) => c.cmd.includes('--write')).length, 1);
  });

  it('close() waits for a save that is running', async () => {
    const run = await start({ slow: 100 });
    await act(run, [{ type: 'sceneName', key: 'sn-1', name: 'The Quay' }]);
    const posted = req(run.port, 'POST', '/api/scene-save', { key: 'sn-1' });
    await new Promise((r) => { setTimeout(r, 30); });
    await run.close();
    assert.strictEqual(run.calls.filter((c) => c.cmd.includes('--write')).length, 1, 'the write finished before close returned');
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

// A root picture is listed as ./plate.png on the Stage. Saved, it is linked [[plate.png]], never [[./plate.png]] (Obsidian
// reads ./ from the note's folder; the site does not know it). If a same-named picture in the pictures folder would take
// that bare name, that one picture is not saved, the GM is told, and the rest of the scene is.
describe('a root picture saved from the Stage', () => {
  const { readRunSheet } = require('../lib/run-sheet/read');
  const PLAN2 = 'Chapters/Chapter 1/Sessions/Session 02/Session 02 - The Test - Plan.md';
  const ASH = 'Characters/NPCs/Brother Ash.md';
  const savedText = (run, r) => fs.readFileSync(path.join(run.vault, r.json.path), 'utf8');
  it('saves as [[plate.png]] and reads back as the root file', async () => {
    const run = await start({ real: true });
    fs.writeFileSync(path.join(run.vault, 'plate.png'), 'root');
    fs.writeFileSync(path.join(run.vault, 'deck.png'), 'root deck');
    await act(run, [{ type: 'sceneName', key: 'sn-1', name: 'The Quay' }, { type: 'sceneAdd', key: 'sn-1', note: ASH, kind: 'person' },
      { type: 'sceneAdd', key: 'sn-1', note: './deck.png', kind: 'thing' }, { type: 'sceneBackdrop', key: 'sn-1', note: './plate.png' }]);
    const r = await req(run.port, 'POST', '/api/scene-save', { key: 'sn-1' });
    assert.strictEqual(r.status, 200, JSON.stringify(r.json));
    assert.ok(!r.json.note, 'nothing refused');
    const text = savedText(run, r);
    assert.match(text, /^backdrop: "\[\[plate\.png\]\]"$/m);
    assert.match(text, /"\[\[deck\.png\]\]"/);
    assert.doesNotMatch(text, /\.\//, 'no ./ in the note');
    const sc = readRunSheet(run.vault, PLAN2).scenes.find((x) => x.sceneNote === r.json.path);
    assert.strictEqual(sc.backdrop, 'plate.png');
    const { buildIndex } = require('../lib/run-sheet/notes');
    assert.strictEqual(buildIndex(run.vault).picture(sc.backdrop), 'plate.png', 'the root file');
  });
  it('with a same-named attachment, that picture is refused by name and nothing else is lost', async () => {
    const run = await start({ real: true });
    fs.writeFileSync(path.join(run.vault, 'plate.png'), 'root');
    fs.writeFileSync(path.join(run.vault, 'deck.png'), 'root deck');
    fs.mkdirSync(path.join(run.vault, '_attachments'), { recursive: true });
    fs.writeFileSync(path.join(run.vault, '_attachments', 'plate.png'), 'the site\'s');
    await act(run, [{ type: 'sceneName', key: 'sn-1', name: 'The Quay' }, { type: 'sceneAdd', key: 'sn-1', note: ASH, kind: 'person' },
      { type: 'sceneAdd', key: 'sn-1', note: './deck.png', kind: 'thing' }, { type: 'sceneAdd', key: 'sn-1', note: './plate.png', kind: 'thing' },
      { type: 'sceneBackdrop', key: 'sn-1', note: './plate.png' }]);
    const r = await req(run.port, 'POST', '/api/scene-save', { key: 'sn-1' });
    assert.strictEqual(r.status, 200, JSON.stringify(r.json));
    assert.match(String(r.json.note), /not saved: plate\.png/);
    const text = savedText(run, r);
    assert.doesNotMatch(text, /plate\.png/, 'the picture is not linked');
    assert.match(text, /^backdrop: ""$/m);
    assert.match(text, /\[\[Brother Ash\]\]/);
    assert.match(text, /"\[\[deck\.png\]\]"/, 'the rest of the scene is saved');
  });
});

describe('a picture by a folder path that is not there', () => {
  it('is left out alone, named "no such file", never saved as its bare name', async () => {
    const run = await start({ real: true });
    fs.mkdirSync(path.join(run.vault, '_attachments'), { recursive: true });
    fs.writeFileSync(path.join(run.vault, '_attachments', 'plate.png'), 'unrelated');
    fs.writeFileSync(path.join(run.vault, 'deck.png'), 'root deck');
    await act(run, [{ type: 'sceneName', key: 'sn-1', name: 'The Quay' }, { type: 'sceneAdd', key: 'sn-1', note: 'Characters/NPCs/Brother Ash.md', kind: 'person' },
      { type: 'sceneAdd', key: 'sn-1', note: './deck.png', kind: 'thing' }, { type: 'sceneBackdrop', key: 'sn-1', note: 'Old Maps/plate.png' }]);
    const r = await req(run.port, 'POST', '/api/scene-save', { key: 'sn-1' });
    assert.strictEqual(r.status, 200, JSON.stringify(r.json));
    assert.match(String(r.json.note), /not saved: Old Maps\/plate\.png \(no such file\)/);
    const text = fs.readFileSync(path.join(run.vault, r.json.path), 'utf8');
    assert.doesNotMatch(text, /plate\.png/, 'no bare [[plate.png]] for the unrelated attachment');
    assert.match(text, /\[\[Brother Ash\]\]/);
    assert.match(text, /"\[\[deck\.png\]\]"/, 'the rest of the scene is saved');
  });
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

  it('a picture in a folder keeps its vault path: saved as backdrop and handout, read back, it resolves and projects', async () => {
    const vault = copy();
    fs.mkdirSync(path.join(vault, 'Pictures'), { recursive: true });
    fs.writeFileSync(path.join(vault, 'Pictures', 'quay.png'), 'x');
    fs.writeFileSync(path.join(vault, 'Pictures', 'deck.avif'), 'x');
    const cmds = sceneSaveCommands(scene({ things: ['Pictures/deck.avif'], backdrop: 'Pictures/quay.png' }), null, other);
    assert.deepStrictEqual(pkgOf(cmds[1]).handouts, ['Pictures/deck.avif'], 'an AVIF is a picture: a handout, not an entity');
    const r = await saveScene(cmds, { base: ['python3', gma, 'vault-write', vault], run: realRun });
    assert.strictEqual(r.ok, true, r.error);
    const text = fs.readFileSync(path.join(vault, r.path), 'utf8');
    assert.match(text, /backdrop: "\[\[Pictures\/quay\.png\]\]"/);
    const sc = readRunSheet(vault, PLAN).scenes.find((x) => x.sceneNote === r.path);
    assert.strictEqual(sc.backdrop, 'Pictures/quay.png');
    assert.ok(fs.existsSync(path.join(vault, sc.backdrop)), 'the backdrop names the real file');
    assert.ok(sc.handouts.includes('Pictures/deck.avif'), JSON.stringify(sc.handouts));
    // put up next session: the players' screen shows the picture
    const RS = require('../lib/run-sheet/web/state');
    const { forPlayers } = require('../lib/run-sheet/players');
    const { keeperPictures } = require('../lib/run-sheet/keeper-pictures');
    const { buildIndex } = require('../lib/run-sheet/notes');
    const at = new Date().toISOString();
    let st = RS.reduce(RS.emptyState({}), { type: 'sceneSeed', key: sc.key, made: sc.made, people: [], hidden: [], things: [], backdrop: sc.backdrop }, at);
    st = RS.reduce(st, { type: 'sceneUp', key: sc.key, people: [], hidden: [] }, at);
    const idx = buildIndex(vault);
    const ids = [];
    const view = forPlayers(readRunSheet(vault, PLAN), st, { picId: (p) => { ids.push(p); return 'pic1'; }, keeper: keeperPictures({ notes: idx, shown: [] }), picture: (p) => idx.picture(p) });
    assert.ok(view.panels.some((p) => p.backdrop === '/players/pic/pic1'), JSON.stringify(view.panels));
    assert.ok(ids.includes('Pictures/quay.png'));
  });

  it('a picture saved by its folder path reopens as that file, though the pictures folder holds one of the same name (Codex I1)', async () => {
    const vault = copy();
    fs.mkdirSync(path.join(vault, 'Pictures'), { recursive: true });
    fs.mkdirSync(path.join(vault, '_attachments'), { recursive: true });
    fs.writeFileSync(path.join(vault, 'Pictures', 'quay.png'), 'mine');
    fs.writeFileSync(path.join(vault, '_attachments', 'quay.png'), 'other');
    const cmds = sceneSaveCommands(scene({ backdrop: 'Pictures/quay.png' }), null, other);
    const r = await saveScene(cmds, { base: ['python3', gma, 'vault-write', vault], run: realRun });
    assert.strictEqual(r.ok, true, r.error);
    const sc = readRunSheet(vault, PLAN).scenes.find((x) => x.sceneNote === r.path);
    assert.strictEqual(sc.backdrop, 'Pictures/quay.png', 'the saved path, never the same-named attachment');
    const { buildIndex } = require('../lib/run-sheet/notes');
    const idx = buildIndex(vault);
    assert.strictEqual(idx.picture('Pictures/quay.png'), 'Pictures/quay.png');
    assert.strictEqual(idx.picture('quay.png'), '_attachments/quay.png', 'a bare name still finds the pictures folder');
    assert.strictEqual(idx.picture('Elsewhere/quay.png'), null, 'a folder path that is not there is no picture');
  });

  it('a package refused by the vault leaves no note behind (one batch)', async () => {
    const vault = copy();
    // the vault's own scene template holds a shape scene-package will not rewrite
    fs.mkdirSync(path.join(vault, '_Templates'), { recursive: true });
    const shared = fs.readFileSync(path.join(__dirname, '..', '..', '..', 'skills', 'shared', 'templates', 'scene.md'), 'utf8');
    fs.writeFileSync(path.join(vault, '_Templates', '_Template_Scene.md'), shared.replace(/^entities: \[\]$/m, 'entities: "[[Brother Ash]]"'));
    const cmds = sceneSaveCommands(scene({ people: [ASH] }), null, other);
    const r = await saveScene(cmds, { base: ['python3', gma, 'vault-write', vault], run: realRun });
    assert.strictEqual(r.ok, false);
    assert.match(r.error, /entities is not a list/);
    assert.ok(!fs.existsSync(path.join(vault, 'Chapters', 'Chapter 1', 'Scenes', 'The Quay.md')), 'no note');
  });

  it('a scene made at a place and named for it saves, with its place', async () => {
    const vault = copy();
    const place = 'Locations/The Gate.md';
    const cmds = sceneSaveCommands(scene({ name: 'The Gate', place }), null, other);
    const r = await saveScene(cmds, { base: ['python3', gma, 'vault-write', vault], run: realRun });
    assert.strictEqual(r.ok, true, r.error);
    assert.strictEqual(r.path, 'Chapters/Chapter 1/Scenes/The Gate - Scene.md');
    const sc = readRunSheet(vault, PLAN).scenes.find((x) => x.sceneNote === r.path);
    assert.strictEqual(sc.name, 'The Gate');
    assert.strictEqual(sc.place, place);
    assert.strictEqual(sc.savedTo, r.path, 'next session it is already a note: the Stage updates it, never makes it again');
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

  it('a reveal sticks: hidden in session 1, shown and saved in session 2, not hidden in session 3', async () => {
    const vault = copy();
    const RS = require('../lib/run-sheet/web/state');
    const at = new Date().toISOString();
    const base = ['python3', gma, 'vault-write', vault];
    // session 1: the cultist is in the scene, hidden, and it is saved
    const one = await saveScene(sceneSaveCommands(scene({ people: [ASH], hidden: [ASH] }), null, other), { base, run: realRun });
    assert.strictEqual(one.ok, true, one.error);
    // session 2: the Stage seeds the carried-over scene from its note; the GM shows him and saves
    const sc2 = readRunSheet(vault, PLAN).scenes.find((x) => x.sceneNote === one.path);
    assert.deepStrictEqual(sc2.hidden, [ASH]);
    let st = RS.reduce(RS.emptyState({}), { type: 'sceneSeed', key: sc2.key, made: sc2.made, people: sc2.people.map((p) => p.note), hidden: sc2.hidden, things: [], backdrop: null, savedTo: sc2.savedTo }, at);
    st = RS.reduce(st, { type: 'sceneHide', key: sc2.key, note: ASH, hidden: false }, at);
    const two = await saveScene(sceneSaveCommands(st.scenes[sc2.key], sc2, other), { base, run: realRun });
    assert.strictEqual(two.ok, true, two.error);
    assert.strictEqual(two.path, one.path, 'the same note, updated');
    // session 3: he comes back shown
    const sc3 = readRunSheet(vault, PLAN).scenes.find((x) => x.sceneNote === one.path);
    assert.deepStrictEqual(sc3.hidden, []);
    assert.ok(sc3.people.some((p) => p.note === ASH));
  });

  it('the Stage backdrop replaces a hand-set one only through --replace-backdrop', () => {
    const cmds = sceneSaveCommands(scene({ backdrop: 'Pictures/q.png', savedTo: NOTE }), null, other);
    assert.ok(cmds[0].args.includes('--replace-backdrop'));
    assert.ok(!sceneSaveCommands(scene({ savedTo: NOTE }), null, other)[0].args.includes('--replace-backdrop'));
  });

  // Codex I6: a table-made scene the next Plan links is a beat, and still already a note
  it('a table scene linked from the next Plan is seeded as saved: put up unchanged, nothing to recreate', async () => {
    const vault = copy();
    const r = await saveScene(sceneSaveCommands(scene({ people: [ASH] }), null, other), { base: ['python3', gma, 'vault-write', vault], run: realRun });
    assert.strictEqual(r.ok, true, r.error);
    const planPath = path.join(vault, PLAN);
    fs.writeFileSync(planPath, fs.readFileSync(planPath, 'utf8').replace('## Contingency Scenes', '### [[The Quay]]\n**Starts it:** back at the quay\n\n## Contingency Scenes'));
    const model = readRunSheet(vault, PLAN);
    const sc = model.scenes.find((x) => x.sceneNote === r.path);
    assert.ok(sc && sc.beat, 'read as a beat of the Plan');
    assert.strictEqual(sc.made, 'table');
    assert.strictEqual(sc.savedTo, r.path, 'the beat branch seeds the note too');
    const RS = require('../lib/run-sheet/web/state');
    const R = require('../lib/run-sheet/record');
    const { readTableLog } = require('../lib/run-sheet/table-log');
    const at = new Date().toISOString();
    let st = RS.reduce(RS.emptyState({}), { type: 'sceneSeed', key: sc.key, made: sc.made, people: sc.people.map((p) => p.note), hidden: sc.hidden, things: [], backdrop: null, savedTo: sc.savedTo }, at);
    st = RS.reduce(st, { type: 'sceneUp', key: sc.key }, at);
    const offered = () => readTableLog(R.tableLogBody(model, st, { linkFor: () => null, timeOf: () => '21:00' })).sections.get('Scenes made at the table, not saved').trim();
    assert.strictEqual(offered(), '', 'put up unchanged: never a second scene-new');
    st = RS.reduce(st, { type: 'sceneAdd', key: sc.key, note: 'Items/Lantern.md', kind: 'thing' }, at);
    assert.match(offered(), /already a note, update it/);
    // a prep scene of the Plan is not one: it has no savedTo
    assert.ok(model.scenes.filter((x) => x.beat && x.made === 'prep').every((x) => !x.savedTo));
  });

  // Codex I6 (fix-wave 2): the next Plan spreads a table-made scene over a hub: each place is already that note
  it('a table scene the next Plan makes a hub: its places are seeded as saved, and a changed one is updated at its place', async () => {
    const vault = copy();
    const r = await saveScene(sceneSaveCommands(scene({ people: [ASH] }), null, other), { base: ['python3', gma, 'vault-write', vault], run: realRun });
    assert.strictEqual(r.ok, true, r.error);
    const planPath = path.join(vault, PLAN);
    fs.writeFileSync(planPath, fs.readFileSync(planPath, 'utf8').replace('## Contingency Scenes', '### [[The Quay]] (hub)\n**[[The Gate House]]**: the gate.\n**[[The Chapel Yard]]**: the yard.\n\n## Contingency Scenes'));
    const model = readRunSheet(vault, PLAN);
    const spots = model.scenes.filter((x) => x.hub && x.sceneNote === r.path);
    assert.strictEqual(spots.length, 2);
    for (const sp of spots) assert.strictEqual(sp.savedTo, r.path, `${sp.place} is already the note`);
    const RS = require('../lib/run-sheet/web/state');
    const R = require('../lib/run-sheet/record');
    const { readTableLog } = require('../lib/run-sheet/table-log');
    const at = new Date().toISOString();
    let st = RS.emptyState({});
    for (const sp of spots) {
      st = RS.reduce(st, { type: 'sceneSeed', key: sp.key, made: sp.made, people: sp.people.map((p) => p.note).filter(Boolean), hidden: sp.hidden, things: [], backdrop: null, place: sp.place, savedTo: sp.savedTo }, at);
      st = RS.reduce(st, { type: 'sceneUp', key: sp.key }, at);
    }
    const offered = () => readTableLog(R.tableLogBody(model, st, { linkFor: (p) => `[[${String(p).replace(/\.md$/, '')}]]`, timeOf: () => '21:00' })).sections.get('Scenes made at the table, not saved').trim();
    assert.strictEqual(offered(), '', 'no place is offered as a new scene');
    st = RS.reduce(st, { type: 'sceneAdd', key: spots[0].key, note: 'Items/Lantern.md', kind: 'thing' }, at);
    assert.match(offered(), /already a note, update it at its place: /);
    const cmds = sceneSaveCommands(st.scenes[spots[0].key], spots[0], other);
    assert.deepStrictEqual(cmds.map((c) => c.args.slice(0, 3)), [['scene-package', '--scene', r.path]], 'the Stage saves it into that note, at its place');
    assert.ok(cmds[0].args.includes('--place'));
  });

  // Codex (new): a reveal at one place of a hub leaves the scene's hold at its other places
  it('shown at the Gate House, a person the hub hides stays hidden at the Chapel Yard next session', async () => {
    const vault = copy();
    const planPath = path.join(vault, PLAN);
    fs.writeFileSync(planPath, fs.readFileSync(planPath, 'utf8').replace('### Scene 3: Dawn (hub)', '### [[Dawn Camp]] (hub)'));
    fs.writeFileSync(path.join(vault, NOTE), '---\ntype: scene\nchapter: "[[Chapter 1]]"\nstatus: planned\nentities: []\nhidden:\n  - "[[Brother Ash]]"\nmaps: []\nhandouts: []\nplaces: {}\n---\n\nDawn.\n');
    const spots = () => {
      const m = readRunSheet(vault, PLAN);
      const hub = m.scenes.filter((x) => x.hub && x.sceneNote === NOTE);
      return { house: hub.find((x) => x.place === 'Locations/The Gate House.md'), yard: hub.find((x) => x.place === 'Locations/The Chapel Yard.md') };
    };
    const before = spots();
    assert.deepStrictEqual([before.house.hidden, before.yard.hidden], [[ASH], [ASH]]);
    const ms = before.house;
    const cmds = sceneSaveCommands(scene({ made: 'prep', people: [ASH] }), ms, other);
    assert.ok(cmds[0].args.includes('--place'));
    const r = await saveScene(cmds, { base: ['python3', gma, 'vault-write', vault], run: realRun });
    assert.strictEqual(r.ok, true, r.error);
    const after = spots();
    assert.deepStrictEqual(after.house.hidden, [], 'the reveal sticks where it was made');
    assert.deepStrictEqual(after.yard.hidden, [ASH], 'and only there');
    assert.ok(after.house.people.some((p) => p.note === ASH));
    assert.match(fs.readFileSync(path.join(vault, NOTE), 'utf8'), /^hidden:\n {2}- "\[\[Brother Ash\]\]"$/m, 'the scene-wide hold is kept');
  });

  // Codex fix-wave 2: a place's block is keyed by the place note's path, and a key two notes share applies to neither
  it('a place block is keyed by path; an older bare key works while unique, and a second Gate House added later inherits nothing', async () => {
    const vault = copy();
    const planPath = path.join(vault, PLAN);
    const plan = fs.readFileSync(planPath, 'utf8').replace('### Scene 3: Dawn (hub)', '### [[Dawn Camp]] (hub)');
    fs.writeFileSync(planPath, plan);
    const head = '---\ntype: scene\nchapter: "[[Chapter 1]]"\nstatus: planned\nentities: []\nhidden:\n  - "[[Brother Ash]]"\nmaps: []\nhandouts: []\n';
    fs.writeFileSync(path.join(vault, NOTE), `${head}places: {}\n---\n\nDawn.\n`);
    const hubOf = () => readRunSheet(vault, PLAN).scenes.filter((x) => x.hub && x.sceneNote === NOTE);
    // the writer keys a new block by the place's path
    const ms = hubOf().find((x) => x.place === 'Locations/The Gate House.md');
    const r = await saveScene(sceneSaveCommands(scene({ made: 'prep', people: [ASH] }), ms, other), { base: ['python3', gma, 'vault-write', vault], run: realRun });
    assert.strictEqual(r.ok, true, r.error);
    assert.match(fs.readFileSync(path.join(vault, NOTE), 'utf8'), /^ {2}"\[\[Locations\/The Gate House\]\]":$/m);
    // an older note's bare key: it still applies while the name is unique
    fs.writeFileSync(path.join(vault, NOTE), `${head}places:\n  "[[The Gate House]]":\n    shown:\n      - "[[Brother Ash]]"\n---\n\nDawn.\n`);
    assert.deepStrictEqual(hubOf().find((x) => x.place === 'Locations/The Gate House.md').hidden, []);
    // prep adds a second Gate House and links both by path: the bare key names neither, so both keep the hold
    fs.mkdirSync(path.join(vault, 'Elsewhere'), { recursive: true });
    fs.writeFileSync(path.join(vault, 'Elsewhere', 'The Gate House.md'), '---\ntype: location\n---\n');
    fs.writeFileSync(planPath, plan.replace('**[[The Gate House]]**', '**[[Locations/The Gate House]]**').replace('**[[The Chapel Yard]]**', '**[[Elsewhere/The Gate House]]**'));
    const two = hubOf().filter((x) => /The Gate House\.md$/.test(x.place || ''));
    assert.strictEqual(two.length, 2, JSON.stringify(hubOf().map((x) => x.place)));
    for (const spot of two) assert.deepStrictEqual(spot.hidden, [ASH], `${spot.place} inherits no shown list`);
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

describe('saves and later changes', () => {
  const { fingerprint } = require('../lib/run-sheet/web/stage-state');
  // Codex I2 / PRENTICE M2: the file name is picked against the vault as it is at save time, one save at a time
  it('two scenes made at the same place, saved without a reload: "- Scene", then "- Scene 2", then "- Scene 3"', async () => {
    const run = await start({ real: true });
    const place = 'Locations/The Gate.md';
    const name = (k) => [{ type: 'sceneSeed', key: k, made: 'table', place }, { type: 'sceneName', key: k, name: 'The Gate' }];
    await act(run, [...name('sn-1'), ...name('sn-2'), ...name('sn-3')]);
    const both = await Promise.all(['sn-1', 'sn-2'].map((k) => req(run.port, 'POST', '/api/scene-save', { key: k })));
    assert.deepStrictEqual(both.map((r) => r.status), [200, 200], JSON.stringify(both.map((r) => r.json)));
    const third = await req(run.port, 'POST', '/api/scene-save', { key: 'sn-3' });
    assert.strictEqual(third.status, 200, JSON.stringify(third.json));
    const dir = 'Chapters/Chapter 1/Scenes';
    assert.deepStrictEqual([...both.map((r) => r.json.path), third.json.path].sort(), [`${dir}/The Gate - Scene 2.md`, `${dir}/The Gate - Scene 3.md`, `${dir}/The Gate - Scene.md`]);
    for (const k of ['sn-1', 'sn-2', 'sn-3']) assert.ok(fs.existsSync(path.join(run.vault, saved(run, k))));
  });

  // Codex fix-wave 2 minor: the Stage and the writer share one clash rule (NFC, case-folded): Strasse beside Straße.md
  it('a name only the case-folded rule calls taken is stepped, not refused', async () => {
    const run = await start({ real: true });
    fs.writeFileSync(path.join(run.vault, 'Locations', 'Straße.md'), '---\ntype: location\n---\n');
    await act(run, [{ type: 'sceneName', key: 'sn-1', name: 'Strasse' }]);
    const r = await req(run.port, 'POST', '/api/scene-save', { key: 'sn-1' });
    assert.strictEqual(r.status, 200, JSON.stringify(r.json));
    assert.strictEqual(r.json.path, 'Chapters/Chapter 1/Scenes/Strasse - Scene.md');
    assert.match(fs.readFileSync(path.join(run.vault, r.json.path), 'utf8'), /^name: "?Strasse"?$/m, 'the name as typed is kept');
  });

  it('a thing added while a save runs leaves the scene unsaved', async () => {
    const run = await start({ slow: 120 });
    await act(run, [{ type: 'sceneName', key: 'sn-1', name: 'The Quay' }]);
    const posted = req(run.port, 'POST', '/api/scene-save', { key: 'sn-1' });
    await new Promise((r) => { setTimeout(r, 40); });
    await act(run, [{ type: 'sceneAdd', key: 'sn-1', note: 'Items/Lantern.md', kind: 'thing' }]);
    assert.strictEqual((await posted).status, 200);
    const sc = run.store.get().state.scenes['sn-1'];
    assert.ok(sc.savedTo);
    assert.notStrictEqual(sc.savedRev, fingerprint(sc), 'the lantern was not in what was written');
  });

  it('a refused package leaves no note path and no saved revision', async () => {
    const run = await start({ refuse: 'scene-package' });
    await act(run, [{ type: 'sceneName', key: 'sn-1', name: 'The Quay' }]);
    await req(run.port, 'POST', '/api/scene-save', { key: 'sn-1' });
    const sc = run.store.get().state.scenes['sn-1'];
    assert.ok(!sc.savedTo);
    assert.ok(!sc.savedRev);
  });

  it('a completed save matches the scene', async () => {
    const run = await start();
    await act(run, [{ type: 'sceneName', key: 'sn-1', name: 'The Quay' }]);
    await req(run.port, 'POST', '/api/scene-save', { key: 'sn-1' });
    const sc = run.store.get().state.scenes['sn-1'];
    assert.strictEqual(sc.savedRev, fingerprint(sc));
  });
});

describe('read back', () => {
  const { readRunSheet } = require('../lib/run-sheet/read');
  const PLAN = 'Chapters/Chapter 1/Sessions/Session 02/Session 02 - The Test - Plan.md';
  const gma = path.join(__dirname, '..', '..', '..', 'skills', 'shared', 'scripts', 'gma.py');
  const realRun = (cmd, stdin) => new Promise((resolve) => {
    const child = execFile(cmd[0], cmd.slice(1), { maxBuffer: 1 << 20 }, (err, out, errText) => resolve(err ? { ok: false, why: (out.split('\n').find((l) => l.startsWith('ERROR')) || errText || err.message).trim() } : { ok: true, out }));
    child.stdin.end(stdin);
  });
  it('two notes sharing a stem: the saved link still names the one picked', async () => {
    const vault = fs.mkdtempSync(path.join(os.tmpdir(), 'rs-scene-amb-'));
    made.push(vault);
    fs.cpSync(FIXTURE, vault, { recursive: true });
    for (const rel of ['Items/Roy\'s Register.md', 'Documents/Roy\'s Register.md']) {
      fs.mkdirSync(path.dirname(path.join(vault, rel)), { recursive: true });
      fs.writeFileSync(path.join(vault, rel), '---\ntype: item\n---\n');
    }
    const cmds = sceneSaveCommands(scene({ things: ['Items/Roy\'s Register.md'] }), null, { chapter: 'Chapters/Chapter 1/Chapter 1.md' });
    const r = await saveScene(cmds, { base: ['python3', gma, 'vault-write', vault], run: realRun });
    assert.strictEqual(r.ok, true, r.error);
    assert.match(fs.readFileSync(path.join(vault, r.path), 'utf8'), /\[\[Items\/Roy's Register\]\]/);
    const sc = readRunSheet(vault, PLAN).scenes.find((x) => x.sceneNote === r.path);
    assert.deepStrictEqual(sc.things, ["Items/Roy's Register.md"]);
  });

  it('a person saved to a one-place Plan scene appears in its people, the Plan\'s own first', async () => {
    const vault = fs.mkdtempSync(path.join(os.tmpdir(), 'rs-scene-who-'));
    made.push(vault);
    fs.cpSync(FIXTURE, vault, { recursive: true });
    const model = readRunSheet(vault, PLAN);
    const beat = model.scenes.find((x) => x.sceneNote);
    if (!beat) return; // the fixture's Plan holds no scene note: covered by the carry-over round trip above
    const before = beat.people.map((p) => p.note);
    const cmds = sceneSaveCommands(scene({ made: 'prep', people: ['Characters/NPCs/Brother Ash.md'] }), { sceneNote: beat.sceneNote, name: beat.name }, { chapter: 'x' });
    const r = await saveScene(cmds, { base: ['python3', gma, 'vault-write', vault], run: realRun });
    assert.strictEqual(r.ok, true, r.error);
    const after = readRunSheet(vault, PLAN).scenes.find((x) => x.sceneNote === beat.sceneNote);
    assert.deepStrictEqual(after.people.slice(0, before.length).map((p) => p.note), before);
    assert.ok(after.people.some((p) => p.note === 'Characters/NPCs/Brother Ash.md'));
  });
});
