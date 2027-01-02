'use strict';

// `flush` command: snapshot each PC's current KV live-state back into the vault
// .md so the build-time fallback seed stays fresh past KV's 30-day TTL. Edits
// vault source only — no rebuild/deploy. Every side effect is behind an
// injectable dep so the runner is unit-testable without wrangler or real disk.
const { isCrew } = require('./crew');
const fs = require('fs');
const path = require('path');
const { scanVault, slugify, pcLiveKey } = require('./scanner');
const { readNamespaceId, makeAdapter } = require('./inbox-wrangler');
const { latestRecordsByPcSlug, recordMarker } = require('./flush/reconcile');
const { applyCoCFlush } = require('./flush/coc-writeback');
const { applyDnDFlush } = require('./flush/dnd-writeback');
const { applyGURPSFlush } = require('./flush/gurps-writeback');
const { applyFitDFlush } = require('./flush/fitd-writeback');
const { applyFitDCrewFlush, readCrewView } = require('./flush/fitd-crew-writeback');
const { deriveGurpsMax } = require('./flush/gurps-max');
const { resolveConfig, loadVaultConfig } = require('./config');
const { systemId } = require('./shared-lists');
const { detectStatusBar } = require('./backend-flags');

const { runCommand, WRANGLER_TIMEOUT_MS } = require('./run-command');
const { nameIn } = require('./settings');
const { readState, writeState } = require('./settings/state');

// Bounded like the watcher's poll (#154). The failure here is milder — the GM
// watches a flush hang rather than a background watcher going silently dark —
// but an unbounded spawn still blocks the flush with no exit and no signal.
function defaultRunWrangler(args, run = runCommand) {
  const res = run('npx', ['wrangler@4', ...args], { timeoutMs: WRANGLER_TIMEOUT_MS });
  return { code: res.code, stdout: res.stdout || '', stderr: res.stderr || '', error: res.error || null };
}

function defaultAdapter(cwd) {
  const tomlPath = path.join(cwd || process.cwd(), 'wrangler.toml');
  const namespaceId = readNamespaceId(fs.readFileSync(tomlPath, 'utf8'));
  if (!namespaceId) throw new Error('No INBOX namespace id in wrangler.toml — run the inbox setup first.');
  return makeAdapter({ runWrangler: defaultRunWrangler, namespaceId });
}

// "HP 11→7, Dying on" — scalars show from→to, conditions show on/off; a change that says itself (`+Ambush`) as it is.
function summarize(changes) {
  return changes.map(function (c) {
    if (c.text) return c.text;
    if (typeof c.to === 'boolean') return c.field + ' ' + (c.to ? 'on' : 'off');
    return c.field + ' ' + (c.from == null ? '?' : c.from) + '→' + c.to;
  }).join(', ');
}

// A PC slug comes from a KV key a player's browser chose. It is printed only when it is plain
// (no control or line-separator character, a sensible length); otherwise a fixed word stands in.
function safeSlug(slug) {
  return /^[^\u0000-\u001f\u007f-\u009f\u2028\u2029]{1,80}$/.test(slug) ? slug : '(unrecognised name)';
}

// Which writer a PC's note takes. A PC's own frontmatter.system wins; otherwise the
// campaign system decides (publishConfig.system, resolved as build.js does). CoC is
// the default, as it always was: old CoC sites carry no system. A known system with no
// live sheet (Pathfinder) has no writer: null, and the note is skipped.
const NO_LIVE_SHEET = new Set(['pf2e']);
function resolveSystem(frontmatter, campaignSystem) {
  const s = String((frontmatter && frontmatter.system) || campaignSystem || '').toLowerCase();
  const id = systemId(s);
  if (id === 'gurps-4e') return 'gurps';
  if (id === 'dnd-5e-2024') return 'dnd';
  if (id === 'fitd') return 'fitd';
  if (NO_LIVE_SHEET.has(id)) return null;
  if (s.indexOf('gurps') !== -1) return 'gurps';
  if (/^dnd/.test(s) || /^d&d/.test(s)) return 'dnd';
  return 'coc';
}

// One writer per system: (raw note, stored record, page, out, options) -> { markdown, changes, skipped?, skippedFields? },
// or null to skip the note after saying why. `options.only` limits the writeback to those fields; a writer that
// reports `skippedFields` (the values it had no cell for) takes it, and the others never skip a value.
const WRITERS = {
  gurps: function (raw, rec, page, out) {
    // GURPS flush edits the body `## Current Status` block, but the parser
    // reads HP/FP from frontmatter when `status:` is authored as a YAML
    // object — so a body rewrite would report a phantom success the build
    // ignores. Skip and tell the GM to move the vitals out of frontmatter.
    const fmStatus = page.frontmatter && page.frontmatter.status;
    if (fmStatus && typeof fmStatus === 'object' && !Array.isArray(fmStatus)) {
      out('⚠ ' + (page.displayTitle || page.title) + ' — HP/FP are pinned in frontmatter (status:); flush edits the body block, which the build ignores. Move them out of frontmatter to sync.');
      return null;
    }
    const { maxHp, maxFp } = deriveGurpsMax(raw, page.frontmatter);
    return applyGURPSFlush(raw, rec, { maxHp: maxHp, maxFp: maxFp });
  },
  dnd: function (raw, rec, page, out, options) { return applyDnDFlush(raw, rec, options); },
  coc: function (raw, rec) { return applyCoCFlush(raw, rec); },
  // A Blades sheet is compared with its note as the page reads it: `options.view` (the build's pcView.of).
  fitd: function (raw, rec, page, out, options) { return applyFitDFlush(raw, rec, options); },
};

// A text field changed at the table that was not written because the note holds GM material there (R17): said, with
// the player's text, so the GM can paste it. The record is public: no control character is printed.
function printHeld(out, name, held) {
  for (const h of held || []) {
    out('  ' + name + ' — ' + h.field + ': changed at the table, but the note has GM material; not written. The player\'s text:');
    for (const line of String(h.text).split('\n')) out('      ' + line.replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/g, ' '));
  }
}

// A crew note hand-edited since its sheet last read it is left, and the rebuilt page starts again from it, so what
// the table changed would be lost unseen: each place the table's sheet and the note differ is printed (as a write
// would have made it), for the GM to copy across by hand.
const clean = (s) => String(s).replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/g, ' ');
function printCrewDiffs(out, name, res, state) {
  const lines = [];
  const text = (field, t) => {
    lines.push('      ' + field + ', the table\'s text:');
    for (const line of String(t).split('\n')) lines.push('        ' + clean(line));
  };
  for (const c of res.changes) {
    if (c.text === 'Notes') text('Notes', state.notes);
    else if (c.field) lines.push('      ' + clean(c.field) + ': the table ' + clean(c.to) + ', the note ' + clean(c.from == null ? '?' : c.from));
    else if (/^[+]/.test(c.text)) lines.push('      ' + clean(c.text.slice(1)) + ': on the table\'s sheet, not in the note');
    else if (/^[−]/.test(c.text)) lines.push('      ' + clean(c.text.slice(1)) + ': in the note, not on the table\'s sheet');
    else if (c.text.includes('→')) { const [a, b] = c.text.split('→'); lines.push('      the note ' + clean(a) + ', the table ' + clean(b)); }
    else lines.push('      ' + clean(c.text) + ' on the table\'s sheet');
  }
  for (const claim of res.kept || []) lines.push('      ' + clean(claim) + ': in the note, not on the table\'s sheet');
  for (const h of res.held || []) text(h.field, h.text);
  if (res.skipped.length) lines.push('      changed at the table, with no place in the note: ' + clean(res.skipped.join(', ')));
  if (!lines.length) return;
  out('  ' + name + ' — the table\'s sheet differs from the note; the rebuilt page starts again from the note, so copy across by hand what you keep:');
  for (const l of lines) out(l);
}

// The notes as the player site's pages read them, from a build in memory (build.js `pcView`): flush compares the live
// sheets with what the pages showed, never with its own reading of a note. Built once per flush, and again after the
// crew notes are written (their new hashes).
function makeViews(deps, configPath, rawConfig) {
  const make = deps.buildViews || function () {
    return require('./build').build({ configPath, rawConfig: Object.assign({}, rawConfig), inMemory: true, pcView: true, assumeKv: true }).pcView;
  };
  let views = null;
  const api = {
    error: null,
    // null with `error` set when the notes could not be read (a build that stops): nothing of that system is written.
    of(page) {
      if (!views && !api.error) { try { views = make(); } catch (e) { api.error = e.message; } }
      return views ? views.of(page.sourcePath) : null;
    },
    fresh() { views = make(); return views; },
    why: (name, what) => (api.error ? '✖ ' + name + ' — could not read the notes as the site shows them (' + api.error + '); nothing written' : '⚠ ' + name + ' — the player site has no page for this ' + what + ' (skipped)'),
  };
  return api;
}

// The Blades crews: each crew note's record (/api/crew's, `crew:<campaign>:<crew>`) written into the note, after the
// PCs. A record the note was hand-edited past (its hash not one the record knows) is left: the note wins, as the crew
// page has it. After a write the record learns the new note's hash, so the rebuilt page carries on with it rather
// than reseeding; nothing else in it changes. A record with no crew note is named, never made a note. Returns false
// when a record could not be read.
async function flushCrews(o) {
  const { crewPages, adapter, campaignId, readFile, writeFile, out, dryRun, views } = o;
  const learn = [];   // [{ page, key, name }]: crews written, whose records learn the new note's hash
  const core = await import('../templates-scaffold/functions/api/crew-core.mjs');
  const prefix = 'crew:' + campaignId + ':';
  const known = new Set();
  let ok = true;
  for (const page of crewPages) {
    const key = prefix + pcLiveKey(page.sourceFrontmatter || page.frontmatter, page.title);
    known.add(key);
    const name = page.displayTitle || page.title;
    let record;
    try {
      record = await core.readRecord(adapter, key);
    } catch (e) {
      out('✖ ' + name + ' — could not read the crew record from KV: ' + e.message);
      ok = false;
      continue;
    }
    if (!record) { out('· ' + name + ' — no live crew record yet'); continue; }
    const view = views.of(page);
    if (!view) { out(views.why(name, 'crew')); if (views.error) ok = false; continue; }
    if (!readCrewView(view).type) { out('⚠ ' + name + ' — the note names no crew type the sheet knows (skipped)'); continue; }
    const raw = readFile(page.sourcePath);
    if (!core.isKnown(record, view.crewNote())) {
      out('· ' + name + ' — the note was edited since the crew sheet last read it; left as the note has it');
      const state = core.toState(record);
      printCrewDiffs(out, name, applyFitDCrewFlush(raw, state, { view }), state);
      continue;
    }
    const res = applyFitDCrewFlush(raw, core.toState(record), { view });
    if (!res.changes.length) out('· ' + name + ' — no change');
    else if (dryRun) out('✓ ' + name + ' — ' + summarize(res.changes) + '  (would write)');
    else {
      writeFile(page.sourcePath, res.markdown);
      out('✓ ' + name + ' — ' + summarize(res.changes));
      learn.push({ page, key, name });
    }
    if (res.skipped.length) out('  ' + name + ' — not written, no place in the note for: ' + res.skipped.join(', '));
    for (const claim of res.kept) out('  ' + name + ' — ' + claim + ': given up at the table; its row keeps your Where note, delete it by hand if you want');
    printHeld(out, name, res.held);
  }
  // Each written crew's record learns its note's new hash, read as the rebuilt page will read it.
  if (learn.length) {
    let fresh = null;
    try { fresh = views.fresh(); } catch (e) { out('  The crew notes are written, but could not be read back (' + e.message + '): the rebuilt pages will reseed the crews from their notes.'); }
    for (const l of fresh ? learn : []) {
      const v = fresh.of(l.page.sourcePath);
      const hash = v && v.crewNote();
      try {
        if (!hash) throw new Error('the note no longer reads as a crew');
        // Read again: a tap that landed while the notes were built stays; only the hash is added.
        const now = await core.readRecord(adapter, l.key);
        if (!now) throw new Error('the record is gone');
        await core.writeRecord(adapter, l.key, core.addKnownHash(now, hash));
      } catch (e) {
        out('  ' + l.name + ' — the note is written, but the crew record could not learn it (' + e.message + '): the rebuilt page will reseed the crew from the note.');
      }
    }
  }
  if (typeof adapter.list === 'function') {
    try {
      const { keys } = await adapter.list({ prefix });
      // Only this campaign's crew records: a store's list is not trusted to have kept to the prefix.
      for (const k of keys || []) {
        if (String(k && k.name).startsWith(prefix) && !known.has(k.name)) out('⚠ ' + safeSlug(String(k.name).slice(prefix.length)) + ' — a crew record in KV with no matching crew note (skipped)');
      }
    } catch (e) {
      out('⚠ Could not list the crew records in KV, so a record with no crew note is not named: ' + e.message);
    }
  }
  return ok;
}

async function runFlush(deps) {
  deps = deps || {};
  const out = deps.out || console.log;
  const readFile = deps.readFile || function (p) { return fs.readFileSync(p, 'utf8'); };
  const writeFile = deps.writeFile || function (p, s) { fs.writeFileSync(p, s); };
  // --dry-run: identical reconciliation and report, no write (#178). The GM
  // reads the same "✓ Name — HP 10→13" lines they would get for real.
  const dryRun = !!deps.dryRun;

  // Resolve config exactly as build.js does (so campaignId/pcSlug match).
  const configPath = path.resolve(deps.configPath || './vault.config.json');
  const configDir = path.dirname(configPath);
  const rawConfig = loadVaultConfig(configPath, deps);
  const vaultPath = deps.config ? rawConfig.vaultPath : path.resolve(configDir, rawConfig.vaultPath);
  const { config, publishConfig } = deps.publishConfig
    ? { config: rawConfig, publishConfig: deps.publishConfig }
    // Each settings fault is said once, here, as a plain line; the in-memory build a Blades flush reads its notes with
    // (makeViews) is silent, so none is said twice.
    : resolveConfig(rawConfig, vaultPath);
  const campaignSystem = publishConfig.system;
  const campaignId = slugify(config.siteTitle || 'campaign');

  // Flush writes live vitals into PC notes. With live stats off (or sheets off, which forces
  // them off) there is no live state to keep, so it does nothing. An injected publishConfig
  // with no `switches` (a test seam) means on, as in pcKeepList.
  const switches = publishConfig.switches;
  if (switches && switches.liveStats !== true) {
    const liveName = nameIn('player_site.features.live_stats');
    const deployedButUnset = switches.characterSheets !== false && (switches.unset || []).includes('live_stats') && detectStatusBar(configDir);
    out(switches.characterSheets === false
      ? 'Nothing flushed: character sheets are off for this campaign, so live stats are off too.'
      : deployedButUnset
        ? `Nothing flushed: live stats are deployed on this site but ${liveName} is not set, so they are off. Set ${liveName} to true to keep them, then flush again.`
        : `Nothing flushed: live stats are off for this campaign (${liveName} is not true).`);
    return 0;
  }

  const adapter = deps.adapter || defaultAdapter(configDir);
  const core = await import('../templates-scaffold/functions/api/loadout-core.mjs');
  let states;
  try {
    states = await core.getStates(adapter, campaignId);
  } catch (e) {
    out('✖ Could not read live state from KV: ' + e.message);
    out('  Nothing was written. Check `npx wrangler@4 whoami` and the INBOX namespace id in wrangler.toml, then re-run flush.');
    return 1;
  }
  const latest = latestRecordsByPcSlug(states);

  if (dryRun) out('DRY RUN — nothing will be written.');
  const scan = deps.scan || function () { return scanVault(Object.assign({}, config, { vaultPath: vaultPath })); };
  // A Blades crew note: its record is /api/crew's, written by the crew pass after the PCs.
  const crewPages = [];
  const pages = Object.keys(latest).length || resolveSystem(null, campaignSystem) === 'fitd' ? scan() : [];
  for (const p of pages) if (p.frontmatter && p.frontmatter.type === 'pc' && isCrew(p.sourceFrontmatter || p.frontmatter)) crewPages.push(p);
  const views = makeViews(deps, configPath, rawConfig);
  const crewPass = () => (crewPages.length || resolveSystem(null, campaignSystem) === 'fitd'
    ? flushCrews({ crewPages, adapter, campaignId, readFile, writeFile, out, dryRun, views }) : true);
  if (!Object.keys(latest).length) {
    out('No live state to flush for campaign ' + campaignId + ' — no players have saved sheet state yet.');
    return (await crewPass()) ? 0 : 1;
  }

  const bySlug = Object.create(null);
  for (const p of pages) {
    if (p.frontmatter && p.frontmatter.type === 'pc' && !isCrew(p.frontmatter)) bySlug[pcLiveKey(p.frontmatter, p.title)] = p;
  }

  // Which saved record was last written into each PC's note, kept in the vault's bookkeeping file
  // (never in the note). A record already written is skipped, so a value the GM set in the note
  // since then is not overwritten by it.
  const loadState = deps.readState || readState;
  const saveState = deps.writeState || writeState;
  let state;
  try {
    state = loadState(vaultPath);
  } catch (e) {
    out('✖ ' + e.message + '. Fix or delete that file, then flush again. Nothing was written.');
    return 1;
  }
  const written = Object.assign({}, state.flush_written);
  let markersChanged = false;

  // A throw part-way (a file that cannot be written) still keeps the markers of the PCs already written.
  try {
    for (const slug of Object.keys(latest)) {
      const marker = recordMarker(latest[slug].key, latest[slug].blob);
      // A marker is the record's name, or { marker, skipped }: the values the note had no cell for when it was
      // written. The same record seen again writes only those, never what the GM may have edited since.
      const seen = written[slug];
      const seenMarker = seen && typeof seen === 'object' ? seen.marker : seen;
      const retry = seen && typeof seen === 'object' && Array.isArray(seen.skipped) && seen.skipped.length ? seen.skipped : null;
      if (seenMarker === marker && !retry) {
        const page0 = bySlug[slug];
        if (page0) out('· ' + (page0.displayTitle || page0.title) + ' — already written, left as the note has it');
        continue;
      }
      const page = bySlug[slug];
      if (!page) { out('⚠ ' + safeSlug(slug) + ' — in KV but no matching vault sheet (skipped)'); continue; }
      const name = page.displayTitle || page.title;
      const raw = readFile(page.sourcePath);
      const writer = resolveSystem(page.frontmatter, campaignSystem);
      if (!writer) { out('⚠ ' + name + ' — this system has no live sheet to write back (skipped)'); continue; }
      const options = seenMarker === marker ? { only: retry } : undefined;
      let res;
      if (writer === 'fitd') {
        const view = views.of(page);
        if (!view) { out(views.why(name, 'sheet')); continue; }
        res = WRITERS.fitd(raw, latest[slug].blob, page, out, { ...options, view });
      } else res = WRITERS[writer](raw, latest[slug].blob, page, out, options);
      if (!res) continue;
      if (res.changes.length) {
        if (dryRun) {
          out('✓ ' + name + ' — ' + summarize(res.changes) + '  (would write)');
        } else {
          writeFile(page.sourcePath, res.markdown);
          out('✓ ' + name + ' — ' + summarize(res.changes));
        }
      } else {
        out('· ' + name + ' — no change');
      }
      if (res.skipped && res.skipped.length) out('  ' + name + ' — not written, no cell in the note can hold: ' + res.skipped.join(', '));
      printHeld(out, name, res.held);
      if (!dryRun) {
        const left = res.skippedFields || [];
        written[slug] = left.length ? { marker, skipped: left } : marker;
        markersChanged = true;
      }
    }
  } finally {
    if (markersChanged) saveState(vaultPath, { flush_written: written });
  }
  return (await crewPass()) && !views.error ? 0 : 1;
}

module.exports = { runFlush, resolveSystem, summarize, WRITERS, defaultRunWrangler, WRANGLER_TIMEOUT_MS };
