'use strict';
// CI's split of the test files by measured time (test/shard.js): every file runs in exactly one shard, a file with no
// weight still runs, and the split is even.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { shard, testFiles, readWeights, weightsOf } = require('./shard');

const ROOT = path.join(__dirname, '..');

test('the files are the ones npm test runs', () => {
  const glob = fs.globSync('test/**/*.test.js', { cwd: ROOT }).map((p) => p.split(path.sep).join('/')).sort();
  assert.deepEqual(testFiles(), glob);
});

test('every file runs in exactly one shard, for 4 and for 6', () => {
  const files = testFiles();
  const weights = readWeights();
  for (const n of [4, 6]) {
    const all = [];
    for (let k = 1; k <= n; k++) all.push(...shard(k, n, files, weights));
    assert.equal(all.length, files.length, `${n} shards`);
    assert.deepEqual([...all].sort(), files, `${n} shards`);
  }
});

test('a browser file with no weight yet still runs, counted as a typical one', () => {
  const files = ['test/a-browser.test.js', 'test/b-browser.test.js', 'test/new-browser.test.js', 'test/c.test.js'];
  const got = [shard(1, 2, files, { 'test/a-browser.test.js': 10, 'test/b-browser.test.js': 30 }),
    shard(2, 2, files, { 'test/a-browser.test.js': 10, 'test/b-browser.test.js': 30 })];
  assert.deepEqual(got.flat().sort(), [...files].sort());
  // the new file counts as the median of the measured ones (10, 40, 50: 40, not the fallback's 30), a plain file as 1
  const w = Object.fromEntries(weightsOf(files, { 'test/a-browser.test.js': 10, 'test/b-browser.test.js': 50, 'test/x-browser.test.js': 40 }).map((x) => [x.f, x.w]));
  assert.equal(w['test/new-browser.test.js'], 40);
  assert.equal(w['test/c.test.js'], 1);
});

test('the measured split is even: no shard over a fifth above the average', () => {
  const files = testFiles();
  const weights = readWeights();
  const w = (f) => weights[f] || 1;
  const totals = [1, 2, 3, 4].map((k) => shard(k, 4, files, weights).reduce((t, f) => t + w(f), 0));
  const mean = totals.reduce((a, b) => a + b, 0) / 4;
  assert.ok(Math.max(...totals) <= mean * 1.2, JSON.stringify(totals));
});

test('with --no-browser (Windows) the files still all run, split by count', () => {
  const files = testFiles();
  const parts = [1, 2].map((k) => shard(k, 2, files, readWeights(), { noBrowser: true }));
  assert.deepEqual(parts.flat().sort(), files);
  const plain = (p) => p.filter((f) => !/-browser\.test\.js$/.test(f)).length;
  assert.ok(Math.abs(plain(parts[0]) - plain(parts[1])) <= 1, `${plain(parts[0])} vs ${plain(parts[1])}`);
});

test('no test file name holds whitespace or a glob character (CI splits the list on words; node --test globs its arguments)', () => {
  for (const f of testFiles()) assert.ok(!/[\s*?[\]{}!]/.test(f), f);
});

test('the weights name only files that exist', () => {
  const files = new Set(testFiles());
  for (const f of Object.keys(readWeights())) assert.ok(files.has(f), `${f} is in shard-weights.json but not a test file`);
});
