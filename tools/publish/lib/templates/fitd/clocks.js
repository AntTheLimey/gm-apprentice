'use strict';
// Blades clocks on the scoundrel sheet, by kind (Ant, 2026-12-20): the healing clock beside Harm
// and a clock per long-term project. Faction and score clocks are later stages.

// A clock's id: its label in lower case, runs of anything else as one dash (the prototype's keyOf).
const clockId = (label) => String(label).toLowerCase().replace(/[^a-z0-9]+/g, '-');

// Project clocks' ids in the order the sheet lists them, unique: a label whose id an earlier project already has (`Get
// map` and `Get-map`, or two labels with no Latin letters or digits) gets its place among them (`get-map-2`).
function projectIds(labels) {
  const used = new Set();
  return labels.map((label) => {
    const base = clockId(label);
    let id = base;
    for (let k = 2; used.has(id); k++) id = `${base}-${k}`;
    used.add(id);
    return id;
  });
}

// A Long-Term Projects row the sheet reads as a clock: a label, a size 1-12 and a progress no bigger than it.
const isClockRow = (label, size, progress) => !!label && /^\d+$/.test(size) && Number(size) > 0 && Number(size) <= 12
  && /^\d*$/.test(progress) && (Number(progress) || 0) <= Number(size);

const projectClock = (label, size, filled) => ({ kind: 'project', id: clockId(label), label, size, filled });
const healingClock = (filled) => ({ kind: 'healing', id: 'healing', label: 'Healing', size: 4, filled });

module.exports = { clockId, projectIds, isClockRow, projectClock, healingClock };
