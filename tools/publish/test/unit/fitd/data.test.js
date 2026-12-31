const { describe, it } = require('node:test');
const assert = require('node:assert');
const vm = require('node:vm');
const data = require('../../../lib/templates/fitd/data');

describe('fitd data loader', () => {
  it('loads every playbook and crew type', () => {
    for (const id of ['cutter', 'hound', 'leech', 'lurk', 'slide', 'spider', 'whisper']) {
      assert.strictEqual(data.playbook(id).name.toLowerCase(), id);
    }
    for (const id of ['assassins', 'bravos', 'cult', 'hawkers', 'shadows', 'smugglers']) {
      assert.strictEqual(data.crewType(id).name.toLowerCase(), id);
    }
    assert.strictEqual(data.playbook('ghost'), null);
    assert.strictEqual(data.crewType('hull'), null);
  });

  it('keeps the shared lists', () => {
    const c = data.common();
    assert.strictEqual(c.traumas.length, 8);
    assert.deepStrictEqual(c.mastery, { boxes: 4, effects: { fourthDot: true } });
  });

  it('finds abilities by kind, source and name, with effects', () => {
    assert.deepStrictEqual(data.abilityByName('pc', 'cutter', 'Mule').effects,
      { loadLimits: { light: 5, normal: 7, heavy: 8 } });
    assert.deepStrictEqual(data.abilityByName('pc', 'cutter', 'Vigorous').effects, { healingFilled: 1 });
    assert.deepStrictEqual(data.abilityByName('pc', 'hound', 'Survivor').effects, { stressBoxes: 1 });
    assert.strictEqual(data.abilityByName('crew', 'assassins', 'Veteran').circles, 3);
    assert.strictEqual(data.abilityByName('pc', 'cutter', 'Nope'), null);
    assert.strictEqual(data.abilityByName('crew', 'nobody', 'Veteran'), null);
  });

  it('carries the upgrade effects', () => {
    const eff = (crew, name) => data.crewType(crew).upgrades.find(u => u.name === name).effects;
    assert.deepStrictEqual(eff('hawkers', 'Composed'), { pcStressBoxes: 1 });
    assert.deepStrictEqual(eff('shadows', 'Steady'), { pcStressBoxes: 1 });
    assert.deepStrictEqual(eff('smugglers', 'Steady'), { pcStressBoxes: 1 });
    assert.deepStrictEqual(eff('assassins', 'Hardened'), { pcTraumaBoxes: 1 });
    assert.deepStrictEqual(eff('bravos', 'Hardened'), { pcTraumaBoxes: 1 });
    assert.deepStrictEqual(eff('cult', 'Ordained'), { pcTraumaBoxes: 1 });
    const vault = data.crewType('cult').lair.find(l => l.id === 'vault');
    assert.strictEqual(vault.boxes, 2);
    assert.deepStrictEqual(vault.effects, { coinCap: [8, 16] });
  });

  it('gives the two smuggler vehicles distinct ids and one label', () => {
    const v = data.crewType('smugglers').lair.filter(l => l.name === 'Vehicle');
    assert.deepStrictEqual(v.map(l => l.id), ['vehicle-1', 'vehicle-2']);
    assert.deepStrictEqual(data.crewType('smugglers').preset.lair, { 'vehicle-1': 1 });
  });

  it('numbers Turf squares in reading order, skipping the lair and named claims', () => {
    // Smugglers grid: r0 c0 Turf; r1 c1 Turf, c2 Lair, c3 Turf, c4 Turf.
    assert.strictEqual(data.turfNumber('smugglers', 0, 0), 1);
    assert.strictEqual(data.turfNumber('smugglers', 1, 1), 2);
    assert.strictEqual(data.turfNumber('smugglers', 1, 3), 3);
    assert.strictEqual(data.turfNumber('smugglers', 1, 4), 4);
    assert.strictEqual(data.turfNumber('smugglers', 1, 2), null);
    assert.strictEqual(data.turfNumber('smugglers', 0, 1), null);
    assert.strictEqual(data.turfNumber('nobody', 0, 0), null);
  });

  it('turfSquare is the inverse of turfNumber for every crew type', () => {
    for (const id of ['assassins', 'bravos', 'cult', 'hawkers', 'shadows', 'smugglers']) {
      let n = 0;
      for (let r = 0; r < 3; r++) for (let c = 0; c < 5; c++) {
        const t = data.turfNumber(id, r, c);
        if (t === null) continue;
        n++;
        assert.strictEqual(t, n);
        assert.deepStrictEqual(data.turfSquare(id, t), [r, c]);
      }
      assert.ok(n > 0);
      assert.strictEqual(data.turfSquare(id, n + 1), null);
      assert.strictEqual(data.turfSquare(id, 0), null);
    }
  });

  it('browserScript round-trips the three files into window.BLADES', () => {
    const text = data.browserScript();
    assert.ok(text.startsWith('/* Blades in the Dark playbook and crew data. This work is based on Blades in the Dark'));
    assert.ok(text.includes('Creative Commons Attribution 3.0 Unported license (https://creativecommons.org/licenses/by/3.0/). */\nwindow.BLADES='));
    assert.ok(text.endsWith(';'));
    const win = {};
    vm.runInNewContext(text, { window: win });
    const plain = o => JSON.parse(JSON.stringify(o));
    assert.deepStrictEqual(plain(win.BLADES.playbooks), require('../../../lib/templates/fitd/data/playbooks.json'));
    assert.deepStrictEqual(plain(win.BLADES.crews), require('../../../lib/templates/fitd/data/crews.json'));
    assert.deepStrictEqual(plain(win.BLADES.common), require('../../../lib/templates/fitd/data/common.json'));
  });
});
