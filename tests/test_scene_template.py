#!/usr/bin/env python3
"""The scene template's package fields: handouts, backdrop, made_at, places."""

from __future__ import annotations

import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SCRIPTS = ROOT / "skills" / "shared" / "scripts"
sys.path.insert(0, str(SCRIPTS))
sys.path.insert(0, str(ROOT / "scripts"))

import schema_rules as sr  # noqa: E402
import validate_schema  # noqa: E402

TEMPLATE = ROOT / "skills" / "shared" / "templates" / "scene.md"

PLACES = """places:
  "[[Hunt Camp]]":
    entities: ["[[Roy]]"]
    maps: ["[[camp.svg]]"]
    handouts: []
    backdrop: "[[camp-bg.svg]]"
"""


def scene(extra: str) -> str:
    return ("---\ntype: scene\nchapter: \"[[Chapter 1 - Start]]\"\n"
            f"status: planned\n{extra}---\n\n# A scene\n")


def errors(text: str) -> list[str]:
    path = Path(tempfile.mkdtemp(prefix="scene-tpl-")) / "A scene.md"
    path.write_text(text, encoding="utf-8")
    return validate_schema.validate_file(path, text)


class SceneTemplateTests(unittest.TestCase):
    def test_scene_template_has_package_fields(self):
        fm = sr.extract_frontmatter(TEMPLATE.read_text(encoding="utf-8"))
        self.assertEqual(fm["handouts"], [])
        self.assertEqual(fm["backdrop"], "")
        self.assertEqual(fm["made_at"], "prep")
        # the vault parser keeps an inline empty map as its text
        self.assertIn(fm["places"], ("{}", {}))
        for old in ("locations", "entities", "maps"):
            self.assertEqual(fm[old], [])

    def test_template_itself_validates(self):
        self.assertEqual(errors(TEMPLATE.read_text(encoding="utf-8")), [])

    def test_filled_places_block_is_accepted(self):
        self.assertEqual(errors(scene(f"made_at: table\n{PLACES}")), [])

    def test_made_at_checked(self):
        self.assertTrue(any("made_at" in e for e in errors(scene("made_at: tonight\n"))))
        for ok in ("prep", "table"):
            self.assertEqual(errors(scene(f"made_at: {ok}\n")), [])

    def test_old_scene_without_the_keys_is_fine(self):
        self.assertEqual(errors(scene("")), [])


if __name__ == "__main__":
    unittest.main()
