'use strict';
// CI's share of the test files for one shard (`node test/shard.js 2/4` prints that shard's files, one per line), split by
// how long the files take rather than by their count. Node's own `--test-shard` deals the files out in order, so the
// slow browser files bunched in one shard and every pull request waited on it (9 minutes against 4).
//
// The weights are seconds per browser file, measured (test/shard-weights.json); a browser file with no weight yet
// counts as the median of the measured ones, every other file as a second (they run side by side across the runner's
// cores, the browser files one or two at a time). Heaviest first, each file goes to the lightest shard so far: every file
// in exactly one shard, the same split on every runner (the order is fixed).
const fs = require('node:fs');
const path = require('node:path');

const TEST_DIR = __dirname;
const BROWSER = /-browser\.test\.js$/;

// Every test file node's `test/**/*.test.js` would run, as paths from the publish tool's folder (`test/x.test.js`).
function testFiles(dir = TEST_DIR) {
  const out = [];
  const walk = (d) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) { if (e.name !== 'fixtures' && e.name !== 'node_modules') walk(p); } else if (e.name.endsWith('.test.js')) out.push(p);
    }
  };
  walk(dir);
  return out.map((p) => path.relative(path.dirname(dir), p).split(path.sep).join('/')).sort();
}

// `noBrowser`: a runner where the browser files skip (Windows), so they count as nothing and the rest split evenly.
function weightsOf(files, weights, { noBrowser = false } = {}) {
  const known = Object.values(weights).filter((w) => Number.isFinite(w) && w > 0).sort((a, b) => a - b);
  const median = known.length ? known[Math.floor(known.length / 2)] : 30;
  return files.map((f) => ({ f,
    w: BROWSER.test(f) && noBrowser ? 0.01 : Number.isFinite(weights[f]) && weights[f] > 0 ? weights[f] : (BROWSER.test(f) ? median : 1) }));
}

// The files of shard `k` of `n` (1-based).
function shard(k, n, files, weights, opts = {}) {
  const loads = Array.from({ length: n }, () => ({ total: 0, files: [] }));
  const items = weightsOf(files, weights, opts).sort((a, b) => b.w - a.w || (a.f < b.f ? -1 : 1));
  for (const it of items) {
    let least = 0;
    for (let i = 1; i < n; i++) if (loads[i].total < loads[least].total) least = i;
    loads[least].total += it.w;
    loads[least].files.push(it.f);
  }
  return loads[k - 1].files.sort();
}

function readWeights(file = path.join(TEST_DIR, 'shard-weights.json')) {
  return JSON.parse(fs.readFileSync(file, 'utf8')).seconds;
}

if (require.main === module) {
  const m = /^(\d+)\/(\d+)$/.exec(String(process.argv[2] || ''));
  if (!m || Number(m[1]) < 1 || Number(m[1]) > Number(m[2])) {
    process.stderr.write('usage: node test/shard.js <k>/<n> [--no-browser]\n');
    process.exit(2);
  }
  const noBrowser = process.argv.includes('--no-browser');
  process.stdout.write(`${shard(Number(m[1]), Number(m[2]), testFiles(), readWeights(), { noBrowser }).join('\n')}\n`);
}

module.exports = { shard, testFiles, readWeights, weightsOf };
