#!/usr/bin/env python3
"""#1025: the touched log, `_meta/touched.json`, written by vault-write."""

import json
import sys
import unittest
from datetime import datetime, timedelta, timezone
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
sys.path.insert(0, str(Path(__file__).resolve().parent.parent
                       / "skills" / "shared" / "scripts"))

import touched_log  # noqa: E402
from test_vault_write import (  # noqa: E402
    INDEX, INDEX_REL, NPC, NPC_REL, S2, WRAP_REL, make_vault, read, run)
from test_vw_batch import BOLA, NEW_NPC, WHOLE, batch  # noqa: E402

LOG = "_meta/touched.json"
PC_REL = "Characters/PCs/Ann.md"
PC = "---\ntype: pc\nplayer: Sam\n---\n\n# Ann\n\n## Campaign Log\n\n"
SCENE_REL = "Chapters/Chapter 1/Scenes/The Second Night.md"
SCENE = "---\ntype: scene\nchapter: \"[[Chapter 1]]\"\nstatus: planned\n---\n\n## Notes\n\n"


def notes(vault):
    return json.loads((vault / LOG).read_text(encoding="utf-8"))["notes"]


class TouchedLogTests(unittest.TestCase):
    def vault(self, **extra):
        files = {INDEX_REL: INDEX, NPC_REL: NPC, PC_REL: PC, SCENE_REL: SCENE}
        files.update(extra)
        return make_vault(self, files)

    def test_batch_edit_records_the_npc_not_the_pc_or_scene(self):
        vault = self.vault()
        text = (f'=== section {NPC_REL} "Campaign Log" --append\n{S2}x.\n'
                f'=== section {PC_REL} "Campaign Log" --append\n{S2}y.\n'
                f'=== section "{SCENE_REL}" Notes --append\nz\n')
        code, out = batch(vault, text, "--write")
        self.assertEqual(code, 0, out)
        got = notes(vault)
        self.assertEqual(list(got), [NPC_REL])
        data = json.loads((vault / LOG).read_text(encoding="utf-8"))
        self.assertEqual(data["version"], 1)
        self.assertRegex(got[NPC_REL], r"^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$")

    def test_a_plan_records_nothing(self):
        vault = self.vault()
        batch(vault, f'=== section {NPC_REL} "Campaign Log" --append\n{S2}x.\n')
        self.assertFalse((vault / LOG).exists())

    def test_note_new_is_recorded_on_a_single_write(self):
        vault = self.vault()
        code, out = run(vault, "entity-new", "--type", "npc", "--name",
                        "Bola", "--write", stdin="")
        self.assertEqual(code, 0, out)
        self.assertEqual(len(notes(vault)), 1, notes(vault))

    def test_a_wrapup_batch_records_nothing(self):
        vault = self.vault()
        code, out = batch(vault, WHOLE, "--write")
        self.assertEqual(code, 0, out)
        self.assertTrue((vault / BOLA).exists())
        self.assertEqual(notes(vault), {})

    def test_blocks_fed_from_a_wrapup_count_as_wrapup(self):
        for cmd, args in (("story", ["--wrapup", "W"]),
                          ("threads", ["--wrapup=W"]),
                          ("names", ["--wrapup", "W"]),
                          ("scene-played", [])):
            self.assertTrue(touched_log.skip_batch([(cmd, args)]), cmd)
        self.assertFalse(touched_log.skip_batch([("section", ["N", "H"])]))

    def test_a_batch_with_wrapup_records_no_notes_and_sets_wrapup_at(self):
        vault = self.vault()
        code, out = batch(vault, f'=== section {NPC_REL} "Campaign Log" '
                          f'--append\n{S2}x.\n', "--wrapup", WRAP_REL,
                          "--write")
        self.assertEqual(code, 0, out)
        self.assertIn("x.", read(vault, NPC_REL))
        data = json.loads((vault / LOG).read_text(encoding="utf-8"))
        self.assertEqual(data["notes"], {})
        self.assertRegex(data["wrapup_at"], r"^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$")

    def test_a_wrapup_batch_sets_wrapup_at_and_later_edits_keep_it(self):
        vault = self.vault()
        batch(vault, WHOLE, "--write")
        at = json.loads((vault / LOG).read_text(encoding="utf-8"))["wrapup_at"]
        batch(vault, f'=== section {NPC_REL} "Campaign Log" --append\n'
              f'{S2}x.\n', "--write")
        data = json.loads((vault / LOG).read_text(encoding="utf-8"))
        self.assertEqual(data["wrapup_at"], at)
        self.assertEqual(list(data["notes"]), [NPC_REL])

    def test_a_prop_is_recorded(self):
        vault = self.vault(**{"Chapters/Lyon/Lyon.md":
                              '---\ntype: chapter\ntitle: "Lyon"\n---\n'})
        code, out = run(vault, "prop-new", "--chapter", "Lyon", "--title",
                        "Invitation", "--write")
        self.assertEqual(code, 0, out)
        self.assertEqual(list(notes(vault)),
                         ["Chapters/Lyon/Props/Invitation.md"])

    def test_latest_wins_and_one_entry_per_note(self):
        vault = self.vault()
        for _ in range(2):
            batch(vault, f'=== section {NPC_REL} "Campaign Log" --append\n'
                  f'{S2}x.\n', "--write")
        self.assertEqual(list(notes(vault)), [NPC_REL])

    def test_corrupt_log_is_rewritten_and_the_write_still_lands(self):
        vault = self.vault(**{LOG: "{not json"})
        code, out = batch(vault, f'=== section {NPC_REL} "Campaign Log" '
                          f'--append\n{S2}x.\n', "--write")
        self.assertEqual(code, 0, out)
        self.assertIn("x.", read(vault, NPC_REL))
        self.assertEqual(list(notes(vault)), [NPC_REL])

    def test_old_and_vanished_entries_are_dropped(self):
        old = (datetime.now(timezone.utc) - timedelta(days=91)).strftime(
            "%Y-%m-%dT%H:%M:%SZ")
        fresh = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
        seed = json.dumps({"version": 1, "notes": {
            "Characters/NPCs/Gone.md": fresh, PC_REL: old}})
        vault = self.vault(**{LOG: seed})
        batch(vault, f'=== section {NPC_REL} "Campaign Log" --append\n'
              f'{S2}x.\n', "--write")
        self.assertEqual(list(notes(vault)), [NPC_REL])

    def test_apply_without_commands_records_nothing(self):
        import vault_write as vw
        vault = self.vault()
        b = vw.Batch(vault)
        b.put(NPC_REL, NPC + "\nmore\n")
        vw.apply(b)
        self.assertFalse((vault / LOG).exists())

    def test_the_file_is_not_a_note_the_checks_complain_about(self):
        import vaultlib
        self.assertTrue(vaultlib.is_skipped_path(LOG)
                        or vaultlib.run_sheet_left_out(LOG))


if __name__ == "__main__":
    unittest.main()
