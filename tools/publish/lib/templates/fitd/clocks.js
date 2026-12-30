'use strict';
// Blades clocks on the scoundrel sheet, by kind (Ant, 2026-12-20): the healing clock beside Harm
// and a clock per long-term project. Faction and score clocks are later stages.

// A clock's id: its label in lower case, runs of anything else as one dash (the prototype's keyOf).
const clockId = (label) => String(label).toLowerCase().replace(/[^a-z0-9]+/g, '-');

const projectClock = (label, size, filled) => ({ kind: 'project', id: clockId(label), label, size, filled });
const healingClock = (filled) => ({ kind: 'healing', id: 'healing', label: 'Healing', size: 4, filled });

module.exports = { clockId, projectClock, healingClock };
