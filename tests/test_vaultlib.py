#!/usr/bin/env python3
"""Regression tests for vaultlib — the shared vault model module.

vaultlib owns the frontmatter reader, the wikilink/normalization
helpers, the fenced-block scanner, and the small vault queries that
every bundled script used to keep a private copy of. These tests pin
the pieces the other scripts (and later mechanization slices) depend
on, especially the ones with no other coverage: the nested-mapping
reader, the frontmatter line editors, and `scan_body`.

Run: python tests/test_vaultlib.py
"""

from __future__ import annotations

import json
import shutil
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SCRIPTS = ROOT / "skills" / "shared" / "scripts"
sys.path.insert(0, str(SCRIPTS))

import vaultlib as vl  # noqa: E402
from layouts import write_config  # noqa: E402


def write(directory: Path, rel: str, text: str) -> Path:
    path = directory / rel
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(text, encoding="utf-8")
    return path


class ExtractFrontmatterTests(unittest.TestCase):
    def test_crlf_file(self):
        text = "---\r\ntype: npc\r\ncanon_status: DRAFT\r\n---\r\n\r\n# Body\r\n"
        self.assertEqual(vl.extract_frontmatter(text),
                         {"type": "npc", "canon_status": "DRAFT"})

    def test_inline_array(self):
        text = '---\naliases: [Doc, "The Colonel"]\n---\n'
        self.assertEqual(vl.extract_frontmatter(text),
                         {"aliases": ["Doc", "The Colonel"]})

    def test_quoted_wikilink_is_a_string(self):
        fm = vl.extract_frontmatter('---\nchapter: "[[Ch 1]]"\nv: "[A]"\n---\n')
        self.assertEqual(fm, {"chapter": "[[Ch 1]]", "v": "[A]"})
        self.assertEqual(vl.wikilink_target(fm["chapter"]), "Ch 1")

    def test_a_comma_in_a_quoted_session_title_stays_one_string(self):
        fm = vl.extract_frontmatter(
            '---\ntype: session-wrapup\n'
            'session: "[[Session 06 - A Title, With A Comma]]"\n---\n')
        self.assertEqual(fm["session"],
                         "[[Session 06 - A Title, With A Comma]]")
        self.assertEqual(vl.session_ref_number(fm), 6)

    def test_single_quoted_bracket_value_is_a_string(self):
        fm = vl.extract_frontmatter("---\nv: '[a, b]'\n---\n")
        self.assertEqual(fm["v"], "[a, b]")

    def test_unquoted_flow_and_wikilink_lists_still_parse_as_lists(self):
        fm = vl.extract_frontmatter(
            '---\nnpcs: [[Doc]], [[Lady Anne]]\n'
            'links: ["[[Doc]]", "[[Lady Anne, Dowager]]"]\n'
            'tags: [a, b]\n---\n')
        self.assertEqual(fm["links"], ["[[Doc]]", "[[Lady Anne, Dowager]]"])
        self.assertEqual(fm["tags"], ["a", "b"])
        self.assertIsInstance(fm["npcs"], list)

    def test_block_list(self):
        text = "---\naliases:\n  - Doc\n  - The Colonel\n---\n"
        self.assertEqual(vl.extract_frontmatter(text),
                         {"aliases": ["Doc", "The Colonel"]})

    def test_quoted_scalar_keeps_inner_hash(self):
        text = '---\nname: "Room #3"  # a comment\n---\n'
        self.assertEqual(vl.extract_frontmatter(text), {"name": "Room #3"})

    def test_comment_line_is_not_a_key(self):
        # A template's commented-out optional field (#510).
        text = "---\ntype: pc\n# gravity: 1.2  # optional\n---\n"
        self.assertEqual(vl.extract_frontmatter(text), {"type": "pc"})

    def test_no_frontmatter(self):
        self.assertIsNone(vl.extract_frontmatter("# Just a heading\n"))

    def test_matches_schema_rules_reexport(self):
        import schema_rules
        self.assertIs(schema_rules.extract_frontmatter, vl.extract_frontmatter)
        self.assertIs(schema_rules.scalar_value, vl.scalar_value)
        self.assertIs(schema_rules.wikilink_target, vl.wikilink_target)
        self.assertIs(schema_rules.chapter_of, vl.chapter_of)
        self.assertIs(schema_rules.chapter_key, vl.chapter_key)
        self.assertIs(schema_rules.parse_session_number,
                      vl.parse_session_number)
        self.assertIs(schema_rules.QUOTED_SCALAR_RE, vl.QUOTED_SCALAR_RE)
        self.assertEqual(schema_rules.MAX_PLAUSIBLE_SESSION,
                         vl.MAX_PLAUSIBLE_SESSION)


SESSION_INDEX = """---
type: session
session_number: 1
status: played
documents:
  plan: "[[Session 01 - The Bay - Plan]]"
  notes: "[[Session 01 - The Bay - Play Notes]]"
  wrap_up: "[[Session 01 - The Bay - Wrap-Up]]"
tags:
  - chapter-01
---

# Session 01
"""


class NestedMappingTests(unittest.TestCase):
    def test_returns_child_links(self):
        self.assertEqual(
            vl.nested_mapping(SESSION_INDEX, "documents"),
            {"plan": "[[Session 01 - The Bay - Plan]]",
             "notes": "[[Session 01 - The Bay - Play Notes]]",
             "wrap_up": "[[Session 01 - The Bay - Wrap-Up]]"})

    def test_absent_key(self):
        self.assertEqual(vl.nested_mapping(SESSION_INDEX, "publish"), {})

    def test_scalar_key(self):
        self.assertEqual(vl.nested_mapping(SESSION_INDEX, "status"), {})

    def test_block_list_is_not_a_mapping(self):
        self.assertEqual(vl.nested_mapping(SESSION_INDEX, "tags"), {})

    def test_inline_list_value_returned_raw(self):
        text = '---\npublish:\n  exclude_sections: ["GM Notes", "Keeper"]\n---\n'
        self.assertEqual(vl.nested_mapping(text, "publish"),
                         {"exclude_sections": '["GM Notes", "Keeper"]'})


class FrontmatterEditorTests(unittest.TestCase):
    @staticmethod
    def fm(text: str) -> list[str]:
        lines = text.splitlines(keepends=True)
        close, err = vl.frontmatter_span(lines)
        assert err is None, err
        return lines[1:close]

    def test_frontmatter_span(self):
        lines = "---\ntype: npc\n---\n\nbody\n".splitlines(keepends=True)
        self.assertEqual(vl.frontmatter_span(lines), (2, None))

    def test_frontmatter_span_accepts_nested_keys_with_spaces(self):
        text = ("---\npublish:\n  folder_map:\n    Factions & Organizations: "
                "factions\n    Chapters/Chapter 1 - The Far Dark: chronicle\n"
                "---\n")
        self.assertEqual(vl.frontmatter_span(text.splitlines(keepends=True)),
                         (5, None))

    def test_frontmatter_span_accepts_an_unindented_block_list(self):
        # PyYAML's default dump style: list items level with their key.
        text = "---\ntype: location\ntags:\n- harbour\n- played\nname: Quay\n---\n"
        self.assertEqual(vl.frontmatter_span(text.splitlines(keepends=True)),
                         (6, None))

    def test_frontmatter_span_refuses_an_unclosed_block_over_body_bullets(self):
        # No closing `---`: the body's bullets and its `---` rule must not
        # read as frontmatter (an edit would land in the body).
        for nl in ("\n", "\r\n"):
            text = nl.join(["---", "name: Quay", "type: location",
                            "- a bullet", "- another", "---", "Prose.", ""])
            close, err = vl.frontmatter_span(text.splitlines(keepends=True))
            self.assertEqual(close, -1)
            self.assertRegex(err, r"does not look like YAML \('- a bullet'\)")

    def test_frontmatter_span_list_items_follow_their_key(self):
        text = ("---\ntags:\n# a note\n- harbour\n  # inner\n- played\n"
                "aliases:\n- Quay\n---\n")
        self.assertEqual(vl.frontmatter_span(text.splitlines(keepends=True)),
                         (8, None))

    def test_frontmatter_span_rejects_prose_in_the_region(self):
        text = "---\ntype: npc\n  some stray words\n---\n"
        idx, err = vl.frontmatter_span(text.splitlines(keepends=True))
        self.assertEqual(idx, -1)
        self.assertIn("does not look like YAML", err)

    def test_frontmatter_span_rejects_an_indented_line_with_a_colon_inside_a_word(self):
        text = "---\ntype: npc\n  Meet at 10:30 sharp\n---\n"
        idx, err = vl.frontmatter_span(text.splitlines(keepends=True))
        self.assertEqual(idx, -1)
        self.assertIn("does not look like YAML", err)

    def test_frontmatter_span_rejects_malformed_delimiter(self):
        lines = "---\ntype: npc\n--- \n".splitlines(keepends=True)
        idx, err = vl.frontmatter_span(lines)
        self.assertEqual(idx, -1)
        self.assertIn("malformed", err)

    def test_get_and_set_key(self):
        fm = self.fm("---\ntype: npc\nasOfSession: 7\n---\n")
        self.assertEqual(vl.get_key(fm, "asOfSession"), "7")
        vl.set_key(fm, "asOfSession", "9", "\n")
        self.assertEqual(vl.get_key(fm, "asOfSession"), "9")
        vl.set_key(fm, "lastUpdated", '"2026-09-06"', "\n")
        self.assertEqual(vl.get_key(fm, "lastUpdated"), '"2026-09-06"')

    def test_set_key_writes_the_value_literally(self):
        # The value must never be interpreted as an re.sub replacement
        # template: a template eats one level of backslash escaping and
        # expands \g<0> to the whole matched line.
        for value in (r'"C:\\Users\\ant"', r'"\g<0>"', r'"a\1b"',
                      r'"back\\slash"'):
            with self.subTest(value=value):
                fm = self.fm("---\ntype: npc\npath: old\n---\n")
                vl.set_key(fm, "path", value, "\n")
                self.assertIn(f"path: {value}\n", fm)
                self.assertEqual(vl.get_key(fm, "path"), value)

    def test_set_key_appends_literally_too(self):
        fm = self.fm("---\ntype: npc\n---\n")
        value = r'"C:\\Users\\ant"'
        vl.set_key(fm, "path", value, "\n")
        self.assertEqual(fm[-1], f"path: {value}\n")

    def test_set_key_keeps_the_lines_own_eol(self):
        fm = "---\r\ntype: npc\r\nx: 1\r\n---\r\n".splitlines(keepends=True)[1:3]
        vl.set_key(fm, "x", "2", "\n")
        self.assertEqual(fm[1], "x: 2\r\n")

    def test_set_nested_key_replaces_in_place(self):
        fm = self.fm(SESSION_INDEX)
        before = len(fm)
        vl.set_nested_key(fm, "documents", "plan", '"[[New Plan]]"', "\n")
        self.assertEqual(len(fm), before)
        self.assertIn('  plan: "[[New Plan]]"\n', fm)
        self.assertEqual(vl.nested_mapping("---\n" + "".join(fm) + "---\n",
                                           "documents")["plan"],
                         "[[New Plan]]")

    def test_set_nested_key_appends_at_block_end(self):
        fm = self.fm(SESSION_INDEX)
        vl.set_nested_key(fm, "documents", "handouts", '"[[Handouts]]"', "\n")
        joined = "".join(fm)
        self.assertIn('  handouts: "[[Handouts]]"\n', joined)
        # appended inside the block, before the next top-level key
        self.assertLess(joined.index("handouts:"), joined.index("tags:"))
        self.assertEqual(len(vl.nested_mapping("---\n" + joined + "---\n",
                                               "documents")), 4)

    def test_set_nested_key_creates_absent_block(self):
        fm = self.fm("---\ntype: session\n---\n")
        vl.set_nested_key(fm, "documents", "plan", '"[[P]]"', "\n")
        joined = "".join(fm)
        self.assertIn("documents:\n", joined)
        self.assertIn('  plan: "[[P]]"\n', joined)
        self.assertEqual(vl.nested_mapping("---\n" + joined + "---\n",
                                           "documents"), {"plan": "[[P]]"})

    def test_set_nested_key_uses_the_blocks_own_indent(self):
        fm = self.fm("---\ndocuments:\n    plan: \"[[P]]\"\n---\n")
        vl.set_nested_key(fm, "documents", "notes", '"[[N]]"', "\n")
        self.assertIn('    notes: "[[N]]"\n', "".join(fm))

    def test_set_nested_key_refuses_an_inline_parent_map(self):
        # Appending a second `documents:` block here would leave a
        # duplicate top-level key: every YAML reader resolves it
        # last-wins, so the inline plan and play_notes would vanish from
        # the whole toolchain while the writer reported success.
        inline = 'documents: {plan: "[[P]]", play_notes: "[[N]]"}\n'
        fm = self.fm(f"---\n{inline}---\n")
        with self.assertRaises(ValueError) as caught:
            vl.set_nested_key(fm, "documents", "wrap_up", '"[[W]]"', "\n")
        self.assertIn("inline value", str(caught.exception))
        self.assertEqual("".join(fm), inline)

    def test_set_nested_key_refuses_an_inline_empty_parent(self):
        for value in ("{}", "[]"):
            with self.subTest(value=value):
                fm = self.fm(f"---\ndocuments: {value}\n---\n")
                with self.assertRaises(ValueError):
                    vl.set_nested_key(fm, "documents", "plan", '"[[P]]"',
                                      "\n")
                self.assertEqual("".join(fm), f"documents: {value}\n")

    def test_set_nested_key_ignores_a_trailing_comment_on_the_parent(self):
        fm = self.fm("---\ndocuments:  # the chain\n  plan: \"[[P]]\"\n---\n")
        vl.set_nested_key(fm, "documents", "notes", '"[[N]]"', "\n")
        self.assertIn('  notes: "[[N]]"\n', "".join(fm))

    def test_opens_a_block(self):
        fm = self.fm("---\nconfidence:\n  - one\n  - two\nstatus: DRAFT\n---\n")
        self.assertTrue(vl.opens_a_block(fm, "confidence"))
        self.assertFalse(vl.opens_a_block(fm, "status"))
        self.assertFalse(vl.opens_a_block(fm, "absent"))

    def test_opens_a_block_sees_a_list_at_column_zero(self):
        fm = ["tags:\n", "- one\n", "status: DRAFT\n"]
        self.assertTrue(vl.opens_a_block(fm, "tags"))
        self.assertFalse(vl.opens_a_block(fm, "status"))

    def test_opens_a_block_looks_past_a_comment(self):
        # A comment line between a key and its items is not its value.
        fm = ["scene_type:\n", "# kept for now\n", "  - combat\n",
              "status: DRAFT\n"]
        self.assertTrue(vl.opens_a_block(fm, "scene_type"))
        fm = ["scene_type:\n", "# a note\n", "status: DRAFT\n"]
        self.assertFalse(vl.opens_a_block(fm, "scene_type"))

    def test_a_list_item_ends_at_a_comment_as_a_value_does(self):
        fm = vl.extract_frontmatter(
            "---\nname: a # b\ntags:\n  - foo # why\n  - #tag\n"
            '  - "x # y"\n  - Room#3\n---\n')
        self.assertEqual(fm["name"], "a")
        self.assertEqual(fm["tags"], ["foo", "#tag", "x # y", "Room#3"])

    def test_delete_key_first_top_level_only(self):
        fm = self.fm("---\ntype: npc\ndocuments:\n  type: nested\n"
                     "type: duplicate\n---\n")
        removed = vl.delete_key(fm, "type")
        self.assertEqual(removed, "type: npc")  # returned without its EOL
        joined = "".join(fm)
        self.assertIn("  type: nested\n", joined)
        self.assertIn("type: duplicate\n", joined)

    def test_delete_key_never_matches_a_nested_key(self):
        fm = self.fm("---\ndocuments:\n  plan: \"[[P]]\"\n---\n")
        self.assertIsNone(vl.delete_key(fm, "plan"))
        self.assertIn('  plan: "[[P]]"\n', "".join(fm))


class YamlValueForCliTests(unittest.TestCase):
    def test_values(self):
        cases = {
            "7": "7",
            "null": "null",
            "~": "null",
            "": "null",
            "true": "true",
            "false": "false",
            "[[Session 07 - X]]": '"[[Session 07 - X]]"',
            '"already"': '"already"',
            "Chapter 4, Session 9": '"Chapter 4, Session 9"',
            # An explicitly quoted integer asked for the STRING "9".
            # Unquoting it and re-typing it lost the quotes and changed
            # the field's YAML type behind the caller's back.
            '"9"': '"9"',
            "'9'": '"9"',
        }
        for raw, want in cases.items():
            with self.subTest(raw=raw):
                self.assertEqual(vl.yaml_value_for_cli(raw), want)

    def test_bare_integer_stays_bare(self):
        """The quoted-int fix must not spread to unquoted arguments."""
        self.assertEqual(vl.yaml_value_for_cli("9"), "9")
        self.assertEqual(vl.yaml_value_for_cli("-9"), "-9")


class EntityTypeTests(unittest.TestCase):
    """A malformed `type:` is bad-vault input, not a crash.

    `extract_frontmatter` yields `[]` for a bare `type:` and a list for
    `type: [a, b]`, so every `type in SOME_SET` test would hash an
    unhashable value and take the whole run down.
    """

    def test_string_type_passes_through(self):
        self.assertEqual(vl.entity_type({"type": "npc"}), "npc")

    def test_unusable_types_reduce_to_empty(self):
        for fm in ({"type": []}, {"type": ["a", "b"]}, {"type": None},
                   {}, None):
            with self.subTest(fm=fm):
                self.assertEqual(vl.entity_type(fm), "")

    def test_result_is_always_hashable(self):
        self.assertNotIn(vl.entity_type({"type": ["session_wrap", "note"]}),
                         vl.WRAP_UP_TYPES)


SCAN_DOC = """---
type: scene
---
line 4 published
```
<!-- gm-only -->
line 7 fenced marker is inert
```
<!-- gm-only -->
line 10 hidden
<!-- gm-only -->
line 12 hidden inner
<!-- /gm-only -->
line 14 still hidden (outer block survives)
<!-- /gm-only -->
line 16 published again
<!-- /gm-only -->
line 18 published (orphan closer did not go negative)
## GM Notes
line 20 excluded
### Sub
line 22 excluded
## Public
line 24 published
~~~
```
line 27 fenced by tildes
~~~
<!-- gm-only -->
line 30 hidden to EOF
"""


class ScanBodyTests(unittest.TestCase):
    def setUp(self):
        self.states, self.problems = vl.scan_body(
            SCAN_DOC, exclude_sections=["gm notes"])
        self.by_line = {s.lineno: s for s in self.states}

    def published_lines(self):
        return {n for n, s in self.by_line.items() if s.published}

    def test_body_starts_after_frontmatter(self):
        self.assertEqual(min(self.by_line), 4)

    def test_marker_inside_code_fence_is_inert(self):
        self.assertTrue(self.by_line[6].in_code)
        self.assertIsNone(self.by_line[6].marker)
        self.assertEqual(self.by_line[7].gm_depth, 0)
        self.assertTrue(self.by_line[7].published)

    def test_nested_pair_keeps_outer_block_open(self):
        self.assertEqual(self.by_line[10].gm_depth, 1)
        self.assertEqual(self.by_line[12].gm_depth, 2)
        self.assertEqual(self.by_line[14].gm_depth, 1)
        self.assertFalse(self.by_line[14].published)
        self.assertTrue(self.by_line[16].published)

    def test_orphan_closer_recorded_and_depth_stays_zero(self):
        self.assertEqual(self.by_line[17].marker, "close-gm")
        self.assertEqual(self.by_line[17].gm_depth, 0)
        self.assertTrue(self.by_line[18].published)
        self.assertIn("line 17: <!-- /gm-only --> with no opener",
                      self.problems)

    def test_unclosed_opener_recorded(self):
        self.assertIn("line 29: <!-- gm-only --> never closed", self.problems)
        self.assertFalse(self.by_line[30].published)

    def test_excluded_section_covers_subheadings_only(self):
        self.assertEqual(self.by_line[19].excluded_by, "GM Notes")
        self.assertEqual(self.by_line[20].excluded_by, "GM Notes")
        self.assertEqual(self.by_line[21].excluded_by, "GM Notes")
        self.assertEqual(self.by_line[22].excluded_by, "GM Notes")
        self.assertIsNone(self.by_line[23].excluded_by)
        self.assertTrue(self.by_line[24].published)

    def test_headings_reported(self):
        self.assertEqual(self.by_line[19].heading, (2, "GM Notes"))
        self.assertEqual(self.by_line[21].heading, (3, "Sub"))
        self.assertEqual(self.by_line[23].heading, (2, "Public"))

    def test_tilde_fence_makes_backticks_inert(self):
        self.assertTrue(self.by_line[26].in_code)
        self.assertTrue(self.by_line[27].in_code)
        self.assertTrue(self.by_line[28].in_code)
        # the tilde fence closes on line 28, so line 29 is a real marker
        self.assertEqual(self.by_line[29].marker, "open-gm")

    def test_published_set(self):
        self.assertEqual(
            self.published_lines(),
            {4, 5, 6, 7, 8, 16, 18, 23, 24, 25, 26, 27, 28})

    def test_a_heading_inside_a_gm_block_starts_no_exclusion(self):
        # The publish pipeline runs stripGmOnly BEFORE filterSections, so
        # this `## GM Notes` is already gone when the section filter runs:
        # it never starts an exclusion, and the bold label below the
        # closer publishes. `<!-- gm-only -->` around `## GM Notes` is
        # exactly the shape `wrapup --fix` writes, so treating it as an
        # exclusion blinded gm-leak to everything appended after it.
        text = ("# Bob\n\n<!-- gm-only -->\n## GM Notes\nhidden\n"
                "<!-- /gm-only -->\n\n**Secret:** he runs the cult.\n")
        states, problems = vl.scan_body(text, exclude_sections=["GM Notes"])
        by_line = {s.lineno: s for s in states}
        self.assertEqual(problems, [])
        self.assertEqual(by_line[4].heading, (2, "GM Notes"))
        self.assertIsNone(by_line[4].excluded_by)
        self.assertFalse(by_line[4].published)   # hidden by the fence
        self.assertIsNone(by_line[8].excluded_by)
        self.assertTrue(by_line[8].published)

    def test_a_closing_sequence_does_not_hide_an_excluded_heading(self):
        # `## GM Notes ##` renders as "GM Notes" and processor.js strips it
        # as one; the port and scan_body must agree (#281 review).
        text = "# Bob\n\n## GM Notes ##\nhidden\n"
        states, _ = vl.scan_body(text, exclude_sections=["GM Notes"])
        by_line = {s.lineno: s for s in states}
        self.assertEqual(by_line[3].heading, (2, "GM Notes"))
        self.assertFalse(by_line[4].published)
        self.assertNotIn("hidden", vl.publisher_lines(text, ["GM Notes"]))

    def test_a_dressed_excluded_heading_is_hidden_by_the_tool(self):
        # The tool is the one reading of what is hidden (heading-key.js):
        # a bold, coloured, linked or id-marked `GM Notes` is that section.
        for heading in ("## **GM Notes**", "## GM Notes:", "## [[GM Notes]]",
                        "## GM Notes {#gm}", "## _GM Notes_ ##"):
            with self.subTest(heading=heading):
                out = "\n".join(vl.publisher_lines(
                    f"# Bob\n\n{heading}\nhidden\n\n## Open\nshown\n",
                    ["GM Notes"]))
                self.assertNotIn("hidden", out)
                self.assertIn("shown", out)
        # Other words are another section.
        out = "\n".join(vl.publisher_lines(
            "# Bob\n\n## GM Notes on travel\nshown\n", ["GM Notes"]))
        self.assertIn("shown", out)

    def test_obsidian_comments_are_hidden_by_the_tool(self):
        text = ("a %%gone%% b\n\n%%\nblock gone\n%%\n\n`%%kept%%`\n\n"
                "tail\n%% never closed\nrest gone\n")
        out = "\n".join(vl.publisher_lines(text, []))
        self.assertNotIn("gone", out)
        self.assertIn("`%%kept%%`", out)
        self.assertIn("tail", out)

    def test_a_heading_inside_a_gm_block_ends_no_exclusion(self):
        # The mirror case: an exclusion opened outside the block is not
        # closed by a shallower heading the publish tool has stripped.
        text = ("## GM Notes\nhidden\n<!-- gm-only -->\n# Top\n"
                "<!-- /gm-only -->\nstill under GM Notes\n")
        states, _ = vl.scan_body(text, exclude_sections=["GM Notes"])
        by_line = {s.lineno: s for s in states}
        self.assertEqual(by_line[6].excluded_by, "GM Notes")
        self.assertFalse(by_line[6].published)

    def test_spoiler_markers_tracked_separately(self):
        states, problems = vl.scan_body(
            "<!-- spoiler -->\nhidden\n<!-- /spoiler -->\nshown\n")
        self.assertEqual(problems, [])
        self.assertEqual([s.published for s in states],
                         [False, False, False, True])


class ExcludeSectionsTests(unittest.TestCase):
    """`publish.exclude_sections` as `settings` gives it (the tool owns the
    built-in list and the reading; the Node tests pin both)."""

    def setUp(self):
        vl.forget_settings(None)

    def listed(self, vault):
        return vl.settings(vault).get("player_site.hide.sections")

    # config.js unionExcludeList: the vault's own list replaces the
    # defaults; they are a fallback only when it sets none.
    def test_vault_list_replaces_the_defaults_inline(self):
        with tempfile.TemporaryDirectory() as d:
            vault = Path(d)
            write_config(vault, '---\npublish:\n  mode: full\n'
                  '  exclude_sections: ["GM Notes", "Keeper Notes"]\n---\n')
            got = self.listed(vault)
        self.assertEqual(got, ["GM Notes", "Keeper Notes"])

    def test_a_byte_order_mark_does_not_hide_the_vault_list(self):
        # Windows editors write one; with it read as text the opening ---
        # is not seen and the defaults would stand in for the GM's list.
        with tempfile.TemporaryDirectory() as d:
            vault = Path(d)
            (vault / "_meta").mkdir()
            (vault / "_meta" / "vault-config.yaml").write_text(
                '\ufeffversion: 1\nplayer_site:\n  hide:\n'
                '    sections: ["Keeper Notes"]\n', encoding="utf-8")
            got = self.listed(vault)
            seen = vl.settings(vault)
        self.assertEqual(got, ["Keeper Notes"])
        self.assertTrue(seen.has_site_block)

    def test_vault_list_replaces_the_defaults_block(self):
        with tempfile.TemporaryDirectory() as d:
            vault = Path(d)
            write_config(vault, "---\npublish:\n  exclude_sections:\n"
                  '    - "Keeper Notes"\n    - "Other"\n---\n')
            got = self.listed(vault)
        self.assertEqual(got, ["Keeper Notes", "Other"])

    def test_an_empty_list_hides_nothing(self):
        # `[]` is an array to config.js: no defaults, nothing excluded.
        with tempfile.TemporaryDirectory() as d:
            vault = Path(d)
            write_config(vault, "---\npublish:\n  exclude_sections: []\n---\n")
            self.assertEqual(self.listed(vault), [])

    def test_no_list_or_a_non_list_falls_back_to_the_defaults(self):
        for body in ("publish:\n  mode: player\n",
                     "publish:\n  exclude_sections:\n",
                     'publish:\n  exclude_sections: "GM Notes"\n'):
            with self.subTest(body=body), \
                    tempfile.TemporaryDirectory() as d:
                vault = Path(d)
                write_config(vault, f"---\n{body}---\n")
                self.assertEqual(self.listed(vault),
                                 vl.settings_default("player_site.hide.sections"))

    def test_a_non_list_is_a_fault_the_caller_can_report(self):
        with tempfile.TemporaryDirectory() as d:
            vault = Path(d)
            write_config(vault, '---\npublish:\n  exclude_sections: "GM Notes"\n---\n')
            seen = vl.settings(vault)
        self.assertEqual(seen.origins["player_site.hide.sections"], "fault")
        self.assertEqual([f["name"] for f in seen.faults],
                         ["player_site.hide.sections"])

    def test_no_config_returns_defaults(self):
        with tempfile.TemporaryDirectory() as d:
            self.assertEqual(self.listed(Path(d)),
                             vl.settings_default("player_site.hide.sections"))


class VersionTests(unittest.TestCase):
    def test_ordering_is_numeric_not_lexical(self):
        self.assertLess(vl.parse_version("1.8.9"), vl.parse_version("1.8.15"))

    def test_prerelease_suffix_ignored(self):
        self.assertEqual(vl.parse_version("1.9.7-rc1"), (1, 9, 7))
        self.assertEqual(vl.parse_version("1.9.7+build2"), (1, 9, 7))

    def test_empty(self):
        self.assertEqual(vl.parse_version(""), ())

    def test_live_version_is_shared_version(self):
        expected = json.loads(
            (ROOT / ".claude-plugin" / "plugin.json").read_text(
                encoding="utf-8"))["version"]
        self.assertEqual(vl.plugin_version(), (expected, "shared/VERSION"))

    def _layout_version(self, stamp, manifests=None, calls=1):
        """(stdout, stderr) of plugin_version() from a copy of the scripts.
        No manifests: laid out as a skill zip unpacks (<skill>/shared/...).
        With manifests ({relative path: version}): laid out as a plugin,
        <root>/skills/shared/..., each manifest written under <root>."""
        with tempfile.TemporaryDirectory() as t:
            if manifests is None:
                scripts = Path(t) / "skill" / "shared" / "scripts"
            else:
                root = Path(t) / "plug"
                scripts = root / "skills" / "shared" / "scripts"
                for rel, version in manifests.items():
                    (root / rel).parent.mkdir(parents=True, exist_ok=True)
                    (root / rel).write_text(json.dumps({"version": version}),
                                            encoding="utf-8")
            scripts.mkdir(parents=True)
            shutil.copy(Path(vl.__file__), scripts / "vaultlib.py")
            shutil.copy(vl.ONTOLOGY_PATH, scripts.parent / vl.ONTOLOGY_PATH.name)
            shutil.copy(Path(vl.__file__).with_name("install_layout.py"),
                        scripts / "install_layout.py")
            shutil.copy(Path(vl.__file__).with_name("tool_cache.py"),
                        scripts / "tool_cache.py")
            if stamp is not None:
                (scripts.parent / "VERSION").write_bytes(stamp.encode("utf-8"))
            run = subprocess.run(
                [sys.executable, "-I", "-c",
                 "import sys; sys.path.insert(0, sys.argv[1]); "
                 "import vaultlib\n"
                 f"for _ in range({calls}): found = vaultlib.plugin_version()\n"
                 "print(found)",
                 str(scripts)],
                capture_output=True, text=True, check=True)
            return run.stdout.strip(), run.stderr

    def _zip_layout_version(self, stamp):
        return self._layout_version(stamp)[0]

    def test_version_file_wins_over_an_agreeing_manifest(self):
        out, err = self._layout_version(
            "1.2.3\n", {".claude-plugin/plugin.json": "1.2.3"})
        self.assertEqual(out, "('1.2.3', 'shared/VERSION')")
        self.assertEqual(err, "")

    def test_version_file_wins_over_a_disagreeing_manifest(self):
        out, err = self._layout_version(
            "1.2.3\n", {".claude-plugin/plugin.json": "1.2.4"})
        self.assertEqual(out, "('1.2.3', 'shared/VERSION')")
        self.assertIn(".claude-plugin/plugin.json says 1.2.4", err)
        self.assertIn("using shared/VERSION", err)

    def test_a_disagreement_warns_once_per_command(self):
        _out, err = self._layout_version(
            "1.2.3\n", {".claude-plugin/plugin.json": "1.2.4"}, calls=4)
        self.assertEqual(err.count("says 1.2.4"), 1, err)

    def test_codex_manifest_is_checked_too(self):
        out, err = self._layout_version(
            "1.2.3", {".codex-plugin/plugin.json": "1.0.0"})
        self.assertEqual(out, "('1.2.3', 'shared/VERSION')")
        self.assertIn(".codex-plugin/plugin.json says 1.0.0", err)

    def test_version_file_with_crlf_and_spaces(self):
        self.assertEqual(self._zip_layout_version(" 1.2.3\r\n"),
                         "('1.2.3', 'shared/VERSION')")

    def test_empty_version_file_falls_back_with_a_warning(self):
        out, err = self._layout_version(
            "", {".claude-plugin/plugin.json": "1.2.3"})
        self.assertEqual(out, "('1.2.3', '.claude-plugin/plugin.json')")
        self.assertIn("shared/VERSION is missing or empty", err)

    def test_nothing_at_all_is_none(self):
        self.assertEqual(self._layout_version(None, {}), ("None", ""))

    def test_a_skill_zip_reads_shared_version(self):
        self.assertEqual(self._zip_layout_version("1.2.3\n"),
                         "('1.2.3', 'shared/VERSION')")

    def test_no_manifest_and_no_stamp_is_unknown(self):
        self.assertEqual(self._zip_layout_version(None), "None")


class MarkerTests(unittest.TestCase):
    """A gm-only or spoiler marker is read the way the publish tool reads
    it (tools/publish/lib/markers.js), in any capitals or spacing."""

    VECTORS = (ROOT / "tools" / "publish" / "test" / "fixtures"
               / "marker-vectors.json")

    def test_markers_in_agrees_with_the_publish_tools_vectors(self):
        cases = json.loads(self.VECTORS.read_text(encoding="utf-8"))["cases"]
        self.assertGreater(len(cases), 20)
        for case in cases:
            with self.subTest(line=case["line"]):
                got = [{"name": name, "close": close}
                       for _pos, name, close in vl.markers_in(case["line"])]
                self.assertEqual(got, case["found"])

    def test_a_block_marked_in_capitals_is_hidden(self):
        for opener, closer in (("<!-- GM-ONLY -->", "<!-- /GM-ONLY -->"),
                               ("<!--Gm-Only-->", "<!-- / gm-only -->"),
                               ("<!-- SPOILER -->", "<!-- /Spoiler -->")):
            with self.subTest(opener=opener):
                text = f"Open.\n{opener}\nSecret.\n{closer}\nAfter.\n"
                states, problems = vl.scan_body(text, exclude_sections=[])
                self.assertEqual(problems, [])
                self.assertEqual([s.published for s in states],
                                 [True, False, False, False, True])
                word = "spoiler" if "spoiler" in opener.lower() else "gm"
                self.assertEqual(states[1].marker, f"open-{word}")
                self.assertEqual(states[3].marker, f"close-{word}")

    def test_an_orphan_closer_in_capitals_is_a_problem(self):
        _states, problems = vl.scan_body("Open.\n<!-- /GM-ONLY -->\n", [])
        self.assertEqual(len(problems), 1)
        self.assertIn("<!-- /gm-only --> with no opener", problems[0])


class VaultQueryTests(unittest.TestCase):
    def build(self, d: str) -> Path:
        vault = Path(d)
        write(vault, "Characters/Katherine Winslow.md",
              "---\ntype: pc\nstatus: alive\naliases:\n  - Kate\n---\n")
        write(vault, "Characters/Katherine Winslow_Story.md",
              "---\ntype: pc\nstatus: alive\n---\n")
        write(vault, "Characters/Edward Blake.md",
              "---\ntype: pc\nstatus: dead\n---\n")
        write(vault, "Characters/Mara Voss.md",
              "---\ntype: pc\n---\n")
        write(vault, "_Templates/PC.md", "---\ntype: pc\n---\n")
        return vault

    def test_active_pcs_excludes_story_and_dead(self):
        with tempfile.TemporaryDirectory() as d:
            rels = [rel for rel, _fm in vl.active_pcs(self.build(d))]
        self.assertEqual(rels, ["Characters/Katherine Winslow.md",
                                "Characters/Mara Voss.md"])

    def test_crew_is_not_a_pc(self):
        """A Blades crew note is `type: pc` with `sheet_kind: crew`: it has a
        sheet, but it is no one at the table."""
        crew = (ROOT / "tools/publish/test/fixtures/fitd-vault/Characters/Crew/"
                "The Silk Lanterns.md").read_text(encoding="utf-8")
        with tempfile.TemporaryDirectory() as d:
            vault = self.build(d)
            write(vault, "Characters/Crew/The Silk Lanterns.md", crew)
            rels = [rel for rel, _fm in vl.active_pcs(vault)]
            names = vl.active_pc_names(vault)
        self.assertEqual(rels, ["Characters/Katherine Winslow.md",
                                "Characters/Mara Voss.md"])
        self.assertNotIn("The Silk Lanterns", names)

    def test_is_crew_only_for_sheet_kind_crew(self):
        self.assertTrue(vl.is_crew({"type": "pc", "sheet_kind": "crew"}))
        self.assertTrue(vl.is_crew({"type": "pc", "sheet_kind": " Crew "}))
        for fm in ({"type": "pc"}, {"type": "pc", "sheet_kind": ""},
                   {"type": "pc", "sheet_kind": "character"},
                   {"type": "pc", "sheet_kind": ["crew"]}, {}):
            with self.subTest(fm=fm):
                self.assertFalse(vl.is_crew(fm))

    def test_active_pc_names(self):
        with tempfile.TemporaryDirectory() as d:
            names = vl.active_pc_names(self.build(d))
        self.assertEqual(names, {"Katherine Winslow", "Katherine", "Winslow",
                                 "Kate", "Mara Voss", "Mara", "Voss"})

    def test_vault_files_skips_templates_and_hidden(self):
        with tempfile.TemporaryDirectory() as d:
            vault = self.build(d)
            write(vault, ".obsidian/plugins/x.md", "hidden\n")
            rels = [rel for rel, _text in vl.vault_files(vault)]
        self.assertNotIn("_Templates/PC.md", rels)
        self.assertFalse(any(r.startswith(".obsidian") for r in rels))

    def test_vault_files_folder_filter(self):
        with tempfile.TemporaryDirectory() as d:
            vault = self.build(d)
            write(vault, "Locations/Bay.md", "---\ntype: location\n---\n")
            rels = [rel for rel, _t in vl.vault_files(vault, "Locations")]
        self.assertEqual(rels, ["Locations/Bay.md"])


class TextHelperTests(unittest.TestCase):
    def test_normalize(self):
        self.assertEqual(vl.normalize("E_Note"), "e note")
        self.assertEqual(vl.normalize("  A   B "), "a b")

    def test_link_target(self):
        self.assertEqual(vl.link_target("Chapters/Session 07|the bay"),
                         "session 07")
        self.assertEqual(vl.link_target("Note#heading"), "note")
        self.assertEqual(vl.link_target("Folder/Note.md"), "note")

    def test_escaped_pipe_belongs_to_the_pipe(self):
        want = vl.normalize("Emma_Wentworth")
        self.assertEqual(vl.link_target("Emma_Wentworth\\|Emma"), want)
        self.assertEqual(vl.link_target("Emma_Wentworth#H\\|Emma"), want)
        self.assertEqual(vl.link_target("Emma_Wentworth^b\\|Emma"), want)
        self.assertEqual(vl.link_target("Emma_Wentworth|Emma"), want)
        self.assertEqual(vl.wikilink_target("[[Emma_Wentworth\\|Emma]]"),
                         "Emma_Wentworth")
        self.assertEqual(vl.wikilink_target("[[Emma_Wentworth#H\\|Emma]]"),
                         "Emma_Wentworth")
        self.assertEqual(vl.wikilink_target("[[Emma_Wentworth|Emma]]"),
                         "Emma_Wentworth")

    def test_normalize_reconciles_nfd_and_nfc(self):
        import unicodedata
        nfc = unicodedata.normalize("NFC", "Opeyemi Tich\u00e1")
        nfd = unicodedata.normalize("NFD", nfc)
        self.assertNotEqual(nfc, nfd)
        self.assertEqual(vl.normalize(nfd), vl.normalize(nfc))

    def test_inline_code_spans(self):
        line = "a `[[X]]` b ``[[Y]]`` c [[Z]]"
        spans = vl.inline_code_spans(line)
        self.assertEqual([line[a:b] for a, b in spans],
                         ["`[[X]]`", "``[[Y]]``"])
        self.assertTrue(vl.inside_spans(line.index("[[X"), spans))
        self.assertFalse(vl.inside_spans(line.index("[[Z"), spans))

    def test_wikilink_target(self):
        self.assertEqual(vl.wikilink_target("[[Session 07|the bay]]"),
                         "Session 07")
        self.assertEqual(vl.wikilink_target(["[Session 07]"]), "Session 07")
        self.assertEqual(vl.wikilink_target(None), "")

    def test_frontmatter_aliases(self):
        self.assertEqual(
            vl.frontmatter_aliases("---\naliases:\n  - Bee\n---\n"), ["Bee"])
        self.assertEqual(
            vl.frontmatter_aliases('---\naliases: [Doc, "The Colonel"]\n---\n'),
            ["Doc", "The Colonel"])
        self.assertEqual(vl.frontmatter_aliases("# no frontmatter\n"), [])

    def test_link_aliases_include_gm_aliases(self):
        # #212: GM-only aliases resolve links too; a name in both is listed once.
        self.assertEqual(
            vl.frontmatter_aliases(
                '---\naliases: [Vane, "Red"]\ngm_aliases:\n  - Red\n  - Elias Crowe\n---\n'),
            ["Vane", "Red", "Elias Crowe"])
        self.assertEqual(vl.link_aliases({"gm_aliases": ["Crowe"]}), ["Crowe"])
        # A hand-typed scalar (`gm_aliases: Elias Crowe`) is a one-item
        # list, not dropped.
        self.assertEqual(vl.link_aliases({"gm_aliases": "Elias Crowe"}),
                         ["Elias Crowe"])
        self.assertEqual(
            vl.link_aliases({"aliases": "Doc", "gm_aliases": "Crowe"}),
            ["Crowe"])
        self.assertEqual(vl.link_aliases({"gm_aliases": ""}), [])
        self.assertEqual(vl.link_aliases({"gm_aliases": "   "}), [])
        # Quoted names arrive decoded (#597), block or flow: the spelling a
        # link uses.
        for text in ("---\ngm_aliases: 'O''Neil'\naliases:\n  - \"Say \\\"Hi\\\"\"\n---\n",
                     "---\ngm_aliases: 'O''Neil'\naliases: [\"Say \\\"Hi\\\"\"]\n---\n"):
            with self.subTest(text=text):
                self.assertEqual(vl.frontmatter_aliases(text), ['Say "Hi"', "O'Neil"])

    def test_raw_frontmatter_and_body_of(self):
        text = "---\ntype: npc\n---\n\n# Body\n\ntext\n"
        self.assertEqual(vl.raw_frontmatter(text), "type: npc")
        self.assertEqual(vl.body_of(text), "# Body\n\ntext")
        self.assertEqual(vl.body_of("no frontmatter\n"), "no frontmatter")

    def test_section(self):
        text = "# T\n\n## Current Status\n\nAlive.\n\n## Other\n\nx\n"
        self.assertEqual(vl.section(text, "Current Status"), "Alive.")
        self.assertIsNone(vl.section(text, "Missing"))

    def test_sections_splits_on_h2_in_document_order(self):
        text = ("# Title\n\n## First\n\nA.\n\n### Sub\n\nStill first.\n\n"
                "## Second\n\nB.\n")
        got = vl.sections(text)
        self.assertEqual([(lineno, level, title) for lineno, level, title, _
                          in got],
                         [(3, 2, "First"), (11, 2, "Second")])
        self.assertIn("Still first.", got[0][3])
        self.assertEqual(got[1][3], "B.")

    def test_sections_ignores_a_heading_inside_a_code_fence(self):
        text = ("## Real\n\n```markdown\n## Fake\n\nnot a section\n```\n\n"
                "still Real's body\n\n## Next\n\nreal body\n")
        got = vl.sections(text)
        titles = [title for _l, _lv, title, _b in got]
        self.assertEqual(titles, ["Real", "Next"])
        self.assertIn("## Fake", got[0][3])
        self.assertIn("still Real's body", got[0][3])

    def test_sections_a_level_1_heading_ends_the_section(self):
        text = "## First\n\nA.\n\n# Title\n\nnot in First\n"
        got = vl.sections(text)
        self.assertEqual(len(got), 1)
        self.assertEqual(got[0][3], "A.")

    def test_h3_blocks_splits_a_section_body(self):
        body = ("### Scene 1: A\n\n**Type:** social\n\n### Scene 2: B\n\n"
                "**Type:** combat\n")
        got = vl.h3_blocks(body)
        self.assertEqual([title for title, _b in got], ["Scene 1: A",
                                                         "Scene 2: B"])
        self.assertIn("**Type:** social", got[0][1])
        self.assertIn("**Type:** combat", got[1][1])

    def test_h3_blocks_ignores_a_heading_inside_a_code_fence(self):
        body = ("### Real\n\n```\n### Fake\n```\n\nstill Real\n")
        got = vl.h3_blocks(body)
        self.assertEqual([title for title, _b in got], ["Real"])
        self.assertIn("### Fake", got[0][1])

    def test_h3_blocks_empty_when_no_h3(self):
        self.assertEqual(vl.h3_blocks("just prose, no headings"), [])

    def test_word_count_basic(self):
        self.assertEqual(vl.word_count("one two three"), 3)
        self.assertEqual(vl.word_count(""), 0)

    def test_word_count_ignores_table_separator_rows(self):
        text = ("| NPC | Role |\n|---|---|\n| [[Ada]] | Runs the desk |\n")
        # header (2 words after stripping pipes... counted as whitespace
        # tokens including the pipes themselves) plus the data row, minus
        # the separator row entirely.
        without_sep = vl.word_count("| NPC | Role |\n| [[Ada]] | Runs the "
                                    "desk |\n")
        self.assertEqual(vl.word_count(text), without_sep)

    def test_word_count_ignores_a_bare_dash_separator(self):
        self.assertEqual(vl.word_count("one two\n---\nthree"), 3)

    def test_word_count_ignores_html_comments(self):
        self.assertEqual(
            vl.word_count("kept words\n<!-- dropped comment words -->\n"
                          "more kept"),
            4)
        self.assertEqual(
            vl.word_count("before\n<!-- multi\nline\ncomment -->\nafter"),
            2)

    def test_iter_body_lines_skips_frontmatter(self):
        text = "---\ntype: npc\n---\nbody one\nbody two\n"
        self.assertEqual(list(vl.iter_body_lines(text)),
                         [(4, "body one"), (5, "body two")])

    def test_parse_session_number(self):
        self.assertEqual(vl.parse_session_number("Chapter 3, Session 7"), 7)
        self.assertEqual(vl.parse_session_number("session-03"), 3)
        self.assertIsNone(vl.parse_session_number("Reconstructed 2026-07-04"))
        self.assertIsNone(vl.parse_session_number(None))

    def test_chapter_of_and_key(self):
        self.assertEqual(
            vl.chapter_of("x.md", {"chapter": "[[Chapters/Chapter 4 - X]]"}),
            "Chapter 4 - X")
        self.assertEqual(
            vl.chapter_of("Chapters/Chapter 4 - X/Session.md", {}),
            "Chapter 4 - X")
        self.assertIsNone(vl.chapter_of("flat.md", {}))
        self.assertEqual(vl.chapter_key("x.md", {"chapter": "[[Ch 4]]"}),
                         "ch 4")


class PublishModeTests(unittest.TestCase):
    """`publish_mode` mirrors processor.js `publishMode` — the gate the
    publish-safety checks consult before calling anything published."""

    def test_absent_publishes_everything(self):
        self.assertEqual(vl.publish_mode({}), "all")
        self.assertEqual(vl.publish_mode(None), "all")

    def test_the_explicit_opt_outs(self):
        for raw in (False, "false", "none"):
            with self.subTest(raw=raw):
                self.assertEqual(vl.publish_mode({"publish": raw}), "none")

    def test_stub(self):
        self.assertEqual(vl.publish_mode({"publish": "stub"}), "stub")

    def test_it_agrees_with_the_publish_tools_vectors(self):
        path = (Path(__file__).resolve().parent.parent / "tools" / "publish"
                / "test" / "fixtures" / "publish-mode-vectors.json")
        for case in json.loads(path.read_text(encoding="utf-8"))["cases"]:
            with self.subTest(frontmatter=case["frontmatter"]):
                self.assertEqual(vl.publish_mode(case["frontmatter"]),
                                 case["mode"])

    def test_anything_unrecognised_still_publishes(self):
        # A typo must not silently unpublish a page, and must not silently
        # convince a leak check that a page is safe.
        for raw in ("true", True, "yes", "publish", "", []):
            with self.subTest(raw=raw):
                self.assertEqual(vl.publish_mode({"publish": raw}), "all")

    def test_it_reads_what_the_frontmatter_parser_actually_yields(self):
        # `publish: false` reaches us as the string "false", not a bool.
        fm = vl.extract_frontmatter(
            "---\ntype: npc\npublish: false\n---\n\nbody\n")
        self.assertEqual(vl.publish_mode(fm), "none")
        fm = vl.extract_frontmatter(
            "---\ntype: npc\npublish: stub\n"
            'publish_include_sections: ["Background"]\n---\n\nbody\n')
        self.assertEqual(vl.publish_mode(fm), "stub")
        self.assertEqual(fm["publish_include_sections"], ["Background"])


class StripCommentSpansTests(unittest.TestCase):
    """The per-line step of the stripHtmlComments port, shared with
    `vault_check sessions` so it reads comments as the publisher does."""

    def test_inline_comment_is_removed(self):
        self.assertEqual(vl.strip_comment_spans("a <!-- x --> b", False),
                         ("a  b", False))

    def test_open_comment_carries_to_the_next_line(self):
        kept, open_ = vl.strip_comment_spans("keep <!-- start", False)
        self.assertEqual((kept, open_), ("keep ", True))
        self.assertEqual(vl.strip_comment_spans("end --> tail", True),
                         (" tail", False))

    def test_matches_the_publish_tool(self):
        lines = ["one <!-- a", "b --> two", "<!-- c -->", "three"]
        self.assertEqual(vl.publisher_lines("\n".join(lines), []),
                         ["one ", " two", "three"])
        kept, in_comment = [], False
        for line in lines:
            text, in_comment = vl.strip_comment_spans(line, in_comment)
            if text.strip() or not line.strip():
                kept.append(text)
        self.assertEqual(kept, ["one ", " two", "three"])


class UnverifiedMarkerTests(unittest.TestCase):
    """#434: a marker names the session that wrote it, or nothing."""

    def test_tags_parse_and_untagged_stay_markers(self):
        got = vl.unverified_markers(
            "---\nx: 1\n---\n"
            "<!-- UNVERIFIED (S12): he fled -->\n"
            "<!-- unverified (ch4 s3) -->\n"
            "<!-- UNVERIFIED (Ch0.1 S2): a\nb -->\n"
            "<!-- UNVERIFIED: old -->\n<!-- UNVERIFIED -->\n"
            "```\n<!-- UNVERIFIED (S1): code -->\n```\n")
        self.assertEqual(got, [
            vl.Unverified(4, None, 12, "he fled"),
            vl.Unverified(5, "4", 3, ""),
            vl.Unverified(6, "0.1", 2, "a b"),
            vl.Unverified(8, None, None, "old"),
            vl.Unverified(9, None, None, ""),
        ])
        self.assertEqual([m.tag for m in got], ["S12", "Ch4 S3", "Ch0.1 S2", "", ""])

    def test_an_example_in_an_inline_code_span_is_not_a_marker(self):
        got = vl.unverified_markers(
            "Write `<!-- UNVERIFIED (S5): example -->` like so.\n"
            "<!-- UNVERIFIED (S6): real --> and `x` after\n")
        self.assertEqual(got, [vl.Unverified(2, None, 6, "real")])

    def test_from_session(self):
        m = vl.Unverified
        self.assertTrue(m(1, None, 5, "").from_session(5, "1"))
        self.assertTrue(m(1, "1", 5, "").from_session(5, None))
        self.assertTrue(m(1, "01", 5, "").from_session(5, "1"))
        self.assertFalse(m(1, "2", 5, "").from_session(5, "1"))
        self.assertFalse(m(1, None, 4, "").from_session(5, None))
        self.assertIsNone(m(1, None, None, "").from_session(5, None))


class LinkLinesTests(unittest.TestCase):
    NOTE = ("---\ntype: npc\n---\n"
            "Quoted `[[A]]` and [[B]].\n"
            "```\n[[C]]\n```\n")

    def test_every_line_classified(self):
        got = [(ll.lineno, ll.in_code, ll.in_frontmatter)
               for ll in vl.link_lines(self.NOTE)]
        self.assertEqual(got, [
            (1, False, True), (2, False, True), (3, False, True),
            (4, False, False), (5, True, False), (6, True, False),
            (7, True, False)])

    def test_spans_and_live_links(self):
        lines = list(vl.link_lines(self.NOTE))
        for ll in lines[:3]:
            self.assertEqual(ll.spans, [])
        body = lines[3]
        self.assertEqual(len(body.spans), 1)
        self.assertEqual(
            [m.group(1) for m in vl.live_wikilinks(body.line, body.spans)],
            ["B"])

    def test_backtick_in_frontmatter_is_not_code(self):
        text = '---\nrel: "`[[A]]`"\n---\nbody\n'
        fm = list(vl.link_lines(text))[1]
        self.assertEqual(fm.spans, [])
        self.assertEqual(
            [m.group(1) for m in vl.live_wikilinks(fm.line, fm.spans)], ["A"])

    def fm_links(self, fm):
        return [[m.group(1) for m in vl.live_wikilinks(ll.line, ll.spans)]
                for ll in vl.link_lines(f"---\n{fm}---\nbody\n")][1:-2]

    def test_a_yaml_comment_hides_its_links(self):
        self.assertEqual(self.fm_links("a: [[A]] # see [[B]]\n"), [["A"]])

    def test_an_escaped_quote_does_not_close_a_double_quoted_value(self):
        # `\"` stays inside the string, so the `#` after it is not a comment.
        self.assertEqual(self.fm_links('a: "x\\" #1 [[A]]"\n'), [["A"]])
        self.assertEqual(self.fm_links('a: "x\\\\" # [[A]]\n'), [[]])

    def test_a_block_scalar_has_no_comment(self):
        fm = "a: |\n  one # two [[A]]\n\n  #3 [[B]]\nb: >-\n  # [[C]]\nc: x # [[D]]\n"
        self.assertEqual(self.fm_links(fm),
                         [[], ["A"], [], ["B"], [], ["C"], []])

    def test_a_multi_line_quoted_value_has_no_comment(self):
        fm = 'a: "one\n  two # [[A]]\n  three" # [[B]]\nb: \'x\n  # [[C]]\'\n'
        self.assertEqual(self.fm_links(fm), [[], ["A"], [], [], ["C"]])

    def test_frontmatter_only_note_is_all_frontmatter(self):
        got = list(vl.link_lines('---\nx: "[[A]]"\n---\n'))
        self.assertEqual(len(got), 3)
        self.assertTrue(all(ll.in_frontmatter for ll in got))

    def test_no_frontmatter(self):
        got = list(vl.link_lines("one\ntwo [[A]]\n"))
        self.assertEqual(len(got), 2)
        self.assertFalse(any(ll.in_frontmatter for ll in got))

    def test_frontmatter_need_not_be_strict_yaml(self):
        got = list(vl.link_lines("---\nfoo bar baz\n---\nbody\n"))
        self.assertEqual([ll.in_frontmatter for ll in got],
                         [True, True, True, False])

    def test_crlf_text_round_trips(self):
        text = "---\r\na: 1\r\n---\r\nbody [[A]]\r\n"
        self.assertEqual("".join(ll.line for ll in vl.link_lines(text)), text)

    def test_sub_wikilinks_leaves_inline_code(self):
        line = "`[[A]]` [[A]]"
        self.assertEqual(
            vl.sub_wikilinks(line, vl.inline_code_spans(line),
                             lambda m: "X"),
            "`[[A]]` X")


class BuildLinesTests(unittest.TestCase):
    """`build_lines`: a note's body as the publish tool reads it (#441)."""

    def setUp(self):
        vl.use_publish_tool(vl.PUBLISH_TOOL)

    def test_lines_are_numbered_by_newline_and_read_from_what_is_kept(self):
        text = ("---\ntype: npc\n---\n# Bob\x85x\r\n<!-- gm-only -->\nsecret\n"
                "<!-- /gm-only -->## Public\n## GM Notes\nhidden\n")
        states, problems = vl.build_lines(text, ["GM Notes"])
        self.assertEqual(problems, [])
        self.assertEqual(
            [(s.lineno, s.line, s.cut, s.excluded_by, s.heading)
             for s in states],
            [(4, "# Bob\x85x", False, None, (1, "Bob\x85x")),
             (5, "", False, None, None),
             (6, "", True, None, None),
             (7, "## Public", False, None, (2, "Public")),
             (8, "## GM Notes", False, "GM Notes", (2, "GM Notes")),
             (9, "hidden", False, "GM Notes", None)])
        self.assertEqual(states[3].written, "<!-- /gm-only -->## Public")

    def test_story_moments_off_withholds_a_wrap_ups_memorable_moments(self):
        text = ("---\ntype: session_wrap\n---\n# W\n## Narrative Recap\nhi\n"
                "## Memorable Moments\nMOMENT\n## Loot\nkey\n")
        on, _ = vl.build_lines(text, ["GM Notes"], note_type="session_wrap")
        off, _ = vl.build_lines(text, ["GM Notes"], note_type="session_wrap",
                                story_moments=False)
        self.assertEqual([s.excluded_by for s in on], [None] * 7)
        self.assertEqual([s.excluded_by is not None for s in off],
                         [False, False, False, True, True, False, False])
        npc, _ = vl.build_lines(text, ["GM Notes"], note_type="npc",
                                story_moments=False)
        self.assertEqual([s.excluded_by for s in npc], [None] * 7)

    def test_one_answer_holds_the_put_back_heading_and_an_old_tool_asks_twice(self):
        # #447: a withheld heading in a hidden block withholds the text
        # after the block, in the tool's one `cut` answer. A tool whose
        # answer has no `withheldBy` is asked about the lines left, as before.
        text = ("---\ntype: npc\n---\n<!-- gm-only -->\n## GM Notes\n"
                "<!-- /gm-only -->\nafter\n## Voice\nlow\n")
        states, _ = vl.build_lines(text, ["GM Notes"])
        self.assertEqual([(s.lineno, s.cut, s.excluded_by) for s in states],
                         [(4, False, None), (5, True, None), (6, True, None),
                          (7, False, "GM Notes"), (8, False, None),
                          (9, False, None)])
        own = vl._LINES_BY_TOOL[vl.PUBLISH_TOOL]
        asked = []

        class OldTool:
            def ask(self, request):
                asked.append(request["op"])
                answer = dict(own.ask(request))
                if request["op"] == "cut":
                    answer.pop("withheldBy", None)
                return answer

        saved = vl.PUBLISH_LINES
        vl.PUBLISH_LINES = OldTool()  # type: ignore[assignment]
        try:
            states, _ = vl.build_lines(text, ["GM Notes"])
        finally:
            vl.PUBLISH_LINES = saved
        self.assertEqual(asked, ["cut", "sections"])
        self.assertEqual([s.excluded_by for s in states],
                         [None, None, None, None, None, None])

    def test_every_run_of_the_publish_tool_closes_its_stdin(self):
        # A tool that read stdin would wait on the caller's terminal; each
        # one-shot run hands it nothing instead, or the text it is to read
        # (`input=`, as `sheet set --stdin` takes the note).
        import ast
        for name in ("vaultlib.py", "vault_check.py"):
            tree = ast.parse((SCRIPTS / name).read_text(encoding="utf-8"))
            for node in ast.walk(tree):
                if (isinstance(node, ast.Call)
                        and isinstance(node.func, ast.Attribute)
                        and node.func.attr == "run"
                        and isinstance(node.func.value, ast.Name)
                        and node.func.value.id == "subprocess"):
                    with self.subTest(file=name, line=node.lineno):
                        self.assertTrue({"stdin", "input"}
                                        & {k.arg for k in node.keywords})

    def test_unbalanced_markers_are_worded_as_scan_body_words_them(self):
        text = "a\n<!-- /spoiler -->\n<!-- gm-only -->\n<!-- /gm-only -->\n<!-- gm-only -->\nb"
        self.assertEqual(vl.build_lines(text)[1], vl.scan_body(text)[1])

    def test_a_site_tool_without_the_faults_still_gets_them_from_the_plugin(self):
        own = vl._LINES_BY_TOOL[vl.PUBLISH_TOOL]

        class OldTool:
            def ask(self, request):
                answer = dict(own.ask(request))
                answer.pop("unbalanced", None)
                return answer

        old = OldTool()
        saved = vl.PUBLISH_LINES
        vl.PUBLISH_LINES = old  # type: ignore[assignment]
        try:
            _states, problems = vl.build_lines("x\n<!-- /gm-only -->\n")
        finally:
            vl.PUBLISH_LINES = saved
        self.assertEqual(problems, ["line 2: <!-- /gm-only --> with no opener"])


class ChaptersNamedAliasTests(unittest.TestCase):
    """A chapter's aliases are the last tier of `chapters_named` (#491)."""

    CHAPTERS = [
        ("Chapters/Ch 4 - Calcutta Nights/Ch 4 - Calcutta Nights.md",
         {"type": "chapter", "aliases": ["Calcutta"]}),
        ("Chapters/Ch 5 - Home/Ch 5 - Home.md",
         {"type": "chapter", "title": "Home", "aliases": ["Calcutta Redux"]}),
    ]

    def test_alias_names_the_chapter(self):
        hits = vl.chapters_named(self.CHAPTERS, "Calcutta")
        self.assertEqual([r for r, _ in hits], [self.CHAPTERS[0][0]])

    def test_alias_via_wikilink(self):
        hits = vl.chapters_named(self.CHAPTERS, "[[calcutta redux]]")
        self.assertEqual([r for r, _ in hits], [self.CHAPTERS[1][0]])

    def test_two_chapters_sharing_an_alias_are_both_returned(self):
        shared = [(r, {**fm, "aliases": ["Calcutta"]})
                  for r, fm in self.CHAPTERS]
        self.assertEqual(len(vl.chapters_named(shared, "Calcutta")), 2)

    def test_a_file_name_beats_an_alias(self):
        chapters = self.CHAPTERS + [
            ("Chapters/Calcutta/Calcutta.md", {"type": "chapter"})]
        hits = vl.chapters_named(chapters, "Calcutta")
        self.assertEqual([r for r, _ in hits],
                         ["Chapters/Calcutta/Calcutta.md"])


class FindVaultTests(unittest.TestCase):
    """The one vault-finding rule (plan_check and dnd_ddb share it)."""

    def tree(self, *dirs, files=()):
        root = Path(tempfile.mkdtemp(prefix="find-vault-")).resolve()
        self.addCleanup(shutil.rmtree, root, ignore_errors=True)
        for d in dirs:
            (root / d).mkdir(parents=True, exist_ok=True)
        for f in files:
            (root / f).parent.mkdir(parents=True, exist_ok=True)
            (root / f).write_text("x", encoding="utf-8")
        (root / "Sub").mkdir(exist_ok=True)
        return root

    def test_settings_file_marks_a_vault(self):
        root = self.tree(files=["_meta/vault-config.yaml"])
        self.assertEqual(vl.find_vault(root / "Sub" / "n.md"), root)

    def test_meta_folder_marks_a_vault(self):
        root = self.tree("_meta")
        self.assertEqual(vl.find_vault(root / "Sub" / "n.md"), root)

    def test_templates_folder_marks_a_vault(self):
        root = self.tree("_Templates")
        self.assertEqual(vl.find_vault(root / "Sub" / "n.md"), root)

    def test_no_marker_is_none(self):
        root = self.tree()
        self.assertIsNone(vl.find_vault(root / "Sub" / "n.md"))



class ByteOrderMarkBodyTests(unittest.TestCase):
    """The body readers skip a BOM note's frontmatter, as the frontmatter
    reader now reads it (#593 review)."""
    TEXT = '\ufeff---\ntype: npc\nsecret: "[[Hidden]]"\n---\n# Body\n'

    def test_iter_body_lines(self):
        self.assertEqual(list(vl.iter_body_lines(self.TEXT)), [(5, "# Body")])

    def test_body_and_offset(self):
        self.assertEqual(vl.body_and_offset(self.TEXT), (4, "# Body\n"))

VECTORS = Path(__file__).resolve().parent.parent / "tools" / "publish" / \
    "test" / "fixtures" / "frontmatter-scalar-vectors.json"


class SharedFrontmatterVectorTests(unittest.TestCase):
    """The notes the publish tool's reader is tested on (its
    frontmatter-scalar-vectors.test.js): both readers must agree on quoted
    escapes and a leading byte-order mark (#593, #597)."""

    def test_vectors(self):
        vectors = json.loads(VECTORS.read_text(encoding="utf-8"))["vectors"]
        self.assertTrue(vectors)
        for v in vectors:
            with self.subTest(v["name"]):
                fm = vl.extract_frontmatter(v["text"]) or {}
                self.assertEqual(fm.get(v["key"]), v["value"])
                if v.get("yaml_scalar"):
                    self.assertIn(f'{v["key"]}: {vl.yaml_scalar(v["value"])}\n',
                                  v["text"])


if __name__ == "__main__":
    unittest.main(verbosity=2)
