"""campaign-qa `maps`: the findings, each alone, and a clean vault."""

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
import qa_checks  # noqa: E402


def png(w, h):
    def chunk(kind, data):
        return (struct.pack(">I", len(data)) + kind + data
                + struct.pack(">I", zlib.crc32(kind + data)))
    return (b"\x89PNG\r\n\x1a\n"
            + chunk(b"IHDR", struct.pack(">IIBBBBB", w, h, 8, 2, 0, 0, 0))
            + chunk(b"IEND", b""))


def note(name, kind, extra="", body=""):
    return (f"---\nname: {name}\ntype: {kind}\ncanon_status: CANON\n{extra}"
            f"---\n\n{body}")


def mapnote(name, extra="", body=""):
    return note(name, "document", "doc_type: map\n" + extra, body)


class Base(unittest.TestCase):
    def setUp(self):
        self.vault = Path(tempfile.mkdtemp(prefix="qa-maps-"))
        self.addCleanup(shutil.rmtree, self.vault, ignore_errors=True)
        self.put("Locations/Quay.md", note("Quay", "location"))
        self.put("Locations/Mill.md", note("Mill", "location"))
        self.put("Overview.md", note("The World", "campaign_overview"))
        self.put("_attachments/quay.png", png(100, 100))
        self.put("_attachments/quay-gm.png", png(100, 100))

    def put(self, rel, text):
        p = self.vault / rel
        p.parent.mkdir(parents=True, exist_ok=True)
        p.write_bytes(text if isinstance(text, bytes) else text.encode())

    def codes(self):
        rows = qa_checks.check_maps(self.vault)
        return [r.split("\t")[2].split(":")[0] for r in rows], rows

    def clean_pair(self):
        self.put("Documents/Quay map.md", mapnote(
            "Quay map", 'map_of: "[[Quay]]"\nportrait: _attachments/quay.png\n'))
        self.put("Documents/Quay map (GM).md", mapnote(
            "Quay map (GM)", 'player_version: "[[Quay map]]"\nkeeper_overlay: true\n'
            "portrait: _attachments/quay-gm.png\n"))

class QaMapsTests(Base):
    def test_clean_vault_has_no_findings(self):
        self.clean_pair()
        self.put("Documents/World.md", mapnote(
            "World", 'map_of: "[[The World]]"\n'))
        self.put("Documents/World 2.md", mapnote(
            "World 2", 'map_of: "[[The World]]"\n'))
        self.assertEqual(self.codes()[1], [])

    def test_empty_vault_is_clean(self):
        self.assertEqual(self.codes()[1], [])

    def test_plate_in_note(self):
        self.put("_attachments/mill-plan.png", png(1500, 900))
        self.put("Locations/Mill.md", note("Mill", "location", "",
                                           "![[mill-plan.png]]\n"))
        codes, rows = self.codes()
        self.assertEqual(codes, ["plate-in-note"])
        self.assertTrue(rows[0].startswith("WARNING\tLocations/Mill.md\t"))
        self.assertIn("mill-plan.png", rows[0])

    def test_map_of_blank(self):
        self.put("Documents/Quay map.md", mapnote("Quay map"))
        self.assertEqual(self.codes()[0], ["map-of-blank"])

    def test_gm_half_with_player_map_needs_no_map_of(self):
        self.clean_pair()
        self.put("Documents/Quay map (GM).md", mapnote(
            "Quay map (GM)", 'player_version: "[[Quay map]]"\n'))
        self.assertEqual(self.codes()[1], [])

    def test_map_of_unresolved(self):
        self.put("Documents/Quay map.md", mapnote("Quay map", 'map_of: "[[Nowhere]]"\n'))
        self.assertEqual(self.codes()[0], ["map-of-unresolved"])

    def test_map_of_not_a_place(self):
        self.put("Documents/Quay map.md", mapnote("Quay map", 'map_of: "[[Mill map]]"\n'))
        self.put("Documents/Mill map.md", mapnote("Mill map",
                                                  'map_of: "[[Mill]]"\n'))
        self.assertEqual(self.codes()[0], ["map-of-unresolved"])

    def test_map_of_ambiguous_names_the_fix(self):
        self.put("Documents/Quay.md", mapnote("Quay", 'map_of: "[[Quay]]"\n'))
        codes, rows = self.codes()
        self.assertEqual(codes, ["map-of-unresolved"])
        self.assertIn("ambiguous, it opens 2 notes", rows[0])
        self.assertIn("write it as [[Locations/Quay]]", rows[0])

    def test_pair_place_disagrees(self):
        self.clean_pair()
        self.put("Documents/Quay map (GM).md", mapnote(
            "Quay map (GM)", 'player_version: "[[Quay map]]"\nmap_of: "[[Mill]]"\n'))
        self.assertEqual(self.codes()[0], ["pair-place-disagrees"])

    def test_gm_no_player_likely_partner(self):
        self.put("Documents/Quay map.md", mapnote("Quay map", 'map_of: "[[Quay]]"\n'))
        self.put("Documents/Quay map (GM).md", mapnote(
            "Quay map (GM)", 'map_of: "[[Quay]]"\n'))
        codes, rows = self.codes()
        self.assertEqual(codes, ["gm-no-player-likely-partner"])
        self.assertIn("Documents/Quay map.md", rows[0])

    def test_gm_only_map_with_no_partner_is_fine(self):
        self.put("Documents/Crypt (GM).md", mapnote(
            "Crypt (GM)", 'map_of: "[[Quay]]"\n'))
        self.assertEqual(self.codes()[1], [])

    def test_overlay_size_differs(self):
        self.clean_pair()
        self.put("_attachments/quay-gm.png", png(200, 100))
        self.assertEqual(self.codes()[0], ["overlay-size-differs"])

    def test_several_campaign_maps_are_fine(self):
        for n in ("A", "B", "C"):
            self.put(f"Documents/{n}.md", mapnote(n, 'map_of: "[[The World]]"\n'))
        self.assertEqual(self.codes()[1], [])

    def test_player_version_that_opens_no_map_is_said(self):
        self.put("Documents/Quay map (GM).md", mapnote(
            "Quay map (GM)", 'player_version: "[[Nowhere]]"\n'))
        codes, rows = self.codes()
        self.assertEqual(sorted(codes), ["map-of-blank", "player-version-unresolved"])
        self.put("Documents/Quay map (GM).md", mapnote(
            "Quay map (GM)", 'player_version: "[[Quay map (GM)]]"\n'))
        codes, rows = self.codes()
        self.assertEqual(sorted(codes), ["map-of-blank", "player-version-unresolved"])
        # a GM map naming another GM map has no players' map either
        self.put("Documents/Quay map (GM).md", mapnote(
            "Quay map (GM)", 'player_version: "[[Crypt (GM)]]"\n'))
        self.put("Documents/Crypt (GM).md", mapnote("Crypt (GM)", 'map_of: "[[Quay]]"\n'))
        codes, rows = self.codes()
        self.assertEqual(sorted(codes), ["map-of-blank", "player-version-unresolved"])

    def test_likely_partner_skips_keeper_maps_and_asks_when_several(self):
        self.put("Documents/Quay map (GM).md", mapnote(
            "Quay map (GM)", 'map_of: "[[Quay]]"\n'))
        self.put("Documents/Quay map.md", mapnote(
            "Quay map", 'map_of: "[[Quay]]"\nkeeper_overlay: true\n'))
        self.assertEqual(self.codes()[1], [])
        self.put("Documents/Quay map.md", mapnote("Quay map", 'map_of: "[[Quay]]"\n'))
        self.put("Old/Quay map.md", mapnote("Quay map", 'map_of: "[[Quay]]"\n'))
        codes, rows = self.codes()
        self.assertEqual(codes, ["gm-no-player-likely-partner"])
        self.assertIn("2 maps look like its player map", rows[0])


class QaMapPagesTests(Base):
    def test_tool_failure_names_exit_and_error(self):
        from unittest import mock
        self.page_map("Star", "_meta/star.html")
        done = mock.Mock(returncode=3, stdout="", stderr="boom " * 100)
        with mock.patch("subprocess.run", return_value=done):
            rows = qa_checks.check_maps(self.vault)
        self.assertIn("failed (exit 3: boom boom", rows[0])
        self.assertLess(len(rows[0]), 400)

    def test_says_when_it_cannot_check_pages(self):
        from unittest import mock
        self.page_map("Star", "_meta/star.html")
        with mock.patch("shutil.which", return_value=None):
            rows = qa_checks.check_maps(self.vault)
        self.assertEqual(len(rows), 1)
        self.assertTrue(rows[0].startswith("INFO\t(vault)\tthe map-page checks"))
        self.assertIn("node is not on PATH", rows[0])

    def page_map(self, name, page):
        self.put(f"Documents/{name}.md", mapnote(
            name, f'map_of: "[[Quay]]"\nportrait: {page}\n'))

    @unittest.skipUnless(shutil.which("node") and qa_checks.vaultlib.PUBLISH_TOOL
                         and qa_checks.vaultlib.PUBLISH_TOOL.is_file(),
                         "needs node and the tool")
    def test_broken_page(self):
        self.page_map("Star", "_meta/tooling/star.html")
        codes, rows = self.codes()
        self.assertEqual(codes, ["map-page-broken"])
        self.assertIn("_meta/tooling/star.html", rows[0])

    @unittest.skipUnless(shutil.which("node") and qa_checks.vaultlib.PUBLISH_TOOL
                         and qa_checks.vaultlib.PUBLISH_TOOL.is_file(),
                         "needs node and the tool")
    def test_working_page_is_clean(self):
        self.put("_meta/tooling/star.html", "<html></html>")
        self.page_map("Star", "_meta/tooling/star.html")
        self.assertEqual(self.codes()[1], [])

    @unittest.skipUnless(shutil.which("node") and qa_checks.vaultlib.PUBLISH_TOOL
                         and qa_checks.vaultlib.PUBLISH_TOOL.is_file(),
                         "needs node and the tool")
    def test_page_clash(self):
        self.put("maps/players/map.html", "<html>p</html>")
        self.put("maps/gm/map.html", "<html>g</html>")
        self.page_map("Star", "maps/players/map.html")
        self.page_map("Star GM", "maps/gm/map.html")
        codes, rows = self.codes()
        self.assertEqual(codes, ["map-page-clash"])
        self.assertIn("maps/gm/map.html", rows[0])

    @unittest.skipUnless(shutil.which("node") and qa_checks.vaultlib.PUBLISH_TOOL
                         and qa_checks.vaultlib.PUBLISH_TOOL.is_file(),
                         "needs node and the tool")
    def test_bare_page_name_that_opens_nothing_is_broken(self):
        self.page_map("Star", "plan.html")
        codes, rows = self.codes()
        self.assertEqual(codes, ["map-page-broken"])
        self.assertIn("plan.html", rows[0])

    @unittest.skipUnless(shutil.which("node") and qa_checks.vaultlib.PUBLISH_TOOL
                         and qa_checks.vaultlib.PUBLISH_TOOL.is_file(),
                         "needs node and the tool")
    def test_two_attachment_pages_with_one_name_clash(self):
        self.put("_attachments/a/plan.html", "<html>a</html>")
        self.put("_attachments/b/plan.html", "<html>b</html>")
        self.page_map("Star", "plan.html")
        codes, rows = self.codes()
        self.assertEqual(codes, ["map-page-clash"])

    @unittest.skipUnless(shutil.which("node") and qa_checks.vaultlib.PUBLISH_TOOL
                         and qa_checks.vaultlib.PUBLISH_TOOL.is_file(),
                         "needs node and the tool")
    def test_pages_are_read_from_the_vaults_own_pictures_folder(self):
        from unittest import mock
        self.put("Media/a/plan.html", "<html>a</html>")
        self.put("Media/b/plan.html", "<html>b</html>")
        self.page_map("Star", "plan.html")
        with mock.patch.object(qa_checks, "_attachments_folder", return_value="Media"):
            codes, rows = self.codes()
        self.assertEqual(codes, ["map-page-clash"])
        self.assertIn("two files in Media/", rows[0])
        self.assertNotIn("_attachments", rows[0])

    def test_plate_finder_is_asked_without_the_site(self):
        # the check never reaches for the players' site
        orig = map_split._published_notes
        map_split._published_notes = lambda v: self.fail("asked the site")
        self.addCleanup(setattr, map_split, "_published_notes", orig)
        self.assertEqual(self.codes()[1], [])


if __name__ == "__main__":
    unittest.main()
