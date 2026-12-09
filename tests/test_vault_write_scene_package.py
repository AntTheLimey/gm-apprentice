#!/usr/bin/env python3
"""vault_write.py scene-package."""

import io
import json
import re
import shutil
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

REPO = Path(__file__).resolve().parent.parent
SCRIPTS = REPO / "skills" / "shared" / "scripts"
sys.path.insert(0, str(SCRIPTS))

import vault_write as vw  # noqa: E402

LYON = "Chapters/Chapter 2 - Lyon"
SCENE = f"{LYON}/Scenes/The Docks.md"
HEAD = ('---\ntype: scene\nchapter: "[[Chapter 2 - Lyon]]"\nstatus: planned\n'
        "played_in: []\nentities: []\nlocations: []\nmaps: []\n"
        'handouts: []\nbackdrop: ""\nmade_at: prep\nplaces: {}\ntags: []\n'
        "---\n\nBody.\n")
CHAPTER = '---\ntype: chapter\ntitle: "Lyon"\n---\n'


def make_vault(case, scene=HEAD):
    vault = Path(tempfile.mkdtemp(prefix="vw-pkg-"))
    case.addCleanup(shutil.rmtree, vault, ignore_errors=True)
    for rel, text in ((f"{LYON}/Lyon.md", CHAPTER), (SCENE, scene)):
        path = vault / rel
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(text.encode("utf-8"))
    return vault


class ScenePackage(unittest.TestCase):
    def setUp(self):
        self.vault = make_vault(self)

    def run_cmd(self, package, *argv):
        out = io.StringIO()
        with mock.patch("sys.stdout", out), mock.patch("sys.stderr",
                                                       io.StringIO()):
            code = vw.main([str(self.vault), "scene-package", "--scene",
                            "The Docks", *argv], stdin=json.dumps(package))
        return code, out.getvalue()

    def text(self):
        return (self.vault / SCENE).read_text(encoding="utf-8")

    def test_adds_links_without_duplicates(self):
        pkg = {"entities": ["Roy", "[[Roy]]", "NPCs/Roy.md"],
               "locations": ["The Docks"], "made_at": "table"}
        code, out = self.run_cmd(pkg, "--write")
        self.assertEqual(code, 0, out)
        self.run_cmd(pkg, "--write")
        text = self.text()
        self.assertEqual(text.count('"[[Roy]]"'), 1, text)
        self.assertIn('  - "[[The Docks]]"', text)
        self.assertIn("made_at: table", text)
        self.assertTrue(text.endswith("---\n\nBody.\n"))

    def test_never_removes(self):
        self.run_cmd({"entities": ["Roy"]}, "--write")
        self.run_cmd({"entities": ["Meg"], "handouts": []}, "--write")
        text = self.text()
        self.assertIn('"[[Roy]]"', text)
        self.assertIn('"[[Meg]]"', text)

    def test_place_block_for_hub_place(self):
        code, out = self.run_cmd({"entities": ["Roy"], "maps": ["m.svg"],
                                  "backdrop": "b.png"},
                                 "--place", "[[Old Quay]]", "--write")
        self.assertEqual(code, 0, out)
        text = self.text()
        self.assertIn('"[[Old Quay]]":', text)
        self.assertIn('      - "[[Roy]]"', text)
        self.assertIn('backdrop: "[[b.png]]"', text)
        self.assertIn("entities: []", text.split("places:")[0])

    def write(self, rel, text):
        path = self.vault / rel
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(text, encoding="utf-8")

    def test_a_place_note_keys_its_block_by_path(self):
        # Codex: a block keyed by name would also be read for a second
        # Quay added later; the place's path names only this one
        self.write("Locations/Quay.md", "---\ntype: location\n---\n")
        for place in ("Locations/Quay.md", "[[Quay]]", "quay"):
            with self.subTest(place=place):
                code, out = self.run_cmd({"entities": ["Roy"]}, "--place",
                                         place, "--write")
                self.assertEqual(code, 0, out)
                self.assertIn('  "[[Locations/Quay]]":\n', self.text())
                self.assertEqual(self.text().count("Quay]]\":"), 1)

    def test_an_older_name_key_is_kept_while_the_name_is_unique(self):
        self.write("Locations/Quay.md", "---\ntype: location\n---\n")
        (self.vault / SCENE).write_text(HEAD.replace(
            "places: {}", 'places:\n  "[[Quay]]":\n    entities:\n'
            '      - "[[Ann]]"'), encoding="utf-8")
        code, out = self.run_cmd({"entities": ["Roy"]}, "--place",
                                 "Locations/Quay.md", "--write")
        self.assertEqual(code, 0, out)
        self.assertIn('  "[[Quay]]":\n    entities:\n      - "[[Ann]]"\n'
                      '      - "[[Roy]]"\n', self.text())
        self.assertNotIn("Locations/Quay", self.text())
        # a second Quay: the old key names neither, so a save makes the
        # path key and leaves the old block alone
        self.write("Old/Quay.md", "---\ntype: location\n---\n")
        code, out = self.run_cmd({"entities": ["Bo"]}, "--place",
                                 "Locations/Quay.md", "--write")
        self.assertEqual(code, 0, out)
        old = self.text().split('"[[Locations/Quay]]":')[0]
        self.assertNotIn("[[Bo]]", old)
        self.assertIn('"[[Locations/Quay]]":\n    entities:\n'
                      '      - "[[Bo]]"', self.text())

    def test_a_place_name_two_notes_share_is_refused(self):
        for rel in ("Locations/Quay.md", "Old/Quay.md"):
            self.write(rel, "---\ntype: location\n---\n")
        before = self.text()
        code, out = self.run_cmd({"entities": ["Roy"]}, "--place", "Quay",
                                 "--write")
        self.assertEqual(code, 1, out)
        self.assertIn("pass its path", out)
        self.assertEqual(self.text(), before)

    def test_two_existing_places_survive_a_third(self):
        for place in ("Old Quay", "Mill"):
            self.run_cmd({"entities": [f"Who at {place}"],
                          "handouts": ["note.png"]},
                         "--place", place, "--write")
        code, out = self.run_cmd({"entities": ["Roy"]}, "--place", "Chapel",
                                 "--write")
        self.assertEqual(code, 0, out)
        self.run_cmd({"entities": ["More"]}, "--place", "Mill", "--write")
        text = self.text()
        for want in ('"[[Old Quay]]":', '"[[Mill]]":', '"[[Chapel]]":',
                     '"[[Who at Old Quay]]"', '"[[Who at Mill]]"',
                     '"[[More]]"', '"[[Roy]]"'):
            self.assertIn(want, text)
        self.assertEqual(text.count("[[note.png]]"), 2)

    def test_also_here_goes_in_the_situation_line(self):
        scene = HEAD.replace("Body.", "**Situation:** Rain on the quay.\n\n"
                             "**Starts it:** A shout.")
        self.vault = make_vault(self, scene)
        code, out = self.run_cmd({"also_here": ["Mahout Raj", "Old Tam"]},
                                 "--write")
        self.assertEqual(code, 0, out)
        want = ("**Situation:** Rain on the quay. Also here, with no note "
                "yet: Mahout Raj; Old Tam.\n")
        self.assertIn(want, self.text())
        self.run_cmd({"also_here": ["old tam", "Dee"]}, "--write")
        self.assertIn("yet: Mahout Raj; Old Tam; Dee.\n", self.text())
        code, out = self.run_cmd({"also_here": ["Dee"]}, "--write")
        self.assertIn("SKIP", out)
        self.assertEqual(self.text().count("Also here"), 1)

    def test_also_here_without_a_situation_line(self):
        code, out = self.run_cmd({"also_here": ["Raj"]}, "--write")
        self.assertEqual(code, 0, out)
        self.assertIn("---\n\n**Situation:** Also here, with no note yet: "
                      "Raj.\n\nBody.\n", self.text())

    def test_also_here_names_with_a_dot_or_comma_are_idempotent(self):
        scene = HEAD.replace("Body.", "**Situation:** Rain.")
        self.vault = make_vault(self, scene)
        pkg = {"also_here": ["Dr. Smith", "Raj, Jr."]}
        self.run_cmd(pkg, "--write")
        once = self.text()
        self.assertIn("yet: Dr. Smith; Raj, Jr.\n", once)
        code, out = self.run_cmd(pkg, "--write")
        self.assertIn("SKIP", out)
        self.assertEqual(self.text(), once)
        self.run_cmd({"also_here": ["Dr. Smith", "Eve"]}, "--write")
        self.assertIn("yet: Dr. Smith; Raj, Jr; Eve.\n", self.text())

    def test_also_here_goes_after_the_title(self):
        scene = HEAD.replace("Body.", "# The Docks\n\nBody.")
        self.vault = make_vault(self, scene)
        self.run_cmd({"also_here": ["Raj"]}, "--write")
        self.assertIn("# The Docks\n\n**Situation:** Also here, with no "
                      "note yet: Raj.\n\nBody.\n", self.text())

    def test_hidden_list_merges_and_a_place_block_holds_it(self):
        self.run_cmd({"hidden": ["Roy"]}, "--write")
        self.run_cmd({"hidden": ["Roy", "Meg"]}, "--write")
        self.run_cmd({"hidden": ["Ann"]}, "--place", "Mill", "--write")
        text = self.text()
        self.assertIn('hidden:\n  - "[[Roy]]"\n  - "[[Meg]]"', text)
        self.assertIn('    hidden:\n      - "[[Ann]]"', text)

    def test_root_picture_saved_without_dot_slash(self):
        # the Stage lists a root picture as ./plate.png; a note links it
        # [[plate.png]], never [[./plate.png]]
        (self.vault / "plate.png").write_bytes(b"root")
        code, out = self.run_cmd({"backdrop": "./plate.png",
                                  "handouts": ["/plate.png"]}, "--write")
        self.assertEqual(code, 0, out)
        text = self.text()
        self.assertIn('backdrop: "[[plate.png]]"', text)
        self.assertIn('  - "[[plate.png]]"', text)
        self.assertNotIn("./", text)

    def test_root_picture_shadowed_by_attachment_refused(self):
        (self.vault / "plate.png").write_bytes(b"root")
        (self.vault / "_attachments" / "maps").mkdir(parents=True)
        (self.vault / "_attachments" / "maps" / "Plate.png").write_bytes(b"x")
        before = self.text()
        code, out = self.run_cmd({"backdrop": "./plate.png"}, "--write")
        self.assertNotEqual(code, 0)
        self.assertIn("_attachments/maps/Plate.png", out)
        self.assertEqual(self.text(), before)
        # a bare name is the site's own reading: written as it is
        code, out = self.run_cmd({"backdrop": "plate.png"}, "--write")
        self.assertEqual(code, 0, out)
        self.assertIn('backdrop: "[[plate.png]]"', self.text())

    def test_missing_picture_in_a_folder_refused_never_bare(self):
        (self.vault / "_attachments").mkdir()
        (self.vault / "_attachments" / "plate.png").write_bytes(b"x")
        before = self.text()
        for pkg in ({"backdrop": "Old Maps/plate.png"},
                    {"handouts": ["./Old Maps/plate.png"]}):
            code, out = self.run_cmd(pkg, "--write")
            self.assertNotEqual(code, 0)
            self.assertIn("Old Maps/plate.png", out)
            self.assertEqual(self.text(), before)

    def test_existing_backdrop_kept_unless_replace(self):
        self.run_cmd({"backdrop": "a.png"}, "--write")
        code, out = self.run_cmd({"backdrop": "b.png"}, "--write")
        self.assertIn("SKIP", out)
        self.assertIn('backdrop: "[[a.png]]"', self.text())
        self.run_cmd({"backdrop": "b.png"}, "--replace-backdrop", "--write")
        self.assertIn('backdrop: "[[b.png]]"', self.text())

    def test_no_picture_marks_the_note_and_empties_its_backdrop(self):
        # #1041: the Stage's "No picture" is a marker on the note, so no inherited picture comes back
        self.run_cmd({"backdrop": "a.png"}, "--write")
        code, out = self.run_cmd({"entities": ["Roy"]}, "--no-picture", "--write")
        self.assertEqual(code, 0, out)
        self.assertIn("backdrop [[a.png]] -> (none)", out)
        self.assertIn("no_picture true", out)
        text = self.text()
        self.assertIn("no_picture: true", text)
        self.assertIn('backdrop: ""', text)
        self.assertNotIn("a.png", text)
        self.assertIn('"[[Roy]]"', text, "the rest of the package still goes in")
        # run again: nothing left to do
        code, out = self.run_cmd({}, "--no-picture", "--write")
        self.assertIn("SKIP", out)
        self.assertEqual(self.text(), text)
        self.assertEqual(self.text().count("no_picture"), 1)

    def test_no_picture_on_a_note_with_no_backdrop_still_writes_the_marker(self):
        code, out = self.run_cmd({}, "--no-picture", "--write")
        self.assertEqual(code, 0, out)
        self.assertIn("no_picture: true", self.text())

    def test_picture_back_clears_the_marker_and_only_when_it_is_there(self):
        before = self.text()
        code, out = self.run_cmd({}, "--picture-back", "--write")
        self.assertEqual(code, 0, out)
        self.assertEqual(self.text(), before, "no marker, nothing to clear")
        self.run_cmd({}, "--no-picture", "--write")
        code, out = self.run_cmd({}, "--picture-back", "--write")
        self.assertEqual(code, 0, out)
        self.assertIn("no_picture: false", self.text())
        self.assertNotIn("no_picture: true", self.text())

    def test_no_picture_and_a_backdrop_together_is_refused(self):
        self.run_cmd({"backdrop": "a.png"}, "--write")
        before = self.text()
        code, out = self.run_cmd({"backdrop": "b.png"}, "--no-picture", "--write")
        self.assertNotEqual(code, 0)
        self.assertIn("no-picture", out)
        self.assertEqual(self.text(), before)

    def test_no_picture_and_picture_back_together_is_refused(self):
        before = self.text()
        code, out = self.run_cmd({}, "--no-picture", "--picture-back", "--write")
        self.assertNotEqual(code, 0)
        self.assertEqual(self.text(), before)

    def test_no_picture_for_a_hub_place_marks_that_place_only(self):
        self.run_cmd({"backdrop": "a.png"}, "--place", "Mill", "--write")
        self.run_cmd({"backdrop": "b.png"}, "--place", "Quay", "--write")
        code, out = self.run_cmd({}, "--place", "Mill", "--no-picture", "--write")
        self.assertEqual(code, 0, out)
        self.assertIn("places [[Mill]] backdrop [[a.png]] -> (none)", out)
        text = self.text()
        self.assertNotIn("a.png", text)
        self.assertIn("[[b.png]]", text)
        self.assertEqual(text.count("no_picture: true"), 1)
        mill = text[text.index('"[[Mill]]"'):text.index('"[[Quay]]"')]
        self.assertIn("no_picture: true", mill)
        # a second save keeps the marker (the block is rewritten whole), and Back clears it there
        self.run_cmd({"entities": ["Roy"]}, "--place", "Mill", "--write")
        self.assertEqual(self.text().count("no_picture: true"), 1)
        code, out = self.run_cmd({}, "--place", "Mill", "--picture-back", "--write")
        self.assertEqual(code, 0, out)
        self.assertNotIn("no_picture: true", self.text())

    def test_picture_back_at_a_place_overrides_the_scene_wide_marker(self):
        self.run_cmd({}, "--no-picture", "--write")
        self.run_cmd({"entities": ["Roy"]}, "--place", "Mill", "--write")
        code, out = self.run_cmd({}, "--place", "Mill", "--picture-back", "--write")
        self.assertEqual(code, 0, out)
        text = self.text()
        self.assertRegex(text, r"(?m)^no_picture: true$", "the scene's own mark stays")
        self.assertIn("    no_picture: false", text)

    def test_name_is_set_once(self):
        self.run_cmd({"name": 'Margaret "Meg" C'}, "--write")
        self.run_cmd({"name": "Other"}, "--write")
        self.assertIn('name: "Margaret \\"Meg\\" C"', self.text())
        self.assertNotIn("Other", self.text())

    def test_anchor_in_a_touched_field_is_refused(self):
        scene = HEAD.replace("entities: []", "entities: &crew\n  - Roy")
        self.vault = make_vault(self, scene)
        before = self.text()
        code, out = self.run_cmd({"entities": ["Meg"]}, "--write")
        self.assertEqual(code, 1, out)
        self.assertIn("anchor", out)
        self.assertEqual(self.text(), before)
        # an anchor in a field the package leaves alone is no matter
        code, out = self.run_cmd({"maps": ["m.svg"]}, "--write")
        self.assertEqual(code, 0, out)
        # a quoted & or * is not an anchor
        scene = HEAD.replace("entities: []", 'entities:\n  - "[[Fish & *Chips]]"')
        self.vault = make_vault(self, scene)
        code, out = self.run_cmd({"entities": ["Meg"]}, "--write")
        self.assertEqual(code, 0, out)

    def test_ambiguous_stem_keeps_its_folders(self):
        for rel in ("NPCs/Roy.md", "Items/Roy.md", "NPCs/Meg.md"):
            path = self.vault / rel
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_text("---\ntype: npc\n---\n", encoding="utf-8")
        code, out = self.run_cmd({"entities": ["NPCs/Roy.md", "NPCs/Meg.md",
                                               "Elsewhere/Gone.md"]},
                                 "--write")
        self.assertEqual(code, 0, out)
        text = self.text()
        self.assertIn('"[[NPCs/Roy]]"', text)
        self.assertIn('"[[Meg]]"', text)
        self.assertIn('"[[Gone]]"', text)

    def test_block_scalar_field_is_refused_not_mangled(self):
        for shape in ("entities: >-\n  [[Roy]] and\n  [[Meg]]",
                      "entities: |\n  [[Roy]]", 'entities: "[[Roy]]"',
                      "entities: [\n  [[Roy]]\n]"):
            self.vault = make_vault(self, HEAD.replace("entities: []", shape))
            before = self.text()
            code, out = self.run_cmd({"entities": ["Ann"]}, "--write")
            self.assertEqual(code, 1, (shape, out))
            self.assertIn("ERROR", out)
            self.assertEqual(self.text(), before)
        for ok in ("entities: [ ]", "entities: []  # crew",
                   'entities:\n  - "[[Roy]]"  # first'):
            self.vault = make_vault(self, HEAD.replace("entities: []", ok))
            code, out = self.run_cmd({"entities": ["Ann"]}, "--write")
            self.assertEqual(code, 0, (ok, out))
            self.assertIn('"[[Ann]]"', self.text())

    def test_folded_entities_refused_preview_and_write(self):
        # Codex C3: a folded scalar holding a hand-written link
        shape = "entities: >-\n  [[A|Witness: Alice]]"
        self.vault = make_vault(self, HEAD.replace("entities: []", shape))
        before = self.text()
        for argv in ((), ("--write",)):
            code, out = self.run_cmd({"entities": ["B"]}, *argv)
            self.assertEqual(code, 1, out)
            self.assertIn("entities is not a list", out)
            self.assertNotIn("WOULD-ADD", out)
            self.assertEqual(self.text(), before)

    def test_column_zero_items_and_odd_scalars_refused(self):
        cases = (("entities: []", 'entities:\n- "[[Roy]]"',
                  {"entities": ["Ann"]}),
                 ('backdrop: ""', "backdrop: >-\n  [[b.png]]",
                  {"backdrop": "c.png"}),
                 ("made_at: prep", "made_at: |\n  prep",
                  {"made_at": "table"}))
        for old, shape, pkg in cases:
            self.vault = make_vault(self, HEAD.replace(old, shape))
            before = self.text()
            code, out = self.run_cmd(pkg, "--replace-backdrop", "--write")
            self.assertEqual(code, 1, (shape, out))
            self.assertEqual(self.text(), before)

    def test_places_block_odd_shape_refused(self):
        shape = 'places:\n  "[[Mill]]":\n    entities: >-\n      [[Roy]]'
        self.vault = make_vault(self, HEAD.replace("places: {}", shape))
        before = self.text()
        code, out = self.run_cmd({"entities": ["Ann"]}, "--place", "Mill",
                                 "--write")
        self.assertEqual(code, 1, out)
        self.assertEqual(self.text(), before)

    def test_lost_value_guard(self):
        have = {"entities": ["[[A]]"], "hidden": ["[[H]]"], "tags": ["x"]}
        vw.refuse_lost_values(have, {"entities": ["[[A]]", "[[B]]"],
                                     "hidden": [], "tags": ["x"]},
                              ["entities", "hidden"], ["[[H]]"], "n.md")
        for after in ({"entities": [">-", "[[B]]"], "hidden": ["[[H]]"],
                       "tags": ["x"]},
                      {"entities": ["[[A]]"], "hidden": [], "tags": ["x"]},
                      {"entities": ["[[A]]"], "hidden": ["[[H]]"]}):
            with self.assertRaises(vw.WriteError):
                vw.refuse_lost_values(have, after, ["entities", "hidden"],
                                      [], "n.md")
        # the reader takes a folded text for ">-": the lines still count
        with self.assertRaises(vw.WriteError):
            vw.refuse_lost_values(
                {"entities": ">-"}, {"entities": [">-", "[[B]]"]},
                ["entities"], [], "n.md",
                ["entities: >-", "  [[A|Witness: Alice]]"],
                ["entities:", '  - ">-"', '  - "[[B]]"'])

    def test_unhide_removes_only_those_links(self):
        self.run_cmd({"hidden": ["Roy", "Meg"]}, "--write")
        code, out = self.run_cmd({"unhide": ["Roy"], "entities": ["Roy"]},
                                 "--write")
        self.assertEqual(code, 0, out)
        text = self.text()
        self.assertIn('hidden:\n  - "[[Meg]]"', text)
        self.assertNotIn('hidden:\n  - "[[Roy]]"', text)
        self.run_cmd({"unhide": ["Meg"]}, "--write")
        self.assertIn("hidden: []", self.text())
        self.run_cmd({"hidden": ["Ann"]}, "--place", "Mill", "--write")
        self.run_cmd({"unhide": ["Ann"]}, "--place", "Mill", "--write")
        self.assertNotIn("[[Ann]]", self.text())

    def test_unhide_at_a_place_keeps_the_scene_wide_hold_elsewhere(self):
        # Codex: a hub's top-level hidden holds at every place; shown at
        # the Mill, Roy stays hidden at the others
        self.run_cmd({"hidden": ["Roy", "Meg"]}, "--write")
        code, out = self.run_cmd({"entities": ["Roy"], "unhide": ["Roy"]},
                                 "--place", "Mill", "--write")
        self.assertEqual(code, 0, out)
        text = self.text()
        self.assertIn('hidden:\n  - "[[Roy]]"\n  - "[[Meg]]"', text)
        self.assertIn('    shown:\n      - "[[Roy]]"', text)
        self.assertNotIn("[[Meg]]", text.split("shown:")[1].split("backdrop")[0])
        # saved again: no second entry, nothing to write
        code, out = self.run_cmd({"entities": ["Roy"], "unhide": ["Roy"]},
                                 "--place", "Mill", "--write")
        self.assertEqual(code, 0, out)
        self.assertEqual(self.text(), text)
        # another place reads its block back with no shown
        self.run_cmd({"entities": ["Ann"]}, "--place", "Quay", "--write")
        quay = self.text().split('"[[Quay]]":')[1]
        self.assertNotIn("shown", quay)

    def test_unhide_at_a_place_shows_only_the_one_asked_for(self):
        # CodeRabbit: a hidden item naming two people ("[[Alice]], [[Bob]]")
        # shown at the Mill for Alice lifts Bob's hold nowhere
        self.vault.joinpath(SCENE).write_text(HEAD.replace(
            "entities: []", 'entities: []\nhidden:\n  - "[[Alice]], [[Bob]]"'),
            encoding="utf-8")
        code, out = self.run_cmd({"unhide": ["Alice"]}, "--place", "Mill",
                                 "--write")
        self.assertEqual(code, 0, out)
        shown = self.text().split("shown:")[1].split("backdrop")[0]
        self.assertIn("[[Alice]]", shown)
        self.assertNotIn("[[Bob]]", shown)

    def test_unhide_matches_by_note_identity(self):
        # Codex M2: [[Characters/Alice]] goes with [[Alice]], both Alice's
        note = self.vault / "Characters" / "Alice.md"
        note.parent.mkdir(parents=True)
        note.write_text("---\ntype: npc\n---\n", encoding="utf-8")
        self.vault.joinpath(SCENE).write_text(HEAD.replace(
            "entities: []", 'entities: []\nhidden:\n  - "[[Characters/Alice]]"'
            '\n  - "[[Meg]]"'), encoding="utf-8")
        code, out = self.run_cmd({"entities": ["Characters/Alice.md"],
                                  "unhide": ["[[Alice]]"]}, "--write")
        self.assertEqual(code, 0, out)
        self.assertIn('hidden:\n  - "[[Meg]]"\n', self.text())
        self.assertNotIn("Characters/Alice", self.text())

    def test_unhide_ignores_copies_in_folders_the_reader_skips(self):
        # PRENTICE M2: Obsidian's .trash (or _archive, _Templates) copy of
        # Alice is no second Alice to the Stage, so [[Alice]] is still hers
        for skipped in (".trash", "_archive", "_Templates", "Old/.trash"):
            with self.subTest(skipped=skipped):
                self.vault = make_vault(self)
                for rel in ("Characters/Alice.md", f"{skipped}/Alice.md"):
                    path = self.vault / rel
                    path.parent.mkdir(parents=True, exist_ok=True)
                    path.write_text("---\ntype: npc\n---\n",
                                    encoding="utf-8")
                self.vault.joinpath(SCENE).write_text(HEAD.replace(
                    "entities: []",
                    'entities: []\nhidden:\n  - "[[Characters/Alice]]"'),
                    encoding="utf-8")
                code, out = self.run_cmd({"entities": ["Characters/Alice.md"],
                                          "unhide": ["[[Alice]]"]}, "--write")
                self.assertEqual(code, 0, out)
                self.assertIn("\nhidden: []\n", self.text())

    def test_unhide_follows_a_note_alias_as_the_stage_does(self):
        # Codex: [[The Woman]] is Alice's alias; the Stage shows Alice for
        # it, so revealing Alice lifts that hold too
        note = self.vault / "Characters" / "Alice.md"
        note.parent.mkdir(parents=True)
        note.write_text("---\ntype: npc\naliases: [The Woman]\n"
                        "gm_aliases: Mrs X\n---\n", encoding="utf-8")
        self.vault.joinpath(SCENE).write_text(HEAD.replace(
            "entities: []", 'entities: []\nhidden:\n  - "[[The Woman]]"'
            '\n  - "[[Mrs X]]"\n  - "[[Meg]]"'), encoding="utf-8")
        code, out = self.run_cmd({"entities": ["Characters/Alice.md"],
                                  "unhide": ["Characters/Alice.md"]},
                                 "--write")
        self.assertEqual(code, 0, out)
        self.assertIn('hidden:\n  - "[[Meg]]"\n', self.text())

    def test_an_alias_never_wins_over_a_file_name(self):
        # [[Bob]] is the note Bob.md, even when Alice lists Bob as an alias
        for rel, fm in (("Characters/Alice.md", "aliases: [Bob]\n"),
                        ("Characters/Bob.md", "")):
            path = self.vault / rel
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_text(f"---\ntype: npc\n{fm}---\n", encoding="utf-8")
        self.vault.joinpath(SCENE).write_text(HEAD.replace(
            "entities: []", 'entities: []\nhidden:\n  - "[[Bob]]"'),
            encoding="utf-8")
        code, out = self.run_cmd({"entities": ["Characters/Alice.md"],
                                  "unhide": ["Characters/Alice.md"]},
                                 "--write")
        self.assertEqual(code, 0, out)
        self.assertIn('hidden:\n  - "[[Bob]]"', self.text())

    def test_unhide_never_takes_another_note_of_that_name(self):
        for rel in ("Characters/Alice.md", "NPCs/Alice.md"):
            path = self.vault / rel
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_text("---\ntype: npc\n---\n", encoding="utf-8")
        self.vault.joinpath(SCENE).write_text(HEAD.replace(
            "entities: []", 'entities: []\nhidden:\n  - "[[NPCs/Alice]]"'),
            encoding="utf-8")
        code, out = self.run_cmd({"entities": ["Characters/Alice.md"],
                                  "unhide": ["Characters/Alice.md"]},
                                 "--write")
        self.assertEqual(code, 0, out)
        self.assertIn('hidden:\n  - "[[NPCs/Alice]]"', self.text())

    def test_a_single_value_hidden_saves_when_hidden_is_not_changing(self):
        # PRENTICE M4: only an unhide that removes someone touches hidden
        self.vault = make_vault(self, HEAD.replace(
            "entities: []", 'entities: []\nhidden: "[[Cultist]]"'))
        code, out = self.run_cmd({"entities": ["Roy"], "unhide": ["Roy"]},
                                 "--write")
        self.assertEqual(code, 0, out)
        self.assertIn('hidden: "[[Cultist]]"', self.text())
        self.assertIn('"[[Roy]]"', self.text())
        before = self.text()
        code, out = self.run_cmd({"unhide": ["Cultist"]}, "--write")
        self.assertEqual(code, 1, out)
        self.assertEqual(self.text(), before)

    def test_a_key_spelled_another_way_is_refused_not_doubled(self):
        # Codex C3: a quoted "entities" (or `entities :`) is the reader's
        # entities; appending another would make a duplicate key
        for spelling in ('"entities": ["[[Ann]]"]', "'entities': []",
                         'entities : ["[[Ann]]"]'):
            with self.subTest(spelling=spelling):
                self.vault = make_vault(self, HEAD.replace(
                    "entities: []", spelling))
                before = self.text()
                code, out = self.run_cmd({"entities": ["Roy"]})
                self.assertEqual(code, 1, out)
                code, out = self.run_cmd({"entities": ["Roy"]}, "--write")
                self.assertEqual(code, 1, out)
                self.assertEqual(self.text(), before)

    def test_the_stage_reader_refuses_a_doubled_key(self):
        # the last guard reads both texts with the Stage's own reader
        before = HEAD.replace("entities: []", '"entities": ["[[Ann]]"]')
        after = before.replace("tags: []", 'tags: []\nentities:\n  - "[[Roy]]"')
        ident = vw.text_identity
        with self.assertRaisesRegex(vw.WriteError, "(?i)could not read.*dup"):
            vw.refuse_reader_loss(before, after, ["entities"], set(), ident,
                                  "n.md")
        vw.refuse_reader_loss(before, before.replace(
            '["[[Ann]]"]', '["[[Ann]]", "[[Roy]]"]'), ["entities"], set(),
            ident, "n.md")

    def test_a_value_the_stage_reads_another_way_is_refused(self):
        # an item that is not a name would be flattened to text, and YAML
        # the Stage cannot read is not written into
        for shape in ("entities:\n  - a: 1", "entities:\n  - - x",
                      "entities: []\nname: Hello: world"):
            with self.subTest(shape=shape):
                self.vault = make_vault(self, HEAD.replace(
                    "entities: []", shape))
                before = self.text()
                code, out = self.run_cmd({"entities": ["Roy"]}, "--write")
                self.assertEqual(code, 1, out)
                self.assertIn("Stage", out)
                self.assertEqual(self.text(), before)

    def test_an_unquoted_link_item_is_kept(self):
        # `- [[A]]` reads as a list in a list; written back quoted, the
        # Stage still reads the link
        self.vault = make_vault(self, HEAD.replace(
            "entities: []", "entities:\n  - [[Ann]]"))
        code, out = self.run_cmd({"entities": ["Roy"]}, "--write")
        self.assertEqual(code, 0, out)
        self.assertIn('  - "[[Ann]]"\n  - "[[Roy]]"', self.text())

    def test_no_publish_tool_no_write(self):
        before = self.text()
        with mock.patch.object(vw.vl, "reader_frontmatter",
                               side_effect=vw.vl.PublishToolUnavailable("x")):
            code, out = self.run_cmd({"entities": ["Roy"]}, "--write")
        self.assertEqual(code, 1, out)
        self.assertIn("publish tool", out)
        self.assertEqual(self.text(), before)

    def test_an_odd_top_level_list_does_not_block_a_place_save(self):
        self.vault = make_vault(self, HEAD.replace(
            "entities: []", 'entities: "[[Roy]]"'))
        code, out = self.run_cmd({"entities": ["Ann"]}, "--place", "Mill",
                                 "--write")
        self.assertEqual(code, 0, out)
        self.assertIn('entities: "[[Roy]]"', self.text())

    def test_a_picture_in_a_folder_keeps_its_vault_path(self):
        pic = self.vault / "Pictures" / "quay.png"
        pic.parent.mkdir(parents=True)
        pic.write_bytes(b"x")
        code, out = self.run_cmd({"handouts": ["Pictures/quay.png"],
                                  "backdrop": "Pictures/quay.png"}, "--write")
        self.assertEqual(code, 0, out)
        text = self.text()
        self.assertIn('"[[Pictures/quay.png]]"', text)
        self.assertIn('backdrop: "[[Pictures/quay.png]]"', text)
        # one not there is refused, never linked by its bare name
        code, out = self.run_cmd({"handouts": ["Pictures/gone.png"]},
                                 "--write")
        self.assertNotEqual(code, 0)
        self.assertIn("Pictures/gone.png", out)
        self.assertNotIn("gone.png", self.text())

    def test_picture_types_match_the_run_sheet(self):
        # the picture types the run sheet serves (server.js PICTURE_TYPES)
        js = (REPO / "tools" / "publish" / "lib" / "run-sheet"
              / "server.js").read_text(encoding="utf-8")
        found = re.search(r"const PICTURE_TYPES = \{([^}]*)\}", js)
        self.assertIsNotNone(found)
        exts = set(re.findall(r"'\.([a-z]+)':", found.group(1)))
        self.assertEqual(exts, set(vw.PICTURE_EXTS))

    def test_also_here_refused_with_a_place(self):
        code, out = self.run_cmd({"also_here": ["Raj"]}, "--place", "Mill")
        self.assertEqual(code, 1, out)

    def test_existing_items_kept_verbatim(self):
        scene = HEAD.replace("entities: []",
                             'entities:\n  - "[[Roy|the Sergeant]]"\n  - Meg')
        self.vault = make_vault(self, scene)
        code, out = self.run_cmd({"entities": ["Roy", "Ann"]}, "--write")
        self.assertEqual(code, 0, out)
        text = self.text()
        self.assertIn('"[[Roy|the Sergeant]]"', text)
        self.assertIn('  - "Meg"', text)
        self.assertNotIn('"[[Meg]]"', text)
        self.assertEqual(text.count("[[Roy"), 1)
        self.assertIn('"[[Ann]]"', text)

    def test_place_items_kept_verbatim_and_backdrop_replace_row(self):
        self.run_cmd({"entities": ["Roy|the Sergeant"], "backdrop": "a.png"},
                     "--place", "Mill", "--write")
        code, out = self.run_cmd({"entities": ["Roy"], "backdrop": "b.png"},
                                 "--place", "Mill", "--replace-backdrop",
                                 "--write")
        self.assertEqual(code, 0, out)
        self.assertIn("[[Mill]] backdrop [[a.png]] -> [[b.png]]", out)
        self.assertEqual(self.text().count("[[Roy"), 1)

    def test_place_awkward_names_round_trip(self):
        place = 'Margaret "Meg" Cavendish\'s Mill ä'
        names = ["Roy's Register", "Wächter", 'Meg "Cavendish"']
        for _ in range(2):
            code, out = self.run_cmd({"entities": names}, "--place", place,
                                     "--write")
            self.assertEqual(code, 0, out)
        code, out = self.run_cmd({"entities": ["New"]}, "--place", "Other",
                                 "--write")
        self.assertEqual(code, 0, out)
        text = self.text()
        for n in names:
            self.assertEqual(text.count(vw.vl.yaml_scalar(f"[[{n}]]")), 1)
        self.assertIn(vw.vl.yaml_scalar(f"[[{place}]]") + ":", text)

    def test_unreadable_places_block_refused_untouched(self):
        odd = HEAD.replace("places: {}", 'places: {"[[A]]": {entities: []}}')
        self.vault = make_vault(self, odd)
        code, out = self.run_cmd({"entities": ["Roy"]}, "--place", "B",
                                 "--write")
        self.assertEqual(code, 1, out)
        self.assertEqual(self.text(), odd)

    def test_picture_links_bare_stay_bare_paths_that_miss_are_refused(self):
        code, out = self.run_cmd({"handouts": ["[[a.png]]"]}, "--write")
        self.assertEqual(code, 0, out)
        self.assertIn('"[[a.png]]"', self.text())
        code, out = self.run_cmd(
            {"maps": [f"{LYON}/calcutta-1814-map-player.svg"]}, "--write")
        self.assertNotEqual(code, 0)
        self.assertNotIn("calcutta", self.text())

    def test_awkward_names_round_trip(self):
        names = ["Roy's Register", "Harmonische_Wächter",
                 'Margaret "Meg" Cavendish']
        code, out = self.run_cmd({"entities": names}, "--write")
        self.assertEqual(code, 0, out)
        have = vw.vl.extract_frontmatter(self.text())
        self.assertEqual(vw.vl.link_targets(have["entities"]), names)

    def test_preview_writes_nothing(self):
        before = self.text()
        code, out = self.run_cmd({"entities": ["Roy"]})
        self.assertEqual(code, 0, out)
        self.assertIn("WOULD-ADD", out)
        self.assertIn("Roy", out)
        self.assertEqual(self.text(), before)

    def test_bad_made_at_refused(self):
        code, out = self.run_cmd({"made_at": "later"}, "--write")
        self.assertEqual(code, 1)
        self.assertIn("made_at", out)

    def test_batch_op(self):
        block = ('=== scene-package --scene "The Docks"\n'
                 + json.dumps({"entities": ["Roy"], "made_at": "table"})
                 + "\n")
        f = self.vault / "pkg-batch.txt"
        f.write_text(block, encoding="utf-8")
        out = io.StringIO()
        with mock.patch("sys.stdout", out):
            code = vw.main([str(self.vault), "batch", str(f), "--write"])
        self.assertEqual(code, 0, out.getvalue())
        self.assertIn('"[[Roy]]"', self.text())

    def test_batch_creates_and_packages_one_scene(self):
        block = ('=== scene-new --chapter "Lyon" --title "The Market"\n'
                 '=== scene-package --scene "The Market"\n'
                 + json.dumps({"entities": ["Roy"], "made_at": "table"})
                 + "\n")
        f = self.vault / "new-pkg-batch.txt"
        f.write_text(block, encoding="utf-8")
        out = io.StringIO()
        with mock.patch("sys.stdout", out):
            code = vw.main([str(self.vault), "batch", str(f), "--write"])
        self.assertEqual(code, 0, out.getvalue())
        text = (self.vault / LYON / "Scenes" / "The Market.md").read_text(
            encoding="utf-8")
        self.assertIn('"[[Roy]]"', text)
        self.assertIn("made_at: table", text)


if __name__ == "__main__":
    unittest.main()
