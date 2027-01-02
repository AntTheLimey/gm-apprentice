'use strict';
// The whole cast for the page's "Bring anyone in" and the Fight's Add: every npc, creature and pc
// note in the vault, whether or not the Plan names them. Each entry keeps its own warnings, so a vault
// of five hundred people does not bury the Plan's own (read.js attaches the cast after its warnings pass).

const { stemName, shownName } = require('./notes');
const { foesOf, sideOf, groupLines, GROUP_TYPES } = require('./foes');
const { playAsOf, wantsOf } = require('./people-from-notes');
const { nameList, gmAliasList, isWithheld } = require('../processor');
const fate = require('../fate');
const { isCrew } = require('../crew');

const TYPES = new Set(['npc', 'creature', 'pc']);

// `carried` is the reader's allies' carried vitals (`{ of(note) }`) or null; `sides` is the Plan's side
// context (foes.js sideOf), so a person with no stats still carries the side they start on. `system` reads each
// note's stat block (systems/index.js; D&D's when none is given).
function readCast(index, { carried = null, sides = null, system } = {}) {
  const cast = [];
  for (const p of index.notes()) {
    const { fm, body } = index.read(p);
    const type = String((fm && fm.type) || '').trim().toLowerCase();
    if (!TYPES.has(type)) continue;
    if (isCrew(fm)) continue;   // a Blades crew sheet is no one the GM brings into a scene or a fight
    const pc = type === 'pc';
    const foe = pc ? { foes: [], warnings: [] } : foesOf(p, index, 1, `cast.${p}`, new Set(), carried, sides, system);
    const side = pc ? { ally: false, allyFrom: null, allyBy: null } : sideOf(p, index, sides, null, foe.foes[0] ? foe.foes[0].stats : '');
    // the GM's name for the cast (its own, else its file's name as words); `named` and `playerName` are the players'
    // screen's: the player site's reading of its name (#981), else its file's name unless a disguise (notes.js shownName)
    const shown = shownName(fm, body, p);
    const seen = shownName(fm, body, p, index.ownName(p));
    cast.push({
      note: p,
      name: shown.name,
      named: seen.named,
      playerName: seen.name,
      type,
      aliases: nameList(fm.aliases),
      gmAliases: gmAliasList(fm),
      withheld: isWithheld(fm),
      unseenAs: typeof fm.unseen_as === 'string' ? fm.unseen_as.trim() : '',
      status: fm.status === undefined || fm.status === null ? '' : String(fm.status),
      dead: fate.isDeadBody(body, fm),
      portrait: index.portrait(p),
      playAs: pc ? '' : playAsOf(p, index),
      wants: pc ? '' : wantsOf(p, index),
      ally: side.ally, allyFrom: side.allyFrom, allyBy: side.allyBy,
      foe: foe.foes[0] || null,
      warnings: foe.warnings,
    });
  }
  return cast.sort((a, b) => a.name.localeCompare(b.name) || (a.note < b.note ? -1 : a.note > b.note ? 1 : 0));
}

// The group notes with stat lines (#880): a faction, organization or npc group whose note holds kinds of foe, each its
// own line ("Female Nurses (x6)"), for the Fight's Add to offer line by line. A group with no line is not listed.
function readGroups(index, { system } = {}) {
  const out = [];
  for (const p of index.notes()) {
    const { fm } = index.read(p);
    if (!GROUP_TYPES.has(String((fm && fm.type) || '').trim().toLowerCase())) continue;
    const lines = groupLines(p, index, system);
    if (!lines.length) continue;
    out.push({ note: p, name: typeof fm.name === 'string' && fm.name.trim() ? fm.name.trim() : stemName(p), type: 'group', aliases: nameList(fm.aliases), lines });
  }
  return out.sort((a, b) => a.name.localeCompare(b.name) || (a.note < b.note ? -1 : 1));
}

module.exports = { readCast, readGroups };
