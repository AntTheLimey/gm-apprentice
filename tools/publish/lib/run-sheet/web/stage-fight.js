// Fights from a scene (the Stage plan, Task 13). A fight started from a scene takes exactly what is on it: the PCs
// standing there (or planned for it), and the people the players can see on its panel (a hidden person stays out). The
// beat's planned foes are never added silently: while the fight runs, "+ the planned foes" offers them, and the GM
// clicks. A face can be x N (`scenes[key].counts[note]`): one note, N numbered foes (fight-math's `more`). People made up
// at the table (`new:Name`) join as blank rows by name. Everything goes through the page's actions, so a second window
// and a reload see the same fight. The details pane (Task 11) calls `window.StageFight.start(sceneKey)`.
//
// `model.scenes` (read.js, Task 4) says which beat a scene belongs to (`hub` for a hub's place, else `beat`); with none,
// the beat is the key's own, or the part before `.spot.`. A scene with no beat has no planned foes to offer.
(function () {
  'use strict';
  const SP = window.StagePage;
  const FM = window.RunSheetFightMath;
  if (!SP || !FM) return;
  const isObj = (v) => Boolean(v) && typeof v === 'object' && !Array.isArray(v);
  const list = (v) => (Array.isArray(v) ? v : []);
  const NEW = /^new:/;
  const newName = (n) => String(n).replace(NEW, '').replace(/\s+/g, ' ').trim();
  const nameOf = (note) => {
    if (NEW.test(note)) return newName(note);
    const c = list(SP.model().cast).concat(list(SP.model().pcs)).find((x) => x.note === note);
    return (c && c.name) || SP.nameOf(note);
  };

  const sceneOf = (key) => list(SP.model().scenes).find((x) => x && x.key === key) || null;
  // The beat a scene fights under: a real beat of the Plan, else none.
  function beatOf(key) {
    const ms = sceneOf(key);
    const cand = ms ? (ms.hub || ms.beat || null) : String(key).split('.spot.')[0];
    return cand && list(SP.derived().beats).some((b) => b.key === cand) ? cand : null;
  }
  const titleOf = (key, sc) => (sc && sc.name) || (sceneOf(key) || {}).name || (() => {
    const p = (sceneOf(key) || {}).place || (sc && sc.place);
    return p ? nameOf(p) : 'the scene';
  })();

  // Who a fight from this scene takes: { pcs: [notes planned here], people: [{ note, n }] }. A scene up shows what its
  // panel holds; one not up, its roster less the hidden. A prep scene nobody has acted on yet is the model's package.
  // PCs standing there come from the fight rows' own groups.
  function who(key) {
    const s = SP.state();
    const c = isObj(s.scenes) && isObj(s.scenes[key]) ? s.scenes[key] : null;
    const m = sceneOf(key);
    const sc = c || {};
    const panel = isObj(s.panels) && isObj(s.panels[key]) ? s.panels[key] : null;
    const shows = window.RunSheetShow ? window.RunSheetShow.panelShows(panel) : { pcs: true, npcs: true };
    // up as the players see it: open, and not hidden or All off (those take the panel off the screen, so the roster rules apply)
    const up = Boolean(panel && panel.open === true && panel.hidden !== true && panel.allOff !== true);
    const roster = c ? list(c.people) : list(m && m.people).map((x) => x && x.note).filter(Boolean);
    const hidden = new Set(c ? list(c.hidden) : list(m && m.hidden));
    const pcNotes = new Set(list(SP.model().pcs).map((p) => p.note));
    const names = up ? (window.RunSheetShow ? window.RunSheetShow.panelPeople(panel) : list(panel.people)) : roster.filter((n) => !hidden.has(n));
    const counts = c ? (isObj(c.counts) ? c.counts : {}) : Object.fromEntries(list(m && m.people).filter((x) => x && x.note && x.count > 1).map((x) => [x.note, x.count]));
    const seen = new Set();
    const people = [];
    for (const note of names) {
      if (typeof note !== 'string' || seen.has(note) || pcNotes.has(note)) continue;
      seen.add(note);
      people.push({ note, n: Math.max(1, Math.min(20, Math.floor(Number(counts[note])) || 1)) });
    }
    // `off`: the GM switched the scene's panel off (hidden, All off): Fight never puts it back up (decision 2, off means off)
    const off = Boolean(panel && (panel.hidden === true || panel.allOff === true));
    return { pcs: list(sc.pcs), people, up, off, sc, pcsShown: !panel || shows.pcs };
  }

  const carriedOf = (d) => Object.fromEntries(list(d.unmaskedNow).filter((u) => u.carried).map((u) => [u.note, u.name]));

  // One join, as the fight screen's Add makes it. False when nothing came of it. `from` (a Fight from a scene's own people):
  // { scene, person, name, seenUp }, so the reducer asks again of the scene as it is when the join lands (state.js,
  // stage-state.js sceneMayJoin: a person another tab hid meanwhile stays out).
  // `benched`: the rows for that note join benched (an arrival cue's people, A 2.3: they come in later, by the cut's Add).
  // `press`: the id of the Fight press that made this join, so the page can offer one Undo for the whole press (#1010).
  function join(add, label, from, benched, press) {
    const f = SP.state().fight;
    if (!f) return false;
    const id = SP.nextId();
    const d = SP.derived();
    const j = FM.joinRows({ model: SP.model(), derived: d, state: SP.state(), fight: f, add, idBase: id });
    if (j.refused || (!j.rows.length && !j.tick.length && !j.groups.length)) return false;
    if (benched) for (const r of j.rows) if (r.note === benched) r.in = false;
    const scene = from ? { scene: from.scene, person: from.person, personName: from.name, seenUp: from.seenUp === true } : {};
    // the planned foes: the scene's package hidden list goes too, held by the reducer when the table never touched the scene
    const sceneHidden = add.beat ? list((sceneOf(f.scene) || {}).hidden).filter((x) => typeof x === 'string') : [];
    const was = SP.state();
    const had = new Set(f.rows.map((r) => r.id));
    SP.dispatch({ type: 'fightJoin', fight: f.id, rows: j.rows, tick: j.tick, groups: j.groups, thresholds: j.thresholds, label: label || '', carried: carriedOf(d), planned: Boolean(add.beat), ...(press ? { press } : {}), ...(sceneHidden.length ? { sceneHidden } : {}), ...scene });
    // refused by this page's own reducer (the page said why): its state is left as it was, nothing joined
    if (SP.state() === was) return false;
    // the rows it brought, by the names the fight gives them (a face x2 is two: Sol final review)
    const g = SP.state().fight;
    return g ? g.rows.filter((r) => !had.has(r.id)) : [];
  }

  // Fight from a scene. Answers true when a fight started.
  function start(key) {
    if (!SP.state() || !SP.model()) return false;
    if (SP.state().fight) { SP.note('A fight is running already.', { id: 'stage-fight-running' }); return false; }
    const model = SP.model();
    // a system with no fight rows (rules.fights false) has no fight to start, whoever asks (the details draw no button)
    if (!(model.rules && model.rules.fights)) { SP.note('This game system has no fight rows yet.', { id: 'stage-fight-none' }); return false; }
    // the scene's package first, as every edit and ▶ send it: on a fresh Stage the fight would otherwise start in a scene the
    // state holds nothing of, and its panel would show the place's picture whatever the note's `no_picture` says (#1041).
    // It goes before the print below, which the server works out again from the state it holds
    if (window.StageScenes) window.StageScenes.seed(key);
    const d = SP.derived();
    const w = who(key);
    // who can be seen at the scene as `who` read it (stage-state.js seenPrint): the reducer works it out again and refuses
    // the start when another window has changed anything there since, and the joins when it changes after (fix wave FG)
    const scenePrint = window.RunSheetStage.seenPrint(SP.state(), key);
    const id = SP.nextId();
    // no beat given: only PCs, ticked below by where they stand; the beat's foes are the GM's to ask for
    const party = new Set(list(model.companions).map((c) => c.note));
    const planned = new Set(w.pcs);
    const build = (positions) => {
      const b = FM.rowsForFight({ model, derived: d, state: SP.state(), beatKey: null, at: key, idBase: id, positions });
      for (const r of b.rows) if (r.kind === 'pc') r.in = w.pcsShown && (r.group === key || planned.has(r.note));
      // the party's companions standing there came in ticked (#990); they go with the PCs switch, as the party does
      for (const r of b.rows) if (r.kind !== 'pc' && party.has(r.note)) r.in = r.in && w.pcsShown;
      return b;
    };
    let built = build({});
    const held = [...new Set(built.rows.filter((r) => r.kind === 'pc' && r.in && r.group && r.group !== 'off').map((r) => r.group))];
    const groups = [key].concat(held.filter((g) => g !== key));
    const nobody = !built.rows.some((r) => r.kind === 'pc' && r.in && r.group === key);
    const title = titleOf(key, w.sc);
    // where nobody stands and the scene is not up, the scene's place goes up as its own panel, as Fight here does on
    // the run sheet: part of the start itself, so a start that loses the race puts nothing up, and the server asks
    // again of the panel as it stands then. A panel the GM switched off (hidden, All off) keeps his switches: off means
    // off (decision 2; show.js fightMayOpen, the one rule)
    const place = (sceneOf(key) || {}).place || w.sc.place || null;
    const S = window.RunSheetShow;
    const asked = isObj(SP.state().panels) ? SP.state().panels[key] : null;
    // `downs`: the take-downs this page has seen of it, so the server keeps down one taken down since (Sol review, C1)
    // `companions`: which notes are the party's companions, so the plan the panel spends places them as ▶ does
    const panel = nobody && S && S.fightMayOpen(asked) ? { group: key, place, downs: S.downsOf(asked), companions: list(model.companions).map((c) => c.note) } : null;
    // a companion planned for the scene stands there only when this start puts the scene up and spends the plan (`panel`,
    // the one rule the PCs follow): then it is placed for the rows, as the plan's PCs are ticked (#990)
    const placing = panel ? Object.fromEntries(w.pcs.filter((n) => party.has(n)).map((n) => [n, key])) : {};
    if (Object.keys(placing).length) built = build(placing);
    const begin = { type: 'fightStart', beat: beatOf(key), scene: key, scenePrint, title, groups, rows: built.rows, thresholds: [], carried: carriedOf(d), rules: model.rules && model.rules.fight, ...(panel ? { panel } : {}) };
    SP.dispatch(begin);
    const f = SP.state().fight;
    if (!f) { SP.note('The fight did not start.', { kind: 'bad' }); return false; }
    const skipped = [];
    const joined = [];
    const hiddenNow = [];
    const benched = [];
    // someone the scene's beat names in an arrival cue ("Arriving, start of round 3") joins benched, as the planned foes do
    const beat = begin.beat ? list(d.beats).find((b) => b.key === begin.beat) : null;
    const arriving = new Set(list(beat && beat.arrivals).flatMap((a) => list(a.people)));
    // a companion the party pass above already has a row for (standing or planned there) is never joined again as one of the
    // scene's people, whatever the PCs switch says (#990); one only listed among the scene's people still joins as before
    const inParty = new Set(built.rows.filter((r) => r.kind !== 'pc' && party.has(r.note)).map((r) => r.note));
    for (const p of w.people) {
      if (inParty.has(p.note)) continue;
      const name = nameOf(p.note);
      const label = p.n > 1 ? `${name} \u00d7${p.n}` : name;
      const from = { scene: key, person: p.note, name, seenUp: w.up };
      // the reducer's own rule, asked first of this page's state: one hidden or taken off meanwhile is said, not skipped
      if (window.RunSheetStage && !window.RunSheetStage.sceneMayJoin(SP.state(), key, p.note, w.up)) { hiddenNow.push(name); continue; }
      // every row counts in the notice, by the fight's own names (Sol final review: a face x2 is two in the fight)
      let rows = false;
      if (NEW.test(p.note)) rows = join({ name, count: p.n }, label, from, null, begin.id);
      else if (list(model.cast).some((c) => c.note === p.note)) {
        const bench = arriving.has(p.note) ? p.note : null;
        // the whole count in one join, so the log says it once ("Frost Wolf ×3 join the fight", cold drive D6: never
        // "Frost Wolf joins" and then "Frost Wolf ×3 join"); a named NPC is one row (#897 c), so its copies follow, said as more
        const npc = (list(model.cast).find((c) => c.note === p.note) || {}).type === 'npc';
        rows = join({ cast: p.note, count: npc ? 1 : p.n }, p.n > 1 && !npc ? label : '', from, bench, begin.id);
        const k = rows ? p.n - rows.length : 0;
        const more = rows && k > 0 ? join({ more: p.note, count: k }, k > 1 ? `${k} more of ${name}` : `Another ${name}`, from, bench, begin.id) : false;
        if (more) rows = rows.concat(more);
      }
      if (rows) joined.push(...rows.map((r) => r.id));
      else skipped.push(name);
      if (rows && arriving.has(p.note)) benched.push(name);
    }
    // combatants only (Sol FS review, Minor): a Lair action row is no one, and each copy goes by the name the fight screen
    // gives it ("Lucan Grey 2"), by fight-math's gmName over the fight as it stands after every join
    const g = SP.state().fight || f;
    const unmasked = (note) => { const u = isObj(SP.state().unmask) ? SP.state().unmask[note] : null; return u ? (u.on ? u.name : null) : ((g.carried && g.carried[note]) || null); };
    const nameIn = (r) => FM.gmName(r, unmasked, FM.copiesOf(g.rows, r)) || nameOf(r.note || '');
    const ids = new Set(joined);
    // a companion goes by the name the fight screen gives it (unmasked tonight, numbered), as the scene's people do
    const inFight = (r) => g.rows.find((x) => x.id === r.id) || r;
    const names = built.rows.filter((r) => (r.kind === 'pc' || party.has(r.note)) && r.in).map((r) => (r.kind === 'pc' ? r.name : nameIn(inFight(r))))
      .concat(g.rows.filter((r) => ids.has(r.id) && r.kind !== 'lair' && r.in).map(nameIn));
    // everyone in the fight, by name, as the prototype said it (P2 stage-fight.js:116); a long list wraps inside the
    // notices bar, which the page measures (stage-main.js), so it never pushes the columns off the screen (FV C9)
    SP.note(`Fight at ${title}: ${names.join(', ') || 'nobody yet'} in.${skipped.length ? ` Not in the cast or not added, left out: ${skipped.join(', ')}.` : ''}${hiddenNow.length ? ` Hidden or taken off the scene meanwhile, left out: ${hiddenNow.join(', ')}.` : ''}${benched.length ? ` ${benched.join(', ')} ${benched.length > 1 ? 'wait' : 'waits'} on the bench: their cue hasn't come.` : ''}`,
      // `of`: the start's own action, so a start the server refuses takes this notice away (PRENTICE FE review, M2)
      { id: `stage-fight:${id}`, of: begin.id });
    // the fight view takes it from here (gm-fight.js): the two-window race note, the cut at its top, focus on the first
    // blank row's panel box, else Start; never left on the hidden Fight button
    if (window.RunSheetFightView) window.RunSheetFightView.started(f.id);
    return true;
  }

  // The beat's planned foes the running fight does not hold: what "+ the planned foes" would add.
  function plannedLeft() {
    const f = SP.state() && SP.state().fight;
    if (!f || !f.beat || !f.scene) return 0;
    const j = FM.joinRows({ model: SP.model(), derived: SP.derived(), state: SP.state(), fight: f, add: { beat: f.beat, foesOnly: true }, idBase: 'probe' });
    return j.refused ? 0 : j.rows.length;
  }
  // the rows it brings take focus as a join on the fight screen's Add does (the first blank one's box)
  function addPlanned() {
    const f = SP.state() && SP.state().fight;
    if (!(f && f.beat && f.scene)) return;
    const before = new Set(f.rows.map((r) => r.id));
    if (!join({ beat: f.beat, foesOnly: true }, 'the planned foes') || !window.RunSheetFightView) return;
    const g = SP.state().fight;
    window.RunSheetFightView.joined(g ? g.rows.filter((r) => !before.has(r.id)).map((r) => r.id) : []);
  }

  const part = {
    name: 'stage-fight',
    render() {
      const el = document.getElementById('fightOffer');
      if (!el) return;
      const n = plannedLeft();
      const f = SP.state() && SP.state().fight;
      el.innerHTML = f && n ? `<div class="fightoffer"><span>Fight: <b>${SP.esc(f.title)}</b></span><button type="button" class="pill" data-sfplanned="1" title="The beat's planned foes and allies, added as you ask">+ the planned foes (${n})</button></div>` : '';
    },
    probe() { return { plannedOffer: plannedLeft() }; },
  };
  SP.parts.push(part);
  document.addEventListener('click', (ev) => {
    const t = ev.target.closest && ev.target.closest('[data-sfplanned]');
    if (t) addPlanned();
  });

  window.StageFight = { start, who, plannedLeft, addPlanned };
}());
