'use strict';
// #1025: `_meta/touched.json`, the log the run sheet's "Touched since" reads, is the GM's own: neither site's build copies
// or reads it (a note's path and time in it would name a note the GM kept from the players).
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { build } = require('../lib/build');
const { writeNewConfig } = require('./helpers/settings-files');

const MARK = 'Characters/Secret_Warden_Marker.md';

function built({ gm }) {
  const gmRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'touched-gm-'));
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'touched-'));
  const vault = path.join(root, 'vault');
  const files = {
    'Characters/Mara_Quill.md': '---\ntype: npc\n---\n\nA person.\n',
    'Locations/Harbour.md': '---\ntype: location\n---\n\nA place.\n',
    '_meta/touched.json': JSON.stringify({ version: 1, notes: { [MARK]: '2026-11-07T09:00:00Z' } }),
  };
  for (const [rel, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(vault, rel)), { recursive: true });
    fs.writeFileSync(path.join(vault, rel), text);
  }
  writeNewConfig(vault, {
    version: 1,
    player_site: { folder_map: { Characters: 'characters/npcs', Locations: 'locations' } },
    ...(gm ? { gm_site: { publish: true, folder: path.join(gmRoot, 'site') } } : {}),
  });
  const configPath = path.join(root, 'vault.config.json');
  fs.writeFileSync(configPath, JSON.stringify({ vaultPath: './vault' }));
  const saved = { log: console.log, warn: console.warn, error: console.error };
  console.log = console.warn = console.error = () => {};
  try { build(gm ? { configPath, site: 'gm' } : { configPath }); } finally { Object.assign(console, saved); }
  const out = gm ? path.join(gmRoot, 'site') : path.join(root, 'docs');
  return { out, root, gmRoot };
}

for (const gm of [false, true]) {
  test(`the ${gm ? 'GM' : 'player'} site never carries _meta/touched.json`, () => {
    const { out, root, gmRoot } = built({ gm });
    try {
      const files = fs.readdirSync(out, { recursive: true }).map(String);
      assert.ok(files.some((f) => f.endsWith('.html')), 'the site was built');
      assert.ok(!files.some((f) => /touched/i.test(f)), 'no file of its own');
      for (const f of files) {
        const full = path.join(out, f);
        if (fs.statSync(full).isFile()) assert.ok(!fs.readFileSync(full, 'utf8').includes('Secret_Warden_Marker'), `${f} names a logged note`);
      }
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
      fs.rmSync(gmRoot, { recursive: true, force: true });
    }
  });
}
