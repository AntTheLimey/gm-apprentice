#!/usr/bin/env python3
"""Tests for dnd_background: safe player text, the Background sub-sections, who owns the text."""

import re
import shutil
import subprocess
import sys
from html.parser import HTMLParser
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "skills" / "shared" / "scripts"))

import dnd_background as ds  # noqa: E402
from dnd_background import (MEMORY, PlayerText, fingerprint, from_plain, memory_entries, memory_from,  # noqa: E402
                       note_parts, plan_background, source_parts)

MARKDOWN_IT = ROOT / "tools" / "publish" / "node_modules" / "markdown-it"
ALLOWED_TAGS = {"p", "ul", "li", "br"}
HOSTILE = "# Chapter One\n<script>x</script>\n[[Waterdeep]] ![[x.png]]\n<!-- gm-only -->\n| a | b |\n---\n```\n"

NOTE = """---
name: Brannoch
gender:
---
# Brannoch

## Background

**Species:** Dwarf

### Backstory

{BACKSTORY}

### Appearance

{APPEARANCE}

**Age:** — · **Height:** — · **Weight:** — · **Eyes:** — · **Hair:** — · **Skin:** — · **Faith:** —

### Personality

- **Traits:** —
- **Ideals:** —
- **Bonds:** —
- **Flaws:** —

## Notes

Kept.
"""
EMPTY = {"BACKSTORY": "{The player's backstory.}", "APPEARANCE": "{Physical description.}"}


def note(**fill: str) -> str:
    text = NOTE
    for key, value in {**EMPTY, **fill}.items():
        text = text.replace("{" + key + "}", value)
    return text


def body(text: str, part: str) -> str:
    span = note_parts(text)[part]
    assert span is not None
    return span.body


def rows_of(plan: ds.BackgroundPlan) -> list[tuple[str, str]]:
    return [(status, locus) for status, locus, _ in plan.rows]


def synced(text: str, player_text: PlayerText) -> ds.BackgroundPlan:
    """A first sync, then the memory it leaves."""
    return plan_background(text, player_text, None)


# --- safe text -----------------------------------------------------------------------------

class Tags(HTMLParser):
    def __init__(self) -> None:
        super().__init__()
        self.tags: set[str] = set()
        self.text: list[str] = []

    def handle_starttag(self, tag: str, attrs: list) -> None:
        self.tags.add(tag)

    def handle_data(self, data: str) -> None:
        self.text.append(data)


def render(markdown: str) -> str:
    script = ("const MarkdownIt = require(process.argv[1]);"
              "const md = new MarkdownIt({ html: false });"
              "process.stdout.write(md.render(require('fs').readFileSync(0, 'utf8')));")
    return subprocess.run(["node", "-e", script, str(MARKDOWN_IT)], input=markdown, capture_output=True,
                          text=True, check=True, encoding="utf-8").stdout


def test_markup_prints_as_typed():
    out = from_plain(HOSTILE)
    for bad in ("\n#", "<script", "[[", "![[", "<!--", "\n|", "\n---", "\n```"):
        assert bad not in "\n" + out
    if shutil.which("node") is None or not MARKDOWN_IT.is_dir():
        pytest.skip("node or the publish tool's markdown-it is not available")
    tags = Tags()
    tags.feed(render(out))
    assert tags.tags <= ALLOWED_TAGS
    assert " ".join("".join(tags.text).split()) == " ".join(HOSTILE.split())


def test_every_syntax_character_prints_as_typed():
    src = "a ==b== c\n$x$ and $5\n$$\nE=mc^2\n$$\nend ^abc\n1. one\n+ plus\n= eq\n== h ==\n\\*not bold\\* *x* _y_ ~~z~~ & &amp; 2) two\n>quote\n    indented\n%%c%%"
    out = from_plain(src)
    if shutil.which("node") is None or not MARKDOWN_IT.is_dir():
        pytest.skip("node or the publish tool's markdown-it is not available")
    tags = Tags()
    tags.feed(render(out))
    assert tags.tags <= ALLOWED_TAGS
    assert " ".join("".join(tags.text).split()) == " ".join(src.split())


def test_wording_of_write_messages():
    plan = synced(note(), BACKGROUND)
    said = {locus: msg for _, locus, msg in plan.rows}
    assert said["Background / Appearance"] == "from D&D Beyond (1 paragraph)"
    assert said["Background / Appearance / Facts"] == "from D&D Beyond"
    assert said["Background / Personality / Flaws"] == "from D&D Beyond"


def test_unreadable_frontmatter_is_check_for_gender():
    text = note().replace("gender:\n", "gender:\n  - [broken\n", 1).replace("---\n# Brannoch", "# Brannoch", 1)
    plan = synced(text, BACKGROUND)
    assert ("CHECK", "Frontmatter / gender",
            "the frontmatter could not be read; gender was not written") in plan.rows
    assert "Female" not in plan.text


def test_paragraphs_and_dash_lists():
    assert from_plain("One.\n\nTwo.\n - a\n- b") == "One.\n\nTwo.\n\n- a\n- b"


def test_line_breaks_inside_a_paragraph_stay():
    assert from_plain("Dear Sir,\nYours") == "Dear Sir,\\\nYours"


def test_a_dash_without_a_space_is_text():
    assert from_plain("---") == "\\-\\-\\-"
    assert from_plain("-quick") == "\\-quick"


SITE_MARKDOWN = ROOT / "tools" / "publish" / "lib" / "markdown.js"


def render_site(markdown: str) -> str:
    """The text the site prints for this markdown: the publish tool's own renderer, typographer on (#484)."""
    script = ("const md = require(process.argv[1]).createRenderer();"
              "process.stdout.write(md.render(require('fs').readFileSync(0, 'utf8')));")
    html = subprocess.run(["node", "-e", script, str(SITE_MARKDOWN)], input=markdown, capture_output=True,
                          text=True, check=True, encoding="utf-8").stdout
    tags = Tags()
    tags.feed(html)
    return "".join(tags.text)


def test_dash_runs_are_escaped_every_dash():
    assert from_plain("a -- b --- c - d") == "a \\-\\- b \\-\\-\\- c - d"
    assert ds.one_line("x---y") == "x\\-\\-\\-y"


def test_dash_runs_print_as_typed_on_the_site():
    # The site's renderer turns `--` into an en dash and `---` into an em dash unless each dash is escaped.
    if shutil.which("node") is None or not MARKDOWN_IT.is_dir():
        pytest.skip("node or the publish tool's markdown-it is not available")
    src = "Then --- a scene break.\n\n---\n\nA <!-- and a -- b and ---- four. A -lone- dash."
    shown = render_site(from_plain(src))
    assert " ".join(shown.split()) == " ".join(src.split())


def test_dash_escapes_read_the_same():
    # A note synced before dash runs were escaped reads as the new copy does, so it is not "changed".
    assert ds.reading(from_plain("a --- b")) == ds.reading("a --- b") == "a --- b"


def test_control_characters_dropped():
    assert from_plain("a\x00b\x1bc") == "abc"
    assert from_plain("a\x0bb\x85c d") == "abc\\\nd"


def test_fingerprint_ignores_line_endings_and_trailing_space():
    assert fingerprint("a  \r\nb\r\n") == fingerprint("a\nb")
    assert fingerprint("\n\na\n\n") == fingerprint("a")
    assert fingerprint("a") != fingerprint("b")
    assert len(fingerprint("a")) == 16


# --- the parts -----------------------------------------------------------------------------

def test_parts_are_found_with_their_text():
    text = note(BACKSTORY="Born in a forge.\n\nLeft it.", APPEARANCE="Short and broad.")
    parts = note_parts(text)
    assert set(parts) == set(ds.PARTS)
    assert body(text, "backstory") == "Born in a forge.\n\nLeft it."
    assert body(text, "appearance") == "Short and broad."
    assert body(text, "facts").startswith("**Age:** —")
    assert body(text, "traits") == "—"
    lines = text.splitlines(keepends=True)
    span = parts["flaws"]
    assert span is not None and lines[span.start].startswith("- **Flaws:**") and span.end == span.start + 1


def test_missing_parts_are_none_and_headings_inside_code_are_not_headings():
    text = "## Background\n\n### Backstory\n\n```\n### Appearance\n```\n\nText\n"
    parts = note_parts(text)
    assert parts["backstory"] is not None and parts["appearance"] is None and parts["traits"] is None
    assert note_parts("## Other\n\n### Backstory\n\nx\n")["backstory"] is None


def test_a_subsection_ends_at_a_heading_of_level_three_or_less():
    text = "## Background\n\n### Backstory\n\nA\n\n#### Deeper\n\nB\n\n# Top\n\nC\n"
    assert body(text, "backstory") == "A\n\n#### Deeper\n\nB"


def test_source_parts():
    parts = source_parts(PlayerText(backstory="Hi *there*", facts={"Age": "60", "Faith": "Moradin"}, traits="Gruff\nand loud",
                               flaws="x"))
    assert parts["backstory"] == "Hi \\*there\\*"
    assert parts["appearance"] == ""
    assert parts["facts"] == ("**Age:** 60 · **Height:** — · **Weight:** — · **Eyes:** — · **Hair:** — · "
                              "**Skin:** — · **Faith:** Moradin")
    assert parts["traits"] == "Gruff and loud" and parts["ideals"] == "" and parts["flaws"] == "x"
    assert source_parts(PlayerText())["facts"] == ""


# --- who owns the text ---------------------------------------------------------------------

BACKGROUND = PlayerText(backstory="Born in a forge.\n\nLeft it.", appearance="Short.", facts={"Age": "60"},
              gender="Female", traits="Gruff", ideals="Craft", bonds="Clan", flaws="Pride")


def test_first_sync_empty_part_writes():
    plan = synced(note(), BACKGROUND)
    assert ("WRITE", "Background / Backstory", "from D&D Beyond (2 paragraphs)") in plan.rows
    assert [r[1] for r in plan.rows] == [ds.LOCUS[p] for p in ds.PARTS] + ["Frontmatter / gender"]
    assert body(plan.text, "backstory") == "Born in a forge.\n\nLeft it."
    assert body(plan.text, "appearance") == "Short."
    assert body(plan.text, "facts").startswith("**Age:** 60 · **Height:** —")
    assert body(plan.text, "traits") == "Gruff" and body(plan.text, "flaws") == "Pride"
    assert "- **Ideals:** Craft\n" in plan.text
    assert "gender: \"Female\"\n" in plan.text
    assert "## Notes\n\nKept.\n" in plan.text and plan.text.count("### ") == 3
    assert set(plan.remember) == set(ds.PARTS)


def test_unchanged_source_does_nothing():
    first = synced(note(), BACKGROUND)
    again = plan_background(first.text, BACKGROUND, first.remember)
    assert again.rows == [] and again.text == first.text and again.remember == first.remember


def test_second_sync_after_a_vault_edit_still_does_nothing():
    first = synced(note(), BACKGROUND)
    edited = first.text.replace("Short.", "Short, with a scar.")
    again = plan_background(edited, BACKGROUND, first.remember)
    assert again.rows == [] and again.text == edited and again.remember == first.remember


def test_changed_source_untouched_note_writes():
    first = synced(note(), BACKGROUND)
    new = PlayerText(**{**BACKGROUND.__dict__, "backstory": "A new tale.", "bonds": "Anvil"})
    plan = plan_background(first.text, new, first.remember)
    assert rows_of(plan) == [("WRITE", "Background / Backstory"), ("WRITE", "Background / Personality / Bonds")]
    assert body(plan.text, "backstory") == "A new tale." and body(plan.text, "bonds") == "Anvil"
    assert body(plan.text, "appearance") == "Short."
    assert plan_background(plan.text, new, plan.remember).rows == []


def test_both_changed_is_check():
    first = synced(note(), BACKGROUND)
    edited = first.text.replace("Short.", "Short, with a scar.")
    new = PlayerText(**{**BACKGROUND.__dict__, "appearance": "Tall."})
    plan = plan_background(edited, new, first.remember)
    assert plan.rows == [("CHECK", "Background / Appearance",
                          "the player changed this on D&D Beyond and it was also edited in the vault; "
                          "compare them, nothing was written")]
    assert plan.text == edited
    # this player version is now seen; the note fingerprint stays as last synced
    assert plan.remember["appearance"] == (fingerprint("Tall."), first.remember["appearance"][1])


def both_changed():
    first = synced(note(), BACKGROUND)
    edited = first.text.replace("Short.", "Short, with a scar.")
    new = PlayerText(**{**BACKGROUND.__dict__, "appearance": "Tall."})
    return first, edited, new, plan_background(edited, new, first.remember)


def test_check_fires_once_per_player_version():
    _, edited, new, plan = both_changed()
    again = plan_background(edited, new, plan.remember)
    assert again.rows == [] and again.text == edited and again.remember == plan.remember


def test_later_player_change_checks_again_and_never_writes():
    _, edited, new, plan = both_changed()
    newer = PlayerText(**{**BACKGROUND.__dict__, "appearance": "Taller."})
    third = plan_background(edited, newer, plan.remember)
    assert rows_of(third) == [("CHECK", "Background / Appearance")] and third.text == edited
    assert plan_background(edited, newer, third.remember).rows == []
    newest = PlayerText(**{**BACKGROUND.__dict__, "appearance": ""})
    fourth = plan_background(edited, newest, third.remember)
    assert rows_of(fourth) == [("CHECK", "Background / Appearance")] and fourth.text == edited


def test_gm_pastes_player_text_plus_aside_is_never_overwritten():
    first = synced(note(), BACKGROUND)
    new = PlayerText(**{**BACKGROUND.__dict__, "appearance": "Tall."})
    pasted = first.text.replace("Short.", "Tall.\n\nGM: she limps.")
    plan = plan_background(pasted, new, first.remember)
    assert rows_of(plan) == [("CHECK", "Background / Appearance")]
    assert plan_background(pasted, new, plan.remember).rows == []
    newer = PlayerText(**{**BACKGROUND.__dict__, "appearance": "Taller."})
    again = plan_background(pasted, newer, plan.remember)
    assert rows_of(again) == [("CHECK", "Background / Appearance")] and again.text == pasted


def test_gm_pastes_exactly_the_new_player_text_settles_silently():
    first, edited, new, plan = both_changed()
    pasted = edited.replace("Short, with a scar.", "Tall.")
    settled = plan_background(pasted, new, plan.remember)
    assert settled.rows == [] and settled.text == pasted
    assert settled.remember["appearance"] == (fingerprint("Tall."), fingerprint("Tall."))


def test_both_changed_then_made_equal_settles():
    first = synced(note(), BACKGROUND)
    new = PlayerText(**{**BACKGROUND.__dict__, "appearance": "Tall."})
    plan = plan_background(first.text.replace("Short.", "Tall."), new, first.remember)
    assert plan.rows == [] and plan.remember["appearance"][0] == fingerprint("Tall.")
    assert plan_background(plan.text, new, plan.remember).rows == []


def test_first_sync_part_with_text_is_check_and_stays_the_gms():
    text = note(BACKSTORY="Mine, written by the GM.")
    plan = synced(text, BACKGROUND)
    assert ("CHECK", "Background / Backstory",
            "the note already has text here; nothing was written. "
            "It stays the GM's until it matches the D&D Beyond text") in plan.rows
    assert body(plan.text, "backstory") == "Mine, written by the GM."
    assert plan.remember["backstory"] == (fingerprint(source_parts(BACKGROUND)["backstory"]), ds.GM_TEXT)
    # the next player change is a CHECK, never a WRITE, and fires once per player version
    new = PlayerText(**{**BACKGROUND.__dict__, "backstory": "Changed at the source."})
    later = plan_background(plan.text, new, plan.remember)
    assert rows_of(later) == [("CHECK", "Background / Backstory")] and later.text == plan.text
    assert plan_background(later.text, new, later.remember).rows == []
    # the GM pastes the player's exact text: settled silently
    pasted = plan.text.replace("Mine, written by the GM.", "Changed at the source.")
    settled = plan_background(pasted, new, later.remember)
    assert settled.rows == [] and settled.text == pasted
    assert settled.remember["backstory"] == (fingerprint("Changed at the source."),) * 2
    # and after that the part is back with sync
    newer = PlayerText(**{**BACKGROUND.__dict__, "backstory": "Changed again."})
    back = plan_background(pasted, newer, settled.remember)
    assert ("WRITE", "Background / Backstory") in rows_of(back)
    assert body(back.text, "backstory") == "Changed again."


def test_first_sync_gm_text_with_empty_source_part_is_the_gms():
    empty = PlayerText(**{**BACKGROUND.__dict__, "appearance": ""})
    plan = synced(note(APPEARANCE="Mine."), empty)
    assert plan.remember["appearance"] == (fingerprint(""), ds.GM_TEXT)
    later = plan_background(plan.text, BACKGROUND, plan.remember)
    assert ("CHECK", "Background / Appearance") in rows_of(later)
    assert body(later.text, "appearance") == "Mine."


def test_first_sync_text_the_source_already_says_is_quiet():
    text = note(BACKSTORY="Born in a forge.\n\nLeft it.")
    plan = synced(text, BACKGROUND)
    assert ("CHECK", "Background / Backstory") not in rows_of(plan)


def test_lost_memory_writes_nothing_and_checks():
    first = synced(note(), BACKGROUND)
    new = PlayerText(**{**BACKGROUND.__dict__, "backstory": "A new tale."})
    plan = plan_background(first.text, new, None)
    assert ("CHECK", "Background / Backstory") in rows_of(plan)
    assert [r for r in plan.rows if r[0] == "WRITE"] == []
    assert plan.text == first.text
    assert set(plan.remember) == set(ds.PARTS)
    newer = PlayerText(**{**BACKGROUND.__dict__, "backstory": "Newer still."})
    later = plan_background(plan.text, newer, plan.remember)
    assert rows_of(later) == [("CHECK", "Background / Backstory")] and later.text == plan.text


def test_source_emptied_clears_part():
    first = synced(note(), BACKGROUND)
    new = PlayerText(**{**BACKGROUND.__dict__, "backstory": "", "facts": {}, "traits": ""})
    plan = plan_background(first.text, new, first.remember)
    assert rows_of(plan) == [("WRITE", "Background / Backstory"), ("WRITE", "Background / Appearance / Facts"),
                             ("WRITE", "Background / Personality / Traits")]
    assert body(plan.text, "backstory") == ""
    assert body(plan.text, "facts") == " · ".join(f"**{label}:** —" for label in ds.FACTS)
    assert body(plan.text, "traits") == "—"
    assert "### Backstory\n\n### Appearance\n" in plan.text
    assert plan_background(plan.text, new, plan.remember).rows == []


def test_missing_subsection_is_check():
    text = "---\nname: X\ngender:\n---\n## Background\n\n**Backstory & Personality:** Old line.\n\n## Notes\n"
    plan = synced(text, BACKGROUND)
    assert plan.text == text.replace("gender:\n", 'gender: "Female"\n')
    checks = [r for r in plan.rows if r[0] == "CHECK"]
    assert len(checks) == len(ds.PARTS) and not any(r[0] == "ERROR" for r in plan.rows)
    assert ("CHECK", "Background / Backstory",
            "the note has no ### Backstory under Background; run the vault upgrade (gma migrate), "
            "nothing was written") in plan.rows
    assert plan.remember == {}


def test_missing_bullet_in_an_existing_section_is_check():
    text = note().replace("- **Flaws:** —\n", "")
    plan = synced(text, BACKGROUND)
    assert ("CHECK", "Background / Personality / Flaws") in rows_of(plan)
    assert "Flaws" not in plan.text.split("### Personality")[1].split("## Notes")[0]


def test_nothing_to_say_about_a_missing_part_the_source_leaves_empty():
    text = "## Background\n\n### Backstory\n\n{x}\n"
    assert synced(text, PlayerText(backstory="Hello")).rows == [("WRITE", "Background / Backstory",
                                                           "from D&D Beyond (1 paragraph)")]


def test_gender_only_fills_a_blank():
    text = note().replace("gender:\n", "gender: Male\n")
    plan = synced(text, BACKGROUND)
    assert "gender: Male\n" in plan.text and ("WRITE", "Frontmatter / gender") not in rows_of(plan)
    assert "gender" not in " ".join(r[1] for r in synced(note().replace("gender:\n", ""), BACKGROUND).rows).lower()


def test_hostile_text_does_not_change_the_notes_structure():
    plan = synced(note(), PlayerText(backstory=HOSTILE, traits="# x | y\n- z", gender="a\nb: c"))
    before, after = note_parts(note()), note_parts(plan.text)
    assert [l for l in plan.text.splitlines() if l.startswith("#")] == \
           [l for l in note().splitlines() if l.startswith("#")]
    assert "<!--" not in plan.text and "<script" not in plan.text and "[[" not in plan.text
    assert after["traits"] is not None and after["traits"].body == "\\# x \\| y - z"
    assert "gender: \"a b: c\"\n" in plan.text
    assert before.keys() == after.keys()


def test_crlf_note_keeps_its_line_endings():
    text = note().replace("\n", "\r\n")
    plan = synced(text, BACKGROUND)
    assert plan.text.count("\n") == plan.text.count("\r\n")
    assert body(plan.text, "backstory").replace("\r\n", "\n") == "Born in a forge.\n\nLeft it."
    assert plan_background(plan.text, BACKGROUND, plan.remember).rows == []


def test_long_crlf_backstory_is_stable():
    long = "\n\n".join(("Paragraph %d. " % n) + "word " * 100 for n in range(12))
    player_text = PlayerText(backstory=long)
    plan = synced(note().replace("\n", "\r\n"), player_text)
    assert len(long) > 6000 and ("WRITE", "Background / Backstory") in rows_of(plan)
    again = plan_background(plan.text, player_text, plan.remember)
    assert again.rows == [] and again.text == plan.text


def test_placeholders_count_as_empty_for_every_part():
    text = note().replace("- **Traits:** —", "- **Traits:** {Two or three traits.}")
    assert ("WRITE", "Background / Personality / Traits") in rows_of(synced(text, BACKGROUND))


# --- sync's memory -------------------------------------------------------------------------

def test_memory_round_trip():
    plan = synced(note(), BACKGROUND)
    entries = memory_entries(plan.remember)
    assert len(entries) == 7 and entries[0].startswith("backstory\t")
    assert memory_from({MEMORY: entries}) == plan.remember
    assert memory_from(None) is None and memory_from({"cells": []}) is None
    assert memory_from({MEMORY: ["nonsense", "x\ty\tz"]}) == {}


def test_the_shared_template_and_the_reader_agree():
    template = (ROOT / "skills" / "shared" / "templates" / "pc-dnd-5e-2024.md").read_text(encoding="utf-8")
    assert all(note_parts(template).values())
    player_text = PlayerText(backstory="Born in a forge.", appearance="Broad.", facts={"age": "41", "faith": "Moradin"},
                  traits="Gruff", ideals="Craft", bonds="Clan", flaws="Pride")
    plan = plan_background(template, player_text, None)
    assert [r for r in plan.rows if r[0] == "CHECK"] == []
    wrote = {r[1] for r in plan.rows if r[0] == "WRITE"}
    assert wrote == set(ds.LOCUS.values())
    assert body(plan.text, "backstory") == "Born in a forge."


# --- the reading form: a hand copy of the player's text is the player's text ------------------

HAND = "Born in a forge!\nRaised by smiths & wolves <mostly>.\n- hammers\n* tongs\n\nLeft it at 19."


def test_reading_undoes_what_from_plain_does():
    assert ds.reading(from_plain(HAND)) == ds.reading(HAND)
    assert ds.reading("a\\\nb") == "a\nb"
    assert ds.reading("x &lt;y&gt; &amp; z") == "x <y> & z"
    assert ds.reading("*   one\n-  two") == "- one\n- two"
    assert ds.reading("a   b\t c") == "a b c"
    assert ds.reading("C:\\path") == "C:\\path"         # not an escape: the backslash stays


def test_reading_still_tells_different_words_apart():
    assert ds.reading("Born in a forge.") != ds.reading("Born in a forge, by night.")
    assert ds.reading("a\\*b") != ds.reading("ab")


def test_first_sync_hand_copy_of_the_source_is_settled_not_checked():
    player_text = PlayerText(**{**BACKGROUND.__dict__, "backstory": HAND})
    plan = synced(note(BACKSTORY=HAND), player_text)
    assert ("CHECK", "Background / Backstory") not in rows_of(plan)
    assert body(plan.text, "backstory") == HAND
    assert plan.remember["backstory"] == (fingerprint(source_parts(player_text)["backstory"]), fingerprint(HAND))
    assert plan_background(plan.text, player_text, plan.remember).rows == []
    newer = PlayerText(**{**BACKGROUND.__dict__, "backstory": "Changed at the source."})
    later = plan_background(plan.text, newer, plan.remember)
    assert ("WRITE", "Background / Backstory") in rows_of(later)
    assert body(later.text, "backstory") == "Changed at the source."


def test_gm_pastes_the_players_text_as_written_after_a_check_and_it_settles():
    first, edited, _, _ = both_changed()
    new = PlayerText(**{**BACKGROUND.__dict__, "appearance": HAND})
    plan = plan_background(edited, new, first.remember)
    assert rows_of(plan) == [("CHECK", "Background / Appearance")]
    pasted = edited.replace("Short, with a scar.", HAND)
    settled = plan_background(pasted, new, plan.remember)
    assert settled.rows == [] and settled.text == pasted
    assert settled.remember["appearance"] == (fingerprint(source_parts(new)["appearance"]), fingerprint(HAND))
    newer = PlayerText(**{**BACKGROUND.__dict__, "appearance": "Tall."})
    back = plan_background(pasted, newer, settled.remember)
    assert rows_of(back) == [("WRITE", "Background / Appearance")]
    assert body(back.text, "appearance") == "Tall."


def test_never_synced_text_check_says_the_note_keeps_its_own_text():
    plan = synced(note(BACKSTORY="Mine, written by the GM."), BACKGROUND)
    new = PlayerText(**{**BACKGROUND.__dict__, "backstory": "Changed at the source."})
    later = plan_background(plan.text, new, plan.remember)
    assert later.rows == [("CHECK", "Background / Backstory",
                           "the note keeps its own text here and the player changed theirs on D&D Beyond; "
                           "compare them, nothing was written")]


def test_missing_place_wording():
    no_facts = note().replace("**Age:** — · **Height:** — · **Weight:** — · **Eyes:** — · **Hair:** — · "
                              "**Skin:** — · **Faith:** —\n", "")
    no_bonds = no_facts.replace("- **Bonds:** —\n", "")
    plan = synced(no_bonds, BACKGROUND)
    assert ("CHECK", "Background / Appearance / Facts", "the note has no facts line under Appearance; "
            "run the vault upgrade (gma migrate), nothing was written") in plan.rows
    assert ("CHECK", "Background / Personality / Bonds", "the note has no **Bonds:** bullet under Personality; "
            "run the vault upgrade (gma migrate), nothing was written") in plan.rows


def test_a_note_synced_before_dash_escapes_is_brought_up_to_date_once():
    # Synced by a release that left dash runs bare: the note is still exactly what sync wrote, so sync
    # rewrites it in today's escaping, says so once, and is quiet after.
    tale = PlayerText(**{**BACKGROUND.__dict__, "backstory": "Born -- in a forge.\n\n---\n\nLeft it."})
    first = synced(note(), tale)
    old = first.text.replace("\\-\\-\\-", "\\---").replace("\\-\\-", "--")
    assert "\\-" not in body(old, "backstory").replace("\\---", "")
    was = fingerprint(ds.held("backstory", note_parts(old)["backstory"]))
    old_memory = {**first.remember, "backstory": (was, was)}     # the old release's source and note were one text
    again = plan_background(old, tale, old_memory)
    assert rows_of(again) == [("WRITE", "Background / Backstory")]
    assert again.text == first.text
    assert plan_background(again.text, tale, again.remember).rows == []


def test_a_gm_copy_with_bare_dashes_is_left_alone():
    # Text sync did not write (the GM's own copy of the player's words) is never rewritten for escaping.
    tale = PlayerText(**{**BACKGROUND.__dict__, "backstory": "Born -- in a forge."})
    first = synced(note(), tale)
    gm = first.text.replace("Born \\-\\- in a forge.", "Born -- in a forge.")
    memory = {**first.remember, "backstory": (first.remember["backstory"][0], "0" * 16)}
    again = plan_background(gm, tale, memory)
    assert again.rows == [] and again.text == gm


def test_symbol_replacements_are_escaped():
    # (c) (r) (tm) and +- would become © ® ™ ± on the site and change what the player meant.
    assert from_plain("options (a) (b) (c), (R) and (Tm); 5 +- 1") == \
        "options (a) (b) \\(c), \\(R) and \\(Tm); 5 +\\- 1"
    assert from_plain("+-x") == "\\+\\-x"


def test_symbol_replacements_print_as_typed_on_the_site():
    if shutil.which("node") is None or not MARKDOWN_IT.is_dir():
        pytest.skip("node or the publish tool's markdown-it is not available")
    src = "Options (a) (b) (c), (C) (r) (R) (tm) (TM); 5 +- 1, a+-b and +--- c.\n\n+- line\n\n- (c) item"
    shown = render_site(from_plain(src))
    assert " ".join(shown.split()) == " ".join(src.replace("- (c) item", "(c) item").split())


def test_a_note_synced_before_symbol_escapes_is_brought_up_to_date_once():
    tale = PlayerText(**{**BACKGROUND.__dict__, "backstory": "Options (a) (b) (c), give or take +- 1."})
    first = synced(note(), tale)
    old = first.text.replace("\\(c)", "(c)").replace("+\\-", "+-")
    was = fingerprint(ds.held("backstory", note_parts(old)["backstory"]))
    again = plan_background(old, tale, {**first.remember, "backstory": (was, was)})
    assert rows_of(again) == [("WRITE", "Background / Backstory")]
    assert again.text == first.text
    assert plan_background(again.text, tale, again.remember).rows == []


# --- notes synced before the #484 escapes (fix round) ---------------------------------------

def _old_release(tale):
    """A first sync as 1.10.111 wrote it (no #484 escapes), and its memory."""
    text = plan_background(note(), tale, None).text
    old = text
    for new, was in (("\\-\\-\\-", "\\---"), ("\\-\\-", "--"), ("\\(c)", "(c)"), ("+\\-", "+-")):
        old = old.replace(new, was)
    was = fingerprint(ds.held("backstory", note_parts(old)["backstory"]))
    return old, was


def test_a_gm_edited_part_is_not_a_false_player_change_after_the_escaping_change():
    tale = PlayerText(**{**BACKGROUND.__dict__, "backstory": "Born -- in a forge (c) +- 1."})
    old, was = _old_release(tale)
    edited = old.replace("in a forge (c) +- 1.", "in a forge (c) +- 1.\n\nGM: she lies about this.")
    memory = {**plan_background(note(), tale, None).remember, "backstory": (was, was)}
    plan = plan_background(edited, tale, memory)
    assert plan.rows == [] and plan.text == edited
    assert plan.remember["backstory"] == (fingerprint(source_parts(tale)["backstory"]), was)
    assert plan_background(edited, tale, plan.remember).rows == []


def test_the_gms_own_text_is_not_a_false_player_change_after_the_escaping_change():
    tale = PlayerText(**{**BACKGROUND.__dict__, "backstory": "Born -- in a forge."})
    old, was = _old_release(tale)
    own = old.replace("Born -- in a forge.", "My own words.")
    memory = {**plan_background(note(), tale, None).remember, "backstory": (was, ds.GM_TEXT)}
    plan = plan_background(own, tale, memory)
    assert plan.rows == [] and plan.text == own
    assert plan.remember["backstory"] == (fingerprint(source_parts(tale)["backstory"]), ds.GM_TEXT)


def test_a_real_player_change_still_checks_after_the_escaping_change():
    tale = PlayerText(**{**BACKGROUND.__dict__, "backstory": "Born -- in a forge."})
    old, was = _old_release(tale)
    edited = old.replace("Born -- in a forge.", "Born -- in a forge. GM aside.")
    memory = {**plan_background(note(), tale, None).remember, "backstory": (was, was)}
    changed = PlayerText(**{**tale.__dict__, "backstory": "Born -- in a smithy."})
    assert ("CHECK", "Background / Backstory") in rows_of(plan_background(edited, changed, memory))


def test_the_escaping_rewrite_says_so():
    tale = PlayerText(**{**BACKGROUND.__dict__, "backstory": "Born -- in a forge."})
    old, was = _old_release(tale)
    memory = {**plan_background(note(), tale, None).remember, "backstory": (was, was)}
    said = {locus: msg for _, locus, msg in plan_background(old, tale, memory).rows}
    assert said == {"Background / Backstory": "the same words, escaped so they print as typed"}


def test_a_layout_only_player_change_says_it_is_from_dnd_beyond():
    one = PlayerText(**{**BACKGROUND.__dict__, "backstory": "Born in a forge.\nLeft it."})
    two = PlayerText(**{**BACKGROUND.__dict__, "backstory": "Born in a forge.\n\nLeft it."})
    first = synced(note(), one)
    plan = plan_background(first.text, two, first.remember)
    said = {locus: msg for _, locus, msg in plan.rows}
    assert said == {"Background / Backstory": "from D&D Beyond (2 paragraphs)"}
    assert body(plan.text, "backstory") == "Born in a forge.\n\nLeft it."


def test_question_and_comma_runs_print_as_typed_on_the_site():
    assert from_plain("Really???? a,, b ??? c, d") == "Really\\?\\?\\?\\? a\\,\\, b ??? c, d"
    if shutil.which("node") is None or not MARKDOWN_IT.is_dir():
        pytest.skip("node or the publish tool's markdown-it is not available")
    src = "Really???? a,, b,,, c ??? d ?????! e, f"
    assert " ".join(render_site(from_plain(src)).split()) == src


def test_a_gender_list_is_left_alone():
    text = note().replace("gender:\n", "gender:\n- she\n- they\n", 1)
    plan = synced(text, BACKGROUND)
    assert "gender:\n- she\n- they\n" in plan.text and "Female" not in plan.text
    assert ("CHECK", "Frontmatter / gender") in rows_of(plan)
