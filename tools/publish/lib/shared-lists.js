'use strict';
// The short lists the tool shares with the vault scripts, read from ontology.json (a generated
// copy of skills/shared/gm-apprentice-ontology.json, scripts/export_publish_ontology.py), so the
// tool types out none of them: session statuses and stages, the wrap-up type spellings, the game
// systems and their aliases, and the type folders. Python reads the same lists through
// schema_rules.py.
const data = require('./ontology.json');

// A session's `status`: not yet run (prep), or played (the `wrap-up` state between the wrap-up
// and the review counts, so a freshly wrapped session counts before it is reviewed).
const SESSION_NOT_YET_RUN = new Set(data.session_status.not_yet_run);
const SESSION_PLAYED = new Set(data.session_status.played);
// The retired `stage:` words that still keep a note off a player site.
const STAGE_HIDES = new Set(data.stage_hides);

// A chapter's `status` words, and the older spellings that mean one (`in_progress` is `active`).
const CHAPTER_STATUSES = new Set(data.chapter_status.values);
const CHAPTER_STATUS_ALIASES = { ...data.chapter_status.aliases };

// A chapter note's `status:` value as the Story and the publish decision both read it: 'planned', 'active' or
// 'complete' (trimmed, any case), or an older spelling that means one of them, else 'unknown' (missing, or any other).
function chapterStatusOf(value) {
  const s = String(value == null ? '' : value).trim().toLowerCase();
  if (CHAPTER_STATUSES.has(s)) return s;
  return Object.prototype.hasOwnProperty.call(CHAPTER_STATUS_ALIASES, s) ? CHAPTER_STATUS_ALIASES[s] : 'unknown';
}

// A scene's `status` words, and the older ones that mean one (`ready` is `planned`, `modified` is `played`, #1101).
const SCENE_STATUSES = new Set(data.scene_status.values);
const SCENE_STATUS_ALIASES = { ...data.scene_status.aliases };

// A scene note's `status:` as the run sheet reads it: 'planned', 'paused', 'played' or 'dropped' (trimmed, any case), or an
// older word that means one; '' when it is missing or any other word.
function sceneStatusOf(value) {
  const s = String(value == null ? '' : value).trim().toLowerCase();
  if (SCENE_STATUSES.has(s)) return s;
  return Object.prototype.hasOwnProperty.call(SCENE_STATUS_ALIASES, s) ? SCENE_STATUS_ALIASES[s] : '';
}

// Every `type:` spelling a Session Wrap-Up is written with; the first is the one the
// templates write.
const WRAP_UP_TYPE = data.wrap_up_types[0];
const WRAP_UP_TYPES = new Set(data.wrap_up_types);

// Game systems: canonical id -> its name; every alias -> its canonical id.
const SYSTEM_IDS = data.game_systems.map((s) => s.id);
const SYSTEM_NAMES = Object.fromEntries(data.game_systems.map((s) => [s.id, s.name]));
const SYSTEM_ALIASES = Object.fromEntries(data.game_systems.flatMap((s) => s.aliases.map((a) => [a, s.id])));

// The canonical id a written system names (trimmed, any case), or null when it names none.
function systemId(raw) {
  if (raw == null) return null;
  const key = String(raw).trim().toLowerCase();
  if (SYSTEM_IDS.includes(key)) return key;
  return Object.prototype.hasOwnProperty.call(SYSTEM_ALIASES, key) ? SYSTEM_ALIASES[key] : null;
}

// The Table Log's vitals columns per system, after Who (`run_sheet.vitals`): each { column, field, shape, max?, pcs_only?, sheet?, both_ways? }; `sheet` is the `sheet set` key wrap-up writes it to.
// A system with none of its own (PF2e, FitD, an unknown one, none) takes D&D's. schema_rules.vitals_columns is Python's.
const VITALS_DEFAULT_SYSTEM = 'dnd-5e-2024';
const SYSTEM_VITALS = Object.fromEntries(data.game_systems.filter((s) => s.run_sheet).map((s) => [s.id, s.run_sheet.vitals]));
function vitalsColumns(raw) {
  const id = systemId(raw);
  return (id && SYSTEM_VITALS[id] ? SYSTEM_VITALS[id] : SYSTEM_VITALS[VITALS_DEFAULT_SYSTEM]).map((c) => ({ ...c }));
}

// The type folders, in order: { folder, types, site }.
const VAULT_FOLDERS = data.vault_folders.map((f) => ({ folder: f.folder, types: [...f.types], site: f.site }));
// The plugin's own working folders at the top of a vault: the Midwife's drafts, QA reports and the ingest inbox.
const WORKSPACE_FOLDERS = [...data.workspace_folders];

module.exports = {
  sceneStatusOf,
  SESSION_NOT_YET_RUN, SESSION_PLAYED, STAGE_HIDES, CHAPTER_STATUSES, CHAPTER_STATUS_ALIASES, chapterStatusOf,
  WRAP_UP_TYPE, WRAP_UP_TYPES,
  SYSTEM_IDS, SYSTEM_NAMES, SYSTEM_ALIASES, systemId, SYSTEM_VITALS, vitalsColumns,
  VAULT_FOLDERS, WORKSPACE_FOLDERS,
};
