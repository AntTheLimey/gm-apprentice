#!/usr/bin/env python3
"""Session Plan conformance: the rules session-prep/SKILL.md and
shared/session-principles.md state for the file it writes, made
checkable instead of by-eye.

Read-only companion to vault_check.py for a single Session Plan
markdown file. Stdlib only.

Usage:
  plan_check.py PLAN.md [--headless [--gm-input [intent] [scenes] [spotlight]]]
                [--inventory] [--state] [--json]

Default output: finding rows as `LEVEL<TAB>locus<TAB>message`, then a
`# errors: N  warnings: N  info: N` summary line. `--inventory` prints
`SECTION<TAB>title<TAB>present|absent|placeholder<TAB>words` for each
template H2 in template order instead. `--state` prints the prep-state
comment's tokens as `key<TAB>value`, or `# no prep-state marker`.
`--json` emits `{"findings": [...], "inventory": [...], "state": {...}}`.
Exit 1 if any ERROR finding, else 0 — in every output mode.

Every message starts with its check id. Locus is `<file>:<line>` for a
finding tied to one line, or `<file>:§<Section>` for one tied to a whole
section (a template H2, or a scene's own `### ` title).

Checks, by id, level, and the rule they mechanise:
  type          ERROR    frontmatter `type` must be `session-plan`
                         (session-prep SKILL.md, Plan shape)
  frontmatter   WARNING  `session`/`chapter` present and a wikilink
                         (session-prep SKILL.md, Plan shape)
  sections      ERROR/   ERROR for a missing '## GM Notes', WARNING for
                WARNING  any other template H2
                         (session-prep SKILL.md, Plan shape)
  order         INFO     present template H2s stay in template order
                         (session-prep SKILL.md, Plan shape)
  placeholder   INFO     a template H2's body is still the template's own
                         (session-prep SKILL.md, Plan shape)
  preamble      WARNING  Previously On + Active Threads + NPC Quick
                         Reference + World State <= ~1000 words
                         (SKILL.md preamble discipline comment)
  recap         WARNING  Previously On <= 150 words
                         (SKILL.md preamble discipline comment)
  npc-table     INFO     NPC Quick Reference is a table, one line per NPC
                         (SKILL.md preamble discipline comment)
  scene-length  INFO     a scene over ~1200 words — sanity-check it
                         (SKILL.md preamble discipline comment)
  scene-labels  ERROR    every Planned scene carries Situation and
                         Starts it, every Contingency scene carries
                         Trigger — except a routing/hub scene (a menu,
                         not a scene: a title with (routing) or (hub),
                         `Scene 0`, or a `**Where they can go**` block),
                         which needs neither; the other labels are
                         optional and an absent one is never reported
                         here, but any label that is attempted must be
                         spelled exactly. Label forms, stated once: a
                         block label (NPCs, Treasure, Where they can go,
                         Points to land, If the players..., Complications)
                         is `**X**` or `**X:**` at the left margin; a
                         one-line label (Situation, Place, Starts it,
                         Entities, Handouts) is `**X:**` or `- **X:**`,
                         and `**Place**` with no colon is an error. A
                         legacy
                         Objective/Setup/Behaviours/Behaviors/Branching
                         scene is one row
                         (session-prep SKILL.md, Plan shape)
  no-place      WARNING  a planned scene (not a hub or contingency) has no
                         `**Place:**` line (a link, or plain words) and no
                         scene note with `locations:`: the run sheet will
                         not say where it happens
  no-npcs-block WARNING  a planned scene (not a hub) names an NPC or
                         creature in Entities but has no `**NPCs**` block
                         with a readable `- **[[Name]]:**` line (a lead
                         of two or more links is one person each) and no
                         `**Who:**` line holding a link: the run
                         sheet will show nobody there. Needs a vault; the
                         notes' `type` is read, never guessed
  hub-no-places WARNING  a hub (a `**Where they can go**` block, legacy
                         `**Open to the party**`, or "(hub)" in the title)
                         with neither place bullets (`- **[[Location]]:**`,
                         `- **Plain name:**`) nor pointer bullets
                         (`- words — Scene N`, `- [[Scene note]] ...`); a
                         bold lead with a colon is always a place
  hub-plain-bullet
                WARNING  a hub with at least one place or pointer bullet and also a
                         bullet that is neither a place nor a pointer: the
                         sheet shows that line as a place (a plain line,
                         not a bullet, after a blank line is read as a note)
  hub-place-not-location
                WARNING  a place bullet whose bold lead links a note that
                         is not `type: location` (needs a vault)
  place-not-location
                WARNING  a `**Place:**` line that starts with a link to a
                         note that is not `type: location` (needs a
                         vault): the sheet shows its words, no place
  label-form    WARNING  a scene label with a parenthesis inside the bold
                         (`**NPCs (who is here)**`): the run sheet reads
                         `**NPCs**` or `**NPCs:**` at the left margin
                         (`- **Treasure:**` and the other block labels,
                         bulleted, with or without words after the colon,
                         are read as none)
  if-table-unlabelled
                WARNING  a table whose header starts `Do` or `If`, in a
                         planned scene, not under `**If the players...**`:
                         the run sheet reads Do | Then rows only from
                         there. Other tables are the GM's own, never read
                         or flagged
  foe-no-numbers
                WARNING  a person in the room (the Who line or the NPCs
                         block; Entities is not read) whose note only names a stock creature,
                         or a creature whose note has no stat block:
                         the sheet has no AC or HP for them (needs a
                         vault; in a D&D vault, `gma stat-fill` fixes it)
  contingency-foes
                WARNING  a contingency scene that writes fighters' numbers
                         in its own lines (two stats on one line, or a stat
                         and a skill: `HP 10, SAN 50`, `HP 11, Dodge 25%`)
                         or points at someone else's
                         (`stat the two as [[Mickey Dunne]]`), and names no
                         NPC or creature under `**NPCs**` or `**Who:**`: the
                         sheet makes fight rows only from notes (#827)
                         (the checks above: tools/publish/lib/run-sheet;
                         shape only, never story)
  duration      ERROR/   never estimate scene durations
                WARNING  (shared/session-principles.md, Absolute Rules)
  audit-trail   WARNING  the Plan is an instrument, not an audit trail
                         (shared/session-principles.md, Absolute Rules)
  pc-state      WARNING  Current Status is not transcribed into the Plan
                         (shared/pc-body-structure.md)
  read-aloud    INFO     read-aloud addresses the table, 2-4 sentences,
                         no hedges, no mechanics
                         (shared/session-principles.md; SKILL.md Phase 2)
  table         ERROR    no aliased-link/escaped-pipe table cells
                         (shared/session-principles.md, wiki-link rule;
                         vault_check.table_findings)
  table-gap     WARNING  a table whose header row comes straight under a
                         text line, with no blank line: Obsidian shows it
                         as plain text with pipes (the run sheet still
                         reads its rows). A text, list, quote or callout
                         line above is flagged; a blank line, heading,
                         rule, comment or table row is not. And a plain
                         text line straight under a table's last row,
                         which is read as one more row (#998)
  guess         WARNING  "(apprentice guess" only appears in Open Questions
                         (SKILL.md, Hard Guard)
  hard-guard    ERROR    --headless only: no settled creative spine, every
                         Open Questions line carries the guess marker —
                         except a `**Missing:**` item, a value the vault
                         doesn't record (a fact to ask, not a guess).
                         `--gm-input` says the GM supplied the spine (a
                         scripted or batch prep): the guard's job is to
                         stop an apprentice inventing it, so it is skipped
                         and one INFO row says so. `--gm-input scenes`
                         (or intent, spotlight) names only the parts the
                         GM supplied: those sections may be settled, the
                         rest of the guard still runs
                         (SKILL.md, Hard Guard)
  scene-pointer WARNING  a `### [[Scene]]` pointer the play brief could not
                         follow: no note of that name, a note that is
                         not `type: scene`, or a bare name two chapters
                         share. The vault is the nearest folder above the
                         plan with `_meta`, `_Templates` or a settings
                         file; with none, one INFO row says the check did
                         not run. A plan under `_Templates` is skipped
  backdrop-empty
                WARNING  a scene note a Plan pointer names files a picture
                         under `**Show the players**` but its `backdrop:`
                         is empty (and `no_picture` is not set): the run
                         sheet shows the place's picture instead. Needs a
                         vault (#1096)
  place-mismatch
                WARNING  a Plan scene pointer whose `**Place:** [[X]]`
                         differs from the scene note's own `**Place:**`
                         link (else its `locations:`): the run sheet
                         reads the note. Plain words are not compared.
                         Needs a vault (#1098)
  gaps-stale-note
                WARNING  a `## Gaps & Actions` line that says a note does
                         not exist ("no location note yet", "has no
                         note") when the note it names, by link or by
                         the words leading the line, now exists. A ticked
                         `[x]` line is skipped. Needs a vault (#1098)
  scene-paused  WARNING  a Plan scene pointer whose note is `status:
                         paused`: the note still holds the prep for beats
                         already played, so the sheet opens on last
                         session's scene. Close it as played and point
                         the Plan at a fresh pick-up scene. Needs a
                         vault (#1095)
  scene-unclosed
                WARNING  a Plan scene pointer whose note is still
                         `planned` although the Plan's session has a
                         Wrap-Up (a note of a Wrap-Up type whose
                         `session:` names the same note) and no Plan of a
                         higher session number points at the scene (the
                         Plan's own chapter-aware resolver): wrap-up ends each
                         scene the Plan listed played, paused or
                         dropped. A scene a later Plan carries on is not
                         flagged. Needs a vault (#1101)
  prep-state    INFO/    a resumable prep-state marker exists and parses
                WARNING  (SKILL.md, Resumable prep)
"""

from __future__ import annotations

import argparse
import json
import re
import sys
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Callable, Iterator

sys.path.insert(0, str(Path(__file__).resolve().parent))
import vaultlib as vl                                  # noqa: E402
import vault_check as vc                                # noqa: E402


@dataclass
class Finding:
    id: str
    level: str
    locus: str
    message: str

    @property
    def row(self) -> str:
        return f"{self.level}\t{self.locus}\t{self.message}"


# --------------------------------------------------------------------------
# Template shape
# --------------------------------------------------------------------------

# skills/session-prep/SKILL.md, Plan shape (and the shipped template), in
# template order. Title match is casefold with a trailing "..."/"…"
# tolerated (see `_norm_title`).
TEMPLATE_SECTIONS: tuple[str, ...] = (
    "Session Intent",
    "Session Overview",
    "GM Notes",
    "Prior Prep Review",
    "Previously On...",
    "Active Threads",
    "NPC Quick Reference",
    "World State",
    "Planned Scenes",
    "Contingency Scenes",
    "Handouts & Props",
    "Session End Objectives",
    "PC Roster & Arcs",
    "Touchpoint Plan",
    "Spotlight Forecast",
    "Open Questions",
    "Gaps & Actions",
)

PREAMBLE_TITLES: tuple[str, ...] = (
    "Previously On...", "Active Threads", "NPC Quick Reference",
    "World State",
)
RECAP_TITLE = "Previously On..."
NPC_TABLE_TITLE = "NPC Quick Reference"
PLANNED_SCENES_TITLE = "Planned Scenes"
CONTINGENCY_SCENES_TITLE = "Contingency Scenes"
OPEN_QUESTIONS_TITLE = "Open Questions"

# "Session-running sections" = every H2 except these five (SKILL.md /
# session-principles.md). A section not in TEMPLATE_SECTIONS at all (a
# GM's own heading) still counts as session-running.
SESSION_RUNNING_EXCLUDE = {
    "gm notes", "prior prep review", "open questions", "gaps & actions",
    "planned vs played",
}

# `placeholder`: a template H2's body is placeholder when it is empty, or
# consists only of bracketed `[...]` lines / HTML comments, or contains one
# of the template's own descriptive sentences verbatim. `Planned vs Played`
# is exempt from *reporting* (it is legitimately blank until wrap-up) but
# still detected for `--inventory`.
PLACEHOLDER_PHRASES: tuple[str, ...] = (
    "Narrative recap from session-wrapup",
    "Carry-forward, stale threads",
    "In-game date, location, active threats",
    "Per-PC: arc stage",
    "Per-PC touchpoint assignments",
    "Per-PC estimated spotlight share",
    "Per-PC role and moment",
    "Per-PC hook on the table",
    "Missing entities, stale files",
    "Left blank during prep",
    "Same structure",
)
# Planned vs Played left the template in 1.12.11 (nothing filled it); an
# older Plan's blank one is not reported.
PLACEHOLDER_EXEMPT_FROM_REPORTING = {"planned vs played"}
# A template table's example row. The section is placeholder only while
# that row is the table's sole data row and nothing but `[...]` guidance
# sits beside it — a GM keeps the guidance and adds rows, and may leave
# the example row behind.
EXAMPLE_ROW_PHRASES: tuple[str, ...] = ("What it says, who hands it over",)
_TABLE_SEPARATOR_RE = re.compile(r"\|?[\s:|-]+\|?")

# The Plan scene skeleton: inline labels are `**Label:**` on their own
# line; block labels are `**Label**` (optional trailing text before the
# closing `**`) followed by bullets, a checklist, or a table.
# The Plan has no `**Type:**` line (#759): nothing read the scene types it
# named. An old Plan's `**Type:** transition` still marks a routing scene.
#
# One minimum for all types (2026-09-14, docs/scene-design-research.md):
# only SCENE_LABELS_REQUIRED is demanded of the scene itself. Six prep
# traditions across five systems were surveyed and none prescribes a
# uniform mandatory scene shape — a routing scene, a GUMSHOE Sub-Plot and
# an Angry GM "no-fail scene" are all legitimately near-empty. The rest of
# the labels are tools, offered and not demanded, and a scene that omits
# one is finished, not incomplete. A label that is *attempted* and
# mistyped is still an error: that is a typo, not an omission.
#
# Two lines are the exception, by the GM's word (2026-11-19): `**Place:**`
# and an `**NPCs**` block are expected on a planned scene that has a place
# or people, because the run sheet is built from them and prep fixes every
# warning in its own draft. `no-place` and `no-npcs-block` say so; they
# are warnings, never errors, and a hub or contingency owes neither.
SCENE_LABELS_INLINE: tuple[str, ...] = (
    "Situation", "Place", "Starts it", "Entities", "Handouts")
SCENE_LABELS_BLOCK: tuple[str, ...] = (
    "NPCs", "Where they can go", "Points to land", "If the players...",
    "Treasure", "Complications")
SCENE_LABELS: tuple[str, ...] = SCENE_LABELS_INLINE + SCENE_LABELS_BLOCK
SCENE_LABELS_REQUIRED: frozenset[str] = frozenset({"Situation", "Starts it"})
CONTINGENCY_LABELS: tuple[str, ...] = ("Trigger", "Then")
CONTINGENCY_LABELS_REQUIRED: frozenset[str] = frozenset({"Trigger"})
# Every required label, whichever skeleton a scene is being judged against.
_REQUIRED_LABELS: frozenset[str] = (
    SCENE_LABELS_REQUIRED | CONTINGENCY_LABELS_REQUIRED)
# `Trigger` is inline (colon); `Then` is block (bullets, no colon).
_INLINE_LABELS: frozenset[str] = frozenset(SCENE_LABELS_INLINE) | {"Trigger"}

# A scene written in the pre-1.9.12 prose skeleton — detected only when
# none of SCENE_LABELS_INLINE is present, so a modern scene that happens
# to mention one of these words in passing is never misidentified.
LEGACY_SCENE_LABELS: frozenset[str] = frozenset(
    {"Objective", "Setup", "Behaviours", "Behaviors", "Branching"})

SECTION_ERROR_TITLES: frozenset[str] = frozenset({"GM Notes"})

DURATION_RANGE_RE = re.compile(
    r"\b\d+\s*[-–—]\s*\d+\s*(?:min|mins|minutes|hours?|hrs?)\b",
    re.IGNORECASE)
DURATION_TILDE_RE = re.compile(
    r"~\s*\d+\s*(?:min|mins|minutes|hours?|hrs?)\b", re.IGNORECASE)
DURATION_BARE_RE = re.compile(r"\b\d+\s*(?:minutes|mins)\b", re.IGNORECASE)
# Time left or gone on the session's own clock ("15 minutes left", "an
# hour in") is the GM's pacing trigger, not a scene estimate (#726).
SESSION_CLOCK_RE = re.compile(
    r"\s*(?:of\s+(?:play|the\s+session|session|game)\s+)?"
    r"(?:(?:are|is|have|has)\s+(?:been\s+)?)?"
    r"(?:left|to go|remaining|into|gone|elapsed|before the end"
    # A bare "in" counts only where the phrase ends ("30 minutes in, the
    # bell"), so "20 minutes in total" stays an estimate.
    r"|in(?=\s*(?:[,.;:)!?—–]|$)))",
    re.IGNORECASE)

AUDIT_TRAIL_PHRASES: tuple[str, ...] = (
    "formally dropped", "this plan revises", "this plan supersedes",
    "noted here only", "deliberate silence", "that is now wrong",
    "as previously noted", "changelog",
)

PC_STATE_RE = re.compile(
    r"^\*\*(Location|Condition|Carrying|Open threads|"
    r"Knows \(exclusive\)):\*\*")

HEDGE_RE = re.compile(
    r"\b(perhaps|seems? to|might|possibly|you feel|you notice|"
    r"you realise|you realize)\b", re.IGNORECASE)
MECHANICAL_RE = re.compile(
    r"\broll\b|\bcheck\b|\bDC\s?\d|\bSAN\b|\bd\d+\b|\bmodifier\b|"
    r"\bskill\b|Spot Hidden|Perception", re.IGNORECASE)

GUESS_RE = re.compile(r"\(apprentice guess", re.IGNORECASE)
GUARD_MARKER_RE = re.compile(
    r"\(apprentice guess\s*[-–—]\s*confirm\)", re.IGNORECASE)
# An Open Questions item naming a value a planned scene turns on that the
# vault doesn't record (`- [ ] **Missing:** the Count's POW, for the
# opposed roll`): a fact for the GM to supply, not an invented plot call,
# so it needs no guess marker. Never a PC's HP or SAN: players keep those.
MISSING_ITEM_RE = re.compile(
    r"^(?:[-*]|\d+\.)\s+(?:\[[ xX]\]\s+)?\*\*Missing:\*\*")
GUARD_SECTIONS: tuple[str, ...] = (
    "Session Intent", PLANNED_SCENES_TITLE, "Spotlight Forecast",
)
# `--gm-input` names for the guard sections, in GUARD_SECTIONS order.
GM_INPUT_PARTS: dict[str, str] = dict(zip(
    ("intent", "scenes", "spotlight"), GUARD_SECTIONS))


def gm_input_parts(values: list[str] | None) -> bool | frozenset[str]:
    """`--gm-input`'s meaning: False when it is absent, True when bare (the
    GM supplied the whole spine), else the guard sections its parts name.
    Parts may be spaced or comma-separated; an unknown one is a ValueError
    naming the parts there are."""
    if values is None:
        return False
    if not values:
        return True  # bare: the whole spine
    parts = [p.casefold() for v in values for p in re.split(r"[,\s]+", v) if p]
    if not parts:  # `--gm-input ""` from an empty variable: not "all three"
        raise ValueError(f"--gm-input: no part given (name "
                         f"{', '.join(GM_INPUT_PARTS)}, or none for all)")
    bad = [p for p in parts if p not in GM_INPUT_PARTS]
    if bad:
        raise ValueError(f"--gm-input: no part {', '.join(map(repr, bad))} "
                         f"(choose from {', '.join(GM_INPUT_PARTS)})")
    return frozenset(GM_INPUT_PARTS[p] for p in parts)
# A list item opener: `- `, `* `, or `1. `. A hard-wrapped continuation
# line carries none of these and belongs to the item above it.
LIST_MARKER_RE = re.compile(r"^(?:[-*]|\d+\.)\s+")
PREP_STATE_RE = re.compile(r"<!--\s*prep-state:\s*(.*?)-->", re.DOTALL)
# key=value, where a value may be a `[...]`/`(...)` group carrying
# internal spaces (SKILL.md's own worked example:
# `open=[Freddy beat?]`) or a plain whitespace-delimited token.
PREP_STATE_TOKEN_RE = re.compile(
    r"(\w[\w-]*)=(\[[^\]]*\]|\([^)]*\)|\S+)")


# --------------------------------------------------------------------------
# Small helpers shared by several checks
# --------------------------------------------------------------------------


def _norm_title(title: str) -> str:
    """Casefold, trailing '...'/'…' tolerated."""
    return re.sub(r"(\.\.\.|…)\s*$", "", title.strip()).strip().casefold()


def _bracket_only_line(line: str) -> bool:
    s = re.sub(r"^[-*]\s+", "", line.strip())
    # A bullet that is a wikilink (`- [[Nowhere Inn]]`) is content.
    return not s.startswith("[[") and bool(re.fullmatch(r"\[.*\]\.?", s))


def _is_placeholder_body(body: str) -> bool:
    stripped = re.sub(r"<!--.*?-->", "", body, flags=re.DOTALL).strip()
    if not stripped:
        return True
    lines = [ln for ln in stripped.splitlines() if ln.strip()]
    rows = [ln.strip() for ln in lines if ln.lstrip().startswith("|")]
    if any(p in row for row in rows for p in EXAMPLE_ROW_PHRASES):
        data = [r for r in rows if not _TABLE_SEPARATOR_RE.fullmatch(r)][1:]
        prose = "\n".join(ln for ln in lines
                          if not ln.lstrip().startswith("|"))
        prose = re.sub(r"\[[^\[\]]*\]", "", prose).strip()
        return not prose and all(
            any(p in r for p in EXAMPLE_ROW_PHRASES) for r in data)
    if lines and all(_bracket_only_line(ln) for ln in lines):
        return True
    # The template's bracketed guidance, kept above what the GM wrote, is
    # not what makes the section a placeholder: only the rest is read.
    low = "\n".join(ln for ln in lines
                    if not _bracket_only_line(ln)).casefold()
    return any(phrase.casefold() in low for phrase in PLACEHOLDER_PHRASES)


def _by_norm_title(text: str) -> dict[str, tuple[int, str, str]]:
    """norm(title) -> (lineno, raw title, body), first occurrence wins."""
    out: dict[str, tuple[int, str, str]] = {}
    for lineno, _level, title, body in vl.sections(text):
        norm = _norm_title(title)
        if norm not in out:
            out[norm] = (lineno, title, body)
    return out


def _walk_body(states: list[vl.LineState]
              ) -> Iterator[tuple[int, str, str | None, bool, bool]]:
    """(lineno, line, current-H2-title, in_code, is_heading) for every body
    line — the current H2 is the nearest preceding level-2 heading outside
    a code fence, None before the first one. Takes `scan_body`'s own
    output (computed once in `run_checks` and shared by every
    line-oriented check) rather than re-scanning the file per check."""
    current: str | None = None
    for state in states:
        is_heading = state.heading is not None
        if is_heading and state.heading is not None and state.heading[0] == 2:
            current = state.heading[1]
        yield state.lineno, state.line, current, state.in_code, is_heading


def _is_session_running(section_title: str | None) -> bool:
    if section_title is None:
        return True
    return _norm_title(section_title) not in SESSION_RUNNING_EXCLUDE


def find_prep_state(text: str) -> tuple[int, str] | None:
    """(lineno of the comment, raw token text inside it), or None."""
    m = PREP_STATE_RE.search(text)
    if not m:
        return None
    lineno = text[:m.start()].count("\n") + 1
    return lineno, m.group(1).strip()


def _tokenize_prep_state(raw: str) -> tuple[dict[str, str], list[str]]:
    """(key -> value pairs, malformed leftover fragments).

    A value is either a `[...]`/`(...)` group — which may carry internal
    spaces, as in SKILL.md's own worked example `open=[Freddy beat?]` —
    or a plain whitespace-delimited token. Anything sitting between or
    after the recognised `key=value` tokens that isn't pure whitespace
    is malformed and reported as such.
    """
    tokens: dict[str, str] = {}
    bad: list[str] = []
    pos = 0
    for m in PREP_STATE_TOKEN_RE.finditer(raw):
        bad.extend(raw[pos:m.start()].split())
        tokens[m.group(1)] = m.group(2)
        pos = m.end()
    bad.extend(raw[pos:].split())
    return tokens, bad


def parse_prep_state_tokens(raw: str) -> dict[str, str]:
    """Well-formed `key=value` tokens only — malformed ones are the
    `prep-state` WARNING's job, not this parser's."""
    tokens, _bad = _tokenize_prep_state(raw)
    return tokens


# --------------------------------------------------------------------------
# Checks
# --------------------------------------------------------------------------


def check_type(rel: str, fm: dict[str, Any]) -> list[Finding]:
    value = fm.get("type")
    if value != "session-plan":
        shown = value if isinstance(value, str) and value else "(missing)"
        return [Finding("type", "ERROR", f"{rel}:1",
                        f"type: frontmatter type is '{shown}', not "
                        f"'session-plan'")]
    return []


def check_frontmatter_links(rel: str, fm: dict[str, Any]) -> list[Finding]:
    findings = []
    for field in ("session", "chapter"):
        if not vl.wikilink_target(fm.get(field)):
            findings.append(Finding(
                "frontmatter", "WARNING", f"{rel}:1",
                f"frontmatter: '{field}' is missing or not a wikilink"))
    return findings


def check_sections(rel: str, by_norm: dict[str, tuple[int, str, str]]
                   ) -> list[Finding]:
    findings = []
    for title in TEMPLATE_SECTIONS:
        if _norm_title(title) in by_norm:
            continue
        if title in SECTION_ERROR_TITLES:
            findings.append(Finding(
                "sections", "ERROR", f"{rel}:§{title}",
                f"sections: missing '## {title}' — required; every "
                "Keeper-facing section lives under it"))
        else:
            findings.append(Finding(
                "sections", "WARNING", f"{rel}:§{title}",
                f"sections: missing '## {title}'"))
    return findings


def check_order(rel: str, by_norm: dict[str, tuple[int, str, str]]
               ) -> list[Finding]:
    template_norms = [_norm_title(t) for t in TEMPLATE_SECTIONS]
    template_set = set(template_norms)
    present_in_doc = sorted(
        ((lineno, norm) for norm, (lineno, _t, _b) in by_norm.items()
         if norm in template_set),
        key=lambda pair: pair[0])
    actual = [norm for _lineno, norm in present_in_doc]
    expected = [n for n in template_norms if n in by_norm]
    if actual == expected:
        return []
    # actual and expected are always the same permutation of the same
    # set (every present template section, once each), so a mismatch
    # guarantees a differing pair at some zipped position.
    bad_norm = next(a for a, e in zip(actual, expected) if a != e)
    _lineno, title, _body = by_norm[bad_norm]
    return [Finding(
        "order", "INFO", f"{rel}:§{title}",
        f"order: '## {title}' appears out of template order")]


def check_placeholder(rel: str, by_norm: dict[str, tuple[int, str, str]]
                      ) -> list[Finding]:
    findings = []
    for title in TEMPLATE_SECTIONS:
        norm = _norm_title(title)
        if norm in PLACEHOLDER_EXEMPT_FROM_REPORTING or norm not in by_norm:
            continue
        _lineno, raw_title, body = by_norm[norm]
        if _is_placeholder_body(body):
            findings.append(Finding(
                "placeholder", "INFO", f"{rel}:§{raw_title}",
                f"placeholder: '## {raw_title}' still holds template "
                f"placeholder content"))
    return findings


def check_preamble(rel: str, by_norm: dict[str, tuple[int, str, str]]
                   ) -> list[Finding]:
    total = 0
    for title in PREAMBLE_TITLES:
        norm = _norm_title(title)
        if norm in by_norm:
            total += vl.word_count(by_norm[norm][2])
    if total > 1000:
        return [Finding(
            "preamble", "WARNING", f"{rel}:§{PREAMBLE_TITLES[0]}",
            f"preamble: Previously On... + Active Threads + NPC Quick "
            f"Reference + World State = {total} words (budget ~1000)")]
    return []


def check_recap(rel: str, by_norm: dict[str, tuple[int, str, str]]
               ) -> list[Finding]:
    norm = _norm_title(RECAP_TITLE)
    if norm not in by_norm:
        return []
    wc = vl.word_count(by_norm[norm][2])
    if wc > 150:
        return [Finding(
            "recap", "WARNING", f"{rel}:§{RECAP_TITLE}",
            f"recap: Previously On... is {wc} words (budget <=150)")]
    return []


def check_npc_table(rel: str, by_norm: dict[str, tuple[int, str, str]]
                    ) -> list[Finding]:
    norm = _norm_title(NPC_TABLE_TITLE)
    if norm not in by_norm:
        return []
    _lineno, _title, body = by_norm[norm]
    non_table = [ln for ln in body.splitlines()
                if ln.strip() and not ln.strip().startswith("|")]
    if len(non_table) > 2:
        return [Finding(
            "npc-table", "INFO", f"{rel}:§{NPC_TABLE_TITLE}",
            f"npc-table: NPC Quick Reference has {len(non_table)} "
            f"non-table lines (one line per NPC)")]
    return []


def _is_inline_label(label: str) -> bool:
    return label in _INLINE_LABELS


def _label_present(body: str, label: str, colon: bool = True) -> bool:
    if label == "If the players...":
        return bool(re.search(
            r"^\*\*If the players(?:\.{3}|…)?:?\*\*", body, re.MULTILINE))
    if _is_inline_label(label):
        return bool(re.search(
            rf"^(?:[-*+]\s+)?\*\*{re.escape(label)}:\*\*", body,
            re.MULTILINE))
    # Block label: `**X**` or `**X:**`, or the label plus an optional
    # parenthetical (`**Complications (drop when the scene sags)**`).
    # Anything else after the label — a period, free text with no
    # parens — is a near miss, not a match, so `_label_near_miss`
    # stays reachable instead of this pattern swallowing it first.
    return bool(re.search(
        rf"^\*\*{re.escape(label)}(?:\s*\([^*\n]*\))?{':?' if colon else ''}\*\*", body,
        re.MULTILINE))


def _label_near_miss(body: str, label: str) -> str | None:
    if label == "If the players...":
        # The ellipsis is part of the label, so `re.escape(label)` below
        # would only ever find `**If the players...:**`. The label is read
        # with three dots, `…` or none, with or without a colon.
        # A short ellipsis (`**If the players.**`) is a typo, not the
        # label: `_label_present` requires all three dots, so without a
        # near miss here an optional label would go unreported.
        for pattern in (r"^\*\*If the players(?:\.{1,3}|…)?\s*;\*\*",
                        r"^\*\*If the players\.{1,2}\*\*",
                        r"^If the players(?:\.{1,3}|…)?\s*:"):
            m = re.search(pattern, body, re.MULTILINE)
            if m:
                return m.group(0)
        return None
    esc = re.escape(label)
    patterns = [rf"^\*\*{esc}\.\*\*", rf"^\*\*{esc};\*\*"]
    if _is_inline_label(label):
        patterns.append(rf"^\*\*{esc}\*\*")
    patterns.append(rf"^{esc}:")
    for pattern in patterns:
        m = re.search(pattern, body, re.MULTILINE)
        if m:
            return m.group(0)
    return None


_LEGACY_LABEL_RE = re.compile(r"^\*\*(\w+):\*\*")

# `Entities` is common furniture to both the pre-1.9.12 prose skeleton and
# the enumerated one, so its presence alone is no evidence of the modern
# skeleton and never gates legacy detection off.
_COMMON_FURNITURE_LABELS: frozenset[str] = frozenset({"Entities"})


def _legacy_scene(body: str, labels: tuple[str, ...]) -> list[str]:
    """The pre-1.9.12 prose labels a scene carries, or `[]` if it is not
    a legacy scene at all.

    The gate is the scene's *own* expected label set — planned or
    contingency, as passed. Gating on the planned skeleton's opening pair
    alone reported a well-formed Contingency scene as legacy the moment
    it carried a stray `**Setup:**` line, and skipped its Trigger/Then
    roll call to say so.
    """
    gate = [lb for lb in labels if lb not in _COMMON_FURNITURE_LABELS]
    # `**Complications:**` is also a legacy prose label, so the colon form
    # of a block label is no evidence of the modern skeleton here.
    if any(_label_present(body, label, colon=False) for label in gate):
        return []
    found: list[str] = []
    for line in body.splitlines():
        m = _LEGACY_LABEL_RE.match(line.strip())
        if m and m.group(1) in LEGACY_SCENE_LABELS and m.group(1) not in found:
            found.append(m.group(1))
    return found


# A routing or hub scene is standing state, available tools and what the
# world does regardless of the PCs — a menu, not a scene, so it has no
# Situation to state and nobody to start it (#205; the Alexandrian's
# "Tools, Not Contingencies"). Recognised by its own words, never by
# being short: a title naming it, or Scene 0 (or, in a Plan written before
# 1.12.83, the `**Type:** transition` line the Plan then had).
# The marker is the parenthesised word — "(routing)" or "(hub)" — because a
# bare "hub" or "routing" is as likely a place or a topic ("The Hub",
# "Routing the refugees") as a menu.
_ROUTING_TITLE_RE = re.compile(r"\((?:routing|hub)\)|^Scene\s+0\b", re.I)


def _is_routing_scene(body: str, scene_title: str) -> bool:
    if _ROUTING_TITLE_RE.search(scene_title):
        return True
    # A `**Where they can go**` block makes a hub, whatever its title says.
    if any(_WHERE_HEAD_RE.match(ln) for ln in _unfenced(body)):
        return True
    m = re.search(r"\*\*Type:\*\*\s*([^\n]+)", body)
    if m is None:
        return False
    return re.split(
        r"[.\n]", m.group(1).strip())[0].strip().casefold() == "transition"


# A Planned Scenes block titled by one wikilink points at a scene note,
# where the labels live: none are demanded here. A Contingency block keeps
# its Trigger whatever its title.
POINTER_TITLE_RE = re.compile(r"\[\[[^\[\]]+\]\]")


def is_pointer_title(title: str) -> bool:
    return POINTER_TITLE_RE.fullmatch(title.strip()) is not None


def _scene_findings(rel: str, body: str, scene_title: str,
                    labels: tuple[str, ...]) -> list[Finding]:
    findings: list[Finding] = []
    if labels == SCENE_LABELS and is_pointer_title(scene_title):
        return findings
    routing = labels == SCENE_LABELS and _is_routing_scene(body, scene_title)
    locus = f"{rel}:§{scene_title}"
    legacy_found = _legacy_scene(body, labels)
    if legacy_found:
        rewrite_as = " / ".join(
            lbl for lbl in labels if lbl in _REQUIRED_LABELS)
        findings.append(Finding(
            "scene-labels", "ERROR", locus,
            f"scene-labels: '{scene_title}' uses the pre-1.9.12 prose "
            f"skeleton ({', '.join(legacy_found)}) — rewrite as "
            f"{rewrite_as}"))
    else:
        for label in labels:
            if _label_present(body, label):
                continue
            block = not _is_inline_label(label)
            shown = f"**{label}**" if block else f"**{label}:**"
            near = _label_near_miss(body, label)
            if near is not None:
                # Attempted but mistyped — a typo in any label, required
                # or not, is worth naming.
                findings.append(Finding(
                    "scene-labels", "ERROR", locus,
                    f"scene-labels: '{scene_title}' has {near!r} — write "
                    f"'{shown}'"))
            elif label in _REQUIRED_LABELS and not routing:
                findings.append(Finding(
                    "scene-labels", "ERROR", locus,
                    f"scene-labels: '{scene_title}' is missing {shown}"))
    wc = vl.word_count(body)
    if wc > 1200:
        findings.append(Finding(
            "scene-length", "INFO", locus,
            f"scene-length: '{scene_title}' is {wc} words — confirm the "
            f"length is load-bearing"))
    return findings


def check_scenes(rel: str, by_norm: dict[str, tuple[int, str, str]]
                 ) -> list[Finding]:
    findings: list[Finding] = []
    planned = by_norm.get(_norm_title(PLANNED_SCENES_TITLE))
    if planned is not None:
        for scene_title, scene_body in vl.h3_blocks(planned[2]):
            findings.extend(
                _scene_findings(rel, scene_body, scene_title, SCENE_LABELS))
    contingency = by_norm.get(_norm_title(CONTINGENCY_SCENES_TITLE))
    if contingency is not None:
        for scene_title, scene_body in vl.h3_blocks(contingency[2]):
            findings.extend(_scene_findings(
                rel, scene_body, scene_title, CONTINGENCY_LABELS))
    return findings


# --------------------------------------------------------------------------
# What the run sheet reads (tools/publish/lib/run-sheet/beats.js). Shape only:
# each warning names what the sheet will lack, and none asks anything of the
# story.
# --------------------------------------------------------------------------

RUN_SHEET_CHECKS: tuple[str, ...] = (
    "no-place", "no-npcs-block", "hub-no-places", "hub-plain-bullet",
    "hub-place-not-location",
    "place-not-location", "label-form", "if-table-unlabelled", "foe-no-numbers",
    "contingency-foes")

_SCENE_N_RE = re.compile(r"^\s*scene\s+\d+\s*:\s*", re.I)
_HUB_MARK_RE = re.compile(r"\s*\((?:hub|routing)\)\s*", re.I)
_TITLE_NOTE_RE = re.compile(r"\[\[([^\[\]]+)\]\]")
_FENCE_RE = re.compile(r"^\s*(```|~~~)")
_PLACE_LINE_RE = re.compile(r"^(?:[-*+]\s+)?\*\*Place:\*\*[ \t]*\S")
# A Place line that starts with a link: the link is the place, any words
# after it are the sheet's words about it.
_PLACE_LINK_FIRST_RE = re.compile(
    r"^(?:[-*+]\s+)?\*\*Place:\*\*[ \t]*\[\[([^\[\]]+)\]\]")
_ENTITIES_LINE_RE = re.compile(r"^(?:[-*+]\s+)?\*\*Entities:\*\*[ \t]*(.*)$")
_WHO_LINE_RE = re.compile(r"^(?:[-*+]\s+)?\*\*Who:\*\*[ \t]*\S")
_NPCS_HEAD_RE = re.compile(r"^\*\*NPCs:?\*\*[ \t]*$")
_NPC_LINE_RE = re.compile(
    r"^[-*+]\s+\*\*(?:\[\[[^\]]+\]\]|[^*\[\]\n(]+?[\s:]*(?:\([^)\n]*\))?[\s:]*\*\*)")
_FIELD_BULLET_RE = re.compile(r"^[-*+]\s+\*\*([^*\n]+?):?\*\*")
# A reinforcements cue in an NPCs block (`- **Arriving, start of round 3:**
# [[Sister Wren]] and four Brothers`): a plain bold lead opening with a cue
# word or holding `round N`, with npc or creature links after it. The sheet
# reads it as an arrival, never a person. beats.js holds the same rule.
_CUE_LINE_RE = re.compile(r"^[-*+]\s+\*\*([^*\[\]\n]+?)\*\*:?[ \t]*(.*)$")
_CUE_LEAD_RE = re.compile(
    r"^(?:arriv(?:es?|ing)\b|enter|reinforcements?\b|later\b|when\b|after\b"
    r"|at round\b|on round\b)|\bround\s+\d+", re.I)


def _is_cue_line(line: str, index: VaultIndex) -> bool:
    m = _CUE_LINE_RE.match(line)
    if m is None or not _CUE_LEAD_RE.search(m.group(1).strip().rstrip(": ")):
        return False
    return any((kinds := index.types(k)) is not None and kinds & _NPC_TYPES
               for k in _LINK_RE.findall(m.group(2)))


def _field_bullet(line: str) -> bool:
    """A bullet led by a label the scene reads itself (`- **Place:** …`):
    never a person in an NPCs block."""
    m = _FIELD_BULLET_RE.match(line)
    return m is not None and m.group(1).strip().rstrip(".…").casefold() in {
        *_KNOWN_LABEL_NORMS, "who", "type"}


_WHERE_HEAD_RE = re.compile(
    r"^\*\*(?:Where they can go|Open to the party):?\*\*[ \t]*"
    r"(?:\([^)]*\))?[ \t]*$", re.I)
_PLACE_BULLET_RE = re.compile(r"^[-*+]\s+\*\*([^*\n]+?)\*\*")
# A pointer bullet leads to another scene: it ends `— Scene N` (a parenthesis
# or up to three words may follow, `— Scene 3 (locked)`; a comma or a
# closing `(Scene 3)` serves too), or its lead (a bold lead, or a bare link
# first) links a note of type scene. A bold lead that ends so is a pointer
# too (`- **Cellar door** — Scene 3`), unless it links a location note: that
# bullet is a place whatever its words end in. A bold lead with a colon
# (`- **Great hall:** …, Scene 1 ended here`) is a place whatever its tail
# says; only a scene-typed lead link makes it a pointer. Any other bullet
# led by a bold name or a link is a place; a link to a note of unknown type
# (no vault, or no such note) is a place. tools/publish/lib/run-sheet/beats.js
# holds the same rule. A routing line (`- When the wandering winds down:
# [[Lucan's Call]]`: no bold colon lead, and every link it holds is a scene
# note) is a pointer too.
_POINTER_BULLET_RE = re.compile(
    r"^[-*+]\s+.*(?:[—–-]\s*|,\s*)Scenes?\s+\d+"
    r"(?:\s*\([^)]*\)|,?\s+\S+(?:\s+\S+){0,2})?[\s.]*$"
    r"|^[-*+]\s+.*\(\s*Scenes?\s+\d+\s*\)[\s.]*$")
_COLON_LEAD_RE = re.compile(r"^[-*+]\s+\*\*[^*\n]+?(?::\*\*|\*\*:)")
_BARE_LINK_LEAD_RE = re.compile(r"^[-*+]\s+\[\[([^\[\]]+)\]\]")
_LINK_RE = re.compile(r"(?<!!)\[\[([^\[\]]+)\]\]")
_IF_LABEL_RE = re.compile(r"^\*\*If the players", re.I)
_BOLD_HEAD_RE = re.compile(r"^(?:[-*+]\s+)?\*\*[^*\n]+\*\*")
# A scene label with a parenthesis inside its bold: the reader finds none.
_BLOCK_LABEL_NORMS: frozenset[str] = frozenset(
    n.rstrip(".…").casefold() for n in SCENE_LABELS_BLOCK)
# A block label written as a bullet, with or without words after it: the
# sheet reads a block head only at the left margin.
_BULLET_BLOCK_HEAD_RE = re.compile(
    r"^[-*+]\s+\*\*(?P<name>[^*\n]+?):?\*\*:?(?:[ \t].*)?$")
_PAREN_LABEL_RE = re.compile(
    r"^(?:[-*+]\s+)?\*\*(?P<name>[^*\n(]+?)\s*\([^)*\n]*\)\s*:?\*\*")
_KNOWN_LABEL_NORMS: frozenset[str] = frozenset(
    {n.rstrip(".…").casefold() for n in (
        *SCENE_LABELS, *CONTINGENCY_LABELS, "Open to the party")})
_INLINE_LABEL_NORMS: frozenset[str] = frozenset(
    n.casefold() for n in _INLINE_LABELS)
_NPC_TYPES = frozenset({"npc", "creature"})


def _public_lines(body: str) -> list[str]:
    """The lines of a note body outside its gm-only fences."""
    out: list[str] = []
    open_, at = False, 0
    for m in vl.GM_MARKER_RE.finditer(body):
        if bool(m.group(1)) != open_:
            continue
        if not open_:
            out.extend(body[at:m.start()].splitlines())
        open_, at = not open_, m.end()
    if not open_:
        out.extend(body[at:].splitlines())
    return out


class VaultIndex:
    """A vault's notes by normalised name (file stem or alias), read once and
    only when a check needs a note's type. Without a vault every lookup is
    None: the type checks are skipped, never guessed."""

    def __init__(self, vault: Path | None) -> None:
        self.vault = vault
        self._by_name: dict[str, list[dict[str, Any]]] | None = None
        self._bodies: dict[str, list[str]] = {}
        self._texts: dict[str, list[tuple[str, str]]] | None = None
        self._major: set[str] | None = None
        self._system: str | None = None
        self._system_read = False

    def notes(self, link: str) -> list[dict[str, Any]] | None:
        """Frontmatter of each note the link names; None with no vault."""
        if self.vault is None:
            return None
        if self._by_name is None:
            self._by_name = {}
            for rel, text in vl.vault_files(self.vault):
                fm = vl.extract_frontmatter(text) or {}
                for name in (Path(rel).stem, *vl.link_aliases(fm)):
                    key = vl.normalize(name)
                    self._by_name.setdefault(key, []).append(fm)
                    self._bodies.setdefault(key, []).append(vl.body_of(text))
        return self._by_name.get(vl.link_target(link), [])

    def public_lines(self, link: str) -> list[str]:
        """The lines of each note a link names that sit outside its
        gm-only fences, as the run sheet reads a scene note's own text."""
        if not self.notes(link):
            return []
        out: list[str] = []
        for body in self._bodies.get(vl.link_target(link), []):
            out.extend(_public_lines(body))
        return out

    def types(self, link: str) -> set[str] | None:
        """The `type`s of the notes a link names; None when the vault is
        unknown or holds no such note (a missing link is not this check's)."""
        found = self.notes(link)
        return ({vl.entity_type(fm).strip().casefold() for fm in found}
                if found else None)

    def foes(self, link: str) -> list[tuple[str, str]]:
        """(path, text) of each NPC or creature note a link names; empty
        with no vault."""
        if self.vault is None:
            return []
        if self._texts is None:
            self._texts = {}
            for rel, text in vl.vault_files(self.vault):
                fm = vl.extract_frontmatter(text) or {}
                if vl.entity_type(fm).strip().casefold() not in _NPC_TYPES:
                    continue
                for name in (Path(rel).stem, *vl.link_aliases(fm)):
                    self._texts.setdefault(
                        vl.normalize(name), []).append((rel, text))
        return self._texts.get(vl.link_target(link), [])

    def major(self, note: str) -> bool:
        """Whether the note is a companion or a key NPC (npc_stats' rule)."""
        if self.vault is None:
            return False
        if self._major is None:
            import npc_stats
            notes = npc_stats.Notes(self.vault)
            self._major = ({rel for rel, _t, fm in notes.npcs
                            if npc_stats._is_true(fm.get("companion"))}
                           | npc_stats.key_npcs(notes))
        return note in self._major

    def system(self) -> str | None:
        """The vault's game system, read once."""
        if self.vault is None:
            return None
        if not self._system_read:
            from migrate_vault import vault_system
            self._system = vault_system(self.vault)
            self._system_read = True
        return self._system


def _unfenced(body: str) -> list[str]:
    out: list[str] = []
    fence: str | None = None
    for line in body.splitlines():
        f = _FENCE_RE.match(line)
        if f:
            fence = None if fence == f.group(1) else (fence or f.group(1))
            continue
        if fence is None:
            out.append(line)
    return out


def _block_after(lines: list[str], head: int) -> list[str]:
    """The lines under a bold head, up to the next bold line, quote or
    heading at the left margin (a bullet that opens with bold stays in)."""
    out: list[str] = []
    for line in lines[head + 1:]:
        if line.startswith(("**", ">", "#")):
            break
        out.append(line)
    return out


def _scene_note_link(title: str) -> str | None:
    t = _HUB_MARK_RE.sub(" ", _SCENE_N_RE.sub("", title)).strip()
    m = _TITLE_NOTE_RE.fullmatch(t)
    return m.group(1) if m else None


def _label_form_findings(locus: str, title: str, lines: list[str]
                         ) -> list[Finding]:
    out = []
    for line in lines:
        b = _BULLET_BLOCK_HEAD_RE.match(line)
        if b and b.group("name").strip().rstrip(".…").casefold() \
                in _BLOCK_LABEL_NORMS:
            name = b.group("name").strip()
            out.append(Finding(
                "label-form", "WARNING", locus,
                f"label-form: '{title}' has {line.strip()!r} — the run "
                f"sheet will not read this block, a bulleted block label; "
                f"write '**{name}**' at the left "
                f"margin, with the bullets under it"))
            continue
        m = _PAREN_LABEL_RE.match(line)
        if not m or m.group("name").strip().rstrip(".…").casefold() \
                not in _KNOWN_LABEL_NORMS:
            continue
        name = m.group("name").strip()
        fixed = (f"**{name}:**" if name.rstrip(".…").casefold()
                 in _INLINE_LABEL_NORMS else f"**{name}**")
        out.append(Finding(
            "label-form", "WARNING", locus,
            f"label-form: '{title}' has {m.group(0)!r} — the run sheet "
            f"reads no label with a parenthesis inside the bold, so it "
            f"will lack that part; write '{fixed}' and move the "
            f"words out"))
    return out


def _if_table_findings(locus: str, title: str, lines: list[str]
                       ) -> list[Finding]:
    label: str | None = None
    in_table = False
    out = []
    for line in lines:
        if line.lstrip().startswith("|"):
            first = line.strip().strip("|").split("|")[0].strip().casefold()
            if (not in_table and not (label and _IF_LABEL_RE.match(label))
                    and (first == "do" or first.startswith("if"))):
                out.append(Finding(
                    "if-table-unlabelled", "WARNING", locus,
                    f"if-table-unlabelled: '{title}' has a Do or If table "
                    f"that is not under '**If the players...**' — the run sheet "
                    f"reads Do | Then rows only from there, so it will "
                    f"lack these"))
            in_table = True
            continue
        in_table = False
        if _BOLD_HEAD_RE.match(line):
            label = line.strip()
        elif line.lstrip().startswith((">", "#")):
            label = None  # a quote or a heading ends the block for the reader
    return out


def _hub_menu(lines: list[str], index: VaultIndex
              ) -> tuple[list[str], list[str], list[str], Callable[[str], list[str]]]:
    """A hub's menu bullets and how the reader sorts them: (all bullets,
    places, pointers to another scene, the links a bullet leads with)."""
    heads = [i for i, ln in enumerate(lines) if _WHERE_HEAD_RE.match(ln)]
    bullets = [ln for i in heads for ln in _block_after(lines, i)
               if ln[:1] in "-*+" and ln[1:2] == " "]

    def lead_links(ln: str) -> list[str]:
        m = _PLACE_BULLET_RE.match(ln)
        if m is not None:
            return _LINK_RE.findall(m.group(1))
        bare = _BARE_LINK_LEAD_RE.match(ln)
        return [bare.group(1)] if bare else []

    def is_pointer(ln: str) -> bool:
        kinds = [index.types(k) or () for k in lead_links(ln)]
        if any("scene" in k for k in kinds):
            return True
        if _COLON_LEAD_RE.match(ln):
            return False
        every = [index.types(k) or () for k in _LINK_RE.findall(ln)]
        if every and all("scene" in k for k in every):
            return True
        return bool(_POINTER_BULLET_RE.match(ln)) and not any(
            "location" in k for k in kinds)

    places = [ln for ln in bullets
              if not is_pointer(ln)
              and (lead_links(ln) or _PLACE_BULLET_RE.match(ln))]
    pointers = [ln for ln in bullets if is_pointer(ln)]
    return bullets, places, pointers, lead_links


def _hub_findings(locus: str, title: str, lines: list[str],
                  index: VaultIndex) -> list[Finding]:
    bullets, places, pointers, lead_links = _hub_menu(lines, index)
    out = []
    if not places and not pointers:
        if bullets:
            lack = ("the run sheet shows each whole line of these plain "
                    "bullets as a place; write each as a bold lead so it "
                    "reads cleanly, "
                    "'- **Plain name:** ...' or '- **[[Location]]:** ...'")
        else:
            lack = ("the run sheet will show the party nowhere to go; add "
                    "'- **[[Location]]:** ...' or '- **Plain name:** ...' "
                    "bullets under '**Where they can go**', and "
                    "'- words — Scene N' for a lead to another scene")
        out.append(Finding(
            "hub-no-places", "WARNING", locus,
            f"hub-no-places: hub '{title}' lists no places and no leads — "
            f"{lack}"))
    if places or pointers:
        for ln in bullets:
            if ln in places or ln in pointers:
                continue
            shown = ln[2:].strip()
            shown = shown if len(shown) <= 50 else shown[:47] + "..."
            out.append(Finding(
                "hub-plain-bullet", "WARNING", locus,
                f"hub-plain-bullet: hub '{title}' has the plain bullet "
                f"{shown!r} among its places — the sheet shows this line "
                f"as a place; move a note for the GM to a plain line, not "
                f"a bullet, after a blank line below the block, or write it "
                f"as a bold place"))
    for ln in places:
        for link in lead_links(ln):
            kinds = index.types(link)
            if kinds is not None and "location" not in kinds:
                shown = ", ".join(sorted(k or "none" for k in kinds))
                out.append(Finding(
                    "hub-place-not-location", "WARNING", locus,
                    f"hub-place-not-location: hub '{title}' lists "
                    f"[[{link}]] as a place but its note is type: {shown} "
                    f"— the run sheet names the place by that line's words "
                    f"and shows no map or note for it; link a location "
                    f"note, or write the place's name in plain words"))
    return out


def _entity_people(lines: list[str], index: VaultIndex) -> list[str]:
    names = []
    for line in lines:
        m = _ENTITIES_LINE_RE.match(line)
        if not m:
            continue
        for link in _LINK_RE.findall(m.group(1)):
            kinds = index.types(link)
            if kinds and kinds & _NPC_TYPES:
                names.append(vl.link_name(link))
    return names


def _entity_places(lines: list[str], index: VaultIndex) -> list[str]:
    """The location notes a scene's Entities line names."""
    names = []
    for line in lines:
        m = _ENTITIES_LINE_RE.match(line)
        if not m:
            continue
        for link in _LINK_RE.findall(m.group(1)):
            if "location" in (index.types(link) or ()):
                names.append(vl.link_name(link))
    return names


def _foe_links(lines: list[str]) -> list[str]:
    """Every note a beat names as someone in the room: its Who line's
    links, and the lead links of each `**NPCs**` bullet. Entities is
    everyone referred to, not who is in the room, so it is not read."""
    links: list[str] = []
    for ln in lines:
        if _WHO_LINE_RE.match(ln):
            links.extend(_LINK_RE.findall(ln))
    for i, ln in enumerate(lines):
        if _NPCS_HEAD_RE.match(ln):
            for b in _block_after(lines, i):
                if _NPC_LINE_RE.match(b):
                    lead = _PLACE_BULLET_RE.match(b)
                    links.extend(_LINK_RE.findall(lead.group(1))
                                 if lead else [])
    return links


def _spot_foe_links(lines: list[str], index: VaultIndex) -> list[str]:
    """The links in a hub's place bullets beyond the bullet's own lead: the
    reader adds each NPC or creature one to who. Pointer bullets are left."""
    _bullets, places, _pointers, lead_links = _hub_menu(lines, index)
    links: list[str] = []
    for ln in places:
        rest = list(_LINK_RE.findall(ln))
        for lead in lead_links(ln):
            if lead in rest:
                rest.remove(lead)
        links.extend(rest)
    return links


def _foe_findings(locus: str, title: str, lines: list[str],
                  index: VaultIndex) -> list[Finding]:
    """A person the beat names whose note only names a stock creature: the
    run sheet has no AC or HP for them."""
    import npc_stats
    out: list[Finding] = []
    seen: set[str] = set()
    for link in (*_foe_links(lines), *_spot_foe_links(lines, index)):
        for note, text in index.foes(link):
            if note in seen:
                continue
            seen.add(note)
            verdict = npc_stats.classify(text, index.system())
            if verdict is None:
                continue
            if verdict[0] != "stock":
                # A creature in the room is there to be fought; an NPC with no block may be
                # anyone (an innkeeper), and npc-stats --plan finds the ones that matter.
                fm = vl.extract_frontmatter(text) or {}
                if vl.entity_type(fm).strip().casefold() != "creature":
                    continue
                out.append(Finding(
                    "foe-no-numbers", "WARNING", locus,
                    f"foe-no-numbers: '{title}' names {vl.link_name(link)}, a "
                    f"creature whose note has {verdict[1]} — the run sheet will "
                    f"lack its numbers; add a '### Stats' block under its "
                    f"'## GM Notes' in the system's template shape "
                    f"(session-prep step 16)"))
                continue
            if index.major(note):
                fix = ("it needs a full stat workup (session-prep step 16), "
                       "not a stock block")
            elif index.system() == "dnd-5e-2024":
                fix = f'run: gma stat-fill "<vault>" "{note}" --write'
            else:
                fix = ("add one Gaps & Actions line saying the numbers "
                       "are missing")
            out.append(Finding(
                "foe-no-numbers", "WARNING", locus,
                f"foe-no-numbers: '{title}' names {vl.link_name(link)}, "
                f"whose note {verdict[1]} — the run sheet will "
                f"lack its AC and HP; {fix}"))
    return out


# A pointer at another note's numbers in place of a block: `Stat the two as [[Mickey Dunne]]`,
# `use [[Cultist]] stats`, `[[Mickey Dunne]]'s stats`.
_STAT_POINTER_RE = re.compile(
    r"\bstat(?:s|ted)?\b[^\n.]{0,40}?\bas\s+(?:an?\s+|the\s+)?\[\["
    r"|\[\[[^\]]+\]\]['’]s\s+(?:stats|stat\s*block|block|numbers)\b"
    r"|\buse\s+(?:the\s+)?\[\[[^\]]+\]\]\s+(?:stats|stat\s*block|block|numbers)\b", re.I)
# A skill at a percentage, as a CoC block writes one: `Dodge 25%`, `Fighting (Brawl) 50%`.
_SKILL_PERCENT_RE = re.compile(r"\b[A-Z][A-Za-z]+(?:\s*\([A-Za-z ]+\))?\s+\d{1,3}%")


def _contingency_foe_findings(locus: str, title: str, lines: list[str],
                              index: VaultIndex) -> list[Finding]:
    """A contingency that brings in fighters with their numbers written into its own lines,
    or pointed at someone else's, and nobody in the room the run sheet can read: it has no
    fight rows when the contingency fires (#827). Only contingencies: a planned scene's
    people come through the prep's NPC pass, and a GM's own numbers beside a statted foe
    are a crib, not a gap."""
    from npc_stats import STAT_PAIR_RE
    for link in _foe_links(lines):
        kinds = index.types(link)
        if kinds is None or kinds & _NPC_TYPES:
            return []
    for ln in lines:
        # Two stats (`HP 10, SAN 50`), or one and a skill (`HP 11, Fighting (Brawl) 50%`);
        # skills alone are a check (`Spot Hidden 40% or Listen 50%`), not a block.
        # A roll is not a stat: `SAN 0/1`, `SAN 1D6/1D20` (sanity loss) are left out.
        pairs = {m.group(1).upper() for m in STAT_PAIR_RE.finditer(ln)
                 if ln[m.end():m.end() + 1] not in ("/", "D", "d")}
        numbers = len(pairs) >= 2 or (pairs and _SKILL_PERCENT_RE.search(ln))
        if numbers or _STAT_POINTER_RE.search(ln):
            words = ln.strip().lstrip("-*+ ").strip()
            shown = words if len(words) <= 60 else words[:57] + "..."
            return [Finding(
                "contingency-foes", "WARNING", locus,
                f"contingency-foes: '{title}' gives fighters' numbers in its own words "
                f"('{shown}') and names no one under '**NPCs**' — the run sheet makes "
                f"fight rows only from notes, so it will have none when this fires; give "
                f"each kind of foe an npc or creature note with a '### Stats' block (a "
                f"variant of an NPC gets its own note), then add '**NPCs**' and "
                f"'- **[[Name]] (2):** what they want' (session-prep step 16)")]
    return []


def _run_sheet_scene(rel: str, title: str, body: str, planned: bool,
                     index: VaultIndex) -> list[Finding]:
    locus = f"{rel}:§{title}"
    lines = _unfenced(body)
    out = _label_form_findings(locus, title, lines)
    out.extend(_foe_findings(locus, title, lines, index))
    if not planned:
        out.extend(_contingency_foe_findings(locus, title, lines, index))
        return out
    out.extend(_if_table_findings(locus, title, lines))
    hub = (any(_WHERE_HEAD_RE.match(ln) for ln in lines)
           or bool(re.search(r"\(hub\)", title, re.I)))
    if hub:
        out.extend(_hub_findings(locus, title, lines, index))
    if hub or _is_routing_scene(body, title):
        return out
    for ln in lines:
        m = _PLACE_LINK_FIRST_RE.match(ln)
        if m is None:
            continue
        kinds = index.types(m.group(1))
        if kinds is not None and "location" not in kinds:
            shown = ", ".join(sorted(k or "none" for k in kinds))
            out.append(Finding(
                "place-not-location", "WARNING", locus,
                f"place-not-location: '{title}' has a '**Place:**' that "
                f"starts with [[{m.group(1)}]], whose note is type: "
                f"{shown} — the run sheet will show its words, not a "
                f"place; link a location note, or write the place in "
                f"plain words"))
            break
    if not any(_PLACE_LINE_RE.match(ln) for ln in lines):
        link = _scene_note_link(title)
        if link is None:
            has_locations: bool | None = False
        else:  # the scene note may hold the place; with no vault, unknown
            notes = index.notes(link)
            # a place is a link to a location note; the reader skips others
            has_locations = (any(
                "location" in (index.types(t) or ())
                for fm in notes for t in vl.link_targets(fm.get("locations"))
            ) if notes else None)
        if has_locations is False:
            where = _entity_places(lines, index)
            if where:
                lack = (f"Entities gives the place today ({', '.join(where)}); "
                        f"a '**Place:**' line makes it explicit, "
                        f"'**Place:** [[Location]]'")
            else:
                lack = ("the run sheet will not say where it happens; add "
                        "'**Place:** [[Location]]', or plain words when no "
                        "location note fits")
            out.append(Finding(
                "no-place", "WARNING", locus,
                f"no-place: '{title}' has no '**Place:**' line — {lack}"))
    people = _entity_people(lines, index)
    if people:
        # the scene note's own public text is read with the Plan's
        link = _scene_note_link(title)
        seen = lines + (index.public_lines(link) if link else [])
        heads = [i for i, ln in enumerate(seen) if _NPCS_HEAD_RE.match(ln)]
        readable = any(
            _NPC_LINE_RE.match(ln) and not _field_bullet(ln)
            and not _is_cue_line(ln, index)
            for i in heads for ln in _block_after(seen, i))
        if not readable and not any(
                _WHO_LINE_RE.match(ln) and any(
                    (kinds := index.types(k)) is None or kinds & _NPC_TYPES
                    for k in _LINK_RE.findall(ln))
                for ln in seen):
            why = ("has an '**NPCs**' block with no '- **[[Name]]:**' line "
                   "the sheet can read" if heads
                   else "has no '**NPCs**' block")
            out.append(Finding(
                "no-npcs-block", "WARNING", locus,
                f"no-npcs-block: '{title}' names {', '.join(people)} in "
                f"Entities but {why} — the run sheet will show nobody "
                f"here; if anyone named is in the scene, add '**NPCs**' and a "
                f"'- **[[Name]]:** wants ...' line for each person in the "
                f"room"))
    return out


def check_run_sheet(rel: str, by_norm: dict[str, tuple[int, str, str]],
                    vault: Path | None) -> list[Finding]:
    index = VaultIndex(vault)
    findings: list[Finding] = []
    for section, planned in ((PLANNED_SCENES_TITLE, True),
                             (CONTINGENCY_SCENES_TITLE, False)):
        entry = by_norm.get(_norm_title(section))
        if entry is None:
            continue
        for title, body in vl.h3_blocks(entry[2]):
            findings.extend(
                _run_sheet_scene(rel, title, body, planned, index))
    return findings


def check_duration(rel: str, states: list[vl.LineState]) -> list[Finding]:
    findings = []
    for lineno, line, section, in_code, is_heading in _walk_body(states):
        if in_code or is_heading or not _is_session_running(section):
            continue
        m, level = None, "ERROR"
        for rx, lv in ((DURATION_RANGE_RE, "ERROR"),
                       (DURATION_TILDE_RE, "ERROR"),
                       (DURATION_BARE_RE, "WARNING")):
            m = next((x for x in rx.finditer(line)
                      if not SESSION_CLOCK_RE.match(line, x.end())), None)
            if m:
                level = lv
                break
        if m:
            findings.append(Finding(
                "duration", level, f"{rel}:{lineno}",
                f"duration: scene-duration estimate '{m.group(0).strip()}' "
                f"— never estimate durations"))
    return findings


def check_audit_trail(rel: str, states: list[vl.LineState]) -> list[Finding]:
    findings = []
    for lineno, line, section, in_code, is_heading in _walk_body(states):
        if in_code or is_heading or not _is_session_running(section):
            continue
        low = line.casefold()
        for phrase in AUDIT_TRAIL_PHRASES:
            if phrase in low:
                findings.append(Finding(
                    "audit-trail", "WARNING", f"{rel}:{lineno}",
                    f"audit-trail: '{phrase}' reads like an edit-history "
                    f"note, not session content — fix the other file "
                    f"instead"))
                break
    return findings


_PC_STATE_EXEMPT_SECTIONS = {
    _norm_title(PLANNED_SCENES_TITLE), _norm_title(CONTINGENCY_SCENES_TITLE),
}


def check_pc_state(rel: str, states: list[vl.LineState]) -> list[Finding]:
    """A `**Location:**`/`**Condition:**`/etc. line reads as a Current
    Status transcription almost everywhere in a plan — except inside
    `## Planned Scenes` / `## Contingency Scenes`, where a scene's own
    `**Location:**` field (naming where the scene happens, not a PC's
    status) is legitimate and must not be silently edited away (#M14)."""
    findings = []
    for lineno, line, section, in_code, is_heading in _walk_body(states):
        if in_code or is_heading:
            continue
        if section is not None and _norm_title(section) in _PC_STATE_EXEMPT_SECTIONS:
            continue
        m = PC_STATE_RE.match(line.strip())
        if m:
            findings.append(Finding(
                "pc-state", "WARNING", f"{rel}:{lineno}",
                f"pc-state: '**{m.group(1)}:**' transcribes Current "
                f"Status — reference the sheet instead"))
    return findings


def _quote_sentences(quote_text: str) -> list[str]:
    parts = re.split(r"[.!?]+(?:\s+|$)", quote_text.strip())
    return [p for p in parts if p.strip()]


def check_read_aloud(rel: str, states: list[vl.LineState]) -> list[Finding]:
    findings = []
    quote_lines: list[tuple[int, str]] = []

    def flush() -> None:
        if not quote_lines:
            return
        start = quote_lines[0][0]
        quote_text = " ".join(ln for _n, ln in quote_lines)
        sentences = _quote_sentences(quote_text)
        problems = []
        if len(sentences) < 2 or len(sentences) > 4:
            problems.append(f"{len(sentences)} sentence"
                            f"{'s' if len(sentences) != 1 else ''} "
                            f"(want 2-4)")
        hedges = sorted({m.group(0) for m in HEDGE_RE.finditer(quote_text)})
        for h in hedges:
            problems.append(f"hedge '{h}'")
        mechs = sorted({m.group(0) for m in MECHANICAL_RE.finditer(
            quote_text)})
        for mc in mechs:
            problems.append(f"mechanical term '{mc}'")
        if problems:
            findings.append(Finding(
                "read-aloud", "INFO", f"{rel}:{start}",
                "read-aloud: " + "; ".join(problems)))
        quote_lines.clear()

    for lineno, line, _section, in_code, _is_heading in _walk_body(states):
        if in_code:
            flush()
            continue
        stripped = line.lstrip()
        if stripped.startswith(">"):
            quote_lines.append((lineno, stripped.lstrip(">").strip()))
        else:
            flush()
    flush()
    return findings


def check_table(rel: str, text: str) -> list[Finding]:
    findings = []
    for row in vc.table_findings(rel, text):
        level, locus, message = row.split("\t", 2)
        findings.append(Finding("table", level, locus, f"table: {message}"))
    return findings


# A heading, a thematic break (three or more of - * _, spaces allowed), or
# an HTML block or comment (an autolink like <https://...> is text, not HTML)
_HEADING_RULE_HTML = (
    r"#{1,6}(?:\s|$)"
    r"|(?:-[ \t]*){3,}$|(?:\*[ \t]*){3,}$|(?:_[ \t]*){3,}$"
    r"|<(?:!--|/?[A-Za-z][A-Za-z0-9-]*(?:[\s/>]|$))")
_NOT_TEXT_ABOVE_RE = re.compile(rf"^\s*(?:{_HEADING_RULE_HTML})")
_DELIM_CELL_RE = re.compile(r"^:?-+:?$")
# A line that starts a block of its own, so it ends a table above it
# instead of joining it as a row: a heading, rule, HTML, list item, quote or
# fence.
_BLOCK_START_RE = re.compile(
    rf"^\s*(?:{_HEADING_RULE_HTML}|[-*+]\s|\d+[.)]\s|>|```|~~~)")


def _table_cells(line: str) -> list[str]:
    """A table row's cells, outer pipes optional, `\\|` kept in its cell."""
    body = line.strip()
    body = body[1:] if body.startswith("|") else body
    body = body[:-1] if body.endswith("|") and not body.endswith("\\|") else body
    return [c.strip() for c in re.split(r"(?<!\\)\|", body)]


def _is_table_start(header: str, delim: str) -> bool:
    """GFM: a header row with a pipe, and under it a delimiter row of the
    same number of `:?-+:?` cells (a one-column table needs its pipes)."""
    if "|" not in header or "|" not in delim:
        return False
    cells = _table_cells(delim)
    return (all(_DELIM_CELL_RE.match(c) for c in cells)
            and len(cells) == len(_table_cells(header)))


def check_table_gap(rel: str, text: str) -> list[Finding]:
    """A table header straight under a line of text, a list item, a quote
    or a callout (#998): the pipe line is read as more of that block, so
    Obsidian shows plain text with pipes. And a line of plain text straight
    under a table's last row, which GFM reads as one more row. A blank line, a heading, a rule,
    a comment or another table row above is fine. Code fences and HTML
    comments (the line states `scan_body` gives) are neither read nor
    counted as text above."""
    findings: list[Finding] = []
    states, _problems = vl.scan_body(text)
    in_table = False
    for i, st in enumerate(states):
        ln = st.line
        if st.in_code or st.comment or not ln.strip():
            in_table = False
            continue
        if in_table and "|" in ln:
            continue
        if in_table and not _BLOCK_START_RE.match(ln):
            # GFM ends a table only at a blank line or a new block: a line
            # of plain text straight under the last row is read as one more
            # row, so the label after the table disappears into it
            in_table = False
            findings.append(Finding(
                "table-gap", "WARNING", f"{rel}:{st.lineno}",
                "table-gap: this line comes straight under a table, so "
                "Obsidian reads it as one more row of the table; put a "
                "blank line under the table's last row"))
            continue
        in_table = False
        if i == 0 or i + 1 >= len(states):
            continue
        nxt = states[i + 1]
        if nxt.in_code or nxt.comment or not _is_table_start(ln, nxt.line):
            continue
        in_table = True
        above = states[i - 1]
        if (above.in_code or above.comment or not above.line.strip()
                or _NOT_TEXT_ABOVE_RE.match(above.line)
                or above.line.lstrip().startswith("|")):
            continue
        findings.append(Finding(
            "table-gap", "WARNING", f"{rel}:{st.lineno}",
            "table-gap: this table starts on the line straight under text, "
            "a list item or a quote, so Obsidian shows it as plain text "
            "with pipes; put a blank line above its header row"))
    return findings


def check_guess(rel: str, states: list[vl.LineState]) -> list[Finding]:
    findings = []
    open_q_norm = _norm_title(OPEN_QUESTIONS_TITLE)
    for lineno, line, section, in_code, _is_heading in _walk_body(states):
        if in_code or not GUESS_RE.search(line):
            continue
        if section is not None and _norm_title(section) == open_q_norm:
            continue
        findings.append(Finding(
            "guess", "WARNING", f"{rel}:{lineno}",
            "guess: '(apprentice guess' marker appears outside "
            "## Open Questions"))
    return findings


def _open_questions_items(states: list[vl.LineState]
                          ) -> list[tuple[int, str]]:
    """(first lineno, joined text) per logical list item under
    `## Open Questions`, outside code fences.

    A list item is its `- `/`* `/`1. ` opener line plus every following
    line up to the next list marker, heading, or blank line — so a
    hard-wrapped bullet is one item, not one item per physical line. A
    content line with no list marker at all (plain prose under the
    heading) is still its own one-line item.
    """
    open_q_norm = _norm_title(OPEN_QUESTIONS_TITLE)
    items: list[tuple[int, list[str]]] = []
    current: list[str] | None = None
    current_start = 0

    def flush() -> None:
        nonlocal current
        if current:
            items.append((current_start, current))
        current = None

    for lineno, line, section, in_code, is_heading in _walk_body(states):
        in_open_questions = (not in_code and not is_heading
                             and section is not None
                             and _norm_title(section) == open_q_norm)
        if not in_open_questions:
            flush()
            continue
        stripped = line.strip()
        if not stripped:
            flush()
            continue
        if current is None or LIST_MARKER_RE.match(stripped):
            flush()
            current = [stripped]
            current_start = lineno
        else:
            current.append(stripped)
    flush()
    return [(start, " ".join(lines)) for start, lines in items]


def check_hard_guard(rel: str, states: list[vl.LineState],
                     by_norm: dict[str, tuple[int, str, str]],
                     supplied: frozenset[str] = frozenset()
                     ) -> list[Finding]:
    """`supplied`: the guard sections the GM's request settled
    (`--gm-input scenes`), which may hold settled content."""
    findings: list[Finding] = []
    for title in GUARD_SECTIONS:
        if title in supplied:
            continue
        entry = by_norm.get(_norm_title(title))
        if entry is None:
            continue
        _lineno, raw_title, body = entry
        if not _is_placeholder_body(body):
            findings.append(Finding(
                "hard-guard", "ERROR", f"{rel}:§{raw_title}",
                f"hard-guard: '## {raw_title}' has non-placeholder "
                f"content while running headless — GM input required: "
                f"leave it empty or one [bracketed] line and put each "
                f"guess under ## Open Questions marked '(apprentice guess "
                f"— confirm)'; --gm-input intent|scenes|spotlight only "
                f"for what the GM's request itself settled"))
    for start, joined in _open_questions_items(states):
        if GUARD_MARKER_RE.search(joined) or MISSING_ITEM_RE.match(joined):
            continue
        findings.append(Finding(
            "hard-guard", "ERROR", f"{rel}:{start}",
            f"hard-guard: Open Questions item lacks the "
            f"'(apprentice guess — confirm)' marker (or, for a value "
            f"a planned scene turns on that the vault doesn't record, "
            f"never a PC's HP or SAN, a '**Missing:**' start): "
            f"{joined!r}"))
    return findings


def check_prep_state(rel: str, text: str) -> list[Finding]:
    found = find_prep_state(text)
    if found is None:
        return [Finding(
            "prep-state", "INFO", f"{rel}:1",
            "prep-state: no <!-- prep-state: ... --> marker found")]
    lineno, raw = found
    _tokens, bad = _tokenize_prep_state(raw)
    if bad:
        return [Finding(
            "prep-state", "WARNING", f"{rel}:{lineno}",
            f"prep-state: malformed token(s) {', '.join(bad)} — expected "
            f"key=value")]
    return []


# --------------------------------------------------------------------------
# Driver
# --------------------------------------------------------------------------


def _name_hits(target: str, notes: list[tuple[str, Any]]) -> list[str]:
    """The vault-relative paths of the notes a Plan pointer names: a bare
    name by file stem, one written as a path by that path (as
    `session_context._scene_note_text` finds them)."""
    import session_context as sc
    want = sc.pointer_key(target)
    if "/" in target:
        return [rel for rel, _ in notes
                if sc.normalize(rel.removesuffix(".md")) == want]
    return [rel for rel, _ in notes if sc.normalize(Path(rel).stem) == want]


def _plan_rel(rel: str, vault: Path, vault_rel: str | None) -> str:
    try:  # `vault_rel`: a writer that knows the Plan's place says so
        return vault_rel or (
            Path(rel).resolve().relative_to(vault.resolve()).as_posix())
    except ValueError:
        return rel


def _vault_notes(vault: Path) -> tuple[list[tuple[str, dict[str, Any]]],
                                       dict[str, str]]:
    """Every note's (path, frontmatter), unreadable ones as
    `type: (unreadable)`, and the readable ones' text by path."""
    notes: list[tuple[str, dict[str, Any]]] = []
    texts: dict[str, str] = {}
    for r, t in vl.vault_files(vault):
        texts[r] = t
        notes.append((r, vl.extract_frontmatter(t) or {}))
    for path in sorted(vault.rglob("*.md")):  # unreadable ones too
        r = path.relative_to(vault).as_posix()
        if r not in texts and not vl.is_skipped_path(r):
            notes.append((r, {"type": "(unreadable)"}))
    return notes, texts


def _pointer_hits(target: str, notes: list[tuple[str, dict[str, Any]]],
                  chapter: str | None) -> list[str]:
    """The scene notes a Plan pointer names; a bare name two chapters
    share is narrowed to the Plan's own chapter when that settles it."""
    import session_context as sc
    scenes = [(r, fm) for r, fm in notes if vl.entity_type(fm) == "scene"]
    hits = _name_hits(target, scenes)
    if len(hits) > 1:
        fms = dict(notes)
        in_chapter = [r for r in hits
                      if sc.chapter_key(r, fms.get(r, {})) == chapter]
        hits = in_chapter or hits
    return hits


def check_scene_pointers(rel: str, text: str, vault: Path,
                         vault_rel: str | None = None) -> list[Finding]:
    """A WARNING for each `### [[Scene]]` pointer the play brief could not
    follow: no note of that name, a note that does not read as
    `type: scene`, or a bare name that two chapters' scenes share."""
    import session_context as sc
    plan_rel = _plan_rel(rel, vault, vault_rel)
    if vl.is_skipped_path(plan_rel):
        return []  # a template's placeholder pointer points nowhere
    notes, _texts = _vault_notes(vault)
    chapter = sc.chapter_key(plan_rel, vl.extract_frontmatter(text) or {})
    findings: list[Finding] = []
    for target, heading in dict.fromkeys(sc.scene_pointer_titles(text)):
        locus = f"{rel}:§{heading}"
        hits = _pointer_hits(target, notes, chapter)
        if len(hits) == 1:
            continue
        if hits:
            findings.append(Finding(
                "scene-pointer", "WARNING", locus,
                f"scene-pointer: '{target}' names {len(hits)} scene notes "
                f"({', '.join(hits)}) — write the pointer as the path of "
                f"the one meant"))
            continue
        other = _name_hits(target, notes)
        if other:
            kind = vl.entity_type(dict(notes)[other[0]]) or "none readable"
            findings.append(Finding(
                "scene-pointer", "WARNING", locus,
                f"scene-pointer: a note named '{target}' exists "
                f"({other[0]}) but isn't a scene note (type: {kind}) — "
                f"fix its type; don't write a second note"))
        else:
            findings.append(Finding(
                "scene-pointer", "WARNING", locus,
                f"scene-pointer: no note is named '{target}' — write the "
                f"note, or fix the pointer"))
    return findings


_SHOW_HEAD_RE = re.compile(r"^(?:[-*+]\s+)?\*\*Show the players:?\*\*", re.I)
_PICTURE_EMBED_RE = re.compile(
    r"!\[\[[^\[\]|]+\.(?:png|jpe?g|webp|gif|avif|svg)(?:\|[^\[\]]*)?\]\]",
    re.I)


def _ends_paragraph(line: str) -> bool:
    """A blank line, a heading, a list item or a labelled field
    (`**Handouts:** ...`) ends what a `**Show the players**` line holds."""
    return (not line.strip() or line.startswith("#")
            or bool(re.match(r"^\s*(?:[-*+]|\d+[.)])\s", line))
            or bool(re.match(r"^\s*\*\*[^*\n]+\*\*", line)))


def _show_picture(lines: list[str]) -> str | None:
    """The first picture a note files under `**Show the players**`: one
    embedded in that paragraph (up to the next blank line, heading, list
    item or labelled field), or a standalone image line right after it
    (where `gma image place` puts it). None when there is no such line."""
    for i, line in enumerate(lines):
        if not _SHOW_HEAD_RE.match(line):
            continue
        j = i + 1
        while j < len(lines) and not _ends_paragraph(lines[j]):
            j += 1
        paragraph = lines[i:j]
        while j < len(lines) and not lines[j].strip():
            j += 1
        if j < len(lines) and lines[j].lstrip().startswith("!["):
            paragraph.append(lines[j])
        for ln in paragraph:
            m = _PICTURE_EMBED_RE.search(ln)
            if m:
                return m.group(0)
    return None


# a per-place `backdrop:` with a value (an empty one, with or without a
# trailing `# comment`, is no picture)
_PLACE_BACKDROP_RE = re.compile(
    r"^[ \t]+backdrop:[ \t]*"
    r"(?![\"'][ \t]*[\"'][ \t]*(?:#.*)?$)"  # "" or " ", quoted blank
    r"(?!(?:null|Null|NULL|~)[ \t]*(?:#.*)?$)"  # YAML's null
    r"(?!#)\S")


def _blank_field(value: Any) -> bool:
    if isinstance(value, list):
        return all(_blank_field(v) for v in value)
    return str(value or "").strip() in ("", "[[]]")


def _backdrop_findings(locus: str, title: str, note_rel: str, text: str,
                       fm: dict[str, Any]) -> list[Finding]:
    if (not _blank_field(fm.get("backdrop"))
            or str(fm.get("no_picture")).strip().casefold() == "true"):
        return []
    if any(_PLACE_BACKDROP_RE.match(ln)  # a hub keeps its pictures per place
           for ln in vl.raw_frontmatter(text).splitlines()):
        return []
    picture = _show_picture(_public_lines(vl.body_of(text)))
    if picture is None:
        return []
    return [Finding(
        "backdrop-empty", "WARNING", locus,
        f"backdrop-empty: '{title}' ({note_rel}) files {picture} under "
        f"'**Show the players**' but its `backdrop:` is empty — the run "
        f"sheet will open on the place's picture instead; set it with "
        f"`gma vault-write <vault> scene-package --scene \"{Path(note_rel).stem}\"` "
        f"and {{\"backdrop\": \"{picture[3:-2].split('|')[0]}\"}} on stdin")]


_PLACE_LINE_ANY_RE = re.compile(r"^(?:[-*+]\s+)?\*\*Place:\*\*[ \t]*(.*)$")


def _place_links(lines: list[str]) -> list[str]:
    """The places a `**Place:**` line names: its leading link, and any
    links listed straight after it (`[[Warehouse]] and [[Quay]]`), from the
    first such line. A link later in the words is only mentioned."""
    for ln in lines:
        m = _PLACE_LINK_FIRST_RE.match(ln)
        if not m:
            continue
        out = [vl.link_name(m.group(1))]
        rest = ln[m.end():]
        while True:
            more = re.match(
                r"\s*(?:,\s*(?:(?:and|or)\b)?|&|and\b|or\b)\s*\[\[([^\[\]]+)\]\]",
                rest)
            if not more:
                break
            out.append(vl.link_name(more.group(1)))
            rest = rest[more.end():]
        return out
    return []


def _place_findings(locus: str, title: str, note_rel: str, text: str,
                    fm: dict[str, Any], block: str) -> list[Finding]:
    """The Plan's `**Place:** [[X]]` against where the scene note itself
    puts the scene: its own `**Place:**` link, else its `locations:`."""
    plan_place = _place_links(_unfenced(block))
    if not plan_place:
        return []  # plain words, or none: nothing to compare
    lead = _place_links(_public_lines(vl.body_of(text)))
    located = [vl.link_name(t) for t in vl.link_targets(fm.get("locations"))]
    # the note's own Place, else its `locations:`; a Plan naming any of
    # the note's locations names the scene's place too (a scene set across
    # two places lists both)
    note_place = lead + [x for x in located if x not in lead]
    where = "its own '**Place:**' line" if lead else "its `locations:`"
    if not note_place or vl.normalize(plan_place[0]) in {
            vl.normalize(t) for t in note_place}:
        return []
    return [Finding(
        "place-mismatch", "WARNING", locus,
        f"place-mismatch: the Plan puts '{title}' at [[{plan_place[0]}]] but "
        f"the scene note ({note_rel}) has {where} at "
        f"{', '.join(f'[[{t}]]' for t in note_place)} — the run sheet "
        f"reads the note: move the scene note to the new place (and "
        f"rewrite or replace a location note made for the old one), or "
        f"fix the Plan's line")]


# A subject, then its absence: "X: no [kind] note [yet]", "X - no note",
# "X has no note", the phrase ending its clause (the line's end, or . ; , ( ).
_NO_NOTE_RE = re.compile(
    r"^\s*(?:[-*+]|\d+[.)])\s+(?:\[[ xX]\]\s+)?"
    r"(?P<subject>.+?)(?:\s*:\s*|\s+[\u2014\u2013-]\s+|\s+has\s+)"
    r"no\s+(?:(?P<kind>[\w-]+)\s+)?note(?:\s+yet)?"
    r"(?=\s*(?:$|[.;,(:\u2014\u2013]))", re.I)


# A GM's everyday word for a type the schema spells otherwise
_KIND_WORDS = {"place": "location"}


def _kind_type(kind: str) -> str:
    k = kind.casefold()
    return _KIND_WORDS.get(k, k)


def _is_kind_word(kind: str) -> bool:
    """Whether a word names an entity type the schema knows (location,
    npc, faction...; `place` is location), the way a note's `type:` does."""
    import schema_rules
    return schema_rules.is_schema_type(_kind_type(kind))


def _note_is_kind(types: set[str] | None, kind: str) -> bool:
    import schema_rules
    want = schema_rules._descendants(_kind_type(kind))
    return types is not None and bool(types & want)


def check_gaps_stale(rel: str, by_norm: dict[str, tuple[int, str, str]],
                     vault: Path, vault_rel: str | None = None
                     ) -> list[Finding]:
    """A `## Gaps & Actions` line that says its subject has no note
    ("Garden Reach: no location note yet", "**Garden Reach** has no note")
    when a note of that name now exists. The subject is the line's
    `[[links]]` (every one must exist), else its words (six at most). A
    kind word ("location") must name an entity type and the note must be
    of it; any other ("map", "stat block", "portrait") is a different
    gap, and the line is left alone."""
    if vl.is_skipped_path(_plan_rel(rel, vault, vault_rel)):
        return []
    entry = by_norm.get(_norm_title("Gaps & Actions"))
    if entry is None:
        return []
    index = VaultIndex(vault)
    out: list[Finding] = []
    for line in _unfenced(entry[2]):
        m = _NO_NOTE_RE.match(line)
        if not m or re.match(r"^\s*(?:[-*+]|\d+[.)])\s+\[[xX]\]", line):
            continue  # ticked off: history, not a stale gap
        kind = m.group("kind")
        if kind and not _is_kind_word(kind):
            continue
        subject = m.group("subject").replace("**", "").strip()
        names = list(dict.fromkeys(_LINK_RE.findall(subject)))
        # links are the subject only when the subject is nothing else
        # ("[[A]] and [[B]]"); "the jetty behind [[Quay]]" names the jetty
        rest = re.sub(r"\b(?:and|or)\b|[,&/]", " ",
                      re.sub(r"!?\[\[[^\]]*\]\]", " ", subject)).strip()
        if names and rest:
            continue
        if not names and len(subject.split()) <= 6:
            names = [subject]
        if not names or not all(index.notes(n) for n in names):
            continue
        if kind and not all(_note_is_kind(index.types(n), kind)
                            for n in names):
            continue
        shown = ", ".join(vl.link_name(n) for n in names)
        out.append(Finding(
            "gaps-stale-note", "WARNING", f"{rel}:§{entry[1]}",
            f"gaps-stale-note: '{line.strip()[:120]}' says a note is "
            f"missing, but {shown} now exists in the vault — update "
            f"or drop the line, and check the note still fits what "
            f"the Plan needs"))
    return out


def _scene_status(fm: dict[str, Any]) -> str:
    """A scene note's status as the readers take it: lower-cased, an older
    word (`ready`, `modified`...) read as the one it means."""
    from schema_rules import VALUE_ALIASES
    raw = str(fm.get("status") or "").strip().lower()
    return VALUE_ALIASES["scene"]["status"].get(raw, raw)


def _paused_findings(locus: str, title: str, note_rel: str,
                     fm: dict[str, Any], session: str = "") -> list[Finding]:
    """`session`: the checked Plan's session. A Plan of the session that
    paused the scene (it is in `played_in`) is where the pause happened,
    not a Plan still pointing at it."""
    if _scene_status(fm) != "paused":
        return []
    if session and session in {
            vl.normalize(vl.link_name(t))
            for t in vl.link_targets(fm.get("played_in"))}:
        return []
    return [Finding(
        "scene-paused", "WARNING", locus,
        f"scene-paused: '{title}' ({note_rel}) is paused — its note still "
        f"holds the prep for beats already played, and the run sheet "
        f"builds the scene from the whole note. Close it as played in the "
        f"session it ran in (`gma vault-write <vault> scene-played "
        f"--scene \"{title}\" --session \"<that session>\"`) and point the "
        f"Plan at a fresh pick-up scene seeded from its snapshot")]


def _session_name(fm: dict[str, Any]) -> str:
    return vl.normalize(vl.link_name(vl.wikilink_target(fm.get("session"))))


def _unclosed_findings(locus: str, title: str, note_rel: str,
                       fm: dict[str, Any], closed: bool,
                       later: set[str]) -> list[Finding]:
    """`closed`: the Plan's session has a Wrap-Up. `later`: the scene
    notes later Plans point at."""
    if (not closed or _scene_status(fm) != "planned"
            or note_rel in later):
        return []
    return [Finding(
        "scene-unclosed", "WARNING", locus,
        f"scene-unclosed: '{title}' ({note_rel}) is in this Plan and the "
        f"session's Wrap-Up exists, but the note is still planned — wrap-up "
        f"closes each scene the Plan listed: played (`scene-played "
        f"--session`), paused (`scene-paused`) or dropped (`scene-played "
        f"--dropped`); one the GM keeps for later goes in the next Plan")]


def check_scene_notes(rel: str, text: str, vault: Path,
                      vault_rel: str | None = None) -> list[Finding]:
    """Checks on the scene notes a Plan's `### [[Scene]]` pointers name,
    each read from its own note: a picture filed but not set as the
    backdrop (`backdrop-empty`), a place that differs from the Plan's
    (`place-mismatch`), a paused scene (`scene-paused`), a scene left
    planned after its session's Wrap-Up (`scene-unclosed`). A pointer
    that names no single scene note is `scene-pointer`'s, and skipped here."""
    import session_context as sc
    plan_rel = _plan_rel(rel, vault, vault_rel)
    if vl.is_skipped_path(plan_rel):
        return []
    notes, texts = _vault_notes(vault)
    fms = dict(notes)
    plan_fm = vl.extract_frontmatter(text) or {}
    chapter = sc.chapter_key(plan_rel, plan_fm)
    session = _session_name(plan_fm)
    closed = bool(session) and any(
        vl.entity_type(fm) in vl.WRAP_UP_TYPES
        and _session_name(fm) == session for _r, fm in notes)
    later: set[str] = set()
    number = vl.session_ref_number(plan_fm)
    if closed and number is not None:
        # what a LATER Plan carries on (a recycled scene stays open): its
        # pointers, each resolved to its own scene note
        for r, fm in notes:
            n = vl.session_ref_number(fm)
            if (r != plan_rel and r in texts and n is not None and n > number
                    and vl.entity_type(fm) == "session-plan"):
                ck = sc.chapter_key(r, fm)
                for t in sc.scene_pointers(texts[r]):
                    hits = _pointer_hits(t, notes, ck)
                    if len(hits) == 1:  # an ambiguous pointer carries nothing
                        later.update(hits)
    findings: list[Finding] = []
    seen: set[str] = set()
    for target, heading, block in sc.scene_pointer_blocks(text):
        hits = _pointer_hits(target, notes, chapter)
        if len(hits) != 1 or hits[0] not in texts or hits[0] in seen:
            continue
        note_rel = hits[0]
        seen.add(note_rel)
        locus = f"{rel}:§{heading}"
        findings.extend(_backdrop_findings(
            locus, target, note_rel, texts[note_rel], fms[note_rel]))
        findings.extend(_place_findings(
            locus, target, note_rel, texts[note_rel], fms[note_rel], block))
        findings.extend(_paused_findings(
            locus, target, note_rel, fms[note_rel], session))
        findings.extend(_unclosed_findings(
            locus, target, note_rel, fms[note_rel], closed, later))
    return findings


def _has_pointers(text: str) -> bool:
    import session_context as sc
    return bool(sc.scene_pointers(text))


def run_checks(rel: str, text: str, fm: dict[str, Any], headless: bool,
               gm_input: bool | frozenset[str] = False,
               vault: Path | None = None,
               vault_rel: str | None = None) -> list[Finding]:
    """`gm_input`: True when the GM supplied the whole spine, or the guard
    sections the GM's request settled. `vault`, when given, is checked for
    the scene notes the Plan points at."""
    by_norm = _by_norm_title(text)
    states, _problems = vl.scan_body(text)
    findings: list[Finding] = []
    findings.extend(check_type(rel, fm))
    findings.extend(check_frontmatter_links(rel, fm))
    findings.extend(check_sections(rel, by_norm))
    findings.extend(check_order(rel, by_norm))
    findings.extend(check_placeholder(rel, by_norm))
    findings.extend(check_preamble(rel, by_norm))
    findings.extend(check_recap(rel, by_norm))
    findings.extend(check_npc_table(rel, by_norm))
    findings.extend(check_scenes(rel, by_norm))
    findings.extend(check_run_sheet(rel, by_norm, vault))
    findings.extend(check_duration(rel, states))
    findings.extend(check_audit_trail(rel, states))
    findings.extend(check_pc_state(rel, states))
    findings.extend(check_read_aloud(rel, states))
    findings.extend(check_table(rel, text))
    findings.extend(check_table_gap(rel, text))
    findings.extend(check_guess(rel, states))
    findings.extend(check_prep_state(rel, text))
    if vault is not None:
        findings.extend(check_scene_pointers(rel, text, vault, vault_rel))
        findings.extend(check_scene_notes(rel, text, vault, vault_rel))
        findings.extend(check_gaps_stale(rel, by_norm, vault, vault_rel))
    supplied = (frozenset(GUARD_SECTIONS) if gm_input is True
                 else gm_input or frozenset())
    if headless and supplied == frozenset(GUARD_SECTIONS):
        findings.append(Finding(
            "hard-guard", "INFO", f"{rel}:1",
            "hard-guard: skipped — --gm-input says the GM supplied the "
            "creative spine"))
    elif headless:
        findings.extend(check_hard_guard(rel, states, by_norm, supplied))
    return findings


def build_inventory(text: str) -> list[tuple[str, str, int]]:
    by_norm = _by_norm_title(text)
    rows = []
    for title in TEMPLATE_SECTIONS:
        norm = _norm_title(title)
        entry = by_norm.get(norm)
        if entry is None:
            rows.append((title, "absent", 0))
            continue
        _lineno, _raw_title, body = entry
        status = "placeholder" if _is_placeholder_body(body) else "present"
        rows.append((title, status, vl.word_count(body)))
    return rows


def build_state(text: str) -> dict[str, str]:
    found = find_prep_state(text)
    if found is None:
        return {}
    return parse_prep_state_tokens(found[1])


def build_parser() -> argparse.ArgumentParser:
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("plan", type=Path, help="the Session Plan's path")
    ap.add_argument("--headless", action="store_true", help="the plan was written with no GM present: apply the hard guard")
    ap.add_argument("--gm-input", nargs="*", metavar="PART",
                    help="a run with no GM present (implies --headless) "
                         "whose request supplied the spine, so skip the "
                         "guard; or name the parts it settled (intent, "
                         "scenes, spotlight; spaced or comma-separated)")
    mode = ap.add_mutually_exclusive_group()
    mode.add_argument("--inventory", action="store_true", help="list the plan's sections instead of findings")
    mode.add_argument("--state", action="store_true", help="print the prep-state comment instead of findings")
    ap.add_argument("--json", action="store_true", help="print as JSON")
    ap.epilog = 'Example: gma plan-check "<plan>" --inventory'
    return ap


def main(argv: list[str] | None = None) -> int:
    ap = build_parser()
    args = ap.parse_args(argv)
    try:
        gm_input = gm_input_parts(args.gm_input)
    except ValueError as e:
        ap.error(str(e))
    # --gm-input says what a run with no GM present was handed.
    headless = args.headless or args.gm_input is not None

    try:
        text = args.plan.read_text(encoding="utf-8", errors="replace")
    except OSError as e:
        print(f"error: cannot read {args.plan}: {e}", file=sys.stderr)
        return 2

    rel = str(args.plan)
    fm = vl.extract_frontmatter(text) or {}
    vault = vl.find_vault(args.plan)
    findings = run_checks(rel, text, fm, headless, gm_input, vault)
    if vault is None and _has_pointers(text):
        findings.append(Finding(
            "scene-pointer", "INFO", f"{rel}:1",
            "scene-pointer: not run — no vault (a folder with _meta, "
            "_Templates or a settings file) above this plan"))
    has_error = any(f.level == "ERROR" for f in findings)

    if args.json:
        payload = {
            "findings": [
                {"id": f.id, "level": f.level, "locus": f.locus,
                 "message": f.message}
                for f in findings],
            "inventory": [
                {"title": title, "status": status, "words": words}
                for title, status, words in build_inventory(text)],
            "state": build_state(text),
        }
        print(json.dumps(payload, indent=2))
        return 1 if has_error else 0

    if args.inventory:
        for title, status, words in build_inventory(text):
            print(f"SECTION\t{title}\t{status}\t{words}")
        return 1 if has_error else 0

    if args.state:
        state = build_state(text)
        if not state:
            print("# no prep-state marker")
        else:
            for key, value in state.items():
                print(f"{key}\t{value}")
        return 1 if has_error else 0

    for f in findings:
        print(f.row)
    n_error = sum(1 for f in findings if f.level == "ERROR")
    n_warning = sum(1 for f in findings if f.level == "WARNING")
    n_info = sum(1 for f in findings if f.level == "INFO")
    print(f"# errors: {n_error}  warnings: {n_warning}  info: {n_info}")
    return 1 if has_error else 0


if __name__ == "__main__":
    sys.exit(main())
