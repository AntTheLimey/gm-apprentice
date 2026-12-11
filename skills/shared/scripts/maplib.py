"""Shared helpers for map notes and the pictures notes embed: the vault's
notes as (path, frontmatter, text), which of them are maps, how a link or
an embed resolves, and where a new map note goes. Used by the 1.14.0
migration steps, `gma map-new`, `gma map-split` and campaign-qa maps."""

from __future__ import annotations

import os
import posixpath
import re
from pathlib import Path
from typing import NamedTuple

from vaultlib import (alias_split, entity_type, extract_frontmatter,
                      is_record_copy, link_aliases, normalize, vault_files,
                      yaml_scalar)

GM_SUFFIX_RE = re.compile(r"\s*\(GM\)\s*$", re.I)
# Characters a file name may not hold (in a new map note's name).
FILE_NAME_BAD_RE = re.compile(r'[\\/:*?"<>|#^\[\]]')
# The picture files a map plate may be.
PLATE_EXTS = {".png", ".jpg", ".jpeg", ".webp", ".gif", ".svg"}
MD_EMBED_RE = re.compile(r"!\[([^\]\n]*)\]\(([^)\n]+)\)")


class VaultNote(NamedTuple):
    rel: str
    fm: dict
    text: str

    @property
    def stem(self) -> str:
        return posixpath.basename(self.rel).removesuffix(".md")

    @property
    def name(self) -> str:
        value = self.fm.get("name")
        return value.strip() if isinstance(value, str) and value.strip() \
            else self.stem

    def names(self) -> set[str]:
        """Every name a link or a comparison may use for this note."""
        return {normalize(n) for n in
                (self.stem, self.name, *link_aliases(self.fm))}


def vault_notes(vault: Path) -> list[VaultNote]:
    """Every note in the vault but the update's record copies."""
    out = []
    for rel, text in vault_files(vault, newline=""):
        if is_record_copy(rel):
            continue
        fm = extract_frontmatter(text) or {}
        out.append(VaultNote(rel, fm, text))
    return out


def is_map(note: VaultNote) -> bool:
    """A map Document: `type: document`, `doc_type: map` (any case)."""
    kind = note.fm.get("doc_type")
    return (entity_type(note.fm) == "document" and isinstance(kind, str)
            and kind.strip().casefold() == "map")


def gm_base(note: VaultNote) -> str | None:
    """The name a `X (GM)` map pairs under (X), by file name or `name:`."""
    for name in (note.stem, note.name):
        base = GM_SUFFIX_RE.sub("", name)
        if base != name and base.strip():
            return base.strip()
    return None


def overlay_on(value: object) -> bool:
    """`keeper_overlay` switched on, as the publisher reads it (a switch
    word: true, yes or on, any case)."""
    return value is True or (isinstance(value, str) and
                             value.strip().casefold() in ("true", "yes", "on"))


def resolve_note_link(raw: str, notes: list[VaultNote]) -> list[VaultNote]:
    """The notes a wikilink body may open, as the vault resolves links: a
    path-style link by the note whose path ends with it, a bare one by
    file name, else by `name:` or alias. Several answers leave it
    ambiguous: the caller treats that as no answer."""
    target = re.split(r"[#^]", alias_split(raw), maxsplit=1)[0]
    target = target.strip().rstrip("/").removesuffix(".md")
    if not target:
        return []
    want = normalize(target)
    if "/" in target:
        return [n for n in notes if normalize(n.rel.removesuffix(".md"))
                == want or normalize(n.rel.removesuffix(".md")).endswith(
                    "/" + want)]
    by_stem = [n for n in notes if normalize(n.stem) == want]
    return by_stem or [n for n in notes if want in n.names()]


def link_for(note: VaultNote, notes: list[VaultNote]) -> str:
    """A link that opens `note` alone, quoted for YAML: its file name when
    no other note shares it, else its full vault path (the publisher and
    the run sheet look a link up by file name or full path, never by a
    trailing part of the path)."""
    if resolve_note_link(note.stem, notes) == [note]:
        return yaml_scalar(f"[[{note.stem}]]")
    return yaml_scalar(f"[[{note.rel.removesuffix('.md')}]]")


def documents_folder(notes: list[VaultNote]) -> str:
    """The folder a new map note goes in, with a trailing `/`: where most of
    the vault's map Documents are; else its top-level `Documents/` folder
    when it has notes; else where most `type: document` notes are; else
    `Documents/`. (A few mistyped notes elsewhere never outvote the folder
    the vault plainly files Documents in.)"""
    def busiest(rels: list[str]) -> str | None:
        count: dict[str, int] = {}
        for rel in rels:
            parent = posixpath.dirname(rel)
            count[parent] = count.get(parent, 0) + 1
        if not count:
            return None
        best = sorted(count.items(), key=lambda kv: (-kv[1], kv[0]))[0][0]
        return f"{best}/" if best else ""

    docs = [n for n in notes if entity_type(n.fm) == "document"]
    maps = busiest([n.rel for n in docs
                    if str(n.fm.get("doc_type") or "").strip() == "map"])
    if maps is not None:
        return maps
    if any(n.rel.startswith("Documents/") for n in notes):
        return "Documents/"
    return busiest([n.rel for n in docs]) or "Documents/"


def vault_pictures(vault: Path) -> dict[str, list[str]]:
    """Every picture in the vault (outside hidden folders), by folded file
    name: the vault-relative paths holding that name."""
    found: dict[str, list[str]] = {}
    for top, dirs, files in os.walk(vault):
        dirs[:] = [d for d in dirs if not d.startswith(".")]
        for n in files:
            if Path(n).suffix.lower() in PLATE_EXTS:
                rel = (Path(top) / n).relative_to(vault).as_posix()
                found.setdefault(n.casefold(), []).append(rel)
    return found


def resolve_picture(target: str, note_rel: str,
                    pics: dict[str, list[str]], vault: Path) -> str | None:
    """The picture an embed means, as Obsidian reads it: a path, else the
    file of that name beside the note, else the shortest path."""
    target = target.strip().replace("%20", " ")
    if "/" in target:
        rel = posixpath.normpath(target.lstrip("/"))
        if (vault / rel).is_file():
            return rel
        near = posixpath.normpath(posixpath.join(
            posixpath.dirname(note_rel), target))
        return near if (vault / near).is_file() else None
    hits = pics.get(target.casefold(), [])
    if not hits:
        return None
    folder = posixpath.dirname(note_rel)
    beside = [h for h in hits if posixpath.dirname(h) == folder]
    return sorted(beside or hits, key=lambda r: (r.count("/"), len(r), r))[0]


def picture_target(raw: str) -> str:
    """The file a portrait value names, however it is written: a path,
    `[[name]]`, `![[name|alt]]` or `![alt](path)`."""
    raw = raw.strip().strip("\"'").strip()
    m = MD_EMBED_RE.fullmatch(raw)
    if m:
        return m.group(2).strip().strip("<>")
    if raw.startswith("!"):
        raw = raw[1:]
    if raw.startswith("[[") and raw.endswith("]]"):
        raw = raw[2:-2]
    return re.split(r"[|#]", raw, maxsplit=1)[0].strip()
