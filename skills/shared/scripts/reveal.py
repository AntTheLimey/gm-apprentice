#!/usr/bin/env python3
"""reveal.py: apply the GM's yes to what a session let the players learn.

    reveal.py VAULT --session "Session 12" [--publish PATH]...
              [--released "PATH=what came out"]... [--unmask PATH]... [--write]

Without `--write` it only says what it would do. With it, in this order:

1. publish: the paths go on the publish list through the publish tool
   (`manifest apply`); the tool says which now publish.
2. clear: `withheld: false` on each of those notes that carries a
   `withheld` key (a note without one is left alone).
3. stamp: `revealed_in: "[[SESSION]]"` on each of those notes the publish
   tool (`explain --all`, asked before publishing) says is a prop, unless
   it already names one. Only notes revealed in this run are stamped; the
   clear and the stamp are one write per note.
4. log: the session is recorded in `_meta/reveals.json`. The log is
   history only; nothing reads it to decide what publishes.

A note revealed in this run is one newly publishing, or one already on the
list whose `withheld` is lifted now (the site showed nothing of it before);
any other note already on the list is skipped, unlogged and unstamped. A
path that does not end up publishing keeps its `withheld` and gets no
`revealed_in`. When `explain` cannot be asked, a WARNING row says so and
nothing is stamped; publishing goes ahead. A WARNING row also names each
note the site makes no page for (a folder outside the folder map); a prop
there is stamped all the same, and the row says so. A note that says
`publish: false` (or `none`) is refused with an ERROR row: not published,
stamped or logged, unless the session's play records show the party met it
(`reveal_scan.encountered`: the Table Log's places, improvised beats and
unmaskings, and what the recap links): then the prep-time flag is taken out
(a CLEARED row says so) before the note publishes, and put back if it does
not. A `publish:` that is a list or block stays the GM's own mark. Prep notes
(sessions, plans, scenes, play notes, wrap-ups, chapters, `_meta/`) are
never published here. With no site to publish through, `--publish` is
refused; `--released` still logs.

`--unmask` makes a disguised NPC's true self its own, once the GM releases
the unmasking: `unmasked_name` goes into `aliases` (unless it is there
already, in the list style the note uses) and `unmasked_portrait` into
`portrait`, each then emptied; when Playing Them has an `**Unmasked:**`
line, every `**Speech:**` becomes `**Disguise:**` and every `**Unmasked:**`
becomes `**Speech:**` (without one it is left alone: the same voice).
Playing Them is read by the run sheet's rule (see PLAYING THEM below). Every
`gm_aliases` entry holding the true name as whole words goes (the secret
is out). A true name written as a link (`[[Captain Rook]]`) is the name it
links; a face written as a link or a list of one is that picture. Each is
logged as its own entry,
`{"kind": "unmask", "path", "name", "old_portrait", "session", "date"}`,
so the disguise's face is kept; an entry without `kind` is a session's
reveal. A note the log says is already unmasked (its true name in
`aliases`, `unmasked_name` empty) is a SKIP row. A note with no
`unmasked_name`, or one this cannot read (several names, several faces,
a link to nothing, a face that is no picture in the vault, a YAML anchor,
alias or tag on a list it edits), is refused with an ERROR row.
Each edit is read back before it is written; one that did not come out
right is an ERROR row and is not written. The unmaskings of one run are
all or nothing: every note is checked first, and one refused, or a write
that fails, leaves every note as it was.

Rows are `verb <TAB> path <TAB> detail`, then
`# publish: N clear: N stamp: N unmask: N log: N errors: N`.
Exit: 0 ok; 1 a path was refused or failed; 2 bad arguments.
"""

from __future__ import annotations

import argparse
import json
import os
import re
import sys
import unicodedata
from datetime import date
from pathlib import Path
from collections.abc import Callable
from typing import Any

sys.path.insert(0, str(Path(__file__).resolve().parent))
from reveal_scan import NEVER_CANDIDATES, encountered, keeps_hidden  # noqa: E402
from vault_check import _site_config, ask_publish_tool  # noqa: E402
from vault_write import set_block  # noqa: E402
from vaultlib import (  # noqa: E402
    WITHHELD_KEY_RE, PublishToolUnavailable, entity_type, extract_frontmatter,
    FLOW_ITEM_RE, delete_key, frontmatter_span, link_value, normalize_file_arg, note_withheld,
    publish_mode, scalar_value, unmasked_names, value_blank, yaml_scalar)

LOG = "_meta/reveals.json"
EMPTY_VALUES = ("", "[]", "null", "~")     # YAML's empty values, as scalar_value reads them
REVEALED_IN_KEY_RE = re.compile(r"""^["']?revealed_in["']?[ \t]*:""")
# PLAYING THEM, read by one rule shared with the run sheet (tools/publish/lib/run-sheet:
# notes.js `headings`/`sectionOf` and plan-text.js `labels`/`label`):
# - the section is the first `### Playing Them` inside the first `## GM Notes` (titles
#   in any case), to the next heading of level 3 or above;
# - a heading or label inside a ``` or ~~~ fence is no heading or label;
# - a label line is `**Name:**` at the start of the line, after a `-`, `*` or `+`
#   bullet or none: an indented bullet is no label;
# - every `**Speech:**` and every `**Unmasked:**` line counts (the sheet joins them all);
# - an Unmasked line counts only with a value and no `{placeholder}` in it.
HEADING_LINE_RE = re.compile(r"^(#{1,6})[ \t]+(.*?)(?:[ \t]+#+)?[ \t]*$")
FENCE_RE = re.compile(r"^\s*(```|~~~)")
LABEL_LINE_RE = re.compile(r"^((?:[-*+]\s+)?)\*\*([^*\n]+?):\*\*[ \t]*(.*)$")


def _nfc(s: str) -> str:
    return unicodedata.normalize("NFC", s)


def _tool_why(answer: Any) -> str:
    """Why the tool failed, with the reason it printed on stdout when it
    refused (the tool says which path and why there, not on stderr)."""
    said = [ln.strip() for ln in (answer.stdout or "").splitlines()
            if ln.strip() and not ln.strip().startswith("Nothing was written")]
    return " ".join([answer.why or "the publish tool gave no answer", *said])


def publish_state(vault: Path) -> tuple[set[str] | None, str | None]:
    """(paths on the publish list now, why not). `None` with a reason when
    the tool cannot be asked or the vault has no publish list."""
    listing = ask_publish_tool(vault, ["manifest", "list"])
    if listing.why or not isinstance(listing.data, dict):
        return None, _tool_why(listing)
    if not listing.data.get("listed"):
        return None, "the vault has no publish list; set one up first"
    return {_nfc(str(p)) for p in listing.data.get("publishing") or []}, None


def apply_publish(vault: Path, paths: list[str],
                  before: set[str] | None = None) -> tuple[list[str], str | None]:
    """(paths that now publish, why not). Puts `paths` on the publish list
    through the publish tool, then asks the tool what publishes. `before` is
    the state the caller already asked for; without it the tool is asked."""
    if before is None:
        before, why = publish_state(vault)
        if before is None:
            return [], why
    args = ["manifest", "apply"]
    for p in paths:
        args += ["--publish", p]
    done = ask_publish_tool(vault, args)
    if done.why or not isinstance(done.data, dict):
        return [], _tool_why(done)
    after, why = publish_state(vault)
    if after is None:
        return [], why
    return [p for p in paths if _nfc(p) in after], None


def prop_paths(vault: Path) -> tuple[set[str] | None, dict[str, str], str | None]:
    """(the notes the publish tool says are props, read from the note itself
    when the site makes no page for it; the notes it makes no page for, with
    its verdict code; why not)."""
    answer = ask_publish_tool(vault, ["explain", "--all"])
    if answer.why or not isinstance(answer.data, dict):
        return None, {}, _tool_why(answer)
    props: set[str] = set()
    no_page: dict[str, str] = {}
    try:
        for page in answer.data["pages"]:
            path = _nfc(str(page["path"]))
            if page.get("prop") is True:
                props.add(path)
            if "strippedSections" in page and page["strippedSections"] is None:
                no_page[path] = str(page.get("code") or "")
    except (KeyError, TypeError, AttributeError):
        return None, {}, "the publish tool's explain answer is not understood"
    return props, no_page, None


def _no_page_why(rel: str, code: str) -> str:
    if code == "DIR_UNMAPPED":
        folder = Path(rel).parent.as_posix()
        return (f"the site does not show notes in {folder}, "
                "so it has no page (add the folder to player_site.folder_map)")
    return f"the site makes no page for it ({code or 'no reason given'})"


def _refusal(vault: Path, rel: str, met: Callable[[], set[str]] | None = None
             ) -> str | None:
    if rel.startswith("_meta/"):
        return "not published here: _meta notes stay out of the site"
    if "=" in rel:
        return "a path with `=` cannot be passed to the publish tool"
    full = vault / rel
    if not rel.lower().endswith(".md") or not full.is_file():
        return "no such note"
    try:
        full.resolve().relative_to(vault.resolve())
    except ValueError:
        return "outside the vault"
    fm = extract_frontmatter(full.read_text(encoding="utf-8"))
    kind = entity_type(fm)
    if kind in NEVER_CANDIDATES:
        return f"a {kind} note is prep or structure; it never publishes"
    # Decided from the note itself, before any tool call: the tool's verdict
    # for such a note can read MANIFEST_UNLISTED, or fail altogether.
    if keeps_hidden(fm):
        return ("not published, nothing changed: the note says keep_hidden: true, "
                "so the GM pinned it hidden on purpose. Clear it in the note "
                "first (the GM's own mark), then reveal it")
    if publish_mode(fm) == "none":
        if met is not None and _nfc(rel) in met() and _clearable_publish(vault, rel):
            return None     # met in play: the prep-time flag goes (#1005)
        said = "none" if "none" in str((fm or {}).get("publish")).lower() else "false"
        return (f"not published, nothing changed: the note says publish: {said}, "
                f"so the site would never show it. Clear it in the note first "
                f"(the GM's own mark), then reveal it")
    return None


# One plain `publish: false` (or `none`) line: a list, a block or any other
# value stays the GM's own mark.
PLAIN_PUBLISH_NO_RE = re.compile(
    r"""^publish:[ \t]*(["']?)(false|none)\1[ \t]*(#.*)?$""", re.IGNORECASE)


def _clearable_publish(vault: Path, rel: str) -> bool:
    """Whether the note's `publish:` is one plain line that can be taken out
    (not a list or a block, which stay the GM's own mark)."""
    lines = (vault / rel).read_text(encoding="utf-8").splitlines(keepends=True)
    end, error = frontmatter_span(lines)
    if error:
        return False
    fm = [ln.rstrip("\r\n") for ln in lines[1:end]]
    return any(PLAIN_PUBLISH_NO_RE.match(ln) for ln in fm)


def _frontmatter_lines(vault: Path, rel: str) -> tuple[list[str], int]:
    """The note's lines, line ends kept, and the index of the line closing
    its frontmatter; ValueError when it has none that can be read."""
    with open(vault / rel, encoding="utf-8", newline="") as f:
        lines = f.read().splitlines(keepends=True)
    end, error = frontmatter_span(lines)
    if error:
        raise ValueError(f"frontmatter {error}")
    return lines, end


def _drop_publish_line(vault: Path, rel: str) -> tuple[int, str]:
    """Take the plain `publish: false` line out of the note, whole or not at
    all (`_replace_file`); returns where it was and the line itself, so the
    line alone can be put back."""
    lines, end = _frontmatter_lines(vault, rel)
    at = next((i for i in range(1, end)
               if PLAIN_PUBLISH_NO_RE.match(lines[i].rstrip("\r\n"))), None)
    if at is None:
        raise ValueError("publish: false is not one plain line")
    line = lines.pop(at)
    _replace_file(vault / rel, "".join(lines).encode("utf-8"))
    return at, line


def _put_publish_line_back(vault: Path, rel: str, at: int, line: str) -> str | None:
    """Put the removed line back where it was, in the note as it is now (an
    edit made meanwhile stays); nothing is done when the note has a
    `publish:` line again. Why it could not be put back, else None."""
    try:
        lines, end = _frontmatter_lines(vault, rel)
        if any(re.match(r"publish:", lines[i]) for i in range(1, end)):
            return None
        lines.insert(min(at, end), line)
        _replace_file(vault / rel, "".join(lines).encode("utf-8"))
    except (OSError, ValueError) as e:
        return str(e)
    return None


def _revealed_in_set(fm: list[str]) -> bool:
    """Whether the frontmatter lines name a `revealed_in` (a string or a
    list). A value not read as empty counts as set: an arrival is never
    written over."""
    at = next((i for i, ln in enumerate(fm) if REVEALED_IN_KEY_RE.match(ln)), None)
    if at is None:
        return False
    if scalar_value(fm[at].split(":", 1)[1]).lower() not in EMPTY_VALUES:
        return True
    for line in fm[at + 1:]:
        if line.strip() and not line[:1].isspace():
            break
        if scalar_value(line.strip().removeprefix("-")):
            return True
    return False


def _has_frontmatter(vault: Path, rel: str) -> bool:
    lines = (vault / rel).read_text(encoding="utf-8").splitlines(keepends=True)
    return frontmatter_span(lines)[1] != "no frontmatter"


def _frontmatter_edit(vault: Path, rel: str, *, clear: bool,
                      stamp: str | None, drop_publish: bool = False
                      ) -> tuple[str | None, str | None]:
    """(new text, or None when there is nothing to do; why it could not be
    done). `clear` sets `withheld: false` on a note whose `withheld` is not
    already false; `stamp` sets `revealed_in: "[[stamp]]"` on a note that
    names no `revealed_in` yet. `drop_publish` takes out a plain `publish:`
    line (a note met in play, #1005). All land in the one edit."""
    with open(vault / rel, encoding="utf-8", newline="") as f:
        text = f.read()     # no newline translation: a CRLF note stays CRLF
    lines = text.splitlines(keepends=True)
    end, error = frontmatter_span(lines)
    if error == "no frontmatter":
        return None, None
    if error:
        what = "withheld not cleared" if clear else "revealed_in not written"
        return None, f"{what}: frontmatter {error}"
    eol = "\r\n" if lines[0].endswith("\r\n") else "\n"
    fm = [ln.rstrip("\r\n") for ln in lines[1:end]]
    changed = False
    if drop_publish:
        if not _clearable_publish(vault, rel) or delete_key(fm, "publish") is None:
            return None, "publish: false not cleared: it is not one plain line"
        changed = True
    if clear:
        at = next((i for i, ln in enumerate(fm) if WITHHELD_KEY_RE.match(ln)), None)
        if at is not None and fm[at].split(":", 1)[1].strip().lower() != "false":
            fm[at] = "withheld:"    # the spellings the build accepts, one spelling here
            set_block(fm, "withheld", "false")
            changed = True
    if stamp is not None and not _revealed_in_set(fm):
        at = next((i for i, ln in enumerate(fm) if REVEALED_IN_KEY_RE.match(ln)), None)
        if at is not None:
            fm[at] = "revealed_in:"
        # A JSON string is a valid YAML double-quoted scalar, escapes and all.
        set_block(fm, "revealed_in", json.dumps(f"[[{stamp}]]", ensure_ascii=False))
        changed = True
    if not changed:
        return None, None
    return "---" + eol + eol.join(fm) + eol + "---" + eol + "".join(lines[end + 1:]), None


FLOW_LIST_RE = re.compile(r"^(?P<open>[ \t]*\[)(?P<items>.*?)\](?P<rest>[ \t]+#.*)?[ \t]*$")


class ListShapeError(ValueError):
    """A list written in a shape this edit will not touch."""


def _key_re(key: str) -> re.Pattern[str]:
    return re.compile(rf"""^["']?{re.escape(key)}["']?[ \t]*:""")


def _list_lines(head: list[str], at: int) -> tuple[int, bool]:
    """(end, whether the items sit at column zero) of the lines the key at
    `at` owns: indented or blank lines, and `- ` items at column zero (a
    block list written flush, as PyYAML and many editors write it)."""
    value = head[at].partition(":")[2]
    flush = not scalar_value(value) and at + 1 < len(head) and head[at + 1].startswith("-")
    end = at + 1
    while end < len(head) and (not head[end].strip() or head[end][:1].isspace()
                               or (flush and head[end].startswith(("-", "#")))):
        end += 1
    while end > at + 1 and not head[end - 1].strip():
        end -= 1
    return end, flush


def _flow(key: str, value: str) -> re.Match[str] | None:
    """The one-line flow list `value` holds, or None for another shape. A
    flow list that runs over several lines is refused."""
    flow = FLOW_LIST_RE.match(value)
    if flow is None and value.strip().startswith("["):
        raise ListShapeError(f"{key} is a list written over several lines: "
                             f"write it on one line or as a block list, then run again")
    return flow


def _same_name(a: str, b: str) -> bool:
    return _nfc(a).strip().casefold() == _nfc(b).strip().casefold()


def _add_to_list(head: list[str], key: str, name: str) -> None:
    """Add `name` to the list `key` in the style the note already uses: a
    block list gets an item in its last item's indent, a flow list stays
    flow; every other line, comments too, is kept. A lone scalar, an
    empty key or none becomes a block list."""
    item = yaml_scalar(name)
    at = next((i for i, ln in enumerate(head) if _key_re(key).match(ln)), None)
    if at is None:
        head.extend([f"{key}:", f"  - {item}"])
        return
    k, _, value = head[at].partition(":")
    flow = _flow(key, value)
    if flow:
        items = flow["items"].strip().rstrip(",").rstrip()     # `[a,]`: no empty item
        head[at] = f"{k}:{flow['open']}{items + ', ' if items else ''}{item}]{flow['rest'] or ''}"
        return
    end, _ = _list_lines(head, at)
    last = max((i for i in range(at + 1, end) if head[i].lstrip().startswith("-")), default=None)
    if last is not None:
        line = head[last]
        head.insert(last + 1, f"{line[:len(line) - len(line.lstrip())]}- {item}")
        return
    if scalar_value(value).lower() not in EMPTY_VALUES:
        # `aliases: Gilt` is one alias: kept, as written, as the list's first item.
        head[at:at + 1] = [f"{k}:", f"  - {value.strip()}"]
        at += 1
    elif value.strip() and not value.strip().startswith("#"):
        head[at] = f"{k}:"    # `aliases: ""` or `~`: an empty value, now a list
    head.insert(at + 1, f"  - {item}")


def _holds_name(entry: str, name: str) -> bool:
    """Does `entry` hold `name` as whole words, case ignored ("Brother
    Lucan" holds "Lucan")?"""
    words = re.escape(_nfc(name).strip()).replace(r"\ ", r"\s+")
    return re.search(rf"(?<!\w){words}(?!\w)", _nfc(entry), re.I) is not None


def _drop_from_list(head: list[str], key: str, name: str) -> list[str]:
    """Take every entry holding `name` (`_holds_name`) out of the list
    `key`, keeping its style and every other line; a list left empty is
    `[]`. The entries taken out, as the note had them."""
    at = next((i for i, ln in enumerate(head) if _key_re(key).match(ln)), None)
    if at is None:
        return []
    k, _, value = head[at].partition(":")
    flow = _flow(key, value)
    if flow:
        raw = [x.strip() for x in FLOW_ITEM_RE.findall(flow["items"]) if x.strip()]
        gone = [scalar_value(x) for x in raw if _holds_name(scalar_value(x), name)]
        if gone:
            kept = [x for x in raw if not _holds_name(scalar_value(x), name)]
            head[at] = f"{k}:{flow['open']}{', '.join(kept)}]{flow['rest'] or ''}"
        return gone
    end, _ = _list_lines(head, at)
    items = [i for i in range(at + 1, end) if head[i].lstrip().startswith("-")]
    hit = [i for i in items if _holds_name(scalar_value(head[i].lstrip()[1:].strip()), name)]
    if not hit:
        lone = scalar_value(value)
        if items or not lone or not _holds_name(lone, name):
            return []
        head[at] = f"{k}: []"     # `gm_aliases: Brother Lucan`, the one name
        return [lone]
    gone = [scalar_value(head[i].lstrip()[1:].strip()) for i in hit]
    for i in reversed(hit):
        del head[i]
    if len(hit) == len(items):
        comment = value[value.index("#"):] if "#" in value and not scalar_value(value) else ""
        head[at] = f"{k}: []" + (f"  {comment}" if comment else "")
    return gone


def _unmask_span(lines: list[str]) -> tuple[int, str | None]:
    """frontmatter_span, except that a block list written flush (`- A` at
    column zero under a key with no value, valid YAML) is taken: the shared
    reader refuses it, and --unmask edits such a list in place. A `- A`
    under a key that has a value (`key: ""`) is no list, and stays refused."""
    end, error = frontmatter_span(lines)
    if not error or error == "no frontmatter":
        return end, error
    indented = list(lines)
    under_empty_key = False
    for i, line in enumerate(lines[1:], start=1):
        text = line.rstrip("\r\n")
        if text.startswith("---"):
            break
        if text.startswith("- ") or text == "-":
            if under_empty_key:
                indented[i] = "  " + line
            continue
        if text.strip() and not text[:1].isspace() and not text.startswith("#"):
            value = text.partition(":")[2].strip()
            under_empty_key = ":" in text and (not value or value.startswith("#"))
    if indented == lines:
        return end, error
    end2, error2 = frontmatter_span(indented)
    return (end2, None) if not error2 else (end, error)


def _comment_at(value: str) -> int | None:
    """Where a YAML comment starts in a key's value text (`# ` after a
    blank, outside quotes), or None."""
    quote = None
    i = 0
    while i < len(value):
        c = value[i]
        if quote == '"' and c == "\\":
            i += 2
            continue
        if quote:
            if c == quote:
                quote = None
        elif c in "\"'" and not value[:i].strip():
            quote = c
        elif c == "#" and (i == 0 or value[i - 1] in " \t"):
            return i
        i += 1
    return None


def _set_value(head: list[str], key: str, value: str) -> None:
    """Set the top-level `key` to the one value `value`, taking whatever it
    held (a scalar, a flow list, a block list indented or flush), with the
    span the list helpers use (`_list_lines`). The key keeps its spelling
    (quoted or not) and a comment after the old value stays; a missing key
    is added at the end."""
    at = next((i for i, ln in enumerate(head) if _key_re(key).match(ln)), None)
    if at is None:
        head.append(f"{key}: {value}")
        return
    k, _, old = head[at].partition(":")
    end, _ = _list_lines(head, at)
    while end > at + 1 and head[end - 1].startswith("#"):
        end -= 1        # a comment at column zero after a flush list is the next key's
    c = _comment_at(old)
    tail = ""
    if c is not None:
        before = old[:c]
        tail = (before[len(before.rstrip()):] if before.strip() else "  ") + old[c:]
    head[at:end] = [f"{k}: {value}{tail}"]


def _one_picture(fm: dict[str, Any], key: str) -> tuple[str, str | None]:
    """(the one picture `key` names, why it cannot be read). A link is read
    as the file it names; a list of one picture is that picture; nothing
    there is ""."""
    value = fm.get(key)
    if value_blank(value):
        return "", None
    items = value if isinstance(value, list) else [value]
    flat: list[Any] = []
    for v in items:
        flat.extend(v if isinstance(v, list) else [v])
    pictures = [v for v in flat if not value_blank(v)]
    if any(not isinstance(v, str) for v in pictures):
        return "", f"{key} is not a picture's name; write it as one picture"
    if len(pictures) > 1:
        return "", f"{key} is a list of {len(pictures)} pictures; give it one"
    picture = link_value(pictures[0])
    if not picture:
        return "", f"{key} holds {pictures[0].strip()}, which names no picture"
    return picture, None


def _true_name(fm: dict[str, Any]) -> tuple[str, str | None]:
    """(the note's one true name, why there is none)."""
    value = fm.get("unmasked_name")
    if value_blank(value):
        return "", "nothing to unmask: the note has no unmasked_name"
    names = unmasked_names(value)
    if len(names) > 1:
        return "", (f"nothing changed: unmasked_name is a list of {len(names)} "
                    f"names; give it the one true name")
    if not names:
        shown = value.strip() if isinstance(value, str) else json.dumps(value, ensure_ascii=False)
        return "", f"nothing changed: unmasked_name holds {shown}, which names no one; write the true name"
    return names[0], None


def _playing_them(body: list[str]) -> list[int]:
    """The label lines (`LABEL_LINE_RE`) of Playing Them, by the rule above:
    their indexes in `body`."""
    heads: list[tuple[int, int, str]] = []
    fenced: list[bool] = []
    fence = None
    for i, line in enumerate(body):
        text = line.rstrip("\r\n")
        f = FENCE_RE.match(text)
        if f:
            fence = f[1] if fence is None else (None if fence == f[1] else fence)
            fenced.append(True)
            continue
        fenced.append(fence is not None)
        m = None if fence else HEADING_LINE_RE.match(text)
        if m:
            heads.append((i, len(m[1]), unicodedata.normalize("NFC", m[2]).strip().casefold()))

    def section(title: str, level: int, start: int, stop: int) -> tuple[int, int] | None:
        at = next((n for n, h in enumerate(heads)
                   if start <= h[0] < stop and h[1] == level and h[2] == title), None)
        if at is None:
            return None
        end = next((h[0] for h in heads[at + 1:] if h[1] <= level), len(body))
        return heads[at][0], end
    gm = section("gm notes", 2, 0, len(body))
    pt = section("playing them", 3, gm[0], gm[1]) if gm else None
    if pt is None:
        return []
    return [i for i in range(pt[0] + 1, pt[1])
            if not fenced[i] and LABEL_LINE_RE.match(body[i].rstrip("\r\n"))]


def _label_of(line: str) -> tuple[str, str, str]:
    """(bullet, label name folded, value) of a label line."""
    m = LABEL_LINE_RE.match(line.rstrip("\r\n"))
    assert m is not None
    return m[1], m[2].strip().casefold(), m[3].strip()


BLOCK_HEAD_RE = re.compile(r"^\*\*([^*\n]+?):?\*\*[ \t]*$")
BULLET_RE = re.compile(r"^(?:[-*+]|\d+[.)])\s+")


def _label_value(body: list[str], i: int) -> str:
    """A label line's value with the lines that continue it, as the run
    sheet's `labels` reads them: up to a blank line, a fence, another label
    or bold head, a bullet, a table row, a quote or a heading."""
    parts = [_label_of(body[i])[2]]
    for line in body[i + 1:]:
        text = line.rstrip("\r\n")
        if (not text.strip() or FENCE_RE.match(text) or LABEL_LINE_RE.match(text)
                or BLOCK_HEAD_RE.match(text) or BULLET_RE.match(text)
                or re.match(r"^\s*[|>]", text) or re.match(r"^#{1,6}\s", text)):
            break
        parts.append(text.strip())
    return " ".join(p for p in parts if p)


def _top_keys(head: list[str]) -> list[str]:
    keys = []
    for ln in head:
        if ln[:1].isspace() or ln.startswith(("#", "-")) or ":" not in ln:
            continue
        keys.append(ln.partition(":")[0].strip().strip("\"'"))
    return keys


EDITED_KEYS = ("aliases", "gm_aliases", "unmasked_name", "unmasked_portrait", "portrait")


def _not_plain(head: list[str]) -> str | None:
    """Why a key --unmask edits is written in a YAML shape it will not
    touch (an anchor `&a`, an alias `*a` or a tag `!x` on its value or an
    item), or None."""
    for key in EDITED_KEYS:
        at = next((i for i, ln in enumerate(head) if _key_re(key).match(ln)), None)
        if at is None:
            continue
        end, _ = _list_lines(head, at)
        values = [head[at].partition(":")[2]] + [
            ln.lstrip()[1:] for ln in head[at + 1:end] if ln.lstrip().startswith("-")]
        for v in values:
            word = v.strip().split(" ", 1)[0]
            if word[:1] in ("&", "*", "!"):
                return (f"{key} uses a YAML anchor, alias or tag ({word}); "
                        f"write it plainly, then run again")
    return None


def _picture_in_vault(vault: Path, face: str) -> bool:
    """Whether `face` is a picture in the vault: at that path, or a file of
    that name anywhere in it, as the site finds a portrait by its file
    name (dot folders left out)."""
    if (vault / face).is_file():
        return True
    want = _nfc(face.replace("\\", "/").rsplit("/", 1)[-1])
    for folder, dirs, files in os.walk(vault):
        dirs[:] = [d for d in dirs if not d.startswith(".") and d != "node_modules"]
        if any(_nfc(f) == want for f in files):
            return True
    return False


def _names_of(fm: dict[str, Any], key: str) -> list[str]:
    """A list field's entries as read (`aliases: Gilt` alone is one)."""
    raw = fm.get(key)
    if isinstance(raw, str):     # `~` and `null` are YAML's empty values
        return [raw.strip()] if raw.strip().lower() not in EMPTY_VALUES else []
    return [a.strip() for a in raw if isinstance(a, str) and a.strip()] if isinstance(raw, list) else []


def _lost(before: list[str], after: list[str]) -> list[str]:
    left = list(after)
    lost = []
    for b in before:
        hit = next((i for i, a in enumerate(left) if _same_name(a, b)), None)
        if hit is None:
            lost.append(b)
        else:
            del left[hit]
    return lost


def _check_edit(new: str, name: str, face: str, aliases_before: list[str],
                gm_kept: list[str]) -> str | None:
    """Why the edited note is not what --unmask set out to write, or None:
    its frontmatter is read again (the strict span, one line per key) and
    unmasked_name must be empty, aliases must hold every entry it held and
    the name, gm_aliases every entry not taken out (`gm_kept`), and with a
    true face, portrait must be it and unmasked_portrait empty."""
    lines = new.splitlines(keepends=True)
    end, error = _unmask_span(lines)
    if error:
        return f"the frontmatter would not read ({error})"
    keys = _top_keys([ln.rstrip("\r\n") for ln in lines[1:end]])
    twice = sorted({k for k in keys if keys.count(k) > 1})
    if twice:
        return f"{', '.join(twice)} would be written twice"
    fm = extract_frontmatter(new) or {}
    left = unmasked_names(fm.get("unmasked_name"))
    if left or not value_blank(fm.get("unmasked_name")):
        return f"unmasked_name still holds {', '.join(left) or fm.get('unmasked_name')}"
    raw = fm.get("aliases")
    aliases = [raw] if isinstance(raw, str) else [a for a in raw if isinstance(a, str)] \
        if isinstance(raw, list) else []
    if not any(_same_name(a, name) for a in aliases):
        return f"aliases do not hold {name}"
    for key, kept in (("aliases", aliases_before), ("gm_aliases", gm_kept)):
        lost = _lost(kept, _names_of(fm, key))
        if lost:
            return f"{key} lost {', '.join(lost)}"
    if face:
        if _one_picture(fm, "portrait") != (face, None):
            return f"portrait is not {face}"
        if not value_blank(fm.get("unmasked_portrait")):
            return "unmasked_portrait is not empty"
    return None


def _unmask_edit(vault: Path, rel: str) -> tuple[str | None, dict[str, Any] | None, str]:
    """(new text, the log entry less its session, what changes), or
    (None, None, why not). The new text is read back (`_check_edit`)
    before it is handed out: an edit that did not come out right is a
    why-not, never a text to write."""
    if rel.startswith("_meta/"):
        return None, None, "not a note to unmask: _meta notes are the vault's own"
    full = vault / rel
    if not rel.lower().endswith(".md") or not full.is_file():
        return None, None, "no such note"
    try:
        full.resolve().relative_to(vault.resolve())
    except ValueError:
        return None, None, "outside the vault"
    try:
        with open(full, encoding="utf-8", newline="") as f:
            text = f.read()     # no newline translation: a CRLF note stays CRLF
    except (OSError, UnicodeDecodeError) as e:
        return None, None, f"nothing changed: the note cannot be read ({e})"
    lines = text.splitlines(keepends=True)
    end, error = _unmask_span(lines)
    if error:
        return None, None, f"nothing changed: {error}"
    fm = extract_frontmatter(text) or {}
    name, why = _true_name(fm)
    if why:
        return None, None, why
    face, why = _one_picture(fm, "unmasked_portrait")
    if why:
        return None, None, f"nothing changed: {why}"
    if face and not _picture_in_vault(vault, face):
        return None, None, (f"nothing changed: unmasked_portrait names {face}, which is no picture "
                            f"in the vault; put the picture in the vault or fix the name, then run again")
    old_face = None
    if face:
        old_face, why = _one_picture(fm, "portrait")
        if why:
            return None, None, f"nothing changed: {why}"
        old_face = old_face or None
    eol = "\r\n" if lines[0].endswith("\r\n") else "\n"
    head = [ln.rstrip("\r\n") for ln in lines[1:end]]
    why = _not_plain(head)
    if why:
        return None, None, f"nothing changed: {why}"
    changes: list[str] = []
    gone_all: list[str] = []
    raw = fm.get("aliases")
    # `aliases: Gilt` written alone is one alias, kept.
    aliases = [raw] if isinstance(raw, str) and raw.strip() else \
        [a for a in raw if isinstance(a, str)] if isinstance(raw, list) else []
    try:
        if any(_same_name(a, name) for a in aliases):
            changes.append(f"aliases already hold {name}")
        else:
            _add_to_list(head, "aliases", name)
            changes.append(f"aliases + {name}")
        # The secret is out: a gm_aliases entry holding the true name ("Brother
        # Lucan" for "Lucan") would keep the site stripping it and the leak check
        # flagging it.
        for gone in _drop_from_list(head, "gm_aliases", name):
            changes.append(f"gm_aliases - {gone}")
            gone_all.append(gone)
    except ListShapeError as e:
        return None, None, f"nothing changed: {e}"
    _set_value(head, "unmasked_name", '""')
    if face:
        _set_value(head, "portrait", yaml_scalar(face))
        _set_value(head, "unmasked_portrait", '""')
        changes.append(f"portrait {old_face or '(none)'} → {face}")
    # Playing Them (the rule above), only when it has an Unmasked line with a
    # voice in it (without one the true self speaks as the disguise does): every
    # Speech becomes Disguise and every Unmasked becomes Speech, each line
    # keeping its own ending.
    body = lines[end + 1:]
    section = _playing_them(body)
    labels = [(i, *_label_of(body[i])) for i in section]
    # The run sheet's test (`unmaskedPlayAsOf`): every Unmasked value, its
    # continuation lines included, joined; usable when there is one and no
    # `{placeholder}` is in it.
    unmasked_voice = "\n\n".join(_label_value(body, i) for i, _, label, value in labels
                                  if label == "unmasked" and value)
    if unmasked_voice and "{" not in unmasked_voice:
        renamed = {"speech": 0, "unmasked": 0}
        for i, bullet, label, _ in labels:
            if label not in renamed:
                continue
            text = body[i].rstrip("\r\n")
            ending = body[i][len(text):]
            after = text.index(":**", len(bullet)) + 3
            new_label = "Disguise" if label == "speech" else "Speech"
            body[i] = f"{bullet}**{new_label}:**{text[after:]}{ending}"
            renamed[label] += 1
        if renamed["speech"]:
            changes.append("Speech is now Disguise")
        if renamed["unmasked"]:
            changes.append("Unmasked is now Speech")
    new = "---" + eol + eol.join(head) + eol + "---" + eol + "".join(body)
    gm_kept = list(_names_of(fm, "gm_aliases"))
    for g in gone_all:
        hit = next((i for i, k in enumerate(gm_kept) if _same_name(k, g)), None)
        if hit is not None:
            del gm_kept[hit]
    wrong = _check_edit(new, name, face, _names_of(fm, "aliases"), gm_kept)
    if wrong:
        return None, None, f"nothing changed: the edit did not come out right ({wrong})"
    entry = {"kind": "unmask", "path": rel, "name": name, "old_portrait": old_face}
    return new, entry, "; ".join(changes)


def _load_log(vault: Path) -> dict[str, Any]:
    target = vault / LOG
    if not target.is_file():
        today = date.today().isoformat()
        return {"entries": [{
            "before_tracking": True, "date": today,
            "note": "Everything published by this date counts as revealed."}]}
    data = json.loads(target.read_text(encoding="utf-8"))
    if not isinstance(data, dict) or not isinstance(data.get("entries"), list):
        raise ValueError(f"{LOG} is not a reveals log")
    return data


def _merge_entry(log: dict[str, Any], session: str, published: list[str],
                 released: list[dict[str, str]]) -> None:
    today = date.today().isoformat()
    entry = next((e for e in log["entries"]
                  if isinstance(e, dict) and e.get("session") == session
                  and "kind" not in e), None)
    if entry is None:
        entry = {"session": session, "date": today, "published": [], "released": []}
        log["entries"].append(entry)
    entry["date"] = today
    old_pub = entry.get("published")
    old = old_pub if isinstance(old_pub, list) else []
    entry["published"] = sorted({*(x for x in old if isinstance(x, str)), *published})
    old_rel = entry.get("released")
    kept: list[Any] = []
    seen = {(r["page"], r["what"]) for r in released}
    for r in old_rel if isinstance(old_rel, list) else []:
        if isinstance(r, dict) and isinstance(r.get("page"), str) \
                and isinstance(r.get("what"), str):
            seen.add((r["page"], r["what"]))
        else:
            kept.append(r)      # hand-edited: kept as written, not merged
    entry["released"] = [{"page": p, "what": w} for p, w in sorted(seen)] + kept


def _write_log(vault: Path, log: dict[str, Any]) -> None:
    target = vault / LOG
    target.parent.mkdir(parents=True, exist_ok=True)
    tmp = target.with_name(f".{target.name}.{os.getpid()}.tmp")
    try:
        with open(tmp, "w", encoding="utf-8", newline="") as f:
            f.write(json.dumps(log, indent=2, ensure_ascii=False) + "\n")
        os.replace(tmp, target)
    except OSError:
        tmp.unlink(missing_ok=True)
        raise


def _unmasked_before(vault: Path, rel: str, log: dict[str, Any]) -> str | None:
    """The session a note was unmasked in, when it is done: the log holds an
    unmask entry for it, its unmasked_name is empty and its aliases hold
    that entry's name. None otherwise."""
    entries = [e for e in log.get("entries", []) if isinstance(e, dict)
               and e.get("kind") == "unmask" and e.get("path") == rel]
    if not entries:
        return None
    try:
        fm = extract_frontmatter((vault / rel).read_text(encoding="utf-8")) or {}
    except (OSError, UnicodeDecodeError):
        return None
    last = entries[-1]
    if not value_blank(fm.get("unmasked_name")) or \
            not any(_same_name(a, str(last.get("name", ""))) for a in _names_of(fm, "aliases")):
        return None
    return str(last.get("session") or "an earlier session")


def _replace_file(target: Path, data: bytes) -> None:
    """Write `data` to `target` whole or not at all: into a temp file in the
    same folder, then moved over it (`os.replace`), as `_write_log` does. A
    write that fails (a full disk) leaves `target` as it was."""
    tmp = target.with_name(f".{target.name}.{os.getpid()}.tmp")
    try:
        with open(tmp, "wb") as f:
            f.write(data)
        os.replace(tmp, target)
    except OSError:
        tmp.unlink(missing_ok=True)
        raise


def _log_writable(vault: Path) -> str | None:
    """Why the log cannot be written, or None: a file is made beside it
    and taken away again."""
    target = vault / LOG
    probe = target.with_name(f".{target.name}.{os.getpid()}.probe")
    try:
        target.parent.mkdir(parents=True, exist_ok=True)
        probe.write_text("", encoding="utf-8")
        probe.unlink()
    except OSError as e:
        return e.strerror or str(e)
    return None


def run(vault: Path, session: str, publish: list[str], released: list[tuple[str, str]],
        write: bool, unmask: list[str] | None = None) -> tuple[list[str], int]:
    rows: list[str] = []
    counts = {"publish": 0, "clear": 0, "stamp": 0, "unmask": 0, "log": 0, "errors": 0}

    def row(verb: str, path: str, detail: str = "") -> None:
        rows.append(f"{verb}\t{path}\t{detail}")

    def error(path: str, why: str) -> None:
        counts["errors"] += 1
        row("ERROR", path, why)

    met_cache: list[set[str]] = []

    def met() -> set[str]:
        """The notes the session's play records show the party met, read once."""
        if not met_cache:
            met_cache.append(encountered(vault, session))
        return met_cache[0]

    wanted: list[str] = []
    refused: set[str] = set()
    flagged: set[str] = set()       # met in play, carrying a prep-time publish: false
    for raw in publish:
        rel = normalize_file_arg(raw)
        why = _refusal(vault, rel, met)
        if not why and publish_mode(extract_frontmatter(
                (vault / rel).read_text(encoding="utf-8"))) == "none":
            flagged.add(rel)
        if why:
            error(rel, why)
            refused.add(rel)
        elif rel not in wanted:
            wanted.append(rel)
    if wanted and _site_config(vault)[0] is None:
        for rel in wanted:
            error(rel, "no site to publish through")
        wanted = []

    published: list[str] = []
    if wanted:
        before, why = publish_state(vault)
        if before is None:
            for rel in wanted:
                error(rel, f"publish refused, nothing changed: {why}")
            wanted = []
        else:
            listed = [r for r in wanted if _nfc(r) in before]
            fresh = [r for r in wanted if r not in listed]
            # Listed but withheld, the site showed nothing of it: lifting withheld
            # is this session's reveal, logged and stamped like a new publish.
            lifted: list[str] = []
            unknown: dict[str, str] = {}
            for rel in listed:
                try:
                    if note_withheld((vault / rel).read_text(encoding="utf-8"))[0]:
                        lifted.append(rel)
                except PublishToolUnavailable as e:
                    unknown[rel] = str(e)
            already = [r for r in listed if r not in lifted]
            revealing = [*fresh, *lifted]
            verb_pub, verb_clear, verb_stamp = ("PUBLISHED", "CLEARED", "STAMPED") if write \
                else ("WOULD-PUBLISH", "WOULD-CLEAR", "WOULD-STAMP")
            props: set[str] = set()
            no_page: dict[str, str] = {}
            if revealing:
                found, no_page, why = prop_paths(vault)
                if found is None:
                    row("WARNING", "-", f"revealed_in not written: {why}")
                else:
                    props = found
            # Know the edit can be done before anything is published: the
            # clear, and on a prop revealed now with no arrival yet, the stamp,
            # one write per note. A note published before is never stamped.
            def edit(rel: str, **kw: Any) -> tuple[str | None, str | None]:
                return _frontmatter_edit(vault, rel, drop_publish=rel in flagged, **kw)
            lifts = {r for r in wanted
                     if _frontmatter_edit(vault, r, clear=True, stamp=None)[0] is not None}
            edits: dict[str, tuple[str | None, str | None]] = {}
            clearing: set[str] = set()
            stamping: set[str] = set()
            unstamped: dict[str, str] = {}     # a prop not stamped, and why
            for rel in wanted:
                edits[rel] = edit(rel, clear=True, stamp=None)
                new, problem = edits[rel]
                if new is not None:
                    clearing.add(rel)
                if problem or rel not in revealing or _nfc(rel) not in props:
                    continue
                # Probed without the publish drop, or a note that already has its
                # arrival would look editable and be reported stamped.
                if _frontmatter_edit(vault, rel, clear=False, stamp=session)[0] is None:
                    unstamped[rel] = "revealed_in already set" if _has_frontmatter(vault, rel) \
                        else "revealed_in not written: the note has no frontmatter"
                else:
                    stamping.add(rel)
                    edits[rel] = edit(rel, clear=True, stamp=session)
            for rel in revealing:
                if _nfc(rel) in no_page:
                    stamped = (f"; revealed_in: [[{session}]] "
                               + ("is" if write else "would be") + " written all the same") \
                        if rel in stamping else ""
                    row("WARNING", rel, _no_page_why(rel, no_page[_nfc(rel)]) + stamped)
            for rel in list(fresh):
                if edits[rel][1]:
                    error(rel, f"not published, nothing changed: {edits[rel][1]}")
                    fresh.remove(rel)
            done = list(fresh)
            # The publish tool reads the note itself: a prep-time `publish: false`
            # goes first, and comes back if the note does not end up publishing.
            dropped: dict[str, tuple[int, str]] = {}    # rel -> (line index, the removed line)
            if write:
                for rel in [r for r in fresh if r in flagged]:
                    try:
                        dropped[rel] = _drop_publish_line(vault, rel)
                    except (OSError, ValueError) as e:
                        # Every flag already taken out goes back before anything else.
                        for put in list(dropped):
                            bad = _put_publish_line_back(vault, put, *dropped.pop(put))
                            if bad:
                                error(put, f"publish: false could not be put back ({bad}); "
                                           "the note is hidden by nothing now")
                        for r in [x for x in fresh if x in flagged]:
                            error(r, f"not published, nothing changed: {e}")
                            fresh.remove(r)
                        break
                done = list(fresh)
            if write and fresh:
                try:
                    done, why = apply_publish(vault, fresh, before)
                except BaseException:
                    for put in dropped:
                        _put_publish_line_back(vault, put, *dropped[put])
                    raise
                if why:
                    for rel in fresh:
                        error(rel, f"publish failed, nothing changed: {why}")
                else:
                    for rel in fresh:
                        if rel not in done:
                            error(rel, "the publish tool does not list it as "
                                       "publishing; withheld kept")
                for rel, (at, line) in dropped.items():
                    if rel not in done:
                        bad = _put_publish_line_back(vault, rel, at, line)
                        if bad:
                            error(rel, f"publish: false could not be put back ({bad}); "
                                       "the note is hidden by nothing now")
            for rel in already:
                why_not = f"withheld unknown ({unknown[rel]}), so " if rel in unknown else ""
                row("SKIP", rel, f"already published; {why_not}not logged for this session")
            for rel in [*done, *lifted, *already]:
                if rel in done:
                    counts["publish"] += 1
                    row(verb_pub, rel)
                    published.append(rel)
                new, problem = edits[rel]
                if problem:
                    error(rel, problem)
                elif new is not None:
                    if write:
                        try:
                            (vault / rel).write_text(new, encoding="utf-8", newline="")
                        except OSError as e:
                            undone = [w for w, on in (("withheld not cleared", rel in clearing),
                                                      ("revealed_in not written", rel in stamping))
                                      if on]
                            error(rel, f"{', '.join(undone)}: {e}")
                            continue
                    if rel in lifted:
                        counts["publish"] += 1
                        row(verb_pub, rel, "already on the publish list; withheld lifted")
                        published.append(rel)
                    if rel in clearing and rel in lifts:
                        counts["clear"] += 1
                        row(verb_clear, rel, "withheld: false")
                    if rel in flagged:
                        counts["clear"] += 1
                        row(verb_clear, rel, "publish: false (the play records show the "
                                             "party met it, so the prep-time flag goes)")
                    if rel in stamping:
                        counts["stamp"] += 1
                        row(verb_stamp, rel, f"revealed_in: [[{session}]]"
                            + ("" if write or rel in lifted else " if it publishes"))
                if rel in unstamped:
                    row("SKIP", rel, unstamped[rel])

    unmasked: list[dict[str, Any]] = []
    asked = list(dict.fromkeys(normalize_file_arg(r) for r in unmask or []))
    if asked:
        # The log is checked first, read and (on --write) written to: a note must
        # never be unmasked with its old face logged nowhere.
        problem = None
        log_now: dict[str, Any] = {"entries": []}
        try:
            log_now = _load_log(vault)
        except (OSError, ValueError) as e:
            problem = f"{LOG} cannot be read ({e})"
        if problem is None and write:
            why = _log_writable(vault)
            problem = f"{LOG} cannot be written ({why})" if why else None
        if problem:
            for raw in asked:
                error(raw, f"not unmasked, nothing changed: {problem}")
            asked = []
    # Every note is checked before any is written: a batch is all or nothing.
    unmasks: dict[str, tuple[str, dict[str, Any], str]] = {}
    refused_unmask: list[str] = []
    for raw in asked:
        new_text, entry, said = _unmask_edit(vault, raw)
        done_in = _unmasked_before(vault, raw, log_now) if new_text is None else None
        if done_in is not None:
            row("SKIP", raw, f"already unmasked in {done_in}; nothing to do")
        elif new_text is None or entry is None:
            error(raw, said)
            refused_unmask.append(raw)
        else:
            unmasks[raw] = (new_text, entry, said)
    if refused_unmask:
        for raw in unmasks:
            error(raw, f"not unmasked, nothing changed: {', '.join(refused_unmask)} in the same run "
                       f"was refused, and an unmasking is all or nothing; fix it or leave it out, then run again")
        unmasks = {}
    written: list[tuple[str, bytes]] = []
    if write and unmasks:
        # Each note is written whole or not at all (`_replace_file`). When one
        # fails, the notes this run already wrote are put back, the ones after it
        # are not touched, and every note gets a row saying which.
        order = list(unmasks)
        for n, raw in enumerate(order):
            try:
                was = (vault / raw).read_bytes()
                _replace_file(vault / raw, unmasks[raw][0].encode("utf-8"))
            except OSError as e:
                error(raw, f"not unmasked, nothing changed: {e}")
                stuck: list[str] = []
                for put, text_before in written:
                    try:
                        _replace_file(vault / put, text_before)
                        error(put, f"not unmasked, put back as it was: {raw} could not be written")
                    except OSError as e2:
                        error(put, f"could not be put back after {raw} failed ({e2}); it is unmasked")
                        stuck.append(put)
                for later in order[n + 1:]:
                    error(later, f"not unmasked, nothing changed: {raw} could not be written")
                unmasks = {d: unmasks[d] for d in stuck}
                break
            written.append((raw, was))
    unmask_row: dict[str, int] = {}
    for raw, (_, entry, said) in unmasks.items():
        counts["unmask"] += 1
        unmask_row[raw] = len(rows)
        row("UNMASKED" if write else "WOULD-UNMASK", raw, said)
        unmasked.append({**entry, "session": session, "date": date.today().isoformat()})

    # What came out on a page that was refused is not logged either.
    refused_paths = {os.path.normpath(r) for r in refused}
    items = [{"page": normalize_file_arg(p), "what": w} for p, w in released
             if os.path.normpath(normalize_file_arg(p)) not in refused_paths]
    if published or items or unmasked:
        counts["log"] = 1
        said = f"{session}: {len(published)} published, {len(items)} released"
        if unmasked:
            said += f", {len(unmasked)} unmasked"
        row("LOGGED" if write else "WOULD-LOG", LOG, said)
        if write:
            try:
                log = _load_log(vault)
                if published or items:
                    _merge_entry(log, session, published, items)
                log["entries"].extend(unmasked)
                _write_log(vault, log)
            except (OSError, ValueError) as e:
                counts["log"] = 0
                error(LOG, f"not logged: {e}")
                # The log is part of an unmasking (it keeps the old face): the notes
                # this run unmasked are put back, so a later run can do them again.
                for put, text_before in written:
                    if put not in unmask_row:
                        continue
                    counts["unmask"] -= 1
                    counts["errors"] += 1
                    try:
                        _replace_file(vault / put, text_before)
                        rows[unmask_row[put]] = (f"ERROR\t{put}\tnot unmasked, put back as it was: "
                                                 f"{LOG} could not be written ({e})")
                    except OSError as e2:
                        rows[unmask_row[put]] = (f"ERROR\t{put}\tunmasked but not logged, and it could not be "
                                                 f"put back ({e2}): {unmasks[put][2]}")
    rows.append(f"# publish: {counts['publish']} clear: {counts['clear']} "
                f"stamp: {counts['stamp']} unmask: {counts['unmask']} "
                f"log: {counts['log']} errors: {counts['errors']}")
    return rows, (1 if counts["errors"] else 0)


def build_parser() -> argparse.ArgumentParser:
    ap = argparse.ArgumentParser(
        description="Publish what a session let the players learn, lift "
                    "withheld, unmask a disguised NPC, and log it. Dry run unless --write.")
    ap.add_argument("vault", type=Path, help="the vault folder")
    ap.add_argument("--session", required=True, help="the session's name, e.g. 'Session 12'")
    ap.add_argument("--publish", action="append", default=[], metavar="PATH", help="a note to publish")
    ap.add_argument("--released", action="append", default=[], metavar="PATH=WHAT", help="a note and what came out of it, to log")
    ap.add_argument("--unmask", action="append", default=[], metavar="PATH",
                    help="a disguised NPC the players saw unmasked: its unmasked_name "
                         "and unmasked_portrait become its own")
    ap.add_argument("--write", action="store_true", help="make the changes (default: preview)")
    ap.epilog = 'Example: gma reveal "<vault>" --session "<title>" --publish "<path>" --write'
    return ap


def _parse(argv: list[str] | None) -> argparse.Namespace:
    ap = build_parser()
    args = ap.parse_args(argv)
    if not args.vault.is_dir():
        ap.error(f"{args.vault} is not a folder")
    if not args.session.strip():
        ap.error("--session is empty")
    for r in args.released:
        page, _, what = r.partition("=")
        if not page.strip() or not what.strip():
            ap.error(f"--released needs PATH=what came out, got {r!r}")
    return args


def main(argv: list[str] | None = None) -> int:
    try:
        args = _parse(argv)
    except SystemExit as e:
        return int(e.code) if isinstance(e.code, int) else 2
    released = [(p.strip(), w.strip()) for p, _, w in (r.partition("=") for r in args.released)]
    rows, code = run(args.vault, args.session.strip(), args.publish, released, args.write,
                     args.unmask)
    print("\n".join(rows))
    return code


if __name__ == "__main__":
    sys.exit(main())
