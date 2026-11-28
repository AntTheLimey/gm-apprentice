'use strict';
// A site with one palette has one mode (#885). A custom palette, or no genre preset, gives the reader no light/dark
// toggle, so every page's <html> carries the palette's own mode as data-theme: the light-mode rules (the GURPS sheet's
// category tints among them) then follow the site, not the reader's OS setting. A genre preset with no palette keeps
// the reader's choice and writes no fixed attribute.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { build } = require('../lib/build');
const { writeNewConfig } = require('./helpers/settings-files');

function quiet(run) {
  const saved = { log: console.log, warn: console.warn, error: console.error };
  console.log = () => {};
  console.warn = () => {};
  console.error = () => {};
  try { run(); } finally { Object.assign(console, saved); }
}

// The <html> tag of every page the build wrote, the 404 page included (a moved page's redirect stub has none of its own).
function htmlTags(theme) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'fixed-mode-'));
  const vault = path.join(root, 'vault');
  const files = {
    'Characters/PCs/Brill.md': '---\ntype: pc\nplayer: Sam\n---\n\nA hero.\n',
    'Locations/Harbour.md': '---\ntype: location\n---\n\nA place.\n',
  };
  for (const [rel, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(vault, rel)), { recursive: true });
    fs.writeFileSync(path.join(vault, rel), text);
  }
  writeNewConfig(vault, {
    version: 1,
    player_site: { folder_map: { 'Characters/PCs': 'characters/pcs', Locations: 'locations' }, ...(theme ? { theme } : {}) },
  });
  const configPath = path.join(root, 'vault.config.json');
  fs.writeFileSync(configPath, JSON.stringify({ vaultPath: './vault' }));
  quiet(() => build({ configPath }));
  const docs = path.join(root, 'docs');
  const pages = fs.readdirSync(docs, { recursive: true }).filter((f) => String(f).endsWith('.html'));
  assert.ok(pages.includes('404.html'), 'the build wrote a 404 page');
  return pages.map((f) => fs.readFileSync(path.join(docs, String(f)), 'utf8')).filter((h) => !h.includes('http-equiv="refresh"')).map((h) => /<html[^>]*>/.exec(h)[0]);
}

const DARK = { primary: '#0b1013', accent: '#e3a52a', background: '#12181c', text: '#d9e0e4' };
const LIGHT = { primary: '#3a2a1a', accent: '#8a3d2a', background: '#f4ecd8', text: '#2a2016' };

test('a dark custom palette fixes every page dark, on a genre preset too', () => {
  for (const theme of [{ palette: DARK }, { genre: 'military', palette: DARK }]) {
    const tags = htmlTags(theme);
    assert.ok(tags.length > 1);
    for (const tag of tags) assert.equal(tag, '<html lang="en" data-theme="dark">');
  }
});

test('a light custom palette fixes every page light', () => {
  for (const tag of htmlTags({ palette: LIGHT })) assert.equal(tag, '<html lang="en" data-theme="light">');
});

test('no preset and no palette is the built-in palette, which is light: fixed light', () => {
  for (const tag of htmlTags(null)) assert.equal(tag, '<html lang="en" data-theme="light">');
});

test('a genre the tool does not know, with no palette, is the plain dark look: fixed dark', () => {
  for (const tag of htmlTags({ genre: 'no-such-genre' })) assert.equal(tag, '<html lang="en" data-theme="dark">');
});

test('a genre preset with no palette leaves the mode to the reader', () => {
  for (const tag of htmlTags({ genre: 'military' })) assert.equal(tag, '<html lang="en">');
});
