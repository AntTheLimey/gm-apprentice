#!/usr/bin/env python3
"""The D&D 2024 reference holds the SRD 5.2.1 Rules Glossary, the Sorcerer's
Metamagic options, and a falling-damage cap that matches the SRD.

`scripts/srd-glossary.py` writes `rules-glossary-*.md` from the SRD
transcription. These tests read the shipped files; the check against the
transcription itself runs only where that checkout exists.

Run: python3 tests/test_dnd_glossary_reference.py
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
SRD = Path.home() / "PROJECTS" / "reference-srds" / "dnd-5e-2024-srd" / "src"
SRC = SRD / "08_RulesGlossary.md"
SORCERER = SRD / "03_Classes" / "10_Sorcerer.md"
LOOKUP = ROOT / "skills" / "shared" / "scripts" / "rules_lookup.py"
FIXTURE = (Path(__file__).resolve().parent / "fixtures"
           / "dnd-glossary-bodies.json")
GENERATOR = ROOT / "scripts" / "srd-glossary.py"
MAX_BYTES = 25 * 1024
TERM_COUNT = 156
METAMAGIC = ["Careful Spell", "Distant Spell", "Empowered Spell",
             "Extended Spell", "Heightened Spell", "Quickened Spell",
             "Seeking Spell", "Subtle Spell", "Transmuted Spell",
             "Twinned Spell"]
RECORD_RE = re.compile(r"^### (.+)$", re.M)


def norm_hash(text):
    """sha256 of text with whitespace and emphasis marks removed; the same
    normalisation scripts/srd-glossary.py applies to the SRD source."""
    return hashlib.sha256(
        re.sub(r"[\s_*]+", "", text).encode()).hexdigest()


def glossary_files():
    return sorted(DND.glob("rules-glossary*.md"))


def records(paths=None):
    """title -> record text, across every glossary file."""
    out = {}
    for path in paths or glossary_files():
        parts = RECORD_RE.split(path.read_text(encoding="utf-8"))
        for title, body in zip(parts[1::2], parts[2::2]):
            assert title not in out, f"{title} appears twice"
            out[title] = body
    return out


def section(text, heading):
    """The lines of `## heading`, to the next `## `."""
    m = re.search(rf"^## {re.escape(heading)}\n(.*?)(?=^## |\Z)", text,
                  re.M | re.S)
    assert m, heading
    return m.group(1)


def metamagic():
    text = (DND / "classes.md").read_text(encoding="utf-8")
    sec = section(text, "Sorcerer: Metamagic Options")
    parts = RECORD_RE.split(sec)
    return dict(zip(parts[1::2], parts[2::2]))


def lookup(*args):
    return subprocess.run([sys.executable, str(LOOKUP), "dnd", *args],
                          capture_output=True, text=True, check=True).stdout


class GlossaryRecords(unittest.TestCase):
    @unittest.skipUnless(SRC.exists(), "SRD transcription not checked out")
    def test_every_source_term_has_one_record(self):
        text = SRC.read_text(encoding="utf-8")
        text = text[text.index("## Rules Definitions"):]
        titles = [t.strip("* ") for t in
                  re.findall(r"^#### (.+)$", text, re.M)]
        self.assertEqual(len(titles), TERM_COUNT)
        self.assertEqual(sorted(records()), sorted(titles))

    def test_term_count(self):
        self.assertEqual(len(records()), TERM_COUNT)

    def test_every_body_matches_the_source_hash(self):
        """Runs in CI: a truncated or dropped paragraph changes the hash."""
        want = json.loads(FIXTURE.read_text(encoding="utf-8"))
        got = records()
        self.assertEqual(sorted(got), sorted(want))
        for title, body in got.items():
            self.assertEqual(norm_hash(body), want[title], title)

    def test_breaking_objects_has_no_stray_letter_line(self):
        text = (DND / "rules-glossary-a-d.md").read_text(encoding="utf-8")
        self.assertNotRegex(text, r"(?m)^k$")

    def test_files_stay_under_the_size_cap(self):
        self.assertTrue(glossary_files())
        for path in glossary_files():
            self.assertLessEqual(path.stat().st_size, MAX_BYTES, path.name)

    def test_generated_files_name_their_generator(self):
        for path in glossary_files():
            first = path.read_text(encoding="utf-8").splitlines()[0]
            self.assertIn("scripts/srd-glossary.py", first, path.name)

    def test_only_the_title_and_record_headings_appear(self):
        for path in glossary_files():
            for line in path.read_text(encoding="utf-8").splitlines():
                if line.startswith("#"):
                    self.assertRegex(line, r"^(# |### )", path.name)

    def test_no_first_letter_is_split_across_files(self):
        seen = {}
        for path in glossary_files():
            for title in RECORD_RE.findall(path.read_text(encoding="utf-8")):
                owner = seen.setdefault(title[0].upper(), path.name)
                self.assertEqual(owner, path.name, title)

    def test_file_names_give_the_letters_they_hold(self):
        for path in glossary_files():
            m = re.fullmatch(r"rules-glossary-([a-z])-([a-z])", path.stem)
            self.assertTrue(m, path.name)
            names = RECORD_RE.findall(path.read_text(encoding="utf-8"))
            self.assertEqual((names[0][0].lower(), names[-1][0].lower()),
                             m.groups(), path.name)

    def test_unarmed_strike_keeps_its_size_limit(self):
        self.assertIn("no more than one size larger",
                      records()["Unarmed Strike"])

    def test_flying_has_the_hover_sentence_and_no_stray_text(self):
        rec = records()["Flying"]
        self.assertIn("hover", rec)
        self.assertNotIn("held aloft by magic", rec)

    def test_the_condition_tag_stays_in_the_title(self):
        got = records()
        self.assertIn("Invisible [Condition]", got)
        self.assertIn("Falling [Hazard]", got)
        self.assertNotIn("Invisible", got)

    def test_areas_of_knowledge_keeps_its_table(self):
        self.assertIn("| Investigation |", records()["Areas of Knowledge"])


class Metamagic(unittest.TestCase):
    def test_ten_options_each_a_record(self):
        self.assertEqual(sorted(metamagic()), sorted(METAMAGIC))

    def test_subtle_spell_keeps_the_consumed_or_costly_exception(self):
        self.assertIn("except Material components that are consumed by the "
                      "spell or that have a cost specified in the spell",
                      metamagic()["Subtle Spell"])

    def test_every_option_states_its_cost(self):
        for name, body in metamagic().items():
            self.assertRegex(body, r"\*Cost: \d Sorcery Points?\*", name)

    def test_the_section_sits_between_sorcerer_and_warlock(self):
        heads = re.findall(r"^## (.+)$",
                           (DND / "classes.md").read_text(encoding="utf-8"),
                           re.M)
        i = heads.index("Sorcerer: Metamagic Options")
        self.assertEqual(heads[i - 1], "Sorcerer")

    def test_classes_stays_under_the_size_cap(self):
        self.assertLessEqual((DND / "classes.md").stat().st_size, MAX_BYTES)

    @unittest.skipUnless(SORCERER.exists(), "SRD transcription not checked out")
    def test_every_option_matches_the_source(self):
        text = SORCERER.read_text(encoding="utf-8")
        text = text[text.index("### Metamagic Options"):
                    text.index("### Sorcerer Spell List")]
        parts = re.split(r"^#### (.+)$", text, flags=re.M)
        want = {t.strip(): norm_hash(b) for t, b in
                zip(parts[1::2], parts[2::2])}
        got = {t: norm_hash(b) for t, b in metamagic().items()}
        self.assertEqual(got, want)


class Falling(unittest.TestCase):
    def test_the_cap_is_20d6(self):
        text = (DND / "rules-reference.md").read_text(encoding="utf-8")
        self.assertIn("(max 20d6)", text)

    def test_no_falling_line_says_20d10(self):
        """Monster Hit Point dice may say 20d10; a fall must not."""
        for path in DND.glob("*.md"):
            for line in path.read_text(encoding="utf-8").splitlines():
                if re.search(r"\bfall(?:en|ing)\b", line, re.I):
                    self.assertNotIn("20d10", line, path.name)


class Lookup(unittest.TestCase):
    def test_shove_finds_unarmed_strike(self):
        out = lookup("Shove")
        self.assertRegex(out, r"(?m)^Unarmed Strike\t")
        self.assertIn("no more than one size larger", out)

    def test_invisible_lists_the_condition_record_first(self):
        out = lookup("Invisible")
        first = [l for l in out.splitlines() if "\t" in l][0]
        self.assertIn("conditions-rules.md", first)
        self.assertIn("rules-glossary", out)

    def test_the_condition_routing_returns_the_full_glossary_rule(self):
        """SKILL.md's "Conditions / rules" row, run with its own flags,
        must reach the SRD text, not only the one-line summary."""
        skill = (ROOT / "skills" / "ttrpg-expert" / "SKILL.md").read_text(
            encoding="utf-8")
        dnd = skill[skill.index("(`systems/dnd-5e-2024/`)"):]
        row = re.search(r"(?m)^\| Conditions / rules \|.*$", dnd)
        self.assertTrue(row, "no Conditions / rules row")
        kind = row.group(0).split("|")[-2].strip(" `")
        out = lookup("Prone", *(["--kind", kind] if kind else []))
        self.assertIn("An attack roll against you has Advantage if the "
                      "attacker is within 5 feet of you. Otherwise, that "
                      "attack roll has Disadvantage.", out)

    def test_a_glossary_term_is_an_exact_match_of_kind_rule(self):
        out = lookup("Flying", "--kind", "rule")
        self.assertIn("match: exact (1)", out)
        self.assertIn("hover", out)

    def test_the_glossary_tag_does_not_hide_the_term(self):
        out = lookup("Prone", "--kind", "rule")
        self.assertRegex(out, r"(?m)^Prone\tdnd-5e-2024\trule\t")

    def test_a_bare_name_from_a_layout_table_is_not_a_record(self):
        """The Action entry lists the twelve actions in a header-less
        table; `Dash` must lead to the Dash entry, not to that row."""
        out = lookup("Dash", "--kind", "rule")
        self.assertIn("match: exact (1)", out)
        self.assertIn("When you take the Dash action", out)


@unittest.skipUnless(SRC.exists(), "SRD transcription not checked out")
class Generator(unittest.TestCase):
    def test_runs_into_an_empty_directory(self):
        spec = importlib.util.spec_from_file_location("srd_glossary",
                                                      GENERATOR)
        mod = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(mod)
        with tempfile.TemporaryDirectory() as tmp:
            out = Path(tmp)
            self.assertEqual(
                mod.main(["srd-glossary.py", str(SRC), str(out)]), 0)
            made = sorted(p.name for p in out.glob("*.md"))
            self.assertEqual(made, [p.name for p in glossary_files()])
            for path in glossary_files():
                self.assertEqual(
                    (out / path.name).read_text(encoding="utf-8"),
                    path.read_text(encoding="utf-8"), path.name)

    def test_a_term_heading_at_another_level_fails_before_writing(self):
        spec = importlib.util.spec_from_file_location("srd_glossary",
                                                      GENERATOR)
        mod = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(mod)
        text = SRC.read_text(encoding="utf-8")
        for mark in ("### Bloodied", "##### Bloodied"):
            self.assertIn("\n#### Bloodied\n", text)
            with tempfile.TemporaryDirectory() as tmp:
                src = Path(tmp) / "08_RulesGlossary.md"
                src.write_text(text.replace("\n#### Bloodied\n",
                                            f"\n{mark}\n"), encoding="utf-8")
                out = Path(tmp) / "out"
                with self.assertRaisesRegex(Exception, "Bloodied"):
                    mod.main(["srd-glossary.py", str(src), str(out)])
                self.assertFalse(out.exists(), mark)


if __name__ == "__main__":
    unittest.main()
