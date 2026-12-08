"""The script-side fence readers use the shared `vaultlib.fence_step` rule
(#999): a fence closes only on a bare run of its own mark, at least as long
as the opener, so a ```` example holding a ``` line, or a ~~~ one holding
```, is one block and nothing in it is read."""
from __future__ import annotations

import sys
import unittest
from pathlib import Path

REPO = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(REPO / "skills" / "shared" / "scripts"))
sys.path.insert(0, str(REPO / "scripts"))

import license_check as lc  # noqa: E402
import qa_checks as qa  # noqa: E402
import session_context as sc  # noqa: E402
import vault_write as vw  # noqa: E402

# A fenced example holding a shorter fence of its own mark, and one of the
# other mark: everything between the outer lines is code.
NESTED = ("````md", "```", "BODY", "```", "````")
MIXED = ("~~~md", "```", "BODY", "~~~")


def wrap(shape: tuple[str, ...], body: str) -> str:
    return "\n".join(line if line != "BODY" else body for line in shape)


class FenceReaderTests(unittest.TestCase):
    def test_tally_findings_skips_an_example_finding(self) -> None:
        example = ("## Critical Findings\n\n### Example\n"
                   "**Status:** Fixed")
        for shape in (NESTED, MIXED):
            with self.subTest(shape=shape[0]):
                body = wrap(shape, example) + "\n"
                self.assertEqual(qa.tally_findings(body)["findings_total"], 0)

    def test_drop_settled_leaves_a_fenced_block_alone(self) -> None:
        example = "### Keeper Checklist\n- [x] done"
        for shape in (NESTED, MIXED):
            with self.subTest(shape=shape[0]):
                text = wrap(shape, example)
                self.assertEqual(sc._drop_settled(text), text)

    def test_outline_skips_a_fenced_heading(self) -> None:
        for shape in (NESTED, MIXED):
            with self.subTest(shape=shape[0]):
                body = wrap(shape, "## Example") + "\n## Real\ntext\n"
                out = sc.outline(body)
                self.assertNotIn("Example", out)
                self.assertIn("## Real", out)

    def test_stub_provenance_leaves_a_fenced_block_alone(self) -> None:
        for shape in (NESTED, MIXED):
            with self.subTest(shape=shape[0]):
                body = wrap(shape, "## Reconciliation Context\nx") + "\n"
                self.assertEqual(sc._stub_provenance(body), body)

    def test_split_entries_skips_a_fenced_entry_line(self) -> None:
        for shape in (NESTED, MIXED):
            with self.subTest(shape=shape[0]):
                text = "# [[Anne]]\n" + wrap(shape, "# [[Bob]]") + "\n"
                names = [n for n, _, _ in vw.split_entries(text)]
                self.assertEqual(names, ["Anne"])

    def test_export_entries_skips_a_fenced_heading(self) -> None:
        for shape in (NESTED, MIXED):
            with self.subTest(shape=shape[0]):
                text = ("## NPCs\n" + wrap(shape, "### Fake")
                        + "\n### Real\n")
                self.assertEqual(vw.export_entries(text), [("NPCs", "Real")])

    def test_license_tables_skip_a_fenced_table(self) -> None:
        for shape in (NESTED, MIXED):
            with self.subTest(shape=shape[0]):
                lines = wrap(shape, "| a | b |\n|---|---|\n| 1 | 2 |").split("\n")
                self.assertEqual(lc._tables(lines), [])


if __name__ == "__main__":
    unittest.main()
