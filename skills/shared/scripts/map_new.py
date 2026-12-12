#!/usr/bin/env python3
"""File a map for a place: a player picture, a GM twin or a see-through overlay.

    map_new.py VAULT --of PLACE [--player FILE] [--gm FILE] [--overlay]
                     [--name NAME] [--write]

A map is a Document note (`doc_type: map`) whose `map_of` names the place it
shows: a Location, or the Campaign Overview for a world map. The picture
(`portrait`) is copied into `_attachments/documents/`; an `.html` picture
makes an interactive map. With `--player` the players' note is
`<Name>.md`; with `--gm` too, `<Name> (GM).md` is its GM half (`player_version`
names the players' map, `keeper_overlay` says whether the GM picture is a
see-through layer over the players' one, which `--overlay` sets and which must
be the same pixel size). `--gm` alone files a GM-only map. Both notes carry
`map_of`, and both are `canon_status: DRAFT`, as the template has it.

Rows as every vault command: WOULD-CREATE / CREATED. It previews unless
--write is given. Exit 2 for a place that is not a Location or the Campaign
Overview, a name already taken, or an overlay that cannot be laid on the
players' picture.
"""

from __future__ import annotations

import argparse
import os
import shutil
import struct
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import vault_write as vw  # noqa: E402
import vaultlib as vl  # noqa: E402
from ingest_images import slugify  # noqa: E402
from maplib import (FILE_NAME_BAD_RE, documents_folder,  # noqa: E402
                    link_for, vault_notes)

PICTURE_DIR = "_attachments/documents"
RASTER = {".png", ".jpg", ".jpeg", ".webp"}
PICTURE_EXTS = RASTER | {".gif", ".svg", ".html"}
PLACE_TYPES = {"location", "campaign_overview"}


class MapBatch(vw.Batch):
    """A Batch that also holds the pictures to copy in before it applies."""

    def __init__(self, vault: Path) -> None:
        super().__init__(vault)
        self.copies: list[tuple[Path, str]] = []


def image_size(path: Path) -> tuple[int, int] | None:
    """(width, height) of a PNG, JPEG or WebP read from its header; None for
    anything else or a file that is not one."""
    try:
        with path.open("rb") as f:
            head = f.read(32)
            if (head[:8] == b"\x89PNG\r\n\x1a\n" and head[12:16] == b"IHDR"
                    and len(head) >= 24):
                return struct.unpack(">II", head[16:24])
            if head[:4] == b"RIFF" and head[8:12] == b"WEBP":
                kind = head[12:16]
                if len(head) < {b"VP8L": 25}.get(kind, 30):
                    return None     # cut short: no size to read
                if kind == b"VP8X":
                    return (1 + int.from_bytes(head[24:27], "little"),
                            1 + int.from_bytes(head[27:30], "little"))
                if kind == b"VP8L":
                    bits = int.from_bytes(head[21:25], "little")
                    return (1 + (bits & 0x3FFF), 1 + ((bits >> 14) & 0x3FFF))
                if kind == b"VP8 ":
                    w, h = struct.unpack("<HH", head[26:30])
                    return (w & 0x3FFF, h & 0x3FFF)
                return None
            if head[:2] == b"\xff\xd8":
                f.seek(2)
                while True:
                    marker = f.read(2)
                    if len(marker) < 2 or marker[0] != 0xFF:
                        return None
                    if marker[1] in (0xD8, 0x01) or 0xD0 <= marker[1] <= 0xD7:
                        continue
                    size = f.read(2)
                    if len(size) < 2:
                        return None
                    length = struct.unpack(">H", size)[0]
                    if (0xC0 <= marker[1] <= 0xCF
                            and marker[1] not in (0xC4, 0xC8, 0xCC)):
                        data = f.read(5)
                        if len(data) < 5:
                            return None
                        h, w = struct.unpack(">HH", data[1:5])
                        return (w, h)
                    f.seek(length - 2, 1)
    except OSError:
        return None
    return None


def _picture(path: Path, what: str) -> Path:
    if not path.is_file():
        raise vw.WriteError(f"{what}: {path} is not a file")
    if path.suffix.lower() not in PICTURE_EXTS:
        raise vw.WriteError(f"{what}: {path.name} is not a picture "
                            f"({', '.join(sorted(PICTURE_EXTS))})")
    return path


def _inside(vault: Path, path: Path) -> bool:
    real, root = os.path.realpath(path), os.path.realpath(vault)
    return real == root or real.startswith(root + os.sep)


def copy_in(vault: Path, src: Path, rel: str) -> Path:
    """Copy `src` to `rel` in the vault and return the new file. Refused
    when the folder it lands in leads outside the vault (a symlinked
    attachment folder) or anything is at `rel` already (a file made since
    the plan, a dangling link): nothing is overwritten."""
    dest = vault / rel
    existing = dest.parent
    while not existing.exists():
        existing = existing.parent
    if not _inside(vault, existing):
        raise vw.WriteError(f"{rel}: its folder leads outside the vault")
    dest.parent.mkdir(parents=True, exist_ok=True)
    if not _inside(vault, dest.parent):
        raise vw.WriteError(f"{rel}: its folder leads outside the vault")
    with src.open("rb") as fin:
        try:
            fout = dest.open("xb")
        except FileExistsError:
            raise vw.WriteError(f"{rel}: something is there already; "
                                f"nothing is overwritten") from None
        try:
            with fout:
                shutil.copyfileobj(fin, fout)
        except BaseException:
            dest.unlink(missing_ok=True)
            raise
    return dest


def _filed(batch: MapBatch, src: Path, stem: str) -> str:
    """Where `src` goes in the vault, queued to be copied. A file already
    there with the same bytes is reused; a different one is never overwritten."""
    ext = src.suffix.lower()
    slug = slugify(stem) or "map"
    n = 1
    while True:
        rel = f"{PICTURE_DIR}/{slug}{'' if n == 1 else f'-{n}'}{ext}"
        taken = next((s for s, r in batch.copies if r == rel), None)
        target = batch.vault / rel
        if taken is None and not target.exists():
            batch.copies.append((src, rel))
            batch.row("WOULD-CREATE", rel, "", "picture")
            return rel
        if taken == src or (taken is None and target.is_file()
                            and target.read_bytes() == src.read_bytes()):
            return rel
        n += 1


def note_text(fields: list[tuple[str, str]]) -> str:
    lines = ["---"]
    lines += [f"{k}: {v}" for k, v in fields]
    lines += ["relationships: []", "---", ""]
    return "\n".join(lines) + "\n"


def plan_map(vault: Path, of: str, player: Path | None, gm: Path | None,
             overlay: bool, name: str | None) -> vw.Batch:
    """The notes and pictures a map for `of` makes, ready to apply."""
    if player is None and gm is None:
        raise vw.WriteError("give a picture: --player, --gm, or both")
    if overlay and (gm is None or player is None):
        raise vw.WriteError("--overlay lays the GM picture over the players' "
                            "one: give --gm and --player")
    batch = MapBatch(vault)
    place_rel = batch.note_named(of, PLACE_TYPES, "--of")
    notes = vault_notes(vault)
    place = next((n for n in notes if n.rel == place_rel), None)
    if place is None:
        raise vw.WriteError(f"--of: {place_rel} could not be read as a note")
    if vl.entity_type(place.fm) not in PLACE_TYPES:
        raise vw.WriteError(f"--of: {place_rel} is not a Location or the "
                            f"Campaign Overview")
    place_link = link_for(place, notes)
    if player is not None:
        player = _picture(player, "--player")
    if gm is not None:
        gm = _picture(gm, "--gm")
    if overlay:
        assert player is not None and gm is not None
        ps, gs = image_size(player), image_size(gm)
        if ps is None or gs is None:
            raise vw.WriteError("--overlay: both pictures must be PNG, JPEG "
                                "or WebP, so their sizes can be compared")
        if ps != gs:
            raise vw.WriteError(
                f"--overlay: the overlay is {gs[0]}x{gs[1]} but the "
                f"players' map is {ps[0]}x{ps[1]}; an overlay must be the "
                f"same size")
    base = FILE_NAME_BAD_RE.sub(" ", name or f"{place.name} Map").strip()
    if not base:
        raise vw.WriteError("--name: not a usable name")
    folder = documents_folder(notes)
    taken = {vw.nfc(n.stem).casefold() for n in notes}
    halves: list[tuple[str, list[tuple[str, str]]]] = []
    stems = [base] if player else []
    if gm is not None:
        stems.append(f"{base} (GM)")
    for stem in stems:
        if vw.nfc(stem).casefold() in taken:
            raise vw.WriteError(f"a note called \"{stem}\" already exists: "
                                f"give --name another name")
    if player is not None:
        pic = _filed(batch, player, base)
        halves.append((f"{folder}{base}.md", [
            ("name", vl.yaml_scalar(base)), ("type", "document"),
            ("canon_status", "DRAFT"), ("doc_type", "map"),
            ("map_of", place_link), ("portrait", vl.yaml_scalar(pic))]))
    if gm is not None:
        pic = _filed(batch, gm, f"{base} gm")
        fields = [("name", vl.yaml_scalar(f"{base} (GM)")),
                  ("type", "document"), ("canon_status", "DRAFT"),
                  ("doc_type", "map")]
        if player is not None:
            fields.append(("player_version", vl.yaml_scalar(f"[[{base}]]")))
        fields += [("keeper_overlay", "true" if overlay else "false"),
                   ("map_of", place_link), ("portrait", vl.yaml_scalar(pic))]
        halves.append((f"{folder}{base} (GM).md", fields))
    for rel, fields in halves:
        batch.create(rel, note_text(fields))
        batch.row("WOULD-CREATE", rel, "", "map note")
    return batch


def build_parser() -> argparse.ArgumentParser:
    ap = argparse.ArgumentParser(prog="gma map-new",
                                 description=__doc__.split("\n\n")[0])
    ap.add_argument("vault", type=Path, help="the vault folder")
    ap.add_argument("--of", required=True, metavar="PLACE",
                    help="the place the map shows: a Location or the "
                         "Campaign Overview, by name, link or path")
    ap.add_argument("--player", type=Path, metavar="FILE",
                    help="the players' picture (PNG, JPEG, WebP, GIF, SVG "
                         "or an interactive .html)")
    ap.add_argument("--gm", type=Path, metavar="FILE",
                    help="the GM's picture: its own twin of the map, or "
                         "with --overlay a see-through layer over --player")
    ap.add_argument("--overlay", action="store_true",
                    help="the GM picture is a see-through layer the same "
                         "pixel size as --player")
    ap.add_argument("--name", metavar="NAME",
                    help="the map's name (default: the place's name and "
                         "\"Map\")")
    ap.add_argument("--write", action="store_true",
                    help="write the notes and copy the pictures (default: "
                         "preview)")
    ap.epilog = ('Example: gma map-new "<vault>" --of "Harrow Quay" '
                 '--player quay.png --gm quay-gm.png --overlay --write')
    return ap


def main(argv: list[str] | None = None) -> int:
    vl.utf8_output()
    args = build_parser().parse_args(argv)
    if not args.vault.is_dir():
        print(f"error: not a directory: {args.vault}", file=sys.stderr)
        return 2
    try:
        batch = plan_map(args.vault, args.of, args.player, args.gm,
                         args.overlay, args.name)
        assert isinstance(batch, MapBatch)
        if args.write:
            made: list[Path] = []
            try:
                for src, rel in batch.copies:
                    made.append(copy_in(args.vault, src, rel))
                vw.apply(batch)
            except vw.RestoreFailed:
                raise           # notes left changed may need the pictures
            except BaseException:
                for dest in made:
                    dest.unlink(missing_ok=True)
                raise
    except vw.RestoreFailed as e:
        print(f"ERROR\t{e}")
        print("# files were left changed: restore them from the list above")
        return 2
    except (vw.WriteError, OSError) as e:
        print(f"ERROR\t{e}")
        print("# nothing written")
        return 2
    sys.stdout.write(vw.emit(batch, args.write))
    return 0


if __name__ == "__main__":
    sys.exit(main())
