'use strict';
// Which party board a system gets (lib/party-board-registry.js): Blades has the strip-and-cards board of #1064.
const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { boardFor, sheetFamilyOf } = require('../lib/party-board-registry');
const { getBoardData } = require('../lib/templates/pc-registry');
const { buildFitdPartyManifest, renderFitdBoard } = require('../lib/templates/fitd/party-board');

describe('the party board registry', () => {
  it('the registry gives a Blades site its board, scripts and styles', () => {
    const b = boardFor('fitd');
    assert.equal(b.scriptId, 'fitd-party-data');
    assert.equal(b.buildManifest, buildFitdPartyManifest);
    assert.equal(b.renderBoard, renderFitdBoard);
    assert.deepEqual(b.clientScripts, ['party-core.js', 'fitd-data.js', 'fitd-sheet.js', 'fitd-crew-sheet.js', 'fitd-client.js', 'fitd-live.js', 'fitd-crew.js', 'fitd-party.js']);
    assert.deepEqual(b.css, ['fitd-sheet.css']);
    assert.equal(boardFor('blades'), b);
    assert.equal(sheetFamilyOf('fitd'), null, 'a Blades site has no change-request family: the board is not one');
    assert.equal(typeof getBoardData('fitd'), 'function');
    assert.equal(getBoardData('gurps-4e'), null);
  });
  it('the other systems keep their boards', () => {
    assert.equal(boardFor('gurps-4e').scriptId, 'gurps-party-data');
    assert.equal(boardFor('coc-7e').scriptId, 'coc-party-data');
    assert.equal(boardFor('dnd-5e-2024').scriptId, 'dnd-party-data');
    assert.equal(boardFor('pf2e'), null);
  });
});
