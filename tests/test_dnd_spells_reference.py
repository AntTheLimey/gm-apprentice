#!/usr/bin/env python3
"""The D&D 2024 spell files hold every SRD 5.2.1 spell as a full record.

`scripts/srd-spells.py` writes `spells-*.md` and the `spells.md` index from
the SRD transcription. These tests read the shipped files; the check against
the transcription itself runs only where that checkout exists.

Run: python3 tests/test_dnd_spells_reference.py
"""

import hashlib
import importlib.util
import json
import re
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DND = ROOT / "skills" / "ttrpg-expert" / "systems" / "dnd-5e-2024"
SRC = (Path.home() / "PROJECTS" / "reference-srds" / "dnd-5e-2024-srd"
       / "src" / "07_Spells.md")
LOOKUP = ROOT / "skills" / "shared" / "scripts" / "rules_lookup.py"
MAX_BYTES = 25 * 1024
FIXTURE = Path(__file__).resolve().parent / "fixtures" / "dnd-spell-bodies.json"
GENERATOR = ROOT / "scripts" / "srd-spells.py"


def norm_hash(text):
    """sha256 of text with whitespace and emphasis marks removed; the same
    normalisation scripts/srd-spells.py applies to the SRD source."""
    return hashlib.sha256(
        re.sub(r"[\s_*]+", "", text).encode()).hexdigest()

RECORD_RE = re.compile(r"^### (.+)$", re.M)


def spell_files():
    return sorted(p for p in DND.glob("spells-*.md"))


def records():
    """name -> record text, across every spell file."""
    out = {}
    for path in spell_files():
        text = path.read_text(encoding="utf-8")
        parts = RECORD_RE.split(text)
        for name, body in zip(parts[1::2], parts[2::2]):
            assert name not in out, f"{name} appears twice"
            out[name] = body
    return out


def source_names():
    """Spell names in the SRD transcription: every `#### Name` under Spell
    Descriptions, plus Freezing Sphere, which the transcription heads `###`."""
    text = SRC.read_text(encoding="utf-8")
    text = text[text.index("## Spell Descriptions"):]
    names = [m.strip("* ") for m in re.findall(r"^#### (.+)$", text, re.M)]
    return names + ["Freezing Sphere"]


class SpellRecords(unittest.TestCase):
    @unittest.skipUnless(SRC.exists(), "SRD transcription not checked out")
    def test_every_source_spell_has_one_record(self):
        names = [n.replace("Thunderwavea", "Thunderwave")
                 for n in source_names()]
        got = records()
        self.assertEqual(len(got), len(names))
        self.assertEqual(sorted(got), sorted(names))

    def test_spell_count(self):
        self.assertEqual(len(records()), 339)

    def test_every_record_has_the_four_fields_and_a_body(self):
        pat = re.compile(
            r"\A\n\n\*(Level \d [A-Za-z]+|[A-Za-z]+ Cantrip) \([A-Za-z, ]+\)\*"
            r" · Casting Time: .+ · Range: .+ · Components: .+"
            r" · Duration: .+\n\n\S")
        for name, body in records().items():
            self.assertRegex(body, pat, name)

    def test_files_stay_under_the_size_cap(self):
        for path in spell_files() + [DND / "spells.md"]:
            self.assertLessEqual(path.stat().st_size, MAX_BYTES, path.name)

    def test_generated_files_name_their_generator(self):
        for path in spell_files() + [DND / "spells.md"]:
            first = path.read_text(encoding="utf-8").splitlines()[0]
            self.assertIn("scripts/srd-spells.py", first, path.name)

    def test_only_the_title_and_record_headings_appear(self):
        for path in spell_files():
            for line in path.read_text(encoding="utf-8").splitlines():
                if line.startswith("#"):
                    self.assertRegex(line, r"^(# |### )", path.name)

    def test_polymorph(self):
        rec = records()["Polymorph"]
        self.assertIn("Components: V, S, M (a caterpillar cocoon)", rec)
        self.assertIn("Temporary Hit Points equal to the Hit Points of the "
                      "Beast form", rec)

    def test_counterspell_keeps_its_last_sentence(self):
        self.assertIn("If that spell was cast with a spell slot, the slot "
                      "isn't expended.", records()["Counterspell"])

    def test_confusions_table_caption_has_no_stray_emphasis(self):
        self.assertIn("\nTable: 1d10 Behavior for the Turn\n",
                      records()["Confusion"])

    def test_names_and_fields_the_transcription_garbles(self):
        got = records()
        self.assertIn("Thunderwave", got)
        self.assertNotIn("Thunderwavea", got)
        self.assertIn("Components: V, S, M (a leather strap)",
                      got["Freedom of Movement"])
        self.assertIn("Duration: 1 hour", got["Freedom of Movement"])
        self.assertIn("Components: V, S, M (ruby dust worth 1,500+ GP",
                      got["Forcecage"])
        self.assertIn("Components: V, S, M (a handful of bark)",
                      got["Barkskin"])

    def test_every_body_matches_the_source_hash(self):
        """Runs in CI: a truncated or dropped paragraph changes the hash."""
        want = json.loads(FIXTURE.read_text(encoding="utf-8"))
        got = records()
        self.assertEqual(sorted(got), sorted(want))
        for name, body in got.items():
            text = body.split("\n\n", 2)[2]
            self.assertEqual(norm_hash(text), want[name], name)

    def test_no_first_letter_is_split_across_files(self):
        seen = {}
        for path in spell_files():
            level = path.stem.split("-")[1]
            for name in re.findall(r"^### (.+)$",
                                   path.read_text(encoding="utf-8"), re.M):
                owner = seen.setdefault((level, name[0].upper()), path.name)
                self.assertEqual(owner, path.name, name)

    def test_file_names_give_the_letters_they_hold(self):
        for path in spell_files():
            m = re.fullmatch(r"spells-(?:\d|cantrips)-([a-z])-([a-z])", path.stem)
            if not m:
                continue
            names = re.findall(r"^### (.+)$",
                               path.read_text(encoding="utf-8"), re.M)
            self.assertEqual((names[0][0].lower(), names[-1][0].lower()),
                             m.groups(), path.name)

    def test_chain_lightning_and_freezing_sphere_are_present(self):
        got = records()
        self.assertIn("Chain Lightning", got)
        self.assertIn("Freezing Sphere", got)

    def test_index_lists_every_spell_once_with_its_file(self):
        index = (DND / "spells.md").read_text(encoding="utf-8")
        for path in spell_files():
            self.assertIn(f"`{path.name}`", index)
        for name in records():
            self.assertEqual(
                len(re.findall(rf"^- {re.escape(name)} \(", index, re.M)), 1,
                name)


class Lookup(unittest.TestCase):
    def test_lookup_returns_the_whole_polymorph_record_once(self):
        out = subprocess.run(
            [sys.executable, str(LOOKUP), "dnd", "Polymorph", "--kind",
             "spell"], capture_output=True, text=True, check=True).stdout
        self.assertIn("Temporary Hit Points equal to the Hit Points of the "
                      "Beast form", out)
        self.assertIn("match: exact (1)", out)

    def lookup(self, name):
        return subprocess.run(
            [sys.executable, str(LOOKUP), "dnd", name, "--kind", "spell"],
            capture_output=True, text=True, check=True).stdout

    def test_prismatic_spray_returns_its_table_through_row_8(self):
        out = self.lookup("Prismatic Spray")
        self.assertIn("| 1   | **Red.**", out)
        self.assertIn("| 8   | **Special.** The target is struck by two "
                      "rays. Roll twice, rerolling any 8.", out)

    def test_wish_returns_through_its_closing_sentence(self):
        out = self.lookup("Wish")
        self.assertIn("there is a 33 percent chance that you are unable to "
                      "cast Wish ever again if you suffer this stress.",
                      out.replace("*", ""))


@unittest.skipUnless(SRC.exists(), "SRD transcription not checked out")
class Generator(unittest.TestCase):
    def test_runs_into_an_empty_directory(self):
        spec = importlib.util.spec_from_file_location("srd_spells", GENERATOR)
        mod = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(mod)
        with tempfile.TemporaryDirectory() as tmp:
            out = Path(tmp)
            self.assertEqual(mod.main(["srd-spells.py", str(SRC), str(out)]), 0)
            for path in DND.glob("spells*.md"):
                self.assertEqual(
                    (out / path.name).read_text(encoding="utf-8"),
                    path.read_text(encoding="utf-8"), path.name)
            self.assertIn("## Response Templates",
                          (out / "spells.md").read_text(encoding="utf-8"))

    def test_a_spell_heading_at_another_level_fails_before_writing(self):
        """`#### Alarm` turned `### Alarm` once gave 338 spells and exit 0."""
        spec = importlib.util.spec_from_file_location("srd_spells", GENERATOR)
        mod = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(mod)
        text = SRC.read_text(encoding="utf-8")
        self.assertIn("\n#### Alarm\n", text)
        with tempfile.TemporaryDirectory() as tmp:
            src = Path(tmp) / "07_Spells.md"
            src.write_text(text.replace("\n#### Alarm\n", "\n### Alarm\n"),
                           encoding="utf-8")
            out = Path(tmp) / "out"
            with self.assertRaisesRegex(Exception, "Alarm"):
                mod.main(["srd-spells.py", str(src), str(out)])
            self.assertFalse(out.exists())

    def test_a_heading_the_parser_cannot_see_fails_before_writing(self):
        """`# Alarm` or an indented heading hides the spell from the
        heading scan as well; only the fixed SRD count catches it."""
        spec = importlib.util.spec_from_file_location("srd_spells", GENERATOR)
        mod = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(mod)
        text = SRC.read_text(encoding="utf-8")
        for broken in ("\n# Alarm\n", "\n #### Alarm\n"):
            with self.subTest(broken=broken), tempfile.TemporaryDirectory() as tmp:
                src = Path(tmp) / "07_Spells.md"
                src.write_text(text.replace("\n#### Alarm\n", broken),
                               encoding="utf-8")
                out = Path(tmp) / "out"
                with self.assertRaisesRegex(Exception, "339"):
                    mod.main(["srd-spells.py", str(src), str(out)])
                self.assertFalse(out.exists())


if __name__ == "__main__":
    unittest.main()
