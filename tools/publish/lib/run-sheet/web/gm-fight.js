'use strict';
// The GM pages' one fight view (spec §6.4, §6.5; plan 5b Task 10): one `RunSheetPage.parts` entry, loaded after
// gm.js on `/` or after stage-fight-host.js (which defines `RunSheetPage` for it) on the Stage. Every change is
// an action through the page's one `dispatch` (fight.js reduces it, here and on the server); rows are built
// with fight-math's `rowsForFight`/`joinRows` and travel in the action, so `reduce` never sees the model.
// Rolls come from the server's `/api/roll`: no dice here.
//
// While a fight runs (and is not paused) it takes the middle column, `#side`: the turn order, one line per
// row, in its own scroll box under a toolbar that stays put, with the acting creature's panel under it (beside
// it once the middle is wide enough: the page's layout, gm.js or stage-fight-host.js). The right pane, `#sheet`, holds only the fight's beat cut
// (`pane`). Paused, the beats come back with a strip of the order kept at the top. After End fight, a box above
// the beat lists every status still on.
//
// UI-only choices (a pinned panel, the area ticks, the Start question) live here and are lost on reload.
(function () {
  const RP = window.RunSheetPage;
  const FM = window.RunSheetFightMath;
  const RS = window.RunSheetState;
  const Fight = window.RunSheetFight;
  // GURPS's cards (Task 13): their lines, targets and offers, the reducer's own helpers
  const GMath = window.RunSheetGurpsMath || null;
  // CoC's melee (Task 16): the levels, the dice on an attack and the result line, the reducer's own helpers
  const CMath = window.RunSheetCocMath || null;
  const SI = window.RunSheetStatusIcons || null;   // the statuses' icons (#922)
  if (!RP || !FM || !RS || !Fight) return;
  const { esc } = RP;
  const $ = (s) => document.querySelector(s);
  // a person's short name, as the players' screen names them (fix wave FV, C6: never "Havildar", a rank)
  const first = (n) => FM.shortName(n);
  const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
  const sign = (n) => (isNum(n) ? (n >= 0 ? `+${n}` : String(n)) : '+0');
  const attr = (k, v) => `[${k}="${CSS.escape(v)}"]`;
  const PT = { '': '', landed: '✓', missed: '✗', overtaken: '⊘' };
  // the panel boxes' figures: every key setStat takes (fight.js STAT_FIELDS) but max FP, which is the row's own box;
  // each panel box is `data-fs-<key>`. Max HP is the row's box and, in GURPS's panel, one of the quick figures (Task 36)
  const PANEL_KEYS = Object.keys(Fight.STAT_FIELDS).filter((k) => k !== 'fp');
  // D&D's, for a model with no words of its own
  // the entry box's refusal comes from the system (rules.words.entryInvalid); this is only for a model that has none
  const INVALID = 'Not a number the box takes';
  // A status typed on a PC or ally row reaches the players word for word (Review L7): the `other…` box's placeholder
  const OTHER_STATUS_PLACEHOLDER = 'other… (players see it as typed)';

  const ui = {
    fightId: null, peek: null, peekTurn: null,
    area: false, sel: {}, ahalf: {}, spend: {}, areaDmg: '',
    ask: null, asked: {}, other: {}, addHits: [], addText: '', addCount: '1', mine: null,
    // what the last add has to say beside the Add box ("Toller Vance is one person: added once", #897 c), until the box changes
    addSay: '',
    // "add hidden" on the Add line (#897 k): the next "+ New" foe goes in unseen; off again after that add
    addHidden: false,
    // a group note's stat lines on offer under the Add line (#880): { note, ticks: { at: true }, counts: { at: words } }
    offer: null,
    // the row last down (Out, 0 HP, a down status), read off the order as it changes (#897 d, lastDropped): { fight, down, last }
    hurt: null,
    // the strip after a "+ New" add (#897 e): { ids, name, vals: { key: words }, bad: { key: true } }, until Apply or Later
    quick: null,
    // a stat box holding words that are not a number (review F5): { words, was }, kept through redraws
    // while the state's number is still the one it was marked against
    bad: {},
    // a damage box holding words not yet applied (final review P4.1): row id -> the words, kept through redraws
    pending: {},
    // an entry the row cannot take (a pool it has no figure in: GURPS's e-3 with no Energy Reserve, f-3 with no FP): row id -> { words, why }, kept in
    // the box with the reason on the row's second line until the box changes
    refused: {},
    // the PCs whose spells fold is open (GURPS, Task 10): note -> true
    spellsOpen: {},
    // a foe's Attacks fold (GURPS, #917): row id -> true while open; the weapon list once read ({ weapons, why }), the
    // levels each note's stat block gives ({ note: { skill: level } }), and the words typed in each row's search
    weapOpen: {}, weaponList: null, weaponLevels: {}, weaponFind: {}, weaponPicked: {}, weaponAsking: {},
    // the hit chips' memory (GURPS, Task 12): row id -> { type, location } last sent, listed first; the page's only,
    // for the night (never the vault or the Table Log)
    lastHit: {},
    // GURPS's cards (Task 13): a card whose roll is out at the server (card id -> true), the row whose shock chip is
    // open for a size, and the cards already brought into view once
    rolling: {}, shockPick: null, cardsSeen: new Set(),
    // GURPS's defences (Task 14): a defence whose roll is out at the server ("row|dodge" -> true), and the row whose
    // used Block was tapped once, so the next tap rolls it again
    defRolling: {}, blockAsk: null, aodAsk: null,
    // a roll made at the table (Task 37): each "rolled" box's words by its key, kept through redraws until it is taken
    typed: {},
    // CoC's melee (Task 16), the page's only until the exchange is sent: the stepper's dice for an attack on a row
    // (row id -> net, bonus above 0; none means the row's own: outnumbered, Prone), cleared when the turn moves; the
    // open exchange ({ fight, turn, target, attacker, response, dice, net, why, byHand, attack, defence, rolling })
    mdice: {}, melee: null, meleeTurn: null,
    // the rows whose dice stepper is open on their second line (Task 38), shut when the turn moves
    mdOpen: {},
    // the waiting cards the GM opened by a tap on their folded line (PRENTICE review M1); the newest is always open
    cardOpen: {},
    // the row whose "def" Enter sent focus to the attacker's empty "atk", and that attacker ({ target, attacker }, Task 38):
    // Enter there goes on with that row while the attacker still acts and the row's "def" still holds a number
    atkFor: null,
    // CoC's damage box (Task 17): the one an exchange opened ({ fight, n, by, on, mode, entry, offer, rolling }), the
    // last exchange seen (so one closed stays closed), the exchange this page sent (its box takes focus), the row to
    // focus after the draw; and, page memory for the night, each attacker's and group's last entry and each weapon's
    // impaling toggle (off unless tapped)
    dmg: null, dmgSeen: null, dmgMine: null, dmgFocus: null, dmgClear: null, lastDmg: {}, impale: {},
    // CoC's Shoot strip (Task 19), the page's only until the shot is sent: the open strip ({ fight, turn, shooter,
    // target, range, chips: { key: true }, gun, mal (the malfunction box's words), dive: { passed } | null, diveAsk,
    // diveRolling, rolling, last: the last shot's line }), and the chips last used by shooter and target this turn
    shot: null, shotMem: {},
    // while the order's measure row is drawn (measureRows): { attacker }, the attacker it is drawn against
    measure: null,
    // the acting panel's Damage / healing controls (#916), kept through redraws: row id -> { amount, pool, type,
    // location, side } (fight-math's panelEntry builds the row box's entry from them)
    pe: {},
  };
  // #916: the type-in box on each row is a vault setting (vault.run_sheet.row_damage_box), off unless set. Off, damage
  // and healing go in the acting panel's controls, which build the entry the box would take and send it the box's way
  // (enterBox, cocEnter, dmgExtreme), through `panelBox`: the maths stays in parseEntry and the reducer.
  const rowBox = () => Boolean(model() && model().rowDamageBox);

  const model = () => RP.model();
  const state = () => RP.state();
  // the system's description says whether it fights (systems/index.js: null runs as D&D)
  const allowed = () => { const m = model(); return Boolean(m && m.rules && m.rules.fights); };
  // What the system's description says the page draws (model.rules): its words, toggles, row numbers and panel
  // boxes. A model with none draws D&D's row, as before 6b.
  const rules = () => { const m = model(); return (m && m.rules) || {}; };
  const words = () => rules().words || {};
  // the fallback is D&D's toggles as systems/dnd.js describeAs sets them (dnd.js:135-138), for a model with none
  const toggles = () => rules().toggles || { half: true, resisted: true, temp: true, deathSaves: true, concentration: true, exhaustion: true, counters: true };
  const rowNumbers = () => rules().rowNumbers || ['ini', 'hp', 'max', 'ac'];
  // the system's wounding table (GURPS's, Task 12): a hit typed as damage, type and place; null where there is none
  const wounding = () => (rules().fight || rules()).wounding || null;
  // the system's consequences table (GURPS's, Task 13): what a hit and a turn owe, as cards; null where there is none
  const consequences = () => (GMath ? (rules().fight || rules()).consequences || null : null);
  // the system's defences table (GURPS's, Task 14): each defence as it stands this turn; null where there is none
  const defences = () => (GMath && typeof GMath.liveDefences === 'function' ? (rules().fight || rules()).defences || null : null);
  // CoC's melee numbers (rules.coc, Task 16); null where there are none
  const cocRules = () => (CMath ? (rules().fight || rules()).coc || null : null);
  // The cards' kit (Task 13's cards, CoC's too from Task 18): the system's table and its line helpers (gurps-math's or
  // coc-math's); nextLine, pending and offerOf are gurps-math's for both. Null where there are no cards (D&D).
  const cardKit = () => {
    const G = consequences();
    if (G) return { C: G, M: GMath, coc: false };
    const c = cocRules();
    return c && c.cards && GMath && typeof CMath.lineText === 'function' ? { C: c.cards, M: CMath, coc: true } : null;
  };
  const rolled = () => !rules().initiative || rules().initiative === 'roll';
  // the panel's boxes the page can draw ({ key, label } items; D&D's list names its counters, drawn as before)
  const panelBoxes = () => (rules().panelBoxes || []).filter((b) => b && typeof b === 'object' && STAT[boxStat(b.key)]);
  // the pools a row shows: with a max box on the row (GURPS's FP), or as a read-out (CoC's MP and SAN)
  const poolsShown = () => {
    const rn = rowNumbers();
    const all = FM.poolsOf(rules().fight || rules());
    return { boxed: all.filter((p) => rn.includes(p.max)), read: all.filter((p) => !rn.includes(p.max) && rn.includes(p.key)) };
  };
  // A figure worked out from others carries its tag ("from ST"): the row's field to the `from` key it is marked by.
  const FROM_OF = { max: 'hp', fpMax: 'fp', mpMax: 'mp', ini: 'speed', speed: 'speed' };
  const fromTag = (r, field) => { const k = FROM_OF[field] || field; return r.from && r.from[k] ? ` (${r.from[k]})` : ''; };
  const shownFigure = (v) => (isNum(v) ? String(v) : typeof v === 'string' ? v : '');
  const pcName = (note) => { const p = (model().pcs || []).find((x) => x.note === note); return p ? p.name : RP.nameOf(note); };

  // Every fight action names the running fight (Review M3).
  function F(a) {
    const f = state().fight;
    if (!f) return;
    RP.dispatch({ fight: f.id, ...a });
  }
  // Unmaskings carried from an earlier session: `reduce` has no model, so the action brings them.
  const carried = (d) => Object.fromEntries(d.unmaskedNow.filter((u) => u.carried).map((u) => [u.note, u.name]));

  async function postJson(url, body) {
    const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    let out = null;
    try { out = await res.json(); } catch (e) { /* not JSON */ }
    if (!res.ok) throw new Error((out && out.error) || `${url}: ${res.status}`);
    return out;
  }
  // The server's dice (a die, 3d6 against a target, a d100, damage dice), at most 64 a request.
  async function roll(specs) {
    const out = [];
    for (let i = 0; i < specs.length; i += 64) {
      const r = await postJson('/api/roll', { rolls: specs.slice(i, i + 64) });
      out.push(...r.results);
    }
    return out;
  }
  // `typed`: the roll was typed at the table (Task 37), so nothing was rolled; the server's words say what it takes
  const rollFailed = (e, typed) => RP.note(`${typed ? 'Not taken' : 'The dice could not be rolled'}: ${e.message}.`, { kind: 'bad', id: `roll:${e.message}` });

  // ---- a roll made at the table (Task 37): a small "rolled" box beside a Roll. Enter in it (or the Roll beside it)
  // sends the number to the server, which judges it by the same rules and answers in the same shape, marked typed;
  // the page holds no dice logic. Keys name what the box is for, the row last: `card|<card>|<row>` (a card's next
  // line), `def|<row>` and `pdef|<row>` (a GURPS defence, the row's and the panel's), `matk|<attacker>` and `mdef|<row>`
  // (CoC melee: the attacker's roll, on its own row since Task 38, and the target row's own), `shot|<row>`, `dive|<row>`, `bout|<card>|<line>|<take>|<row>`.
  // `ph` its placeholder: "rolled", or a shorter word where it sits on a row (`sm`: the order's width is tight)
  // A GURPS foe's two defence boxes, the row's and the panel's, hold one number (PRENTICE review I1): both keep it under
  // `def|<row>`, so either Dodge, Parry or Block, on the row or in the panel, takes it and empties both.
  const typedKey = (key) => String(key).replace(/^pdef\|/, 'def|');
  function typedBox(key, label, title, off, ph = 'rolled', sm = false) {
    const v = ui.typed[typedKey(key)];
    const bad = v !== undefined && typedNumber(key) === undefined;
    return `<input class="typed${sm ? ' sm' : ''}" data-ftyped="${esc(key)}" value="${esc(v || '')}" inputmode="numeric" autocomplete="off" size="3"`
      + ` placeholder="${esc(ph)}" aria-label="${esc(label)}" title="${esc(title)}"${bad ? ' aria-invalid="true"' : ''}${off ? ' disabled' : ''}>`;
  }
  // What a box's dice are, by its key: a card's line (CoC's d100, GURPS's 3d6), a defence (3d6), the bout's die, the
  // rest CoC's d100.
  function typedKind(key) {
    const k = key.split('|')[0];
    if (k === 'card') { const K = cardKit(); return K && K.coc ? 'd100' : '3d6'; }
    if (k === 'def' || k === 'pdef') return '3d6';
    return k === 'bout' ? 'die' : 'd100';
  }
  // The box's number: null when it is empty, undefined when it holds something other than a whole number. As the dice
  // read: a d100's 00 is 100, a d10's 0 is 10. A lone 0 on a d100 is sent as 0, for the server to refuse in its words
  // (the page never judges a roll's range).
  function typedNumber(key) {
    const v = String(ui.typed[typedKey(key)] || '').trim();
    if (!v) return null;
    if (!/^\d{1,3}$/.test(v)) return undefined;
    const kind = typedKind(key);
    if (kind === 'd100' && v === '00') return 100;
    if (kind === 'die' && Number(v) === 0) return 10;
    return Number(v);
  }
  // A box holding something other than a whole number: marked, and said in a sentence (fix round).
  function typedBad(key) {
    const b = document.querySelector(attr('data-ftyped', key));
    if (b) b.setAttribute('aria-invalid', 'true');
    RP.note(`Not taken: "${String(ui.typed[typedKey(key)] || '').trim()}" is not a roll; type the number the dice show.`, { kind: 'bad', id: `typed:${key}` });
  }
  // The spec with the box's number on it (`typed`), or as it was for the server to roll; null when the box holds
  // something that is not a number (marked and said, nothing sent).
  function withTyped(spec, key) {
    const n = typedNumber(key);
    if (n === undefined) { typedBad(key); return null; }
    return n === null ? spec : { ...spec, typed: n };
  }
  const rowOfKey = (key, n) => key.split('|').slice(n).join('|');

  // ------------------------------------------------------------------ starting, adding
  // `here` is Fight here's: { at, place }, the beat's or hub spot's key and the place note (a place beat is one
  // by itself).
  function startFight(key, here = null) {
    const d = RP.derived();
    const b = d.beats.find((x) => x.key === key);
    if (!b || state().fight) return;
    const id = RP.nextId();
    // a contingency has no PCs of its own: the focused group fights it (decision 13). Fight here ticks only the
    // PCs at the place, and nobody when none stands there (final review P4.7): the focused group is on Add.
    const focus = RP.focusedPcGroup();
    const groups = b.contingency ? [focus].filter(Boolean) : undefined;
    const at = here ? here.at : b.placeBeat ? key : null;
    const built = FM.rowsForFight({ model: model(), derived: d, state: state(), beatKey: key, groups, idBase: id, ...(at ? { at } : {}) });
    // Fight here where no PC stands (#914): the place goes up as its own panel, beside the others, with the order on
    // it; no other panel's place changes. PCs who stand there already have it as theirs.
    const nobody = !built.rows.some((r) => r.kind === 'pc' && r.in);
    const own = at && nobody ? at : null;
    const groups2 = own && !built.groups.includes(own) ? built.groups.concat(own) : built.groups;
    RP.ui.focus = key;
    // Show goes to the fight's own panel; who fights is still the focused group of PCs (RP.focusedPcGroup)
    if (own) RP.ui.focusGroup = own;
    ui.mine = id;
    RP.ui.pane = 'cut';
    // the place's own panel is part of the start (Sol review): a start that loses the race, or a stale tab's, puts nothing
    // up, and a panel the GM switched off (hidden, All off) stays off (decision 2, as the Stage's Fight: show.js
    // fightMayOpen, asked here of the panel this page sees and again by the reducer of the panel as it stands)
    const S = window.RunSheetShow;
    const asked = own && state().panels ? state().panels[own] : null;
    // `downs`: the take-downs this page has seen of it, so the server keeps down one taken down since (Sol review, C1)
    const panel = own && S && S.fightMayOpen(asked) ? { group: own, place: here ? here.place : b.place || null, downs: S.downsOf(asked) } : null;
    // Fight here records where it is as the Stage's Fight does (`scene`: the hub place's key, else the beat's), so after
    // End the Stage's Clear all finds that place's row (Sol review, minor)
    // `scenePrint`: who can be seen there as this page holds it (stage-state.js seenPrint); the reducer works it out again
    // and refuses the start when another window has changed it since (fix wave FG)
    const scenePrint = here && here.at ? window.RunSheetStage.seenPrint(state(), here.at) : null;
    // a prep scene no tab has acted on yet: the people its package keeps hidden start unseen, as the reducer starts the
    // ones the scene's own entry keeps off (stage-state.js keptOff; Sol FE review, Critical 2)
    const sc = here && here.at && !(state().scenes && state().scenes[here.at]) ? (model().scenes || []).find((x) => x && x.key === here.at) : null;
    const pkgHidden = new Set(sc && Array.isArray(sc.hidden) ? sc.hidden : []);
    for (const r of built.rows) if (r.kind !== 'pc' && r.kind !== 'lair' && pkgHidden.has(r.note)) r.seen = false;
    RP.dispatch({ type: 'fightStart', beat: key, ...(here && here.at ? { scene: here.at, scenePrint } : {}), title: b.title, groups: groups2, rows: built.rows, thresholds: built.thresholds, carried: carried(d), rules: model().rules.fight, ...(panel ? { panel } : {}) });
    // the pane opens at its top, whatever the run sheet's scroll was (review F3)
    RP.paneTop();
    const g = state().fight;
    if (g && g.id === id) pickBlank(g.rows.map((r) => r.id));
  }
  // A blank row reached (Task 23, D3a): Add with blank rows, or Fight bringing them in, picks the first for the panel
  // and puts the cursor in that panel's first empty box, in view. Only where the panel has boxes (CoC, GURPS): D&D's
  // blank row is typed on its row, as before.
  const noNumbers = (r) => Boolean(r) && r.kind !== 'pc' && r.kind !== 'lair' && !isNum(r.hp);
  function pickBlank(ids) {
    const f = state().fight;
    if (!f || !panelBoxes().length) return;
    const r = ids.map(rowById).find(noNumbers);
    // no blank row: Start, what comes next, rather than the page (PRENTICE review M4, RF1)
    if (!r) { if (!document.activeElement || document.activeElement === document.body) RP.focusTo('#fNext'); return; }
    pickRow(r.id);
  }
  function pickRow(id) {
    const f = state().fight;
    ui.peek = id;
    ui.peekTurn = f ? f.turn : null;
    RP.render();
    const boxes = Array.from(document.querySelectorAll('#acting .pbox'));
    const b = boxes.find((x) => x.value.trim() === '') || boxes[0];
    const k = b && statOf(b);
    const el = k ? RP.focusTo(attr(STAT[k].k, b.dataset[k])) : null;
    if (el) el.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }
  // Fight here at a place (plan 6a Task 7): its place beat first (the reader's key, so a second Fight here
  // finds it again), then the fight. Nobody moves.
  // A place the Plan has a beat (or hub spot) for fights on that beat, with its planned foes, as its own Fight
  // does (review I1). The place beat's "Improvised beat." line is not written: "Fight starts at…" says it (M4).
  function fightHere(note) {
    const key = (model().placeKeys || {})[note];
    if (!key || state().fight) return;
    // a night with no Plan: the crew the sheet has not placed stand where the record has them first (Task 8, P7)
    if (model().record && RP.placeCrew) RP.placeCrew();
    // the beat or spot where a PC of the focused group stands now, else the first unvisited (final review O2)
    const plan = RS.planTarget(model(), state(), note, groupPcs(RP.focusedPcGroup()));
    if (plan) { startFight(plan.beat, { at: plan.spot || plan.beat, place: note }); return; }
    if (!RP.derived().beats.some((b) => b.key === key)) RP.dispatch({ type: 'improvise', key, title: RP.nameOf(note), place: note, quiet: true });
    startFight(key);
  }

  // What the Add box searches: the cast, and the group notes with stat lines (#880), which open their offer
  const groupsOf = () => model().groups || [];
  const groupOf = (note) => groupsOf().find((g) => g.note === note) || null;
  const addCast = () => (model().cast || []).concat(groupsOf().map((g) => ({ note: g.note, name: g.name, type: 'group', aliases: g.aliases || [] })));
  function addTo(add, label) {
    const s = state();
    const f = s.fight;
    if (!f) return;
    const d = RP.derived();
    const id = RP.nextId();
    const j = FM.joinRows({ model: model(), derived: d, state: s, fight: f, add, idBase: id });
    if (j.refused) { RP.note(j.refused, { id: `refused:${id}` }); return; }
    if (!j.rows.length && !j.tick.length && !j.groups.length) return;
    ui.addSay = j.once ? `${j.once} is one person: added once` : '';
    RP.dispatch({ type: 'fightJoin', fight: f.id, rows: j.rows, tick: j.tick, groups: j.groups, thresholds: j.thresholds, label: label || '', carried: carried(d), planned: Boolean(add.group || add.beat) });
    // new foes made up at the table: one strip of quick figures for all of them (#897 e); Later goes on as before
    // (the cursor still goes to the first new row's first empty box, as Task 36 has it; the strip is a click away)
    if (typeof add.name === 'string' && j.rows.length && quickFigures().length) ui.quick = { ids: j.rows.map((r) => r.id), name: String(add.name).replace(/\s+/g, ' ').trim(), vals: {}, bad: {} };
    pickBlank(j.rows.map((r) => r.id));
  }
  // The Add box's way in: a cast note (`note`), or a typed name nobody has (`name`: a blank row, no note).
  function addByName(note, name) {
    // a group note adds nothing by itself: its stat lines are offered, each to tick in (#880)
    if (note && groupOf(note)) { openOffer(note); return; }
    const n = Math.max(1, Math.min(20, Math.floor(Number(ui.addCount)) || 1));
    ui.addText = '';
    ui.addHits = [];
    ui.addCount = '1';
    // the redraw keeps a focused box's words: empty it first, so the next name is typed afresh
    const box = $('#fAddName');
    if (box) box.value = '';
    const count = $('#fAddCount');
    if (count) count.value = '1';
    if (note) { addTo({ cast: note, count: n }); return; }
    // only a new foe takes "add hidden" (CodeRabbit #908): one from the cast leaves it on for the next new one
    const hidden = ui.addHidden;
    ui.addHidden = false;
    addTo({ name, count: n, ...(hidden ? { hidden: true } : {}) }, `${name}${n > 1 ? ` ×${n}` : ''}`);
  }
  // What Add and Enter take: a cast note only when the typed words truly name it (a word's start, a near typo:
  // FM.enterChoice, Task 9 fix round 2), else a blank row by the typed name (a foe made up at the table, PRENTICE review
  // M3). A note that only shares a surname ("Mary Goodwin", Peter Goodwin) stays in the list for a click.
  function addTop(text) {
    const name = String(text || '').replace(/\s+/g, ' ').trim();
    if (!name) return false;
    const pick = FM.enterChoice(addCast(), name, RS.castSearch);
    if (pick) addByName(pick.note); else addByName(null, name);
    return true;
  }
  // What Add (and Enter) will add, on the button (#897 c): "Add Security Guard ×5" for a new foe, "Add Toller Vance" for
  // a note the words name (a named NPC or a PC is one, whatever the count); plain "Add" with nothing typed.
  function addLabel() {
    const name = String(ui.addText || '').replace(/\s+/g, ' ').trim();
    if (!name) return 'Add';
    const n = Math.max(1, Math.min(20, Math.floor(Number(ui.addCount)) || 1));
    const pick = FM.enterChoice(addCast(), name, RS.castSearch);
    const c = pick ? addCast().find((x) => x.note === pick.note) : null;
    if (c && c.type === 'group') return `Add from ${c.name}\u2026`;
    const one = c && (c.type === 'npc' || c.type === 'pc');
    // a new foe says how the players will see it (PRENTICE review 2): its typed name, unless added hidden
    return `Add ${c ? c.name : name}${n > 1 && !one ? ` \u00d7${n}` : ''}${c ? '' : ui.addHidden ? ' (hidden)' : ' (shown by name)'}`;
  }
  function drawAddLabel() {
    const b = $('#fAddGo');
    if (b) { const t = addLabel(); b.textContent = t; b.title = t; }
    const say = $('#fAddSay');
    if (say) say.textContent = ui.addSay;
  }
  const groupPcs = (key) => ((RP.groups().find((g) => g.key === key) || {}).pcs || []);
  const groupWho = (key) => groupPcs(key).map((p) => first(pcName(p))).join(', ');

  // ------------------------------------------------------------------ turns
  const missingInit = (f) => f.rows.filter((r) => r.kind === 'pc' && r.in && !isNum(r.ini));

  // Start (the first Next) asks once per fight about ticked PCs with no initiative; the GM can still start.
  function next(force) {
    if (!state().fight) return;
    // a number held in a box is placed before Start sorts (D3c)
    placeHeld();
    const f = state().fight;
    if (!f.started && !force && missingInit(f).length && !ui.asked[f.id]) {
      ui.asked[f.id] = true;
      ui.ask = f.id;
      RP.render();
      return;
    }
    ui.ask = null;
    const wasTurn = f.turn;
    const wasRound = f.round;
    const wasStarted = f.started;
    RP.dispatch({ type: 'fightNext', fight: f.id, from: f.turn, round: f.round });
    const g = state().fight;
    // a lone foe keeps the turn into the next round: that is a new turn too, and rolls its recharges
    if (!g || (g.turn === wasTurn && g.round === wasRound)) return;
    keepTurnInView();
    if (!wasStarted) scrollToCut();
    rechargeRolls(g);
  }

  // Decision 4: when a turn this page moved starts, one d6 for each spent recharge of the row now acting.
  async function rechargeRolls(g) {
    const r = g.rows.find((x) => x.id === g.turn);
    const spent = r ? (r.recharge || []).filter((x) => !x.ready && !(x.rolled && x.rolled.round === g.round)) : [];
    if (!spent.length) return;
    let res;
    try { res = await roll(spent.map(() => ({ sides: 6, mod: 0 }))); } catch (e) { rollFailed(e); return; }
    spent.forEach((x, i) => RP.dispatch({ type: 'rechargeRoll', fight: g.id, row: r.id, name: x.name, roll: res[i].die, round: g.round }));
  }

  // Roll: d20 + modifier for every ticked foe and ally with an empty box. Never a PC (§6.4).
  async function rollInit() {
    const f = state().fight;
    if (!f) return;
    const due = f.rows.filter((r) => r.in && (r.kind === 'foe' || r.kind === 'ally') && !isNum(r.ini));
    if (!due.length) return;
    let res;
    try { res = await roll(due.map((r) => ({ sides: 20, mod: Math.max(-99, Math.min(99, Math.trunc(r.mod || 0))) }))); } catch (e) { rollFailed(e); return; }
    const values = {};
    due.forEach((r, i) => { values[r.id] = res[i].total; });
    RP.dispatch({ type: 'rollInit', fight: f.id, values });
  }

  // ------------------------------------------------------------------ area damage
  const turnRow = (f) => (f ? f.rows.find((r) => r.id === f.turn) || null : null);
  // On a foe's turn, its ready recharges are offered, the first ticked (decision 21).
  function areaOffer(f) {
    const r = turnRow(f);
    if (!r || r.kind !== 'foe') return { row: null, names: [], chosen: null };
    const names = (r.recharge || []).filter((x) => x.ready).map((x) => x.name);
    const key = `${f.turn}|${f.round}`;
    const chosen = Object.prototype.hasOwnProperty.call(ui.spend, key) ? ui.spend[key] : (names[0] || null);
    return { row: r, names, chosen: names.includes(chosen) ? chosen : null, key };
  }
  function applyArea() {
    const f = state().fight;
    const box = $('#fAreaDmg');
    if (!f || !box) return;
    const v = box.value.trim();
    if (!/^\d{1,4}$/.test(v)) { box.setCustomValidity('Type the damage, a whole number'); box.reportValidity(); return; }
    const hits = f.rows.filter((r) => ui.sel[r.id] && r.in && r.kind !== 'lair').map((r) => ({ row: r.id, half: !!ui.ahalf[r.id] }));
    const offer = areaOffer(f);
    if (!hits.length) return;
    endArea();
    F({ type: 'area', hits, amount: Number(v), spend: offer.chosen ? { row: offer.row.id, name: offer.chosen } : null });
  }
  function endArea() { ui.area = false; ui.sel = {}; ui.ahalf = {}; ui.areaDmg = ''; }

  // ------------------------------------------------------------------ scrolling the beats
  const topH = () => ($('#top') ? $('#top').offsetHeight : 52);
  function scrollTo(el, above = 0) {
    if (!el) return;
    // a beat or the After the fight box in a section one section at a time does not show: that section first (#918)
    RP.reveal(el);
    window.scrollTo({ top: Math.max(0, el.getBoundingClientRect().top + window.scrollY - topH() - above - 8), behavior: 'instant' });
    RP.probe();
  }
  // Start and Resume bring the cut into view: the right pane to its top (review F3); on one column (a narrow
  // window) the page scrolls to it, and a cut already in view stays put.
  function scrollToCut() {
    if (RP.paneTop()) { RP.probe(); return; }
    const el = $('#fightCut');
    if (!el) return;
    const top = el.getBoundingClientRect().top;
    if (top >= topH() && top < window.innerHeight / 2) { RP.probe(); return; }
    scrollTo(el);
  }
  // Next keeps the turn in view: the order's own box scrolls (never the page) so the current row and the one
  // after it are inside it (review F8). A new round starts at the top.
  function keepTurnInView() {
    const ol = $('#side ol.to');
    const cur = ol && ol.querySelector('li.cur');
    if (!cur || ol.scrollHeight <= ol.clientHeight) return;
    let nx = cur.nextElementSibling;
    while (nx && (nx.classList.contains('bench') || nx.dataset.row2 !== undefined)) nx = nx.nextElementSibling;
    // a row's second line goes with it
    if (nx && nx.nextElementSibling && nx.nextElementSibling.dataset.row2 === nx.dataset.frow) nx = nx.nextElementSibling;
    const at = (el) => el.getBoundingClientRect().top - ol.getBoundingClientRect().top + ol.scrollTop;
    const top = at(cur);
    const end = nx || cur;
    const bottom = at(end) + end.offsetHeight;
    if (top < ol.scrollTop) ol.scrollTop = top;
    else if (bottom > ol.scrollTop + ol.clientHeight) ol.scrollTop = Math.min(top, bottom - ol.clientHeight);
    RP.probe();
  }
  function scrollToBeat(key) {
    const strip = $('#fightStrip');
    scrollTo(document.getElementById(`beat:${key}`), strip ? strip.offsetHeight : 0);
  }

  // ------------------------------------------------------------------ drawing: the order
  // The system's statuses (rules.statuses); Concentrating and Exhaustion only where its toggles have them.
  function statusSelect(r) {
    const conds = new Set(r.conds || []);
    const tg = toggles();
    const opts = (rules().statuses || FM.DND_STATUSES).filter((x) => !conds.has(x)).map((x) => `<option>${esc(x)}</option>`).join('');
    const ex = tg.exhaustion ? `<optgroup label="Exhaustion">${Array.from({ length: FM.EXHAUSTION_MAX }, (_, i) => i + 1).filter((n) => n !== r.exhaustion).map((n) => `<option>Exhaustion ${n}</option>`).join('')}</optgroup>` : '';
    const conc = tg.concentration && !r.conc ? '<option>Concentrating</option>' : '';
    return `<select data-fstatus="${esc(r.id)}" aria-label="Add a status to ${esc(r.gmName)}"><option value="">+ status</option>${opts}${conc}${ex}<option value="other">other…</option></select>`;
  }
  // A row's statuses share one strip that takes the row's leftover width; when they do not all fit, the row gets
  // a second line of its own that lists them all (as icons since #922, each named in its title) (fitChips; final review, for the GM's eye: a boss read "+4").
  // So statuses never widen the order (review I1, v8's strip), and the acting panel lists them all too.
  const statusKey = (label) => (/^Exhaustion /.test(label) ? 'Exhaustion' : label);
  // The marks the fight sets (GURPS's Reeling and 0 or less, Tired) go in the same strip, never the minus-HP lines
  // (those are the panel's track and Task 13's cards).
  const marksOn = (r) => (r.marks || []).concat(r.tired && rules().tiredAt ? [rules().tiredAt.name || 'Tired'] : [],
    (r.crippled || []).map((p) => `crippled (${p})`));
  // GURPS's shock (Task 13), CoC's bout of madness (Task 18) and a card waiting, on the row's strip
  const CARD_WAITING = 'card waiting';
  const owedChips = (r) => {
    if (!cardKit()) return [];
    const bout = CMath && typeof CMath.boutText === 'function' && cocRules() ? CMath.boutText(r.bout) : '';
    return [].concat(consequences() && isNum(r.shock) && r.shock > 0 ? [`Shock \u2212${r.shock}`] : [], bout ? [bout] : [], (r.cards || []).length ? [CARD_WAITING] : []);
  };
  // A status on the row's strip as its icon (#922): the name in the title and for a screen reader, a figure it carries
  // after it (Exhaustion 3: the 3), coloured by its kind. One with no drawing (typed by the GM) keeps its words.
  const iconOf = (label) => (SI && SI.inner(label)) || null;
  const icAttrs = (ic) => ` ic k-${ic.kind}"${ic.figure ? ` data-v="${esc(ic.figure)}"` : ''}`;
  // the drawing alone, before a status's words (the panel's list, the fight's end)
  const iconBefore = (label) => { const ic = iconOf(label); return ic ? `<span class="sti k-${ic.kind}" aria-hidden="true">${SI.iconFor(label).svg}</span>` : ''; };
  function chips(r, bloodied) {
    const one = (label) => {
      const ic = iconOf(label);
      const at = `data-fun="${esc(`${r.id}|${statusKey(label)}`)}"`;
      if (ic) return `<button type="button" class="chip${icAttrs(ic)} ${at} title="${esc(`${label}. Click: remove`)}" aria-label="${esc(`Remove ${label}`)}">${ic.html}</button>`;
      return `<button type="button" class="chip" ${at} title="Remove ${esc(label)}">${esc(label)} ✕</button>`;
    };
    // a status the fight sets: its icon, or its words
    const auto = (cls, m) => { const ic = iconOf(m); return ic ? `<span class="chip ${cls}${icAttrs(ic)} title="${esc(m)}">${ic.html}</span>` : `<span class="chip ${cls}">${esc(m)}</span>`; };
    const all = Fight.statusesOf(r);
    const bl = bloodied ? FM.bloodiedWord(words()) : '';
    const marks = marksOn(r);
    const owe = owedChips(r);
    const h = (bl ? auto('auto', bl) : '') + marks.map((m) => auto('auto mark', m)).join('')
      + owe.map((m) => auto('auto owe', m)).join('') + all.map(one).join('');
    const names = (bl ? [bl] : []).concat(marks, owe, all);
    // always there, empty or not, so a first status never moves the row's other items (or the order's width)
    return `<span class="chips"${names.length ? ` title="${esc(names.join(', '))}"` : ''}>${h}</span>`;
  }
  // Each strip shows its chips when they all fit; else none, and the row's second line lists every one.
  function fitChips() {
    document.querySelectorAll('#side ol.to > li[data-frow]').forEach((li) => {
      const strip = li.querySelector(':scope > .chips');
      let moved = '';
      if (strip) {
        const kids = Array.from(strip.children);
        kids.forEach((k) => { k.hidden = false; });
        if (kids.length && strip.scrollWidth > strip.clientWidth + 1) {
          moved = kids.map((k) => k.outerHTML).join('');
          kids.forEach((k) => { k.hidden = true; });
        }
      }
      li.dataset.l2st = moved;
      syncLine2(li);
    });
  }
  // A row's second line (final review): what a box needs said (a bad number, damage typed and not applied) and the
  // statuses the row has no room for. Only a row that has any gets one; it is not a row (no data-frow), so the order's
  // least width, the probe's rows and the keyboard pass it by.
  const PENDING = 'Enter applies';
  const statNames = () => ({ fini: titled(words().initiative) || 'Initiative', fmax: `Max ${words().hp || 'HP'}`, fac: words().ac || 'AC' });
  const titled = (w) => (w ? w[0].toUpperCase() + w.slice(1) : '');
  // a box's name for its bad-number line: the row's own, the pool's for its max box, the panel box's label
  function statName(f) {
    if (statNames()[f]) return statNames()[f];
    if (f === 'ffpmax') { const p = poolsShown().boxed[0]; return `Max ${p ? p.label : ''}`; }
    const b = panelBoxes().find((x) => boxStat(x.key) === f);
    return b ? b.label : f;
  }
  function line2Html(id, li) {
    const out = [];
    for (const f of Object.keys(STAT)) {
      if (ui.bad[badKey(STAT[f].k, id)]) out.push(`<span class="badnum" role="status" data-badfor="${f}" title="${esc(statName(f))}">${BAD_NUMBER}</span>`);
    }
    // with no box on the row (#916) the amount is typed in the panel, but the row still says it waits: the panel may
    // be on another row by the time the GM looks (PRENTICE #916 review 1)
    const typed = rowBox() ? ui.pending[id] : String((ui.pe[id] || {}).amount || '').trim();
    if (ui.refused[id]) out.push(`<span class="badnum refnum" role="status">${esc(ui.refused[id].why)}</span>`);
    else if (typed && !(ui.dmg && ui.dmg.on === id)) out.push(`<span class="pendnum" role="status" title="Damage or healing typed, not applied yet">${PENDING}</span>`);
    // the last hit's working (GURPS, Task 12): one line, clipped, all of it in the title
    const hit = (rowById(id) || {}).hit;
    if (hit && hit.line) out.push(`<span class="hitline" title="${esc(hit.line)}">${esc(hit.line)}</span>`);
    out.push(defRollLine2(id));
    out.push(meleeLine2(id));
    if (rowBox()) out.push(dmgLine2(id));
    const st = (li && li.dataset.l2st) || '';
    if (st) out.push(`<span class="l2st">${st}</span>`);
    return out.join('');
  }
  // A row's last defence roll (GURPS, Task 30): "Parry 10: rolled 9, made it by 1", the words saying made or failed and
  // the colour only as well. Information only: nothing waits on it; the row's turn or its next roll replaces it.
  function defRollLine2(id) {
    const r = rowById(id);
    const x = r && r.defRoll;
    if (!x || !defences() || !r.in || r.out || r.kind === 'pc' || r.kind === 'lair') return '';
    const t = GMath.defRollText(x);
    return `<span class="defres ${GMath.defRollMade(x) ? 'made' : 'failed'}" role="status" title="${esc(`${t}. Its last defence, until its turn`)}">${esc(t)}</span>`;
  }
  const L2_CLASSES = /^(?:side-\w+|cur|bench|out)$/;
  function syncLine2(rowOrId) {
    const li = typeof rowOrId === 'string' ? document.querySelector(`#side ol.to > li[data-frow="${CSS.escape(rowOrId)}"]`) : rowOrId;
    if (!li) return;
    const id = li.dataset.frow;
    const html = line2Html(id, li);
    let l2 = li.nextElementSibling && li.nextElementSibling.dataset.row2 === id ? li.nextElementSibling : null;
    // the test probe reads the second lines: a change here refreshes it (probe() is nothing without ?probe=1)
    if (!html) { if (l2) { l2.remove(); RP.probe(); } return; }
    let changed = false;
    if (!l2) { l2 = document.createElement('li'); l2.dataset.row2 = id; li.after(l2); changed = true; }
    l2.className = ['row2', ...Array.from(li.classList).filter((c) => L2_CLASSES.test(c))].join(' ');
    if (l2.dataset.h !== html) { l2.innerHTML = html; l2.dataset.h = html; changed = true; }
    if (changed) RP.probe();
  }
  function counters(r, long) {
    const c = [];
    if (r.lrMax) c.push(`<button type="button" class="cnt ${r.lr ? '' : 'spent'}" data-flr="${esc(r.id)}" title="${r.lr ? 'Spend one Legendary Resistance' : 'None left. Click: back to full'}">${long ? 'Legendary Resistance' : 'LR'} ${r.lr}/${r.lrMax}</button>`);
    if (r.laMax && !long) c.push(`<button type="button" class="cnt ${r.la ? '' : 'spent'}" data-fla="${esc(`${r.id}|1`)}" ${r.la ? '' : 'disabled'} title="Spend one legendary action (they come back on its turn)">LA ${r.la}/${r.laMax}</button>`);
    if (r.laMax && long) c.push(`<span class="cnt">Legendary actions ${r.la}/${r.laMax}</span><button type="button" data-fla="${esc(`${r.id}|1`)}" ${r.la >= 1 ? '' : 'disabled'}>spend 1</button><button type="button" data-fla="${esc(`${r.id}|2`)}" ${r.la >= 2 ? '' : 'disabled'}>spend 2</button>`);
    // a recharge (a breath weapon) is rolled and spent on the creature's own turn, when its panel is up: the panel only,
    // so a boss's row fits beside the open rail at 1280 px (#842). Legendary resistance and actions stay on the row:
    // they are spent on other creatures' turns.
    for (const x of long ? r.recharge || [] : []) {
      const rolled = long && x.rolled ? ` (recharge roll ${x.rolled.roll})` : '';
      c.push(`<button type="button" class="cnt ${x.ready ? '' : 'spent'}" data-frch="${esc(`${r.id}|${x.name}`)}" title="${esc(x.name)}: ${x.ready ? 'ready. Click: spent' : 'spent. Click: ready again'}">${esc(x.name)} ${x.ready ? '✓' : '✗'}${rolled}</button>`);
    }
    return c.join('');
  }

  // A stat box: the state's number, or the words the GM typed that are not one, marked (review F5).
  const BAD_NUMBER = 'Not a number: kept as typed';
  const badKey = (k, id) => `${k}|${id}`;
  function statBox(k, r, value, rest) {
    const key = badKey(k, r.id);
    const bad = ui.bad[key];
    // a newer number (another window, Same for all) replaces the marked words
    if (bad && bad.was !== String(value)) delete ui.bad[key];
    if (!ui.bad[key]) return `<input ${k}="${esc(r.id)}" value="${esc(value)}" ${rest}>`;
    // its words ("Not a number: kept as typed") are on the row's second line, seen at every width (P4.2)
    return `<input ${k}="${esc(r.id)}" value="${esc(bad.words)}" aria-invalid="true" ${rest}>`;
  }

  // A row's pools: GURPS's FP now/[max] (a caster's `✦FP`, an Energy Reserve inside it: `11/14 +4`), CoC's
  // `MP 12 · SAN 55`. Only the pools the row holds a figure in.
  // One boxed pool is all a system has today (GURPS's FP, `data-ffpmax`); the Energy Reserve has no box (its max is
  // the sheet's), so a second boxed pool would still need its own attribute and STAT entry.
  // the reserve's figure is the one an entry spends, so it is what says a row has one (the refusal of e-3 asks the same)
  const hasReserve = (r) => isNum(r.er);
  // Whether a read-out pool shows on this row (the system's `onRow`, Task 38 fix round): 'caster' for a character with
  // spells, or the sides it shows for; none, every row
  function onRow(r, p) {
    if (p.onRow === 'caster') return r.caster === true;
    return Array.isArray(p.onRow) ? p.onRow.includes(sideWord(r)) : true;
  }
  function poolsHTML(r) {
    const { boxed, read } = poolsShown();
    let h = '';
    for (const p of boxed) {
      // a foe's or an ally's box is always drawn, so a blank row's walk is HP max then FP max (Task 23, D2); a PC's only
      // when its sheet holds the pool
      if (r.kind === 'pc' && !isNum(r[p.key]) && !isNum(r[p.max])) continue;
      const fp = p.key === 'fp';
      // the reserve's words are the system's (its pool's label, rules.words)
      const erPool = FM.poolOf(rules().fight || rules(), 'er');
      const er = fp && erPool && hasReserve(r) ? `<span class="er" title="${esc(`${erPool.label} ${r.er}/${isNum(r.erMax) ? r.erMax : '?'}${words().reserveTitle ? `: ${words().reserveTitle}` : ''}`)}"> +${esc(r.er)}</span>` : '';
      const titles = [fromTag(r, p.max) ? `Max ${p.label} ${r[p.max]}${fromTag(r, p.max)}` : '', fp && r.caster ? (words().casterTitle || '') : ''].filter(Boolean);
      const t = titles.length ? ` title="${esc(titles.join('. '))}"` : '';
      const label = fp && r.caster ? `\u2726${p.label}` : p.label;
      h += `<span class="hpv fpv${fp && r.caster ? ' cast' : ''}"${t}>${esc(label)} ${esc(isNum(r[p.key]) ? r[p.key] : '?')}/${statBox('data-ffpmax', r, isNum(r[p.max]) ? r[p.max] : '', `inputmode="numeric" autocomplete="off" aria-label="Maximum ${esc(p.label)} for ${esc(r.gmName)}"`)}${er}</span>`;
    }
    const ro = read.filter((p) => isNum(r[p.key]) && onRow(r, p)).map((p) => `${p.label} ${r[p.key]}`);
    if (ro.length) h += `<span class="pools">${esc(ro.join(' · '))}</span>`;
    return h;
  }

  const SIDE_TITLES = {
    foe: 'An enemy: the players see only what you show',
    neutral: 'Neither side: shown to players like a foe',
    ally: "On the party's side: the players see its name and HP",
  };
  // pc, ally, foe or neutral; a lair action has none
  const sideWord = (r) => (r.kind === 'pc' ? 'pc' : FM.sideOfRow(r));
  function rowHTML(r, f, view) {
    const cur = f.turn === r.id;
    const side = sideWord(r);
    const cls = [cur ? 'cur' : '', r.out ? 'out' : '', r.in ? '' : 'bench', ui.area && ui.sel[r.id] ? 'sel' : '', side ? `side-${side}` : ''].join(' ');
    // the name takes its side's colour; its title keeps the word and the reason, e.g. "Ferrante (neutral: you set it)",
    // and always the name, a lair's too, so a name cut short is whole there (Task 38 fix round)
    // a button (#947: a keyboard GM opens any row's panel), kept out of the Tab walk through a row's boxes (#867, Task 23):
    // Alt+Enter on the row's tick box presses it. A lair row has no boxes, so its name takes a Tab stop of its own.
    const name = `<button type="button" class="nm" tabindex="${r.kind === 'lair' ? 0 : -1}" data-fpeek="${esc(r.id)}" title="${esc(side ? `${r.gmName} (${side === 'pc' ? 'PC' : side}${r.sideFrom ? `: ${r.sideFrom}` : ''}). Show this one's panel` : `${r.gmName}. Show this one's panel`)}">${esc(r.gmName)}</button>`;
    if (r.kind === 'lair') {
      const owners = (r.of || []).map((id) => view.rows.find((x) => x.id === id)).filter(Boolean).map((x) => x.gmName);
      return `<li class="${cls} lair" data-frow="${esc(r.id)}"><span class="tk"></span><span class="ini fixed">20</span>${name}<span class="tag">loses ties${owners.length ? ` · ${esc(owners.join(', '))}` : ''}</span></li>`;
    }
    const tick = ui.area
      ? `<input type="checkbox" data-fsel="${esc(r.id)}" ${ui.sel[r.id] ? 'checked' : ''} ${r.in ? '' : 'disabled'} aria-label="${esc(r.gmName)} is in the area" aria-keyshortcuts="Alt+Enter">`
      : `<input type="checkbox" data-ftick="${esc(r.id)}" ${r.in ? 'checked' : ''} aria-label="${esc(r.gmName)} is in this fight" aria-keyshortcuts="Alt+Enter" title="In this fight. Alt+Enter: show this one's panel">`;
    const tg = toggles();
    const w = words();
    const rn = rowNumbers();
    const tags = [];
    // a row with an HP figure, typed or worked out, is complete (D3d)
    if (!isNum(r.hp)) tags.push('no numbers');
    if (r.temp && tg.temp) tags.push(`+${r.temp} temp`);
    if (r.gone) tags.push('not in the party now');
    let h = `<li class="${cls}" data-frow="${esc(r.id)}"><span class="tk">${tick}</span>`;
    // rolled (D&D): the PC's called-out roll or the foe's modifier; worked out (CoC's DEX, GURPS's Basic Speed): its word
    const iniHint = rolled() ? (r.kind === 'pc' ? 'roll' : sign(r.mod)) : (w.initBox || w.initiative || '');
    const iniTitle = rolled() || !isNum(r.ini) ? '' : ` title="${esc(`${w.initiative || 'Initiative'} ${r.ini}${fromTag(r, 'ini')}`)}"`;
    h += statBox('data-fini', r, isNum(r.ini) ? r.ini : '', `class="ini" placeholder="${esc(iniHint)}" inputmode="${initPlaces() ? 'decimal' : 'numeric'}" autocomplete="off" aria-label="Initiative for ${esc(r.gmName)}"${iniTitle}`);
    h += `${name}${tags.length ? `<span class="tag">${esc(tags.join(' · '))}</span>` : ''}`;
    // how the players know it (#920): a pick of the three, each reached at once, so hiding an unnamed foe never
    // passes through its name (PRENTICE #920 review 1)
    if (r.kind === 'foe') {
      const vis = visOf(r);
      const opt = (k) => `<option value="${k}"${k === vis ? ' selected' : ''}>${k}</option>`;
      h += `<select class="vis vis-${vis}" data-fvis="${esc(r.id)}" aria-label="${esc(`What the players know of ${r.gmName}`)}" title="${esc(VIS_TIPS[vis])}">${opt('named')}${opt('unnamed')}${opt('undetected')}</select>`;
    }
    if (!r.in) return `${h}</li>`;
    if (isNum(r.hp)) {
      const half = ui.area ? !!ui.ahalf[r.id] : r.half;
      // damage typed and left unapplied keeps its words and its mark, "Enter applies" (final review P4.1)
      // as does an entry the row refused (e-3 with no Energy Reserve), its reason on the second line
      const dmgOn = Boolean(ui.dmg && ui.dmg.on === r.id);
      const pend = dmgOn ? ui.dmg.entry : ui.pending[r.id] || (ui.refused[r.id] && ui.refused[r.id].words);
      // a caster's box says how a spell is paid (GURPS's `✦ f-3`)
      const ph = (r.caster && w.casterPlaceholder) || w.entryPlaceholder || '-37/+8/t5';
      // with no ½ beside it, the box is as wide as the system's placeholder, so all of it shows, with a little
      // room after its last letter (Task 37 fix round: it ran into the HP figure)
      const wide = tg.half ? '' : ` style="width: calc(${ph.length}ch + 12px)"`;
      // its title: the words in it, whole (a narrow box clips a long place, Task 25), else what it takes: the system's
      // whole hint where its placeholder is a short one (CoC's `-7 / +3…`), read out as the box's description too, so
      // hovering or a screen reader finds it (Task 38)
      const hint = tg.half ? '' : dmgOn ? DMG_HINT : (w.entryHint || ph);
      // Resisted is a standing state, turned on and off in the panel (#842: the row's Res made a boss's row too wide for
      // the open rail at 1280 px; with no box the row never had one); the box says so while it is on
      const resTip = tg.resisted && r.resisted ? RES_TIP : '';
      const tip = [String(pend || '').trim() || hint, resTip].filter(Boolean).join('. ');
      const desc = hint && w.entryHint ? ` aria-description="${esc(hint)}"` : '';
      if (rowBox()) {
        h += `<input class="hpin${pend && !dmgOn ? ' pending' : ''}${dmgOn ? ' dmg' : ''}${resTip ? ' res' : ''}" data-fhp="${esc(r.id)}" data-tip="${esc(hint)}"${resTip ? ` data-restip="${esc(resTip)}"` : ''} value="${esc(pend || '')}" placeholder="${esc(dmgOn ? DMG_PLACEHOLDER : ph)}"${wide}${tip ? ` title="${esc(tip)}"` : ''}${desc} autocomplete="off" aria-label="Damage or healing for ${esc(r.gmName)}">`;
        if (tg.half) h += `<button type="button" class="tg ${half ? 'on' : ''}" ${ui.area ? 'data-fahalf' : 'data-fhalf'}="${esc(r.id)}" aria-pressed="${!!half}" title="${ui.area ? 'Half for this area: a save' : 'Half: the next hit only (a save)'}">½</button>`;
      } else if (ui.area && tg.half) {
        // the box is in the panel (#916); an area's own ½ stays on the row, where the area's rows are ticked
        h += `<button type="button" class="tg ${half ? 'on' : ''}" data-fahalf="${esc(r.id)}" aria-pressed="${!!half}" title="Half for this area: a save">½</button>`;
      }
    }
    const maxTitle = fromTag(r, 'max') ? ` title="${esc(`Max ${w.hp || 'HP'} ${r.max}${fromTag(r, 'max')}`)}"` : '';
    h += `<span class="hpv"${maxTitle}>${esc(isNum(r.hp) ? r.hp : '?')}/${statBox('data-fmax', r, isNum(r.max) ? r.max : '', `inputmode="numeric" autocomplete="off" aria-label="Maximum HP for ${esc(r.gmName)}"`)}</span>`;
    if (rn.includes('ac')) h += `<span class="acv">${esc(w.ac || 'AC')}${statBox('data-fac', r, isNum(r.ac) ? r.ac : '', `inputmode="numeric" autocomplete="off" aria-label="${esc(w.ac || 'AC')} for ${esc(r.gmName)}"`)}</span>`;
    h += poolsHTML(r);
    h += rowDefencesHTML(r, cur);
    h += rowManoeuvreHTML(r, cur);
    h += rowMeleeHTML(r, view);
    h += rowAimHTML(r, cur);
    if (tg.gun) h += `<button type="button" class="tg ${r.gun ? 'on' : ''}" data-fgun="${esc(r.id)}" aria-pressed="${!!r.gun}" title="${esc(w.gunTitle || '')}">${esc(w.gun || 'gun')}</button>`;
    h += chips(r, view.bloodied.has(r.id));
    h += statusSelect(r);
    if (ui.other[r.id]) h += `<input class="other" data-fother="${esc(r.id)}" placeholder="${esc(OTHER_STATUS_PLACEHOLDER)}" autocomplete="off" aria-label="A status for ${esc(r.gmName)}, typed">`;
    if (r.kind === 'foe') h += `<button type="button" class="tg ${r.out ? 'on' : ''}" data-fout="${esc(r.id)}" aria-pressed="${!!r.out}">${r.out ? 'Back in' : 'Out'}</button>`;
    // one more of this note (Stage Task 13): a numbered copy with the same note, portrait and figures
    if (r.kind === 'foe' && r.note) h += `<button type="button" class="tg fmore" data-fmore="${esc(r.id)}" title="${esc(`One more ${r.name}: a numbered copy with the same figures`)}" aria-label="${esc(`One more ${r.name}`)}">+1</button>`;
    if (tg.deathSaves && (r.kind === 'pc' || r.kind === 'ally') && (r.conds || []).includes('Down')) {
      const ds = r.ds || { s: 0, f: 0 };
      h += `<span class="ds">Saves <button type="button" data-fds="${esc(`${r.id}|s`)}" title="Death save successes (click: one more)">✓${ds.s}</button><button type="button" data-fds="${esc(`${r.id}|f`)}" title="Death save failures (click: one more)">✗${ds.f}</button></span>`;
    }
    if (tg.counters) h += counters(r, false);
    return `${h}</li>`;
  }

  // ------------------------------------------------------------------ drawing: the acting panel (§6.5)
  function foeInfo(r, d) {
    for (const b of d.beats) for (const fo of b.foes || []) if (fo.key === r.foeKey) return fo;
    for (const b of d.beats) for (const fo of b.foes || []) if (r.note && fo.note === r.note) return fo;
    const c = (model().cast || []).find((x) => x.note === r.note);
    return (c && c.foe) || null;
  }
  function actingOf(f) {
    if (ui.peekTurn !== f.turn) { ui.peek = null; ui.aodAsk = null; ui.peekTurn = f.turn; }
    return FM.actingRow({ ...f, rows: f.view.rows }, ui.peek);
  }
  function actingHTML(d) {
    const f = d.fight;
    const { row: r, why } = actingOf(f);
    // the cards owed, every row's, at the top of the panel whichever row it shows (Task 13)
    const open = `<div class="act" id="acting">${cardsHTML(f)}`;
    if (!r) return `${open}<p class="note">The acting creature\'s panel shows here once a foe is in the fight.</p></div>`;
    const cur = f.view.rows.find((x) => x.id === f.turn);
    const whyText = {
      picked: 'picked',
      acting: 'acting now',
      'last-foe': `last foe to act · ${cur ? first(cur.gmName) : ''}'s turn`,
      'next-foe': `next foe to act · ${cur ? first(cur.gmName) : ''}'s turn`,
      'first-foe': 'first foe in the order',
    }[why] || '';
    const head = (title) => `<div class="ah"><span class="why">${esc(whyText)}</span><h3>${esc(title)}</h3>${r.note ? RP.link(r.note, 'note') : ''}</div>`;
    if (r.kind === 'lair') {
      const owners = (r.of || []).map((id) => f.view.rows.find((x) => x.id === id)).filter(Boolean);
      return `${open}${head('Lair action')}<p class="note">Initiative 20, losing ties.</p>${owners.map((o) => {
        const info = foeInfo(o, d);
        return `<div class="stats"><h4 class="lab">${esc(o.gmName)}'s lair</h4>${(info && info.lairActionsHtml) || '<p class="warn">The block names lair actions but lists none the sheet can find.</p>'}</div>`;
      }).join('') || '<p class="warn">No foe with lair actions is in the fight.</p>'}</div>`;
    }
    const w = words();
    const q = (v) => (isNum(v) ? v : '?');
    // the read-outs: HP (its tag when worked out), AC and the rolled initiative where the system has them, each pool,
    // and the boxes the system reads out (CoC's DEX; GURPS's Basic Speed and Dodge)
    const reads = [`HP ${q(r.hp)}/${q(r.max)}${r.temp ? ` +${r.temp}` : ''}${fromTag(r, 'max')}`];
    if (rowNumbers().includes('ac')) reads.push(`${words().ac || 'AC'} ${q(r.ac)}`);
    if (rolled()) reads.push(`Init ${isNum(r.ini) ? r.ini : '—'} (${sign(r.mod)})`);
    for (const p of FM.poolsOf(rules().fight || rules())) {
      if (isNum(r[p.key]) || isNum(r[p.max])) reads.push(`${p.label} ${q(r[p.key])}${p.max ? `/${q(r[p.max])}` : ''}${fromTag(r, p.max)}`);
    }
    // a defence read out (GURPS's Dodge) is the figure as it stands, the row's readout's (Tired halves it here too)
    const D = defences();
    const live = D && r.kind !== 'lair' ? GMath.liveDefences(r, D) : null;
    const titles = [];
    for (const b of panelBoxes().filter((x) => x.readout)) {
      const d = live && live[b.key];
      const fig = d && d.base !== null ? (d.value === null ? '\u2013' : d.value) : shownFigure(r[Fight.STAT_FIELDS[b.key][0]]) || '?';
      // a read-out shown only once it has a figure (GURPS's Skill, Task 36): a foe from the vault seldom has one
      if (b.readout === 'set' && fig === '?') continue;
      reads.push(`${b.label} ${fig}${fromTag(r, b.key)}`);
      titles[reads.length - 1] = d && d.base !== null && d.causes.length ? d.title : '';
    }
    const nums = reads.map((x, i) => `<span${titles[i] ? ` title="${esc(titles[i])}"` : ''}>${esc(x)}</span>`);
    const blWord = f.view.bloodied.has(r.id) ? FM.bloodiedWord(w) : '';
    if (blWord) nums.push(`<span class="bl">${esc(blWord)}</span>`);
    for (const m of marksOn(r)) nums.push(`<span class="mk">${esc(m)}</span>`);
    nums.push(...shockHTML(r));
    // every status, the ones the row's strip had no room for too; a click removes it, as on the row
    for (const x of Fight.statusesOf(r)) nums.push(`<button type="button" class="st" data-fun="${esc(`${r.id}|${statusKey(x)}`)}" title="Remove ${esc(x)}">${iconBefore(x)}${esc(x)} ✕</button>`);
    const ctr = counters(r, true);
    nums.push(sameHTML(f, r));
    // Three direct buttons, never a cycle: foe to neutral by one click must not pass through ally (an ally that
    // is seen shows its name and HP on the players' screen). Ally is last, each says what it does (P-A3).
    if (r.kind !== 'pc') {
      const now = FM.sideOfRow(r);
      nums.push(`<span class="sideSw" role="group" aria-label="Side"><span class="lab">Side:</span>${FM.SIDES.map((x) => `<button type="button" class="tg" data-fside="${x}" data-fsiderow="${esc(r.id)}" aria-pressed="${x === now}" title="${esc(SIDE_TITLES[x])}">${x}</button>`).join('')}</span>`);
    }
    let body = '';
    if (r.kind === 'pc') {
      body = `<p class="note">Players run their own sheets. ${toHitButton('acToHit', r.id)}</p>`;
      // a caster PC's spells as the sheet writes them, folded (the acting panel is where the GM looks mid-cast)
      const pc = (model().pcs || []).find((x) => x.note === r.note);
      if (pc && pc.spellsHtml) body += `<details class="fold spells" data-fspells="${esc(pc.note)}" ${ui.spellsOpen[pc.note] ? 'open' : ''}><summary>Spells (from ${esc(first(pc.name))}'s sheet)</summary><div class="stats">${pc.spellsHtml}</div></details>`;
    }
    else {
      const info = foeInfo(r, d);
      // a row with no note (typed in the fight) has no vault to fill: its numbers are typed here (final review O4)
      const nonum = isNum(r.hp) ? '' : !r.note ? `${r.name}: no numbers yet: type them here`
        : ((info && info.prepNote) || `${r.name}: no numbers in the vault: type them here, or fill them in prep`);
      if (nonum) body += `<p class="warn">${esc(nonum)}</p>`;
      if (info && info.statsHtml) body += `<div class="stats">${info.statsHtml}</div>`;
      // D&D says when a row with numbers has no block; CoC and GURPS do not: a row with HP is complete (D3d)
      else if (!nonum && (w.noBlock ?? FM.DND_NO_BLOCK)) body += `<p class="warn">${esc(w.noBlock ?? FM.DND_NO_BLOCK)}</p>`;
    }
    return `${open}${head(r.gmName)}<div class="nums">${nums.join('')}</div>${ctr ? `<div class="nums ctr">${ctr}</div>` : ''}${boxesHTML(r)}${weaponsHTML(r)}${panelManoeuvreHTML(r)}${panelDefencesHTML(r)}${hitChipsHTML(r)}${panelDmgHTML(f, r)}${trackHTML(r)}${body}</div>`;
  }
  // Same for all (Task 23, D3): its number is how many of the group will take something (FM.sameForAllCount, field by
  // field); disabled, with its reason written beside it, while this row has nothing to copy or no copy can take it.
  function sameHTML(f, r) {
    if (r.kind === 'pc' || r.kind === 'lair' || !FM.groupMates(f.view.rows, r).some((x) => x !== r)) return '';
    const keys = Fight.statKeysOf(FM.rulesOf(f));
    if (!FM.copyHolds(r, keys)) {
      return `<span class="samebox"><button type="button" class="tg same" data-fsame="${esc(r.id)}" disabled title="Nothing to copy yet: type a number on this row first">Same for all</button><span class="samewhy">${SAME_FIRST}</span></span>`;
    }
    const n = FM.sameForAllCount(f.view.rows, r, keys);
    if (!n) {
      return `<span class="samebox"><button type="button" class="tg same" data-fsame="${esc(r.id)}" disabled title="Every copy holds these numbers already, typed its own, or is hurt or given a status">Same for all</button><span class="samewhy">${SAME_NONE}</span></span>`;
    }
    return `<button type="button" class="tg same" data-fsame="${esc(r.id)}" title="Copy these numbers (and the HP they give) to the others of this group nobody has typed into, hurt or given a status">Same for all ${n}</button>`;
  }
  const SAME_FIRST = 'Type a number first';
  const SAME_NONE = 'No copy can take these';
  // ---- GURPS's defences (Task 14): each as it stands this turn, and a tap rolls it; the GM can ignore all of it ----
  // A defence's button: "Parry 9" (the figure now), "Block used", "Block again?" once a used Block was tapped. `at` is
  // its attribute: `data-fdef` on the row, `data-fpdef` in the panel, each "row|defence".
  function defenceButton(r, d, at) {
    const key = `${r.id}|${d.key}`;
    const ask = d.key === 'block' && d.used && ui.blockAsk === r.id;
    const text = ask ? `${d.label} again?` : d.used ? `${d.label} used` : `${d.label} ${d.value === null ? '\u2013' : d.value}`;
    const off = d.value === null || ui.defRolling[key];
    const tail = d.value === null ? '' : ask ? '. Tap again: roll a second Block' : d.used ? '. Tap: asks before a second Block' : '. Tap: roll it';
    const cls = ['def', d.causes.length ? 'moved' : '', d.used ? 'used' : '', ask ? 'ask' : ''].filter(Boolean).join(' ');
    return `<button type="button" class="${cls}" ${at}="${esc(key)}" ${off ? 'disabled' : ''} title="${esc(`${d.title}${tail}`)}" aria-label="${esc(`${text} for ${r.gmName}`)}">${esc(text)}</button>`;
  }
  // ---- GURPS's manoeuvre chip (Task 15): the row's word (a tap shows its panel), the panel's one button per manoeuvre ----
  const chipsOf = () => { const D = defences(); return D && Array.isArray(D.chips) ? D.chips : null; };
  const counted = (r) => (r.manoeuvre === 'aim' && r.aim > 1 ? ` ${r.aim}` : r.manoeuvre === 'evaluate' && r.evaluate > 1 ? ` ${r.evaluate}` : '');
  function rowManoeuvreHTML(r, acting) {
    const cs = chipsOf();
    if (!cs || r.kind === 'lair' || !r.in || r.out) return '';
    const c = cs.find((x) => x.key === r.manoeuvre);
    if (!c && !acting) return '';
    const text = c ? `${c.short}${counted(r)}` : '+ manoeuvre';
    const full = c ? `${c.name}${r.aodDefence ? ` (${r.aodDefence})` : ''}${counted(r)}` : '';
    const ahead = c && r.manAhead ? ', set off its turn: for its next turn' : '';
    return `<button type="button" class="tg man ${c ? 'on' : ''}" data-fmanrow="${esc(r.id)}" title="${esc(c ? `${full}${ahead}. Tap: show its panel to change it` : "Manoeuvre: tap to choose it in the panel")}" aria-label="${esc(`Manoeuvre for ${r.gmName}: ${c ? full : 'none'}`)}">${esc(text)}</button>`;
  }
  function panelManoeuvreHTML(r) {
    const cs = chipsOf();
    const D = defences();
    if (!cs || r.kind === 'lair') return '';
    const on = (k) => r.manoeuvre === k;
    // any row, any time (Task 37): a manoeuvre forgotten before Next is set afterwards; it stands until the row's next turn
    const btn = (c) => `<button type="button" class="tg ${on(c.key) ? 'on' : ''}" data-fman="${esc(`${r.id}|${c.key}`)}" aria-pressed="${on(c.key)}" title="${esc(on(c.key) ? `${c.name}: tap to take it back` : c.name)}">${esc(c.name)}${on(c.key) ? esc(counted(r)) : ''}</button>`;
    const aod = on('all-out defence') || ui.aodAsk === r.id;
    const which = aod ? `<span class="lab">Which defence:</span>${GMath.DEFENCE_KEYS.map((k) => `<button type="button" class="tg ${on('all-out defence') && r.aodDefence === k ? 'on' : ''}" data-fmand="${esc(`${r.id}|${k}`)}" aria-pressed="${on('all-out defence') && r.aodDefence === k}">${esc(D.names[k] || k)}</button>`).join('')}` : '';
    return `<div class="pman" role="group" aria-label="Manoeuvre"><span class="lab">Manoeuvre:</span>${cs.map(btn).join('')}${which}</div>`;
  }
  // A manoeuvre tapped: the pick again takes it back; All-Out Defence waits for its defence.
  function pickManoeuvre(rowId, key, defence) {
    const r = rowById(rowId);
    if (!r) return;
    const same = r.manoeuvre === key && (key !== 'all-out defence' || !defence || r.aodDefence === defence);
    ui.aodAsk = key === 'all-out defence' && !same && !defence ? rowId : null;
    if (key === 'all-out defence' && !defence && !same) { RP.render(); RP.focusTo(attr('data-fman', `${rowId}|${key}`)); return; }
    F({ type: 'manoeuvre', row: rowId, name: same ? null : key, ...(defence && !same ? { defence } : {}) });
    RP.focusTo(attr(defence ? 'data-fmand' : 'data-fman', defence ? `${rowId}|${defence}` : `${rowId}|${key}`));
  }
  // The row's readout: a foe's or an ally's main combat skill (Task 36), a plain figure the GM rolls against at the
  // table, and its defences that have a figure, each its own Defend button [H2]. A PC has none. The acting row attacks:
  // with a Skill it shows that in place of its defence buttons (the panel's Defend line keeps them), so it is no wider
  // than before (the coordinator's ruling, Task 36 fix round); with none, its defences as before.
  function rowDefencesHTML(r, acting) {
    const D = defences();
    if (!D || r.kind === 'pc' || r.kind === 'lair' || !r.in || r.out) return '';
    const live = GMath.liveDefences(r, D);
    const shown = acting && isNum(r.skill) ? [] : GMath.DEFENCE_KEYS.map((k) => live[k]).filter((d) => d.base !== null);
    const skill = isNum(r.skill) ? `<span class="skill" title="${esc(`Skill ${r.skill}: its main combat skill; To-hit opens on it`)}">${esc(`Skill ${r.skill}`)}</span>` : '';
    // one "rolled" box for a defence rolled at the table (Task 37): type it, then tap the defence it was for. Not on the
    // acting row, which attacks rather than defends (its panel has one), so the order needs no more width than before
    const defs = shown.length ? `${shown.map((d) => defenceButton(r, d, 'data-fdef')).join('')}${acting ? '' : defTypedBox(r, 'def')}` : '';
    return skill || defs ? `<span class="defs">${skill}${defs}</span>` : '';
  }
  // The panel's: every defence's button and the retreat toggle; a PC's sheet figures, for reference, with no button.
  function panelDefencesHTML(r) {
    const D = defences();
    if (!D || r.kind === 'lair') return '';
    const live = GMath.liveDefences(r, D);
    const all = GMath.DEFENCE_KEYS.map((k) => live[k]);
    if (r.kind === 'pc') {
      // "From the sheet" only for what the sheet holds; a figure worked out or typed in the fight says so instead
      const had = all.filter((d) => d.base !== null);
      const typed = (d) => Boolean(r.typedKeys && r.typedKeys[d.key]);
      const sheet = had.filter((d) => !d.from && !typed(d));
      const other = had.filter((d) => d.from || typed(d));
      if (!had.length) return '';
      // a sheet with several Parry lines shows them all (`Parry: Axe 13, Karate 12`)
      const words = (d) => (d.key === 'parry' && Array.isArray(r.parryLines) && r.parryLines.length > 1 ? `${d.label}: ${r.parryLines.join(', ')}` : `${d.label} ${d.base}`);
      return `<div class="pdefs pc">${sheet.length ? `<span class="lab">From the sheet:</span>${sheet.map((d) => `<span class="sheetdef">${esc(words(d))}</span>`).join('')}` : ''}`
        + `${other.map((d) => `<span class="pcdef">${esc(`${d.label} ${d.base} (${d.from || 'typed'})`)}</span>`).join('')}</div>`;
    }
    const rt = live.retreat;
    const retreat = `<button type="button" class="tg retreat ${rt.on ? 'on' : ''}" data-fretreat="${esc(r.id)}" aria-pressed="${rt.on}" ${rt.allowed ? '' : 'disabled'}`
      + ` title="${esc(rt.allowed ? 'Retreat: tap to turn on, until its turn' : `No retreat: ${rt.why}`)}">Retreat</button>`;
    return `<div class="pdefs" role="group" aria-label="Defend"><span class="lab">Defend:</span>${all.map((d) => defenceButton(r, d, 'data-fpdef')).join('')}${defTypedBox(r, 'pdef')}${retreat}</div>`;
  }
  // one number for the foe, shown in both boxes; the row's reads as a place to type, as the panel's does (PRENTICE I1)
  const defTypedBox = (r, at) => typedBox(`${at}|${r.id}`, `A defence rolled at the table for ${r.gmName}`, 'Rolled at the table: type the 3d6 total, then tap Dodge, Parry or Block, here or in the panel (Enter takes it when only one is open)',
    false, 'rolled', at === 'def');
  // Enter in a defence's "rolled" box: the one defence open takes it; with several, focus goes to the first, for a tap.
  function defTypedEnter(at, rowId) {
    const D = defences();
    const r = rowById(rowId);
    if (!D || !r) return;
    const open = GMath.DEFENCE_KEYS.map((k) => GMath.liveDefences(r, D)[k]).filter((d) => d.value !== null && d.base !== null);
    const data = at === 'def' ? 'data-fdef' : 'data-fpdef';
    if (open.length === 1) { defend(rowId, open[0].key, data); return; }
    // several open: which one is the GM's to say. Focus stays in the box (a second Enter can fire nothing), one line says so
    const v = String(ui.typed[`def|${rowId}`] || '').trim();
    if (open.length) RP.note(`${v}: tap the defence it was for.`, { id: `typed:def:${rowId}:${v}` });
  }
  // A defence tapped: the server rolls it against the figure as it stands; the result is logged by the reducer. A
  // used Block asks once ("Block again?"), then the next tap rolls it. Focus stays on the button tapped.
  function defend(rowId, key, at) {
    const f = state().fight;
    const D = defences();
    const r = rowById(rowId);
    if (!f || !D || !r || r.kind === 'pc') return;
    const d = GMath.liveDefences(r, D)[key];
    const k = `${rowId}|${key}`;
    if (!d || d.value === null || ui.defRolling[k]) return;
    const sel = attr(at, k);
    if (d.used && ui.blockAsk !== rowId) { ui.blockAsk = rowId; RP.render(); RP.focusTo(sel); return; }
    const again = d.used;
    // the roll made at the table, typed in the row's or the panel's box (Task 37)
    const tk = `${at === 'data-fdef' ? 'def' : 'pdef'}|${rowId}`;
    const spec = withTyped({ against: d.value }, tk);
    if (!spec) return;
    const typed = spec.typed !== undefined;
    ui.blockAsk = null;
    ui.defRolling[k] = true;
    RP.render();
    roll([spec]).then(([res]) => {
      delete ui.defRolling[k];
      const now = state().fight;
      const x = now && now.id === f.id ? rowById(rowId) : null;
      // the figure moved while the roll was out (a status, another window): the roll is not sent, and the page says so
      const moved = x ? GMath.defenceMoved(GMath.liveDefences(x, D)[key], res && res.target) : null;
      if (moved) { RP.note(`${viewName(rowId) || x.name}: ${moved}.`, { kind: 'bad' }); RP.render(); RP.focusTo(sel); return; }
      if (x) {
        if (typed) delete ui.typed[typedKey(tk)];
        RP.dispatch({ fight: f.id, type: 'defendRolled', row: rowId, defence: key, result: res, ...(again ? { again: true } : {}) });
        RP.focusTo(sel);
      } else RP.render();
    }, (e) => { delete ui.defRolling[k]; rollFailed(e, typed); RP.render(); });
  }
  // ---- CoC's melee on the target's row (Task 16): Dodge or Fight Back, the dice before the roll, the levels compared ----
  // The attacker: the row picked (its panel shown), else the one whose turn it is; a live row, or none.
  function attackerOf(rows, f) {
    // the order's measure (measureRows) names its own attacker
    if (ui.measure) return ui.measure.attacker;
    const live = (r) => Boolean(r) && r.in && !r.out && r.kind !== 'lair';
    const picked = ui.peek ? rows.find((x) => x.id === ui.peek) : null;
    if (live(picked)) return picked;
    const cur = rows.find((x) => x.id === f.turn);
    return live(cur) ? cur : null;
  }
  // The dice on a melee attack on the row now: the GM's stepper, else the row's own (outnumbered, Prone).
  function diceNow(r, C) {
    const auto = CMath.attackDice(r, C, 'melee');
    const set = ui.mdice[r.id];
    const net = isNum(set) ? set : auto.net;
    return { net, why: net > 0 && auto.net > 0 ? auto.why : [], byHand: net !== auto.net };
  }
  const diceShort = (n) => (n > 0 ? `+${n}` : n < 0 ? `\u2212${-n}` : '0');
  // A turn moved or the fight changed: the stepper's dice go, and an open exchange closes (nothing is logged).
  function syncMelee(f) {
    if (ui.meleeTurn !== `${f.id}:${f.turn}`) {
      ui.mdice = {}; ui.melee = null; ui.shot = null; ui.shotMem = {}; ui.atkFor = null; ui.mdOpen = {}; ui.meleeTurn = `${f.id}:${f.turn}`;
      // a roll typed at the table for a defence, a melee side, a shot or a dive and never sent is this turn's only
      // (Task 37): it never lands on a later one. A card's box goes with its card.
      for (const k of Object.keys(ui.typed)) if (!/^(?:card|bout)\|/.test(k)) delete ui.typed[k];
    }
    const live = (id) => { const x = rowById(id); return x && x.in && !x.out; };
    const sh = ui.shot;
    if (sh && (sh.fight !== f.id || !live(sh.target) || !live(sh.shooter))) ui.shot = null;
    else if (sh) proneSync(sh);
    const m = ui.melee;
    if (!m) return;
    if (m.fight !== f.id || !live(m.target) || !live(m.attacker)) ui.melee = null;
  }
  // The target's buttons: Dodge and Fight Back (an NPC's or creature's default first, marked; a PC's both, neither
  // marked), and the − / + stepper with the dice on the attack. None on an Out row or a benched one. The attacker's
  // own row holds only its "atk" box, an NPC's or creature's (Task 38): its roll is one roll whichever row it attacks,
  // so each target's row holds only its own side's box and the row is one box narrower.
  function rowMeleeHTML(r, view) {
    const C = cocRules();
    if (!C || r.kind === 'lair' || !r.in || r.out) return '';
    const f = state().fight;
    const A = attackerOf(view.rows, f);
    if (!A) return '';
    if (A.id === r.id) {
      if (A.kind === 'pc') return '';
      return `<span class="melee">${typedBox(`matk|${A.id}`, `${A.gmName}'s attack, rolled at the table`,
        `Rolled at the table? Type ${A.gmName}'s d100 attack, then tap Dodge or Fight Back on the row it attacks; or leave it empty to have it rolled`,
        Boolean(ui.melee && ui.melee.rolling), 'atk', true)}</span>`;
    }
    const m = ui.melee && ui.melee.target === r.id ? ui.melee : null;
    const dflt = r.kind === 'pc' ? null : (C.defaultResponse || 'fightBack');
    const order = dflt ? [dflt, ...CMath.RESPONSES.filter((k) => k !== dflt)] : CMath.RESPONSES.slice();
    const btn = (k) => {
      const on = Boolean(m && m.response === k);
      const title = `${A.gmName} attacks; ${r.gmName} ${CMath.RESPONSE_WORDS[k].toLowerCase()}${k === dflt ? ' (the usual for an NPC or creature)' : ''}`;
      return `<button type="button" class="tg mel${k === dflt ? ' dflt' : ''}${on ? ' on' : ''}" data-fmelee="${esc(`${r.id}|${k}`)}" aria-pressed="${on}"`
        + `${m && m.rolling ? ' disabled' : ''} title="${esc(title)}">${esc(CMath.RESPONSE_NAMES[k])}</button>`;
    };
    // the dice (Task 38): one fixed-width button with the net on it (± at none); a tap opens the − n + stepper on the
    // row's second line, so the row is as wide with dice as without and the split never moves. The order's measure
    // draws the widest figure, −2.
    const { d, cap, words } = diceShown(r, C);
    const shown = ui.measure ? -cap : d.net;
    const open = Boolean(ui.mdOpen[r.id]);
    const step = `<button type="button" class="mdopen${shown ? ' some' : ''}${open ? ' on' : ''}" data-fmdopen="${esc(r.id)}" aria-pressed="${open}"`
      + ` aria-label="${esc(`Dice on a melee attack on ${r.gmName}: ${words}`)}" title="${esc(`${words}. Tap: set the dice`)}">${shown ? esc(diceShort(shown)) : '\u00b1'}</button>`;
    // Shoot (Task 19): the strip of chips opens on the second line; an attacker that can shoot only
    const shoot = C.firearm && CMath.canShoot(A)
      ? `<button type="button" class="tg mel shoot${ui.shot && ui.shot.target === r.id ? ' on' : ''}" data-fshoot="${esc(r.id)}" aria-pressed="${Boolean(ui.shot && ui.shot.target === r.id)}" title="${esc(`${A.gmName} shoots at ${r.gmName}`)}">Shoot</button>`
      : '';
    // the target's side rolled at the table (Task 37): its "def" box, an NPC's or creature's, typed before the tap on
    // Dodge or Fight Back; the attacker's "atk" is on the attacker's own row (Task 38). With that one drawn and empty,
    // Enter here goes to it first, so a side rolled at the table is never rolled again by the server (Task 37 fix round)
    const busy = Boolean(m && m.rolling);
    const waits = A.kind !== 'pc' ? `; with ${A.gmName}'s atk empty, Enter goes there first` : '';
    const typed = r.kind !== 'pc' ? typedBox(`mdef|${r.id}`, `${r.gmName}'s defence, rolled at the table`,
      `Rolled at the table? Type ${r.gmName}'s d100, then tap Dodge or Fight Back${dflt ? ` (Enter: ${CMath.RESPONSE_NAMES[dflt]}${waits})` : ''}; or leave it empty to have it rolled`,
      busy, 'def', true) : '';
    return `<span class="melee">${order.map(btn).join('')}${step}${typed}${shoot}</span>`;
  }
  // The dice on a melee attack on the row: the open exchange's, else the stepper's or the row's own.
  function diceShown(r, C) {
    const m = ui.melee && ui.melee.target === r.id ? ui.melee : null;
    const d = m ? { net: m.net, why: m.why, byHand: m.byHand } : diceNow(r, C);
    return { m, d, cap: isNum(C.maxDice) ? C.maxDice : 2, words: CMath.diceText(d.net, d.why, d.byHand) || 'no bonus or penalty dice' };
  }
  // The − n + stepper, opened from the row's dice button onto its second line (Task 38); held still while the row's
  // exchange is open.
  function diceStepHTML(r, C) {
    const { m, d, cap, words } = diceShown(r, C);
    const lock = m ? ' disabled' : '';
    return `<span class="mdice" role="group" aria-label="${esc(`Dice on a melee attack on ${r.gmName}`)}"><span class="mnote">dice</span>`
      + `<button type="button" data-fmdice="${esc(`${r.id}|-1`)}"${d.net <= -cap ? ' disabled' : lock} aria-label="${esc(`One die less on an attack on ${r.gmName}`)}" title="A penalty die, or one bonus die less">\u2212</button>`
      + `<span class="mdn${d.net ? ' some' : ''}" title="${esc(`${words} on the next melee attack on ${r.gmName}`)}">${esc(diceShort(d.net))}</span>`
      + `<button type="button" data-fmdice="${esc(`${r.id}|1`)}"${d.net >= cap ? ' disabled' : lock} aria-label="${esc(`One die more on an attack on ${r.gmName}`)}" title="A bonus die, or one penalty die less">+</button></span>`;
  }
  // Enter in a melee box. In a target's "def": with the attacker's "atk" drawn and empty (NPC against NPC), focus goes
  // to it first, the quieter way to wait for both, so a side rolled at the table is never rolled again by the server
  // (Task 37 fix round); else an NPC's or creature's usual response takes it. In the attacker's "atk" (on its own row
  // since Task 38): when a "def" sent focus here, Enter goes on with that row while this attacker still acts and that
  // "def" still holds a number; else the number waits for the tap on the row it attacks, the GM's to pick, and one line
  // says so (Task 38 fix round). A PC target waits for the GM's tap.
  function meleeTypedEnter(rowId, kind) {
    const C = cocRules();
    const f = state().fight;
    if (!C || !f) return;
    const A = attackerOf(f.rows, f);
    if (!A) return;
    if (kind === 'matk') {
      // kept until the exchange is sent or the turn moves, so a number the server refused can be typed again
      const m = ui.atkFor;
      const t = m && m.attacker === A.id && A.id === rowId ? rowById(m.target) : null;
      const def = t ? typedNumber(`mdef|${t.id}`) : null;
      if (!t || def === null || def === undefined || !document.querySelector(attr('data-ftyped', `mdef|${t.id}`))) {
        ui.atkFor = null;
        const v = typedNumber(`matk|${rowId}`);
        if (isNum(v)) RP.note(`${v}: tap the row it attacks.`, { id: `typed:matk:${rowId}:${v}` });
        return;
      }
      rowId = t.id;
    }
    const r = rowById(rowId);
    if (!r || r.id === A.id) return;
    const atk = `matk|${A.id}`;
    if (document.querySelector(attr('data-ftyped', atk)) && typedNumber(atk) === null) { ui.atkFor = { target: r.id, attacker: A.id }; RP.focusTo(attr('data-ftyped', atk)); return; }
    if (r.kind !== 'pc') { meleeStart(rowId, C.defaultResponse || 'fightBack'); return; }
    RP.focusTo(attr('data-fmelee', `${rowId}|${CMath.RESPONSES[0]}`));
  }
  // The acting row's aim (Task 19): declared on its turn, for a shot next round; none once it aims this round.
  function rowAimHTML(r, cur) {
    const C = cocRules();
    const f = state().fight;
    if (!C || !C.firearm || !cur || !(f.started || ui.measure) || r.kind === 'lair' || !r.in || r.out || !CMath.canShoot(r)) return '';
    if (r.aiming && r.aiming.round === f.round) return '';
    return `<button type="button" class="tg mel" data-faim="${esc(r.id)}" title="Aimed">aim</button>`;
  }
  // The row's second line: its outnumbered and Prone notes, and the exchange while one is open on it.
  function meleeLine2(id) {
    const C = cocRules();
    const r = rowById(id);
    if (!C || !r || !r.in || r.out || r.kind === 'lair') return '';
    const out = [];
    // the dice stepper its button opened (Task 38), while the row is a target
    if (ui.mdOpen[id]) {
      const f = state().fight;
      const A = f && attackerOf(f.rows, f);
      if (A && A.id !== id) out.push(diceStepHTML(viewRow(id), C));
    }
    if (ui.melee && ui.melee.target === id) out.push(exchangeHTML(ui.melee));
    if (ui.shot && ui.shot.target === id) out.push(shotHTML(ui.shot));
    // the firearm marks (Task 19): the attack a dive lost, a slow weapon's counter, a declared aim (tapped: it moved)
    if (r.lostAttack) out.push(`<span class="mnote lost${r.lostAttack.on ? ' now' : ''}">${esc(CMath.lostText(r.lostAttack))}</span>`);
    // each slow gun's counter, a tap when the GM says it is ready now
    for (const c of Array.isArray(r.reload) ? r.reload : []) out.push(`<button type="button" class="tg mout" data-freload="${esc(`${id}|${c.gun}`)}" title="Tap: ready now">${esc(CMath.reloadText(c, r))}</button>`);
    if (r.aiming) out.push(`<button type="button" class="tg mout on" data-faimoff="${esc(id)}" aria-pressed="true" title="Aimed: tap if it moves">aiming</button>`);
    const n = CMath.rowNotes(r, C);
    if (n.outnumbered) {
      const off = Boolean(r.outnumberedOff);
      out.push(`<span class="mnote">${esc(n.outnumbered)}</span><button type="button" class="tg mout${off ? ' on' : ''}" data-fmout="${esc(id)}" aria-pressed="${off}"`
        + ' title="Tap if this one is never outnumbered">never outnumbered</button>');
    }
    if (n.prone) out.push(`<span class="mnote">${esc(n.prone)}</span>`);
    return out.join('');
  }
  const viewRow = (id) => { const f = RP.derived().fight; return (f && f.view && f.view.rows.find((x) => x.id === id)) || rowById(id); };
  // The exchange: who attacks with which dice, each side's roll or the PC's level buttons, the Build hint, and ✕.
  function exchangeHTML(m) {
    const A = viewRow(m.attacker);
    const D = viewRow(m.target);
    if (!A || !D) return '';
    const name = (x) => x.gmName || x.name;
    const dt = CMath.diceText(m.net, m.why, m.byHand);
    const side = (part, row, res) => {
      if (row.kind === 'pc') {
        return `<span class="mlv" role="group" aria-label="${esc(`${name(row)}'s level`)}">${CMath.TAP_LEVELS.map((l) => `<button type="button" class="tg${res && res.level === l ? ' on' : ''}"`
          + ` data-fmlvl="${esc(`${m.target}|${part}|${l}`)}" aria-pressed="${Boolean(res && res.level === l)}">${esc(CMath.levelName(l))}</button>`).join('')}</span>`;
      }
      return `<b class="mres">${m.rolling ? 'rolling\u2026' : res ? esc(CMath.sideText(res)) : ''}</b>`;
    };
    const builds = [A, D].map((x) => `${name(x)} ${isNum(x.build) ? x.build : '?'}`).join(', ');
    return `<span class="mx" role="group" aria-label="Melee exchange"><span>${esc(`${name(A)}${dt ? `, ${dt}` : ''}:`)}</span>${side('attack', A, m.attack)}`
      + `<span>${esc(`\u00b7 ${name(D)} ${CMath.RESPONSE_WORDS[m.response]}:`)}</span>${side('defence', D, m.defence)}`
      + `<span class="mhint" title="${esc(`Build: ${builds}`)}">${esc(words().buildHint || '')}</span>`
      + `<button type="button" class="tg mback" data-fmx="${esc(m.target)}" title="Back out: nothing is logged" aria-label="Back out of this exchange">\u2715</button></span>`;
  }
  // A response tapped on the target's row: the exchange opens with the stepper's dice; the server rolls each NPC's or
  // creature's side (the attacker's Fighting with the dice, the defender's Dodge or Fighting), and a PC's side waits
  // for the GM's tap. With every side in, the exchange is sent.
  function meleeStart(rowId, response) {
    const f = state().fight;
    const C = cocRules();
    const D = rowById(rowId);
    const A = f && attackerOf(f.rows, f);
    if (!f || !C || !D || !A || A.id === D.id || !CMath.RESPONSES.includes(response)) return;
    if (ui.melee && ui.melee.rolling) return;
    const sel = attr('data-fmelee', `${rowId}|${response}`);
    // an NPC side needs its figure: said, nothing opens
    const lacking = [[A, 'attack'], [D, response]].filter(([x, p]) => x.kind !== 'pc' && CMath.skillOf(x, p) === null);
    if (lacking.length) {
      for (const [x, p] of lacking) RP.note(`${viewName(x.id) || x.name} has no ${CMath.skillName(p)}: type it in its panel.`, { kind: 'bad', id: `melee:${x.id}:${p}` });
      RP.focusTo(sel);
      return;
    }
    const d = diceNow(D, C);
    const dice = CMath.diceOfNet(d.net, C);
    const own = CMath.attackDice(D, C, 'melee');
    const m = { fight: f.id, turn: f.turn, target: rowId, attacker: A.id, response, dice, net: d.net, why: d.why, byHand: d.byHand, auto: own, attack: null, defence: null, rolling: false };
    const asks = [];
    // a side typed at the table (Task 37) goes to the server to be judged, as a roll goes to be rolled
    // the attacker's box is on its own row (Task 38)
    const keys = { attack: `matk|${A.id}`, defence: `mdef|${rowId}` };
    if (A.kind !== 'pc') asks.push(['attack', withTyped({ d100: { target: CMath.skillOf(A, 'attack'), ...dice } }, keys.attack)]);
    if (D.kind !== 'pc') asks.push(['defence', withTyped({ d100: { target: CMath.skillOf(D, response) } }, keys.defence)]);
    if (asks.some((x) => !x[1])) { RP.focusTo(sel); return; }
    const typed = asks.filter((x) => x[1].typed !== undefined).map((x) => keys[x[0]]);
    m.rolling = asks.length > 0;
    ui.melee = m;
    RP.render();
    RP.focusTo(sel);
    if (!asks.length) return;
    roll(asks.map((x) => x[1])).then((results) => {
      if (ui.melee !== m) return;
      m.rolling = false;
      // a figure that moved while the dice were out: the roll is not sent, and the page says so
      const now = { attack: rowById(m.attacker), defence: rowById(m.target) };
      for (let i = 0; i < asks.length; i++) {
        const part = asks[i][0];
        const x = now[part];
        const want = x ? CMath.skillOf(x, part === 'attack' ? 'attack' : response) : null;
        if (!results[i] || want !== results[i].target) {
          ui.melee = null;
          RP.note(`${viewName(m[part === 'attack' ? 'attacker' : 'target']) || ''}: its ${CMath.skillName(part === 'attack' ? 'attack' : response)} changed while the dice were out: tap ${CMath.RESPONSE_NAMES[response]} again.`, { kind: 'bad' });
          RP.render();
          RP.focusTo(sel);
          return;
        }
        m[part] = results[i];
      }
      for (const k of typed) delete ui.typed[k];
      ui.atkFor = null;
      meleeSend(m);
    }, (e) => { if (ui.melee === m) ui.melee = null; rollFailed(e, typed.length > 0); RP.render(); RP.focusTo(sel); });
  }
  // A PC's level tapped (a tap again on the same level takes it back while the other side waits).
  function meleeTap(target, part, level) {
    const m = ui.melee;
    if (!m || m.target !== target || m.rolling || !CMath.isLevel(level)) return;
    const row = rowById(part === 'attack' ? m.attacker : m.target);
    if (!row || row.kind !== 'pc') return;
    m[part] = m[part] && m[part].level === level ? null : { level };
    if (!meleeSend(m)) { RP.render(); RP.focusTo(attr('data-fmlvl', `${target}|${part}|${level}`)); }
  }
  // Both sides in: the exchange goes to the reducer, which compares and logs it; the stepper clears. True when sent.
  function meleeSend(m) {
    if (!m.attack || !m.defence) { RP.render(); return false; }
    ui.melee = null;
    delete ui.mdice[m.target];
    // the damage box this exchange opens takes focus here (the reducer counts exchanges in `meleeN`)
    const f = state().fight;
    ui.dmgMine = `${m.fight}:${(f && isNum(f.meleeN) ? f.meleeN : 0) + 1}`;
    RP.dispatch({ fight: m.fight, type: 'melee', attacker: m.attacker, defender: m.target, response: m.response, dice: m.dice, auto: m.auto, attack: m.attack, defence: m.defence });
    RP.focusTo(attr('data-fmelee', `${m.target}|${m.response}`));
    return true;
  }
  // The stepper: one die more or less, within the cap; the row's own again once it matches them.
  function meleeDice(rowId, delta) {
    const C = cocRules();
    const r = rowById(rowId);
    if (!C || !r || (ui.melee && ui.melee.target === rowId)) return;
    const cap = isNum(C.maxDice) ? C.maxDice : 2;
    const net = Math.max(-cap, Math.min(cap, diceNow(r, C).net + delta));
    if (net === CMath.attackDice(r, C, 'melee').net) delete ui.mdice[rowId]; else ui.mdice[rowId] = net;
    RP.render();
    RP.focusTo(attr('data-fmdice', `${rowId}|${delta}`));
  }
  // ---- CoC's Shoot strip (Task 19): the range, the chips, the dive, the malfunction number, then Roll or a PC's tap ----
  // The chips a strip sends: the range past regular, the chips on (the aimed chip only while the shooter's aim counts),
  // and the passed dive. A passed dive stays on this shooter's later shots at the target this round: the target is in
  // cover until it moves (KR p113).
  function shotChips(sh) {
    const f = state().fight;
    const out = sh.range && sh.range !== 'regular' ? [sh.range] : [];
    // the aimed chip as the GM has it: set from a declared aim, or tapped on by hand (Task 37)
    for (const [k, on] of Object.entries(sh.chips)) if (on) out.push(k);
    if (sh.dive && sh.dive.passed) out.push('dive');
    return out;
  }
  const gunOfShot = (sh) => { const g = CMath.gunsOf(rowById(sh.shooter)); return sh.gun === null ? null : g[sh.gun] || null; };
  // The strip's state kept for the turn by shooter and target: its chips, gun, malfunction words, the dive (so a strip
  // closed and opened again offers no second dive) and the Prone statuses last read.
  const rememberShot = (sh) => {
    ui.shotMem[`${sh.shooter}|${sh.target}`] = { range: sh.range, chips: { ...sh.chips }, gun: sh.gun, mal: sh.mal, dive: sh.dive, seen: { ...sh.seen } };
  };
  // The Prone chips follow the statuses: a status that changed since the strip last read it sets its chip again.
  function proneSync(sh) {
    const C = cocRules();
    const seen = { proneTarget: CMath.proneOn(rowById(sh.target), C), proneShooter: CMath.proneOn(rowById(sh.shooter), C) };
    let moved = false;
    for (const k of Object.keys(seen)) if (!sh.seen || sh.seen[k] !== seen[k]) { sh.chips[k] = seen[k]; moved = true; }
    sh.seen = seen;
    if (moved) rememberShot(sh);
  }
  function shotHTML(sh) {
    const C = cocRules();
    const F = C && C.firearm;
    const A = viewRow(sh.shooter);
    const D = viewRow(sh.target);
    if (!F || !A || !D) return '';
    const f = state().fight;
    const name = (x) => x.gmName || x.name;
    const SA = rowById(sh.shooter);
    const SD = rowById(sh.target);
    const guns = CMath.gunsOf(SA);
    const gun = gunOfShot(sh);
    const skill = CMath.shotSkill(SA, gun);
    const d = CMath.shotDice(shotChips(sh), SA, SD, C);
    const pc = SA.kind === 'pc';
    const t = sh.target;
    const lock = sh.rolling || sh.diveRolling ? ' disabled' : '';
    const tg = (data, on, label, title, dis) => `<button type="button" class="tg${on ? ' on' : ''}" ${data} aria-pressed="${Boolean(on)}"${dis || lock}${title ? ` title="${esc(title)}"` : ''}>${esc(label)}</button>`;
    const head = (w) => `<span class="sxh">${esc(w)}:</span>`;
    const build = SD && isNum(SD.build) ? SD.build : null;
    // the aimed chip can be tapped on by hand for an aim the sheet never heard of (Task 37)
    const chip = (c) => {
      const title = c.key === 'aim' && !CMath.aimReady(SA, f.round) ? 'Aimed: no aim recorded; tap if it was declared' : c.label;
      return tg(`data-fshc="${esc(`${t}|${c.key}`)}"`, sh.chips[c.key], c.short, title);
    };
    const group = (g) => F.chips.filter((c) => (c.group || '') === g);
    let h = `<span class="sx" role="group" aria-label="${esc(`${name(A)} shoots at ${name(D)}`)}"><span>${esc(`${name(A)} shoots${gun ? `, ${gun.name}` : ''}${pc ? '' : `, Firearms ${isNum(skill) ? skill : '?'}`}:`)}</span>`;
    if (guns.length > 1) h += guns.map((g, i) => tg(`data-fshgun="${esc(`${t}|${i}`)}"`, sh.gun === i, g.name, 'The weapon')).join('');
    h += `<span class="sxg">${head('range')}${F.ranges.map((r) => tg(`data-fshr="${esc(`${t}|${r.key}`)}"`, (sh.range || 'regular') === r.key, r.short, r.label)).join('')}</span>`;
    // the target's size: one note when its Build decides it, else the two chips
    const size = build === null ? group('target').filter((c) => c.size).map(chip).join('')
      : `<span class="mnote">${esc(`${build >= F.size.large ? 'large' : build <= F.size.small ? 'small' : 'size'} (Build ${build})`)}</span>`;
    h += `<span class="sxg">${head('target')}${size}${group('target').filter((c) => !c.size).map(chip).join('')}</span>`;
    h += `<span class="sxg">${head('shooter')}${group('shooter').map(chip).join('')}</span>`;
    h += `<span class="sxg">${group('').map(chip).join('')}</span>`;
    // the dive: the target's answer, rolled for an NPC, a tap for a PC; once a turn
    if (sh.dive) h += `<span class="mnote">${esc(`dived: ${sh.dive.passed ? 'passed, +1 penalty die' : 'failed'}`)}</span>`;
    else if (sh.diveAsk) h += `<span class="mlv" role="group" aria-label="${esc(`${name(D)}'s Dodge to dive`)}">${['passed', 'failed'].map((k) => `<button type="button" class="tg" data-fshdv="${esc(`${t}|${k}`)}">${k === 'passed' ? 'Dive passed' : 'Dive failed'}</button>`).join('')}</span>`;
    else {
      h += `<button type="button" class="tg" data-fshdive="${esc(t)}"${lock} title="Dive for cover">${sh.diveRolling ? 'rolling…' : 'Dive'}</button>`;
      // an NPC's Dodge rolled at the table (Task 37)
      if (SD.kind !== 'pc') h += typedBox(`dive|${t}`, `${name(D)}'s Dodge to dive, rolled at the table`, 'Rolled at the table: type the d100, Enter', lock);
    }
    // the malfunction number: an NPC's roll only (a PC's player checks their own)
    if (!pc) h += `<label class="mlab">malf <input class="malf" data-fshmal="${esc(t)}" value="${esc(sh.mal == null ? '' : sh.mal)}" inputmode="numeric" autocomplete="off" size="3" aria-label="Malfunction number" placeholder="—"></label>`;
    h += `<span class="mnote">${esc(`${CMath.levelName(d.difficulty)}${CMath.shotDiceText(d) ? `, ${CMath.shotDiceText(d)}` : ''}`)}</span>`;
    if (pc) {
      h += `<span class="mlv" role="group" aria-label="${esc(`${name(A)}'s level`)}">${CMath.TAP_LEVELS.map((l) => `<button type="button" class="tg" data-fshlvl="${esc(`${t}|${l}`)}"${lock}>${esc(CMath.levelName(l))}</button>`).join('')}</span>`;
    } else {
      h += `<button type="button" class="offer" data-fshroll="${esc(t)}"${lock}>${sh.rolling ? 'rolling…' : 'Roll'}</button>`;
      h += typedBox(`shot|${t}`, `${name(A)}'s shot, rolled at the table`, 'Rolled at the table: type the kept d100, Enter', lock);
    }
    h += `<button type="button" class="tg mback" data-fshx="${esc(t)}" title="Close: nothing is logged" aria-label="Close the shot">✕</button>`;
    if (sh.last) h += `<b class="mres">${esc(sh.last)}</b>`;
    return `${h}</span>`;
  }
  // Shoot tapped on the target's row: the strip opens (again: it closes), with the chips last used on this target this
  // turn, else the aim and Prone from the rows, the first gun and its malfunction number.
  function shootStart(rowId) {
    const f = state().fight;
    const C = cocRules();
    const D = rowById(rowId);
    const A = f && attackerOf(f.rows, f);
    if (!f || !C || !C.firearm || !D || !A || A.id === D.id || !CMath.canShoot(A)) return;
    const sel = attr('data-fshoot', rowId);
    if (ui.shot && ui.shot.target === rowId) { if (!ui.shot.rolling) ui.shot = null; RP.render(); RP.focusTo(sel); return; }
    if (ui.shot && ui.shot.rolling) return;
    const mem = ui.shotMem[`${A.id}|${rowId}`];
    const guns = CMath.gunsOf(A);
    const chips = {};
    for (const k of CMath.shotChipsFrom(A, D, f.round, C)) chips[k] = true;
    const base = { fight: f.id, turn: f.turn, shooter: A.id, target: rowId, diveAsk: false, rolling: false, last: '' };
    ui.shot = mem
      ? { ...base, range: mem.range, chips: { ...mem.chips }, gun: mem.gun, mal: mem.mal, dive: mem.dive, seen: { ...mem.seen } }
      : { ...base, range: 'regular', chips, gun: guns.length ? 0 : null, mal: guns.length && isNum(guns[0].malfunction) ? String(guns[0].malfunction) : '', dive: null, seen: null };
    proneSync(ui.shot);
    rememberShot(ui.shot);
    RP.render();
    RP.focusTo(sel);
  }
  // A range, a chip or a gun tapped on the strip.
  function shotTap(rowId, what, key) {
    const sh = ui.shot;
    const C = cocRules();
    if (!sh || sh.target !== rowId || sh.rolling || !C || !C.firearm) return;
    let sel = null;
    if (what === 'range' && C.firearm.ranges.some((r) => r.key === key)) { sh.range = key; sel = attr('data-fshr', `${rowId}|${key}`); }
    if (what === 'chip' && C.firearm.chips.some((c) => c.key === key)) { sh.chips[key] = !sh.chips[key]; sel = attr('data-fshc', `${rowId}|${key}`); }
    if (what === 'gun') {
      const g = CMath.gunsOf(rowById(sh.shooter))[Number(key)];
      if (g) { sh.gun = Number(key); sh.mal = isNum(g.malfunction) ? String(g.malfunction) : ''; sel = attr('data-fshgun', `${rowId}|${key}`); }
    }
    rememberShot(sh);
    RP.render();
    if (sel) RP.focusTo(sel);
  }
  // Dive tapped: an NPC's Dodge is rolled by the server; a PC's waits for the GM's Passed or Failed tap. Either way the
  // dive goes to the reducer (the lost attack); a pass puts its die on this shooter's shots at the target this turn.
  function shotDive(rowId, tap) {
    const sh = ui.shot;
    const f = state().fight;
    const D = rowById(rowId);
    if (!sh || sh.target !== rowId || sh.rolling || sh.diveRolling || sh.dive || !D || !f) return;
    const sel = attr('data-fshdive', rowId);
    if (D.kind === 'pc') {
      if (!tap) { sh.diveAsk = true; RP.render(); RP.focusTo(attr('data-fshdv', `${rowId}|passed`)); return; }
      sh.dive = { passed: tap === 'passed' };
      sh.diveAsk = false;
      rememberShot(sh);
      F({ type: 'dive', row: rowId, result: { tap } });
      RP.focusTo(attr('data-fshoot', rowId));
      return;
    }
    if (!isNum(D.dodge)) { RP.note(`${viewName(rowId) || D.name} has no Dodge: type it in its panel.`, { kind: 'bad', id: `dive:${rowId}` }); RP.focusTo(sel); return; }
    const key = `dive|${rowId}`;
    const spec = withTyped({ d100: { target: D.dodge } }, key);
    if (!spec) return;
    const typed = spec.typed !== undefined;
    sh.diveRolling = true;
    RP.render();
    roll([spec]).then(([res]) => {
      if (ui.shot !== sh) return;
      sh.diveRolling = false;
      const now = rowById(rowId);
      if (!res || !now || now.dodge !== res.target) {
        RP.note(`${viewName(rowId) || ''}: its Dodge changed while the dice were out: tap Dive again.`, { kind: 'bad' });
        RP.render();
        RP.focusTo(sel);
        return;
      }
      sh.dive = { passed: CMath.RANK[res.level] >= 1 };
      rememberShot(sh);
      if (typed) delete ui.typed[key];
      F({ type: 'dive', row: rowId, result: res });
      RP.focusTo(attr('data-fshroll', rowId));
    }, (e) => { if (ui.shot === sh) sh.diveRolling = false; rollFailed(e, typed); RP.render(); RP.focusTo(sel); });
  }
  // Roll (an NPC shooter): the server's d100 against the gun's skill or Firearms, at the range's difficulty, with the
  // net dice; or a PC's level tapped. The shot goes to the reducer; the strip stays open with the line, for a next shot,
  // its aim spent.
  function shotFire(rowId, level) {
    const sh = ui.shot;
    const f = state().fight;
    const C = cocRules();
    if (!sh || sh.target !== rowId || sh.rolling || sh.diveRolling || !f || !C) return;
    const A = rowById(sh.shooter);
    const D = rowById(rowId);
    if (!A || !D) return;
    const sel = level ? attr('data-fshlvl', `${rowId}|${level}`) : attr('data-fshroll', rowId);
    const gun = gunOfShot(sh);
    // a PC's shot carries no malfunction number (its box is not drawn)
    const mal = A.kind === 'pc' ? CMath.malfunctionOf(null, gun) : CMath.malfunctionOf(sh.mal, gun);
    if (mal === undefined) { RP.note('Malfunction: type a number from 1 to 100 (00 is 100), or leave it empty.', { kind: 'bad', id: `shot:mal:${rowId}` }); RP.focusTo(attr('data-fshmal', rowId)); return; }
    const skill = CMath.shotSkill(A, gun);
    const chips = shotChips(sh);
    const d = CMath.shotDice(chips, A, D, C);
    const names = { shooter: viewName(A.id) || A.name, target: viewName(rowId) || D.name };
    const send = (extra, line, hit) => {
      if (hit) ui.dmgMine = `${f.id}:${(isNum(f.meleeN) ? f.meleeN : 0) + 1}`;
      sh.last = line;
      // the aim is spent by this shot: the next one from this strip is not aimed
      delete sh.chips.aim;
      rememberShot(sh);
      // the aimed chip on with no aim the sheet knows of: the GM's own tap (Task 37)
      const byHand = chips.includes('aim') && !CMath.aimReady(A, f.round);
      F({ type: 'shot', shooter: A.id, target: rowId, chips, gun: sh.gun, malfunction: A.kind === 'pc' ? null : sh.mal, ...(byHand ? { aimByHand: true } : {}), ...extra });
      RP.focusTo(sel);
    };
    if (A.kind === 'pc') {
      if (!CMath.isLevel(level)) return;
      const hit = CMath.shotHits(level, d.difficulty);
      send({ level }, CMath.shotLine(names, { dice: d, level, hit, flag: '' }), hit);
      return;
    }
    if (!isNum(skill)) { RP.note(`${names.shooter} has no Firearms: type it in its panel.`, { kind: 'bad', id: `shot:skill:${A.id}` }); RP.focusTo(sel); return; }
    const key = `shot|${rowId}`;
    const spec = withTyped({ d100: { target: skill, difficulty: d.difficulty, ...d.asked } }, key);
    if (!spec) return;
    const typed = spec.typed !== undefined;
    sh.rolling = true;
    RP.render();
    roll([spec]).then(([res]) => {
      if (ui.shot !== sh) return;
      sh.rolling = false;
      const nowA = rowById(sh.shooter);
      const nowD = rowById(rowId);
      const d2 = nowA && nowD ? CMath.shotDice(chips, nowA, nowD, C) : null;
      const r = d2 && CMath.shotRoll(res, CMath.shotSkill(nowA, gunOfShot(sh)), d2);
      if (!r || d2.net !== d.net) {
        RP.note(`${names.shooter}: the shot's figure or dice changed while the dice were out: tap Roll again.`, { kind: 'bad' });
        RP.render();
        RP.focusTo(sel);
        return;
      }
      const flag = CMath.malfunctionFlag(r.kept, mal, C);
      const hit = flag !== 'malfunction' && CMath.shotHits(r.level, d.difficulty);
      const cite = C.firearm.malfunction && C.firearm.malfunction.cite;
      if (typed) delete ui.typed[key];
      send({ result: res }, CMath.shotLine(names, { dice: d, skill, roll: r, hit, flag, malfunction: mal, cite }), hit);
    }, (e) => { if (ui.shot === sh) sh.rolling = false; rollFailed(e, typed); RP.render(); RP.focusTo(sel); });
  }

  // ---- CoC's damage box (Task 17): on the row an exchange hit, the attacker's dice and DB, the Extreme maximum ----
  // A row's group for the remembered entry: an NPC's or creature's note (its group mates, the copies of one entry or
  // the same creature listed twice, share it), else its foe entry, else the row.
  const groupKeyOf = (r) => (r.kind !== 'pc' && (r.note || r.foeKey) ? `group:${r.note || r.foeKey}` : `row:${r.id}`);
  const remembered = (r) => (r ? ui.lastDmg[`row:${r.id}`] || ui.lastDmg[groupKeyOf(r)] || '' : '');
  function remember(r, entry) {
    if (!r) return;
    ui.lastDmg[`row:${r.id}`] = entry;
    ui.lastDmg[groupKeyOf(r)] = entry;
  }
  // the damage box's hint: the attacker's dice, or the total a player rolled (the box is as wide as the system's). The
  // placeholder is the dice only, to fit the short box; the title says both (Task 38)
  const DMG_PLACEHOLDER = '1D6+DB';
  const DMG_HINT = 'The dice, e.g. 1D6+DB, or the total rolled, e.g. 7';
  const DB_TITLES = { full: 'Full DB', half: 'Half DB', none: 'No DB' };
  // A weapon's impaling toggle: by the attacker's group and the dice the box opened with (so a tap before or after
  // typing keeps it), off unless tapped.
  const weaponOf = (g) => { const e = FM.parseEntry(g.opened, rules().fight || rules()); return e && e.dice ? e.dice.toUpperCase() : ''; };
  const impaleKey = (g) => { const A = rowById(g.by); return `${A ? groupKeyOf(A) : g.by}|${weaponOf(g)}`; };
  // a shot's gun that never impales (Task 19: Regency's flintlocks) keeps it off; one that impales starts it on
  const impaleOn = (g) => {
    if (g.impales === false) return false;
    const k = impaleKey(g);
    return Object.prototype.hasOwnProperty.call(ui.impale, k) ? Boolean(ui.impale[k]) : g.impales === true;
  };
  // A new exchange that owes damage opens its box on the row hit, with the attacker's last entry (Enter alone
  // repeats it) and the DB setting its kind starts at (a shot's none); none owed, or the turn moved on, and it shuts.
  // A box whose exchange ended elsewhere (another window's Next, a new exchange) after the GM typed in it stays,
  // marked over, so the words are not taken as damage typed cold; Enter says so, and ✕ or Esc shuts it. A new exchange
  // says the words it replaced. A box holding only what it opened with (nothing typed, or typed and put back) just
  // shuts, and empties, so its remembered entry is never sent cold.
  // The fight is gone (another window ended it) while a damage box was open: words typed in it are said, never lost.
  // Runs before the redraw takes the box away, so its value is still there.
  function lostDmg() {
    const g = ui.dmg;
    if (!g) return;
    ui.dmg = null;
    const box = document.querySelector(attr('data-fhp', g.on));
    const words = (box ? box.value : g.entry || '').trim();
    if (words && words !== (g.opened || '').trim()) RP.note(`Not sent: ${words} (${g.name || 'a damage box'}): that fight has ended.`, { kind: 'bad', id: `dmg:ended:${g.on}` });
  }
  function syncDmg(f) {
    const m = cocRules() ? f.melee : null;
    const g = ui.dmg;
    if (g && m && g.fight === f.id && g.n === m.n) return;
    let keep = null;
    if (g && g.fight === f.id && !g.sent) {
      const box = document.querySelector(attr('data-fhp', g.on));
      // judged on whether the GM typed in it (its words differ from what the page put there), never on focus
      const typed = (box ? box.value : g.entry).trim() !== (g.opened || '').trim();
      if (g.stale || typed) { g.stale = true; g.rolling = false; keep = g; } else ui.dmgClear = g.on;
    }
    ui.dmg = keep;
    // none owed: this page's exchange missed (or none is open), so a later one from another window takes no focus
    if (!m) { ui.dmgMine = null; return; }
    const key = `${f.id}:${m.n}`;
    if (ui.dmgSeen === key) return;
    ui.dmgSeen = key;
    // a new exchange replaces a box marked over: its typed words are said, never dropped quietly
    if (keep && keep.entry.trim()) {
      const said = `Not sent: ${keep.entry.trim()} (${viewName(keep.on) || 'a damage box'}): that exchange is over.`;
      setTimeout(() => RP.note(said, { kind: 'bad', id: `dmg:dropped:${keep.on}:${keep.n}` }), 0);
    }
    // a shot's gun with one damage opens with it; one with a damage by range opens empty, its choices beside (Task 19)
    const choices = CMath.damageChoices(m.damage);
    const entry = choices.length > 1 ? '' : choices[0] || remembered(rowById(m.by));
    ui.dmg = { fight: f.id, n: m.n, by: m.by, on: m.on, name: viewName(m.on) || '', mode: CMath.dbModeOf(m.kind), entry, opened: entry, offer: Boolean(m.offer), rolling: false,
      ...(typeof m.impales === 'boolean' ? { impales: m.impales } : {}), choices };
    delete ui.pending[m.on];
    delete ui.refused[m.on];
    // the panel's own amount too: left, it would come back after the exchange and apply again (PRENTICE #916 review 2)
    if (ui.pe[m.on]) ui.pe[m.on].amount = '';
    if (ui.dmgMine === key) ui.dmgFocus = m.on;
    ui.dmgMine = null;
  }
  // The box's line: whose damage and their DB, the DB setting, and on an Extreme hit the impaling toggle and its offer.
  function dmgLine2(id) {
    const g = ui.dmg;
    if (!g || g.on !== id) return '';
    const A = viewRow(g.by);
    if (!A) return '';
    const name = A.gmName || A.name;
    const shut = `<button type="button" class="tg dback" data-fdmgclose="${esc(id)}" aria-label="${esc(`Close ${name}'s damage box`)}" title="No damage: close">\u2715</button>`;
    if (g.stale) return `<span class="dmgbox" role="group" aria-label="${esc(`Damage from ${name}`)}"><span class="mnote">${esc(`${name}'s damage: that exchange is over, not applied: Esc or \u2715 to clear`)}</span>${shut}</span>`;
    const db = CMath.dbTerm(A.db);
    const modes = CMath.DB_MODES.map((k) => `<button type="button" class="tg dbm${g.mode === k ? ' on' : ''}" data-fdmgdb="${esc(`${id}|${k}`)}" aria-pressed="${g.mode === k}" title="${esc(DB_TITLES[k])}">${esc(k)}</button>`).join('');
    let h = `<span class="dmgbox" role="group" aria-label="${esc(`Damage from ${name}`)}"><span>${esc(`${name}'s damage, DB ${db === null ? String(A.db) : db || 'none'}:`)}</span>${modes}`;
    // a weapon's damage by range: each a tap that types it into the box, never picked for the GM (Task 19)
    if (g.choices && g.choices.length > 1) h += g.choices.map((c) => `<button type="button" class="tg" data-fdmgpick="${esc(`${id}|${c}`)}" title="${esc(`Type ${c} into the box`)}">${esc(c)}</button>`).join('');
    if (g.offer) {
      const imp = impaleOn(g);
      const never = g.impales === false;
      h += `<button type="button" class="tg imp${imp ? ' on' : ''}" data-fdmgimp="${esc(id)}" aria-pressed="${imp}"${never ? ' disabled' : ''} title="${never ? 'This weapon never impales' : 'Impaling weapon'}">impaling</button>`
        + `<button type="button" class="offer" data-fdmgx="${esc(id)}"${g.rolling ? ' disabled' : ''} title="Extreme hit: maximum">Extreme: max</button>`;
    }
    return `${h}${shut}</span>`;
  }
  // The attacker for dice typed cold into a row's box: the row whose panel shows, else the one whose turn it is.
  function coldAttacker(f, id) {
    const A = attackerOf(f.rows, f);
    return A && A.id !== id ? A.id : null;
  }
  // Why an entry's dice cannot go to the server (no attacker for its DB, a DB that is not dice or a number); '' when
  // they can.
  function dmgRefusal(spec, A) {
    if (!spec) return words().entryInvalid || INVALID;
    if (spec.error === 'attacker') return 'DB: whose? Tap the attacker\'s name first';
    if (spec.error === 'db') return `${viewName(A.id) || A.name}'s DB is not dice or a number: type it in its panel`;
    return '';
  }
  // Enter in a CoC row's box: dice rolled with the attacker's DB, or a bare number in a box an exchange opened (the
  // total as rolled). False for anything else, which goes the usual way (a bare number typed cold is raw).
  function cocEnter(t) {
    const id = t.dataset.fhp;
    const f = state().fight;
    if (!f) return false;
    const g = ui.dmg && ui.dmg.on === id && ui.dmg.fight === f.id ? ui.dmg : null;
    const entry = t.value.trim();
    const e = FM.parseEntry(entry, FM.rulesOf(f));
    if (!e || e.pool !== 'hp' || e.kind !== 'damage' || (!e.dice && !g)) return false;
    if (g && g.rolling) return true;
    // the exchange went stale in another window (its damage applied, the turn moved on): said, never sent
    if (g && (g.stale || !(f.melee && f.melee.n === g.n))) {
      RP.note(`${entry}: that exchange is over (the turn moved on), not applied: Esc or \u2715 to clear.`, { kind: 'bad', id: `dmg:over:${id}` });
      return true;
    }
    const by = g ? g.by : coldAttacker(f, id);
    if (!e.dice) {
      // `sent` goes up before the dispatch, not after: the reducer runs inside it and redraws at once, and syncDmg
      // would take the emptied box for words typed over a finished exchange. The check above has already seen the
      // exchange is the reducer's open one, so the hit is not turned away.
      g.sent = true;
      t.value = '';
      markPending(t);
      F({ type: 'hp', row: id, entry, by, exchange: g.n });
      RP.focusTo(boxSel(id));
      return true;
    }
    const A = by ? rowById(by) : null;
    const mode = g ? g.mode : 'full';
    const spec = CMath.damageRoll(e, A, mode);
    const why = dmgRefusal(spec, A);
    if (why) { refuse(t, why); return true; }
    remember(A, entry);
    sendDamage(t, { id, g, e, entry, by, mode, spec, asks: [{ damage: spec.notation, floor: 0 }] });
    return true;
  }
  // The Extreme offer, one tap: the box's dice at their maximum with the maximum DB, and with impaling on one more
  // roll of the weapon's dice (the server's maxRoll and roll). Rolling instead is Enter, as for any hit.
  function dmgExtreme(id) {
    const g = ui.dmg;
    const f = state().fight;
    const t = boxFor(id);
    if (!f || !g || g.on !== id || !g.offer || g.rolling || g.stale || !t) return;
    const entry = t.value.trim();
    const e = FM.parseEntry(entry, FM.rulesOf(f));
    if (!e || !e.dice) { refuse(t, 'Extreme: type the weapon\'s dice first, like 1D6+DB'); return; }
    const A = rowById(g.by);
    const spec = CMath.damageRoll(e, A, g.mode);
    const why = dmgRefusal(spec, A);
    if (why) { refuse(t, why); return; }
    remember(A, entry);
    const impale = impaleOn(g);
    const asks = [{ damage: spec.notation, floor: 0, max: true }].concat(impale ? [{ damage: spec.weapon, floor: 0 }] : []);
    sendDamage(t, { id, g, e, entry, by: g.by, mode: g.mode, spec, asks, extreme: true });
  }
  // The dice out at the server, then the hit to the reducer. A DB that changed while they were out, an exchange that
  // ended, or a fight that ended: said, never applied; the words go back in the box.
  function sendDamage(t, x) {
    const f = state().fight;
    const { id, g } = x;
    t.value = '';
    markPending(t);
    if (g) g.rolling = true;
    const back = () => {
      if (g && ui.dmg === g) { g.rolling = false; g.entry = x.entry; } else putBack(id, x.entry);
      RP.render();
      RP.focusTo(boxSel(id));
    };
    roll(x.asks).then((res) => {
      const now = state().fight;
      if (!now || !f || now.id !== f.id) { RP.note(`${x.entry} rolled ${res[0].total}, but that fight has ended: not applied.`, { kind: 'bad', id: `roll:late:${x.entry}` }); return; }
      const A = x.by ? rowById(x.by) : null;
      const spec = CMath.damageRoll(x.e, A, x.mode);
      if (!spec || spec.notation !== x.spec.notation) {
        RP.note(`${(A && viewName(A.id)) || 'The attacker'}'s DB changed while the dice were out: press Enter again.`, { kind: 'bad', id: `dmg:stale:${id}` });
        back();
        return;
      }
      if (g && !(now.melee && now.melee.n === g.n)) {
        // the box is still there: its words go back, with how to clear them. It shut or was replaced meanwhile: the
        // words are said and nothing is left to clear
        if (ui.dmg === g) {
          RP.note(`${x.entry}: that exchange is over (the turn moved on), not applied: Esc or \u2715 to clear.`, { kind: 'bad', id: `dmg:over:${id}` });
          back();
        } else {
          RP.note(`Not sent: ${x.entry} (${viewName(id) || 'a damage box'}): that exchange is over.`, { kind: 'bad', id: `dmg:over:${id}` });
          RP.render();
        }
        return;
      }
      // before the dispatch, for the reason cocEnter gives: its redraw runs syncDmg, and the exchange was checked just above
      if (g) { g.rolling = false; g.sent = true; }
      F({ type: 'hp', row: id, entry: x.entry, by: x.by, mode: x.mode, roll: res[0], ...(g ? { exchange: g.n } : {}), ...(x.extreme ? { extreme: true, ...(res[1] ? { extra: res[1] } : {}) } : {}) });
      RP.focusTo(boxSel(id));
    }, (err) => { rollFailed(err); back(); });
  }

  // ---- the cards (GURPS's, Task 13; CoC's, Task 18): prompts, one per hit, a turn's start and end, a round's end, a
  // SAN loss; nothing here decides an outcome ----
  function cardsHTML(f) {
    const K = cardKit();
    if (!K) return '';
    // newest first (Task 34): the card for the hit just typed leads the strip, in view; each names its row. A card's
    // id counts up through the fight (`k12`); one without a count keeps its place after the counted ones.
    const n = (c) => { const m = /^k(\d+)$/.exec(String(c.id)); return m ? Number(m[1]) : -1; };
    const all = [];
    for (const r of f.view.rows) for (const c of r.cards || []) all.push([r, c]);
    // the newest card open, the rest folded to a line each unless the GM opened one (PRENTICE review M1: cards left
    // waiting never bury the panel)
    const out = all.map((x, i) => [x, i]).sort((a, b) => n(b[0][1]) - n(a[0][1]) || a[1] - b[1])
      .map(([[r, c]], i) => cardHTML(r, c, K, i === 0 || Boolean(ui.cardOpen[c.id])));
    return out.length ? `<div class="fcards">${out.join('')}</div>` : '';
  }
  // A card's buttons each carry `data-fcbtn` "row|card|line|take" (take: an offer, `out`, `dismiss`, `roll`, or a PC's
  // `passed` and `failed`).
  const cardBtn = (r, c, line, take) => `data-fcbtn="${esc([r.id, c.id, line, take].join('|'))}"`;
  const CARD_WHAT = { conscious: 'turn start', recover: 'turn end' };
  // The figure a card waits for before its Roll (GURPS's HT; an NPC's CON or INT in CoC): its key, or null. A PC's CoC
  // card never rolls, so it never asks.
  function cardWants(r, c, K, next) {
    if (K.coc) {
      const l = next >= 0 ? c.lines[next] : null;
      const k = l && r.kind !== 'pc' ? K.M.lineStat(l) : null;
      return k && !isNum(r[k]) ? k : null;
    }
    return !isNum(r.ht) && c.lines.some((l) => l.kind !== 'dead' && !l.noRoll) ? 'ht' : null;
  }
  const statLabel = (K, k) => (K.coc ? ((K.C.stats || {})[k] || k.toUpperCase()) : 'HT');
  function cardHTML(r, c, K, open = true) {
    const C = K.C;
    const next = GMath.nextLine(c, C);
    const want = cardWants(r, c, K, next);
    const what = c.what || CARD_WHAT[c.kind] || (c.kind === 'hit' ? 'hit' : '');
    if (!open) {
      // folded: its row's name, what it is and what is due, one tap to open it; ✕ dismisses it as ever
      const pend = c.lines.find((l) => GMath.pending(l));
      const due = next >= 0 ? K.M.lineName(c.lines[next], C) : pend ? `${K.M.lineName(pend, C)}: offer waiting` : '';
      return `<div class="fcard fold" data-fcard="${esc(c.id)}" data-fcrow="${esc(r.id)}"><div class="fch">`
        + `<button type="button" class="nm" data-fcardpick="${esc(r.id)}" title="Show ${esc(r.gmName)}'s panel">${esc(r.gmName)}</button>`
        + `<button type="button" class="due" data-fcardopen="${esc(c.id)}" aria-expanded="false" title="Open this card">${esc([what, due].filter(Boolean).join(' \u00b7 '))} \u25b8</button>`
        + `<span class="sp"></span><button type="button" class="x" ${cardBtn(r, c, '', 'dismiss')} title="Dismiss: nothing applied, nothing logged" aria-label="Dismiss this card">\u2715</button></div></div>`;
    }
    const note = K.coc && C.notes && C.notes[c.kind] ? `<span class="cite">${esc(C.notes[c.kind])}</span>` : '';
    const standing = (c.standing || []).map((o) => `<button type="button" class="tg stand" ${cardBtn(r, c, '', o)}>${esc((GMath.offerOf(C, o) || {}).label || o)}</button>`).join('');
    let h = `<div class="fcard" data-fcard="${esc(c.id)}" data-fcrow="${esc(r.id)}"><div class="fch">`
      + `<button type="button" class="nm" data-fcardpick="${esc(r.id)}" title="Show ${esc(r.gmName)}'s panel">${esc(r.gmName)}</button>`
      + `<span class="what">${esc(what)}</span>${note}<span class="sp"></span>${standing}`
      + `<button type="button" class="tg" ${cardBtn(r, c, '', 'out')} title="Out of the fight now, whatever the rolls">Out</button>`
      + `<button type="button" class="x" ${cardBtn(r, c, '', 'dismiss')} title="Dismiss: nothing applied, nothing logged" aria-label="Dismiss this card">\u2715</button></div>`;
    if (want) {
      const lab = statLabel(K, want);
      h += `<label class="cht"><span class="lab">${esc(lab)}</span><input data-fcardstat="${esc(`${r.id}|${want}`)}" inputmode="numeric" autocomplete="off" placeholder="${esc(lab)}" aria-label="${esc(lab)} for ${esc(r.gmName)}"><span class="note">for Roll, or tap Passed or Failed</span></label>`;
    }
    h += `<ol class="clines">${c.lines.map((l, i) => {
      const cls = [i === next ? 'next' : '', l.result || l.taken ? 'rolled' : ''].join(' ').trim();
      const res = l.result ? `<span class="res">${esc(K.M.resultText(l.result))}</span>` : '';
      // each offer (a bout's with a box for the 1D10 rolled at the table, Task 37), and a decline for the line (nothing
      // applied, nothing logged); a line not rolled yet has a skip (Task 37: nothing settles in order)
      const offer = (o) => {
        const x = GMath.offerOf(C, o) || {};
        const b = `<button type="button" class="offer" ${cardBtn(r, c, i, o)}>${esc(x.label || o)}</button>`;
        return x.bout ? `${b}${typedBox(`bout|${c.id}|${i}|${o}|${r.id}`, `${x.label || o}: the bout's roll at the table for ${r.gmName}`, 'Rolled at the table: type the die, Enter', ui.rolling[c.id])}` : b;
      };
      const offers = GMath.pending(l) ? l.offers.map(offer).join('')
        + `<button type="button" class="decline" ${cardBtn(r, c, i, 'dismiss')} title="Decline: nothing applied, nothing logged" aria-label="Decline this line's offer">\u2715</button>`
        : GMath.skippable(l) ? `<button type="button" class="decline skip" ${cardBtn(r, c, i, 'dismiss')} title="Skip: nothing rolled, nothing logged" aria-label="${esc(`Skip ${K.M.lineName(l, C)}`)}">\u2715</button>` : '';
      const took = l.taken ? `<span class="took">${esc((GMath.offerOf(C, l.taken) || {}).label || l.taken)}</span>` : '';
      return `<li${cls ? ` class="${cls}"` : ''}><span class="lt">${esc(K.M.lineText(l, r, C))}</span>${res}${offers}${took}</li>`;
    }).join('')}</ol>`;
    if (next >= 0 && K.coc && r.kind === 'pc') {
      // a PC's roll is the player's: the GM taps what it was
      const wait = ui.rolling[c.id] ? 'disabled' : '';
      h += `<span class="taps" role="group" aria-label="The player's roll"><button type="button" class="primary pass" ${cardBtn(r, c, next, 'passed')} ${wait} title="The player's roll passed">Passed</button>`
        + `<button type="button" class="primary fail" ${cardBtn(r, c, next, 'failed')} ${wait} title="The player's roll failed">Failed</button></span>`;
    } else if (next >= 0) {
      const wait = want || ui.rolling[c.id];
      // a row with no HT (GURPS) or CON or INT (CoC, PRENTICE review M2), as a foe made up at the table has: the GM's
      // Passed or Failed tap of the table roll settles the line at once; the box stays, for Roll, never a gate
      if (want) {
        const tw = ui.rolling[c.id] ? 'disabled' : '';
        h += `<span class="taps" role="group" aria-label="The roll at the table"><button type="button" class="primary pass" ${cardBtn(r, c, next, 'passed')} ${tw} title="The roll at the table passed">Passed</button>`
          + `<button type="button" class="primary fail" ${cardBtn(r, c, next, 'failed')} ${tw} title="The roll at the table failed">Failed</button></span>`;
      }
      const tip = want ? `Type ${statLabel(K, want)} first` : K.coc ? 'Roll d100 against the next line' : 'Roll 3d6 against the next line';
      h += `<button type="button" class="primary roll" ${cardBtn(r, c, next, 'roll')} ${wait ? 'disabled' : ''} title="${esc(tip)}">Roll</button>`;
      // or the roll made at the table, typed (Task 37): a PC's in GURPS too (its player rolled it)
      h += typedBox(`card|${c.id}|${r.id}`, `Rolled at the table: ${K.M.lineName(c.lines[next], C)} for ${r.gmName}`, `Rolled at the table: type the ${K.coc ? 'd100' : '3d6 total'}, Enter`, wait);
    }
    return `${h}</div>`;
  }
  // The server rolls the card's next line: GURPS's 3d6 against HT and its modifier, CoC's d100 against CON or INT; the
  // result goes on that line.
  // A number in the line's "rolled" box is the table's roll (Task 37): the server judges it instead of rolling, and
  // focus goes back to the box for the next line.
  function rollCard(rowId, cardId) {
    const f = state().fight;
    const K = cardKit();
    const r = rowById(rowId);
    const c = r && (r.cards || []).find((x) => x.id === cardId);
    if (!f || !K || !c || ui.rolling[cardId] || (K.coc && r.kind === 'pc')) return;
    const line = GMath.nextLine(c, K.C);
    const target = line < 0 ? null : K.M.lineTarget(c.lines[line], r);
    if (target === null) return;
    const key = `card|${cardId}|${rowId}`;
    const spec = withTyped(K.coc ? { d100: { target } } : { against: target }, key);
    if (!spec) return;
    const typed = spec.typed !== undefined;
    ui.rolling[cardId] = true;
    RP.render();
    roll([spec]).then(([res]) => {
      delete ui.rolling[cardId];
      const now = state().fight;
      if (now && now.id === f.id) {
        const mine = focusOnCard(rowId, cardId);
        if (typed) delete ui.typed[key];
        RP.dispatch({ fight: f.id, type: 'cardRolled', row: rowId, card: cardId, line, result: res });
        if (mine && typed && document.querySelector(`#acting ${attr('data-ftyped', key)}:not([disabled])`)) RP.focusTo(attr('data-ftyped', key));
        else if (mine) focusCard(rowId, cardId);
      } else RP.render();
    }, (e) => { delete ui.rolling[cardId]; rollFailed(e, typed); RP.render(); });
  }
  // A PC's line answered by the GM's tap of the player's roll (CoC): the result goes on the line, as a roll's does.
  function tapCard(rowId, cardId, line, tap) {
    F({ type: 'cardRolled', row: rowId, card: cardId, line, result: { tap } });
    focusCard(rowId, cardId);
  }
  // An offer taken. A bout's offer (CoC's Temporary insanity) first has the server roll its rounds (the Keeper's 1D10).
  function takeCard(rowId, cardId, line, take) {
    const K = cardKit();
    const o = K && GMath.offerOf(K.C, take);
    const send = (more) => F({ type: 'card', row: rowId, card: cardId, ...(line === '' ? {} : { line: Number(line) }), take, ...(more || {}) });
    // a line skipped or answered: a number typed for it goes with it, never onto the next line (fix round)
    if (line !== '' && line !== undefined) delete ui.typed[`card|${cardId}|${rowId}`];
    // an offer taken may settle the card and drop it: focus goes on, never to the page
    if (!o || !o.bout) { send(); focusCard(rowId, cardId); return; }
    const f = state().fight;
    if (!f || ui.rolling[cardId]) return;
    // the bout's die rolled at the table, typed beside the offer (Task 37)
    const key = `bout|${cardId}|${line}|${take}|${rowId}`;
    const spec = withTyped({ sides: K.C.bout.sides }, key);
    if (!spec) return;
    const typed = spec.typed !== undefined;
    ui.rolling[cardId] = true;
    const who = viewName(rowId) || 'a character';
    RP.render();
    roll([spec]).then(([res]) => {
      delete ui.rolling[cardId];
      const now = state().fight;
      if (now && now.id === f.id) { const mine = focusOnCard(rowId, cardId); if (typed) delete ui.typed[key]; send({ bout: res }); if (mine) focusCard(rowId, cardId); } else {
        RP.note(`Bout of madness for ${who} rolled ${res.total}, but that fight has ended: not applied.`, { kind: 'bad', id: `roll:late:bout:${cardId}` });
        RP.render();
      }
    }, (e) => { delete ui.rolling[cardId]; rollFailed(e, typed); RP.render(); });
  }
  // A roll back from the server moves focus only when it is on the page or still in that card: a GM who went on to
  // another box during the round trip keeps it (Task 23).
  function focusOnCard(rowId, cardId) {
    const a = document.activeElement;
    if (!a || a === document.body) return true;
    const c = a.closest && a.closest('.fcard');
    return Boolean(c) && c.dataset.fcard === cardId && c.dataset.fcrow === rowId;
  }
  // After a roll, focus stays on the card: its Roll (or a PC's Passed) for the next line, else its first offer, else its
  // first control.
  function focusCard(rowId, cardId) {
    const el = document.querySelector(`#acting .fcard${attr('data-fcard', cardId)}${attr('data-fcrow', rowId)}`);
    const to = el && (el.querySelector('button.roll:not([disabled]), button.pass:not([disabled])') || el.querySelector('button.offer') || el.querySelector('[data-fcbtn]'));
    if (to) { RP.focusTo(attr('data-fcbtn', to.dataset.fcbtn)); return; }
    // the card settled and went: the row's entry box, else the panel's first box, else its first button; never the page
    if (document.querySelector(boxSel(rowId))) { RP.focusTo(boxSel(rowId)); return; }
    const next = document.querySelector('#acting .pbox, #acting button:not([disabled])');
    const a = next && Array.from(next.attributes).find((x) => x.name.startsWith('data-f'));
    if (a) RP.focusTo(attr(a.name, a.value));
    else if (next && next.id) RP.focusTo(`#${CSS.escape(next.id)}`);
  }
  // The panel's shock chip: its size, tapped open for −1 to the cap, or clear (a hit worked out on paper).
  function shockHTML(r) {
    const C = consequences();
    if (!C || r.kind === 'lair') return [];
    const on = isNum(r.shock) && r.shock > 0;
    const out = [`<button type="button" class="tg shock ${on ? 'on' : ''}" data-fshock="${esc(r.id)}" aria-expanded="${ui.shockPick === r.id}" title="Shock: tap to set its size">${on ? `Shock \u2212${r.shock}` : 'Shock'}</button>`];
    if (ui.shockPick === r.id) {
      const cap = C.shock && isNum(C.shock.cap) ? C.shock.cap : 4;
      const sizes = Array.from({ length: cap }, (_, i) => i + 1).map((n) => `<button type="button" data-fshockset="${esc(`${r.id}|${n}`)}" aria-pressed="${r.shock === n}">\u2212${n}</button>`);
      out.push(`<span class="shockset" role="group" aria-label="Shock">${sizes.join('')}<button type="button" data-fshockset="${esc(`${r.id}|0`)}">clear</button></span>`);
    }
    return out;
  }
  // A card new to this page is brought into view once (its row is seldom the one the panel shows).
  function showNewCards() {
    document.querySelectorAll('#acting .fcard').forEach((el) => {
      const k = `${el.dataset.fcrow}|${el.dataset.fcard}`;
      if (ui.cardsSeen.has(k)) return;
      ui.cardsSeen.add(k);
      el.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    });
  }

  // The hit chips (GURPS, Task 12): the damage types, the row's last used first; and the hit location list (Task 25),
  // every place in the one table, mildest penalty first, each labelled with the picked type's multiplier (a place the
  // type cannot hit turned off, saying so). A chip tap or a pick writes its word into the row's entry box for this
  // entry only (the box empties after it): the list shows Torso whenever the words name no place.
  function hitChipsHTML(r) {
    const w = wounding();
    if (!rowBox() || !w || !toggles().hitChips || !r.in || !isNum(r.hp)) return '';
    const last = ui.lastHit[r.id] || {};
    const now = boxHit(r.id);
    const chip = (kind, v, on) => `<button type="button" class="hchip" data-fh${kind}="${esc(`${r.id}|${v}`)}" aria-pressed="${on}">${esc(v)}</button>`;
    const types = FM.chipOrder(w.typeChips || Object.keys(w.types), last.type).map((v) => chip('type', v, now.type === v));
    const at = now.location || 'torso';
    const opts = locationOrder(w).map((k) => {
      const o = locationOption(w, k, now.type);
      return `<option value="${esc(k)}"${k === at ? ' selected' : ''}${o.disabled ? ' disabled' : ''}>${esc(o.label)}</option>`;
    });
    const f = state().fight;
    const fill = f ? weaponFillHTML(f, r) : '';
    return `<div class="hitchips" data-fhits="${esc(r.id)}">${fill}<div class="hrow" role="group" aria-label="Damage type">${types.join('')}</div>`
      + `<label class="hloc"><span class="lab">Hit location</span><select data-fhlocsel="${esc(r.id)}" aria-label="Hit location for ${esc(r.gmName)}">${opts.join('')}</select></label></div>`;
  }
  const locationOrder = (w) => w.locationOrder || Object.keys(w.locations);
  const locationOption = (w, k, type) => (GMath && typeof GMath.locationOption === 'function' ? GMath.locationOption(w, k, type) : { label: k, disabled: false });
  // The hit words in a row's entry box now (its box, else the words kept for it).
  function boxHit(id) {
    const box = document.querySelector(attr('data-fhp', id));
    const v = box ? box.value : (ui.pending[id] || (ui.refused[id] && ui.refused[id].words) || '');
    return FM.hitWords(v, rules().fight || rules());
  }
  // The chips' pressed state and the location list follow the box's words: the place they name (Torso for none), each
  // option relabelled for the type they name.
  function syncHitChips(id) {
    const now = boxHit(id);
    document.querySelectorAll(`#acting .hitchips${attr('data-fhits', id)} .hchip`).forEach((b) => {
      const [, v] = split(b.dataset.fhtype);
      b.setAttribute('aria-pressed', String(now.type === v));
    });
    const sel = document.querySelector(`#acting select${attr('data-fhlocsel', id)}`);
    const w = wounding();
    if (!sel || !w) return;
    for (const o of Array.from(sel.options)) {
      const opt = locationOption(w, o.value, now.type);
      if (o.textContent !== opt.label) o.textContent = opt.label;
      if (o.disabled !== opt.disabled) o.disabled = opt.disabled;
    }
    const at = now.location || 'torso';
    if (sel.value !== at) sel.value = at;
  }
  // A hit's words with one part changed: the type (a chip; tapped again, out) or the place (the list; Torso is no place
  // word), the GM's damage kept. Answers the caret's place, after the damage.
  function setHitWords(box, kind, v) {
    const h = FM.hitWords(box.value, rules().fight || rules());
    if (kind === 'type') h.type = h.type === v ? null : v;
    else {
      h.location = v && v !== 'torso' ? v : null;
      const loc = h.location && wounding().locations[h.location];
      if (!loc || !loc.sided) h.side = null;
    }
    const tail = FM.hitText({ ...h, amount: '' });
    box.value = h.amount ? `${h.amount}${tail ? ` ${tail}` : ''}` : (tail ? ` ${tail}` : '');
    // markPending syncs the chips and the list
    markPending(box);
    return h.amount.length;
  }
  // A type chip tapped: its word into (or out of) the box; the caret after the damage, so what is typed next is it.
  function tapHitChip(id, v) {
    const box = document.querySelector(attr('data-fhp', id));
    if (!box) return;
    const at = setHitWords(box, 'type', v);
    box.focus();
    box.setSelectionRange(at, at);
  }
  // A place picked from the list: its word into the box. Focus stays on the list, so the arrows go on through it.
  function pickLocation(id, v) {
    const box = document.querySelector(attr('data-fhp', id));
    if (!box) return;
    setHitWords(box, 'location', v);
  }
  // ---- the acting panel's Damage / healing controls (#916) ----
  // The panel holds them for the row it shows, or for the row an exchange's damage is owed to (CoC): an amount (a number,
  // or dice where the system rolls them), the pool it goes to where the row has more than HP (a caster's FP for a spell),
  // GURPS's damage type and hit location, ½ and Res, then Apply damage, Heal (and D&D's temp HP), with a line saying what
  // Apply will do. They build the entry the row's box would take (FM.panelEntry) and send it the box's own way, through
  // `panelBox`, an object with the box's value, dataset and select: enterBox, cocEnter, dmgExtreme and sendDamage never
  // know which they were given.
  // The selector of the box a row's entry is typed in: its row box, or the panel's amount box.
  const boxSel = (id) => attr(rowBox() ? 'data-fhp' : 'data-fpamt', id);
  // The box itself: the row's input, or the panel's stand-in (always, so a roll that comes back finds it).
  const boxFor = (id) => (rowBox() ? document.querySelector(attr('data-fhp', id)) : panelBox(id, 'damage'));
  const blankParts = () => ({ amount: '', pool: 'hp', type: null, location: null, side: null });
  const peOf = (id) => { if (!ui.pe[id]) ui.pe[id] = blankParts(); return ui.pe[id]; };
  const fightRules = () => { const f = state().fight; return f ? FM.rulesOf(f) : (rules().fight || rules()); };
  // the exchange's damage owed to this row (CoC), whose words the amount box holds while it is open
  const owedTo = (id) => { const f = state().fight; return Boolean(f && ui.dmg && ui.dmg.on === id && ui.dmg.fight === f.id); };
  const amountOf = (id) => (owedTo(id) ? ui.dmg.entry || '' : peOf(id).amount);
  // `kind`: what the entry is for, 'damage' (Apply, Enter), 'heal' or 'temp'
  function panelBox(id, kind) {
    const field = () => document.querySelector(`#acting ${attr('data-fpamt', id)}`);
    return {
      panel: true,
      dataset: { fhp: id },
      get value() {
        if (kind === 'damage' && owedTo(id)) return ui.dmg.entry || '';
        return FM.panelEntry({ ...peOf(id), amount: amountOf(id), kind }, fightRules());
      },
      // emptied once the entry is sent; an entry put back (a roll that failed) is read back into the controls
      set value(v) {
        if (owedTo(id)) ui.dmg.entry = v;
        else ui.pe[id] = v ? { ...blankParts(), ...FM.panelParts(v, fightRules()) } : blankParts();
        // the controls show it at once (a roll still out redraws nothing until it is back)
        const el = field();
        if (el) el.value = amountOf(id);
        syncPanelLists(id);
      },
      select() { const el = field(); if (el) { el.focus(); el.select(); } },
      setCustomValidity(m) { const el = field(); if (el) el.setCustomValidity(m); },
      reportValidity() { const el = field(); if (el) el.reportValidity(); },
      classList: { toggle() {}, remove() {} },
      removeAttribute() {},
    };
  }
  // An entry that could not go (its roll failed) back where the GM typed it.
  function putBack(id, entry) {
    if (rowBox()) ui.pending[id] = entry; else panelBox(id, 'damage').value = entry;
  }
  // Why a row cannot take an entry into a pool it has no figure in (e-3 with no Energy Reserve), else ''.
  function poolRefusal(row, e) {
    const pool = e.pool !== 'hp' && e.pool !== 'temp' ? FM.poolOf(fightRules(), e.pool) : null;
    if (!pool || !row || isNum(row[pool.key])) return '';
    const own = { er: words().noReserve, fp: words().noFp }[pool.key];
    return own || `No ${pool.label || pool.key} on this row`;
  }
  // The pools a row's controls offer: HP, then each pool with an entry letter the row holds a figure in.
  function poolChoices(r) {
    const out = [{ key: 'hp', label: words().hp || 'HP' }];
    for (const p of FM.poolsOf(fightRules())) if (p.prefix && isNum(r[p.key])) out.push({ key: p.key, label: p.key === 'fp' && r.caster ? `${p.label} (spell cost)` : p.label });
    return out;
  }
  // What Apply damage will do: { text, bad }. The reducer itself runs the entry on a copy of the state (RS.reduce never
  // changes the state it is given), so the line says what the row's box would do with the same words.
  function panelPreview(id) {
    const f = state().fight;
    const row = rowById(id);
    if (!f || !row) return { text: '' };
    const entry = panelBox(id, 'damage').value.trim();
    if (!entry) return { text: '' };
    if (ui.refused[id] && ui.refused[id].words.trim() === entry) return { text: ui.refused[id].why, bad: true };
    const fr = FM.rulesOf(f);
    const e = FM.parseEntry(entry, fr);
    if (!e) return { text: (wounding() && cannotHit(entry)) || words().entryInvalid || INVALID, bad: true };
    const no = poolRefusal(row, e);
    if (no) return { text: no, bad: true };
    const g = owedTo(id) ? ui.dmg : null;
    const hpWord = words().hp || 'HP';
    if (cocRules() && e.pool === 'hp' && e.kind === 'damage' && e.dice) {
      const by = g ? g.by : coldAttacker(f, id);
      const A = by ? rowById(by) : null;
      const spec = CMath.damageRoll(e, A, g ? g.mode : 'full');
      const why = dmgRefusal(spec, A);
      if (why) return { text: why, bad: true };
      return { text: `Rolls ${spec.notation}, then takes it from ${hpWord} ${row.hp}` };
    }
    if (e.dice) {
      const w = wounding();
      const loc = e.hit && w ? w.locations[e.hit.location] || {} : null;
      const place = loc ? [e.hit.side, String(loc.name || e.hit.location).toLowerCase()].filter(Boolean).join(' ') : '';
      return { text: `Rolls ${e.dice}${e.hit ? `, ${e.hit.type} to the ${place}` : ', raw injury'}, then takes it from ${hpWord} ${row.hp}` };
    }
    const a = { type: 'hp', fight: f.id, row: id, entry, ...(g && cocRules() ? { by: g.by, exchange: g.n } : {}) };
    const after = RS.reduce(state(), a, new Date().toISOString());
    const now = after.fight && after.fight.rows.find((x) => x.id === id);
    return { text: FM.entryPreview(row, now, e, fr, hpWord) };
  }
  // The preview line redrawn in place as the amount is typed (no redraw: the cursor stays in the box).
  function syncPanel(id) {
    const el = document.querySelector(`#acting ${attr('data-fppre', id)}`);
    if (!el) return;
    const p = panelPreview(id);
    el.textContent = p.text || 'Type an amount, then Apply damage or Heal';
    el.classList.toggle('bad', Boolean(p.bad));
    el.classList.toggle('muted', !p.text);
  }
  // GURPS's lists as the controls stand: each place labelled for the type (one it cannot hit turned off), the place list
  // off with no type (raw injury has none), the side shown for a place that has one; then the preview.
  function syncPanelLists(id) {
    const W = wounding();
    const p = peOf(id);
    const type = document.querySelector(`#acting ${attr('data-fptype', id)}`);
    if (type && type.value !== (p.type || '')) type.value = p.type || '';
    const loc = document.querySelector(`#acting ${attr('data-fploc', id)}`);
    if (W && loc) {
      for (const o of Array.from(loc.options)) {
        const opt = locationOption(W, o.value, p.type);
        if (o.textContent !== opt.label) o.textContent = opt.label;
        if (o.disabled !== opt.disabled) o.disabled = opt.disabled;
      }
      loc.disabled = !p.type;
      if (p.type) loc.removeAttribute('title'); else loc.title = 'Pick a damage type first: raw injury has no location';
      const at = p.location || 'torso';
      if (loc.value !== at) loc.value = at;
      const side = document.querySelector(`#acting ${attr('data-fpside', id)}`);
      const box = side && side.closest('.pside');
      if (box) box.hidden = !(p.type && W.locations[at] && W.locations[at].sided);
      if (side && side.value !== (p.side || '')) side.value = p.side || '';
    }
    syncPanel(id);
  }
  // a resisted row's box says so on hover, and its tinted border says so at a glance (#842: Res left the row)
  const RES_TIP = 'Resisted: every hit halved (the panel turns it off)';
  function panelDmgHTML(f, r) {
    const rowLine = `<label class="rowbox" title="The vault's setting (vault.run_sheet.row_damage_box): every window shows it"><input type="checkbox" data-frowbox="1"${rowBox() ? ' checked' : ''}> Type-in damage box on each row</label>`;
    // with the row's box on, the amount is typed on the row; Resisted, a standing state, is set here (#842: it left the row)
    if (rowBox()) {
      if (r.kind === 'lair') return '';
      const res = toggles().resisted && r.in && isNum(r.hp) ? `<button type="button" class="tg ${r.resisted ? 'on' : ''}" data-fres="${esc(r.id)}" aria-pressed="${!!r.resisted}" title="Resisted: every hit halved until turned off">Res</button>` : '';
      return `<div class="pdmg pset">${res ? `<div class="prow">${rowLine}${res}</div>` : rowLine}</div>`;
    }
    // the row an exchange's damage is owed to (CoC), else the one the panel shows
    const owed = ui.dmg && ui.dmg.fight === f.id ? viewRow(ui.dmg.on) : null;
    const t = owed || r;
    if (t.kind === 'lair' || !t.in || !isNum(t.hp)) return r.kind === 'lair' ? '' : `<div class="pdmg pset">${rowLine}</div>`;
    const id = t.id;
    const name = t.gmName || t.name;
    const p = peOf(id);
    const tg = toggles();
    const W = wounding();
    const C = cocRules();
    const pools = poolChoices(t);
    if (!pools.some((x) => x.key === p.pool)) p.pool = 'hp';
    const poolLabel = (pools.find((x) => x.key === p.pool) || pools[0]).label.replace(/ \(spell cost\)$/, '');
    const owes = owedTo(id);
    // an exchange's damage owed (CoC) is HP damage whatever pool was picked before: no pool list, the HP words (#937 review)
    const hp = owes || p.pool === 'hp';
    const ph = owes ? DMG_PLACEHOLDER : W ? '12 or 2d+1' : C ? '7 or 1D6' : '12';
    let h = `<div class="pdmg" role="group" aria-label="${esc(`Damage or healing for ${name}`)}" data-fpdmg="${esc(id)}">`;
    h += `<div class="prow"><span class="lab">${esc(owed && owed.id !== r.id ? `Damage to ${name}:` : 'Damage / healing:')}</span>`;
    h += `<input class="pamt" data-fpamt="${esc(id)}" data-fpown="${owes ? 'owed' : 'panel'}" value="${esc(amountOf(id))}" placeholder="${esc(ph)}" inputmode="${W || C ? 'text' : 'numeric'}" autocomplete="off" aria-label="${esc(`Amount for ${name}`)}" title="${esc(owes ? DMG_HINT : W ? 'A number; for damage, also the dice to roll (2d+1)' : C ? 'A number; for damage, also the dice to roll (1D6+1, 1D8+DB)' : 'A number')}">`;
    if (pools.length > 1 && !owes) {
      h += `<label class="psel"><span class="lab">from</span><select data-fppool="${esc(id)}" aria-label="${esc(`What it comes from, for ${name}`)}">${pools.map((x) => `<option value="${esc(x.key)}"${x.key === p.pool ? ' selected' : ''}>${esc(x.label)}</option>`).join('')}</select></label>`;
    }
    if (tg.half && hp) h += `<button type="button" class="tg ${t.half ? 'on' : ''}" data-fhalf="${esc(id)}" aria-pressed="${!!t.half}" title="Half: the next hit only (a save)">½</button>`;
    if (tg.resisted && hp) h += `<button type="button" class="tg ${t.resisted ? 'on' : ''}" data-fres="${esc(id)}" aria-pressed="${!!t.resisted}" title="Resisted: every hit halved until turned off">Res</button>`;
    h += '</div>';
    if (hp && !owes) h += weaponFillHTML(f, t);
    if (W && hp && !owes) {
      const last = ui.lastHit[id] || {};
      const types = FM.chipOrder(W.typeChips || Object.keys(W.types), last.type);
      const at = p.location && W.locations[p.location] ? p.location : 'torso';
      const locs = locationOrder(W).map((k) => {
        const o = locationOption(W, k, p.type);
        return `<option value="${esc(k)}"${k === at ? ' selected' : ''}${o.disabled ? ' disabled' : ''}>${esc(o.label)}</option>`;
      });
      h += `<div class="prow"><label class="psel"><span class="lab">Type</span><select data-fptype="${esc(id)}" aria-label="${esc(`Damage type for ${name}`)}">`
        + `<option value=""${p.type ? '' : ' selected'}>none (raw injury)</option>${types.map((k) => `<option value="${esc(k)}"${k === p.type ? ' selected' : ''}>${esc(k)}</option>`).join('')}</select></label>`
        + `<label class="psel"><span class="lab">Location</span><select data-fploc="${esc(id)}" aria-label="${esc(`Hit location for ${name}`)}"${p.type ? '' : ' disabled title="Pick a damage type first: raw injury has no location"'}>${locs.join('')}</select></label>`;
      // the side, for a place that has one (an arm, a leg); drawn always, shown for such a place (syncPanelLists)
      const sided = Boolean(p.type && W.locations[at] && W.locations[at].sided);
      h += `<label class="psel pside"${sided ? '' : ' hidden'}><span class="lab">Side</span><select data-fpside="${esc(id)}" aria-label="${esc(`Side for ${name}`)}"><option value="">either</option>${(W.sides || []).map((x) => `<option value="${esc(x)}"${x === p.side ? ' selected' : ''}>${esc(x)}</option>`).join('')}</select></label>`;
      h += '</div>';
    }
    // the exchange's line (CoC): whose damage and their DB, the DB setting, the range choices, impaling and Extreme
    if (owes) h += `<div class="prow">${dmgLine2(id)}</div>`;
    h += `<div class="prow"><button type="button" class="primary" data-fpapply="${esc(id)}">${esc(hp ? 'Apply damage' : `Lose ${poolLabel}`)}</button>`
      // no Heal while an exchange's damage is owed: it would heal the owed total (PRENTICE #916 review 3)
      + (owes ? '' : `<button type="button" data-fpheal="${esc(id)}">${esc(hp ? 'Heal' : `Regain ${poolLabel}`)}</button>`)
      + (tg.temp && hp && !owes ? `<button type="button" data-fptemp="${esc(id)}" title="Set its temporary HP to the amount">Set temp ${esc(words().hp || 'HP')}</button>` : '')
      + '</div>';
    const pre = panelPreview(id);
    h += `<p class="ppre${pre.bad ? ' bad' : ''}${pre.text ? '' : ' muted'}" data-fppre="${esc(id)}" role="status">${esc(pre.text || 'Type an amount, then Apply damage or Heal')}</p>`;
    return `${h}${rowLine}</div>`;
  }
  // Apply damage (Enter in the amount box), Heal or Set temp: the entry the controls build, sent the row box's way.
  function applyPanel(id, kind) {
    const t = panelBox(id, kind);
    if (!t.value.trim()) { RP.focusTo(attr('data-fpamt', id)); return; }
    enterBox(t);
    if (document.querySelector(attr('data-fpamt', id))) RP.focusTo(attr('data-fpamt', id));
  }
  // The setting turned on or off (here or in another window): an entry typed and not applied moves to where the GM can
  // now see and apply it, the row's box or the panel, never hidden (#937 review). An exchange's owed damage stays its own.
  function carryEntries(on) {
    const r = fightRules();
    if (on) {
      for (const [id, p] of Object.entries(ui.pe)) {
        if (!String(p.amount || '').trim() || ui.pending[id]) continue;
        ui.pending[id] = FM.panelEntry({ ...p, kind: 'damage' }, r);
      }
      ui.pe = {};
    } else {
      for (const [id, v] of Object.entries(ui.pending)) {
        if (!String(v || '').trim()) continue;
        ui.pe[id] = { ...blankParts(), ...FM.panelParts(v, r) };
      }
      ui.pending = {};
    }
  }
  // The vault's setting, turned on or off here: every window redraws when the server says so.
  async function setRowBox(on) {
    try {
      const out = await postJson('/api/settings/row-damage-box', { on });
      const m = model();
      const now = Boolean(out && out.on);
      if (m && Boolean(m.rowDamageBox) !== now) carryEntries(now);
      if (m) m.rowDamageBox = now;
      if (out && out.note) RP.note(String(out.note), { id: `rowbox:${out.note}` });
    } catch (e) {
      RP.note(`The damage box setting could not be saved to the vault: ${e.message}`, { kind: 'bad', id: `rowbox:${e.message}` });
    }
    RP.render();
    RP.focusTo('[data-frowbox]');
  }
  // ---- a foe's melee and ranged attack (GURPS, #917) ----
  // The Attacks fold in a foe's or an ally's panel: a Melee and a Ranged line, each a weapon, its to-hit (a whole number,
  // as the To-hit dialog's level) and its damage as written (`sw+1 cut`), with the dice the row's ST gives for swing and
  // thrust; and a search of the GURPS weapon list (weapons.js reads the skills' own file) whose pick fills the line of
  // its kind: its name, skill and damage, and the to-hit when the foe's stat block gives its skill's level. Folded until
  // the GM opens it, its summary saying what is set; nothing is asked for and nothing waits on it. What is set is used:
  // the To-hit dialog opens on it, and the damage controls of whoever the row attacks offer its damage.
  const WEAPON_KINDS = [['melee', 'Melee'], ['ranged', 'Ranged']];
  // the running fight's own rules decide, as the reducer's do (a fight started before #917 has none of its own word)
  const weaponsOn = () => FM.weaponsIn(fightRules());
  // the damage a weapon does as the controls take it ({ amount, type } or { why }), the row's ST for swing and thrust
  const weaponHit = (r, w) => (GMath && typeof GMath.weaponEntry === 'function' && w && w.dmg ? GMath.weaponEntry(w.dmg, r.st, wounding(), w) : { why: 'no damage set' });
  const hitText = (e) => (e && e.amount ? `${e.amount}${e.type ? ` ${e.type}` : ''}` : '');
  // one attack in a few words: `Shortsword 13, sw cut (2d-1 cut)`
  function weaponWords(r, w) {
    const e = weaponHit(r, w);
    const dice = hitText(e);
    const dmg = w.dmg ? `${w.dmg}${dice && dice !== w.dmg ? ` (${dice})` : ''}` : '';
    return [[w.name, isNum(w.level) ? w.level : ''].filter((x) => x !== '').join(' '), dmg].filter(Boolean).join(', ');
  }
  function weaponsHTML(r) {
    if (!weaponsOn() || r.kind === 'pc' || r.kind === 'lair') return '';
    const own = r.weapons || {};
    const set = WEAPON_KINDS.filter(([k]) => own[k]).map(([k, label]) => `${label} ${weaponWords(r, own[k])}`);
    const open = Boolean(ui.weapOpen[r.id]);
    let h = `<details class="fold pweap" data-fweapons="${esc(r.id)}"${open ? ' open' : ''}><summary>Attacks${set.length ? `: <span class="wsum">${esc(set.join(' · '))}</span>` : ''}</summary>`;
    if (!open) return `${h}</details>`;
    // drawn open for a row whose levels are not read yet (its fold left open from an earlier turn): read them now
    if (!ui.weaponList || (r.note && !ui.weaponLevels[r.note])) setTimeout(() => loadWeapons(r), 0);
    for (const [k, label] of WEAPON_KINDS) {
      const w = own[k] || {};
      const key = `${r.id}|${k}`;
      const e = w.dmg ? weaponHit(r, w) : null;
      const dice = hitText(e);
      h += `<div class="wline" role="group" aria-label="${esc(`${label} attack for ${r.gmName}`)}"><span class="lab">${label}</span>`
        + `<input class="wname" data-fwn="${esc(key)}" value="${esc(w.name || '')}" placeholder="Weapon" maxlength="60" autocomplete="off" aria-label="${esc(`${label} weapon for ${r.gmName}`)}"${w.skill ? ` title="${esc(`Skill: ${w.skill}`)}"` : ''}>`
        + `<label class="psel"><span class="lab">To-hit</span><input class="wlvl" data-fwl="${esc(key)}" value="${esc(isNum(w.level) ? String(w.level) : '')}" inputmode="numeric" maxlength="2" autocomplete="off" aria-label="${esc(`${label} to-hit for ${r.gmName}`)}"></label>`
        + `<label class="psel"><span class="lab">Damage</span><input class="wdmg" data-fwd="${esc(key)}" value="${esc(w.dmg || '')}" placeholder="sw+1 cut" maxlength="40" autocomplete="off" aria-label="${esc(`${label} damage for ${r.gmName}`)}"></label>`
        + (dice && dice !== w.dmg ? `<span class="wdice" title="${esc(`With ST ${r.st}`)}">${esc(dice)}</span>`
          : e && e.rated ? `<span class="wdice muted" title="${esc(e.why)}">the weapon's own ST</span>`
            : e && e.why && /needs its ST/.test(e.why) ? '<span class="wdice muted">type its ST</span>' : '')
        + '</div>';
    }
    const L = ui.weaponList;
    const find = ui.weaponFind[r.id] || '';
    h += `<div class="wfind"><label class="psel"><span class="lab">Find a weapon</span><input data-fwfind="${esc(r.id)}" value="${esc(find)}" placeholder="sword, bow, 9mm" autocomplete="off" aria-label="${esc(`Find a weapon for ${r.gmName}`)}"${L && L.weapons.length ? '' : ' disabled'}></label>`
      + `<select data-fwlist="${esc(r.id)}" aria-label="${esc(`Weapons found for ${r.gmName}`)}"${L && L.weapons.length ? '' : ' disabled'}>${weaponOptions(find, ui.weaponPicked[r.id])}</select>`
      + `<span class="note wsay">${esc(!L ? 'Reading the weapon list…' : L.why ? `${L.why}: type the weapon instead` : '')}</span></div>`;
    return `${h}</details>`;
  }
  // The list's choices for the words typed: every weapon whose name, skill or damage holds each word, melee then ranged;
  // `picked` (the last pick's place in the list) stays chosen, so the list says what was picked.
  function weaponOptions(find, picked) {
    const L = ui.weaponList;
    if (!L || !L.weapons.length) return '<option value="">—</option>';
    const words = String(find || '').toLowerCase().split(/\s+/).filter(Boolean);
    const hits = L.weapons.map((w, i) => ({ w, i })).filter(({ w }) => {
      const hay = `${w.name} ${w.skill} ${w.dmg}`.toLowerCase();
      return words.every((x) => hay.includes(x));
    });
    const opt = ({ w, i }) => `<option value="${i}"${String(i) === String(picked) ? ' selected' : ''}>${esc(`${w.name} · ${w.dmg || '—'} · ${w.skill || '?'}${w.tl ? ` · TL${w.tl}` : ''}${w.page ? ` · ${w.page}` : ''}`)}</option>`;
    const group = (kind, label) => { const g = hits.filter((x) => x.w.kind === kind); return g.length ? `<optgroup label="${label}">${g.map(opt).join('')}</optgroup>` : ''; };
    return `<option value="">${esc(hits.length ? `${hits.length} found: pick one` : 'none found')}</option>${group('melee', 'Melee')}${group('ranged', 'Ranged')}`;
  }
  // A list or a note's levels that could not be read are asked for again (the fold opened once more).
  function forgetFailedWeapons() {
    if (ui.weaponList && ui.weaponList.failed) ui.weaponList = null;
    for (const k of Object.keys(ui.weaponLevels)) if (ui.weaponLevels[k] && ui.weaponLevels[k].failed) delete ui.weaponLevels[k];
  }
  // The list read once a night, with the levels a note's stat block gives (asked again for a note not yet asked).
  async function loadWeapons(r) {
    const note = r && r.note;
    if (ui.weaponList && (!note || ui.weaponLevels[note])) return;
    const asking = note || '';
    if (ui.weaponAsking[asking]) return;
    ui.weaponAsking[asking] = true;
    try {
      const got = await RP.getJson(`/api/weapons${note ? `?note=${encodeURIComponent(note)}` : ''}`);
      ui.weaponList = { weapons: Array.isArray(got.weapons) ? got.weapons : [], why: got.why || '' };
      if (note) ui.weaponLevels[note] = got.levels && typeof got.levels === 'object' ? got.levels : {};
    } catch (e) {
      // kept as a failure, so a redraw does not ask again at once; opening the Attacks fold again asks again
      ui.weaponList = { weapons: [], why: `the weapon list could not be read (${String(e.message || e).split('\n')[0]})`, failed: true };
      if (note) ui.weaponLevels[note] = { failed: true };
    } finally { delete ui.weaponAsking[asking]; }
    RP.render();
  }
  // A line's boxes as they stand when one is left (or Enter), taken at once with the fight and the row they belong to,
  // then sent as the row's attack (the latest entry wins): a click on another row before it goes, or a redraw, loses
  // nothing. A to-hit that is no whole number from 1 to 99 is said on the box and not sent. The skill stays while the
  // weapon's name is the one it came with. `el` is any of the line's boxes.
  function weaponSnapshot(el) {
    const key = el.dataset.fwn ?? el.dataset.fwl ?? el.dataset.fwd;
    const line = el.closest('.wline');
    const f = state().fight;
    if (!key || !line || !f) return null;
    const [id, which] = split(key);
    const box = (a) => line.querySelector(`[${a}]`);
    const name = box('data-fwn');
    const lvl = box('data-fwl');
    const dmg = box('data-fwd');
    if (!name || !lvl || !dmg) return null;
    const lv = lvl.value.trim();
    if (lv && !(/^\d{1,2}$/.test(lv) && Number(lv) >= 1)) { lvl.setCustomValidity('A whole number from 1 to 99'); if (lvl.isConnected) lvl.reportValidity(); return null; }
    lvl.setCustomValidity('');
    return { fight: f.id, id, which, name: name.value, level: lv ? Number(lv) : null, dmg: dmg.value };
  }
  function sendWeapon(snap) {
    const f = state().fight;
    if (!snap || !f || f.id !== snap.fight) return;
    const r = rowById(snap.id);
    if (!r) return;
    const was = (r.weapons || {})[snap.which] || {};
    const weapon = { name: snap.name, skill: snap.name.trim() === (was.name || '') ? was.skill || '' : '', level: snap.level, dmg: snap.dmg };
    if (weapon.name.trim() === (was.name || '') && weapon.level === (isNum(was.level) ? was.level : null) && weapon.dmg.trim() === (was.dmg || '')) return;
    RP.dispatch({ fight: snap.fight, type: 'setWeapon', row: snap.id, which: snap.which, weapon });
  }
  const commitWeapon = (el) => sendWeapon(weaponSnapshot(el));
  // A weapon picked from the list: the line of its kind takes its name, skill and damage, and the level the foe's stat
  // block gives for that skill (else the line's to-hit is left for the GM).
  function pickWeapon(id, i) {
    const r = rowById(id);
    const L = ui.weaponList;
    const w = L && L.weapons[Number(i)];
    if (!r || !w) return;
    const levels = (r.note && ui.weaponLevels[r.note]) || {};
    const bySkill = levels.skill || {};
    const byName = levels.weapon || {};
    const level = isNum(bySkill[w.skill]) ? bySkill[w.skill] : isNum(byName[w.name]) ? byName[w.name] : null;
    ui.weaponPicked[id] = String(i);
    F({ type: 'setWeapon', row: id, which: w.kind, weapon: { name: w.name, skill: w.skill, level, dmg: w.dmg } });
    RP.focusTo(attr(level === null ? 'data-fwl' : 'data-fwlist', level === null ? `${id}|${w.kind}` : id));
  }
  // The damage controls' offer (#917): the acting row's attacks, for whoever it hits. `t` is the row taking it; the
  // attacker is the row whose turn it is, a foe or an ally with an attack set. Each attack's button fills the amount and
  // type; one whose damage the controls cannot take says why and is off.
  function weaponFillHTML(f, t) {
    if (!weaponsOn() || !f.started || !f.turn || f.turn === t.id) return '';
    const A = viewRow(f.turn);
    if (!A || A.kind === 'pc' || A.kind === 'lair' || !A.weapons) return '';
    const btns = WEAPON_KINDS.filter(([k]) => A.weapons[k] && A.weapons[k].dmg).map(([k, label]) => {
      const w = A.weapons[k];
      const e = weaponHit(A, w);
      const what = `${w.name || label}${e.amount ? ` ${hitText(e)}` : ''}`;
      return `<button type="button" class="tg wfill" data-fpwfill="${esc(`${t.id}|${A.id}|${k}`)}"${e.amount ? '' : ' disabled'} title="${esc(e.amount ? `${label}: fill the damage with ${what}` : e.why)}">${esc(what)}</button>`;
    });
    return btns.length ? `<div class="prow wfrom"><span class="lab">${esc(`${first(A.gmName)}'s:`)}</span>${btns.join('')}</div>` : '';
  }
  // An attack's damage put in the controls (or the row's box, with the setting on): the amount and type, nothing applied.
  function fillWeapon(key) {
    const [id, by, which] = key.split('|');
    const A = viewRow(by);
    const w = A && A.weapons && A.weapons[which];
    const e = w ? weaponHit(A, w) : null;
    if (!e || !e.amount) return;
    if (rowBox()) {
      const box = document.querySelector(attr('data-fhp', id));
      if (!box) return;
      box.value = hitText(e);
      markPending(box);
      RP.focusTo(attr('data-fhp', id));
      return;
    }
    const p = peOf(id);
    ui.pe[id] = { ...p, amount: e.amount, pool: 'hp', type: e.type, ...(e.type ? {} : { location: null, side: null }) };
    RP.render();
    RP.focusTo(attr('data-fpamt', id));
  }
  // The panel's boxes (rules.panelBoxes, in Tab order), each a typed figure for setStat; a worked-out one keeps its tag.
  function boxesHTML(r) {
    const list = panelBoxes();
    if (!list.length) return '';
    return `<div class="pboxes">${list.map((b) => {
      const st = STAT[boxStat(b.key)];
      const v = shownFigure(r[Fight.STAT_FIELDS[b.key][0]]);
      const mode = st.words ? 'text' : st.decimal ? 'decimal' : 'numeric';
      const t = fromTag(r, b.key);
      const box = `<label class="pb"${t ? ` title="${esc(`${b.label}${t}`)}"` : ''}><span class="lab">${esc(b.label)}</span>${statBox(st.k, r, v, `class="pbox" inputmode="${mode}" autocomplete="off" aria-label="${esc(b.label)} for ${esc(r.gmName)}"`)}${t ? `<span class="from">${esc(t.trim())}</span>` : ''}</label>`;
      // a foe has one DR; its face may be bare (GURPS, Task 12): the toggle sits beside it
      const w = words();
      const face = b.key === 'dr' && wounding() && r.kind !== 'pc' && w.faceOpen
        ? `<button type="button" class="tg faceopen ${r.faceOpen ? 'on' : ''}" data-fface="${esc(r.id)}" aria-pressed="${!!r.faceOpen}" title="${esc(w.faceOpenTitle || '')}">${esc(w.faceOpen)}</button>` : '';
      return box + face;
    }).join('')}</div>`;
  }
  // GURPS's mark track: every mark the system names, the passed ones lit, the deepest minus-HP line passed marked.
  function trackHTML(r) {
    const marks = (rules().marks || []).filter((m) => m && m.name);
    if (!marks.length) return '';
    const on = new Set(r.marks || []);
    const deepest = isNum(r.deepest) ? r.deepest : 0;
    return `<ol class="mtrack" aria-label="Marks">${marks.map((m) => {
      const lit = on.has(m.name) || (isNum(m.times) && deepest >= m.times);
      const deep = isNum(m.times) && deepest === m.times;
      return `<li class="${[lit ? 'lit' : '', deep ? 'deep' : ''].join(' ').trim()}" data-mark="${esc(m.key || m.name)}">${esc(m.name)}</li>`;
    }).join('')}</ol>`;
  }

  // ------------------------------------------------------------------ drawing: the right column
  // The GURPS to-hit calculator's button (Task 24, gm-tohit.js opens it): `data-tohit` names the row it opens for.
  const TH = () => (window.RunSheetToHit && window.RunSheetToHit.available() ? window.RunSheetToHit : null);
  const toHitButton = (id, rowId) => (TH() ? `<button type="button" id="${id}" data-tohit="${esc(rowId || '')}" title="${esc(TH().title)}">To-hit</button>` : '');
  function sideHTML(d) {
    const f = d.fight;
    const view = f.view;
    syncMelee(f);
    syncDmg(f);
    // the toolbar's To-hit: the PC whose turn it is (the panel then shows a foe: FM.actingRow never gives the turn's
    // PC), else the row the panel shows
    const turnRow = f.view.rows.find((x) => x.id === f.turn);
    const shown = turnRow && turnRow.kind === 'pc' ? turnRow : actingOf(f).row;
    let h = '<div class="fview"><div class="fo" id="fOrder"><div class="fotop">';
    h += `<div class="fh"><b>${f.started ? `Round ${esc(f.round)}` : 'Setting up'}</b>`
      // a system that works the order out (CoC's DEX, GURPS's Basic Speed) has nothing to roll
      + (rolled() ? '<button type="button" id="fRoll" title="Roll d20 + modifier for every ticked foe and ally with no number yet (never a PC)">Roll</button>' : '')
      + '<button type="button" id="fSort" title="Sort once by initiative; whose turn it is stays">Sort</button>'
      + `<button type="button" id="fNext" class="primary">${f.started ? 'Next ▸' : 'Start ▸'}</button><span class="sp"></span>`
      + `<button type="button" id="fArea" class="${ui.area ? 'on' : ''}" aria-pressed="${ui.area}" title="Tick several rows, type the damage once">Area</button>`
      + toHitButton('fToHit', shown && shown.kind !== 'lair' ? shown.id : '')
      + '<button type="button" id="fPause" title="Play the beat on (a bargain, a parley); every number is kept">Pause</button>'
      + `${RP.armBtn('fightEnd', 'End fight', 'id="fEnd"', 'End the fight: two clicks. Every status is kept')}`
      + `${RP.layout.pv ? '' : '<button type="button" id="fPvShow" title="Bring the players\' screen preview back">Players\' screen ▸</button>'}</div>`;
    const missing = ui.ask === f.id && !f.started ? missingInit(view) : [];
    if (missing.length) h += `<div class="fask">No initiative yet for ${esc(missing.map((r) => r.gmName).join(', '))}. Start anyway? <button type="button" id="fStartAnyway" class="primary">Start anyway</button> <button type="button" id="fAskNo">Not yet</button></div>`;
    // every group holding a ticked PC is in (proof M2); Add offers only the rest
    const inFight = FM.fightGroupKeys(f, RP.groups());
    // a group nobody stands in any more (its people joined another) goes once someone is in (PRENTICE's review 2)
    const someone = inFight.filter((g) => groupWho(g));
    // a night with no Plan (Task 8, P7): a place nobody stands at yet reads as the place alone, never "— · <place>", and a
    // group holding every PC is "the crew"
    const rec = Boolean(model().record);
    const chip = (g) => (rec && !groupWho(g) ? esc(RP.groupLabel(g, d)) : `${esc(groupWho(g) || '—')} · ${esc(RP.groupLabel(g, d))}`);
    const addWho = (k) => (rec && groupPcs(k).length && groupPcs(k).length === (model().pcs || []).length ? 'the crew' : groupWho(k));
    h += `<div class="fin"><span class="muted">In this fight:</span> ${(someone.length ? someone : inFight).map((g) => `<span class="gchip">${chip(g)}</span>`).join(' ')}</div>`;
    const others = RP.groups().filter((g) => !inFight.includes(g.key));
    h += `<div class="fadd"><span class="muted">Add:</span> ${others.map((g) => `<button type="button" data-faddgroup="${esc(g.key)}">+ ${esc(addWho(g.key))} at ${esc(RP.groupLabel(g.key, d))}</button>`).join(' ')}`
      + contingencyAdds(f, d)
      + `<span class="addname"><input id="fAddName" value="${esc(ui.addText)}" placeholder="anyone, by name" autocomplete="off" aria-label="Add anyone in the cast to the fight"><span class="fhits" id="fHits">${hitsHTML()}</span></span>`
      + `<input id="fAddCount" inputmode="numeric" autocomplete="off" maxlength="2" value="${esc(ui.addCount)}" aria-label="How many"><button type="button" id="fAddGo" title="${esc(addLabel())}">${esc(addLabel())}</button>`
      + `<button type="button" class="tg${ui.addHidden ? ' on' : ''}" id="fAddHidden" aria-pressed="${ui.addHidden}" title="${ui.addHidden ? 'The next new foe goes in hidden: the players see its unseen word until you mark it seen. Click: shown by name' : 'A new foe goes in seen: the players see the name you type. Click: add the next one hidden'}">add hidden</button>`
      + `<span class="note" id="fAddSay" role="status">${esc(ui.addSay)}</span>${groupAdds(f, d) ? ` ${groupAdds(f, d)}` : ''}</div>`;
    h += offerHTML();
    h += quickHTML();
    h += joinsHTML(f);
    if (ui.area) {
      const n = f.rows.filter((r) => ui.sel[r.id] && r.in).length;
      const offer = areaOffer(f);
      h += `<div class="areabar"><b>Area</b> <span>${n} ticked</span> · ½ on each row that saved <input id="fAreaDmg" value="${esc(ui.areaDmg)}" placeholder="damage" inputmode="numeric" autocomplete="off" aria-label="Area damage">`
        + offer.names.map((x) => `<label class="spend"><input type="checkbox" data-fspend="${esc(x)}" ${offer.chosen === x ? 'checked' : ''}> spend ${esc(x)}</label>`).join('')
        + `<button type="button" id="fAreaGo" class="primary" ${n ? '' : 'disabled'}>Apply</button><button type="button" id="fAreaDone">Done</button></div>`;
    }
    h += `</div><ol class="to" data-keepscroll="order">${view.rows.map((r) => rowHTML(r, f, view)).join('')}</ol></div>`;
    // the divider between the order and the panel under it (Ant, Session 17): drag it to share the height; the page keeps it
    h += '<div class="fsplit" role="separator" aria-orientation="horizontal" tabindex="0" aria-label="Share the height between the order and the panel under it" title="Drag to give the order or the panel more height; double-click: back to the default"></div>';
    h += `${actingHTML(d)}</div>`;
    return h;
  }
  // A contingency with people the fight does not hold yet: "+ If: …" brings them in (its foes, its allies).
  function contingencyAdds(f, d) {
    return d.beats.filter((b) => b.contingency && b.key !== f.beat).filter((b) => {
      const foes = b.foes || [];
      const people = (b.who || []).filter((w) => w.note);
      if (!foes.length && !people.length) return false;
      const haveFoe = (fo) => f.rows.some((r) => r.foeKey === fo.key);
      const havePerson = (w) => f.rows.some((r) => r.note === w.note);
      return !(foes.every(haveFoe) && people.every(havePerson));
    }).map((b) => {
      const t = b.title.length > 34 ? `${b.title.slice(0, 33)}…` : b.title;
      return `<button type="button" data-faddbeat="${esc(b.key)}" title="Bring this contingency's people into the fight: ${esc(b.title)}">+ If: ${esc(t)}</button>`;
    }).join(' ');
  }
  // The Add list is a row of the Add line, in flow: it never lies over the order (final review P-A1, re-review). It
  // closes on Esc at once, and after any press outside the Add control once that press's click has landed: closing
  // moves the order back up, so it must not happen under the pointer mid-press. The typed words stay in the box.
  function closeAddList() {
    if (!ui.addHits.length) return false;
    ui.addHits = [];
    const box = $('#fHits');
    if (box) box.innerHTML = '';
    return true;
  }
  // The count box and the Add button are the Add control's own: a press on them keeps the list (type a name, set
  // the count, then pick "+ New").
  const ADD_PARTS = '.addname, #fAddCount, #fAddGo, #fAddHidden';
  let closeOwed = false;
  const closeIfOwed = () => { if (!closeOwed) return; closeOwed = false; closeAddList(); };
  document.addEventListener('pointerdown', (ev) => {
    if (ui.addHits.length && !(ev.target.closest && ev.target.closest(ADD_PARTS))) closeOwed = true;
  }, true);
  window.addEventListener('click', () => setTimeout(closeIfOwed, 0));
  // a PC's spells fold stays as the GM left it through redraws
  document.addEventListener('toggle', (ev) => {
    const el = ev.target;
    // a foe's Attacks fold (#917): drawn whole once opened, the weapon list read the first time
    if (el instanceof HTMLDetailsElement && el.dataset.fweapons !== undefined) {
      const id = el.dataset.fweapons;
      if (Boolean(ui.weapOpen[id]) === el.open) return;
      if (el.open) ui.weapOpen[id] = true; else delete ui.weapOpen[id];
      if (el.open) { forgetFailedWeapons(); RP.render(); loadWeapons(viewRow(id)); }
      return;
    }
    if (el instanceof HTMLDetailsElement && el.dataset.fspells !== undefined) {
      const was = Boolean(ui.spellsOpen[el.dataset.fspells]);
      if (el.open) ui.spellsOpen[el.dataset.fspells] = true; else delete ui.spellsOpen[el.dataset.fspells];
      // opened by the GM (not a redraw of an open one): its spells come into view, top and bottom where they fit
      if (el.open && !was) el.scrollIntoView({ block: el.offsetHeight < window.innerHeight - topH() ? 'nearest' : 'start' });
    }
  }, true);
  // A box that still holds typed words opens its list again when it is pressed or tabbed back into, as the Move box
  // does (PRENTICE's PR review 2)
  function reopenAddList(t) {
    if (!t || t.id !== 'fAddName' || !t.value.trim() || ui.addHits.length) return;
    ui.addHits = FM.addChoices(addCast(), t.value, RS.castSearch);
    const box = $('#fHits');
    if (box) box.innerHTML = hitsHTML();
  }
  document.addEventListener('pointerdown', (ev) => { if (ev.target && ev.target.id === 'fAddName') reopenAddList(ev.target); }, true);
  document.addEventListener('focusin', (ev) => reopenAddList(ev.target));
  document.addEventListener('pointerup', () => { if (closeOwed) setTimeout(closeIfOwed, 0); }, true);
  document.addEventListener('pointercancel', closeIfOwed, true);
  // ---- quick figures for new foes, all at once (#897 e): never required, never blocking ----
  const quickFigures = () => (rules().quickFigures || []).filter((q) => q && typeof q.key === 'string');
  // a figure's check: the panel's own (its STAT entry), else the row's max HP or AC box
  const quickOk = (key) => (STAT[boxStat(key)] ? STAT[boxStat(key)].ok : key === 'max' ? STAT.fmax.ok : key === 'ac' ? STAT.fac.ok : /^\d{1,3}$/);
  function quickHTML() {
    const q = ui.quick;
    if (!q) return '';
    const n = q.ids.filter((id) => rowById(id)).length;
    if (!n) return '';
    const many = n > 1;
    const ask = many ? `Same stats for all ${n} ${q.name}s?` : `Quick figures for ${q.name}?`;
    const box = (x) => `<label class="fql">${esc(x.label)}<input type="text" data-fq="${esc(x.key)}" value="${esc(q.vals[x.key] || '')}" autocomplete="off" inputmode="${x.key === 'speed' ? 'decimal' : 'numeric'}"${q.bad[x.key] ? ' aria-invalid="true"' : ''} aria-label="${esc(`${x.label} for ${many ? `all ${n}` : q.name}`)}"></label>`;
    const hint = Object.keys(q.bad).length ? 'That box needs a plain number.' : 'Any box left empty stays empty. Enter applies, Escape closes.';
    return `<div class="fquick" id="fQuick" role="group" aria-labelledby="fQuickQ"><p class="q" id="fQuickQ">${esc(ask)} <span class="muted">${many ? 'Give them once; each keeps its own HP after that.' : 'Leave it for later if you like.'}</span></p>`
      + `<div class="fqf">${quickFigures().map(box).join('')}<button type="button" id="fQuickGo" class="primary">${many ? `Apply to all ${n}` : 'Apply'}</button><button type="button" id="fQuickNo">Later</button></div>`
      + `<p class="note" id="fQuickHint">${esc(hint)}</p></div>`;
  }
  function closeQuick(later) {
    const q = ui.quick;
    ui.quick = null;
    RP.render();
    if (later && q) { pickBlank(q.ids); return; }
    RP.focusTo('#fAddName');
  }
  // Apply: the figures on the first new row, then Same for all from it (the one copy the fight already has), so every
  // row starts from them and keeps its own HP from then on
  function applyQuick() {
    const q = ui.quick;
    if (!q) return;
    const box = (k) => document.querySelector(attr('data-fq', k));
    q.bad = {};
    const got = [];
    for (const x of quickFigures()) {
      const el = box(x.key);
      const v = String(el ? el.value : q.vals[x.key] || '').trim();
      q.vals[x.key] = v;
      if (!v) continue;
      if (!quickOk(x.key).test(v)) { q.bad[x.key] = true; continue; }
      got.push([x.key, /^[+-]?\d+(?:\.\d+)?$/.test(v) ? Number(v) : v]);
    }
    if (Object.keys(q.bad).length) { RP.render(); RP.focusTo(attr('data-fq', Object.keys(q.bad)[0])); return; }
    const ids = q.ids.filter((id) => rowById(id));
    if (!got.length || !ids.length) { closeQuick(false); return; }
    const src = ids[0];
    for (const [k, v] of got) {
      if (k === 'max') F({ type: 'setMax', row: src, max: v });
      else if (k === 'ac') F({ type: 'setAc', row: src, ac: v });
      else F({ type: 'setStat', row: src, key: k, value: v });
    }
    if (ids.length > 1) F({ type: 'sameForAll', row: src });
    const names = ids.map((id) => rowById(id)).filter(Boolean).map((r) => r.gmName || r.name);
    ui.addSay = `Given to ${names.length > 1 ? `${names[0]} to ${names[names.length - 1]}` : names[0]}.`;
    closeQuick(false);
  }

  // ---- a group note's stat lines (#880): offered to tick in, never required ----
  function openOffer(note) {
    const g = groupOf(note);
    if (!g) return;
    ui.addText = '';
    ui.addHits = [];
    const box = $('#fAddName');
    if (box) box.value = '';
    ui.offer = { note, ticks: {}, counts: Object.fromEntries(g.lines.map((l, i) => [i, String(l.count)])) };
    RP.render();
    RP.focusTo(attr('data-foffert', '0'));
  }
  function offerPicks() {
    const o = ui.offer;
    const g = o && groupOf(o.note);
    if (!g) return [];
    return g.lines.map((l, i) => ({ at: i, label: l.label, count: Math.max(1, Math.min(20, Math.floor(Number(o.counts[i])) || 1)) })).filter((p) => o.ticks[p.at]);
  }
  function takeOffer() {
    const picks = offerPicks();
    if (!picks.length) return;
    const note = ui.offer.note;
    ui.offer = null;
    addTo({ lines: { note, picks: picks.map((p) => ({ at: p.at, count: p.count })) } }, picks.map((p) => `${p.label}${p.count > 1 ? ` \u00d7${p.count}` : ''}`).join(', '));
  }
  // The group notes this fight already names (its beat's who line links one, or a row has its note), each a button that
  // opens its offer
  function groupAdds(f, d) {
    const b = (d.beats || []).find((x) => x.key === f.beat);
    const named = new Set(f.rows.map((r) => r.note).concat(((b && b.who) || []).map((w) => w.note)).filter(Boolean));
    return groupsOf().filter((g) => named.has(g.note) && !(ui.offer && ui.offer.note === g.note))
      .map((g) => `<button type="button" data-foffergroup="${esc(g.note)}" title="${esc(`The stat lines in ${g.name}: tick the ones this fight uses`)}">+ from ${esc(g.name)}</button>`).join(' ');
  }
  function offerHTML() {
    const o = ui.offer;
    const g = o && groupOf(o.note);
    if (!g) return '';
    const n = offerPicks().length;
    const line = (l, i) => `<span class="oline"><label><input type="checkbox" data-foffert="${i}" ${o.ticks[i] ? 'checked' : ''}> ${esc(l.label)}</label>`
      + `<input type="number" min="1" max="20" data-fofferc="${i}" value="${esc(o.counts[i])}" aria-label="How many ${esc(l.label)}">`
      + `<span class="muted">${esc(`HP ${l.foe.hp}`)}</span></span>`;
    return `<div class="foffer" id="fOffer" role="group" aria-label="${esc(`Stat lines in ${g.name}`)}"><span class="muted">From ${esc(g.name)}: tick the ones in this fight</span>`
      + `${g.lines.map(line).join('')}<button type="button" id="fOfferGo" class="primary" ${n ? '' : 'disabled'}>Add ticked</button><button type="button" id="fOfferNo">Close</button></div>`;
  }
  function hitsHTML() {
    return ui.addHits.map((c) => (c.isNew
      ? `<button type="button" class="new" data-faddnew="${esc(c.name)}">${esc(c.label)}</button>`
      : `<button type="button" data-faddpick="${esc(c.note)}">${esc(c.name)}<span class="t">${esc(c.type)}</span></button>`)).join('');
  }
  // The fight's join lines that can still be taken back: an add nobody has touched (fight-math's `undoable`).
  function undoLines(f) {
    return (state().events || []).filter((e) => e.fight && e.join && FM.undoable(f, e.join)).slice(-3).reverse();
  }
  function joinsHTML(f) {
    const lines = undoLines(f);
    if (!lines.length) return '';
    return `<div class="fjoins">${lines.map((e) => `<span class="fj">${esc(e.text)} <button type="button" data-fundo="${esc(e.join)}" title="Takes back this add whole: the rows it made, and anyone it brought in from the bench">Undo</button></span>`).join('')}</div>`;
  }

  // ------------------------------------------------------------------ drawing: the beats column
  // `pts` the points to list (the beat's own when not given), each marked under the beat as page-common's pointMark reads it
  function pointsHTML(b, lit, pts) {
    return `<ul class="pts">${(pts || b.points || []).map((p) => {
      const st = (state().points[p.key] && state().points[p.key].mark) || '';
      // the beat's own marks (audit S7): the box lands or clears, missed and overtaken a small button each
      return `<li class="${st}"><button class="ptb ${st}" data-pt="${esc(p.key)}" data-beat="${esc(b.key)}" type="button" title="${esc(RP.PT_TITLE[st])}" aria-label="${esc(RP.PT_TITLE[st])}">${PT[st]}</button><span class="pt-t">${lit.has(p.key) ? '<b class="now">NOW</b> ' : ''}${p.textHtml || esc(p.text)}</span>${RP.ptAltHTML(p, b, st)}</li>`;
    }).join('')}</ul>`;
  }
  // The row the GM last hurt or set Out (#897 d), read off the order as it changes by any route (the damage box, a card,
  // another window): a row whose HP fell, or that went Out, since the last look. Null until one has.
  // A row down by the system's rule (fix wave FV, D3: "Jot: X dropped." was offered for one merely hurt): set Out, at or
  // under 0 HP (the players' screen's "Down" too), or carrying a status that takes them out of the fight
  // The HP part is the system's own rule, the players' "Down" (FM.isDown, Sol final review): a GURPS row at 0 HP who passed
  // HT to stay conscious is up, and no jot is offered
  const DOWN_STATUS = /^(?:unconscious|dying|dead|down|incapacitated|mortal wound)$/i;
  const isDropped = (r) => Boolean(r) && (FM.isDown(r, ((model().rules || {}).players || {}).wound)
    || (Array.isArray(r.conds) ? r.conds : []).some((c) => DOWN_STATUS.test(String(c))));
  // The row that last went down (dropped since the last draw), while it is still in and still down.
  function lastDropped(f) {
    if (!ui.hurt || ui.hurt.fight !== f.id) ui.hurt = { fight: f.id, down: null, last: null };
    const h = ui.hurt;
    const rows = f.view.rows;
    if (h.down) for (const r of rows) if (isDropped(r) && !h.down[r.id]) h.last = r.id;
    h.down = Object.fromEntries(rows.map((r) => [r.id, isDropped(r)]));
    return rows.find((r) => r.id === h.last && r.in && isDropped(r)) || null;
  }
  // The jot buttons (#897 d): "<name> dropped." for the row last down (never one only hurt); a Plan's own words only where
  // the Plan has them: Bargain offered on a Plan sheet, Contingency fired where the session has a contingency beat.
  function jotsHTML(d, f) {
    const down = lastDropped(f);
    const lines = [];
    if (down) lines.push(`${down.gmName} dropped.`);
    if (!model().record) lines.push('Bargain offered.');
    if (d.beats.some((x) => x.contingency)) lines.push('Contingency fired.');
    if (!lines.length) return '';
    return `<div class="bbtns">${lines.map((t) => `<button type="button" data-fjot="${esc(t)}" title="${esc(`Writes "${t}" to the fight's notes`)}">Jot: ${esc(t)}</button>`).join('')}</div>`;
  }
  // The hub places this fight is at that have Points to land of their own: the Stage scene it started from, and the places
  // its panels stand for (Fight here on the run sheet has no scene). In the beat's order.
  // page-common's: a beat of one place answers to the beat's key too (Sol review I5), the rule stage-points.js uses
  const placesOfFight = (f, b) => window.RunSheetPageCommon.placesOfFight(f, b);
  function cutHTML(d) {
    const f = d.fight;
    const b = d.beats.find((x) => x.key === f.beat);
    const jots = jotsHTML(d, f);
    // a fight from a Stage scene with no beat (made at the table, or a night with no Plan) has no beat to lose: its
    // title and jots, never "no longer in the Plan"
    if (!b && f.scene) return `<div class="cut" id="fightCut" data-fscope="cut"><h2>⚔ ${esc(f.title)}</h2>${jots}</div>`;
    if (!b) return `<div class="cut gone" id="fightCut" data-fscope="cut"><h2>⚔ ${esc(f.title)}</h2><p class="warn">This fight's beat is no longer in the Plan</p>${jots}</div>`;
    const lit = f.view.lit;
    // `data-fscope`: a redraw puts focus back on a control here, never on its copy in the scene details (redraw.js)
    let h = `<div class="cut" id="fightCut" data-fscope="cut"><h2>⚔ ${esc(b.title)} <a class="lk" data-pane="beat" title="The whole beat in this pane">full beat ↓</a></h2>`;
    // the fight's hub place's own Points to land first, under its name (PRENTICE review I2: on the Stage the details are
    // hidden while the fight runs, so these showed nowhere), then the beat's; the same marks as on the sheet
    const placed = placesOfFight(f, b);
    if (placed.length || (b.points || []).length) {
      h += '<h4 class="lab">Points to land</h4>';
      for (const sp of placed) h += `<p class="ptplace">${sp.note ? RP.link(sp.note, sp.name) : esc(sp.name)}</p>${pointsHTML(b, lit, sp.points)}`;
      if ((b.points || []).length) h += `${placed.length ? '<p class="ptplace">Anywhere here</p>' : ''}${pointsHTML(b, lit)}`;
    }
    if ((b.who || []).length || (b.arrivals || []).length) {
      // an unmasked person goes by the unmasked name and play-as, as on the full beat
      h += `<h4 class="lab">Who's here</h4><div class="cwho">${(b.who || []).map((w) => {
        const um = w.note ? RP.unmaskOf(w.note) : null;
        const on = um && RP.isUnmasked(d, w.note);
        const name = on ? um.name : w.name;
        const pa = on && um.playAs ? esc(um.playAs) : (w.playAsHtml || esc(w.playAs || ''));
        return `<div>${w.note ? RP.face(w.note, 'face', d) : ''} <b>${w.note ? RP.link(w.note, name) : esc(name)}</b>${pa ? ` <span class="muted">${pa}</span>` : ''}</div>`;
      }).join('')}${(b.arrivals || []).map((a) => RP.cueHTML(b, a, new Set())).join('')}</div>`;
    }
    // a fight at a place moved nobody there (Part 6 call 4): say so, and who stands there
    if (b.placeBeat) {
      const there = (model().pcs || []).filter((p) => { const x = state().positions[p.note]; return x && x.beat === b.key; });
      h += `<p class="note">${b.newPlace ? 'A place typed tonight. ' : ''}Fight here moves nobody: ${there.length ? `${esc(there.map((p) => first(p.name)).join(', '))} ${there.length > 1 ? 'stand' : 'stands'} here` : 'no PC stands here'}.</p>`;
    }
    if ((b.ifs || []).length) {
      h += `<h4 class="lab">If they…</h4><div class="tw"><table class="ifs"><tbody>${b.ifs.map((r) => `<tr class="${lit.has(r.key) ? 'lit' : ''}"><td>${lit.has(r.key) ? '<b class="now">NOW</b> ' : ''}${r.doHtml || esc(r.do)}</td><td>${r.thenHtml || esc(r.then)}</td></tr>`).join('')}</tbody></table></div>`;
    }
    return `${h}${jots}</div>`;
  }
  // Paused: a strip of the order (names, foes' HP) kept at the top of the beats, with Resume.
  function stripHTML(d) {
    const f = d.fight;
    const items = f.view.rows.filter((r) => r.in && r.kind !== 'lair').map((r) => {
      const hp = r.kind === 'foe' && isNum(r.hp) ? ` <span class="h">${r.hp}/${isNum(r.max) ? r.max : '?'}</span>` : '';
      return `<li class="${f.turn === r.id ? 'cur' : ''} ${r.out ? 'out' : ''}">${esc(r.gmName)}${hp}</li>`;
    }).join('');
    return `<div class="pstrip" id="fightStrip"><b>Fight paused</b><span class="muted">${f.started ? `round ${esc(f.round)}` : 'not started'}</span><ol>${items}</ol><button type="button" id="fResume" class="primary">Resume</button></div>`;
  }
  function afterHTML(d) {
    const a = d.afterFight;
    return `<div class="after" id="afterFight"><div class="ah"><b>After the fight${a.title ? ` at ${esc(a.title)}` : ''}</b><span class="note">Nothing ends because the fight did: clear what the rules end.</span><button type="button" id="fAfterAll">Clear all</button></div><ul>${a.rows.map((r) => `<li><b>${esc(r.name)}</b> ${r.statuses.map((st) => `<button type="button" class="chip" data-fafter="${esc(`${r.id}|${st}`)}" title="Clear ${esc(st)}">${iconBefore(st)}${esc(st)} ✕</button>`).join('')}</li>`).join('')}</ul></div>`;
  }
  const lastFight = () => { const fs = state().fights || []; return fs[fs.length - 1] || null; };

  // ------------------------------------------------------------------ the part
  const part = {
    rowBoxChanged(on) { carryEntries(on); },
    // every focusable control the fight draws that has no id, so a redraw puts focus back on it (proof N1: a status
    // select pressed while a typed number committed lost focus to the page). Controls with an id (the Add box, the
    // count, Roll, Next, the area box…) are found by it.
    focusAttrs: ['data-fini', 'data-fhp', 'data-fmax', 'data-fac', 'data-ffpmax', 'data-fother', 'data-fstatus', 'data-ftick', 'data-fsel',
      'data-fvis', 'data-fhalf', 'data-fahalf', 'data-fres', 'data-fout', 'data-fmore', 'data-fgun', 'data-fds', 'data-flr', 'data-fla', 'data-frch',
      'data-fun', 'data-fsame', 'data-fside', 'data-fundo', 'data-faddgroup', 'data-faddbeat', 'data-faddpick', 'data-faddnew', 'data-foffert', 'data-fofferc', 'data-foffergroup', 'data-fq',
      'data-fspend', 'data-fafter', 'data-fjot', 'data-fight', 'data-fplace', 'data-fcbtn', 'data-fcardpick', 'data-fcardopen', 'data-fcardstat', 'data-fshock',
      'data-fshockset', 'data-fdef', 'data-fpdef', 'data-fretreat', 'data-fman', 'data-fmand', 'data-fmanrow',
      'data-fmelee', 'data-fmdice', 'data-fmdopen', 'data-fmlvl', 'data-fmx', 'data-fmout', 'data-fdmgdb', 'data-fdmgimp', 'data-fdmgx', 'data-fdmgclose',
      'data-fdmgpick', 'data-fshoot', 'data-fshr', 'data-fshc', 'data-fshgun', 'data-fshdive', 'data-fshdv', 'data-fshroll', 'data-fshlvl', 'data-fshx',
      'data-fshmal', 'data-faim', 'data-faimoff', 'data-freload', 'data-ftyped',
      'data-fwn', 'data-fwl', 'data-fwd', 'data-fwfind', 'data-fwlist', 'data-fpwfill', 'data-fpamt', 'data-fppool', 'data-fptype', 'data-fploc', 'data-fpside', 'data-fpapply', 'data-fpheal', 'data-fptemp', 'data-frowbox', ...PANEL_KEYS.map((k) => `data-fs-${k}`)],
    // Fight here on a place tile or a place's drawer (plan 6a Task 7); nothing while a fight runs
    placeButtons(note) {
      if (!allowed() || state().fight || !(model().placeKeys || {})[note]) return '';
      return `<button type="button" data-fplace="${esc(note)}" title="Fight here: the place's creatures are ticked in, its people benched; only PCs standing here are ticked, and nobody moves">Fight here</button>`;
    },
    beatButtons(b) {
      if (!allowed()) return '';
      const f = state().fight;
      if (!f) return `<button type="button" data-fight="${esc(b.key)}" title="Fight here: the beat's foes and allies, and the PCs standing here, are ticked in">Fight</button>`;
      if (f.beat === b.key) return '';
      return `<button type="button" data-faddbeat="${esc(b.key)}" title="Bring this beat's PCs, foes and allies into the fight">Add to the fight</button>`;
    },
    side() {
      const s = state();
      const f = s.fight;
      if (f && ui.fightId !== f.id) { ui.fightId = f.id; endArea(); ui.other = {}; ui.peek = null; ui.pe = {}; }
      // another window's fight won the race (decision 1)
      if (ui.mine && f && f.id !== ui.mine && !(s.fights || []).some((x) => x.id === ui.mine)) {
        ui.mine = null;
        setTimeout(() => RP.note('A fight is already running; this page now shows it.', { id: `race:${f.id}` }), 0);
      }
      if (!f || f.paused) return null;
      return sideHTML(RP.derived());
    },
    // The right pane in a fight (plan 6a Task 10): the cut, under the fight's title; nothing paused or after.
    pane(d) {
      const f = state().fight;
      if (!f) lostDmg();
      if (!f || f.paused) return null;
      const b = d.beats.find((x) => x.key === f.beat);
      return { title: b ? b.title : f.title, beat: f.beat, cut: cutHTML(d) };
    },
    sheetTop(d) {
      const f = state().fight;
      if (f) return f.paused ? stripHTML(d) : cutHTML(d);
      const last = lastFight();
      if (d.afterFight && !(last && d.beats.some((b) => b.key === last.beat))) return afterHTML(d);
      return '';
    },
    beforeBeat(b) {
      if (state().fight) return '';
      const last = lastFight();
      if (!last || last.beat !== b.key) return '';
      const d = RP.derived();
      return d.afterFight ? afterHTML(d) : '';
    },
    click(ev) { return onClick(ev); },
    // Rows the order's least width is measured with as well as its own (the page's orderMin, gm.js or stage-fight-host.js; Task 34): a foe row with the
    // fight's longest name and two-digit figures, once acting and once not, so the order's column is as wide from Fight
    // as its rows can grow and the split beside it holds still as they gain numbers. It reserves only what this fight
    // can show: a Block where some foe or ally has one, a gun's Shoot and aim where some row can shoot. CoC measures it
    // as if an attacker were acting (the melee strip and its typed boxes), so Start and a turn passing move nothing.
    // Deliberately, a kind of figure that first appears mid-fight (a Block typed later) moves the split once: reserving
    // every kind would cost the run list at 1449 in every fight (the coordinator's ruling, Task 34 fix round). CoC and
    // GURPS only (D&D's rows keep today's measure). `d` is the render's own.
    // the rem a row's name may reserve in the order's least width, where the system sets one (CoC's 11, Task 38 fix
    // round); none keeps the page's own
    nameCap(d) {
      const f = d && d.fight;
      const fr = rules().fight || rules();
      return f && isNum(fr.nameCap) ? fr.nameCap : null;
    },
    // where focus goes when the page loads with a fight running (PRENTICE review M4): the acting row's entry box, else
    // the first row's that has one; none outside a fight
    bootFocus() {
      const f = state().fight;
      if (!f) return null;
      // with no box on the rows (#916), the panel's amount box
      if (!rowBox()) { const p = document.querySelector('#acting [data-fpamt]'); return p ? attr('data-fpamt', p.dataset.fpamt) : '#fNext'; }
      const row = (f.started && f.turn && document.querySelector(attr('data-fhp', f.turn))) || document.querySelector('#side [data-fhp]');
      return row ? attr('data-fhp', row.dataset.fhp) : '#fNext';
    },
    measureRows(d) {
      const f = d && d.fight;
      if (!f || f.paused || !panelBoxes().length) return [];
      const rows = f.view.rows.filter((r) => r.kind !== 'lair');
      const longest = rows.reduce((a, r) => (String(r.gmName || '').length > a.length ? String(r.gmName) : a), '');
      const C = cocRules();
      const block = rows.some((r) => r.kind !== 'pc' && isNum(r.block));
      // CoC's MP read-out where some row has spells (Task 38 fix round); the measured row is a foe, so no SAN
      const caster = Boolean(C) && rows.some((r) => r.caster === true);
      const gun = Boolean(C && C.firearm) && rows.some((r) => CMath.canShoot(r));
      // two-digit figures, as a hurt foe's are (`-13/11`, `Parry 13`); the initiative box is a fixed width
      const full = { ...FM.blankRow({ id: '\u2007measure', name: longest }), gmName: longest, kind: 'foe', in: true, seen: false,
        ini: initPlaces() ? 9.99 : 99, hp: -99, max: 99, temp: 0, fp: -9, fpMax: 99, mp: 99, mpMax: 99, san: 99, sanMax: 99,
        skill: 99, dodge: 99, parry: 99, block: block ? 99 : null, dex: 99, conds: [], cards: [], firearms: gun ? 99 : null, caster };
      // CoC's attacker for the not-acting row: an NPC (so both sides' typed boxes show) that can shoot when any row can
      const attacker = C ? { ...full, id: '\u2007attacker', gmName: 'x' } : null;
      const as = (acting) => {
        ui.measure = { attacker: acting ? full : attacker };
        try { return rowHTML(full, { ...f, turn: acting ? full.id : (attacker ? attacker.id : null) }, f.view); } finally { ui.measure = null; }
      };
      return [as(true), as(false)];
    },
    // after every layout pass (the page's applyLayout): the rows' status strips fit their room
    afterLayout() {
      fitChips();
      showNewCards();
      // a row picked by its name: its panel's Defend row (else the panel's top) comes into view below any cards waiting
      // above it, so cards left waiting never bury the panel (PRENTICE review M1); the cards stay a scroll up
      if (ui.showPanel) {
        ui.showPanel = false;
        const to = document.querySelector('#acting .pdefs') || document.querySelector('#acting .ahead, #acting h3');
        if (to) to.scrollIntoView({ block: 'nearest', inline: 'nearest' });
      }
      // a damage box this page's exchange opened takes focus, after the redraw has put focus back where it was
      if (ui.dmgFocus) { const id = ui.dmgFocus; ui.dmgFocus = null; setTimeout(() => RP.focusTo(boxSel(id)), 0); }
      // an untouched box that shut keeps focus but not its remembered entry (the redraw puts typed words back)
      if (ui.dmgClear) {
        const id = ui.dmgClear;
        ui.dmgClear = null;
        setTimeout(() => { const b = document.querySelector(attr('data-fhp', id)); if (b && !(ui.dmg && ui.dmg.on === id)) { b.value = ''; markPending(b); } }, 0);
      }
    },
    probe() {
      const d = RP.derived();
      const out = { fight: null, after: d.afterFight, layout: layout() };
      const f = d.fight;
      if (f) {
        const acting = $('#acting h3');
        out.fight = {
          id: f.id, groups: f.groups, turn: f.turn, round: f.round, started: f.started, paused: f.paused, area: ui.area,
          ask: Boolean($('.fask')), actingName: acting ? acting.textContent : null,
          actingStatuses: Array.from(document.querySelectorAll('#acting .nums .st'), (b) => b.textContent.replace(/ ✕$/, '')),
          rows: f.view.rows.map((r) => ({
            id: r.id, note: r.note, copy: r.copy, kind: r.kind, side: sideWord(r), name: r.gmName, in: r.in, held: Boolean(r.held), ini: isNum(r.ini) ? r.ini : null, mod: r.mod,
            hp: r.hp, max: r.max, ac: r.ac, temp: r.temp, conds: r.conds, exhaustion: r.exhaustion, conc: r.conc, out: r.out, seen: r.seen, undetected: Boolean(r.undetected),
            recharge: (r.recharge || []).map((x) => ({ name: x.name, ready: x.ready, rolled: x.rolled })),
            // the systems' figures (step 6b)
            fp: r.fp, fpMax: r.fpMax, mp: r.mp, mpMax: r.mpMax, san: r.san, sanMax: r.sanMax, dex: r.dex, st: r.st, ht: r.ht, dx: r.dx,
            speed: r.speed, fighting: r.fighting, marks: r.marks, deepest: r.deepest, tired: r.tired, gun: r.gun, from: r.from,
            er: r.er, erMax: r.erMax, caster: r.caster, dr: r.dr, faceOpen: r.faceOpen, hit: r.hit, crippled: r.crippled,
            shock: r.shock || 0, cards: r.cards || [],
            weapons: r.weapons || null,
            skill: r.skill, dodge: r.dodge, parry: r.parry, block: r.block, parries: r.parries || 0, blocks: r.blocks || 0, defended: r.defended || 0, retreat: Boolean(r.retreat),
            manoeuvre: r.manoeuvre || null, aodDefence: r.aodDefence || null, aim: r.aim || 0, evaluate: r.evaluate || 0,
            // CoC's melee (Task 16): the count, the switch, and what the row's buttons and stepper show
            meleeDefences: r.meleeDefences || 0, outnumberedOff: Boolean(r.outnumberedOff), attacks: r.attacks, build: r.build, db: r.db,
            meleeButtons: Array.from(document.querySelectorAll(`li[data-frow="${CSS.escape(r.id)}"] [data-fmelee]`), (b) => ({ text: b.textContent, dflt: b.classList.contains('dflt') })),
            // the dice button's net (Task 38: it carries the net; ± is none)
            meleeDice: (() => { const e = document.querySelector(`li[data-frow="${CSS.escape(r.id)}"] [data-fmdopen]`); return e ? e.textContent.replace('\u00b1', '0') : null; })(),
            // CoC's firearms (Task 19): the Shoot and aim buttons drawn, the marks
            shoot: Boolean(document.querySelector(`li[data-frow="${CSS.escape(r.id)}"] [data-fshoot]`)),
            aimButton: Boolean(document.querySelector(`li[data-frow="${CSS.escape(r.id)}"] [data-faim]`)),
            guns: (r.guns || []).map((g) => g.name), aiming: r.aiming || null, lostAttack: r.lostAttack || null, reload: r.reload || null,
          })),
          shot: ui.shot ? { shooter: ui.shot.shooter, target: ui.shot.target, range: ui.shot.range, chips: shotChips(ui.shot), gun: ui.shot.gun, mal: ui.shot.mal,
            dive: ui.shot.dive, rolling: ui.shot.rolling || Boolean(ui.shot.diveRolling), last: ui.shot.last } : null,
          melee: ui.melee ? { target: ui.melee.target, attacker: ui.melee.attacker, response: ui.melee.response, rolling: ui.melee.rolling, net: ui.melee.net } : null,
          dmg: ui.dmg ? { on: ui.dmg.on, by: ui.dmg.by, mode: ui.dmg.mode, entry: ui.dmg.entry, offer: ui.dmg.offer, rolling: ui.dmg.rolling, impale: impaleOn(ui.dmg), choices: ui.dmg.choices || [] } : null,
        };
      }
      return out;
    },
  };
  function layout() {
    const box = (sel) => { const e = document.querySelector(sel); return e ? e.getBoundingClientRect() : null; };
    const ol = box('#side ol.to');
    const act = box('#acting');
    const cut = box('#fightCut');
    const after = box('#afterFight');
    const r = (v) => (v == null ? null : Math.round(v));
    return {
      ...RP.layoutProbe(),
      orderBottom: r(ol && ol.bottom), orderRight: r(ol && ol.right), actingTop: r(act && act.top), actingLeft: r(act && act.left),
      cutTop: r(cut && cut.top), afterTop: r(after && after.top),
      wide: document.documentElement.scrollWidth > window.innerWidth,
      rows: Array.from(document.querySelectorAll('#side ol.to > li[data-frow]'), (li) => ({
        id: li.dataset.frow, name: (li.querySelector('.nm') || {}).textContent, h: Math.round(li.getBoundingClientRect().height),
        over: li.scrollWidth > li.clientWidth + 1, nameCut: (() => { const n = li.querySelector('.nm'); return Boolean(n) && n.scrollWidth > n.clientWidth + 1; })(),
        statuses: Boolean(li.querySelector('.chip')),
        line2: (() => { const l = li.nextElementSibling; return l && l.dataset.row2 === li.dataset.frow ? l.textContent : null; })(),
      })),
    };
  }

  // ------------------------------------------------------------------ events
  // a row's name as the GM sees it now (unmasked, numbered)
  const viewName = (id) => { const f = RP.derived().fight; const v = f && f.view && f.view.rows.find((r) => r.id === id); return v ? v.gmName : null; };
  // a foe's three states for the players (#920), and what each means, for its pick's title
  const visOf = (r) => (r.undetected ? 'undetected' : r.seen ? 'named' : 'unnamed');
  const VIS_TIPS = {
    named: 'The players see its name and picture',
    unnamed: 'The players see it by its unseen word only',
    undetected: 'The players do not see it at all, on the order or the panel',
  };
  const rowById = (id) => { const f = state().fight; return f ? f.rows.find((r) => r.id === id) || null : null; };
  const split = (v) => { const i = String(v).indexOf('|'); return [v.slice(0, i), v.slice(i + 1)]; };

  function onClick(ev) {
    const t = ev.target.closest('button, input[type="checkbox"], [data-fpeek]');
    if (!t || t.disabled) return false;
    const d = t.dataset;
    const f = state().fight;
    if (d.fight) { startFight(d.fight); return true; }
    if (d.fplace) { fightHere(d.fplace); return true; }
    if (d.faddbeat) { addTo({ beat: d.faddbeat }); return true; }
    if (d.fmore) { const x = rowById(d.fmore); if (x && x.note) addTo({ more: x.note }); return true; }
    if (d.fafter) { const [row, st] = split(d.fafter); const lf = lastFight(); if (lf) RP.dispatch({ type: 'afterClear', fight: lf.id, row, status: st }); return true; }
    if (t.id === 'fAfterAll') { const lf = lastFight(); if (lf) RP.dispatch({ type: 'afterClearAll', fight: lf.id }); return true; }
    if (!f) return false;
    if (t.id === 'fRoll') { rollInit(); return true; }
    if (t.id === 'fSort') { placeHeld(); F({ type: 'fightSort' }); return true; }
    if (t.id === 'fNext') { next(false); return true; }
    if (t.id === 'fStartAnyway') { next(true); return true; }
    if (t.id === 'fAskNo') { ui.ask = null; RP.render(); return true; }
    if (t.id === 'fArea') { if (ui.area) endArea(); else ui.area = true; RP.render(); return true; }
    if (t.id === 'fAreaDone') { endArea(); RP.render(); return true; }
    if (t.id === 'fAreaGo') { applyArea(); return true; }
    if (t.id === 'fPause') { RP.ui.focus = f.beat; F({ type: 'fightPause', on: true }); scrollToBeat(f.beat); return true; }
    if (t.id === 'fResume') { RP.ui.pane = 'cut'; F({ type: 'fightPause', on: false }); scrollToCut(); return true; }
    if (t.id === 'fEnd') {
      RP.armed('fightEnd', () => {
        RP.ui.pane = 'cut';
        const beat = f.beat;
        F({ type: 'fightEnd' });
        scrollTo($('#afterFight'));
        // focus to a live control, never the page (RF1): the after-fight box's Clear all, else the beat's Fight
        RP.focusTo(['#fAfterAll', `[id="beat:${beat}"] [data-fight]`, '#hjot'].find((k) => document.querySelector(k)));
      });
      return true;
    }
    if (t.id === 'fQuickGo') { applyQuick(); return true; }
    if (t.id === 'fQuickNo') { closeQuick(true); return true; }
    if (d.foffergroup) { openOffer(d.foffergroup); return true; }
    if (t.id === 'fOfferGo') { takeOffer(); return true; }
    if (t.id === 'fOfferNo') { ui.offer = null; RP.render(); RP.focusTo('#fAddName'); return true; }
    if (t.id === 'fAddHidden') { ui.addHidden = !ui.addHidden; RP.render(); RP.focusTo('#fAddHidden'); return true; }
    if (t.id === 'fAddGo') {
      const box = $('#fAddName');
      const text = (box || {}).value || '';
      addTop(text);
      return true;
    }
    if (d.faddpick) { addByName(d.faddpick); return true; }
    if (d.faddnew) { addByName(null, d.faddnew); return true; }
    if (d.fundo) { F({ type: 'undoAdd', join: d.fundo }); return true; }
    if (d.fsame) {
      F({ type: 'sameForAll', row: d.fsame });
      // a button that went disabled (nothing left to copy) gives focus to Start or Next, else the row's initiative box
      // in the order, else the header jot: never the page (RF1)
      const b = document.querySelector(attr('data-fsame', d.fsame));
      const live = (k) => { const el = document.querySelector(k); return el && !el.disabled; };
      RP.focusTo([b && !b.disabled ? attr('data-fsame', d.fsame) : null, '#fNext', `${attr('data-frow', d.fsame)} [data-fini]`, '#hjot'].find((k) => k && live(k)));
      return true;
    }
    if (d.faddcast) { addTo({ cast: d.faddcast, count: 1 }); return true; }
    if (d.faddgroup) { addTo({ group: d.faddgroup }, `${groupWho(d.faddgroup)} at ${RP.groupLabel(d.faddgroup)}`); return true; }
    if (d.fspend !== undefined) {
      const offer = areaOffer(f);
      ui.spend[offer.key] = t.checked ? d.fspend : null;
      RP.render();
      return true;
    }
    if (d.fjot) { RP.dispatch({ type: 'jot', beat: f.beat, text: d.fjot, title: f.title }); return true; }
    if (d.fpeek) {
      // a blank row's name picks it and puts the cursor in its panel's first empty box; a second click keeps both (D3a).
      // Any row's second click keeps it picked (Task 34): another row's name, or the turn moving on, moves the panel.
      if (panelBoxes().length && noNumbers(rowById(d.fpeek))) { pickRow(d.fpeek); return true; }
      ui.peek = d.fpeek;
      ui.showPanel = true;
      RP.render();
      return true;
    }
    if (d.fhtype) { const [rid, v] = split(d.fhtype); tapHitChip(rid, v); return true; }
    // the panel's Damage / healing controls (#916)
    if (d.fpapply) { applyPanel(d.fpapply, 'damage'); return true; }
    // an attack's damage into the controls of the row it hits (#917)
    if (d.fpwfill) { fillWeapon(d.fpwfill); return true; }
    if (d.fpheal) { applyPanel(d.fpheal, 'heal'); return true; }
    if (d.fptemp) { applyPanel(d.fptemp, 'temp'); return true; }
    if (d.frowbox) { setRowBox(Boolean(t.checked)); return true; }
    if (d.fcardpick) { ui.peek = d.fcardpick; ui.showPanel = true; RP.render(); return true; }
    if (d.fcbtn) {
      const parts = d.fcbtn.split('|');
      const take = parts.pop();
      const line = parts.pop();
      const card = parts.pop();
      const row = parts.join('|');
      if (take === 'roll') rollCard(row, card);
      else if (take === 'passed' || take === 'failed') tapCard(row, card, Number(line), take);
      else takeCard(row, card, line, take);
      return true;
    }
    if (d.fshock) { ui.shockPick = ui.shockPick === d.fshock ? null : d.fshock; RP.render(); return true; }
    if (d.fshockset) { const [rid, n] = split(d.fshockset); ui.shockPick = null; F({ type: 'setShock', row: rid, n: Number(n) }); return true; }
    if (d.fdef || d.fpdef) { const [rid, k] = split(d.fdef || d.fpdef); defend(rid, k, d.fdef ? 'data-fdef' : 'data-fpdef'); return true; }
    if (d.fman) { const [rid, k] = split(d.fman); pickManoeuvre(rid, k, null); return true; }
    if (d.fmand) { const [rid, k] = split(d.fmand); pickManoeuvre(rid, 'all-out defence', k); return true; }
    // the row's panel, whoever it is: on a PC's own turn the panel shows a foe unless this row is picked (#897 h)
    if (d.fmanrow) { ui.peek = d.fmanrow; ui.peekTurn = f.turn; RP.render(); RP.focusTo(attr('data-fmanrow', d.fmanrow)); return true; }
    if (d.fretreat) { const x = rowById(d.fretreat); if (x) F({ type: 'retreat', row: x.id, on: !x.retreat }); return true; }
    if (d.fmelee) { const [rid, k] = split(d.fmelee); meleeStart(rid, k); return true; }
    if (d.fmdice) { const [rid, n] = split(d.fmdice); meleeDice(rid, Number(n)); return true; }
    // a folded card opened: its next step takes focus, as a new card's does
    if (d.fcardopen) {
      ui.cardOpen[d.fcardopen] = true;
      RP.render();
      const el = document.querySelector(`#acting .fcard[data-fcard="${CSS.escape(d.fcardopen)}"]`);
      if (el) focusCard(el.dataset.fcrow, d.fcardopen);
      return true;
    }
    // the dice button (Task 38): opens the stepper with focus on its +, so a bonus die is two taps; shuts it again
    if (d.fmdopen) {
      const id = d.fmdopen;
      if (ui.mdOpen[id]) delete ui.mdOpen[id]; else ui.mdOpen[id] = true;
      RP.render();
      // its − when the + is spent (two bonus dice already); the button itself when both are held (the row's exchange
      // is open, Task 38 fix round): focus never lands on a disabled control
      const live = (n) => { const b = document.querySelector(attr('data-fmdice', `${id}|${n}`)); return b && !b.disabled; };
      const to = !ui.mdOpen[id] ? null : live(1) ? 1 : live(-1) ? -1 : null;
      RP.focusTo(to === null ? attr('data-fmdopen', id) : attr('data-fmdice', `${id}|${to}`));
      return true;
    }
    if (d.fmlvl) { const parts = d.fmlvl.split('|'); const level = parts.pop(); const side = parts.pop(); meleeTap(parts.join('|'), side, level); return true; }
    if (d.fmx) { const m = ui.melee; ui.melee = null; RP.render(); if (m) RP.focusTo(attr('data-fmelee', `${m.target}|${m.response}`)); return true; }
    if (d.fdmgdb) { const [rid, k] = split(d.fdmgdb); if (ui.dmg && ui.dmg.on === rid && CMath.DB_MODES.includes(k)) ui.dmg.mode = k; RP.render(); RP.focusTo(boxSel(rid)); return true; }
    if (d.fdmgimp) { const g = ui.dmg; if (g && g.on === d.fdmgimp && g.impales !== false) { const k = impaleKey(g); ui.impale[k] = !impaleOn(g); } RP.render(); RP.focusTo(boxSel(d.fdmgimp)); return true; }
    if (d.fdmgpick) {
      const [rid, c] = split(d.fdmgpick);
      const g = ui.dmg;
      if (g && g.on === rid && !g.rolling && !g.stale) { g.entry = c; const b = document.querySelector(attr('data-fhp', rid)); if (b) { b.value = c; markPending(b); } }
      RP.render();
      RP.focusTo(boxSel(rid));
      return true;
    }
    if (d.fshoot) { shootStart(d.fshoot); return true; }
    if (d.fshr) { const [rid, k] = split(d.fshr); shotTap(rid, 'range', k); return true; }
    if (d.fshc) { const [rid, k] = split(d.fshc); shotTap(rid, 'chip', k); return true; }
    if (d.fshgun) { const [rid, k] = split(d.fshgun); shotTap(rid, 'gun', k); return true; }
    if (d.fshdive) { shotDive(d.fshdive, null); return true; }
    if (d.fshdv) { const [rid, k] = split(d.fshdv); shotDive(rid, k); return true; }
    if (d.fshroll) { shotFire(d.fshroll, null); return true; }
    if (d.fshlvl) { const [rid, l] = split(d.fshlvl); shotFire(rid, l); return true; }
    if (d.fshx) { if (ui.shot && !ui.shot.rolling) ui.shot = null; RP.render(); RP.focusTo(attr('data-fshoot', d.fshx)); return true; }
    if (d.freload) { const [rid, g] = split(d.freload); F({ type: 'reload', row: rid, gun: Number(g), clear: true }); return true; }
    if (d.faim) { F({ type: 'aim', row: d.faim, on: true }); return true; }
    if (d.faimoff) { F({ type: 'aim', row: d.faimoff, on: false }); return true; }
    if (d.fdmgx) { dmgExtreme(d.fdmgx); return true; }
    if (d.fdmgclose) { if (ui.dmg && ui.dmg.on === d.fdmgclose) ui.dmg = null; RP.render(); RP.focusTo(boxSel(d.fdmgclose)); return true; }
    if (d.fmout) { const x = rowById(d.fmout); if (x) F({ type: 'outnumbered', row: x.id, off: !x.outnumberedOff }); RP.focusTo(attr('data-fmout', d.fmout)); return true; }
    if (d.fface) { const x = rowById(d.fface); if (x) F({ type: 'faceOpen', row: x.id, on: !x.faceOpen }); return true; }
    const id = d.ftick || d.fsel || d.fahalf || d.fhalf || d.fres || d.fout || d.flr;
    const r = rowById(id || '');
    if (d.ftick && r) { F({ type: 'fightTick', row: r.id, in: t.checked }); return true; }
    if (d.fsel && r) { ui.sel[r.id] = t.checked; RP.render(); return true; }
    if (d.fahalf && r) { ui.ahalf[r.id] = !ui.ahalf[r.id]; RP.render(); return true; }
    if (d.fhalf && r) { F({ type: 'half', row: r.id, on: !r.half }); return true; }
    if (d.fres && r) { F({ type: 'resisted', row: r.id, on: !r.resisted }); return true; }
    if (d.fside && d.fsiderow) { const x = rowById(d.fsiderow); if (x && FM.isSide(d.fside)) F({ type: 'setSide', row: x.id, side: d.fside }); return true; }
    if (d.fgun) { const x = rowById(d.fgun); if (x) F({ type: 'firearm', row: x.id, on: !x.gun }); return true; }
    if (d.fout && r) { F({ type: 'out', row: r.id, on: !r.out }); return true; }
    if (d.flr && r) { F({ type: 'counter', row: r.id, kind: 'lr', value: r.lr > 0 ? r.lr - 1 : r.lrMax }); return true; }
    if (d.fla) { const [rid, n] = split(d.fla); const x = rowById(rid); if (x) F({ type: 'counter', row: x.id, kind: 'la', value: x.la - Number(n) }); return true; }
    if (d.frch) {
      const [rid, name] = split(d.frch);
      const x = rowById(rid);
      const rc = x && (x.recharge || []).find((y) => y.name === name);
      if (rc) F({ type: 'recharge', row: x.id, name, ready: !rc.ready });
      return true;
    }
    if (d.fds) {
      const [rid, k] = split(d.fds);
      const x = rowById(rid);
      const ds = (x && x.ds) || { s: 0, f: 0 };
      if (x) F({ type: 'deathSave', row: x.id, [k]: ((ds[k] || 0) + 1) % 4 });
      return true;
    }
    if (d.fun) {
      const [rid, st] = split(d.fun);
      if (st === 'Exhaustion') F({ type: 'exhaustion', row: rid, level: 0 });
      else if (st === 'Concentrating') F({ type: 'concentrating', row: rid, on: false });
      else F({ type: 'status', row: rid, remove: st });
      return true;
    }
    return false;
  }

  // The stat boxes: which key each is, and what it takes. An empty box clears the number. The row's: initiative (with
  // the system's decimals: GURPS's 5.25), max HP, AC, and a pool's max (GURPS's FP); the panel's (rules.panelBoxes),
  // one per figure setStat takes (`stat`), each `data-fs-<key>`: a number, Speed with two places, Build signed, DR and
  // DB words or a number.
  const STAT = {
    fini: { k: 'data-fini', ok: /^-?\d{1,3}$/ },
    fmax: { k: 'data-fmax', ok: /^\d{1,4}$/ },
    fac: { k: 'data-fac', ok: /^\d{1,4}$/ },
    // the one boxed pool's max (GURPS's FP); a second boxed pool needs its own entry (see poolsHTML)
    ffpmax: { k: 'data-ffpmax', ok: /^\d{1,4}$/, stat: 'fp' },
  };
  // a skill is 1 to 99 (Task 36), max HP as the row's box takes it
  const PANEL_OK = { speed: /^\d{1,2}(?:\.\d{1,2})?$/, build: /^[+-]?\d{1,2}$/, db: /^\S.{0,39}$/, dr: /^\S.{0,39}$/, skill: /^[1-9]\d?$/, hp: /^\d{1,4}$/ };
  // `data-fs-dex` is `dataset.fsDex`
  function boxStat(key) { return `fs${String(key).charAt(0).toUpperCase()}${String(key).slice(1)}`; }
  for (const key of PANEL_KEYS) {
    STAT[boxStat(key)] = { k: `data-fs-${key}`, ok: PANEL_OK[key] || /^\d{1,3}$/, stat: key, panel: true, words: key === 'db' || key === 'dr', decimal: key === 'speed' };
  }
  const initPlaces = () => { const n = rules().initDecimals; return isNum(n) && n > 0 ? Math.floor(n) : 0; };
  // initiative takes the system's decimals (GURPS's 5.25), never more
  const okOf = (f) => (f === 'fini' && initPlaces() ? new RegExp(`^-?\\d{1,3}(?:\\.\\d{1,${initPlaces()}})?$`) : STAT[f].ok);
  const FIELD = { fini: 'ini', fmax: 'max', fac: 'ac' };
  const fieldOf = (f) => FIELD[f] || Fight.STAT_FIELDS[STAT[f].stat][0];
  const shown = (r, f) => shownFigure(r[fieldOf(f)]);
  const statOf = (t) => { const d = (t && t.dataset) || {}; for (const f of Object.keys(STAT)) if (d[f] !== undefined) return f; return null; };

  // Words that are not a number mark the box and stay in it; the state is unchanged, and focus is never
  // taken back (review F5: reportValidity put it back, and whatever was typed next went into the bad box).
  function markBad(t, f, on) {
    const key = badKey(STAT[f].k, t.dataset[f]);
    const r = rowById(t.dataset[f]);
    if (on && r) ui.bad[key] = { words: t.value, was: shown(r, f) }; else delete ui.bad[key];
    if (on) t.setAttribute('aria-invalid', 'true'); else t.removeAttribute('aria-invalid');
    syncLine2(t.dataset[f]);
  }
  // Enter in a row's damage box (or on its hit location list): the entry applied, or refused with its reason.
  function enterBox(t) {
    const d = t.dataset;
    // CoC's damage (Task 17): dice with the attacker's DB, or the total as rolled in a box an exchange opened
    if (cocRules() && cocEnter(t)) return;
    const e = FM.parseEntry(t.value, FM.rulesOf(state().fight));
    // a system that reads hits (GURPS) keeps words it cannot read in the box, its reason on the row's second line
    if (!e && wounding()) { refuse(t, cannotHit(t.value) || words().entryInvalid || INVALID); return; }
    if (!e) { t.setCustomValidity(words().entryInvalid || INVALID); t.reportValidity(); return; }
    // the GM picks the pool: an entry into a pool the row has no figure in (e-3 with no Energy Reserve, f-3 with no
    // FP) is refused, never paid from another pool instead
    const no = poolRefusal(rowById(d.fhp), e);
    if (no) { refuse(t, no); return; }
    const entry = t.value;
    t.value = '';
    markPending(t);
    if (e.hit) ui.lastHit[d.fhp] = { type: e.hit.type, location: e.hit.location };
    if (!e.dice) { F({ type: 'hp', row: d.fhp, entry }); return; }
    // dice are the server's: the hit goes with the roll (the reducer never rolls)
    const f = state().fight;
    roll([{ damage: e.dice, ...(e.hit ? { type: e.hit.type } : {}) }]).then(([res]) => {
      const now = state().fight;
      if (now && f && now.id === f.id) RP.dispatch({ fight: f.id, type: 'hp', row: d.fhp, entry, rolled: res.total });
      // the fight ended (or another began) while the dice were out: said, never applied to the wrong fight
      else RP.note(`${entry} rolled ${res.total}, but that fight has ended: not applied.`, { kind: 'bad', id: `roll:late:${entry}` });
    }, (err) => {
      rollFailed(err);
      // the words go back in the box, as typed
      putBack(d.fhp, entry);
      RP.render();
    });
  }

  // Why a hit's words are refused when their type cannot target their place (Task 25): "cr cannot target the eye".
  function cannotHit(v) {
    const type = FM.cannotTarget(v, rules().fight || rules());
    if (!type) return null;
    const h = FM.hitWords(v, rules().fight || rules());
    const loc = wounding().locations[h.location] || {};
    return `${type} cannot target the ${String(loc.name || h.location).toLowerCase()}`;
  }
  // An entry the row cannot take: its words stay in the box, the reason on the row's second line, selected so what
  // the GM types next replaces it (Task 10's path; Task 12's hit words a system cannot read too).
  function refuse(t, why) {
    ui.refused[t.dataset.fhp] = { words: t.value, why };
    markPending(t);
    t.select();
  }

  // Damage typed into a row's box and not applied (P4.1): marked until Enter applies it or the box is emptied.
  // Never applied on leaving the box: a slip would hurt a row.
  function markPending(t) {
    const id = t.dataset.fhp;
    const v = t.value;
    // the panel's controls (#916): a refusal holds while the entry they build is the one refused; the preview follows
    if (t.panel) {
      if (ui.refused[id] && ui.refused[id].words !== v) delete ui.refused[id];
      syncPanel(id);
      syncLine2(id);   // the row's waiting mark follows the amount (#937 review)
      return;
    }
    // the title keeps the words whole as they change (a narrow box clips a long place), and a resisted row's warning (#842)
    const tip = [v.trim() || t.dataset.tip || '', t.dataset.restip || ''].filter(Boolean).join('. ');
    if (tip) t.title = tip; else t.removeAttribute('title');
    // a refused entry stays refused while its words are in the box; any change clears the reason
    if (ui.refused[id] && ui.refused[id].words !== v) delete ui.refused[id];
    // the damage box an exchange opened holds its entry as the box's own, never as damage left unapplied
    if (ui.dmg && ui.dmg.on === id) { ui.dmg.entry = v; delete ui.pending[id]; t.classList.remove('pending'); syncLine2(id); syncHitChips(id); return; }
    if (v.trim() && !ui.refused[id]) ui.pending[id] = v; else delete ui.pending[id];
    t.classList.toggle('pending', Boolean(v.trim()));
    syncLine2(id);
    // the hit chips and the location list follow the words (Esc empties the box: Torso again)
    syncHitChips(id);
  }

  // A stat box sends its number, when it changed: initiative, max HP, AC, or a figure setStat takes. False for words
  // that are not one.
  // The initiative column's and the panel's commits are sent held (Task 23, D3c): the number is set and the row stays
  // where it is while the GM types; placeHeld moves it once focus leaves them (`placeHeld` below).
  function commitStat(t) {
    const f = statOf(t);
    const r = f && rowById(t.dataset[f]);
    if (!r) return true;
    const v = t.value.trim();
    if (v !== '' && !okOf(f).test(v)) { markBad(t, f, true); return false; }
    markBad(t, f, false);
    if (STAT[f].stat) {
      // a figure for setStat: a number where it is one (`+1` is 1), else the words (DR's `2 (face 0)`, DB's `+1D4`)
      const value = v === '' ? null : /^[+-]?\d+(?:\.\d+)?$/.test(v) ? Number(v) : v;
      // a figure typed as the one worked out is the GM's own now: sent, so it loses its "from" tag (Task 36). Only when
      // the box was typed in (`dirty`): a Tab past a worked-out figure leaves it worked out (fix round)
      const typedSame = t.dataset.dirty !== undefined && value !== null && fromTag(r, STAT[f].stat);
      delete t.dataset.dirty;
      if (shownFigure(value) !== shown(r, f) || typedSame) {
        if (STAT[f].panel) heldIn = HOLD;
        F({ type: 'setStat', row: r.id, key: STAT[f].stat, value, ...(STAT[f].panel ? { hold: true } : {}) });
      }
      return true;
    }
    const n = v === '' ? null : Number(v);
    if (f === 'fini' && n !== (isNum(r.ini) ? r.ini : null)) { heldIn = HOLD; F({ type: 'setInit', row: r.id, ini: n, hold: true }); }
    if (f === 'fmax' && n !== r.max) F({ type: 'setMax', row: r.id, max: n });
    if (f === 'fac' && n !== r.ac) F({ type: 'setAc', row: r.id, ac: n });
    return true;
  }

  // Where Tab goes from a stat box, by row id and field, found in the order as it stands before the commit (held
  // commits move no row until focus leaves, Task 23):
  // - an initiative box walks down the initiative column; in CoC and GURPS it passes a PC whose figure is the sheet's;
  // - a row's own boxes: max HP to the same row's AC (D&D) or max FP (GURPS), then the next row's max HP; CoC's max HP
  //   to the next row's (Task 23, D2);
  // - a panel box goes to the next box of the panel, in the system's order (rules.panelBoxes), then Same for all while
  //   it is enabled.
  // Shift reverses each. Past either end (D2): before Start, the Start button (`#fNext`); in a running fight, 'stay':
  // focus stays on the box, its number selected. Never Next, never a seen button.
  const STAY = 'stay';
  function tabTarget(t, f, back) {
    const id = t.dataset[f];
    const fight = state().fight;
    const pastEnd = () => (fight && fight.started ? STAY : '#fNext');
    const col = (k) => Array.from(document.querySelectorAll(`[${k}]`), (b) => b.getAttribute(k));
    if (f === 'fini') {
      const sheets = (rid) => { const r = rowById(rid); return !rolled() && Boolean(r) && r.kind === 'pc' && isNum(r.ini) && !(r.typedKeys && r.typedKeys.ini); };
      const ids = col('data-fini').filter((x) => x === id || !sheets(x));
      const to = ids[ids.indexOf(id) + (back ? -1 : 1)];
      return to === undefined ? pastEnd() : attr('data-fini', to);
    }
    if (STAT[f].panel) {
      const boxes = Array.from(document.querySelectorAll('#acting .pbox'));
      const to = boxes[boxes.indexOf(t) + (back ? -1 : 1)];
      const tf = to && statOf(to);
      if (tf) return attr(STAT[tf].k, id);
      const same = !back && document.querySelector('#acting [data-fsame]:not([disabled])');
      return same ? attr('data-fsame', same.dataset.fsame) : pastEnd();
    }
    // max HP's partner on the row: AC (D&D) or the pool's max (GURPS's FP); CoC's has none
    const pair = (rid) => ['data-fac', 'data-ffpmax'].find((k) => document.querySelector(attr(k, rid)));
    const rows = col('data-fmax');
    const i = rows.indexOf(id);
    const nextMax = () => (i >= 0 && i + 1 < rows.length ? attr('data-fmax', rows[i + 1]) : pastEnd());
    if (f === 'fmax') {
      if (!back) { const k = pair(id); return k ? attr(k, id) : nextMax(); }
      if (i <= 0) return pastEnd();
      const k = pair(rows[i - 1]);
      return attr(k || 'data-fmax', rows[i - 1]);
    }
    if (back) return attr('data-fmax', id);
    return nextMax();
  }
  // The place whose commits are held: the initiative column and the panel's boxes are one. The rows stay put while
  // focus is anywhere in it, so moving between the column and the panel places nothing (`heldIn` is set by the last
  // held commit); they are placed once focus is outside both.
  const HOLD_COLUMN = '[data-fini]';
  const HOLD_PANEL = '#acting .pbox';
  const HOLD = `${HOLD_COLUMN}, ${HOLD_PANEL}`;
  let heldIn = null;
  const inHold = (el) => Boolean(heldIn && el && el.matches && el.matches(heldIn));
  // Held rows placed (D3c): on Enter in those boxes, when focus leaves the zone by the keyboard, before Start and Sort,
  // and on the release of a press that took focus out of it (afterPress), never on the press.
  function placeHeld() {
    heldIn = null;
    const f = state().fight;
    if (f && f.rows.some((r) => r.held)) F({ type: 'placeHeld' });
  }
  // the release of a press (redraw.js endHold), after its click has landed and its redraw has come
  part.afterPress = () => { if (!inHold(document.activeElement)) placeHeld(); };
  document.addEventListener('focusout', (ev) => {
    if (!inHold(ev.target)) return;
    // after the redraw that may be under way (it puts focus back into a box it drew again); a press's own leave waits
    // for its release (redraw.js's press state, read as RP.pressing())
    setTimeout(() => { if (!RP.pressing() && !inHold(document.activeElement)) placeHeld(); }, 0);
  });

  document.addEventListener('keydown', (ev) => {
    const t = ev.target;
    const d = (t && t.dataset) || {};
    // a letter on a closed status list never picks a status by the browser's type-ahead: a status is chosen, not typed
    // (here, not in the page, so both GM pages have it)
    if (t.matches && t.matches('select[data-fstatus]') && ev.key.length === 1 && ev.key !== ' ' && !ev.metaKey && !ev.ctrlKey && !ev.altKey) { ev.preventDefault(); return; }
    if (ev.isComposing) return;
    // Alt+Enter on a row's tick box opens that row's panel, as a click on its name does (#947). Only there: a status or
    // side list, or a half-typed box, would apply what it holds first (both reviews)
    if (ev.key === 'Enter' && ev.altKey && (d.ftick || d.fsel) && t.closest) {
      const li = t.closest('#side ol.to > li[data-frow]');
      const nm = li && li.querySelector('[data-fpeek]');
      if (nm) {
        ev.preventDefault();
        const id = li.dataset.frow;
        const which = d.ftick ? 'data-ftick' : 'data-fsel';
        nm.click();
        // the order is redrawn: the cursor goes back to the same tick box, unless the panel took it (a blank row's box)
        requestAnimationFrame(() => {
          if (document.activeElement && document.activeElement !== document.body) return;
          const back = document.querySelector(`#side ol.to > li[data-frow="${CSS.escape(id)}"] input[${which}]:not(:disabled)`);
          if (back) back.focus();
        });
        return;
      }
    }
    // the quick-figures strip (#897 e): Enter applies, Escape closes it (as Later)
    if (d.fq !== undefined && (ev.key === 'Enter' || ev.key === 'Escape')) { ev.preventDefault(); if (ev.key === 'Enter') applyQuick(); else closeQuick(true); return; }
    if (ev.key === 'Escape' && t.closest && t.closest(ADD_PARTS) && closeAddList()) {
      const box = $('#fAddName');
      if (box) box.focus();
      ev.preventDefault();
      return;
    }
    // a foe's attack line (#917): Enter sends the line; Enter in the search takes its first hit
    if (ev.key === 'Enter' && (d.fwn ?? d.fwl ?? d.fwd) !== undefined) { ev.preventDefault(); commitWeapon(t); return; }
    if (ev.key === 'Enter' && d.fwfind !== undefined) {
      ev.preventDefault();
      const list = document.querySelector(`#acting ${attr('data-fwlist', d.fwfind)}`);
      const hit = list && Array.from(list.options).find((o) => o.value !== '');
      if (hit) pickWeapon(d.fwfind, hit.value);
      return;
    }
    // the panel's amount box (#916): Enter applies the damage, Esc empties it (a stale exchange's box shuts)
    if (d.fpamt !== undefined && (ev.key === 'Enter' || ev.key === 'Escape')) {
      ev.preventDefault();
      const id = d.fpamt;
      if (ev.key === 'Enter') { applyPanel(id, 'damage'); return; }
      if (owedTo(id) && ui.dmg.stale) { ui.dmg = null; RP.render(); RP.focusTo(attr('data-fpamt', id)); return; }
      t.setCustomValidity('');
      t.value = '';
      if (owedTo(id)) ui.dmg.entry = ''; else peOf(id).amount = '';
      markPending(panelBox(id, 'damage'));
      return;
    }
    // Enter on the panel's type, place or side list applies the damage when an amount is typed
    if (ev.key === 'Enter' && (d.fptype ?? d.fploc ?? d.fpside) !== undefined) {
      const id = d.fptype ?? d.fploc ?? d.fpside;
      if (amountOf(id).trim()) { ev.preventDefault(); applyPanel(id, 'damage'); }
      return;
    }
    // Esc empties a damage or healing box that was typed in and not applied (PRENTICE's PR review 2, D3)
    if (ev.key === 'Escape' && d.fhp !== undefined) {
      ev.preventDefault();
      if (ui.dmg && ui.dmg.on === d.fhp && ui.dmg.stale) { ui.dmg = null; t.value = ''; markPending(t); RP.render(); RP.focusTo(boxSel(d.fhp)); return; }
      t.setCustomValidity('');
      t.value = '';
      markPending(t);
      return;
    }
    const f = statOf(t);
    // Esc takes back what was typed (final review P-A4): the box holds its saved number again, selected, nothing
    // is sent, and focus stays
    if (f && ev.key === 'Escape') {
      const r = rowById(t.dataset[f]);
      if (!r) return;
      ev.preventDefault();
      markBad(t, f, false);
      t.value = shown(r, f);
      t.dataset.committed = t.value;
      // and the typing with it: a Tab after this sends nothing, so a worked-out figure keeps its tag (Task 36 re-review M1)
      delete t.dataset.dirty;
      t.select();
      return;
    }
    if (f && (ev.key === 'Enter' || ev.key === 'Tab')) {
      const to = ev.key === 'Tab' ? tabTarget(t, f, ev.shiftKey) : null;
      ev.preventDefault();
      // committed here: the browser's `change` when focus leaves sends nothing and redraws nothing again
      t.dataset.committed = t.value;
      const self = attr(STAT[f].k, t.dataset[f]);
      if (ev.key === 'Enter' || to === STAY) {
        commitStat(t);
        // Enter places the held rows (D3c); Tab past the end in a running fight keeps them held (focus is still here)
        if (ev.key === 'Enter') placeHeld();
        RP.focusTo(self);
        return;
      }
      // the focus moves first and the redraw comes after it, so focus never falls to the page (D2)
      RP.focusTo(to);
      const fight = state().fight;
      commitStat(t);
      // Same for all chosen, then gone or disabled by the commit (nothing left to take): past the end instead
      const a = document.activeElement;
      if (to.startsWith('[data-fsame') && !(a && a.matches && a.matches('[data-fsame]:not([disabled])'))) {
        RP.focusTo(fight && fight.started ? self : '#fNext');
      }
      if (!inHold(document.activeElement)) placeHeld();
      return;
    }
    // Same for all reached by Tab from the panel's last box: Shift-Tab goes back to that box; Tab before Start goes on to
    // Start (D2)
    if (d.fsame !== undefined && ev.key === 'Tab') {
      const boxes = document.querySelectorAll('#acting .pbox');
      const last = boxes[boxes.length - 1];
      const fight = state().fight;
      if (ev.shiftKey && last) { ev.preventDefault(); RP.focusTo(attr(STAT[statOf(last)].k, last.dataset[statOf(last)])); return; }
      if (!ev.shiftKey && fight && !fight.started) { ev.preventDefault(); RP.focusTo('#fNext'); return; }
      return;
    }
    if (ev.key !== 'Enter') return;
    // a roll made at the table (Task 37): Enter takes it, as the Roll (or the tap) beside the box would
    if (d.ftyped !== undefined) {
      ev.preventDefault();
      typedEnter(d.ftyped);
      return;
    }
    // a card's figure box (GURPS's HT, Task 13; an NPC's CON or INT in CoC, Task 18): the row's figure, as the panel's
    // box takes it
    if (d.fcardstat !== undefined) {
      ev.preventDefault();
      const cut = d.fcardstat.lastIndexOf('|');
      const rid = d.fcardstat.slice(0, cut);
      const key = d.fcardstat.slice(cut + 1);
      const v = t.value.trim();
      if (!/^\d{1,3}$/.test(v)) { t.setAttribute('aria-invalid', 'true'); return; }
      F({ type: 'setStat', row: rid, key, value: Number(v) });
      return;
    }
    // Enter on the hit location list (GURPS, Task 25) applies the row's box when it holds damage, as Enter in it does
    if (d.fhlocsel !== undefined) {
      const box = document.querySelector(attr('data-fhp', d.fhlocsel));
      if (box && FM.hitWords(box.value, rules().fight || rules()).amount) { ev.preventDefault(); enterBox(box); }
      return;
    }
    if (d.fhp !== undefined) {
      ev.preventDefault();
      enterBox(t);
      return;
    }
    if (d.fother !== undefined) {
      ev.preventDefault();
      const v = t.value.trim();
      if (!v) return;
      ui.other[d.fother] = false;
      t.value = '';
      F({ type: 'status', row: d.fother, add: v });
      return;
    }
    if (t.id === 'fAddName') {
      ev.preventDefault();
      if (!t.value.trim()) return;
      addTop(t.value);
      return;
    }
    if (t.id === 'fAreaDmg') { ev.preventDefault(); applyArea(); }
  });
  function typedEnter(key) {
    const n = typedNumber(key);
    if (n === undefined) { typedBad(key); return; }
    if (n === null) return;
    const p = key.split('|');
    const kind = p[0];
    if (kind === 'card') rollCard(rowOfKey(key, 2), p[1]);
    else if (kind === 'bout') takeCard(rowOfKey(key, 4), p[1], p[2], p[3]);
    else if (kind === 'def' || kind === 'pdef') defTypedEnter(kind, rowOfKey(key, 1));
    else if (kind === 'matk' || kind === 'mdef') meleeTypedEnter(rowOfKey(key, 1), kind);
    else if (kind === 'shot') shotFire(rowOfKey(key, 1), null);
    else if (kind === 'dive') shotDive(rowOfKey(key, 1), null);
  }
  // A box already committed (by Tab or Enter) and not typed in since sends nothing more.
  const committed = (t) => t.dataset.committed !== undefined && t.dataset.committed === t.value;

  // Every number box selects what it holds when it is clicked or tabbed into, so a typed 3 replaces the 1
  // (or the 21) instead of making 13 (or 291). A focus handler alone is undone by the press's own caret
  // (review F6), so a box this press focused selects again on the release.
  // A press on a box that already has focus selects too, unless the press dragged out a selection of its own.
  // End of the night's figures (`data-vhp`, `data-vkey`) are in the list too (Task 31).
  const NUMBER_BOX = '[data-fini], [data-fmax], [data-fac], [data-ffpmax], #acting .pbox, #fAddCount, [data-vhp], [data-vkey], [data-ftyped]';
  let pressed = null;
  document.addEventListener('pointerdown', (ev) => {
    const b = ev.target.closest && ev.target.closest(NUMBER_BOX);
    pressed = b ? { b, x: ev.clientX, y: ev.clientY } : null;
  }, true);
  document.addEventListener('pointerup', (ev) => {
    const b = ev.target.closest && ev.target.closest(NUMBER_BOX);
    const was = pressed;
    pressed = null;
    if (!b || !was || was.b !== b || document.activeElement !== b) return;
    const dragged = Math.abs(ev.clientX - was.x) > 3 || Math.abs(ev.clientY - was.y) > 3;
    const own = typeof b.selectionStart === 'number' && b.selectionStart !== b.selectionEnd;
    if (dragged && own) return;
    b.select();
    selectAfter = b;
  }, true);
  // A release inside a selection puts the caret where it landed once the click is done, after every handler here,
  // so 41 typed into a 21 that Esc left selected made 2411 (PRENTICE's review 2, D1): select again after it.
  // A key pressed before that comes round selects first, so the number is replaced whatever the timing.
  let selectAfter = null;
  let armed = null;
  document.addEventListener('mouseup', () => {
    const b = selectAfter;
    selectAfter = null;
    if (!b) return;
    armed = b;
    setTimeout(() => { if (armed === b) { armed = null; if (document.activeElement === b) b.select(); } }, 0);
  }, true);
  document.addEventListener('keydown', () => {
    const b = armed;
    armed = null;
    if (b && document.activeElement === b) b.select();
  }, true);
  document.addEventListener('focusin', (ev) => { if (ev.target.matches && ev.target.matches(NUMBER_BOX)) ev.target.select(); });
  // A click into a damage box holding a picked type or place and no damage yet puts the caret before the words, so what
  // is typed next is the damage (Task 25): a click in a narrow box lands wherever it lands.
  document.addEventListener('click', (ev) => {
    const t = ev.target;
    if (!t || !t.dataset || t.dataset.fhp === undefined || !wounding()) return;
    const v = t.value;
    // an entry the box reads (healing, a pool's `f-3`) or one that starts as one (`+`, a pool letter) is the GM's to edit
    if (FM.parseEntry(v, FM.rulesOf(state().fight)) || /^\s*(?:\+|[a-z]-?\d)/i.test(v)) return;
    const h = FM.hitWords(v, rules().fight || rules());
    if (h.amount || !v.trim() || t.selectionStart !== t.selectionEnd) return;
    if (!/^\s/.test(t.value)) t.value = ` ${t.value}`;
    t.setSelectionRange(0, 0);
  });

  document.addEventListener('input', (ev) => {
    const t = ev.target;
    if (t.setCustomValidity) t.setCustomValidity('');
    const f = statOf(t);
    if (f) {
      delete t.dataset.committed;
      // typed in since it was drawn or last committed (commitStat; a redraw draws the box anew, unmarked)
      t.dataset.dirty = '';
      // a marked box keeps its words through a redraw while they are worked on
      const key = badKey(STAT[f].k, t.dataset[f]);
      if (ui.bad[key]) ui.bad[key].words = t.value;
    }
    // the weapon search (#917): the list beside it narrows as the words are typed (no redraw: the caret stays)
    if (t.dataset && t.dataset.fwfind !== undefined) {
      ui.weaponFind[t.dataset.fwfind] = t.value;
      delete ui.weaponPicked[t.dataset.fwfind];
      const list = document.querySelector(`#acting ${attr('data-fwlist', t.dataset.fwfind)}`);
      if (list) list.innerHTML = weaponOptions(t.value);
    }
    if (t.dataset && t.dataset.fhp !== undefined) markPending(t);
    if (t.dataset && t.dataset.fpamt !== undefined) {
      const id = t.dataset.fpamt;
      if (owedTo(id)) ui.dmg.entry = t.value; else peOf(id).amount = t.value;
      markPending(panelBox(id, 'damage'));
    }
    if (t.id === 'fAddName') {
      ui.addText = t.value;
      ui.addHits = FM.addChoices(addCast(), t.value, RS.castSearch);
      const box = $('#fHits');
      if (box) box.innerHTML = hitsHTML();
    }
    if (t.id === 'fAddCount') ui.addCount = t.value;
    if (ui.offer && t.dataset && t.dataset.fofferc !== undefined) ui.offer.counts[t.dataset.fofferc] = t.value;
    if (ui.quick && t.dataset && t.dataset.fq !== undefined) { ui.quick.vals[t.dataset.fq] = t.value; t.removeAttribute('aria-invalid'); delete ui.quick.bad[t.dataset.fq]; }
    if (ui.offer && t.dataset && t.dataset.foffert !== undefined) {
      if (t.checked) ui.offer.ticks[t.dataset.foffert] = true; else delete ui.offer.ticks[t.dataset.foffert];
      const go = $('#fOfferGo');
      if (go) go.disabled = !offerPicks().length;
    }
    if (t.id === 'fAddName' || t.id === 'fAddCount') { ui.addSay = ''; drawAddLabel(); }
    if (t.id === 'fAreaDmg') ui.areaDmg = t.value;
    // the Shoot strip's malfunction number, kept through redraws (Task 19)
    if (t.dataset && t.dataset.fshmal !== undefined && ui.shot && ui.shot.target === t.dataset.fshmal) { ui.shot.mal = t.value; rememberShot(ui.shot); }
    // a roll typed at the table (Task 37), kept through redraws
    if (t.dataset && t.dataset.ftyped !== undefined) {
      const k = typedKey(t.dataset.ftyped);
      ui.typed[k] = t.value;
      t.removeAttribute('aria-invalid');
      // a defence's other box (the row's or the panel's) shows the same number as it is typed (PRENTICE review I1)
      if (k.startsWith('def|')) for (const b of document.querySelectorAll(`${attr('data-ftyped', k)}, ${attr('data-ftyped', `p${k}`)}`)) if (b !== t) b.value = t.value;
    }
  });

  // A redraw from another window puts a half-typed number back into a new box, which then fires no `change`
  // when it is left: leaving it commits what it holds (the same number again sends nothing). Never on the
  // redraw itself, so a max half typed (4 of 45) never cuts the HP to it.
  document.addEventListener('focusout', (ev) => {
    const t = ev.target;
    const d = (t && t.dataset) || {};
    if (!statOf(t)) return;
    // after the redraw that may be under way: a box it replaced is gone, and its words are in the new one
    setTimeout(() => {
      if (!t.isConnected || document.activeElement === t || committed(t)) return;
      commitStat(t);
    }, 0);
  });

  // A foe's attack line (#917): leaving any of its boxes sends the line as it stands, taken now (weaponSnapshot) and sent
  // once focus has moved, so a Tab keeps its place through the redraw. A box a redraw put back with half-typed words fires
  // no change when it is left, and this still sends them; never on the redraw itself (the new box holds the words).
  document.addEventListener('focusout', (ev) => {
    const t = ev.target;
    const d = (t && t.dataset) || {};
    if ((d.fwn ?? d.fwl ?? d.fwd) === undefined || RP.drawing()) return;
    const snap = weaponSnapshot(t);
    if (snap) setTimeout(() => sendWeapon(snap), 0);
  });

  // A box the redraw removes fires change in the middle of the redraw. When the redraw drew it again, its
  // half-typed words are in the new box (sent when it is left, never on the redraw). When it is gone for good
  // (another window unticked the row), its number is sent from the old box, and focus that fell to nothing
  // goes to the same box on the next row that has one, else to Next.
  function afterDraw(t) {
    const f = statOf(t);
    const id = t.dataset[f];
    const k = STAT[f].k;
    setTimeout(() => {
      if (document.querySelector(attr(k, id))) return;
      commitStat(t);
      const a = document.activeElement;
      if (a && a !== document.body) return;
      const fi = state().fight;
      const ids = fi ? fi.rows.map((r) => r.id) : [];
      const i = ids.indexOf(id);
      const near = ids.slice(i + 1).concat(ids.slice(0, Math.max(0, i)).reverse());
      const to = near.find((x) => document.querySelector(attr(k, x)));
      if (to) RP.focusTo(attr(k, to));
      else { const nx = $('#fNext'); if (nx) nx.focus(); }
    }, 0);
  }

  document.addEventListener('change', (ev) => {
    const t = ev.target;
    const d = t.dataset || {};
    if (statOf(t)) {
      if (committed(t)) return;
      if (RP.drawing()) { afterDraw(t); return; }
      commitStat(t);
      return;
    }
    if (d.fhlocsel !== undefined) { pickLocation(d.fhlocsel, t.value); return; }
    // an arrow on the closed list moves through the choices: only Enter or leaving it sets one (#867), so arrowing
    // from unnamed to undetected never stops at named
    if (d.fvis !== undefined) {
      if (arrowedAt && arrowedAt.el === t && performance.now() - arrowedAt.at < ARROW_MS) return;
      // letters typed on the closed list (macOS changes it with each one): set once the typing stops, so a redraw
      // mid-word never drops the letters typed so far ("u" then "n" would land on named)
      if (visTyped && visTyped.el === t && performance.now() - visTyped.at < VIS_TYPE_MS) {
        clearTimeout(visTimer);
        // a redraw in the wait puts a new list in its place, holding the letters' choice (the page's update): that one is set
        const id = d.fvis;
        visTimer = setTimeout(() => {
          const el = t.isConnected ? t : document.querySelector(`select[data-fvis="${CSS.escape(id)}"]`);
          if (el) pickVis(el);
        }, VIS_TYPE_MS);
        return;
      }
      pickVis(t);
      return;
    }
    // the panel's lists (#916), kept for the row. The pool redraws the panel (its buttons' words, no type for a pool);
    // a type, place or side changes the lists in place, so a list typed into by its letters keeps them (`cut` past `cr`)
    if (d.fppool !== undefined) { peOf(d.fppool).pool = t.value || 'hp'; RP.render(); return; }
    const pick = d.fptype ?? d.fploc ?? d.fpside;
    if (pick !== undefined) {
      const pe = peOf(pick);
      if (d.fptype !== undefined) pe.type = t.value || null;
      else if (d.fploc !== undefined) { pe.location = t.value === 'torso' ? null : t.value; pe.side = null; } else pe.side = t.value || null;
      // a place the new type cannot hit goes back to the torso
      if (wounding() && pe.type && pe.location && FM.cannotTarget(FM.hitText({ amount: '1', type: pe.type, location: pe.location }), fightRules())) pe.location = null;
      syncPanelLists(pick);
      return;
    }
    // a foe's attack line (#917): its boxes sent as they stand when one is left; a weapon picked from the list (an arrow on
    // the closed list is reading it, as the status list's is: Enter or leaving it picks)
    // (sent when the box is left: the focusout below, which a redrawn box fires too)
    if (d.fwn !== undefined || d.fwl !== undefined || d.fwd !== undefined) return;
    if (d.fwlist !== undefined) {
      if (arrowedAt && arrowedAt.el === t && performance.now() - arrowedAt.at < ARROW_MS) return;
      if (RP.drawing()) return;
      clearTimeout(wlTimer);
      // letters typed on the closed list (macOS changes it with each one): picked once the typing stops, as the
      // visibility list's are, so a pick mid-word never sends the next letters to the list drawn after it
      if (wlTyped && wlTyped.el === t && performance.now() - wlTyped.at < VIS_TYPE_MS) {
        const id = d.fwlist;
        wlTimer = setTimeout(() => {
          const el = t.isConnected ? t : document.querySelector(`select[data-fwlist="${CSS.escape(id)}"]`);
          if (el && el.value !== '') pickWeapon(id, el.value);
        }, VIS_TYPE_MS);
        return;
      }
      if (t.value !== '') pickWeapon(d.fwlist, t.value);
      return;
    }
    if (d.fstatus !== undefined) {
      // an arrow on the closed list (Windows's and Linux's Chrome) changes it at once: that is reading the list, not a
      // pick, so the status waits for Enter or for the list being left (#867)
      if (arrowedAt && arrowedAt.el === t && performance.now() - arrowedAt.at < ARROW_MS) return;
      pickStatus(t);
    }
  });

  // What the players know of a foe (#920), set from its row's pick. Each step is sent so nothing between shows more:
  // to unnamed, the name goes first while it is still undetected; to named, `seen` (which also detects it).
  function pickVis(t) {
    const r = rowById(t.dataset.fvis);
    const v = t.value;
    if (!r || !VIS_TIPS[v] || v === visOf(r)) return;
    if (v === 'undetected') F({ type: 'detect', row: r.id, on: false });
    else if (v === 'named') F({ type: 'seen', row: r.id, on: true });
    else {
      if (r.seen) F({ type: 'seen', row: r.id, on: false });
      if (r.undetected) F({ type: 'detect', row: r.id, on: true });
    }
  }

  // The status a list shows, added to its row; the list goes back to "+ status".
  function pickStatus(t) {
    const row = t.dataset.fstatus;
    const v = t.value;
    t.value = '';
    const m = /^Exhaustion (\d)$/.exec(v);
    if (!v) return;
    if (v === 'other') {
      ui.other[row] = true;
      RP.render();
      const box = document.querySelector(attr('data-fother', row));
      if (box) box.focus();
    } else if (m) F({ type: 'exhaustion', row, level: Number(m[1]) });
    else if (v === 'Concentrating') F({ type: 'concentrating', row, on: true });
    else F({ type: 'status', row, add: v });
  }
  // The keys that move a closed list's choice in Windows's and Linux's Chrome, firing `change` within the key's own
  // task. On macOS ArrowDown opens the native menu instead, and its pick comes much later, so it is added at once.
  const LIST_KEYS = new Set(['ArrowDown', 'ArrowUp', 'Home', 'End', 'PageDown', 'PageUp']);
  const ARROW_MS = 50;
  let arrowedAt = null;
  // the last letter typed on a foe's visibility pick, and the pick waiting for the typing to stop (#920)
  const VIS_TYPE_MS = 800;
  let visTyped = null;
  let visTimer = null;
  // the weapon list's letters (#917), as the visibility list's
  let wlTyped = null;
  let wlTimer = null;
  document.addEventListener('keydown', (ev) => {
    const t = ev.target;
    if (!t.matches || !t.matches('select[data-fstatus], select[data-fvis], select[data-fwlist]')) return;
    if (LIST_KEYS.has(ev.key) && !ev.altKey) { arrowedAt = { el: t, at: performance.now() }; return; }
    if (t.dataset.fwlist !== undefined) {
      if (ev.key.length === 1 && !ev.ctrlKey && !ev.metaKey && !ev.altKey) { wlTyped = { el: t, at: performance.now() }; return; }
      if (ev.key === 'Enter' && t.value !== '') { ev.preventDefault(); clearTimeout(wlTimer); pickWeapon(t.dataset.fwlist, t.value); }
      return;
    }
    if (t.dataset.fvis !== undefined) {
      if (ev.key.length === 1 && !ev.ctrlKey && !ev.metaKey && !ev.altKey) { visTyped = { el: t, at: performance.now() }; return; }
      if (ev.key === 'Enter') { ev.preventDefault(); clearTimeout(visTimer); pickVis(t); }
      if (ev.key === 'Escape') { clearTimeout(visTimer); const r = rowById(t.dataset.fvis); if (r) t.value = visOf(r); }
      return;
    }
    if (ev.key === 'Enter' && t.value) { ev.preventDefault(); pickStatus(t); return; }
    if (ev.key === 'Escape' && t.value) t.value = '';
  }, true);
  // Leaving a list that shows a status adds it; a redraw that replaces the list is not leaving it (its choice is put back).
  // The status goes on once focus has moved (Tab): a redraw while focus is between the two would drop it to the page.
  document.addEventListener('focusout', (ev) => {
    const t = ev.target;
    if (t.matches && t.matches('select[data-fvis]') && !RP.drawing()) { setTimeout(() => { if (t.isConnected && document.activeElement !== t) pickVis(t); }, 0); return; }
    // a weapon arrowed to on the closed list is picked on leaving it; one already picked (Enter moves focus) is not sent again
    if (t.matches && t.matches('select[data-fwlist]') && !RP.drawing()) {
      const id = t.dataset.fwlist;
      setTimeout(() => { if (t.isConnected && t.value !== '' && document.activeElement !== t && ui.weaponPicked[id] !== t.value) { clearTimeout(wlTimer); pickWeapon(id, t.value); } }, 0);
      return;
    }
    if (!t.matches || !t.matches('select[data-fstatus]') || !t.value || RP.drawing()) return;
    setTimeout(() => { if (t.isConnected && t.value && document.activeElement !== t) pickStatus(t); }, 0);
  });

  RP.parts.push(part);
  // A fight started, or rows joined, by another view of the page (the Stage's Fight, stage-fight.js): what startFight
  // does after its dispatches. `ui.mine` for the two-window race note, the pane at its top, focus on the first blank
  // row's panel box, else Start (never the page).
  window.RunSheetFightView = {
    started(id) {
      ui.mine = id;
      RP.ui.pane = 'cut';
      RP.paneTop();
      const g = state().fight;
      if (g && g.id === id) pickBlank(g.rows.map((r) => r.id));
      // the Stage's Fight button sits in the details, which the fight hides: focus there is on nothing the GM can see
      const a = document.activeElement;
      if (!a || a === document.body || !a.isConnected || a.offsetParent === null) RP.focusTo('#fNext');
    },
    joined(ids) { if (ids && ids.length) pickBlank(ids); },
  };
}());
