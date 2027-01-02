# PC Body Structure

Canonical body-heading hierarchy for PC entity files, the
`## Current Status` block spec, and the Story Companion Convention.
Templates in `shared/templates/pc-*.md` implement it per system;
any skill creating or updating a PC file follows the same skeleton.

```text
## Stat Sheet          — system-specific stats (always first body section)
## Background          — ### Backstory, ### Appearance, ### Personality
## [System Sections]   — varies by system (see per-system template)
## Equipment           — gear, possessions, wealth/encumbrance
## Current Status      — player-facing present-state snapshot (maintained by session-wrapup)
## Notes               — player-facing, protected, published
## GM Notes            — keeper-only, protected, excluded from publish
```

Under `## Background`, CoC keeps its investigator fields
(`**Personal Description:**`, `**Traits:**`, `**Ideology & Beliefs:**`,
`**Significant People:**`, `**Meaningful Locations:**`,
`**Treasured Possessions:**`) above `### Backstory`; the published
page shows Personal Description as Appearance and the rest as
Personality. A Background of prose alone (an older GURPS note) is
published as the backstory.

Templates may omit inapplicable sections (e.g., FitD crews
have no `## Equipment` — gear is handled through Quality).

A FitD crew (`sheet_kind: crew`, `templates/crew-fitd.md`) is a sheet,
not a character: it has no `## Current Status`, and no PC list or
roster counts it. Its body is `## Stat Sheet` (`**Crew Type:**`, the
Tier/Hold/Rep/Heat/Wanted/Coin table, `**Crew XP:** n / 8`),
`## Background`, `## Special Abilities`, `## Claims`, `## Cohorts`,
`## Crew Upgrades`, `## Faction Status`, `## Contacts`, optional
`## Prison Claims`, `## Notes`, `## GM Notes`. The shapes the sheets
read are in `docs/file-format-standards.md` §11.

`## Notes` and `## GM Notes` are both **protected sections** —
only the GM edits them directly; automated skills preserve their
content unchanged. Protected (edit-safety) and excluded-from-publish
(visibility) are independent: `## Notes` is protected *and
published*; `## GM Notes` is protected *and excluded*.

`## GM Notes` is the single heading for whole-section GM-only
content — Prep Checklist, World State, Source References,
tactical notes and the like nest under it as subsections, never
as a new top-level heading. The publish tool's section filter is
heading-level-aware, so anything under an excluded `## GM Notes`
stays excluded whatever its own name. For a single GM-only aside
inside public prose, use a standalone `<!-- gm-only -->` block on
its own lines. For content hidden only until revealed in play, use
`<!-- spoiler -->` instead; wrap-up step 5c releases it.

`## Current Status` is the inverse: a **skill-maintained**,
player-facing block holding the PC's **cumulative living state** —
the always-current answer to "where is this character now, and
what's still open for them." session-wrapup maintains it every
session (Step 3c). It is distinct from the `_Story.md` companion
(retrospective narrative) and the Wrap-Up's PC Carry-Forward (a
per-session delta that feeds this block).

It uses **stable labelled fields**, publishable and machine-readable;
an optional one-line prose lede may precede them (wrap-up keeps it
current with `vw status`, like the fields). Fields are omitted when empty:

```markdown
## Current Status

{optional one-line present-tense lede}

**Location:** {where the PC is now}
**Condition:** {wounds, SAN, conditions, phobias}
**Carrying:** {narratively-significant items/objects in hand — not the full Equipment list}
**Open threads:**
- {unresolved, forward-looking item}
**Knows (exclusive):** {secret/exclusive information this PC holds}
```

`Open threads` is the load-bearing field: this PC's own open questions
and obligations. It carries unresolved items forward across sessions and
gains items as they arise. It holds what is open now, not a log: each
item is the thread itself, never led by a session label or date
(`**Session 5:** ...`; `gma session-context` works out each one's
age), and `Knows` is one field, not one per session. Shared threads
live in the Campaign Overview's Open Threads. A resolved one is closed
by Reconcile, never just deleted. NPC-relationship shifts fold into
Open threads rather than a separate field.

System templates may add labelled fields; wrap-up preserves and
reconciles any labelled field it finds, not just the canonical five.
GURPS adds **Enc:** (current encumbrance level, e.g. `Light (1)`),
which the publish tool matches against the sheet's Encumbrance table.

The block **must** sit outside any `<!-- gm-only -->` or
`<!-- spoiler -->` fence (it publishes) and before the protected
`## Notes`/`## GM Notes` sections. The GM may also edit it directly;
the next wrap-up reconciles it either way. `gma vault-check <vault> pc-body`
(see `shared/vault-access.md`) checks placement and field shape.

## A sheet kept somewhere else

Some tables keep the character sheet outside the vault: D&D Beyond, a
PDF, paper. Such a PC has no `## Stat Sheet`, an empty one, or one
still holding the template's values, and its page publishes with a
Character Sheet tab that is empty or shows only defaults.

- `gma vault-check <vault> pc-body` reports these as a WARNING, in any system,
  along with a Stat Sheet that holds only a pointer or a "TBD", and
  one that is the template's but for a single line.
- The publish build names, in one line, every PC whose note gave the
  system's sheet no stats to place. A template left at its values
  renders a sheet of defaults, so only `pc-body` catches that case.

`sheet_source` in the PC's frontmatter settles it: a short note of
where the sheet is (`"D&D Beyond"`, `"PDF in the group drive"`,
`"paper, with the player"`). With it set, none of these warnings
fires. The publish tool does not put it on the page unless the PC
lists it in `display_meta`.
It is a line of text, quoted: a bare number, date or `true` is not a
note, and an unquoted colon in it breaks the file's frontmatter. The
publish tool is the one reader of the field; `pc-body` asks it.

When a skill creates or imports a PC and has no stats for it, or meets
this WARNING on a PC it just wrote, it asks the GM once, for all such
PCs together: are the stats coming, or is the sheet kept elsewhere, and
where? It writes each answer to `sheet_source` itself. If stats are
coming, it leaves the field empty and the warning stands until they
arrive.

`player_site.sheets.show` off is the campaign-wide answer: the site
publishes no character sheets, and `pc-body` emits no Stat Sheet rows and
asks about no `sheet_source`. `sheet_source` is the per-PC answer. With
sheets off a PC page publishes only the keep-list sections: Background,
Current Status, Notes, Relationships, Appearances and Further
Appearances; for CoC, Fellow
Investigators and Encounters with Strange Entities; for FitD, Friends &
Rivals and Long-Term Projects. `player_site.sheets.prose_sections` extends the
list; every other section, `## Stat Sheet` included, stays off the site.
A sheet is read from the note body only, never from frontmatter fields.

**Consumed by:** session-prep (Context Source, Threads, PC arc check),
the-midwife (new-chapter hooks), ttrpg-expert (arc/thread analysis),
campaign-qa (Current Status consistency check).

## One note per character

An NPC who becomes a PC ends with one note, the PC's. Create the PC
note with `gma vault-write <vault> entity-new --type pc --name "<PC>"
--from-npc "<NPC note>"` (preview, then `--write`; `--from-npc` lets the
PC keep the NPC's name), then run `gma vault-write <vault> npc-merge
"<NPC note>" "<PC note>"`, show the GM its plan and run it again with
`--write`. The NPC's fields, sections and links move into the PC note
word for word, and the NPC note goes to `_archive/` with `merged_into`.
A field the PC note has no place for (a `NOT-CARRIED` row in the plan)
stays only in that archived NPC note.

A PC who retires and goes on as an NPC keeps its PC note
(`status: retired`); no NPC note is made. Session wrap-up logs its later
appearances under `## Further Appearances` on that note: `vw log` sends a
retired PC's Campaign Log rows there, even on a note that has a
`## Campaign Log`, and makes the section when needed.

`gma vault-check <vault> npc-pairs` lists characters that still have
both notes; campaign-qa offers the merge.

## Story Companion Convention

Every PC entity `Characters/PCs/{Name}.md` may have a companion
story file `Characters/PCs/{Name}_Story.md`; `campaign-qa`
validates that every active PC has one. Frontmatter, naming and the
Appending command: `shared/character-story-format.md`.
