# gma plan-check

Use it after writing or editing a Session Plan, to check it against the plan rules, or with `--inventory` or `--state` to see which sections are filled. It needs the plan's path; it reads only.

It also warns about what the run sheet reads, each row saying what the sheet will lack. Fix them all in the draft; they check shape only, never story.

| Check | The plan has | The sheet will lack | Fix |
|---|---|---|---|
| `no-place` | a planned scene with no `**Place:**` line and no scene note with `locations:` | where it happens | `**Place:** [[Location]]` (words may follow the link: `[[Location]], the yard`), or plain words when no location note fits |
| `no-npcs-block` | a planned scene naming an NPC or creature in Entities, with no readable `**NPCs**` block | who is there | `**NPCs**` and a `- **[[Name]]:** wants ...` line for each person in the room; when nobody named is in the room, the warning stands |
| `hub-no-places` | a hub (`**Where they can go**`) with no place or pointer bullets | where the party can go | `- **[[Location]]:** ...`, `- **Plain name:** ...` or `- words — Scene N` |
| `hub-plain-bullet` | a hub with place or pointer bullets that also has a bullet that is neither a place nor a pointer | the sheet shows that line as a place | move a note for the GM to a plain line after a blank line below the block, or write it as a bold place (`- **Plain name:** ...`) |
| `hub-place-not-location` | a hub place bullet linking a note that is not a location | that place | link a location note, or write the name in words |
| `place-not-location` | a `**Place:**` line starting with a link to a note that is not a location | the place | link a location note, or write the place in words |
| `label-form` | a label with a parenthesis inside the bold, such as `**NPCs (who is here)**`, or a block label written as a bullet, such as `- **Treasure:**` (with or without words after it) | the part the label holds, or the whole block | `**NPCs**`, `**Treasure**` at the left margin |
| `if-table-unlabelled` | a table in a planned scene not under `**If the players...**` | its Do and Then rows | put it under that label |
| `table-gap` | a table whose header row comes straight under a text line, or a text line straight under a table's last row, with no blank line (any section, any table) | nothing: the sheet reads it, but Obsidian shows the table as plain text with pipes, or the line after it as one more row | put a blank line above the header row and below the last row |
| `foe-no-numbers` | a person a scene names whose note only names a stock creature, such as `Commoner (SRD)`, or a creature whose note has no stat block | their AC and HP | in a D&D vault, `gma stat-fill "<vault>" "<note>" --write`; elsewhere write the numbers into the note's `### Stats` |
| `contingency-foes` | a contingency that writes its fighters' numbers in its own lines (`HP 10, SAN 50`, `HP 11, Dodge 25%`) or points at someone else's (`stat the two as [[Mickey Dunne]]`, `use the [[Mickey Dunne]] block`), and names no NPC or creature under `**NPCs**` or `**Who:**` | every fight row when it fires | a note per kind of foe with a `### Stats` block, listed under `**NPCs**` with a count (`- **[[Name]] (2):** ...`) |

`label-form` also flags an older Plan's `**Complications (…)**`-style label as a warning, though `scene-labels` still accepts it.

The note checks (`no-npcs-block`, `hub-place-not-location`, `place-not-location`, `foe-no-numbers`, `contingency-foes`, and `no-place` for a scene note heading) read each note from the vault above the plan; with no vault they are skipped.

<!-- BEGIN GENERATED: gma plan-check -->
Session Plan conformance checks.

```text
gma plan-check <plan> [options]
```

| Argument | Value | Help |
|---|---|---|
| `<plan>` |  | the Session Plan's path |
| `--headless` |  | the plan was written with no GM present: apply the hard guard |
| `--gm-input` | `[PART ...]` | a run with no GM present (implies --headless) whose request supplied the spine, so skip the guard; or name the parts it settled (intent, scenes, spotlight; spaced or comma-separated) |
| `--inventory` |  | list the plan's sections instead of findings |
| `--state` |  | print the prep-state comment instead of findings |
| `--json` |  | print as JSON |

Example: `gma plan-check "<plan>" --inventory`
<!-- END GENERATED -->
