"""migrate_vault.py: the checks that read and write vault files alone."""

import json
import os
import shutil
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

SCRIPTS = Path(__file__).resolve().parent.parent / "skills" / "shared" / "scripts"
sys.path.insert(0, str(SCRIPTS))

import migrate_vault as mv  # noqa: E402
import schema_rules  # noqa: E402
from layouts import on_layout  # noqa: E402
import vault_scaffold as vs  # noqa: E402
from migrate_core import CHOICE, PERSON, WILL, StepFailed  # noqa: E402

sys.path.insert(0, str(SCRIPTS.parent.parent.parent / "scripts"))
import template_history as th  # noqa: E402
from migrate import FLOOR  # noqa: E402
from vaultlib import extract_frontmatter, parse_version  # noqa: E402
from layouts import write_config  # noqa: E402
sys.path.insert(0, str(Path(__file__).resolve().parent))
from migrate_helpers import NEEDS_NODE  # noqa: E402

SHARED = SCRIPTS.parent


def make_vault(case, system="coc-7e"):
    vault = Path(tempfile.mkdtemp(prefix="migv-"))
    case.addCleanup(shutil.rmtree, vault, ignore_errors=True)
    (vault / "_meta").mkdir()
    publish = f"publish:\n  system: {system}\n" if system else ""
    write_config(vault, f'---\ngm_apprentice_version: "1.10.12"\n{publish}---\n')
    return vault


def by_id(items):
    return {item.id: item for item in items}


def whole_vault(case, system="coc-7e"):
    """A vault with its full skeleton, at the plugin's version."""
    vault = Path(tempfile.mkdtemp(prefix="migv-")) / "V"
    case.addCleanup(shutil.rmtree, vault.parent, ignore_errors=True)
    vs.build(vault, vs.missing(vault, system, campaign="V",
                               version=vs.plugin_version()[0]))
    return vault


class TimelinePageTests(unittest.TestCase):
    def test_a_vault_with_no_timeline_is_given_one(self):
        vault = whole_vault(self)
        (vault / "_Campaign" / "Timeline.md").unlink()
        self.assertEqual(mv.find_skeleton(vault), [])
        items = mv.find_timeline_page(vault)
        self.assertEqual([i.id for i in items], ["timeline-page"])
        self.assertEqual(items[0].group, WILL)
        items[0].apply(None)
        text = (vault / "_Campaign" / "Timeline.md").read_text(encoding="utf-8")
        self.assertIn("type: timeline", text)
        self.assertEqual(mv.find_timeline_page(vault), [])

    def test_a_timeline_under_another_name_counts(self):
        vault = whole_vault(self)
        (vault / "_Campaign" / "Timeline.md").rename(vault / "When.md")
        self.assertEqual(mv.find_timeline_page(vault), [])

    def test_no_other_page_is_added(self):
        vault = whole_vault(self)
        for rel in ("_Campaign/Timeline.md",
                    "_World/world-index.md", "_World/_flags.md"):
            (vault / rel).unlink()
        self.assertEqual(mv.find_skeleton(vault), [])
        items = mv.find_timeline_page(vault)
        self.assertEqual(items[0].lines,
                         ["create _Campaign/Timeline.md (empty, for session "
                          "timeline entries)"])

    def test_it_waits_for_the_site_tool(self):
        check = next(c for c in mv.VAULT_CHECKS if c.name == "timeline-page")
        self.assertIsNone(check.release)
        self.assertTrue(check.asks_site)
        self.assertEqual(check.band, 4)


class SkeletonTests(unittest.TestCase):
    def test_a_whole_vault_is_offered_nothing(self):
        self.assertEqual(mv.find_skeleton(whole_vault(self)), [])

    def test_gaps_are_offered_as_one_automatic_step(self):
        vault = whole_vault(self)
        (vault / "Heritages").rmdir()
        (vault / "_Campaign" / "Timeline.md").unlink()
        items = mv.find_skeleton(vault)
        self.assertEqual([i.id for i in items], ["skeleton"])
        self.assertEqual(items[0].group, WILL)
        self.assertEqual(items[0].lines, ["create Heritages/"])
        self.assertEqual(items[0].apply(None), ["created Heritages/"])
        self.assertTrue((vault / "Heritages").is_dir())
        self.assertFalse((vault / "_Campaign" / "Timeline.md").exists())
        self.assertEqual(mv.find_skeleton(vault), [])

    def test_a_page_that_can_publish_is_never_added(self):
        vault = whole_vault(self)
        for rel in ("_World/world-index.md", "_World/_flags.md",
                    "_Campaign/Timeline.md"):
            (vault / rel).unlink()
        self.assertEqual(mv.find_skeleton(vault), [])

    def test_a_failed_build_stops_the_run(self):
        vault = whole_vault(self)
        (vault / "_meta" / "entity-types.md").unlink()
        (vault / "Heritages").rmdir()
        items = mv.find_skeleton(vault)
        with mock.patch.object(vs, "write_text_atomic",
                               side_effect=OSError("disk full")):
            with self.assertRaisesRegex(StepFailed, "disk full"):
                items[0].apply(None)
        self.assertFalse((vault / "Heritages").exists())
        self.assertFalse((vault / "_meta" / "entity-types.md").exists())

    def test_templates_are_left_to_the_templates_check(self):
        vault = whole_vault(self)
        (vault / "_Templates" / "_Template_NPC.md").unlink()
        self.assertEqual(mv.find_skeleton(vault), [])
        self.assertIn("template:_Template_NPC.md",
                      by_id(mv.find_templates(vault)))

    def test_an_existing_schema_file_is_never_touched(self):
        vault = whole_vault(self)
        path = vault / "_meta" / "relationship-types.md"
        path.write_text("my subset\n", encoding="utf-8")
        self.assertEqual(mv.find_skeleton(vault), [])
        self.assertEqual(path.read_text(encoding="utf-8"), "my subset\n")

    def test_a_missing_schema_file_is_recreated_from_the_seed(self):
        vault = whole_vault(self)
        (vault / "_meta" / "entity-types.md").unlink()
        (vault / "_meta" / "relationship-types.md").unlink()
        items = mv.find_skeleton(vault)
        self.assertEqual(sorted(items[0].lines),
                         ["create _meta/entity-types.md",
                          "create _meta/relationship-types.md"])
        items[0].apply(None)
        self.assertIn("## Type-Specific Fields",
                      (vault / "_meta" / "entity-types.md").read_text(
                          encoding="utf-8"))
        rel = (vault / "_meta" / "relationship-types.md").read_text(
            encoding="utf-8")
        self.assertIn("cloned_from", rel)
        self.assertEqual(mv.find_skeleton(vault), [])

    def test_a_renamed_folder_is_not_offered(self):
        vault = whole_vault(self)
        (vault / "Characters" / "NPCs").rmdir()
        (vault / "NPCs").mkdir()
        (vault / "NPCs" / "Ada.md").write_text("---\ntype: npc\n---\n",
                                               encoding="utf-8")
        self.assertEqual(mv.find_skeleton(vault), [])

    def test_something_in_the_way_stops_the_run(self):
        vault = whole_vault(self)
        (vault / "Clues").rmdir()
        (vault / "Clues").write_text("x", encoding="utf-8")
        with self.assertRaises(StepFailed):
            mv.find_skeleton(vault)

    def test_the_check_is_looked_at_on_every_pass(self):
        check = next(c for c in mv.VAULT_CHECKS if c.name == "skeleton")
        self.assertIsNone(check.release)
        self.assertEqual(mv.VAULT_CHECKS[0].name, "skeleton")


class SystemTests(unittest.TestCase):
    def test_aliases_map_to_file_ids(self):
        for written, wanted in (("CoC", "coc-7e"), ("gurps", "gurps-4e"),
                                ("dnd-5e", "dnd-5e-2024"), ("Blades", "fitd"),
                                ("pathfinder", "pf2e"),
                                ("regency-cthulhu", "coc-7e-regency")):
            self.assertEqual(mv.vault_system(make_vault(self, written)), wanted)

    def test_only_the_settings_answer_for_a_vault_on_the_new_file(self):
        vault = make_vault(self, None)
        (vault / "Overview.md").write_text(
            "---\ntype: campaign_overview\ngame_system: gurps-4e\n---\n",
            encoding="utf-8")
        on_layout(vault, "new")
        self.assertIsNone(mv.vault_system(vault))
        (vault / "Brief.md").write_text(
            "---\ntype: adventure-brief\nsystem: gurps\n---\n",
            encoding="utf-8")
        self.assertIsNone(mv.vault_system(vault))

    def test_a_vault_with_no_settings_file_reads_the_notes(self):
        vault = Path(tempfile.mkdtemp(prefix="sys-"))
        self.addCleanup(shutil.rmtree, vault, ignore_errors=True)
        (vault / "Overview.md").write_text(
            "---\ntype: campaign_overview\ngame_system: gurps-4e\n---\n",
            encoding="utf-8")
        self.assertEqual(mv.vault_system(vault), "gurps-4e")

    def test_the_settings_beat_the_notes(self):
        vault = make_vault(self, "dnd-5e")
        (vault / "Overview.md").write_text(
            "---\ntype: campaign_overview\ngame_system: gurps-4e\n---\n",
            encoding="utf-8")
        self.assertEqual(mv.vault_system(vault), "dnd-5e-2024")


class TemplateTests(unittest.TestCase):
    def test_expected_set_for_a_coc_vault(self):
        expected = mv.expected_templates(make_vault(self))
        self.assertIn("_Template_NPC.md", expected)
        self.assertIn("_Template_Session_WrapUp.md", expected)
        self.assertIn("pc-coc-7e.md", expected)
        self.assertIn("character-story.md", expected)
        self.assertNotIn("crew-fitd.md", expected)
        self.assertNotIn("pc-generic.md", expected)
        npc = expected["_Template_NPC.md"]
        self.assertNotIn("{STAT BLOCK", npc)
        self.assertNotIn("Reputation", npc)
        self.assertIn("**Damage Bonus**", npc)

    def test_regency_keeps_reputation_without_the_comment(self):
        npc = mv.expected_templates(
            make_vault(self, "coc-7e-regency"))["_Template_NPC.md"]
        self.assertIn("**Reputation** {n}", npc)
        self.assertNotIn("Regency Cthulhu only", npc)

    def test_no_system_gets_the_generic_block_and_pc(self):
        expected = mv.expected_templates(make_vault(self, None))
        self.assertIn("### Stats\n\n{System stat block.}",
                      expected["_Template_NPC.md"])
        self.assertIn("pc-generic.md", expected)

    def test_fitd_gets_the_crew_sheet(self):
        self.assertIn("crew-fitd.md",
                      mv.expected_templates(make_vault(self, "fitd")))

    def test_missing_is_will_do_and_changed_is_a_choice(self):
        vault = make_vault(self)
        expected = mv.expected_templates(vault)
        (vault / "_Templates").mkdir()
        for name, text in expected.items():
            (vault / "_Templates" / name).write_text(text, encoding="utf-8")
        self.assertEqual(mv.find_templates(vault), [])
        (vault / "_Templates" / "_Template_Item.md").unlink()
        (vault / "_Templates" / "_Template_NPC.md").write_text(
            expected["_Template_NPC.md"] + "\n## My Section\n",
            encoding="utf-8")
        # Trailing blanks and blank-line runs are not a change.
        (vault / "_Templates" / "_Template_Clue.md").write_text(
            expected["_Template_Clue.md"].replace("\n\n", "\n\n\n") + "  \n",
            encoding="utf-8")
        items = by_id(mv.find_templates(vault))
        self.assertEqual(sorted(items), ["template:_Template_Item.md",
                                         "template:_Template_NPC.md"])
        self.assertEqual(items["template:_Template_Item.md"].group, WILL)
        self.assertEqual(items["template:_Template_NPC.md"].group, CHOICE)
        self.assertNotIn("lost", items["template:_Template_NPC.md"].lines[0])
        items["template:_Template_Item.md"].apply(None)
        items["template:_Template_NPC.md"].apply("take")
        self.assertEqual(mv.find_templates(vault), [])

    def npc_vault(self, text):
        """A coc-7e vault whose NPC template is `text`; the other
        templates are as the plugin writes them."""
        vault = make_vault(self)
        (vault / "_Templates").mkdir()
        for name, body in mv.expected_templates(vault).items():
            (vault / "_Templates" / name).write_text(body, encoding="utf-8")
        (vault / "_Templates" / "_Template_NPC.md").write_text(
            text, encoding="utf-8")
        return vault


    def test_a_regency_template_still_gets_a_missing_reputation_line(self):
        vault = make_vault(self, "coc-7e-regency")
        plain = mv.expected_templates(make_vault(self))["_Template_NPC.md"]
        (vault / "_Templates").mkdir()
        (vault / "_Templates" / "_Template_NPC.md").write_text(
            plain, encoding="utf-8")
        item = by_id(mv.find_templates(vault))["template:_Template_NPC.md"]
        self.assertEqual(item.group, CHOICE)
        self.assertEqual(item.detail["comparison"]["sections_changed"],
                         [["Stats", 0, 1]])

    def test_the_choice_names_what_differs_without_a_raw_diff(self):
        # #311: "local changes are lost" gave the GM nothing to decide on;
        # the comparison does, and the row says it in counts.
        vault = make_vault(self)
        expected = mv.expected_templates(vault)["_Template_NPC.md"]
        text = expected.replace("**Armour** {none}", "**Armour** {leather}")
        self.assertNotEqual(text, expected)
        text += "\n## My Section\n"
        item = by_id(mv.find_templates(self.npc_vault(text))
                     )["template:_Template_NPC.md"]
        comparison = item.detail["comparison"]
        self.assertEqual(comparison["headings_only_vault"], ["My Section"])
        self.assertEqual(comparison["sections_changed"], [["Stats", 1, 1]])
        self.assertIn("only yours has 1 heading", item.detail["summary"])
        self.assertNotIn("Armour", item.detail["summary"])
        self.assertNotIn("\n", item.lines[0])

    def regency_build(self, comment=False):
        text = mv.expected_templates(
            make_vault(self, "coc-7e-regency"))["_Template_NPC.md"]
        if comment:
            text = text.replace(
                "**Reputation** {n}", "**Reputation** {n}  <!-- Regency "
                "Cthulhu only: vault setup drops this line otherwise -->")
        return text

    def test_a_stale_regency_template_is_overwritten_with_the_regency_build(self):
        # #311: the Reputation line marks it; it is never the line that goes.
        stale = self.regency_build(comment=True).replace(
            "**Armour** {none}", "**Armour** {leather}")
        self.assertNotEqual(stale, self.regency_build(comment=True))
        vault = self.npc_vault(stale)
        item = by_id(mv.find_templates(vault))["template:_Template_NPC.md"]
        self.assertEqual(item.group, CHOICE)
        self.assertEqual(item.detail["comparison"]["sections_changed"],
                         [["Stats", 1, 1]])
        item.apply("take")
        self.assertEqual((vault / "_Templates" / "_Template_NPC.md"
                          ).read_text(encoding="utf-8"), self.regency_build())


    def test_a_regency_template_is_updated_from_the_regency_history(self):
        # #355: a stale Regency build in a vault stamped coc-7e matches the
        # coc-7e-regency released hashes, not the coc-7e ones.
        stale = self.regency_build(comment=True).replace(
            "**Armour** {none}", "**Armour** {leather}")
        vault = self.npc_vault(stale)
        file = Path(tempfile.mkdtemp(prefix="migh-")) / "template-history.json"
        self.addCleanup(shutil.rmtree, file.parent, ignore_errors=True)
        file.write_text(json.dumps({"coc-7e-regency": {
            "_Template_NPC.md": [mv.text_hash(stale)]}}), encoding="utf-8")
        with mock.patch.object(mv, "HISTORY", file):
            item = by_id(mv.find_templates(vault))["template:_Template_NPC.md"]
        self.assertEqual(item.group, WILL)


    def test_a_regency_pc_template_means_no_plain_pc_template_is_copied(self):
        vault = self.npc_vault(mv.expected_templates(
            make_vault(self))["_Template_NPC.md"])
        (vault / "_Templates" / "pc-coc-7e.md").unlink()
        self.assertIn("template:pc-coc-7e.md",
                      by_id(mv.find_templates(vault)))
        (vault / "_Templates" / "_Template_PC_CoC_7e_Regency.md").write_text(
            "x", encoding="utf-8")
        self.assertNotIn("template:pc-coc-7e.md",
                         by_id(mv.find_templates(vault)))

    def test_a_blank_line_or_spacing_difference_is_said_in_words(self):
        plain = mv.expected_templates(make_vault(self))["_Template_NPC.md"]
        blank = plain.replace("\n\n## ", "\n## ", 1)
        spaced = plain.replace("**Armour** {none}", "**Armour**  {none}", 1)
        for text in (blank, spaced):
            self.assertNotEqual(text, plain)
            item = by_id(mv.find_templates(self.npc_vault(text))
                         )["template:_Template_NPC.md"]
            self.assertEqual(item.detail["summary"],
                             "they differ only in spacing or blank lines")

    def older(self, history):
        """A vault whose Document template is an old text; HISTORY points at
        a file holding `history(old_text)`."""
        vault = make_vault(self)
        old = mv.expected_templates(vault)["_Template_Document.md"] \
            + "\n## Handout Notes\n"
        (vault / "_Templates").mkdir()
        (vault / "_Templates" / "_Template_Document.md").write_text(
            old.replace("\n", "\r\n"), encoding="utf-8", newline="")
        file = Path(tempfile.mkdtemp(prefix="migh-")) / "template-history.json"
        self.addCleanup(shutil.rmtree, file.parent, ignore_errors=True)
        file.write_text(json.dumps(history(old)), encoding="utf-8")
        patch = mock.patch.object(mv, "HISTORY", file)
        patch.start()
        self.addCleanup(patch.stop)
        return vault

    def doc(self, vault):
        """The one Document-template item (the rest are missing: copies)."""
        return by_id(mv.find_templates(vault))["template:_Template_Document.md"]

    def test_an_untouched_older_template_is_upgraded_without_asking(self):
        vault = self.older(lambda old: {"coc-7e": {
            "_Template_Document.md": [mv.text_hash(old)]}})
        item = self.doc(vault)
        self.assertEqual(item.group, WILL)
        self.assertEqual(
            item.lines,
            [f"update the Document template to {mv.plugin_version()[0]} "
             "(it is an earlier release's text, unedited)"])
        item.apply(None)
        self.assertNotIn("template:_Template_Document.md",
                         by_id(mv.find_templates(vault)))

    def test_an_edited_template_is_still_a_choice(self):
        vault = self.older(lambda old: {"coc-7e": {
            "_Template_Document.md": [mv.text_hash(old)]}})
        path = vault / "_Templates" / "_Template_Document.md"
        path.write_text(path.read_text(encoding="utf-8") + "\nMy edit\n",
                        encoding="utf-8")
        self.assertEqual(self.doc(vault).group, CHOICE)

    # #366: a frontmatter value the template leaves blank (campaign, tags, ...) is the vault's to fill in.
    def pc_template(self, vault):
        (vault / "_Templates").mkdir(exist_ok=True)
        path = vault / "_Templates" / "pc-coc-7e.md"
        path.write_text(mv.expected_templates(vault)["pc-coc-7e.md"], encoding="utf-8")
        return path

    def test_a_filled_in_blank_value_is_not_a_difference(self):
        vault = make_vault(self)
        path = self.pc_template(vault)
        text = path.read_text(encoding="utf-8")
        filled = text.replace('campaign: ""', 'campaign: "Canticle of the End"', 1) \
            .replace("tags: []", "tags:\n  - investigator", 1)
        self.assertNotEqual(filled, text)
        path.write_text(filled, encoding="utf-8")
        self.assertNotIn("template:pc-coc-7e.md", by_id(mv.find_templates(vault)))

    def test_an_overwrite_keeps_the_values_the_vault_filled_in(self):
        vault = make_vault(self)
        path = self.pc_template(vault)
        text = path.read_text(encoding="utf-8")
        path.write_text(text.replace('campaign: ""', 'campaign: "Canticle"', 1)
                        .replace("| Dodge | DEX/2 |", "| Dodge | DEX/2 | 40 |", 1), encoding="utf-8")
        item = by_id(mv.find_templates(vault))["template:pc-coc-7e.md"]
        self.assertEqual(item.group, CHOICE)
        self.assertNotIn("campaign", item.lines[0])
        item.apply("take")
        after = path.read_text(encoding="utf-8")
        self.assertIn('campaign: "Canticle"', after)
        self.assertIn("| Dodge | DEX/2 |", after)
        self.assertEqual(after, text.replace('campaign: ""', 'campaign: "Canticle"', 1))

    def test_an_untouched_older_template_with_values_filled_in_is_upgraded_without_asking(self):
        vault = self.older(lambda old: {"coc-7e": {
            "_Template_Document.md": [mv.text_hash(old)]}})
        path = vault / "_Templates" / "_Template_Document.md"
        path.write_text(path.read_text(encoding="utf-8").replace(
            "tags: []", "tags:\r\n  - letter", 1), encoding="utf-8", newline="")
        item = self.doc(vault)
        self.assertEqual(item.group, WILL)
        item.apply(None)
        self.assertIn("  - letter", path.read_text(encoding="utf-8"))
        self.assertNotIn("template:_Template_Document.md", by_id(mv.find_templates(vault)))

    def write_template(self, vault, name, edit):
        (vault / "_Templates").mkdir(exist_ok=True)
        path = vault / "_Templates" / name
        text = mv.expected_templates(vault)[name]
        path.write_text(edit(text), encoding="utf-8")
        return path, text

    def test_a_placeholder_campaign_and_a_commented_blank_list_are_the_vaults_to_fill(self):
        vault = make_vault(self)
        plan, _ = self.write_template(vault, "_Template_Plan.md", lambda t: t
                                      .replace('campaign: "[[Campaign Overview]]"', 'campaign: "[[Canticle]]"', 1)
                                      .replace("leads_to: []", 'leads_to: ["[[Next]]"]', 1))
        wrap, _ = self.write_template(vault, "_Template_Session_WrapUp.md",
                                      lambda t: t.replace("play_date: null", "play_date: 2026-10-01", 1))
        # The edits took: a replace that matched nothing would leave the
        # shipped text, and the test would pass without testing the rule.
        self.assertIn('campaign: "[[Canticle]]"', plan.read_text(encoding="utf-8"))
        self.assertIn('leads_to: ["[[Next]]"]', plan.read_text(encoding="utf-8"))
        self.assertIn("play_date: 2026-10-01", wrap.read_text(encoding="utf-8"))
        found = by_id(mv.find_templates(vault))
        self.assertNotIn("template:_Template_Plan.md", found)
        self.assertNotIn("template:_Template_Session_WrapUp.md", found)

    def test_a_multi_line_value_is_kept_whole_by_an_overwrite(self):
        vault = make_vault(self)
        path, text = self.write_template(vault, "pc-coc-7e.md", lambda t: t
                                         .replace('source_document: ""', "source_document: |\n  line one\n  line two", 1)
                                         + "\nMy edit\n")
        item = by_id(mv.find_templates(vault))["template:pc-coc-7e.md"]
        self.assertEqual(item.group, CHOICE)
        item.apply("take")
        self.assertEqual(path.read_text(encoding="utf-8"),
                         text.replace('source_document: ""', "source_document: |\n  line one\n  line two", 1))

    def test_a_blank_key_the_vault_deleted_is_a_difference_and_comes_back(self):
        vault = make_vault(self)
        path, text = self.write_template(vault, "pc-coc-7e.md", lambda t: t.replace('portrait: ""\n', "", 1))
        item = by_id(mv.find_templates(vault))["template:pc-coc-7e.md"]
        item.apply("take")
        self.assertEqual(path.read_text(encoding="utf-8"), text)

    def test_a_frontmatter_it_cannot_split_safely_is_compared_whole(self):
        lines, blocks = mv._frontmatter_blocks('---\ncampaign: ""\n"odd": 1\n---\n')
        self.assertEqual(blocks, {})
        self.assertEqual(mv._frontmatter_blocks('---\ntags: []\ntags: [x]\n---\n')[1], {})
        self.assertEqual(mv._frontmatter_blocks('---\ntags: []\n')[1], {})
        self.assertEqual(mv._frontmatter_blocks('--- \ntags: []\n---\n')[1], {})
        self.assertEqual(mv._frontmatter_blocks("no frontmatter\n")[1], {})

    def test_a_template_in_no_release_is_a_choice(self):
        for history in (lambda old: {},
                        lambda old: {"coc-7e": {"_Template_Document.md": ["0" * 64]}},
                        lambda old: {"coc-7e": {
                            "_Template_Item.md": [mv.text_hash(old)]}},
                        lambda old: {"gurps-4e": {
                            "_Template_Document.md": [mv.text_hash(old)]}}):
            self.assertEqual(self.doc(self.older(history)).group, CHOICE)

    def test_a_missing_history_file_leaves_every_difference_a_choice(self):
        vault = self.older(lambda old: {})
        with mock.patch.object(mv, "HISTORY", vault / "nope.json"):
            self.assertEqual(self.doc(vault).group, CHOICE)

    def test_another_systems_template_is_not_upgraded_as_untouched(self):
        # A free-text game_system the aliases do not know reads as generic;
        # a GURPS stat block there is the GM's, not an old generic text.
        vault = make_vault(self, "GURPS 4th Edition")
        self.assertEqual(mv.vault_system(vault), "gurps 4th edition")
        (vault / "_Templates").mkdir()
        gurps = mv.templates_for("gurps-4e")
        for name in ("_Template_NPC.md", "_Template_Creature.md"):
            (vault / "_Templates" / name).write_text(
                gurps[name], encoding="utf-8")
        items = by_id(mv.find_templates(vault))
        for name in ("_Template_NPC.md", "_Template_Creature.md"):
            self.assertEqual(items[f"template:{name}"].group, CHOICE)

    def test_the_history_holds_every_current_template(self):
        history = json.loads(mv.HISTORY.read_text(encoding="utf-8"))
        source = SHARED / "templates"
        for system in th.systems_in(source):
            for name, text in mv.templates_for(system).items():
                self.assertIn(
                    mv.text_hash(text),
                    history.get(system or "generic", {}).get(name, []),
                    f"{name} ({system}) is not in template-history.json; "
                    f"regenerate it: python3 scripts/template_history.py")

    def test_hashes_expire_by_the_release_that_last_wrote_them(self):
        # #455: a hash whose last release is older than the floor is dropped;
        # one the working tree still writes (None) and one at the floor stay.
        history = {
            "generic": {"a.md": {"h1": None, "h2": "1.10.11", "h3": "1.10.12",
                                 "h4": "1.9.30"}},
            "gurps-4e": {"b.md": {"g1": "1.9.0"}}}
        self.assertEqual(th.expire(history, "1.10.12"), {
            "generic": {"a.md": {"h1": None, "h3": "1.10.12"}},
            # emptied, not removed: a system the file does not name reads as
            # generic
            "gurps-4e": {"b.md": {}}})
        self.assertEqual(th.expire(th.expire(history, "1.10.12"), "1.10.12"),
                         th.expire(history, "1.10.12"))
        self.assertIsNone(th.refusal(["v1"]))
        self.assertIn("no release tags", th.refusal([]))

    def test_template_history_help_writes_nothing(self):
        import io
        out = io.StringIO()
        with mock.patch.object(th, "release_tags",
                               side_effect=AssertionError("it ran")), \
                mock.patch("sys.stdout", out), \
                self.assertRaises(SystemExit) as done:
            th.main(["--help"])
        self.assertEqual(done.exception.code, 0)
        self.assertIn("usage:", out.getvalue())

    def test_a_released_hash_is_matched_whether_the_history_lists_or_maps_it(self):
        vault = self.older(lambda old: {"coc-7e": {
            "_Template_Document.md": {mv.text_hash(old): "1.10.20"}}})
        self.assertEqual(self.doc(vault).group, WILL)

    def require_tags(self, tags):
        # In CI a missing tag set is a broken checkout, not a reason to skip:
        # a skip there would hide these checks for good.
        if tags:
            return
        if os.environ.get("CI"):
            self.fail("no release tags in this checkout; the CI checkout "
                      "needs fetch-depth: 0 so the tags come with it")
        self.skipTest("no release tags in this checkout")

    def require_recorded_tags(self, history, tags):
        """Fail with the fix when the history records a release this checkout
        has no tag for: a fork that merged upstream commits lacks the upstream
        release tags, and every other failure here would only list them."""
        tags = {t.removeprefix("v") for t in tags}
        missing = sorted({last for names in history.values() for hashes in names.values()
                          for last in hashes.values() if last is not None and last not in tags},
                         key=parse_version)
        if missing:
            self.fail(f"release(s) {', '.join(missing)} in template-history.json have no tag in "
                      f"this checkout. A fork that merged upstream needs the upstream tags: "
                      f"git fetch upstream --tags && git push origin --tags")

    # Rebuilding the history from every release tag takes ~10 s. CI sets CI
    # and its checkout fetches tags (fetch-depth: 0), so it runs there on
    # every change; locally it runs when asked for:
    # GM_FULL_HISTORY_CHECK=1 python -m pytest tests/test_migrate_vault.py
    @unittest.skipUnless(
        os.environ.get("CI") or os.environ.get("GM_FULL_HISTORY_CHECK"),
        "slow: runs in CI, or locally with GM_FULL_HISTORY_CHECK=1")
    def test_the_checked_in_history_is_what_the_script_would_write(self):
        history = json.loads(mv.HISTORY.read_text(encoding="utf-8"))
        tags = th.release_tags()
        self.require_tags(tags)
        self.require_recorded_tags(history, tags)
        self.assertEqual(th.expire(th.build(tags), FLOOR), history)

    def test_every_recorded_release_is_a_tag_at_or_above_the_floor(self):
        history = json.loads(mv.HISTORY.read_text(encoding="utf-8"))
        tags = {t.removeprefix("v") for t in th.release_tags()}
        self.require_tags(tags)
        self.require_recorded_tags(history, tags)
        for system, names in history.items():
            for name, hashes in names.items():
                self.assertIsInstance(hashes, dict, f"{system}/{name}")
                for h, last in hashes.items():
                    if last is not None:
                        self.assertIn(last, tags, f"{system}/{name} {h}")
                        self.assertGreaterEqual(parse_version(last),
                                                parse_version(FLOOR))

    def test_an_unreadable_template_is_a_read_problem_not_a_failed_step(self):
        vault = make_vault(self)
        (vault / "_Templates").mkdir()
        (vault / "_Templates" / "_Template_NPC.md").write_bytes(b"\xff\xfe\x00bad")
        items = by_id(mv.find_templates(vault))
        self.assertEqual(items["template-unreadable:_Template_NPC.md"].group, PERSON)
        self.assertNotIn("template:_Template_NPC.md", items)

    def test_a_vault_with_no_templates_folder_gets_one(self):
        vault = make_vault(self)
        for item in mv.find_templates(vault):
            self.assertEqual(item.group, WILL)
            item.apply(None)
        self.assertTrue((vault / "_Templates" / "_Template_Session.md").is_file())


class SchemaMirrorTests(unittest.TestCase):
    def mirror(self, vault, text):
        (vault / "_meta" / "entity-types.md").write_text(text, encoding="utf-8")

    def canonical(self):
        return mv.type_entries(
            (SHARED / "entity-schema.md").read_text(encoding="utf-8"))

    def test_a_matching_mirror_plans_nothing(self):
        vault = make_vault(self)
        body = "\n\n".join(self.canonical().values())
        self.mirror(vault, f"# Types\n\n## Type-Specific Fields\n\n{body}\n")
        self.assertEqual(mv.find_schema_mirror(vault), [])

    def test_an_entry_that_differs_only_in_wrapping_is_not_offered(self):
        vault = make_vault(self)
        entries = self.canonical()
        kept = dict(entries)
        kept["Plan"] = entries["Plan"].replace("\n", " ")
        kept["Event"] = entries["Event"].replace(", ", ",\n", 1)
        self.assertNotEqual(kept["Plan"], entries["Plan"])
        self.mirror(vault, "## Type-Specific Fields\n\n" + "\n\n".join(kept.values()) + "\n")
        self.assertEqual(mv.find_schema_mirror(vault), [])
        kept["Plan"] = kept["Plan"].replace("plan_type", "plan_kind")
        self.mirror(vault, "## Type-Specific Fields\n\n" + "\n\n".join(kept.values()) + "\n")
        (item,) = mv.find_schema_mirror(vault)
        self.assertEqual(len(item.lines), 1)

    def test_stale_and_missing_entries_are_one_choice(self):
        vault = make_vault(self)
        entries = self.canonical()
        kept = dict(entries)
        del kept["Creature"]
        kept["Event"] = "**Event:** `event_type`, `date` (in-game)"
        kept["Starship"] = "**Starship:** `tonnage`, `crew`"
        body = "\n\n".join(kept.values())
        self.mirror(vault, f"## Type-Specific Fields\n\n{body}\n\n## Notes\n\nmine\n")
        (item,) = mv.find_schema_mirror(vault)
        self.assertEqual((item.id, item.group), ("schema-mirror", CHOICE))
        self.assertEqual(sorted(item.lines), [
            "add the Creature entry to _meta/entity-types.md",
            "update the Event entry in _meta/entity-types.md (your edits inside "
            "that entry are replaced)"])
        item.apply(None)
        text = (vault / "_meta" / "entity-types.md").read_text(encoding="utf-8")
        self.assertIn(entries["Event"], text)
        self.assertIn(entries["Creature"], text)
        self.assertIn("**Starship:** `tonnage`, `crew`", text)
        self.assertTrue(text.endswith("## Notes\n\nmine\n"))
        self.assertEqual(mv.find_schema_mirror(vault), [])

    def test_a_copy_of_the_entry_above_the_heading_is_left_alone(self):
        vault = make_vault(self)
        entries = self.canonical()
        kept = dict(entries)
        old = "**Event:** `event_type`, `date` (in-game)"
        kept["Event"] = old
        body = "\n\n".join(kept.values())
        self.mirror(vault, f"# Types\n\n{old}\n\n## Type-Specific Fields\n\n{body}\n")
        (item,) = mv.find_schema_mirror(vault)
        item.apply(None)
        text = (vault / "_meta" / "entity-types.md").read_text(encoding="utf-8")
        self.assertTrue(text.startswith(f"# Types\n\n{old}\n\n## Type"))
        self.assertIn(entries["Event"], text)
        self.assertEqual(mv.find_schema_mirror(vault), [])

    def test_text_after_the_last_entry_survives_an_update(self):
        for trailer in ("<!-- keep -->", "---", "# Heading"):
            vault = make_vault(self)
            entries = self.canonical()
            last = list(entries)[-1]
            kept = dict(entries)
            kept[last] = f"**{last}:** `old`"
            body = "\n\n".join(kept.values())
            self.mirror(vault, f"## Type-Specific Fields\n\n{body}\n"
                               f"{trailer}\n## Notes\n")
            (item,) = mv.find_schema_mirror(vault)
            item.apply(None)
            text = (vault / "_meta" / "entity-types.md").read_text(
                encoding="utf-8")
            self.assertTrue(text.endswith(f"{entries[last]}\n{trailer}\n## Notes\n"),
                            trailer)
            self.assertEqual(mv.find_schema_mirror(vault), [])

    def test_crlf_file_stays_crlf(self):
        vault = make_vault(self)
        entries = self.canonical()
        kept = dict(entries)
        del kept["Creature"]
        kept["Event"] = "**Event:** `event_type`"
        body = "\n\n".join(kept.values())
        path = vault / "_meta" / "entity-types.md"
        path.write_bytes(
            f"# T\n\n## Type-Specific Fields\n\n{body}\n\n## Notes\n"
            .replace("\n", "\r\n").encode())
        (item,) = mv.find_schema_mirror(vault)
        item.apply(None)
        raw = path.read_bytes()
        self.assertNotIn(b"\n", raw.replace(b"\r\n", b""))
        self.assertEqual(mv.find_schema_mirror(vault), [])

    def test_unreadable_mirror_is_a_failed_step(self):
        vault = make_vault(self)
        (vault / "_meta" / "entity-types.md").write_bytes(b"\xff\xfe\x00bad")
        with self.assertRaises(StepFailed):
            mv.find_schema_mirror(vault)

    def test_no_mirror_file_plans_nothing(self):
        self.assertEqual(mv.find_schema_mirror(make_vault(self)), [])


class SmallCheckTests(unittest.TestCase):
    def wrap(self, vault, rel, fm):
        path = vault / rel
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(f"---\ntype: session_wrap\n{fm}---\n", encoding="utf-8")

    def test_wrapup_filename_lives_in_vaultlib(self):
        import vaultlib
        fm = {"session_number": 7, "chapter": "[[Chapter 3 - Vienna]]"}
        self.assertEqual(
            vaultlib.wrapup_filename("Chapters/Chapter 3 - Vienna/x.md", fm),
            "Chapter_03_Session_07_Wrap_Up.md")
        self.assertIsNone(vaultlib.wrapup_filename("x.md", {}))

    def test_old_wrap_up_filenames_are_a_choice_that_renames(self):
        vault = make_vault(self)
        self.wrap(vault, "Chapters/Chapter 1/Session 03 - Ball - Wrap-Up.md",
                  "session_number: 3\n")
        self.wrap(vault, "Chapter_01_Session_04_Wrap_Up.md",
                  "session_number: 4\n")
        (vault / "Index.md").write_text(
            "[[Session 03 - Ball - Wrap-Up]]\n", encoding="utf-8")
        (item,) = mv.find_wrapup_filenames(vault)
        self.assertEqual((item.id, item.group), ("wrapup-filenames", CHOICE))
        self.assertEqual(item.lines, [
            "rename Chapters/Chapter 1/Session 03 - Ball - Wrap-Up.md to "
            "Chapters/Chapter 1/Chapter_01_Session_03_Wrap_Up.md and update "
            "1 link(s) to it"])
        item.apply(None)
        self.assertTrue((vault / "Chapters/Chapter 1/"
                         "Chapter_01_Session_03_Wrap_Up.md").is_file())
        self.assertEqual((vault / "Index.md").read_text(encoding="utf-8"),
                         "[[Chapter_01_Session_03_Wrap_Up]]\n")

    def test_a_wrap_up_whose_name_cannot_be_worked_out_needs_a_person(self):
        vault = make_vault(self)
        self.wrap(vault, "Session_03_Wrap_Up.md", "session_number: 3\n")
        (item,) = mv.find_wrapup_filenames(vault)
        self.assertEqual(item.group, PERSON)
        self.assertTrue(item.lines[0].startswith("Session_03_Wrap_Up.md\t"))
        self.assertIn("chapter", item.lines[0])

    def test_two_wrap_ups_that_would_share_a_name(self):
        vault = make_vault(self)
        for name in ("S3 a.md", "S3 b.md"):
            self.wrap(vault, f"Chapters/Chapter 2/{name}",
                      "session_number: 3\n")
        items = mv.find_wrapup_filenames(vault)
        (choice,) = [i for i in items if i.group == CHOICE]
        (person,) = [i for i in items if i.group == PERSON]
        self.assertEqual(len(choice.lines), 1)
        self.assertIn("another note would also become", person.lines[0])

    def test_same_new_name_in_different_folders_is_one_choice(self):
        vault = make_vault(self)
        for rel in ("Chapters/Chapter 2/Wrap A.md", "Archive/Wrap B.md"):
            self.wrap(vault, rel,
                      'session_number: 3\nchapter: "Chapter 2"\n')
        items = mv.find_wrapup_filenames(vault)
        (choice,) = [i for i in items if i.group == CHOICE]
        (person,) = [i for i in items if i.group == PERSON]
        self.assertEqual(len(choice.lines), 1)
        self.assertEqual(len(person.lines), 1)
        choice.apply(None)

    def test_session_number_zero_is_used(self):
        vault = make_vault(self)
        self.wrap(vault, "Chapters/Chapter 1/Zero.md",
                  'session_number: 0\nsession: "[[Session 05]]"\n')
        (item,) = mv.find_wrapup_filenames(vault)
        self.assertIn("Chapter_01_Session_00_Wrap_Up.md", item.lines[0])

    def test_chapter_number_follows_the_word_chapter(self):
        vault = make_vault(self)
        self.wrap(vault, "Chapters/Act 2 - Chapter 4/Old.md",
                  "session_number: 3\n")
        (item,) = mv.find_wrapup_filenames(vault)
        self.assertEqual(item.group, CHOICE)
        self.assertIn("Chapter_04_Session_03_Wrap_Up.md", item.lines[0])

    def test_a_bare_digit_chapter_counts(self):
        vault = make_vault(self)
        self.wrap(vault, "Flat/One.md", "session_number: 3\nchapter: 2\n")
        self.wrap(vault, "Flat/Two.md", 'session_number: 4\nchapter: "04"\n')
        (item,) = mv.find_wrapup_filenames(vault)
        self.assertEqual(item.group, CHOICE)
        self.assertIn("Flat/Chapter_02_Session_03_Wrap_Up.md", item.lines[0])
        self.assertIn("Flat/Chapter_04_Session_04_Wrap_Up.md", item.lines[1])

    def test_decimal_chapter_wrap_ups_are_left_alone(self):
        vault = make_vault(self)
        for n in ("0.1", "0.5", "0.6"):
            self.wrap(vault, f"Chapters/Chapter {n} - X/Chapter_{n}_Wrap_Up.md",
                      f'chapter: "Chapter {n} \u2014 X"\nsession_number: 1\n')
        self.assertEqual(mv.find_wrapup_filenames(vault), [])

    def test_a_decimal_chapter_cannot_be_named_so_needs_a_person(self):
        vault = make_vault(self)
        self.wrap(vault, "Chapters/Chapter 0.1 - X/Old Name.md",
                  "session_number: 1\n")
        self.wrap(vault, "Flat/Old2.md",
                  'session_number: 1\nchapter: "0.1"\n')
        (item,) = mv.find_wrapup_filenames(vault)
        self.assertEqual(item.group, PERSON)
        self.assertEqual(len(item.lines), 2)

    def test_a_chapter_with_no_chapter_word_needs_a_person(self):
        vault = make_vault(self)
        self.wrap(vault, "Chapters/The 7 Sisters/Old.md",
                  "session_number: 3\n")
        (item,) = mv.find_wrapup_filenames(vault)
        self.assertEqual(item.group, PERSON)

    def test_nested_layout_wikilink_chapter_and_session(self):
        vault = make_vault(self)
        self.wrap(vault, "Chapters/Chapter 4 - Calcutta/Sessions/Session 05/"
                  "Old Name.md", "session_number: 5\n")
        self.wrap(vault, "Elsewhere/Link.md",
                  'chapter: "[[Chapters/Chapter 7 - Fog]]"\n'
                  'session: "[[Session 05]]"\n')
        (item,) = mv.find_wrapup_filenames(vault)
        self.assertEqual(item.group, CHOICE)
        self.assertIn("Chapters/Chapter 4 - Calcutta/Sessions/Session 05/"
                      "Chapter_04_Session_05_Wrap_Up.md", item.lines[0])
        self.assertIn("Elsewhere/Chapter_07_Session_05_Wrap_Up.md",
                      item.lines[1])


    def test_two_wrapups_with_one_name_and_a_link_to_it_are_for_a_person(self):
        vault = make_vault(self)
        for n in (1, 2):
            self.wrap(vault, f"Chapter {n}/Session_04_Wrap_Up.md",
                      f'session_number: 4\nchapter: "Chapter {n}"\n')
        (vault / "Note.md").write_text("[[Session_04_Wrap_Up]]\n", encoding="utf-8")
        items = mv.find_wrapup_filenames(vault)
        self.assertEqual([i.group for i in items], [PERSON])
        self.assertTrue(all("could mean either note" in l for l in items[0].lines))

    def test_a_later_move_that_would_now_claim_a_link_stops_the_batch(self):
        vault = make_vault(self)
        (vault / "A").mkdir()
        (vault / "B").mkdir()
        (vault / "A" / "Old.md").write_text("x\n", encoding="utf-8")
        (vault / "B" / "Old.md").write_text("y\n", encoding="utf-8")
        (vault / "B" / "Keep.md").write_text("[[Old]]\n", encoding="utf-8")
        # The plan the GM saw: B/Old has one certain link (same folder).
        items = mv._relink_items(vault, "x", "rename",
                                 [("B/Old.md", "B/New.md", "")])
        (item,) = items
        # Before it is applied, A/Old.md leaves: a stranger now claims nothing,
        # but a new unsure link appears in another note.
        (vault / "A" / "Old.md").unlink()
        (vault / "C.md").write_text("[[Old]]\n", encoding="utf-8")
        (vault / "A" / "Old.md").write_text("x\n", encoding="utf-8")
        with self.assertRaises(StepFailed):
            item.apply(None)

    @unittest.skipUnless(shutil.which("node"), "needs Node")
    def test_an_old_site_tool_is_worded_for_the_migration(self):
        site = Path(tempfile.mkdtemp(prefix="mig-oldtool-"))
        self.addCleanup(shutil.rmtree, site, ignore_errors=True)
        (site / "vault.config.json").write_text("{}")
        tool = site / "node_modules" / "gm-apprentice-publish" / "bin"
        tool.mkdir(parents=True)
        (tool / "gm-publish.js").write_text(
            "console.error('Error: Unknown manifest command: rename');"
            "process.exit(1);")
        vault = make_vault(self)
        write_config(vault, "---\npublish:\n  site: true\n  mode: full\n"
            f"  site_dir: {site.as_posix()}\n---\n")
        (vault / "Chapters" / "Chapter 1").mkdir(parents=True)
        (vault / "Chapters" / "Chapter 1" / "Session 03 - Ball - Wrap-Up.md"
         ).write_text("---\ntype: session_wrap\nsession_number: 3\n---\n",
                      encoding="utf-8")
        (item,) = mv.find_wrapup_filenames(vault)
        self.assertEqual(item.group, PERSON)
        self.assertIn("older than this needs", item.lines[0])
        self.assertNotIn("run the migration", item.lines[0])


# --- maps: GM/player halves, map_of, the place root (1.14.0) ---------------------

def note(vault, rel, fm, body="\n"):
    path = vault / rel
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(f"---\n{fm}---\n{body}".encode("utf-8"))
    return path


def read(vault, rel):
    return (vault / rel).read_bytes().decode("utf-8")


def map_note(vault, rel, extra="", body="\n"):
    return note(vault, rel, f"type: document\ndoc_type: map\n{extra}", body)


class MapsRunMixin:
    """Runs `migrate.py` for real, as a vault on 1.13.7 under a 1.14.0 plugin."""

    def run_migrate(self, vault, command):
        import contextlib
        import io
        import migrate
        out = io.StringIO()
        with mock.patch.object(migrate, "plugin_version",
                               return_value=("1.14.0", "test")), \
                contextlib.redirect_stdout(out), \
                contextlib.redirect_stderr(io.StringIO()):
            migrate.main([str(vault), command])
        return out.getvalue()

    def plan_then_apply(self, vault, check_id, rel):
        """The dry run names the item and touches nothing; apply then changes
        `rel`. Returns the file before apply."""
        before = read(vault, rel)
        self.assertIn(check_id, self.run_migrate(vault, "plan"))
        self.assertEqual(read(vault, rel), before)
        self.run_migrate(vault, "apply")
        return before


def maps_vault(case):
    vault = make_vault(case)
    write_config(vault, '---\ngm_apprentice_version: "1.13.7"\n'
                        'publish:\n  system: coc-7e\n---\n')
    return vault


class MapPlayerVersionTests(MapsRunMixin, unittest.TestCase):
    def test_declared_for_1_14_0(self):
        check = next(c for c in mv.VAULT_CHECKS
                     if c.name == "map-player-version")
        self.assertEqual((check.release, check.band, check.kind),
                         ("1.14.0", 3, "bookkeeping"))
        self.assertTrue(check.plain)

    def test_gm_name_pair_gets_player_version(self):
        v = maps_vault(self)
        map_note(v, "Maps/Hold.md", "")
        map_note(v, "Maps/Hold (GM).md", "")
        before = self.plan_then_apply(v, "map-player-version",
                                      "Maps/Hold (GM).md")
        after = read(v, "Maps/Hold (GM).md")
        self.assertIn('player_version: "[[Hold]]"\n', after)
        self.assertIn("keeper_overlay: false\n", after)
        self.assertEqual(after.splitlines()[:3], before.splitlines()[:3])
        self.assertEqual(read(v, "Maps/Hold.md"),
                         "---\ntype: document\ndoc_type: map\n---\n\n")

    def test_blank_template_fields_are_filled_in_place(self):
        v = maps_vault(self)
        map_note(v, "Hold.md", "")
        map_note(v, "Hold (GM).md", 'player_version: ""\nkeeper_overlay: false\n')
        (item,) = mv.find_map_player_version(v)
        item.apply(None)
        self.assertEqual(read(v, "Hold (GM).md"),
                         "---\ntype: document\ndoc_type: map\n"
                         'player_version: "[[Hold]]"\nkeeper_overlay: false\n'
                         "---\n\n")

    def test_gm_name_two_partners_untouched(self):
        v = maps_vault(self)
        map_note(v, "A/Hold.md")
        map_note(v, "B/Hold.md")
        map_note(v, "Hold (GM).md")
        (item,) = mv.find_map_player_version(v)
        item.apply(None)
        after = read(v, "Hold (GM).md")
        self.assertNotIn("player_version", after)
        self.assertIn("keeper_overlay: false\n", after)

    def test_player_version_link_names_the_folder_when_the_stem_is_shared(self):
        """PR A review 2: a map Hold beside a non-map note Hold elsewhere:
        a bare [[Hold]] would be ambiguous, so the link keeps its folder."""
        v = maps_vault(self)
        map_note(v, "A/Hold.md")
        note(v, "B/Hold.md", "type: location\n")
        map_note(v, "Hold (GM).md")
        (item,) = mv.find_map_player_version(v)
        item.apply(None)
        self.assertIn('player_version: "[[A/Hold]]"\n', read(v, "Hold (GM).md"))

    def test_player_version_link_is_the_full_path_when_the_stem_is_shared(self):
        """The publisher and run sheet look a link up by file name or full
        path only, so a shared stem gets the whole path, not a tail."""
        v = maps_vault(self)
        map_note(v, "Maps/Harbor/Hold.md")
        note(v, "People/Hold.md", "type: npc\n")
        map_note(v, "Maps/Harbor/Hold (GM).md")
        (item,) = mv.find_map_player_version(v)
        item.apply(None)
        self.assertIn('player_version: "[[Maps/Harbor/Hold]]"\n',
                      read(v, "Maps/Harbor/Hold (GM).md"))

    def test_keeper_overlay_map_is_no_player_map(self):
        """A map that is itself a Keeper map (an overlay, or one with its
        own player_version) is never written as a GM map's player map."""
        v = maps_vault(self)
        map_note(v, "Hold.md", "keeper_overlay: true\n")
        map_note(v, "Hold (GM).md")
        (item,) = mv.find_map_player_version(v)
        item.apply(None)
        self.assertNotIn("player_version", read(v, "Hold (GM).md"))
        map_note(v, "Crypt.md", 'player_version: "[[Elsewhere]]"\n')
        map_note(v, "Crypt (GM).md")
        mv.find_map_player_version(v)[0].apply(None)
        self.assertNotIn("player_version", read(v, "Crypt (GM).md"))

    def test_gm_only_map_gets_overlay_false_only(self):
        v = maps_vault(self)
        map_note(v, "Crypt (GM).md")
        (item,) = mv.find_map_player_version(v)
        item.apply(None)
        self.assertEqual(read(v, "Crypt (GM).md"),
                         "---\ntype: document\ndoc_type: map\n"
                         "keeper_overlay: false\n---\n\n")

    def test_existing_player_version_kept(self):
        v = maps_vault(self)
        map_note(v, "Hold.md")
        map_note(v, "Hold (GM).md", 'player_version: "[[Other]]"\n')
        (item,) = mv.find_map_player_version(v)
        item.apply(None)
        after = read(v, "Hold (GM).md")
        self.assertIn('player_version: "[[Other]]"', after)
        self.assertEqual(after.count("player_version"), 1)
        self.assertIn("keeper_overlay: false", after)

    def test_blank_keeper_overlay_is_stamped_false(self):
        v = maps_vault(self)
        map_note(v, "Hold.md")
        map_note(v, "Hold (GM).md",
                 'player_version: "[[Hold]]"\nkeeper_overlay:\n')
        map_note(v, "Crypt (GM).md", 'keeper_overlay: ""\n')
        (item,) = mv.find_map_player_version(v)
        item.apply(None)
        self.assertIn("keeper_overlay: false\n", read(v, "Hold (GM).md"))
        self.assertEqual(read(v, "Hold (GM).md").count("keeper_overlay"), 1)
        self.assertEqual(read(v, "Crypt (GM).md"),
                         "---\ntype: document\ndoc_type: map\n"
                         "keeper_overlay: false\n---\n\n")
        self.assertEqual(mv.find_map_player_version(v), [])

    def test_gm_half_with_overlay_set_is_left(self):
        v = maps_vault(self)
        map_note(v, "Hold.md")
        map_note(v, "Hold (GM).md",
                 'player_version: "[[Hold]]"\nkeeper_overlay: true\n')
        self.assertEqual(mv.find_map_player_version(v), [])

    def test_crlf_kept(self):
        v = maps_vault(self)
        map_note(v, "Hold.md")
        (v / "Hold (GM).md").write_bytes(
            b"---\r\ntype: document\r\ndoc_type: map\r\n---\r\nbody\r\n")
        (item,) = mv.find_map_player_version(v)
        item.apply(None)
        self.assertEqual(
            (v / "Hold (GM).md").read_bytes(),
            b'---\r\ntype: document\r\ndoc_type: map\r\n'
            b'player_version: "[[Hold]]"\r\nkeeper_overlay: false\r\n'
            b'---\r\nbody\r\n')

    def test_rerun_is_noop(self):
        v = maps_vault(self)
        map_note(v, "Hold.md")
        map_note(v, "Hold (GM).md")
        map_note(v, "Crypt (GM).md")
        mv.find_map_player_version(v)[0].apply(None)
        self.assertEqual(mv.find_map_player_version(v), [])

    def test_non_map_documents_are_left(self):
        v = maps_vault(self)
        note(v, "Letter (GM).md", "type: document\ndoc_type: letter\n")
        self.assertEqual(mv.find_map_player_version(v), [])


class MapOfTests(MapsRunMixin, unittest.TestCase):
    def test_declared_for_1_14_0(self):
        check = next(c for c in mv.VAULT_CHECKS if c.name == "map-of")
        self.assertEqual((check.release, check.band, check.kind),
                         ("1.14.0", 3, "bookkeeping"))
        self.assertTrue(check.plain)

    def test_map_of_from_location_link(self):
        v = maps_vault(self)
        map_note(v, "Maps/Hold.md")
        note(v, "Places/The Ship.md", "type: location\nname: The Ship\n",
             "\nMap note: [[Hold]]\n")
        self.plan_then_apply(v, "map-of", "Maps/Hold.md")
        self.assertIn('map_of: "[[The Ship]]"\n', read(v, "Maps/Hold.md"))

    def test_map_of_follows_a_folder_link_to_its_own_map_only(self):
        """PR A review 2: [[A/Harbour]] opens A/Harbour.md alone; the other
        Harbour map is no map of that place."""
        v = maps_vault(self)
        map_note(v, "A/Harbour.md")
        map_note(v, "B/Harbour.md")
        note(v, "Places/Quay.md", "type: location\n", "\nMap: [[A/Harbour]]\n")
        (item,) = mv.find_map_of(v)
        item.apply(None)
        self.assertIn('map_of: "[[Quay]]"', read(v, "A/Harbour.md"))
        self.assertNotIn("map_of", read(v, "B/Harbour.md"))

    def test_map_of_link_names_the_folder_when_the_place_stem_is_shared(self):
        v = maps_vault(self)
        map_note(v, "Maps/Hold.md")
        note(v, "North/Ship.md", "type: location\n", "\n![[Hold]]\n")
        note(v, "South/Ship.md", "type: location\n")
        mv.find_map_of(v)[0].apply(None)
        self.assertIn('map_of: "[[North/Ship]]"\n', read(v, "Maps/Hold.md"))

    def test_map_of_escapes_a_quote_in_the_place_name(self):
        """PR A review 3: a file name with a double quote stays valid YAML."""
        v = maps_vault(self)
        map_note(v, "Hold.md", "map_of:   # the place it shows\n")
        note(v, 'The "Gate".md', "type: location\n", "\n![[Hold]]\n")
        mv.find_map_of(v)[0].apply(None)
        text = read(v, "Hold.md")
        self.assertIn('map_of: "[[The \\"Gate\\"]]"  # the place it shows\n', text)
        self.assertEqual(extract_frontmatter(text)["map_of"], '[[The "Gate"]]')

    def test_map_of_keeps_the_template_comment_on_a_quoted_blank(self):
        """The shipped template writes `map_of: ""  # ...`: the comment stays."""
        v = maps_vault(self)
        map_note(v, "Hold.md", 'map_of: ""           # the place it shows\n')
        note(v, "Ship.md", "type: location\n", "\n![[Hold]]\n")
        mv.find_map_of(v)[0].apply(None)
        self.assertIn('map_of: "[[Ship]]"  # the place it shows\n',
                      read(v, "Hold.md"))

    def test_map_of_from_embed(self):
        v = maps_vault(self)
        map_note(v, "Hold.md")
        note(v, "Ship.md", "type: location\n", "\n![[Hold]]\n")
        (item,) = mv.find_map_of(v)
        item.apply(None)
        self.assertIn('map_of: "[[Ship]]"', read(v, "Hold.md"))

    def test_map_of_from_exact_name(self):
        v = maps_vault(self)
        map_note(v, "Hold.md", 'map_of: ""\n')
        note(v, "Places/Hold.md", "type: location\n")
        # an alias of another place does not count
        note(v, "Places/Other.md", "type: location\naliases: [Elsewhere]\n")
        (item,) = mv.find_map_of(v)
        item.apply(None)
        self.assertEqual(read(v, "Hold.md"),
                         "---\ntype: document\ndoc_type: map\n"
                         # the place shares the map's stem: the link keeps its folder
                         'map_of: "[[Places/Hold]]"\n---\n\n')

    def test_map_of_from_alias_and_gm_suffix(self):
        v = maps_vault(self)
        map_note(v, "Keep Plan (GM).md")
        note(v, "Places/Castle.md", "type: location\naliases: [Keep Plan]\n")
        (item,) = mv.find_map_of(v)
        item.apply(None)
        self.assertIn('map_of: "[[Castle]]"', read(v, "Keep Plan (GM).md"))

    def test_map_of_ambiguous_left_blank(self):
        v = maps_vault(self)
        map_note(v, "Hold.md")
        note(v, "A.md", "type: location\n", "\n[[Hold]]\n")
        note(v, "B.md", "type: location\n", "\n[[Hold]]\n")
        self.assertEqual(mv.find_map_of(v), [])

    def test_map_of_none_left_blank(self):
        v = maps_vault(self)
        map_note(v, "Hold.md")
        note(v, "A.md", "type: location\n", "\nnothing here\n")
        self.assertEqual(mv.find_map_of(v), [])

    def test_map_of_never_on_gm_half(self):
        v = maps_vault(self)
        map_note(v, "Hold.md")
        map_note(v, "Hold (GM).md", 'player_version: "[[Hold]]"\n')
        note(v, "Hold Keep.md", "type: location\naliases: [Hold]\n")
        note(v, "Ship.md", "type: location\n", "\n[[Hold (GM)]]\n")
        mv.find_map_of(v)[0].apply(None)
        self.assertNotIn("map_of", read(v, "Hold (GM).md"))
        self.assertIn('map_of: "[[Hold Keep]]"', read(v, "Hold.md"))

    def test_unpaired_gm_name_not_given_map_of_before_pairing_runs(self):
        """The plan is made before map-player-version has written, so a GM
        half with a partner is already a GM half."""
        v = maps_vault(self)
        map_note(v, "Hold.md")
        map_note(v, "Hold (GM).md")
        note(v, "Hold Keep.md", "type: location\naliases: [Hold]\n")
        plan = mv.find_map_of(v)[0].lines
        self.assertEqual(plan, ['set map_of: "[[Hold Keep]]" in Hold.md'])

    def test_existing_map_of_kept(self):
        v = maps_vault(self)
        map_note(v, "Hold.md", 'map_of: "[[Elsewhere]]"\n')
        note(v, "Hold Keep.md", "type: location\n", "\n[[Hold]]\n")
        self.assertEqual(mv.find_map_of(v), [])

    def test_rerun_is_noop(self):
        v = maps_vault(self)
        map_note(v, "Hold.md")
        note(v, "Ship.md", "type: location\n", "\n[[Hold]]\n")
        mv.find_map_of(v)[0].apply(None)
        self.assertEqual(mv.find_map_of(v), [])


class LocationRootTests(MapsRunMixin, unittest.TestCase):
    def test_declared_for_1_14_0(self):
        check = next(c for c in mv.VAULT_CHECKS if c.name == "location-root")
        self.assertEqual((check.release, check.band, check.kind),
                         ("1.14.0", 3, "bookkeeping"))
        self.assertTrue(check.plain)

    def vault_with_overview(self):
        v = maps_vault(self)
        note(v, "Campaign Overview.md", "type: campaign_overview\n")
        return v

    def test_location_root_set(self):
        v = self.vault_with_overview()
        note(v, "Places/Port.md", "type: location\nparent_location: \"\"\n")
        note(v, "Places/Quay.md", "type: location\nname: Quay\n")
        self.plan_then_apply(v, "location-root", "Places/Port.md")
        self.assertEqual(read(v, "Places/Port.md"),
                         "---\ntype: location\n"
                         'parent_location: "[[Campaign Overview]]"\n---\n\n')
        self.assertEqual(read(v, "Places/Quay.md"),
                         "---\ntype: location\nname: Quay\n"
                         'parent_location: "[[Campaign Overview]]"\n---\n\n')

    def test_location_with_parent_untouched(self):
        v = self.vault_with_overview()
        note(v, "Port.md", 'type: location\nparent_location: "[[Coast]]"\n')
        note(v, "Lost.md", 'type: location\nparent_location: "[[Nowhere]]"\n')
        self.assertEqual(mv.find_location_root(v), [])

    def test_overview_never_gets_a_parent(self):
        v = self.vault_with_overview()
        note(v, "Port.md", "type: location\n")
        mv.find_location_root(v)[0].apply(None)
        self.assertNotIn("parent_location", read(v, "Campaign Overview.md"))

    def test_location_root_no_overview_needs_person(self):
        v = maps_vault(self)
        note(v, "Port.md", "type: location\n")
        note(v, "Quay.md", "type: location\n")
        (item,) = mv.find_location_root(v)
        self.assertEqual((item.id, item.group), ("location-root", PERSON))
        self.assertIsNone(item.apply)
        self.assertEqual(read(v, "Port.md"), "---\ntype: location\n---\n\n")
        self.assertIn("2 place", item.lines[0])

    def test_no_overview_holds_the_stamp(self):
        """PR A review 4: the release gate would never look again past the
        stamp, so the person row holds it until there is an Overview."""
        from vaultlib import read_stamp
        v = maps_vault(self)
        note(v, "Port.md", "type: location\n")
        (item,) = mv.find_location_root(v)
        self.assertTrue(item.holds_stamp)
        self.run_migrate(v, "apply")
        self.assertEqual(read_stamp(v), "1.13.7")
        note(v, "Campaign Overview.md", "type: campaign_overview\n")
        self.run_migrate(v, "apply")
        self.assertEqual(read_stamp(v), "1.14.0")
        self.assertIn('parent_location: "[[Campaign Overview]]"', read(v, "Port.md"))

    def test_overview_picked_as_vaultlib_picks_it(self):
        v = maps_vault(self)
        note(v, "Zeta/Overview.md", "type: campaign_overview\n")
        note(v, "Alpha/Main Overview.md", "type: campaign_overview\n")
        note(v, "Archive/Old Overview.md", "type: campaign_overview\n")
        note(v, "Port.md", "type: location\n")
        mv.find_location_root(v)[0].apply(None)
        self.assertIn('"[[Main Overview]]"', read(v, "Port.md"))

    def test_rerun_is_noop(self):
        v = self.vault_with_overview()
        note(v, "Port.md", "type: location\n")
        mv.find_location_root(v)[0].apply(None)
        self.assertEqual(mv.find_location_root(v), [])


@NEEDS_NODE
class RunSheetMapSettingTests(MapsRunMixin, unittest.TestCase):
    """`run-sheet-map-to-note`: the old `vault.run_sheet.map` setting becomes
    a campaign map note (pair) in Documents."""

    def map_vault(self, lines, overview=True, site=False):
        vault = Path(tempfile.mkdtemp(prefix="mig-rsmap-")) / "Vault"
        self.addCleanup(shutil.rmtree, vault.parent, ignore_errors=True)
        (vault / "_meta").mkdir(parents=True)
        (vault / "_meta" / "vault-config.yaml").write_text(
            "version: 1\nvault:\n  system: coc-7e\n  run_sheet:\n"
            "    row_damage_box: true\n    map:\n"
            + "".join(f"      {line}\n" for line in lines), encoding="utf-8")
        if overview:
            note(vault, "Campaign Overview.md", "type: campaign_overview\n")
        if site:
            folder = vault.parent / "site"
            folder.mkdir()
            (folder / "vault.config.json").write_text("{}", encoding="utf-8")
            with (vault / "_meta" / "vault-config.yaml").open("a") as f:
                f.write(f"player_site:\n  publish: true\n  folder: {folder}\n")
        return vault

    def written(self, vault, key):
        from vaultlib import settings_written
        return settings_written(vault, f"vault.run_sheet.map.{key}")

    def test_declared_for_1_14_0(self):
        check = next(c for c in mv.VAULT_CHECKS
                     if c.name == "run-sheet-map-to-note")
        self.assertEqual((check.release, check.band, check.kind,
                          check.asks_site),
                         ("1.14.0", 4, "bookkeeping", True))
        self.assertTrue(check.plain)

    def test_setting_becomes_two_notes_and_is_removed(self):
        v = self.map_vault(["players: _meta/tooling/x/p.html",
                            "gm: _meta/tooling/x/g.html",
                            "label: Star Map"])
        (item,) = mv.find_run_sheet_map_setting(v)
        self.assertEqual((item.id, item.group), ("run-sheet-map-to-note", WILL))
        item.apply(None)
        self.assertEqual(read(v, "Documents/Star Map.md"),
                         '---\ntype: document\ndoc_type: map\n'
                         'canon_status: AUTHORITATIVE\n'
                         'name: "Star Map"\nmap_of: "[[Campaign Overview]]"\n'
                         'portrait: "_meta/tooling/x/p.html"\n---\n\n')
        self.assertEqual(read(v, "Documents/Star Map (GM).md"),
                         '---\ntype: document\ndoc_type: map\n'
                         'canon_status: DRAFT\n'
                         'name: "Star Map (GM)"\n'
                         'player_version: "[[Star Map]]"\n'
                         'keeper_overlay: false\n'
                         'map_of: "[[Campaign Overview]]"\n'
                         'portrait: "_meta/tooling/x/g.html"\n---\n\n')
        self.assertEqual(self.written(v, "players"), (None, "default"))
        self.assertEqual(self.written(v, "label"), (None, "default"))
        self.assertIn("row_damage_box",
                      (v / "_meta" / "vault-config.yaml").read_text("utf-8"))
        self.assertEqual(mv.find_run_sheet_map_setting(v), [])

    def test_a_few_mistyped_documents_elsewhere_do_not_pick_the_folder(self):
        # Seen on a real copy: three notes typed `document` in a lore folder
        # outvoted a Documents folder whose notes are typed prop/reference.
        v = self.map_vault(["players: maps/p.html", "label: Sky Chart"])
        for i in range(3):
            note(v, f"Lore/Odd {i}.md", "type: document\n")
        note(v, "Documents/Letter.md", "type: prop\n")
        mv.find_run_sheet_map_setting(v)[0].apply(None)
        self.assertTrue((v / "Documents/Sky Chart.md").exists())
        self.assertFalse((v / "Lore/Sky Chart.md").exists())

    def test_maps_already_filed_pick_the_folder(self):
        v = self.map_vault(["players: maps/p.html", "label: Sky Chart"])
        note(v, "Documents/Maps/Old Map.md",
             "type: document\ndoc_type: map\n")
        note(v, "Documents/Letter.md", "type: document\n")
        mv.find_run_sheet_map_setting(v)[0].apply(None)
        self.assertTrue((v / "Documents/Maps/Sky Chart.md").exists())

    def test_players_only_makes_one_note_named_map(self):
        v = self.map_vault(["players: maps/p.html"])
        mv.find_run_sheet_map_setting(v)[0].apply(None)
        self.assertEqual(sorted(p.name for p in (v / "Documents").iterdir()),
                         ["Map.md"])
        self.assertEqual(self.written(v, "players"), (None, "default"))

    def test_gm_path_same_as_players_makes_one_note(self):
        v = self.map_vault(["players: maps/p.html", "gm: maps/p.html"])
        mv.find_run_sheet_map_setting(v)[0].apply(None)
        self.assertEqual(sorted(p.name for p in (v / "Documents").iterdir()),
                         ["Map.md"])
        self.assertNotIn("player_version", read(v, "Documents/Map.md"))

    def test_name_clash_needs_a_person(self):
        v = self.map_vault(["players: maps/p.html", "label: Star Map"])
        note(v, "Elsewhere/Star Map.md", "type: document\n")
        (item,) = mv.find_run_sheet_map_setting(v)
        self.assertEqual((item.id, item.group), ("run-sheet-map-to-note", PERSON))
        self.assertIsNone(item.apply)
        self.assertTrue(item.holds_stamp)
        self.assertFalse((v / "Documents" / "Star Map.md").exists())
        self.assertEqual(self.written(v, "players")[1], "file")

    def test_no_overview_needs_a_person_and_holds_the_stamp(self):
        v = self.map_vault(["players: maps/p.html"], overview=False)
        (item,) = mv.find_run_sheet_map_setting(v)
        self.assertEqual(item.group, PERSON)
        self.assertTrue(item.holds_stamp)
        self.assertFalse((v / "Documents").exists())
        self.assertEqual(self.written(v, "players")[1], "file")

    def test_unreadable_setting_holds_the_stamp(self):
        from vaultlib import SettingsUnavailable
        v = self.map_vault(["players: maps/p.html"])
        with mock.patch.object(mv, "settings_written",
                               side_effect=SettingsUnavailable("timed out")):
            (item,) = mv.find_run_sheet_map_setting(v)
        self.assertEqual(item.group, PERSON)
        self.assertTrue(item.holds_stamp)

    def test_a_root_file_is_written_as_a_vault_path(self):
        # the old setting read a bare name from the vault's root; a map
        # note's bare name is looked up in the pictures folder
        v = self.map_vault(["players: world.html", "gm: world-gm.html"])
        mv.find_run_sheet_map_setting(v)[0].apply(None)
        self.assertIn('portrait: "./world.html"', read(v, "Documents/Map.md"))
        self.assertIn('portrait: "./world-gm.html"',
                      read(v, "Documents/Map (GM).md"))
        self.assertEqual(mv.find_run_sheet_map_setting(v), [])

    def test_notes_carry_canon_status(self):
        v = self.map_vault(["players: maps/p.html", "gm: maps/g.html"])
        mv.find_run_sheet_map_setting(v)[0].apply(None)
        self.assertIn("canon_status: AUTHORITATIVE\n", read(v, "Documents/Map.md"))
        self.assertIn("canon_status: DRAFT\n", read(v, "Documents/Map (GM).md"))

    def test_halves_sharing_a_file_name_need_a_person(self):
        # the map-page lookup is by file name: two files named alike open
        # neither, so the setting stays until the GM renames one
        v = self.map_vault(["players: player/world.html",
                            "gm: keeper/world.html"])
        (item,) = mv.find_run_sheet_map_setting(v)
        self.assertEqual(item.group, PERSON)
        self.assertTrue(item.holds_stamp)
        self.assertIn("world.html", item.lines[0])
        self.assertFalse((v / "Documents").exists())
        self.assertEqual(self.written(v, "players")[1], "file")

    def test_no_setting_no_items(self):
        v = self.map_vault(["players: maps/p.html"])
        (v / "_meta" / "vault-config.yaml").write_text(
            "version: 1\nvault:\n  system: coc-7e\n", encoding="utf-8")
        self.assertEqual(mv.find_run_sheet_map_setting(v), [])

    def test_label_is_made_safe_for_a_file_name(self):
        v = self.map_vault(["players: maps/p.html", "label: 'A/B: Map'"])
        mv.find_run_sheet_map_setting(v)[0].apply(None)
        self.assertTrue((v / "Documents" / "A B  Map.md").is_file())

    def test_publish_list_gets_the_player_half_only(self):
        v = self.map_vault(["players: maps/p.html", "gm: maps/g.html"],
                           site=True)
        (v / "_meta" / "publish-list.yaml").write_text(
            "publishing: []\nexcluded: []\nneeds_decision: []\n",
            encoding="utf-8")
        mv.find_run_sheet_map_setting(v)[0].apply(None)
        listing = read(v, "_meta/publish-list.yaml")
        self.assertIn("Documents/Map.md", listing)
        self.assertNotIn("Map (GM)", listing)

    @unittest.skipUnless(shutil.which("node"), "node is not installed")
    def test_publish_list_with_no_site_gets_the_player_half(self):
        # The real publish tool, no site: the list is still written.
        v = self.map_vault(["players: maps/p.html", "gm: maps/g.html"])
        (v / "_meta" / "publish-list.yaml").write_text(
            "publishing: []\nexcluded: []\nneeds_decision: []\n",
            encoding="utf-8")
        mv.find_run_sheet_map_setting(v)[0].apply(None)
        listing = read(v, "_meta/publish-list.yaml")
        self.assertIn("Documents/Map.md", listing)
        self.assertNotIn("Map (GM)", listing)
        self.assertEqual(mv.find_run_sheet_map_setting(v), [])

    def test_no_publish_list_writes_none(self):
        v = self.map_vault(["players: maps/p.html"])
        mv.find_run_sheet_map_setting(v)[0].apply(None)
        self.assertFalse((v / "_meta" / "publish-list.yaml").exists())

    def test_unset_failure_tells_the_truth_and_a_rerun_finishes(self):
        from vaultlib import SettingsUnavailable
        v = self.map_vault(["players: maps/p.html", "gm: maps/g.html",
                            "label: Star Map"])
        (item,) = mv.find_run_sheet_map_setting(v)
        with mock.patch.object(mv, "settings_unset",
                               side_effect=SettingsUnavailable("locked")):
            with self.assertRaises(mv.StepFailed) as caught:
                item.apply(None)
        self.assertNotIn("nothing was changed", str(caught.exception))
        self.assertIn("run the update again", str(caught.exception))
        self.assertTrue((v / "Documents" / "Star Map.md").is_file())
        before = read(v, "Documents/Star Map.md")
        # the re-run knows its own notes: no rename asked, only the setting goes
        (again,) = mv.find_run_sheet_map_setting(v)
        self.assertEqual(again.group, WILL)
        self.assertFalse(again.holds_stamp)
        again.apply(None)
        self.assertEqual(read(v, "Documents/Star Map.md"), before)
        self.assertEqual(self.written(v, "players"), (None, "default"))
        self.assertEqual(mv.find_run_sheet_map_setting(v), [])

    def test_a_rerun_keeps_its_notes_when_the_folder_choice_moves(self):
        # The notes an earlier run made are found by name wherever they sit:
        # a rerun after the folder rule would pick another folder (more maps
        # filed elsewhere since) writes no second copy and rewrites nothing.
        from vaultlib import SettingsUnavailable
        v = self.map_vault(["players: maps/p.html", "gm: maps/g.html",
                            "label: Star Map"])
        (item,) = mv.find_run_sheet_map_setting(v)
        with mock.patch.object(mv, "settings_unset",
                               side_effect=SettingsUnavailable("locked")):
            with self.assertRaises(mv.StepFailed):
                item.apply(None)
        for i in range(3):
            note(v, f"Atlas/Map {i}.md", "type: document\ndoc_type: Map\n")
        snap = {p: p.read_bytes() for p in v.rglob("*.md")}
        (again,) = mv.find_run_sheet_map_setting(v)
        self.assertEqual(again.group, WILL)
        self.assertFalse(any(line.startswith("create") for line in again.lines))
        again.apply(None)
        self.assertEqual({p: p.read_bytes() for p in v.rglob("*.md")}, snap)
        self.assertFalse((v / "Atlas" / "Star Map.md").exists())
        self.assertEqual(mv.find_run_sheet_map_setting(v), [])

    def test_a_same_named_note_of_another_map_still_needs_a_person(self):
        v = self.map_vault(["players: maps/p.html", "label: Star Map"])
        note(v, "Documents/Star Map.md", "type: document\ndoc_type: map\n"
             "map_of: \"[[Campaign Overview]]\"\nportrait: other.html\n")
        (item,) = mv.find_run_sheet_map_setting(v)
        self.assertEqual(item.group, PERSON)

    def test_failed_publish_list_keeps_the_setting(self):
        v = self.map_vault(["players: maps/p.html"], site=True)
        (v / "_meta" / "publish-list.yaml").write_text(
            "publishing: []\nexcluded: []\nneeds_decision: []\n",
            encoding="utf-8")
        real = mv.ask_publish_tool
        seen = []

        def failing(vault, args, **kw):
            if args[:2] == ["manifest", "apply"]:
                seen.append(kw)
                return mv.ToolAnswer(why="tool broke")
            return real(vault, args, **kw)
        (item,) = mv.find_run_sheet_map_setting(v)
        with mock.patch.object(mv, "ask_publish_tool", side_effect=failing):
            with self.assertRaises(mv.StepFailed) as caught:
                item.apply(None)
        self.assertEqual(seen, [{"site_optional": True}])
        self.assertIn("run the update again", str(caught.exception))
        self.assertEqual(self.written(v, "players")[1], "file")
        (again,) = mv.find_run_sheet_map_setting(v)
        self.assertEqual(again.group, WILL)
        again.apply(None)
        self.assertIn("Documents/Map.md", read(v, "_meta/publish-list.yaml"))
        self.assertEqual(self.written(v, "players"), (None, "default"))

    def test_blank_written_keys_are_removed_too(self):
        v = self.map_vault(["players: maps/p.html", 'gm: ""'])
        mv.find_run_sheet_map_setting(v)[0].apply(None)
        self.assertEqual(self.written(v, "gm"), (None, "default"))
        self.assertEqual(mv.find_run_sheet_map_setting(v), [])

    def test_all_blank_setting_is_removed(self):
        v = self.map_vault(['players: ""', 'label: ""'])
        (item,) = mv.find_run_sheet_map_setting(v)
        item.apply(None)
        self.assertEqual(self.written(v, "players"), (None, "default"))
        self.assertEqual(self.written(v, "label"), (None, "default"))

    def test_unreadable_publish_list_keeps_the_setting(self):
        v = self.map_vault(["players: maps/p.html"], site=True)
        (item,) = mv.find_run_sheet_map_setting(v)
        with mock.patch.object(mv, "publish_list_sets",
                               return_value=(None, mv.ToolAnswer(why="timed out"))):
            with self.assertRaises(mv.StepFailed) as caught:
                item.apply(None)
        self.assertIn("run the update again", str(caught.exception))
        self.assertEqual(self.written(v, "players")[1], "file")

    def test_a_failed_note_write_leaves_no_skeleton(self):
        v = self.map_vault(["players: maps/p.html", "gm: maps/g.html"])
        (item,) = mv.find_run_sheet_map_setting(v)
        real = mv.write_text_atomic
        calls = []

        def second_fails(path, text, *a, **kw):
            calls.append(path)
            if len(calls) == 2:
                raise OSError("disk full")
            return real(path, text, *a, **kw)
        with mock.patch.object(mv, "write_text_atomic", side_effect=second_fails):
            with self.assertRaises(OSError):
                item.apply(None)
        self.assertIn("portrait:", read(v, "Documents/Map.md"))
        self.assertFalse((v / "Documents" / "Map (GM).md").exists())
        (again,) = mv.find_run_sheet_map_setting(v)
        self.assertEqual(again.group, WILL)

    def test_notes_go_where_the_vault_files_its_documents(self):
        v = self.map_vault(["players: maps/p.html"])
        note(v, "Papers/Letter.md", "type: document\n")
        note(v, "Papers/Deed.md", "type: document\n")
        (item,) = mv.find_run_sheet_map_setting(v)
        self.assertTrue(any("Papers/Map.md" in line for line in item.lines))
        item.apply(None)
        self.assertTrue((v / "Papers" / "Map.md").is_file())
        self.assertFalse((v / "Documents").exists())


if __name__ == "__main__":
    unittest.main()
