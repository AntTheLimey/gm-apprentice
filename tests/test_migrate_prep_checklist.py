"""Update step `prep-checklist` (#1008): a Wrap-Up's `### Keeper Checklist`
heading becomes `### Prep Checklist`. Only that heading line, only in
Wrap-Up notes; the items under it, and the line endings, stay."""
import shutil
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent
                       / "skills" / "shared" / "scripts"))

import migrate_vault as mv  # noqa: E402
from migrate_core import WILL  # noqa: E402

WRAP = "Chapters/Chapter 1/Sessions/Chapter_01_Session_07_Wrap_Up.md"
ITEMS = ("- [ ] Write the harbour scene\n- [x] Decide on the ledger\n"
         "- ~~Handout: the map~~\n")


def wrap(heading="### Keeper Checklist", kind="session_wrap", eol="\n",
         tail="\n## Handoff\n\nThe Keeper Checklist is below.\n"):
    text = (f"---\ntype: {kind}\n---\n# Session 7\n\n## GM Notes\n\n"
            f"{heading}\n\n{ITEMS}{tail}")
    return text.replace("\n", eol)


def make_vault(case, notes):
    vault = Path(tempfile.mkdtemp(prefix="mig-prepcl-"))
    case.addCleanup(shutil.rmtree, vault, ignore_errors=True)
    for rel, text in notes.items():
        path = vault / rel
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(text.encode("utf-8"))
    return vault


def read(vault, rel=WRAP):
    return (vault / rel).read_bytes().decode("utf-8")


class PrepChecklistTests(unittest.TestCase):
    def test_the_check_is_declared(self):
        check = next(c for c in mv.VAULT_CHECKS if c.name == "prep-checklist")
        self.assertEqual((check.band, check.kind), (3, "bookkeeping"))

    def test_a_legacy_wrapup_heading_is_renamed_and_items_kept(self):
        v = make_vault(self, {WRAP: wrap()})
        (item,) = mv.find_prep_checklist(v)
        self.assertEqual((item.id, item.group), ("prep-checklist", WILL))
        item.apply(None)
        self.assertEqual(read(v), wrap("### Prep Checklist"))

    def test_a_second_run_changes_nothing(self):
        v = make_vault(self, {WRAP: wrap()})
        mv.find_prep_checklist(v)[0].apply(None)
        after = read(v)
        self.assertEqual(mv.find_prep_checklist(v), [])
        self.assertEqual(read(v), after)

    def test_case_and_trailing_spaces_match_and_crlf_is_kept(self):
        v = make_vault(self, {WRAP: wrap("### keeper CHECKLIST  ", eol="\r\n")})
        mv.find_prep_checklist(v)[0].apply(None)
        self.assertEqual(read(v), wrap("### Prep Checklist  ", eol="\r\n"))

    def test_a_note_that_is_not_a_wrapup_is_untouched(self):
        rel = "Notes/Scene.md"
        v = make_vault(self, {rel: wrap(kind="scene")})
        self.assertEqual(mv.find_prep_checklist(v), [])
        self.assertEqual(read(v, rel), wrap(kind="scene"))

    def test_every_heading_level_is_renamed(self):
        for hashes in ("#", "##", "####", "######"):
            v = make_vault(self, {WRAP: wrap(f"{hashes} Keeper Checklist")})
            mv.find_prep_checklist(v)[0].apply(None)
            self.assertEqual(read(v), wrap(f"{hashes} Prep Checklist"), hashes)

    def test_every_heading_the_old_readers_took_is_renamed(self):
        for before, after in (("### **Keeper Checklist**", "### **Prep Checklist**"),
                              ("### Keeper Checklist (Session 3)", "### Prep Checklist (Session 3)"),
                              ("### Keeper Checklist items", "### Prep Checklist items"),
                              ("### _Keeper_ Checklist:", "### _Prep_ Checklist:")):
            v = make_vault(self, {WRAP: wrap(before)})
            mv.find_prep_checklist(v)[0].apply(None)
            self.assertEqual(read(v), wrap(after), before)

    def test_body_text_and_other_headings_are_left_alone(self):
        for line in ("Keeper Checklist", "####### Keeper Checklist", "### The Keeper Checklist",
                     "### Keeper notes"):
            v = make_vault(self, {WRAP: wrap(line)})
            self.assertEqual(mv.find_prep_checklist(v), [], line)
            self.assertEqual(read(v), wrap(line))

    def test_a_heading_inside_a_code_fence_is_left_alone(self):
        text = wrap("```\n### Keeper Checklist\n```")
        v = make_vault(self, {WRAP: text})
        self.assertEqual(mv.find_prep_checklist(v), [])




SETTINGS = "_meta/vault-config.yaml"


def owned_list(*sections):
    entries = ", ".join(f'"{s}"' for s in sections)
    return f"player_site:\n  hide:\n    sections: [{entries}]\n"


class OwnedHideList(unittest.TestCase):
    """A hidden sections list of the vault's own that names the old heading
    gets the new one first, so a checklist outside a hidden section never
    publishes after the rename (PRENTICE review, 1.14.1)."""

    def hidden(self, vault, name="player_site.hide.sections"):
        value, origin = mv.settings_written(vault, name)
        self.assertEqual(origin, "file")
        return [str(v) for v in value]

    def test_an_owned_list_naming_the_old_heading_gets_the_new_one(self):
        loose = wrap().replace("## GM Notes\n\n", "")
        v = make_vault(self, {WRAP: loose,
                              SETTINGS: owned_list("GM Notes", "Keeper Checklist")})
        [item] = mv.find_prep_checklist(v)
        self.assertTrue(any("player_site.hide.sections" in line for line in item.lines), item.lines)
        item.apply(None)
        self.assertEqual(self.hidden(v), ["GM Notes", "Keeper Checklist", "Prep Checklist"])
        self.assertIn("### Prep Checklist", read(v))
        self.assertEqual(mv.find_prep_checklist(v), [])

    def test_with_no_wrapups_yet_the_list_still_gets_it(self):
        v = make_vault(self, {SETTINGS: owned_list("keeper checklist")})
        [item] = mv.find_prep_checklist(v)
        item.apply(None)
        self.assertEqual(self.hidden(v), ["keeper checklist", "Prep Checklist"])

    def test_a_list_without_the_old_heading_is_left_alone(self):
        v = make_vault(self, {WRAP: wrap(), SETTINGS: owned_list("GM Notes")})
        [item] = mv.find_prep_checklist(v)
        item.apply(None)
        self.assertEqual(self.hidden(v), ["GM Notes"])

    def test_a_failed_list_write_renames_no_heading(self):
        v = make_vault(self, {WRAP: wrap(), SETTINGS: owned_list("Keeper Checklist")})
        [item] = mv.find_prep_checklist(v)
        real = mv.settings_add

        def refuse(*_a, **_k):
            raise mv.SettingsUnavailable("refused")
        mv.settings_add = refuse
        self.addCleanup(setattr, mv, "settings_add", real)
        with self.assertRaises(mv.StepFailed):
            item.apply(None)
        self.assertEqual(read(v), wrap())


class UnreadableSettings(unittest.TestCase):
    def test_an_unreadable_list_holds_the_stamp_so_the_step_runs_again(self):
        v = make_vault(self, {WRAP: wrap()})
        real = mv.settings_written

        def fail(*_a, **_k):
            raise mv.SettingsUnavailable("down")
        mv.settings_written = fail
        self.addCleanup(setattr, mv, "settings_written", real)
        [item] = mv.find_prep_checklist(v)
        self.assertTrue(item.holds_stamp)
        self.assertEqual(read(v), wrap())


if __name__ == "__main__":
    unittest.main()
