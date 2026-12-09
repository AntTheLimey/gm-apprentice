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
import vaultlib as vl  # noqa: E402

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


# A fence inside a list item (#1032): the item's indent sets the opener, a
# closer may sit up to three spaces past it, and the item's end closes it.
LISTED = "- item\n  ~~~\n  x\n     ~~~\n"


class ListFenceTests(unittest.TestCase):
    def walk(self, text: str) -> list[bool]:
        """Per line, whether the fence rule reads it as code."""
        out, fence = [], None
        for line in text.split("\n"):
            fence, edge = vl.fence_step(line, fence)
            out.append(fence is not None or edge)
        return out

    def test_two_space_opener_five_space_closer(self) -> None:
        self.assertEqual(self.walk(LISTED + "# [[Bob]]"),
                         [False, True, True, True, False])

    def test_item_end_closes_the_fence(self) -> None:
        self.assertEqual(self.walk("- item\n  ~~~\n  x\n## Public\ntext"),
                         [False, True, True, False, False])

    def test_blank_line_keeps_the_fence_open(self) -> None:
        self.assertEqual(self.walk("- item\n  ```\n  a\n\n  b\n  ```\nz"),
                         [False, True, True, True, True, True, False])

    def test_four_space_opener(self) -> None:
        self.assertEqual(self.walk("- item\n    ```\n    | a |\n    ```\nz"),
                         [False, True, True, True, False])

    def test_top_level_tilde_fence_runs_to_the_end(self) -> None:
        self.assertEqual(self.walk("~~~\nx\n## H\ntext"),
                         [True, True, True, True])

    def test_short_or_other_closer_stays_open(self) -> None:
        self.assertEqual(self.walk("- i\n  ````\n  ```\n  ~~~\n  ````\nz"),
                         [False, True, True, True, True, False])

    def test_closer_four_past_the_item_is_code(self) -> None:
        self.assertEqual(self.walk("- i\n  ~~~\n      ~~~\n  ~~~\nz"),
                         [False, True, True, True, False])

    def test_flat_reads_no_list_items(self) -> None:
        out, fence = [], None
        for line in "- i\n  ~~~\n  x\n## H\n  ~~~\nz".split("\n"):
            fence, edge = vl.fence_step(line, fence, flat=True)
            out.append(fence is not None or edge)
        self.assertEqual(out, [False, True, True, True, True, False])

    def test_callers_read_the_closer(self) -> None:
        text = "# [[Anne]]\n" + LISTED + "# [[Bob]]\nbody\n"
        self.assertEqual([n for n, _, _ in vw.split_entries(text)],
                         ["Anne", "Bob"])
        self.assertEqual(vl._notes_h1(LISTED.split("\n") + ["# Real"]), "Real")
        out = sc.outline("- item\n  ~~~\n  x\n## Public\ntext\n")
        self.assertIn("## Public", out)
        self.assertEqual(
            vw.export_entries("## NPCs\n### First\n" + LISTED + "### Anne\n"),
            [("NPCs", "First"), ("NPCs", "Anne")])

    def test_license_table_in_a_four_space_fence_is_skipped(self) -> None:
        lines = ["- item", "    ```", "    | Alpha | Dmg | Reach |",
                 "    |---|---|---|", "    | a | b | c |", "    ```"]
        self.assertEqual(lc._tables(lines), [])


if __name__ == "__main__":
    unittest.main()
