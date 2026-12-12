"""gma map-new: a map for a place, from pictures (preview, then --write)."""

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

import map_new  # noqa: E402
import vaultlib as vl  # noqa: E402


def png(w, h):
    def chunk(kind, data):
        return (struct.pack(">I", len(data)) + kind + data
                + struct.pack(">I", zlib.crc32(kind + data)))
    return (b"\x89PNG\r\n\x1a\n"
            + chunk(b"IHDR", struct.pack(">IIBBBBB", w, h, 8, 2, 0, 0, 0))
            + chunk(b"IEND", b""))


def jpeg(w, h):
    sof = b"\xff\xc0" + struct.pack(">HBHHB", 11, 8, h, w, 1) + b"\x01\x11\x00"
    return b"\xff\xd8\xff\xe0" + struct.pack(">H", 4) + b"\0\0" + sof + b"\xff\xd9"


def webp_x(w, h):
    body = (b"VP8X" + struct.pack("<I", 10) + b"\0\0\0\0"
            + (w - 1).to_bytes(3, "little") + (h - 1).to_bytes(3, "little"))
    return b"RIFF" + struct.pack("<I", 4 + len(body)) + b"WEBP" + body


def webp_l(w, h):
    bits = (w - 1) | ((h - 1) << 14)
    body = b"VP8L" + struct.pack("<I", 5) + b"\x2f" + bits.to_bytes(4, "little")
    return b"RIFF" + struct.pack("<I", 4 + len(body)) + b"WEBP" + body


NOTE = "---\nname: {n}\ntype: {t}\ncanon_status: CANON\n---\n\nText.\n"


class MapNewTests(unittest.TestCase):
    def setUp(self):
        self.vault = Path(tempfile.mkdtemp(prefix="map-new-"))
        self.pics = Path(tempfile.mkdtemp(prefix="map-pics-"))
        self.addCleanup(shutil.rmtree, self.vault, ignore_errors=True)
        self.addCleanup(shutil.rmtree, self.pics, ignore_errors=True)
        for rel, n, t in (("Locations/Harrow Quay.md", "Harrow Quay", "location"),
                          ("Locations/Mill.md", "Mill", "location"),
                          ("Characters/Sera.md", "Sera", "npc"),
                          ("Campaign Overview.md", "Campaign Overview", "campaign_overview")):
            p = self.vault / rel
            p.parent.mkdir(parents=True, exist_ok=True)
            p.write_text(NOTE.format(n=n, t=t), encoding="utf-8")
        self.listing = self.snapshot()

    def snapshot(self):
        return sorted(p.relative_to(self.vault).as_posix()
                      for p in self.vault.rglob("*") if p.is_file())

    def pic(self, name, data):
        path = self.pics / name
        path.write_bytes(data)
        return path

    def run_main(self, *args):
        out = io.StringIO()
        with contextlib.redirect_stdout(out):
            code = map_new.main([str(self.vault), *args])
        return code, out.getvalue()

    def fm(self, rel):
        return vl.extract_frontmatter(
            (self.vault / rel).read_text(encoding="utf-8"))

    def test_preview_writes_nothing(self):
        p = self.pic("q.png", png(10, 8))
        before = self.contents()
        code, out = self.run_main("--of", "Harrow Quay", "--player", str(p))
        self.assertEqual(code, 0)
        self.assertIn("WOULD-CREATE", out)
        self.assertEqual(self.snapshot(), self.listing)
        self.assertEqual(self.contents(), before)

    def contents(self):
        return {rel: (self.vault / rel).read_bytes() for rel in self.snapshot()}

    def test_write_player_and_gm_twin(self):
        p = self.pic("q.png", png(10, 8))
        g = self.pic("g.png", png(10, 8))
        code, out = self.run_main("--of", "Harrow Quay", "--player", str(p),
                                  "--gm", str(g), "--write")
        self.assertEqual(code, 0, out)
        self.assertIn("CREATED", out)
        a = self.fm("Documents/Harrow Quay Map.md")
        b = self.fm("Documents/Harrow Quay Map (GM).md")
        self.assertEqual(a["name"], "Harrow Quay Map")
        self.assertEqual(a["doc_type"], "map")
        self.assertEqual(a["canon_status"], "DRAFT")
        self.assertEqual(b["canon_status"], "DRAFT")
        self.assertEqual(a["map_of"], "[[Harrow Quay]]")
        self.assertEqual(b["map_of"], "[[Harrow Quay]]")
        self.assertEqual(b["player_version"], "[[Harrow Quay Map]]")
        self.assertEqual(b["keeper_overlay"], "false")
        self.assertTrue((self.vault / a["portrait"]).is_file())
        self.assertTrue((self.vault / b["portrait"]).is_file())
        self.assertNotEqual(a["portrait"], b["portrait"])

    def test_overlay_flag_and_name(self):
        p = self.pic("q.jpg", jpeg(40, 30))
        g = self.pic("g.webp", webp_x(40, 30))
        code, out = self.run_main("--of", "Mill", "--player", str(p), "--gm",
                                  str(g), "--overlay", "--name", "Mill Plan",
                                  "--write")
        self.assertEqual(code, 0, out)
        self.assertEqual(self.fm("Documents/Mill Plan (GM).md")["keeper_overlay"],
                         "true")
        self.assertEqual(self.fm("Documents/Mill Plan.md")["name"], "Mill Plan")

    def test_gm_only_map(self):
        g = self.pic("g.png", png(5, 5))
        code, out = self.run_main("--of", "Mill", "--gm", str(g), "--write")
        self.assertEqual(code, 0, out)
        fm = self.fm("Documents/Mill Map (GM).md")
        self.assertEqual(fm["map_of"], "[[Mill]]")
        self.assertNotIn("player_version", fm)
        self.assertFalse((self.vault / "Documents/Mill Map.md").exists())

    def test_overlay_size_mismatch_exit_2(self):
        p = self.pic("q.png", png(10, 8))
        g = self.pic("g.png", png(10, 9))
        code, out = self.run_main("--of", "Mill", "--player", str(p), "--gm",
                                  str(g), "--overlay", "--write")
        self.assertEqual(code, 2)
        self.assertIn("same size", out)
        self.assertEqual(self.snapshot(), self.listing)

    def test_overlay_needs_both_pictures(self):
        g = self.pic("g.png", png(5, 5))
        code, _ = self.run_main("--of", "Mill", "--gm", str(g), "--overlay")
        self.assertEqual(code, 2)

    def test_html_picture_is_an_interactive_map(self):
        h = self.pic("q.html", b"<html><body>map</body></html>")
        code, out = self.run_main("--of", "Harrow Quay", "--player", str(h),
                                  "--write")
        self.assertEqual(code, 0, out)
        portrait = self.fm("Documents/Harrow Quay Map.md")["portrait"]
        self.assertTrue(portrait.endswith(".html"))
        self.assertTrue((self.vault / portrait).is_file())

    def test_overview_is_a_place(self):
        p = self.pic("w.png", png(4, 4))
        code, out = self.run_main("--of", "Campaign Overview", "--player", str(p),
                                  "--write")
        self.assertEqual(code, 0, out)
        self.assertEqual(self.fm("Documents/Campaign Overview Map.md")["map_of"],
                         "[[Campaign Overview]]")

    def test_of_must_be_a_place(self):
        p = self.pic("q.png", png(4, 4))
        code, out = self.run_main("--of", "Sera", "--player", str(p))
        self.assertEqual(code, 2)
        self.assertIn("--of", out)
        code, out = self.run_main("--of", "Nowhere", "--player", str(p))
        self.assertEqual(code, 2)

    def test_taken_name_refused(self):
        p = self.pic("q.png", png(4, 4))
        self.run_main("--of", "Mill", "--player", str(p), "--write")
        code, out = self.run_main("--of", "Mill", "--player", str(p))
        self.assertEqual(code, 2)
        self.assertIn("already exists", out)

    def test_not_a_picture_refused(self):
        t = self.pic("notes.txt", b"hi")
        code, _ = self.run_main("--of", "Mill", "--player", str(t))
        self.assertEqual(code, 2)

    def test_picture_name_collision_and_reuse(self):
        a = self.pic("a.png", png(4, 4))
        b = self.pic("b.png", png(6, 6))
        d = self.vault / "_attachments/documents"
        d.mkdir(parents=True)
        (d / "mill-map.png").write_bytes(png(4, 4))      # same bytes: reused
        batch = map_new.MapBatch(self.vault)
        self.assertEqual(map_new._filed(batch, a, "Mill Map"),
                         "_attachments/documents/mill-map.png")
        self.assertEqual(batch.copies, [])
        # different bytes: never overwritten
        self.assertEqual(map_new._filed(batch, b, "Mill Map"),
                         "_attachments/documents/mill-map-2.png")
        self.assertEqual((d / "mill-map.png").read_bytes(), png(4, 4))
        self.assertEqual(len(batch.copies), 1)

    def test_apply_failure_removes_copied_pictures(self):
        p = self.pic("q.png", png(4, 4))
        from unittest import mock
        with mock.patch.object(map_new.vw, "apply",
                               side_effect=map_new.vw.WriteError("boom")):
            code, _ = self.run_main("--of", "Mill", "--player", str(p),
                                    "--write")
        self.assertEqual(code, 2)
        self.assertEqual(self.snapshot(), self.listing)

    @unittest.skipIf(sys.platform == "win32", "symlinks need privileges on Windows")
    def test_a_symlinked_picture_folder_is_refused(self):
        outside = Path(tempfile.mkdtemp(prefix="map-outside-"))
        self.addCleanup(shutil.rmtree, outside, ignore_errors=True)
        (self.vault / "_attachments").mkdir()
        (self.vault / "_attachments" / "documents").symlink_to(outside)
        p = self.pic("q.png", png(4, 4))
        code, out = self.run_main("--of", "Mill", "--player", str(p), "--write")
        self.assertEqual(code, 2, out)
        self.assertIn("leads outside the vault", out)
        self.assertEqual(list(outside.iterdir()), [])
        self.assertFalse((self.vault / "Documents").exists())

    @unittest.skipIf(sys.platform == "win32", "symlinks need privileges on Windows")
    def test_a_dangling_link_at_the_picture_path_is_refused(self):
        outside = Path(tempfile.mkdtemp(prefix="map-outside-"))
        self.addCleanup(shutil.rmtree, outside, ignore_errors=True)
        d = self.vault / "_attachments" / "documents"
        d.mkdir(parents=True)
        (d / "mill-map.png").symlink_to(outside / "planted.png")
        p = self.pic("q.png", png(4, 4))
        code, out = self.run_main("--of", "Mill", "--player", str(p), "--write")
        self.assertEqual(code, 2, out)
        self.assertFalse((outside / "planted.png").exists())

    def test_a_file_made_after_the_plan_is_kept(self):
        from unittest import mock
        p = self.pic("q.png", png(4, 4))
        real = map_new.plan_map
        dest = self.vault / "_attachments" / "documents" / "mill-map.png"

        def plan_then_race(*a, **k):
            batch = real(*a, **k)
            dest.parent.mkdir(parents=True, exist_ok=True)
            dest.write_bytes(b"theirs")
            return batch
        with mock.patch.object(map_new, "plan_map", side_effect=plan_then_race):
            code, out = self.run_main("--of", "Mill", "--player", str(p), "--write")
        self.assertEqual(code, 2, out)
        self.assertEqual(dest.read_bytes(), b"theirs")
        self.assertFalse((self.vault / "Documents").exists())

    def test_overlay_mismatch_jpeg_and_webp(self):
        for ext, mk, mk2 in ((".jpg", jpeg, jpeg), (".webp", webp_x, webp_l)):
            p = self.pic("q" + ext, mk(10, 8))
            g = self.pic("g" + ext, mk2(11, 8))
            code, out = self.run_main("--of", "Mill", "--player", str(p),
                                      "--gm", str(g), "--overlay")
            self.assertEqual(code, 2, out)
            self.assertIn("same size", out)

    def test_lossy_webp_size(self):
        body = (b"VP8 " + struct.pack("<I", 10) + b"\0\0\0" + b"\x9d\x01\x2a"
                + struct.pack("<HH", 77, 33))
        data = b"RIFF" + struct.pack("<I", 4 + len(body)) + b"WEBP" + body
        self.assertEqual(map_new.image_size(self.pic("l.webp", data)), (77, 33))

    def test_image_sizes(self):
        for name, data in (("a.png", png(123, 45)), ("b.jpg", jpeg(123, 45)),
                           ("c.webp", webp_x(123, 45)),
                           ("d.webp", webp_l(123, 45))):
            self.assertEqual(map_new.image_size(self.pic(name, data)),
                             (123, 45), name)
        self.assertIsNone(map_new.image_size(self.pic("e.png", b"nope")))


    def test_truncated_headers_read_as_no_size(self):
        full = png(5, 5)
        self.assertIsNone(map_new.image_size(self.pic("t.png", full[:20])))
        body = b"VP8 " + struct.pack("<I", 10) + b"\0\0\0\x9d\x01"
        data = b"RIFF" + struct.pack("<I", 4 + len(body)) + b"WEBP" + body
        self.assertIsNone(map_new.image_size(self.pic("t.webp", data)))

    def test_a_failed_copy_leaves_no_partial_picture(self):
        from unittest import mock
        p = self.pic("q.png", png(4, 4))
        with mock.patch.object(map_new.shutil, "copyfileobj",
                               side_effect=OSError("disk full")):
            code, _ = self.run_main("--of", "Mill", "--player", str(p),
                                    "--write")
        self.assertEqual(code, 2)
        self.assertEqual(self.snapshot(), self.listing)

    def test_a_failed_restore_keeps_pictures_and_says_so(self):
        from unittest import mock
        p = self.pic("q.png", png(4, 4))
        with mock.patch.object(map_new.vw, "apply", side_effect=map_new.vw.
                               RestoreFailed("boom; could not restore: x.md")):
            code, out = self.run_main("--of", "Mill", "--player", str(p),
                                      "--write")
        self.assertEqual(code, 2)
        self.assertNotIn("nothing written", out)
        self.assertIn("left changed", out)
        self.assertTrue((self.vault / "_attachments/documents/mill-map.png")
                        .exists())

    def test_taken_name_compares_unicode_forms(self):
        import unicodedata
        p = self.pic("q.png", png(4, 4))
        (self.vault / "Documents").mkdir(exist_ok=True)
        (self.vault / "Documents" / unicodedata.normalize(
            "NFD", "Caf\u00e9 Map.md")).write_text(
            NOTE.format(n="Cafe", t="document"), encoding="utf-8")
        code, out = self.run_main("--of", "Mill", "--player", str(p),
                                  "--name", "Caf\u00e9 Map")
        self.assertEqual(code, 2, out)
        self.assertIn("a note called", out)


    def test_a_place_the_note_list_does_not_hold_is_refused(self):
        from unittest import mock
        p = self.pic("q.png", png(4, 4))
        with mock.patch.object(map_new, "vault_notes", return_value=[]):
            code, out = self.run_main("--of", "Mill", "--player", str(p))
        self.assertEqual(code, 2, out)


if __name__ == "__main__":
    unittest.main()
