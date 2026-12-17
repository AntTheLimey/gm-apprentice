---
name: session-wrapup
description: "Use when a TTRPG session has just ended and the GM needs to wrap up or process play notes — recaps, entity file updates, timeline events, and what carries forward to the next session. Turns raw play notes into organized canon. Not for session prep (session-prep) or during-play help (session-play)."
---

Post-session processor: turns the Play Notes into canon and
writes the Wrap-Up file that session-prep reads next.

`shared/` is the `shared` folder beside this skill's folder (if it is missing, tell the GM to run `npx skills add AntTheLimey/gm-apprentice --skill shared` with the same `-g` and `#tag` they used for this skill, then stop). `gma` is `python3 "<shared>/scripts/gma.py"`,
with the whole path quoted; `gma llms` lists its commands.

**On first invocation:** read `shared/session-principles.md` and
run its Version Gate, then read `shared/session-document-chain.md`.

**Writing: one batch.** `vw` is `gma vault-write <vault>`: you write,
it places. Nothing else goes into the vault step by step (the
exceptions: step 1's `session-new`/`play-notes-new`, an approved
voice, and step 4's hand edits after the write). The steps below
write their blocks into batch files outside the vault (your scratch
folder, else the system temp folder), named for this session and
numbered: `wrapup-S17-1.txt`, `wrapup-S17-2.txt` and so on, a few
steps per file. Write each file once, straight, with your file-writing
tool. Never generate a batch file with a script or convert one from
another file, and never keep the text in a second copy: that writes
everything twice, and writing is the dearest part of a wrap-up. A
block is a line `=== <command> <args>` and then
that command's stdin. Commands: every `vw` writer with its own
arguments (`wrapup-new`, `wrapup-add`, `story`, `npc-story`,
`status`, `log`, `timeline`, `threads`, `scene-played`,
`scene-paused`, `entity-new`), plus `stamp <file>... <stamp-entities options>`,
`note-new <path>` (body: the whole note) and `section <note>
"<heading>" [--append | --replace]` (body: text for that one section,
found by heading path; no need to read the note first), and on the
export path `names` (`references/gmassistant-export.md`). A body line
that starts `===` is written `\===`. Blocks run in order, so a later
one may use what an earlier one makes. Step 5b reads the files
together, in order, as one batch, checks it once and writes it once:
the batch saves writing, it is not a review for the GM. Every batch
this skill runs, a small second one included, is `vw batch --wrapup
"<wrap-up>" ...`, so the run sheet's Touched list leaves wrap-up work out.

**Session index:** the batch's first block stamps it:

```text
=== stamp "<session index>" --set status=wrap-up --set play_date=YYYY-MM-DD --set in_game_date="<fictional date>" --set documents.wrap_up="[[Chapter_CC_Session_NN_Wrap_Up]]"
```

Use `play_date`/`in_game_date`, never `planned_date`/`actual_date`.
Who sat at the table, the PCs Step 3 gives a Carry-Forward part to,
goes in a second stamp after any `entity-new --type pc` block, so a
PC made this session links to its new note:
`=== stamp "<session index>" --set 'pcs=["[[PC Name]]", ...]'`.
After Step 1, account for each Plan-linked scene and each in its
`--carry` Paused Scenes. One the GM confirms ran to its end (a
paused one finishing tonight too): a block
`=== scene-played --scene "<scene>" --session "<session index>"`.
One the notes show stopped part-way (planned, resumed or born at the
table): confirm with the GM that it paused, then write from the Play
Notes (and the Table Log's `Last scene up`, if any) what the GM needs to pick it up cold. Examples, not a list to
fill: a fight's initiative order with NPCs and monsters, the round,
each combatant's condition and position, PC vitals from step 1's
`flush` summary if any; a social set piece's progress, conversations
had, clues dropped, where everyone is, what each PC is in the middle
of; a cliffhanger: who was there. It goes in a block
`=== scene-paused --scene "<scene>" --session "<session index>"`
with the snapshot as its body (next prep closes the scene as played and
opens a pick-up scene from it, so the snapshot must read cold); `--new` only for a scene with no note
(it files one in the session's chapter) that the Table Log's `not
saved` list below doesn't hold: one it holds and the GM saves is made
there by `scene-new`, so its `scene-paused` block comes after that,
without `--new`. Others born at the table
that finished get no file. One the GM says won't be finished:
`=== scene-played --scene "<scene>" --dropped`. Unplayed ones go
under Skipped Prep: each stays `planned`, held for later, unless the GM
says to drop it (ask nothing). Every other scene the Plan listed ends the
night `played` (with `played_in`), `paused` or `dropped`. Once this
wrap-up exists, `gma plan-check` on this session's Plan warns,
`scene-unclosed`, on one left `planned` that no later Plan carries; the
next prep runs it there.
A Table Log's `Scenes made at the table, not saved` lists scenes the GM
made at the table and never saved: offer each as a Scene note
(`made_at: table`); the GM picks all, some or none. In the one batch, per
scene: `=== scene-new --chapter C --title T`, then
`=== scene-package --scene T` with JSON as its body. T is the scene's
name unless a note has it (a place called Quay): then the file name a
`scene-new ... --step-name` dry run reports (`Quay - Scene`), with
`name` (its name) in the package. In the package: people to
`entities` (the ones marked hidden to `hidden`), the place to
`locations` (`--place` for a hub place), `made_at: table`; `things`
(items, maps, handouts mixed) sorted into `entities`/`maps`/`handouts`
by reading each note; add `--no-picture` when its line says `no picture`. A scene listed as "already a note, update it"
(then its path) was saved and changed since: no `scene-new`, only
`=== scene-package --scene "<that path>"` with its package (`--place
"<its place>"` when it says "at its place"), the people
not marked hidden also in `unhide`, and `--replace-backdrop` when it
lists a backdrop (the one set at the table wins), or
`--no-picture` when it says `no picture` (the GM took the picture
off: the note's `no_picture` is set and its backdrop emptied), or
`--picture-back` when it says `picture back` (the GM put the place's
picture back: `no_picture` is cleared; a `backdrop:` on that line goes
in the package, so the picture chosen is kept). Such a line names a prep
scene's note too (a hub spot with no Place note gives its name after
`place:`, which `--place` takes), with nothing else to write.
A scene there with no `place:` that says `a new place` (or whose name
a `- New place: <name>` line under `Improvised beats` also gives) is a
typed new scene: offer
it as one entry, the place as a Place note and the scene as a Scene
note set there. On a yes: step 4's `--type location` block for the
place first, then the scene's `scene-new --step-name` and
`scene-package`, the new place in `locations`. The place takes the
name first, so take the scene's file name from a preview of the batch
with the place block in it, not from a dry run on its own. Step 4 does not offer that place again.
Leave the index body alone: handoffs and notes for next session go in
this Wrap-Up's GM Notes.

**Wrap-Up file:** after the stamp, a block `=== wrapup-new --session
"<session index>" --source "<notes' origin>"` creates it. Its name,
`<wrap-up>` below, is the one the stamp sets,
`Chapter_CC_Session_NN_Wrap_Up` (two digits each); end the first
file there (scene blocks aside), and a dry run of it confirms the name. Sections,
per `shared/templates/session-wrap.md` (vault copy
`_Templates/_Template_Session_WrapUp.md` if present), go in
`=== wrapup-add "<wrap-up>"` blocks, several sections per block
(`--replace` rewrites a section already there). Those not marked
optional/conditional are required. Add any section the GM or the
story calls for. `##` is for players and keeps every deeper heading
sent after it in that block, up to one the template names; everything
else at `###` or below goes under GM Notes. So send Keeper sections
first or in a block of their own. "players will see this" rows name
what players can read: in the report after the write, point out any new section or
sub-section for players the template lacks that the GM did not ask
for.

**Authoring vs. preserving:** five outputs are authoring
exceptions to `shared/content-fidelity.md`, because the source is
shorthand and no prose exists yet — the Step 2 recap, Step 3b
story entries and NPC passages, Step 3c `## Current Status`, and
timeline summary lines. Write them faithful to the notes (or recap and
carry-forward): no embellishment, invent nothing the session
didn't produce. The synthesized GM Notes sections (What Carries
Forward, World State, Prep Checklist, Quality Notes) are
grounded too: each claim traces to the Play Notes, the plan or a
named vault file; mark anything uncertain `<!-- UNVERIFIED (S{n}): … -->`
for reconcile, tagged with this session (`Ch{c} S{n}` if it has a
chapter). Everything
else that moves existing text keeps it verbatim. Voices shape the
recap, Story entries and NPC passages; records stay plain
(Campaign Log, timeline, Carry-Forward, Prep Checklist,
`## Current Status`, entity Overviews). A GM correction of voiced
prose: replace it, then offer to fold the lesson into the voice
(`shared/voice.md`).

## Workflow

### 1. Gather Sources

If the campaign has a published site with live tracking (status
bar or change-request inbox), first run `npx gm-apprentice-publish
flush` in the site directory (it saves the players' own live-sheet
figures to their notes, never the Table Log's) and report its per-PC summary
(publish-site `references/live-state-flush.md`). No Tier-2 site →
skip.

Read the session's play records: its Play Notes (`type:
session-play-notes`), its Export (`type: session-export`) and its Table
Log (`type: session-table-log`), each its own note, linked as
`documents.play_notes`, `documents.export` and `documents.table_log`;
any may be missing. A session with no index: `vw session-new
--number N --title "T" --play-date D [--export PATH]` files the index
and Play Notes (and the Export); an index but no Play Notes: `vw
play-notes-new --session "<index>" --play-date D`; a gmassistant.app
export the session has no Export for, Play Notes or not: `vw
export-new --session "<index>" --export PATH`. These run on their own
with `--write`, not in the batch: the rest works from the records.
With neither notes nor an export, ask the GM for notes (paste, path,
or dictation) for the Play Notes.
If there is a Table Log, it wins for an ally's or foe's numbers (a
PC's figures are the players': step 3c), Plan point states and where
everyone was last placed; the Play Notes and Export win for what was said and
decided, and for loot (the Table Log's `Loot` is filled only in an
older log). Of the point states only `Points landed` is something the
players have: the other four feed Skipped Prep, never the recap, a
PC's fields or 5c's list. `Changed since play started` holds marks
made on things the Plan has since lost (a point, loot, a handout, a
spot, vitals, a beat): read each line as the section it would
otherwise be in. An empty or missing section is nothing
recorded, not "none happened", and never a question for the GM.
End of night marks only what the GM typed. In a `Last placed at the
table` line, a where followed by `(the GM's word)` is where that PC
ended, in his words: written without asking (step 3c). Text after
`; the GM's note:` is his note on the PC, written without asking too,
but never as a Location: the where before it, when not marked, is the
run sheet's placing (or `not placed`). Prose made from a Table Log
line (a paused scene's snapshot, the recap, a status) says it in
plain sentences, never in the log's own syntax (`not placed; the GM's
note: …`). Those placings, and `Last
scene up`, are a hint of where things stood, never
where the session ended: read the play notes for the ending, and ask
the GM only where nothing says. `Thread moves` are the GM's own clicks
(Close, Park, Wake): step 5 writes them. `Threads in play tonight` is
a hint (step 5), never proof that anything happened. The report after
step 5b's write names each disagreement with both versions and which won.
Read the PC roster and the session's Plan for planned-vs-actual.
`gma plan-check <plan> --inventory` gives per-section status and
word counts but not scene titles — open the plan body for those.
What the last session left open (for What Carries Forward and the
Prep Checklist) comes from `gma session-context <vault> --carry --before "<session index>"` (it also prints the Overview's House Rules); don't read that Wrap-Up.

**gmassistant.app export:** if the session has an Export, or (an
older vault) its Play Notes contain a `## Memorable Moments` heading,
read `references/gmassistant-export.md`, which changes Steps 2 and 4.
Play Notes beside an Export are the GM's jottings: use them too.

### 2. Narrative Recap

**Voices first:** `gma vault-check <vault> voices`, plus one naming
any PC who died or left this session and any NPC the GM gives a
story (else left out). `# off:
vault.voices` → no voices, as before. A `(none)` voice → draft it
per `shared/voice.md` for the GM's yes: the campaign's before the
recap, a PC's before their Story entry, an NPC's when the GM gives
them a story; on a no, say `vault.voices: false` stops the asking.
An approved voice is written at once, per `shared/voice.md`, so the
recap can use it.
An `(ambiguous: A, B)` row: ask the GM which note.

Write `## Narrative Recap` (a `wrapup-add` block) from the Play
Notes, with every entity
`[[wiki-linked]]`, in the campaign voice (off or none: tone per
`references/recap-formats.md`, set from the chapter overview and
recent notes; export: the Summary verbatim, in the voice only when
the GM asks). Add Quick Bullets and
Memorable Moments when the template's conditions call for them. Run
`gma moments <vault> status`; on `moments on`, read
`references/memorable-moments.md`.
The recap is the single source of truth — session-prep reuses it,
never regenerates it.

### 3. PC Carry-Forward

**Active PC roster** (also used by 3b and 3c): `gma vault-check <vault> active-pcs`, minus any PC off-screen this session.
A PC who acted this session but has no note: create it now as a new
entity (Step 4), its `=== entity-new --type pc` block ahead
of the 3b and 3c blocks that name it, holding only the name, the
player and what they did this session; backstory, appearance and
personality stay empty for the player (`shared/pc-body-structure.md`
covers the sheet question). It joins the roster, and the report says
"Created a note for {PC}; their player fills in the rest." A PC of an
absent player who did nothing gets no note.

Per active PC, one `#### [[PC Name]] (Player)` part with the
template's labels (omit empty ones), under `### PC Carry-Forward`:
send that heading with its parts, in a `wrapup-add` block of its own
or before any `##`. Focus on player intent — stated plans, unfinished actions,
shifted NPC ties, exclusive information — grounded in observable
behaviour, not generated emotional analysis. No PC figure (HP, wounds,
SAN, Luck, pools, conditions) and no note that one is unrecorded:
those are the players' own (step 3c.4).

### 3b. Character Story Entries

Write each roster PC's entry per `shared/character-story-format.md`
— read it; its Appending command takes 3c's values and goes in the
batch as a `=== story ...` block (no `--write`). Source: Steps
2–3 only. Current session only — missing earlier entries are
vault-ingest's job.

**Storied NPCs** (voiced, appeared): a passage each, in voice: a
block `=== npc-story --wrapup "<wrap-up>" --as-of "<asOfSession value>"`,
entries under `# [[NPC Name]]` lines. On a HINT in the dry run, add
its `--section` to the block only if those passages are this NPC's
story, not an appearance log or notes; unsure, ask the GM.

### 3c. PC Sheet Refresh

Refresh each roster PC's `Characters/PCs/{Name}.md` so its
frontmatter and published `## Current Status` don't fall behind
the narrative. Apply the house rules as you would the book.

1. Stamp all roster PCs in one block — `asOfSession`/`lastUpdated`
   and the chapter tag swapped for the current chapter's, from the
   session index or campaign overview (non-chapter tags stay):

   ```text
   === stamp Characters/PCs/A.md Characters/PCs/B.md --session "<asOfSession value>" --date YYYY-MM-DD --retag old-tag=new-tag
   ```

   `--session` is written verbatim: match the vault's existing
   shape (`"Chapter 4, Session 9"` or `9`). On a shape `ERROR`,
   change the block to the matching form, not `--force-shape`.
2. A thread is active when it is a question or an obligation that
   can plausibly bear on the sessions ahead, given where the party is
   at the end of this session. Not threads: finished or overtaken, an
   event, colour, one session's business, a copy, on the wrong sheet
   (the whole test: `shared/reconcile.md` step 5.5). Write only what
   passes. A loose end the party left behind this session goes in
   Unresolved Threads too; Reconcile parks it.
   "Adrien stopped her ears with wax" is an event: the recap. "At the
   Dak Bungalow" is a stopping point: the Handoff. Shared by 2+ PCs:
   the shared list.

   Compare `vw status <PC> --show` with Steps 2-3: add a PC's new
   threads (not shared) and exclusive knowledge, refresh
   `Location`/`Carrying` (a where marked `(the GM's word)` is the PC's
   `Location`; a `the GM's note:` is the GM's words, never a game
   condition: it goes in the lede, never `Location` or `Condition`).
   `Condition` (wounds, SAN, conditions) is the players' field, as in
   item 4: leave it as the sheet has it. Refresh the lede above the fields
   when it no longer holds (one present-tense line, sent first). Never drop a thread: Reconcile
   closes it. An item led by a session label or date goes back
   without it (`shared/pc-body-structure.md`). A field that repeats
   or carries a session label (`**Knows (Session 9):**`) is past
   `status`: read the sheet's `## Current Status` and send it whole,
   one field each, in a `=== section <PC> "Current Status" --replace`
   block.
   Present tense, player-facing — not Story-file narrative. The GM's
   End of night words are written without asking, but not always in
   public: a fact the players don't know (a disguise, a secret, a hidden
   person or thread) goes in that note's GM Notes, inside its fence,
   and the Current Status, recap, Story entries and logs say only what
   the players know, by the names they know. Put
   the changed fields in a `=== status <PC>` block; it rewrites
   them in place (fields: `shared/pc-body-structure.md`). Never
   hand-edit the sheet.
3. **Awards:** End of night's award box (the Table Log's
   `Advancement`, `[[PC]]: 300 XP` or `[[PC]]: 2 cp`), else an amount
   the Play Notes or the GM give, is written where the system keeps
   it, without asking: D&D and PF2e on the Stat Sheet's XP row, GURPS
   on the Points Summary's `Unspent` row. Dry-run `=== sheet <PC>
   xp=+300` (or `cp=+2`) to see the row's new figure, then write that
   figure itself (`xp=1200`, `cp=7`), so a rerun of the batch never
   adds the award twice. A sheet with no such
   row (or words in it) gets a WARNING and is left alone: put the award
   in that PC's Carry-Forward in the Wrap-Up and name it in the report
   (never in the PC's `## Notes`, which skills never touch). CoC and
   Forged in the Dark have no award (End of night shows only a
   reminder): write nothing. Never ask the GM about an award.
4. **A PC's figures are the players' own:** HP, Hit Dice, pools (MP,
   FP, Energy Reserve), SAN, Luck, and conditions such as a Major
   Wound. Wrap-up writes none of them to a PC's note, from the Table
   Log, the Play Notes or anywhere else: no `=== sheet` key for them
   and no figure or `Condition` in the Current Status. Read the PC's note, and list in
   the report after 5b's write, as information, each figure in the Table Log's
   `Vitals at the end` that differs from the sheet's (`Sela: the Table
   Log has HP 3/12 after the fight; her sheet has 8/12`); a figure the
   sheet leaves blank is not mentioned, never "unrecorded". Never ask the
   GM about one, and put none on the Prep Checklist or any other
   list. An ally or foe the Table Log's vitals name: its end vitals
   stay there, where the next run sheet reads them. Loot goes in the
   `Carrying` of whoever got it, from the Play Notes (and an older
   Table Log's `Loot`), in a PC's `=== status` block.

Each PC's changed fields show in the report after step 5b's write; write
no receipt into the Wrap-Up — the PC sheet is the record.

### 4. Update the World

Personal setting reference may sit in the GM's personal reference
files (`gma personal --system {system}`) — check them for faction ties,
locations and NPC relationships when creating entities.

- **New entities:** each `- New place: <name>` line under the Table
  Log's `Improvised beats` is a place the GM typed in play, with no
  note then. One the vault has a note for by now (session-play may
  have saved it) is an updated entity; one already offered with its
  typed scene (under "Scenes made at the table", above Step 1) is not
  offered again. For each other, offer a
  location note, yes or no each, once even when the Play Notes or the
  Export name it too; a yes is a `--type location` block, from what
  the records say of it. For any new entity,
  read `_Templates/_Template_{Type}.md` for its
  fields and section names, then a
  `=== entity-new --type <type> --name "<Name>" --date <play date>
  --session "<asOfSession value>"` block each (born at the table, so
  reconcile reads it as this session's). Its body is a frontmatter block holding only the fields
  to set and the `relationships:` edges, then the sections that have
  text: `##` for what the players know, `###` for a GM Notes one. The
  command fills the rest from the template (`canon_status: DRAFT`),
  puts every `###` under GM Notes inside its fence and writes
  `## Related` and `### Hidden Ties` from the edges: send neither. A
  tie to a note that neither exists nor is made earlier in the batch
  takes `target_type: <its type>`. A PC is `--type pc`: it is made
  from the vault's system sheet (`_Templates/pc-<system>.md`), and a
  `##` section you leave out keeps the sheet's own. Content session-play already saved goes in verbatim — the template
  supplies structure, not replacement prose. Never pattern-match off
  existing entity files. An NPC who joins the party as a PC: the PC
  note (`--type pc --from-npc "<NPC note>"`, which may keep the NPC's
  name) in the batch; after the batch is written,
  run `vw npc-merge "<NPC note>" "<PC note>"` as its own step, show
  the GM its plan, and on a yes run it with `--write`: one note per
  character (`shared/pc-body-structure.md`).
- **Updated entities:** change the entity's own file — one file per
  entity, no separate update files: a `=== section <note> "<heading>"`
  block per section (`--append` adds, `--replace` rewrites), no read
  first. A GM ruling that replaces an earlier one: strike the old one
  through and append `superseded YYYY-MM-DD`. Striking something
  through, or settling a `(projected)` entry, needs the section's
  current text: read that note, then send the whole section in a
  `section ... --replace` block (one that holds a gm-only or spoiler
  block, which `--replace` refuses, is a hand edit after step 5b). Leave `withheld`,
  spoiler and gm-only blocks and GM Notes secrets as they are (the
  tool will not `--replace` a section holding one); step 5c releases
  them with the GM. A frontmatter field (`status: dead`, a location):
  a `stamp --set` block. `status:` is what the players know (the site
  shows it): a fate they haven't learned stays in Behind the Scenes, and
  `status:` changes in the session they learn it (5c). Hand edits, made after step 5b's write: an
  existing note's relationship edges, and a section `--replace`
  refuses.
- **Cross-entity claims:** when a note asserts something about a
  *different* existing entity (e.g. an aside in a NEW-NPC line
  placing an established NPC somewhere new), never fold it silently
  into that entity's file. Ask the GM once per claim. Confirmed →
  write it there and log it under the Wrap-Up's `### Cross-Entity
  Claims` (a `wrapup-add --append` block adds to it). Unconfirmed or
  deferred → log it there with `<!-- UNVERIFIED (S{n}): {claim} -->`;
  reconcile scans the Wrap-Up for these and blocks promotion.
- **Relationship edges:** every `type:` comes from
  `_meta/relationship-types.md`. Map narrative verbs to the nearest
  sanctioned predicate, store the base direction (`owned_by A→B` →
  `owns B→A`), and drop non-edges (`appears_in <session>`). Table:
  `shared/relationship-normalization.md`. Never invent a `type:`.
  An edge added to an existing note is mirrored in its body's
  `## Related` (a `gm_only` edge in `### Hidden Ties`), per
  `shared/entity-schema.md` § Relationships; `entity-new` writes a new
  note's.
- **Campaign logs:** each NPC, Location, Item, Organization or
  Creature that appeared this session gets one bullet in its
  `## Campaign Log` (a Creature's is `## Encounters`), as the party
  saw it: `- **[[Session link]]** — {what happened}`. Other entity
  types' templates carry no such section — don't add one unless the
  GM asks. Where the truth differs, add the matching bullet to its
  GM Notes `### Behind the Scenes`; a fate the players haven't learned
  (dead, captive, missing, turned) opens it in plain words, **Dead.**
  or **Captive, in the ice crypt.**, never the brief's euphemism.
  When a later session changes that fate, seen or not, strike the old
  one through and state the new one. One `=== log` block places them
  all, no note read first: rows
  `<path><TAB>Campaign Log<TAB>{bullet}`, or
  `GM Notes/Behind the Scenes` (a note the batch creates first can
  take its rows too). If it warns that a GM Notes has no
  hidden-markers, tell the GM once per wrap-up
  (`gma vault-check <vault> gm-leak --fix` repairs it). Each
  `(projected)` entry (Behind the Scenes or Under Pressure) on an
  entity that appeared: drop the marker if it played, strike it
  through with `not played` if play went elsewhere, or leave it if
  still pending. A fork is settled branch by branch: keep the branch
  that played and strike the other through with `not played`. PCs are
  exempt from this and from the Related mirror: their body follows
  `shared/pc-body-structure.md`, and their session record is the
  Story companion. A retired PC (`status: retired`) who appears as an
  NPC keeps its PC note, never a new NPC note: give it a `Campaign Log`
  row and the writer puts it under `## Further Appearances`, making the
  section the first time.
- **New container entities** (a district between a station and its
  venues, a cell between a faction and its members): offer each
  child for re-pointing, yes/no each, and set the child's fields per
  `shared/relationship-normalization.md` § Interposing a new
  container: the scalar in a `stamp --set` block, the edge by hand
  after step 5b.
- **Timeline:** `- **{in_game_date}** — {description}`
  (`[[Event_Name]] — {summary}` when linked), or the shape this
  timeline already uses. A `=== timeline --under "<the heading this
  timeline files the session under>"` block places them (a new
  heading takes its hashes, `--after` sites it).
- **Events:** an `entity-new --type event --date <play date> --session
  "<asOfSession value>"` block (dated with `in_game_date:`) when a moment
  meets its threshold — see `shared/templates/event.md`'s comment if the
  vault copy lacks one — linked from the Wrap-Up (its Memorable Moments
  bullet, or the recap line that tells it).

Every note this step creates or changes shows in the report after
step 5b's write: no separate receipts, and the Wrap-Up only wiki-links entities.

### 4b. Update Campaign Overview

If `_Campaign/Campaign Overview.md` exists, a block:

```text
=== stamp "_Campaign/Campaign Overview.md" --set current_game_date="<in-game date at session end>" --increment sessions_played --set last_session="[[<this session's index title>]]" --set last_play_date=YYYY-MM-DD --advance status=not_started:in_progress --session "<asOfSession value>" --date YYYY-MM-DD
```

`--session` takes the Overview's own shape, as in 3c.

`current_game_date` never gets vaguer. With no date in the notes,
keep the one there (leave its `--set` out), or move it on only as
far as the notes say time passed; ask the GM if unsure. "October
1923" never replaces "October 17, 1923".

Leave `current_arc`, `arcs_planned`, `current_chapter`,
`chapters_planned` and the body to the GM; `status` only moves from
`not_started` (the `--advance` above). One exception: a `## Current
Arc` that still opens "Not yet begun." gets a `=== section
"_Campaign/Campaign Overview.md" "Current Arc" --replace` block: in
place of those three words, two sentences from the Handoff (where
things stand, the live tension), written for the players since the
section publishes; then the rest of the section exactly as it is.
The report after 5b's write quotes it.

### 4c. World Fact Scan

If `_World/` exists or the notes hold likely world facts
(heritages, deities, new place names), apply
`references/world-fact-detection.md` and stage findings as
`### World Fact Findings`. Stage only — reconcile (step 2.5)
presents the three-state prompts.

### 5. Remaining GM Notes

Fill What Carries Forward, World State, Prep Checklist, Quality
Notes and Handoff to session-prep (the section session-prep reads
first) per the template. In What Carries Forward, `[[link]]` every
person, place, group or thing a bullet names that has a note, as the
recap does. When the bullet calls it something else, keep its words
as the link's text ("the van" → `[[Apex Bio Cleaning Van|the van]]`):
the run sheet joins threads by the notes they link, and matches the
Prep Checklist by the words shown. A thread the Table Log's
`Threads in play tonight` names, still open, that the notes bear out:
keep it in Unresolved Threads in its own words (that is what keeps it
from reading as quiet), and the Handoff may name it for weaving into
the next session; the line alone proves nothing happened. A thread
line ending `(hidden)`, here or under `Thread moves`, is a secret: it
stays in GM Notes only, with its `(hidden)` mark, inside the fence,
and its words never enter the recap, a PC's Current Status, a Story
entry, a Campaign Log or the timeline. Then one `=== threads --wrapup "<wrap-up>"`
block (`TAB` is a tab): `add shared` new shared threads, `move` a PC's that now
involves 2+ PCs, never `(hidden)` ones. Then a row per `Thread moves`
line, the GM's own clicks: each is his decision, written without
asking and never raised again as a question:
`Closed: <text> (<list>)` is `close TAB <list> TAB <lead> TAB <evidence>`, `Parked: ...` is
`rest TAB <list> TAB <lead> TAB <why>`, `Woke: ...` is `wake TAB <lead> TAB <who>`
(`party`, or the PCs the thread involves). `<list>` is as the line
gives it (`shared`, `dormant` or a PC's name), `<lead>` the thread's
bold lead or its whole text, and the evidence or why comes from the
night's notes (else "closed at the table" or "left behind at the
table"). A line ending `(hidden)` is a hidden thread the tool will not
touch: a hand edit after step 5b, its hidden markers kept. A row the
tool refuses (the thread already moved or reworded) comes out of the
block, and the report after 5b's write says so. Reconcile (step 6) closes and parks the rest. If the
notes don't show what the players enjoyed, ask the GM once. Whatever an older vault template copy says:
Skipped Prep lists every planned scene and clue that didn't fire,
with what the players still need; Pending Consequences are decisions
whose effects haven't landed; Advancement records what the sheet or
notes show, never awards.

### 5b. Write and report

Run `vw batch --wrapup "<wrap-up>" <file1> <file2> ...` (a dry run). The dry run catches
refusals and errors before anything is written; it is not a review,
so don't show it to the GM or wait for a yes. A refusal names every
block at fault: fix those blocks with a small edit to their file and
run again; never rewrite a whole file. Stop for the GM only on a
question that is theirs: a HINT row that needs a choice, records that
disagree where this skill says the GM picks, a detail a player owns.
Ask those together, edit the blocks they change, and go on. Blocks
the GM asked to hold back: `--skip N,M` now, `--only N,M` when ready.
When the dry run is clean, write at once: the same command with
`--write`, once. It writes every block or none, then runs the
frontmatter, relationships, pc-body and wrapup checks on the notes it
wrote.

Then report what went in, note by note: in full the recap and any
paused scene's snapshot; each PC's changed fields; a line for the
rest; any WARNING row and any player-facing section the template
lacks. A change the GM asks for then is a small second batch.

Fix every ERROR those checks print (a small second batch, or an edit
for frontmatter). With moments on, also run `gma moments <vault>
check "<wrap-up>"` and fix each moment it names. Then make step 4's
hand edits (edges, and sections the tool won't `--replace`) and run `gma vault-check <vault> relationships`
once, one `--file` per note edited by hand, and `frontmatter --folder
<dir>` per folder they are in. A pc-body WARNING about a missing or
untouched `## Stat Sheet`: `shared/pc-body-structure.md` § A sheet
kept somewhere else; when `pc-body` emits no Stat Sheet rows there is
nothing to ask, and never ask where a sheet is kept on a campaign
that does not publish sheets. A tone WARNING on a relationship
you wrote or changed: use the word the row names, or where it names
none the listed word that fits (`gma publish relationships words`
prints them). Leave any other tone WARNING to campaign-qa; never run
`gma tones` here. Don't re-read files to self-check.

A session played from the record (no Plan) is filed under the date
it was played (`Session 18 - 5 Dec 2026`). While its title is still
that date, propose one from what happened in the report after the write: a few words, in the manner of the campaign's
other session titles. On the GM's yes, after the write, rename the
index and each play record beside it (`- Play Notes`, `- Table Log`,
`- Export`) with `gma relink <vault> "<old path>" "<new name>"`, a
preview and then `--apply`, so every link follows; the steps below use
the new name. With no yes (a headless run) rename nothing: the report
gives the proposed title.

### 5c. What came out tonight

```bash
gma reveal-scan \
  <vault> "<index>" --also <path> --also <path>
```

The scan lists the notes this session touched that the site still
hides, with what each hides. Give one `--also` per note any row of
a batch's write names, outside the session's own folder, and per
note edited by hand after it. On a `# warning: --also` line, fix that path and run the
scan again. On "no publish list", skip this step silently;
on "could not ask the publish tool", tell the GM the reason and skip.
From the Play Notes, the Wrap-Up and the recap (and a Table Log's
`Unmasked this session` and `Handouts handed over`, and the people on its
`Log`'s `Shown:` lines, whom the GM put on the players' screen), propose
one list of what came out: people, places and things met or learned of; secrets
now known, by page, from the scan's hidden parts; clues found; props
handed over or shown; places visited. Never propose from the Plan or
a scene note (a paused scene's unplayed part stays hidden).
A `Shown:` name is only a candidate for that list: match it to its note by
name, and let the GM confirm it before it counts as revealed (the scan
reads the line as proof they were met, so `reveal --publish` accepts the
confirmed person). Nothing shown is marked revealed on its own.
A row marked `encountered` is one the party met: propose it even when it
says `publish: false` from prep; `reveal --publish` clears that flag. A row that says `pinned hidden`
(`keep_hidden: true`, the GM's own pin) is never proposed.
The GM picks all, some or none; nothing changes until they confirm.
Then rewrite (a small second batch, or an edit) any Narrative Recap,
Campaign Log or Timeline line this run wrote that states what they
kept hidden, so it says only what came
out (the truth can go in GM Notes `### Behind the Scenes`). Link each
picked prop's note (`[[Note]]`) from the recap line where it came up;
gma reveal writes its `revealed_in` itself. On none, skip the rest.

For each picked secret, edit that page so the fact is hidden nowhere
on it, in whatever way suits how it came out, and remove the spoiler
markers around what it released. Then run, with `<title>` from the
scan's first line, one `--publish` per note to publish and one
`--released` per secret, each `<path>` as the scan prints it:

```bash
gma reveal \
  <vault> --session "<title>" \
  --publish <path> --released "<path>=<what came out>"
```

When a disguised NPC (a scan row with `unmasked_name:`) was unmasked
at the table, offer the unmasking in the same list; on the GM's yes add
`--unmask <path>`, which makes the true name, face and `**Unmasked:**`
line the NPC's own and logs the old face. A `gm_aliases - <entry>` row
names each secret name taken out because it holds the true name: show
the GM each one, so they can check it was not a separate secret.

Show the dry-run rows as-is. Yes → re-run with `--write`; it
publishes, lifts `withheld` and logs the session. No, or an ERROR
row, puts back that page's edits and any recap link to it (or a later
publish shows it unhidden). Tell the GM the reason on any
ERROR row. Never publish a scene, Plan or session note.

### 6. Review (Reconcile)

Run `shared/reconcile.md`; on approval it promotes the session to
`reviewed` and the Wrap-Up to AUTHORITATIVE, and its step 6.1
(publish registration) runs without asking. If the GM defers, leave
status `wrap-up` (session-prep runs reconcile as a fallback), and
don't publish an unreviewed Wrap-Up silently. In a vault where step
6.1 applies, ask once: "Publish the Wrap-Up now, or after
reconcile?" Only on "now", run `gma publish manifest publish-played --config <site_dir>/vault.config.json --session "<index>" --include-unreviewed` (`<index>` relative
to the vault). It waives only the review check for this one session:
it still ticks the index only with a Wrap-Up that pairs with it and
will publish, on a current site pin. Report what it ticked; if it
lists the session as unclear, tell the GM its reason and tick nothing
else.

### 7. Pictures

Only if the version check printed `# pictures on:`, then once everything above is done and reported, follow "When no one asked" in `gma llms image` for the notes this session created and the session's big moments.

If it printed `# pictures ask:`, end the report with one question: this vault uses pictures but has no picture source saved, so who draws this session's pictures: codex, self or service? Draw nothing until the GM answers; then follow `gma llms image` as an asked-for run for the pictures above.

If it printed `# pictures off:` instead, end the report with one line, not a question: this session has no scene pictures because drawing without asking is off; say "draw them" for this session's pictures, or ask to turn drawing without asking on for every session. Draw nothing unless the GM then asks; on "draw them", follow `gma llms image` as an asked-for run (no `--unprompted`) for the same pictures as above: the session's big moments and the notes it created that have none.
