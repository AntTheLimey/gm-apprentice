#!/usr/bin/env python3
"""The D&D 2024 creature files hold every SRD 5.2.1 creature as a full block.

`scripts/srd-monster-enricher.py` writes `monsters-cr*.md`, `animals-*.md`
and the `monsters.md` index from the SRD transcription, mended from the
official PDF. These tests read the shipped files; the check against the
transcription itself runs only where that checkout exists.

Run: python3 tests/test_dnd_creatures_reference.py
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
SRC = Path.home() / "PROJECTS" / "reference-srds" / "dnd-5e-2024-srd" / "src"
LOOKUP = ROOT / "skills" / "shared" / "scripts" / "rules_lookup.py"
FIXTURE = Path(__file__).resolve().parent / "fixtures" / "dnd-creature-entries.json"
GENERATOR = ROOT / "scripts" / "srd-monster-enricher.py"
MAX_BYTES = 25 * 1024
HEAD_RE = re.compile(r"^\*\*(?P<name>[^*]+)\*\* \| [^|]+ \| [TSMLHG/]+ \| "
                     r"CR (?P<cr>[\d/]+) \([\d,]+ XP\)$")
STAT_LINES = ("Saves: ", "Senses: ", "Skills: ", "Resistances: ",
              "Immunities: ", "Vulnerabilities: ", "Gear: ", "Languages: ",
              "Legendary Action Uses: ")
PREFIXES = (("- [B] ", "bonus"), ("- [R] ", "reactions"),
            ("- [L] ", "legendary"), ("Multiattack: ", "actions"),
            ("- ", "actions"))
SPELL_HEAD_RE = re.compile(
    r"^Spellcasting \((?:STR|DEX|CON|INT|WIS|CHA)(?:, DC \d+)?\)$")


def norm(text):
    """Letters and digits only, lowercased: the normalisation
    scripts/srd-monster-enricher.py hashes for the fixture."""
    return re.sub(r"[^0-9a-z]", "", text.lower())


def words_hash(text):
    return hashlib.sha256(norm(text).encode()).hexdigest()[:16]


def monster_files():
    return sorted(p for p in DND.glob("monsters-*.md"))


def animal_files():
    return sorted(DND.glob("animals*.md"))


def creature_files():
    return monster_files() + animal_files()


def blocks(path):
    """name -> block lines, for one file."""
    out = {}
    for para in path.read_text(encoding="utf-8").split("\n\n"):
        lines = para.strip("\n").split("\n")
        if HEAD_RE.match(lines[0]):
            out[HEAD_RE.match(lines[0])["name"]] = lines
    return out


def all_blocks():
    out = {}
    for path in creature_files():
        for name, lines in blocks(path).items():
            assert name not in out, f"{name} appears twice"
            out[name] = lines
    return out


def entries(lines):
    """[section, name, text] of a block's traits and actions, in order."""
    out = []
    for line in lines[3:]:
        if line.startswith(STAT_LINES):
            continue
        key, body = "traits", line
        for prefix, section in PREFIXES:
            if line.startswith(prefix):
                key = section
                body = line if prefix == "Multiattack: " else line[len(prefix):]
                break
        name, _, text = body.partition(": ")
        if SPELL_HEAD_RE.match(name):
            name = "Spellcasting"
        out.append([key, name, text])
    return out


def fixture_mismatches(got):
    """(creature, section, entry) of every entry whose words differ from
    the fixture's hash; a creature whose entries differ in name or order
    is one ("creature", "", "") item."""
    want = json.loads(FIXTURE.read_text(encoding="utf-8"))
    if sorted(got) != sorted(want):
        return [("creatures", "", "")]
    bad = []
    for name, lines in got.items():
        have = entries(lines)
        if [e[:2] for e in have] != [w[:2] for w in want[name]]:
            bad.append((name, "", ""))
            continue
        for (key, entry, text), (_k, _e, size, digest) in zip(
                have, want[name]):
            words = norm(text)
            if (len(words), words_hash(text)) != (size, digest):
                bad.append((name, key, entry))
    return bad


class CreatureFiles(unittest.TestCase):
    def test_animals_are_split_by_letter_and_no_animals_md_remains(self):
        self.assertFalse((DND / "animals.md").exists())
        names = [p.name for p in animal_files()]
        self.assertGreater(len(names), 1)
        for name in names:
            self.assertRegex(name, r"^animals-[a-z]-[a-z]\.md$")

    def test_creature_counts(self):
        got = all_blocks()
        self.assertEqual(len(got), 330)
        animals = sum(len(blocks(p)) for p in animal_files())
        self.assertEqual(animals, 95)

    def test_files_stay_under_the_size_cap(self):
        for path in creature_files() + [DND / "monsters.md"]:
            self.assertLessEqual(path.stat().st_size, MAX_BYTES, path.name)

    def test_generated_files_name_their_generator(self):
        for path in creature_files() + [DND / "monsters.md"]:
            first = path.read_text(encoding="utf-8").splitlines()[0]
            self.assertIn("scripts/srd-monster-enricher.py", first, path.name)

    def test_every_paragraph_is_a_heading_or_a_whole_block(self):
        """No blank line inside a block: every paragraph after the file's
        header is a CR heading or starts with a creature's lead line."""
        for path in creature_files():
            text = path.read_text(encoding="utf-8")
            body = text[text.index("\n## "):]
            for para in body.strip().split("\n\n"):
                first = para.split("\n")[0]
                self.assertTrue(first.startswith("## CR ")
                                or HEAD_RE.match(first), (path.name, first))
                if HEAD_RE.match(first):
                    lines = para.split("\n")
                    self.assertRegex(lines[1], r"^AC \d+ \| HP ")
                    self.assertRegex(lines[2], r"^STR \d+ DEX \d+ CON \d+ "
                                               r"INT \d+ WIS \d+ CHA \d+$")

    def test_no_cr_is_split_across_monster_files_but_by_letter(self):
        owners = {}
        for path in monster_files():
            for cr in re.findall(r"^## CR ([\d/]+)",
                                 path.read_text(encoding="utf-8"), re.M):
                owners.setdefault(cr, []).append(path)
        for cr, paths in owners.items():
            if len(paths) == 1:
                continue
            seen = {}
            for path in paths:
                self.assertRegex(path.stem, r"-[a-z]-[a-z]$", path.name)
                for name in blocks(path):
                    owner = seen.setdefault(name[0], path.name)
                    self.assertEqual(owner, path.name, (cr, name))

    def test_monster_file_names_give_their_crs(self):
        def as_file(cr):
            n, _, d = cr.partition("/")
            value = int(n) / int(d) if d else int(n)
            return str(value) if d else n
        for path in monster_files():
            crs = re.findall(r"^## CR ([\d/]+)",
                             path.read_text(encoding="utf-8"), re.M)
            m = re.fullmatch(r"monsters-cr([\d.]+)(?:-([\d.]+))?(?:-[a-z]-[a-z])?",
                             path.stem)
            self.assertIsNotNone(m, path.name)
            self.assertEqual(m.group(1), as_file(crs[0]), path.name)
            self.assertEqual(m.group(2) or m.group(1), as_file(crs[-1]),
                             path.name)

    def test_no_first_letter_is_split_across_animal_files(self):
        seen = {}
        for path in animal_files():
            names = sorted(blocks(path))
            m = re.fullmatch(r"animals-([a-z])-([a-z])", path.stem)
            self.assertEqual((names[0][0].lower(), names[-1][0].lower()),
                             m.groups(), path.name)
            for name in names:
                self.assertEqual(seen.setdefault(name[0], path.name),
                                 path.name, name)

    def test_index_lists_every_creature_once_with_its_file(self):
        index = (DND / "monsters.md").read_text(encoding="utf-8")
        self.assertIn("## Response Templates", index)
        self.assertIn("**Initiative:**", index)
        self.assertIn("330 creatures from SRD 5.2.1", index)
        for path in creature_files():
            self.assertIn(f"`{path.name}`", index.split("\n## ")[0])
        rows = dict(re.findall(r"^- \*\*([^*]+)\*\* \| [^|]+ \| [TSMLHG/]+ "
                               r"\| `([^`]+)`$", index, re.M))
        got = {}
        for path in creature_files():
            for name in blocks(path):
                got[name] = path.name
        self.assertEqual(rows, got)


class CreatureBlocks(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.blocks = {n: "\n".join(b) for n, b in all_blocks().items()}

    def test_the_wolfs_bite_keeps_its_prone_rider(self):
        self.assertIn("- Bite: +4, 1d6+2 piercing. If the target is a Medium "
                      "or smaller creature, it has the Prone condition.",
                      self.blocks["Wolf"])

    def test_the_bandit_captain_shows_its_skills_gear_and_parry(self):
        block = self.blocks["Bandit Captain"]
        self.assertIn("\nSkills: Athletics +4, Deception +4\n", block)
        self.assertIn("\nLanguages: Common, Thieves' Cant\n", block)
        self.assertIn("\nGear: Pistol, Scimitar, Studded Leather Armor\n", block)
        self.assertIn("- [R] Parry: *Trigger:* The bandit is hit by a melee "
                      "attack roll while holding a weapon.", block)

    def test_the_priest_has_its_dc_in_the_header_and_the_text(self):
        self.assertIn("- Spellcasting (WIS, DC 13): The priest casts one of "
                      "the following spells, using Wisdom as the spellcasting "
                      "ability (spell save DC 13):", self.blocks["Priest"])

    def test_no_block_has_an_unknown_dc(self):
        for name, block in self.blocks.items():
            self.assertNotIn("DC ?", block, name)

    def test_legendary_creatures_carry_their_uses(self):
        red = self.blocks["Adult Red Dragon"]
        self.assertIn("\nLegendary Action Uses: 3 (4 in Lair). Immediately "
                      "after another creature's turn, the dragon can expend a "
                      "use", red)
        self.assertIn("- [L] Pounce: The dragon moves up to half its Speed, "
                      "and it makes one Rend attack.", red)
        self.assertIn("\nLegendary Action Uses: 3. Immediately",
                      self.blocks["Tarrasque"])
        uses = [n for n, b in self.blocks.items() if "- [L] " in b]
        self.assertEqual(len(uses), 30)
        for name in uses:
            self.assertIn("\nLegendary Action Uses: 3", self.blocks[name], name)

    def test_the_transcriptions_faults_are_mended(self):
        self.assertIn("*Hit or Miss:* The spear magically returns",
                      self.blocks["Ice Devil"])
        self.assertIn("*Fireball* (level 5 version)", self.blocks["Lich"])
        self.assertIn("Common plus three other languages", self.blocks["Mage"])
        self.assertIn("Gear: Chain Shirt, Javelins (6), Morningstar",
                      self.blocks["Bugbear Stalker"])
        self.assertIn("the Grappled condition (escape DC 14)",
                      self.blocks["Vampire"])
        self.assertNotIn("**At Will:**", self.blocks["Imp"])
        self.assertIn("CR 0 (10 XP)", self.blocks["Bat"].split("\n")[0])
        self.assertIn("CR 0 (0 XP)", self.blocks["Seahorse"].split("\n")[0])
        self.assertIn("- [R] Ink Cloud (1/Day): *Trigger:* A creature ends "
                      "its turn within 5 feet of the octopus",
                      self.blocks["Octopus"])
        for name, block in self.blocks.items():
            for bad in ("|XPHB|", "Hitom", "1e/Day", "DM's", " x 3"):
                self.assertNotIn(bad, block, name)

    def test_every_entry_matches_its_fixture_hash(self):
        """Runs in CI: each trait and action, in order, hashes to the
        generator's fixture, its compact attack roll and damage included,
        so a dropped rider or entry or a changed die fails."""
        self.assertEqual(fixture_mismatches(all_blocks()), [])

    def test_a_changed_attack_die_fails_the_fixture(self):
        got = all_blocks()
        tree = got["Awakened Tree"]
        slam = next(i for i, l in enumerate(tree) if l.startswith("- Slam:"))
        got["Awakened Tree"] = (tree[:slam]
                                + [tree[slam].replace("3d6+4", "2d8+4")]
                                + tree[slam + 1:])
        self.assertNotEqual(got["Awakened Tree"], tree)
        self.assertEqual(fixture_mismatches(got),
                         [("Awakened Tree", "actions", "Slam")])

    def test_the_sweep_against_the_pdf_is_mended(self):
        """Figures and a trait the transcription has wrong, against the
        SRD 5.2.1 PDF."""
        self.assertIn("- Slam: +6, reach 10 ft., 3d6+4 bludgeoning.",
                      self.blocks["Awakened Tree"])
        self.assertIn("- Beak: +4, 1d8+2 slashing.", self.blocks["Axe Beak"])
        for hag, dc in (("Green Hag", 11), ("Sea Hag", 11), ("Night Hag", 14)):
            self.assertIn("\nCoven Magic: While within 30 feet of at least "
                          "two hag allies,", self.blocks[hag])
            self.assertIn(f"(spell save DC {dc}): *Augury*", self.blocks[hag])


class Lookup(unittest.TestCase):
    def test_the_longest_creature_comes_back_whole(self):
        sizes = {n: len("\n".join(b)) for n, b in all_blocks().items()}
        longest = max(sizes, key=sizes.get)
        lines = all_blocks()[longest]
        out = subprocess.run(
            [sys.executable, str(LOOKUP), "dnd", longest, "--kind", "monster"],
            capture_output=True, text=True, check=True).stdout
        for line in lines:
            self.assertIn(line, out)


def enricher():
    """A fresh copy of the generator, so a test can swap its mend tables."""
    spec = importlib.util.spec_from_file_location("srd_monster_enricher",
                                                  GENERATOR)
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    mod.ENTRY_FIXES, mod.FIELD_FIXES = {}, {}
    mod.SAVE_FIXES, mod.PDF_REACTIONS, mod.PDF_TRAITS = {}, {}, {}
    return mod


def creature(**over):
    c = {"name": "Thing", "stats": dict.fromkeys(
             ("STR", "DEX", "CON", "INT", "WIS", "CHA"), 10),
         "saves": {}, "traits": [], "actions": [], "bonus": [],
         "reactions": [], "legendary": []}
    c.update(over)
    return c


class MendsFailLoudly(unittest.TestCase):
    """A mend whose target has changed upstream stops the generator rather
    than writing a wrong or doubled block."""

    def test_a_save_fix_checks_the_value_it_replaces(self):
        mod = enricher()
        mod.SAVE_FIXES = {"Thing": {"DEX": (0, 2)}}
        c = creature(saves={"DEX": 2})
        with self.assertRaisesRegex(mod.SourceError, "DEX save is \\+2"):
            mod.apply_pdf([c], {})
        c = creature()
        mod.apply_pdf([c], {})
        self.assertEqual(c["saves"], {"DEX": 2})

    def test_a_pdf_reaction_already_in_the_transcription_fails(self):
        mod = enricher()
        mod.PDF_REACTIONS = {"Thing": [("Parry", "*Trigger:* ...")]}
        c = creature(reactions=[("Parry", "The thing parries.")])
        with self.assertRaisesRegex(mod.SourceError, "already has"):
            mod.apply_pdf([c], {})

    def test_a_pdf_trait_already_there_or_with_no_anchor_fails(self):
        mod = enricher()
        mod.PDF_TRAITS = {"Thing": [("Amphibious", "Coven Magic", "x")]}
        with self.assertRaisesRegex(mod.SourceError, "no trait Amphibious"):
            mod.apply_pdf([creature()], {})
        had = creature(traits=[("Amphibious", "a"), ("Coven Magic", "b")])
        with self.assertRaisesRegex(mod.SourceError, "already has"):
            mod.apply_pdf([had], {})
        ok = creature(traits=[("Amphibious", "a"), ("Mimicry", "m")])
        mod.apply_pdf([ok], {})
        self.assertEqual([n for n, _t in ok["traits"]],
                         ["Amphibious", "Coven Magic", "Mimicry"])

    def test_a_spell_dc_with_nowhere_to_go_fails(self):
        mod = enricher()
        figures = {"thing": {"size": "Medium", "init": "+0", "init_score": 10,
                             "speed": "30 ft.", "spell_dc": "13"}}
        odd = creature(actions=[("Spellcasting", "The thing casts a spell.")])
        with self.assertRaisesRegex(mod.SourceError, "no 'as the spell"):
            mod.apply_figures(odd, figures)
        with self.assertRaisesRegex(mod.SourceError, "no Spellcasting"):
            mod.apply_figures(creature(), figures)
        ok = creature(actions=[("Spellcasting", "The thing casts, using Wisdom "
                                "as the spellcasting ability: x")])
        mod.apply_figures(ok, figures)
        self.assertIn("(spell save DC 13):", ok["actions"][0][1])


@unittest.skipUnless(SRC.exists(), "SRD transcription not checked out")
class Generator(unittest.TestCase):
    def test_runs_into_an_empty_directory(self):
        spec = importlib.util.spec_from_file_location("srd_monster_enricher",
                                                      GENERATOR)
        mod = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(mod)
        with tempfile.TemporaryDirectory() as tmp:
            out = Path(tmp)
            fixture = out / "fixture.json"
            code = mod.main(["srd-monster-enricher.py",
                             str(SRC / "12_MonstersA-Z.md"),
                             str(SRC / "13_Animals.md"), str(out),
                             "--fixture", str(fixture)])
            self.assertEqual(code, 0)
            made = sorted(p.name for p in out.glob("*.md"))
            shipped = sorted(p.name for p in creature_files()) + ["monsters.md"]
            self.assertEqual(made, sorted(shipped))
            # Bytes, so a CRLF write fails; a Windows checkout may hold CRLF.
            for name in made:
                got = (out / name).read_bytes()
                self.assertNotIn(b"\r", got, name)
                self.assertEqual(got, (DND / name).read_bytes().replace(
                    b"\r\n", b"\n"), name)
            got = fixture.read_bytes()
            self.assertNotIn(b"\r", got)
            self.assertEqual(got, FIXTURE.read_bytes().replace(b"\r\n", b"\n"))

    def test_a_creature_heading_at_another_level_fails_before_writing(self):
        """`## Awakened Tree` turned `#### Awakened Tree` once merged the
        tree into the shrub above it, silently."""
        mod = enricher()
        text = (SRC / "12_MonstersA-Z.md").read_text(encoding="utf-8")
        self.assertIn("\n## Awakened Tree\n", text)
        with tempfile.TemporaryDirectory() as tmp:
            src = Path(tmp) / "12_MonstersA-Z.md"
            src.write_text(text.replace("\n## Awakened Tree\n",
                                        "\n#### Awakened Tree\n"),
                           encoding="utf-8")
            out = Path(tmp) / "out"
            with self.assertRaisesRegex(mod.SourceError,
                                    "(?i)awakened (tree|shrub)"):
                mod.main(["srd-monster-enricher.py", str(src),
                          str(SRC / "13_Animals.md"), str(out)])
            self.assertFalse(out.exists())

    def test_a_repeated_section_fails_instead_of_dropping_the_first(self):
        mod = enricher()
        text = (SRC / "12_MonstersA-Z.md").read_text(encoding="utf-8")
        parts = text.split("\n## ", 2)
        one = parts[1]
        self.assertIn("\n### Actions\n", one)
        dup = one + "\n### Actions\n\n- **Extra.** Does a thing.\n"
        with self.assertRaisesRegex(mod.SourceError, "two 'Actions'"):
            mod.parse_creatures("## " + dup)


if __name__ == "__main__":
    unittest.main()
