'use strict';
// Blades in the Dark playbook and crew-type data (Blades SRD, CC-BY 3.0; see
// ATTRIBUTION.md). One source: the browser gets the same JSON as window.BLADES.
const PLAYBOOKS = require('./data/playbooks.json');
const CREWS = require('./data/crews.json');
const COMMON = require('./data/common.json');

const own = (obj, key) => (typeof key === 'string' && Object.prototype.hasOwnProperty.call(obj, key) ? obj[key] : null);

const playbook = id => own(PLAYBOOKS, id);
const crewType = id => own(CREWS, id);
const common = () => COMMON;
// Every list, in the shape the browser gets as window.BLADES.
const blades = () => ({ playbooks: PLAYBOOKS, crews: CREWS, common: COMMON });

// kind 'pc' looks in a playbook's abilities, 'crew' in a crew type's.
function abilityByName(kind, sourceId, name) {
  const src = kind === 'pc' ? playbook(sourceId) : kind === 'crew' ? crewType(sourceId) : null;
  return (src && src.abilities.find(a => a.name === name)) || null;
}

// Claims grid is 3 rows x 5 columns; the lair (r1 c2) holds no number.
function turfSquares(crewTypeId) {
  const T = crewType(crewTypeId);
  if (!T) return [];
  const out = [];
  T.claims.forEach((row, r) => row.forEach((cl, c) => {
    if (cl.name === 'Turf') out.push([r, c]);
  }));
  return out;
}

function turfNumber(crewTypeId, r, c) {
  const i = turfSquares(crewTypeId).findIndex(([tr, tc]) => tr === r && tc === c);
  return i < 0 ? null : i + 1;
}

function turfSquare(crewTypeId, n) {
  return turfSquares(crewTypeId)[n - 1] || null;
}

// The CC-BY 3.0 notice the data carries wherever it goes (ATTRIBUTION.md, the fitd NOTICE.md).
const NOTICE = 'This work is based on Blades in the Dark (found at https://www.bladesinthedark.com/), product of One Seven '
  + 'Design, developed and authored by John Harper, and licensed for our use under the Creative Commons Attribution 3.0 '
  + 'Unported license (https://creativecommons.org/licenses/by/3.0/).';

// The text a Blades site serves as js/fitd-data.js, headed by the data's licence notice. "<" is escaped so the
// data can never close a script tag it is inlined in.
function browserScript() {
  const json = JSON.stringify(blades()).replace(/</g, '\\u003c');
  return `/* Blades in the Dark playbook and crew data. ${NOTICE} */\nwindow.BLADES=${json};`;
}

module.exports = { playbook, crewType, common, blades, abilityByName, turfNumber, turfSquare, browserScript, NOTICE };
