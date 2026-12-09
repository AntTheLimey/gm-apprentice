# gma vault-write

Use it to place text the apprentice wrote into the right vault note: wrap-ups, stories, session and chapter notes, scenes, props and plans. It needs the vault, a subcommand and usually the text on stdin; it previews unless `--write` is given.

<!-- BEGIN GENERATED: gma vault-write -->
Place text the apprentice wrote into vault notes.

```text
gma vault-write <vault> <command> ...
```

| Argument | Value | Help |
|---|---|---|
| `<vault>` |  | the vault folder |
| `<command>` | `wrapup-new`, `wrapup-add`, `wrapup-settle`, `story`, `npc-story`, `status`, `threads`, `log`, `timeline`, `session-new`, `play-notes-new`, `export-new`, `table-log-new`, `resolve`, `promote-plan`, `chapter-new`, `scene-new`, `scene-paused`, `scene-played`, `scene-package`, `prop-new`, `prop-hand`, `plan`, `npc-merge`, `entity-new`, `batch` |  |

Example: `gma vault-write "<vault>" wrapup-add "<wrap-up>" --write`
<!-- END GENERATED -->

<!-- BEGIN GENERATED: gma vault-write wrapup-new -->
create a session's Wrap-Up

```text
gma vault-write <vault> wrapup-new --session SESSION [options]
```

```text
Several writes at once: put this as a '=== wrapup-new ...' block in `gma vault-write <vault> batch FILE`.
```

| Argument | Value | Help |
|---|---|---|
| `--session` | `SESSION` | the session index: vault-relative, or its name |
| `--source` | `SOURCE` | text of the Source callout |
| `--write` |  | write it (default: preview) |
<!-- END GENERATED -->

<!-- BEGIN GENERATED: gma vault-write wrapup-add -->
place Wrap-Up sections (stdin)

```text
gma vault-write <vault> wrapup-add <wrapup> [options]
```

```text
stdin: markdown sections, each starting with a heading.
A ## section is player-facing and goes before GM Notes; a ###
or #### section goes under GM Notes, unless it is written
inside a ## section, where it stays and players see it.

Several writes at once: put this as a '=== wrapup-add ...' block in `gma vault-write <vault> batch FILE`.
```

| Argument | Value | Help |
|---|---|---|
| `<wrapup>` |  | the Wrap-Up: vault-relative, or its name |
| `--replace` |  | replace a section that already exists |
| `--append` |  | add the text to the end of a section that already exists |
| `--after` | `AFTER` | the heading a new section goes after |
| `--write` |  | write it (default: preview) |
<!-- END GENERATED -->

<!-- BEGIN GENERATED: gma vault-write wrapup-settle -->
tick Keeper Checklist items and strike answered questions (stdin rows)

```text
gma vault-write <vault> wrapup-settle <wrapup> [options]
```

```text
stdin: one tab-separated row per item: SECTION, LEAD, RULING.
SECTION is the title, any case, of the Wrap-Up's ### Keeper
Checklist or a ### heading starting Open Questions (the ones
the bundle leaves settled items out of; any other is
refused). LEAD names one top-level list item: its text
(bold markers and a leading [ ] dropped) starts with LEAD, or
its bold lead is LEAD. In Keeper Checklist the item becomes
'- [x] ~~item~~ — RULING'; under Open Questions
'~~item~~ — answered: RULING'. Nested lines stay. An item
already ticked or struck is refused.

Several writes at once: put this as a '=== wrapup-settle ...' block in `gma vault-write <vault> batch FILE`.
```

| Argument | Value | Help |
|---|---|---|
| `<wrapup>` |  | the Wrap-Up: vault-relative, or its name |
| `--write` |  | write it (default: preview) |
<!-- END GENERATED -->

<!-- BEGIN GENERATED: gma vault-write story -->
append story entries (stdin)

```text
gma vault-write <vault> story --wrapup WRAPUP [options]
```

```text
stdin: entries, each opened by a '# [[PC Name]]' line.
An entry may open with its own '## ' heading; otherwise it
gets '## Session N - Title'. An entry holds no # or ## after that.
--replace rewrites the session's entry instead of adding one.

Several writes at once: put this as a '=== story ...' block in `gma vault-write <vault> batch FILE`.
```

| Argument | Value | Help |
|---|---|---|
| `--wrapup` | `WRAPUP` | the wrap-up the entries come from |
| `--label` | `LABEL` | the entry heading's label |
| `--as-of` | `AS_OF` | asOfSession value |
| `--date` | `DATE` | lastUpdated value, YYYY-MM-DD |
| `--replace` |  | replace each PC's existing entry for this session (refused when there is none); other entries stay as they are, and the frontmatter but for --as-of and --date |
| `--write` |  | write it (default: preview) |
<!-- END GENERATED -->

<!-- BEGIN GENERATED: gma vault-write npc-story -->
add a storied NPC's passage for a session (stdin)

```text
gma vault-write <vault> npc-story --wrapup WRAPUP [options]
```

```text
stdin: entries, each opened by a '# [[NPC Name]]' line.
Each is added to that NPC's note as '### Session N: Title'
('### Chapter C Session N: Title' where another chapter has
a session N) at the end of '## Story' (made before
'## Related' when the note has none), or of the '## '
section --section names.
Refused: a hidden or gm-only section (passages are for
players), a place inside a block the site strips, a session
the section already has (--replace rewrites it), an NPC
with no voice, and a new passage while vault.voices is off.
Archived and QA copies are never the NPC. With no
--section, a HINT row names a section holding earlier
session passages.

Several writes at once: put this as a '=== npc-story ...' block in `gma vault-write <vault> batch FILE`.
```

| Argument | Value | Help |
|---|---|---|
| `--wrapup` | `WRAPUP` | the wrap-up the entries come from |
| `--section` | `HEADING` | the '## ' section to write under (default: Story) |
| `--as-of` | `AS_OF` | asOfSession value |
| `--date` | `DATE` | lastUpdated value, YYYY-MM-DD |
| `--replace` |  | replace the NPC's existing passage for this session in the section a new one would go to (refused when there is none); other passages stay as they are, and the frontmatter but for --as-of and --date |
| `--write` |  | write it (default: preview) |
<!-- END GENERATED -->

<!-- BEGIN GENERATED: gma vault-write status -->
rewrite a PC's Current Status fields (stdin)

```text
gma vault-write <vault> status <pc> [options]
```

```text
stdin: labelled fields, each opened by '**Label:** value' at
the margin; lines under it (an Open threads list) belong to it.
Each field sent replaces the one with that label in
## Current Status, in the note's own shape; a label the note
lacks is added after its last field. Plain lines before the
first field are the PC's new lede (one present-tense line),
replacing the old one. Fields not sent, the lede when none
is sent, subsections and asides are left alone. --show
prints the lede and fields as they stand, and reads no stdin.

Several writes at once: put this as a '=== status ...' block in `gma vault-write <vault> batch FILE`.
```

| Argument | Value | Help |
|---|---|---|
| `<pc>` |  | the PC note, vault-relative, or its name |
| `--show` |  | print the PC's Current Status lede and fields |
| `--write` |  | write it (default: preview) |
<!-- END GENERATED -->

<!-- BEGIN GENERATED: gma vault-write threads -->
add, move, close, rest, wake and hand threads (stdin rows)

```text
gma vault-write <vault> threads [options]
```

```text
stdin: one row per line, fields separated by TAB.
  add   shared  SINCE  WHO  TEXT   add to the Overview's Open Threads
  move  LEAD    SINCE  WHO         take LEAD off each named PC that
                                   has it, add it once to the shared
                                   list involving them all (already
                                   there word for word: the copies
                                   just go)
  close LIST    LEAD   EVIDENCE    LIST is 'shared', 'dormant' or a PC's
                                   note name; the thread leaves it and
                                   is recorded in the Wrap-Up's
                                   Resolved Threads. 'wrapup': the
                                   Wrap-Up lines on no list with that
                                   lead, recorded as one, in the
                                   newest words
  rest  LIST    LEAD   WHY  [WHO]  LIST is 'shared', 'wrapup' (lines
                                   on no list, as one; WHO, default
                                   party, only here) or a PC's note
                                   name; the thread leaves it for the
                                   Overview's Dormant Threads, with
                                   'dormant since Session N (WHY)', N
                                   the Wrap-Up's session. Waits for a
                                   site tool that hides that list
  wake  LEAD    WHO    [TEXT]      a dormant thread goes back to a
                                   list players read: one PC names
                                   their Open threads; several PCs or
                                   'party', the shared list. TEXT:
                                   how it reads there
  hand  FROM    LEAD   TO          take LEAD off PC FROM's Open threads
                                   and add it, unchanged, to PC TO's
                                   Open threads
SINCE is a session label, or - for none. WHO is PC note
names separated by commas, or 'party' (for move, every active
PC). Any ERROR row writes nothing.

Several writes at once: put this as a '=== threads ...' block in `gma vault-write <vault> batch FILE`.
```

| Argument | Value | Help |
|---|---|---|
| `--wrapup` | `WRAPUP` | the Wrap-Up that records closed threads (needed by close and rest rows): vault-relative, or its name |
| `--write` |  | write it (default: preview) |
<!-- END GENERATED -->

<!-- BEGIN GENERATED: gma vault-write log -->
add log lines to notes (stdin rows)

```text
gma vault-write <vault> log [options]
```

```text
stdin: one row per line, PATH<TAB>SECTION<TAB>LINE.
SECTION is 'Campaign Log' or 'GM Notes/Behind the Scenes';
a note with no Campaign Log but an Appearances or Encounters
section gets the row there (the row says 'resolved'); a
retired PC's go to Further Appearances, made if missing;
any section name is accepted. A section the note's template
keeps under GM Notes must be written as 'GM Notes/<Name>'
unless the note already has it as a public section.

Several writes at once: put this as a '=== log ...' block in `gma vault-write <vault> batch FILE`.
```

| Argument | Value | Help |
|---|---|---|
| `--write` |  | write it (default: preview) |
<!-- END GENERATED -->

<!-- BEGIN GENERATED: gma vault-write timeline -->
add timeline entries (stdin)

```text
gma vault-write <vault> timeline --under UNDER [options]
```

```text
stdin: entries exactly as they should read. A line at the
margin opens an entry; indented lines belong to it.

Several writes at once: put this as a '=== timeline ...' block in `gma vault-write <vault> batch FILE`.
```

| Argument | Value | Help |
|---|---|---|
| `--under` | `UNDER` | the heading to add under: its text names an existing heading at any level; a new heading takes its hashes ('### October 1923') |
| `--after` | `AFTER` | where a new heading goes (its text, or with its hashes) |
| `--file` | `FILE` | the timeline note (default _Campaign/Timeline.md) |
| `--write` |  | write it (default: preview) |
<!-- END GENERATED -->

<!-- BEGIN GENERATED: gma vault-write session-new -->
a cold session's index and Play Notes, or with --upcoming an unplayed session's index alone

```text
gma vault-write <vault> session-new --number NUMBER --title TITLE [options]
```

```text
Files both beside the previous session, from the session
template; the previous index's own keys come forward empty.
--export files a table-assistant export beside them as its
own <index> - Export note, whole and unedited, linked as
documents.export, and resolves its NPCs, Locations and
Items: EXACT, ALIAS, NEAR (candidates) or NONE, one row each.

Several writes at once: put this as a '=== session-new ...' block in `gma vault-write <vault> batch FILE`.
```

| Argument | Value | Help |
|---|---|---|
| `--number` | `NUMBER` | the session's number |
| `--title` | `TITLE` | the session's title |
| `--play-date` | `PLAY_DATE` | YYYY-MM-DD |
| `--chapter` | `CHAPTER` | the chapter, when the number alone does not say which |
| `--upcoming` |  | a session not yet played (prep): the index alone, status planned, no Play Notes |
| `--export` | `EXPORT` | the export file (any path) |
| `--created-by` | `session-play`, `vault-ingest`, `manual` | the skill filing it, stamped as created_by on the play records (default manual) |
| `--write` |  | write it (default: preview) |
<!-- END GENERATED -->

<!-- BEGIN GENERATED: gma vault-write play-notes-new -->
Play Notes beside a session index prep already filed

```text
gma vault-write <vault> play-notes-new --session SESSION [options]
```

```text
Files <index> - Play Notes beside the index and sets its
documents.play_notes and play_date (with --play-date); the
status and the Plan link stay (only wrap-up marks it played).
Refused when Play Notes anywhere name the session. --export
works as in session-new; export-new files an export alone.

Several writes at once: put this as a '=== play-notes-new ...' block in `gma vault-write <vault> batch FILE`.
```

| Argument | Value | Help |
|---|---|---|
| `--session` | `SESSION` | the session index: path or name |
| `--play-date` | `PLAY_DATE` | YYYY-MM-DD |
| `--export` | `EXPORT` | the export file (any path) |
| `--created-by` | `session-play`, `vault-ingest`, `manual` | the skill filing it, stamped as created_by on the play records (default manual) |
| `--write` |  | write it (default: preview) |
<!-- END GENERATED -->

<!-- BEGIN GENERATED: gma vault-write export-new -->
a table-assistant export beside a session index, as its own Export note

```text
gma vault-write <vault> export-new --session SESSION --export EXPORT [options]
```

```text
Files <index> - Export beside the index, the export whole and
unedited, and sets its documents.export and play_date (with
--play-date); the status stays (only wrap-up marks it played).
Play Notes there or not, it leaves them alone, so it runs
after session-play as well as before. Refused when an Export
already names the session. Resolves the export's names as
session-new does.

Several writes at once: put this as a '=== export-new ...' block in `gma vault-write <vault> batch FILE`.
```

| Argument | Value | Help |
|---|---|---|
| `--session` | `SESSION` | the session index: path or name |
| `--export` | `EXPORT` | the export file (any path) |
| `--created-by` | `session-play`, `vault-ingest`, `manual` | the skill filing it, stamped as created_by on the play records (default manual) |
| `--play-date` | `PLAY_DATE` | YYYY-MM-DD |
| `--write` |  | write it (default: preview) |
<!-- END GENERATED -->

<!-- BEGIN GENERATED: gma vault-write table-log-new -->
an empty Table Log beside a session index

```text
gma vault-write <vault> table-log-new --session SESSION [options]
```

```text
Files <index> - Table Log beside the index with its sections
empty (the vitals table's header row only), and sets its
documents.table_log and play_date (with --play-date); the
status stays (only wrap-up marks it played). The
other play records are left alone. Refused when a Table Log
already names the session.

Several writes at once: put this as a '=== table-log-new ...' block in `gma vault-write <vault> batch FILE`.
```

| Argument | Value | Help |
|---|---|---|
| `--session` | `SESSION` | the session index: path or name |
| `--created-by` | `run-sheet`, `manual` | who files it, stamped as created_by (default manual) |
| `--play-date` | `PLAY_DATE` | YYYY-MM-DD |
| `--write` |  | write it (default: preview) |
<!-- END GENERATED -->

<!-- BEGIN GENERATED: gma vault-write resolve -->
an export's names against the vault (read-only)

```text
gma vault-write <vault> resolve --export EXPORT
```

```text
The name rows session-new prints, for an export whose session is already filed; a §Prose NEAR row is a name the running text may misspell.
```

| Argument | Value | Help |
|---|---|---|
| `--export` | `EXPORT` | the export file (any path, or the Export note's path in the vault) |
<!-- END GENERATED -->

<!-- BEGIN GENERATED: gma vault-write promote-plan -->
file a Midwife draft as a vault plan

```text
gma vault-write <vault> promote-plan <draft> --to TO --plan-type PLAN_TYPE [options]
```

```text
Scaffolds from the plan template, copies the draft's body
exactly and runs the schema check. campaign is the vault's
own Campaign Overview. participants and locations are the
notes named with --participant and --location, then the
people, groups, creatures and places the body links to; a
name in the body's prose is never matched. --section
promotes one heading's section of a draft that holds
several plans.

Several writes at once: put this as a '=== promote-plan ...' block in `gma vault-write <vault> batch FILE`.
```

| Argument | Value | Help |
|---|---|---|
| `<draft>` |  | the draft, vault-relative |
| `--to` | `TO` | the plan, vault-relative |
| `--plan-type` | `PLAN_TYPE` | the plan's type, one word |
| `--chapter` | `CHAPTER` | default: the chapter folder of --to |
| `--leads-to` | `LEADS_TO` | a plan this one leads to (repeatable) |
| `--participant` | `PARTICIPANT` | an NPC, PC, faction or creature in the plan, by its note's name or alias (repeatable) |
| `--location` | `LOCATION` | a place in the plan, by its note's name or alias (repeatable) |
| `--date` | `DATE` | lastUpdated value, YYYY-MM-DD |
| `--section` | `SECTION` | copy this heading's section of the draft alone (its title, or the heading with its hashes): a draft that holds several plans |
| `--write` |  | write it (default: preview) |
<!-- END GENERATED -->

<!-- BEGIN GENERATED: gma vault-write chapter-new -->
file a new chapter note

```text
gma vault-write <vault> chapter-new --title TITLE [options]
```

```text
Creates Chapters/<title>/<title>.md from the chapter template. Refused when a chapter of that title exists.

Several writes at once: put this as a '=== chapter-new ...' block in `gma vault-write <vault> batch FILE`.
```

| Argument | Value | Help |
|---|---|---|
| `--title` | `TITLE` | the chapter's title |
| `--sort-order` | `SORT_ORDER` | default: one after the highest chapter |
| `--status` | `STATUS` | planned \| active \| complete (default planned) |
| `--write` |  | write it (default: preview) |
<!-- END GENERATED -->

<!-- BEGIN GENERATED: gma vault-write scene-new -->
file a new scene under its chapter

```text
gma vault-write <vault> scene-new --chapter CHAPTER --title TITLE [options]
```

```text
Creates <chapter folder>[/<folder>]/Scenes/<title>.md from the
scene template, or with --set-piece
Scenes/<title>/<title>.md. --chapter is the chapter note's
name, its title or its folder; none or several: refused.

Several writes at once: put this as a '=== scene-new ...' block in `gma vault-write <vault> batch FILE`.
```

| Argument | Value | Help |
|---|---|---|
| `--chapter` | `CHAPTER` | the chapter the scene belongs to |
| `--title` | `TITLE` | the scene's title |
| `--set-piece` |  | give the scene a folder of its own |
| `--step-name` |  | a note already has the title's name: use the first free '<title> - Scene', '<title> - Scene 2'... instead of refusing |
| `--folder` | `FOLDER` | a sub-folder of the chapter, e.g. Side_Adventures/The Audition |
| `--write` |  | write it (default: preview) |
<!-- END GENERATED -->

<!-- BEGIN GENERATED: gma vault-write scene-package -->
add a scene's package to its note

```text
gma vault-write <vault> scene-package --scene SCENE [options]
```

```text
Reads JSON on stdin: {locations, entities, maps, handouts,
backdrop, made_at, also_here, hidden, unhide, name} (names or
paths; also_here: with no note, added to the Situation line).
Adds the links the scene lacks as [[Stem]] (a picture as
[[file.png]], or [[Folder/file.png]] for one in a folder);
never removes, but unhide takes its people off hidden (with
--place, off the place's; one the scene hides goes in the
place's shown, so it stays hidden at the others). A list is
written in block form (items kept verbatim; a flow list or a
comment on its key is not kept). An existing backdrop is kept
unless --replace-backdrop. --no-picture (the Stage's "No
picture"; not with a backdrop in the JSON) sets the note's
no_picture: true and empties its backdrop; --picture-back ("Back
to the place") sets it false, only where it was true. A note
sharing its name with
another keeps its folder in the link ([[Folder/Name]]).
Refused, nothing written: a field it writes using a YAML
anchor or alias, or in a shape it cannot rewrite (a list as
>- or | text, one value, or over several lines), or a result
the run sheet's own reader (the publish tool's) cannot read or
reads with a value lost. name: the name shown, when it is not
the file name (set once). --place puts entities, hidden,
maps, handouts and backdrop in places["[[Place]]"] instead
of the top level.

Several writes at once: put this as a '=== scene-package ...' block in `gma vault-write <vault> batch FILE`.
```

| Argument | Value | Help |
|---|---|---|
| `--scene` | `SCENE` | the scene note's name, or its vault-relative path |
| `--place` | `PLACE` | a hub scene's place note |
| `--replace-backdrop` |  | set the backdrop even when the note has another (default: the one there is kept) |
| `--no-picture` |  | the Stage's "No picture": set no_picture: true and empty the backdrop; with --place, that place's |
| `--picture-back` |  | the Stage's "Back to the place": clear no_picture (with --place, that place's) |
| `--write` |  | write it (default: preview) |
<!-- END GENERATED -->

<!-- BEGIN GENERATED: gma vault-write scene-paused -->
write a paused scene's snapshot

```text
gma vault-write <vault> scene-paused --scene SCENE --session SESSION [options]
```

```text
Sets status to paused, adds the session to played_in once and
writes the snapshot on stdin as the scene's `## Paused`
section (replaced in place when there is one, else at the top
of the body). --new files a scene born at the table in the
session's chapter (or --chapter) as Scenes/<scene>.md.

Several writes at once: put this as a '=== scene-paused ...' block in `gma vault-write <vault> batch FILE`.
```

| Argument | Value | Help |
|---|---|---|
| `--scene` | `SCENE` | the scene note's name or path; with --new, its title |
| `--session` | `SESSION` | the session note's name |
| `--new` |  | create the scene note |
| `--chapter` | `CHAPTER` | with --new: the chapter (default: the session's) |
| `--folder` | `FOLDER` | with --new: a sub-folder of the chapter |
| `--write` |  | write it (default: preview) |
<!-- END GENERATED -->

<!-- BEGIN GENERATED: gma vault-write scene-played -->
mark a scene played or dropped

```text
gma vault-write <vault> scene-played --scene SCENE [options]
```

```text
Sets status to played or dropped; played adds the session to played_in once. No other field changes.

Several writes at once: put this as a '=== scene-played ...' block in `gma vault-write <vault> batch FILE`.
```

| Argument | Value | Help |
|---|---|---|
| `--scene` | `SCENE` | the scene note's name, or its vault-relative path when several share the name |
| `--session` | `SESSION` | the session note's name (not with --dropped) |
| `--dropped` |  | the scene will not be played; no session |
| `--write` |  | write it (default: preview) |
<!-- END GENERATED -->

<!-- BEGIN GENERATED: gma vault-write prop-new -->
file a new prop in its chapter's Props folder

```text
gma vault-write <vault> prop-new --chapter CHAPTER --title TITLE [options]
```

```text
Creates <chapter folder>[/<folder>]/Props/<title>.md from the
prop template. --style builds the page on the site; --file
names a hand-made page beside the note. --hand names the
writer's hand in _meta/prop-hands.json (a new one needs
--hand-font). --scene links the prop from that scene's
entities. The publish list is never touched.

Several writes at once: put this as a '=== prop-new ...' block in `gma vault-write <vault> batch FILE`.
```

| Argument | Value | Help |
|---|---|---|
| `--chapter` | `CHAPTER` | the chapter the prop belongs to |
| `--title` | `TITLE` | the prop's title |
| `--kind` | `KIND` | document \| object \| diagram \| supplied \| container (default document) |
| `--style` | `STYLE` | a site style, e.g. letter |
| `--file` | `FILE` | a hand-made page beside the note |
| `--hand` | `HAND` | the writer's hand id, e.g. sophia |
| `--hand-font` | `HAND_FONT` | a new hand's font family |
| `--hand-who` | `HAND_WHO` | a new hand's writer, in words |
| `--scene` | `SCENE` | the scene that hands it over |
| `--container` | `CONTAINER` | the container prop it sits in |
| `--folder` | `FOLDER` | a sub-folder of the chapter |
| `--write` |  | write it (default: preview) |
<!-- END GENERATED -->

<!-- BEGIN GENERATED: gma vault-write entity-new -->
create an entity note from its template (stdin)

```text
gma vault-write <vault> entity-new --type TYPE --name NAME [options]
```

```text
stdin: the note as you have it. An optional frontmatter block
with only the fields to set and `relationships:`, then the
body's sections. A ## section is the players'; every ###
section goes under ## GM Notes, inside the template's gm-only
fence, wherever it is written. A #### heading stays with its
section: inside a ## section the players see it, and a warning
says so, as it does for a ## the template lacks. Sections go
in the template's order and one left
out is left out. ## Related and ### Hidden Ties are written
from relationships (a gm_only tie is hidden): never send
them. gm_only is true or false; any other word is refused.
A tie whose type runs both ways is written bidirectional, and
parent_location and its part_of tie are kept as a pair (never
from a gm_only tie: the field is published). A tie
to a note that does not exist yet takes `target_type: <type>`
(not written) unless a later block of the same batch makes
that note. Every other relationship rule: gma vault-check
<vault> relationships --file <note>.
--type adventure-brief files the brief at
Adventures/NAME/NAME.md, named by `title`, with ## Open
Questions kept in the template's spoiler block.
--type pc files the PC at Characters/PCs/NAME.md from the
vault's system sheet (_Templates/pc-<system>.md, else the
plugin's; the generic sheet when the vault has no system).
Send what you have (player_name, Background, Current Status,
Notes); a ## section left out keeps the template's text, so
the sheet's tables are there to fill. Then, for a D&D sheet's
numbers: gma dnd-sheet <note>

Several writes at once: put this as a '=== entity-new ...' block in `gma vault-write <vault> batch FILE`.
```

| Argument | Value | Help |
|---|---|---|
| `--type` | `TYPE` | the note's type: adventure-brief, clue, creature, document, event, faction, heritage, item, location, npc, organization, pc |
| `--name` | `NAME` | the note's name: its file name |
| `--folder` | `FOLDER` | a sub-folder of the type's folder |
| `--date` | `DATE` | lastUpdated value, YYYY-MM-DD |
| `--from-npc` | `NPC` | --type pc only: the NPC note this character was, which the PC may share its name with; after the write, run npc-merge NPC PC |
| `--session` | `SESSION` | a note born at the table: the session, in the vault's asOfSession shape (9 or "Session 9"), for createdSession and asOfSession; an empty source becomes play |
| `--write` |  | write it (default: preview) |
<!-- END GENERATED -->

<!-- BEGIN GENERATED: gma vault-write prop-hand -->
add a writer's hand to _meta/prop-hands.json

```text
gma vault-write <vault> prop-hand --hand HAND --hand-font HAND_FONT [options]
```

```text
Adds a hand for props already filed (prop-new adds one for a
new prop). The same id with the same font is a skip; with a
different font, refused. It never touches a note or the
publish list.

Several writes at once: put this as a '=== prop-hand ...' block in `gma vault-write <vault> batch FILE`.
```

| Argument | Value | Help |
|---|---|---|
| `--hand` | `HAND` | the writer's hand id, e.g. sophia |
| `--hand-font` | `HAND_FONT` | the hand's font family |
| `--hand-who` | `HAND_WHO` | the hand's writer, in words |
| `--write` |  | write it (default: preview) |
<!-- END GENERATED -->

<!-- BEGIN GENERATED: gma vault-write plan -->
write a session's Plan and check it

```text
gma vault-write <vault> plan --number NUMBER [options]
```

```text
Writes the Plan on stdin beside session N's index, with the
template's frontmatter, sets the index to prepped with
documents.plan, and prints plan_check's rows, then the
Plan's read-aloud, clock and unresolved-link rows. No index yet:
--title (and --chapter) files one as upcoming. An existing
Plan is never overwritten: --section replaces each section
on stdin by level and title, and adds a missing ## where the
template has it. A --section write that drops a labelled
block a scene had prints DROPPED<TAB>scene<TAB>**label**
(a warning; the write still happens). A scene renamed in
place is named 'old (now new)'.

Several writes at once: put this as a '=== plan ...' block in `gma vault-write <vault> batch FILE`.
```

| Argument | Value | Help |
|---|---|---|
| `--number` | `NUMBER` | the session's number |
| `--chapter` | `CHAPTER` | the chapter, when the number alone does not say which |
| `--title` | `TITLE` | the session's title, to file its index when it has none |
| `--section` |  | replace or add sections of the existing Plan |
| `--headless` |  | check as a run with no GM (plan_check --headless) |
| `--gm-input` | `[PART ...]` | a run with no GM (implies --headless): the parts the request supplied (intent, scenes, spotlight, spaced or comma-separated; bare: all) |
| `--write` |  | write it (default: preview) |
<!-- END GENERATED -->

Use `npc-merge` when an NPC has become a PC and both notes exist (create
the PC first with `entity-new --type pc --from-npc "<NPC note>"`, which may
keep the NPC's name), or when `gma vault-check <vault> npc-pairs`
names a pair. It makes one note, word for word: the NPC's frontmatter unioned
or filled into the PC's, its Campaign Log in Appearances, its Related in
Relationships, its GM Notes and any section the site hides in GM Notes, and
every other section, in order, under `### Before They Were a PC` in
Background. Fences go with what they wrap; only the H1 title and template
placeholders are left behind. The NPC note moves to `_archive/` with
`merged_into`, and links that name it by path are rewritten to the PC. It is
not a batch command. Rows: `WOULD-MERGE`, `WOULD-SET`, `WOULD-FILL`,
`WOULD-ADD`, `NOT-CARRIED` (an NPC field the PC has no place for; kept in the
archived copy), `SKIP`, `WOULD-ARCHIVE`, `WOULD-RELINK`, `WOULD-REPUBLISH`,
`UNSURE`, `WARNING`, then a `#` total. Exit 0 done or a clean plan, 1
refused, 2 usage.

<!-- BEGIN GENERATED: gma vault-write npc-merge -->
merge an NPC note into its PC note

```text
gma vault-write <vault> npc-merge <npc> <pc> [options]
```

```text
Merges the NPC note into the PC note of the same character:
frontmatter unioned or filled, the NPC's sections placed
word for word in the PC's, the NPC note moved to _archive/
with merged_into, path-written links rewritten to the PC.
Both notes must exist. Not a batch command.
Exit: 0 done or a clean plan, 1 refused, 2 usage.
```

| Argument | Value | Help |
|---|---|---|
| `<npc>` |  | the NPC note: vault-relative, or its name |
| `<pc>` |  | the PC note: vault-relative, or its name |
| `--write` |  | write it (default: preview) |
<!-- END GENERATED -->

<!-- BEGIN GENERATED: gma vault-write batch -->
many writes, one plan, one commit

```text
gma vault-write <vault> batch <file> ... [options]
```

```text
Runs the blocks in FILE (several files: one batch, in order)
against one plan: each
'=== <command> <args>' line starts a block whose body is that
command's stdin. Commands: every writer here, plus
'stamp FILE... <stamp-entities options>', 'note-new PATH'
(body: the whole note), 'section NOTE HEADING
[--append|--replace]' (body: the text; --replace prints DROPPED
for a labelled block the old section had and the new lacks;
'section NOTE --lead'
writes the text above the note's first heading or hidden
block, a scene's Situation, Starts it and If-table),
'names [--wrapup
WRAPUP]' (rows 'export spelling<TAB>vault spelling': each is
replaced in every other block; --wrapup adds the Name
Conflicts table) and 'sheet PC-NOTE KEY=VALUE...' (no body:
the PC's vitals, hp=41 hit-dice=1/5, or an award, xp=+300,
into the Stat Sheet's own
cells by the publish tool's writers; a key with no row is a
WARNING; `gma publish sheet set --help` lists the keys). A body
line starting
'===' is written '\==='. Without --write: each block's rows,
nothing written. With --write: every chosen block, or none if
any is refused (all refusals listed), then the frontmatter,
relationships, pc-body and wrapup checks on what it wrote.
```

| Argument | Value | Help |
|---|---|---|
| `<file>` |  | the batch file(s), read in order as one batch; - for stdin |
| `--write` |  | write it (default: preview) |
| `--wrapup` | `WRAPUP` | this batch belongs to that Wrap-Up (a fix after the wrap-up, a small second batch): its notes are not logged as touched for the next night's prep |
| `--skip` | `N,M` | leave these blocks out, for later |
| `--only` | `N,M` | write only these blocks |
<!-- END GENERATED -->

A wrap-up's writes go in one batch: a few numbered files, each written once, read in order; one dry run shows the GM everything, one `--write` places it all. A refusal or a "no" leaves the file as it was: edit the blocks named and run it again, or `--skip` them for later.
