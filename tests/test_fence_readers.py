"""The script-side fence readers use the shared `vaultlib.fence_step` rule
(#999): a fence closes only on a bare run of its own mark, at least as long
as the opener, so a ```` example holding a ``` line, or a ~~~ one holding
```, is one block and nothing in it is read."""
from __future__ import annotations

import json
import shutil
import subprocess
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
        example = "### Prep Checklist\n- [x] done"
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
        out, fence, items = [], None, vl.ListState()
        for line in text.split("\n"):
            fence, edge = vl.fence_step(line, fence, items=items)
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

    def test_top_level_indented_fence_runs_to_its_closer(self) -> None:
        # not in a list item: content back at column zero stays fenced (the
        # publish tool's parser, tools/publish/lib/fences.js)
        for opener in ("  ```", " ~~~", "   ```"):
            with self.subTest(opener=opener):
                self.assertEqual(
                    self.walk(f"para\n\n{opener}\nx\n# [[Bob]]\n{opener.strip()}\nz"),
                    [False, False, True, True, True, True, False])

    def test_indented_fence_after_a_dedented_list_is_top_level(self) -> None:
        self.assertEqual(
            self.walk("- item\n\npara\n  ```\nx\n# H\n  ```\nz"),
            [False, False, False, True, True, True, True, False])

    def test_fence_under_a_nested_item_ends_at_dedent(self) -> None:
        self.assertEqual(
            self.walk("- a\n  - b\n    ```\n    x\n  - c\nz"),
            [False, False, True, True, False, False])

    def test_four_spaces_outside_a_list_is_no_fence(self) -> None:
        self.assertEqual(self.walk("para\n\n    ```\n    x\n# H"),
                         [False, False, False, False, False])

    def test_callers_read_a_top_level_indented_fence_whole(self) -> None:
        body = "  ```\n# [[Bob]]\n## Example\n  ```\n"
        self.assertEqual(
            [n for n, _, _ in vw.split_entries("# [[Anne]]\n" + body)],
            ["Anne"])
        out = sc.outline(body + "## Real\ntext\n")
        self.assertNotIn("Example", out)
        self.assertIn("## Real", out)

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


FENCES_JS = REPO / "tools" / "publish" / "lib" / "fences.js"


@unittest.skipUnless(shutil.which("node") and
                     (REPO / "tools" / "publish" / "node_modules" / "markdown-it").is_dir(),
                     "node or markdown-it is not installed")
class FenceReadersAgreeTests(unittest.TestCase):
    """`vaultlib.fence_step` and the publish tool's `fencedLines` read the
    same lines as code."""
    SHAPES = (
        "para\n\n  ```\nx\n# [[Bob]]\n  ```\nz",
        "para\n\n ~~~\nx\n# H\nz",
        "- item\n  ~~~\n  x\n## Public\ntext",
        "- item\n  ```\n  a\n\n  b\n  ```\nz",
        "- a\n  - b\n    ```\n    x\n  - c\nz",
        "- item\n\npara\n  ```\nx\n  ```\nz",
        "para\n\n    ```\n    x\n# H",
        "1. item\n   ```\n   x\n# H\n",
    )

    def js(self, text: str) -> list[bool]:
        script = ("const {fencedLines}=require(process.argv[1]);"
                  "const t=require('fs').readFileSync(0,'utf8');"
                  "console.log(JSON.stringify(fencedLines(t.split('\\n'))))")
        out = subprocess.run(["node", "-e", script, str(FENCES_JS)],
                             input=text, capture_output=True, text=True,
                             check=True, cwd=REPO / "tools" / "publish")
        return json.loads(out.stdout)

    def py(self, text: str) -> list[bool]:
        out, fence, items = [], None, vl.ListState()
        for line in text.split("\n"):
            fence, edge = vl.fence_step(line, fence, items=items)
            out.append(fence is not None or edge)
        return out

    def test_the_readers_agree(self) -> None:
        for text in self.SHAPES:
            with self.subTest(text=text):
                self.assertEqual(self.py(text), self.js(text))


if __name__ == "__main__":
    unittest.main()
