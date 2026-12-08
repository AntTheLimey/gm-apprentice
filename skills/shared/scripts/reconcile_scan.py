#!/usr/bin/env python3
"""reconcile_scan.py: what reconcile counts before it talks to the GM.

    reconcile_scan.py VAULT WRAP_UP

WRAP_UP is the Wrap-Up's path, vault-relative or absolute inside the
vault, or its name or [[link]] as the vault-write commands take it.
Reads only; writes nothing. Prints one `label: value` line each, with
the files under a count indented below it:

    wrap-up, session (the index, its status and number)
    skip       why reconcile does not run, or `no`: the index is already
               `reviewed` (a first session is reconciled like any other)
    unverified           `<!-- UNVERIFIED -->` markers in the Wrap-Up (any
                         case, one may span lines), line and text
    unverified in linked notes
                         the same markers on the notes the Wrap-Up links
                         (a held claim may sit on an entity file), with
                         their session tags; those of this session, and
                         untagged ones, rule out the quick path too
    reconstruction notes `> [!info] Reconstruction Note` callouts
    plan                 this session's Plan file, or `none`
    linked entities      notes the Wrap-Up links to (sessions, scenes,
                         chapters and other structural notes left out)
    draft entities created this session
                         linked DRAFTs whose `createdSession` names this
                         session's number (and chapter, when both name one),
                         and the `{PC}_Story` companions of linked PCs that
                         do (the Wrap-Up links the PC, not its Story file):
                         what the quick path promotes
    pre-play draft entities played this session
                         linked DRAFTs (and PC Story companions) with a blank
                         or 0 `createdSession`, made before play by the-midwife
                         or the scaffold: the Wrap-Up shows they were played,
                         so the quick path promotes them too
    campaign-wide draft notes made before play
                         every DRAFT adventure brief and world note (type
                         adventure-brief, world_domain) with a blank or 0
                         `createdSession`, linked or not: the campaign's own
                         notes are canon once play starts; the quick path
                         promotes them too
    older draft entities linked
                         the other linked DRAFTs; the quick path leaves them
    open spoilers        `<!-- spoiler -->` blocks in the linked
                         entities, line and first words
    quick path           shared/reconcile.md's rule: no UNVERIFIED marker,
                         no Plan file, and no DRAFT created this session
                         that contradicts AUTHORITATIVE canon. The last is
                         the GM's and the model's to judge: with such DRAFTs
                         listed it says so. No session index found: no.

Exit: 0 scanned; 2 no such file, or not a Wrap-Up.
"""

from __future__ import annotations

import argparse
import re
import sys
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

sys.path.insert(0, str(Path(__file__).resolve().parent))
from schema_rules import extract_frontmatter, parse_session_number, wikilink_target  # noqa: E402
from vault_check import RECONSTRUCTION_NOTE_RE, STRUCTURAL_TYPES  # noqa: E402
from vaultlib import (WRAP_UP_TYPES, alias_split, before_play, entity_type, is_record_copy,  # noqa: E402
                      link_aliases, link_lines,
                      link_target, live_wikilinks, markers_in, nested_mapping,
                      normalize, normalize_file_arg, same_chapter, unverified_markers,
                      Unverified, vault_files)

FIRST_WORDS = 10
# Notes about the whole campaign, not one session: the adventure brief and the
# `_World/` domain notes (the world index is a `world_domain`). A pre-play DRAFT
# of these is promoted at the first reconcile, linked or not (#717).
CAMPAIGN_WIDE_TYPES = frozenset({"adventure-brief", "world-domain"})


class Note:
    def __init__(self, rel: str, text: str) -> None:
        self.rel = rel
        self.text = text
        self.fm: dict[str, Any] = extract_frontmatter(text) or {}
        self.type = entity_type(self.fm)


def _index(notes: list[Note]) -> dict[str, list[Note]]:
    """Every name a link may use (file stem, aliases) -> its notes."""
    by_name: dict[str, list[Note]] = {}
    for note in notes:
        for name in [Path(note.rel).stem, *link_aliases(note.fm)]:
            by_name.setdefault(normalize(name), []).append(note)
    return by_name


def _rel_stem(rel: str) -> str:
    return normalize("/" + rel[:-3] if rel.endswith(".md") else "/" + rel)


def _link_path(target: str) -> str:
    """The folder-qualified part of a link, as `/Old/Ida`; "" for a bare name."""
    body = re.split(r"[#^]", alias_split(target), maxsplit=1)[0].strip().strip("/")
    if body.endswith(".md"):
        body = body[:-3]
    return normalize("/" + body) if "/" in body else ""


def _resolve(target: str, by_name: dict[str, list[Note]], near: str) -> Note | None:
    """The note a link names; between same-named notes, the one in the
    linking note's folder."""
    hits = by_name.get(link_target(target), [])
    if not hits:
        return None
    path = _link_path(target)
    if path:                     # `[[Old/Ida]]` names the note at that path
        hits = [n for n in hits if _rel_stem(n.rel).endswith(path)]
        if not hits:             # no note at that path: the link names none, not a namesake
            return None
    here = [n for n in hits if Path(n.rel).parent == Path(near).parent]
    return (here or hits)[0]


def _first_words(text: str) -> str:
    words = re.sub(r"<!--.*?-->", " ", text, flags=re.S).split()
    cut = " ".join(words[:FIRST_WORDS])
    return cut + ("..." if len(words) > FIRST_WORDS else "")


def open_spoilers(text: str) -> list[tuple[int, str]]:
    """(line, first words) of each `<!-- spoiler -->` block, outside code."""
    found: list[tuple[int, str]] = []
    depth = 0
    start = 0
    words: list[str] = []
    for ll in link_lines(text):
        if ll.in_code or ll.in_frontmatter:
            if depth:
                words.append(ll.line)
            continue
        line = ll.line
        at = 0
        for pos, word, closer in markers_in(line):
            if word != "spoiler":
                continue
            if depth:
                words.append(line[at:pos])
            if closer:
                depth = max(depth - 1, 0)
                if depth == 0:
                    found.append((start, _first_words("".join(words))))
                    words = []
            else:
                if depth == 0:
                    start = ll.lineno
                depth += 1
            at = pos
        if depth:
            words.append(line[at:])
    if depth:
        found.append((start, _first_words("".join(words))))
    return found


def _linked(note: Note, value: object, by_name: dict[str, list[Note]]) -> Note | None:
    """The note a link-valued field of `note` names, resolved from `note`."""
    if isinstance(value, str) and value.strip().lower() in ("", "null", "~"):
        return None
    target = wikilink_target(value)
    return _resolve(target, by_name, note.rel) if target else None


def _documents(note: Note, key: str, by_name: dict[str, list[Note]]) -> Note | None:
    return _linked(note, nested_mapping(note.text, "documents").get(key, ""), by_name)


def _find_index(wrap: Note, notes: list[Note], by_name: dict[str, list[Note]]) -> Note | None:
    """The Wrap-Up's `session:` link, or the index whose `documents.wrap_up`
    resolves to this Wrap-Up."""
    index = _linked(wrap, wrap.fm.get("session"), by_name)
    if index is not None and index.type == "session":
        return index
    return next((n for n in notes if n.type == "session"
                 and _documents(n, "wrap_up", by_name) is wrap), None)


def _find_plan(index: Note | None, notes: list[Note],
               by_name: dict[str, list[Note]]) -> Note | None:
    """The index's `documents.plan`, or a Plan whose `session:` resolves to
    the index. Only a `session-plan` counts."""
    if index is None:
        return None
    plan = _documents(index, "plan", by_name)
    if plan is not None and plan.type == "session-plan":
        return plan
    return next((n for n in notes if n.type == "session-plan"
                 and _linked(n, n.fm.get("session"), by_name) is index), None)


def _marker(m: Unverified) -> str:
    return " ".join(x for x in (f"({m.tag})" if m.tag else "", m.text) if x) or "(bare)"


CHAPTER_RE = re.compile(r"chapter\D{0,3}(\d+(?:\.\d+)?)", re.I)


def _chapter(*values: object) -> str | None:
    """The chapter number the first value that names one gives."""
    for value in values:
        m = CHAPTER_RE.search(str(value or ""))
        if m:
            return m.group(1)
    return None


def _created_this_session(note: Note, number: int | None, chapter: str | None) -> bool:
    """Session numbers restart each chapter, so a `createdSession` that names
    another chapter is not this session's, whatever its number. One that
    names no chapter is judged by number alone."""
    if number is None or parse_session_number(note.fm.get("createdSession")) != number:
        return False
    return same_chapter(chapter, _chapter(note.fm.get("createdSession")))


def _campaign_wide(note: Note) -> bool:
    return note.type.replace("_", "-") in CAMPAIGN_WIDE_TYPES


def _pre_play(note: Note) -> bool:
    """Made before play: a blank, null or 0 `createdSession`. No key at all is
    a note never stamped, not one made before play."""
    return "createdSession" in note.fm and before_play(note.fm["createdSession"])


def _companions(linked: list[Note], by_rel: dict[str, Note]) -> list[Note]:
    """The `{PC}_Story` note beside each linked PC, by path as `vault-write
    story` names it. The wrap-up writes it, but links the PC, so the links
    alone never reach it (#623)."""
    found: list[Note] = []
    for pc in linked:
        if pc.type != "pc" or Path(pc.rel).stem.endswith("_Story"):
            continue
        story = by_rel.get(pc.rel[:-3] + "_Story.md")
        if story is not None and story not in linked and story not in found:
            found.append(story)
    return found


def _wrap_rel(vault: Path, raw: str) -> str:
    path = Path(raw)
    if path.is_absolute():
        try:
            return path.resolve().relative_to(vault.resolve()).as_posix()
        except ValueError:
            raise LookupError(f"{raw} is not inside the vault") from None
    return normalize_file_arg(raw)


def _wrap_named(notes: list[Note], by_rel: dict[str, Note],
                raw: str, wrap_rel: str) -> Note:
    """The Wrap-Up `raw` names: its path, or its name or [[link]] as the
    vault-write commands take it (`Chapter_01_Session_01_Wrap_Up`). A
    path is never looked up by name, and an archived or working copy is
    never a match."""
    for rel in (wrap_rel, f"{wrap_rel}.md"):
        if rel in by_rel:
            return by_rel[rel]
    target = wikilink_target(raw) or raw
    if "/" in target.replace("\\", "/"):
        raise LookupError(f"no note at {wrap_rel}")
    name = normalize(target.removesuffix(".md"))
    hits = [n for n in notes if n.type in WRAP_UP_TYPES
            and not is_record_copy(n.rel)
            and normalize(Path(n.rel).stem) == name]
    if len(hits) == 1:
        return hits[0]
    if hits:
        raise LookupError(f"{len(hits)} Wrap-Ups named {raw!r}: "
                          + ", ".join(n.rel for n in hits) + "; pass its path")
    raise LookupError(f"no note at or Wrap-Up named {raw!r}")


@dataclass
class Survey:
    """What one scan found: the printed lines, and the notes behind them
    that reconcile-promote acts on."""
    lines: list[str]
    wrap: Note
    index: Note | None
    new: list[Note]         # DRAFTs created this session
    preplay: list[Note]     # pre-play DRAFTs played this session
    campaign_wide: list[Note] = field(default_factory=list)  # made before play, linked or not


def scan(vault: Path, wrap_arg: str) -> list[str]:
    return survey(vault, wrap_arg).lines


def survey(vault: Path, wrap_arg: str) -> Survey:
    wrap_rel = _wrap_rel(vault, wrap_arg)
    notes = [Note(rel, text) for rel, text in vault_files(vault)]
    by_rel = {n.rel: n for n in notes}
    wrap = _wrap_named(notes, by_rel, wrap_arg, wrap_rel)
    wrap_rel = wrap.rel
    if wrap.type not in WRAP_UP_TYPES:
        raise LookupError(f"{wrap_rel} is not a Wrap-Up (type: {wrap.type or 'none'})")
    by_name = _index(notes)
    index = _find_index(wrap, notes, by_name)
    out = [f"wrap-up: {wrap.rel}"]
    if index is None:
        out.append("session: not found (no session index links this Wrap-Up)")
        number = parse_session_number(wrap.fm.get("session_number"))
    else:
        out.append(f"session: {index.rel} (status: {index.fm.get('status', '')}, "
                   f"session_number: {index.fm.get('session_number', '')})")
        number = parse_session_number(index.fm.get("session_number"))

    unverified = unverified_markers(wrap.text)
    recon = [ll.lineno for ll in link_lines(wrap.text)
             if not ll.in_code and not ll.in_frontmatter
             and RECONSTRUCTION_NOTE_RE.match(ll.line)]
    # A first session is reconciled too: skipping it left its Wrap-Up and
    # new notes DRAFT for good (#618).
    if index is not None and index.fm.get("status") == "reviewed":
        out.append("skip: status is already reviewed")
    else:
        out.append("skip: no")
    out.append(f"unverified: {len(unverified)}")
    out.extend(f"  line {m.line}: {_marker(m)}" for m in unverified)
    out.append(f"reconstruction notes: {len(recon)}")
    out.extend(f"  line {n}" for n in recon)
    plan = _find_plan(index, notes, by_name)
    out.append(f"plan: {plan.rel if plan else 'none'}")

    linked: list[Note] = []
    for ll in link_lines(wrap.text):
        if ll.in_code:
            continue
        for m in live_wikilinks(ll.line, ll.spans):
            note = _resolve(m.group(1), by_name, wrap.rel)
            if note is not None and note is not wrap and note not in linked \
                    and note.type not in STRUCTURAL_TYPES:
                linked.append(note)
    reviewed = [*linked, *_companions(linked, by_rel)]
    drafts = [n for n in reviewed if n.fm.get("canon_status") == "DRAFT"
              # a campaign-wide stub made before play holds no fact: never promoted
              and not (_campaign_wide(n) and _pre_play(n) and n.fm.get("status") == "stub")]
    chapter = _chapter(index.fm.get("chapter"), index.rel) if index else None
    new = [n for n in drafts if _created_this_session(n, number, chapter)]
    preplay = [n for n in drafts if n not in new and _pre_play(n)]
    older = [n for n in drafts if n not in new and n not in preplay]
    # The brief and the world notes belong to the whole campaign: once play
    # starts they are canon, whether or not this Wrap-Up links them (#717).
    wide = [n for n in notes
            if _campaign_wide(n)
            and n.fm.get("canon_status") == "DRAFT" and _pre_play(n)
            and n.fm.get("status") != "stub"       # a stub holds no fact
            and not is_record_copy(n.rel) and n not in new and n not in preplay]
    older = [n for n in older if n not in wide]
    out.append(f"linked entities: {len(linked)}")
    out.append(f"draft entities created this session: {len(new)}")
    out.extend(f"  {n.rel}" for n in new)
    out.append(f"pre-play draft entities played this session: {len(preplay)}")
    out.extend(f"  {n.rel}" for n in preplay)
    if wide:
        out.append(f"campaign-wide draft notes made before play: {len(wide)}")
        out.extend(f"  {n.rel} (campaign-wide, made before play)" for n in wide)
    out.append(f"older draft entities linked (the quick path leaves them): {len(older)}")
    out.extend(f"  {n.rel} (createdSession: {n.fm.get('createdSession') or 'none'})"
               for n in older)
    # Untagged markers are of unknown session, so they block with this one's.
    held = []
    # The campaign-wide notes about to be promoted are read for markers too.
    checked = [*reviewed, *(n for n in wide if n not in reviewed)]
    out.append(f"unverified in linked notes: "
               f"{sum(len(unverified_markers(n.text)) for n in checked)}")
    for n in checked:
        for mark in unverified_markers(n.text):
            other = number is not None and mark.from_session(number, chapter) is False
            out.append(f"  {n.rel}:{mark.line}: {_marker(mark)}"
                       + (" [another session]" if other else ""))
            if not other:
                held.append(mark)
    spoilers = [(n.rel, line, words) for n in checked for line, words in open_spoilers(n.text)]
    out.append(f"open spoilers: {len(spoilers)}")
    out.extend(f"  {rel}:{line}: {words}" for rel, line, words in spoilers)

    fails = []
    if index is None:
        fails.append("session index not found")
    if unverified:
        fails.append(f"{len(unverified)} UNVERIFIED marker{'s' if len(unverified) != 1 else ''}")
    if held:
        fails.append(f"{len(held)} UNVERIFIED marker{'s' if len(held) != 1 else ''} "
                     f"on {'a linked note' if len(held) == 1 else 'linked notes'}")
    if plan is not None:
        fails.append("a Plan file")
    if fails:
        out.append("quick path: no (" + ", ".join(fails) + ")")
    elif new or preplay or wide:
        out.append("quick path: yes, unless a DRAFT entity created or played this session "
                   "contradicts AUTHORITATIVE canon on the same facts")
    else:
        out.append("quick path: yes")
    return Survey(out, wrap, index, new, preplay, wide)


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        description="Count what reconcile reviews in one Wrap-Up. Writes nothing.")
    parser.add_argument("vault", type=Path, help="the vault folder")
    parser.add_argument("wrap_up", help="the Wrap-Up: its path (vault-relative "
                        "or absolute) or its name")
    parser.epilog = 'Example: gma reconcile-scan "<vault>" "<wrap-up>"'
    return parser


def main(argv: list[str] | None = None) -> int:
    parser = build_parser()
    args = parser.parse_args(argv)
    try:
        lines = scan(args.vault, args.wrap_up)
    except LookupError as e:
        print(f"error: {e}", file=sys.stderr)
        return 2
    print("\n".join(lines))
    return 0


if __name__ == "__main__":
    sys.exit(main())
