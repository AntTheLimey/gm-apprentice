'use strict';
// The sides' colours in a fight (plan 6a Task 9), shared by the run sheet's pages: `/` (gm.js) and the Stage. UMD like
// show.js: `module.exports` under node, `window.RunSheetSideColours` in the browser. One table for the page's variables
// and the Colours menu's swatches. The vault setting itself is read and written on the server (../side-colours.js).
//
// Order: PC, ally, foe, neutral. Every colour reaches 4.5:1 as text on the page, panel and current-row backgrounds in
// its mode (test/run-sheet-side-colours.test.js is the judge). Colour-blind safe is the Okabe-Ito hues. Three light
// values are darkened from v8 to pass on the current-turn row: Pens' PC and neutral (from #2e7d3c and #6b7078, 4.3 and
// 4.2:1) and Colour-blind safe's PC (from #0072b2, 4.37:1). The vault setting's own-colour defaults
// (lib/settings/registry.js) are the Pens light set, and a test holds them equal.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.RunSheetSideColours = factory();
}(typeof self !== 'undefined' ? self : this, function () {
  const SIDE_NAMES = ['pc', 'ally', 'foe', 'neutral'];
  const SIDE_PRESETS = {
    pens: { light: ['#2c7739', '#7a3fb0', '#b3261e', '#646870'], dark: ['#6fcf7f', '#c39bf0', '#f0766b', '#a7abb2'] },
    colour_blind: { light: ['#006ca9', '#8f3f73', '#7a5300', '#5f646b'], dark: ['#56b4e9', '#cc79a7', '#f0e442', '#a7abb2'] },
  };
  const HEX6 = /^#[0-9a-f]{6}$/i;
  // A choice is { preset, own: { pc, ally, foe, neutral } }; my own colours are one set for both modes.
  function swatches(choice, mode) {
    const c = choice || {};
    if (c.preset === 'own' && c.own) return SIDE_NAMES.map((n, i) => c.own[n] || SIDE_PRESETS.pens.light[i]);
    return (SIDE_PRESETS[c.preset] || SIDE_PRESETS.pens)[mode === 'dark' ? 'dark' : 'light'].slice();
  }
  const sideVars = (colours) => colours.map((c, i) => `--${SIDE_NAMES[i]}:${c}`).join(';');
  // The light set on :root, the dark set under the dark media query (and the forced-dark theme).
  function sideCss(choice) {
    const own = Boolean(choice) && choice.preset === 'own';
    if (own) return `:root{${sideVars(swatches(choice, 'light'))}}`;
    const dark = sideVars(swatches(choice, 'dark'));
    return `:root{${sideVars(swatches(choice, 'light'))}}@media (prefers-color-scheme: dark){:root:not([data-theme="light"]){${dark}}}:root[data-theme="dark"]{${dark}}`;
  }
  // A choice as the model or a kept copy carries it, checked: a known preset (or own) and only six-digit colours.
  function readChoice(raw) {
    if (!raw || typeof raw !== 'object' || !(raw.preset === 'own' || SIDE_PRESETS[raw.preset])) return null;
    const own = {};
    for (const n of SIDE_NAMES) if (raw.own && HEX6.test(String(raw.own[n]))) own[n] = String(raw.own[n]).toLowerCase();
    return { preset: raw.preset, own };
  }
  return { SIDE_NAMES, SIDE_PRESETS, HEX6, swatches, sideCss, readChoice };
}));
