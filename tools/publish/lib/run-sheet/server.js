'use strict';
// The run sheet's local server (spec §5, §6.7): the GM page, the model (re-read on every load), note
// text for the drawer, vault pictures, the play state and an event stream. Node built-ins only; bound
// to 127.0.0.1 (with `lan`, every address, for a second GM's computer on the home network: see `hostsFor`). The page
// holds every secret, so every answer is local-only: a foreign Host is refused
// (DNS rebinding), a write from a foreign Origin is refused, no CORS header is ever sent and OPTIONS
// gets 405. Every answer carries a CSP that lets nothing load from outside (plan decisions 10, 11).
//
// After each state write the Table Log note is brought up to date from the state (plan decision 7):
// a file body that is neither what the server last wrote (`recordHash`) nor the empty skeleton is
// copied aside first, so text is never lost. The record is built from the model cached at the last
// `/api/model` (what the page shows), not a fresh read of the Plan per write. At start one reconcile
// adopts a Table Log the state already renders, or rewrites one a crash left a change behind.
//
// Whether the state and the record are being written is kept here and given to every page that
// connects (SSE `hello`, `/api/model` notices), so a page loaded after a failure still says so. A
// record that fails is retried quietly with backoff, said once per distinct error.
//
// 5b adds `/api/roll`, `/api/actions` and the players' half: `/players` (their page), `/api/players/view`,
// `/api/players/events` and `/players/pic/<id>`. The players' view is players.js's `forPlayers`, a whitelist
// built here after each accepted write and each model load and sent only when it changed. The players'
// stream is its own client set: it carries `hello` ({}) and `view`, never a GM event. Every players' error
// answer is a fixed body; the detail goes to the terminal only (plan 5b decisions 10 and 23, Review M4).
//
// A session with no Plan (opened from the record, `session.plan` null) reads its model with read-record.js and may
// not be in the vault yet: `fileLog` is then `{ cmd, takesTitle: true }` (`gma table-file`), and the first thing that
// happens at the table files the session and its Table Log, under the title the GM typed or the date the sheet opened.
// Filing runs as a child in the background, one at a time: writes that land meanwhile are kept in the state and
// written to the log when it ends. "Filed" is read from the vault (the index links a Table Log), never from the state
// alone; the state's `filed` is for the page and for a Plan session that adopts this state later (Task 7, D2, D3, D9).

const { spawn } = require('node:child_process');
const crypto = require('node:crypto');
const nodeFs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const serve = require('../serve');
const { readRunSheet, runSheetSettings } = require('./read');
const { readRecord } = require('./read-record');
const { connectionsOf, connectionsHtml, layoutOf } = require('./connections');
const { buildIndex, stemName, stemOf } = require('./notes');
const { searchVault, pictureFiles, keeperNote } = require('./search');
const { keeperPictures, pickable, listedPath, wrapPublishes } = require('./keeper-pictures');
const { loadManifest } = require('../manifest');
const { loadPublishConfig } = require('../config');
const { tableLogOf, stateIdOf, listSessions, pickSession } = require('./sessions');
const { readTableLog } = require('./table-log');
const { createStore, stampOf } = require('./store');
const { present, toHtml } = require('./present');
const { forPlayers, backdropJudge } = require('./players');
const { tableLogBody, handedEverNext, rewriteTableLog, recordBodyOf, bodyHash, needsBackup, isEmptySkeleton, worthFiling, linkFor, THREADS_IN_PLAY } = require('./record');
const { isWithheld } = require('../processor');
const RS = require('./web/state');
const STAGE = require('./web/stage-state');
const SHOW = require('./web/show');
const dice = require('../dice');
const { applyChanges } = require('../settings/write');
const { readSettings } = require('../settings/read');
const { mapFileOf, cleanView, namesWhole, CSP_MAP } = require('./map-file');
const { siteFileNamedBy, siteToolOlderThan } = require('../settings/site-tool');
const { SITE_TOOL_FROM } = require('./side-colours');
const os = require('node:os');
const { createPlayersDoor, lanAddresses } = require('./players-door');
const { systemFor } = require('./systems');
const { pcTohit, typedTohit, servedCss } = require('./tohit');
const { weaponsFileOf, weaponSource, levelsIn } = require('./weapons');
const { slugify, pcLiveKey, displayTitleOf } = require('../scanner');

const WEB_DIR = path.join(__dirname, 'web');
// the player site's to-hit calculator, served to the GM page as the site ships it (Task 24)
const TOHIT_JS = path.join(__dirname, '..', '..', 'js', 'gurps-tohit.js');
const TOHIT_CSS = path.join(__dirname, '..', '..', 'css', 'tohit.css');
// A note's Connections are the player site's: its script and its block of the stylesheet, served as they are (#1022)
const CX_JS = path.join(__dirname, '..', '..', 'js', 'connections.js');
const SITE_CSS = path.join(__dirname, '..', '..', 'css', 'style.css');
const connectionsCss = () => { const css = nodeFs.readFileSync(SITE_CSS, 'utf8'); return css.slice(css.indexOf('/* Connections */'), css.indexOf('/* end Connections */')); };
const PLAYERS_DIR = path.join(WEB_DIR, 'players');
const PICTURE_TYPES = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp', '.svg': 'image/svg+xml', '.avif': 'image/avif' };
// What every players' route answers on any error: never the error's own words.
const UNAVAILABLE = { error: 'unavailable' };
const CSP = "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'";
// the players' page alone: the same, but the sheet's own page may frame it (the Stage's Preview mirror)
const CSP_PLAYERS = CSP.replace("frame-ancestors 'none'", "frame-ancestors 'self'");
const RECORD_RETRY_MS = [2000, 5000, 10000, 30000];
const FILE_LOG_TIMEOUT_MS = 60000;
// After the timeout's SIGINT (POSIX), the child's time to roll its batch back before SIGTERM; then as long again before SIGKILL.
const FILE_LOG_GRACE_MS = 1000;
// A change sent once the sheet is stopping is refused, never answered and then left out of the last save: the page keeps
// it queued and sends it to the next start (CodeRabbit #895).
const STOPPING = 'the sheet is stopping: this change was not saved here; the page keeps it for the next start';
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const pad2 = (n) => String(n).padStart(2, '0');
// The sheet's open date in local time, as the frontmatter takes it and as a blank title reads (D3). Never the locale.
const openDateOf = (d) => ({ iso: `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`, title: `${d.getDate()} ${MONTHS[d.getMonth()]} ${d.getFullYear()}` });
// The command's first CREATED or ADDED row names the index it filed (`gma table-file` prints the index's row first).
const filedIndexOf = (out) => {
  const row = String(out || '').split(/\r?\n/).find((l) => /^(CREATED|ADDED)\t/.test(l));
  return row ? row.split('\t')[1] || null : null;
};
// A refusal that says the index already has its Table Log (a filing that wrote, then timed out): that index and log.
const alreadyFiledOf = (why) => {
  const m = /^(.+?\.md): already has a Table Log: (.+?\.md)\s*$/.exec(String(why || ''));
  return m ? { index: m[1], log: m[2] } : null;
};
const MAX_BODY = 2 * 1024 * 1024;
const MAX_ROLLS = 64;
const MAX_ACTIONS = 200;
// /api/stage/asif: the actions ▶ sends for one scene (its seed, a count per face, the put-up), and no other kind
const ASIF_TYPES = new Set(['sceneSeed', 'sceneCount', 'sceneUp']);
// the same budget as /api/actions: 59 counted faces send 61 actions (a seed, a count each, the put-up), and the live endpoint takes them
const ASIF_MAX = MAX_ACTIONS;
const PICTURE = /\.(jpe?g|png|webp|gif|svg|avif)$/i; // the same list as present.js
// A miss in a served folder is a plain 404, never a 404.html page the folder happens to hold.
const NO_PAGE = '.run-sheet-no-404-page';

const within = (child, parent) => child === parent || child.startsWith(parent.endsWith(path.sep) ? parent : parent + path.sep);

// The session indexes in the vault now, as a set; null when it cannot be read, so no index is ever taken as filed
// since the sheet opened on the strength of a scan that failed.
function indexesOf(listed, vaultPath, deps) {
  try { return new Set(listed(vaultPath, { deps }).map((x) => x.index).filter(Boolean)); } catch { return null; }
}

// The host:port names a request may carry: 127.0.0.1 and localhost always; with `lan`, this machine's network addresses
// and its own name (bare and .local) too, read on each request so a changed address still works. Origins are these
// with http:// in front.
function hostsFor(port, { lan = false, addresses = lanAddresses, hostname = () => os.hostname() } = {}) {
  const names = ['127.0.0.1', 'localhost'];
  if (lan) {
    names.push(...addresses());
    const h = String(hostname() || '').toLowerCase().replace(/\.$/, '');
    if (h) { const bare = h.replace(/\.local$/, ''); names.push(bare, `${bare}.local`); }
  }
  return new Set(names.map((n) => `${String(n).toLowerCase()}:${port}`));
}

function createTableServer({ vaultPath, session, party = [], stateFile, stateId: givenId, fileLog = null, threadsCmd = null, weaponsFile = null, lan = false, deps = {} } = {}) {
  const fs = deps.fs || nodeFs;
  const now = deps.now || (() => new Date());
  const log = deps.log || ((line) => console.error(line));
  const read = deps.readRunSheet || readRunSheet;
  const readFromRecord = deps.readRecord || readRecord;
  session = { ...session }; // its index is set here once the session is filed
  const opened = openDateOf(now()); // taken once: a night that runs past midnight keeps its date (D3)
  // `fileLog`: the command array (`table-log-new`, the index exists), or `{ cmd, takesTitle }` (`table-file`).
  const fileCmd = Array.isArray(fileLog) ? { cmd: fileLog, takesTitle: false }
    : fileLog && Array.isArray(fileLog.cmd) ? { cmd: fileLog.cmd, takesTitle: fileLog.takesTitle === true } : null;
  const index = deps.buildIndex || buildIndex;
  const vaultDeps = deps.vaultDeps;
  // A session not filed yet: the session indexes in the vault as the sheet opened. One prep files after this, in any
  // chapter, is tonight's, and the filing goes beside it (#894); one already there is never taken.
  const listed = deps.listSessions || listSessions;
  const indexesAtOpen = fileCmd && fileCmd.takesTitle && !session.index ? indexesOf(listed, vaultPath, vaultDeps) : null;
  const serverId = deps.serverId || crypto.randomUUID();
  const stateId = givenId || stateIdOf(session);
  const label = session.label;
  const file = stateFile || path.join(vaultPath, '_meta', 'table', `${stateId}.json`);
  const tableDir = path.dirname(file);
  const vaultRoot = path.resolve(vaultPath);
  const reduce = deps.reduce || RS.reduce;
  const buildPlayers = deps.forPlayers || forPlayers;
  // the dice's random source: crypto's, or a fixed one a test hands in (lib/dice takes it for tests only)
  const diceOpts = typeof deps.randomInt === 'function' ? { randomInt: deps.randomInt } : undefined;

  const clients = new Set();
  // The players' half: its own stream clients, the last good view, and the picture ids of the current
  // view and the one before it (a picture asked for just as the view changed still serves).
  const playersClients = new Set();
  const players = { view: null, json: null, pics: new Map(), before: new Map(), truths: new Map() };
  // the Map's sync (takeMapView): the GM's map's last view sent, and the players' copy's text it is checked against
  const mapSync = { note: null, view: null, json: null, file: null, mtime: 0, text: '' };
  const notices = [];
  let lastModel = null;
  let lastIndex = null;
  const connCache = new WeakMap(); // index -> its connections (#915)
  let closed = false;
  let recordRetry = null;
  let recordAttempt = 0;
  let keptBody = null;
  // The state last written to disk: a record retry renders this, never a newer state still in memory,
  // so the log is never ahead of the saved state.
  let lastWritten = null;
  let savedRev = null;
  const recordRetryMs = deps.recordRetryMs || RECORD_RETRY_MS;
  // What a page that connects now needs to know: is the state being saved, is the record being written.
  // `filing`: a filing of this session runs now (Task 11b, F3): the page says so and holds the title box until it ends.
  const status = { saving: 'ok', saveError: null, record: 'ok', recordError: null, players: 'ok', playersError: null, filing: false };
  const playersText = (error) => `The players' screen could not be updated: ${error}`;
  const statusNotices = () => [
    ...(status.saving === 'failing' ? [{ kind: 'save-failing', error: status.saveError }] : []),
    ...(status.record === 'failing' ? [{ kind: 'record-failing', error: status.recordError }] : []),
    ...(status.players === 'failing' ? [{ kind: 'players-failing', error: status.playersError, text: playersText(status.playersError) }] : []),
  ];

  function broadcast(event, data) {
    const chunk = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
    for (const res of clients) res.write(chunk);
  }

  // The players' view, rebuilt from the cached model and the newest state; sent to the players' stream only
  // when it changed. A build that throws keeps the last good view up and tells the GM (Review M4.2).
  function refreshPlayers() {
    if (closed) return;
    const pics = new Map();
    const truths = new Map();
    const picId = (p, unmasked = null) => {
      const id = crypto.createHash('sha256').update(`${serverId}\n${p}`).digest('hex').slice(0, 20);
      pics.set(id, p);
      // a disguise's true face the GM's Unmask put on the screen (#1016): the one Keeper picture this view may serve
      if (unmasked) truths.set(id, unmasked);
      return id;
    };
    let view;
    try {
      const model = lastModel || loadModel().model;
      const shown = shownMap();
      view = buildPlayers(model, store.get().state, { ...guardsOf(model), picId, map: shown ? shown.key : false });
    } catch (err) {
      const error = String((err && err.message) || err).split('\n')[0];
      if (status.players !== 'failing' || status.playersError !== error) {
        status.players = 'failing';
        status.playersError = error;
        log(`run sheet: the players' screen could not be updated (${error}); it keeps what it showed.`);
        broadcast('players-failed', { error, text: playersText(error) });
      }
      return;
    }
    if (status.players === 'failing') {
      status.players = 'ok';
      status.playersError = null;
      log("run sheet: the players' screen is updated again.");
      broadcast('players-ok', {});
    }
    // the map taken down: its last view is forgotten, so the next Show the players sends the GM's view afresh
    // (and so is one of another map: the GM put a different map up)
    const upNote = store.get().state.mapUp === true ? store.get().state.mapNote : null;
    if (upNote !== mapSync.note) Object.assign(mapSync, { note: upNote, json: null, view: null });
    const text = JSON.stringify(view);
    // the Unmask allowances belong to this build, kept or not: masked again with the same words and picture on screen, the
    // old allowance must not stay live (#1016)
    players.truths = truths;
    if (text === players.json) return;
    players.before = players.pics;
    players.pics = pics;
    players.view = view;
    players.json = text;
    for (const res of playersClients) res.write(`event: view\ndata: ${text}\n\n`);
  }

  // a picture path as the index resolves it (one vault-relative identity), or null: missing, left out, or an escape
  const pictureOf = (p) => (lastIndex ? lastIndex.picture(p) : null);
  const searchPics = new WeakMap(); // the vault's picture files, listed once per index
  // The Keeper's plates (keeper-pictures.js), worked out once per index and model (the maps the players may be shown
  // come from the model); never per request. No index yet: nothing is held, and no picture is served either way.
  const keeperCache = new WeakMap();
  function keeperOf(idx, model) {
    if (!idx) return null;
    const hit = keeperCache.get(idx);
    if (hit && hit.model === model) return hit.keeper;
    // the site's own settings decide what a players' map shows; unreadable, no map is shown (as read.js has it)
    let config = null;
    try { config = loadPublishConfig(vaultPath, {}, () => {}, { quietStops: true, deps: vaultDeps }); } catch { config = null; }
    // the publish list as the site reads it; one that does not read leaves no Wrap-Up known to publish
    let publishes = null;
    if (config) { try { publishes = wrapPublishes({ config, manifest: loadManifest(vaultPath, { warn: () => {} }) }); } catch { publishes = null; } }
    const keeper = keeperPictures({ notes: idx, shown: config && model ? model.showableMaps || [] : [], config, publishes,
      offered: model ? (model.showablePics || []).concat(Object.values(model.docNotes || {}).map((d) => d && d.portrait).filter(Boolean)) : [] });
    // the GM's never-show words (player_site.never_show), read with the same settings: the overlay refuses by them
    // and the campaign's picture (player_site.theme.campaign_image), for the players' screen with nothing up
    const cover = config && config.theme && typeof config.theme.campaign_image === 'string' ? config.theme.campaign_image : null;
    keeperCache.set(idx, { model, keeper, neverShow: config && Array.isArray(config.never_show) ? config.never_show : [], cover });
    return keeper;
  }
  const neverShowOf = (idx, model) => { if (!idx) return []; keeperOf(idx, model); const hit = keeperCache.get(idx); return (hit && hit.neverShow) || []; };
  const coverOf = (idx, model) => { if (!idx) return null; keeperOf(idx, model); const hit = keeperCache.get(idx); return (hit && hit.cover) || null; };
  // Every guard the players' view takes, in one place: the live screen, the Stage's preview (/api/stage/asif), the ⤢'s
  // question (/api/overlayable, /api/showable) and the record's judge all build from these, so none can miss one (the
  // preview once went without neverShow, and the GM's copy drew a caption the players' screen refused).
  const guardsOf = (model) => ({ withheldWords: model.withheldWords, campaign: model.campaign, keeper: keeperOf(lastIndex, model), picture: pictureOf, neverShow: neverShowOf(lastIndex, model), cover: coverOf(lastIndex, model) });
  // The model as the pages get it: its offered pictures less the Keeper's (Codex C1, PRENTICE I1), so neither `/` nor
  // the Stage offers a Show the players' screen would refuse. No Keeper set: nothing is offered (fail closed).
  function offerable(m, keeper) {
    const free = keeper ? (m.showablePics || []).filter((p) => !keeper.has(p) && !keeper.truth(p)) : [];
    for (const h of m.handouts || []) { if (h.pic && !free.includes(h.pic)) delete h.pic; else if (h.pic) h.pic = listedPath(h.pic); }
    // as the Stage sends them back: a root-level picture as `./x.png`, so a Show puts up that file, never the attachment
    m.showablePics = free.map(listedPath);
    return m;
  }
  const indexNow = () => {
    if (!lastIndex) lastIndex = index(vaultPath, { deps: vaultDeps });
    return lastIndex;
  };
  // A session not filed yet has no index and so no Table Log to read.
  const logOf = (idx) => (session.index ? tableLogOf(idx, session.index).log : null);
  // Filed, by the vault: the index is there and links its Table Log.
  const isFiled = (idx) => Boolean(session.index && idx.has(session.index) && logOf(idx));
  // `given`: an index built a moment ago (the filing's own), so the vault is not read twice (Task 11b, F3). The record
  // reader takes the same index, never building its own.
  const loadModel = (given = null) => {
    const idx = given || index(vaultPath, { deps: vaultDeps });
    const model = session.plan ? read(vaultPath, session.plan, { party, deps: vaultDeps }) : readFromRecord(vaultPath, session, { party, deps: vaultDeps, index: idx });
    // tonight's Table Log link, when it is refused (another session's log), is a prep note
    const tl = session.index ? tableLogOf(idx, session.index) : { log: null, warning: null };
    if (tl.warning && Array.isArray(model.warnings) && !model.warnings.some((w) => w.text === tl.warning.text)) model.warnings.push(tl.warning);
    lastIndex = idx;
    lastModel = model;
    // a read of its own is newer than the filing's: the page's next model is this one (CodeRabbit #895)
    if (!given) justRead = null;
    return { model, idx };
  };

  // The Table Log is filed on the first thing that happens at the table (#855): the first write with something in it.
  // A look (reading the Plan, opening beats) leaves no note, so it never puts the session in play. `fileLog` is the
  // command `gma table` hands over, so the note's shape stays the vault scripts'. Without it (the sheet started some
  // other way) there is no Table Log: the state is kept, nothing else written.
  // The command runs as a child (D9), so the server answers while it runs. `refused` is an exit 1 with an ERROR row:
  // the vault said no, so it is tried again on the GM's next action, never on the timer.
  // A filing over its time is stopped. On POSIX it gets SIGINT first, which Python raises as KeyboardInterrupt, so the
  // batch rolls back (vault_write.apply); SIGTERM ends Python with no rollback, so it is sent only if the child is still
  // alive a second later (Task 12, F4), and SIGKILL a second after that. The filing ends when the child does. Windows
  // has no SIGINT to send: kill() as before.
  const timeoutMs = deps.fileLogTimeoutMs || FILE_LOG_TIMEOUT_MS;
  const graceMs = deps.fileLogGraceMs || FILE_LOG_GRACE_MS;
  const runFileLog = deps.runFileLog || ((cmd) => new Promise((resolve) => {
    let child;
    try { child = spawn(cmd[0], cmd.slice(1), { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] }); } catch (err) {
      resolve({ ok: false, why: err.message });
      return;
    }
    let out = '';
    let errText = '';
    let ended = false;
    let late = null;
    const overTime = () => ({ ok: false, why: `it took over ${timeoutMs / 1000} s and was stopped`, out });
    const finish = (r) => { if (ended) return; ended = true; clearTimeout(timer); clearTimeout(late); resolve(r); };
    const timer = setTimeout(() => {
      if (process.platform === 'win32') {
        try { child.kill(); } catch { /* already gone */ }
        finish(overTime());
        return;
      }
      try { child.kill('SIGINT'); } catch { /* already gone */ }
      late = setTimeout(() => {
        try { child.kill('SIGTERM'); } catch { /* already gone */ }
        // a child that stays after SIGTERM too is killed a grace later; the filing still ends only on its exit, so no
        // retry starts and the lock is never let go while it can write the vault (CodeRabbit #895)
        late = setTimeout(() => { try { child.kill('SIGKILL'); } catch { /* already gone */ } }, graceMs);
      }, graceMs);
    }, timeoutMs);
    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stdout.on('data', (c) => { out += c; });
    child.stderr.on('data', (c) => { errText += c; });
    child.on('error', (err) => finish({ ok: false, why: err.message, out }));
    // stopped on the timeout: its exit ends the filing, even when something it started still holds its output open
    child.on('exit', () => { if (late !== null) finish(overTime()); });
    child.on('close', (code, signal) => {
      if (code === 0) { finish({ ok: true, out }); return; }
      // stopped on the timeout: said as that, whatever the child said as it rolled back
      if (late !== null) { finish(overTime()); return; }
      const errorRow = out.split(/\r?\n/).find((l) => l.startsWith('ERROR\t'));
      // a Python crash prints "Traceback (most recent call last):", after any warnings it gave first: the
      // traceback's last line says what went wrong (#932 review)
      const errLines = errText.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
      const lines = [...errLines, ...out.split(/\r?\n/).map((l) => l.trim()).filter(Boolean)];
      const crashed = errLines.some((l) => /^Traceback \(/.test(l));
      const said = errorRow ? errorRow.split('\t').slice(3).join('\t').trim() : crashed ? errLines[errLines.length - 1] : lines[0];
      finish({ ok: false, refused: code === 1 && Boolean(errorRow), why: said || (code === null ? `stopped by ${signal}` : `exit ${code}`), out });
    });
  }));

  // The vault's open threads (#919), from `threadsCmd` (gma's session-context --threads --json): asked once a night,
  // again on ?fresh=1; one run at a time. Never blocks the sheet: a failure is said in the section.
  // The server asks for them itself as it starts (spec 5.5: the Table Log's Threads in play tonight needs them whether or
  // not a page ever asks); until that first answer lands, the record is not written (`threadsWait`), so a write never
  // drops the thread lines an earlier run wrote. A failed answer ends the wait too: the record is then written without.
  const runThreads = deps.runThreads || runFileLog;
  const threadsBoundMs = timeoutMs + 2 * graceMs;
  let threads = null;
  let threadsRun = null;
  const threadsNow = (fresh) => {
    if (!Array.isArray(threadsCmd)) return Promise.resolve({ threads: null, why: 'no-cmd' });
    if (threads && !fresh) return Promise.resolve(threads);
    if (!threadsRun) {
      // bounded: the command only reads, so the answer need not wait for a child that outlives its kill (a stuck read on
      // a synced vault): past the filing's time limit and two graces it is "took too long", and the record goes on
      let bound = null;
      const tooLong = new Promise((resolve) => {
        bound = setTimeout(() => resolve({ ok: false, why: 'took too long' }), threadsBoundMs);
        if (bound.unref) bound.unref();
      });
      threadsRun = Promise.race([Promise.resolve().then(() => runThreads(threadsCmd)), tooLong]).finally(() => clearTimeout(bound)).then((r) => {
        if (!r || !r.ok) return { threads: null, why: (r && r.why) || 'the threads command failed' };
        try { return { threads: JSON.parse(r.out), at: now().toISOString() }; } catch { return { threads: null, why: 'the threads command did not print JSON' }; }
      }, (err) => ({ threads: null, why: String((err && err.message) || err) })).then((t) => {
        threadsRun = null;
        if (!t.threads) return t;
        // a read that lands after one failed, or that changed: the record is rewritten with it, not only on the next action
        const changed = !threads || JSON.stringify(threads.threads) !== JSON.stringify(t.threads);
        threads = t;
        if (changed && !threadsWait && !closed) writeRecord(lastWritten || store.get().state);
        return t;
      });
    }
    return threadsRun;
  };
  let threadsWait = Array.isArray(threadsCmd);
  // The threads as the page is sent them: each thread's words also as HTML (`html`), by present.js's one inline rendering
  // (cold drive D4: the page's own pass left a `**` split by a link as raw stars). The answer kept for the record is
  // never changed: its words stay as the vault has them.
  const threadsWithHtml = (t) => {
    if (!t || !t.threads || typeof t.threads !== 'object') return t;
    let idx;
    try { idx = indexNow(); } catch { return t; }
    const one = (x) => (x && typeof x === 'object' && typeof x.text === 'string' ? { ...x, html: toHtml(x.text, idx, { inline: true }) } : x);
    const list = (v) => (Array.isArray(v) ? v.map(one) : v);
    const th = t.threads;
    return { ...t, threads: { ...th, shared: list(th.shared), dormant: list(th.dormant),
      pcs: Array.isArray(th.pcs) ? th.pcs.map((pc) => (pc && typeof pc === 'object' ? { ...pc, threads: list(pc.threads) } : pc)) : th.pcs } };
  };
  let owedWrite = false;
  let owedReconcile = false;

  let filing = null; // the filing running now: one at a time
  // The command for this filing: a session not filed yet takes the title the GM typed, else the open date (D2, D3).
  function fileCommand() {
    if (!fileCmd.takesTitle) return fileCmd.cmd;
    const title = String(store.get().state.title || '').trim() || opened.title;
    const beside = filedSinceOpen();
    return [...fileCmd.cmd, `--title=${title}`, '--play-date', opened.iso, ...(beside ? ['--beside', beside] : [])];
  }
  // The index prep filed for tonight since the sheet opened, in whatever chapter it chose (#894): the session the vault
  // now picks to run, when it is new, has no Table Log and is not wrapped up. Null when there is none, or the vault
  // cannot be read (the filing then goes as before, and the same-chapter case is still caught by session-new).
  function filedSinceOpen() {
    if (!indexesAtOpen) return null;
    try {
      const now = pickSession(listed(vaultPath, { deps: vaultDeps })).session;
      return now && now.index && !indexesAtOpen.has(now.index) && !now.tableLog && !now.wrapUp ? now.index : null;
    } catch { return null; }
  }
  // Starts the filing in the background. Writes that land while it runs find `filing` set and are kept in the state;
  // the write after it ends renders them all.
  function startFiling() {
    if (filing || closed) return;
    const cmd = fileCommand();
    const p = (async () => {
      // `filing` is set before any of this runs: a runFileLog that throws at once must still clear it
      await null;
      let done;
      try { done = await runFileLog(cmd); } catch (err) { done = { ok: false, why: String((err && err.message) || err) }; }
      if (!done || typeof done !== 'object') done = { ok: false, why: 'the filing gave no answer' };
      if (filing === p) filing = null;
      refusedLast = false;
      try { filed(done); } catch (err) { refusedLast = Boolean(err && err.refused); recordFailed(err); }
      filingIs(false);
    })();
    filing = p;
    filingIs(true);
  }
  function filingIs(on) {
    if (status.filing === on) return;
    status.filing = on;
    broadcast('filing', { on });
  }
  // The model the filing's own read gave, for the page's next model, once and briefly: the page asks for it the moment
  // the filing is told, and a second read of the vault then is a second of waiting (Task 11b, F3).
  // The trade-off: a vault edit in the 5 s between the filing and the page's fetch is not seen until the next model;
  // the page asks within milliseconds, so the window is the fetch, and it saves a second read of the whole vault.
  let justRead = null;
  const FRESH_MS = 5000;
  // The last filing was refused (D5): the next tries wait for the save delay, so quick actions make one try, not one
  // each (D9: a refusal is retried on the GM's next action, through the usual write).
  let refusedLast = false;
  // The first thing at the table files the session at once: the state is saved now, not after the save delay, and the
  // filing starts from that save (the log is never ahead of the saved state). Later writes keep the delay.
  function fileSoon() {
    if (closed || filing || refusedLast || !fileCmd || logOf(indexNow())) return;
    store.flushNow();
  }
  // The filing ended: take the index from its first CREATED or ADDED row (never a re-list), check the vault links its
  // Table Log, and write the log from the newest saved state.
  function filed(done) {
    lastIndex = index(vaultPath, { deps: vaultDeps });
    justRead = null;
    if (fileCmd.takesTitle && !session.index) {
      let at = filedIndexOf(done.out);
      // a refusal "already has a Table Log" names a filing of this session that wrote: one that then failed here (a
      // timeout), or one an earlier server's child finished after a restart (Task 12, F5). That index is taken when it
      // is this session's number and links the log named, or every retry would be refused.
      const already = !done.ok && done.refused ? alreadyFiledOf(done.why) : null;
      const ours = already && lastIndex.has(already.index) && String((lastIndex.read(already.index).fm || {}).session_number) === String(session.number);
      if (!at && ours && tableLogOf(lastIndex, already.index).log === already.log) at = already.index;
      if (at && lastIndex.has(at)) {
        session.index = at;
        session.title = displayTitleOf(lastIndex.read(at).fm || {}, stemOf(at));
      }
    }
    const rel = logOf(lastIndex);
    // A command that wrote the note and then failed (a timeout, an exit after the write) has still filed it: the log
    // found is the log, or every retry would be refused with "already has a Table Log".
    if (!rel) {
      const err = new Error(done.ok ? 'it was filed, but the session does not link it' : `filing it failed: ${done.why}`);
      if (!done.ok && done.refused) err.refused = true;
      throw err;
    }
    log(`run sheet: filed the Table Log, ${rel}: the session is in play.`);
    try { const r = loadModel(lastIndex); justRead = { ...r, at: Date.now() }; } catch { /* the model re-reads on the next load */ }
    // only a session from the record: a Plan session is named by its Plan, and only a no-Plan state is adopted by it
    if (session.fromRecord) store.setServer({ filed: { index: session.index, at: now().toISOString() } });
    // the title the vault filed it under (a title it could not hold files under the date, D8)
    const filedTitle = fileCmd.takesTitle ? stemOf(session.index).replace(/^Session\s+\d+\s+-\s+/i, '') : session.title;
    broadcast('record-filed', { path: rel, index: session.index, title: filedTitle });
    writeRecord(lastWritten || store.get().state);
  }

  // What every Table Log write passes the writer: the links, the time now and the vault's grace time (spec 5.8: what is
  // put up counts once it has stayed up `vault.run_sheet.counts_after_seconds`). The setting is read each time, so a
  // change reaches the next write; unreadable settings give its default.
  // The players' view's own decision for each backdrop goes with it (players.js backdropJudge: a Keeper plate, an unpickable
  // or missing picture, a note with no picture are never counted as seen, and the own place only when drawn in its stead).
  function graceMsNow() {
    let seconds = null;
    try { seconds = runSheetSettings({ vaultPath: vaultRoot, deps: vaultDeps }).countsAfterSeconds; } catch { seconds = null; }
    return Number.isInteger(seconds) ? seconds * 1000 : SHOW.GRACE_MS;
  }
  function logOpts(idx, model, state) {
    // a judge that cannot be built never stops the write: without one, derive counts no backdrop (it errs safe)
    let backdropSeen;
    try { backdropSeen = backdropJudge(model, state, guardsOf(model)); } catch { backdropSeen = undefined; }
    // the campaign's threads as `/api/threads` last read them (spec 5.5: Threads in play tonight); none read yet, none passed
    const read = threads && threads.threads ? threads.threads : null;
    return { linkFor: linkFor(idx), resolve: (t) => idx.resolve(t), now: now().toISOString(), graceMs: graceMsNow(), backdropSeen, threads: read, ...(read ? {} : { threadsKept: threadsKeptOf(idx) }) };
  }
  // The Threads in play tonight lines the Table Log holds, for a write whose threads could not be read (a restart whose
  // read failed keeps what an earlier read wrote). Only with a threads command: without one there was never a read.
  function threadsKeptOf(idx) {
    if (!Array.isArray(threadsCmd)) return null;
    try {
      const rel = logOf(idx);
      if (!rel) return null;
      return readTableLog(fs.readFileSync(path.join(vaultRoot, ...rel.split('/')), 'utf8')).sections.get(THREADS_IN_PLAY) || null;
    } catch { return null; }
  }

  // No timers in the state (spec 5.8): the record is written when something happens. So that the last thing put up in a
  // night, with nothing after it, still reaches the Table Log, a write that leaves something on the players' screen short
  // of the grace time sets one re-write for when the first of them passes it. The next write, or the close, replaces it.
  let regrace = null;
  function regraceLater(state, graceMs) {
    if (regrace) { clearTimeout(regrace); regrace = null; }
    if (closed || !state) return;
    const wait = SHOW.nextGraceMs(state, now(), graceMs);
    if (wait === null) return;
    regrace = setTimeout(() => {
      regrace = null;
      if (closed) return;
      // The newest state is saved first: a picture the GM took down since the last save is still open in the saved one, and
      // would be credited time it was not up. A save that fails waits: its retry writes the record when it lands.
      if (store.flushNow() === 'failed') return;
      writeRecord(lastWritten || store.get().state);
    }, Math.ceil(wait) + 20);
    if (regrace.unref) regrace.unref();
  }

  // The Table Log, brought up to date from the state just written.
  function writeRecord(given) {
    if (closed) return;
    if (threadsWait) { owedWrite = true; return; }
    let state = given;
    try {
      const idx = indexNow();
      const rel = logOf(idx);
      const model = lastModel || loadModel().model;
      const opts = logOpts(idx, model, state);
      // a handout seen past grace is kept as seen (final review, Important 3): its Plan row may go later
      const ever = handedEverNext(model, state, opts);
      if (ever) { store.setServer({ handedEver: ever }); state = { ...state, handedEver: ever }; }
      regraceLater(state, opts.graceMs);
      if (!rel) {
        // nothing to write yet, or no way to file one: the state is kept. A filing running now writes it when it ends.
        if (!fileCmd || !worthFiling(tableLogBody(model, state, opts))) return;
        startFiling();
        return;
      }
      const logFile = path.join(vaultRoot, ...rel.split('/'));
      const text = fs.readFileSync(logFile, 'utf8');
      const body = tableLogBody(model, state, opts);
      const hash = bodyHash(body);
      const fileBody = recordBodyOf(text);
      if (bodyHash(fileBody) === hash) {
        if (store.get().state.recordHash !== hash) store.setServer({ recordHash: hash });
        recordOk();
        return;
      }
      const out = rewriteTableLog(text, body); // refuses a note that is not type: session-table-log
      if (needsBackup(text, store.get().state.recordHash) && keptBody !== bodyHash(fileBody)) {
        fs.mkdirSync(tableDir, { recursive: true });
        const stamp = stampOf(now());
        // not .md: a kept copy is never read as a second Table Log note by a vault scan
        let name = `${stateId}.table-log-${stamp}.txt`;
        for (let i = 2; fs.existsSync(path.join(tableDir, name)); i++) name = `${stateId}.table-log-${stamp}-${i}.txt`;
        fs.copyFileSync(logFile, path.join(tableDir, name));
        keptBody = bodyHash(fileBody);
        const keptRel = path.relative(vaultRoot, path.join(tableDir, name)).split(path.sep).join('/');
        notices.push({ kind: 'record-kept', path: keptRel });
        broadcast('record-kept', { path: keptRel });
      }
      const tmp = `${logFile}.tmp-${process.pid}`;
      fs.writeFileSync(tmp, out, 'utf8');
      fs.renameSync(tmp, logFile);
      store.setServer({ recordHash: hash });
      recordOk();
    } catch (err) { recordFailed(err); }
  }

  // Said once per distinct error. Retried on the timer, except a note that is not a Table Log (never written) and a
  // filing the vault refused (tried again on the GM's next action, D9).
  function recordFailed(err) {
    const error = String((err && err.message) || err).split('\n')[0];
    const notAgain = err && err.code === 'NOT_A_TABLE_LOG';
    const waits = err && err.refused;
    if (status.record !== 'failing' || status.recordError !== error) {
      status.record = 'failing';
      status.recordError = error;
      log(`run sheet: the Table Log could not be written (${error}); the state is kept${notAgain ? '' : waits ? ' and it is tried again on the next change' : ' and the write is tried again'}.`);
      broadcast('record-failed', { error });
    }
    if (waits && recordRetry) { clearTimeout(recordRetry); recordRetry = null; }
    if (notAgain || waits) return; // a note that is not a Table Log is never written; a refusal waits for the GM
    if (!recordRetry && !closed) {
      const wait = recordRetryMs[Math.min(recordAttempt, recordRetryMs.length - 1)];
      recordAttempt++;
      recordRetry = setTimeout(() => { recordRetry = null; writeRecord(lastWritten || store.get().state); }, wait);
      if (recordRetry.unref) recordRetry.unref();
    }
  }

  function recordOk() {
    recordAttempt = 0;
    if (recordRetry) { clearTimeout(recordRetry); recordRetry = null; }
    if (status.record === 'ok') return;
    status.record = 'ok';
    status.recordError = null;
    log('run sheet: the Table Log is written again.');
    broadcast('record-ok', {});
  }

  // Once, at start: a Table Log the loaded state already renders is adopted (a kill after the log
  // write, before its recordHash reached disk); a log that is the server's own last write but behind
  // the state is rewritten (a kill after the state write, before the log's). Anything else waits for
  // the next change, as before.
  function reconcile() {
    if (threadsWait) { owedReconcile = true; return; }
    const idx = indexNow();
    const rel = logOf(idx);
    // No log yet: a start after a filing that failed, with play already in the state, files it now (#855).
    if (!rel) { if (fileCmd) writeRecord(store.get().state); return; }
    const { model } = loadModel();
    const state = store.get().state;
    const text = fs.readFileSync(path.join(vaultRoot, ...rel.split('/')), 'utf8');
    const fileBody = recordBodyOf(text);
    const fileHash = bodyHash(fileBody);
    const ourBody = tableLogBody(model, state, logOpts(lastIndex || idx, model, state));
    const ours = bodyHash(ourBody);
    // An empty skeleton behind a state with content too: a first log write that failed before a stop.
    const behind = isEmptySkeleton(fileBody) && !isEmptySkeleton(ourBody);
    if (fileHash === ours || (state.recordHash && fileHash === state.recordHash) || behind) writeRecord(state);
  }

  // What the players' view draws over the panels, for the grace clocks (show.js visibleNotes): the overlay only when
  // players.js draws it (a withheld person with Unmask off is refused, and draws nothing), the Map only when its map may
  // go up. Judged on the state the action just made. Anything that fails leaves the default (drawn): the panels'
  // clocks wait, the safe side.
  function coversNow(s) {
    const out = {};
    try {
      if (s && s.overlay) {
        const model = lastModel || loadModel().model;
        out.overlay = backdropJudge(model, s, guardsOf(model))(null, { overlay: s.overlay }) === 'itself';
      }
    } catch { /* drawn, by default */ }
    try { if (s && s.mapUp === true) out.map = Boolean(shownMap(s)); } catch { /* drawn, by default */ }
    return out;
  }
  const reduceHere = (s, a, at, received) => reduce(s, a, at, received, { cover: coversNow });

  // Starts or stops the grace time's clocks on the held state, as one server step (never a page's action).
  function upClocks(step) {
    store.apply({ stateId, actions: [{ type: 'upClocks' }], reduce: (s, a, at) => {
      const t = JSON.parse(JSON.stringify(s));
      return step(t, at, coversNow(t)) ? t : s;
    } });
  }

  const store = createStore({
    file,
    stateId,
    fs,
    now,
    delayMs: deps.delayMs,
    retryMs: deps.retryMs,
    pid: deps.pid,
    held: deps.lockHeld,
    inCloud: deps.inCloud,
    fresh: () => RS.emptyState({ stateId, session: session.index, plan: session.plan }),
    upgrade: (state) => RS.upgrade(state, RS.emptyState({ stateId, session: session.index, plan: session.plan })),
    onSaved: (rev) => {
      savedRev = rev;
      if (status.saving === 'failing') {
        status.saving = 'ok';
        status.saveError = null;
        log('run sheet: the state is saved again.');
      }
      broadcast('saved', { rev });
    },
    onFailed: (rev, err) => {
      const error = String((err && err.message) || err).split('\n')[0];
      if (status.saving === 'failing' && status.saveError === error) return;
      status.saving = 'failing';
      status.saveError = error;
      log(`run sheet: the state could not be saved (${error}); it is tried again.`);
      broadcast('save-failed', { rev, error });
    },
    onWrite: (state) => { lastWritten = state; writeRecord(state); },
  });
  store.load(); // throws code LOCKED for a session another server holds, IN_CLOUD for a state iCloud took off the disk
  savedRev = store.get().rev; // every rev this server hands out is above it
  // the grace time's clocks run only while a server is up (spec 5.8): what is up restarts its clock now
  // a crash's open spans end at the old server's own last stamp (`aliveAt`), never a file's time a sync or an edit can move
  upClocks((s, at, cover) => SHOW.resumeUp(s, at, typeof s.aliveAt === 'string' ? s.aliveAt : null, cover));
  // A prep scene's copy follows its note where the GM never chose otherwise (#1097, stage-state.js followNotes): at the
  // start and on every model read, so a prep fix made after a look reaches the sheet with a reload, never a reset; the
  // players' screen is never changed by it
  function followNoteEdits(model) {
    if (!model || !Array.isArray(model.scenes)) return;
    const before = store.get().rev;
    const r = store.apply({ stateId, actions: [{ type: 'followNotes' }], reduce: (st) => STAGE.followNotes(st, model.scenes) });
    // every open page reads the changed scenes, as after another tab's action
    if (r && r.rev !== before) broadcast('state', { rev: r.rev, clientId: null });
  }
  try { followNoteEdits(loadModel().model); } catch { /* the model read fails again, and says so, on the page's own fetch */ }
  if (store.broken) {
    const rel = path.relative(vaultRoot, store.broken).split(path.sep).join('/');
    notices.push({ kind: 'state-broken', path: rel, text: `The saved state did not read; it is kept at ${rel} and the sheet starts fresh.` });
    log(`run sheet: the saved state did not read; it is kept at ${rel}.`);
  }

  // A session from the record, filed before a restart: the vault says so (Q1). The state's `filed` names the index when
  // the pick did not (it is used only when the vault has that index and it links its log), and is set again when the
  // state write after the filing was lost, so the page's title box knows.
  try {
    const saved = store.get().state.filed;
    if (session.fromRecord && !session.index && saved && typeof saved.index === 'string') {
      const idx = indexNow();
      if (idx.has(saved.index) && tableLogOf(idx, saved.index).log) {
        session.index = saved.index;
        session.title = displayTitleOf(idx.read(saved.index).fm || {}, stemOf(saved.index));
      }
    }
    if (session.fromRecord && isFiled(indexNow()) && !(saved && saved.index === session.index)) {
      store.setServer({ filed: { index: session.index, at: (saved && saved.at) || now().toISOString() } });
    }
  } catch (err) {
    log(`run sheet: could not check whether the session is filed (${String((err && err.message) || err).split('\n')[0]}).`);
  }

  // Temp files a crash left beside the Table Log are removed at start.
  try {
    const rel = logOf(indexNow());
    if (rel) {
      const logFile = path.join(vaultRoot, ...rel.split('/'));
      const dir = path.dirname(logFile);
      for (const n of fs.readdirSync(dir)) {
        if (n.startsWith(`${path.basename(logFile)}.tmp-`)) fs.rmSync(path.join(dir, n), { force: true });
      }
    }
  } catch (err) {
    log(`run sheet: could not tidy the Table Log's folder (${String(err.message).split('\n')[0]}).`);
  }
  try { reconcile(); } catch { /* the Plan or the log does not read: the first change tries again */ }
  // the threads, asked once as the night starts; the record waits for them (see threadsWait)
  const threadsLanded = threadsWait ? threadsNow(false).then(() => {
    threadsWait = false;
    if (closed) return;
    if (owedReconcile) { owedReconcile = false; try { reconcile(); } catch { /* as at start */ } }
    if (owedWrite) { owedWrite = false; writeRecord(lastWritten || store.get().state); }
  }) : Promise.resolve();

  // --- answers ---------------------------------------------------------------------------------
  const json = (res, status, obj) => {
    const body = JSON.stringify(obj);
    res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': Buffer.byteLength(body), 'Cache-Control': 'no-store' });
    res.end(body);
  };
  const plain = (res, status, text, extra = {}) => {
    res.writeHead(status, { 'Content-Type': 'text/plain; charset=utf-8', 'Content-Length': Buffer.byteLength(text), ...extra });
    res.end(text);
  };
  const sendFile = (res, text, type) => {
    res.writeHead(200, { 'Content-Type': type, 'Content-Length': Buffer.byteLength(text), 'Cache-Control': 'no-store' });
    res.end(text);
  };
  // The model, for a to-hit route: null (and a 404 sent) on a vault that is not GURPS.
  function tohitModel(res, what = 'the to-hit calculator') {
    const m = lastModel || loadModel().model;
    if (systemFor(m.system).id === 'gurps-4e') return m;
    json(res, 404, { error: `${what} is for GURPS` });
    return null;
  }
  // The GURPS weapon list (#917), read from its one copy when it changed (weapons.js)
  const weapons = weaponSource(weaponsFileOf(weaponsFile), fs);
  const webFiles = serve.handler(WEB_DIR, { notFound: NO_PAGE });
  const playersFiles = serve.handler(PLAYERS_DIR, { notFound: NO_PAGE });

  // A picture by its id, for an id in the current or the previous view only. Inside the vault once links
  // are followed, a picture's extension, a file: else 404 with the fixed body, the reason on the terminal.
  function playersPicture(res, id) {
    const notFound = (why) => {
      if (why) log(`run sheet: a players' picture was not served (${why}).`);
      plain(res, 404, 'Not found');
    };
    const rel = players.pics.get(id) || players.before.get(id);
    if (!rel) { notFound(null); return; }
    if (!PICTURE.test(rel) || rel.includes('\0') || rel.includes('\\')) { notFound(`${rel} is not a picture`); return; }
    // a Keeper plate or a `_meta` picture is never served to the players, whatever id it was given
    // the file by its one identity first, as the index resolves it (./ and .. folded, it must exist)
    // an id names an identity, so it is opened exactly (`pictureAt`), never by name: a root `plate.png` is that file
    const canon = lastIndex && typeof lastIndex.pictureAt === 'function' ? lastIndex.pictureAt(rel) : null;
    const keeper = keeperOf(lastIndex, lastModel);
    // no index read yet means no Keeper set: refuse every picture until there is one (fail closed, on purpose)
    // the one exception (#1016): a disguise's true face the current view shows because the GM unmasked it. It lifts that
    // note's own hold alone: a picture any other Keeper note or map holds too stays refused, and a true face nobody has
    // unmasked in the current view is refused at once (a view later, the id of a masked-again face does not serve)
    const lift = players.truths.get(id) || null;
    const held = keeper ? keeper.has(canon) || keeper.truth(canon) : true;
    const liftable = lift !== null && keeper.why(canon).every((n) => n === lift);
    if (!canon || !keeper || (held && !liftable) || !pickable(canon)) { notFound(`${rel} is the Keeper's`); return; }
    let data;
    try {
      // the same identity the index gave (the real path, as the disk spells it), checked again at the moment of serving
      const root = fs.realpathSync.native(vaultRoot);
      const real = fs.realpathSync.native(path.resolve(vaultRoot, ...canon.split('/')));
      if (!within(real, root)) { notFound(`${rel} leads outside the vault`); return; }
      if (path.relative(root, real).split(path.sep).join('/') !== canon) { notFound(`${rel} is no longer the picture it was`); return; }
      if (!fs.statSync(real).isFile()) { notFound(`${rel} is not a file`); return; }
      data = fs.readFileSync(real);
    } catch (err) { notFound(`${rel}: ${(err && err.code) || String((err && err.message) || err).split('\n')[0]}`); return; }
    res.writeHead(200, { 'Content-Type': PICTURE_TYPES[path.extname(canon).toLowerCase()] || 'application/octet-stream', 'Content-Length': data.length, 'Cache-Control': 'no-store' });
    res.end(data);
  }
  const vaultFiles = serve.handler(vaultRoot, { notFound: NO_PAGE });
  // The interactive maps the GM's page lists (map-file.js serves them): the Stage's Maps group and the campaign maps (the
  // maps whose `map_of` is the Campaign Overview: Map mode), from the model, so a map note added mid-session is there on
  // a reload. Never a path a request names: a map is asked for by its note.
  function mapEntries(model = lastModel || loadModel().model) {
    const out = [];
    for (const g of Object.values((model && model.mapGroups) || {})) out.push(...[].concat(g.place, g.plan, g.up));
    out.push(...((model && model.campaignMaps) || []));
    return out.filter((e) => e && typeof e.note === 'string');
  }
  const entryOf = (note) => (typeof note === 'string' ? mapEntries().find((e) => e.note === note) || null : null);
  // The map up on the players' screen (Show the players: the state's mapNote), as { note, key, players, gm }: its player
  // half's page and its GM half's (only to refuse it), or null. Only a map with a player half the players may be shown
  // (the Maps group's `show`, as a picture's ⤢ has it) and a player page that is not the GM's own file: a GM-only map, a
  // GM half, or a page the vault has lost is never up.
  function shownMap(st = store.get().state) {
    try {
      if (!st || st.mapUp !== true) return null;
      const e = entryOf(st.mapNote);
      if (!e || !e.player || !e.show || !e.shown || !e.shown.page) return null;
      const real = mapFileOf(vaultRoot, e.shown.page, fs);
      if (!real) return null;
      // never any map's GM page (its own, or another map's GM half or GM-only map), by another name or a link: every GM
      // page any map note names (read.js gmMapPages, whatever the Stage lists), and every listed entry's GM page
      const model = lastModel || loadModel().model;
      const gmPages = [...((model && model.gmMapPages) || [])];
      for (const x of mapEntries()) gmPages.push(x.page && x.page.gm, !x.player && x.page ? x.page.player : null);
      if (gmPages.filter(Boolean).some((g) => mapFileOf(vaultRoot, g, fs) === real)) return null;
      const key = crypto.createHash('sha256').update(`${serverId}\nmap\n${e.note}\n${e.shown.page}`).digest('hex').slice(0, 12);
      return { note: e.note, key, players: e.shown.page, gm: (e.page && e.page.gm) || null };
    } catch { return null; }
  }
  // The GM's map's view while the players' map is up (stage-map.js sends it as it moves): kept in memory, never in the
  // state or the log, and sent to the players' stream as `map`. A view inside a system the players' copy never names (one
  // on the GM's copy alone) is not sent at all: the players' map stays where it was, and the name never reaches them.
  function playersNames(m, name) {
    const real = m ? mapFileOf(vaultRoot, m.players, fs) : null;
    if (!real) return false;
    // the player page the GM's own file: nothing is the players' to see, so nothing syncs (review r4)
    if (m.gm && mapFileOf(vaultRoot, m.gm, fs) === real) return false;
    const mtime = fs.statSync(real).mtimeMs;
    if (mapSync.file !== real || mapSync.mtime !== mtime) Object.assign(mapSync, { file: real, mtime, text: fs.readFileSync(real, 'utf8') });
    return namesWhole(mapSync.text, name);
  }
  // a view the players' copy can show: its system, and a pick's name, are named by their copy
  function viewPasses(m, view) {
    if (!view || (view.mode === 'system' && !view.current)) return false;
    if (view.current && !playersNames(m, view.current)) return false;
    // a pick the players' copy has no name for (a GM-only place, ship or lane): the whole view waits, so neither its name
    // nor the camera on it reaches them; their map and panel stay as they were
    if (view.pick && view.pick.name && !playersNames(m, view.pick.name)) return false;
    return true;
  }
  // the last view kept, if the players' copy still names what it shows (the GM can change the file while it is up); one
  // it no longer passes is dropped, so a screen that joins is never sent a system or place the file has lost
  function replayView() {
    if (!mapSync.json || store.get().state.mapUp !== true) return null;
    const m = shownMap();
    let ok = false;
    try { ok = Boolean(m) && viewPasses(m, mapSync.view); } catch { ok = false; }
    // a view the players' copy no longer passes is not sent, but kept: the file put back, the next screen gets it again
    // (CodeRabbit round 3)
    if (!ok) return null;
    return mapSync.json;
  }
  function takeMapView(v) {
    const m = shownMap();
    if (!m) return false;
    const view = cleanView(v);
    if (!viewPasses(m, view)) return false;
    const text = JSON.stringify(view);
    if (text === mapSync.json) return true;
    mapSync.view = view;
    mapSync.json = text;
    for (const r of playersClients) r.write(`event: map\ndata: ${text}\n\n`);
    return true;
  }
  // An interactive map's page: `rel` (a page the model lists, never a path the request names) as an .html file inside the
  // vault, with the map's own CSP; anything else, or a file gone between the check and the read, is not found.
  function sendPage(res, rel) {
    const real = rel ? mapFileOf(vaultRoot, rel, fs) : null;
    let data = null;
    try { data = real ? fs.readFileSync(real) : null; } catch { data = null; }
    if (!data) {
      if (rel) log(`run sheet: the map ${rel} was not served (not an .html file inside the vault).`);
      plain(res, 404, 'Not found');
      return;
    }
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Content-Length': data.length, 'Cache-Control': 'no-store', 'Content-Security-Policy': CSP_MAP });
    res.end(data);
  }
  const sessionInfo = (idx) => ({ label, index: session.index, plan: session.plan, title: session.title, number: session.number, fromRecord: Boolean(session.fromRecord), filed: isFiled(idx), openTitle: opened.title });

  function readBody(req, done) {
    const chunks = [];
    let size = 0;
    let tooBig = false;
    req.on('data', (c) => {
      size += c.length;
      if (size > MAX_BODY) tooBig = true;
      else chunks.push(c);
    });
    req.on('end', () => done(tooBig, Buffer.concat(chunks).toString('utf8')));
  }

  // A JSON body for a POST: 415 for another type, 413 over 2 MB, 400 for text that is not JSON.
  function withJson(req, res, then) {
    if (!/^application\/json\s*(;|$)/i.test(String(req.headers['content-type'] || ''))) {
      req.resume();
      json(res, 415, { error: 'the body must be JSON' });
      return;
    }
    readBody(req, (tooBig, text) => {
      if (tooBig) { json(res, 413, { error: 'the body is over 2 MB' }); return; }
      let msg;
      try { msg = JSON.parse(text); } catch { json(res, 400, { error: 'the body is not JSON' }); return; }
      then(msg);
    });
  }

  // A run sheet setting written to the vault: an older site tool stops a player build on a key it does not know under
  // `vault`, so only a vault with a site is held, and the answer is sent here (true: nothing is to be written).
  // A vault on the old settings layout (siteFileNamedBy gives null) is not gated: applyChanges refuses it outright (OLD_FILE_STOP), so nothing is written there either.
  function siteToolStops(res) {
    const site = siteFileNamedBy(vaultRoot);
    if (!site || !fs.existsSync(site.dir)) return false;
    let old;
    try { old = siteToolOlderThan(site.dir, SITE_TOOL_FROM, deps.pinCheck ? { pinCheck: deps.pinCheck } : {}); } catch (err) {
      json(res, 409, { error: `the site's publish tool version could not be checked (${String((err && err.message) || err).split('\n')[0].trim()}): nothing was written; try again, or update the site first (gma update)` });
      return true;
    }
    if (old) {
      json(res, 409, { error: `the site's publish tool (${old.shown}) is older than ${SITE_TOOL_FROM} and would stop on this setting: update the site first (gma update)` });
      return true;
    }
    return false;
  }

  // A run sheet switch's route: { on: true | false } written to the vault setting `name`, answered with the model's
  // `key` read again, and every open page told by the event `event`.
  function switchRoute(routePath, name, event, key) {
    return {
      method: 'POST',
      path: routePath,
      handle: (req, res) => {
        withJson(req, res, (msg) => {
          if (!msg || typeof msg.on !== 'boolean') { json(res, 400, { error: 'the body needs { on: true | false }' }); return; }
          if (siteToolStops(res)) return;
          try { applyChanges(vaultRoot, [{ op: 'set', name, value: msg.on }]); } catch (err) {
            json(res, 400, { error: (err && err.refusals && err.refusals.join('\n')) || String((err && err.message) || err).split('\n')[0] });
            return;
          }
          let model;
          try { ({ model } = loadModel()); } catch {
            json(res, 200, { on: msg.on, note: 'saved, but the sheet could not be re-read' });
            // the vault holds the new value, so every other window draws it too (#937 review)
            broadcast(event, { on: msg.on });
            return;
          }
          json(res, 200, { on: model[key] });
          broadcast(event, { on: model[key] });
        });
      },
    };
  }

  // The players' door (#994): off at every start, and never kept by a setting, so the sheet is not on the network unless the GM
  // turned it on this time. 47900 is asked first, so a bookmark on a phone keeps working; a busy port takes a free one.
  const playersDoor = createPlayersDoor({ innerPort: () => { const a = server.address(); return a && typeof a === 'object' ? a.port : 0; }, port: deps.playersDoorPort === undefined ? 47900 : deps.playersDoorPort });
  // `rev` counts every door change, so a page can tell a late answer from a newer one and keep the newest.
  let doorRev = 0;
  const doorState = () => ({ on: playersDoor.isOn(), port: playersDoor.port(), urls: playersDoor.urls(), serverId, rev: doorRev });

  const ROUTES = [
    // the run sheet (the Stage); `/stage` stays an alias, so links and tests that open it still do
    { method: 'GET', path: '/', handle: (req, res) => webFiles({ method: 'GET', url: '/stage.html' }, res) },
    { method: 'GET', path: '/stage', handle: (req, res) => webFiles({ method: 'GET', url: '/stage.html' }, res) },
    { method: 'GET', prefix: '/web/', handle: (req, res, u) => webFiles({ method: 'GET', url: u.raw.slice('/web'.length) }, res) },
    // The GURPS to-hit calculator (Task 24, D7): the site's own script as it is, its styles with the narrow copy, and
    // the data blocks, a PC's from the sheet or a typed skill's. GURPS vaults only; never sent to the players' screen.
    { method: 'GET', path: '/tohit/gurps-tohit.js', handle: (req, res) => sendFile(res, nodeFs.readFileSync(TOHIT_JS, 'utf8'), 'text/javascript; charset=utf-8') },
    { method: 'GET', path: '/cx/connections.js', handle: (req, res) => sendFile(res, nodeFs.readFileSync(CX_JS, 'utf8'), 'text/javascript; charset=utf-8') },
    { method: 'GET', path: '/cx/connections.css', handle: (req, res) => sendFile(res, connectionsCss(), 'text/css; charset=utf-8') },
    { method: 'GET', path: '/tohit/tohit.css', handle: (req, res) => sendFile(res, servedCss(nodeFs.readFileSync(TOHIT_CSS, 'utf8')), 'text/css; charset=utf-8') },
    {
      method: 'GET',
      path: '/api/tohit',
      handle: (req, res, u) => {
        const m = tohitModel(res);
        if (!m) return;
        const idx = index(vaultPath, { deps: vaultDeps });
        const pc = u.query.get('pc');
        // one PC's block, by its note: only a PC of tonight's party
        if (pc !== null) {
          const p = (m.pcs || []).find((x) => x.note === pc);
          const data = p ? pcTohit(idx, p.note, { campaignId: slugify(m.campaign || 'campaign'), pcSlug: pcLiveKey(idx.read(p.note).fm, stemName(p.note)) }) : null;
          if (!data) { json(res, 404, { error: 'no attack on that sheet' }); return; }
          json(res, 200, { data });
          return;
        }
        json(res, 200, { pcs: (m.pcs || []).filter((p) => pcTohit(idx, p.note)).map((p) => ({ note: p.note, name: p.name })) });
      },
    },
    {
      method: 'POST',
      path: '/api/tohit/typed',
      handle: (req, res) => {
        if (!tohitModel(res)) { req.resume(); return; }
        withJson(req, res, (msg) => {
          let data;
          try { data = typedTohit(msg || {}); } catch (err) { json(res, 400, { error: String(err.message).split('\n')[0] }); return; }
          json(res, 200, { data });
        });
      },
    },
    // The weapon search (#917): the GURPS weapon list, and with `note` the levels that foe's stat block gives for their
    // skills, or for a weapon's own name ({ skill, weapon }). GURPS vaults only; never sent to the players' screen. A
    // list that is not installed is said, not a fault.
    {
      method: 'GET',
      path: '/api/weapons',
      handle: (req, res, u) => {
        if (!tohitModel(res, 'the weapon list')) return;
        const got = weapons();
        const note = u.query.get('note');
        let levels = { skill: {}, weapon: {} };
        if (note && got.weapons.length) {
          const idx = indexNow();
          if (idx.has(note)) levels = levelsIn(systemFor('gurps-4e').readFoe({ notePath: note, index: idx }).stats, got.weapons);
        }
        json(res, 200, { weapons: got.weapons, levels, ...(got.why ? { why: got.why } : {}) });
      },
    },
    // the campaign maps (Map mode's button and picker), interactive first: each by its note, never a page's path
    {
      method: 'GET',
      path: '/api/map',
      handle: (req, res) => {
        const model = lastModel || loadModel().model;
        const maps = ((model && model.campaignMaps) || []).map((e) => ({ note: e.note, title: e.title, interactive: Boolean(e.interactive) }));
        json(res, 200, { maps });
      },
    },
    // a map's "Open note" link (obsidian://open?...&file=Locations/X, a vault path without .md): the note it names, as the
    // GM page's notes are keyed ({ path }), or 404 when the vault has no such note (GM only: outside /api/players/)
    {
      method: 'GET',
      path: '/api/note/find',
      handle: (req, res, u) => {
        const f = String(u.query.get('file') || '').trim().replace(/\\/g, '/').replace(/^\/+/, '');
        const idx = indexNow();
        let p = null;
        if (f) {
          for (const c of [f, `${f}.md`]) if (!p && idx.has(c)) p = c;
          if (!p) { try { p = idx.resolve(f.replace(/\.md$/i, '')) || idx.resolve(f.replace(/\.md$/i, '').split('/').pop()) || null; } catch { p = null; } }
        }
        if (p && idx.has(p)) json(res, 200, { path: p });
        else json(res, 404, { error: 'no such note' });
      },
    },
    // an interactive map, opened on the GM page (Map mode: a campaign map, or one from the Stage's Maps group), GM only
    // (outside /players/): by its map note and half, never a path the request names; only a page the model lists for that
    // half of that note
    {
      method: 'GET',
      path: '/map/page',
      handle: (req, res, u) => {
        const e = entryOf(u.query.get('note'));
        const half = u.query.get('half') === 'gm' ? 'gm' : 'player';
        sendPage(res, e && e.page ? e.page[half] || null : null);
      },
    },
    // the GM's map's view, for the players' map to follow while it is up (GM only: outside /api/players/)
    { method: 'POST', path: '/api/map/view', handle: (req, res) => withJson(req, res, (msg) => json(res, 200, { sent: takeMapView(msg && msg.view) })) },
    { method: 'GET', path: '/api/hello', handle: (req, res) => json(res, 200, { app: 'run-sheet', session: label, serverId, pid: process.pid }) },
    {
      method: 'GET',
      path: '/api/model',
      handle: (req, res) => {
        let model;
        let idx;
        if (justRead && Date.now() - justRead.at < FRESH_MS) ({ model, idx } = justRead);
        else {
          try { ({ model, idx } = loadModel()); } catch (err) {
            json(res, 500, { error: String(err.message).split('\n')[0] });
            return;
          }
        }
        justRead = null;
        try { followNoteEdits(model); } catch (err) { log(`run sheet: a scene could not follow its note (${String((err && err.message) || err).split('\n')[0]}).`); }
        refreshPlayers();
        json(res, 200, { model: offerable(present(model, { index: idx }), keeperOf(idx, model)), session: sessionInfo(idx), stateId, tableLog: logOf(idx), tableLogOnFirst: !!fileCmd, serverId, notices: [...notices, ...statusNotices()] });
      },
    },
    {
      method: 'GET',
      path: '/api/note',
      handle: (req, res, u) => {
        const p = u.query.get('path');
        const idx = indexNow();
        if (!p || !idx.has(p)) { json(res, 404, { error: 'no such note' }); return; }
        const { fm, body } = idx.read(p);
        const name = idx.nameOf(p) || stemName(p);
        // its connections, as the player site's entity page groups them (#915), the GM's whole view; built once an index
        let connections = null;
        let connectionsMarkup = '';
        try {
          if (!connCache.has(idx)) connCache.set(idx, connectionsOf(idx));
          connections = connCache.get(idx)(p);
          if (connections) connectionsMarkup = connectionsHtml(connections, layoutOf((readSettings({ vaultPath: vaultRoot, deps: vaultDeps }) || {}).values));
        } catch (err) { log(`run sheet: connections for ${p} could not be worked out (${String(err.message).split('\n')[0]})`); }
        // a person's own `location` field, read-only, as the note says it (it can be stale): "the note says: last at X"
        let location = null;
        if (['npc', 'pc', 'person', 'creature'].includes(String(fm.type || '').toLowerCase())) {
          const raw = Array.isArray(fm.location) ? fm.location[0] : fm.location;
          const said = raw == null ? '' : String(raw).trim();
          const target = ((/\[\[([^\]|#]+)/.exec(said) || [])[1] || said).trim();
          if (target) {
            let at = null;
            try { at = idx.resolve(target) || null; } catch { at = null; }
            location = { path: at, name: at ? (idx.nameOf(at) || stemName(at)) : target };
          }
        }
        json(res, 200, { path: p, name, type: String(fm.type || ''), portrait: idx.portrait(p), withheld: isWithheld(fm), keeper: keeperNote(fm, p), html: toHtml(body, idx), connections, connectionsHtml: connectionsMarkup, location });
      },
    },
    {
      method: 'GET',
      path: '/api/search',
      handle: (req, res, u) => {
        const idx = indexNow();
        if (!searchPics.has(idx)) searchPics.set(idx, pictureFiles(vaultPath));
        json(res, 200, { hits: searchVault(idx, searchPics.get(idx), u.query.get('q') || '', { keeper: keeperOf(idx, lastModel) }) });
      },
    },
    {
      // Whether the players' view would put this note or picture up (a person, a place, a map, a handout, a picked
      // picture): players.js's own person() and backdrop(), so a Show button never claims what the players won't see.
      method: 'GET',
      path: '/api/showable',
      handle: (req, res, u) => {
        const p = u.query.get('path') || '';
        let seen = null;
        try {
          const model = lastModel || loadModel().model;
          buildPlayers(model, store.get().state, { ...guardsOf(model), picId: () => 'x', expose: (x) => { seen = x; } });
        } catch (err) { json(res, 200, { ok: false, why: 'the players\' view could not be worked out' }); return; }
        const ok = Boolean(seen && p && (seen.person(p) || seen.backdrop(p)));
        json(res, 200, ok ? { ok: true, why: '' } : { ok: false, why: 'the players\' screen would not show this' });
      },
    },
    {
      // Whether Show over everything would put this picture up (the overlay, `pic` and/or `note`), and why not: players.js's
      // own overlayOf, so a ⤢ is never offered for a picture the players' screen would refuse.
      method: 'GET',
      path: '/api/overlayable',
      handle: (req, res, u) => {
        const o = { pic: u.query.get('pic') || null, note: u.query.get('note') || null };
        let seen = null;
        try {
          const model = lastModel || loadModel().model;
          buildPlayers(model, store.get().state, { ...guardsOf(model), picId: () => 'x', expose: (x) => { seen = x; } });
        } catch (err) { json(res, 200, { ok: false, why: 'the players\' view could not be worked out' }); return; }
        let r = { ok: false, why: 'the players\' view could not be worked out' };
        try { if (seen && typeof seen.overlay === 'function') r = seen.overlay(o); } catch { /* refused */ }
        json(res, 200, r.ok ? { ok: true, why: '' } : { ok: false, why: String(r.why || '') });
      },
    },
    {
      method: 'GET',
      prefix: '/vault/',
      handle: (req, res, u) => {
        // The same string the file handler resolves: the path alone, without `?` or `#`, decoded.
        const rest = u.raw.slice('/vault'.length);
        let decoded;
        try { decoded = decodeURIComponent(rest); } catch { plain(res, 400, 'Bad request'); return; }
        if (decoded.includes('\0') || decoded.includes('\\')) { plain(res, 403, 'Forbidden'); return; }
        if (decoded.endsWith('/') || !PICTURE.test(decoded)) { plain(res, 404, 'Not found'); return; }
        const resolved = path.resolve(vaultRoot, `.${decoded}`);
        if (!within(resolved, vaultRoot)) { plain(res, 403, 'Forbidden'); return; }
        let isDir = false;
        try { isDir = fs.statSync(resolved).isDirectory(); } catch { /* a miss: the handler says so */ }
        if (isDir) { plain(res, 404, 'Not found'); return; }
        vaultFiles({ method: 'GET', url: rest }, res);
      },
    },
    { method: 'GET', path: '/api/state', handle: (req, res) => { const { state, rev } = store.get(); json(res, 200, { state, rev, stateId, serverId, label }); } },
    {
      method: 'PUT',
      path: '/api/state',
      handle: (req, res) => {
        if (!/^application\/json\s*(;|$)/i.test(String(req.headers['content-type'] || ''))) {
          req.resume();
          json(res, 415, { error: 'the body must be JSON' });
          return;
        }
        readBody(req, (tooBig, text) => {
          if (tooBig) { json(res, 413, { error: 'the body is over 2 MB' }); return; }
          let msg;
          try { msg = JSON.parse(text); } catch { json(res, 400, { error: 'the body is not JSON' }); return; }
          if (!msg || typeof msg !== 'object' || !msg.state || typeof msg.state !== 'object' || Array.isArray(msg.state)) {
            json(res, 400, { error: 'the body needs { stateId, base, state }' });
            return;
          }
          // A page built on another server's revisions (this one restarted) is stale whatever its base
          // says: two unclean restarts can hand out the same rev numbers.
          if (msg.serverId !== undefined && msg.serverId !== serverId && msg.stateId === stateId) {
            json(res, 409, { reason: 'stale', stateId, rev: store.get().rev, label });
            return;
          }
          if (closing) { json(res, 503, { error: STOPPING }); return; }
          let r;
          try { r = store.put({ stateId: msg.stateId, base: msg.base, state: msg.state }); } catch (err) {
            json(res, 400, { error: String((err && err.message) || err).split('\n')[0] });
            return;
          }
          if (r.conflict) { json(res, 409, { reason: r.conflict, stateId, rev: r.rev, label }); return; }
          json(res, 200, { rev: r.rev });
          broadcast('state', { rev: r.rev, clientId: typeof msg.clientId === 'string' ? msg.clientId : null });
          refreshPlayers();
          fileSoon();
        });
      },
    },
    {
      method: 'POST',
      path: '/api/roll',
      handle: (req, res) => {
        withJson(req, res, (msg) => {
          if (!msg || !Array.isArray(msg.rolls) || msg.rolls.length > MAX_ROLLS) { json(res, 400, { error: `the body needs { rolls: [...] }, each { sides, mod }, { against: N }, { d100: { target } } or { damage: "2d+1" }, at most ${MAX_ROLLS}` }); return; }
          let results;
          try { results = dice.rollSpecs(msg.rolls, diceOpts); } catch (err) { json(res, 400, { error: String(err.message).split('\n')[0] }); return; }
          json(res, 200, { results });
        });
      },
    },
    {
      method: 'POST',
      path: '/api/actions',
      handle: (req, res) => {
        withJson(req, res, (msg) => {
          if (closing) { json(res, 503, { error: STOPPING }); return; }
          if (!msg || !Array.isArray(msg.actions) || msg.actions.length > MAX_ACTIONS) { json(res, 400, { error: `the body needs { stateId, base, actions }, at most ${MAX_ACTIONS} actions` }); return; }
          // a page still on the server before a restart: nothing lands until it has caught up with this one, so what the
          // old server answered but never saved goes again ahead of anything newer, in the order it was made
          if (typeof msg.serverId === 'string' && msg.serverId !== serverId && msg.stateId === stateId) {
            json(res, 409, { reason: 'stale', stateId, rev: store.get().rev, label, serverId });
            return;
          }
          const before = store.get().rev;
          let r;
          // a throw outside any one action (Review L6): a 400, which the page drops and names, never re-sends
          // a delete is judged by the vault's grace time, never the page's (a stale page has none, a tampered one any): the
          // record counts a scene as played by this same setting (Task 7 fix round 2)
          const graceMs = msg.actions.some((a) => a && a.type === 'sceneDelete') ? graceMsNow() : null;
          const actions = graceMs === null ? msg.actions : msg.actions.map((a) => (a && a.type === 'sceneDelete' ? { ...a, graceMs } : a));
          try { r = store.apply({ stateId: msg.stateId, actions, reduce: reduceHere }); } catch (err) {
            const error = String((err && err.message) || err).split('\n')[0];
            log(`run sheet: ${msg.actions.length} action(s) could not be applied (${error}).`);
            json(res, 400, { error });
            return;
          }
          if (r.conflict) { json(res, 409, { reason: r.conflict, stateId, rev: r.rev, label }); return; }
          for (const x of r.rejected) log(`run sheet: an action could not be applied (${x.type}: ${x.error}).`);
          // a scene taken down follows its note again (#1097), by the model last read: a change prep made while it was up
          // (someone now hidden) is in its copy before it can go up again
          if (lastModel && msg.actions.some((a) => a && a.type === 'sceneDown')) {
            try { followNoteEdits(lastModel); } catch (err) { log(`run sheet: a scene could not follow its note (${String((err && err.message) || err).split('\n')[0]}).`); }
            const now = store.get();
            if (now.rev !== r.rev) r = { ...r, rev: now.rev, state: now.state };
          }
          // `serverId`: a page that has moved on to a restarted server knows this answer came from the old one
          json(res, 200, { rev: r.rev, state: r.state, rejected: r.rejected, serverId });
          if (r.rev !== before) {
            broadcast('state', { rev: r.rev, clientId: typeof msg.clientId === 'string' ? msg.clientId : null });
            refreshPlayers();
            fileSoon();
          }
        });
      },
    },
    {
      // The players' screen as it would be once a scene goes up (the Stage draws it in its middle, the scene outlined, before
      // ▶): the page's own ▶ actions for that scene, run by the store's own steps on a copy of the state (store.preview:
      // nothing kept, nothing written, `rev` unchanged), then the players' own view (players.js forPlayers) with every guard
      // it has. GM only: outside /api/players/, so the players' door never passes it. `keys` names each panel's scene,
      // `at` the panel of `key` (-1: none), `gm` what the GM's controls over each panel act on (players.js groupKeys), `pics` the vault picture behind each picture id the view names (the GM page
      // shows them from /vault/; the players' route never serves these ids).
      method: 'POST',
      path: '/api/stage/asif',
      handle: (req, res) => {
        withJson(req, res, (msg) => {
          const key = msg && typeof msg.key === 'string' ? msg.key : '';
          const actions = msg && Array.isArray(msg.actions) ? msg.actions : null;
          // only what ▶ sends, and only for the scene asked about: this is a preview of ▶, never a second way to change things
          if (!actions || actions.length > ASIF_MAX || actions.some((a) => !a || typeof a !== 'object' || !ASIF_TYPES.has(a.type) || a.key !== key)) {
            json(res, 400, { error: `the body needs { key, actions }: at most ${ASIF_MAX} of ${[...ASIF_TYPES].join(', ')}, each for that key` });
            return;
          }
          let out;
          try {
            const r = store.preview({ stateId, actions: actions.map((a, i) => ({ ...a, id: `asif-${i}` })), reduce: reduceHere });
            const model = lastModel || loadModel().model;
            const pics = {};
            const picId = (p) => { const id = crypto.createHash('sha256').update(`asif\n${serverId}\n${p}`).digest('hex').slice(0, 20); pics[id] = p; return id; };
            let keys = [];
            let gm = [];
            const view = buildPlayers(model, r.state, { ...guardsOf(model), picId, groupKeys: (k, g) => { keys = k; gm = g; } });
            // `basis`: the overlay and unmasks this view was built on, so the GM's copy of the overlay (stage-overlay.js) is drawn
            // from the players' own answer only while it is still the overlay up (GM only, like `gm`)
            out = { view, pics, keys, gm, at: key ? keys.indexOf(key) : -1, rejected: r.rejected.map((x) => x.type), basis: { overlay: r.state.overlay || null, unmask: r.state.unmask || {} } };
          } catch (err) {
            json(res, 500, { error: String((err && err.message) || err).split('\n')[0] });
            return;
          }
          json(res, 200, out);
        });
      },
    },
    // the players' door's switch: the GM's page turns it on or off; the door itself is GET-only and players-only (players-door.js)
    { method: 'GET', path: '/api/settings/players-door', handle: (req, res) => json(res, 200, doorState()) },
    {
      method: 'POST',
      path: '/api/settings/players-door',
      handle: (req, res) => {
        withJson(req, res, async (msg) => {
          if (!msg || typeof msg.on !== 'boolean') { json(res, 400, { error: 'the body needs { on: true | false }' }); return; }
          if (closing) { json(res, 503, { error: STOPPING }); return; }
          try { await (msg.on ? playersDoor.start() : playersDoor.stop()); } catch (err) {
            json(res, 500, { error: `the players' door could not be turned ${msg.on ? 'on' : 'off'}: ${String((err && err.message) || err).split('\n')[0]}` });
            return;
          }
          doorRev += 1;
          json(res, 200, doorState());
          broadcast('door', doorState()); // every other Stage tab draws the same switch
        });
      },
    },
    // the run sheet's on-off setting: the rows' damage box (#916)
    switchRoute('/api/settings/row-damage-box', 'vault.run_sheet.row_damage_box', 'row-damage-box', 'rowDamageBox'),
    {
      method: 'GET',
      path: '/api/threads',
      handle: (req, res) => {
        const fresh = /[?&]fresh=1\b/.test(req.url || '');
        threadsNow(fresh).then((t) => json(res, 200, threadsWithHtml(t)), (err) => json(res, 200, { threads: null, why: String(err.message || err) }));
      },
    },
    {
      method: 'GET',
      path: '/api/events',
      handle: (req, res) => {
        res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-store' });
        // the vault's run sheet settings as they are now: a page that missed a change (cut off, or connected in the
        // middle of one) draws them from here (#941 review; a release run found the first hello could miss it)
        let settings = null;
        try { settings = runSheetSettings({ vaultPath: vaultRoot, deps: vaultDeps }); } catch { settings = null; }
        res.write(`event: hello\ndata: ${JSON.stringify({ serverId, rev: store.get().rev, savedRev, status, ...(settings ? { settings } : {}) })}\n\n`);
        clients.add(res);
        const drop = () => clients.delete(res);
        req.on('close', drop);
        res.on('close', drop);
      },
    },
    // --- the players' half: their page, their view, their stream, their pictures. Nothing else. ---
    { method: 'GET', path: '/players', handle: (req, res) => playersFiles({ method: 'GET', url: '/players.html' }, res) },
    // listed before `/players/`, which would take it otherwise
    // the player half's page of the map the GM has up (Show the players), and nothing else: never a GM page, never a path
    // the request names; nothing while no map is up
    { method: 'GET', path: '/players/map', handle: (req, res) => { const m = shownMap(); if (m) sendPage(res, m.players); else plain(res, 404, 'Not found'); } },
    { method: 'GET', prefix: '/players/pic/', handle: (req, res, u) => playersPicture(res, u.raw.slice('/players/pic/'.length)) },
    { method: 'GET', prefix: '/players/', handle: (req, res, u) => playersFiles({ method: 'GET', url: u.raw.slice('/players'.length) }, res) },
    {
      method: 'GET',
      path: '/api/players/view',
      handle: (req, res) => {
        if (!players.view) refreshPlayers();
        if (!players.view) { json(res, 503, UNAVAILABLE); return; }
        json(res, 200, players.view);
      },
    },
    {
      method: 'GET',
      path: '/api/players/events',
      handle: (req, res) => {
        res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-store' });
        res.write('event: hello\ndata: {}\n\n');
        playersClients.add(res);
        const drop = () => playersClients.delete(res);
        req.on('close', drop);
        res.on('close', drop);
        // the first build reaches this client through the set; an existing view is sent to it alone
        if (!players.view) refreshPlayers();
        else res.write(`event: view\ndata: ${players.json}\n\n`);
        // the map's last view, so a screen that joins while it is up opens where the GM is looking
        const last = replayView();
        if (last) res.write(`event: map\ndata: ${last}\n\n`);
      },
    },
  ];

  const ping = setInterval(() => { for (const res of [...clients, ...playersClients]) res.write(': ping\n\n'); }, deps.pingMs || 15000);
  if (ping.unref) ping.unref();

  const server = http.createServer((req, res) => {
    // Only the players' own page may be framed, and only by the GM page (the Stage's Preview); every other answer keeps 'none'
    const framed = /^\/players(?:[/?#]|$)/.test(String(req.url || ''));
    res.setHeader('Content-Security-Policy', framed ? CSP_PLAYERS : CSP);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
    try {
      const addr = server.address();
      const port = addr && typeof addr === 'object' ? addr.port : null;
      const local = hostsFor(port, { lan, ...(deps.lanAddresses ? { addresses: deps.lanAddresses } : {}), ...(deps.hostname ? { hostname: deps.hostname } : {}) });
      if (!local.has(String(req.headers.host || '').toLowerCase())) { plain(res, 403, 'Forbidden'); return; }
      if (req.method === 'OPTIONS') { req.resume(); plain(res, 405, 'Method not allowed'); return; }

      const target = String(req.url || '');
      const raw = target.split('#')[0].split('?')[0];
      const qAt = target.split('#')[0].indexOf('?');
      const u = { raw, query: new URLSearchParams(qAt >= 0 ? target.split('#')[0].slice(qAt + 1) : '') };
      const matches = ROUTES.filter((r) => (r.path ? r.path === raw : raw.startsWith(r.prefix)));
      if (!matches.length) { req.resume(); plain(res, 404, 'Not found'); return; }
      const route = matches.find((r) => r.method === req.method);
      if (!route) { req.resume(); plain(res, 405, 'Method not allowed', { Allow: [...new Set(matches.map((r) => r.method))].join(', ') }); return; }

      // Another site (or another port: same-site) may not frame, embed or fire requests at the sheet.
      // Only a top-level navigation to the page itself is let through, so a link to it still opens.
      const site = String(req.headers['sec-fetch-site'] || '').toLowerCase();
      if (site === 'cross-site' || site === 'same-site') {
        const navigation = req.method === 'GET' && (raw === '/' || raw === '/stage')
          && String(req.headers['sec-fetch-mode'] || '').toLowerCase() === 'navigate'
          && String(req.headers['sec-fetch-dest'] || '').toLowerCase() === 'document';
        if (!navigation) { req.resume(); plain(res, 403, 'Forbidden'); return; }
      }

      if (req.method !== 'GET') {
        const origin = req.headers.origin;
        const o = String(origin).toLowerCase();
        if (origin !== undefined && !(o.startsWith('http://') && local.has(o.slice('http://'.length)))) {
          req.resume();
          plain(res, 403, 'Forbidden');
          return;
        }
      }
      route.handle(req, res, u);
    } catch (err) {
      log(`run sheet: ${String((err && err.message) || err).split('\n')[0]}`);
      const raw = String(req.url || '').split('#')[0].split('?')[0];
      const forPlayersRoute = raw === '/players' || raw.startsWith('/players/') || raw.startsWith('/api/players/');
      if (res.headersSent) res.end();
      else if (forPlayersRoute) json(res, 500, UNAVAILABLE);
      else json(res, 500, { error: String((err && err.message) || err).split('\n')[0] });
    }
  });

  let closing = null;
  function close() {
    if (closing) return closing;
    closing = (async () => {
      clearInterval(ping);
      await playersDoor.stop();
      // the players' screen stops with the server: an open up time ends now, kept for the record (spec 5.8)
      try { upClocks(SHOW.pauseUp); } catch (err) { log(`run sheet: could not stop the grace clocks (${String((err && err.message) || err).split('\n')[0]}).`); }
      let saveError = null;
      // A filing running now ends first, so the log it files gets the play it was filed for, and no child is left
      // writing the vault after the sheet has stopped.
      let said = false;
      const settle = async () => {
        while (filing) {
          if (!said) { said = true; log("Finishing the session's filing before stopping…"); }
          await filing;
        }
      };
      await settle();
      // A record write still waiting on its retry gets one last try; if it fails, the next start's
      // reconcile brings the log up to date (it was the server's own last write, or the skeleton).
      if (recordRetry) { clearTimeout(recordRetry); recordRetry = null; if (lastWritten) writeRecord(lastWritten); }
      // The state still due is written now; that write, or the last try, may start a filing. Each such filing ends
      // the threads first: a record write held for them lands before the close (the command has its own time limit)
      await threadsLanded;
      // before the store closes, so the `filed` and `recordHash` it saves land in the state file (Task 12).
      for (let i = 0; i < 5; i++) {
        await settle();
        store.flushNow();
        if (!filing) break;
      }
      await settle();
      try { await store.close(); } catch (err) { saveError = err; } // the last write, and its record, land before the end
      await settle(); // a refused filing's next try may start from that last write
      closed = true;
      if (recordRetry) { clearTimeout(recordRetry); recordRetry = null; }
      if (regrace) { clearTimeout(regrace); regrace = null; }
      for (const res of [...clients, ...playersClients]) res.end();
      clients.clear();
      playersClients.clear();
      await new Promise((resolve) => {
        if (!server.listening) { resolve(); return; }
        server.close(() => resolve());
        if (server.closeAllConnections) server.closeAllConnections();
      });
      if (saveError) throw saveError;
    })();
    return closing;
  }

  server.on('listening', () => { const a = server.address(); if (a && typeof a === 'object') store.lockPort(a.port); });

  return { server, store, close, stateId, serverId, routes: ROUTES };
}

// Listens on 127.0.0.1 (with `lan`, on every address); resolves to the port. A busy port rejects with err.code 'EADDRINUSE'.
function listenLocal(server, port, { lan = false } = {}) {
  return new Promise((resolve, reject) => {
    const onError = (err) => reject(err);
    server.once('error', onError);
    server.listen(port, lan ? '0.0.0.0' : '127.0.0.1', () => {
      server.removeListener('error', onError);
      server.on('error', (err) => console.error(`run sheet: ${err.message}`));
      resolve(server.address().port);
    });
  });
}

module.exports = { createTableServer, listenLocal, hostsFor, CSP };
