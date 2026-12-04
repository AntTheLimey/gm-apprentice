'use strict';
// Saving a scene from the Stage into the vault (Stage plan Task 6): the `gma vault-write` commands that make the scene
// note (a scene made at the table) and put its package on it. The script keeps the note's shape; this only says what goes
// in. A command is { args, stdin }: the arguments after `vault-write <vault>` (no --write; the route previews, then writes)
// and the JSON `scene-package` reads.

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
// A saved scene (`scene.savedTo`) or a prep scene with a note (`modelScene.sceneNote`) is only given its package; any other
// scene is made first, in the session's chapter, titled as the GM named it. Its file name is the writer's to pick (see
// saveScene), so the Stage and `vault-write` never disagree on what a clash is.
// `pictureLink(p)`: what a picture is saved as, { link } or { refused: why } (the server's, from the notes index: a
// listed root picture `./plate.png` is saved as `plate.png` unless that bare name opens a same-named attachment).
// A refused picture is left out alone and named in the result's `refused`; the rest of the scene is saved.
function sceneSaveCommands(scene, modelScene, session, { kindOf = () => 'entity', pictureLink = (p) => ({ link: p }) } = {}) {
  const refused = [];
  const pic = (p) => {
    const got = pictureLink(p) || {};
    if (got.link) return got.link;
    refused.push(got.refused || `not saved: ${p}`);
    return null;
  };
  const cmds = commandsFor(scene, modelScene, session, kindOf, pic);
  cmds.refused = refused;
  return cmds;
}

function commandsFor(scene, modelScene, session, kindOf, pic) {
  const sc = { ...(scene || {}) };
  if (sc.backdrop && PICTURE_EXT.test(String(sc.backdrop))) sc.backdrop = pic(sc.backdrop);
  sc.things = (sc.things || []).map((t) => (PICTURE_EXT.test(String(t)) ? pic(t) : t)).filter(Boolean);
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
  // note is): then the writer steps it to "<title> - Scene", "<title> - Scene 2"... (`--step-name`). The title as typed
  // stays the scene's `name` (saveScene adds it once the writer has said the file name).
  if (typed !== title.replace(/\s+/g, ' ')) pkg.name = title;
  if (place) pkg.locations = [place];
  pkg.made_at = 'table';
  const cmds = [
    { args: ['scene-new', '--chapter', stemOf(session.chapter), '--title', typed, '--step-name'], stdin: '' },
    { args: ['scene-package', '--scene', typed, ...replace], stdin: JSON.stringify(pkg) },
  ];
  cmds.title = title;
  return cmds;
}

// A shell-style word for a `vault-write batch` block line.
const word = (a) => (/^[\w@%+=:,./-]+$/.test(a) ? a : `'${String(a).replace(/'/g, "'\\''")}'`);

// Runs the commands, previewed first and written only when the preview was clean: a refused preview writes nothing. A
// scene-new and its package go as ONE `vault-write batch` (its package block finds the note the batch is making),
// previewed together and written together, so a refused package leaves no note behind. `run(cmd, stdin)` is the server's
// command runner. Resolves { ok, path } or { ok: false, error }.
async function saveScene(cmds, { base, run }) {
  const together = cmds.length > 1 && cmds[0].args[0] === 'scene-new';
  if (together) {
    cmds = await withWritersName(cmds, { base, run });
    if (cmds.error) return { ok: false, error: cmds.error };
  }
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

// A new scene's file name, as the writer picks it: the `scene-new --step-name` preview alone says which file it would
// make. The batch then names that file exactly, without --step-name: a note that took the name in between refuses the
// batch rather than the package landing on another note (saves run one at a time, so only an edit outside the sheet can).
async function withWritersName(cmds, { base, run }) {
  const [make, pkg] = cmds;
  const plan = await run([...base, ...make.args], make.stdin);
  if (!plan || !plan.ok) return { error: (plan && plan.why) || 'the vault did not say yes' };
  const row = String(plan.out || '').split(/\r?\n/).map((l) => l.split('\t')).find((r) => r[0] === 'WOULD-CREATE' && r[1]);
  if (!row) return { error: 'the vault did not say what the new scene note would be called' };
  const stem = stemOf(row[1]);
  const typed = make.args[make.args.indexOf('--title') + 1];
  const body = JSON.parse(pkg.stdin);
  if (stem !== typed && !body.name) body.name = cmds.title || typed;
  const at = (args, flag) => args.map((a, i) => (args[i - 1] === flag ? stem : a));
  return [
    { args: at(make.args, '--title').filter((a) => a !== '--step-name'), stdin: make.stdin },
    { args: at(pkg.args, '--scene'), stdin: JSON.stringify(body) },
  ];
}

module.exports = { sceneSaveCommands, saveScene, HANDOUT_TYPES, PICTURE_EXT, PICTURE_EXTS };
