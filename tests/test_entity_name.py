"""#965: an entity note with an empty or missing `name:` and no `# heading`
showed on the run sheet's players' screen as "someone". vault-check
frontmatter names it (and `--fix` fills it), the `entity-name` update step
fills it in existing vaults, and entity creation never leaves one."""
import shutil
import sys
import tempfile
import unittest
from unittest import mock
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent
                       / "skills" / "shared" / "scripts"))
sys.path.insert(0, str(Path(__file__).resolve().parent))
sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "scripts"))

import migrate_vault as mv  # noqa: E402
import schema_rules  # noqa: E402
import vault_check as vc  # noqa: E402
import vaultlib as vl  # noqa: E402
import json  # noqa: E402
import shutil as _sh  # noqa: E402
import subprocess  # noqa: E402

import validate_schema  # noqa: E402
from migrate_core import PERSON, WILL  # noqa: E402
from test_vw_batch import batch  # noqa: E402
from test_vw_entity_new import make_vault as template_vault, new  # noqa: E402

ROY = "Documents/Roy's_Register.md"
INN = "Locations/The_Drowned  Man: Inn.md"
NAMED = "Characters/NPCs/Thomas_Wyndham.md"
HEADED = "Characters/NPCs/Marcus_Hale.md"
SCENE = "Chapters/Chapter 1/Scenes/The Cellar.md"
ARCHIVED = "_archive/Old_Place.md"
BODY = "\n## Overview\n\nA place.\n"


def note(etype, name_line="name: \"\"\n", body=BODY, eol="\n"):
    text = (f"---\n{name_line}type: {etype}\ncanon_status: DRAFT\n"
            f"tags: []\n---\n{body}")
    return text.replace("\n", eol)


def make_vault(case, notes):
    vault = Path(tempfile.mkdtemp(prefix="entity-name-"))
    case.addCleanup(shutil.rmtree, vault, ignore_errors=True)
    for rel, text in notes.items():
        path = vault / rel
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(text.encode("utf-8"))
    return vault


def read(vault, rel):
    return (vault / rel).read_bytes().decode("utf-8")


def every_kind():
    """A vault with each case: two nameless notes, and the four left alone."""
    return {
        ROY: note("document"),
        INN: note("location", name_line=""),
        NAMED: note("npc", name_line='name: "Thomas Wyndham"\n'),
        HEADED: note("npc", body="\n# Marcus Hale\n" + BODY),
        SCENE: note("scene"),
        ARCHIVED: note("location"),
    }


class NamelessTests(unittest.TestCase):
    def test_who_is_nameless(self):
        cases = {
            ROY: (note("document"), True),
            INN: (note("location", name_line=""), True),
            "Characters/NPCs/Blank.md": (note("npc", name_line="name:\n"), True),
            NAMED: (note("npc", name_line='name: "Thomas Wyndham"\n'), False),
            HEADED: (note("npc", body="\n# Marcus Hale\n" + BODY), False),
            SCENE: (note("scene"), False),
            ARCHIVED: (note("location"), False),
            "_midwife/Draft.md": (note("npc"), False),
            # A heading inside a code fence names nothing on the players'
            # screen.
            "Characters/NPCs/Fenced.md": (note("npc", body=(
                "\n```\n# Example\n```\n")), True),
            # A heading only in the gm-only part: the GM kept the name from
            # the players on purpose. Left alone, never filled from the file
            # name (which may be the secret, "The Traitor").
            "Characters/NPCs/The_Traitor.md": (note("npc", body=(
                "\n## Overview\n<!-- gm-only -->\n# Lady Anne\n")), False),
            # #969: so is one only in a spoiler block or a comment; a
            # public heading after a closed spoiler still names it.
            "Characters/NPCs/Count.md": (note("npc", body=(
                "\n<!-- spoiler -->\n# Count Varga\n<!-- /spoiler -->\n")), False),
            "Characters/NPCs/Commented.md": (note("npc", body=(
                "\n%%\n# Old Name\n%%\nText.\n")), False),
            "Characters/NPCs/Masked.md": (note("npc", body=(
                "\n<!-- spoiler -->\n# Count Varga\n<!-- /spoiler -->\n"
                "# The Mask\n")), False),
            # `name:` as YAML types it, as the run sheet reads it: only a
            # non-blank string names the note.
            "Characters/NPCs/Null.md": (note("npc", name_line="name: null\n"), True),
            "Characters/NPCs/Tilde.md": (note("npc", name_line="name: ~\n"), True),
            "Characters/NPCs/Year.md": (note("npc", name_line="name: 1984\n"), True),
            "Characters/NPCs/Bool.md": (note("npc", name_line="name: false\n"), True),
            "Characters/NPCs/List.md": (note("npc", name_line="name: [Marcus]\n"), True),
            "Characters/NPCs/Empty_Block.md": (note("npc", name_line="name: |-\n"), True),
            "Characters/NPCs/Next_Line.md": (note(
                "npc", name_line="name:\n  Marcus Hale\n"), False),
            "Characters/NPCs/Block.md": (note(
                "npc", name_line="name: >\n  Marcus Hale\n"), False),
            # vault_files never walks `_inbox`: neither check asks it.
            "_inbox/Old_Mill.md": (note("location"), False),
            # A subtype of an entity type is an entity too.
            "Items & Artifacts/Sword.md": (note("weapon"), True),
            # a PC is named by its file (#756): never asked
            "Characters/PCs/Oswin.md": (note("pc", name_line=""), False),
        }
        for rel, (text, want) in cases.items():
            with self.subTest(rel=rel):
                self.assertEqual(schema_rules.nameless(rel, text), want)

    def test_the_stem_with_underscores_as_spaces(self):
        self.assertEqual(vl.stem_name(ROY), "Roy's Register")
        self.assertEqual(vl.stem_name(INN), "The Drowned Man: Inn")

    def test_the_heading_is_read_as_the_run_sheet_reads_it(self):
        self.assertEqual(vl.first_h1("## Sub\n# **[[Hale|Marcus Hale]]** ##\n"),
                         "Marcus Hale")
        self.assertEqual(vl.first_h1("<!-- gm-only -->\n# Secret\n"), "")


class CheckTests(unittest.TestCase):
    def rows(self, vault, fix=False):
        return [r for r in vc.check_frontmatter(
            vault, None, explain=lambda: vc.ToolAnswer(), fix=fix)
            if "name" in r.split("\t")[-1][:8]]

    def test_each_nameless_entity_is_an_error_naming_the_file(self):
        vault = make_vault(self, every_kind())
        rows = self.rows(vault)
        self.assertEqual(sorted(r.split("\t")[:2] for r in rows),
                         [["ERROR", ROY], ["ERROR", INN]])
        roy = next(r for r in rows if ROY in r)
        self.assertIn("only its file's name", roy)
        self.assertIn('--fix sets name: "Roy\'s Register"', roy)

    def test_fix_fills_the_name_and_changes_nothing_else(self):
        notes = every_kind()
        vault = make_vault(self, notes)
        rows = self.rows(vault, fix=True)
        self.assertEqual(sorted(r.split("\t")[:2] for r in rows),
                         [["FIXED", ROY], ["FIXED", INN]])
        self.assertEqual(read(vault, ROY), note(
            "document", name_line='name: "Roy\'s Register"\n'))
        self.assertEqual(read(vault, INN), note(
            "location", name_line='name: "The Drowned  Man: Inn"\n'))
        for rel in (NAMED, HEADED, SCENE, ARCHIVED):
            self.assertEqual(read(vault, rel), notes[rel])
        self.assertEqual(self.rows(vault), [])
        fm = vl.extract_frontmatter(read(vault, INN))
        self.assertEqual(fm["name"], "The Drowned  Man: Inn")


class MigrationTests(unittest.TestCase):
    def test_the_check_is_declared(self):
        check = next(c for c in mv.VAULT_CHECKS if c.name == "entity-name")
        self.assertEqual((check.release, check.band, check.kind),
                         ("1.12.193", 3, "bookkeeping"))

    def test_only_nameless_entities_are_filled_and_a_second_run_finds_none(self):
        notes = every_kind()
        vault = make_vault(self, notes)
        (item,) = mv.find_entity_name(vault)
        self.assertEqual((item.id, item.group), ("entity-name", WILL))
        self.assertEqual(len(item.lines), 2)
        done = item.apply(None)
        self.assertEqual(sorted(done), sorted([
            f'set name: "Roy\'s Register" in {ROY}',
            f'set name: "The Drowned  Man: Inn" in {INN}']))
        self.assertEqual(read(vault, ROY), note(
            "document", name_line='name: "Roy\'s Register"\n'))
        self.assertEqual(read(vault, INN), note(
            "location", name_line='name: "The Drowned  Man: Inn"\n'))
        for rel in (NAMED, HEADED, SCENE, ARCHIVED):
            self.assertEqual(read(vault, rel), notes[rel])
        self.assertEqual(mv.find_entity_name(vault), [])

    def test_line_endings_a_bom_and_a_comment_are_kept(self):
        text = "﻿" + note(
            "npc", name_line='name: ""   # the note\'s name\n', eol="\r\n")
        rel = "Characters/NPCs/Ada_Lovelace.md"
        vault = make_vault(self, {rel: text})
        (item,) = mv.find_entity_name(vault)
        item.apply(None)
        self.assertEqual(read(vault, rel), "﻿" + note(
            "npc", name_line='name: "Ada Lovelace"  # the note\'s name\n',
            eol="\r\n"))

    def test_a_number_for_a_name_stays_a_string(self):
        rel = "Events/1923.md"
        vault = make_vault(self, {rel: note("event")})
        (item,) = mv.find_entity_name(vault)
        item.apply(None)
        self.assertEqual(vl.extract_frontmatter(read(vault, rel))["name"],
                         "1923")
        self.assertIn('name: "1923"', read(vault, rel))

    def test_a_vault_with_every_entity_named_has_nothing_to_do(self):
        vault = make_vault(self, {NAMED: every_kind()[NAMED],
                                  HEADED: every_kind()[HEADED]})
        self.assertEqual(mv.find_entity_name(vault), [])


class CreationTests(unittest.TestCase):
    def test_entity_new_writes_the_name_for_every_type(self):
        vault = template_vault(self)
        for etype, name, rel in (
                ("npc", "Roy's Register", "Characters/NPCs/Roy's Register.md"),
                ("location", "Harbour", "Locations/Harbour.md")):
            with self.subTest(etype=etype):
                code, out = new(vault, etype, name, "", "--write")
                self.assertEqual(code, 0, out)
                text = read(vault, rel)
                self.assertEqual(vl.extract_frontmatter(text)["name"], name)
                self.assertFalse(schema_rules.nameless(rel, text))

    def test_note_new_fills_an_empty_name_from_the_file(self):
        vault = make_vault(self, {})
        rel = "Locations/Old_Mill.md"
        code, out = batch(vault, f"=== note-new {rel}\n" + note("location"),
                          "--write")
        self.assertEqual(code, 0, out)
        self.assertIn('CREATED\tLocations/Old_Mill.md\t\ttype: location; '
                      'name: "Old Mill", from the file\'s name', out)
        self.assertEqual(read(vault, rel), note(
            "location", name_line='name: "Old Mill"\n'))

    def test_note_new_leaves_a_named_or_headed_note_and_a_scene_alone(self):
        vault = make_vault(self, {})
        for rel, text in ((NAMED, note("npc", name_line='name: "Tom"\n')),
                          (HEADED, note("npc", body="\n# Marcus Hale\n")),
                          (SCENE, note("scene"))):
            with self.subTest(rel=rel):
                code, out = batch(vault, f'=== note-new "{rel}"\n' + text,
                                  "--write")
                self.assertEqual(code, 0, out)
                self.assertEqual(read(vault, rel), text)


# --- notes that cannot be edited line by line, and the run sheet's reading ---

FOLDED = "Locations/Folded_Place.md"
UNEDITABLE = {
    FOLDED: note("location", name_line="description: >\n  a long line\n"),
    "Locations/Carried_On.md": note(
        "location", name_line="summary: a quiet\n  mill by the river\n"),
    "Locations/Split_List.md": note(
        "location", name_line="tags2: [a,\n  b]\n"),
    "Locations/Spaced_Key.md": note(
        "location", name_line="Last seen: Tuesday\n"),
    "Locations/Twice.md": note(
        "location", name_line='name: ""\nname: ""\n'),
}


class UneditableTests(unittest.TestCase):
    def test_the_migration_names_the_rest_and_asks_for_these(self):
        notes = {**every_kind(), **UNEDITABLE}
        vault = make_vault(self, notes)
        items = mv.find_entity_name(vault)
        (will,) = [i for i in items if i.group == WILL]
        (person,) = [i for i in items if i.group == PERSON]
        self.assertEqual(sorted(line.split("\t")[0] for line in person.lines),
                         sorted(UNEDITABLE))
        self.assertIn("add name:", person.lines[0])
        self.assertEqual(len(will.apply(None)), 2)     # Roy and the inn
        for rel, text in UNEDITABLE.items():
            self.assertEqual(read(vault, rel), text)
        again = mv.find_entity_name(vault)
        self.assertEqual([i.group for i in again], [PERSON])

    def test_vault_check_offers_the_fix_only_where_it_can_make_it(self):
        vault = make_vault(self, {FOLDED: UNEDITABLE[FOLDED], ROY: note("document")})
        rows = CheckTests.rows(None, vault)
        folded = next(r for r in rows if FOLDED in r)
        self.assertTrue(folded.startswith("ERROR"))
        self.assertIn("cannot be edited line by line, so --fix leaves it: name it yourself", folded)
        self.assertNotIn("--fix sets", folded)
        fixed = CheckTests.rows(None, vault, fix=True)
        self.assertEqual(sorted(r.split("\t")[0] + " " + r.split("\t")[1]
                                for r in fixed),
                         [f"ERROR {FOLDED}", f"FIXED {ROY}"])
        self.assertEqual(read(vault, FOLDED), UNEDITABLE[FOLDED])

    def test_note_new_says_so_when_it_cannot_set_the_name(self):
        vault = make_vault(self, {})
        code, out = batch(vault, f"=== note-new {FOLDED}\n"
                          + UNEDITABLE[FOLDED], "--write")
        self.assertEqual(code, 0, out)
        self.assertNotIn('name: "', out)
        self.assertIn("name: is not set: name it yourself", out)

    def test_a_typed_empty_name_is_filled_and_a_next_line_one_left(self):
        null = "Characters/NPCs/Null_Man.md"
        block = "Characters/NPCs/Block_Man.md"
        nested = "Characters/NPCs/Next_Line.md"
        notes = {null: note("npc", name_line="name: null  # unknown\n"),
                 block: note("npc", name_line="name: |-\n"),
                 nested: note("npc", name_line="name:\n  Marcus Hale\n")}
        vault = make_vault(self, notes)
        (item,) = mv.find_entity_name(vault)
        item.apply(None)
        self.assertEqual(read(vault, null), note(
            "npc", name_line='name: "Null Man"  # unknown\n'))
        self.assertEqual(read(vault, block), note(
            "npc", name_line='name: "Block Man"\n'))
        self.assertEqual(read(vault, nested), notes[nested])


class InboxTests(unittest.TestCase):
    def test_both_checks_leave_the_inbox_alone(self):
        rel = "_inbox/Old_Mill.md"
        vault = make_vault(self, {rel: note("location")})
        self.assertEqual(validate_schema.validate_file(
            vault / rel, note("location"), vault), [])
        self.assertEqual(CheckTests.rows(None, vault), [])


# Each body or name line through notes.js `ownName` (parseNote, as the run
# sheet reads a note) and through vaultlib: the same name, or the same none.
RUN_SHEET_JS = r"""
const path = require('path');
const root = process.argv[1];
const { ownName } = require(path.resolve(root, 'lib/run-sheet/notes.js'));
const { parseNote } = require(path.resolve(root, 'lib/frontmatter.js'));
const texts = JSON.parse(require('fs').readFileSync(0, 'utf8'));
process.stdout.write(JSON.stringify(texts.map((t) => {
  const n = parseNote(t.replace(/\r\n?/g, '\n'));
  return { name: ownName(n.data, n.content), h1: ownName({}, n.content) };
})));
"""
PUBLISH = Path(__file__).resolve().parent.parent / "tools" / "publish"
NAME_LINES = [
    'name: ""', "name:", "name: null", "name: ~", "name: 1984", "name: 08",
    "name: 007", "name: 0x1F", "name: 1_000", "name: 1:30", "name: .5",
    "name: .inf", "name: 12e3", "name: +12", "name: false", "name: True",
    "name: [Marcus]", "name:\n  Marcus Hale", "name: |-\n  Marcus",
    "name: 2023-1-2", "name: 2023-1-2 1:02:03", "name: 2023-01-02T10:00:00Z",
    'name: ""\n  # keep me',
    "name: |-", "name: >\n\n", "name: 2023-01-02", "name: Marcus # c",
    "name: 'Roy''s'", 'name: "  "', "name: Agent 47", "name:\n  - a",
    'name:\n  ""', 'name: "Old Mill: East"', "name: !!str 12",
]
BODIES = [
    "  # Indented\n", "x\n    ```\n# Real\n",
    "```js\n# No\n``` trailing\n# Yes\n",
    "~~~\n# no\n```\n# still\n~~~~\n# Yes ##\n",
    "# **[[A|Bee]]** _x_\n", "#\tTab\n", "<!-- GM-only -->\n# Secret\n",
    "#NoSpace\n# Real\n", "\n\n# Deep\n", "#  \n# Next\n",
    "## Sub\n# **[[Hale|Marcus Hale]]** ##\n",
    "```\n<!-- gm-only -->\n# Example\n```\n",
    "<!-- gm-only -->\nsecret\n<!-- /gm-only -->\n# Public\n",
    "<!-- gm-only -->\n# Lady Anne\n<!-- /gm-only -->\n",
    # #969: what the strip chain cuts names nothing
    "<!-- spoiler -->\n# Count Varga\n<!-- /spoiler -->\n",
    "<!-- spoiler -->\n# Count Varga\n<!-- /spoiler -->\n# Varga's Mask\n",
    "<!-- spoiler -->\n# Never closed\n",
    "%% # Hidden %%\n# Shown\n", "%%\n# Hidden\n%%\n",
    "<!--\n# Hidden\n-->\n# Shown\n", "# Shown <!-- aside -->\n",
    "> [!gm]\n> # In a callout\n",
    "```dataview\n# no\n```\n# After\n",
    # #974, #999: a fence written inside a string ends no query; a backtick
    # in an opener's info, or four spaces of indent, is no fence
    '```dataviewjs\ndv.paragraph("```js\\nconst x = 1\\n```");\n```\n# The Mask\n',
    "~~~dataview\n```\n# no\n~~~\n# The Mask\n",
    "````md\n```\n# Example\n````\n# The Mask\n",
    "``` a`b\n# The Mask\n", "Para\n\n    ```\n# The Mask\n",
    "<!-- spoiler -->\r\n# Count Varga\r\n<!-- /spoiler -->\r\n# Ferryman\r\n",
    "~~~md\n~~~html\n# Example\n~~~\n# Real\n",
    "```\n<!-- gm-only -->\n```\n# The Mask\n",
    "# %% draft %%  \n# The Mask\n", "#  **  **\n# Next\n",
    "<!-- gm-only -->\n# Lady Anne\n<!-- /gm-only -->\n# Anne\n",
]


@unittest.skipUnless(_sh.which("node") and (PUBLISH / "node_modules").is_dir(),
                     "node or the publish tool's packages are not installed")
class RunSheetAgreesTests(unittest.TestCase):
    def test_the_same_name_as_notes_js(self):
        texts = ([f"---\n{line}\ntype: npc\n---\n\n## Overview\n"
                  for line in NAME_LINES]
                 + [f"---\ntype: npc\n---\n{body}" for body in BODIES])
        out = json.loads(subprocess.run(
            ["node", "-e", RUN_SHEET_JS, str(PUBLISH)], input=json.dumps(texts),
            capture_output=True, text=True, check=True,
            encoding="utf-8").stdout)
        for text, js in zip(texts, out):
            with self.subTest(text=text):
                self.assertEqual(vl.first_h1(text), js["h1"])
                self.assertEqual(vl.field_named(text) or bool(js["h1"]),
                                 bool(js["name"]))



# --- round two (#965 review 2) ---------------------------------------------

PLACE_JS = r"""
const path = require('path');
const root = process.argv[1];
const { placeTitle } = require(path.resolve(root, 'lib/run-sheet/place-name.js'));
const { parseNote } = require(path.resolve(root, 'lib/frontmatter.js'));
const cases = JSON.parse(require('fs').readFileSync(0, 'utf8'));
process.stdout.write(JSON.stringify(cases.map(([rel, t]) => {
  const n = parseNote(t.replace(/\r\n?/g, '\n'));
  return { title: placeTitle(rel, n.data), name: n.data.name === undefined ? null : n.data.name };
})));
"""
ALIAS_LINES = [
    "", "aliases: [Northmarch]", "aliases: [Northmarch, Other]",
    "aliases:\n  - Alpha\n  - Beta", 'aliases: "  Solo  "', "aliases: Plain",
    "aliases: []", "aliases:", "aliases: [null, Bee]", "aliases: [3, Bee]",
    'aliases: ["", "  ", Cee]', "aliases:\n  - ''\n  - Dee  # c",
    "aliases: [2023-01-02, Eee]", "aliases: ['Roy''s', x]",
    'aliases: ["North #2", South]', "aliases:\n  - The Inn: Upstairs",
    "aliases: [a: b, c]", "aliases:\n- Flush\n- Left",
    "aliases:\n  - 'Inn: Upstairs'\n  - x",
    "aliases:\n  - Chapter 1:2: North\n  - South", "aliases: [x:y, Zed]",
]
PLACE_PATHS = [
    "Locations/North/index.md", "Locations/North_Reach/README.md",
    "Locations/Old_Mill/_index.md", "Locations/Deep/INDEX.md",
    "Locations/North_Reach.md", "Locations/Readme_Notes.md",
    "Locations/The_Drowned  Man: Inn.md", "Locations/Old__Mill_.md",
]


def place_note(alias_line, name_line='name: ""\n'):
    extra = f"{alias_line}\n" if alias_line else ""
    return note("location", name_line=name_line + extra)


def node_ok():
    return _sh.which("node") and (PUBLISH / "node_modules").is_dir()


def through_node(script, payload):
    return json.loads(subprocess.run(
        ["node", "-e", script, str(PUBLISH)], input=json.dumps(payload),
        capture_output=True, text=True, check=True, encoding="utf-8").stdout)


class FolderNoteTests(unittest.TestCase):
    """Fix 1: a folder note is named after its folder, as placeTitle does."""

    def test_a_folder_note_is_filled_with_its_folders_name(self):
        rel = "Locations/North_Reach/index.md"
        vault = make_vault(self, {rel: note("location")})
        rows = CheckTests.rows(None, vault)
        self.assertIn('--fix sets name: "North Reach"', rows[0])
        self.assertNotIn('"index"', rows[0])
        (item,) = mv.find_entity_name(vault)
        item.apply(None)
        self.assertEqual(vl.extract_frontmatter(read(vault, rel))["name"],
                         "North Reach")

    def test_note_new_names_a_folder_note_after_its_folder(self):
        vault = make_vault(self, {})
        rel = "Locations/North/README.md"
        code, out = batch(vault, f"=== note-new {rel}\n" + note("location"),
                          "--write")
        self.assertEqual(code, 0, out)
        self.assertEqual(vl.extract_frontmatter(read(vault, rel))["name"],
                         "North")


class AliasTests(unittest.TestCase):
    """Fix 2: a note with aliases is filled from its first alias."""

    def test_the_first_alias_is_the_fill(self):
        rel = "Locations/North_Reach.md"
        text = place_note("aliases: [Northmarch, Other]")
        vault = make_vault(self, {rel: text})
        rows = CheckTests.rows(None, vault)
        self.assertIn('--fix sets name: "Northmarch"', rows[0])
        self.assertIn("first alias", rows[0])
        (item,) = mv.find_entity_name(vault)
        item.apply(None)
        self.assertEqual(vl.extract_frontmatter(read(vault, rel))["name"],
                         "Northmarch")


@unittest.skipUnless(node_ok(), "node or the publish tool's packages are not installed")
class PlaceTitleAgreesTests(unittest.TestCase):
    """Fixes 1 and 2: the fill is what place-name.js `placeTitle` shows."""

    def test_the_same_title_as_place_name_js(self):
        cases = [[rel, place_note(line)] for rel in PLACE_PATHS
                 for line in ALIAS_LINES]
        out = through_node(PLACE_JS, cases)
        for (rel, text), js in zip(cases, out):
            with self.subTest(rel=rel, text=text):
                self.assertEqual(vl.fill_name(rel, text)[0], js["title"])

    def test_every_fill_reads_back_as_that_name_in_js_yaml(self):
        cases = []
        for rel in PLACE_PATHS:
            for line in ALIAS_LINES + ["aliases: &a [Anchored]"]:
                text = place_note(line)
                fill = vl.fill_name(rel, text)
                name = fill[0] if fill else None
                new = vl.with_name(text, name) if name else None
                if new is not None:
                    cases.append([rel, new, name])
        for line in NAME_LINES:
            text = note("npc", name_line=line + "\n")
            new = vl.with_name(text, "Fill Me")
            if new is not None:
                cases.append(["Characters/NPCs/X.md", new, "Fill Me"])
        out = through_node(PLACE_JS, [c[:2] for c in cases])
        for (rel, new, name), js in zip(cases, out):
            with self.subTest(new=new):
                self.assertEqual(js["name"], name)


class OnlyPlacesTests(unittest.TestCase):
    """Aliases and folder names are placeTitle's, for places only. Anything
    else fills with what the run sheet shows the GM for it today: a person
    (cast.js) its file's name, never an alias that may be a cover name."""

    def test_a_person_or_item_ignores_aliases_and_folders(self):
        alias = "aliases: [The Stranger]\n"
        for rel, etype, want in (
                ("Characters/NPCs/Lady_Anne.md", "npc", "Lady Anne"),
                ("Characters/NPCs/Wolf.md", "creature", "Wolf"),
                ("Characters/NPCs/Anne/index.md", "npc", "index"),
                ("Items & Artifacts/Old_Key.md", "item", "Old Key"),
                ("Items & Artifacts/Key/README.md", "prop", "README")):
            with self.subTest(rel=rel):
                text = note(etype, name_line='name: ""\n' + alias)
                self.assertEqual(vl.fill_name(rel, text),
                                 (want, "the file's name"))
                (level, said), = schema_rules.name_findings(rel, text)
                self.assertIn(f'--fix sets name: "{want}" from the file\'s name',
                              said)
        rel = "Characters/NPCs/Lady_Anne.md"
        vault = make_vault(self, {rel: note("npc", name_line='name: ""\n' + alias)})
        (row,) = CheckTests.rows(None, vault, fix=True)
        self.assertEqual(row, f'FIXED\t{rel}\tname: set to "Lady Anne" '
                              f"from the file's name")
        self.assertNotIn("Stranger", read(vault, rel).split("aliases")[0])


class CheckScopeTests(unittest.TestCase):
    """Fix 3: `frontmatter --fix --file X` fixes X only; `--folder` that folder."""

    def run_check(self, vault, *args):
        from unittest import mock
        import contextlib
        import io
        out = io.StringIO()
        with mock.patch.object(vc, "ExplainAll",
                               lambda _v: (lambda: vc.ToolAnswer())), \
                contextlib.redirect_stdout(out):
            code = vc.main([str(vault), "frontmatter", "--fix", *args])
        return code, out.getvalue()

    def test_file_and_folder_scope_the_fix(self):
        notes = {ROY: note("document"), INN: note("location", name_line="")}
        vault = make_vault(self, notes)
        code, out = self.run_check(vault, "--file", ROY)
        self.assertEqual(code, 0, out)
        self.assertIn('name: "Roy', read(vault, ROY))
        self.assertEqual(read(vault, INN), notes[INN])
        self.assertNotIn(INN, out)
        vault = make_vault(self, notes)
        code, out = self.run_check(vault, "--folder", "Locations")
        self.assertEqual(code, 0, out)
        self.assertEqual(read(vault, ROY), notes[ROY])
        self.assertIn("name:", read(vault, INN).split("\n")[1])


class DateTests(unittest.TestCase):
    """Fix 4: js-yaml 3's two date forms."""

    def test_a_short_date_without_a_time_is_a_string(self):
        rel = "Characters/NPCs/D.md"
        self.assertFalse(schema_rules.nameless(
            rel, note("npc", name_line="name: 2023-1-2\n")))
        self.assertTrue(schema_rules.nameless(
            rel, note("npc", name_line="name: 2023-1-2 1:02:03\n")))
        self.assertTrue(schema_rules.nameless(
            rel, note("npc", name_line="name: 2023-01-02\n")))


class CommentTests(unittest.TestCase):
    """Fix 5: an indented comment under `name:` survives the fill."""

    def test_the_comment_line_is_kept(self):
        text = note("npc", name_line='name: ""\n  # keep me\n')
        self.assertEqual(vl.with_name(text, "Ada"),
                         note("npc", name_line='name: "Ada"\n  # keep me\n'))


class GmOnlyTests(unittest.TestCase):
    """Fix 6: fences and the closing gm-only marker, as notes.js reads them.
    #975: a heading after a closed block names the note."""

    def test_fenced_marker_and_closed_block(self):
        rel = "Characters/NPCs/Some_One.md"
        for body, want in (
                ("\n```\n<!-- gm-only -->\n# Example\n```\n", True),
                ("\n<!-- gm-only -->\nsecret\n<!-- /gm-only -->\n# Public\n", False),
                ("\n<!-- gm-only -->\n# Lady Anne\n<!-- /gm-only -->\n", False),
                ("\n<!-- gm-only -->\n```\n<!-- /gm-only -->\n```\n# Anne\n", False)):
            with self.subTest(body=body):
                self.assertEqual(schema_rules.nameless(rel, note("npc", body=body)),
                                 want)


    def test_heading_after_the_block_is_the_name(self):
        for body, want in (
                ("<!-- gm-only -->\nsecret\n<!-- /gm-only -->\n# Marcus Hale\n", "Marcus Hale"),
                ("```\n<!-- gm-only -->\n```\n# The Mask\n", "The Mask"),
                ("<!-- gm-only -->\n# Lady Anne\n<!-- /gm-only -->\n# Anne\n", "Anne"),
                ("<!-- gm-only -->\n# Never closed\n", "")):
            with self.subTest(body=body):
                self.assertEqual(vl.first_h1(note("npc", body=body)), want)


class HiddenHeadingTests(unittest.TestCase):
    """#969: the name a heading gives is read as the player site leaves
    the text: spoiler blocks and comments are cut."""

    def test_first_h1_skips_what_the_site_cuts(self):
        for body, want in (
                ("<!-- spoiler -->\n# Count Varga\n<!-- /spoiler -->\n", ""),
                ("<!-- spoiler -->\n# Count Varga\n<!-- /spoiler -->\n# Mask\n", "Mask"),
                ("%% # Old %%\n# New\n", "New"),
                ("<!--\n# Old\n-->\n# New\n", "New"),
                ("# Shown <!-- aside -->\n", "Shown")):
            with self.subTest(body=body):
                self.assertEqual(vl.first_h1(note("npc", body=body)), want)

    def test_without_the_tool_no_heading_names_it(self):
        # #981: which heading the site shows is the tool's answer; without
        # it, no heading is read as a name (never the raw one).
        text = note("npc", body="<!-- spoiler -->\n# Count Varga\n<!-- /spoiler -->\n# Mask\n")
        with mock.patch.object(vl.PUBLISH_LINES, "ask",
                               side_effect=vl.PublishToolUnavailable("no node")):
            self.assertEqual(vl.first_h1(text), "")


class EscapedEmptyTests(unittest.TestCase):
    """Fix 7: a legacy `name: \\"\\"` ends the first --fix with a real name."""

    def test_one_pass_names_it(self):
        rel = "Characters/NPCs/Ada_Lovelace.md"
        vault = make_vault(self, {rel: note("npc", name_line='name: \\"\\"\n')})
        rows = vc.check_frontmatter(vault, None, explain=lambda: vc.ToolAnswer(),
                                    fix=True)
        self.assertEqual(vl.extract_frontmatter(read(vault, rel))["name"],
                         "Ada Lovelace", rows)
        self.assertEqual(CheckTests.rows(None, vault), [])


ANCHORED = {
    "Characters/NPCs/Anchor.md": note("npc", name_line="name: &who null\nalso: *who\n"),
    "Characters/NPCs/Alias.md": note("npc", name_line="who: &w ''\nname: *w\n"),
    "Characters/NPCs/Tagged.md": note("npc", name_line="name: !!null ''\n"),
    "Characters/NPCs/Next_Anchor.md": note("npc", name_line="name:\n  &w ''\n"),
}


class AnchorTests(unittest.TestCase):
    """Fix 8: a name line with an anchor, alias or tag is left to a person."""

    def test_refused_and_sent_to_a_person(self):
        for rel, text in ANCHORED.items():
            with self.subTest(rel=rel):
                self.assertIsNone(vl.with_name(text, "X"))
        vault = make_vault(self, ANCHORED)
        items = mv.find_entity_name(vault)
        self.assertEqual([i.group for i in items], [PERSON])
        self.assertEqual(sorted(ln.split("\t")[0] for ln in items[0].lines),
                         sorted(ANCHORED))


class NoteNewWordingTests(unittest.TestCase):
    """Fix 9: a dry run says the name would be set, not that it was."""

    def test_dry_run_and_write(self):
        vault = make_vault(self, {})
        rel = "Locations/Old_Mill.md"
        code, out = batch(vault, f"=== note-new {rel}\n" + note("location"))
        self.assertEqual(code, 0, out)
        self.assertFalse((vault / rel).exists())
        line = next(ln for ln in out.splitlines() if 'name: "Old Mill"' in ln)
        self.assertTrue(line.startswith("WOULD-"), out)
        code, out = batch(vault, f"=== note-new {rel}\n" + note("location"),
                          "--write")
        line = next(ln for ln in out.splitlines() if 'name: "Old Mill"' in ln)
        self.assertFalse(line.startswith("WOULD-"), out)


class WordingTests(unittest.TestCase):
    """Fix 10: what the players' screen really shows, per type."""

    def test_per_type(self):
        rel_text = {"Locations/Mill.md": note("location"),
                    "Characters/NPCs/Bob.md": note("npc"),
                    "Items & Artifacts/Sword.md": note("weapon")}
        said = {rel: schema_rules.name_findings(rel, text)[0][1]
                for rel, text in rel_text.items()}
        self.assertIn("no caption", said["Locations/Mill.md"])
        self.assertNotIn("someone", said["Locations/Mill.md"])
        self.assertIn('"someone"', said["Characters/NPCs/Bob.md"])
        self.assertNotIn("someone", said["Items & Artifacts/Sword.md"])



# --- round three (#965 review 3) -------------------------------------------

DISGUISED = "Characters/NPCs/Count_Varga.md"
SECRETS = {
    "unmasked": note("npc", name_line='name: ""\nunmasked_name: "Count Varga"\n'),
    "gm_aliases": note("npc", name_line='name: ""\ngm_aliases: ["Count Varga"]\n'),
    "gm_aliases list": note("npc", name_line='name: ""\ngm_aliases:\n  - Count Varga\n'),
    "callout title heading": note("npc", body="\n<!-- gm-only -->\nx\n\n> # Who\n<!-- /gm-only -->\n"),
}


# #975: a heading in a gm-only block, however the block is written, is a
# name the GM kept: the note is not nameless, so nothing fills it.
KEPT_HEADINGS = {
    "nested": note("npc", body="\n<!-- gm-only -->\n<!-- gm-only -->\nx\n<!-- /gm-only -->\n# Who\n<!-- /gm-only -->\n"),
    "split opener": note("npc", body="\n## Overview\n<!--\ngm-only -->\n# Who\n"),
}


class KeptHeadingTests(unittest.TestCase):
    def test_left_alone(self):
        for why, text in KEPT_HEADINGS.items():
            with self.subTest(why=why):
                self.assertEqual(vl.first_h1(text), "")
                self.assertFalse(schema_rules.nameless(DISGUISED, text))
                vault = make_vault(self, {DISGUISED: text})
                self.assertEqual(mv.find_entity_name(vault), [])
                self.assertEqual(CheckTests.rows(None, vault, fix=True), [])
                self.assertEqual(read(vault, DISGUISED), text)
                code, out = batch(make_vault(self, {}),
                                  f"=== note-new {DISGUISED}\n" + text, "--write")
                self.assertNotIn('name: "Count Varga"', out)


class FenceCloserTests(unittest.TestCase):
    """#975 review: a fence line with text after its marker closes nothing,
    in the fill guard as in notes.js, so hidden text is still seen."""

    def test_hidden_name_after_a_text_fence_line(self):
        body = ("\n<!-- gm-only -->\n~~~\n~~~ still code\n<!-- /gm-only -->\n~~~\n"
                "# ***\nCount Varga\n<!-- /gm-only -->\n")
        fill = vl.name_fill(DISGUISED, note("npc", body=body))
        self.assertIsNone(fill.new)


class SecretTests(unittest.TestCase):
    """Fix r3-1: a note that may be a disguise is never filled from its file."""

    def test_never_filled_and_said_why(self):
        for why, text in SECRETS.items():
            with self.subTest(why=why):
                self.assertTrue(schema_rules.nameless(DISGUISED, text))
                vault = make_vault(self, {DISGUISED: text})
                (item,) = mv.find_entity_name(vault)
                self.assertEqual(item.group, PERSON)
                self.assertIn("name it yourself", item.lines[0])
                if why not in ("unmasked", "gm_aliases", "gm_aliases list"):
                    self.assertIn("its hidden GM text may name it", item.lines[0])
                (row,) = CheckTests.rows(None, vault, fix=True)
                self.assertTrue(row.startswith("ERROR"), row)
                self.assertIn("name it yourself", row)
                self.assertNotIn("--fix sets", row)
                self.assertEqual(read(vault, DISGUISED), text)
                code, out = batch(make_vault(self, {}),
                                  f"=== note-new {DISGUISED}\n" + text, "--write")
                self.assertIn("name it yourself", out)
                self.assertNotIn('name: "Count Varga"', out)

    def test_a_block_never_closed_runs_to_the_end(self):
        fill = vl.name_fill(DISGUISED, note("npc", body="\n<!-- gm-only -->\nx\n\n# Who\n"))
        self.assertIsNone(fill.new)
        self.assertEqual(fill.why, "its hidden GM text may name it")

    def test_a_gm_only_part_with_no_heading_still_fills(self):
        for body in ("\n## Overview\n<!-- gm-only -->\nHe is the Count.\n<!-- /gm-only -->\n",
                     "\n<!-- gm-only -->\nsecret\n<!-- /gm-only -->\n## After\n",
                     "\n<!-- gm-only -->\nkept\n"):
            with self.subTest(body=body):
                fill = vl.name_fill(DISGUISED, note("npc", body=body))
                self.assertEqual((fill.name, fill.why), ("Count Varga", None))

    def test_empty_template_fields_still_fill(self):
        text = note("npc", name_line='name: ""\ngm_aliases: []\nunmasked_name: ""\n')
        self.assertEqual(vl.name_fill(DISGUISED, text).name, "Count Varga")


class FlushLeftTests(unittest.TestCase):
    """Fix r3-2: a block list written at column 0 is ordinary YAML."""

    def test_filled(self):
        for line in ("tags2:\n- npc\n- spy\n", "aliases:\n- Alpha\n- Beta\n"):
            with self.subTest(line=line):
                text = note("location", name_line='name: ""\n' + line)
                self.assertIsNotNone(vl.name_fill("Locations/A_B.md", text).new)
        text = note("npc", name_line="name:\n- a\n- b\ntags2:\n- x\n")
        self.assertTrue(schema_rules.nameless("Characters/NPCs/Ab.md", text))
        new = vl.with_name(text, "Ab")
        self.assertEqual(new, note("npc", name_line='name: "Ab"\ntags2:\n- x\n'))


class AnchorAnywhereTests(unittest.TestCase):
    """Fix r3-3: an anchor anywhere in the name's value refuses the edit."""

    def test_in_a_list(self):
        for line in ("name: [&a Lady Anne]\nportrait_caption: *a\n",
                     "name: {k: &a v}\n", "name:\n  - &a x\n"):
            with self.subTest(line=line):
                self.assertIsNone(vl.with_name(note("npc", name_line=line), "X"))


class AliasReaderTests(unittest.TestCase):
    """Fixes r3-4 and r3-5: a quoted `#`, and a map, read as placeTitle does."""

    def test_hash_and_map(self):
        rel = "Locations/North_Reach.md"
        for line, want in (('aliases: ["North #2", South]', "North #2"),
                           ("aliases:\n  - The Inn: Upstairs", "North Reach"),
                           ("aliases: [a: b, c]", "c")):
            with self.subTest(line=line):
                self.assertEqual(vl.fill_name(rel, place_note(line))[0], want)


class MigrationRobustTests(unittest.TestCase):
    """Fix r3-6: a note that is not UTF-8, or that the build cannot parse."""

    def test_bad_bytes_go_by_hand_and_the_rest_are_filled(self):
        bad, good = "Locations/A.md", "Locations/B.md"
        vault = make_vault(self, {good: note("location")})
        (vault / bad).write_bytes(note("location", body="\nRoy\x92s inn\n")
                                  .encode("utf-8").replace(b"\xc2\x92", b"\x92"))
        items = mv.find_entity_name(vault)
        groups = {i.group: i for i in items}
        self.assertEqual([ln.split("\t")[0] for ln in groups[PERSON].lines], [bad])
        self.assertIn("UTF-8", groups[PERSON].lines[0])
        self.assertEqual(groups[WILL].apply(None), [f'set name: "B" in {good}'])

    def test_a_note_the_build_cannot_parse_is_skipped(self):
        from unittest import mock
        broken, good = "Locations/Broken.md", "Locations/Good.md"
        vault = make_vault(self, {broken: note("location"), good: note("location")})
        answer = vc.ToolAnswer(data={"pages": [
            {"path": broken, "code": "FILE_UNPARSEABLE"}]})
        with mock.patch.object(mv, "ask_publish_tool", lambda *a, **k: answer):
            items = mv.find_entity_name(vault)
        (item,) = items
        self.assertEqual(item.group, WILL)
        self.assertEqual(item.apply(None), [f'set name: "Good" in {good}'])


LEFT_OUT_JS = r"""
const path = require('path');
const root = process.argv[1];
const src = require('fs').readFileSync(path.resolve(root, 'lib/run-sheet/notes.js'), 'utf8');
const { WORKSPACE_FOLDERS } = require(path.resolve(root, 'lib/shared-lists.js'));
const m = /const LEFT_OUT_DIRS = (\[[^\]]*\]);/.exec(src);
process.stdout.write(JSON.stringify(eval(m[1])));
"""


class LeftOutTests(unittest.TestCase):
    """Fix r3-7: the folders the run sheet never reads, at any depth."""

    def test_skipped_at_any_depth(self):
        for rel in ("Locations/_archive/Old_Mill.md", "_meta/Thing.md",
                    "Locations/_ARCHIVE/Old.md", "node_modules/x/Thing.md",
                    "Locations/_templates/T.md", "Locations/_QA/R.md",
                    "Locations/_midwife/D.md", "Locations/_inbox/I.md",
                    "Locations/.hidden/H.md"):
            with self.subTest(rel=rel):
                self.assertFalse(schema_rules.nameless(rel, note("location")))
        self.assertTrue(schema_rules.nameless("Locations/archive/Old.md",
                                              note("location")))

    @unittest.skipUnless(node_ok(), "node or the publish tool's packages are not installed")
    def test_the_same_list_as_notes_js(self):
        js = through_node(LEFT_OUT_JS, None)
        self.assertEqual(sorted(d.lower() for d in js), sorted(vl.RUN_SHEET_LEFT_OUT))


class PlainTextTests(unittest.TestCase):
    """Fix r3-8: the GM-facing words describe the per-type fill."""

    def test_plain(self):
        check = next(c for c in mv.VAULT_CHECKS if c.name == "entity-name")
        self.assertIn("first alias", check.plain)
        self.assertIn("folder", check.plain)
        self.assertIn("name it yourself", check.plain)



# --- round four (#965 review 4) --------------------------------------------

HIDDEN_REFUSED = {
    "section names him in capitals": "\n## GM Notes\nTrue identity: COUNT VARGA\n",
    "section names him": "\n## GM Notes\nThe hooded visitor is count varga.\n",
    "DM Notes (built-in list)": "\n## DM Notes\nCount Varga, really.\n",
    "callout heading is the name": "\n> [!gm]\n> ## Count Varga\n",
    "callout names him": "\n> [!GM]- Secret\n> The visitor is Count Varga.\n",
    "callout title": "\n> [!gm] Count Varga\n> x\n",
    "spoiler heading": "\n<!-- spoiler -->\n# Twist\n<!-- /spoiler -->\n",
    "gm-only names him": "\n<!-- gm-only -->\nThe visitor is Count Varga.\n<!-- /gm-only -->\n",
    "closer in a fence, then the name": ("\n<!-- gm-only -->\nx\n```\n<!-- /gm-only -->\n```\n"
                          "## Count Varga\n"),
    "spoiler never closed": "\n<!-- spoiler -->\nx\n# Who\n",
}
HIDDEN_FILLED = {
    "section ends": "\n## GM Notes\nHe drinks.\n## Overview\n### Looks\nTall.\n",
    "gm-only, no name": "\n<!-- gm-only -->\nHe drinks.\n<!-- /gm-only -->\n",
    "a public callout": "\n> [!note]\n> ## Public\n",
    "a hidden subheading not the name": "\n> [!gm]\n> ## The Truth\n",
    "a section not hidden": "\n## Secrets\nThe visitor is Count Varga.\n",
    "hidden subheadings are structure": "\n## GM Notes\n### Motivations & Secrets\nHe drinks.\n",
    "a hidden subheading in gm-only": "\n<!-- gm-only -->\n### Keeper Questions\nx\n<!-- /gm-only -->\n",
}


class HiddenTextTests(unittest.TestCase):
    """Fix r4-1: hidden text with a heading, or with the name it would write."""

    def test_refused(self):
        for why, body in HIDDEN_REFUSED.items():
            with self.subTest(why=why):
                fill = vl.name_fill(DISGUISED, note("npc", body=body))
                self.assertIsNone(fill.new)
                self.assertEqual(fill.why, "its hidden GM text may name it")

    def test_filled(self):
        for why, body in HIDDEN_FILLED.items():
            with self.subTest(why=why):
                fill = vl.name_fill(DISGUISED, note("npc", body=body))
                self.assertEqual((fill.name, fill.why), ("Count Varga", None))

    def test_the_vaults_own_sections(self):
        text = note("npc", body="\n## Secrets\nThe visitor is Count Varga.\n")
        self.assertIsNone(vl.name_fill(DISGUISED, text, ["Secrets"]).new)
        self.assertIsNotNone(vl.name_fill(DISGUISED, text, ["GM Notes"]).new)
        from unittest import mock
        vault = make_vault(self, {DISGUISED: text})
        with mock.patch.object(vl, "settings", lambda _v: vault_settings(["Secrets"])):
            (item,) = mv.find_entity_name(vault)
            (row,) = CheckTests.rows(None, vault, fix=True)
        self.assertEqual(item.group, PERSON)
        self.assertIn("its hidden GM text may name it: name it yourself (add name:)",
                      item.lines[0])
        self.assertTrue(row.startswith("ERROR"), row)
        self.assertEqual(read(vault, DISGUISED), text)


class AnchorQuotedTests(unittest.TestCase):
    """Fix r4-2: `&`, `*` or `!` anywhere in the value, quoted or not."""

    def test_refused(self):
        for line in ("name: [O'Brien, &a 'Other']\nx: *a\n",
                     'name: ["\\"", &a c]\nx: *a\n', "name: ['&']\n",
                     "name: \"\"  # set *later*\n"):
            with self.subTest(line=line):
                self.assertIsNone(vl.with_name(note("npc", name_line=line), "X"))


class MapAliasTests(unittest.TestCase):
    """Fix r4-3: an unquoted alias with `: ` anywhere is a map."""

    def test_skipped(self):
        text = place_note("aliases:\n  - Chapter 1:2: North\n  - South")
        self.assertEqual(vl.fill_name("Locations/North_Reach.md", text)[0], "South")


class NotUtf8CheckTests(unittest.TestCase):
    """Fix r4-4: the escaped-quotes pass reports a non-UTF-8 note and goes on."""

    def test_reported_and_the_rest_checked(self):
        bad, good = "Locations/A.md", "Locations/B.md"
        vault = make_vault(self, {good: note("location")})
        (vault / bad).write_bytes(note("location", body="\nRoy\x92s inn\n")
                                  .encode("utf-8").replace(b"\xc2\x92", b"\x92"))
        rows = vc.check_frontmatter(vault, None, explain=lambda: vc.ToolAnswer(),
                                    fix=True)
        self.assertTrue(any(r.startswith(f"FIXED\t{good}") for r in rows), rows)
        self.assertTrue(any(bad in r and "UTF-8" in r for r in rows), rows)


class DocsTests(unittest.TestCase):
    """Fix r4-5: --fix and --file say what frontmatter does."""

    def test_help_and_llms_page(self):
        acts = {a.dest: a.help for a in vc.build_parser()._actions}
        self.assertIn("fills a nameless entity's name:", acts["fix"])
        self.assertIn("prints as ERROR", acts["fix"])
        self.assertIn("frontmatter", acts["file"])
        page = (Path(__file__).resolve().parent.parent / "skills" / "shared"
                / "gma" / "llms" / "vault-check.md").read_text(encoding="utf-8")
        self.assertIn("fills a nameless entity's name:", page)


class R4WordingTests(unittest.TestCase):
    """Fix r4-6: the words say what is so."""

    def test_no_name_wording(self):
        for line in ("name: 1984\n", "name: [a]\n", ""):
            with self.subTest(line=line):
                (_level, said), = schema_rules.name_findings(
                    "Characters/NPCs/Bob.md", note("npc", name_line=line))
                self.assertIn("has no name the run sheet can show", said)
                self.assertNotIn("is empty", said)

    def test_a_null_disguise_field_is_no_disguise(self):
        for line in ("unmasked_name: null\n", "gm_aliases: ~\n",
                     "unmasked_name: ~\ngm_aliases: [null]\n"):
            with self.subTest(line=line):
                fill = vl.name_fill(DISGUISED, note("npc", name_line='name: ""\n' + line))
                self.assertNotIn("disguise", fill.why or "")

    def test_the_summary_does_not_overstate(self):
        check = next(c for c in mv.VAULT_CHECKS if c.name == "entity-name")
        self.assertNotIn("no longer shows", check.plain)
        self.assertIn("withheld", check.plain)



class HiddenMentionPersonsOnlyTests(unittest.TestCase):
    """The name in hidden text blocks a fill only for a person (npc,
    creature): an item or place's GM notes name it as a matter of course,
    and players.js's disguise warning is about people. A hidden `# heading`
    still blocks every type."""

    MENTION = "\n## GM Notes\nThe Beam Pistol jams on a 17.\n"

    def test_an_item_named_in_its_gm_notes_fills(self):
        fill = vl.name_fill("Items & Artifacts/Beam_Pistol.md",
                            note("item", body=self.MENTION))
        self.assertEqual((fill.name, fill.why), ("Beam Pistol", None))

    def test_a_place_named_in_its_gm_notes_fills(self):
        fill = vl.name_fill("Locations/Beam_Pistol.md",
                            note("location", body=self.MENTION))
        self.assertEqual((fill.name, fill.why), ("Beam Pistol", None))

    def test_a_creature_named_in_its_gm_notes_does_not(self):
        fill = vl.name_fill("Creatures/Beam_Pistol.md",
                            note("creature", body=self.MENTION))
        self.assertIsNone(fill.new)
        self.assertEqual(fill.why, "its hidden GM text may name it")

    def test_a_hidden_title_heading_blocks_an_item_too(self):
        fill = vl.name_fill("Items & Artifacts/Beam_Pistol.md",
                            note("item", body="\n## GM Notes\n> # The Law Machine\n"))
        self.assertIsNone(fill.new)


class RoundFiveTests(unittest.TestCase):
    """#965 review 5: the name check reads a name as words, a bracketed part
    of it on its own, an alias fill, the publisher's section headings, and
    unseen_as."""

    def refused(self, rel, text):
        fill = vl.name_fill(rel, text)
        self.assertIsNone(fill.new, fill)
        return fill.why

    def test_a_name_wrapped_linked_or_underscored(self):
        for body in ("\n## GM Notes\nThe visitor is Count\nVarga.\n",
                     "\n## GM Notes\nSee [[Count_Varga]].\n",
                     "\n## GM Notes\nCOUNT  VARGA\n"):
            with self.subTest(body=body):
                self.assertEqual(self.refused(DISGUISED, note("npc", body=body)),
                                 "its hidden GM text may name it")

    def test_a_name_inside_a_longer_word_is_not_it(self):
        fill = vl.name_fill("Characters/NPCs/Ann.md",
                            note("npc", body="\n## GM Notes\nThe Annual fair.\n"))
        self.assertEqual(fill.name, "Ann")

    def test_the_bracketed_part_of_a_file_name(self):
        rel = "Characters/NPCs/Ferryman_(Count_Varga).md"
        self.refused(rel, note("npc", body=(
            "\n<!-- gm-only -->\n## Who\nHe is Count Varga.\n"
            "<!-- /gm-only -->\n")))
        fill = vl.name_fill("Characters/NPCs/Ferryman.md", note("npc", body=(
            "\n<!-- gm-only -->\n## Who\nHe is Count Varga.\n"
            "<!-- /gm-only -->\n")))
        self.assertEqual(fill.name, "Ferryman")

    def test_a_place_s_secret_alias(self):
        text = note("location", name_line='name: ""\naliases: [The Black Archive]\n',
                    body="\n## GM Notes\nThe cabal meets in the Black Archive.\n")
        self.refused("Locations/Old_Pump_House.md", text)

    def test_a_place_named_by_its_file_still_fills(self):
        text = note("location", body="\n## GM Notes\nThe Old Pump House floods.\n")
        self.assertEqual(vl.name_fill("Locations/Old_Pump_House.md", text).name,
                         "Old Pump House")

    def test_a_section_heading_with_an_anchor_or_emphasis(self):
        for head in ("## GM Notes {#gm}", "## **GM Notes**:", "## GM Notes ##"):
            with self.subTest(head=head):
                self.refused(DISGUISED, note("npc", body=f"\n{head}\nIt is Count Varga.\n"))

    def test_unseen_as_is_a_disguise(self):
        text = note("npc", name_line='name: ""\nunseen_as: "the hooded visitor"\n')
        self.assertEqual(self.refused(DISGUISED, text), vl.DISGUISE)
        empty = note("npc", name_line='name: ""\nunseen_as: ""\n')
        self.assertIsNotNone(vl.name_fill(DISGUISED, empty).new)



class HiddenMentionAlwaysRefusesTests(unittest.TestCase):
    """#965 review 6: a name in hidden text refuses even when the players'
    text uses it too. Subtracting hidden parts to find the players' text
    let any text the publisher hides but this reader doesn't know (a %%
    comment, an HTML comment, a link target, an embed's file name) count
    as public and un-refuse the note."""

    HIDDEN = "\n## GM Notes\nHe is Count Varga.\n"

    def test_refused_whatever_else_the_note_says(self):
        for shown in ("Count Varga keeps the ferry.\n",
                      "%% Count Varga is the real name %%\n",
                      "<!-- Count Varga -->\n",
                      "![[Count Varga.png]]\n",
                      "[[Count_Varga|the visitor]] waits.\n"):
            with self.subTest(shown=shown):
                fill = vl.name_fill(DISGUISED, note("npc", body="\n" + shown + self.HIDDEN))
                self.assertIsNone(fill.new)
                self.assertEqual(fill.why, "its hidden GM text may name it")

    def test_a_place_nickname_in_its_gm_notes_refuses(self):
        text = note("location", name_line='name: ""\naliases: [The Royale]\n',
                    body=("\nGuests call it The Royale.\n\n## GM Notes\n"
                          "The Royale's manager is a fence.\n"))
        self.assertIsNone(vl.name_fill("Locations/Royale_Hotel.md", text).new)


# --- CodeRabbit on #970 ------------------------------------------------------

def vault_settings(sections, origin="vault"):
    """A vault's settings as vaultlib.settings gives them, with only the
    hidden sections set."""
    return vl.Settings(values={vl.HIDDEN_SECTIONS_SETTING: sections},
                       origins={vl.HIDDEN_SECTIONS_SETTING: origin},
                       faults=[], has_site_block=True)


class FixWriteTests(unittest.TestCase):
    """CR 1, 2 and 4: how vault-check --fix writes the name."""

    def test_the_write_is_atomic(self):
        from unittest import mock
        vault = make_vault(self, {ROY: note("document")})

        def fails(_path, _text):
            raise mv.StepFailed("disk full")
        with mock.patch.object(vc, "write_text_atomic", fails):
            rows = CheckTests.rows(None, vault, fix=True)
        self.assertEqual(read(vault, ROY), note("document"))
        self.assertTrue(rows and rows[0].startswith("ERROR"), rows)
        self.assertIn("disk full", rows[0])

    def test_a_note_changed_during_the_check_is_not_written(self):
        from unittest import mock
        vault = make_vault(self, {ROY: note("document")})
        real = vl.name_fill
        edited = note("document", body="\nThe GM was typing.\n")

        def meanwhile(*args, **kwargs):
            (vault / ROY).write_text(edited, encoding="utf-8")
            return real(*args, **kwargs)
        with mock.patch.object(vl, "name_fill", meanwhile):
            rows = CheckTests.rows(None, vault, fix=True)
        self.assertEqual(read(vault, ROY), edited)
        self.assertTrue(rows[0].startswith("ERROR"), rows)
        self.assertIn("changed during the check", rows[0])

    def test_the_rest_of_the_checks_read_the_named_note(self):
        from unittest import mock
        vault = make_vault(self, {ROY: note("document")})
        seen = []
        real = vc.frontmatter_findings

        def spy(fm, *args, **kwargs):
            seen.append(fm.get("name"))
            return real(fm, *args, **kwargs)
        with mock.patch.object(vc, "frontmatter_findings", spy):
            CheckTests.rows(None, vault, fix=True)
        self.assertEqual(seen, ["Roy's Register"])


class EmptyFileListTests(unittest.TestCase):
    """CR 3: an empty --file list selects nothing."""

    def test_nothing_is_checked_or_written(self):
        vault = make_vault(self, {ROY: note("document")})
        rows = vc.check_frontmatter(vault, None, explain=lambda: vc.ToolAnswer(),
                                    fix=True, files=[])
        self.assertEqual(rows, [])
        self.assertEqual(read(vault, ROY), note("document"))


class NfcTests(unittest.TestCase):
    """CR 5: a name in hidden text matches across Unicode forms."""

    def test_both_forms(self):
        import unicodedata
        for rel_form, text_form in (("NFC", "NFD"), ("NFD", "NFC")):
            with self.subTest(rel=rel_form, text=text_form):
                rel = unicodedata.normalize(rel_form, "Characters/NPCs/José_Ruiz.md")
                body = unicodedata.normalize(
                    text_form, "\n## GM Notes\nJosé Ruiz is the Count.\n")
                fill = vl.name_fill(rel, note("npc", body=body))
                self.assertEqual(fill.why, "its hidden GM text may name it")

    def test_word_boundaries_kept(self):
        fill = vl.name_fill("Characters/NPCs/Ann.md",
                            note("npc", body="\n## GM Notes\nThe Annual fair.\n"))
        self.assertEqual(fill.name, "Ann")


class MarkerKindsTests(unittest.TestCase):
    """CR 6: a spoiler closer does not end a gm-only block."""

    def test_spoiler_closer_inside_gm_only(self):
        body = ("\n<!-- gm-only -->\nx\n<!-- /spoiler -->\n"
                "The visitor is Count Varga.\n<!-- /gm-only -->\n")
        fill = vl.name_fill(DISGUISED, note("npc", body=body))
        self.assertEqual(fill.why, "its hidden GM text may name it")

    def test_a_closed_block_still_ends(self):
        body = ("\n<!-- gm-only -->\nx\n<!-- /gm-only -->\n"
                "The visitor is Count Varga.\n")
        self.assertEqual(vl.name_fill(DISGUISED, note("npc", body=body)).name,
                         "Count Varga")


class UnreadSectionsTests(unittest.TestCase):
    """CR 7: hidden sections the vault sets but that cannot be read."""

    def test_refused_when_the_vaults_list_cannot_be_read(self):
        from unittest import mock
        text = note("npc")
        vault = make_vault(self, {DISGUISED: text})
        with mock.patch.object(vl, "settings",
                               lambda _v: vault_settings(["GM Notes"], "fault")):
            self.assertIsNone(vl.hidden_sections(vault))
            (item,) = mv.find_entity_name(vault)
            (row,) = CheckTests.rows(None, vault, fix=True)
        self.assertEqual(item.group, PERSON)
        self.assertIn("hidden sections could not be read", item.lines[0])
        self.assertTrue(row.startswith("ERROR"), row)
        self.assertIn("hidden sections could not be read", row)
        self.assertEqual(read(vault, DISGUISED), text)

    def test_unreadable_settings_that_name_the_list(self):
        from unittest import mock

        def broken(_v):
            raise vl.SettingsUnavailable("no tool")
        vault = make_vault(self, {
            DISGUISED: note("npc"),
            "_meta/vault-config.yaml": "player_site:\n  hide:\n    sections: [Secrets]\n"})
        with mock.patch.object(vl, "settings", broken):
            self.assertIsNone(vl.hidden_sections(vault))
        (vault / "_meta/vault-config.yaml").write_text("vault:\n  system: coc\n",
                                                       encoding="utf-8")
        with mock.patch.object(vl, "settings", broken):
            self.assertEqual(vl.hidden_sections(vault), vl.builtin_hidden_sections())


class ValidateSchemaSectionsTests(unittest.TestCase):
    """CR 8: validate_schema reads the vault's hidden sections."""

    def test_with_and_without_a_vault(self):
        from unittest import mock
        text = note("npc", body="\n## Secrets\nThe visitor is Count Varga.\n")
        vault = make_vault(self, {DISGUISED: text})
        alone = validate_schema.validate_file(vault / DISGUISED, text)
        self.assertTrue(any("--fix sets" in m for m in alone), alone)
        with mock.patch.object(vl, "settings", lambda _v: vault_settings(["Secrets"])):
            within = validate_schema.validate_file(vault / DISGUISED, text, vault)
        self.assertTrue(any("hidden GM text may name it" in m for m in within), within)
        self.assertFalse(any("--fix sets" in m for m in within), within)


class MainGuardTests(unittest.TestCase):
    """CR 9: `python tests/test_entity_name.py` runs every test class."""

    def test_the_guard_is_last(self):
        import ast
        tree = ast.parse(Path(__file__).read_text(encoding="utf-8"))
        last = tree.body[-1]
        self.assertIsInstance(last, ast.If)
        self.assertIn("__main__", ast.unparse(last.test))
        guards = [n for n in tree.body if isinstance(n, ast.If)
                  and "__name__" in ast.unparse(n.test)]
        self.assertEqual(len(guards), 1)



# --- review of the CodeRabbit commit (r7) -----------------------------------

class CrossedBlocksTests(unittest.TestCase):
    """r7-1: gm-only and spoiler blocks that cross refuse the fill."""

    def test_either_order(self):
        for body in (
                "\n<!-- gm-only -->\na\n<!-- spoiler -->\nb\n<!-- /gm-only -->\nc\n<!-- /spoiler -->\n",
                "\n<!-- spoiler -->\na\n<!-- gm-only -->\nb\n<!-- /spoiler -->\nc\n<!-- /gm-only -->\n"):
            with self.subTest(body=body):
                fill = vl.name_fill("Items & Artifacts/Old_Key.md", note("item", body=body))
                self.assertIsNone(fill.new)
                self.assertIn("cross", fill.why)

    def test_nested_still_fills(self):
        body = "\n<!-- gm-only -->\na\n<!-- spoiler -->\nb\n<!-- /spoiler -->\nc\n<!-- /gm-only -->\n"
        self.assertEqual(vl.name_fill("Items & Artifacts/Old_Key.md",
                                      note("item", body=body)).name, "Old Key")


class MarkerSpaceTests(unittest.TestCase):
    """r7-2: the publisher's marker reading, its spaces included."""

    def test_a_bom_inside_the_marker(self):
        body = "\n<!--\ufeffgm-only\ufeff-->\nThe visitor is Count Varga.\n<!-- /gm-only -->\n"
        self.assertEqual(vl.name_fill(DISGUISED, note("npc", body=body)).why,
                         "its hidden GM text may name it")

    def test_one_source(self):
        self.assertIs(vl._HIDDEN_MARKER_RE, vl._ANY_MARKER_RE)


class SettingsFileWordTests(unittest.TestCase):
    """r7-3: a settings file that says `sections` anywhere, when unread."""

    def test_any_mention(self):
        from unittest import mock

        def broken(_v):
            raise vl.SettingsUnavailable("no tool")
        for written in ("player_site:\n  hide: {sections: [Secrets]}\n",
                        "player_site:\n  hide:\n    \"sections\": [Secrets]\n",
                        "# hidden sections: see below\nvault:\n  system: coc\n"):
            with self.subTest(written=written):
                vault = make_vault(self, {"_meta/vault-config.yaml": written})
                with mock.patch.object(vl, "settings", broken):
                    self.assertIsNone(vl.hidden_sections(vault))


class SetextTests(unittest.TestCase):
    """r7-4: a setext heading titled as a hidden section refuses."""

    def test_refused(self):
        for body in ("\nGM Notes\n========\nHe drinks.\n",
                     "\nIntro.\n\n**GM Notes**\n---\nHe drinks.\n"):
            with self.subTest(body=body):
                fill = vl.name_fill(DISGUISED, note("npc", body=body))
                self.assertEqual(fill.why, "its hidden GM text may name it")

    def test_not_refused(self):
        # A short-underlined "GM Notes" now refuses, as the publisher's
        # looseHeading withholds it; a fenced one refuses too, more strictly
        # than the publisher (LooseSetextTests).
        for body in ("\nOverview\n========\nHe drinks.\n",):
            with self.subTest(body=body):
                self.assertEqual(vl.name_fill(DISGUISED, note("npc", body=body)).name,
                                 "Count Varga")


class EscapedFixWriteTests(unittest.TestCase):
    """r7-5: the escaped-quote fix writes atomically, and not over a change."""

    ESCAPED = 'voice: \\"\\"\n'

    def test_atomic(self):
        from unittest import mock
        text = note("document", name_line='name: "Roy"\n' + self.ESCAPED)
        vault = make_vault(self, {ROY: text})

        def fails(_path, _text):
            raise mv.StepFailed("disk full")
        with mock.patch.object(vc, "write_text_atomic", fails):
            rows = vc._escaped_empty_rows(vault, ROY, True)
        self.assertEqual(read(vault, ROY), text)
        self.assertTrue(rows[0].startswith("ERROR") and "disk full" in rows[0], rows)

    def test_changed_during_the_check(self):
        from unittest import mock
        text = note("document", name_line='name: "Roy"\n' + self.ESCAPED)
        edited = text + "More.\n"
        vault = make_vault(self, {ROY: text})
        real = vl.escaped_empty_keys

        def meanwhile(*args, **kwargs):
            (vault / ROY).write_text(edited, encoding="utf-8")
            return real(*args, **kwargs)
        with mock.patch.object(vl, "escaped_empty_keys", meanwhile):
            rows = vc._escaped_empty_rows(vault, ROY, True)
        self.assertEqual(read(vault, ROY), edited)
        self.assertTrue(rows[0].startswith("ERROR"), rows)
        self.assertIn("changed during the check", rows[0])



class LooseSetextTests(unittest.TestCase):
    """#970 review 8: a setext heading refuses the fill at least as loosely
    as the publisher's looseHeading starts a withheld section; the list and
    unclosed-fence cases are stricter than the publisher, on purpose."""

    def test_refused(self):
        for why, body in {
            "short = underline": "\nGM Notes\n==\nHe is Count Varga.\n",
            "short - underline": "\nGM Notes\n--\nHe is Count Varga.\n",
            "an unclosed fence above": "\n```\nx\nGM Notes\n---\nHe is Count Varga.\n",
            "in a blockquote": "\n> GM Notes\n> ---\n> He is Count Varga.\n",
            "in a list": "\n- GM Notes\n---\nHe is Count Varga.\n",
        }.items():
            with self.subTest(why=why):
                self.assertIsNone(vl.name_fill(DISGUISED, note("npc", body=body)).new)

    def test_a_hidden_title_that_starts_like_a_list(self):
        text = note("npc", body="\n1. GM Notes\n===\nHe is Count Varga.\n")
        self.assertIsNone(vl.name_fill(DISGUISED, text, ["1. GM Notes"]).new)

    def test_an_ordinary_setext_title_fills(self):
        fill = vl.name_fill(DISGUISED, note("npc", body="\nLooks\n--\nTall.\n"))
        self.assertEqual(fill.name, "Count Varga")

# --- #981: a heading the player site withholds ------------------------------

STUB = ("---\nname: \"\"\ntype: npc\npublish: stub\n"
        "publish_include_sections: [Public]\n---\n"
        "# Count Varga\n\n## Public\nA ferryman.\n")
HIDDEN = note("npc", body="\n# Count Varga\nThe ferryman is the count.\n")
ALIASED = note("npc", name_line='name: ""\ngm_aliases: [Count Varga]\n',
               body="\n# [[Ferryman|Count Varga]]\n")
FERRY = "Characters/NPCs/Ferryman.md"
HIDE_COUNT = "player_site:\n  hide:\n    sections: [Count Varga]\n"


@unittest.skipUnless(_sh.which("node") and (PUBLISH / "node_modules").is_dir(),
                     "node or the publish tool's packages are not installed")
class WithheldHeadingTests(unittest.TestCase):
    """#981: the heading's name is what the player site publishes: a stub
    page's cut, the vault's hidden sections, the gm_aliases rewrite."""

    def test_a_stub_page_cut(self):
        self.assertEqual(vl.first_h1(STUB), "")
        kept = STUB.replace("[Public]", "[Count Varga]")
        self.assertEqual(vl.first_h1(kept), "Count Varga")

    def test_a_hidden_section(self):
        vault = make_vault(self, {FERRY: HIDDEN,
                                  "_meta/vault-config.yaml": HIDE_COUNT})
        self.assertEqual(vl.first_h1(HIDDEN, vault=vault, rel=FERRY), "")
        # the reverse: a vault that hides nothing by that name
        plain = make_vault(self, {FERRY: HIDDEN})
        self.assertEqual(vl.first_h1(HIDDEN, vault=plain, rel=FERRY),
                         "Count Varga")

    def test_a_secret_label(self):
        self.assertEqual(vl.first_h1(ALIASED, rel=FERRY), "Ferryman")
        public = ALIASED.replace("|Count Varga]]", "|The Old Ferryman]]")
        self.assertEqual(vl.first_h1(public, rel=FERRY), "The Old Ferryman")
        # a label another note of the vault keeps secret
        other = note("npc", body="\n# [[Ferryman|Count Varga]]\n")
        vault = make_vault(self, {FERRY: ALIASED,
                                  "Characters/NPCs/Other.md": other})
        self.assertEqual(vl.first_h1(other, vault=vault,
                                     rel="Characters/NPCs/Other.md"), "Ferryman")

    def test_review_shapes(self):
        # #981 review: a plain secret heading, an anchored link, a
        # withheld word are no name; the rewrite comes before the cut.
        plain = note("npc", name_line='name: ""\ngm_aliases: [Count Varga]\n',
                     body="\n# **Count Varga**\n")
        self.assertEqual(vl.first_h1(plain, rel=FERRY), "")
        unmasked = note("npc", name_line='name: ""\nunmasked_name: Count Varga\n',
                        body="\n# Count Varga\n")
        self.assertEqual(vl.first_h1(unmasked, rel=FERRY), "")
        anchored = note("npc", name_line='name: ""\ngm_aliases: [Count Varga]\n',
                        body="\n# [[Ferryman#Count Varga|Count Varga]]\n")
        self.assertEqual(vl.first_h1(anchored, rel=FERRY), "Ferryman")
        lodge = "---\ntype: npc\nwithheld: true\n---\n"
        linked = note("npc", body="\n# [[Lodge]]\n")
        vault = make_vault(self, {"Characters/NPCs/Lodge.md": lodge,
                                  "Characters/NPCs/Other.md": linked})
        self.assertEqual(vl.first_h1(linked, vault=vault,
                                     rel="Characters/NPCs/Other.md"), "")
        aliased = note("npc", body="\n# [[Count Varga]]\nA ferryman.\n")
        for hide, want in (("Ferryman", ""), ("Count Varga", "Ferryman")):
            with self.subTest(hide=hide):
                vault = make_vault(self, {
                    FERRY: ALIASED, "Characters/NPCs/Other.md": aliased,
                    "_meta/vault-config.yaml":
                        f"player_site:\n  hide:\n    sections: [{hide}]\n"})
                self.assertEqual(vl.first_h1(aliased, vault=vault,
                                             rel="Characters/NPCs/Other.md"), want)

    def test_round_two_shapes(self):
        # #981 round 2: a secret inside a longer heading, on word
        # boundaries; a note's own name another note unmasks to is its own.
        for body, alias in (("# Count Varga, the Ferryman", "Count Varga"),
                            ("# The Ferryman (Count Varga)", "Count Varga"),
                            ("# Count_Varga", "Count Varga"),
                            ("# Count Varga", "Varga")):
            with self.subTest(body=body):
                text = note("npc", name_line=f'name: ""\ngm_aliases: [{alias}]\n',
                            body=f"\n{body}\n")
                self.assertEqual(vl.first_h1(text, rel=FERRY), "")
        vargas = note("npc", name_line='name: ""\ngm_aliases: [Varga]\n',
                      body="\n# The Vargas Ferryman\n")
        self.assertEqual(vl.first_h1(vargas, rel=FERRY), "The Vargas Ferryman")
        rook = "Characters/NPCs/Captain Rook.md"
        rook_text = note("npc", body="\n# Captain Rook\n")
        vault = make_vault(self, {
            rook: rook_text, "Characters/NPCs/Disguise.md": note(
                "npc", name_line='name: ""\nunmasked_name: "[[Captain Rook]]"\n',
                body="\n# The Masked Man\n")})
        self.assertEqual(vl.first_h1(rook_text, vault=vault, rel=rook),
                         "Captain Rook")

    def test_hide_settings_the_reader_refuses(self):
        text = note("npc", body="\n# Old Tom\n")
        vault = make_vault(self, {
            "Characters/NPCs/Tom.md": text, "_meta/vault-config.yaml":
                "player_site:\n  hide:\n    sections: [Ferry, {a: 1}]\n"})
        self.assertEqual(vl.first_h1(text, vault=vault), "")
        plain = make_vault(self, {"Characters/NPCs/Tom.md": text})
        self.assertEqual(vl.first_h1(text, vault=plain), "Old Tom")

    def test_never_nameless_and_never_filled(self):
        # The GM wrote a heading: it is a name kept from the players, as a
        # gm-only one is (#975). The note is not filled from its file.
        notes = {FERRY: STUB, "Characters/NPCs/Hidden.md": HIDDEN,
                 "Characters/NPCs/Aliased.md": ALIASED,
                 "_meta/vault-config.yaml": HIDE_COUNT}
        for rel in (FERRY, "Characters/NPCs/Hidden.md",
                    "Characters/NPCs/Aliased.md"):
            with self.subTest(rel=rel):
                self.assertFalse(schema_rules.nameless(rel, notes[rel]))
        vault = make_vault(self, notes)
        self.assertEqual(CheckTests.rows(None, vault, fix=True), [])
        for rel in (FERRY, "Characters/NPCs/Hidden.md",
                    "Characters/NPCs/Aliased.md"):
            self.assertEqual(read(vault, rel), notes[rel])


if __name__ == "__main__":
    unittest.main()
