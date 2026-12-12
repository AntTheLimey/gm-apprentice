#!/usr/bin/env python3
"""The Document map fields: map_of and keeper_overlay."""

from __future__ import annotations

import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SCRIPTS = ROOT / "skills" / "shared" / "scripts"
sys.path.insert(0, str(SCRIPTS))

import vaultlib  # noqa: E402


def validate(extra: str) -> tuple[int, str]:
    with tempfile.TemporaryDirectory(prefix="map-fields-") as tmp:
        note = Path(tmp) / "Documents" / "Map.md"
        note.parent.mkdir(parents=True)
        note.write_text("---\nname: Map\ntype: document\ncanon_status: DRAFT\n"
                        f"doc_type: map\n{extra}---\n\n# Map\n", encoding="utf-8")
        result = subprocess.run(
            [sys.executable, str(ROOT / "scripts" / "validate_schema.py"), tmp],
            capture_output=True, text=True)
    return result.returncode, result.stdout + result.stderr


class MapFieldTests(unittest.TestCase):
    def test_keeper_overlay_values(self):
        self.assertIn("keeper_overlay", validate("keeper_overlay: maybe\n")[1])
        for value in ("true", "false", "True", "FALSE"):
            code, out = validate(f"keeper_overlay: {value}\n")
            self.assertEqual(code, 0, out)
            self.assertIn("Validated 1 files", out)
            self.assertNotIn("keeper_overlay", out)

    def test_document_template_has_map_fields(self):
        text = (SCRIPTS.parent / "templates" / "document.md").read_text(encoding="utf-8")
        fm = vaultlib.extract_frontmatter(text)
        self.assertEqual(fm["map_of"], "")
        self.assertEqual(fm["keeper_overlay"], "false")


if __name__ == "__main__":
    unittest.main()
