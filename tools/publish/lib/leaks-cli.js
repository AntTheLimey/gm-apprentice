'use strict';
// `leaks list|check|accept|prune|settle`: the leak gate on the folder as it stands, without deploying. The publish-site skill
// uses these to walk the GM through each finding; the GM never edits the accepted list by hand.
const fs = require('fs');
const path = require('path');
const { loadVaultConfig, siteConfigFor, outputFolderOf, tomlOutputFolder } = require('./config');
const { loadPublishList, writeAccepted } = require('./manifest');
const { ACCEPTED_FROM, SETTLE_FROM } = require('./settings/layout');
const { siteToolOlderThan } = require('./settings/site-tool');
const { runLeakGate, formatFindings, gateSummary, isPage } = require('./leak-gate');
const { wordsOf } = require('./leak-gate/text');
const { HEADING_NOTE, settledHeadingGone } = require('./settled-headings');
const { vaultSpelling } = require('./vault-reader');
const { collectHidden } = require('./leak-gate/collect');
const { readOutput } = require('./leak-gate/match');
const { resolveImageConfig, OPTIMIZABLE_EXT } = require('./image-optimize');
const { canonicalNfc } = require('./unicode');

// The folder deploy uploads: the one wrangler.toml names, when the site has one, else the output folder.
function gateFolderFor(configPath) {
  const resolved = path.resolve(configPath || './vault.config.json');
  const siteRoot = path.dirname(resolved);
  const config = siteConfigFor(loadVaultConfig(resolved), siteRoot);
  const toml = path.join(siteRoot, 'wrangler.toml');
  const named = fs.existsSync(toml) ? tomlOutputFolder(fs.readFileSync(toml, 'utf8'), siteRoot) : null;
  return named || path.resolve(siteRoot, outputFolderOf(config));
}

const sameLeak = (a, b) => a.note === b.note && a.text === b.text;

// The findings one accept covers: every one on a page (`allOnPage`), every one from a note (`note`), or the one named by
// page and id or sentence together with its copies in the site's data files (the same sentence from the same note in a
// file that is not a page: the previews, the search index). A never-show word has no note to tie its copies to, so
// it is accepted file by file.
function chosenFindings(findings, opts) {
  if (opts.allOnPage) return findings.filter((f) => f.page === String(opts.allOnPage).trim());
  if (opts.note) return findings.filter((f) => f.note === String(opts.note).trim());
  const page = String(opts.page || '').trim();
  const given = String(opts.text || '').trim();
  const wanted = /^[0-9a-f]{6}$/.test(given) ? null : wordsOf(given).join(' ');
  const one = findings.find((f) => f.page === page && (wanted === null ? f.id === given : f.text === wanted));
  if (!one) return [];
  return [one, ...(isPage(one.page) && one.code !== 'NEVER_SHOW' ? findings.filter((f) => f !== one && !isPage(f.page) && sameLeak(f, one)) : [])];
}

function notAFinding(opts) {
  if (opts.allOnPage) return `${opts.allOnPage} has no finding of the leak check; leaks list shows the current ones.`;
  if (opts.note) return `${opts.note} has no finding of the leak check; leaks list shows the current ones.`;
  return `"${opts.text}" on ${opts.page} is not a finding of the leak check; leaks list shows the current ones.`;
}

// The accept refusal for a site whose tool reads an accepted-only publish list as an empty publish list, and the settle
// refusal for one whose tool reads a settled heading as an accepted finding no longer needed (prune would delete it).
const ACCEPT = { from: ACCEPTED_FROM, words: ['accepted', 'accepting', 'accept'], why: 'reads the accepted list as an empty publish list' };
const SETTLE = { from: SETTLE_FROM, words: ['settled', 'settling', 'settle'], why: 'reads a settled heading as a finding no longer needed, and prune deletes it' };
function tooOldFor(configPath, { from, words: [done, doing, verb], why } = ACCEPT) {
  const old = siteToolOlderThan(path.dirname(configPath), from);
  if (!old) return null;
  return {
    line: `Not ${done}: this site's publish tool is ${old.shown}, and ${doing} needs ${from} or later `
      + `(an older tool ${why}). Update the site first `
      + `(gm-apprentice-publish update-pin --site ${path.dirname(configPath)}), then ${verb} again.`,
    shown: old.shown,
    needs: from,
  };
}

// `leaks settle <note> <heading>`: a Keeper-looking heading gm-leak flagged, which the GM means for players (#453).
// It needs no built site: gm-leak reads the vault.
function settleHeading(opts, configPath, out, err) {
  // A refusal under --json says why on stderr too: vault_check reads the last stderr line of a failed run.
  const print = (lines, payload, rc) => {
    if (opts.json) { out(JSON.stringify(payload, null, 2)); if (rc) lines.forEach((l) => err(l)); } else lines.forEach((l) => out(l));
    return rc;
  };
  const vaultPath = opts.vault ? path.resolve(opts.vault) : path.resolve(path.dirname(configPath), loadVaultConfig(configPath).vaultPath);
  const given = String(opts.page || '').trim().split(path.sep).join('/');
  const heading = String(opts.text || '').trim();
  const page = given.endsWith('.md') ? vaultSpelling(vaultPath, given) : null;
  if (!page) return print([`Not settled: there is no note ${given} in ${vaultPath}.`], { settled: false }, 1);
  if (!heading) return print(['Not settled: no heading was given.'], { settled: false }, 1);
  const record = { page, text: heading, note: HEADING_NOTE };
  if (settledHeadingGone(vaultPath, record)) return print([`Not settled: ${page} has no heading "${heading}".`], { settled: false }, 1);
  const old = tooOldFor(configPath, SETTLE);
  if (old) return print([old.line], { settled: false, siteTool: old.shown, needs: old.needs }, 1);
  const list = loadPublishList(vaultPath, { warn: () => {} });
  const accepted = (list && list.accepted) || [];
  if (!accepted.some((a) => a.note === HEADING_NOTE && a.page === page && a.text === heading)) {
    try { writeAccepted(vaultPath, [...accepted, record]); } catch (e) { return print([e.message], { settled: false }, 1); }
  }
  return print([`Settled: the heading "${heading}" in ${page} is for players. gm-leak asks again if the heading or the note's name changes.`],
    { settled: true, heading: record }, 0);
}

// `leaks pictures`: the vault pictures the built player site shows, by vault path (so a caller matches the exact file,
// never another of the same name), story pictures, map plates and every other embed alike: a picture counts when a page,
// stylesheet, SVG or data file of the built site names its address under images/ (or its re-encoded copy's) and the site
// holds that file. A name inside a comment, a <code> or <pre> block, or another site's URL is not a picture shown.
// Read-only; map-split asks it whether the players already see a plate. No built site: exit 2, and the caller decides
// without it.
const NOT_SHOWN_RE = /<!--[\s\S]*?-->|\/\*[\s\S]*?\*\/|<code\b[\s\S]*?<\/code>|<pre\b[\s\S]*?<\/pre>/gi;
// A page or stylesheet reads a relative address from its own folder (`rel`, its path in the site); a script or data file
// names site-root addresses, so those keep the root.
const OWN_FOLDER = /\.(?:html?|css|svg)$/i;
function namedImages(raw, outputDir, rel = '') {
  const named = new Set();
  const text = String(raw).replace(NOT_SHOWN_RE, ' ');
  for (const m of text.matchAll(/images\/[^"'\s()<>?#\\]+(?:'[^"\s()<>?#\\]*)*/g)) {
    // the address as written up to the match: another host's (or a protocol-relative) URL is not this site's file,
    // and one under another folder's images/ (a prop's assets/images/, say) is not the site's images/ folder
    const before = text.slice(Math.max(0, m.index - 300), m.index);
    const lead = before.split(/["'\s()<>,=]/).pop();
    if (lead.includes('//') || !/^(?:\/|(?:\.\.?\/)*)$/.test(lead)) continue;
    // an apostrophe ends the address unless it is inside double quotes (src="../images/Town's%20map.png")
    let address = before.charAt(before.length - lead.length - 1) === '"' ? m[0] : m[0].split("'")[0];
    try { address = decodeURIComponent(address); } catch (e) { /* as written */ }
    const from = lead.startsWith('/') || !OWN_FOLDER.test(rel) ? outputDir
      : path.join(outputDir, ...path.posix.dirname(rel).split('/'));
    const file = path.resolve(from, ...(lead.startsWith('/') ? [] : lead.split('/').filter(Boolean)), ...address.split('/'));
    if (!file.startsWith(path.resolve(outputDir, 'images') + path.sep) || !fs.existsSync(file)) continue;
    // case kept: Map.png and map.png are two files on the host
    named.add(canonicalNfc(path.relative(path.resolve(outputDir), file).split(path.sep).join('/')));
  }
  return named;
}

function shownPictures(configPath, outputDir, opts, out) {
  const print = (lines, payload, rc) => { if (opts.json) out(JSON.stringify(payload, null, 2)); else lines.forEach((l) => out(l)); return rc; };
  if (!fs.existsSync(path.join(outputDir, 'index.html'))) {
    return print([`There is no built site in ${outputDir} to read. Build it first (gm-apprentice-publish build).`], { shown: null, missing: true }, 2);
  }
  // --vault: a working copy of the site's vault, so the paths are that copy's (vault_check passes it on every call)
  const hidden = collectHidden({ configPath, outputDir, vaultPath: opts.vault || null });
  const images = resolveImageConfig(hidden.images || {});
  const named = new Set();
  for (const file of readOutput(outputDir)) for (const a of namedImages(file.raw, outputDir, file.rel)) named.add(a);
  const shows = (rel) => {
    const r = String(rel);
    if (named.has(canonicalNfc(`images/${r}`))) return true;
    return Boolean(images.optimize && OPTIMIZABLE_EXT.test(r) && named.has(canonicalNfc(`images/${r.replace(OPTIMIZABLE_EXT, `.${images.format}`)}`)));
  };
  const vaultRoot = path.resolve(hidden.vaultPath);
  const shown = [...new Set(Object.values(hidden.playerImages || {})
    .flatMap((e) => e.all || [e])
    .filter((x) => shows(x.relPath))
    .map((x) => path.relative(vaultRoot, x.sourcePath).split(path.sep).join('/')))].sort();
  return print(shown.length ? shown : ['The player site shows no vault picture.'], { shown }, 0);
}

async function runLeaks(options, deps) {
  const opts = options || {};
  const out = (deps && deps.out) || console.log;
  const configPath = path.resolve(opts.configPath || './vault.config.json');
  if (opts.verb === 'settle') return settleHeading(opts, configPath, out, (deps && deps.err) || console.error);
  const outputDir = gateFolderFor(configPath);
  // A hiding-side settings fault (a never_show that is not a list) stops here too: the check would look for nothing.
  require('./config').assertNoStopsFor(configPath, 'leaks');
  if (opts.verb === 'pictures') return shownPictures(configPath, outputDir, opts, out);
  const result = runLeakGate({ configPath, outputDir });
  const vaultPath = path.resolve(path.dirname(configPath), loadVaultConfig(configPath).vaultPath);
  const print = (lines, payload, rc) => { if (opts.json) out(JSON.stringify(payload, null, 2)); else lines.forEach((l) => out(l)); return rc; };

  if (result.skipped) return print([result.skipped], gateSummary(result), 0);
  if (result.missing) return print([`There is no built site in ${outputDir} to check. Build it first (gm-apprentice-publish build).`], gateSummary(result), 2);

  if (opts.verb === 'list' || opts.verb === 'check') {
    const n = result.findings.length;
    const head = n === 0 ? `No hidden text, secret name or never-show word on the player site (${result.files} files read).`
      : `${n} finding${n === 1 ? '' : 's'}: hidden text, a secret name or a never-show word on the player site.`;
    const rc = opts.verb === 'check' && n > 0 ? 1 : 0;
    return print([...(result.warnings || []), head, ...formatFindings(opts.verb === 'list' ? { ...result, unneeded: [] } : result)], gateSummary(result), rc);
  }

  if (opts.verb === 'accept') {
    const chosen = chosenFindings(result.findings, opts);
    if (chosen.length === 0) return print([notAFinding(opts)], { accepted: false }, 1);
    // An older tool reads a publish list holding accepted findings only as an empty publish list: nothing is written
    // until the site's tool reads them.
    const old = tooOldFor(configPath, ACCEPT);
    if (old) return print([old.line], { accepted: false, siteTool: old.shown, needs: old.needs }, 1);
    // A vault with no publish list can accept too: writeAccepted creates a file holding only `accepted:`, which is not
    // a publish list for page decisions (amendment 7a).
    const list = loadPublishList(vaultPath, { warn: () => {} });
    const records = chosen.map((f) => ({ page: f.page, text: f.text, note: f.note }));
    try {
      writeAccepted(vaultPath, [...((list && list.accepted) || []), ...records]);
    } catch (e) { return print([e.message], { accepted: false }, 1); }
    const lines = chosen.length === 1
      ? [`Accepted: "${chosen[0].shown}" on ${chosen[0].page}.`]
      : [`Accepted ${chosen.length} findings:`, ...chosen.map((f) => `  "${f.shown}" on ${f.page}`)];
    lines.push('The leak check will not ask about these again while each sentence and its page stay the same.');
    return print(lines, { accepted: true, finding: chosen[0], findings: chosen }, 0);
  }

  if (opts.verb === 'prune') {
    const list = loadPublishList(vaultPath, { warn: () => {} });
    // By page, text and note: a never-show acceptance and another rule's on the same page and text are two.
    const keyOf = (a) => `${a.page}\n${a.text}\n${a.note || ''}`;
    let stale = new Set(result.unneeded.map(keyOf));
    // --also: other built folders of this site (the move's checked build); an accept any of them still needs stays.
    for (const dir of opts.also || []) {
      const other = runLeakGate({ configPath, outputDir: path.resolve(dir) });
      if (other.missing) return print([`There is no built site in ${path.resolve(dir)} to check; nothing pruned.`], { pruned: 0 }, 2);
      const unneeded = new Set(other.unneeded.map(keyOf));
      stale = new Set([...stale].filter((k) => unneeded.has(k)));
    }
    if (!list || stale.size === 0) return print(['Nothing to prune.'], { pruned: 0 }, 0);
    const kept = (list.accepted || []).filter((a) => !stale.has(keyOf(a)));
    try { writeAccepted(vaultPath, kept); } catch (e) { return print([e.message], { pruned: 0 }, 1); }
    return print([`Pruned ${stale.size} accepted finding${stale.size === 1 ? '' : 's'} no longer needed.`], { pruned: stale.size }, 0);
  }
  out(`Unknown leaks command: ${opts.verb}`);
  return 1;
}

module.exports = { runLeaks, gateFolderFor };
