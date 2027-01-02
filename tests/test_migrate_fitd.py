"""Update step `fitd-sheets` (1.14.4, #1064): Blades scoundrel and crew notes
made from the older templates take the shapes the live sheets read. A PC
gains its healing clock and attribute XP lines, and its Long-Term Projects
read as size and filled; a crew is marked `sheet_kind: crew`, its claims,
contacts and faction status take their new tables, and its upgrades fold into
one list. Nothing the GM wrote is dropped: what cannot be read is kept as
written and reported."""
import re
import shutil
import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "skills" / "shared" / "scripts"))

import migrate_vault as mv  # noqa: E402
from migrate_core import PERSON, WILL  # noqa: E402
from vaultlib import extract_frontmatter  # noqa: E402

FIXTURE = ROOT / "tools" / "publish" / "test" / "fixtures" / "fitd-vault"
PC = "Characters/PCs/Nyra Vale.md"
CREW = "Characters/Crew/The Silk Lanterns.md"

# A scoundrel as the 1.14 template wrote it, filled in.
OLD_PC = """---
type: pc
canon_status: AUTHORITATIVE
status: alive
---

## Stat Sheet

**Playbook:** Lurk

### Action Ratings

**Insight**

| Action | Rating |
|--------|--------|
| Hunt | 0 |

### Stress & Trauma

| Attribute | Value |
|-----------|-------|
| Stress | 4 / 9 |
| Trauma | Paranoid |

### Harm

| Level | Slot 1 | Slot 2 |
|-------|--------|--------|
| 3 (Fatal) | | — |
| 2 (Serious) | | |
| 1 (Minor) | Bruised ribs | |

### Armor Uses

| Type | Used |
|------|------|
| Armor | No |

### XP

**Playbook XP:** 3 / 8

## Background

**Heritage:** Akoros

## Special Abilities

**Infiltrator:** You are not affected by quality or Tier when you bypass security measures.

## Long-Term Projects

| Project | Clock | Progress |
|---------|-------|----------|
| Map the bell tower's hidden stair | /8 | 3 |
| Learn the Old Tongue | ongoing | |
| Bribe the harbourmaster | 2/6 | |
| | /8 | |

## Notes

Mine.
"""

NEW_PC = """---
type: pc
canon_status: AUTHORITATIVE
status: alive
---

## Stat Sheet

**Playbook:** Lurk

### Action Ratings

**Insight**

| Action | Rating |
|--------|--------|
| Hunt | 0 |

### Stress & Trauma

| Attribute | Value |
|-----------|-------|
| Stress | 4 / 9 |
| Trauma | Paranoid |

### Harm

| Level | Slot 1 | Slot 2 |
|-------|--------|--------|
| 3 (Fatal) | | — |
| 2 (Serious) | | |
| 1 (Minor) | Bruised ribs | |

**Healing:** 0 / 4

### Armor Uses

| Type | Used |
|------|------|
| Armor | No |

### XP

**Playbook XP:** 3 / 8

**Insight XP:** 0 / 6

**Prowess XP:** 0 / 6

**Resolve XP:** 0 / 6

## Background

**Heritage:** Akoros

## Special Abilities

**Infiltrator:** You are not affected by quality or Tier when you bypass security measures.

## Long-Term Projects

| Project | Clock | Progress |
|---------|-------|----------|
| Map the bell tower's hidden stair | 8 | 3 |
| Learn the Old Tongue | ongoing | |
| Bribe the harbourmaster | 6 | 2 |
| | 8 | |

## Notes

Mine.
"""

# A crew as the 1.14 template wrote it, filled in.
OLD_CREW = """---
type: pc
canon_status: AUTHORITATIVE
status: alive
---

## Stat Sheet

**Crew Type:** Shadows

| Attribute | Value |
|-----------|-------|
| Tier | 1 |
| Hold | Strong |
| Coin | 3 |
| Vaults | 1 |

## Background

**Lair:** The loft above a shuttered lantern-maker's shop.

## Special Abilities

**Everyone Steals:** Each PC may add +1 action rating to Prowl, Finesse, or Tinker.

## Cohorts

| Cohort | Type | Quality | Status | Gang/Expert | Armor |
|--------|------|---------|--------|-------------|-------|
| The Moths | Skulks | 1 | Healthy | Gang | No |

## Turf Claims

| Claim | Benefit |
|-------|---------|
| Turf | the canal-side warehouses |

## Crew Upgrades

**Type-specific:**
Thief Rigging

**Standard:**
- Steady (2/3)

## Lair & Quality

**Lair Upgrades:**
Hidden, Secure (1 of 2)
a hidden passage under the canal

**Quality by Category:**

| Category | Quality |
|----------|---------|
| Documents | 0 |
| Gear | 0 |
| Implements | 0 |
| Supplies | 0 |
| Tools | 1 |
| Weapons | 0 |

## Training

| Category | Trained |
|----------|---------|
| Insight | No |
| Prowess | Yes |
| Resolve | No |
| Personal | No |

## Contacts

| NPC | Relationship |
|-----|-------------|
| Rigney, a tavern owner | Favourite |

## Prison Claims

> Optional — include only when relevant.

| Claim | Benefit |
|-------|---------|
| | |

## Notes

Shadows out of Silkshore.
"""

NEW_CREW = """---
type: pc
sheet_kind: crew
canon_status: AUTHORITATIVE
status: alive
---

## Stat Sheet

**Crew Type:** Shadows

| Attribute | Value |
|-----------|-------|
| Tier | 1 |
| Hold | Strong |
| Coin | 3 |

**Crew XP:** 0 / 8

## Background

**Lair:** The loft above a shuttered lantern-maker's shop.

## Special Abilities

**Everyone Steals:** Each PC may add +1 action rating to Prowl, Finesse, or Tinker.

## Cohorts

| Cohort | Type | Quality | Status | Gang/Expert | Armor |
|--------|------|---------|--------|-------------|-------|
| The Moths | Skulks | 1 | Healthy | Gang | No |

## Claims

| Claim | Where |
|-------|---------|
| Turf | the canal-side warehouses |

## Crew Upgrades

- Thief Rigging
- Steady (2 of 3)
- Lair: Hidden
- Lair: Secure (1 of 2)
- Lair: Vault (1 of 2)
- Quality: Tools
- Training: Prowess
- a hidden passage under the canal

## Faction Status

| Faction | Status |
|---------|--------|
| | |

## Contacts

| Contact | Relationship |
|-----|-------------|
| Rigney, a tavern owner | Favourite |

## Prison Claims

> Optional — include only when relevant.

| Claim | Benefit |
|-------|---------|
| | |

## Notes

Shadows out of Silkshore.
"""


def make_vault(case, notes):
    vault = Path(tempfile.mkdtemp(prefix="mig-fitd-"))
    case.addCleanup(shutil.rmtree, vault, ignore_errors=True)
    for rel, text in notes.items():
        path = vault / rel
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(text.encode("utf-8"))
    return vault


def read(vault, rel):
    return (vault / rel).read_bytes().decode("utf-8")


def run(vault):
    """Find, then apply the Will-do item; returns (will, person) as found."""
    items = mv.find_fitd_sheets(vault)
    will = [i for i in items if i.group == WILL]
    person = [i for i in items if i.group == PERSON]
    for item in will:
        item.apply(None)
    return will, person


class DeclaredTests(unittest.TestCase):
    def test_the_check_is_declared_for_1_14_4(self):
        (check,) = [c for c in mv.VAULT_CHECKS if c.name == "fitd-sheets"]
        self.assertEqual((check.release, check.band, check.kind),
                         ("1.14.4", 3, "bookkeeping"))
        self.assertTrue(check.plain)


class ScoundrelTests(unittest.TestCase):
    def test_an_old_scoundrel_takes_the_new_shape(self):
        v = make_vault(self, {PC: OLD_PC})
        (will,), _person = run(v)
        self.assertEqual(will.id, "fitd-sheets")
        self.assertEqual(read(v, PC), NEW_PC)

    def test_project_row_slash_size_becomes_the_size(self):
        v = make_vault(self, {PC: OLD_PC})
        run(v)
        self.assertIn("| Map the bell tower's hidden stair | 8 | 3 |", read(v, PC))

    def test_an_unparseable_project_row_is_kept_verbatim_and_reported(self):
        v = make_vault(self, {PC: OLD_PC})
        _will, (person,) = run(v)
        self.assertIn("| Learn the Old Tongue | ongoing | |", read(v, PC))
        self.assertTrue(person.notice)
        self.assertFalse(person.holds_stamp)
        (line,) = person.lines
        self.assertTrue(line.startswith(f"{PC}\t"), line)
        self.assertIn("Learn the Old Tongue", line)
        self.assertIn("ongoing", line)

    def test_healing_line_is_added_at_0_of_4(self):
        v = make_vault(self, {PC: OLD_PC})
        run(v)
        self.assertIn("| 1 (Minor) | Bruised ribs | |\n\n**Healing:** 0 / 4\n\n### Armor Uses", read(v, PC))

    def test_attribute_xp_lines_are_added_at_0_of_6(self):
        v = make_vault(self, {PC: OLD_PC})
        run(v)
        text = read(v, PC)
        for attr in ("Insight", "Prowess", "Resolve"):
            self.assertEqual(text.count(f"**{attr} XP:** 0 / 6"), 1, attr)

    def test_lines_already_there_are_kept_as_they_are(self):
        partial = OLD_PC.replace("**Playbook XP:** 3 / 8", "**Playbook XP:** 3 / 8\n\n**Prowess XP:** 4 / 6")
        v = make_vault(self, {PC: partial})
        run(v)
        text = read(v, PC)
        self.assertIn("**Prowess XP:** 4 / 6", text)
        self.assertNotIn("**Prowess XP:** 0 / 6", text)
        self.assertIn("**Insight XP:** 0 / 6", text)

    def test_line_endings_are_kept(self):
        v = make_vault(self, {PC: OLD_PC.replace("\n", "\r\n")})
        run(v)
        self.assertEqual(read(v, PC), NEW_PC.replace("\n", "\r\n"))

    def test_a_note_needing_nothing_is_left_alone_when_its_line_endings_are_mixed(self):
        text = (FIXTURE / "Characters" / "PCs" / "Marta Greaves.md").read_text(encoding="utf-8")
        mixed = text.replace("## Notes\n", "## Notes\r\n", 1)
        v = make_vault(self, {"Characters/PCs/Marta Greaves.md": mixed})
        will, _person = run(v)
        self.assertEqual(will, [])
        self.assertEqual(read(v, "Characters/PCs/Marta Greaves.md"), mixed)

    def test_a_mostly_lf_note_keeps_lf(self):
        v = make_vault(self, {PC: OLD_PC.replace("## Notes\n", "## Notes\r\n", 1)})
        run(v)
        self.assertEqual(read(v, PC).count("\r\n"), 0)

    def test_an_aliased_link_in_a_project_name_keeps_its_cells(self):
        v = make_vault(self, {PC: OLD_PC.replace("| Bribe the harbourmaster | 2/6 | |",
                                                 "| [[Heist\\|The Heist]] | 2/6 | |")})
        _will, (person,) = run(v)
        self.assertIn("| [[Heist\\|The Heist]] | 6 | 2 |", read(v, PC))
        self.assertFalse(any("Heist" in line for line in person.lines), person.lines)

    def test_a_filled_clock_with_no_progress_column_is_kept_and_reported(self):
        table = "| Project | Clock |\n|---------|-------|\n| Smuggle the guns | 3/8 |\n"
        v = make_vault(self, {PC: re.sub(r"\| Project \| Clock \| Progress \|\n(\|.*\n)+", lambda _m: table, OLD_PC)})
        _will, (person,) = run(v)
        self.assertIn("| Smuggle the guns | 3/8 |", read(v, PC))
        self.assertTrue(any("Smuggle the guns" in line for line in person.lines), person.lines)

    def test_the_fixture_scoundrels_need_nothing_and_nyras_odd_row_is_reported(self):
        notes = {f"Characters/PCs/{n}.md": (FIXTURE / "Characters" / "PCs" / f"{n}.md").read_text(encoding="utf-8")
                 for n in ("Marta Greaves", "Nyra Vale", "Tobin Fell")}
        v = make_vault(self, notes)
        will, (person,) = run(v)
        self.assertEqual(will, [])
        for rel, before in notes.items():
            self.assertEqual(read(v, rel), before, rel)
        (line,) = person.lines
        self.assertTrue(line.startswith("Characters/PCs/Nyra Vale.md\t"), line)
        self.assertIn("ongoing", line)


class CrewTests(unittest.TestCase):
    def test_an_old_crew_takes_the_new_shape(self):
        v = make_vault(self, {CREW: OLD_CREW})
        (will,), _person = run(v)
        self.assertEqual(read(v, CREW), NEW_CREW)

    def test_a_crew_type_line_marks_the_note_a_crew(self):
        v = make_vault(self, {CREW: OLD_CREW})
        run(v)
        self.assertEqual(extract_frontmatter(read(v, CREW)).get("sheet_kind"), "crew")

    def test_quality_training_and_vaults_fold_into_the_upgrade_list(self):
        v = make_vault(self, {CREW: OLD_CREW})
        run(v)
        text = read(v, CREW)
        for gone in ("## Lair & Quality", "## Training", "| Vaults |", "**Quality by Category:**",
                     "**Type-specific:**", "**Standard:**", "**Lair Upgrades:**", "| Documents | 0 |"):
            self.assertNotIn(gone, text)
        for kept in ("- Quality: Tools\n", "- Training: Prowess\n", "- Lair: Vault (1 of 2)\n"):
            self.assertIn(kept, text)
        self.assertNotIn("Training: Insight", text)

    def test_turf_claims_heading_is_renamed_claims(self):
        v = make_vault(self, {CREW: OLD_CREW})
        run(v)
        text = read(v, CREW)
        self.assertIn("## Claims\n\n| Claim | Where |\n|-------|---------|\n| Turf | the canal-side warehouses |", text)
        self.assertNotIn("## Turf Claims", text)
        # Prison Claims is untouched: its Benefit column stays.
        self.assertIn("## Prison Claims\n\n> Optional — include only when relevant.\n\n| Claim | Benefit |", text)

    def test_an_unrecognised_upgrade_line_is_kept_in_the_list_and_reported(self):
        v = make_vault(self, {CREW: OLD_CREW})
        _will, (person,) = run(v)
        self.assertIn("- a hidden passage under the canal\n", read(v, CREW))
        (line,) = person.lines
        self.assertTrue(line.startswith(f"{CREW}\t"), line)
        self.assertIn("a hidden passage under the canal", line)

    def test_an_unread_upgrade_table_row_keeps_its_aliased_link_whole(self):
        extra = OLD_CREW.replace("**Quality by Category:**",
                                 "| Boat | Where |\n|------|-------|\n| [[Skiff\\|The Skiff]] | moored |\n\n**Quality by Category:**")
        v = make_vault(self, {CREW: extra})
        run(v)
        text = read(v, CREW)
        self.assertIn("[[Skiff|The Skiff]] | moored", text)
        self.assertNotIn("[[Skiff\\ |", text)

    def test_missing_publish_tool_data_holds_the_update_until_it_can_run(self):
        real = mv._fitd_data
        mv._fitd_data = lambda: None
        self.addCleanup(setattr, mv, "_fitd_data", real)
        v = make_vault(self, {CREW: OLD_CREW})
        items = mv.find_fitd_sheets(v)
        (held,) = [i for i in items if i.id == "fitd-sheets-data"]
        self.assertEqual(held.group, PERSON)
        self.assertTrue(held.holds_stamp)
        self.assertTrue(held.lines[0].startswith(f"{CREW}\t"))
        self.assertFalse(any(i.id == "fitd-sheets-kept" for i in items))
        self.assertEqual(read(v, CREW), OLD_CREW)

    def test_a_blockquote_in_the_old_sections_survives_and_is_reported(self):
        quoted = OLD_CREW.replace("**Quality by Category:**",
                                  "> The GM ruled the boat counts as a Carriage.\n\n**Quality by Category:**")
        v = make_vault(self, {CREW: quoted})
        _will, (person,) = run(v)
        self.assertIn("\n> The GM ruled the boat counts as a Carriage.\n", read(v, CREW))
        self.assertTrue(any("boat counts as a Carriage" in line for line in person.lines), person.lines)

    def test_prose_with_a_comma_is_kept_whole(self):
        prose = OLD_CREW.replace("**Standard:**\n- Steady (2/3)",
                                 "**Standard:**\n- Steady (2/3)\nLost the Workshop in the fire, rebuilding.")
        v = make_vault(self, {CREW: prose})
        _will, (person,) = run(v)
        text = read(v, CREW)
        self.assertIn("- Lost the Workshop in the fire, rebuilding.\n", text)
        self.assertNotIn("- rebuilding.", text)
        self.assertNotIn("Lair: Workshop", text)
        self.assertTrue(any("Lost the Workshop in the fire, rebuilding." in line for line in person.lines))

    def test_a_subheading_and_its_prose_are_kept_as_written(self):
        sub = OLD_CREW.replace("## Training\n",
                               "### Notes from session 3\n\nThe vault was emptied, then refilled.\n\n## Training\n")
        v = make_vault(self, {CREW: sub})
        _will, (person,) = run(v)
        text = read(v, CREW)
        self.assertIn("\n### Notes from session 3\n\nThe vault was emptied, then refilled.\n", text)
        self.assertNotIn("- ### Notes", text)
        self.assertNotIn("- The vault was emptied", text)
        self.assertTrue(any("Notes from session 3" in line for line in person.lines))
        # The list still comes first, and the known upgrades are all in it.
        self.assertLess(text.index("- Training: Prowess"), text.index("### Notes from session 3"))

    def test_a_line_of_known_upgrades_is_still_split(self):
        v = make_vault(self, {CREW: OLD_CREW})
        run(v)
        text = read(v, CREW)
        self.assertIn("- Lair: Hidden\n", text)
        self.assertIn("- Lair: Secure (1 of 2)\n", text)

    def test_a_faction_status_table_already_there_is_kept(self):
        own = OLD_CREW.replace("## Contacts", "## Faction Status\n\n| Faction | Status |\n|---|---|\n| The Red Sashes | +1 |\n\n## Contacts")
        v = make_vault(self, {CREW: own})
        run(v)
        text = read(v, CREW)
        self.assertEqual(text.count("## Faction Status"), 1)
        self.assertIn("| The Red Sashes | +1 |", text)

    def test_a_crew_is_not_given_scoundrel_lines(self):
        v = make_vault(self, {CREW: OLD_CREW})
        run(v)
        self.assertNotIn("Healing", read(v, CREW))

    def test_an_unknown_crew_type_keeps_its_own_upgrades_as_written(self):
        odd = OLD_CREW.replace("**Crew Type:** Shadows", "**Crew Type:** Lamplighters")
        v = make_vault(self, {CREW: odd})
        _will, (person,) = run(v)
        text = read(v, CREW)
        self.assertIn("- Lair: Hidden\n", text)
        self.assertIn("- Thief Rigging\n", text)
        self.assertTrue(any("Thief Rigging" in line for line in person.lines))

    def test_a_crew_with_nothing_after_its_upgrades_gets_faction_status_last(self):
        short = OLD_CREW[: OLD_CREW.index("## Lair & Quality")]
        v = make_vault(self, {CREW: short})
        run(v)
        self.assertTrue(read(v, CREW).endswith(
            "- Lair: Vault (1 of 2)\n\n## Faction Status\n\n| Faction | Status |\n|---------|--------|\n| | |\n"),
            read(v, CREW)[-200:])

    def test_the_fixture_crew_needs_nothing(self):
        text = (FIXTURE / "Characters" / "Crew" / "The Silk Lanterns.md").read_text(encoding="utf-8")
        v = make_vault(self, {CREW: text})
        self.assertEqual(mv.find_fitd_sheets(v), [])


class IdempotentTests(unittest.TestCase):
    def test_a_second_run_changes_nothing(self):
        v = make_vault(self, {PC: OLD_PC, CREW: OLD_CREW})
        run(v)
        first = (read(v, PC), read(v, CREW))
        will, _person = run(v)
        self.assertEqual(will, [])
        self.assertEqual((read(v, PC), read(v, CREW)), first)


class LeftAloneTests(unittest.TestCase):
    def test_other_notes_are_left_alone(self):
        coc = "---\ntype: pc\n---\n## Stat Sheet\n\n### Characteristics\n\n| STR | 50 |\n"
        npc = OLD_PC.replace("type: pc", "type: npc")
        v = make_vault(self, {"Characters/PCs/Ada.md": coc, "NPCs/Lurker.md": npc,
                              "_Templates/pc-fitd.md": OLD_PC, "_archive/Nyra.md": OLD_PC,
                              "Characters/PCs/Nyra_Story.md": OLD_PC})
        self.assertEqual(mv.find_fitd_sheets(v), [])


if __name__ == "__main__":
    unittest.main()
