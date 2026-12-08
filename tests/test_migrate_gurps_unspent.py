"""Update step `gurps-unspent-row` (#1013): a GURPS PC sheet whose Points
Summary has no Unspent row gets one (0), so wrap-up's End of night award
(`sheet set <PC> cp=+N`) has a row to land on. Nothing else changes."""
import shutil
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent
                       / "skills" / "shared" / "scripts"))

import migrate_vault as mv  # noqa: E402
from migrate_core import WILL  # noqa: E402

PC = "Characters/PCs/Karl.md"
SUMMARY = ("## Points Summary\n\n| Category | Points |\n|----------|--------|\n"
           "| Attributes | 90 |\n| Skills | 8 |\n| **Total** | **98** |\n")


def sheet(summary=SUMMARY, eol="\n", kind="pc"):
    text = (f"---\ntype: {kind}\nstatus: active\n---\n# Karl\n\n"
            "## Skills\n\n| Skill | Pts |\n|---|---|\n| Brawling | 2 |\n\n"
            + summary + "\n## Equipment\n\n| Item | Weight |\n|---|---|\n"
            "| Knife | 1 |\n")
    return text.replace("\n", eol)


def make_vault(case, notes):
    vault = Path(tempfile.mkdtemp(prefix="mig-unspent-"))
    case.addCleanup(shutil.rmtree, vault, ignore_errors=True)
    for rel, text in notes.items():
        path = vault / rel
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(text.encode("utf-8"))
    return vault


class UnspentRowTests(unittest.TestCase):
    def test_the_check_is_declared(self):
        check = next(c for c in mv.VAULT_CHECKS if c.name == "gurps-unspent-row")
        self.assertEqual((check.band, check.kind), (3, "bookkeeping"))

    def test_a_sheet_without_the_row_gets_it_under_the_table(self):
        v = make_vault(self, {PC: sheet()})
        (item,) = mv.find_gurps_unspent_row(v)
        self.assertEqual((item.id, item.group), ("gurps-unspent-row", WILL))
        item.apply(None)
        self.assertEqual((v / PC).read_bytes().decode("utf-8"),
                         sheet(SUMMARY + "| Unspent | 0 |\n"))
        self.assertEqual(mv.find_gurps_unspent_row(v), [])

    def test_line_endings_are_kept(self):
        v = make_vault(self, {PC: sheet(eol="\r\n")})
        (item,) = mv.find_gurps_unspent_row(v)
        item.apply(None)
        self.assertEqual((v / PC).read_bytes().decode("utf-8"),
                         sheet(SUMMARY + "| Unspent | 0 |\n", eol="\r\n"))

    def test_a_sheet_with_a_row_in_any_spelling_is_left_alone(self):
        for row in ("| Unspent | 3 |\n", "| **Unspent** | 3 |\n",
                    "| Unspent points | |\n"):
            with self.subTest(row=row):
                v = make_vault(self, {PC: sheet(SUMMARY + row)})
                self.assertEqual(mv.find_gurps_unspent_row(v), [])

    def test_other_notes_are_left_alone(self):
        npc = sheet(kind="npc")
        template = sheet()
        no_summary = "---\ntype: pc\n---\n# Kess\n\nNo Points Summary here.\n"
        v = make_vault(self, {"NPCs/Hollis.md": npc,
                              "_Templates/_Template_PC.md": template,
                              "Characters/PCs/Kess.md": no_summary,
                              "_archive/Karl.md": sheet()})
        self.assertEqual(mv.find_gurps_unspent_row(v), [])


if __name__ == "__main__":
    unittest.main()
