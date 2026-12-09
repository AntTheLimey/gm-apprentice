#!/usr/bin/env python3
"""reveal_scan.py: what is still hidden in the notes a session touched.

    reveal_scan.py VAULT SESSION_INDEX [--also PATH ...]

Reads only; writes nothing. SESSION_INDEX is the session index's path
(vault-relative, with or without `.md`) or its file name. The notes that
count as "touched" are those the session's Play Notes, Wrap-Up and recap
(when it has a separate one) link to, plus each `--also` path (vault-
relative: the notes a wrap-up wrote that none of those link); the Plan
never counts, since it holds what was meant to happen, not what was
played. From the Table Log only the sections that record what the players
got are read (`TABLE_LOG_READ`); its missed and unreached points, what
changed, the log and the vitals table echo the Plan or name foes, so they
never count. Scenes, Plans, session notes, chapters and other structural notes
are never listed. An `--also` path that names no note gets a `# warning:`.

Each listed note is one tab-separated row:

    path <TAB> published|unpublished [withheld] [prop] <TAB> hidden parts

The hidden parts, joined by `; `: each section title the site withholds
(as the publish tool names them, e.g. `GM Notes`), `gm-only xN` for N
`<!-- gm-only -->` blocks, `spoiler: <first words>` per spoiler block, and
`gm_aliases: a, b`, and for a disguised NPC `unmasked_name: <name>` and
`unmasked_portrait: <picture>` (a link read as what it names; a true name
that names no one says so). `prop` marks a note the publish tool says is a prop.
A note the play records show the party met (`ENCOUNTER_LOG`, or linked from
the recap) carries `encountered` after the publish state; when it also says
`publish: false` from prep, a hidden part says so and that `reveal --publish`
clears it (#1005). A published note with nothing hidden is left out. An
unpublished note is always listed.

Publish state comes from the publish tool (`manifest list`, `explain
--all`). With no publish list, the output is one line and the exit is 0;
when the tool cannot be asked, that one line gives the reason instead.
A `withheld` the tool could not read shows as `withheld unknown`, and
section titles and `prop` marks `explain` could not give are left out;
either way a `# warning:` line says why.

Exit: 0 scanned; 2 no such session index.
"""

from __future__ import annotations

import argparse
import re
import sys
import unicodedata
from dataclasses import dataclass, field
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from reconcile_scan import (Note, _documents, _index, _linked, _resolve,  # noqa: E402
                            open_spoilers)
from vault_check import ask_publish_tool  # noqa: E402
from vaultlib import (WRAP_UP_TYPES, PublishToolUnavailable, link_lines,  # noqa: E402
                      link_value, live_wikilinks, markers_in, normalize_file_arg,
                      note_withheld, publish_mode, unmasked_names, value_blank,
                      vault_files)

NEVER_CANDIDATES = frozenset({
    "session", "plan", "session-plan", "scene", "play-notes",
    "session-play-notes", "session-export", "session-table-log", "wrap-up", "chapter",
    "meta",
    *WRAP_UP_TYPES,
})
FALLBACK_TYPES = {
    "play_notes": {"session-play-notes", "play-notes"},
    "export": {"session-export"},
    "table_log": {"session-table-log"},
    "wrap_up": {*WRAP_UP_TYPES, "wrap-up"},
}
# (documents key, label) in print order. `recap` is read when the index has it.
SOURCE_KEYS = (("play_notes", "Play Notes"), ("export", "Export"), ("wrap_up", "Wrap-Up"),
               ("recap", "Recap"), ("table_log", "Table Log"))
# The Table Log's `##` sections whose links count as touched (any case):
# what the players have. The rest of §3c's sections never count. "Where
# everyone ended" is the heading older Table Logs hold for the first.
TABLE_LOG_READ = ("Last placed at the table", "Where everyone ended",
                  "Points landed", "Improvised beats",
                  "Places the party went", "Unmasked this session",
                  "Handouts handed over", "Loot")
_READ_KEYS = frozenset(unicodedata.normalize("NFC", t).casefold() for t in TABLE_LOG_READ)
# What the play records show the party met (#1005): the Table Log's places,
# improvised beats and unmaskings, and whatever the session's recap links (the
# Wrap-Up's Narrative Recap section, or the separate Recap note whole). A note
# met in play is no longer hidden prep, whatever `publish:` it was given then.
ENCOUNTER_LOG = ("Places the party went", "Improvised beats", "Unmasked this session")
_ENCOUNTER_KEYS = frozenset(unicodedata.normalize("NFC", t).casefold() for t in ENCOUNTER_LOG)
_RECAP_KEYS = frozenset({"narrative recap", "recap"})
# A Table Log's `Log` line the Stage writes when a person went up on the players' screen: `- 19:04 Shown: [[Vex]]`.
# The players saw them, so the person was met; but the line is no row of its own: the GM confirms it in wrap-up.
_SHOWN_RE = re.compile(r"^\s*(?:[-*+]\s+)?(?:\d{1,2}:\d{2}\s+)?Shown:", re.IGNORECASE)
PINNED_HIDDEN = "pinned hidden (keep_hidden: true: the GM's own mark; not proposed)"
PUBLISH_FALSE_MET = "publish: false (the play records show the party met it: reveal --publish clears it)"
_HEADING_RE = re.compile(r"^ {0,3}(#{1,6})\s+(.*?)\s*#*\s*$")


@dataclass
class Row:
    path: str
    published: bool
    withheld: bool | None  # None: the tool could not say
    hidden: list[str] = field(default_factory=list)
    prop: bool = False
    encountered: bool = False


@dataclass
class ScanResult:
    listed: bool = True
    why: str | None = None
    title: str = ""
    sources: list[str] = field(default_factory=list)
    rows: list[Row] = field(default_factory=list)
    warnings: list[str] = field(default_factory=list)


def _note_at(notes: list[Note], arg: str) -> Note | None:
    rel = unicodedata.normalize("NFC", normalize_file_arg(arg))
    wanted = {rel, rel + ".md"}
    return next((n for n in notes
                 if unicodedata.normalize("NFC", n.rel) in wanted), None)


def _session_note(notes: list[Note], arg: str) -> Note:
    found = _note_at(notes, arg)
    if found is not None:
        return found
    rel = normalize_file_arg(arg)
    stems = [n for n in notes if Path(n.rel).stem == Path(rel).stem and n.type == "session"]
    if len(stems) > 1:
        raise LookupError(f"{rel} matches several session indexes, give the path: "
                          + ", ".join(n.rel for n in stems))
    if stems:
        return stems[0]
    raise LookupError(f"no session index at {rel}")


def _sources(index: Note, notes: list[Note],
             by_name: dict[str, list[Note]]) -> list[tuple[str, Note]]:
    found: list[tuple[str, Note]] = []
    for key, label in SOURCE_KEYS:
        doc = _documents(index, key, by_name)
        if doc is None and key in FALLBACK_TYPES:
            # Not linked from the index: the one note of that type beside
            # it, unless its `session:` names another session.
            here = [n for n in notes if n.type in FALLBACK_TYPES[key]
                    and Path(n.rel).parent == Path(index.rel).parent
                    and _linked(n, n.fm.get("session"), by_name) in (None, index)]
            doc = here[0] if len(here) == 1 else None
        if doc is not None:
            found.append((label, doc))
    return found


def _hidden_parts(note: Note, stripped: list[str]) -> list[str]:
    hidden = list(stripped)
    gm_blocks = 0
    for ll in link_lines(note.text):
        if ll.in_code or ll.in_frontmatter:
            continue
        gm_blocks += sum(1 for _, word, closer in markers_in(ll.line)
                         if word == "gm-only" and not closer)
    if gm_blocks:
        hidden.append(f"gm-only x{gm_blocks}")
    hidden.extend(f"spoiler: {words}" for _, words in open_spoilers(note.text))
    aliases = note.fm.get("gm_aliases")
    if isinstance(aliases, str):
        aliases = [aliases]
    if isinstance(aliases, list):
        names = [str(a).strip().strip("\"'") for a in aliases]
        names = [n for n in names if n]
        if names:
            hidden.append("gm_aliases: " + ", ".join(names))
    # A disguised NPC: its true name and face, which `reveal --unmask` makes its own.
    # A link is read as what it names, as reveal and the publish tool read it; a
    # true name that is there but names no one is said, never dropped.
    value = note.fm.get("unmasked_name")
    if not value_blank(value):
        names = unmasked_names(value)
        hidden.append("unmasked_name: " + (", ".join(names) if names else
                                           f"{_shown(value) or '(empty)'} (names no one: write the true name)"))
    value = note.fm.get("unmasked_portrait")
    if not value_blank(value):
        faces = [link_value(v) for v in _strings(value)]
        hidden.append("unmasked_portrait: " + (", ".join(f for f in faces if f) or _shown(value)))
    return hidden


def _strings(value: object) -> list[str]:
    out: list[str] = []
    for v in value if isinstance(value, list) else [value]:
        out.extend(_strings(v) if isinstance(v, list) else [v] if isinstance(v, str) else [])
    return out


def _shown(value: object) -> str:
    """A value as the other hidden parts print one: its words, a list's
    joined by `, `."""
    words = [v.strip() for v in _strings(value) if v.strip()]
    return ", ".join(words) if words or isinstance(value, (str, list)) else str(value)


def _stripped_by_path(vault: Path) -> tuple[dict[str, list[str]], set[str], str | None]:
    """Per file, the section titles the site withholds; the files that are
    props; and why they could not be had. A failed `explain` leaves both
    out; it never fails the scan. No answer and no reason means no site to
    build, so nothing to say."""
    answer = ask_publish_tool(vault, ["explain", "--all"])
    if answer.data is None:
        return {}, set(), answer.why
    out: dict[str, list[str]] = {}
    props: set[str] = set()
    try:
        for page in answer.data["pages"]:
            path = unicodedata.normalize("NFC", str(page["path"]))
            titles = [str(t) for t in page.get("strippedSections") or []]
            if titles:
                out[path] = titles
            if page.get("prop") is True:
                props.add(path)
    except (KeyError, TypeError, AttributeError):
        return {}, set(), "the publish tool's explain answer is not understood"
    return out, props, None


def _comment_spans(line: str, closer: str | None) -> tuple[list[tuple[int, int]], str | None]:
    """The stretches of `line` inside an HTML `<!-- -->` or Obsidian `%% %%`
    comment, and the closer still waited for at the line's end (a comment
    that runs over several lines)."""
    spans: list[tuple[int, int]] = []
    at = 0
    while at < len(line):
        if closer is None:
            opens = [(line.find(o, at), o, c) for o, c in (("<!--", "-->"), ("%%", "%%"))
                     if line.find(o, at) >= 0]
            if not opens:
                break
            start, opener, closer = min(opens)
            at = start + len(opener)
            spans.append((start, len(line)))
            hit = line.find(closer, at)
            if hit < 0:
                return spans, closer
            spans[-1] = (start, hit + len(closer))
            at, closer = hit + len(closer), None
        else:
            hit = line.find(closer, at)
            if hit < 0:
                return [(0, len(line))], closer
            spans.append((0, hit + len(closer)))
            at, closer = hit + len(closer), None
    return spans, None


def _walk(notes: list[Note], index: Note, sources: list[tuple[str, Note]],
          by_name: dict[str, list[Note]], also: tuple[str, ...] | list[str],
          warnings: list[str]) -> tuple[list[Note], set[str]]:
    """The notes the session touched, and the paths of those its play records
    show the party met (`ENCOUNTER_LOG`, the recap)."""
    candidates: list[Note] = []
    seen: set[str] = set()
    met: set[str] = set()

    def add(note: Note | None, encountered: bool = False) -> None:
        if note is None or note.type in NEVER_CANDIDATES or note is index:
            return
        if encountered:
            met.add(note.rel)
        if note.rel not in seen:
            seen.add(note.rel)
            candidates.append(note)

    for label, doc in sources:
        # The Table Log: links only under a TABLE_LOG_READ section.
        reading = label != "Table Log"
        meeting = label == "Recap"
        shown_log = False                    # inside a Table Log's `Log` section
        open_comment: str | None = None      # the closer of a comment left open by an earlier line
        for ll in link_lines(doc.text):
            if ll.in_code:
                continue
            heading = None if ll.in_frontmatter or open_comment else _HEADING_RE.match(
                ll.line.rstrip("\r\n"))
            if heading and len(heading.group(1)) <= 2:
                key = unicodedata.normalize("NFC", heading.group(2)).casefold()
                if label == "Table Log":
                    reading = key in _READ_KEYS
                    meeting = key in _ENCOUNTER_KEYS
                    shown_log = key == "log"
                elif label == "Wrap-Up":
                    meeting = key in _RECAP_KEYS
            skip: list[tuple[int, int]] = []
            if not ll.in_frontmatter:
                skip, open_comment = _comment_spans(ll.line, open_comment)
            if shown_log and not ll.in_frontmatter and (sm := _SHOWN_RE.match(ll.line)):
                for m in live_wikilinks(ll.line, [*ll.spans, *skip, (0, sm.end())]):
                    shown = _resolve(m.group(1), by_name, doc.rel)
                    if shown is not None and shown.type not in NEVER_CANDIDATES and shown is not index:
                        met.add(shown.rel)
                continue
            if not reading:
                continue
            for m in live_wikilinks(ll.line, [*ll.spans, *skip]):
                add(_resolve(m.group(1), by_name, doc.rel),
                    meeting and not ll.in_frontmatter)
    # Campaign Log rows that link this session: the note that owns the log was
    # met, and so was whatever else the row links. Links inside a comment on
    # the row are not links.
    for holder in notes:
        if holder is index:
            continue
        in_log = False
        comment: str | None = None      # the closer of a comment left open by an earlier line
        for ll in link_lines(holder.text):
            if ll.in_code or ll.in_frontmatter:
                continue
            heading = _HEADING_RE.match(ll.line.rstrip("\r\n"))
            if comment is None and heading and len(heading.group(1)) <= 2:
                in_log = unicodedata.normalize("NFC", heading.group(2)).casefold() == "campaign log"
                continue
            spans, comment = _comment_spans(ll.line, comment)
            if not in_log:
                continue
            linked = [_resolve(m.group(1), by_name, holder.rel)
                      for m in live_wikilinks(ll.line, [*ll.spans, *spans])]
            if any(n is index for n in linked):
                for n in [holder, *linked]:
                    add(n, True)
    for arg in also:
        found = _note_at(notes, arg)
        if found is None:
            warnings.append(f"--also {normalize_file_arg(arg)}: no such note")
        add(found)
    return candidates, met


def keeps_hidden(fm: dict[str, object] | None) -> bool:
    """The GM pinned the note hidden on purpose (`keep_hidden: true`), as
    against a `publish: false` that prep set by default (#1005)."""
    raw = (fm or {}).get("keep_hidden")
    return isinstance(raw, str) and raw.strip().strip("\"'").lower() in ("true", "yes", "on")


def encountered(vault: Path, session: str) -> set[str]:
    """The vault paths (NFC) of the notes the session's play records show the
    party met; empty when the session index cannot be found. Reads only, and
    never asks the publish tool."""
    notes = [Note(rel, text) for rel, text in vault_files(vault)]
    try:
        index = _session_note(notes, session)
    except LookupError:
        return set()
    by_name = _index(notes)
    _, met = _walk(notes, index, _sources(index, notes, by_name), by_name, (), [])
    pinned = {n.rel for n in notes if keeps_hidden(n.fm)}
    return {unicodedata.normalize("NFC", rel) for rel in met - pinned}


def scan(vault: Path, session: str, also: tuple[str, ...] | list[str] = ()) -> ScanResult:
    result = ScanResult()
    listing = ask_publish_tool(vault, ["manifest", "list"], site_optional=True)
    data = listing.data
    if not isinstance(data, dict) or not data.get("listed"):
        # A dict saying "not listed", or no answer and no reason (no site),
        # is no publish list; no answer with a reason is a failed tool.
        result.listed = False
        result.why = None if isinstance(data, dict) else listing.why
        return result
    publishing = {unicodedata.normalize("NFC", str(p)) for p in data.get("publishing") or []}

    notes = [Note(rel, text) for rel, text in vault_files(vault)]
    index = _session_note(notes, session)
    result.title = Path(index.rel).stem

    by_name = _index(notes)
    sources = _sources(index, notes, by_name)
    result.sources = [label for label, _ in sources]
    candidates, met = _walk(notes, index, sources, by_name, also, result.warnings)
    if not candidates:
        return result

    stripped, props, why = _stripped_by_path(vault)
    if why:
        result.warnings.append(f"section titles and prop marks unknown: {why}")
    for note in candidates:
        rel = unicodedata.normalize("NFC", note.rel)
        published = rel in publishing
        withheld: bool | None
        warning = None
        try:
            withheld = note_withheld(note.text)[0]
        except PublishToolUnavailable as e:
            withheld, warning = None, f"withheld unknown: {e}"
        hidden = _hidden_parts(note, stripped.get(rel, []))
        pinned = keeps_hidden(note.fm)
        met_it = note.rel in met and not pinned
        if pinned:
            hidden.append(PINNED_HIDDEN)
        elif met_it and not published and publish_mode(note.fm) == "none":
            hidden.append(PUBLISH_FALSE_MET)
        if published and not hidden and withheld is not True:
            continue
        if warning and warning not in result.warnings:
            result.warnings.append(warning)
        result.rows.append(Row(note.rel, published, withheld, hidden, rel in props, met_it))
    return result


def render(result: ScanResult) -> list[str]:
    if not result.listed:
        if result.why:
            return [f"reveals: could not ask the publish tool: {result.why}"]
        return ["reveals: no publish list; nothing to unlock"]
    out = [f"reveals: {result.title} (sources: {', '.join(result.sources) or 'none'})"]
    for row in result.rows:
        state = ("published" if row.published else "unpublished") \
            + {True: " withheld", False: "", None: " withheld unknown"}[row.withheld] \
            + (" prop" if row.prop else "") \
            + (" encountered" if row.encountered else "")
        out.append("\t".join([row.path, state, "; ".join(row.hidden)]))
    out.extend(f"# warning: {w}" for w in result.warnings)
    out.append(f"# notes: {len(result.rows)}")
    return out


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        description="List what is still hidden in the notes a session touched. "
                    "Writes nothing.")
    parser.add_argument("vault", type=Path, help="the vault folder")
    parser.add_argument("session", help="the session index's path or file name")
    parser.add_argument("--also", action="append", default=[], metavar="PATH",
                        help="a vault-relative note this run wrote; repeat for each")
    parser.epilog = 'Example: gma reveal-scan "<vault>" "<session index>" --also "<path>"'
    return parser


def main(argv: list[str] | None = None) -> int:
    parser = build_parser()
    args = parser.parse_args(argv)
    try:
        result = scan(args.vault, args.session, also=args.also)
    except LookupError as e:
        print(f"ERROR: {e}", file=sys.stderr)
        return 2
    print("\n".join(render(result)))
    return 0


if __name__ == "__main__":
    sys.exit(main())
