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


def validate(extra: str) -> str:
    vault = Path(tempfile.mkdtemp(prefix="map-fields-"))
    note = vault / "Documents" / "Map.md"
    note.parent.mkdir(parents=True)
    note.write_text("---\nname: Map\ntype: document\ncanon_status: DRAFT\n"
                    f"doc_type: map\n{extra}---\n\n# Map\n", encoding="utf-8")
    result = subprocess.run(
        [sys.executable, str(ROOT / "scripts" / "validate_schema.py"), str(vault)],
        capture_output=True, text=True)
    return result.stdout + result.stderr


class MapFieldTests(unittest.TestCase):
    def test_keeper_overlay_values(self):
        self.assertIn("keeper_overlay", validate("keeper_overlay: maybe\n"))
        for value in ("true", "false"):
            self.assertNotIn("keeper_overlay", validate(f"keeper_overlay: {value}\n"))

    def test_document_template_has_map_fields(self):
        text = (SCRIPTS.parent / "templates" / "document.md").read_text(encoding="utf-8")
        front = text.split("---")[1]
        lines = {line.split(":")[0]: line.split(":", 1)[1].split("#")[0].strip()
                 for line in front.splitlines()
                 if line and not line.startswith((" ", "#")) and ":" in line}
        self.assertEqual(lines["map_of"], '""')
        self.assertEqual(lines["keeper_overlay"], "false")


if __name__ == "__main__":
    unittest.main()
