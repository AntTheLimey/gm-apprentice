'use strict';
// Saving a scene from the Stage into the vault (Stage plan Task 6): the `gma vault-write` commands that make the scene
// note (a scene made at the table) and put its package on it. The script keeps the note's shape; this only says what goes
// in. A command is { args, stdin }: the arguments after `vault-write <vault>` (no --write; the route previews, then writes)
// and the JSON `scene-package` reads.

const path = require('node:path');

const NEW = 'new:';
const PICTURE = /\.(png|jpe?g|webp|gif|svg)$/i;
const BAD_FILE_CHARS = /[\\/:*?"<>|#^[\]]/g; // what vault-write refuses in a file name
const HANDOUT_TYPES = new Set(['document', 'handout', 'prop']);
const stemOf = (p) => path.posix.basename(String(p).replace(/\\/g, '/')).replace(/\.md$/i, '');
const uniq = (list) => [...new Set(list)];

// `kindOf(note)`: 'map', 'handout' or 'entity', from the note's own type (the route reads it from the vault).
// A saved scene (`scene.savedTo`) or a prep scene with a note (`modelScene.sceneNote`) is only given its package; any other
// scene is made first, in the session's chapter, titled as the GM named it.
function sceneSaveCommands(scene, modelScene, session, { kindOf = () => 'entity' } = {}) {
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
    const k = PICTURE.test(String(t)) ? 'handout' : kindOf(t); // a picture is a handout: it is not a note, and a read keeps it
    lists[k === 'map' ? 'maps' : k === 'handout' ? 'handouts' : 'entities'].push(t);
  }
  for (const [f, v] of Object.entries(lists)) if (v.length) pkg[f] = uniq(v);
  if (hiddenReal.length) pkg.hidden = hiddenReal;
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
  const fileTitle = title.replace(BAD_FILE_CHARS, '').replace(/\s+/g, ' ').trim();
  if (!fileTitle) throw new Error('that title has nothing a file name can hold');
  if (fileTitle !== title.replace(/\s+/g, ' ')) pkg.name = title;
  if (!session || !session.chapter) throw new Error('this session has no chapter to put a new scene in');
  const place = sc.place || ms.place;
  if (place) pkg.locations = [place];
  pkg.made_at = 'table';
  return [
    { args: ['scene-new', '--chapter', stemOf(session.chapter), '--title', fileTitle], stdin: '' },
    { args: ['scene-package', '--scene', fileTitle, ...replace], stdin: JSON.stringify(pkg) },
  ];
}

// Runs the commands in order, each previewed first and written only when the preview was clean: a refused preview writes
// nothing and stops the rest. `run(cmd, stdin)` is the server's command runner. The note a `scene-new` made is named for the
// next command (its title could mean another note by then) and told to `onCreated` at once, so a package refused after it
// is tried again on the note, not on a second scene-new. Resolves { ok, path } or { ok: false, error }.
async function saveScene(cmds, { base, run, onCreated = () => {} }) {
  let note = null;
  for (const c of cmds) {
    const args = [...c.args];
    if (note && args[0] === 'scene-package') args[args.indexOf('--scene') + 1] = note;
    const asked = (extra) => run([...base, ...args, ...extra], c.stdin);
    const plan = await asked([]);
    if (!plan || !plan.ok) return { ok: false, error: (plan && plan.why) || 'the vault did not say yes' };
    const done = await asked(['--write']);
    if (!done || !done.ok) return { ok: false, error: (done && done.why) || 'the write failed' };
    if (args[0] === 'scene-new') {
      const row = String(done.out || '').split(/\r?\n/).map((l) => l.split('\t')).find((r) => r[0] === 'CREATED' && r[1]);
      if (!row) return { ok: false, error: 'the new scene note was not reported' };
      note = row[1];
      await onCreated(note);
    }
    if (args[0] === 'scene-package') {
      const sc = args[args.indexOf('--scene') + 1];
      note = note || sc;
    }
  }
  return { ok: true, path: note };
}

module.exports = { sceneSaveCommands, saveScene, HANDOUT_TYPES };
