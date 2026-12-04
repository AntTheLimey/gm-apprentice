'use strict';
// Saving a scene from the Stage into the vault (Stage plan Task 6): the `gma vault-write` commands that make the scene
// note (a scene made at the table) and put its package on it. The script keeps the note's shape; this only says what goes
// in. A command is { args, stdin }: the arguments after `vault-write <vault>` (no --write; the route previews, then writes)
// and the JSON `scene-package` reads.

const fs = require('node:fs');
const path = require('node:path');

const NEW = 'new:';
// the picture file types; vault_write.py's PICTURE_EXTS is the same list (test_vault_write_scene_package.py compares them)
const PICTURE_EXTS = ['jpg', 'jpeg', 'png', 'webp', 'gif', 'svg', 'avif'];
const PICTURE_EXT = new RegExp(`\\.(${PICTURE_EXTS.join('|')})$`, 'i');
const BAD_FILE_CHARS = /[\\/:*?"<>|#^[\]]/g; // what vault-write refuses in a file name
const HANDOUT_TYPES = new Set(['document', 'handout', 'prop']);
const stemOf = (p) => path.posix.basename(String(p).replace(/\\/g, '/')).replace(/\.md$/i, '');
const uniq = (list) => [...new Set(list)];

// `kindOf(note)`: 'map', 'handout' or 'entity', from the note's own type (the route reads it from the vault).
// `stemTaken(name)`: true when a note in the vault already has that file name (the route asks its index).
// A saved scene (`scene.savedTo`) or a prep scene with a note (`modelScene.sceneNote`) is only given its package; any other
// scene is made first, in the session's chapter, titled as the GM named it.
function sceneSaveCommands(scene, modelScene, session, { kindOf = () => 'entity', stemTaken = () => false } = {}) {
  const sc = scene || {};
  const ms = modelScene || {};
  const note = sc.savedTo || ms.sceneNote || null;
  const title = String(sc.name || ms.name || '').trim();
  const pkg = {};
  const people = uniq([...(sc.people || []), ...(sc.hidden || [])]); // hidden people are in the scene, only unseen
  const real = people.filter((p) => !String(p).startsWith(NEW) && !(sc.hidden || []).includes(p));
  const hiddenReal = uniq((sc.hidden || []).filter((p) => !String(p).startsWith(NEW)));
  const madeUp = people.filter((p) => String(p).startsWith(NEW)).map((p) => String(p).slice(NEW.length).trim()).filter(Boolean);
  const lists = { entities: [...real], maps: [], handouts: [] };
  for (const t of sc.things || []) {
    const k = PICTURE_EXT.test(String(t)) ? 'handout' : kindOf(t); // a picture is a handout: it is not a note, and a read keeps it
    lists[k === 'map' ? 'maps' : k === 'handout' ? 'handouts' : 'entities'].push(t);
  }
  for (const [f, v] of Object.entries(lists)) if (v.length) pkg[f] = uniq(v);
  if (hiddenReal.length) pkg.hidden = hiddenReal;
  // a reveal at the table sticks: whoever is shown now comes off the note's hidden list
  if (real.length) pkg.unhide = real;
  if (sc.backdrop) pkg.backdrop = sc.backdrop;
  const replace = sc.backdrop ? ['--replace-backdrop'] : []; // the Stage's backdrop is the GM's choice this session

  // a hub's place (`<beat>.spot.<hash>`) keeps its own package, in the scene note's `places` block
  const hubPlace = ms.hub && String(ms.key || '').includes('.spot.') ? (ms.place || sc.place) : null;
  if (hubPlace) {
    if (!note) throw new Error('this hub place has no scene note to save into');
    const one = [{ args: ['scene-package', '--scene', note, '--place', hubPlace, ...replace], stdin: JSON.stringify(pkg) }];
    one.notWritten = madeUp; // a place's block has no Situation line to put them in
    return one;
  }
  if (madeUp.length) pkg.also_here = madeUp;
  if (note) return [{ args: ['scene-package', '--scene', note, ...replace], stdin: JSON.stringify(pkg) }];

  if (!title) throw new Error('name the scene first: it needs a title to be a note');
  // the file name drops what a file name cannot hold; the title as typed is kept in the note's `name`
  const typed = title.replace(BAD_FILE_CHARS, '').replace(/\s+/g, ' ').trim();
  if (!typed) throw new Error('that title has nothing a file name can hold');
  if (!session || !session.chapter) throw new Error('this session has no chapter to put a new scene in');
  const place = sc.place || ms.place;
  // The file name is the title unless a note already has that name (a scene made at Quay is called Quay, as the place
  // note is): then "<title> - Scene", "<title> - Scene 2"... The title as typed stays the scene's `name`.
  const taken = (stem) => Boolean(stemTaken(stem)) || Boolean(place && stem.toLowerCase() === stemOf(place).toLowerCase());
  let fileTitle = typed;
  for (let n = 1; taken(fileTitle); n++) {
    if (n > 99) throw new Error(`every file name for "${typed}" is taken: rename the scene`);
    fileTitle = `${typed} - Scene${n > 1 ? ` ${n}` : ''}`;
  }
  if (fileTitle !== title.replace(/\s+/g, ' ')) pkg.name = title;
  if (place) pkg.locations = [place];
  pkg.made_at = 'table';
  return [
    { args: ['scene-new', '--chapter', stemOf(session.chapter), '--title', fileTitle], stdin: '' },
    { args: ['scene-package', '--scene', fileTitle, ...replace], stdin: JSON.stringify(pkg) },
  ];
}

// The vault's note file names now, as `vault-write scene-new` counts a clash: every .md file but those in a top-level
// _Templates, _meta or dot folder; NFC, lower-cased. Read at save time, never from a cached index, so a scene saved a
// moment ago counts (two scenes made at Quay are "Quay - Scene" and "Quay - Scene 2").
function noteStems(vaultRoot) {
  const out = new Set();
  const walk = (dir, top) => {
    let entries;
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      if (top && (e.name.startsWith('.') || e.name === '_Templates' || e.name === '_meta')) continue;
      if (e.isDirectory()) walk(path.join(dir, e.name), false);
      else if (e.isFile() && /\.md$/i.test(e.name)) out.add(e.name.slice(0, -3).normalize('NFC').toLowerCase());
    }
  };
  walk(vaultRoot, true);
  return out;
}

// A shell-style word for a `vault-write batch` block line.
const word = (a) => (/^[\w@%+=:,./-]+$/.test(a) ? a : `'${String(a).replace(/'/g, "'\\''")}'`);

// Runs the commands, previewed first and written only when the preview was clean: a refused preview writes nothing. A
// scene-new and its package go as ONE `vault-write batch` (its package block finds the note the batch is making),
// previewed together and written together, so a refused package leaves no note behind. `run(cmd, stdin)` is the server's
// command runner. Resolves { ok, path } or { ok: false, error }.
async function saveScene(cmds, { base, run }) {
  const together = cmds.length > 1 && cmds[0].args[0] === 'scene-new';
  const steps = together
    ? [{ args: ['batch', '-'], stdin: cmds.map((c) => `=== ${c.args.map(word).join(' ')}\n${c.stdin ? `${c.stdin}\n` : ''}`).join('') }]
    : cmds;
  let note = null;
  for (const c of steps) {
    const asked = (extra) => run([...base, ...c.args, ...extra], c.stdin);
    const plan = await asked([]);
    if (!plan || !plan.ok) return { ok: false, error: (plan && plan.why) || 'the vault did not say yes' };
    const done = await asked(['--write']);
    if (!done || !done.ok) return { ok: false, error: (done && done.why) || 'the write failed' };
    if (together) {
      const row = String(done.out || '').split(/\r?\n/).map((l) => l.split('\t')).find((r) => r[0] === 'CREATED' && r[1]);
      if (!row) return { ok: false, error: 'the new scene note was not reported' };
      note = row[1];
    } else if (c.args[0] === 'scene-package') note = c.args[c.args.indexOf('--scene') + 1];
  }
  return { ok: true, path: note };
}

module.exports = { sceneSaveCommands, saveScene, noteStems, HANDOUT_TYPES, PICTURE_EXT, PICTURE_EXTS };
