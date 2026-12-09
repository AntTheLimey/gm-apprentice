'use strict';
// The no-Plan sheet's "Touched since Session N" (#1025): the entity notes the GM made or edited since the last played
// session, from `_meta/touched.json`, which the plugin's vault-write keeps (a sync or a migration never writes to it).
//   { "version": 1, "notes": { "<vault-relative path>.md": "<UTC ISO time>" } }
// The log is read here and never published: `_meta/` is housekeeping the site build leaves out.

const fs = require('node:fs');
const path = require('node:path');

const TOUCHED_FILE = '_meta/touched.json';

// The log's notes as [path, Date] pairs; a missing, corrupt or odd file reads as empty.
function readLog(vaultPath) {
  let data;
  try { data = JSON.parse(fs.readFileSync(path.join(vaultPath, ...TOUCHED_FILE.split('/')), 'utf8')); } catch { return []; }
  const notes = data && typeof data === 'object' && data.notes && typeof data.notes === 'object' ? data.notes : {};
  return Object.entries(notes)
    .map(([rel, at]) => [rel, typeof at === 'string' ? new Date(at) : null])
    .filter(([, at]) => at && !Number.isNaN(at.getTime()));
}

// The start of a UTC day from a play date ("2026-11-29", or a Date); null when it is no date.
function dayStart(playDate) {
  const t = playDate instanceof Date ? playDate.toISOString().slice(0, 10) : String(playDate == null ? '' : playDate).trim();
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(t);
  if (!m) return null;
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  return Number.isNaN(d.getTime()) ? null : d;
}

// When the last wrap-up wrote (`wrapup_at`), or null.
function wrapupAt(vaultPath) {
  try {
    const at = new Date(JSON.parse(fs.readFileSync(path.join(vaultPath, ...TOUCHED_FILE.split('/')), 'utf8')).wrapup_at);
    return Number.isNaN(at.getTime()) ? null : at;
  } catch { return null; }
}

// The notes touched at or after the later of the start (UTC day) of `playDate` and the last wrap-up's time, newest first. `keep(rel)` says whether the note still
// exists and is an entity the page may name; no cap on the length.
function touchedSince(vaultPath, playDate, keep) {
  const day = dayStart(playDate);
  if (!day) return [];
  const wrapped = wrapupAt(vaultPath);
  const from = wrapped && wrapped > day ? wrapped : day;
  return readLog(vaultPath)
    .filter(([rel, at]) => at >= from && keep(rel))
    .sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1))
    .map(([rel, at]) => ({ note: rel, at: at.toISOString() }));
}

module.exports = { touchedSince, wrapupAt, readLog, dayStart, TOUCHED_FILE };
