"""Update step `run-sheet-one-section-retired`: the run sheet is one page (the
Stage), so `vault.run_sheet.one_section` reads nothing. A vault that still
writes it has the line taken out, so `gma settings` does not warn of it; the
other run sheet settings stay as written."""

import shutil
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent
                       / "skills" / "shared" / "scripts"))
sys.path.insert(0, str(Path(__file__).resolve().parent))

import migrate_vault as mv  # noqa: E402
from migrate_core import WILL  # noqa: E402
from migrate_helpers import NEEDS_NODE  # noqa: E402
from vaultlib import settings, settings_written  # noqa: E402

NAME = "vault.run_sheet.one_section"


def make_vault(case, run_sheet):
    """A vault on the settings file; `run_sheet` is the lines under
    `vault.run_sheet` (none: no run_sheet block)."""
    vault = Path(tempfile.mkdtemp(prefix="mig-one-section-")) / "Vault"
    case.addCleanup(shutil.rmtree, vault.parent, ignore_errors=True)
    (vault / "_meta").mkdir(parents=True)
    text = "version: 1\nvault:\n  system: coc-7e\n"
    if run_sheet:
        text += "  run_sheet:\n" + "".join(f"    {line}\n" for line in run_sheet)
    (vault / "_meta" / "vault-config.yaml").write_text(text, encoding="utf-8")
    return vault


class DeclaredTests(unittest.TestCase):
    def test_the_check_is_declared_as_config_bookkeeping(self):
        check = next(c for c in mv.VAULT_CHECKS
                     if c.name == "run-sheet-one-section-retired")
        self.assertEqual((check.release, check.band, check.kind),
                         (None, 2, "bookkeeping"))


@NEEDS_NODE
class OneSectionRetiredTests(unittest.TestCase):
    def test_run_sheet_one_section_retired_strips_key(self):
        vault = make_vault(self, ["one_section: false"])
        self.assertEqual(settings_written(vault, NAME), (False, "file"))
        (item,) = mv.find_run_sheet_one_section_retired(vault)
        self.assertEqual((item.id, item.group),
                         ("run-sheet-one-section-retired", WILL))
        self.assertEqual(item.apply(None),
                         [f"removed {NAME} (the run sheet is one page now)"])
        self.assertEqual(settings_written(vault, NAME), (None, "default"))
        self.assertNotIn("one_section", (vault / "_meta" / "vault-config.yaml")
                         .read_text(encoding="utf-8"))
        # a second pass finds nothing
        self.assertEqual(mv.find_run_sheet_one_section_retired(vault), [])

    def test_run_sheet_one_section_retired_leaves_other_run_sheet_keys(self):
        vault = make_vault(self, ["one_section: true", "row_damage_box: true",
                                  "side_colours: colour_blind"])
        (item,) = mv.find_run_sheet_one_section_retired(vault)
        item.apply(None)
        s = settings(vault)
        self.assertIs(s.get("vault.run_sheet.row_damage_box"), True)
        self.assertEqual(s.get("vault.run_sheet.side_colours"), "colour_blind")
        self.assertEqual(s.get("vault.system"), "coc-7e")
        self.assertEqual(settings_written(vault, NAME), (None, "default"))

    def test_not_written_gives_nothing(self):
        self.assertEqual(mv.find_run_sheet_one_section_retired(
            make_vault(self, ["row_damage_box: true"])), [])
        self.assertEqual(mv.find_run_sheet_one_section_retired(
            make_vault(self, [])), [])


if __name__ == "__main__":
    unittest.main()
