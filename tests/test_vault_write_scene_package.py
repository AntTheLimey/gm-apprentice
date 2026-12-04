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

    def test_existing_backdrop_kept_unless_replace(self):
        self.run_cmd({"backdrop": "a.png"}, "--write")
        code, out = self.run_cmd({"backdrop": "b.png"}, "--write")
        self.assertIn("SKIP", out)
        self.assertIn('backdrop: "[[a.png]]"', self.text())
        self.run_cmd({"backdrop": "b.png"}, "--replace-backdrop", "--write")
        self.assertIn('backdrop: "[[b.png]]"', self.text())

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

    def test_unhide_at_a_place_also_clears_the_scene_wide_hidden(self):
        self.run_cmd({"hidden": ["Roy", "Meg"]}, "--write")
        code, out = self.run_cmd({"entities": ["Roy"], "unhide": ["Roy"]},
                                 "--place", "Mill", "--write")
        self.assertEqual(code, 0, out)
        text = self.text()
        self.assertIn('hidden:\n  - "[[Meg]]"', text)
        self.assertEqual(text.count('"[[Roy]]"'), 1, text)  # the block only
        self.assertIn('      - "[[Roy]]"', text)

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
        code, out = self.run_cmd({"handouts": ["Pictures/quay.png",
                                               "Pictures/gone.png"],
                                  "backdrop": "Pictures/quay.png"}, "--write")
        self.assertEqual(code, 0, out)
        text = self.text()
        self.assertIn('"[[Pictures/quay.png]]"', text)
        self.assertIn('backdrop: "[[Pictures/quay.png]]"', text)
        self.assertIn('"[[gone.png]]"', text)

    def test_picture_types_match_the_stage(self):
        js = (REPO / "tools" / "publish" / "lib" / "run-sheet"
              / "scene-save.js").read_text(encoding="utf-8")
        found = re.search(r"const PICTURE_EXTS = \[([^\]]*)\]", js)
        self.assertIsNotNone(found)
        exts = tuple(re.findall(r"'([^']+)'", found.group(1)))
        self.assertEqual(exts, vw.PICTURE_EXTS)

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

    def test_picture_paths_become_bare_file_links(self):
        self.run_cmd({"maps": [f"{LYON}/calcutta-1814-map-player.svg"],
                      "handouts": ["[[a.png]]"]}, "--write")
        text = self.text()
        self.assertIn('"[[calcutta-1814-map-player.svg]]"', text)
        self.assertIn('"[[a.png]]"', text)
        self.assertNotIn("Chapters/", text.split("---")[1])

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
