# Attribution and Licensing

## Where the notices live

Each system directory under `skills/ttrpg-expert/systems/` ships one
`NOTICE.md` with the licence notice for the files in it. An install
through `npx skills` copies the skill's folder with it, and not this
document. The individual reference
files carry no notice of their own.

CC-BY 3.0 (section 4(b)) asks for attribution "reasonable to the medium
or means" being used, and the ORC License asks for notices in a
"reasonable manner based on the medium, means, and context" without
specifying where they appear. Neither text says the notice must repeat
on every file, so one per system is used, which also avoids repeating
the same text in every file that is read.

`scripts/attribution_check.py` runs in CI and fails if a system has no
`NOTICE.md`, or if the notice lacks its required text. The Call of Cthulhu notice also records, file by file,
which files derive from BRP, which from Lovecraft's public-domain
fiction, and which are our own descriptions of mechanics.

## Open Game Content

### Dungeons & Dragons System Reference Document 5.1

This work includes material from the System Reference Document
5.1 ("SRD 5.1") by Wizards of the Coast LLC, available at
https://dnd.wizards.com/resources/systems-reference-document. The
SRD 5.1 is licensed under the Creative Commons Attribution 4.0
International License, available at
https://creativecommons.org/licenses/by/4.0/legalcode.

Content derived from the SRD 5.1 is limited to a few item, weapon and
feature names (such as `Rope, Hempen` and `Crossbow, Light`) used in the
D&D Beyond sync tests and comments, where D&D Beyond still spells them
that way.

### Dungeons & Dragons System Reference Document 5.2.1

This work includes material from the System Reference Document
5.2.1 ("SRD 5.2.1") by Wizards of the Coast LLC, available at
https://www.dndbeyond.com/srd. The SRD 5.2.1 is licensed under
the Creative Commons Attribution 4.0 International License,
available at
https://creativecommons.org/licenses/by/4.0/legalcode.

Content derived from the SRD 5.2.1 includes: spell indexes and
full spell text (`spells.md` and `spells-*.md` in
`skills/ttrpg-expert/systems/dnd-5e-2024/`, regenerated from the SRD
transcription by `scripts/srd-spells.py`), magic item indexes and descriptions,
and full monster stat blocks (ability scores, attacks, damage dice, save
DCs, traits, legendary actions) for 235 creatures, and the same
compact blocks for 94 animals. Their Initiative, size and Speed
figures, and three spell save DCs, come from the official PDF
(`scripts/srd521-figures.json`, names and figures only).
`gma stat-fill` writes those creatures' condensed SRD blocks into the
GM's own notes.

The D&D rules glossary (`rules-glossary-*.md` in the same folder) is the
SRD 5.2.1 Rules Glossary's definitions, regenerated from the SRD
transcription by `scripts/srd-glossary.py`. The ten Sorcerer Metamagic
options in `classes.md` are the SRD 5.2.1 text.

The publish tool's D&D test fixtures
(`tools/publish/test/fixtures/with-dnd-pc/`) are seven original
characters (Brannoch Vale, Ilse Varn, Oriel Thackeray, Tamsin Reed,
Dov Ashgrove, Perrin Lowe, and Ilse Varn in the layout before
1.10.33), with one creature note (the Otherworldly Steed that Find
Steed calls) and one item note (a Wand of Magic Missiles) for their
links. They use SRD 5.2 names and numbers only (class, subclass,
species, background, feat, spell, skill, equipment and magic item
names; ability scores, proficiency, spell levels, ranges, durations,
hit dice, item weights, item charges and the steed's armour class,
hit points and speed), CC-BY 4.0. Every summary line is written in
our own words; no rules text is copied. The derived numbers,
carried weights and carrying capacities were filled in by
`dnd_sheet.py`, whose carrying factors are the SRD 5.2 Carrying
Capacity table's.

The run sheet reader's test fixtures
(`tools/publish/test/fixtures/run-sheet/`) are original notes whose
stat blocks use SRD 5.2 creature names and stat numbers only (the
Young White Dragon, Ice Mephit and Priest), CC-BY 4.0; no rules text
is copied.

`skills/shared/scripts/dnd_tables.py` holds numbers from the D&D 5.2
SRD (CC-BY 4.0) for the rules checks: each class's hit die, saving
throws, cantrips and prepared spells by level, the spell slot table, the
Warlock's pact slots, the Warlock levels at which a spell of level 6 to 9
is gained, the most cantrips a class option adds, and the level-20 ability
score caps of the Barbarian and Monk. Numbers only; no rules text is
copied. `shared` can install as a skill of its own without this document,
so `skills/shared/NOTICE.md` carries the SRD 5.2.1 notice for this file and
the SJG notice for `skills/shared/scripts/gurps_calc.py`.

The Python tools' D&D test characters (`tests/fixtures/dnd-pcs/*.md`)
are built from SRD 5.2 names and numbers only (CC-BY 4.0), with no
rules text. `tests/dnd_builder.py` and the D&D rules tests are built the
same way, with invented names for anything meant to be outside the SRD.

### Blades in the Dark / Forged in the Dark

This work is based on Blades in the Dark (found at
https://www.bladesinthedark.com/), product of One Seven Design,
developed and authored by John Harper, and licensed for our use
under the Creative Commons Attribution 3.0 Unported license
(https://creativecommons.org/licenses/by/3.0/).

Content derived from the SRD includes: action ratings and
resolution, position and effect, resistance and armor,
consequences and harm, stress and trauma, downtime activities,
faction mechanics (status, tier, development, faction turn),
crew advancement, playbook and crew-type frameworks, gathering
information, cohort rules, entanglements, ritual crafting, and
score procedures. All content is paraphrased; setting IP
(Doskvol, named factions, named NPCs) is excluded from
distributed files.

The `skills/ttrpg-expert/systems/fitd/` directory ships a
`NOTICE.md` carrying the attribution line above, with both URIs. An
install can ship those files without this document, and CC-BY 3.0 asks
for attribution "reasonable to the medium or means", so the notice
travels with the directory. (The gitignored `personal/` working
copies are excluded from the repo, so no install carries them.)

The publish tool's FitD sheet tests
(`tools/publish/test/helpers/pc-template.js`) fill the PC template
with an original scoundrel that uses a playbook name, a special
ability name and trauma names from the SRD, a one-line paraphrase of
that ability, and no setting names.

### Basic Roleplaying Universal Game Engine

This work includes material from Basic Roleplaying: Universal
Game Engine, available under the ORC License held in the
Library of Congress at TX-307-067 and available online at
https://www.chaosium.com/orclicense. Basic Roleplaying is
Copyright Chaosium Inc.

### Pathfinder Second Edition (Remaster)

This work includes Licensed Material used under the ORC License.

**ORC Notice.** This product is licensed under the ORC License
held in the Library of Congress at TX 9-307-067 and available
online at various locations including https://paizo.com/orclicense
and https://azoralaw.com/orclicense. All warranties are disclaimed
as set forth therein.

**Attribution.** The PF2e files under
`skills/ttrpg-expert/systems/pf2e/` are based on Licensed
Material from Pathfinder Player Core, Pathfinder Player Core 2,
Pathfinder GM Core, Pathfinder Monster Core, and Pathfinder
Monster Core 2 © Paizo Inc., whose rules text is Licensed
Material as declared in each work's own ORC notice (see each
book's notice for its complete attribution chain). All
descriptive text is paraphrased into original summaries;
Reserved Material — including Paizo's setting, characters, and
trade dress beyond what each notice licenses — is not knowingly
included. Content was sourced via an ORC-filtered extraction of
the Foundry VTT pf2e system data and the PF2SRD (ORC)
compilation. This is free, non-commercial material, not
published, endorsed, or specifically approved by Paizo Inc.

The publish tool's PF2e sheet tests
(`tools/publish/test/helpers/pc-template.js`) fill the PC template
with an original character that uses names only (class, order,
ancestry, heritage, background, spell and skill names found in the
ORC dataset), with no rules text and no Reserved Material.

## GURPS

GURPS is a trademark of Steve Jackson Games, and its rules
and art are copyrighted by Steve Jackson Games. All rights
are reserved by Steve Jackson Games. This game aid is the
original creation of AntTheLimey and is released for free
distribution, and not for resale, under the permissions
granted in the
[Steve Jackson Games Online Policy](https://www.sjgames.com/general/online_policy.html).

The GURPS skill files in this project contain trait names,
point costs, page references, and short mechanical notes as
permitted by the SJG Online Policy. Content is curated from
the GURPS Basic Set (Characters and Campaigns) and GURPS
Martial Arts (perk names and page references only), and
organized into topic-based reference files and archetype
chargen kits.
See `skills/ttrpg-expert/systems/gurps-4e/sources.md` for
book coverage status. The `skills/ttrpg-expert/systems/gurps-4e/`
directory ships a `NOTICE.md` carrying the notice above. (The
gitignored `personal/` working copies are excluded from the repo, so no
install carries them.)

**GURPS rules charts in `skills/ttrpg-expert/systems/gurps-4e/`**
Source: *GURPS Basic Set 4th Edition* (Steve Jackson Games), except
where noted.
License: SJG Online Policy
(https://www.sjgames.com/general/online_policy.html).
Transformation: compact markdown tables of values and short notes; the
surrounding explanation is original wording. Item tables (weapons, armor,
gear, skills, spells, traits, modifiers) are benchmarked in CI against
the columns and note lengths of the public GCS master library
(`scripts/license_check.py`). The rules charts below have no GCS
equivalent and are recorded here instead. Page numbers come from the
GURPS rules index and were not checked against a physical copy; where
two pages are given, the first is the chart and the second is where it
is discussed.

- Damage by ST, thrust and swing — `mechanics.md`, "Damage Table":
  B16.
- Attribute and characteristic costs — `mechanics.md`,
  `character-generation.md`: B14–B16.
- Skill cost by difficulty and level — `mechanics.md`, "Skills": B170.
- Active defenses — `mechanics.md`, `combat.md`,
  `character-sheet.md`: B373; quick reference B556.
- Combat maneuvers — `combat.md`, `session-procedures.md`: B363.
- Sideslip and Slip — `combat.md`: *GURPS Martial Arts* MA123.
- Hit locations, one row each, with name, penalty and page only — `combat.md`:
  B552, discussed at B398-B399, with *GURPS
  Martial Arts*'s extended locations (MA137); generated from
  `tools/publish/lib/templates/gurps/hit-locations.js`.
- Damage types and abbreviations — `combat.md`: B268.
- Size, speed and range modifiers — `combat.md`: B550.
- Encumbrance levels and Basic Lift — `equipment-armor.md`,
  `chargen-kit-combat.md`, `chargen-kit-outdoor.md`,
  `character-sheet.md`: B17.
- Hiking and daily march — `chargen-kit-outdoor.md`: B351.
- Reaction table and modifiers — `social-rules.md`,
  `chargen-kit-social.md`: B559–B561.
- Self-control numbers and frequency of appearance — `social-rules.md`,
  `character-generation.md`: B120.
- Reputation and recognition — `social-rules.md`: B27.
- Language comprehension — `chargen-kit-social.md`: B24.
- Starting wealth by tech level — `character-generation.md`: B27.
- Character point totals by power level — `character-generation.md`:
  B487.
- Mana levels — `magic-rules.md`, `chargen-kit-magic.md`: B235.
- Energy cost reduction at high skill — `chargen-kit-magic.md`: B238.
- Power source modifiers, talents, anti-powers and psionic abilities —
  `powers-rules.md`, `chargen-kit-powers.md`: sourced from the GURPS
  Powers line; page numbers are not recorded in the files.

**`tests/shared-cases/gurps-calc.json`**
Source: `skills/shared/scripts/gurps_calc.py` in this repository, which
follows *GURPS Basic Set 4th Edition* (Steve Jackson Games).
License: SJG Online Policy
(https://www.sjgames.com/general/online_policy.html).
Transformation: the encumbrance level names and multipliers and the nine
skills that encumbrance penalises are copied from `gurps_calc.py`; the
case inputs and results are our own arithmetic. Names and numbers only.

**`tools/publish/lib/templates/gurps/blocks/reference.js`**
Source: *GURPS Basic Set 4th Edition* and *GURPS Martial Arts* (Steve Jackson Games).
Tables reproduced: Humanoid Hit Location (p. B552, with the extended
locations' names and penalties from p. MA137) and
Size & Speed/Range (p. B550).
License: SJG Online Policy
(https://www.sjgames.com/general/online_policy.html).
Transformation: reproduced as an optional collapsible
reference appendix with citation, displayed only when the
user expands the details element.

**`tools/publish/lib/templates/gurps/blocks/tohit-rules.js`, `tools/publish/lib/templates/gurps/tohit-data.js`**
Source: *GURPS Basic Set 4th Edition*, *GURPS Martial Arts* and
*GURPS High-Tech* (Steve Jackson Games).
License: SJG Online Policy
(https://www.sjgames.com/general/online_policy.html).
Transformation: modifier names and numbers used in a sum, each
with its page reference in a code comment. Names and numbers only.

**`tools/publish/lib/templates/gurps/hit-locations.js`** (the one hit-location table: each location's penalty, B552 roll, wounding multipliers by damage type, extra DR, crippling, knockdown modifiers and a short note; Martial Arts's extended locations: ear, nose, jaw, spine, veins and arteries, joints; chinks in armour)
Source: *GURPS Basic Set 4th Edition* and *GURPS Martial Arts* (Steve Jackson Games).
License: SJG Online Policy
(https://www.sjgames.com/general/online_policy.html).
Transformation: names and numbers used in a sum, with short notes, each
with its page reference (B398, B400, B420, B552, MA137). The generated
`combat.md` table keeps one row a location (name, penalty, page); the
rest stays in code. Names and numbers only.

**`tools/publish/lib/run-sheet/systems/gurps.js`, `tools/publish/lib/run-sheet/web/gurps-math.js`** (the run sheet's fight figures, and the sums the page works from them: turn order, marks, Tired, FP, the wounding table, the consequences of a hit and a turn: shock, major wound, knockdown, death checks; the active defences: Dodge from Basic Speed, posture, stunned, reeling and tired, retreat, repeat parry, one Block a turn, the manoeuvres' limits, the manoeuvre names and the Aim and Evaluate counts)
Source: *GURPS Basic Set 4th Edition* (Steve Jackson Games).
License: SJG Online Policy
(https://www.sjgames.com/general/online_policy.html).
Transformation: names and numbers used in a sum, each with its
page reference in a code comment. Names and numbers only.

**`tools/publish/lib/run-sheet/systems/coc.js`, `tools/publish/lib/run-sheet/web/coc-math.js`** (the run sheet's fight figures: DEX order, firearm bonus, pool limits; melee: dodge or fight back, comparing levels and their ties, the outnumbered and Prone bonus dice, the dice cap; damage: the damage bonus in full, half or none, armour, the Extreme hit's maximum and impaling roll; a hit's card: the Major Wound, Dying and its CON rolls, death over max HP, Unconscious, stabilising; the SAN loss's INT roll and the bout's rounds; a shot: the range's difficulty, the firearm bonus and penalty dice, aiming, the dive for cover, malfunction, a weapon line's slow reload)
BRP combat foundation: *Basic Roleplaying: Universal Game Engine*,
ORC License (see above). CoC 7e adaptation (fight back, comparing
success levels, bonus and penalty dice, the outnumbered die, the Prone
die, the damage bonus by weapon kind, the Extreme hit's damage and
impales, the Major Wound and Dying, the INT roll after a large SAN
loss and its bout of madness, firearm modifiers, the dive for cover,
malfunction): our own descriptions of uncopyrightable game mechanics,
with *Keeper Rulebook* page references in code comments. Not Chaosium
text. Regency figures from *Regency Cthulhu* (Chaosium, 2022) p187,
names and numbers only, with the page reference in a code comment:
the code holds that flintlocks, the blunderbuss and the musket never
impale, and that a Regency gun with no malfunction number in its
note has 95 (the double-barreled pistol 90); a number the GM's line
gives wins. One shot per 4 rounds and the blunderbuss's damage by
range are read from the GM's own weapon lines. From the *Keeper
Rulebook*: a malfunction hint at a kept 95 when no number is known.

**`tools/publish/lib/dice/index.js`** (the run sheet's dice: 3d6 and d100 against a target, damage dice)
GURPS: *GURPS Basic Set 4th Edition* (Steve Jackson Games).
License: SJG Online Policy
(https://www.sjgames.com/general/online_policy.html).
Transformation: the critical ranges and the damage floor are numbers
in a sum, each with its page reference in a code comment. Numbers only.
CoC: BRP foundation, *Basic Roleplaying: Universal Game Engine*, ORC
License (see above). CoC 7e adaptation (difficulty levels, bonus and
penalty dice, the fumble range): our own descriptions of
uncopyrightable game mechanics, with *Keeper Rulebook* page references
in code comments. Not Chaosium text.

## D&D Beyond

D&D Beyond is a service of Wizards of the Coast LLC. This project is
not affiliated with it and redistributes nothing from it.

`skills/shared/scripts/dnd_ddb.py` reads a public character at the
user's request and writes names, numbers and short key facts into the
user's own vault. The sync tests use invented characters, with SRD 5.1
and 5.2 names (both CC-BY 4.0).

## Referenced Frameworks and Concepts

The following frameworks and concepts are referenced in this
project's skill files with attribution to their creators:

- **The Three Clue Rule** and **Node-Based Scenario Design**
  by Justin Alexander (The Alexandrian,
  https://thealexandrian.net/)
- **Return of the Lazy Dungeon Master** and the Lazy DM
  prep method by Mike Shea (Sly Flourish,
  https://slyflourish.com/)
- **Five Room Dungeon** and **Campaign Seed Recipe** by
  Johnn Four (Roleplaying Tips,
  https://roleplayingtips.com/)
- **Action-Oriented Monsters** by Matthew Colville (MCDM,
  https://mcdm.gg/)
- **3-Line NPC** by Johnn Four (Roleplaying Tips)
- **The Monsters Know What They're Doing** by Keith Ammann
  (https://themonstersknow.com/)
- **Fronts** from Apocalypse World by D. Vincent Baker
- **Progress Clocks** from Blades in the Dark by John Harper
  (CC-BY 3.0, see above)
- **Adventure Shapes** and **Momentous & Inertial Adventure
  Design** by Scott Rehm (The Angry GM,
  https://theangrygm.com/)
- **CATS Method** (Concept/Aim/Tone/Subject) by Patrick
  O'Leary
- **Petersen's Onion Layer** by Sandy Petersen
- **Story-to-Campaign Adaptation** by Mythcreants
  (https://mythcreants.com/)

## Lovecraft Mythos

The works of H.P. Lovecraft referenced in this project are
in the public domain. Call of Cthulhu game-specific
expressions, trade dress, and setting content are Copyright
Chaosium Inc.
