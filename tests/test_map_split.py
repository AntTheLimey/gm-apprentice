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
        # The built player site shows the pictures in self.shows (vault
        # paths), as `leaks pictures` answers; None: it cannot be asked.
        self.shows = set()
        orig_shows = map_split._site_shows
        map_split._site_shows = lambda v: (None if self.shows is None
                                           else set(self.shows))
        self.addCleanup(setattr, map_split, "_site_shows", orig_shows)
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
        self.shows = {"_attachments/quay-map.png"}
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
        self.assertNotIn("publish", fm)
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
        self.assertEqual(plates[0].score_reasons, ["name", "place"])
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

    # --- recogniser classes found on real-vault copies (fixtures invented) ---

    def svg(self, rel):
        self.put(rel, '<svg xmlns="http://www.w3.org/2000/svg"></svg>')

    def test_small_or_svg_plan_in_a_location_is_a_plate(self):
        # Miss class: a map-named picture in a Location with no size to read.
        self.svg("_attachments/reef-system-map.svg")
        self.put("_attachments/manor-floor-plan.webp", b"RIFF")
        self.put("Locations/Reef.md", note("Reef", "location",
                 "![[reef-system-map.svg|640]]\n\n"
                 "![[manor-floor-plan.webp|Floor plan of the manor]]\n"))
        reasons = {Path(p.image_rel).name: p.score_reasons
                   for p in map_split.find_plates(self.vault)}
        self.assertEqual(reasons, {"reef-system-map.svg": ["name", "place"],
                                   "manor-floor-plan.webp": ["name", "alt", "place"]})
        code, out = self.run_cli("--write")
        self.assertEqual(code, 0, out)
        self.assertEqual(self.fm("Documents/Reef system map.md")["map_of"], "[[Reef]]")
        self.assertTrue((self.vault / "Documents/Floor plan of the manor.md").exists())

    def test_caption_on_the_line_counts(self):
        # Miss class: a GM note's "**Deck plan:** ![[...]]" with an svg.
        self.svg("_attachments/Brig_Deck_Plan.svg")
        self.put("Sessions/Plan 7.md", note("Plan 7", "session_plan",
                 "> **Deck plan:** ![[Brig_Deck_Plan.svg]] - table-ready.\n"))
        (plate,) = map_split.find_plates(self.vault)
        self.assertEqual(plate.score_reasons, ["name", "caption"])

    def test_a_word_is_needed(self):
        self.put("_attachments/harbour.png", png(2400, 1600))
        self.put("Locations/Harbour.md", note("Harbour", "location",
                 "![[harbour.png]]\n"))
        self.assertEqual(map_split.find_plates(self.vault), [])

    def test_scene_art_and_storeys_are_not_plates(self):
        # False-positive classes: scene art showing a map on a table, a
        # ballroom floor, a "2nd Floor" heading over a street view (1536 px).
        self.put("_attachments/s11-scene-the-captains-map.png", png(1536, 1024))
        self.put("_attachments/s09-scene-the-ballroom-floor.png", png(1536, 1024))
        self.put("_attachments/image.png", png(1024, 1536))
        self.put("Sessions/Wrap.md", note("Wrap", "session_wrapup",
                 "![[s11-scene-the-captains-map.png]]\n\n"
                 "![[s09-scene-the-ballroom-floor.png]]\n\n"
                 "## Lodgings, 2nd Floor\n\n![[image.png]]\n"))
        self.assertEqual(map_split.find_plates(self.vault), [])

    def test_player_marked_twin_in_a_hidden_note_is_the_players_half(self):
        # Miss class: `-player-` / `-keeper-` twins in an unpublished scene
        # were both filed as GM maps and never paired.
        self.put("_attachments/map-mill-race-player-session4.jpg", png(2800, 1700))
        self.put("_attachments/map-mill-race-keeper-session4.jpg", png(2800, 1700))
        self.put("Scenes/Mill Race.md", "---\nname: Mill Race\ntype: scene\n"
                 "publish: false\n---\n\n![[map-mill-race-player-session4.jpg]]\n"
                 "\n![[map-mill-race-keeper-session4.jpg]]\n")
        keeper = {Path(p.image_rel).name: p.keeper
                  for p in map_split.find_plates(self.vault)}
        self.assertEqual(keeper, {"map-mill-race-player-session4.jpg": False,
                                  "map-mill-race-keeper-session4.jpg": True})
        code, out = self.run_cli("--write")
        self.assertEqual(code, 0, out)
        gm = self.fm("Documents/Mill race map (GM).md")
        self.assertEqual(gm["player_version"], "[[Mill race map]]")
        player = self.fm("Documents/Mill race map.md")
        self.assertEqual(player["canon_status"], "DRAFT")

    def test_player_mark_without_a_gm_twin_stays_closed(self):
        self.put("_attachments/yard-plan-player.png", png(2400, 1600))
        self.put("Scenes/Yard.md", "---\nname: Yard\ntype: scene\n"
                 "publish: false\n---\n\n![[yard-plan-player.png]]\n")
        self.assertTrue(map_split.find_plates(self.vault)[0].keeper)

    def test_map_names_read_well(self):
        name = map_split.map_name
        self.assertEqual(name("map-hunt-camp-keeper-session17"), "Hunt camp map")
        self.assertEqual(name("ch2-s04-harbour-chart"), "Harbour chart")
        self.assertEqual(name("Brig_Deck_Plan"), "Brig Deck Plan")
        self.assertEqual(name("quay-map", "810"), "Quay map")
        self.assertEqual(name("x", "Floor plan of the manor"), "Floor plan of the manor")
        self.assertEqual(name("image", "", "Rooke Lodgings"), "Rooke Lodgings map")
        self.assertEqual(name("Pasted image 20240101"), "Map")

    def test_an_underscored_gm_marker_strips_as_a_hyphened_one(self):
        self.assertEqual(map_split.base_stem("Ship_Deck_GM"), map_split.base_stem("Ship_Deck"))
        self.assertEqual(map_split.base_stem("Ship-Deck-GM"), map_split.base_stem("Ship-Deck"))
        self.assertEqual(map_split.base_stem("Gemma_Plan"), "gemma plan")

    def test_name_steps_past_a_taken_name_in_another_unicode_form(self):
        import unicodedata
        taken = {unicodedata.normalize("NFD", "Caf\u00e9").casefold()}
        self.assertEqual(map_split._name("caf\u00e9", taken), "Caf\u00e9 2")

    # --- coordinator rulings after the real-vault read-through ---

    def with_publish_list(self, hides=False):
        import vault_check
        asked = []
        sets = {"publishing": set(), "excluded": set(), "needs_decision": set()}
        o_sets, o_ask, o_hides = (vault_check.publish_list_sets,
                                  vault_check.ask_publish_tool, map_split._hides_drafts)
        vault_check.publish_list_sets = lambda v: (sets, None)

        class Answer:
            data, why = {"ok": True}, None
        vault_check.ask_publish_tool = lambda v, args, **k: (asked.append(args), Answer)[1]
        map_split._hides_drafts = lambda v: hides
        self.addCleanup(setattr, vault_check, "publish_list_sets", o_sets)
        self.addCleanup(setattr, vault_check, "ask_publish_tool", o_ask)
        self.addCleanup(setattr, map_split, "_hides_drafts", o_hides)
        return asked

    def test_a_players_map_already_shown_goes_on_the_publish_list(self):
        asked = self.with_publish_list()
        self.shows = {"_attachments/quay-map.png"}
        self.put("_attachments/quay-map.png", png(2000, 1000))
        self.put("Locations/Harrow Quay.md", note("Harrow Quay", "location",
                                                   "![[quay-map.png]]\n"))
        code, out = self.run_cli()
        self.assertIn("WOULD-PUBLISH\tDocuments/Quay map.md", out)
        self.assertEqual(asked, [])
        code, out = self.run_cli("--write")
        self.assertEqual(code, 0, out)
        self.assertIn("PUBLISHED\tDocuments/Quay map.md", out)
        self.assertEqual(asked, [["manifest", "apply", "--publish",
                                  "Documents/Quay map.md"]])
        self.assertIn("REMOVED\tLocations/Harrow Quay.md", out)
        self.assertNotIn("![[", (self.vault / "Locations/Harrow Quay.md").read_text())

    def test_a_plate_the_site_does_not_show_is_not_published(self):
        asked = self.with_publish_list()
        self.put("_attachments/map-mill-race-player-s4.jpg", png(2800, 1700))
        self.put("_attachments/map-mill-race-keeper-s4.jpg", png(2800, 1700))
        self.put("Scenes/Mill Race.md", "---\nname: Mill Race\ntype: scene\n"
                 "publish: false\n---\n\n![[map-mill-race-player-s4.jpg]]\n"
                 "\n![[map-mill-race-keeper-s4.jpg]]\n")
        code, out = self.run_cli("--write")
        self.assertEqual(code, 0, out)
        self.assertNotIn("PUBLISH", out)
        self.assertEqual(asked, [])

    def test_the_built_site_decides_when_the_tool_answers(self):
        # A players' picture in a note that does not publish, which the site
        # shows by another route (a played scene's story picture).
        asked = self.with_publish_list()
        self.put("_attachments/map-mill-race-player-s4.jpg", png(2800, 1700))
        self.put("_attachments/map-mill-race-keeper-s4.jpg", png(2800, 1700))
        self.put("Scenes/Mill Race.md", "---\nname: Mill Race\ntype: scene\n"
                 "publish: false\n---\n\n![[map-mill-race-player-s4.jpg]]\n"
                 "\n![[map-mill-race-keeper-s4.jpg]]\n")
        self.shows = {"_attachments/map-mill-race-player-s4.jpg"}
        code, out = self.run_cli("--write")
        self.assertEqual(code, 0, out)
        self.assertIn("PUBLISHED\tDocuments/Mill race map.md", out)
        self.assertEqual(len(asked), 1)

    def test_a_tool_that_says_not_shown_overrules_the_note(self):
        asked = self.with_publish_list()
        self.put("_attachments/quay-map.png", png(2000, 1000))
        self.put("Locations/Harrow Quay.md", note("Harrow Quay", "location",
                                                   "![[quay-map.png]]\n"))
        self.shows = set()
        code, out = self.run_cli("--write")
        self.assertEqual(code, 0, out)
        self.assertNotIn("PUBLISH", out)
        self.assertEqual(asked, [])
        self.assertEqual(self.fm("Documents/Quay map.md").get("publish"), "false")

    @unittest.skipUnless(shutil.which("node"), "node is not installed")
    def test_a_map_name_with_equals_goes_on_the_list_whole(self):
        # The real publish tool, no mock: `--publish` takes the path whole.
        # A vault with a publish list and no site.
        self.shows = {"_attachments/quay-map.png"}
        self.put("_meta/publish-list.yaml", "publishing:\n  - Locations/Harrow Quay.md\n"
                 "excluded: []\nneeds_decision: []\n")
        self.put("_attachments/quay-map.png", png(2000, 1000))
        self.put("Locations/Harrow Quay.md", note("Harrow Quay", "location",
                                                   "![[quay-map.png|Deck=plan view]]\n"))
        code, out = self.run_cli("--write")
        self.assertEqual(code, 0, out)
        self.assertNotIn("WARNING", out)
        self.assertIn("PUBLISHED\tDocuments/Deck=plan view.md", out)
        listing = (self.vault / "_meta/publish-list.yaml").read_text()
        self.assertIn("Documents/Deck=plan view.md", listing)

    def test_a_failed_list_call_is_never_published(self):
        import vault_check
        self.with_publish_list()

        class Failed:
            data, why = None, "tool broke"
        vault_check.ask_publish_tool = lambda v, args, **k: Failed
        self.shows = {"_attachments/quay-map.png"}
        self.put("_attachments/quay-map.png", png(2000, 1000))
        self.put("Locations/Harrow Quay.md", note("Harrow Quay", "location",
                                                   "![[quay-map.png]]\n"))
        code, out = self.run_cli("--write")
        self.assertEqual(code, 0, out)
        self.assertNotIn("PUBLISHED", out)
        self.assertIn("WARNING\tDocuments/Quay map.md\t\tcould not be put on the publish list (tool broke)", out)
        # the embed stays: its map is not on the list
        self.assertNotIn("REMOVED", out)
        self.assertIn("left in place: Documents/Quay map.md is not on the publish list", out)
        self.assertIn("![[quay-map.png]]", (self.vault / "Locations/Harrow Quay.md").read_text())

    def test_an_unreadable_publish_list_keeps_the_shown_embed(self):
        import vault_check
        self.with_publish_list()

        class Failed:
            why = "manifest list timed out"
        vault_check.publish_list_sets = lambda v: (None, Failed)
        self.shows = {"_attachments/quay-map.png"}
        self.put("_attachments/quay-map.png", png(2000, 1000))
        self.put("Locations/Harrow Quay.md", note("Harrow Quay", "location",
                                                   "![[quay-map.png]]\n"))
        code, out = self.run_cli("--write")
        self.assertEqual(code, 0, out)
        self.assertNotIn("REMOVED", out)
        self.assertIn("manifest list timed out", out)
        self.assertIn("![[quay-map.png]]", (self.vault / "Locations/Harrow Quay.md").read_text())

    def test_hidden_drafts_are_said(self):
        self.with_publish_list(hides=True)
        self.shows = {"_attachments/quay-map.png"}
        self.put("_attachments/quay-map.png", png(2000, 1000))
        self.put("Locations/Harrow Quay.md", note("Harrow Quay", "location",
                                                   "![[quay-map.png]]\n"))
        code, out = self.run_cli()
        self.assertRegex(out, r"WARNING\tDocuments/Quay map.md\t.*hide.drafts is on")

    # --- the players' half publishes only on the built site's word ---

    def gm_notes_twins(self, hide="## GM Notes\n\n{embeds}"):
        self.put("_attachments/map-mill-race-player-s4.jpg", png(2800, 1700))
        self.put("_attachments/map-mill-race-keeper-s4.jpg", png(2800, 1700))
        embeds = ("![[map-mill-race-player-s4.jpg]]\n\n"
                  "![[map-mill-race-keeper-s4.jpg]]\n")
        self.put("Locations/Mill.md", note("Mill", "location",
                 "The mill.\n\n" + hide.format(embeds=embeds)))

    def test_a_players_half_the_site_does_not_show_is_publish_false(self):
        # No publish list, hide.drafts off: a DRAFT note would publish at the
        # next build. Whether the site cannot be asked or says it does not
        # show the picture, the players' note is filed `publish: false`.
        for shows in (None, set()):
            with self.subTest(shows=shows):
                self.tearDown_vault()
                self.shows = shows
                self.gm_notes_twins()
                code, out = self.run_cli("--write")
                self.assertEqual(code, 0, out)
                player = self.fm("Documents/Mill race map.md")
                self.assertEqual(player["publish"], "false")
                self.assertNotIn("PUBLISH", out)
                self.assertNotIn("publish", self.fm("Documents/Mill race map (GM).md"))

    def test_hidden_text_never_decides_publication(self):
        # Obsidian comments and hidden callouts the local scan may miss: only
        # the built site's answer opens a players' map up.
        for hide in ("%%\n{embeds}%%\n",
                     "> [!gm]- Keeper\n> {embeds}"):
            with self.subTest(hide=hide):
                self.tearDown_vault()
                self.gm_notes_twins(hide)
                code, out = self.run_cli("--write")
                self.assertEqual(code, 0, out)
                self.assertEqual(self.fm("Documents/Mill race map.md")["publish"], "false")
                self.assertNotIn("PUBLISH", out)

    def test_a_shown_players_half_publishes(self):
        asked = self.with_publish_list()
        self.shows = {"_attachments/map-mill-race-player-s4.jpg"}
        self.gm_notes_twins()
        code, out = self.run_cli("--write")
        self.assertEqual(code, 0, out)
        self.assertNotIn("publish", self.fm("Documents/Mill race map.md"))
        self.assertIn("PUBLISHED\tDocuments/Mill race map.md", out)
        self.assertEqual(len(asked), 1)

    def test_a_same_named_picture_elsewhere_does_not_open_a_plate_up(self):
        self.shows = {"Handouts/Old/map-mill-race-player-s4.jpg"}
        self.put("Handouts/Old/map-mill-race-player-s4.jpg", png(10, 10))
        self.gm_notes_twins()
        self.run_cli("--write")
        self.assertEqual(self.fm("Documents/Mill race map.md")["publish"], "false")

    def tearDown_vault(self):
        for child in list(self.vault.iterdir()):
            if child.name != "Documents":
                shutil.rmtree(child) if child.is_dir() else child.unlink()
        for child in (self.vault / "Documents").iterdir():
            if child.name != "Letter.md":
                child.unlink()

    # --- an embed leaves its place only when no player page loses it ---

    def test_a_shown_embed_stays_when_its_new_map_does_not_publish(self):
        self.with_publish_list(hides=True)
        self.shows = {"_attachments/quay-map.png"}
        self.put("_attachments/quay-map.png", png(2000, 1000))
        self.put("Locations/Harrow Quay.md", note("Harrow Quay", "location",
                                                   "![[quay-map.png]]\n"))
        code, out = self.run_cli("--write")
        self.assertEqual(code, 0, out)
        self.assertNotIn("REMOVED", out)
        self.assertIn("left in place", out)
        self.assertIn("![[quay-map.png]]", (self.vault / "Locations/Harrow Quay.md").read_text())

    def test_an_embed_stays_when_the_site_cannot_be_asked(self):
        self.shows = None
        self.put("_attachments/mill-plan.png", png(1500, 900))
        self.put("Locations/Mill.md", note("Mill", "location",
                 "## GM Notes\n\n![[mill-plan.png]]\n"))
        code, out = self.run_cli("--write")
        self.assertEqual(code, 0, out)
        self.assertIn("![[mill-plan.png]]", (self.vault / "Locations/Mill.md").read_text())

    def filed_quay(self):
        self.put("_attachments/quay-map.png", png(2000, 1000))
        self.put("Documents/Quay Map.md", "---\nname: Quay Map\ntype: document\n"
                 "canon_status: DRAFT\ndoc_type: map\nmap_of: \"[[Harrow Quay]]\"\n"
                 "portrait: \"_attachments/quay-map.png\"\n---\n")
        self.put("Locations/Harrow Quay.md", note("Harrow Quay", "location",
                 "Intro.\n\n![[quay-map.png]]\n"))

    def test_an_unpublished_filed_map_leaves_a_shown_embed_alone(self):
        self.filed_quay()
        self.shows = {"_attachments/quay-map.png"}
        map_split._published_notes = lambda v: {"Locations/Harrow Quay.md"}
        code, out = self.run_cli("--write")
        self.assertEqual(code, 0, out)
        self.assertNotIn("REMOVED", out)
        self.assertIn("![[quay-map.png]]", (self.vault / "Locations/Harrow Quay.md").read_text())
        # once the map note publishes, the embed goes
        map_split._published_notes = lambda v: {"Locations/Harrow Quay.md", "Documents/Quay Map.md"}
        code, out = self.run_cli("--write")
        self.assertIn("REMOVED\tLocations/Harrow Quay.md", out)

    def test_the_filed_sweep_honours_the_note_selection(self):
        self.filed_quay()
        self.put("_attachments/mill-plan.png", png(1500, 900))
        self.put("Locations/Mill.md", note("Mill", "location", "![[mill-plan.png]]\n"))
        before = (self.vault / "Locations/Harrow Quay.md").read_bytes()
        code, out = self.run_cli("Locations/Mill.md", "--write")
        self.assertEqual(code, 0, out)
        self.assertNotIn("Harrow Quay", out)
        self.assertEqual((self.vault / "Locations/Harrow Quay.md").read_bytes(), before)

    def test_an_already_filed_picture_leaves_its_place(self):
        self.put("_attachments/quay-map.png", png(2000, 1000))
        self.put("Documents/Quay Map.md", "---\nname: Quay Map\ntype: document\n"
                 "doc_type: map\nmap_of: \"[[Harrow Quay]]\"\n"
                 "portrait: \"_attachments/quay-map.png\"\n---\n")
        self.put("Locations/Harrow Quay.md", note("Harrow Quay", "location",
                 "Intro.\n\n![[quay-map.png]]\n\nSee ![[quay-map.png]] here.\n"))
        self.put("Locations/Mill.md", note("Mill", "location", "![[quay-map.png]]\n"))
        code, out = self.run_cli()
        self.assertIn("WOULD-REMOVE\tLocations/Harrow Quay.md\tline", out)
        self.assertIn("shares its line with other text", out)
        self.assertNotIn("Locations/Mill.md", out)
        self.assertIn("![[quay-map.png]]\n\nSee", (self.vault / "Locations/Harrow Quay.md").read_text())
        code, out = self.run_cli("--write")
        self.assertEqual(code, 0, out)
        text = (self.vault / "Locations/Harrow Quay.md").read_text()
        self.assertNotIn("Intro.\n\n![[quay-map.png]]", text)
        self.assertIn("See ![[quay-map.png]] here.", text)
        self.assertIn("![[quay-map.png]]", (self.vault / "Locations/Mill.md").read_text())

    def test_an_already_filed_picture_leaves_its_place_as_a_markdown_embed(self):
        self.shows = {"_attachments/quay-map.png"}
        self.put("_attachments/quay-map.png", png(2000, 1000))
        self.put("Documents/Quay Map.md", "---\nname: Quay Map\ntype: document\n"
                 "doc_type: map\nmap_of: \"[[Harrow Quay]]\"\n"
                 "portrait: \"_attachments/quay-map.png\"\n---\n")
        self.put("Locations/Harrow Quay.md", note("Harrow Quay", "location",
                 "Intro.\n\n![The quay](../_attachments/quay-map.png)\n"))
        code, out = self.run_cli()
        self.assertIn("WOULD-REMOVE\tLocations/Harrow Quay.md", out)
        code, out = self.run_cli("--write")
        self.assertEqual(code, 0, out)
        self.assertNotIn("quay-map.png", (self.vault / "Locations/Harrow Quay.md").read_text())

    def test_a_public_map_of_another_place_does_not_free_the_embed(self):
        self.shows = {"_attachments/quay-map.png"}
        self.put("_attachments/quay-map.png", png(2000, 1000))
        self.put("Documents/Quay Map.md", "---\nname: Quay Map\ntype: document\n"
                 "doc_type: map\nmap_of: \"[[Harrow Quay]]\"\n"
                 "portrait: \"_attachments/quay-map.png\"\n---\n")
        self.put("Documents/Mill Map.md", "---\nname: Mill Map\ntype: document\n"
                 "doc_type: map\nmap_of: \"[[Mill]]\"\n"
                 "portrait: \"_attachments/quay-map.png\"\n---\n")
        self.put("Locations/Harrow Quay.md", note("Harrow Quay", "location", "![[quay-map.png]]\n"))
        self.put("Locations/Mill.md", note("Mill", "location", "![[quay-map.png]]\n"))
        everything = map_split._published_notes(self.vault)
        map_split._published_notes = lambda v: everything - {"Documents/Quay Map.md"}
        code, out = self.run_cli()
        self.assertEqual(code, 0, out)
        self.assertIn("WOULD-REMOVE\tLocations/Mill.md", out)
        self.assertNotIn("WOULD-REMOVE\tLocations/Harrow Quay.md", out)
        self.assertIn("Locations/Harrow Quay.md\tline", out)

    def test_an_ambiguous_map_of_keeps_the_embeds(self):
        self.put("_attachments/quay-map.png", png(2000, 1000))
        self.put("Documents/Quay Map.md", "---\nname: Quay Map\ntype: document\n"
                 "doc_type: map\nmap_of: \"[[Harrow Quay]]\"\n"
                 "portrait: \"_attachments/quay-map.png\"\n---\n")
        self.put("Locations/Harrow Quay.md", note("Harrow Quay", "location", "![[quay-map.png]]\n"))
        self.put("Old/Harrow Quay.md", note("Harrow Quay", "location", "![[quay-map.png]]\n"))
        code, out = self.run_cli()
        self.assertEqual(code, 0, out)
        self.assertNotIn("WOULD-REMOVE", out)

    def test_a_failed_embed_removal_reports_the_notes_written(self):
        from unittest import mock
        self.shows = {"_attachments/quay-map.png"}
        self.put("_attachments/quay-map.png", png(2000, 1000))
        self.put("Locations/Harrow Quay.md", note("Harrow Quay", "location",
                                                   "![[quay-map.png]]\n"))
        with mock.patch.object(map_split, "take_out_held",
                               side_effect=map_split.vw.WriteError("boom")):
            code, out = self.run_cli("--write")
        self.assertEqual(code, 2, out)
        self.assertNotIn("nothing written", out)
        self.assertIn("CREATED\tDocuments/Quay map.md", out)
        self.assertTrue((self.vault / "Documents/Quay map.md").exists())

    def test_a_selected_note_still_sees_the_other_places_embedding_its_plate(self):
        self.put("_attachments/quay-map.png", png(2000, 1000))
        self.put("Locations/Harrow Quay.md", note("Harrow Quay", "location", "![[quay-map.png]]\n"))
        self.put("Locations/Mill.md", note("Mill", "location", "![[quay-map.png]]\n"))
        code, out = self.run_cli("Locations/Mill.md")
        self.assertEqual(code, 0, out)
        self.assertIn("filed with a blank map_of", out)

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
