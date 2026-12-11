'use strict';
// The place tree (maps, 1.14.0): the one rule for walking places, with the Campaign Overview as root.
//
//   placeTree(places, { overview, parentOf, publishes }) -> { note: overview, children: TreeNode[] }
//   placeChain(place, { parentOf })                      -> [place, parent, grandparent, ...]
//   parentByField({ fieldsOf, resolve })                 -> parentOf: (note) -> the note its parent_location names
//
//   places     every place note, published or not (an unpublished one is walked through, never shown)
//   overview   the campaign_overview note (the root), or null
//   parentOf   (note) -> the note its parent_location names, or null
//   publishes  (note) -> true when the site shows it; left out, every place shows
//
// A published place hangs from its nearest published ancestor among `places` (or the root when it reaches the
// Overview or nothing). The walk is whole and stops where it meets a place it has seen, so it ends on any cycle however
// long; a place inside a cycle hangs from the root. An unpublished place is in no node: a secrets guard only adds refusals.
const { fieldTarget } = require('./wikilink');

// The one parent rule: a place's parent is the note its `parent_location` link names, by the caller's link lookup
// (`resolve(target)`: file name, path or alias -> the note, or null). `fieldsOf(note)` gives the note's frontmatter. The
// site build and the run sheet both read a parent through this.
function parentByField({ fieldsOf, resolve }) {
  return (n) => {
    const t = fieldTarget((fieldsOf(n) || {}).parent_location).trim();
    return (t && resolve(t)) || null;
  };
}

function placeChain(place, { parentOf }) {
  const out = [];
  const seen = new Set();
  for (let c = place; c && !seen.has(c); c = parentOf(c)) { seen.add(c); out.push(c); }
  return out;
}

function placeTree(places, { overview = null, parentOf, publishes = () => true }) {
  const root = { note: overview, children: [] };
  const shown = (places || []).filter((p) => p !== overview && publishes(p));
  const nodes = new Map(shown.map((p) => [p, { note: p, children: [] }]));
  for (const p of shown) {
    const up = placeChain(p, { parentOf }).slice(1);
    const stop = up.indexOf(overview);
    const near = (stop < 0 ? up : up.slice(0, stop)).find((c) => nodes.has(c));
    // a parent whose own chain leads back to p: p is in a cycle, so it hangs from the root
    const home = near && !placeChain(near, { parentOf }).includes(p) ? nodes.get(near) : root;
    home.children.push(nodes.get(p));
  }
  return root;
}

module.exports = { placeTree, placeChain, parentByField };
