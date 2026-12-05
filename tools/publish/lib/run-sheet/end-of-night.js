'use strict';
// End of night (spec 5.7): the system's own end-of-session step, for the run sheet's optional End of night panel.
// A GM award gets a box (`award`: GURPS character points, D&D and PF2e XP); a players' step gets a reminder the GM can
// put on the players' screen with one click, never tracked (`reminders`: CoC's Luck roll and development phase, FitD's
// XP questions). The wording is ours, short, and paraphrases; no rule text is reproduced.
//
// `houseRules`: the Overview's House Rules as its player-safe published view gives them (shared-threads.js houseRulesOf).
// On a CoC campaign, a line of it that mentions Luck replaces the book's Luck reminder. That text is public (the site's
// House Rules page prints it), so it may go up on the players' screen.

const { systemId } = require('../shared-lists');

const LUCK = 'Roll for Luck: roll over your Luck to gain 1D10';
const DEVELOPMENT = [
  "Chapter's end: development phase",
  '- Each skill you ticked: roll percentiles. Above the skill, or 96 and up, adds 1D10 to it. Then clear the ticks.',
  '- A skill that reaches 90% this way: gain 2D6 Sanity.',
  '- Time spent on something from your backstory may restore Sanity; check your Credit Rating.',
].join('\n');
const FITD_XP = [
  'End of session XP: mark 1 XP for each that happened tonight, 2 if it came up a lot',
  "- Your playbook's own XP trigger.",
  '- You showed who your character is: beliefs, drives, heritage or background.',
  '- You wrestled with your vice or a trauma.',
  "- The crew: its own trigger, and taking on more than its station.",
].join('\n');

// A markdown line with each link as the words it prints, and no bullet or quote marks; emphasis marks kept.
function linkWords(line) {
  return String(line)
    .replace(/^\s*(?:>\s*)*(?:[-*+]\s+|\d+[.)]\s+)?/, '')
    .replace(/!?\[\[([^\]|]+)\|([^\]]+)\]\]/g, '$2')
    .replace(/!?\[\[([^\]]+)\]\]/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1');
}
// A markdown line as plain words: no bullet, heading, quote or emphasis marks; a link as its words.
function plain(line) {
  return linkWords(line)
    .replace(/(\*\*|__|\*|_|`)/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

// The first House Rules line (not a heading) that mentions Luck: `{ raw, words }` (raw: its links as their words, its
// marks kept), its words plain; null when there is none.
function luckRule(houseRules) {
  for (const line of String(houseRules || '').split(/\r?\n/)) {
    if (/^\s*#/.test(line) || !/\bluck\b/i.test(line)) continue;
    const words = plain(line);
    if (words) return { raw: linkWords(line), words };
  }
  return null;
}

// The House Rules' Luck line, unless it names a secret, as written (its links as the words they print) or as plain words
// (`plain` drops `_`, so "Hidden_Abbot" reads whole only as written): then the book's reminder. Fail closed: no check given, or a
// check that throws, gives the book's reminder too.
function safeLuck(rule, leaks) {
  if (!rule || typeof leaks !== 'function') return LUCK;
  try { return leaks(rule.raw) || leaks(rule.words) ? LUCK : rule.words; } catch { return LUCK; }
}

// `leaks(text)`: whether a text still names a secret (read.js houseRulesFor, the leak gate's secret-name search). A Luck
// line it flags gives the book's reminder instead, and so does a call with none (fail closed).
function endOfNightFor(raw, { houseRules = '', leaks = null } = {}) {
  const id = systemId(raw);
  if (id === 'gurps-4e') return { award: { unit: 'cp', label: 'Character points' }, reminders: [] };
  if (id === 'dnd-5e-2024' || id === 'pf2e') return { award: { unit: 'xp', label: 'XP' }, reminders: [] };
  if (id === 'coc-7e' || id === 'coc-7e-regency') {
    return {
      award: null,
      reminders: [
        { id: 'luck', label: 'Roll for Luck', text: safeLuck(luckRule(houseRules), leaks) },
        { id: 'development', label: "Chapter's end: development phase", text: DEVELOPMENT },
      ],
    };
  }
  if (id === 'fitd') return { award: null, reminders: [{ id: 'xp', label: 'XP questions', text: FITD_XP }] };
  return { award: null, reminders: [] };
}

module.exports = { endOfNightFor };
