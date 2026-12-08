'use strict';
// The stage page's switch code (#994): the in-page QR encoder. It was also decoded with a real reader (jsQR) over links
// of 1 to 106 bytes when written; here its shape is pinned.
const { describe, it } = require('node:test');
const assert = require('node:assert');
const { qr } = require('../lib/run-sheet/web/stage-door');

describe('the stage door QR', () => {
  it('draws a link at the size its version asks, with the three finder squares', () => {
    const m = qr('http://192.168.1.20:47900/players');
    assert.equal(m.length, 29); // version 3
    for (const [r, c] of [[0, 0], [0, 22], [22, 0]]) {
      assert.ok(m[r][c] && m[r][c + 6] && m[r + 6][c] && m[r + 6][c + 6] && m[r + 3][c + 3]);
      assert.ok(!m[r + 1][c + 1] && !m[r + 1][c + 5]);
    }
    assert.deepEqual(qr('http://192.168.1.20:47900/players'), m);
  });
  it('refuses a link too long for it', () => {
    assert.equal(qr('x'.repeat(106)).length, 37);
    assert.throws(() => qr('x'.repeat(107)), /too long/);
  });
});
