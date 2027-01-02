#!/usr/bin/env python3
"""vault_write.py status (#315): rewrite a PC's `## Current Status`
labelled fields in place, leaving the rest of the section alone.

Run: python3 tests/test_vault_write_status.py
"""

import io
import shutil
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

SCRIPTS = Path(__file__).resolve().parent.parent / "skills" / "shared" / "scripts"
sys.path.insert(0, str(SCRIPTS))

import vault_write as vw  # noqa: E402

PC = "Characters/PCs/Emma.md"
BULLETED = "Characters/PCs/Six.md"

# The spec shape: unbulleted labels, Open threads as a list under its label.
# One thread item is itself a bold label with a colon.
SPEC = """---
type: pc
---

# Emma

## Background

Born in Bath.

## Current Status

She found the cylinder dead.

**Location:** The Hooghly.
**Condition:** Uninjured.
**Carrying:** Tiger claws.
**Open threads:**
- **The cylinder** is still aboard.
- **Surlish's floor, under the godowns:** a cordon.
**Knows (exclusive):** The creatures' name.

<!-- gm-only -->
Keeper aside: **Location:** not this one.
<!-- /gm-only -->

## Notes

Player notes.

<!-- gm-only -->

## GM Notes

Secret.

<!-- /gm-only -->
"""

# The shape Dead End drifted into: vitals lines, a lede, bulleted labels
# with nested threads, then a subsection holding per-session journal bullets.
DRIFTED = """---
type: pc
---

# Six

## Current Status

**HP:** 12/12
**FP:** 12/12
He has seen the jellyfish.

- **Location:** aboard the Albatross.
- **Condition:** Alive.
- **Open threads:** Hunted by the Republic.
  - **Session 5:** fled the system.
  - the batch-brand is a tell.
- **Knows (exclusive):** the Law Machine.

### God Tokens

| Token | Status |
|-------|--------|
| Chameleon | Unused |

- **Session 6 — The Albatross:** took a blaster hit.
- **New open threads (Session 6):** two destinations.

## Notes

Mine.
"""


# Shackleton's shape: unbulleted labels, then after a blank line a run of
# bulleted per-session journal and open-thread bullets in the same section.
JOURNAL = """---
type: pc
---

# Shack

## Current Status

**Location:** aboard.
**Open threads:**
- The Corvid debt.
**Knows (exclusive):** the cover-ups.
  - **Session 5:** fled the system.

- **Session 6 — The Albatross:** took the helm.
  He shot the drone.
- **New open threads (Session 6):** the cube's two destinations;
  Gary Johnson unfound.

- **Session 7 — Goodwin:** dug through logs.
- **New open threads (Session 7):** the Goodwin Contract.

## GM Notes

Hidden.
"""


def make_vault(case, files):
    vault = Path(tempfile.mkdtemp(prefix="vwstatus-"))
    case.addCleanup(shutil.rmtree, vault, ignore_errors=True)
    for rel, text in files.items():
        path = vault / rel
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(text.encode("utf-8"))
    return vault


def read(vault, rel):
    return (vault / rel).read_bytes().decode("utf-8")


def run(vault, *argv, stdin=""):
    out = io.StringIO()
    with mock.patch("sys.stdout", out), mock.patch("sys.stderr", io.StringIO()):
        code = vw.main([str(vault), *argv], stdin=stdin)
    return code, out.getvalue()


class StatusWriteTests(unittest.TestCase):
    def vault(self):
        return make_vault(self, {PC: SPEC, BULLETED: DRIFTED})

    def test_replaces_only_the_fields_sent(self):
        vault = self.vault()
        code, out = run(vault, "status", PC, "--write", stdin=(
            "**Location:** Calcutta, the compound.\n"
            "**Open threads:**\n- **The cylinder** is still aboard.\n"
            "- **Lady Anne** wants an answer.\n"))
        self.assertEqual(code, 0, out)
        want = SPEC.replace("**Location:** The Hooghly.",
                            "**Location:** Calcutta, the compound.").replace(
            "- **Surlish's floor, under the godowns:** a cordon.",
            "- **Lady Anne** wants an answer.")
        self.assertEqual(read(vault, PC), want)

    def test_dropping_a_thread_warns_but_writes(self):
        # A rewrite that leaves a thread out may have dropped it by
        # mistake: one warning per thread, the write still goes through.
        vault = self.vault()
        code, out = run(vault, "status", PC, "--write", stdin=(
            "**Open threads:**\n- **The cylinder** is still aboard.\n"))
        self.assertEqual(code, 0, out)
        self.assertIn(
            f"WARNING\t{PC}\t§Current Status/Open threads\tdrops "
            "'Surlish's floor, under the godowns' from Emma's Open threads: "
            "if it ended, keep it on the list for Reconcile's thread step "
            "to close; if it is shared now, use `vw threads move`\n", out)
        self.assertEqual(out.count("WARNING\t"), 1)
        self.assertNotIn("Surlish", read(vault, PC))

    def test_a_rewrite_that_loses_a_sentence_warns_but_writes(self):
        # Georgiana's Condition, Session 17: a refresh that kept only the
        # new fact lost two sentences of what still held.
        vault = self.vault()
        run(vault, "status", PC, "--write", stdin=(
            "**Condition:** The mark runs past the middle of her left "
            "forearm. At the ball the fork tried to come to her hand and "
            "she held it off.\n"))
        code, out = run(vault, "status", PC, stdin=(
            "**Condition:** The mark runs past her wrist; it itches.\n"))
        self.assertEqual(code, 0, out)
        self.assertEqual(out.count("WARNING\t"), 2, out)
        self.assertIn("drops 'At the ball the fork tried to come to her hand "
                      "and she held it off.'", out)
        # Kept and added to, or a field replaced whole: no warning.
        for sent in ("**Condition:** The mark runs past the middle of her "
                     "left forearm, and itches. At the ball the fork tried "
                     "to come to her hand and she held it off.\n",
                     "**Location:** Garden Reach, the hunting camp.\n"):
            with self.subTest(sent):
                code, out = run(vault, "status", PC, stdin=sent)
                self.assertNotIn("WARNING", out)

    def test_rewording_or_adding_a_thread_does_not_warn(self):
        for sent in (
                # Reworded, same leads.
                "- **The cylinder** went over the side.\n"
                "- **Surlish's floor, under the godowns:** cordon lifted.\n",
                # Both kept, one added.
                "- **The cylinder** is still aboard.\n"
                "- **Surlish's floor, under the godowns:** a cordon.\n"
                "- **Lady Anne** wants an answer.\n"):
            with self.subTest(sent):
                vault = self.vault()
                code, out = run(vault, "status", PC, "--write",
                                stdin="**Open threads:**\n" + sent)
                self.assertEqual(code, 0, out)
                self.assertNotIn("WARNING", out)
                self.assertNotEqual(read(vault, PC), SPEC)

    def test_a_dry_run_writes_nothing_and_names_each_field(self):
        vault = self.vault()
        code, out = run(vault, "status", PC, stdin=(
            "**Location:** Calcutta.\n**Condition:** Uninjured.\n"))
        self.assertEqual(code, 0, out)
        self.assertEqual(read(vault, PC), SPEC)
        self.assertIn(f"WOULD-ADD\t{PC}\t§Current Status/Location\t"
                      f"replaced (1 lines)", out)
        self.assertIn(f"SKIP\t{PC}\t§Current Status/Condition\t"
                      f"unchanged", out)

    def test_the_lede_the_aside_and_other_sections_stay(self):
        vault = self.vault()
        run(vault, "status", PC, "--write", stdin="**Location:** Elsewhere.\n")
        text = read(vault, PC)
        for kept in ("She found the cylinder dead.",
                     "Keeper aside: **Location:** not this one.",
                     "Player notes.", "Secret.", "Born in Bath."):
            self.assertIn(kept, text)

    def test_a_new_field_goes_after_the_last_one(self):
        vault = self.vault()
        run(vault, "status", PC, "--write", stdin="**Enc:** Light (1)\n")
        self.assertIn("**Knows (exclusive):** The creatures' name.\n"
                      "**Enc:** Light (1)\n\n<!-- gm-only -->",
                      read(vault, PC))

    def test_bulleted_fields_keep_their_shape(self):
        vault = self.vault()
        code, out = run(vault, "status", BULLETED, "--write", stdin=(
            "**Location:** arriving at Dinon I.\n"
            "**Open threads:** Hunted by the Republic.\n"
            "- the batch-brand is a tell.\n"
            "- the ships at the gate.\n"))
        self.assertEqual(code, 0, out)
        want = DRIFTED.replace("- **Location:** aboard the Albatross.",
                               "- **Location:** arriving at Dinon I.").replace(
            "  - **Session 5:** fled the system.\n"
            "  - the batch-brand is a tell.\n",
            "  - the batch-brand is a tell.\n"
            "  - the ships at the gate.\n")
        self.assertEqual(read(vault, BULLETED), want)

    def test_dropping_a_thread_under_a_bulleted_label_warns(self):
        # `- **Open threads:**` with its threads nested under it reads as
        # the unbulleted list does: a rewrite that drops one warns.
        nested = DRIFTED.replace(
            "- **Open threads:** Hunted by the Republic.\n",
            "- **Open threads:**\n  - **Hunted** by the Republic.\n")
        vault = make_vault(self, {BULLETED: nested})
        code, out = run(vault, "status", BULLETED, "--write", stdin=(
            "**Open threads:**\n- **Hunted** by the Republic.\n"
            "- the batch-brand is a tell.\n"))
        self.assertEqual(code, 0, out)
        self.assertIn("drops 'Session 5' from Six's Open threads",
                      out)
        self.assertEqual(out.count("WARNING\t"), 1)

    def test_replacing_none_with_threads_does_not_warn(self):
        vault = make_vault(self, {BULLETED: DRIFTED.replace(
            "- **Open threads:** Hunted by the Republic.\n"
            "  - **Session 5:** fled the system.\n"
            "  - the batch-brand is a tell.\n",
            "- **Open threads:** None.\n")})
        code, out = run(vault, "status", BULLETED, "--write", stdin=(
            "**Open threads:**\n- **Hunted** by the Republic.\n"))
        self.assertEqual(code, 0, out)
        self.assertNotIn("WARNING", out)

    def test_vitals_and_subsections_are_left_alone(self):
        vault = self.vault()
        run(vault, "status", BULLETED, "--write",
            stdin="**Condition:** Wounded.\n")
        text = read(vault, BULLETED)
        self.assertIn("**HP:** 12/12\n**FP:** 12/12\nHe has seen", text)
        self.assertIn("- **Session 6 — The Albatross:** took a blaster hit.",
                      text)
        self.assertIn("- **Condition:** Wounded.\n- **Open threads:**", text)

    def test_a_field_in_a_subsection_is_not_matched(self):
        vault = self.vault()
        code, out = run(vault, "status", BULLETED, stdin=(
            "**New open threads (Session 6):** none.\n"))
        self.assertEqual(code, 0, out)
        self.assertIn("new field", out)

    def test_a_pc_is_found_by_name(self):
        vault = self.vault()
        code, out = run(vault, "status", "Emma", "--write",
                        stdin="**Location:** Bath.\n")
        self.assertEqual(code, 0, out)
        self.assertIn("**Location:** Bath.", read(vault, PC))

    def test_crew_is_not_a_pc(self):
        """A Blades crew (`type: pc`, `sheet_kind: crew`) is no PC: neither
        its name nor its path finds it, and nothing is written."""
        root = Path(__file__).resolve().parent.parent
        crew_rel = "Characters/Crew/The Silk Lanterns.md"
        crew = (root / "tools/publish/test/fixtures/fitd-vault" / crew_rel).read_text(encoding="utf-8")
        vault = make_vault(self, {PC: SPEC, crew_rel: crew})
        for target, why in (("The Silk Lanterns", "not found"), (crew_rel, "not a PC")):
            with self.subTest(target=target):
                code, out = run(vault, "status", target, "--write",
                                stdin="**Location:** The loft.\n")
                self.assertEqual(code, 1, out)
                self.assertIn(why, out)
        self.assertEqual(read(vault, crew_rel), crew)

    def test_a_missing_section_is_created_before_notes(self):
        vault = make_vault(self, {PC: SPEC.replace(
            SPEC[SPEC.index("## Current Status"):SPEC.index("## Notes")], "")})
        code, out = run(vault, "status", PC, "--write",
                        stdin="**Location:** Bath.\n**Condition:** Fine.\n")
        self.assertEqual(code, 0, out)
        self.assertIn("Born in Bath.\n\n## Current Status\n\n"
                      "**Location:** Bath.\n**Condition:** Fine.\n\n## Notes",
                      read(vault, PC))

    def test_refusals(self):
        vault = make_vault(self, {PC: SPEC, BULLETED: DRIFTED,
                                  "NPCs/Hallam.md": "---\ntype: npc\n---\n"})
        for args, stdin, why in (
                (("NPCs/Hallam.md",), "**Location:** x\n", "not a PC"),
                ((PC,), "She is fine.\n\nAnd more.\n", "labelled field"),
                ((PC,), "**Location:** a\n**Location:** b\n", "twice"),
                ((PC,), "**Location:** a\n### Sub\n", "heading"),
                ((PC,), "", "nothing on stdin")):
            with self.subTest(why=why):
                code, out = run(vault, "status", *args, "--write",
                                stdin=stdin)
                self.assertEqual(code, 1, out)
                self.assertIn(why, out)
        self.assertEqual(read(vault, PC), SPEC)

    def test_a_label_twice_in_the_note_is_refused(self):
        twice = SPEC.replace("**Carrying:** Tiger claws.",
                             "**Location:** Again.")
        vault = make_vault(self, {PC: twice})
        code, out = run(vault, "status", PC, stdin="**Location:** x\n")
        self.assertEqual(code, 1, out)
        self.assertIn("twice", out)

    def test_a_blank_line_ends_an_unbulleted_fields_list(self):
        vault = make_vault(self, {PC: JOURNAL})
        code, out = run(vault, "status", PC, "--write",
                        stdin="**Knows (exclusive):** less.\n")
        self.assertEqual(code, 0, out)
        self.assertIn("replaced (2 lines)", out)
        self.assertEqual(read(vault, PC), JOURNAL.replace(
            "**Knows (exclusive):** the cover-ups.\n"
            "  - **Session 5:** fled the system.\n",
            "**Knows (exclusive):** less.\n"))

    def test_a_new_field_goes_after_the_last_real_field_not_a_journal_bullet(self):
        vault = make_vault(self, {PC: JOURNAL})
        code, out = run(vault, "status", PC, "--write",
                        stdin="**Carrying:** a sword.\n")
        self.assertEqual(code, 0, out)
        self.assertEqual(read(vault, PC), JOURNAL.replace(
            "  - **Session 5:** fled the system.\n",
            "  - **Session 5:** fled the system.\n"
            "**Carrying:** a sword.\n"))

    def test_a_label_twice_blocks_only_a_write_to_that_label(self):
        twice = SPEC.replace("**Carrying:** Tiger claws.",
                             "**Knows (exclusive):** Again.")
        vault = make_vault(self, {PC: twice})
        code, out = run(vault, "status", PC, "--write",
                        stdin="**Location:** Bath.\n")
        self.assertEqual(code, 0, out)
        self.assertIn("**Location:** Bath.", read(vault, PC))

    def test_crlf_stays_crlf(self):
        vault = make_vault(self, {PC: SPEC.replace("\n", "\r\n")})
        run(vault, "status", PC, "--write", stdin="**Location:** Bath.\n")
        text = read(vault, PC)
        self.assertNotIn("\n", text.replace("\r\n", ""))
        self.assertIn("**Location:** Bath.\r\n", text)


class StatusIndentTests(unittest.TestCase):
    """#637: a field's sub-bullets keep the sheet's own indent."""

    SHEET = """---
type: pc
---

# Six

## Current Status

- **Open threads:**
    - First thread.
    - Second thread.
- **Knows (exclusive):**
    - a fact
"""

    def test_four_space_sub_bullets_stay_four(self):
        vault = make_vault(self, {BULLETED: self.SHEET})
        code, out = run(vault, "status", BULLETED, "--write", stdin=(
            "**Open threads:**\n- First thread.\n- Second thread.\n"
            "- Third thread.\n"))
        self.assertEqual(code, 0, out)
        self.assertEqual(read(vault, BULLETED), self.SHEET.replace(
            "    - Second thread.\n",
            "    - Second thread.\n    - Third thread.\n"))

    def test_a_field_with_no_items_follows_its_siblings(self):
        sheet = self.SHEET.replace(
            "- **Open threads:**\n    - First thread.\n"
            "    - Second thread.\n", "- **Open threads:** none.\n")
        vault = make_vault(self, {BULLETED: sheet})
        code, out = run(vault, "status", BULLETED, "--write",
                        stdin="**Open threads:**\n- One.\n")
        self.assertEqual(code, 0, out)
        self.assertIn("- **Open threads:**\n    - One.\n",
                      read(vault, BULLETED))


class StatusShowTests(unittest.TestCase):
    def test_show_prints_the_fields_and_names_what_it_leaves(self):
        vault = make_vault(self, {BULLETED: DRIFTED})
        code, out = run(vault, "status", BULLETED, "--show")
        self.assertEqual(code, 0, out)
        self.assertIn("- **Open threads:** Hunted by the Republic.\n"
                      "  - **Session 5:** fled the system.\n", out)
        self.assertIn("He has seen the jellyfish", out)   # the lede
        self.assertNotIn("took a blaster hit", out)
        self.assertIn("### God Tokens", out)
        self.assertEqual(read(vault, BULLETED), DRIFTED)

    def test_show_without_a_section_says_so(self):
        vault = make_vault(self, {PC: "---\ntype: pc\n---\n\n# Emma\n"})
        code, out = run(vault, "status", PC, "--show")
        self.assertEqual(code, 0, out)
        self.assertIn("no ## Current Status", out)


def show_fields(vault, rel):
    """What `--show` prints, less its two `# ` comment lines: the text a
    model sends back to `--write`."""
    _code, out = run(vault, "status", rel, "--show")
    return "".join(ln + "\n" for ln in out.splitlines()
                   if not ln.startswith("# "))


class StatusRoundTripTests(unittest.TestCase):
    def test_show_fed_back_to_write_changes_nothing(self):
        for name, note in (("spec", SPEC), ("drifted", DRIFTED),
                           ("journal", JOURNAL)):
            with self.subTest(name):
                vault = make_vault(self, {PC: note})
                code, out = run(vault, "status", PC, "--write",
                                stdin=show_fields(vault, PC))
                self.assertEqual(code, 0, out)
                self.assertEqual(read(vault, PC), note)
                self.assertNotIn("replaced", out)

    def test_bulleted_labels_after_unbulleted_vitals_are_fields(self):
        fields = vw.stdin_fields("**HP:** 10/10\n**FP:** 11/11\n\n"
                                 "- **Location:** aboard.\n"
                                 "- **Condition:** Alive.\n")
        self.assertEqual([f.label for f in fields],
                         ["HP", "FP", "Location", "Condition"])

    def test_a_bulleted_label_straight_under_vitals_is_a_field(self):
        fields = vw.stdin_fields("**FP:** 11/11\n- **Location:** aboard.\n")
        self.assertEqual([f.label for f in fields], ["FP", "Location"])

    def test_a_bulleted_label_under_a_bare_list_field_is_an_item(self):
        fields = vw.stdin_fields("**Open threads:**\n- **Session 5:** fled.\n"
                                 "- the tell.\n")
        self.assertEqual([f.label for f in fields], ["Open threads"])

    def test_an_indented_bullet_does_not_make_vitals_a_list_field(self):
        text = ("**HP:** 10/10\n  - wound note\n- **Location:** ship\n")
        self.assertEqual([f.label for f in vw.stdin_fields(text)],
                         ["HP", "Location"])
        lines = text.splitlines(keepends=True)
        self.assertEqual([f.label for f in
                          vw.read_fields(lines, list(range(len(lines))))],
                         ["HP", "Location"])

    def test_show_marks_each_run_with_a_blank_line(self):
        vault = make_vault(self, {PC: DRIFTED})
        text = show_fields(vault, PC)
        self.assertIn("**FP:** 12/12\n\n- **Location:**", text)


class StatusLedeTests(unittest.TestCase):
    """#714: the lede above the fields is shown and can be rewritten, so a
    wrap-up keeps it current like the fields."""

    def test_show_prints_the_lede_first(self):
        vault = make_vault(self, {PC: SPEC})
        _code, out = run(vault, "status", PC, "--show")
        lines = out.splitlines()
        self.assertEqual(lines[1], "She found the cylinder dead.")
        self.assertIn("# left alone: 1 other lines", out)   # the aside

    def test_show_says_when_there_is_no_lede(self):
        vault = make_vault(self, {PC: SPEC.replace(
            "She found the cylinder dead.\n\n", "")})
        _code, out = run(vault, "status", PC, "--show")
        self.assertEqual(out.splitlines()[1], "# no lede")

    def test_a_lede_under_vitals_is_the_lede(self):
        vault = make_vault(self, {BULLETED: DRIFTED})
        _code, out = run(vault, "status", BULLETED, "--show")
        self.assertEqual(out.splitlines()[1], "He has seen the jellyfish.")
        code, out = run(vault, "status", BULLETED, "--write",
                        stdin="He has left the system.\n")
        self.assertEqual(code, 0, out)
        self.assertEqual(read(vault, BULLETED), DRIFTED.replace(
            "He has seen the jellyfish.", "He has left the system."))

    def test_an_aside_after_the_last_field_is_not_the_lede(self):
        vault = make_vault(self, {PC: SPEC.replace(
            "She found the cylinder dead.\n\n", "").replace(
            "**Knows (exclusive):** The creatures' name.\n",
            "**Knows (exclusive):** The creatures' name.\n\nAn aside.\n")})
        _code, out = run(vault, "status", PC, "--show")
        self.assertEqual(out.splitlines()[1], "# no lede")

    def test_writing_a_new_lede_twice_adds_it_once(self):
        shapes = {
            "list first": "## Current Status\n\n- an item\n\n**Location:** x\n",
            "fence first": ("## Current Status\n\n<!-- gm-only -->\nAside.\n"
                            "<!-- /gm-only -->\n\n**Location:** x\n"),
            "fence only": ("## Current Status\n\n<!-- gm-only -->\nAside.\n"
                           "<!-- /gm-only -->\n"),
            "empty": "## Current Status\n",
        }
        for name, section in shapes.items():
            with self.subTest(name):
                note = ("---\ntype: pc\n---\n\n# Emma\n\n" + section
                        + "\n## Notes\n\nNotes.\n")
                vault = make_vault(self, {PC: note})
                for _ in range(2):
                    code, out = run(vault, "status", PC, "--write",
                                    stdin="New lede.\n")
                    self.assertEqual(code, 0, out)
                text = read(vault, PC)
                self.assertEqual(text.count("New lede."), 1, text)
                self.assertNotIn("\n\n\n", text)
                self.assertIn("\nNew lede.\n\n", text)
                _c, show = run(vault, "status", PC, "--show")
                self.assertEqual(show.splitlines()[1], "New lede.")

    def test_a_lede_and_fields_into_an_empty_section(self):
        note = ("---\ntype: pc\n---\n\n# Emma\n\n## Current Status\n\n"
                "## Notes\n\nNotes.\n")
        vault = make_vault(self, {PC: note})
        code, out = run(vault, "status", PC, "--write",
                        stdin="C.\n\n**Location:** y\n")
        self.assertEqual(code, 0, out)
        self.assertIn("## Current Status\n\nC.\n\n**Location:** y\n\n"
                      "## Notes", read(vault, PC))

    def test_show_round_trips_with_a_lede(self):
        for name, note in (
                ("two-line lede", SPEC.replace(
                    "She found the cylinder dead.",
                    "She found the cylinder dead.\nThe ship sails at dawn.")),
                ("crlf", SPEC.replace("\n", "\r\n")),
                ("no lede", SPEC.replace("She found the cylinder dead.\n\n",
                                         ""))):
            with self.subTest(name):
                vault = make_vault(self, {PC: note})
                code, out = run(vault, "status", PC, "--write",
                                stdin=show_fields(vault, PC))
                self.assertEqual(code, 0, out)
                self.assertEqual(read(vault, PC), note)

    def test_a_heading_first_is_refused_not_taken_as_the_lede(self):
        vault = make_vault(self, {PC: SPEC})
        code, out = run(vault, "status", PC, "--write",
                        stdin="## Notes\n\n**Location:** Bath.\n")
        self.assertEqual(code, 1, out)
        self.assertIn("heading", out)
        self.assertEqual(read(vault, PC), SPEC)

    def test_a_heading_line_on_stdin_is_still_refused(self):
        vault = make_vault(self, {PC: SPEC})
        code, out = run(vault, "status", PC, "--write",
                        stdin="**Location:** a\n# Heading\n")
        self.assertEqual(code, 1, out)
        self.assertIn("heading", out)

    def test_a_sent_lede_replaces_the_old_one(self):
        vault = make_vault(self, {PC: SPEC})
        code, out = run(vault, "status", PC, "--write",
                        stdin="Back in Calcutta, the cylinder lost.\n\n"
                              "**Location:** Calcutta.\n")
        self.assertEqual(code, 0, out)
        text = read(vault, PC)
        self.assertNotIn("She found the cylinder dead.", text)
        self.assertIn("## Current Status\n\nBack in Calcutta, the cylinder "
                      "lost.\n\n**Location:** Calcutta.\n**Condition:**",
                      text)

    def test_a_lede_alone_is_enough(self):
        vault = make_vault(self, {PC: SPEC})
        code, out = run(vault, "status", PC, "--write",
                        stdin="Back in Calcutta.\n")
        self.assertEqual(code, 0, out)
        self.assertEqual(read(vault, PC), SPEC.replace(
            "She found the cylinder dead.", "Back in Calcutta."))

    def test_a_lede_goes_in_before_the_fields_when_there_was_none(self):
        vault = make_vault(self, {PC: SPEC.replace(
            "She found the cylinder dead.\n\n", "")})
        code, out = run(vault, "status", PC, "--write",
                        stdin="Back in Calcutta.\n")
        self.assertEqual(code, 0, out)
        self.assertEqual(read(vault, PC), SPEC.replace(
            "She found the cylinder dead.", "Back in Calcutta."))

    def test_no_lede_sent_leaves_it_alone(self):
        vault = make_vault(self, {PC: SPEC})
        run(vault, "status", PC, "--write", stdin="**Location:** Calcutta.\n")
        self.assertIn("She found the cylinder dead.", read(vault, PC))

    def test_a_new_section_takes_the_lede(self):
        vault = make_vault(self, {PC: "---\ntype: pc\n---\n\n# Emma\n"})
        code, out = run(vault, "status", PC, "--write",
                        stdin="Back in Calcutta.\n\n**Location:** Calcutta.\n")
        self.assertEqual(code, 0, out)
        self.assertIn("## Current Status\n\nBack in Calcutta.\n\n"
                      "**Location:** Calcutta.", read(vault, PC))



class BatchHintTests(unittest.TestCase):
    """#730: every writer's help says it can be a block of `batch`."""

    def test_every_writer_names_batch(self):
        sub = next(a for a in vw.build_parser()._actions
                   if isinstance(a, vw.argparse._SubParsersAction))
        for name in vw.COMMANDS:
            with self.subTest(name=name):
                if name in vw.NOT_IN_BATCH:     # batch refuses it: no hint
                    self.assertNotIn("batch FILE",
                                     sub.choices[name].description or "")
                else:
                    self.assertIn(f"'=== {name} ...' block",
                                  sub.choices[name].description)

if __name__ == "__main__":
    unittest.main()
