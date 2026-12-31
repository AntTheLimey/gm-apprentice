# File Format Standards — System Reference Files

Standards for all files under `skills/ttrpg-expert/systems/`.

---

## 1. Licence Notice

**One notice per system, not one per file.** Each system directory ships a
`NOTICE.md` with the licence notice for the files in it, which every install
carries with the skill. Reference files carry no attribution header or footer; the H1 is
the first line.

When you add a file that references copyrighted game content:

- Add it to that system's `NOTICE.md` if the system's notice records sources
  per file (Call of Cthulhu does: which files derive from BRP, which from
  Lovecraft's public-domain fiction, which are our own descriptions).
- Update `ATTRIBUTION.md` in the same commit with the source, licence and
  what was done to it. CI fails if a PR adds licensed files without it.
- GURPS content stays within names, point costs and short notes. CI benchmarks
  GURPS tables against the public GCS library (`scripts/license_check.py`).

Original-content-only files need nothing.

---

## 2. Priming Paragraph

Immediately after the H1, no blank line between them. 2–4 lines of prose.
States: what the file contains, when to use it (chargen / play / lookup),
and what is **not** here (point to other files). No headers or lists.

```text
# System Name -- Topic Reference

What this file covers. When to reach for it. What's not covered:
see other-file.md.
```

---

## 3. Overlay Priming (variant files)

Files in `variants/` subdirectories (e.g., `variants/regency/`)
must state in the priming paragraph: which base file this overlays,
that only differences are listed, and that unlisted base content
still applies.

```text
Regency (1811-1820) overlay for CoC 7e. Use alongside base
`../../skills.md`. Only differences listed here; all unlisted
base CoC skills remain available.
```

---

## 4. Compact Writing Rules

**One-line entries** for skills, traits, items:
```text
**Skill Name** (base%) — what it does. Key mechanic if any.
**Trait Name** [cost] — effect. Limitation if any.
```

**Tables** for lookup data with 3+ fields or 5+ rows.

**In vault content files that Obsidian formats** (PC sheets, session plans,
entity notes), **never put a `|` inside a table cell.** Both an aliased wikilink
(`[[Target|Alias]]`) and an escaped pipe (`\|`) break the table: the escape
renders correctly until Obsidian's formatter reflows the table, then parses the
escape as a real column boundary and splits the cell. Link by frontmatter alias
(`[[Hassan]]`), which Obsidian resolves to the file and displays cleanly with no
pipe; fall back to a plain `[[Filename]]` where no alias exists. (This governs
vault content, not repo docs rendered by GitHub — §8 below deliberately uses
`\|` to illustrate another file's parser columns, which is safe here.)

**No padding:** no "This section covers…" lead-ins, no flavour text,
no restatements of the header. Every sentence must carry mechanical
information.

**Mechanical precision:** exact values always — dice (`3d6`), thresholds
(`≤ half skill`), formulas (`Parry = Skill/2+3`), page refs (`B208`).

---

## 5. Cross-Reference Conventions

Do not duplicate content across files. Link instead.

| Situation | Format |
|-----------|--------|
| Within same system | `See combat-reference.md` |
| From variant to base | `See ../../skills.md` |
| To a shared ref | `See shared/entity-schema.md` |

Place cross-references in the priming paragraph or at the top of the
relevant section.

---

## 6. Attribution Footer

Removed. Reference files no longer end with a licence footer; the system's
`NOTICE.md` carries it (see section 1). Do not add one.

---

## 7. Copyright Boundaries

**Permitted:** skill and trait names, point costs, base percentages, stat
block formats, damage values, dice expressions, formulas, page references,
rule and procedure names, short mechanical notes (one line per item).

**Not permitted:** verbatim rulebook prose, flavour text, extended
descriptions reproducing book explanations, scenario or adventure content.

Original-content files (house rules, campaign notes) need no attribution.

---

## 8. CoC 7e investigator sheet — structure the publish tool reads

`tools/publish/lib/templates/coc/parse.js` renders CoC PC pages by
**parsing the markdown body tables** of the PC file. The shipped templates
(`skills/shared/templates/pc-coc-7e.md` and `pc-coc-7e-regency.md`) must
keep this structure exactly — the parser matches on section titles,
subsection titles, and the first column of each table. If you rename a
section or column, **you must update
`tools/publish/lib/templates/coc/parse.js`** in the same change, or the
field silently stops rendering.

Required body structure:

| Section | Subsection | Table columns / rows the parser reads |
|---------|-----------|----------------------------------------|
| `## Stat Sheet` | `### Characteristics` | `Characteristic \| Regular \| Half \| Fifth` (rows STR/CON/DEX/INT/SIZ/POW/APP/EDU) |
| | `### Derived` | `Attribute \| Max \| Current` (rows HP, MP, `Luck \| — \|`, Sanity) |
| | `### Reputation` (Regency only) | `Attribute \| Value` (rows `Starting Reputation`, `Current Reputation`, `Censure`) |
| | `### Combat` | `Attribute \| Value` (rows Move, Build, Damage Bonus, `Dodge (Regular)`, `Dodge (Half)`, `Dodge (Fifth)`) |
| | `### Status` | 5 checkbox items (Temporary Insanity, Indefinite Insanity, Major Wound, Unconscious, Dying) |
| `## Skills` | — | `Skill \| Base \| Regular \| Half \| Fifth` |
| `## Combat` | — | weapons: `Weapon \| Skill % \| Damage \| Attacks \| Range \| Ammo \| Malf` |
| `## Equipment` | — | Wealth: `Attribute \| Value` (rows `Spending Level`, `Cash`, `Assets`); plus the prose Record sections |

Notes:

- **Two sections are both titled Combat.** `### Combat` *inside* `## Stat
  Sheet` holds Move/Build/DB/Dodge; the top-level `## Combat` holds the
  weapons table. The parser scopes the stat one to the Stat Sheet section,
  so keep both titles as-is.
- **Skill names must match the builder's canonical names.** The merger
  (`coc/skills.js`) starts from a canonical skill list and appends any
  extra skills it finds on the sheet; it recomputes Half/Fifth from
  `Regular` and derives a "developed" flag from `Regular > Base`, so the
  `Base` column is advisory for canonical skills. Use full names
  (`Mechanical Repair`, `Electrical Repair`, `Operate Heavy Machinery`,
  `Language (Other)`) rather than abbreviations — an alias table exists only
  as a safety net for legacy hand-written sheets. Leave specialisation
  placeholders (`Art/Craft ()`, `Science ()`, `Survival ()`, `Pilot ()`)
  empty; the builder appends real specialisations and suppresses the bare
  parent.
- **Record prose sections** the page renders as narrative: Background,
  Injuries & Scars, Phobias & Manias, Encounters with Strange Entities,
  Arcane Tomes & Spells, Fellow Investigators, Current Status.

### Sheet crest (campaign-wide masthead image)

The optional investigator-sheet crest is a **campaign-level** setting, not a
per-PC frontmatter field. It is the setting `player_site.sheets.crest` (a
path or URL to the crest image; see [site settings](site-settings.md)); it
applies to every CoC PC page in the campaign. There is **no** per-PC `crest` frontmatter override —
that was deliberately deferred, so adding a crest needs no
schema-change-procedure and no entity-template change.

---

## 9. D&D 5e PC sheet — structure the publish tool reads

`tools/publish/lib/templates/dnd/` renders D&D PC pages by parsing the
markdown body of the PC file, as the CoC renderer does (`parse.js` reads
the note, `blocks/` draws one block each). The shipped template
(`skills/shared/templates/pc-dnd-5e-2024.md`) must keep this structure.
If you rename a section, subsection, column or first-column label,
update `dnd/parse.js` in the same change. Its tests build a PC from the
real template, so a mismatch fails the suite.

| Section | Subsection | What the renderer reads |
|---------|-----------|--------------------------|
| `## Stat Sheet` | `### Core` | `Attribute \| Value` (rows Level, XP, Proficiency Bonus, Heroic Inspiration) |
| | `### Ability Scores` | `Ability \| Score \| Modifier \| Save Proficiency \| Save` (rows STR/DEX/CON/INT/WIS/CHA) |
| | `### Combat` | `Attribute \| Value` (rows AC, Initiative, Speed, Size, `HP (Current)`, `HP (Max)`, `Temp HP`, `Hit Dice (Spent/Max)`, `Death Saves (S/F)`, Exhaustion, Conditions; optional rows `Fly Speed`, `Swim Speed`, `Climb Speed`, `Burrow Speed`, `Attacks per Action`, and any row whose label ends `Save DC`) |
| | `### Senses` | `Attribute \| Value` (rows Passive Perception, Passive Investigation, Passive Insight, then any special sense) |
| | `### Bonuses` | `Applies To \| Bonus \| Source` |
| | `### Defences` | the `**Resistances:**`, `**Immunities:**`, `**Vulnerabilities:**`, `**Condition Immunities:**`, `**Advantages:**` and `**Armour Class:**` lines |
| `## Background` | — | the `**Species:**`, `**Class/Subclass:**` and `**Background:**` lines, for the header. The class line carries levels: `Paladin 5 (Oath of Devotion)`, a multiclass joined by `/` |
| | `### Backstory`, `### Appearance`, `### Personality` | the player's text (`dnd_background.py`): prose under Backstory; Appearance prose, then one facts line `**Age:** … · **Height:** … · **Weight:** … · **Eyes:** … · **Hair:** … · **Skin:** … · **Faith:** …`; Personality bullets `- **Traits:** …`, Ideals, Bonds, Flaws. A `{placeholder}` or `—` is empty |
| `## Skills` | — | `Skill \| Ability \| Proficient \| Expertise \| Modifier`; `Proficient` is `Yes`, `No` or `Half` |
| `## Class Features`, `## Species Traits`, `## Feats` | — | each `Name \| Action \| Uses \| Used \| Recovers \| Summary` |
| `## Spellcasting` | — | `Attribute \| Value` (ability, attack modifier, save DC); a second casting class adds rows labelled with the class |
| | `### Spell Slots` | `Level \| Total \| Expended`; a warlock adds a row `Pact (3rd)`; a row with neither Total nor Expended is left out |
| | `### Spells` | `Spell \| Level \| Time \| Range \| Components \| Duration \| Hit / DC \| Tags \| Source \| Summary` (the nine columns without `Source` are still read) |
| `## Proficiencies` | — | shown as written (`**Armor Training:**`, `**Weapons:**`, `**Weapon Mastery:**`, `**Tools:**`, `**Languages:**`) |
| `## Equipment` | `### Weapons & Damage Cantrips` | `Name \| Atk Bonus / DC \| Damage & Type \| Notes`; this is the attack list |
| | `### Gear` | `Item \| Qty \| Weight \| Notes`, the weight of one in pounds (the three columns without `Weight` are still read) |
| | `### Carrying` | `Attribute \| Value` (rows Carried Weight, Carrying Capacity, `Drag / Lift / Push`, Encumbrance) |
| | `### Magic Items` | `Item \| Attuned \| Charges \| Used \| Recovers \| Notes` (the earlier `### Magic Item Attunement`, `Slot \| Item`, is still read) |
| | `### Coins` | `CP \| SP \| EP \| GP \| PP`, one row of numbers |
| `## Companions` | — | `Companion \| Kind \| AC \| HP \| Speed \| Notes`; optional, deleted when unused |

Vocabulary the page acts on:

- **Action**: `Action`, `Bonus Action` or `Reaction`, or blank for a
  passive feature. These group the Combat tab; any other word is shown
  as a tag and not grouped.
- **Uses / Used**: whole numbers. Ten or fewer are drawn as marks,
  more as `18 / 25`.
- **Recovers**: `Long Rest`, `Short Rest`, or
  `1 Short Rest, all Long Rest`, matched whatever their capitals. The
  live sheet's rest buttons act on these three. Anything else (`Dawn`)
  or a blank is shown and left to the player. Hit dice and spell slots
  have no Recovers cell: both return on a long rest, and a slot row
  whose level starts `Pact` returns on a short rest too.
- **Tags** (spells): comma-separated. `C` (concentration) and `R`
  (ritual) are recognised; the rest are shown (`Always prepared`).
- **Level** (spells): `Cantrip` or `1` to `9`; the page groups by it.
- **Source** (spells): blank for a class spell, otherwise the item, feat
  or species trait that grants it; shown as a tag. A cost in charges
  goes in Tags.
- **Hit / DC** (spells) and **Atk Bonus / DC** (attacks): a signed
  number is an attack roll and is labelled `Hit`; `DC 13 Wis` or
  anything else is shown as written with no label.
- **Proficient** (skills): `Yes`, `No` or `Half`. Half proficiency has
  its own mark. `Half` beside `Expertise: Yes` is not a state the sheet
  has, and the row is shown as written.
- **Bonuses**, read by `dnd_sheet.py` and only shown by the page.
  `Applies To`, comma-separated and case-insensitive: `Saves`,
  `Ability Checks` (every skill and Initiative), `Skills`, `Initiative`,
  one ability's save (`Wisdom Save`), a skill name,
  `Passive Perception` / `Passive Investigation` / `Passive Insight`,
  `Spell Attack`, `Spell Save DC`. `Bonus`: a signed whole number, an
  ability (its modifier, as it is), `PB`, or `Half PB` (rounded down).
- **Attuned** (magic items): `Yes`, `No` or blank. The block's caption
  counts the `Yes` rows against three. **Charges / Used / Recovers**
  work as a feature's Uses, Used and Recovers do.
- **Weight** (gear): a number with an optional `lb`, for one item; `—`
  for something weightless.
- **Carrying**: `Carried Weight`, `Carrying Capacity` and
  `Drag / Lift / Push` are a number with ` lb`; `Encumbrance` is
  `Within capacity` or `Over capacity (Speed 5 ft)`.

Notes:

- **The site does no sums.** Every modifier, save, passive score and DC
  is shown as the note has it, and a blank cell stays blank.
  `skills/shared/scripts/dnd_sheet.py` fills the derived cells:
  Proficiency Bonus, each ability's Modifier and Save, each skill's
  Modifier, the three passive scores, Initiative, Spell Attack Modifier
  and Spell Save DC, and the four `### Carrying` values when the note
  has that table. It maintains a cell that is blank or a bare number
  and keeps one that carries a reason, `+7 (GM boon)`. AC,
  HP, Speed, attack lines and slot totals are written by hand, or by
  the sync on a note with a `dndbeyond` field (below).
- **Rules checks.** The same tool then reports slips, and never writes
  for them. `WRONG`: class levels that do not add up to Level, hit dice
  that do not match the class levels, more than three attuned items (a
  `LOOK` when the class is outside the SRD), Expertise without
  proficiency, more spent than owned, current hit points above the
  maximum, a death-save count above 3, a score over 30.
  `LOOK`, against the SRD 5.2 table for the class and level: slot
  totals, a spell above the highest level the class prepares, more
  cantrips or prepared spells than allowed (the cantrip allowance
  includes the most a class option in the SRD can add), a score over 20,
  `HP (Max)` outside what the dice allow, the class's saving throws
  unmarked. A reason in brackets beside a number settles its `LOOK` for a
  score over 20 and `HP (Max)` only; the page reads a slot Total only as
  a bare number, so a slot total that is right is left as it is. A
  Warlock's `Pact (3rd)` row is held to the Warlock's own count and slot
  level. A spell whose `Source`
  is not blank, or whose Tags include `Always prepared`, is not counted
  against the class; in a note with no `Source` column, a Tags entry with
  a colon (`Item: Staff of Healing`) marks the source; a spell listed
  twice counts once. The saving-throws `LOOK` is settled by correcting
  the marks. `CANTCHECK`: a class outside the SRD, or a class line that
  cannot be read. When the class levels do not add up to Level, the slot,
  spell and hit point checks are skipped. `dnd_sheet.py --party VAULT`
  runs the checks on every PC and prints only findings, then one tally
  line; a sheet it cannot read appears as a `CANTCHECK` row, and a vault
  that is not D&D 5e (2024) gets one line saying nothing was checked.
- **What the tool adds in.** Each readable `### Bonuses` row is added
  to the cells it names, and the report says so
  (`+7 -> +9 (incl. +2 Ring of Protection)`). A passive score is ten
  plus the finished skill, so a skill's bonus carries into it, plus any
  bonus naming the passive. A row it cannot read is reported `KEPT`
  and adds nothing. A `Half` skill gets half the proficiency bonus,
  rounded down. Carried weight is Qty times Weight over the Gear rows
  (a blank Qty is one; a row with no readable weight counts nothing and
  is named in the report; a magic item's weight counts only when the
  item also has a Gear row) plus the coins at fifty to the pound;
  capacity and drag, lift or push are the Strength score times the
  SRD 5.2 Carrying Capacity table's factor for the Combat `Size` row
  (Medium when absent). A capacity with a reason
  (`300 lb (Powerful Build)`) is kept, and Encumbrance is measured
  against it. A note with no `### Carrying` table gets none added.
- **Nothing in a consumed section is dropped.** Stat Sheet, Skills,
  Class Features, Species Traits, Feats, Spellcasting, Proficiencies,
  Equipment and Companions leave the accordion list once the sheet renders
  (`isDndConsumedTitle` in `dnd/index.js` is the one matcher both sides
  use), so the renderer shows as written whatever it cannot place: an
  extra or repeated `###` subsection, a repeated `##` section, prose or
  a second table beside a parsed table, and any table row it could not
  read.
- **Tables are read by position, checked against the header.** A table
  whose leading header cells are not the ones above is shown whole as a
  table. So is any single row it cannot read: a Proficient, Expertise
  or Save Proficiency cell that is not a yes or no word, an ability row
  that is not one of the six, a Uses, Used or Charges cell that is not a whole
  number, a Used count with no Uses or Charges beside it, an Attuned
  cell that is not a yes or no word, a spell whose Level is
  not `Cantrip` or `1` to `9`, and a slot row whose Total is not a number
  or whose Expended exceeds it. A feature, spell, attack, gear, skill,
  magic item, companion or bonus source name may be a wikilink.
- **Where the optional Combat rows go.** The four extra speeds join
  the pinned strip's Speed tile, small beneath the number.
  `Attacks per Action` and each `Save DC` row are tiles at the top of
  the Combat tab's Attacks block. Any other row in `### Combat` is
  shown as a tile under the hit dice, with its label and value as
  written. A Recovers cell is shown whether or not Uses is filled in.
- **What goes where.** Bonuses are a block on the Sheet tab. Companions
  close the Combat tab. Carrying and Magic Items are on the Equipment
  tab; an item's charges are not grouped under an action on Combat.
- **A line that holds nothing is not shown.** A Defences line whose
  value is blank or a dash, a Carrying row with no value, and a
  Companions section left as the template has it add nothing to the
  page.
- **The pinned strip on a phone** (480px and below) is one row of five
  tiles; its chips are shown only when they have something to say (a
  condition, exhaustion above 0, Heroic Inspiration held).
  The Armour Class reason is left off the strip on a phone when a
  Defences `Armour Class` line says it again; any other reason stays.
- **The fill tool reads the first table under a heading.** A second
  table under the same heading (after a blank line) is not read, and
  the report says so in a `KEPT` row. Skill and ability names may be
  wikilinked or bold.
- **The layout before 1.10.33 is still read**, so a note nobody has
  converted keeps publishing with every line on the page. A
  four-column ability table (no `Save`) is placed with no save number.
  `Passive Perception` under Combat is placed with the senses. A
  `### Prepared Spells` list, prose under Class Features, Species
  Traits or Feats, and a prose Gear list are shown as written under
  their own headings; prose features are not grouped on the Combat
  tab. `dnd_sheet.py` fills the cells such a note has and adds no
  column.
- **Other equipment sections ride with Equipment.** A `## Inventory`,
  `## Gear`, `## Items`, `## Weapons` or `## Armor` section, and a
  frontmatter `equipment:` list, are shown as written in the Equipment
  tab after the sheet's own gear.
- **Background stays an accordion.** The header reads three lines from
  it (`Race` and `Classes` are accepted too); its prose is not on the
  sheet.
- The template's own `{list}` placeholders, its empty table rows and
  its "Omit this section" and "Delete this section" notes are not content, and a Spellcasting
  section with nothing filled in is left out, so a non-caster has no
  Spells tab. Braces an author wrote are kept.

### The `dndbeyond` field

A D&D PC note may carry `dndbeyond` in its frontmatter: a D&D Beyond
character link or a bare character id. `dnd_ddb.py` syncs the note from
it. An absent or empty field means the note is not synced. The vault
setting `vault.dndbeyond_sync` (`build` or `manual`) says when the
sync runs.

Sync owns the cells and rows D&D Beyond has a value for. The cells are
level, XP, scores, save and skill proficiency, size, Speed, the hit dice
maximum, the spellcasting ability and slot totals. The lines are those
of Background, Defences and Proficiencies. The rows are features,
feats, spells, gear, magic items, coins, attacks and the `### Bonuses`
rows that the character's items and features give. It also writes the
`### Backstory`, `### Appearance` and `### Personality` parts under
Background, frontmatter `gender` and `portrait` when blank. A story
part is rewritten only when the player changed it on D&D Beyond since
the last sync and the vault copy was not edited since. A part that a first
sync (or a sync with no memory) finds with text different from D&D
Beyond's, or that was edited after a sync, stays the GM's: a player
change to it is reported as a `CHECK` once for each new player version
and never written. It goes back to sync when it matches the player's
text: the words a reader sees are compared, so a hand copy counts even
without sync's escapes. `dnd_ddb.py --player-text` prints the player's text
for each background part the note does not match, `CHECK` this run or not
(indented, not a report row); pasted as shown, it hands the part back. `hook` is never written by sync.

- **A number with a reason in brackets is kept**: `15 (homebrew plate)`,
  `40 ft (boots of striding)`. A blank cell or a bare value is sync's.
- **Worked out by sync:** `AC`, `HP (Max)` and the attack lines, written
  only into a cell that is blank or a bare number. Where sync is unsure
  it writes nothing and reports a `CHECK` row.
- **Bonuses rows** are matched by `Applies To` and `Source` together,
  and `Bonus` is a bare signed number. A row with any other pair is the
  GM's. When a GM's row shares a `Source` with a synced one, sync
  reports a `CHECK`, because the fill would count both.
- **Names on the Defences and Proficiencies lines hold no comma.** D&D
  Beyond's `Crossbow, Light` is written `Light Crossbow`. Table rows
  keep D&D Beyond's spelling.
- A new row's `Summary` is left blank, and a `Summary` or `Notes` cell
  that holds text is never changed.

Sync remembers the names D&D Beyond gave at the last sync in
`_meta/dndbeyond/<character id>.json`, which is never published. It
also holds the bracketed values and the Armour Class line sync wrote, so
a later change to them is followed and not taken for the GM's reason. A
row is removed only when that file holds its name and D&D Beyond no
longer has it. A row added by hand needs no marker and stays, and so does a
second row with the same name as a synced one. With no memory file (a
first sync, a deleted file, a note outside a vault) nothing is removed,
and a sync with `--write` inside a vault builds the file again.

Sync never writes vault-owned state: `HP (Current)`, `Temp HP`, hit
dice spent, death saves, exhaustion, conditions, Heroic Inspiration,
any `Used` or `Expended` cell, a GM's own Bonuses row, Companions,
Current Status, Notes or GM Notes. `hook` and any free text outside
the background parts are the GM's.

### Cells the live sheet writes back

With live stats on, a player changes these values on the page, the site
saves them, and `gm-apprentice-publish flush` writes them into the note
(`tools/publish/lib/flush/dnd-writeback.js`). Only the cell changes: no
row or column is added, and a cell is written only when the value
differs.

| Cell | Where | Format |
|------|-------|--------|
| `HP (Current)` | `### Combat` | a whole number; a reason in brackets after it is kept (`31 (after the fall)`). Blank or a dash reads as the maximum |
| `Temp HP` | `### Combat` | a whole number, a reason kept; blank, a dash or `None` reads as 0 |
| `Hit Dice (Spent/Max)` | `### Combat`, each `Hit Dice` row | `s/m`; only `s` is written |
| `Death Saves (S/F)` | `### Combat` | `s/f`, each 0 to 3 |
| `Exhaustion` | `### Combat` | a whole number, 0 to 6, a reason kept; blank, a dash or `None` reads as 0 |
| `Conditions` | `### Combat` | names joined by `, `; `—` for none (`None`, `N/A`, `No` and a hyphen read as none too). A name is letters, digits, spaces, apostrophes, hyphens and round brackets, 1 to 60 characters |
| `Heroic Inspiration` | `### Core` | `Yes` or `No` |
| `Expended` | `### Spell Slots` | a whole number, no more than `Total`; blank reads as 0 |
| `Used` | `## Class Features`, `## Species Traits`, `## Feats`, `### Magic Items` | a whole number, no more than `Uses` or `Charges`; blank reads as 0 |

- **A cell the page could not read is not live and is never written.**
  The page shows it as written and never invents a maximum. A row the
  renderer leaves as written is one such case (see "Tables are read by
  position" above). The usual cell-level reasons:
  - `HP (Max)` not a whole number (a reason in brackets may follow), or
    `HP (Current)` holding text that is not a number: hit points are not
    live, and both cells stay as written. A blank `HP (Current)` is
    fine.
  - `Temp HP` or `Exhaustion` holding anything but a whole number (a
    reason may follow) or blank. Temporary hit points are also not live
    whenever hit points are not.
  - `Heroic Inspiration` not a yes or no word (blank reads as no).
  - `Conditions`: a name written as a link, in bold or italic, or with a
    character that is not a letter, a digit, a space, an apostrophe, a
    hyphen or a round bracket; a name over 60 characters; the same name
    twice; more than 20 names. Conditions are then not live: the page
    shows the cell as written and offers no conditions drawer, and
    `flush` never rewrites the cell.
  - Death saves not `s/f`, or either number over 3.
  - Hit dice not `s/m`, or `s` over `m`, or `m` of 0.
  - A slot row whose `Total` is not a whole number or is 0, whose
    `Expended` is not a whole number or blank, or is over `Total`.
  - A feature or magic item row whose `Uses`, `Charges` or `Used` is
    not a whole number or blank; a `Used` above 0 with no `Uses` or
    `Charges`; `Uses` or `Charges` of 0; `Used` over `Uses` or
    `Charges`.
  - A magic item row whose `Attuned` is not a yes or no word.
  - A link in the label or value of a `### Core` or `### Combat` row
    (a link inside a trailing reason is fine), or anywhere in a slot
    row.
- **Two rows with one name in a table cannot both be live.** The first
  row of the name owns it; a later row is shown as the note has it. If
  the page cannot read the first row, no row of that name is live. Give
  each row its own name; the build warns when two rows share one.
- **A row is matched by the name the page shows**, so a linked feature
  or item name works: `[[Target|Shown]]` by `Shown`, `[[Ilse_Varn]]` by
  its file name with underscores as spaces. Capitals do not matter.
- **Concentrating is never saved to the note**, and a rest never sets
  Heroic Inspiration.
- **A value with no cell to take it is skipped**, and `flush` names it
  (`not written, no cell in the note can hold: ...`). That covers a
  missing row and a row typed without its last cells; no cell is ever
  added. A value that is what a missing cell already means (0, no
  conditions, `No`) is not named. An old-layout note is written only
  where its cells exist.
- **A number is written through emphasis.** `**38**` becomes `**31**`.
- **A live value is changed on the PC's page (from any device), not in
  the note.** For 30 days after a player last saved, `flush` writes that
  saved value over the note's cell, but only a record saved since the
  last `flush` wrote one: a number typed into the cell afterwards stays
  until the player saves again. A device using the same session code shows the saved value;
  one with no session code or a different one shows the note. The maxima (`HP (Max)`, `Uses`, `Charges`,
  `Total`, the maximum half of hit dice) always come from the note, and
  a saved count above a new maximum is cut to it.

---

## 10. PF2e PC sheet — structure the publish tool reads

`tools/publish/lib/templates/pc-pf2e.js` renders PF2e PC pages from the
body of the PC file, on its own engine (`d20-sheet.js`, which D&D left
for §9's renderer), under the same rules as §9: positional tables
checked against their header, nothing in a consumed section dropped,
Background left as an accordion. The shipped template
(`skills/shared/templates/pc-pf2e.md`) must keep this structure; its
tests build a PC from the real template.

| Section | Subsection | What the renderer reads |
|---------|-----------|--------------------------|
| `## Stat Sheet` | `### Core` | `Attribute \| Value`; `Level` goes to the header, every other row becomes a tile |
| | `### Attributes` | `Attribute \| Modifier` (rows STR/DEX/CON/INT/WIS/CHA) |
| | `### Combat` | `Attribute \| Value`; `HP (Current)` (or a bare `HP`) and `HP (Max)` merge into one tile, every other row becomes a tile |
| `## Background` | — | the `**Class/Subclass:**`, `**Ancestry:**`, `**Heritage:**` and `**Background:**` lines, for the header |
| `## Skills` | — | `Skill \| Attribute \| Rank \| Modifier`; Rank is U/T/E/M/L or the word |
| `## Spellcasting` | — | `Attribute \| Value` (tradition, prepared / spontaneous, attack modifier, DC) |
| | `### Spell Slots` | `Rank \| Total \| Expended` |
| | `### Focus Spells` | the one-row table `Focus Points (Current/Max) \| value`; the rest is shown as written |
| | other subsections | shown as written |
| `## Proficiencies` | — | shown as written |

Consumed sections: Stat Sheet, Skills, Spellcasting, Proficiencies. The
template's own notes ("Remaster attributes are modifiers, not scores.",
the rank legend, "Omit this section…"), its `{…}` placeholder lines and
its unfilled `Lore ({topic})` row are not content.

---

## 11. FitD PC sheet — structure the publish tool reads

`tools/publish/lib/templates/fitd/pc.js` renders a Blades scoundrel's
page: `fitd/parse.js` reads the body of the PC file into the sheet's
state, and `js/fitd-sheet.js` draws the sheet (the same module the
browser redraws with). The playbook's lists (abilities, items, friends)
come from the tool's data, not the note. The same no-loss rule as §9
holds: what the sheet cannot place is shown under it, as written. The
shipped template (`skills/shared/templates/pc-fitd.md`) must keep this
structure; its tests build a PC from the real template.

| Section | Subsection | What the sheet reads |
|---------|-----------|--------------------------|
| `## Stat Sheet` | (top) | `**Playbook:**`, `**Alias:**` (also the page header's first fact), `**Crew:**` |
| | `### Action Ratings` | a bold attribute name (`**Insight**`) on its own line over each `Action \| Rating` table; a rating of 0 to 4 becomes dots |
| | `### Stress & Trauma` | `Attribute \| Value`; `Stress` as `n / max`, `Trauma` a list split on commas or semicolons |
| | `### Harm` | the `Level \| Slot 1 \| Slot 2` table and `**Healing:** n / 4` |
| | `### Armor Uses` | `Type \| Used` (Armor, Heavy, Special) with a yes or no word |
| | `### XP` | the four XP lines (see below) |
| `## Background` | — | Heritage, Background, Look, Vice/Purveyor for the sheet's Who block; `Choice — detail` splits when the choice is on the book's list, otherwise the whole value is the detail. The section stays on the page as before |
| `## Special Abilities` | — | the lines below; one naming no ability of the playbook is shown under the sheet |
| `## Friends & Rivals` | — | `NPC \| Relationship` (Friend or Rival); a name not on the playbook's list joins it |
| `## Long-Term Projects` | — | a clock per row (see below) |
| `## Stash & Coin` | — | `Coin` (0 to 4) and `Stash` (`n / 40`) |
| `## Equipment` | — | the `**Load:**` line is not kept (load is chosen each score); anything else is shown under the sheet |
| `## Notes` | — | the player's notes, as text in the sheet's Notes box |

Consumed sections: all of the above but Background. Current Status and
Background stay accordions; the page has no Equipment tab (the items
are on the sheet).

A crew note (below) gets the crew sheet instead: `fitd/crew-parse.js`
reads it, `js/fitd-crew-sheet.js` draws it, read-only on the static
page. It takes Stat Sheet, Background (Lair, Reputation, Hunting
Grounds, and a Cult's Deity and Features), Special Abilities, Claims, Cohorts, Crew Upgrades, Faction
Status, Contacts and Notes; Prison Claims stays an accordion. The sheet
shows the page title as the crew's name. A claim's Where column has no
place on the sheet, so a claim with one is marked on the map and its
row is also shown under the sheet. A cohort's Quality is not read (the
crew's tier sets it). A note naming no crew type the tool knows has no
sheet.

The players change the crew sheet at the table (`js/fitd-crew.js`): with
live stats on, every phone shares one record (`/api/crew`, KV key
`crew:<campaign>:<crew page slug>`), changed only with tonight's session
code; with live stats off, the sheet is saved in each browser. The page
carries the note's crew state as the record's seed (`#fitd-crew-data`),
so a hand edit of the note replaces the shared record on the next visit.

A player changes their own scoundrel sheet at the table (`js/fitd-live.js`),
advances included. It saves through the PC store every system's live sheet
uses (`/api/loadout`, then the browser, then the note; with live stats off,
the browser only). The note's state rides in `#fitd-live-data`. The sheet
also reads its crew's record, never writing it: the crew's full Mastery
opens the fourth dot and a full stress or trauma upgrade adds a box. A
scoundrel's own Mule (loads 5/7/8), Survivor (a stress box) and Vigorous
(a healing segment filled for good) count too, taken directly or through
Veteran. Load and the items in use are tonight's only.

The party page shows the crew strip (tier and hold, heat, wanted, coin of its
cap, rep of its turf-adjusted maximum, crew XP) and a card per scoundrel
(stress of its maximum, trauma, worst harm, healing, armour left, load, coin
and stash), as `js/fitd-party.js` draws them. The build writes the notes'
values; with live stats on the board repaints from each scoundrel's saved
state and the crew's record (read only) on its own poll, never while the page
is hidden. The crew is never a card.

### The note shapes (1.14.4)

The templates write these shapes, and the `fitd-sheets` update step
brings an older note to them, keeping what it cannot read as written
and reporting it.

**A scoundrel** (`skills/shared/templates/pc-fitd.md`):

| Where | Shape |
|-------|-------|
| `### Harm` | the Harm table, then `**Healing:** n / 4` (the healing clock) |
| `### XP` | `**Playbook XP:** n / 8`, then `**Insight XP:**`, `**Prowess XP:**`, `**Resolve XP:**`, each `n / 6` |
| `## Special Abilities` | one `**Name:** text` line each; a Veteran pick from another playbook is `**Name** (Veteran, Playbook): text`; a filled Veteran circle is its own `**Veteran:** …` line, kept as on paper |
| `## Long-Term Projects` | `Project \| Clock \| Progress`: Clock is the clock's size (`8`), Progress the segments filled; a row whose Clock is not a size shows as text |

**A crew** (`skills/shared/templates/crew-fitd.md`) is a `type: pc` note
with `sheet_kind: crew` in its frontmatter (absent: a character). That
field alone marks it (`lib/crew.js` `isCrew`, `vaultlib.is_crew`): no
list of PCs counts it, and its page still renders.

| Where | Shape |
|-------|-------|
| `## Stat Sheet` | `**Crew Type:**`, the `Attribute \| Value` table (Tier, Hold, Rep, Heat, Wanted Level, Coin; no Vaults row: the Vault is a lair upgrade), `**Crew XP:** n / 8` |
| `## Background` | `**Lair:**`, `**Reputation:**`, `**Hunting Grounds:**` (`Choice — detail`); a Cult's `**Deity:**` and `**Features:**` (two of the crew type's deity features, comma-separated; a word not on the list keeps the line under the sheet), left unfilled on other crew types |
| `## Special Abilities` | as a scoundrel's; a Veteran pick is `**Name** (Veteran, Crew type): text` |
| `## Claims` | `Claim \| Where`; a held turf square is `Turf n`, the turf squares numbered in reading order with the lair skipped |
| `## Crew Upgrades` | one list: `- Name`, or `- Name (n of m)` for one with several boxes; `- Lair: Secure (1 of 2)`, `- Quality: Tools`, `- Training: Insight`, `- Mastery (n of 4)` |
| `## Faction Status` | `Faction \| Status`, a status from -3 to +3 |
| `## Contacts` | `Contact \| Relationship`; `Favourite` marks the crew's favourite contact (the ▶ on the sheet) |
| `## Prison Claims` | optional, as written |

---

## 12. GURPS PC sheet — the weapon tables the to-hit calculator reads

The shipped template (`skills/shared/templates/pc-gurps-4e.md`) carries
two weapon tables. The calculator on the Combat tab reads them with the
Skills, Techniques, Equipment and Advantages tables; its tests build a PC
from the real template.

| Section | Header |
|---------|--------|
| `## Melee Weapons` | `Weapon \| Skill \| Damage \| Reach \| Parry \| Notes` |
| `## Ranged Weapons` | `Weapon \| Skill \| Damage \| Acc \| Range \| RoF \| Shots \| ST \| Bulk \| Rcl \| Notes` |

Columns are read by header name, so every column but Weapon and Skill is
optional and an older sheet without ST, Rcl or Notes still builds.

- **Notes:** a weapon's own bonuses, one per `;`, each a name and a signed
  number (`Weapon Bond +1; Balanced +1`). On a ranged row a sighting aid
  is written the same way, with `Acc` after the number when it counts
  only while aiming (`Scope +2 Acc; Laser sight +1`). A scope and a HUD
  link always need Aim; a laser sight, reflex sight, targeting program
  and silhouette program apply with or without Aim whatever the note
  says; a smartgun waits for Aim when marked `Acc`. A row's own bonuses
  are included in its Skill cell's level and are not added again.
- **Skill cell:** the skill and the weapon's level, `Skill-N`, `Skill N`,
  `Skill (N)` or `... = N`, with the row's own bonuses already in the
  level. A trailing prose bracket is ignored.
- **Character-wide aids:** an Equipment item or Advantage whose name
  starts with the aid name and a signed number (`Laser sight +1`), or a
  `;`-separated piece of its notes in that form. A bare mention in prose
  is not an aid. Mark a spare `backup`, `superseded` or `spare` and it starts unticked.
- **Techniques:** a technique's level is written without any one
  weapon's bonus, as the Skills table writes a skill.

---

## Quick Checklist

- [ ] Licensed content: system `NOTICE.md` and `ATTRIBUTION.md` updated; no per-file notice
- [ ] H1 + priming paragraph ≤ 4 lines, states scope and exclusions
- [ ] One-line format or tables — no prose padding
- [ ] All numbers exact (dice, %, formulas, page refs)
- [ ] Cross-references use correct relative paths
- [ ] No verbatim rulebook prose
