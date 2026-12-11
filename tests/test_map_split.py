"""gma map-split: map plates found inside notes, filed as maps."""

import contextlib
import io
import shutil
import struct
import sys
import tempfile
import unittest
import zlib
from pathlib import Path

SCRIPTS = Path(__file__).resolve().parent.parent / "skills" / "shared" / "scripts"
sys.path.insert(0, str(SCRIPTS))

import map_split  # noqa: E402
import vaultlib as vl  # noqa: E402


def png(w, h):
    def chunk(kind, data):
        return (struct.pack(">I", len(data)) + kind + data
                + struct.pack(">I", zlib.crc32(kind + data)))
    return (b"\x89PNG\r\n\x1a\n"
            + chunk(b"IHDR", struct.pack(">IIBBBBB", w, h, 8, 2, 0, 0, 0))
            + chunk(b"IEND", b""))


def note(name, kind, body):
    return f"---\nname: {name}\ntype: {kind}\ncanon_status: CANON\n---\n\n{body}"


class MapSplitTests(unittest.TestCase):
    def setUp(self):
        self.vault = Path(tempfile.mkdtemp(prefix="map-split-"))
        self.addCleanup(shutil.rmtree, self.vault, ignore_errors=True)
        # A site that publishes every note, unless a test says otherwise.
        orig = map_split._published_notes
        map_split._published_notes = lambda v: {
            p.relative_to(v).as_posix() for p in v.rglob("*.md")}
        self.addCleanup(setattr, map_split, "_published_notes", orig)
        (self.vault / "Documents").mkdir()
        (self.vault / "Documents" / "Letter.md").write_text(
            note("Letter", "document", "Text.\n"))

    def put(self, rel, text):
        p = self.vault / rel
        p.parent.mkdir(parents=True, exist_ok=True)
        if isinstance(text, bytes):
            p.write_bytes(text)
        else:
            p.write_bytes(text.encode())

    def run_cli(self, *args):
        out = io.StringIO()
        with contextlib.redirect_stdout(out):
            code = map_split.main([str(self.vault), *args])
        return code, out.getvalue()

    def fm(self, rel):
        return vl.extract_frontmatter((self.vault / rel).read_text())

    def test_plate_in_location_is_filed_and_removed(self):
        self.put("_attachments/quay-map.png", png(2000, 1000))
        body = "Intro.\r\n\r\n![[quay-map.png]]\r\n\r\nMore.\r\n"
        self.put("Locations/Harrow Quay.md", note("Harrow Quay", "location",
                                                   "").replace("\n", "\r\n") + body)
        before = (self.vault / "Locations/Harrow Quay.md").read_bytes()
        code, out = self.run_cli()
        self.assertEqual(code, 0, out)
        self.assertIn("WOULD-CREATE\tDocuments/Quay map.md", out)
        self.assertIn("WOULD-REMOVE\tLocations/Harrow Quay.md", out)
        self.assertFalse((self.vault / "Documents/Quay map.md").exists())
        self.assertEqual((self.vault / "Locations/Harrow Quay.md").read_bytes(), before)
        code, out = self.run_cli("--write")
        self.assertEqual(code, 0, out)
        fm = self.fm("Documents/Quay map.md")
        self.assertEqual(fm["map_of"], "[[Harrow Quay]]")
        self.assertEqual(fm["doc_type"], "map")
        self.assertEqual(fm["canon_status"], "DRAFT")
        self.assertEqual(fm["portrait"], "_attachments/quay-map.png")
        self.assertEqual((self.vault / "Locations/Harrow Quay.md").read_bytes(),
                         before.replace(b"![[quay-map.png]]\r\n", b""))

    def test_portrait_like_image_ignored(self):
        self.put("_attachments/sera.png", png(1600, 2000))
        self.put("Locations/Mill.md", note("Mill", "location", "![[sera.png]]\n"))
        self.assertEqual(map_split.find_plates(self.vault), [])

    def test_keeper_plate_in_fence_is_gm_half(self):
        self.put("_attachments/mill-plan.png", png(1500, 900))
        self.put("Locations/Mill.md", note("Mill", "location",
                 "<!-- gm-only -->\n![[mill-plan.png]]\n<!-- /gm-only -->\n"))
        plates = map_split.find_plates(self.vault)
        self.assertEqual(len(plates), 1)
        self.assertTrue(plates[0].keeper)
        self.assertEqual(plates[0].score_reasons, ["name", "size"])
        self.run_cli("--write")
        fm = self.fm("Documents/Mill plan (GM).md")
        self.assertEqual(fm["map_of"], "[[Mill]]")
        self.assertEqual(fm["keeper_overlay"], "false")
        self.assertNotIn("player_version", fm)
        self.assertFalse((self.vault / "Documents/Mill plan.md").exists())

    def test_gm_notes_section_is_keeper(self):
        self.put("_attachments/mill-plan.png", png(1500, 900))
        self.put("Locations/Mill.md", note("Mill", "location",
                 "## GM Notes\n\n![[mill-plan.png]]\n"))
        self.assertTrue(map_split.find_plates(self.vault)[0].keeper)

    def test_pair_by_stem(self):
        self.put("_attachments/deck.png", png(800, 600))
        self.put("_attachments/deck-gm.png", png(800, 600))
        self.put("Locations/Ship.md", note("Ship", "location",
                 "![[deck.png]]\n\n<!-- gm-only -->\n![[deck-gm.png]]\n<!-- /gm-only -->\n"))
        plates = map_split.find_plates(self.vault)
        self.assertEqual(sorted(p.keeper for p in plates), [False, True])
        code, out = self.run_cli("--write")
        self.assertEqual(code, 0, out)
        gm = self.fm("Documents/Deck (GM).md")
        self.assertEqual(gm["player_version"], "[[Deck]]")
        self.assertEqual(gm["portrait"], "_attachments/deck-gm.png")
        self.assertEqual(self.fm("Documents/Deck.md")["map_of"], "[[Ship]]")
        self.assertNotIn("![[", (self.vault / "Locations/Ship.md").read_text())

    def test_two_note_embed_is_one_document(self):
        self.put("_attachments/town-map.png", png(1300, 900))
        self.put("Locations/Mill.md", note("Mill", "location", "![[town-map.png]]\n"))
        self.put("Locations/Quay.md", note("Quay", "location", "![[town-map.png]]\n"))
        code, out = self.run_cli("--write")
        self.assertEqual(code, 0, out)
        self.assertIn("WARNING\t_attachments/town-map.png", out)
        self.assertEqual(out.count("CREATED"), 1)
        self.assertEqual(self.fm("Documents/Town map.md")["map_of"], "")
        self.assertIn("![[town-map.png]]", (self.vault / "Locations/Mill.md").read_text())

    def test_non_location_source_blank_map_of(self):
        self.put("_attachments/sewer-chart.png", png(1300, 900))
        self.put("Reference/Sewers.md", note("Sewers", "reference",
                 "## Map\n\n![[sewer-chart.png]]\n"))
        code, out = self.run_cli("--write")
        self.assertEqual(code, 0, out)
        self.assertIn("WARNING", out)
        self.assertEqual(self.fm("Documents/Sewer chart.md")["map_of"], "")
        self.assertIn("![[sewer-chart.png]]", (self.vault / "Reference/Sewers.md").read_text())

    def test_unreadable_visibility_fails_closed(self):
        self.put("_attachments/mill-plan.png", png(1500, 900))
        self.put("Locations/Mill.md", note("Mill", "location", "![[mill-plan.png]]\n"))
        orig = map_split._hidden_lines
        map_split._hidden_lines = lambda *_a: None
        try:
            self.assertTrue(map_split.find_plates(self.vault)[0].keeper)
        finally:
            map_split._hidden_lines = orig

    def test_publish_false_note_is_keeper(self):
        self.put("_attachments/mill-plan.png", png(1500, 900))
        self.put("Locations/Mill.md", "---\nname: Mill\ntype: location\n"
                 "publish: false\n---\n\n![[mill-plan.png]]\n")
        self.assertTrue(map_split.find_plates(self.vault)[0].keeper)

    def test_stub_outside_included_section_is_keeper(self):
        self.put("_attachments/mill-plan.png", png(1500, 900))
        self.put("_attachments/yard-plan.png", png(1500, 900))
        self.put("Locations/Mill.md", "---\nname: Mill\ntype: location\n"
                 "publish: stub\npublish_include_sections: [Overview]\n---\n\n"
                 "## Overview\n\n![[yard-plan.png]]\n\n## Inside\n\n"
                 "![[mill-plan.png]]\n")
        keeper = {p.image_rel: p.keeper for p in map_split.find_plates(self.vault)}
        self.assertEqual(keeper, {"_attachments/yard-plan.png": False,
                                  "_attachments/mill-plan.png": True})

    def test_note_the_site_leaves_out_is_keeper(self):
        self.put("_attachments/mill-plan.png", png(1500, 900))
        self.put("Locations/Mill.md", note("Mill", "location", "![[mill-plan.png]]\n"))
        orig = map_split._published_notes
        map_split._published_notes = lambda _v: {"Locations/Other.md"}
        try:
            self.assertTrue(map_split.find_plates(self.vault)[0].keeper)
            map_split._published_notes = lambda _v: {"Locations/Mill.md"}
            self.assertFalse(map_split.find_plates(self.vault)[0].keeper)
        finally:
            map_split._published_notes = orig

    def test_repeated_run_creates_nothing(self):
        self.put("_attachments/town-map.png", png(1300, 900))
        self.put("Locations/Mill.md", note("Mill", "location", "![[town-map.png]]\n"))
        self.put("Locations/Quay.md", note("Quay", "location", "![[town-map.png]]\n"))
        self.put("_attachments/deck.png", png(800, 600))
        self.put("_attachments/deck-gm.png", png(800, 600))
        self.put("Locations/Ship.md", note("Ship", "location",
                 "![[deck.png]]\n![[deck-gm.png]]\n"))
        self.assertEqual(self.run_cli("--write")[0], 0)
        code, out = self.run_cli("--write")
        self.assertEqual(code, 0, out)
        self.assertNotIn("CREATED", out)
        self.assertEqual(map_split.find_plates(self.vault), [])

    def test_preview_writes_nothing(self):
        self.put("_attachments/mill-plan.png", png(1500, 900))
        self.put("Locations/Mill.md", note("Mill", "location", "![[mill-plan.png]]\n"))
        snap = {p: p.read_bytes() for p in self.vault.rglob("*") if p.is_file()}
        code, out = self.run_cli()
        self.assertEqual(code, 0, out)
        self.assertIn("WOULD-CREATE", out)
        self.assertEqual({p: p.read_bytes() for p in self.vault.rglob("*")
                          if p.is_file()}, snap)

    def test_empty_gm_fence_goes_with_the_embed(self):
        self.put("_attachments/mill-plan.png", png(1500, 900))
        self.put("Locations/Mill.md", note("Mill", "location",
                 "A.\n<!-- gm-only -->\n![[mill-plan.png]]\n<!-- /gm-only -->\n"
                 "<!-- gm-only -->\nSecret.\n![[mill-plan.png]]\n<!-- /gm-only -->\nB.\n"))
        self.run_cli("--write")
        body = (self.vault / "Locations/Mill.md").read_text().split("---\n")[-1]
        self.assertEqual(body, "\nA.\n<!-- gm-only -->\nSecret.\n<!-- /gm-only -->\nB.\n")

    def test_no_site_answer_files_gm_maps(self):
        self.put("_attachments/quay-map.png", png(2000, 1000))
        self.put("Locations/Quay.md", note("Quay", "location", "![[quay-map.png]]\n"))
        map_split._published_notes = lambda _v: None
        self.assertTrue(map_split.find_plates(self.vault)[0].keeper)
        code, out = self.run_cli("--write")
        self.assertEqual(code, 0, out)
        self.assertEqual(out.count("could not tell what the players' site shows"), 1)
        self.assertTrue((self.vault / "Documents/Quay map (GM).md").exists())
        self.assertFalse((self.vault / "Documents/Quay map.md").exists())

    def test_wikilink_portrait_counts_as_filed(self):
        self.put("_attachments/quay-map.png", png(2000, 1000))
        self.put("Reference/Quay.md", note("Quay", "reference", "![[quay-map.png]]\n"))
        self.put("Documents/Old Quay.md", "---\nname: Old Quay\ntype: document\n"
                 "doc_type: map\nportrait: \"[[quay-map.png]]\"\n---\n")
        self.assertEqual(map_split.find_plates(self.vault), [])

    def test_stub_included_section_plate_is_players_map(self):
        self.put("_attachments/yard-plan.png", png(1500, 900))
        self.put("Locations/Mill.md", "---\nname: Mill\ntype: location\n"
                 "publish: stub\npublish_include_sections: [Overview]\n---\n\n"
                 "## Overview\n\n![[yard-plan.png]]\n")
        code, out = self.run_cli("--write")
        self.assertEqual(code, 0, out)
        self.assertEqual(self.fm("Documents/Yard plan.md")["map_of"], "[[Mill]]")
        self.assertFalse((self.vault / "Documents/Yard plan (GM).md").exists())


if __name__ == "__main__":
    unittest.main()
