'use strict';
// A Blades fixture site for the flush tests (#1064 Task 10): the fixture vault copied, notes edited, built for real
// (the pages' islands are what the live sheets start from) and read in memory as flush reads it (build's `pcView`).
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { build } = require('../../lib/build');

const FIXTURE = path.join(__dirname, '..', 'fixtures', 'fitd-vault');
const PCS = path.join('Characters', 'PCs');
const CREW = path.join('Characters', 'Crew', 'The Silk Lanterns.md');
// A tiny PNG, so an embed is a picture the page shows.
const PNG = Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d49444154789c6360000002000154a24f5d0000000049454e44ae426082', 'hex');

// What the page hides or reshapes, in a note's Notes: a hidden callout (the fixture hides every callout) and a picture.
const GM_NOTES = '> [!secret] Keeper\n> Sawtooth sells names to the Bluecoats.\n\n![[crest.png]]\n\nThe crest of the old regiment.';

function quiet(f) {
  const log = console.log, warn = console.warn;
  console.log = () => {}; console.warn = () => {};
  try { return f(); } finally { console.log = log; console.warn = warn; }
}

const island = (html, id) => {
  const m = html.match(new RegExp(`<script type="application/json" id="${id}">([\\s\\S]*?)</script>`));
  return m ? JSON.parse(m[1].replace(/\\u003c/g, '<')) : null;
};

// site({ [vault-relative path]: (text) => text }): the copy, built. `.view(rel)` re-reads the notes as flush does.
function site(edits = {}) {
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'gm-publish-fitd-site-'));
  const vault = path.join(work, 'vault');
  fs.cpSync(FIXTURE, vault, { recursive: true });
  fs.mkdirSync(path.join(vault, '_attachments'), { recursive: true });
  fs.writeFileSync(path.join(vault, '_attachments', 'crest.png'), PNG);
  for (const [rel, edit] of Object.entries(edits)) {
    const file = path.join(vault, rel);
    fs.writeFileSync(file, edit(fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n')));
  }
  const configPath = path.join(work, 'config.json');
  fs.writeFileSync(configPath, JSON.stringify({ vaultPath: vault }));
  quiet(() => build({ configPath, assumeKv: true }));
  const docs = (rel) => fs.readFileSync(path.join(work, 'docs', rel), 'utf8');
  return {
    work, vault, configPath,
    file: (rel) => path.join(vault, rel),
    note: (rel) => fs.readFileSync(path.join(vault, rel), 'utf8'),
    pcNote: (name) => fs.readFileSync(path.join(vault, PCS, `${name}.md`), 'utf8'),
    // The in-memory read, kept until a note is written through `write`.
    views() { if (!this.cached) this.cached = build({ configPath, inMemory: true, pcView: true, assumeKv: true }).pcView; return this.cached; },
    view(rel) { return this.views().of(path.join(vault, rel)); },
    write(rel, text) { fs.writeFileSync(path.join(vault, rel), text); this.cached = null; },
    pcIsland: (slug) => island(docs(`characters/pcs/${slug}.html`), 'fitd-live-data'),
    crewIsland: () => island(docs('characters/crew/the-silk-lanterns.html'), 'fitd-crew-data'),
    rebuild() { this.cached = null; quiet(() => build({ configPath, assumeKv: true })); },
    cleanup: () => fs.rmSync(work, { recursive: true, force: true }),
  };
}

// Every note's Notes given the GM material above (the PCs' and the crew's).
const withGmNotes = (text) => text.replace(/## Notes\n\n[\s\S]*?\n\n## GM Notes/, `## Notes\n\n${GM_NOTES}\n\n## GM Notes`);
const GM_EDITS = Object.fromEntries([...['Marta Greaves', 'Nyra Vale', 'Tobin Fell'].map((n) => path.join(PCS, `${n}.md`)), CREW].map((rel) => [rel, withGmNotes]));

module.exports = { site, quiet, PCS, CREW, GM_NOTES, GM_EDITS, withGmNotes };
