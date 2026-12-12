#!/usr/bin/env python3
"""One vault model for every bundled script.

Owns the pieces each utility used to keep a private copy of: the
frontmatter reader and its YAML scalar rules, the frontmatter *line*
editors (surgical edits that preserve everything else byte-for-byte),
wikilink parsing and name normalization, the fenced-block / marker /
excluded-section scanner that mirrors the publish pipeline, and the
small vault queries (file walk, active PCs, plugin version).

Every other script in this directory imports from here rather than
re-deriving the same regexes: three private copies of "what counts as
frontmatter" is how the fm dict and the body strip drift apart.
Stdlib only, Python 3.10+.

`scan_body` mirrors tools/publish/lib/processor.js but is NOT byte-parity
with it. Headings inside code fences are inert here; `filterSections` in
the publish tool does not track fences, so a fenced `## GM Notes` example
still starts exclusion on the site. The divergence is deliberate and one
-directional: this module errs toward reporting a line as published, which
is the safe direction for a leak check — it over-reports what a reader
might see rather than quietly assuming something is hidden. gm-leak no
longer reads it: `build_lines` asks the publish tool instead (#441).
"""

from __future__ import annotations

import atexit
import copy
import json
import os
import re
import shutil
import subprocess
import sys
import threading
import time
import unicodedata
from bisect import bisect_left
from collections.abc import Callable, Sequence
from contextlib import contextmanager
from dataclasses import dataclass
from functools import lru_cache
from pathlib import Path
from typing import Any, Iterable, Iterator, Literal

import install_layout
from install_layout import LAYOUT, MANIFESTS, MISSING_TOOL

# --------------------------------------------------------------------------
# Vault walking
# --------------------------------------------------------------------------

SKIP_DIRS = {"_Templates", "_templates", "_inbox"}
# The vault agent's instructions at the root: not notes (agent_block.py
# writes the plugin's block in them). Root only and case-blind, the same
# rule as the publish tool's lib/agent-files.js.
AGENT_FILES = ("CLAUDE.md", "AGENTS.md")
_AGENT_FILES_LOWER = {name.lower() for name in AGENT_FILES}


def agent_files(vault: Path) -> list[str]:
    """The agent files at the vault's root, by their names on disk
    (`claude.md` as it is spelt), sorted; matched case-blind, as
    is_skipped_path skips them. Empty when the root cannot be listed."""
    try:
        with os.scandir(vault) as entries:
            return sorted(e.name for e in entries
                          if e.name.lower() in _AGENT_FILES_LOWER
                          and e.is_file())
    except OSError:
        return []

# Top-level folders whose notes are records of the past (QA reports,
# archives). Links written in them are not reported as broken; notes in
# them still count as link targets.
# Where a note goes when it is kept but no longer live (an NPC merged into
# its PC note: npc_merge.py).
ARCHIVE_DIR = "_archive"
UNCHECKED_DIRS: tuple[str, ...] = ("_QA", ARCHIVE_DIR)
LINK_RE = re.compile(r"!?\[\[([^\[\]]+?)\]\]")
# A note may open with a UTF-8 byte-order mark (some Windows editors add one,
# #593); the block is read past it.
FRONTMATTER_RE = re.compile(r"^\ufeff?---\r?\n(.*?)\r?\n---(?:\r?\n|$)", re.DOTALL)


def normalize_file_arg(raw: str) -> str:
    """A `--file` value as a vault-relative posix path.

    Converts backslashes to `/` and strips a leading `./` (repeated, not
    just once) and a trailing `/`. This is prefix stripping, not
    character-class stripping — `../foo.md` is left alone rather than
    losing its leading dots, so a caller checking whether the result
    still resolves inside the vault sees the real path. Does not touch
    interior `..` segments; callers that must keep a path inside the
    vault check that themselves (see `vault_check.py main()`).
    """
    value = raw.strip().replace("\\", "/")
    while value.startswith("./"):
        value = value[2:]
    return value.rstrip("/")


def is_skipped_path(rel: str, skip_dirs: set[str] = SKIP_DIRS) -> bool:
    """Would `vault_files` skip this vault-relative posix path?

    True for a hidden directory/file (a leading `.` on any path
    segment) or a top-level directory in `skip_dirs` (templates, the
    `_inbox` staging area), and the agent instructions at the vault's
    root (`AGENT_FILES`), which are not notes. Shared with the `--file` existence check in
    `vault_check.py main()`, so a path that is real on disk but would
    never be walked — `_Templates/Foo.md` — is reported as the same
    clear error as a path that doesn't exist at all, rather than a
    silently empty report.
    """
    if "/" not in rel and rel.lower() in _AGENT_FILES_LOWER:
        return True
    parts = rel.split("/")
    if any(p.startswith(".") for p in parts):
        return True
    return parts[0] in skip_dirs


def is_unchecked_source(rel: str) -> bool:
    """Is this vault-relative posix path a note whose links are not
    checked (one under a top-level `UNCHECKED_DIRS` folder)?"""
    parts = rel.split("/")
    return len(parts) > 1 and parts[0] in UNCHECKED_DIRS


def is_midwife_draft(rel: str) -> bool:
    """A file in the Midwife's workspace (`_midwife/`): its drafts, briefs and seeds. It
    keeps them on purpose, so no check that compares or grades notes reads them (#826)."""
    return rel.split("/", 1)[0] == "_midwife"


def run_sheet_left_out(rel: str) -> bool:
    """Whether the run sheet's reader never reads this note
    (tools/publish/lib/run-sheet/notes.js `isLeftOut`): a folder at any
    depth that is hidden or is one of RUN_SHEET_LEFT_OUT, in any case."""
    return any(seg.startswith(".") or seg.lower() in RUN_SHEET_LEFT_OUT
               for seg in rel.split("/")[:-1])


def is_record_copy(rel: str) -> bool:
    """A note no name means: archived, a QA report, or a Midwife draft."""
    return is_unchecked_source(rel) or is_midwife_draft(rel)


def campaign_overview(notes: Iterable[tuple[str, dict[str, Any]]]
                      ) -> str | None:
    """The Campaign Overview's path among (path, frontmatter) pairs: the
    first by path whose `type` is `campaign_overview`, a record copy
    (`is_record_copy`) never; None when there is none."""
    hits = sorted(rel for rel, fm in notes
                  if entity_type(fm) == "campaign_overview"
                  and not is_record_copy(rel))
    return hits[0] if hits else None


def vault_files(vault: Path, folder: str | None = None,
                files: Iterable[str] | None = None,
                skip_dirs: set[str] = SKIP_DIRS,
                newer_than: float | None = None,
                newline: str | None = None) -> Iterator[tuple[str, str]]:
    """Yield (vault-relative posix path, text) for every readable note.

    `newline` is `open`'s: None reads with universal newlines (`\\r` and
    `\\r\\n` become `\\n`), "" yields the text as written.

    Hidden directories and `skip_dirs` (templates, the `_inbox` staging
    area) are skipped; an unreadable file warns on stderr rather than
    aborting the walk. Sorted, so every caller's output is stable.

    `files`, when given, restricts the walk to that exact set of
    vault-relative paths (as `--file` collects them, run through
    `normalize_file_arg`) — combined with `folder` by AND, not OR, so a
    caller can pass both. A path in `files` that names no real note
    yields nothing here, which is why callers that need a clear error
    validate existence themselves (with `is_skipped_path` too) before
    walking.

    `newer_than`, when given, keeps only files whose mtime is at or
    after it (an epoch timestamp, as `--newer-than <path>` derives from
    that path's own `st_mtime`) — a backstop scope for "everything
    touched since I started", independent of an explicit `files` list
    and combined with `folder`/`files` by AND like everything else here.
    """
    wanted = ({normalize_file_arg(f) for f in files}
              if files is not None else None)
    for path in sorted(vault.rglob("*.md")):
        rel = path.relative_to(vault).as_posix()
        if is_skipped_path(rel, skip_dirs):
            continue
        if folder and not rel.startswith(folder.strip("/") + "/"):
            continue
        if wanted is not None and rel not in wanted:
            continue
        try:
            if newer_than is not None and path.stat().st_mtime < newer_than:
                continue
            with path.open(encoding="utf-8", errors="replace",
                           newline=newline) as f:
                text = f.read()
        except OSError as e:
            print(f"warning: unreadable {rel}: {e}", file=sys.stderr)
            continue
        yield rel, text


# --------------------------------------------------------------------------
# Frontmatter reading
# --------------------------------------------------------------------------

# A complete quoted scalar and nothing else after it but blanks or a comment.
# The closing quote is the *unescaped* one (`\"` inside double quotes, `''`
# inside single), so `"5'4\" - 6'0\""` is one value rather than a truncated
# prefix. Content after the closing quote means the line is not a valid quoted
# scalar at all — see scalar_value.
QUOTED_SCALAR_RE = re.compile(
    r"""^(?:"((?:\\.|[^"\\])*)"|'((?:''|[^'])*)')\s*(?:\#.*)?$"""
)


# YAML 1.2's double-quoted escapes (spec 5.7), each read on its own so one
# that is unusual (`\\x41`) does not stop the rest (`\\t`) being decoded.
_YAML_ESCAPES = {"0": "\0", "a": "\a", "b": "\b", "t": "\t", "\t": "\t",
                 "n": "\n", "v": "\v", "f": "\f", "r": "\r", "e": "\x1b",
                 " ": " ", '"': '"', "/": "/", "\\": "\\", "N": "\x85",
                 "_": "\xa0", "L": "\u2028", "P": "\u2029"}
_YAML_ESCAPE_RE = re.compile(
    r"\\(x[0-9A-Fa-f]{2}|u[0-9A-Fa-f]{4}|U[0-9A-Fa-f]{8}|.)", re.DOTALL)


def _yaml_escape(m: re.Match[str]) -> str:
    code = m.group(1)
    if code[0] in "xuU" and len(code) > 1:
        return chr(int(code[1:], 16))
    # an escape YAML does not have is kept as written
    return _YAML_ESCAPES.get(code, m.group(0))


def _decode_double_quoted(inner: str) -> str:
    """A double-quoted scalar's content with its escapes decoded as YAML
    reads them (#597); `yaml_scalar` writes a subset of these."""
    return _YAML_ESCAPE_RE.sub(_yaml_escape, inner)


def scalar_value(value: str) -> str:
    """Unwrap a YAML scalar: quoted content, or unquoted up to a comment.

    A quoted scalar with trailing content (`type: "npc" trailing`) is not
    valid YAML. Unwrapping it would hand a clean-looking `npc` to the type
    and predicate checks and pass malformed frontmatter silently, so the raw
    text is returned instead and the caller reports it.
    """
    text = value.strip()
    m = QUOTED_SCALAR_RE.match(text)
    if m:
        if m.group(1) is None:
            return m.group(2).replace("''", "'")
        return _decode_double_quoted(m.group(1))
    # Unquoted: a ' #' starts a YAML comment, and so does a leading '#'.
    if text.startswith("#"):
        return ""
    return re.split(r"\s+#", text, maxsplit=1)[0].strip()


# One flow-list item: a whole quoted scalar (a comma inside it is content,
# as in "Smith, Jr") or bare text up to the next comma.
FLOW_ITEM_RE = re.compile(
    r"""\s*("(?:\\.|[^"\\])*"|'(?:''|[^'])*'|[^,]*?)\s*(?:,|$)""")


def _list_item(raw: str) -> str:
    """One list item: a quoted one decoded as a quoted value is (#597);
    anything else up to a ` #` comment, as a value is (`- #tag` is not
    dropped as a comment)."""
    item = raw.strip()
    if QUOTED_SCALAR_RE.match(item):
        return scalar_value(item)
    item = re.split(r"\s+#", item, maxsplit=1)[0].strip()
    return item.strip('"').strip("'")


def extract_frontmatter(content: str) -> dict[str, Any] | None:
    """Extract YAML frontmatter from markdown content."""
    # Handle both LF and CRLF line endings
    match = FRONTMATTER_RE.match(content)
    if not match:
        return None

    frontmatter: dict[str, Any] = {}
    yaml_content = match.group(1)

    # Simple YAML parsing (handles flat key: value and arrays)
    current_key = None
    for line in yaml_content.split("\n"):
        # Skip empty lines, and comment lines (a template's `# gravity: 1.2`
        # shows an optional field; it is not a key)
        if not line.strip() or line.lstrip().startswith("#"):
            continue

        # Array item
        if line.strip().startswith("- "):
            if current_key and current_key in frontmatter:
                if not isinstance(frontmatter[current_key], list):
                    frontmatter[current_key] = []
                frontmatter[current_key].append(_list_item(line.strip()[2:]))
            continue

        # Key: value pair
        if ":" in line and not line.startswith(" ") and not line.startswith("\t"):
            key, _, value = line.partition(":")
            key = key.strip()
            # A quoted value is a string whatever it holds (#604, #638);
            # only an unquoted [..] is a flow list.
            quoted = bool(QUOTED_SCALAR_RE.match(value.strip()))
            value = scalar_value(value)

            if quoted:
                frontmatter[key] = value
            # Handle empty value (might be start of array)
            elif value == "" or value == "[]":
                frontmatter[key] = []
            elif value.startswith("[") and value.endswith("]"):
                # Inline array: aliases: [Doc, "The Colonel"]
                frontmatter[key] = [
                    _list_item(v) for v in FLOW_ITEM_RE.findall(value[1:-1])
                    if v.strip()]
            else:
                frontmatter[key] = value
            current_key = key

    return frontmatter


def entity_type(fm: dict[str, Any] | None) -> str:
    """A file's `type` as a string, or "" when it has no usable one.

    `extract_frontmatter` hands back `[]` for a bare `type:` line and a
    list for `type: [a, b]`, so the raw value is not always hashable.
    Every `type in SOME_SET` test would raise `TypeError` on such a file
    and take the whole run down; a malformed `type` is ordinary bad-vault
    input, so it reduces to "" and simply matches nothing.
    """
    value = (fm or {}).get("type")
    return value if isinstance(value, str) else ""


def raw_frontmatter(text: str) -> str:
    """The inner YAML text of the frontmatter block, or "" when absent."""
    m = FRONTMATTER_RE.match(text)
    return m.group(1) if m else ""


def body_of(text: str) -> str:
    """Everything after the closing `---`, stripped; the whole text if
    there is no frontmatter block."""
    m = re.match(r"^\ufeff?---\r?\n.*?\r?\n---\r?\n?(.*)$", text, re.DOTALL)
    return (m.group(1) if m else text).strip()


def _nested_block(raw: str, key: str) -> list[str]:
    """The indented lines belonging to a top-level `key:` block.

    Empty when the key is absent or carries a value of its own (a scalar
    or an inline flow collection opens no block).
    """
    lines = raw.split("\n")
    for i, line in enumerate(lines):
        m = re.match(rf"^{re.escape(key)}:\s*(.*)$", line)
        if not m:
            continue
        value = m.group(1).strip()
        if value and not value.startswith("#"):
            return []
        block = []
        for nxt in lines[i + 1:]:
            if nxt.strip() and not nxt[:1].isspace():
                break
            block.append(nxt)
        return block
    return []


def has_nested_block(raw: str, key: str) -> bool:
    """Whether a top-level `key:` in the raw frontmatter has indented lines
    under it (a map such as a session's `documents:`), which
    `extract_frontmatter` reads as an empty value."""
    return any(ln.strip() and not ln.strip().startswith("#")
               for ln in _nested_block(raw, key))


def nested_mapping(text: str, key: str) -> dict[str, str]:
    """Child key -> scalar value for the block indented under `key:`.

    Covers the nested shape the vault schema uses: a session index's
    `documents:` map. Only the block's own level is read — a grandchild
    belongs to its parent's block, not this one. An inline list value
    (`exclude_sections: ["A", "B"]`) is returned raw; for a parsed
    setting ask the publish tool (`settings`).
    """
    out: dict[str, str] = {}
    indent: int | None = None
    for line in _nested_block(raw_frontmatter(text), key):
        stripped = line.strip()
        if not stripped or stripped.startswith("#"):
            continue
        depth = len(line) - len(line.lstrip())
        if indent is None:
            indent = depth
        if depth > indent or stripped.startswith("- "):
            continue
        m = re.match(r"^([^:\s][^:]*):\s*(.*)$", stripped)
        if m:
            out[m.group(1).strip()] = scalar_value(m.group(2))
    return out


# --------------------------------------------------------------------------
# Frontmatter line editing
#
# These operate on the *raw lines* between the delimiters, so an edit
# touches only the targeted line: body content, other fields, comments and
# the file's own line endings are preserved byte-for-byte.
# --------------------------------------------------------------------------

YAML_LINE_RE = re.compile(r"^\s*$|^\s*#|^[\w.-]+:|^\s*-\s|^\s+[^\s#:][^:]*:(\s|$)")
MARGIN_ITEM_RE = re.compile(r"^-\s")
LIST_KEY_RE = re.compile(r"^[\w.-]+:\s*(#.*)?$")


def frontmatter_span(lines: list[str]) -> tuple[int, str | None]:
    """Return (index of closing delimiter line, error).

    Fail-safe rules: the file must open with exactly `---` (after a
    byte-order mark, if it has one: #593); the FIRST
    subsequent line starting with `---` must be exactly `---` (a
    malformed delimiter like `--- ` is an error, not a reason to keep
    scanning into the body); every line between must look like YAML.
    """
    if not lines or lines[0].lstrip("\ufeff").rstrip("\r\n") != "---":
        return -1, "no frontmatter"
    for i, line in enumerate(lines[1:], start=1):
        stripped = line.rstrip("\r\n")
        if stripped.startswith("---"):
            if stripped != "---":
                return -1, f"malformed frontmatter delimiter {stripped!r}"
            # A `- item` at the margin is YAML only as the list of the key
            # above it (`tags:` then `- a`): an unclosed block followed by
            # body bullets and a `---` rule is not frontmatter.
            in_list = False
            for body_line in lines[1:i]:
                text = body_line.rstrip("\r\n")
                if not YAML_LINE_RE.match(text) or (
                        MARGIN_ITEM_RE.match(text) and not in_list):
                    return -1, ("frontmatter region does not look like "
                                f"YAML ({body_line.rstrip()!r}) — refusing")
                if not text.strip() or text.lstrip().startswith("#") \
                        or text[:1].isspace():
                    continue
                in_list = bool(MARGIN_ITEM_RE.match(text)
                               or LIST_KEY_RE.match(text))
            return i, None
    return -1, "unterminated frontmatter"


def get_key(fm: list[str], key: str) -> str | None:
    """Raw value text after `key:` (whitespace-stripped), or None."""
    pattern = re.compile(rf"^{re.escape(key)}:([^\r\n]*)")
    for line in fm:
        m = pattern.match(line)
        if m:
            return m.group(1).strip()
    return None


# What `voices` prints, and `npc-story` says, for a voice that is not on
# one line (a `|` block, a folded or continued value): read as no voice.
VOICE_UNREADABLE = "(unreadable: write it on one line)"
YAML_NULL_WORDS = {"null", "~"}


def voice_read(text: str) -> str | None:
    """The note's `voice:` as plain text; `""` when absent, empty, a YAML
    null (`null`, `~`, any case) or only a comment; None when it is there
    but not on one line (a block, a folded or continued value, an
    unclosed quote). Read from the raw line, so a value that does not
    sit on one line is told apart from none. Double-quoted: decoded as
    JSON (what `yaml_scalar` writes); single-quoted: `''` is `'`; bare:
    stripped, up to a ` #` comment."""
    lines = text.splitlines(keepends=True)
    end, err = frontmatter_span(lines)
    if err:
        # An indented line (a block or continued value) makes the strict
        # reader refuse the region; read up to the closing line anyway, so
        # a voice written that way is told apart from no voice.
        if not lines or lines[0].lstrip("\ufeff").strip() != "---":
            return ""
        end = next((i for i, line in enumerate(lines[1:], 1)
                    if line.strip() == "---"), -1)
        if end < 0:
            return ""
    fm = lines[1:end]
    at = next((i for i, line in enumerate(fm)
               if re.match(r"voice:", line)), None)
    if at is None:
        return ""
    raw = fm[at][len("voice:"):].strip()
    # The next line that is not an indented comment (YAML reads one as a
    # comment, never as more of the value).
    following = next((ln for ln in fm[at + 1:]
                      if not (ln[:1] in (" ", "\t")
                              and ln.lstrip().startswith("#"))), "")
    continued = bool(following.strip()) and following[:1] in (" ", "\t")
    if raw.startswith('"'):
        try:
            value, _ = json.JSONDecoder().raw_decode(raw)
        except ValueError:
            return None
        return value.strip() if isinstance(value, str) else ""
    if raw.startswith("'"):
        i = 1
        while i < len(raw):
            if raw[i] == "'":
                if raw[i + 1:i + 2] == "'":
                    i += 2
                    continue
                return raw[1:i].replace("''", "'").strip()
            i += 1
        return None
    if raw[:1] in ("|", ">") or continued:
        return None
    value = "" if raw.startswith("#") else re.split(r"\s#", raw, maxsplit=1)[0]
    value = value.strip()
    if value.casefold() in YAML_NULL_WORDS or is_escaped_empty(value):
        return ""
    return value


def voice_value(text: str) -> str:
    """The note's voice as plain text, `""` for none and for one that is
    not on one line (`voice_read` tells those apart)."""
    return voice_read(text) or ""


def set_key(fm: list[str], key: str, value: str, eol: str) -> str:
    """Replace (or append) a top-level `key:` line, keeping its own EOL.

    The line is built literally rather than substituted through `re.sub`:
    a replacement template eats one level of backslash escaping, so a
    value of `"C:\\\\Users\\\\ant"` landed in the file as `"C:\\Users\\ant"`
    and a value containing `\\g<0>` would expand to the whole matched
    line. Values here are already YAML-encoded by `yaml_scalar` /
    `yaml_value_for_cli`; nothing may re-interpret them.
    """
    pattern = re.compile(rf"^{re.escape(key)}:[^\r\n]*")
    for i, line in enumerate(fm):
        m = pattern.match(line)
        if m:
            old = m.group(0)
            # A blank value's trailing `# comment` (`map_of: ""  # the place`)
            # is the GM's note on the field: it stays after the new value.
            rest = old[len(key) + 1:]
            at, _q = _yaml_line_comment(rest, "")
            # `""` or `''` (the shipped templates' blank) counts as blank.
            note = f"  {rest[at:]}" if at is not None and \
                rest[:at].strip() in ("", '""', "''") else ""
            # The pattern consumes everything up to the newline, so the
            # remainder is exactly this line's own EOL — empty only for a
            # file whose last line has none, where adding one would be a
            # change of its own.
            fm[i] = f"{key}: {value}{note}{line[len(old):]}"
            return f"{old.strip()} -> {key}: {value}"
    fm.append(f"{key}: {value}{eol}")
    return f"added {key}: {value}"


def set_nested_key(fm: list[str], parent: str, child: str, value: str,
                   eol: str) -> str:
    """Set `child` inside the `parent:` block, creating what's missing.

    Replaces the child in place when it is already there, else appends it
    at the end of the block using the block's own indent (2 spaces when
    the block is empty or has to be created). Only the parent's own level
    is considered a child, so `documents.plan` never collides with a
    top-level `plan:`.

    Raises `ValueError` when `parent:` already carries an inline value
    (`documents: {plan: "[[P]]"}`, `documents: []`, `documents: {}`).
    Appending a second `parent:` block there would leave the file with a
    duplicate top-level key, which every YAML reader resolves last-wins —
    the inline map's contents would vanish from the whole toolchain while
    the writer reported a successful stamp. Refusing is the contract this
    module already keeps everywhere else: malformed frontmatter is
    refused, never guessed at.
    """
    parent_re = re.compile(rf"^{re.escape(parent)}:\s*(?:#.*)?$")
    inline_re = re.compile(rf"^{re.escape(parent)}:[ \t]+(?!#)\S")
    start = next((i for i, line in enumerate(fm)
                  if parent_re.match(line.rstrip("\r\n"))), None)
    if start is None:
        if any(inline_re.match(line.rstrip("\r\n")) for line in fm):
            raise ValueError(
                f"{parent}: has an inline value — convert it to a block "
                f"mapping by hand")
        fm.append(f"{parent}:{eol}")
        fm.append(f"  {child}: {value}{eol}")
        return f"added {parent}: with {child}: {value}"

    end = len(fm)
    for j in range(start + 1, len(fm)):
        text = fm[j].rstrip("\r\n")
        if text.strip() and not text[:1].isspace():
            end = j
            break

    indent: int | None = None
    for j in range(start + 1, end):
        text = fm[j].rstrip("\r\n")
        if not text.strip():
            continue
        depth = len(text) - len(text.lstrip())
        if indent is None or depth < indent:
            indent = depth

    child_re = re.compile(rf"^(\s+){re.escape(child)}:[^\r\n]*$")
    for j in range(start + 1, end):
        text = fm[j].rstrip("\r\n")
        m = child_re.match(text)
        if m and len(m.group(1)) == indent:
            fm[j] = f"{m.group(1)}{child}: {value}{fm[j][len(text):]}"
            return f"{text.strip()} -> {child}: {value}"

    pad = " " * (indent if indent is not None else 2)
    at = end
    while at > start + 1 and not fm[at - 1].strip():
        at -= 1
    fm.insert(at, f"{pad}{child}: {value}{eol}")
    return f"added {child}: {value} under {parent}"


def delete_key(fm: list[str], key: str) -> str | None:
    """Remove the first top-level `key:` line; return its text, or None.

    The returned text has no trailing newline — callers report it, they
    do not re-insert it.

    Column 0 only: a nested `documents.type` is not the top-level `type`,
    and deleting the wrong one is a silent schema break.
    """
    pattern = re.compile(rf"^{re.escape(key)}:")
    for i, line in enumerate(fm):
        if pattern.match(line):
            return fm.pop(i).rstrip("\r\n")
    return None


def opens_a_block(fm: list[str], key: str) -> bool:
    """Does `key:` carry an indented block (or a list whose `- ` items sit at
    column zero, as Obsidian writes them) rather than a scalar?

    `delete_key` and `set_key` both edit exactly one line. On a key whose
    value is a block list or a nested mapping that leaves the indented
    items behind — a deletion orphans them, a rename re-parents them onto
    the new key. Every writer that touches a key it did not itself write
    has to be able to tell the two shapes apart first.
    """
    pattern = re.compile(rf"^{re.escape(key)}:")
    for i, line in enumerate(fm):
        if not pattern.match(line):
            continue
        for nxt in fm[i + 1:]:
            # A blank or comment-only line between a key and its items is
            # not the value; look past it.
            if not nxt.strip() or nxt.lstrip().startswith("#"):
                continue
            return nxt[:1].isspace() or nxt.startswith("- ") or nxt.rstrip() == "-"
        return False
    return False


def unquote(text: str) -> str:
    """Strip one layer of matching surrounding quotes, if present."""
    text = text.strip()
    if len(text) >= 2 and text[0] == text[-1] and text[0] in "\"'":
        return text[1:-1]
    return text


# A value written as a wiki-link: `[[X]]`, `[[X|Label]]`, `![[X]]`, or the
# `[X]` this module's frontmatter reader makes of an unquoted `[[X]]`.
_LINK_VALUE_RE = re.compile(r"^!?\[\[?(.*?)\]\]?$", re.S)


def link_value(text: str) -> str:
    """`text` with any wiki-link brackets taken off: what the link names
    (no `|label`, no `#heading`), path kept; plain text as written,
    trimmed."""
    s = text.strip()
    m = _LINK_VALUE_RE.match(s)
    if not m:
        return s
    return m.group(1).split("|", 1)[0].split("#", 1)[0].strip()


def _flat_strings(value: Any) -> list[str]:
    out: list[str] = []
    for v in value if isinstance(value, list) else [value]:
        if isinstance(v, list):
            out.extend(_flat_strings(v))
        elif isinstance(v, str):
            out.append(v)
    return out


def _link_name(body: str) -> str:
    """The note a link's body names: no `|label`, no `#heading`, no folder,
    no `.md`; quotes the frontmatter reader left round it taken off."""
    name = body.strip().strip("\"'").split("|", 1)[0].split("#", 1)[0].strip()
    name = name.replace("\\", "/").rsplit("/", 1)[-1].strip()
    return name[:-3].strip() if name.lower().endswith(".md") else name


def unmasked_names(value: Any) -> list[str]:
    """A disguised NPC's true names, from its `unmasked_name` value: one
    name or a list, each plain or a wiki-link (`[[Captain Rook]]`,
    `[[NPCs/Captain Rook.md|the captain]]`), read as the note's name. A
    text inside a list inside the list (an unquoted `[[...]]` to YAML) is a
    link's body. The publish tool's `unmaskedNames` (processor.js) reads it
    by the same rule."""
    names: list[str] = []

    def take(v: Any, in_link: bool) -> None:
        if isinstance(v, list):
            for x in v:
                take(x, True)
            return
        if not isinstance(v, str) or not v.strip():
            return
        m = _LINK_VALUE_RE.match(v.strip())
        name = _link_name(m.group(1)) if m else _link_name(v) if in_link else v.strip()
        if name:
            names.append(name)
    for v in value if isinstance(value, list) else [value]:
        take(v, False)
    return names


def value_blank(value: Any) -> bool:
    """A frontmatter value with nothing in it: absent, empty, or a list of
    such."""
    return value is None or (isinstance(value, str) and not value.strip()) \
        or (isinstance(value, list) and all(value_blank(v) for v in value))


def yaml_scalar(value: str, *, quoted_int: bool = False) -> str:
    """An integer stays bare unless the file already quotes its integer
    (`asOfSession: "9"` stays `"10"`); anything else is double-quoted."""
    if re.fullmatch(r"\d+", value) and not quoted_int:
        return value
    return '"' + _CONTROL_RE.sub(_escape_control, value.replace(
        "\\", "\\\\").replace('"', '\\"')) + '"'


# Characters a one-line double-quoted value cannot hold raw: C0 controls,
# DEL, and the line breaks YAML 1.1 and Python's splitlines see (NEL,
# U+2028, U+2029). Escaped the way YAML and JSON both read.
_CONTROL_RE = re.compile("[\x00-\x1f\x7f\x85\u2028\u2029]")
_NAMED_ESCAPES = {"\n": "\\n", "\r": "\\r", "\t": "\\t"}


def _escape_control(m: re.Match[str]) -> str:
    ch = m.group(0)
    return _NAMED_ESCAPES.get(ch) or f"\\u{ord(ch):04x}"


def yaml_value_for_cli(raw: str) -> str:
    """Type a `--set key=value` CLI argument as YAML.

    A shell round-trip loses YAML's types, so the shape has to be
    recovered here: `null`/`~`/empty write the null literal, booleans and
    integers stay bare, an already-quoted argument keeps its quotes —
    `'"9"'` asked for the string `"9"`, not the integer 9 — and
    everything else — wikilinks and prose labels most of all — is
    double-quoted, because an unquoted `[[Link]]` is a flow sequence to
    every YAML reader and a comma turns a label into two.
    """
    text = raw.strip()
    if len(text) >= 2 and text[0] == text[-1] and text[0] in "\"'":
        return yaml_scalar(unquote(text), quoted_int=True)
    low = text.casefold()
    if low in ("null", "~", ""):
        return "null"
    if low in ("true", "false"):
        return text
    if re.fullmatch(r"-?\d+", text):
        return text
    return yaml_scalar(text)


# --------------------------------------------------------------------------
# Names and links
# --------------------------------------------------------------------------


def normalize(name: str) -> str:
    """Normalize a note name or link target for matching. Composed (NFC)
    first: macOS stores accented filenames decomposed, links are typed
    composed."""
    name = unicodedata.normalize("NFC", name)
    return re.sub(r"\s+", " ", name.replace("_", " ").strip()).casefold()


INLINE_CODE_RE = re.compile(r"(`+)(?:(?!\1).)+?\1")


def inline_code_spans(line: str) -> list[tuple[int, int]]:
    """(start, end) of each inline code span on a line."""
    return [m.span() for m in INLINE_CODE_RE.finditer(line)]


def inside_spans(pos: int, spans: list[tuple[int, int]]) -> bool:
    """Whether `pos` falls inside one of the spans."""
    return any(a <= pos < b for a, b in spans)


def alias_split(raw: str) -> str:
    """The part of a wikilink body before its alias pipe. Obsidian writes
    the pipe as `\\|` inside a table cell, and the backslash belongs to
    the pipe, not the target."""
    target = raw.split("|", 1)[0]
    if "|" in raw and target.endswith("\\"):
        target = target[:-1]
    return target


def link_name(raw: str) -> str:
    """A wikilink body's target as it was written: no alias, heading,
    block, folder or `.md`. Not normalised."""
    target = alias_split(raw)
    target = re.split(r"[#^]", target, maxsplit=1)[0]
    # Path-style links resolve by final segment, like Obsidian.
    target = target.rstrip("/").rsplit("/", 1)[-1]
    if target.endswith(".md"):
        target = target[:-3]
    return target.strip()


def link_target(raw: str) -> str:
    """Reduce a wikilink body to its target note name."""
    return normalize(link_name(raw))


def wikilink_target(value: Any) -> str:
    """Bare target of a `[[Link|alias]]`, or the plain string.

    A quoted wikilink (`"[[Note]]"`) reads as a string. An unquoted
    `[[Note]]` is a YAML flow sequence and reads as a one-item list, so
    unwrap that single-item case and strip whatever brackets survive.
    """
    if value is None:
        return ""
    if isinstance(value, list):
        if len(value) != 1:
            return ""
        value = value[0]
    body = re.sub(r"[\[\]]", "", str(value))
    return alias_split(body).split("#")[0].strip()


_WIKILINK_BODY_RE = re.compile(r"\[\[([^\[\]]*)\]\]")


def link_targets(value: Any) -> list[str]:
    """Every bare link target in a frontmatter value: each `[[...]]` in a
    string (a quoted `"[[A]], [[B]]"` holds two), or in each item of a
    list. An item with no `[[` counts as one plain name; empty targets
    are dropped."""
    items = value if isinstance(value, list) else [value]
    out: list[str] = []
    for item in items:
        if item is None:
            continue
        text = str(item)
        found = _WIKILINK_BODY_RE.findall(text)
        out += [wikilink_target(f"[[{b}]]") for b in found] if found \
            else [wikilink_target(text)]
    return [t for t in out if t]


def link_aliases(fm: dict[str, Any]) -> list[str]:
    """Every name a link may use for this file: `aliases:` then the
    GM-only `gm_aliases:` (#212), deduplicated. An `aliases: Doc` scalar
    is malformed and skipped, matching the publish tool. A `gm_aliases:`
    scalar is read as one name: dropping it would leave the secret
    unprotected without a word. Quoted names arrive decoded (#597)."""
    names: list[str] = []
    for field in ("aliases", "gm_aliases"):
        values = fm.get(field)
        if field == "gm_aliases" and isinstance(values, str):
            values = [values] if values.strip() else []
        if not isinstance(values, list):
            continue
        for a in values:
            name = str(a).strip()
            if name and name not in names:
                names.append(name)
    return names


def frontmatter_aliases(text: str) -> list[str]:
    """`link_aliases` of a file's text."""
    return link_aliases(extract_frontmatter(text) or {})


# Session numbers above this are implausible — a larger value is a
# year or date fragment that leaked into a session field.
MAX_PLAUSIBLE_SESSION = 500


def parse_session_number(value: Any) -> int | None:
    """Parse a session reference like '3', 'Session 3', or 'session-03'.

    Real vaults hold free-text values: compound references
    ("Chapter 3, Session 7") must key on the session, not the first
    number, and date-bearing prose ("Reconstructed 2026-07-04") must
    parse as unknown rather than as session 2026.
    """
    if value is None or isinstance(value, list):
        return None
    text = str(value)
    m = re.search(r"session\D{0,3}(\d+)", text, re.IGNORECASE)
    if not m:
        m = re.search(r"(\d+)", text)
    if not m:
        return None
    n = int(m.group(1))
    return n if n <= MAX_PLAUSIBLE_SESSION else None


# A value that is only backslash-escaped empty quotes, as `voice: \"\"` (#715):
# the midwife scaffold of 2026-11-16 wrote twelve NPC notes so. YAML reads a bare
# `\"\"` as a four-character string, not an empty one. Exactly the two escaped
# quotes of one kind, nothing around them.
ESCAPED_EMPTY_RE = re.compile(r"""\\(["'])\\\1""")


def is_escaped_empty(value: Any) -> bool:
    """True for a value that is only escaped empty quotes."""
    return isinstance(value, str) and ESCAPED_EMPTY_RE.fullmatch(value.strip()) is not None


def effectively_empty(value: Any) -> bool:
    """Whether a frontmatter value says nothing: absent, `""`, `[]`, `{}`,
    only whitespace, or only escaped empty quotes."""
    return (value is None or value in ("", [], {})
            or (isinstance(value, str)
                and (not value.strip() or is_escaped_empty(value))))


ESCAPED_EMPTY_LINE_RE = re.compile(
    r"""^([^\s#:][^:]*):([ \t]*)\\(["'])\\\3((?:[ \t]+#.*)?[ \t]*)$""")


def escaped_empty_keys(text: str, fix: bool = False) -> tuple[list[str], str]:
    """(keys, text) for a note: the top-level frontmatter keys whose whole
    value is escaped empty quotes, and the text with each rewritten to `""`
    when `fix` (a trailing comment and the line ending stay). Only the
    frontmatter block is read; a list item or nested value is left alone."""
    lines = text.splitlines(keepends=True)
    end, err = frontmatter_span(lines)
    if err or end <= 0:
        return [], text
    keys = []
    for i in range(1, end):
        body = lines[i].rstrip("\r\n")
        m = ESCAPED_EMPTY_LINE_RE.match(body)
        if m:
            keys.append(m.group(1).strip())
            if fix:
                lines[i] = (f'{m.group(1)}:{m.group(2) or " "}""{m.group(4)}'
                            + lines[i][len(body):])
    return keys, "".join(lines)


def before_play(value: Any) -> bool:
    """A `createdSession` that says the note was made before any session:
    blank, null or 0. Notes the-midwife and the vault scaffold write carry
    `createdSession: ""`; absent is not the same (that note was never
    stamped), so callers test the key first."""
    if value is None or value == []:  # the frontmatter reader gives [] for `""`
        return True
    if isinstance(value, str) and value.strip().lower() in ("", "null", "~", "0"):
        return True
    return isinstance(value, int) and not isinstance(value, bool) and value == 0


def session_ref_number(fm: dict[str, Any]) -> int | None:
    """The session number named by `fm["session"]`.

    A `session:` value written as a wikilink ("[[Session 05]]") reads as
    a string, but `parse_session_number` returns None outright for a
    list, so `wikilink_target` unwraps the link to plain text first; a
    bare int or string session value passes through it unchanged. Since migration
    1.9.5 the quoted wikilink is the canonical `session:` form, so every
    `session:` lookup should come through here rather than calling
    `parse_session_number` on the raw value.
    """
    return parse_session_number(wikilink_target(fm.get("session")))


def chapter_of(rel: str, fm: dict[str, Any]) -> str | None:
    """Which chapter a note belongs to, or None if it cannot be told.

    Session numbering restarts per chapter in real vaults, so a bare
    `session_number` is not a campaign-wide ordinal (#162). The
    frontmatter ref is authoritative; the path is the fallback for
    vaults that file by folder without tagging. Returns None for a
    flat vault, where number alone is the only ordering available and
    is correct.
    """
    ref = wikilink_target(fm.get("chapter"))
    if ref:
        # A ref may be written as a path ("[[Chapters/Chapter 4 - Calcutta]]")
        # while the folder fallback yields only the segment. Keep the last
        # segment either way, or one chapter acquires two identities and stops
        # matching its own wrap-ups and plans.
        return ref.rsplit("/", 1)[-1]
    parts = rel.split("/")
    if len(parts) > 1 and parts[0].casefold() in {"chapters", "_chapters"}:
        return parts[1]
    return None


def chapter_key(rel: str, fm: dict[str, Any]) -> str | None:
    """chapter_of, casefolded for comparison. None stays None."""
    c = chapter_of(rel, fm)
    return c.casefold() if c else None


def chapters_named(chapters: Iterable[tuple[str, dict[str, Any]]],
                   raw: str) -> list[tuple[str, dict[str, Any]]]:
    """The chapter notes (rel, frontmatter) that `raw` names: by file
    name, else by `title`, else by folder, else by an alias; the first
    of those that matches any note decides. `raw` may be a wikilink."""
    def key(text: str) -> str:
        return unicodedata.normalize("NFC", text).strip().casefold()

    want = key(raw.strip().removeprefix("[[").removesuffix("]]"))
    notes = list(chapters)
    for name_of in (lambda rel, _fm: Path(rel).stem,
                    lambda _rel, fm: str(fm.get("title") or ""),
                    lambda rel, _fm: rel.rpartition("/")[0]
                    .rpartition("/")[2]):
        hits = [(rel, fm) for rel, fm in notes
                if key(name_of(rel, fm)) == want]
        if hits:
            return hits
    return [(rel, fm) for rel, fm in notes
            if want in {key(a) for a in link_aliases(fm)}]


def chapter_link_name(rel: str, fm: dict[str, Any]) -> str:
    """The name a chapter note's notes link it by: its own chapter key
    (the folder), else its file name."""
    return chapter_of(rel, fm) or Path(rel).stem


def wrapup_filename(rel: str, fm: dict[str, Any]) -> str | None:
    """`Chapter_CC_Session_NN_Wrap_Up.md` for the session a note at `rel`
    with frontmatter `fm` belongs to, or None when its chapter or session
    number cannot be read. A decimal chapter (0.5) has no such name."""
    session = parse_session_number(fm.get("session_number"))
    if session is None:
        session = session_ref_number(fm)
    ch = (chapter_of(rel, fm) or "").strip()
    chapter = (re.fullmatch(r"(\d+)(?!\.\d)", ch)
               or re.search(r"chapter\D{0,3}(\d+)(?!\.?\d)", ch,
                            re.IGNORECASE))
    if session is None or chapter is None:
        return None
    return (f"Chapter_{int(chapter.group(1)):02d}_Session_{session:02d}"
            f"_Wrap_Up.md")


# The ontology file beside this package holds the short lists the scripts
# share with the publish tool (wrap-up spellings, session statuses, game
# systems, type folders); schema_rules reads the rest of it. Resolved from
# this file's own location: the lists travel with the plugin, never with
# the vault under audit.
ONTOLOGY_PATH = LAYOUT.shared / "gm-apprentice-ontology.json"


@lru_cache(maxsize=1)
def ontology() -> dict[str, Any]:
    """The ontology file, read once."""
    loaded: dict[str, Any] = json.loads(ONTOLOGY_PATH.read_text(encoding="utf-8"))
    return loaded


# The folders the run sheet's reader leaves out, lower-cased (notes.js
# LEFT_OUT_DIRS: housekeeping, then the ontology's workspace folders).
RUN_SHEET_LEFT_OUT = frozenset(
    d.lower() for d in ["_Templates", "_meta", "_archive", "node_modules",
                        *ontology()["workspace_folders"]])


# Every `type:` spelling a Session Wrap-Up is written with in the wild.
# One definition, because a script that knows only two of the three finds
# a vault's wrap-ups and another one silently does not: `vault_check
# sessions` reported a wrap-up that `session_context.py` never loaded.
# The first is the spelling the templates write.
WRAP_UP_TYPE: str = ontology()["wrap_up_types"][0]
WRAP_UP_TYPES: frozenset[str] = frozenset(ontology()["wrap_up_types"])


# --------------------------------------------------------------------------
# Body scanning
# --------------------------------------------------------------------------


def iter_body_lines(text: str) -> Iterator[tuple[int, str]]:
    """Yield (lineno, line) for body lines, 1-based, skipping YAML
    frontmatter so scans never trip on `aliases:` or `type:` values."""
    lines = text.splitlines()
    start = 0
    if lines and lines[0].lstrip("\ufeff").strip() == "---":
        for i in range(1, len(lines)):
            if lines[i].strip() == "---":
                start = i + 1
                break
    for idx in range(start, len(lines)):
        yield idx + 1, lines[idx]


def section(text: str, heading: str) -> str | None:
    """The body of the first `## Heading` (any case, outside a code
    fence), stripped, up to the next heading of level 1 or 2; None when
    there is none. Found by `find_section`, the one section finder."""
    lines = text.split("\n")
    found = find_section_lines(lines, [heading], level=2, first=True,
                               exact=True)
    if not isinstance(found, tuple):
        return None
    return "\n".join(lines[found[0] + 1:found[1]]).strip()


LABEL_RE = re.compile(r"^\*\*([^*:]+):\*\*")
# Any bold label line at all, inline (`**Label:**`) or block
# (`**Label**` / `**Label (a parenthetical)**`) — used only to find where
# an extracted block *ends*, since the enumerated skeleton's block labels
# (`**NPCs**`, `**Points to land**`, ...) carry no colon and must stop a
# block just as an inline label does.
ANY_LABEL_LINE_RE = re.compile(r"^\*\*[^*]+\*\*")
BULLET_RE = re.compile(r"^\s*[-*]\s+(.+)$")


def bullets(text: str) -> list[str]:
    """`- item` / `* item` line text, in document order, any indentation."""
    out = []
    for line in text.splitlines():
        m = BULLET_RE.match(line)
        if m:
            out.append(m.group(1).strip())
    return out


SECTION_HEADING_RE = re.compile(r"^(#{1,6})\s+(.+?)\s*$")


class _ListFence(str):
    """An open fence that sits in a list item: the delimiter, plus the
    item's indent (`item`), which the opener's own indent stands for."""
    item: int


_LIST_FENCE_RE = re.compile(r"^( *)(`{3,}|~{3,})(.*)$")
_LIST_MARKER_RE = re.compile(r"^( *)(?:[-*+]|\d{1,9}[.)])(?: {1,4}(?=\S)|\s*$)")


class ListState:
    """The list items open at the line a walk has reached, for `fence_step`:
    one content column per open item, outermost first. A walk makes one and
    passes it to every step. Without it a step cannot tell whether a fence
    indented one to three spaces sits in a list item, and reads it as one."""

    def __init__(self) -> None:
        self.cols: list[int] = []

    def see(self, line: str) -> bool:
        """Take the next line outside a fence; whether it sits inside an
        open item (indented to the item's content column or past it)."""
        if not line.strip():
            return bool(self.cols)
        indent = len(line) - len(line.lstrip(" "))
        while self.cols and indent < self.cols[-1]:
            self.cols.pop()
        inside = bool(self.cols)
        m = _LIST_MARKER_RE.match(line)
        if m:
            self.cols.append(m.end())
        return inside


def fence_step(line: str, fence_delim: str | None, flat: bool = False,
               items: ListState | None = None) -> tuple[str | None, bool]:
    """One step of the code-fence walk. Given a line and the delimiter of
    the fence currently open (None outside one), return (new delimiter,
    whether this line opens or closes a fence). A closing fence must use the
    same marker character, be at least as long as the opener and carry no
    info string; a backtick opener's info string may not contain a backtick.
    A line inside a fence is code whenever the returned delimiter is not None
    or the flag is set.

    A fence opened inside a list item is read as the publish tool's parser
    (markdown-it, `lib/fences.js`) reads it: its closer may sit up to three
    spaces past the item, and the item's end, a line indented less than the
    item, ends the fence with no closer. A blank line does not end it. A
    top-level fence, at column zero or indented up to three spaces, runs to
    its closer or the end of the note; four spaces with no list item is
    code, not a fence.

    `items` is the walk's `ListState`, which says whether an opener is in
    a list item. A step without one reads every indented opener as in an
    item.

    `flat=True` reads no list items: a fence indents at most three spaces
    and only its closer ends it. The thread readers use it, as the publish
    tool's shared-thread reader does, where every line in a thread's fence
    belongs to the thread (#631)."""
    if flat:
        return _flat_step(line, fence_delim)
    inside = True
    if fence_delim is not None:
        item = getattr(fence_delim, "item", 0)
        if item and line.strip() and len(line) - len(line.lstrip(" ")) < min(item, 3):
            fence_delim = None
    if fence_delim is None and items is not None:
        inside = items.see(line)
    m = _LIST_FENCE_RE.match(line)
    indent = len(m.group(1)) if m else 0
    if not m:
        return fence_delim, False
    delim, info = m.group(2), m.group(3)
    if fence_delim is None:
        if delim[0] != "`" or "`" not in info:
            if not indent:
                return delim, True
            if not inside:
                return (delim, True) if indent <= 3 else (None, False)
            opened = _ListFence(delim)
            opened.item = indent
            return opened, True
        return fence_delim, False
    item = getattr(fence_delim, "item", 0)
    reach = item + 3 if item else 3
    if (indent <= reach and delim[0] == fence_delim[0]
            and len(delim) >= len(fence_delim) and info.strip() == ""):
        return None, True
    return fence_delim, False


def _flat_step(line: str, fence_delim: str | None) -> tuple[str | None, bool]:
    fence = FENCE_RE.match(line)
    if not fence:
        return fence_delim, False
    delim, info = fence.group(1), fence.group(2)
    if fence_delim is None:
        if delim[0] != "`" or "`" not in info:
            return delim, True
    elif (delim[0] == fence_delim[0]
          and len(delim) >= len(fence_delim)
          and info.strip() == ""):
        return None, True
    return fence_delim, False


PAUSED_END = "<!-- /paused -->"
_PAUSED_HEADING_RE = re.compile(r"^##[ \t]+Paused[ \t]*$")
PAUSED_END_RE = re.compile(r"^[ \t]*<!--[ \t]*/paused[ \t]*-->[ \t]*$")


def _paused_end_line(lines: list[str], first: int) -> int | None:
    """Index of the `<!-- /paused -->` line outside code fences between
    `first` and the next `## ` heading, or None."""
    fence: str | None = None
    items = ListState()
    for j in range(first, len(lines)):
        bare = lines[j].rstrip("\r\n")
        fence, is_fence = fence_step(bare, fence, items=items)
        if is_fence or fence is not None:
            continue
        if PAUSED_END_RE.match(bare):
            return j
        if bare.startswith("## "):
            return None
    return None


def paused_span(lines: list[str]) -> tuple[int, int] | None:
    """(first, end) line indexes of a note body's `## Paused` section,
    end exclusive, or None. The one place that says where the section
    stops, for the writer and the readers: a heading outside code fences
    starts it; it ends after its `<!-- /paused -->` line, found outside
    code fences before the next `## ` heading, whatever gm-only or
    spoiler markers sit inside. A section without one (older notes) ends
    after its last non-blank line before the next `## ` heading, gm-only
    or spoiler marker, or the end."""
    fence: str | None = None
    items = ListState()
    start: int | None = None
    last = 0
    for i, line in enumerate(lines):
        bare = line.rstrip("\r\n")
        fence, is_fence = fence_step(bare, fence, items=items)
        if is_fence or fence is not None:
            if start is not None:
                last = i + 1
            continue
        if start is None:
            if _PAUSED_HEADING_RE.match(bare):
                start, last = i, i + 1
                end = _paused_end_line(lines, i + 1)
                if end is not None:
                    return start, end + 1
            continue
        if bare.startswith("## ") or markers_in(bare):
            break
        if bare.strip():
            last = i + 1
    if start is None:
        return None
    return start, last


def split_paused(text: str) -> tuple[str | None, str]:
    """(the `## Paused` section's content, without heading and end
    marker, stripped; the text without the section)."""
    lines = text.splitlines(keepends=True)
    span = paused_span(lines)
    if span is None:
        return None, text
    s, e = span
    inner = lines[s + 1:e]
    if inner and PAUSED_END_RE.match(inner[-1].rstrip("\r\n")):
        inner = inner[:-1]
    return "".join(inner).strip(), "".join(lines[:s] + lines[e:])


def fenced_headings(text: str) -> list[tuple[int, int, str]]:
    """(0-based line index, level, title) for every heading outside a
    code fence, on `str.splitlines` lines. Shared walk behind `sections`
    and `h3_blocks`: see `line_headings`."""
    return line_headings(text.splitlines())


_fenced_headings = fenced_headings


def line_headings(lines: list[str]) -> list[tuple[int, int, str]]:
    """(index, level, title) for every heading outside a code fence in
    `lines`, which the caller split on "\n" only (so a CRLF note keeps its
    "\r" and U+2028 is not a line break)."""
    fence_delim: str | None = None
    items = ListState()
    heads: list[tuple[int, int, str]] = []
    for i, line in enumerate(lines):
        fence_delim, is_fence_line = fence_step(line, fence_delim, items=items)
        if is_fence_line or fence_delim is not None:
            continue
        m = SECTION_HEADING_RE.match(line)
        if m:
            heads.append((i, len(m.group(1)), m.group(2).strip()))
    return heads


def section_ends(heads: list[tuple[int, int, str]], n_lines: int) -> list[int]:
    """Where each heading's section ends, in the order of `heads` (what
    `line_headings` returns): the line of the next heading of the same or a
    higher level, else `n_lines`. The one rule every reader of a section
    uses."""
    ends = [n_lines] * len(heads)
    stack: list[int] = []
    for m, (at, depth, _t) in enumerate(heads):
        while stack and heads[stack[-1]][1] >= depth:
            ends[stack.pop()] = at
        stack.append(m)
    return ends


def _title_key(title: str) -> str:
    """A title as headings are compared: case folded, runs of spaces one,
    and no space round a "/" (`Allies / Enemies` is `Allies/Enemies`)."""
    return "/".join(" ".join(part.split())
                    for part in title.split("/")).casefold()


def find_section(text: str, path: list[str], *, level: int | None = None,
                 first: bool = False, trim: bool = True, exact: bool = False
                 ) -> tuple[int, int] | None | list[str]:
    """`find_section_lines` on `text` split on "\\n"."""
    return find_section_lines(text.split("\n"), path, level=level,
                              first=first, trim=trim, exact=exact)


def find_section_lines(lines: list[str], path: list[str], *,
                       level: int | None = None, first: bool = False,
                       trim: bool = True, exact: bool = False
                       ) -> tuple[int, int] | None | list[str]:
    """Where a note's section is, by heading path: `["GM Notes", "Hooks"]`.

    Returns (start, end), the 0-based line span of the matched heading and
    its body (end exclusive, trailing blank lines left out), None when
    nothing matches, or a list of candidate paths when more than one
    heading does (never a guess). Titles match case-insensitively; the
    first one at any level, each later one at any depth below the last.
    A title may hold a "/": every way of cutting `path` into consecutive
    headings is tried, and two ways that end on different headings are
    ambiguous. A section runs to the next heading of the same or a higher
    level. Headings inside a code fence are not headings. `lines` were
    split on "\n" only and keep their endings; the span indexes them.
    A closing `##` sequence is not part of a title.

    `level` pins the first title to that heading level; `first` takes the
    first match instead of listing candidates when several match; `trim`
    False keeps the blank lines before the next heading in the span;
    `exact` compares titles by case only, with no space folding (how the
    publish tool finds the Overview's Open Threads)."""
    heads = line_headings(lines)
    key = str.casefold if exact else _title_key
    titles = [key(atx_title(h[2])) for h in heads]
    ends = section_ends(heads, len(lines))
    head_lines = [h[0] for h in heads]

    found: dict[int, None] = {}      # last heading of each match, in order

    def walk(parts: list[str], last: int | None, lo: int, hi: int) -> None:
        if not parts:
            if last is not None:
                found[last] = None
            return
        # A title may hold "/": take 1, 2, ... parts as the next title, and
        # go on only where a heading of that title exists.
        for take in range(1, len(parts) + 1):
            want = "/".join(parts[:take])
            for n in range(lo, hi):
                if titles[n] != want:
                    continue
                if last is None and level is not None \
                        and heads[n][1] != level:
                    continue
                if last is not None and heads[n][1] <= heads[last][1]:
                    continue
                walk(parts[take:], n, n + 1,
                     bisect_left(head_lines, ends[n]))

    if not path:
        return None
    walk([key(p) for p in path], None, 0, len(heads))
    matches = sorted(found)
    if not matches:
        return None
    if len(matches) > 1 and not first:
        def full(n: int) -> str:
            names, depth = [atx_title(heads[n][2])], heads[n][1]
            for m in range(n - 1, -1, -1):
                if heads[m][1] < depth:
                    names.insert(0, atx_title(heads[m][2]))
                    depth = heads[m][1]
            return "/".join(names) + f" (line {heads[n][0] + 1})"
        return [full(n) for n in matches]
    start, end = heads[matches[0]][0], ends[matches[0]]
    while trim and end > start + 1 and not lines[end - 1].strip():
        end -= 1
    return start, end


def sections(text: str) -> list[tuple[int, int, str, str]]:
    """(lineno, level, title, body) for each `## ` heading outside a code
    fence, in document order. `lineno` is 1-based; `body` is the text
    between this heading and the next heading of level <= 2 (a `# ` title
    ends a section too), stripped. A `### `+ heading inside the fence
    tracking here still ends up in a prior `## `'s body — only level-1/2
    headings are section boundaries."""
    lines = text.splitlines()
    heads = _fenced_headings(text)
    result: list[tuple[int, int, str, str]] = []
    for idx, (line_i, level, title) in enumerate(heads):
        if level != 2:
            continue
        end = len(lines)
        for later_i, later_level, _later_title in heads[idx + 1:]:
            if later_level <= level:
                end = later_i
                break
        body = "\n".join(lines[line_i + 1:end]).strip()
        result.append((line_i + 1, level, title, body))
    return result


def h3_blocks(section_body: str) -> list[tuple[str, str]]:
    """(title, body) for each `### ` heading inside a section body,
    outside a code fence, in document order. Mirrors `sections`'s fence
    tracking and boundary rule (next heading of level <= 3 ends a block),
    scoped one level down — this is how `plan_check.py` reads Planned
    Scenes' and Contingency Scenes' individual scene blocks."""
    lines = section_body.splitlines()
    heads = _fenced_headings(section_body)
    result: list[tuple[str, str]] = []
    for idx, (line_i, level, title) in enumerate(heads):
        if level != 3:
            continue
        end = len(lines)
        for later_i, later_level, _later_title in heads[idx + 1:]:
            if later_level <= level:
                end = later_i
                break
        body = "\n".join(lines[line_i + 1:end]).strip()
        result.append((title, body))
    return result


_HTML_COMMENT_RE = re.compile(r"<!--.*?-->", re.DOTALL)
_TABLE_SEP_CHARS_RE = re.compile(r"^[|:\- ]+$")


def word_count(text: str) -> int:
    """Whitespace-token count, ignoring markdown table separator rows
    (`|---|---|`, or a bare `---`) and HTML comments (`<!-- ... -->`,
    single- or multi-line).

    Backs the Session Plan preamble/recap word budgets — a separator row
    is Obsidian table scaffolding, not prose the Keeper reads, and an
    editorial `<!-- -->` note is by definition not what gets said at the
    table either. Counting either would make the budget punish the
    template's own furniture rather than what the GM actually wrote.
    """
    stripped = _HTML_COMMENT_RE.sub(" ", text)
    total = 0
    for line in stripped.splitlines():
        s = line.strip()
        if s and _TABLE_SEP_CHARS_RE.match(s) and "-" in s:
            continue
        total += len(line.split())
    return total


FENCE_RE = re.compile(r"^ {0,3}(`{3,}|~{3,})(.*)$")
HEADING_RE = re.compile(r"^(#{1,6})\s+(.+)$")
_ATX_CLOSE_RE = re.compile(r"\s+#+$")


def atx_title(raw: str) -> str:
    """A heading's title without an ATX closing sequence (`## GM Notes ##`
    renders as "GM Notes"), as processor.js `walkSections` reads it."""
    return _ATX_CLOSE_RE.sub("", raw.strip()).strip()
_MARKERS = (("gm", "gm-only"), ("spoiler", "spoiler"))
# Everything either side calls a space (Python's `\s` and JavaScript's
# differ by these).
_MARKER_SPACE = r"[\s\x1c-\x1f\x85\ufeff]"


def marker_re(*words: str) -> re.Pattern[str]:
    """The publish tool's one reading of a gm-only or spoiler marker
    (tools/publish/lib/markers.js `markerRe`): an HTML comment holding
    the name and nothing else, `/` before the name for a closer. Capitals
    and spacing inside the comment do not matter. Group 1 is `/` for a
    closer, group 2 the name as typed. No words: both markers.
    tools/publish/test/fixtures/marker-vectors.json pins both sides."""
    # Capitals are spelled out letter by letter: `re.I` on text also
    # reads "ſ" as "s" and "ı" as "i", which the tool does not.
    def any_case(word: str) -> str:
        return "".join(f"[{c.lower()}{c.upper()}]" if c.isalpha()
                       else re.escape(c) for c in word)
    names = "|".join(any_case(w) for w in words or
                     tuple(word for _, word in _MARKERS))
    return re.compile(rf"<!--{_MARKER_SPACE}*(/?){_MARKER_SPACE}*({names})"
                      rf"{_MARKER_SPACE}*-->")


GM_MARKER_RE = marker_re("gm-only")
_ANY_MARKER_RE = marker_re()


def markers_in(line: str) -> list[tuple[int, str, bool]]:
    """Every gm-only and spoiler marker in `line`, in order, as
    (position, "gm-only" or "spoiler", is a closer)."""
    return [(m.start(), m.group(2).lower(), m.group(1) == "/")
            for m in _ANY_MARKER_RE.finditer(line)]


# --- a note's own name (#965) --------------------------------------------------
#
# The run sheet names a person or place by its own name: `name:` when YAML
# reads it as a non-blank string, else the first `# heading` before the
# gm-only fence that the players' site shows (notes.js `ownName`). With
# neither, the players' screen shows a person as "someone". What follows
# reads a note the same way, with no YAML library: the publish tool's
# reader is gray-matter over js-yaml 3, whose implicit types are copied
# below. tests/test_entity_name.py runs the same notes through notes.js.

_OPENER_RE = re.compile(r"<!--\s*gm-only\s*-->", re.I)      # notes.js split
_NOTES_FENCE_RE = re.compile(r"^\s*(`{3,}|~{3,})")
_NOTES_H1_RE = re.compile(r"^#[ \t]+(.+?)[ \t#]*$")
_H1_ALIASED_LINK_RE = re.compile(r"\[\[([^\]|]+)\|([^\]]+)\]\]")
_H1_LINK_RE = re.compile(r"\[\[([^\]]+)\]\]")

# js-yaml 3's implicit scalar types (lib/js-yaml/type/*.js): a plain value
# matching one is not a string.
_YAML_NULL_RE = re.compile(r"^(?:~|null|Null|NULL)$")
_YAML_BOOL_RE = re.compile(r"^(?:true|True|TRUE|false|False|FALSE)$")
_YAML_INT_RE = re.compile(
    r"^[-+]?(?:0b[01_]*[01][01_]*|0x[0-9a-fA-F_]*[0-9a-fA-F][0-9a-fA-F_]*"
    r"|0[0-7_]*|[1-9][0-9_]*(?::[0-5]?[0-9])*)$")
_YAML_FLOAT_RE = re.compile(
    r"^(?:[-+]?(?:0|[1-9][0-9_]*)(?:\.[0-9_]*)?(?:[eE][-+]?[0-9]+)?"
    r"|\.[0-9_]+(?:[eE][-+]?[0-9]+)?"
    r"|[-+]?[0-9][0-9_]*(?::[0-5]?[0-9])+\.[0-9_]*"
    r"|[-+]?\.(?:inf|Inf|INF)|\.(?:nan|NaN|NAN))$")
# js-yaml 3's two forms (type/timestamp.js): a date alone has a two-digit
# month and day; one digit is allowed only with a time (`2023-1-2` is a
# string).
_YAML_DATE_RE = re.compile(
    r"^(?:[0-9]{4}-[0-9]{2}-[0-9]{2}"
    r"|[0-9]{4}-[0-9][0-9]?-[0-9][0-9]?"
    r"(?:[Tt]|[ \t]+)[0-9][0-9]?:[0-9]{2}:[0-9]{2}(?:\.[0-9]*)?"
    r"(?:[ \t]*(?:Z|[-+][0-9][0-9]?(?::[0-9]{2})?))?)$")
# A plain value js-yaml reads as a one-key map (`a: b`), not a string.
_YAML_MAP_RE = re.compile(r"^[^\s\"'].*?:(\s|$)")
_NAME_KEY_RE = re.compile(r"^name[ \t]*:(?=[ \t]|$)")
_BLOCK_SCALAR_RE = re.compile(r"^[|>][-+0-9]*$")


def _gray_matter(text: str) -> tuple[str, str]:
    """(frontmatter, body) as gray-matter splits a note, after the line
    endings are made `\\n` as the run sheet's reader makes them."""
    text = text.removeprefix("﻿").replace("\r\n", "\n").replace("\r", "\n")
    if not text.startswith("---") or text[3:4] == "-":
        return "", text
    start = text.find("\n", 3)
    if start < 0:
        return "", text
    close = text.find("\n---", start)
    if close < 0:
        return text[start + 1:], ""
    body = text[close + 4:]
    body = body.split("\n", 1)[1] if "\n" in body else ""
    return text[start + 1:close], body


def _yaml_plain_is_string(value: str) -> bool:
    """Whether a plain (unquoted) one-line YAML value is a non-blank string
    to js-yaml 3, not null, a boolean, a number or a date."""
    value = value.strip()
    if not value:
        return False
    if value[0] in "&!":
        # an anchor is read past; `!!str` makes what follows a string; any
        # other tag is no name here (the build rejects a custom one)
        head, _, tail = value.partition(" ")
        if head == "!!str":
            tail = tail.strip()
            return bool(tail[1:-1].strip() if tail[:1] in "'\"" else tail)
        return head[0] == "&" and _name_value_named(tail, [])
    if value[0] in "[{*":
        return False                  # a list, a map, or an alias
    if (_YAML_NULL_RE.match(value) or _YAML_BOOL_RE.match(value)
            or _YAML_DATE_RE.match(value)):
        return False
    if (_YAML_INT_RE.match(value) or _YAML_FLOAT_RE.match(value)) \
            and not value.endswith("_"):
        return False
    return True


def _without_comment(value: str) -> str:
    """A one-line value without a trailing ` # comment` (outside quotes)."""
    quote = None
    for i, ch in enumerate(value):
        if quote:
            if ch == quote:
                quote = None
        elif ch in "\"'" and (not value[:i].strip()
                              or value[:i].rstrip()[-1] in "[{,:-"):
            quote = ch              # a quoted scalar opens here
        elif ch == "#" and (i == 0 or value[i - 1] in " \t"):
            return value[:i]
    return value


def _name_value_named(rest: str, more: list[str]) -> bool:
    """Whether `name:`'s value (`rest`, the text after the colon, and
    `more`, the indented lines under it) is a non-blank string to YAML."""
    value = _without_comment(rest).strip()
    if _BLOCK_SCALAR_RE.match(value):
        return any(line.strip() for line in more)
    if value[:1] in ("'", '"'):
        joined = " ".join([value, *(line.strip() for line in more)])
        inner = joined[1:]
        end = inner.find(value[0])
        return bool((inner[:end] if end >= 0 else inner).strip())
    if not value:
        lines = [line for line in more
                 if line.strip() and not line.lstrip().startswith("#")]
        if not lines:
            return False
        first = lines[0].strip()
        if first.startswith("- ") or first == "-" or _YAML_MAP_RE.match(first):
            return False              # a list or a map
        return _name_value_named(first, [ln for ln in lines[1:]])
    if more and any(line.strip() for line in more):
        return True                   # a plain value carried on: a string
    return _yaml_plain_is_string(value)


_FLUSH_ITEM_RE = re.compile(r"^-(?:[ \t]|$)")
_EMPTY_KEY_RE = re.compile(r"^[\w.-]+[ \t]*:[ \t]*(?:#.*)?$")


def _flush_lists_indented(lines: list[str]) -> list[str]:
    """`lines` with each block list written at column 0 under a key
    (`tags:` then `- npc`, valid YAML) indented, so the line editor's
    YAML check reads it as the indented list it is. Only for that check:
    nothing is written from it."""
    out, under_key = [], False
    for line in lines:
        bare = line.rstrip("\r\n")
        if _FLUSH_ITEM_RE.match(bare) and under_key:
            out.append("  " + line)
            continue
        if bare.strip() and not bare.lstrip().startswith("#"):
            under_key = bool(_EMPTY_KEY_RE.match(bare))
        out.append(line)
    return out


def name_lines(frontmatter: str) -> list[tuple[int, int]]:
    """(first, end) line spans of each top-level `name:` key in a raw
    frontmatter block: its own line and the indented lines under it."""
    lines = frontmatter.split("\n")
    spans = []
    for i, line in enumerate(lines):
        if _NAME_KEY_RE.match(line):
            empty = not _without_comment(line.split(":", 1)[1]).strip()
            j = i + 1
            while j < len(lines) and (not lines[j].strip()
                                      or lines[j][:1] in " \t"
                                      or (empty and _FLUSH_ITEM_RE.match(lines[j]))):
                j += 1
            while j > i + 1 and not lines[j - 1].strip():
                j -= 1
            spans.append((i, j))
    return spans


def field_named(text: str) -> bool:
    """Whether a note's `name:` is a non-blank string, as js-yaml reads it
    (notes.js `ownName`'s first test). The last `name:` wins, as it does
    for a reader that takes a duplicated key."""
    frontmatter, _body = _gray_matter(text)
    spans = name_lines(frontmatter)
    if not spans:
        return False
    lines = frontmatter.split("\n")
    first, end = spans[-1]
    return _name_value_named(lines[first].split(":", 1)[1],
                             lines[first + 1:end])


def _notes_h1(lines: list[str]) -> str:
    """notes.js `ownName`'s heading loop over `lines`: the first `# `
    heading outside a code fence that leaves a name once cleaned, as the
    run sheet shows it. Fences by the shared rule (`fence_step`): one
    closes on a bare run of its own marker at least as long as the opener
    (`~~~html` inside `~~~md` is code), and four spaces of indent or a
    backtick in a backtick opener's info is no fence, as the run sheet's
    parser reads it (#999)."""
    fence: str | None = None
    items = ListState()
    for line in lines:
        fence, edge = fence_step(line, fence, items=items)
        if fence is not None or edge:
            continue
        m = _NOTES_H1_RE.match(line)
        if m:
            title = _H1_ALIASED_LINK_RE.sub(r"\2", m.group(1))
            title = re.sub(r"[*_`]", "", _H1_LINK_RE.sub(r"\1", title))
            title = " ".join(title.split())
            if title:
                return title
    return ""


def first_h1(text: str, vault: Path | str | None = None,
             rel: str | None = None) -> str:
    """The name a note's first `# heading` gives it on the run sheet's
    players' screen (notes.js `ownName`, its `name:` aside): the heading
    the player site publishes, by the publish tool's own reading (the
    `name` op: a `publish: stub` page's cut, the hidden sections, the strip
    chain, the gm_aliases rewrite; #969, #975, #981), a code fence
    skipped; "" when there is none. With `vault`, that vault's settings and
    the gm_aliases its notes declare; without, the built-in settings and
    the note's own (`rel`, its vault path, names it). When the tool cannot
    be asked, "": which heading the site shows is not known, so none is
    read as a name."""
    request: dict[str, Any] = {"op": "name", "text": text, "heading": True}
    if vault is not None:
        request["vault"] = str(vault)
    if rel is not None:
        request["rel"] = rel
    try:
        name = PUBLISH_LINES.ask(request).get("name")
    except PublishToolUnavailable:
        return ""
    return name if isinstance(name, str) else ""


def has_heading(text: str) -> bool:
    """Whether a `# heading` stands anywhere in the body outside a code
    fence: shown to the players, or kept from them in a gm-only or spoiler
    block or a comment (#969, #975). A name the GM wrote either way, so the
    note is never filled from its file. Read without the publish tool."""
    _frontmatter, body = _gray_matter(text)
    return bool(_notes_h1(body.replace("\r", "").split("\n")))


def stem_name(rel: str) -> str:
    """The name a note's file gives it: its stem, underscores as spaces
    (`Roy's_Register.md` is "Roy's Register"), as the run sheet's
    `stemName` reads it."""
    stem = Path(rel).stem
    return " ".join(stem.replace("_", " ").split()) or stem


_FOLDER_NOTE_RE = re.compile(r"^(?:index|readme|_index)$", re.I)
_ALIASES_KEY_RE = re.compile(r"^aliases[ \t]*:(?=[ \t]|$)")


def _yaml_item(item: str) -> str | None | bool:
    """One flow or block list item (or a lone scalar) as js-yaml reads it:
    its text when a string, None when not a string (null, a number...),
    False when it is a shape not read here (escapes, nesting, anchors)."""
    item = item.strip()
    if not item:
        return None
    if item[0] == "'":
        if not item.endswith("'") or len(item) < 2:
            return False
        return item[1:-1].replace("''", "'")
    if item[0] == '"':
        if not item.endswith('"') or len(item) < 2 or "\\" in item:
            return False
        return item[1:-1]
    if item[0] in "[{&*!|>":
        return False
    if _YAML_MAP_RE.match(item):
        return None                   # `The Inn: Upstairs` is a map
    return item if _yaml_plain_is_string(item) else None


def _split_flow(inner: str) -> list[str] | None:
    """A one-line flow list's items, split on commas outside quotes."""
    items, cur, quote = [], "", None
    for ch in inner:
        if quote:
            cur += ch
            if ch == quote:
                quote = None
        elif ch in "\"'" and not cur.strip():
            quote = ch
            cur += ch
        elif ch == ",":
            items.append(cur)
            cur = ""
        elif ch in "[]{}":
            return None
        else:
            cur += ch
    if quote:
        return None
    if cur.strip() or items:
        items.append(cur)
    return items


def first_alias(text: str) -> str | None:
    """The note's first `aliases:` entry that is a non-blank string, as
    place-name.js `placeTitle` takes it (trimmed); "" with none; None when
    the value is a shape not read here."""
    frontmatter, _body = _gray_matter(text)
    lines = frontmatter.split("\n")
    keys = [i for i, line in enumerate(lines) if _ALIASES_KEY_RE.match(line)]
    if not keys:
        return ""
    i = keys[-1]
    rest = _without_comment(lines[i].split(":", 1)[1]).strip()
    items: list[str]
    if rest.startswith("["):
        if not rest.endswith("]"):
            return None
        split = _split_flow(rest[1:-1])
        if split is None:
            return None
        items = split
    elif rest:
        items = [rest]
    else:
        items = []
        for line in lines[i + 1:]:
            if not line.strip() or line.lstrip().startswith("#"):
                continue
            body = line.strip()
            if body == "-" or body.startswith("- "):
                items.append(_without_comment(body[1:]))
            elif line[:1] in " \t":
                return None             # a carried-on or nested value
            else:
                break
    for item in items:
        value = _yaml_item(item)
        if value is False:
            return None
        if isinstance(value, str) and value.strip():
            return value.strip()
    return ""


def fill_name(rel: str, text: str) -> tuple[str, str] | None:
    """The name to give a nameless note and where it came from: what the
    run sheet's GM screens already call it. A place goes by place-name.js
    `placeTitle`: its first alias, else, for a folder note (`index`,
    `README`, `_index`), its folder's name, else its file's stem with `_`
    as spaces; None when its aliases are written in a shape not read here.
    Anything else goes by its file's name only, never an alias (an NPC's
    may be a cover name, and the fill would put it on the players'
    screen): a person as cast.js shows it (notes.js `stemName`), any other
    note as read.js `noteOf` does (the stem with `_` as spaces)."""
    parts = rel.split("/")
    stem = re.sub(r"\.md$", "", parts[-1], flags=re.I)
    etype = entity_type(extract_frontmatter(text)).strip().lower()
    if etype in ("npc", "creature"):
        return stem_name(rel), "the file's name"
    if etype != "location":
        return stem.replace("_", " "), "the file's name"
    alias = first_alias(text)
    if alias is None:
        return None
    if alias:
        return alias, "its first alias"
    if _FOLDER_NOTE_RE.match(stem) and len(parts) > 1 and parts[-2]:
        return parts[-2].replace("_", " "), "its folder's name"
    return stem.replace("_", " "), "the file's name"


# Why a fill is left to the GM (NameFill.why), in the rows that say so.
NOT_UTF8 = "it is not UTF-8 text"
UNEDITABLE = "its frontmatter cannot be edited line by line"
HIDDEN_MAY_NAME = "its hidden GM text may name it"
BLOCKS_CROSS = ("its gm-only and spoiler blocks cross, so which text is "
                "hidden is unclear")
DISGUISE = "it may be in disguise (it has an unmasked_name, unseen_as or gm_aliases)"

# The players never see these parts of a note. Read loosely, to err toward
# refusing a fill: a marker split across lines counts, an opener inside a
# code fence counts but a closer there does not, blocks nest, and one never
# closed runs to the end of the note.
# The publisher's one marker reading (marker_re), its spaces included.
_HIDDEN_MARKER_RE = _ANY_MARKER_RE
_GM_CALLOUT_RE = re.compile(r"^[ \t]*>[ \t]*\[!gm\][-+]?(.*)$", re.I)
_SECTION_HEADING_RE = re.compile(r"^(#{1,6})[ \t]+(.+?)[ \t#]*$")
# A title-level heading (`# X`, or `> # X` in a callout): the run sheet
# names a note by its first H1, so one in hidden text may be its real name.
# Subheadings (`### Motivations & Secrets`) are structure, not names.
_HIDDEN_HEADING_RE = re.compile(r"^[ \t]*(?:>[ \t]*)*#(?:[ \t]|$)")
HIDDEN_SECTIONS_SETTING = "player_site.hide.sections"


def builtin_hidden_sections() -> list[str]:
    """The built-in `player_site.hide.sections` (the schema file's
    default), else "GM Notes" when even that cannot be read."""
    try:
        return [str(s) for s in _schema_default(HIDDEN_SECTIONS_SETTING) or []]
    except (SettingsUnavailable, KeyError):
        return ["GM Notes"]


SECTIONS_UNREAD = ("the vault's hidden sections could not be read "
                   "(player_site.hide.sections), so which text is hidden "
                   "is unknown")
# A settings file that may set the hidden sections: one that says
# `sections` anywhere (a key, an old name, a comment), read loosely.
_NAMES_HIDDEN_SECTIONS_RE = re.compile(
    r"(?<![A-Za-z])sections(?![A-Za-z])|excludeSections")


def hidden_sections(vault: Path) -> list[str] | None:
    """The section titles the vault's player site leaves out
    (`player_site.hide.sections`, as the publish tool reads it). None when
    the vault sets its own list but it cannot be read (a value the tool
    rejects, or settings that cannot be read while the settings file names
    the list): a fill then refuses, never guessing which sections hide. The
    built-in list when the vault sets none, or the settings cannot be read
    and the file does not name it."""
    try:
        found = settings(vault)
    except Exception:  # noqa: BLE001 - any failure: judged from the file
        try:
            written = (vault / SETTINGS_FILE).read_text(encoding="utf-8")
        except FileNotFoundError:
            return builtin_hidden_sections()
        except (OSError, UnicodeError):
            return None
        return (None if _NAMES_HIDDEN_SECTIONS_RE.search(written)
                else builtin_hidden_sections())
    if found.origins.get(HIDDEN_SECTIONS_SETTING) == "fault":
        return None
    value = found.values.get(HIDDEN_SECTIONS_SETTING)
    if isinstance(value, list):
        return [str(v) for v in value]
    return builtin_hidden_sections()


def _fenced_lines(lines: list[str]) -> list[bool]:
    """For each line, whether it is a code fence line or inside one
    (notes.js `ownName`'s fence rule)."""
    out, fence = [], None
    for line in lines:
        f = _NOTES_FENCE_RE.match(line)
        if fence is not None:
            out.append(True)
            if (f and f.group(1)[0] == fence[0] and len(f.group(1)) >= len(fence)
                    and not line[f.end():].strip()):
                fence = None
            continue
        if f:
            fence = f.group(1)
        out.append(bool(f))
    return out


def _marked_blocks(body: str, lines: list[str], fenced: list[bool]
                   ) -> tuple[list[str], bool]:
    """(the text inside gm-only and spoiler blocks, whether two blocks
    cross: one opens inside the other and closes outside it). Each kind
    nests in its own count, as the publisher strips them one kind at a
    time: a spoiler closer never ends a gm-only block, and text is hidden
    while either is open. Crossed blocks are not modelled: the caller
    refuses."""
    starts: list[int] = []
    at = 0
    for line in lines:
        starts.append(at)
        at += len(line) + 1
    parts: list[str] = []
    depth = {"gm-only": 0, "spoiler": 0}
    open_kinds: list[str] = []
    crossed = False
    opened = 0
    for mark in _HIDDEN_MARKER_RE.finditer(body):
        kind = "gm-only" if mark.group(2).lower().startswith("gm") else "spoiler"
        was = sum(depth.values())
        if mark.group(1):
            row = max(i for i, st in enumerate(starts) if st <= mark.start())
            if fenced[row] or not depth[kind]:
                continue                # a closer in a fence is no closer
            if open_kinds[-1] != kind:
                crossed = True          # the other kind opened inside it
            del open_kinds[len(open_kinds) - 1 - open_kinds[::-1].index(kind)]
            depth[kind] -= 1
            if was and not sum(depth.values()):
                parts.append(body[opened:mark.start()])
        else:
            if not was:
                opened = mark.end()
            depth[kind] += 1
            open_kinds.append(kind)
    if sum(depth.values()):
        parts.append(body[opened:])
    return parts, crossed


def blocks_cross(body: str) -> bool:
    """Whether a gm-only and a spoiler block cross in `body`."""
    lines = body.split("\n")
    return _marked_blocks(body, lines, _fenced_lines(lines))[1]


# processor.js SETEXT_UNDERLINE_RE: an underline of any length.
_SETEXT_UNDERLINE_RE = re.compile(r"^ {0,3}(?:=+|-+)\s*$")
_QUOTE_PREFIX_RE = re.compile(r"^[ \t]*(?:>[ \t]?)+")
_LIST_PREFIX_RE = re.compile(r"^[ \t]*(?:[-*+]|\d+[.)])[ \t]+")


def setext_hidden_section(body: str, sections: Iterable[str]) -> bool:
    """Whether a setext heading may be titled as one of `sections`, read at
    least as loosely as the publisher's `looseHeading` (processor.js)
    starts a withheld section: an underline of `=` or `-` of any length,
    in a blockquote or a list item. It is looser than the publisher on
    purpose (a closed code fence, or a list or quote line over a plain
    `---` break, also counts): the caller refuses, which only costs the GM
    a name to type. Where such a section ends is not worked out."""
    from vault_check import _bare_section_title
    wanted = {_bare_section_title(str(s)) for s in sections}
    lines = [_QUOTE_PREFIX_RE.sub("", line) for line in body.split("\n")]
    return any(
        lines[i].strip() and _SETEXT_UNDERLINE_RE.match(lines[i + 1])
        and ({_bare_section_title(lines[i].strip()),
              _bare_section_title(_LIST_PREFIX_RE.sub("", lines[i]).strip())} & wanted)
        for i in range(len(lines) - 1))


def hidden_parts(body: str, sections: Iterable[str]) -> list[str]:
    """The text of `body` the players never see, read loosely: gm-only and
    spoiler blocks, `> [!gm]` callouts (title too), and each section titled
    in `sections` (to the next heading of the same or a higher level)."""
    lines = body.split("\n")
    fenced = _fenced_lines(lines)
    parts, _crossed = _marked_blocks(body, lines, fenced)
    # The publisher's own heading reading (heading-key.js, ported and
    # pinned in vault_check), so `## GM Notes {#gm}` and `## **GM Notes**:`
    # are the hidden section as they are on the site. Imported here, not at
    # the top: vault_check imports this module.
    from vault_check import _bare_section_title
    wanted = {_bare_section_title(str(s)) for s in sections}
    level = 0
    kept: list[str] = []
    for line, fence in zip(lines, fenced):
        head = None if fence else _SECTION_HEADING_RE.match(line)
        if level and head and len(head.group(1)) <= level:
            parts.append("\n".join(kept))
            level, kept = 0, []
        if level:
            kept.append(line)
            continue
        if head and _bare_section_title(head.group(2)) in wanted:
            level = len(head.group(1))
    if level:
        parts.append("\n".join(kept))
    callout: list[str] | None = None
    for line in lines + [""]:
        if callout is not None:
            if line.lstrip().startswith(">"):
                callout.append(line)
                continue
            parts.append("\n".join(callout))
            callout = None
        opens = _GM_CALLOUT_RE.match(line)
        if opens:
            callout = [opens.group(1)]
    return parts


def _plain_words(text: str) -> str:
    """`text` as spaced words for a name match: underscores, link brackets
    and pipes as spaces, every run of space (a wrapped line too) as one,
    case folded; padded so a match can be bounded by spaces."""
    text = unicodedata.normalize("NFC", text)
    return " " + " ".join(re.sub(r"[_\[\]|]", " ", text).split()).casefold() + " "


def _has_words(words: str, plain: str) -> bool:
    return re.search(r"(?<!\w)" + re.escape(words) + r"(?!\w)", plain) is not None


def hidden_may_name(body: str, names: Iterable[str],
                    sections: Iterable[str]) -> bool:
    """Whether the hidden text of `body` (hidden_parts) holds a title-level
    `# heading`, which may name the note, or any of `names`: as whole words,
    in any case, across a wrapped line, with underscores or in a link.
    A mention anywhere in hidden text refuses, even when the players' text
    uses the name too: telling the players' text apart would mean copying
    the publisher's whole strip chain (comments, link targets, embeds), and
    any gap in such a copy would let a hidden name through. A refusal only
    costs the GM a name to type."""
    wants = [w for w in (_plain_words(n).strip() for n in names) if w]
    parts = hidden_parts(body, sections)
    for part in parts:
        plain = _plain_words(part)
        if any(_has_words(w, plain) for w in wants):
            return True
        if any(_HIDDEN_HEADING_RE.match(line) for line in part.split("\n")):
            return True
    return False


@dataclass
class NameFill:
    """What filling a nameless note's `name:` would do: `new` (the note
    with it set), `name` and `source` (where the name came from); or,
    with `new` None, `why` it is left to the GM."""
    new: str | None = None
    name: str | None = None
    source: str | None = None
    why: str | None = None


def _said(value: Any) -> bool:
    """Whether a frontmatter value says something: not empty, and not a
    YAML null word (`null`, `~`), which js-yaml reads as nothing."""
    return not effectively_empty(value) and not (
        isinstance(value, str) and value.strip().lower() in YAML_NULL_WORDS)


def disguise_why(text: str) -> str | None:
    """DISGUISE when the note has an `unmasked_name`, an `unseen_as` (what
    players call it before they learn its name) or a `gm_aliases` entry,
    else None. A disguised NPC's file may be named for who he
    really is (run-sheet players.js), so it is never filled from it."""
    fm = extract_frontmatter(text) or {}
    aliases = fm.get("gm_aliases")
    listed: list[Any] = aliases if isinstance(aliases, list) else [aliases]
    if (_said(fm.get("unmasked_name")) or _said(fm.get("unseen_as"))
            or any(_said(a) for a in listed)):
        return DISGUISE
    return None


def name_fill(rel: str, text: str,
              sections: Iterable[str] | None = None, *,
              sections_read: bool = True) -> NameFill:
    """How a nameless note's `name:` would be filled (fill_name, then
    with_name), or why it is left to the GM:
    - it may be in disguise (disguise_why);
    - its hidden text (hidden_parts: `sections` is the vault's
      `player_site.hide.sections`, the built-in list when None) holds a
      title-level `# heading`, or, for an npc or creature or a name taken
      from an alias, the name it would write (or its bracketed part), so
      the name may be a secret;
    - the vault sets its own hidden sections but they could not be read
      (`sections_read` False: hidden_sections gave None), so which text
      is hidden is unknown;
    - its frontmatter cannot be edited safely.
    Every writer asks this: the update step, `vault-check frontmatter
    --fix` and note-new."""
    why = disguise_why(text)
    if why:
        return NameFill(why=why)
    if not sections_read:
        return NameFill(why=SECTIONS_UNREAD)
    fill = fill_name(rel, text)
    if fill is None:
        return NameFill(why=UNEDITABLE)
    # The name in hidden text marks a possible secret for a person
    # (players.js: a disguised NPC's file may be named for who he really
    # is) and for any name taken from an alias (a place's alias may be its
    # secret identity); an item or place's GM notes name it by its file as
    # a matter of course. A bracketed part of the name (`Ferryman (Count
    # Varga)`) is checked on its own too. A short form alone ("Varga") is
    # not: GM notes name their own NPC by first name all the time.
    body = _gray_matter(text)[1]
    hides = builtin_hidden_sections() if sections is None else list(sections)
    if blocks_cross(body):
        return NameFill(why=BLOCKS_CROSS)
    if setext_hidden_section(body, hides):
        return NameFill(why=HIDDEN_MAY_NAME)
    person = entity_type(extract_frontmatter(text)).strip().lower() in (
        "npc", "creature")
    names = ([fill[0], *re.findall(r"\(([^()]+)\)", fill[0])]
             if person or "alias" in fill[1] else [])
    if hidden_may_name(body, names, hides):
        return NameFill(why=HIDDEN_MAY_NAME)
    new = with_name(text, fill[0])
    if new is None:
        return NameFill(why=UNEDITABLE)
    return NameFill(new, fill[0], fill[1])


def with_name(text: str, name: str) -> str | None:
    """`text` (read with its line endings) with its frontmatter `name:` set
    to `name`, quoted as YAML; None when it cannot be done safely: the
    frontmatter cannot be edited line by line, `name:` is written twice,
    or the result would not read back as that name. An empty `name:` line
    is rewritten in place, with any lines under it, and its trailing
    comment kept; with none, `name:` goes first, where the templates have
    it. Nothing else in the note changes."""
    bom = "﻿" if text.startswith("﻿") else ""
    lines = text[len(bom):].splitlines(keepends=True)
    end, error = frontmatter_span(_flush_lists_indented(lines))
    if error:
        return None
    eol = "\r\n" if lines[0].endswith("\r\n") else "\n"
    value = yaml_scalar(name, quoted_int=True)
    spans = name_lines("".join(line.rstrip("\r\n") + "\n"
                               for line in lines[1:end]).rstrip("\n"))
    if len(spans) > 1:
        return None
    if spans:
        first, stop = spans[0][0] + 1, spans[0][1] + 1
        line = lines[first]
        body = line.rstrip("\r\n")
        rest = body.split(":", 1)[1]
        under = lines[first + 1:stop]
        # An anchor, alias or tag is not read here: another field may
        # lean on it, so the GM edits that note.
        if any(c in v for v in [rest, *under] for c in "&*!"):
            return None
        comment = rest[len(_without_comment(rest)):].strip()
        note = f"  {comment}" if comment else ""
        # A comment line under an empty `name:` is no part of its value.
        kept = [ln for ln in under if ln.lstrip().startswith("#")]
        lines[first:stop] = [f"name: {value}{note}{line[len(body):]}", *kept]
    else:
        lines.insert(1, f"name: {value}{eol}")
    new = bom + "".join(lines)
    if not field_named(new) or extract_frontmatter(new) is None \
            or str((extract_frontmatter(new) or {}).get("name")) != name:
        return None
    return new


# --------------------------------------------------------------------------
# What the build publishes, asked of the build
#
# Which lines of a note reach the site is the publish tool's decision:
# its strip chain, and a section filter whose headings come from its
# renderer's parser. Nothing here re-implements either. `gm-publish
# lines` answers from the functions the build itself calls
# (tools/publish/lib/lines-cli.js), and one process is kept open for the
# run so a whole vault can be asked note by note.
# --------------------------------------------------------------------------

# The publish tool: beside skills/ in the repo and the plugin
# (<plugin>/tools/publish/...), else the release fetched into the user cache.
PUBLISH_TOOL: Path | None = LAYOUT.publish_tool
# How long one question may take before the tool is given up on.
PUBLISH_LINES_TIMEOUT = 120


def plugin_tool_problem(tool: Path | None) -> str | None:
    """Why the publish tool at `tool` cannot be run, or None when it can.
    Callers pass their own module's PUBLISH_TOOL, so a test can patch it."""
    if tool is None:
        return MISSING_TOOL
    if not tool.is_file():
        return f"the publish tool is not at {tool.as_posix()}"
    return None


class PublishToolUnavailable(Exception):
    """The publish tool could not say what publishes. The message is why."""


# The first publish tool with the `lines` op `cut` (`build_lines`).
CUT_SINCE = "1.17.0"


# The first publish tool with the `lines` op `dates` (`timeline --order`).
DATES_SINCE = "1.41.0"


class PublishToolTooOld(PublishToolUnavailable):
    """The tool answers, but predates a question asked of it. The message
    is the first version that has it."""


class PublishToolTimedOut(PublishToolUnavailable):
    """The tool did not answer in time, and was stopped."""


# The `lines` processes left open at once. Each is a Node holding the
# tool in memory; a run that meets many sites' tools (a test run) closes
# the one asked least recently. Every open one is closed at exit, whoever
# made it (#473: one left open outlived its run).
MAX_OPEN_LINES = 4
_OPEN_LINES: list["PublishLines"] = []


def _stop_process(proc: subprocess.Popen[str]) -> None:
    """End a `lines` process: its stdin closed, then killed if it has not
    gone in two seconds (it ends at once on a closed stdin)."""
    try:
        if proc.stdin is not None:
            proc.stdin.close()
        proc.wait(timeout=2)
    except (OSError, ValueError, subprocess.TimeoutExpired):
        proc.kill()
        try:
            proc.wait(timeout=5)
        except subprocess.TimeoutExpired:
            pass
    finally:
        if proc.stdout is not None:
            proc.stdout.close()


def _tool_stamp(tool: Path | None) -> tuple[str, int, int] | None:
    """Which tool file a path is now: a repin swaps it under the same path."""
    if tool is None:
        return None
    try:
        st = tool.stat()
        return (str(tool.resolve()), st.st_mtime_ns, st.st_size)
    except OSError:
        return None


class PublishLines:
    """A `gm-publish lines` process: one JSON question per line."""

    def __init__(self, tool: Path | None = PUBLISH_TOOL) -> None:
        self.tool = tool
        self._proc: subprocess.Popen[str] | None = None
        self._stamp: tuple[str, int, int] | None = None
        # Whether this tool answered that it has no `command` op.
        self._no_command = False
        # Whether the open process has answered a question yet.
        self._answered = False

    def _process(self) -> subprocess.Popen[str]:
        if self._proc is not None and self._proc.poll() is None:
            if _tool_stamp(self.tool) == self._stamp:
                if self in _OPEN_LINES and _OPEN_LINES[-1] is not self:
                    _OPEN_LINES.remove(self)
                    _OPEN_LINES.append(self)
                return self._proc
            # The tool was replaced (update-pin): the open one is the old.
            self.close()
        node = shutil.which("node")
        if not node:
            raise PublishToolUnavailable("node is not on PATH")
        if self.tool is None:
            raise PublishToolUnavailable(MISSING_TOOL)
        if not self.tool.is_file():
            raise PublishToolUnavailable(
                f"the publish tool is not at {self.tool.as_posix()}")
        stamp = _tool_stamp(self.tool)
        try:
            self._proc = subprocess.Popen(
                [node, str(self.tool), "lines"], stdin=subprocess.PIPE,
                stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
                text=True, encoding="utf-8")
        except OSError as e:
            raise PublishToolUnavailable(
                f"node could not run ({e.__class__.__name__})") from e
        if stamp != self._stamp:
            self._no_command = False
        self._stamp = stamp
        self._answered = False
        if self in _OPEN_LINES:
            _OPEN_LINES.remove(self)
        _OPEN_LINES.append(self)
        while len(_OPEN_LINES) > MAX_OPEN_LINES:
            _OPEN_LINES[0].close()
        return self._proc

    def run_once(self, args: list[str]) -> str:
        """One command of the tool, run to its end, and what it printed.
        Found and run as the `lines` process is: the same Node, the same
        tool file."""
        node = shutil.which("node")
        if not node:
            raise PublishToolUnavailable("node is not on PATH")
        if self.tool is None:
            raise PublishToolUnavailable(MISSING_TOOL)
        if not self.tool.is_file():
            raise PublishToolUnavailable(
                f"the publish tool is not at {self.tool.as_posix()}")
        try:
            done = subprocess.run(
                [node, str(self.tool), *args], capture_output=True,
                stdin=subprocess.DEVNULL, timeout=PUBLISH_LINES_TIMEOUT)
        except subprocess.TimeoutExpired as e:
            raise PublishToolUnavailable(
                f"the publish tool did not answer within "
                f"{PUBLISH_LINES_TIMEOUT}s") from e
        except OSError as e:
            raise PublishToolUnavailable(
                f"node could not run ({e.__class__.__name__})") from e
        if done.returncode != 0:
            why = done.stderr.decode("utf-8", "replace").strip()
            raise PublishToolUnavailable(
                f"the publish tool refused: {why or done.returncode}")
        return done.stdout.decode("utf-8", "replace")

    def ask(self, request: dict[str, Any]) -> dict[str, Any]:
        return self._ask(request, PUBLISH_LINES_TIMEOUT)

    def _ask(self, request: dict[str, Any], timeout: float) -> dict[str, Any]:
        proc = self._process()
        assert proc.stdin is not None and proc.stdout is not None
        # A tool that hangs is killed, which ends the read below.
        timed_out: list[bool] = []

        def give_up() -> None:
            timed_out.append(True)
            proc.kill()

        late = f"the publish tool did not answer within {timeout:g}s"
        watchdog = threading.Timer(timeout, give_up)
        watchdog.daemon = True
        watchdog.start()
        try:
            proc.stdin.write(json.dumps(request) + "\n")
            proc.stdin.flush()
            line = proc.stdout.readline()
        except (OSError, ValueError) as e:
            # A tool that exits before reading the question breaks the pipe:
            # the same as exiting without answering, which is said below.
            exited = isinstance(e, BrokenPipeError) and not timed_out
            self.close()
            if timed_out:
                raise PublishToolTimedOut(late) from e
            if not exited:
                raise PublishToolUnavailable(
                    f"the publish tool stopped answering "
                    f"({e.__class__.__name__})") from e
            line = ""
        finally:
            watchdog.cancel()
        if timed_out:
            self.close()
            raise PublishToolTimedOut(late)
        if not line:
            if not self._answered and _tool_stamp(self.tool) == self._stamp:
                # It never answered once: a tool older than 1.12.1 or a broken
                # install. Do not start another to be told the same.
                self._no_command = True
            self.close()
            raise PublishToolUnavailable(
                "the publish tool exited without answering (it needs Node "
                "22.21+, and a tool older than 1.12.1 has no `lines` command)")
        try:
            answer = json.loads(line)
        except ValueError as e:
            self.close()
            raise PublishToolUnavailable(
                "the publish tool did not answer the question (a tool "
                "older than 1.12.1 has no `lines` command)") from e
        self._answered = True
        if not isinstance(answer, dict) or "error" in answer:
            why = answer.get("error") if isinstance(answer, dict) else answer
            raise PublishToolUnavailable(f"the publish tool refused: {why}")
        return answer

    def command(self, args: list[str], timeout: float = PUBLISH_LINES_TIMEOUT
                ) -> tuple[int, str, str] | None:
        """`gm-publish <args>` (`settings ...` or `explain --all ...`) run
        inside this process, from this folder with this environment: (exit
        code, stdout, stderr), as a run of its own would give them. None for
        a tool older than the `command` op: run the command on its own then.
        Raises PublishToolUnavailable when the process failed (it may have
        stopped part way through the command), PublishToolTimedOut when it
        was late."""
        if self._no_command:
            # A tool replaced at this path (update-pin) is asked again.
            if _tool_stamp(self.tool) == self._stamp:
                return None
            self._no_command = False
        request = {"op": "command", "text": "", "args": args,
                   "cwd": os.getcwd(), "env": dict(os.environ)}
        try:
            answer = self._ask(request, timeout)
        except PublishToolTimedOut:
            raise
        except PublishToolUnavailable as e:
            # A tool before the op says "unknown op", or "text must be a
            # string" when it reads `text` first.
            if "unknown op" in str(e) or "text must be a string" in str(e):
                self._no_command = True
                return None
            raise
        rc, out, err = (answer.get("rc"), answer.get("stdout"),
                        answer.get("stderr"))
        if not (isinstance(rc, int) and isinstance(out, str)
                and isinstance(err, str)):
            raise PublishToolUnavailable(
                "the publish tool's answer was not understood")
        return rc, out, err

    def close(self) -> None:
        proc, self._proc = self._proc, None
        if self in _OPEN_LINES:
            _OPEN_LINES.remove(self)
        if proc is not None:
            _stop_process(proc)


def run_tool(cmd: list[str], **kwargs: Any) -> subprocess.CompletedProcess[str]:
    """`subprocess.run(cmd, **kwargs)` for a publish tool command
    `[node, tool, *args]`, run with `text=True`. `settings` and
    `explain --all` are answered by the tool's kept-open `lines` process
    (`PublishLines.command`): Node starts once a run, not once a question.
    A tool older than that is run on its own, as before; so is a question
    that writes nothing, when the process fails. One that writes is not
    run twice: the process's failure is its answer (exit 1, the reason on
    stderr). A late answer raises subprocess.TimeoutExpired, as
    `subprocess.run` does."""
    args = [str(a) for a in cmd[2:]]
    if args[:1] == ["settings"] or args[:2] == ["explain", "--all"]:
        timeout = kwargs.get("timeout") or PUBLISH_LINES_TIMEOUT
        try:
            ran = lines_for(Path(cmd[1])).command(args, timeout)
        except PublishToolTimedOut as e:
            raise subprocess.TimeoutExpired(cmd, timeout) from e
        except PublishToolUnavailable as e:
            writes = args[0] == "settings" and args[1:2] not in (
                ["get"], ["raw"], ["describe"], ["list"], ["check"])
            if writes:
                # The command's own kind of reason, so callers pass it on
                # instead of reading it as a tool that would not start.
                return subprocess.CompletedProcess(cmd, 1, "", (
                    f'Error: the publish tool stopped during "settings '
                    f'{args[1]}"; the change may have been made, so read '
                    f'the settings file before trying again\n'))
            ran = None
        if ran is not None:
            return subprocess.CompletedProcess(cmd, *ran)
    stdin = kwargs.pop("stdin", subprocess.DEVNULL)
    return subprocess.run(cmd, stdin=stdin, **kwargs)


# The process every question below goes to. The plugin's own tool until a
# check that knows the vault's site points it at the tool that site builds
# with (`use_publish_tool`).
PUBLISH_LINES = PublishLines()
_LINES_BY_TOOL: dict[Path | None, PublishLines] = {PUBLISH_TOOL: PUBLISH_LINES}


def use_publish_tool(tool: Path) -> None:
    """Ask `tool` from here on: the publish tool a vault's site builds
    with, whose answer is the one that counts for that vault."""
    global PUBLISH_LINES
    PUBLISH_LINES = lines_for(tool)


def lines_for(tool: Path) -> PublishLines:
    """The one `lines` process of the run for `tool`."""
    if tool not in _LINES_BY_TOOL:
        _LINES_BY_TOOL[tool] = PublishLines(tool)
    return _LINES_BY_TOOL[tool]


def _close_publish_tools() -> None:
    for lines in set(_LINES_BY_TOOL.values()) | {PUBLISH_LINES} | set(
            _OPEN_LINES):
        lines.close()


atexit.register(_close_publish_tools)


# --------------------------------------------------------------------------
# The vault's files in `_meta/`: which layout it is on, and the version stamp.
# The stamp is read with no Node on either layout: `vault_check.py version`
# runs at the start of every skill.
# --------------------------------------------------------------------------

SETTINGS_FILE = "_meta/vault-config.yaml"
LEGACY_SETTINGS_FILE = "_meta/vault-config.md"   # named only by the 1.11.0 refusal
STATE_FILE = "_meta/vault-state.json"
STAMP_KEY = "gm_apprentice_version"
# What an update that could not stamp the vault remembers for the next one:
# {"left": [choice ids answered "leave"], "said": [notices already shown]}.
# Dropped whenever the stamp is written.
HELD_KEY = "update_held"


def vault_layout(vault: Path) -> Literal["new", "legacy", "none"]:
    """Which settings file the vault is on, by which exist: "new" whenever
    `_meta/vault-config.yaml` does (an old file beside it is not read),
    "legacy" for `_meta/vault-config.md` alone, "none" for neither. The
    publish tool's `layoutOf` says the same."""
    if (vault / SETTINGS_FILE).is_file():
        return "new"
    if (vault / LEGACY_SETTINGS_FILE).is_file():
        return "legacy"
    return "none"


def find_vault(path: Path) -> Path | None:
    """The vault holding the note at `path`: the nearest folder above it
    that has a settings file (either layout), a `_meta` folder or a
    `_Templates` folder; None when there is none. The one rule every
    script that starts from a single note uses."""
    for folder in path.resolve().parents:
        if (vault_layout(folder) != "none"
                or (folder / "_meta").is_dir()
                or (folder / "_Templates").is_dir()):
            return folder
    return None


def settings_file(vault: Path) -> str:
    """The vault-relative name of the file the vault's settings are in, for
    a message."""
    return SETTINGS_FILE


def stamp_file(vault: Path) -> str:
    """The vault-relative name of the file that holds the version stamp."""
    return STATE_FILE


class StateUnreadable(RuntimeError):
    """`_meta/vault-state.json` is not a JSON object. The message is one
    plain line."""


def _read_state(vault: Path) -> dict[str, Any]:
    """The state file's keys ({} when there is no file)."""
    try:
        text = (vault / STATE_FILE).read_text(encoding="utf-8-sig")
    except FileNotFoundError:
        return {}
    except (OSError, UnicodeDecodeError) as e:
        raise StateUnreadable(
            f"{STATE_FILE} could not be read ({e.__class__.__name__})") from e
    try:
        data = json.loads(text)
    except ValueError as e:
        raise StateUnreadable(f"{STATE_FILE} is not valid JSON: {e}") from e
    if not isinstance(data, dict):
        raise StateUnreadable(
            f"{STATE_FILE} is not valid JSON: expected an object")
    return data


LOCK_WAIT = 30.0                        # seconds before giving up
_held = threading.local()               # lock files this thread already holds

try:
    import fcntl

    def _lock(fd: int) -> None:
        fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)

    def _unlock(fd: int) -> None:
        fcntl.flock(fd, fcntl.LOCK_UN)
except ImportError:     # Windows
    import msvcrt

    def _lock(fd: int) -> None:
        os.lseek(fd, 0, os.SEEK_SET)
        msvcrt.locking(fd, msvcrt.LK_NBLCK, 1)  # type: ignore[attr-defined]

    def _unlock(fd: int) -> None:
        os.lseek(fd, 0, os.SEEK_SET)
        msvcrt.locking(fd, msvcrt.LK_UNLCK, 1)  # type: ignore[attr-defined]


LOCK_FILE = "_meta/.vault-state.lock"   # beside the state file; never removed


def _lock_path(vault: Path) -> Path:
    """The lock file: next to the state file, the one place every writer of
    this vault shares. It is never removed, which would race."""
    return vault / LOCK_FILE


@contextmanager
def state_lock(vault: Path) -> Iterator[None]:
    """Hold the vault's state lock around a read-then-write of the state
    file, so that runs at the same time each see the other's change. Every
    writer of the file takes it (`set_state`, `write_stamp`, `write_held`
    do), and a caller that reads first and then writes wraps both. It may be
    taken again inside itself by the same thread. The operating system drops
    the lock when the process ends, however it ends. Raises `OSError` when
    the lock cannot be had within `LOCK_WAIT` seconds, or `_meta` cannot
    be written (the state write would fail too). (The publish tool's own stamp write is not covered.)"""
    path = _lock_path(vault)
    mine: set[str] = _held.__dict__.setdefault("paths", set())
    key = str(path.resolve())
    if key in mine:
        yield
        return
    with open(path, "ab") as f:
        deadline = time.monotonic() + LOCK_WAIT
        while True:
            try:
                _lock(f.fileno())
                break
            except OSError:
                if time.monotonic() >= deadline:
                    raise
                time.sleep(0.02)
        mine.add(key)
        try:
            yield
        finally:
            mine.discard(key)
            _unlock(f.fileno())


def read_stamp(vault: Path) -> str | None:
    """The plugin version the vault was last updated to, None when it
    records none: `vault-state.json`'s `gm_apprentice_version` (a broken
    file raises `StateUnreadable`)."""
    found: Any = _read_state(vault).get(STAMP_KEY)
    if not found or isinstance(found, (list, dict)):
        return None
    return str(found)


def write_stamp(vault: Path, version: str) -> None:
    """Record `version` as the plugin version the vault was updated to: the
    state file is read, the one key changed and the file written whole in
    the form the publish tool writes it (two-space indent, a trailing
    newline, every other key and the key order kept), through a temporary
    file swapped in."""
    with state_lock(vault):
        state = _read_state(vault)
        state[STAMP_KEY] = version
        state.pop(HELD_KEY, None)
        _write_state(vault, state)


def read_held(vault: Path) -> dict[str, set[str]]:
    """The `left` and `said` ids a held update remembered."""
    held = _read_state(vault).get(HELD_KEY)
    held = held if isinstance(held, dict) else {}
    return {key: {str(i) for i in held[key]}
            if isinstance(held.get(key), list) else set()
            for key in ("left", "said")}


def read_state(vault: Path) -> dict[str, Any]:
    """The state file's keys ({} when there is none). A broken file raises
    `StateUnreadable`."""
    return _read_state(vault)


def set_state(vault: Path, key: str, value: Any) -> None:
    """Set one key of the state file, every other key kept, written as the
    publish tool writes it. For bookkeeping a skill keeps (an offer made
    once); the version stamp has its own writer."""
    with state_lock(vault):
        state = _read_state(vault)
        state[key] = value
        _write_state(vault, state)


def write_held(vault: Path, left: set[str], said: set[str],
               drop: frozenset[str] | set[str] = frozenset()) -> None:
    """Remember the ids for the next update (merged with those already
    remembered); `drop` takes leaves out that the update record now keeps."""
    with state_lock(vault):
        before = read_held(vault)
        left = (left | before["left"]) - set(drop)
        said = said | before["said"]
        state = _read_state(vault)
        if not left and not said:
            if HELD_KEY in state:
                state.pop(HELD_KEY)
                _write_state(vault, state)
            return
        state[HELD_KEY] = {"left": sorted(left), "said": sorted(said)}
        _write_state(vault, state)


def _write_state(vault: Path, state: dict[str, Any]) -> None:
    target = (vault / STATE_FILE).resolve()
    text = json.dumps(state, indent=2, ensure_ascii=False) + "\n"
    tmp = target.with_name(f".{target.name}.{os.getpid()}.tmp")
    try:
        with open(tmp, "w", encoding="utf-8", newline="") as f:
            f.write(text)
        os.replace(tmp, target)
    except OSError:
        try:
            tmp.unlink()
        except OSError:
            pass
        raise
    forget_settings(vault)


# --------------------------------------------------------------------------
# Settings: the publish tool reads the vault's settings file, declares every
# setting and its default, and checks the file. Python parses none of it; it
# asks `gm-publish settings` and gets JSON. Nothing here falls back to a
# default when the tool cannot be asked: a caller that cannot read the
# settings must stop, never publish more.
# --------------------------------------------------------------------------


class SettingsUnavailable(RuntimeError):
    """The settings could not be read or written. The message is one plain
    line. `refused` is True when the tool ran and turned a `set` or `unset`
    down (the message is its reason, for the GM); False when the tool could
    not be asked at all (node or the tool missing, bad output, a timeout).
    `answered` is True when the tool ran and gave its own reason (a file
    that is not valid YAML): it could be asked."""

    def __init__(self, message: str, *, refused: bool = False,
                 answered: bool = False) -> None:
        super().__init__(message)
        self.refused = refused
        self.answered = answered


@dataclass(frozen=True)
class Settings:
    """What the tool says the vault's settings are. Every call to
    `settings()` returns a fresh copy, so changing one never reaches the
    next caller."""

    values: dict[str, Any]
    origins: dict[str, str]
    faults: list[dict[str, Any]]
    # Whether the file holds the block the site's settings live in
    # (`player_site:`). A key with nothing under it does not count.
    has_site_block: bool

    def get(self, name: str) -> Any:
        """The value of `name`; a KeyError for a name that is no setting."""
        return copy.deepcopy(self.values[name])

    def written(self, name: str) -> bool:
        """Whether the GM wrote `name` (its origin is not the default)."""
        return self.origins[name] != "default"


# The cache and its defaults are filled without a lock: not safe to fill
# from several threads at once. A caller that starts threads must read the
# settings it needs before starting them.
_SettingsKey = tuple[Path, Path | None]
_SETTINGS_CACHE: dict[_SettingsKey, dict[str, Any]] = {}
_DEFAULTS_CACHE: dict[str, Any] = {}


_REASON_LIMIT = 200


def _cut(text: str) -> str:
    return text if len(text) <= _REASON_LIMIT else text[:_REASON_LIMIT - 1] + "…"


def _stderr_reason(raw: str) -> tuple[str, bool]:
    """(the reason, whether it is the command's own). The command's own
    complaint is made only of `Error: ...` lines, and its reason is the last
    one. Anything else (a Node stack trace, a missing module) is a tool that
    did not start: the first line that names an error (`Error`, `TypeError`, ...), else the first
    line."""
    lines = [ln.strip() for ln in raw.splitlines()
             if ln.strip()]
    if not lines:
        return "", False
    if all(ln.startswith("Error: ") for ln in lines):
        return _cut(lines[-1].removeprefix("Error: ")), True
    first = next((ln for ln in lines if re.match(r"\w*Error\b", ln)), lines[0])
    return _cut(first), False


def _check_vault(vault: Path) -> None:
    if not vault.is_dir():
        raise SettingsUnavailable(
            f"could not read the vault's settings: {vault.as_posix()} "
            "is not a folder")


def _check_names(names: list[str]) -> None:
    """A name that begins with `-` would be read as an option."""
    for name in names:
        if name.startswith("-"):
            raise SettingsUnavailable(f"{name} is not a setting",
                                      refused=True)


def _run_settings(args: list[str], *, refusable: bool = False,
                  blockable: bool = False) -> Any:
    """Run `gm-publish settings <args>` and return its JSON. A refusal
    (`refusable`) carries the command's own reason; any other failure reads
    "could not read the vault's settings: <reason>"."""
    def fail(reason: str) -> SettingsUnavailable:
        return SettingsUnavailable(
            f"could not read the vault's settings: {reason}")

    node = shutil.which("node")
    if not node:
        raise fail("node is not on PATH")
    if PUBLISH_TOOL is None:
        raise fail(MISSING_TOOL)
    if not PUBLISH_TOOL.is_file():
        raise fail(f"the publish tool is not at {PUBLISH_TOOL.as_posix()}")
    try:
        done = run_tool(
            [node, str(PUBLISH_TOOL), "settings", *args, "--json"],
            capture_output=True, stdin=subprocess.DEVNULL, text=True,
            encoding="utf-8", errors="replace", timeout=PUBLISH_LINES_TIMEOUT)
    except subprocess.TimeoutExpired as e:
        raise fail(f"the publish tool did not answer within "
                   f"{PUBLISH_LINES_TIMEOUT}s") from e
    except OSError as e:
        raise fail(f"node could not run ({e.__class__.__name__})") from e
    if done.returncode != 0:
        if blockable:
            # A blocked move exits 1 and still answers in JSON, with its
            # blockers; that answer is the reason.
            try:
                blocked = json.loads(done.stdout)
            except ValueError:
                blocked = None
            if isinstance(blocked, dict) and blocked.get("ok") is False:
                return blocked
        reason, own = _stderr_reason(done.stderr)
        if own and refusable:
            raise SettingsUnavailable(reason, refused=True)
        if own:
            raise SettingsUnavailable(
                f"could not read the vault's settings: {reason}",
                answered=True)
        started = ("the publish tool failed to start "
                   f"({reason or 'exit code ' + str(done.returncode)})")
        if refusable:
            raise SettingsUnavailable(started)
        raise fail(started)
    try:
        return json.loads(done.stdout)
    except ValueError as e:
        raise fail("the publish tool did not answer in JSON") from e


def run_relationships(vault: Path, args: list[str]) -> Any:
    """Run `gm-publish relationships <args> --json --vault VAULT` and return
    its JSON. The publish tool's reader is the one place a note's
    `relationships:` block is parsed, so a script that needs the ties asks
    it (as `settings` asks `settings`). The tool's own refusal (`Error: ...`,
    exit 1) is raised as its one-line reason; any other failure says the tool
    could not be asked."""
    def fail(reason: str) -> PublishToolUnavailable:
        return PublishToolUnavailable(
            f"could not ask the publish tool about the relationships: "
            f"{reason}")

    node = shutil.which("node")
    if not node:
        raise fail("node is not on PATH")
    if PUBLISH_TOOL is None:
        raise fail(MISSING_TOOL)
    if not PUBLISH_TOOL.is_file():
        raise fail(f"the publish tool is not at {PUBLISH_TOOL.as_posix()}")
    try:
        done = subprocess.run(
            [node, str(PUBLISH_TOOL), "relationships", *args, "--json",
             "--vault", str(vault)],
            capture_output=True, stdin=subprocess.DEVNULL,
            timeout=PUBLISH_LINES_TIMEOUT)
    except subprocess.TimeoutExpired as e:
        raise fail(f"it did not answer within {PUBLISH_LINES_TIMEOUT}s") from e
    except OSError as e:
        raise fail(f"node could not run ({e.__class__.__name__})") from e
    if done.returncode != 0:
        reason, own = _stderr_reason(done.stderr.decode("utf-8", "replace"))
        if own:
            raise PublishToolUnavailable(reason)
        raise fail(reason or f"exit code {done.returncode}")
    try:
        return json.loads(done.stdout.decode("utf-8", "replace"))
    except ValueError as e:
        raise fail("it did not answer in JSON") from e


def run_sheet_set(vault: Path, rel: str, text: str,
                  pairs: list[str]) -> dict[str, Any]:
    """`gm-publish sheet set --vault VAULT --file REL --stdin KEY=VALUE...`
    on the note's text `text`: the publish tool's per-system writers (the
    ones `flush` uses) put the values in the Stat Sheet's own cells. Returns
    its JSON, { pc, markdown, changed, lines: [{kind, text}] }; it writes
    nothing. The tool's own refusal (an unknown key, a bad value) is raised
    as its one-line reason; any other failure says the tool could not be
    asked."""
    def fail(reason: str) -> PublishToolUnavailable:
        return PublishToolUnavailable(
            f"could not ask the publish tool to set the sheet: {reason}")

    node = shutil.which("node")
    if not node:
        raise fail("node is not on PATH")
    if PUBLISH_TOOL is None:
        raise fail(MISSING_TOOL)
    if not PUBLISH_TOOL.is_file():
        raise fail(f"the publish tool is not at {PUBLISH_TOOL.as_posix()}")
    try:
        done = subprocess.run(
            [node, str(PUBLISH_TOOL), "sheet", "set", "--vault", str(vault),
             "--file", rel, "--stdin", *pairs],
            input=text.encode("utf-8"), capture_output=True,
            timeout=PUBLISH_LINES_TIMEOUT)
    except subprocess.TimeoutExpired as e:
        raise fail(f"it did not answer within {PUBLISH_LINES_TIMEOUT}s") from e
    except OSError as e:
        raise fail(f"node could not run ({e.__class__.__name__})") from e
    if done.returncode != 0:
        reason, own = _stderr_reason(done.stderr.decode("utf-8", "replace"))
        if own:
            raise PublishToolUnavailable(reason)
        raise fail(reason or f"exit code {done.returncode}")
    try:
        answer = json.loads(done.stdout.decode("utf-8", "replace"))
    except ValueError as e:
        raise fail("it did not answer in JSON") from e
    if not (isinstance(answer, dict) and isinstance(answer.get("markdown"), str)
            and isinstance(answer.get("lines"), list)):
        raise fail("its answer was not understood (a tool older than "
                   "1.70.28 has no `sheet set`)")
    return answer


def _target_args(vault: Path, site_config: Path | None = None) -> list[str]:
    args = ["--vault", str(vault)]
    if site_config is not None:
        args += ["--config", str(site_config)]
    return args


def settings(vault: Path, *, site_config: Path | None = None) -> Settings:
    """Every setting of `vault`, as the publish tool reads it. Asked once
    per (vault, site_config) for the process. The tool reads the site
    folder's vault.config.json the vault names (it stops on any key but
    `vaultPath` there); `site_config` names one explicitly.

    The answer is fixed for the process until `settings_set`,
    `settings_unset` or `forget_settings`. Anything else that writes the
    settings file or the site's vault.config.json (templates, migrations,
    the scaffold) must call `forget_settings(vault)` afterwards, or a later
    read here is stale."""
    _check_vault(vault)
    key = (vault.resolve(),
           site_config.resolve() if site_config is not None else None)
    if key not in _SETTINGS_CACHE:
        answer = _run_settings(["get", *_target_args(vault, site_config)])
        try:
            _SETTINGS_CACHE[key] = {
                "values": dict(answer["values"]),
                "origins": dict(answer["origins"]),
                "faults": list(answer["faults"]),
                "file": dict(answer["file"]),
            }
        except (KeyError, TypeError, AttributeError, ValueError) as e:
            raise SettingsUnavailable(
                "could not read the vault's settings: the publish tool's "
                "answer was not in the shape expected") from e
    return _from_cache(key)


def _from_cache(key: tuple[Path, Path | None]) -> Settings:
    read = copy.deepcopy(_SETTINGS_CACHE[key])
    return Settings(
        values=read["values"], origins=read["origins"], faults=read["faults"],
        has_site_block=bool(read["file"].get("hasSiteBlock")))


def settings_already_read(vault: Path) -> Settings | None:
    """`settings(vault)` if this process has already read them, else None:
    never asks the publish tool, so a caller that must stay quick when the
    tool cannot be asked pays nothing a second time."""
    key = (vault.resolve(), None)
    return _from_cache(key) if key in _SETTINGS_CACHE else None


# The vault file's own words, as against a value that came from the site
# folder's old file or an old name.
_IN_VAULT_FILE = ("file", "fault")


def written_in_vault_file(s: Settings, name: str) -> bool:
    """Whether the GM wrote `name` in the vault's settings file (a value the
    tool could not read counts: it is written, and reads as the tool says)."""
    return s.origins[name] in _IN_VAULT_FILE


def site_switch_written(s: Settings) -> bool | None:
    """`player_site.publish` when the vault file writes it (True or False; a
    value that is not a switch word reads off), else None."""
    if not written_in_vault_file(s, "player_site.publish"):
        return None
    return bool(s.get("player_site.publish"))


def site_without_tool(s: Settings) -> bool:
    """Whether the vault has a site, for the one time the publish tool's
    site answer cannot be had: the switch where the vault file writes it,
    else whether a site folder is set."""
    switch = site_switch_written(s)
    if switch is not None:
        return switch
    return bool(s.get("player_site.folder"))


def settings_set(vault: Path, pairs: list[tuple[str, object]], *,
                 create: bool = False) -> list[str]:
    """Write settings, all or none; the names written. A value the tool
    refuses raises SettingsUnavailable (refused=True) with its reason.
    `create` makes the settings file when the vault has none."""
    _check_vault(vault)
    _check_names([n for n, _ in pairs])
    args = ["set", *_target_args(vault)]
    if create:
        args.append("--create")
    args += [f"{name}={json.dumps(value)}" for name, value in pairs]
    forget_settings(vault)
    answer = _run_settings(args, refusable=True)
    return [str(n) for n in answer["written"]]


def settings_unset(vault: Path, names: list[str]) -> list[str]:
    """Remove settings from the file, all or none; the names that were
    there. Refusals raise as `settings_set`'s do."""
    _check_vault(vault)
    _check_names(names)
    forget_settings(vault)
    answer = _run_settings(["unset", *_target_args(vault), *names],
                           refusable=True)
    return [str(n) for n in answer["removed"]]


def settings_written(vault: Path, name: str) -> tuple[Any, str]:
    """What `settings get` says of one name as the file holds it: (value,
    origin). Unlike `settings`, it answers for a retired name too, with the
    value the file still writes and origin `file`; a name the file does not
    write is (None, "default"). Not cached."""
    _check_vault(vault)
    _check_names([name])
    answer = _run_settings(["get", *_target_args(vault), name])
    return answer["values"].get(name), str(answer["origins"].get(name))


def settings_carry(vault: Path, written: str, name: str) -> list[str]:
    """Put the value of the key `written` (a mis-named key in the new file)
    under the setting `name`, validated, and remove the key: one change, all
    or none. A list's entries are added to the list. Refusals raise as
    `settings_set`'s do."""
    _check_vault(vault)
    _check_names([written, name])
    forget_settings(vault)
    answer = _run_settings(["carry", *_target_args(vault), written, name],
                           refusable=True)
    return [str(answer["into"])]


def settings_add(vault: Path, name: str, entries: list[str]) -> list[str]:
    """Add entries to the list setting `name`, keeping what it holds now
    (the built-in list included); the entries that were new. Refusals raise
    as `settings_set`'s do."""
    _check_vault(vault)
    _check_names([name])
    forget_settings(vault)
    answer = _run_settings(
        ["add", *_target_args(vault), name,
         *[json.dumps(e) for e in entries]], refusable=True)
    return [str(e) for e in answer["added"]]


def settings_remove(vault: Path, name: str, entries: list[str]) -> list[str]:
    """Remove entries from the list setting `name`; the entries that were
    there. Refusals raise as `settings_set`'s do."""
    _check_vault(vault)
    _check_names([name])
    forget_settings(vault)
    answer = _run_settings(
        ["remove", *_target_args(vault), name,
         *[json.dumps(e) for e in entries]], refusable=True)
    return [str(e) for e in answer["removed"]]


def settings_describe(name: str) -> dict[str, Any]:
    """What the tool says of one setting: `{"name", "kind", "does",
    "takes", "default", "guards", "oldNames"}`. A name that is no setting
    raises as `settings_set`'s refusals do."""
    _check_names([name])
    answer = _run_settings(["describe", name], refusable=True)
    if not isinstance(answer, dict):
        raise SettingsUnavailable(
            "could not read the vault's settings: the publish tool's "
            "description was not in the shape expected")
    return answer


def settings_added(name: str) -> list[dict[str, str]]:
    """The entries the tool says were added to the built-in list `name`
    after vaults began owning their lists: `[{"entry", "since", "why"}]`,
    `[]` when it names none. An entry missing any of the three as text is
    skipped."""
    keys = ("entry", "since", "why")
    added = settings_describe(name).get("added") or []
    return [{k: a[k] for k in keys} for a in added
            if isinstance(a, dict) and all(isinstance(a.get(k), str)
                                           for k in keys)]


def settings_raw(vault: Path, name: str | None = None) -> Any:
    """The settings file as written ({} when there is no file), or the
    value at `name` (None when `name` is not in the file). Not cached."""
    _check_vault(vault)
    if name is not None:
        _check_names([name])
    args = ["raw", *_target_args(vault)]
    if name is not None:
        args.append(name)
    return _run_settings(args)


def settings_default(name: str) -> Any:
    """The built-in default of the setting `name`; KeyError if no such
    setting. Asked of the tool once for the process."""
    if not _DEFAULTS_CACHE:
        answer = _run_settings(["list"])
        try:
            _DEFAULTS_CACHE.update(
                {n["name"]: n["default"] for n in answer["names"]})
        except (KeyError, TypeError) as e:
            raise SettingsUnavailable(
                "could not read the vault's settings: the publish tool's "
                "list was not in the shape expected") from e
    return copy.deepcopy(_DEFAULTS_CACHE[name])


def _settings_schema(tool: Path | None) -> Path | None:
    """The settings schema shipped with the publish tool at `tool`."""
    return (tool.parent.parent / "schema" / "vault-config.schema.json"
            if tool is not None else None)


SETTINGS_SCHEMA: Path | None = _settings_schema(PUBLISH_TOOL)


def adopt_publish_tool(tool: Path) -> None:
    """Make `tool` this install's publish tool: gma calls it after fetching
    the tool on first use. Modules imported afterwards read the new value."""
    global PUBLISH_TOOL, SETTINGS_SCHEMA
    PUBLISH_TOOL = tool
    SETTINGS_SCHEMA = _settings_schema(tool)
    use_publish_tool(tool)


_NO_NODE_NOTICE = ("Node was not found, so this vault's own settings were not "
                   "read; the built-in values were used.")
_NO_NODE_NOTICE_GIVEN = False
_FELL_BACK_SAID: set[tuple[Path, str]] = set()   # bad values already said


def _schema_default(name: str) -> Any:
    """The `default` of setting `name` in the generated schema file, read
    with `json`. KeyError when the schema gives the name none."""
    if SETTINGS_SCHEMA is None:
        raise SettingsUnavailable(
            "could not read the vault's settings: " + MISSING_TOOL)
    try:
        node = json.loads(SETTINGS_SCHEMA.read_text(encoding="utf-8"))
    except (OSError, ValueError) as e:
        raise SettingsUnavailable(
            "could not read the vault's settings: the built-in values are "
            f"not at {SETTINGS_SCHEMA.as_posix()}") from e
    for part in name.split("."):
        node = node.get("properties", {}).get(part)
        if node is None:
            raise KeyError(name)
    if "default" not in node:
        raise KeyError(name)
    return copy.deepcopy(node["default"])


def setting_or_builtin(vault: Path, name: str) -> Any:
    """The value of setting `name` for `vault`, from the publish tool. For a
    command that has to keep running where Node cannot be run, the built-in
    value (the schema file's default) and one line on stderr, once per
    process. A name the schema gives no default raises KeyError there; any
    other failure of the tool is raised, never hidden."""
    global _NO_NODE_NOTICE_GIVEN
    try:
        found = settings(vault)
        if found.origins.get(name) == "fault" and (vault, name) not in _FELL_BACK_SAID:
            # A value the tool could not accept: it gave the default. Say so
            # once, in the tool's own words.
            _FELL_BACK_SAID.add((vault, name))
            why = next((f.get("message") for f in found.faults
                        if f.get("setting") == name), None)
            print(f"{why or f'{name} could not be read'}; the default was used.",
                  file=sys.stderr)
        return found.get(name)
    except SettingsUnavailable:
        if shutil.which("node"):
            raise
    if not _NO_NODE_NOTICE_GIVEN:
        _NO_NODE_NOTICE_GIVEN = True
        print(_NO_NODE_NOTICE, file=sys.stderr)
    return _schema_default(name)


def cli_name() -> str:
    """The name this command was run as: the script's file name directly,
    `gma <command>` through gma. Same source as argparse's default prog, so
    hand-written error lines match its usage lines."""
    return os.path.basename(sys.argv[0])


terminal_command = install_layout.terminal_command


def report_unreadable_settings(main: Callable[[], int]) -> int:
    """`main()`'s exit code; settings that cannot be read (a typo in the
    settings file, no publish tool) end the command with one `error:` line
    on stderr and exit code 2, never a traceback."""
    try:
        return main()
    except SettingsUnavailable as e:
        print(f"error: {e}", file=sys.stderr)
        return 2


def forget_settings(vault: Path | None = None) -> None:
    """Drop what was read for `vault` (every vault with None). Call it after
    anything that writes the vault's settings file or the site's
    vault.config.json other than `settings_set` and `settings_unset`, which
    do it themselves."""
    if vault is None:
        _SETTINGS_CACHE.clear()
        return
    here = vault.resolve()
    for key in [k for k in _SETTINGS_CACHE if k[0] == here]:
        del _SETTINGS_CACHE[key]


def vault_site(vault: Path) -> tuple[bool, bool, Path | None]:
    """(whether the vault file has a `publish:` block, whether the vault
    has a site, the site folder its `site_dir` names). `player_site.publish` is
    the switch: off is no site whatever `site_dir` says, and on with no
    folder is a site still to be set up. Asked of the plugin's own publish
    tool, which reads the file with the build's YAML parser. Raises
    `PublishToolUnavailable` when the tool cannot be asked or cannot
    parse the file."""
    answer = _LINES_BY_TOOL[PUBLISH_TOOL].ask(
        {"op": "site", "vault": str(vault.resolve())})
    publishes, on = answer.get("publishes"), answer.get("site")
    site = answer.get("siteDir")
    if (not isinstance(publishes, bool) or not isinstance(on, bool)
            or not (site is None or isinstance(site, str))):
        raise PublishToolUnavailable(
            "the publish tool's answer about the site is not understood")
    return publishes, on, Path(site) if site else None


def publish_rename_refs(vault: Path, old: str, new: str,
                        config: Path | None = None,
                        names: Iterable[str] = (),
                        tool: Path | None = None) -> dict[str, Any]:
    """What renaming the note `old` to `new` (vault-relative paths) changes
    in the files the publish tool owns, asked of the plugin's own tool:
    `{"files": {path: new text}, "pin": {"live_key": slug}, "companions":
    [{"from", "to"}], "owners": {spelling: path or null}}` (`owners`
    only for the `names` asked: where the site's link map sends each
    spelling), or
    `"detaches"` / `"refusal"` / `"unpublishes"` with a reason in place of an answer, `"published"` (the notes the site publishes, with `names`)
    (`pin` only for a page the site keeps live state for). `config`, the
    site's vault.config.json, is read by the tool when given; `tool` is
    the one to ask (the plugin's own when None). Writes
    nothing. Raises `PublishToolUnavailable` when it cannot be asked or
    its answer is not understood."""
    args = ["manifest", "rename", "--vault", str(vault.resolve()),
            "--from", old, "--to", new, "--json"]
    if config is not None:
        args += ["--config", str(config)]
    for name in names:
        args += ["--name", name]
    asked = _LINES_BY_TOOL[PUBLISH_TOOL] if tool is None else PublishLines(tool)
    out = asked.run_once(args)
    bad = PublishToolUnavailable("the publish tool's answer was not understood")
    try:
        answer = json.loads(out)
    except ValueError as e:
        raise bad from e
    if not isinstance(answer, dict):
        raise bad

    def text_or_none(v: Any) -> bool:
        return v is None or isinstance(v, str)

    files, pin = answer.get("files"), answer.get("pin")
    companions = answer.get("companions", [])
    if (not isinstance(files, dict)
            or not all(isinstance(k, str) and isinstance(v, str)
                       for k, v in files.items())
            or not (pin is None or (isinstance(pin, dict) and isinstance(
                pin.get("live_key"), str) and pin["live_key"]))
            or not isinstance(companions, list)
            or not all(isinstance(c, dict) and isinstance(c.get("from"), str)
                       and isinstance(c.get("to"), str)
                       for c in companions)
            or not (answer.get("owners") is None or (
                isinstance(answer["owners"], dict)
                and all(isinstance(k, str) and text_or_none(v)
                        for k, v in answer["owners"].items())))
            or not text_or_none(answer.get("detaches"))
            or not text_or_none(answer.get("unpublishes"))
            or not (answer.get("published") is None or (
                isinstance(answer["published"], list)
                and all(isinstance(x, str) for x in answer["published"])))
            or not text_or_none(answer.get("refusal"))):
        raise bad
    return answer


def publish_tool_problem() -> str | None:
    """Why the publish tool cannot be asked what publishes, or None when it
    can. A check that depends on the answer asks this first and says so,
    rather than guess."""
    try:
        PUBLISH_LINES.ask({"op": "sections", "text": "", "excludeSections": []})
    except PublishToolUnavailable as e:
        return str(e)
    return None


def withheld_by(lines: list[str], exclude_sections: Iterable[str]
                ) -> list[str | None]:
    """For each line, the excluded section that withholds it on the site,
    or None. The publish tool's own section walk."""
    excludes = [str(s) for s in exclude_sections]
    if not excludes or not lines:
        return [None] * len(lines)
    answer = PUBLISH_LINES.ask({"op": "sections", "text": "\n".join(lines),
                                "excludeSections": excludes})
    verdicts = answer.get("withheldBy")
    if not isinstance(verdicts, list) or len(verdicts) != len(lines):
        raise PublishToolUnavailable(
            "the publish tool's answer does not match the note's lines")
    return [v if isinstance(v, str) else None for v in verdicts]


def cut_lines(lines: list[str]) -> list[str | None]:
    """For each line, what the publish tool's strip chain leaves of it
    (gm-only and spoiler blocks, HTML and `%%` comments), or None when
    the chain removes the line. `PublishToolUnavailable` when it cannot
    be asked, or answers without the `cut` op (a tool older than the one
    that added it)."""
    if not lines:
        return []
    answer = PUBLISH_LINES.ask({"op": "cut", "text": "\n".join(lines)})
    cut = answer.get("cut")
    if (not isinstance(cut, list) or len(cut) != len(lines)
            or not all(c is None or isinstance(c, str) for c in cut)):
        raise PublishToolUnavailable(
            "the publish tool's answer does not match the note's lines")
    return cut


def stub_kept(lines: list[str], include: Iterable[Any]) -> list[bool]:
    """For each line, whether a `publish: stub` page with these
    `publish_include_sections` keeps it. The publish tool's own answer."""
    if not lines:
        return []
    answer = PUBLISH_LINES.ask({
        "op": "stub", "text": "\n".join(lines),
        "include": [s for s in include if isinstance(s, str)]})
    kept = answer.get("kept")
    if not isinstance(kept, list) or len(kept) != len(lines):
        raise PublishToolUnavailable(
            "the publish tool's answer does not match the note's lines")
    return [k is True for k in kept]


@dataclass
class LineState:
    """What the publish pipeline would make of one body line."""

    lineno: int
    line: str
    in_code: bool
    gm_depth: int
    spoiler_depth: int
    excluded_by: str | None
    heading: tuple[int, str] | None
    marker: str | None
    # The line opens, closes or sits inside a multi-line HTML comment
    # (`strip_comment_spans`, outside code). `published` does not read it:
    # the publish tool's own answers (`build_lines`) are the leak checks'.
    comment: bool = False

    @property
    def published(self) -> bool:
        return (self.gm_depth == 0 and self.spoiler_depth == 0
                and self.excluded_by is None and self.marker is None)

    @property
    def written(self) -> str:
        """The line as written in the note."""
        return self.line


@dataclass
class BuildLine:
    """One body line as the build reads it (`build_lines`): the publish
    tool's own strip chain and section filter, nothing modelled here."""

    lineno: int
    written: str  # the line as written, `\r` dropped as the build drops it
    line: str  # what the strip chain leaves of it; "" when it is cut
    cut: bool  # the strip chain removes the line
    excluded_by: str | None
    in_code: bool
    heading: tuple[int, str] | None

    @property
    def published(self) -> bool:
        return not self.cut and self.excluded_by is None


def build_lines(text: str, exclude_sections: Iterable[str] = (), *,
                note_type: str | None = None,
                pc_keep: list[str] | None = None,
                callouts: Any = False,
                story_moments: bool = True,
                ) -> tuple[list[BuildLine], list[str]]:
    """Every body line of a note as the build reads it, and the gm-only and
    spoiler markers its block strips find unbalanced, as `scan_body`'s
    problems are worded.

    The build splits at `\\n` alone (a form feed, `\\x85` or a lone `\\r`
    is inside a line) and drops `\\r`; `text` must be the file as written,
    not read with universal newlines. Which lines the strip chain cuts
    (gm-only and spoiler blocks, HTML and `%%` comments, dataview, the
    hidden callouts) and which an excluded section withholds is the
    publish tool's one `cut` answer, given the page's section rules: the
    exclude list, the note's `type:` (`note_type`), the PC keep-list while
    sheets are off (`pc_keep`), `player_site.hide.callouts`
    (`callouts`) and `player_site.story.moments` (`story_moments`: off,
    a wrap-up's Memorable Moments section is withheld). So a withheld heading inside a hidden block withholds
    the text after the block, as on the site (#447). A tool older than
    that answers without `withheldBy`: the section filter is then asked
    about the lines left. Headings and code fences are read from what is
    left. Raises `PublishToolUnavailable` when the tool cannot be asked,
    and `PublishToolTooOld` when it predates `cut`."""
    lines = text.split("\n")
    if len(lines) > 1 and lines[-1] == "":
        lines.pop()
    lines = [line.replace("\r", "") for line in lines]
    start = 0
    if lines and lines[0].lstrip("\ufeff").strip() == "---":
        start = next((i + 1 for i in range(1, len(lines))
                      if lines[i].strip() == "---"), 0)
    body = lines[start:]
    if not body:
        return [], []
    excludes = [str(s) for s in exclude_sections]
    request: dict[str, Any] = {
        "op": "cut", "text": "\n".join(body), "excludeSections": excludes,
        "type": note_type, "pcKeepSections": pc_keep,
        "excludeCallouts": callouts if isinstance(callouts, (bool, list))
        else False}
    if story_moments is False:
        request["storyMoments"] = False
    try:
        answer = PUBLISH_LINES.ask(request)
    except PublishToolUnavailable as e:
        if "unknown op" in str(e):
            raise PublishToolTooOld(CUT_SINCE) from e
        raise
    cut = answer.get("cut")
    unbalanced = answer.get("unbalanced")
    own = _LINES_BY_TOOL[PUBLISH_TOOL]
    if unbalanced is None and PUBLISH_LINES is not own:
        # A site's tool from before the faults were reported: where the
        # blocks run is still its answer; only the faults' lines are the
        # plugin's tool's.
        unbalanced = own.ask({"op": "cut", "text": request["text"]}).get(
            "unbalanced")
    by = answer.get("withheldBy")
    if by is not None and (
            not isinstance(by, list) or len(by) != len(body)
            or not all(v is None or isinstance(v, str) for v in by)):
        raise PublishToolUnavailable(
            "the publish tool's answer does not match the note's lines")
    if (not isinstance(cut, list) or len(cut) != len(body)
            or not all(c is None or isinstance(c, str) for c in cut)
            or not isinstance(unbalanced, list)
            or not all(isinstance(u, dict)
                       and isinstance(u.get("line"), int)
                       and 0 <= u["line"] < len(body)
                       and u.get("marker") in ("gm-only", "spoiler")
                       and isinstance(u.get("close"), bool)
                       for u in unbalanced)):
        raise PublishToolUnavailable(
            "the publish tool's answer does not match the note's lines")
    if by is not None:
        verdicts = iter([v for v, c in zip(by, cut) if c is not None])
    else:
        # A tool from before #447: the section filter asked about the
        # lines the strips left, in a second question.
        verdicts = iter(withheld_by([c for c in cut if c is not None],
                                    excludes))
    states: list[BuildLine] = []
    fence_delim: str | None = None
    items = ListState()
    for i, (written, kept) in enumerate(zip(body, cut)):
        lineno = start + i + 1
        if kept is None:
            states.append(BuildLine(lineno, written, "", True, None, False,
                                    None))
            continue
        fence_delim, is_fence_line = fence_step(kept, fence_delim, items=items)
        in_code = fence_delim is not None or is_fence_line
        hm = None if in_code else HEADING_RE.match(kept)
        states.append(BuildLine(
            lineno, written, kept, False, next(verdicts), in_code,
            (len(hm.group(1)), atx_title(hm.group(2))) if hm else None))
    problems = [f"line {start + u['line'] + 1}: <!-- /{u['marker']} --> "
                f"with no opener" for u in sorted(
                    (u for u in unbalanced if u["close"]),
                    key=lambda u: u["line"])]
    for _name, word in _MARKERS:
        problems += [f"line {start + u['line'] + 1}: <!-- {word} --> "
                     f"never closed" for u in unbalanced
                     if not u["close"] and u["marker"] == word]
    return states, problems


def scan_body(text: str,
              exclude_sections: Iterable[str] = ()) -> tuple[list[LineState],
                                                             list[str]]:
    """Classify every body line the way the publish pipeline would.

    Mirrors tools/publish/lib/processor.js `stripMarkedBlocks` for the
    `<!-- gm-only -->` / `<!-- spoiler -->` fences. Excluded sections are
    not modelled here: with an exclude list, the publish tool is asked
    which lines its section filter withholds (`withheld_by`), and
    `PublishToolUnavailable` is raised when it cannot be.

    The two behaviours worth restating, because both were bugs once:

    * Code fences are tracked by their *delimiter*, not a boolean, per
      CommonMark: a fence closes only on the same character, at least as
      long as the opener, with nothing but whitespace after it. A marker
      shown inside a fenced example is documentation, not a directive —
      this repo's own docs are full of them (#168's sibling defect).
    * Marker depth nests. An inner closer closes only the inner block;
      with a boolean it ended the outer one and published everything
      after it, silently, which is the worst possible failure of the one
      primitive whose whole job is hiding things (#168).

    The section filter is asked about the note with its marker lines and
    marker blocks blanked, so a `## GM Notes` written inside a
    `<!-- gm-only -->` block (the shape `wrapup --fix` writes) neither
    starts nor ends an exclusion here.

    Known divergences of the marker model, which can err either way — so
    the leak checks do not use it: the leak invariant in vault_check.py
    reads `publisher_lines` and gm-leak reads `build_lines`, the tool's
    own answers (#441, #447). What still calls this is writers and
    structure checks, which need to see inside the blocks:

    * The site puts a withheld heading from a hidden block back where the
      block ends (#447), so the text after a fenced `## GM Notes`, up to
      the next heading of its level or higher, is withheld there and
      called published here.
    * Only the two marker blocks are blanked before the tool is asked,
      not multi-line HTML comments. A `## GM Notes` commented out that
      way starts its exclusion here at the heading, and on the site where
      the comment ends.
    * A line that starts with a marker is a marker line here, whatever
      follows it: `<!-- /gm-only -->## Public` is no heading here, and is
      one on the site.
    * Lines are split by `str.splitlines`, at a form feed, `\\x85` and a
      lone `\\r` too; the build splits at `\\n` alone.

    Each state's `comment` says the line opens, closes or sits inside a
    multi-line HTML comment (`strip_comment_spans`); `%%` comments are not
    modelled.

    Returns (states, problems); problems are authoring defects — orphan
    closers and blocks left open at EOF.
    """
    excludes = [str(s) for s in exclude_sections]
    names = {word: name for name, word in _MARKERS}
    stacks: dict[str, list[tuple[bool, int]]] = {n: [] for n, _ in _MARKERS}
    depths = {name: 0 for name, _ in _MARKERS}
    open_lines: dict[str, list[int]] = {name: [] for name, _ in _MARKERS}
    words = dict(_MARKERS)

    states: list[LineState] = []
    problems: list[str] = []
    shadow: list[str] = []      # the note as `filterSections` is handed it
    fence_delim: str | None = None
    in_comment = False

    for lineno, line in iter_body_lines(text):
        # up to 3 leading spaces; 4+ would be an indented code block
        fence = FENCE_RE.match(line)
        is_fence_line = False
        if fence:
            delim, info = fence.group(1), fence.group(2)
            if fence_delim is None:
                # A backtick fence's info string may not contain a backtick.
                if delim[0] != "`" or "`" not in info:
                    fence_delim = delim
                    is_fence_line = True
            elif (delim[0] == fence_delim[0]
                  and len(delim) >= len(fence_delim)
                  and info.strip() == ""):
                fence_delim = None
                is_fence_line = True

        in_code = fence_delim is not None or is_fence_line
        marker: str | None = None
        heading: tuple[int, str] | None = None
        comment = in_comment
        if not in_code:
            _kept, in_comment = strip_comment_spans(line, in_comment)
            comment = comment or in_comment

        if not in_code:
            # Markers count wherever they sit on the line (inline, inside an
            # HTML wrapper, several per line), exactly as stripMarkedBlocks
            # does. `marker` is only set for a line that STARTS with one — the
            # own-line shape the wrap-up structure fixes reason about.
            found = [(pos, names[word], is_close)
                     for pos, word, is_close in markers_in(line)]
            for idx, (pos, name, is_close) in enumerate(found):
                inline = line[:pos].strip() != ""
                if idx == 0 and not inline:
                    marker = f"{'close' if is_close else 'open'}-{name}"
                stack = stacks[name]
                if not is_close:
                    stack.append((inline, lineno))
                    depths[name] += 1
                    open_lines[name].append(lineno)
                elif not stack:
                    # A closer with nothing open. Don't let it drive depth
                    # negative — that would make a LATER opener fail to
                    # strip. Record it instead.
                    problems.append(
                        f"line {lineno}: <!-- /{words[name]} --> "
                        f"with no opener")
                else:
                    top_inline, top_line = stack[-1]
                    if not inline or top_inline or top_line == lineno:
                        stack.pop()
                        depths[name] -= 1
                        open_lines[name].pop()

            if marker is None:
                hm = HEADING_RE.match(line)
                if hm:
                    heading = (len(hm.group(1)), atx_title(hm.group(2)))

        # Headings drive exclusion only at marker depth zero: the pipeline
        # strips marker blocks before `filterSections` runs.
        visible = (marker is None and depths["gm"] == 0
                   and depths["spoiler"] == 0)
        shadow.append(line if visible else "")

        states.append(LineState(
            lineno=lineno,
            line=line,
            in_code=in_code,
            gm_depth=depths["gm"],
            spoiler_depth=depths["spoiler"],
            excluded_by=None,
            heading=heading,
            marker=marker,
            comment=comment,
        ))

    if excludes:
        for state, title in zip(states, withheld_by(shadow, excludes)):
            state.excluded_by = title

    for name, word in _MARKERS:
        for lineno in open_lines[name]:
            problems.append(f"line {lineno}: <!-- {word} --> never closed")
    return states, problems


@dataclass(frozen=True)
class LinkLine:
    """One line of a note, as everything that reads or rewrites its links
    must see it."""

    lineno: int
    line: str  # with its line ending
    in_code: bool  # in a code fence: nothing on it is a link
    in_frontmatter: bool
    # Inline code spans, where a link is quoted, not made. In frontmatter a
    # backtick is YAML, not code, so the only span there is a YAML comment.
    spans: list[tuple[int, int]]


# A line that opens a block scalar (`key: |`, `- >-`, `key: |2`): the
# indented lines after it are its text, where `#` is no comment.
_YAML_BLOCK_SCALAR = re.compile(r"(?:^|[:-])\s+[|>][1-9+-]{0,2}$")


def _yaml_line_comment(line: str, quote: str) -> tuple[int | None, str]:
    """Where a YAML comment starts on one line (None when it has none) and
    the quote still open at its end, given the quote open at its start: a
    `#` at the start or after whitespace, outside quotes. `\\` in double
    quotes escapes the next character."""
    i = 0
    while i < len(line):
        ch = line[i]
        if quote:
            if ch == "\\" and quote == '"':
                i += 1
            elif ch == quote:
                quote = ""
        elif ch in "\"'" and (i == 0 or not line[i - 1].isalnum()):
            quote = ch
        elif ch == "#" and (i == 0 or line[i - 1].isspace()):
            return i, quote
        i += 1
    return None, quote


def yaml_comment_spans(lines: Sequence[str]) -> list[list[tuple[int, int]]]:
    """Each frontmatter line's YAML comment span, from its `#` to the line's
    end. The build never renders it, so a `[[link]]` in it is an example,
    not a link. A block scalar's lines and the inside of a quoted value that
    runs over lines have none."""
    out: list[list[tuple[int, int]]] = []
    quote = ""
    block: int | None = None
    for line in lines:
        text = line.rstrip("\r\n")
        indent = len(text) - len(text.lstrip(" "))
        if block is not None and (not text.strip() or indent > block):
            out.append([])
            continue
        block = None
        opened = quote
        at, quote = _yaml_line_comment(text, quote)
        out.append([] if at is None else [(at, len(line))])
        code = text[:at].rstrip() if at is not None else text.rstrip()
        if not opened and not quote and _YAML_BLOCK_SCALAR.search(code):
            block = indent
    return out


def link_lines(text: str) -> Iterator[LinkLine]:
    """Every line of a note, in order, classified for link work. The one
    definition of which lines hold live links: `graph_check.py` reads them,
    `relink.py` and `links.py` rewrite them, and the three must agree or a
    link one reports is a link another skips.

    Frontmatter is everything before `scan_body`'s first body line; a note
    that is only frontmatter has no body line at all."""
    lines = text.splitlines(keepends=True)
    states, _ = scan_body(text)
    code = {s.lineno for s in states if s.in_code}
    body_start = states[0].lineno if states else len(lines) + 1
    fm_spans = yaml_comment_spans(lines[:body_start - 1])
    for lineno, line in enumerate(lines, 1):
        in_fm = lineno < body_start
        yield LinkLine(lineno, line, lineno in code, in_fm,
                       fm_spans[lineno - 1] if in_fm
                       else inline_code_spans(line))


# The one definition of an UNVERIFIED marker: `<!-- UNVERIFIED: claim -->`,
# tagged with the session that wrote it as `<!-- UNVERIFIED (S12): claim -->`,
# or `(Ch4 S12)` where session numbers restart each chapter. Untagged
# markers predate tags. The publish tool strips every HTML comment, so it
# needs no parser of its own.
UNVERIFIED_RE = re.compile(
    r"<!--\s*UNVERIFIED\b(?:\s*\(\s*(?:Ch\s*(\d+(?:\.\d+)?)\s+)?S\s*(\d+)\s*\))?(.*?)-->",
    re.I | re.S)


@dataclass(frozen=True)
class Unverified:
    line: int
    chapter: str | None
    session: int | None  # None: untagged
    text: str

    @property
    def tag(self) -> str:
        if self.session is None:
            return ""
        return (f"Ch{self.chapter} " if self.chapter else "") + f"S{self.session}"

    def from_session(self, number: int, chapter: str | None) -> bool | None:
        """Whether the session numbered `number` (in `chapter`, when known)
        wrote this marker; None for an untagged one. A chapter on only one
        side is judged by number alone."""
        if self.session is None:
            return None
        if self.session != number:
            return False
        return same_chapter(chapter, self.chapter)


def same_chapter(a: str | None, b: str | None) -> bool:
    """Whether two chapter numbers name one chapter, compared as numbers
    ("01" is "1"). A chapter missing on either side matches any."""
    return a is None or b is None or float(a) == float(b)


def _blank_spans(line: str, spans: list[tuple[int, int]]) -> str:
    """The line with each character inside a span turned to a space."""
    return "".join(" " if inside_spans(i, spans) and c != "\n" else c
                   for i, c in enumerate(line))


def unverified_markers(text: str) -> list[Unverified]:
    """Each UNVERIFIED marker outside code, inline code and frontmatter (any
    case; one may span lines)."""
    body = "".join("\n" if ll.in_code or ll.in_frontmatter
                   else _blank_spans(ll.line, ll.spans)
                   for ll in link_lines(text))
    return [Unverified(body.count("\n", 0, m.start()) + 1, m.group(1),
                       int(m.group(2)) if m.group(2) else None,
                       " ".join(m.group(3).strip(" :").split()))
            for m in UNVERIFIED_RE.finditer(body)]


def live_wikilinks(line: str,
                   spans: list[tuple[int, int]]) -> Iterator[re.Match[str]]:
    """The wikilinks on a line that are links: not inside an inline code
    span."""
    for m in LINK_RE.finditer(line):
        if not inside_spans(m.start(), spans):
            yield m


def sub_wikilinks(line: str, spans: list[tuple[int, int]],
                  replace: Callable[[re.Match[str]], str]) -> str:
    """The line with each live wikilink replaced by `replace(match)`; a
    link inside an inline code span is left as written."""
    return LINK_RE.sub(
        lambda m: m.group(0) if inside_spans(m.start(), spans) else replace(m),
        line)


# --------------------------------------------------------------------------
# The publisher's body pipeline
# --------------------------------------------------------------------------


def body_text(text: str) -> str:
    """The body as gray-matter hands it to the publisher: frontmatter
    removed, `\\r` dropped (playerSafeMarkdown does the same)."""
    return body_and_offset(text)[1]


def body_and_offset(text: str) -> tuple[int, str]:
    """(how many lines of `text` come before the body, the body as
    `body_text` gives it), for a caller that maps body lines back."""
    norm = text.replace("\r\n", "\n").replace("\r", "")
    lines = norm.split("\n")
    if lines and lines[0].lstrip("\ufeff").strip() == "---":
        for i in range(1, len(lines)):
            if lines[i].strip() == "---":
                return i + 1, "\n".join(lines[i + 1:])
    return 0, norm


def strip_comment_spans(line: str, in_comment: bool) -> tuple[str, bool]:
    """One line with its HTML comment spans removed, as `stripHtmlComments`
    leaves it: (kept text, whether a comment is still open at line end).
    For a check that needs line numbers and reads comments as the
    publisher does. HTML comments only: `%%` comments are the publish tool's
    to read (`cut_lines`); this is for a vault with no site to ask."""
    kept, i = "", 0
    while i < len(line):
        if in_comment:
            end = line.find("-->", i)
            if end == -1:
                break
            in_comment, i = False, end + 3
        else:
            start = line.find("<!--", i)
            if start == -1:
                kept += line[i:]
                break
            kept += line[i:start]
            in_comment, i = True, start + 4
    return kept, in_comment


def publisher_lines(text: str, excludes: Iterable[str],
                    fm: dict[str, Any] | None = None) -> list[str]:
    """The body lines the player site renders for this file.

    The publish tool's own answer (`gm-publish lines`, op `published`):
    the page's `publish:` gate, then `playerSafeMarkdown` under the
    exclude list. Callout stripping is left out: it is a config option
    that only ever removes more. Raises `PublishToolUnavailable` when the
    tool cannot be asked."""
    mode = publish_mode(fm)
    if mode == "none":
        return []
    raw = (fm or {}).get("publish_include_sections")
    answer = PUBLISH_LINES.ask({
        "op": "published", "text": body_text(text),
        "excludeSections": [str(s) for s in excludes], "publish": mode,
        "include": [s for s in raw if isinstance(s, str)]
        if isinstance(raw, list) else []})
    published = answer.get("text")
    if not isinstance(published, str):
        raise PublishToolUnavailable(
            "the publish tool's answer has no text")
    return published.split("\n")


# --------------------------------------------------------------------------
# Publish gating
# --------------------------------------------------------------------------

WITHHELD_KEY_RE = re.compile(r"""^["']?withheld["']?[ \t]*:""", re.M)


def note_withheld(text: str) -> tuple[bool, list[str]]:
    """Whether a note's own name is a secret (`withheld: true`, #291), and
    the names its title, aliases and gm_aliases give it. Asked of the
    publish tool, which reads the frontmatter with the build's YAML reader
    and the flag with the build's rule (`isWithheld`), so a number YAML
    makes 1 (`0x1`, `1e0`) reads the same on both sides (#352). A note
    with no `withheld` key is not asked about. Raises
    `PublishToolUnavailable` when the tool cannot be asked or cannot read
    the note's frontmatter."""
    if not WITHHELD_KEY_RE.search(raw_frontmatter(text)):
        return False, []
    answer = PUBLISH_LINES.ask({"op": "withheld", "text": text})
    withheld, names = answer.get("withheld"), answer.get("names")
    if not isinstance(withheld, bool) or not (
            isinstance(names, list) and all(isinstance(n, str) for n in names)):
        raise PublishToolUnavailable(
            "the publish tool's answer about withheld is not understood")
    return withheld, names


def reader_frontmatter(text: str) -> dict[str, Any] | str:
    """A whole note's frontmatter as the build and the run sheet's Stage
    read it (their YAML reader: a duplicate key is refused), as JSON data;
    or, when that reader refuses it, why. Asked of the publish tool, so
    there is no second YAML reader here to drift. Raises
    `PublishToolUnavailable` when the tool cannot be asked."""
    answer = PUBLISH_LINES.ask({"op": "frontmatter", "text": text})
    if answer.get("ok") is True and isinstance(answer.get("data"), dict):
        data: dict[str, Any] = answer["data"]
        return data
    why = answer.get("why")
    if answer.get("ok") is False and isinstance(why, str):
        return why
    raise PublishToolUnavailable(
        "the publish tool's answer about the frontmatter is not understood")


# The two explicit opt-outs processor.js honours, and nothing else.
PUBLISH_NONE_VALUES = ("false", "none")


def publish_mode(fm: dict[str, Any] | None) -> Literal["all", "stub", "none"]:
    """Whether one file publishes whole, as a stub, or not at all.

    Mirrors tools/publish/lib/processor.js `publishMode`, which build.js
    consults twice: a `none` page is dropped before the link map is even
    built, and a `stub` page's body is reduced to the sections named by
    `publish_include_sections` (via `keepOnlySections`) before anything
    downstream reads it. A leak check that ignores this reports content
    that never reaches a reader.

    Absent, `true`, or anything unrecognised means "all", exactly as
    there. A value that says no is read in any capitals and trimmed
    (`False`, `None`; this module's frontmatter reader hands back strings
    where a real YAML parser gives a boolean), and a list is read item
    by item with the no winning, as there.
    tools/publish/test/fixtures/publish-mode-vectors.json pins both.
    """
    raw = (fm or {}).get("publish")
    items = _flat_list(raw) if isinstance(raw, list) else [raw]
    items = [i.strip().lower() if isinstance(i, str) else i for i in items]
    if any(i is False or (isinstance(i, str) and i in PUBLISH_NONE_VALUES)
           for i in items):
        return "none"
    if "stub" in [i for i in items if isinstance(i, str)]:
        return "stub"
    return "all"


def _flat_list(value: list[Any]) -> list[Any]:
    """`value` with every list inside it opened out, as JavaScript's
    `flat(Infinity)`."""
    out: list[Any] = []
    for item in value:
        out.extend(_flat_list(item) if isinstance(item, list) else [item])
    return out


# --------------------------------------------------------------------------
# Vault queries
# --------------------------------------------------------------------------

def out_of_play(vault: Path) -> frozenset[str]:
    """The statuses that take a character out of play
    (`vault.statuses.out_of_play`), each word trimmed and lower-cased as the
    publish tool does. Compare a note's status the same way:
    `str(status).strip().lower() in out_of_play(vault)`."""
    words = setting_or_builtin(vault, "vault.statuses.out_of_play")
    return frozenset(str(w).strip().lower() for w in words)


def is_out_of_play(fm: dict[str, Any], words: frozenset[str]) -> bool:
    """Whether a note's `status:` is one of `words` (from `out_of_play`).
    A one-item list (Obsidian's list property) is read as its item; any
    other list is no status. The build's `isOutOfPlay` reads it the same."""
    status = fm.get("status", "")
    if isinstance(status, list):
        status = status[0] if len(status) == 1 else ""
    return str(status).strip().lower() in words


def is_active_pc(rel: str, fm: dict[str, Any], gone: frozenset[str]) -> bool:
    """Is the note at `rel` a playable PC sheet? `type: pc`, not a
    `*_Story.md` companion (same type, but narrative history rather than a
    sheet), not under an unchecked folder (an archived copy plays nobody),
    not a `_Template_*` file, and status not on the out-of-play list `gone`.
    The one rule every active-PC list uses (`pc-body` checks sheets of any
    status, so it spells the file rules out and leaves status alone)."""
    return (fm.get("type") == "pc"
            and not rel.endswith("_Story.md")
            and not is_unchecked_source(rel)
            and not Path(rel).name.startswith("_Template_")
            and not is_out_of_play(fm, gone))


def active_pcs(vault: Path) -> list[tuple[str, dict[str, Any]]]:
    """(rel, frontmatter) for every playable PC sheet (see `is_active_pc`)."""
    gone = out_of_play(vault)
    out: list[tuple[str, dict[str, Any]]] = []
    for rel, text in vault_files(vault):
        fm = extract_frontmatter(text) or {}
        if is_active_pc(rel, fm, gone):
            out.append((rel, fm))
    return out


def active_pc_names(vault: Path) -> set[str]:
    """Names of the active PCs (`is_active_pc`). Name set = filename stem,
    each capitalised stem token (len >= 3), and each alias — for whole-word
    matching of both 'Katherine Winslow' and 'Katherine'."""
    names: set[str] = set()
    for rel, fm in active_pcs(vault):
        stem = Path(rel).stem.replace("_", " ").strip()
        if stem:
            names.add(stem)
            for tok in stem.split():
                if len(tok) >= 3 and tok[:1].isupper():
                    names.add(tok)
        names.update(link_aliases(fm))
    return names


# --------------------------------------------------------------------------
# Plugin version
# --------------------------------------------------------------------------


def parse_version(text: str) -> tuple[int, ...]:
    """"1.8.15" -> (1, 8, 15), so 1.8.9 sorts below 1.8.15.

    Anything after a `-` or `+` (pre-release, build metadata) is dropped,
    and parsing stops at the first non-numeric component.
    """
    core = re.split(r"[-+]", str(text).strip(), maxsplit=1)[0]
    parts: list[int] = []
    for piece in core.split("."):
        if not re.fullmatch(r"\d+", piece):
            break
        parts.append(int(piece))
    return tuple(parts)


_WARNED: set[str] = set()


def _warn_once(message: str) -> None:
    """Print a version warning once per command, however often it is asked."""
    if message not in _WARNED:
        _WARNED.add(message)
        print(message, file=sys.stderr)


def plugin_version() -> tuple[str, str] | None:
    """(version, source) for the installed skills, or None.

    `shared/VERSION` is committed and authoritative on every install. Any
    manifest beside the install (`MANIFESTS`) is checked against it and a
    disagreement only warns; a manifest is used only when the stamp is
    missing or empty, which is a broken install, so that warns too.
    """
    stamp = LAYOUT.shared / "VERSION"
    current = ""
    try:
        current = stamp.read_text(encoding="utf-8").strip()
    except FileNotFoundError:
        pass
    except OSError as e:
        print(f"warning: unreadable {stamp.as_posix()}: {e}", file=sys.stderr)
    root = LAYOUT.root
    found: list[tuple[str, str]] = []
    for rel in MANIFESTS:
        if root is None:
            break
        manifest = root / rel
        try:
            version = json.loads(manifest.read_text(encoding="utf-8"))["version"]
        except FileNotFoundError:
            continue
        except (OSError, ValueError, KeyError, TypeError) as e:
            print(f"warning: unusable {manifest.as_posix()} "
                  f"({e.__class__.__name__}: {e})", file=sys.stderr)
            continue
        if version:
            found.append((str(version), rel.as_posix()))
    if current:
        for version, source in found:
            if version != current:
                _warn_once(f"warning: {source} says {version}, shared/VERSION "
                           f"says {current}; using shared/VERSION")
        return current, "shared/VERSION"
    if found:
        _warn_once(f"warning: shared/VERSION is missing or empty; using "
                   f"{found[0][1]}")
        return found[0]
    return None


def utf8_output() -> None:
    """Make stdout and stderr write UTF-8 and never raise on a character."""
    for stream in (sys.stdout, sys.stderr):
        reconfigure = getattr(stream, "reconfigure", None)
        if reconfigure is not None:
            reconfigure(encoding="utf-8", errors="replace")
